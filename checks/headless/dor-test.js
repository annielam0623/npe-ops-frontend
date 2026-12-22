// 用 Chrome DevTools 协议驱动 headless Chrome，检查 Daily Operation Report（Dashboard 块、弹窗、/daily-report 页）。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const path = require("path");
const { dropChecks } = require("./drop-helper");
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
// 弹窗默认按「取消」；个别检查要按「确定」时临时设 true，用完改回。
let dialogAccept = false;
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
// 2026-12-21 起 /daily-report 一打开是全部类型总表（preview BFsCC3hXKgDPk7UajAvzLJ）：要看逐条列表的旧检查先点「List view」。
async function gotoList(url) {
  await goto(url);
  await waitFor(`document.querySelector('[data-dor-view-toggle="list"]') || document.body.textContent.includes('This section is not available yet.')`);
  await evaluate(`document.querySelector('[data-dor-view-toggle="list"]')?.click(); return 1;`);
  await waitFor(`document.querySelector('[data-dor-view-toggle="summary"]')`);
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
      ws.send(JSON.stringify({ id: ++msgId, method: "Page.handleJavaScriptDialog", params: { accept: dialogAccept } }));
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
    // ONLY_SUM=1：只跑 DOR 总表 + Dashboard 块那一组（调试用）。
    if (process.env.ONLY_LUNCH2) await lunch2Checks();
    else if (process.env.ONLY_SNAP) await snapshotChecks();
    else if (process.env.ONLY_SUM) await summaryChecks();
    else if (process.env.ONLY_MIX) await mixedChecks();
    else if (process.env.ONLY_RES) await resultChecks();
    else await run();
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

// DOR 总表 v9 D20 / D25：块默认收起（今天没 No show、没今天登记的）；旧检查要看列表 ⇒ 等加载完点 Show。
async function openDashboard({ expand = true } = {}) {
  await goto(`${APP}/dashboard`);
  await waitFor(sel);
  await helpers();
  await evaluate(H2);
  if (!expand) return;
  await waitFor(`${sel}.querySelector('[data-type-counts]') || ${sel}.querySelector('[role=alert]')`);
  await evaluate(`const b = ${sel}.querySelector('[data-dor-toggle]'); if (b && b.getAttribute('aria-expanded') === 'false') b.click();`);
}
// 块里「今天团期的 No show」那次请求（type=no_show&status=all；B1 开关开了才带 date_by=event），不算块的列表请求。
const isTodayReq = (e) => e.query.includes("type=no_show") && e.query.includes("status=all");

// ── 顶上计数点了就筛选（Annie 2026-12-16「计数筛选动手」，preview HHyFVSwTmWL2kREuXzFPnn）──
const SHOTS = path.join(__dirname, "logs");
async function shot(name) {
  const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  require("fs").mkdirSync(SHOTS, { recursive: true });
  require("fs").writeFileSync(path.join(SHOTS, name), Buffer.from(data, "base64"));
}
const CNT = (root, t) => `${root}.querySelector('[data-count-type="${t}"]')`;
// 统计块的 Open reports 也拉同一个接口（limit=1），不算 DOR 块的列表请求。
const listGets = (log) => log.filter((e) => e.path === "/api/operation-reports" && e.method === "GET" && !/[?&]limit=1(&|$)/.test(e.query) && !isTodayReq(e));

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
  check("点 Complaint：上面那行「Complaint only · Newest first · 2 unresolved」", await evaluate(`return ${D}.textContent.replace(/\\s+/g, ' ').includes('Complaint only · Newest first · 2 unresolved');`));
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
  check("再点 Emergency：取消，请求不带 type，回到全部 3 条 + 原来那行", gets.length >= 1 && gets.every((e) => !e.query.includes("type=")) && (await evaluate(`return ${D}.textContent.replace(/\\s+/g, ' ').includes('Newest first · 3 unresolved') && ![...${D}.querySelectorAll('[data-type-counts] button')].some(b => b.getAttribute('aria-pressed') === 'true' || getComputedStyle(b).opacity !== '1');`)));
  check("计数是键盘可用的 button（type=button，能 focus）", await evaluate(`const c = ${CNT(D, "complaint")}; c.focus(); return document.activeElement === c && c.type === 'button';`));
  // 存了某条重拉时保持筛选
  await evaluate(`${CNT(D, "complaint")}.click();`);
  await waitFor(`$ids('${BLOCK}').join(',') === '3,2'`);
  await evaluate(`${OPEN_D(2)}; return 1;`);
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
  await gotoList(`${APP}/daily-report`);
  await waitFor(`document.querySelector('li[data-report-id]')`);
  await helpers();
  await evaluate(H2);
  const M = "document.querySelector('main')";
  const typeSel = `document.querySelector('[aria-label="Type filter"]')`;
  check("/daily-report：计数排同样是 button，员工看不到 Lunch，Type 下拉里没有 Lunch", (await evaluate(`return [...${M}.querySelectorAll('[data-type-counts] button')].length === 4 && !${CNT(M, "lunch")};`)) && !(await evaluate(`return (await $selOptions(${typeSel})).some(o => o.value === 'lunch');`)));
  // 2026-12-21（preview BFsCC3hXKgDPk7UajAvzLJ E8 / E9）：总表里点计数 = 只看这一类，再点回全部类型；列表里点计数 = 按类型筛。
  const SUM = "document.querySelector('[data-summary-table]')";
  const HEAD = "document.querySelector('[data-summary-heading]')?.textContent";
  const STATUS_ON = "document.querySelector('[aria-label=\"Status filter\"] [aria-pressed=true]').textContent";
  before = (await mockLog()).length;
  await evaluate(`${CNT(M, "complaint")}.click();`);
  check("/daily-report 列表里点 Complaint：仍是列表（不进总表），Type 下拉跟着变 Complaint，请求 type=complaint、状态仍 Unresolved", (await waitFor(`$ids('main').join(',') === '3,2' && !${SUM}`)) && (await evaluate(`return $selValue(${typeSel}) === 'complaint' && ${STATUS_ON} === 'Unresolved';`)) && listGets((await mockLog()).slice(before)).some((e) => e.query.includes("type=complaint")));
  await evaluate(`${CNT(M, "complaint")}.click();`);
  await waitFor(`$ids('main').length === 3 && $selValue(${typeSel}) === ''`);
  await evaluate(`document.querySelector('[data-dor-view-toggle="summary"]').click();`);
  check("列表点 Summary table：回到全部类型总表，状态换回 All", await waitFor(`!!${SUM} && ${HEAD}?.startsWith('All reports by date') && ${STATUS_ON} === 'All'`));
  before = (await mockLog()).length;
  await evaluate(`${CNT(M, "complaint")}.click();`);
  check("/daily-report 总表里点 Complaint：换成 Complaint 总表、Type 下拉跟着变、状态还是 All、请求 type=complaint&status=all…", (await waitFor(`${HEAD}?.includes('Complaint by date logged')`)) && (await evaluate(`return $selValue(${typeSel}) === 'complaint' && ${STATUS_ON} === 'All';`)) && listGets((await mockLog()).slice(before)).some((e) => e.query.includes("type=complaint") && e.query.includes("status=open%2Cin_progress%2Cwaiting_reschedule%2Cresolved")));
  await evaluate(`await $sel(${typeSel}, 'accident');`);
  check("/daily-report 总表里下拉选 Accident：换成 Accident 总表，计数里 Accident 选中", await waitFor(`${CNT(M, "accident")}.getAttribute('aria-pressed') === 'true' && ${CNT(M, "complaint")}.getAttribute('aria-pressed') === 'false' && ${HEAD}?.includes('Accident by date it happened') && ${HEAD}?.includes('Click Accident again to see all types.')`));
  await evaluate(`${CNT(M, "accident")}.click();`);
  check("/daily-report 再点 Accident：回到全部类型总表（不回列表），下拉回到 All types，状态仍 All", await waitFor(`$selValue(${typeSel}) === '' && !!${SUM} && ${HEAD}?.startsWith('All reports by date') && ${STATUS_ON} === 'All' && !document.querySelector('li[data-report-id]')`));
  await evaluate(`${CNT(M, "emergency")}.click();`);
  check("/daily-report 点 Emergency：总表里只有已解决的 1 份（Emergency 0 照样能点）", await waitFor(`document.querySelectorAll('[data-summary-order]').length === 1 && ${HEAD}.includes('0 unresolved')`));
  await evaluate(`await $sel(${typeSel}, '');`);
  check("/daily-report 总表里下拉选 All types：回到全部类型总表", await waitFor(`${HEAD}?.startsWith('All reports by date') && ${CNT(M, "emergency")}.getAttribute('aria-pressed') === 'false'`));
  check("/daily-report How to use 第 2 条换成新原文（preview 第 6 节）", await evaluate(`const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Daily Operation Report')); const t = d.textContent.replace(/\\s+/g, ' '); return t.includes('The page opens on a summary table of all reports by date and tour. Each line starts with its type. The date is the tour date for a No show or Lunch, the day it happened for an Accident, and the day it was logged for a Complaint or Emergency. The counts at the top show unresolved reports only; the table shows all reports — use Unresolved / Resolved to narrow it. Click a count (Complaint, Accident, Emergency, No show, Lunch) to see only that type, and click it again to see all types. Click an order # to open Order details in a new tab, or Details to open the report here. Click List view to see one card per report, newest first.') && !t.includes('Click the count again to go back to the list.');`));
  await ctl({ superadmin: true });
  await gotoList(`${APP}/daily-report`);
  await waitFor(`document.querySelector('li[data-report-id]')`);
  await helpers();
  check("/daily-report Super Admin、Lunch 未上线：灰 Lunch SOON，Type 下拉仍没有 Lunch", (await evaluate(`const l = ${CNT(M, "lunch")}; return !!l && l.tagName !== 'BUTTON' && l.textContent.includes('SOON');`)) && !(await evaluate(`return (await $selOptions(${typeSel})).some(o => o.value === 'lunch');`)));
  await ctl({ superadmin: false, lunch: true });
  await gotoList(`${APP}/daily-report`);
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
  await gotoList(`${APP}/daily-report`);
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
  {
    // 拖放（Annie 12-21「上传拖放按钮照旧整行能拖」）：放下走 choose()，同点选一样先列待传，按 Upload 才传。
    const b0 = (await mockLog()).length;
    await dropChecks({ evaluate, waitFor, check, sleep }, {
      tag: "dor Receipts",
      target: 'input[aria-label="Choose receipt photos for report 9"]',
      good: { name: "zz-drop.jpg", type: "image/jpeg" },
      bad: { name: "zz-drop.HEIC", type: "image/heic" },
      badText: "zz-drop.HEIC: Only JPG, PNG or WebP photos up to 10 MB can be uploaded.",
      after: `${RC}.querySelector('[data-receipt-chosen]')?.textContent === 'zz-drop.jpg' && !${RC}.querySelector('[data-receipt-error]')`,
      afterName: "列进待传、红字清掉",
      outside: true,
    });
    check("dor Receipts 拖放：放下后还没传（按 Upload 才传）", !(await mockLog()).slice(b0).some((e) => e.path.includes("/receipts")));
    await evaluate(`${RC}.querySelector('[data-receipt-upload]').click();`);
    check("dor Receipts 拖放：按 Upload 传出去的就是拖进来的文件", (await waitFor(`!${RC}.querySelector('[data-receipt-chosen]')`)) && (await mockLog()).slice(b0).some((e) => e.method === "POST" && e.file_name === "zz-drop.jpg"));
  }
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
  check("第一步（后端没上第二步）：没有 Receipt 行、Outcome、读出的份数", await evaluate(`return !${LROW(9, "receipt")} && !$item(9).querySelector('[data-lunch-outcome]') && !$item(9).querySelector('[data-receipt-count]');`));
  check("partner：小表照看，没有 Receipts / Choose photos / Upload", await evaluate(`return !!$item(9).querySelector('[data-lunch-table]') && !$item(9).querySelector('[data-lunch-receipts]') && !$item(9).textContent.includes('Choose photos');`));
  await ctl({ reset: true, partner: false, tick: null, supervisor: true, lunch: false, lunchAll: false });
}

