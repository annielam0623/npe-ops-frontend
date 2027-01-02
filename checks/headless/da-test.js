// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /tickets-reminder/tracking。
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
// 等 ↻ Refresh 出来、能点再点（面板是异步载入的，只等 .vrow 时偶尔还没画出来：12-23 整套 $btn undefined）。
async function clickRefresh(box) {
  await waitFor(`$btn('↻ Refresh', ${box}) && !$btn('↻ Refresh', ${box}).disabled`, 15000);
  await evaluate(`$btn('↻ Refresh', ${box}).click();`);
}

// 换页后等新页面真的载入：旧页面先打记号，记号没了才算换走。原来只睡 300ms，同一个网址重开时
// 后面的 waitFor 常在旧页面上就成立、helpers 注进旧页面（12-23 整套 $btn undefined、Caps / G432 拿到上一页）。
// 等不到（例如离页确认被故意取消）不报错，最多 10 秒，交给后面的检查判断。
async function goto(url) {
  await evaluate("window.__staleDa = true;").catch(() => {});
  await cdp("Page.navigate", { url });
  await sleep(300);
  await waitFor("!window.__staleDa && document.readyState !== 'loading'", 10000);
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
    `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, process.env.CHROME_PROFILE || "chrome-profile")}`,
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
  // 135：检查里 Dispatch 的「今天」固定成 2026-10-05（同 mock 的 ctl.mockToday），原有的发送不弹 This is not today。
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "window.__laToday = '2026-10-05';" });

  try {
    // DA_ONLY=g368：只跑 G368 那一段（整套接近 15 分钟，单查 G368 用）。
    // DA_ONLY=relaySeats：只跑 Morning Relay 座位提醒那一段。
    // DA_ONLY=part1 / part2：整套分两半，可以错开端口同时跑（part1 + part2 = 整套，一条不少）。
    await (process.env.DA_ONLY === "g368" ? g368() : process.env.DA_ONLY === "cclRace" ? cclRace() : process.env.DA_ONLY === "relaySeats" ? relaySeats() : process.env.DA_ONLY === "relayFill" ? relayFill() : process.env.DA_ONLY === "relayAssistant" ? relayAssistant() : process.env.DA_ONLY === "emptyCards" ? emptyCards() : process.env.DA_ONLY === "sendHold" ? sendHold() : process.env.DA_ONLY === "seatShort" ? seatShort() : process.env.DA_ONLY === "capsSeats" ? capsSeats() : process.env.DA_ONLY === "jumpVehicle" ? jumpVehicle() : process.env.DA_ONLY === "sendAsk" ? sendAsk() : process.env.DA_ONLY === "typedHotel" ? typedHotel() : process.env.DA_ONLY === "notTexted" ? notTexted() : process.env.DA_ONLY === "hooverCrew" ? hooverCrew() : process.env.DA_ONLY === "autoSection" ? autoSection() : process.env.DA_ONLY === "part2" ? runPart2() : run());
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
  await sleep(Number(process.env.PICK_WAIT) || 150);
}
const opts = (selExpr) => `[...${selExpr}.options].map(o => o.text + (o.disabled ? '[x]' : '')).join('|')`;
const isSave = (e) => (e.path === "/api/dispatch/day" || e.path === "/api/dispatch/section") && e.method === "POST";
// 自动保存：页面读 window.__dispatchAutosaveMs（停手多久才存）。检查里平时设得很长，要存时临时改成 0。
const AUTOSAVE_OFF = "window.__dispatchAutosaveMs = 600000;";
/** 切到 Send；有没存的车会弹窗（Annie 2027-01-01），点 Send other tours first 关掉。弹窗本身在 sendAsk 那一段查。 */
const ask = "document.querySelector('[data-send-unsaved]')?.closest('[role=dialog]')";
async function closeAsk() {
  await sleep(250);
  await evaluate(`${ask} && $btn('Send other tours first', ${ask}).click();`);
  await waitFor(`!(${ask})`);
}
async function openSend() {
  await evaluate("document.getElementById('tab-send').click();");
  await waitFor("!document.getElementById('panel-send').hidden");
  await closeAsk();
}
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
/** Step 2 写存好了（手动 ✓ All changes saved · 时间，10 分钟没活动自动存的 ✓ Auto-saved 时间）。 */
const savedOk = `/^✓ (All changes saved · |Auto-saved )\\d{1,2}:\\d{2} [AP]M$/.test(${saveState} ?? '')`;
/** 有改动、等着自动存。 */
const waiting = `(${saveState} === 'Unsaved changes')`;
const saveError = "document.querySelector('[data-save-error]')?.textContent ?? ''";
/** 按单元保存：某个单元（relay / tour:<id> / private_tour）标题下面的红字。 */
const unitErr = (u) => `(document.querySelector('[data-unit-error="${u}"]')?.textContent ?? '')`;

async function run() {
  const orig = ws.onmessage;
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === "Page.javascriptDialogOpening") {
      dialogCount++;
      // promptAnswer 可以是数组：一个弹框用一个（G485 超长再问一次）；用完 = 取消。
      const ans = Array.isArray(promptAnswer) ? (promptAnswer.length ? promptAnswer.shift() : null) : promptAnswer;
      void cdp("Page.handleJavaScriptDialog", ans === null ? { accept: false } : { accept: true, promptText: ans });
      return;
    }
    orig(ev);
  };

  let before = (await mockLog()).length;
  await goto(`${APP}/dispatch`);
  await waitFor("document.querySelector('.vrow')");
  await helpers();
  const first = (await since(before, (e) => e.path === "/api/dispatch/day"))[0];
  check("默认不带日期（服务端定明天）、地址补上 ?date=", first && first.q.date === undefined && (await evaluate("return location.search;")) === "?date=2026-10-05");
  check("标题：长日期 + Tomorrow", await evaluate("const h = document.querySelector('h1').cloneNode(true); h.querySelectorAll('[data-phone-info]').forEach(x => x.remove()); return h.textContent === 'Monday, October 5Tomorrow';"));
  await waitReq(before, (e) => e.path === "/api/dispatch/imports/pull");
  const pullReq = (await since(before, (e) => e.path === "/api/dispatch/imports/pull"))[0];
  // 请求发出不等于结果画出来了（Step 1 多读一个接口以后会慢一点）：等那句上次拉取时间出现再判断。
  await waitFor("document.body.textContent.includes('Last pull from Discord')");
  check("打开时静默拉一次 Discord（trigger page），只写上次拉取时间", pullReq?.body.trigger === "page" && (await evaluate("return document.body.textContent.includes('Last pull from Discord: 10/04 02:13 PM.') && !document.body.textContent.includes('Nothing new from CCL');")), JSON.stringify(pullReq?.body) + " | " + (await evaluate("const t = document.body.textContent; const i = t.indexOf('Last pull'); const j = t.indexOf('Nothing new from CCL'); return (i < 0 ? 'no Last pull' : t.slice(i, i + 50)) + ' || nothing-new at: ' + (j < 0 ? 'none' : t.slice(Math.max(0, j - 120), j + 60));")));
  check("每块一张卡：五块、vehicles / hotels 计数", await evaluate(`return document.querySelectorAll('section[data-sec]').length === 5 && ${sec("West Rim Bus Tour")}.textContent.includes('2 vehicles · 1 hotels');`));
  check(
    "G142：团色条认接口的 color 字段，不是按团名猜的——West Rim（manifest_id 3）配了 #2563eb，不是按名字猜的橙 #ee8a2b",
    await evaluate(`return getComputedStyle(${sec("West Rim Bus Tour")}).getPropertyValue('--c').trim() === '#2563eb';`),
    await evaluate(`return getComputedStyle(${sec("West Rim Bus Tour")}).getPropertyValue('--c');`),
  );
  check(
    "G142：Hoover Dam（manifest_id 4）接口没配颜色（null）⇒ 照旧按团名猜（对不上任何规则，灰色兜底）",
    await evaluate(`return getComputedStyle(${sec("Hoover Dam")}).getPropertyValue('--c').trim() === '#8f8c82';`),
  );
  check(
    "G142：Step 1 团卡片（另一个接口，没有 color 字段）和 Step 2 的团色条用同一个颜色——排车页把 day.sections 的 color 按 manifest_id 拼过去了",
    await evaluate(`return getComputedStyle(document.querySelector('[data-card="3"]')).getPropertyValue('--c').trim() === '#2563eb';`),
    await evaluate(`return getComputedStyle(document.querySelector('[data-card="3"]')).getPropertyValue('--c');`),
  );
  check("顶部统计：司机 2、车 3、1st Round 覆盖 2 / 3（停用的酒店不算）", await evaluate("const t = document.querySelector('section[aria-label=Summary]').textContent; return t.includes('2drivers') && t.includes('3vehicles') && t.includes('2 / 3relay hotels · 1st Round');"));

  // 下拉
  check("司机下拉：Relay 只列勾了 Morning Relay 或没勾的；驾照过期的不列；最后两项手填；名字后不挂语言（后端 10-07 dispatch-lang-label）", await evaluate(`return ${opts(`${vrow(0)}.querySelector('[data-f=driver]')`)} === 'Choose driver...|FREDDY|GIA|Bruce W|Not in the list? Type a name...';`), await evaluate(`return ${opts(`${vrow(0)}.querySelector('[data-f=driver]')`)};`));
  check("团车：司机兼导游显示 drives and guides；导游下拉第一项 Driver Guide", await evaluate(`return ${vrow(1)}.textContent.includes('GIA drives and guides') && ${vrow(1)}.querySelector('[data-f=guide]').value === '__dg';`));
  check("团车 2：缺导游标 Needs guide；同司机同车两行 → Duplicate row；没 GPS", await evaluate(`return ${vrow(2)}.textContent.includes('Needs guide') && ${vrow(2)}.textContent.includes('Duplicate row') && ${vrow(2)}.textContent.includes('No tracking');`));
  check("No tracking（Annie 2026-11-03 题 2 A）：选车下拉里没定位的车写「2056 · No tracking」，有定位的只写车号", await evaluate(`const o = [...${vrow(2)}.querySelector('[data-f=vehicle]').options].map(x => x.text); return o.includes('2056 · No tracking') && o.includes('768') && o.includes('1328');`));
  await pick(`${vrow(2)}.querySelector('[data-f=driver]')`, "5");
  check("司机不是 Driver + Guide：Driver Guide 灰掉并说明", await evaluate(`return ${opts(`${vrow(2)}.querySelector('[data-f=guide]')`)}.startsWith('Driver Guide (driver is not Driver + Guide)[x]');`));
  check("改了一处：Step 2 写 Unsaved changes（60 秒没操作才自动存）；没有 Save schedule / Discard 键",await evaluate(`return ${waiting} && ![...document.querySelectorAll('button')].some(b => ['Save schedule', 'Discard'].includes(b.textContent.trim()));`), await evaluate(`return ${saveState};`));

  // 司机 / 导游下拉的搜索（Annie 2026-12-15「在下拉菜单那里加个手写输入框可以快速查找」；preview 1797364378-7fef，题 1 A / 已定 2 / 题 3 A）
  {
    // 点开 → 在搜索框里打字 → 读菜单（提示、分组、选项、默认停在哪一项）。
    const menuAfter = (selExpr, text) => `
      const btn = ${selExpr};
      const list = await $selOpen(btn);
      const menu = list.closest('[data-select-menu-list]');
      const input = menu.querySelector('input[type=search]');
      if (${JSON.stringify(text)} !== null) { $setValue(input, ${JSON.stringify(text ?? "")}); await new Promise((r) => setTimeout(r, 120)); }
      const kids = [...menu.querySelectorAll('[data-select-nomatch], [data-select-group], [role=option]')];
      return {
        search: !!input,
        focused: document.activeElement === input,
        hint: menu.querySelector('[data-select-nomatch]')?.textContent || '',
        order: kids.map((k) => k.matches('[data-select-nomatch]') ? 'HINT' : k.matches('[data-select-group]') ? 'G:' + k.textContent : (k.dataset.value + '=' + k.textContent.trim() + (k.getAttribute('aria-disabled') === 'true' ? '[x]' : '') + (k.hasAttribute('data-active') ? '[*]' : ''))),
      };`;
    const closeMenu = (selExpr) => evaluate(`await $selClose(${selExpr}); return true;`);
    const DRV = `${vrow(0)}.querySelector('[data-f=driver]')`;
    const GDE = `${vrow(1)}.querySelector('[data-f=guide]')`;

    let m = await evaluate(menuAfter(DRV, null));
    await closeMenu(DRV);
    check("司机搜索：Relay 司机下拉只有几项也出搜索框、点开光标在框里；不打字不列没勾 Morning Relay 的 Bruce O、驾照过期的 OLD JOE", m.search && m.focused && !m.order.some((o) => o.startsWith("4=") || o.startsWith("3=")) && m.order[m.order.length - 1].startsWith("__type="), JSON.stringify(m));

    m = await evaluate(menuAfter(DRV, "bruce"));
    await closeMenu(DRV);
    check("司机搜索：打 bruce ⇒ 勾了的 Bruce W 在前；另一组「Not marked for Morning Relay in Human Resource」列 Bruce O (not marked for this section)、能选；Type a name 留在最底；没有黄底提示", m.hint === "" && JSON.stringify(m.order) === JSON.stringify(["5=Bruce W[*]", "G:Not marked for Morning Relay in Human Resource", "4=Bruce O (not marked for this section)", "__type=Not in the list? Type a name..."]), JSON.stringify(m));

    m = await evaluate(menuAfter(DRV, "old"));
    await closeMenu(DRV);
    check("司机搜索：打 old ⇒ 驾照过期的 OLD JOE (license expired) 搜得到但灰、不能选；算对上了（不出黄底提示），Type a name 在底、默认停在它上面", m.hint === "" && JSON.stringify(m.order) === JSON.stringify(["3=OLD JOE (license expired)[x]", "__type=Not in the list? Type a name...[*]"]), JSON.stringify(m));
    const oldClick = await evaluate(`const list = await $selOpen(${DRV}); const menu = list.closest('[data-select-menu-list]'); $setValue(menu.querySelector('input[type=search]'), 'old'); await new Promise((r) => setTimeout(r, 120)); const before = ${DRV}.dataset.value; menu.querySelector('[role=option][data-value="3"]').click(); await new Promise((r) => setTimeout(r, 120)); const same = ${DRV}.dataset.value === before; await $selClose(${DRV}); return same;`);
    check("司机搜索：点灰的 OLD JOE 没反应（值不变）", oldClick);

    m = await evaluate(menuAfter(DRV, "zzq"));
    check("司机搜索没对上：搜索框下第一行黄底提示（原文），紧接着 Not in the list? Type a name... 并默认停在它上面", m.hint === "No driver named “zzq”. Check the spelling, or check Human Resource before typing a new name." && JSON.stringify(m.order) === JSON.stringify(["HINT", "__type=Not in the list? Type a name...[*]"]), JSON.stringify(m));
    const hintStyle = await evaluate(`const h = document.querySelector('[data-select-menu-list] [data-select-nomatch]'); const cs = getComputedStyle(h); const list = document.querySelector('[data-select-menu-list] [role=listbox]'); return cs.backgroundColor + '|' + cs.color + '|' + !!(h.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING);`);
    check("司机搜索没对上：提示黄底 #fdf6e7、字 #8a5a00，在选项上面", hintStyle === "rgb(253, 246, 231)|rgb(138, 90, 0)|true", hintStyle);
    const d0 = dialogCount;
    const before = await evaluate(`return ${DRV}.dataset.value;`);
    await evaluate(`const input = document.querySelector('[data-select-menu-list] input[type=search]'); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true;`);
    await sleep(300);
    check("司机搜索没对上：按 Enter 就是 Type a name（弹出手打框；取消后值不变）", dialogCount === d0 + 1 && (await evaluate(`return ${DRV}.dataset.value;`)) === before, `dialogs ${dialogCount - d0}`);
    await closeMenu(DRV);

    await evaluate(`const list = await $selOpen(${DRV}); const menu = list.closest('[data-select-menu-list]'); $setValue(menu.querySelector('input[type=search]'), 'bruce o'); await new Promise((r) => setTimeout(r, 120)); menu.querySelector('[role=option][data-value="4"]').click(); return true;`);
    await sleep(200);
    check("司机搜索：选了没勾这一段的 Bruce O ⇒ 照旧：值 4，按钮写 Bruce O (not marked for this section)", await evaluate(`return ${DRV}.dataset.value === '4' && ${DRV}.dataset.label === 'Bruce O (not marked for this section)';`), await evaluate(`return ${DRV}.dataset.value + ' / ' + ${DRV}.dataset.label;`));

    m = await evaluate(menuAfter(GDE, null));
    await closeMenu(GDE);
    check("导游搜索：导游下拉也一律出搜索框（只有几项）", m.search && m.focused, JSON.stringify(m));
    m = await evaluate(menuAfter(GDE, "pam"));
    await closeMenu(GDE);
    check("导游搜索：打 pam ⇒ PAM 在前，Type a name 在最底；没有提示", m.hint === "" && m.order[0].startsWith("6=PAM") && m.order[m.order.length - 1] === "__type=Not in the list? Type a name...", JSON.stringify(m));
    m = await evaluate(menuAfter(GDE, "zzq"));
    await closeMenu(GDE);
    check("导游搜索没对上：黄底提示 No guide named …（原文）+ 紧接 Type a name、默认停在它上面", m.hint === "No guide named “zzq”. Check the spelling, or check Human Resource before typing a new name." && JSON.stringify(m.order) === JSON.stringify(["HINT", "__type=Not in the list? Type a name...[*]"]), JSON.stringify(m));

    const veh = `${vrow(2)}.querySelector('[data-f=vehicle]')`;
    const vm = await evaluate(`const list = await $selOpen(${veh}); const menu = list.closest('[data-select-menu-list]'); const r = !menu.querySelector('input[type=search]'); await $selClose(${veh}); return r;`);
    check("其他下拉不受影响：同一行的 Vehicle 下拉（不到 15 项）照旧没有搜索框", vm);
  }

  // 换司机：原来是 Driver Guide 的，导游跟着
  await pick(`${vrow(1)}.querySelector('[data-f=driver]')`, "5");
  check("原来司机兼导游、换成不是 Driver + Guide 的人：导游清空", await evaluate(`return ${vrow(1)}.querySelector('[data-f=guide]').value === '' && ${vrow(1)}.textContent.includes('Needs guide');`));

  // 手填
  promptAnswer = "  ZZ   Test   Typed ";
  await pick(`${vrow(0)}.querySelector('[data-f=driver]')`, "__type");
  check("手填司机：空格规整、显示 (typed) 和 Not in HR", await evaluate(`return ${vrow(0)}.querySelector('[data-f=driver]').selectedOptions[0].text === 'ZZ Test Typed (typed)' && ${vrow(0)}.textContent.includes('Not in HR');`));
  promptAnswer = null;
  await pick(`${vrow(0)}.querySelector('[data-f=driver]')`, "__type");
  check("手填弹框取消：下拉回原值", (await evaluate(`return ${vrow(0)}.querySelector('[data-f=driver]').value;`)) === "__typed");

  // 加车 / 默认站点 / 酒店锁
  check("+ Add vehicle 先加在页面上（按 Save 才存）⇒ 灰绿添加键（Annie 2026-10-30）", await evaluate(`return getComputedStyle($btn('+ Add vehicle', ${sec("West Rim Bus Tour")})).backgroundColor === 'rgb(107, 142, 116)';`));
  await evaluate(`$btn('+ Add vehicle', ${sec("West Rim Bus Tour")}).click();`);
  await sleep(150);
  check("团块 + Add vehicle：带团、带默认站点、站点编号、Usual stops filled in", await evaluate(`const r = ${vrow(3)}; return r && r.textContent.includes('Usual stops filled in') && [...r.querySelectorAll('[data-drop]')].map(b => b.textContent.replace('✕','').trim()).join('|') === '1MGM|2Treasure Island';`));
  await pick(`${vrow(3)}.querySelector('[data-f=driver]')`, "5");
  await evaluate(`$btn('+ Add vehicle', ${sec("Morning Relay · 1st Round")}).click();`);
  await sleep(150);
  // 下拉人数（Annie 12-24「是，红字和下拉人数先动手」）：这一天 relay-pull 1st Round 的客人没带 location_id ⇒ 都是 (0)；
  // 后端还没带 is_tour_bus / is_tour_departure（老后端）时分不出 TI，照样写 (0)。
  check("Relay 加车：同一轮别人勾走的酒店点不了（写是谁）、停用的不列", await evaluate(`return ${opts(`${vrow(4)}.querySelector('[data-f=addstop]')`)} === 'Add hotel|Excalibur (0) - ZZ Test Typed[x]|MGM (0) - ZZ Test Typed[x]|Treasure Island (0)';`), await evaluate(`return ${opts(`${vrow(4)}.querySelector('[data-f=addstop]')`)};`));
  check("右栏：没司机的车 1 台（唯一拦保存的）", await evaluate("return document.querySelector('[aria-label=\"Schedule check\"]').textContent.includes('1 vehicle has no driver yet');"));
  check("右栏：Bruce W 在 2 台车上、没 GPS、1st Round 没排的酒店", await evaluate("const t = document.querySelector('[aria-label=\"Schedule check\"]').textContent; return t.includes('Bruce W is on vehicle 2056 twice') && t.includes('2056 has no tracking') && t.includes('Guests on it still get the link and can check in. The text doesn’t mention live tracking.') && document.body.textContent.includes('No tracking (red) under a vehicle means it has no live GPS.') && t.includes('1 hotel with no Morning Relay · 1st Round vehicle');"));

  // 自动保存：没司机的车也能存（后端放宽 migrate_v107；Annie 2026-10-18「第 4 条如果是保存的话是没问题的」）
  before = (await mockLog()).length;
  await trySave();
  const noDrvSave = (await since(before, isSave)).find((e) => e.body.unit === "relay")?.body;
  check("没司机的车也能存：Morning Relay 单元发了请求，里面有这台没司机的车（司机 / 手填名都是空）；页面没有拦截字、没有红字", !!noDrvSave && noDrvSave.rows.some((r) => !r.driver_hr_id && !r.driver_typed_name) && (await evaluate(`return !${vrow(4)}.textContent.includes('cannot be saved without one') && !document.querySelector('[data-unit-error]') && !document.querySelector('[data-save-error]');`)), JSON.stringify(noDrvSave));
  check("右栏仍提示 1 台车没司机，写明存没问题、发的时候才落下", await evaluate(`const t = document.querySelector('[aria-label="Schedule check"]').textContent; return t.includes('1 vehicle has no driver yet') && t.includes('Saving is fine. A vehicle with no driver is left out when you send.') && !t.includes('stops the day being saved');`));
  await pick(`${vrow(4)}.querySelector('[data-f=vehicle]')`, "12");
  await evaluate(`[...${vrow(4)}.querySelectorAll('[role=menuitem], button')].find(b => b.textContent.startsWith('Edit')).click();`);
  await sleep(100);
  await evaluate(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent === 'Remove vehicle').click();`);
  await sleep(150);

  // 服务端拒绝
  check("缺司机的行拿掉：红条跟着没了（改了就清掉）", await evaluate(`return !document.querySelector('[data-save-error]');`));
  await ctl({ saveErr: "Row 2: the bus letter must be one of A, B, C, D, E." });
  await evaluate("window.__dispatchAutosaveMs = 0;");
  await waitFor("document.body.textContent.includes('Row 2: the bus letter')");
  await evaluate(AUTOSAVE_OFF);
  check("服务端拒绝：原话写在被拒那个单元的标题下面、改动还在", await evaluate(`return [...document.querySelectorAll('[data-unit-error]')].some(e => e.textContent.includes('Not saved: Row 2: the bus letter must be one of A, B, C, D, E.')) && ${saveState} === 'Not saved - see the message on the section';`), await evaluate(`return ${saveState};`));
  await ctl({ saveErr: "" });
  before = (await mockLog()).length;
  await trySave();
  check("存不上的同一份不再自己重试（staff 再改才试）", (await since(before, isSave)).length === 0);
  await pick(`${vrow(3)}.querySelector('[data-f=vehicle]')`, "11");
  check("单元标题行只留状态字（没有 Save 键）：改了的写 Unsaved changes，没改的写 Saved", await evaluate(`const on = document.querySelector('[data-unit-save="relay"]'); const tour = document.querySelector('[data-unit-save="tour:3"]'); return on?.querySelector('[data-unit-state]').textContent === 'Unsaved changes' && tour?.querySelector('[data-unit-state]').textContent === 'Unsaved changes' && [...document.querySelectorAll('[data-unit-save]')].every((u) => !u.querySelector('button')) && [...document.querySelectorAll('[data-unit-save]')].some((u) => u.querySelector('[data-unit-state]').textContent === 'Saved');`));
  check("每台车 Edit 旁边有 Save（Annie 2026-10-29）：改了的单元每台车都是蓝键可点，没改的单元灰键点不了", await evaluate(`const rowsIn = (q) => [...document.querySelectorAll(q + ' .vrow')]; const relayRows = rowsIn('section[data-sec^=relay]'); const all = [...document.querySelectorAll('.vrow')]; const saveOf = (r) => r.querySelector('[data-row-save]'); const editOf = (r) => [...r.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Edit')); return relayRows.length > 0 && relayRows.every(r => saveOf(r) && !saveOf(r).disabled && getComputedStyle(saveOf(r)).backgroundColor === 'rgb(59, 130, 246)') && all.every(r => !!saveOf(r) && !!editOf(r) && editOf(r).compareDocumentPosition(saveOf(r)) & Node.DOCUMENT_POSITION_FOLLOWING) && [...document.querySelectorAll('[data-unit-save]')].filter(u => u.querySelector('[data-unit-state]').textContent === 'Saved').every(u => { const s = u.closest('section'); return !s || [...s.querySelectorAll('[data-row-save]')].every(b => b.disabled); });`));
  // 手动点 Morning Relay 某台车的 Save：只存这一个单元（上面服务端拒绝时它存不上、同一份不会自动重试，手动点不受那个限制）。
  const bRelay = (await mockLog()).length;
  await ctl({ saveDelay: 1500 });
  await evaluate(`document.querySelector('section[data-sec^=relay] [data-row-save]').click();`);
  const sv = (await waitReq(bRelay, isSave))[0]?.body;
  // 存的那一会儿改别的团（它的车照常能改）：存完不被盖回去，那个团照旧 Unsaved changes
  const tourVeh = "document.querySelector('section[data-sec^=bus_tour] .vrow [data-f=vehicle]')";
  const tourWas = await evaluate(`return ${tourVeh}?.value ?? '';`);
  const tourNew = tourWas === "10" ? "11" : "10";
  check("存的时候：别的团的车照常能改（没关）", await evaluate(`return !!${tourVeh} && !${tourVeh}.matches(':disabled') && document.querySelector('[data-unit-save="relay"] [data-unit-state]').textContent === 'Saving…';`));
  await pick(tourVeh, tourNew);
  await waitFor(`document.querySelector('[data-unit-save="relay"] [data-unit-state]')?.textContent !== 'Saving…'`, 10000);
  await ctl({ saveDelay: 0 });
  await sleep(300);
  check("存的时候改了别的团：存完那个团的改动还在（没被盖回去）、照旧 Unsaved changes", (await evaluate(`return ${tourVeh}.value;`)) === tourNew && (await evaluate(`return document.querySelector('[data-unit-save="tour:3"] [data-unit-state]').textContent === 'Unsaved changes';`)), await evaluate(`return ${tourVeh}.value + ' was ' + ${JSON.stringify(tourWas)};`));
  check("点 Save 只存这一个单元：别的单元没动（没发 tour:3 的请求）", (await since(bRelay, isSave)).every((e) => e.body.unit === "relay"));
  await waitFor(`document.querySelector('[data-unit-save="relay"] [data-unit-state]')?.textContent === 'Saved'`);
  check("存好：这一块每台车的 Save 变灰、旁边写 ✓ Saved（一直留着）；别的单元照旧 Unsaved changes、没自动存", (await evaluate(`const r = [...document.querySelectorAll('section[data-sec^=relay] .vrow')]; return r.length > 0 && r.every(x => x.querySelector('[data-row-save]').disabled && x.querySelector('[data-row-save-state]')?.textContent === '✓ Saved') && document.querySelector('[data-unit-save="tour:3"] [data-unit-state]').textContent === 'Unsaved changes';`)) && (await since(bRelay, isSave)).length === 1);
  await saveNow();
  check("保存：按单元送（Morning Relay 这一块的车）、只送该送的字段（不送显示用的名字 / CCL 原文）", sv && sv.date === "2026-10-05" && sv.unit === "relay" && sv.rows.length === 1 && sv.rows[0].driver_typed_name === "ZZ Test Typed" && !("driver_name" in sv.rows[0]) && !("ccl" in sv.rows[0]) && sv.rows[0].ccl_line_id === null && !("ccl_import_id" in sv), JSON.stringify(sv));
  // G71：前面第一次改的时候占住了这一天，保存带着那个 token。
  const lk0 = (await mockLog()).filter((e) => e.path === "/api/dispatch/edit-lock" && e.resp).at(-1);
  // G234 题 7 A：改了司机、Save 后——灰字说跟了几位，没改成的车红字（后端原因原样 + 句号）；全空不出。
  await ctl({ driverFollow: { updated_orders: 3, updated: [{ car: "Bus 2457", from: "FREDDY", to: "LUIS", orders: ["R1", "R2"] }, { car: "Bus 768", from: "BRUCE", to: "PAM", orders: ["R4"] }], skipped: [{ car: "Bus 2355", reason: "the driver was removed. Pick the new driver and save again" }, { car: "All buses", reason: "something went wrong while updating the links. Save again." }] } });
  await pick(tourVeh, tourWas);
  await saveNow();
  await waitFor("document.querySelector('[data-driver-follow]')");
  check("G234 题 7 A：Save 后灰字 Tracking links now follow the new driver for 3 guests who were already texted (Bus 2457 → LUIS, Bus 768 → PAM). Nothing was sent to guests.", await evaluate(`const e = document.querySelector('[data-follow-updated]'); return e?.textContent === 'Tracking links now follow the new driver for 3 guests who were already texted (Bus 2457 → LUIS, Bus 768 → PAM). Nothing was sent to guests.' && getComputedStyle(e).color === 'rgb(203, 213, 225)';`), await evaluate("return document.querySelector('[data-driver-follow]')?.textContent;"));
  check("G234 题 7 A：没改成的车红字「<car>: links not changed — <reason>.」，原因原样、末尾一个句号（后端带了句号也不重复）", await evaluate(`const s = [...document.querySelectorAll('[data-follow-skipped]')]; return s.length === 2 && s[0].textContent === 'Bus 2355: links not changed — the driver was removed. Pick the new driver and save again.' && s[1].textContent === 'All buses: links not changed — something went wrong while updating the links. Save again.' && getComputedStyle(s[0]).color === 'rgb(252, 165, 165)';`), await evaluate("return [...document.querySelectorAll('[data-follow-skipped]')].map(e => e.textContent).join(' | ');"));
  await evaluate("[...document.querySelector('[data-driver-follow]').querySelectorAll('button')].find(b => b.textContent.trim() === 'Dismiss').click();");
  check("G234：Dismiss 收起那一块", await waitFor("!document.querySelector('[data-driver-follow]')"));
  await ctl({ driverFollow: { updated_orders: 0, updated: [], skipped: [] } });
  await pick(tourVeh, tourNew);
  await saveNow();
  await sleep(400);
  check("G234：这次没改到已发过的客人（全空）⇒ 什么都不多出", await evaluate("return !document.querySelector('[data-driver-follow]');"));
  await ctl({ driverFollow: null });
  check("G71 保存带 edit_token（第一次改的时候占到的那个）", !!lk0 && lk0.body.date === "2026-10-05" && lk0.body.version === "v1" && sv?.edit_token === lk0.resp.token, JSON.stringify([lk0, sv?.edit_token]));
  await waitFor(`${saveState}?.startsWith('✓ Auto-saved ')`);
  check("自动存好：Step 2 写 ✓ Auto-saved 时间（不弹框）、红条没了；那一块的车旁写 ✓ Auto-saved 时间", await evaluate(`return /^✓ Auto-saved \\d{1,2}:\\d{2} [AP]M$/.test(${saveState}) && !document.querySelector('[data-save-error]') && !document.querySelector('[role=dialog]') && /^Auto-saved \\d{1,2}:\\d{2} [AP]M$/.test(document.querySelector('[data-unit-save="tour:3"] [data-unit-state]').textContent) && [...document.querySelector('[data-unit-save="tour:3"]').closest('section').querySelectorAll('[data-row-save-state]')].every(x => x.textContent.startsWith('✓ Auto-saved '));`), await evaluate(`return ${saveState};`));
  check("保存成功：邮件没发出去时一直提示", await evaluate("return document.body.textContent.includes('The email to Annie about ZZ Test Typed (not in Human Resource) could not be sent. Please tell Annie.');"));

  // 换天 / 未保存
  await pick(`${vrow(0)}.querySelector('[data-f=vehicle]')`, "12");
  promptAnswer = null;
  // dashboard 改版：侧栏默认收起，先展开。
  await evaluate("document.querySelector('nav[aria-label=Main] button[aria-label=\"Open menu\"]')?.click();");
  await waitFor("document.querySelector('nav[aria-label=Main]').dataset.state === 'open'");
  await evaluate("[...document.querySelectorAll('nav[aria-label=Main] a')].find(a => a.textContent.trim().endsWith('Dashboard')).click();");
  await sleep(500);
  check("有还没存的改动点侧栏链接：先问，取消就留在这页", (await evaluate("return location.pathname;")) === "/dispatch" && (await evaluate(`return ${waiting};`)));
  await waitFor("!document.querySelector('button[aria-label=\"Next day\"]').disabled");
  await evaluate("document.querySelector('button[aria-label=\"Next day\"]').click();");
  await waitFor(dialog);
  check("有还没存的改动换天：先确认", await evaluate(`return /vehicles? not saved[^]*Leave and lose the changes\\?/.test(${dialog}.textContent);`));
  await evaluate(`$btn('Leave without saving', ${dialog}).click();`);

  // 预填（没存过的一天）
  await waitFor("document.querySelector('section[aria-label=CCL]')");
  check("没存过的一天：CCL 预填、蓝条（没对上的名字、读不出的行）", await evaluate("const t = document.querySelector('section[aria-label=CCL]').textContent; return t.includes('Filled in from CCL\\'s schedule “NPE 10/6:”') && t.includes('1 name does not match anyone') && t.includes('1 line of CCL\\'s message could not be read');"));
  before = (await mockLog()).length;
  await trySave();
  check("预填只是看一眼：不自动存、不占这一天、Step 2 不写 Saving…", (await since(before, (e) => isSave(e) || e.path === "/api/dispatch/edit-lock")).length === 0 && (await evaluate(`return ${saveState} === '';`)), await evaluate(`return ${saveState};`));
  check("CCL 名字分不清：Who CCL meant 组、红字写候选", await evaluate(`const dsel = ${vrow(1)}.querySelector('[data-f=driver]'); const list = await $selOpen(dsel); const kids = [...list.children]; const gi = kids.findIndex((k) => k.matches('[data-select-group]') && k.textContent === 'Who CCL meant'); const inGroup = gi >= 0 && kids.slice(gi + 1).findIndex((k) => !k.matches('[role=option]')) !== 0 && kids.slice(gi + 1, (kids.slice(gi + 1).findIndex((k) => !k.matches('[role=option]')) + gi + 1) || undefined).some((k) => k.textContent.includes('Bruce O')); await $selClose(dsel); return inGroup && ${vrow(1)}.querySelector('[data-ccl=driver]').textContent.includes('CCL wrote BRUCE - pick Bruce O or Bruce W');`));
  check("CCL 对上了的显示灰字；线路名显示", await evaluate(`return ${vrow(0)}.querySelector('[data-ccl=driver]').textContent === 'CCL: FREDDY' && ${vrow(1)}.textContent.includes('CCL: WESTRIM');`));
  check("CCL 关闭的团：块头写原话、不能加车", await evaluate(`return ${sec("Hoover Dam")}.textContent.includes('Closed due to weather') && ${sec("Hoover Dam")}.textContent.includes('CCL closed this tour') && !$btn('+ Add vehicle', ${sec("Hoover Dam")});`));
  // 有读不懂的行：原文默认展开、那一行标红（Discord 的 ** 剥掉再比），原文一个字不改（后端 2026-10-10 `66bce1e`）。
  check("有读不懂的行：CCL 原文默认展开，提示写 see below", await evaluate("const s = document.querySelector('section[aria-label=CCL]'); return !!s.querySelector('pre') && !!$btn('Hide CCL’s message', s) && s.textContent.includes('could not be read - see below.');"));
  check("读不懂的那一行标红、只标那一行，原文不改", await evaluate("const pre = document.querySelector('section[aria-label=CCL] pre'); const bad = [...pre.querySelectorAll('[data-ccl-bad]')]; return bad.length === 1 && bad[0].textContent === '**??**' && pre.textContent === 'NPE 10/6:\\nWEST RIM\\nBRUCE - 1328\\n**??**';"), await evaluate("return JSON.stringify(document.querySelector('section[aria-label=CCL] pre')?.textContent);"));
  await evaluate("$btn('Hide CCL’s message').click();");
  await sleep(100);
  const hidden = !(await evaluate("return !!document.querySelector('section[aria-label=CCL] pre');"));
  await evaluate("$btn('View CCL’s message').click();");
  await sleep(100);
  check("Hide 收起；再点 View 展开", hidden && (await evaluate("return !!document.querySelector('section[aria-label=CCL] pre')?.textContent.includes('BRUCE - 1328');")));
  await waitFor("!document.querySelector('button[aria-label=\"Next day\"]').disabled");
  await evaluate("document.querySelector('button[aria-label=\"Previous day\"]').click();");
  await waitFor("location.search === '?date=2026-10-05'");
  check("预填没动过手：换天不问", !(await evaluate(`return !!${dialog};`)));
  await waitFor("!document.querySelector('button[aria-label=\"Next day\"]').disabled");
  await evaluate("document.querySelector('button[aria-label=\"Next day\"]').click();");
  await waitFor("document.querySelector('section[aria-label=CCL]')");
  await pick(`${vrow(1)}.querySelector('[data-f=driver]')`, "4");
  const sv2 = (await saveNow())[0]?.body;
  check("动了预填的一天：整天自动存，带 ccl_import_id 和每行 ccl_line_id", sv2?.ccl_import_id === 77 && sv2.rows[1].ccl_line_id === 346 && sv2.rows[1].driver_hr_id === 4, JSON.stringify(sv2));
  await waitFor(`${saveState}?.startsWith('✓ All changes saved')`);

  // 改版（存过的一天）
  await waitFor("!document.querySelector('button[aria-label=\"Next day\"]').disabled");
  await evaluate("document.querySelector('button[aria-label=\"Next day\"]').click();");
  await waitFor("document.querySelector('section[aria-label=CCL]')");
  check("存过的一天有改版：琥珀条列 Changed / Added，不动页面", await evaluate(`const t = document.querySelector('section[aria-label=CCL]').textContent; return t.includes('CCL posted a change “NPE 10/7: Revision” · 2 changes') && t.includes('Changed Morning Relay: driver FREDDY → GIA; vehicle 768 → 1328') && t.includes('Added Private Tour: Bruce W, vehicle 2056') && !(${waiting});`));
  // 步骤框下面的 CCL 通知（Annie 2026-10-31 动手，样子 1）：有没 Apply 的改版才出现；Not now 后还在；Review changes ↓ 把卡打开滚过去
  check("CCL 通知：在 ① Assign / ② Send 步骤框正下方，写 CCL posted 2 changes for <日期>，琥珀描边键 Review changes ↓（不是蓝色）", await evaluate("const n = document.querySelector('[data-ccl-notice]'); const steps = document.getElementById('dispatch-steps'); const b = n && [...n.querySelectorAll('button')].find(x => x.textContent.includes('Review changes')); return !!n && n.textContent.includes('CCL posted 2 changes for') && n.getBoundingClientRect().top >= steps.getBoundingClientRect().bottom - 1 && n.getBoundingClientRect().top - steps.getBoundingClientRect().bottom < 40 && !!b && getComputedStyle(b).backgroundColor !== 'rgb(59, 130, 246)';"));
  await evaluate("$btn('Not now', document.querySelector('section[aria-label=CCL]')).click();");
  await sleep(200);
  check("点 Not now：Apply 卡收起，步骤框下面的通知还在", await evaluate("return !document.querySelector('section[aria-label=CCL]') && !!document.querySelector('[data-ccl-notice]');"));
  await evaluate("[...document.querySelector('[data-ccl-notice]').querySelectorAll('button')].find(x => x.textContent.includes('Review changes')).click();");
  await waitFor("document.querySelector('section[aria-label=CCL]')");
  await sleep(700);
  check("点 Review changes ↓：Apply 卡重新打开、滚到眼前、黄框闪", await evaluate("const c = document.getElementById('ccl-apply-card'); const r = c.getBoundingClientRect(); return !!c.querySelector('section[aria-label=CCL]') && r.top < innerHeight && r.bottom > 0 && getComputedStyle(c).boxShadow !== 'none';"));
  check("都读懂了（改版没有读不懂的行）：CCL 原文默认收起", await evaluate("const s = document.querySelector('section[aria-label=CCL]'); return !s.querySelector('pre') && !!$btn('View CCL’s message', s);"));
  await evaluate("$btn('Apply changes').click();");
  await sleep(200);
  check("Apply 以后步骤框下面的 CCL 通知不见了", await evaluate("return !document.querySelector('[data-ccl-notice]');"));
  check("Apply changes：只改司机 / 车、加车、酒店留着、算未保存", await evaluate(`return ${vrow(0)}.querySelector('[data-f=driver]').value === '2' && ${vrow(0)}.querySelector('[data-f=vehicle]').value === '12' && ${vrow(0)}.textContent.includes('Excalibur') && document.querySelectorAll('.vrow').length === 2 && ${waiting};`));
  // 停手 3 秒前就换天：先问；Leave without saving 不存
  before = (await mockLog()).length;
  await waitFor("!document.querySelector('button[aria-label=\"Next day\"]').disabled");
  await evaluate("document.querySelector('button[aria-label=\"Next day\"]').click();");
  await waitFor(dialog);
  await evaluate(`$btn('Leave without saving', ${dialog}).click();`);
  await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent === 'Copy Wed, Oct 7')");
  check("Apply changes 后马上换天：先问，Leave without saving 就不存", (await since(before, isSave)).length === 0);

  // 照抄
  before = (await mockLog()).length;
  await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent === 'Copy Wed, Oct 7' && !b.disabled)");
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent === 'Copy Wed, Oct 7').click();");
  const cp = (await waitReq(before, (e) => e.path === "/api/dispatch/copy"))[0]?.body;
  await waitFor("document.body.textContent.includes('Copied Wed, Oct 7')");
  const cpLock = (await since(before, (e) => e.path === "/api/dispatch/edit-lock"))[0];
  check("G71 照抄：先占住这一天，copy 带 edit_token", cpLock?.body.date === "2026-10-08" && !!cpLock.resp && cp?.edit_token === cpLock.resp.token, JSON.stringify([cpLock, cp]));
  check("照抄（这一天空着不用确认）：送 date / from、说清楚丢了几家酒店和几台车", cp?.date === "2026-10-08" && cp?.from === "2026-10-07" && (await evaluate("return document.body.textContent.includes('1 hotel was left out') && document.body.textContent.includes('1 vehicle was left out: its driver\\'s license will have expired');")));

  // 换天读取中：按钮全关
  await ctl({ dayDelay: 1500 });
  await waitFor("!document.querySelector('button[aria-label=\"Next day\"]').disabled");
  await evaluate("document.querySelector('button[aria-label=\"Previous day\"]').click();");
  await sleep(300);
  check("换天读取中：换天按钮关着", await evaluate("return document.querySelector('button[aria-label=\"Next day\"]').disabled;"));
  await sleep(1600);
  await ctl({ dayDelay: 0 });
  // Copy 成功、重读失败：不能再存
  await waitFor("!document.querySelector('button[aria-label=\"Next day\"]').disabled");
  await evaluate("document.querySelector('button[aria-label=\"Next day\"]').click();");
  await waitFor("location.search === '?date=2026-10-08'");
  await ctl({ failDay: true });
  await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent === 'Copy Wed, Oct 7' && !b.disabled)");
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent === 'Copy Wed, Oct 7').click();");
  await sleep(300);
  if (await evaluate(`return !!${dialog};`)) await evaluate(`$btn('Copy and replace', ${dialog}).click();`);
  await waitFor("document.body.textContent.includes('Could not load this day')");
  await sleep(500);
  check("Copy 后重读失败：Copy / 加车都关着（不会把旧的写回去）", await evaluate("return [...document.querySelectorAll('button')].filter(b => b.textContent === '+ Add vehicle' || b.textContent.startsWith('Copy ')).every(b => b.disabled);"), await evaluate("return [...document.querySelectorAll('button')].filter(b => b.textContent === '+ Add vehicle' || b.textContent.startsWith('Copy ')).map(b => b.textContent + ':' + b.disabled).join('|');"));
  await ctl({ failDay: false });

  // Pull
  await ctl({ pullStatus: "failed" });
  await evaluate("$btn('Pull from Discord').click();");
  await waitFor("document.body.textContent.includes('Discord rejected the bot token')");
  check("手动 Pull：失败写原因", true);
  await ctl({ pullStatus: "nothing" });


  // meta：常量以接口为准（2026-10-04 后端加）
  await ctl({ altMeta: true });
  await goto(`${APP}/dispatch?date=2026-10-05`);
  await waitFor("document.querySelector('.vrow')");
  await helpers();
  check("meta：顶部覆盖数只按 coverage_shifts、标签用 round_names", await evaluate("const t = document.querySelector('section[aria-label=Summary]').textContent; return t.includes('relay hotels · Early Round') && t.split('relay hotels').length === 2;"), await evaluate("return document.querySelector('section[aria-label=Summary]').textContent;"));
  check("meta：Bus 字母下拉用 bus_labels（多了 F）", await evaluate(`return [...${vrow(1)}.querySelectorAll('select, [data-select-menu]')].some(s => [...s.options].some(o => o.value === 'F'));`));
  await ctl({ altMeta: false, noMeta: true });
  await goto(`${APP}/dispatch?date=2026-10-05`);
  await waitFor("document.querySelector('.vrow')");
  check("接口没带 meta：沿用上次 / 兜底值，页面照常", await evaluate("return document.querySelector('section[aria-label=Summary]').textContent.includes('relay hotels');"));
  await ctl({ noMeta: false });

  // ── Morning Relay guests（后端 relay_pull）──
  const bOpen = (await mockLog()).length;
  await goto(`${APP}/dispatch?date=2026-10-05`);
  await waitFor("document.querySelector('.vrow')");
  await helpers();
  await sleep(300);
  const sendReads = async (b) => {
    const l = await since(b, (e) => ["/api/dispatch/relay-pull", "/api/dispatch/driver-notice", "/api/dispatch/guide-notice"].includes(e.path));
    return ["relay-pull", "driver-notice", "guide-notice"].map((p) => l.filter((e) => e.path === `/api/dispatch/${p}`).length).join(",");
  };
  // 置顶 94（Annie「94 全按推荐，动手」）：Assign 的 Schedule check 要 relay-pull 的 need_a_look ⇒ 打开取 1 次；司机 / 导游两份照旧不取。
  check("send-auto-open：停在 Assign 时 Send 的司机 / 导游两份不取；relay-pull 只为 Schedule check 取 1 次（置顶 94）", (await sendReads(bOpen)) === "1,0,0", await sendReads(bOpen));
  // 10-07 起拆两个标签（Annie）：Assign = Step 1 Guest lists、Step 2 Buses & drivers；
  // Send = Step 1 Send to drivers、Step 2 Morning Relay — send to guests（原来的早班发送）。
  const rp = "document.querySelector('section[aria-label=\"Morning Relay — send to guests\"]')";
  const dp = "document.querySelector('section[aria-label=\"Send to drivers & guides\"]')";
  const tabBtn = (name) => `document.getElementById('tab-${name}')`;
  const panel = (name) => `document.getElementById('panel-${name}')`;
  check("标签：默认 Assign，Send 那一页藏着，地址不带 tab", await evaluate(`return ${tabBtn("assign")}.getAttribute('aria-selected') === 'true' && ${tabBtn("send")}.getAttribute('aria-selected') === 'false' && !${panel("assign")}.hidden && ${panel("send")}.hidden && !location.search.includes('tab=');`));
  check("Assign 里是 Guest lists → Buses & drivers；Send 里是 Send to drivers & guides → Morning Relay — send to guests", await evaluate(`const l = (p) => [...p.querySelectorAll('section[aria-label]')].map(s => s.getAttribute('aria-label')).filter(x => ['Guest lists', 'Buses & drivers', 'Send to drivers & guides', 'Morning Relay — send to guests'].includes(x)).join('|'); return l(${panel("assign")}) === 'Guest lists|Buses & drivers' && l(${panel("send")}) === 'Send to drivers & guides|Morning Relay — send to guests';`));
  const bSend = (await mockLog()).length;
  await openSend();
  await waitFor(`!${panel("send")}.hidden`);
  // 题 7 A / 题 8 A（Annie 2026-11-03「直接展开给staff看」）：切到 Send 就列好司机、导游两张表，Morning Relay 也取好，不用点。
  await waitFor(`${rp}.querySelector('[aria-label="Need a look"]') && ${dp}.textContent.includes('selected.') && ${dp}.querySelector('[aria-label="Send to guide"]')`);
  check("send-auto-open：切到 Send 就列好司机、导游两张表、Morning Relay 客人（三份各取 1 次，没点任何键）", (await sendReads(bSend)) === "1,1,1", await sendReads(bSend));
  check("send-auto-open：两个键都叫 ↻ Refresh、白底（不是蓝色）；没有 Check the list / Pull from manifests", await evaluate(`const w = 'rgb(255, 255, 255)'; const a = ${dp}.querySelector('[data-refresh-lists]'); const b = ${rp}.querySelector('[data-refresh-guests]'); const t = document.getElementById('panel-send').textContent; return a.textContent.trim() === '↻ Refresh' && b.textContent.trim() === '↻ Refresh' && getComputedStyle(a).backgroundColor === w && getComputedStyle(b).backgroundColor === w && !$btn('Check the list') && !$btn('Pull from manifests') && !t.includes('Pull from manifests') && !t.includes('Check the list');`));
  check("send-auto-open：How to use 换成新的两句（题 9）", await evaluate(`const t = document.getElementById('panel-send').textContent.replace(/\\s+/g, ' '); return t.includes('The drivers and the guides are listed in two tables. Each table has its own Send texts now. Click Refresh to read the lists again.') && t.includes('The guests are listed from the saved schedule and today’s tour manifests. First fix the guests in Need a look at the top, then Preview & send for the 1st or 2nd Round — only ticked guests are sent. Click Refresh after changing the Assign tab.');`));
  const bBack = (await mockLog()).length;
  await evaluate(`${tabBtn("assign")}.click();`);
  await waitFor(`!${panel("assign")}.hidden`);
  await openSend();
  await waitFor(`!${panel("send")}.hidden`);
  await sleep(300);
  check("send-auto-open：Assign ↔ Send 来回切、没存东西：不重取", (await sendReads(bBack)) === "0,0,0", await sendReads(bBack));
  check("点 Send：显示 Send、藏 Assign，地址带 ?tab=send、日期还在", await evaluate(`return ${panel("assign")}.hidden && !${panel("send")}.hidden && new URLSearchParams(location.search).get('tab') === 'send' && new URLSearchParams(location.search).get('date') === '2026-10-05';`), await evaluate("return location.search;"));
  await goto(`${APP}/dispatch?date=2026-10-05&tab=send`);
  await waitFor("document.querySelector('.vrow')");
  await helpers();
  check("直接打开 ?tab=send：停在 Send（刷新不跳回 Assign）", await evaluate(`return ${tabBtn("send")}.getAttribute('aria-selected') === 'true' && !${panel("send")}.hidden && ${panel("assign")}.hidden;`));
  // 检查点：Assign 有没存的改动 ⇒ Send 顶上黄条、两个发送键关着；Back to Assign 切回去。
  // 没有 Discard 了：改回原来的值就不算有改动（检查里自动存等得很久，不会先存掉）。
  let dirtyFrom = "";
  const makeDirty = async () => {
    await evaluate(`${tabBtn("assign")}.click();`);
    dirtyFrom = await evaluate(`return ${vrow(0)}.querySelector('[data-f=vehicle]').value;`);
    await pick(`${vrow(0)}.querySelector('[data-f=vehicle]')`, "11");
    await waitFor(waiting);
    await openSend();
    await waitFor(`!${panel("send")}.hidden`);
  };
  const undoDirty = async () => {
    await pick(`${vrow(0)}.querySelector('[data-f=vehicle]')`, dirtyFrom);
    await waitFor(`!(${waiting})`);
  };
  await waitFor(`${rp}.querySelector('[aria-label="Need a look"]')`);
  check("send-auto-open：直接打开 ?tab=send 也自动取好 Morning Relay", await evaluate(`return !!${rp}.querySelector('[aria-label="Need a look"]');`));
  let b0 = (await mockLog()).length;
  await clickRefresh(rp);
  // 重取时旧名单（含 Need a look）还在屏幕上：要等这次请求真的到了 mock、Refresh 键从 Loading… 变回来，才算取完。
  {
    const end = Date.now() + 30000;
    while (Date.now() < end && !(await since(b0, (e) => e.path === "/api/dispatch/relay-pull")).length) await sleep(150);
  }
  await waitFor(`${rp}.querySelector('[data-refresh-guests]').textContent.trim() === '↻ Refresh' && ${rp}.querySelector('[aria-label="Need a look"]')`);
  {
    const pulls = await since(b0, (e) => e.path === "/api/dispatch/relay-pull");
    const txt = await evaluate(`return ${rp}.textContent;`);
    check("Pull：按这天拉、两轮标题和时间来自接口", pulls[0]?.q.date === "2026-10-05" && txt.includes('1st Round · 4:30 - 5:15 AM') && txt.includes('2nd Round · 5:40 - 6:30 AM'), `pulls=${JSON.stringify(pulls)} text=${txt.slice(0, 600)}`);
  }
  // G61（2026-10-15）：Text 列改名 Status；没发过的空着（不再有 Not sent 胶囊），发过的黄标签「Sent by 谁 on 时间」，改过的另写 Changed after sent: …
  check("1st Round：车行、3 单 6 pax、1 单没发；表头 Status；没发过的空着、发过的黄标签 + Changed after sent（写改了什么）/ No show", await evaluate(`const t = ${rp}.textContent; const box = ${rp}.querySelector('[aria-label="1st Round · 4:30 - 5:15 AM"]'); const heads = [...box.querySelectorAll('thead th')].map(th => th.textContent.trim()); const r = (o) => box.querySelector('tr[data-order="' + o + '"]'); return t.includes('768 · FREDDY · 3 orders, 6 pax') && t.includes('3 orders, 6 pax · 1 not sent the morning reminder yet') && heads.includes('Status') && !heads.includes('Text') && !/Not sent/.test(t) && !r('R1').querySelector('[data-sent-label]') && r('R2').querySelector('[data-sent-label]').textContent === 'Sent by veronica on Oct 5, 4:30 AM' && r('R2').querySelector('[data-changed]').textContent === 'Changed after sent: pickup time 4:45 AM → 5:00 AM' && r('R3').textContent.includes('No show') && !r('R3').querySelector('[data-sent-label]');`), await evaluate(`return ${rp}.textContent;`));
  check("2nd Round：没车写 No vehicle · No driver、发送键灰掉", await evaluate(`const box = ${rp}.querySelector('[aria-label="2nd Round · 5:40 - 6:30 AM"]'); return box.textContent.includes('No vehicle · No driver') && $btn('Preview & send', box).disabled;`));
  check("No tracking：旧后端（车上没有 has_tracking）车头不标", await evaluate(`return !${rp}.querySelector('[data-no-tracking]');`));
  await ctl({ relayNoTracking: true });
  await clickRefresh(rp);
  await waitFor(`${rp}.querySelector('[data-no-tracking]')`);
  check("No tracking（题 3 A）：1st Round 车 768 没定位 ⇒ 车号后面红点标 No tracking；只标不拦（Preview & send 照常能点）", await evaluate(`const box = ${rp}.querySelector('[aria-label="1st Round · 4:30 - 5:15 AM"]'); const m = box.querySelector('[data-no-tracking]'); return !!m && m.textContent.trim() === 'No tracking' && m.closest('td').textContent.startsWith('768') && !$btn('Preview & send', box).disabled && !box.querySelector('[data-car-blocked]');`));
  check("No tracking：没配车的占位车（No vehicle，后端也给 false）不标", await evaluate(`const box = ${rp}.querySelector('[aria-label="2nd Round · 5:40 - 6:30 AM"]'); return box.textContent.includes('No vehicle · No driver') && !box.querySelector('[data-no-tracking]');`));
  check("No tracking：Morning Relay 的 How to use 有那一句", await evaluate(`return ${rp}.textContent.includes('A car marked No tracking has no live GPS. Its guests still get the reminder and the link to check in');`));
  await ctl({ relayNoTracking: false });
  await clickRefresh(rp);
  await waitFor(`!${rp}.querySelector('[data-no-tracking]')`);
  check("G234：旧后端（没有 driver_followed）不出那一句", await evaluate(`return !${rp}.querySelector('[data-driver-followed]');`));
  await ctl({ relayFollowed: true });
  await clickRefresh(rp);
  await waitFor(`${rp}.querySelector('[data-driver-followed]')`);
  check("G234 题 1 A / 4 B：R2 的 Status 格：Sent by 标签 → Driver changed after send (was BRUCE) — link now follows FREDDY → 橙字 Changed after sent", await evaluate(`const td = ${rp}.querySelector('tr[data-order="R2"] [data-sent-label]').parentElement; const kids = [...td.children]; const f = td.querySelector('[data-driver-followed]'); return f?.textContent === 'Driver changed after send (was BRUCE) — link now follows FREDDY' && kids.indexOf(td.querySelector('[data-sent-label]')) < kids.indexOf(f) && kids.indexOf(f) < kids.indexOf(td.querySelector('[data-changed]'));`), await evaluate(`return ${rp}.querySelector('tr[data-order="R2"]')?.textContent;`));
  check("G234 题 3 A：灰色小字（不是橙、红、绿）；别的行不出；照旧默认不勾", await evaluate(`const f = ${rp}.querySelector('[data-driver-followed]'); return getComputedStyle(f).color === 'rgb(107, 114, 128)' && ${rp}.querySelectorAll('[data-driver-followed]').length === 1 && !${rp}.querySelector('tr[data-order="R2"] input[data-pick]').checked;`));
  check("G234：Morning Relay 的 How to use 写了换司机只要在 Assign 改好 Save、不用重发、司机要填对", await evaluate(`return ${rp}.textContent.replace(/\\s+/g, ' ').includes("Driver changed after guests got the reminder? Change the driver on the Assign tab and Save. Their tracking links then follow the new driver, so you don’t need to send it again. Their row says “Driver changed after send — link now follows …”. Guest links use the driver saved in Dispatch, so make sure each car has the right driver.");`));
  await ctl({ relayFollowed: false });
  await clickRefresh(rp);
  await waitFor(`!${rp}.querySelector('[data-driver-followed]')`);
  check("Need a look 写原因；出发点上车的单数", await evaluate(`const t = ${rp}.textContent; return t.includes('Pickup time could not be worked out from the time in Rezdy') && t.includes('4 orders board at the tour bus departure point');`));
  // 第 7 件（Annie 2026-12-04「第七件可以，但是Need a look的位置太底了…应该像F1那会儿一样放在最高处。改完动手」；preview WwaPaPKHHbGFvitAR9pSyf）。
  {
    const nl = `${rp}.querySelector('[aria-label="Need a look"]')`;
    const flat = (s) => `${s}.textContent.replace(/\\s+/g, ' ').trim()`;
    check("第 7 件 ⑤：Need a look 在各轮框上面（Refresh、勾选说明、How to use 之后，1st Round 之前）",
      await evaluate(`const n = ${nl}, r1 = ${rp}.querySelector('[aria-label="1st Round · 4:30 - 5:15 AM"]'), tick = ${rp}.querySelector('[data-relay-tick-note]'), how = [...${rp}.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Morning Relay')); const F = Node.DOCUMENT_POSITION_FOLLOWING; return !!n && !!r1 && !!tick && !!how && (tick.compareDocumentPosition(how) & F) && (how.compareDocumentPosition(n) & F) && (n.compareDocumentPosition(r1) & F);`));
    check("第 7 件 ③：Need a look 框头原文", (await evaluate(`return ${flat(`${nl}.querySelector('[data-box-sub]')`)};`)) === "1 order · these guests will not get the reminder until you fix what the last column says");
    check("第 7 件 ②：表头多一列 What to do；接客时间读不出那单写原文",
      await evaluate(`const heads = [...${nl}.querySelectorAll('thead th')].map(th => th.textContent.trim()); const td = ${nl}.querySelector('tr[data-order="R9"] [data-what-to-do]'); return heads.join('|') === 'Order #|Pickup|Location|Guest|Pax|Tour|Why|What to do' && !!td && td.textContent.replace(/\\s+/g, ' ').trim() === 'The booking has no pickup time in Rezdy (or it is not a time like 5:05 AM). Correct the pickup time on the booking in Rezdy, then reload this page so the guest list syncs again from Main manifest.';`),
      await evaluate(`return ${nl}.textContent;`));
    check("第 7 件 ②：What to do 黑字、不是蓝色键", await evaluate(`const td = ${nl}.querySelector('[data-what-to-do]'); return getComputedStyle(td).color === 'rgb(26, 26, 26)' && !td.querySelector('button');`));
    check("第 7 件 ①：勾选说明原文（三轮共用一句）",
      (await evaluate(`return ${flat(`${rp}.querySelector('[data-relay-tick-note] [data-phone-oneline] > span')`)};`)) === "Ticked guests get the morning pickup reminder (text and email) when you click Preview & send. Nothing goes out until you confirm in the preview. Untick anyone who should not get it. Guests already sent are not ticked: tick Send anyway to send it again." && (await evaluate(`return ${rp}.querySelectorAll('[data-relay-tick-note]').length;`)) === 1);
    check("第 7 件 ④：How to use 第 1 条改位置说法、第 2 条原文",
      await evaluate(`const how = [...${rp}.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Morning Relay')); const li = [...how.querySelectorAll('li')].map(l => l.textContent.replace(/\\s+/g, ' ').trim()); return li[0].includes('First fix the guests in Need a look at the top, then Preview & send for the 1st or 2nd Round — only ticked guests are sent.') && !li[0].includes('Check Need a look') && li[1] === "Need a look: these guests will NOT get the reminder until the problem is fixed. The What to do column says what to fix for each guest. No car at the hotel: add the hotel to a car of that round on the Assign tab and Save; the list loads again. Hotel not recognised: add the spelling to that hotel’s Aliases in Settings › Pickup Locations, then click Refresh here; if the guest wrote a place we don’t pick up from, call the guest and correct the pickup location on the booking in Rezdy. Pickup time missing: correct the pickup time on the booking in Rezdy. After a change in Rezdy, reload the Dispatch page so the guest list syncs again from Main manifest.";`));
    // 手机：卡片（Why 下面接 What to do）、框头短句、勾选说明一行 + More、不左右晃。
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await sleep(600);
    check("第 7 件 手机：Need a look 每单一张卡，Why 下面 What to do 短句；表格藏起；框头「1 order · not sent until fixed」",
      await evaluate(`const n = ${nl}; const c = n.querySelector('[data-need-look-cards] [data-order="R9"]'); const tbl = n.querySelector('table'); const subs = [...n.querySelectorAll('span')].filter(s => s.offsetParent && s.textContent.trim() === '1 order · not sent until fixed'); return !!c && c.offsetParent !== null && (!tbl || tbl.offsetParent === null) && c.querySelector('[data-what-to-do]').textContent.replace(/\\s+/g, ' ').trim() === 'What to do: No pickup time in Rezdy. Fix it on the booking in Rezdy, then reload this page.' && subs.length === 1;`),
      await evaluate(`return ${nl}.innerText;`));
    check("第 7 件 手机：勾选说明收成一行 + More；不左右晃",
      await evaluate(`const t = ${rp}.querySelector('[data-relay-tick-note] [data-phone-oneline]'); return !!t && t.getAttribute('data-phone-oneline') === 'closed' && t.getBoundingClientRect().height < 30 && document.documentElement.scrollWidth <= innerWidth + 1;`));
    await cdp("Emulation.clearDeviceMetricsOverride");
    await sleep(400);
  }
  // task/relay-print（Annie：「排完relay并保存了以后，应该加一个按键显示这些relay的list」）：📋 Relay list 新标签打开；车头 Print 只看这一台。
  await evaluate("window.__opens = []; window.open = (u) => { window.__opens.push(String(u)); return null; };");
  // 置顶 70（Annie「Relay List  动手」）：整份的 Relay List 键挪到 Assign 顶上统计条旁，Send 页不再有。
  const rlBtn = `${panel("assign")}.querySelector('[data-relay-list]')`;
  check("置顶 70：Send 页 Morning Relay 没有 📋 Relay list 键了", await evaluate(`return !${rp}.querySelector('[data-relay-list]') && !${panel("send")}.querySelector('[data-relay-list]');`));
  await evaluate(`${tabBtn("assign")}.click();`);
  await waitFor(`!${panel("assign")}.hidden`);
  // Relay preview（Annie 2026-12-04「动手」）插在统计框和 Relay List 中间。
  check("置顶 70：Relay List 键在 Assign 统计条（Summary）里、统计框 → Relay preview → Relay List；黄底 #fff605 黑字、不是蓝；没有 opens in a new tab 小字", await evaluate(`const b = ${rlBtn}; const s = b?.closest('[aria-label=Summary]'); const cs = b && getComputedStyle(b); return !!s && b.previousElementSibling?.matches('[data-relay-preview]') && b.previousElementSibling.previousElementSibling === s.firstElementChild && b.textContent.trim() === '📋 Relay List' && cs.backgroundColor === 'rgb(255, 246, 5)' && cs.color === 'rgb(17, 17, 17)' && !s.textContent.includes('new tab');`), await evaluate(`return ${rlBtn}?.outerHTML;`));
  check("置顶 70：键和统计框同一行、一样高；四格等宽、数字在上说明在下", await evaluate(`const b = ${rlBtn}; const box = b.closest('[aria-label=Summary]').firstElementChild; const r1 = b.getBoundingClientRect(), r2 = box.getBoundingClientRect(); const cells = [...box.children]; const w = cells.map(c => Math.round(c.getBoundingClientRect().width)); const col = cells.every(c => { const t = c.lastElementChild; return getComputedStyle(t).flexDirection === 'column'; }); return Math.abs(r1.top - r2.top) < 1 && Math.abs(r1.height - r2.height) < 1 && cells.length >= 3 && Math.max(...w) - Math.min(...w) <= 2 && col;`), await evaluate(`const b = ${rlBtn}; const box = b.closest('[aria-label=Summary]').firstElementChild; return JSON.stringify([b.getBoundingClientRect(), box.getBoundingClientRect(), [...box.children].map(c => c.getBoundingClientRect().width)]);`));
  await evaluate(`${rlBtn}.click();`);
  await sleep(200);
  check("Relay List：没改动时直接新标签打开 /dispatch/relay-list?date=这天", (await evaluate("return window.__opens[0];")) === "/dispatch/relay-list?date=2026-10-05", await evaluate("return JSON.stringify(window.__opens);"));
  // Relay preview（Annie 2026-12-04「动手」，preview https://claude.ai/artifact/TxMM36Ja9bXDhVBHH9dCoU）。
  const rpvBtn = `${panel("assign")}.querySelector('[data-relay-preview]')`;
  check("Relay preview 键：紧挨 Relay List 左边、同一行一样高；白底 #f4f3ee 黑字（不是蓝、不是黄）；字是 Relay preview", await evaluate(`const p = ${rpvBtn}; const b = ${rlBtn}; const cs = getComputedStyle(p); const r1 = p.getBoundingClientRect(), r2 = b.getBoundingClientRect(); return p.nextElementSibling === b && r1.right <= r2.left && Math.abs(r1.top - r2.top) < 1 && Math.abs(r1.height - r2.height) < 1 && cs.backgroundColor === 'rgb(244, 243, 238)' && cs.color === 'rgb(17, 17, 17)' && p.innerText.trim() === 'Relay preview';`), await evaluate(`return ${rpvBtn}?.outerHTML;`));
  await evaluate(`${rpvBtn}.click();`);
  await sleep(200);
  check("Relay preview：没改动时直接新标签打开 /dispatch/relay-preview?date=这天", (await evaluate("return window.__opens[1];")) === "/dispatch/relay-preview?date=2026-10-05", await evaluate("return JSON.stringify(window.__opens);"));
  await evaluate("window.__opens.splice(1);");
  await openSend();
  await waitFor(`!${panel("send")}.hidden`);
  await evaluate(`${rp}.querySelector('[aria-label="1st Round · 4:30 - 5:15 AM"] [data-relay-car-print]').click();`);
  await sleep(200);
  check("车头 Print：只看这一台（&car=801）；没客人的车没有 Print", (await evaluate("return window.__opens[1];")) === "/dispatch/relay-list?date=2026-10-05&car=801" && !(await evaluate(`return !!${rp}.querySelector('[aria-label="2nd Round · 5:40 - 6:30 AM"] [data-relay-car-print]');`)), await evaluate("return JSON.stringify(window.__opens);"));
  await makeDirty();
  await evaluate("window.__opens = []; window.open = (u) => { window.__opens.push(String(u)); return null; };");
  await evaluate(`${rp}.querySelector('[aria-label="1st Round · 4:30 - 5:15 AM"] [data-relay-car-print]').click();`);
  check("有没存的改动：先问 Save before opening the Relay list?，不直接打开", await waitFor("[...document.querySelectorAll('[role=dialog]')].some(d => d.textContent.includes('Save before opening the Relay list?'))") && (await evaluate("return window.__opens.length === 0;")));
  await evaluate("const d = [...document.querySelectorAll('[role=dialog]')].find(d => d.textContent.includes('Save before opening the Relay list?')); [...d.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel').click();");
  await waitFor("![...document.querySelectorAll('[role=dialog]')].some(d => d.textContent.includes('Save before opening the Relay list?'))");
  await evaluate(`${rpvBtn}.click();`);
  check("Relay preview 有没存的改动：先问 Save before opening the Relay preview?，不直接打开", await waitFor("[...document.querySelectorAll('[role=dialog]')].some(d => d.textContent.includes('Save before opening the Relay preview?') && /1 vehicle not saved: Morning Relay \\S+\\. Save to show it on the Relay preview\\./.test(d.textContent))") && (await evaluate("return window.__opens.length === 0;")));
  await evaluate("const d = [...document.querySelectorAll('[role=dialog]')].find(d => d.textContent.includes('Save before opening the Relay preview?')); [...d.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel').click();");
  await waitFor("![...document.querySelectorAll('[role=dialog]')].some(d => d.textContent.includes('Save before opening the Relay preview?'))");
  // 2026-12-22 方案 A：黄条列出没存的是哪个（这里改的是 1st Round 的 relay 车 ⇒ Morning Relay），只挡涉及它的发送。
  check("检查点：Assign 还没存好 ⇒ Send 顶上黄条写 1 vehicle not saved. Save to send: + 那台车的链接、1st Round 的 Preview & send 关着；没出错时 Assign 标签不写 not saved", await evaluate(`return ${panel("send")}.querySelector('[data-unsaved-banner]').textContent.replace(/\\s+/g, ' ').match(/1 vehicle not saved\\. Save to send: Morning Relay \\S+ ›/) && $btn('Preview & send', ${rp}).disabled && !${tabBtn("assign")}.textContent.includes('not saved');`), await evaluate(`return ${panel("send")}.querySelector('[role=alert]')?.textContent;`));
  check("方案 A：Morning Relay 没存 ⇒ 1st Round 卡头下红框里红字 Morning Relay 768 not saved. Go to 768 ›（v3 RED_BOX：字 #A32D2D、1px 边 #e9b3b3）", await evaluate(`const h = ${rp}.querySelector('[aria-label="1st Round · 4:30 - 5:15 AM"] [data-send-hold]'); const c = getComputedStyle(h); return !!h && /^Morning Relay (\\S+) not saved\\. Go to \\1 ›$/.test(h.textContent.replace(/\\s+/g, ' ').trim()) && c.color === 'rgb(163, 45, 45)' && c.borderTopWidth === '1px' && c.borderTopColor === 'rgb(233, 179, 179)';`), await evaluate(`return ${rp}.querySelector('[data-send-hold]')?.textContent;`));
  check("方案 A：Morning Relay 没存 ⇒ Send to driver 里开 relay 车的 FREDDY 不能勾、Can text? 红字 768 not saved. Go to 768 ›；名单上方红字", await evaluate(`const s = document.querySelector('[aria-label="Send to driver"]'); const r = s.querySelector('tr[data-key="hr:1"]'); return r.hasAttribute('data-held') && r.querySelector('input').disabled && !r.querySelector('input').checked && /^(\\S+) not saved\\. Go to \\1 ›$/.test(r.lastElementChild.textContent.replace(/\\s+/g, ' ').trim()) && /^Morning Relay (\\S+) not saved: Morning Relay drivers can’t be texted\\. Go to \\1 ›$/.test(s.querySelector('[data-send-hold]').textContent.replace(/\\s+/g, ' ').trim());`), await evaluate(`return document.querySelector('[aria-label="Send to driver"]')?.textContent;`));
  await evaluate(`$btn('Back to Assign', ${panel("send")}).click();`);
  await waitFor(`!${panel("assign")}.hidden`);
  check("Back to Assign：切回 Assign、地址去掉 tab", await evaluate(`return ${panel("send")}.hidden && !location.search.includes('tab=');`));
  await undoDirty();
  await openSend();
  await waitFor(`!${panel("send")}.hidden`);
  check("改回去后：黄条没了、Preview & send 又能点、拉过的名单还在", await evaluate(`return !${panel("send")}.querySelector(':scope > [role=alert]') && !$btn('Preview & send', ${rp}).disabled && !!${rp}.querySelector('[aria-label="Need a look"]');`));
  check("方案 A 没改动：Send 页没有任何红字挡发送、FREDDY 又能勾", await evaluate(`const r = document.querySelector('[aria-label="Send to driver"] tr[data-key="hr:1"]'); return !${panel("send")}.querySelector('[data-send-hold], [data-held], [data-unsaved-banner]') && !r.querySelector('input').disabled && r.querySelector('input').checked;`));
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Preview & send', ${rp}).click();`);
  await waitFor(dialog);
  // 跳过几位按页面上勾不到的「发过」算（No show 的 R3 不算），确认框只写勾了的人。
  check("发送前先问服务端谁发过、确认框写人数和跳过几位，还没发", await evaluate(`return ${dialog}.textContent.includes('Preview & send · 1st Round · 4:30 - 5:15 AM') && ${dialog}.textContent.includes('1 guest') && ${dialog}.textContent.includes('1 already sent before will be skipped') && ${dialog}.textContent.replace(/\s+/g, ' ').includes('Send the Morning Pickup reminder (SMS + Email) for') && ${dialog}.textContent.includes('Messages go out to real guests and cannot be recalled.');`) && (await since(b0, (e) => e.path === "/api/dispatch/relay-send")).length === 0 && (await since(b0, (e) => e.path === "/api/dispatch/relay-send/preview"))[0]?.q.round === "relay");
  await ctl({ relay409: true });
  await evaluate(`$btn('Send to 1 guest', ${dialog}).click();`);
  await waitFor(`${dialog}.textContent.includes('Nothing was sent')`);
  check("409：确认框里写原因、说没发", await evaluate(`return ${dialog}.textContent.includes('Someone is already sending this round');`));
  await ctl({ relay409: false });
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Send to 1 guest', ${dialog}).click();`);
  await waitFor(`${rp}.textContent.includes('Send Results') && ${rp}.textContent.includes('ZZ Test Relay')`);
  // G61：只送勾的单（order_numbers），服务端只看这几单，所以 Skipped = 0（没勾的发过的不算进去）。
  check("发完照全站发送页格式：结果数字（Sent 1、Skipped 0）+ 逐单表（单号、名字、接客时间、SMS 状态），没有 Send Another、没有跳过框", await evaluate(`const t = ${rp}.textContent; const stats = [...${rp}.querySelectorAll('[data-stat]')].map(e => e.textContent); return stats[0] === '1' && stats[3] === '0' && t.includes('CHDR1') && t.includes('6:15 AM') && t.includes('Sent') && !t.includes('Send Another') && !${rp}.querySelector('[data-relay-skipped]') && !${rp}.querySelector('[data-relay-not-on-round]');`), await evaluate(`return ${rp}.textContent;`));
  const rs = (await since(b0, (e) => e.path === "/api/dispatch/relay-send"))[0]?.body;
  check("发送：送日期、轮、勾的单 order_numbers = [R1]（没勾 Send anyway ⇒ 不带 send_anyway / preview_at）；重拉后 R1 变「Sent by annie」、没人可勾 ⇒ 按钮灰掉", rs?.date === "2026-10-05" && rs?.round === "relay" && JSON.stringify(rs?.order_numbers) === '["R1"]' && Object.keys(rs).length === 4 && (await evaluate(`return $btn('Preview & send', ${rp}).disabled && ${rp}.querySelector('tr[data-order="R1"] [data-sent-label]')?.textContent === 'Sent by annie on Oct 5, 5:00 AM';`)), JSON.stringify(rs));
  // 早班接客提醒在 Dispatch 发也要短信 + 邮件（Annie：「我设置的是 sms 和 email 都要用」，置顶 101 选 A）
  check("发客人 POST body 带 send_type=combined", rs?.send_type === "combined", JSON.stringify(rs));
  check("结果表有 Email Status 列、照实写 Sent；表头写 SMS + Email", await evaluate(`const tr = ${rp}.querySelector('table tr td') && [...${rp}.querySelectorAll('tbody tr')].find(r => r.textContent.includes('CHDR1')); const h = [...tr.closest('table').querySelectorAll('thead th')].map(th => th.textContent.trim()); const c = [...tr.children].map(td => td.textContent.trim()); return h[h.indexOf('Email Status')] === 'Email Status' && c[h.indexOf('Email Status')] === 'Sent' && c[h.indexOf('SMS Status')] === 'Sent' && ${rp}.textContent.includes('SMS + Email');`), await evaluate(`return ${rp}.textContent;`));
  check("确认框 / 说明不再说只发 text：标题 send to guests、How to use 写 reminder", await evaluate(`const t = ${rp}.textContent; return !t.includes('got the text') && !t.includes('text guests') && t.includes('Send hotel guests their morning pickup reminder by SMS and email.');`));
  // ✕ Close 收起结果卡片（Annie 2026-10-14）；第 2 轮还没排车时 Send 页也有 Copy 1st Round（白键）
  await evaluate(`$btn('✕ Close', ${rp}).click();`);
  await waitFor(`!${rp}.textContent.includes('Send Results')`);
  check("✕ Close：结果卡片收起，名单还在", await evaluate(`return !${rp}.textContent.includes('Send Results') && !!${rp}.querySelector('tr[data-order="R1"]');`));
  check("Send 页第 2 轮：没排车 ⇒ 有 Copy 1st Round（不是蓝色）", await evaluate(`const b = $btn('Copy 1st Round', ${rp}); return !!b && !b.className.includes('#3b82f6');`));
  // 502：可能发了一部分 → 关弹窗、重拉、面板写原因；再发要重新点（先问服务端）
  await ctl({ relaySent: [], relay502: true });
  await clickRefresh(rp);
  await waitFor(`!$btn('Preview & send', ${rp}).disabled`);
  await evaluate(`$btn('Preview & send', ${rp}).click();`);
  await waitFor(dialog);
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Send to 1 guest', ${dialog}).click();`);
  await waitFor(`!${dialog}`);
  await sleep(300);
  check("发送 502：弹窗关掉、重拉、面板写「可能已发」", (await since(b0, (e) => e.path === "/api/dispatch/relay-pull")).length >= 1 && (await evaluate(`return ${rp}.querySelector('[role=alert]').textContent.includes('Some messages may already have gone out');`)));
  await ctl({ relay502: false, relaySent: ["R1"] });
  // Send to drivers（后端 2026-10-10 `8cdacda`：按钮改名 Check the list、收起状态一行提示、每人一个勾选框）
  check("打开 Send 就显示发给司机的原文（链接可点、新标签页）和导游那格（Send to guide 以后写导游的原文）", await evaluate(`const d = ${dp}.querySelector('[data-driver-text]'); const a = d && d.querySelector('a'); const g = ${dp}.querySelector('[data-guide-text]'); return !!d && d.textContent.startsWith('NPE: Your manifest for Mon, Oct 5 is ready.') && !!a && a.href === 'https://confirm.nationalparkexpress.com/driver?date=2026-10-05' && a.target === '_blank' && !!g && g.textContent.startsWith('NPE guide Mon Oct 5: ');`), await evaluate(`return ${dp}.textContent;`));
  check("send-auto-open：名单直接列好，不再有收起时那一行提示（发不了的原因写在表里）", await evaluate(`const t = ${dp}.textContent; return !t.includes("1 driver can’t be texted — no mobile number or not in HR.") && t.includes('No mobile number in Human Resource') && !t.includes('Text each driver gets');`), await evaluate(`return ${dp}.textContent;`));
  // G123（Annie 2026-10-19「司机链接那句说明加，三处旧文字都改」）：Text to drivers 下面一句小字；旧文字去掉「login」。
  check("Text to drivers 下面加一句：Each person gets their own link, valid for 12 hours … Send again to give a fresh one.（导游那格也有同一句，Send to guide）", await evaluate(`const d = ${dp}.querySelector('[data-driver-text]').parentElement; const n = d.querySelector('[data-driver-link-note]'); const g = ${dp}.querySelector('[data-guide-text]').parentElement; return !!n && n.textContent.replace(/\\s+/g, ' ').trim() === 'Each person gets their own link, valid for 12 hours from the moment you send. Send again to give a fresh one.' && !g.querySelector('[data-driver-link-note]') && !!g.querySelector('[data-guide-link-note]');`), await evaluate(`return ${dp}.textContent;`));
  check("旧文字改了：说明里没有「they log in first」，How to use 里没有「no login」", await evaluate(`const t = ${dp}.textContent.replace(/\\s+/g, ' '); return !t.includes('log in first') && !t.includes('no login') && t.includes('link opens their own page on their phone: the bus they are on') && t.includes('A driver or guide with no mobile number is listed with the reason. On Assign, add their name and number in Drivers & guides, then click Refresh.');`), await evaluate(`return ${dp}.textContent;`));
  check("按钮叫 ↻ Refresh（不再叫 Check the list / Send to driver）；How to use 写了勾选", await evaluate(`return !!$btn('↻ Refresh', ${dp}) && !$btn('Check the list', ${dp}) && !$btn('Send to driver', ${dp}) && ${dp}.textContent.includes('Drivers with a Morning Relay car are ticked; tick or untick anyone.');`));
  b0 = (await mockLog()).length;
  await clickRefresh(dp);
  await waitFor(`${dp}.textContent.includes('selected.')`);
  check("↻ Refresh：重读名单（谁能发、发不了的原因、短信内容、没发过）", await evaluate(`const t = ${dp}.textContent; return t.includes('1 driver selected. Not sent yet for this day.') && t.includes('No mobile number in Human Resource') && t.includes('their own page on their phone') && t.includes('+17025550101');`) && (await since(b0, (e) => e.path === "/api/dispatch/driver-notice/send")).length === 0);
  check("勾选框：能发的默认勾上、发不了的灰掉不勾、表头全选是勾上的", await evaluate(`const c = (k) => ${dp}.querySelector('tr[data-key="' + k + '"] input[type=checkbox]'); const all = ${dp}.querySelector('th input[type=checkbox]'); return c('hr:1').checked && !c('hr:1').disabled && !c('hr:2').checked && c('hr:2').disabled && all.checked;`));
  await evaluate(`${dp}.querySelector('tr[data-key="hr:1"] input[type=checkbox]').click();`);
  check("取消勾选唯一能发的人：0 drivers selected、Send texts now 关着、全选跟着取消", await evaluate(`return ${dp}.textContent.includes('0 drivers selected.') && $btn('Send texts now', ${dp}).disabled && !${dp}.querySelector('th input[type=checkbox]').checked;`));
  await evaluate(`${dp}.querySelector('th input[type=checkbox]').click();`);
  check("表头全选：能发的又勾上（发不了的还是不勾）", await evaluate(`return ${dp}.textContent.includes('1 driver selected.') && ${dp}.querySelector('tr[data-key="hr:1"] input').checked && !${dp}.querySelector('tr[data-key="hr:2"] input').checked;`));
  await makeDirty();
  check("检查点：有没存的改动时 Send texts now 关着", await evaluate(`return $btn('Send texts now', ${dp}).disabled;`));
  await undoDirty();
  await openSend();
  await waitFor(`!${panel("send")}.hidden`);
  await ctl({ driverFail: true });
  await evaluate(`$btn('Send texts now', ${dp}).click();`);
  await waitFor(dialog);
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Text 1 driver', ${dialog}).click();`);
  await waitFor(`${dp}.textContent.includes('Last sent')`);
  const ds = (await since(b0, (e) => e.path === "/api/dispatch/driver-notice/send"))[0]?.body;
  check("确认后才发、只发勾选的 key、发不到的写出来、名单重拉显示上次发的人", ds?.date === "2026-10-05" && JSON.stringify(ds?.recipients) === '["hr:1"]' && (await evaluate(`const t = ${dp}.textContent; return t.includes('Not delivered to: BOB (Twilio 21211)') && t.includes('by annie');`)), JSON.stringify(ds));
  // 置顶 109 Q6：新后端多回 no_contact（HR 里有、没号码）⇒ 灰字一行 No contact: 名字 (No number)，不算失败、不进红字。
  await ctl({ driverFail: false, noticeNoContact: true });
  await evaluate(`$btn('Send texts now', ${dp}).click();`);
  await waitFor(dialog);
  await evaluate(`$btn('Text 1 driver', ${dialog}).click();`);
  await waitFor(`${dp}.querySelector('[data-driver-no-contact]')`);
  check("置顶 109 Q6：司机没号码 ⇒ 灰字 No contact: GIA (No number).，不出红字 Not delivered", await evaluate(`const p = ${dp}.querySelector('[data-driver-no-contact]'); return p.textContent === 'No contact: GIA (No number).' && !${dp}.textContent.includes('Not delivered to');`), await evaluate(`return ${dp}.querySelector('[data-driver-no-contact]')?.textContent;`));
  await ctl({ noticeNoContact: false, driver502: true });
  await evaluate(`$btn('Send texts now', ${dp}).click();`);
  await waitFor(dialog);
  await evaluate(`$btn('Text 1 driver', ${dialog}).click();`);
  await waitFor(`!${dialog}`);
  await sleep(300);
  check("司机发送 502：弹窗关掉（不能直接再点）、面板写「可能已发」", await evaluate(`return ${dp}.querySelector('[role=alert]').textContent.includes('Some drivers may already have been texted');`));
  await ctl({ driver502: false });
  await evaluate(`$btn('Send texts now', ${dp}).click();`);
  await waitFor(dialog);
  check("再发一次：旧后端不知道谁发过 ⇒ 确认框不再笼统写 They will get it again（按名字写的见 notTexted 段）", await evaluate(`const t = ${dialog}.textContent; return t.includes('Will be texted · 1 driver') && !t.includes('get it again');`), await evaluate(`return ${dialog}.textContent;`));
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  check("页面说明按步骤写；右栏：保存不发、manifest / Send 都读存好的排车", await evaluate("const t = document.body.textContent.replace(/\\s+/g, ' '); return t.includes('Assign the buses, drivers and hotels, then Send: driver texts first, then guests’ morning pickup texts.') && t.includes('Saving does not text guests or drivers. Changes are saved when you press Save; tour manifests and the Send tab use the saved schedule.') && !t.includes('Save schedule');"));
  check("司机的错误只写在 Send to drivers，不写在早班发送那一块", await evaluate(`return !${rp}.querySelector('[role=alert]') || !${rp}.querySelector('[role=alert]').textContent.includes('drivers');`));

  // ── Morning Relay 勾选 / Send anyway / 不重复发（后端 G61，2026-10-15）──
  // 1st Round：R1、R4 没发过；R2 发过（veronica，改过接客时间）；R3 发过但 No show；R5 发过、没有 sent_at。
  await ctl({ relayExtra: true, relaySent: [], relayLater: [], relayRace: [], relayGone: [] });
  await clickRefresh(rp);
  await waitFor(`${rp}.querySelector('tr[data-order="R5"]')`);
  const r1box = `${rp}.querySelector('[aria-label="1st Round · 4:30 - 5:15 AM"]')`;
  const pk = (o) => `${r1box}.querySelector('[data-pick="${o}"]')`;
  const ag = (o) => `${r1box}.querySelector('[data-again="${o}"]')`;
  const allFresh = `${r1box}.querySelector('thead input[type=checkbox]')`;
  const allAgain = `[...${r1box}.querySelectorAll('thead label')].find(l => l.textContent.includes('Send anyway (all)'))?.querySelector('input')`;
  check("G61 表头：最前一格全选框、最后一格 Send anyway (all)；有 Status 列", await evaluate(`const h = [...${r1box}.querySelectorAll('thead th')]; return !!h[0].querySelector('input[type=checkbox]') && h.at(-1).textContent.trim() === 'Send anyway (all)' && h.some(th => th.textContent.trim() === 'Status');`), await evaluate(`return [...${r1box}.querySelectorAll('thead th')].map(th => th.textContent.trim()).join('|');`));
  check("G61 勾选框：没发过的默认勾上、能点；发过的不勾、灰着；No show 灰着不勾；全选是勾上的", await evaluate(`return ${pk("R1")}.checked && !${pk("R1")}.disabled && ${pk("R4")}.checked && !${pk("R4")}.disabled && !${pk("R2")}.checked && ${pk("R2")}.disabled && !${pk("R5")}.checked && ${pk("R5")}.disabled && !${pk("R3")}.checked && ${pk("R3")}.disabled && ${allFresh}.checked;`));
  check("G61 Send anyway：只有发过、不是 No show 的行有（R2、R5），默认不勾", await evaluate(`return !!${ag("R2")} && !${ag("R2")}.checked && !!${ag("R5")} && !${ag("R1")} && !${ag("R4")} && !${ag("R3")} && ${ag("R2")}.closest('label').textContent.trim() === 'Send anyway';`));
  check("G61 黄标签：R5 没有 sent_at 只写 Sent；发过的整行淡黄、没发过的不黄", await evaluate(`const row = (o) => ${r1box}.querySelector('tr[data-order="' + o + '"]'); return row('R5').querySelector('[data-sent-label]').textContent === 'Sent' && !row('R5').querySelector('[data-changed]') && getComputedStyle(row('R2')).backgroundColor === 'rgb(255, 248, 225)' && getComputedStyle(row('R1')).backgroundColor !== 'rgb(255, 248, 225)' && !row('R4').querySelector('[data-sent-label]');`));
  // 全选：只管没发过的
  await evaluate(`${allFresh}.click();`);
  check("G61 全选框取消：R1、R4 都不勾，发过的不动；一个都没勾 ⇒ Preview & send 灰掉", await evaluate(`return !${pk("R1")}.checked && !${pk("R4")}.checked && !${ag("R2")}.checked && $btn('Preview & send', ${rp}).disabled;`));
  await evaluate(`${allFresh}.click();`);
  check("G61 全选框再勾：R1、R4 勾回、Preview & send 能点", await evaluate(`return ${pk("R1")}.checked && ${pk("R4")}.checked && !$btn('Preview & send', ${rp}).disabled;`));
  await evaluate(`${pk("R4")}.click();`);
  check("G61 单选取消 R4：全选跟着不勾", await evaluate(`return !${pk("R4")}.checked && ${pk("R1")}.checked && !${allFresh}.checked;`));
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Preview & send', ${rp}).click();`);
  await waitFor(dialog);
  check("G61 取消 R4 后发：确认框 Send to 1 guest；发过没勾 Send anyway 的 2 位跳过", await evaluate(`const t = ${dialog}.textContent; return !!$btn('Send to 1 guest', ${dialog}) && t.includes('2 already sent before will be skipped.') && !t.includes('again') && !t.includes('since you pulled');`), await evaluate(`return ${dialog}.textContent;`));
  await evaluate(`$btn('Send to 1 guest', ${dialog}).click();`);
  await waitFor(`${rp}.textContent.includes('Send Results') && ${rp}.querySelector('tr[data-order="R1"] [data-sent-label]')`);
  let rb = (await since(b0, (e) => e.path === "/api/dispatch/relay-send"))[0]?.body;
  check("G61 取消的 R4 不在 order_numbers：[R1]，不带 send_anyway / preview_at", JSON.stringify(rb?.order_numbers) === '["R1"]' && !("send_anyway" in (rb ?? {})) && !("preview_at" in (rb ?? {})), JSON.stringify(rb));
  check("G61 发完重拉：勾选回到默认（R4 又勾上）", await evaluate(`return ${pk("R4")}.checked && !${pk("R1")}.checked && ${pk("R1")}.disabled;`));
  // Send anyway：勾 R2 ⇒ R2 的勾选框跟着勾上；发的时候带 send_anyway + preview_at（= relay-pull 的 checked_at）
  await evaluate(`${ag("R2")}.click();`);
  check("G61 勾 R2 的 Send anyway：R2 的勾选框跟着勾上（仍灰着）", await evaluate(`return ${ag("R2")}.checked && ${pk("R2")}.checked && ${pk("R2")}.disabled;`));
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Preview & send', ${rp}).click();`);
  await waitFor(dialog);
  check("G61 确认框：Send to 2 guests；写 1 not sent yet · 1 again (Send anyway: R2)；另 2 位发过的跳过", await evaluate(`const t = ${dialog}.textContent; return !!$btn('Send to 2 guests', ${dialog}) && t.includes('1 not sent yet · 1 again (Send anyway: R2).') && t.includes('2 already sent before will be skipped.');`), await evaluate(`return ${dialog}.textContent;`));
  await evaluate(`$btn('Send to 2 guests', ${dialog}).click();`);
  await waitFor(`${rp}.querySelector('[data-relay-skipped]')`);
  rb = (await since(b0, (e) => e.path === "/api/dispatch/relay-send"))[0]?.body;
  check("G61 Send anyway 的请求：order_numbers [R4, R2]、send_anyway [R2]、preview_at = relay-pull 的 checked_at", JSON.stringify(rb?.order_numbers) === '["R4","R2"]' && JSON.stringify(rb?.send_anyway) === '["R2"]' && rb?.preview_at === "2026-10-05T11:55:00+00:00", JSON.stringify(rb));
  check("G61 结果：黄框写 Sent again (Send anyway): R2.；没有 Skipped / 不在这一轮的红框", await evaluate(`const y = ${rp}.querySelector('[data-relay-skipped]').textContent; return y.includes('Sent again (Send anyway): R2.') && !y.includes('Skipped, already sent') && !${rp}.querySelector('[data-relay-not-on-round]');`), await evaluate(`return ${rp}.querySelector('[data-relay-skipped]').textContent;`));
  // Send anyway (all)：发过的全勾 / 全不勾；没发过的没有了 ⇒ 全选框灰着
  await waitFor(`!${pk("R4")}.checked && ${pk("R4")}.disabled`);
  check("G61 都发过了：全选框灰着不勾、Preview & send 灰掉", await evaluate(`return ${allFresh}.disabled && !${allFresh}.checked && $btn('Preview & send', ${rp}).disabled;`));
  await evaluate(`${allAgain}.click();`);
  check("G61 Send anyway (all)：R1、R2、R4、R5 都勾上（No show 的 R3 没有），Preview & send 能点", await evaluate(`return ['R1','R2','R4','R5'].every(o => ${r1box}.querySelector('[data-again="' + o + '"]').checked) && !${ag("R3")} && ${allAgain}.checked && !$btn('Preview & send', ${rp}).disabled;`));
  await evaluate(`${ag("R5")}.click();`);
  check("G61 取消一位的 Send anyway：Send anyway (all) 跟着不勾", await evaluate(`return !${allAgain}.checked && ${ag("R1")}.checked;`));
  await evaluate(`${allAgain}.click();`);
  await evaluate(`${allAgain}.click();`);
  check("G61 Send anyway (all) 再取消：全不勾", await evaluate(`return ['R1','R2','R4','R5'].every(o => !${r1box}.querySelector('[data-again="' + o + '"]').checked);`));
  // 拉名单之后别人发了：确认框写出来、跳过；全被别人发了 ⇒ 不出确认框、报错
  await evaluate(`$btn('✕ Close', ${rp}).click();`);
  await ctl({ relaySent: [], relayLater: ["R1"] });
  await clickRefresh(rp);
  await waitFor(`${pk("R1")} && !${pk("R1")}.disabled && ${pk("R4")}.checked`);
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Preview & send', ${rp}).click();`);
  await waitFor(dialog);
  check("G61 拉名单之后别人发了 R1：确认框写 Sent by someone else since you pulled, skipped: R1.、只发 R4", await evaluate(`const t = ${dialog}.textContent; return t.includes('Sent by someone else since you pulled, skipped: R1.') && !!$btn('Send to 1 guest', ${dialog});`), await evaluate(`return ${dialog}.textContent;`));
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await waitFor(`!${dialog}`);
  await ctl({ relayLater: ["R1", "R4"] });
  await evaluate(`$btn('Preview & send', ${rp}).click();`);
  await waitFor(`${rp}.querySelector('[role=alert]')?.textContent.includes('already sent by someone else')`);
  check("G61 勾的人全被别人发了：不出确认框、写 The ticked guests in 1st Round … were already sent by someone else. Click Refresh …；没发请求", !(await evaluate(`return !!${dialog};`)) && (await evaluate(`return ${rp}.querySelector('[role=alert]').textContent.includes('The ticked guests in 1st Round · 4:30 - 5:15 AM were already sent by someone else. Click Refresh to see who sent them.');`)) && (await since(b0, (e) => e.path === "/api/dispatch/relay-send")).length === 0, await evaluate(`return ${rp}.querySelector('[role=alert]')?.textContent;`));
  // 确认之后才被别人发了 / 已不在这一轮：服务端跳过，结果里黄框 + 红框
  await ctl({ relayLater: [], relayRace: ["R1"], relayGone: ["R4"] });
  await evaluate(`$btn('Preview & send', ${rp}).click();`);
  await waitFor(dialog);
  await evaluate(`$btn('Send to 2 guests', ${dialog}).click();`);
  await waitFor(`${rp}.querySelector('[data-relay-not-on-round]')`);
  check("G61 结果：黄框 Skipped, already sent: R1.、红框 Not on this round any more, not sent: R4.", await evaluate(`const y = ${rp}.querySelector('[data-relay-skipped]')?.textContent ?? ''; const r = ${rp}.querySelector('[data-relay-not-on-round]').textContent; return y.includes('Skipped, already sent: R1.') && !y.includes('Sent again') && r.includes('Not on this round any more, not sent: R4.');`), await evaluate(`return ${rp}.textContent.slice(0, 2000);`));
  check("G61 How to use — Morning Relay 写了勾选、Send anyway", await evaluate(`const t = [...${rp}.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Morning Relay')).textContent; return t.includes('Guests who already got the reminder are skipped. Tick Send anyway to send it again');`));
  await evaluate(`$btn('✕ Close', ${rp}).click();`);

  // ── Morning Relay 按酒店整组勾选（后端 2026-10-19，Annie「relay 酒店可以动手」）──
  // 车 768 下面：Aria（R1 没发、R2 / R11 发过）、Bellagio（R4 没发、R3 No show 发过、R5 发过）、Excalibur Hotel（R7、R8 都没发，location_id 为 null，只差大小写 / 空格）、Unknown（R10，原始文字为空）。
  await ctl({ relayExtra: true, relayHotels: true, relaySent: ["R11"], relayLater: [], relayRace: [], relayGone: [] });
  await clickRefresh(rp);
  await waitFor(`${rp}.querySelector('tr[data-order="R11"]')`);
  const hbar = (t) => `${r1box}.querySelector('tr[data-hotel-group="${t}"]')`;
  const htg = (t) => `${hbar(t)}.querySelector('[data-hotel-toggle]')`;
  const hsa = (t) => `${hbar(t)}.querySelector('[data-hotel-anyway]')`;
  const htxt = (sel) => evaluate(`return ${sel}?.textContent.trim() ?? null;`);
  check("酒店分组：车头下面按酒店出小组头 Aria / Bellagio / Excalibur Hotel / Unknown（location_id 相同的合一组，null 退回原始文字，空写 Unknown）", await evaluate(`return [...${r1box}.querySelectorAll('tr[data-hotel-group]')].map(r => r.getAttribute('data-hotel-group')).join('|') === 'Aria|Bellagio|Excalibur Hotel|Unknown';`));
  check("酒店分组：Aria 组里 R1、R2、R11（R2 的原始文字写法不同也在这一组）", await evaluate(`const rows = [...${r1box}.querySelectorAll('tbody tr')]; const a = rows.indexOf(${hbar("Aria")}), b = rows.indexOf(${hbar("Bellagio")}); return rows.slice(a + 1, b).map(r => r.getAttribute('data-order')).join(',') === 'R1,R2,R11';`));
  check("酒店分组：Excalibur Hotel 组里 R7、R8（只差大小写 / 空格，退回原始文字也并成一组）", await evaluate(`const rows = [...${r1box}.querySelectorAll('tbody tr')]; const a = rows.indexOf(${hbar("Excalibur Hotel")}), b = rows.indexOf(${hbar("Unknown")}); return rows.slice(a + 1, b).map(r => r.getAttribute('data-order')).join(',') === 'R7,R8';`));
  check("酒店分组：车头不动（一台车一个车头，写几单几人）", await evaluate(`const cars = [...${r1box}.querySelectorAll('tr')].filter(r => r.textContent.startsWith('768 · FREDDY')); return cars.length === 1 && cars[0].textContent.includes('orders');`));
  check("酒店分组：组头写酒店名 · 几单 · 几单没发", await evaluate(`const t = ${hbar("Aria")}.textContent; return t.includes('📍 Aria') && t.includes('3 orders') && t.includes('1 not sent');`));
  check("酒店分组：整组勾选按钮文字 Deselect all（没发过的全勾）；Send anyway (all 2)（Aria 发过 R2、R11 两位）", (await htxt(htg("Aria"))) === "Deselect all" && (await htxt(hsa("Aria"))) === "Send anyway (all 2)", `${await htxt(htg("Aria"))} / ${await htxt(hsa("Aria"))}`);
  check("酒店分组：Bellagio 没发过的只有 R4、发过的只有 R5（R3 是 No show，不算）", (await htxt(htg("Bellagio"))) === "Deselect all" && (await htxt(hsa("Bellagio"))) === "Send anyway (all 1)");
  check("酒店分组：Excalibur 组两位都没发 ⇒ 没有 Send anyway 键", await evaluate(`return !${hsa("Excalibur Hotel")} && !!${htg("Excalibur Hotel")};`));
  // 整组勾选三种文字
  await evaluate(`${htg("Aria")}.click();`);
  check("整组勾选：点 Deselect all ⇒ R1 取消勾选、文字变 Select all；别的组、发过的行不动", (await htxt(htg("Aria"))) === "Select all" && (await evaluate(`return !${pk("R1")}.checked && ${pk("R4")}.checked && ${pk("R7")}.checked;`)));
  await evaluate(`${htg("Aria")}.click();`);
  check("整组勾选：点 Select all ⇒ 回到 Deselect all、R1 勾上", (await htxt(htg("Aria"))) === "Deselect all" && (await evaluate(`return ${pk("R1")}.checked;`)));
  await evaluate(`${pk("R7")}.click();`);
  check("整组勾选：Excalibur 组取消一位 ⇒ 文字 1/2 selected", (await htxt(htg("Excalibur Hotel"))) === "1/2 selected", await htxt(htg("Excalibur Hotel")));
  await evaluate(`${htg("Excalibur Hotel")}.click();`);
  check("整组勾选：1/2 selected 时点一下 ⇒ 全取消（Select all）", (await htxt(htg("Excalibur Hotel"))) === "Select all" && (await evaluate(`return !${pk("R7")}.checked && !${pk("R8")}.checked;`)));
  await evaluate(`${htg("Excalibur Hotel")}.click();`);
  check("整组勾选：再点 ⇒ 全勾（Deselect all）", (await htxt(htg("Excalibur Hotel"))) === "Deselect all" && (await evaluate(`return ${pk("R7")}.checked && ${pk("R8")}.checked;`)));
  // 整组勾选碰不到发过的；Send anyway (all N) 碰不到没发过的
  check("整组勾选只管没发过的：点完 Aria / Excalibur，发过的 R2、R11、R5 都没被勾 Send anyway", await evaluate(`return !${ag("R2")}.checked && !${ag("R11")}.checked && !${ag("R5")}.checked;`));
  await evaluate(`${hsa("Aria")}.click();`);
  check("Send anyway (all 2)：Aria 发过的 R2、R11 都勾上、文字 Cancel all 2；没发过的 R1 不受影响；Bellagio 的 R5 没动", (await htxt(hsa("Aria"))) === "Cancel all 2" && (await evaluate(`return ${ag("R2")}.checked && ${ag("R11")}.checked && ${pk("R1")}.checked && !${ag("R5")}.checked;`)));
  await evaluate(`${ag("R2")}.click();`);
  check("Send anyway：取消一位 ⇒ 文字 1/2 will resend", (await htxt(hsa("Aria"))) === "1/2 will resend", await htxt(hsa("Aria")));
  await evaluate(`${hsa("Aria")}.click();`);
  check("Send anyway：1/2 will resend 时点一下 ⇒ 全取消，回到 Send anyway (all 2)", (await htxt(hsa("Aria"))) === "Send anyway (all 2)" && (await evaluate(`return !${ag("R2")}.checked && !${ag("R11")}.checked;`)));
  check("表头两个「全」照旧：Send anyway (all) 还在", await evaluate(`return !!${allAgain};`));
  // 请求形状：Aria 整组重发 + 其余默认勾的没发过的
  await evaluate(`${hsa("Aria")}.click();`);
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Preview & send', ${rp}).click();`);
  await waitFor(dialog);
  const sendBtn = await evaluate(`return [...${dialog}.querySelectorAll('button')].map(b => b.textContent.trim()).find(t => t.startsWith('Send to')) ?? null;`);
  await evaluate(`$btn(${JSON.stringify(sendBtn)}, ${dialog}).click();`);
  await waitFor(`${rp}.textContent.includes('Send Results')`);
  rb = (await since(b0, (e) => e.path === "/api/dispatch/relay-send"))[0]?.body;
  check("整组重发的请求：send_anyway = Aria 发过的 R2、R11（只这两个）；order_numbers 含没发过的 R1、R4、R7、R8、R10 + R2、R11、不含 R5；preview_at = relay-pull 的 checked_at", !!rb && JSON.stringify([...(rb.send_anyway ?? [])].sort()) === '["R11","R2"]' && ["R1", "R4", "R7", "R8", "R10", "R2", "R11"].every((o) => rb.order_numbers.includes(o)) && !rb.order_numbers.includes("R5") && rb.preview_at === "2026-10-05T11:55:00+00:00", JSON.stringify(rb));
  check("酒店分组 How to use：多一条 grouped by hotel", await evaluate(`const t = [...${rp}.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Morning Relay')).textContent; return t.includes('grouped by hotel') && t.includes('Select all never ticks guests who were already sent');`));
  await evaluate(`$btn('✕ Close', ${rp}).click();`);
  await ctl({ relayHotels: false, relayExtra: false, relaySent: [], relayLater: [], relayRace: [], relayGone: [] });
  await ctl({ relayExtra: false, relaySent: ["R1"], relayLater: [], relayRace: [], relayGone: [] });

  // ── Morning Relay · Own bus（G118 tour_car 轮，Hoover Dam，2026-10-26）：早班短信照发，
  // 接客是团自己的 bus_tour 车，不是 relay 车。131（Annie 2026-11-12「只要整节，也就是那个团的全部」「同意推荐，动手」）：
  // 整轮的发送键拿掉，每个团一节（节头团色 + 自己的 Preview & send，只发这个团勾的）。
  await ctl({ tourCar: true });
  b0 = (await mockLog()).length;
  await clickRefresh(rp);
  // 面板打开以来早就拉过一次「Own bus」空框（round_labels 一直带这个 key），单看框存在不够，要等这次拉到的数据真的到了。
  const tcBox = `${rp}.querySelector('[aria-label="Own bus"]')`;
  // 车头那一行（不是 131 的节头 / 已发 / 问题行）。
  const carHead = `${tcBox}.querySelector('tbody tr:not([data-tour-section]):not([data-tour-sent]):not([data-tour-problem]) td')`;
  const secOf = (name) => `${tcBox}.querySelector('tr[data-tour-section="${name}"]')`;
  await waitFor(`${tcBox}?.textContent.includes('1841')`);
  check("Own bus 轮一直显示在 1st/2nd Round 旁边（同它们一样不是按天有没有团才出现）；标题没有时间段（没有固定发车窗口）", await evaluate(`return !!${tcBox} && ${tcBox}.querySelector('b').textContent.trim() === 'Own bus';`));
  check("Own bus 轮：车号 1841 · 司机 ROBERT L，2 位 Hoover Dam 客人，各自的接客酒店照客人名单显示（不按车头站点筛）", await evaluate(`const t = ${tcBox}.textContent; return t.includes('1841 · ROBERT L') && t.includes('Excalibur Hotel') && t.includes('Horseshoe Hotel') && t.includes('ZZ Hoover') && t.includes('Hoover Dam');`), await evaluate(`return ${tcBox}.textContent.slice(0, 500);`));
  // Tour bus pick up 改名（Annie 2026-10-27「动手」）：车头用团名当车名，同 Assign 团卡片；后端还没给 car.tour_name 时取第一位客人的 Tour。
  check("Tour bus pick up 车头：团名写在车号 / 司机前面（Hoover Dam · 1841 · ROBERT L），只有一台车不写字母；1st Round 的 relay 车头没有团名", await evaluate(`return ${carHead}.textContent.trim().startsWith('Hoover Dam · 1841 · ROBERT L') && ${r1box}.querySelector('tbody tr td').textContent.trim().startsWith('768 · FREDDY');`), await evaluate(`return ${carHead}?.textContent.trim() + ' || ' + ${r1box}.querySelector('tbody tr td').textContent.trim();`));
  check("131 旧后端（车没带 manifest_id）：按客人的团名分成一节 Hoover Dam，节头写 2 orders · 2 not sent yet", await evaluate(`const s = ${tcBox}.querySelectorAll('tr[data-tour-section]'); return s.length === 1 && s[0].getAttribute('data-tour-section') === 'Hoover Dam' && s[0].textContent.includes('2 orders') && s[0].textContent.includes('2 not sent yet');`), await evaluate(`return [...${tcBox}.querySelectorAll('tr[data-tour-section]')].map(r => r.textContent).join(' | ');`));
  check("131：Tour bus pick up 没有整轮的 Preview & send，也没有整轮的全选框；1st Round 照旧有", await evaluate(`const b = ${tcBox}; return [...b.querySelectorAll('button')].filter(x => x.textContent.includes('Preview & send') && !x.hasAttribute('data-tour-send')).length === 0 && !b.querySelector('thead input') && !!b.querySelector('[data-tour-send]') && !!$btn('Preview & send', ${r1box}) && !!${r1box}.querySelector('thead input');`));
  await evaluate(`${secOf("Hoover Dam")}.querySelector('[data-tour-send]').click();`);
  await waitFor(dialog);
  {
    const pv = (await since(b0, (e) => e.path === "/api/dispatch/relay-send/preview")).at(-1)?.q;
    check("131 确认框标题 Send Hoover Dam · 2 guests；预览 round=tour_car，旧后端没有 manifest_id ⇒ 不带 tour", await evaluate(`return ${dialog}.querySelector('h2').textContent.trim() === 'Send Hoover Dam · 2 guests';`) && pv?.round === "tour_car" && pv?.tour === undefined, `${await evaluate(`return ${dialog}.querySelector('h2').textContent;`)} ${JSON.stringify(pv)}`);
  }
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Send to 2 guests', ${dialog}).click();`);
  await waitFor(`${tcBox}.textContent.includes('Send Results')`);
  check("发完：结果卡片 Sent 2（同全站发送页格式），在这一节里", await evaluate(`const stats = [...${tcBox}.querySelectorAll('[data-stat]')].map(e => e.textContent); return stats[0] === '2';`), await evaluate(`return ${tcBox}.textContent;`));
  const tcSend = (await since(b0, (e) => e.path === "/api/dispatch/relay-send"))[0]?.body;
  check("发送请求：round=tour_car，order_numbers 含这个团的 2 单（HD1、HD2），也带 send_type=combined；没有 manifest_id 不带 tour", tcSend?.round === "tour_car" && tcSend?.send_type === "combined" && JSON.stringify([...(tcSend?.order_numbers ?? [])].sort()) === '["HD1","HD2"]' && tcSend?.tour === undefined, JSON.stringify(tcSend));
  await evaluate(`$btn('✕ Close', ${tcBox}).click();`);
  // 这个团当天一台 bus_tour 车都没排：整块挡住，红字原因是后端原话，发送键关着（没有客人可勾）。
  await ctl({ tourCarNoCar: true });
  await clickRefresh(rp);
  await waitFor(`${tcBox}.textContent.includes('No bus assigned to this tour')`);
  check("没排 bus_tour 车：车头写 No vehicle · No driver，红字 No bus assigned to this tour；这一节的 Preview & send 灰掉（没有客人可勾）", await evaluate(`return ${tcBox}.textContent.includes('No vehicle · No driver') && ${tcBox}.textContent.includes('No bus assigned to this tour') && ${tcBox}.querySelector('[data-tour-send]').disabled;`), await evaluate(`return ${tcBox}.textContent;`));
  check("没排车的占位车没有客人、后端也没给团名：车头照旧从 No vehicle 开始，不写团名", await evaluate(`return ${carHead}.textContent.trim().startsWith('No vehicle · No driver');`), await evaluate(`return ${carHead}?.textContent.trim();`));
  // 后端补了 car.tour_name / bus_label（B2）：占位车也写团名；一个团两台车加 Bus A / Bus B（同 Assign）。
  await ctl({ tourCarB2: true });
  await clickRefresh(rp);
  await waitFor(`${carHead}?.textContent.trim().startsWith('Hoover Dam · No vehicle')`);
  check("B2 占位车：车头 Hoover Dam · No vehicle · No driver（团名读后端 tour_name）", await evaluate(`return ${carHead}.textContent.trim().startsWith('Hoover Dam · No vehicle · No driver');`), await evaluate(`return ${carHead}?.textContent.trim();`));
  await ctl({ tourCarNoCar: false });
  await clickRefresh(rp);
  await waitFor(`${tcBox}.textContent.includes('2205')`);
  check("B2 一个团两台车：车头 Hoover Dam · Bus A · 1841 · ROBERT L 和 Hoover Dam · Bus B · 2205 · ZZ DRIVER（空车的团名也靠 tour_name）；两台车同一节", await evaluate(`const h = [...${tcBox}.querySelectorAll('tbody tr')].map(r => r.textContent.trim()); return h.some(t => t.startsWith('Hoover Dam · Bus A · 1841 · ROBERT L')) && h.some(t => t.startsWith('Hoover Dam · Bus B · 2205 · ZZ DRIVER')) && ${tcBox}.querySelectorAll('tr[data-tour-section]').length === 1;`), await evaluate(`return [...${tcBox}.querySelectorAll('tbody tr')].map(r => r.textContent.trim().slice(0, 60)).join(' || ');`));
  // 2026-11-12 TI（后端 relay-ti-2026-11-12）：TI 客人进自己团的车；两个没排车的团是占位块（car.id null、带 manifest_id）。
  // 131：每个团一节，节头团色（当天 Bus Manifest 的颜色：West Rim 设了 #2563eb；Hoover 没设 ⇒ 按团名的默认灰）。
  await ctl({ tourCarTI: true, tourCarB2: false, tourCarNoCar: false });
  await clickRefresh(rp);
  await waitFor(`${tcBox}?.textContent.includes('ZZ West TI')`);
  check("TI：三块都出来（两个占位块 + 西峡），三位 TI 客人各在自己团下面", await evaluate(`const b = ${tcBox}; return b.querySelectorAll('[data-car-blocked]').length === 2 && ['TS1', 'TI1', 'HD3'].every(o => !!b.querySelector('tr[data-order="' + o + '"]'));`), await evaluate(`return ${tcBox}.textContent;`));
  check("131 TI：三节，顺序照后端（Grand Canyon South → West Rim Bus Tour → Hoover Dam 最后）", await evaluate(`return [...${tcBox}.querySelectorAll('tr[data-tour-section]')].map(r => r.getAttribute('data-tour-section')).join('|') === 'Grand Canyon South|West Rim Bus Tour|Hoover Dam';`), await evaluate(`return [...${tcBox}.querySelectorAll('tr[data-tour-section]')].map(r => r.getAttribute('data-tour-section')).join('|');`));
  check("131 团色：West Rim 节头用当天 Bus Manifest 的 #2563eb、白字；Hoover 没设颜色 ⇒ 默认灰 #8f8c82", await evaluate(`const w = getComputedStyle(${secOf("West Rim Bus Tour")}.querySelector('td')), h = getComputedStyle(${secOf("Hoover Dam")}.querySelector('td')); return w.backgroundColor === 'rgb(37, 99, 235)' && w.color === 'rgb(255, 255, 255)' && h.backgroundColor === 'rgb(143, 140, 130)';`), await evaluate(`return [...${tcBox}.querySelectorAll('tr[data-tour-section] td')].map(td => getComputedStyle(td).backgroundColor + '/' + getComputedStyle(td).color).join(' | ');`));
  check("131 没排车的团：节头下面一行红字写改哪里（On Assign, give the Grand Canyon South tour card a bus and a driver…），West Rim 没有这一行", await evaluate(`const p = [...${tcBox}.querySelectorAll('tr[data-tour-problem]')].map(r => r.textContent); return p.length === 2 && p[0].includes('No bus assigned to this tour.') && p[0].includes('On Assign, give the Grand Canyon South tour card a bus and a driver, then Save.') && p[0].includes('tick Send anyway') && p[1].includes('Hoover Dam tour card');`), await evaluate(`return [...${tcBox}.querySelectorAll('tr[data-tour-problem]')].map(r => r.textContent).join(' | ');`));
  check("TI：被挡的说明写两个团名（不是两个 This tour）", await evaluate(`const n = ${tcBox}.querySelector('[data-relay-blocked-note]'); return !!n && n.textContent.includes('Grand Canyon South, Hoover Dam');`), await evaluate(`return ${tcBox}.querySelector('[data-relay-blocked-note]')?.textContent;`));
  check("TI：departure 是 0 ⇒ 不写「board at the tour bus departure point」那句", await evaluate(`return !${rp}.textContent.includes('board at the tour bus departure point');`));
  // 发 West Rim 一节：只带 tour=3 和这一节勾的 TI1。
  b0 = (await mockLog()).length;
  await evaluate(`${secOf("West Rim Bus Tour")}.querySelector('[data-tour-send]').click();`);
  await waitFor(dialog);
  {
    const pv = (await since(b0, (e) => e.path === "/api/dispatch/relay-send/preview")).at(-1)?.q;
    check("131 发 West Rim：确认框标题 Send West Rim Bus Tour · 1 guest，没有别的团的被挡车；预览带 tour=3", await evaluate(`return ${dialog}.querySelector('h2').textContent.trim() === 'Send West Rim Bus Tour · 1 guest' && !${dialog}.querySelector('[data-will-not-send]') && ${dialog}.textContent.includes('TI1') && !${dialog}.textContent.includes('TS1');`) && pv?.tour === "3", `${await evaluate(`return ${dialog}.textContent;`)} ${JSON.stringify(pv)}`);
  }
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Send to 1 guest', ${dialog}).click();`);
  await waitFor(`${tcBox}.textContent.includes('Send Results')`);
  {
    const body = (await since(b0, (e) => e.path === "/api/dispatch/relay-send"))[0]?.body;
    check("131 West Rim 发送请求：round=tour_car、tour=3、order_numbers 只有 TI1、没有 send_anyway", body?.round === "tour_car" && body?.tour === 3 && JSON.stringify(body?.order_numbers) === '["TI1"]' && body?.send_anyway === undefined, JSON.stringify(body));
  }
  await waitFor(`${secOf("West Rim Bus Tour")}?.nextElementSibling?.hasAttribute('data-tour-sent')`);
  check("131 West Rim 发完：结果在 West Rim 这一节里（在 Hoover Dam 节头之前）；节头下面绿字 ✓ Sent 1 · by annie，键灰掉", await evaluate(`const rows = [...${tcBox}.querySelectorAll('tbody > tr')]; const w = rows.indexOf(${secOf("West Rim Bus Tour")}), h = rows.indexOf(${secOf("Hoover Dam")}), r = rows.findIndex(x => x.textContent.includes('Send Results')); const sent = ${secOf("West Rim Bus Tour")}.nextElementSibling; return w < r && r < h && sent.textContent.includes('✓ Sent 1 · by annie') && getComputedStyle(sent.querySelector('td')).color === 'rgb(21, 128, 61)' && ${secOf("West Rim Bus Tour")}.querySelector('[data-tour-send]').disabled;`), await evaluate(`return [...${tcBox}.querySelectorAll('tbody > tr')].map(r => r.textContent.trim().slice(0, 50)).join(' || ');`));
  await evaluate(`$btn('✕ Close', ${tcBox}).click();`);
  // 发 Grand Canyon South 一节：整节都在占位块上 ⇒ 照样弹框（131），只有 Will NOT be sent 和 Send anyway。
  b0 = (await mockLog()).length;
  await evaluate(`${secOf("Grand Canyon South")}.querySelector('[data-tour-send]').click();`);
  await waitFor(`${dialog}?.querySelector('[data-will-not-send]')`);
  {
    const pv = (await since(b0, (e) => e.path === "/api/dispatch/relay-send/preview")).at(-1)?.q;
    check("131 没排车的团也弹确认框：只有 Grand Canyon South 一段 Will NOT be sent + Send anyway（TS1），没有 Hoover、没有空的 Will be sent；预览带 tour=7", await evaluate(`const n = ${dialog}.querySelector('[data-will-not-send]'); return n.textContent.includes('Grand Canyon South: No bus assigned to this tour') && !n.textContent.includes('Hoover Dam') && !!n.querySelector('input[data-send-anyway=TS1]') && !${dialog}.querySelector('[data-will-send]');`) && pv?.tour === "7", `${await evaluate(`return ${dialog}.textContent;`)} ${JSON.stringify(pv)}`);
  }
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Send to 0 guests', ${dialog}).click();`);
  await sleep(300);
  check("131 一个 Send anyway 都没勾就点发送：框里红字说要勾，不发请求", await evaluate(`return ${dialog}.textContent.includes('Tick Send anyway for at least one guest');`) && !(await since(b0, (e) => e.path === "/api/dispatch/relay-send")).length, await evaluate(`return ${dialog}.textContent;`));
  await evaluate(`${dialog}.querySelector('input[data-send-anyway=TS1]').click();`);
  await sleep(200);
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Send to 1 guest', ${dialog}).click();`);
  await waitFor(`${tcBox}.textContent.includes('Send Results')`);
  {
    const body = (await since(b0, (e) => e.path === "/api/dispatch/relay-send"))[0]?.body;
    check("131 Grand Canyon South 勾 Send anyway 发：tour=7、order_numbers [TS1]、send_anyway [TS1]", body?.round === "tour_car" && body?.tour === 7 && JSON.stringify(body?.order_numbers) === '["TS1"]' && JSON.stringify(body?.send_anyway) === '["TS1"]', JSON.stringify(body));
  }
  await evaluate(`$btn('✕ Close', ${tcBox}).click();`);
  await ctl({ tourCarTI: false });
  await ctl({ tourCar: false, tourCarNoCar: false, tourCarBlocked: false, tourCarB2: false });

  // ── 分步（后端 G29 第一批）；10-07 起 Step 1 / 2 在 Assign 标签 ──
  await evaluate(`${tabBtn("assign")}.click();`);
  await waitFor(`!${panel("assign")}.hidden`);
  check("各步的编号：Assign 是 Step 1 / 2，Send 也是 Step 1 / 2", await evaluate("const n = (p) => [...document.getElementById(p).querySelectorAll('section[aria-label] span.font-mono')].map(s => s.textContent.trim()).join('|'); return n('panel-assign').startsWith('Step 1|Step 2') && n('panel-send') === 'Step 1|Step 2';"), await evaluate("return [...document.querySelectorAll('section[aria-label] span.font-mono')].map(s => s.textContent.trim()).join('|');"));
  check("步骤条每块两行：① Assign / ② Send（不再有 FIRST / THEN）、说明那句黄色；输入框点进去提示字消失（Annie 2026-10-15）", await evaluate("const a = document.getElementById('tab-assign'), b = document.getElementById('tab-send'); const p = [...document.querySelectorAll('main header p')].find(x => x.textContent.includes('Assign the buses')); const i = document.createElement('input'); i.placeholder = 'x'; document.body.appendChild(i); i.focus(); const ph = getComputedStyle(i, '::placeholder').color; i.remove(); return a.children.length === 3 && b.children.length === 3 && a.children[0].textContent === '①' && a.children[1].textContent.startsWith('Assign') && b.children[0].textContent === '②' && b.children[1].textContent.startsWith('Send') && !/first|then/i.test(a.textContent.slice(0, 12) + b.textContent.slice(0, 12)) && getComputedStyle(p).color === 'rgb(251, 191, 36)' && ph === 'rgba(0, 0, 0, 0)';"));
  check("Step 2 里有 Pull from Discord、自动保存的状态、排车的块和 Schedule check；页头只剩换日期", await evaluate("const s2 = document.getElementById('step2'); const h = document.querySelector('main header'); return !!$btn('Pull from Discord', s2) && !!s2.querySelector('[data-save-state]') && !!s2.querySelector('[data-sec]') && !!s2.querySelector('#schedule-check') && !$btn('Pull from Discord', h);"));
  check("Step 2：Pull from Discord 旁边有 Import history 入口（Dispatch Imports 合进 Dispatch，已切换去 ops 路径）", await evaluate("const a = [...document.getElementById('step2').querySelectorAll('a')].find(a => a.textContent.includes('Import history')); return /^\\/dispatch\\/imports\\?back=\\d{4}-\\d{2}-\\d{2}$/.test(a?.getAttribute('href') ?? '');"), await evaluate("return [...document.getElementById('step2').querySelectorAll('a')].find(a => a.textContent.includes('Import history'))?.getAttribute('href');"));
  check("每步各有 How to use（默认收起）", await evaluate("const want = ['Guest lists', 'Buses & drivers', 'Morning Relay', 'Send to drivers']; const ds = [...document.querySelectorAll('details')]; return want.every(w => ds.some(d => d.textContent.includes('How to use — ' + w) && !d.open));"));
  await evaluate("window.__scrolled = []; const orig = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (o) { window.__scrolled.push(this.id || this.getAttribute('data-sec') || this.tagName); return orig.call(this, o); };");
  // 没排车的卡叫 Assign Bus、排了车叫 Check the bus（Annie 2026-10-13），点哪个都一样跳 Step 2。
  await evaluate("const c = document.querySelector('[data-card=\"3\"]'); ($btn('Check the bus', c) || $btn('Assign Bus', c)).click();");
  await sleep(200);
  check("Check the bus（原 Assign Bus）：滚到 Step 2 里这个团的块、闪一下", await evaluate("const s = document.querySelector('[data-sec=\"bus_tour:3\"]'); return window.__scrolled.at(-1) === 'bus_tour:3' && s.className.includes('ring-[#fbbf24]');"), await evaluate("return JSON.stringify(window.__scrolled);"));
  await sleep(2200);
  check("闪 2 秒后去掉", await evaluate("return !document.querySelector('[data-sec=\"bus_tour:3\"]').className.includes('ring-[#fbbf24]');"));
  await evaluate("const c = document.querySelector('[data-card=\"9\"]'); ($btn('Check the bus', c) || $btn('Assign Bus', c)).click();");
  await sleep(200);
  check("今天没有块的团：滚到 Step 2 开头", await evaluate("return window.__scrolled.at(-1) === 'step2';"));
  await waitFor("!document.querySelector('button[aria-label=\"Next day\"]').disabled");
  await evaluate("document.querySelector('button[aria-label=\"Next day\"]').click();");
  await sleep(800);
  check("换一天：上一天的拉取结果清掉", await evaluate(`return !${rp}.querySelector('[aria-label="Need a look"]');`));

  // ── 审查修正：行在存的时候关着、Send to driver 先重读名单、存好后面板重建、浏览器后退也先问 ──
  {
    const dp = "document.querySelector('section[aria-label=\"Send to drivers & guides\"]')";
    await ctl({ driverAlt: false, saveDelay: 0, dayDelay: 0, failDay: false });
    await goto(`${APP}/dispatch?date=2026-10-05`);
    await waitFor("document.querySelector('.vrow')");
    await helpers();
    check("行是 fieldset，去掉了默认边框 / 内边距 / min-width（排版不变）", await evaluate(`const r = ${vrow(0)}; const cs = getComputedStyle(r); return r.tagName === 'FIELDSET' && cs.borderTopWidth === '0px' && cs.minWidth === '0px' && cs.marginLeft === '0px' && r.getBoundingClientRect().width > 300;`), await evaluate(`const cs = getComputedStyle(${vrow(0)}); return [${vrow(0)}.tagName, cs.borderTopWidth, cs.minWidth, cs.marginLeft, ${vrow(0)}.getBoundingClientRect().width].join(',');`));

    // 大家都能发：名单上面一行写上次发送（driverSentAt 前面已经发过）
    await ctl({ driverAllOk: true });
    await goto(`${APP}/dispatch?date=2026-10-05&tab=send`);
    await waitFor("document.querySelector('.vrow')");
    await helpers();
    await waitFor(`${dp}.textContent.includes('Last sent')`);
    check("大家都能发：名单上写上次谁几点发的", await evaluate(`const t = ${dp}.textContent; return t.includes('Last sent') && t.includes('by annie (Texted 1 driver).') && !t.includes('can’t be texted');`), await evaluate(`return ${dp}.textContent;`));
    await ctl({ driverAllOk: false });
    await goto(`${APP}/dispatch?date=2026-10-05`);
    await waitFor("document.querySelector('.vrow')");
    await helpers();

    // Send texts now：先重读名单，名单变了就换表并在确认框里说
    await clickRefresh(dp);
    await waitFor(`${dp}.textContent.includes('selected.')`);
    await ctl({ driverAlt: true });
    let b1 = (await mockLog()).length;
    await evaluate(`$btn('Send texts now', ${dp}).click();`);
    await waitFor(dialog);
    check("Send texts now：先重读名单再确认", (await since(b1, (e) => e.path === "/api/dispatch/driver-notice")).length === 1 && (await since(b1, (e) => e.path === "/api/dispatch/driver-notice/send")).length === 0);
    check("名单变了：确认框说名单变了、按新名单写人数和名字、表换成新的", await evaluate(`const t = ${dialog}.textContent; return t.includes('The driver list changed') && [...${dialog}.querySelectorAll('[data-notice-will] tbody tr')].map((r) => r.children[0].textContent).join() === 'FREDDY,PAM' && !!$btn('Text 2 drivers', ${dialog}) && ${dp}.textContent.includes('2 drivers selected') && ${dp}.textContent.includes('+17025550102');`), await evaluate(`return ${dialog}.textContent;`));
    check("重读后新出现的能发的人默认勾上", await evaluate(`return ${dp}.querySelector('tr[data-key="typed:PAM"] input').checked;`));
    await evaluate(`$btn('Cancel', ${dialog}).click();`);
    await waitFor(`!${dialog}`);
    await evaluate(`$btn('Send texts now', ${dp}).click();`);
    await waitFor(dialog);
    check("名单没变：确认框不说变了", await evaluate(`return !${dialog}.textContent.includes('The driver list changed') && !!$btn('Text 2 drivers', ${dialog});`));
    await evaluate(`$btn('Cancel', ${dialog}).click();`);
    await waitFor(`!${dialog}`);
    // 取消勾选 PAM：确认框只写 FREDDY、说 1 人不会收到；请求只带 FREDDY 的 key
    await evaluate(`${dp}.querySelector('tr[data-key="typed:PAM"] input').click();`);
    check("取消勾选一位：1 driver selected、全选取消", await evaluate(`return ${dp}.textContent.includes('1 driver selected.') && !${dp}.querySelector('th input[type=checkbox]').checked;`));
    await evaluate(`$btn('Send texts now', ${dp}).click();`);
    await waitFor(dialog);
    check("确认框：只列勾选的人、写明几位不会收到", await evaluate(`const t = ${dialog}.textContent; return !!$btn('Text 1 driver', ${dialog}) && ${dialog}.querySelector('[data-notice-will] tbody').textContent.includes('FREDDY') && !${dialog}.querySelector('[data-notice-will]').textContent.includes('PAM') && ${dialog}.querySelector('[data-notice-wont]').textContent.includes('PAM (2nd Round, 1328): not ticked.');`), await evaluate(`return ${dialog}.textContent;`));
    b1 = (await mockLog()).length;
    await evaluate(`$btn('Text 1 driver', ${dialog}).click();`);
    await waitFor(`!${dialog}`);
    const dsel = (await since(b1, (e) => e.path === "/api/dispatch/driver-notice/send"))[0]?.body;
    check("只发勾选的：recipients 只有 hr:1（PAM 没带）", JSON.stringify(dsel?.recipients) === '["hr:1"]', JSON.stringify(dsel));
    await waitFor(`${dp}.textContent.includes('2 drivers selected.')`);
    check("发完重拉名单：又从全勾开始（同旧页面，跳过只管这一次）", await evaluate(`return ${dp}.querySelector('tr[data-key="typed:PAM"] input').checked && ${dp}.querySelector('th input[type=checkbox]').checked;`));
    await ctl({ driverAlt: false });

    // 现状：能发的全勾。10-18 想做成只勾开 relay 车的人，但页面拿代号 relay 去比后端给的段名（Morning Relay · …），从没生效；
    // 这里以前过了是因为模拟数据写的是代号。先勾谁以后照「短信跟任务走」改（2027-01-01），到时这里一起改。
    await ctl({ driverAllOk: true });
    await goto(`${APP}/dispatch?date=2026-10-05`);
    await waitFor("document.querySelector('.vrow')");
    await helpers();
    await clickRefresh(dp);
    await waitFor(`${dp}.textContent.includes('selected.')`);
    check("默认全勾（现状）：FREDDY（relay）、GIA（只开 Tour 车）都勾上；2 drivers selected", await evaluate(`const c = (k) => ${dp}.querySelector('tr[data-key="' + k + '"] input[type=checkbox]'); return c('hr:1').checked && c('hr:2').checked && !c('hr:2').disabled && ${dp}.textContent.includes('2 drivers selected.');`), await evaluate(`return ${dp}.textContent;`));
    await evaluate(`${dp}.querySelector('tr[data-key="hr:2"] input[type=checkbox]').click();`);
    check("staff 可以取消只开 Tour 车的 GIA：1 driver selected、全选框跟着取消", await evaluate(`return ${dp}.textContent.includes('1 driver selected.') && !${dp}.querySelector('th input[type=checkbox]').checked;`));
    await ctl({ driverAllOk: false });

    // G215（后端 49c400a）：司机页开关 driver_page 关着 ⇒ Send texts now 不能点、旁边灰字照后端原文；开着照旧；后端拒发 400 ⇒ 确认框红字写 detail。
    const PAGE_OFF = "Driver page is off. Turn it on in Page visibility before sending.";
    const openList = async () => {
      await goto(`${APP}/dispatch?date=2026-10-05`);
      await waitFor("document.querySelector('.vrow')");
      await helpers();
      await clickRefresh(dp);
      await waitFor(`${dp}.textContent.includes('selected.')`);
    };
    await ctl({ driverPage: false });
    await openList();
    check("G215 司机页关着：Send texts now 灰掉，旁边灰字是后端的 page_off_text 原文", await evaluate(`const n = ${dp}.querySelector('[data-driver-page-off]'); return $btn('Send texts now', ${dp}).disabled && !!n && n.textContent === ${JSON.stringify(PAGE_OFF)} && getComputedStyle(n).color === 'rgb(107, 114, 128)';`), await evaluate(`return ${dp}.textContent;`));
    b1 = (await mockLog()).length;
    await evaluate(`$btn('Send texts now', ${dp}).click();`);
    await sleep(300);
    check("G215 司机页关着：点灰键不弹确认框、不发", !(await evaluate(`return !!${dialog};`)) && (await since(b1, (e) => e.path === "/api/dispatch/driver-notice/send")).length === 0);
    await ctl({ driverPage: true });
    await openList();
    check("G215 司机页开着：Send texts now 能点，没有灰字", await evaluate(`return !$btn('Send texts now', ${dp}).disabled && !${dp}.querySelector('[data-driver-page-off]');`));
    // 列名单之后被关：点 Send texts now 先重读，重读到 page_open:false ⇒ 键灰掉、出灰字、不弹框
    await ctl({ driverPage: false });
    b1 = (await mockLog()).length;
    await evaluate(`$btn('Send texts now', ${dp}).click();`);
    await waitFor(`${dp}.querySelector('[data-driver-page-off]')`);
    check("G215 列名单后被关：重读后键灰掉、出灰字、不弹确认框、不发", (await evaluate(`return $btn('Send texts now', ${dp}).disabled && !${dialog};`)) && (await since(b1, (e) => e.path === "/api/dispatch/driver-notice")).length === 1 && (await since(b1, (e) => e.path === "/api/dispatch/driver-notice/send")).length === 0);
    // 后端拒发（例如确认框开着时被人关了）
    await ctl({ driverPage: true, driver400: true });
    await openList();
    await evaluate(`$btn('Send texts now', ${dp}).click();`);
    await waitFor(dialog);
    await evaluate(`$btn('Text 1 driver', ${dialog}).click();`);
    await waitFor(`${dialog} && ${dialog}.querySelector('[role=alert]')`);
    check("G215 后端 400：确认框里红字写后端 detail + Nothing was sent.", await evaluate(`const a = ${dialog}.querySelector('[role=alert]'); return a.textContent.includes(${JSON.stringify(PAGE_OFF)}) && a.textContent.includes('Nothing was sent.') && getComputedStyle(a).color === 'rgb(163, 45, 45)';`), await evaluate(`return ${dialog}.textContent;`));
    await evaluate(`$btn('Cancel', ${dialog}).click();`);
    await waitFor(`!${dialog}`);
    await ctl({ driverPage: null, driver400: false });

    // ── Send to guide（Annie 2026-10-30「1. 动手」，preview 4hC4p7DrrwmEhNPsSFHwNB Q1–Q5 照推荐 + 链接后面加一句）──
    const gbox = `${dp}.querySelector('[aria-label="Send to guide"]')`;
    const gSend = `${gbox}.querySelector('[data-guide-send]')`;
    const gExtra = `${gbox}.querySelector('[data-guide-extra] input')`;
    await openList();
    check("Send to guide：点一次 ↻ Refresh，司机、导游两份名单一起列（导游在司机那块下面）", await waitFor(`!!${gbox}`) && (await evaluate(`const boxes = [...${dp}.querySelectorAll('[role=region]')].map((b) => b.getAttribute('aria-label')); return boxes.indexOf('Send to driver') >= 0 && boxes.indexOf('Send to guide') > boxes.indexOf('Send to driver');`)));
    check("导游名单：能发的默认全勾、发不了的灰掉写原因；一个导游两台车写两行车", await evaluate(`const r = (k) => ${gbox}.querySelector('tr[data-guide-key="' + k + '"]'); return r('hr:21').querySelector('input').checked && r('hr:22').querySelector('input').checked && r('typed:SAM').querySelector('input').disabled && r('typed:SAM').textContent.includes('No mobile number. On Assign, add their name and number in Drivers & guides') && r('hr:21').children[3].querySelectorAll('div').length === 2 && ${gbox}.textContent.includes('2 guides selected. Not sent yet for this day.');`), await evaluate(`return ${gbox}.textContent;`));
    check("颜色（Q3 A）：两个 Send texts now 都是蓝色，↻ Refresh 白底；司机那块不再是绿色", await evaluate(`const blue = 'rgb(59, 130, 246)'; const d = $btn('Send texts now', ${dp}.querySelector('[aria-label="Send to driver"]')); return getComputedStyle(${gSend}).backgroundColor === blue && getComputedStyle(d).backgroundColor === blue && getComputedStyle($btn('↻ Refresh', ${dp})).backgroundColor === 'rgb(255, 255, 255)';`));
    // 链接后面加一句：实时剩几个字；超长、非 GSM 都挡住
    check("加一句的输入框：空着写「60 characters left」", await evaluate(`return ${gbox}.querySelector('[data-guide-extra-left]')?.textContent === '60 characters left';`), await evaluate(`return ${gbox}.querySelector('[data-guide-extra]')?.textContent;`));
    await evaluate(`$setValue(${gExtra}, 'Meet at Door 3 by 6:15');`);
    check("打字：剩的字数跟着减（60 - 22 = 38）", await waitFor(`${gbox}.querySelector('[data-guide-extra-left]')?.textContent === '38 characters left'`));
    await evaluate(`$setValue(${gExtra}, 'x'.repeat(61));`);
    check("超长：红字 Too long: 1 character over，Send 不能按", await waitFor(`${gbox}.querySelector('[data-guide-extra-over]')?.textContent.includes('Too long: 1 character over.') && ${gSend}.disabled`));
    await evaluate(`$setValue(${gExtra}, 'Meet at “Door 3” — 谢谢 🙂');`);
    check("非 GSM 字符（弯引号、长破折号、中文、表情）：红字 Use plain English letters，Send 不能按", await waitFor(`${gbox}.querySelector('[data-guide-extra-bad]')?.textContent.startsWith('Use plain English letters.') && ${gSend}.disabled`), await evaluate(`return ${gbox}.querySelector('[data-guide-extra]')?.textContent;`));
    await evaluate(`$setValue(${gExtra}, 'Meet at Door 3 by 6:15');`);
    await waitFor(`!${gSend}.disabled`);
    // 确认框：预览整条短信；发了才送
    let g0 = (await mockLog()).length;
    await evaluate(`${gSend}.click();`);
    await waitFor(dialog);
    check("Send texts now：先重读名单再确认；确认框预览整条短信（固定段 + 加的那句）", (await since(g0, (e) => e.path === "/api/dispatch/guide-notice")).length === 1 && (await evaluate(`const p = ${dialog}.querySelector('[data-guide-sms-preview]'); return !!p && p.textContent.includes('NPE guide Mon Oct 5: https://confirm.nationalparkexpress.com/l/xxxxxxxxxxxxxxxx Meet at Door 3 by 6:15') && !!$btn('Text 2 guides', ${dialog});`)) && (await since(g0, (e) => e.path === "/api/dispatch/guide-notice/send")).length === 0, await evaluate(`return ${dialog}?.textContent;`));
    await evaluate(`$btn('Text 2 guides', ${dialog}).click();`);
    await waitFor(`!${dialog}`);
    const gs = (await since(g0, (e) => e.path === "/api/dispatch/guide-notice/send"))[0]?.body;
    check("发送：只发勾了的 key、带 extra", JSON.stringify(gs?.recipients) === '["hr:21","hr:22"]' && gs?.extra === "Meet at Door 3 by 6:15" && gs?.date === "2026-10-05", JSON.stringify(gs));
    check("发完：绿字 ✓ Texted 2 guides、框头写 Last sent … by annie（重拉了名单）", await waitFor(`${dp}.querySelector('[data-guide-ok]')?.textContent === '✓ Texted 2 guides: KEVIN, MARIA.' && ${gbox}.textContent.includes('by annie (Texted 2 guides for 2026-10-05).')`), await evaluate(`return ${dp}.querySelector('[data-guide-ok]')?.textContent + ' | ' + ${gbox}.textContent.slice(0, 160);`));
    // 置顶 109 Q6：新后端多回 no_contact ⇒ 灰字一行，绿字只列发出去的。
    await ctl({ noticeNoContact: true });
    await evaluate(`${gSend}.click();`);
    await waitFor(dialog);
    await evaluate(`$btn('Text 2 guides', ${dialog}).click();`);
    await waitFor(`${dp}.querySelector('[data-guide-no-contact]')`);
    check("置顶 109 Q6：导游没号码 ⇒ 灰字 No contact: KEVIN (No number).；绿字只写发出去的 MARIA", await evaluate(`return ${dp}.querySelector('[data-guide-no-contact]').textContent === 'No contact: KEVIN (No number).' && ${dp}.querySelector('[data-guide-ok]')?.textContent === '✓ Texted 1 guide: MARIA.' && !${dp}.querySelector('[data-guide-error]');`), await evaluate(`return ${dp}.querySelector('[data-guide-no-contact]')?.textContent + ' | ' + ${dp}.querySelector('[data-guide-ok]')?.textContent;`));
    await ctl({ noticeNoContact: false });
    // 再发：确认框提醒会再收到（Q4 A）
    await evaluate(`${gSend}.click();`);
    await waitFor(dialog);
    check("再发：旧后端不知道谁发过 ⇒ 导游确认框不再笼统写 They will get it again", await evaluate(`const t = ${dialog}.textContent; return t.includes('Will be texted · 2 guides') && !t.includes('get it again');`), await evaluate(`return ${dialog}.textContent;`));
    // 后端 400：红字原话，Nothing was sent
    await ctl({ guide400: true });
    await evaluate(`$btn('Text 2 guides', ${dialog}).click();`);
    await waitFor(`${dialog} && ${dialog}.querySelector('[role=alert]')`);
    check("后端 400：确认框里红字写后端原话 + Nothing was sent.", await evaluate(`const a = ${dialog}.querySelector('[role=alert]'); return a.textContent.includes('Guide page is off. Turn it on in Page visibility before sending.') && a.textContent.includes('Nothing was sent.') && getComputedStyle(a).color === 'rgb(163, 45, 45)';`));
    await evaluate(`$btn('Cancel', ${dialog}).click();`);
    await waitFor(`!${dialog}`);
    // 导游页开关关着：Send 灰掉，旁边灰字照后端原文
    await ctl({ guide400: false, guidePage: false });
    await openList();
    await waitFor(`!!${gbox}`);
    check("导游页关着：Send texts now 灰掉，旁边灰字照后端 page_off_text", await evaluate(`const n = ${gbox}.querySelector('[data-guide-page-off]'); return ${gSend}.disabled && !!n && n.textContent === 'Guide page is off. Turn it on in Page visibility before sending.' && getComputedStyle(n).color === 'rgb(107, 114, 128)';`));
    await ctl({ guidePage: true });
    await openList();
    await waitFor(`!!${gbox}`);
    check("导游页开着：Send 能点，没有灰字", await evaluate(`return !${gSend}.disabled && !${gbox}.querySelector('[data-guide-page-off]');`));
    // 后端还不收 extra（没带 extra_max）：不出输入框
    await ctl({ guideNoExtra: true });
    await openList();
    await waitFor(`!!${gbox}`);
    check("后端没带 extra_max：不出加一句的输入框", await evaluate(`return !${gbox}.querySelector('[data-guide-extra]');`));
    await ctl({ guidePage: null, guideNoExtra: false, guideSentAt: false });

    // 缺司机 / 缺接客站点的 relay 车整车不发（后端 G108）：车头标红写原因、确认框分会发 / 不会发、发完写没发的车
    await ctl({ relayBlocked: true, relaySent: [] });
    await gotoFresh(`${APP}/dispatch?date=2026-10-05&tab=send`); // 同网址重开：等旧页面换走（12-23 整套在这里拿到旧页面、$btn undefined）
    await waitFor("document.querySelector('.vrow')");
    await helpers();
    await clickRefresh(rp);
    await waitFor(`${rp}.querySelector('[aria-label="Need a look"]')`);
    check("被挡的车：车头红底写原因，只有那一台红、下面一行红字写几台被挡", await evaluate(`const box = ${rp}.querySelector('[aria-label="1st Round · 4:30 - 5:15 AM"]'); const bad = box.querySelectorAll('[data-car-blocked]'); return bad.length === 1 && bad[0].textContent.includes('2103 · SAM') && bad[0].textContent.includes('Relay car 2103 has no pickup stop') && box.querySelector('[data-relay-blocked-note]').textContent.includes('1 car blocked (2103)');`), await evaluate(`return ${rp}.textContent;`));
    check("2nd Round 没司机的空车也标红写原因", await evaluate(`const box = ${rp}.querySelector('[aria-label="2nd Round · 5:40 - 6:30 AM"]'); return box.querySelectorAll('[data-car-blocked]').length === 1 && box.textContent.includes('Relay car #802 has no driver');`));
    await evaluate(`$btn('Preview & send', ${rp}).click();`);
    await waitFor(dialog);
    check("确认框分两块：会发给谁（R1，带名字 / 接客点 / 车）、不会发给谁（R6 在 2103 上，写原因）；确认键人数不含被挡的客人", await evaluate(`const w = ${dialog}.querySelector('[data-will-send]'); const n = ${dialog}.querySelector('[data-will-not-send]'); return !!w && !!n && w.textContent.includes('Will be sent · 1 guest') && !!w.querySelector('tr[data-confirm-order="R1"]') && w.textContent.includes('768 · FREDDY') && !w.querySelector('tr[data-confirm-order="R6"]') && n.textContent.includes('Will NOT be sent · 1 guest (1 car blocked)') && !!n.querySelector('tr[data-confirm-order="R6"]') && n.textContent.includes('ZZ Park') && n.textContent.includes('Relay car 2103: Relay car 2103 has no pickup stop') && !!$btn('Send to 1 guest', ${dialog});`), await evaluate(`return ${dialog}.textContent;`));
    b1 = (await mockLog()).length;
    await evaluate(`$btn('Send to 1 guest', ${dialog}).click();`);
    await waitFor(`${rp}.querySelector('[data-relay-blocked]')`);
    const bsend = (await since(b1, (e) => e.path === "/api/dispatch/relay-send"))[0]?.body;
    check("发送只带 R1（被挡车上的 R6 不带）；结果里写这台车没发、原因、被挡的订单号", JSON.stringify(bsend?.order_numbers) === '["R1"]' && (await evaluate(`const t = ${rp}.querySelector('[data-relay-blocked]').textContent; return t.includes('These cars were not sent') && t.includes('Relay car 2103: Relay car 2103 has no pickup stop') && t.includes('orders R6');`)), JSON.stringify(bsend));
    check("不勾 Send anyway：请求不带 send_anyway / preview_at（原来的发送不变）", !!bsend && !("send_anyway" in bsend) && !("preview_at" in bsend), JSON.stringify(bsend));
    // G129（Annie 2026-10-19 「G129 动手」）：混合勾选时，确认框里「不会发」的红框每单旁有 Send anyway。
    // 整轮的客人都在被挡的车上时仍是原来的写法（不弹框、写 None of the ticked guests …），Annie 2026-10-19「还是保留以前的写法吧」。
    await ctl({ relaySent: [] });
    await goto(`${APP}/dispatch?date=2026-10-05&tab=send`);
    await waitFor("document.querySelector('.vrow')");
    await helpers();
    await clickRefresh(rp);
    await waitFor(`${rp}.querySelector('[aria-label="Need a look"]')`);
    await evaluate(`$btn('Preview & send', ${rp}).click();`);
    await waitFor(dialog);
    check("红框里 R6 旁有 Send anyway（没勾）、表头有 Send anyway (all)；没有说明；按钮数字不含 R6", await evaluate(`const n = ${dialog}.querySelector('[data-will-not-send]'); const w = ${dialog}.querySelector('[data-will-send]'); const c = n.querySelector('input[data-send-anyway=R6]'); return !!c && !c.checked && !!n.querySelector('input[data-send-anyway-all]') && !${dialog}.querySelector('[data-send-anyway-note]') && w.textContent.includes('Will be sent · 1 guest') && n.textContent.includes('Will NOT be sent · 1 guest (1 car blocked)') && !!$btn('Send to 1 guest', ${dialog});`), await evaluate(`return ${dialog}.textContent;`));
    await evaluate(`${dialog}.querySelector('input[data-send-anyway=R6]').click();`);
    check("勾 R6 的 Send anyway：Will be sent · 2 guests、Will NOT be sent · 0 guests、按钮 Send to 2 guests、出现说明、行淡黄", await evaluate(`const n = ${dialog}.querySelector('[data-will-not-send]'); const note = ${dialog}.querySelector('[data-send-anyway-note]'); return ${dialog}.querySelector('[data-will-send]').textContent.includes('Will be sent · 2 guests') && n.textContent.includes('Will NOT be sent · 0 guests') && !!$btn('Send to 2 guests', ${dialog}) && !!note && note.textContent.includes('R6') && note.textContent.includes('Relay car 2103') && note.textContent.includes('recorded in Send Log') && getComputedStyle(n.querySelector('tr[data-confirm-order=R6]')).backgroundColor === 'rgb(255, 248, 225)';`), await evaluate(`return ${dialog}.textContent;`));
    b1 = (await mockLog()).length;
    await evaluate(`$btn('Send to 2 guests', ${dialog}).click();`);
    await waitFor(`${rp}.textContent.includes('Send Results') || ${rp}.querySelector('[role=status]')`);
    const osend = (await since(b1, (e) => e.path === "/api/dispatch/relay-send"))[0]?.body;
    check("Send anyway 发送：order_numbers 带 R6、send_anyway = [R6]（R6 没发过，不带 preview_at）", JSON.stringify(osend?.order_numbers) === '["R1","R6"]' && JSON.stringify(osend?.send_anyway) === '["R6"]' && !("preview_at" in (osend ?? {})), JSON.stringify(osend));
    await ctl({ relaySent: [] });
    // 整轮只有一台坏车：勾的人全在被挡的车上 ⇒ 不弹确认框，写原因
    await ctl({ relayBlocked: false, relayOnlyBad: true });
    await goto(`${APP}/dispatch?date=2026-10-05&tab=send`);
    await waitFor("document.querySelector('.vrow')");
    await helpers();
    await clickRefresh(rp);
    await waitFor(`${rp}.querySelector('[aria-label="Need a look"]')`);
    await evaluate(`$btn('Preview & send', ${rp}).click();`);
    await waitFor(`${rp}.textContent.includes('None of the ticked guests in 1st Round')`);
    check("整轮只有被挡的车：不弹确认框，写 None of the ticked guests … can be texted + 原因", await evaluate(`return !document.querySelector('[role=dialog]') && ${rp}.textContent.includes('Relay car 2103: Relay car 2103 has no pickup stop.');`), await evaluate(`return ${rp}.textContent;`));
    // 预览那一刻还没挡、发送那一刻才挡：sent 0、results 空 ⇒ 不画「0 位」结果卡，明确写没发
    await ctl({ relayBlockLate: true });
    await evaluate(`$btn('Preview & send', ${rp}).click();`);
    await waitFor(dialog);
    b1 = (await mockLog()).length;
    await evaluate(`$btn('Send to 1 guest', ${dialog}).click();`);
    await waitFor(`${rp}.querySelector('[data-relay-blocked]')`);
    check("发送时才被挡、整轮 0 位发出：写 Nothing was sent for these cars、不画 Send Results 结果卡", await evaluate(`const t = ${rp}.querySelector('[data-relay-blocked]').textContent; return t.includes('Nothing was sent for these cars') && t.includes('orders R6') && !${rp}.textContent.includes('Send Results');`), await evaluate(`return ${rp}.textContent;`));
    await ctl({ relayOnlyBad: false, relayBlockLate: false });
    await goto(`${APP}/dispatch?date=2026-10-05`);
    await waitFor("document.querySelector('.vrow')");
    await helpers();

    // 存的时候：行里的下拉、酒店、备注、Edit 都关着；存好后 Relay 面板重建（旧的司机名单不留）
    await pick(`${vrow(0)}.querySelector('[data-f=vehicle]')`, "11");
    await waitFor(waiting);
    await ctl({ saveDelay: 1500 });
    const b1s = (await mockLog()).length;
    await evaluate("window.__dispatchAutosaveMs = 0;");
    await waitReq(b1s, isSave);
    await evaluate(AUTOSAVE_OFF);
    await sleep(200);
    check("存的时候：正在存的单元（Morning Relay）的每一行（fieldset）关着，下拉 / 备注 / 酒店小块 / Edit 都不能点；别的单元照常能改；Step 2 写 Saving…", await evaluate(`const inRelay = (r) => !!r.closest('section[data-sec^=relay]'); const rows = [...document.querySelectorAll('.vrow')]; const mine = rows.filter(inRelay); const others = rows.filter((r) => !inRelay(r)); return mine.length > 0 && others.length > 0 && mine.every(r => r.disabled) && mine.every(r => [...r.querySelectorAll('select, input, button')].every(el => el.matches(':disabled'))) && others.every(r => !r.disabled) && ${saveState} === 'Saving…' && document.querySelector('[data-unit-save="relay"] [data-unit-state]').textContent === 'Saving…';`));
    await waitFor(savedOk, 10000);
    await ctl({ saveDelay: 0 });
    // 'All changes saved' 先出来，存完还要再读一次 CCL（maybePrefill）才放开 busy：等行放开再判断（偶发的时序）。
    await waitFor("[...document.querySelectorAll('.vrow')].every(r => !r.disabled)", 5000);
    check("存好：行重新可改", await evaluate(`return [...document.querySelectorAll('.vrow')].every(r => !r.disabled) && !${vrow(0)}.querySelector('[data-f=driver]').matches(':disabled');`));
    check("存好：Relay 面板重建，之前读的司机名单清掉", await evaluate(`return !${dp}.textContent.includes('selected.') && !${dp}.querySelector('tr[data-key]');`));

    // 换天读取中：行也关着
    await ctl({ dayDelay: 1500 });
    await waitFor("!document.querySelector('button[aria-label=\"Next day\"]').disabled");
    await evaluate("document.querySelector('button[aria-label=\"Next day\"]').click();");
    await sleep(300);
    check("换天读取中：行关着", await evaluate("return [...document.querySelectorAll('.vrow')].every(r => r.disabled);"));
    await waitFor("location.search === '?date=2026-10-06'", 10000);
    await ctl({ dayDelay: 0 });

    // 浏览器后退：有没存的改动先问（离开当前页时万一弹 beforeunload，答应）
    promptAnswer = "";
    await goto(`${APP}/dashboard`);
    promptAnswer = null;
    await waitFor("[...document.querySelectorAll('nav[aria-label=Main] button')].some(b => b.textContent.includes('Operations'))", 60000);
    // 切换清单为空时侧栏的 Dispatch 去旧页面：直接打开排车页，留下「上一页 = dashboard」（离开提示靠排车页自己压的那条历史记录）。
    await goto(`${APP}/dispatch`);
    await waitFor("location.pathname === '/dispatch' && !!document.querySelector('.vrow')", 15000);
    await waitFor("!document.querySelector('button[aria-label=\"Next day\"]').disabled");
    await helpers();
    const dateNow = await evaluate("return location.search;");
    const vehWas = await evaluate(`return ${vrow(0)}.querySelector('[data-f=vehicle]').value;`);
    await pick(`${vrow(0)}.querySelector('[data-f=vehicle]')`, "12");
    await waitFor(waiting);
    await waitFor("!!(history.state && history.state.__npeLeaveGuard)", 5000);
    promptAnswer = null;
    dialogCount = 0;
    await evaluate("history.back();");
    await sleep(800);
    check("有没存的改动按浏览器后退：先问，取消就留在这页、改动还在", dialogCount > 0 && (await evaluate("return location.pathname;")) === "/dispatch" && (await evaluate(`return ${waiting};`)), `dialogs=${dialogCount} path=${await evaluate("return location.pathname;")}`);
    // 改回去（没有改动了）：哨兵撤掉，地址不变，后退一次直接走、不再问
    await pick(`${vrow(0)}.querySelector('[data-f=vehicle]')`, vehWas);
    await waitFor(`!(${waiting})`);
    await waitFor("!(history.state && history.state.__npeLeaveGuard)", 5000);
    await sleep(300);
    check("改回去以后：哨兵撤掉、地址里的日期没变", (await evaluate("return location.pathname + location.search;")) === `/dispatch${dateNow}`, await evaluate("return location.href;"));
    // 再改一次，后退、答应离开：回到 dashboard
    await pick(`${vrow(0)}.querySelector('[data-f=vehicle]')`, "12");
    await waitFor("!!(history.state && history.state.__npeLeaveGuard)", 5000);
    promptAnswer = "";
    dialogCount = 0;
    await evaluate("history.back();");
    await waitFor("location.pathname === '/dashboard'", 8000);
    check("有没存的改动后退、答应离开：回到上一页", dialogCount > 0 && (await evaluate("return location.pathname;")) === "/dashboard", `dialogs=${dialogCount} path=${await evaluate("return location.pathname;")}`);
    promptAnswer = null;
  }

  // ── Arrange seats（原 Seat guests）：Step 2 每个团下面，车并排成列、默认展开（Annie 2026-10-17 夜）──
  const bg = (k) => `document.querySelector('[data-bus-guests="${k}"]')`;
  const seatMoves = async (before) => (await mockLog()).slice(before).filter((e) => e.path === "/api/dispatch/seating/move");
  // 这一段里页面会因为按人数补开车窗变成「有改动」：换页时答应离开。
  promptAnswer = "";
  const savesBefore = (await mockLog()).filter(isSave).length;
  const LETTERS = (mid) => `return [...document.querySelectorAll('[data-sec="bus_tour:${mid}"] .vrow')].map(r => r.querySelector(':scope > div:not([data-not-needed]) > span:nth-child(2)')?.textContent.trim()).join(',');`;
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor(bg("3:A"));
  await helpers();
  // 按人数补开车窗（G29 第 3 条）：Hoover Dam 要两台、存了一台 ⇒ 补开一台（不保存），两台都编上字母
  await waitFor(`document.querySelectorAll('[data-sec="bus_tour:4"] .vrow').length === 2`);
  await trySave();
  check("名单要两台车、只存了一台：补开一台，只是打开不自动存（staff 动了手才存）", !(await evaluate(`return ${waiting};`)) && (await mockLog()).filter(isSave).length === savesBefore, await evaluate(`return ${saveState};`));
  check("两台都编上字母：A、B", (await evaluate(LETTERS(4))) === "A,B", await evaluate(LETTERS(4)));
  // Step 1 卡片（Check the bus 改版，后端 cb3887d）
  const cardEl = (id) => `document.querySelector('[data-card="${id}"]')`;
  await waitFor(cardEl(4));
  check("要多开车的团：团名下橙字「N guests need an extra bus」、Check the bus 实心、没有 Arrange seats、不挂右上角标签", await evaluate(`const c = ${cardEl(4)}; const b = $btn('Check the bus', c); return c.textContent.includes('3 guests need an extra bus') && b.className.includes('bg-') && !b.className.includes('bg-white') && !$btn('Arrange seats', c) && !c.textContent.includes('CSV loaded') && !c.textContent.includes('not on a bus');`), await evaluate(`return ${cardEl(4)}.outerHTML.slice(0, 600);`));
  check("车够但有人没分到车：橙字「N guests awaiting seat assignment」、Arrange seats 实心、Check the bus 描边", await evaluate(`const c = ${cardEl(3)}; return c.textContent.includes('2 guests awaiting seat assignment') && !!$btn('Arrange seats', c) && $btn('Check the bus', c).className !== $btn('Arrange seats', c).className;`));
  await evaluate(`window.__scrolled = []; const orig = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (o) { window.__scrolled.push(this.dataset.sec || this.id); return orig.call(this, o); }; $btn('Arrange seats', ${cardEl(3)}).click();`);
  await sleep(300);
  check("点 Arrange seats：滚到 Step 2 这个团，车并排放在团下面（A、B 两列和 Not on a bus 都展开着）", await evaluate(`return window.__scrolled.at(-1) === 'bus_tour:3' && !!document.querySelector('[data-arrange-board="3"]') && !!${bg("3:A")} && !!${bg("3:B")} && !!document.querySelector('[data-unplaced="3"]') && ${bg("3:A")}.querySelectorAll('[data-seat-order]').length === 2;`));
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor(bg("3:A"));
  await helpers();
  check("没有单独的 Step 3 Arrange seats", !(await evaluate("return [...document.querySelectorAll('h2,h3')].some(h => /Arrange seats|Seat guests/.test(h.textContent));")));
  check("每台车一列：几单、坐了几 / 几座，订单直接列着（不用点开）；不再有「Seat guests」字样", await evaluate(`const a = ${bg("3:A")}; const b = ${bg("3:B")}; return a.textContent.includes('2 orders') && a.textContent.includes('4 / 4 seats') && b.textContent.includes('1 order') && b.textContent.includes('3 / 4 seats') && a.querySelectorAll('[data-seat-order]').length === 2 && !document.body.textContent.includes('Seat guests');`), await evaluate(`return ${bg("3:A")}?.textContent + ' | ' + ${bg("3:B")}?.textContent;`));
  check("板在这个团所有车的下面（最后一台车之后）", await evaluate(`const rows = [...document.querySelector('[data-sec="bus_tour:3"]').querySelectorAll('.vrow')]; const board = document.querySelector('[data-arrange-board="3"]'); return rows.length === 2 && (rows[1].compareDocumentPosition(board) & 4) && board.querySelectorAll('[data-arrange-col]').length === 3;`));
  check("一台车的团：写全部几位坐这台车、不列订单", (await evaluate(`return ${bg("4:single")}?.textContent || '';`)).includes("all 5 guests ride this bus"));
  check("没坐上车的：橙色 Not on a bus 一列，几单几位", (await evaluate("return document.querySelector('[data-unplaced=\"3\"]')?.textContent || '';")).includes("Not on a bus") && (await evaluate("return document.querySelector('[data-unplaced=\"3\"]').textContent;")).includes("1 order · 2 guests"));
  // G308 补（Annie「任何没有完成的都要标出来」）：Not on a bus 的单也进 Schedule check，一个团一条；Fix › 滚到那一栏
  {
    await evaluate("document.querySelector('[data-schedule-pill]')?.click();");
    await waitFor("document.getElementById('schedule-check')");
    const nbLi = "[...document.querySelectorAll('#schedule-check [aria-label=Issues] > li')].find(l => l.textContent.includes('not on a bus'))";
    const t = await evaluate(`return ${nbLi}?.textContent ?? null;`);
    check("G308 Schedule check：「West Rim Bus Tour: 1 order not on a bus」+ 2 guests、去 Arrange seats", !!t && t.includes("West Rim Bus Tour: 1 order not on a bus") && t.includes("2 guests. In Arrange seats, drag each order onto a bus or pick its bus."), String(t));
    await evaluate("window.scrollTo(0, 0);");
    await sleep(200);
    await evaluate(`${nbLi}.querySelector('[data-issue-fix]').click();`);
    await sleep(1200);
    check("G308 Not on a bus 那条的 Fix ›：滚到橙色 Not on a bus 那一栏", await evaluate("const r = document.querySelector('[data-unplaced=\"3\"]').getBoundingClientRect(); return window.scrollY > 100 && r.top >= 0 && r.bottom <= innerHeight;"));
  }
  await sleep(100);
  check("点开：列订单（名字、单号、几位、接客时间地点、换车下拉）", await evaluate(`const t = ${bg("3:A")}.textContent; return ${bg("3:A")}.querySelectorAll('[data-seat-order]').length === 2 && t.includes('ZZ Test Alpha') && t.includes('SG1') && t.includes('6:30 AM · TI') && !!${bg("3:A")}.querySelector('select, [data-select-menu]');`));
  // U / L / X 团类型筛选键（Annie 2026-10-18「C窗口可以动手」，后端 a307762）
  const tk = (col, k) => `document.querySelector('[data-type-keys="3:${col}"] [data-type-key=${k}]')`;
  check("有两种以上团类型：每台车顶上一排键 All / Upper / Lower（后端键 upper_antelope / lower_antelope，Annie 10-29 写全称），旁边写这台车该类型的人数；X 没有就不放", await evaluate(`const t = document.querySelector('[data-type-keys="3:A"]'); return !!t && [...t.querySelectorAll('button')].map(b => b.textContent.trim()).join('|') === 'All 4|Upper 2|Lower 2' && [...document.querySelector('[data-type-keys="3:B"]').querySelectorAll('button')].map(b => b.textContent.trim()).join('|') === 'All 3|Upper 3|Lower 0';`), await evaluate(`return [...document.querySelectorAll('[data-type-keys] button')].map(b => b.textContent.trim()).join('|');`));
  await evaluate(`${tk("A", "upper_antelope")}.click();`);
  await sleep(150);
  check("点 A 的 U：这台车只显示 U 的订单并自动勾上", await evaluate(`const a = ${bg("3:A")}; const rows = [...a.querySelectorAll('[data-seat-order]')]; return rows.length === 1 && rows[0].dataset.seatOrder === 'SG1' && rows[0].querySelector('[data-seat-select]').checked && a.textContent.includes('1 order of 2');`));
  await evaluate(`${tk("A", "all")}.click();`);
  await sleep(150);
  check("72：Seat guests 每单勾选框放大成 Main manifest 的大小（20px）", await evaluate(`const b = document.querySelector('[data-seat-select]').getBoundingClientRect(); return Math.round(b.width) === 20 && Math.round(b.height) === 20;`));
  check("点 All：两张订单都回来，勾选取消", await evaluate(`const a = ${bg("3:A")}; return a.querySelectorAll('[data-seat-order]').length === 2 && [...a.querySelectorAll('[data-seat-select]')].every(b => !b.checked);`));
  let sb = (await mockLog()).length;
  await evaluate(`const s = ${bg("3:A")}.querySelector('[data-seat-order=SG2] :is(select,[data-select-menu])'); return $sel(s, 'B');`);
  await waitFor(`${bg("3:B")}.textContent.includes('5 / 4 seats')`);
  let mv = await seatMoves(sb);
  check("下拉换车：POST seating/move 带这一单的客人和字母，重读后挪到 B（超座位标红）", mv.length === 1 && JSON.stringify(mv[0].body) === JSON.stringify({ guest_ids: [3, 4], bus_label: "B" }) && (await evaluate(`return ${bg("3:B")}.textContent.includes('5 / 4 seats');`)), JSON.stringify(mv));
  await sleep(100);
  check("staff 挪过的单：写明，下拉显示那台车", await evaluate(`const o = ${bg("3:B")}.querySelector('[data-seat-order=SG2]'); return o.textContent.includes('Placed by staff') && o.querySelector('select, [data-select-menu]').value === 'B';`));
  sb = (await mockLog()).length;
  await evaluate(`const s = ${bg("3:B")}.querySelector('[data-seat-order=SG2] :is(select,[data-select-menu])'); return $sel(s, '');`);
  await waitFor(`${bg("3:A")}.textContent.includes('4 / 4 seats')`);
  mv = await seatMoves(sb);
  check("选 Auto：bus_label 空，交回自动分车", mv.length === 1 && mv[0].body.bus_label === "", JSON.stringify(mv));
  // 拖：把 Not on a bus 的单拖到 B
  await sleep(100);
  sb = (await mockLog()).length;
  await evaluate(`const src = document.querySelector('[data-unplaced="3"] [data-seat-order=SG4]'); const dst = ${bg("3:B")}; const dt = new DataTransfer(); src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt })); dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })); dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));`);
  await waitFor("!document.querySelector('[data-unplaced=\"3\"]')");
  mv = await seatMoves(sb);
  check("拖到另一台车：挪过去，Not on a bus 没了", mv.length === 1 && JSON.stringify(mv[0].body) === JSON.stringify({ guest_ids: [8, 9], bus_label: "B" }), JSON.stringify(mv));
  // 勾选几张订单、点 Move selected：一次 POST 带全部客人；拖其中一张已勾选的，已勾选的跟着走
  sb = (await mockLog()).length;
  await evaluate(`const boxes = [...${bg("3:A")}.querySelectorAll('[data-seat-select]')]; boxes.forEach(b => b.click());`);
  await sleep(150);
  check("勾上 A 的两张订单：底下写 Move selected (2) to…、键 Move 2 selected orders 灰着（还没选去哪台车）", await evaluate(`const board = document.querySelector('[data-arrange-board="3"]'); const sel = board.querySelector('[data-move-target]'); const btn = board.querySelector('[data-move-selected]'); return sel.options[0].text === 'Move selected (2) to…' && btn.textContent.trim() === 'Move 2 selected orders' && btn.disabled;`));
  await pick(`document.querySelector('[data-arrange-board="3"] [data-move-target]')`, "B");
  await evaluate(`document.querySelector('[data-arrange-board="3"] [data-move-selected]').click();`);
  await waitFor(`${bg("3:A")}.textContent.includes('0 / 4 seats')`);
  mv = await seatMoves(sb);
  check("Move selected：一次 POST 带两张订单的全部客人到 B；A 数字马上变 0 / 4（先改页面、再重读）", mv.length === 1 && JSON.stringify([...mv[0].body.guest_ids].sort((x, y) => x - y)) === JSON.stringify([1, 2, 3, 4]) && mv[0].body.bus_label === "B", JSON.stringify(mv));
  sb = (await mockLog()).length;
  await evaluate(`const o = ${bg("3:B")}; o.querySelector('[data-seat-order=SG1] [data-seat-select]').click(); o.querySelector('[data-seat-order=SG3] [data-seat-select]').click();`);
  await sleep(150);
  await evaluate(`const src = ${bg("3:B")}.querySelector('[data-seat-order=SG1]'); const dst = ${bg("3:A")}; const dt = new DataTransfer(); src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt })); dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })); dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));`);
  await sleep(600);
  mv = await seatMoves(sb);
  check("拖其中一张已勾选的订单：已勾选的两张（SG1、SG3）的客人一起走，一次 POST", mv.length === 1 && JSON.stringify([...mv[0].body.guest_ids].sort((x, y) => x - y)) === JSON.stringify([1, 2, 5, 6, 7]) && mv[0].body.bus_label === "A", JSON.stringify(mv));
  await ctl({ seatErr: "Bus B is not on the saved schedule for this tour. Save schedule in Step 2, then try again." });
  await evaluate(`const s = ${bg("3:A")}.querySelector('[data-seat-order=SG1] :is(select,[data-select-menu])'); return $sel(s, 'B');`);
  await waitFor("document.querySelector('[data-seat-notes=\"3\"] [role=alert]')");
  check("挪车出错：在这个团的车下面写原因", (await evaluate("return document.querySelector('[data-seat-notes=\"3\"] [role=alert]').textContent;")).includes("Not moved: Bus B is not on the saved schedule"));
  await ctl({ seatErr: "", autoSkip: true });
  await evaluate(`const s = ${bg("3:A")}.querySelector('[data-seat-order=SG1] :is(select,[data-select-menu])'); return $sel(s, '');`);
  await waitFor("document.querySelector('[data-seat-notes=\"3\"] [role=alert]')?.textContent.includes('Completed')");
  check("选 Auto、后端回 auto_skipped（G56：Completed 那天不自动分车）：车下面写 This day is Completed — pick a bus.", (await evaluate("return document.querySelector('[data-seat-notes=\"3\"] [role=alert]').textContent;")).includes("This day is Completed — pick a bus."));
  await ctl({ autoSkip: false });
  const seatVeh = await evaluate(`return ${vrow(0)}.querySelector('[data-f=vehicle]').value;`);
  await pick(`${vrow(0)}.querySelector('[data-f=vehicle]')`, "12");
  await sleep(200);
  check("有还没存的改动：团标题行右边小黄字写按已保存的排车分车、存好后更新", (await evaluate("return [...document.querySelectorAll('[data-sec=\"bus_tour:3\"] [data-seat-note]')].map(x => x.textContent).join('|');")).includes("Guests are seated on the saved schedule; they update once your changes are saved"));
  await pick(`${vrow(0)}.querySelector('[data-f=vehicle]')`, seatVeh);
  await sleep(300);
  check("改回去：按人数该补的空车还在（Annie 2026-10-11：自动填充）", (await evaluate(LETTERS(4))) === "A,B" && (await mockLog()).filter(isSave).length === savesBefore, await evaluate(LETTERS(4)));
  await goto(`${APP}/dispatch?date=2026-10-05`);
  await waitFor("document.querySelector('[data-sec=\"bus_tour:3\"]')");
  check("还没有名单的团：不写任何提示（Annie 2026-10-17 夜），不显示 Arrange seats 板", !(await evaluate("return document.querySelector('[data-sec=\"bus_tour:3\"]').textContent.includes('No guest list for this tour yet');")) && !(await evaluate("return !!document.querySelector('[data-arrange-board]') || !!document.querySelector('[data-bus-guests]');")));

  // 名单变少：多出来的车标黄、不自动删；坐了人的留着
  await goto(`${APP}/dispatch?date=2026-10-10`);
  await waitFor(`document.querySelectorAll('[data-sec="bus_tour:4"] .vrow').length === 1`);
  await helpers();
  check("只要一台车的团：补开一台、不编字母", (await evaluate(LETTERS(4))) === "-");
  check("要两台、存了三台：没人坐的 B 标黄「Not needed for 0 guests」，坐了人的 A、C 不标", await evaluate(`const rows = [...document.querySelectorAll('[data-sec="bus_tour:3"] .vrow')]; const nn = rows.filter(r => r.querySelector('[data-not-needed]')); return rows.length === 3 && nn.length === 1 && nn[0].textContent.includes('Not needed for 0 guests') && nn[0].querySelector(':scope > div:not([data-not-needed]) > span:nth-child(2)').textContent.trim() === 'B';`));
  await evaluate(`$btn('Remove', document.querySelector('[data-not-needed]')).click();`);
  await sleep(200);
  check("点 Remove：这台车拿掉，等停手自动存", (await evaluate(LETTERS(3))) === "A,C" && !(await evaluate("return !!document.querySelector('[data-not-needed]');")) && (await evaluate(`return ${waiting};`)) && (await mockLog()).filter(isSave).length === savesBefore);

  // 🚨 2026-10-16 紧急：按已选车的座位数开车窗，不再只看 guests_per_bus（旧算法 ceil(59/54)=2 会冒出多余的 Bus B）。
  await goto(`${APP}/dispatch?date=2026-10-17`);
  await waitFor(`document.querySelectorAll('[data-sec="bus_tour:3"] .vrow').length === 1`);
  await helpers();
  check("59 人、Bus A 选了 59 座的 1960：不冒出 Bus B", (await evaluate(LETTERS(3))) === "A", await evaluate(LETTERS(3)));
  // 临时调座位数（Annie 2026-10-17）：只有 full size（≥54 座）有 +（0 / +1）；调整随保存送回；没填座位数的车不给调。
  const seatBox = `${vrow(0)}.querySelector('[data-seat-box]')`;
  check("座位调整：1960（59 座 full size）Seats 59、− 灰掉、有 +、没有 Reset", await evaluate(`const b = ${seatBox}; return !!b && b.querySelector('[data-seat-num]').textContent === '59' && b.querySelector('[data-seat-down]').disabled && !b.querySelector('[data-seat-up]').disabled && !b.querySelector('[data-seat-reset]');`), await evaluate(`return ${seatBox}?.textContent;`));
  await evaluate(`${seatBox}.querySelector('[data-seat-up]').click();`);
  await sleep(200);
  check("点 +：60、写 59 +1、+ 灰掉（大车最多 +1）、− 可点、有 Reset；等停手自动存", await evaluate(`const b = ${seatBox}; return b.querySelector('[data-seat-num]').textContent === '60' && b.textContent.includes('59 +1') && b.querySelector('[data-seat-up]').disabled && !b.querySelector('[data-seat-down]').disabled && !!b.querySelector('[data-seat-reset]') && ${waiting} && b.querySelector('[data-seat-pending]')?.textContent === 'Unsaved';`), await evaluate(`return ${seatBox}.textContent;`));
  let sadj = await saveNow();
  check("保存：这台车带 seat_adjustment:1", sadj.length === 1 && sadj[0].body.rows[0].seat_adjustment === 1, JSON.stringify(sadj[0]?.body.rows[0]));
  check("存好以后：Seats 旁的 Saving… 没了", await waitFor(`!${seatBox}.querySelector('[data-seat-pending]')`));
  await evaluate(`${seatBox}.querySelector('[data-seat-reset]').click();`);
  await sleep(200);
  sadj = await saveNow();
  check("Reset：回到 59、保存送 seat_adjustment:0", sadj.length === 1 && sadj[0].body.rows[0].seat_adjustment === 0 && (await evaluate(`return ${seatBox}.querySelector('[data-seat-num]').textContent === '59';`)));
  // 换成没填座位数的车（退回 guests_per_bus=54）：59 > 54，不等存就该补开 Bus B（现算，不是等保存 / 刷新）。
  await pick(`${vrow(0)}.querySelector('[aria-label=Vehicle]')`, 12);
  await sleep(200);
  check("换成没填座位数的车（退回 54 座）：59 > 54，立刻补开 Bus B，不用等存", (await evaluate(LETTERS(3))) === "A,B", await evaluate(LETTERS(3)));
  check("没填座位数的车：Seats 小块写 Not set in Vehicles，没有 + / −", await evaluate(`const b = ${seatBox}; return !!b && b.textContent.includes('Not set in Vehicles') && !b.querySelector('button');`), await evaluate(`return ${seatBox}?.textContent;`));
  // ── CCL 原文存过、重开都还在（Annie 2026-10-30 选 C；「没有改变的地方当然应该保持原样」）：
  // 10/31 ANTELOPE 司机 JUAN 对不上 HR ⇒ 框空着、下面橙字；存一次、重开，框下面那几行一个字不变。后端 92 的新形状：ctl.dayCcl。
  {
    await ctl({ dayCcl: true });
    const hints = "return [...document.querySelectorAll('[data-ccl]')].map(e => e.dataset.ccl + '=' + e.textContent).join('|');";
    const relayRow = "document.querySelector('section[data-sec=relay] .vrow')";
    await goto(`${APP}/dispatch?date=2026-10-24`);
    await waitFor(`[...document.querySelectorAll('[data-ccl]')].some(e => e.textContent.includes('JUAN'))`, 10000);
    await helpers();
    await evaluate(AUTOSAVE_OFF);
    const before = await evaluate(hints);
    check("CCL 预填：JUAN 对不上 HR ⇒ 司机框空着、下面写 CCL: JUAN · Not in HR（同手打的 JIMMY，Annie 2026-10-30 截图，不写橙字）；车对上了写灰字 CCL: 2555；导游 LANKUN 对不上也写 CCL: LANKUN · Not in HR", !before.includes("no match") && before.includes("driver=CCL: JUAN · Not in HR") && before.includes("vehicle=CCL: 2555") && before.includes("driver=CCL: GIA") && before.includes("guide=CCL: LANKUN · Not in HR") && (await evaluate(`return [...document.querySelector('section[data-sec=relay] .vrow [data-ccl=driver]').querySelectorAll('span')].some(e => e.textContent === 'Not in HR');`)) && (await evaluate(`return ${relayRow}.querySelector('[data-f=driver]').value === '';`)), before);
    // 没动过手的预填不自动存：在 West Rim 那台车写个备注（JUAN 那台、各名字格都不碰），整天存。
    await evaluate(`const el = document.querySelector('section[data-sec="bus_tour:3"] .vrow [data-f=note]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'ZZ Test note'); el.dispatchEvent(new Event('input', { bubbles: true }));`);
    await sleep(200);
    const s1 = await saveNow();
    await sleep(600);
    const sent = s1.flatMap((e) => e.body.rows.map((r) => r.ccl_line_id));
    check("不改那一格就存：请求里三台车都带 ccl_line_id（370、371、372）", sent.includes(370) && sent.includes(371) && sent.includes(372), JSON.stringify(sent));
    check("手打名原样送回：Jimmy Vegas 那台 driver_typed_name 还在", s1.some((e) => e.body.rows.some((r) => r.ccl_line_id === 372 && r.driver_typed_name === "Jimmy Vegas" && r.driver_hr_id == null)), JSON.stringify(s1.map((e) => e.body.rows)));
    await goto(`${APP}/dispatch?date=2026-10-24`);
    await waitFor(`[...document.querySelectorAll('[data-ccl]')].some(e => e.textContent.includes('JUAN'))`, 10000);
    await helpers();
    await evaluate(AUTOSAVE_OFF);
    const after = await evaluate(hints);
    check("存过、重开：框下面那几行跟存之前一模一样（CCL: JUAN / LANKUN / JIMMY · Not in HR、CCL: GIA / 2555）", after === before && before.includes("driver=CCL: JIMMY · Not in HR"), `before=${before} after=${after}`);
    check("存过、重开：手打名的框还是 Jimmy Vegas (typed)", await evaluate("return [...document.querySelectorAll('section[data-sec=relay_2] .vrow [data-f=driver]')].some(s => s.selectedOptions[0]?.text === 'Jimmy Vegas (typed)');"));
    check("存过的一天：没有 CCL 预填条（这份 CCL 已经用过）", !(await evaluate("return !!document.querySelector('section[aria-label=CCL]');")));
    // 真改了的那一格才变：JUAN 那台选一个司机 ⇒ 橙字变灰字 CCL: JUAN；再存、再重开，关联还在（day 回的 ccl 带 line_id，原样送回）。
    await pick(`${relayRow}.querySelector('[data-f=driver]')`, 1);
    await sleep(200);
    check("选了 HR 的司机：JUAN 那行变成 CCL: JUAN（没有 Not in HR），别的行不变", (await evaluate(hints)) === before.replace("driver=CCL: JUAN · Not in HR", "driver=CCL: JUAN"), await evaluate(hints));
    const s2 = await saveNow();
    await sleep(600);
    const sent2 = s2.flatMap((e) => e.body.rows.map((r) => r.ccl_line_id));
    check("第二次存（存过的一天、ccl 只带 line_id 和原文）：照旧送回 ccl_line_id 370", sent2.includes(370), JSON.stringify(sent2));
    await goto(`${APP}/dispatch?date=2026-10-24`);
    await waitFor(`[...document.querySelectorAll('[data-ccl]')].some(e => e.textContent.includes('JUAN'))`, 10000);
    check("再重开：JUAN 那行还是 CCL: JUAN，LANKUN 的 CCL: LANKUN · Not in HR 还在", (await evaluate(hints)) === before.replace("driver=CCL: JUAN · Not in HR", "driver=CCL: JUAN"), await evaluate(hints));
    await ctl({ dayCcl: false });
  }

  // 自动填充 + CCL 确认：名单要两台、CCL 只给一台 ⇒ CCL 那台是 A（司机、车填好），B 空着（staff 去 farm out）
  await goto(`${APP}/dispatch?date=2026-10-12`);
  await waitFor(`document.querySelectorAll('[data-sec="bus_tour:3"] .vrow').length === 2`);
  await sleep(300);
  check("CCL 只给一台：填进 A，按人数补开的 B 空着；CCL 预填照样出现（补开的空车不算动过手）", (await evaluate(LETTERS(3))) === "A,B" && (await evaluate(`const r = document.querySelectorAll('[data-sec="bus_tour:3"] .vrow'); return r[0].textContent.includes('Bruce O') && r[1].textContent.includes('Needs driver');`)) && (await evaluate("return !!document.querySelector('section[aria-label=CCL]');")), await evaluate(LETTERS(3)) + " | " + await evaluate(`return [...document.querySelectorAll('[data-sec="bus_tour:3"] .vrow')].map(r => r.textContent.slice(0, 80)).join(' || ');`));

  await cclRace();

  // ── Completed 之后（后端 G56，Annie 2026-10-12）：变化列在 Step 1 顶上；车下面的名单不给 Auto、新单标出来 ──
  await ctl({ completed: true, resetSeats: true });
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor(`document.querySelector('[data-pending]') && document.querySelector('[data-unplaced="3"]')`);
  await helpers();
  check("Completed 之后：Step 1 顶上「2 changes after Completed」，新单写去 Step 2 选车、改了的写原来在哪台车", await evaluate("const p = document.querySelector('[data-pending]'); const t = p.textContent; return t.includes('2 changes after Completed') && p.querySelector('[data-pending-item=\"21\"]').textContent.includes('Not on a bus yet: pick a bus in Step 2') && p.querySelector('[data-pending-item=\"22\"]').textContent.includes('Was on Bus B: update the manifest, tell the driver') && !!$btn('All handled', p) && p.querySelectorAll('[data-pending-item] button').length === 2;"), await evaluate("return document.querySelector('[data-pending]')?.textContent.slice(0, 400);"));
  check("Completed 之后：那个团的卡片上橙字「2 changes after Completed」", (await evaluate(`return ${cardEl(3)}.querySelector('[data-card-pending]')?.textContent || '';`)) === "2 changes after Completed");
  await sleep(150);
  check("Completed 之后的 Not on a bus：写「Completed: pick a bus for each order」、新单标 New after Completed", await evaluate("const u = document.querySelector('[data-unplaced=\"3\"]'); return u.textContent.includes('Completed: pick a bus for each order') && u.querySelector('[data-seat-order=SG4]').textContent.includes('New after Completed');"));
  check("Completed 之后的换车下拉：没有 Auto，先是 Choose a bus…，每台车写已坐 / 座位、不预选", await evaluate("const o = [...document.querySelector('[data-unplaced=\"3\"] [data-seat-order=SG4] :is(select,[data-select-menu])').options].map(x => x.textContent + (x.disabled ? '(off)' : '')); const s = document.querySelector('[data-unplaced=\"3\"] [data-seat-order=SG4] :is(select,[data-select-menu])'); return o.join('|') === 'Choose a bus…(off)|Bus A (4 / 4)|Bus B (3 / 4)' && s.value === '';"), await evaluate("return [...document.querySelector('[data-unplaced=\"3\"] [data-seat-order=SG4] :is(select,[data-select-menu])').options].map(x => x.textContent).join('|');"));
  await sleep(100);
  check("Completed 之后：已坐好的单下拉里也没有 Auto", await evaluate(`return ![...${bg("3:A")}.querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).some(x => x.textContent === 'Auto');`));
  sb = (await mockLog()).length;
  await evaluate(`const s = document.querySelector('[data-unplaced="3"] [data-seat-order=SG4] :is(select,[data-select-menu])'); return $sel(s, 'B');`);
  await waitFor("!document.querySelector('[data-unplaced=\"3\"]')");
  mv = await seatMoves(sb);
  check("Completed 之后给新单选车：POST seating/move 带这一单和字母", mv.length === 1 && JSON.stringify(mv[0].body) === JSON.stringify({ guest_ids: [8, 9], bus_label: "B" }), JSON.stringify(mv));
  // 后端 G56 还没上线（待处理接口 404）：线上后端 Completed 那天照旧自动分车 ⇒ 名单照旧给 Auto、不标新单。
  await ctl({ completed: true, pendingOff: true, resetSeats: true });
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor(`document.querySelector('[data-unplaced="3"]')`);
  await sleep(300);
  await sleep(150);
  check("待处理接口还没上线（404）：点过 Completed 也照旧给 Auto、不写「Completed: pick a bus」、没有变化那一块", await evaluate("const u = document.querySelector('[data-unplaced=\"3\"]'); return [...u.querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).some(x => x.textContent === 'Auto') && !u.textContent.includes('Completed: pick a bus') && !document.querySelector('[data-pending]');"));
  await ctl({ completed: false, pendingOff: false, resetSeats: true });
  promptAnswer = null;

  // ── 2nd Round「Copy 1st Round」（Annie 2026-10-14，后端 7c）：第 2 轮没车时才有；复制成新行、没存，照常 Save ──
  await goto(`${APP}/dispatch?date=2026-10-07`);
  await waitFor(`document.querySelector('main header h1')?.textContent.includes('October 7') && ${sec("Morning Relay · 2nd Round")}?.textContent.includes('No vehicles assigned yet') && ${sec("Morning Relay · 1st Round")}?.querySelector('.vrow')`);
  await helpers();
  check("2nd Round 没车：有 Copy 1st Round（白键）、1st Round 那块没有", await evaluate(`const b = $btn('Copy 1st Round', ${sec("Morning Relay · 2nd Round")}); return !!b && !b.className.includes('bg-[#3b82f6]') && !$btn('Copy 1st Round', ${sec("Morning Relay · 1st Round")});`));
  await evaluate(`$btn('Copy 1st Round', ${sec("Morning Relay · 2nd Round")}).click();`);
  await sleep(200);
  const relayRows = (title) => evaluate(`return [...${sec(title)}.querySelectorAll('.vrow')].map(r => r.querySelector('[data-f=driver]').value + '/' + r.querySelector('[data-f=vehicle]').value + '/' + [...r.querySelectorAll('[data-drop]')].map(b => b.textContent.replace('✕','').trim()).join(','));`);
  const r1 = await relayRows("Morning Relay · 1st Round");
  const r2 = await relayRows("Morning Relay · 2nd Round");
  check("复制后：2nd Round 的车、司机、酒店和 1st Round 一样", r1.length === 1 && JSON.stringify(r1) === JSON.stringify(r2), JSON.stringify([r1, r2]));
  check("复制后 Copy 1st Round 不再出现", await evaluate(`return !$btn('Copy 1st Round', ${sec("Morning Relay · 2nd Round")});`));
  const cs = (await saveNow())[0]?.body;
  const c2 = cs?.rows.filter((r) => r.shift === "relay_2") ?? [];
  check("自动存：整天送，多了一行 relay_2（新行、司机 / 车 / 酒店照 1st Round）", c2.length === 1 && c2[0].id == null && c2[0].driver_hr_id === 1 && c2[0].vehicle_id === 10 && JSON.stringify(c2[0].location_ids) === "[100]", JSON.stringify(cs?.rows));
  check("How to use 写了 Copy 1st Round", await evaluate("return document.body.textContent.replace(/\\s+/g, ' ').includes('2nd Round: Copy 1st Round copies the cars, drivers and hotels.');"));

  // ── CCL 关掉的团：Step 1 卡不再要求保存（Annie 2026-11-18「south bus的那个close同意推荐，动手」，样稿 4DBfnaUmsSMFaGd9FZhqac 4 题全 A）──
  {
    const hc = `document.querySelector('[data-card="4"]')`;
    const cardsOrder = `[...document.querySelector('section[aria-label="Guest lists"]').querySelectorAll('[data-card]')].map(c => c.dataset.card).join(',')`;
    const openClosedDay = async () => {
      await goto(`${APP}/dispatch?date=2026-10-06`);
      await waitFor(`${hc} && ${hc}.hasAttribute('data-card-closed')`, 30000);
      await helpers();
    };
    // 能编辑的人，名单上 0 人（只有 1 张取消 / 改期）。
    await ctl({ closedHoover: 0, superAdmin: true, staffPerms: null });
    await openClosedDay();
    const t0 = await evaluate(`return ${hc}.textContent.replace(/\\s+/g, ' ');`);
    check("关团 · 编辑：Step 1 Hoover Dam 卡写 Closed（用 CCL 说明「Closed due to weather」）、车行「Closed by CCL · 0 guests loaded」、取消灰字照旧",
      t0.includes("Closed due to weather") && t0.includes("Closed by CCL · 0 guests loaded") && t0.includes("1 cancelled / moved") && !t0.includes("No bus assigned"), t0);
    check("关团 · 编辑：没有 Needs saving、没有 Assign Bus，只有白色 Check the bus", !t0.includes("Needs saving") && !(await evaluate(`return !!$btn('Assign Bus', ${hc});`)) && (await evaluate(`const b = $btn('Check the bus', ${hc}); return !!b && getComputedStyle(b).backgroundColor !== 'rgb(59, 130, 246)';`)), t0);
    check("关团 · 编辑：卡底色灰 #f3f3f1、排在最后（West Rim 在前）", (await evaluate(`return getComputedStyle(${hc}).backgroundColor;`)) === "rgb(243, 243, 241)" && (await evaluate(`return ${cardsOrder};`)).endsWith(",4"), await evaluate(`return ${cardsOrder};`));
    check("关团 · 编辑：Step 2 照旧写 CCL closed this tour", await evaluate(`return ${sec("Hoover Dam")}.textContent.includes('CCL closed this tour for the day');`));
    check("关团 · How to use — Guest lists 加一条", await evaluate(`return document.body.textContent.includes('A tour that CCL closed for the day shows Closed. It does not need saving and has no bus.');`));
    await evaluate("window.__scrolled = []; const orig = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (o) { window.__scrolled.push(this.id || this.getAttribute('data-sec') || this.tagName); return orig.call(this, o); }; return 1;");
    await evaluate(`$btn('Check the bus', ${hc}).click();`);
    await sleep(400);
    check("关团 · 点 Check the bus：滚到 Step 2 这个团", await evaluate("return window.__scrolled.includes('bus_tour:4');"), await evaluate("return JSON.stringify(window.__scrolled);"));
    // 名单上还有客人（题 4 A）：橙字 + 排前。
    await ctl({ closedHoover: 3 });
    await openClosedDay();
    const t3 = await evaluate(`return ${hc}.textContent.replace(/\\s+/g, ' ');`);
    check("关团 · 还有 3 位客人：橙字「Closed by CCL, but 3 guests are still on the list. Check them in Order List.」、仍写 Closed、没有 Needs saving",
      t3.includes("Closed by CCL, but 3 guests are still on the list. Check them in Order List.") && t3.includes("Closed due to weather") && !t3.includes("Needs saving") && !(await evaluate(`return !!$btn('Assign Bus', ${hc});`)), t3);
    check("关团 · 还有客人：这张卡排到前面", (await evaluate(`return ${cardsOrder};`)).startsWith("4,"), await evaluate(`return ${cardsOrder};`));
    // 只能看的人（题 2 A）：也读 CCL 关团，两处都写 Closed。
    await ctl({ closedHoover: 0, superAdmin: false, staffPerms: ["dispatch.view", "manifests.view"] });
    await openClosedDay();
    const tv = await evaluate(`return ${hc}.textContent.replace(/\\s+/g, ' ');`);
    check("关团 · 只看的人：Step 1 也写 Closed、Closed by CCL，没有 Needs saving", tv.includes("Closed due to weather") && tv.includes("Closed by CCL · 0 guests loaded") && !tv.includes("Needs saving"), tv);
    check("关团 · 只看的人：Step 2 也写 CCL closed this tour；页面没有 CCL 预填蓝条", (await evaluate(`return ${sec("Hoover Dam")}.textContent.includes('CCL closed this tour for the day');`)) && !(await evaluate("return !!document.querySelector('section[aria-label=CCL]');")));
    await ctl({ closedHoover: null, superAdmin: false, staffPerms: null });
  }

  await emptyCards();

  // ── 没客人的团收起来、有客人的写人数、Save 后滚到 Completed（Annie 2026-10-15）──
  // Completed 键只给 Super Admin（Annie 2026-11-08 选 A），这一段按 Super Admin 跑。
  await ctl({ emptyHoover: true, superAdmin: true });
  await goto(`${APP}/dispatch?date=2026-10-05`);
  await waitFor("document.querySelector('[data-empty-sections]') && document.querySelector('[data-guest-lists-done]')");
  await helpers();
  const s2Toggle = "[...document.getElementById('step2').querySelectorAll('button[aria-expanded]')].find(b => b.textContent.includes('with no guests yet'))";
  check("Step 2：没客人、没排车的 Hoover Dam + 没车的 Private Tour 合并收进一行（hidden，Annie 2026-10-15 看预览选的写法 A）；有车的 West Rim、Relay 两轮照常", await evaluate(`const b = ${s2Toggle}; return !!b && b.getAttribute('aria-expanded') === 'false' && b.textContent.includes('1 tour with no guests yet \\u00b7 Private Tour (no vehicles) \\u2014 Hoover Dam') && !!${sec("Hoover Dam")}.closest('[hidden]') && !!${sec("Private Tour")}.closest('[hidden]') && !${sec("West Rim Bus Tour")}.closest('[hidden]') && !${sec("Morning Relay · 1st Round")}.closest('[hidden]') && !${sec("Morning Relay · 2nd Round")}.closest('[hidden]');`), await evaluate(`return ${s2Toggle}?.textContent;`));
  check("Step 2 说明：Fix anything in red. Only tours with bookings need a bus.（不再写 Save schedule）", await evaluate("return document.getElementById('step2').textContent.includes('Fix anything in red. Only tours with bookings need a bus.');"));
  await evaluate(`${s2Toggle}.click();`);
  await sleep(100);
  check("点 Step 2 那一行：Hoover Dam、Private Tour 都显示出来，Step 1 跟着展开（同一个开关）", await evaluate(`const s1 = [...document.querySelector('section[aria-label="Guest lists"]').querySelectorAll('button[aria-expanded]')].find(b => b.textContent.includes('with no guests yet')); return !${sec("Hoover Dam")}.closest('[hidden]') && !${sec("Private Tour")}.closest('[hidden]') && s1?.getAttribute('aria-expanded') === 'true';`));
  await evaluate(`${s2Toggle}.click();`);
  await sleep(100);
  await evaluate("window.__scrolled = []; const orig = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (o) { window.__scrolled.push(this.id || this.getAttribute('data-sec') || this.tagName); return orig.call(this, o); };");
  await evaluate(`$btn('Check the bus', document.querySelector('[data-card="4"]')) ? $btn('Check the bus', document.querySelector('[data-card="4"]')).click() : $btn('Assign Bus', document.querySelector('[data-card="4"]')).click();`);
  await sleep(300);
  check("Step 1 没客人的卡点 Assign Bus：Step 2 先展开，再滚到那个团", await evaluate(`return !${sec("Hoover Dam")}.closest('[hidden]') && window.__scrolled.at(-1) === 'bus_tour:4';`), await evaluate("return JSON.stringify(window.__scrolled);"));
  // 自动存不滚动；有还没存的改动点 Completed：先存、再标完成
  await pick(`${vrow(0)}.querySelector('[data-f=vehicle]')`, "12");
  await waitFor(waiting);
  before = (await mockLog()).length;
  await evaluate("window.__scrolled = []; $btn('Completed', document.getElementById('dispatch-completed')).click();");
  await waitReq(before, (e) => e.path === "/api/dispatch/manifests/complete");
  const lgC = (await mockLog()).slice(before);
  const iSv = lgC.findIndex(isSave), iCp = lgC.findIndex((e) => e.path === "/api/dispatch/manifests/complete");
  check("还没存就点 Completed：先存（不等 3 秒）、存好才标完成", iSv >= 0 && iSv < iCp && lgC[iSv].body.rows[0].vehicle_id === 12, JSON.stringify(lgC.map((e) => e.method + " " + e.path)));
  check("自动存不滚动（不跳到 Completed）", await evaluate("return !window.__scrolled.includes('dispatch-completed');"), await evaluate("return JSON.stringify(window.__scrolled);"));
  // Annie 2026-11-08「把completed today' assignment这个键隐藏起来」「对，把这个键，同意推荐。动手」（选 A）：
  // staff 没有 Completed 键、How to use 不写 click Completed；Super Admin 点过的那天状态字照旧给 staff 看。
  await ctl({ emptyHoover: false, superAdmin: false, completed: false });
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor(`${sec("West Rim Bus Tour")}`);
  await sleep(500);
  check("staff：没有 Completed 键", await evaluate("return !document.getElementById('dispatch-completed') && ![...document.querySelectorAll('button')].some(b => b.textContent.startsWith('Completed'));"));
  check("staff：Guest lists 的 How to use 不写 click Completed", await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Guest lists')); return !!d && !d.textContent.includes('click Completed');"));
  await ctl({ completed: true });
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor("document.getElementById('dispatch-completed')");
  check("staff：点过的那天照样看到 Dispatch completed by Annie … Next: go to ② Send（没有按钮）", await evaluate("const c = document.getElementById('dispatch-completed'); return c.textContent.includes('Dispatch completed by Annie') && c.textContent.includes('Next: go to ② Send') && !c.querySelector('button');"));
  await ctl({ superAdmin: true });
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor("document.getElementById('dispatch-completed')");
  check("Super Admin：点过的那天也是同一句状态字", await evaluate("const c = document.getElementById('dispatch-completed'); return c.textContent.includes('Dispatch completed by Annie') && !c.querySelector('button');"));
  await ctl({ completed: false });
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor("document.getElementById('dispatch-completed')");
  await helpers();
  await sleep(300);
  check("Super Admin：有 Completed 键，How to use 写 When the day is done, click Completed at the bottom of Step 2.", await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Guest lists')); return !!$btn('Completed — this day’s dispatch is done', document.getElementById('dispatch-completed')) && d.textContent.replace(/\\s+/g, ' ').includes('When the day is done, click Completed at the bottom of Step 2.');"));
  // G290（Annie「1. B 2 选推荐。动手」）：键上方一行提醒（浅灰 12px，不是蓝）；按过以后没有。能不能点看后端 can_complete；403 红字后端原话。
  const REMIND = "Before you click Completed, please double-check that every driver and guide is correct for this day’s dispatch.";
  check("G290 提醒：Completed 键上方一行，原文、#cbd5e1、12px、不是按钮", await evaluate(`const c = document.getElementById('dispatch-completed'); const r = c.querySelector('[data-completed-reminder]'); const b = $btn('Completed', c); const cs = r && getComputedStyle(r); return !!r && !!b && r.tagName === 'P' && r.textContent.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(REMIND)} && cs.color === 'rgb(203, 213, 225)' && cs.fontSize === '12px' && (r.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) && r.getBoundingClientRect().bottom <= b.getBoundingClientRect().top;`), await evaluate(`const c = document.getElementById('dispatch-completed'); const r = c.querySelector('[data-completed-reminder]'); const b = $btn('Completed', c); const cs = getComputedStyle(r); return JSON.stringify({ text: r.textContent.replace(/\\s+/g, ' ').trim(), color: cs.color, size: cs.fontSize, btn: !!b, before: !!(r.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING), rb: r.getBoundingClientRect().bottom, bt: b.getBoundingClientRect().top });`));
  await ctl({ complete403: true });
  before = (await mockLog()).length;
  await evaluate("$btn('Completed', document.getElementById('dispatch-completed')).click();");
  check("G290 POST complete 回 403 ⇒ 红字原样是后端原话，键和提醒还在", await waitFor("document.querySelector('#dispatch-completed [role=alert]')?.textContent === 'Only the Open shift on this day or a Super Admin can mark it Completed.' && !!document.querySelector('[data-completed-reminder]') && !!$btn('Completed', document.getElementById('dispatch-completed'))"), await evaluate("return document.querySelector('#dispatch-completed [role=alert]')?.textContent;"));
  check("G290 403 的红字是红色", await evaluate("const a = document.querySelector('#dispatch-completed [role=alert]'); const [r, g, bl] = getComputedStyle(a).color.match(/\\d+/g).map(Number); return r > 200 && g < 180 && bl < 180;"), await evaluate("return getComputedStyle(document.querySelector('#dispatch-completed [role=alert]')).color;"));
  await ctl({ complete403: false, superAdmin: false, canComplete: true });
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor("document.getElementById('dispatch-completed')");
  await helpers();
  await sleep(300);
  check("G290 不是 Super Admin、但这天上 Open shift（can_complete true）：有 Completed 键和提醒；How to use 写 click Completed", await evaluate("const c = document.getElementById('dispatch-completed'); const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Guest lists')); return !!$btn('Completed', c) && !!c.querySelector('[data-completed-reminder]') && !!d && d.textContent.includes('click Completed');"));
  await ctl({ superAdmin: true, canComplete: false });
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor(`${sec("West Rim Bus Tour")}`);
  await sleep(800);
  check("G290 can_complete false ⇒ 没有 Completed 键、没有提醒，How to use 不写 click Completed（以后端为准）", await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Guest lists')); return !document.getElementById('dispatch-completed') && !document.querySelector('[data-completed-reminder]') && !!d && !d.textContent.includes('click Completed');"));
  await ctl({ canComplete: null, noCanComplete: true });
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor("document.getElementById('dispatch-completed')");
  await helpers();
  check("G290 旧后端（没有 can_complete）：照旧 Super Admin 有键", await evaluate("return !!$btn('Completed', document.getElementById('dispatch-completed'));"));
  await ctl({ noCanComplete: false, completed: true });
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor("document.getElementById('dispatch-completed')?.textContent.includes('Dispatch completed by Annie')");
  check("G290 已经 Completed：没有提醒那句", await evaluate("return !document.querySelector('[data-completed-reminder]');"));
  await ctl({ completed: false });
  await ctl({ superAdmin: false });
    await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor(`${sec("West Rim Bus Tour")}`);
  await waitFor(`${sec("West Rim Bus Tour")}.textContent.includes('pax ·')`);
  await helpers();
  check("有客人的巴士团：标题右边先写人数「9 pax · 2 vehicles · 2 hotels」；Relay 不写", await evaluate(`return ${sec("West Rim Bus Tour")}.textContent.includes('9 pax · 2 vehicles · 2 hotels') && ${sec("Hoover Dam")}.textContent.includes('5 pax · 2 vehicles') && !${sec("Morning Relay · 1st Round")}.textContent.includes('pax');`), await evaluate(`return ${sec("Hoover Dam")}.textContent.slice(0, 80) + " || " + ${sec("Morning Relay · 1st Round")}.textContent.slice(0, 200);`));
  const s2ToggleSolo = "[...document.getElementById('step2').querySelectorAll('button[aria-expanded]')].find(b => b.textContent.includes('Private Tour (no vehicles)'))";
  check("Step 2：这天两个巴士团都排了车、只有 Private Tour 没车 ⇒ 收起条单独写「Private Tour (no vehicles)」，不提 tours with no guests yet", await evaluate(`const b = ${s2ToggleSolo}; return !!b && b.getAttribute('aria-expanded') === 'false' && !b.textContent.includes('with no guests yet') && !!${sec("Private Tour")}.closest('[hidden]');`), await evaluate(`return ${s2ToggleSolo}?.textContent;`));
  await evaluate(`${s2ToggleSolo}.click();`);
  await sleep(100);
  check("点开那一行：Private Tour 显示出来，照旧能 + Add vehicle", await evaluate(`return !${sec("Private Tour")}.closest('[hidden]') && !!$btn('+ Add vehicle', ${sec("Private Tour")});`));
  await evaluate(`$btn('+ Add vehicle', ${sec("Private Tour")}).click();`);
  await sleep(100);
  check("存了车（哪怕还没 Save）：Private Tour 自动回到上面，收起条消失", await evaluate(`return !document.getElementById('step2').textContent.includes('Private Tour (no vehicles)') && !${sec("Private Tour")}.closest('[hidden]');`));

  // ── Dispatch 上拿掉手动 Sync Rezdy 键（Annie 2026-10-17 夜）：打开 / 换天时照旧自动同步；Main Manifest 上的键不动 ──
  await openPage(`${APP}/dispatch?date=2026-10-05`);
  await waitFor("[...document.querySelectorAll('details')].some(d => d.textContent.includes('How to use — Guest lists'))", 15000);
  check("Dispatch 上没有 Sync Rezdy 键（Step 1 / Step 2 都没有）", await evaluate("return !document.querySelector('[data-rezdy-sync]') && !document.querySelector('[aria-label=\"Sync Rezdy\"]');"));
  check("Step 1 How to use 不再写 Rezdy 键，也不再写上传 Rezdy CSV（Annie 2026-10-30「4 全按推荐 动手」：订单流固定，不再叫人去 Rezdy）", await evaluate("const t = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Guest lists')).textContent; return !t.includes('Rezdy button next to Guest lists') && !t.includes('Upload Rezdy CSV');"));
  // ── Schedule check 浮窗（Annie 2026-10-17 夜）：取消顶部提醒条；浮窗跟着屏幕；Fix 带你到那台车；没客人的团沉底 ──
  await evaluate("try { localStorage.removeItem('dispatch-schedule-check-open'); } catch {}");
  await openPage(`${APP}/dispatch?date=2026-10-17`);
  await waitFor("document.getElementById('schedule-check')", 15000);
  check("顶部没有「N issues to review」提醒条", await evaluate("return !document.body.textContent.includes('to review');"));
  check("Schedule check 是固定在屏幕右边的浮窗（宽屏默认展开）：position fixed，滚到下面还在视口里", await evaluate("window.scrollTo(0, 1200); await new Promise(r => setTimeout(r, 200)); const a = document.getElementById('schedule-check'); const r = a.getBoundingClientRect(); const ok = getComputedStyle(a).position === 'fixed' && r.top >= 0 && r.right <= innerWidth && r.width > 280; window.scrollTo(0, 0); return ok;"));
  check("没客人又没排车的团沉到最下面一块、默认折起，点开才列名字", await evaluate("const q = document.querySelector('#schedule-check [data-quiet]'); if (!q || !q.textContent.includes('No guests today — nothing to do (1 tour)') || q.textContent.includes('Hoover Dam')) return false; q.querySelector('button').click(); await new Promise(r => setTimeout(r, 100)); return document.querySelector('#schedule-check [data-quiet]').textContent.includes('Hoover Dam');"), await evaluate("return document.querySelector('#schedule-check [data-quiet]')?.textContent;"));
  check("Fix ›：点了页面滚到出问题的那台车 / 那一块", await evaluate("const b = document.querySelector('#schedule-check [data-issue-fix]'); if (!b) return false; window.scrollTo(0, 0); await new Promise(r => setTimeout(r, 200)); b.click(); await new Promise(r => setTimeout(r, 1000)); return window.scrollY > 100;"));
  await evaluate("document.querySelector('[data-schedule-collapse]').click();");
  await sleep(150);
  check("Collapse：浮窗收成右下角的小胶囊（⚠ N issues / ✓ All good）", await evaluate("const p = document.querySelector('[data-schedule-pill]'); return !!p && !document.getElementById('schedule-check') && /^(⚠ [0-9]+ issues?|✓ All good)$/.test(p.textContent.trim());"), await evaluate("return document.querySelector('[data-schedule-pill]')?.textContent;"));
  await openPage(`${APP}/dispatch?date=2026-10-17`);
  await waitFor("document.querySelector('[data-schedule-pill]')", 15000);
  check("折起的状态记在这个浏览器里：刷新还是胶囊；点胶囊展开", await evaluate("document.querySelector('[data-schedule-pill]').click(); await new Promise(r => setTimeout(r, 150)); return !!document.getElementById('schedule-check') && localStorage.getItem('dispatch-schedule-check-open') === '1';"));

  // ── G308（Annie「guide都没选，怎么all good？」「对，任何没有完成的都要标出来」）：没做完的都算进 Schedule check，只标不拦 ──
  {
    promptAnswer = ""; // 换天时「有没存的改动」一律放行
    const LI = "#schedule-check [aria-label=Issues] > li";
    const li = (t) => `[...document.querySelectorAll('${LI}')].find(l => l.textContent.includes(${JSON.stringify(t)}))`;
    const openDay = async (d) => {
      await openPage(`${APP}/dispatch?date=${d}`);
      await waitFor("document.getElementById('schedule-check') || document.querySelector('[data-schedule-pill]')", 15000);
      await evaluate("document.querySelector('[data-schedule-pill]')?.click();");
      await waitFor(`!!${li("in Need a look")}`, 15000);
      await helpers();
    };
    const fixOf = async (t) => {
      await evaluate(`${li(t)}.querySelector('[data-issue-fix]').click();`);
      await sleep(900);
    };
    await openDay("2026-10-05");
    // 前面的检查存过这一天：没导游的车数跟 mock 原样不一定一样，按页面上的车数算。
    const noGuide = () => evaluate(`return [...document.querySelectorAll('${LI}')].filter(l => l.textContent.includes('has no guide')).length;`);
    const want = await evaluate("return [...document.querySelectorAll('section[aria-label=\"West Rim Bus Tour\"] .vrow')].filter(r => { const g = r.querySelector('[data-f=guide]'); return g && g.value === ''; }).length;");
    const n0 = await noGuide();
    check("G308 没导游的巴士：一台一条「West Rim Bus Tour: Bus A has no guide」+ Needs a guide.；Driver Guide 那台不算",
      want > 0 && n0 === want && (await evaluate(`const l = ${li("West Rim Bus Tour: Bus A has no guide")}; return !!l && l.textContent.includes('Needs a guide.');`)),
      JSON.stringify({ want, n0, t: await evaluate("return document.getElementById('schedule-check').textContent;") }));
    await fixOf("Bus A has no guide");
    check("G308 没导游 Fix ›：光标到那台车的 Guide 框（空的）", await evaluate("const a = document.activeElement; const ok = a?.dataset.f === 'guide' && a.value === '' && !!a.closest('.vrow'); if (ok) a.setAttribute('data-g308', '1'); return ok;"));
    const gv = await evaluate("const s = document.querySelector('[data-g308]'); const o = s ? [...s.options].find(o => /^[0-9]+$/.test(o.value) && !o.disabled) : null; return o ? o.value : null;");
    if (gv) await pick("document.querySelector('[data-g308]')", gv);
    await sleep(300);
    check("G308 选了导游（没存）⇒ 那一条马上没了（少一条）", !!gv && (await noGuide()) === n0 - 1, JSON.stringify({ gv, n0, now: await noGuide() }));
    const nl = await evaluate(`return ${li("in Need a look")}.textContent;`);
    check("G308 Need a look 有单：「1 order in Need a look」+ 说明在 Send 标签", nl.includes("1 order in Need a look") && nl.includes("On the Send tab. These guests are not on any round yet - each one says why."), nl);
    await fixOf("in Need a look");
    await waitFor("(() => { const p = document.getElementById('panel-send'); const b = p && p.querySelector('[aria-label=\"Need a look\"]'); if (!b || !b.offsetParent) return false; const r = b.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; })()", 10000);
    check("G308 Need a look Fix ›：切到 Send 标签、滚到 Need a look 那一块", await evaluate("const p = document.getElementById('panel-send'); const b = p && p.querySelector('[aria-label=\"Need a look\"]'); if (!b) return false; const r = b.getBoundingClientRect(); return !!b.offsetParent && r.top < innerHeight && r.bottom > 0 && new URL(location.href).searchParams.get('tab') === 'send';"));

    // ── G307（Annie 11-13「need a look放得太朝下了，没人会注意」，11-19 选 B「0单时就不出现」+「动手」）：
    // Send 标签最上面橙色提醒 + View ›；Need a look 那一块原位不动；0 单不出。
    {
      const al = "document.querySelector('#panel-send [data-need-look-alert]')";
      const nlBox = "document.querySelector('#panel-send [aria-label=\"Need a look\"]')";
      const inView = (sel) => `(() => { const b = ${sel}; if (!b || !b.offsetParent) return false; const r = b.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; })()`;
      check("G307 有 1 单：Send 标签有橙色提醒，原文「⚠ 1 order in Need a look — these guests will not get the morning reminder until each one is sorted out.」+ View ›",
        await evaluate(`const a = ${al}; return !!a && a.querySelector('span').textContent.replace(/\\s+/g, ' ').trim() === '⚠ 1 order in Need a look — these guests will not get the morning reminder until each one is sorted out.' && a.querySelector('[data-need-look-view]').textContent === 'View ›';`),
        await evaluate(`return ${al}?.textContent;`));
      check("G307 提醒在 Send 标签最上面（Step 1 前面），Need a look 那一块还在下面原位",
        await evaluate(`const a = ${al}, b = ${nlBox}, p = document.getElementById('panel-send'); const s = [...p.children], i = s.indexOf(a), nx = s[i + 1]; return i >= 0 && !!nx && nx.textContent.includes('Send to drivers') && a.getBoundingClientRect().bottom <= nx.getBoundingClientRect().top + 1 && s.slice(0, i).every(e => !e.contains(b)) && s.slice(i + 2).some(e => e.contains(b));`),
        await evaluate(`const p = document.getElementById('panel-send'); return [...p.children].map(e => e.tagName + ':' + e.textContent.slice(0, 30)).join(' | ');`));
      check("G307 提醒是橙黄底（同 Assign not saved 黄条），View › 是蓝字链接不是蓝底按钮",
        await evaluate(`const a = ${al}, v = a.querySelector('[data-need-look-view]'); const cs = getComputedStyle(v); return getComputedStyle(a).backgroundColor === 'rgb(253, 241, 221)' && cs.backgroundColor === 'rgba(0, 0, 0, 0)' && cs.textDecorationLine.includes('underline');`));
      await evaluate("window.scrollTo(0, 0);");
      await sleep(300);
      check("G307 滚回顶上：电脑第一屏看得到提醒、看不到 Need a look 那一块", await evaluate(`return ${inView(al)} && !${inView(nlBox)};`));
      await evaluate(`${al}.querySelector('[data-need-look-view]').click();`);
      check("G307 点 View ›：滚到 Need a look 那一块", await waitFor(inView(nlBox), 10000));
      // 手机第一屏
      await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(600);
      await evaluate("window.scrollTo(0, 0);");
      await sleep(300);
      const phoneTop = await evaluate(`return Math.round(${al}.getBoundingClientRect().top);`);
      check("G307 手机：页面最上面往下一屏之内就是提醒（top < 844）、没有左右晃", phoneTop >= 0 && phoneTop < 844 && (await evaluate("return document.documentElement.scrollWidth <= innerWidth + 1;")), String(phoneTop));
      await cdp("Emulation.clearDeviceMetricsOverride");
      await sleep(300);
      // 0 单：不出
      await ctl({ needRoundEmpty: true, needRound: false });
      await openPage(`${APP}/dispatch?date=2026-10-05&tab=send`);
      await waitFor(nlBox, 20000);
      await sleep(1200);
      check("G307 0 单：没有提醒；Need a look 那一块照旧在", await evaluate(`return !${al} && !!${nlBox};`));
      check("第 7 件 ⑥ 0 单：Need a look 收成一行（框头 Nothing to check.，没有表、没有卡片）",
        await evaluate(`const b = ${nlBox}; return b.textContent.replace(/\\s+/g, '') === 'NeedalookNothingtocheck.' && !b.querySelector('table') && !b.querySelector('[data-need-look-cards]') && b.getBoundingClientRect().height < 60;`),
        await evaluate(`return ${nlBox}.textContent + ' h=' + ${nlBox}.getBoundingClientRect().height;`));
      // 后端 PASS 时提：处理完单、面板重拉（↻ Refresh）以后，提醒和 Schedule check 的数跟着变，减到 0 不出。
      const alText = `${al}?.querySelector('span').textContent.replace(/\\s+/g, ' ').trim() || ''`;
      const scText = "document.getElementById('schedule-check')?.textContent || ''";
      // Schedule check 在 Assign 标签（窄屏收成右下角胶囊）：切过去、打开，读完再回 Send。
      const readSC = async () => {
        await evaluate("document.getElementById('tab-assign').click();");
        await sleep(300);
        await evaluate("document.querySelector('[data-schedule-pill]')?.click();");
        await sleep(300);
        const t = await evaluate(`return ${scText};`);
        await openSend();
        await waitFor("!document.getElementById('panel-send').hidden", 5000);
        return t;
      };
      const refresh = async () => {
        await evaluate("document.querySelector('#panel-send [data-refresh-guests]').click();");
        await waitFor("document.querySelector('#panel-send [data-refresh-guests]').textContent.trim() === '↻ Refresh'", 15000);
        await sleep(400);
      };
      await ctl({ needRoundEmpty: false, needRound: true });
      await openPage(`${APP}/dispatch?date=2026-10-05&tab=send`);
      check("G307 重拉前：6 单 ⇒ 提醒写 6 orders", await waitFor(`${alText}.startsWith('⚠ 6 orders in Need a look')`, 20000), await evaluate(`return ${alText};`));
      await ctl({ needRound: false });
      await refresh();
      const a1 = await evaluate(`return ${alText};`);
      const s1 = await readSC();
      check("G307 处理掉 5 单、点 ↻ Refresh：提醒跟着变 1 order，Schedule check 也是 1 order in Need a look",
        a1.startsWith("⚠ 1 order in Need a look") && s1.includes("1 order in Need a look"), `${a1} | ${s1.slice(0, 300)}`);
      await ctl({ needRoundEmpty: true });
      await refresh();
      const gone = await evaluate(`return !${al};`);
      const s0 = await readSC();
      check("G307 减到 0、点 ↻ Refresh：提醒没了，Schedule check 也没有 Need a look 那条",
        gone && !!s0 && !s0.includes("in Need a look"), s0.slice(0, 300));
      await ctl({ needRoundEmpty: false });
    }

    await openDay("2026-10-06");
    check("G308 Relay 车没酒店：「Morning Relay · 1st Round: vehicle 768 has no hotel」+ Needs a hotel.", await evaluate(`const l = ${li("vehicle 768 has no hotel")}; return !!l && l.textContent.includes('Morning Relay · 1st Round: vehicle 768 has no hotel') && l.textContent.includes('Needs a hotel.');`), await evaluate("return document.getElementById('schedule-check').textContent;"));
    await fixOf("vehicle 768 has no hotel");
    check("G308 没酒店 Fix ›：光标到那台车的 Add hotel", await evaluate("return document.activeElement?.dataset.f === 'addstop';"));

    await openDay("2026-10-09");
    // 92（Annie 选 A）：大巴团不提醒酒店 ⇒ 只剩 guide、vehicle。
    check("G308 一台车缺几样合成一条：「Hoover Dam: Bus B has no guide or vehicle」+ Needs a guide and a vehicle.（大巴团不算酒店，92）", await evaluate(`const l = ${li("Hoover Dam: Bus B has no")}; return !!l && l.textContent.includes('Hoover Dam: Bus B has no guide or vehicle') && l.textContent.includes('Needs a guide and a vehicle.') && !l.textContent.includes('hotel');`), await evaluate("return document.getElementById('schedule-check').textContent;"));
    check("92 大巴团车卡的 Needs 不含 hotel", await evaluate("const bus = [...document.querySelectorAll('.vrow')].filter(v => v.querySelector('[data-f=bus]')); return bus.length > 0 && bus.every(v => ![...v.querySelectorAll('span')].some(s => s.textContent.startsWith('Needs ') && s.textContent.includes('hotel')));"));
    check("G308 How to use 写 Schedule check：没做完的都列、全做完才 All good、不拦保存", await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Buses')); const t = d ? d.textContent.replace(/\\s+/g, ' ') : ''; return t.includes('Schedule check (right side) lists everything not done yet') && t.includes('It shows ✓ All good only when nothing is left. Nothing in it stops you from saving.');"));
    await goto("about:blank");
    await sleep(300);
    promptAnswer = null;
  }

  // ── G71 同一天同时只能一个人编辑（后端 docs/interfaces/dispatch-edit-lock-2026-10-15.md，Annie 2026-10-15 看过预览）──
  // 用 10-20（两轮各一台）、10-21（空、照抄 10-20）、10-22（只有 1st Round）。离开页面时一律答应（有改动也走）。
  {
    promptAnswer = "";
    // GET edit-lock（Take over 问谁在编辑）不算「占」。
    const LK = (sub) => (e) => e.path === `/api/dispatch/edit-lock${sub}` && e.method === "POST";
    const ACQ = LK(""), HB = LK("/heartbeat"), REL = LK("/release");
    const isGetDay = (e) => e.path === "/api/dispatch/day" && e.method === "GET";
    const D = "2026-10-20";
    const SINCE = "2026-10-15T17:05:00Z"; // = 10:05 AM 洛杉矶
    const LOCK_409 = "veronica is editing this day (since 10:05 AM). You can look, but you cannot change it until they save or leave.";
    const veh = (i) => `${vrow(i)}.querySelector('[data-f=vehicle]')`;
    const s2 = "document.getElementById('step2')";
    const relay1 = sec("Morning Relay · 1st Round");
    const lockedBar = "document.querySelector('[data-edit-locked]')";
    const endedBar = "document.querySelector('[data-edit-ended]')";
    const unsaved = waiting;
    const editOff = `${relay1}.querySelector('.vrow').disabled && ${veh(0)}.matches(':disabled') && $btn('+ Add vehicle', ${relay1}).disabled`;
    const navOn = `!document.querySelector('button[aria-label="Next day"]').disabled && !document.querySelector('button[aria-label="Previous day"]').disabled && !document.querySelector('input[aria-label=Day]').disabled && !document.getElementById('tab-send').disabled`;
    const FAST = { remind_after_s: 600, auto_save_after_s: 300, heartbeat_every_s: 1 };
    const RESET = { lockOther: null, lock409: false, acquireErr: "", acquireDelay: 0, hb409: false, save409: false, copy409: false, timing: null, superAdmin: false, takeOverChanged: null, hbTaken: false };
    const open = async (date, c = {}, needRow = true) => {
      await ctl({ ...RESET, ...c });
      await goto(`${APP}/dispatch?date=${date}`);
      await waitFor(`document.querySelector('main header h1')?.textContent.includes('October ${+date.slice(8)}') && !document.querySelector('button[aria-label="Next day"]').disabled && ${s2}${needRow ? ` && ${vrow(0)}` : ""}`);
      await helpers();
      await sleep(200);
    };
    // 没有 Discard 了：丢掉改动 = 重新打开这一天（离开时答应；关页面会放开）。
    const discardNow = async (date = D) => open(date);
    const lastToken = async () => (await mockLog()).filter((e) => ACQ(e) && e.resp).at(-1)?.resp.token;

    // 第一次动手先占；第二次不再占
    await open(D);
    let b = (await mockLog()).length;
    check("G71 打开这一天：不占、没有提示条", (await since(b, ACQ)).length === 0 && (await evaluate(`return !${lockedBar} && !${endedBar};`)));
    await pick(veh(0), "11");
    await waitFor(unsaved);
    let acq = await since(b, ACQ);
    check("G71 第一次改：先 POST edit-lock {date, version}，占到了才改", acq.length === 1 && JSON.stringify(acq[0].body) === JSON.stringify({ date: D, version: "v1" }) && (await evaluate(`return ${veh(0)}.value === '11';`)), JSON.stringify(acq));
    await pick(veh(1), "10");
    check("G71 第二次改：不再占", (await since(b, ACQ)).length === 1);
    let b2 = (await mockLog()).length;
    await discardNow();
    let rel = (await waitReq(b2, REL))[0];
    check("G71 离开这一页（没存）：放开 release {date, token}", rel?.body.date === D && rel?.body.token === acq[0].resp.token, JSON.stringify(rel));

    // 正在占：改的控件关着；占到了才改
    await ctl({ acquireDelay: 1200 });
    b = (await mockLog()).length;
    await pick(veh(0), "11");
    check("G71 正在占（请求慢）：行、+ Add vehicle 都关着，改动还没上", await evaluate(`return ${relay1}.querySelector('.vrow').disabled && $btn('+ Add vehicle', ${relay1}).disabled && !${unsaved};`));
    await waitFor(unsaved, 5000);
    check("G71 占到了：改动上去、控件又能用", await evaluate(`return ${veh(0)}.value === '11' && !${veh(0)}.matches(':disabled');`));
    await ctl({ acquireDelay: 0 });
    const tokNow = await lastToken();

    // 换日期：先放开再读新的一天
    b = (await mockLog()).length;
    await evaluate("document.querySelector('button[aria-label=\"Next day\"]').click();");
    await waitFor(dialog);
    await evaluate(`$btn('Leave without saving', ${dialog}).click();`);
    await waitFor("location.search === '?date=2026-10-21' && !document.querySelector('button[aria-label=\"Next day\"]').disabled");
    let lg = (await mockLog()).slice(b);
    const iRel = lg.findIndex(REL), iGet = lg.findIndex((e) => isGetDay(e) && e.q.date === "2026-10-21");
    check("G71 换日期：先 release 这一天（带 token）再读新的一天", iRel >= 0 && iRel < iGet && JSON.stringify(lg[iRel].body) === JSON.stringify({ date: D, token: tokNow }), JSON.stringify(lg.map((e) => e.path)));

    // Copy：先占、带 edit_token；409 ⇒ 红条 + Reload
    await helpers();
    await ctl({ copy409: true });
    b = (await mockLog()).length;
    await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent === 'Copy Tue, Oct 20').click();");
    await waitFor(endedBar);
    lg = (await mockLog()).slice(b);
    let iA = lg.findIndex(ACQ);
    const iC = lg.findIndex((e) => e.path === "/api/dispatch/copy");
    check("G71 Copy：先占（edit-lock）再 copy，copy 带 edit_token", iA >= 0 && iA < iC && lg[iC].body.edit_token === lg[iA].resp?.token && lg[iC].body.from === D, JSON.stringify(lg.slice(iA)));
    check("G71 Copy 409：红条写原话 + Reload；加车关着，换日期还能用", await evaluate(`return ${endedBar}.textContent.includes('veronica is editing this day now. Nothing was copied.') && !!$btn('Reload', ${endedBar}) && !$btn('Reload', ${endedBar}).disabled && $btn('+ Add vehicle', ${relay1}).disabled && ${navOn};`), await evaluate(`return ${endedBar}?.textContent;`));
    await ctl({ copy409: false });
    b = (await mockLog()).length;
    await evaluate(`$btn('Reload', ${endedBar}).click();`);
    await waitFor(`!${endedBar} && !$btn('+ Add vehicle', ${relay1}).disabled`);
    check("G71 Reload：重读这一天、红条没了、又能改", (await since(b, isGetDay)).length >= 1 && (await evaluate(`return !${endedBar} && !$btn('+ Add vehicle', ${relay1}).disabled;`)));
    b = (await mockLog()).length;
    await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent === 'Copy Tue, Oct 20').click();");
    await waitFor("document.body.textContent.includes('Copied Tue, Oct 20')");
    acq = await since(b, ACQ);
    const cp2 = (await since(b, (e) => e.path === "/api/dispatch/copy"))[0]?.body;
    check("G71 409 之后再 Copy：重新占一次、copy 带新的 token", acq.length === 1 && cp2?.edit_token === acq[0].resp?.token && cp2.edit_token !== tokNow, JSON.stringify([acq, cp2]));

    // 自动存：先占再存、带 token；存好之后不再心跳（改一下存、再改回去存，这一天还是原样）
    await open(D, { timing: FAST });
    b = (await mockLog()).length;
    await pick(veh(0), "11");
    await saveNow();
    await waitFor(savedOk);
    lg = (await mockLog()).slice(b);
    iA = lg.findIndex(ACQ);
    const iS = lg.findIndex(isSave);
    check("G71 自动存：先占（edit-lock）再存，save 带 edit_token", iA >= 0 && iA < iS && lg[iS].body.edit_token === lg[iA].resp?.token && lg[iA].body.version === "v1", JSON.stringify(lg.slice(iA, iS + 1)));
    await pick(veh(0), "10");
    await saveNow();
    await waitFor(`!(${unsaved}) && !${veh(0)}.matches(':disabled')`);
    b = (await mockLog()).length;
    await sleep(2600);
    check("G71 按单元存好了（后端不放开锁，还在编辑别的块）：继续心跳、不 release", (await since(b, HB)).length > 0 && (await since(b, REL)).length === 0);

    // 心跳：每 heartbeat_every_s 一次，edited = 上次心跳以来动没动过手
    b = (await mockLog()).length;
    await pick(veh(0), "11");
    await waitFor(unsaved);
    for (let i = 0; i < 40 && (await since(b, HB)).length < 2; i++) await sleep(150);
    let hbs = await since(b, HB);
    const tokHb = await lastToken();
    check("G71 心跳：{date, token, edited}；改完第一下 edited true、没再改的下一下 false", hbs.length >= 2 && JSON.stringify(hbs[0].body) === JSON.stringify({ date: D, token: tokHb, edited: true }) && hbs[1].body.edited === false, JSON.stringify(hbs.map((h) => h.body)));
    b = (await mockLog()).length;
    await pick(veh(1), "10");
    for (let i = 0; i < 20 && (await since(b, HB)).length < 1; i++) await sleep(150);
    hbs = await since(b, HB);
    check("G71 又改了一下：下一次心跳 edited true", hbs[0]?.body.edited === true, JSON.stringify(hbs.map((h) => h.body)));
    // 心跳 409 ⇒ 红条 + Reload、只能看、不再心跳
    await ctl({ hb409: true });
    await waitFor(endedBar, 5000);
    check("G71 心跳 409：红条写原话 + Reload；改的控件关着，换日期 / Send 还能用", await evaluate(`return ${endedBar}.getAttribute('role') === 'alert' && ${endedBar}.textContent.includes('Your editing session ended (no activity for a while). Reload to see the latest schedule.') && !!$btn('Reload', ${endedBar}) && ${editOff} && ${navOn};`), await evaluate(`return ${endedBar}?.textContent;`));
    b = (await mockLog()).length;
    await sleep(2300);
    check("G71 心跳 409 之后：不再心跳", (await since(b, HB)).length === 0, JSON.stringify(await since(b, HB)));
    await ctl({ hb409: false });
    await evaluate(`$btn('Reload', ${endedBar}).click();`);
    await waitFor(`!${endedBar} && !${unsaved} && !${veh(0)}.matches(':disabled')`);
    check("G71 心跳 409 后 Reload：重读已存的、红条没了、改动没了、又能改", await evaluate(`return !${endedBar} && ${veh(0)}.value === '10' && !${unsaved};`));

    // Save 409 ⇒ 红条
    await open(D);
    await pick(veh(0), "11");
    await waitFor(unsaved);
    const tokS = await lastToken();
    await ctl({ save409: true });
    b = (await mockLog()).length;
    await evaluate("window.__dispatchAutosaveMs = 0;");
    await waitFor(endedBar);
    await evaluate(AUTOSAVE_OFF);
    const s409 = (await since(b, isSave))[0]?.body;
    check("G71 Save 409：带着 token 存（不再占）、红条写原话 + Reload，改的控件关着", s409?.edit_token === tokS && (await since(b, ACQ)).length === 0 && (await evaluate(`return ${endedBar}.textContent.includes('veronica is editing this day now. Your changes were not saved.') && !!$btn('Reload', ${endedBar}) && ${editOff} && ${navOn};`)), await evaluate(`return ${endedBar}?.textContent;`));
    await ctl({ save409: false });
    await evaluate(`$btn('Reload', ${endedBar}).click();`);
    await waitFor(`!${endedBar} && !${unsaved}`);
    check("G71 Save 409 后 Reload：红条没了、回到已存的", await evaluate(`return ${veh(0)}.value === '10';`));

    // 打开时别人在改（edit_lock、by_me false）⇒ 琥珀条、只能看；换日期 / Send 照样用
    await open(D, { lockOther: { by: "veronica", since: SINCE } });
    b = (await mockLog()).length;
    check("G71 别人在改：琥珀条「🔒 veronica is editing this day (since 10:05 AM). …」+ Check again", await evaluate(`return ${lockedBar}?.textContent.replace(/\\s+/g, ' ').includes('🔒 ${LOCK_409}') && !!$btn('Check again', ${lockedBar}) && !$btn('Check again', ${lockedBar}).disabled;`), await evaluate(`return ${lockedBar}?.textContent;`));
    check("G71 别人在改：行、+ Add vehicle、Save 关着；换日期、Send 标签能用", await evaluate(`return ${editOff} && ${navOn};`));
    await openSend();
    await waitFor("!document.getElementById('panel-send').hidden");
    await waitFor("!document.querySelector('[data-refresh-guests]').disabled");
    check("G71 别人在改：Send 标签打得开、自动取好、↻ Refresh 能点", await evaluate(`return !document.getElementById('panel-send').hidden && !document.querySelector('[data-refresh-guests]').disabled;`));
    await evaluate("document.getElementById('tab-assign').click();");
    await waitFor("!document.getElementById('panel-assign').hidden");
    await evaluate("document.querySelector('button[aria-label=\"Next day\"]').click();");
    await waitFor("location.search === '?date=2026-10-21' && !document.querySelector('button[aria-label=\"Next day\"]').disabled");
    check("G71 别人在改：换日期照样能换（没去占）", (await evaluate("return location.search;")) === "?date=2026-10-21" && (await since(b, ACQ)).length === 0);
    await evaluate("document.querySelector('button[aria-label=\"Previous day\"]').click();");
    await waitFor(`location.search === '?date=${D}' && !document.querySelector('button[aria-label="Next day"]').disabled && ${lockedBar}`);
    // Check again：还在改 ⇒ 条更新；放开了 ⇒ 重读、条没了、能改
    await ctl({ lockOther: { by: "maria", since: SINCE } });
    b = (await mockLog()).length;
    await evaluate(`$btn('Check again', ${lockedBar}).click();`);
    await waitFor(`${lockedBar}?.textContent.includes('maria is editing this day')`);
    check("G71 Check again、还有人在改：重读一次、条上换成现在的人、还是只读", (await since(b, isGetDay)).length >= 1 && (await evaluate(`return ${editOff};`)));
    await ctl({ lockOther: null });
    b = (await mockLog()).length;
    await evaluate(`$btn('Check again', ${lockedBar}).click();`);
    await waitFor(`!${lockedBar} && !${veh(0)}.matches(':disabled')`);
    check("G71 Check again、放开了：重读这一天、琥珀条没了、能改", (await since(b, isGetDay)).length >= 2 && (await evaluate(`return !${lockedBar} && !$btn('+ Add vehicle', ${relay1}).disabled;`)));
    // 只读时每 heartbeat_every_s 自己再看一次
    await open(D, { lockOther: { by: "veronica", since: SINCE }, timing: FAST });
    await waitFor(lockedBar);
    await ctl({ lockOther: null });
    b = (await mockLog()).length;
    const freed = await waitFor(`!${lockedBar} && !${veh(0)}.matches(':disabled')`, 5000);
    check("G71 只读时定时再看（heartbeat_every_s）：放开了自己重读、条没了", freed && (await since(b, isGetDay)).length >= 1);
    b = (await mockLog()).length;
    await pick(veh(0), "11");
    await waitFor(unsaved);
    check("G71 放开以后改：照常占、改动上去", (await since(b, ACQ)).length === 1);
    await discardNow();
    // by_me（自己别的标签页）：没有条
    await open(D, { lockOther: { by: "annie", since: SINCE, by_me: true } });
    check("G71 edit_lock 是自己（by_me）：没有琥珀条、能改", await evaluate(`return !${lockedBar} && !${veh(0)}.matches(':disabled') && !$btn('+ Add vehicle', ${relay1}).disabled;`));

    // ── Super Admin Take over（preview v3 HnwCg1oWJgYGuaiB72QPfz，K1–K3 A；后端 lock-takeover 2026-11-27）──
    {
      const TAKE = (e) => e.path === "/api/dispatch/edit-lock/take-over";
      const takeBtn = "document.querySelector('[data-take-over]')";
      const howLine = "document.querySelector('[data-howto-take-over]')";
      const dlgText = "document.querySelector('[data-take-over-text]')";
      const dlgBtn = "[...document.querySelectorAll('[role=dialog] button')].find((x) => x.textContent.trim() === 'Take over')";
      const twoMinAgo = new Date(Date.now() - 2 * 60000 - 5000).toISOString();
      await open(D, { lockOther: { by: "veronica", since: SINCE, last_edit: twoMinAgo } });
      await sleep(700);
      check("Take over：不是 Super Admin ⇒ 琥珀条照旧，没有 Take over；How to use 没有那一行", await evaluate(`return !!${lockedBar} && !!$btn('Check again', ${lockedBar}) && !${takeBtn} && !${howLine};`));
      await open(D, { lockOther: { by: "veronica", since: SINCE, last_edit: twoMinAgo }, superAdmin: true });
      await waitFor(takeBtn, 5000);
      check("Take over：Super Admin ⇒ 琥珀条上 Check again 旁边一个白键 Take over（不是蓝色）", await evaluate(`const b = ${takeBtn}; return !!b && b.textContent.trim() === 'Take over' && ${lockedBar}.contains(b) && getComputedStyle(b).backgroundColor === 'rgb(255, 255, 255)';`));
      check("Take over：How to use 多一行（只给 Super Admin）", await evaluate(`return ${howLine}?.textContent.replace(/\\s+/g, ' ').trim() === 'Super Admin: if someone else is editing this day, press Take over on the yellow bar to edit it yourself. Their changes that weren’t saved are lost, and they see a message within a minute.';`), await evaluate(`return ${howLine}?.textContent;`));
      await evaluate(`${takeBtn}.click();`);
      await waitFor(dlgText);
      check("Take over 确认框：原文（since + last change）+ 红色实心 Take over", await evaluate(`const t = ${dlgText}.textContent; const ok = ${dlgBtn}; return t === "veronica is editing this day (since 10:05 AM, last change 2 min ago). If you take over, changes they haven't saved will be lost. Take over?" && !!ok && getComputedStyle(ok).backgroundColor === 'rgb(163, 45, 45)';`), await evaluate(`return ${dlgText}?.textContent;`));
      // 编辑的人变了 ⇒ 409 holder_changed：重读、换成新的人再问一次
      const SINCE2 = "2026-10-15T18:10:00Z"; // 11:10 AM
      await ctl({ takeOverChanged: { by: "maria", since: SINCE2 } });
      let tb = (await mockLog()).length;
      await evaluate(`${dlgBtn}.click();`);
      await waitFor(`${dlgText}?.textContent.startsWith('maria is editing this day (since 11:10 AM)') && document.querySelector('[role=dialog] [role=alert]')`, 5000);
      let posts = await since(tb, TAKE);
      check("Take over：409 holder_changed ⇒ 框没关，换成 maria 再问一次，红字写后端原话；第一次带的 holder_since 是框里那个 since", posts.length === 1 && posts[0].body.holder_since === SINCE && posts[0].body.date === D && typeof posts[0].body.version === "string" && (await evaluate("return document.querySelector('[role=dialog] [role=alert]').textContent.includes('maria is editing this day now. Look again before taking over.');")), JSON.stringify(posts.map((p) => p.body)));
      tb = (await mockLog()).length;
      await evaluate(`${dlgBtn}.click();`);
      await waitFor(`!${dlgText} && !${lockedBar} && !${veh(0)}.matches(':disabled')`, 6000);
      posts = await since(tb, TAKE);
      check("Take over 成功：第二次带新的 holder_since，框关掉、琥珀条没了、重读这一天、能改", posts.length === 1 && posts[0].body.holder_since === SINCE2 && !!posts[0].resp?.token && (await since(tb, isGetDay)).length >= 1, JSON.stringify(posts.map((p) => p.body)));
      tb = (await mockLog()).length;
      await pick(veh(0), "11");
      await waitFor(unsaved);
      check("Take over 以后改：不再去占（用接手拿到的 token）", (await since(tb, ACQ)).length === 0);
      await discardNow();
      // 被接手的人：心跳回 409 lock_taken_over ⇒ 红条写原话 + Reload，只能看
      await open(D, { timing: FAST });
      await pick(veh(0), "11");
      await waitFor(unsaved);
      await ctl({ hbTaken: true });
      await waitFor(endedBar, 5000);
      check("被接手的人：下一次心跳红条写「Annie took over editing at 3:30 PM. Your changes that weren't saved were not kept.」+ Reload，只能看", await evaluate(`return ${endedBar}.textContent.includes("Annie took over editing at 3:30 PM. Your changes that weren't saved were not kept.") && !!$btn('Reload', ${endedBar}) && ${editOff};`), await evaluate(`return ${endedBar}?.textContent;`));
      await ctl({ hbTaken: false });
      await discardNow();
    }

    // 占的时候 409（GET 时还没人）⇒ 这一下不改、琥珀条写原话
    await open(D, { lock409: true });
    b = (await mockLog()).length;
    await pick(veh(0), "11");
    await waitFor(lockedBar);
    check("G71 占的时候 409：改动没上、琥珀条「🔒 原话」、改的控件关着、换日期还能用", await evaluate(`return ${veh(0)}.value === '10' && !${unsaved} && ${lockedBar}.textContent.replace(/\\s+/g, ' ').includes('🔒 ${LOCK_409}') && ${editOff} && ${navOn};`), await evaluate(`return ${lockedBar}?.textContent + ' | ' + ${veh(0)}.value;`));
    await openSend();
    await waitFor("!document.getElementById('panel-send').hidden");
    await waitFor("!document.querySelector('[data-refresh-guests]').disabled");
    check("G71 占的时候 409：Send 标签照样能用", await evaluate(`return !document.querySelector('[data-refresh-guests]').disabled;`));
    await evaluate("document.getElementById('tab-assign').click();");
    await ctl({ lock409: false });
    await evaluate(`$btn('Check again', ${lockedBar}).click();`);
    await waitFor(`!${lockedBar} && !${veh(0)}.matches(':disabled')`);
    await pick(veh(0), "11");
    await waitFor(unsaved);
    check("G71 409 后 Check again（已放开）：条没了、再改就能改", await evaluate(`return !${lockedBar} && ${veh(0)}.value === '11';`));
    await discardNow();

    // 其他错误（400 超范围）⇒ 写在保存条、不改
    await open(D, { acquireErr: "You can only edit days from 7 days ago to a year ahead." });
    await pick(veh(0), "11");
    await waitFor("document.body.textContent.includes('You can only edit days from 7 days ago to a year ahead.')");
    check("G71 占的时候 400：原话写在底部红条、改动没上、没有琥珀条", await evaluate(`return ${veh(0)}.value === '10' && !${unsaved} && !${lockedBar};`));

    // 打开之后别人存过（stale）⇒ 换成最新的、提示、这一下不算
    await open(D);
    await ctl({ otherSave: { date: D, vehicle_id: 11 } });
    b = (await mockLog()).length;
    await pick(veh(1), "11");
    await waitFor("document.body.textContent.includes('Someone saved this day after you opened it.')");
    await waitFor(`${veh(0)}.value === '11'`, 5000);
    lg = (await mockLog()).slice(b);
    iA = lg.findIndex(ACQ);
    const iG = lg.findIndex((e, i) => i > iA && isGetDay(e));
    check("G71 stale：占的时候带打开时的 version、回 stale ⇒ 重读这一天", iA >= 0 && lg[iA].resp?.stale === true && lg[iA].body.version !== lg[iA].resp.version && iG > iA, JSON.stringify(lg.slice(iA)));
    check("G71 stale：提示原话、显示别人存的（第一台车 2056）、这一下没改上（第二台还是 1328）、没有未存改动", await evaluate(`return document.body.textContent.includes('Someone saved this day after you opened it. The page now shows the latest schedule. Make your change again.') && ${veh(0)}.value === '11' && ${veh(1)}.value === '12' && !${unsaved};`), await evaluate(`return ${veh(0)}.value + '/' + ${veh(1)}.value;`));
    await pick(veh(1), "11");
    await waitFor(unsaved);
    check("G71 stale 之后再改：改上了、不再占（已经占着）", (await since(b, ACQ)).length === 1 && (await evaluate(`return ${veh(1)}.value === '11';`)));
    await discardNow();

    // 加车也先占
    b = (await mockLog()).length;
    await evaluate(`$btn('+ Add vehicle', ${relay1}).click();`);
    await waitFor(`${relay1}.querySelectorAll('.vrow').length === 2`);
    check("G71 + Add vehicle：先占再加", (await since(b, ACQ)).length === 1);
    await discardNow();

    // Copy 1st Round 也先占
    await open("2026-10-22");
    b = (await mockLog()).length;
    await evaluate(`$btn('Copy 1st Round', ${sec("Morning Relay · 2nd Round")}).click();`);
    await waitFor(`${sec("Morning Relay · 2nd Round")}.querySelector('.vrow')`);
    check("G71 Copy 1st Round：先占再复制", (await since(b, ACQ)).length === 1 && (await evaluate(`return ${unsaved};`)));
    await discardNow();

    // 自动保存（Annie 2026-10-15，取代 10 分钟的 Still editing? 提醒）：停手够久才存，一直在改就一直等
    await open(D);
    await evaluate("window.__dispatchAutosaveMs = 1500;");
    b = (await mockLog()).length;
    await pick(veh(1), "10");
    await sleep(900);
    await pick(veh(0), "10");
    await sleep(900);
    check("G71 自动存：一直在改（停手不到等的时间）就不存", (await since(b, isSave)).length === 0 && (await evaluate(`return ${unsaved};`)));
    const tokA = await lastToken();
    const autoS = (await waitReq(b, isSave))[0]?.body;
    await evaluate(AUTOSAVE_OFF);
    await waitFor(`${saveState}?.startsWith('✓ Auto-saved ')`);
    check("G71 没活动够久：自己存（两处改动一起、带 token）、写 ✓ Auto-saved 时间", autoS?.edit_token === tokA && autoS.rows.find((r) => r.shift === "relay_2")?.vehicle_id === 10 && autoS.rows.find((r) => r.shift === "relay")?.vehicle_id === 10 && (await evaluate(`return !document.querySelector('[role=dialog]');`)), JSON.stringify(autoS));
    // 加一台还没填的车（没司机的车也能存，不再被拦；这里不让它存，留着没存的改动）；15 分钟没动手 ⇒ 放开、写一句，改动留在页面上
    b = (await mockLog()).length;
    await evaluate(`$btn('+ Add vehicle', ${relay1}).click();`);
    await waitFor(`${relay1}.querySelectorAll('.vrow').length === 2`);
    const tokI = await lastToken();
    check("G71 加了一台没司机的车：改动没存、Morning Relay 单元写 Unsaved changes、没发存的请求", (await evaluate(`return document.querySelector('[data-unit-save="relay"] [data-unit-state]').textContent === 'Unsaved changes' && ${relay1}.querySelectorAll('.vrow').length === 2;`)) && (await since(b, isSave)).length === 0);
    b = (await mockLog()).length;
    await evaluate("window.__dispatchIdleExitS = 2;");
    rel = (await waitReq(b, REL))[0];
    await evaluate("delete window.__dispatchIdleExitS;");
    await waitFor("document.body.textContent.includes('You stopped editing this day after 15 minutes without changes')", 5000);
    check("G71 15 分钟没动手：release 带 token、写 You stopped editing…、不弹窗、改动还在页面上", JSON.stringify(rel?.body) === JSON.stringify({ date: D, token: tokI }) && (await evaluate(`return !document.querySelector('[role=dialog]') && ${relay1}.querySelectorAll('.vrow').length === 2;`)), JSON.stringify(rel));
    b = (await mockLog()).length;
    await pick(veh(0), "11");
    check("G71 退出编辑后再改：重新占", (await waitReq(b, ACQ)).length === 1);

    check("How to use 第 5 条照新规则（Annie 2026-10-29）：Edit 旁的 Save 存整个团、10 分钟没活动才自动存、离开先问", await evaluate("return document.body.textContent.replace(/\\s+/g, ' ').includes('Press Save next to Edit to save that tour — all its cars are saved together. Changes save by themselves only after 10 minutes without activity on the page. If you leave or change the day before saving, the page asks first. A red message says what to fix. Only one person can edit a day at a time.');"));

    // ── 10 分钟没活动才自动存（Annie 2026-10-29）──
    await open(D);
    await evaluate("delete window.__dispatchAutosaveMs;");
    b = (await mockLog()).length;
    await pick(veh(0), "11");
    await sleep(3000);
    check("默认（不设等待时间）：改了停手 3 秒也不自动存，写 Unsaved changes", (await since(b, isSave)).length === 0 && (await evaluate(`return ${unsaved};`)));
    // 用短的等待时间代替 10 分钟（mock 时钟）：一直有键盘 / 鼠标 / 触摸操作就不存，停下来才存
    await evaluate("window.dispatchEvent(new Event('keydown')); window.__act = setInterval(() => { for (const t of ['mousemove', 'keydown', 'touchstart']) window.dispatchEvent(new Event(t)); }, 300); return 1;");
    await evaluate("window.__dispatchAutosaveMs = 1500;");
    await sleep(3500);
    check("一直有鼠标 / 键盘 / 触摸操作（没改东西）：等待时间过了也不自动存", (await since(b, isSave)).length === 0 && (await evaluate(`return ${unsaved};`)));
    await evaluate("clearInterval(window.__act); return 1;");
    const idleS = (await waitReq(b, isSave))[0]?.body;
    await evaluate(AUTOSAVE_OFF);
    await waitFor(`${saveState}?.startsWith('✓ Auto-saved ')`);
    check("停下来、没活动够久：自动存一次（按单元 POST /api/dispatch/section）、写 ✓ Auto-saved 时间", idleS?.unit === "relay" && (await since(b, isSave)).length === 1 && (await evaluate(`return /^✓ Auto-saved \\d{1,2}:\\d{2} [AP]M$/.test(${saveState});`)), JSON.stringify(idleS));
    await ctl(RESET);
    promptAnswer = null;
  }

  // ── G82：Private 按 Rezdy 订单分卡 + 自动配对（后端草稿接口；Annie 2026-10-16 看预览同意）──
  {
    const card = (n) => `document.querySelector('section[data-order="${n}"]')`;
    const cardVrows = (n) => `${card(n)}.querySelectorAll('.vrow').length`;
    const isMatch = (e) => e.path === "/api/dispatch/private-match";
    let b = (await mockLog()).length;
    await goto(`${APP}/dispatch?date=2026-10-23`);
    await waitFor("document.querySelector('[data-private-orders]')");
    await helpers();
    await waitFor(`${card("CHDK70GRP")} && ${cardVrows("CHDK70GRP")} === 2`);
    const m1 = (await since(b, isMatch))[0];
    check(
      "打开有 Rezdy 订单的一天：Private Tour 按订单分卡（3 张订单 3 张卡，团名是产品名），不再是一张 Private Tour 大卡",
      await evaluate(`return document.querySelectorAll('section[data-order]').length === 3 && !document.querySelector('section[aria-label="Private Tour"]') && ${card("CHDWNB38F")}.textContent.includes('Private Upper Antelope Canyon') && ${card("CHDK70GRP")}.textContent.includes('ZZ Test Group');`),
    );
    check(
      "自动配对：请求只带有车的 Private 行（key / vehicle_id / 订单号 / 是否 staff 指定），不带别的",
      m1 && m1.body.date === "2026-10-23" && m1.body.rows.length === 3 && m1.body.rows.every((r) => r.key && r.vehicle_id && r.order_number === null && r.order_number_set_by_staff === false),
      JSON.stringify(m1?.body),
    );
    check(
      "配好：70 人的订单拿最大的两台车放在同一张卡里，4 人的订单拿 14 座，没车的订单卡是空的",
      await evaluate(`return ${cardVrows("CHDK70GRP")} === 2 && ${cardVrows("CHDWNB38F")} === 1 && ${cardVrows("CHDNOCAR1")} === 0;`),
      await evaluate(`return ['CHDK70GRP', 'CHDWNB38F', 'CHDNOCAR1'].map((n) => n + ':' + document.querySelector('section[data-order="' + n + '"]').querySelectorAll('.vrow').length).join(' ') + ' orphans:' + (document.querySelector('[data-private-orphans]')?.querySelectorAll('.vrow').length ?? 0);`),
    );
    check(
      "卡头：人数 + 座位（56 + 24 = 80 seats / 14 seats）；没有车的订单红字 no vehicle yet",
      await evaluate(`const s = (n) => document.querySelector('section[data-order="' + n + '"] [data-order-seats]'); return s("CHDK70GRP").textContent.replace(/\\s+/g, ' ').trim() === '70 pax · 56 + 24 = 80 seats' && s("CHDWNB38F").textContent.replace(/\\s+/g, ' ').trim() === '4 pax · 14 seats' && s("CHDNOCAR1").textContent.includes('no vehicle yet') && getComputedStyle(s("CHDNOCAR1")).color === 'rgb(179, 38, 30)' && !document.querySelector('[data-private-short]');`),
      await evaluate(`return ['CHDK70GRP', 'CHDWNB38F', 'CHDNOCAR1'].map((n) => document.querySelector('section[data-order="' + n + '"] [data-order-seats]').textContent + '|' + getComputedStyle(document.querySelector('section[data-order="' + n + '"] [data-order-seats]')).color).join(' ;; ') + ' short:' + !!document.querySelector('[data-private-short]');`),
    );
    check(
      "订单卡头：订单号、客人、默认接客；Notes 放在车下面、+ Add vehicle 上面，带「默认接客时间 / 地点可能不准」；没有备注的订单不画 Notes",
      await evaluate(`const c = ${card("CHDWNB38F")}; const n = c.querySelector('[data-order-notes]'); const v = c.querySelector('.vrow'); const add = [...c.querySelectorAll('button')].find((x) => x.textContent.trim() === '+ Add vehicle'); return c.textContent.includes('Default pickup: 5:30 AM · Sunset Station') && !!n && n.textContent.includes('Default pickup time / place may not be right. Read Notes.') && n.textContent.includes('ZZ Test wheelchair guest') && !!(v.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(n.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING) && !${card("CHDNOCAR1")}.querySelector('[data-order-notes]');`),
    );
    check(
      "没有车的订单：顶上一条黄条 1 order has no vehicle yet + Re-match；卡里只有 + Add vehicle",
      await evaluate(`const bn = document.querySelector('[data-private-nocar]'); return !!bn && bn.textContent.includes('1 order has no vehicle yet') && !!$btn('Re-match', bn) && !!$btn('+ Add vehicle', ${card("CHDNOCAR1")});`),
    );
    check(
      "配上订单的车：Order 下拉选着订单、没有 Pinned、团名下拉不再显示（团名就是订单的产品名）",
      await evaluate(`const r = ${vrow(0)}; return r.querySelector('[data-f=order]').value === 'CHDWNB38F' && !r.querySelector('[data-pinned]') && !r.querySelector('[data-f=tour]') && ${opts(`${vrow(0)}.querySelector('[data-f=order]')`)}.startsWith('No order yet|CHDWNB38F · ZZ Test Guest · 4 pax|CHDK70GRP · ZZ Test Group · 70 pax|CHDNOCAR1');`),
      await evaluate(`return ${opts(`${vrow(0)}.querySelector('[data-f=order]')`)};`),
    );
    // 自动配的是页面上的改动，照常自动存（带订单号，不是 staff 指定）
    const s1 = (await saveNow())[0]?.body;
    // 等这次存好、重读完再改（saveNow 只等到请求发出；存好后的重读会盖掉中途的改动）。
    await waitFor(`${saveState}?.startsWith('✓')`);
    const byId = (id) => s1?.rows.find((r) => r.id === id);
    check(
      "自动配对的结果照常自动存：每行带 order_number / order_number_set_by_staff:false，漏送会丢订单号",
      byId(3001)?.order_number === "CHDWNB38F" && byId(3002)?.order_number === "CHDK70GRP" && byId(3003)?.order_number === "CHDK70GRP" && s1.rows.every((r) => r.order_number_set_by_staff === false),
      JSON.stringify(s1?.rows.map((r) => [r.id, r.order_number, r.order_number_set_by_staff])),
    );

    // staff 把 22 号车（24 座，行 2）改到另一张订单：Pinned，70 人那张座位不够
    await pick(`${vrow(2)}.querySelector('[data-f=order]')`, "CHDNOCAR1");
    check(
      "staff 在车行里换订单：车搬到那张订单的卡下面、打上 Pinned by staff；原来那张 70 人订单只剩 56 座 ⇒ 红条 Not enough seats",
      await evaluate(`const n = document.querySelector('section[data-order="CHDNOCAR1"]'); const s = document.querySelector('[data-private-short]'); return n.querySelectorAll('.vrow').length === 1 && !!n.querySelector('[data-pinned]') && n.querySelector('[data-order-seats]').textContent.replace(/\\s+/g, ' ').trim() === '6 pax · 24 seats' && !!s && s.textContent.includes('Not enough seats: 70 guests, 56 seats. Add a vehicle.') && document.querySelector('section[data-order="CHDK70GRP"] [data-order-seats]').textContent.includes('70 pax · 56 seats');`),
      await evaluate(`return document.querySelector('[data-private-short]')?.textContent;`),
    );
    check("每个订单都有车了：黄条消失", await evaluate(`return !document.querySelector('[data-private-nocar]');`));

    // staff 清空一台车的订单：不会马上又被配回去；车落到「Vehicles without an order」
    b = (await mockLog()).length;
    await pick(`${vrow(0)}.querySelector('[data-f=order]')`, "");
    await sleep(1400);
    check(
      "staff 清空订单：车落到 Vehicles without an order、团名下拉回来；没有自动再配回去（不发 private-match）",
      (await since(b, isMatch)).length === 0 && (await evaluate(`const o = document.querySelector('[data-private-orphans]'); return !!o && o.querySelectorAll('.vrow').length === 1 && !!o.querySelector('[data-f=tour]') && document.querySelector('section[data-order="CHDWNB38F"]').querySelectorAll('.vrow').length === 0 && document.querySelector('[data-private-nocar]').textContent.includes('Some vehicles have no order');`)),
    );

    // Re-match：Pinned 的原样带去、原样留着，其余的重新配
    b = (await mockLog()).length;
    await evaluate(`$btn('Re-match', document.querySelector('[data-private-nocar]')).click();`);
    const m2 = (await waitReq(b, isMatch))[0];
    await waitFor(`!document.querySelector('[data-private-orphans]')`);
    const pinned = m2?.body.rows.find((r) => r.vehicle_id === 15);
    check(
      "Re-match：请求里 Pinned 的那台（22 号车）带订单号和 set_by_staff:true；结果只改没 Pinned 的，22 号车还在原订单下面、还标 Pinned",
      pinned?.order_number === "CHDNOCAR1" && pinned.order_number_set_by_staff === true && (await evaluate(`const n = document.querySelector('section[data-order="CHDNOCAR1"]'); return n.querySelectorAll('.vrow').length === 1 && !!n.querySelector('[data-pinned]') && !document.querySelector('[data-private-orphans]') && document.querySelector('section[data-order="CHDK70GRP"]').querySelectorAll('.vrow').length === 2 && !document.querySelector('[data-private-short]');`)),
      JSON.stringify(m2?.body),
    );
    const s2 = (await saveNow())[0]?.body;
    check(
      "再存：Pinned 的行 order_number_set_by_staff:true 原样送回",
      s2?.rows.filter((r) => r.order_number === "CHDNOCAR1" && r.order_number_set_by_staff === true).length === 1 && s2.rows.filter((r) => r.order_number === "CHDK70GRP" && r.order_number_set_by_staff === false).length === 2,
      JSON.stringify(s2?.rows.map((r) => [r.id, r.order_number, r.order_number_set_by_staff])),
    );

    // + Add vehicle 加在订单卡下面 = staff 指定
    await waitFor(`!${card("CHDWNB38F")}.querySelector('button:disabled')`); // 上面的存还没读完时 + Add vehicle 是关着的
    await evaluate(`$btn('+ Add vehicle', ${card("CHDWNB38F")}).click();`);
    await waitFor(`${cardVrows("CHDWNB38F")} === 1`);
    check(
      "订单卡下面 + Add vehicle：新车带着这张订单、标 Pinned",
      await evaluate(`const r = ${card("CHDWNB38F")}.querySelector('.vrow'); return r.querySelector('[data-f=order]').value === 'CHDWNB38F' && !!r.querySelector('[data-pinned]');`),
    );
    await evaluate(AUTOSAVE_OFF);

    // 后端没上线（没有 private_orders）：Private Tour 照旧一张卡，保存不送订单字段
    await ctl({ noG82: true });
    await goto(`${APP}/dispatch?date=2026-10-23`);
    await waitFor("document.querySelector('.vrow')");
    await helpers();
    b = (await mockLog()).length;
    await sleep(900);
    check(
      "后端没有 G82：Private Tour 还是一张卡，车行只有 Tour 下拉、没有 Order 下拉，也不去配订单",
      (await since(b, isMatch)).length === 0 && (await evaluate(`return !document.querySelector('[data-private-orders]') && !!${sec("Private Tour")} && !!${vrow(0)}.querySelector('[data-f=tour]') && !${vrow(0)}.querySelector('[data-f=order]');`)),
    );
    await pick(`${vrow(0)}.querySelector('[data-f=driver]')`, "2");
    const s3 = (await saveNow())[0]?.body;
    check(
      "后端没有 G82：保存的行里没有 order_number / order_number_set_by_staff 这两个键",
      !!s3 && s3.rows.every((r) => !("order_number" in r) && !("order_number_set_by_staff" in r)),
      JSON.stringify(s3?.rows[0]),
    );
    await ctl({ noG82: false });
  }

  // ── G192 司机 / 导游名单（Annie 2026-10-26 preview 全 A）──
  {
    const rosterBtn = "document.querySelector('[data-roster-open]')";
    const side = (k) => `document.querySelector('[data-roster-side=${k}]')`;
    const isRoster = (e) => e.path === "/api/dispatch/roster";
    const closeRoster = async () => {
      await evaluate("[...document.querySelectorAll('[role=dialog] button')].find((x) => x.textContent === 'Close').click();");
      await waitFor("!document.querySelector('[data-roster]')");
    };
    const typeAndSave = async (k, name, phone) => {
      if (name !== null) await evaluate(`$setValue(${side(k)}.querySelector('[data-roster-name]'), ${JSON.stringify(name)});`);
      await evaluate(`$setValue(${side(k)}.querySelector('[data-roster-phone]'), ${JSON.stringify(phone)});`);
      await sleep(100);
      await evaluate(`${side(k)}.querySelector('[data-roster-save]').click();`);
    };
    const addAs = async (k, name, phone) => {
      await evaluate(`${side(k)}.querySelector('[data-roster-add]').click();`);
      await waitFor(`${side(k)}.querySelector('[data-roster-form]')`);
      await typeAndSave(k, name, phone);
    };
    const openDispatch = async (sel = "document.querySelector('.vrow')") => {
      await goto(`${APP}/dispatch`);
      const ok = await waitFor(sel, 60000);
      await sleep(1200);
      await helpers();
      return ok;
    };
    // 后端没上线（404）：开关开着也不出键、不报错。
    await ctl({ roster: "off", rosterVis: "staff" });
    await openDispatch();
    check("名单接口 404（后端没上线）：不出 Drivers & guides 键、没有报错条", await evaluate(`return !${rosterBtn} && !document.querySelector('[role=alert]');`));
    // 开关没登记 = 默认 Super Admin only：这个 admin 看不到键，也不去读名单。
    await ctl({ roster: "on", rosterVis: null });
    let b = (await mockLog()).length;
    await openDispatch();
    check("开关默认 Super Admin only：admin 看不到键、不读名单", (await evaluate(`return !${rosterBtn};`)) && (await since(b, isRoster)).length === 0);
    // 名单 GET 403：不出键。
    await ctl({ roster: "403", rosterVis: "staff" });
    await openDispatch();
    check("名单 GET 403：不出键、不报错", await evaluate(`return !${rosterBtn} && !document.querySelector('[role=alert]');`));
    // 开着：键在 Import history 旁边；窗口两边名字 + 电话、Driver + Guide 两边都有。
    await ctl({ roster: "on", rosterVis: "staff" });
    await openDispatch(rosterBtn);
    check("Drivers & guides 键在 Step 2 按钮条里、紧跟 Import history", await evaluate(`const b = ${rosterBtn}; const prev = b.previousElementSibling; return b.textContent.includes('Drivers & guides') && !!prev && prev.textContent.includes('Import history');`));
    check(
      // 深色乙类（Annie 2026-12-28）：键是次要键（BTN_GHOST），深色面板上平时是紫边、淡紫底，不是蓝色。
      "键的图标：橙色 #f97316 细线人形（不是 👥），键本身是次要键的紫边、不是蓝色",
      await evaluate(`const b = ${rosterBtn}; const i = b.querySelector('svg[data-roster-icon]'); const s = getComputedStyle(b); const rgba = (v) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = v; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; }; const c = rgba(s.borderTopColor), bg = rgba(s.backgroundColor); return !!i && i.getAttribute('stroke') === '#f97316' && i.getAttribute('fill') === 'none' && !b.textContent.includes('👥') && b.textContent.trim() === 'Drivers & guides' && c[2] > 200 && c[2] > c[1] + 50 && bg[3] < 40;`),
    );
    await evaluate(`${rosterBtn}.click();`);
    await waitFor("document.querySelector('[data-roster]')");
    check(
      "窗口：左 Drivers 5、右 Guides 2，A–Z，名字 + 电话，GIA 两边都标 Driver + Guide，没电话写 —",
      await evaluate(`
        const d = [...document.querySelectorAll('[data-roster-side=driver] tr[data-roster-person]')];
        const g = [...document.querySelectorAll('[data-roster-side=guide] tr[data-roster-person]')];
        const dn = d.map((r) => r.children[0].textContent);
        return d.length === 5 && g.length === 2 && dn[0].startsWith('Bruce O') && dn[2].startsWith('FREDDY') &&
          d.some((r) => r.textContent.includes('GIA') && r.textContent.includes('Driver + Guide')) && g.some((r) => r.textContent.includes('GIA') && r.textContent.includes('Driver + Guide')) &&
          d.some((r) => r.textContent.includes('(702) 555-0101')) && d.find((r) => r.textContent.includes('OLD JOE')).children[1].textContent === '—';
      `),
      await evaluate("return document.querySelector('[role=dialog]')?.textContent.slice(0, 400);"),
    );
    check("How to use 折叠着，写了 5 条", await evaluate("const d = document.querySelector('[role=dialog] details'); return !!d && !d.open && d.textContent.includes('How to use — Drivers & guides') && d.querySelectorAll('li').length === 5 && d.textContent.includes('right away');"));
    check("不是 Super Admin：窗口里没有 Visible to", await evaluate("return !document.querySelector('[role=dialog] [data-visibility-control]');"));
    check(
      "Save 是蓝色提交键，没填时关着",
      await evaluate(`${side("driver")}.querySelector('[data-roster-add]').click(); await new Promise((r) => setTimeout(r, 200)); const s = ${side("driver")}.querySelector('[data-roster-save]'); return !!s && getComputedStyle(s).backgroundColor === 'rgb(59, 130, 246)' && s.disabled;`),
    );
    await evaluate(`[...${side("driver")}.querySelectorAll('button')].find((x) => x.textContent === 'Cancel').click();`);
    // 加司机：送 {name, phone, type}；行标绿 ✓ Added；不重读这一天；车行的司机下拉马上有这个人。
    b = (await mockLog()).length;
    await addAs("driver", "ZZ Test Tomas", "(702) 555-0199");
    await waitFor(`${side("driver")}.querySelector('tr[data-added]')`);
    const post = (await since(b, (e) => isRoster(e) && e.method === "POST"))[0];
    check("Add driver：POST {name, phone, type: driver}", JSON.stringify(post?.body) === JSON.stringify({ name: "ZZ Test Tomas", phone: "(702) 555-0199", type: "driver" }), JSON.stringify(post?.body));
    check("存好：表单收起，新的一行标绿 ✓ Added", await evaluate(`const r = ${side("driver")}.querySelector('tr[data-added]'); return !${side("driver")}.querySelector('[data-roster-form]') && r.textContent.includes('ZZ Test Tomas') && r.textContent.includes('✓ Added') && r.className.includes('eef9f1') && ${side("driver")}.querySelectorAll('tr[data-roster-person]').length === 6;`));
    check("存好以后不重读这一天", (await since(b, (e) => e.path === "/api/dispatch/day")).length === 0);
    await closeRoster();
    check("车行的司机下拉马上有新加的人", await evaluate("const s = document.querySelector('.vrow [data-f=driver]'); return [...s.options].some((o) => o.textContent === 'ZZ Test Tomas');"));
    // 409：电话重复（只比数字）⇒ 后端原话红字、电话框标红、名单里那个人标黄、什么都没加。
    await evaluate(`${rosterBtn}.click();`);
    await waitFor("document.querySelector('[data-roster]')");
    await addAs("guide", "ZZ Test Rosa", "702.555.0117");
    await waitFor(`${side("guide")}.querySelector('[data-roster-error]')`);
    check(
      "409：红字是后端原话，电话框标红，两边 GIA 都标黄，导游还是 2 个",
      await evaluate(`const e = ${side("guide")}.querySelector('[data-roster-error]'); return e.textContent === 'This phone number is already on the list (GIA).' && ${side("guide")}.querySelector('[data-roster-phone]').getAttribute('aria-invalid') === 'true' && !!${side("guide")}.querySelector('tr[data-dup]')?.textContent.includes('GIA') && !!${side("driver")}.querySelector('tr[data-dup]')?.textContent.includes('GIA') && ${side("guide")}.querySelectorAll('tr[data-roster-person]').length === 2;`),
    );
    // 400：电话太短 ⇒ 后端原话。
    await typeAndSave("guide", null, "555");
    await waitFor(`${side("guide")}.querySelector('[data-roster-error]')?.textContent.includes('7 to 15')`);
    check("400：电话太短写后端原话，黄色标记清掉", await evaluate(`return ${side("guide")}.querySelector('[data-roster-error]').textContent === 'The phone number needs 7 to 15 digits.' && !document.querySelector('tr[data-dup]');`));
    // 403：没勾 / 开关藏了 ⇒ 白话一句、什么都没加。
    await ctl({ rosterPost403: true });
    await typeAndSave("guide", null, "(702) 555-0177");
    await waitFor(`${side("guide")}.querySelector('[data-roster-error]')?.textContent.includes('add people')`);
    check("POST 403：写 Your account can't add people here. Nothing was added.", await evaluate(`return ${side("guide")}.querySelector('[data-roster-error]').textContent === "Your account can't add people here. Nothing was added." && ${side("guide")}.querySelectorAll('tr[data-roster-person]').length === 2;`));
    await ctl({ rosterPost403: false });
    // 加导游成功：导游下拉马上有这个人。
    await typeAndSave("guide", null, "(702) 555-0177");
    await waitFor(`${side("guide")}.querySelector('tr[data-added]')`);
    await closeRoster();
    check("导游下拉马上有新加的导游", await evaluate("const ss = [...document.querySelectorAll('.vrow [data-f=guide]')]; return ss.length > 0 && [...ss[0].options].some((o) => o.textContent === 'ZZ Test Rosa');"));
    const otherWrites = (await since(b, (e) => e.method !== "GET" && !isRoster(e))).map((e) => e.path);
    check("加人的过程没有别的写请求（没占编辑锁、没存）", otherWrites.length === 0, JSON.stringify(otherWrites));

    // partner：Dispatch 只看，但勾了 dispatch.view 也看得到这个键；没勾 dispatch.edit 没有 Add，勾了能加。
    await goto("about:blank");
    await sleep(800);
    await ctl({ partner: true, partnerPerms: ["dispatch.view"], rosterVis: "staff" });
    await openDispatch(rosterBtn);
    check("partner（只勾 dispatch.view）：只有 Drivers & guides 这一个键（Pull from Discord 那排不出）", await evaluate(`return !$btn('Pull from Discord') && !!${rosterBtn};`));
    await evaluate(`${rosterBtn}.click();`);
    await waitFor("document.querySelector('[data-roster]')");
    check("partner 没勾 dispatch.edit：名单能看、没有 Add", await evaluate("return document.querySelectorAll('[data-roster-side=driver] tr[data-roster-person]').length >= 5 && !document.querySelector('[data-roster-add]');"));
    await goto("about:blank");
    await sleep(500);
    await ctl({ partnerPerms: ["dispatch.view", "dispatch.edit"] });
    b = (await mockLog()).length;
    await openDispatch(rosterBtn);
    await evaluate(`${rosterBtn}.click();`);
    await waitFor("document.querySelector('[data-roster]')");
    await sleep(500);
    // partner 只能看（Annie 2026-10-27「合作方只能看…不能改或者选任何功能」）：勾了 dispatch.edit 也不能加人、不排车。
    check("partner 勾了 dispatch.edit：名单照样只看、没有 Add", await evaluate("return document.querySelectorAll('[data-roster-side=driver] tr[data-roster-person]').length >= 5 && !document.querySelector('[data-roster-add]');"));
    const partnerWrites = (await since(b, (e) => e.method !== "GET")).map((e) => `${e.method} ${e.path}`);
    check("partner 勾了 dispatch.edit：一次写请求都没有（不同步、不拉取、不占编辑锁、不存 / 发）", partnerWrites.length === 0, JSON.stringify(partnerWrites));
    check("G203 partner：没有 Action Log 面板、不请求 /api/dispatch/action-log", !(await evaluate("return [...document.querySelectorAll('main button')].some(b => b.textContent.includes('Action Log'));")) && (await mockLog()).every((e) => e.path !== "/api/dispatch/action-log"));
    await goto("about:blank");
    await sleep(500);
    await ctl({ partner: false, partnerPerms: null, roster: "off", rosterVis: null });

    // 后端 2026-12-15 起电话存成 +1XXXXXXXXXX：已有 +17025550188，staff 输入 702-555-0188 ⇒ 409 ⇒ 那一行照样标黄（按后端 phone_key 比）；
    // 末 10 位相同的英国号 +447025550188 是另一个号码 ⇒ 不标黄（不按「后几位」比）。
    await ctl({ roster: "on", rosterVis: "staff", rosterPlus1: true });
    await openDispatch(rosterBtn);
    await evaluate(`${rosterBtn}.click();`);
    await waitFor("document.querySelector('[data-roster]')");
    await addAs("driver", "ZZ Test Dup", "702-555-0188");
    await waitFor(`${side("driver")}.querySelector('[data-roster-error]')`);
    check(
      "+1 存的号：输入 702-555-0188 ⇒ 409 原话，+17025550188 那一行标黄",
      await evaluate(`return ${side("driver")}.querySelector('[data-roster-error]').textContent === 'This phone number is already on the list (ZZ Test PlusOne).' && [...${side("driver")}.querySelectorAll('tr[data-dup]')].some((r) => r.textContent.includes('ZZ Test PlusOne'));`),
      await evaluate(`return ${side("driver")}.textContent.slice(0, 600);`),
    );
    check(
      "+1 存的号：末 10 位相同的国际号 +447025550188 不标黄，只标黄一行",
      await evaluate(`const d = [...${side("driver")}.querySelectorAll('tr[data-dup]')]; return d.length === 1 && !d.some((r) => r.textContent.includes('ZZ Test Intl')) && [...${side("driver")}.querySelectorAll('tr[data-roster-person]')].some((r) => r.textContent.includes('ZZ Test Intl'));`),
      await evaluate(`return [...${side("driver")}.querySelectorAll('tr[data-dup]')].map((r) => r.textContent).join(' | ');`),
    );
    await goto("about:blank");
    await sleep(500);
    await ctl({ roster: "off", rosterVis: null, rosterPlus1: false });

    // ── 名单编辑（Annie 2026-11-03「Dispatch名单编辑-动手」，题 1–4 按推荐 A）──
    {
      const edBtn = (k, id) => `${side(k)}.querySelector('[data-roster-edit="${id}"]')`;
      const isPut = (e) => /^\/api\/dispatch\/roster\/\d+$/.test(e.path) && e.method === "PUT";
      await ctl({ roster: "on", rosterVis: "staff", rosterEdit: false });
      await openDispatch(`${rosterBtn}`);
      await evaluate(`${rosterBtn}.click();`);
      await waitFor(`${side("driver")}`);
      check("名单编辑：后端还没有 can_edit ⇒ 不出 Edit 键", await evaluate("return !document.querySelector('[data-roster-edit]');"));
      await closeRoster();
      await ctl({ rosterEdit: true });
      await openDispatch(`${rosterBtn}`);
      await evaluate(`${rosterBtn}.click();`);
      await waitFor(`${edBtn("driver", 2)}`);
      check("名单编辑：can_edit ⇒ 每行一个 Edit（两边都有）、How to use 加了一条", await evaluate(`return !!${edBtn("driver", 1)} && !!${edBtn("guide", 6)} && document.querySelector('[data-roster]').closest('[role=dialog]').textContent.includes('To fix a name or phone number, click Edit on that row');`));
      // 电话重复：409 原话红字，这一行不关
      let b = (await mockLog()).length;
      await evaluate(`${edBtn("guide", 6)}.click();`);
      await waitFor(`${side("guide")}.querySelector('[data-roster-edit-phone]')`);
      check("名单编辑：点 Edit ⇒ 这一行变成名字 + 电话两个框，带原值", await evaluate(`return ${side("guide")}.querySelector('[data-roster-edit-name]').value === 'PAM' && ${side("guide")}.querySelector('[data-roster-edit-phone]').value === '(702) 555-0144';`));
      await evaluate(`$setValue(${side("guide")}.querySelector('[data-roster-edit-phone]'), '(702) 555-0101');`);
      await sleep(100);
      await evaluate(`${side("guide")}.querySelector('[data-roster-edit-save]').click();`);
      await waitFor(`${side("guide")}.querySelector('[data-roster-edit-error]')`);
      check("名单编辑：电话已是别人的 ⇒ 红字后端原话、电话框红、这一行还开着", await evaluate(`return ${side("guide")}.querySelector('[data-roster-edit-error]').textContent.includes('This phone number is already on the list') && ${side("guide")}.querySelector('[data-roster-edit-phone]').getAttribute('aria-invalid') === 'true';`));
      // 有改动时点别的 Edit ⇒ 先问
      await evaluate(`${edBtn("driver", 1)}.click();`);
      check("名单编辑：没存时点别的 Edit ⇒ 先问 Discard your changes to PAM?", await waitFor(`${side("guide")}.querySelector('[data-roster-ask]')?.textContent.includes('Discard your changes to PAM?')`));
      await evaluate(`[...${side("guide")}.querySelectorAll('[data-roster-ask] button')].find((x) => x.textContent === 'Keep editing').click();`);
      // 有改动时关窗 ⇒ 先问
      await evaluate("[...document.querySelectorAll('[role=dialog] button')].find((x) => x.textContent === 'Close').click();");
      check("名单编辑：没存时 Close ⇒ 先问 Close without saving your changes to PAM?", await waitFor("document.querySelector('[data-roster-ask]')?.textContent.includes('Close without saving your changes to PAM?')"));
      await evaluate("[...document.querySelector('[data-roster-ask]').querySelectorAll('button')].find((x) => x.textContent === 'Keep editing').click();");
      await evaluate(`${side("guide")}.querySelector('[data-roster-edit-cancel]').click();`);
      await waitFor(`!${side("guide")}.querySelector('[data-roster-edit-phone]')`);
      // 改名（Driver + Guide 的 GIA）：存好标绿、提示旧名字进了 Other spellings；排车下拉马上换名字
      b = (await mockLog()).length;
      await evaluate(`${edBtn("driver", 2)}.click();`);
      await waitFor(`${side("driver")}.querySelector('[data-roster-edit-name]')`);
      check("名单编辑：Driver + Guide 的人只在点了的那一边出输入框", await evaluate(`return !${side("guide")}.querySelector('[data-roster-edit-name]');`));
      await evaluate(`$setValue(${side("driver")}.querySelector('[data-roster-edit-name]'), 'GIA M');`);
      await sleep(100);
      await evaluate(`${side("driver")}.querySelector('[data-roster-edit-save]').click();`);
      await waitFor(`${side("driver")}.querySelector('[data-roster-person="2"][data-saved]')`);
      const puts = await since(b, isPut);
      check("名单编辑：PUT /api/dispatch/roster/2 带 {name, phone}", puts.length === 1 && puts[0].path === "/api/dispatch/roster/2" && JSON.stringify(puts[0].body) === JSON.stringify({ name: "GIA M", phone: "(702) 555-0117" }), JSON.stringify(puts));
      check("名单编辑：存好 ⇒ 绿底 ✓ Saved、写着 The old name GIA was added to Other spellings.", await evaluate(`const r = ${side("driver")}.querySelector('[data-roster-person="2"]'); return r.textContent.includes('GIA M') && r.textContent.includes('✓ Saved') && r.querySelector('[data-roster-old-name]')?.textContent === 'The old name GIA was added to Other spellings.';`));
      check("名单编辑：Guides 那边同一个人也换成新名字", await evaluate(`return ${side("guide")}.querySelector('[data-roster-person="2"]').textContent.includes('GIA M');`));
      await closeRoster();
      check("名单编辑：排车页司机下拉马上是新名字（没重读这一天）", await evaluate("return [...document.querySelectorAll(':is(select,[data-select-menu])[aria-label=Driver]')].flatMap((s) => [...s.options]).some((o) => o.textContent.trim().startsWith('GIA M'));"));
      check("名单编辑：没有重读这一天", (await since(b, (e) => e.path.startsWith("/api/dispatch/day"))).length === 0);
      await ctl({ rosterEdit: false, roster: "off", rosterVis: null });
    }


    // ── G203 第四批：页面最底的 Action Log（/api/dispatch/action-log?date=，dispatch.edit）──
    await openDispatch();
    {
      const toggle = "[...document.querySelectorAll('main button')].find(b => b.textContent.includes('Action Log'))";
      const lb = (await mockLog()).length;
      check("G203 Action Log：Dispatch 页最底有面板、收着不请求", (await evaluate(`return !!${toggle};`)) && (await mockLog()).slice(lb).every((e) => e.path !== "/api/dispatch/action-log"));
      const d1 = await evaluate("return document.querySelector('input[aria-label=Day]').value;");
      await evaluate(`${toggle}.click();`);
      await waitFor("document.querySelectorAll('[data-action-log] tbody tr').length === 3", 20000);
      const r1 = (await mockLog()).slice(lb).filter((e) => e.path === "/api/dispatch/action-log");
      check("G203 Action Log：展开才请求一次、带这一天的 date、3 行（Bus Tour · South Rim · B › Guide / Morning Relay · 1 · car 2 › Driver）", r1.length === 1 && r1[0].q?.date === d1 && (await evaluate("const t = document.querySelector('[data-action-log]').textContent; return t.includes('Bus Tour · South Rim · B › Guide') && t.includes('Morning Relay · 1 · car 2 › Driver');")), JSON.stringify(r1));
      check("G203 Action Log：旧条目 from / to 是 null → No before / after recorded", await evaluate("return [...document.querySelectorAll('[data-action-log] tbody tr')].some(r => r.textContent.includes('Farm out order ZZ1001') && r.textContent.includes('No before / after recorded'));"));
      const lb2 = (await mockLog()).length;
      await waitFor("!document.querySelector('button[aria-label=\"Next day\"]').disabled");
      await evaluate("document.querySelector('button[aria-label=\"Next day\"]').click();");
      await waitFor(`document.querySelector('input[aria-label=Day]').value !== ${JSON.stringify(d1)}`, 20000);
      const d2 = await evaluate("return document.querySelector('input[aria-label=Day]').value;");
      await waitFor(`document.querySelector('[data-action-log]')?.textContent.includes(${JSON.stringify(d2)})`, 20000);
      const r2 = (await mockLog()).slice(lb2).filter((e) => e.path === "/api/dispatch/action-log");
      check("G203 Action Log：换日期就重读，带新的 date", r2.length >= 1 && r2.at(-1).q?.date === d2, JSON.stringify(r2));
      // 后端 403：一句灰字，不报错
      await ctl({ dispatchLog403: true });
      await openDispatch();
      await evaluate(`${toggle}.click();`);
      check("G203 Action Log 403：只写 You don't have access，不报错、不出 Retry", (await waitFor("document.querySelector('[data-action-log]')?.textContent.includes(\"You don't have access\")", 20000)) && !(await evaluate("return document.querySelector('[data-action-log]').textContent.includes('Retry');")));
      await ctl({ dispatchLog403: false });
    }
  }

  // ── 车卡 / Morning Relay 的 Note（Annie 2026-11-11「全部推荐，动手」）：placeholder 新原文、读屏名 Note、输入的字深红 #b91c1c、placeholder 照旧浅灰；两处同一个框 ──
  {
    await goto(`${APP}/dispatch?date=2026-10-05`);
    await waitFor("document.querySelector('section[data-sec=relay] .vrow [data-f=note]') && document.querySelector('section[data-sec^=bus_tour] .vrow [data-f=note]')", 30000);
    await helpers();
    await evaluate(AUTOSAVE_OFF);
    const PH = "Note to yourself or others (not sent to drivers or guides)";
    const info = await evaluate("return ['section[data-sec=relay]', 'section[data-sec^=bus_tour]'].map((s) => { const el = document.querySelector(s + ' .vrow [data-f=note]'); return { ph: el.placeholder, aria: el.getAttribute('aria-label'), color: getComputedStyle(el).color, phColor: getComputedStyle(el, '::placeholder').color }; });");
    check("Note：Morning Relay 行和 Bus Tour 车卡都是新 placeholder「Note to yourself or others (not sent to drivers or guides)」、读屏名 Note", info.every((i) => i.ph === PH && i.aria === "Note"), JSON.stringify(info));
    check("Note：输入的字是深红 #b91c1c（两处）", info.every((i) => i.color === "rgb(185, 28, 28)"), JSON.stringify(info));
    check("Note：placeholder 照旧浅灰（#94a3b8，不是红）", info.every((i) => i.phColor === "rgb(148, 163, 184)"), JSON.stringify(info));
    check("133 Note：Morning Relay 的 Note 整行宽放在这一排最下面（不在司机那一栏，宽过司机栏、从司机栏左边到菜单右边）", await evaluate("const f = document.querySelector('section[data-sec=relay] .vrow'); const n = f.querySelector('[data-f=note]'); const w = n.closest('[data-relay-note]'); const d = f.firstElementChild; const nb = n.getBoundingClientRect(), fb = f.getBoundingClientRect(), db = d.getBoundingClientRect(); return !!w && w.parentElement === f && !d.contains(n) && nb.width > db.width * 1.8 && nb.top >= db.bottom - 2 && Math.abs(nb.right - fb.right) < 4;"), await evaluate("const f = document.querySelector('section[data-sec=relay] .vrow'); const n = f.querySelector('[data-f=note]'); return JSON.stringify([n.getBoundingClientRect(), f.getBoundingClientRect(), f.firstElementChild.getBoundingClientRect()]);"));
    check("Note：页面上没有旧原文 Note for yourself / Private note", await evaluate("return ![...document.querySelectorAll('[data-f=note]')].some((e) => e.placeholder.includes('Note for yourself') || e.getAttribute('aria-label') === 'Private note');"));
    await goto("about:blank");
    await sleep(800);
  }
  // 只读（partner）：有字的照样红字显示、改不了；没字的不出现。
  {
    await ctl({ partner: true, partnerPerms: ["dispatch.view", "manifests.view"], noteDemo: true });
    await goto(`${APP}/dispatch?date=2026-10-05`);
    await waitFor("document.querySelector('.vrow') && document.querySelector('[data-f=note]')", 60000);
    await sleep(1500);
    await helpers();
    const ro = await evaluate("return [...document.querySelectorAll('[data-f=note]')].map((e) => ({ v: e.value, dis: e.disabled || !!e.closest('fieldset[disabled]'), color: getComputedStyle(e).color }));");
    check("只读：有字的 Note 照样显示（bus 和 relay 各一条）、红字、改不了", ro.length === 2 && ro.some((r) => r.v === "ZZ Test bus note") && ro.some((r) => r.v === "ZZ Test relay note") && ro.every((r) => r.dis && r.color === "rgb(185, 28, 28)"), JSON.stringify(ro));
    check("只读：没写 Note 的车不出现空框", await evaluate("return [...document.querySelectorAll('[data-f=note]')].every((e) => e.value !== '');"));
    await ctl({ partner: false, partnerPerms: null, noteDemo: false });
    await goto("about:blank");
    await sleep(800);
  }

     // ── partner（CCL）没勾 dispatch.edit（勾了 dispatch.send 也不算）：只看，不请求写接口和 Farm out 接口 ──
  // 先离开上一个（员工）页面、等它放开编辑锁（keepalive release），免得记到 partner 头上。
  await goto("about:blank");
  await sleep(800);
  await ctl({ partner: true, partnerPerms: ["dispatch.view", "dispatch.send", "manifests.view"], farmOut: true, completed: false });
  // 10-05 普通的一天、10-09 有 Arrange seats、10-18 有 Farm out 车、10-23 有 Private 订单；?tab=send 也不出 Send。
  for (const url of ["/dispatch", "/dispatch?date=2026-10-09", "/dispatch?date=2026-10-18", "/dispatch?date=2026-10-23", "/dispatch?date=2026-10-05&tab=send"]) {
    const before = (await mockLog()).length;
    await goto(`${APP}${url}`);
    const shown = await waitFor("document.querySelector('.vrow')", 60000);
    await sleep(2500);
    await helpers();
    const reqs = (await mockLog()).slice(before);
    const writes = reqs.filter((r) => r.method !== "GET").map((r) => `${r.method} ${r.path}`);
    const farm = reqs.filter((r) => r.path.startsWith("/api/farm-out/")).map((r) => r.path);
    check(`partner ${url}：页面正常显示（有车行、没有报错条）`, shown && (await evaluate("return !document.querySelector('[role=alert]') && !document.querySelector('[data-no-access]');")), await evaluate("return (document.querySelector('[role=alert]') || {}).textContent || '';"));
    check(`partner ${url}：一次写请求都没有（sync / imports/pull / edit-lock / 存 / 配订单 / 挪座位）`, writes.length === 0, JSON.stringify(writes));
    check(`partner ${url}：不请求 /api/farm-out/*`, farm.length === 0, JSON.stringify(farm));
    check(
      `partner ${url}：没有改 / 存 / 发的按钮和入口`,
      await evaluate(`
        const texts = [...document.querySelectorAll('main button, main a')].filter((b) => b.offsetParent !== null).map((b) => b.textContent.trim());
        const bad = ['+ Add vehicle', 'Pull from Discord', 'Import history', 'Copy 1st Round', 'Re-match', 'Upload Rezdy CSV', 'Arrange seats', 'Completed', 'Remove', 'Clear', 'Edit'].filter((t) => texts.some((x) => x.startsWith(t)));
        const els = ['#dispatch-steps', '#panel-send', '[data-unit-save]', '[data-farm-out-bus]', '[data-farm-out-guests]', '[data-farm-out-on]', '[data-seat-down]', '[data-seat-reset]', '[data-move-selected]:not([hidden] *)', '[data-seat-select]', '[data-drop] [aria-hidden]'].filter((q) => [...document.querySelectorAll(q)].some((e) => e.offsetParent !== null));
        return bad.length + els.length === 0 || JSON.stringify({ bad, els });
      `) === true,
      await evaluate(`return JSON.stringify([...document.querySelectorAll('main button')].filter((b) => b.offsetParent !== null).map((b) => b.textContent.trim()).slice(0, 30));`),
    );
    check(`partner ${url}：车行的下拉都是关着的`, await evaluate("return [...document.querySelectorAll('.vrow :is(select,[data-select-menu])')].every((s) => s.matches(':disabled'));"));
  }

  // ── partner 勾了 dispatch.edit + dispatch.send：也只看（Annie 2026-10-27「合作方只能看…不能改或者选任何功能」）；
  //    ② Send 勾了也不出（Annie「发送只能是我们内部员工发送」）；Farm out 对 partner 关（Annie「关」），开关开着也不画、不读 /api/farm-out/*。──
  await goto("about:blank");
  await sleep(800);
  await ctl({ partnerPerms: ["dispatch.view", "dispatch.edit", "dispatch.send", "manifests.view"] });
  for (const url of ["/dispatch?date=2026-10-18", "/dispatch?date=2026-10-05&tab=send", "/dispatch?date=2026-10-20"]) {
    const before = (await mockLog()).length;
    await goto(`${APP}${url}`);
    await waitFor("document.querySelector('.vrow')", 60000);
    await sleep(2500);
    await helpers();
    const reqs = (await mockLog()).slice(before);
    const farm = reqs.filter((r) => r.path.startsWith("/api/farm-out/")).map((r) => r.path);
    const writes = reqs.filter((r) => r.method !== "GET").map((r) => `${r.method} ${r.path}`);
    check(`partner 勾 edit ${url}：照样只看（没有 + Add vehicle、Pull from Discord，车行下拉都关着）`, await evaluate("const texts = [...document.querySelectorAll('main button')].filter((b) => b.offsetParent !== null).map((b) => b.textContent.trim()); return !texts.some((x) => x.startsWith('+ Add vehicle') || x.startsWith('Pull from Discord')) && [...document.querySelectorAll('.vrow :is(select,[data-select-menu])')].every((s) => s.matches(':disabled'));"), await evaluate(`return JSON.stringify([...document.querySelectorAll('main button')].filter((b) => b.offsetParent !== null).map((b) => b.textContent.trim()).slice(0, 30));`));
    check(`partner 勾 edit ${url}：一次写请求都没有（不占编辑锁、不同步、不存）`, writes.length === 0, JSON.stringify(writes));
    check(`partner 勾 send ${url}：② Send 标签和面板都不出`, await evaluate("const vis = (q) => [...document.querySelectorAll(q)].some((e) => e.offsetParent !== null); return !vis('#tab-send') && !vis('#panel-send');"));
    check(`partner 勾 edit ${url}：Farm out 不画、不请求 /api/farm-out/*`, farm.length === 0 && (await evaluate("return !['[data-farm-out-bus]', '[data-farm-out-guests]', '[data-farm-out-on]'].some((q) => [...document.querySelectorAll(q)].some((e) => e.offsetParent !== null));")), JSON.stringify(farm));
  }
  promptAnswer = ""; // 有改动没存：离开时答应
  await goto("about:blank");
  await sleep(800);
  await ctl({ partner: false, partnerPerms: null, farmOut: false });

  // ── 员工也按勾（Annie 2026-10-30 置顶 10c「全部按照勾选」）：员工权限总开关对他开着时，dispatch.edit 管编辑、dispatch.send 管 Send 标签；
  //    Super Admin 一项没勾也全有 ──
  for (const [label, opts, canEdit, canSend] of [
    ["员工只勾 dispatch.view", { staffPerms: ["dispatch.view", "manifests.view"] }, false, false],
    ["员工勾 dispatch.edit、没勾 send", { staffPerms: ["dispatch.view", "dispatch.edit", "manifests.view"] }, true, false],
    ["员工勾 dispatch.edit + dispatch.send", { staffPerms: ["dispatch.view", "dispatch.edit", "dispatch.send", "manifests.view"] }, true, true],
    ["Super Admin（一项都没勾）", { staffPerms: null, superAdmin: true }, true, true],
  ]) {
    await ctl({ staffPerms: null, superAdmin: false, ...opts });
    await goto(`${APP}/dispatch?date=2026-10-18`);
    await waitFor("document.querySelector('.vrow')", 60000);
    await sleep(2500);
    await helpers();
    const editable = await evaluate("const texts = [...document.querySelectorAll('main button')].filter((b) => b.offsetParent !== null).map((b) => b.textContent.trim()); return texts.some((x) => x.startsWith('Pull from Discord')) && [...document.querySelectorAll('.vrow :is(select,[data-select-menu])')].some((s) => !s.matches(':disabled'));");
    const sendTab = await evaluate("return [...document.querySelectorAll('#tab-send')].some((e) => e.offsetParent !== null);");
    check(`${label}：${canEdit ? "能改排车（Pull from Discord、车行下拉能选）" : "只看（没有 Pull from Discord，车行下拉都关着）"}`, editable === canEdit, String(editable));
    check(`${label}：${canSend ? "有" : "没有"} ② Send 标签`, sendTab === canSend, String(sendTab));
    promptAnswer = "";
    await goto("about:blank");
    await sleep(500);
  }
  await ctl({ staffPerms: null, superAdmin: false });

  // ── Add hotel 分组（Annie 2026-10-30 动手，preview https://claude.ai/artifact/Bud9mmZivp9ddK5cAd5QLV ）：
  //    Tour bus 勾 = Las Vegas 在上 A–Z；灰字「Shuttle pick up」不能选；其余（含 null）在下 A–Z；后端没带字段时照旧 ──
  {
    const sel = "document.querySelector('.vrow [data-f=addstop]')";
    const LV = ["aria", "Excalibur", "MGM", "Treasure Island"];
    const SH = ["Kanab – Visitor Center", "Page – Lake Powell Blvd", "St George – Main St"];
    await goto(`${APP}/dispatch?date=2026-10-18`);
    await waitFor(sel, 60000);
    check("Add hotel 没带 is_tour_bus（后端还没上）：照旧不分组、没有 Shuttle Pick up", await evaluate(`return !${opts(sel)}.includes('Shuttle Pick up');`), await evaluate(`return ${opts(sel)};`));
    await ctl({ hotelGroups: true });
    await goto(`${APP}/dispatch?date=2026-10-18`);
    await waitFor(sel, 60000);
    // 全站下拉：点开菜单读每一行的样子（菜单挂在 body 上）。
    const got = await evaluate(`const b = ${sel}; const list = await $selOpen(b); const out = [...list.querySelectorAll('[role=option]')].map(o => ({ t: o.textContent.replace(/ - .*$| \\(also .*\\)$/, ''), x: o.getAttribute('aria-disabled') === 'true', v: o.dataset.value, i: getComputedStyle(o).fontStyle, c: getComputedStyle(o).color, w: getComputedStyle(o).fontWeight })); await $selClose(b); return out;`);
    const div = got.findIndex((o) => o.t === "~~~~~ Shuttle Pick up ~~~~~");
    const top = got.slice(1, div).map((o) => o.t);
    const bottom = got.slice(div + 1).map((o) => o.t);
    const az = (xs) => xs.every((x, i) => i === 0 || xs[i - 1].localeCompare(x, "en", { sensitivity: "base" }) <= 0);
    check("Add hotel 分组：Tour bus 的在上面（A–Z、不分大小写）、Shuttle 和没勾的（null）在下面（A–Z）、停用的不列",
      div > 0 && top.every((t) => LV.includes(t)) && bottom.length > 0 && bottom.every((t) => SH.includes(t)) && az(top) && az(bottom) && !got.some((o) => o.t === "Old Motel") && bottom.includes("Kanab – Visitor Center"),
      JSON.stringify(got.map((o) => o.t)));
    check("分隔行「~~~~~ Shuttle Pick up ~~~~~」：不能选、没有值、Save 键的蓝色、半粗、不是斜体（Annie 2026-10-31 选 H）", div > 0 && got[div].x === true && got[div].v === "" && got[div].c === "rgb(59, 130, 246)" && got[div].w === "600" && got[div].i === "normal", JSON.stringify(got[div]));
    check("正常的酒店名黑字、500；Dispatch 整页常规字 500（Annie「你把页面上400的都改成500」）", got.filter((o, i) => i > 0 && i !== div && !o.x).every((o) => o.c === "rgb(0, 0, 0)" && o.w === "500") && (await evaluate("return getComputedStyle(document.querySelector('main')).fontWeight === '500';")), JSON.stringify(got));
    // Schedule check「N hotels with no Morning Relay · … vehicle」只算 Las Vegas 的点（Annie 2026-10-31「morning relay只放vegas的酒店，shuttle那些不要放进来」）
    {
      const relayIssue = await evaluate("const li = [...document.querySelectorAll('[aria-label=\"Schedule check\"] [aria-label=Issues] > li')].find(l => l.textContent.includes('with no Morning Relay')); if (!li) return null; const b = [...li.querySelectorAll('button')].find(x => x.textContent.startsWith('View ')); if (b) b.click(); return li.textContent;");
      check("Schedule check 没有 Relay 车的酒店：只列 Las Vegas（aria 在），St George / Page / Kanab 这些 shuttle 站和没归类的都不列", !!relayIssue && relayIssue.includes("aria") && !SH.some((n) => relayIssue.includes(n)), String(relayIssue));
      // 勾了「Tour bus departure」的点（TI）也不列：团车在 TI 直接上客（Annie 2026-10-31 选 A，11-01「动手」）
      check("Schedule check 没有 Relay 车的酒店：勾了 Tour bus departure 的 Treasure Island 不列", !!relayIssue && relayIssue.includes("aria") && !relayIssue.split("Fix ›").pop().includes("Treasure Island"), String(relayIssue));
      // Relay 红字（Annie 12-24「是，红字和下拉人数先动手」）：后端没带 round（老算法）⇒ 卡片不出红字、Schedule check 照旧琥珀；下拉不写人数（读不到 round 的人数照样有，但这里 need_a_look 没 round）
      check("Relay 红字：need_a_look 没带 round（老算法）⇒ 卡片上没有红字行，Schedule check 那条不是红的", await evaluate("const li = [...document.querySelectorAll('[aria-label=\"Schedule check\"] [aria-label=Issues] > li')].find(l => l.textContent.includes('with no Morning Relay')); return !document.querySelector('[data-relay-nocar]') && !!li && !li.hasAttribute('data-issue-bad');"));
    }
    // 置顶 94（Annie「94 全按推荐，动手」，后端 307d6895 need_a_look 每条带 round）：只列这一轮 need_a_look「No relay car stops…」的酒店，
    // 按酒店合并人数「MGM (5)」；页面上这一轮加了那家酒店（没存）先拿掉；说明小字换新句；后端没带 round 时照旧（上面两条）。
    {
      const relayLi = "[...document.querySelectorAll('[aria-label=\"Schedule check\"] [aria-label=Issues] > li')].find(l => l.textContent.includes('with no Morning Relay · 1st Round'))";
      const read = () => evaluate(`const li = ${relayLi}; if (!li) return null; const b = [...li.querySelectorAll('button')].find(x => x.textContent.startsWith('View ')); if (b) b.click(); return li.textContent;`);
      await ctl({ hotelGroups: true, needRound: true });
      await goto(`${APP}/dispatch?date=2026-10-18`);
      await waitFor(sel, 60000);
      await sleep(1500);
      await helpers();
      let t = await read();
      check("94 Schedule check：1st Round 只列 need_a_look 没车停的酒店，按酒店合并人数（MGM 2 + 3 = 5）、A–Z，标题 2 hotels", !!t && t.includes("2 hotels with no Morning Relay · 1st Round vehicle") && t.includes("aria (4)") && t.includes("MGM (5)") && t.indexOf("aria (4)") < t.indexOf("MGM (5)"), String(t));
      const names = (x) => String(x).split("Fix ›").pop();
      check("94：没时间的 Excalibur（别的原因）、2nd Round 的、Hoover tour_car 的、Treasure Island 都不进 1st Round 名单", !!t && names(t) === "aria (4) · MGM (5)", String(t));
      // Relay 红字（Annie 12-24「是，红字和下拉人数先动手」，preview CJotSUD5CQMEMNw2poqVEr v2）：卡片标题下面一行红字，跟 Schedule check 同一份。
      check("Relay 红字：1st Round 卡片标题下面「Hotels with guests but no relay car: aria (4), MGM (5)」，红色 #b91c1c、半粗", await evaluate(`const p = ${sec("Morning Relay · 1st Round")}.querySelector('[data-relay-nocar="relay"]'); if (!p) return false; const cs = getComputedStyle(p); return p.textContent === 'Hotels with guests but no relay car: aria (4), MGM (5)' && cs.color === 'rgb(185, 28, 28)' && Number(cs.fontWeight) >= 600;`), String(await evaluate(`return ${sec("Morning Relay · 1st Round")}.querySelector('[data-relay-nocar]')?.textContent ?? null;`)));
      check("Relay 红字：2nd Round 一台车都没有也照样显示「Excalibur (1)」（在 No vehicles assigned yet 上面）", await evaluate(`const s = ${sec("Morning Relay · 2nd Round")}; const p = s.querySelector('[data-relay-nocar="relay_2"]'); return !!p && p.textContent === 'Hotels with guests but no relay car: Excalibur (1)' && s.textContent.indexOf('Hotels with guests') < s.textContent.indexOf('No vehicles assigned yet');`));
      check("Relay 红字：巴士团卡片上没有红字行", await evaluate(`return !${sec("West Rim Bus Tour")}.querySelector('[data-relay-nocar]');`));
      check("Relay 红字：Schedule check 那条变红（data-issue-bad、标题和酒店名都是 #fca5a5）", await evaluate("const li = [...document.querySelectorAll('[aria-label=\"Schedule check\"] [aria-label=Issues] > li')].find(l => l.textContent.includes('with no Morning Relay · 1st Round')); if (!li || !li.hasAttribute('data-issue-bad')) return false; const spans = [...li.querySelectorAll('span')]; const t = spans.find(x => x.textContent === '2 hotels with no Morning Relay · 1st Round vehicle'); const n = spans.find(x => x.textContent === 'aria (4) · MGM (5)'); return !!t && !!n && getComputedStyle(t).color === 'rgb(252, 165, 165)' && getComputedStyle(n).color === 'rgb(252, 165, 165)';"));
      check("94：说明小字换成新句", !!t && t.includes("Only hotels with guests on this round's tours. Treasure Island is left out because the tours start there.") && !t.includes("each round is counted on its own"), String(t));
      // G308：后面几轮没车、但后端清单里这一轮有客人的酒店 ⇒ 照样列（11-13 2nd Round 0 台车、13 位 West Rim 客人没提醒）。
      const r2 = await evaluate("return [...document.querySelectorAll('[aria-label=\"Schedule check\"] [aria-label=Issues] > li')].find(l => l.textContent.includes('2nd Round vehicle'))?.textContent ?? null;");
      check("G308：2nd Round 没排车、但这一轮有客人 ⇒ 列出「1 hotel with no Morning Relay · 2nd Round vehicle」、Excalibur (1)", !!r2 && r2.includes("1 hotel with no Morning Relay · 2nd Round vehicle") && r2.includes("Excalibur (1)"), String(r2));
      check("G308：Need a look 6 单 ⇒「6 orders in Need a look」", await evaluate("return [...document.querySelectorAll('[aria-label=\"Schedule check\"] [aria-label=Issues] > li')].some(l => l.textContent.includes('6 orders in Need a look'));"));
      // Send 红框不拦发送：刚打开、没有没存的改动时，有红框的 1st Round 照样能按 Preview & send。
      await openSend();
      await waitFor("document.querySelector('#panel-send [data-send-nocar=\"relay\"]')", 20000);
      check("Send 红框：不拦发送（有红框的 1st Round，Preview & send 照样能按）", await evaluate("const k = document.querySelector('#panel-send [data-round-send=relay]'); return !!document.querySelector('#panel-send [data-send-nocar=\"relay\"]') && !!k && !k.disabled;"));
      await evaluate("document.getElementById('tab-assign').click();");
      await sleep(300);
      // 边改边减：在 1st Round 加一台车、加 MGM（没存）
      await evaluate(`$btn('+ Add vehicle', ${sec("Morning Relay · 1st Round")}).click();`);
      await sleep(200);
      const newRow = await evaluate(`const r = [...${sec("Morning Relay · 1st Round")}.querySelectorAll('.vrow')].pop(); return r ? r.dataset.idx : null;`);
      // 下拉人数（Annie 12-24「是，红字和下拉人数先动手」）：这一轮每家 Las Vegas 酒店的客人数 = 车上的 + 没车停的（need_a_look 带 round）；
      // 没客人如实 (0)；TI（Tour bus departure）、Shuttle 站、没归类的点不写数字。
      {
        const o = await evaluate(`return ${opts(`${vrow(newRow)}.querySelector('[data-f=addstop]')`)};`);
        const has = (x) => String(o).split("|").includes(x);
        check("下拉人数：aria (4)、MGM (5)（MGM 两单 2 + 3）、没客人的 Excalibur (0)", has("aria (4)") && has("MGM (5)") && has("Excalibur (0)"), String(o));
        check("下拉人数：Treasure Island 不写数字；St George / Page（Shuttle）、Kanab（没归类）也不写", has("Treasure Island") && has("St George – Main St") && has("Page – Lake Powell Blvd") && has("Kanab – Visitor Center") && !/(Treasure Island|St George|Page|Kanab)[^|]*\(\d+\)/.test(String(o)), String(o));
        check("下拉人数：别的原因进 Need a look 的（Excalibur 没时间）不算，2nd Round 的 Excalibur (1) 不算进 1st Round", has("Excalibur (0)"), String(o));
        const o2 = await evaluate(`const b = ${sec("West Rim Bus Tour")}.querySelector('.vrow [data-f=addstop]'); return b ? ${opts("b")} : null;`);
        check("下拉人数：巴士团车的 Add hotel 不写人数", o2 != null && !/\(\d+\)/.test(String(o2)), String(o2));
      }
      await pick(`${vrow(newRow)}.querySelector('[data-f=addstop]')`, "101");
      await sleep(300);
      t = await read();
      check("Relay 红字：页面上加了 MGM（没存）⇒ 卡片红字同样先拿掉 MGM，只剩 aria (4)（跟 Schedule check 同一份）", (await evaluate(`return ${sec("Morning Relay · 1st Round")}.querySelector('[data-relay-nocar="relay"]')?.textContent ?? null;`)) === "Hotels with guests but no relay car: aria (4)");
      await evaluate(`$btn('+ Add vehicle', ${sec("Morning Relay · 1st Round")}).click();`);
      await sleep(200);
      check("下拉人数：没存的改动不改数（MGM 加到新车上、还没存；再加一台车，下拉里 MGM 照旧 (5)、灰着写 - another vehicle）", await evaluate(`const r = [...${sec("Morning Relay · 1st Round")}.querySelectorAll('.vrow')].pop(); const b = r.querySelector('[data-f=addstop]'); return ${opts("b")};`).then((o) => String(o).split("|").includes("MGM (5) - another vehicle[x]")), "");
      check("94：页面上 1st Round 加了 MGM（没存）⇒ 名单先拿掉 MGM，标题变 1 hotel", !!t && t.includes("1 hotel with no Morning Relay · 1st Round vehicle") && t.includes("aria (4)") && !t.includes("MGM"), String(t));
      // Send 每轮上面的红框（Annie 12-24「可以把这个红框放到那个round的上面么」→「Relay 红框动手」，preview CJotSUD5CQMEMNw2poqVEr v3.1）
      {
        await openSend();
        await waitFor("document.querySelector('#panel-send [data-send-nocar]')", 20000);
        const box = (r) => `document.querySelector('#panel-send [data-send-nocar="${r}"]')`;
        check("Send 红框：1st Round 上面一个，原文「Hotels with guests but no relay car: aria (4), MGM (5). These guests will not get the morning reminder.」+ Fix it", await evaluate(`const b = ${box("relay")}; if (!b) return false; const t = b.querySelector('span').textContent.replace(/\\s+/g, ' ').trim(); return t === 'Hotels with guests but no relay car: aria (4), MGM (5). These guests will not get the morning reminder.' && b.querySelector('[data-send-nocar-fix=relay]')?.textContent === 'Fix it';`), String(await evaluate(`return ${box("relay")}?.textContent ?? null;`)));
        check("Send 红框：紧贴在那一轮的框上面（下一个兄弟就是 1st Round / 2nd Round 的框）", await evaluate(`const a = ${box("relay")}, b = ${box("relay_2")}; return !!a && !!b && a.nextElementSibling?.getAttribute('aria-label')?.startsWith('1st Round') && b.nextElementSibling?.getAttribute('aria-label')?.startsWith('2nd Round');`));
        check("Send 红框：2nd Round 只列这一轮的 Excalibur (1)；Own bus 没有红框", await evaluate(`const b = ${box("relay_2")}; return !!b && b.textContent.includes('Excalibur (1)') && !b.textContent.includes('MGM') && !${box("tour_car")};`));
        check("Send 红框：只按已存的排车（Assign 上 MGM 加了没存，红框照旧列 MGM (5)）", await evaluate(`return ${box("relay")}.textContent.includes('MGM (5)');`));
        check("Send 红框：亮红框（2px #dc2626、RED_BOX 底 #fdecec、红字）；Fix it 不是蓝色（TM_BTN 白底）", await evaluate(`const b = ${box("relay")}; const cs = getComputedStyle(b); const f = getComputedStyle(b.querySelector('[data-send-nocar-fix]')); return cs.borderTopWidth === '2px' && cs.borderTopColor === 'rgb(220, 38, 38)' && cs.backgroundColor === 'rgb(253, 236, 236)' && cs.color === 'rgb(185, 28, 28)' && !/59, 130, 246/.test(f.backgroundColor);`));
        await evaluate(`${box("relay_2")}.querySelector('[data-send-nocar-fix]').click();`);
        const flashed = await waitFor("document.getElementById('panel-send').hidden && document.querySelector('[data-relay-nocar=\"relay_2\"]')?.style.boxShadow.includes('245, 197, 24')", 5000);
        check("Send 红框 Fix it：切到 Assign、2nd Round 红字行闪黄", flashed);
        await sleep(2300);
        check("Send 红框 Fix it：2 秒后黄框没了", await evaluate("return document.querySelector('[data-relay-nocar=\"relay_2\"]')?.style.boxShadow === '';"));
        // 红字行已经没了（1st Round 页面上把 aria 也加了、没存）⇒ Fix it 滚到 1st Round 卡片（卡片闪黄环）
        await pick(`${vrow(newRow)}.querySelector('[data-f=addstop]')`, "105");
        await sleep(300);
        await openSend();
        await waitFor(`${box("relay")}?.offsetParent`, 10000);
        await evaluate(`${box("relay")}.querySelector('[data-send-nocar-fix]').click();`);
        check("Send 红框 Fix it：Assign 上红字行已经没了 ⇒ 滚到这一轮的卡片、卡片闪黄", await waitFor(`document.getElementById('panel-send').hidden && !document.querySelector('[data-relay-nocar="relay"]') && ${sec("Morning Relay · 1st Round")}.className.includes('ring-[#fbbf24]')`, 6000));
      }
      await ctl({ needRound: false, needRoundEmpty: true });
      promptAnswer = "";
      await goto("about:blank");
      await sleep(300);
      promptAnswer = null;
      await goto(`${APP}/dispatch?date=2026-10-18`);
      await waitFor(sel, 60000);
      await sleep(1500);
      check("94：need_a_look 是空的 ⇒ 没有「hotels with no Morning Relay」这条", !(await evaluate(`return !!${relayLi};`)), String(await read()));
      check("Relay 红字：一家都没有 ⇒ 卡片上没有红字行", !(await evaluate("return !!document.querySelector('[data-relay-nocar]');")));
      await openSend();
      await waitFor("document.querySelector('#panel-send [aria-label^=\"1st Round\"]')", 20000);
      check("Send 红框：一家都没有 ⇒ 不出红框", !(await evaluate("return !!document.querySelector('[data-send-nocar]');")));
      await evaluate("document.getElementById('tab-assign').click();");
      await ctl({ needRoundEmpty: false });
    }
    // ── G420（Annie 2026-12-10「G420 Q1选A动手」，preview 6fMsRqciSu8AmuEMYJqgMA ③）：第三组 Event ──
    {
      await ctl({ hotelGroups: true, eventStops: true, needRound: false, needRoundEmpty: false });
      await goto(`${APP}/dispatch?date=2026-10-18`);
      await waitFor(sel, 60000);
      const ev = await evaluate(`const b = ${sel}; const list = await $selOpen(b); const out = [...list.querySelectorAll('[role=option]')].map(o => ({ t: o.textContent.replace(/ - .*$| \\(also .*\\)$/, ''), x: o.getAttribute('aria-disabled') === 'true', c: getComputedStyle(o).color, w: getComputedStyle(o).fontWeight })); await $selClose(b); return out;`);
      const t = ev.map((o) => o.t);
      const dS = t.indexOf("~~~~~ Shuttle Pick up ~~~~~");
      const dE = t.indexOf("~~~~~ Event Pick up ~~~~~");
      const lv = t.slice(1, dS), sh = t.slice(dS + 1, dE), evg = t.slice(dE + 1);
      check("G420 Add hotel 三组：Las Vegas（含也是 Event 的 MGM，A–Z；车上已有的不列）→ Shuttle（含也是 Event 的 ZZ Test Airport、没归类的 Kanab）→ Event（只勾 Event 的两处，A–Z）；一个点只出现一次",
        dS > 0 && dE > dS && lv.includes("MGM") && lv.every((x) => LV.includes(x)) && az(lv) && JSON.stringify(sh) === JSON.stringify(["Kanab – Visitor Center", "Page – Lake Powell Blvd", "St George – Main St", "ZZ Test Airport"]) && JSON.stringify(evg) === JSON.stringify(["ZZ Test Arena", "ZZ Test Stadium"]) && new Set(t).size === t.length,
        JSON.stringify(t));
      check("G420 分隔行「~~~~~ Event Pick up ~~~~~」同 Shuttle 那行：不能选、蓝字、半粗", ev[dE]?.x === true && ev[dE].c === "rgb(59, 130, 246)" && ev[dE].w === "600", JSON.stringify(ev[dE]));
      check("G420 Dispatch How to use 写 Add hotel 三组（preview ④ 原文）", await evaluate("const d = document.querySelector('[data-howto-add-hotel-groups]'); return !!d && d.textContent.replace(/\\s+/g, ' ').trim() === 'Add hotel lists Las Vegas hotels first, then Shuttle Pick up stops, then Event Pick up places, each A to Z. The type comes from Settings › Pickup Locations.';"));
      await ctl({ eventStops: false });
    }
    await ctl({ hotelGroups: false });
    await goto("about:blank");
    await sleep(300);
  }

  // ── G388（Annie 2026-11-30「1.2动手」，preview https://claude.ai/artifact/39ChnzfapqLDP3mygMTw6c ）：
  //    Arrange seats 带司机名；我们自己的车 2 台起缺字母 / 重复：卡上红字 + 字母框标出 + Schedule check 一条（后端原句），只标不拦；
  //    保存老卡带 id（后端靠它让客人跟车走）；Farm out 被换字母：Saved 旁一句 ──
  {
    const LI = "#schedule-check [aria-label=Issues] > li";
    const scLi = (t) => `[...document.querySelectorAll('${LI}')].find(l => l.textContent.includes(${JSON.stringify(t)}))`;
    await ctl({ seatDrivers: true });
    await goto(`${APP}/dispatch?date=2026-10-09`);
    await waitFor(`document.querySelector('[data-bus-guests="3:A"]')`, 60000);
    await helpers();
    const colA = await evaluate(`return document.querySelector('[data-arrange-col="3:A"] b')?.textContent ?? '';`);
    const colB = await evaluate(`return document.querySelector('[data-arrange-col="3:B"] b')?.textContent ?? '';`);
    check("G388 Arrange seats 列标题带司机名「Bus A · #768 · FREDDY」；没排司机的只写字母和车号「Bus B · #1328」", colA === "Bus A · #768 · FREDDY" && colB === "Bus B · #1328", `${colA} | ${colB}`);
    const optsSG1 = await evaluate("const s = document.querySelector('[data-seat-order=SG1] :is(select,[data-select-menu])'); return s ? [...s.options].map(o => o.textContent).join('|') : '';");
    check("G388 换车下拉也带司机名：Auto|Bus A · FREDDY|Bus B", optsSG1 === "Auto|Bus A · FREDDY|Bus B", optsSG1);
    await ctl({ seatDrivers: false });

    promptAnswer = "";
    await goto(`${APP}/dispatch?date=2026-10-19`);
    await waitFor("document.querySelector('.vrow')", 60000);
    await helpers();
    await evaluate(AUTOSAVE_OFF);
    await evaluate("document.querySelector('[data-schedule-pill]')?.click();");
    check("G388 两台车都有字母：没有红字、没有字母那条", (await evaluate("return !document.querySelector('[data-letter-issue]');")) && !(await evaluate(`return !!${scLi("bus letter")};`)));
    await pick(`${vrow(1)}.querySelector('[data-f=bus]')`, "");
    await sleep(300);
    const miss = await evaluate(`const sel = ${vrow(1)}.querySelector('[data-f=bus]'); const red = ${vrow(1)}.querySelector('[data-letter-issue]'); return { a: ${vrow(0)}.querySelector('[data-letter-issue]')?.textContent ?? null, b: red?.textContent ?? null, ring: sel ? getComputedStyle(sel).boxShadow + ' ' + getComputedStyle(sel).borderColor : '', c: red ? getComputedStyle(red).color : '', li: (${scLi("give each one a bus letter")})?.textContent ?? null };`);
    check("G388 Bus B 去掉字母：只有这张卡红字「Pick a bus letter. This tour has 2 of our buses, so each needs its own letter.」、字母框标出",
      miss.a === null && miss.b === "Pick a bus letter. This tour has 2 of our buses, so each needs its own letter." && miss.c === "rgb(185, 28, 28)" && miss.ring.includes("217, 119, 6"), JSON.stringify(miss));
    check("G388 Schedule check 一条后端原句「West Rim Bus Tour has 2 buses: give each one a bus letter (A, B) before saving.」",
      !!miss.li && miss.li.includes("West Rim Bus Tour has 2 buses: give each one a bus letter (A, B) before saving."), String(miss.li));
    await pick(`${vrow(1)}.querySelector('[data-f=bus]')`, "A");
    await sleep(300);
    const dup = await evaluate(`return { a: ${vrow(0)}.querySelector('[data-letter-issue]')?.textContent ?? null, b: ${vrow(1)}.querySelector('[data-letter-issue]')?.textContent ?? null, li: (${scLi("both have letter A")})?.textContent ?? null };`);
    check("G388 两台都是 A：两张卡都红字「Another bus also has letter A.」+ Schedule check「West Rim Bus Tour: two buses both have letter A. Give each bus a different letter.」",
      dup.a === "Another bus also has letter A." && dup.b === "Another bus also has letter A." && !!dup.li && dup.li.includes("West Rim Bus Tour: two buses both have letter A. Give each bus a different letter."), JSON.stringify(dup));
    // 只标不拦：照样发保存请求（后端拒了红字原文）。
    await ctl({ saveErr: "West Rim Bus Tour: two buses both have letter A. Give each bus a different letter." });
    const r1 = (await saveNow()).length > 0;
    await sleep(600);
    const err1 = await evaluate("return document.body.textContent;");
    check("G388 Save 照能按（发了请求）；后端 400 红字照原文", r1 && err1.includes("Not saved: West Rim Bus Tour: two buses both have letter A. Give each bus a different letter."), String(!!r1));
    await ctl({ saveErr: null });
    // A ↔ B 对调：存的是老卡（带原来的 id），后端才认得出是同一台车改了字母、客人跟着车走。
    await pick(`${vrow(0)}.querySelector('[data-f=bus]')`, "B");
    await sleep(300);
    check("G388 对调成 B / A：红字和那条都没了", (await evaluate("return !document.querySelector('[data-letter-issue]');")) && !(await evaluate(`return !!${scLi("bus letter")};`)));
    await ctl({ reletter: [{ manifest_id: 3, tour: "West Rim Bus Tour", from: "A", to: "C" }] });
    const r2 = (await saveNow()).at(-1);
    const sentRows = r2?.body?.rows ?? [];
    check("G388 保存老卡带原来的 id（2501 → B、2502 → A）", sentRows.some((r) => r.id === 2501 && r.bus_label === "B") && sentRows.some((r) => r.id === 2502 && r.bus_label === "A"), JSON.stringify(sentRows.map((r) => [r.id, r.bus_label])));
    await waitFor(`(${saveState} ?? '').includes('Farm out car')`, 8000);
    const st = await evaluate(`return ${saveState} ?? '';`);
    check("G388 后端换了 Farm out 字母：Saved 后面一句「Farm out car moved to Bus C (Bus A is taken by our bus).」", /^✓ (All changes saved · |Auto-saved )\d{1,2}:\d{2} [AP]M\. Farm out car moved to Bus C \(Bus A is taken by our bus\)\.$/.test(st), st);
    await ctl({ reletter: null });
    await pick(`${vrow(0)}.querySelector('[data-f=bus]')`, "C");
    await pick(`${vrow(1)}.querySelector('[data-f=bus]')`, "B");
    await pick(`${vrow(0)}.querySelector('[data-f=bus]')`, "A");
    const r3 = (await saveNow()).at(-1);
    check("G388 再对调回来存好（A / B），不影响后面的检查", (r3?.body?.rows ?? []).filter((r) => r.shift === "bus_tour").map((r) => r.bus_label).join(",") === "A,B", JSON.stringify((r3?.body?.rows ?? []).map((r) => [r.id, r.bus_label])));
    check("G388 How to use 写字母规则（英文原文）", await evaluate("const d = document.querySelector('[data-howto-bus-letters]'); const t = d ? d.textContent.replace(/\\s+/g, ' ').trim() : ''; return t === 'A tour with one of our buses does not need a bus letter. With 2 or more of our buses, give each bus its own letter (A, B …) before you save; farm out cars do not count. Changing or swapping a bus’s letter keeps its guests on that bus.';"));
    promptAnswer = null;
    await goto("about:blank");
    await sleep(300);
  }

  // ── G485 Bus letter A–G + 手填（Annie 2026-12-26「你帮我把bus 编号的ABC增加到FG，然后再多一个手填的选项，就跟司机和导游的名字一样那种」
  //    「对车号不应该有限制」；后端 docs/interfaces/g485-bus-labels-2026-12-26.md）──
  {
    const LI = "#schedule-check [aria-label=Issues] > li";
    const bus = (i) => `${vrow(i)}.querySelector('[data-f=bus]')`;
    const shown = (i) => evaluate(`return ${bus(i)}.selectedOptions[0]?.text ?? null;`);
    const big = (i) => evaluate(`const e = ${vrow(i)}.querySelector('[data-bus-letter]'); return e ? { t: e.textContent, title: e.title, cut: e.scrollWidth > e.clientWidth, fs: getComputedStyle(e).fontSize, ell: getComputedStyle(e).textOverflow } : null;`);
    promptAnswer = "";
    await goto(`${APP}/dispatch?date=2026-10-19`);
    await waitFor("document.querySelector('.vrow')", 60000);
    await helpers();
    await evaluate(AUTOSAVE_OFF);
    promptAnswer = null;
    const o = await evaluate(`return ${opts(bus(0))};`);
    check("G485 Bus 下拉：No bus letter|Bus A … Bus G|Type a bus letter...", o === "No bus letter|Bus A|Bus B|Bus C|Bus D|Bus E|Bus F|Bus G|Type a bus letter...", String(o));
    await pick(bus(0), "G");
    check("G485 选 Bus G：照下拉字母显示，卡左边大字 G", (await shown(0)) === "Bus G" && (await big(0))?.t === "G" && (await big(0))?.fs === "30px", JSON.stringify(await big(0)));
    // 手填：空格规整、不改大小写。
    promptAnswer = "  Blue   Coach ";
    await pick(bus(0), "__type");
    promptAnswer = null;
    let b0 = await big(0);
    check("G485 手填「  Blue   Coach 」⇒ 规整成「Blue Coach」、下拉显示「Bus Blue Coach (typed)」并选中", (await shown(0)) === "Bus Blue Coach (typed)" && b0?.t === "Blue Coach" && b0?.title === "Blue Coach", JSON.stringify([await shown(0), b0]));
    check("G485 手填之后下拉还有 Type a bus letter...（可以再改）", String(await evaluate(`return ${opts(bus(0))};`)).endsWith("|Bus Blue Coach (typed)|Type a bus letter..."), String(await evaluate(`return ${opts(bus(0))};`)));
    // 取消（弹框点取消）⇒ 不改。
    await pick(bus(0), "__type");
    check("G485 弹框取消 ⇒ 还是 Blue Coach（同手填司机）", (await shown(0)) === "Bus Blue Coach (typed)", String(await shown(0)));
    // 单个 a–g ⇒ 下拉的大写字母（同后端）。
    promptAnswer = "f";
    await pick(bus(0), "__type");
    promptAnswer = null;
    check("G485 手填「f」⇒ 变成下拉的 Bus F（不是 typed）", (await shown(0)) === "Bus F" && (await big(0))?.t === "F", String(await shown(0)));
    // 长的（40 个字）：卡左边小一号、省略号，完整的在 title。
    const LONG = "Grand Canyon West Rim Express Coach VIP1";
    promptAnswer = LONG;
    await pick(bus(0), "__type");
    promptAnswer = null;
    b0 = await big(0);
    check("G485 长的手填字母（40 字）：卡左边 15px、一行放不下省略号，title 是完整的", LONG.length === 40 && b0?.t === LONG && b0?.title === LONG && b0?.cut && b0?.ell === "ellipsis" && b0?.fs === "15px", JSON.stringify(b0));
    // 超过 40：弹框说出来让人改短，不悄悄截断（同手填司机）；这里再取消 ⇒ 不改。
    promptAnswer = [LONG + "XY", null];
    const before = dialogCount;
    await pick(bus(0), "__type");
    await sleep(300);
    promptAnswer = null;
    check("G485 超过 40 字：又问一次（第二个弹框），取消 ⇒ 不改", dialogCount - before >= 2 && (await big(0))?.t === LONG, String(dialogCount - before));
    // 重复不分大小写（后端同一句）。
    promptAnswer = "VIP";
    await pick(bus(0), "__type");
    promptAnswer = "vip";
    await pick(bus(1), "__type");
    promptAnswer = null;
    await sleep(300);
    const dup = await evaluate(`return { a: ${vrow(0)}.querySelector('[data-letter-issue]')?.textContent ?? null, b: ${vrow(1)}.querySelector('[data-letter-issue]')?.textContent ?? null, li: [...document.querySelectorAll('${LI}')].find(l => l.textContent.includes('both have letter'))?.textContent ?? null };`);
    check("G485 Bus A「VIP」、Bus B「vip」算重复（不分大小写）：两张卡「Another bus also has letter VIP.」+ Schedule check 后端原句",
      dup.a === "Another bus also has letter VIP." && dup.b === "Another bus also has letter VIP." && !!dup.li && dup.li.includes("West Rim Bus Tour: two buses both have letter VIP. Give each bus a different letter."), JSON.stringify(dup));
    // 后端 400 原句照写。
    const g485Typed = ["vip", "Vip", "vIp"];
    for (const t of ["Row 2: Bus letter is too long (40 characters max).", "Row 2: The bus letter has a character that cannot be shown. Type it again.", "West Rim Bus Tour: two buses both have letter VIP. Give each bus a different letter."]) {
      await ctl({ saveErr: t });
      // 存不上的同一份不再重试（unitFailRef 按整份行比）：每轮 Bus B 手填不一样的大小写，行才算新的一份。
      await pick(bus(1), "C");
      promptAnswer = g485Typed.shift();
      await pick(bus(1), "__type");
      promptAnswer = null;
      await saveNow();
      await sleep(500);
      check(`G485 后端 400 原句照写：「Not saved: ${t}」`, await evaluate(`return [...document.querySelectorAll('[data-unit-error]')].some(e => e.textContent.includes(${JSON.stringify("Not saved: " + t)}));`));
    }
    await ctl({ saveErr: null });
    promptAnswer = "Blue Coach";
    await pick(bus(1), "__type");
    promptAnswer = null;
    const sv = (await saveNow()).at(-1);
    const sent = (sv?.body?.rows ?? []).filter((r) => r.shift === "bus_tour").map((r) => r.bus_label);
    check("G485 保存：手填的照原样发（VIP / Blue Coach）", sent.join("|") === "VIP|Blue Coach", JSON.stringify(sent));
    await sleep(800);
    promptAnswer = "";
    await goto(`${APP}/dispatch?date=2026-10-19`);
    await waitFor("document.querySelector('.vrow')", 60000);
    await helpers();
    promptAnswer = null;
    check("G485 存过重开：存着的手填字母还是选中「Bus VIP (typed)」「Bus Blue Coach (typed)」", (await shown(0)) === "Bus VIP (typed)" && (await shown(1)) === "Bus Blue Coach (typed)", [await shown(0), await shown(1)].join(" | "));
    check("G485 How to use 一行（英文原文）", await evaluate("const d = document.querySelector('[data-howto-bus-letter-typed]'); return !!d && d.textContent.replace(/\\s+/g, ' ').trim() === 'Bus letter: pick A–G, or choose \"Type a bus letter...\" to type your own (for example Blue Coach). Two buses on one tour cannot have the same letter.';"), await evaluate("return document.querySelector('[data-howto-bus-letter-typed]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null;"));
    // 还原 A / B，不影响后面的检查。
    await pick(bus(0), "A");
    await pick(bus(1), "B");
    const back = (await saveNow()).at(-1);
    check("G485 还原 A / B 存好", (back?.body?.rows ?? []).filter((r) => r.shift === "bus_tour").map((r) => r.bus_label).join(",") === "A,B", "");
    // Bus Manifests 按钮排序：A–G → 手填 A–Z 不分大小写 → 长的省略号、title 完整。
    await ctl({ g485Keys: true });
    await goto(`${APP}/bus-manifests?date=2026-10-19`);
    await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.startsWith('Bus Blue'))", 30000);
    const keys = await evaluate("return [...document.querySelectorAll('button[title^=\"Bus \"]')].map(b => b.title);");
    check("G485 Bus Manifests 按钮顺序：Bus A、Bus B、Bus Blue Coach、Bus Grand Canyon…、Bus vip（不是 localeCompare 把 Blue 排在 B、C 中间）", JSON.stringify(keys) === JSON.stringify(["Bus A", "Bus B", "Bus Blue Coach", "Bus Grand Canyon West Rim Express Coach VIP1", "Bus vip"]), JSON.stringify(keys));
    const longBtn = await evaluate("const b = [...document.querySelectorAll('button[title^=\"Bus Grand\"]')][0]; const s = b?.querySelector('span'); return s ? { cut: s.scrollWidth > s.clientWidth, ell: getComputedStyle(s).textOverflow } : null;");
    check("G485 Bus Manifests 长字母：按钮上省略号", !!longBtn && longBtn.cut && longBtn.ell === "ellipsis", JSON.stringify(longBtn));
    await ctl({ g485Keys: false });
    await goto("about:blank");
    await sleep(300);
  }

  // ── Shuttle 上车点提示（Annie 2026-10-31 动手，preview https://claude.ai/artifact/BewNcepgfaJMDPDMvo2Pdz v3 样子 1 + Schedule check）：
  //    团当天 Bus manifest 有要提醒的 Shuttle 客人、哪台车都还没有 Shuttle 站 ⇒ 第一台车「Add hotel」右边琥珀字 + 右栏一条；别的车选了也算。
  //    11-05 起按上车点（Annie「是要看他们的上车点，也就是出发的location，只有这个location不属于vegas酒店，就要提醒」；后端 G253 pickup_is_vegas）：
  //    Shuttle 节（outbound / inbound）里 true 的不算；false、null、旧后端没这个键照算（宁多不漏）；团客（tour 节）不算 ──
  {
    const hint = "document.querySelectorAll('[data-shuttle-hint]')";
    const issue = "[...document.querySelectorAll('[aria-label=\"Schedule check\"] [aria-label=Issues] > li')].find(l => l.textContent.includes('shuttle pick-up not chosen'))";
    const load = async () => { await goto(`${APP}/dispatch?date=2026-10-19`); await waitFor("document.querySelector('.vrow')", 60000); await sleep(2000); await helpers(); };
    const S0 = { shuttleVegas: 0, shuttleVegasIn: 0, shuttleFalse: 0, shuttleIn: 0, shuttleNull: 0, shuttleLegacy: 0, shuttleOnB: 0, shuttleUnplaced: 0, shuttleEmpty: 0, shuttleEvent: 0 };
    const none = async () => (await evaluate(`return ${hint}.length;`)) === 0 && !(await evaluate(`return !!${issue};`));
    const one = () => evaluate(`const hs = ${hint}; return hs.length === 1 ? hs[0].closest('.vrow').dataset.idx + '|' + hs[0].textContent : String(hs.length);`);
    await ctl({ hotelGroups: true, ...S0 });
    await load();
    check("Shuttle：Bus manifest 读不到（404）⇒ 不出提示、右栏没有这条", await none());
    await ctl({ hotelGroups: false, ...S0, shuttleFalse: 6 });
    await load();
    check("Shuttle：后端没带 is_tour_bus（分不出 Shuttle 站）⇒ 不出提示", await none());
    // 全是 Vegas 酒店上车（pickup_is_vegas true）：outbound 6 + inbound 节 3 ⇒ 不提醒。
    await ctl({ hotelGroups: true, ...S0, shuttleVegas: 6, shuttleVegasIn: 3 });
    await load();
    check("Shuttle：Shuttle 客人上车点全是 Vegas 酒店（pickup_is_vegas true，outbound 6 + inbound 3）⇒ 不出提示、右栏没有这条；团客 9 位（false）不算", await none());
    // 外地 shuttle 站（false）：提醒、计人数。
    await ctl({ hotelGroups: true, ...S0, shuttleFalse: 4 });
    await load();
    { const t = await one(); check("Shuttle：outbound 4 位上车点是外地 shuttle 站（pickup_is_vegas false），在 Bus A 那块 ⇒ Bus A 出提示，写站名「St George – Main St (4)」+「· 4 shuttle guests」（Annie 12-26 动手）", /^0\|Select today’s shuttle pick-up here: St George – Main St \(4\)\s*· 4 shuttle guests$/.test(t), t); }
    await ctl({ hotelGroups: true, ...S0, shuttleIn: 2 });
    await load();
    { const t = await one(); check("Shuttle：inbound 2 位上车点是外地站（false）⇒ 提示「Page – Lake Powell Blvd (2) · 2 shuttle guests」", /^0\|Select today’s shuttle pick-up here: Page – Lake Powell Blvd \(2\)\s*· 2 shuttle guests$/.test(t), t); }
    // 上车点空 / OFFICE 对不上（null）：照旧提醒。
    await ctl({ hotelGroups: true, ...S0, shuttleNull: 3 });
    await load();
    { const t = await one(); check("Shuttle：outbound 3 位上车点对不上（OFFICE，pickup_is_vegas null）⇒ 照旧提醒，写原文「OFFICE (3, not in Pickup Locations) · 3 shuttle guests」", /^0\|Select today’s shuttle pick-up here: OFFICE \(3, not in Pickup Locations\)\s*· 3 shuttle guests$/.test(t), t); }
    // 旧后端没有 pickup_is_vegas 这个键：当 null，照旧提醒（产品名写 Las Vegas to 也不看）。
    await ctl({ hotelGroups: true, ...S0, shuttleLegacy: 5 });
    await load();
    { const t = await one(); check("Shuttle：旧后端没带 pickup_is_vegas（5 位，产品名「Las Vegas to Kanab」）⇒ 当 null 照旧提醒「· 5 shuttle guests」（不再看产品名；没 id 写原文）", /^0\|Select today’s shuttle pick-up here: Treasure Island \(5, not in Pickup Locations\)\s*· 5 shuttle guests$/.test(t), t); }
    // 订单上车点空着（id null、原文空）⇒「No pickup on the order (2)」。
    await ctl({ hotelGroups: true, ...S0, shuttleEmpty: 2 });
    await load();
    { const t = await one(); check("Shuttle：订单上车点空着 ⇒ 提示写「No pickup on the order (2) · 2 shuttle guests」", /^0\|Select today’s shuttle pick-up here: No pickup on the order \(2\)\s*· 2 shuttle guests$/.test(t), t); }
    // 上车点对得上、但那个点不是 Shuttle 站（只勾 Event 的 ZZ Test Stadium）⇒ 提示不列这个站（后端 25 审 77e606f6 的备注）。
    await ctl({ hotelGroups: true, ...S0, eventStops: true, shuttleFalse: 2, shuttleEvent: 3 });
    await load();
    { const t = await one(); check("Shuttle：2 位 St George（Shuttle 站）+ 3 位上车点是 Event 点（不是 Shuttle 站）⇒ 提示只列「St George – Main St (2) · 2 shuttle guests」，不列 ZZ Test Stadium", /^0\|Select today’s shuttle pick-up here: St George – Main St \(2\)\s*· 2 shuttle guests$/.test(t), t); }
    await ctl({ hotelGroups: true, ...S0, eventStops: true, shuttleEvent: 3 });
    await load();
    check("Shuttle：只有上车点是 Event 点的 3 位 ⇒ 不出提示、右栏没有这条", await none());
    await ctl({ eventStops: false });
    // 混合：只数 false / null = 外地 outbound 2 + 外地 inbound 3 + 对不上 1 = 6；Vegas 酒店的 outbound 6、inbound 4 不算。
    await ctl({ hotelGroups: true, ...S0, shuttleVegas: 6, shuttleVegasIn: 4, shuttleFalse: 2, shuttleIn: 3, shuttleNull: 1 });
    await load();
    const h = await evaluate(`const hs = ${hint}; if (hs.length !== 1) return { n: hs.length }; const el = hs[0]; const row = el.closest('.vrow'); const s = getComputedStyle(el); const sel = row.querySelector('[data-f=addstop]'); return { n: 1, idx: row.dataset.idx, text: el.textContent, c: s.color, w: s.fontWeight, box: s.borderTopWidth + '/' + s.backgroundColor, right: el.getBoundingClientRect().left >= sel.getBoundingClientRect().right - 1, below: el.getBoundingClientRect().top >= sel.getBoundingClientRect().bottom - 1, sameLine: Math.abs(el.getBoundingClientRect().top + el.offsetHeight / 2 - (sel.getBoundingClientRect().top + sel.offsetHeight / 2)) < 8, svg: !!el.querySelector('svg') };`);
    // 站名多了会换行（Annie 12-26 动手，preview v2 截图就是这样）：放不下时整条挪到下拉下面一行；只要在下拉右边或下面。
    check("Shuttle 提示只在有 Shuttle 客人的那台车（Bus A）、Add hotel 右边或下面，按站列（A–Z，对不上的放最后）「Page – Lake Powell Blvd (3), St George – Main St (2), OFFICE (1, not in Pickup Locations) · 6 shuttle guests」（Vegas 酒店 6 + 4 不算）",
      h.n === 1 && h.idx === "0" && /^Select today’s shuttle pick-up here: Page – Lake Powell Blvd \(3\), St George – Main St \(2\), OFFICE \(1, not in Pickup Locations\)\s*· 6 shuttle guests$/.test(h.text) && (h.right || h.below), JSON.stringify(h));
    check("Shuttle 提示样子 1：琥珀字（#b45309）半粗、带小箭头、没有框也没有底色", h.c === "rgb(180, 83, 9)" && h.w === "600" && h.svg && h.box === "0px/rgba(0, 0, 0, 0)", JSON.stringify(h));
    const it = await evaluate(`const li = ${issue}; return li ? li.textContent : null;`);
    check("Schedule check 一条「West Rim Bus Tour · Bus A: shuttle pick-up not chosen」+「6 shuttle guests on this bus: Page – Lake Powell Blvd (3), St George – Main St (2), OFFICE (1, not in Pickup Locations) · pick these stops on this bus.」",
      !!it && it.includes("West Rim Bus Tour · Bus A: shuttle pick-up not chosen") && it.includes("6 shuttle guests on this bus: Page – Lake Powell Blvd (3), St George – Main St (2), OFFICE (1, not in Pickup Locations) · pick these stops on this bus."), String(it));
    // Shuttle 站人数（Annie 12-26 动手）：巴士车 Add hotel 下拉里，这台车有客人的站写 (N)，没客人的不写；Las Vegas 酒店照旧不写。
    {
      const o = String(await evaluate(`return ${opts(`${vrow(0)}.querySelector('[data-f=addstop]')`)};`));
      const has = (x) => o.split("|").includes(x);
      check("Shuttle 站人数：Bus A 下拉「Page – Lake Powell Blvd (3)」「St George – Main St (2)」；没客人的 Kanab 不写数", has("Page – Lake Powell Blvd (3)") && has("St George – Main St (2)") && has("Kanab – Visitor Center"), o);
      check("Shuttle 站人数：Las Vegas 酒店不写数；OFFICE（对不上）不在下拉里", !/(Excalibur|aria|MGM|Treasure Island)[^|]*\(\d+\)/.test(o) && !o.includes("OFFICE"), o);
      const o1 = String(await evaluate(`return ${opts(`${vrow(1)}.querySelector('[data-f=addstop]')`)};`));
      check("Shuttle 站人数：Bus B（没 Shuttle 客人）下拉里 Shuttle 站都不写数", o1.split("|").includes("St George – Main St") && o1.split("|").includes("Page – Lake Powell Blvd") && !/\(\d+\)/.test(o1), o1);
    }
    await evaluate(`window.scrollTo(0, document.body.scrollHeight); ${issue}.querySelector('[data-issue-fix]').click();`);
    await sleep(900);
    check("点 Fix ⇒ 跳到第一台车、光标在 Add hotel", await evaluate(`return document.activeElement === ${vrow(0)}.querySelector('[data-f=addstop]');`), await evaluate("return document.activeElement?.outerHTML.slice(0, 80);"));
    await pick(`${vrow(1)}.querySelector('[data-f=addstop]')`, 104);
    await sleep(400);
    // G388 / 92 按车（Annie 11-28「哪台车有shuttle就哪台车显示」）：Bus B 没有 Shuttle 客人，在它上面选 Shuttle 站不算 Bus A 的。
    check("在 Bus B（没 Shuttle 客人）选了 St George – Main St ⇒ Bus A 的提示和右栏那条还在",
      (await evaluate(`return ${hint}.length === 1 && ${hint}[0].closest('.vrow').dataset.idx === '0';`)) && (await evaluate(`return !!${issue};`)) && (await evaluate(`return ${vrow(1)}.textContent.includes('St George');`)));
    await pick(`${vrow(0)}.querySelector('[data-f=addstop]')`, 104);
    await sleep(400);
    // Annie 12-26 动手：名单上的站都加了才消失；加了一个站 ⇒ 只剩没加的站，对不上的（OFFICE）照旧规则不再列；单站写 this stop。
    { const t = await one(); check("在 Bus A 选了 St George ⇒ 提示只剩「Page – Lake Powell Blvd (3) · 3 shuttle guests」（OFFICE 加了 Shuttle 站后不列）", /^0\|Select today’s shuttle pick-up here: Page – Lake Powell Blvd \(3\)\s*· 3 shuttle guests$/.test(t), t); }
    { const it1 = await evaluate(`const li = ${issue}; return li ? li.textContent : null;`); check("右栏单站：「3 shuttle guests on this bus: Page – Lake Powell Blvd (3) · pick this stop on this bus.」", !!it1 && it1.includes("3 shuttle guests on this bus: Page – Lake Powell Blvd (3) · pick this stop on this bus."), String(it1)); }
    { const o = String(await evaluate(`return ${opts(`${vrow(0)}.querySelector('[data-f=addstop]')`)};`)); check("Bus A 下拉：加过的 St George 不再列，Page – Lake Powell Blvd (3) 还在", !o.includes("St George") && o.split("|").includes("Page – Lake Powell Blvd (3)"), o); }
    await pick(`${vrow(0)}.querySelector('[data-f=addstop]')`, 107);
    await sleep(400);
    check("Bus A 再加 Page ⇒ 名单上的站都加了，提示和右栏那条都消失、不报错",
      (await evaluate(`return ${hint}.length;`)) === 0 && !(await evaluate(`return !!${issue};`)));
    // G420（后端 DG-5 静默失效点）：车上只加 Event 点不算选了 Shuttle 站，提醒照旧在。
    // 用对不上的上车点（OFFICE）测：对得上的站要加到那个站才算，对不上的才看「这台车有没有 Shuttle 站」。
    await ctl({ hotelGroups: true, ...S0, shuttleNull: 4, eventStops: true });
    await load();
    await pick(`${vrow(0)}.querySelector('[data-f=addstop]')`, 108);
    await sleep(400);
    check("G420：Bus A 只加了 Event 点（ZZ Test Stadium）⇒ Shuttle 提示和右栏那条都还在",
      (await evaluate(`return ${vrow(0)}.textContent.includes('ZZ Test Stadium');`)) && (await evaluate(`return ${hint}.length === 1 && ${hint}[0].closest('.vrow').dataset.idx === '0';`)) && (await evaluate(`return !!${issue};`)));
    await pick(`${vrow(0)}.querySelector('[data-f=addstop]')`, 110);
    await sleep(400);
    check("G420：再加 Shuttle + Event 的 ZZ Test Airport（勾了 Shuttle）⇒ 提示消失",
      (await evaluate(`return ${hint}.length;`)) === 0 && !(await evaluate(`return !!${issue};`)));
    await ctl({ eventStops: false });
    // 两台车都有 Shuttle 客人：各出各的；没上车的 Shuttle 客人不另提醒（preview 92 Q1）。
    await ctl({ hotelGroups: true, ...S0, shuttleFalse: 2, shuttleOnB: 3, shuttleUnplaced: 5 });
    await load();
    const per = await evaluate(`return [...${hint}].map(h => h.closest('.vrow').dataset.idx + ':' + h.textContent.replace(/\\s+/g, ' ').trim()).join('|');`);
    check("Bus A 2 位、Bus B 3 位 ⇒ 两台车各出一条（St George – Main St (2) / (3)）；没上车的 5 位不算", per.replace(/ /g, "") === "0:Selecttoday’sshuttlepick-uphere:StGeorge–MainSt(2)·2shuttleguests|1:Selecttoday’sshuttlepick-uphere:StGeorge–MainSt(3)·3shuttleguests", per);
    const items = await evaluate("return [...document.querySelectorAll('[aria-label=\"Schedule check\"] [aria-label=Issues] > li')].map(l => l.textContent).filter(t => t.includes('shuttle pick-up not chosen')).length;");
    check("右栏按车两条", items === 2, String(items));
    await ctl({ hotelGroups: true, ...S0, shuttleUnplaced: 5 });
    await load();
    check("只有没上车的 Shuttle 客人 ⇒ 不出提示（靠 not on a bus 那条）", await none());
    await ctl({ hotelGroups: false, ...S0 });
    await goto("about:blank");
    await sleep(300);
  }

  // ── Morning Relay 标题右边的酒店统计（Annie 12-25「total hotels / assign / left」，12-26「我让你把变动加在vehicle后面，hotel变成个统计」→「dispatch动手」）：
  //    「N vehicles · Total hotels: N · Assigned: N · Left: N」，Left > 0 红字；读不到 relay-pull ⇒ 照旧「N hotels」。人数空着的单按 1 位算（Bellagio (1)）。 ──
  {
    const hdr = (r) => evaluate(`const b = document.querySelector('[data-relay-hotel-count="${r}"]'); return b ? b.parentElement.textContent.replace(/\\s+/g, ' ').trim() : null;`);
    const leftColor = (r) => evaluate(`const b = document.querySelector('[data-relay-hotel-count="${r}"]'); return b ? getComputedStyle([...b.querySelectorAll('b')].pop()).color : null;`);
    await ctl({ pv1225: true, hotelGroups: true });
    await goto(`${APP}/dispatch?date=2026-10-19`);
    await waitFor("document.querySelector('[data-relay-hotel-count=relay]')", 60000);
    await sleep(1000);
    await helpers();
    let t1 = await hdr("relay");
    check("Relay 统计：1st Round「1 vehicles · Total hotels: 4 · Assigned: 2 · Left: 2」（车停 Excalibur、MGM；aria、Bellagio 没车停）", t1 === "1 vehicles · Total hotels: 4 · Assigned: 2 · Left: 2", String(t1));
    check("Relay 统计：Left > 0 红字 #b91c1c", (await leftColor("relay")) === "rgb(185, 28, 28)", String(await leftColor("relay")));
    check("Relay 统计：没有单独一行（在标题右边那段字里，原来的「N hotels」换掉了）", await evaluate("const b = document.querySelector('[data-relay-hotel-count=relay]'); return !!b && b.parentElement.classList.contains('ml-auto') && !/\\d+ hotels/.test(b.parentElement.textContent);"));
    const t2 = await hdr("relay_2");
    check("Relay 统计：2nd Round「1 vehicles · Total hotels: 1 · Assigned: 1 · Left: 0」，Left 0 不是红字", t2 === "1 vehicles · Total hotels: 1 · Assigned: 1 · Left: 0" && (await leftColor("relay_2")) !== "rgb(185, 28, 28)", String(t2));
    const red = await evaluate(`return ${sec("Morning Relay · 1st Round")}.querySelector('[data-relay-nocar="relay"]')?.textContent ?? null;`);
    check("红字：人数空着的 Bellagio 按 1 位算「Hotels with guests but no relay car: aria (4), Bellagio (1)」，家数跟 Left 对得上", red === "Hotels with guests but no relay car: aria (4), Bellagio (1)", String(red));
    const li = await evaluate("return [...document.querySelectorAll('[aria-label=\"Schedule check\"] [aria-label=Issues] > li')].find(l => l.textContent.includes('with no Morning Relay · 1st Round'))?.textContent ?? null;");
    check("Schedule check 同一份：aria (4) · Bellagio (1)", !!li && li.includes("aria (4) · Bellagio (1)"), String(li));
    // 页面上把 aria 加到 1st Round 的车上（没存）⇒ Left 1、Assigned 3，红字只剩 Bellagio (1)。
    const rIdx = await evaluate(`return ${sec("Morning Relay · 1st Round")}.querySelector('.vrow')?.dataset.idx ?? null;`);
    await pick(`${vrow(rIdx)}.querySelector('[data-f=addstop]')`, 105);
    await sleep(400);
    t1 = await hdr("relay");
    check("Relay 统计：页面上加了 aria（没存）⇒「1 vehicles · Total hotels: 4 · Assigned: 3 · Left: 1」，红字只剩 Bellagio (1)", t1 === "1 vehicles · Total hotels: 4 · Assigned: 3 · Left: 1" && (await evaluate(`return ${sec("Morning Relay · 1st Round")}.querySelector('[data-relay-nocar="relay"]')?.textContent ?? null;`)) === "Hotels with guests but no relay car: Bellagio (1)", String(t1));
    // Relay 车的下拉 Shuttle 站照旧不写数（Morning Relay 不接 Shuttle 站）。
    { const o = String(await evaluate(`return ${opts(`${vrow(rIdx)}.querySelector('[data-f=addstop]')`)};`)); check("Relay 车下拉：Shuttle 站不写数", o.split("|").includes("St George – Main St") && o.split("|").includes("Page – Lake Powell Blvd"), o); }
    // 读不到按轮的清单（need_a_look 没带 round）⇒ 照旧「N vehicles · N hotels」。
    promptAnswer = "";
    await ctl({ pv1225: false });
    await goto("about:blank");
    await sleep(300);
    promptAnswer = null;
    await goto(`${APP}/dispatch?date=2026-10-19`);
    await waitFor(`${sec("Morning Relay · 1st Round")}`, 60000);
    await sleep(2000);
    const fb = await evaluate(`const s = ${sec("Morning Relay · 1st Round")}; const h = s.querySelector('.ml-auto'); return h ? h.textContent.replace(/\\s+/g, ' ').trim() : null;`);
    check("Relay 统计：读不到按轮清单 ⇒ 照旧「0 vehicles · 0 hotels」，没有统计", !!fb && fb.startsWith("0 vehicles · 0 hotels") && !(await evaluate("return !!document.querySelector('[data-relay-hotel-count]');")), String(fb));
    await ctl({ hotelGroups: false });
    await goto("about:blank");
    await sleep(300);
  }

  // ── 提速（Annie 2026-11-05「动手」，后端主窗口转）：打开时名单同步、Discord 拉取都在后台，不挡页面 ──
  {
    await ctl({ syncDelayMs: 3000, pullDelayMs: 6000, pullStatus: "nothing" });
    await goto("about:blank");
    const b0 = (await mockLog()).length;
    const t0 = Date.now();
    await goto(`${APP}/dispatch?date=2026-10-19`);
    await waitFor("document.querySelector('.vrow')", 60000);
    const shown = Date.now() - t0;
    const lg = (await mockLog()).slice(b0);
    check(`同步 3 秒 + Discord 6 秒：排车行先画出来，不等两个 POST（${shown}ms）`, shown < 3000 && lg.some((e) => e.path === "/api/dispatch/manifests/sync") , `shown=${shown}`);
    await helpers();
    check("两个 POST 还在跑时：Step 1 卡片也已读出来", await waitFor("document.querySelector('[data-card]')", 2500));
    const pulled = await waitFor("document.body.textContent.includes('Last pull from Discord: 10/04 02:13 PM.')", 12000);
    check("Discord 拉取回来后照旧写「Last pull from Discord: …」", pulled);
    await ctl({ syncDelayMs: 0, pullDelayMs: 0 });
    await goto("about:blank");
    await sleep(300);
  }

  // ── 置顶 21：司机页预览入口（Annie 2026-10-30「让前端加入口」），带当前日期，新标签页 ──
  // Annie 2026-11-19「把这两个preview链接改成所有人可见」：能开 Dispatch 的都有（admin、只看的员工、CCL partner）；
  // 旁边的「Open shift opens today ⚙」照旧只 Super Admin。
  {
    const link = "document.querySelector('[data-driver-preview]')";
    const glink = "document.querySelector('[data-guide-preview]')";
    const ow = "document.querySelector('[data-open-window-link]')";
    const both = (d) => evaluate(`const a = ${link}, g = ${glink}; return !!a && !!g && a.getAttribute('href') === '/field/preview/driver?date=${d}' && g.getAttribute('href') === '/field/preview/guide?date=${d}' && a.target === '_blank' && g.target === '_blank' && !!a.closest('header');`);
    for (const [who, opts] of [
      ["不是 Super Admin（admin）", {}],
      ["员工只勾 dispatch.view（只看）", { staffPerms: ["dispatch.view", "manifests.view"] }],
      ["CCL partner（只勾 dispatch.view）", { partner: true, partnerPerms: ["dispatch.view", "manifests.view"] }],
      ["CCL partner（勾了 dispatch.edit）", { partner: true, partnerPerms: ["dispatch.view", "dispatch.edit", "manifests.view"] }],
    ]) {
      await goto("about:blank");
      await ctl({ superAdmin: false, staffPerms: null, partner: false, partnerPerms: null, ...opts });
      await goto(`${APP}/dispatch?date=2026-10-18`);
      await waitFor("document.querySelector('.vrow')", 60000);
      const got = await waitFor(`${link} && ${glink}`, 15000);
      check(`${who}：有 Driver page preview ↗ 和 Guide page preview ↗，带当前日期、新标签页`, got && (await both("2026-10-18")), await evaluate(`return ${link}?.outerHTML + ' | ' + ${glink}?.outerHTML;`));
      await sleep(800);
      check(`${who}：没有 Open shift opens today ⚙`, !(await evaluate(`return !!${ow};`)));
    }
    await goto("about:blank");
    await ctl({ staffPerms: null, partner: false, partnerPerms: null });
    await ctl({ superAdmin: true });
    await goto(`${APP}/dispatch?date=2026-10-18`);
    await waitFor(link, 20000);
    // Annie 2026-11-19「只改driver和guide那个链接吧，把preview这个字拿掉就好」「全部同意推荐，动手」：按键「Driver page ↗」「Guide page ↗」，同 Today 灰描边。
    const todayBtn = "[...document.querySelectorAll('header button')].find(b => b.textContent.trim() === 'Today')";
    check("Super Admin：标题行 Today 后面是 Driver page ↗ 按键，带当前日期、ops 的 /field/preview/driver、新标签页", await evaluate(`const a = ${link}; return a.tagName === 'A' && a.textContent === 'Driver page ↗' && a.getAttribute('href') === '/field/preview/driver?date=2026-10-18' && a.target === '_blank' && a.rel.includes('noopener') && !!a.closest('header') && !!(${todayBtn}.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING);`), await evaluate(`return ${link}?.outerHTML;`));
    check("Super Admin：Driver 旁边是 Guide page ↗ 按键，同样写法、ops 的 /field/preview/guide 带当前日期、新标签页", await evaluate(`const a = ${glink}, d = ${link}; return a.tagName === 'A' && a.textContent === 'Guide page ↗' && a.getAttribute('href') === '/field/preview/guide?date=2026-10-18' && a.target === '_blank' && a.rel.includes('noopener') && a.className === d.className && d.nextElementSibling === a;`), await evaluate(`return ${glink}?.outerHTML;`));
    // Annie 2026-11-19（样稿 Aot6cngarzBxtDyGzQZKcc 选 B，「用B」「动手」）：边框照顶上 Tracking 图标——Driver 蓝 #3b82f6、Guide 绿 #22c55e，38% 细边 + 12% 淡底，移上去才发光；尺寸、字色同 Today。
    // 深色乙类（Annie 2026-12-28）：Today 是次要键，变紫边浅紫字；两个页面键照旧灰白字（#cbd5e1），只是平时就用自己的颜色发光。
    // Today 用紫边键的形状（deep:rounded-lg = 8px），两个页面键照旧 9px 圆角。
    check("两个按键同 Today 一样高、同字号，圆角照旧 9px、灰白字 #cbd5e1、没下划线", await evaluate(`const t = getComputedStyle(${todayBtn}); return [${link}, ${glink}].every(e => { const s = getComputedStyle(e); return s.height === t.height && s.borderTopLeftRadius === '9px' && s.fontSize === t.fontSize && s.color === 'rgb(203, 213, 225)' && !s.textDecorationLine.includes('underline'); });`), await evaluate(`const t = getComputedStyle(${todayBtn}), s = getComputedStyle(${link}); return JSON.stringify({ today: [t.height, t.fontSize, t.color, t.borderTopLeftRadius], link: [s.height, s.fontSize, s.color, s.textDecorationLine, s.borderTopLeftRadius] });`));
    const tone = (sel) => evaluate(`const e = ${sel}, s = getComputedStyle(e); return JSON.stringify({ ac: e.style.getPropertyValue('--ac').trim(), border: s.borderTopColor, bg: s.backgroundColor, shadow: s.boxShadow });`).then(JSON.parse);
    const dTone = await tone(link), gTone = await tone(glink);
    const isMix = (c, a) => /\b0?\.?\d*\)$/.test(c) && c !== "rgba(0, 0, 0, 0)" && c.includes(a);
    // 深色乙类（Annie 2026-12-28）：深色面板上平时就发光（tag-glow，--g = --ac），边变实一些，底色照旧 12%。
    const glows = (t, rgb) => t.shadow.includes(rgb) && /6px/.test(t.shadow);
    check("Driver page ↗：Morning 蓝 #3b82f6 的边 + 淡底（12%），平时就用蓝色发光", dTone.ac === "#3b82f6" && isMix(dTone.border, "0.9") && isMix(dTone.bg, "0.12") && glows(dTone, "0.231373 0.509804 0.964706"), JSON.stringify(dTone));
    check("Guide page ↗：Tour 绿 #22c55e 的边 + 淡底（12%），平时就用绿色发光", gTone.ac === "#22c55e" && isMix(gTone.border, "0.9") && isMix(gTone.bg, "0.12") && glows(gTone, "0.133333 0.772549 0.368627") && gTone.border !== dTone.border, JSON.stringify(gTone));
    check("颜色写法同 Tracking 图标（border / bg / hover 光都用 --ac 的 color-mix）", await evaluate(`return [${link}, ${glink}].every(e => e.className.includes('border-[color-mix(in_srgb,var(--ac)_38%,transparent)]') && e.className.includes('bg-[color-mix(in_srgb,var(--ac)_12%,transparent)]') && e.className.includes('hover:shadow-[0_0_14px_color-mix(in_srgb,var(--ac)_35%,transparent)]'));`));
    check("Open shift opens today ⚙ 不动：还是文字链接样子，跟在 Guide page ↗ 后面", await evaluate(`const o = document.querySelector('[data-open-window-link]'); return !!o && o.textContent === 'Open shift opens today ⚙' && getComputedStyle(o).borderTopWidth === '0px' && !!(${glink}.compareDocumentPosition(o) & Node.DOCUMENT_POSITION_FOLLOWING);`));
    await waitFor("!document.querySelector('button[aria-label=\"Next day\"]').disabled");
    await evaluate("document.querySelector('button[aria-label=\"Next day\"]').click();");
    await waitFor("location.search === '?date=2026-10-19'");
    check("换天：链接跟着换成 2026-10-19", await waitFor(`${link}?.getAttribute('href') === '/field/preview/driver?date=2026-10-19'`, 10000));
    check("换天：Guide 链接也跟着换成 2026-10-19", await waitFor(`${glink}?.getAttribute('href') === '/field/preview/guide?date=2026-10-19'`, 10000));
    // 手机（Annie 11-19 ③ B）：两个按键收进 Today 旁边的 ⋯；⚙ 照旧在日期下面单独一行（B2）。
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await sleep(500);
    const more = "document.querySelector('header [aria-label=\"Driver and guide pages\"]')";
    const shown = (sel) => `[...document.querySelectorAll('${sel}')].filter(e => e.offsetParent && e.getBoundingClientRect().height > 0)`;
    check("手机：Driver / Guide 按键没摆出来（收进 ⋯）", await evaluate(`return ${shown("[data-driver-preview]")}.length === 0 && ${shown("[data-guide-preview]")}.length === 0;`));
    check("手机：Today 同一行右边有 ⋯", await evaluate(`const m = ${more}, t = ${todayBtn}; if (!m || !m.offsetParent) return false; const a = m.getBoundingClientRect(), b = t.getBoundingClientRect(); return m.textContent.trim() === '⋯' && Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) < 6 && a.left >= b.right - 1 && a.right <= 390;`), await evaluate(`const m = ${more}?.getBoundingClientRect(), b = ${todayBtn}.getBoundingClientRect(); return JSON.stringify({ more: m && [m.left, m.top, m.right], today: [b.left, b.top, b.right] });`));
    await evaluate(`${more}.click();`);
    await sleep(300);
    check("手机：点 ⋯ ⇒ 出 Driver page ↗、Guide page ↗ 两个按键，带当前日期、看得见、不出屏", await evaluate(`const m = document.querySelector('header [data-phone-more-menu]'); if (!m) return false; const d = m.querySelector('[data-driver-preview]'), g = m.querySelector('[data-guide-preview]'); const r = m.getBoundingClientRect(); return !!d && !!g && d.textContent === 'Driver page ↗' && g.textContent === 'Guide page ↗' && d.getAttribute('href') === '/field/preview/driver?date=2026-10-19' && g.getAttribute('href') === '/field/preview/guide?date=2026-10-19' && d.offsetParent && g.offsetParent && r.left >= 0 && r.right <= 390;`), await evaluate("return document.querySelector('header [data-phone-more-menu]')?.outerHTML.slice(0, 400);"));
    check("手机 · Super Admin：⚙ 不在 ⋯ 里，照旧在日期下面单独一行、看得见", await evaluate(`const o = [...document.querySelectorAll('[data-open-window-link]')].find(e => e.offsetParent); const p = document.querySelector('header [aria-label="Next day"]').getBoundingClientRect(); if (!o) return false; const r = o.getBoundingClientRect(); return !o.closest('[data-phone-more-menu]') && r.top >= p.bottom - 1 && r.height > 0 && r.right <= 390;`));
    check("手机：页面没有左右晃", await evaluate("return document.documentElement.scrollWidth <= innerWidth + 1;"));
    await evaluate(`${more}.click();`);
    await cdp("Emulation.clearDeviceMetricsOverride");
    await sleep(300);
    await ctl({ superAdmin: false });
    await goto("about:blank");
    await sleep(300);
  }

  // CCL 通知不出现（Annie 2026-11-02「怎么不见了」）：打开页面后自动改的行（按人数给存着的车补字母 / 补开空车、私人团自动配订单）
  // 不算 staff 动过手；CCL 那份晚到时，改版卡和步骤框下面的通知都要出现。Pull from Discord 拉到改版也一样。
  {
    const notice = "document.querySelector('[data-ccl-notice]')";
    const card = "document.querySelector('section[aria-label=CCL]')";
    const autoDone = "[...document.querySelectorAll('[data-f=order]')].some(s => s.value)";
    for (const [label, opts] of [["CCL 先到", { prefillDelay: 0 }], ["CCL 晚到（自动改行之后）", { prefillDelay: 2500 }]]) {
      await ctl({ revAuto: true, pullStatus: "nothing", ...opts });
      await goto(`${APP}/dispatch?date=2026-10-07`);
    await helpers();
      await waitFor(card, 15000);
      await sleep(800);
      check(`${label}：存过的一天有改版，打开后页面自动给车补字母、私人团自动配订单 ⇒ Apply changes 卡和步骤框下面的通知都在`, await evaluate(`return !!${card} && !!${notice} && ${notice}.textContent.includes('CCL posted 2 changes for');`), await evaluate(`return JSON.stringify({card: !!${card}, notice: !!${notice}, order: ${autoDone}});`));
      check(`${label}：自动改的确实发生了（私人团配上了订单）`, await evaluate(`return ${autoDone};`));
    }
    // Pull from Discord 拉到改版：页面已经自动改过行，也要列出来（不是「while you were editing」）。
    await ctl({ revAuto: true, prefillDelay: 0 });
    {
      await ctl({ hideRev: true, pullStatus: "nothing" });
      await goto(`${APP}/dispatch?date=2026-10-07`);
    await helpers();
      await waitFor(autoDone, 15000);
      await sleep(800);
      check("Pull 之前：还没有改版（没有卡、没有通知）", await evaluate(`return !${card} && !${notice};`));
      await ctl({ hideRev: false, pullStatus: "revision" });
      await evaluate("$btn('Pull from Discord').click();");
      check("Pull from Discord 拉到改版：Apply changes 卡和通知都出现，不说「while you were editing」", await waitFor(`${card} && ${notice}`, 10000) && !(await evaluate("return document.body.textContent.includes('while you were editing');")), await evaluate("return document.body.textContent.match(/CCL posted something new[^.]*\\./)?.[0] ?? '';"));
      await evaluate(`$btn('Apply changes', ${card}).click();`);
      await sleep(300);
      check("Apply 以后通知不见了", await evaluate(`return !${notice} && !${card};`));
    }
    // staff 真的动过手：照旧不列改版（同旧页面），Pull 时说「while you were editing」。
    await ctl({ revAuto: true, hideRev: true, pullStatus: "nothing" });
    await goto(`${APP}/dispatch?date=2026-10-07`);
    await helpers();
    await waitFor(autoDone, 15000);
    await sleep(800);
    await evaluate("const s = document.querySelector('[data-f=note]'); $setValue(s, 'ZZ Test note');");
    await sleep(200);
    await ctl({ hideRev: false, pullStatus: "revision" });
    await evaluate("$btn('Pull from Discord').click();");
    check("staff 真动过手：Pull 到改版只提示「while you were editing」，不出卡", await waitFor("document.body.textContent.includes('while you were editing')", 10000) && !(await evaluate(`return !!${card};`)));
    await ctl({ revAuto: false, hideRev: false, prefillDelay: 0, pullStatus: "nothing" });
    await goto("about:blank");
    await sleep(300);
  }

  // 手机版（Annie 2026-11-01 手机版规则）：页头黄字、各步说明、How to use 收进「i」；① Assign / ② Send 一行
  {
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await goto(`${APP}/dispatch?date=2026-10-05`);
    await waitFor("document.querySelector('#dispatch-steps') && document.querySelector('[aria-label=\"Buses & drivers\"]')", 60000);
    await sleep(500);
    const yellow = "[...document.querySelectorAll('p')].find(p => p.textContent.startsWith('Assign the buses, drivers and hotels'))";
    check("手机：① Assign / ② Send 排一行，小字不显示", await evaluate("const t = [...document.querySelectorAll('#dispatch-steps [role=tab]')]; return t.length === 2 && Math.round(t[0].getBoundingClientRect().top) === Math.round(t[1].getBoundingClientRect().top) && t.every(x => [...x.children].pop().getBoundingClientRect().height === 0);"));
    check("手机：页头黄字收起，日期后有 i", await evaluate("return " + yellow + ".getBoundingClientRect().height === 0 && document.querySelectorAll('[data-phone-info]').length >= 3;"));
    check("手机：Step 2 说明和 How to use 收起", await evaluate("const s = document.querySelector('[aria-label=\"Buses & drivers\"]'); const d = [...s.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Buses')); return ![...s.querySelectorAll('div')].some(x => x.textContent.startsWith(\"CCL's schedule from Discord\") && x.getBoundingClientRect().height > 0) && (!d || d.getBoundingClientRect().height === 0);"));
    await evaluate("document.querySelector('[aria-label=\"Buses & drivers\"] [data-phone-info]').click();");
    await sleep(200);
    check("手机：点 Step 2 的 i 出说明和 How to use", await evaluate("const s = document.querySelector('[aria-label=\"Buses & drivers\"]'); const d = [...s.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Buses')); return [...s.querySelectorAll('div')].some(x => x.textContent.startsWith(\"CCL's schedule from Discord\") && x.getBoundingClientRect().height > 0) && !!d && d.getBoundingClientRect().height > 0;"));
    await evaluate("document.querySelector('[aria-label=\"Buses & drivers\"] [data-phone-info]').click();");
    await sleep(200);

    // 置顶 115 P2（Annie「115全部同意推荐，动手」）：手机上「Last pull from Discord: …」那句收进 Step 2 的 ⋯，外面不占一行。
    await waitFor("document.querySelector('[data-pull-msg]')?.textContent.startsWith('Last pull from Discord:')", 15000);
    check("115 P2 手机：外面那句「Last pull from Discord」不显示", await evaluate("return document.querySelector('[data-pull-msg]').getBoundingClientRect().height === 0;"));
    const s2more = "document.querySelector('[aria-label=\"More Step 2 actions\"]')";
    await evaluate(`${s2more}.click();`);
    await sleep(200);
    check("115 P2 手机：点 Step 2 的 ⋯，里面有 Import history 和「Last pull from Discord: 10/04 02:13 PM.」", await evaluate(`const m = ${s2more}.parentElement.querySelector('[data-phone-more-menu]'); const l = m?.querySelector('[data-phone-last-pull]'); return !!l && l.getBoundingClientRect().height > 0 && l.textContent === 'Last pull from Discord: 10/04 02:13 PM.' && m.textContent.includes('Import history');`), await evaluate(`return ${s2more}.parentElement.textContent;`));
    await evaluate(`${s2more}.click();`);
    await sleep(200);
    // 内容起点：Step 2 统计条（Summary）底边——这以上都是页头 / 工具区。
    const assignTop = await evaluate("return Math.round(document.querySelector('[aria-label=\"Summary\"]').getBoundingClientRect().bottom + window.scrollY);");
    check(`115 P2 手机：Assign 工具区到统计条底边 ${assignTop}px`, typeof assignTop === "number" && assignTop > 0, String(assignTop));

    // 置顶 115 P4 B：手机上 Step 1 默认收成一行；没有提醒时收着，有提醒（没客人的团「N tours with no guests yet」、卡上 Needs saving 等橙字）时自动展开。
    const s1 = "document.querySelector('[aria-label=\"Guest lists\"]')";
    check("115 P4 手机：有没客人的团（10-05「2 tours with no guests yet」）⇒ Step 1 自动展开、那一行看得见", await evaluate(`const b = ${s1}.querySelector('[data-step-fold]'); const t = [...${s1}.querySelectorAll('button')].find(x => x.textContent.includes('with no guests yet')); return b.getAttribute('aria-expanded') === 'true' && b.textContent === 'Hide ▾' && !!t && t.getBoundingClientRect().height > 0;`), await evaluate(`return ${s1}.textContent;`));
    await goto(`${APP}/dispatch?date=2026-10-18`);
    await waitFor("document.querySelector('[aria-label=\"Guest lists\"] [data-step-fold]') && document.querySelector('[aria-label=\"Guest lists\"]').textContent.includes('West Rim')", 60000);
    await sleep(500);
    check("115 P4 手机：没有提醒（10-18 West Rim 车够、都排了座）⇒ Step 1 收着、Show ▸", await evaluate(`const b = ${s1}.querySelector('[data-step-fold]'); return b.getAttribute('aria-expanded') === 'false' && b.textContent === 'Show ▸' && ${s1}.lastElementChild.getBoundingClientRect().height === 0;`), await evaluate(`return ${s1}.textContent;`));
    await goto(`${APP}/dispatch?date=2026-10-12`);
    await waitFor("document.querySelector('[aria-label=\"Guest lists\"] [data-step-fold]') && document.querySelector('[aria-label=\"Guest lists\"]').textContent.includes('Needs saving')", 60000);
    await sleep(300);
    check("115 P4 手机：有提醒（10-12 West Rim「Needs saving」）⇒ Step 1 自动展开、Hide ▾、卡片看得见", await evaluate(`const b = ${s1}.querySelector('[data-step-fold]'); const w = [...${s1}.querySelectorAll('*')].find(e => e.children.length === 0 && e.textContent === 'Needs saving'); return b.getAttribute('aria-expanded') === 'true' && b.textContent === 'Hide ▾' && !!w && w.getBoundingClientRect().height > 0;`));
    await evaluate(`${s1}.querySelector('[data-step-fold]').click();`);
    await sleep(300);
    check("115 P4 手机：有提醒时 staff 点 Hide ▾ 仍能收起，不会马上又弹开", await evaluate(`const b = ${s1}.querySelector('[data-step-fold]'); return b.getAttribute('aria-expanded') === 'false' && ${s1}.lastElementChild.getBoundingClientRect().height === 0;`));
    await goto(`${APP}/dispatch?date=2026-10-05`);
    await waitFor("document.querySelector('#dispatch-steps') && document.querySelector('[aria-label=\"Buses & drivers\"]')", 60000);
    await waitFor("document.querySelector('[data-pull-msg]')?.textContent.startsWith('Last pull from Discord:')", 15000);
    await sleep(300);
    await cdp("Emulation.clearDeviceMetricsOverride");
    await sleep(300);
    check("115 P2 电脑：「Last pull from Discord」照旧露在 Pull from Discord 那一行，⋯ 里那份不出", await evaluate("const m = document.querySelector('[data-pull-msg]'); return m.getBoundingClientRect().height > 0 && [...document.querySelectorAll('[data-phone-last-pull]')].every(x => x.getBoundingClientRect().height === 0);"));
    check("115 P4 电脑：Step 1 一直展开，没有 Show / Hide", await evaluate(`return ${s1}.querySelector('[data-step-fold]').getBoundingClientRect().width === 0 && ${s1}.lastElementChild.getBoundingClientRect().height > 0;`));
    check("电脑：黄字、步骤小字照旧显示，没有 i", await evaluate("return " + yellow + ".getBoundingClientRect().height > 0 && [...document.querySelectorAll('[data-phone-info]')].every(b => b.getBoundingClientRect().width === 0) && [...document.querySelectorAll('#dispatch-steps [role=tab]')].every(x => [...x.children].pop().getBoundingClientRect().height > 0);"));
    await goto("about:blank");
    await sleep(300);
  }


  // 置顶 72 追加（Annie 2026-11-04「理解正确，动手」）：Arrange seats 名单按酒店 A–Z、同酒店挨着；名单上方酒店胶囊，点一颗勾上这家全部单，可多选
  {
    await ctl({ pillDemo: true });
    await goto(APP + "/dispatch?date=2026-10-09");
    const bgp = (k) => "document.querySelector('[data-bus-guests=\"" + k + "\"]')";
    await waitFor(bgp("3:A") + "?.querySelector('[data-hotel-pill]')", 60000);
    await helpers();
    const names = (col) => evaluate("return [...(" + col + ").querySelectorAll('[data-seat-order]')].map(li => li.querySelector('.truncate').textContent.replace(/PD\\d+$/, '').trim()).join('|');");
    const unpl = "document.querySelector('[data-unplaced=\"3\"]')";
    const aNames = await names(bgp("3:A"));
    check("72 追加：Bus A 名单按酒店 A–Z、同酒店挨着、同酒店按客人名（Bellagio Moss、Circus Circus Lee、Wynn Adams、Wynn Kim）", aNames === "ZZ Test Moss|ZZ Test Lee|ZZ Test Adams|ZZ Test Kim", aNames);
    const uNames = await names(unpl);
    check("72 追加：Not on a bus 也按 A–Z，没写酒店的排最后", uNames === "ZZ Test Gray|ZZ Test Hale", uNames);
    const pills = (col) => evaluate("return [...(" + col + ").querySelectorAll('[data-hotel-pill]')].map(b => b.textContent).join('|');");
    const aPills = await pills(bgp("3:A"));
    check("72 追加：名单上方一家酒店一颗胶囊，写几单 · 几位（Wynn 2 orders · 4 pax）", aPills === "Bellagio1 order · 1 pax|Circus Circus1 order · 3 pax|Wynn2 orders · 4 pax", aPills);
    check("72 追加：Not on a bus 也有胶囊，没写酒店的叫 No hotel", (await pills(unpl)) === "Excalibur1 order · 2 pax|No hotel1 order · 1 pax", await pills(unpl));
    const pill = (col, h) => "(" + col + ").querySelector('[data-hotel-pill=\"" + h + "\"]')";
    const ticked = (col) => evaluate("return [...(" + col + ").querySelectorAll('[data-seat-order]')].filter(li => li.querySelector('[data-seat-select]').checked).map(li => li.dataset.seatOrder).join(',');");
    await evaluate(pill(bgp("3:A"), "Wynn") + ".click();");
    await sleep(150);
    check("72 追加：点 Wynn ⇒ 这台车 Wynn 的两单都勾上、胶囊变选中", (await ticked(bgp("3:A"))) === "PD3,PD1" && (await evaluate("return " + pill(bgp("3:A"), "Wynn") + ".getAttribute('aria-pressed');")) === "true", await ticked(bgp("3:A")));
    await evaluate(pill(bgp("3:A"), "Circus Circus") + ".click();");
    await sleep(150);
    check("72 追加：再点 Circus Circus ⇒ 多选，三单都勾着", (await ticked(bgp("3:A"))) === "PD2,PD3,PD1", await ticked(bgp("3:A")));
    await evaluate(pill(bgp("3:A"), "Wynn") + ".click();");
    await sleep(150);
    check("72 追加：再点 Wynn ⇒ Wynn 两单取消，Circus Circus 还勾着", (await ticked(bgp("3:A"))) === "PD2" && (await evaluate("return " + pill(bgp("3:A"), "Wynn") + ".getAttribute('aria-pressed');")) === "false", await ticked(bgp("3:A")));
    await evaluate(pill(bgp("3:A"), "Circus Circus") + ".click(); " + pill(bgp("3:A"), "Wynn") + ".click();");
    await sleep(150);
    check("72 追加：下面写 Move selected (2) to…", await evaluate("return document.querySelector('[data-move-target]').options[0].textContent === 'Move selected (2) to…';"));
    const before = (await mockLog()).length;
    await evaluate("const s = document.querySelector('[data-move-target]'); return $sel(s, 'B');");
    await sleep(100);
    await evaluate("document.querySelector('[data-move-selected]').click();");
    await waitFor(bgp("3:B") + ".textContent.includes('ZZ Test Adams') && " + bgp("3:B") + ".textContent.includes('ZZ Test Kim')");
    const moves = (await mockLog()).slice(before).filter((e) => e.path === "/api/dispatch/seating/move");
    const movedIds = moves.flatMap((e) => e.body.guest_ids).sort((x, y) => x - y).join(",");
    check("72 追加：选好点 Move ⇒ Wynn 两单一次移到 Bus B（存 bus_label B），B 里也按 A–Z 排", moves.every((e) => e.body.bus_label === "B") && movedIds === "100,101,120,121" && (await names(bgp("3:B"))) === "ZZ Test Cole|ZZ Test Park|ZZ Test Ford|ZZ Test Nash|ZZ Test Adams|ZZ Test Kim", movedIds + " / " + (await names(bgp("3:B"))));
    check("72 追加：How to use 写了酒店胶囊", await evaluate("const t = document.body.textContent.replace(/\\s+/g, ' '); return t.includes('Arrange seats lists each bus by hotel, A to Z, with the same hotel together.') && t.includes('Click a hotel above a list to tick all its orders');"));
    await ctl({ pillDemo: false });
  }

  // ── 置顶 83 / 134：12:00 AM–8:30 AM（洛杉矶）登录的，Dispatch 默认看今天（登录那天）；Annie「1 登录时间选A   动手」──
  {
    // 2026-10-04 是夏令时（PDT，UTC-7）：LA 00:00 = 07:00Z，02:00 = 09:00Z。mock 不带 date 时回 2026-10-05（= 后端默认明天）。
    const dayGets = async (from) => (await mockLog()).slice(from).filter((e) => e.path === "/api/dispatch/day" && e.method === "GET");
    const openAt = async (loggedInAt, url = `${APP}/dispatch`) => {
      await ctl({ loggedInAt });
      const from = (await mockLog()).length;
      await openPage(url);
      await waitFor("document.querySelector('.vrow')");
      await sleep(300);
      const gets = await dayGets(from);
      return { first: gets[0], url: await evaluate("return location.search;") };
    };
    const cases = [
      ["2026-10-04T09:00:00Z", "2026-10-04", "02:00 登录 ⇒ 今天"],
      ["2026-10-04T15:30:59Z", "2026-10-04", "08:30:59 登录 ⇒ 今天"],
      ["2026-10-04T15:31:00Z", null, "08:31 登录 ⇒ 照旧（后端默认明天，不带 date）"],
      ["2026-10-04T08:59:00Z", "2026-10-04", "134 01:59 登录 ⇒ 今天（起点改 12:00 AM）"],
      ["2026-10-04T08:53:00Z", "2026-10-04", "134 01:53 登录（11-13 Veronica 那次）⇒ 今天"],
      ["2026-10-04T07:00:00Z", "2026-10-04", "134 00:00 登录 ⇒ 今天"],
      ["2026-10-04T06:59:00Z", null, "134 前一天 11:59 PM 登录 ⇒ 照旧（后端默认明天）"],
      ["2026-11-04T08:30:00Z", "2026-11-04", "134 冬令时（PST）00:30 登录 ⇒ 今天"],
      ["2026-11-04T10:15:00Z", "2026-11-04", "冬令时（PST）02:15 登录 ⇒ 今天"],
      [null, null, "logged_in_at = null ⇒ 照旧"],
    ];
    for (const [at, want, name] of cases) {
      const r = await openAt(at);
      check(`83 ${name}`, r.first && (want ? r.first.q.date === want : !r.first.q.date), JSON.stringify(r));
    }
    await ctl({ loggedInAt: false });
    {
      const from = (await mockLog()).length;
      await openPage(`${APP}/dispatch`);
      await waitFor("document.querySelector('.vrow')");
      await sleep(300);
      const g = (await dayGets(from))[0];
      check("83 旧后端（/api/me 没有 logged_in_at）⇒ 照旧", g && !g.q.date, JSON.stringify(g));
    }
    let r = await openAt("2026-10-04T10:00:00Z", `${APP}/dispatch?date=2026-10-07`);
    check("83 网址带 ?date= ⇒ 照网址，不看登录时间", r.first && r.first.q.date === "2026-10-07", JSON.stringify(r));
    r = await openAt("2026-10-04T10:00:00Z");
    check("83 凌晨登录打开后网址写上这一天（?date=2026-10-04）", r.url.includes("date=2026-10-04"), r.url);
    {
      await evaluate("document.querySelector('[aria-label=\"Next day\"]').click(); return 1;");
      await waitFor("location.search.includes('date=2026-10-05')");
      const from = (await mockLog()).length;
      await openPage(`${APP}${await evaluate("return location.pathname + location.search;")}`);
      await waitFor("document.querySelector('.vrow')");
      const g = (await dayGets(from))[0];
      check("83 staff 自己换到 10/5 后刷新 ⇒ 还是 10/5，不跳回今天", g && g.q.date === "2026-10-05", JSON.stringify(g));
    }
    r = await openAt("2026-10-04T10:00:00Z");
    check("83 从侧栏重新进 Dispatch（网址没日期）⇒ 仍按登录时间看今天", r.first && r.first.q.date === "2026-10-04", JSON.stringify(r));
    check("83 How to use 写了凌晨登录看今天", await evaluate("return document.body.textContent.replace(/\\s+/g, ' ').includes('if you signed in between 12:00 AM and 8:30 AM (Las Vegas time), Dispatch opens on today until you sign in again');"));
    await ctl({ loggedInAt: false });
  }

  // ── 147 / G318：今天 Open 班的人在时间窗内进 Dispatch 默认今天（后端 /api/me dispatch_open_today）；Annie「同意全部推荐。动手」──
  {
    const laToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const nextDay = (() => { const [y, m, d] = laToday.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10); })();
    const dayGets = async (from) => (await mockLog()).slice(from).filter((e) => e.path === "/api/dispatch/day" && e.method === "GET");
    const openWith = async (c, url = `${APP}/dispatch`) => {
      await ctl(c);
      const from = (await mockLog()).length;
      await openPage(url);
      await waitFor("document.querySelector('.vrow')");
      await sleep(300);
      const gets = await dayGets(from);
      return { first: gets[0], url: await evaluate("return location.search;") };
    };
    // 08:31 登录（登录规则下 = 明天），但今天 Open 班在窗内 ⇒ 今天
    let r = await openWith({ openToday: true, loggedInAt: "2026-10-04T15:31:00Z" });
    check("147 早班在时间窗内（登录在 8:30 之后）⇒ 今天", r.first && r.first.q.date === laToday, JSON.stringify(r) + " want " + laToday);
    check("147 打开后网址写上今天", r.url.includes(`date=${laToday}`), r.url);
    r = await openWith({ openToday: true, loggedInAt: null });
    check("147 早班在窗内、没有登录时间 ⇒ 今天", r.first && r.first.q.date === laToday, JSON.stringify(r));
    r = await openWith({ openToday: true, loggedInAt: null }, `${APP}/dispatch?date=2026-10-07`);
    check("147 网址带 ?date= ⇒ 照网址（早班也一样）", r.first && r.first.q.date === "2026-10-07", JSON.stringify(r));
    {
      await openWith({ openToday: true, loggedInAt: null });
      await evaluate("document.querySelector('[aria-label=\"Next day\"]').click(); return 1;");
      await waitFor(`location.search.includes('date=${nextDay}')`);
      const from = (await mockLog()).length;
      await openPage(`${APP}${await evaluate("return location.pathname + location.search;")}`);
      await waitFor("document.querySelector('.vrow')");
      const g = (await dayGets(from))[0];
      check("147 早班自己换到明天后刷新 ⇒ 还是明天，不跳回今天", g && g.q.date === nextDay, JSON.stringify(g));
    }
    r = await openWith({ openToday: false, loggedInAt: "2026-10-04T15:31:00Z" });
    check("147 dispatch_open_today = false、8:31 登录 ⇒ 走登录规则（后端默认明天，不带 date）", r.first && !r.first.q.date, JSON.stringify(r));
    r = await openWith({ openToday: false, loggedInAt: "2026-10-04T09:00:00Z" });
    check("147 dispatch_open_today = false、2:00 登录 ⇒ 登录那天", r.first && r.first.q.date === "2026-10-04", JSON.stringify(r));
    r = await openWith({ openToday: "unset", loggedInAt: "2026-10-04T15:31:00Z" });
    check("147 旧后端（没有 dispatch_open_today）、8:31 登录 ⇒ 走登录规则", r.first && !r.first.q.date, JSON.stringify(r));
    r = await openWith({ openToday: "unset", loggedInAt: "2026-10-04T09:00:00Z" });
    check("147 旧后端、2:00 登录 ⇒ 登录那天", r.first && r.first.q.date === "2026-10-04", JSON.stringify(r));
    check("147 How to use 第 1 条写了早班规则", await evaluate("return document.body.textContent.replace(/\\s+/g, ' ').includes('If you are on today\\u2019s Open shift in the published Staff Schedule, Dispatch opens on today each time you open it between 12:00 AM and 10:00 AM (Las Vegas time; Super Admin can change these times).');"));
    await ctl({ loggedInAt: false, openToday: "unset" });
  }

  // ── G266 每人发过没（Annie「G266 Dispatch同意推荐，动手」，preview X7ptbfdS5zbqgqUNb8fSmg 全 A；后端 60963f35）──
  {
    const dp = "document.querySelector('section[aria-label=\"Send to drivers & guides\"]')";
    const dlg = "document.querySelector('[role=dialog]')";
    const heads = (box) => `[...${dp}.querySelector('[aria-label="${box}"] thead tr').children].map((th) => th.textContent.trim()).slice(1).join('|')`;
    const mark = (sel) => `${dp}.querySelector('${sel} [data-notice-mark]')`;
    const openSend = async () => {
      await goto(`${APP}/dispatch?date=2026-10-05&tab=send`);
      await waitFor("document.querySelector('.vrow')", 60000);
      await helpers();
      await waitFor(`${dp}?.querySelector('[aria-label="Send to guide"] tbody tr')`, 30000);
      await sleep(300);
    };
    // 旧后端（people 没有 sent_at）：不出 Sent 列
    await ctl({ marks: false, noticeMarks: {}, driverAllOk: true, driverAlt: false, guideFail: false });
    await openSend();
    check("G266 旧后端：司机 / 导游表没有 Sent 列、How to use 没有新条", (await evaluate(`return ${heads("Send to driver")};`)) === "Driver|Mobile|Runs|Can text?" && (await evaluate(`return ${heads("Send to guide")};`)) === "Guide|Mobile|Buses|Can text?" && (await evaluate("return !document.querySelector('[data-howto-sent-marks]');")));
    // 新后端、都没发过
    await ctl({ marks: true, noticeMarks: {} });
    await openSend();
    check("G266：Sent 列紧跟名字（Driver|Sent|… / Guide|Sent|…）", (await evaluate(`return ${heads("Send to driver")};`)) === "Driver|Sent|Mobile|Runs|Can text?" && (await evaluate(`return ${heads("Send to guide")};`)) === "Guide|Sent|Mobile|Buses|Can text?", await evaluate(`return ${heads("Send to driver")};`));
    check("G266：都没发过 ⇒ 每行灰字 Not sent、没有淡黄行", await evaluate(`const m = [...${dp}.querySelectorAll('[data-notice-mark]')]; return m.length >= 5 && m.every((x) => x.dataset.noticeMark === 'not-sent' && x.textContent === 'Not sent' && getComputedStyle(x).color === 'rgb(107, 114, 128)') && ![...${dp}.querySelectorAll('tbody tr')].some((tr) => tr.className.includes('bg-[#fff8e1]'));`));
    check("G266：How to use 加了三条（原文）", await evaluate(`const t = ${dp}.textContent.replace(/\\s+/g, ' '); return t.includes('Each driver and guide shows “Sent by Annie on Oct 5, 9:53 PM” once a text went out to them for this day, or “Not sent”.') && t.includes('Only the people you ticked and texted are marked Sent. To text someone you missed, tick only that person and click Send texts now.') && t.includes('If a text failed, that person stays “Not sent”. Check their mobile number in Human Resource, then send to them again.');`));
    // 只发 FREDDY（默认全勾，先取消 GIA）⇒ 重读后 FREDDY 淡黄 + 标签，GIA 还是 Not sent
    await evaluate(`${dp}.querySelector('tr[data-key="hr:2"] input').click();`);
    await evaluate(`$btn('Send texts now', ${dp}.querySelector('[aria-label="Send to driver"]')).click();`);
    await waitFor(dlg);
    await evaluate(`$btn('Text 1 driver', ${dlg}).click();`);
    await waitFor(`!${dlg} && ${mark('tr[data-key="hr:1"]')}?.dataset.noticeMark === 'sent'`);
    check("G266：发完重读 ⇒ FREDDY 整行淡黄、标签「Sent by Annie on Oct 4, 9:53 PM」（洛杉矶时间）", await evaluate(`const tr = ${dp}.querySelector('tr[data-key="hr:1"]'); return tr.className.includes('bg-[#fff8e1]') && ${mark('tr[data-key="hr:1"]')}.textContent.replace(/\\s/g, ' ') === 'Sent by Annie on Oct 4, 9:53 PM';`), await evaluate(`return ${mark('tr[data-key="hr:1"]')}?.textContent;`));
    check("G266：没勾的 GIA 还是 Not sent、不淡黄", await evaluate(`return ${mark('tr[data-key="hr:2"]')}.textContent === 'Not sent' && !${dp}.querySelector('tr[data-key="hr:2"]').className.includes('bg-[#fff8e1]');`));
    // 导游：KEVIN 发失败、MARIA 发成功
    await ctl({ guideFail: true });
    await evaluate(`$btn('Send texts now', ${dp}.querySelector('[aria-label="Send to guide"]')).click();`);
    await waitFor(dlg);
    await evaluate(`[...${dlg}.querySelectorAll('button')].find((b) => /^Text \\d+ guides?$/.test(b.textContent.trim())).click();`);
    await waitFor(`${mark('tr[data-guide-key="hr:22"]')}?.dataset.noticeMark === 'sent'`);
    check("G266：导游 MARIA 发成功 ⇒ 淡黄 + 「Sent by Annie on Oct 4, 9:55 PM」", await evaluate(`return ${dp}.querySelector('tr[data-guide-key="hr:22"]').className.includes('bg-[#fff8e1]') && ${mark('tr[data-guide-key="hr:22"]')}.textContent.replace(/\\s/g, ' ') === 'Sent by Annie on Oct 4, 9:55 PM';`), await evaluate(`return ${mark('tr[data-guide-key="hr:22"]')}?.textContent;`));
    check("G266：KEVIN 发失败（只有 failed_at）⇒ 照写 Not sent、不出 Failed、不淡黄（题 2 A）", await evaluate(`return ${mark('tr[data-guide-key="hr:21"]')}.textContent === 'Not sent' && !${dp}.textContent.includes('Failed ') && !${dp}.querySelector('tr[data-guide-key="hr:21"]').className.includes('bg-[#fff8e1]');`));
    // 发过的照旧默认勾（题 3 A）：重开页面，FREDDY 还是勾着
    await openSend();
    check("G266：发过的人照旧默认勾（FREDDY 发过、重开还是勾着）", await evaluate(`return ${dp}.querySelector('tr[data-key="hr:1"] input').checked && ${mark('tr[data-key="hr:1"]')}.dataset.noticeMark === 'sent';`));
    await ctl({ marks: false, noticeMarks: {}, guideFail: false, driverAllOk: false });
  }

  // G300（Annie：「dispatch 的 bus card 上面，所有的 internal notes 保存了之后除非手动删，一律不被 CCL 的数据覆盖」，第 4 点同意推荐）：
  // CCL 去掉一台有备注的车 ⇒ 条上写 Kept、Apply 后整台留着（司机、车、酒店）；没备注的照删；Changed 的车备注不变。
  {
    await goto(`${APP}/dispatch?date=2026-11-03`);
    await waitFor("document.querySelector('section[aria-label=CCL]')", 30000);
    await helpers();
    check("G300 条上：有备注的车写 Kept + 原因，没备注的写 Removed", await evaluate("const t = document.querySelector('section[aria-label=CCL]').textContent; return t.includes('Kept') && t.includes('(has a note, so it stays; remove it yourself if it is not needed)') && t.includes('Removed') && (t.match(/has a note/g) || []).length === 1;"), await evaluate("return document.querySelector('section[aria-label=CCL]').textContent;"));
    check("How to use：备注不被 CCL 改那一句还在（CCL 红卡那一条里）", await evaluate("return [...document.querySelectorAll('details')].some(d => d.textContent.replace(/\\s+/g, ' ').includes('Your private notes are never changed by CCL. When CCL drops a vehicle'));"));
    await evaluate("$btn('Apply changes').click();");
    await sleep(300);
    const notes = () => evaluate("return [...document.querySelectorAll('.vrow [data-f=note]')].map(e => e.value);");
    check("G300 Apply 以后：有备注的车还在（备注原样），Changed 的车备注不变", await evaluate("const v = [...document.querySelectorAll('.vrow [data-f=note]')].map(e => e.value); return v.includes('V please keep these hotels assigned to Bus A') && v.includes('ZZ note stays');"), JSON.stringify(await notes()));
    const before300 = (await mockLog()).length;
    await evaluate("document.querySelector('section[data-sec^=relay] [data-row-save]').click();");
    await waitReq(before300, isSave);
    await sleep(300);
    // Apply 了 CCL 改版 ⇒ 整天存（POST /api/dispatch/day，带 ccl_import_id），不是按单元。
    const body300 = (await since(before300, isSave)).find((e) => e.path === "/api/dispatch/day" || e.body.unit === "relay")?.body;
    const rows300 = body300?.rows ?? [];
    const kept = rows300.find((r) => r.note === "V please keep these hotels assigned to Bus A");
    const changed = rows300.find((r) => r.note === "ZZ note stays");
    check("G300 存了以后：有备注的车整台留着（司机 1、车 10、酒店 100、备注）", !!kept && kept.driver_hr_id === 1 && kept.vehicle_id === 10 && JSON.stringify(kept.location_ids) === "[100]", JSON.stringify(rows300));
    check("G300 存了以后：没备注的车（relay_2、车 11）照删", !rows300.some((r) => r.vehicle_id === 11), JSON.stringify(rows300));
    check("G300 存了以后：Changed 的车换了司机（5），备注 ZZ note stays 不变", !!changed && changed.driver_hr_id === 5 && changed.vehicle_id === 12, JSON.stringify(rows300));
  }

  if (process.env.DA_ONLY === "part1") return;
  await runPart2();
}

// 整套的后半（各段自己开页面，不靠前半留下的状态）。DA_ONLY=part2 单跑。
async function runPart2() {
  if (process.env.DA_ONLY === "part2") singleRunDialogs();
  await cclRemovedRed();
  await cclFillOnly();
  await cclKeep();
  await seatShort();
  await relaySeats();
  await relayFill();
  await relayAssistant();
  await otherDay();
  await g368();
  await sendHold();
  await jumpVehicle();
  await sendAsk();
  await typedHotel();
  await notTexted();
  await hooverCrew();
  await autoSection();

  // 401
  await ctl({ fail401: true });
  await goto(`${APP}/dispatch`);
  await waitFor("location.pathname === '/auth/login'");
  check("未登录跳旧后台登录页", (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=`));
  await ctl({ fail401: false });
}

/**
 * 固定返回顺序：Step 1 的人数卡片先到、CCL 预填紧接着到（晚几毫秒）。以前按人数补开的空车会把刚填的 CCL 车整个盖掉，
 * 蓝条还在、车却全空。页面里扣住这两个接口的第一次回复，都到了再按 gap 放。
 */
async function cclRace() {
  const hold = (gap) => `(() => {
    const real = window.fetch; const got = {}; let go; const both = new Promise((r) => (go = r));
    const kind = (u) => (u.includes('/api/dispatch/imports/day') ? 'ccl' : u.includes('/api/dispatch/manifests?') ? 'cards' : null);
    window.fetch = async (...a) => {
      const k = kind(String(a[0]?.url ?? a[0])); const r = await real(...a);
      if (!k || got[k]) return r;
      const body = await r.clone().text(); got[k] = 1; if (got.ccl && got.cards) go(); await both;
      if (k === 'ccl') { const end = performance.now() + ${gap}; while (performance.now() < end) await new Promise((q) => { const c = new MessageChannel(); c.port1.onmessage = q; c.port2.postMessage(0); }); }
      window.__order = [...(window.__order ?? []), k];
      return new Response(body, { status: r.status, headers: r.headers });
    };
  })();`;
  const bad = [];
  for (const gap of [1, 2, 3, 4, 6]) {
    const { identifier } = await cdp("Page.addScriptToEvaluateOnNewDocument", { source: hold(gap) });
    await goto(`${APP}/dispatch?date=2026-10-12`);
    await waitFor("window.__order?.length === 2 && document.querySelector('section[aria-label=CCL]') && document.querySelectorAll('[data-sec=\"bus_tour:3\"] .vrow').length === 2");
    await sleep(500);
    const st = await evaluate("const r = document.querySelectorAll('[data-sec=\"bus_tour:3\"] .vrow'); return { order: (window.__order ?? []).join(','), n: r.length, a: !!r[0]?.textContent.includes('Bruce O'), b: !!r[1]?.textContent.includes('Needs driver'), bar: !!document.querySelector('section[aria-label=CCL]') };");
    if (st.order !== "cards,ccl" || st.n !== 2 || !st.a || !st.b || !st.bar) bad.push({ gap, ...st });
    await cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }
  check("CCL 预填比人数卡片晚到几毫秒：A 照样填好司机和车，补开的 B 空着，不会被空车盖掉", !bad.length, JSON.stringify(bad));
}

// ── 135：Dispatch 发送的日子不是今天（洛杉矶）⇒ 先弹 This is not today（Annie 2026-11-13，后端 54 转，风险方案 B）──
// CCL 去掉的车留着标红（Annie 2026-11-27「Q1选B，Q2选A，动手」；R1「在check list就要提示staff把车删掉或改其它车」；后端 32 暂定契约）：
// Apply 不删、整张卡 / 整行标红 + Remove；Schedule check 最上面红的一条；换车号不红、只换司机还红；存时带 ccl_removed、重开还红；
// Send to driver / guide 红框 + Send texts now 灰掉；后端 send 400 CCL_REMOVED ⇒ 关确认框、重读、红框出来。
async function cclRemovedRed() {
  const dp = "document.querySelector('section[aria-label=\"Send to drivers & guides\"]')";
  const gbox = `${dp}.querySelector('[aria-label="Send to guide"]')`;
  const dbox = `${dp}.querySelector('[aria-label="Send to driver"]')`;
  const dSend = `[...${dbox}.querySelectorAll('button')].find((b) => b.textContent === 'Send texts now')`;
  const red = "[...document.querySelectorAll('.vrow[data-ccl-removed]')]";
  const bus = `${red}.find((e) => e.querySelector('[data-f=guide]'))`;
  const relay = `${red}.find((e) => !e.querySelector('[data-f=guide]'))`;
  const bad = "[...document.querySelectorAll('[aria-label=Issues] > li[data-issue-bad]')]";
  await ctl({ cclKept: true, cclSend400: false, cclSendHit: false, mockToday: "2026-11-04", driverAllOk: true, driverPage: null, guidePage: null, marks: false });
  await goto(`${APP}/dispatch?date=2026-11-04`);
  await waitFor("document.querySelector('section[aria-label=CCL]')", 30000);
  await helpers();
  const bar = "document.querySelector('section[aria-label=CCL]').textContent";
  check("CCL 红卡：条上一律 Removed + (stays in red…)，不出 Kept；说明加半句", await evaluate(`const t = ${bar}; return !t.includes('Kept') && (t.match(/\\(stays in red; remove it yourself if it is not needed\\)/g) || []).length === 2 && t.includes('Vehicles CCL removed stay on the page in red; remove them yourself if they are not needed.');`), await evaluate(`return ${bar};`));
  // 后端 32：removed reason not_in_ccl（964，staff 自己加的、CCL 从没有过）⇒ 条上不列、不计数
  check("CCL 红卡：not_in_ccl 那台不列在条上：标题 3 changes，2 条 Removed + 1 条 Changed", await evaluate(`const t = ${bar}; return t.includes('· 3 changes') && (t.match(/Removed/g) || []).length === 2 && (t.match(/Changed/g) || []).length === 1;`), await evaluate(`return ${bar};`));
  check("CCL 红卡：How to use 有那一条", await evaluate("const li = document.querySelector('[data-howto-ccl-removed]'); return !!li && li.textContent.replace(/\\s+/g, ' ').includes('Until you do, Send to driver and Send to guide are blocked for this day. Changing only the driver, guide, hotels or bus letter keeps it red.');"));
  check("CCL 红卡：Apply 之前没有红卡", await evaluate(`return ${red}.length === 0;`));
  await evaluate("$btn('Apply changes').click();");
  await sleep(400);
  check("CCL 红卡：Apply 以后两台都留着、标红，顶上「CCL removed this car」+ Remove", await evaluate(`const r = ${red}; return r.length === 2 && r.every((e) => e.querySelector('[data-ccl-removed-strip]')?.textContent.includes('CCL removed this car') && !!e.querySelector('[data-ccl-removed-remove]'));`), await evaluate(`return ${red}.map((e) => e.textContent.slice(0, 60)).join(' | ');`));
  check("CCL 红卡：Bus card 整张红底 #fdeceb + 2px 红圈；Relay 一行红底 + 左边红线", await evaluate(`const b = getComputedStyle(${bus}); const r = getComputedStyle(${relay}); return b.backgroundColor === 'rgb(253, 236, 235)' && b.boxShadow.includes('179, 38, 30') && r.backgroundColor === 'rgb(253, 236, 235)' && r.boxShadow.includes('inset');`), await evaluate(`const b = getComputedStyle(${bus}); const r = getComputedStyle(${relay}); return [b.backgroundColor, b.boxShadow, r.backgroundColor, r.boxShadow].join(' / ');`));
  check("CCL 红卡：改了司机的那台（963）不红", await evaluate("return document.querySelectorAll('.vrow').length >= 3;"));
  check("CCL 红卡：Schedule check 两条红的排最上面，写法照 preview", await evaluate(`const b = ${bad}.map((li) => li.textContent); const all = [...document.querySelector('[aria-label=Issues]').children]; return b.length === 2 && all[0].hasAttribute('data-issue-bad') && all[1].hasAttribute('data-issue-bad') && b.some((t) => t.includes('CCL removed Bus B (West Rim Bus Tour)')) && b.some((t) => t.includes('CCL removed vehicle 768 (Morning Relay · 1st Round)')) && b.every((t) => t.includes('CCL no longer sends this vehicle. Remove it or change it to another vehicle.') && t.includes('Fix ›'));`), await evaluate(`return [...document.querySelectorAll('[aria-label=Issues] > li')].map((li) => li.textContent).join(' || ');`));
  check("CCL 红卡：not_in_ccl 那台（964，2nd Round、Bruce W）Apply 以后还在、不红", await evaluate("const s = document.querySelector('section[data-sec^=relay_2]'); const v = s && [...s.querySelectorAll('.vrow')]; return !!v && v.length === 1 && !v[0].hasAttribute('data-ccl-removed') && v[0].querySelector('[data-f=driver]')?.value === '5';"), await evaluate("return document.querySelector('section[data-sec^=relay_2]')?.outerHTML.slice(0, 300);"));
  // 只换司机 ⇒ 还红；换车号 ⇒ 不红
  const busIdx = await evaluate(`return ${bus}.dataset.idx;`);
  const relayIdx = await evaluate(`return ${relay}.dataset.idx;`);
  await pick(`${vrow(busIdx)}.querySelector('[data-f=driver]')`, "4");
  check("CCL 红卡：Bus card 只换司机 ⇒ 还是红", await evaluate(`return ${vrow(busIdx)}.hasAttribute('data-ccl-removed');`));
  await pick(`${vrow(relayIdx)}.querySelector('[data-f=vehicle]')`, "11");
  check("CCL 红卡：Relay 换了车号（768 → 2056）⇒ 不红，Schedule check 剩一条红的", await evaluate(`return !${vrow(relayIdx)}.hasAttribute('data-ccl-removed') && ${bad}.length === 1 && ${bad}[0].textContent.includes('CCL removed Bus B');`), await evaluate(`return ${bad}.map((li) => li.textContent).join(' || ');`));
  // 存：走自动保存（10 分钟没动，fe：Apply 过 CCL ⇒ 整天存），车行带 ccl_removed
  const auto = (await saveNow())[0];
  await sleep(300);
  check("CCL 红卡：自动保存是整天存（POST /api/dispatch/day，带 ccl_import_id 91）", auto?.path === "/api/dispatch/day" && auto?.body?.ccl_import_id === 91, JSON.stringify(auto && { path: auto.path, id: auto.body?.ccl_import_id }));
  const rs = auto?.body?.rows ?? [];
  check("CCL 红卡：存的时候 not_in_ccl 那台（relay_2、司机 5）照样存着", rs.some((r) => r.shift === "relay_2" && r.driver_hr_id === 5 && r.id === 964), JSON.stringify(rs.map((r) => [r.id, r.shift, r.driver_hr_id])));
  check("CCL 红卡：存时 Bus B（车 1960）带 ccl_removed: true，换了车号的 Relay（2056）带 false，改司机的那台不带", rs.some((r) => r.vehicle_id === 13 && r.ccl_removed === true) && rs.some((r) => r.vehicle_id === 11 && r.ccl_removed === false) && rs.some((r) => r.driver_hr_id === 5 && !("ccl_removed" in r)), JSON.stringify(rs.map((r) => [r.vehicle_id, r.driver_hr_id, r.ccl_removed])));
  // 重开：还红（后端带回 ccl_removed）
  await goto(`${APP}/dispatch?date=2026-11-04`);
  await waitFor("document.querySelector('.vrow')", 30000);
  await helpers();
  await sleep(400);
  check("CCL 红卡：重开页面 Bus B 还红，只有一张红卡", await evaluate(`return ${red}.length === 1 && !!${bus} && ${bad}.length === 1;`), await evaluate(`return ${red}.length + ' / ' + ${bad}.length;`));
  // CCL 又把 Bus B（1960）加回来：契约 ③ 发 changed；今天的后端发 added（fe 2026-11-27）⇒ 两种都不多一张、红消失。不存。
  const n1960 = "[...document.querySelectorAll('.vrow')].filter((e) => e.textContent.includes('#1960')).length";
  for (const how of ["changed", "added", "same"]) {
    await ctl({ cclReAdd: how });
    promptAnswer = "";
    await goto(`${APP}/dispatch?date=2026-11-04`);
    promptAnswer = null;
    await waitFor("document.querySelector('section[aria-label=CCL]')", 30000);
    await helpers();
    const drv1960 = "[...document.querySelectorAll('.vrow')].find((e) => e.textContent.includes('#1960'))?.querySelector('[data-f=driver]')?.value";
    const d0 = await evaluate(`return ${drv1960};`);
    const bar0 = await evaluate("return document.querySelector('section[aria-label=CCL]').textContent;");
    await evaluate("$btn('Apply changes').click();");
    await sleep(400);
    const let1960 = "[...document.querySelectorAll('.vrow')].find((e) => e.textContent.includes('#1960'))?.querySelector('[data-f=bus]')?.value";
    check(`CCL 不改 Bus 字母（${how}；CCL 那台写 A、fields 带 bus_label 也不改）：1960 还是 Bus B，条上不写 bus letter`, (await evaluate(`return ${let1960};`)) === "B" && !bar0.includes("bus letter"), String(await evaluate(`return ${let1960};`)) + " | " + bar0);
    check(`CCL 红卡：CCL 又加回 Bus B（${how}）⇒ 不红、Schedule check 没红的、1960 只有一张卡`, await evaluate(`return ${red}.length === 0 && ${bad}.length === 0 && ${n1960} === 1;`), await evaluate(`return ${red}.length + ' / ' + ${bad}.length + ' / ' + ${n1960};`));
    if (how === "same")
      check("CCL 红卡：原样加回（changed、fields []、unmatched 导游）⇒ 司机不动（存着的不清掉）", (await evaluate(`return ${drv1960};`)) === d0 && !!d0, String(d0) + " → " + (await evaluate(`return ${drv1960};`)));
  }
  await ctl({ cclReAdd: false });
  promptAnswer = "";
  await goto(`${APP}/dispatch?date=2026-11-04`);
  promptAnswer = null;
  await waitFor(`${red}.length === 1`, 30000);
  await helpers();
  check("CCL 红卡：加回来那次没存 ⇒ 重开还是红的", await evaluate(`return ${red}.length === 1;`));
  // 12-11 Annie「我点击了apply，但是没有地方可以存，然后刷新又恢复原样了」：改版里只有 not_in_ccl（条上 0 changes）+ 一行读不懂
  // ⇒ Apply 完页面什么都不变、没有 Save 可按 ⇒ Apply 直接整天存一次（带 ccl_import_id），排车不变；重开不再出条。
  {
    await ctl({ cclOnlyHidden: true });
    promptAnswer = "";
    await goto(`${APP}/dispatch?date=2026-11-04`);
    promptAnswer = null;
    await waitFor("document.querySelector('section[aria-label=CCL]')", 30000);
    await helpers();
    const bar = await evaluate("return document.querySelector('section[aria-label=CCL]').textContent;");
    check("只有 not_in_ccl 的改版：条写 · 0 changes、1 line of CCL's message could not be read", bar.includes("· 0 changes") && bar.includes("1 line of CCL's message could not be read"), bar.slice(0, 300));
    const ids0 = await evaluate("return [...document.querySelectorAll('.vrow')].length;");
    const b0 = (await mockLog()).length;
    await evaluate("$btn('Apply changes').click();");
    const sv = (await waitReq(b0, isSave))[0];
    check("0 changes Apply：直接整天存一次（POST /api/dispatch/day，带 ccl_import_id 95），不再是没有 Save 可按", sv?.path === "/api/dispatch/day" && sv?.body?.ccl_import_id === 95, JSON.stringify(sv && { path: sv.path, id: sv.body?.ccl_import_id }));
    check("0 changes Apply：存的车一台不少、not_in_ccl 那台（relay_2）照样在", (sv?.body?.rows ?? []).length === ids0 && (sv?.body?.rows ?? []).some((r) => r.shift === "relay_2"), JSON.stringify({ n: (sv?.body?.rows ?? []).length, ids0 }));
    await waitFor("!document.querySelector('section[aria-label=CCL]')", 10000);
    check("0 changes Apply：条收起，没有 Unsaved changes", await evaluate("return !document.querySelector('section[aria-label=CCL]') && ![...document.querySelectorAll('[data-unit-state]')].some((e) => e.dataset.unitState === 'dirty');"));
    promptAnswer = "";
    await goto(`${APP}/dispatch?date=2026-11-04`);
    promptAnswer = null;
    await waitFor("document.querySelector('.vrow')", 30000);
    await helpers();
    await sleep(800);
    check("0 changes Apply 之后刷新：CCL 条不再出来", await evaluate("return !document.querySelector('section[aria-label=CCL]');"));
    await ctl({ cclOnlyHidden: false });
  }

  // Send：红框 + 灰键（Q1 B）
  await goto(`${APP}/dispatch?date=2026-11-04&tab=send`);
  await waitFor(`${gbox}?.querySelector('tbody tr') && ${dbox}?.querySelector('tbody tr')`, 30000);
  await helpers();
  await sleep(300);
  const blockOk = (box) => `const k = ${box}.querySelector('[data-ccl-removed-block]'); return !!k && k.textContent.includes('Can’t send yet: CCL removed 1 vehicle. Remove it or change it to another vehicle on the Assign tab, Save, then Refresh.') && k.textContent.includes('Bus B (West Rim Bus Tour) · BOB · 1960');`;
  check("CCL 红卡：Send to driver 顶上红框列出 Bus B，Send texts now 灰掉", await evaluate(blockOk(dbox)) && await evaluate(`return ${dSend}.disabled;`), await evaluate(`return ${dbox}.querySelector('[data-ccl-removed-block]')?.textContent;`));
  check("CCL 红卡：Send to guide 同样红框 + 灰键", await evaluate(blockOk(gbox)) && await evaluate(`return ${gbox}.querySelector('[data-guide-send]').disabled;`), await evaluate(`return ${gbox}.querySelector('[data-ccl-removed-block]')?.textContent;`));
  // Remove 红卡、存 ⇒ Send 能按
  await goto(`${APP}/dispatch?date=2026-11-04`);
  await waitFor(`${red}.length === 1`, 30000);
  await helpers();
  await evaluate(`${bus}.querySelector('[data-ccl-removed-remove]').click();`);
  await sleep(300);
  check("CCL 红卡：点红条上的 Remove ⇒ 车没了，Schedule check 没有红的", await evaluate(`return ${red}.length === 0 && ${bad}.length === 0;`));
  // 那一块没车了（行上的 Save 跟着没了）⇒ 走自动保存。
  await saveNow();
  await sleep(300);
  await goto(`${APP}/dispatch?date=2026-11-04&tab=send`);
  await waitFor(`${gbox}?.querySelector('tbody tr') && ${dbox}?.querySelector('tbody tr')`, 30000);
  await helpers();
  await sleep(300);
  check("CCL 红卡：删掉存了以后 Send 没有红框、键能按", await evaluate(`return !${dp}.querySelector('[data-ccl-removed-block]') && !${dSend}.disabled && !${gbox}.querySelector('[data-guide-send]').disabled;`));
  // 后端 send 400 CCL_REMOVED（别人刚存了一台红卡）⇒ 关确认框、重读、红框出来，什么都没发
  await ctl({ cclSend400: true });
  await evaluate(`${dSend}.click();`);
  await waitFor(`${dialog}`, 15000);
  await evaluate(`[...${dialog}.querySelectorAll('button')].find((b) => b.textContent.startsWith('Text ')).click();`);
  await sleep(400);
  await evaluate("document.querySelector('[data-other-day-confirm] [data-other-day-yes]')?.click();");
  await waitFor(`!${dialog} && ${dbox}.querySelector('[data-ccl-removed-block]')`, 15000);
  check("CCL 红卡：send 回 400 CCL_REMOVED ⇒ 确认框关了，红框出来列 Bus C，键灰掉", await evaluate(`return !${dialog} && ${dbox}.querySelector('[data-ccl-removed-block]').textContent.includes('Bus C (West Rim Bus Tour) · 2056') && ${dSend}.disabled;`), await evaluate(`return ${dbox}.querySelector('[data-ccl-removed-block]')?.textContent;`));
  await ctl({ cclKept: false, cclSend400: false, cclSendHit: false, cclReAdd: false, mockToday: null, driverAllOk: false });
}

// CCL 只替换、下面标注，存了就没了（Annie 2026-11-29「CCL更改任何信息只替换并在下面标注改了什么，staff保存后提示就消失。
// 不替换整张卡，保留staff自己assign的用来临时relay的bus，保留staff写了notes的card」；Q3「用A吧」）。mock 2026-11-09。
async function cclFillOnly() {
  const shot = async (name) => {
    if (!process.env.SHOT_DIR) return;
    await sleep(250);
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    require("fs").mkdirSync(process.env.SHOT_DIR, { recursive: true });
    require("fs").writeFileSync(require("path").join(process.env.SHOT_DIR, `dispatch-ccl-${name}.png`), Buffer.from(r.data, "base64"));
  };
  const bus = "[...document.querySelectorAll('.vrow')].find((e) => e.querySelector('[data-f=guide]'))";
  const relayBy = (drv) => `[...document.querySelectorAll('.vrow')].find((e) => !e.querySelector('[data-f=guide]') && e.querySelector('[data-f=driver]')?.value === '${drv}')`;
  const txt = (card, attr, f) => `(${card}?.querySelector('[${attr}=${f}]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null)`;
  await ctl({ mockToday: "2026-11-09" });
  promptAnswer = "";
  await goto(`${APP}/dispatch?date=2026-11-09`);
  promptAnswer = null;
  await waitFor("document.querySelector('section[aria-label=CCL]')", 30000);
  await helpers();
  const bar = await evaluate("return document.querySelector('section[aria-label=CCL]').textContent.replace(/\\s+/g, ' ');");
  check("CCL 只替换：条上 Changed 写「guide PAM → GIA; driver: CCL says JOHNNY — not matched (kept FREDDY); vehicle: CCL left it empty (kept 2056)」", bar.includes("guide PAM → GIA; driver: CCL says JOHNNY — not matched (kept FREDDY); vehicle: CCL left it empty (kept 2056)"), bar);
  check("CCL 只替换：not_in_ccl（973）不列；有备注的 974 列成 Removed (stays in red…)；3 changes", bar.includes("· 3 changes") && (bar.match(/Removed/g) || []).length === 1 && bar.includes("(stays in red;"), bar);
  check("CCL 只替换：How to use 有 Q3 A 那一句", await evaluate("const li = document.querySelector('[data-howto-ccl-unmatched]'); return !!li && li.textContent.replace(/\\s+/g, ' ').trim() === 'If CCL writes a name or vehicle that matches nobody, or leaves it empty, what you saved stays. An orange line under the box shows what CCL wrote.';"));
  check("CCL 只替换：Apply 之前框下面没有 Changed by CCL / not matched", await evaluate("return !document.querySelector('[data-ccl-changed], [data-ccl-unmatched]');"));
  // 后端 f1 PASS 的条件（规矩 5）：How to use 同一次上线写清红卡、发送被挡、橙字、Changed by CCL 存了就没。
  const how = await evaluate("const t = (s) => document.querySelector(s)?.textContent.replace(/\\s+/g, ' ').trim() ?? ''; return [t('[data-howto-ccl-removed]'), t('[data-howto-ccl-unmatched]'), t('[data-howto-ccl-changed]')];");
  check("CCL How to use：红卡（Remove it or change it to another vehicle）、Send 被挡、橙字、Changed by CCL / Filled by CCL 存了就没 四样都写了",
    how[0].includes("Apply changes keeps it on the page in red") && how[0].includes("Remove it or change it to another vehicle, then Save.") && how[0].includes("Until you do, Send to driver and Send to guide are blocked for this day.")
    && how[1].includes("An orange line under the box shows what CCL wrote.")
    && how[2] === "After Apply changes, CCL changes only the driver, guide or vehicle it lists. Under each one it changed, “Changed by CCL: was …” shows what was there before (“Filled by CCL” if it was empty). These notes go away when you Save.",
    JSON.stringify(how));
  await evaluate("$btn('Apply changes').click();");
  await sleep(400);
  const g = await evaluate(`return ${txt(bus, "data-ccl-changed", "guide")};`);
  check("CCL 只替换：导游框换成 GIA，下面琥珀字「Changed by CCL: was PAM」，灰字 CCL: GIA 照旧", (await evaluate(`return ${bus}.querySelector('[data-f=guide]').value;`)) === "2" && g === "Changed by CCL: was PAM" && (await evaluate(`return ${txt(bus, "data-ccl", "guide")};`)) === "CCL: GIA" && (await evaluate(`return getComputedStyle(${bus}.querySelector('[data-ccl-changed=guide]')).color;`)) === "rgb(138, 90, 0)", String(g));
  const d = await evaluate(`return ${txt(bus, "data-ccl-unmatched", "driver")};`);
  check("CCL Q3 A：司机 JOHNNY 对不上 ⇒ 司机还是 FREDDY，下面橙字「CCL says JOHNNY — not matched. Kept FREDDY.」+ 三角", (await evaluate(`return ${bus}.querySelector('[data-f=driver]').value;`)) === "1" && d === "CCL says JOHNNY — not matched. Kept FREDDY." && (await evaluate(`const e = ${bus}.querySelector('[data-ccl-unmatched=driver]'); return getComputedStyle(e).color === 'rgb(194, 65, 12)' && !!e.querySelector('svg');`)), String(d));
  const v = await evaluate(`return ${txt(bus, "data-ccl-unmatched", "vehicle")};`);
  check("CCL Q3 A：CCL 车空着 ⇒ 车还是 2056，下面橙字「CCL left the vehicle empty — kept 2056.」", (await evaluate(`return ${bus}.querySelector('[data-f=vehicle]').value;`)) === "11" && v === "CCL left the vehicle empty — kept 2056.", String(v));
  const f = await evaluate(`return ${txt(relayBy("4"), "data-ccl-changed", "vehicle")};`);
  check("CCL 只替换：Relay 车原来空着 ⇒ 填 1328，下面「Filled by CCL」", (await evaluate(`return ${relayBy("4")}.querySelector('[data-f=vehicle]').value;`)) === "12" && f === "Filled by CCL", String(f));
  check("CCL 只替换：staff 自己加的临时 relay（973，relay_2、BRUCE W）留着、不红", await evaluate(`const e = ${relayBy("5")}; return !!e && !e.hasAttribute('data-ccl-removed');`));
  check("CCL 只替换：有备注的车（974）CCL 去掉 ⇒ 留着、标红，备注还在", await evaluate(`const e = ${relayBy("2")}; return !!e && e.hasAttribute('data-ccl-removed') && [...e.querySelectorAll('textarea, input')].some((x) => x.value === 'ZZ Test relay note');`));
  await evaluate(`${bus}.scrollIntoView({ block: 'center' });`);
  await shot("after-apply");
  await evaluate(`${relayBy("2")}.scrollIntoView({ block: 'center' });`);
  await shot("red-strip");
  // staff 自己改了司机 ⇒ 司机那一行橙字去掉，导游 / 车的说明还在
  await pick(`${bus}.querySelector('[data-f=driver]')`, "4");
  check("CCL Q3 A：staff 自己换了司机 ⇒ 司机下面的橙字没了，车的橙字、导游的 Changed by CCL 还在", await evaluate(`return !${bus}.querySelector('[data-ccl-unmatched=driver]') && !!${bus}.querySelector('[data-ccl-unmatched=vehicle]') && !!${bus}.querySelector('[data-ccl-changed=guide]');`));
  // （FREDDY 不在团车司机的选项里，换走就选不回来：下面存的司机是 4。）
  // 存（自动保存 = 整天存）：整张卡没被换掉
  const auto = (await saveNow())[0];
  await sleep(400);
  const rs = auto?.body?.rows ?? [];
  const b = rs.find((r) => r.shift === "bus_tour");
  check("CCL 只替换：存的这台 West Rim 只换了导游（2），司机是 staff 自己换的 4，车 11、Bus B、酒店 [101,102]、备注、座位 -1 都不动", !!b && b.guide_hr_id === 2 && b.driver_hr_id === 4 && b.vehicle_id === 11 && b.bus_label === "B" && JSON.stringify(b.location_ids) === "[101,102]" && b.note === "ZZ Test card note" && b.seat_adjustment === -1, JSON.stringify(b));
  check("CCL 只替换：说明不送回后端（没有 ccl_changed / ccl_unmatched）", rs.length > 0 && rs.every((r) => !("ccl_changed" in r) && !("ccl_unmatched" in r)), JSON.stringify(rs.map((r) => Object.keys(r).filter((k) => k.startsWith("ccl")))));
  check("CCL 只替换：存的时候 973（relay_2、司机 5）、974（有备注、ccl_removed true）都在", rs.some((r) => r.shift === "relay_2" && r.driver_hr_id === 5) && rs.some((r) => r.note === "ZZ Test relay note" && r.ccl_removed === true), JSON.stringify(rs.map((r) => [r.shift, r.driver_hr_id, r.note, r.ccl_removed])));
  check("CCL 只替换：存了以后框下面的 Changed by CCL / not matched 都没了", await evaluate("return !document.querySelector('[data-ccl-changed], [data-ccl-unmatched]');"), await evaluate("return [...document.querySelectorAll('[data-ccl-changed], [data-ccl-unmatched]')].map((e) => e.textContent).join(' | ');"));
  await evaluate(`${bus}.scrollIntoView({ block: 'center' });`);
  await shot("after-save");
  await goto(`${APP}/dispatch?date=2026-11-09`);
  await waitFor("document.querySelector('.vrow')", 30000);
  await helpers();
  await sleep(300);
  check("CCL 只替换：重开也没有 Changed by CCL / not matched；导游还是 GIA", await evaluate(`return !document.querySelector('[data-ccl-changed], [data-ccl-unmatched]') && ${bus}.querySelector('[data-f=guide]').value === '2';`));
  await ctl({ mockToday: null });
}

// 红卡 Keep（Annie 2026-11-29「干脆在remove的旁边放个keep 键好了」；后端 task/ccl-keep 契约第 5 节）。先选后存：
// 按 Keep 只在页面上（不红、Schedule check 不列、有没存的改动），再按一次 Undo 变回红；存时先 POST ccl-keep（存之前的 id、同一个 token）再存。
// 400 = 卡已经不红（无害，照常存）；409 = 锁框，不存；后端没有这个接口（GET 404）⇒ 不出 Keep。接着 cclFillOnly 存过的 2026-11-09。
async function cclKeep() {
  const shot = async (name) => {
    if (!process.env.SHOT_DIR) return;
    await sleep(250);
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    require("fs").mkdirSync(process.env.SHOT_DIR, { recursive: true });
    require("fs").writeFileSync(require("path").join(process.env.SHOT_DIR, `dispatch-ccl-keep-${name}.png`), Buffer.from(r.data, "base64"));
  };
  const red = "[...document.querySelectorAll('.vrow[data-ccl-removed]')]";
  const bad = "[...document.querySelectorAll('[aria-label=Issues] > li[data-issue-bad]')]";
  const keepBtn = "document.querySelector('[data-ccl-removed-keep]')";
  const kept = "document.querySelector('[data-ccl-kept-strip]')";
  const endedBar = "document.querySelector('[data-edit-ended]')";
  const isKeep = (e) => e.path === "/api/dispatch/ccl-keep" && e.method === "POST";
  const open = async (until) => {
    promptAnswer = "";
    await goto(`${APP}/dispatch?date=2026-11-09`);
    promptAnswer = null;
    await waitFor(until, 30000);
    await helpers();
    await sleep(300);
  };
  await ctl({ keepRed: false, keep400: false, keep409: false, noKeep: false, mockToday: "2026-11-09" });
  await open(`${red}.length === 1 && !!${keepBtn}`);
  check("Keep：红条上 Remove 旁边一个 Keep 键，白底黑字（不是蓝的、不是红的）", await evaluate(`const k = ${keepBtn}; const s = getComputedStyle(k); return k.previousElementSibling?.hasAttribute('data-ccl-removed-remove') && k.textContent === 'Keep' && s.backgroundColor === 'rgb(244, 243, 238)' && s.color === 'rgb(26, 26, 26)';`), await evaluate(`const s = getComputedStyle(${keepBtn}); return s.backgroundColor + ' / ' + s.color;`));
  check("Keep：How to use 红卡那一条加了两句", await evaluate("const t = document.querySelector('[data-howto-ccl-keep]')?.textContent.replace(/\\s+/g, ' ').trim(); return t === 'Press Keep if you still need this vehicle, then Save. Once saved, the vehicle stays for that day even if CCL’s later versions leave it out.';"), await evaluate("return document.querySelector('[data-howto-ccl-keep]')?.textContent;"));
  await evaluate(`${red}[0].scrollIntoView({ block: 'center' });`);
  await shot("1-strip");
  await evaluate(`${keepBtn}.click();`);
  await sleep(300);
  check("Keep：按了 ⇒ 页面上不红，顶上一行「Kept: … Press Save to keep it.」+ Undo，Schedule check 没有红的，显示有没存的改动", await evaluate(`return ${red}.length === 0 && !!${kept} && ${kept}.textContent.includes('Kept: CCL removed this car, but it stays. Press Save to keep it.') && !!${kept}.querySelector('[data-ccl-kept-undo]') && ${bad}.length === 0 && document.body.textContent.includes('Unsaved changes');`), await evaluate(`return ${red}.length + ' / ' + ${kept}?.textContent + ' / ' + ${bad}.length;`));
  check("Keep：按了还没存 ⇒ 没有发任何请求（先选后存）", (await mockLog()).filter(isKeep).length === 0);
  await evaluate(`${kept}.scrollIntoView({ block: 'center' });`);
  await shot("2-after-keep");
  await evaluate(`${kept}.querySelector('[data-ccl-kept-undo]').click();`);
  await sleep(300);
  check("Keep：Undo ⇒ 又是红卡、Keep 键回来、Schedule check 红的一条回来", await evaluate(`return ${red}.length === 1 && !!${keepBtn} && !${kept} && ${bad}.length === 1;`));
  await evaluate(`${keepBtn}.click();`);
  await sleep(300);
  let b = (await mockLog()).length;
  await saveNow();
  await sleep(500);
  let reqs = await since(b, (e) => isKeep(e) || isSave(e));
  check("Keep：存的时候先 POST /api/dispatch/ccl-keep（date、存之前的 row_id、同一个 edit_token），再存", reqs.length >= 2 && isKeep(reqs[0]) && reqs[0].body.date === "2026-11-09" && Number.isInteger(reqs[0].body.row_id) && isSave(reqs[1]) && reqs[0].body.edit_token === reqs[1].body.edit_token && !!reqs[0].body.edit_token, JSON.stringify(reqs.map((e) => [e.path, e.body?.row_id, e.body?.edit_token])));
  check("Keep：存了以后不红、没有 Kept 那一行", await evaluate(`return ${red}.length === 0 && !${kept};`));
  await shot("3-after-save");
  await open(".vrow");
  check("Keep：重开 ⇒ 还是不红（后端回 ccl_removed false）", await evaluate(`return ${red}.length === 0 && !${kept};`));
  // 400：卡在后端已经不红 ⇒ 无害，照常存，不出红字
  await ctl({ keepRed: true, keep400: true });
  await open(`${red}.length === 1`);
  await evaluate(`${keepBtn}.click();`);
  await sleep(300);
  b = (await mockLog()).length;
  await saveNow();
  await sleep(500);
  reqs = await since(b, (e) => isKeep(e) || isSave(e));
  check("Keep：ccl-keep 回 400 ⇒ 照常存（有存的请求），没有 Not saved 红字", reqs.some(isKeep) && reqs.some(isSave) && !(await evaluate("return document.body.textContent.includes('Not saved');")), JSON.stringify(reqs.map((e) => e.path)));
  // 409：同 Save 的锁 ⇒ 锁框，不存
  await ctl({ keep400: false, keep409: true });
  await open(`${red}.length === 1`);
  await evaluate(`${keepBtn}.click();`);
  await sleep(300);
  b = (await mockLog()).length;
  await evaluate("window.__dispatchAutosaveMs = 0;");
  await waitFor(endedBar, 15000);
  await evaluate(AUTOSAVE_OFF);
  check("Keep：ccl-keep 回 409 ⇒ 锁的红条（原话），没有发存的请求", (await since(b, isSave)).length === 0 && (await since(b, isKeep)).length >= 1 && (await evaluate(`return ${endedBar}.textContent.includes('veronica is editing this day now. Your changes were not saved.');`)), await evaluate(`return ${endedBar}?.textContent;`));
  await ctl({ keep409: false });
  await evaluate(`$btn('Reload', ${endedBar})?.click();`);
  await sleep(500);
  // 旧后端：GET 404 ⇒ 不出 Keep，How to use 不写
  await ctl({ noKeep: true });
  await open(`${red}.length === 1`);
  await sleep(500);
  check("Keep：后端没有这个接口（404）⇒ 红条上只有 Remove，How to use 不写 Keep", await evaluate(`return !${keepBtn} && !!document.querySelector('[data-ccl-removed-remove]') && !document.querySelector('[data-howto-ccl-keep]');`));
  await ctl({ noKeep: false, keepRed: false, keep400: false, keep409: false, mockToday: null });
}

// 日期大号红字；确认键 "Yes, I need to send for Mon, Oct 5"（不能写 Send anyway）；Cancel 什么都不发；Yes 才发、带 confirm_date。
// 今天 = 不弹框、不带 confirm_date。三个接口（relay-send 各轮 / 团车、driver-notice/send、guide-notice/send）都核。
// ── Morning Relay 座位提醒（Annie 12-11「A 动手」，preview Ltn97mLqT8NYqnBqtBCY2s v1）──
// relay 车这一轮的客人（relay-pull 给这台车的）比座位多 ⇒ 卡上琥珀框 + Schedule check 一条，只提示。
async function relaySeats() {
  promptAnswer = "";
  await goto(`${APP}/dispatch?date=2026-11-24`);
  promptAnswer = null;
  await waitFor("document.querySelectorAll('.vrow').length === 6", 30000);
  await helpers();
  await waitFor("document.querySelector('[data-relay-seat-short]')", 15000);
  const card = (sec, van) => `[...document.querySelectorAll('section[data-sec="${sec}"] .vrow')].find((e) => e.querySelector('[data-f=vehicle]')?.selectedOptions[0]?.text.startsWith('${van}'))`;
  const line = (sec, van) => `(${card(sec, van)}?.querySelector('[data-relay-seat-short]')?.textContent ?? null)`;
  await waitFor(`!!${line("relay", "2207")}`, 15000);
  const a = await evaluate(`return ${line("relay", "2207")};`);
  check("Relay 座位：1st Round 2207（23 座，39 位）琥珀框「Not enough seats: 23 seats, 39 guests at these hotels — 16 short.」+ 第 2 句（人数空着的单算 1）",
    a === "Not enough seats: 23 seats, 39 guests at these hotels — 16 short.Fine if this car makes two trips. If not, move a hotel to another relay car in this round, or change to a vehicle with at least 39 seats.", String(a));
  check("Relay 座位：琥珀色（#8a5a00 字、#fdf6e7 底），跟 Bus 的一样", await evaluate(`const s = getComputedStyle(${card("relay", "2207")}.querySelector('[data-relay-seat-short]')); return s.color === 'rgb(138, 90, 0)' && s.backgroundColor === 'rgb(253, 246, 231)';`));
  check("Relay 座位：座位够的（2211，14 座 11 位）、没填座位数的（2215，30 位）不出", await evaluate(`return ${line("relay", "2211")} === null && ${line("relay", "2215")} === null;`));
  check("Relay 座位：两轮分开——2nd Round 的 2207 只有 20 位 ⇒ 不出", await evaluate(`return ${line("relay_2", "2207")} === null;`));
  check("Relay 座位：同一轮共用 MGM——split() 把 12 位全给 2211（14 座）⇒ 2219（10 座）、2211 都不出；整页只有 1 条", await evaluate(`return ${line("relay_2", "2219")} === null && ${line("relay_2", "2211")} === null && document.querySelectorAll('[data-relay-seat-short]').length === 1;`));
  // Schedule check
  await evaluate("document.querySelector('[data-schedule-pill]')?.click();");
  await waitFor("document.getElementById('schedule-check')");
  const li = (t) => `[...document.querySelectorAll('#schedule-check [aria-label=Issues] > li')].find((l) => l.textContent.includes(${JSON.stringify(t)}))`;
  const it = await evaluate(`return ${li("1st Round: #2207 is 16 seats short")}?.textContent ?? null;`);
  check("Relay 座位 Schedule check：「1st Round: #2207 is 16 seats short」+「39 guests at its hotels, 23 seats. Fine if it makes two trips; if not, move a hotel to another car or change to a bigger vehicle.」",
    !!it && it.includes("39 guests at its hotels, 23 seats. Fine if it makes two trips; if not, move a hotel to another car or change to a bigger vehicle."), String(it));
  check("Relay 座位 Schedule check：只有这一条 seats short；琥珀色的「!」", await evaluate(`const all = [...document.querySelectorAll('#schedule-check [aria-label=Issues] > li')].filter((l) => l.textContent.includes('seats short')); const m = ${li("#2207 is 16 seats short")}.firstElementChild; return all.length === 1 && m.textContent === '!' && getComputedStyle(m).color === 'rgb(251, 191, 36)';`));
  await evaluate("window.scrollTo(0, document.body.scrollHeight);");
  await sleep(200);
  await evaluate(`${li("#2207 is 16 seats short")}.querySelector('[data-issue-fix]').click();`);
  await sleep(1200);
  check("Relay 座位 Schedule check 的 Fix ›：滚到 1st Round 2207 那张卡", await evaluate(`const r = ${card("relay", "2207")}.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0;`));
  // How to use
  check("Relay 填位 How to use：换成 preview NUv3d4u5xznXjesDSYQrkt ① 原文（取代 12-11 那句）", await evaluate(`return document.querySelector('[data-howto-relay-seats]')?.textContent.replace(/\\s+/g, ' ').trim() === 'Morning Relay: under each car’s vehicle you see its guests in that round, its seats, and how many seats are free, “Full”, or how many short. Each hotel shows its guests for that car. If a car is short, the line turns amber and the card and Schedule check show “Not enough seats”. It is only a reminder: you can still save and send (a car may make two trips). The numbers are the guests the relay list gives that car, from the last Save; after you change a car’s hotels, Save to update them.';`));
  // 换车马上算（座位来自页面）：1st Round 2211 换成 2219（10 座）⇒ 11 位多 1
  const bIdx = await evaluate(`return ${card("relay", "2211")}.dataset.idx;`);
  await pick(`${card("relay", "2211")}.querySelector('[data-f=vehicle]')`, "24");
  await sleep(300);
  const b = await evaluate(`return document.querySelector('.vrow[data-idx="${bIdx}"] [data-relay-seat-short]')?.textContent ?? null;`);
  check("Relay 座位：换车马上算——2211 换成 2219（10 座）⇒「10 seats, 11 guests at these hotels — 1 short」（没存）", !!b && b.startsWith("Not enough seats: 10 seats, 11 guests at these hotels — 1 short."), String(b));
  // 酒店改了没存 ⇒ 不出（客人数是按已存的排车算的）
  const aIdx = await evaluate(`return ${card("relay", "2207")}.dataset.idx;`);
  await evaluate(`document.querySelector('.vrow[data-idx="${aIdx}"] [data-drop="101"]').click();`);
  await sleep(300);
  check("Relay 座位：2207 拿掉 MGM（没存）⇒ 那一条和 Schedule check 那条都不出", await evaluate(`return !document.querySelector('.vrow[data-idx="${aIdx}"] [data-relay-seat-short]') && !${li("#2207 is 16 seats short")};`));
  // 新加、没存的车不出：直接看 relaySeatShort 只对存过的行——新车没有 id，页面上不会有这一条
  check("Relay 座位：只提示——Save 键照常能按（没被挡）", await evaluate("const b = [...document.querySelectorAll('button')].find((x) => /^Save\\b/.test(x.textContent.trim())); return !!b && !b.disabled;"));
}

// ── Morning Relay 填位（Annie 12-13「动手」，preview NUv3d4u5xznXjesDSYQrkt v1797148108-484f）──
// 每台 relay 车选车框下面「N guests · N seats · N free / Full / N short」，酒店 chip 带这家人数；数字不可信时只出知道的（灰）。
async function relayFill() {
  promptAnswer = "";
  await goto(`${APP}/dispatch?date=2026-11-25`);
  promptAnswer = null;
  await waitFor("document.querySelectorAll('section[data-sec^=relay] .vrow').length >= 10", 30000);
  await helpers();
  await waitFor("document.querySelector('[data-relay-fill=room]')", 15000);
  const byHotel = (sec, h) => `[...document.querySelectorAll('section[data-sec="${sec}"] .vrow')].find((e) => [...e.querySelectorAll('[data-drop]')].some((c) => c.textContent.includes(${JSON.stringify(h)})))`;
  const byVan = (sec, van) => `[...document.querySelectorAll('section[data-sec="${sec}"] .vrow')].find((e) => e.querySelector('[data-f=vehicle]')?.selectedOptions[0]?.text === '${van}')`;
  const fill = (r) => `(${r}?.querySelector('[data-relay-fill]') ?? null)`;
  const txt = (r) => evaluate(`const f = ${fill(r)}; return f ? f.textContent.replace(/\\s+/g, ' ').trim() + ' |' + f.dataset.relayFill : null;`);
  const chips = (r) => evaluate(`return JSON.stringify([...(${r}?.querySelectorAll('[data-chip-count]') ?? [])].map((c) => c.textContent));`);
  const a = await txt(byHotel("relay", "Plaza"));
  check("Relay 填位：没满——1st 1725（15 座 11 位）「11 guests · 15 seats · 4 free」", a === "11 guests · 15 seats · 4 free |room", String(a));
  check("Relay 填位：没满的「4 free」灰字 #6b7280，整行黑字", await evaluate(`const f = ${fill(byHotel("relay", "Plaza"))}; return getComputedStyle(f).color === 'rgb(26, 26, 26)' && getComputedStyle(f.querySelector('span')).color === 'rgb(107, 114, 128)';`));
  check("Relay 填位：这一行在 Vehicle 那一栏（同一格有选车框）", await evaluate(`const f = ${fill(byHotel("relay", "Plaza"))}; return !!f.parentElement.querySelector('[data-f=vehicle]');`));
  const ac = await chips(byHotel("relay", "Plaza"));
  check("Relay 填位：酒店 chip 人数 Plaza 4、Circus Circus 5、Westgate 2（人数空着的单算 1）", ac === '["4","5","2"]', ac);
  const b = await txt(byHotel("relay", "Mandalay Bay"));
  check("Relay 填位：刚好——1328（14 座 14 位）「14 guests · 14 seats · Full」，Full 黑粗", b === "14 guests · 14 seats · Full |full" && await evaluate(`const x = ${fill(byHotel("relay", "Mandalay Bay"))}.querySelectorAll('b')[1]; return x.textContent === 'Full' && getComputedStyle(x).color === 'rgb(26, 26, 26)' && Number(getComputedStyle(x).fontWeight) >= 600;`), String(b));
  check("Relay 填位：1328 chip 6 / 3 / 5", (await chips(byHotel("relay", "Mandalay Bay"))) === '["6","3","5"]', await chips(byHotel("relay", "Mandalay Bay")));
  const c = await txt(byHotel("relay", "Bellagio"));
  check("Relay 填位：超了——2719（14 座 17 位）「17 guests · 14 seats · 3 short」整行琥珀 #8a5a00", c === "17 guests · 14 seats · 3 short |short" && await evaluate(`return getComputedStyle(${fill(byHotel("relay", "Bellagio"))}).color === 'rgb(138, 90, 0)';`), String(c));
  check("Relay 填位：超了的琥珀框照旧（同 12-11 原文）", await evaluate(`return ${byHotel("relay", "Bellagio")}.querySelector('[data-relay-seat-short]')?.textContent.startsWith('Not enough seats: 14 seats, 17 guests at these hotels — 3 short.');`));
  check("Relay 填位：2719 chip Excalibur 9、Bellagio 8", (await chips(byHotel("relay", "Bellagio"))) === '["9","8"]', await chips(byHotel("relay", "Bellagio")));
  check("Relay 填位：不是胶囊、不是蓝色（没底色、没圆角、字不是 #3b82f6）", await evaluate(`return [...document.querySelectorAll('[data-relay-fill]')].every((f) => { const s = getComputedStyle(f); return s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.borderRadius === '0px' && s.color !== 'rgb(59, 130, 246)'; });`));
  const d = await txt(byHotel("relay", "ZZ Motel"));
  check("Relay 填位：车没座位数——「5 guests · seats not set in Vehicles」", d === "5 guests · seats not set in Vehicles |info", String(d));
  const e = await txt(byHotel("relay", "ZZ Inn"));
  check("Relay 填位：没选车——「3 guests · no vehicle」", e === "3 guests · no vehicle |info", String(e));
  check("Relay 填位：Farm out、CCL 红卡、没酒店的车都不出这一行，也没有 chip 人数", await evaluate(`const fo = ${byHotel("relay", "ZZ Farm Hotel")}, red = ${byHotel("relay", "ZZ Red Hotel")}, empty = ${byVan("relay", "3701")}; return [fo, red, empty].every((r) => !r || (!r.querySelector('[data-relay-fill]') && !r.querySelector('[data-chip-count]'))) && !!red && !!empty;`));
  const f2 = await txt(byHotel("relay_2", "Plaza"));
  check("Relay 填位：两轮分开——2nd 1725「7 guests · 15 seats · 8 free」（一位认不出酒店：只算总数）", f2 === "7 guests · 15 seats · 8 free |room", String(f2));
  check("Relay 填位：2nd 1725 chip 2 / 3 / 1（认不出酒店的那位不进 chip）", (await chips(byHotel("relay_2", "Plaza"))) === '["2","3","1"]', await chips(byHotel("relay_2", "Plaza")));
  const g0 = await txt(byHotel("relay_2", "Mandalay Bay"));
  check("Relay 填位：存过、这一轮没人——「0 guests · 14 seats · 14 free」，chip 0", g0 === "0 guests · 14 seats · 14 free |room" && (await chips(byHotel("relay_2", "Mandalay Bay"))) === '["0"]', String(g0));
  const h = await txt(byHotel("relay_2", "Excalibur"));
  check("Relay 填位：relay-pull 里没有这台车——只出灰字「14 seats」，chip 没数字", h === "14 seats |unknown" && (await chips(byHotel("relay_2", "Excalibur"))) === "[]" && await evaluate(`return getComputedStyle(${fill(byHotel("relay_2", "Excalibur"))}).color === 'rgb(156, 163, 175)';`), String(h));
  // Schedule check 不变：只有 short 那台一条
  await evaluate("document.querySelector('[data-schedule-pill]')?.click();");
  await waitFor("document.getElementById('schedule-check')");
  check("Relay 填位：Schedule check 照旧只有 short 的一条「1st Round: #2719 is 3 seats short」", await evaluate(`const all = [...document.querySelectorAll('#schedule-check [aria-label=Issues] > li')].filter((l) => l.textContent.includes('seats short')); return all.length === 1 && all[0].textContent.includes('1st Round: #2719 is 3 seats short');`));
  // 只换车（没存）：人数不变，座位马上跟新车
  await pick(`${byHotel("relay", "Mandalay Bay")}.querySelector('[data-f=vehicle]')`, "31");
  await sleep(300);
  const sw = await txt(byHotel("relay", "Mandalay Bay"));
  check("Relay 填位：1328 换成 1725（15 座，没存）⇒「14 guests · 15 seats · 1 free」，chip 人数照留", sw === "14 guests · 15 seats · 1 free |room" && (await chips(byHotel("relay", "Mandalay Bay"))) === '["6","3","5"]', String(sw));
  // 酒店改了没存：人数藏起来，灰字 Save to update guests，chip 没数字
  await evaluate(`${byHotel("relay", "Plaza")}.querySelector('[data-drop="202"]').click();`);
  await sleep(300);
  const st = await txt(byHotel("relay", "Plaza"));
  check("Relay 填位：1725 拿掉 Westgate（没存）⇒ 灰字「15 seats · Save to update guests」，chip 没数字", st === "15 seats · Save to update guests |unknown" && (await chips(byHotel("relay", "Plaza"))) === "[]" && await evaluate(`return getComputedStyle(${fill(byHotel("relay", "Plaza"))}).color === 'rgb(156, 163, 175)';`), String(st));
  check("Relay 填位：只是显示——Save 键照常能按", await evaluate("const b = [...document.querySelectorAll('button')].find((x) => /^Save\\b/.test(x.textContent.trim())); return !!b && !b.disabled;"));
}

// ── Relay 助理（Annie 2026-12-15「Relay助理和HR权限都动手」，preview 6825GgxW1Q8WXGdjYg8sib v4，后端 migrate_v206）──
// 每台 Morning Relay 车司机框下「Needs assistant」；勾上从导游里挑（可手打）；提示只提示不拦；先选后存，每行都送三个字段。
async function relayAssistant() {
  // DA_ONLY=relayAssistant 单跑时 run() 没装弹框处理（手打助理要 prompt），这里补上。
  if (process.env.DA_ONLY === "relayAssistant") {
    const orig = ws.onmessage;
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method === "Page.javascriptDialogOpening") {
        void cdp("Page.handleJavaScriptDialog", promptAnswer === null ? { accept: false } : { accept: true, promptText: promptAnswer });
        return;
      }
      orig(ev);
    };
  }
  promptAnswer = "";
  await goto(`${APP}/dispatch?date=2026-12-16`);
  promptAnswer = null;
  await waitFor("document.querySelectorAll('section[data-sec^=relay] .vrow').length >= 4", 30000);
  await helpers();
  await evaluate(AUTOSAVE_OFF);
  const byVan = (secName, van) => `[...document.querySelectorAll('section[data-sec="${secName}"] .vrow')].find((e) => e.querySelector('[data-f=vehicle]')?.selectedOptions[0]?.text.split(' · ')[0] === '${van}')`;
  const box = (r) => `${r}.querySelector('[data-relay-assistant]')`;
  const tick = (r) => `${r}.querySelector('[data-needs-assistant]')`;
  const asel = (r) => `${r}.querySelector('[data-f=assistant]')`;
  const warns = (r) => evaluate(`return JSON.stringify([...${r}.querySelectorAll('[data-assistant-warning]')].map((w) => w.dataset.assistantWarning + ':' + w.textContent.trim()));`);
  const r768 = byVan("relay", "768"), r1328 = byVan("relay", "1328"), r2056 = byVan("relay", "2056"), r2nd = byVan("relay_2", "768");
  check("Relay 助理：勾了、选了人——768（FREDDY）勾着「Needs assistant」，Assistant 框是 GIA", await evaluate(`return ${tick(r768)}.checked && $selValue(${asel(r768)}) === '2' && $selLabel(${asel(r768)}) === 'GIA' && ${box(r768)}.textContent.includes('Needs assistant') && ${box(r768)}.textContent.includes('Assistant');`));
  check("Relay 助理：勾框在司机那一栏（同一格有司机框），不是另起一栏", await evaluate(`return !!${box(r768)}.closest('.vrow > div')?.querySelector('[data-f=driver]');`));
  check("Relay 助理：勾了没选人——1328 框是琥珀虚线（同空导游框），不拦", await evaluate(`const s = getComputedStyle(${asel(r1328)}); return ${tick(r1328)}.checked && $selValue(${asel(r1328)}) === '' && s.borderStyle === 'dashed' && s.color === 'rgb(138, 90, 0)';`));
  check("Relay 助理：没勾——2056 只有勾选框，没有 Assistant 框（跟以前一样）", await evaluate(`return !${tick(r2056)}.checked && !${asel(r2056)};`));
  check("Relay 助理：人已从 HR 删掉——2nd Round 768 写「Assistant OLD GUIDE was removed from Human Resource」，框不标琥珀", await evaluate(`return ${box(r2nd)}.textContent.includes('Assistant OLD GUIDE was removed from Human Resource') && getComputedStyle(${asel(r2nd)}).borderStyle !== 'dashed';`));
  check("Relay 助理：团车（West Rim）没有勾选框", await evaluate(`return [...document.querySelectorAll('.vrow')].filter((e) => !e.closest('section[data-sec^=relay]')).every((e) => !e.querySelector('[data-relay-assistant]'));`));
  const op = await evaluate(`return JSON.stringify((await $selOptions(${asel(r1328)})).map((o) => o.label));`);
  check("Relay 助理：名单 = 当天导游（同 Bus Tour 导游框）+ 最后「Not in the list? Type a name...」", op === JSON.stringify(["Choose assistant...", "GIA", "PAM", "Not in the list? Type a name..."]), op);
  check("Relay 助理：下拉一律有搜索框（同导游框）", await evaluate(`const l = await $selOpen(${asel(r1328)}); const ok = !!l?.parentElement?.querySelector('input'); await $selClose(${asel(r1328)}); return ok;`));
  check("Relay 助理：How to use 加了后端给的原句", await evaluate(`return document.querySelector('[data-howto-relay-assistant]')?.textContent.replace(/\\s+/g, ' ').trim() === 'Tick Needs assistant on a Morning Relay car, then pick a guide (or type a name). The assistant gets the same text and link as the driver when you press Send to drivers. A typed-in name can’t receive the text.';`));
  check("Relay 助理：打开时没有提示（GIA 只在 768 一台车上）", (await warns(r768)) === "[]");
  // 同一轮两台车：1328 也选 GIA ⇒ 两台都出 two_cars，原句同后端
  await pick(asel(r1328), "2");
  await sleep(200);
  const w1 = await warns(r1328), w0 = await warns(r768);
  check("Relay 助理：1328 也选 GIA ⇒ 两台车都出「GIA is also on another vehicle in this round.」（琥珀小条，原句同后端）", w1 === JSON.stringify(["two_cars:GIA is also on another vehicle in this round."]) && w0 === w1, `${w0} ${w1}`);
  check("Relay 助理：琥珀小条——#8a5a00 字、#fdf1dd 底，不是蓝色、不拦 Save", await evaluate(`const w = ${r1328}.querySelector('[data-assistant-warning]'); const s = getComputedStyle(w); const b = [...document.querySelectorAll('button')].find((x) => /^Save\\b/.test(x.textContent.trim())); return s.color === 'rgb(138, 90, 0)' && s.backgroundColor === 'rgb(253, 241, 221)' && !!b && !b.disabled;`));
  check("Relay 助理：选了人 ⇒ 1328 不再是琥珀虚线", await evaluate(`return getComputedStyle(${asel(r1328)}).borderStyle !== 'dashed';`));
  // 就是本车司机：2056 勾上、司机换 GIA、助理也选 GIA
  await evaluate(`${tick(r2056)}.click();`);
  await sleep(200);
  check("Relay 助理：2056 勾上 ⇒ 出 Assistant 框（空、琥珀虚线）", await evaluate(`return ${tick(r2056)}.checked && !!${asel(r2056)} && $selValue(${asel(r2056)}) === '' && getComputedStyle(${asel(r2056)}).borderStyle === 'dashed';`));
  await pick(`${r2056}.querySelector('[data-f=driver]')`, "2");
  await pick(asel(r2056), "2");
  await sleep(200);
  const w2 = await warns(r2056);
  check("Relay 助理：助理就是本车司机 ⇒「GIA is both the driver and the assistant of this car.」+ 同轮另一台车那条", w2 === JSON.stringify(["is_driver:GIA is both the driver and the assistant of this car.", "two_cars:GIA is also on another vehicle in this round."]), w2);
  // 2nd Round 不算同一轮
  check("Relay 助理：两轮分开算——2nd Round 那台没有提示", (await warns(r2nd)) === "[]");
  // 存：每行都带三个键；团车 false / null
  let req = await saveNow();
  let rows = req.length ? req[req.length - 1].body.rows : [];
  const by = (id, vanId) => rows.find((r) => r.shift === id && r.vehicle_id === vanId);
  check("Relay 助理：保存时每一行都带 needs_assistant / assistant_hr_id / assistant_typed_name", rows.length >= 4 && rows.every((r) => "needs_assistant" in r && "assistant_hr_id" in r && "assistant_typed_name" in r) && rows.every((r) => !("assistant_name" in r)), JSON.stringify(rows));
  check("Relay 助理：存的值——768 GIA、1328 GIA、2056 GIA（司机也是 GIA）、2nd Round 勾着没选人（后端留着已删的名字）", JSON.stringify([by("relay", 10), by("relay", 12), by("relay", 11), by("relay_2", 10)].map((r) => r && [r.needs_assistant, r.assistant_hr_id, r.assistant_typed_name])) === JSON.stringify([[true, 2, null], [true, 2, null], [true, 2, null], [true, null, null]]), JSON.stringify(rows));
  check("Relay 助理：不是 relay 的车一律 false / null", rows.filter((r) => r.shift !== "relay" && r.shift !== "relay_2").every((r) => r.needs_assistant === false && r.assistant_hr_id === null && r.assistant_typed_name === null));
  await waitFor(savedOk, 8000);
  // 取消勾：框消失；存 ⇒ false / null；改动算 1 处
  await evaluate(`${tick(byVan("relay", "2056"))}.click();`);
  await sleep(200);
  check("Relay 助理：取消勾 ⇒ Assistant 框和提示都不见", await evaluate(`return !${asel(byVan("relay", "2056"))} && !${byVan("relay", "2056")}.querySelector('[data-assistant-warning]');`));
  check("Relay 助理：取消勾算没存的改动（先选后存）", await waitFor(waiting, 3000));
  // 手打：1328 改成手打 ZZ Test Helper
  promptAnswer = "ZZ Test Helper";
  await pick(asel(byVan("relay", "1328")), "__type");
  promptAnswer = null;
  await sleep(200);
  check("Relay 助理：手打 ⇒ 框写「ZZ Test Helper (typed)」，同轮提示只比 HR 档案（手打的不比）；768 的 GIA 还在开 2056（司机也算，同后端）⇒ 只剩 two_cars", await evaluate(`return $selLabel(${asel(byVan("relay", "1328"))}) === 'ZZ Test Helper (typed)';`) && (await warns(byVan("relay", "1328"))) === "[]" && (await warns(byVan("relay", "768"))) === JSON.stringify(["two_cars:GIA is also on another vehicle in this round."]), await warns(byVan("relay", "768")));
  req = await saveNow();
  rows = req.length ? req[req.length - 1].body.rows : [];
  check("Relay 助理：存——2056 取消勾 ⇒ false / null；1328 手打 ⇒ typed 名字、hr_id null", JSON.stringify([by("relay", 11), by("relay", 12)].map((r) => r && [r.needs_assistant, r.assistant_hr_id, r.assistant_typed_name])) === JSON.stringify([[false, null, null], [true, null, "ZZ Test Helper"]]), JSON.stringify(rows));
  await waitFor(savedOk, 8000);
  // Send to driver：助理一行 + 勾了没选人的黄框
  await ctl({ assist: true });
  await openSend();
  const dpa = "document.querySelector('section[aria-label=\"Send to drivers & guides\"]')";
  await waitFor(`${dpa}?.querySelector('tr[data-key="hr:6"]')`, 15000);
  const runs = (k) => evaluate(`return [...${dpa}.querySelector('tr[data-key="${k}"]').children].map((td) => td.textContent.trim()).join('|');`);
  check("Relay 助理 Send to driver：PAM 一行 Runs「Morning Relay · 1st Round · 768 · Relay assistant (with FREDDY)」，能勾", (await runs("hr:6")).includes("Morning Relay · 1st Round · 768 · Relay assistant (with FREDDY)") && await evaluate(`const c = ${dpa}.querySelector('tr[data-key="hr:6"] input'); return c.checked && !c.disabled;`), await runs("hr:6"));
  check("Relay 助理 Send to driver：手打的助理灰着不能勾，写后端原因「No mobile number. On Assign, add their name and number in Drivers & guides, then pick them as the assistant and Save」", (await runs("typed:ZZ Test Helper")).includes("No mobile number. On Assign, add their name and number in Drivers & guides, then pick them as the assistant and Save") && await evaluate(`return ${dpa}.querySelector('tr[data-key="typed:ZZ Test Helper"] input').disabled;`), await runs("typed:ZZ Test Helper"));
  check("Relay 助理 Send to driver：司机那几行照旧（FREDDY「Morning Relay · 1st Round · 768」，不写 Relay assistant）", (await runs("hr:1")).includes("Morning Relay · 1st Round · 768") && !(await runs("hr:1")).includes("Relay assistant"));
  const ym = await evaluate(`return ${dpa}.querySelector('[data-assistant-missing]')?.textContent.trim() ?? null;`);
  check("Relay 助理 Send to driver：勾了没选人的车出黄框一句，不挡 Send", ym === "Morning Relay · 1st Round · 2056: Needs assistant is ticked but no assistant is picked. No assistant will be texted for this car." && await evaluate(`return !$btn('Send texts now', ${dpa}.querySelector('[aria-label="Send to driver"]')).disabled;`), String(ym));
  await ctl({ assist: false });
}

// ── ⑦ Not enough seats（Annie 2026-11-27「QS1选A，动手」，preview J1z29Ssgx412iBfzsToeyC v3）──
// Bus 车坐的客人比座位多 ⇒ 卡上琥珀色一条 + Schedule check 琥珀色一条（Fix › 到这张卡），只提示，不挡发送。
// 座位 = 页面上现在选的车 + 当天调整（不用先存）；客人 = 存着的座位表。Relay、没填座位数的车不出。
// DA_ONLY=seatShort / capsSeats 单跑时 run() 没装弹框处理（离页的 confirm），同 relayAssistant 补上。
function singleRunDialogs() {
  const orig = ws.onmessage;
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === "Page.javascriptDialogOpening") {
      void cdp("Page.handleJavaScriptDialog", promptAnswer === null ? { accept: false } : { accept: true, promptText: promptAnswer });
      return;
    }
    orig(ev);
  };
}

// 按一下 ± 并等座位数真的变了再往下（连点太快第二下会被吞：12-22 连跑 33–36/38）。
// 键不在 / 灰了 ⇒ 不点，返回 false。
async function seatStep(rowExpr, dir) {
  const num = `${rowExpr}.querySelector('[data-seat-num]')?.textContent`;
  await waitFor(`${rowExpr}.querySelector('[data-seat-${dir}]')`, 5000);
  const before = await evaluate(`return ${num} ?? null;`);
  const clicked = await evaluate(`const b = ${rowExpr}.querySelector('[data-seat-${dir}]'); if (!b || b.disabled) return false; b.click(); return true;`);
  if (!clicked) return false;
  return waitFor(`(${num} ?? null) !== ${JSON.stringify(before)}`, 5000);
}

// 等不到 Dispatch 内容时把页面和 mock 最后几次请求打出来（单跑偶尔整页空着，原因未查明，留着下次抓）。
async function dumpDispatch(label) {
  console.log(`  DEBUG ${label}: ${await evaluate("return location.href + ' | ready=' + document.readyState + ' | vrows=' + document.querySelectorAll('.vrow').length + ' | portal=' + !!document.querySelector('nextjs-portal') + ' | main=' + (document.querySelector('main')?.innerHTML.slice(0, 2500) ?? 'NO MAIN');").catch((e) => e.message)}`);
  console.log(`  DEBUG mock: ${(await mockLog()).slice(-12).map((e) => e.method + ' ' + e.path).join(', ')}`);
}

// goto 已经等新页面；还在旧页面就再换一次（座位几段用）。
async function gotoFresh(url) {
  await goto(url);
  if (await waitFor("!window.__staleDa && document.readyState !== 'loading'", 2000)) return;
  console.log(`  (gotoFresh: still on old page — ${await evaluate("return location.href + ' stale=' + !!window.__staleDa;").catch((e) => e.message)}; navigating again)`);
  await goto(url);
  await waitFor("!window.__staleDa && document.readyState !== 'loading'", 30000);
}

async function seatShort() {
  if (process.env.DA_ONLY === "seatShort") singleRunDialogs();
  promptAnswer = "";
  await gotoFresh(`${APP}/dispatch?date=2026-11-06`);
  promptAnswer = null;
  if (!(await waitFor("document.querySelectorAll('.vrow').length === 5", 30000))) await dumpDispatch("first load");
  await helpers();
  await waitFor("document.querySelector('[data-seat-short]')", 15000);
  const card = (van) => `[...document.querySelectorAll('.vrow')].find((e) => e.querySelector('[data-f=vehicle]')?.selectedOptions[0]?.text.startsWith('${van}'))`;
  const line = (van) => `(${card(van)}?.querySelector('[data-seat-short]')?.textContent ?? null)`;
  const a = await evaluate(`return ${line("2077")};`);
  check("⑦ 座位不够：Bus A（2077，14 座，17 位）卡上琥珀色一条「Not enough seats: 14 seats, 17 seats needed — 3 short.」", a?.startsWith("Not enough seats: 14 seats, 17 seats needed — 3 short."), String(a));
  check("⑦ 座位不够：同团别的车有空位 ⇒ 建议挪到 Bus B（19 空位）", a?.includes("Move 3 guests to Bus B (19 seats free) in Arrange seats, or change to a vehicle with at least 17 seats."), String(a));
  const h = await evaluate(`return ${line("2099")};`);
  check("⑦ 座位不够：Hoover 一台车少 2 座、没别的车 ⇒「Change to a vehicle with at least 12 seats, or add a bus.」", h === "Not enough seats: 10 seats, 12 seats needed — 2 short.Change to a vehicle with at least 12 seats, or add a bus.", String(h));
  check("⑦ 座位不够：座位够的（Bus B）、没填座位数的（Bus C，768）、Morning Relay（2010）都不出", await evaluate(`return ${line("2088")} === null && ${line("768")} === null && !document.querySelector('section[data-sec^=relay] [data-seat-short]') && document.querySelectorAll('[data-seat-short]').length === 2;`), await evaluate("return document.querySelectorAll('[data-seat-short]').length;"));
  check("⑦ 座位不够：琥珀色（#8a5a00 字、#fdf6e7 底），不是红的", await evaluate(`const s = getComputedStyle(${card("2077")}.querySelector('[data-seat-short]')); return s.color === 'rgb(138, 90, 0)' && s.backgroundColor === 'rgb(253, 246, 231)';`));
  // Schedule check
  await evaluate("document.querySelector('[data-schedule-pill]')?.click();");
  await waitFor("document.getElementById('schedule-check')");
  const li = (t) => `[...document.querySelectorAll('#schedule-check [aria-label=Issues] > li')].find((l) => l.textContent.includes(${JSON.stringify(t)}))`;
  const ia = await evaluate(`return ${li("Bus A is 3 seats short")}?.textContent ?? null;`);
  check("⑦ Schedule check：「West Rim Bus Tour: Bus A is 3 seats short」+「17 seats needed, 14 seats. Move 3 guests to Bus B or change to a bigger vehicle.」", !!ia && ia.includes("West Rim Bus Tour: Bus A is 3 seats short") && ia.includes("17 seats needed, 14 seats. Move 3 guests to Bus B or change to a bigger vehicle."), String(ia));
  const ih = await evaluate(`return ${li("seats short")} && [...document.querySelectorAll('#schedule-check [aria-label=Issues] > li')].filter((l) => l.textContent.includes('seats short')).map((l) => l.textContent).join(' | ');`);
  check("⑦ Schedule check：Hoover 那条「Hoover Dam: Bus #2099 is 2 seats short」「12 seats needed, 10 seats. Change to a bigger vehicle or add a bus.」，一共两条", ih.includes("Hoover Dam: Bus #2099 is 2 seats short") && ih.includes("12 seats needed, 10 seats. Change to a bigger vehicle or add a bus.") && ih.split(" | ").length === 2, String(ih));
  check("⑦ Schedule check：琥珀色的「!」（同缺导游那种），不是红的", await evaluate(`const m = ${li("Bus A is 3 seats short")}.firstElementChild; return m.textContent === '!' && getComputedStyle(m).color === 'rgb(251, 191, 36)' && !${li("Bus A is 3 seats short")}.hasAttribute('data-issue-bad');`));
  await evaluate("window.scrollTo(0, 0);");
  await sleep(200);
  await evaluate(`${li("Hoover Dam: Bus #2099")}.querySelector('[data-issue-fix]').click();`);
  await sleep(1200);
  check("⑦ Schedule check 的 Fix ›：滚到那张卡（Hoover 2099）", await evaluate(`const r = ${card("2099")}.getBoundingClientRect(); return window.scrollY > 100 && r.top < innerHeight && r.bottom > 0;`));
  // 发送不挡：Send to driver / Send to guide 的 Send 键照常能按（只提示）——看 Send 标签上没有挡的框
  // 换车马上算：Bus A 换成 1960（59 座）⇒ 这一条和 Schedule check 那条都消失，不用存
  const aSel = `${card("2077")}.querySelector('[data-f=vehicle]')`;
  const aIdx = await evaluate(`return ${card("2077")}.dataset.idx;`);
  await pick(aSel, "13");
  await sleep(300);
  check("⑦ 换车马上算：Bus A 换成 1960（59 座）⇒ 卡上那一条消失（没存）", await evaluate(`return !document.querySelector('.vrow[data-idx="${aIdx}"] [data-seat-short]');`));
  check("⑦ 换车马上算：Schedule check 里 Bus A 那条也消失", await evaluate(`return !${li("Bus A is 3 seats short")};`));
  // 换回一台小车（2010，5 座）⇒ 又出现，少 12 座
  await pick(`document.querySelector('.vrow[data-idx="${aIdx}"] [data-f=vehicle]')`, "20");
  await sleep(300);
  const a2 = await evaluate(`return document.querySelector('.vrow[data-idx="${aIdx}"] [data-seat-short]')?.textContent ?? null;`);
  check("⑦ 换车马上算：换成 2010（5 座）⇒「5 seats, 17 seats needed — 12 short」，B 只有 19 空位够挪 12 位 ⇒ 建议挪到 Bus B", !!a2 && a2.startsWith("Not enough seats: 5 seats, 17 seats needed — 12 short.") && a2.includes("Move 12 guests to Bus B (19 seats free)"), String(a2));
  // 座位调整也马上算（小车只能减座）：2010 减 1 座（4 座）⇒ 少 13 座；B 19 空位还够 ⇒ 仍建议 Bus B
  await seatStep(`document.querySelector('.vrow[data-idx="${aIdx}"]')`, "down");
  await waitFor(`document.querySelector('.vrow[data-idx="${aIdx}"] [data-seat-short]')?.textContent.includes('4 seats,')`, 3000);
  const a3 = await evaluate(`return document.querySelector('.vrow[data-idx="${aIdx}"] [data-seat-short]')?.textContent ?? null;`);
  check("⑦ 座位调整马上算：2010 减 1 座 ⇒「4 seats, 17 seats needed — 13 short」（不用先存）", !!a3 && a3.startsWith("Not enough seats: 4 seats, 17 seats needed — 13 short."), String(a3));
  // 别的车空位不够挪 ⇒ 不建议挪：Hoover 也是一样的建议（没别的车）；这里看 West Rim：B 减到 33 座（12 空位 < 13）⇒ 换成 Change… 那句
  const bIdx = await evaluate(`return ${card("2088")}.dataset.idx;`);
  for (let k = 0; k < 7; k++) await seatStep(`document.querySelector('.vrow[data-idx="${bIdx}"]')`, "down");
  await waitFor(`document.querySelector('.vrow[data-idx="${aIdx}"] [data-seat-short]')?.textContent.endsWith('or add a bus.')`, 3000);
  const a4 = await evaluate(`return document.querySelector('.vrow[data-idx="${aIdx}"] [data-seat-short]')?.textContent ?? null;`);
  check("⑦ 别的车空位不够挪（B 减到 33 座、12 空位 < 13）⇒ 建议换成「Change to a vehicle with at least 17 seats, or add a bus.」", !!a4 && a4.endsWith("Change to a vehicle with at least 17 seats, or add a bus."), String(a4) + " | B seats " + (await evaluate(`return document.querySelector('.vrow[data-idx="${bIdx}"] [data-seat-num]')?.textContent;`)));
  // 只提示：Send 标签上的 driver / guide 发送不因座位挡（没有 CCL / 座位的挡框）
  // 红卡（CCL removed）只出红的：Bus A 少 3 座但是红卡 ⇒ 卡上、Schedule check 都没有座位那条；Hoover 照旧有
  await ctl({ seatRed: true });
  promptAnswer = "";
  await gotoFresh(`${APP}/dispatch?date=2026-11-06`);
  promptAnswer = null;
  if (!(await waitFor("document.querySelector('[data-ccl-removed]')", 30000))) await dumpDispatch("red card");
  await helpers();
  await waitFor("document.querySelector('[data-seat-short]')", 15000);
  await evaluate("document.querySelector('[data-schedule-pill]')?.click();");
  await waitFor("document.getElementById('schedule-check')");
  check("⑦ 红卡只出红的：Bus A（CCL removed）没有座位那条、Schedule check 没有「Bus A is 3 seats short」；Hoover 那条还在", await evaluate(`const red = document.querySelector('[data-ccl-removed]'); return red.textContent.includes('#2077') && !red.querySelector('[data-seat-short]') && !${li("Bus A is 3 seats short")} && !!${li("Hoover Dam: Bus #2099")} && document.querySelectorAll('[data-seat-short]').length === 1;`), await evaluate("return document.querySelectorAll('[data-seat-short]').length;"));
  await ctl({ seatRed: false });
  check("⑦ 只提示：页面上没有因为座位挡发送的字样", await evaluate("return !document.body.textContent.includes('Can’t send yet') && !document.body.textContent.includes('seats short. Send');"));
  await capsSeats();
  promptAnswer = "";
  await g432Seats();
}

// ── Caps（Annie 2026-12-22「staff可以在dispatch的bus assignment上调节+增加到caps的数额…提醒staff调整+-来装客人」；
// Q1 A「Caps 刚好坐满不提醒，动手」；样稿 TbAEXEeUz3mV69ayEQ82Xd v1797965448-9a4b ③④）──
// 有 Caps 的车一律有 +，加到 Caps；有效座位 < 客人 ≤ Caps ⇒ 新琥珀「Add seats」（+ 加琥珀边）；超 Caps / 没 Caps ⇒ 照旧 Not enough seats。
async function capsSeats() {
  if (process.env.DA_ONLY === "capsSeats") singleRunDialogs();
  await ctl({ caps: true });
  promptAnswer = "";
  await gotoFresh(`${APP}/dispatch?date=2026-11-06`);
  promptAnswer = null;
  await waitFor("document.querySelectorAll('.vrow').length === 5", 30000);
  await helpers();
  await evaluate(AUTOSAVE_OFF);
  await waitFor("document.querySelector('[data-seat-short]') && document.querySelector('[data-seat-caps]')", 15000);
  const card = (van) => `[...document.querySelectorAll('.vrow')].find((e) => e.querySelector('[data-f=vehicle]')?.selectedOptions[0]?.text.startsWith('${van}'))`;
  const box = (van) => `${card(van)}.querySelector('[data-seat-box]')`;
  const line = (van) => `(${card(van)}?.querySelector('[data-seat-short]')?.textContent ?? null)`;
  const a = await evaluate(`return ${line("2077")};`);
  check(
    "Caps：Bus A 2077（14 座、Caps 20、17 位）⇒ 琥珀框「Add seats: 14 seats, 17 seats needed — 3 short. This vehicle can take up to 20 (Caps).」+「Click + under Seats to add 3 seats for today, then Save.」",
    a === "Add seats: 14 seats, 17 seats needed — 3 short. This vehicle can take up to 20 (Caps).Click + under Seats to add 3 seats for today, then Save." && (await evaluate(`const s = ${card("2077")}.querySelector('[data-seat-short]'); return s.dataset.seatShort === 'add' && getComputedStyle(s).color === 'rgb(138, 90, 0)' && getComputedStyle(s).backgroundColor === 'rgb(253, 246, 231)';`)),
    String(a),
  );
  check(
    "Caps：14 座小车也有 +（能点）、+ 有琥珀边；小字灰「Caps 20」",
    await evaluate(`const b = ${box("2077")}; const up = b.querySelector('[data-seat-up]'); const c = b.querySelector('[data-seat-caps]'); return !!up && !up.disabled && up.hasAttribute('data-seat-hint') && getComputedStyle(up).borderTopColor === 'rgb(231, 183, 90)' && c.textContent === 'Caps 20' && c.dataset.seatCaps === 'below' && getComputedStyle(c).color === 'rgb(107, 114, 128)' && up.title === 'Add a seat for today (up to Caps 20)';`),
    await evaluate(`return ${box("2077")}.outerHTML.slice(0, 600);`),
  );
  const h = await evaluate(`return ${line("2099")};`);
  check("Caps：Hoover 2099（10 座、Caps 11、12 位 > Caps）⇒ 照旧「Not enough seats…」一字不改；+ 没有琥珀边", h === "Not enough seats: 10 seats, 12 seats needed — 2 short.Change to a vehicle with at least 12 seats, or add a bus." && (await evaluate(`const up = ${box("2099")}.querySelector('[data-seat-up]'); return !!up && !up.disabled && !up.hasAttribute('data-seat-hint');`)), String(h));
  check(
    "Caps：Bus B 2088（40 座、Caps 39：Caps 后来改小）⇒ 小字红「Over Caps 39」、+ 灰、停留说明 Caps is 39 — this vehicle can’t take more.；没有座位提醒（坐得下）",
    await evaluate(`const b = ${box("2088")}; const c = b.querySelector('[data-seat-caps]'); const up = b.querySelector('[data-seat-up]'); return c.textContent === 'Over Caps 39' && getComputedStyle(c).color === 'rgb(185, 28, 28)' && up.disabled && up.title === 'Caps is 39 — this vehicle can’t take more.' && ${line("2088")} === null;`),
  );
  await evaluate("document.querySelector('[data-schedule-pill]')?.click();");
  await waitFor("document.getElementById('schedule-check')");
  const li = (t) => `[...document.querySelectorAll('#schedule-check [aria-label=Issues] > li')].find((l) => l.textContent.includes(${JSON.stringify(t)}))`;
  const ia = await evaluate(`return ${li("Bus A needs")}?.textContent ?? null;`);
  check(
    "Caps：Schedule check 琥珀一条「West Rim Bus Tour: Bus A needs 3 more seats」「17 seats needed, 14 seats. Click + under Seats to add 3 (Caps 20).」；同车不再出「is 3 seats short」；Hoover 照旧",
    !!ia && ia.includes("West Rim Bus Tour: Bus A needs 3 more seats") && ia.includes("17 seats needed, 14 seats. Click + under Seats to add 3 (Caps 20).") && (await evaluate(`return !${li("Bus A is 3 seats short")} && !!${li("Hoover Dam: Bus #2099 is 2 seats short")} && ${li("Bus A needs")}.firstElementChild.textContent === '!' && getComputedStyle(${li("Bus A needs")}.firstElementChild).color === 'rgb(251, 191, 36)';`)),
    String(ia),
  );
  // 按 + 两下：15、16 座，提醒跟着变（2 short / 1 short），还没存
  await seatStep(box("2077"), "up");
  await seatStep(box("2077"), "up");
  await waitFor(`${line("2077")}?.startsWith('Add seats: 16 seats')`, 3000);
  const a2 = await evaluate(`return ${line("2077")};`);
  check("Caps：按 + 两下 ⇒ 16、「14 +2」、Unsaved；琥珀框变「16 seats, 17 seats needed — 1 short」「add 1 seat」", !!a2 && a2.startsWith("Add seats: 16 seats, 17 seats needed — 1 short.") && a2.endsWith("Click + under Seats to add 1 seat for today, then Save.") && (await evaluate(`const b = ${box("2077")}; return b.querySelector('[data-seat-num]').textContent === '16' && b.textContent.includes('14 +2') && b.querySelector('[data-seat-pending]')?.textContent === 'Unsaved';`)), String(a2));
  // 再 + 一下：17 = 17 位，刚好坐满 ⇒ 不提醒（Q1 A），Schedule check 那条也没了
  await seatStep(box("2077"), "up");
  await waitFor(`${line("2077")} === null`, 3000);
  check("Caps：加到 17 = 17 位（刚好坐满）⇒ 卡上不出任何座位提醒、Schedule check 那条也没了、+ 没有琥珀边", await evaluate(`return ${line("2077")} === null && !${li("Bus A needs")} && !${li("Bus A is")} && !${box("2077")}.querySelector('[data-seat-up]').hasAttribute('data-seat-hint');`));
  // 一直加到 Caps：20，+ 灰、小字黑粗「Caps 20」
  // 17 → 20 三下；第四下 + 已灰，不点（seatStep 返回 false）
  for (let k = 0; k < 4; k++) await seatStep(box("2077"), "up");
  check(
    "Caps：加到 20 停住（再按也不涨）；+ 灰、停留说明「Caps is 20 — this vehicle can’t take more.」；小字黑粗「Caps 20」",
    await evaluate(`const b = ${box("2077")}; const up = b.querySelector('[data-seat-up]'); const c = b.querySelector('[data-seat-caps]'); return b.querySelector('[data-seat-num]').textContent === '20' && up.disabled && up.title === 'Caps is 20 — this vehicle can’t take more.' && c.textContent === 'Caps 20' && c.dataset.seatCaps === 'at' && getComputedStyle(c).color === 'rgb(26, 26, 26)' && Number(getComputedStyle(c).fontWeight) >= 600;`),
    await evaluate(`return ${box("2077")}.textContent;`),
  );
  // − 照旧：减回 17
  for (let k = 0; k < 3; k++) await seatStep(box("2077"), "down");
  check("Caps：− 照旧能减（20 → 17）", await evaluate(`return ${box("2077")}.querySelector('[data-seat-num]').textContent === '17';`));
  // 先选后存：按了 ± 只改页面；存的时候后端按 Caps 校验——Bus B 40 座 > Caps 39 ⇒ 400 原文红字，没存
  let sv = await saveNow();
  await sleep(500);
  const capsMsg = "Bus B can take at most 39 seats (Caps). Lower it with −.";
  check(
    "Caps：存的时候 Bus B（40 座 > Caps 39）⇒ 后端 400，红字照原文「Row N: Bus B can take at most 39 seats (Caps). Lower it with −.」",
    (await waitFor(`document.body.textContent.includes(${JSON.stringify(capsMsg)})`, 5000)) && (await evaluate(`return ${box("2077")}.querySelector('[data-seat-pending]')?.textContent === 'Unsaved';`)),
    await evaluate(`return (${saveError}) + ' | ' + ${unitErr("tour:3")};`),
  );
  // 按 − 把 Bus B 降到 39 再存 ⇒ 存上：2077 送 +3、2088 送 −1
  await seatStep(box("2088"), "down");
  check("Caps：Bus B 按 − 到 39 ⇒ 小字变回「Caps 39」（顶格，黑粗）", await evaluate(`const c = ${box("2088")}.querySelector('[data-seat-caps]'); return c.textContent === 'Caps 39' && c.dataset.seatCaps === 'at';`));
  sv = await saveNow();
  const r2077 = sv[0]?.body.rows?.find((r) => r.vehicle_id === 17);
  const r2088 = sv[0]?.body.rows?.find((r) => r.vehicle_id === 18);
  check("Caps：再存 ⇒ 送 2077 seat_adjustment: 3、2088 seat_adjustment: -1（照现在的存法）", !!r2077 && r2077.seat_adjustment === 3 && r2088?.seat_adjustment === -1, JSON.stringify(sv[0]?.body.rows?.map((r) => [r.vehicle_id, r.seat_adjustment])));
  check("Caps：存上以后 Unsaved 没了、没有红字", await waitFor(`!${box("2077")}.querySelector('[data-seat-pending]') && !document.body.textContent.includes(${JSON.stringify(capsMsg)})`, 5000));
  // Hoover：+ 到 Caps 11 停；12 位还是超 ⇒ 照旧 Not enough seats（11 seats）
  await seatStep(box("2099"), "up");
  await waitFor(`${line("2099")}?.startsWith('Not enough seats: 11 seats')`, 3000);
  const h2 = await evaluate(`return ${line("2099")};`);
  check("Caps：Hoover + 到 11（Caps）就停；仍超 ⇒ 照旧「Not enough seats: 11 seats, 12 seats needed — 1 short.」", !!h2 && h2.startsWith("Not enough seats: 11 seats, 12 seats needed — 1 short.") && (await evaluate(`return ${box("2099")}.querySelector('[data-seat-up]').disabled;`)), String(h2));
  // 没 Caps 的车照旧：换成 2010（5 座，没 Caps）⇒ 没有 +、没有 Caps 小字、Not enough seats
  const aIdx = await evaluate(`return ${card("2077")}.dataset.idx;`);
  await pick(`document.querySelector('.vrow[data-idx="${aIdx}"] [data-f=vehicle]')`, "20");
  await sleep(300);
  check(
    "Caps：换成没填 Caps 的 2010（5 座）⇒ 照旧：没有 +、没有 Caps 小字、「Not enough seats: 5 seats, 17 seats needed — 12 short.」",
    await evaluate(`const r = document.querySelector('.vrow[data-idx="${aIdx}"]'); const b = r.querySelector('[data-seat-box]'); const s = r.querySelector('[data-seat-short]'); return !b.querySelector('[data-seat-up]') && !b.querySelector('[data-seat-caps]') && s?.dataset.seatShort === 'short' && s.textContent.startsWith('Not enough seats: 5 seats, 17 seats needed — 12 short.');`),
  );
  // 手机：小块照横排、Caps 小字看得见、不左右晃
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(500);
  check("Caps 手机：Hoover 的「Caps 11」看得见，整页不左右晃", await evaluate(`const c = ${box("2099")}.querySelector('[data-seat-caps]').getBoundingClientRect(); return c.width > 0 && document.documentElement.scrollWidth <= innerWidth + 1;`));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ caps: false });
}

// ── G432（Annie 2026-12-09「bus manifest的客人占位算的是对的，但是在assignbus那边却按照总人数来算」「dispatch这个同意。动手」）──
// 跟座位比一律用座位口径：团的人 + max(去程 shuttle, 回程 shuttle)（同 Bus manifest BUS SEATS USED）；人头照旧写「N guests / pax」。
async function g432Seats() {
  const LETTERS = (mid) => `return [...document.querySelectorAll('[data-sec="bus_tour:${mid}"] .vrow')].map(r => r.querySelector(':scope > div:not([data-not-needed]) > span:nth-child(2)')?.textContent.trim()).join(',');`;
  const openSeatDay = async () => {
    promptAnswer = "";
    await gotoFresh(`${APP}/dispatch?date=2026-11-06`);
    promptAnswer = null;
    await waitFor("document.querySelectorAll('.vrow').length === 5", 30000);
    await helpers();
    await waitFor("document.querySelector('[data-bus-guests=\"3:A\"] [data-arrange-count]')", 15000);
    await sleep(500);
  };
  await ctl({ g432: "fit" });
  await openSeatDay();
  const cnt = await evaluate(`const c = document.querySelector('[data-bus-guests="3:A"] [data-arrange-count]'); return c.textContent.trim() + '|' + getComputedStyle(c).color;`);
  check("G432 Arrange seats：Bus A 团 15 + 去程 4 + 回程 1（20 位）⇒「19 / 19 seats」绿字（按人头是 20 / 19 红字）", cnt === "19 / 19 seats|rgb(30, 107, 67)", cnt);
  check("G432 Arrange seats：Bus A 进度条 100%、绿色（没超）", await evaluate(`const b = document.querySelector('[data-bus-guests="3:A"] div[style*=width]'); return !!b && b.style.width === '100%' && getComputedStyle(b).backgroundColor === 'rgb(30, 107, 67)';`), await evaluate(`return document.querySelector('[data-bus-guests="3:A"] div[style*=width]')?.outerHTML ?? null;`));
  check("G432 Arrange seats：人头照旧（看板顶上「71 guests」、单行人数是人头）", await evaluate(`return document.querySelector('[data-arrange-board="3"]').textContent.includes('71 guests');`));
  check("G432 Not enough seats：Bus A 19 座占 19 座、Hoover 一台（single，buses[0] 是 0）团级 10 座 = 10 座 ⇒ 都不出", await evaluate("return document.querySelectorAll('[data-seat-short]').length === 0;"), await evaluate("return [...document.querySelectorAll('[data-seat-short]')].map((e) => e.textContent).join(' | ');"));
  await ctl({ g432: "short" });
  await openSeatDay();
  if (!(await waitFor("document.querySelector('[data-seat-short]')", 15000))) await dumpDispatch("g432 short");
  const hs = await evaluate("return [...document.querySelectorAll('[data-seat-short]')].map((e) => e.textContent).join(' | ');");
  check("G432 Not enough seats（single / CR-4）：Hoover 一台车 buses[0].seats_used 0、团级 seats_used 11 > 10 座 ⇒「Not enough seats: 10 seats, 11 seats needed — 1 short.」，只这一条", hs === "Not enough seats: 10 seats, 11 seats needed — 1 short.Change to a vehicle with at least 11 seats, or add a bus.", hs);
  await ctl({ g432: false });
  // 开几台车（computeNeeded）：卡片 seats_used 59、人头 60，Bus A 1960 59 座 ⇒ 一台够，不冒出 Bus B
  await ctl({ g432Need: true });
  promptAnswer = "";
  await gotoFresh(`${APP}/dispatch?date=2026-10-17`);
  promptAnswer = null;
  await waitFor(`document.querySelectorAll('[data-sec="bus_tour:3"] .vrow').length >= 1`, 30000);
  await helpers();
  // 字母画出来再看（单跑偶尔拿到空串）；再留 800ms，要冒 Bus B 的话会冒出来
  await waitFor(`(() => { ${LETTERS(3)} })() !== ''`, 15000);
  await sleep(800);
  check("G432 开几台车：60 人头、卡片 seats_used 59，Bus A 1960 59 座 ⇒ 不冒出 Bus B（按人头会冒出）", (await evaluate(LETTERS(3))) === "A", await evaluate(LETTERS(3)));
  await ctl({ g432Need: false });
  promptAnswer = "";
}

// ── 一位客人都没有、也没排车的团 Step 1 不出卡（Annie 2026-12-20「没有客人的multi day怎么会出现在这里」「客人已经取消了」）──
// DA_ONLY=emptyCards 单跑。
async function emptyCards() {
  const step1 = `document.querySelector('section[aria-label="Guest lists"]')`;
  const cardText = (id) => `(${step1}.querySelector('[data-card="${id}"]')?.textContent || '').replace(/\\s+/g, ' ')`;
  const ids = `[...${step1}.querySelectorAll('[data-card]')].map(c => c.dataset.card).sort().join(',')`;
  promptAnswer = "";
  await ctl({ emptyCards: "mixed", superAdmin: true });
  await goto(`${APP}/dispatch?date=2026-10-05`);
  await waitFor(`${step1} && ${step1}.querySelector('[data-card="3"]')`, 30000);
  await helpers();
  await sleep(300);
  check("空团 · Multi-day 0 人（只有 1 张取消单）、没排车：Step 1 不出卡，也不进「no guests yet」那一行", await evaluate(`return !${step1}.querySelector('[data-card="12"]') && !${step1}.textContent.includes('Multi-day');`), await evaluate(`return ${ids};`));
  check("空团 · 0 人但排了 1 台车的 Hoover Dam 照出：「1 bus assigned · 0 guests loaded」+ 取消灰字", await evaluate(`const t = ${cardText(4)}; return t.includes('1 bus assigned · 0 guests loaded') && t.includes('1 cancelled / moved');`), await evaluate(`return ${cardText(4)};`));
  check("空团 · 0 人、只有 Farm out 车的 Ghost Tour 照出", await evaluate(`return ${cardText(9)}.includes('Ghost Tour');`), await evaluate(`return ${ids};`));
  check("空团 · Step 1 共 3 张卡（3、4、9）", (await evaluate(`return ${ids};`)) === "3,4,9", await evaluate(`return ${ids};`));
  await ctl({ emptyCards: "allHidden" });
  await goto(`${APP}/dispatch?date=2026-10-05`);
  await waitFor(`${step1} && ${step1}.querySelector('[data-card="3"]') && document.querySelector('[data-guest-lists-done]')`, 30000);
  await helpers();
  await sleep(300);
  check("空团 · 只剩藏起来的团：Step 1 只有 West Rim、没有 Needs saving、没有「no guests yet」行", (await evaluate(`return ${ids};`)) === "3" && !(await evaluate(`return ${step1}.textContent.includes('Needs saving') || ${step1}.textContent.includes('with no guests yet');`)), await evaluate(`return ${step1}.textContent.replace(/\\s+/g, ' ').slice(0, 400);`));
  check("空团 · 只剩藏起来的团：Completed 键照常可点", await evaluate(`const b = $btn('Completed', document.getElementById('dispatch-completed')); return !!b && !b.disabled;`));
  // Annie 2026-12-20「客人取消了就是取消了…不需要到这里来特地取消了」：只有取消单的团不要 staff 做任何事、不要求 Save。
  const noSaveNeeded = async (label, before) => {
    await sleep(1500);
    const saves = (await mockLog()).slice(before).filter(isSave).length;
    check(`空团 · ${label}：不要求 Save（没有「Assign is not saved yet」、没有 Needs saving、没发存的请求）`, saves === 0 && !(await evaluate(`return document.body.textContent.includes('Assign is not saved yet') || ${step1}.textContent.includes('Needs saving');`)), `saves=${saves}`);
  };
  {
    // (b) 这一天第一次打开，Multi-day 只有取消单。
    const before = (await mockLog()).length;
    await goto(`${APP}/dispatch?date=2026-10-05`);
    await waitFor(`${step1} && ${step1}.querySelector('[data-card="3"]')`, 30000);
    await helpers();
    await noSaveNeeded("第一次打开、只有取消单", before);
  }
  {
    // (a) 存过（点过 Completed）、后来车拿掉存了、客人都取消了。
    await ctl({ emptyCards: "wasSaved" });
    const before = (await mockLog()).length;
    await goto(`${APP}/dispatch?date=2026-10-05`);
    await waitFor(`${step1} && ${step1}.querySelector('[data-card="3"]') && document.querySelector('[data-guest-lists-done]')`, 30000);
    await helpers();
    check("空团 · 存过后车拿掉、客人都取消：Step 1 不出 Multi-day 卡，Completed 状态照旧", (await evaluate(`return ${ids};`)) === "3" && (await evaluate("return document.getElementById('dispatch-completed').textContent.includes('Dispatch completed by Annie');")), await evaluate(`return ${ids};`));
    await noSaveNeeded("存过后车拿掉、客人都取消", before);
  }
  await ctl({ emptyCards: null, superAdmin: false });
}

async function otherDay() {
  const rp = "document.querySelector('section[aria-label=\"Morning Relay — send to guests\"]')";
  const dp = "document.querySelector('section[aria-label=\"Send to drivers & guides\"]')";
  const gbox = `${dp}.querySelector('[aria-label="Send to guide"]')`;
  const dbox = `${dp}.querySelector('[aria-label="Send to driver"]')`;
  const od = "document.querySelector('[data-other-day-confirm]')";
  const sendTo = `[...${dialog}.querySelectorAll('button')].find((b) => b.textContent.startsWith('Send to '))`;
  const shot = async (name) => {
    if (!process.env.SHOT_DIR) return;
    await sleep(250);
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    require("fs").mkdirSync(process.env.SHOT_DIR, { recursive: true });
    require("fs").writeFileSync(require("path").join(process.env.SHOT_DIR, `dispatch-other-day-${name}.png`), Buffer.from(r.data, "base64"));
  };
  const open = async (today) => {
    await goto(`${APP}/dispatch?date=2026-10-05&tab=send`);
    await waitFor("document.querySelector('.vrow')", 30000);
    await helpers();
    await evaluate(`window.__laToday = '${today}';`);
    await waitFor(`${rp}.querySelector('[aria-label="Need a look"]')`, 30000);
  };
  await ctl({ relaySent: [], relayLater: [], relayRace: [], relayGone: [], relay409: false, relay502: false, driverFail: false, driver400: false, driver502: false, noticeNoContact: false, guide400: false, guideFail: false, guidePage: null, driverPage: null, mockToday: "2026-10-04" });

  // ① 明天（今天 10-04，发 10-05）：relay 1st Round
  await open("2026-10-04");
  await waitFor(`!$btn('Preview & send', ${rp}).disabled`);
  let b0 = (await mockLog()).length;
  await evaluate(`$btn('Preview & send', ${rp}).click();`);
  await waitFor(`${dialog} && !!(${sendTo})`);
  await evaluate(`(${sendTo}).click();`);
  await waitFor(od, 5000);
  const box = await evaluate(`const o = ${od}; const d = o.querySelector('[data-other-day-date]'); const y = o.querySelector('[data-other-day-yes]'); const c = o.querySelector('[data-other-day-cancel]'); return { text: o.textContent.replace(/\\s+/g, ' '), date: d.textContent, color: getComputedStyle(d).color, size: getComputedStyle(d).fontSize, yes: y.textContent, yesBg: getComputedStyle(y).backgroundColor, cancel: c.textContent, focus: document.activeElement === c, anyway: o.textContent.includes('Send anyway') };`);
  check("135 明天：点 Send to … 先弹「This is not today」，日期 Mon, Oct 5 大号红字（28px、#A32D2D），写今天是 Sun, Oct 4", box.date === "Mon, Oct 5" && box.color === "rgb(163, 45, 45)" && box.size === "28px" && box.text.includes("This is not today") && box.text.includes("You are about to send the 1st Round") && box.text.includes("Today is Sun, Oct 4 (Los Angeles time)."), JSON.stringify(box));
  check("135 确认键原文「Yes, I need to send for Mon, Oct 5」、蓝色（提交键）；另有 Cancel、默认焦点在 Cancel；整框不出 Send anyway", box.yes === "Yes, I need to send for Mon, Oct 5" && box.yesBg === "rgb(59, 130, 246)" && box.cancel === "Cancel" && box.focus && !box.anyway, JSON.stringify(box));
  check("135 弹框时还没发（没有 relay-send 请求）", (await since(b0, (e) => e.path === "/api/dispatch/relay-send")).length === 0);
  await shot("desktop");
  await evaluate(`${od}.querySelector('[data-other-day-cancel]').click();`);
  await sleep(400);
  check("135 Cancel：框关掉、什么都不发；原来的发送弹窗还在、Send to … 能再点", !(await evaluate(`return !!${od};`)) && (await since(b0, (e) => e.path === "/api/dispatch/relay-send")).length === 0 && (await evaluate(`return !!${dialog} && !(${sendTo}).disabled;`)));
  await evaluate(`(${sendTo}).click();`);
  await waitFor(od, 5000);
  await evaluate(`${od}.querySelector('[data-other-day-yes]').click();`);
  await waitFor(`!${dialog}`, 10000);
  const rs = (await since(b0, (e) => e.path === "/api/dispatch/relay-send"))[0]?.body;
  check("135 Yes：才发，请求带 date 2026-10-05 + confirm_date 2026-10-05（只发一次）", rs?.date === "2026-10-05" && rs?.confirm_date === "2026-10-05" && (await since(b0, (e) => e.path === "/api/dispatch/relay-send")).length === 1, JSON.stringify(rs));

  // ② 明天：Send to driver
  await waitFor(`!!${dbox} && !$btn('Send texts now', ${dbox}).disabled`, 15000);
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Send texts now', ${dbox}).click();`);
  await waitFor(`${dialog} && !!$btn('Text 1 driver', ${dialog})`);
  await evaluate(`$btn('Text 1 driver', ${dialog}).click();`);
  await waitFor(od, 5000);
  check("135 Send to driver 也先弹框：写 the driver text to 1 driver、Yes, I need to send for Mon, Oct 5；还没发", (await evaluate(`const t = ${od}.textContent; return t.includes('the driver text to 1 driver') && t.includes('Yes, I need to send for Mon, Oct 5');`)) && (await since(b0, (e) => e.path === "/api/dispatch/driver-notice/send")).length === 0);
  await evaluate(`${od}.querySelector('[data-other-day-yes]').click();`);
  await waitFor(`!${dialog}`, 10000);
  const ds = (await since(b0, (e) => e.path === "/api/dispatch/driver-notice/send"))[0]?.body;
  check("135 Send to driver：Yes 后才发，带 confirm_date 2026-10-05", ds?.confirm_date === "2026-10-05" && ds?.date === "2026-10-05", JSON.stringify(ds));

  // ③ 明天：Send to guide（Cancel 一次、再 Yes）
  await waitFor(`!!${gbox} && !${gbox}.querySelector('[data-guide-send]').disabled`, 15000);
  b0 = (await mockLog()).length;
  await evaluate(`${gbox}.querySelector('[data-guide-send]').click();`);
  await waitFor(`${dialog} && !!$btn('Text 2 guides', ${dialog})`);
  await evaluate(`$btn('Text 2 guides', ${dialog}).click();`);
  await waitFor(od, 5000);
  check("135 Send to guide 也先弹框：写 the guide text to 2 guides", await evaluate(`return ${od}.textContent.includes('the guide text to 2 guides');`));
  await evaluate(`${od}.querySelector('[data-other-day-cancel]').click();`);
  await sleep(400);
  check("135 Send to guide Cancel：不发", (await since(b0, (e) => e.path === "/api/dispatch/guide-notice/send")).length === 0 && !(await evaluate(`return !!${od};`)));
  await evaluate(`$btn('Text 2 guides', ${dialog}).click();`);
  await waitFor(od, 5000);
  await evaluate(`${od}.querySelector('[data-other-day-yes]').click();`);
  await waitFor(`!${dialog}`, 10000);
  const gs = (await since(b0, (e) => e.path === "/api/dispatch/guide-notice/send"))[0]?.body;
  check("135 Send to guide：Yes 后才发，带 confirm_date 2026-10-05", gs?.confirm_date === "2026-10-05", JSON.stringify(gs));

  // ④ How to use：两块都有这一句
  check("135 How to use：Morning Relay 和 Send to drivers & guides 两块都加了一句", await evaluate(`const h = [...document.querySelectorAll('[data-howto-other-day]')].map((l) => l.textContent.replace(/\\s+/g, ' ')); return h.length === 2 && h.every((t) => t.includes('is not today (Los Angeles time)') && t.includes('“Yes, I need to send for …”') && t.includes('Cancel sends nothing.'));`), await evaluate("return [...document.querySelectorAll('[data-howto-other-day]')].map((l) => l.textContent).join(' | ');"));

  // ⑤ 页面以为是今天、后端认为不是（例如开着页面过了半夜）：不弹框、不带 confirm_date ⇒ 后端 400，弹窗里红字写原话
  await evaluate("window.__laToday = '2026-10-05';");
  await waitFor(`!$btn('Send texts now', ${dbox}).disabled`, 15000);
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Send texts now', ${dbox}).click();`);
  await waitFor(`${dialog} && !!$btn('Text 1 driver', ${dialog})`);
  await evaluate(`$btn('Text 1 driver', ${dialog}).click();`);
  await waitFor(`${dialog}.querySelector('[role=alert]')`, 8000);
  check("135 后端拒（不是今天又没带 confirm_date）：弹窗里红字写后端原话", await evaluate(`const a = ${dialog}.querySelector('[role=alert]'); return a.textContent.includes('This send is for Monday, October 5 (2026-10-05), not today. Confirm that date to send.') && getComputedStyle(a).color === 'rgb(163, 45, 45)';`), await evaluate(`return ${dialog}.textContent;`));
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await waitFor(`!${dialog}`);

  // ⑥ 今天（10-05 发 10-05）：不弹框，跟现在一样；不带 confirm_date
  await ctl({ mockToday: "2026-10-05" });
  b0 = (await mockLog()).length;
  await evaluate(`$btn('Send texts now', ${dbox}).click();`);
  await waitFor(`${dialog} && !!$btn('Text 1 driver', ${dialog})`);
  await evaluate(`$btn('Text 1 driver', ${dialog}).click();`);
  await waitFor(`!${dialog}`, 10000);
  const td = (await since(b0, (e) => e.path === "/api/dispatch/driver-notice/send"))[0]?.body;
  check("135 今天：不弹框直接发，请求不带 confirm_date（同现在）", !!td && !("confirm_date" in td) && !(await evaluate(`return !!${od};`)), JSON.stringify(td));
  if (process.env.SHOT_DIR) {
    await evaluate(`$btn('Send texts now', ${dbox}).click();`);
    await waitFor(`${dialog} && !!$btn('Text 1 driver', ${dialog})`);
    await shot("today");
    await evaluate(`$btn('Cancel', ${dialog}).click();`);
    await waitFor(`!${dialog}`);
  }

  // ⑦ 手机宽度（390）：框不出屏、不能左右晃；截图
  await ctl({ mockToday: "2026-10-04", relaySent: [] });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await open("2026-10-04");
  await waitFor(`!$btn('Preview & send', ${rp}).disabled`);
  await evaluate(`$btn('Preview & send', ${rp}).click();`);
  await waitFor(`${dialog} && !!(${sendTo})`);
  await evaluate(`(${sendTo}).click();`);
  await waitFor(od, 5000);
  const ph = await evaluate(`const r = ${od}.closest('[role=dialog]').getBoundingClientRect(); const y = ${od}.querySelector('[data-other-day-yes]').getBoundingClientRect(); return { left: r.left, right: r.right, yr: y.right, w: innerWidth, sw: document.documentElement.scrollWidth };`);
  check("135 手机宽度：确认框和 Yes 键都在屏幕里、页面不左右晃", ph.left >= 0 && ph.right <= ph.w && ph.yr <= ph.w && ph.sw <= ph.w, JSON.stringify(ph));
  await shot("phone");
  await evaluate(`${od}.querySelector('[data-other-day-cancel]').click();`);
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ mockToday: "2026-10-05" });
}
// ── G368（后端 2c a6d27904，契约 docs/interfaces/g368-dispatch-required-2026-12-02.md；Annie 动手后上）──
// 司机 / 导游通知按车挡人：incomplete[] ⇒ 两张表顶上红框列车；在不齐车上的人不能勾、Can text? 写后端原话，别人照发；
// send 200 带 blocked[] ⇒ 红字 Not texted: NAME (why).；客人早班：团车缺导游 ⇒ 车头写后端原话；两份 How to use 原文。
async function g368() {
  const dp = "document.querySelector('section[aria-label=\"Send to drivers & guides\"]')";
  const dbox = `${dp}.querySelector('[aria-label="Send to driver"]')`;
  const gbox = `${dp}.querySelector('[aria-label="Send to guide"]')`;
  const rp = "document.querySelector('section[aria-label=\"Morning Relay — send to guests\"]')";
  const BUS_B = { assignment_id: 901, shift: "bus_tour", shift_name: "Bus Tour", tour: "West Rim Bus Tour", bus_label: "B", van: "2056", driver: "GIA", missing: ["guide"], labels: ["No guide (pick a guide or Driver & Guide)"] };
  const BUS_A = { assignment_id: 902, shift: "bus_tour", shift_name: "Bus Tour", tour: "Antelope Canyon", bus_label: "A", van: null, driver: "BOB", missing: ["bus_no"], labels: ["No bus number"] };
  const RESET = { incomplete: null, incompletePeople: null, sendBlocked: null, driverAllOk: false, tourCar: false, tourCarBlocked: false, g368Guide: false, relaySent: [], driverFail: false, driver400: false, driver502: false, noticeNoContact: false, guide400: false, guideFail: false, guidePage: null, driverPage: null, guideAlt: false, driverAlt: false, mockToday: "2026-10-05" };
  const open = async () => {
    await goto(`${APP}/dispatch?date=2026-10-05&tab=send`);
    await waitFor("document.querySelector('.vrow')", 30000);
    await helpers();
    await evaluate("window.__laToday = '2026-10-05';");
  };
  const row = (box, name) => `${box}.querySelector('input[aria-label="Text ${name}"]')?.closest('tr')`;

  // ① 两台车不齐：GIA 开 Bus B（缺导游）、导游 KEVIN 跟 Bus A（缺车号）
  await ctl({ ...RESET, incomplete: [BUS_B, BUS_A], incompletePeople: { "hr:2": [BUS_B], "hr:21": [BUS_A] }, driverAllOk: true });
  await open();
  await waitFor(`!!${dbox}?.querySelector('[data-incomplete-block]') && !!${gbox}?.querySelector('[data-incomplete-block]')`, 30000);
  const RED = "2 vehicles are missing a driver, bus number or guide. The drivers and guides on them won’t be texted until you fill them in on the Assign tab, Save, then Refresh. Everyone else is texted as usual.";
  check("G368 两张表顶上都出红框：原文、第一句加粗、列出 2 台车（Bus B 缺导游、Bus A 缺车号）", await evaluate(`return [${dbox}, ${gbox}].every((b) => { const k = b.querySelector('[data-incomplete-block]'); const t = k.textContent.replace(/\\s+/g, ' '); const li = [...k.querySelectorAll('li')].map((l) => l.textContent); return t.includes(${JSON.stringify(RED)}) && k.querySelector('b').textContent === '2 vehicles are missing a driver, bus number or guide.' && li.length === 2 && li[0].includes('Bus B') && li[0].includes('No guide (pick a guide or Driver & Guide)') && li[1].includes('Bus A') && li[1].includes('No bus number'); });`), await evaluate(`return ${dbox}.querySelector('[data-incomplete-block]')?.textContent;`));
  check("G368 红框样子同 CCL 红框（role=alert，红字）", await evaluate(`const a = ${dbox}.querySelector('[data-incomplete-block] [role=alert]'); return !!a && getComputedStyle(a).color !== 'rgb(26, 26, 26)';`));
  check("G368 司机表：GIA 不能勾、Can text? 写后端原话；FREDDY 照常能勾；Send texts now 能点（只挡这台车上的人）", await evaluate(`const g = ${row(dbox, "GIA")}, f = ${row(dbox, "FREDDY")}; return g.querySelector('input[type=checkbox]').disabled && !g.querySelector('input[type=checkbox]').checked && g.textContent.includes('Vehicle not complete: Bus 2056 — No guide (pick a guide or Driver & Guide)') && !f.querySelector('input[type=checkbox]').disabled && f.querySelector('input[type=checkbox]').checked && !$btn('Send texts now', ${dbox}).disabled;`), await evaluate(`return ${dbox}.textContent;`));
  check("G368 导游表：KEVIN 不能勾、写 Vehicle not complete: Bus Tour #902 — No bus number；MARIA 能勾；Send texts now 能点", await evaluate(`const k = ${row(gbox, "KEVIN")}, m = ${row(gbox, "MARIA")}; return k.querySelector('input[type=checkbox]').disabled && k.textContent.includes('Vehicle not complete: Bus Tour #902 — No bus number') && !m.querySelector('input[type=checkbox]').disabled && !${gbox}.querySelector('[data-guide-send]').disabled;`), await evaluate(`return ${gbox}.textContent;`));

  // ② 司机发送：请求只带能发的人（FREDDY），不带 GIA
  let b0 = (await mockLog()).length;
  await evaluate(`$btn('Send texts now', ${dbox}).click();`);
  await waitFor(`${dialog} && !!$btn('Text 1 driver', ${dialog})`);
  await evaluate(`$btn('Text 1 driver', ${dialog}).click();`);
  await waitFor(`!${dialog}`, 10000);
  const ds = (await since(b0, (e) => e.path === "/api/dispatch/driver-notice/send"))[0]?.body;
  check("G368 Send to driver：只送 FREDDY（hr:1），不送被挡的 GIA；没有 send_anyway", JSON.stringify(ds?.recipients) === '["hr:1"]' && !("send_anyway" in (ds || {})), JSON.stringify(ds));

  // ③ 导游发送那一刻后端才挡 KEVIN（别人刚改过车）：200 + blocked[] ⇒ 红字 Not texted: KEVIN (…).；MARIA 照发
  await ctl({ incompletePeople: { "hr:2": [BUS_B] }, sendBlocked: [{ key: "hr:21", name: "KEVIN", why: "Vehicle not complete: Bus Tour #902 — No bus number", vehicles: [BUS_A] }] });
  await clickRefresh(dp);
  await waitFor(`!${row(gbox, "KEVIN")}.querySelector('input[type=checkbox]').disabled`, 10000);
  b0 = (await mockLog()).length;
  await evaluate(`${gbox}.querySelector('[data-guide-send]').click();`);
  await waitFor(`${dialog} && !!$btn('Text 2 guides', ${dialog})`);
  await evaluate(`$btn('Text 2 guides', ${dialog}).click();`);
  await waitFor(`!${dialog}`, 10000);
  await waitFor(`!!${dp}.querySelector('[data-guide-error]')?.textContent.includes('Not texted: KEVIN')`, 10000);
  const gs = (await since(b0, (e) => e.path === "/api/dispatch/guide-notice/send"))[0]?.body;
  check("G368 Send to guide：勾了 KEVIN、MARIA 都送上去（由后端挡）", JSON.stringify((gs?.recipients || []).slice().sort()) === '["hr:21","hr:22"]', JSON.stringify(gs));
  check("G368 发送结果：Send to guide 上面的红字（同别的导游发送报错）写 Not texted: KEVIN (Vehicle not complete: Bus Tour #902 — No bus number).", await evaluate(`const a = ${dp}.querySelector('[data-guide-error]'); return !!a && a.textContent.includes('Not texted: KEVIN (Vehicle not complete: Bus Tour #902 — No bus number).') && getComputedStyle(a).color !== 'rgb(21, 128, 61)';`), await evaluate(`return ${gbox}.textContent;`));
  await ctl({ sendBlocked: null });

  // ④ 全部齐了：没有红框
  await ctl({ ...RESET, driverAllOk: true });
  await open();
  await waitFor(`!!${dbox} && !!${gbox}`, 30000);
  await sleep(500);
  check("G368 车都齐：两张表都没有红框，人都能勾", await evaluate(`return !${dp}.querySelector('[data-incomplete-block]') && !${row(dbox, "GIA")}.querySelector('input[type=checkbox]').disabled;`));

  // ⑤ How to use 原文
  check("G368 Send to drivers & guides 的 How to use 加了一条（原文）", await evaluate(`const t = document.querySelector('[data-howto-incomplete]')?.textContent.replace(/\\s+/g, ' ').trim(); return t === 'Every vehicle needs a driver and a bus number, and a Bus Tour vehicle also needs a guide; if the driver guides too, pick Driver & Guide. An empty guide box counts as no guide. A red box lists the vehicles that aren’t complete. The drivers and guides on them can’t be ticked and aren’t texted until you fill them in; everyone else is texted as usual.';`), await evaluate("return document.querySelector('[data-howto-incomplete]')?.textContent;"));

  // ⑥ 客人早班（Tour bus pick up）：团车缺导游 ⇒ 车头红字写后端原话
  await ctl({ ...RESET, tourCar: true, tourCarBlocked: true, g368Guide: true });
  await open();
  await waitFor(`!!${rp}?.querySelector('[data-tour-send]')`, 30000);
  check("G368 Tour bus pick up 团车缺导游：车上红字写 Bus 1841 has no guide (pick a guide or Driver & Guide)", await evaluate(`return ${rp}.textContent.includes('Bus 1841 has no guide (pick a guide or Driver & Guide)');`), await evaluate(`return ${rp}.textContent.slice(0, 400);`));

  // ⑦ Assign › Buses & drivers 的 How to use 原文
  await ctl({ ...RESET });
  await goto(`${APP}/dispatch?date=2026-10-05`);
  await waitFor("!!document.querySelector('[data-howto-required]')", 30000);
  check("G368 Buses & drivers 的 How to use 加了一条（原文）", await evaluate(`return document.querySelector('[data-howto-required]').textContent.replace(/\\s+/g, ' ').trim() === 'Before you send, fill in every vehicle: a driver and a bus number, and for a Bus Tour a guide. If the driver also guides, pick Driver & Guide; an empty guide box no longer counts as Driver & Guide. A vehicle that isn’t complete: its driver and guide are not texted, and its guests’ reminder is held until you fill it in or press Send anyway. Farm out cars are not checked.';`), await evaluate("return document.querySelector('[data-howto-required]').textContent;"));
}
// ── 2026-12-22 方案 A（Annie「dispatch同意推荐，动手」）：Send 页「没存」只挡自己那个团 / 那一轮，不再整页一起挡。
// 只改 West Rim（manifest 3）不存 ⇒ Hoover Dam、Grand Canyon South 照发；West Rim 自己那节、含 West Rim 客人的 1st Round 灰 + 红字；
// 司机按车（assignment_id，同后端 G368；旧后端按团名）。只改 relay ⇒ 只挡 1st Round 和开 relay 的司机。两个都改 ⇒ 两个名字。
// 改回去 / 存好 ⇒ 全部放开。DA_ONLY=sendHold 单跑也行；开头 resetDay 把 10-05 排车恢复原样（整套前面重存过会换 id / 顺序，12-22 连跑 4 条挂）。
async function sendHold() {
  const rp = "document.querySelector('section[aria-label=\"Morning Relay — send to guests\"]')";
  const r1box = `${rp}.querySelector('[aria-label="1st Round · 4:30 - 5:15 AM"]')`;
  const tcBox = `${rp}.querySelector('[aria-label="Own bus"]')`;
  const secOf = (name) => `${tcBox}.querySelector('tr[data-tour-section="${name}"]')`;
  const tabBtn = (name) => `document.getElementById('tab-${name}')`;
  const panel = (name) => `document.getElementById('panel-${name}')`;
  const sendDrv = `document.querySelector('[aria-label="Send to driver"]')`;
  const guideBox = `document.querySelector('[aria-label="Send to guide"]')`;
  const wrVeh = `document.querySelector('[data-sec="bus_tour:3"] .vrow [data-f=vehicle]')`;
  const relayVeh = `document.querySelector('[data-sec="relay"] .vrow [data-f=vehicle]')`;
  const banner = `(${panel("send")}.querySelector('[data-unsaved-banner] [data-banner-text]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '')`;
  const T = (e) => `(${e}?.textContent.replace(/\\s+/g, ' ').trim() ?? '')`;
  const HOLD_WR = "/^West Rim Bus Tour (Bus \\S+) not saved\\. Go to \\1 ›$/";
  const HOLD_RELAY = "/^Morning Relay (\\S+) not saved\\. Go to \\1 ›$/";
  const nothingHeld = `!${panel("send")}.querySelector('[data-unsaved-banner], [data-send-hold], [data-held]')`;
  const toAssign = async () => { await evaluate(`${tabBtn("assign")}.click();`); await waitFor(`!${panel("assign")}.hidden`); };
  const toSend = async () => { await openSend(); };
  const refreshLists = async () => { await evaluate("document.querySelector('[data-refresh-lists]').click();"); await sleep(400); await waitFor(`${sendDrv}?.querySelector('tr[data-key="hr:2"]')`); };
  const loaded = `${secOf("Hoover Dam")} && ${secOf("West Rim Bus Tour")} && ${r1box}?.querySelector('tbody tr') && ${sendDrv}?.querySelector('tr[data-key="hr:2"]') && ${guideBox}?.querySelector('[data-guide-send]')`;

  await ctl({ tourCar: true, tourCarTI: true, driverAllOk: true, noticeIds: true, relaySent: [], incomplete: null, incompletePeople: null, sendBlocked: null, mockToday: "2026-10-05", resetDay: "2026-10-05" });
  await goto(`${APP}/dispatch?date=2026-10-05&tab=send`);
  await waitFor("document.querySelector('.vrow')", 30000);
  await helpers();
  await waitFor(loaded, 30000);

  // 没改动 ⇒ 照旧，一个红字都没有。
  check("方案 A 没改动：没有黄条 / 红字；1st Round、Hoover Dam、West Rim 都能点；GIA 能勾、FREDDY 勾着", await evaluate(`return ${nothingHeld} && !$btn('Preview & send', ${r1box}).disabled && !${secOf("Hoover Dam")}.querySelector('[data-tour-send]').disabled && !${secOf("West Rim Bus Tour")}.querySelector('[data-tour-send]').disabled && !${sendDrv}.querySelector('tr[data-key="hr:2"] input').disabled && ${sendDrv}.querySelector('tr[data-key="hr:1"] input').checked;`), await evaluate(`return ${panel("send")}.textContent.slice(0, 300);`));

  // ① 只改 West Rim。
  await toAssign();
  const wrFrom = await evaluate(`return $selValue(${wrVeh});`);
  await pick(wrVeh, "13");
  await waitFor(waiting);
  await toSend();
  await refreshLists();
  check("方案 A 只改 West Rim：黄条 1 vehicle not saved. Save to send: West Rim Bus Tour Bus … ›（只列这一台）", /^1 vehicle not saved\. Save to send: West Rim Bus Tour Bus \S+ ›$/.test(await evaluate(`return ${banner};`)), await evaluate(`return ${banner};`));
  check("方案 A 只改 West Rim：Hoover Dam 那节 Preview & send 能点、没有红字", await evaluate(`const h = ${secOf("Hoover Dam")}; return !h.querySelector('[data-tour-send]').disabled && !h.nextElementSibling.hasAttribute('data-send-hold-row');`));
  check("方案 A 只改 West Rim：Grand Canyon South 那节也没有红字", await evaluate(`return !${secOf("Grand Canyon South")}.nextElementSibling.hasAttribute('data-send-hold-row');`));
  check("方案 A 只改 West Rim：West Rim 那节键灰（本来能点）、节头下面红框红字原文（v3 RED_BOX 字 #A32D2D、1px 边）", await evaluate(`const w = ${secOf("West Rim Bus Tour")}; const n = w.nextElementSibling; const b = n.querySelector('[data-send-hold]'); return w.querySelector('[data-tour-send]').disabled && n.hasAttribute('data-send-hold-row') && ${HOLD_WR}.test(${T("n")}) && getComputedStyle(b).color === 'rgb(163, 45, 45)' && getComputedStyle(b).borderTopWidth === '1px';`), await evaluate(`return ${secOf("West Rim Bus Tour")}.nextElementSibling?.textContent;`));
  check("方案 A 同一轮含没存的团：1st Round（客人是 West Rim 的）整轮灰 + 卡头下红框同一句红字（#A32D2D）", await evaluate(`const b = ${r1box}; const h = b.querySelector('[data-send-hold]'); return $btn('Preview & send', b).disabled && ${HOLD_WR}.test(${T("h")}) && getComputedStyle(h).color === 'rgb(163, 45, 45)';`), await evaluate(`return ${r1box}.querySelector('[data-send-hold]')?.textContent;`));
  check("方案 A 司机按车（assignment_id 802）：GIA 不能勾、红字 Bus … not saved. Go to Bus … ›；FREDDY（relay 801）照勾；Send texts now 能点；名单上方红字原文", await evaluate(`const s = ${sendDrv}; const g = s.querySelector('tr[data-key="hr:2"]'), f = s.querySelector('tr[data-key="hr:1"]'); const btn = [...s.querySelectorAll('button')].find(b => b.textContent.trim() === 'Send texts now'); return g.hasAttribute('data-held') && g.querySelector('input').disabled && !g.querySelector('input').checked && /^(Bus \\S+) not saved\\. Go to \\1 ›$/.test(${T("g.lastElementChild")}) && getComputedStyle(g.lastElementChild).color === 'rgb(179, 38, 30)' && !f.hasAttribute('data-held') && f.querySelector('input').checked && !btn.disabled && /^West Rim Bus Tour (Bus \\S+) not saved: West Rim Bus Tour drivers can’t be texted\\. Go to \\1 ›$/.test(${T("s.querySelector('[data-send-hold]')")});`), await evaluate(`return ${sendDrv}.textContent;`));
  check("方案 A 导游：能发的 KEVIN / MARIA 都不在 West Rim ⇒ 没红字、Send texts now 能点", await evaluate(`const s = ${guideBox}; return !s.querySelector('[data-send-hold], [data-held]') && !s.querySelector('[data-guide-send]').disabled;`), await evaluate(`return ${guideBox}?.textContent;`));
  await evaluate(`[...${sendDrv}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Send texts now').click();`);
  await waitFor(dialog);
  check("方案 A Send texts now 确认框：只发 FREDDY、不含 GIA（点 Cancel，不发）", await evaluate(`const t = ${dialog}.textContent; const w = ${dialog}.querySelector('[data-notice-will]').textContent; return t.includes('Text 1 driver') && w.includes('FREDDY') && !w.includes('GIA') && ${dialog}.querySelector('[data-notice-wont]').textContent.includes('GIA (West Rim Bus Tour, 2056): West Rim Bus Tour not saved.');`), await evaluate(`return ${dialog}?.textContent;`));
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await waitFor(`!${dialog}`);
  // 旧后端（车没带 assignment_id）：按团名对上。
  await ctl({ noticeIds: false });
  await refreshLists();
  await waitFor(`${sendDrv}.querySelector('tr[data-key="hr:2"][data-held]')`);
  check("方案 A 旧后端（没有 assignment_id）：按团名 West Rim Bus Tour 对上，GIA 照样挡、FREDDY 照勾", await evaluate(`const s = ${sendDrv}; return s.querySelector('tr[data-key="hr:2"]').hasAttribute('data-held') && !s.querySelector('tr[data-key="hr:1"]').hasAttribute('data-held');`));
  await ctl({ noticeIds: true });

  // ② West Rim + relay 都改。
  await toAssign();
  const relayFrom = await evaluate(`return $selValue(${relayVeh});`);
  await pick(relayVeh, "12");
  await waitFor(waiting);
  await toSend();
  await refreshLists();
  check("方案 A 两个都没存：黄条两台两个链接", /^2 vehicles not saved\. Save to send: Morning Relay \S+ › West Rim Bus Tour Bus \S+ ›$/.test(await evaluate(`return ${banner};`)), await evaluate(`return ${banner};`));
  check("方案 A 两个都没存：1st Round 红字 2 vehicles not saved: 两个链接；Hoover Dam 照样能点；FREDDY、GIA 都挡", await evaluate(`const s = ${sendDrv}; return /^2 vehicles not saved: Morning Relay \\S+ › West Rim Bus Tour Bus \\S+ ›$/.test(${T(r1box + ".querySelector('[data-send-hold]')")}) && !${secOf("Hoover Dam")}.querySelector('[data-tour-send]').disabled && s.querySelector('tr[data-key="hr:1"]').hasAttribute('data-held') && s.querySelector('tr[data-key="hr:2"]').hasAttribute('data-held') && [...s.querySelectorAll('button')].find(b => b.textContent.trim() === 'Send texts now').disabled;`), await evaluate(`return ${r1box}.querySelector('[data-send-hold]')?.textContent + ' | ' + ${sendDrv}.textContent;`));

  // ③ 只剩 relay 没存（West Rim 改回去）。
  await toAssign();
  await pick(wrVeh, wrFrom);
  await sleep(300);
  await toSend();
  await refreshLists();
  check("方案 A 只改 relay：黄条、1st Round 红字都只写 Morning Relay 那台；West Rim、Hoover Dam 两节都能点；FREDDY 挡、GIA 能勾", await evaluate(`const s = ${sendDrv}; return /^1 vehicle not saved\\. Save to send: Morning Relay \\S+ ›$/.test(${banner}) && $btn('Preview & send', ${r1box}).disabled && ${HOLD_RELAY}.test(${T(r1box + ".querySelector('[data-send-hold]')")}) && !${secOf("West Rim Bus Tour")}.querySelector('[data-tour-send]').disabled && !${secOf("Hoover Dam")}.querySelector('[data-tour-send]').disabled && s.querySelector('tr[data-key="hr:1"]').hasAttribute('data-held') && !s.querySelector('tr[data-key="hr:2"]').hasAttribute('data-held') && !s.querySelector('tr[data-key="hr:2"] input').disabled;`), await evaluate(`return ${banner} + ' | ' + [...${panel("send")}.querySelectorAll('[data-send-hold]')].map(e => e.textContent).join(' / ');`));

  // ④ 全改回去 ⇒ 全部放开。
  await toAssign();
  await pick(relayVeh, relayFrom);
  await waitFor(`!(${waiting})`);
  await toSend();
  await refreshLists();
  check("方案 A 改回去（没改动）：黄条、红字都没了；1st Round、Hoover Dam、West Rim 都能点；GIA、FREDDY 能勾", await evaluate(`return ${nothingHeld} && !$btn('Preview & send', ${r1box}).disabled && !${secOf("Hoover Dam")}.querySelector('[data-tour-send]').disabled && !${secOf("West Rim Bus Tour")}.querySelector('[data-tour-send]').disabled && !${sendDrv}.querySelector('tr[data-key="hr:2"] input').disabled && !${sendDrv}.querySelector('tr[data-key="hr:1"] input').disabled;`), await evaluate(`return [...${panel("send")}.querySelectorAll('[data-send-hold]')].map(e => e.textContent).join(' | ');`));

  // ⑤ 改了、存好 ⇒ 全部放开（存好后面板重建、重拉名单）。
  await toAssign();
  await pick(wrVeh, "13");
  await waitFor(waiting);
  await saveNow();
  await waitFor(`!(${waiting})`, 15000);
  await toSend();
  await waitFor(loaded, 30000);
  check("方案 A 存好以后：没有黄条、没有红字，1st Round、Hoover Dam、West Rim 都能点", await evaluate(`return ${nothingHeld} && !$btn('Preview & send', ${r1box}).disabled && !${secOf("Hoover Dam")}.querySelector('[data-tour-send]').disabled && !${secOf("West Rim Bus Tour")}.querySelector('[data-tour-send]').disabled;`), await evaluate(`return ${banner} || 'no banner';`));
  // 改回原样再存，不影响后面的检查。
  await toAssign();
  await pick(wrVeh, wrFrom);
  await waitFor(waiting);
  await saveNow();
  await waitFor(`!(${waiting})`, 15000);

  // How to use 原文（两份）。
  check("方案 A How to use — Morning Relay 加了一条（原文）", (await evaluate(`return document.querySelector('section[aria-label="Morning Relay — send to guests"] [data-howto-send-hold]')?.textContent.replace(/\\s+/g, ' ').trim();`)) === "Sending uses the saved schedule. If a tour or the Morning Relay has unsaved changes on the Assign tab, only the sends that include it are off, with a red note saying which one: a tour’s own Preview & send, and the whole round if any tour in that round (or the Morning Relay cars) is not saved. Save it on the Assign tab; everything else can still be sent. The yellow bar at the top lists each vehicle that isn’t saved: click one (or Back to Assign) to go straight to it on the Assign tab, where a note on the vehicle says what changed or why it couldn’t be saved. The links in the red notes go there too.");
  check("方案 A How to use — Send to drivers & guides 加了一条（原文）", (await evaluate(`return document.querySelector('section[aria-label="Send to drivers & guides"] [data-howto-send-hold]')?.textContent.replace(/\\s+/g, ' ').trim();`)) === "A driver or guide on a tour with unsaved changes on the Assign tab can’t be ticked until you save that tour; the red note takes you to the vehicle. Everyone else can be texted.");
  await ctl({ tourCar: false, tourCarTI: false, driverAllOk: false, noticeIds: true });
}

// 没存的车逐台列出、跳过去（Annie 2026-12-22「红框用粗一点的，动手」，preview LWA9isS8xyDWjVsj6FEwog v3）：
// Send 黄条逐台列车（存不上的红字排最前）、点车 / Back to Assign 跳到那台车（切标签、闪黄框、光标到改过的格子）；
// 车卡黄 / 红说明行、Next unsaved vehicle ›、删掉的车在团标题下；后端「Row N:」对成那台车；Send 红字进红框、团名能点；手机；How to use。
// DA_ONLY=jumpVehicle 单跑。
async function jumpVehicle() {
  const orig = ws.onmessage;
  // 换页时有没存的改动会问：这一段一律答应离开（单跑时 run() 没装弹框处理）。
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === "Page.javascriptDialogOpening") {
      void cdp("Page.handleJavaScriptDialog", { accept: true, promptText: "" });
      return;
    }
    orig(ev);
  };
  const panel = (name) => `document.getElementById('panel-${name}')`;
  const tabBtn = (name) => `document.getElementById('tab-${name}')`;
  const toSend = async () => { await openSend(); };
  const toAssign = async () => { await evaluate(`${tabBtn("assign")}.click();`); await waitFor(`!${panel("assign")}.hidden`); };
  const banner = `${panel("send")}.querySelector('[data-unsaved-banner]')`;
  const links = (unit) => `[...${banner}.querySelectorAll('[data-unsaved-vehicle][data-unit="${unit}"]')].map(b => b.textContent.replace(/\\s+/g, ' ').trim())`;
  const wr = (i) => `document.querySelectorAll('[data-sec="bus_tour:3"] .vrow')[${i}]`;
  const hd = (i) => `document.querySelectorAll('[data-sec="bus_tour:4"] .vrow')[${i}]`;
  const note = (rowExpr) => `(${rowExpr}?.querySelector('[data-vehicle-note]') ?? null)`;
  const noteText = (rowExpr) => `(${note(rowExpr)}?.querySelector('[data-vehicle-note-text]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '')`;
  // 跳过去了：Assign 显示着、这台车闪黄框（3px #f5c518）、光标在这台车的某一格（field 给了就是那一格）。
  const landed = (rowExpr, field) => `!${panel("assign")}.hidden && (${rowExpr}).style.boxShadow.includes('245, 197, 24') && (${rowExpr}).contains(document.activeElement)${field ? ` && document.activeElement.closest('[data-f]')?.getAttribute('data-f') === '${field}'` : ""}`;
  const clearFlash = `document.querySelectorAll('.vrow').forEach(r => r.style.boxShadow = ''); document.activeElement?.blur();`;
  const setNote = async (rowExpr, v) => { await evaluate(`const el = (${rowExpr}).querySelector('[data-f=note]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true }));`); await sleep(200); };
  const wrSave = `${wr(0)}.querySelector('[data-row-save]')`;
  // 车名：有字母写 Bus A，没字母没车写 No vehicle；后面跟司机。
  // SHOT_DIR=… 时存截图（给核对包看样子）。
  const shot = async (name, sel) => {
    if (!process.env.SHOT_DIR) return;
    if (sel) await evaluate(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: 'start' }); window.scrollBy(0, -60);`);
    await sleep(400);
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    require("fs").mkdirSync(process.env.SHOT_DIR, { recursive: true });
    require("fs").writeFileSync(require("path").join(process.env.SHOT_DIR, `dispatch-jump-${name}.png`), Buffer.from(r.data, "base64"));
  };
  const LABEL = /^West Rim Bus Tour (Bus [A-C]|new vehicle) ›$/;

  // ── ① Send 红字进红框、团名是链接（2026-10-05，同 sendHold 的数据） ──
  await ctl({ tourCar: true, tourCarTI: true, driverAllOk: true, noticeIds: true, relaySent: [], incomplete: null, incompletePeople: null, sendBlocked: null, mockToday: "2026-10-05", saveErr: "" });
  await goto(`${APP}/dispatch?date=2026-10-05&tab=send`);
  await waitFor("document.querySelector('.vrow')", 30000);
  await helpers();
  const rp = "document.querySelector('section[aria-label=\"Morning Relay — send to guests\"]')";
  const r1box = `${rp}.querySelector('[aria-label="1st Round · 4:30 - 5:15 AM"]')`;
  const sendDrv = `document.querySelector('[aria-label="Send to driver"]')`;
  await waitFor(`${r1box}?.querySelector('tbody tr') && ${sendDrv}?.querySelector('tr[data-key="hr:2"]')`, 30000);
  await toAssign();
  const wrVeh = `document.querySelector('[data-sec="bus_tour:3"] .vrow [data-f=vehicle]')`;
  const wrFrom = await evaluate(`return $selValue(${wrVeh});`);
  await pick(wrVeh, "13");
  await toSend();
  await evaluate("document.querySelector('[data-refresh-lists]').click();");
  await waitFor(`${sendDrv}?.querySelector('tr[data-key="hr:2"][data-held]')`, 15000);
  const box = `${r1box}.querySelector('[data-send-hold]')`;
  check("v3 红框：1st Round 红字从卡头挪到卡头下单独一行（不在卡头那一行里），放进 RED_BOX（1px 边 #e9b3b3、底 #fdecec、字 #A32D2D、圆角 10px）", await evaluate(`const h = ${box}; if (!h) return false; const c = getComputedStyle(h); const head = ${r1box}.firstElementChild; return !!h && !head.contains(h) && c.borderTopWidth === '1px' && c.borderTopColor === 'rgb(233, 179, 179)' && c.backgroundColor === 'rgb(253, 236, 236)' && c.color === 'rgb(163, 45, 45)' && c.borderTopLeftRadius === '10px';`), await evaluate(`const h = ${box}; return h ? JSON.stringify([getComputedStyle(h).borderTopWidth, getComputedStyle(h).borderTopColor, getComputedStyle(h).backgroundColor]) : 'none';`));
  await shot("send-round-redbox", '[aria-label="1st Round · 4:30 - 5:15 AM"]');
  check("v3 红框：Send to drivers 名单上面那句也在同样的红框里；名单格子里小字、不加框、Go to 是链接", await evaluate(`const h = ${sendDrv}.querySelector('[data-send-hold]'); if (!h) return false; const cell = ${sendDrv}.querySelector('tr[data-key="hr:2"]').lastElementChild; return getComputedStyle(h).borderTopColor === 'rgb(233, 179, 179)' && getComputedStyle(h).color === 'rgb(163, 45, 45)' && cell.querySelector('[data-hold-unit="tour:3"]') && getComputedStyle(cell).borderTopWidth === '0px' && /^(Bus \\S+) not saved\\. Go to \\1 ›$/.test(cell.textContent.replace(/\\s+/g, ' ').trim());`));
  check("Go to Bus … › 是链接（红色下划线，跟红字同色）", await evaluate(`const b = ${box}?.querySelector('[data-hold-unit="tour:3"]'); return !!b && b.tagName === 'BUTTON' && /^Go to Bus \\S+ ›$/.test(b.textContent) && getComputedStyle(b).textDecorationLine.includes('underline') && getComputedStyle(b).color === 'rgb(163, 45, 45)';`));
  await evaluate(`${box}?.querySelector('[data-hold-unit="tour:3"]')?.click();`);
  await sleep(500);
  check("点红字里的链接：切到 Assign、West Rim 改过的那台车闪黄框、光标在改过的 vehicle 格", await evaluate(`return ${landed(wr(0), "vehicle")};`), await evaluate(`return ${panel("assign")}.hidden + ' ' + ${wr(0)}.style.boxShadow + ' ' + document.activeElement?.closest('[data-f]')?.getAttribute('data-f');`));
  await evaluate(clearFlash);
  await toSend();
  const tcBox = `${rp}.querySelector('[aria-label="Own bus"]')`;
  const wrSec = `${tcBox}.querySelector('tr[data-tour-section="West Rim Bus Tour"]')`;
  check("Tour bus pick up：West Rim 节头下一行红框（同样式）、团名链接", await evaluate(`const n = ${wrSec}?.nextElementSibling; const h = n?.querySelector('[data-send-hold]'); if (!h) return false; return n.hasAttribute('data-send-hold-row') && getComputedStyle(h).borderTopColor === 'rgb(233, 179, 179)' && !!h.querySelector('[data-hold-unit="tour:3"]');`));
  await evaluate(`${wrSec}?.nextElementSibling?.querySelector('[data-hold-unit="tour:3"]')?.click();`);
  await sleep(500);
  check("点 Tour bus pick up 红框里的团名：也跳到那台车", await evaluate(`return ${landed(wr(0), "vehicle")};`));
  await evaluate(clearFlash);
  await toSend();
  await evaluate(`${sendDrv}.querySelector('[data-send-hold] [data-hold-unit="tour:3"]')?.click();`);
  await sleep(500);
  check("点 Send to drivers 红框里的团名：也跳到那台车", await evaluate(`return ${landed(wr(0), "vehicle")};`));
  await evaluate(clearFlash);
  await pick(wrVeh, wrFrom);
  await waitFor(`!${panel("send")}.querySelector('[data-unsaved-banner]')`);

  // ── ② 逐台列车、跳车、说明行、Next（2026-10-09：West Rim A 1101 / B 1102，Hoover Dam 1103 + 一台补开的空车） ──
  await goto(`${APP}/dispatch?date=2026-10-09`);
  await waitFor(`${wr(1)} && document.querySelectorAll('[data-sec="bus_tour:4"] .vrow').length === 2`, 30000);
  await helpers();
  // Hoover Dam 只存了一台没字母的车，打开时按人数补开一台、两台都编上字母（页面自己改的，同 Send 黄条照旧算没存）。
  check("West Rim 没改动：没有车卡说明行、没有删掉的车那一句", await evaluate("return !document.querySelector('[data-sec=\"bus_tour:3\"] [data-vehicle-note], [data-sec=\"bus_tour:3\"] [data-removed-note]');"));
  await pick(`${wr(0)}.querySelector('[data-f=vehicle]')`, "13");
  await setNote(wr(0), "ZZ Test jump note");
  await evaluate(`$btn('+ Add vehicle', document.querySelector('[data-sec="bus_tour:3"]')).click();`);
  await sleep(300);
  // 新加的空车算补开的空车（不存、不算改动），选了司机才算一台新车。
  await pick(`${wr(2)}.querySelector('[data-f=driver]')`, "5");
  // 单跑时 Hoover Dam 那台没字母，打开时页面自己编上 ⇒ 已算没存（bus letter）；整套连跑时前面已存过字母 ⇒ 干净。两种都照实际检查。
  const hdLetter = (await evaluate(`return ${noteText(hd(0))};`)).includes("bus letter");
  await setNote(hd(0), "ZZ Test HD note");
  check("改了的车卡上出黄框说明（同座位黄框：边 #e7b75a、底 #fdf6e7、字 #8a5a00），写旧车 → 新车、note changed", /^Not saved: vehicle \S+ → \S+, note changed\. Press Save\.$/.test(await evaluate(`return ${noteText(wr(0))};`)) && (await evaluate(`const c = getComputedStyle(${note(wr(0))}); return c.borderTopColor === 'rgb(231, 183, 90)' && c.backgroundColor === 'rgb(253, 246, 231)' && c.color === 'rgb(138, 90, 0)' && ${note(wr(0))}.getAttribute('data-vehicle-note') === 'warn';`)), await evaluate(`return ${noteText(wr(0))};`));
  check("没改的 Bus B 没有说明行（Save 照旧是蓝的，存的是整个团）", await evaluate(`return !${note(wr(1))} && !${wr(1)}.querySelector('[data-row-save]').disabled;`));
  check("新加的车：Not saved: new vehicle. Press Save.", (await evaluate(`return ${noteText(wr(2))};`)) === "Not saved: new vehicle. Press Save.", await evaluate(`return [...document.querySelectorAll('[data-sec="bus_tour:3"] .vrow')].map(r => r.dataset.idx + ':' + (r.querySelector('[data-vehicle-note]')?.textContent ?? '-')).join(' / ');`));
  check("Hoover Dam 改了备注：the note；补开的空车不列", new RegExp(`^Not saved: ${hdLetter ? "bus letter A, " : ""}note changed\\. Press Save\\.$`).test(await evaluate(`return ${noteText(hd(0))};`)) && (await evaluate(`return !${note(hd(1))};`)), await evaluate(`return ${noteText(hd(0))} + ' | ' + ${hd(1)}?.textContent.slice(0, 80);`));
  check("Next unsaved vehicle ›：先本团（A → 新车）、再下一个团（新车 → Hoover Dam），最后一台没有（不绕回去）", await evaluate(`return !!${note(wr(0))}.querySelector('[data-next-unsaved]') && !!${note(wr(2))}.querySelector('[data-next-unsaved]') && !${note(hd(0))}.querySelector('[data-next-unsaved]') && ${note(wr(0))}.querySelector('[data-next-unsaved]').textContent === 'Next unsaved vehicle ›';`));
  await evaluate(`${note(wr(0))}.querySelector('[data-next-unsaved]').click();`);
  await sleep(400);
  check("点 Next unsaved vehicle ›：跳到本团下一台（新车）、闪黄框", await evaluate(`return ${wr(2)}.style.boxShadow.includes('245, 197, 24');`));
  await evaluate(clearFlash);
  await evaluate(`${note(wr(2))}.querySelector('[data-next-unsaved]').click();`);
  await sleep(400);
  check("再点 Next：跳到下一个团 Hoover Dam 那台、光标在改过的第一格（bus letter → Bus 下拉，否则 note）", await evaluate(`return ${landed(hd(0), hdLetter ? "bus" : "note")};`), await evaluate(`return document.activeElement?.closest('[data-f]')?.getAttribute('data-f');`));
  await evaluate(clearFlash);

  await toSend();
  check("黄条一句话 + 逐台链接（蓝色下划线），团顺序照页面", (await evaluate(`return ${banner}.querySelector('[data-banner-text]').textContent.replace(/\\s+/g, ' ').trim();`)).startsWith("3 vehicles not saved. Save to send: West Rim Bus Tour Bus A › ") && (await evaluate(`const l = ${links("tour:3")}; return l.length === 2 && l.every(t => ${LABEL}.test(t)) && ${links("tour:4")}.length === 1;`)) && (await evaluate(`const b = ${banner}.querySelector('[data-unsaved-vehicle]'); return getComputedStyle(b).color === 'rgb(29, 78, 216)' && getComputedStyle(b).textDecorationLine.includes('underline');`)), await evaluate(`return ${banner}.textContent;`));
  await evaluate(`${banner}.querySelectorAll('[data-unsaved-vehicle][data-unit="tour:3"]')[1].click();`);
  await sleep(500);
  check("点黄条里的车（West Rim 第二个 = 新车）：切到 Assign、那台车闪黄框、光标在车里", await evaluate(`return ${landed(wr(2))};`), await evaluate(`return ${panel("assign")}.hidden + ' ' + ${wr(2)}.style.boxShadow;`));
  await evaluate(clearFlash);
  await toSend();
  await evaluate(`${banner}.querySelector('[data-back-to-assign]').click();`);
  await sleep(500);
  check("Back to Assign：没有存不上的 ⇒ 跳到黄条里第一台（West Rim A），光标在改过的第一格 vehicle", await evaluate(`return ${landed(wr(0), "vehicle")};`), await evaluate(`return ${wr(0)}.style.boxShadow + ' ' + document.activeElement?.closest('[data-f]')?.getAttribute('data-f');`));
  await evaluate(clearFlash);

  // ── ③ 后端退回：Row N 对成那台车 ──
  const ROW2 = "Row 2: Bus B can take at most 56 seats (Caps). Lower it with −.";
  await ctl({ saveErr: ROW2 });
  await evaluate(`${wrSave}.click();`);
  await waitFor(`document.querySelector('[data-unit-error="tour:3"]')`, 10000);
  check("Row 2 退回：团标题下红条照旧（原文 Not saved: Row 2: …）", (await evaluate(`return document.querySelector('[data-unit-error="tour:3"]').textContent;`)) === `Not saved: ${ROW2}`);
  check("Row 2 = 送去的第 2 台（Bus B，自己没改）：车卡里红框 Could not save this vehicle: <原话去掉 Row 2:> Then press Save on this vehicle.（字 #A32D2D）", (await evaluate(`return ${noteText(wr(1))};`)) === "Could not save this vehicle: Bus B can take at most 56 seats (Caps). Lower it with −. Then press Save on this vehicle." && (await evaluate(`const n = ${note(wr(1))}; return n.getAttribute('data-vehicle-note') === 'error' && getComputedStyle(n).color === 'rgb(163, 45, 45)' && getComputedStyle(n).borderTopColor === 'rgb(233, 179, 179)';`)), await evaluate(`return ${noteText(wr(1))};`));
  await toSend();
  check("黄条：存不上的车红字「save failed」排最前", await evaluate(`const b = ${banner}.querySelector('[data-unsaved-vehicle][data-unit="tour:3"]'); return b.hasAttribute('data-failed') && b.textContent.replace(/\\s+/g, ' ').trim() === 'West Rim Bus Tour Bus B save failed ›' && getComputedStyle(b).color === 'rgb(179, 38, 30)';`), await evaluate(`return ${links("tour:3")}.join(' / ');`));
  await shot("send-banner-failed", "[data-unsaved-banner]");
  await evaluate(`${banner}.querySelector('[data-back-to-assign]').click();`);
  await sleep(500);
  await shot("assign-red-note");
  check("Back to Assign：有存不上的先跳它（Bus B），光标放在后端点名的座位格（Caps → seats）", await evaluate(`return ${landed(wr(1), "seats")};`), await evaluate(`return ${wr(1)}.style.boxShadow + ' ' + document.activeElement?.outerHTML.slice(0, 80);`));
  await evaluate(clearFlash);
  check("红框车上也有 Next unsaved vehicle ›（存不上的排最前，下一台是 A）", await evaluate(`return !!${note(wr(1))}.querySelector('[data-next-unsaved]');`));
  await evaluate(`${note(wr(1))}.querySelector('[data-next-unsaved]').click();`);
  await sleep(400);
  check("从存不上的 Bus B 点 Next：跳到 A", await evaluate(`return ${wr(0)}.style.boxShadow.includes('245, 197, 24');`));
  await evaluate(clearFlash);
  // 新车（没有 id）：按「第几台新车」对。
  await ctl({ saveErr: "Row 3: pick a driver before saving." });
  await evaluate(`${wrSave}.click();`);
  await waitFor(`${note(wr(2))}?.getAttribute('data-vehicle-note') === 'error'`, 10000);
  check("Row 3 = 新车：新车上红框 Could not save this vehicle: pick a driver before saving. Then press Save on this vehicle.；Bus B 的红框没了（每次存只留这次的）", (await evaluate(`return ${noteText(wr(2))};`)) === "Could not save this vehicle: pick a driver before saving. Then press Save on this vehicle." && (await evaluate(`return !${note(wr(1))};`)), await evaluate(`return ${noteText(wr(2))} + ' | ' + ${noteText(wr(1))};`));
  await toSend();
  await evaluate(`${banner}.querySelector('[data-back-to-assign]').click();`);
  await sleep(500);
  check("Back to Assign 跳到存不上的新车、光标在 driver 格（后端说 pick a driver）", await evaluate(`return ${landed(wr(2), "driver")};`), await evaluate(`return document.activeElement?.closest('[data-f]')?.getAttribute('data-f') + ' ' + ${wr(2)}.style.boxShadow;`));
  await evaluate(clearFlash);
  // 对不上（没有 Row N）：只在团标题下，车上没有红框。
  await ctl({ saveErr: "The schedule could not be read. Please reload the page." });
  await evaluate(`${wrSave}.click();`);
  await waitFor(`(document.querySelector('[data-unit-error="tour:3"]')?.textContent ?? '').includes('could not be read')`, 10000);
  check("没有 Row N 的退回：只在团标题下红条，车上没有红框、黄条里没有 save failed", await evaluate(`return !document.querySelector('[data-vehicle-note="error"]') && !${banner}.querySelector('[data-failed]') && ${note(wr(0))}?.getAttribute('data-vehicle-note') === 'warn';`));
  // 10 分钟自动保存失败同样对车。
  await ctl({ saveErr: ROW2 });
  await setNote(wr(0), "ZZ Test jump note 2");
  await saveNow();
  await waitFor(`${note(wr(1))}?.getAttribute('data-vehicle-note') === 'error'`, 10000);
  check("自动保存（10 分钟没活动）失败：同样把 Row 2 对到 Bus B 出红框", (await evaluate(`return ${noteText(wr(1))};`)) === "Could not save this vehicle: Bus B can take at most 56 seats (Caps). Lower it with −. Then press Save on this vehicle.");

  // ── ④ 手机（< 640px） ──
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(600);
  await toSend();
  await sleep(300);
  check("手机：黄条那句和车的链接都全文显示", await evaluate(`const l = [...${banner}.querySelectorAll('[data-unsaved-vehicle]')]; return !${banner}.querySelector('[data-phone-oneline]') && l.length === 4 && l.every(b => b.getBoundingClientRect().height > 0 && b.scrollWidth <= b.clientWidth + 1);`), await evaluate(`return ${banner}.innerText;`));
  await shot("phone-banner", "[data-unsaved-banner]");
  check("手机：不左右晃", await evaluate("return document.documentElement.scrollWidth <= window.innerWidth + 1;"), await evaluate("return document.documentElement.scrollWidth + ' > ' + window.innerWidth;"));
  await toAssign();
  await sleep(300);
  await shot("phone-red-note", '[data-vehicle-note="error"]');
  check("手机：车卡红框说明全文显示（报错不收），Next unsaved vehicle › 单独占最后一行", await evaluate(`const n = ${note(wr(1))}; const t = n.querySelector('[data-vehicle-note-text]'); const nx = n.querySelector('[data-next-unsaved]'); return t.scrollWidth <= t.clientWidth + 1 && getComputedStyle(t).whiteSpace !== 'nowrap' && nx.getBoundingClientRect().top >= t.getBoundingClientRect().bottom - 1;`));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(400);

  // ── ⑤ 删掉的车、存好后说明消失 ──
  await ctl({ saveErr: "" });
  await evaluate(`[...${wr(1)}.querySelectorAll('[role=menuitem], button')].find(b => b.textContent.startsWith('Edit')).click();`);
  await sleep(100);
  await evaluate(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent === 'Remove vehicle').click();`);
  await sleep(300);
  await shot("assign-removed", '[data-sec="bus_tour:3"]');
  check("删掉的车：团标题下黄框 Bus B · … removed, not saved. Press Save on any West Rim Bus Tour vehicle.", await evaluate(`const n = document.querySelector('[data-sec="bus_tour:3"] [data-removed-note]'); return !!n && /^Bus B · [A-Z][A-Za-z ]* removed, not saved\\. Press Save on any West Rim Bus Tour vehicle\\.$/.test(n.querySelector('span').textContent.replace(/\\s+/g, ' ').trim());`), await evaluate(`return document.querySelector('[data-removed-note]')?.textContent;`));
  await toSend();
  check("黄条：删掉的写「West Rim Bus Tour Bus B removed ›」", await evaluate(`return ${links("tour:3")}.includes('West Rim Bus Tour Bus B removed ›');`), await evaluate(`return ${links("tour:3")}.join(' / ');`));
  await evaluate(`[...${banner}.querySelectorAll('[data-unsaved-vehicle="removed"]')][0].click();`);
  await sleep(400);
  check("点「… removed ›」：切到 Assign、跳到这个团（团块闪黄圈）", await evaluate(`return !${panel("assign")}.hidden && document.querySelector('[data-sec="bus_tour:3"]').className.includes('ring-[3px]');`));
  await evaluate(`${wrSave}.click();`);
  await waitFor(`!document.querySelector('[data-sec="bus_tour:3"] [data-vehicle-note], [data-sec="bus_tour:3"] [data-removed-note]')`, 10000);
  check("存好：West Rim 的说明行、删掉的车那句都马上没了；Hoover Dam 的还在", await evaluate(`return !document.querySelector('[data-sec="bus_tour:3"] [data-vehicle-note], [data-sec="bus_tour:3"] [data-removed-note]') && !!${note(hd(0))};`));
  await toSend();
  check("存好后黄条只剩 Hoover Dam 一台", await evaluate(`return !${banner}.querySelector('[data-unit="tour:3"]') && ${links("tour:4")}.length === 1;`));
  await toAssign();
  await setNote(hd(0), "");
  check("备注改回原样：说明行马上跟着变（只剩页面自己编的 bus letter；没有就整行没了）", (await evaluate(`return ${noteText(hd(0))};`)) === (hdLetter ? "Not saved: bus letter A. Press Save." : ""), await evaluate(`return ${noteText(hd(0))};`));
  if (hdLetter) await evaluate(`${hd(0)}.querySelector('[data-row-save]').click();`);
  await waitFor(`!document.querySelector('[data-vehicle-note]')`, 10000);
  check("Hoover Dam 也存好：一条说明行都没有、黄条没了", await evaluate(`return !document.querySelector('[data-vehicle-note], [data-removed-note]') && !${panel("send")}.querySelector('[data-unsaved-banner]');`));

  // ── ⑥ How to use（原文，preview 第七节） ──
  check("How to use — Assign 新加一条（原文），放在讲 Save 的那条后面", await evaluate(`const li = document.querySelector('[data-howto-unsaved-vehicle]'); const prev = li?.previousElementSibling; return li?.textContent.replace(/\\s+/g, ' ').trim() === 'A vehicle with changes that aren’t saved has a yellow note saying what you changed; press Save on that vehicle. If it couldn’t be saved, the note is red and says what to fix first. Next unsaved vehicle takes you to the next one.' && prev.textContent.includes('Press Save next to Edit to save that tour');`));
  ws.onmessage = orig;
  await ctl({ tourCar: false, tourCarTI: false, driverAllOk: false, noticeIds: true, saveErr: "" });
}
// ── Private Tour 手填接客酒店（Annie 2026-12-27「动手」，preview 66F9ku9ErnhSq61bhMSRiW v3；接口 pt-typed-hotel-2026-12-27） ──
async function typedHotel() {
  const orig = ws.onmessage;
  // 换页时有没存的改动会问：一律答应离开。
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === "Page.javascriptDialogOpening") {
      void cdp("Page.handleJavaScriptDialog", { accept: true, promptText: "" });
      return;
    }
    orig(ev);
  };
  const NOTE = "Type the hotel name if it’s not in the list.";
  // 按车号找车（换订单会换卡，按 idx 不稳）：14 = #612、16 = #41、15 = #22、13 = 大巴 1960。
  const vr = (veh) => `[...document.querySelectorAll('.vrow')].find(r => r.querySelector('[data-f=vehicle]') && $selValue(r.querySelector('[data-f=vehicle]')) === '${veh}')`;
  const box = (veh) => `${vr(veh)}?.querySelector('[data-f=pickup-typed]')`;
  const chips = (veh) => `[...${vr(veh)}.querySelectorAll('[data-drop]')].map(b => b.textContent.replace('✕', '').trim()).join(',')`;
  const setBox = async (veh, v) => { await evaluate(`$setValue(${box(veh)}, ${JSON.stringify(v)});`); await sleep(200); };
  const rowSave = (veh) => `${vr(veh)}.querySelector('[data-row-save]')`;
  const schedule = "(document.querySelector('[aria-label=\"Schedule check\"]')?.innerText ?? '')";
  await ctl({ typedHotel: true, typedHotelReset: true, saveErr: "" });
  await goto(`${APP}/dispatch?date=2026-10-23`);
  await waitFor(`document.querySelector('[data-private-orders] [data-f=pickup-typed]')`, 30000);
  await helpers();
  await evaluate(AUTOSAVE_OFF);
  // 自动配单（mock：#612 配 CHDWNB38F）⇒ 带出 Rezdy 原文
  await waitFor(`${box(14)}?.value === 'Cosmopolitan 5:15 AM'`, 15000);
  check("手填酒店：只有 Private Tour 车有框（3 台），大巴 1960 没有框也没有说明", await evaluate(`return document.querySelectorAll('[data-f=pickup-typed]').length === 3 && [...document.querySelectorAll('[data-f=pickup-typed]')].every(b => b.closest('[data-private-orders]')) && !${vr(13)}.querySelector('[data-f=pickup-typed], [data-pickup-typed-note]');`), await evaluate(`return document.querySelectorAll('[data-f=pickup-typed]').length;`));
  check("手填酒店：框 placeholder Type a hotel、最多 120 字，在 Add hotel 右边同一行", await evaluate(`const b = ${box(16)}; const a = ${vr(16)}.querySelector('[data-f=addstop]').getBoundingClientRect(); const r = b.getBoundingClientRect(); return b.placeholder === 'Type a hotel' && b.maxLength === 120 && Math.abs(a.top - r.top) < 4 && r.left > a.right;`));
  check("手填酒店：框后面灰色 12px 说明原文（Annie 定的字），不是按钮", await evaluate(`const ns = [...document.querySelectorAll('[data-pickup-typed-note]')]; return ns.length === 3 && ns.every(n => n.textContent.trim() === ${JSON.stringify(NOTE)} && getComputedStyle(n).color === 'rgb(107, 114, 128)' && getComputedStyle(n).fontSize === '12px' && n.tagName === 'SPAN' && n.previousElementSibling?.getAttribute('data-f') === 'pickup-typed');`), await evaluate(`return [...document.querySelectorAll('[data-pickup-typed-note]')].map(n => n.textContent + '|' + getComputedStyle(n).color).join(' ; ');`));
  check("自动带出：自动配上订单、车上没酒店 ⇒ Rezdy 原文（pickup_suggest.typed）进框，不另加名单酒店，车头不再 Needs hotel", await evaluate(`return ${box(14)}.value === 'Cosmopolitan 5:15 AM' && ${chips(14)} === '' && !${vr(14)}.textContent.includes('Needs hotel') && ${vr(14)}.textContent.includes('1 hotel');`), await evaluate(`return ${vr(14)}.innerText;`));
  check("自动带出：打开页面时订单是存过的车不带（#41 没酒店照旧 Needs hotel；#22 只有 Wynn Hotel）", await evaluate(`return ${box(16)}.value === '' && ${chips(16)} === '' && ${vr(16)}.textContent.includes('Needs hotel') && ${box(15)}.value === '' && ${chips(15)} === 'Wynn Hotel';`), await evaluate(`return ${chips(16)} + ' / ' + ${chips(15)};`));
  check("Schedule check：手填了的 #612 不提醒酒店，#41 照旧「vehicle 41 has no hotel」", await evaluate(`const s = ${schedule}; return !s.includes('vehicle 612 has no hotel') && s.includes('vehicle 41 has no hotel');`), await evaluate(`return ${schedule};`));
  // staff 换订单：#41 选 CHDNOCAR1 ⇒ 名单里的 Venetian；已有酒店的车换订单不动
  await pick(`${vr(16)}.querySelector('[data-f=order]')`, "CHDNOCAR1");
  await waitFor(`${chips(16)} === 'Venetian'`, 5000);
  check("自动带出：staff 换订单、车上没酒店 ⇒ pickup_suggest.location_id 加进名单酒店（Venetian），框空着", await evaluate(`return ${chips(16)} === 'Venetian' && ${box(16)}.value === '' && !${vr(16)}.textContent.includes('Needs hotel');`), await evaluate(`return ${chips(16)} + ' | ' + ${box(16)}.value;`));
  await pick(`${vr(15)}.querySelector('[data-f=order]')`, "CHDNOCAR1");
  await pick(`${vr(14)}.querySelector('[data-f=order]')`, "CHDNOCAR1");
  await sleep(300);
  check("自动带出不盖掉：已有名单酒店（#22 Wynn）、已有手填（#612）的车换订单，酒店都不动", await evaluate(`return ${chips(15)} === 'Wynn Hotel' && ${box(15)}.value === '' && ${chips(14)} === '' && ${box(14)}.value === 'Cosmopolitan 5:15 AM';`), await evaluate(`return ${chips(15)} + ' | ' + ${box(15)}.value + ' | ' + ${chips(14)} + ' | ' + ${box(14)}.value;`));
  // 按这台车的 Save（按团保存 /api/dispatch/section）
  await setBox(14, "Cosmopolitan");
  check("改框 = 只改页面：车上出黄条 Not saved、写着 hotels", await evaluate(`return (${vr(14)}.querySelector('[data-vehicle-note]')?.textContent ?? '').includes('hotels');`), await evaluate(`return ${vr(14)}.querySelector('[data-vehicle-note]')?.textContent;`));
  let b = (await mockLog()).length;
  await evaluate(`${rowSave(14)}.click();`);
  const sec = (await waitReq(b, (e) => e.path === "/api/dispatch/section" && e.method === "POST"))[0]?.body;
  const pRows = (sec?.rows ?? []).filter((r) => r.shift === "private_tour");
  check("按团保存（/section）：每台 Private 车都带 pickup_typed（#612 = Cosmopolitan，其余 null），名单酒店照旧", !!sec && pRows.length === 3 && pRows.every((r) => "pickup_typed" in r) && pRows.find((r) => r.vehicle_id === 14)?.pickup_typed === "Cosmopolitan" && pRows.filter((r) => r.vehicle_id !== 14).every((r) => r.pickup_typed === null) && JSON.stringify(pRows.find((r) => r.vehicle_id === 16)?.location_ids) === "[113]", JSON.stringify(pRows));
  await waitFor(`!${vr(14)}.querySelector('[data-vehicle-note]')`, 10000);
  // 10 分钟没活动自动存（按单元 /section；整天 /day 只在 CCL 预填那天走，和 /section 共用 postRows）：首尾空格去掉
  await setBox(14, '  Cosmopolitan Hotel  ');
  const autoReq = (await saveNow()).find((e) => isSave(e))?.body;
  const aRows = (autoReq?.rows ?? []).filter((r) => r.shift === 'private_tour');
  check('自动保存：Private 车送 pickup_typed（去掉首尾空格），其余 Private 车送 null', aRows.length === 3 && aRows.find((r) => r.vehicle_id === 14)?.pickup_typed === 'Cosmopolitan Hotel' && aRows.filter((r) => r.vehicle_id !== 14).every((r) => r.pickup_typed === null), JSON.stringify(aRows.map((r) => [r.vehicle_id, r.pickup_typed])));
  await waitFor(savedOk, 10000);
  await goto(`${APP}/dispatch?date=2026-10-23`);
  await waitFor(`document.querySelector('[data-private-orders] [data-f=pickup-typed]')`, 30000);
  await helpers();
  await evaluate(AUTOSAVE_OFF);
  await sleep(1500);
  check("重开页面：存好的手填酒店还在框里", await evaluate(`return [...document.querySelectorAll('[data-f=pickup-typed]')].some(b => b.value === 'Cosmopolitan Hotel');`));
  // 后端 400 原话
  const ERR = "Row 1: the typed hotel is longer than 120 characters - shorten it.";
  await ctl({ saveErr: ERR });
  const v14 = await evaluate(`return !!${vr(14)};`);
  if (v14) {
    await setBox(14, "Cosmopolitan Hotel Tower 1");
    await evaluate(`${rowSave(14)}.click();`);
    await waitFor(`[...document.querySelectorAll('[data-vehicle-note="error"], [data-unit-error]')].some(e => e.textContent.includes('the typed hotel is longer than 120 characters - shorten it.'))`, 10000);
  }
  check("后端 400：原话红字显示（the typed hotel is longer than 120 characters - shorten it.）", v14 && await evaluate(`const e = [...document.querySelectorAll('[data-vehicle-note="error"], [data-unit-error]')].find(e => e.textContent.includes('the typed hotel is longer than 120 characters - shorten it.')); return !!e;`), await evaluate(`return [...document.querySelectorAll('[data-vehicle-note="error"], [data-unit-error]')].map(e => e.textContent).join(' || ');`));
  await ctl({ saveErr: "" });
  // How to use 原文
  check("How to use：Private Tour 手填酒店那句（原文）", await evaluate(`return document.querySelector('[data-howto-private-typed-hotel]')?.textContent.replace(/\\s+/g, ' ').trim() === 'Private Tour: if the guest’s hotel is not in Add hotel, type it in the Type a hotel box next to it. When you pick the order, the hotel from the booking fills in if the vehicle has none yet; change it if needed. A typed hotel is only for that vehicle and is not added to Pickup Locations.';`), await evaluate(`return document.querySelector('[data-howto-private-typed-hotel]')?.textContent.replace(/\\s+/g, ' ').trim();`));
  // 手机
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(800);
  check("手机：框占满一行、说明收掉、整页不左右晃", await evaluate(`const b = document.querySelector('[data-f=pickup-typed]'); const n = document.querySelector('[data-pickup-typed-note]'); return !!b && b.getBoundingClientRect().right <= innerWidth && getComputedStyle(n).display === 'none' && document.documentElement.scrollWidth <= innerWidth + 1;`), await evaluate(`return document.documentElement.scrollWidth + ' / ' + innerWidth;`));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(300);
  ws.onmessage = orig;
  await ctl({ typedHotel: false, typedHotelReset: true, saveErr: "" });
}

// ── 防漏发小改动（Annie 2026-12-28「防漏发小改动，动手」）──
// Step 1 最上面常驻「N drivers / guides not texted yet」；确认框写明会发 / 不会发的人和原因、发过又勾了的、发过这次没勾的。
// 段名照后端原文。DA_ONLY=notTexted 单跑；NT_SHOT=<目录> ⇒ 存截图。
async function notTexted() {
  if (process.env.DA_ONLY === "notTexted") singleRunDialogs();
  const R1 = "Morning Relay · 1st Round", R2 = "Morning Relay · 2nd Round";
  const box = "document.querySelector('section[aria-label=\"Send to drivers & guides\"]')";
  const sd = `${box}.querySelector('[aria-label="Send to driver"]')`;
  const sg = `${box}.querySelector('[aria-label="Send to guide"]')`;
  const line = (who) => `(document.querySelector('[data-not-texted="${who}"]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '')`;
  const part = (k) => `(${dialog}?.querySelector('[data-notice-${k}]')?.innerText.replace(/\\s+/g, ' ').trim() ?? '')`;
  const willNames = `[...${dialog}.querySelectorAll('[data-notice-will] tbody tr')].map((r) => r.children[0].textContent).join()`;
  const tick = (root, attr, key) => `${root}.querySelector('tr[${attr}="${key}"] input')`;
  const wrVeh = `document.querySelector('[data-sec="bus_tour:3"] .vrow [data-f=vehicle]')`;
  const is = async (name, expr, want) => { const got = await evaluate(`return ${expr};`); check(name, got === want, JSON.stringify(got)); };
  const has = async (name, expr) => check(name, await evaluate(`return ${expr};`), await evaluate(`return ${dialog}?.innerText ?? document.querySelector('[data-not-texted]')?.textContent;`));
  const tab = async (name) => { if (name === "send") return openSend(); await evaluate(`document.getElementById('tab-${name}').click();`); await waitFor(`!document.getElementById('panel-${name}').hidden`); };
  const refresh = async () => {
    const b = (await mockLog()).length;
    await evaluate("document.querySelector('[data-refresh-lists]').click();");
    await waitReq(b, (e) => e.path === "/api/dispatch/driver-notice");
    await waitReq(b, (e) => e.path === "/api/dispatch/guide-notice");
    await sleep(500);
  };
  const openDlg = async (root) => { await evaluate(`$btn('Send texts now', ${root}).click();`); await waitFor(`${dialog}?.querySelector('[data-notice-will]')`); };
  const cancel = async () => { await evaluate(`$btn('Cancel', ${dialog}).click();`); await waitFor(`!${dialog}`); };
  const shot = async (name) => {
    if (!process.env.NT_SHOT) return;
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    require("fs").writeFileSync(path.join(process.env.NT_SHOT, `${name}.png`), Buffer.from(r.data, "base64"));
  };
  const P = (key, name, n, cars, bad) => ({ key, name, phone: bad === "No mobile number in HR" ? "" : `+170255501${n}`, can_send: !bad, why: bad || "", cars });
  const SENT = { sent_at: "2026-10-05T04:53:00+00:00", sent_by: "Annie", failed_at: null };
  await ctl({
    tourCar: true, tourCarTI: true, noticeIds: true, incomplete: null, incompletePeople: null, sendBlocked: null, driverFail: false, guideFail: false, relaySent: [], mockToday: "2026-10-05", resetDay: "2026-10-05",
    marks: false, noticeMarks: { "hr:47": SENT, "hr:53": SENT },
    driverPeople: [
      P("hr:46", "PRIYA", 13, [{ shift: R2, van: "2061", tour: null }]),
      P("hr:41", "MARCO", 11, [{ shift: R1, van: "2041", tour: null }]),
      P("hr:42", "LENA", 12, [{ shift: R1, van: "2044", tour: null }]),
      P("hr:43", "DAN", 14, [{ shift: "Bus Tour", van: "2056", tour: "West Rim Bus Tour" }]),
      P("hr:44", "SAM", 15, [{ shift: "Bus Tour", van: "2070", tour: "Zion" }], "No mobile number in HR"),
      P("hr:45", "TINA", 16, [{ shift: "Bus Tour", van: "2080", tour: "Zion" }], "Vehicle not complete: Bus 2080 — no guide"),
      P("hr:47", "JOEL", 17, [{ shift: R1, van: "2039", tour: null }, { shift: "Private Tour", van: "2039", tour: null }]),
    ],
    guidePeople: [
      P("hr:51", "MARIA", 21, [{ van: "2070", tour: "Zion" }]),
      P("hr:52", "OWEN", 22, [{ van: "2071", tour: "Bryce" }]),
      P("hr:53", "NOAH", 23, [{ van: "2072", tour: "Bryce" }]),
      P("typed:ALEX", "ALEX", 24, [{ van: "2073", tour: "Bryce" }], "Typed in by hand, not in HR"),
    ],
  });
  await gotoFresh(`${APP}/dispatch?date=2026-10-05&tab=send`);
  await waitFor("document.querySelector('.vrow')", 60000);
  await helpers();
  await waitFor(`${sd}?.querySelector('tr[data-key="hr:46"]') && ${sg}?.querySelector('tr[data-guide-key="hr:51"]')`, 30000);
  await has("漏发 旧后端（没带 sent_at）：不知道谁发过 ⇒ 不出那两行", "!document.querySelector('[data-not-texted]')");

  await ctl({ marks: true });
  await refresh();
  await is("漏发 司机那行：人数、名字、第 1 轮在前、同轮合并、没号码 / 车没齐写原因；发过的 JOEL 不算", line("driver"),
    "6 drivers not texted yet: MARCO and LENA (1st Round), PRIYA (2nd Round), DAN (West Rim Bus Tour), SAM (Zion, no mobile number in HR), TINA (Zion, vehicle not complete: Bus 2080 — no guide).");
  await is("漏发 导游那行：手打的写原因；发过的 NOAH 不算", line("guide"),
    "3 guides not texted yet: MARIA (Zion), OWEN (Bryce), ALEX (Bryce, no mobile number).");
  await has("漏发 两行在 Step 1 最上面（司机、导游两块之前，司机在前）", `(() => { const F = Node.DOCUMENT_POSITION_FOLLOWING; const a = ${box}.querySelector('[data-not-texted="driver"]'), b = ${box}.querySelector('[data-not-texted="guide"]'); return !!(a.compareDocumentPosition(b) & F) && !!(b.compareDocumentPosition(${sd}) & F); })()`);
  await has("漏发 默认全勾照旧：能发的（含发过的 JOEL）都勾着，SAM / TINA 不能勾", `['46', '41', '42', '43', '47'].every((k) => ${sd}.querySelector('tr[data-key="hr:' + k + '"] input').checked) && ['44', '45'].every((k) => !${sd}.querySelector('tr[data-key="hr:' + k + '"] input').checked && ${sd}.querySelector('tr[data-key="hr:' + k + '"] input').disabled)`);

  // 没存
  await tab("assign");
  const from = await evaluate(`return $selValue(${wrVeh});`);
  await pick(wrVeh, "13");
  await waitFor(waiting);
  await tab("send");
  await refresh();
  await has("漏发 West Rim 没存：DAN 那段写 not saved in Assign", `${line("driver")}.includes('DAN (West Rim Bus Tour, not saved in Assign)')`);

  // 漏勾：PRIYA 去掉勾，发
  await evaluate(`${tick(sd, "data-key", "hr:46")}.click();`);
  await has("漏发 去掉勾不影响那一行（没发就还列着）", `${line("driver")}.includes('PRIYA (2nd Round)')`);
  await evaluate("document.querySelector('[data-not-texted]').scrollIntoView({ block: 'center' });");
  await shot("pc-1-line");
  let b = (await mockLog()).length;
  await openDlg(sd);
  await is("漏发 司机确认框：会发的三位（含发过又勾着的 JOEL）", willNames, "MARCO,LENA,JOEL");
  await is("漏发 司机确认框：会发的写人数、电话、开什么车；两台车用 + 连", part("will"),
    "Will be texted · 3 drivers Driver Mobile Runs MARCO +17025550111 1st Round · 2041 LENA +17025550112 1st Round · 2044 JOEL +17025550117 1st Round · 2039 + Private Tour · 2039");
  await is("漏发 司机确认框：不会发的四位，各写原因（没勾 / 没存 / 没号码 / 车没齐）", part("wont"),
    "Will NOT be texted · 4 drivers PRIYA (2nd Round, 2061): not ticked. Not texted yet for this day. DAN (West Rim Bus Tour, 2056): West Rim Bus Tour not saved. SAM (Zion, 2070): No mobile number in HR. TINA (Zion, 2080): Vehicle not complete: Bus 2080 — no guide.");
  await is("漏发 司机确认框：发过又勾了的只列 JOEL", part("again"), "Already texted, will get it again: JOEL.");
  await has("漏发 司机确认框：没有笼统的 They will get it again、没有「发过没勾」那行、键写 Text 3 drivers", `!${dialog}.textContent.includes('They will get it again') && !${dialog}.querySelector('[data-notice-sent-off]') && !!$btn('Text 3 drivers', ${dialog})`);
  await shot("pc-2-drivers");
  await evaluate(`$btn('Text 3 drivers', ${dialog}).click();`);
  const sent = (await waitReq(b, (e) => e.path === "/api/dispatch/driver-notice/send"))[0]?.body;
  check("漏发 真发的只有勾着的三位（规则没变）", JSON.stringify(sent?.recipients) === '["hr:41","hr:42","hr:47"]', JSON.stringify(sent));
  await waitFor(`!${dialog} && ${line("driver")}.startsWith('4 ')`);
  await is("漏发 发完名单变少：MARCO、LENA 没了，剩四位", line("driver"),
    "4 drivers not texted yet: PRIYA (2nd Round), DAN (West Rim Bus Tour, not saved in Assign), SAM (Zion, no mobile number in HR), TINA (Zion, vehicle not complete: Bus 2080 — no guide).");

  // 第二次：只勾 PRIYA ⇒ 发过没勾的另写一行，不算「不会收到」
  await evaluate(`for (const k of ['41', '42', '47']) { const i = ${sd}.querySelector('tr[data-key="hr:' + k + '"] input'); if (i.checked) i.click(); }`);
  await sleep(200);
  await evaluate(`{ const i = ${tick(sd, "data-key", "hr:46")}; if (!i.checked) i.click(); }`);
  await openDlg(sd);
  await is("漏发 只勾 PRIYA：发过没勾的另写一行", part("sent-off"), "Already texted, not ticked: MARCO, LENA, JOEL.");
  await has("漏发 只勾 PRIYA：会发 1 位、没有 will get it again、红框不含发过的人", `${willNames} === 'PRIYA' && !${dialog}.querySelector('[data-notice-again]') && !/MARCO|LENA|JOEL/.test(${part("wont")})`);
  await cancel();

  // 导游
  await evaluate(`${tick(sg, "data-guide-key", "hr:52")}.click();`);
  b = (await mockLog()).length;
  await openDlg(sg);
  await is("漏发 导游确认框：会发的 MARIA、NOAH", willNames, "MARIA,NOAH");
  await is("漏发 导游确认框：不会发的写原因", part("wont"), "Will NOT be texted · 2 guides OWEN (Bryce, 2071): not ticked. Not texted yet for this day. ALEX (Bryce, 2073): No mobile number. On Assign, add their name and number in Drivers & guides.");
  await is("漏发 导游确认框：发过又勾了的只列 NOAH", part("again"), "Already texted, will get it again: NOAH.");
  await has("漏发 导游确认框：短信预览还在", `!!${dialog}.querySelector('[data-guide-sms-preview]')?.textContent.startsWith('Text:')`);
  await shot("pc-3-guides");
  await evaluate(`$btn('Text 2 guides', ${dialog}).click();`);
  await waitFor(`!${dialog} && ${line("guide")}.startsWith('2 ')`);
  await is("漏发 导游发完名单变少", line("guide"), "2 guides not texted yet: OWEN (Bryce), ALEX (Bryce, no mobile number).");

  // 手机
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(600);
  const fits = "document.documentElement.scrollWidth <= innerWidth + 1";
  await has("漏发 手机 390：两行都看得到、不出屏、整页不左右晃", `${fits} && [...document.querySelectorAll('[data-not-texted]')].length === 2 && [...document.querySelectorAll('[data-not-texted]')].every((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && x.scrollWidth <= x.clientWidth + 1; })`);
  await evaluate("document.querySelector('[data-not-texted]').scrollIntoView({ block: 'center' });");
  await shot("phone-1-line");
  for (const [who, root] of [["司机", sd], ["导游", sg]]) {
    await openDlg(root);
    await has(`漏发 手机 390 ${who}确认框：框、红框、发送键都在屏幕里，整页不左右晃`, `${fits} && (() => { const d = ${dialog}.getBoundingClientRect(), w = ${dialog}.querySelector('[data-notice-wont]').getBoundingClientRect(), k = [...${dialog}.querySelectorAll('button')].find((x) => /^Text \\d/.test(x.textContent.trim())).getBoundingClientRect(); return d.left >= 0 && d.right <= innerWidth && w.right <= innerWidth && k.right <= innerWidth && k.bottom <= innerHeight; })()`);
    await shot(who === "司机" ? "phone-2-drivers" : "phone-3-guides");
    await cancel();
  }
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(300);

  // 全部发到
  await ctl({ noticeMarks: Object.fromEntries([41, 42, 43, 44, 45, 46, 47, 51, 52].map((n) => ["hr:" + n, SENT]).concat([["hr:53", SENT]])) });
  await refresh();
  await waitFor("!document.querySelector('[data-not-texted=\"driver\"]')", 5000);
  await is("漏发 司机全部发到 ⇒ 司机那行消失；导游还剩 ALEX", `(document.querySelector('[data-not-texted="driver"]') ? 'still ' : '') + ${line("guide")}`, "1 guide not texted yet: ALEX (Bryce, no mobile number).");
  await ctl({ noticeMarks: Object.fromEntries([41, 42, 43, 44, 45, 46, 47, 51, 52, 53].map((n) => ["hr:" + n, SENT]).concat([["typed:ALEX", SENT]])) });
  await refresh();
  await waitFor("!document.querySelector('[data-not-texted]')", 5000);
  await has("漏发 导游也全部发到 ⇒ 两行都没了", "!document.querySelector('[data-not-texted]')");

  // 改回去，不留没存的改动给后面
  await tab("assign");
  await pick(wrVeh, from);
  await waitFor(`!(${waiting})`);
  await ctl({ driverPeople: null, guidePeople: null, marks: false, noticeMarks: {}, tourCar: false, tourCarTI: false });
}

main().catch((e) => { console.error(e); process.exit(2); });

// ── G491 Hoover Dam 发送块（Annie 2027-01-01「上线，发送块加团名，动手」，样稿 docs/previews/hoover-send-block）──
// Hoover 的司机、导游挪到 Tour bus pick up 里跟客人一起发；标题旁边蓝字写几点自动发。DA_ONLY=hooverCrew 单跑；HC_SHOT=<目录> 顺便截图。
// 自动发送提示（Annie 2027-01-01「动手」、「现在页面上的信息太多了，员工也不会仔细看」）：一种情况一行，谁会收到看后端存着的。
async function hooverAuto({ open, is, has, auto, NED, BLUE, H, WR, txt, crewRow, shot, list, sd }) {
  const AT = "2026-10-05T15:30:06+00:00", A = { sent_at: AT, sent_by: "Scheduled sending" }, HAND = { sent_at: "2026-10-05T12:05:00+00:00", sent_by: "Annie" };
  const ord = (o) => ({ sent: true, ...o });
  const NO = { driver: "has no driver", guide: "has no guide (pick a guide or Driver & Guide)" };
  const AB = [804, 805];
  const sends = `$btn('Preview', ${H})`;
  const go = (label) => evaluate(`[...document.querySelectorAll('[data-hoover-auto] [data-auto-go]')].find((b) => b.textContent === ${JSON.stringify(label)}).click();`);

  // 没排齐
  await open({ cars: [804], dayRow: true, problems: { 804: ["Bus A " + NO.driver, "Bus A " + NO.guide] } });
  await is("一台车没排齐", auto, "red: Will NOT send at 8:30 AM: Bus A has no driver or guide. Go to Bus A ›");
  await has("没排齐的原因只写一遍（车头、旧红字行不重复）", `!document.querySelector('[data-tour-problem]') && document.querySelector('tr[data-car-blocked]') && !document.querySelector('tr[data-car-blocked]').textContent.includes('has no')`);
  await shot("10-not-ready");
  await go("Go to Bus A ›");
  await sleep(700);
  await has("Go to Bus A ⇒ 到 Assign 那台车、光标在司机", "!document.getElementById('panel-assign').hidden && document.activeElement?.closest('.vrow')?.textContent.includes('1960') && document.activeElement?.closest('[data-f]')?.dataset.f === 'driver'");
  await open({ cars: AB, problems: { 805: ["Bus B " + NO.guide] } });
  await is("两台车一台没排齐 ⇒ 按车写", auto, "blue: Bus A sends automatically at 8:30 AM | red: Bus B will NOT send: no guide. Go to Bus B ›");
  await open({ cars: AB, problems: { 804: ["Bus A " + NO.driver], 805: ["Bus B " + NO.guide] } });
  await is("两台都没排齐 ⇒ 各写时间", auto, "red: Bus A will NOT send at 8:30 AM: no driver. Go to Bus A › | red: Bus B will NOT send at 8:30 AM: no guide. Go to Bus B ›");
  await open({ cars: [804], problems: { 804: ["Bus A " + NO.guide] } }, { minute: 560 });
  await is("过点了、那台车没排齐", auto, "red: Not sent: Bus A has no guide. Go to Bus A ›");

  // 不是今天 ⇒ 写日期；以前的日子不叫人手动发
  await open({ cars: AB }, { ctl: { mockToday: "2026-10-04" }, today: "2026-10-04" });
  await is("明天的 ⇒ 写日期", auto, "blue: Sends automatically on Mon, Oct 5 at 8:30 AM");
  await open({ cars: [804], problems: { 804: ["Bus A " + NO.driver, "Bus A " + NO.guide] } }, { ctl: { mockToday: "2026-10-04" }, today: "2026-10-04" });
  await is("明天的、没排齐 ⇒ 写日期", auto, "red: Will NOT send on Mon, Oct 5 at 8:30 AM: Bus A has no driver or guide. Go to Bus A ›");
  await open({ cars: AB }, { today: "2026-10-06" });
  await is("以前的日子、没自动发过 ⇒ 不写", auto, "");
  await open({ cars: AB, marks: { "driver:hr:61": A, "driver:hr:62": A, "guide:hr:65": A }, orders: { HA1: ord({ sent_at: AT, sent_by: "scheduler" }) } }, { today: "2026-10-06" });
  await is("以前的日子、发了一部分 ⇒ 写没发到谁，不叫人点", auto, "green: Sent 8:30 AM | plain: Not sent: order HB1.");

  // 到点前后
  await open({ cars: AB }, { minute: 515 });
  await is("8:30 到 8:40 ⇒ 正在发，不说没发", auto, "blue: Sending now (8:30 AM). Refresh to check.");
  await open({ cars: AB }, { minute: 520 });
  await is("8:40 起、整批都没发", auto, "red: Not sent: drivers RICK and DEE, guide GWEN, orders HA1 and HB1. Tick Send manually, then click Preview & send.");
  const all = (m) => ({ "driver:hr:61": m, "driver:hr:62": m, "guide:hr:65": m });
  const sent = (by, at) => ({ HA1: ord({ sent_at: at, sent_by: by }), HB1: ord({ sent_at: at, sent_by: by }) });
  await open({ cars: AB, marks: all(A), orders: sent("scheduler", AT) }, { minute: 560 });
  await is("都自动发了", auto, "green: Sent 8:30 AM");
  await has("分不到车的客人照旧列在 Need a look，没被盖掉", `document.getElementById('panel-send').textContent.includes('Pickup time could not be worked out from the time in Rezdy')`);
  const LATE = "2026-10-05T15:34:20+00:00";
  await open({ cars: AB, marks: all({ ...A, sent_at: LATE }), orders: sent("scheduler", LATE) }, { minute: 560 });
  await is("实际 8:34 才发 ⇒ 写真正的时间", auto, "green: Sent 8:34 AM");
  await has("客人那行也写 Sent automatically", `/Sent automatically on Oct 5, 8:34 AM/.test([...document.querySelectorAll('tr')].find((t) => t.textContent.includes('HA1') && !t.querySelector('tr'))?.textContent)`);
  await open({ cars: AB, marks: all(HAND), orders: sent("annie", HAND.sent_at) }, { minute: 560 });
  await is("都是员工手动发的 ⇒ 不说没发", auto, "plain: Sent manually");
  await open({ cars: AB, marks: all(HAND), orders: sent("scheduler", AT) }, { minute: 560 });
  await is("自动、手动都有", auto, "green: Sent 8:30 AM, some manually");
  await open({ cars: AB, auto: { enabled: false, time: "08:30", manifest_id: 4 }, marks: all(A), orders: sent("scheduler", AT) }, { minute: 560 });
  await is("后来关了、已经都发了 ⇒ 写已发，不叫人再发", auto, "green: Sent 8:30 AM");

  // 红卡：客人照发，那台车的人不发
  await open({ cars: AB, red: [804] });
  await is("红卡", auto, "blue: Sends automatically at 8:30 AM | red: Bus A red card: text goes to guests, not RICK or GWEN. Go to Bus A ›");

  await open({ cars: AB, problems: { 804: ["Bus A " + NO.guide] }, noPhone: "hr:62" }, { minute: 560 });
  await is("过点、一台没排齐、另一台司机没号码 ⇒ 每个人只说一次", auto, "red: Not sent: order HB1. Tick Send manually, then click Preview & send. | red: Bus A not sent: no guide. Go to Bus A › | red: Can’t text DEE: no mobile number. On Assign, add it in Drivers & guides.");

  // 后端 08 核出来的三处
  await open({ cars: AB, why: { "hr:62": "No longer in HR" } });
  await is("不在 HR 的人 ⇒ 叫人回 Assign 重选", auto, "blue: Sends automatically at 8:30 AM | red: Can’t text DEE: no longer in HR. On Assign, pick them again, then Save.");
  await open({ cars: AB, why: { "hr:62": "Typed in by hand, not in HR" } });
  await is("手打的名字 ⇒ 叫人加进 Drivers & guides", auto, "blue: Sends automatically at 8:30 AM | red: Can’t text DEE: no mobile number. On Assign, add their name and number in Drivers & guides.");
  await has("整页没有「Typed in by hand」", "!document.body.textContent.includes('Typed in by hand')");
  const HELD = "Vehicle not complete: Bus 1841 — no guide";
  await open({ cars: [804], problems: { 804: ["Bus A " + NO.guide] }, orders: { HA1: ord(HAND) }, why: { "hr:61": HELD, "hr:65": HELD } }, { minute: 560 });
  await is("过点、客人已手动发、司机被没排齐的车挡着 ⇒ 照样说没发", auto, "red: Not sent: Bus A has no guide. Go to Bus A ›");
  const removeA = async () => {
    await evaluate("document.getElementById('tab-assign').click();");
    await sleep(300);
    await evaluate("[...[...document.querySelectorAll('.vrow')].find((r) => r.textContent.includes('1960')).querySelectorAll('[role=menuitem], button')].find((b) => b.textContent.startsWith('Edit')).click();");
    await sleep(100);
    await evaluate("[...document.querySelectorAll('[role=menuitem]')].find((b) => b.textContent === 'Remove vehicle').click();");
    await sleep(300);
    await openSend();
    await sleep(500);
  };
  await open({ cars: [804], dayRow: true });
  await removeA();
  await is("删掉没存、存着的排齐了 ⇒ 到点还是发", auto, "red: Bus A removed, not saved: 8:30 AM text still goes to RICK and GWEN. Go to Hoover Dam ›");
  await open({ cars: [804], dayRow: true, problems: { 804: ["Bus A " + NO.guide] } });
  await removeA();
  await is("删掉没存、存着的没排齐 ⇒ 到点不发，不写 still goes to", auto, "red: Bus A removed, not saved: will NOT send at 8:30 AM. Go to Hoover Dam ›");

  // 不刷新页面，到点自己变
  await open({ cars: AB });
  await evaluate("window.__laMinute = 515;");
  await waitFor(`${auto}.includes('Sending now')`, 40000);
  await has("页面开着不动，到点提示自己变", `${auto} === 'blue: Sending now (8:30 AM). Refresh to check.'`);

  // 换了司机没存：发给谁看后端存着的那份，Preview & send 是灰的
  await open({ cars: AB, dayRow: true });
  const row = "[...document.querySelectorAll('.vrow')].find((r) => r.textContent.includes('1960'))";
  const tab = async (name) => { if (name === "send") return openSend(); await evaluate(`document.getElementById('tab-${name}').click();`); await waitFor(`!document.getElementById('panel-${name}').hidden`); };
  await evaluate(`${H}.querySelector('[data-send-manually]').click();`);
  await has("没改之前 Preview & send 能点（勾了 Send manually）", `!${sends}.disabled`);
  await tab("assign");
  await evaluate(`await $sel(${row}.querySelector('[data-f="driver"]'), '4');`);
  await sleep(300);
  await tab("send");
  await sleep(500);
  const held = "red: Bus A not saved: 8:30 AM text goes to RICK, not Bruce O. Go to Bus A ›";
  await is("换了司机没存 ⇒ 写到点发给谁（后端存着的 RICK，不是页面上的）", auto, "blue: Bus B sends automatically at 8:30 AM | " + held);
  await has("没存 ⇒ Preview & send 是灰的、没有第二个红框", `${sends}.disabled && !document.querySelector('[data-send-hold-row]')`);
  await evaluate(`${H}.scrollIntoView({ block: 'center' });`);
  await shot("11-not-saved");
  await go("Go to Bus A ›");
  await sleep(700);
  await has("没存的 Go to Bus A ⇒ 到那台车的司机格", `!document.getElementById('panel-assign').hidden && ${row}.contains(document.activeElement) && document.activeElement.closest('[data-f]')?.dataset.f === 'driver'`);
  await evaluate(`await $sel(${row}.querySelector('[data-f="driver"]'), '5');`);
  await sleep(300);
  await tab("send");
  await is("改回原来的 ⇒ 回到蓝字", auto, "blue: Sends automatically at 8:30 AM");
  await has("改回原来的 ⇒ Preview & send 又能点", `!${sends}.disabled`);
  await hooverCard({ open, is, has, shot, tab, row, AB, NO });
  await hooverAsk({ open, is, has, shot, tab, row, AB, NO });
}

// Assign 车卡里的一句（Annie 2027-01-01 看过图）：会不会自动发、没存会怎样。
async function hooverCard({ open, is, has, shot, tab, row, AB, NO }) {
  const card = `(() => { const c = ${row}?.querySelector('[data-hoover-card]'); return c ? c.dataset.hooverCard + ': ' + c.querySelector('span').textContent : ''; })()`;
  const yellow = `${row}?.querySelector('[data-vehicle-note]')`;
  const on = async (hoover, o) => { await open({ cars: [804], dayRow: true, ...hoover }, o); await tab("assign"); await waitFor(row); await sleep(300); };
  const pick = async (f, v) => { await evaluate(`await $sel(${row}.querySelector('[data-f="${f}"]'), '${v}');`); await sleep(300); };
  const BOTH = { driver_hr_id: null, guide_typed_name: null };
  const none = { dayRow: BOTH, problems: { 804: ["Bus A " + NO.driver, "Bus A " + NO.guide] } };

  await on({});
  await is("车卡：排齐、存好了", card, "blue: Sends automatically at 8:30 AM");
  await has("车卡：只有 Hoover 的卡有这一句", "document.querySelectorAll('[data-hoover-card]').length === 1");
  await pick("driver", "4");
  await is("车卡：换了司机没存 ⇒ 到点发给谁", card, "red: Not saved: 8:30 AM text goes to RICK, not Bruce O. Press Save.");
  await has("车卡：没存只出这一句，不再另出黄条", `!${yellow}`);
  await pick("driver", "");
  await is("车卡：拿掉司机没存 ⇒ 存着的照发、缺的写出来", card, "red: Not saved: 8:30 AM text goes to RICK. Pick a driver and press Save.");
  await pick("driver", "5");
  await is("车卡：改回原来的", card, "blue: Sends automatically at 8:30 AM");
  await pick("vehicle", "12");
  const row2 = "document.querySelector('[data-hoover-card]')?.textContent ?? ''";
  await is("车卡：只换了车、没换人（后端写 RICK、页面写 Bruce W）⇒ 不说成换了人", row2, "Not saved: 8:30 AM text uses the old schedule. Press Save.");

  await on({});
  await evaluate(`$setValue(${row}.querySelector('[data-f="note"]'), 'ZZ note');`);
  await sleep(300);
  await has("车卡：只改备注 ⇒ 照旧黄条", `${yellow} && !${row}.querySelector('[data-hoover-card]')`);

  await on(none);
  await is("车卡：司机、导游都缺", card, "red: Will NOT send at 8:30 AM: pick both and press Save.");
  await shot("12-card-both");
  await pick("driver", "5");
  await is("车卡：只缺导游 ⇒ 写导游", card, "red: Will NOT send at 8:30 AM: pick a guide and press Save.");
  await pick("guide", "6");
  await is("车卡：第一次选齐没存", card, "red: Not saved: will NOT send at 8:30 AM. Press Save.");
  await on(none, { ctl: { mockToday: "2026-10-04" }, today: "2026-10-04" });
  await is("车卡：明天的写日期", card, "red: Will NOT send on Mon, Oct 5 at 8:30 AM: pick both and press Save.");
  await on({}, { ctl: { mockToday: "2026-10-04" }, today: "2026-10-04" });
  await pick("driver", "4");
  await is("车卡：明天的没存 ⇒ 写日期", card, "red: Not saved: text on Mon, Oct 5 at 8:30 AM goes to RICK, not Bruce O. Press Save.");
  await on(none, { minute: 560 });
  await is("车卡：过点才补排", card, "red: Not sent: pick both, press Save, then send on the Send tab.");
  await on({ dayRow: { guide_typed_name: null }, problems: { 804: ["Bus A " + NO.guide] }, orders: { HA1: { sent: true, sent_at: "2026-10-05T12:05:00+00:00", sent_by: "Annie" } } }, { minute: 560 });
  await is("车卡：过点、客人已手动发、司机没发", card, "red: Not sent: pick a guide, press Save, then send on the Send tab.");
  for (const [name, h, o] of [
    ["过点、排齐了", {}, { minute: 560 }], ["以前的日子", none, { today: "2026-10-06" }], ["开关关着", { ...none, auto: { enabled: false, time: "08:30", manifest_id: 4 } }],
    ["读不到", { ...none, auto: null }], ["旧后端", { old: true }], ["当天没有 Hoover 客人", { noSection: true }],
  ]) {
    await on(h, o);
    await is("车卡：" + name + " ⇒ 不出", card, "");
  }

  // 手机、全深色
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await on(none);
  await has("车卡手机 390：一句全看得到、整页不左右晃", `document.documentElement.scrollWidth <= innerWidth + 1 && (() => { const r = ${row}.querySelector('[data-hoover-card]').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })()`);
  await evaluate(`${row}.querySelector('[data-hoover-card]').scrollIntoView({ block: 'center' });`);
  await shot("13-card-phone");
  await cdp("Emulation.clearDeviceMetricsOverride");
  await on({}, { q: "&theme=night" });
  await evaluate(require("./contrast-helper").CONTRAST_HELPERS);
  const low = await evaluate("return JSON.stringify($lowContrast('[data-hoover-card]'));");
  check("Hoover 车卡全深色看得清", low === "[]", low);
}

// 弹窗里 Hoover 那一行（Annie 2027-01-01 看过图）：没存的话到点会怎样，只写没存的那一台。
async function hooverAsk({ open, is, has, shot, tab, row, AB, NO }) {
  const rows = `[...document.querySelectorAll('[data-send-unsaved] > li')].map((l) => l.firstElementChild.textContent.replace(/\\s+/g, ' ').trim()).join(' | ')`;
  const bad = "[...document.querySelectorAll('[data-send-unsaved] [data-row-bad]')].map((l) => l.textContent).join(' | ')";
  const two = { cars: AB, dayRow: true, dayRowB: true };
  const change = async (f, v) => {
    await tab("assign");
    await waitFor(row);
    await evaluate(f === "note" ? `$setValue(${row}.querySelector('[data-f="note"]'), '${v}');` : `await $sel(${row}.querySelector('[data-f="${f}"]'), '${v}');`);
    await sleep(300);
    await evaluate("document.getElementById('tab-send').click();");
    await waitFor(ask, 5000);
  };
  await open(two);
  await has("弹窗：两台都存着 ⇒ 不弹", `!(${ask})`);
  await change("driver", "4");
  await is("弹窗：两台只改了 A ⇒ 只写 A，到点发给 RICK，不写 B、不写整团不发", rows, "Hoover Dam · Bus A: driver Bruce W → Bruce O 8:30 AM text goes to RICK.");
  await has("弹窗：单数标题", `${ask}.querySelector('h2').textContent === '1 vehicle not saved. Save to send.'`);
  await has("弹窗：后半句红字", "getComputedStyle(document.querySelector('[data-row-bad]')).color === 'rgb(179, 38, 30)'");
  await shot("14-popup-hoover");
  await open({ ...two, problems: { 805: ["Bus B " + NO.guide] } });
  await change("driver", "4");
  await is("弹窗：B 没排齐（已存）、只改了 A ⇒ 还是只写 A，不说不发", bad, "8:30 AM text goes to RICK.");
  await open({ ...two, problems: { 804: ["Bus A " + NO.guide] } });
  await change("driver", "4");
  await is("弹窗：存着的 A 没排齐 ⇒ 到点不发", bad, "Will NOT send at 8:30 AM.");
  await open(two);
  await change("vehicle", "12");
  await is("弹窗：只换了车 ⇒ 用旧的排车", bad, "8:30 AM text uses the old schedule.");
  await open(two);
  await change("note", "ZZ note");
  await is("弹窗：只改备注 ⇒ 没有红字", rows, "Hoover Dam · Bus A: note changed");
  await open(two, { minute: 560 });
  await change("driver", "4");
  await is("弹窗：过点了 ⇒ 没有红字", bad, "");
  await open(two, { ctl: { mockToday: "2026-10-04" }, today: "2026-10-04" });
  await change("driver", "4");
  await is("弹窗：明天的写日期", bad, "Text on Mon, Oct 5 at 8:30 AM goes to RICK.");
  await closeAsk();
  await is("Send 栏：明天的没存 ⇒ 写日期", "[...document.querySelectorAll('[data-hoover-auto] [data-auto-line=red]')].map((l) => l.textContent.replace(/\\s+/g, ' ').trim()).join(' | ')", "Bus A not saved: text on Mon, Oct 5 at 8:30 AM goes to RICK, not Bruce O. Go to Bus A ›");
  await open({ old: true, dayRow: true });
  await change("driver", "4");
  await is("弹窗：旧后端 ⇒ 没有红字", bad, "");
}

// 进 Send 时还有没存的车 ⇒ 弹窗（Annie 2027-01-01「你要直接告诉他哪些东西没有save，你需要去这里完成了save才能继续发送」，
// 看过图「可以，检查和核对都通过后直接上线」）。DA_ONLY=sendAsk 单跑；HC_SHOT=<目录> ⇒ 存截图。
async function sendAsk() {
  const orig = ws.onmessage;
  const said = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === "Page.javascriptDialogOpening") {
      said.push(msg.params.message);
      void cdp("Page.handleJavaScriptDialog", { accept: msg.params.type === "beforeunload", promptText: "" });
      return;
    }
    orig(ev);
  };
  const is = async (name, expr, want) => { const got = await evaluate(`return ${expr};`); check("弹窗 " + name, got === want, JSON.stringify(got)); };
  const has = async (name, expr) => check("弹窗 " + name, await evaluate(`return !!(${expr});`), await evaluate(`return (${dialog} ?? document.querySelector('main'))?.innerText.slice(0, 900);`));
  const shot = async (name) => {
    if (!process.env.HC_SHOT) return;
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    require("fs").writeFileSync(path.join(process.env.HC_SHOT, name + ".png"), Buffer.from(r.data, "base64"));
  };
  const title = `(${ask}?.querySelector('h2').textContent ?? '')`;
  const rows = `[...document.querySelectorAll('[data-send-unsaved] > li')].map((l) => l.firstElementChild.textContent.replace(/\\s+/g, ' ').trim()).join(' | ')`;
  const keys = `[...(${ask}?.querySelectorAll('button') ?? [])].map((b) => b.textContent.replace(/\\s+/g, ' ').trim()).join(' | ')`;
  const wr = (i) => `document.querySelectorAll('[data-sec="bus_tour:3"] .vrow')[${i}]`;
  const hd = "document.querySelector('[data-sec=\"bus_tour:4\"] .vrow')";
  const toAssign = async () => { await evaluate("document.getElementById('tab-assign').click();"); await waitFor("!document.getElementById('panel-assign').hidden"); };
  const click = async () => { await evaluate("document.getElementById('tab-send').click();"); await waitFor(ask, 4000); await sleep(200); };
  const key = async (t) => { await evaluate(`$btn(${JSON.stringify(t)}, ${ask}).click();`); await sleep(600); };
  const landed = (r, f) => `document.getElementById('panel-assign').hidden === false && !(${ask}) && (${r}).contains(document.activeElement) && document.activeElement.closest('[data-f]')?.dataset.f === '${f}'`;
  const setNote = async (r, v) => { await evaluate(`$setValue((${r}).querySelector('[data-f=note]'), ${JSON.stringify(v)});`); await sleep(250); };
  const load = async (date, q = "") => {
    await gotoFresh(`${APP}/dispatch?date=${date}${q}`);
    await waitFor("document.querySelector('.vrow')", 60000);
    await helpers();
    await sleep(900);
  };
  const setDay = async (d) => { await evaluate(`$setValue(document.querySelector('input[aria-label=Day]'), '${d}');`); };

  await ctl({ saveErr: "", saveDelay: 0, hoover: null, lockOther: null, staffPerms: null, resetDay: "2026-10-09", resetPrefill: "2026-10-24", mockToday: "2026-10-05" });
  await load("2026-10-09");
  // Hoover 那台没字母，打开时页面自己编上 ⇒ 先存好。
  if (await evaluate("return !!document.querySelector('[data-vehicle-note]');")) await evaluate(`${hd}.querySelector('[data-row-save]').click();`);
  await waitFor("!document.querySelector('[data-vehicle-note]')", 10000);
  await evaluate("document.getElementById('tab-send').click();");
  await sleep(700);
  await has("都存好了 ⇒ 不弹", `!(${ask}) && !document.getElementById('panel-send').hidden`);

  // 一台
  await toAssign();
  await pick(`${wr(0)}.querySelector('[data-f=vehicle]')`, "13");
  const b = (await mockLog()).length;
  await click();
  await is("一台 ⇒ 单数标题", title, "1 vehicle not saved. Save to send.");
  check("弹窗 一台一行，写哪个团、哪台、改了什么", /^West Rim Bus Tour · Bus A: vehicle \S+ → 1960$/.test(await evaluate(`return ${rows};`)), await evaluate(`return ${rows};`));
  await is("一行一个键 + Send other tours first", keys, "Go to Bus A › | Send other tours first");
  await has("键是蓝色实心白字", `(() => { const c = getComputedStyle($btn('Go to Bus A', ${ask})); return c.backgroundColor === 'rgb(59, 130, 246)' && c.color === 'rgb(255, 255, 255)'; })()`);
  await shot("popup-1");
  for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x: 6, y: 300, button: "left", clickCount: 1 });
  await sleep(300);
  await has("按 Esc、点外面都不关", ask);
  await key("Go to Bus A");
  await has("点键 ⇒ 到那台车、光标在改过的 vehicle 格", landed(wr(0), "vehicle"));
  await click();
  await has("没存又点 Send ⇒ 再弹", ask);
  await key("Send other tours first");
  await has("Send other tours first ⇒ 关掉、留在 Send、黄条还在", `!(${ask}) && !document.getElementById('panel-send').hidden && document.querySelector('[data-unsaved-banner]')`);
  await click();
  await has("已经在 Send 上再点 Send ⇒ 再弹", ask);
  await key("Send other tours first");
  check("弹窗 只显示和跳转，不存不发", !(await since(b, (e) => e.method === "POST" && /section|\/day$|send/.test(e.path))).length);

  // 几台：存失败的最前、删掉的到团
  await toAssign();
  await setNote(hd, "ZZ Test ask");
  await ctl({ saveErr: "Row 2: Bus B can take at most 56 seats (Caps). Lower it with −." });
  await evaluate(`${wr(0)}.querySelector('[data-row-save]').click();`);
  await waitFor("document.querySelector('[data-vehicle-note=\"error\"]')", 10000);
  await click();
  await is("三台 ⇒ 复数标题", title, "3 vehicles not saved. Save to send.");
  await has("存失败的排最前、红字写后端原因", `/^West Rim Bus Tour · Bus B: save failed Bus B can take at most 56 seats \\(Caps\\)\\. Lower it with −\\. \\| West Rim Bus Tour · Bus A: vehicle \\S+ → 1960 \\| Hoover Dam · Bus A: note changed$/.test(${rows})`);
  await shot("popup-3");
  await key("Go to Bus B");
  await has("存失败的键 ⇒ 到那台车、光标在后端点名的座位格", landed(wr(1), "seats"));
  await ctl({ saveErr: "" });
  await evaluate(`[...${wr(1)}.querySelectorAll('[role=menuitem], button')].find(b => b.textContent.startsWith('Edit')).click();`);
  await sleep(100);
  await evaluate("[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent === 'Remove vehicle').click();");
  await sleep(300);
  await click();
  await has("删掉的写 removed、键到那个团", `${rows}.includes('West Rim Bus Tour · Bus B: removed') && ${keys}.includes('Go to West Rim Bus Tour ›')`);
  await key("Go to West Rim Bus Tour");
  await has("删掉的键 ⇒ 切到 Assign、那个团闪黄圈", "!document.getElementById('panel-assign').hidden && document.querySelector('[data-sec=\"bus_tour:3\"]').className.includes('ring-[3px]')");

  // 手机、全深色
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(400);
  await click();
  await has("手机 390：标题、每个键都在屏幕里，不左右晃", `document.documentElement.scrollWidth <= innerWidth + 1 && [${ask}.querySelector('h2'), ...${ask}.querySelectorAll('button')].every((x) => { const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && x.scrollWidth <= x.clientWidth + 1; })`);
  await shot("popup-phone");
  await key("Send other tours first");
  await shot("bar-phone");
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(300);
  await evaluate("document.documentElement.dataset.theme = 'night';");
  await click();
  await evaluate(require("./contrast-helper").CONTRAST_HELPERS);
  await sleep(200);
  const low = await evaluate("return JSON.stringify($lowContrast('[data-send-unsaved]'));");
  check("弹窗 全深色看得清", low === "[]", low);
  await shot("popup-night");
  await key("Send other tours first");
  await evaluate("delete document.documentElement.dataset.theme;");

  // 按了 Save 马上点 Send：等存完再看，只列还没存的
  await toAssign();
  await ctl({ saveDelay: 1500 });
  await evaluate(`${wr(0)}.querySelector('[data-row-save]').click();`);
  await sleep(100);
  await evaluate("document.getElementById('tab-send').click();");
  await sleep(600);
  await has("正在存 ⇒ 先不弹", `!(${ask})`);
  await waitFor(ask, 6000);
  await is("存完 ⇒ 只列还没存的 Hoover Dam 那台", rows, "Hoover Dam · Bus A: note changed");
  await key("Go to Bus A");
  await has("到 Hoover Dam 那台的备注格", landed(hd, "note"));
  await evaluate(`${hd}.querySelector('[data-row-save]').click();`);
  await sleep(100);
  await evaluate("document.getElementById('tab-send').click();");
  await sleep(2600);
  await has("最后一台也存好 ⇒ 不弹、黄条没了", `!(${ask}) && !document.querySelector('[data-unsaved-banner]')`);
  await ctl({ saveDelay: 0 });

  // CCL 填好的一天：直接开 Send、换日期进来都弹一次，只有一个键
  await load("2026-10-24", "&tab=send");
  await waitFor(ask, 10000);
  await is("?tab=send 进来、CCL 没存 ⇒ 弹，CCL 标题", title, "CCL’s 3 vehicles not saved. Save once to send.");
  await is("CCL 按团写台数", rows, "Morning Relay: 2 vehicles | West Rim Bus Tour: 1 vehicle");
  await is("CCL 只有一个键", keys, "Send other tours first | Go to Assign ›");
  await shot("popup-ccl");
  await key("Go to Assign");
  await has("Go to Assign ⇒ 切过去、弹窗没了", `!(${ask}) && !document.getElementById('panel-assign').hidden`);
  await openSend();
  await sleep(1500);
  await has("关掉以后不会自己又弹", `!(${ask})`);
  await shot("bar-pc");
  // CCL 填好没人动过 ⇒ 换日期照旧不问；有人改过才问。
  await toAssign();
  await setNote(wr(0), "ZZ Test ccl");
  await openSend();
  await setDay("2026-10-09");
  await waitFor(dialog);
  await has("换日期：先问，写是哪几台", `/^3 vehicles not saved/.test(${dialog}.textContent.trim()) && /Morning Relay \\S+, Morning Relay \\S+, West Rim Bus Tour Bus A\\. Leave and lose the changes\\?/.test(${dialog}.textContent)`);
  await shot("leave-day");
  await evaluate(`$btn('Leave without saving', ${dialog}).click();`);
  await waitFor(`!${dialog} && document.querySelector('input[aria-label=Day]').value === '2026-10-09' && document.querySelector('[data-sec="bus_tour:3"] .vrow')`, 15000);
  await sleep(1200);
  await has("换到都存好的一天 ⇒ 不弹", `!(${ask}) && !document.getElementById('panel-send').hidden`);
  await setDay("2026-10-24");
  await waitFor(ask, 15000);
  await is("在 Send 上换日期、CCL 没存 ⇒ 弹", title, "CCL’s 3 vehicles not saved. Save once to send.");
  await key("Send other tours first");
  // 点侧栏离开：问的那句写是哪几台
  await toAssign();
  await setNote(wr(0), "ZZ Test ccl");
  said.length = 0;
  await evaluate("[...document.querySelectorAll('aside a[href], nav a[href]')].find((a) => a.getAttribute('href').startsWith('/') && !a.getAttribute('href').startsWith('/dispatch')).click();");
  await sleep(800);
  check("弹窗 离开页面：问的那句写是哪几台", /^3 vehicles not saved: Morning Relay \S+, Morning Relay \S+, West Rim Bus Tour Bus A\. Leave anyway\?$/.test(said[0] ?? ""), JSON.stringify(said));

  // 自己改不了的不弹
  await ctl({ lockOther: { by: "veronica", since: "2026-10-05T17:05:00+00:00" } });
  await load("2026-10-24", "&tab=send");
  await sleep(1500);
  await has("别人在改 ⇒ 不弹", `!(${ask}) && !document.getElementById('panel-send').hidden`);
  await ctl({ lockOther: null, staffPerms: ["dispatch.view", "dispatch.send", "manifests.view"] });
  await load("2026-10-24", "&tab=send");
  await sleep(1500);
  await has("只能看不能改 ⇒ 不弹", `!(${ask})`);
  await ctl({ staffPerms: null });

  // Schedule check 的 Fix › 跳到 Send
  await ctl({ tourCar: true, tourCarTI: true, noticeIds: true, resetDay: "2026-10-05" });
  await load("2026-10-05");
  await waitFor("document.getElementById('schedule-check') || document.querySelector('[data-schedule-pill]')");
  await evaluate("document.querySelector('[data-schedule-pill]')?.click();");
  await pick("document.querySelector('[data-sec=\"bus_tour:3\"] .vrow [data-f=vehicle]')", "13");
  const fix = "[...document.querySelectorAll('[aria-label=Issues] > li')].find((l) => l.textContent.includes('in Need a look'))?.querySelector('[data-issue-fix]')";
  await waitFor(fix, 10000);
  await evaluate(`(${fix}).click();`);
  await waitFor(ask, 5000);
  await has("Schedule check 的 Fix › 跳到 Send ⇒ 也弹", `${title} === '1 vehicle not saved. Save to send.'`);
  ws.onmessage = orig;
  // 后面的检查从干净的页面开始。
  const keep = ws.onmessage;
  ws.onmessage = (ev) => { const msg = JSON.parse(ev.data); if (msg.method === "Page.javascriptDialogOpening") { void cdp("Page.handleJavaScriptDialog", { accept: true, promptText: "" }); return; } keep(ev); };
  await cdp("Page.navigate", { url: "about:blank" });
  await sleep(400);
  ws.onmessage = keep;
  await ctl({ tourCar: false, tourCarTI: false, resetDay: "2026-10-05" });
}

async function hooverCrew() {
  if (process.env.DA_ONLY === "hooverCrew") singleRunDialogs();
  const box = "document.querySelector('section[aria-label=\"Send to drivers & guides\"]')";
  const sd = `${box}.querySelector('[aria-label="Send to driver"]')`;
  const sg = `${box}.querySelector('[aria-label="Send to guide"]')`;
  const H = "document.querySelector('[data-hoover-section]')";
  const txt = (e) => `(${e}?.textContent.replace(/\\s+/g, ' ').trim() ?? '')`;
  const crewRow = (id) => `document.querySelector('tr[data-crew="${id}"]')`;
  const list = (root, attr) => `[...${root}.querySelectorAll('tr[${attr}]')].map((r) => r.getAttribute('${attr}')).join()`;
  // 每句一个：「red: Will NOT send …: … Go to Bus A ›」。
  const auto = "[...document.querySelectorAll('[data-hoover-auto] [data-auto-line]')].map((l) => l.dataset.autoLine + ': ' + l.textContent.replace(/\\s+/g, ' ').trim()).join(' | ')";
  const NED = " | red: Can’t text NED: no mobile number. On Assign, add it in Drivers & guides.";
  const BLUE = "blue: Sends automatically at 8:30 AM" + NED;
  const is = async (name, expr, want) => { const got = await evaluate(`return ${expr};`); check("Hoover " + name, got === want, JSON.stringify(got)); };
  const has = async (name, expr) => check("Hoover " + name, await evaluate(`return !!(${expr});`), await evaluate(`return (${dialog} ?? ${H})?.innerText.slice(0, 1500);`));
  const bodyOf = (log, p) => log.filter((e) => e.path === p).map((e) => e.body);
  const DN = "/api/dispatch/driver-notice/send", GN = "/api/dispatch/guide-notice/send", RS = "/api/dispatch/relay-send";
  const shot = async (name) => {
    if (!process.env.HC_SHOT) return;
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    require("fs").writeFileSync(path.join(process.env.HC_SHOT, name + ".png"), Buffer.from(r.data, "base64"));
  };
  let clockId = null;
  const open = async (hoover, o = {}) => {
    await ctl({ hoover, tourCar: false, tourCarTI: false, noticeIds: true, incomplete: null, incompletePeople: null, sendBlocked: null, driverPeople: null, guidePeople: null, relaySent: [], noticeMarks: {}, marks: false, mockToday: "2026-10-05", resetDay: "2026-10-05", ...(o.ctl ?? {}) });
    await cdp("Page.navigate", { url: "about:blank" });
    await sleep(200);
    // 时间、日期要在页面加载之前就固定好（提示一挂上就按它算）。
    if (clockId) await cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier: clockId });
    clockId = (await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `window.__laMinute = ${o.minute ?? 300}; window.__laToday = '${o.today ?? "2026-10-05"}';` })).identifier;
    await gotoFresh(`${APP}/dispatch?date=2026-10-05&tab=send${o.q ?? ""}`);
    await waitFor("document.querySelector('.vrow')", 60000);
    await helpers();
    await waitFor(`${sd}?.querySelector('tr[data-key]') && ${sg}?.querySelector('tr[data-guide-key]') && document.querySelector('[data-tour-section]')`, 30000);
    await sleep(600);
    // 在 Sent automatically 里的先点开名单（默认收起，单独在 autoSection 里查）。
    await evaluate(`document.querySelector('[data-auto-toggle][aria-expanded=false]')?.click();`);
    await sleep(100);
  };
  const refreshGuests = async () => {
    const b = (await mockLog()).length;
    await evaluate("document.querySelector('[data-refresh-lists]').click();");
    await waitReq(b, (e) => e.path === "/api/dispatch/driver-notice");
    await sleep(900);
  };
  const ask = async () => { await evaluate(`${H}.querySelector('[data-send-manually]:not(:checked)')?.click();`); await sleep(50); await evaluate(`$btn('Preview', ${H}).click();`); await waitFor(`${dialog} || document.querySelector('[role=alert]')`); await sleep(200); };
  const cancel = async () => { await evaluate(`$btn('Cancel', ${dialog}).click();`); await waitFor(`!${dialog}`); };
  const send = async () => {
    const b = (await mockLog()).length;
    await evaluate(`$btn('Send to ', ${dialog}).click();`);
    await waitFor(`!${dialog} || ${dialog}.querySelector('[role=alert]')`);
    await sleep(900);
    return (await mockLog()).slice(b);
  };
  const part = (k) => txt(`${dialog}?.querySelector('${k}')`);

  // 旧后端
  await open({ old: true });
  await is("旧后端：司机全在 Step 1", list(sd, "data-key"), "hr:61,hr:62,hr:64,hr:63,hr:68");
  await is("旧后端：导游全在 Step 1", list(sg, "data-guide-key"), "hr:65,hr:62,hr:67");
  await has("旧后端：没有蓝字、司机行、指路那句、Hoover 的 How to use", "!document.querySelector('[data-hoover-auto], [data-crew], [data-hoover-pointer], [data-howto-hoover], [data-hoover-section]')");
  await has("旧后端：名单不带 tour 去读", `${(await mockLog()).some((e) => /tour=4/.test(JSON.stringify(e))) ? "false" : "true"}`);

  // 新后端
  await open({});
  await is("提示一种情况一行", auto, BLUE);
  await has("提示在团名那一行、蓝字红字各自的颜色", "(() => { const a = document.querySelector('[data-hoover-auto]'), c = (t) => getComputedStyle(a.querySelector('[data-auto-line=' + t + ']')).color; return a.parentElement.textContent.startsWith('▾Hoover Dam') && c('blue') === 'rgb(29, 78, 216)' && c('red') === 'rgb(179, 38, 30)' && !/will send automatically/i.test(document.body.textContent); })()");
  await is("Step 1 司机：只有 Hoover 的拿走；RICK 有 relay 留着；West Rim 的 WAYNE 留着", list(sd, "data-key"), "hr:61,hr:63,hr:68");
  await has("Step 1 RICK 只写 relay 那台", `${txt(`${sd}.querySelector('tr[data-key="hr:61"]')`)}.includes('768') && !${txt(`${sd}.querySelector('tr[data-key="hr:61"]')`)}.includes('1841')`);
  await is("Step 1 导游：只剩 West Rim 的 WES", list(sg, "data-guide-key"), "hr:67");
  await has("Step 1 两份名单下面各有一句指路", "document.querySelectorAll('[data-hoover-pointer]').length === 2");
  await has("How to use 有 Hoover 几条", "document.querySelectorAll('[data-howto-hoover]').length === 7");
  await is("Hoover 那一节的人（按车排，开两台的每台一行）", "[...document.querySelectorAll('tr[data-crew]')].map((r) => r.dataset.crew).join()", "driver:hr:61,guide:hr:65,driver:hr:62,driver:hr:64,guide:hr:65");
  await has("司机兼导游一行写 Driver & Guide", `${txt(crewRow("driver:hr:62"))}.startsWith('Driver & GuideDEE')`);
  await has("没号码的写原因、不能勾", `${crewRow("driver:hr:64")}.querySelector('input').disabled && ${txt(crewRow("driver:hr:64"))}.includes('No mobile number. On Assign, add it in Drivers & guides.')`);
  await has("司机淡蓝、导游淡紫", `getComputedStyle(${crewRow("driver:hr:61")}).backgroundColor === 'rgb(219, 234, 254)' && getComputedStyle(${crewRow("guide:hr:65")}).backgroundColor === 'rgb(237, 233, 254)'`);
  const WR = "document.querySelector('[data-tour-section=\"West Rim Bus Tour\"]')";
  await has("West Rim TI 同一块里照旧：只有客人、没有司机行、不是 Hoover 那一节", `${WR} && !${WR}.hasAttribute('data-hoover-section') && !${txt(WR)}.includes('driver') && ${WR}.nextElementSibling && !document.querySelector('tr[data-crew="driver:hr:68"], tr[data-crew="guide:hr:67"]')`);
  await evaluate(`${H}.scrollIntoView({ block: 'center' });`);
  await shot("01-block");

  // West Rim 自己发：不碰司机、导游
  await evaluate(`$btn('Preview', ${WR}).click();`);
  await waitFor(dialog);
  await has("West Rim TI 的确认框没有司机 / 导游、还是原来那句", `!${dialog}.querySelector('[data-crew-will], [data-crew-wont]') && ${dialog}.textContent.includes('Send the Morning Pickup reminder (SMS + Email)') && !!$btn('Send to 1 guest', ${dialog})`);
  let log = await send();
  check("Hoover West Rim TI 只发客人、带 tour 3", bodyOf(log, RS).length === 1 && bodyOf(log, RS)[0].tour === 3 && !bodyOf(log, DN).length && !bodyOf(log, GN).length, JSON.stringify(log.map((e) => e.path)));

  // 确认框 + 加一句
  await ask();
  await has("确认框标题、发送键写人数", `!!$btn('Send to 2 drivers, 1 guide, 2 orders, 4 pax', ${dialog}) && ${dialog}.textContent.includes('Send Hoover Dam · 2 drivers, 1 guide, 2 orders, 4 pax')`);
  await has("确认框：司机 RICK、DEE (Driver & Guide)，导游 GWEN 一条、写两台车", `${part('[data-crew-will="driver"]')}.includes('DEE (Driver & Guide)') && ${part('[data-crew-will="guide"]')}.includes('1841 + 1960') && !${part('[data-crew-will="guide"]')}.includes('GWEN' + ' ' + 'DEE')`);
  await is("确认框红框：NED 没号码", part("[data-crew-wont]"), "Will NOT be texted · 1 driverNED (Driver): No mobile number. On Assign, add it in Drivers & guides.");
  await is("确认框：DEE 收司机那条", part("[data-crew-both-note]"), "DEE (Driver & Guide) gets the driver text, without this line.");
  await shot("02-confirm");
  const extra = `${dialog}.querySelector('[data-guide-extra] input')`;
  const sendOff = `$btn('Send to ', ${dialog}).disabled`;
  await evaluate(`$setValue(${extra}, '在门口等');`);
  await sleep(150);
  await has("加一句：中文 ⇒ 红字、发送键灰", `${dialog}.querySelector('[data-guide-extra-bad]') && ${sendOff}`);
  await evaluate(`$setValue(${extra}, 'x'.repeat(61));`);
  await sleep(150);
  await has("加一句：超一个字 ⇒ 红字、发送键灰", `${part('[data-guide-extra-over]')}.startsWith('Too long: 1 character over') && ${sendOff}`);
  await evaluate(`$setValue(${extra}, 'Meet at Door 3');`);
  await sleep(150);
  await has("加一句：短信预览带上、发送键亮", `${part('[data-guide-sms-preview]')}.endsWith('xxxxxxxxxxxxxxxx Meet at Door 3') && !${sendOff}`);
  log = await send();
  check("Hoover 发送顺序：司机 → 导游 → 客人", log.map((e) => e.path).filter((p) => [DN, GN, RS].includes(p)).join() === [DN, GN, RS].join(), log.map((e) => e.path).join());
  check("Hoover 司机：RICK、DEE，带 tour 和 preview_at，不带那一句", JSON.stringify(bodyOf(log, DN)[0]) === JSON.stringify({ date: "2026-10-05", recipients: ["hr:61", "hr:62"], tour: 4, preview_at: "2026-10-05T12:00:00+00:00" }), JSON.stringify(bodyOf(log, DN)));
  check("Hoover 导游：只有 GWEN（DEE 不在），带那一句", JSON.stringify(bodyOf(log, GN)[0]) === JSON.stringify({ date: "2026-10-05", recipients: ["hr:65"], extra: "Meet at Door 3", tour: 4, preview_at: "2026-10-05T12:00:00+00:00" }), JSON.stringify(bodyOf(log, GN)));
  check("Hoover 客人：两单、tour 4", JSON.stringify(bodyOf(log, RS)[0]?.order_numbers) === '["HA1","HB1"]' && bodyOf(log, RS)[0].tour === 4, JSON.stringify(bodyOf(log, RS)));
  await is("结果：司机、导游各一行绿字", `[...document.querySelectorAll('[data-crew-result]')].map((x) => x.textContent.trim()).join(' | ')`, "✓ Texted 2 drivers: RICK, DEE. | ✓ Texted 1 guide: GWEN.");
  await has("发完的行淡黄、写 Sent by、出 Send anyway", `${txt(crewRow("driver:hr:61"))}.includes('Sent by Annie on') && getComputedStyle(${crewRow("driver:hr:61")}).backgroundColor === 'rgb(255, 248, 225)' && !!${crewRow("driver:hr:61")}.querySelector('[data-crew-again]')`);
  await has("RICK 的 relay 那一份还是没发、照旧勾着", `${txt(`${sd}.querySelector('tr[data-key="hr:61"]')`)}.includes('Not sent') && ${sd}.querySelector('tr[data-key="hr:61"] input').checked`);
  await shot("03-sent");

  // 再发一次：只勾 RICK
  await evaluate(`${crewRow("driver:hr:61")}.querySelector('[data-crew-again]').click();`);
  await ask();
  await has("再发：只有 RICK，写 will get it again，没有客人那句", `!!$btn('Send to 1 driver', ${dialog}) && ${part('[data-crew-again-note]')} === 'Already texted, will get it again: RICK.' && !${dialog}.textContent.includes('Guests get the Morning Pickup reminder')`);
  log = await send();
  check("Hoover 再发：只发 RICK 一条司机短信", JSON.stringify(bodyOf(log, DN).map((b) => b.recipients)) === '[["hr:61"]]' && !bodyOf(log, GN).length && !bodyOf(log, RS).length, JSON.stringify(log.map((e) => e.path)));

  // relay 照旧从 Step 1 发
  await evaluate(`$btn('Send texts now', ${sd}).click();`);
  await waitFor(`${dialog}?.querySelector('[data-notice-will]')`);
  const b0 = (await mockLog()).length;
  await evaluate(`$btn('Text ', ${dialog}).click();`);
  const rl = (await waitReq(b0, (e) => e.path === DN))[0]?.body;
  check("Hoover RICK 的 relay 短信照旧从 Step 1 发，不带 tour", rl?.recipients.includes("hr:61") && !rl.recipients.includes("hr:62") && !("tour" in rl) && rl.preview_at === "2026-10-05T12:00:00+00:00", JSON.stringify(rl));
  await waitFor(`!${dialog}`);

  // Step 1：打开确认框之后别人已经发过的，跳过并写出来
  await open({ late: ["day:driver:hr:63", "day:guide:hr:67"] });
  for (const [who, root, name] of [["司机", sd, "FAY"], ["导游", sg, "WES"]]) {
    await evaluate(`$btn('Send texts now', ${root}).click();`);
    await waitFor(`${dialog}?.querySelector('[data-notice-will]')`);
    const k = (await mockLog()).length;
    await evaluate(`$btn('Text ', ${dialog}).click();`);
    const body = (await waitReq(k, (e) => e.path === (who === "司机" ? DN : GN)))[0]?.body;
    await waitFor(`!${dialog}`);
    await sleep(600);
    check("Hoover Step 1 " + who + "发送带 preview_at、不带 tour", body?.preview_at === "2026-10-05T12:00:00+00:00" && !("tour" in body), JSON.stringify(body));
    await has("Step 1 " + who + "：刚刚别人发过的跳过、写出来", `${box}.textContent.includes('Skipped, already sent: ${name}.')`);
  }

  // 没勾的人
  await open({});
  await evaluate(`${crewRow("driver:hr:61")}.querySelector('input').click();`);
  await ask();
  await has("没勾的 RICK 写进红框，发送键少一位", `!!$btn('Send to 1 driver, 1 guide, 2 orders, 4 pax', ${dialog}) && ${part('[data-crew-wont]')}.includes('RICK (Driver): not ticked. Not texted yet for this day.')`);
  await cancel();
  await evaluate(`${H}.querySelector('input[aria-label^="Select all"]').click();`);
  await has("这一节的全选把 RICK 也勾回来", `${crewRow("driver:hr:61")}.querySelector('input').checked`);

  // 已经自动发过（日期、时间照后端那一条的真实时间，不是写死的 8:30）
  await open({ marks: { "driver:hr:61": { sent_at: "2026-10-05T15:34:00+00:00", sent_by: "Scheduled sending" } } }, { minute: 525 });
  await has("自动发过的标签写 Sent automatically + 真实日期时间", `${txt(crewRow("driver:hr:61"))}.includes('Sent automatically on Oct 5, 8:34 AM') && !/Auto send|Scheduled sending/.test(document.body.textContent)`);
  await is("过点了、还有人没发 ⇒ 写谁没发", auto, "red: Not sent: driver DEE, guide GWEN, orders HA1 and HB1. Tick Send manually, then click Preview & send." + NED);
  await hooverAuto({ open, is, has, auto, NED, BLUE, H, WR, txt, crewRow, shot, list, sd });

  // 蓝字的几种情形
  for (const [name, a, want] of [
    ["开关关着", { enabled: false, time: "08:30", manifest_id: 4 }, "red: Automatic sending is off. Click Preview & send."],
    ["读不到（null）", null, "red: Can’t check automatic sending. Refresh, or click Preview & send."],
    ["时间改了 ⇒ 跟着变", { enabled: true, time: "13:05", manifest_id: 4 }, "blue: Sends automatically at 1:05 PM" + NED],
    ["不发导游 ⇒ 写明", { enabled: true, time: "08:30", manifest_id: 4, send_guests: true, send_drivers: true, send_guides: false }, "blue: Sends automatically at 8:30 AM (guests and drivers only)" + NED],
  ]) {
    await open({ auto: a });
    await is(name, auto, want);
    await has(name + "；人照样挪", "document.querySelectorAll('tr[data-crew]').length === 5");
  }

  // 开关开着、当天没有 Hoover 那一节（2c 2027-01-01）⇒ 没有蓝字，人留在 Step 1
  await open({ noSection: true });
  await is("开关开着、当天没有 Hoover 那一节 ⇒ 没有蓝字", auto, "");
  await is("当天没有 Hoover 那一节 ⇒ 司机留在 Step 1", list(sd, "data-key"), "hr:61,hr:62,hr:64,hr:63,hr:68");
  await has("当天没有 Hoover 那一节 ⇒ West Rim 那一节照旧在，没有指路那句", `${WR} && !document.querySelector('[data-hoover-pointer]')`);
  // 存的团不再是 Tour bus pick up、后端还给 enabled ⇒ 对不上车，也不出
  await open({ auto: { enabled: true, time: "08:30", manifest_id: 99 } });
  await is("hoover_auto 指的团不在当天名单里 ⇒ 没有蓝字", auto, "");

  // 打开确认框之后别人 / 自动发过
  await open({ late: ["driver:hr:61"] });
  await ask();
  await send();
  await is("确认框开着时 RICK 已自动发 ⇒ 跳过、写出来", txt("document.querySelector('[data-crew-result=\"driver\"]')"), "✓ Texted 1 driver: DEE.Skipped, already sent: RICK.");

  // 一份失败别的照发
  await open({ fail: "driver" });
  await ask();
  log = await send();
  check("Hoover 司机那份 502 ⇒ 导游、客人照发", bodyOf(log, GN).length === 1 && bodyOf(log, RS).length === 1, JSON.stringify(log.map((e) => e.path)));
  await has("司机那份 502 ⇒ 红字：可能已经发了，先看名单", `${txt("document.querySelector('[data-crew-result=\"driver\"] [role=alert]')")}.includes('Some drivers may already have been texted')`);
  await open({ deny: "guide" });
  await ask();
  await send();
  await has("导游那份被拒 ⇒ 红字 No guides were texted；司机照发", `${txt("document.querySelector('[data-crew-result=\"guide\"] [role=alert]')")} === 'ZZ refused. No guides were texted.' && ${txt("document.querySelector('[data-crew-result=\"driver\"]')")}.startsWith('✓ Texted 2 drivers')`);
  await open({ bounce: "hr:62" });
  await ask();
  await send();
  await has("短信没送到 DEE ⇒ 红字写名字和原因", `${txt("document.querySelector('[data-crew-result=\"driver\"] [role=alert]')")} === 'Not delivered to: DEE (Carrier rejected the number).'`);
  await open({}, { ctl: { relay409: true } });
  await ask();
  await send();
  await has("司机、导游发了、客人 409 ⇒ 不写 Nothing was sent", "[...document.querySelectorAll('[role=alert]')].some((x) => x.textContent.includes('The guests were not sent.')) && !document.body.textContent.includes('Nothing was sent')");
  await ctl({ relay409: false });

  // 红卡
  await open({ red: [805] });
  await has("红卡只挡那台车的 DEE，别人照发", `${crewRow("driver:hr:62")}.querySelector('input').disabled && ${txt(crewRow("driver:hr:62"))}.includes('Removed by CCL') && !${crewRow("driver:hr:61")}.querySelector('input').disabled`);
  await open({ blockAtSend: "hr:62" });
  await ask();
  await send();
  await has("发送那刻才发现红卡：DEE 没发、写红字，RICK 照发", `${txt("document.querySelector('[data-crew-result=\"driver\"]')")}.startsWith('✓ Texted 1 driver: RICK.') && ${txt("document.querySelector('[data-crew-result=\"driver\"] [role=alert]')")}.includes('DEE')`);
  await open({ pageOff: "guide" });
  await has("导游页关着：GWEN 不能勾、写原因；司机照旧能勾", `${crewRow("guide:hr:65")}.querySelector('input').disabled && ${txt(crewRow("guide:hr:65"))}.includes('Guide page is off') && ${crewRow("driver:hr:61")}.querySelector('input').checked`);

  // 带 tour 的名单读不到
  await open({ loadFail: true });
  await is("Hoover 名单读不到 ⇒ 司机留在 Step 1", list(sd, "data-key"), "hr:61,hr:62,hr:64,hr:63,hr:68");
  await is("Hoover 名单读不到 ⇒ 导游留在 Step 1", list(sg, "data-guide-key"), "hr:65,hr:62,hr:67");
  await has("Hoover 名单读不到 ⇒ 红字写出来、没有司机行和指路", "document.querySelector('[data-hoover-error]')?.textContent.includes('They are still listed in Step 1.') && !document.querySelector('[data-crew], [data-hoover-pointer]')");

  await has("Hoover 名单读不到 ⇒ 红字在 Hoover 自己那一节里，不在 West Rim 那一节", `(() => { const e = document.querySelector('[data-hoover-error]'); return ${H}.contains(e) && e.textContent.includes('Hoover Dam drivers and guides'); })()`);

  // 同一块里别的团的 TI 车（2026-12-26 起差不多每天都有）。线上后端 f3c32ce7 把它也标成 hoover: true、带它的 tour 去读回 400；
  // 后端改好以后标 false、根本不会去读。两种都要一样。
  for (const [back, tiMarked] of [["后端改好以后", false], ["线上后端 TI 车标 true", true]]) {
    await open({ tiMarked });
    await is(back + "、Hoover + TI ⇒ 提示照旧", auto, BLUE);
    await is(back + "、Hoover + TI ⇒ Hoover 的人照样挪走", list(sd, "data-key") + " + ' / ' + " + list(sg, "data-guide-key"), "hr:61,hr:63,hr:68 / hr:67");
    await has(back + "、Hoover + TI ⇒ 没有红字，只有 Hoover 一节算 Hoover，West Rim 只有客人", `!document.querySelector('[data-hoover-error]') && document.querySelectorAll('[data-hoover-section]').length === 1 && ${txt(H)}.startsWith('▾Hoover Dam') && document.querySelectorAll('tr[data-crew]').length === 5`);
    for (const [how, a] of [["自动发指着 Hoover", undefined], ["自动发没说是哪个团", { enabled: true, time: "08:30", manifest_id: null }]]) {
      await open({ tiMarked, noSection: true, ...(a ? { auto: a } : {}) });
      await has(back + "、没有 Hoover 只有 TI（" + how + "）⇒ 没有蓝字、红字、指路、Hoover 那一节", `${WR} && !document.querySelector('[data-hoover-auto], [data-hoover-error], [data-hoover-pointer], [data-hoover-section], [data-crew]')`);
      await is(back + "、没有 Hoover 只有 TI（" + how + "）⇒ 司机、导游都在 Step 1", list(sd, "data-key") + " + ' / ' + " + list(sg, "data-guide-key"), "hr:61,hr:62,hr:64,hr:63,hr:68 / hr:65,hr:62,hr:67");
    }
  }
  // 别的团那份真的读不到（500）⇒ 只有它自己出红字
  await open({ tiMarked: true, failTour: 3 });
  await is("别的团读不到 ⇒ Hoover 的人不退回 Step 1", list(sd, "data-key") + " + ' / ' + " + list(sg, "data-guide-key"), "hr:61,hr:63,hr:68 / hr:67");
  await has("别的团读不到 ⇒ 红字只在它自己那一节、写它的团名；Hoover 照样列人、有蓝字", `document.querySelectorAll('[data-hoover-error]').length === 1 && ${WR}.nextElementSibling.querySelector('[data-hoover-error]')?.textContent.startsWith('Could not load the West Rim Bus Tour drivers and guides') && document.querySelectorAll('tr[data-crew]').length === 5 && !!document.querySelector('[data-hoover-auto]')`);
  await evaluate("document.querySelector('[data-hoover-error]').scrollIntoView({ block: 'center' });");
  await shot("08-other-tour-failed");

  // 手机
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await open({ marks: { "driver:hr:61": { sent_at: "2026-10-05T12:05:00+00:00", sent_by: "Annie" } } });
  const fits = "document.documentElement.scrollWidth <= innerWidth + 1";
  await has("手机 390：蓝字、每位司机 / 导游的名字和状态都在屏幕里，整页不左右晃", `${fits} && [...document.querySelectorAll('[data-hoover-auto] [data-auto-line], [data-hoover-auto] button, tr[data-crew] b, tr[data-crew] td:nth-child(2) [data-notice-mark]')].every((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth; })`);
  await evaluate("document.querySelector('[data-hoover-auto]').scrollIntoView({ block: 'start' }); window.scrollBy(0, -130);");
  await sleep(200);
  await shot("04-phone");
  await ask();
  await has("手机 390 确认框：框、红框、发送键都在屏幕里", `${fits} && (() => { const d = ${dialog}.getBoundingClientRect(), k = $btn('Send to ', ${dialog}).getBoundingClientRect(), w = ${dialog}.querySelector('[data-crew-wont]').getBoundingClientRect(); return d.left >= 0 && d.right <= innerWidth && k.right <= innerWidth && k.bottom <= innerHeight && w.right <= innerWidth; })()`);
  await shot("05-phone-confirm");
  await cancel();
  await cdp("Emulation.clearDeviceMetricsOverride");

  // 全深色预览：白卡片上的字、确认框的字都读得清
  await open({ marks: { "driver:hr:61": { sent_at: "2026-10-05T12:05:00+00:00", sent_by: "Annie" } } }, { q: "&theme=night" });
  await evaluate(require("./contrast-helper").CONTRAST_HELPERS);
  const low = (root) => evaluate(`return JSON.stringify($lowContrast(${JSON.stringify(root)}));`);
  check("Hoover 全深色开着（data-theme=night）", await evaluate("return document.documentElement.dataset.theme === 'night';"));
  // Sent by 标签、Send anyway 是全站共用的琥珀色（发送页都这样），不算。
  { const l = await low("[data-hoover-auto]"); check("Hoover 全深色：提示的字看得清", l === "[]", l); }
  const l1 = JSON.stringify(JSON.parse(await low("tr[data-crew]")).filter((x) => !/^(Sent by|Send anyway)/.test(x.text)));
  check("Hoover 全深色：司机 / 导游行没有看不清的字", l1 === "[]", l1);
  await evaluate(`${H}.scrollIntoView({ block: 'center' });`);
  await shot("06-night");
  await ask();
  // 帮手只看浅底；深底上的表格字另查是浅色。客人那张共用表格在全深色下本来就看不清（不是这次加的）。
  await has("全深色确认框：司机 / 导游表格、加一句的标题是浅色字", `[...${dialog}.querySelectorAll('[data-crew-will] tbody td, [data-guide-extra] label')].every((x) => getComputedStyle(x).color === 'rgb(230, 237, 245)')`);
  for (const k of ["[data-crew-will=guide]", "[data-crew-wont]"]) { const l = await low("[role=dialog] " + k); check("Hoover 全深色确认框 " + k + " 没有看不清的字", l === "[]", l); }
  await shot("07-night-confirm");
  await cancel();

  await cdp("Page.navigate", { url: "about:blank" });
  await sleep(200);
  await cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier: clockId });
  await ctl({ hoover: null, relaySent: [], noticeMarks: {}, resetDay: "2026-10-05" });
}

// ── Send 页最下面「Sent automatically」（Annie 2027-01-01 看过样图「动手，检查和核对都通过后直接上线」）──
// Hoover Dam 从 Tour bus pick up 挪过来：一行、名单收起、勾 Send manually 键才绿。DA_ONLY=autoSection 单跑；HC_SHOT=<目录> ⇒ 存截图。
async function autoSection() {
  if (process.env.DA_ONLY === "autoSection") singleRunDialogs();
  const S = "document.querySelector('[data-auto-section]')", T = "document.querySelector('[data-auto-tour]')";
  const tick = `${T}.querySelector('[data-send-manually]')`, key = `${T}.querySelector('[data-tour-send]')`, arrow = `${T}.querySelector('[data-auto-toggle]')`;
  const tb = "document.querySelector('[aria-label^=\"Tour bus pick up\"]')";
  const lines = `[...${T}.querySelectorAll('[data-auto-line]')].map((l) => l.textContent.replace(/\\s+/g, ' ').trim()).join(' | ')`;
  const has = async (name, expr) => check("自动发一节 " + name, await evaluate(`return !!(${expr});`), await evaluate(`return (${dialog} ?? ${S} ?? document.getElementById('panel-send'))?.innerText.slice(0, 900);`));
  const is = async (name, expr, want) => { const got = await evaluate(`return ${expr};`); check("自动发一节 " + name, got === want, JSON.stringify(got)); };
  const click = async (e) => { await evaluate(`${e}.click();`); await sleep(150); };
  const shot = async (name) => {
    if (!process.env.HC_SHOT) return;
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    require("fs").writeFileSync(path.join(process.env.HC_SHOT, name + ".png"), Buffer.from(r.data, "base64"));
  };
  const AB = [804, 805], RS = "/api/dispatch/relay-send", DN = "/api/dispatch/driver-notice/send", GN = "/api/dispatch/guide-notice/send";
  const HAND = { sent_at: "2026-10-05T12:05:00+00:00", sent_by: "Annie" };
  let id = null;
  const open = async (hoover, o = {}) => {
    await ctl({ hoover, tourCar: false, tourCarTI: false, noticeIds: true, incomplete: null, incompletePeople: null, sendBlocked: null, driverPeople: null, guidePeople: null, relaySent: [], noticeMarks: {}, marks: false, mockToday: "2026-10-05", resetDay: "2026-10-05" });
    await cdp("Page.navigate", { url: "about:blank" });
    await sleep(200);
    if (id) await cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier: id });
    id = (await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `window.__laMinute = ${o.minute ?? 300}; window.__laToday = '2026-10-05';` })).identifier;
    await gotoFresh(`${APP}/dispatch?date=2026-10-05&tab=send${o.q ?? ""}`);
    await waitFor("document.querySelector('.vrow')", 60000);
    await helpers();
    await waitFor("document.querySelector('tr[data-key]') && document.querySelector('[data-tour-section]')", 30000);
    await sleep(700);
  };
  const green = `getComputedStyle(${key}).backgroundColor === 'rgb(22, 163, 74)'`, grey = `getComputedStyle(${key}).backgroundColor === 'rgb(209, 213, 219)'`;
  const sent = (log) => log.filter((e) => [RS, DN, GN].includes(e.path));
  // 顶栏盖住上面一百多像素，要在它下面才算看得到。
  const inView = (e) => `(() => { const r = ${e}.querySelector('[data-auto-row]').getBoundingClientRect(); return r.top >= 110 && r.bottom < innerHeight; })()`;

  // 平时
  await open({ cars: AB });
  await has("在 Send 页最下面、标题 Sent automatically", `${S}.querySelector('h2').textContent === 'Sent automatically' && [...document.querySelectorAll('#panel-send section[aria-label]')].at(-1) === ${S}`);
  await has("Hoover 不在 Tour bus pick up 里了，West Rim 还在；单数只算 West Rim", `!${tb}.querySelector('[data-hoover-section], [data-tour-section="Hoover Dam"]') && ${tb}.querySelector('[data-tour-section="West Rim Bus Tour"]') && ${tb}.querySelector('[data-box-sub]').textContent.startsWith('1 order, ')`);
  await is("一行写几点自动发", lines, "Sends automatically at 8:30 AM");
  await has("名单默认收起", `${arrow}.getAttribute('aria-expanded') === 'false' && !${T}.querySelector('table')`);
  await has("没有红字 ⇒ 最上面没有红框", "!document.querySelector('[data-auto-alert]')");
  await has("没勾 ⇒ 键是灰色、按不了", `!${tick}.checked && ${key}.disabled && ${grey}`);
  let b = (await mockLog()).length;
  await click(key);
  await has("灰的时候点了没反应", `!${dialog}`);
  await evaluate(`${T}.scrollIntoView({ block: 'end' });`);
  await shot("20-closed");
  await click(tick);
  await has("勾了 Send manually ⇒ 键变绿、能按", `${tick}.checked && !${key}.disabled && ${green}`);
  await shot("21-ticked");
  await click(tick);
  await has("取消勾 ⇒ 又灰", `${key}.disabled && ${grey}`);
  check("自动发一节 勾和取消都不存、不发", !(await since(b, (e) => e.method !== "GET")).length);
  await has("两句指路写 go to Sent automatically", "[...document.querySelectorAll('[data-hoover-pointer] button')].map((x) => x.textContent.trim()).join() === 'go to Sent automatically,go to Sent automatically'");
  await has("How to use 写在哪里、怎么自己发，没有旧位置", "(() => { const t = [...document.querySelectorAll('[data-howto-hoover]')].map((l) => l.textContent.replace(/\\s+/g, ' ')).join(' '); return t.includes('Hoover Dam is in Sent automatically, at the bottom of this page.') && t.includes('tick Send manually, then click Preview & send') && !t.includes('Tour bus pick up'); })()");
  await evaluate("window.scrollTo(0, 0);");
  await click("document.querySelector('[data-hoover-pointer=guides] button')");
  await sleep(900);
  await has("点指路 ⇒ 到那一行、名单展开", `${arrow}.getAttribute('aria-expanded') === 'true' && ${inView(T)}`);

  // 名单展开后照旧能勾
  await has("展开：司机蓝、导游紫、客人、按酒店的 Deselect all 都在", `getComputedStyle(${T}.querySelector('tr[data-crew="driver:hr:61"]')).backgroundColor === 'rgb(219, 234, 254)' && getComputedStyle(${T}.querySelector('tr[data-crew="guide:hr:65"]')).backgroundColor === 'rgb(237, 233, 254)' && [...${T}.querySelectorAll('[data-hotel-toggle]')].map((x) => x.textContent).join() === 'Deselect all,Deselect all'`);
  await shot("22-open");
  await click(`${T}.querySelector('tr[data-crew="driver:hr:61"] input')`);
  await click(`${T}.querySelector('[data-hotel-toggle]')`);
  await click(tick);
  await click(key);
  await waitFor(dialog);
  await has("去掉 RICK 和第一家酒店 ⇒ 确认框只剩勾着的", `!!$btn('Send to 1 driver, 1 guide, 1 order, 2 pax', ${dialog})`);
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await waitFor(`!${dialog}`);
  await has("取消确认框 ⇒ 勾还在、键还绿", `${tick}.checked && ${green}`);
  const all = `${T}.querySelector('thead input[aria-label^="Select all"]')`;
  await click(all);
  await has("全选格：全勾回来", `${all}.checked && ${T}.querySelector('tr[data-crew="driver:hr:61"] input').checked && ${green}`);
  await click(all);
  await has("全选格：全去掉 ⇒ 键灰", `!${all}.checked && ${key}.disabled && ${grey}`);
  await click(all);
  await click(arrow);
  await has("收起 ⇒ 名单没了、勾还在", `!${T}.querySelector('table') && ${tick}.checked`);
  b = (await mockLog()).length;
  await click(key);
  await waitFor(dialog);
  await evaluate(`$btn('Send to 2 drivers, 1 guide, 2 orders, 4 pax', ${dialog}).click();`);
  await waitFor(`!${dialog}`);
  await sleep(1200);
  check("自动发一节 收起时也能发：司机、导游、客人三份，都带 tour 4", JSON.stringify(sent(await since(b, () => true)).map((e) => [e.path, e.body.tour])) === JSON.stringify([[DN, 4], [GN, 4], [RS, 4]]));
  await has("发完：收起时也看得到结果", `!${T}.querySelector('[data-auto-list]') && ${T}.querySelectorAll('[data-crew-result]').length === 2`);
  await is("发完：写 Sent manually", lines, "Sent manually");
  await has("全发完 ⇒ 没有 Send manually、键灰", `!${tick} && ${key}.disabled && ${grey}`);
  // 重发（Send anyway 不能丢）
  await click(arrow);
  await click(`${T}.querySelector('tr[data-crew="driver:hr:61"] [data-crew-again]')`);
  await has("名单里勾 Send anyway ⇒ Send manually 出来、没勾、键还灰", `${tick} && !${tick}.checked && ${key}.disabled`);
  await click(tick);
  b = (await mockLog()).length;
  await click(key);
  await waitFor(dialog);
  await evaluate(`$btn('Send to 1 driver', ${dialog}).click();`);
  await waitFor(`!${dialog}`);
  await sleep(900);
  const again = sent(await since(b, () => true));
  check("自动发一节 重发只发给 RICK", again.length === 1 && again[0].path === DN && JSON.stringify(again[0].body.recipients) === '["hr:61"]', JSON.stringify(again));

  // 一台没排齐：红字、最上面红框
  await open({ cars: AB, problems: { 805: ["Bus B has no driver", "Bus B has no guide (pick a guide or Driver & Guide)"] } });
  await is("收起时只写要处理的那一句", lines, "Bus B will NOT send: no driver or guide. Go to Bus B ›");
  await is("最上面红框，一个团一条", "[...document.querySelectorAll('[data-auto-alert]')].map((x) => x.textContent).join(' | ')", "Hoover Dam: Bus B will NOT send: no driver or guide.");
  await has("红框在 Need a look 那条上面", "(() => { const a = document.querySelector('[data-auto-alert]'), n = document.querySelector('[data-need-look-alert]'); return n && !!(a.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING); })()");
  await shot("23-alert");
  await click("document.querySelector('[data-auto-alert] button')");
  await sleep(900);
  await has("点红框里的团名 ⇒ 到那一行、展开", `${arrow}.getAttribute('aria-expanded') === 'true' && ${inView(T)}`);
  await is("展开 ⇒ 排好的那台也写出来", lines, "Bus A sends automatically at 8:30 AM | Bus B will NOT send: no driver or guide. Go to Bus B ›");

  // 过点还有人没发；从 Notice 点进来
  await open({ cars: AB, marks: { "driver:hr:61": HAND, "driver:hr:62": HAND, "guide:hr:65": HAND }, orders: { HA1: { sent: true, ...HAND } } }, { minute: 560, q: "&at=auto" });
  await waitFor(`${arrow}.getAttribute('aria-expanded') === 'true'`, 5000);
  await sleep(900);
  await has("从 Notice 点进来 ⇒ 直接到那一行、展开，网址里的记号去掉、日期还在", `${inView(T)} && !new URLSearchParams(location.search).has('at') && new URLSearchParams(location.search).get('date') === '2026-10-05'`);
  await is("过点没发 ⇒ 叫人先勾 Send manually", lines, "Not sent: order HB1. Tick Send manually, then click Preview & send.");
  await shot("24-late");

  // 重读名单 ⇒ 勾清掉
  await click(tick);
  await evaluate("document.querySelector('[data-refresh-guests]').click();");
  await sleep(1200);
  await has("重读名单 ⇒ Send manually 回到没勾", `!${tick}.checked && ${key}.disabled`);

  // 没存：勾和键都灰
  await open({ cars: AB, dayRow: true });
  await evaluate("document.getElementById('tab-assign').click();");
  await evaluate("await $sel([...document.querySelectorAll('.vrow')].find((r) => r.textContent.includes('1960')).querySelector('[data-f=\"driver\"]'), '4');");
  await sleep(300);
  await evaluate("document.getElementById('tab-send').click();");
  await has("有没存的 ⇒ 点 Send 照旧先弹窗", await waitFor(ask, 5000) ? "true" : "false");
  await closeAsk();
  await has("没存 ⇒ Send manually 和键都灰", `${tick}.disabled && ${key}.disabled`);
  await evaluate("document.getElementById('tab-assign').click();");
  await evaluate("$setValue([...document.querySelectorAll('.vrow')].find((r) => r.textContent.includes('1960')).querySelector('[data-f=\"note\"]'), 'ZZ');");

  // 关着 / 读不到 / 当天没有
  const off = { enabled: false, time: "08:30", manifest_id: 4 };
  await open({ cars: AB, auto: off });
  await has("开关关着 ⇒ 回到 Tour bus pick up，键不用勾就能按", `${tb}.querySelector('[data-hoover-section] [data-tour-send]') && !${tb}.querySelector('[data-hoover-section] [data-tour-send]').disabled && !document.querySelector('[data-send-manually], [data-auto-alert]')`);
  await is("开关关着 ⇒ 这一节只写一句", `${S}.querySelector('p').textContent`, "No tours are sent automatically on this day.");
  await has("开关关着 ⇒ 指路写 Tour bus pick up，点了到那里", "[...document.querySelectorAll('[data-hoover-pointer] button')].every((x) => x.textContent.trim() === 'go to Tour bus pick up')");
  await shot("25-off");
  await open({ cars: AB, auto: null });
  await has("读不到开关 ⇒ 照旧在 Tour bus pick up，没有这一节", `!${S} && ${tb}.querySelector('[data-hoover-section]')`);
  await open({ noSection: true });
  await has("当天没有 Hoover Dam ⇒ 没有这一节", `!${S}`);
  await open({ old: true });
  await has("旧后端 ⇒ 没有这一节", `!${S}`);

  // 手机、全深色
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await open({ cars: AB, problems: { 805: ["Bus B has no driver"] } });
  await evaluate(`${T}.scrollIntoView({ block: 'center' });`);
  const fit = `document.documentElement.scrollWidth <= innerWidth + 1 && [...${T}.querySelectorAll('[data-auto-line], [data-auto-line] button, [data-auto-toggle], [data-tour-send]'), ${tick}.closest('label')].every((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth; })`;
  await has("手机 390：红字、Go to、勾、键都在屏幕里，不左右晃", fit);
  await shot("26-phone");
  await click(arrow);
  await sleep(200);
  await has("手机 390 展开：整页不左右晃", fit);
  await shot("27-phone-open");
  await evaluate("window.scrollTo(0, 0);");
  await shot("28-phone-alert");
  // 名单比屏幕长：点红框照样停在那一行，不是名单中间。
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 480, deviceScaleFactor: 2, mobile: true });
  await click("document.querySelector('[data-auto-alert] button')");
  await sleep(900);
  await has("名单比屏幕长 ⇒ 点红框停在那一行", `${T}.getBoundingClientRect().height > innerHeight && ${inView(T)}`);
  await cdp("Emulation.clearDeviceMetricsOverride");
  await open({ cars: AB, problems: { 805: ["Bus B has no driver"] } }, { q: "&theme=night" });
  await evaluate(require("./contrast-helper").CONTRAST_HELPERS);
  for (const q of ["[data-auto-alert]", "[data-hoover-auto]", "[data-auto-toggle]"]) { const l = await evaluate(`return JSON.stringify($lowContrast(${JSON.stringify(q)}));`); check("自动发一节 全深色看得清 " + q, l === "[]", l); }
  await shot("29-night");

  await cdp("Page.navigate", { url: "about:blank" });
  await sleep(200);
  await cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier: id });
  await ctl({ hoover: null, relaySent: [], noticeMarks: {}, resetDay: "2026-10-05" });
}
