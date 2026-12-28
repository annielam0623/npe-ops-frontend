// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /dispatch 的 Farm out（G40）。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const path = require("path");
const { SELECT_HELPERS } = require("./select-menu-helper");
const { CONTRAST_HELPERS } = require("./contrast-helper");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9334;
const SKIP_POLL = process.argv.includes("--skip-poll");

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  → ${detail}` : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ctl(body) {
  await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(body) });
}
async function mockLog() {
  return (await fetch(`${MOCK}/__log`)).json();
}

let ws;
let msgId = 0;
const pending = new Map();
function cdp(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expr) {
  const r = await cdp("Runtime.evaluate", {
    expression: `(async () => { ${expr} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
  }
  return r.result.value;
}
async function waitFor(expr, timeout = 45000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      if (await evaluate(`return !!(${expr});`)) return true;
    } catch {}
    await sleep(150);
  }
  return false;
}
async function goto(url) {
  await cdp("Page.navigate", { url });
  await sleep(300);
}

// 页面里用的小工具（每次导航后重新注入）。
const HELPERS = SELECT_HELPERS + `
window.$t = (sel) => [...document.querySelectorAll(sel)].map(e => e.textContent.trim());
window.$rows = () => [...document.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(td => td.textContent.trim()));
window.$heads = () => [...document.querySelectorAll('thead th')].map(th => th.textContent.replace('⠿','').trim());
window.$btn = (text, root=document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text));
window.$setValue = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
`;
async function helpers() {
  await evaluate(HELPERS);
}
async function openPage(url) {
  await goto(url);
  await waitFor("document.querySelector('thead th')");
  await helpers();
}