// ── DOR Lunch 第二步（Annie 12-16「receipt也要对账」「只对份数，系统从照片读」「如果导游最后报的跟餐馆的收据数字不同，需要sraff写处理结果」；
// preview v11 第二步；后端包 dor-lunch-receipt 的形状先用 mock ctl.receipt2）──
// Receipt 行（只读合计、Pax —、红格）、每张读出 / 读不出 / Read again、改数 Save、全 0 不算、Outcome 必填拒 Resolved、partner 只看、手机。
const RC2 = (id) => `$item(9).querySelector('[data-receipt-id="${id}"]')`;
const CNT2 = (id, k) => `${RC2(id)}.querySelector('[data-receipt-count="${k}"]')`;
// 12-21 订餐快照：开头换成「勾订餐任务时建、Ordered / Bus Manifest now 只做参考」。
const HOWTO_LUNCH = "A Lunch record is made when the lunch-ordering task is ticked Done on Today\u2019s tasks: the lunch counts at that moment are saved as Ordered. On the tour day the guide confirms the final count on the bus. Ordered and Bus Manifest now are for reference only. When you add a receipt photo, the Turkey, Veggie and Roast Beef counts are read from it. If a count is wrong, change it and click Save. If it can\u2019t be read, click Read again or type the counts in. Don\u2019t add the same receipt twice; if one was added twice, set it to 0 0 0 and click Save. If the guide\u2019s count and the receipt are different, the record is marked red: write what was done in Outcome first, then set Status to Resolved. Lunch records can\u2019t be logged by hand.";
// ── DOR Lunch 订餐快照（Annie 2026-12-21「Lunch 订餐快照动手」，preview 1BqVd5viUzZbr7z4jtEeTP「DOR Lunch」Proposed；
// 后端 B3 / B4 还没做，mock ctl.snapshot 照 lib/lunch-order-snapshot.ts 的暂定键名）──
async function snapshotChecks() {
  await ctl({ reset: true, visible: true, supervisor: true, superadmin: false, partner: false, tick: null, lunch: true, lunchAll: true, receipt2: true, readFail: false, readDelay: 0, totalsFail: false, snapshot: true });
  await gotoList(`${APP}/daily-report`);
  await waitFor(`document.querySelector('li[data-report-id="11"]')`);
  await helpers();
  await evaluate(H2);
  await evaluate(`$btnIn($item(9), 'Details').click(); $btnIn($item(10), 'Details').click(); $btnIn($item(11), 'Details').click();`);
  await waitFor(`${LROW(9, "ordered")} && ${LROW(10, "ordered")} && ${LROW(11, "ordered")}`);
  const rowsOf = (id) => `[...$item(${id}).querySelectorAll('[data-lunch-table] tbody tr')].map(r => r.dataset.lunchRow || (r.hasAttribute('data-lunch-sep') ? 'sep' : '?')).join('|')`;
  check("快照：行序 Guide / Receipt 在上，「For reference」分隔，Ordered / Bus Manifest now 在下（没有 Dispatch 行）", await evaluate(`return ${rowsOf(9)} === 'guide|receipt|sep|ordered|current' && $item(9).querySelector('[data-lunch-sep]').textContent === 'For reference';`), await evaluate(`return ${rowsOf(9)};`));
  check("快照：资料行 Dispatch 换成 Ordered「By ZZ Test Mia on Dec 15, 1:05 PM (South Lunch task)」", await evaluate(`const dl = $item(9).querySelector('[data-lunch-panel] dl'); const kv = Object.fromEntries([...dl.querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling.textContent])); return kv.Ordered === 'By ZZ Test Mia on Dec 15, 1:05 PM (South Lunch task)' && !('Dispatch' in kv);`), await evaluate(`return $item(9).querySelector('[data-lunch-panel] dl')?.textContent;`));
  check("快照：Guide 行不标红（14 / 14 / 8 / 3 / 3）", await evaluate(`const c = ${LCELLS(9, "guide")}; return c.map(x => x.textContent).join('|') === '14|14|8|3|3' && !c.some(x => x.hasAttribute('data-bad'));`));
  check("快照：Receipt 行只在跟导游不同的格标红（— / 12 / 8 / 2 / 2 vs 导游 14 / 8 / 3 / 3 ⇒ Total、Veggie、Roast Beef 红，Turkey 不红）", await evaluate(`const c = ${LCELLS(9, "receipt")}; return c.map(x => x.textContent).join('|') === '—|12|8|2|2' && JSON.stringify(c.map(x => x.hasAttribute('data-bad'))) === '[false,true,false,true,true]';`), await evaluate(`return JSON.stringify(${LCELLS(9, "receipt")}.map(x => [x.textContent, x.hasAttribute('data-bad')]));`));
  check("快照：Ordered 行灰字不标红，名字下「South Lunch task · Dec 15, 1:05 PM」，Total 下橙字「Guide +1」", await evaluate(`const r = ${LROW(9, "ordered")}; const c = ${LCELLS(9, "ordered")}; const d = c[1].querySelector('[data-ordered-delta]'); return r.hasAttribute('data-lunch-ref') && getComputedStyle(c[0]).color.endsWith('0.55)') && !c.some(x => x.hasAttribute('data-bad')) && r.children[0].textContent.includes('South Lunch task · Dec 15, 1:05 PM') && !!d && d.textContent === 'Guide +1' && getComputedStyle(d).color === 'rgb(251, 146, 60)' && c.filter(x => x.querySelector('[data-ordered-delta]')).length === 1;`), await evaluate(`return ${LROW(9, "ordered")}?.outerHTML.slice(0, 900);`));
  check("快照：Bus Manifest now 在参考区，灰字不标红", await evaluate(`const r = ${LROW(9, "current")}; return r.hasAttribute('data-lunch-ref') && !r.querySelector('[data-bad]');`));
  check("快照：表下小字整团 Ordered（原文）", await evaluate(`return $item(9).querySelector('[data-ordered-tour]')?.textContent === 'Ordered for the whole tour: Pax 40 · Turkey 24 · Veggie 8 · Roast Beef 8';`));
  check("快照：小表下说明（原文）", await evaluate(`return $item(9).querySelector('[data-lunch-panel]').textContent.includes('Red = the receipt is different from what the guide confirmed. Ordered = the counts given to the restaurant when the order was placed. Total = Turkey + Veggie + Roast Beef. Receipt = all receipts below added up. A receipt has no passenger count.');`));
  check("快照：Guide ≠ Receipt 照旧黄框 + Outcome", await evaluate(`return !!$item(9).querySelector('[data-lunch-outcome] [data-outcome-warn]');`));
  // 10：导游没确认、订餐时这台车还没排
  check("快照（Bus 7）：导游没确认 ⇒ Guide 行黄字；Ordered 行写「Not on a bus when lunch was ordered. See the whole-tour count below.」；整团小字照出", await evaluate(`const g = $item(10).querySelector('[data-lunch-note="guide"]'); const o = $item(10).querySelector('[data-lunch-note="ordered"]'); return g?.textContent === 'The guide did not confirm.' && o?.textContent === 'Not on a bus when lunch was ordered. See the whole-tour count below.' && $item(10).querySelector('[data-ordered-tour]')?.textContent === 'Ordered for the whole tour: Pax 20 · Turkey 12 · Veggie 4 · Roast Beef 4';`));
  check("快照（Bus 7）：说明改成跟 Bus Manifest now 比（原文）", await evaluate(`return $item(10).querySelector('[data-lunch-panel]').textContent.includes('Red = the receipt is different from Bus Manifest now (the guide did not confirm).');`));
  // 11：没订过（快照上线前 Dispatch 交过）
  check("快照（Bus 3）：没订过 ⇒ 资料行 Ordered「Not ordered yet」+ Dispatch 那行照留；参考区 Ordered「Not ordered yet.」+ Dispatch (submitted) 灰字", await evaluate(`const kv = Object.fromEntries([...$item(11).querySelectorAll('[data-lunch-panel] dt')].map(dt => [dt.textContent, dt.nextElementSibling.textContent])); return kv.Ordered === 'Not ordered yet' && kv.Dispatch.startsWith('Submitted 1 time') && $item(11).querySelector('[data-lunch-note="ordered"]')?.textContent === 'Not ordered yet.' && ${rowsOf(11)} === 'guide|receipt|sep|ordered|dispatch|current' && ${LROW(11, "dispatch")}.hasAttribute('data-lunch-ref') && !$item(11).querySelector('[data-ordered-tour]');`), await evaluate(`return ${rowsOf(11)};`));
  await evaluate(`$item(9).querySelector('[data-lunch-table]').scrollIntoView({ block: 'start' }); window.scrollBy(0, -140);`);
  await sleep(400);
  await lunchShot("dor-lunch-snapshot-desktop.png");
  // 手机
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  try {
    await goto(`${APP}/daily-report?id=9`);
    await waitFor(`document.querySelector('li[data-report-id="9"] [data-lunch-row="ordered"]')`);
    await helpers();
    await evaluate(H2);
    check("快照 手机：行名 Guide / Receipt / Ordered / Now；整页不左右晃", await evaluate(`const vis = (el) => [...el.querySelectorAll('span')].find(s => getComputedStyle(s).display !== 'none')?.textContent; const names = [...$item(9).querySelectorAll('[data-lunch-table] tbody tr[data-lunch-row]')].map(r => vis(r.children[0])).join('|'); return names === 'Guide|Receipt|Ordered|Now' && document.documentElement.scrollWidth <= window.innerWidth;`), await evaluate(`return JSON.stringify([document.documentElement.scrollWidth, window.innerWidth]);`));
    await evaluate(`$item(9).querySelector('[data-lunch-table]').scrollIntoView();`);
    await sleep(400);
    await lunchShot("dor-lunch-snapshot-phone.png");
  } finally {
    await cdp("Emulation.clearDeviceMetricsOverride");
  }
  // partner：by / task_name 空串 ⇒ 只写时间，不出「By  on … ( task)」
  await ctl({ supervisor: false, partner: true, tick: { switchOn: true, codes: ["report.view"] }, snapshot: true });
  await goto(`${APP}/daily-report?id=9`);
  await waitFor(`document.querySelector('li[data-report-id="9"] [data-lunch-row="ordered"]')`);
  await helpers();
  await evaluate(H2);
  check("快照 partner：资料行 Ordered 只写时间「Dec 15, 1:05 PM」；Ordered 行名字下也只有时间；数字照显示", await evaluate(`const kv = Object.fromEntries([...$item(9).querySelectorAll('[data-lunch-panel] dt')].map(dt => [dt.textContent, dt.nextElementSibling.textContent])); const sub = ${LROW(9, "ordered")}.children[0].querySelector('span.block')?.textContent; return kv.Ordered === 'Dec 15, 1:05 PM' && sub === 'Dec 15, 1:05 PM' && ${LCELLS(9, "ordered")}.map(x => x.childNodes[0].textContent).join('|') === '13|13|7|3|3';`), await evaluate(`return JSON.stringify([...$item(9).querySelectorAll('[data-lunch-panel] dd')].map(d => d.textContent)) + ' ' + ${LROW(9, "ordered")}.children[0].textContent;`));
  await ctl({ reset: true, partner: false, tick: null, supervisor: true, lunch: false, lunchAll: false, receipt2: false, snapshot: false });
}

