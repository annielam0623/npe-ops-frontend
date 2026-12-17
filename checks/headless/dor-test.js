// 用 Chrome DevTools 协议驱动 headless Chrome，检查 Daily Operation Report（Dashboard 块、弹窗、/daily-report 页）。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const path = require("path");
const { SELECT_HELPERS } = require("./select-menu-helper");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9333;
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
const dialogs = [];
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
async function waitFor(expr, timeout = 15000) {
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
const HELPERS = `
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
    `--user-data-dir=${path.join(__dirname, "chrome-profile")}`,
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
    // 页面弹 confirm / alert 会卡住 Runtime.evaluate：记下来、按「取消」（留在本页），由检查项判断该不该弹。
    if (msg.method === "Page.javascriptDialogOpening") {
      dialogs.push(msg.params.message);
      ws.send(JSON.stringify({ id: ++msgId, method: "Page.handleJavaScriptDialog", params: { accept: false } }));
    }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    }
  };
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: SELECT_HELPERS });
  await cdp("Runtime.enable");

  try {
    await run();
    check("整套没有意外弹出 confirm / alert", dialogs.length === 0, JSON.stringify(dialogs));
  } finally {
    ws.close();
    chrome.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}
// ── Daily Operation Report 检查 ──
// 1. Dashboard 块：visible_to_me=true 才画；false / 404 不画也不请求 DOR 接口；只列未结。
// 2. 改状态 / 跟进人（主管）、员工只读。
// 3. Log an incident 弹窗：三类必填校验、Accident 日期可选 + Unknown、POST 请求体。
// 4. /daily-report 页：筛选、不可见时的提示、?id= 置顶展开。
const sel = "document.querySelector('[aria-label=\"Daily Operation Report\"]')";
const dialog = "document.querySelector('[role=dialog]')";
const BLOCK = '[aria-label="Daily Operation Report"]';
const H2 = `
${SELECT_HELPERS}
window.$field = (label) => { const l = [...document.querySelectorAll('[role=dialog] label')].find(x => x.textContent.replace('*','').trim() === label); return l && document.getElementById(l.htmlFor); };
window.$ids = (root) => [...document.querySelectorAll(root + ' li[data-report-id]')].map(li => li.dataset.reportId);
window.$dialogBtn = (t) => [...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === t);
window.$item = (id) => document.querySelector('li[data-report-id="' + id + '"]');
window.$btnIn = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === t);
`;
const laYmd = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const dorCalls = (log) => log.filter((e) => e.path.startsWith("/api/operation-reports"));
const openLog = `$btnIn(${sel}, '+ Log an incident').click();`;

async function openDashboard() {
  await goto(`${APP}/dashboard`);
  await waitFor(sel);
  await helpers();
  await evaluate(H2);
}

// ── 顶上计数点了就筛选（Annie 2026-12-16「计数筛选动手」，preview HHyFVSwTmWL2kREuXzFPnn）──
const SHOTS = path.join(__dirname, "logs");
async function shot(name) {
  const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  require("fs").mkdirSync(SHOTS, { recursive: true });
  require("fs").writeFileSync(path.join(SHOTS, name), Buffer.from(data, "base64"));
}
const CNT = (root, t) => `${root}.querySelector('[data-count-type="${t}"]')`;
// 统计块的 Open reports 也拉同一个接口（limit=1），不算 DOR 块的列表请求。
const listGets = (log) => log.filter((e) => e.path === "/api/operation-reports" && e.method === "GET" && !e.query.includes("limit=1"));

async function countFilterChecks() {
  await ctl({ reset: true, visible: true, supervisor: true, superadmin: false, lunch: false, tick: null, partner: false });
  let before = (await mockLog()).length;
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length === 3`);
  const D = sel;
  check("计数：Dashboard 四类是 button、没 aria-pressed=true、员工看不到 Lunch（还没上线）", await evaluate(`const b = [...${D}.querySelectorAll('[data-type-counts] button')]; return b.map(x => x.textContent).join('|') === 'Complaint 2|Accident 1|Emergency 0|No show 0' && b.every(x => x.getAttribute('aria-pressed') === 'false') && !${CNT(D, "lunch")};`));
  check("计数：纯彩色字（无底色、无边框、不是蓝色），颜色照旧", await evaluate(`const b = [...${D}.querySelectorAll('[data-type-counts] button')]; const s = b.map(x => getComputedStyle(x)); return s.every(x => x.backgroundColor === 'rgba(0, 0, 0, 0)' && x.borderTopWidth === '0px' && !x.color.includes('59, 130, 246')) && s[0].color === 'rgb(125, 211, 252)' && s[3].color === 'rgb(196, 181, 253)' && s[0].fontSize === '11.5px';`));
  await evaluate(`${CNT(D, "complaint")}.click();`);
  await waitFor(`$ids('${BLOCK}').join(',') === '3,2'`);
  let gets = listGets((await mockLog()).slice(before));
  check("点 Complaint：请求带 type=complaint，列表只剩 Complaint（3、2）", gets.some((e) => e.query.includes("type=complaint")));
  check("点 Complaint：上面那行「Complaint only · Open and in-progress records · 2 unresolved」", await evaluate(`return ${D}.textContent.replace(/\\s+/g, ' ').includes('Complaint only · Open and in-progress records · 2 unresolved');`));
  check("点 Complaint：它粗下划线 + aria-pressed，其余 40% 透明；别的数不变", await evaluate(`const c = ${CNT(D, "complaint")}, a = ${CNT(D, "accident")}; const sc = getComputedStyle(c), sa = getComputedStyle(a); return c.getAttribute('aria-pressed') === 'true' && sc.textDecorationLine.includes('underline') && sc.textDecorationThickness === '2px' && sc.opacity === '1' && sa.opacity === '0.4' && a.textContent === 'Accident 1';`));
  await shot("dor-count-filter-desktop.png");
  await evaluate(`${CNT(D, "accident")}.click();`);
  check("点 Accident：直接换成 Accident（只剩 1）", (await waitFor(`$ids('${BLOCK}').join(',') === '1'`)) && (await evaluate(`return ${CNT(D, "accident")}.getAttribute('aria-pressed') === 'true' && ${CNT(D, "complaint")}.getAttribute('aria-pressed') === 'false';`)));
  await evaluate(`${CNT(D, "emergency")}.click();`);
  check("点 Emergency 0：也能点，空时写 No unresolved Emergency records.", await waitFor(`${D}.textContent.includes('No unresolved Emergency records.')`));
  before = (await mockLog()).length;
  await evaluate(`${CNT(D, "emergency")}.click();`);
  await waitFor(`$ids('${BLOCK}').length === 3`);
  gets = listGets((await mockLog()).slice(before));
  check("再点 Emergency：取消，请求不带 type，回到全部 3 条 + 原来那行", gets.length >= 1 && gets.every((e) => !e.query.includes("type=")) && (await evaluate(`return ${D}.textContent.replace(/\\s+/g, ' ').includes('Open and in-progress records only · 3 unresolved') && ![...${D}.querySelectorAll('[data-type-counts] button')].some(b => b.getAttribute('aria-pressed') === 'true' || getComputedStyle(b).opacity !== '1');`)));
  check("计数是键盘可用的 button（type=button，能 focus）", await evaluate(`const c = ${CNT(D, "complaint")}; c.focus(); return document.activeElement === c && c.type === 'button';`));
  // 存了某条重拉时保持筛选
  await evaluate(`${CNT(D, "complaint")}.click();`);
  await waitFor(`$ids('${BLOCK}').join(',') === '3,2'`);
  before = (await mockLog()).length;
  await evaluate(`await $sel($item(2).querySelector(':is(select,[data-select-menu])[aria-label^="Status"]'), 'resolved');`);
  await waitFor(`$ids('${BLOCK}').join(',') === '3'`);
  gets = listGets((await mockLog()).slice(before));
  check("选着 Complaint 时改了一条：重拉仍带 type=complaint，筛选保持", gets.length >= 1 && gets.every((e) => e.query.includes("type=complaint")) && (await evaluate(`return ${CNT(D, "complaint")}.getAttribute('aria-pressed') === 'true';`)));
  check("「View reports →」不带筛选（仍是 /daily-report）", await evaluate(`return [...${D}.querySelectorAll('a')].some(a => a.textContent.includes('View reports') && a.getAttribute('href') === '/daily-report');`));
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length >= 1`);
  check("刷新后不记住：回到全部、都没选", await evaluate(`return ![...${D}.querySelectorAll('[data-type-counts] button')].some(b => b.getAttribute('aria-pressed') === 'true');`));

  // Super Admin、Lunch 还没上线：灰字 + SOON，点不了，不发 type=lunch
  await ctl({ reset: true, superadmin: true, visible: true, supervisor: true, lunch: false });
  before = (await mockLog()).length;
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length === 3`);
  check("Super Admin、Lunch 未上线：排最后的是灰色「Lunch SOON」，不是 button", await evaluate(`const l = ${CNT(D, "lunch")}; const all = [...${D}.querySelectorAll('[data-count-type]')]; return !!l && l.tagName !== 'BUTTON' && all[all.length - 1] === l && l.textContent.replace(/\\s+/g, '') === 'LunchSOON' && l.getAttribute('aria-disabled') === 'true' && /(0\\.45\\))$/.test(getComputedStyle(l).color);`), await evaluate(`const l = ${CNT(D, "lunch")}; return JSON.stringify([l && l.tagName, l && l.textContent, l && getComputedStyle(l).color, [...${D}.querySelectorAll('[data-count-type]')].map(x => x.dataset.countType)]);`));
  await evaluate(`${CNT(D, "lunch")}.click();`);
  await sleep(800);
  check("Super Admin 点灰色 Lunch：不发请求、不筛选", !listGets((await mockLog()).slice(before)).some((e) => e.query.includes("type=")) && (await evaluate(`return $ids('${BLOCK}').length === 3;`)));

  // Lunch 上线（counts 有 lunch 键）：粉色可点、员工也看得到
  await ctl({ reset: true, superadmin: false, supervisor: false, visible: true, lunch: true });
  before = (await mockLog()).length;
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length === 4`);
  check("Lunch 上线后：员工看到粉色「Lunch 1」button，排最后", await evaluate(`const l = ${CNT(D, "lunch")}; return !!l && l.tagName === 'BUTTON' && l.textContent === 'Lunch 1' && getComputedStyle(l).color === 'rgb(249, 168, 212)' && [...${D}.querySelectorAll('[data-count-type]')].pop() === l;`));
  await evaluate(`${CNT(D, "lunch")}.click();`);
  await waitFor(`$ids('${BLOCK}').join(',') === '9'`);
  check("点 Lunch：请求 type=lunch，列表只剩 Lunch 那条，标签写 Lunch（粉）", listGets((await mockLog()).slice(before)).some((e) => e.query.includes("type=lunch")) && (await evaluate(`const tag = $item(9).querySelector('span'); return tag.textContent.trim() === 'Lunch' && getComputedStyle(tag).color === 'rgb(249, 168, 212)' && ${D}.textContent.includes('Lunch only');`)));

  // /daily-report：点计数 = Type 下拉选这一类，两边同步
  await ctl({ reset: true, superadmin: false, supervisor: true, visible: true, lunch: false });
  await goto(`${APP}/daily-report`);
  await waitFor(`document.querySelector('li[data-report-id]')`);
  await helpers();
  await evaluate(H2);
  const M = "document.querySelector('main')";
  const typeSel = `document.querySelector('[aria-label="Type filter"]')`;
  check("/daily-report：计数排同样是 button，员工看不到 Lunch，Type 下拉里没有 Lunch", (await evaluate(`return [...${M}.querySelectorAll('[data-type-counts] button')].length === 4 && !${CNT(M, "lunch")};`)) && !(await evaluate(`return (await $selOptions(${typeSel})).some(o => o.value === 'lunch');`)));
  before = (await mockLog()).length;
  await evaluate(`${CNT(M, "complaint")}.click();`);
  await waitFor(`$ids('main').join(',') === '3,2'`);
  check("/daily-report 点 Complaint：Type 下拉跟着变成 Complaint，请求 type=complaint", (await evaluate(`return $selValue(${typeSel}) === 'complaint';`)) && listGets((await mockLog()).slice(before)).some((e) => e.query.includes("type=complaint")));
  await evaluate(`await $sel(${typeSel}, 'accident');`);
  check("/daily-report 下拉选 Accident：计数里 Accident 变成选中", await waitFor(`${CNT(M, "accident")}.getAttribute('aria-pressed') === 'true' && ${CNT(M, "complaint")}.getAttribute('aria-pressed') === 'false'`));
  await evaluate(`${CNT(M, "accident")}.click();`);
  check("/daily-report 再点 Accident：取消，下拉回到 All types", await waitFor(`$selValue(${typeSel}) === '' && $ids('main').length === 3`));
  await evaluate(`${CNT(M, "emergency")}.click();`);
  check("/daily-report 点 Emergency 0：沿用 No reports match these filters.", await waitFor(`document.body.textContent.includes('No reports match these filters.')`));
  check("/daily-report How to use 多一句（原文）", await evaluate(`const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Daily Operation Report')); return d.textContent.replace(/\\s+/g, ' ').includes('Click a count at the top (Complaint, Accident, Emergency, No show, Lunch) to see only that type. Click it again to see all.');`));
  await ctl({ superadmin: true });
  await goto(`${APP}/daily-report`);
  await waitFor(`document.querySelector('li[data-report-id]')`);
  await helpers();
  check("/daily-report Super Admin、Lunch 未上线：灰 Lunch SOON，Type 下拉仍没有 Lunch", (await evaluate(`const l = ${CNT(M, "lunch")}; return !!l && l.tagName !== 'BUTTON' && l.textContent.includes('SOON');`)) && !(await evaluate(`return (await $selOptions(${typeSel})).some(o => o.value === 'lunch');`)));
  await ctl({ superadmin: false, lunch: true });
  await goto(`${APP}/daily-report`);
  await waitFor(`document.querySelector('li[data-report-id]')`);
  await helpers();
  check("/daily-report Lunch 上线后：粉色 Lunch 1 可点，Type 下拉多 Lunch", (await waitFor(`${CNT(M, "lunch")}?.tagName === 'BUTTON'`)) && (await evaluate(`return (await $selOptions(${typeSel})).some(o => o.value === 'lunch');`)));
  check("Log an incident 类型里没有 Lunch", await evaluate(`$btn('+ Log an incident').click(); await new Promise(r => setTimeout(r, 600)); const d = document.querySelector('[role=dialog]'); const ok = !!d && !d.textContent.includes('Lunch'); d && [...d.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel')?.click(); return ok;`));

  // 手机 390：计数换到标题下面单独一行，字不被缩，整页不左右晃
  await ctl({ reset: true, superadmin: true, supervisor: true, visible: true, lunch: false });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  try {
    await openDashboard();
    await waitFor(`$ids('${BLOCK}').length === 3`);
    await evaluate(`${CNT(D, "no_show")}.click();`);
    await waitFor(`${D}.textContent.includes('No unresolved No show records.')`);
    check("手机：计数在标题和按钮下面单独一行，字 11.5px（不被手机缩小规则改），选中样子同电脑", await evaluate(`const g = ${D}.querySelector('[data-type-counts]').getBoundingClientRect(); const h = ${D}.querySelector('h2').getBoundingClientRect(); const log = $btnIn(${D}, '+ Log an incident').getBoundingClientRect(); const n = ${CNT(D, "no_show")}; return g.top >= h.bottom && g.top >= log.bottom - 1 && getComputedStyle(n).fontSize === '11.5px' && getComputedStyle(n).textDecorationThickness === '2px';`));
    check("手机：No show 空时写 No unresolved No show records.；整页不左右晃", await evaluate(`return document.documentElement.scrollWidth <= window.innerWidth;`));
    await evaluate(`${D}.scrollIntoView();`);
    await sleep(300);
    await shot("dor-count-filter-phone.png");
  } finally {
    await cdp("Emulation.clearDeviceMetricsOverride");
  }
  await ctl({ superadmin: false, lunch: false });
}