async function main() {
  const chrome = spawn(CHROME, [
    "--headless=new",
    "--disable-gpu",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, "chrome-profile-fo")}`,
    "--window-size=1600,1000",
    "about:blank",
  ]);
  let targets;
  for (let i = 0; i < 50; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      if (targets.find((t) => t.type === "page")) break;
    } catch {}
    await sleep(200);
  }
  const page = targets.find((t) => t.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    }
  };
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: SELECT_HELPERS });
  await cdp("Runtime.enable");
  // 自动保存（Annie 2026-10-15）：检查里默认等很久、不自己存；要存的地方用 saveNow() / trySave()。
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: AUTOSAVE_OFF });
  // 135：检查里的「今天」固定成 D_FO（2026-10-18），原有的发送不弹 This is not today。
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "window.__laToday = '2026-10-18';" });

  try {
    await run();
  } finally {
    ws.close();
    chrome.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}




// ── Dispatch → Assignments ──
async function since(before, filter) { return (await mockLog()).slice(before).filter(filter); }
async function waitReq(before, filter) { for (let i = 0; i < 40; i++) { const s = await since(before, filter); if (s.length) return s; await sleep(150); } return since(before, filter); }
const sec = (title) => `document.querySelector('section[aria-label="${title}"]')`;
const vrow = (i) => `document.querySelector('.vrow[data-idx="${i}"]')`;
const dialog = "document.querySelector('[role=dialog]')";
let promptAnswer = null;
let dialogCount = 0;
async function pick(selExpr, value) {
  await evaluate(`
    const el = ${selExpr};
    return $sel(el, ${JSON.stringify(String(value))});`);
  await sleep(150);
}
const opts = (selExpr) => `[...${selExpr}.options].map(o => o.text + (o.disabled ? '[x]' : '')).join('|')`;
const isSave = (e) => (e.path === "/api/dispatch/day" || e.path === "/api/dispatch/section") && e.method === "POST";
// 自动保存：页面读 window.__dispatchAutosaveMs（停手多久才存）。检查里平时设得很长，要存时临时改成 0。
const AUTOSAVE_OFF = "window.__dispatchAutosaveMs = 600000;";
/** 马上自动存，等到存的请求。 */
async function saveNow() {
  const b = (await mockLog()).length;
  await evaluate("window.__dispatchAutosaveMs = 0;");
  const r = await waitReq(b, isSave);
  await evaluate(AUTOSAVE_OFF);
  return r;
}
/** 让页面试着自动存一下（存不上 / 不该存时不会有请求）。 */
async function trySave(ms = 900) {
  await evaluate("window.__dispatchAutosaveMs = 0;");
  await sleep(ms);
  await evaluate(AUTOSAVE_OFF);
}
const saveState = "document.querySelector('[data-save-state]')?.textContent";
/** 有改动、等着自动存。 */
const waiting = `(${saveState} === 'Saving…')`;
const saveError = "document.querySelector('[data-save-error]')?.textContent ?? ''";


const D_FO = "2026-10-18";
const D_NEW = "2026-10-19";
const farmOrder = (n) => `document.querySelector('[data-farm-order="${n}"]')`;
const foPatch = (e) => e.path.startsWith("/api/farm-out/orders/") && e.method === "PATCH";
const foSend = (e) => e.path === "/api/farm-out/notices/send";
const guestsBtn = `document.querySelector('[data-farm-out-guests] button[aria-expanded]')`;
const LABELS = `return [...document.querySelectorAll('[data-sec="bus_tour:3"] .vrow')].map(r => r.dataset.farmOutBus !== undefined ? 'FO' : (r.querySelector(':scope > div:not([data-not-needed]) > span:nth-child(2)')?.textContent.trim())).join(',');`;

async function openDay(date, ready) {
  await goto(`${APP}/dispatch?date=${date}`);
  await waitFor(ready);
  await sleep(1500);
  await helpers();
}

async function run() {
  const orig = ws.onmessage;
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === "Page.javascriptDialogOpening") {
      void cdp("Page.handleJavaScriptDialog", { accept: true });
      return;
    }
    orig(ev);
  };
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: AUTOSAVE_OFF });
  // 135：检查里的「今天」固定成 D_FO（2026-10-18），原有的发送不弹 This is not today。
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "window.__laToday = '2026-10-18';" });
  await ctl({ farmOut: false, resetFo: true });

  // ── 后端还没有 Farm out（接口 404）：页面和以前一样 ──
  await openDay(D_NEW, `document.querySelectorAll('[data-sec="bus_tour:3"] .vrow').length === 2`);
  await sleep(500);
  check("后端没有 Farm out：没有 ⇄ Farm out 键", await evaluate("return !document.querySelector('[data-farm-out-on]');"));

  // ── 第二台车才有 Farm out 键 ──
  await ctl({ farmOut: true });
  await openDay(D_NEW, `document.querySelectorAll('[data-sec="bus_tour:3"] .vrow').length === 2`);
  await waitFor("document.querySelector('[data-farm-out-on]')");
  check("第二台车有 ⇄ Farm out 键，第一台没有（整页只有一个）", await evaluate(`return !!${vrow(1)}.querySelector('[data-farm-out-on]') && !${vrow(0)}.querySelector('[data-farm-out-on]') && document.querySelectorAll('[data-farm-out-on]').length === 1;`));
  check("Farm out 键是白底普通键，不是蓝色（蓝色只给提交）", await evaluate(`const b = ${vrow(1)}.querySelector('[data-farm-out-on]'); return !/bg-\[#3b82f6\]/.test(b.className) && b.textContent.includes('Farm out');`));
  // 没有合作公司：第二台车的键照样显示、灰着点不了，说明写在 title（Annie 2026-10-17 夜）；一家都没有时点不开
  await ctl({ noPartners: true });
  await openDay(D_NEW, `document.querySelectorAll('[data-sec="bus_tour:3"] .vrow').length === 2`);
  await waitFor("document.querySelector('[data-farm-out-on]')");
  check("没有合作公司：第二台车有 ⇄ Farm out 键但灰着点不了，title 写去 Settings 加", await evaluate(`const b = ${vrow(1)}.querySelector('[data-farm-out-on]'); return !!b && b.disabled && b.title.includes('No farm out partners yet') && !${vrow(0)}.querySelector('[data-farm-out-on]');`));
  await ctl({ noPartners: false });
  await openDay(D_NEW, `document.querySelectorAll('[data-sec="bus_tour:3"] .vrow').length === 2`);
  await waitFor("document.querySelector('[data-farm-out-on]')");

  await evaluate(`${vrow(1)}.querySelector('[data-farm-out-on]').click();`);
  await waitFor(`document.querySelector('[data-farm-out-bus="B"]')`);
  check("点 Farm out：这台车变成 Farm out 车（灰蓝），写 no driver or vehicle needed，没有司机 / 车 / 导游下拉", await evaluate(`const b = document.querySelector('[data-farm-out-bus="B"]'); return b.textContent.includes('no driver or vehicle needed') && !b.querySelector('[data-f=driver]') && !b.querySelector('[data-f=vehicle]') && /475569/.test(b.firstElementChild.className);`));
  check("两家合作公司时不预选：写 Pick a partner；不报 Needs driver", await evaluate(`const b = document.querySelector('[data-farm-out-bus="B"]'); return b.textContent.includes('Pick a partner') && !document.body.textContent.includes('Needs driver');`));
  await pick(`document.querySelector('[data-farm-out-bus="B"] :is(select,[data-select-menu])')`, "2");
  await waitFor("document.querySelector('[data-no-timetable]')");
  check("选的公司时刻表里没有这个团：写 This tour has no timetable …type the departure time（不灰键、不阻止）", await evaluate(`const t = document.querySelector('[data-no-timetable]').textContent; return t.includes('has no timetable at') && t.includes('type the departure time') && !document.querySelector('[data-farm-out-on]')?.disabled;`));
  await pick(`document.querySelector('[data-farm-out-bus="B"] :is(select,[data-select-menu])')`, "1");
  await sleep(300);
  check("换成有时刻表的公司：提示消失、Pick a partner 消失", await evaluate(`const b = document.querySelector('[data-farm-out-bus="B"]'); return !document.querySelector('[data-no-timetable]') && !b.textContent.includes('Pick a partner') && b.textContent.includes('Farmed out to');`));
  let r = (await saveNow())[0]?.body;
  const fo = r?.rows.find((x) => x.bus_label === "B");
  check("存：这台车带 farm_out true + partner_id 1，司机 / 车 / 导游全是空，不被「没司机」拦住", fo?.farm_out === true && fo.partner_id === 1 && !fo.driver_hr_id && !fo.vehicle_id && !fo.guide_hr_id && !(await evaluate(`return ${saveError};`)), JSON.stringify(fo));
  check("普通车的存法不变：Bus A 不带 farm_out 字段", r && !("farm_out" in r.rows.find((x) => x.bus_label === "A")));
  await waitFor(`document.querySelector('[data-farm-out-bus="B"]')`);
  check("存好重读后仍是 Farm out 车、公司名在", await evaluate(`return document.querySelector('[data-farm-out-bus="B"]').textContent.includes('Farmed out to Partner A');`));

  // ── Back to our bus ──
  await waitFor(`${saveState}?.startsWith('✓ All changes saved') && !document.querySelector('[data-farm-out-bus="B"]').closest('fieldset').disabled`);
  await evaluate(`const m = document.querySelector('[data-farm-out-bus="B"]'); [...m.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Edit this vehicle').click();`);
  await waitFor("document.querySelector('[role=menuitem]')");
  await evaluate(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.trim() === 'Back to our bus').click();`);
  await waitFor(`!document.querySelector('[data-farm-out-bus]')`);
  check("Edit ▾ → Back to our bus：变回普通车（又要司机了）", await evaluate(`return ${vrow(1)}.textContent.includes('Needs driver') || ${vrow(1)}.textContent.includes('No driver yet');`));
  await evaluate(AUTOSAVE_OFF);

  // ── 已转单的一天：车下面的名单 ──
  await ctl({ resetFo: true });
  await openDay(D_FO, `document.querySelector('[data-farm-out-guests]')`);
  check("Farm out 车：车下面是 Farm out 名单（收起时写 3 orders · 7 guests）；Bus A 仍是普通名单", await evaluate(`const g = document.querySelector('[data-farm-out-guests="3:B"]'); return g.textContent.includes('3 orders · 7 guests') && g.textContent.includes('Farm out') && !!document.querySelector('[data-bus-guests="3:A"]');`), await evaluate(`return document.querySelector('[data-farm-out-guests]')?.textContent;`));
  await waitFor("document.querySelector('[data-pax-split]')");
  check("人数拆开：Step 2 的卡片写 (3 ours · 7 Farm out)", await evaluate(`return document.querySelector('[data-pax-split]')?.textContent.includes('3 ours') && document.querySelector('[data-pax-split]').textContent.includes('7 Farm out');`));
  check("Farm out 车不限座：收起时写 N guests，不写 / seats", await evaluate(`return document.querySelector('[data-farm-out-guests] button[aria-expanded]').textContent.includes('Farm out');`));
  check("block 上写 Needs hotel for 1 order", await evaluate(`return document.querySelector('[data-need-hotel]')?.textContent.includes('Needs hotel for 1 order');`));
  await evaluate(`${guestsBtn}.click();`);
  await waitFor(farmOrder("CHDF003"));
  // G308 补（Annie「任何没有完成的都要标出来」）：Farm out 车没选酒店的单也进 Schedule check，一台车一条；Fix › 打开名单、光标到没选的酒店
  {
    await evaluate("document.querySelector('[data-schedule-pill]')?.click();");
    await waitFor("document.getElementById('schedule-check')");
    const foLi = "[...document.querySelectorAll('#schedule-check [aria-label=Issues] > li')].find(l => l.textContent.includes('farm-out Bus B'))";
    const t = await evaluate(`return ${foLi}?.textContent ?? null;`);
    check("G308 Schedule check：「West Rim Bus Tour: farm-out Bus B is not finished」+ No pick-up hotel for 1 order.", !!t && t.includes("West Rim Bus Tour: farm-out Bus B is not finished") && t.includes("No pick-up hotel for 1 order.") && !t.includes("Payable"), String(t));
    await evaluate("document.activeElement?.blur(); window.scrollTo(0, 0);");
    await evaluate(`${foLi}.querySelector('[data-issue-fix]').click();`);
    await sleep(1200);
    check("G308 Farm out 那条的 Fix ›：名单开着，光标到 CHDF003 的 Pick-up hotel 下拉", await evaluate(`const a = document.activeElement; return (a?.tagName === 'SELECT' || a?.matches('[data-select-menu]')) && a.getAttribute('aria-label').startsWith('Pick-up hotel') && !!a.closest('[data-farm-order="CHDF003"]');`), await evaluate("return document.activeElement?.outerHTML.slice(0, 200);"));
  }
  check("名单三行；OTA 确认号 / 成人儿童婴儿数", await evaluate(`const f = (n) => document.querySelector('[data-farm-order="' + n + '"]').textContent; return document.querySelectorAll('[data-farm-order]').length === 3 && f('CHDF001').includes('GYG-7731042') && f('CHDF001').includes('2 / 1 / 0') && f('CHDF002').includes('2 / 0 / 1');`));
  check("已发过的行淡黄 + Notice sent by Annie on …", await evaluate(`const r = ${farmOrder("CHDF001")}; return /fff8e1/.test(r.className) && /Notice sent by Annie on/.test(r.textContent);`));
  check("时间 / 应付显示：6:40 AM / 6:50 AM / $305.00；staff 改过的框蓝边", await evaluate(`const v = (n, l) => document.querySelector('[aria-label="' + l + ' ZZ Test ' + n + '"]'); return v('Sent', 'Check-in time for').value === '6:40 AM' && v('Sent', 'Departure time for').value === '6:50 AM' && v('Sent', 'Payable for').value === '$305.00' && /1d4ed8/.test(v('Two', 'Departure time for').className) && !/1d4ed8/.test(v('Sent', 'Departure time for').className);`));
  check("没选酒店的单：下拉标黄虚线，时间显示 —，红字写 choose a pick-up hotel before sending", await evaluate(`const r = ${farmOrder("CHDF003")}; const s = r.querySelector('select, [data-select-menu]'); return s.value === '' && /e7b75a/.test(s.className) && !r.querySelector('input[aria-label^="Departure"]') && document.querySelector('[data-farm-out-guests]').textContent.includes('choose a pick-up hotel before sending');`));
  check("车下面的 Bus 下拉里这台车写 Farm out", await evaluate(`const s = ${farmOrder("CHDF002")}.querySelector(':is(select,[data-select-menu])[aria-label^="Bus for"]'); return [...s.options].map(o => o.text).join('|') === 'Bus A|Farm out';`));

  // 「谁看得到」开关（Annie 2026-10-25「farm out要加开关……功能还在讨论中」→「Farm out都还没有开始，你就加吧」；
  // 2026-10-26「还没有做好……就仅 super admin 可见」）：farm_out_dispatch 没登记时按默认只 Super Admin。
  // mock 的 /api/me 是 admin（非 Super Admin）：和没有 Farm out 功能时一样——没有 Farm out 键、没有发通知，已转出去的车也只画成普通车。
  // 保险：存的时候那台车的 farm_out / partner_id 原样带回，不被改掉。
  await ctl({ foVis: null, resetFo: true });
  await openDay(D_FO, `document.querySelectorAll('[data-sec="bus_tour:3"] .vrow').length === 2`);
  await sleep(800);
  check("开关没登记 · admin：已转出去的车画成普通车——没有 Farm out 名单、没有 Farm out 车行、没有 Send farm out notice", await evaluate(`return !document.querySelector('[data-farm-out-guests]') && !document.querySelector('[data-farm-out-bus]') && !document.querySelector('[data-farm-out-send]') && document.querySelectorAll('[data-sec="bus_tour:3"] .vrow').length === 2;`));
  check("开关没登记 · admin：人数不拆 ours / Farm out，Bus 下拉里没有 Farm out", await evaluate(`return !document.querySelector('[data-pax-split]') && [...document.querySelectorAll(':is(select,[data-select-menu])[aria-label^="Bus for"]')].flatMap((s) => [...s.options]).every((o) => o.text !== 'Farm out');`));
  check("开关没登记 · admin：页面不崩", !(await evaluate("return document.body.textContent.includes('Application error');")));
  {
    const vsel = `(() => { const el = ${vrow(0)}.querySelector('[data-f=vehicle]'); return el && (el.matches('select, [data-select-menu]') ? el : el.querySelector('select, [data-select-menu]')); })()`;
    const next = await evaluate(`const s = ${vsel}; return s ? [...s.options].map((o) => o.value).find((v) => v && v !== s.value) ?? null : null;`);
    if (next) await pick(vsel, next);
    const saved = next ? (await saveNow())[0]?.body : null;
    const fo = saved?.rows?.find((x) => x.bus_label === "B");
    check("开关没登记 · admin 改了别的车再存：已转出去那台车的 farm_out true + partner_id 原样带回", fo?.farm_out === true && fo.partner_id != null, JSON.stringify(fo ?? saved ?? next));
  }
  await openDay(D_NEW, `document.querySelectorAll('[data-sec="bus_tour:3"] .vrow').length === 2`);
  await sleep(800);
  check("开关没登记 · admin：第二台车没有 ⇄ Farm out 键，其余 Dispatch 照常", await evaluate("return !document.querySelector('[data-farm-out-on]') && document.querySelectorAll('[data-sec=\"bus_tour:3\"] .vrow').length === 2;"));
  // ── 题 8：没勾 orders.money_view ⇒ Farm out 名单的 Payable 整栏不出、不能输入，也不提「Payable is not set」；勾了照旧 ──
  for (const [label, perms, see] of [
    ["员工没勾 orders.money_view", ["dispatch.view", "dispatch.edit", "dispatch.send", "manifests.view"], false],
    ["员工勾了 orders.money_view", ["dispatch.view", "dispatch.edit", "dispatch.send", "manifests.view", "orders.money_view"], true],
  ]) {
    await ctl({ foVis: "staff", resetFo: true, staffPerms: perms, extraWidgets: [{ key: "farm_out_dispatch", label: "Dispatch · Farm out", visibility: "staff", default: "super_admin_only", visible_to_me: true }] });
    await openDay(D_FO, `document.querySelector('[data-farm-out-guests]')`);
    await evaluate(`${guestsBtn}.click();`);
    await waitFor(farmOrder("CHDF003"));
    await sleep(300);
    const st = await evaluate(`const g = document.querySelector('[data-farm-out-guests]'); const h = [...g.querySelectorAll('thead th')].map(t => t.textContent.trim()); const r = ${farmOrder("CHDF001")}; return { head: h.includes('Payable'), input: !!g.querySelector('[aria-label^="Payable for"]'), money: [...g.querySelectorAll('input')].some(i => i.value.includes('$305')), note: !!g.querySelector('[data-no-payable]'), cells: r.children.length === h.length };`);
    check(`${label}：Farm out 名单 ${see ? "有" : "没有"} Payable 栏（表头、输入框、$305）${see ? "" : "，不提 Payable is not set"}`, st.head === see && st.input === see && st.money === see && (see || !st.note) && st.cells, JSON.stringify(st));
  }
  // ── G263 v3（Annie「同意推荐，动手」，题 a A）：每单选产品；后端带 product_options 才出 Product 列 ──
  {
    const WIDGET = [{ key: "farm_out_dispatch", label: "Dispatch · Farm out", visibility: "staff", default: "super_admin_only", visible_to_me: true }];
    const pick = (label, v) => `const el = document.querySelector('[aria-label="${label}"]'); return $sel(el, '${v}');`;
    const headsOf = "return [...document.querySelector('[data-farm-out-guests]').querySelectorAll('thead th')].map(t => t.textContent.trim());";
    const openGuests = async () => {
      await openDay(D_FO, `document.querySelector('[data-farm-out-guests]')`);
      await evaluate(`${guestsBtn}.click();`);
      await waitFor(farmOrder("CHDF003"));
      await sleep(300);
    };
    await ctl({ staffPerms: null, extraWidgets: null, foVis: "staff", resetFo: true, foProducts: false });
    await openGuests();
    check("G263 旧后端（没有 product_options）：Farm out 名单没有 Product 列、没有黄字", await evaluate(`const h = (() => { ${headsOf} })(); return !h.includes('Product') && !document.querySelector('[data-no-product]');`));

    await ctl({ resetFo: true, foProducts: "multi" });
    await openGuests();
    const h = await evaluate(headsOf);
    const i = h.indexOf("Product");
    check("G263：Product 列在 Adult / Child / Infant 后面、Pick-up hotel 前面；每行格数 = 表头数", i > 0 && h[i - 1] === "Adult / Child / Infant" && h[i + 1] === "Pick-up hotel" && (await evaluate(`return ${farmOrder("CHDF001")}.children.length === ${h.length};`)), JSON.stringify(h));
    check("G263：选了的单下拉显示全名、普通框；没选的写 Pick a product、虚线琥珀框（同 Choose hotel…），选项是后端给的全名", await evaluate(`const a = document.querySelector('[aria-label="Product for ZZ Test Sent"]'), c = document.querySelector('[aria-label="Product for ZZ Test Three"]'); return a.value === '701' && a.selectedOptions[0].textContent === 'West Rim Premium Pass - Partner A' && !/border-dashed/.test(a.className) && c.value === '' && /border-dashed/.test(c.className) && /e7b75a/.test(c.className) && JSON.stringify([...c.options].map(o => o.textContent)) === JSON.stringify(['Pick a product', 'West Rim Premium Pass - Partner A', 'West Rim Admission Only - Partner A']);`));
    check("G263：表下黄字 Product is not picked for 2 orders.；应付那句改成 Pick a product, or type an amount.", await evaluate(`const n = document.querySelector('[data-no-product]'); return n?.textContent.trim() === 'Product is not picked for 2 orders.' && getComputedStyle(n).color === 'rgb(138, 90, 0)';`), await evaluate("return document.querySelector('[data-no-product]')?.textContent;"));
    let b0 = (await mockLog()).length;
    await evaluate(pick("Product for ZZ Test Three", "702"));
    const pr0 = (await waitReq(b0, foPatch))[0];
    check("G263：选产品 ⇒ PATCH /api/farm-out/orders/CHDF003 {rate_item_id: 702}（只带这一项）", pr0?.path.endsWith("/CHDF003") && pr0.q.date === D_FO && JSON.stringify(pr0.body) === JSON.stringify({ rate_item_id: 702 }), JSON.stringify(pr0));
    check("G263：存好重读：下拉换成选的产品、黄字变 1 order、应付按产品重算 $83.00", await waitFor(`document.querySelector('[aria-label="Product for ZZ Test Three"]')?.value === '702' && document.querySelector('[data-no-product]')?.textContent.trim() === 'Product is not picked for 1 order.' && document.querySelector('[aria-label="Payable for ZZ Test Three"]')?.value === '$83.00'`), await evaluate(`return [document.querySelector('[aria-label="Product for ZZ Test Three"]')?.value, document.querySelector('[data-no-product]')?.textContent, document.querySelector('[aria-label="Payable for ZZ Test Three"]')?.value].join(' | ');`));
    b0 = (await mockLog()).length;
    await evaluate(pick("Product for ZZ Test Three", ""));
    const pr1 = (await waitReq(b0, foPatch))[0];
    check("G263：改回 Pick a product ⇒ {rate_item_id: null}，又出虚线框", JSON.stringify(pr1?.body) === JSON.stringify({ rate_item_id: null }) && (await waitFor(`document.querySelector('[aria-label="Product for ZZ Test Three"]')?.value === '' && /border-dashed/.test(document.querySelector('[aria-label="Product for ZZ Test Three"]').className)`)), JSON.stringify(pr1?.body));

    await ctl({ resetFo: true, foProducts: "single" });
    await openGuests();
    check("G263：团只有一个产品 ⇒ 直接写全名、没有下拉、没有黄字（后端自动用它）", await evaluate(`const names = [...document.querySelectorAll('[data-farm-out-guests] [data-product-name]')].map(e => e.textContent); return names.length === 3 && names.every(n => n === 'West Rim VOF-H/D - Partner A') && !document.querySelector('[aria-label^="Product for"]') && !document.querySelector('[data-no-product]');`));

    // 没勾 orders.money_view：先照后端推荐「不能改」（等 Annie），只读显示，不发 PATCH（后端会 403）
    await ctl({ resetFo: true, foProducts: "multi", staffPerms: ["dispatch.view", "dispatch.edit", "dispatch.send", "manifests.view"], extraWidgets: WIDGET });
    b0 = (await mockLog()).length;
    await openGuests();
    check("G263 没勾 orders.money_view：产品只读（选了的写全名、没选的琥珀字 Not picked），没有下拉、没发 PATCH；黄字照样提醒", (await evaluate(`const cell = (n) => document.querySelector('[data-farm-order="' + n + '"] [data-product-cell]'); return !document.querySelector('[aria-label^="Product for"]') && cell('CHDF001').textContent.trim() === 'West Rim Premium Pass - Partner A' && cell('CHDF003').textContent.trim() === 'Not picked' && document.querySelector('[data-no-product]')?.textContent.trim() === 'Product is not picked for 2 orders.';`)) && (await since(b0, foPatch)).length === 0);
    await ctl({ staffPerms: null, extraWidgets: null, foProducts: false, resetFo: true });
  }

  await ctl({ staffPerms: null, extraWidgets: null });
  await ctl({ foVis: "staff", resetFo: true });
  await openDay(D_FO, `document.querySelector('[data-farm-out-guests]')`);
  await evaluate(`${guestsBtn}.click();`);
  await waitFor(farmOrder("CHDF003"));

  // 改时间 / 应付 / 酒店，改了就存
  let b = (await mockLog()).length;
  await evaluate(`const el = document.querySelector('[aria-label="Departure time for ZZ Test Two"]'); $setValue(el, '7:05 AM'); el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));`);
  let pr = (await waitReq(b, foPatch))[0];
  check("改发车时间：PATCH /api/farm-out/orders/CHDF002?date=… {depart_time: '07:05'}", pr?.path.endsWith("/CHDF002") && pr.q.date === D_FO && pr.q.manifest_id === "3" && JSON.stringify(pr.body) === JSON.stringify({ depart_time: "07:05" }), JSON.stringify(pr));
  await waitFor(`document.querySelector('[aria-label="Departure time for ZZ Test Two"]')?.value === '7:05 AM'`);
  b = (await mockLog()).length;
  await evaluate(`const el = document.querySelector('[aria-label="Departure time for ZZ Test Two"]'); $setValue(el, 'abc'); el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));`);
  await sleep(500);
  check("读不懂的时间：不发请求、框标红、恢复原值", (await since(b, foPatch)).length === 0 && (await evaluate(`const el = document.querySelector('[aria-label="Departure time for ZZ Test Two"]'); return el.value === '7:05 AM' && /b3261e/.test(el.className);`)));
  b = (await mockLog()).length;
  await evaluate(`const el = document.querySelector('[aria-label="Payable for ZZ Test Two"]'); $setValue(el, '$250'); el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));`);
  pr = (await waitReq(b, foPatch))[0];
  check("改应付 $250：{payable_amount: 250}", JSON.stringify(pr?.body) === JSON.stringify({ payable_amount: 250 }), JSON.stringify(pr?.body));
  await waitFor(`document.querySelector('[aria-label="Payable for ZZ Test Two"]')?.value === '$250.00'`);

  // 发通知
  await evaluate(`document.querySelector('[data-farm-out-send]').click();`);
  await waitFor(`document.querySelector('[role=dialog]') && document.querySelector('[data-notice-row="CHDF003"]')`);
  await waitFor(`document.querySelector('[data-notice-preview]')?.textContent.includes('Thank you')`);
  check("发送窗：三行；已发过的行淡黄、默认不勾；缺酒店的行红、不能勾，写 Missing pick-up location", await evaluate(`const f = document.querySelector('[data-notice-row="CHDF001"]'), m = document.querySelector('[data-notice-row="CHDF003"]'), t = document.querySelector('[data-notice-row="CHDF002"]'); return /fff8e1/.test(f.className) && !f.querySelector('input[type=checkbox]').checked && f.querySelector('input[type=checkbox]').disabled && /Sent by Annie on/.test(f.textContent) && /fdecec/.test(m.className) && m.querySelector('input[type=checkbox]').disabled && m.textContent.includes('Missing pick-up location') && t.querySelector('input[type=checkbox]').checked;`));
  check("发送窗：标题条灰蓝（#475569）、有 Phone / Email 两列，显示后端给的号码 / 邮箱，没有写 —", await evaluate(`const d = document.querySelector('[role=dialog]'); const head = [...d.querySelectorAll('div')].find(x => x.textContent.startsWith('Guests on the farm out vehicle') && x.className.includes('bg-[#475569]')); const ths = [...d.querySelectorAll('thead th')].map(x => x.textContent.trim()); const r3 = d.querySelector('[data-notice-row="CHDF003"]'); const r1 = d.querySelector('[data-notice-row="CHDF001"]'); return !!head && ths.includes('Phone') && ths.includes('Email') && r1.querySelector('[data-notice-phone]').textContent === '+1 702 555 0142' && r1.querySelector('[data-notice-email]').textContent === 'zz.guest@example.com' && r3.querySelector('[data-notice-email]').textContent === '—';`));
  // 浅色底板（Annie 2026-11-27「检查所有浅色底板」）：以前标题条同时带 previewHeaderClass 的浅蓝底，浅蓝压过灰蓝 ⇒ 浅底白字。看算出来的颜色，不只看类名。
  for (const w of [1600, 390]) {
    await cdp("Emulation.setDeviceMetricsOverride", { width: w, height: w === 390 ? 844 : 1000, deviceScaleFactor: 1, mobile: w === 390 });
    await sleep(300);
    await evaluate(CONTRAST_HELPERS);
    const m = await evaluate("const d = document.querySelector('[role=dialog]'); const head = [...d.querySelectorAll('div')].find(x => x.textContent.startsWith('Guests on the farm out vehicle') && x.className.includes('bg-[#475569]')); return { bg: getComputedStyle(head).backgroundColor, title: $contrastOf(head.querySelector('b')).ratio, count: $contrastOf(head.querySelector('span')).ratio, bad: $lowContrast(d, 4.5, { lightOnly: true }) };");
    check(`发送窗 ${w}：标题条真的是灰蓝底（#475569）、白字对比度 ≥ 4.5；窗里浅色底上没有浅色字（白 / 近白）`, m.bg === "rgb(71, 85, 105)" && m.title >= 4.5 && m.count >= 4.5 && m.bad.length === 0, JSON.stringify(m));
  }
  await cdp("Emulation.clearDeviceMetricsOverride");
  check("按钮：Send 1 notice (SMS + Email)；右边是通知原文", await evaluate(`return document.querySelector('[data-farm-out-send-go]').textContent.replace(/\\s+/g, ' ').trim() === 'Send 1 notice (SMS + Email)' && document.body.textContent.includes('Subject: Your West Rim pick-up');`), await evaluate(`return document.querySelector('[data-farm-out-send-go]').textContent;`));
  check("135 题 2 B：Step 2 How to use — Buses & drivers 第 16 条写 Send farm out notice 的确认框（在 Arrange seats 后、yellow bar 前；G388 bus letters、G368 必填、G420 Add hotel 分组、12-13 填位、12-15 助理、12-24 Relay 红字、G485 手填 bus letter、Private Tour 手填酒店各加了一条）", await evaluate(`const li = document.querySelector('[data-howto-farm-out-other-day]'); if (!li) return false; const t = li.textContent.replace(/\\s+/g, ' ').trim(); const prev = li.previousElementSibling.textContent, next = li.nextElementSibling.textContent; return t === 'Send farm out notice: if the day is not today (Los Angeles time), a box shows that day in large red letters. Click “Yes, I need to send for …” only if you really mean to send for that day; Cancel sends nothing. Farm out notices are usually sent the day before, so the box shows almost every time.' && [...li.parentElement.children].indexOf(li) === 15 && prev.includes('Arrange seats') && next.includes('A yellow bar');`), await evaluate(`const li = document.querySelector('[data-howto-farm-out-other-day]'); return li ? [...li.parentElement.children].indexOf(li) + ': ' + li.textContent : 'none';`));
  // 135：发的日子不是今天（今天 10-17、发 10-18）⇒ 先弹 This is not today；Cancel 不发（Annie 2026-11-13「135还是提醒一下吧，告诉staff他发的是这个日期，要他们确认」）
  await evaluate("window.__laToday = '2026-10-17';");
  b = (await mockLog()).length;
  await evaluate(`document.querySelector('[data-farm-out-send-go]').click();`);
  await waitFor(`!!document.querySelector('[data-other-day-confirm]')`, 5000);
  const foBox = await evaluate(`const o = document.querySelector('[data-other-day-confirm]'); const d = o.querySelector('[data-other-day-date]'); return { text: o.textContent.replace(/\\s+/g, ' '), date: d.textContent, color: getComputedStyle(d).color, yes: o.querySelector('[data-other-day-yes]').textContent };`);
  check("135 Farm out：不是今天 ⇒ 先弹框，写 You are about to send 1 farm out notice for、日期 Sun, Oct 18 红字、确认键 Yes, I need to send for Sun, Oct 18；还没发", foBox.text.includes('You are about to send 1 farm out notice for') && foBox.date === 'Sun, Oct 18' && foBox.color === 'rgb(163, 45, 45)' && foBox.yes === 'Yes, I need to send for Sun, Oct 18' && (await since(b, foSend)).length === 0, JSON.stringify(foBox));
  if (process.env.SHOT_DIR) { await sleep(250); const r = await cdp("Page.captureScreenshot", { format: "png" }); require("fs").mkdirSync(process.env.SHOT_DIR, { recursive: true }); require("fs").writeFileSync(require("path").join(process.env.SHOT_DIR, "dispatch-other-day-farm-out.png"), Buffer.from(r.data, "base64")); }
  await evaluate(`document.querySelector('[data-other-day-confirm]').querySelector('[data-other-day-cancel]').click();`);
  await sleep(400);
  check("135 Farm out：Cancel 什么都不发、框关掉、发送窗还在", (await since(b, foSend)).length === 0 && (await evaluate(`return !document.querySelector('[data-other-day-confirm]') && !!document.querySelector('[data-farm-out-send-go]');`)));
  // 135：页面以为是今天、后端认为不是（开着页面过了半夜）⇒ 不弹框、不带 confirm_date ⇒ 后端 400，红字照原文
  await evaluate("window.__laToday = '2026-10-18';");
  await ctl({ foToday: '2026-10-17' });
  b = (await mockLog()).length;
  await evaluate(`document.querySelector('[data-farm-out-send-go]').click();`);
  await waitFor(`document.body.textContent.includes('Stopped:')`, 8000);
  check("135 Farm out 后端拒（不是今天又没带 confirm_date）：没弹框、请求不带 confirm_date，红字照后端原文", !(await evaluate(`return !!document.querySelector('[data-other-day-confirm]');`)) && !('confirm_date' in ((await since(b, foSend))[0]?.body ?? {})) && (await evaluate(`return document.body.textContent.includes('This send is for Sunday, October 18 (2026-10-18), not today. Confirm that date to send.');`)), await evaluate(`return document.querySelector('[role=dialog]')?.textContent;`));
  await ctl({ foToday: null });
  await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Close').click();`);
  await waitFor(`!document.querySelector('[role=dialog]')`);
  await evaluate(`document.querySelector('[data-farm-out-send]').click();`);
  await waitFor(`document.querySelector('[role=dialog]') && document.querySelector('[data-notice-row="CHDF003"]')`);
  await waitFor(`document.querySelector('[data-notice-preview]')?.textContent.includes('Thank you')`);
  b = (await mockLog()).length;
  await evaluate(`document.querySelector('[data-farm-out-send-go]').click();`);
  let sr = (await waitReq(b, foSend))[0];
  check("发送：只发 CHDF002、channel both、send_anyway 空", JSON.stringify(sr?.body) === JSON.stringify({ date: D_FO, orders: [{ manifest_id: 3, order_number: "CHDF002" }], channel: "both", send_anyway: [] }), JSON.stringify(sr?.body));
  await waitFor(`document.body.textContent.includes('Send results') && document.body.textContent.includes('Failed: number unreachable')`);
  // 置顶 109 Q2：任一渠道发出就算 Sent（以前后端把「邮件发出、短信失败」算 Failed）。
  check("结果：Email Sent、SMS 红字写明失败原因；邮件发出 ⇒ Sent 1 / Failed 0 / No contact 0 / Not sent 0 / Total 1（置顶 109）", await evaluate(`const s = [...document.querySelectorAll('[data-stat]')].map(e => e.textContent).join(','); const td = [...document.querySelectorAll('[role=dialog] tbody td')].find((x) => x.textContent === 'Failed: number unreachable'); return !!td && getComputedStyle(td).color === 'rgb(163, 45, 45)' && s === '1,0,0,0,1';`), await evaluate(`return [...document.querySelectorAll('[data-stat]')].map(e => e.textContent).join(',');`));
  check("置顶 109 Q7：Farm out 通知结果 Sent 数字、逐单 Sent 绿字 #3B6D11", await evaluate(`const st = document.querySelector('[data-stat]'); const cell = [...document.querySelectorAll('[role=dialog] tbody td')].find((td) => td.textContent === 'Sent'); return getComputedStyle(st).color === 'rgb(59, 109, 17)' && !!cell && getComputedStyle(cell).color === 'rgb(59, 109, 17)';`));
  await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Close').click();`);
  await waitFor(`!document.querySelector('[role=dialog]')`);
  await waitFor(`/Notice sent by Annie on/.test(${farmOrder("CHDF002")}.textContent)`);

  // 重发：Send anyway + 只发短信
  await evaluate(`document.querySelector('[data-farm-out-send]').click();`);
  await waitFor(`document.querySelector('[data-notice-row="CHDF001"]')`);
  await evaluate(`[...document.querySelectorAll('[role=dialog] [role=radio]')].find(r => r.textContent.includes('SMS only')).click();`);
  await evaluate(`document.querySelector('[data-notice-row="CHDF001"] label input').click();`);
  await sleep(200);
  check("勾 Send anyway：这一行被选上、按钮变 Send 1 notice (SMS only)", await evaluate(`return document.querySelector('[data-farm-out-send-go]').textContent.replace(/\\s+/g, ' ').trim() === 'Send 1 notice (SMS only)';`), await evaluate(`return document.querySelector('[data-farm-out-send-go]').textContent;`));
  b = (await mockLog()).length;
  await ctl({ foSendErr: true });
  // 135：这次当成不是今天 ⇒ 先弹框，点 Yes 才发、带 confirm_date
  await evaluate("window.__laToday = '2026-10-17';");
  await evaluate(`document.querySelector('[data-farm-out-send-go]').click();`);
  await waitFor(`!!document.querySelector('[data-other-day-confirm]')`, 5000);
  await evaluate(`document.querySelector('[data-other-day-confirm]').querySelector('[data-other-day-yes]').click();`);
  sr = (await waitReq(b, foSend))[0];
  await evaluate("window.__laToday = '2026-10-18';");
  check("重发：order_numbers CHDF001、channel sms、send_anyway 带上它；135 不是今天点了 Yes ⇒ 带 confirm_date", JSON.stringify(sr?.body) === JSON.stringify({ date: D_FO, orders: [{ manifest_id: 3, order_number: "CHDF001" }], channel: "sms", send_anyway: ["CHDF001"], confirm_date: D_FO }), JSON.stringify(sr?.body));
  await waitFor(`document.body.textContent.includes('Stopped:')`);
  check("某一批出错：停下，写明哪些可能已发、去 Send Log 核对", await evaluate(`const t = document.body.textContent; return t.includes('Stopped:') && t.includes('Send Log') && t.includes('CHDF001');`));
  await ctl({ foSendErr: false });
  await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Close').click();`);

  // G129（Annie 2026-10-19「G129 动手」）：缺资料的单（CHDF003 没选酒店）最右一列有 Send anyway，勾上照发、提醒缺的那项会是空的。
  await evaluate(`document.querySelector('[data-farm-out-send]').click();`);
  await waitFor(`document.querySelector('[data-notice-row="CHDF003"]')`);
  await waitFor(`document.querySelector('[data-notice-row="CHDF003"]').textContent.includes('Missing pick-up location')`);
  const m3 = `document.querySelector('[data-notice-row="CHDF003"]')`;
  check("缺资料的行：红、最右一列有 Send anyway（没勾），行首勾选框灰着，没有说明", await evaluate(`const r = ${m3}; const c = r.querySelector('input[data-send-anyway]'); return /fdecec/.test(r.className) && !!c && !c.checked && r.querySelector('input[type=checkbox]').disabled && !document.querySelector('[data-send-anyway-note]');`));
  await evaluate(`${m3}.querySelector('input[data-send-anyway]').click();`);
  await sleep(200);
  check("勾 CHDF003 的 Send anyway：行淡黄、行首框可用并勾上、按钮 Send 1 notice、出现说明（缺 pick-up location、那部分会是空的、Send Log 留痕）", await evaluate(`const r = ${m3}; const n = document.querySelector('[data-send-anyway-note]'); const go = document.querySelector('[data-farm-out-send-go]'); const f = r.querySelector('input[type=checkbox]'); return /fff8e1/.test(r.className) && !/fdecec/.test(r.className) && !f.disabled && f.checked && go.textContent.replace(/\s+/g, ' ').trim() === 'Send 1 notice (SMS + Email)' && !!n && n.textContent.includes('CHDF003') && n.textContent.includes('pick-up location') && n.textContent.includes('blank') && n.textContent.includes('Send Log');`), await evaluate(`return document.querySelector('[data-farm-out-send-go]').textContent + ' | ' + (document.querySelector('[data-send-anyway-note]')?.textContent ?? 'no note');`));
  // CHDF001 / CHDF002 前面已经发过（默认不勾），这一次就只发 CHDF003。
  // 置顶 109：这一次用新后端（每行带 outcome），CHDF003 没号码也没邮箱 ⇒ No contact（以前算 Failed）。
  await ctl({ newOutcome: true, foNoContact: "CHDF003" });
  b = (await mockLog()).length;
  await evaluate(`document.querySelector('[data-farm-out-send-go]').click();`);
  sr = (await waitReq(b, foSend))[0];
  check("Send anyway 发送：只发 CHDF003，send_anyway 带上它", JSON.stringify(sr?.body) === JSON.stringify({ date: D_FO, orders: [{ manifest_id: 3, order_number: "CHDF003" }], channel: "both", send_anyway: ["CHDF003"] }), JSON.stringify(sr?.body));
  await waitFor(`document.body.textContent.includes('Send results')`);
  check("新后端：CHDF003 没号码也没邮箱 ⇒ Sent 0 / Failed 0 / No contact 1 / Not sent 0 / Total 1，没有 Not sent 行", await evaluate(`const s = [...document.querySelectorAll('[data-stat]')].map(e => e.textContent).join(','); return s === '0,0,1,0,1' && !document.querySelector('[data-blocked-row]');`), await evaluate(`return [...document.querySelectorAll('[data-stat]')].map(e => e.textContent).join(',');`));
  check("新后端：CHDF003 一行灰字 No email / No number（#6B6B6B），No contact 数字灰", await evaluate(`const tr = document.querySelector('[role=dialog] tbody tr[data-outcome]'); const g = (e) => getComputedStyle(e).color === 'rgb(107, 107, 107)'; const st = [...document.querySelectorAll('[data-stat]')][2]; return tr.dataset.outcome === 'no_contact' && tr.children[2].textContent === 'No email' && tr.children[3].textContent === 'No number' && g(tr.children[2]) && g(tr.children[3]) && g(st);`), await evaluate(`return document.querySelector('[role=dialog] tbody tr')?.outerHTML;`));
  await ctl({ newOutcome: false, foNoContact: "" });
  await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Close').click();`);
  await waitFor(`!document.querySelector('[role=dialog]')`);

  // can_override 为 false 的（短信有运营商会拒收的字符）：没有覆盖，结果里只写原因，不出现勾选。
  await ctl({ foSmsBad: "CHDF001" });
  await evaluate(`document.querySelector('[data-farm-out-send]').click();`);
  await waitFor(`document.querySelector('[data-notice-row="CHDF001"]')`);
  await evaluate(`document.querySelector('[data-notice-row="CHDF001"] label input').click();`);
  await sleep(200);
  b = (await mockLog()).length;
  await evaluate(`document.querySelector('[data-farm-out-send-go]').click();`);
  await waitReq(b, foSend);
  await waitFor(`document.querySelector('[data-blocked-row="CHDF001"]')`);
  check("can_override=false：结果里写 Not sent + 原因，该行没有任何勾选 / Send anyway", await evaluate(`const r = document.querySelector('[data-blocked-row="CHDF001"]'); return r.textContent.includes('Not sent: The SMS has characters carriers reject') && !r.querySelector('input') && !document.querySelector('[role=dialog] input[data-send-anyway]');`));
  await ctl({ foSmsBad: "" });
  await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Close').click();`);
  await waitFor(`!document.querySelector('[role=dialog]')`);

  // 给 CHDF003 选酒店 ⇒ 时间自动出来
  b = (await mockLog()).length;
  await pick(`document.querySelector('[aria-label="Pick-up hotel for ZZ Test Three"]')`, "1");
  pr = (await waitReq(b, foPatch))[0];
  check("选酒店：{partner_location_id: 1}", JSON.stringify(pr?.body) === JSON.stringify({ partner_location_id: 1 }));
  await waitFor(`document.querySelector('[aria-label="Departure time for ZZ Test Three"]')?.value === '6:50 AM'`);
  check("选了酒店：时间按时刻表出来（6:40 / 6:50），Needs hotel 提示消失", await evaluate(`return !document.querySelector('[data-need-hotel]');`));

  // 撤销：把已发过通知的单挪回 Bus A ⇒ 提醒，不自动补发
  b = (await mockLog()).length;
  await pick(`${farmOrder("CHDF001")}.querySelector(':is(select,[data-select-menu])[aria-label^="Bus for"]')`, "A");
  await waitFor("document.querySelector('[data-farm-out-remind]')");
  check("已发过通知的单挪回 Bus A：页面提醒 already received a farm out notice，Nothing was re-sent", await evaluate(`const t = document.querySelector('[data-farm-out-remind]').textContent; return t.includes('CHDF001') && t.includes('already received a farm out notice') && t.includes('Nothing was re-sent');`));
  check("挪回后没有自动发任何通知", (await since(b, foSend)).length === 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