async function lunch2Checks() {
  await ctl({ reset: true, visible: true, supervisor: true, superadmin: false, partner: false, tick: null, lunch: true, lunchAll: true, receipt2: true, readFail: false, readDelay: 0, totalsFail: false });
  await gotoList(`${APP}/daily-report`);
  await waitFor(`document.querySelector('li[data-report-id="11"]')`);
  await helpers();
  await evaluate(H2);
  await evaluate(`$btnIn($item(9), 'Details').click(); $btnIn($item(10), 'Details').click();`);
  await waitFor(`${LROW(9, "receipt")} && ${LROW(10, "receipt")}`);
  check("第二步：小表多第 4 行 Receipt（行序 dispatch / guide / current / receipt）", await evaluate(`return [...$item(9).querySelectorAll('[data-lunch-table] tbody tr')].map(r => r.dataset.lunchRow).join('|') === 'dispatch|guide|current|receipt' && ${LROW(9, "receipt")}.textContent.includes('Receipt');`));
  check("Receipt 行：— / 12 / 8 / 2 / 2；Pax 灰「—」不比；Total、三种份数跟 Dispatch 13 / 11 / 1 / 1 不同 ⇒ 红", await evaluate(`const c = ${LCELLS(9, "receipt")}; return c.map(x => x.textContent).join('|') === '—|12|8|2|2' && !c[0].hasAttribute('data-bad') && c.slice(1).every(x => x.hasAttribute('data-bad')) && !c[1].querySelector('[data-short-extra]');`), await evaluate(`return JSON.stringify(${LCELLS(9, "receipt")}.map(x => [x.textContent, x.hasAttribute('data-bad')]));`));
  check("Receipt 行名字下小字：From 1 receipt · read from receipts", await evaluate(`return ${LROW(9, "receipt")}.children[0].textContent.includes('From 1 receipt · read from receipts');`));
  check("没小票的车（Bus 7）：Receipt 行灰字 No receipt yet.", await evaluate(`const n = $item(10).querySelector('[data-lunch-note="receipt"]'); return !!n && n.textContent === 'No receipt yet.';`));
  check("小表下说明多两句（原文）", await evaluate(`return $item(9).querySelector('[data-lunch-panel]').textContent.includes('Red = different from what Dispatch submitted. Total = Turkey + Veggie + Roast Beef. Receipt = all receipts below added up. A receipt has no passenger count.');`));
  check("照片 1：Read: Turkey 8 · Veggie 2 · Roast Beef 2；三格 8 / 2 / 2；Save 灰着；小字 Read from receipt · Read again", await evaluate(`const li = ${RC2(1)}; const vis = [...li.querySelectorAll('[data-read-totals] span')].find(s => getComputedStyle(s).display !== 'none'); return vis?.textContent === 'Read: Turkey 8 · Veggie 2 · Roast Beef 2' && ['turkey','veggie','beef'].map(k => li.querySelector('[data-receipt-count="' + k + '"]').value).join('|') === '8|2|2' && li.querySelector('[data-receipt-save]').disabled && li.querySelector('[data-receipt-source]')?.textContent === 'Read from receipt · ' && !!li.querySelector('[data-receipt-reread]') && li.textContent.includes('From guide');`), await evaluate(`return ${RC2(1)}.textContent;`));
  const warn = "The guide’s count and the receipt are different (Veggie: guide 3, receipt 2; Roast Beef: guide 3, receipt 2). Write what was done before closing.";
  check("Guide ≠ Receipt：黄框原文 + Outcome 框 + 蓝 Save（没改灰着）", await evaluate(`const o = $item(9).querySelector('[data-lunch-outcome]'); const w = o?.querySelector('[data-outcome-warn]'); const s = o?.querySelector('[data-outcome-save]'); return !!o && w.textContent === ${JSON.stringify(warn)} && getComputedStyle(w).color === 'rgb(251, 191, 36)' && !!o.querySelector('textarea') && getComputedStyle(s).backgroundColor === 'rgb(59, 130, 246)' && s.disabled;`), await evaluate(`return $item(9).querySelector('[data-lunch-outcome]')?.textContent;`));
  check("导游没确认的车：不出 Outcome 框", await evaluate(`return !$item(10).querySelector('[data-lunch-outcome]');`));
  check("How to use：Lunch 那句（原文，b3 12-17 要点）", await evaluate(`const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Daily Operation Report')); return d.textContent.replace(/\\s+/g, ' ').includes(${JSON.stringify(HOWTO_LUNCH)});`));
  check("第二步：说明加一句「Each photo is read when it is uploaded.」", await evaluate(`return $item(9).querySelector('[data-lunch-receipts]').textContent.includes('JPG, PNG or WebP, up to 10 MB each. Photos can be added, not deleted. Each photo is read when it is uploaded.');`));

  // 上传：读完才回 ⇒ Reading… + 30 秒那句；读不出 ⇒ 红字后端原话，三格空着
  await ctl({ readFail: true, readDelay: 1500 });
  await evaluate(`${setFiles(9, "dt.items.add(new File([new Uint8Array(500)], 'IMG_2041.jpg', { type: 'image/jpeg' }));")}`);
  await waitFor(`$item(9).querySelector('[data-receipt-chosen]')`);
  let before = (await mockLog()).length;
  await evaluate(`$item(9).querySelector('[data-receipt-upload]').click();`);
  check("上传中：Upload 变灰「Reading…」+ 灰字「This can take up to 30 seconds. Keep this page open.」", await waitFor(`(() => { const u = $item(9).querySelector('[data-receipt-upload]'); return u.disabled && u.textContent === 'Reading…' && $item(9).querySelector('[data-receipt-reading]')?.textContent === 'This can take up to 30 seconds. Keep this page open.'; })()`, 1400));
  check("读不出：也算传成功（Uploaded 绿），照片 2 下红字后端原话，三格空着", (await waitFor(`${RC2(2)} && $item(9).querySelector('[data-receipt-uploaded]')`)) && (await evaluate(`const li = ${RC2(2)}; const e = li.querySelector('[data-read-error]'); return e?.textContent === 'No sandwich counts were found on this receipt. Enter the counts by hand.' && getComputedStyle(e).color === 'rgb(248, 113, 113)' && ['turkey','veggie','beef'].every(k => li.querySelector('[data-receipt-count="' + k + '"]').value === '') && !li.querySelector('[data-read-totals]') && !li.querySelector('[data-receipt-source]');`)));
  check("读不出的那张不算：Receipt 行仍是 From 1 receipt", await waitFor(`${LROW(9, "receipt")}.children[0].textContent.includes('From 1 receipt ·')`));
  check("有一张没份数：小表下黄字「1 receipt has no counts yet. Type them in or click Read again.」（lunch.receipt.unread）", await waitFor(`$item(9).querySelector('[data-receipt-unread]')?.textContent === '1 receipt has no counts yet. Type them in or click Read again.'`));
  await ctl({ readDelay: 0 });
  // 同一张再传 ⇒ 409 原话
  await evaluate(`${setFiles(9, "dt.items.add(new File([new Uint8Array(500)], 'IMG_2041.jpg', { type: 'image/jpeg' }));")}`);
  await waitFor(`$item(9).querySelector('[data-receipt-chosen]')`);
  await evaluate(`$item(9).querySelector('[data-receipt-upload]').click();`);
  check("同一张再传：红字「IMG_2041.jpg: This receipt is already added.」（后端 409 原话）", await waitFor(`[...$item(9).querySelectorAll('[data-receipt-error]')].some(x => x.textContent === 'IMG_2041.jpg: This receipt is already added.')`));

  // 改数：先选后存
  await evaluate(`$setValue(${CNT2(2, "turkey")}, '0'); $setValue(${CNT2(2, "veggie")}, '');`);
  await sleep(200);
  check("填了一部分：Save 亮（蓝）；按 ⇒ 红字「Please fill in: Veggie, Roast Beef.」，不发请求", await evaluate(`const s = ${RC2(2)}.querySelector('[data-receipt-save]'); return !s.disabled && getComputedStyle(s).backgroundColor === 'rgb(59, 130, 246)';`) && (await (async () => { before = (await mockLog()).length; await evaluate(`${RC2(2)}.querySelector('[data-receipt-save]').click();`); await sleep(300); return (await evaluate(`return ${RC2(2)}.querySelector('[data-receipt-card-error]')?.textContent === 'Please fill in: Veggie, Roast Beef.';`)) && !(await mockLog()).slice(before).some((e) => e.method === "PUT"); })()));
  await evaluate(`$setValue(${CNT2(2, "veggie")}, '0'); $setValue(${CNT2(2, "beef")}, '1');`);
  await ctl({ totalsFail: true });
  await sleep(150);
  await evaluate(`${RC2(2)}.querySelector('[data-receipt-save]').click();`);
  check("后端拒 ⇒ 红字「Not saved: 后端原话」，三格留着", (await waitFor(`${RC2(2)}.querySelector('[data-receipt-card-error]')?.textContent === 'Not saved: mock: the counts could not be saved.'`)) && (await evaluate(`return ${CNT2(2, "beef")}.value === '1';`)));
  await ctl({ totalsFail: false });
  before = (await mockLog()).length;
  await evaluate(`${RC2(2)}.querySelector('[data-receipt-save]').click();`);
  check("Save ⇒ PUT /api/operation-reports/9/receipts/2/totals {turkey: 0, veggie: 0, beef: 1}，绿字 Saved", (await waitFor(`${RC2(2)}.querySelector('[data-receipt-saved]')`)) && (await mockLog()).slice(before).some((e) => e.method === "PUT" && e.path === "/api/operation-reports/9/receipts/2/totals" && JSON.stringify(e.body) === '{"turkey":0,"veggie":0,"beef":1}') && (await evaluate(`return getComputedStyle(${RC2(2)}.querySelector('[data-receipt-saved]')).color === 'rgb(74, 222, 128)';`)));
  check("存好：Receipt 行跟着变 — / 13 / 8 / 2 / 3（Total 13 = Dispatch 不红，三种照红），小字 From 2 receipts · edited by ZZ Test Annie at Dec 16, 5:03 PM", await waitFor(`${LCELLS(9, "receipt")}.map(x => x.textContent).join('|') === '—|13|8|2|3' && !${LCELLS(9, "receipt")}[1].hasAttribute('data-bad') && ${LCELLS(9, "receipt")}.slice(2).every(x => x.hasAttribute('data-bad')) && ${LROW(9, "receipt")}.children[0].textContent.includes('From 2 receipts · edited by ZZ Test Annie at Dec 16, 5:03 PM')`), await evaluate(`return ${LROW(9, "receipt")}.textContent;`));
  check("填好份数后：没份数那句消失", await waitFor(`!$item(9).querySelector('[data-receipt-unread]')`));
  check("照片 2 小字：Edited by ZZ Test Annie at Dec 16, 5:03 PM · Read again", await evaluate(`return ${RC2(2)}.querySelector('[data-receipt-source]')?.textContent === 'Edited by ZZ Test Annie at Dec 16, 5:03 PM · ';`), await evaluate(`return ${RC2(2)}.textContent;`));
  check("黄框跟着变：只差 Veggie（guide 3, receipt 2）", await waitFor(`$item(9).querySelector('[data-outcome-warn]')?.textContent.includes('(Veggie: guide 3, receipt 2).')`));

  // 全 0 = 这张不算
  await evaluate(`$setValue(${CNT2(2, "beef")}, '0');`);
  await sleep(150);
  await evaluate(`${RC2(2)}.querySelector('[data-receipt-save]').click();`);
  check("全填 0 存 ⇒ 小字「Not counted (all 0)」，Receipt 行回到 From 1 receipt、8 / 2 / 2", (await waitFor(`${RC2(2)}.querySelector('[data-receipt-source]')?.textContent === 'Not counted (all 0) · '`)) && (await waitFor(`${LCELLS(9, "receipt")}.map(x => x.textContent).join('|') === '—|12|8|2|2' && ${LROW(9, "receipt")}.children[0].textContent.includes('From 1 receipt')`)));

  // b3 审：三格打了数没按 Save 时 Read again 会冲掉 ⇒ 先 confirm；取消不读、三格留着
  const READ_AGAIN_ASK = "You have unsaved counts on this receipt. Read again will replace them. Continue?";
  await ctl({ readFail: false, readDelay: 0 });
  await evaluate(`$setValue(${CNT2(2, "turkey")}, '5');`);
  await sleep(150);
  let dlgBefore = dialogs.length;
  before = (await mockLog()).length;
  await evaluate(`${RC2(2)}.querySelector('[data-receipt-reread]').click();`);
  await sleep(400);
  check("有没存的份数时 Read again：先弹 confirm（原文）；取消 ⇒ 不发 POST …/read，三格仍 5 / 0 / 0，不出 Reading…", dialogs.length === dlgBefore + 1 && dialogs[dialogs.length - 1] === READ_AGAIN_ASK && !(await mockLog()).slice(before).some((e) => e.method === "POST" && e.path.endsWith("/read")) && (await evaluate(`const li = ${RC2(2)}; return ['turkey','veggie','beef'].map(k => li.querySelector('[data-receipt-count="' + k + '"]').value).join('|') === '5|0|0' && !li.querySelector('[data-receipt-rereading]') && !li.querySelector('[data-receipt-save]').disabled;`)), JSON.stringify(dialogs.slice(dlgBefore)));
  dialogs.length = dlgBefore;
  // Read again（读出 0 / 0 / 1）：确认替换后才读；读的时候那张灰掉
  await ctl({ readDelay: 1200 });
  dialogAccept = true;
  before = (await mockLog()).length;
  await evaluate(`${RC2(2)}.querySelector('[data-receipt-reread]').click();`);
  dialogAccept = false;
  check("确认替换：弹过一次 confirm 后才开始读（Reading…）", dialogs.length === dlgBefore + 1 && (await waitFor(`!!${RC2(2)}.querySelector('[data-receipt-rereading]')`, 1100)), JSON.stringify(dialogs.slice(dlgBefore)));
  dialogs.length = dlgBefore;
  check("Read again：那张写 Reading…，三格和 Save 灰掉", await waitFor(`${RC2(2)}.querySelector('[data-receipt-rereading]')?.textContent === 'Reading…' && ${CNT2(2, "turkey")}.disabled && ${RC2(2)}.querySelector('[data-receipt-save]').disabled`, 1100));
  // 后端 reread_receipt：读出来的只放 read_totals，staff 改过的份数不动（这张改成了 0 / 0 / 0，照旧不算）
  check("Read again 改过的那张：POST …/receipts/2/read；红字没了，Read: Turkey 0 · Veggie 0 · Roast Beef 1；三格换回存好的 0 / 0 / 0（打的 5 被替换），小字仍 Not counted (all 0)", (await waitFor(`${RC2(2)}.querySelector('[data-read-totals]') && !${RC2(2)}.querySelector('[data-receipt-rereading]')`)) && (await mockLog()).slice(before).some((e) => e.method === "POST" && e.path === "/api/operation-reports/9/receipts/2/read") && (await evaluate(`const li = ${RC2(2)}; return !li.querySelector('[data-read-error]') && [...li.querySelectorAll('[data-read-totals] span')].find(s => getComputedStyle(s).display !== 'none').textContent === 'Read: Turkey 0 · Veggie 0 · Roast Beef 1' && ['turkey','veggie','beef'].map(k => li.querySelector('[data-receipt-count="' + k + '"]').value).join('|') === '0|0|0' && li.querySelector('[data-receipt-source]').textContent === 'Not counted (all 0) · ';`)), await evaluate(`return ${RC2(2)}.textContent;`));
  await ctl({ readDelay: 0 });
  check("Read again 后 Receipt 行仍 12 / 8 / 2 / 2、From 1 receipt · edited by ZZ Test Annie（后端 count 含 0 / 0 / 0 那张，前端只数算进去的）", await waitFor(`${LCELLS(9, "receipt")}.map(x => x.textContent).join('|') === '—|12|8|2|2' && ${LROW(9, "receipt")}.children[0].textContent.includes('From 1 receipt · edited by ZZ Test Annie at Dec 16, 5:03 PM')`), await evaluate(`return ${LROW(9, "receipt")}.textContent;`));
  // Bus 12 还有一张 409 的照片待传（离开提醒开着）时在 Bus 7 传：整页一个看门的，传完不能弹「要离开吗」。
  const dialogs7 = dialogs.length;
  // 导游没确认（Bus 7）：小票跟现在的 Bus Manifest 比（compare.receipt_against = current），黄框字跟着换
  await evaluate(`${setFiles(10, "dt.items.add(new File([new Uint8Array(500)], 'IMG_3001.jpg', { type: 'image/jpeg' }));")}`);
  await waitFor(`$item(10).querySelector('[data-receipt-chosen]')`);
  await evaluate(`$item(10).querySelector('[data-receipt-upload]').click();`);
  const warn7 = "The Bus Manifest count and the receipt are different (Turkey: Bus Manifest 4, receipt 0; Roast Beef: Bus Manifest 2, receipt 1). Write what was done before closing.";
  check("导游没确认的车传了小票：跟现在的 Bus Manifest 比，黄框原文「The Bus Manifest count and the receipt are different (…)」+ Outcome", await waitFor(`$item(10).querySelector('[data-outcome-warn]')?.textContent === ${JSON.stringify(warn7)}`), await evaluate(`return $item(10).querySelector('[data-lunch-outcome]')?.textContent;`));
  check("Bus 7 Receipt 行红格仍按 Dispatch 比（preview v11：红 = 跟 Dispatch 不同）：— / 1 / 0 / 0 / 1，Total / Turkey / Roast Beef 红，Veggie 0 = Dispatch 0 不红", await evaluate(`const c = ${LCELLS(10, "receipt")}; return c.map(x => x.textContent).join('|') === '—|1|0|0|1' && c.map(x => x.hasAttribute('data-bad')).join() === 'false,true,true,false,true';`), await evaluate(`return JSON.stringify(${LCELLS(10, "receipt")}.map(x => [x.textContent, x.hasAttribute('data-bad')]));`));
  check("Bus 12 有待传照片时在 Bus 7 传完：不弹「要离开吗」，Bus 12 待传照片还在", dialogs.length === dialogs7 && (await evaluate(`return $item(9).querySelector('[data-receipt-chosen]')?.textContent === 'IMG_2041.jpg';`)), JSON.stringify(dialogs.slice(dialogs7)));
  // 导游没确认时后端 receipt_delta 的基准 = 小表 Bus Manifest now 行（同一个 current，b3 12-17 核对后端）：黄框的 Bus Manifest 数跟小表那行一样
  await evaluate(`${setFiles(10, "dt.items.add(new File([new Uint8Array(500)], 'IMG_3002.jpg', { type: 'image/jpeg' }));")}`);
  await ctl({ readFail: true });
  await waitFor(`$item(10).querySelector('[data-receipt-chosen]')`);
  await evaluate(`$item(10).querySelector('[data-receipt-upload]').click();`);
  const RC10 = (id) => `$item(10).querySelector('[data-receipt-id="${id}"]')`;
  check("Bus 7 第二张读不出：红字后端原话（ERR_READ_NONE），三格空", (await waitFor(`${RC10(4)}?.querySelector('[data-read-error]')`)) && (await evaluate(`return ${RC10(4)}.querySelector('[data-read-error]').textContent === 'No sandwich counts were found on this receipt. Enter the counts by hand.' && ['turkey','veggie','beef'].every(k => ${RC10(4)}.querySelector('[data-receipt-count="' + k + '"]').value === '');`)));
  check("读不出的第二张不算：黄框照旧（Turkey: Bus Manifest 4, …），黄框的 Bus Manifest 数 = 小表 Bus Manifest now 行 Turkey 4 / Roast Beef 2（后端 receipt_delta 跟 current 同基准）", (await waitFor(`$item(10).querySelector('[data-outcome-warn]')?.textContent === ${JSON.stringify(warn7)}`)) && (await evaluate(`const c = ${LCELLS(10, "current")}.map(x => x.textContent); return c[2] === '4' && c[4] === '2';`)), await evaluate(`return $item(10).querySelector('[data-outcome-warn]')?.textContent + ' / ' + ${LCELLS(10, "current")}.map(x => x.textContent).join('|');`));
  await ctl({ readFail: false });
  before = (await mockLog()).length;
  dlgBefore = dialogs.length;
  await evaluate(`${RC10(4)}.querySelector('[data-receipt-reread]').click();`);
  check("没改动时 Read again：不弹 confirm，直接读", dialogs.length === dlgBefore, JSON.stringify(dialogs.slice(dlgBefore)));
  check("没改过的那张 Read again 读出：POST …/receipts/4/read；三格 0 / 0 / 1，小字 Read from receipt；Bus 7 Receipt 行 — / 2 / 0 / 0 / 2、From 2 receipts · read from receipts", (await waitFor(`${RC10(4)}.querySelector('[data-receipt-count="beef"]').value === '1'`)) && (await mockLog()).slice(before).some((e) => e.method === "POST" && e.path === "/api/operation-reports/10/receipts/4/read") && (await evaluate(`return ${RC10(4)}.querySelector('[data-receipt-source]')?.textContent === 'Read from receipt · ' && !${RC10(4)}.querySelector('[data-read-error]');`)) && (await waitFor(`${LCELLS(10, "receipt")}.map(x => x.textContent).join('|') === '—|2|0|0|2' && ${LROW(10, "receipt")}.children[0].textContent.includes('From 2 receipts · read from receipts')`)), await evaluate(`return ${LROW(10, "receipt")}.textContent + ' / ' + ${RC10(4)}?.textContent;`));

  // Outcome：没写选 Resolved ⇒ 后端 400，红字原话，Status 不变
  before = (await mockLog()).length;
  await evaluate(`await $sel($item(9).querySelector(':is(select,[data-select-menu])[aria-label^="Status"]'), 'resolved');`);
  check("没写 Outcome 选 Resolved：红字「Write what was done in Outcome before setting Resolved.」，Status 仍是 Open", (await waitFor(`[...$item(9).querySelectorAll('[role=alert]')].some(x => x.textContent === 'Write what was done in Outcome before setting Resolved.')`)) && (await mockLog()).slice(before).some((e) => e.method === "PATCH" && e.body.status === "resolved") && (await evaluate(`return $item(9).querySelector(':is(select,[data-select-menu])[aria-label^="Status"]').value === 'open';`)));
  const OUT = "ZZ Test Called the café: they made only 2 Veggie. They will take one Veggie off the bill.";
  await evaluate(`$setValue($item(9).querySelector('[data-lunch-outcome] textarea'), ${JSON.stringify(OUT)});`);
  check("写了 Outcome：Save 亮，旁边灰字 Not saved yet", await waitFor(`!$item(9).querySelector('[data-outcome-save]').disabled && $item(9).querySelector('[data-lunch-outcome]').textContent.includes('Not saved yet')`));
  check("（这时还有一张 409 的照片留在待传：离开提醒开着）", await evaluate(`return !!$item(9).querySelector('[data-receipt-chosen]');`));
  const dialogsBefore = dialogs.length;
  before = (await mockLog()).length;
  await evaluate(`$item(9).querySelector('[data-outcome-save]').click();`);
  check("Save ⇒ PATCH 只带 {details: {outcome}}；绿字 Saved +「· Outcome · ZZ Test Annie · Dec 16, 5:10 PM」", (await waitFor(`$item(9).querySelector('[data-outcome-saved]') && $item(9).querySelector('[data-outcome-stamp]')`)) && (await mockLog()).slice(before).some((e) => e.method === "PATCH" && e.path === "/api/operation-reports/9" && JSON.stringify(e.body) === JSON.stringify({ details: { outcome: OUT } })) && (await evaluate(`return getComputedStyle($item(9).querySelector('[data-outcome-saved]')).color === 'rgb(74, 222, 128)' && $item(9).querySelector('[data-outcome-stamp]').textContent === '· Outcome · ZZ Test Annie · Dec 16, 5:10 PM' && $item(9).querySelector('[data-lunch-outcome] textarea').value === ${JSON.stringify(OUT)};`)), await evaluate(`return $item(9).querySelector('[data-lunch-outcome]')?.textContent;`));
  check("存 Outcome 不弹「要离开吗」（整块只挂一个离开提醒）", dialogs.length === dialogsBefore, JSON.stringify(dialogs.slice(dialogsBefore)));
  check("History（后端 action 名）：Receipt counts read / Receipt counts changed / Outcome added（field details）都写成文字", await waitFor(`(() => { const h = [...$item(9).querySelectorAll('div')].find(d => d.textContent.startsWith('History:'))?.textContent || ''; return h.includes('Receipt counts read by Lizzie') && h.includes('Receipt counts changed by ZZ Test Annie') && h.includes('Receipt counts read by ZZ Test Annie') && h.includes('Outcome added by ZZ Test Annie') && !h.includes('details changed'); })()`), await evaluate(`return [...$item(9).querySelectorAll('div')].find(d => d.textContent.startsWith('History:'))?.textContent;`));
  // 电脑截图（第二步：Receipt 行、两张小票、Outcome 存好）
  await evaluate(`$item(9).scrollIntoView();`);
  await sleep(400);
  await lunchShot("dor-lunch2-desktop.png");
  // 清空再存 ⇒ 前端拦
  await evaluate(`$setValue($item(9).querySelector('[data-lunch-outcome] textarea'), '');`);
  await sleep(150);
  before = (await mockLog()).length;
  await evaluate(`$item(9).querySelector('[data-outcome-save]').click();`);
  await sleep(300);
  check("清空 Outcome 再按 Save：红字「Please fill in: Outcome.」，不发请求", (await evaluate(`return [...$item(9).querySelectorAll('[data-lunch-outcome] [role=alert]')].some(x => x.textContent === 'Please fill in: Outcome.');`)) && !(await mockLog()).slice(before).some((e) => e.method === "PATCH"));
  await evaluate(`$setValue($item(9).querySelector('[data-lunch-outcome] textarea'), ${JSON.stringify(OUT)});`);
  await sleep(150);
  before = (await mockLog()).length;
  await evaluate(`await $sel($item(9).querySelector(':is(select,[data-select-menu])[aria-label^="Status"]'), 'resolved');`);
  check("写过 Outcome：Resolved 能存（PATCH {status: resolved} 200）", await waitFor(`$item(9) && $item(9).textContent.includes('Resolved')`) || (await mockLog()).slice(before).some((e) => e.method === "PATCH" && e.body.status === "resolved"));

  // 手机 390：Receipt 行缩名、整页不晃、照片卡占满一行、Read 用 T / V / B
  await ctl({ reset: true, lunch: true, lunchAll: true, receipt2: true });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  try {
    await goto(`${APP}/daily-report?id=9`);
    await waitFor(`document.querySelector('li[data-report-id="9"] [data-lunch-row="receipt"]')`);
    await helpers();
    await evaluate(H2);
    check("手机：Receipt 行名 Receipt，四行行名 Dispatch / Guide / Now / Receipt", await evaluate(`const vis = (el) => [...el.querySelectorAll('span')].find(s => getComputedStyle(s).display !== 'none')?.textContent; return [...$item(9).querySelectorAll('[data-lunch-table] tbody tr')].map(r => vis(r.children[0])).join('|') === 'Dispatch|Guide|Now|Receipt';`));
    check("手机：Read: T 8 · V 2 · B 2；照片卡占满一行；整页不左右晃", await evaluate(`const li = ${RC2(1)}; const vis = [...li.querySelectorAll('[data-read-totals] span')].find(s => getComputedStyle(s).display !== 'none'); const ul = li.parentElement.getBoundingClientRect(); return vis?.textContent === 'Read: T 8 · V 2 · B 2' && Math.abs(li.getBoundingClientRect().width - ul.width) < 2 && document.documentElement.scrollWidth <= window.innerWidth;`), await evaluate(`return JSON.stringify([document.documentElement.scrollWidth, window.innerWidth]);`));
    await evaluate(`$item(9).querySelector('[data-lunch-table]').scrollIntoView();`);
    await sleep(400);
    await lunchShot("dor-lunch2-phone.png");
  } finally {
    await cdp("Emulation.clearDeviceMetricsOverride");
  }

  // 看得到、不能改 Status 的员工：Outcome 只读
  await ctl({ reset: true, supervisor: false, lunch: true, lunchAll: true, receipt2: true });
  await goto(`${APP}/daily-report?id=9`);
  await waitFor(`document.querySelector('li[data-report-id="9"] [data-lunch-outcome]')`);
  await helpers();
  await evaluate(H2);
  check("不能改 Status 的员工：Outcome 只读（No outcome yet.），没有框和 Save；小票三格照样能改", await evaluate(`const o = $item(9).querySelector('[data-lunch-outcome]'); return o.querySelector('[data-outcome-text]')?.textContent === 'No outcome yet.' && !o.querySelector('textarea') && !o.querySelector('[data-outcome-save]') && !!${RC2(1)}.querySelector('[data-receipt-save]');`));

  // partner：只看份数（Receipt 行照显示），没有 Outcome、照片、三格、Read again、Upload
  // 先以 staff 写一条 Outcome（有钱数），partner 详情 / 历史都不能看到（后端 hide_outcome）
  await evaluate(`await fetch('/api/operation-reports/9', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ details: { outcome: 'ZZ Test refund $5' } }) });`);
  await ctl({ supervisor: false, partner: true, tick: { switchOn: true, codes: ["report.view"] } });
  const pBefore = (await mockLog()).length;
  await goto(`${APP}/daily-report?id=9`);
  await waitFor(`document.querySelector('li[data-report-id="9"] [data-lunch-row="receipt"]')`);
  await helpers();
  await evaluate(H2);
  check("partner：Receipt 行份数照显示；没有 Outcome / 照片 / 三格 / Read again / Upload", await evaluate(`return ${LCELLS(9, "receipt")}.map(x => x.textContent).join('|') === '—|12|8|2|2' && !$item(9).querySelector('[data-lunch-outcome]') && !$item(9).querySelector('[data-lunch-receipts]') && !$item(9).querySelector('[data-receipt-count]') && !$item(9).textContent.includes('Read again');`));
  check("partner：staff 写的 Outcome 原文、History 里的 Outcome 都看不到（后端给空 / 去掉 details 变化）", await waitFor(`[...$item(9).querySelectorAll('div')].some(d => d.textContent.startsWith('History:'))`) && (await evaluate(`return !$item(9).textContent.includes('ZZ Test refund') && !$item(9).textContent.includes('Outcome');`)), await evaluate(`return $item(9).textContent;`));
  check("partner：页面没发 POST …/read、PUT …/totals", !(await mockLog()).slice(pBefore).some((e) => /\/receipts\/\d+\/(read|totals)$/.test(e.path)));
  await ctl({ reset: true, partner: false, tick: null, supervisor: true, lunch: false, lunchAll: false, receipt2: false });
}