// ── DOR Lunch 第一步（Annie 2026-12-16「Lunch 动手」，preview v11 F6w5dCa6nZ7LwWe8B51Mhg）──
// 列表标记、3×5 小表（红格 / 1 short）、导游没确认两种黄字、Receipts（格式拦截、上传、partner 不出）、Status Resolved。
const LUNCH_SHOTS = process.env.LUNCH_SHOTS || "";
async function lunchShot(name) {
  if (!LUNCH_SHOTS) return shot(name);
  const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  require("fs").mkdirSync(LUNCH_SHOTS, { recursive: true });
  require("fs").writeFileSync(path.join(LUNCH_SHOTS, name), Buffer.from(data, "base64"));
}
const LROW = (id, row) => `$item(${id}).querySelector('[data-lunch-row="${row}"]')`;
const LCELLS = (id, row) => `[...${LROW(id, row)}.querySelectorAll('td[data-col]')]`;
const setFiles = (id, files) => `const inp = $item(${id}).querySelector('[data-lunch-receipts] input[type=file]'); const dt = new DataTransfer(); ${files} inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true }));`;

async function lunchChecks() {
  await ctl({ reset: true, visible: true, supervisor: true, superadmin: false, partner: false, tick: null, lunch: true, lunchAll: true });
  await goto(`${APP}/daily-report`);
  await waitFor(`document.querySelector('li[data-report-id="11"]')`);
  await helpers();
  await evaluate(H2);
  check("Lunch 列表：9 标 Differences（红边红字），10 标 Guide did not confirm（黄），11 没标记", await evaluate(`const d = $item(9).querySelector('[data-lunch-flag="differences"]'); const g = $item(10).querySelector('[data-lunch-flag="guide-not-confirmed"]'); return !!d && d.textContent === 'Differences' && getComputedStyle(d).color === 'rgb(248, 113, 113)' && !!g && g.textContent === 'Guide did not confirm' && getComputedStyle(g).color === 'rgb(251, 191, 36)' && !$item(11).querySelector('[data-lunch-flag]') && !$item(9).querySelector('[data-lunch-flag="guide-not-confirmed"]');`));
  check("Lunch 列表：不写「no order #」，标签粉色 Lunch、标题照后端 headline", await evaluate(`const t = $item(9).textContent; const tag = $item(9).querySelector('span'); return !t.includes('no order #') && tag.textContent.trim() === 'Lunch' && t.includes('ZZ Test Grand Canyon South · Bus 12') && t.includes('Lunch check for ZZ Test Grand Canyon South · Bus 12 on Wed Dec 16, 2026.');`));
  check("别的类型照旧写 no order #", await evaluate(`return $item(1).textContent.includes('no order #');`));

  await evaluate(`$btnIn($item(9), 'Details').click(); $btnIn($item(10), 'Details').click(); $btnIn($item(11), 'Details').click();`);
  await waitFor(`${LROW(9, "dispatch")} && ${LROW(10, "guide")} && ${LROW(11, "current")}`);
  check("Lunch 详情：资料行 Tour date / Bus / Guide / Driver / Lunch at / Dispatch（Submitted 2 times, last by … on Dec 15, 5:04 PM）", await evaluate(`const dl = $item(9).querySelector('[data-lunch-panel] dl'); const kv = Object.fromEntries([...dl.querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling.textContent])); return kv['Tour date'] === 'Dec 16, 2026' && kv.Bus === 'ZZ Test Grand Canyon South · Bus 12' && kv.Guide === 'ZZ Test Guide Maria' && kv.Driver === 'ZZ Test Driver Tom' && kv['Lunch at'] === 'ZZ Test Canyon Café' && kv.Dispatch === 'Submitted 2 times, last by ZZ Test Kevin on Dec 15, 5:04 PM';`), await evaluate(`return $item(9).querySelector('[data-lunch-panel] dl')?.textContent;`));
  check("Lunch 小表：列头 Pax / Total / Turkey / Veggie / Roast Beef，三行 Dispatch (submitted) / Guide (confirmed) / Bus Manifest now", await evaluate(`const t = $item(9).querySelector('[data-lunch-table]'); const h = [...t.querySelectorAll('thead th')].slice(1).map(x => x.querySelector('span').textContent); const rows = [...t.querySelectorAll('tbody tr')].map(r => r.dataset.lunchRow); return h.join('|') === 'Pax|Total|Turkey|Veggie|Roast Beef' && rows.join('|') === 'dispatch|guide|current' && ${LROW(9, "dispatch")}.textContent.includes('Dispatch (submitted)') && ${LROW(9, "guide")}.textContent.includes('Guide (confirmed)') && ${LROW(9, "current")}.textContent.includes('Bus Manifest now');`));
  check("Lunch 小表：Dispatch 13 / 13 / 11 / 1 / 1（Total 前端算），名字下写谁 · 时间", await evaluate(`return ${LCELLS(9, "dispatch")}.map(c => c.textContent).join('|') === '13|13|11|1|1' && ${LROW(9, "dispatch")}.textContent.includes('ZZ Test Kevin · Dec 15, 5:04 PM') && !${LROW(9, "dispatch")}.querySelector('[data-bad]');`));
  check("Lunch 小表：Guide 14 / 14 / 8 / 3 / 3 跟 Dispatch 全不同 ⇒ 五格全红（淡红底、粗字）", await evaluate(`const c = ${LCELLS(9, "guide")}; return c.map(x => x.textContent).join('|') === '14|14|8|3|3' && c.every(x => x.hasAttribute('data-bad')) && /0\\.25\\)$/.test(getComputedStyle(c[0]).backgroundColor) && getComputedStyle(c[0]).fontWeight === '800';`), await evaluate(`return JSON.stringify(${LCELLS(9, "guide")}.map(x => [x.textContent, getComputedStyle(x).backgroundColor]));`));
  check("Lunch 小表：Bus 7 现在 7 人 6 份 ⇒ Pax 红、Total 6 不红、下面橙字「1 short」", await evaluate(`const c = ${LCELLS(10, "current")}; const se = c[1].querySelector('[data-short-extra]'); return c[0].hasAttribute('data-bad') && c[0].textContent === '7' && !c[1].hasAttribute('data-bad') && !!se && se.textContent === '1 short' && getComputedStyle(se).color === 'rgb(251, 146, 60)' && !c.slice(2).some(x => x.hasAttribute('data-bad'));`), await evaluate(`return ${LROW(10, "current")}.outerHTML.slice(0, 600);`));
  check("Lunch 小表：Total = Pax 时没有 short / extra 字", await evaluate(`return !${LROW(9, "dispatch")}.querySelector('[data-short-extra]') && !${LROW(9, "guide")}.querySelector('[data-short-extra]');`));
  check("导游没确认（团期过了）：Guide 行黄字「The guide did not confirm.」", await evaluate(`const n = $item(10).querySelector('[data-lunch-note="guide"]'); return !!n && n.textContent === 'The guide did not confirm.' && getComputedStyle(n).color === 'rgb(251, 191, 36)';`));
  check("当天导游还没按：Guide 行黄字「The guide has not confirmed yet.」；Bus Manifest now 读不到写 —", await evaluate(`const n = $item(11).querySelector('[data-lunch-note="guide"]'); const c = $item(11).querySelector('[data-lunch-note="current"]'); return !!n && n.textContent === 'The guide has not confirmed yet.' && getComputedStyle(n).color === 'rgb(251, 191, 36)' && c?.textContent === '—';`));
  check("空的资料行不出（Bus 7 没司机、Bus 3 没午餐店）", await evaluate(`const k = (id) => [...$item(id).querySelectorAll('[data-lunch-panel] dt')].map(d => d.textContent); return !k(10).includes('Driver') && !k(11).includes('Lunch at') && k(10).includes('Lunch at');`));
  check("小表下一句说明（原文）", await evaluate(`return $item(9).querySelector('[data-lunch-panel]').textContent.includes('Red = different from what Dispatch submitted. Total = Turkey + Veggie + Roast Beef.');`));
  check("History：Lunch 的 action 写成文字（Lunch submitted / Lunch confirmed on the bus / Receipt added），不显示成 Edited", await evaluate(`const t = $item(9).textContent; return !t.includes('Edited by') && t.includes('Lunch submitted by ZZ Test Kevin · Dec 15, 5:04 PM') && t.includes('Lunch confirmed on the bus by ZZ Test Guide Maria · Dec 16, 11:20 AM') && t.includes('Receipt added by ZZ Test Guide Maria · Dec 16, 12:05 PM') && !t.includes('confirmed by the guide');`), await evaluate(`return [...$item(9).querySelectorAll('div')].map(d => d.textContent).find(x => x.startsWith('History:'));`));

  // Receipts
  const RC = `$item(9).querySelector('[data-lunch-receipts]')`;
  check("Receipts：导游传的那张标「From guide」，图走 /api/operation-reports/9/receipts/1，点开新标签", await evaluate(`const li = ${RC}.querySelector('[data-receipt-id="1"]'); const a = li.querySelector('a'); return !!li.querySelector('[data-from-guide]') && li.textContent.includes('From guide · ZZ Test Guide Maria · Dec 16, 12:05 PM') && li.querySelector('img').getAttribute('src') === '/api/operation-reports/9/receipts/1' && a.target === '_blank';`));
  check("Receipts：图片加载成功（同源接口带 cookie）", await waitFor(`${RC}.querySelector('img').complete && ${RC}.querySelector('img').naturalWidth === 1`));
  check("Receipts：没有的写 No receipts yet.；Upload 蓝色，没选文件时灰着点不了", await evaluate(`const up = ${RC}.querySelector('[data-receipt-upload]'); return $item(10).querySelector('[data-lunch-receipts]').textContent.includes('No receipts yet.') && getComputedStyle(up).backgroundColor === 'rgb(59, 130, 246)' && up.disabled;`));
  await evaluate(setFiles(9, `dt.items.add(new File(['x'], 'IMG_2042.HEIC', { type: 'image/heic' })); dt.items.add(new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'BIG.jpg', { type: 'image/jpeg' }));`));
  check("Receipts：HEIC、超过 10 MB 的 jpg 前端先拦，红字原文，不进待传", (await waitFor(`${RC}.querySelectorAll('[data-receipt-error]').length === 2`)) && (await evaluate(`const e = [...${RC}.querySelectorAll('[data-receipt-error]')].map(x => x.textContent); return e[0] === 'IMG_2042.HEIC: Only JPG, PNG or WebP photos up to 10 MB can be uploaded.' && e[1] === 'BIG.jpg: Only JPG, PNG or WebP photos up to 10 MB can be uploaded.' && getComputedStyle(${RC}.querySelector('[data-receipt-error]')).color === 'rgb(248, 113, 113)' && !${RC}.querySelector('[data-receipt-chosen]') && ${RC}.querySelector('[data-receipt-upload]').disabled;`)));
  let before = (await mockLog()).length;
  await evaluate(setFiles(9, `dt.items.add(new File(['jpg'], 'IMG_2041.jpg', { type: 'image/jpeg' }));`));
  check("Receipts：选好的 jpg 列出文件名，Upload 亮起，还没传", (await waitFor(`${RC}.querySelector('[data-receipt-chosen]')?.textContent === 'IMG_2041.jpg'`)) && (await evaluate(`return !${RC}.querySelector('[data-receipt-upload]').disabled;`)) && !(await mockLog()).slice(before).some((e) => e.path.includes("/receipts")));
  await evaluate(`${RC}.querySelector('[data-receipt-upload]').click();`);
  check("Receipts：Upload ⇒ 绿字 Uploaded，新照片排在后面，待传清空", (await waitFor(`${RC}.querySelector('[data-receipt-uploaded]') && ${RC}.querySelectorAll('[data-receipt-id]').length === 2`)) && (await evaluate(`return getComputedStyle(${RC}.querySelector('[data-receipt-uploaded]')).color === 'rgb(74, 222, 128)' && !${RC}.querySelector('[data-receipt-chosen]') && !${RC}.querySelector('[data-receipt-id="2"] [data-from-guide]');`)));
  const posts = (await mockLog()).slice(before).filter((e) => e.method === "POST" && e.path === "/api/operation-reports/9/receipts");
  check("Receipts：POST /api/operation-reports/9/receipts multipart，字段名 file，带文件名", posts.length === 1 && posts[0].multipart && posts[0].file_name === "IMG_2041.jpg", JSON.stringify(posts));
  await ctl({ receiptFail: true });
  await evaluate(setFiles(9, `dt.items.add(new File(['png'], 'bad.png', { type: 'image/png' }));`));
  await waitFor(`${RC}.querySelector('[data-receipt-chosen]')`);
  await evaluate(`${RC}.querySelector('[data-receipt-upload]').click();`);
  check("Receipts：后端拒 ⇒ 红字「文件名: 后端原话」，文件留在待传", (await waitFor(`[...${RC}.querySelectorAll('[data-receipt-error]')].some(x => x.textContent === 'bad.png: That file is not a picture we can read. Use JPG, PNG or WebP.')`)) && (await evaluate(`return ${RC}.querySelector('[data-receipt-chosen]')?.textContent === 'bad.png';`)));
  await ctl({ receiptFail: false });
  // 同一页两条记录各挂离开提醒（use-leave-guard 整页一个看门的）：Bus 12 还有 bad.png 待传，在 Bus 7 传一张，传完不能弹「要离开吗」。
  check("（Bus 12 还有一张待传：它的离开提醒开着）", await evaluate(`return $item(9).querySelector('[data-lunch-receipts] [data-receipt-chosen]')?.textContent === 'bad.png';`));
  const dialogsBefore = dialogs.length;
  await evaluate(`${setFiles(10, "dt.items.add(new File([new Uint8Array(500)], 'IMG_7001.jpg', { type: 'image/jpeg' }));")}`);
  await waitFor(`$item(10).querySelector('[data-receipt-chosen]')`);
  await evaluate(`$item(10).querySelector('[data-receipt-upload]').click();`);
  await waitFor(`$item(10).querySelector('[data-receipt-uploaded]')`);
  await sleep(1500);
  check("两条记录都有离开提醒：Bus 7 传完不弹「要离开吗」，Bus 12 的待传照片还在", dialogs.length === dialogsBefore && (await evaluate(`return $item(9).querySelector('[data-receipt-chosen]')?.textContent === 'bad.png';`)), JSON.stringify(dialogs.slice(dialogsBefore)));
  // Bus 7 的提醒撤了、Bus 12 的还开着（待传照片）：点侧栏链接仍要问一次，用 Bus 12 那句；取消 = 留在本页。
  const navBefore = dialogs.length;
  await evaluate(`[...document.querySelectorAll('a[href="/dashboard"]')][0]?.click();`);
  await sleep(600);
  check("还有待传照片时点站内链接：问一次（用 Bus 12 那句），取消就留在本页", dialogs.length === navBefore + 1 && dialogs[dialogs.length - 1] === 'The photos you chose are not uploaded yet. Leave without uploading them?' && (await evaluate(`return location.pathname === '/daily-report';`)), JSON.stringify(dialogs.slice(navBefore)));
  dialogs.length = dialogsBefore;
  check("Receipts：说明一句（原文）", await evaluate(`return ${RC}.textContent.includes('JPG, PNG or WebP, up to 10 MB each. Photos can be added, not deleted.');`));

  // Status 能关
  before = (await mockLog()).length;
  await evaluate(`await $sel($item(11).querySelector(':is(select,[data-select-menu])[aria-label^="Status"]'), 'resolved');`);
  await sleep(500);
  check("Lunch：Status 改 Resolved ⇒ PATCH {status: resolved}", (await mockLog()).slice(before).some((e) => e.method === "PATCH" && e.path === "/api/operation-reports/11" && e.body.status === "resolved"));

  // 电脑截图（Bus 12 展开）
  await evaluate(`$item(9).scrollIntoView();`);
  await sleep(400);
  await lunchShot("dor-lunch-desktop.png");

  // 手机 390：列头 T / V / B、行名缩短，整页不左右晃
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  try {
    await goto(`${APP}/daily-report?id=9`);
    await waitFor(`document.querySelector('li[data-report-id="9"] [data-lunch-row="guide"]')`);
    await helpers();
    await evaluate(H2);
    check("手机：列头 Pax / Total / T / V / B，行名 Dispatch / Guide / Now", await evaluate(`const vis = (el) => [...el.querySelectorAll('span')].find(s => getComputedStyle(s).display !== 'none')?.textContent; const t = $item(9).querySelector('[data-lunch-table]'); return [...t.querySelectorAll('thead th')].slice(1).map(vis).join('|') === 'Pax|Total|T|V|B' && [...t.querySelectorAll('tbody tr')].map(r => vis(r.children[0])).join('|') === 'Dispatch|Guide|Now';`));
    check("手机：小表放得下、整页不左右晃", await evaluate(`const t = $item(9).querySelector('[data-lunch-table]'); return document.documentElement.scrollWidth <= window.innerWidth && t.getBoundingClientRect().right <= window.innerWidth;`), await evaluate(`return JSON.stringify([document.documentElement.scrollWidth, window.innerWidth, $item(9).querySelector('[data-lunch-table]').getBoundingClientRect().right]);`));
    await evaluate(`$item(9).scrollIntoView();`);
    await sleep(400);
    await lunchShot("dor-lunch-phone.png");
  } finally {
    await cdp("Emulation.clearDeviceMetricsOverride");
  }

  // partner：小表照看，没有 Receipts（后端给空列表、看图 403）
  await ctl({ supervisor: false, partner: true, tick: { switchOn: true, codes: ["report.view"] } });
  await goto(`${APP}/daily-report?id=9`);
  await waitFor(`document.querySelector('li[data-report-id="9"] [data-lunch-row="guide"]')`);
  await helpers();
  await evaluate(H2);
  check("partner：小表照看，没有 Receipts / Choose photos / Upload", await evaluate(`return !!$item(9).querySelector('[data-lunch-table]') && !$item(9).querySelector('[data-lunch-receipts]') && !$item(9).textContent.includes('Choose photos');`));
  await ctl({ reset: true, partner: false, tick: null, supervisor: true, lunch: false, lunchAll: false });
}

