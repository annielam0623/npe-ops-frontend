// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /manifests（后端 manifests-fields 契约 A–D）
// 和 Cfm # 批量上传（没有后端接口，匹配 / 写入全在前端，见 lib/manifests-cfm-import.ts）。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const path = require("path");
const { dropChecks } = require("./drop-helper");
const { SELECT_HELPERS } = require("./select-menu-helper");
const DIR = __dirname.replace(/\\/g, "/");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9333;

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
async function since(from, pred) {
  return (await mockLog()).slice(from).filter(pred);
}
const isList = (e) => e.path === "/api/manifests";
const q = (e) => new URLSearchParams(e.query);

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
async function goto(url) {
  await cdp("Page.navigate", { url });
  await sleep(300);
}
async function setFile(selector, file) {
  const { root } = await cdp("DOM.getDocument", { depth: -1, pierce: true });
  const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector });
  await cdp("DOM.setFileInputFiles", { nodeId, files: [`${DIR}/${file}`] });
}
const HELPERS = SELECT_HELPERS + `
window.$t = (sel) => [...document.querySelectorAll(sel)].map(e => e.textContent.trim());
// 前两列是勾选列（Select all）和计数列（#），节标题行不是数据行：都跳过，只看数据列。
window.$heads = () => [...document.querySelectorAll('thead th')].slice(2).map(th => th.textContent.trim());
window.$rows = () => [...document.querySelectorAll('tbody tr:not([data-section])')].map(tr => [...tr.children].slice(2).map(td => td.textContent.trim()));
window.$btn = (text, root=document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text));
window.$export = async () => { $btn('↓ Export CSV').click(); for (let i = 0; i < 100 && !document.querySelector('[data-export-download]'); i++) await new Promise((r) => setTimeout(r, 20)); document.querySelector('[data-export-download]').click(); };
window.$pills = () => [...document.querySelectorAll('[role=group] button[aria-pressed]')].map(b => ({ text: b.textContent.trim(), on: b.getAttribute('aria-pressed') === 'true' }));
window.$dialog = () => document.querySelector('[role=dialog]');
window.$tick = (label, on) => {
  const l = [...$dialog().querySelectorAll('label')].find(l => l.textContent.trim() === label);
  const box = l.querySelector('input');
  if (box.checked !== on) box.click();
};
window.$setValue = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
window.$cfm = (order) => document.querySelector('input[aria-label^="Cfm # for ' + order + '"]');
window.$pick = (sel, value) => { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; return $sel(el, value); };
window.$box = (order) => document.querySelector('input[aria-label="Select ' + order + '"]');
window.$bar = () => document.querySelector('[role=group][aria-label="Selected guests"]');
`;
async function helpers() {
  await evaluate(HELPERS);
}
async function openPage(url) {
  await goto(url);
  await waitFor("document.querySelector('thead th') || document.body.textContent.includes('No live')");
  await helpers();
}

const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
function shiftYmd(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

async function run() {
  // ── G203 第二批：页面最底的 Action Log（共用读接口 /api/manifests/action-log）──
  await goto(`${APP}/manifests`);
  await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.includes('Action Log'))", 60000);
  {
    const alBefore = (await mockLog()).length;
    await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')).click();");
    await waitFor("document.querySelectorAll('[data-action-log] tbody tr').length === 2", 20000);
    const alReqs = (await mockLog()).slice(alBefore).filter((e) => e.path === "/api/manifests/action-log");
    check("G203 Action Log：页面最底，展开才请求 /api/manifests/action-log、显示 2 行", alReqs.length === 1 && (await evaluate("return document.querySelectorAll('[data-action-log] tbody tr').length;")) === 2, JSON.stringify(alReqs));
  }
  // ── 司机 / 导游：403 → Staff access required ──
  await ctl({ fail401: false, role: "driver", fail: false, prefsFail: false, cfm404: false, prefs: { bus: null, tickets: null }, clearCfm: true });
  await goto(`${APP}/manifests`);
  await waitFor("document.body.textContent.includes('Staff access required')");
  check("司机 / 导游：显示 Staff access required", await evaluate("return document.body.textContent.includes('Staff access required');"));

  // ── staff，没存过列：今天、Bus Tour、第一颗胶囊；不带 fields / pill ──
  await ctl({ role: "staff" });
  let from = (await mockLog()).length;
  await openPage(`${APP}/manifests`);
  let reqs = await since(from, isList);
  check("staff 能进（所有 staff 都能用）", await evaluate("return document.querySelectorAll('tbody tr').length === 2;"));
  check("第一次请求：今天、tab=bus、不带 pill 和 fields", reqs.length === 1 && q(reqs[0]).get("date") === today && q(reqs[0]).get("tab") === "bus" && !q(reqs[0]).has("pill") && !q(reqs[0]).has("fields"), JSON.stringify(reqs.map((r) => r.query)));
  // 页面在 PermissionGate 读完权限后才挂上，开发模式（reactStrictMode）effect 跑两遍会拉两次；线上只一次。这里只验拉的是 Bus 列。
  {
    const prefReqs = await since(from, (e) => e.path.startsWith("/api/user-prefs/manifest_cols") && e.method === "GET");
    check("先拉账号里存的 Bus 列（manifest_cols_bus）", prefReqs.length >= 1 && prefReqs.every((e) => e.path === "/api/user-prefs/manifest_cols_bus"), JSON.stringify(prefReqs.map((e) => e.path)));
  }
  check("地址栏带 date、tab、后端选的 pill", (await evaluate("return location.search;")) === `?date=${today}&tab=bus&pill=g%3A3`, await evaluate("return location.search;"));
  check("后端换了胶囊后不再重拉一次", (await since(from, isList)).length === 1);
  const tabs = await evaluate("return $t('[role=tab]');");
  check("两个标签和各自的单数 / 人数", tabs[0] === "Bus Tour 4 · 10 pax" && tabs[1] === "Tickets - SelfDrive 2 · 3 pax", tabs.join(" | "));
  check("Bus Tour 标签选中", await evaluate("return document.querySelector('[role=tab][aria-selected=true]').textContent.startsWith('Bus Tour');"));
  check("标签照 Dispatch 黄框：选中的黄边 + 底边黄条，没选中的没有", await evaluate("const on = document.querySelector('[role=tab][aria-selected=true]'); const off = document.querySelector('[role=tab][aria-selected=false]'); return /^oklab\\(0\\.879.* \\/ 0\\.35\\)$/.test(getComputedStyle(on).borderTopColor) && getComputedStyle(on).boxShadow.includes('rgba(252, 211, 77, 0.7) 0px -2px 0px 0px inset') && getComputedStyle(off).boxShadow === 'none';"), await evaluate("const on = document.querySelector('[role=tab][aria-selected=true]'); return getComputedStyle(on).borderTopColor + ' / ' + getComputedStyle(on).boxShadow;"));
  const pills = await evaluate("return $pills();");
  check("胶囊 A→Z、No group yet 在最后、第一颗选中", pills.map((p) => p.text).join("|") === "Antelope Bus Tour 6 pax|Grand Canyon West 1 pax|No group yet 3 pax" && pills[0].on && !pills[1].on, JSON.stringify(pills));
  check("没有 All 胶囊（一次只显示一页）", !pills.some((p) => p.text.startsWith("All")));
  check("表头 = 返回的 fields 的 label（默认列）", (await evaluate("return $heads().join('|');")) === "Order #|Guest|Pax|Pickup time|Pickup location|Rezdy Cfm #|Cfm #|Tour confirmation sent", await evaluate("return $heads().join('|');"));
  check("页内重复的「Manifest」标题不占位（只留给读屏，Annie 2026-10-19）；顶栏页名 Manifests 白色 20px", await evaluate("const h = [...document.querySelectorAll('main h2')].find((x) => x.textContent === 'Manifest'); const r = h && h.getBoundingClientRect(); const t = [...document.querySelectorAll('header span')].find((s) => s.textContent === 'Manifests'); const cs = t && getComputedStyle(t); return !!r && r.width <= 1 && r.height <= 1 && !!cs && cs.fontSize === '20px' && cs.color === 'rgb(255, 255, 255)';"));
  check("页内标题：胶囊名和统计", await evaluate("return document.querySelector('section h2').textContent === 'Antelope Bus Tour' && document.querySelector('section h2').nextElementSibling.textContent === '2 orders · 6 pax · 2 rows';"));
  check(
    "G142：团颜色认接口的 color 字段（g:3 配了 #111827，不是按团名猜的紫 #7a6ba8）——胶囊和下面的团色条都用它",
    await evaluate("return $btn('Antelope Bus Tour').style.getPropertyValue('--c') === '#111827' && getComputedStyle(document.querySelector('section h2').closest('section')).getPropertyValue('--c').trim() === '#111827';"),
    await evaluate("return $btn('Antelope Bus Tour').style.getPropertyValue('--c');"),
  );
  check("P-Q1：Bus Tours 照旧团色——胶囊带团色、左边团色条 5px、标题有团色圆点", await evaluate("const sec = document.querySelector('section h2').closest('section'); return $btn('Antelope Bus Tour').hasAttribute('data-tour-color') && getComputedStyle($btn('Antelope Bus Tour')).backgroundColor !== 'rgba(0, 0, 0, 0)' && getComputedStyle(sec).borderLeftWidth === '5px' && !!sec.querySelector('h2 [data-tour-dot]');"));
  const rows = await evaluate("return $rows();");
  check("行内容：值按 fields 顺序；空值显示 —", rows[0][0] === "CHD1001" && rows[0][1] === "ZZ Test One" && rows[0][2] === "2" && rows[0][5] === "RZ-1" && rows[1][5] === "—", JSON.stringify(rows));
  check("老数据行标 Legacy（只标在第一列）", rows[1][0] === "CHD1002Legacy" && rows[0][0] === "CHD1001");
  check("老数据提示条", await evaluate("return document.body.textContent.includes('1 row on this page comes from data frozen before Aug 16, 2026');"));
  check("Rezdy 的 Cfm # 只读、staff 的 Cfm # 是输入框（两列分开）", await evaluate("const tr = document.querySelector('tbody tr'); return !tr.children[7].querySelector('input') && !!tr.children[8].querySelector('input');"));
  check("How to use 默认收起", await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')); return !!d && !d.open;"));

  // ── 换胶囊 ──
  from = (await mockLog()).length;
  await evaluate("$btn('Grand Canyon West').click();");
  await waitFor("document.querySelector('section h2')?.textContent === 'Grand Canyon West'");
  reqs = await since(from, isList);
  check("点胶囊：请求 pill=g:7、地址栏跟着变", reqs.length === 1 && q(reqs[0]).get("pill") === "g:7" && (await evaluate("return location.search.includes('pill=g%3A7');")));
  check("只显示这一颗的行", (await evaluate("return $rows().length;")) === 1);
  check(
    "G142：g:7 没配颜色（接口 color: null）⇒ 照旧按团名猜（west → 橙 #ee8a2b）",
    await evaluate("return getComputedStyle(document.querySelector('section h2').closest('section')).getPropertyValue('--c').trim() === '#ee8a2b';"),
  );
  await evaluate("$btn('Antelope Bus Tour').click();");
  await waitFor("document.querySelector('section h2')?.textContent === 'Antelope Bus Tour'");

  // ── 字段勾选弹窗（staff）──
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  const sections = await evaluate("return [...$dialog().querySelectorAll('section')].map(s => s.getAttribute('aria-label'));");
  // 后端 639b41b（Annie 2026-10-07 定、10-11 上线）：Money 组所有 staff 都能看。
  check("弹窗按 groups 分组（staff 也有 Money 组）", sections.join("|") === "Guest|Trip|Booking|Our records|Booking questions|Money", sections.join("|"));
  check("当前列已勾（默认列 8 个）", await evaluate("return $dialog().textContent.includes('8 columns ticked');"));
  check("当天出现的问卷题在 Booking questions 里（含乘客级）", await evaluate("const s = $dialog().querySelector('section[aria-label=\"Booking questions\"]'); return s.textContent.includes('Dietary needs?') && s.textContent.includes('Passport name (per guest)');"));
  await evaluate("$setValue($dialog().querySelector('input[aria-label=\"Find a field\"]'), 'booked');");
  await sleep(100);
  check("弹窗里搜索字段", await evaluate("return [...$dialog().querySelectorAll('section')].length === 1 && $dialog().textContent.includes('Booked at');"));
  await evaluate("$setValue($dialog().querySelector('input[aria-label=\"Find a field\"]'), '');");
  await sleep(100);
  await evaluate("$tick('Booked at', true); $tick('Dietary needs?', true); $tick('Return transfer', true); $tick('Pickup location', false);");
  from = (await mockLog()).length;
  await evaluate("$btn('Apply for all', $dialog()).click();");
  await waitFor("!$dialog()");
  await waitFor("$heads().includes('Booked at')");
  const colsOf = (v) => { const p = JSON.parse(v); return Array.isArray(p) ? p : p.shared; };
  const put = (await since(from, (e) => e.path === "/api/user-prefs/manifest_cols_bus" && e.method === "PUT"))[0];
  const saved = put && colsOf(put.body.value);
  check("Apply for all：存到 manifest_cols_bus（新格式 {shared, pages}，shared 新勾的排最后）", saved && saved.join(",") === "order_number,guest_name,pax,pickup_time,rezdy_cfm,staff_cfm,sent_tour_at,date_created,q:0123456789,transfer_return", put && put.body.value);
  reqs = await since(from, isList);
  check("重拉带 fields 和当前胶囊", reqs.length === 1 && q(reqs[0]).get("fields") === saved.join(",") && q(reqs[0]).get("pill") === "g:3", q(reqs[0]).get("fields"));
  check("表头跟着变、顺序同选择", (await evaluate("return $heads().join('|');")) === "Order #|Guest|Pax|Pickup time|Rezdy Cfm #|Cfm #|Tour confirmation sent|Booked at|Dietary needs?|Return transfer", await evaluate("return $heads().join('|');"));
  const r2 = await evaluate("return $rows();");
  check("datetime 换成洛杉矶时间；bool 显示 Yes / No；问卷答案", r2[0][7] === "Oct 1, 2026, 10:30 AM" && r2[0][9] === "Yes" && r2[1][9] === "No" && r2[0][8] === "Vegetarian", JSON.stringify(r2[0]));

  // ── 拖表头换列（Annie 2026-10-14：后勾的 Pickup time 排在最右挪不过去）：往左落在前面、往右落在后面，马上存账号 ──
  const dragHead = async (fromLabel, toLabel) => {
    const th = (l) => `[...document.querySelectorAll('thead th[data-col]')].find(t => t.textContent.trim() === ${JSON.stringify(l)})`;
    await evaluate(`window.__dt = new DataTransfer(); ${th(fromLabel)}.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.__dt }));`);
    await sleep(60);
    await evaluate(`${th(toLabel)}.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__dt }));`);
    await sleep(60);
    await evaluate(`${th(toLabel)}.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dt })); ${th(fromLabel)}?.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.__dt }));`);
    await sleep(200);
  };
  // 拖表头 / Apply 马上存账号，但 PUT 经 next dev 转到 mock 要时间：等它到了再看（最多 5 秒），不然偶发 → null（同 f963ef70）。
  const prefPuts = async (since0) => {
    for (let end = Date.now() + 5000; ; await sleep(100)) {
      const puts = await since(since0, (e) => e.path === "/api/user-prefs/manifest_cols_bus" && e.method === "PUT");
      if (puts.length || Date.now() > end) return puts;
    }
  };
  const colPut = async (since0) => {
    const p = (await prefPuts(since0))[0];
    return p ? colsOf(p.body.value).join(",") : null;
  };
  check("表头可拖（draggable、提示 Drag to move this column）", await evaluate("const t = [...document.querySelectorAll('thead th[data-col]')]; return t.length === 10 && t.every(x => x.draggable && x.title === 'Drag to move this column');"));
  from = (await mockLog()).length;
  await dragHead("Booked at", "Pax");
  check("往左拖 Booked at 到 Pax：落在 Pax 前面、马上存账号", (await evaluate("return $heads().join('|');")) === "Order #|Guest|Booked at|Pax|Pickup time|Rezdy Cfm #|Cfm #|Tour confirmation sent|Dietary needs?|Return transfer" && (await colPut(from)) === "order_number,guest_name,date_created,pax,pickup_time,rezdy_cfm,staff_cfm,sent_tour_at,q:0123456789,transfer_return", await evaluate("return $heads().join('|');"));
  from = (await mockLog()).length;
  await dragHead("Booked at", "Tour confirmation sent");
  check("往右拖回 Tour confirmation sent：落在它后面（回到原顺序）", (await evaluate("return $heads().join('|');")) === "Order #|Guest|Pax|Pickup time|Rezdy Cfm #|Cfm #|Tour confirmation sent|Booked at|Dietary needs?|Return transfer" && (await colPut(from)) === saved.join(","));
  await ctl({ prefsFail: true });
  await dragHead("Pax", "Guest");
  await waitFor("document.body.textContent.includes('Could not save the column order')");
  check("存不上：顺序改回原样、写原因", (await evaluate("return $heads().join('|');")) === "Order #|Guest|Pax|Pickup time|Rezdy Cfm #|Cfm #|Tour confirmation sent|Booked at|Dietary needs?|Return transfer" && (await evaluate("return document.body.textContent.includes('Could not save the column order');")));
  await ctl({ prefsFail: false });
  check("How to use 写了换列顺序（☰ Columns 里拖格子 / 拖表头）", await evaluate("return document.body.textContent.includes('drag its box under Column order') && document.body.textContent.includes('Or drag its header on the page');"));

  // ── ☰ Columns 里的「Column order」（Annie 2026-10-14：勾了的列排成一排，拖格子换位置，Apply 才存）──
  const chips = () => evaluate("return [...$dialog().querySelectorAll('[data-order-col]')].map(c => c.children[1].textContent).join('|');");
  const dragChip = async (fromLabel, toLabel) => {
    const c = (l) => `[...$dialog().querySelectorAll('[data-order-col]')].find(x => x.children[1].textContent === ${JSON.stringify(l)})`;
    await evaluate(`window.__dt = new DataTransfer(); ${c(fromLabel)}.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.__dt }));`);
    await sleep(60);
    await evaluate(`${c(toLabel)}.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__dt }));`);
    await sleep(60);
    await evaluate(`${c(toLabel)}.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dt })); ${c(fromLabel)}?.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.__dt }));`);
    await sleep(150);
  };
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog() && $dialog().querySelector('[data-order-col]')");
  check("Column order：勾了的列按现在的顺序排一排、带序号", (await chips()) === "Order #|Guest|Pax|Pickup time|Rezdy Cfm #|Cfm #|Tour confirmation sent|Booked at|Dietary needs?|Return transfer" && (await evaluate("return $dialog().querySelector('[data-order-col]').children[0].textContent === '1';")), await chips());
  await dragChip("Return transfer", "Guest");
  check("往左拖 Return transfer 到 Guest：落在 Guest 前面", (await chips()) === "Order #|Return transfer|Guest|Pax|Pickup time|Rezdy Cfm #|Cfm #|Tour confirmation sent|Booked at|Dietary needs?", await chips());
  await dragChip("Order #", "Pax");
  check("往右拖 Order # 到 Pax：落在 Pax 后面", (await chips()) === "Return transfer|Guest|Pax|Order #|Pickup time|Rezdy Cfm #|Cfm #|Tour confirmation sent|Booked at|Dietary needs?", await chips());
  await evaluate("$dialog().querySelector('button[aria-label=\"Untick Dietary needs?\"]').click();");
  await sleep(100);
  check("✕：取消勾选（格子没了、下面的勾也没了）", !(await chips()).includes("Dietary needs?") && !(await evaluate("return [...$dialog().querySelectorAll('label')].find(l => l.textContent.trim() === 'Dietary needs?').querySelector('input').checked;")));
  from = (await mockLog()).length;
  check("拖了还没 Apply：不存", !(await since(from, (e) => e.path === "/api/user-prefs/manifest_cols_bus")).length);
  await evaluate("$btn('Apply for all', $dialog()).click();");
  await waitFor("!$dialog()");
  await waitFor("$heads()[0] === 'Return transfer'");
  check("Apply：按格子的顺序存、表头跟着变", (await colPut(from)) === "transfer_return,guest_name,pax,order_number,pickup_time,rezdy_cfm,staff_cfm,sent_tour_at,date_created" && (await evaluate("return $heads().join('|');")) === "Return transfer|Guest|Pax|Order #|Pickup time|Rezdy Cfm #|Cfm #|Tour confirmation sent|Booked at", await evaluate("return $heads().join('|');"));
  // 改回原来的顺序，后面的检查照旧。
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog() && $dialog().querySelector('[data-order-col]')");
  await dragChip("Order #", "Return transfer");
  await dragChip("Return transfer", "Booked at");
  await evaluate("$tick('Dietary needs?', true);");
  await dragChip("Dietary needs?", "Return transfer");
  check("拖回原顺序", (await chips()) === "Order #|Guest|Pax|Pickup time|Rezdy Cfm #|Cfm #|Tour confirmation sent|Booked at|Dietary needs?|Return transfer", await chips());
  await evaluate("$btn('Apply for all', $dialog()).click();");
  await waitFor("!$dialog()");
  await waitFor("$heads()[0] === 'Order #'");

  // ── 存着的列里有金额（staff 没权限）和今天没有的问卷题：不报错、提示、不删 ──
  // 现在后端已不挡金额（denied 恒为空），这里用 moneyAdminOnly 模拟旧行为，保留页面对 denied 的处理。
  await ctl({ moneyAdminOnly: true, prefs: { bus: JSON.stringify(["order_number", "order_total", "q:9999999999", "guest_name"]), tickets: null } });
  from = (await mockLog()).length;
  await openPage(`${APP}/manifests`);
  await waitFor("document.body.textContent.includes('need admin access')");
  check("denied / unknown：表格照常、只显示能看的列", (await evaluate("return $heads().join('|');")) === "Order #|Guest");
  reqs = await since(from, isList);
  check("存的列里没有 Pax / Tour confirmation sent：请求时补上（勾选发送要用），表格不显示、也不算进「存着但用不了」", q(reqs[0]).get("fields") === "order_number,order_total,q:9999999999,guest_name,pax,sent_tour_at", q(reqs[0])?.get("fields"));
  check("提示 1 列要 admin、1 列今天没有、都留在选择里", await evaluate("const t = document.body.textContent; return t.includes('1 saved column needs admin access and is hidden') && t.includes(\"1 saved column doesn't appear on this day and is hidden\") && t.includes('They stay in your column choice.');"));
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  check("弹窗写明有 2 列存着但这页用不了", await evaluate("return $dialog().textContent.includes('2 saved columns not available on this page today');"));
  await evaluate("$tick('Pax', true);");
  from = (await mockLog()).length;
  await evaluate("$btn('Apply for all', $dialog()).click();");
  await waitFor("!$dialog()");
  const put2 = (await since(from, (e) => e.path === "/api/user-prefs/manifest_cols_bus" && e.method === "PUT"))[0];
  check("旧格式（一个数组）当共用的一套读；再存一次写成新格式，金额键和今天没有的键都没被删", put2 && put2.body.value === JSON.stringify({ shared: ["order_number", "order_total", "q:9999999999", "guest_name", "pax"], pages: {} }), put2 && put2.body.value);
  await ctl({ moneyAdminOnly: false });

  // ── Reset to default：存 []，请求不带 fields ──
  await waitFor("$heads().includes('Pax')");
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  from = (await mockLog()).length;
  await evaluate("$btn('Reset to default', $dialog()).click();");
  await waitFor("!$dialog()");
  await waitFor("$heads().length === 8");
  const put3 = (await since(from, (e) => e.path === "/api/user-prefs/manifest_cols_bus" && e.method === "PUT"))[0];
  reqs = await since(from, isList);
  check("Reset to default：共用的一套存 []、重拉不带 fields、回到默认 7 列", put3 && put3.body.value === JSON.stringify({ shared: [], pages: {} }) && reqs.length === 1 && !q(reqs[0]).has("fields"), put3 && put3.body.value);

  // ── 存列失败：弹窗不关、写原因 ──
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  await ctl({ prefsFail: true });
  await evaluate("$tick('Phone', true); $btn('Apply for all', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('Could not save your columns')");
  check("存列失败：弹窗留着、写原因", await evaluate("return !!$dialog() && $dialog().textContent.includes('Could not save your columns: prefs down');"));
  await ctl({ prefsFail: false });
  await evaluate("$btn('Cancel', $dialog()).click();");
  await waitFor("!$dialog()");
  check("Cancel：不存、列不变", (await evaluate("return $heads().length;")) === 8);

  // ── 置顶 71（Annie「1 A 2 A 3 apply for this page 用蓝色 apply for all 用白色」）：☰ Columns 可以只存给这颗胶囊 ──
  const busPut = async (since0) => { const p = (await prefPuts(since0)).at(-1); return p ? JSON.parse(p.body.value) : null; };
  const ownPills = () => evaluate("return [...document.querySelectorAll('[data-own-cols]')].map(o => o.closest('button').textContent.split(' ')[0]).join('|');");
  const goPill = async (label) => {
    await evaluate("$btn(" + JSON.stringify(label) + ").click();");
    await waitFor("document.querySelector('section h2')?.textContent === " + JSON.stringify(label));
    await sleep(300);
  };
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  check("71：标题写标签和胶囊（… · Antelope Bus Tour）；没有自己设置时写用共用的一套、没有 Use the shared columns", await evaluate("const d = $dialog(); return d.querySelector('h2').textContent.includes(' · Antelope Bus Tour') && d.querySelector('[data-cols-scope]').textContent.startsWith('This page uses the shared') && !d.querySelector('[data-use-shared]');"), await evaluate("return $dialog().querySelector('h2').textContent + ' / ' + $dialog().querySelector('[data-cols-scope]')?.textContent;"));
  check("71 题 3：Apply for this page 蓝色、Apply for all 白色", await evaluate("const b = (s) => $dialog().querySelector('[data-apply=' + s + ']'); return getComputedStyle(b('page')).backgroundColor === 'rgb(59, 130, 246)' && getComputedStyle(b('all')).backgroundColor !== 'rgb(59, 130, 246)' && b('page').textContent === 'Apply for this page' && b('all').textContent === 'Apply for all';"));
  from = (await mockLog()).length;
  await evaluate("$tick('Phone', true); $dialog().querySelector('[data-apply=page]').click();");
  await waitFor("!$dialog() && $heads().includes('Phone')");
  let cv = await busPut(from);
  check("71：Apply for this page ⇒ 只存进 pages[g:3]，共用的一套不动（[]）", cv && JSON.stringify(cv.shared) === "[]" && Object.keys(cv.pages).join() === "g:3" && cv.pages["g:3"].at(-1) === "phone", JSON.stringify(cv));
  check("71 题 2：这颗胶囊标 OWN，别的胶囊不标", (await ownPills()) === "Antelope", await ownPills());
  await goPill("Grand Canyon West");
  check("71：换到别的胶囊用共用的一套（没有 Phone）", !(await evaluate("return $heads().includes('Phone');")), await evaluate("return $heads().join('|');"));
  await goPill("Antelope Bus Tour");
  await waitFor("$heads().includes('Phone')");
  check("71：回到 Antelope 又是它自己的一套（有 Phone）", await evaluate("return $heads().includes('Phone');"));
  from = (await mockLog()).length;
  await dragHead("Phone", "Guest");
  cv = await busPut(from);
  check("71：有自己设置的页拖表头 ⇒ 存进这一页，共用的不动", cv && JSON.stringify(cv.shared) === "[]" && cv.pages["g:3"].indexOf("phone") === cv.pages["g:3"].indexOf("guest_name") - 1, JSON.stringify(cv) + " / " + (await evaluate("return $heads().join('|');")));
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  check("71：有自己设置时弹窗写 This page has its own columns. + Use the shared columns", await evaluate("return $dialog().querySelector('[data-cols-scope]').textContent.startsWith('This page has its own columns.') && !!$dialog().querySelector('[data-use-shared]');"));
  from = (await mockLog()).length;
  await evaluate("$dialog().querySelector('[data-use-shared]').click();");
  await waitFor("!$dialog() && !$heads().includes('Phone')");
  cv = await busPut(from);
  check("71：Use the shared columns ⇒ 删掉 pages[g:3]、OWN 没了、回到共用的列", cv && Object.keys(cv.pages).length === 0 && (await ownPills()) === "", JSON.stringify(cv));
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  await evaluate("$tick('Phone', true); $dialog().querySelector('[data-apply=page]').click();");
  await waitFor("!$dialog() && $heads().includes('Phone')");
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  from = (await mockLog()).length;
  await evaluate("$btn('Reset to default', $dialog()).click();");
  await waitFor("!$dialog() && !$heads().includes('Phone')");
  cv = await busPut(from);
  check("71：有自己设置的页 Reset to default ⇒ 只把这一页设成默认列（pages[g:3] = []），OWN 还在", cv && JSON.stringify(cv) === JSON.stringify({ shared: [], pages: { "g:3": [] } }) && (await ownPills()) === "Antelope", JSON.stringify(cv));
  await goPill("Grand Canyon West");
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  from = (await mockLog()).length;
  await evaluate("$tick('Phone', true); $dialog().querySelector('[data-apply=all]').click();");
  await waitFor("!$dialog() && $heads().includes('Phone')");
  cv = await busPut(from);
  check("71 题 1 A：Apply for all ⇒ 共用的一套换掉、各页自己的清掉、OWN 没了", cv && cv.shared.includes("phone") && Object.keys(cv.pages).length === 0 && (await ownPills()) === "", JSON.stringify(cv));
  await goPill("Antelope Bus Tour");
  await waitFor("$heads().includes('Phone')");
  check("71：Antelope 也跟着共用的一套（有 Phone）", await evaluate("return $heads().includes('Phone');"));
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  await ctl({ prefsFail: true });
  await evaluate("$tick('Phone', false); $dialog().querySelector('[data-apply=page]').click();");
  await waitFor("$dialog()?.textContent.includes('Could not save your columns')");
  check("71：Apply for this page 存不上（例如超长被拒）⇒ 弹窗留着、红字原样写原因、没标 OWN", (await evaluate("return $dialog().textContent.includes('Could not save your columns: prefs down');")) && (await ownPills()) === "");
  await ctl({ prefsFail: false });
  await evaluate("$btn('Reset to default', $dialog()).click();");
  await waitFor("!$dialog() && $heads().length === 8");
  check("71：How to use 写了 Apply for this page / Apply for all / OWN", await evaluate("const t = document.body.textContent; return t.includes('Apply for this page keeps your columns for the group or tour type you are on') && t.includes('shows OWN on its pill');"));

  // ── Cfm #（自动保存盘点 A2，Annie「4项全部动手」）：改了出 Save，按 Save / Enter 才存；离开框不存；Esc 放弃；404；清空 ──
  const cfmSave = (order) => `$cfm('${order}').parentElement.querySelector('[data-cfm-save]')`;
  check("没改：格旁没有 Save", await evaluate(`return !${cfmSave("CHD1001")};`));
  from = (await mockLog()).length;
  await evaluate("const el = $cfm('CHD1001'); $setValue(el, '  AB123  '); el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));");
  await sleep(300);
  check("改了离开框：不存（A2 改成手动），格旁出蓝色 Save", (await since(from, (e) => e.path === "/api/manifests/cfm")).length === 0 && (await evaluate(`const b = ${cfmSave("CHD1001")}; return !!b && b.textContent === 'Save' && getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)';`)));
  await evaluate(`${cfmSave("CHD1001")}.click();`);
  await waitFor("$cfm('CHD1001').className.includes('emerald')");
  const cput = (await since(from, (e) => e.path === "/api/manifests/cfm"))[0];
  check("按 Save：请求体 = 订单号 + 产品 + 团期 + 去空格的号", cput && cput.method === "PUT" && JSON.stringify(cput.body) === JSON.stringify({ order_number: "CHD1001", product_code: "ANT01", tour_date: today, confirmation_no: "AB123" }), JSON.stringify(cput));
  check("存好：框变绿、旁边绿字 Saved、框里是后端返回的号、Save 收起", await evaluate(`const s = $cfm('CHD1001').parentElement.querySelector('[data-cfm-saved]'); return $cfm('CHD1001').value === 'AB123' && !!s && s.textContent === 'Saved' && getComputedStyle(s).color === 'rgb(4, 120, 87)' && !${cfmSave("CHD1001")};`));
  from = (await mockLog()).length;
  await evaluate("const el = $cfm('CHD1001'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));");
  await sleep(300);
  check("没改按 Enter：不发请求", (await since(from, (e) => e.path === "/api/manifests/cfm")).length === 0);
  await evaluate("const el = $cfm('CHD1001'); $setValue(el, 'XX'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));");
  await sleep(150);
  check("Esc：放弃改动、回到存好的号、Save 收起", await evaluate(`return $cfm('CHD1001').value === 'AB123' && !${cfmSave("CHD1001")};`));
  await openPage(`${APP}/manifests`);
  check("刷新后还在", await evaluate("return $cfm('CHD1001').value === 'AB123';"));
  await ctl({ cfm404: true });
  await evaluate("const el = $cfm('CHD1002'); $setValue(el, 'NOPE'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));");
  await waitFor("document.body.textContent.includes('Not saved:')");
  check("按 Enter 存；404：红字写明这单在 Rezdy 已不存在、输入保留、Save 还在可以再按", await evaluate(`return document.body.textContent.includes('Not saved: This order / product / date is no longer in Rezdy.') && $cfm('CHD1002').value === 'NOPE' && $cfm('CHD1002').className.includes('red') && !!${cfmSave("CHD1002")};`));
  await ctl({ cfm404: false });
  await evaluate("const el = $cfm('CHD1002'); $setValue(el, ''); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));");
  from = (await mockLog()).length;
  await evaluate("const el = $cfm('CHD1001'); $setValue(el, ''); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));");
  await waitFor("$cfm('CHD1001').className.includes('emerald')");
  check("清空按 Enter：发空串", (await since(from, (e) => e.path === "/api/manifests/cfm"))[0]?.body.confirmation_no === "");

  // ── admin：有 Money 组，金额按币种显示 ──
  await ctl({ role: "admin", prefs: { bus: JSON.stringify(["order_number", "order_total"]), tickets: null } });
  await openPage(`${APP}/manifests`);
  await waitFor("$heads().includes('Order total')");
  check("admin：金额列显示；没选币种列时只显示两位小数（不猜币种）", (await evaluate("return $rows()[0][1];")) === "249.50", await evaluate("return $rows()[0][1];"));
  await ctl({ prefs: { bus: JSON.stringify(["order_number", "order_total", "currency"]), tickets: null } });
  await openPage(`${APP}/manifests`);
  await waitFor("$heads().includes('Currency')");
  check("选了币种列：金额按币种格式化", (await evaluate("return $rows()[0][1];")) === "$249.50", await evaluate("return $rows()[0][1];"));
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  check("admin：弹窗里有 Money 组", await evaluate("return !!$dialog().querySelector('section[aria-label=\"Money\"]');"));
  await evaluate("$btn('Cancel', $dialog()).click();");
  await waitFor("!$dialog()");

  // ── CSV 导出：屏幕上的列 + Legacy；公式字符加 '；金额导出原值 ──
  await ctl({ prefs: { bus: JSON.stringify(["order_number", "phone", "order_total"]), tickets: null } });
  await openPage(`${APP}/manifests`);
  await waitFor("$heads().includes('Phone')");
  await evaluate("const orig = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blob = b; return orig(b); }; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { window.__download = this.download; return click.call(this); };");
  await evaluate("await $export();");
  await waitFor("window.__blob");
  const csv = await evaluate("return await window.__blob.text();");
  const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
  check("CSV：表头 = 屏幕上的列 + Legacy data", lines[0] === "Order #,Phone,Order total,Legacy data", lines[0]);
  check("CSV：金额原值、老数据标 legacy、= 开头加 '", lines[1] === "CHD1001,'+15550000001,249.5," && lines[2] === "CHD1002,'=cmd,100,legacy", JSON.stringify(lines.slice(1)));
  check("CSV 文件名带日期、标签、胶囊", (await evaluate("return window.__download;")) === `manifest_${today}_bus_antelope-bus-tour.csv`, await evaluate("return window.__download;"));

  // ── Export 起止日期框（Annie 2026-12-07「做法2，动手」）：默认 From = To = 页面日期；校验；Cancel ──
  await evaluate("window.__blob = null; $btn('↓ Export CSV').click();");
  await waitFor("document.querySelector('[data-export-dialog]')");
  check("Export 框：From = To = 页面日期，说明写 tab · pill，Download 灰键（不是蓝色）", await evaluate(`const f = document.querySelector('[data-export-from]'), t = document.querySelector('[data-export-to]'), d = document.querySelector('[data-export-download]'); return f.value === '${today}' && t.value === '${today}' && document.querySelector('[data-export-dialog]').textContent.includes('Bus Tour · Antelope Bus Tour · the columns on screen.') && !d.disabled && !d.className.includes('3b82f6');`), await evaluate("return document.querySelector('[data-export-dialog]').textContent;"));
  const setDate = (sel, v) => evaluate(`const el = document.querySelector('${sel}'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '${v}'); el.dispatchEvent(new Event('input', { bubbles: true }));`);
  await setDate("[data-export-to]", "2026-01-01");
  await setDate("[data-export-from]", "2026-01-05");
  await waitFor("document.querySelector('[data-export-problem]')");
  check("Export 框：To 早于 From ⇒ 红字、Download 灰掉", await evaluate("return document.querySelector('[data-export-problem]').textContent === 'To must be on or after From.' && document.querySelector('[data-export-download]').disabled;"));
  await setDate("[data-export-from]", "2024-12-31");
  await waitFor("document.querySelector('[data-export-problem]')?.textContent.includes('one year')");
  check("Export 框：超过 366 天 ⇒ Pick one year or less (366 days).", await evaluate("return document.querySelector('[data-export-problem]').textContent === 'Pick one year or less (366 days).' && document.querySelector('[data-export-download]').disabled;"));
  await setDate("[data-export-from]", "2025-01-01");
  await waitFor("!document.querySelector('[data-export-problem]')");
  check("Export 框：正好 366 天可以下载", await evaluate("return !document.querySelector('[data-export-download]').disabled;"));
  await evaluate("document.querySelector('[data-export-cancel]').click();");
  await waitFor("!document.querySelector('[data-export-dialog]')");
  check("Export 框：Cancel 关框、不下载、页面日期不变", await evaluate(`return window.__blob === null && document.querySelector('input[type=date]').value === '${today}';`));
  check("How to use 写了 Export 起止日期那句", await evaluate("const d = [...document.querySelectorAll('details')].find((x) => x.textContent.includes('How to use — Manifests')); return d.textContent.includes('Pick From and To to export up to one year in one file; each row then starts with its tour date. While it loads you can press Cancel.') && !d.textContent.includes('you see right now');"));
  // ── 日期段导出（后端契约 manifest-range-export-2026-12-07）：一次请求、同一 tab + pill + 屏幕上的列；多天第一列 Tour date ──
  {
    const [yy, mm, dd] = today.split("-").map(Number);
    const plus = (n) => new Date(Date.UTC(yy, mm - 1, dd + n)).toISOString().slice(0, 10);
    const mdy = (ymd) => { const [a, b, c] = ymd.split("-"); return `${b}/${c}/${a}`; };
    const d3 = plus(3);
    const setD = (sel, v) => evaluate(`const el = document.querySelector('${sel}'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '${v}'); el.dispatchEvent(new Event('input', { bubbles: true }));`);
    const openExport = async () => {
      await evaluate("window.__blob = null; window.__download = null; $btn('↓ Export CSV').click();");
      await waitFor("document.querySelector('[data-export-dialog]')");
    };
    await ctl({ unsentFuture: true });
    let from0 = (await mockLog()).length;
    await openExport();
    await setD("[data-export-to]", d3);
    await evaluate("document.querySelector('[data-export-download]').click();");
    await waitFor("window.__blob");
    const rcsv = (await evaluate("return await window.__blob.text();")).replace(/^\uFEFF/, "").split("\r\n");
    const reqs = await since(from0, (e) => e.path === "/api/manifests/export");
    const rq = reqs[0] ? q(reqs[0]) : new URLSearchParams();
    check("日期段导出：一次请求 /api/manifests/export，带 from / to / tab / pill / fields", reqs.length === 1 && rq.get("from") === today && rq.get("to") === d3 && rq.get("tab") === "bus" && !!rq.get("pill") && rq.get("fields") === "order_number,phone,order_total" && !rq.get("include_hidden"), JSON.stringify(reqs.map((e) => e.query)));
    const days = [today, plus(1), plus(2), plus(3)].map(mdy);
    check("日期段导出：第一列 Tour date，后面同一天的列；四天都有行、按日期排", rcsv[0] === "Tour date,Order #,Phone,Order total,Legacy data" && days.every((d) => rcsv.some((l) => l.startsWith(d + ","))) && rcsv.slice(1).map((l) => l.slice(0, 10)).join() === rcsv.slice(1).map((l) => l.slice(0, 10)).sort((a, b) => a.slice(6) + a.slice(0, 5) < b.slice(6) + b.slice(0, 5) ? -1 : 1).join() && rcsv.some((l) => l === days[1] + ",CHD1001,'+15550000001,249.5,"), JSON.stringify(rcsv.slice(0, 4)));
    check("日期段导出：文件名 manifest_<from>_to_<to>_<tab>_<pill>.csv，框关上", (await evaluate("return window.__download;")) === `manifest_${today}_to_${d3}_bus_antelope-bus-tour.csv` && (await evaluate("return !document.querySelector('[data-export-dialog]');")), await evaluate("return window.__download;"));
    // 别的单天：走接口，没有 Tour date 列，文件名同一天的样子。
    await openExport();
    await setD("[data-export-from]", plus(1));
    await setD("[data-export-to]", plus(1));
    await evaluate("document.querySelector('[data-export-download]').click();");
    await waitFor("window.__blob");
    const scsv = (await evaluate("return await window.__blob.text();")).replace(/^\uFEFF/, "").split("\r\n");
    check("别的单天：没有 Tour date 列，文件名 manifest_<那天>_bus_…", scsv[0] === "Order #,Phone,Order total,Legacy data" && (await evaluate("return window.__download;")) === `manifest_${plus(1)}_bus_antelope-bus-tour.csv`, scsv[0]);
    // 没有行：红字，不下载。
    await openExport();
    await setD("[data-export-from]", "2020-01-01");
    await setD("[data-export-to]", "2020-01-05");
    await evaluate("document.querySelector('[data-export-download]').click();");
    await waitFor("document.querySelector('[data-export-error]')");
    check("日期段导出：一天都没有行 ⇒ No rows on these dates.，不下载、框留着", await evaluate("return document.querySelector('[data-export-error]').textContent === 'No rows on these dates.' && window.__blob === null && !!document.querySelector('[data-export-dialog]');"));
    await evaluate("document.querySelector('[data-export-cancel]').click();");
    // 后端 400：红字带后端原句。
    await ctl({ exportFail: "The range can be at most 366 days." });
    await openExport();
    await setD("[data-export-to]", d3);
    await evaluate("document.querySelector('[data-export-download]').click();");
    await waitFor("document.querySelector('[data-export-error]')");
    check("日期段导出：后端 400 ⇒ 红字写后端原句 + Nothing was downloaded.", await evaluate("return document.querySelector('[data-export-error]').textContent === 'Could not export: The range can be at most 366 days. Nothing was downloaded.' && window.__blob === null;"), await evaluate("return document.querySelector('[data-export-error]')?.textContent;"));
    await evaluate("document.querySelector('[data-export-cancel]').click();");
    // 等待时 Loading… + Cancel：按了停掉请求，什么都不下载。
    // 超时（48 12-08 审过的英文）：502 / 503 / 504 / 524、网络断 ⇒ 一句看得懂的红字，建议挑短一点的日期段。
    for (const st of [524, 502]) {
      await ctl({ exportFail: null, exportStatus: st });
      await openExport();
      await setD("[data-export-to]", d3);
      await evaluate("document.querySelector('[data-export-download]').click();");
      await waitFor("document.querySelector('[data-export-error]')");
      check(`日期段导出：后端 / Cloudflare ${st} ⇒ 超时红字（没下载、挑短一点），框留着`, await evaluate("return document.querySelector('[data-export-error]').textContent === 'Could not export: the server took too long to answer or the connection dropped. Nothing was downloaded. Try a shorter date range.' && window.__blob === null && !!document.querySelector('[data-export-dialog]') && !document.querySelector('[data-export-download]').disabled;"), await evaluate("return document.querySelector('[data-export-error]')?.textContent;"));
      await evaluate("document.querySelector('[data-export-cancel]').click();");
    }
    await ctl({ exportStatus: 0 });
    // 网络断：fetch 抛 TypeError。
    await evaluate("window.__fetch0 = window.fetch; window.fetch = (u, o) => String(u).includes('/api/manifests/export') ? Promise.reject(new TypeError('Failed to fetch')) : window.__fetch0(u, o);");
    await openExport();
    await setD("[data-export-to]", d3);
    await evaluate("document.querySelector('[data-export-download]').click();");
    await waitFor("document.querySelector('[data-export-error]')");
    check("日期段导出：网络断 ⇒ 同一句超时红字，不下载", await evaluate("return document.querySelector('[data-export-error]').textContent === 'Could not export: the server took too long to answer or the connection dropped. Nothing was downloaded. Try a shorter date range.' && window.__blob === null;"), await evaluate("return document.querySelector('[data-export-error]')?.textContent;"));
    await evaluate("document.querySelector('[data-export-cancel]').click(); window.fetch = window.__fetch0;");
    await ctl({ exportFail: null, exportDelay: 2500 });
    await openExport();
    await setD("[data-export-to]", d3);
    await evaluate("document.querySelector('[data-export-download]').click();");
    await waitFor("document.querySelector('[data-export-loading]')");
    check("日期段导出：等待时 Loading… 一句 + 日期 / Download 灰掉", await evaluate("return document.querySelector('[data-export-loading]').textContent.includes('Loading… This can take a moment for a long range.') && document.querySelector('[data-export-download]').disabled && document.querySelector('[data-export-from]').disabled;"));
    await evaluate("document.querySelector('[data-export-cancel]').click();");
    await sleep(3000);
    check("日期段导出：Cancel ⇒ 框关上，请求停掉，不下载", await evaluate("return !document.querySelector('[data-export-dialog]') && window.__blob === null;"));
    await ctl({ exportDelay: 0, unsentFuture: false });

    // ── 权限（后端 ee 2026-12-08：/api/manifests/export 挂 manifests.export，partner / 没勾 403）：
    // 有勾、不是 partner ⇒ 出 From / To 框；没勾 ⇒ 照旧直接导当天（不出框、不请求接口）；partner 没有 Export 键。──
    const hook = "window.__blob = null; window.__download = null; const o = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blob = b; return o(b); }; HTMLAnchorElement.prototype.click = function () { window.__download = this.download; };";
    await ctl({ staffPerms: ["manifests.view", "manifests.edit", "manifests.send"] });
    await openPage(`${APP}/manifests?date=${today}&tab=bus`);
    await waitFor("$btn('↓ Export CSV') && document.querySelector('tbody tr')");
    await evaluate(hook);
    from0 = (await mockLog()).length;
    await evaluate("$btn('↓ Export CSV').click();");
    await waitFor("window.__blob");
    await sleep(300);
    check("权限：没勾 manifests.export 的员工 ⇒ 不出日期框，直接导当天（文件名同今天 main），不请求 /api/manifests/export", (await evaluate("return !document.querySelector('[data-export-dialog]');")) && (await evaluate("return window.__download;")) === `manifest_${today}_bus_antelope-bus-tour.csv` && (await since(from0, (e) => e.path === "/api/manifests/export")).length === 0, await evaluate("return window.__download;"));
    check("权限：没勾 manifests.export ⇒ How to use 只写 main 原句，没有 From / To 那句", await evaluate("const d = [...document.querySelectorAll('details')].find((x) => x.textContent.includes('How to use — Manifests')); return !!d && d.textContent.includes('downloads the rows and columns you see right now (this tab and pill only).') && !d.textContent.includes('Pick From and To');"));
    await ctl({ staffPerms: ["manifests.view", "manifests.edit", "manifests.export"] });
    await openPage(`${APP}/manifests?date=${today}&tab=bus`);
    await waitFor("$btn('↓ Export CSV') && document.querySelector('tbody tr')");
    await evaluate(hook);
    await evaluate("$btn('↓ Export CSV').click();");
    await waitFor("document.querySelector('[data-export-dialog]')");
    check("权限：勾了 manifests.export ⇒ How to use 写 From / To 那句", await evaluate("const d = [...document.querySelectorAll('details')].find((x) => x.textContent.includes('How to use — Manifests')); return !!d && d.textContent.includes('Pick From and To to export up to one year in one file');"));
    check("权限：勾了 manifests.export 的员工 ⇒ 出 From / To 框", await evaluate("return !!document.querySelector('[data-export-from]') && !!document.querySelector('[data-export-to]') && window.__blob === null;"));
    // 万一后端回 403：红字用后端原句，不下载。
    await ctl({ export403: true });
    await setD("[data-export-to]", plus(1));
    await evaluate("document.querySelector('[data-export-download]').click();");
    await waitFor("document.querySelector('[data-export-error]')");
    check("权限：后端回 403 ⇒ 红字写后端原句 + Nothing was downloaded.，框留着", await evaluate("return document.querySelector('[data-export-error]').textContent === 'Could not export: You do not have permission to do this. Nothing was downloaded.' && window.__blob === null && !!document.querySelector('[data-export-dialog]');"), await evaluate("return document.querySelector('[data-export-error]')?.textContent;"));
    await evaluate("document.querySelector('[data-export-cancel]').click();");
    await ctl({ export403: false, staffPerms: null });
    // partner 就算勾了 manifests.export 也没有 Export 键（系统定过 partner 不能导出客人资料）。
    await ctl({ partner: true, partnerCodes: ["manifests.view", "manifests.export"] });
    from0 = (await mockLog()).length;
    await openPage(`${APP}/manifests?date=${today}&tab=bus`);
    await waitFor("document.querySelector('table tbody tr')", 60000);
    await sleep(800);
    check("权限：partner 勾了 manifests.export 也没有 Export CSV 键，不请求 /api/manifests/export", await evaluate("const vis = (e) => e && e.offsetParent !== null; return ![...document.querySelectorAll('main button')].filter(vis).some((b) => b.textContent.includes('Export CSV'));") && (await since(from0, (e) => e.path === "/api/manifests/export")).length === 0);
    await ctl({ partner: false, partnerCodes: null });
  }

  // ── Tickets 标签：各存各的列；胶囊按 tour type；start_time 原样 ──
  await ctl({ prefs: { bus: null, tickets: null } });
  await openPage(`${APP}/manifests`);
  from = (await mockLog()).length;
  await evaluate("[...document.querySelectorAll('[role=tab]')].find(t => t.textContent.startsWith('Tickets')).click();");
  await waitFor("document.querySelector('section h2')?.textContent === 'Antelope Canyon'");
  reqs = await since(from, isList);
  check("切到 Tickets：tab=tickets、不带 pill（第一颗由后端定）", reqs.length === 1 && q(reqs[0]).get("tab") === "tickets" && !q(reqs[0]).has("pill"), JSON.stringify(reqs.map((r) => r.query)));
  check("Tickets 另拉自己的列（manifest_cols_tickets）", (await since(from, (e) => e.path === "/api/user-prefs/manifest_cols_tickets")).length === 1);
  check("Tickets 胶囊：tour type、No tour type yet 在最后", (await evaluate("return $pills().map(p => p.text).join('|');")) === "Antelope Canyon 2 pax|No tour type yet 1 pax");
  check("start_time 是 Rezdy 当地时间原文，不换时区", (await evaluate("return $rows()[0][3];")) === "2026-10-07 07:00:00", await evaluate("return $rows()[0][3];"));
  check("地址栏 tab=tickets", await evaluate("return location.search.includes('tab=tickets') && location.search.includes('pill=t%3Aantelope');"));
  // P-Q1 A（Annie 2026-11-22「P-Q1 选A，动手」）：Tickets 不用团色——胶囊回 10-14 之前的白色、没有左边团色条和标题圆点；Bus Tours 照旧团色。
  {
    const tix = await evaluate("const b = $btn('Antelope Canyon'); const s = getComputedStyle(b); const sec = document.querySelector('section h2').closest('section'); return { c: b.style.getPropertyValue('--c'), tc: b.hasAttribute('data-tour-color'), bg: s.backgroundImage, border: s.borderTopColor, left: getComputedStyle(sec).borderLeftWidth, dot: !!document.querySelector('section h2 [data-tour-dot]') };");
    check("P-Q1：Tickets 胶囊不是团色（没有 --c、不是 #7a6ba8 紫），白色渐变 #dedcd3→#d3d0c6（选中）、边 #8f8c82；没有左边团色条、标题没有团色圆点", !tix.c && !tix.tc && tix.bg.includes("rgb(222, 220, 211)") && tix.bg.includes("rgb(211, 208, 198)") && tix.border === "rgb(143, 140, 130)" && tix.left !== "5px" && !tix.dot, JSON.stringify(tix));
    const other = await evaluate("const b = $btn('No tour type yet'); const s = getComputedStyle(b); return { bg: s.backgroundImage, border: s.borderTopColor };");
    check("P-Q1：Tickets 没选中的胶囊白色渐变（paper→#e8e6de）、边 #b5b2a8", other.bg.includes("rgb(232, 230, 222)") && other.border === "rgb(181, 178, 168)", JSON.stringify(other));
  }
  await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Anone`);
  check("按地址栏打开 Tickets 的指定胶囊", await evaluate("return document.querySelector('section h2')?.textContent === 'No tour type yet' && document.querySelector('[role=tab][aria-selected=true]').textContent.startsWith('Tickets');"));

  // ── 换日期：没有单 ──
  await openPage(`${APP}/manifests`);
  from = (await mockLog()).length;
  await evaluate("document.querySelector('[aria-label=\"Previous day\"]').click();");
  await waitFor("document.body.textContent.includes('No live Bus Tour orders for this date.')");
  reqs = await since(from, isList);
  check("‹ 前一天：请求昨天、地址栏去掉 pill", q(reqs[reqs.length - 1]).get("date") === shiftYmd(today, -1) && (await evaluate(`return location.search === '?date=${shiftYmd(today, -1)}&tab=bus';`)), await evaluate("return location.search;"));
  check("没有单：无胶囊、标签数字为 0、Export 禁用", await evaluate("return $pills().length === 0 && $t('[role=tab]')[0] === 'Bus Tour 0 · 0 pax' && $btn('↓ Export CSV').disabled;"));
  await evaluate("$btn('Today').click();");
  await waitFor("document.querySelectorAll('tbody tr').length === 2");
  check("Today 回到今天", await evaluate(`return location.search.startsWith('?date=${today}');`));

  // ── 加载失败 / 存的列拉不到 ──
  await ctl({ fail: true });
  await evaluate("document.querySelector('[aria-label=\"Next day\"]').click();");
  await waitFor("document.body.textContent.includes('Could not load manifests')");
  check("加载失败：写原因", await evaluate("return document.body.textContent.includes('Could not load manifests: Internal Server Error');"));
  await ctl({ fail: false });
  await evaluate("$btn('Retry').click();");
  await waitFor("!document.body.textContent.includes('Could not load manifests') && document.body.textContent.includes('No live')");
  check("Retry 重拉", await evaluate("return document.body.textContent.includes('No live Bus Tour orders');"));
  await ctl({ prefsFail: true });
  from = (await mockLog()).length;
  await openPage(`${APP}/manifests`);
  await waitFor("document.body.textContent.includes('Could not load your saved columns')");
  reqs = await since(from, isList);
  check("存的列拉不到：提示、用默认列照常显示", reqs.length === 1 && !q(reqs[0]).has("fields") && (await evaluate("return $heads().length === 8;")));
  await ctl({ prefsFail: false });

  // ── Cfm # 批量上传：匹配（唯一且人数对 / 人数不符 / 不存在 / 文件内重复）、跨标签跨胶囊取数、写入 ──
  await ctl({ role: "staff", fail: false, prefsFail: false, cfm404: false, prefs: { bus: null, tickets: null }, clearCfm: true });
  await openPage(`${APP}/manifests`); // Bus Tour、Antelope Bus Tour（g:3）默认胶囊
  await evaluate("$btn('↑ Upload confirmation #s').click();");
  await waitFor("$dialog()");
  check("上传面板标题带日期", await evaluate(`return $dialog().textContent.includes('Upload confirmation numbers — ${today}');`));
  await setFile('input[aria-label="Confirmation spreadsheet"]', "cfm-upload.csv");
  await waitFor("$dialog().textContent.includes('rows read')");
  check(
    "解析 + 匹配：7 行，3 条会写、1 条人数不符、1 条找不到、2 条文件内重复",
    await evaluate(
      "const t = $dialog().textContent; return t.includes('7 rows read') && t.includes('New: 3') && t.includes('Pax mismatch: 1') && t.includes('Not found: 1') && t.includes('Duplicate in file: 2');",
    ),
    await evaluate("return $dialog().textContent;"),
  );
  const statuses = await evaluate(
    "return [...$dialog().querySelectorAll('tbody tr')].map(tr => [...tr.children].map(td => td.textContent.trim()));",
  );
  check(
    "预览表：会写的 3 行（含跨胶囊 CHD1003、跨标签 CHD2001）状态和订单号对得上",
    statuses[0][0] === "new" &&
      statuses[0][2] === "CHD1001" &&
      statuses[1][0] === "new" &&
      statuses[1][2] === "CHD1003" &&
      statuses[2][0] === "new" &&
      statuses[2][2] === "CHD2001",
    JSON.stringify(statuses),
  );
  check(
    "Pax 格写成「总数(明细)」（CHD1001 的 2(1A,1inf)）只取开头的总数 2、不加成 4：状态 new、没有 Pax mismatch",
    statuses[0][0] === "new" && statuses[0][2] === "CHD1001" && !statuses[0][8].includes("Pax mismatch"),
    JSON.stringify(statuses[0]),
  );
  check(
    "预览表：人数不符写明系统人数、找不到标 —、重复两行都标出来",
    statuses[3][0] === "pax mismatch" &&
      statuses[3][3] === "999 (system: 4)" &&
      statuses[3][8].includes("Pax mismatch: file says 999, system says 4") &&
      statuses[4][0] === "—" &&
      statuses[4][2] === "CHDGHOST9" &&
      statuses[4][8].includes("not found in this day") &&
      statuses[5][0] === "duplicate in file" &&
      statuses[6][0] === "duplicate in file",
    JSON.stringify(statuses),
  );
  check(
    "按钮只统计会写的那几条",
    await evaluate("return $btn('Save', $dialog()).textContent.trim() === 'Save 3 confirmation numbers';"),
    await evaluate("return $btn('Save', $dialog()).textContent.trim();"),
  );
  let cfmFrom = (await mockLog()).length;
  await evaluate("$btn('Save 3', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('Saved 3 confirmation numbers')");
  const puts = await since(cfmFrom, (e) => e.path === "/api/manifests/cfm" && e.method === "PUT");
  check(
    "只写了 3 条，订单 / 产品 / 团期 / 确认号对得上（跨胶囊 g:7、跨标签 tickets 都写成功，不是只认当前这一屏）",
    puts.length === 3 &&
      puts.some((p) => p.body.order_number === "CHD1001" && p.body.product_code === "ANT01" && p.body.tour_date === today && p.body.confirmation_no === "AAA111") &&
      puts.some((p) => p.body.order_number === "CHD1003" && p.body.product_code === "GCW01" && p.body.tour_date === today && p.body.confirmation_no === "AAA333") &&
      puts.some((p) => p.body.order_number === "CHD2001" && p.body.product_code === "TIX01" && p.body.tour_date === today && p.body.confirmation_no === "AAA444"),
    JSON.stringify(puts.map((p) => p.body)),
  );
  await evaluate("$btn('Close', $dialog()).click();");
  await waitFor("!$dialog()");
  check("写成功后父页面重拉：当前胶囊里的 CHD1001 显示新存的 Cfm #", await evaluate("return $cfm('CHD1001').value === 'AAA111';"));

  // ── Cfm # 上传前先对比（Annie 方案 B，后端 837360f）：已有不同号默认保留，勾 Overwrite 才覆盖 ──
  await ctl({ role: "staff", cfm404: false, clearCfm: true, resetCalls: true });
  await ctl({ seedCfmMap: [["CHD1002", "OLD222"], ["CHD1003", "AAA333"], ["CHD1004", "OLD444"], ["CHD2001", "OLD555"]], reminderSent: ["CHD1004"] });
  await openPage(`${APP}/manifests`);
  await evaluate("$btn('↑ Upload confirmation #s').click();");
  await waitFor("$dialog()");
  cfmFrom = (await mockLog()).length;
  await setFile('input[aria-label="Confirmation spreadsheet"]', "cfm-upload-conflict.csv");
  await waitFor("$dialog().textContent.includes('rows read')");
  const pv = (await since(cfmFrom, (e) => e.path === "/api/manifests/cfm/preview"))[0]?.body;
  check(
    "先调对比接口：只送能定位到的 6 行（含文件里空格的两行）、带 product_code；找不到的 CHDGHOST9 不送；没有写请求",
    pv && pv.tour_date === today && pv.items.length === 6 && pv.items.every((i) => i.product_code) &&
      pv.items.some((i) => i.order_number === "CHD2002" && i.confirmation_no === "") &&
      !pv.items.some((i) => i.order_number === "CHDGHOST9") &&
      (await since(cfmFrom, (e) => e.path === "/api/manifests/cfm" && e.method === "PUT")).length === 0,
    JSON.stringify(pv),
  );
  check(
    "汇总：7 行、New 1、Same 1、Different 3、Not found 1；黄条写 3 orders、其中 1 个已发过提醒",
    await evaluate("const t = $dialog().textContent; return t.includes('7 rows read') && t.includes('New: 1') && t.includes('Same, skipped: 1') && t.includes('Different from saved: 3') && t.includes('Not found: 1') && t.includes('3 orders have a Cfm # that the file changes') && t.includes('1 of them already got a ticket reminder');"),
    await evaluate("return $dialog().textContent;"),
  );
  const rowOf = (o) => evaluate(`const tr = $dialog().querySelector('tr[data-cfm-line="${o}"]'); return tr ? { cells: [...tr.children].map((td) => td.textContent.trim()), box: tr.querySelector('input[type=checkbox]')?.checked ?? null } : null;`);
  const r1002 = await rowOf("CHD1002");
  const r1004 = await rowOf("CHD1004");
  const r2001 = await rowOf("CHD2001");
  const r2002 = await rowOf("CHD2002");
  check("不同的行：现有 OLD222 → 文件 NEW222，Overwrite 默认没勾", r1002 && r1002.cells[0] === "different" && r1002.cells[5] === "OLD222" && r1002.cells[6] === "NEW222" && r1002.box === false, JSON.stringify(r1002));
  check("已发过提醒的行：标签写 reminder already sent、写 guest got the old number、默认没勾", r1004 && r1004.cells[0].includes("reminder already sent") && r1004.cells[7].includes("guest got the old number") && r1004.box === false, JSON.stringify(r1004));
  check("文件里是空格、系统已有号：写 (empty)、写 clears the saved number、默认没勾", r2001 && r2001.cells[0].includes("file is empty") && r2001.cells[5] === "OLD555" && r2001.cells[6] === "(empty)" && r2001.cells[7].includes("clears the saved number") && r2001.box === false, JSON.stringify(r2001));
  check("文件空格、系统也没有：不显示成可写（—）", r2002 && r2002.cells[0] === "—" && r2002.box === null, JSON.stringify(r2002));
  check(
    "底部：Will save 1 new, overwrite or clear 0, keep 3；蓝键 Save 1 confirmation number",
    await evaluate("return $dialog().querySelector('[data-cfm-plan]').textContent.trim() === 'Will save 1 new, overwrite or clear 0, keep 3 saved numbers.' && $btn('Save', $dialog().lastElementChild).textContent.trim() === 'Save 1 confirmation number' && getComputedStyle($btn('Save', $dialog().lastElementChild)).backgroundColor === 'rgb(59, 130, 246)';"),
    await evaluate("return $dialog().querySelector('[data-cfm-plan]').textContent;"),
  );
  await evaluate("$btn('Tick Overwrite on the ones not yet sent', $dialog()).click();");
  await sleep(100);
  check(
    "「勾上没发过的」：CHD1002 和空格那行勾上、已发过的 CHD1004 不碰；蓝键变 Save 1 and overwrite 2",
    (await rowOf("CHD1002")).box === true && (await rowOf("CHD2001")).box === true && (await rowOf("CHD1004")).box === false &&
      (await evaluate("return $btn('Save', $dialog().lastElementChild).textContent.trim() === 'Save 1 and overwrite 2';")),
  );
  await evaluate("$btn('Keep all saved numbers', $dialog()).click();");
  await sleep(100);
  check("Keep all saved numbers：全部取消勾选", (await rowOf("CHD1002")).box === false && (await rowOf("CHD2001")).box === false);
  await evaluate("$btn('Tick Overwrite on the ones not yet sent', $dialog()).click();");
  await sleep(100);
  cfmFrom = (await mockLog()).length;
  await evaluate("$btn('Save 1 and overwrite 2', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('Saved 1 confirmation number, overwrote 2')", 15000);
  const cputs = await since(cfmFrom, (e) => e.path === "/api/manifests/cfm" && e.method === "PUT");
  check(
    "只写新的 + 勾了的：CHD1001=AAA111、CHD1002=NEW222、CHD2001 清空（空串）；CHD1003(same) / CHD1004(没勾) / CHD2002 都没写",
    cputs.length === 3 &&
      cputs.some((q) => q.body.order_number === "CHD1001" && q.body.confirmation_no === "AAA111") &&
      cputs.some((q) => q.body.order_number === "CHD1002" && q.body.confirmation_no === "NEW222") &&
      cputs.some((q) => q.body.order_number === "CHD2001" && q.body.confirmation_no === ""),
    JSON.stringify(cputs.map((q) => q.body)),
  );
  check("结果：Saved 1 confirmation number, overwrote 2, kept 1 saved number", await evaluate("return $dialog().textContent.includes('Saved 1 confirmation number, overwrote 2, kept 1 saved number.');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Close', $dialog()).click();");
  await waitFor("!$dialog()");
  // 对比接口出错：整个上传停下，不盲写
  await ctl({ cfmPreviewFail: true });
  await evaluate("$btn('↑ Upload confirmation #s').click();");
  await waitFor("$dialog()");
  cfmFrom = (await mockLog()).length;
  await setFile('input[aria-label="Confirmation spreadsheet"]', "cfm-upload-conflict.csv");
  await waitFor("$dialog().textContent.includes('Could not compare')");
  check(
    "对比失败：写明 Nothing was saved、不出预览表、没有写请求",
    await evaluate("const t = $dialog().textContent; return t.includes('Could not compare with the saved numbers') && t.includes('Nothing was saved') && !$dialog().querySelector('tbody tr') && $btn('Save', $dialog().lastElementChild).disabled;") &&
      (await since(cfmFrom, (e) => e.path === "/api/manifests/cfm" && e.method === "PUT")).length === 0,
  );
  await evaluate("$btn('Close', $dialog()).click();");
  await waitFor("!$dialog()");
  await ctl({ cfmPreviewFail: false, reminderSent: [], clearCfm: true });

  // ── 门票 Cfm # 规则（后端 51ffe2ca，Annie 2026-11-06）：存着的号不到 6 位数字（current_too_short）⇒ Overwrite 默认勾 ──
  await ctl({ cfmRule: {}, seedCfmMap: [["CHD1002", "1"], ["CHD1004", "OLD444444"], ["CHD2001", "OLD555555"]] });
  await evaluate("$btn('↑ Upload confirmation #s').click();");
  await waitFor("$dialog()");
  await setFile('input[aria-label="Confirmation spreadsheet"]', "cfm-upload-conflict.csv");
  await waitFor("$dialog().textContent.includes('rows read')");
  {
    const a = await rowOf("CHD1002");
    const b = await rowOf("CHD1004");
    const c = await rowOf("CHD2001");
    check("Cfm 规则：存着的号是「1」（不到 6 位数字）的 CHD1002 Overwrite 默认勾上", a && a.cells[0].startsWith("different") && a.cells[5] === "1" && a.box === true, JSON.stringify(a));
    check("Cfm 规则：存着的号够 6 位的（CHD1004 已发过、CHD2001 文件空格）照旧默认不勾", b && b.box === false && c && c.box === false, JSON.stringify([b, c]));
    check("Cfm 规则：蓝键跟着变 Save 2 and overwrite 1（新的 CHD1001 / CHD1003 + 默认勾的 CHD1002；staff 仍可取消）", await evaluate("return $btn('Save', $dialog().lastElementChild).textContent.trim() === 'Save 2 and overwrite 1';"), await evaluate("return $btn('Save', $dialog().lastElementChild)?.textContent;"));
  }
  await evaluate("$btn('Close', $dialog()).click();");
  await waitFor("!$dialog()");
  await ctl({ cfmRule: null, clearCfm: true });

  // ── 表头缺订单号 / 确认号列：报错、不显示预览表、不让误操作 ──
  await evaluate("$btn('↑ Upload confirmation #s').click();");
  await waitFor("$dialog()");
  await setFile('input[aria-label="Confirmation spreadsheet"]', "cfm-upload-bad.csv");
  await waitFor("$dialog().textContent.includes('Could not find')");
  check(
    "表头缺列：报错写明缺什么、不出预览表",
    await evaluate(
      "return $dialog().textContent.includes('Could not find an order number column') && $dialog().textContent.includes('a confirmation number column') && !$dialog().querySelector('tbody tr');",
    ),
  );
  // 拖放（Annie 12-21「上传拖放按钮照旧整行能拖」）：放下 = 文件放进原生框 + change，跟点选同一个 onFile。
  await dropChecks({ evaluate, waitFor, check, sleep }, {
    tag: "man Upload confirmation numbers",
    target: 'input[aria-label="Confirmation spreadsheet"]',
    good: { name: "cfm-drop.csv", type: "text/csv", text: require("fs").readFileSync(path.join(__dirname, "cfm-upload.csv"), "utf8") },
    bad: { name: "cfm-drop.pdf", type: "application/pdf" },
    badText: "This box takes .csv or .xlsx files only.",
    single: true,
    after: "$dialog().textContent.includes('7 rows read') && $dialog().textContent.includes('New: 3') && document.querySelector('input[aria-label=\"Confirmation spreadsheet\"]').files[0]?.name === 'cfm-drop.csv'",
    afterName: "读出 7 行、New: 3，原生框显示 cfm-drop.csv",
    outside: true,
  });
  check("man Upload confirmation numbers 拖放：提示里有 Or drag the file here.", await evaluate("return $dialog().textContent.includes('Or drag the file here.');"));
  await evaluate("$btn('Close', $dialog()).click();");
  await waitFor("!$dialog()");

  // ── 分节 + 勾选 + 按名单发送（后端 main-manifest-sections ①②③，Annie 2026-10-09）──
  await ctl({ role: "staff", prefs: { bus: null, tickets: null }, sections: true, resetSent: true, sendFail: "", clearCfm: true });
  await openPage(`${APP}/manifests`);
  await waitFor("document.querySelectorAll('tr[data-section]').length === 2");
  check("分节：每节一行标题（节名 + 几单 · 几人），节下是这一节的行", await evaluate("const s = [...document.querySelectorAll('tr[data-section]')]; return s.map(t => t.textContent.trim()).join('|') === 'UPPER ANTELOPE1 order · 2 pax|SHUTTLE: LAS VEGAS → PAGE1 order · 4 pax' && s[0].nextElementSibling.getAttribute('data-row').startsWith('CHD1001') && s[1].nextElementSibling.getAttribute('data-row').startsWith('CHD1002');"), await evaluate("return [...document.querySelectorAll('tr[data-section]')].map(t => t.textContent.trim()).join('|');"));
  check("G198 后端没上线（节上没有 show_cfm）：节标题没有 Cfm # 格、不写 Tour time", await evaluate("return !document.querySelector('[data-section-cfm]') && !document.querySelector('tr[data-section]').textContent.includes('Tour time');"));
  check("节标题有底色、团和 shuttle 不同色", await evaluate("const c = [...document.querySelectorAll('tr[data-section] td')].map(td => td.style.background); return c[0] && c[1] && c[0] !== c[1];"));
  check("单号左边有计数列（表头 #）：每节各自从 1 排（Annie 2026-10-15）", await evaluate("const th = document.querySelectorAll('thead th')[1]; const s = [...document.querySelectorAll('tr[data-section]')]; const first = (t) => t.nextElementSibling.querySelector('[data-count]').textContent; return th.textContent.trim() === '#' && first(s[0]) === '1' && first(s[1]) === '1' && s.every(t => t.querySelector('td').colSpan === document.querySelectorAll('thead th').length);"), await evaluate("return [...document.querySelectorAll('[data-count]')].map(c => c.textContent).join(',');"));
  check("表头左上角上下两个框 ALL / unsent（Annie 2026-11-21「我要上下两个框啊」「ALL / unsent」）；操作条 0 selected、按钮关着", await evaluate("return [...document.querySelectorAll('thead th label')].slice(0, 2).map((l) => l.textContent.trim()).join('|') === 'ALL|unsent' && !!document.querySelector('thead th [data-select-all]') && !!document.querySelector('thead th [data-select-unsent]') && $bar().textContent.includes('0 orders selected · 0 pax') && $btn('Send tour confirmation', $bar()).disabled && $btn('Send message', $bar()).disabled;"));
  await evaluate("document.querySelector('tr[data-section] input').click();");
  check("勾节标题 = 全选这一节", await evaluate("return $bar().textContent.includes('1 order selected · 2 pax') && $box('CHD1001').checked && !$box('CHD1002').checked;"));
  await evaluate("document.querySelector('thead th input').click();");
  check("Select all = 全选整张表，两个节标题也都勾上", await evaluate("return $bar().textContent.includes('2 orders selected · 6 pax') && [...document.querySelectorAll('tr[data-section] input')].every(c => c.checked);"));
  await evaluate("$btn('Clear', $bar()).click();");
  check("Clear 清空", await evaluate("return $bar().textContent.includes('0 orders selected') && !$box('CHD1001').checked;"));
  // Select unsent + 大勾选框（Annie 2026-10-18）；2026-11-21 改成 unsent 框
  await evaluate("document.querySelector('thead th [data-select-unsent]').click();");
  await sleep(100);
  check("Select unsent：没发过的 CHD1001 勾上、已发过的 CHD1002 不勾；操作条 1 order selected", await evaluate("return $box('CHD1001').checked && !$box('CHD1002').checked && $bar().textContent.includes('1 order selected');"));
  // Bus Tours 也加 NEW（Annie 2026-11-21「T-Q3 Bus Tours 要不要也加 NEW  要，  new的颜色选B，动手」）：按 sent_tour_at，同 unsent 框。
  check("Bus NEW：没发过的 CHD1001 有 NEW、发过的 CHD1002 没有", await evaluate("const t = (o) => !!$box(o).closest('tr').querySelector('[data-new-tag]'); return t('CHD1001') && !t('CHD1002');"));
  check("Bus NEW：勾选列不被撑宽", await evaluate("const w = () => document.querySelector('thead th').getBoundingClientRect().width; const a = w(); const st = document.createElement('style'); st.textContent = '[data-new-tag]{display:none!important}'; document.head.appendChild(st); await new Promise((r) => setTimeout(r, 50)); const b = w(); st.remove(); return Math.abs(a - b) < 0.5;"));
  check("勾选框 20px（行、表头 Select all）", await evaluate("const w = (el) => Math.round(el.getBoundingClientRect().width); return w($box('CHD1001')) === 20 && w(document.querySelector('thead th input')) === 20;"));
  check("整个单元格可点：点勾选框外面的单元格也能勾上 CHD1002", await evaluate("const lab = $box('CHD1002').closest('label'); const r = lab.getBoundingClientRect(); return r.width >= 30 && r.height >= 34;") && (await evaluate("$box('CHD1002').closest('label').click(); return $box('CHD1002').checked;")));
  await evaluate("$btn('Clear', $bar()).click();");

  // ── G232 不能发的行（CHD 组 = Admin fee，Annie 2026-11-02「不发送」）：sendable:false 不能勾 ──
  await ctl({ unsendable: ["CHD1002"] });
  await openPage(`${APP}/manifests`);
  await waitFor("document.querySelectorAll('tr[data-section]').length === 2 && $box('CHD1001')");
  check("sendable:false 的行没有勾选框（同 Hidden rows），行照样显示；能发的行照旧有", await evaluate("const tr = document.querySelector('tr[data-row^=\"CHD1002\"]'); const lab = tr.querySelector('td label'); return !!tr && lab.hidden && getComputedStyle(lab).display === 'none' && !!$box('CHD1001') && !$box('CHD1001').closest('label').hidden;"));
  check("只有不能发的行的那一节：节标题的全选关着", await evaluate("const s = document.querySelector('tr[data-section=\"outbound:SHUTTLE: LAS VEGAS → PAGE\"] input'); return s.disabled && !s.checked;"));
  await evaluate("document.querySelector('thead th input').click();");
  await sleep(100);
  check("Select all 不带不能发的行：1 order selected · 2 pax，表头 Select all 显示勾上", await evaluate("return $bar().textContent.includes('1 order selected · 2 pax') && document.querySelector('thead th input').checked;"));
  await evaluate("$btn('Clear', $bar()).click();");
  await ctl({ clearTour: true });
  await openPage(`${APP}/manifests`);
  await waitFor("$box('CHD1001')");
  await evaluate("document.querySelector('thead th [data-select-unsent]').click();");
  await sleep(100);
  check("Select unsent 不带不能发的行（CHD1002 没发过也不勾）", await evaluate("return $box('CHD1001').checked && $bar().textContent.includes('1 order selected · 2 pax');"));
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog()");
  check("发送名单里没有不能发的行", await evaluate("return !!$dialog().querySelector('[data-pick=\"CHD1001\"]') && !$dialog().querySelector('[data-pick=\"CHD1002\"]') && !$dialog().textContent.includes('CHD1002');"));
  await evaluate("$btn('Cancel', $dialog())?.click() ?? $btn('Close', $dialog())?.click();");
  await waitFor("!$dialog()");
  await ctl({ unsendable: null, resetSent: true });

  // ── G232 admin_fee 标签（CHD 组 = Admin fee）：排在 Bus / Tickets 后面，只看不发 ──
  check("旧后端（没有 admin_fee）：只有 Bus Tour、Tickets 两个标签", await evaluate("return [...document.querySelectorAll('[role=tab]')].length === 2;"));
  await ctl({ adminFee: true });
  await openPage(`${APP}/manifests`);
  await waitFor("document.querySelectorAll('[role=tab]').length === 3");
  check("admin_fee 标签排在 Bus Tour、Tickets 后面，名字用后端给的组名 CHD", await evaluate("const t = [...document.querySelectorAll('[role=tab]')].map(b => b.textContent); return t[0].startsWith('Bus Tour') && t[1].startsWith('Tickets') && t[2].startsWith('CHD');"));
  await evaluate("[...document.querySelectorAll('[role=tab]')][2].click();");
  await waitFor("document.querySelector('tr[data-row^=\"CHD-88041\"]')");
  check("CHD 标签（按组一个胶囊）：5 行费用单，默认列含 Status / Paid / Due", await evaluate("const h = [...document.querySelectorAll('thead th')].map(th => th.textContent.trim()); return document.querySelectorAll('tr[data-row]').length === 5 && ['Status', 'Paid', 'Due', 'Amount (this item)', 'Order total'].every(x => h.includes(x));"));
  check("CHD 标签：没有勾选框、没有 Select all / Select all unsent、没有发送条", await evaluate("return [...document.querySelectorAll('tr[data-row] label')].every(l => l.hidden) && document.querySelector('thead th > div').hidden && !$bar();"));
  check("CHD 标签：没有灰色说明条（Annie 题 3「不要说明」）", await evaluate("return !document.body.textContent.includes('Admin fees, for tracking only.');"));
  check("CHD 标签：默认列有 Fee item；没有团日期、放在下单日的行（shown_on=order_date）在 Product 下面写 reason_label，有团日期的不写", await evaluate("const h = [...document.querySelectorAll('thead th')].map(th => th.textContent.trim()); const note = (o) => document.querySelector('tr[data-row^=\"' + o + '\"] [data-shown-on]'); const pi = h.indexOf('Product'); const cell = document.querySelector('tr[data-row^=\"CHD-88041\"]').children[pi]; return h.includes('Fee item') && note('CHD-88041')?.textContent === 'Admin fee - no tour date, shown on order date (Nov 2)' && cell.contains(note('CHD-88041')) && !note('CHD-88102');"));
  check("CHD 标签：地址栏带 tab=admin_fee", await evaluate("return new URLSearchParams(location.search).get('tab') === 'admin_fee';"));
  check("CHD 标签：没收齐款（Due 不是 0）的 CHD-88057 整行淡红，收齐的、已取消的不标", await evaluate("const bg = (o) => getComputedStyle(document.querySelector('tr[data-row^=\"' + o + '\"]')).backgroundColor; return bg('CHD-88057') === 'rgb(253, 236, 235)' && ['CHD-88041', 'CHD-88063', 'CHD-88102', 'CHD-88110'].every(o => bg(o) !== 'rgb(253, 236, 235)');"));
  check("CHD 标签：标签、表头照其他标签写 pax（Annie 题 2「按照客人人数」，费用件数 = 人数）", await evaluate("const t = [...document.querySelectorAll('[role=tab]')].map(b => b.textContent.replace(/ +/g, ' ').trim()); const head = [...document.querySelectorAll('section span')].some(s => s.textContent === '5 orders · 9 pax · 5 rows'); return t[2] === 'CHD 5 · 9 pax' && /pax$/.test(t[0]) && head && !document.body.textContent.includes('unknown');"));
  await ctl({ adminFeePills: "product" });
  await openPage(`${APP}/manifests?tab=admin_fee`);
  await waitFor("document.querySelector('tr[data-row^=\"CHD-88041\"]')");
  check("CHD 标签（每个产品一个胶囊，Annie 题 0 选 A）：胶囊写产品名 + pax", await evaluate("const b = [...document.querySelectorAll('button')].map(x => x.textContent.replace(/ +/g, ' ').trim()); return ['Upgrade 5 pax', 'Mystical Ante upgrade fee 2 pax', 'Reschedule Fee 2 pax'].every(x => b.includes(x));"));
  await openPage(`${APP}/manifests?tab=admin_fee&pill=p%3APLU3N8`);
  await waitFor("document.querySelector('tr[data-row^=\"CHD-88057\"]')");
  check("CHD 标签：点 Upgrade 胶囊只看 Upgrade 的 2 单，表头「2 orders · 5 pax · 2 rows」", await evaluate("return document.querySelectorAll('tr[data-row]').length === 2 && [...document.querySelectorAll('section span')].some(s => s.textContent === '2 orders · 5 pax · 2 rows');"));
  await ctl({ adminFeeNullPax: true });
  await openPage(`${APP}/manifests?tab=admin_fee&pill=p%3APFYF01`);
  await waitFor("document.querySelector('tr[data-row^=\"CHD-88110\"]')");
  check("CHD 标签：拿不到件数的行（pax null）Pax 写「—」；标签、胶囊、表头写「1 pax + 1 unknown」", await evaluate("const h = [...document.querySelectorAll('thead th')].map(th => th.textContent.trim()); const cell = document.querySelector('tr[data-row^=\"CHD-88110\"]').children[h.indexOf('Pax')]; const t = [...document.querySelectorAll('[role=tab]')].map(b => b.textContent.replace(/ +/g, ' ').trim()); const b = [...document.querySelectorAll('button')].map(x => x.textContent.replace(/ +/g, ' ').trim()); return cell.textContent.trim() === '—' && t[2] === 'CHD 5 · 8 pax + 1 unknown' && b.includes('Reschedule Fee 1 pax + 1 unknown') && b.includes('Upgrade 5 pax') && [...document.querySelectorAll('section span')].some(s => s.textContent === '2 orders · 1 pax + 1 unknown · 2 rows');"));
  await ctl({ adminFeeNullPax: false });
  await ctl({ adminFeePills: null });
  await openPage(`${APP}/manifests?tab=bus`);
  await waitFor("$box('CHD1001')");
  check("回到 Bus Tour：勾选和发送条照旧，没有说明条", await evaluate("return !!$bar() && !document.body.textContent.includes('Admin fees, for tracking only.');"));
  await ctl({ adminFee: false });

  // ── G198 Main Manifest 的 Cfm # 格（后端 8a bbf3d08；preview 4p4g9f2M8hNXBB7UPRxWqd ③）──
  await ctl({ g198: true });
  await openPage(`${APP}/manifests`);
  await waitFor("document.querySelector('[data-section-cfm]')");
  const secCfm = "document.querySelector('tr[data-section=\"tour:UPPER ANTELOPE\"] [data-section-cfm]')";
  check("G198 开了格的节：标题行写「1 order · 2 pax · Tour time 12:40P」，后面一格 Cfm # + Save；shuttle 节没有", await evaluate(`const tr = document.querySelector('tr[data-section="tour:UPPER ANTELOPE"]'); const c = ${secCfm}; return !!c && tr.textContent.includes('1 order · 2 pax · Tour time 12:40P') && !!c.querySelector('input[aria-label="Cfm # for UPPER ANTELOPE"]') && !!$btn('Save', c) && !document.querySelector('tr[data-section^="outbound"] [data-section-cfm]');`), await evaluate("return document.querySelector('tr[data-section]').textContent;"));
  check("G198 Cfm # 格靠左，紧跟在「… · Tour time」后面（同一行）", await evaluate(`const tr = document.querySelector('tr[data-section="tour:UPPER ANTELOPE"]'); const sp = [...tr.querySelectorAll('span')].find((s) => s.textContent.includes('Tour time')); const a = sp.getBoundingClientRect(), b = ${secCfm}.getBoundingClientRect(); return b.left >= a.right - 1 && b.left - a.right < 30 && Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) < 12 && b.right < tr.getBoundingClientRect().left + tr.getBoundingClientRect().width / 2 + 200;`), await evaluate(`const tr = document.querySelector('tr[data-section="tour:UPPER ANTELOPE"]'); const sp = [...tr.querySelectorAll('span')].find((s) => s.textContent.includes('Tour time')); return JSON.stringify([sp.getBoundingClientRect(), ${secCfm}.getBoundingClientRect()]);`));
  check("G198 没填号：框空、写 Not filled，Save 灰着；灰字 Shows on every bus with this section；Save 是提交蓝", await evaluate(`const c = ${secCfm}; const i = c.querySelector('input'); const b = $btn('Save', c); return i.value === '' && i.placeholder === 'Not filled' && b.disabled && c.textContent.includes('Shows on every bus with this section') && getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)';`));
  from = (await mockLog()).length;
  await evaluate(`$setValue(${secCfm}.querySelector('input'), '4471');`);
  await evaluate(`$btn('Save', ${secCfm}).click();`);
  await sleep(600);
  let sc = await since(from, (e) => e.method === "PUT" && e.path === "/api/manifests/section-cfm");
  check("G198 填 4471 点 Save：PUT /api/manifests/section-cfm {tour_date, manifest_id:3, section:'UPPER ANTELOPE', cfm_no:'4471'}，写 Saved", sc.length === 1 && sc[0].body.manifest_id === 3 && sc[0].body.section === "UPPER ANTELOPE" && sc[0].body.cfm_no === "4471" && /^\d{4}-\d{2}-\d{2}$/.test(sc[0].body.tour_date) && (await evaluate(`return ${secCfm}.textContent.includes('Saved');`)), JSON.stringify(sc));
  await openPage(`${APP}/manifests`);
  await waitFor(`${secCfm} && ${secCfm}.querySelector('input').value === '4471'`);
  check("G198 重新打开：框里 4471，灰字 Saved by ZZ Test · 钟点", await evaluate(`return /Saved by ZZ Test · \\d{1,2}:\\d{2} (AM|PM)/.test(${secCfm}.textContent);`), await evaluate(`return ${secCfm}.textContent;`));
  from = (await mockLog()).length;
  await evaluate(`$setValue(${secCfm}.querySelector('input'), '');`);
  await evaluate(`$btn('Save', ${secCfm}).click();`);
  await sleep(600);
  sc = await since(from, (e) => e.method === "PUT" && e.path === "/api/manifests/section-cfm");
  check("G198 清空再 Save：cfm_no 送 \"\"，灰字回到 Shows on every bus…", sc.length === 1 && sc[0].body.cfm_no === "" && (await evaluate(`return ${secCfm}.textContent.includes('Shows on every bus with this section') || ${secCfm}.textContent.includes('Saved');`)), JSON.stringify(sc));
  await ctl({ sectionCfm400: true });
  await evaluate(`$setValue(${secCfm}.querySelector('input'), '9999');`);
  await evaluate(`$btn('Save', ${secCfm}).click();`);
  await sleep(600);
  check("G198 后端 400：红字写后端原话，框里的号留着", await evaluate(`const a = ${secCfm}.querySelector('[role=alert]'); return !!a && a.textContent.includes('does not have a Cfm # box') && ${secCfm}.querySelector('input').value === '9999';`));
  await ctl({ sectionCfm400: false, g198: false });
  await openPage(`${APP}/manifests`);
  await waitFor("document.querySelectorAll('tr[data-section]').length === 2");

  // 补拉不到 guest_pickup_time 时：名单上的时间空着，不退回发车时间（Departure time 比客人收到的早 15 分钟）
  await evaluate("document.querySelector('thead th input').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && $dialog().querySelector('tr[data-order=\"CHD1001\"]')");
  check("没有 guest_pickup_time：名单不退回发车时间 7:00", await evaluate("return !$dialog().querySelector('tr[data-order=\"CHD1001\"]').textContent.includes('7:00 AM');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Cancel', $dialog()).click();");
  await waitFor("!$dialog()");
  await evaluate("$btn('Clear', $bar()).click();");

  // 后端减 15 已上线：名单上的 Pickup time 写 guest_pickup_time（客人会收到的时间）；读不出时写空，不退回发车时间
  await ctl({ minus15: true });
  await evaluate("document.querySelector('thead th input').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && $dialog().querySelector('tr[data-order=\"CHD1001\"]')?.textContent.includes('6:45 AM')");
  check("减 15 上线后：名单表头 Pickup time，CHD1001 写 6:45 AM（不是发车 7:00）；读不出的 CHD1002 空着、不写 7:15", await evaluate("const g = (o) => $dialog().querySelector(`tr[data-order=\"${o}\"]`).textContent; return [...$dialog().querySelectorAll('th')].some(th => th.textContent === 'Pickup time') && g('CHD1001').includes('6:45 AM') && !g('CHD1001').includes('7:00 AM') && !g('CHD1002').includes('7:15 AM');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Cancel', $dialog()).click();");
  await waitFor("!$dialog()");
  await evaluate("$btn('Clear', $bar()).click();");

  // 团确认：每节一个 tour type 下拉，不预选（Annie 2026-10-09 下午）；名单表全选 / 单选 / Send anyway（Annie 2026-10-13）
  await evaluate("document.querySelector('thead th input').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  // auto-send（2026-10-15）起按产品默认的 tour type 预填；这里的产品都没配（bus_tour_type ""）⇒ 空着、写 No tour type set。
  check("团确认弹窗：每节一行、产品没配 tour type ⇒ 下拉空着（Don't send）、写出这一节勾了几位、已发过几位",await evaluate("const g = [...$dialog().querySelectorAll('[data-group]')]; return g.map(x => x.getAttribute('data-group')).join('|') === 'UPPER ANTELOPE|SHUTTLE: LAS VEGAS → PAGE' && g.every(x => x.querySelector('select, [data-select-menu]').value === '') && g[0].textContent.includes('1 of 1 ticked') && g[1].textContent.includes('0 of 1 ticked · 1 already sent, skipped');"), await evaluate("return [...$dialog().querySelectorAll('[data-group] small')].map(x => x.textContent).join(' | ');"));
  // 2026-12-28：这一项以前写成 JS 字符串里的 &apos;，页面上原样显示出来。
  const dontSend = await evaluate("const el = $dialog().querySelector('[data-group] select, [data-group] [data-select-menu]'); const first = (await $selOptions(el))[0]; return { shown: $selLabel(el), first, text: el.textContent.trim(), entity: /&[a-z]+;|&#\\d+;/i.test($dialog().textContent) };");
  check("tour type 下拉：空着时和第一项都显示 — Don't send —，弹窗里没有 &apos; 这类没解开的符号", dontSend.first?.value === "" && dontSend.first.label === "— Don't send —" && dontSend.shown === "— Don't send —" && dontSend.text.includes("— Don't send —") && !dontSend.entity, JSON.stringify(dontSend));
  check("团确认弹窗：每节一张名单表（同发送页）；已发过的那一行淡黄、标签写谁发的和时间（洛杉矶）；写明不带 MTLV", await evaluate("const t = $dialog().textContent; const sent = $dialog().querySelector('tr[data-order=\"CHD1002\"]'); const fresh = $dialog().querySelector('tr[data-order=\"CHD1001\"]'); return $dialog().querySelectorAll('[data-group] table').length === 2 && sent.className.includes('bg-[#fff8e1]') && sent.textContent.includes('ZZ Test Two') && sent.textContent.includes('Sent by ZZ Test Staff on Oct 6, 2026, 4:12 PM') && !fresh.className.includes('bg-[#fff8e1]') && fresh.textContent.includes('6:45 AM') && t.includes('Already sent (highlighted): 1. They are skipped unless you tick Send anyway.') && t.includes('MTLV is not included');"), await evaluate("return $dialog().textContent;"));
  check("名单表的勾选：没发过的默认勾上；发过的不勾、勾选框灰着（跟着 Send anyway），行里有 Send anyway、表头有 Select all / Send anyway (all)", await evaluate("const p = (o) => $dialog().querySelector(`[data-pick=\"${o}\"]`); const a = $dialog().querySelector('[data-again=\"CHD1002\"]'); return p('CHD1001').checked && !p('CHD1001').disabled && !p('CHD1002').checked && p('CHD1002').disabled && !!a && !a.checked && !$dialog().querySelector('[data-again=\"CHD1001\"]') && !!$dialog().querySelector('input[aria-label=\"Select all in Guests in UPPER ANTELOPE\"]') && $dialog().textContent.includes('Send anyway (all)');"));
  check("产品没配 tour type：每节下拉下面写 No tour type set in Products. Pick one.（不写 From Products）", await evaluate("const g = [...$dialog().querySelectorAll('[data-group]')]; return g.every(x => x.querySelector('small[data-tour-default=\"unset\"]')?.textContent === 'No tour type set in Products. Pick one.') && !$dialog().querySelector('small[data-tour-default=\"products\"]');"), await evaluate("return [...$dialog().querySelectorAll('[data-tour-default]')].map(x => x.dataset.tourDefault + ':' + x.textContent).join(' | ');"));
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await sleep(150);
  check("一节都没选 tour type：提示、不发请求",(await evaluate("return $dialog().querySelector('[role=alert]')?.textContent;")) === "Pick a tour type for at least one section with ticked guests." && (await since(from, (e) => e.path === "/api/manifests/send-tour")).length === 0);
  await evaluate("$dialog().querySelector('[data-pick=\"CHD1001\"]').click();");
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await sleep(150);
  check("单选：取消唯一勾着的那位 ⇒ 一位都没勾：提示、不发请求", (await evaluate("return $dialog().querySelector('[role=alert]')?.textContent;")) === "Tick at least one order." && (await since(from, (e) => e.path === "/api/manifests/send-tour")).length === 0);
  await evaluate("$dialog().querySelector('input[aria-label=\"Select all in Guests in UPPER ANTELOPE\"]').click();");
  check("表头 Select all 勾回没发过的、碰不到发过的", await evaluate("return $dialog().querySelector('[data-pick=\"CHD1001\"]').checked && !$dialog().querySelector('[data-pick=\"CHD1002\"]').checked;"));
  await evaluate("await $pick($dialog().querySelector('[data-group=\"UPPER ANTELOPE\"] :is(select,[data-select-menu])'), 'upper_antelope');");
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await waitFor("$dialog()?.textContent.includes('order sent')");
  let st = (await since(from, (e) => e.path === "/api/manifests/send-tour"))[0]?.body;
  check("只发勾了、选了 tour type 的：groups = [{upper_antelope, CHD1001}]，不带 send_anyway", JSON.stringify(st?.groups) === JSON.stringify([{ tour_type: "upper_antelope", row_keys: [`CHD1001|ANT01|${today}`] }]) && st?.date === today && !st?.send_anyway, JSON.stringify(st));
  check("结果：发出 1 位；没勾的已发过那位不算「没选 tour type」；逐单写 Email / SMS", await evaluate("const t = $dialog().textContent; return t.includes('1 order sent (email + SMS).') && !t.includes('no tour type') && !!$dialog().querySelector('[data-outcome=\"CHD1001\"]');"), await evaluate("return $dialog().textContent;"));
  await waitFor("$bar().textContent.includes('0 orders selected')");
  check("发完：页面重拉、勾选清掉", (await since(from, isList)).length >= 1);
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");

  // Send anyway 在第一步勾：带 send_anyway + 页面上显示的发送时间当 preview_at
  await evaluate("$box('CHD1002').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  await evaluate("await $pick($dialog().querySelector('select, [data-select-menu]'), 'grand_canyon_west');");
  await evaluate("$dialog().querySelector('[data-again=\"CHD1002\"]').click();");
  check("勾 Send anyway：行里的勾选框跟着勾上、小字写要再发几位", await evaluate("return $dialog().querySelector('[data-pick=\"CHD1002\"]').checked && $dialog().textContent.includes('1 already sent, 1 to send again');"));
  await ctl({ tourSmsFail: ["CHD1002"] });
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await waitFor("$dialog()?.textContent.includes('order sent')");
  st = (await since(from, (e) => e.path === "/api/manifests/send-tour"))[0]?.body;
  check("Send anyway（第一步）：只发勾的那单、send_anyway = [CHD1002]、preview_at = 页面显示的发送时间", JSON.stringify(st?.groups) === JSON.stringify([{ tour_type: "grand_canyon_west", row_keys: [`CHD1002|ANT01|${today}`] }]) && JSON.stringify(st?.send_anyway) === '["CHD1002"]' && st?.preview_at === "2026-10-06T23:12:00+00:00", JSON.stringify(st));
  check("Send anyway（第一步）：发出 1 位、没有跳过", await evaluate("const t = $dialog().textContent; return t.includes('1 order sent') && !t.includes('skipped.');"), await evaluate("return $dialog().textContent;"));
  check("置顶 109：邮件发出、短信号码错的单只算一次——汇总 Sent 1 / Failed 0 / No contact 0 / Skipped 0 / Total 1；Email 绿字 Sent、SMS 红字 Failed: Invalid phone", await evaluate("const n = [...$dialog().querySelectorAll('[data-stat]')].map((e) => e.textContent).join('|'); const tr = $dialog().querySelector('[data-outcome=CHD1002]'); const c = (i) => tr.children[i]; const k = tr.children.length; return n === '1|0|0|0|1' && c(k - 2).textContent === 'Sent' && getComputedStyle(c(k - 2)).color === 'rgb(59, 109, 17)' && c(k - 1).textContent.startsWith('Failed: Invalid phone') && getComputedStyle(c(k - 1)).color === 'rgb(163, 45, 45)';"), await evaluate("return [...$dialog().querySelectorAll('[data-stat]')].map((e) => e.textContent).join('|') + ' / ' + $dialog().querySelector('[data-outcome=CHD1002]')?.textContent;"));
  await ctl({ tourSmsFail: [] });
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");

  // G297 第二版：酒店空着的单后端留下（skipped no_pickup_location）⇒ 结果里这一行标红、红字标签（同 Tour send 页）
  await ctl({ noHotel: ["CHD1002"] });
  await evaluate("$box('CHD1002').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  await evaluate("await $pick($dialog().querySelector('select, [data-select-menu]'), 'grand_canyon_west');");
  await evaluate("$dialog().querySelector('[data-again=\"CHD1002\"]').click();");
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await waitFor("!!$dialog()?.querySelector('tr[data-no-hotel]')", 8000);
  check("G297 Manifests 弹窗：酒店空着被留下的 CHD1002 整行标红、标签红字「Pickup location is empty in Rezdy」、没有 Send anyway", await evaluate("const tr = $dialog().querySelector('tr[data-no-hotel]'); const b = tr.querySelector('span'); return tr.dataset.skipped === 'CHD1002' && getComputedStyle(tr).backgroundColor === 'rgb(253, 236, 236)' && b.textContent === 'Pickup location is empty in Rezdy' && getComputedStyle(b).color === 'rgb(163, 45, 45)' && !tr.querySelector('[data-anyway]');"), await evaluate("const tr = $dialog().querySelector('tr[data-no-hotel]'); const b = tr.querySelector('span'); return JSON.stringify({ sk: tr.dataset.skipped, bg: getComputedStyle(tr).backgroundColor, b: b && b.textContent, c: b && getComputedStyle(b).color, cls: b && b.className });"));
  await ctl({ noHotel: [] });
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");

  // 置顶 109：新后端（每行带 outcome / *_outcome）——CHD1002 没邮箱、短信号码错 ⇒ Failed（有东西可修），Email 灰字 No email。
  await evaluate("$box('CHD1002').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  await evaluate("await $pick($dialog().querySelector('select, [data-select-menu]'), 'grand_canyon_west');");
  await evaluate("$dialog().querySelector('[data-again=\"CHD1002\"]').click();");
  await ctl({ tourSmsFail: ["CHD1002"], tourNoEmail: ["CHD1002"], newOutcome: true });
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await waitFor("$dialog()?.textContent.includes('order') && $dialog().querySelector('[data-stat]')");
  check("新后端：CHD1002 没邮箱 + 短信失败 ⇒ Sent 0 / Failed 1 / No contact 0 / Skipped 0 / Total 1；Email 灰字 No email、SMS 红字 Failed；句子写 1 failed", await evaluate("const n = [...$dialog().querySelectorAll('[data-stat]')].map((e) => e.textContent).join('|'); const tr = $dialog().querySelector('[data-outcome=CHD1002]'); const k = tr.children.length; const e = tr.children[k - 2], s = tr.children[k - 1]; return n === '0|1|0|0|1' && tr.dataset.guestOutcome === 'failed' && e.textContent === 'No email' && getComputedStyle(e).color === 'rgb(107, 107, 107)' && s.textContent.startsWith('Failed') && $dialog().textContent.includes('1 failed, see below.');"), await evaluate("return [...$dialog().querySelectorAll('[data-stat]')].map((e) => e.textContent).join('|') + ' / ' + $dialog().querySelector('[data-outcome=CHD1002]')?.outerHTML;"));
  await ctl({ tourSmsFail: [], tourNoEmail: [], newOutcome: false });
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");

  // 看名单之后又有人发过：服务端照样跳过；结果里的跳过名单（淡黄行、原因、Send anyway）再勾一次才发
  await waitFor("$bar().textContent.includes('0 orders selected')");
  await evaluate("$box('CHD1002').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  await ctl({ sentTourLater: "CHD1002" });
  await evaluate("await $pick($dialog().querySelector('select, [data-select-menu]'), 'grand_canyon_west');");
  await evaluate("$dialog().querySelector('[data-again=\"CHD1002\"]').click();");
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await waitFor("$dialog()?.querySelector('[data-anyway]')");
  check("别人刚发过：服务端跳过；跳过名单是淡黄行、写原因、每行 Send anyway、表头 Send anyway (all)", await evaluate("const t = $dialog().textContent; const tr = $dialog().querySelector('tr[data-skipped=\"CHD1002\"]'); return t.includes('0 orders sent') && t.includes('1 skipped') && tr.className.includes('bg-[#fff8e1]') && tr.textContent.includes('Already sent Oct 6, 4:12 PM') && t.includes('Send anyway (all)') && !$btn('Send anyway to 1 order');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$dialog().querySelector('[data-anyway=\"CHD1002\"]').click();");
  from = (await mockLog()).length;
  await evaluate("$btn('Send anyway to 1 order', $dialog()).click();");
  await sleep(600);
  st = (await since(from, (e) => e.path === "/api/manifests/send-tour"))[0]?.body;
  check("结果里的 Send anyway：同一个 tour type、只发勾的那单、带这次发送的 checked_at", JSON.stringify(st?.groups) === JSON.stringify([{ tour_type: "grand_canyon_west", row_keys: [`CHD1002|ANT01|${today}`] }]) && JSON.stringify(st?.send_anyway) === '["CHD1002"]' && st?.preview_at === "2026-10-07T18:29:00+00:00", JSON.stringify(st));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");

  // 往返 shuttle 的回程那一行（G36）：团确认不发，不勾、不能勾、写原因、没有 Send anyway
  await ctl({ returnLeg: true });
  await evaluate("$btn('›').click();");
  await sleep(800);
  await evaluate("$btn('‹').click();");
  await waitFor("$box('CHD1002')");
  await evaluate("if (!document.querySelector('thead th input').checked) document.querySelector('thead th input').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  check("回程那一行：灰底、不勾、勾选框灰着、写 Return trip: no tour confirmation、没有 Send anyway", await evaluate("const tr = $dialog().querySelector('tr[data-leg=\"return\"]'); const p = tr?.querySelector('[data-pick]'); return !!tr && tr.className.includes('bg-[#fafafa]') && !p.checked && p.disabled && tr.textContent.includes('Return trip: no tour confirmation') && !tr.querySelector('[data-again]') && !tr.textContent.includes('Sent by');"), await evaluate("return $dialog().querySelector('tr[data-leg]')?.outerHTML ?? 'no leg row';"));
  await evaluate("$btn('Cancel', $dialog()).click();");
  await waitFor("!$dialog()");
  await ctl({ returnLeg: false });
  await evaluate("$btn('Clear', $bar()).click();");
  await waitFor("$bar().textContent.includes('0 orders selected')");

  // 后端 400（整批拒）/ 502（不知道发没发）
  await ctl({ sendFail: "400" });
  await evaluate("$box('CHD1001').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  await evaluate("await $pick($dialog().querySelector('select, [data-select-menu]'), 'upper_antelope');");
  // CHD1001 上面已经发过：勾它的 Send anyway（这里只要发出一次请求看报错）。
  await evaluate("$dialog().querySelector('[data-again=\"CHD1001\"]')?.click();");
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await waitFor("$dialog()?.querySelector('[role=alert]')");
  check("400（改回旧页面 #2）：第 1 批被拒 = 确定没发，弹窗回到发送前，原因红字写在里面，发送键可再点，没有「Sending stopped」", await evaluate("const d = $dialog(); const t = d.querySelector('[role=alert]').textContent; const send = $btn('✉️ Send', d.lastElementChild); return t.includes('These guests are no longer on this day') && !!send && !send.disabled && !$btn('Done', d) && !d.textContent.includes('Sending stopped') && !d.textContent.includes('may or may not have been sent');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Cancel', $dialog().lastElementChild).click();");
  await waitFor("!$dialog()");
  await ctl({ sendFail: "502" });
  await evaluate("if (!$box('CHD1001').checked) $box('CHD1001').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  await evaluate("await $pick($dialog().querySelector('select, [data-select-menu]'), 'upper_antelope');");
  // CHD1001 上面已经发过：勾它的 Send anyway（这里只要发出一次请求看报错）。
  await evaluate("$dialog().querySelector('[data-again=\"CHD1001\"]')?.click();");
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await waitFor("$dialog()?.querySelector('[role=alert]')");
  check("502：叫 staff 别再发、先看 Send Log，这一单可能已发", await evaluate("const t = $dialog().querySelector('[role=alert]').textContent; return t.includes('Do not click Send again') && t.includes('Send Log') && t.includes('CHD1001) may or may not have been sent');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");
  await ctl({ sendFail: "" });

  // 自定义消息：一单一条、先 Review 再 Yes, send now
  await evaluate("if (!document.querySelector('thead th input').checked) document.querySelector('thead th input').click();");
  await evaluate("$btn('Send message', $bar()).click();");
  await waitFor("$dialog()");
  check("问候只留后端那一个（ae 2026-11-18）：默认正文不再以 Hi {first_name}, 开头", (await evaluate("return $dialog().querySelector('textarea').value;")) === "This is National Park Express about your tour on {tour_date}. ", await evaluate("return $dialog().querySelector('textarea').value;"));
  check("自定义消息：写几位（一单一条）、占位符说明、记进 Broadcasting Log", await evaluate("const t = $dialog().textContent; return t.includes('2 orders (one message per order)') && t.includes('{first_name}') && t.includes('Broadcasting Log');"));
  await evaluate("[...$dialog().querySelectorAll('input[type=checkbox]')].forEach(c => c.click());");
  from = (await mockLog()).length;
  await evaluate("$btn('Review', $dialog()).click();");
  await sleep(100);
  check("两个渠道都不勾：提示、不往下走", (await evaluate("return $dialog().querySelector('[role=alert]')?.textContent;")) === "Choose SMS, Email or both.");
  await evaluate("[...$dialog().querySelectorAll('label')].find(l => l.textContent.trim() === 'SMS').querySelector('input').click();");
  await evaluate("$setValue($dialog().querySelector('textarea'), '  Bus is 10 min late, {first_name}.  ');");
  await evaluate("$btn('Review', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('Send this to 2 orders?')");
  check("Review：写渠道和消息原文，还没发", await evaluate("const t = $dialog().textContent; return t.includes('Channel: SMS') && t.includes('Bus is 10 min late, {first_name}.');") && (await since(from, (e) => e.path === "/api/manifests/broadcast")).length === 0);
  // G62：Review 先问后端谁已经收过这条一模一样的消息
  const bck = (await since(from, (e) => e.path === "/api/manifests/broadcast/check"))[0]?.body;
  check("G62 Review 先 POST broadcast/check：date、两个 row_key、去掉首尾空格的原文", bck?.date === today && bck?.row_keys.length === 2 && bck?.message === "Bus is 10 min late, {first_name}." && bck?.send_sms === true && bck?.send_email === false && Object.keys(bck).sort().join(",") === "date,message,row_keys,send_email,send_sms", JSON.stringify(bck));
  check("G62 没人收过：没有黄条、没有已收过的名单", await evaluate("return !$dialog().querySelector('[data-broadcast-already]') && !$dialog().querySelector('tr[data-already]') && !$btn('Yes, send now', $dialog()).disabled;"));
  await evaluate("$btn('Yes, send now', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('Saved in Broadcasting Log')");
  const bc = (await since(from, (e) => e.path === "/api/manifests/broadcast"))[0]?.body;
  check("发送：只传 row_key（不传联系方式）、消息去掉首尾空格、只勾了 SMS；没勾 Send anyway ⇒ 不带 send_anyway / preview_at", bc?.date === today && bc?.row_keys.length === 2 && bc?.message === "Bus is 10 min late, {first_name}." && bc?.send_sms === true && bc?.send_email === false && !("recipients" in bc) && !("send_anyway" in bc) && !("preview_at" in bc), JSON.stringify(bc));
  check("结果：几位、每条线 SMS 成败数；没有跳过那一行", await evaluate("const t = $dialog().textContent; return t.includes('2 orders · SMS. Saved in Broadcasting Log.') && t.includes('Bus Tour: SMS 2 sent, 0 failed') && !$dialog().querySelector('[data-broadcast-skipped]');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");

  // 置顶 109 W3（后端 ceba9aaa）：每条线带逐单 results ⇒ 同团确认弹窗的结果格（Sent 绿 / Failed 红 / No contact 灰）+ 名单表（Email、SMS）。
  // CHD1001 短信号码错、没邮箱 ⇒ Failed；CHD1002 没号码、邮件发出 ⇒ Sent（SMS 格灰字 No number）。
  {
    await ctl({ w3: { CHD1001: "failed", CHD1002: "no_number" } });
    await waitFor("$box('CHD1001')");
    await evaluate("if (!document.querySelector('thead th input').checked) document.querySelector('thead th input').click();");
    await evaluate("$btn('Send message', $bar()).click();");
    await waitFor("$dialog()?.querySelector('textarea')");
    await evaluate("$setValue($dialog().querySelector('textarea'), 'ZZ Test W3 broadcast');");
    await evaluate("$btn('Review', $dialog()).click();");
    await waitFor("$dialog()?.textContent.includes('Send this to 2 orders?')");
    await evaluate("$btn('Yes, send now', $dialog()).click();");
    await waitFor("$dialog()?.querySelector('[data-broadcast-outcomes]')");
    const stats = await evaluate("return [...$dialog().querySelector('[data-broadcast-outcomes]').children].map(x => x.textContent.replace(/\\s+/g, ' ').trim());");
    check("109 W3 Manifests 群发结果格：Sent 1 / Failed 1 / No contact 0 / Skipped 0 / Total 2", JSON.stringify(stats) === JSON.stringify(["1 Sent", "1 Failed", "0 No contact", "0 Skipped", "2 Total"].map((s) => s.replace(" ", ""))), JSON.stringify(stats));
    check("109 W3 Manifests 群发：绿框「1 order sent. 1 failed, see below. Saved in Broadcasting Log.」，不再写 Bus Tour: SMS x sent", await evaluate("const t = $dialog().textContent; return t.includes('1 order sent. 1 failed, see below. Saved in Broadcasting Log.') && !t.includes('Bus Tour: SMS');"), await evaluate("return $dialog().textContent;"));
    check("109 W3 Manifests 群发名单表：CHD1001 SMS 红 Failed: Invalid phone、Email 灰 No email；CHD1002 SMS 灰 No number、Email 绿 Sent", await evaluate("const a = $dialog().querySelector('tr[data-outcome=\"CHD1001\"]'), b = $dialog().querySelector('tr[data-outcome=\"CHD1002\"]'); const cells = (tr) => [...tr.children].slice(2).map(td => td.textContent.trim() + '|' + (td.querySelector('[class]')?.className ?? td.className)); const ca = cells(a), cb = cells(b); return a.dataset.guestOutcome === 'failed' && b.dataset.guestOutcome === 'sent' && ca[0].startsWith('No email|') && ca[0].includes('#6B6B6B') && ca[1].startsWith('Failed: Invalid phone|') && ca[1].includes('#A32D2D') && cb[0].startsWith('Sent|') && cb[0].includes('#3B6D11') && cb[1].startsWith('No number|') && cb[1].includes('#6B6B6B');"), await evaluate("return [...$dialog().querySelectorAll('tr[data-outcome]')].map(t => t.outerHTML).join('\\n');"));
    await evaluate("$btn('Done', $dialog()).click();");
    await waitFor("!$dialog()");
    // 12-10 群发分开写：skipped[] 里只跳过一个渠道的单（CHD1002 只跳过 SMS、Email 照发）⇒ 不算整单跳过、Total 不重复算；名单写渠道
    await ctl({ w3: { CHD1001: "sent", CHD1002: "sent" }, bcHalf: { CHD1002: ["sms"] } });
    await waitFor("$box('CHD1001')");
    await evaluate("if (!document.querySelector('thead th input').checked) document.querySelector('thead th input').click();");
    await evaluate("$btn('Send message', $bar()).click();");
    await waitFor("$dialog()?.querySelector('textarea')");
    await evaluate("for (const n of ['SMS', 'Email']) { const i = [...$dialog().querySelectorAll('label')].find(l => l.textContent.trim() === n).querySelector('input'); if (!i.checked) i.click(); }");
    await sleep(100);
    await evaluate("$setValue($dialog().querySelector('[aria-label=\"SMS text\"]'), 'ZZ Test half skip');");
    await evaluate("$btn('Review', $dialog()).click();");
    await waitFor("$dialog()?.textContent.includes('Send this to 2 orders?')");
    await evaluate("$btn('Yes, send now', $dialog()).click();");
    await waitFor("$dialog()?.querySelector('[data-broadcast-outcomes]')");
    {
      const st = await evaluate("return [...$dialog().querySelector('[data-broadcast-outcomes]').children].map(x => x.textContent.replace(/\\s+/g, '').trim());");
      const sk = await evaluate("return $dialog().querySelector('[data-broadcast-skipped]')?.textContent.replace(/\\s+/g, ' ').trim();");
      check("半跳过（CHD1002 只跳过 SMS、Email 照发）：结果格 Skipped 0、Total 2（不重复算）；名单写 Skipped 1 (already got this message): CHD1002 (SMS).",
        st.includes("0Skipped") && st.includes("2Total") && sk === "Skipped 1 (already got this message): CHD1002 (SMS).", JSON.stringify({ st, sk }));
    }
    await evaluate("$btn('Done', $dialog()).click();");
    await waitFor("!$dialog()");
    await ctl({ w3: null, bcHalf: null });
  }


  // ── G62：同一团期已经收过一模一样的消息 ⇒ 默认跳过，勾 Send anyway 才再发（Tracking / Manifests 互认）──
  const openMessage = async (msg = "ZZ Test same message") => {
    await waitFor("$box('CHD1001')");
    await evaluate("if (!document.querySelector('thead th input').checked) document.querySelector('thead th input').click();");
    await evaluate("$btn('Send message', $bar()).click();");
    await waitFor("$dialog()?.querySelector('textarea')");
    await evaluate(`$setValue($dialog().querySelector('textarea'), ${JSON.stringify(msg)});`);
    await evaluate("const s = [...$dialog().querySelectorAll('label')].find(l => l.textContent.trim() === 'SMS').querySelector('input'); if (!s.checked) s.click();");
    await evaluate("const e = [...$dialog().querySelectorAll('label')].find(l => l.textContent.trim() === 'Email').querySelector('input'); if (e.checked) e.click();");
  };
  const anywayAll = "[...$dialog().querySelectorAll('thead label')].find(l => l.textContent.includes('Send anyway (all)'))?.querySelector('input')";
  check("G62 弹窗开头的说明写了收过的跳过、勾 Send anyway 再发", await (async () => { await openMessage(); return evaluate("return $dialog().textContent.includes('Orders that already got the exact same message for this tour date are skipped unless you tick Send anyway.');"); })());
  // 查重出错：回到编辑、写原因、不往下走
  await ctl({ bcCheckFail: 500 });
  await evaluate("$btn('Review', $dialog()).click();");
  await waitFor("$dialog().querySelector('[role=alert]')");
  check("G62 查重出错：留在编辑、写 Could not check who already got this message: …、不发", (await evaluate("return $dialog().querySelector('[role=alert]').textContent;")).startsWith("Could not check who already got this message: ") && (await evaluate("return !!$dialog().querySelector('textarea') && !!$btn('Review', $dialog());")), await evaluate("return $dialog().querySelector('[role=alert]')?.textContent;"));
  await ctl({ bcCheckFail: 0, bcAlready: ["CHD1002"] });
  from = (await mockLog()).length;
  await evaluate("$btn('Review', $dialog()).click();");
  await waitFor("$dialog()?.querySelector('[data-broadcast-already]')");
  check("G62 有人收过：标题按要发的人算 Send this to 1 order?；黄条写 1 of 2 orders already got …", await evaluate("const t = $dialog().textContent; return t.includes('Send this to 1 order?') && $dialog().querySelector('[data-broadcast-already]').textContent.includes('1 of 2 orders already got the same text for this tour date. What they already got is skipped unless you tick Send anyway. Anything they have not got still goes out.') && $dialog().querySelector('[data-already-got]')?.textContent.includes('Already got: SMS');"), await evaluate("return $dialog().textContent;"));
  check("G62 已收过的名单：淡黄行、单号、姓名、「Sent by veronica on Oct 6, 2026, 4:12 PM」、Send anyway 默认不勾；表头 Send anyway (all)", await evaluate(`const tr = $dialog().querySelector('tr[data-already="CHD1002"]'); const a = tr.querySelector('input[data-anyway="CHD1002"]'); return $dialog().querySelectorAll('tr[data-already]').length === 1 && tr.className.includes('bg-[#fff8e1]') && tr.textContent.includes('ZZ Test Two') && tr.textContent.includes('Sent by veronica on Oct 6, 2026, 4:12 PM') && !a.checked && !!${anywayAll} && !${anywayAll}.checked && !$btn('Yes, send now', $dialog()).disabled;`), await evaluate("return $dialog().textContent;"));
  await evaluate("$dialog().querySelector('input[data-anyway=\"CHD1002\"]').click();");
  check("G62 勾 Send anyway：标题变 Send this to 2 orders?、Send anyway (all) 跟着勾上", await evaluate(`return $dialog().textContent.includes('Send this to 2 orders?') && ${anywayAll}.checked;`));
  await evaluate(`${anywayAll}.click();`);
  check("G62 Send anyway (all) 取消：回到 1 guest", await evaluate("return $dialog().textContent.includes('Send this to 1 order?') && !$dialog().querySelector('input[data-anyway=\"CHD1002\"]').checked;"));
  await evaluate(`${anywayAll}.click();`);
  await evaluate("$btn('Yes, send now', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('Saved in Broadcasting Log')");
  let bcs = (await since(from, (e) => e.path === "/api/manifests/broadcast"))[0]?.body;
  check("G62 Send anyway 的请求：send_anyway [CHD1002]、preview_at = check 回的 checked_at", JSON.stringify(bcs?.send_anyway) === '["CHD1002"]' && bcs?.preview_at === "2026-10-07T18:40:00+00:00" && bcs?.row_keys.length === 2, JSON.stringify(bcs));
  check("G62 Send anyway 发完：2 位、没有跳过那一行", await evaluate("return $dialog().textContent.includes('2 orders · SMS.') && !$dialog().querySelector('[data-broadcast-skipped]');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");
  // 不勾 Send anyway：服务端跳过 CHD1002，结果写跳过了谁
  await openMessage();
  from = (await mockLog()).length;
  await evaluate("$btn('Review', $dialog()).click();");
  await waitFor("$dialog()?.querySelector('[data-broadcast-already]')");
  await evaluate("$btn('Yes, send now', $dialog()).click();");
  await waitFor("$dialog()?.querySelector('[data-broadcast-skipped]')");
  bcs = (await since(from, (e) => e.path === "/api/manifests/broadcast"))[0]?.body;
  check("G62 不勾 Send anyway：请求不带 send_anyway / preview_at；结果 1 位、写 Skipped 1 (already got this message): CHD1002.", !("send_anyway" in (bcs ?? {})) && !("preview_at" in (bcs ?? {})) && (await evaluate("const t = $dialog().textContent; return t.includes('1 order · SMS. Saved in Broadcasting Log.') && $dialog().querySelector('p[data-broadcast-skipped]').textContent === 'Skipped 1 (already got this message): CHD1002.';")), `${JSON.stringify(bcs)} / ${await evaluate("return $dialog().textContent;")}`);
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");
  // 全都收过：标题 0 位、黄条叫勾 Send anyway、Yes, send now 灰掉；Back 回编辑
  await ctl({ bcAlready: ["CHD1001", "CHD1002"] });
  await openMessage();
  await evaluate("$btn('Review', $dialog()).click();");
  await waitFor("$dialog()?.querySelector('[data-broadcast-already]')");
  check("G62 全都收过：Send this to 0 orders?、写 Everyone already got this message. Tick Send anyway …、Yes, send now 灰掉", await evaluate("const t = $dialog().textContent; return t.includes('Send this to 0 orders?') && $dialog().querySelector('[data-broadcast-already]').textContent.includes('Everyone already got this message. Tick Send anyway to send it again.') && $dialog().querySelectorAll('tr[data-already]').length === 2 && $btn('Yes, send now', $dialog()).disabled;"), await evaluate("return $dialog().textContent;"));
  await evaluate("$dialog().querySelector('input[data-anyway=\"CHD1001\"]').click();");
  check("G62 全都收过、勾一位 Send anyway：Send this to 1 order?、Yes 能点", await evaluate("return $dialog().textContent.includes('Send this to 1 order?') && $dialog().querySelector('[data-broadcast-already]').textContent.includes('2 of 2 orders already got the same text for this tour date.') && !$btn('Yes, send now', $dialog()).disabled;"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Back', $dialog()).click();");
  await waitFor("$dialog()?.querySelector('textarea')");
  check("G62 Back：回到编辑、消息还在", (await evaluate("return $dialog().querySelector('textarea').value;")) === "ZZ Test same message");
  // 查重之后别人抢先发了：服务端全跳过 ⇒ Nothing was sent
  await ctl({ bcAlready: [], bcRace: ["CHD1001", "CHD1002"] });
  await evaluate("$btn('Review', $dialog()).click();");
  await waitFor("$btn('Yes, send now', $dialog()) && !$btn('Yes, send now', $dialog()).disabled");
  await evaluate("$btn('Yes, send now', $dialog()).click();");
  await waitFor("$dialog()?.querySelector('[data-broadcast-skipped]')");
  check("G62 服务端全跳过（results 空）：写 Nothing was sent: everyone already got this message.、列出跳过的两单、没有 Saved in Broadcasting Log", await evaluate("const t = $dialog().textContent; return t.includes('Nothing was sent: everyone already got this message.') && !t.includes('Saved in Broadcasting Log') && $dialog().querySelector('p[data-broadcast-skipped]').textContent === 'Skipped 2 (already got this message): CHD1001, CHD1002.';"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");
  // 409：同一团期别人正在群发，什么都没发（不是「可能已发」）
  await ctl({ bcRace: [], bcBusy: true });
  await openMessage();
  await evaluate("$btn('Review', $dialog()).click();");
  await waitFor("$btn('Yes, send now', $dialog()) && !$btn('Yes, send now', $dialog()).disabled");
  await evaluate("$btn('Yes, send now', $dialog()).click();");
  await waitFor("$dialog()?.querySelector('[role=alert]')");
  check("G62 409：写 Nothing was sent: Someone is already sending a message for this day…、不说可能已发", await evaluate("const t = $dialog().querySelector('[role=alert]').textContent; return t.includes('Nothing was sent: Someone is already sending a message for this day. Wait a minute and try again.') && !t.includes('Do not send again');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");
  await ctl({ bcBusy: false, bcAlready: [], bcRace: [] });
  check("G62 How to use 写了同一条消息收过的跳过、Send anyway", await evaluate("const t = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')).textContent; return t.replace(/\\s+/g, ' ').includes('Orders that already got the same text by SMS or email for this tour date (from here or from Tracking) are not sent it again unless you tick Send anyway.');"
));
  await evaluate("if ($bar() && !$bar().textContent.includes('0 orders selected')) $btn('Clear', $bar()).click();");

  // ── 短信两段（规则照后端 sms.py / broadcast_send.sms_overflow，ae 2026-11-18）：每单实际收到的短信 = "Hi 名字, " + 展开后的正文，
  //    取最紧的那条；纯 GSM 最多 306、有 > U+00FF 的字（Δ、Ł…）最多 134；弯引号 / 长破折号 / 省略号后端自动换、不算坏字；€ { } ~ 等算坏字。
  //    超了 / 有坏字 ⇒ SMS 灰掉取消、改勾 Email，框下标红 + 原因，Review 不再问（Annie 2026-11-17「同意全部推荐，动手」）──
  {
    const FILL = "a".repeat(292);
    const MSG = `Hi {first_name}, ${FILL}`; // 名字 ZZ："Hi ZZ, " 7 + "Hi ZZ, " 7 + 292 = 正好 306
    const [yy, mm, dd] = today.split("-");
    const dateText = `${new Date(Number(yy), Number(mm) - 1, 1).toLocaleString("en-US", { month: "long" })} ${dd}, ${yy}`;
    const count = () => evaluate("const p = $dialog().querySelector('[data-sms-count]'); return p ? { text: p.textContent.trim(), red: p.className.includes('text-red-700') } : null;");
    const problem = () => evaluate("const b = $dialog()?.querySelector('[data-sms-problem]'); return b ? { text: b.textContent, marks: [...b.querySelectorAll('[data-sms-bad-char]')].map(m => m.textContent), why: [...b.querySelectorAll('[data-sms-why-line]')].map(l => l.textContent.trim()), replace: !!b.querySelector('[data-sms-replace]') } : null;");
    const oldAsk = () => evaluate("return !!$dialog()?.querySelector('[data-too-long]') || !!$btn('No, edit the message', $dialog()) || !!$btn('Yes, use Email only', $dialog());");
    const boxes = () => evaluate("const lb = (n) => [...$dialog().querySelectorAll('label')].find(l => l.textContent.trim() === n).querySelector('input'); return ['SMS', 'Email'].map(n => (lb(n).checked ? 'on' : 'off') + (lb(n).disabled ? ',disabled' : ''));");
    // 12-10 群发分开写：SMS / Email 各一个框；超了 / 有坏字不再自动取消 SMS、改勾 Email——SMS 框标红、Review 灰掉，staff 自己改短或取消 SMS。
    const BLOCKED = JSON.stringify(["on", "off"]);
    const reviewOff = () => evaluate("return $btn('Review', $dialog()).disabled;");
    const setMsg = async (v) => { await evaluate(`$setValue($dialog().querySelector('[aria-label="SMS text"]'), ${JSON.stringify(v)});`); await sleep(100); };
    const setEmailText = async (v) => { await evaluate(`$setValue($dialog().querySelector('[aria-label="Email text"]'), ${JSON.stringify(v)});`); await sleep(100); };
    const tick = async (n, on) => { await evaluate(`const i = [...$dialog().querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(n)}).querySelector('input'); if (i.checked !== ${on}) i.click();`); await sleep(100); };
    const emailOnlyGo = async () => { await tick("SMS", false); await tick("Email", true); };
    const bcReqs = async (from) => (await since(from, (e) => e.path === "/api/manifests/broadcast" || e.path === "/api/manifests/broadcast/check")).length;
    const closeDialog = async () => {
      await evaluate("($btn('Cancel', $dialog()) || $btn('Done', $dialog())).click();");
      await waitFor("!$dialog()");
    };
    const reopen = async (msg = MSG) => {
      await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
      await openMessage(msg);
      await sleep(100);
    };
    const COUNTED = "counting the \"Hi (name),\" greeting, the longest guest name and the date";

    // 名字都是 ZZ：后端按实际名字算（不再按 Guest 兜底），加开头 "Hi ZZ, " 正好 306，不拦
    await ctl({ msgNames: null, msgEmails: null });
    await reopen();
    let c = await count();
    check("306 字：字数含后端加的 \"Hi ZZ, \"、按展开后算：306 / 306 chars，不红；不再写 X of 2 SMS；SMS 勾着（openMessage 只勾 SMS）、能改",
      c && c.text === "306 / 306 chars" && !c.red && !(await evaluate("return $dialog().textContent.includes('of 2 SMS');")) && JSON.stringify(await boxes()) === JSON.stringify(["on", "off"]) && !(await problem()) && !(await reviewOff()), JSON.stringify(c));
    let from = (await mockLog()).length;
    await evaluate("$btn('Review', $dialog()).click();");
    await waitFor("$dialog()?.textContent.includes('Send this to 2 orders?')");
    check("306 字：直接到确认页（先 broadcast/check）、Channel: SMS",
      (await evaluate("return $dialog().textContent.includes('Channel: SMS');")) &&
      (await since(from, (e) => e.path === "/api/manifests/broadcast/check")).length === 1);
    await evaluate("$btn('Back', $dialog()).click();");
    await waitFor("$dialog()?.querySelector('textarea')");
    await setMsg("{tour_date}");
    c = await count();
    check(`{tour_date} 按日期展开计数（"Hi ZZ, " + ${dateText}）`, c && c.text === `${7 + dateText.length} / 306 chars`, `${JSON.stringify(c)} / ${dateText}`);
    await setMsg("x".repeat(300));
    c = await count();
    let pb = await problem();
    check("SMS 超两段 Main manifest 307：计数红 307 / 306 chars；SMS 照勾（不自动取消、不改勾 Email）、Review 灰",
      c && c.text === "307 / 306 chars" && c.red && JSON.stringify(await boxes()) === BLOCKED && (await reviewOff()), JSON.stringify({ c, b: await boxes() }));
    check("Main manifest 307：原因 Too long for SMS: 307 / 306 characters (1 over, counting the \"Hi (name),\" greeting, the longest guest name and the date)… Shorten the SMS text, or choose Email only.",
      pb && pb.text.includes(`Too long for SMS: 307 / 306 characters (1 over, ${COUNTED}). An SMS can be at most 306 characters (2 text messages); longer ones are cut off or not delivered. Shorten the SMS text, or choose Email only.`) && pb.marks.length === 0, JSON.stringify(pb));
    check("307：SMS 框红框", await evaluate("return $dialog().querySelector('[aria-label=\"SMS text\"]').className.includes('outline-red-600');"));
    await setMsg("Hola {first_name}, café señor über Ç");
    c = await count();
    check("é ñ ü Ç 不算坏字、不红、原因块收起", c && /^\d+ \/ 306 chars$/.test(c.text) && !c.red && !(await problem()), JSON.stringify(c));
    check("回到限内：SMS 照勾、Review 能按", JSON.stringify(await boxes()) === JSON.stringify(["on", "off"]) && !(await reviewOff()), JSON.stringify(await boxes()));
    await setMsg("Hi {first_name}, the bus is “late” — sorry…");
    c = await count();
    check("弯引号 / 长破折号 / 省略号：后端自动换，不算坏字、不红、Review 能按", c && !c.red && !(await problem()) && (await boxes())[0] === "on" && !(await reviewOff()), JSON.stringify({ c, b: await boxes() }));
    await setMsg("Δ ok");
    c = await count();
    check("staff 写的 Δ：不算坏字，上限变 134", c && !c.red && /^\d+ \/ 134 chars$/.test(c.text) && !(await problem()), JSON.stringify(c));
    const WHY = {
      "„": "„ is curly quotes. Use straight quotes \" instead.",
      "😀": "😀 is an emoji. SMS can't send emoji. Remove it.",
      "中": "中 (U+4E2D) is a character SMS can't send. Remove it.",
      "á": "á is a letter with an accent SMS can't send. Use a instead.",
      "ç": "ç is a letter with an accent SMS can't send. Use c instead.",
      "€": "€ is a character SMS can't send. Remove it.",
      "~": "~ is a character SMS can't send. Remove it.",
    };
    for (const ch of Object.keys(WHY)) {
      await setMsg(`Hi {first_name} ${ch} ok`);
      c = await count();
      pb = await problem();
      check(`坏字 ${ch}：计数红、照抄标红 ${ch}、原因一句、Review 灰`, c && c.red && pb && JSON.stringify(pb.marks) === JSON.stringify([ch]) && JSON.stringify(pb.why) === JSON.stringify([WHY[ch]]) && JSON.stringify(await boxes()) === BLOCKED && (await reviewOff()), JSON.stringify({ c, pb }));
    }
    await setMsg("Hi {first_name} and {x}");
    pb = await problem();
    check("一模一样的 {first_name} 不标红，{x} 的花括号标红", pb && JSON.stringify(pb.marks) === JSON.stringify(["{", "}"]), JSON.stringify(pb));
    await setMsg("");
    check("没打字不显示字数", !(await count()));
    await closeDialog();

    // 名单里有长名字：每条 "Hi Maximilianus, " + "Hi Maximilianus, " + 292 = 326，Review 灰；取消 SMS、勾 Email 后只发 Email
    await ctl({ msgNames: { CHD1001: "Maximilianus ZZ Test" }, msgEmails: { CHD1001: "zz1@example.test", CHD1002: "" } });
    await reopen();
    c = await count();
    pb = await problem();
    check("长名字（Maximilianus）：按最长那位算 326 / 306 chars、红、Review 灰",
      c && c.text === "326 / 306 chars" && c.red && JSON.stringify(await boxes()) === BLOCKED && (await reviewOff()), JSON.stringify(c));
    check("326：原因 Too long for SMS: 326 / 306 characters (20 over, counting…)、1 单邮箱空：1 selected order has no email and will not get it.",
      pb && pb.text.includes(`Too long for SMS: 326 / 306 characters (20 over, ${COUNTED}).`) && pb.text.includes("1 selected order has no email and will not get it."), JSON.stringify(pb));
    await emailOnlyGo();
    check("取消 SMS、勾 Email：SMS 框收起、Email 框出来（带默认原文）、原因块收起、Review 能按",
      await evaluate("return !$dialog().querySelector('[data-message-sms-box]') && $dialog().querySelector('[aria-label=\"Email text\"]').value.startsWith('This is National Park Express') && !$dialog().querySelector('[data-sms-problem]') && !$btn('Review', $dialog()).disabled;"));
    from = (await mockLog()).length;
    await evaluate("$btn('Review', $dialog()).click();");
    const reached = await waitFor("$dialog()?.textContent.includes('Send this to 2 orders?')", 5000);
    const ck = (await since(from, (e) => e.path === "/api/manifests/broadcast/check"))[0]?.body;
    check("Email only：Review 不问 Yes / No，POST broadcast/check（message 空、email_body、send_sms false）、确认页写 Channel: Email",
      reached && !(await oldAsk()) && ck?.message === "" && ck?.send_sms === false && ck?.send_email === true && String(ck?.email_body).startsWith("This is National Park Express") && (await evaluate("const t = $dialog().textContent; return t.includes('Channel: Email') && !t.includes('Channel: SMS');")), `${JSON.stringify(ck)} / ${await evaluate("return $dialog().textContent;")}`);
    let bce;
    if (reached) {
      await evaluate("$btn('Yes, send now', $dialog()).click();");
      await waitFor("$dialog()?.textContent.includes('Saved in Broadcasting Log')");
      bce = (await since(from, (e) => e.path === "/api/manifests/broadcast"))[0]?.body;
    }
    check("Email only 的请求体 send_sms false、send_email true、message 空、email_body = Email 框原文",
      bce?.send_sms === false && bce?.send_email === true && bce?.message === "" && String(bce?.email_body).startsWith("This is National Park Express") && bce?.row_keys.length === 2, JSON.stringify(bce));
    await closeDialog();

    // 两单都没邮箱：复数；删短以后计数照显示、Review 能按
    await ctl({ msgEmails: { CHD1001: "", CHD1002: "" } });
    await reopen();
    pb = await problem();
    check("两单都没邮箱：2 selected orders have no email and will not get it.", pb && pb.text.includes("2 selected orders have no email and will not get it."), JSON.stringify(pb));
    await setMsg("Hi {first_name}, see you soon");
    c = await count();
    check("删短：计数照显示、不红、原因块收起、SMS 照勾、Review 能按", c && /^\d+ \/ 306 chars$/.test(c.text) && !c.red && !(await problem()) && JSON.stringify(await boxes()) === JSON.stringify(["on", "off"]) && !(await reviewOff()), JSON.stringify({ c, b: await boxes() }));
    await closeDialog();

    // 客人名字带 Ł（> U+00FF）：这位的短信按 UCS-2 算，上限 134
    await ctl({ msgNames: { CHD1001: "Łukasz ZZ Test" }, msgEmails: null });
    await reopen("Hi {first_name}, see you soon");
    c = await count();
    check("名字带 Ł：上限变 134（\"Hi Łukasz, \" 11 + \"Hi Łukasz, see you soon\" 23 = 34）、不红", c && c.text === "34 / 134 chars" && !c.red && (await boxes())[0] === "on", JSON.stringify(c));
    await setMsg("x".repeat(124));
    c = await count();
    pb = await problem();
    check("名字带 Ł：135 / 134 变红、Review 灰，原因写 A guest name has Ł, so an SMS can be at most 134 characters (2 text messages)",
      c && c.text === "135 / 134 chars" && c.red && JSON.stringify(await boxes()) === BLOCKED && (await reviewOff()) && pb && pb.text.includes(`Too long for SMS: 135 / 134 characters (1 over, ${COUNTED}). A guest name has Ł, so an SMS can be at most 134 characters (2 text messages)`), JSON.stringify({ c, pb }));
    await closeDialog();

    // 客人名字里有 í（≤ U+00FF）：不是 staff 写的，不算坏字，也不变 UCS-2
    await ctl({ msgNames: { CHD1001: "Joaquín ZZ Test" }, msgEmails: { CHD1001: "zz1@example.test", CHD1002: "" } });
    await reopen("Hi {first_name}, see you soon");
    c = await count();
    check("名字里的 í 不算、不红、SMS 照勾（\"Hi Joaquín, \" 12 + 24 = 36 / 306）", c && c.text === "36 / 306 chars" && !c.red && JSON.stringify(await boxes()) === JSON.stringify(["on", "off"]), JSON.stringify(c));
    from = (await mockLog()).length;
    await evaluate("$btn('Review', $dialog()).click();");
    await waitFor("$dialog()?.textContent.includes('Send this to 2 orders?')");
    check("名字里有 í 照常到确认页（SMS）", (await evaluate("return $dialog().textContent.includes('Channel: SMS');")) && (await since(from, (e) => e.path === "/api/manifests/broadcast/check")).length === 1);
    await evaluate("$btn('Back', $dialog()).click();");
    await waitFor("$dialog()?.querySelector('textarea')");
    await closeDialog();

    // Email 框上限 20,000 字（12-10 群发分开写：Email 可以长；SMS 框照旧 306 / 134 就拦）：20,001 拦下、不发请求；20,000 照常到确认页
    await reopen("ZZ Test");
    await emailOnlyGo();
    await setEmailText("ZZ Test " + "x".repeat(20001 - 8));
    from = (await mockLog()).length;
    await evaluate("$btn('Review', $dialog()).click();");
    await waitFor("$dialog()?.textContent.includes('The email text is too long')", 5000);
    check("Email 上限：20,001 字 → The email text is too long (20,001 / 20,000 characters).、不发请求",
      (await evaluate("return $dialog().textContent.includes('The email text is too long (20,001 / 20,000 characters).');")) && (await bcReqs(from)) === 0);
    await setEmailText("ZZ Test " + "x".repeat(20000 - 8));
    from = (await mockLog()).length;
    await evaluate("$btn('Review', $dialog()).click();");
    const at20k = await waitFor("$dialog()?.textContent.includes('Send this to')", 5000);
    check("Email 上限：正好 20,000 字照常到确认页", at20k && !(await evaluate("return $dialog().textContent.includes('The email text is too long');")) && (await since(from, (e) => e.path === "/api/manifests/broadcast/check")).length === 1);
    await evaluate("$btn('Back', $dialog()).click();");
    await waitFor("$dialog()?.querySelector('textarea')");
    await closeDialog();
    // 两个框都空：各自一句
    await reopen("");
    from = (await mockLog()).length;
    await evaluate("$btn('Review', $dialog()).click();");
    await sleep(150);
    check("SMS 框空：Write the SMS text first.、不发请求", (await evaluate("return $dialog().querySelector('[role=alert]')?.textContent;")) === "Write the SMS text first." && (await bcReqs(from)) === 0, await evaluate("return $dialog().querySelector('[role=alert]')?.textContent;"));
    await emailOnlyGo();
    await setEmailText("   ");
    await evaluate("$btn('Review', $dialog()).click();");
    await sleep(150);
    check("Email 框空：Write the email text first.、不发请求", (await evaluate("return $dialog().querySelector('[role=alert]')?.textContent;")) === "Write the email text first." && (await bcReqs(from)) === 0, await evaluate("return $dialog().querySelector('[role=alert]')?.textContent;"));
    await closeDialog();

    // staff 写的有坏字：标红 + 原因、Review 灰；取消 SMS 才能发 Email（弯引号不标）
    const SP = "Hi {first_name} ~ bus is “late” 😀 €";
    await ctl({ msgNames: { CHD1001: "Joaquín ZZ Test" }, msgEmails: { CHD1001: "zz1@example.test", CHD1002: "" } });
    await reopen(SP);
    c = await count();
    pb = await problem();
    check("坏字：staff 写的 ~ 😀 € 计数红、Review 灰、只标这 3 个（“ ” 不标）", c && c.red && JSON.stringify(await boxes()) === BLOCKED && (await reviewOff()) && pb && JSON.stringify(pb.marks) === JSON.stringify(["~", "😀", "€"]), JSON.stringify({ c, pb }));
    check("坏字：SMS can't send 3 characters in this message (marked in red below). Fix them in the SMS text, or choose Email only.、三句原因、没有 Replace（换不了）、1 selected order has no email…、不写 Too long",
      pb && pb.text.includes("SMS can't send 3 characters in this message (marked in red below). Fix them in the SMS text, or choose Email only.") &&
      JSON.stringify(pb.why) === JSON.stringify(["~ is a character SMS can't send. Remove it.", "😀 is an emoji. SMS can't send emoji. Remove it.", "€ is a character SMS can't send. Remove it."]) &&
      !pb.replace && pb.text.includes("1 selected order has no email and will not get it.") && !pb.text.includes("Too long"), JSON.stringify(pb));
    await emailOnlyGo();
    await setEmailText(SP);
    from = (await mockLog()).length;
    await evaluate("$btn('Review', $dialog()).click();");
    const spReached = await waitFor("$dialog()?.textContent.includes('Send this to 2 orders?')", 5000);
    check("坏字 → 取消 SMS、只勾 Email：Review 不问、确认页 Channel: Email", spReached && !(await oldAsk()) && (await evaluate("const t = $dialog().textContent; return t.includes('Channel: Email') && !t.includes('Channel: SMS');")), await evaluate("return $dialog().textContent;"));
    let bsp;
    if (spReached) {
      await evaluate("$btn('Yes, send now', $dialog()).click();");
      await waitFor("$dialog()?.textContent.includes('Saved in Broadcasting Log')");
      bsp = (await since(from, (e) => e.path === "/api/manifests/broadcast"))[0]?.body;
    }
    check("坏字 → 只发 Email 的请求体 send_sms false、send_email true、message 空、email_body 原文", bsp?.send_sms === false && bsp?.send_email === true && bsp?.message === "" && bsp?.email_body === SP, JSON.stringify(bsp));
    await closeDialog();
    await reopen("Hi {first_name}, adiós 😀");
    await evaluate("$dialog().querySelector('[data-sms-replace]').click();");
    await sleep(150);
    pb = await problem();
    check("Replace with plain characters：ó 换成 o，😀 留着标红、Replace 键收起、Review 仍灰",
      (await evaluate("return $dialog().querySelector('[aria-label=\"SMS text\"]').value;")) === "Hi {first_name}, adios 😀" && pb && JSON.stringify(pb.marks) === JSON.stringify(["😀"]) && !pb.replace && JSON.stringify(await boxes()) === BLOCKED && (await reviewOff()), JSON.stringify(pb));
    await closeDialog();

    // 名单没有邮箱列：不说谁没邮箱
    await ctl({ msgEmails: null });
    await reopen("x".repeat(301));
    pb = await problem();
    check("名单没有邮箱列时不写 no email 那句", pb && pb.text.includes("Too long for SMS") && !pb.text.includes("no email"), JSON.stringify(pb));
    await closeDialog();
    await ctl({ msgNames: null, msgEmails: null });
    check("How to use：Send message 那条写 SMS / Email 各一个框、306 / 134、\"Hi (name),\"、弯引号自动换、超了标红 Review 灰", await evaluate("const t = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')).textContent.replace(/\\s+/g, ' '); return t.includes('Send message: Tick SMS, Email or both. Each one has its own text box.') && t.includes('SMS can be at most 306 characters (134 if the message or a guest name has a character such as Δ or Ł), counting the \"Hi (name),\" added at the start. Plain characters only (no emoji, accents such as á, or symbols such as € and { }); curly quotes and long dashes are changed to plain ones automatically. If the SMS text is longer or uses other characters, it is marked in red and Review is greyed out: shorten the SMS text, or untick SMS to send by Email only.') && !t.includes('300 characters');"));
    await evaluate("if ($bar() && !$bar().textContent.includes('0 orders selected')) $btn('Clear', $bar()).click();");
  }

  // 门票：缺 Cfm # 的行也能勾、整行标红；发送前先拦一道，Skip & send 跳过缺号的或去补填
  // （Annie 2026-10-17 改回手工点选，取代 2026-10-09「没填不让勾」；task/tickets-cfm-manual-select）。
  await ctl({ seedCfm: true, cfmMix: true });
  await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Anone`);
  await waitFor("$box('CHD2002')");
  check(
    "门票：没填 Cfm # 的行能勾、整行标红、没有 disabled 提示",
    await evaluate("return !$box('CHD2002').disabled && !$box('CHD2002').title && document.querySelector('tr[data-row^=\"CHD2002\"]').className.includes('bg-[#fdeceb]');"),
  );
  check(
    "表头上方黄字提示（纯文字，不是按钮式的 +Add #）",
    await evaluate("return document.body.textContent.includes('Orders without a Cfm #, or with one under 6 digits, are stopped when you send; you can still Send anyway. Click the Cfm # cell to fill one in anytime.');"),
  );
  await evaluate("document.querySelector('thead th input').click();");
  check("Select all 不再被 Cfm # 过滤：缺号的也勾上了", await evaluate("return $box('CHD2002').checked;"));
  await evaluate("$btn('Send reminder', $bar()).click();");
  await waitFor("document.querySelector('[role=alert]')");
  check(
    "点发送：先弹确认条列出缺号单号，不直接开发送弹窗",
    await evaluate("const t = document.querySelector('[role=alert]').textContent; return !$dialog() && t.includes('1 order') && t.includes('CHD2002') && t.includes('1 order selected has no Cfm # yet: CHD2002. Fill it in, skip it and send the rest, or Send anyway (the Cfm # is left blank).');"),
  );
  check("确认条里 Skip & send 0：没有能发的，按钮灰着", await evaluate("return $btn('Skip & send', document.querySelector('[role=alert]'))?.disabled;"));
  await evaluate("$btn('Go fill them in', document.querySelector('[role=alert]')).click();");
  check(
    "Go fill them in：确认条收起，勾选和红色都还留着（不是悄悄清掉）",
    await evaluate("return !document.querySelector('[role=alert]') && $box('CHD2002').checked && document.querySelector('tr[data-row^=\"CHD2002\"]').className.includes('bg-[#fdeceb]');"),
  );
  // 71 派工 12-02（Annie 后端提：Tickets 给没 Cfm # 的单 Send message 发不了）：Send message 不看 Cfm # / waiver
  // （后端 broadcast 不查），只勾没号的单 ⇒ 直接开弹窗、名单有它；Send reminder 的红条 + Send anyway 照旧（下面 G129 那段）。
  await evaluate("$btn('Send message', $bar()).click();");
  await waitFor("$dialog()");
  from = (await mockLog()).length;
  await evaluate("$btn('Review', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('Send this to')");
  const nocfmMsg = (await since(from, (e) => e.path === "/api/manifests/broadcast/check"))[0]?.body;
  check(
    "门票只勾没 Cfm # 的单点 Send message：不出红条、直接开弹窗，名单含这单（broadcast/check 带它的 row_key）",
    !(await evaluate("return [...document.querySelectorAll('[role=alert]')].some(a => a.textContent.includes('no Cfm # yet') || a.textContent.includes('cannot be sent'));")) &&
      (await evaluate("return $dialog().textContent.includes('Send this to 1 order');")) &&
      !!nocfmMsg?.row_keys?.some((k) => k.startsWith("CHD2002")),
    JSON.stringify(nocfmMsg),
  );
  await evaluate("$btn('Back', $dialog()).click();");
  await waitFor("$btn('Cancel', $dialog())");
  await evaluate("$btn('Cancel', $dialog()).click();");
  await waitFor("!$dialog()");
  await evaluate("$btn('Send reminder', $bar()).click();");
  await waitFor("document.querySelector('[role=alert]')");
  check(
    "同样只勾没号的单点 Send reminder：红条 + Skip & send 0 + Send anyway 1 照旧",
    await evaluate("const a = document.querySelector('[role=alert]'); return a.textContent.includes('CHD2002') && !!$btn('Skip & send 0', a) && $btn('Send anyway', a)?.textContent.trim() === 'Send anyway 1' && !$dialog();"),
  );
  await evaluate("$btn('Go fill them in', document.querySelector('[role=alert]')).click();");

  // 缺 Cfm # 的判据（Annie 2026-10-20「改回」#1，审计 Main Manifest #13）：和后端 has_cfm() 一致——Rezdy 自带的号或 staff 填的号任一个有就算有。
  await ctl({ rezdyTix: true });
  await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
  await waitFor("$box('CHD2005') && $box('CHD2004')");
  check(
    "Rezdy 自带号、staff 没填的 CHD2005 不标红；两个号都没有的 CHD2004 标红",
    await evaluate("const ok = $box('CHD2005').closest('tr'); const bad = $box('CHD2004').closest('tr'); return !ok.className.includes('bg-[#fdeceb]') && bad.className.includes('bg-[#fdeceb]');"),
    await evaluate("return [$box('CHD2005')?.closest('tr')?.className, $box('CHD2004')?.closest('tr')?.className].join(' || ');"),
  );
  await evaluate("$box('CHD2005').click();");
  await evaluate("$btn('Send reminder', $bar()).click();");
  await waitFor("$dialog()");
  check(
    "勾了 Rezdy 自带号的 CHD2005 点 Send reminder：不弹「缺 Cfm #」确认条，直接开发送弹窗",
    await evaluate("return !document.querySelector('[role=alert]') && !!$dialog() && $dialog().textContent.includes('CHD2005');"),
  );
  await evaluate("$btn('Cancel', $dialog().lastElementChild).click();");
  await waitFor("!$dialog()");

  // ── tg-order-fields Q4 A（Annie 2026-12-02「动手」）：TripGuru 行接客时间对不上 ⇒ 时间格照红色 Cfm #：红底白字，停 / 点看后端原句 ──
  {
    const TIP = "TripGuru's pickup time (6:50 AM) doesn't match ours (7:00 AM). Check it in TripGuru.";
    await ctl({ tgCheck: { CHD1001: { kind: "mismatch", tg_time: "6:50 AM", our_time: "7:00 AM", text: TIP } } });
    await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
    await waitFor("$box('CHD1001')?.closest('tr').querySelector('[data-tg-pickup-check]')");
    const cell = "$box('CHD1001').closest('tr').querySelector('[data-tg-pickup-check]')";
    check("TG 红时间：有 tg_pickup_check 的行 Pickup 时间格红底白字、写原来的时间，title 是后端原句", await evaluate(`const c = ${cell}; const st = getComputedStyle(c); return c.dataset.tgPickupCheck === 'mismatch' && c.textContent === '7:00 AM' && st.backgroundColor === 'rgb(217, 83, 79)' && st.color === 'rgb(255, 255, 255)' && c.title === ${JSON.stringify(TIP)};`), await evaluate(`return ${cell}?.outerHTML;`));
    await evaluate(`${cell}.click();`);
    check("TG 红时间：点一下（手机）在格子下面展开同一句，再点收起", (await waitFor(`$box('CHD1001').closest('tr').querySelector('[data-tg-pickup-check-tip]')?.textContent === ${JSON.stringify(TIP)}`)) && (await evaluate(`${cell}.click(); return 1;`)) && (await waitFor("!$box('CHD1001').closest('tr').querySelector('[data-tg-pickup-check-tip]')")));
    check("TG 红时间：没有 tg_pickup_check 的行（CHD1002）照旧没有红格", await evaluate("return !$box('CHD1002').closest('tr').querySelector('[data-tg-pickup-check]') && $box('CHD1002').closest('tr').textContent.includes('7:15 AM');"));
    check("TG 红时间：How to use 写 Departure time", await evaluate("return document.body.textContent.includes('A red Departure time on a TripGuru order means') && !document.body.textContent.includes('A red Pickup time on a TripGuru order');"));
    // TG 对齐 Rezdy（Annie 2026-12-03「TG的对齐Rezdy」）：Pickup time（guest_pickup_time，减 15）和 Departure time（pickup_time）两列都开着时，只红 Departure time
    // minus15 从上面（减 15 上线后）起一直开着；列设置先记下，查完放回去
    const savedCols = (await (await fetch(`${MOCK}/api/user-prefs/manifest_cols_bus`)).json()).value;
    await fetch(`${MOCK}/api/user-prefs/manifest_cols_bus`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: JSON.stringify({ shared: ["order_number", "guest_name", "pax", "guest_pickup_time", "pickup_time", "pickup_location"], pages: {} }) }) });
    await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
    await waitFor("$box('CHD1001')?.closest('tr').textContent.includes('6:45 AM')");
    const two = await evaluate("const tr = $box('CHD1001').closest('tr'); const reds = [...tr.querySelectorAll('[data-tg-pickup-check]')]; return { reds: reds.map((c) => c.textContent), guest: tr.textContent.includes('6:45 AM'), heads: $heads() };");
    check("TG 对齐 Rezdy：两列都开时只有 Departure time（7:00 AM，同原句 ours）红，Pickup time 6:45 AM 照常显示不红", two.reds.length === 1 && two.reds[0] === "7:00 AM" && two.guest, JSON.stringify(two));
    await fetch(`${MOCK}/api/user-prefs/manifest_cols_bus`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: savedCols }) });
    await ctl({ tgCheck: null });
  }

  // ── G446 三选一（Annie 2026-12-14「三选一动手」，preview RE22HFcSjV5T8art2FvuFP）：Rezdy 接客时间跟 Pickup Locations 对不上 ⇒ 整行淡红 + 红标 + Choose；选过 ⇒ 绿标 ──
  {
    await ctl({ timeCheck: {
      CHD1001: { status: "choose", rezdy: "11:40 PM", ours: "7:00 AM", choice: null, manual: null, effective: "" },
      CHD1002: { status: "chosen", rezdy: "11:40 PM", ours: "7:15 AM", choice: "ours", manual: null, effective: "7:15 AM" },
    } });
    await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
    await waitFor("$box('CHD1001')?.closest('tr').querySelector('[data-pickup-time-tag]')");
    const r1 = "$box('CHD1001').closest('tr')";
    check("G446：没选的行（choose）整行淡红、data-pickup-choose", await evaluate(`const tr = ${r1}; return tr.hasAttribute('data-pickup-choose') && tr.className.includes('bg-[#fdeceb]');`), await evaluate(`return ${r1}.className;`));
    check("G446：红标写「Rezdy 11:40 PM ≠ ours 7:00 AM」", await evaluate(`return ${r1}.querySelector('[data-pickup-time-tag=choose]').textContent.replace(/\\s+/g,' ').trim() === 'Rezdy 11:40 PM ≠ ours 7:00 AM';`), await evaluate(`return ${r1}.querySelector('[data-pickup-time-tag]')?.textContent;`));
    check("G446：Choose 在新标签页开订单页、带 tour_date", await evaluate(`const a = ${r1}.querySelector('[data-pickup-time-choose]'); return a.textContent === 'Choose' && a.getAttribute('href') === '/orders/CHD1001?tour_date=${today}' && a.target === '_blank';`), await evaluate(`return ${r1}.querySelector('[data-pickup-time-choose]')?.outerHTML;`));
    const r2 = "$box('CHD1002').closest('tr')";
    check("G446：选过的行（chosen）绿标「Chosen: ours」，没有 Choose、整行不红", await evaluate(`const tr = ${r2}; return tr.querySelector('[data-pickup-time-tag=chosen]')?.textContent.replace(/\\s+/g,' ').trim() === 'Chosen: ours' && !tr.querySelector('[data-pickup-time-choose]') && !tr.hasAttribute('data-pickup-choose') && !tr.className.includes('bg-[#fdeceb]');`));
    check("G446：How to use 补了一条（英文）", await evaluate("const t = document.body.textContent.replace(/\\s+/g, ' '); return t.includes('next to the pickup time means') && t.includes('is different from the time in Settings → Pickup Locations, or Rezdy has no time. That order is held') && t.includes('Every choice is listed in the Action Log with who chose it and when.');"));
    await ctl({ timeCheck: { CHD1001: { status: "choose", rezdy: "", ours: "7:00 AM", choice: null, manual: null, effective: "" } } });
    await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
    await waitFor("$box('CHD1001')?.closest('tr').querySelector('[data-pickup-time-tag]')");
    check("G446：Rezdy 没给时间 ⇒「No time in Rezdy ≠ ours 7:00 AM」；不在 timeCheck 里的行没有标", await evaluate(`return ${r1}.querySelector('[data-pickup-time-tag=choose]').textContent.replace(/\\s+/g,' ').trim() === 'No time in Rezdy ≠ ours 7:00 AM' && !${r2}.querySelector('[data-pickup-time-tag]');`));
    await ctl({ timeCheck: null });
  }

  // ── G245（置顶 82，Annie「羚羊谷，请动手」）：Rezdy 的 Cfm # 跟产品不符 ⇒ 那一格红底白字、停上去 / 点一下出原因；发送时硬拦 ──
  {
    const TIP = "Wrong Cfm # for this product — Rezdy has it under Antelope Canyon X Confirmation #: 387826855. Fix it in Rezdy.";
    const REASON = "Cfm # doesn't match the product (Antelope Canyon X Confirmation #: 387826855)";
    await ctl({ rezdyTix: true, mismatch: ["CHD2005"] });
    await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
    await waitFor("$box('CHD2005')?.closest('tr').querySelector('[data-cfm-mismatch]')");
    const cell = "$box('CHD2005').closest('tr').querySelector('[data-cfm-mismatch]')";
    check("G245 Cfm # (Rezdy) 那一格红底白字、写 Rezdy 的号；行不变色", await evaluate(`const c = ${cell}; const st = getComputedStyle(c); return c.textContent === 'RZ-2005' && st.backgroundColor === 'rgb(217, 83, 79)' && st.color === 'rgb(255, 255, 255)' && !$box('CHD2005').closest('tr').className.includes('bg-[#fdeceb]');`), await evaluate(`return ${cell}?.outerHTML;`));
    check("G245 鼠标停上去的提示（title）照 Annie 定的短句", await evaluate(`return ${cell}.title === ${JSON.stringify(TIP)};`), await evaluate(`return ${cell}?.title;`));
    await evaluate(`${cell}.click();`);
    check("G245 点一下（手机）在格子下面展开同一句，再点收起", (await waitFor(`$box('CHD2005').closest('tr').querySelector('[data-cfm-mismatch-tip]')?.textContent === ${JSON.stringify(TIP)}`)) && (await evaluate(`${cell}.click(); return 1;`)) && (await waitFor("!$box('CHD2005').closest('tr').querySelector('[data-cfm-mismatch-tip]')")));
    check("G245 没问题的行（CHD2004 没号）照旧没有红格", await evaluate("return !$box('CHD2004').closest('tr').querySelector('[data-cfm-mismatch]');"));
    check("G245 表格上方黄字多半句 Orders with a red Cfm #…", await evaluate("return document.body.textContent.includes(\"Orders with a red Cfm # can't be sent until the Cfm # is fixed in Rezdy or in the Cfm # cell.\");"));
    // 勾号不对的 + 没号的 ⇒ 红条逐单写原因，Send anyway 只带没号的那一单
    await evaluate("for (const b of document.querySelectorAll('tbody input[type=checkbox]')) if (b.checked) b.click(); $box('CHD2005').click(); $box('CHD2004').click();");
    await evaluate("$btn('Send reminder', $bar()).click();");
    await waitFor("document.querySelector('[data-soft-blocked]')");
    check("G245 红条逐单写原因（后端原话）+ 号不对的不能 Send anyway 那句", await evaluate(`const t = document.querySelector('[data-soft-blocked]').textContent; return document.querySelector('[data-soft-block=\"CHD2005\"]').textContent.includes(${JSON.stringify(REASON)}) && document.querySelector('[data-soft-block=\"CHD2004\"]').textContent.includes('No Cfm #') && t.includes("An order with a Cfm # that doesn't match the product can't be sent anyway.");`), await evaluate("return document.querySelector('[data-soft-blocked]')?.textContent;"));
    check("只修 bug：红条上 Go fill them in 是深红字（原来白字在淡红底上看不见）", await evaluate("const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Go fill them in'); return !!b && getComputedStyle(b).color === 'rgb(122, 36, 36)';"));
    check("G245 Send anyway 只算没号的那一单（Send anyway 1）", await evaluate("const b = document.querySelector('[data-send-anyway-cfm]'); return !!b && b.textContent.trim() === 'Send anyway 1';"), await evaluate("return document.querySelector('[data-send-anyway-cfm]')?.textContent;"));
    await evaluate("$btn('Go fill them in').click();");
    // 只勾号不对的 ⇒ 没有 Send anyway
    await evaluate("$box('CHD2004').click();");
    await evaluate("$btn('Send reminder', $bar()).click();");
    await waitFor("document.querySelector('[data-soft-blocked]')");
    check("G245 只勾号不对的：红条有、没有 Send anyway 键", await evaluate("return !!document.querySelector('[data-soft-block=\"CHD2005\"]') && !document.querySelector('[data-send-anyway-cfm]');"));
    await evaluate("$btn('Go fill them in').click();");
    // 页面上没标、发的那一刻后端才挡（例如刚在 Rezdy 改了单）⇒ 结果里红框 Not sent，原话，没有 Send anyway
    await ctl({ mismatch: [], mismatchLate: ["CHD2005"] });
    await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
    await waitFor("$box('CHD2005')");
    await evaluate("for (const b of document.querySelectorAll('tbody input[type=checkbox]')) if (b.checked) b.click(); $box('CHD2005').click();");
    await evaluate("$btn('Send reminder', $bar()).click();");
    await waitFor("$dialog()");
    await evaluate("$btn('✉️ Send 1 reminder', $dialog()).click();");
    await waitFor("$dialog()?.querySelector('[data-blocked=\"CHD2005\"]')");
    check("G245 后端硬拦：发送结果红框 Not sent (1)，原因照后端原话、名字写上，没有 Send anyway 勾选", await evaluate(`const b = $dialog().querySelector('[data-blocked=\"CHD2005\"]'); const t = $dialog().textContent; return b.textContent.includes(${JSON.stringify(REASON)}) && b.textContent.includes('ZZ Ticket Rezdy') && t.includes('Not sent (1)') && t.includes('1 order not sent, see below.') && /Not sents*1/.test($dialog().querySelector('[class*=\"mb-0\"]')?.textContent ?? t) && !$dialog().querySelector('input[data-anyway=\"CHD2005\"]') && !$dialog().querySelector('[data-skipped=\"CHD2005\"]');`), await evaluate("return $dialog().textContent;"));
    await evaluate("$btn('Done', $dialog()).click();");
    await waitFor("!$dialog()");
    await ctl({ mismatch: null, mismatchLate: [] });
  }

  // ── 门票 Cfm # 规则（后端 51ffe2ca，Annie 2026-11-06「全按推荐，动手」）：不需要号的团（Hogan）不挡；
  //    号不到 6 位数字（CHD2005 的 RZ-2005 只有 4 个数字）同没号一样软拦，原因照后端原话，可 Send anyway 照发原值 ──
  {
    const SHORT = "Cfm # is too short (under 6 digits)";
    const uncheck = "for (const b of document.querySelectorAll('tbody input[type=checkbox]')) if (b.checked) b.click();";
    await ctl({ cfmRule: { notNeeded: ["CHD2004", "CHD2001"] } }); // CHD2001 预存的号也不到 6 位，设成不需要号，页面上只剩 CHD2005 号短
    await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
    await waitFor("$box('CHD2005') && $box('CHD2004')");
    check(
      "Cfm 规则：不需要号的团（CHD2004 没号）不标红；号太短的 CHD2005 整行标红",
      await evaluate("return !$box('CHD2004').closest('tr').className.includes('bg-[#fdeceb]') && $box('CHD2005').closest('tr').className.includes('bg-[#fdeceb]');"),
      await evaluate("return [$box('CHD2004')?.closest('tr')?.className, $box('CHD2005')?.closest('tr')?.className].join(' || ');"),
    );
    check(
      "Cfm 黄字（Annie 11-07「同意推荐，动手」）：只有号短的 CHD2005 标红时也出表格上方黄字，原句一字不差",
      await evaluate("const red = [...document.querySelectorAll('tbody tr')].filter((t) => t.className.includes('bg-[#fdeceb]')).map((t) => (t.dataset.row ?? '').split('|')[0]); return red.join(',') === 'CHD2005' &&document.body.textContent.includes(" + JSON.stringify("Orders without a Cfm #, or with one under 6 digits, are stopped when you send; you can still Send anyway. Click the Cfm # cell to fill one in anytime.") + ");"),
      await evaluate("return [...document.querySelectorAll('tbody tr')].filter((t) => t.className.includes('bg-[#fdeceb]')).map((t) => t.dataset.row).join('|') + ' || ' + (document.querySelector('p.mb-2')?.textContent ?? '');"),
    );
    await evaluate(`${uncheck} $box('CHD2004').click();`);
    await evaluate("$btn('Send reminder', $bar()).click();");
    await waitFor("$dialog()");
    check("Cfm 规则：只勾不需要号的 CHD2004 点 Send reminder：没有红条，直接开发送弹窗", await evaluate("return !document.querySelector('[role=alert]') && $dialog().textContent.includes('CHD2004');"));
    await evaluate("$btn('Cancel', $dialog().lastElementChild).click();");
    await waitFor("!$dialog()");
    await evaluate(`${uncheck} $box('CHD2005').click();`);
    await evaluate("$btn('Send reminder', $bar()).click();");
    await waitFor("document.querySelector('[data-soft-blocked]')");
    check(
      "Cfm 规则：勾号太短的 CHD2005：红条逐单写后端原话 Cfm # is too short (under 6 digits)，有 Send anyway 1",
      await evaluate(`return document.querySelector('[data-soft-block="CHD2005"]')?.textContent.includes(${JSON.stringify(SHORT)}) && document.querySelector('[data-send-anyway-cfm]')?.textContent.trim() === 'Send anyway 1';`),
      await evaluate("return document.querySelector('[data-soft-blocked]')?.textContent;"),
    );
    await evaluate("document.querySelector('[data-send-anyway-cfm]').click();");
    await waitFor("$dialog()");
    check("Cfm 规则：Send anyway 弹窗写明 CHD2005 号太短、Send Log 留痕", await evaluate(`const n = $dialog().querySelector('[data-send-anyway-note]'); return !!n && n.textContent.includes(${JSON.stringify(`CHD2005 (${SHORT})`)}) && n.textContent.includes('Send Log');`), await evaluate("return $dialog().querySelector('[data-send-anyway-note]')?.textContent;"));
    const from = (await mockLog()).length;
    await evaluate("$btn('✉️ Send 1 reminder', $dialog()).click();");
    await waitFor("$dialog() && [...$dialog().querySelectorAll('button')].some((b) => b.textContent.trim() === 'Done')");
    const sb = (await since(from, (e) => e.path === "/api/manifests/send-tickets"))[0]?.body;
    check(
      "Cfm 规则：Send anyway 照发：send_anyway 带 CHD2005、结果里没有 Not sent",
      sb && (sb.send_anyway ?? []).includes("CHD2005") && sb.row_keys.some((k) => k.startsWith("CHD2005|")) && (await evaluate("return !$dialog().querySelector('[data-blocked=\"CHD2005\"]');")),
      JSON.stringify(sb),
    );
    await evaluate("$btn('Done', $dialog()).click();");
    await waitFor("!$dialog()");
    // ── 2026-11-26 bug（Annie 截图 AACT CHDL19M5H / CHDE5CPNW）：存 / 清空 Cfm # 后，太短 / 不符的标记要跟着后端换，
    //    不刷新页面红框就该对（以前只换格里的号，cfm_short / cfm_mismatch 停在打开页面时的值）──
    {
      const SHORT_R = "Cfm # is too short (under 6 digits)";
      const row = "$box('CHD2005').closest('tr')";
      const isRed = `${row}.className.includes('bg-[#fdeceb]')`;
      const setCfm = async (v) => {
        const f0 = (await mockLog()).length;
        await evaluate(`const el = $cfm('CHD2005'); $setValue(el, ${JSON.stringify(v)});`);
        await waitFor(`$cfm('CHD2005').parentElement.querySelector('[data-cfm-save]')`);
        await evaluate("$cfm('CHD2005').parentElement.querySelector('[data-cfm-save]').click();");
        await waitFor("$cfm('CHD2005').parentElement.querySelector('[data-cfm-saved]')");
        return f0;
      };
      const softReason = async () => {
        await evaluate("for (const b of document.querySelectorAll('tbody input[type=checkbox]')) if (b.checked) b.click(); $box('CHD2005').click();");
        await evaluate("$btn('Send reminder', $bar()).click();");
        await waitFor("document.querySelector('[data-soft-blocked]') || $dialog()");
        const r = await evaluate("return document.querySelector('[data-soft-block=\"CHD2005\"]')?.textContent ?? (\$dialog() ? 'dialog' : '');");
        if (await evaluate("return !!$dialog();")) {
          await evaluate("$btn('Cancel', $dialog().lastElementChild).click();");
          await waitFor("!$dialog()");
        } else {
          await evaluate("$btn('Go fill them in').click();");
        }
        return r;
      };
      // 上一段 Send anyway 发过 CHD2005（行变淡黄、不显示红）：清掉「已发」再看红不红。
      await ctl({ mismatch: null, resetSent: true }); // 不用 clearCfm：会连别的单（CHD2001）预存的号一起清掉，后面几项要用
      await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
      await waitFor(`$box('CHD2005') && ${isRed}`);
      let f0 = await setCfm("123");
      await sleep(400);
      check("Cfm 标记跟着换：填 3 位短号 123 存好 ⇒ 还是标红、红条写 too short", (await evaluate(`return ${isRed};`)) && (await softReason()).includes(SHORT_R));
      f0 = await setCfm("1234567");
      const cleared = await waitFor(`!${isRed}`, 5000);
      const quiet = await evaluate("return !document.body.textContent.includes('Loading') && $cfm('CHD2005').value === '1234567';");
      const bg = (await since(f0, isList)).length;
      check("Cfm 标记跟着换：改成 7 位 1234567 存好，不刷新页面 ⇒ 不再标红、不出 Loading（后台重读一次列表）", cleared && quiet && bg === 1, `${cleared} ${quiet} lists=${bg} / ${JSON.stringify((await mockLog()).slice(f0).map((e) => e.method + " " + e.path + " " + JSON.stringify(e.body ?? "").slice(0, 80)))}`);
      check("Cfm 标记跟着换：再点 Send reminder ⇒ 没有 too short 红条，直接开弹窗", (await softReason()) === "dialog");
      await setCfm("");
      check("Cfm 标记跟着换：清空 staff 号 ⇒ 回到 Rezdy 的 RZ-2005（4 位）⇒ 又标红、写 too short", (await waitFor(isRed, 5000)) && (await softReason()).includes(SHORT_R));
      // cfm_mismatch 同理：staff 填了号就不再按 Rezdy 的号判不符（mock 同后端）。
      await ctl({ mismatch: ["CHD2005"] });
      await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
      await waitFor(`$box('CHD2005') && ${row}.querySelector('[data-cfm-mismatch]')`);
      await setCfm("7654321");
      check("Cfm 标记跟着换：Rezdy 号不符的 CHD2005 填对的 staff 号存好，不刷新页面 ⇒ 红格消失", await waitFor(`!${row}.querySelector('[data-cfm-mismatch]')`, 5000), await evaluate(`return ${row}.innerHTML.slice(0, 300);`));
      await setCfm(""); // 只清 CHD2005 自己的 staff 号，回到原样
      await ctl({ mismatch: null });
    }
    await ctl({ cfmRule: null });
  }
  await ctl({ rezdyTix: false });

  // 混合勾选（CHD2001 有 Cfm #、CHD2004 没有）：Skip & send 只发有号的；发完后缺号的继续留着勾选和标红，不悄悄一起清掉
  await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
  await waitFor("$box('CHD2001') && $box('CHD2004')");
  await evaluate("$box('CHD2001').click(); $box('CHD2004').click();");
  await evaluate("$btn('Send reminder', $bar()).click();");
  await waitFor("document.querySelector('[role=alert]')");
  check(
    "混合勾选：确认条只点名缺号的那单，Skip & send 显示能发的 1 位",
    await evaluate("const t = document.querySelector('[role=alert]').textContent; return t.includes('CHD2004') && !t.includes('CHD2001') && !!$btn('Skip & send 1', document.querySelector('[role=alert]'));"),
  );
  await evaluate("$btn('Skip & send', document.querySelector('[role=alert]')).click();");
  await waitFor("$dialog() && !document.querySelector('[role=alert]')");
  check("提醒弹窗：几位、tour type = 胶囊名、用页面上的 Cfm #（只带能发的那单）", await evaluate("const t = $dialog().textContent; return t.includes('1 order · tour type: Antelope Canyon.') && t.includes('uses the Cfm # shown on the page') && !!$btn('✉️ Send 1 reminder', $dialog());"));
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send 1 reminder', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('reminder sent')");
  const tk = (await since(from, (e) => e.path === "/api/manifests/send-tickets"))[0]?.body;
  check("提醒：只传能发的那条 row_key（缺号的没跟着发）", JSON.stringify(tk?.row_keys) === JSON.stringify([`CHD2001|TIX01|${today}`]) && tk?.date === today && !tk?.send_anyway, JSON.stringify(tk));
  check("提醒结果：1 位、逐单 Email / SMS", await evaluate("const t = $dialog().textContent; return t.includes('1 order sent.') && !!$dialog().querySelector('[data-outcome=\"CHD2001\"]');"));
  check("提醒结果：列顺序 Email、SMS；汇总最后一格 Total（Annie 2026-10-23 #24b #24d）", await evaluate("const th = [...$dialog().querySelectorAll('th')].map((x) => x.textContent.trim()).join('|'); const st = [...$dialog().querySelectorAll('[data-stat]')].map((x) => x.textContent); return th.endsWith('Order #|Guest|Email|SMS') && st.length >= 4 && $dialog().textContent.includes('Total');"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog() && document.querySelector('tr[data-row^=\"CHD2001\"]')?.className.includes('bg-[#fff8e1]')");
  check("发过提醒的行：淡黄底、字照常黑不变灰（后端排到最后；Annie 2026-10-15）", await evaluate("const tr = document.querySelector('tr[data-row^=\"CHD2001\"]'); const td = [...tr.querySelectorAll('td')].find(t => t.textContent.trim() && !t.querySelector('input') && getComputedStyle(t).color !== 'rgb(55, 138, 221)'); return tr.className.includes('bg-[#fff8e1]') && !tr.className.includes('opacity') && getComputedStyle(tr).opacity === '1' && getComputedStyle(td).color === 'rgb(26, 26, 26)';"));
  check(
    "Skip 掉的 CHD2004：继续勾选、继续标红，没被这次发送连带清掉（预览 skipAndSend 就是这么演示的）",
    await evaluate("const tr = document.querySelector('tr[data-row^=\"CHD2004\"]'); return $box('CHD2004').checked && tr.className.includes('bg-[#fdeceb]') && !tr.className.includes('bg-[#fff8e1]');"),
  );
  check(
    "How to use 写了新的门票流程（能勾缺号行，发送时才拦）",
    await evaluate("const t = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')).textContent; return t.includes('ALL at the top left') && t.includes('Tick unsent under it to select only the orders not sent yet') && t.includes('Orders not sent yet show a yellow NEW tag next to their box') && t.includes('Send tour confirmation') && t.includes('highlighted in red; you can still tick them') && t.includes('Send message');"),
  );

  // G129（Annie 2026-10-19「G129 动手」）：确认条里多一个 Send anyway：缺 Cfm # 的也照发，确认号栏留空，订单号进 send_anyway。
  await evaluate("$btn('Send reminder', $bar()).click();");
  await waitFor("document.querySelector('[role=alert]')");
  check(
    "确认条：Go fill them in / Skip & send 0 / Send anyway 1 三个键；Send anyway 只在门票提醒的确认条里",
    await evaluate("const a = document.querySelector('[role=alert]'); const sa = $btn('Send anyway', a); return !!$btn('Go fill them in', a) && !!$btn('Skip & send 0', a) && !!sa && sa.textContent.trim() === 'Send anyway 1' && !sa.disabled;"),
  );
  await evaluate("$btn('Send anyway', document.querySelector('[role=alert]')).click();");
  await waitFor("$dialog() && !document.querySelector('[role=alert]')");
  check(
    "Send anyway 开提醒弹窗：列出缺号的 CHD2004，写明确认号会留空、Send Log 留痕",
    await evaluate("const d = $dialog(); const n = d.querySelector('[data-send-anyway-note]'); return !!d.querySelector('[data-order=\"CHD2004\"]') && !!n && n.textContent.includes('CHD2004') && n.textContent.includes('left blank') && n.textContent.includes('Send Log') && !!$btn('✉️ Send 1 reminder', d);"),
    await evaluate("return $dialog().textContent;"),
  );
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send 1 reminder', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('reminder sent') || $dialog()?.textContent.includes('1 order sent')");
  const tkAny = (await since(from, (e) => e.path === "/api/manifests/send-tickets"))[0]?.body;
  check(
    "Send anyway 发送：row_keys 带 CHD2004，send_anyway = [CHD2004]（没有 preview_at）",
    JSON.stringify(tkAny?.row_keys) === JSON.stringify([`CHD2004|TIX01|${today}`]) && JSON.stringify(tkAny?.send_anyway) === '["CHD2004"]' && !("preview_at" in (tkAny ?? {})),
    JSON.stringify(tkAny),
  );
  check("Send anyway 结果：1 位发出、没有 Skipped 一节", await evaluate("const t = $dialog().textContent; return t.includes('1 order sent.') && !!$dialog().querySelector('[data-outcome=\"CHD2004\"]') && !$dialog().querySelector('[data-skipped]');"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");

  // 发送那一刻才发现缺 Cfm #（接口回 blocked）：结果里的 Skipped 一节写 No Cfm #，能覆盖的可以勾 Send anyway 再发。
  await ctl({ resetSent: true, tkBlock: ["CHD2001"] });
  await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
  await waitFor("$box('CHD2001')");
  await evaluate("if (!$box('CHD2001').checked) $box('CHD2001').click(); if ($box('CHD2004').checked) $box('CHD2004').click();");
  await evaluate("$btn('Send reminder', $bar()).click();");
  await waitFor("$dialog()");
  await evaluate("$btn('✉️ Send 1 reminder', $dialog()).click();");
  await waitFor("$dialog()?.querySelector('[data-skipped=\"CHD2001\"]')");
  check(
    "接口回 blocked：结果里 Skipped 一节写 CHD2001 · No Cfm #，有 Send anyway 勾选；没有发出去的单不算 sent",
    await evaluate("const r = $dialog().querySelector('[data-skipped=\"CHD2001\"]'); return r.textContent.includes('No Cfm #') && !!r.querySelector('input[data-anyway=\"CHD2001\"]') && $dialog().textContent.includes('Skipped (1)');"),
    await evaluate("return $dialog().textContent;"),
  );
  await evaluate("$dialog().querySelector('input[data-anyway=\"CHD2001\"]').click();");
  from = (await mockLog()).length;
  await evaluate("$btn('Send anyway to 1 order', $dialog()).click();");
  await waitFor("$dialog()?.querySelector('[data-outcome=\"CHD2001\"]') && !$dialog().querySelector('[data-skipped=\"CHD2001\"]')");
  const tkB = (await since(from, (e) => e.path === "/api/manifests/send-tickets"))[0]?.body;
  check("勾上再发：send_anyway = [CHD2001]，这一单发出去了", JSON.stringify(tkB?.send_anyway) === '["CHD2001"]' && JSON.stringify(tkB?.row_keys) === JSON.stringify([`CHD2001|TIX01|${today}`]), JSON.stringify(tkB));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");
  await ctl({ tkBlock: [] });

  // ── 团确认按产品的默认 tour type 预填（后端 auto-send，Annie 2026-10-14 定、10-15 看过预览）──
  // CHD1001（UPPER ANTELOPE）配了 upper_antelope；CHD1002（SHUTTLE，已发过、不勾）配了下拉里没有的键 ⇒ 当没配。
  await ctl({ resetSent: true, busTour: { CHD1001: "upper_antelope", CHD1002: "zz_gone_key" } });
  await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
  await waitFor("document.querySelectorAll('tr[data-section]').length === 2 && $box('CHD1001')");
  await evaluate("if (!document.querySelector('thead th input').checked) document.querySelector('thead th input').click();");
  from = (await mockLog()).length;
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2 && $dialog().querySelector('[data-tour-default]')");
  const tg = (title) => `$dialog().querySelector('[data-group="${title}"]')`;
  const UPPER = tg("UPPER ANTELOPE");
  const SHUT = tg("SHUTTLE: LAS VEGAS → PAGE");
  reqs = await since(from, isList);
  check("弹窗补拉名单时 fields 带 bus_tour_type（和 guest_name / guest_pickup_time / sent_tour_by 一起）", reqs.some((e) => (q(e).get("fields") || "").split(",").includes("bus_tour_type") && (q(e).get("fields") || "").split(",").includes("sent_tour_by")), JSON.stringify(reqs.map((e) => e.query)));
  check("一节勾的客人都是同一个默认值：下拉预填 upper_antelope、下面写 From Products", await evaluate(`return ${UPPER}.querySelector('select, [data-select-menu]').value === 'upper_antelope' && ${UPPER}.querySelector('small[data-tour-default="products"]')?.textContent === 'From Products';`), await evaluate(`return ${UPPER}.querySelector('select, [data-select-menu]').value + ' / ' + ${UPPER}.textContent;`));
  check("默认键不在 tour types 清单里：当没配，空着、写 No tour type set in Products. Pick one.（这一节没人勾 ⇒ 看全部行）", await evaluate(`return ${SHUT}.querySelector('select, [data-select-menu]').value === '' && ${SHUT}.querySelector('small[data-tour-default="unset"]')?.textContent === 'No tour type set in Products. Pick one.';`));
  await evaluate(`await $pick(${SHUT}.querySelector('select, [data-select-menu]'), 'grand_canyon_west');`);
  check("staff 改了一节：那一节用 staff 选的、提示消失；别的节不变", await evaluate(`return ${SHUT}.querySelector('select, [data-select-menu]').value === 'grand_canyon_west' && !${SHUT}.querySelector('[data-tour-default]') && !!${UPPER}.querySelector('small[data-tour-default="products"]');`));
  await evaluate(`await $pick(${UPPER}.querySelector('select, [data-select-menu]'), '');`);
  check("staff 把预填的一节改成 Don't send：值空、提示消失（不回到预填）", await evaluate(`return ${UPPER}.querySelector('select, [data-select-menu]').value === '' && !${UPPER}.querySelector('[data-tour-default]');`));
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await sleep(200);
  check("预填的节改成 Don't send、另一节没人勾：提示选 tour type、不发请求", (await evaluate("return $dialog().querySelector('[role=alert]')?.textContent;")) === "Pick a tour type for at least one section with ticked guests." && (await since(from, (e) => e.path === "/api/manifests/send-tour")).length === 0);
  await evaluate("$btn('Cancel', $dialog()).click();");
  await waitFor("!$dialog()");
  // 再开：staff 的选择不留；CHD1002 改配 grand_canyon_west ⇒ 没人勾的那一节看全部行、也预填。直接 Send 用预填的值。
  await ctl({ busTour: { CHD1001: "upper_antelope", CHD1002: "grand_canyon_west" } });
  await evaluate("if (!$box('CHD1001').checked) $box('CHD1001').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2 && $dialog().querySelector('[data-tour-default]')");
  check("重开弹窗：又按产品预填（UPPER upper_antelope、没人勾的 SHUTTLE 看全部行 grand_canyon_west），都写 From Products", await evaluate(`return ${UPPER}.querySelector('select, [data-select-menu]').value === 'upper_antelope' && ${SHUT}.querySelector('select, [data-select-menu]').value === 'grand_canyon_west' && $dialog().querySelectorAll('small[data-tour-default="products"]').length === 2;`), await evaluate("return [...$dialog().querySelectorAll('[data-group] :is(select,[data-select-menu])')].map(s => s.value).join('|');"));
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await waitFor("$dialog()?.textContent.includes('order sent')");
  st = (await since(from, (e) => e.path === "/api/manifests/send-tour"))[0]?.body;
  check("不动下拉直接 Send：用预填的值，只发勾了的那一节：groups = [{upper_antelope, CHD1001}]", JSON.stringify(st?.groups) === JSON.stringify([{ tour_type: "upper_antelope", row_keys: [`CHD1001|ANT01|${today}`] }]), JSON.stringify(st));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");

  // 同一节（不分节的 Grand Canyon West，13 位）勾的客人默认值不一样 ⇒ 不预填、写 different；看的是勾了的人。
  const busTour = { CHD1003: "grand_canyon_west" };
  for (let i = 1; i <= 12; i++) busTour[`CHD15${String(i).padStart(2, "0")}`] = i === 1 ? "upper_antelope" : "grand_canyon_west";
  await ctl({ bulk: true, busTour });
  await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A7`);
  await waitFor("$box('CHD1512')");
  await evaluate("if (!document.querySelector('thead th input').checked) document.querySelector('thead th input').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2 && $dialog().querySelector('[data-tour-default]')");
  check("勾的客人默认值不同：下拉空着、写 Products in this section have different tour types. Pick one.", await evaluate("return $dialog().querySelector('[data-group] :is(select,[data-select-menu])').value === '' && $dialog().querySelector('small[data-tour-default=\"mixed\"]')?.textContent === 'Products in this section have different tour types. Pick one.';"), await evaluate("return [...$dialog().querySelectorAll('[data-tour-default]')].map(x => x.dataset.tourDefault + ':' + x.textContent).join(' | ');"));
  await evaluate("$dialog().querySelector('[data-pick=\"CHD1501\"]').click();");
  check("取消勾那位不同的（CHD1501）：剩下的都是 grand_canyon_west ⇒ 预填、写 From Products", await evaluate("return $dialog().querySelector('[data-group] :is(select,[data-select-menu])').value === 'grand_canyon_west' && $dialog().querySelector('small[data-tour-default=\"products\"]')?.textContent === 'From Products';"));
  await evaluate("$dialog().querySelector('[data-pick=\"CHD1501\"]').click();");
  check("再勾回来：又是 different、空着", await evaluate("return $dialog().querySelector('[data-group] :is(select,[data-select-menu])').value === '' && !!$dialog().querySelector('small[data-tour-default=\"mixed\"]');"));
  await evaluate("await $pick($dialog().querySelector('[data-group] :is(select,[data-select-menu])'), 'upper_antelope');");
  await evaluate("$dialog().querySelector('[data-pick=\"CHD1501\"]').click();");
  check("staff 选过以后再改勾选：照 staff 选的（upper_antelope），不跟着预填、没有提示", await evaluate("return $dialog().querySelector('[data-group] :is(select,[data-select-menu])').value === 'upper_antelope' && !$dialog().querySelector('[data-tour-default]');"));
  await evaluate("$btn('Cancel', $dialog()).click();");
  await waitFor("!$dialog()");
  await ctl({ bulk: false, busTour: {} });

  await ctl({ sections: false, clearCfm: true, resetSent: true, minus15: false });

  // 超过 10 位：每批 10 位依次发（防 Cloudflare 约 100 秒超时后重复发）；第二批出错就停
  await ctl({ bulk: true, resetCalls: true, sendFail: "", failOnCall: 0 });
  await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A7`);
  await waitFor("$box('CHD1512')");
  await evaluate("document.querySelector('thead th input').click();");
  check("（前提）13 位：CHD1003 + 12 位 bulk", await evaluate("return $bar().textContent.includes('13 orders selected');"), await evaluate("return $bar().textContent;"));
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  await evaluate("await $pick($dialog().querySelector('select, [data-select-menu]'), 'grand_canyon_west');");
  from = (await mockLog()).length;
  await ctl({ sendDelay: 1200 });
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await sleep(300);
  check("13 单分批：点下去到第一批返回前，键已灰、写 Sending…、进度 0 of 13 orders", await evaluate("const b = [...$dialog().lastElementChild.querySelectorAll('button')].pop(); return b.textContent.trim() === 'Sending…' && b.disabled && $dialog().textContent.includes('0 of 13 orders done');"), await evaluate("return $dialog().textContent;"));
  await waitFor("$dialog()?.textContent.includes('13 orders sent')", 20000);
  await ctl({ sendDelay: 0 });
  let batches = (await since(from, (e) => e.path === "/api/manifests/send-tour")).map((e) => e.body.groups.flatMap((g) => g.row_keys).length);
  check("13 位分两批依次发：10 + 3，结果 13 位已发", batches.join("+") === "10+3" && (await evaluate("return $dialog().textContent.includes('13 orders sent');")), `${batches.join("+")} / ${await evaluate("return $dialog().textContent;")}`);
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");
  await ctl({ resetSent: true, resetCalls: true, failOnCall: 2 });
  // 清掉「已发」后重新读页面：弹窗按页面上的已发时间决定默认勾不勾。
  await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A7`);
  await waitFor("$box('CHD1512')");
  await evaluate("if (!document.querySelector('thead th input').checked) document.querySelector('thead th input').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  await evaluate("await $pick($dialog().querySelector('select, [data-select-menu]'), 'grand_canyon_west');");
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await waitFor("$dialog()?.querySelector('[role=alert]')", 15000);
  batches = (await since(from, (e) => e.path === "/api/manifests/send-tour")).map((e) => e.body.groups.flatMap((g) => g.row_keys).length);
  const stopText = await evaluate("return $dialog().textContent;");
  check("第二批 502：第一批 10 位照常、停下不再发；叫 staff 别再发，第二批的单列为可能已发", batches.join("+") === "10+3" && stopText.includes("Do not click Send again") && stopText.includes("CHD1510") && stopText.includes("10 orders sent"), `${batches.join("+")} / ${stopText}`);
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");
  await ctl({ bulk: false, failOnCall: 0, resetSent: true, resetCalls: true });

  // ── 发送键与 Last Minute（Annie 2026-10-17）──
  await ctl({ bulk: false, failOnCall: 0, resetSent: true, resetCalls: true, sendDelay: 1500 });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor("$box('CHD1001')");
  await evaluate("$box('CHD1001').click();");
  check("操作条：Send tour confirmation / Send message 浅蓝实心 #3b82f6；Last Minute Order 白底蓝字 + 蓝边；Clear 不是", await evaluate("const cs = (t) => getComputedStyle($btn(t, $bar())); return ['Send tour confirmation', 'Send message'].every((t) => cs(t).backgroundColor === 'rgb(59, 130, 246)') && cs('Last Minute Order').backgroundColor === 'rgb(255, 255, 255)' && cs('Last Minute Order').color === 'rgb(37, 99, 235)' && cs('Last Minute Order').borderTopColor === 'rgb(59, 130, 246)' && cs('Clear').backgroundColor !== 'rgb(59, 130, 246)';"));
  check("Last Minute 紧挨在 Send tour confirmation 右边", await evaluate("return [...$bar().querySelectorAll('button:not([data-phone-more])')].map((b) => b.textContent.trim()).join('|') === 'Send tour confirmation|Last Minute Order|Send message|Clear';"));
  await evaluate("$btn('Last Minute Order', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  check("Last Minute Order 弹窗：标题 Send Last Minute Order、说明里写 Last Minute Order", await evaluate("return $dialog().querySelector('h2').textContent === 'Send Last Minute Order' && $dialog().textContent.includes('Last Minute Order by email and SMS');"));
  await evaluate("await $pick($dialog().querySelector('select, [data-select-menu]'), 'grand_canyon_west');");
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await sleep(300);
  check("点下去还没等后端回：键立刻变灰、写 Sending…、点不了；进度写 0 of 1 orders", await evaluate("const b = [...$dialog().lastElementChild.querySelectorAll('button')].pop(); return b.textContent.trim() === 'Sending…' && b.disabled && getComputedStyle(b).backgroundColor === 'rgb(170, 170, 170)' && $dialog().textContent.includes('0 of 1 orders done') && $dialog().querySelector('h2').textContent === 'Sending Last Minute Order…';"), await evaluate("return $dialog().textContent;"));
  check("这时只发出 1 次请求（没有重复点击）", (await since(from, (e) => e.path === "/api/manifests/send-tour")).length === 1);
  await waitFor("$dialog()?.textContent.includes('as Last Minute Order')", 15000);
  const lm = (await since(from, (e) => e.path === "/api/manifests/send-tour"))[0]?.body;
  check("Last Minute 请求带 lane = last_minute、groups 照常", lm?.lane === "last_minute" && lm?.groups?.length === 1 && lm.groups[0].tour_type === "grand_canyon_west", JSON.stringify(lm));
  check("结果句：1 order sent as Last Minute (email + SMS)；发完 Done 是浅蓝；数字下写 Counted in orders", await evaluate("const b = [...$dialog().lastElementChild.querySelectorAll('button')].pop(); const t = $dialog().textContent; return t.includes('1 order sent as Last Minute Order (email + SMS).') && b.textContent.trim() === 'Done' && getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)' && t.includes('Counted in orders.');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");
  // 普通团确认不带 lane
  await ctl({ resetSent: true, resetCalls: true, sendDelay: 0 });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor("$box('CHD1001')");
  await evaluate("$box('CHD1001').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  await evaluate("await $pick($dialog().querySelector('select, [data-select-menu]'), 'grand_canyon_west');");
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await waitFor("$dialog()?.textContent.includes('order sent')", 15000);
  const tc = (await since(from, (e) => e.path === "/api/manifests/send-tour"))[0]?.body;
  check("Send tour confirmation 的请求不带 lane；标题不是 Last Minute", tc && !("lane" in tc) && (await evaluate("return $dialog().querySelector('h2').textContent === 'Sent' && !$dialog().textContent.includes('Last Minute');")), JSON.stringify(tc));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");
  // 门票标签没有 Last Minute
  await openPage(`${APP}/manifests?date=${today}&tab=tickets`);
  await waitFor("document.querySelector('input[aria-label^=\"Select \"]')");
  await evaluate("document.querySelector('input[aria-label^=\"Select \"]').click();");
  check("门票标签：没有 Last Minute 键", await evaluate("return !!$bar() && ![...$bar().querySelectorAll('button')].some((b) => b.textContent.trim() === 'Last Minute Order');"));
  check("门票标签：Select unsent 勾上所有没发过的（含没填 Cfm # 的）", (await evaluate("document.querySelector('thead th [data-select-unsent]').click(); return 1;")) === 1 && (await evaluate("const boxes = [...document.querySelectorAll('input[aria-label^=\"Select CHD\"]')]; return boxes.length >= 2 && boxes.every((b) => b.checked);")));
  // NEW 标签（Annie 2026-11-21「全部同意推荐，new的样式选B,动手」）：没发过的门票行框旁边 NEW，发过的（淡黄）不标；浅绿底深绿字；勾选列不变宽。
  check("门票 NEW：没发过的行都有 NEW、发过的（淡黄）没有", await evaluate("const rows = [...document.querySelectorAll('tr[data-row]')].filter((r) => !r.querySelector('label').hidden); return rows.length >= 2 && rows.some((r) => r.querySelector('[data-new-tag]')) && rows.every((r) => !!r.querySelector('[data-new-tag]') === !r.className.includes('fff8e1'));"), await evaluate("return [...document.querySelectorAll('tr[data-row]')].map((r) => r.dataset.row + ':' + !!r.querySelector('[data-new-tag]') + ':' + r.className.includes('fff8e1')).join(' | ');"));
  check("门票 NEW：字是 NEW，实心琥珀黄底 #f5b301、深字 #2b1d00（Annie 2026-11-25「B动手」，不是蓝色）", await evaluate("const t = document.querySelector('[data-new-tag]'); const c = getComputedStyle(t); return t.textContent.trim() === 'NEW' && c.backgroundColor === 'rgb(245, 179, 1)' && c.color === 'rgb(43, 29, 0)';"));
  check("门票 NEW：打印也带颜色（print-color-adjust: exact）", await evaluate("const c = getComputedStyle(document.querySelector('[data-new-tag]')); return c.printColorAdjust === 'exact' || c.webkitPrintColorAdjust === 'exact';"));
  await cdp("Emulation.setEmulatedMedia", { media: "print" });
  check("门票 NEW：打印预览里还是黄底深字", await evaluate("const c = getComputedStyle(document.querySelector('[data-new-tag]')); return c.backgroundColor === 'rgb(245, 179, 1)' && c.color === 'rgb(43, 29, 0)';"));
  await cdp("Emulation.setEmulatedMedia", { media: "" });
  check("门票 NEW：night 主题底 #fbbf24、字 #1a1200", await evaluate("document.documentElement.setAttribute('data-theme', 'night'); await new Promise((r) => setTimeout(r, 50)); const c = getComputedStyle(document.querySelector('[data-new-tag]')); const ok = c.backgroundColor === 'rgb(251, 191, 36)' && c.color === 'rgb(26, 18, 0)'; document.documentElement.removeAttribute('data-theme'); return ok;"));
  check("门票 NEW：勾选列不被撑宽（有没有 NEW 一样宽）", await evaluate("const w = () => document.querySelector('thead th').getBoundingClientRect().width; const a = w(); const st = document.createElement('style'); st.textContent = '[data-new-tag]{display:none!important}'; document.head.appendChild(st); await new Promise((r) => setTimeout(r, 50)); const b = w(); st.remove(); return Math.abs(a - b) < 0.5;"));
  await ctl({ resetSent: true, resetCalls: true });

  // ── G189 shuttle（Annie 2026-10-26 preview 第 3 版「动手」；开关那题经后端 17 改成不加）：后端每行带 shuttle ──
  await ctl({ role: "staff", sections: true, clearTour: true, shuttleRows: ["CHD1002"], shuttleBlock: ["CHD1002"] });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor("document.querySelectorAll('tr[data-section]').length === 2");
  await evaluate("if (!document.querySelector('thead th input').checked) document.querySelector('thead th input').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && $dialog().querySelector('[data-shuttle-template]') && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  const shutGroup = "$dialog().querySelector('[data-group=\"SHUTTLE: LAS VEGAS → PAGE\"]')";
  check("G189 / 148：shuttle 节只读绿框 Shuttle · 产品名 + 绿字 From Content Studio、没有下拉；员工能勾 shuttle 行；团节照旧有下拉；没有开关控件", await evaluate(`const g = ${shutGroup}; const n = g.querySelector('[data-shuttle-template]').textContent; return !g.querySelector('select, [data-select-menu]') && /^Shuttle · .+/.test(g.querySelector('[data-shuttle-template] > div').textContent) && g.querySelector('[data-shuttle-source]').textContent === 'From Content Studio' && getComputedStyle(g.querySelector('[data-shuttle-template] > div')).color === 'rgb(21, 128, 61)' && getComputedStyle(g.querySelector('[data-shuttle-template] > div')).borderTopStyle === 'solid' && !n.includes('Shuttle template') && $dialog().querySelector('[data-pick="CHD1002"]').checked && !$dialog().querySelector('[data-pick="CHD1002"]').disabled && !!$dialog().querySelector('[data-group="UPPER ANTELOPE"] :is(select,[data-select-menu])') && !$dialog().querySelector('[data-visibility-control]') && $dialog().textContent.includes("use the shared Shuttle text from Content Studio");`), await evaluate(`return ${shutGroup}.textContent;`));
  await evaluate("await $pick($dialog().querySelector('[data-group=\"UPPER ANTELOPE\"] :is(select,[data-select-menu])'), 'upper_antelope');");
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send', $dialog().lastElementChild).click();");
  await waitFor("$dialog()?.querySelector('[data-blocked]')");
  const sh = (await since(from, (e) => e.path === "/api/manifests/send-tour")).map((e) => e.body.groups).flat();
  check("G189 请求：团节带选的 tour type，shuttle 节 tour_type = shuttle", sh.length === 2 && JSON.stringify(sh[0]) === JSON.stringify({ tour_type: "upper_antelope", row_keys: [`CHD1001|ANT01|${today}`] }) && sh[1].tour_type === "shuttle" && sh[1].row_keys.length === 1 && sh[1].row_keys[0].startsWith("CHD1002|"), JSON.stringify(sh));
  check("G189 结果：模板没填齐的进红框 Not sent（原因照后端原话、没有 Send anyway），其余照发；数字有 Not sent 1", await evaluate("const b = $dialog().querySelector('[data-blocked=\"CHD1002\"]'); const t = $dialog().textContent; return b.textContent.includes('Fill the shared Shuttle text (Email body, Guest page text) in Content Studio first') && t.includes('Not sent (1)') && t.includes('Fill the shared Shuttle text in Settings → Content Studio → Shuttle') && !$dialog().querySelector('[data-anyway=\"CHD1002\"]') && t.includes('1 order sent') && t.includes('1 not sent, see below.') && !t.includes('no tour type') && !!$dialog().querySelector('[data-outcome=\"CHD1001\"]');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");

  // Last Minute：shuttle 节只读、不发；shuttle 行不能勾
  await ctl({ clearTour: true, shuttleBlock: [] });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor("document.querySelectorAll('tr[data-section]').length === 2");
  await evaluate("if (!document.querySelector('thead th input').checked) document.querySelector('thead th input').click();");
  await evaluate("$btn('Last Minute Order', $bar()).click();");
  await waitFor("$dialog() && $dialog().querySelector('[data-shuttle-template]')");
  check("G189 Last Minute：shuttle 节写 Not sent as Last Minute，shuttle 行不能勾、写 Shuttle guests are not sent as Last Minute", await evaluate(`const g = ${shutGroup}; const p = $dialog().querySelector('[data-pick="CHD1002"]'); return g.querySelector('[data-shuttle-template]').textContent.includes('Not sent as Last Minute') && !p.checked && p.disabled && $dialog().querySelector('[data-held="CHD1002"]').textContent === 'Shuttle guests are not sent as Last Minute';`), await evaluate(`return ${shutGroup}.textContent;`));
  await evaluate("$btn('Cancel', $dialog()).click();");
  await waitFor("!$dialog()");

  // 旧后端（行上没有 shuttle）：弹窗和以前一样，shuttle 节照旧有 tour type 下拉
  await ctl({ shuttleRows: null, resetSent: true });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor("document.querySelectorAll('tr[data-section]').length === 2");
  await evaluate("if (!document.querySelector('thead th input').checked) document.querySelector('thead th input').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  check("G189 旧后端：没有 shuttle 字段 ⇒ 两节都照旧是 tour type 下拉、没有只读那一格", await evaluate("return $dialog().querySelectorAll('[data-group] :is(select,[data-select-menu])').length === 2 && !$dialog().querySelector('[data-shuttle-template]');"));
  await evaluate("$btn('Cancel', $dialog()).click();");
  await waitFor("!$dialog()");
  await ctl({ sections: false, resetSent: true });

  await searchChecks();
  {
    // 置顶 100 稿 1（Annie 2026-11-07「同意全部推荐-动手」）：第 15 条改、新第 16 条、第 21 条末加一句——一字不差
    const items = await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')); return [...d.querySelectorAll('li')].map(l => l.textContent.replace(/\\s+/g, ' ').trim());");
    const A = "Tickets: rows without a Cfm #, or with a Cfm # under 6 digits, are highlighted in red; you can still tick them. Clicking Send reminder with some of those ticked asks you to skip them (send the rest), fill them in first, or Send anyway. Sent rows move to the bottom.";
    const B = 'A Cfm # with fewer than 6 digits (for example "1" or "TBA") counts as no Cfm #. The scheduled send skips these orders and the daily report lists them as "Cfm # is too short (under 6 digits)". When you send manually, you can still Send anyway; the number goes out as it is. Tour types ticked No Cfm # needed in Settings → Content Studio (such as the two Hogan Upper Antelope tours) are sent without a Cfm #.';
    const C = "If the saved Cfm # has fewer than 6 digits, Overwrite is ticked for you; untick it to keep the saved number.";
    const i = items.indexOf(A);
    // 152 在前面（Order lookup 那条后面）加了一条「Click an order number…」⇒ 这两条各往后挪一位（第 16、17 条）；
    // 产品名标红（2026-11-17）在 sections 那条后面又加一条 ⇒ 再挪一位（第 17、18 条）。
    // G364（2026-11-19）在 Bus Tour / Tickets 那条后面加了 Lunch 那条 ⇒ 再挪一位（第 18、19 条）。
    // G446（2026-12-14）在产品名标红那条后面加了 Pickup time 三选一那条 ⇒ 再挪一位（第 19、20 条）。
    // 2027-01-01 Last Minute Order 那条拆成四条（手动发 / 自动发开着时 / 失败的怎么重发 / shuttle 从不自动发）⇒ 再挪三位（第 22、23 条）。
    check("How to use 第 22 条（Cfm # 号短 + Send anyway）原句", i === 21, JSON.stringify(items[21]));
    check("How to use 第 23 条（号短算没号 / No Cfm # needed）原句", items[22] === B, JSON.stringify(items[22]));
    const LM = [
      "Last Minute Order (Bus Tour only): for orders placed within the cancellation window, or after 6 PM the day before the tour. Send these manually unless a Super Admin has turned on automatic sending. Tick the orders, click Last Minute Order, pick the tour type, then click Send. It uses the Last Minute Order email. An order sent this way counts as already sent for Send tour confirmation, and vice versa.",
      "Only when automatic sending is on, the system checks every hour and sends orders booked after the cutoff on the day before the tour. The last check is at 11:59 PM that day. You still need to send these manually: orders booked after the last check or on the day of the tour, orders the system skipped (for example, no tour type, pickup time or pickup location), and orders that failed to send.",
      "To resend a failed order: open Tour Confirmation Tracking and look for a red Failed under SMS or Email. Fix the phone or email in Rezdy or TripGuru, refresh this page, and make sure the order shows the new one. Then send it again from here with Send anyway ticked.",
      "Shuttle orders are never sent automatically. Last Minute Order does not send to shuttle guests either; use Send tour confirmation for them.",
    ];
    const at = items.indexOf(LM[0]);
    check("How to use Last Minute Order 四条原句连着：手动发在前，自动发只写开着时", at >= 0 && LM.every((t, n) => items[at + n] === t) && !items.some((t) => t.includes("so they stay here")), JSON.stringify(items.slice(at, at + 4)));
    const up = items.find((x) => x.startsWith("↑ Upload confirmation #s")) || "";
    check("How to use 原第 21 条（↑ Upload confirmation #s，现第 25 条）末加 Overwrite 默认勾那句", up.endsWith(C), JSON.stringify(up));
  }
  check("How to use 写了搜索（在选择条里的框、筛表格、勾着的照发、Also on）", await evaluate("return [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')).textContent.replace(/\\s+/g, ' ').includes('Search: in the box next to “N orders selected”, type an order #, guest name, phone, email, agent, agent reference or Cfm # (ours or Rezdy).');"));

  // ── Sync Rezdy 键去掉了（Annie 2026-10-30「不留，彻底删掉」；订单流固定）──
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await sleep(800);
  check("Manifests 页没有 Sync Rezdy 键、没有 Last updated from Rezdy、How to use 不写 Sync Rezdy", await evaluate("return !document.querySelector('[data-rezdy-sync]') && !document.querySelector('[data-rezdy-last]') && ![...document.querySelectorAll('button')].some((b) => (b.getAttribute('aria-label') || '').includes('Sync Rezdy')) && !document.body.textContent.includes('Last updated from Rezdy') && ![...document.querySelectorAll('details')].some((d) => d.textContent.includes('Sync Rezdy'));"));

  // ── 渠道选择器 + View this send（审计 #3 #5，Annie 2026-10-20「改回」；后端 G154 / G164）──
  await ctl({ bulk: false, busTour: {}, resetSent: true, resetCalls: true, sections: false, noBatch: false });
  await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A1`);
  await waitFor("$box('CHD1001')");
  await evaluate("$box('CHD1001').click();");
  await evaluate("$btn('Send tour confirmation', $bar()).click();");
  await waitFor("$dialog() && [...$dialog().querySelectorAll('select, [data-select-menu]')].flatMap((s) => [...s.options]).length > 2");
  check("团确认弹窗有三个渠道键，默认 Both (SMS + Email)，发送键写明渠道", await evaluate("const r = [...$dialog().querySelectorAll('[role=radio]')]; const last = $dialog().lastElementChild; return r.map((x) => x.textContent.trim()).join('|').includes('Both (SMS + Email)') && r.length === 3 && r[0].getAttribute('aria-checked') === 'true' && last.textContent.includes('Send (SMS + Email)');"), await evaluate("return $dialog().textContent;"));
  await evaluate("[...$dialog().querySelectorAll('[role=radio]')].find((x) => x.textContent.includes('SMS Only')).click();");
  check("选 SMS Only：发送键改写 Send (SMS Only)，说明改成 SMS only", await evaluate("return $dialog().lastElementChild.textContent.includes('Send (SMS Only)') && $dialog().textContent.includes('Confirmations go out by SMS only.');"));
  await evaluate("await $pick($dialog().querySelector('[data-group] :is(select,[data-select-menu])'), 'upper_antelope');");
  from = (await mockLog()).length;
  await evaluate("$btn('📱 Send', $dialog().lastElementChild).click();");
  await waitFor("$dialog()?.textContent.includes('order sent')");
  let ch = (await since(from, (e) => e.path === "/api/manifests/send-tour"))[0]?.body;
  check("SMS Only：请求带 send_sms: true、send_email: false", ch && ch.send_sms === true && ch.send_email === false, JSON.stringify(ch));
  check("SMS Only 结果：Email 列写 —、SMS 列 Sent、不算失败；句子写 (SMS only)", await evaluate("const tr = $dialog().querySelector('[data-outcome=\"CHD1001\"]'); const c = [...tr.querySelectorAll('td')].map((x) => x.textContent.trim()); return c[2] === '—' && c[3] === 'Sent' && $dialog().textContent.includes('1 order sent (SMS only).') && $dialog().textContent.includes('Failed0');"), await evaluate("return $dialog().textContent;"));
  check("View this send：链接指向 Send Log 批次（G164 的 groups[0].batch_id）", await evaluate("const a = $dialog().querySelector('a[data-view-send]'); return !!a && a.textContent.includes('View this send') && a.getAttribute('href').startsWith('/send-log?batch=') && a.target === '_blank';"), await evaluate("return [...$dialog().querySelectorAll('a')].map((a) => a.href).join(' ');"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");

  // Email Only（门票）
  await ctl({ resetSent: true, resetCalls: true, seedCfm: true });
  await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
  await waitFor("$box('CHD2001')");
  await evaluate("$box('CHD2001').click();");
  await evaluate("$btn('Send reminder', $bar()).click();");
  await waitFor("$dialog() && !document.querySelector('[role=alert]')");
  check("提醒弹窗：三个渠道键、发送键 Send 1 reminder (SMS + Email)", await evaluate("return $dialog().querySelectorAll('[role=radio]').length === 3 && !!$btn('✉️ Send 1 reminder (SMS + Email)', $dialog());"));
  await evaluate("[...$dialog().querySelectorAll('[role=radio]')].find((x) => x.textContent.includes('Email Only')).click();");
  from = (await mockLog()).length;
  await evaluate("$btn('📧 Send 1 reminder (Email Only)', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('reminder sent')");
  ch = (await since(from, (e) => e.path === "/api/manifests/send-tickets"))[0]?.body;
  check("Email Only：请求带 send_sms: false、send_email: true", ch && ch.send_sms === false && ch.send_email === true, JSON.stringify(ch));
  check("Email Only 结果：列顺序 Email、SMS（Annie 2026-10-23）——Email 列 Sent、SMS 列 —；View this send 链接在", await evaluate("const tr = $dialog().querySelector('[data-outcome=\"CHD2001\"]'); const c = [...tr.querySelectorAll('td')].map((x) => x.textContent.trim()); return c[2] === 'Sent' && c[3] === '—' && !!$dialog().querySelector('a[data-view-send]');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");

  // 旧后端（没有 batch_id）：不显示 View this send、不报错；Both 不带渠道字段（旧行为）
  await ctl({ resetSent: true, resetCalls: true, noBatch: true, seedCfm: true });
  await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
  await waitFor("$box('CHD2001')");
  await evaluate("$box('CHD2001').click();");
  await evaluate("$btn('Send reminder', $bar()).click();");
  await waitFor("$dialog() && !document.querySelector('[role=alert]')");
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send 1 reminder', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('reminder sent')");
  ch = (await since(from, (e) => e.path === "/api/manifests/send-tickets"))[0]?.body;
  check("Both：请求不带 send_sms / send_email（旧行为）", ch && !("send_sms" in ch) && !("send_email" in ch), JSON.stringify(ch));
  check("后端没给 batch_id：不显示 View this send，结果照常", await evaluate("return !$dialog().querySelector('a[data-view-send]') && !$dialog().textContent.includes('View this send') && $dialog().textContent.includes('1 order sent.');"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");
  await ctl({ noBatch: false, resetSent: true, resetCalls: true });

  // ── Show hidden rows（后端 G167，Annie 2026-10-23「动手」；preview R6r4pzqnwbjzHWMSDaTi9f）──
  await ctl({ hiddenMode: "today", sections: false });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor("$box('CHD1001')");
  const hidToggle = "document.querySelector('input[aria-label=\"Show hidden rows\"]')";
  let hbefore = (await mockLog()).length;
  const tabsBefore = await evaluate("return [...document.querySelectorAll('[role=tab]')].map((t) => t.textContent.trim()).join('|');");
  const pillsBefore = await evaluate("return [...document.querySelectorAll('[role=group][aria-label=Group] button:not([data-hidden-pill])')].map((b) => b.textContent.trim()).join('|');");
  check("Show hidden rows：在 Export CSV 旁、默认关；不勾时没有灰色胶囊，请求不带 include_hidden", await evaluate(`const t = ${hidToggle}; const exp = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Export CSV')); return !!t && !t.checked && exp.nextElementSibling.contains(t) && !document.querySelector('[data-hidden-pill]');`) && (await since(0, (e) => e.path === "/api/manifests" && e.query.includes("include_hidden"))).length === 0);
  await evaluate(`${hidToggle}.click();`);
  await waitFor("document.querySelector('[data-hidden-pill]')");
  let hreq = await since(hbefore, (e) => e.path === "/api/manifests");
  check("勾上：请求带 include_hidden=true", hreq.length >= 1 && hreq.every((e) => e.query.includes("include_hidden=true")), JSON.stringify(hreq.map((e) => e.query)));
  check("灰色虚线 Hidden rows 胶囊：灰字 “2 orders · 5 pax”，在团胶囊之后", await evaluate("const b = document.querySelector('[data-hidden-pill]'); return b.textContent.replace(/\\s+/g, ' ').trim() === 'Hidden rows 2 orders · 5 pax' && getComputedStyle(b).borderStyle === 'dashed' && b.previousElementSibling.tagName === 'SPAN' && !b.nextElementSibling;"));
  check("Bus / Tickets 标签和团胶囊的人数不含隐藏行（勾选前后一样）", (await evaluate("return [...document.querySelectorAll('[role=tab]')].map((t) => t.textContent.trim()).join('|');")) === tabsBefore && (await evaluate("return [...document.querySelectorAll('[role=group][aria-label=Group] button:not([data-hidden-pill])')].map((b) => b.textContent.trim()).join('|');")) === pillsBefore);
  check("灰色胶囊上的数字不是蓝色", await evaluate("const n = document.querySelector('[data-hidden-pill] span'); return getComputedStyle(n).color !== 'rgb(0, 102, 255)' && getComputedStyle(n).color !== 'rgb(125, 211, 252)';"));
  await evaluate("document.querySelector('[data-hidden-pill]').click();");
  await waitFor("document.querySelector('[data-hidden-section]')");
  check("点它：只读表，顶部写 For checking only，Why hidden / Group 两列，两行都是 The group is Unmapped", await evaluate("const t = document.querySelector('[data-hidden-section]'); const heads = [...t.querySelectorAll('th')].map((h) => h.textContent.trim()); return t.textContent.includes('For checking only.') && heads.includes('Why hidden') && heads.includes('Group') && t.querySelectorAll('tr[data-hidden-row]').length === 2 && [...t.querySelectorAll('[data-why]')].every((x) => x.textContent === 'The group is Unmapped') && t.textContent.includes('CHD-88041') && t.textContent.includes('PFYF01');"));
  check("只读：没有勾选框、没有 Select all、没有发送条，正常的表不见了", await evaluate("return document.querySelectorAll('[data-hidden-section] input').length === 0 && !document.querySelector('[role=group][aria-label=\"Selected guests\"]') && !document.querySelector('tr[data-row]') && !document.querySelector('[data-hidden-section]').textContent.includes('Select all');"));
  // Export CSV 选着 Hidden rows 时导出这些行
  await evaluate(`
    window.__blob = null; window.__download = null;
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { window.__blob = b; return orig(b); };
    HTMLAnchorElement.prototype.click = function () { window.__download = this.download; };
  `);
  await evaluate("await $export();");
  await sleep(250);
  const hcsv = (await evaluate("return await window.__blob.text();")).replace(/^﻿/, "").split("\r\n");
  check("Export CSV：导出隐藏行，文件名 hidden-rows，首列 Group、末列 Why hidden", (await evaluate("return window.__download;")) === `manifest_${today}_hidden-rows.csv` && hcsv[0].startsWith("Group,") && hcsv[0].endsWith(",Why hidden") && hcsv.length === 3 && hcsv[1].startsWith("CHD,") && hcsv[1].endsWith(",The group is Unmapped"), hcsv.join(" / "));
  // 多天 Show hidden rows：日期段导出带 include_hidden=true，第一列 Tour date，后面同一天隐藏行的列；文件名 <from>_to_<to>_hidden-rows。
  {
    const [yy, mm, dd] = today.split("-").map(Number);
    const plus = (n) => new Date(Date.UTC(yy, mm - 1, dd + n)).toISOString().slice(0, 10);
    const mdy = (ymd) => { const [a, b, c] = ymd.split("-"); return `${b}/${c}/${a}`; };
    await ctl({ hiddenAllDays: true });
    await evaluate("window.__blob = null; window.__download = null; $btn('↓ Export CSV').click();");
    await waitFor("document.querySelector('[data-export-dialog]')");
    check("多天隐藏行：框里说明写 Hidden rows · the columns on screen.", await evaluate("return document.querySelector('[data-export-dialog]').textContent.includes('Hidden rows · the columns on screen.');"));
    await evaluate(`const el = document.querySelector('[data-export-to]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '${plus(2)}'); el.dispatchEvent(new Event('input', { bubbles: true }));`);
    const hb = (await mockLog()).length;
    await evaluate("document.querySelector('[data-export-download]').click();");
    await waitFor("window.__blob");
    const mh = (await evaluate("return await window.__blob.text();")).replace(/^\uFEFF/, "").split("\r\n");
    const hr = await since(hb, (e) => e.path === "/api/manifests/export");
    check("多天隐藏行：一次请求，带 include_hidden=true", hr.length === 1 && q(hr[0]).get("include_hidden") === "true" && q(hr[0]).get("from") === today && q(hr[0]).get("to") === plus(2), JSON.stringify(hr.map((e) => e.query)));
    const hd = [today, plus(1), plus(2)].map(mdy);
    check("多天隐藏行：首列 Tour date、再 Group、末列 Why hidden；三天各 2 行、按日期排", mh[0].startsWith("Tour date,Group,") && mh[0].endsWith(",Why hidden") && mh.length === 7 && mh.slice(1).map((l) => l.slice(0, 10)).join() === [hd[0], hd[0], hd[1], hd[1], hd[2], hd[2]].join() && mh.slice(1).every((l) => l.includes(",CHD,") && l.endsWith(",The group is Unmapped")), mh.join(" / "));
    check("多天隐藏行：文件名 manifest_<from>_to_<to>_hidden-rows.csv", (await evaluate("return window.__download;")) === `manifest_${today}_to_${plus(2)}_hidden-rows.csv`, await evaluate("return window.__download;"));
    await ctl({ hiddenAllDays: false });
  }
  // 换标签：隐藏行跨标签，同一份
  await evaluate("[...document.querySelectorAll('[role=tab]')][1].click();");
  await waitFor("document.querySelector('tr[data-row]') || document.body.textContent.includes('No live')");
  check("换到 Tickets：回到正常表，灰色胶囊还在、数字一样（隐藏行不分标签）", await evaluate("const b = document.querySelector('[data-hidden-pill]'); return !!b && b.textContent.replace(/\\s+/g, ' ').trim() === 'Hidden rows 2 orders · 5 pax' && !document.querySelector('[data-hidden-section]');"));
  await evaluate("[...document.querySelectorAll('[role=tab]')][0].click();");
  await waitFor("$box('CHD1001')");
  await evaluate("document.querySelector('[data-hidden-pill]').click();");
  await waitFor("document.querySelector('[data-hidden-section]')");
  await evaluate("[...document.querySelectorAll('[role=group][aria-label=Group] button:not([data-hidden-pill])')][0].click();");
  await waitFor("$box('CHD1001') || document.querySelector('tr[data-row]')");
  check("点回团胶囊：正常的表和勾选框回来，隐藏表收起", await evaluate("return !document.querySelector('[data-hidden-section]') && !!document.querySelector('tr[data-row] input[type=checkbox]');"));
  // 取消勾选
  hbefore = (await mockLog()).length;
  await evaluate("document.querySelector('[data-hidden-pill]').click();");
  await waitFor("document.querySelector('[data-hidden-section]')");
  await evaluate(`${hidToggle}.click();`);
  await waitFor("!document.querySelector('[data-hidden-pill]') && !document.querySelector('[data-hidden-section]')");
  // 灰色胶囊一取消勾选就拿掉（不等新数据），请求这时可能还在去 mock 的路上：等它到了再看（最多 5 秒），不然偶发 → []。
  for (let end = Date.now() + 5000; ; await sleep(100)) {
    hreq = await since(hbefore, (e) => e.path === "/api/manifests");
    if (hreq.length || Date.now() > end) break;
  }
  check("取消勾选：灰色胶囊和隐藏表都没了，回到正常表，请求不再带 include_hidden", !!(await evaluate("return !!document.querySelector('tr[data-row]');")) && hreq.length >= 1 && hreq.every((e) => !e.query.includes("include_hidden")), JSON.stringify(hreq.map((e) => e.query)));
  // 以后的样子：Fees 和边界行
  await ctl({ hiddenMode: "future" });
  await evaluate(`${hidToggle}.click();`);
  await waitFor("document.querySelector('[data-hidden-pill]')?.textContent.includes('4 orders')");
  await evaluate("document.querySelector('[data-hidden-pill]').click();");
  await waitFor("document.querySelector('[data-hidden-section]')");
  check("边界行（组是运营类目、产品被标成非运营类目）：Why hidden 照后端原话，黄底标签单独标出；Fees 组也在", await evaluate("const t = document.querySelector('[data-hidden-section]'); const e = t.querySelector('[data-why=product_category_in_operational_group]'); return t.querySelectorAll('tr[data-hidden-row]').length === 4 && !!e && e.textContent.startsWith('The product is in a non-operational category') && getComputedStyle(e).backgroundColor === 'rgb(255, 244, 220)' && t.textContent.includes('Fees') && t.textContent.includes('The group is a custom category');"));
  // 没有隐藏行
  await ctl({ hiddenMode: "none" });
  await evaluate(`${hidToggle}.click();`);
  await waitFor(`!${hidToggle}.checked`);
  await evaluate(`${hidToggle}.click();`);
  // 等新的一份数据画完：「没有隐藏行」那句出来、上一份的灰色胶囊也拿掉了（两步之间有一瞬间，不然偶发失败）
  await waitFor("document.querySelector('[data-no-hidden]') && !document.querySelector('[data-hidden-pill]')");
  check("这一天没有隐藏行：开关仍在，勾上后没有灰色胶囊，写 “No hidden rows on this day.”", await evaluate("return !document.querySelector('[data-hidden-pill]') && document.querySelector('[data-no-hidden]').textContent === 'No hidden rows on this day.';"), await evaluate("return JSON.stringify({pill: document.querySelector('[data-hidden-pill]')?.textContent || null, none: document.querySelector('[data-no-hidden]')?.textContent || null});"));
  check("How to use 写了 Show hidden rows 那句", await evaluate("const d = [...document.querySelectorAll('details')].find((x) => x.textContent.includes('How to use — Manifests')); return d.textContent.includes('Show hidden rows (next to Export CSV): shows the orders this page normally keeps out') && d.textContent.includes('they cannot be selected or sent');"));
  await evaluate(`${hidToggle}.click();`);
  await ctl({ hiddenMode: "today" });

  // ── partner（CCL）按勾显示（后端 G177 P2 bb3b7d84）：只勾 manifests.view 时只看，不请求写接口 ──
  await ctl({ partner: true, partnerCodes: ["manifests.view"] });
  for (const t of ["bus", "tickets"]) {
    const before = (await mockLog()).length;
    await goto(`${APP}/manifests?date=${today}&tab=${t}`);
    const shown = await waitFor("document.querySelector('table tbody tr')", 60000);
    await sleep(1500);
    const reqs = (await mockLog()).slice(before);
    const writes = reqs.filter((r) => r.method !== "GET" && !r.path.startsWith("/api/user-prefs/")).map((r) => `${r.method} ${r.path}`);
    check(`partner ${t}：名单照常显示`, shown && (await evaluate("return !document.querySelector('[data-no-access]');")));
    check(`partner ${t}：一次写请求都没有（Sync Rezdy / 发送 / Cfm #）`, writes.length === 0, JSON.stringify(writes));
    check(
      `partner ${t}：没有发送条、勾选框、Upload confirmation #s、Sync Rezdy、How to use`,
      await evaluate(`
        const vis = (e) => e && e.offsetParent !== null;
        const texts = [...document.querySelectorAll('main button')].filter(vis).map((b) => b.textContent.trim());
        const bad = ['Send', 'Last Minute', 'Upload confirmation', 'Sync Rezdy', 'Select all unsent'].filter((x) => texts.some((y) => y.startsWith(x) || y.includes(x)));
        const boxes = [...document.querySelectorAll('main table input[type=checkbox]')].filter(vis).length;
        const howto = [...document.querySelectorAll('details')].some((d) => d.textContent.includes('How to use — Manifests'));
        return (bad.length === 0 && boxes === 0 && !howto) || JSON.stringify({ bad, boxes, howto });
      `) === true,
      await evaluate("return JSON.stringify([...document.querySelectorAll('main button')].filter((b) => b.offsetParent !== null).map((b) => b.textContent.trim()));"),
    );
    // 只能看（Annie 2026-10-27「合作方只能看manifest和订单，不能改或者选任何功能，比如加colum之类的」）：
    // Columns、Export CSV、Show hidden rows 都不出，表头不能拖。
    check(`partner ${t}：没有 Columns、Export CSV、Show hidden rows`, await evaluate("const vis = (e) => e && e.offsetParent !== null; const texts = [...document.querySelectorAll('main button')].filter(vis).map((b) => b.textContent); return !texts.some((x) => x.includes('Columns') || x.includes('Export CSV')) && !vis(document.querySelector('input[aria-label=\"Show hidden rows\"]'));"));
    check(`partner ${t}：表头不能拖`, await evaluate("const ths = [...document.querySelectorAll('main table thead th[data-col]')]; return ths.length > 0 && ths.every((th) => th.getAttribute('draggable') !== 'true');"));
  }
  // Cfm # 格子：只读，点了改了也不存。
  const cfm = "document.querySelector('main table input[type=text][aria-label^=\"Cfm #\"]')";
  if (await evaluate(`return !!${cfm};`)) {
    const before = (await mockLog()).length;
    check("partner：Cfm # 格子只读", await evaluate(`return ${cfm}.readOnly;`));
    await evaluate(`const i = ${cfm}; i.focus(); i.blur();`);
    await sleep(500);
    check("partner：Cfm # 失焦也不存", (await mockLog()).slice(before).every((r) => r.method === "GET"));
  }

  // partner 勾了 manifests.edit + manifests.send + broadcast.send：也只能看（Annie 2026-10-27）——上传、Sync、Cfm #、How to use 都没有；
  // 发送一律没有（Annie「发送只能是我们内部员工发送」）：没有团确认 / 提醒 / Last Minute / Send message，也没有勾选框。
  // Sync Rezdy 只有图标没有字：按 aria-label 认。
  const visibleButtons = "return JSON.stringify([...document.querySelectorAll('main button')].filter((b) => b.offsetParent !== null).map((b) => b.textContent.trim() || b.getAttribute('aria-label') || ''));";
  await ctl({ partnerCodes: ["manifests.view", "manifests.edit", "manifests.send", "broadcast.send"] });
  for (const t of ["bus", "tickets"]) {
    const before = (await mockLog()).length;
    await goto(`${APP}/manifests?date=${today}&tab=${t}`);
    await waitFor("document.querySelector('table tbody tr')", 60000);
    await sleep(1500);
    const writes = (await mockLog()).slice(before).filter((r) => r.method !== "GET" && !r.path.startsWith("/api/user-prefs/"));
    check(`partner 勾 edit + send ${t}：打开时不自己发写请求`, writes.length === 0, JSON.stringify(writes));
    const texts = JSON.parse(await evaluate(visibleButtons));
    const has = (x) => texts.some((y) => y.includes(x));
    check(`partner 勾 edit ${t}：也没有 Upload confirmation #s / Sync Rezdy / Columns / Export CSV`, !["Upload confirmation", "Sync Rezdy", "Columns", "Export CSV"].some(has), JSON.stringify(texts));
    check(
      `partner 勾了发送 ${t}：也没有 Send tour confirmation / Send reminder / Last Minute / Send message / Select all unsent`,
      !["Send tour confirmation", "Send reminder", "Last Minute", "Send message", "Select all unsent"].some(has),
      JSON.stringify(texts),
    );
    check(`partner 勾了发送 ${t}：没有勾选框`, await evaluate("return ![...document.querySelectorAll('main table input[type=checkbox]')].some((e) => e.offsetParent !== null);"));
    check(`partner 勾 edit ${t}：也没有 How to use`, await evaluate("return ![...document.querySelectorAll('details')].some((d) => d.textContent.includes('How to use — Manifests'));"));
  }
  if (await evaluate(`return !!${cfm};`)) {
    check("partner 勾 manifests.edit：Cfm # 格子照样只读", await evaluate(`return ${cfm}.readOnly;`));
  }

  // partner 只勾 broadcast.send（没勾 manifests.edit）：什么都不能发、不能改——没有发送条、勾选、上传、Sync，Cfm # 只读。
  await ctl({ partnerCodes: ["manifests.view", "broadcast.send"] });
  await goto(`${APP}/manifests?date=${today}&tab=tickets`);
  await waitFor("document.querySelector('table tbody tr')", 60000);
  await sleep(1500);
  {
    const texts = JSON.parse(await evaluate(visibleButtons));
    const has = (x) => texts.some((y) => y.includes(x));
    check(
      "partner 只勾 broadcast.send：没有 Send message / Send reminder / Upload / Sync",
      !["Send message", "Send reminder", "Upload confirmation", "Sync Rezdy"].some(has),
      JSON.stringify(texts),
    );
    check("partner 只勾 broadcast.send：没有勾选框", await evaluate("return ![...document.querySelectorAll('main table input[type=checkbox]')].some((e) => e.offsetParent !== null);"));
    if (await evaluate(`return !!${cfm};`)) check("partner 只勾 broadcast.send：Cfm # 只读", await evaluate(`return ${cfm}.readOnly;`));
  }
  await ctl({ partner: false, partnerCodes: null });

  // ── 员工也按勾（Annie 2026-10-30 置顶 10c）：manifests.edit 管上传 / Sync / Cfm #，manifests.send 管团确认，broadcast.send 管 Send message；
  //    Super Admin 一项没勾也全有 ──
  for (const [label, opts, want] of [
    ["员工只勾 manifests.view", { staffPerms: ["manifests.view"] }, { edit: false, confirm: false, message: false }],
    ["员工勾 manifests.edit", { staffPerms: ["manifests.view", "manifests.edit"] }, { edit: true, confirm: false, message: false }],
    ["员工勾 edit + manifests.send + broadcast.send", { staffPerms: ["manifests.view", "manifests.edit", "manifests.send", "broadcast.send"] }, { edit: true, confirm: true, message: true }],
    ["Super Admin（一项都没勾）", { staffPerms: null, superAdmin: true }, { edit: true, confirm: true, message: true }],
  ]) {
    await ctl({ staffPerms: null, superAdmin: false, ...opts });
    await goto(`${APP}/manifests?date=${today}&tab=bus`);
    await waitFor("document.querySelector('table tbody tr')", 60000);
    await sleep(1500);
    const texts = JSON.parse(await evaluate(visibleButtons));
    const has = (x) => texts.some((y) => (y || "").includes(x));
    const cfmRO = await evaluate(`const c = ${cfm}; return c ? c.readOnly : null;`);
    const got = {
      edit: has("Upload confirmation") && cfmRO !== true,
      confirm: has("Last Minute"),
      message: has("Send message"),
    };
    check(`${label}：Manifests 编辑 ${want.edit ? "有" : "没有"}、团确认 ${want.confirm ? "有" : "没有"}、Send message ${want.message ? "有" : "没有"}`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify({ got, texts }));
  }
  await ctl({ staffPerms: null, superAdmin: false });

  // ── 题 8：没勾 See prices, agent & commission（orders.money_view）⇒ 金额 / 代理商整列不出，Columns 里也没有 Money 组和 Agent；
  //    CHD 标签的 Amount / Order total / Paid / Due 不出，Due≠0 不标淡红。mock 照样给数据（= 旧后端），看前端自己藏。勾了 / Super Admin 照旧 ──
  await ctl({ adminFee: true });
  for (const [label, opts, see] of [
    ["员工没勾 orders.money_view", { staffPerms: ["manifests.view", "manifests.edit"] }, false],
    ["员工勾了 orders.money_view", { staffPerms: ["manifests.view", "manifests.edit", "orders.money_view"] }, true],
    ["Super Admin（一项都没勾）", { staffPerms: null, superAdmin: true }, true],
  ]) {
    await ctl({ staffPerms: null, superAdmin: false, ...opts });
    await goto(`${APP}/manifests?date=${today}&tab=bus`);
    await waitFor("document.querySelector('table tbody tr')", 60000);
    await helpers();
    await sleep(800);
    await evaluate("$btn('☰ Columns').click();");
    await waitFor("$dialog()");
    const pick = await evaluate("const s = [...$dialog().querySelectorAll('section')].map(x => x.getAttribute('aria-label')); const t = $dialog().textContent; return { money: s.includes('Money'), total: t.includes('Order total') };");
    check(`${label}：Bus Tour 的 ☰ Columns ${see ? "有" : "没有"} Money 组（Order total）`, pick.money === see && pick.total === see, JSON.stringify(pick));
    await goto(`${APP}/manifests?tab=admin_fee`);
    await waitFor("document.querySelector('tr[data-row^=\"CHD-88057\"]')", 60000);
    await sleep(500);
    const fee = await evaluate("const h = [...document.querySelectorAll('thead th')].map(th => th.textContent.trim()); const r = document.querySelector('tr[data-row^=\"CHD-88057\"]'); return { money: ['Paid', 'Due', 'Amount (this item)', 'Order total', 'Agent'].filter(x => h.includes(x)).length, red: getComputedStyle(r).backgroundColor === 'rgb(253, 236, 235)', cells: r.children.length === h.length, viator: document.querySelector('tbody').textContent.includes('Viator'), note: document.body.textContent.includes('need admin access') };");
    check(`${label}：CHD 标签 ${see ? "有" : "没有"} Amount / Order total / Paid / Due / Agent 列、Due≠0 ${see ? "" : "不"}标淡红，没有「need admin access」`, (see ? fee.money === 5 && fee.red && fee.viator : fee.money === 0 && !fee.red && !fee.viator) && fee.cells && !fee.note, JSON.stringify(fee));
  }
  await ctl({ staffPerms: null, superAdmin: false, adminFee: false });

  // ── 手机版（Annie 2026-11-01 手机版规则）：Columns / Export / Show hidden / Upload 收进 ⋯；Legacy 黄框一行 + More；发送条一行 ──
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await sleep(500);
  check("手机：Columns 不在工具条上，有 ⋯", await evaluate("const vis = (e) => !!e && e.getBoundingClientRect().height > 0; const c = [...document.querySelectorAll('button')].filter(b => b.textContent.trim() === '☰ Columns'); return c.every(b => !vis(b)) && vis(document.querySelector('[data-phone-more]'));"));
  await evaluate("document.querySelector('[data-phone-more]').click();");
  await sleep(200);
  check("手机：点 ⋯ 出 Columns / Export CSV / Upload", await evaluate("const m = document.querySelector('[data-phone-more-menu]'); return !!m && ['☰ Columns', '↓ Export CSV', 'Show hidden rows', 'Upload confirmation'].every(t => m.textContent.includes(t));"));
  await evaluate("document.querySelector('[data-phone-more]').click();");
  check("手机：Legacy 黄框只占一行，有 More", await evaluate("const o = document.querySelector('[data-phone-oneline]'); return !!o && o.getBoundingClientRect().height < 34 && o.textContent.includes('More');"));
  check("手机：发送条一行", await evaluate("const g = document.querySelector('[aria-label=\"Selected guests\"]'); return !!g && g.getBoundingClientRect().height < 56;"));
  // 13（Annie 2026-11-23「13 动手」）：手机发送浮条只露几位几人 + 主发送键，Last Minute Order / Send message / Clear 收进条里的 ⋯（往上开）；整页不晃。
  await evaluate("[...document.querySelectorAll('tbody tr input[type=checkbox]')].slice(0, 2).forEach((b) => b.click());");
  await sleep(300);
  {
    const bar = await evaluate("const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; const g = document.querySelector('[data-selected-bar]'); const r = g.getBoundingClientRect(); const shown = [...g.querySelectorAll('button')].filter(vis).map(b => b.getAttribute('aria-label') || b.textContent.trim()); const inside = [...g.querySelectorAll('button')].filter(vis).every(b => { const q = b.getBoundingClientRect(); return q.left >= r.left - 1 && q.right <= r.right + 1; }); const c = g.querySelector('span'); return { fixed: getComputedStyle(g).position, h: Math.round(r.height), right: Math.round(r.right), shown, inside, count: c.innerText.trim(), cut: c.scrollWidth > c.clientWidth + 1 || c.getBoundingClientRect().height > 34 };");
    check("13 手机：发送浮条写全「2 orders · 6 pax」（手机不写 selected，字小一号，放不下就折成两行、不被截），只露「Send tour confirmation」和 ⋯（More send actions），Last Minute Order / Send message / Clear 不在条上；露出的键都在条里、不被挡", bar.count === "2 orders · 6 pax" && !bar.cut && bar.fixed === "fixed" && bar.h < 56 && bar.right <= 390 && bar.inside && JSON.stringify(bar.shown) === JSON.stringify(["Send tour confirmation", "More send actions"]), JSON.stringify(bar));
    await evaluate("document.querySelector('[data-selected-bar] [data-phone-more]').click();");
    await sleep(200);
    const menu = await evaluate("const g = document.querySelector('[data-selected-bar]'); const m = g.querySelector('[data-phone-more-menu]'); if (!m) return null; const r = m.getBoundingClientRect(); return { items: [...m.querySelectorAll('button')].map(b => b.textContent.trim()), top: Math.round(r.top), bottom: Math.round(r.bottom), moreTop: Math.round(g.querySelector('[data-phone-more]').getBoundingClientRect().top), vh: innerHeight };");
    check("13 手机：点条里的 ⋯ 往上开，出 Last Minute Order / Send message / Clear，整个菜单在屏幕里", !!menu && JSON.stringify(menu.items) === JSON.stringify(["Last Minute Order", "Send message", "Clear"]) && menu.top >= 0 && menu.bottom <= menu.moreTop + 1, JSON.stringify(menu));
    check("13 手机 390px：勾了行、开着菜单，整页不左右晃", await evaluate("return document.documentElement.scrollWidth <= window.innerWidth + 1;"));
    await evaluate("[...document.querySelectorAll('[data-selected-bar] [data-phone-more-menu] button')].find(b => b.textContent.trim() === 'Clear').click();");
    await sleep(200);
    check("13 手机：菜单里的 Clear 照样清掉勾选（浮条收起）", await evaluate("return [...document.querySelectorAll('tbody tr input[type=checkbox]')].every(b => !b.checked) && document.querySelector('[data-selected-bar]').getBoundingClientRect().height === 0;"));
  }
  await openPage(`${APP}/manifests?date=${today}&tab=tickets`);
  await sleep(500);
  check("13 手机：门票页缺 Cfm # 的黄字只占一行，有 More", await evaluate("const p = [...document.querySelectorAll('p')].find(x => x.textContent.includes('Orders without a Cfm #')); const o = p?.querySelector('[data-phone-oneline]'); return !!o && o.getBoundingClientRect().height < 34 && o.textContent.includes('More');"), await evaluate("return [...document.querySelectorAll('p')].find(x => x.textContent.includes('Orders without a Cfm #'))?.outerHTML ?? 'no hint';"));
  check("13 手机 390px：门票页整页不左右晃", await evaluate("return document.documentElement.scrollWidth <= window.innerWidth + 1;"));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(300);
  {
    const d = await evaluate("const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; const p = [...document.querySelectorAll('p')].find(x => x.textContent.includes('Orders without a Cfm #')); const o = p?.querySelector('[data-phone-oneline]'); return { hint: !!p && p.getBoundingClientRect().height > 0, more: !!o && [...o.querySelectorAll('button')].some(vis) };");
    check("13 电脑：门票页黄字照旧整句、没有 More", d.hint && !d.more, JSON.stringify(d));
  }
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await sleep(500);
  await evaluate("[...document.querySelectorAll('tbody tr input[type=checkbox]')].slice(0, 2).forEach((b) => b.click());");
  await sleep(300);
  {
    const d = await evaluate("const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; const g = document.querySelector('[data-selected-bar]'); return { pos: getComputedStyle(g).position, shown: [...g.querySelectorAll('button')].filter(vis).map(b => b.getAttribute('aria-label') || b.textContent.trim()) };");
    check("13 电脑：发送条照旧在表上方、四个键都在条上（Send tour confirmation / Last Minute Order / Send message / Clear），没有 ⋯", d.pos === "static" && JSON.stringify(d.shown) === JSON.stringify(["Send tour confirmation", "Last Minute Order", "Send message", "Clear"]), JSON.stringify(d));
  }
  await evaluate("[...document.querySelectorAll('tbody tr input[type=checkbox]')].filter(b => b.checked).forEach((b) => b.click());");
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await sleep(500);
  check("电脑：Columns 照旧在工具条上，没有 ⋯", await evaluate("const vis = (e) => !!e && e.getBoundingClientRect().height > 0; return [...document.querySelectorAll('button')].some(b => b.textContent.trim() === '☰ Columns' && vis(b)) && !vis(document.querySelector('[data-phone-more]'));"));

  // ── 置顶 51 B：?row= 标黄、滚到、预勾能发的行、用过去掉；tick=0 只标黄 ──
  await ctl({ role: "staff", staffPerms: null, partnerCodes: null, prefs: { bus: null, tickets: null }, seedCfm: true });
  {
    const rk = `CHD2001|TIX01|${today}`;
    const from0 = (await mockLog()).length;
    await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope&row=${encodeURIComponent(rk)}`);
    await waitFor("$box('CHD2001')?.checked", 20000);
    check("?row=：那一行标黄、勾上，发送条写 1 order selected", await evaluate("const tr = $box('CHD2001').closest('tr'); return tr.hasAttribute('data-highlight') && tr.className.includes('bg-[#fff3cd]') && $box('CHD2001').checked && $bar().textContent.includes('1 order selected');"), await evaluate("return $bar()?.textContent;"));
    check("用过就从网址去掉 row（刷新不再勾一次），date / tab / pill 留着", await evaluate("const u = new URL(location.href); return !u.searchParams.has('row') && u.searchParams.get('pill') === 't:antelope';"));
    check("预勾不会自动发（没有发送请求）", !(await since(from0, (e) => e.path === "/api/manifests/send-tickets")).length);
    await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope&row=${encodeURIComponent(rk)}&tick=0`);
    await waitFor("$box('CHD2001')?.closest('tr').hasAttribute('data-highlight')", 20000);
    await sleep(500);
    check("How to use 写了 Open in Main manifest 那句", await evaluate("const t = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')).textContent; return t.includes('Open in Main manifest → opens the order on Main manifest, highlighted and ticked') && t.includes('Nothing is sent until you press Send.');"));
    check("tick=0（On Hold）：只标黄、不勾", await evaluate("return !$box('CHD2001').checked && !new URL(location.href).searchParams.has('tick');"));
  }
  await waiverChecks();
  await orderLinkChecks();
  await notesChecks();
  await staffNoteManifestChecks();
  await sessionChecks();
  await relayTourChecks();
  await redProductChecks();
  await busViewChecks();
  await guestLunchChecks();
  await noLunchChecks();
  await g405ColumnChecks();
  await unsentChecks();
  await searchHiddenChecks();

  // ── 未登录：跳 ops 自己的登录页带 next ──
  await ctl({ fail401: true });
  await goto(`${APP}/manifests?date=${today}&tab=tickets`);
  await waitFor("location.pathname === '/auth/login'", 8000);
  check("未登录跳登录页带 next（站内路径）", (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=${encodeURIComponent("/manifests?date=")}`), await evaluate("return location.href;"));
  await ctl({ fail401: false });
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

// ── 产品名标红（Annie 2026-11-17「产品标红同意全部推荐。动手」；preview Ksg4SKsz4RxtriyNK37xri）：
//    后端 product_differs = true ⇒ Product 格整个深红字 #a32d2d，title 写这一节大多数产品；前端不自己比。──
// G380 未发新单提醒（Annie 2026-11-23 8 题；后端 1e 合同 manifests-unsent-2026-11-24.md）。
async function unsentChecks() {
  // G380 B+C（Annie 2026-11-24「只需要显示未来几天，每天有几单…只显示总数，点进去就可以进到那一天的页面」「动手」；
  // preview QPjDQxqRiDcsZg331EbbZr）：红框只写总数 + 有新单的日子「Thu Nov 26 (1)」，不逐单列；当前日加粗不能点；
  // 点别的日子去那天、这个标签第一张新单的团，不勾选；标签红点只看正在看的那天。分标签算（Bus / Tickets 各算各的）。
  const isUnsent = (e) => e.path === "/api/manifests/unsent";
  const DAY = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
  const lab = (ymd) => { const [y, m, d] = ymd.split("-").map(Number); return DAY.format(new Date(Date.UTC(y, m - 1, d))).replace(",", ""); };
  const [D1, D2, D3] = [1, 2, 3].map((n) => shiftYmd(today, n));
  const shownAlert = `([...document.querySelectorAll('[data-unsent-alert]')].find(e => e.offsetParent) || null)`;
  const readAlert = `(() => { const a = ${shownAlert}; if (!a) return null; return { kind: a.dataset.unsentAlert, n: a.querySelector('[data-unsent-count]')?.textContent, days: [...a.querySelectorAll('[data-unsent-day]')].map(e => ({ d: e.dataset.unsentDay, t: e.textContent.trim(), here: e.hasAttribute('data-here'), btn: e.tagName === 'BUTTON', ul: getComputedStyle(e).textDecorationLine, w: getComputedStyle(e).fontWeight })), orders: a.querySelectorAll('[data-unsent-order]').length, inBar: !!a.closest('[data-selected-bar]'), text: a.textContent }; })()`;
  const dots = "return [...document.querySelectorAll('[role=tab]')].filter(t => t.querySelector('[data-unsent-tab-dot]')).map(t => t.textContent.trim().split(' ')[0]);";
  const ticked = "return document.querySelectorAll('tbody input[type=checkbox]:checked').length;";

  // 0 单：什么都不出，胶囊不变红、标签没红点；打开页面读一次接口。
  await ctl({ unsent: 0, unsentList: null, unsent403: false, unsentFuture: false });
  let from = (await mockLog()).length;
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await sleep(600);
  check("G380 0 单：没有红框", await evaluate(`return !${shownAlert};`));
  check("G380 0 单：没有红胶囊、没有标签红点", await evaluate("return !document.querySelector('[data-unsent-pill]') && !document.querySelector('[data-unsent-tab-dot]');"));
  check("G380 打开页面读一次 GET /api/manifests/unsent（不带参数）", (await since(from, isUnsent)).length >= 1 && (await since(from, isUnsent)).every((e) => !e.query));

  // 1 单（D2 的 Bus · Grand Canyon West），停在 D1 · Bus · Antelope Bus Tour。
  await ctl({ unsentFuture: true, unsentList: [["CHD1003", "bus", "g:7", 2]] });
  await openPage(`${APP}/manifests?date=${D1}&tab=bus&pill=g:3`);
  await waitFor(shownAlert, 8000);
  let al = await evaluate(`return ${readAlert};`);
  check("G380 1 单也只出日期：红数字 1 + 「日期 (1)」，不逐单列单号", al?.n === "1" && al.orders === 0 && al.days.length === 1 && al.days[0].t === `${lab(D2)} (1)`, JSON.stringify(al));
  check("G380 写「⚠ New orders not sent」", al?.text.startsWith("⚠ New orders not sent"), al?.text);
  check("G380 电脑上红框在勾选条里", al?.inBar, JSON.stringify(al));
  check("G380 别的日子：带下划线、可以点", al?.days[0].btn && /underline/.test(al.days[0].ul) && !al.days[0].here, JSON.stringify(al?.days));
  check("G380 标签红点只看当天：D1 没有新单 ⇒ 两个标签都没红点、没有红胶囊", (await evaluate(dots)).length === 0 && !(await evaluate("return !!document.querySelector('[data-unsent-pill]');")));
  const bg = await evaluate("const c = document.querySelector('[data-unsent-count]'); return getComputedStyle(c).backgroundColor;");
  check("G380 红数字气泡 #dc3545", /220, 53, 69/.test(bg), bg);
  from = (await mockLog()).length;
  await evaluate(`${shownAlert}.querySelector('button[data-unsent-day]').click();`);
  await waitFor(`new URLSearchParams(location.search).get('date') === '${D2}' && $pills().find(p => p.on)?.text.startsWith('Grand Canyon West') && $box('CHD1003')`, 8000);
  const after = await evaluate(`return { date: new URLSearchParams(location.search).get('date'), pill: $pills().find(p => p.on)?.text, ticked: document.querySelectorAll('tbody input[type=checkbox]:checked').length, hl: !!document.querySelector('tr[data-highlight]'), red: [...document.querySelectorAll('[data-unsent-pill]')].map(b => b.textContent.trim()) };`);
  check("G380 点日期：跳到那天、那张新单的团（Grand Canyon West），不勾选、不标黄", after.date === D2 && after.pill?.startsWith("Grand Canyon West") && after.ticked === 0 && !after.hl, JSON.stringify(after));
  check("G380 到了那天：那颗胶囊是红的", after.red.length === 1 && after.red[0].startsWith("Grand Canyon West"), JSON.stringify(after.red));
  check("G380 换日期后再读一次接口", (await since(from, isUnsent)).length >= 1);
  al = await evaluate(`return ${readAlert};`);
  check("G380 正在看的那一天：加粗、没有下划线、不能点", al?.days.length === 1 && al.days[0].here && !al.days[0].btn && !/underline/.test(al.days[0].ul) && Number(al.days[0].w) >= 700, JSON.stringify(al?.days));
  check("G380 D2 标签红点：只有 Bus Tour", JSON.stringify(await evaluate(dots)) === JSON.stringify(["Bus"]), JSON.stringify(await evaluate(dots)));

  // 多单（分三天、两个标签）：Bus = D1 1 张、D2 1 张、D3 2 张 ⇒ 4；Tickets = D1 1 张、D3 1 张 ⇒ 2。
  await ctl({ unsentList: [["CHD1003", "bus", "g:7", 1], ["CHD2001", "tickets", "t:antelope", 1], ["CHD1004", "bus", "g:none", 2], ["CHD1001", "bus", "g:3", 3], ["CHD1003", "bus", "g:7", 3], ["CHD2002", "tickets", "t:none", 3]] });
  await openPage(`${APP}/manifests?date=${D1}&tab=bus&pill=g:3`);
  await waitFor(`${shownAlert}?.querySelectorAll('[data-unsent-day]').length === 3`, 8000);
  al = await evaluate(`return ${readAlert};`);
  check("G380 Bus：红数字 4、三天「(1) · (1) · (2)」按日期排", al?.n === "4" && JSON.stringify(al.days.map((x) => x.t)) === JSON.stringify([`${lab(D1)} (1)`, `${lab(D2)} (1)`, `${lab(D3)} (2)`]), JSON.stringify(al));
  check("G380 Bus：当前日 D1 加粗不能点，D2 / D3 可以点", al?.days[0].here && !al.days[0].btn && al.days[1].btn && al.days[2].btn, JSON.stringify(al?.days));
  check("G380 Bus：日期之间用「·」隔开", al?.text.includes(`${lab(D1)} (1)·${lab(D2)} (1)·${lab(D3)} (2)`), al?.text);
  check("G380 D1 两个标签都有红点（Bus 有 Grand Canyon West、Tickets 有 Antelope Canyon）", JSON.stringify(await evaluate(dots)) === JSON.stringify(["Bus", "Tickets"]), JSON.stringify(await evaluate(dots)));
  const rowOk = await evaluate("const t = (x) => { const r = $btn(x, $bar()).getBoundingClientRect(); return (r.top + r.bottom) / 2; }; return Math.abs(t('Send tour confirmation') - t('Clear')) <= 1 && Math.abs(t('Clear') - t('Send message')) <= 1;");
  check("G380 三天（电脑 1440）：Send tour confirmation / Send message / Clear 还在同一行", rowOk);
  await evaluate(`[...${shownAlert}.querySelectorAll('button[data-unsent-day]')].find(b => b.dataset.unsentDay === '${D3}').click();`);
  await waitFor(`new URLSearchParams(location.search).get('date') === '${D3}' && $pills().find(p => p.on)?.text.startsWith('Antelope Bus Tour') && $box('CHD1001')`, 8000);
  const d3 = await evaluate(`return { pill: $pills().find(p => p.on)?.text, tab: document.querySelector('[role=tab][aria-selected=true]')?.textContent, n: document.querySelectorAll('tbody input[type=checkbox]:checked').length, red: document.querySelectorAll('[data-unsent-pill]').length };`);
  check("G380 点 D3：Bus 标签不变，开那天 Bus 第一张新单（CHD1001）的团 Antelope Bus Tour，不勾选", d3.tab?.startsWith("Bus") && d3.pill?.startsWith("Antelope Bus Tour") && d3.n === 0 && d3.red === 2, JSON.stringify(d3));
  check("G380 D3 两个标签都有红点", JSON.stringify(await evaluate(dots)) === JSON.stringify(["Bus", "Tickets"]));
  await openPage(`${APP}/manifests?date=${D2}&tab=bus`);
  await waitFor(shownAlert, 8000);
  check("G380 D2 只有 Bus 红点（Tickets 那天没有新单）", JSON.stringify(await evaluate(dots)) === JSON.stringify(["Bus"]), JSON.stringify(await evaluate(dots)));
  await openPage(`${APP}/manifests?date=${D1}&tab=tickets`);
  await waitFor(shownAlert, 8000);
  al = await evaluate(`return ${readAlert};`);
  check("G380 分标签：Tickets 红数字 2、只列 D1 (1) · D3 (1)", al?.n === "2" && JSON.stringify(al.days.map((x) => x.t)) === JSON.stringify([`${lab(D1)} (1)`, `${lab(D3)} (1)`]), JSON.stringify(al));
  await evaluate(`[...${shownAlert}.querySelectorAll('button[data-unsent-day]')].find(b => b.dataset.unsentDay === '${D3}').click();`);
  await waitFor(`new URLSearchParams(location.search).get('date') === '${D3}' && $box('CHD2002')`, 8000);
  const t3 = await evaluate(`return { pill: $pills().find(p => p.on)?.text, tab: document.querySelector('[role=tab][aria-selected=true]')?.textContent, n: document.querySelectorAll('tbody input[type=checkbox]:checked').length, has: !!$box('CHD2002') };`);
  check("G380 Tickets 点 D3：留在 Tickets，开 CHD2002 的团，不勾选", t3.tab?.startsWith("Tickets") && t3.n === 0 && t3.has, JSON.stringify(t3));
  check("G380 Tickets 点 D3 之后：红框还在（红数字 2）、D3 那颗胶囊是红的", (await waitFor(`${shownAlert}?.querySelector('[data-unsent-count]')?.textContent === '2' && document.querySelectorAll('[data-unsent-pill]').length === 1`, 8000)));

  // Annie 2026-11-25「Tickets 点红框里的单跳过去后，红框和红胶囊都没了」：跳过去会重读 /api/manifests/unsent，
  // 重读出错（500 / 502 / 超时）时以前清空 ⇒ 红框、红胶囊全藏。现在保留上一次读到的（403 照旧不出，见下面）。
  await openPage(`${APP}/manifests?date=${D1}&tab=tickets`);
  await waitFor(shownAlert, 8000);
  from = (await mockLog()).length;
  await ctl({ unsent500: true });
  await evaluate(`[...${shownAlert}.querySelectorAll('button[data-unsent-day]')].find(b => b.dataset.unsentDay === '${D3}').click();`);
  await waitFor(`new URLSearchParams(location.search).get('date') === '${D3}' && $box('CHD2002')`, 8000);
  await waitFor("false", 1200);
  const e500 = await evaluate(`const a = ${shownAlert}; return { n: a?.querySelector('[data-unsent-count]')?.textContent, days: a ? [...a.querySelectorAll('[data-unsent-day]')].map(e => e.dataset.unsentDay + (e.hasAttribute('data-here') ? '*' : '')) : null, red: document.querySelectorAll('[data-unsent-pill]').length, text: document.body.textContent.includes('Internal Server Error') };`);
  check("G380 跳过去后重读出错（500）：红框照旧（红数字 2、D3 加粗）、D3 胶囊照旧红、不出报错文字", (await since(from, (e) => e.path === "/api/manifests/unsent")).length >= 1 && e500.n === "2" && JSON.stringify(e500.days) === JSON.stringify([D1, `${D3}*`]) && e500.red === 1 && !e500.text, JSON.stringify(e500));
  await ctl({ unsent500: false });

  // Annie「现在ticket那边没有3天内没发送的新单，但是那个提醒一直挂在那里」：只有 Bus 有新单 ⇒ Tickets 页不出红框。
  await ctl({ unsentList: [["CHD1003", "bus", "g:7", 1], ["CHD1001", "bus", "g:3", 2]] });
  await openPage(`${APP}/manifests?date=${D1}&tab=tickets`);
  await waitFor("document.querySelector('[role=tab][aria-selected=true]')?.textContent.startsWith('Tickets')", 8000);
  await sleep(900);
  check("G380 分标签：Bus 有新单、Tickets 没有 ⇒ Tickets 页没有红框、没有红胶囊；Bus 标签有红点", (await evaluate(`return !document.querySelector('[data-unsent-alert]') && !document.querySelector('[data-unsent-pill]');`)) && JSON.stringify(await evaluate(dots)) === JSON.stringify(["Bus"]));

  // 同一单号同一团期在两颗胶囊里：只算 1 张。
  await ctl({ unsentList: [["CHD2001", "tickets", "t:antelope", 1], ["CHD2001", "tickets", "t:none", 1]] });
  await openPage(`${APP}/manifests?date=${D2}&tab=tickets`);
  await waitFor(shownAlert, 8000);
  al = await evaluate(`return ${readAlert};`);
  check("G380 同一单号同一团期两段只算 1 张：红数字 1、日期 (1)", al?.n === "1" && al.days.length === 1 && al.days[0].t === `${lab(D1)} (1)`, JSON.stringify(al));

  // Admin fee 标签（Annie「Admin fee选A」）：两个位置都不出红框。
  await ctl({ adminFee: true, unsentFuture: false, unsentList: null, unsent: 5 });
  await openPage(`${APP}/manifests?date=${today}&tab=admin_fee`);
  await waitFor("document.querySelector('[role=tab][aria-selected=true]')?.textContent.startsWith('CHD')", 8000);
  await sleep(800);
  check("G380 Admin fee 标签：不出红框（单独一行、勾选条里都没有）", await evaluate("return !document.querySelector('[data-unsent-alert]');"));
  await ctl({ adminFee: false });

  // 勾选条不出的时候（这一天没有单）：红框单独一行，照样看得到；点那天过去，不勾选。
  await ctl({ unsent: 1 });
  await openPage(`${APP}/manifests?date=${shiftYmd(today, 1)}&tab=bus`);
  await waitFor(shownAlert, 8000);
  check("G380 这一天没有单（没有勾选条）：红框单独一行", await evaluate(`const a = ${shownAlert}; return !!a && !a.closest('[data-selected-bar]');`));
  await evaluate(`${shownAlert}.querySelector('button[data-unsent-day]').click();`);
  check("G380 点了换到那一天（团期），不勾选", (await waitFor(`new URLSearchParams(location.search).get('date') === '${today}' && !!$box('CHD1003')`, 8000)) && (await evaluate(ticked)) === 0);

  // Notice 链接 ?order=：同点红框那一单（滚到、标黄、勾上），用完从网址去掉。
  await openPage(`${APP}/manifests?date=${today}&order=CHD1003&tab=bus&pill=g%3A7`);
  await waitFor("$box('CHD1003')?.checked", 8000);
  const ord = await evaluate("return { ticked: $box('CHD1003')?.checked, hl: !!document.querySelector('tr[data-highlight][data-row^=\"CHD1003|\"]'), others: [...document.querySelectorAll('tbody input[type=checkbox]:checked')].length, url: location.search };");
  check("G380 ?order=CHD1003：勾上、标黄，只勾这一单", ord.ticked && ord.hl && ord.others === 1, JSON.stringify(ord));
  check("G380 ?order= 用完从网址去掉（date / tab / pill 留着）", !/order=/.test(ord.url) && /pill=g%3A7/.test(ord.url), ord.url);
  await openPage(`${APP}/manifests?date=${today}&order=chd1001&tab=bus&pill=g%3A3`);
  check("G380 ?order= 大小写不计", await waitFor("$box('CHD1001')?.checked", 8000));
  await openPage(`${APP}/manifests?date=${today}&order=CHD9999&tab=bus&pill=g%3A3`);
  await sleep(800);
  const none = await evaluate("return { n: document.querySelectorAll('tbody input[type=checkbox]:checked').length, url: location.search };");
  check("G380 ?order= 这一页没有这单：不勾任何行，网址去掉 order", none.n === 0 && !/order=/.test(none.url), JSON.stringify(none));

  // 没有发送权限（403）：不出红框、页面照常。
  await ctl({ unsent: 3, unsent403: true });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await sleep(800);
  check("G380 接口 403：不出红框、不出红胶囊、没有标签红点、页面照常", await evaluate(`return !${shownAlert} && !document.querySelector('[data-unsent-pill]') && !document.querySelector('[data-unsent-tab-dot]') && !!document.querySelector('thead th');`));
  await ctl({ unsent403: false });

  // 手机 390：勾选条没勾时藏着 ⇒ 红框单独一行，在表格上面；放不下就横着滑，整页不左右晃。
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await ctl({ unsentFuture: true, unsentList: [["CHD1003", "bus", "g:7", 1], ["CHD1004", "bus", "g:none", 2], ["CHD1001", "bus", "g:3", 3], ["CHD1003", "bus", "g:7", 3]] });
  for (const d of [D1, D2]) {
    await openPage(`${APP}/manifests?date=${d}&tab=bus&pill=g:3`);
    await waitFor(shownAlert, 8000);
    const ph = await evaluate(`const a = ${shownAlert}; const r = a.getBoundingClientRect(); const t = document.querySelector('table')?.getBoundingClientRect(); const days = [...a.querySelectorAll('[data-unsent-day]')].map(e => Math.round(e.getBoundingClientRect().top)); return { inBar: !!a.closest('[data-selected-bar]'), above: !!t && r.bottom <= t.top + 1, h: r.height, right: r.right, oneRow: Math.max(...days) - Math.min(...days) <= 3, tops: days, n: days.length, scroll: getComputedStyle(a).overflowX, wide: document.documentElement.scrollWidth <= window.innerWidth + 1 };`);
    check(`G380 手机 ${d === D1 ? "D1" : "D2"}：红框单独一行、在表格上面、三天同一行（放不下横滑）、整页不晃`, !ph.inBar && ph.above && ph.h < 40 && ph.right <= 390 && ph.oneRow && ph.n === 3 && ph.scroll === "auto" && ph.wide, JSON.stringify(ph));
  }
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ unsent: 0, unsentList: null, unsentFuture: false });
}

async function redProductChecks() {
  const BUS = `${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`;
  const cell = (o) => `(() => { const tr = $box('${o}')?.closest('tr'); const i = $heads().indexOf('Product'); return tr && i >= 0 ? tr.querySelectorAll('td')[i + 2] : null; })()`;
  const MOST = "Upper Antelope Canyon Tour with Lunch";
  await ctl({ role: "staff", sessions: false, rezdyTix: false, cfmMix: false, sections: true, productDiffers: { CHD1001: MOST }, prefs: { bus: JSON.stringify(["order_number", "product", "guest_name", "pax"]), tickets: null } });
  await openPage(BUS);
  await waitFor(`${cell("CHD1001")}?.hasAttribute('data-product-differs')`, 20000);
  check("产品标红：product_differs = true 的行，Product 格深红字 #a32d2d（字重不变）", await evaluate(`const c = ${cell("CHD1001")}; const st = getComputedStyle(c); return st.color === 'rgb(163, 45, 45)' && Number(st.fontWeight) < 600;`), await evaluate(`return ${cell("CHD1001")}?.outerHTML;`));
  check("产品标红：鼠标停上去的提示照 Annie 定的原文", await evaluate(`return ${cell("CHD1001")}.title === ${JSON.stringify(`Different from most products in this section: ${MOST}`)};`), await evaluate(`return ${cell("CHD1001")}?.title;`));
  check("产品标红：只红产品名，行底色不变、其他格照旧黑字", await evaluate(`const tr = $box('CHD1001').closest('tr'); return !tr.className.includes('bg-[#fdeceb]') && getComputedStyle(tr.querySelectorAll('td')[$heads().indexOf('Pax') + 2]).color !== 'rgb(163, 45, 45)';`));
  check("产品标红：product_differs = false 的行（CHD1002）不红、没有提示", await evaluate(`const c = ${cell("CHD1002")}; return !!c && !c.hasAttribute('data-product-differs') && !c.title && getComputedStyle(c).color !== 'rgb(163, 45, 45)';`), await evaluate(`return ${cell("CHD1002")}?.outerHTML;`));
  check("产品标红：How to use 写了红色产品名那句", await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')); return !!d && d.textContent.includes('A product name in red is different from most products in its section') && d.textContent.includes('Check the order in Order List before you count meals or tickets.');"));
  // Annie 2026-11-20 选 A：后端给 product_actual ⇒ 悬停两行「This order / Most of this section」
  const ACTUAL = "Lower Antelope Canyon & Horseshoe Bend Tour from Las Vegas (Groupon)";
  await ctl({ productActual: { CHD1001: ACTUAL } });
  await openPage(BUS);
  await waitFor(`${cell("CHD1001")}?.title.startsWith('This order:')`, 20000);
  check("产品标红：有 product_actual ⇒ 悬停两行（This order / Most of this section）", await evaluate(`return ${cell("CHD1001")}.title === ${JSON.stringify(`This order: ${ACTUAL}\nMost of this section: ${MOST}`)};`), await evaluate(`return ${cell("CHD1001")}?.title;`));
  check("产品标红：有 product_actual 时红字照旧、不红的行仍没有提示", await evaluate(`return getComputedStyle(${cell("CHD1001")}).color === 'rgb(163, 45, 45)' && !${cell("CHD1002")}.title;`));
  // product_actual 为 null（后端给了键但是空）⇒ 回退一行原文
  await ctl({ productActual: { CHD1001: null } });
  await openPage(BUS);
  await waitFor(`${cell("CHD1001")}?.hasAttribute('data-product-differs')`, 20000);
  check("产品标红：product_actual = null ⇒ 悬停回退一行原文", await evaluate(`return ${cell("CHD1001")}.title === ${JSON.stringify(`Different from most products in this section: ${MOST}`)};`), await evaluate(`return ${cell("CHD1001")}?.title;`));
  await ctl({ productActual: null });
  // 旧后端（行上没有这两个键）⇒ 照旧，不报错
  await ctl({ productDiffers: null });
  await openPage(BUS);
  await waitFor(`${cell("CHD1001")}`, 20000);
  check("产品标红：旧后端没有 product_differs ⇒ 都不红、页面照常", await evaluate(`return !document.querySelector('[data-product-differs]') && getComputedStyle(${cell("CHD1001")}).color !== 'rgb(163, 45, 45)' && !document.body.textContent.includes('Something went wrong');`));
  await ctl({ sections: false, prefs: { bus: null, tickets: null } });
}

// ── 第 5 件 Bus / Admin fee 两种看法（Annie 2026-11-21「其他问题全部同意推荐，动手」，preview 6FwfiTd9yQ6T3oTTfqZdBM 题 1–4 都 A）：
//    「By pickup time | By order time」，默认 By pickup time（后端原序）；By order time 节照旧、节内按 booked_at（null 最后，一样的照原序，同一单挨着）；
//    hidden 行、Export CSV 跟着排；localStorage ops.manifests.busView.v1（Bus + Admin fee 共用，跟 Tickets 分开）；不自动加 Booked at 列。──
async function busViewChecks() {
  const BUS = `${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`;
  const sw = "document.querySelector('[data-bus-view]')";
  const swBtn = (t) => `[...${sw}.querySelectorAll('button')].find((b) => b.textContent === '${t}')`;
  const seq = "return [...document.querySelectorAll('tr[data-row]')].map((tr) => tr.dataset.row.split('|')[0]).join(',');";
  const hseq = "return [...document.querySelectorAll('tr[data-hidden-row]')].map((tr) => tr.dataset.hiddenRow.split('|')[0]).join(',');";
  const counts = "return [...document.querySelectorAll('tbody [data-count]')].map((x) => x.textContent.trim()).join(',');";
  const PICKUP = "CHD1011,CHD1001,CHD1012,CHD1012,CHD1013,CHD1002";
  // Annie 2026-11-24「最新的单排最前」：节里下单晚的在前（原来早的在前），没有下单时间的仍在节尾。
  // 11-24 有 NEW 的小节置顶：UPPER 和 Shuttle 两节都有 NEW ⇒ 节的先后不变；Shuttle 里 CHD1002 前面的检查发过了，NEW 的 CHD1013 排它前面。
  const ORDER = "CHD1011,CHD1001,CHD1012,CHD1012,CHD1013,CHD1002";
  await ctl({ role: "staff", sessions: false, rezdyTix: false, cfmMix: false, sections: true, busOrder: true, adminFee: false, hiddenMode: "today", prefs: { bus: JSON.stringify(["order_number", "guest_name", "pickup_time", "pax"]), tickets: null } });
  await openPage(BUS);
  await evaluate("localStorage.removeItem('ops.manifests.busView.v1'); localStorage.removeItem('ops.manifests.ticketsView.v2'); return true;");
  await openPage(BUS);
  await waitFor(`!!${sw} && document.querySelectorAll('tr[data-row]').length === 6`, 20000);
  check("第 5 件：Bus 表上方「By pickup time | By order time」，默认 By pickup time 选中（深底白字，不是蓝色）", await evaluate(`const b = [...${sw}.querySelectorAll('button')]; const on = ${swBtn("By pickup time")}; return ${sw}.getAttribute('role') === 'radiogroup' && ${sw}.getAttribute('aria-label') === 'Bus view' && b.map((x) => x.textContent).join('|') === 'By pickup time|By order time' && ${sw}.dataset.busView === 'pickup' && on.getAttribute('aria-checked') === 'true' && getComputedStyle(on).backgroundColor === 'rgb(26, 26, 26)';`), await evaluate(`return ${sw}?.outerHTML.slice(0, 200);`));
  check("By pickup time = 后端原来的顺序（节 → 接客时间）", (await evaluate(seq)) === PICKUP, await evaluate(seq));
  await evaluate("$box('CHD1001').click();");
  await waitFor("$box('CHD1001').checked");
  await evaluate(`${swBtn("By order time")}.click();`);
  await waitFor(`${sw}.dataset.busView === 'order'`);
  check("By order time：节照旧，节里按下单时间晚的在前（11-24）；没有下单时间的排节尾；同一单两行挨着", (await evaluate(seq)) === ORDER, await evaluate(seq));
  check("By order time：两个节标题都还在（UPPER ANTELOPE、SHUTTLE）", await evaluate("const s = [...document.querySelectorAll('tr[data-section]')].map((t) => t.dataset.section); return s.length === 2 && s[0] === 'tour:UPPER ANTELOPE' && s[1].startsWith('outbound:');"), await evaluate("return [...document.querySelectorAll('tr[data-section]')].map((t) => t.dataset.section).join('|');"));
  check("By order time：# 每节各自从 1 排、按单算（UPPER 3 单 4 行，同一单第二行不写号）", (await evaluate(counts)) === "1,2,3,,1,2", await evaluate(counts));
  check("切换时勾选保留：CHD1001 还勾着", await evaluate("return $box('CHD1001').checked;"));
  check("题 4 A：By order time 不自动加 Booked at 列", await evaluate("return !$heads().includes('Booked at');"), await evaluate("return $heads().join('|');"));
  await evaluate("window.__blob = null; const orig = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blob = b; return orig(b); }; await $export();");
  await waitFor("window.__blob");
  const csv = (await evaluate("return await window.__blob.text();")).replace(/^﻿/, "");
  const csvOrders = csv.split("\r\n").map((l) => (/CHD\d+/.exec(l) || [""])[0]).filter(Boolean).join(",");
  check("Export CSV 跟着当前看法排（By order time）", csvOrders === ORDER, csvOrders);
  await openPage(BUS);
  await waitFor(`${sw}?.dataset.busView === 'order' && document.querySelectorAll('tr[data-row]').length === 6`, 20000);
  check("题 3 A：记在这台电脑这个浏览器（ops.manifests.busView.v1），重开还是 By order time；Tickets 的键没动", (await evaluate(seq)) === ORDER && (await evaluate("return localStorage.getItem('ops.manifests.busView.v1') === 'order' && localStorage.getItem('ops.manifests.ticketsView.v2') === null;")));
  // hidden 行也跟着排：CHD-88041（11-02 下单）在 CHD-88057（10-20）前面（晚的在前，11-24）。
  const hidToggle = "document.querySelector('input[aria-label=\"Show hidden rows\"]')";
  const busPill = "[...document.querySelectorAll('[role=group][aria-label=Group] button:not([data-hidden-pill])')].find((b) => b.textContent.includes('Antelope'))";
  await evaluate(`${hidToggle}.click();`);
  await waitFor("document.querySelector('[data-hidden-pill]')", 20000);
  await evaluate("document.querySelector('[data-hidden-pill]').click();");
  await waitFor("document.querySelectorAll('tr[data-hidden-row]').length === 2", 20000);
  check("Show hidden rows 也照 By order time 排（下单晚的在前）", (await evaluate(hseq)) === "CHD-88041,CHD-88057", await evaluate(hseq));
  await evaluate(`${busPill}.click();`);
  await waitFor(`!!${sw} && document.querySelectorAll('tr[data-row]').length === 6`, 20000);
  await evaluate(`${swBtn("By pickup time")}.click();`);
  await waitFor(`${sw}.dataset.busView === 'pickup'`);
  check("切回 By pickup time：回到后端原序", (await evaluate(seq)) === PICKUP, await evaluate(seq));
  await evaluate("document.querySelector('[data-hidden-pill]').click();");
  await waitFor("document.querySelectorAll('tr[data-hidden-row]').length === 2", 20000);
  check("By pickup time 时 hidden 行照后端原序", (await evaluate(hseq)) === "CHD-88041,CHD-88057", await evaluate(hseq));
  await evaluate(`${busPill}.click();`);
  await waitFor(`!!${sw}`, 20000);
  await evaluate(`${hidToggle}.click();`);
  // Tickets 标签：还是自己的切换，没有 Bus 的。
  await openPage(`${APP}/manifests?date=${today}&tab=tickets`);
  await waitFor("!!document.querySelector('[data-ticket-view]')", 20000);
  check("Tickets 不动：只有 By order time | By session，没有 Bus 的切换", await evaluate("return !document.querySelector('[data-bus-view]') && [...document.querySelectorAll('[data-ticket-view] button')].map((b) => b.textContent).join('|') === 'By order time|By session';"));
  // Admin fee：同一个记忆（题 3 A），By order time 按下单时间排。
  await evaluate("localStorage.setItem('ops.manifests.busView.v1', 'order'); return true;");
  await ctl({ adminFee: true });
  await openPage(`${APP}/manifests?date=${today}&tab=admin_fee`);
  await waitFor(`${sw}?.dataset.busView === 'order' && document.querySelectorAll('tr[data-row]').length === 5`, 20000);
  check("Admin fee：同样有切换、跟 Bus 共用记忆（By order time）；下单晚的在前，没有下单时间的最后", (await evaluate(seq)) === "CHD-88041,CHD-88110,CHD-88057,CHD-88102,CHD-88063", await evaluate(seq));
  await evaluate(`${swBtn("By pickup time")}.click();`);
  await waitFor(`${sw}.dataset.busView === 'pickup'`);
  check("Admin fee：By pickup time = 后端原序", (await evaluate(seq)) === "CHD-88041,CHD-88057,CHD-88063,CHD-88102,CHD-88110", await evaluate(seq));
  check("How to use 加了两种看法那一句（原文）", await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')); return [...d.querySelectorAll('li')].some(l => l.textContent.replace(/\\s+/g, ' ').trim() === 'On Bus Tours and Admin fees, switch between By pickup time (the default: earliest pickup first) and By order time (newest booking first; orders with no booking time go last). Sections stay the same in both views. Ticked orders stay ticked when you switch. This computer remembers your choice.');"));
  // 有 NEW 的小节置顶（Annie 2026-11-24「只要有新单的小节，连小节和新单一起置顶」「动手」）：
  // UPPER 全发过、Shuttle 里 CHD1013 没发、CHD1002 发过 ⇒ Shuttle 节移到最上，节里 CHD1013 在前；两种看法都这样。
  await ctl({ adminFee: false, sentPreset: ["CHD1011", "CHD1001", "CHD1012", "CHD1002"] });
  await evaluate("localStorage.setItem('ops.manifests.busView.v1', 'pickup'); return true;");
  await openPage(BUS);
  await waitFor(`${sw}?.dataset.busView === 'pickup' && document.querySelectorAll('tr[data-row]').length === 6`, 20000);
  const secSeq = "return [...document.querySelectorAll('tr[data-section]')].map((t) => t.dataset.section.split(':')[0]).join(',');";
  check("11-24 置顶：By pickup time 下 Shuttle 节（有 NEW）移到最上，NEW 单在节里第一个，UPPER 节（全发过）在后", (await evaluate(seq)) === "CHD1013,CHD1002,CHD1011,CHD1001,CHD1012,CHD1012" && (await evaluate(secSeq)) === "outbound,tour", (await evaluate(seq)) + " / " + (await evaluate(secSeq)));
  check("11-24 置顶：# 照新顺序每节从 1 排", (await evaluate(counts)) === "1,2,1,2,3,", await evaluate(counts));
  await evaluate(`${swBtn("By order time")}.click();`);
  await waitFor(`${sw}.dataset.busView === 'order'`);
  check("11-24 置顶：By order time 下也一样（Shuttle 节在上、NEW 在前；UPPER 节里晚的在前）", (await evaluate(seq)) === "CHD1013,CHD1002,CHD1011,CHD1001,CHD1012,CHD1012" && (await evaluate(secSeq)) === "outbound,tour", await evaluate(seq));
  check("How to use 加了置顶那一句（原文）", await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')); return [...d.querySelectorAll('li')].some(l => l.textContent.replace(/\\s+/g, ' ').trim() === 'On Bus Tours, sections with NEW orders (not sent yet) move to the top of the list, with the NEW orders first in them. Once they are sent, the section goes back to its usual place.');"));
  await ctl({ sentPreset: null });
  // 旧后端（行上没有 booked_at）：By order time 不报错，照原序。
  await ctl({ adminFee: false, busOrder: false });
  await evaluate("localStorage.setItem('ops.manifests.busView.v1', 'order'); return true;");
  await openPage(BUS);
  await waitFor(`${sw}?.dataset.busView === 'order' && document.querySelectorAll('tr[data-row]').length === 2`, 20000);
  check("旧后端没有 booked_at：By order time 照后端原序、页面照常", (await evaluate(seq)) === "CHD1001,CHD1002", await evaluate(seq));
  await evaluate("localStorage.removeItem('ops.manifests.busView.v1'); return true;");
  await ctl({ sections: false, prefs: { bus: null, tickets: null } });
}

// ── G405 Rezdy 第 2 段（后端 bacf5f8b 契约 g405-rezdy-manifest-columns-2026-12-03）：目录多 Other phone / Pickup address /
//    Pickup instructions 三个可选列，默认不显示；前端照目录出，不改组件。──
async function g405ColumnChecks() {
  const BUS = `${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`;
  const NEW = ["Other phone", "Pickup address", "Pickup instructions"];
  const cell = (o, col) => `(() => { const tr = $box('${o}')?.closest('tr'); const i = $heads().indexOf('${col}'); return tr && i >= 0 ? tr.querySelectorAll('td')[i + 2] : null; })()`;
  await ctl({ role: "staff", sessions: false, rezdyTix: false, cfmMix: false, sections: false, g364: false, g333: false, g405: true, prefs: { bus: null, tickets: null } });
  await openPage(BUS);
  await waitFor(`$box('CHD1001')`, 20000);
  await sleep(300);
  check("G405 默认列不变：三列默认不显示", await evaluate(`const h = $heads(); return ${JSON.stringify(NEW)}.every(x => !h.includes(x)) && h.includes('Pickup location');`), await evaluate("return $heads().join('|');"));
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  const pick = await evaluate("const sec = (n) => [...$dialog().querySelector(`section[aria-label=\"${n}\"]`).querySelectorAll('label')].map(l => ({ t: l.textContent.trim(), on: l.querySelector('input').checked })); return { guest: sec('Guest'), trip: sec('Trip') };");
  const names = (s) => s.map((x) => x.t);
  const after = (s, a, b) => names(s).indexOf(b) === names(s).indexOf(a) + 1;
  check("G405 ☰ Columns：Other phone 在 Guest 组、紧跟 Phone 后面", after(pick.guest, "Phone", "Other phone"), names(pick.guest).join("|"));
  check("G405 ☰ Columns：Pickup address、Pickup instructions 在 Trip 组、紧跟 Pickup location 后面", after(pick.trip, "Pickup location", "Pickup address") && after(pick.trip, "Pickup address", "Pickup instructions"), names(pick.trip).join("|"));
  check("G405 ☰ Columns：三列默认没勾", [...pick.guest, ...pick.trip].filter((x) => NEW.includes(x.t)).every((x) => !x.on));
  await evaluate("$tick('Other phone', true); $tick('Pickup address', true); $tick('Pickup instructions', true);");
  await evaluate("$btn('Apply for all', $dialog()).click();");
  await waitFor("!$dialog()");
  await waitFor("$heads().includes('Pickup instructions')", 20000);
  await sleep(300);
  const h = await evaluate("return $heads();");
  check("G405 勾上后表头有三列（列名照目录）", NEW.every((x) => h.includes(x)), h.join("|"));
  const txt = (o, col) => evaluate(`return ${cell(o, col)}?.textContent.trim() ?? null;`);
  check("G405 值照行数据显示：CHD1001 Other phone / Pickup address",
    (await txt("CHD1001", "Other phone")) === "+15550009001" && (await txt("CHD1001", "Pickup address")) === "3730 Las Vegas Blvd S, Las Vegas, NV 89158");
  const empty = [await txt("CHD1002", "Other phone"), await txt("CHD1002", "Pickup instructions")];
  check("G405 空串显示「—」（CHD1002 Other phone、Pickup instructions）", empty.every((x) => x === "—"), JSON.stringify(empty));
  const long = await evaluate(`const s = ${cell("CHD1001", "Pickup instructions")}?.querySelector('span'); if (!s) return null; const r = s.getBoundingClientRect(); return { w: r.width, h: r.height, lh: parseFloat(getComputedStyle(s).lineHeight) || 20, full: s.textContent.startsWith('Meet the driver') && s.textContent.endsWith('10 minutes early.') };`);
  check("G405 很长的 Pickup instructions：全文显示、在格子里换行（不超过 320px 宽）", long && long.full && long.w <= 321 && long.h > long.lh * 1.5, JSON.stringify(long));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await openPage(BUS);
  await waitFor(`$box('CHD1001')`, 20000);
  await sleep(500);
  check("G405 手机 390px：三列都开着、长说明在，整页不左右晃（表格自己滑）", await evaluate("return $heads().includes('Pickup instructions') && document.documentElement.scrollWidth <= window.innerWidth + 1;"));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(300);
  // 旧后端（目录、行上都没有这三个键）：存着的列名照旧不出、页面照常。
  await ctl({ g405: false });
  await openPage(BUS);
  await waitFor(`$box('CHD1001')`, 20000);
  await sleep(300);
  check("G405 旧后端没有这三个键 ⇒ 不出这三列、页面照常", await evaluate(`const h = $heads(); return ${JSON.stringify(NEW)}.every(x => !h.includes(x)) && !document.body.textContent.includes('Something went wrong');`));
  await ctl({ g405: false, prefs: { bus: null, tickets: null } });
}

// ── G364 Q1 A（Annie 2026-11-19「动手」，preview DvpZMobvhQz74oWUsm1psL 第 7 版）：后端 guest_lunch_differs = true ⇒
//    Special requirements 格原文下面一行橙字「Guest picked … in the tour confirmation — check Rezdy」；不提 Bus manifest；列关了不出。──
async function guestLunchChecks() {
  const BUS = `${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`;
  const cols = ["order_number", "guest_name", "pax", "special_requirements"];
  const cell = (o) => `(() => { const tr = $box('${o}')?.closest('tr'); const i = $heads().indexOf('Special requirements'); return tr && i >= 0 ? tr.querySelectorAll('td')[i + 2] : null; })()`;
  await ctl({ role: "staff", sessions: false, rezdyTix: false, cfmMix: false, sections: false, g364: true, prefs: { bus: JSON.stringify(cols), tickets: null } });
  await openPage(BUS);
  await waitFor(`${cell("CHD1001")}?.querySelector('[data-guest-lunch-differs]')`, 20000);
  const one = await evaluate(`const c = ${cell("CHD1001")}; const n = c?.querySelector('[data-guest-lunch-differs]'); return n ? { text: n.textContent, color: getComputedStyle(n).color, cell: c.textContent } : null;`);
  check("G364 Main manifest：不一样的单，Special requirements 原文下面一行橙字（原文照旧在上面）",
    one && one.cell.startsWith("2 Turkey") && one.text === "Guest picked 1 Turkey, 1 Veggie in the tour confirmation — check Rezdy" && one.color === "rgb(194, 65, 12)", JSON.stringify(one));
  check("G364 Main manifest：橙字不提 Bus manifest（Annie：Rezdy 改了一系列都改了）", one && !one.text.includes("Bus manifest"));
  check("G364 Main manifest：一样的单（CHD1002，guest_lunch_differs = false）没有橙字", await evaluate(`const c = ${cell("CHD1002")}; return !!c && !c.querySelector('[data-guest-lunch-differs]') && c.textContent === '2 Turkey, 2 Beef';`), await evaluate(`return ${cell("CHD1002")}?.outerHTML;`));
  check("G364 Main manifest：页面上只有一条橙字", (await evaluate("return document.querySelectorAll('[data-guest-lunch-differs]').length;")) === 1);
  check("G364 How to use — Manifests 加了那条（第 7 版原文）", await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')); return !!d && d.textContent.replace(/\\s+/g, ' ').includes('Lunch comes from Special requirements in Rezdy. Orange “Guest picked … — check Rezdy” under Special requirements means the guest picked a different lunch in the tour confirmation, so the lunch in Rezdy is probably wrong. Check it and fix Special Requirements in Rezdy.');"));
  // Special requirements 列关了 ⇒ 橙字跟着不出（不另找地方放）。
  await ctl({ prefs: { bus: JSON.stringify(["order_number", "guest_name", "pax"]), tickets: null } });
  await openPage(BUS);
  await waitFor(`$box('CHD1001')`, 20000);
  await sleep(300);
  check("G364 Main manifest：Special requirements 列关了 ⇒ 没有橙字", await evaluate("return !$heads().includes('Special requirements') && !document.querySelector('[data-guest-lunch-differs]');"));
  // 旧后端 / partner（行上没有这几个键）⇒ 照旧，不报错。
  await ctl({ g364: false, prefs: { bus: JSON.stringify(cols), tickets: null } });
  await openPage(BUS);
  await waitFor(`$box('CHD1001')`, 20000);
  await sleep(300);
  check("G364 Main manifest：旧后端 / partner 没有这几个键 ⇒ 没有橙字、页面照常", await evaluate("return !document.querySelector('[data-guest-lunch-differs]') && !document.body.textContent.includes('Something went wrong');"));
  await ctl({ g364: false, prefs: { bus: null, tickets: null } });
}

// ── 置顶 74：Upper Antelope (Brenda) 每单 waiver link（Annie「那4提全部按推荐走，动手」；preview 5niqePBqxUsCBqKpLLKCnm）──
// ── 150 Relay / Tour 只读两列（G321；Annie N6「就显示简单一点，直接是relay和tour的结果就好了」）──
async function relayTourChecks() {
  const cell = (o, col) => `(() => { const h = $heads(); const i = h.indexOf('${col}'); const tr = document.querySelector('tr[data-row^="${o}|"]'); return i < 0 || !tr ? null : tr.children[i + 2]; })()`;
  const txt = (o, col) => evaluate(`const c = ${cell(o, col)}; return c ? c.textContent.trim() : null;`);
  await ctl({ marks: false, sections: false, notes: false, prefs: { bus: null, tickets: null } });
  await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
  await waitFor("$box('CHD1001')", 20000);
  check("Relay / Tour：旧后端（行上没有 relay_mark）⇒ 不出这两列", await evaluate("const h = $heads(); return !h.includes('Relay') && !h.includes('Tour');"));

  await ctl({ marks: true });
  await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
  await waitFor("$heads().includes('Relay')", 20000);
  const h = await evaluate("return $heads();");
  const sent = h.includes("Morning pickup sent") ? "Morning pickup sent" : "Tour confirmation sent";
  check("Relay / Tour：Bus 标签有这两列，紧跟 Morning pickup sent（没有就跟 Tour confirmation sent）", h.indexOf("Relay") === h.indexOf(sent) + 1 && h.indexOf("Tour") === h.indexOf("Relay") + 1, JSON.stringify(h));
  check("Relay / Tour：只写后端的 label（Picked up / Boarded / No show）", (await txt("CHD1001", "Relay")) === "Picked up" && (await txt("CHD1001", "Tour")) === "Boarded" && (await txt("CHD1002", "Relay")) === "No show" && (await txt("CHD1002", "Tour")) === "Boarded", JSON.stringify([await txt("CHD1001", "Relay"), await txt("CHD1001", "Tour"), await txt("CHD1002", "Relay"), await txt("CHD1002", "Tour")]));
  check("Relay / Tour：只读——格子里没有下拉 / 输入框 / 按钮，也没有 hover 提示", await evaluate(`return ['CHD1001', 'CHD1002'].every((o) => ['Relay', 'Tour'].every((c) => { const el = (() => { const h = $heads(); const i = h.indexOf(c); return document.querySelector('tr[data-row^="' + o + '|"]').children[i + 2]; })(); return !el.querySelector('select, input, button') && !el.querySelector('[title]') && !el.title; }));`));
  check("Relay / Tour：fields= 请求里不带 _relay / _tour", (await since(0, (e) => e.path === "/api/manifests")).every((e) => { const f = (q(e).get("fields") || "").split(","); return !f.some((k) => k.startsWith("_") || k.startsWith("-")); }));

  // 日期段导出（48 12-08）：每天跟屏幕一样过 Notes / Relay / Tour，多天导出这几列有值、跟单天导出同一天的行一字不差。
  {
    await ctl({ notes: true, unsentFuture: true });
    await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
    await waitFor("$heads().includes('Relay') && $heads().includes('Notes')", 20000);
    await evaluate("window.__blob = null; const o = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blob = b; return o(b); }; HTMLAnchorElement.prototype.click = function () { window.__download = this.download; };");
    await evaluate("await $export();");
    await waitFor("window.__blob");
    const one = (await evaluate("return await window.__blob.text();")).replace(/^﻿/, "").split("\r\n");
    const [yy, mm, dd] = today.split("-").map(Number);
    const plus1 = new Date(Date.UTC(yy, mm - 1, dd + 1)).toISOString().slice(0, 10);
    const mdy = (ymd) => { const [a, b, c] = ymd.split("-"); return `${b}/${c}/${a}`; };
    await evaluate("window.__blob = null; $btn('↓ Export CSV').click();");
    await waitFor("document.querySelector('[data-export-dialog]')");
    await evaluate(`const el = document.querySelector('[data-export-to]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '${plus1}'); el.dispatchEvent(new Event('input', { bubbles: true }));`);
    await evaluate("document.querySelector('[data-export-download]').click();");
    await waitFor("window.__blob");
    const many = (await evaluate("return await window.__blob.text();")).replace(/^﻿/, "").split("\r\n");
    const head = many[0].split(",");
    const todayRows = many.filter((l) => l.startsWith(mdy(today) + ",")).map((l) => l.slice(11));
    const nextRows = many.filter((l) => l.startsWith(mdy(plus1) + ","));
    check("日期段导出 Bus：表头 Tour date 后跟单天一样（含 Notes、Relay、Tour）", many[0] === "Tour date," + one[0] && ["Notes", "Relay", "Tour"].every((c) => head.includes(c)), JSON.stringify([one[0], many[0]]));
    check("日期段导出 Bus：今天那几行跟单天导出一字不差（Notes / Relay / Tour 有值）", todayRows.length === one.length - 1 && todayRows.join("|") === one.slice(1).join("|") && todayRows.some((l) => l.includes("Picked up,Boarded")), JSON.stringify({ one: one.slice(1), todayRows }));
    const ri = head.indexOf("Relay"), ti = head.indexOf("Tour"), ni = head.indexOf("Notes");
    check("日期段导出 Bus：别的一天 Relay / Tour 也有值（不是空的）", nextRows.length > 0 && nextRows.some((l) => { const c = l.split(","); return c[ri] === "Picked up" && c[ti] === "Boarded"; }) && ni >= 0, JSON.stringify(nextRows));
    await ctl({ notes: false, unsentFuture: false });
  }

  await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A7`);
  await waitFor("$heads().includes('Relay')", 20000);
  check("Relay / Tour：没标（null）⇒ 两格都是「—」", (await txt("CHD1003", "Relay")) === "—" && (await txt("CHD1003", "Tour")) === "—");
  await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3Anone`);
  await waitFor("$heads().includes('Relay')", 20000);
  check("Relay / Tour：relay_applicable=false ⇒ Relay 格「—」（就算有标记），Tour 照写", (await txt("CHD1004", "Relay")) === "—" && (await txt("CHD1004", "Tour")) === "No show");

  // Tickets 标签没有
  await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
  await waitFor("$box('CHD2001')", 20000);
  check("Relay / Tour：Tickets 标签没有这两列", await evaluate("const h = $heads(); return !h.includes('Relay') && !h.includes('Tour');"));

  // ☰ Columns 关掉
  await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
  await waitFor("$heads().includes('Relay')", 20000);
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  check("Relay / Tour：☰ Columns 里有、默认勾着", await evaluate("return ['Relay', 'Tour'].every((t) => { const l = [...$dialog().querySelectorAll('label')].find((x) => x.textContent.trim() === t); return !!l && l.querySelector('input').checked; });"));
  await evaluate("$tick('Relay', false);");
  const from = (await mockLog()).length;
  await evaluate("$btn('Apply for all', $dialog()).click();");
  await waitFor("!$dialog()");
  await waitFor("!$heads().includes('Relay')", 10000);
  const put = (await since(from, (e) => e.path === "/api/user-prefs/manifest_cols_bus" && e.method === "PUT"))[0];
  const shared = put ? JSON.parse(put.body.value).shared : [];
  check("Relay / Tour：关掉 Relay ⇒ 列没了、存 -_relay，Tour 还在", shared.includes("-_relay") && !shared.includes("-_tour") && (await evaluate("return $heads().includes('Tour');")), JSON.stringify(shared));
  await ctl({ marks: false, prefs: { bus: null, tickets: null } });
}

// ── 153 Tickets 按场次分组（Annie「我要这样的，类似antelope bus的分支，然后可以折叠，可以全选可以选session，也可以单独选订单」「动手」）──
async function sessionChecks() {
  const ANT = `${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`;
  const heads = "[...document.querySelectorAll('tr[data-session]')]";
  const head = (t) => `${heads}.find((tr) => tr.textContent.includes('${t}'))`;
  const box = (t) => `${head(t)}.querySelector('input[type=checkbox]')`;
  const fold = (t) => `${head(t)}.querySelector('[data-fold]')`;
  const tools = "document.querySelector('[data-session-tools]')";
  const sw = "document.querySelector('[data-ticket-view]')";
  const swBtn = (t) => `[...${sw}.querySelectorAll('button')].find((b) => b.textContent === '${t}')`;
  // 存的列里没有 Start time / Product / Pax breakdown ⇒ 也照样分组（前端多要这几列，只用来分组）。
  await ctl({ sessions: true, rezdyTix: true, cfmMix: true, notes: false, prefs: { bus: null, tickets: JSON.stringify(["order_number", "guest_name", "pax"]) } });
  await openPage(ANT);
  // 默认 By order time（Annie 2026-11-19「默认order time」「B」「order time在前。动手」）：今天之前存在旧键里的 By session 不再读。
  await evaluate("localStorage.removeItem('ops.manifests.ticketsView.v2'); localStorage.setItem('ops.manifests.ticketsView', 'session'); return true;");
  await openPage(ANT);
  await waitFor(`!!${sw}`, 20000);
  check("默认 By order time：没选过（旧键存的 By session 不算）⇒ By order time 选中、不分组；按钮顺序 By order time | By session", await evaluate(`return ${sw}.dataset.ticketView === 'time' && !document.querySelector('tr[data-session]') && [...${sw}.querySelectorAll('button')].map((b) => b.textContent).join('|') === 'By order time|By session' && ${swBtn("By order time")}.getAttribute('aria-checked') === 'true';`), await evaluate(`return ${sw}?.dataset.ticketView + ' ' + [...${sw}.querySelectorAll('button')].map((b) => b.textContent).join('|');`));
  await evaluate(`${swBtn("By session")}.click();`);
  await waitFor(`${heads}.length >= 3`, 20000);

  // 电脑上显示的组标题（label 里第一个 span；手机短写的那个藏着）。
  const titles = await evaluate(`return ${heads}.map((tr) => (tr.querySelector('label span') || tr.querySelector('label')).textContent.replace(/\\s+/g, ' ').trim());`);
  check("153 Tickets 按开始时间 + 产品分组，从早到晚，没有时间的放最后一组 No time", JSON.stringify(titles) === JSON.stringify(["7:00 AM — Antelope Tickets", "8:00 AM — Antelope Tickets", "8:30 AM — Antelope Tickets", "No time"]), JSON.stringify(titles));
  check("153 Start time 列没显示（存的列里没有）也照样分组；fields= 多要 start_time / product / pax_breakdown", (await evaluate("return !$heads().includes('Start time');")) && (await since(0, (e) => e.path === "/api/manifests" && e.query.includes("tab=tickets") && e.query.includes("fields="))).some((e) => ["start_time", "product", "pax_breakdown"].every((k) => q(e).get("fields").split(",").includes(k))));
  check("153 组头：「7:00 AM — 产品 · 2 orders · 5 pax (3 Adult / 1 Infant / 1 Child)」", await evaluate(`return ${head("7:00 AM")}.textContent.replace(/\\s+/g, ' ').includes('2 orders · 5 pax (3 Adult / 1 Infant / 1 Child)');`), await evaluate(`return ${head("7:00 AM")}.textContent;`));
  check("组头一律灰 #bdbdbd、深字（Annie 2026-11-21「ticket的小节用第二个色bdbdbd」，取代 11-19 的 #eceff3）；No time 同色", await evaluate(`return ${heads}.length >= 3 && ${heads}.every((tr) => { const c = getComputedStyle(tr.querySelector('td')); return c.backgroundColor === 'rgb(189, 189, 189)' && c.color === 'rgb(26, 26, 26)'; });`), await evaluate(`return ${heads}.map((tr) => getComputedStyle(tr.querySelector('td')).backgroundColor).join(' | ');`));
  check("153 每组的 # 从 1 排", await evaluate(`const h = ${head("8:00 AM")}; return h.nextElementSibling.querySelector('[data-count]').textContent.trim() === '1';`));
  check("153 默认全部展开（题 2 A）：没有收起的组，Expand all 灰着、Collapse all 能按", await evaluate(`return !document.querySelector('tr[data-folded]') && ${tools}.textContent.includes('3 start times') && [...${tools}.querySelectorAll('button')].find((b) => b.textContent === 'Expand all').disabled && ![...${tools}.querySelectorAll('button')].find((b) => b.textContent === 'Collapse all').disabled;`));

  // 折叠 / 展开
  await evaluate(`${fold("7:00 AM")}.click();`);
  await sleep(150);
  check("153 点 ▾ 收起这一组：那组的单不显示，别的组照旧", await evaluate(`return ${fold("7:00 AM")}.getAttribute('aria-expanded') === 'false' && ${fold("7:00 AM")}.textContent === '▸' && !$box('CHD2001') && !$box('CHD2006') && !!$box('CHD2004');`));
  await evaluate(`[...${tools}.querySelectorAll('button')].find((b) => b.textContent === 'Collapse all').click();`);
  await sleep(150);
  check("153 Collapse all：全部收起，只剩组头", await evaluate(`return document.querySelectorAll('tr[data-folded]').length === ${heads}.length && !document.querySelector('tbody tr[data-row]');`));
  await evaluate(`[...${tools}.querySelectorAll('button')].find((b) => b.textContent === 'Expand all').click();`);
  await sleep(150);
  check("153 Expand all：全部展开", await evaluate("return !document.querySelector('tr[data-folded]') && ['CHD2001', 'CHD2006', 'CHD2004', 'CHD2005', 'CHD2007'].every((o) => !!$box(o));"));
  // Manifest 搜索 × 场次组（preview 第 4 节第 7 条）：收起的组里有对上的 ⇒ 那组自动打开；没有对上的组整组不显示。
  // NB-1 / NB-3：先勾 7:00 AM 组里的 CHD2001（之后搜索对不上它），再全部收起。
  await evaluate("$box('CHD2001').click();");
  await evaluate(`[...${tools}.querySelectorAll('button')].find((b) => b.textContent === 'Collapse all').click();`);
  await sleep(150);
  await evaluate("const el = [...document.querySelectorAll('input[aria-label=\"Search this day\\'s orders\"]')].find((e) => e.getBoundingClientRect().width > 0); el.focus(); $setValue(el, 'zz ticket rezdy');");
  await waitFor("!!$box('CHD2005') && !!$box('CHD2001')");
  {
    const f = await evaluate(`const rows = [...document.querySelectorAll('tbody tr[data-row]')].map((tr) => tr.getAttribute('data-row').split('|')[0]); const kept = $box('CHD2001')?.closest('tr'); return { groups: ${heads}.map((tr) => (tr.querySelector('label span') || tr.querySelector('label')).textContent.trim()), folded: ${heads}.filter((tr) => tr.hasAttribute('data-folded')).length, rows, kept: !!kept && kept.hasAttribute('data-search-kept') && kept.textContent.includes('Checked · not a search match') && $box('CHD2001').checked };`);
    check("搜索 × 场次组：收起的组里有对上的（8:30 AM）或有勾着没对上的（7:00 AM 的 CHD2001）⇒ 两组都自动打开；勾着的那行看得见、灰底标「Checked · not a search match」；别的组整组不显示", JSON.stringify(f.groups) === JSON.stringify(["7:00 AM — Antelope Tickets", "8:30 AM — Antelope Tickets"]) && f.folded === 0 && JSON.stringify(f.rows) === '["CHD2001","CHD2005"]' && f.kept, JSON.stringify(f));
  }
  await evaluate("document.querySelector('[data-search-clear]').click();");
  await sleep(150);
  await evaluate("$btn('Clear', $bar()).click();");
  await sleep(100);
  await evaluate(`[...${tools}.querySelectorAll('button')].find((b) => b.textContent === 'Expand all').click();`);
  await sleep(150);

  // 三层勾选：组头整场、单行、半选、Select all
  await evaluate(`${box("7:00 AM")}.click();`);
  await sleep(100);
  check("153 勾组头 = 勾整场（两单都勾上），组头 ☑", await evaluate(`return $box('CHD2001').checked && $box('CHD2006').checked && ${box("7:00 AM")}.checked && !${box("7:00 AM")}.indeterminate && !$box('CHD2004').checked;`));
  await evaluate("$box('CHD2006').click();");
  await sleep(100);
  check("153 只剩一单勾着 ⇒ 组头半选", await evaluate(`return ${box("7:00 AM")}.indeterminate && !${box("7:00 AM")}.checked;`));
  await evaluate(`${box("7:00 AM")}.click();`);
  await sleep(100);
  check("153 半选时点组头 ⇒ 整场勾上", await evaluate(`return $box('CHD2001').checked && $box('CHD2006').checked && !${box("7:00 AM")}.indeterminate;`));
  await evaluate("$btn('Clear', $bar()).click();");
  await sleep(100);
  await evaluate("const l = [...document.querySelectorAll('thead label')].find((x) => x.textContent.trim() === 'ALL'); l.querySelector('input').click();");
  await sleep(100);
  check("153 表头 Select all：每一组每一单都勾上，组头都 ☑", await evaluate(`return ['CHD2001', 'CHD2006', 'CHD2004', 'CHD2005', 'CHD2007'].every((o) => $box(o).checked) && ${heads}.every((tr) => tr.querySelector('input').checked);`));
  await evaluate("$btn('Clear', $bar()).click();");
  await sleep(100);

  // 收起的组里勾了的照样发（题 1 A）
  await evaluate("$box('CHD2005').click();");
  await evaluate(`${fold("8:30 AM")}.click();`);
  await sleep(150);
  check("153 收起的组里勾了的：组头写「· 1 ticked」", await evaluate(`return ${head("8:30 AM")}.querySelector('[data-folded-ticked]')?.textContent.trim() === '· 1 ticked';`), await evaluate(`return ${head("8:30 AM")}.textContent;`));
  check("153 发送条写「1 order selected · 1 pax (1 in a collapsed group)」", await evaluate("return $bar().textContent.includes('1 order selected · 1 pax (1 in a collapsed group)');"), await evaluate("return $bar().textContent;"));
  await evaluate("$btn('Send reminder', $bar()).click();");
  await waitFor("$dialog()");
  check("153 收起的组里勾了的照样发：发送弹窗里有 CHD2005", await evaluate("return $dialog().textContent.includes('CHD2005');"));
  await evaluate("$btn('Cancel', $dialog().lastElementChild).click();");
  await waitFor("!$dialog()");
  await evaluate("$btn('Clear', $bar()).click();");

  // 不记（题 3 A）：换团胶囊再回来 ⇒ 全部展开
  await evaluate(`${fold("7:00 AM")}.click();`);
  await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Anone`);
  await waitFor("$box('CHD2002')", 20000);
  await openPage(ANT);
  await waitFor(`${heads}.length >= 3`, 20000);
  check("153 折叠不记：换胶囊 / 重开回到全部展开", await evaluate("return !document.querySelector('tr[data-folded]') && !!$box('CHD2001');"));

  // CSV 多一列 Section
  await evaluate("window.__blob = null; const o = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blob = b; return o(b); }; HTMLAnchorElement.prototype.click = function () {};");
  await evaluate("await $export();");
  await waitFor("window.__blob");
  const lines = (await evaluate("return await window.__blob.text();")).replace(/^﻿/, "").split("\r\n");
  check("153 Export CSV：第一列 Section 写组标题，行按组排", lines[0].startsWith("Section,") && lines[1].startsWith("7:00 AM — Antelope Tickets,") && lines.some((l) => l.startsWith("No time,CHD2007")), JSON.stringify(lines.slice(0, 7)));

  // How to use
  check("153 How to use 加了那一句（原文，不含 Groups start folded）", await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')); return [...d.querySelectorAll('li')].some(l => l.textContent.replace(/\\s+/g, ' ').trim() === 'Tickets are grouped by session (start time). Each group shows the start time, the product, and how many orders and pax (with the Adult / Child / Infant split). Click ▸ / ▾ on a group to fold or open it, or use Expand all / Collapse all. Tick ALL for every order, the box on a group for the whole session, or the box on a row for one order. Folding only hides the rows: ticked orders in a folded group stay ticked and are sent, and the group shows how many are ticked. Orders without a start time are in the last group, No time.');"));

  // ── Tickets 两种看法（Annie 2026-11-19「同意推荐，动手」：By session | By order time，默认 By session，P1 A 后端原顺序，P3 A localStorage）──
  const orderSeq = "[...document.querySelectorAll('tbody input[aria-label^=\"Select CHD\"]')].map((i) => i.getAttribute('aria-label').slice(7))";
  check("视图切换：点了 By session ⇒ By session 选中（深底白字，不是蓝色）", await evaluate(`const s = ${sw}; const on = ${swBtn("By session")}; return !!s && s.dataset.ticketView === 'session' && on.getAttribute('aria-checked') === 'true' && ${swBtn("By order time")}.getAttribute('aria-checked') === 'false' && getComputedStyle(on).backgroundColor === 'rgb(26, 26, 26)';`));
  const sessionOrder = await evaluate(`return ${orderSeq};`);
  await evaluate(`${box("7:00 AM")}.click();`);
  await waitFor("$box('CHD2001').checked && $box('CHD2006').checked");
  await evaluate(`${swBtn("By order time")}.click();`);
  await waitFor(`${sw}.dataset.ticketView === 'time'`);
  const flatOrder = await evaluate(`return ${orderSeq};`);
  check("By order time：不分组（没有组头、没有 start times / Expand all 那一行），全部摊开", await evaluate(`return !document.querySelector('tr[data-session]') && !${tools} && !!$box('CHD2001') && !!$box('CHD2007');`), JSON.stringify(flatOrder));
  check("By order time：照后端给的行序（同一批单，不按场次排），跟分组时的顺序不同", flatOrder.length === sessionOrder.length && flatOrder.length > 0 && JSON.stringify([...flatOrder].sort()) === JSON.stringify([...sessionOrder].sort()) && JSON.stringify(flatOrder) !== JSON.stringify(sessionOrder), JSON.stringify({ flatOrder, sessionOrder }));
  check("By order time：# 从 1 连续排到底", await evaluate("const n = [...document.querySelectorAll('tbody [data-count]')].map((x) => x.textContent.trim()); return n.length > 0 && n.every((v, i) => v === String(i + 1));"));
  check("切换时勾选保留：By session 里勾的整场（CHD2001、CHD2006）在 By order time 里还勾着", await evaluate("return $box('CHD2001').checked && $box('CHD2006').checked;"));
  await evaluate("window.__blob = null; await $export();");
  await waitFor("window.__blob");
  const flatLines = (await evaluate("return await window.__blob.text();")).replace(/^﻿/, "").split("\r\n");
  check("By order time：Export CSV 没有 Section 列", !flatLines[0].startsWith("Section,") && flatLines[0].length > 0, flatLines[0]);
  await openPage(ANT);
  await waitFor(`${sw}?.dataset.ticketView === 'time'`, 20000);
  check("记在这台电脑这个浏览器：重开页面还是 By order time", await evaluate(`return ${sw}.dataset.ticketView === 'time' && !document.querySelector('tr[data-session]');`));
  await evaluate(`${swBtn("By session")}.click();`);
  await waitFor(`${heads}.length >= 3`);
  check("切回 By session：组头回来", await evaluate(`return ${sw}.dataset.ticketView === 'session' && ${heads}.length >= 3;`));
  check("How to use 加了切换那一句（原文）", await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')); return [...d.querySelectorAll('li')].some(l => l.textContent.replace(/\\s+/g, ' ').trim() === 'On Tickets, switch between By order time (the default: one list, no groups, newest booking first; orders already sent go to the bottom) and By session (grouped by start time; newest booking first in each group). Ticked orders stay ticked when you switch. This computer remembers your choice.');"));
  // night：组头深灰（不是浅色）
  await evaluate("document.documentElement.setAttribute('data-theme', 'night');");
  await sleep(200);
  check("night：Tickets 组头深灰（不是浅灰 / 彩色）", await evaluate(`const bg = getComputedStyle(${head("7:00 AM")}.querySelector('td')).backgroundColor; return bg !== 'rgb(236, 239, 243)' && bg !== 'rgb(189, 189, 189)' && bg !== 'rgba(0, 0, 0, 0)' && !/^rgb\\(2[0-5]\\d, 2[0-5]\\d/.test(bg);`), await evaluate(`return getComputedStyle(${head("7:00 AM")}.querySelector('td')).backgroundColor;`));
  await evaluate("document.documentElement.removeAttribute('data-theme');");

  // 手机 390px：组头短写、钉左、整页不晃
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await openPage(ANT);
  await waitFor(`${heads}.length >= 3`, 20000);
  await sleep(300);
  check("153 手机：组头只写「7:00 AM」+ 几单几人（产品名、细分收掉）", await evaluate(`const h = ${head("7:00 AM")}; const vis = (e) => e.getBoundingClientRect().width > 0; const spans = [...h.querySelectorAll('label span')]; const shown = spans.filter(vis).map((s) => s.textContent.trim()); return shown.includes('7:00 AM') && !shown.some((t) => t.includes('Antelope Tickets')) && !h.innerText.includes('Adult');`), await evaluate(`return ${head("7:00 AM")}.innerText;`));
  check("153 手机：组头钉在左边（sticky）", await evaluate(`return getComputedStyle(${head("7:00 AM")}.querySelector('td > span')).position === 'sticky';`));
  check("153 手机 390px：整页不左右晃", await evaluate("return document.documentElement.scrollWidth <= window.innerWidth + 1;"));
  await cdp("Emulation.clearDeviceMetricsOverride");

  // Bus 节标题照旧（没有折叠、没有 data-session）
  await ctl({ sessions: false, rezdyTix: false, cfmMix: false, sections: true, prefs: { bus: null, tickets: null } });
  await openPage(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
  await waitFor("document.querySelector('tr[data-section]')", 20000);
  check("153 Bus 节标题照旧：没有 ▸ / ▾、没有 Expand all", await evaluate("return !document.querySelector('[data-fold]') && !document.querySelector('[data-session-tools]') && !document.querySelector('tr[data-session]');"));
  await ctl({ sections: false });
}

// ── 150 Notes（G321 v171；Annie「notes可以先上」「动手」；样子先按推荐：单行、Bus + Tickets、CSV 带）──
async function notesChecks() {
  const note = (o, leg = "") => `document.querySelector('tr[data-row^="${o}|"]${leg ? `[data-row$="|return"]` : `:not([data-row$="|return"])`} input[data-note]')`;
  const noteRow = (o) => `document.querySelector('tr[data-row^="${o}|"]:not([data-row$="|return"])')`;
  const saveBtn = (o) => `${noteRow(o)}.querySelector('[data-note-save]')`;
  await ctl({ sections: false, notes: false, prefs: { bus: null, tickets: null } });

  // 旧后端（行上没有 note）：没有 Notes 列。
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor("$box('CHD1001')", 20000);
  check("Notes：旧后端（行上没有 note）⇒ 没有 Notes 列", await evaluate("return !$heads().includes('Notes') && !document.querySelector('input[data-note]');"));

  await ctl({ notes: true, noteTwin: true });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${note("CHD1001")}`, 20000);
  check("Notes：Bus 标签有 Notes 列，放最后（题 4 A）", await evaluate("const h = $heads(); return h[h.length - 1] === 'Notes';"), await evaluate("return $heads().join('|');"));
  check("Notes：单行输入框（题 7 A），灰字 Add note，没改时没有 Save", await evaluate(`const i = ${note("CHD1001")}; return i.type === 'text' && i.placeholder === 'Add note' && i.maxLength === 1000 && !${saveBtn("CHD1001")};`));
  let from = (await mockLog()).length;
  check("Notes：fields= 请求里不带前端自己的 _note 列", (await since(0, (e) => e.path === "/api/manifests")).every((e) => !e.query.includes("_note")));

  // 改了 → Save（蓝）→ PUT → 绿字 Saved；往返两段一起变。
  await evaluate(`$setValue(${note("CHD1002")}, '  Took a cab to TI  ');`);
  await waitFor(`${saveBtn("CHD1002")}`);
  check("Notes：改了旁边出蓝色 Save（提交键 #3b82f6）、还没发请求", (await evaluate(`return getComputedStyle(${saveBtn("CHD1002")}).backgroundColor;`)) === "rgb(59, 130, 246)" && !(await since(from, (e) => e.path === "/api/manifests/notes")).length);
  await evaluate(`${saveBtn("CHD1002")}.click();`);
  await waitFor(`${noteRow("CHD1002")}.querySelector('[data-note-saved]')`, 10000);
  const put = (await since(from, (e) => e.path === "/api/manifests/notes"))[0];
  check("Notes：按 Save ⇒ PUT /api/manifests/notes {order_number, product_code, tour_date, note}（去掉首尾空格）", put?.method === "PUT" && put.body.order_number === "CHD1002" && !!put.body.product_code && put.body.tour_date === today && put.body.note === "Took a cab to TI" && Object.keys(put.body).length === 4, JSON.stringify(put?.body));
  check("Notes：存好绿字 Saved（#047857）", (await evaluate(`return getComputedStyle(${noteRow("CHD1002")}.querySelector('[data-note-saved]')).color;`)) === "rgb(4, 120, 87)");
  check("Notes：往返 shuttle 回程那一行同一条，跟着一起变", await evaluate(`return ${note("CHD1002", "return")}?.value === 'Took a cab to TI';`), await evaluate(`return ${note("CHD1002", "return")}?.value;`));
  check("Notes：鼠标移上去写全文 + 谁、几点改的", await evaluate(`const t = ${note("CHD1002")}.title; return t.startsWith('Took a cab to TI') && t.includes('ZZ Test Staff');`), await evaluate(`return ${note("CHD1002")}.title;`));

  // Enter 存、Esc 还原。
  from = (await mockLog()).length;
  await evaluate(`$setValue(${note("CHD1001")}, 'Sits front row');`);
  await evaluate(`${note("CHD1001")}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));`);
  await waitFor(`${noteRow("CHD1001")}.querySelector('[data-note-saved]')`, 10000);
  check("Notes：Enter 也存", (await since(from, (e) => e.path === "/api/manifests/notes")).some((e) => e.body.note === "Sits front row"));
  await evaluate(`$setValue(${note("CHD1001")}, 'typo');`);
  await evaluate(`${note("CHD1001")}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);
  await sleep(200);
  check("Notes：Esc 还原成存着的、Save 收起", await evaluate(`return ${note("CHD1001")}.value === 'Sits front row' && !${saveBtn("CHD1001")};`));

  // 重新打开还在（后端存了）。
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${note("CHD1001")}?.value === 'Sits front row'`, 20000);
  check("Notes：重新打开页面还在", true);

  // SA-4：备注是 staff 自由文本，只当纯文字——HTML 不执行、不变成元素；title 也是原样字符串。
  const XSS = `<img src=x onerror="window.__xss=1"><b>bold</b>`;
  await evaluate(`window.__xss = undefined; $setValue(${note("CHD1003")} || ${note("CHD1001")}, ${JSON.stringify(XSS)});`);
  const xssOrder = (await evaluate(`return !!${note("CHD1003")};`)) ? "CHD1003" : "CHD1001";
  await evaluate(`${saveBtn(xssOrder)}.click();`);
  await waitFor(`${noteRow(xssOrder)}.querySelector('[data-note-saved]')`, 10000);
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${note(xssOrder)}?.value === ${JSON.stringify(XSS)}`, 20000);
  await sleep(500);
  check("SA-4：HTML 样的备注原样当文字显示（输入框值、title 都是原字符串），页面上没有多出 img / b，onerror 没执行", await evaluate(`const r = ${noteRow(xssOrder)}; const i = ${note(xssOrder)}; return i.value === ${JSON.stringify(XSS)} && i.title.startsWith(${JSON.stringify(XSS)}) && !r.querySelector('img') && !r.querySelector('b') && window.__xss === undefined;`));
  // 以公式字符开头的备注导出 CSV 前面加 '（lib/csv.ts 的防公式注入，同其他文字列）。
  await evaluate(`$setValue(${note(xssOrder)}, '=HYPERLINK("x")');`);
  await evaluate(`${saveBtn(xssOrder)}.click();`);
  await waitFor(`${noteRow(xssOrder)}.querySelector('[data-note-saved]')`, 10000);
  await evaluate("window.__blob = null; const o = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blob = b; return o(b); }; HTMLAnchorElement.prototype.click = function () {};");
  if (await evaluate("return !!$btn('↓ Export CSV');")) {
    await evaluate("await $export();");
    await waitFor("window.__blob");
    const csvText = await evaluate("return await window.__blob.text();");
    check("SA-4：= 开头的备注导出 CSV 时前面加 '（不会被 Excel 当公式）", csvText.includes(`"'=HYPERLINK(""x"")"`), csvText.split("\r\n").find((l) => l.includes(xssOrder)));
  }
  // 还原（CHD1001 后面的检查要它是 Sits front row）。
  await evaluate(`$setValue(${note(xssOrder)}, ${JSON.stringify(xssOrder === "CHD1001" ? "Sits front row" : "")});`);
  await evaluate(`${saveBtn(xssOrder)}.click();`);
  await waitFor(`${noteRow(xssOrder)}.querySelector('[data-note-saved]')`, 10000);
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${note("CHD1001")}?.value === 'Sits front row'`, 20000);

  // 存失败：红字照后端原话，输入保留。
  await ctl({ note404: true });
  await evaluate(`$setValue(${note("CHD1001")}, 'Paid balance at desk');`);
  await evaluate(`${saveBtn("CHD1001")}.click();`);
  await waitFor(`${noteRow("CHD1001")}.querySelector('[role=alert]')`, 10000);
  check("Notes：存不上 ⇒ 红字「Not saved: 后端原话」、输入保留", await evaluate(`const a = ${noteRow("CHD1001")}.querySelector('[role=alert]'); return a.textContent.trim() === 'Not saved: That booking is no longer on this date. Reload the page.' && getComputedStyle(a).color === 'rgb(163, 45, 45)' && ${note("CHD1001")}.value === 'Paid balance at desk';`), await evaluate(`return ${noteRow("CHD1001")}.querySelector('[role=alert]')?.textContent;`));
  await ctl({ note404: false });

  // 没存的备注：点站内链接先问（同 Cfm #）。
  await evaluate("window.__confirmMsg = null; window.confirm = (m) => { window.__confirmMsg = m; return false; };");
  await evaluate("const a = [...document.querySelectorAll('a[href^=\"/\"]')].find((x) => !x.target && !x.closest('table')); a.click();");
  await sleep(300);
  check("Notes：有没存的备注时跳页先问「A note you typed is not saved yet. Leave without saving?」", (await evaluate("return window.__confirmMsg;")) === "A note you typed is not saved yet. Leave without saving?" && (await evaluate("return location.pathname;")) === "/manifests", await evaluate("return window.__confirmMsg;"));
  await evaluate(`${note("CHD1001")}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);

  // Export CSV 带 Notes（照屏幕上的列）。
  await evaluate("window.__blob = null; const orig = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blob = b; return orig(b); }; HTMLAnchorElement.prototype.click = function () {};");
  const exp = await evaluate("return !!$btn('↓ Export CSV');");
  if (exp) {
    await evaluate("await $export();");
    await waitFor("window.__blob");
    const lines = (await evaluate("return await window.__blob.text();")).replace(/^﻿/, "").split("\r\n");
    const head = lines[0].split(",");
    const col = head.indexOf("Notes");
    const r1 = lines.find((l) => l.includes("CHD1001"));
    check("Notes：Export CSV 带 Notes 列（题 6 推荐），值对", col === head.length - 2 && !!r1 && r1.includes("Sits front row"), `${lines[0]} / ${r1}`);
  }

  // ☰ Columns：Notes 在 Our fields 里、默认勾着；关掉 ⇒ 列没了、记 -_note。
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${note("CHD1001")}`, 20000);
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  check("Notes：☰ Columns 里有 Notes、默认勾着", await evaluate("const l = [...$dialog().querySelectorAll('label')].find((x) => x.textContent.trim() === 'Notes'); return !!l && l.querySelector('input').checked;"));
  await evaluate("$tick('Notes', false);");
  from = (await mockLog()).length;
  await evaluate("$btn('Apply for all', $dialog()).click();");
  await waitFor("!$dialog()");
  await waitFor("!$heads().includes('Notes')", 10000);
  const pput = (await since(from, (e) => e.path === "/api/user-prefs/manifest_cols_bus" && e.method === "PUT"))[0];
  const sharedCols = pput ? JSON.parse(pput.body.value).shared : [];
  check("Notes：关掉 ⇒ 列没了，存的列里记 -_note（以后不再自动加）", sharedCols.includes("-_note") && !sharedCols.includes("_note"), JSON.stringify(sharedCols));
  const reqs = await since(from, (e) => e.path === "/api/manifests");
  check("Notes：存过的列请求里也不带 _note / -_note", reqs.every((e) => !e.query.includes("_note")), JSON.stringify(reqs.map((e) => e.query)));
  await ctl({ prefs: { bus: null, tickets: null } });

  // Tickets 有；Admin fee、Show hidden rows 没有（题 9 推荐）。
  await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
  await waitFor(`${note("CHD2001")}`, 20000);
  check("Notes：Tickets 标签也有 Notes 列", await evaluate("return $heads().includes('Notes');"));
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor("$box('CHD1001')", 20000);
  await evaluate("document.querySelector('input[aria-label=\"Show hidden rows\"]').click();");
  await waitFor("document.querySelector('[data-hidden-pill]')");
  await evaluate("document.querySelector('[data-hidden-pill]').click();");
  await waitFor("document.querySelector('[data-hidden-section]')");
  check("Notes：Show hidden rows 的表里没有 Notes", await evaluate("const t = document.querySelector('[data-hidden-section]'); return ![...t.querySelectorAll('th')].some((th) => th.textContent.trim() === 'Notes') && !t.querySelector('input[data-note]');"));
  await ctl({ adminFee: true, superAdmin: true });
  await openPage(`${APP}/manifests?tab=admin_fee&pill=p%3APLU3N8`);
  await waitFor("document.querySelector('tr[data-row^=\"CHD-88057\"]')", 20000);
  check("Notes：Admin fee 标签没有 Notes", await evaluate("return !$heads().includes('Notes') && !document.querySelector('input[data-note]');"));
  await ctl({ adminFee: false, superAdmin: false });

  // 只读（没勾 manifests.edit）：看得到，不能改。
  await ctl({ staffPerms: ["manifests.view", "manifests.send"] });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${note("CHD1001")}`, 20000);
  check("Notes：没有 manifests.edit ⇒ 只读、看得到内容、没有 Add note", await evaluate(`const i = ${note("CHD1001")}; return i.readOnly && i.value === 'Sits front row' && i.placeholder === '';`));
  await ctl({ staffPerms: null });

  check("Notes：How to use 加了 Notes 那一句（原文）", await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')); return [...d.querySelectorAll('li')].some(l => l.textContent.replace(/\\s+/g, ' ').trim() === 'Notes (Bus Tour and Tickets): ★ Notes for staff about this order and product. The cell shows the newest one; click +N more to see them all, or Add to write a new one. Type @ to mention a teammate or a team; they get a Notice. Notes are only added, never changed. They aren’t printed and aren’t sent to guests. Partners can read them but can’t add notes or be mentioned. The same notes show in Order details and in the Tracking chat window.');"));
  await ctl({ notes: false, noteTwin: false });
}

// ── 152（Annie「152 同意推荐，动手」）：点订单号在新标签页打开 Order details ──
async function orderLinkChecks() {
  const link = (o) => `document.querySelector('tr[data-row^="${o}|"] a[data-order-link], tr[data-hidden-row^="${o}|"] a[data-order-link]')`;
  const linkOk = (o) =>
    evaluate(`const a = ${link(o)}; return !!a && a.getAttribute('href') === '/orders/' + encodeURIComponent('${o}') && a.target === '_blank' && (a.rel || '').includes('noopener') && a.title === 'Open order details in a new tab' && a.textContent.trim() === '${o}';`);
  // 整个格子都能点：格子的两个角都落在链接上（::after 铺满 td）。
  const fillsCell = (o) =>
    evaluate(`const a = ${link(o)}; const td = a.closest('td'); const r = td.getBoundingClientRect(); const pts = [[r.left + 3, r.top + 3], [r.right - 3, r.bottom - 3]]; return pts.every(([x, y]) => { const e = document.elementFromPoint(x, y); return e === a || a.contains(e); });`);
  await ctl({ sections: false, hiddenMode: "today" });

  // Bus
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${link("CHD1001")}`, 20000);
  check("152 Bus：订单号是链接 /orders/<encodeURIComponent>、新标签页、noopener、提示 Open order details in a new tab", await linkOk("CHD1001"));
  check("152 Bus：样子照 Order List——蓝字不变、平时没下划线、不是按钮（没有底色）", await evaluate(`const a = ${link("CHD1001")}; const s = getComputedStyle(a); const td = getComputedStyle(a.closest('td')); return s.textDecorationLine === 'none' && s.color === td.color && (td.color === 'rgb(55, 138, 221)' || td.color === 'rgb(125, 211, 252)') && s.backgroundColor === 'rgba(0, 0, 0, 0)' && a.tagName === 'A';`), await evaluate(`return getComputedStyle(${link("CHD1001")}).color;`));
  check("152 勾选框还是单独一格：订单号格子里没有勾选框", await evaluate(`return !${link("CHD1001")}.closest('td').querySelector('input');`));

  // 152 回退修（Annie「…弄成还是可以复制，而不是复制链接」）：电脑上字能拖选 / 双击选中，复制到的是纯单号。
  check("152 复制：电脑上不再铺满整格（::after 没了），链接不能拖、字可以选", await evaluate(`const a = ${link("CHD1001")}; const after = getComputedStyle(a, '::after'); return (after.content === 'none' || after.content === 'normal' || after.position !== 'absolute') && a.draggable === false && getComputedStyle(a).userSelect !== 'none';`), await evaluate(`const a = ${link("CHD1001")}; const s = getComputedStyle(a, '::after'); return JSON.stringify({ content: s.content, position: s.position, draggable: a.draggable, userSelect: getComputedStyle(a).userSelect });`));
  const copied = await evaluate(`const a = ${link("CHD1001")}; const r = document.createRange(); r.selectNodeContents(a); const s = getSelection(); s.removeAllRanges(); s.addRange(r); let out = null; const spy = (e) => { out = { text: e.clipboardData.getData('text/plain'), html: e.clipboardData.getData('text/html'), prevented: e.defaultPrevented }; }; window.addEventListener('copy', spy); const ev = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() }); a.dispatchEvent(ev); window.removeEventListener('copy', spy); s.removeAllRanges(); return out;`);
  check("152 复制：选中订单号 Ctrl+C ⇒ 剪贴板只有纯单号 CHD1001（没有链接 / HTML）", !!copied && copied.text === "CHD1001" && copied.html === "" && copied.prevented === true, JSON.stringify(copied));
  const selClick = await evaluate(`const a = ${link("CHD1001")}; const r = document.createRange(); r.selectNodeContents(a); getSelection().removeAllRanges(); getSelection().addRange(r); let prevented = null; const spy = (e) => { if (e.target.closest && e.target.closest('a[data-order-link]')) prevented = e.defaultPrevented; }; window.addEventListener('click', spy); a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); window.removeEventListener('click', spy); getSelection().removeAllRanges(); return prevented;`);
  check("152 复制：已经选中了单号时松开 / 点一下 ⇒ 不开新标签页", selClick === true, String(selClick));
  const dbl = await evaluate(`const a = ${link("CHD1001")}; let prevented = null; const spy = (e) => { if (e.target.closest && e.target.closest('a[data-order-link]')) prevented = e.defaultPrevented; }; window.addEventListener('click', spy); a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })); window.removeEventListener('click', spy); return prevented;`);
  check("152 复制：双击的第二下 ⇒ 不再开一个标签页", dbl === true, String(dbl));
  const single = await evaluate(`const a = ${link("CHD1001")}; getSelection().removeAllRanges(); let prevented = null; const spy = (e) => { if (e.target.closest && e.target.closest('a[data-order-link]')) { prevented = e.defaultPrevented; e.preventDefault(); } }; window.addEventListener('click', spy); a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); window.removeEventListener('click', spy); return prevented;`);
  check("152 复制：没选字时单击照旧（页面不拦，交给浏览器开新标签页）", single === false, String(single));

  // 勾选、没存的改动不受影响：勾上一行、改 Cfm # 不存，再点订单号——页面不跳、不拦、都还在。
  await evaluate("$box('CHD1001').click();");
  await waitFor("$box('CHD1001').checked");
  const cfmBox = await evaluate("return !!$cfm('CHD1001');");
  if (cfmBox) await evaluate("$setValue($cfm('CHD1001'), 'ZZ-152');");
  const before = await evaluate("return location.href;");
  // 点一下订单号（JS 点击：浏览器把新标签页当弹窗挡掉，正好不会真开；真鼠标点在 headless 里开新标签页后会卡住后面的检查）。
  // 看两件事：页面自己没有拦这次点击（离开拦截放过 target=_blank，defaultPrevented 为 false），而且这一页没跳。
  const clickRes = await evaluate(`const a = ${link("CHD1001")}; let prevented = null; const spy = (e) => { if (e.target.closest && e.target.closest('a[data-order-link]')) prevented = e.defaultPrevented; }; window.addEventListener('click', spy); a.click(); window.removeEventListener('click', spy); await new Promise((r) => setTimeout(r, 800)); return { prevented, href: location.href };`);
  check("152 点订单号：页面不拦这次点击（交给浏览器开新标签页）", clickRes.prevented === false, JSON.stringify(clickRes));
  check(`152 点订单号：这一页没跳、没有离开拦截框，勾选还在${cfmBox ? "、没存的 Cfm # 还在" : ""}`, (await evaluate("return location.href;")) === before && (await evaluate(`return $box('CHD1001').checked && !document.querySelector('[role=alertdialog]')${cfmBox ? " && $cfm('CHD1001').value === 'ZZ-152'" : ""};`)));

  // Tickets
  await openPage(`${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`);
  await waitFor(`${link("CHD2001")}`, 20000);
  check("152 Tickets：订单号是链接（同 Bus）", await linkOk("CHD2001"));

  // Show hidden rows
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor("$box('CHD1001')", 20000);
  await evaluate("document.querySelector('input[aria-label=\"Show hidden rows\"]').click();");
  await waitFor("document.querySelector('[data-hidden-pill]')");
  await evaluate("document.querySelector('[data-hidden-pill]').click();");
  await waitFor("document.querySelector('[data-hidden-section]')");
  check("152 Hidden rows：订单号也是链接（同 Bus）", await linkOk("CHD-88057"));

  // Admin fee
  await ctl({ adminFee: true, superAdmin: true });
  await openPage(`${APP}/manifests?tab=admin_fee&pill=p%3APLU3N8`);
  await waitFor(`${link("CHD-88057")}`, 20000);
  check("152 Admin fee：订单号也是链接，单号里的 - 照原样（encodeURIComponent）", await linkOk("CHD-88057"));
  await ctl({ adminFee: false, superAdmin: false });

  // How to use
  check("152 How to use 加了那一句（原文）", await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')); return [...d.querySelectorAll('li')].some(l => l.textContent.replace(/\\s+/g, ' ').trim() === 'Click an order number to open that order’s Order details in a new tab. This page stays as it is, with your ticked rows and unsaved changes. On Order details, Open in Main manifest → brings you back to that order’s rows here.');"));

  // 手机 390px：点得到
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${link("CHD1001")}`, 20000);
  await evaluate(`${link("CHD1001")}.scrollIntoView({ block: 'center', inline: 'center' });`);
  await sleep(300);
  check("152 手机 390px：订单号是链接、整个格子都能点", (await linkOk("CHD1001")) && (await fillsCell("CHD1001")));
  check("152 手机 390px：整页不左右晃", await evaluate("return document.documentElement.scrollWidth <= window.innerWidth + 1;"));
  await cdp("Emulation.clearDeviceMetricsOverride");
}

async function waiverChecks() {
  const BRENDA = `${APP}/manifests?date=${today}&tab=tickets&pill=t%3Abrenda`;
  const ANT = `${APP}/manifests?date=${today}&tab=tickets&pill=t%3Aantelope`;
  const wInput = (o) => `document.querySelector('input[aria-label^="Waiver link for ${o}"]')`;
  const wCell = (o) => `document.querySelector('[data-waiver-cell="${o}"]')`;
  const tr = (o) => `document.querySelector('tr[data-row^="${o}"]')`;
  let from;

  // 旧后端（行上没有 waiver_link_required）：和现在一样。
  await ctl({ waiver: false, role: "staff", staffPerms: null, partnerCodes: null, prefs: { bus: null, tickets: null }, clearCfm: true, seedCfm: true });
  await openPage(ANT);
  check("旧后端：门票没有 Waiver link 列、没有 Upload waiver links", await evaluate("return !$heads().includes('Waiver link') && (!$btn('↑ Upload waiver links') || $btn('↑ Upload waiver links').hidden);"));

  await ctl({ waiver: true, seedWaiver: true });
  from = (await mockLog()).length;
  await openPage(BRENDA);
  await waitFor("$heads().includes('Waiver link')", 20000);
  {
    const reqs = await since(from, isList);
    const last = reqs[reqs.length - 1];
    check("没存过列、胶囊里有要 waiver 的单：再按默认列 + waiver 那几列拉一次", reqs.length >= 2 && !q(reqs[0]).get("fields") && (q(last).get("fields") || "").split(",").includes("waiver_link") && (q(last).get("fields") || "").split(",").includes("waiver_status"), reqs.map((r) => r.query).join(" || "));
  }
  check("题 1 A：Waiver link 列自动出现、紧跟在 Cfm # 后面；waiver 状态等辅助列不显示", await evaluate("const h = $heads(); return h[h.indexOf('Cfm #') + 1] === 'Waiver link' && !h.includes('Waiver status') && !h.includes('Waiver link by');"), await evaluate("return $heads().join('|');"));
  check("工具条有白色 ↑ Upload waiver links", await evaluate("const b = $btn('↑ Upload waiver links'); return !!b && !b.hidden && getComputedStyle(b).backgroundColor !== 'rgb(59, 130, 246)';"));
  check("不要 waiver 的单（CHD2105）没有格子", await evaluate(`return !${wCell("CHD2105")} && !${wInput("CHD2105")};`));
  check("要 waiver 没填（CHD2101）：红「No waiver link」、整行淡红", await evaluate(`const t = ${wCell("CHD2101")}.querySelector('[data-waiver-status=missing]'); return !!t && t.textContent === 'No waiver link' && ${tr("CHD2101")}.className.includes('bg-[#fdeceb]');`));
  check("填了的（CHD2102）：框里是链接、Open ↗ 新窗口打开、下面写谁", await evaluate(`const c = ${wCell("CHD2102")}; const a = c.querySelector('[data-waiver-open]'); return ${wInput("CHD2102")}.value === 'https://waiver.example.com/s/B2' && a.href === 'https://waiver.example.com/s/B2' && a.target === '_blank' && a.rel.includes('noopener') && c.textContent.includes('veronica') && !c.querySelector('[data-waiver-status]');`));
  check("发过又改了（CHD2103）：黄「Changed since sent」", await evaluate(`const t = ${wCell("CHD2103")}.querySelector('[data-waiver-status=changed]'); return !!t && t.textContent === 'Changed since sent';`));
  check("表头上方黄字提示写到 Cfm # 和 waiver link", await evaluate("return document.body.textContent.includes('Orders without a Cfm # or a waiver link, or with a Cfm # under 6 digits, are stopped when you send; you can still Send anyway. Click the cell to fill one in anytime.');"));

  await openPage(ANT);
  await waitFor("$heads().includes('Cfm #')", 20000);
  check("同标签另一颗胶囊没有要 waiver 的单（Antelope）：没有这一列、没有上传键", await evaluate("return !$heads().includes('Waiver link') && (!$btn('↑ Upload waiver links') || $btn('↑ Upload waiver links').hidden);"));
  await openPage(BRENDA);
  await waitFor("$heads().includes('Waiver link')", 20000);

  // 格子：坏链接红字、Esc 放弃、好链接 Save。
  from = (await mockLog()).length;
  await evaluate(`const el = ${wInput("CHD2101")}; $setValue(el, 'ftp://nope'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));`);
  await waitFor(`${wCell("CHD2101")}.textContent.includes('Not saved:')`);
  check("坏链接按 Enter：后端 400 原话红字、输入保留、Save 还在", await evaluate(`const c = ${wCell("CHD2101")}; return c.textContent.includes('Not saved: Waiver link must be a full web address starting with http:// or https://.') && ${wInput("CHD2101")}.value === 'ftp://nope' && !!c.querySelector('[data-waiver-save]');`));
  await evaluate(`const el = ${wInput("CHD2101")}; el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);
  await sleep(150);
  check("Esc：放弃改动、红字收起", await evaluate(`return ${wInput("CHD2101")}.value === '' && !${wCell("CHD2101")}.textContent.includes('Not saved') && !${wCell("CHD2101")}.querySelector('[data-waiver-save]');`));
  await evaluate(`$setValue(${wInput("CHD2101")}, ' https://waiver.example.com/s/B1 ');`);
  await sleep(150);
  check("改了：格旁出蓝色 Save", await evaluate(`const b = ${wCell("CHD2101")}.querySelector('[data-waiver-save]'); return !!b && getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)';`));
  from = (await mockLog()).length;
  await evaluate(`${wCell("CHD2101")}.querySelector('[data-waiver-save]').click();`);
  await waitFor(`${wCell("CHD2101")}.querySelector('[data-waiver-saved]')`);
  {
    const put = (await since(from, (e) => e.path === "/api/manifests/waiver-link"))[0];
    check("Save：PUT 订单号 + 产品 + 团期 + 去空格的链接", put && put.method === "PUT" && JSON.stringify(put.body) === JSON.stringify({ order_number: "CHD2101", product_code: "BREN1", tour_date: today, waiver_link: "https://waiver.example.com/s/B1" }), JSON.stringify(put));
  }
  check("存好：绿 Saved、红标签和整行淡红都没了、出 Open ↗", await evaluate(`const c = ${wCell("CHD2101")}; return getComputedStyle(c.querySelector('[data-waiver-saved]')).color === 'rgb(4, 120, 87)' && !c.querySelector('[data-waiver-status]') && !!c.querySelector('[data-waiver-open]') && !${tr("CHD2101")}.className.includes('bg-[#fdeceb]');`));

  // ☰ Columns 关掉 / 再打开。
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  check("☰ Columns 里 Waiver link 是勾着的", await evaluate("const l = [...$dialog().querySelectorAll('label')].find(l => l.textContent.trim() === 'Waiver link'); return !!l && l.querySelector('input').checked;"));
  await evaluate("$tick('Waiver link', false);");
  from = (await mockLog()).length;
  await evaluate("$btn('Apply for all', $dialog()).click();");
  await waitFor("!$dialog() && !$heads().includes('Waiver link')");
  {
    const put = (await since(from, (e) => e.path === "/api/user-prefs/manifest_cols_tickets" && e.method === "PUT"))[0];
    const v = put && JSON.parse(put.body.value);
    const reqs = await since(from, isList);
    check("关掉：存的列里记「-waiver_link」、不再自动加；发给后端的 fields 不带「-」", !!v && v.shared.includes("-waiver_link") && !v.shared.includes("waiver_link") && reqs.every((r) => !(q(r).get("fields") || "").includes("-")), put && put.body.value);
  }
  await evaluate("$btn('☰ Columns').click();");
  await waitFor("$dialog()");
  await evaluate("$tick('Waiver link', true);");
  from = (await mockLog()).length;
  await evaluate("$btn('Apply for all', $dialog()).click();");
  await waitFor("!$dialog() && $heads().includes('Waiver link')");
  {
    const put = (await since(from, (e) => e.path === "/api/user-prefs/manifest_cols_tickets" && e.method === "PUT"))[0];
    const v = put && JSON.parse(put.body.value);
    check("再勾上：列回来、「-waiver_link」去掉", !!v && v.shared.includes("waiver_link") && !v.shared.includes("-waiver_link"), put && put.body.value);
  }
  await ctl({ prefs: { bus: null, tickets: null } });

  // 发送：缺 Cfm # / 缺 waiver link 合一条、Send anyway。
  await ctl({ seedWaiver: true });
  await openPage(BRENDA);
  await waitFor(`${wCell("CHD2104")}`, 20000);
  await evaluate("$box('CHD2102').click(); $box('CHD2104').click(); $box('CHD2101').click();");
  await evaluate("$btn('Send reminder', $bar()).click();");
  await waitFor("document.querySelector('[data-soft-blocked]')");
  check("点发送：红条合一条、逐单写缺什么（CHD2104「No Cfm #, No waiver link」、CHD2101「No waiver link」）", await evaluate("const a = document.querySelector('[role=alert]'); const li = (o) => a.querySelector('[data-soft-block=\"' + o + '\"]')?.textContent; return li('CHD2104') === 'CHD2104 — No Cfm #, No waiver link' && li('CHD2101') === 'CHD2101 — No waiver link' && !li('CHD2102') && !!$btn('Skip & send 1', a) && !!$btn('Send anyway 3', a) && !$dialog();"), await evaluate("return document.querySelector('[role=alert]')?.textContent;"));
  await evaluate("$btn('Send anyway', document.querySelector('[role=alert]')).click();");
  await waitFor("$dialog()");
  check("Send anyway：弹窗写明各缺什么、Send Log 留痕", await evaluate("const n = $dialog().querySelector('[data-send-anyway-note]'); return !!n && n.textContent.includes('CHD2104 (No Cfm #, No waiver link)') && n.textContent.includes('CHD2101 (No waiver link)') && n.textContent.includes('will be sent separately') && n.textContent.includes('Send Log');"), await evaluate("return $dialog().querySelector('[data-send-anyway-note]')?.textContent;"));
  from = (await mockLog()).length;
  await evaluate("$btn('✉️ Send 3 reminders', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('sent.')");
  {
    const body = (await since(from, (e) => e.path === "/api/manifests/send-tickets"))[0]?.body;
    check("发送：三单都传，CHD2104 / CHD2101 进 send_anyway", body && body.row_keys.length === 3 && ["CHD2104", "CHD2101"].every((o) => (body.send_anyway || []).includes(o)), JSON.stringify(body));
  }
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");

  // 服务器拦下（没进 send_anyway）：红框 Not sent、原因合一条。
  await ctl({ seedWaiver: true, tkBlock: ["CHD2102"] });
  await openPage(BRENDA);
  await waitFor("$box('CHD2102')", 20000);
  await evaluate("$box('CHD2102').click();");
  await evaluate("$btn('Send reminder', $bar()).click();");
  await waitFor("$dialog()");
  await evaluate("$btn('✉️ Send 1 reminder', $dialog()).click();");
  await waitFor("$dialog()?.textContent.includes('skipped')");
  check("服务器拦下（发送那一刻才发现缺）：列在 Skipped 里写后端原因、可以勾 Send anyway", await evaluate("const t = $dialog().textContent; return t.includes('1 skipped') && t.includes('No Cfm #') && !!$dialog().querySelector('input[type=checkbox]');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor("!$dialog()");
  await ctl({ tkBlock: [] });

  // Changed since sent 当已发：淡黄行 + 标签，勾 Send anyway 才重发；重发后标签消失。
  await ctl({ seedWaiver: true });
  await openPage(BRENDA);
  await waitFor("$box('CHD2103')", 20000);
  await evaluate("$box('CHD2103').click();");
  await evaluate("$btn('Send reminder', $bar()).click();");
  await waitFor("$dialog()?.querySelector('[data-order=\"CHD2103\"]')");
  check("发送弹窗：CHD2103 淡黄（已发过）+「Waiver link changed after sent」+ Send anyway 勾选框", await evaluate("const r = $dialog().querySelector('[data-order=\"CHD2103\"]'); return r.className.includes('bg-[#fff8e1]') && r.querySelector('[data-waiver-changed]')?.textContent === 'Waiver link changed after sent' && !!r.querySelector('[data-again]');"));
  await evaluate("$dialog().querySelector('[data-again=\"CHD2103\"]').click();");
  await evaluate("[...$dialog().querySelectorAll('button')].find(b => /Send 1 reminder/.test(b.textContent)).click();");
  await waitFor("$dialog()?.textContent.includes('sent.')");
  await evaluate("$btn('Done', $dialog()).click();");
  await waitFor(`!$dialog() && ${wCell("CHD2103")} && !${wCell("CHD2103")}.querySelector('[data-waiver-status=changed]')`, 20000);
  check("重发成功后：Changed since sent 自动消失（照后端 waiver_status）", await evaluate(`return !${wCell("CHD2103")}.querySelector('[data-waiver-status]');`));

  // 上传：有表头。
  await ctl({ seedWaiver: true });
  await openPage(BRENDA);
  await waitFor("$btn('↑ Upload waiver links')", 20000);
  await evaluate("$btn('↑ Upload waiver links').click();");
  await waitFor("$dialog()");
  from = (await mockLog()).length;
  await setFile('input[aria-label="Waiver link spreadsheet"]', "waiver-upload.csv");
  await waitFor("$dialog().querySelector('[data-waiver-summary]')", 20000);
  {
    const pre = (await since(from, (e) => e.path === "/api/manifests/waiver-links/upload"))[0]?.body;
    check("选文件：先 apply=false 把 7 行都送去对比", pre && pre.apply === false && pre.tour_date === today && pre.items.length === 7 && pre.items[0].order_number === "CHD2101", JSON.stringify(pre));
  }
  const res = await evaluate("return [...$dialog().querySelectorAll('tr[data-waiver-result]')].map(r => r.dataset.waiverResult).join(',');");
  check("逐行结果：new / same / changed / not_found / not_waiver / duplicate×2", res === "new,same,changed,not_found,not_waiver,duplicate,duplicate", res);
  check("汇总：7 rows、New 1、Will replace 1、Same 1、Not found / Not a waiver order / Duplicate", await evaluate("const t = $dialog().querySelector('[data-waiver-summary]').textContent; return t.includes('7 rows read') && t.includes('New: 1') && t.includes('Will replace: 1') && t.includes('Same, skipped: 1') && t.includes('Not found: 1') && t.includes('Not a waiver order: 1') && t.includes('Duplicate in file: 2');"), await evaluate("return $dialog().querySelector('[data-waiver-summary]').textContent;"));
  check("黄框：1 单会被替换、其中 1 单客人已收到旧链接（CHD2103 发过）", await evaluate("const w = $dialog().querySelector('[data-waiver-warn]'); return !!w && w.textContent.includes('1 order already has a different waiver link') && w.textContent.includes('1 of them already got the ticket reminder');"), await evaluate("return $dialog().querySelector('[data-waiver-warn]')?.textContent;"));
  check("changed 行：旧链接划掉、新的绿色、写 already sent；客人名带出来", await evaluate("const r = $dialog().querySelector('tr[data-waiver-line=\"CHD2103\"]'); return r.textContent.includes('already sent') && !!r.querySelector('.line-through') && r.textContent.includes('ZZ Brenda Three');"));
  from = (await mockLog()).length;
  await evaluate("$btn('Save 2 links', $dialog()).click();");
  await waitFor("$dialog().querySelector('[data-waiver-done]')");
  {
    const ap = (await since(from, (e) => e.path === "/api/manifests/waiver-links/upload"))[0]?.body;
    check("题 2 A：按 Save 只把 new + changed 两行用 apply=true 传", ap && ap.apply === true && ap.items.map((i) => i.order_number).join(",") === "CHD2101,CHD2103", JSON.stringify(ap));
  }
  check("写好：绿字 Saved 1 new and replaced 1 waiver links", await evaluate("return $dialog().querySelector('[data-waiver-done]').textContent.includes('Saved 1 new and replaced 1 waiver links.');"));
  await evaluate("$btn('Close', $dialog()).click();");
  await waitFor(`!$dialog() && ${wInput("CHD2101")}?.value === 'https://waiver.example.com/s/B1'`, 20000);
  check("关掉后页面重拉：新链接在格子里", await evaluate(`return ${wInput("CHD2101")}.value === 'https://waiver.example.com/s/B1';`));

  // 上传：没有表头（题 3 A：第 1 列订单号、第 2 列链接，第一行也算）。
  await evaluate("$btn('↑ Upload waiver links').click();");
  await waitFor("$dialog()");
  await setFile('input[aria-label="Waiver link spreadsheet"]', "waiver-noheader.csv");
  await waitFor("$dialog().querySelector('[data-waiver-summary]')", 20000);
  const res2 = await evaluate("return [...$dialog().querySelectorAll('tr[data-waiver-result]')].map(r => r.dataset.waiverLine + ':' + r.dataset.waiverResult).join(',');");
  check("没有表头：3 行都读（第一行也是数据）——bad link / empty / changed", res2 === "CHD2104:bad_link,CHD2101:empty,CHD2102:changed", res2);
  check("bad link 行写后端原因", await evaluate("return $dialog().querySelector('tr[data-waiver-line=\"CHD2104\"]').textContent.includes('must be a full web address');"));
  {
    // 拖放：同点选一样先 apply=false 送去对比。
    const f0 = (await mockLog()).length;
    await dropChecks({ evaluate, waitFor, check, sleep }, {
      tag: "man Upload waiver links",
      target: 'input[aria-label="Waiver link spreadsheet"]',
      good: { name: "waiver-drop.csv", type: "text/csv", text: require("fs").readFileSync(path.join(__dirname, "waiver-upload.csv"), "utf8") },
      bad: { name: "waiver-drop.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
      badText: "This box takes .csv or .xlsx files only.",
      single: true,
      after: "$dialog().querySelectorAll('tr[data-waiver-result]').length === 7",
      afterName: "7 行进对比表",
      afterTimeout: 20000,
    });
    const pre = (await since(f0, (e) => e.path === "/api/manifests/waiver-links/upload"))[0]?.body;
    check("man Upload waiver links 拖放：先 apply=false 把 7 行送去对比（同点选）", pre && pre.apply === false && pre.items.length === 7, JSON.stringify(pre));
  }
  await evaluate("$btn('Close', $dialog()).click();");
  await waitFor("!$dialog()");

  // How to use 4 句。
  check("How to use 加了 4 句（Waiver link / Upload / No waiver link / Changed since sent）", await evaluate("const t = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')).textContent; return t.includes('in step 1 of Prepare for Your Tour') && t.includes('↑ Upload waiver links: upload a spreadsheet with two columns') && t.includes('then says the waiver link will be sent separately') && t.includes('The tag goes away once it is sent.');"));

  // 只读（没勾 manifests.edit）：看得到链接，不能改、不能上传。
  await ctl({ staffPerms: ["manifests.view", "manifests.send"] });
  await openPage(BRENDA);
  await waitFor(`${wCell("CHD2102")}`, 20000);
  check("只读：没有输入框、只显示链接和 Open ↗；没有 Upload waiver links", await evaluate(`return !${wInput("CHD2102")} && ${wCell("CHD2102")}.textContent.includes('https://waiver.example.com/s/B2') && !!${wCell("CHD2102")}.querySelector('[data-waiver-open]') && (!$btn('↑ Upload waiver links') || $btn('↑ Upload waiver links').hidden);`));
  await ctl({ staffPerms: null, waiver: false, prefs: { bus: null, tickets: null } });
}

// ── ★ Note 打通（Annie 2026-11-21 动手，preview 9BLMZq2ShCAZeVpbQ1j21A v3 第 1 节；后端合同 v1 第 5 点）──
async function staffNoteManifestChecks() {
  const row = (o) => `document.querySelector('tr[data-row^="${o}|"]:not([data-row$="|return"])')`;
  const pop = "document.querySelector('[data-staff-note-popover]')";
  await ctl({ sections: false, notes: true, noteTwin: false, sn: true, clearNotes: true, oldNote: null, snFail: null, prefs: { bus: null, tickets: null } });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${row("CHD1001")}?.querySelector('[data-staff-note-latest]')`, 20000);
  check("★ 有 staff_notes ⇒ Notes 列用 ★ Note，不再出旧的单行框", await evaluate("const h = $heads(); return h[h.length - 1] === 'Notes' && !document.querySelector('input[data-note]');"), await evaluate("return $heads().join('|');"));
  check("★ 格子里最新一条（★ + @ 高亮），一行截断（宽 ≤ 240px）", await evaluate(`const l = ${row("CHD1001")}.querySelector('[data-staff-note-latest]'); return l.textContent.includes('guest will be 10 min late') && !!l.querySelector('[data-mention=person]') && getComputedStyle(l).whiteSpace === 'nowrap' && getComputedStyle(l).textOverflow === 'ellipsis' && l.getBoundingClientRect().width <= 241;`));
  check("★ 多条 ⇒「+2 more」·「Add」", await evaluate(`return ${row("CHD1001")}.querySelector('[data-staff-note-more]')?.textContent === '+2 more' && ${row("CHD1001")}.querySelector('[data-staff-note-open]')?.textContent === 'Add';`));
  check("★ 没有备注 ⇒ 只有灰字「Add note」", await evaluate(`return !${row("CHD1002")}.querySelector('[data-staff-note-latest]') && ${row("CHD1002")}.querySelector('[data-staff-note-open]')?.textContent === 'Add note';`));
  await evaluate(`${row("CHD1001")}.querySelector('[data-staff-note-more]').click();`);
  await waitFor(pop, 5000);
  const items = await evaluate(`return [...${pop}.querySelectorAll('[data-staff-note]')].map(li => li.textContent);`);
  check("★ 点开小窗：这个产品的 + 整单的，最新在上，写谁 · 几点 · 从哪写的", items.length === 3 && items[0].includes("ZZ Test Lily") && items[0].includes("Main manifest") && items[1].includes("Tracking") && items[2].includes("Moved from old Notes"), JSON.stringify(items));
  check("★ 小窗里只有整单的那条标「Order note」，不出「For」选产品", (await evaluate(`return [...${pop}.querySelectorAll('[data-note-product]')].map(e => e.textContent).join('|');`)) === "Order note" && (await evaluate(`return !${pop}.querySelector('[data-staff-note-product]');`)));
  await evaluate(`const t = ${pop}.querySelector('textarea'); t.focus(); $setValue(t, 'ZZ Test from manifest');`);
  await sleep(200);
  // 打了字没加：点外面不关。
  await evaluate("document.querySelector('thead th').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));");
  await sleep(200);
  check("★ 框里打了字：点外面不关小窗", await evaluate(`return !!${pop};`));
  const from = (await mockLog()).length;
  await evaluate(`${pop}.querySelector('[data-staff-note-add]').click();`);
  await waitFor(`${pop}.querySelector('[data-staff-note-added]')`, 8000);
  const post = (await since(from, (e) => e.method === "POST" && e.path === "/api/staff-notes"))[0];
  check("★ 写的 ⇒ POST /api/staff-notes：这一行的单号、产品、source manifest", post && post.body.order_number === "CHD1001" && post.body.product_code === "ANT01" && post.body.source === "manifest" && post.body.body === "ZZ Test from manifest", JSON.stringify(post && post.body));
  check("★ 加好：格子换成新的一条、「+3 more」", await evaluate(`return ${row("CHD1001")}.querySelector('[data-staff-note-latest]').textContent.includes('ZZ Test from manifest') && ${row("CHD1001")}.querySelector('[data-staff-note-more]').textContent === '+3 more';`));
  await evaluate(`${pop}.querySelector('[data-staff-note-close]').click();`);
  await sleep(200);
  check("★ × 关小窗", await evaluate(`return !${pop};`));

  // Export CSV：Notes 用后端拼好的 staff_notes_csv（Q4 A）。
  await evaluate("window.__blob = null; const orig = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blob = b; return orig(b); }; HTMLAnchorElement.prototype.click = function () {};");
  if (await evaluate("return !!$btn('↓ Export CSV');")) {
    await evaluate("await $export();");
    await waitFor("window.__blob");
    const lines = (await evaluate("return await window.__blob.text();")).replace(/^﻿/, "").split("\r\n");
    const r1 = lines.find((l) => l.includes("CHD1001"));
    check("★ Export CSV：Notes 格是全部 ★ Note「名字 时间: 内容 | …」最新在前", !!r1 && /ZZ Test Staff [A-Z][a-z]{2} \d+ \d+:\d\d [AP]M: ZZ Test from manifest \| ZZ Test Lily .*: @ZZ Test Max guest will be 10 min late, please wait \| ZZ Test Max .*Guest asked for vegetarian lunch\. \| ZZ Test Annie .*Pickup at main lobby\./.test(r1), r1);
  }

  // 旧 Notes 框写的（manifest_notes）还没搬进 ★ Note（Annie 还没跑搬家 SQL，生产 0 行）：后端 c76644da 照样回 note，每行也带 staff_notes ⇒ 旧的照样显示、CSV 也有。
  // CHD1001 的旧备注跟已经搬过来的那条（source migrated）一样 ⇒ 不再另出一条。
  await ctl({ oldNote: { order: "CHD1002", code: "ANT01", note: "ZZ Test old box note", updated_by: "ZZ Test Old", updated_at: "2026-11-15T18:00:00+00:00" } });
  const moreBefore = await evaluate(`return ${row("CHD1001")}.querySelector('[data-staff-note-more]')?.textContent ?? '';`);
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${row("CHD1002")}?.querySelector('[data-staff-note-latest]')`, 20000);
  check("★ 旧 Notes 框写的还没搬：格子里照样显示（当最旧的一条）", await evaluate(`return ${row("CHD1002")}.querySelector('[data-staff-note-latest]').textContent.includes('ZZ Test old box note') && ${row("CHD1002")}.querySelector('[data-staff-note-open]')?.textContent === 'Add';`));
  await evaluate(`${row("CHD1002")}.querySelector('[data-staff-note-open]').click();`);
  await waitFor(pop, 5000);
  const oldItems = await evaluate(`return [...${pop}.querySelectorAll('[data-staff-note]')].map(e => e.textContent.replace(/\\s+/g, ' ').trim());`);
  check("★ 旧备注在小窗里：写谁 · 几点，不标从哪写的", oldItems.length === 1 && oldItems[0].includes("ZZ Test Old") && oldItems[0].includes("11/15/2026") && oldItems[0].includes("ZZ Test old box note") && !/Moved from old Notes|Main manifest|Tracking/.test(oldItems[0]), JSON.stringify(oldItems));
  await evaluate(`${pop}.querySelector('[data-staff-note-close]').click();`);
  await ctl({ oldNote: { order: "CHD1001", code: "ANT01", note: "Pickup at main lobby.", updated_by: "ZZ Test Annie", updated_at: "2026-11-18T18:30:00+00:00" } });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${row("CHD1001")}?.querySelector('[data-staff-note-more]')`, 20000);
  check("★ 旧备注已经搬进 ★ Note（migrated、正文一样）⇒ 不出两次", (await evaluate(`return ${row("CHD1001")}.querySelector('[data-staff-note-more]').textContent;`)) === moreBefore, `${moreBefore} → ${await evaluate(`return ${row("CHD1001")}.querySelector('[data-staff-note-more]').textContent;`)}`);
  await ctl({ oldNote: { order: "CHD1002", code: "ANT01", note: "ZZ Test old box note", updated_by: "ZZ Test Old", updated_at: "2026-11-15T18:00:00+00:00" } });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${row("CHD1002")}?.querySelector('[data-staff-note-latest]')`, 20000);
  await evaluate("window.__blob = null; const orig2 = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blob = b; return orig2(b); }; HTMLAnchorElement.prototype.click = function () {};");
  if (await evaluate("return !!$btn('↓ Export CSV');")) {
    await evaluate("await $export();");
    await waitFor("window.__blob");
    const l2 = (await evaluate("return await window.__blob.text();")).replace(/^﻿/, "").split("\r\n").find((l) => l.includes("CHD1002"));
    check("★ Export CSV：旧备注也在 Notes 格「ZZ Test Old Nov 15 10:00 AM: ZZ Test old box note」", !!l2 && l2.includes("ZZ Test Old Nov 15 10:00 AM: ZZ Test old box note"), l2);
  }

  // partner 只读（Annie 2026-11-22「partner 都能看」；后端 c76644da 给 partner 的行也带 staff_notes）：看得到，没有 Add、没有输入框、没有 @，不调 /api/staff-notes*。
  await ctl({ partner: true, partnerCodes: ["manifests.view"] });
  const pBefore = (await mockLog()).length;
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${row("CHD1001")}?.querySelector('[data-staff-note-latest]')`, 20000);
  check("★ partner：Notes 格照出 ★ Note（最新一条 + more）", await evaluate(`return ${row("CHD1001")}.querySelector('[data-staff-note-latest]').textContent.trim().length > 1 && !!${row("CHD1001")}.querySelector('[data-staff-note-more]');`));
  check("★ partner：没有 Add / Add note", await evaluate(`return !document.querySelector('[data-staff-note-open]');`));
  check("★ partner：只有一条（旧备注）⇒ 出 View 看全文", await evaluate(`return ${row("CHD1002")}.querySelector('[data-staff-note-view]')?.textContent === 'View';`));
  await evaluate(`${row("CHD1001")}.querySelector('[data-staff-note-more]').click();`);
  await waitFor(pop, 5000);
  check("★ partner：小窗里看得到全部，没有输入框、没有 @ 下拉", await evaluate(`return ${pop}.querySelectorAll('[data-staff-note]').length >= 3 && !${pop}.querySelector('[data-staff-note-composer]') && !${pop}.querySelector('textarea') && !document.querySelector('[data-mention-list]');`));
  await evaluate(`${pop}.querySelector('[data-staff-note-close]').click();`);
  const pCalls = await since(pBefore, (e) => e.path.startsWith("/api/staff-notes"));
  check("★ partner：不调 /api/staff-notes*（后端 require_staff 会 403）", pCalls.length === 0, JSON.stringify(pCalls));
  await ctl({ partner: false, partnerCodes: null, oldNote: null });

  // 手机：小窗是从底部升起的面板，整页不左右晃。
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await openPage(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${row("CHD1001")}?.querySelector('[data-staff-note-more]')`, 20000);
  await evaluate(`${row("CHD1001")}.querySelector('[data-staff-note-more]').click();`);
  await waitFor(pop, 5000);
  check("★ 手机：小窗固定在底部、整宽", await evaluate(`const r = ${pop}.getBoundingClientRect(); return getComputedStyle(${pop}).position === 'fixed' && Math.abs(r.bottom - window.innerHeight) < 2 && r.width >= window.innerWidth - 1;`), await evaluate(`return JSON.stringify(${pop}.getBoundingClientRect());`));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ sn: false, notes: false });
}

main();

// ── Manifest 搜索（Annie 2026-12-15「Manifest 搜索三题都按推荐，动手」，preview Lb5RxaSZws57qxn56EmHow）──
//    搜索框在选择条里（几位几人右边、发送键左边，宽 280）；当前胶囊直接筛 + 选择条下面列 Also on（题 1 A）；
//    勾着没对上的行永远显示 + 黄框（题 2 A）；不加列（题 3 A）；隐藏行不算（题 4 A）。新字段 Agent / Agent reference / 两个 Cfm #。
async function searchChecks() {
  const SHOTS = process.env.SEARCH_SHOTS || "";
  const shot = async (name) => {
    if (!SHOTS) return;
    const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    require("fs").mkdirSync(SHOTS, { recursive: true });
    require("fs").writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
  };
  const SEARCH_HELPERS = `
    window.$search = () => [...document.querySelectorAll('input[aria-label="Search this day\\'s orders"]')].find((e) => e.getBoundingClientRect().width > 0) || null;
    window.$type = (v) => { const el = $search(); el.focus(); $setValue(el, v); };
    window.$vrows = () => [...document.querySelectorAll('tbody tr[data-row]')].map((tr) => tr.getAttribute('data-row').split('|')[0]);
    window.$summary = () => { const s = document.querySelector('[data-search-summary]'); return s ? s.innerText.replace(/\\s+/g, ' ').trim() : null; };
    window.$results = () => [...document.querySelectorAll('[data-result]')].map((b) => b.textContent);
    window.$tabOn = () => document.querySelector('[role=tab][aria-selected=true]').textContent;
  `;
  const open = async (url) => {
    await openPage(url);
    await evaluate(SEARCH_HELPERS);
  };
  const [y, mo, da] = today.split("-").map(Number);
  const dayText = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, mo - 1, da)));

  // clearTour：两单团确认都当没发过（resetSent 会把 CHD1002 设成发过），测 unsent 框只动对上的行。
  await ctl({ agentCols: true, agentDenied: false, sections: false, waiver: false, clearTour: true });
  await open(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
  await waitFor("$box('CHD1001') && $search()");
  const headsBefore = await evaluate("return $heads().join('|');");

  // 位置：在选择条里，紧接在「N orders selected · N pax」右边、发送键左边；宽 280；顶上日期那一排没有搜索框了。
  {
    const pos = await evaluate(`const s = $search(); const r = s.getBoundingClientRect(); const c = $bar().querySelector('span').getBoundingClientRect(); const send = $btn('Send tour confirmation', $bar()).getBoundingClientRect();
      const top = document.querySelector('input[aria-label="Manifest date"]').parentElement;
      return { inBar: !!s.closest('[data-selected-bar]'), w: Math.round(r.width), order: c.right <= r.left + 1 && r.right <= send.left + 1, gap: Math.round(r.left - c.right), sameRow: Math.abs(r.top + r.height / 2 - (send.top + send.height / 2)) < 6, topNone: !top.querySelector('input[type=search]'), standalone: !!document.querySelector('[data-search-bar]') && document.querySelector('[data-search-bar]').getBoundingClientRect().height === 0 };`);
    check("搜索 位置：在选择条里，几位几人右边、发送键左边，同一行，宽 280；顶上旧搜索框去掉；单独那一条（手机 / 没有选择条时用）在电脑上藏着", pos.inBar && pos.w === 280 && pos.order && pos.gap <= 12 && pos.sameRow && pos.topNone && pos.standalone, JSON.stringify(pos));
    const ph = await evaluate("return { p: $search().placeholder, t: $search().title };");
    check("搜索 灰字「Search order #, name, phone, agent, cfm #…」，鼠标停上去写日期和全部字段", ph.p === "Search order #, name, phone, agent, cfm #…" && ph.t === `Search ${dayText} in Tours and Tickets: order #, guest name, phone, email, agent, agent reference, cfm # (ours or Rezdy)`, JSON.stringify(ph));
  }
  await shot("01-desktop-empty");

  // 按单号搜，当前胶囊没有、别处有（preview 3b）
  let from = (await mockLog()).length;
  await evaluate("$type('CHD2001');");
  await waitFor("document.querySelector('[data-search-empty]') && document.querySelector('[data-result]')");
  {
    const idx = await since(from, isList);
    check("搜索 第一次打字才拉索引：两个标签 + 其余胶囊，多要 agent_name / reseller_reference / rezdy_cfm / staff_cfm", idx.length === 5 && idx.every((e) => new URLSearchParams(e.query).get("fields") === "guest_name,phone,email,agent_name,reseller_reference,rezdy_cfm,staff_cfm,pax"), JSON.stringify(idx.map((e) => e.query)));
    const empty = await evaluate("const e = document.querySelector('[data-search-empty]'); return { t: e.innerText.replace(/\\s+/g, ' ').trim(), chips: [...e.querySelectorAll('[data-elsewhere]')].map((b) => b.dataset.elsewhere + '=' + b.textContent.trim()), rows: $vrows().length };");
    check("搜索 当前胶囊没有：表格换成「No order in Bus Tour › Antelope Bus Tour matches “CHD2001”.」+「Found on <日期> in: Tickets - SelfDrive › Antelope Canyon · 1」", empty.rows === 0 && empty.t.startsWith("No order in Bus Tour › Antelope Bus Tour matches “CHD2001”.") && empty.t.includes(`Found on ${dayText} in:`) && JSON.stringify(empty.chips) === JSON.stringify(["tickets|t:antelope=Tickets - SelfDrive › Antelope Canyon · 1"]), JSON.stringify(empty));
    check("搜索 下拉只列别处的：CHD2001 · 姓名 · 人数，在哪个标签 › 胶囊", JSON.stringify(await evaluate("return $results();")) === JSON.stringify(["CHD2001 · ZZ Ticket One · 2 paxTickets - SelfDrive › Antelope Canyon"]), JSON.stringify(await evaluate("return $results();")));
  }
  await shot("02-desktop-elsewhere");
  await evaluate("document.querySelector('[data-result]').click();");
  await waitFor("document.querySelector('tr[data-highlight]')?.getAttribute('data-row').startsWith('CHD2001')");
  {
    const j = await evaluate("return { tab: $tabOn(), q: $search().value, rows: $vrows(), url: location.search, mark: document.querySelector('tr[data-highlight] [data-order-link] mark')?.textContent, list: !!document.querySelector('[data-result]'), sum: $summary() };");
    check("搜索 点结果：跳到 Tickets › Antelope Canyon、那一行标黄；搜索词留着，表格接着按这个词筛（只剩 CHD2001），单号里对上的字标黄", j.tab.startsWith("Tickets") && j.url.includes("tab=tickets") && j.q === "CHD2001" && JSON.stringify(j.rows) === '["CHD2001"]' && j.mark === "CHD2001" && !j.list && j.sum.startsWith("Showing 1 of"), JSON.stringify(j));
  }

  // 按 Agent 搜：Agent 列不在页面上也能搜到，不加列（题 3 A）
  await evaluate("$type('viator');");
  await waitFor("document.querySelectorAll('[data-search-empty] [data-elsewhere]').length === 2");
  check("搜索 按 Agent（Viator）：Tickets 这颗没有，别处两颗各 1 单", JSON.stringify(await evaluate("return [...document.querySelectorAll('[data-search-empty] [data-elsewhere]')].map((b) => b.textContent.trim());")) === JSON.stringify(["Bus Tour › Antelope Bus Tour · 1", "Bus Tour › Grand Canyon West · 1"]), await evaluate("return document.querySelector('[data-search-empty]').innerText;"));
  check("搜索 下拉写对上的是哪一项：Agent: Viator", await evaluate("return [...document.querySelectorAll('[data-result-hit]')].every((h) => h.dataset.resultHit === 'agent_name' && h.textContent === ' · Agent: Viator') && document.querySelectorAll('[data-result-hit]').length === 2;"));
  await evaluate("document.querySelector('[data-search-empty] [data-elsewhere=\"bus|g:3\"]').click();");
  await waitFor("$tabOn().startsWith('Bus') && $box('CHD1001')");
  {
    const v = await evaluate("return { rows: $vrows(), heads: $heads().join('|'), sum: $summary(), q: $search().value };");
    check("搜索 点 Also on 的胶囊：跳到 Bus › Antelope，只剩 CHD1001；没加 Agent 列（列跟搜索前一样）", JSON.stringify(v.rows) === '["CHD1001"]' && v.heads === headsBefore && v.q === "viator", JSON.stringify(v));
    check("搜索 选择条下面一行：Showing 1 of 2 rows in Bus Tour › Antelope Bus Tour that match “viator”. Also on <日期>: Bus Tour › Grand Canyon West · 1 Clear search", v.sum === `Showing 1 of 2 rows in Bus Tour › Antelope Bus Tour that match “viator”. Also on ${dayText}: Bus Tour › Grand Canyon West · 1 Clear search`, v.sum);
    const below = await evaluate("const s = document.querySelector('[data-search-summary]').getBoundingClientRect(); const b = $bar().getBoundingClientRect(); const t = document.querySelector('table').getBoundingClientRect(); return s.top >= b.bottom - 1 && s.bottom <= t.top + 1;");
    check("搜索 Showing / Also on / Clear search 在选择条下面、表格上面", below);
  }
  await shot("03-desktop-agent");

  // 手动换胶囊：搜索词留着，接着筛
  await evaluate("[...document.querySelectorAll('[role=group][aria-label=Group] button')].find((b) => b.textContent.startsWith('Grand Canyon West')).click();");
  await waitFor("$box('CHD1003')");
  check("搜索 手动换胶囊：搜索词留着，接着筛（Grand Canyon West 只剩 CHD1003）", await evaluate("return $search().value === 'viator' && JSON.stringify($vrows()) === '[\"CHD1003\"]';"), await evaluate("return JSON.stringify($vrows());"));

  // Agent reference
  await evaluate("$type('VIA-7788');");
  await waitFor("document.querySelector('[data-result-hit]')");
  check("搜索 按 Agent reference：下拉写「Agent reference: VIA-778812」", await evaluate("const h = document.querySelector('[data-result-hit]'); return h.dataset.resultHit === 'reseller_reference' && h.textContent === ' · Agent reference: VIA-778812' && document.querySelector('[data-result]').dataset.result.startsWith('CHD1001');"));
  // Rezdy Cfm #：Enter 跳过去，Rezdy Cfm # 格里对上的字标黄
  await evaluate("$type('RZ-1');");
  await waitFor("document.querySelector('[data-result-hit=\"rezdy_cfm\"]')");
  check("搜索 按 Cfm #（Rezdy 的号）：下拉写「Cfm # (Rezdy): RZ-1」", await evaluate("return document.querySelector('[data-result-hit=\"rezdy_cfm\"]').textContent === ' · Cfm # (Rezdy): RZ-1';"));
  await evaluate("$search().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));");
  await waitFor("document.querySelector('tr[data-highlight]')?.getAttribute('data-row').startsWith('CHD1001')");
  check("搜索 Enter 跳到第一条，Rezdy Cfm # 格里 RZ-1 标黄", await evaluate("const m = [...document.querySelectorAll('tr[data-highlight] mark[data-search-mark]')].map((x) => x.textContent); return m.includes('RZ-1') && JSON.stringify($vrows()) === '[\"CHD1001\"]';"), await evaluate("return document.querySelector('tr[data-highlight]').innerHTML.slice(0, 400);"));
  // 电话只比数字
  await evaluate("$type('(555) 000-0001');");
  await waitFor("JSON.stringify($vrows()) === '[\"CHD1001\"]' && !document.querySelector('[data-search-empty]')");
  check("搜索 按电话：只比数字，CHD1001 留下", await evaluate("return JSON.stringify($vrows()) === '[\"CHD1001\"]';"));
  await evaluate("$type('c');");
  await sleep(200);
  check("搜索 少于 2 个字：不筛、没有结果行", await evaluate("return $vrows().length === 2 && !document.querySelector('[data-search-summary]') && !document.querySelector('[role=listbox]');"));
  await evaluate("$type('nobody here');");
  await waitFor("document.querySelector('[data-search-empty]')");
  check("搜索 这一天都没有：「No order on <日期> matches “nobody here”. Check the date or the spelling.」", await evaluate(`return document.querySelector('[data-search-empty]').innerText.trim() === 'No order on ${dayText} matches “nobody here”. Check the date or the spelling.' && document.querySelector('[role=listbox]').textContent.includes('No order on ${dayText} matches');`));

  // ── 勾选安全（题 2 A）：勾着没对上的行永远显示，屏幕上看到的勾就是会发的勾 ──
  await evaluate("document.querySelector('[data-search-clear]').click();");
  await waitFor("$vrows().length === 2 && !document.querySelector('[data-search-summary]')");
  check("搜索 Clear search：搜索框清空、全部行回来", await evaluate("return $search().value === '';"));
  // NB-3：Antelope 多一单 CHD1009（不勾、对不上），证明发送名单「不多」。
  await ctl({ searchExtra: true });
  try {
    await open(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`); // 去掉上面跳转留下的标黄
    await waitFor("$box('CHD1001') && $box('CHD1009') && $search()");
    await evaluate("$box('CHD1001').click(); $box('CHD1002').click();");
    await waitFor("$box('CHD1001').checked && $box('CHD1002').checked");
    await evaluate("$type('zz test two');");
    await waitFor("document.querySelector('[data-search-kept]')");
    {
      const k = await evaluate("const kept = document.querySelector('tr[data-search-kept]'); return { rows: $vrows(), kept: kept?.getAttribute('data-row').split('|')[0], label: kept?.querySelector('[data-search-kept-label]')?.textContent, bg: getComputedStyle(kept).backgroundColor, both: $box('CHD1001').checked && $box('CHD1002').checked, warn: document.querySelector('[data-search-kept-warn]')?.textContent, warnIn: !!document.querySelector('[data-search-kept-warn]')?.closest('[data-selected-bar]'), count: $bar().querySelector('span').textContent, sum: $summary() };");
      check("搜索 打字不改勾选：CHD1001 没对上但勾着 ⇒ 照样显示，排在对上的 CHD1002 下面，灰底，写「Checked · not a search match」；没勾也没对上的 CHD1009 不显示", JSON.stringify(k.rows) === '["CHD1002","CHD1001"]' && k.kept === "CHD1001" && k.label === "Checked · not a search match" && k.bg === "rgb(243, 244, 246)" && k.both, JSON.stringify(k));
      check("搜索 选择条加黄框「1 checked order is not in this search — it will be sent too.」，几位几人照算两单", k.warn === "1 checked order is not in this search — it will be sent too." && k.warnIn && k.count.startsWith("2 orders selected"), JSON.stringify(k));
      check("搜索 结果行写「…, plus 1 checked row.」", k.sum.includes("that match “zz test two”, plus 1 checked row."), k.sum);
    }
    await shot("04-desktop-kept");
    await evaluate("document.querySelector('[data-select-all]').click();");
    await waitFor("!$box('CHD1002').checked");
    check("搜索 表头 ALL 只管对上的行：取消只取消 CHD1002，勾着没对上的 CHD1001 不动", await evaluate("return !$box('CHD1002').checked && $box('CHD1001').checked;"));
    await evaluate("document.querySelector('[data-select-all]').click();");
    await waitFor("$box('CHD1002').checked");
    check("搜索 表头 ALL 再勾：只勾回 CHD1002", await evaluate("return $box('CHD1002').checked && $box('CHD1001').checked;"));
    await evaluate("$btn('Send tour confirmation', $bar()).click();");
    await waitFor("$dialog() && $dialog().querySelector('[data-pick]')");
    check("搜索 发送弹窗的名单 = 屏幕上勾着的两单（CHD1001 没对上搜索也在，不会漏发；没勾、没对上、藏起来的 CHD1009 不在，不会多发）", await evaluate("return !!$dialog().querySelector('[data-pick=\"CHD1001\"]') && !!$dialog().querySelector('[data-pick=\"CHD1002\"]') && !$dialog().querySelector('[data-pick=\"CHD1009\"]') && !$dialog().textContent.includes('CHD1009') && $dialog().querySelectorAll('[data-pick]').length === 2;"), await evaluate("return [...$dialog().querySelectorAll('[data-pick]')].map((p) => p.dataset.pick).join(',');"));
    await evaluate("$btn('Cancel', $dialog()).click();");
    await waitFor("!$dialog()");
    // unsent 框：只动对上的行
    await evaluate("$box('CHD1001').click();");
    await waitFor("!document.querySelector('[data-search-kept]')");
    check("搜索 取消勾着没对上的 CHD1001 ⇒ 它从表里消失（不再勾着、也没对上）", await evaluate("return JSON.stringify($vrows()) === '[\"CHD1002\"]' && !document.querySelector('[data-search-kept-warn]');"));
    await evaluate("$box('CHD1002').click();");
    await waitFor("!$box('CHD1002').checked");
    await evaluate("document.querySelector('[data-select-unsent]').click();");
    await waitFor("$box('CHD1002').checked");
    check("搜索 表头 unsent 框只勾对上搜索的没发过的行（CHD1002），没对上的 CHD1001 不勾", await evaluate("return $box('CHD1002').checked && !$box('CHD1001') && $bar().querySelector('span').textContent.startsWith('1 order selected');"), await evaluate("return $bar().querySelector('span').textContent;"));
    await evaluate("$btn('Clear', $bar()).click();");
  } finally {
    // 中途抛错也关掉，不把 CHD1009 留给后面的检查。
    await ctl({ searchExtra: false });
  }

  // 换日期：搜索词清空
  await evaluate("$type('viator');");
  await evaluate("document.querySelector('button[aria-label=\"Next day\"]').click();");
  await waitFor(`new URLSearchParams(location.search).get('date') === '${shiftYmd(today, 1)}'`);
  await sleep(300);
  check("搜索 换日期：搜索词清空", await evaluate("return !!$search() && $search().value === '';"));
  // 选择条不出（这一天没有单）：同一位置出一条只有搜索框的条
  check("搜索 选择条不出时（这一天没有单）：同一个位置出一条只有搜索框的条", await evaluate("const b = document.querySelector('[data-search-bar]'); return !$bar() && !!b && b.getBoundingClientRect().height > 0 && b.contains($search()) && b.querySelectorAll('button').length === 0;"));
  await evaluate("$type('CHD1001');");
  await waitFor("document.querySelector('[role=listbox]')?.textContent.includes('No order on')");
  check("搜索 没有单的日子也能搜：下拉写这一天没有", await evaluate("return document.querySelector('[role=listbox]').textContent.includes('No order on');"));

  // 看不到 Agent 列的人（partner / 没有 money_view）：后端 denied，按 Agent 搜不到
  await ctl({ agentDenied: true });
  await open(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
  await waitFor("$box('CHD1001') && $search()");
  await evaluate("$type('viator');");
  await waitFor("document.querySelector('[data-search-empty]') && document.querySelector('[role=listbox]')?.textContent.includes('No order on')");
  check("搜索 看不到 Agent 列的人：按 Agent 搜不到（后端不给这两列）", await evaluate("return $vrows().length === 0 && !document.querySelector('[data-result]');"));
  await ctl({ agentDenied: false });

  // staff 填的 Cfm #（Brenda 胶囊，seedWaiver 给了 BR-102）
  await ctl({ waiver: true, seedWaiver: true });
  await open(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
  await waitFor("$box('CHD1001') && $search()");
  await evaluate("$type('BR-102');");
  await waitFor("document.querySelector('[data-result-hit]')");
  check("搜索 按 Cfm #（staff 填的号）：下拉写「Cfm #: BR-102」", await evaluate("const h = document.querySelector('[data-result-hit]'); return h.dataset.resultHit === 'staff_cfm' && h.textContent === ' · Cfm #: BR-102' && document.querySelector('[data-result]').dataset.result.startsWith('CHD2102');"));
  await ctl({ waiver: false });

  // 窄屏（900px）：放不下时发送键整排换到第二行，搜索框留在第一行
  await cdp("Emulation.setDeviceMetricsOverride", { width: 900, height: 900, deviceScaleFactor: 1, mobile: false });
  await open(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
  await waitFor("$box('CHD1001') && $search()");
  {
    const n = await evaluate("const s = $search().getBoundingClientRect(); const c = $bar().querySelector('span').getBoundingClientRect(); const keys = [...document.querySelector('[data-send-keys]').querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => Math.round(b.getBoundingClientRect().top)); return { searchRow1: Math.abs(s.top - c.top) < 12, keysBelow: keys.every((t) => t > s.bottom - 2), keysOneRow: Math.max(...keys) - Math.min(...keys) < 4, wide: document.documentElement.scrollWidth <= innerWidth + 1 };");
    check("搜索 窄屏 900px：搜索框留在第一行（几位几人旁边），发送键整排换到第二行，整页不左右晃", n.searchRow1 && n.keysBelow && n.keysOneRow && n.wide, JSON.stringify(n));
  }
  await shot("05-narrow-900");

  // 手机 390px：搜索框单独一行，整行宽，放在团胶囊下面、表格上面
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await open(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
  await waitFor("$box('CHD1001') && $search()");
  {
    const m = await evaluate("const s = $search(); const r = s.getBoundingClientRect(); const pills = document.querySelector('[role=group][aria-label=Group]').getBoundingClientRect(); const t = document.querySelector('table').getBoundingClientRect(); return { inBar: !!s.closest('[data-selected-bar]'), own: !!s.closest('[data-search-bar]'), w: Math.round(r.width), below: r.top >= pills.bottom - 1, above: r.bottom <= t.top + 1, ph: s.placeholder, wide: document.documentElement.scrollWidth <= innerWidth + 1 };");
    check("搜索 手机 390：搜索框不在选择条里，单独一行、整行宽，在团胶囊下面、表格上面；整页不晃", !m.inBar && m.own && m.w >= 360 && m.below && m.above && m.wide, JSON.stringify(m));
  }
  await evaluate("$type('viator');");
  await waitFor("document.querySelector('[data-elsewhere-toggle]')");
  {
    const m = await evaluate("const vis = (e) => !!e && e.getBoundingClientRect().width > 0; const s = document.querySelector('[data-search-summary]'); return { t: s.innerText.replace(/\\s+/g, ' ').trim(), toggle: vis(document.querySelector('[data-elsewhere-toggle]')), chips: [...s.querySelectorAll('[data-elsewhere]')].filter(vis).length, h: Math.round(s.getBoundingClientRect().height), wide: document.documentElement.scrollWidth <= innerWidth + 1 };");
    check("搜索 手机：结果一行「1 of 2 match · +1 elsewhere · Clear」，别处收成一个键", m.t === "1 of 2 match +1 elsewhere Clear" && m.toggle && m.chips === 0 && m.h < 34 && m.wide, JSON.stringify(m));
  }
  await shot("06-phone-search");
  await evaluate("document.querySelector('[data-elsewhere-toggle]').click();");
  await waitFor("[...document.querySelectorAll('[data-search-summary] [data-elsewhere]')].some((b) => b.getBoundingClientRect().width > 0)");
  check("搜索 手机：点「+1 elsewhere」展开别处的胶囊，点了跳过去", await evaluate("return [...document.querySelectorAll('[data-search-summary] [data-elsewhere]')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => b.textContent.trim()).join('|') === 'Bus Tour › Grand Canyon West · 1' && document.documentElement.scrollWidth <= innerWidth + 1;"));
  await shot("07-phone-elsewhere");
  await evaluate("[...document.querySelectorAll('[data-search-summary] [data-elsewhere]')].find((b) => b.getBoundingClientRect().width > 0).click();");
  await waitFor("$box('CHD1003')");
  check("搜索 手机：跳到 Grand Canyon West，搜索词留着", await evaluate("return $search().value === 'viator' && JSON.stringify($vrows()) === '[\"CHD1003\"]';"));
  await evaluate("$box('CHD1003').click();");
  await sleep(300);
  check("搜索 手机：勾了以后底部浮条里没有搜索框（搜索框还在胶囊下面那一行）", await evaluate("const g = $bar(); return getComputedStyle(g).position === 'fixed' && ![...g.querySelectorAll('input[type=search]')].some((e) => e.getBoundingClientRect().width > 0) && !!$search().closest('[data-search-bar]');"));
  await shot("08-phone-ticked");
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ agentCols: false, agentDenied: false, resetSent: true });
}

// 搜索 × 隐藏行（题 4 A）：放在最后跑（Show hidden rows 那段检查整份记录里没有 include_hidden 请求）。
async function searchHiddenChecks() {
  await ctl({ agentCols: true, sections: false });
  const open = async (url) => {
    await openPage(url);
    await evaluate(`
      window.$search = () => [...document.querySelectorAll('input[aria-label="Search this day\\'s orders"]')].find((e) => e.getBoundingClientRect().width > 0) || null;
      window.$type = (v) => { const el = $search(); el.focus(); $setValue(el, v); };
      window.$vrows = () => [...document.querySelectorAll('tbody tr[data-row]')].map((tr) => tr.getAttribute('data-row').split('|')[0]);
      window.$summary = () => { const s = document.querySelector('[data-search-summary]'); return s ? s.innerText.replace(/\\s+/g, ' ').trim() : null; };
    `);
  };
  // 隐藏行（题 4 A）：不算进 Also on；在看隐藏行那张表时，那张表照搜索词筛
  await ctl({ hiddenMode: "today" });
  await open(`${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`);
  await waitFor("$box('CHD1001')");
  await evaluate("document.querySelector('input[aria-label=\"Show hidden rows\"]').click();");
  await waitFor("document.querySelector('[data-hidden-pill]')");
  await evaluate("$type('CHD-88041');");
  await waitFor("document.querySelector('[role=listbox]')?.textContent.includes('No order on')");
  check("搜索 隐藏行不在搜索范围（Also on 不列、下拉写这一天没有）", await evaluate("return !document.querySelector('[data-elsewhere]') && $vrows().length === 0;"));
  await evaluate("document.querySelector('[data-hidden-pill]').click();");
  await waitFor("document.querySelector('[data-hidden-section]')");
  check("搜索 看隐藏行那张表：照搜索词筛（2 行剩 1 行），搜索框在只有搜索框的条里", await evaluate("return document.querySelectorAll('tr[data-hidden-row]').length === 1 && document.querySelector('tr[data-hidden-row]').textContent.includes('CHD-88041') && !!$search().closest('[data-search-bar]') && $summary().startsWith('Showing 1 of 2 hidden rows');"), await evaluate("return $summary();"));
  await evaluate("document.querySelector('input[aria-label=\"Show hidden rows\"]').click();");

  await ctl({ agentCols: false });
}

// ── G333（Annie 2026-11-20「这个订单在main manifest里标红，并在餐上写原因」，11-27「其他同意推荐，动手」；preview Nu5iBNZDo9NqVyqyPxVXRf ④）：
//    lunch_no_booked ⇒ 整行淡红（同没填 Cfm # 的门票行），Special requirements 原文下面一行红字 lunch_note，在 G364 橙字上面 ──
async function noLunchChecks() {
  const BUS = `${APP}/manifests?date=${today}&tab=bus&pill=g%3A3`;
  const why = "Booked without lunch, but Special requirements ask for 2 T. Check the order.";
  const cols = ["order_number", "guest_name", "pax", "special_requirements"];
  const cell = (o) => `(() => { const tr = $box('${o}')?.closest('tr'); const i = $heads().indexOf('Special requirements'); return tr && i >= 0 ? tr.querySelectorAll('td')[i + 2] : null; })()`;
  await ctl({ role: "staff", sessions: false, rezdyTix: false, cfmMix: false, sections: false, g364: true, g333: true, prefs: { bus: JSON.stringify(cols), tickets: null } });
  await openPage(BUS);
  await waitFor(`${cell("CHD1001")}?.querySelector('[data-no-lunch-why]')`, 20000);
  const one = await evaluate(`const c = ${cell("CHD1001")}; const tr = c.closest('tr'); const w = c.querySelector('[data-no-lunch-why]'); const o = c.querySelector('[data-guest-lunch-differs]'); return { why: w.textContent, color: getComputedStyle(w).color, bg: getComputedStyle(tr).backgroundColor, flag: tr.hasAttribute('data-no-lunch-booked'), title: tr.title, order: !!o && !!(w.compareDocumentPosition(o) & Node.DOCUMENT_POSITION_FOLLOWING), cell: c.textContent };`);
  check("G333 Main manifest：不带餐却写了三明治的单整行淡红（#fdeceb），悬停行写原因",
    one.flag && one.bg === "rgb(253, 236, 235)" && one.title === why, JSON.stringify(one));
  check("G333 Main manifest：Special requirements 原文下面一行红字原因，在 G364 橙字上面", one.cell.startsWith("2 Turkey") && one.why === why && one.color === "rgb(192, 0, 0)" && one.order, JSON.stringify(one));
  check("G333 Main manifest：别的单（CHD1002，lunch_no_booked = false）不红、没原因",
    await evaluate(`const c = ${cell("CHD1002")}; const tr = c.closest('tr'); return !tr.hasAttribute('data-no-lunch-booked') && !c.querySelector('[data-no-lunch-why]') && getComputedStyle(tr).backgroundColor !== 'rgb(253, 236, 235)';`));
  check("G333 How to use — Manifests：Lunch 那条加了淡红行那句",
    await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Manifests')); return !!d && d.textContent.replace(/\\s+/g, ' ').includes('A light red row with a red reason under Special requirements means the guest wrote sandwiches but has no lunch (a tour without lunch, a shuttle, or a No Lunch ticket). Those sandwiches are not counted. Check the order.');"));
  // Special requirements 列关了 ⇒ 没有原因行，整行淡红照旧（悬停行看原因）
  await ctl({ prefs: { bus: JSON.stringify(["order_number", "guest_name", "pax"]), tickets: null } });
  await openPage(BUS);
  await waitFor(`$box('CHD1001')`, 20000);
  await sleep(300);
  check("G333 Main manifest：Special requirements 列关了 ⇒ 没有原因行，整行照旧淡红、悬停有原因",
    await evaluate(`const tr = $box('CHD1001').closest('tr'); return !document.querySelector('[data-no-lunch-why]') && getComputedStyle(tr).backgroundColor === 'rgb(253, 236, 235)' && tr.title === ${JSON.stringify(why)};`));
  // 旧后端 / partner（行上没有这两个键）⇒ 照旧
  await ctl({ g333: false, g364: false, prefs: { bus: JSON.stringify(cols), tickets: null } });
  await openPage(BUS);
  await waitFor(`$box('CHD1001')`, 20000);
  await sleep(300);
  check("G333 Main manifest：旧后端 / partner 没有这两个键 ⇒ 不红、没原因、页面照常",
    await evaluate("return !document.querySelector('[data-no-lunch-booked], [data-no-lunch-why]') && !document.body.textContent.includes('Something went wrong');"));
  await ctl({ g333: false, g364: false, prefs: { bus: null, tickets: null } });
}