// Dashboard 卡片（compact）：点 Details 展开（已展开就不点），等一下再查。
const OPEN_D = (id) => `await (async () => { const b = [...$item(${id}).querySelectorAll('button')].find(b => b.textContent === 'Details'); if (b) { b.click(); await new Promise(r => setTimeout(r, 400)); } })()`;

async function run() {
  await ctl({ reset: true, supervisor: true, visible: true, widgets404: false, reports403: false, notifyOff: true });

  // ── 1. Dashboard 块 ──
  await openDashboard();
  await waitFor(`$ids('${BLOCK}').length === 3`);
  check("Dashboard 块：只列未结 3 条（已解决的不在）", (await evaluate(`return $ids('${BLOCK}').sort().join(',');`)) === "1,2,3");
  check("上方三类计数", await evaluate(`const t = ${sel}.textContent; return t.includes('Complaint 2') && t.includes('Accident 1') && t.includes('Emergency 0');`));
  check("列表请求不带 status（后端默认未结）", dorCalls(await mockLog()).filter((e) => e.path === "/api/operation-reports" && e.method === "GET" && !isTodayReq(e)).every((e) => !e.query.includes("status")));
  check("「+ Log an incident」白底深字，不是蓝色", await evaluate(`const s = getComputedStyle($btnIn(${sel}, '+ Log an incident')); return s.backgroundColor === 'rgb(248, 250, 252)' && s.color === 'rgb(6, 16, 28)';`));
  check("「View reports →」指向 /daily-report", await evaluate(`return [...${sel}.querySelectorAll('a')].some(a => a.textContent.includes('View reports') && a.getAttribute('href') === '/daily-report');`));

  check("统计块 Open reports = 未结数 3；板块可见时才有这一项", await waitFor(`document.querySelector('[data-stat=reports]')?.textContent.replace('→', '').trim() === '3Open reports'`));
  // ── 2. 主管改状态 / 跟进人 ──
  // preview v9 2g：Dashboard 卡片只有两行，Status / Follow-up 下拉收进 Details（compact）⇒ 先展开。
  await evaluate(`${OPEN_D(2)}; return 1;`);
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
  const editable = (id) => `(${OPEN_D(id)}, !!$item(${id}).querySelector('select, [data-select-menu]'))`;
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
  await gotoList(`${APP}/daily-report`);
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
  await gotoList(`${APP}/daily-report`);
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
  await gotoList(`${APP}/daily-report`);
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
  await gotoList(`${APP}/daily-report`);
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
  await lunch2Checks();
  await snapshotChecks();
  await summaryChecks();
  await mixedChecks();
  await resultChecks();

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

// ── DOR 总表（preview v9 A7DcAPyFZVnabpJri3KCGD + Annie 2026-12-17「不要画胶囊」「出发后半个小时就不需要刷新」）──
const SUM_SHOTS = process.env.SUM_SHOTS || SHOTS;
async function sumShot(name) {
  const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  require("fs").mkdirSync(SUM_SHOTS, { recursive: true });
  require("fs").writeFileSync(path.join(SUM_SHOTS, name), Buffer.from(data, "base64"));
}
// 无胶囊：root 里没有 999px / 大圆角的东西（按钮、输入框除外），类型 / 状态字没有边框、没有底色。
const NO_PILLS = (root) => `(() => {
  const r = ${root};
  const bad = [...r.querySelectorAll('*')].filter(e => {
    if (e.closest('button, input, select, textarea, [data-select-menu], [role=listbox]')) return false;
    const s = getComputedStyle(e);
    return parseFloat(s.borderTopLeftRadius) > 40 || s.borderTopLeftRadius.includes('e+');
  });
  const tags = [...r.querySelectorAll('[data-status-tag], [data-type-tag], [data-farm-out]')];
  const framed = tags.filter(e => { const s = getComputedStyle(e); return s.borderTopWidth !== '0px' || s.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(s.paddingLeft) > 0; });
  return JSON.stringify({ bad: bad.map(e => e.tagName + '.' + e.className).slice(0, 5), framed: framed.map(e => e.textContent).slice(0, 5), tags: tags.length });
})()`;
const SUMQ = "document.querySelector('[data-summary-table]')";
const rowKeys = `[...document.querySelectorAll('[data-summary-row]')].map(r => r.dataset.summaryRow)`;
const rowOf = (key) => `document.querySelector('[data-summary-row="${key}"]')`;
const sumGets = (log) => log.filter((e) => e.path === "/api/operation-reports" && e.method === "GET" && !/[?&]limit=1(&|$)/.test(e.query) && !isTodayReq(e));
// 60 秒的轮询在检查里换成 1.5 秒（只改测试页面里的 setInterval，产品代码不动）。
// 跨午夜检查用：页面里的 Date 整体往后拨 window.__dayShift 毫秒（默认 0，不影响别的检查）。
const DATE_SHIFT = `(() => { const RD = Date; window.__dayShift = 0; class SD extends RD { constructor(...a) { if (a.length) super(...a); else super(RD.now() + window.__dayShift); } static now() { return RD.now() + window.__dayShift; } } window.Date = SD; })();`;
const FAST_POLL = `(() => { const si = window.setInterval; window.setInterval = (fn, ms, ...a) => si(fn, ms === 60000 ? 1500 : ms, ...a); })();`;

async function openReports() {
  await goto(`${APP}/daily-report`);
  await waitFor(`document.querySelector('[data-type-counts]')`);
  await helpers();
  await evaluate(H2);
}

// ── 一打开就是全部类型总表（Annie 2026-12-21「Daily Operation Report 总表 动手」，preview BFsCC3hXKgDPk7UajAvzLJ E1–E14）──
async function mixedChecks() {
  await ctl({ reset: true, visible: true, supervisor: true, superadmin: false, partner: false, tick: null, summary: true, mixed: true, lunch: true, lunchAll: true, b4: true, b7: true });
  const M = "document.querySelector('main')";
  const HEAD = "document.querySelector('[data-summary-heading]')?.textContent.replace(/\\s+/g, ' ').trim()";
  const STATUS_ON = "document.querySelector('[aria-label=\"Status filter\"] [aria-pressed=true]')?.textContent";
  const tourSel = `document.querySelector('[aria-label="Tour filter"]')`;
  let before = (await mockLog()).length;
  await openReports();
  check("打开 /daily-report（什么都不点）：直接是全部类型的电脑版总表，没有逐条卡片（E1）", await waitFor(`${SUMQ}?.dataset.summaryTable === 'desktop' && !document.querySelector('main li[data-report-id]')`));
  check("打开即总表：状态默认 All；请求不带 type、带全部状态 + date_by=event", (await evaluate(`return ${STATUS_ON} === 'All';`)) && sumGets((await mockLog()).slice(before)).some((e) => !e.query.includes("type=") && e.query.includes("date_by=event") && e.query.includes("status=open%2Cin_progress%2Cwaiting_reschedule%2Cresolved")));
  check("表头 Date / Tour / Unresolved / Reports（E5 / 第 7 节）", await evaluate(`return [...${SUMQ}.querySelectorAll('th')].map(t => t.textContent).join('|') === 'Date|Tour|Unresolved|Reports';`));
  check("上面那行「All reports by date · 11 unresolved · 1 lunch with differences · Click a count to see one type.」+ 右边 List view", await evaluate(`return ${HEAD} === 'All reports by date · 11 unresolved · 1 lunch with differences · Click a count to see one type.' && document.querySelector('[data-dor-view-toggle="list"]').textContent === 'List view';`), await evaluate(`return ${HEAD};`));
  const keys = JSON.stringify(["2026-12-16|Lower", "2026-12-16|South", "2026-12-15|Lower", "2026-12-15|South", "2026-12-15|No tour", "2026-12-14|West", "2026-12-13|CHD", "2026-12-13|HD Bus Tour", "2026-12-13|West", "2026-10-24|No tour", "2026-10-22|No tour"]);
  check("五种混在一张表：一行 = 一天 × 一个团简写，新日期在上、同一天 A→Z、No tour 最后（E2）", (await evaluate(`return JSON.stringify(${rowKeys});`)) === keys, await evaluate(`return JSON.stringify(${rowKeys});`));
  check("各类用自己的日期（E5）：Lunch 团期 12-16；Complaint 131 登记日 12-15（不是团期 12-13）；Accident 1 发生日 10-24；Emergency 4 登记日 10-22", await evaluate(`const has = (k, id) => !!document.querySelector('[data-summary-row="' + k + '"] [data-summary-order="' + id + '"]'); return has('2026-12-16|South', 9) && has('2026-12-15|Lower', 131) && has('2026-10-24|No tour', 1) && has('2026-10-22|No tour', 4);`));
  check("行内先按类型（Complaint → Accident → No show），同类再按登记时间（E4）", await evaluate(`return [...${rowOf("2026-12-15|Lower")}.querySelectorAll('[data-summary-type]')].map(t => t.dataset.summaryType).join(',') === 'complaint,accident,no_show';`));
  check("每单前面是彩色类型字（E3）：Complaint 蓝、Accident 黄、No show 紫、Lunch 粉、Emergency 红；无框无底色、大写粗字", await evaluate(`const c = (id) => getComputedStyle(document.querySelector('[data-summary-order="' + id + '"] [data-summary-type]')); const t = document.querySelector('[data-summary-order="131"] [data-summary-type]'); return t.textContent === 'Complaint' && c(131).color === 'rgb(125, 211, 252)' && c(132).color === 'rgb(251, 191, 36)' && c(101).color === 'rgb(196, 181, 253)' && c(9).color === 'rgb(249, 168, 212)' && c(133).color === 'rgb(248, 113, 113)' && c(131).borderTopWidth === '0px' && c(131).backgroundColor === 'rgba(0, 0, 0, 0)' && c(131).textTransform === 'uppercase' && c(131).fontWeight === '800';`));
  check("第二行合写（E6）：代理商整行去重（Klook 一次），再 No show 导游司机 / Accident 司机", await evaluate(`return document.querySelector('[data-summary-row="2026-12-15|Lower"] td:nth-child(2) small').textContent === 'Klook · Guide: Scarlett G · Driver: Freddy L / Driver: ZZ Driver K';`), await evaluate(`return document.querySelector('[data-summary-row="2026-12-15|Lower"] td:nth-child(2) small')?.textContent;`));
  check("Complaint 的团期挪到那一单后面灰字「Tour date Dec 13」，第二行不写（E6）", await evaluate(`return document.querySelector('[data-summary-order="131"] [data-summary-tour-date]')?.textContent === 'Tour date Dec 13' && !document.querySelector('[data-summary-row="2026-12-15|Lower"] small').textContent.includes('Tour date');`));
  check("Lunch 照旧（E7）：车号、Differences 红字；那一行 Unresolved 下写「1 with differences」", await evaluate(`const o = document.querySelector('[data-summary-order="9"]'); return o.textContent.includes('Bus 12') && o.textContent.includes('Differences') && document.querySelector('[data-summary-row="2026-12-16|South"]').textContent.includes('1 with differences');`));
  check("未处理数：12-15 Lower 2（131 Open、101 Open；132 Resolved 不算）", await evaluate(`return document.querySelector('[data-summary-row="2026-12-15|Lower"] [data-summary-unresolved]').textContent === '2';`));
  const pills = JSON.parse(await evaluate(`return ${NO_PILLS(M)};`));
  check("混合总表不画胶囊", pills.bad.length === 0 && pills.framed.length === 0, JSON.stringify(pills));
  await sumShot("dor-mixed-desktop.png");
  // Details 原地展开（同单类总表）
  await evaluate(`[...document.querySelectorAll('[data-summary-order="131"] button')].find(b => b.textContent === 'Details').click();`);
  check("混合总表点 Details：在这一行下面展开那张报告卡", await waitFor(`document.querySelector('[data-summary-expand="2026-12-15|Lower"] li[data-report-id="131"]')`));
  await evaluate(`[...document.querySelectorAll('[data-summary-order="131"] button')].find(b => b.textContent === 'Hide details').click();`);

  // 点计数单类 / 再点回全部（E8）
  await evaluate(`${CNT(M, "lunch")}.click();`);
  check("点 Lunch：只看 Lunch（就是现在的单类总表：表头 Tour date … Lunch check，没有类型字）", await waitFor(`${HEAD}?.startsWith('Lunch by tour date') && [...${SUMQ}.querySelectorAll('th')].map(t => t.textContent).join('|') === 'Tour date|Tour|Unresolved|Lunch check' && !document.querySelector('[data-summary-type]')`));
  await evaluate(`${CNT(M, "lunch")}.click();`);
  check("再点 Lunch：回到全部类型（11 行），状态仍 All", await waitFor(`${HEAD}?.startsWith('All reports by date') && document.querySelectorAll('[data-summary-row]').length === 11 && ${STATUS_ON} === 'All'`));

  // Tour 下拉 / 搜索 / Anyone / From（E12）
  check("Tour 下拉：列混合表里出现过的团，No tour 最后，未处理数在后", JSON.stringify(await evaluate(`return (await $selOptions(${tourSel})).map(o => o.label);`)) === JSON.stringify(["All tours · 11", "CHD", "HD Bus Tour · 1", "Lower · 3", "South · 2", "West · 1", "No tour · 4"]), JSON.stringify(await evaluate(`return (await $selOptions(${tourSel})).map(o => o.label);`)));
  await evaluate(`await $sel(${tourSel}, 'Lower');`);
  check("Tour 选 Lower：只剩 12-16 Lower（Lunch）、12-15 Lower（三种）", await waitFor(`JSON.stringify(${rowKeys}) === JSON.stringify(["2026-12-16|Lower","2026-12-15|Lower"])`));
  await evaluate(`await $sel(${tourSel}, '');`);
  await waitFor(`document.querySelectorAll('[data-summary-row]').length === 11`);
  before = (await mockLog()).length;
  await evaluate(`$setValue(document.querySelector('input[aria-label="Search reports"]'), 'CHDMIX131');`);
  check("搜索 CHDMIX131：交给后端（q=），只剩那一单所在的行", (await waitFor(`JSON.stringify(${rowKeys}) === JSON.stringify(["2026-12-15|Lower"]) && document.querySelectorAll('[data-summary-order]').length === 1`)) && sumGets((await mockLog()).slice(before)).some((e) => e.query.includes("q=CHDMIX131") && !e.query.includes("type=")));
  await evaluate(`$setValue(document.querySelector('input[aria-label="Search reports"]'), '');`);
  await waitFor(`document.querySelectorAll('[data-summary-row]').length === 11`);
  before = (await mockLog()).length;
  await evaluate(`await $sel(document.querySelector('[aria-label="Follow-up filter"]'), 'none');`);
  check("Anyone 选 Not assigned：请求带 follow_up_user_id=none，有跟进人的 10-22 Emergency 那行不见", (await waitFor(`!${rowKeys}.includes('2026-10-22|No tour') && ${rowKeys}.includes('2026-10-24|No tour')`)) && sumGets((await mockLog()).slice(before)).some((e) => e.query.includes("follow_up_user_id=none")));
  await evaluate(`await $sel(document.querySelector('[aria-label="Follow-up filter"]'), '');`);
  await waitFor(`document.querySelectorAll('[data-summary-row]').length === 11`);
  await evaluate(`$setValue(document.querySelector('input[aria-label="From date"]'), '2026-12-15');`);
  check("From 12-15：按第一列 Date 筛，只留 12-16、12-15 的 5 行", await waitFor(`JSON.stringify(${rowKeys}) === JSON.stringify(["2026-12-16|Lower","2026-12-16|South","2026-12-15|Lower","2026-12-15|South","2026-12-15|No tour"])`));
  await evaluate(`$setValue(document.querySelector('input[aria-label="From date"]'), '');`);
  await waitFor(`document.querySelectorAll('[data-summary-row]').length === 11`);

  // List view ↔ Summary table（E9）
  await evaluate(`document.querySelector('[data-dor-view-toggle="list"]').click();`);
  check("点 List view：换成逐条卡片，状态 Unresolved，那里换成「Summary table」，没有 Tour 下拉", await waitFor(`!${SUMQ} && document.querySelector('main li[data-report-id]') && ${STATUS_ON} === 'Unresolved' && document.querySelector('[data-dor-view-toggle="summary"]')?.textContent === 'Summary table' && !${tourSel}`));
  check("List view / Summary table 是灰色下划线字，不是蓝色实心键", await evaluate(`const s = getComputedStyle(document.querySelector('[data-dor-view-toggle]')); return s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.textDecorationLine.includes('underline') && !s.color.includes('59, 130, 246');`));
  await evaluate(`${CNT(M, "no_show")}.click();`);
  check("列表里点 No show：按类型筛列表（不进总表）", await waitFor(`!${SUMQ} && $ids('main').length > 0 && [...document.querySelectorAll('main li[data-report-id]')].every(li => li.querySelector('[data-type-tag]')?.textContent === 'No show')`));
  await evaluate(`${CNT(M, "no_show")}.click();`);
  await evaluate(`document.querySelector('[data-dor-view-toggle="summary"]').click();`);
  check("点 Summary table：回到全部类型总表，状态换回 All", await waitFor(`!!${SUMQ} && ${HEAD}?.startsWith('All reports by date') && ${STATUS_ON} === 'All' && document.querySelectorAll('[data-summary-row]').length === 11`));

  // ?id= 老链接（E10）
  await goto(`${APP}/daily-report?id=101`);
  check("?id=101：那一条置顶展开，下面是全部类型总表", await waitFor(`document.querySelector('main li[data-report-id]')?.dataset.reportId === '101' && !!${SUMQ} && ${HEAD}?.startsWith('All reports by date') && document.querySelector('main li[data-report-id="101"]').compareDocumentPosition(${SUMQ}) & Node.DOCUMENT_POSITION_FOLLOWING`));

  // Dashboard「View reports →」（E11）
  await openDashboard();
  const href = await evaluate(`return [...${sel}.querySelectorAll('a')].find(a => a.textContent.includes('View reports'))?.getAttribute('href') ?? null;`);
  await goto(`${APP}${href || "/x"}`);
  check("Dashboard「View reports →」= /daily-report，点进去落在全部类型总表", href === "/daily-report" && (await waitFor(`${HEAD}?.startsWith('All reports by date')`)), String(href));

  // 手机 390
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  try {
    await openReports();
    check("手机：打开就是手机版总表（日期小标题 + 每团一张卡），每单前有类型字", await waitFor(`${SUMQ}?.dataset.summaryTable === 'phone' && document.querySelector('[data-summary-day="2026-12-15"]') && document.querySelectorAll('[data-summary-row="2026-12-15|Lower"] [data-summary-type]').length === 3`));
    check("手机：List view 看得到；整页不左右晃", await evaluate(`return document.querySelector('[data-dor-view-toggle="list"]').getBoundingClientRect().width > 0 && document.documentElement.scrollWidth <= window.innerWidth;`));
    await evaluate(`document.querySelector('[data-summary-row="2026-12-15|Lower"]').scrollIntoView();`);
    await sleep(300);
    await sumShot("dor-mixed-phone.png");
    await evaluate(`document.querySelector('[data-dor-view-toggle="list"]').click();`);
    check("手机：List view 也不左右晃", (await waitFor(`!!document.querySelector('main li[data-report-id]')`)) && (await evaluate(`return document.documentElement.scrollWidth <= window.innerWidth;`)));
  } finally {
    await cdp("Emulation.clearDeviceMetricsOverride");
  }
  await ctl({ reset: true });
}

async function openList() {
  await gotoList(`${APP}/daily-report`);
  await waitFor(`document.querySelector('[data-type-counts]')`);
  await helpers();
  await evaluate(H2);
}

async function summaryChecks() {
  await ctl({ reset: true, visible: true, supervisor: true, superadmin: false, partner: false, tick: null, lunch: false, summary: true, b7: true });
  const M = "document.querySelector('main')";
  const typeSel = `document.querySelector('[aria-label="Type filter"]')`;
  const tourSel = `document.querySelector('[aria-label="Tour filter"]')`;
  await openList();
  // 先打开的是总表（带 date_by），点 List view 之后最后那次列表请求不带 date_by。
  await waitFor(`!!document.querySelector('li[data-report-id="101"]')`);
  const lmLog = await mockLog();
  check("总表：列表模式没有 Tour 下拉", await evaluate(`return !${tourSel};`));
  // 列表模式（不带 date_by）：后端 924b0e5e 起默认模式也补客人名 ⇒ 客人名粗体在前、订单号只写一次；那一句照旧在卡片上（列表卡片不改）。
  check("列表模式：请求不带 date_by，No show 卡片显示客人名（ZZ Test Gil），订单号只出现一次，那一句照旧", (await waitFor(`(() => { const li = document.querySelector('li[data-report-id="101"]'); return li && li.querySelector('[data-report-subject]')?.textContent === 'ZZ Test Gil' && li.textContent.split('CHDSUM101').length === 2 && li.querySelector('[data-report-order]').textContent === 'CHDSUM101' && li.textContent.includes('marked No show (Bus)'); })()`)) && (() => { const lg = sumGets(lmLog); return lg.length > 0 && !lg[lg.length - 1].query.includes("date_by"); })(), await evaluate(`return document.querySelector('li[data-report-id="101"]')?.textContent;`));
  // ?id= 打开：单条 GET /api/operation-reports/{id} 也补客人名（924b0e5e）。
  {
    const b0 = (await mockLog()).length;
    await goto(`${APP}/daily-report?id=101`);
    check("?id=101：那条置顶，卡片显示客人名 ZZ Test Gil、订单号只一次；单条 GET 回的 subject_name 也是客人名", (await waitFor(`(() => { const li = document.querySelector('main li[data-report-id]'); return li && li.dataset.reportId === '101' && li.querySelector('[data-report-subject]')?.textContent === 'ZZ Test Gil' && li.textContent.split('CHDSUM101').length === 2; })()`)) && (await mockLog()).slice(b0).some((e) => e.path === "/api/operation-reports/101" && e.method === "GET") && (await evaluate(`return fetch('/api/operation-reports/101', { credentials: 'include' }).then(r => r.json()).then(j => j.report.subject_name === 'ZZ Test Gil' && j.report.headline === 'CHDSUM101');`)), await evaluate(`return document.querySelector('main li[data-report-id]')?.textContent;`));
    await openReports();
    await waitFor(`!!${SUMQ}`);
  }
  let before = (await mockLog()).length;
  await evaluate(`${CNT(M, "no_show")}.click();`);
  await waitFor(`!!${SUMQ}`);
  check("总表：点 No show 出电脑版总表，表头 Tour date / Tour / Unresolved / Orders", await evaluate(`return ${SUMQ}.dataset.summaryTable === 'desktop' && [...${SUMQ}.querySelectorAll('th')].map(t => t.textContent).join('|') === 'Tour date|Tour|Unresolved|Orders';`));
  check("总表：一行 = 一天 × 一个简写，日期新的在上、同一天 A→Z（D1 / D17）", (await evaluate(`return JSON.stringify(${rowKeys});`)) === JSON.stringify(["2026-12-15|Lower", "2026-12-15|South", "2026-12-14|West", "2026-12-13|CHD", "2026-12-13|HD Bus Tour", "2026-12-13|West"]), await evaluate(`return JSON.stringify(${rowKeys});`));
  check("总表：同一天同一简写的两个产品码合成一行，单按登记时间新到旧（South：CHDSUM102、CHDSUM103）", await evaluate(`return [...${rowOf("2026-12-15|South")}.querySelectorAll('[data-summary-order]')].map(o => o.dataset.summaryOrder).join(',') === '102,103';`));
  check("总表：第二行代理商在前、再导游 / 司机；同一人写 Guide / Driver（D13–D16）", await evaluate(`const sm = (k) => document.querySelector('[data-summary-row="' + k + '"] td:nth-child(2) small').textContent; return sm('2026-12-15|Lower') === 'Klook · Guide: Scarlett G · Driver: Freddy L' && sm('2026-12-15|South') === 'Las Vegas Grand Canyon Tours · Guide / Driver: Carlos C';`));
  check("总表：几组导游司机用「/」隔开、几个代理商逗号去重（D18）；没有导游司机写 not on the report", await evaluate(`const sm = (k) => document.querySelector('[data-summary-row="' + k + '"] td:nth-child(2) small').textContent; return sm('2026-12-13|West') === 'GetYourGuide, Hotelbeds · Guide: Brandon L · Driver: Luis R / Guide: Joe-TG · Driver: Shannon H' && sm('2026-12-13|CHD') === 'Viator · Guide / Driver: not on the report';`), await evaluate(`return document.querySelector('[data-summary-row="2026-12-13|West"] td:nth-child(2) small').textContent;`));
  check("tour_note：后端没这个字段 ⇒ 谁都不打星（CHD 也不打，前端不写死团）、表下没有注释", await evaluate(`return document.querySelector('[data-summary-row="2026-12-13|CHD"] td:nth-child(2) b').textContent === 'CHD' && ![...document.querySelectorAll('[data-summary-row] td:nth-child(2) b')].some(b => b.textContent.includes('*')) && !document.querySelector('[data-summary-footnote]');`));
  check("总表：同一天第二行起日期格空着，下一天有较亮的分隔线", await evaluate(`const c = (k) => document.querySelector('[data-summary-row="' + k + '"] td:first-child'); return c('2026-12-15|South').textContent === '' && c('2026-12-15|Lower').textContent === 'Dec 15Tue' && /0\\.22\\)$/.test(getComputedStyle(c('2026-12-14|West')).borderTopColor);`));
  check("总表：未处理数只在有的行（Lower 1、12-14 West 1、HD Bus Tour 1 = Waiting 也算），黄字 + 左边黄条；其余空着", await evaluate(`const u = (k) => document.querySelector('[data-summary-row="' + k + '"] [data-summary-unresolved]'); const edge = (k) => getComputedStyle(document.querySelector('[data-summary-row="' + k + '"] td:first-child')).boxShadow; return u('2026-12-15|Lower').textContent === '1' && u('2026-12-14|West').textContent === '1' && u('2026-12-13|HD Bus Tour').textContent === '1' && !u('2026-12-15|South') && !u('2026-12-13|West') && getComputedStyle(u('2026-12-15|Lower')).color === 'rgb(251, 191, 36)' && edge('2026-12-15|Lower').includes('251, 191, 36') && edge('2026-12-15|South') === 'none';`));
  check("总表：上面那行「No show by tour date · 3 unresolved · Click No show again to see all types.」", await evaluate(`return document.querySelector('[data-summary-heading]').textContent.replace(/\\s+/g, ' ').trim() === 'No show by tour date · 3 unresolved · Click No show again to see all types.';`));
  check("总表：进来状态自动 All；请求带 type=no_show、全部状态、date_by=event、limit=1000（B1 已上），没填日期不带 from / to", (await evaluate(`return document.querySelector('[aria-label="Status filter"] [aria-pressed=true]').textContent === 'All';`)) && sumGets((await mockLog()).slice(before)).some((e) => e.query.includes("type=no_show") && e.query.includes("resolved") && e.query.includes("date_by=event") && e.query.includes("limit=1000") && !e.query.includes("from=")));
  check("总表：顶上计数只数未处理（B7 counts_unresolved）：No show 3，不是 8", await evaluate(`return ${CNT(M, "no_show")}.textContent === 'No show 3' && ${CNT(M, "no_show")}.getAttribute('aria-pressed') === 'true';`));
  check("总表：订单号 = 链接，新标签页开 /orders/单号（noopener），带 ↗、浅蓝下划线", await evaluate(`const a = document.querySelector('[data-summary-order="101"] a'); const s = getComputedStyle(a); return a.getAttribute('href') === '/orders/CHDSUM101' && a.target === '_blank' && a.rel.includes('noopener') && a.textContent === 'CHDSUM101 ↗' && s.color === 'rgb(147, 197, 253)' && s.textDecorationLine.includes('underline');`));
  check("总表：每单写客人名、状态彩色字（Open 黄、Resolved 绿、Waiting 紫）", await evaluate(`const st = (id) => document.querySelector('[data-summary-order="' + id + '"] [data-status-tag]'); return document.querySelector('[data-summary-order="101"]').textContent.includes('ZZ Test Gil') && st(101).textContent === 'Open' && getComputedStyle(st(101)).color === 'rgb(251, 191, 36)' && getComputedStyle(st(102)).color === 'rgb(74, 222, 128)' && st(106).textContent === 'Waiting for rescheduled tour' && getComputedStyle(st(106)).color === 'rgb(196, 181, 253)';`));
  const pills = JSON.parse(await evaluate(`return ${NO_PILLS(M)};`));
  check("不画胶囊：总表页没有 999px / 大圆角标签，状态字无框无底色", pills.bad.length === 0 && pills.framed.length === 0 && pills.tags > 0, JSON.stringify(pills));
  check("总表：没有蓝色实心键（只读，没有提交动作）", await evaluate(`return ![...document.querySelectorAll('main button')].some(b => getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)');`));
  await sumShot("dor-summary-desktop.png");

  // Details 原地展开报告卡（D4），再点收起
  await evaluate(`[...document.querySelectorAll('[data-summary-order="101"] button')].find(b => b.textContent === 'Details').click();`);
  check("总表：点 Details 在这一行下面展开那张报告卡（ReportItem，已展开），键变 Hide details", await waitFor(`document.querySelector('[data-summary-expand="2026-12-15|Lower"] li[data-report-id="101"]') && [...document.querySelectorAll('[data-summary-order="101"] button')].some(b => b.textContent === 'Hide details' && b.getAttribute('aria-expanded') === 'true')`));
  check("展开的报告卡（v9 2a）：头三行 = 类型 · 客人名 · 订单号 · 时间 / 发生了什么（preview v2 A）/ 状态 · Follow-up · Hide details；订单号只一次；Status 下拉在下面", await evaluate(`const li = document.querySelector('li[data-report-id="101"]'); const r1 = li.children[0].textContent, r2 = li.children[2].textContent; if (!li.children[1].matches('[data-report-what]')) return false; return li.querySelector('[data-report-subject]').textContent === 'ZZ Test Gil' && r1.split('CHDSUM101').length === 2 && r1.includes('Dec 15, 4:57 AM') && r2.startsWith('Open') && r2.includes('Follow-up:') && r2.endsWith('Hide details') && !li.children[2].querySelector('select, [data-select-menu]') && !!li.querySelector('[data-report-compact-extra] :is(select,[data-select-menu])[aria-label^="Status"]');`), await evaluate(`return [...document.querySelector('li[data-report-id="101"]').children].slice(0, 3).map(e => e.textContent).join(' ‖ ');`));
  check("展开的报告卡：类型 NO SHOW 是彩色字，无框", await evaluate(`const t = document.querySelector('li[data-report-id="101"] [data-type-tag]'); const s = getComputedStyle(t); return t.textContent === 'No show' && s.borderTopWidth === '0px' && s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.color === 'rgb(196, 181, 253)' && s.fontWeight === '800';`));
  await sumShot("dor-summary-expanded.png");
  // b3 非阻断 ②：展开卡片里改状态（PATCH 后 reload）⇒ 表不换成 Loading、还是同一张表，展开的卡还开着，滚动不跳
  await evaluate(`window.scrollTo(0, 120); window.__sumTbl = ${SUMQ}; window.__sumLost = false; window.__sumLoading = false; window.__sumObs = new MutationObserver(() => { if (${SUMQ} !== window.__sumTbl) window.__sumLost = true; if ([...document.querySelectorAll('main div')].some(d => d.children.length === 0 && d.textContent === 'Loading…')) window.__sumLoading = true; }); window.__sumObs.observe(document.querySelector('main'), { childList: true, subtree: true }); window.__sumY = window.scrollY;`);
  before = (await mockLog()).length;
  await evaluate(`await $sel(document.querySelector('li[data-report-id="101"] :is(select,[data-select-menu])[aria-label^="Status"]'), 'in_progress');`);
  const reloaded = await waitFor(`document.querySelector('[data-summary-order="101"] [data-status-tag]')?.textContent === 'In progress'`, 8000);
  check("保存后重拉（b3 ②）：PATCH 后总表重新取了、101 状态变 In progress", reloaded && (await mockLog()).slice(before).some((e) => e.method === "PATCH" && e.path === "/api/operation-reports/101") && sumGets((await mockLog()).slice(before)).some((e) => e.query.includes("type=no_show")));
  check("保存后重拉（b3 ②）：没换成 Loading，还是同一张表，展开的卡还开着，滚动位置不变", await evaluate(`window.__sumObs.disconnect(); return !window.__sumLost && !window.__sumLoading && ${SUMQ} === window.__sumTbl && !!document.querySelector('[data-summary-expand="2026-12-15|Lower"] li[data-report-id="101"]') && window.scrollY === window.__sumY;`), await evaluate(`return JSON.stringify({ lost: window.__sumLost, loading: window.__sumLoading, y: window.scrollY, y0: window.__sumY });`));
  await evaluate(`[...document.querySelectorAll('[data-summary-order="101"] button')].find(b => b.textContent === 'Hide details').click();`);
  check("总表：再点 Hide details 收起", await waitFor(`!document.querySelector('[data-summary-expand]')`));

  // Tour 下拉（D9–D12、D15）
  check("Tour 下拉：All tours · 3，团 A→Z，未处理数写在后面、0 不写", JSON.stringify(await evaluate(`return (await $selOptions(${tourSel})).map(o => o.label);`)) === JSON.stringify(["All tours · 3", "CHD", "HD Bus Tour · 1", "Lower · 1", "South", "West · 1"]), JSON.stringify(await evaluate(`return (await $selOptions(${tourSel})).map(o => o.label);`)));
  await evaluate(`await $sel(${tourSel}, 'West');`);
  check("Tour 选 West：只剩 West 两行，上面那行带团名「· West · 1 unresolved」", await waitFor(`JSON.stringify(${rowKeys}) === JSON.stringify(["2026-12-14|West","2026-12-13|West"]) && document.querySelector('[data-summary-heading]').textContent.includes('No show by tour date · West · 1 unresolved')`));
  await evaluate(`[...document.querySelectorAll('[aria-label="Status filter"] button')].find(b => b.textContent === 'Unresolved').click();`);
  check("状态点 Unresolved：叠加 Tour，只剩 12-14 West；计数不变（D14）", await waitFor(`JSON.stringify(${rowKeys}) === JSON.stringify(["2026-12-14|West"])`) && (await evaluate(`return ${CNT(M, "no_show")}.textContent === 'No show 3';`)));
  await evaluate(`[...document.querySelectorAll('[aria-label="Status filter"] button')].find(b => b.textContent === 'Resolved').click();`);
  check("状态点 Resolved：只剩 12-13 West", await waitFor(`JSON.stringify(${rowKeys}) === JSON.stringify(["2026-12-13|West"])`));
  await evaluate(`[...document.querySelectorAll('[aria-label="Status filter"] button')].find(b => b.textContent === 'All').click();`);
  await evaluate(`await $sel(${tourSel}, '');`);
  await waitFor(`document.querySelectorAll('[data-summary-row]').length === 6`);

  // From / To 指团期，前端自己筛（B1 之前），不带给后端
  before = (await mockLog()).length;
  await evaluate(`$setValue(document.querySelector('input[aria-label="From date"]'), '2026-12-14');`);
  check("From 12-14：只留团期 12-14、12-15 的行", await waitFor(`JSON.stringify(${rowKeys}) === JSON.stringify(["2026-12-15|Lower","2026-12-15|South","2026-12-14|West"])`));
  check("From：总表请求带 date_by=event&from=2026-12-14（B1 开关 SERVER_EVENT_DATES 开着，后端按团期筛）", sumGets((await mockLog()).slice(before)).some((e) => e.query.includes("date_by=event") && e.query.includes("from=2026-12-14")));
  await evaluate(`$setValue(document.querySelector('input[aria-label="From date"]'), '');`);
  await waitFor(`document.querySelectorAll('[data-summary-row]').length === 6`);

  // 搜索订单号
  await evaluate(`$setValue(document.querySelector('input[aria-label="Search reports"]'), 'CHDSUM104');`);
  check("搜索 CHDSUM104：总表只留那一单的行", await waitFor(`JSON.stringify(${rowKeys}) === JSON.stringify(["2026-12-14|West"])`));
  await evaluate(`$setValue(document.querySelector('input[aria-label="Search reports"]'), '');`);
  await waitFor(`document.querySelectorAll('[data-summary-row]').length === 6`);

  // 再点 No show 回到全部类型总表（2026-12-21 E8），状态仍 All，Tour 下拉还在
  await evaluate(`${CNT(M, "no_show")}.click();`);
  check("再点 No show：回到全部类型总表（不回列表），状态仍 All，Tour 下拉还在", await waitFor(`!!${SUMQ} && document.querySelector('[data-summary-heading]')?.textContent.startsWith('All reports by date') && !document.querySelector('li[data-report-id]') && document.querySelector('[aria-label="Status filter"] [aria-pressed=true]').textContent === 'All' && !!${tourSel}`));

  // 翻页取全（B2）：mock 每页只给 3 条
  await ctl({ page: 3 });
  before = (await mockLog()).length;
  await evaluate(`${CNT(M, "no_show")}.click();`);
  check("翻页（B2）：每页 3 条也连着取完，8 单都在", await waitFor(`document.querySelectorAll('[data-summary-order]').length === 8`));
  const offs = sumGets((await mockLog()).slice(before)).filter((e) => e.query.includes("type=no_show")).map((e) => (e.query.match(/offset=(\d+)/) || [])[1]);
  check("翻页：offset 0、3、6 各请求一次", ["0", "3", "6"].every((o) => offs.includes(o)), JSON.stringify(offs));
  // b3 非阻断 ①：翻页期间进来新报告，后面的往下挤一格 ⇒ 第二页起重复上一页最后一条；按 id 去重
  await ctl({ page: 3, shift: true });
  await openReports();
  await evaluate(`${CNT(M, "no_show")}.click();`);
  await waitFor(`!!${SUMQ}`);
  await sleep(800);
  const dupIds = JSON.parse(await evaluate(`return JSON.stringify([...document.querySelectorAll('[data-summary-order]')].map(o => o.dataset.summaryOrder));`));
  check("翻页去重（b3 ①）：每页重叠一条也只出 8 单、没有重复的 id", dupIds.length === 8 && new Set(dupIds).size === 8, JSON.stringify(dupIds));
  await ctl({ page: 0, shift: false });

  // b3 BLOCKING-2：只看后端每条的 tour_note；有就加「*」，表下列原文（几条不同的都列、去重）
  await ctl({ notes: true });
  await openReports();
  await evaluate(`${CNT(M, "no_show")}.click();`);
  await waitFor(`!!${SUMQ}`);
  const starOf = (k) => `document.querySelector('[data-summary-row="${k}"] td:nth-child(2) b').textContent`;
  check("tour_note：带注释的行（CHD、12-13 West）团简写后加「*」，没注释的（12-15 Lower、12-14 West）不加", await evaluate(`return ${starOf("2026-12-13|CHD")} === 'CHD *' && ${starOf("2026-12-13|West")} === 'West *' && ${starOf("2026-12-15|Lower")} === 'Lower' && ${starOf("2026-12-14|West")} === 'West';`));
  check("tour_note：表下列出注释原文，两条不同的都列，同一条（West 两单）只列一次", await evaluate(`return JSON.stringify([...document.querySelectorAll('[data-summary-footnote] [data-summary-note]')].map(p => p.textContent));`) === JSON.stringify(["* The booking in Rezdy only had an Admin fee line on this date; the actual tour was on Nov 26, 2026.", "* The booking in Rezdy only had an Admin fee line on this date."]), await evaluate(`return document.querySelector('[data-summary-footnote]')?.textContent;`));
  const np = JSON.parse(await evaluate(`return ${NO_PILLS(M)};`));
  check("tour_note 的表：没有 999px 胶囊", np.bad.length === 0 && np.framed.length === 0, JSON.stringify(np));
  await ctl({ notes: false });

  // 后端没补（B6 / B7 / B8 之前）：团名用 product_name、不写代理商；计数多发一次不带 status 的请求
  await ctl({ b6: false, b7: false });
  await openReports();
  before = (await mockLog()).length;
  await evaluate(`${CNT(M, "no_show")}.click();`);
  await waitFor(`!!${SUMQ}`);
  check("没 B6：团名用 product_name，各产品分行；没 B8 第二行只写导游司机", await waitFor(`${rowKeys}.includes('2026-12-15|ZZ Lower Antelope Canyon Tour') && document.querySelector('[data-summary-row="2026-12-15|ZZ Lower Antelope Canyon Tour"] small').textContent === 'Guide: Scarlett G · Driver: Freddy L'`));
  check("没 B7：状态 All 时多取一次不带 status 的 counts（limit=1），计数仍是未处理 No show 3", (await waitFor(`${CNT(M, "no_show")}.textContent === 'No show 3'`)) && (await mockLog()).slice(before).some((e) => e.path === "/api/operation-reports" && /[?&]limit=1(&|$)/.test(e.query) && !e.query.includes("status=")));
  await ctl({ b6: true, b7: true });

  // Lunch：B4 之前照旧出列表；B4 之后出总表（车号、Differences 红、Matched 绿）
  await ctl({ lunch: true, lunchAll: true, b4: false });
  await openReports();
  await evaluate(`${CNT(M, "lunch")}.click();`);
  check("Lunch 没 B4（列表项没团期）：照旧出列表，不画总表", await waitFor(`$ids('main').length >= 3 && !${SUMQ}`));
  await ctl({ b4: true });
  await openReports();
  await evaluate(`${CNT(M, "lunch")}.click();`);
  await waitFor(`!!${SUMQ}`);
  check("Lunch 有 B4：一行 = 团期 × 团，South 两台车、Lower 一台；表头 Lunch check", (await evaluate(`return JSON.stringify(${rowKeys});`)) === JSON.stringify(["2026-12-16|Lower", "2026-12-16|South"]) && (await evaluate(`return [...${SUMQ}.querySelectorAll('th')].pop().textContent === 'Lunch check';`)));
  check("Lunch：Bus 12 红字 Differences、Bus 3 绿字 Matched、Bus 7 黄字 Guide did not confirm；未处理数 + 「1 with differences」", await evaluate(`const o = (id) => document.querySelector('[data-summary-order="' + id + '"]'); const red = [...o(9).querySelectorAll('span')].find(s => s.textContent === 'Differences'); return o(9).textContent.startsWith('Bus 12') && getComputedStyle(red).color === 'rgb(248, 113, 113)' && o(11).textContent.includes('Matched') && o(10).textContent.includes('Guide did not confirm') && document.querySelector('[data-summary-row="2026-12-16|South"]').textContent.includes('1 with differences') && document.querySelector('[data-summary-heading]').textContent.includes('Lunch by tour date · 3 unresolved · 1 with differences');`));
  // b3 非阻断 ⑤：tour_date 为 null 的 Lunch 不丢，归到表末尾「No date」
  await ctl({ lunchNoDate: true });
  await openReports();
  await evaluate(`${CNT(M, "lunch")}.click();`);
  await waitFor(`!!${SUMQ}`);
  check("Lunch tour_date 为 null：不丢，排在表末尾一行，第一列写 No date", (await waitFor(`JSON.stringify(${rowKeys}) === JSON.stringify(["2026-12-16|Lower", "2026-12-16|South", "|No tour"])`)) && (await evaluate(`return document.querySelector('[data-summary-row="|No tour"] td:first-child').textContent === 'No date' && document.querySelector('[data-summary-row="|No tour"]').textContent.includes('Bus 5');`)), await evaluate(`return JSON.stringify(${rowKeys});`));
  const ndp = JSON.parse(await evaluate(`return ${NO_PILLS(M)};`));
  check("No date 的表：没有 999px 胶囊", ndp.bad.length === 0 && ndp.framed.length === 0, JSON.stringify(ndp));
  await ctl({ lunch: false, lunchAll: false, b4: false, lunchNoDate: false });

  // 手机 390（v9 2b）
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  try {
    await openReports();
    await evaluate(`${CNT(M, "no_show")}.click();`);
    await waitFor(`${SUMQ}?.dataset.summaryTable === 'phone'`);
    check("手机：没有表头，日期小标题 + 每团一张卡（Tue, Dec 15）", await evaluate(`return !${SUMQ}.querySelector('th') && document.querySelector('[data-summary-day="2026-12-15"]').textContent === 'Tue, Dec 15' && document.querySelectorAll('[data-summary-row]').length === 6;`));
    check("手机：卡片右上角只写未处理数「1 unresolved」，没有的空着", await evaluate(`return document.querySelector('[data-summary-row="2026-12-15|Lower"] [data-summary-unresolved]').textContent === '1 unresolved' && !document.querySelector('[data-summary-row="2026-12-15|South"] [data-summary-unresolved]');`));
    check("手机：Tour 下拉留在外面，Type / Follow-up / 日期 / 搜索收进「⋯」", await evaluate(`const vis = (e) => !!e && e.getBoundingClientRect().width > 0; return vis(document.querySelector('[aria-label="Tour filter"]')) && !vis(document.querySelector('input[aria-label="Search reports"]')) && vis(document.querySelector('[data-phone-more]'));`));
    await evaluate(`[...document.querySelectorAll('[data-summary-order="101"] button')].find(b => b.textContent === 'Details').click();`);
    check("手机：点 Details 在卡片里展开报告卡；整页不左右晃", (await waitFor(`document.querySelector('[data-summary-row="2026-12-15|Lower"] li[data-report-id="101"]')`)) && (await evaluate(`return document.documentElement.scrollWidth <= window.innerWidth;`)));
    const ph = JSON.parse(await evaluate(`return ${NO_PILLS(M)};`));
    check("手机：没有胶囊", ph.bad.length === 0 && ph.framed.length === 0, JSON.stringify(ph));
    await sumShot("dor-summary-phone.png");
  } finally {
    await cdp("Emulation.clearDeviceMetricsOverride");
  }

  // ── Dashboard 块（v9 2g，D20–D26 + 停刷新）──
  const D = sel;
  await ctl({ reset: true, visible: true, supervisor: true, superadmin: false, lunch: false, summary: true, b7: true });
  await openDashboard({ expand: false });
  await waitFor(`${D}.querySelector('[data-type-counts]')`);
  check("Dashboard：今天没有 No show、没有今天登记的 ⇒ 默认收起，只留标题行（计数、Show、+ Log an incident）", await evaluate(`const t = ${D}.querySelector('[data-dor-toggle]'); return ${D}.hasAttribute('data-dor-collapsed') && t.textContent.includes('Show') && t.getAttribute('aria-expanded') === 'false' && !${D}.querySelector('li[data-report-id]') && !!$btnIn(${D}, '+ Log an incident') && ${CNT(D, "no_show")}.textContent === 'No show 3' && ![...${D}.querySelectorAll('a')].some(a => a.textContent.includes('View reports') && a.getBoundingClientRect().width > 0);`));
  check("Dashboard：Collapse / Show 是 Messages 那种字键，不是蓝色实心", await evaluate(`const s = getComputedStyle(${D}.querySelector('[data-dor-toggle]')); return s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.color === 'rgb(56, 189, 248)';`));
  await sumShot("dor-dash-collapsed.png");
  await evaluate(`${D}.querySelector('[data-dor-toggle]').click();`);
  check("点 Show：展开，最新在上（按登记时间），露两张、其余在块里滚", (await waitFor(`$ids('${BLOCK}').length === 6`)) && (await waitFor(`(() => { const ul = ${D}.querySelector('[data-dor-list]'); return ul.style.maxHeight && getComputedStyle(ul).overflowY === 'auto' && ul.scrollHeight > ul.clientHeight + 10; })()`)));
  check("展开后的列表：最新登记的在最上面（101 是 12-15 登记的，最新）", await evaluate(`return $ids('${BLOCK}')[0] === '101';`), await evaluate(`return $ids('${BLOCK}').join(',');`));
  check("上面那行：Newest first · 6 unresolved · 2 shown, scroll for the rest", await evaluate(`return ${D}.querySelector('[data-dor-line]').textContent.replace(/\\s+/g, ' ').trim() === 'Newest first · 6 unresolved · 2 shown, scroll for the rest';`), await evaluate(`return ${D}.querySelector('[data-dor-line]').textContent;`));
  const dp = JSON.parse(await evaluate(`return ${NO_PILLS(D)};`));
  check("Dashboard 块：没有胶囊（类型 / 状态都是彩色字）", dp.bad.length === 0 && dp.framed.length === 0 && dp.tags >= 4, JSON.stringify(dp));
  check("Dashboard：没开 B9（today_departures 不在）时不显示停刷新那行", await evaluate(`return !${D}.querySelector('[data-dor-refresh-stopped]');`));
  // ── v9 2g 卡片（Annie 12-17「现在的no show根本跟你设计的是两回事」，线上：名字位置是订单号、订单号又一次、多一句 headline、Status 下拉）──
  // mock 照生产形状：存的 subject_name 空、headline = 订单号、what_happened 一句；后端 924b0e5e 起默认模式也补客人名。
  {
    const un = (await mockLog()).filter((e) => e.path === "/api/operation-reports" && e.method === "GET" && !isTodayReq(e));
    check("v9 卡片：未处理那次请求不带 date_by（后端默认模式也补客人名，按登记时间取），没带 from / to", un.length > 0 && un.every((e) => !e.query.includes("date_by") && !e.query.includes("from=")), JSON.stringify(un.map((e) => e.query)));
  }
  check("v9 + preview v2 A 卡片：没处理的三行——① 类型 · 客人名 · 订单号 · 时间 ② 发生了什么 ③ 状态 · Follow-up · Details", await evaluate(`const li = ${D}.querySelector('li[data-report-id="101"]'); const kids = [...li.children].filter(e => e.getBoundingClientRect().height > 0); const r1 = kids[0].textContent, r2 = kids[2].textContent; return kids.length === 3 && kids[1].matches('[data-report-what]') && kids[1].textContent === 'Driver Freddy L marked No show (Bus) at 4:57 AM. Added later (G452).' && r1.startsWith('No show') && r1.includes('ZZ Test Gil') && r1.includes('CHDSUM101') && r1.includes('Dec 15, 4:57 AM') && !r1.includes(' by ') && r2.startsWith('Open') && r2.includes('Follow-up: not assigned yet') && r2.endsWith('Details');`), await evaluate(`return [...${D}.querySelector('li[data-report-id="101"]').children].map(e => e.textContent).join(' ‖ ');`));
  check("v9 卡片：客人名粗体在前，订单号只出现一次（不是「CHDSUM101 CHDSUM101」）", await evaluate(`const li = ${D}.querySelector('li[data-report-id="101"]'); return li.querySelector('[data-report-subject]').textContent === 'ZZ Test Gil' && li.textContent.split('CHDSUM101').length === 2;`));
  check("v9 卡片：收起时那一句只在第二行出现一次（preview v2 A），没有 Status / Follow-up 下拉", await evaluate(`const li = ${D}.querySelector('li[data-report-id="101"]'); return li.textContent.split('marked No show').length === 2 && !!li.querySelector('[data-report-what]')?.textContent.includes('marked No show') && !li.querySelector('select, [data-select-menu]');`));
  await evaluate(`const li = ${D}.querySelector('li[data-report-id="101"]'); [...li.querySelectorAll('button')].find(b => b.textContent === 'Details').click();`);
  check("v9 卡片：点 Details 后那一句、Logged by、Status 下拉都在（旧功能没删）", await waitFor(`(() => { const li = ${D}.querySelector('li[data-report-id="101"]'); const x = li.querySelector('[data-report-compact-extra]'); return x && x.textContent.includes('marked No show (Bus)') && x.textContent.includes('Logged by Lizzie') && !!x.querySelector(':is(select,[data-select-menu])[aria-label^="Status"]'); })()`), await evaluate(`return ${D}.querySelector('li[data-report-id="101"]').textContent;`));
  await evaluate(`const li = ${D}.querySelector('li[data-report-id="101"]'); [...li.querySelectorAll('button')].find(b => b.textContent === 'Hide details').click();`);

  // 今天团期有 No show（已解决也算）⇒ 进页面就展开
  await ctl({ todayNs: true });
  await openDashboard({ expand: false });
  check("今天团期有 No show（Resolved 的 Tom）⇒ 进页面自动展开，Tom 在最上面", await waitFor(`!${D}.hasAttribute('data-dor-collapsed') && $ids('${BLOCK}')[0] === '110'`));
  check("上面那行写 today’s No shows (any status) and all unresolved reports", await evaluate(`return ${D}.querySelector('[data-dor-line]').textContent.includes('Newest first · today’s No shows (any status) and all unresolved reports · 6 unresolved');`));
  check("今天的 No show 用 type=no_show&status=all&date_by=event&from=今天&to=今天 取（B1 已上，开关开）", (await mockLog()).some((e) => isTodayReq(e) && e.query.includes("date_by=event") && e.query.includes(`from=${laYmd(new Date())}`) && e.query.includes(`to=${laYmd(new Date())}`)));
  await sumShot("dor-dash-today.png");

  // 刷新：60 秒（检查里 1.5 秒）；新进来的自动展开（就算点了 Collapse）
  const fast = await cdp("Page.addScriptToEvaluateOnNewDocument", { source: FAST_POLL + DATE_SHIFT });
  try {
    await ctl({ todayNs: false });
    await openDashboard({ expand: false });
    await waitFor(`${D}.hasAttribute('data-dor-collapsed')`);
    before = (await mockLog()).length;
    await sleep(4000);
    const polls = sumGets((await mockLog()).slice(before)).length;
    check("每 60 秒刷新一次（检查里压成 1.5 秒：4 秒里 ≥ 2 次）", polls >= 2, String(polls));
    await ctl({ todayNs: true });
    check("刷新拿到新的（Tom）⇒ 收着的块自动展开，新的在最上面", await waitFor(`!${D}.hasAttribute('data-dor-collapsed') && $ids('${BLOCK}')[0] === '110'`, 8000));
    await evaluate(`${D}.querySelector('[data-dor-toggle]').click();`);
    await sleep(3500);
    check("没有新的：点 Collapse 后保持收起（刷新不会再打开）", await evaluate(`return ${D}.hasAttribute('data-dor-collapsed');`));

    // B9：还有团没过「出发 + 30 分钟」⇒ 继续刷；拿不到出发时间的团算没出发
    await ctl({ todayNs: false, departures: [-40, 5] });
    await openDashboard({ expand: false });
    await sleep(3500);
    check("B9：一个团 40 分钟前出发、一个 5 分钟后出发 ⇒ 继续刷新，不显示停刷新那行", !(await evaluate(`return !!${D}.querySelector('[data-dor-refresh-stopped]');`)) && sumGets((await mockLog()).slice(-20)).length >= 1);
    await ctl({ departures: [-40, null] });
    await openDashboard({ expand: false });
    await sleep(3500);
    check("B9：一个团拿不到出发时间（null）⇒ 算没出发，继续刷新", !(await evaluate(`return !!${D}.querySelector('[data-dor-refresh-stopped]');`)));
    // 页面开着时最后一个团也过点了 ⇒ 下一次刷新后停
    await ctl({ departures: [-40, -35] });
    check("B9：全部团都过了出发 + 30 分钟 ⇒ 停刷新，块里一行普通小字", await waitFor(`${D}.querySelector('[data-dor-refresh-stopped]')?.textContent === 'Auto-refresh stopped · all buses departed over 30 min ago'`, 8000));
    check("停刷新那行：普通灰色小字，不是胶囊、不是蓝色", await evaluate(`const s = getComputedStyle(${D}.querySelector('[data-dor-refresh-stopped]')); return s.borderTopWidth === '0px' && s.backgroundColor === 'rgba(0, 0, 0, 0)' && !s.color.includes('59, 130, 246') && s.fontSize === '12px';`));
    await sleep(500);
    before = (await mockLog()).length;
    await sleep(4000);
    check("停了以后不再请求（4 秒里 0 次）", sumGets((await mockLog()).slice(before)).length === 0, String(sumGets((await mockLog()).slice(before)).length));
    // today_departures 整个 key 为 null（后端读不到）⇒ 照刷，不显示那行字
    await ctl({ departures: null });
    await openDashboard({ expand: false });
    await sleep(800);
    check("today_departures 为 null（后端读不到）⇒ 继续刷新（4 秒里 ≥ 2 次），不显示停刷新那行", await (async () => { const b = (await mockLog()).length; await sleep(4000); return sumGets((await mockLog()).slice(b)).length >= 2; })() && !(await evaluate(`return !!${D}.querySelector('[data-dor-refresh-stopped]');`)));
    await ctl({ departures: [-40, -35] });
    await openDashboard({ expand: false });
    await waitFor(`!!${D}.querySelector('[data-dor-refresh-stopped]')`, 8000);
    await sleep(300);
    // b3 BLOCKING-1：停着过了 LA 午夜 ⇒ 恢复 60 秒刷新。页面里把 Date 往后拨一天；新一天的团 30 分钟后才出发。
    await ctl({ departures: [24 * 60 + 30] });
    check("跨午夜前：同一天停着时只看日期、不发请求（再 3 秒 0 次）", await (async () => { const b = (await mockLog()).length; await sleep(3000); return sumGets((await mockLog()).slice(b)).length === 0; })());
    before = (await mockLog()).length;
    await evaluate(`window.__dayShift = 86400000;`);
    check("跨午夜（b3 BLOCKING-1）：Date 往后拨一天 ⇒ 停刷新那行字消失、马上又拉一次", (await waitFor(`!${D}.querySelector('[data-dor-refresh-stopped]')`, 8000)) && sumGets((await mockLog()).slice(before)).length >= 1);
    await sleep(500);
    before = (await mockLog()).length;
    await sleep(4000);
    check("跨午夜后：回到 60 秒（检查里 1.5 秒）刷新，4 秒里 ≥ 2 次；今天的请求带新一天的日期", sumGets((await mockLog()).slice(before)).length >= 2 && (await mockLog()).slice(before).some((e) => isTodayReq(e) && e.query.includes(`from=${laYmd(new Date(Date.now() + 86400000))}`)), String(sumGets((await mockLog()).slice(before)).length));
    // 新的一天也都过点了 ⇒ 照样再停
    await ctl({ departures: [24 * 60 - 40] });
    check("跨午夜后新一天的团也过了出发 + 30 分钟 ⇒ 再停", await waitFor(`${D}.querySelector('[data-dor-refresh-stopped]')?.textContent === 'Auto-refresh stopped · all buses departed over 30 min ago'`, 8000));
    await ctl({ departures: [] });
    before = (await mockLog()).length;
    await openDashboard({ expand: false });
    check("B9：今天没有团（空对象）⇒ 进页面拉一次就停，写「Auto-refresh stopped · no tours today」（b3 ④）", await waitFor(`${D}.querySelector('[data-dor-refresh-stopped]')?.textContent === 'Auto-refresh stopped · no tours today'`));
    await sleep(500);
    before = (await mockLog()).length;
    await sleep(4000);
    check("今天没有团：进页面拉过之后不再刷新（4 秒里 0 次）", sumGets((await mockLog()).slice(before)).length === 0, String(sumGets((await mockLog()).slice(before)).length));
    await ctl({ departures: [-40, -35], todayNs: true });
    await openDashboard({ expand: false });
    check("停刷新时 Collapse / Show 照样能用、块照样展开（今天有 No show）", await waitFor(`!${D}.hasAttribute('data-dor-collapsed') && !!${D}.querySelector('[data-dor-refresh-stopped]')`));
    await sumShot("dor-dash-stopped.png");
  } finally {
    await cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier: fast.identifier });
  }

  // 手机 390：块不左右晃
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  try {
    await openDashboard({ expand: false });
    await waitFor(`$ids('${BLOCK}').length >= 1`);
    check("手机 Dashboard：展开的块不左右晃，没有胶囊", (await evaluate(`return document.documentElement.scrollWidth <= window.innerWidth;`)) && JSON.parse(await evaluate(`return ${NO_PILLS(D)};`)).bad.length === 0);
    await evaluate(`${D}.scrollIntoView();`);
    await sleep(300);
    await sumShot("dor-dash-phone.png");
  } finally {
    await cdp("Emulation.clearDeviceMetricsOverride");
  }
  await ctl({ reset: true, summary: false, todayNs: false, departures: undefined, b7: false });
}