async function run() {
  await ctl({ reset: true, supervisor: true, visible: true, widgets404: false, reports403: false, notifyOff: true });

  // ── 1. Dashboard 块 ──
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length === 3`);
  check("Dashboard 块：只列未结 3 条（已解决的不在）", (await evaluate(`return $ids('${BLOCK}').sort().join(',');`)) === "1,2,3");
  check("上方三类计数", await evaluate(`const t = ${sel}.textContent; return t.includes('Complaint 2') && t.includes('Accident 1') && t.includes('Emergency 0');`));
  check("列表请求不带 status（后端默认未结）", dorCalls(await mockLog()).filter((e) => e.path === "/api/operation-reports" && e.method === "GET").every((e) => !e.query.includes("status")));
  check("「+ Log an incident」白底深字，不是蓝色", await evaluate(`const s = getComputedStyle($btnIn(${sel}, '+ Log an incident')); return s.backgroundColor === 'rgb(248, 250, 252)' && s.color === 'rgb(6, 16, 28)';`));
  check("「View reports →」指向 /daily-report", await evaluate(`return [...${sel}.querySelectorAll('a')].some(a => a.textContent.includes('View reports') && a.getAttribute('href') === '/daily-report');`));

  check("统计块 Open reports = 未结数 3；板块可见时才有这一项", await waitFor(`document.querySelector('[data-stat=reports]')?.textContent.replace('→', '').trim() === '3Open reports'`));
  // ── 2. 主管改状态 / 跟进人 ──
  let before = (await mockLog()).length;
  await evaluate(`await $sel($item(2).querySelector(':is(select,[data-select-menu])[aria-label^="Follow-up"]'), '9');`);
  await waitFor(`$item(2) && $item(2).querySelector(':is(select,[data-select-menu])[aria-label^="Follow-up"]').value === '9'`);
  let patches = (await mockLog()).slice(before).filter((e) => e.method === "PATCH");
  check("改跟进人：PATCH 只带 follow_up_user_id", patches.length === 1 && JSON.stringify(patches[0].body) === '{"follow_up_user_id":9}');
  before = (await mockLog()).length;
  await evaluate(`await $sel($item(2).querySelector(':is(select,[data-select-menu])[aria-label^="Status"]'), 'resolved');`);
  await waitFor(`!$item(2)`);
  patches = (await mockLog()).slice(before).filter((e) => e.method === "PATCH");
  check("改成 Resolved：PATCH status，记录从块里消失", patches.length === 1 && patches[0].body.status === "resolved");
  check("改成 Resolved 后：统计块 Open reports 跟着变成 2（不用刷新页面）", await waitFor(`document.querySelector('[data-stat=reports]')?.textContent.replace('→', '').trim() === '2Open reports'`));
  await evaluate(`$btnIn($item(1), 'Details').click();`);
  check("展开 Details：Accident 详情 + 修改记录", await waitFor(`$item(1).textContent.includes('Hotel driveway') && $item(1).textContent.includes('Registered by Annie')`));

  // ── 员工：本人登记的能改，别人的只看（Annie 10-26 G187、10-30「只能本人改」；后端 _can_edit）──
  // 登录的是 lizzie（id 8）：报告 2、3 是她登记的，1 是 Annie 登记的。
  const editable = (id) => `!!$item(${id}).querySelector('select, [data-select-menu]')`;
  await ctl({ reset: true, supervisor: false });
  before = (await mockLog()).length;
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length >= 2`);
  check("员工（开关关着）：别人登记的（1，Annie）没有状态 / 跟进人下拉，跟进人显示为文字", await evaluate(`return !${editable(1)} && $item(1).textContent.includes('Follow-up: Annie');`));
  check("员工（开关关着）：自己登记的（2、3）有状态 / 跟进人下拉，能改", await evaluate(`return ${editable(2)} && ${editable(3)};`));
  check("员工：能改自己的，所以要拉跟进人名单", (await mockLog()).slice(before).some((e) => e.path.endsWith("/assignees")));
  // 开关开着：只有 report.view ⇒ 只能改自己的；加了 report.edit ⇒ 都能改
  await ctl({ supervisor: false, tick: { switchOn: true, codes: ["dashboard.view", "report.view"] } });
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length >= 2`);
  check("开关开着、员工只有 report.view：只能改自己登记的（2、3），别人的（1）不能", await evaluate(`return !${editable(1)} && ${editable(2)} && ${editable(3)};`));
  await ctl({ tick: { switchOn: true, codes: ["dashboard.view", "report.view", "report.edit"] } });
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length >= 2`);
  check("开关开着、勾了 report.edit：别人登记的也能改", await evaluate(`return ${editable(1)} && ${editable(2)};`));
  await ctl({ supervisor: true, tick: { switchOn: true, codes: ["dashboard.view", "report.view"] } });
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length >= 2`);
  check("开关开着、主管没勾 report.edit：也只能改自己的", await evaluate(`return !${editable(1)} && ${editable(2)};`));
  // partner：一律只能看（列表页）
  await ctl({ supervisor: false, partner: true, tick: { switchOn: true, codes: ["report.view", "report.edit"] } });
  await goto(`${APP}/daily-report`);
  await waitFor("document.querySelectorAll('li[data-report-id]').length >= 2");
  await helpers();
  check("partner：自己的、别人的都不能改（勾了 report.edit 也不能）", await evaluate("return !document.querySelector('li[data-report-id] :is(select,[data-select-menu])');"));
  await evaluate(H2);
  await evaluate(`$btnIn($item(1), 'Details').click();`);
  await waitFor(`$item(1).querySelector('[data-update-id]')`);
  check("partner：展开能看 Updates，但没有输入框和 Save（G224）", await evaluate(`return $item(1).querySelectorAll('[data-update-id]').length === 2 && !$item(1).querySelector('[data-report-updates] textarea') && !$item(1).querySelector('[data-update-save]');`));
  check("partner：没有发 POST updates", !(await mockLog()).some((e) => e.method === "POST" && e.path.endsWith("/updates")));
  await ctl({ partner: false, tick: null });

  // ── 3. 弹窗 ──
  await ctl({ supervisor: true, reset: true });
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length === 3`);
  await evaluate(openLog);
  await waitFor(dialog);
  check("弹窗：Save 是蓝色提交键", await evaluate(`return getComputedStyle($dialogBtn('Save')).backgroundColor === 'rgb(59, 130, 246)';`));
  await evaluate(`$dialogBtn('Save').click();`);
  await waitFor(`${dialog}.textContent.includes('Please fill in')`);
  check("Complaint 空提交：只缺 What happened，且没有发请求", (await evaluate(`return ${dialog}.querySelector('[role=alert]').textContent;`)) === "Please fill in: What happened." && !(await mockLog()).some((e) => e.method === "POST" && e.path === "/api/operation-reports"));
  check("Complaint 默认对象 Driver，标签 Driver name", await evaluate(`return !!$field('Driver name');`));
  await evaluate(`$btnIn(${dialog}, 'Itinerary').click();`);
  check("切到 Itinerary：标签变 Itinerary or tour name", await waitFor(`$field('Itinerary or tour name')`));
  await waitFor(`$field('Follow-up').options.length > 1`);
  await evaluate(`$setValue($field('Itinerary or tour name'), 'ZZ Tour'); $setValue($field('CHD# / order'), 'CHDZZ1'); $setValue($field('What happened'), 'ZZ Too short stop'); await $sel($field('Follow-up'), '8');`);
  before = (await mockLog()).length;
  await evaluate(`$dialogBtn('Save').click();`);
  await waitFor(`!${dialog}`);
  let posts = (await mockLog()).slice(before).filter((e) => e.method === "POST");
  const b1 = posts[0]?.body || {};
  check("Complaint POST 请求体", posts.length === 1 && b1.report_type === "complaint" && b1.complaint_about === "itinerary" && b1.order_number === "CHDZZ1" && b1.subject_name === "ZZ Tour" && b1.follow_up_user_id === 8 && JSON.stringify(b1.details) === "{}" && typeof b1.client_token === "string" && b1.client_token.length > 8, JSON.stringify(b1));
  check("通知总开关关着：提示 Notifications are off，新记录出现在块里", await waitFor(`${sel}.textContent.includes('Saved. Notifications are off.') && $ids('${BLOCK}').includes('5')`));

  await ctl({ notifyOff: false });
  await evaluate(openLog);
  await waitFor(dialog);
  await evaluate(`$btnIn(${dialog}, 'Emergency').click();`);
  await waitFor(`$field('People involved')`);
  check("Emergency：没有 Accident 详情，标签 People involved", await evaluate(`return !${dialog}.textContent.includes('Accident details') && !$field('Location');`));
  await evaluate(`$setValue($field('What happened'), 'ZZ Guest fainted'); $dialogBtn('Save').click();`);
  check("通知开着：提示 People in charge notified", await waitFor(`${sel}.textContent.includes('Saved. People in charge notified.')`));
  check("置顶 109：都发出（后端 failed 空）⇒ 没有红字那行", await evaluate(`return !${sel}.querySelector('[data-dor-notify-failed]');`));

  // 置顶 109 W4 第二段：有人没通知到（failed）⇒ 绿字照旧，后面红字 Could not notify: 谁 (原因).
  await ctl({ notifyFailed: true });
  await evaluate(openLog);
  await waitFor(dialog);
  await evaluate(`$btnIn(${dialog}, 'Emergency').click();`);
  await waitFor(`$field('People involved')`);
  await evaluate(`$setValue($field('What happened'), 'ZZ Notify partial'); $dialogBtn('Save').click();`);
  check("部分没通知到：绿字 Saved. People in charge notified.，后面红字 Could not notify: reservations@… (Email could not be sent).", (await waitFor(`!!${sel}.querySelector('[data-dor-notify-failed]')`)) && (await evaluate(`const r = ${sel}.querySelector('[data-dor-notify-failed]'); return ${sel}.textContent.includes('Saved. People in charge notified.') && r.textContent === 'Could not notify: reservations@nationalparkexpress.com (Email could not be sent).' && getComputedStyle(r).color === 'rgb(248, 113, 113)';`)), await evaluate(`return ${sel}.textContent;`));
  await ctl({ notifyFailed: false, notifyAllFailed: true });
  await evaluate(openLog);
  await waitFor(dialog);
  await evaluate(`$btnIn(${dialog}, 'Emergency').click();`);
  await waitFor(`$field('People involved')`);
  await evaluate(`$setValue($field('What happened'), 'ZZ Notify none'); $dialogBtn('Save').click();`);
  check("谁都没通知到：不说 People in charge notified，只写 Saved. + 红字列两位和原因", (await waitFor(`(${sel}.querySelector('[data-dor-notify-failed]')?.textContent || '').includes('Sup (In-app notice could not be written; email could not be sent)')`)) && (await evaluate(`return !${sel}.textContent.includes('People in charge notified') && ${sel}.querySelector('[role=status]').textContent.startsWith('Saved.') && ${sel}.querySelector('[data-dor-notify-failed]').textContent.includes('reservations@nationalparkexpress.com (Email could not be sent)');`)), await evaluate(`return ${sel}.textContent;`));
  await ctl({ notifyAllFailed: false });

  // 通知出错（skipped:"error"）：记录已保存，但不能说成已通知，也不能说成开关关着
  await ctl({ notifyError: true });
  await evaluate(openLog);
  await waitFor(dialog);
  await evaluate(`$btnIn(${dialog}, 'Emergency').click();`);
  await waitFor(`$field('People involved')`);
  await evaluate(`$setValue($field('What happened'), 'ZZ Notify error case'); $dialogBtn('Save').click();`);
  check("通知出错：提示 Saved. The notification could not be sent.，不说已通知", await waitFor(`${sel}.textContent.includes('Saved. The notification could not be sent.')`));
  await ctl({ notifyError: false });
  // 同一个 client_token 再提交：duplicate:true，notification 是 null，不重复写库
  const dup = await evaluate(`const body = JSON.stringify({ report_type: 'emergency', complaint_about: null, order_number: null, subject_name: null, what_happened: 'ZZ dup', details: {}, follow_up_user_id: null, client_token: 'zz-dup-token' }); const post = () => fetch('/api/operation-reports', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body }).then(r => r.json()); const a = await post(); const b = await post(); return { aDup: a.duplicate, bDup: b.duplicate, bNote: b.notification, same: a.report.id === b.report.id };`);
  check("同一个 client_token 再提交：duplicate:true、notification 为 null、同一条记录", dup.aDup === false && dup.bDup === true && dup.bNote === null && dup.same === true, JSON.stringify(dup));

  // ── Accident ──
  await evaluate(openLog);
  await waitFor(dialog);
  await evaluate(`$btnIn(${dialog}, 'Accident').click();`);
  await waitFor(`$field('Location')`);
  const today = laYmd(new Date());
  check("Accident：日期默认今天（洛杉矶）", (await evaluate(`return $field('Accident date').value;`)) === today);
  check("Accident：不能选今天以后（max=今天）", (await evaluate(`return $field('Accident date').max;`)) === today);
  await evaluate(`$dialogBtn('Save').click();`);
  await waitFor(`${dialog}.textContent.includes('Please fill in')`);
  check("Accident 空提交：七项全部列出", (await evaluate(`return ${dialog}.querySelector('[role=alert]').textContent;`)) === "Please fill in: What happened, Accident time, Location, Vehicle #, Driver, Injuries, Police report.");
  const yesterday = laYmd(new Date(Date.now() - 86_400_000));
  await evaluate(`$setValue($field('Accident date'), '${yesterday}'); $setValue($field('Accident time'), '23:40'); $setValue($field('What happened'), 'ZZ Late entry'); $setValue($field('Location'), 'ZZ Parking lot'); $setValue($field('Injuries'), 'None'); $dialogBtn('Save').click();`);
  await waitFor(`${dialog}.textContent.includes('Vehicle #, Driver, Police report')`);
  check("车号、司机、是否报警缺了仍然拦下", (await evaluate(`return ${dialog}.querySelector('[role=alert]').textContent;`)) === "Please fill in: Vehicle #, Driver, Police report.");
  await evaluate(`[...${dialog}.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Unknown').forEach(b => b.click()); await $sel($field('Police report'), 'unknown');`);
  check("Unknown 按钮填入车号和司机", await evaluate(`return $field('Vehicle #').value === 'Unknown' && $field('Driver').value === 'Unknown';`));
  before = (await mockLog()).length;
  await evaluate(`$dialogBtn('Save').click();`);
  await waitFor(`!${dialog}`);
  posts = (await mockLog()).slice(before).filter((e) => e.method === "POST");
  const b2 = posts[0]?.body || {};
  const iso = b2.details?.occurred_at || "";
  check("Accident POST：日期是选的前一天，带洛杉矶偏移", posts.length === 1 && b2.report_type === "accident" && b2.complaint_about === null && /^\d{4}-\d{2}-\d{2}T23:40:00-0[78]:00$/.test(iso) && iso.startsWith(yesterday), iso);
  check("Accident POST：Unknown 车号 / 司机，police_report=unknown，其余字段齐", b2.details?.vehicle_no === "Unknown" && b2.details?.driver_name === "Unknown" && b2.details?.police_report === "unknown" && b2.details?.location === "ZZ Parking lot" && b2.details?.injuries === "None");

  // ── 4. 不可见 ──
  await ctl({ visible: false });
  before = (await mockLog()).length;
  await goto(`${APP}/dashboard`);
  await waitFor(`document.querySelector('main')`);
  await sleep(1500);
  check("visible_to_me=false：Dashboard 不画这一块", await evaluate(`return !${sel};`));
  check("visible_to_me=false：统计块里也没有 Open reports", await evaluate(`return !document.querySelector('[data-stat=reports]') && !!document.querySelector('[data-stat=tasks]');`));
  check("visible_to_me=false：不请求 DOR 接口", dorCalls((await mockLog()).slice(before)).length === 0);
  await ctl({ visible: true, widgets404: true });
  before = (await mockLog()).length;
  await goto(`${APP}/dashboard`);
  await waitFor(`document.querySelector('main')`);
  await sleep(1500);
  check("板块接口 404：当作不可见，不画", await evaluate(`return !${sel};`));
  check("板块接口 404：不请求 DOR 接口", dorCalls((await mockLog()).slice(before)).length === 0);
  await ctl({ widgets404: false, reports403: true });
  await goto(`${APP}/dashboard`);
  check("可见但 DOR 接口 403：块里显示错误，不崩", await waitFor(`${sel} && ${sel}.textContent.includes('Failed to load reports')`));
  await ctl({ reports403: false });

  // ── 4b. Super Admin 的「Visible to」三档控件（Annie 2026-10-24 选 A：标题行右侧；2026-10-25 改三档） ──
  await ctl({ reset: true, superadmin: true, visible: false, supervisor: true });
  before = (await mockLog()).length;
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length === 3`);
  const vcSel = `${sel}.querySelector('[data-visibility-control]')`;
  const curSel = `${vcSel}.querySelector('[role=radio][aria-checked=true]')?.dataset.visibility`;
  const pick = (v) => evaluate(`${vcSel}.querySelector('[data-visibility="${v}"]').click();`);
  check("Super Admin：员工还看不到时板块照样显示，三档控件选在 Super Admin only，写 Only Super Admin can see this，黄色虚线边框", await evaluate(`return !!${vcSel} && ${vcSel}.querySelectorAll('[role=radio]').length === 3 && ${curSel} === 'super_admin_only' && ${vcSel}.textContent.includes('Only Super Admin can see this.') && getComputedStyle(${sel}).borderStyle === 'dashed';`));
  check("控件不是蓝色（蓝色只给提交键）", await evaluate(`return [...${vcSel}.querySelectorAll('[role=radio]')].every((b) => !getComputedStyle(b).borderColor.includes('59, 130, 246') && !getComputedStyle(b).backgroundColor.includes('59, 130, 246'));`));
  await pick("staff");
  await waitFor(`${curSel} === 'staff'`);
  let puts = (await mockLog()).slice(before).filter((e) => e.method === "PUT");
  check("选 Everyone：PUT widgets.daily_operation_report=staff", puts.length === 1 && JSON.stringify(puts[0].body) === '{"widgets":{"daily_operation_report":"staff"}}');
  check("选 Everyone 后：写 Everyone can see this，边框变实线", await waitFor(`${vcSel}.textContent.includes('Everyone can see this') && getComputedStyle(${sel}).borderStyle === 'solid'`));
  await pick("admin");
  await waitFor(`${curSel} === 'admin'`);
  puts = (await mockLog()).slice(before).filter((e) => e.method === "PUT");
  check("选 Admins：PUT admin，写 Only admins and Super Admin，边框回到虚线（员工看不到）", puts.length === 2 && puts[1].body.widgets.daily_operation_report === "admin" && (await waitFor(`${vcSel}.textContent.includes('Only admins and Super Admin can see this.') && getComputedStyle(${sel}).borderStyle === 'dashed'`)));
  await ctl({ putFail: true });
  await pick("super_admin_only");
  check("PUT 失败：写出后端原话，控件留在原来那一档", await waitFor(`${sel}.textContent.includes('Could not change who can see this: mock save failed')`) && (await evaluate(`return ${curSel} === 'admin';`)));
  await ctl({ putFail: false, superadmin: false, visible: true, supervisor: true });
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length === 3`);
  check("主管 / 员工：看不到控件，也没有虚线边框", await evaluate(`return !${vcSel} && getComputedStyle(${sel}).borderStyle === 'solid';`));
  await ctl({ superadmin: false, visible: false });
  await goto(`${APP}/dashboard`);
  await sleep(1500);
  check("员工 + 板块没放出来：整块不画", await evaluate(`return !${sel};`));

  // ── 5. /daily-report 页 ──
  await ctl({ reset: true, visible: true, supervisor: true });
  await goto(`${APP}/daily-report`);
  await waitFor(`document.querySelector('li[data-report-id]')`);
  await helpers();
  await evaluate(H2);
  check("页面：默认只列未结 3 条，倒序", (await evaluate(`return $ids('main').join(',');`)) === "3,2,1");
  await evaluate(`$btnIn(document.querySelector('[aria-label="Status filter"]'), 'Resolved').click();`);
  await waitFor(`$ids('main').join(',') === '4'`);
  check("筛选 Resolved：请求 status=resolved，只剩 4", (await mockLog()).some((e) => e.path === "/api/operation-reports" && e.query.includes("status=resolved")));
  check("已解决的状态标签是绿（已处理 = 绿，Annie 2026-10-24 全站规则）", await evaluate(`const s = [...$item(4).querySelectorAll('span')].find((e) => e.textContent.trim() === 'Resolved'); return !!s && getComputedStyle(s).color === 'rgb(74, 222, 128)';`));
  await evaluate(`$btnIn(document.querySelector('[aria-label="Status filter"]'), 'All').click();`);
  check("筛选 All：四条（含已解决）", await waitFor(`$ids('main').length === 4`));
  await evaluate(`await $sel(document.querySelector('[aria-label="Type filter"]'), 'complaint');`);
  await waitFor(`$ids('main').join(',') === '3,2'`);
  check("筛选类型 Complaint", (await mockLog()).some((e) => e.query.includes("type=complaint")));
  await evaluate(`$setValue(document.querySelector('[aria-label="Search reports"]'), 'refund');`);
  await waitFor(`$ids('main').join(',') === '3'`);
  check("搜索 refund（防抖后带 q 查询）", (await mockLog()).some((e) => e.query.includes("q=refund")));
  await evaluate(`$setValue(document.querySelector('[aria-label="Search reports"]'), 'zzznothing');`);
  check("没有匹配：显示空提示", await waitFor(`document.body.textContent.includes('No reports match these filters.')`));
  await evaluate(`$setValue(document.querySelector('[aria-label="Search reports"]'), ''); await $sel(document.querySelector('[aria-label="Type filter"]'), '');`);
  await waitFor(`$ids('main').length === 4`);
  before = (await mockLog()).length;
  await evaluate(`await $sel($item(4).querySelector(':is(select,[data-select-menu])[aria-label^="Status"]'), 'open');`);
  await waitFor(`$item(4) && $item(4).querySelector(':is(select,[data-select-menu])[aria-label^="Status"]').value === 'open'`);
  check("页面里可以把已解决改回 Open（重新打开）", (await mockLog()).slice(before).some((e) => e.method === "PATCH" && e.body.status === "open"));

  await goto(`${APP}/daily-report?id=3`);
  await waitFor(`$item(3) && $item(3).textContent.includes('Registered by Annie')`);
  check("?id=3：那条置顶并自动展开（带修改记录）", await evaluate(`return document.querySelector('main li[data-report-id]').dataset.reportId === '3';`));

  // ── 5b. Updates（G224）：展开后列出，从旧到新；能看的人都能加一条 ──
  const upd = (id) => `$item(${id}).querySelector('[data-report-updates]')`;
  const updBox = (id) => `${upd(id)}.querySelector('textarea')`;
  await goto(`${APP}/daily-report`);
  await waitFor(`document.querySelectorAll('li[data-report-id]').length >= 3`);
  await helpers();
  await evaluate(H2);
  await evaluate(`$btnIn($item(1), 'Details').click(); $btnIn($item(3), 'Details').click();`);
  await waitFor(`$item(1).querySelectorAll('[data-update-id]').length === 2 && $item(3).querySelector('[data-report-updates]')?.textContent.includes('No updates yet.')`);
  check("Updates：展开后列出两条，从旧到新，写谁 · 什么时候", await evaluate(`const li = [...$item(1).querySelectorAll('[data-update-id]')]; return li.map((e) => e.dataset.updateId).join(',') === '1,2' && li[0].textContent.includes('Annie · ') && li[0].textContent.includes('ZZ Called the hotel') && li[1].textContent.includes('Jing · ');`));
  check("Updates：换行照原样显示（纯文字）", await evaluate(`const p = $item(1).querySelector('[data-update-id="2"] p'); return getComputedStyle(p).whiteSpace === 'pre-wrap' && p.textContent.includes(String.fromCharCode(10));`));
  check("Updates：修改记录里不显示 add_update", await evaluate(`const t = $item(1).textContent; return t.includes('History: Registered by Annie') && !t.includes('Edited by') && !t.includes('add_update');`));
  check("Updates：Save 是蓝色提交键，输入框最多 2000 字", await evaluate(`return getComputedStyle(${upd(1)}.querySelector('[data-update-save]')).backgroundColor === 'rgb(59, 130, 246)' && ${updBox(1)}.maxLength === 2000;`));
  check("Updates：没有的那条写 No updates yet.", await evaluate(`return ${upd(3)}.textContent.includes('No updates yet.');`));
  before = (await mockLog()).length;
  await evaluate(`${upd(1)}.querySelector('[data-update-save]').click();`);
  check("Updates：空着按 Save → 红字写后端原话", (await waitFor(`${upd(1)}.querySelector('[role=alert]')?.textContent === 'Write the update before saving.'`)) && (await evaluate(`return getComputedStyle(${upd(1)}.querySelector('[role=alert]')).color === 'rgb(248, 113, 113)';`)));
  await evaluate(`$setValue(${updBox(1)}, '  ZZ Insurance replied, claim closed.  ');`);
  await evaluate(`${upd(1)}.querySelector('[data-update-save]').click();`);
  check("Updates：Save 后写绿色 Saved，新的一条排在最后，输入框清空", (await waitFor(`${upd(1)}.querySelector('[data-update-saved]')`)) && (await evaluate(`const li = [...$item(1).querySelectorAll('[data-update-id]')]; return li.length === 3 && li[2].textContent.includes('Lizzie · ') && li[2].textContent.includes('ZZ Insurance replied, claim closed.') && ${updBox(1)}.value === '' && getComputedStyle(${upd(1)}.querySelector('[data-update-saved]')).color === 'rgb(74, 222, 128)';`)));
  const ups = (await mockLog()).slice(before).filter((e) => e.method === "POST" && e.path === "/api/operation-reports/1/updates");
  check("Updates：POST /api/operation-reports/1/updates，请求体只有 text（去掉首尾空格）", ups.length === 2 && JSON.stringify(ups[1].body) === '{"text":"ZZ Insurance replied, claim closed."}', JSON.stringify(ups.map((e) => e.body)));
  check("Updates：加一条不发 PATCH（不改报告本身）", !(await mockLog()).slice(before).some((e) => e.method === "PATCH"));
  // 绕过 maxLength 直接塞 2001 字，后端回 400 原话
  await evaluate(`$setValue(${updBox(1)}, 'x'.repeat(2001));`);
  await evaluate(`${upd(1)}.querySelector('[data-update-save]').click();`);
  check("Updates：超过 2000 字 → 红字写后端原话", await waitFor(`${upd(1)}.querySelector('[role=alert]')?.textContent === 'The update is 2001 characters - the limit is 2000.'`));
  check("Updates：失败时输入的内容留着", await evaluate(`return ${updBox(1)}.value.length === 2001;`));
  // 别人登记、自己不能改的那条，也能加 Updates（能看就能加）
  await ctl({ supervisor: false });
  await goto(`${APP}/daily-report`);
  await waitFor(`document.querySelectorAll('li[data-report-id]').length >= 3`);
  await helpers();
  await evaluate(H2);
  await evaluate(`$btnIn($item(1), 'Details').click();`);
  await waitFor(`${upd(1)} && ${updBox(1)}`);
  check("员工：别人登记的（不能改状态）也能加 Updates", await evaluate(`return !$item(1).querySelector('select, [data-select-menu]') && !!${upd(1)}.querySelector('[data-update-save]');`));
  // 后端 G224 上线前详情没有 updates：写 No updates yet.，不崩
  await ctl({ supervisor: true, noUpdates: true });
  await goto(`${APP}/daily-report?id=1`);
  await waitFor(`document.querySelector('li[data-report-id="1"]')?.textContent.includes('Registered by Annie')`);
  await helpers();
  await evaluate(H2);
  check("详情没有 updates 字段（后端没上）：写 No updates yet.，不崩", await waitFor(`$item(1).querySelector('[data-report-updates]')?.textContent.includes('No updates yet.')`));
  await ctl({ noUpdates: false });

  await countFilterChecks();
  await lunchChecks();

  await ctl({ visible: false });
  before = (await mockLog()).length;
  await goto(`${APP}/daily-report`);
  check("页面：板块不可见 → 提示还没开放", await waitFor(`document.body.textContent.includes('This section is not available yet.')`));
  check("页面：板块不可见 → 不请求 DOR 接口", dorCalls((await mockLog()).slice(before)).length === 0);
  await ctl({ widgets404: true, visible: true });
  await goto(`${APP}/daily-report`);
  check("页面：板块接口 404 → 同样当不可见", await waitFor(`document.body.textContent.includes('This section is not available yet.')`));
  await ctl({ widgets404: false });
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