// ── Resolved 卡片 / 总表行的结果字（dor-resolved-result，preview Cv9AAc5kjDyVEynaUBSUoC，Annie 2026-12-19「全部同意推荐，总表的日期换成橙色动手」）──
const LONG_SHEET = "ZZ Guest texted us last night and said they will not join the tour today, told them non-refundable, and asked us to email the receipt to the travel agent as well because the agent needs it for the insurance claim";
const RES = (id) => `document.querySelector('li[data-report-id="${id}"] [data-report-result]')`;
const resText = (id) => `(${RES(id)}?.textContent ?? null)`;
const SR = (id) => `document.querySelector('[data-summary-order="${id}"] [data-summary-result]')`;
const M_ = "document.querySelector('main')";
// 收起卡片（compact）只在 Dashboard 块、总表里点 Details 展开的那张；/daily-report 列表模式的卡片不是 compact（不改）。
async function summaryCards(type, ids) {
  await openReports();
  await evaluate(`${CNT(M_, type)}.click();`);
  await waitFor(`!!${SUMQ} && ${ids.map((id) => `!!document.querySelector('[data-summary-order="${id}"]')`).join(" && ")}`);
  await evaluate(`${JSON.stringify(ids)}.forEach(id => [...document.querySelectorAll('[data-summary-order="' + id + '"] button')].find(b => b.textContent === 'Details')?.click()); return 1;`);
  const ok = await waitFor(ids.map((id) => `!!document.querySelector('li[data-report-id="${id}"]')`).join(" && "));
  if (!ok) console.log("summaryCards: cards not open →", type, await evaluate(`return [...document.querySelectorAll('li[data-report-id]')].map(l => l.dataset.reportId).join(',');`));
  return JSON.parse(await evaluate(`return JSON.stringify(Object.fromEntries(${JSON.stringify(ids)}.map(id => [id, document.querySelector('li[data-report-id="' + id + '"] [data-report-result]')?.textContent ?? null])));`));
}
async function resultChecks() {
  await ctl({ reset: true, visible: true, supervisor: true, superadmin: false, partner: false, tick: null, results: true, resultsToday: true, b7: true, lunch: true, b4: true });

  // Dashboard 块（今天团期的 No show 不管状态都列）：收起的卡
  await openDashboard();
  await waitFor(`!!$item(121) && !!$item(126)`);
  check("Dashboard 收起卡片：Resolved 的多第四行「Result: Accepted reschedule → CHDZZNEW22 · ZZ Test Staff, Dec 12, 9:12 AM」", await evaluate(`const li = $item(121); const r = li.querySelector('[data-report-result]'); return li.children.length === 4 && li.children[3] === r && r.textContent === 'Result: Accepted reschedule → CHDZZNEW22 · ZZ Test Staff, Dec 12, 9:12 AM';`), await evaluate(`return $item(121)?.textContent;`));
  check("Dashboard 收起卡片：没处理的（Waiting、Open）三行（多了发生了什么），没有结果行", await evaluate(`return [126, 2].every(id => { const li = $item(id); return li && li.children.length === 3 && li.children[1].matches('[data-report-what]') && !li.querySelector('[data-report-result]'); });`));
  check("Dashboard：Result 行绿字 + 「Result:」粗体；谁、时间灰字", await evaluate(`const r = $item(121).querySelector('[data-report-result]'); const b = r.querySelector('b'); const by = r.querySelector('span'); return getComputedStyle(r).color === 'rgb(74, 222, 128)' && b.textContent === 'Result:' && Number(getComputedStyle(b).fontWeight) >= 700 && by.textContent === ' · ZZ Test Staff, Dec 12, 9:12 AM' && /[ ,]0\\.5\\)$/.test(getComputedStyle(by).color);`), await evaluate(`const r = $item(121).querySelector('[data-report-result]'); const b = r.querySelector('b'); const by = r.querySelector('span'); return JSON.stringify([getComputedStyle(r).color, b?.textContent, getComputedStyle(b).fontWeight, by?.textContent, getComputedStyle(by).color]);`));
  check("Dashboard：长结果（Sheet 那份）一行截断，卡片不变宽；全文在 title", await evaluate(`const r = $item(120)?.querySelector('[data-report-result]'); if (!r) return false; const s = getComputedStyle(r); const li = r.closest('li'); return s.whiteSpace === 'nowrap' && s.textOverflow === 'ellipsis' && s.overflowX === 'hidden' && r.scrollWidth > r.clientWidth && r.getBoundingClientRect().height < 24 && li.scrollWidth <= li.clientWidth + 1 && r.title === r.textContent;`), await evaluate(`const r = $item(120)?.querySelector('[data-report-result]'); return r && JSON.stringify({ sw: r.scrollWidth, cw: r.clientWidth, h: r.getBoundingClientRect().height });`));
  check("收起卡片「发生了什么」：第二行、13px 白字、一行截断不撑宽，全文在 title（电脑版）", await evaluate(`const w = $item(120)?.querySelector('[data-report-what]'); if (!w) return false; const s = getComputedStyle(w); const li = w.closest('li'); return li.children[1] === w && s.fontSize === '13px' && s.color === 'rgb(248, 250, 252)' && s.whiteSpace === 'nowrap' && s.textOverflow === 'ellipsis' && w.scrollWidth > w.clientWidth && w.getBoundingClientRect().height < 24 && li.scrollWidth <= li.clientWidth + 1 && w.title.includes('Added from the No show sheet (row 3).') && w.textContent.startsWith(${JSON.stringify(LONG_SHEET)} + ' Sheet:');`), await evaluate(`const w = $item(120)?.querySelector('[data-report-what]'); return w && JSON.stringify({ t: w.textContent.slice(0, 80), sw: w.scrollWidth, cw: w.clientWidth });`));
  await evaluate(`$btnIn($item(120), 'Details').click();`);
  check("Dashboard：Details 里全文照旧（what_happened 三行都在）", await waitFor(`$item(120).querySelector('[data-report-compact-extra]')?.textContent.includes('Added from the No show sheet (row 3).')`));
  await shot("dor-result-dashboard.png");

  // 总表里展开的卡：每种结果
  const ns = await summaryCards("no_show", [119, 120, 121, 122, 123, 124, 125, 126]);
  const what = (id) => `document.querySelector('li[data-report-id="${id}"] [data-report-what]')`;
  check("「发生了什么」：没有 mark_note ⇒ 用 what_happened", await evaluate(`return ${what(124)}?.textContent === 'Marked No show in Morning Tracking (Bus column).';`), await evaluate(`return ${what(124)}?.textContent;`));
  check("「发生了什么」：what_happened 空、也没有 mark_note ⇒ 不出这一行（状态行紧跟第一行）", await evaluate(`const li = document.querySelector('li[data-report-id="125"]'); return !${what(125)} && li.children[1].querySelector('[data-status-tag]') !== null;`));
  check("mark_note 没有（旧后端）：Details 第一块不变，第一行就是 what_happened、再 Logged by", await evaluate(`const x = document.querySelector('li[data-report-id="124"] [data-report-compact-extra]'); return !!x && !x.querySelector('[data-report-mark-note]') && x.children[0].tagName === 'P' && x.children[0].textContent === 'Marked No show in Morning Tracking (Bus column).' && x.children[1].textContent.startsWith('Logged by ');`), await evaluate(`return document.querySelector('li[data-report-id="124"] [data-report-compact-extra]')?.innerHTML.slice(0, 300);`));
  const co = await summaryCards("complaint", [127, 2]);
  const em = await summaryCards("emergency", [4]);
  const lu = await summaryCards("lunch", [128, 129]);
  const texts = { ...ns, ...co, ...em, ...lu };
  const T = (id, want) => check(`Result 行 #${id}：${want === null ? "不出" : want}`, texts[id] === want, JSON.stringify(texts[id]));
  T(120, `Result: ${LONG_SHEET} · No show sheet, Dec 12, 4:40 AM`);
  T(121, "Result: Accepted reschedule → CHDZZNEW22 · ZZ Test Staff, Dec 12, 9:12 AM");
  T(122, "Result: Declined · ZZ Test Staff, Dec 12, 9:12 AM");
  T(123, "Result: No reply · ZZ Test Staff, Dec 12, 9:12 AM");
  T(124, "Result: No show cleared in Morning Tracking · ZZ Test Staff, Dec 12, 9:12 AM");
  T(125, "Resolved by ZZ Test Staff, Dec 12, 9:12 AM");
  T(119, "Resolved by ZZ Driver Freddy L, Dec 12, 9:12 AM");
  T(127, "Resolved by ZZ Test Staff, Dec 13, 2:40 PM");
  T(128, "Result: ZZ Restaurant charged 2 extra turkey, refund asked · ZZ Test Staff, Dec 17, 11:02 AM");
  T(129, "Result: No differences · ZZ Test Staff, Dec 17, 11:02 AM");
  T(4, "Resolved by jing, Oct 22, 11:00 AM");
  T(126, null);
  T(2, null);
  check("Sheet 来的那份：只取 what_happened 第一行（不带 Sheet: / Added from 那两行）", !!texts[120] && !texts[120].includes("Sheet:") && !texts[120].includes("Added from"));
  await openList();
  check("/daily-report 列表模式的卡片（不是 compact）不变：没有结果行", await evaluate(`$btnIn(document.querySelector('[aria-label="Status filter"]'), 'All').click(); return 1;`) && (await waitFor(`!!$item(121)`)) && (await evaluate(`return !document.querySelector('[data-report-result]');`)));

  // 后端以后带的可选键：last_contact / closed_by_field（No show）、last_update（Complaint / Accident / Emergency）
  await ctl({ resultFields: true });
  const ns2 = await summaryCards("no_show", [119, 121, 122, 123, 124, 125]);
  check("mark_note 有：备注在 Details 第一块的第一行（what_happened、Logged by 之上），下面灰字 Note by 谁 · 时间", await evaluate(`const x = document.querySelector('li[data-report-id="124"] [data-report-compact-extra]'); const n = x?.children[0]; if (!n || !n.matches('[data-report-mark-note]')) return false; const p = n.querySelector('p'); const by = n.children[1]; return p.textContent === 'ZZ Guest called at 5:10, overslept.\\nWill call back about a new date.' && getComputedStyle(p).whiteSpace === 'pre-wrap' && getComputedStyle(p).fontSize === '13px' && getComputedStyle(p).color === 'rgb(248, 250, 252)' && by.textContent === 'Note by ZZ Test Anita · Dec 12, 5:12 AM' && /[ ,]0\\.5\\)$/.test(getComputedStyle(by).color) && x.children[1].textContent === 'Marked No show in Morning Tracking (Bus column).' && x.children[2].textContent.startsWith('Logged by ');`), await evaluate(`return document.querySelector('li[data-report-id="124"] [data-report-compact-extra]')?.innerHTML.slice(0, 500);`));
  check("「发生了什么」：有 mark_note ⇒ 用备注（不用 what_happened），换行并成一行，title 是原文", await evaluate(`const w = document.querySelector('li[data-report-id="124"] [data-report-what]'); return w?.textContent === 'ZZ Guest called at 5:10, overslept. Will call back about a new date.' && w.title === 'ZZ Guest called at 5:10, overslept.\\nWill call back about a new date.';`), await evaluate(`return document.querySelector('li[data-report-id="124"] [data-report-what]')?.textContent;`));
  check("「发生了什么」：mark_note: null ⇒ 退回 what_happened", await evaluate(`return document.querySelector('li[data-report-id="123"] [data-report-what]')?.textContent === 'Driver Freddy L marked No show (Bus) at 4:57 AM. Added later (G452).';`));
  check("mark_note: null：Details 第一块不变（第一行是 what_happened）", await evaluate(`const x = document.querySelector('li[data-report-id="123"] [data-report-compact-extra]'); return !!x && !x.querySelector('[data-report-mark-note]') && x.children[0].tagName === 'P' && x.children[1].textContent.startsWith('Logged by ');`));
  check("mark_note：收起卡片不多行（结果行照旧，备注只在 Details 里）", await evaluate(`const li = document.querySelector('li[data-report-id="124"]'); return li.children[3].matches('[data-report-result]') && !li.children[3].textContent.includes('overslept') && li.querySelectorAll('[data-report-mark-note]').length === 1 && !!li.querySelector('[data-report-compact-extra] [data-report-mark-note]');`));
  check("可选键 last_contact.guest_said：Declined 写「Declined: 原话」", ns2[122] === "Result: Declined: told them non-refundable · ZZ Test Staff, Dec 12, 9:12 AM", ns2[122]);
  check("可选键 closed_by_field：写「No show cleared by the driver / guide」", ns2[119] === "Result: No show cleared by the driver / guide · ZZ Driver Freddy L, Dec 12, 9:12 AM", ns2[119]);
  check("可选键 last_contact 没原话（guest_said null）：不是 Declined 的照旧兜底「Resolved by …」", ns2[125] === "Resolved by ZZ Test Staff, Dec 12, 9:12 AM", ns2[125]);
  check("可选键：Accepted / No reply 不受影响", ns2[121] === "Result: Accepted reschedule → CHDZZNEW22 · ZZ Test Staff, Dec 12, 9:12 AM" && ns2[123] === "Result: No reply · ZZ Test Staff, Dec 12, 9:12 AM");
  const pills = JSON.parse(await evaluate(`return ${NO_PILLS(M_)};`));
  check("Result 行 / 总表结果字不画胶囊", pills.bad.length === 0 && pills.framed.length === 0, JSON.stringify(pills));
  const co2 = await summaryCards("complaint", [127]);
  check("可选键 last_update：Complaint 用最后一条 Update 当结果（换行并成一行），谁 / 时间用那条的 by / at", co2[127] === "Result: ZZ Called guest, apologised, 20% refund approved · Jing, Dec 13, 2:30 PM", co2[127]);
  check("总表行：Complaint 的结果字 = 最后一条 Update", await evaluate(`return ${SR(127)}?.textContent === 'ZZ Called guest, apologised, 20% refund approved';`));
  await openList();
  await evaluate(`$btnIn(document.querySelector('[aria-label="Status filter"]'), 'All').click(); return 1;`);
  await waitFor(`!!$item(124)`);
  check("mark_note：/daily-report 列表模式收起的卡不多行（备注不出）", await evaluate(`return !$item(124).querySelector('[data-report-mark-note]');`));
  await goto(`${APP}/daily-report?id=124`);
  await waitFor(`document.querySelector('main li[data-report-id]')?.dataset.reportId === '124'`);
  check("mark_note：?id=124 打开（数据来自单条 GET 的 report）：备注在那一句上面", await waitFor(`(() => { const li = document.querySelector('main li[data-report-id="124"]'); const n = li?.querySelector('[data-report-mark-note]'); const p = n && n.parentElement.nextElementSibling; return !!n && n.textContent.includes('overslept') && n.textContent.includes('Note by ZZ Test Anita · Dec 12, 5:12 AM') && p?.textContent === 'Marked No show in Morning Tracking (Bus column).'; })()`), await evaluate(`return document.querySelector('main li[data-report-id="124"]')?.innerHTML.slice(0, 400);`));

  // 总表行（Q4 A）+ 日期橙色
  await openReports();
  await evaluate(`${CNT(M_, "no_show")}.click();`);
  await waitFor(`!!document.querySelector('[data-summary-order="121"]')`);
  check("总表行：Resolved 后面跟结果字（Accepted reschedule → CHDZZNEW22），绿字", await evaluate(`const r = ${SR(121)}; return r?.textContent === 'Accepted reschedule → CHDZZNEW22' && r.previousElementSibling.matches('[data-status-tag]') && getComputedStyle(r).color === 'rgb(74, 222, 128)';`));
  check("总表行：Declined 带原话、Sheet 那份写 End Result、Tracking 那份写 cleared", await evaluate(`return ${SR(122)}?.textContent === 'Declined: told them non-refundable' && ${SR(120)}?.textContent === ${JSON.stringify(LONG_SHEET)} && ${SR(124)}?.textContent === 'No show cleared in Morning Tracking';`));
  check("总表行：没有结果字的（只知道谁关的）和没处理的不加字", await evaluate(`return !!document.querySelector('[data-summary-order="125"]') && !${SR(125)} && !${SR(126)};`));
  check("总表行：长结果一行截断，表格不被撑宽（不横向滚动）", await evaluate(`const r = ${SR(120)}; const s = getComputedStyle(r); const wrap = ${SUMQ}.parentElement; return s.whiteSpace === 'nowrap' && s.textOverflow === 'ellipsis' && r.scrollWidth > r.clientWidth && wrap.scrollWidth <= wrap.clientWidth + 1 && r.getBoundingClientRect().height < 22;`), await evaluate(`const r = ${SR(120)}; const w = ${SUMQ}.parentElement; return JSON.stringify({ sw: r.scrollWidth, cw: r.clientWidth, h: r.getBoundingClientRect().height, tw: w.scrollWidth, tcw: w.clientWidth });`));
  check("总表日期橙色 #fb923c（电脑版日期格）", await evaluate(`const c = document.querySelector('td[data-summary-date="2026-12-12"]'); return !!c && c.textContent.startsWith('Dec 12') && getComputedStyle(c).color === 'rgb(251, 146, 60)';`), await evaluate(`const c = document.querySelector('td[data-summary-date="2026-12-12"]'); return c && getComputedStyle(c).color;`));
  check("总表其他颜色不变：未处理数黄字、团名白字、星期灰字", await evaluate(`const u = document.querySelector('[data-summary-unresolved]'); const wk = document.querySelector('td[data-summary-date="2026-12-12"] small'); return (!u || getComputedStyle(u).color === 'rgb(251, 191, 36)') && getComputedStyle(document.querySelector('[data-summary-row] td:nth-child(2) b')).color === 'rgb(248, 250, 252)' && /[ ,]0\\.4\\)$/.test(getComputedStyle(wk).color);`), await evaluate(`const u = document.querySelector('[data-summary-unresolved]'); const wk = document.querySelector('td[data-summary-date="2026-12-12"] small'); return JSON.stringify([u && getComputedStyle(u).color, getComputedStyle(document.querySelector('[data-summary-row] td:nth-child(2) b')).color, wk && getComputedStyle(wk).color]);`));
  await sumShot("dor-result-summary-desktop.png");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  try {
    await openReports();
    await evaluate(`${CNT(M_, "no_show")}.click();`);
    await waitFor(`${SUMQ}?.dataset.summaryTable === 'phone' && !!document.querySelector('[data-summary-order="120"]')`);
    check("手机总表：日期小标题橙色 #fb923c", await evaluate(`const d = document.querySelector('[data-summary-day="2026-12-12"]'); return !!d && getComputedStyle(d).color === 'rgb(251, 146, 60)';`));
    check("手机总表：结果字一行截断，整页不左右晃", await evaluate(`const r = ${SR(120)}; return !!r && r.scrollWidth > r.clientWidth && document.documentElement.scrollWidth <= window.innerWidth;`), await evaluate(`return JSON.stringify({ dw: document.documentElement.scrollWidth, iw: window.innerWidth });`));
    await evaluate(`[...document.querySelectorAll('[data-summary-order="120"] button')].find(b => b.textContent === 'Details').click();`);
    await waitFor(`!!${RES(120)}`);
    check("手机卡片（390）：「发生了什么」一行截断，不撑宽", await evaluate(`const w = ${RES(120)}?.closest('li')?.querySelector('[data-report-what]'); return !!w && w.scrollWidth > w.clientWidth && w.getBoundingClientRect().height < 24 && document.documentElement.scrollWidth <= window.innerWidth;`));
    check("手机卡片：Result 行一行截断，整页不左右晃", await evaluate(`const r = ${RES(120)}; return !!r && r.scrollWidth > r.clientWidth && r.getBoundingClientRect().height < 24 && document.documentElement.scrollWidth <= window.innerWidth;`));
    await sumShot("dor-result-summary-phone.png");
  } finally {
    await cdp("Emulation.clearDeviceMetricsOverride");
  }
  // 离开页面再收尾：展开卡片的详情请求 / 轮询不要落到下一组检查的日志里。
  await goto("about:blank");
  await sleep(300);
  await ctl({ reset: true, lunch: false, b4: false, b7: false });
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
