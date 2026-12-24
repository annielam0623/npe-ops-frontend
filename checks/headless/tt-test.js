// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /tickets-reminder/tracking。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const path = require("path");
const { SELECT_HELPERS } = require("./select-menu-helper");
const { resizeChecks } = require("./resize-checks");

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
async function goto(url) {
  // 旧页面上做个记号，等新页面换上来（记号没了）再往下走：dev 刚编译完页面慢时，
  // 只睡 300ms 会读到上一页的地址和内容（偶发「默认洛杉矶今天」「按 ?date= 查」失败）。
  try { await evaluate("window.__oldPage = true;"); } catch {}
  await cdp("Page.navigate", { url });
  await waitFor("!window.__oldPage && document.readyState !== 'loading'");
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
    `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, "chrome-profile")}`,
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
    await staffNoteDialogChecks();
    await g444DrawerChecks();
    await pickupChoiceChecks();
  } finally {
    ws.close();
    chrome.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}



// ── Tour Confirmation Tracking ──
const DIR = __dirname.replace(/\\/g, "/");
const D = "2026-10-10";
const dialog = "document.querySelector('[role=dialog]')";
async function since(before, filter) { return (await mockLog()).slice(before).filter(filter); }
async function waitReq(before, filter) { for (let i = 0; i < 40; i++) { const s = await since(before, filter); if (s.length) return s; await sleep(150); } return since(before, filter); }
const tr = (id) => `document.querySelector('tr[data-id="${id}"]')`;
const cell = (id, c) => `${tr(id)}.querySelector('td[data-c="${c}"]')`;
// 记录页面里已完成的请求（PerformanceObserver 不受资源缓冲上限影响）；每次导航后要重新装。
const watchFetches = () => evaluate("window.__done = []; new PerformanceObserver((l) => window.__done.push(...l.getEntries().map((e) => e.name))).observe({ type: 'resource' });");
const doneCount = (sub) => `window.__done.filter((n) => n.includes(${JSON.stringify(sub)})).length`;
// mock 里 take-action 写完后的第一次 tracking 请求（写完后的重拉）。
async function reloadAfterTake(before) {
  const log = (await mockLog()).slice(before);
  const mark = log.findIndex((e) => e.path === "take-action-done");
  return mark < 0 ? undefined : log.slice(mark + 1).find((e) => e.path === "/api/notifications/tour-confirmation/tracking");
}
const heads = () => evaluate("return [...document.querySelectorAll('thead th')].map(th => th.textContent.replace('⠿','').trim());");
async function pick(selExpr, value) {
  await evaluate(`return $sel(${selExpr}, ${JSON.stringify(value)});`);
  await sleep(200);
}
async function setFile(selector, file) {
  const { root } = await cdp("DOM.getDocument", { depth: -1, pierce: true });
  const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector });
  await cdp("DOM.setFileInputFiles", { nodeId, files: [`${DIR}/${file}`] });
}
async function open(qs = `?date=${D}`) {
  await goto(`${APP}/tour-confirmation/tracking${qs}`);
  // 先等地址栏换成新的，不然可能读到上一页的 No records found（偶发「按 ?date= 查」失败）。
  if (qs) await waitFor(`location.search === ${JSON.stringify(qs)}`);
  await waitFor("document.querySelector('tr[data-id]') || document.body.textContent.includes('No records found')");
  await helpers();
}

// ── G444 旅行社邮件：抽屉里对话上面一块（preview TKhg7Amn5su1Df6HuugVYc 第 2 节；agency-mock.js）──
async function g444DrawerChecks() {
  const ag = `${dialog}.querySelector('[data-agency-emails=drawer]')`;
  const openT = async (id) => {
    await evaluate(`${cell(id, "notes")}.querySelector('[role=button]').click();`);
    await waitFor(`${dialog} && !${dialog}.textContent.includes('Loading…')`);
    await sleep(700);
  };
  const close = async () => {
    await evaluate(`${dialog}?.querySelector('[aria-label=Close]')?.click();`);
    await waitFor(`!${dialog}`);
  };
  await ctl({ partner: false, partnerCodes: null, staffPerms: null, sn: false, agency: false, agencyFail: false, agencyReply: "sent", mlinks: null });
  await open();
  await openT(2);
  check("G444 抽屉：这单没有旅行社信 ⇒ 不出 Agency emails 块（抽屉跟以前一样）", !(await evaluate(`return !!${ag};`)));
  await close();
  await ctl({ agency: true });
  await openT(2);
  const b = await evaluate(`const a = ${ag}; if (!a) return null; const list = ${dialog}.querySelector('[data-agency-emails] + *') ; return { title: [...a.querySelector('h3').childNodes].map(n => n.textContent).join(' ').replace(/\\s+/g,' ').trim(), rows: [...a.querySelectorAll('[data-agency-row]')].map(r => r.textContent.replace(/\\s+/g,' ').trim()), beforeConv: !!(a.compareDocumentPosition(${dialog}.querySelector('textarea')) & Node.DOCUMENT_POSITION_FOLLOWING), maxH: getComputedStyle(a.querySelector('div')).maxHeight };`);
  check("G444 抽屉：有旅行社信 ⇒ 对话上面一块「Agency emails 1」，一行 12/12 09:14 · 主题 · 📎 1，块最高 230px 里滚动", !!b && b.title === "Agency emails 1" && b.rows.length === 1 && b.rows[0].startsWith("12/12 09:14") && b.rows[0].includes("12-12 SR list") && b.rows[0].includes("📎 1") && b.beforeConv && b.maxH === "230px", JSON.stringify(b));
  await evaluate(`${ag}.querySelector('[data-agency-row]').click();`);
  await waitFor(`${ag}.querySelector('[data-agency-open]')`);
  const o = await evaluate(`const a = ${ag}; return { from: a.textContent.includes('From info@zztest-agency.com'), body: a.querySelector('[data-agency-body]').textContent.includes('Please find attached the SR list'), att: a.querySelector('[data-agency-attachment]')?.getAttribute('href'), also: [...a.querySelectorAll('[data-agency-also] a')].map(x => x.textContent), send: a.querySelector('[data-agency-send]').disabled, sendBg: getComputedStyle(a.querySelector('[data-agency-send]')).backgroundColor };`);
  check("G444 抽屉展开：From 地址、全文、附件链接 /booking-notes/agency/attachments/12、Also on CHDTESTORDER1 / CHDZZ3；没写字 Send 灰；Send 蓝 #3b82f6", o.from && o.body && o.att === "/booking-notes/agency/attachments/12" && o.also.join() === "CHDTESTORDER1,CHDZZ3" && o.send === true && o.sendBg === "rgb(59, 130, 246)", JSON.stringify(o));
  const b0 = (await mockLog()).length;
  await evaluate(`$setValue(${ag}.querySelector('[data-agency-reply-text]'), 'ZZ Test thanks from tracking');`);
  await evaluate(`${ag}.querySelector('[data-agency-send]').click();`);
  await waitFor(`${ag}.querySelector('[data-agency-result]')`, 8000);
  const post = (await since(b0, (e) => e.path === "/booking-notes/agency/reply" && e.method === "POST")).pop();
  const r = await evaluate(`const a = ${ag}; const p = a.querySelector('[data-agency-result]'); return { tone: p.dataset.agencyResult, text: p.textContent, color: getComputedStyle(p).color, replies: [...a.querySelectorAll('[data-agency-reply]')].map(x => x.textContent), box: a.querySelector('[data-agency-reply-text]').value };`);
  check("G444 抽屉回复：POST /booking-notes/agency/reply {note_id 8061, body}；绿字 Sent to info@zztest-agency.com；回的话出现在 Replies；框清空；没碰客人对话接口", post?.body?.note_id === 8061 && post.body.body === "ZZ Test thanks from tracking" && r.tone === "ok" && r.text === "Sent to info@zztest-agency.com" && r.color === "rgb(22, 163, 74)" && r.replies.some((x) => x.includes("ZZ Test thanks from tracking")) && r.box === "" && !(await since(b0, (e) => e.method === "POST" && e.path.startsWith("/booking-notes/by-order"))).length, JSON.stringify({ post, r }));
  // G444 补修（G283）：这封挂 3 张单 ⇒ 回了也不改处理状态，T02 仍是 ⚠️ Take action。
  check("G444 抽屉回复：信挂 3 张单 ⇒ 回了不标处理，T02 仍是 ⚠️ Take action", await evaluate(`return ${cell(2, "notes")}.textContent.includes('Take action');`), await evaluate(`return ${cell(2, "notes")}.textContent;`));
  await close();
  // 只挂 T02 一张单的信：回复发成功 ⇒ 后端标已处理；抽屉顶 / 表格照回复客人后的刷新方式重读。
  await ctl({ agencySolo: true });
  await openT(2);
  const footer = `[...${dialog}.querySelectorAll('button')].find((b) => /Mark as actioned|Actioned by/.test(b.textContent))?.textContent.trim()`;
  check("G444 补修：回复前 T02 抽屉底是「✓ Mark as actioned」", (await evaluate(`return ${footer};`)) === "✓ Mark as actioned", await evaluate(`return ${footer};`));
  await evaluate(`[...${ag}.querySelectorAll('[data-agency-row]')].find((r) => r.textContent.includes('T02 pickup time')).click();`);
  await waitFor(`${ag}.querySelector('[data-agency-reply-text]')`);
  await evaluate(`$setValue(${ag}.querySelector('[data-agency-reply-text]'), 'ZZ Test yes 7am works');`);
  await evaluate(`${ag}.querySelector('[data-agency-send]').click();`);
  await waitFor(`${ag}.querySelector('[data-agency-result]')`, 8000);
  check("G444 补修：只挂一张单的信回复发成功 ⇒ 抽屉底变「✓ Actioned by Annie」", await waitFor(`${footer} === '✓ Actioned by Annie'`, 8000), await evaluate(`return ${footer};`));
  check("G444 补修：表格 T02 的 Notes 格变「✓ Annie」、不再是 ⚠️ Take action", await waitFor(`${cell(2, "notes")}.textContent.includes('✓ Annie') && !${cell(2, "notes")}.textContent.includes('Take action')`, 8000), await evaluate(`return ${cell(2, "notes")}.textContent;`));
  // 撤回，后面的检查要 T02 还是没处理。
  await evaluate(`[...${dialog}.querySelectorAll('button')].find((b) => b.textContent.trim() === '✓ Actioned by Annie').click();`);
  await waitFor(`${footer} === '✓ Mark as actioned'`, 8000);
  await close();
  await ctl({ agency: false, agencySolo: false });
}

// ── ★ Note 打通 + @（Annie 2026-11-21 动手；后端合同 v1 第 7 / 8 点；Q6 A 客人消息不能 @）──
async function staffNoteDialogChecks() {
  await ctl({ partner: false, partnerCodes: null, staffPerms: null, sn: true, snFail: null, autoAction: false, w3Note: "" });
  await open();
  await evaluate(`${cell(2, "notes")}.querySelector('[role=button]').click();`);
  await waitFor(`${dialog} && ${dialog}.textContent.includes('please call the guest')`);
  await sleep(600);
  check("★ 对话框：★ Note 气泡带产品标签、@名字高亮", await evaluate(`const b = [...${dialog}.querySelectorAll('[data-note-product]')].map(e => e.textContent); const m = ${dialog}.querySelector('[data-mention=person]'); return b.includes('Grand Canyon West Rim') && !!m && m.textContent === '@ZZ Test Lily';`));
  check("★ 对话框：多产品出「For」选产品", await waitFor(`${dialog}.querySelector('[data-staff-note-product]')?.options.length === 3`, 5000));
  const ta = `${dialog}.querySelector('textarea')`;
  // 打 @ 出下拉。
  await evaluate(`const t = ${ta}; t.focus(); $setValue(t, 'Ask @lil'); t.setSelectionRange(t.value.length, t.value.length); t.dispatchEvent(new Event('select', { bubbles: true }));`);
  await sleep(200);
  check("★ 对话框：打 @ 出下拉，过滤到 ZZ Test Lily", await evaluate("const o = [...document.querySelectorAll('[data-mention-option]')]; return o.length === 1 && o[0].textContent.includes('ZZ Test Lily');"));
  await evaluate("document.querySelector('[data-mention-option]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));");
  await sleep(200);
  // 带 @ 按 Send →：前端先挡，不发请求。
  let before = (await mockLog()).length;
  await evaluate(`$btn('Send →', ${dialog}).click();`);
  await sleep(400);
  check("★ Q6 A：带 @ 按 Send → ⇒ 红字、不发请求", (await evaluate(`return ${dialog}.textContent.includes('Not sent. @mentions are for ★ Notes only. Use Save note, or remove the @mention before sending to the guest.');`)) && !(await since(before, (e) => e.method === "POST")).length);
  // 邮箱不算 @。
  await evaluate(`$setValue(${ta}, 'Email me at zz@example.test');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Send →', ${dialog}).click();`);
  await waitReq(before, (e) => e.method === "POST" && e.path === "/booking-notes/by-order/T02");
  await waitFor(`${ta}.value === ''`, 8000);
  await sleep(400);
  check("★ 邮箱里的 @ 不算：照常发给客人", (await since(before, (e) => e.method === "POST" && e.path === "/booking-notes/by-order/T02")).length === 1);
  // Save note 多产品没选：先挡。
  await evaluate(`const t = ${ta}; t.focus(); $setValue(t, 'Ask @lil'); t.setSelectionRange(t.value.length, t.value.length); t.dispatchEvent(new Event('select', { bubbles: true }));`);
  await sleep(200);
  await evaluate("document.querySelector('[data-mention-option]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));");
  await sleep(200);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save note', ${dialog}).click();`);
  await sleep(400);
  check("★ 对话框 Save note 多产品没选：红字 Choose which product、不发请求", (await evaluate(`return ${dialog}.textContent.includes('Not saved. Choose which product this note is for.');`)) && !(await since(before, (e) => e.method === "POST")).length);
  await evaluate(`const s = ${dialog}.querySelector('[data-staff-note-product]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'SKY01'); s.dispatchEvent(new Event('change', { bubbles: true }));`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save note', ${dialog}).click();`);
  const posts = await waitReq(before, (e) => e.method === "POST" && e.path === "/api/staff-notes");
  const b = posts[0]?.body;
  check("★ 对话框 Save note ⇒ POST /api/staff-notes（source tracking、选的产品、@ 的人），不走旧接口", b && b.order_number === "T02" && b.product_code === "SKY01" && b.source === "tracking" && JSON.stringify(b.mentions) === "[41]" && b.body === "Ask @ZZ Test Lily" && !(await since(before, (e) => e.method === "POST" && e.path.startsWith("/booking-notes"))).length, JSON.stringify(b));
  await waitFor(`[...${dialog}.querySelectorAll('[data-note-product]')].some(e => e.textContent === 'Skywalk Ticket')`, 8000);
  check("★ 存好：框清空，新的 ★ Note 出在对话里、带 Skywalk Ticket 标签", (await evaluate(`return ${ta}.value;`)) === "");
  await evaluate(`${dialog}.querySelector('[aria-label=Close]').click();`);
  await waitFor(`!${dialog}`);
  // 单产品：不出 For，自动带产品。
  await goto(`${APP}/tour-confirmation/tracking?date=${D}&chat=T01`);
  await helpers();
  if (await waitFor(`${dialog} && ${dialog}.textContent.includes('Hi from guest')`, 8000)) {
    await sleep(600);
    check("★ 单产品：不出「For」", await evaluate(`return !${dialog}.querySelector('[data-staff-note-product]');`));
    await evaluate(`$setValue(${ta}, 'ZZ Test single');`);
    before = (await mockLog()).length;
    await evaluate(`$btn('Save note', ${dialog}).click();`);
    const p1 = (await waitReq(before, (e) => e.method === "POST" && e.path === "/api/staff-notes"))[0];
    check("★ 单产品：自动带这个产品", p1 && p1.body.product_code === "UAC01" && p1.body.order_number === "T01", JSON.stringify(p1 && p1.body));
    await evaluate(`${dialog}.querySelector('[aria-label=Close]').click();`);
    await waitFor(`!${dialog}`);
  } else check("★ 单产品：T01 对话框打得开", false);
  // 旧后端（没有 /api/staff-notes）：Save note 照旧走 /booking-notes。
  await ctl({ sn: false });
  await open();
  await evaluate(`${cell(2, "notes")}.querySelector('[role=button]').click();`);
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Hi from guest')`);
  await sleep(600);
  check("★ 旧后端：没有「For」、没有 @ 下拉", await evaluate(`const t = ${ta}; t.focus(); $setValue(t, 'Ask @lil'); return !${dialog}.querySelector('[data-staff-note-product]');`) && (await evaluate("return !document.querySelector('[data-mention-list]');")));
  await evaluate(`$setValue(${ta}, 'ZZ Test old path');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save note', ${dialog}).click();`);
  const old = await waitReq(before, (e) => e.method === "POST" && e.path === "/booking-notes/by-order/T02");
  check("★ 旧后端：Save note 照旧 POST /booking-notes（direction staff_note）", old.length === 1 && old[0].body.direction === "staff_note");
  await evaluate(`${dialog}.querySelector('[aria-label=Close]').click();`);
  // 没勾 messages.reply 的员工（Q3）：能写 ★ Note（Save note），没有 SMS / Email 勾、没有 Send →。
  await ctl({ sn: true, staffPerms: ["tour.view", "messages.view"] });
  await open();
  await evaluate(`${cell(2, "notes")}.querySelector('[role=button]').click();`);
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Hi from guest')`);
  await sleep(600);
  check("★ Q3 没勾 messages.reply 的员工：有输入框 + Save note，没有 Send → / SMS / Email 勾", await evaluate(`const t = [...${dialog}.querySelectorAll('button')].map((b) => b.textContent.trim()); return !!${ta} && t.some((x) => x.includes('Save note')) && !t.some((x) => x.includes('Send →')) && !${dialog}.textContent.includes('SMS to guest') && !${dialog}.textContent.includes('Email to guest');`), await evaluate(`return JSON.stringify([...${dialog}.querySelectorAll('button')].map((b) => b.textContent.trim()));`));
  await evaluate(`${dialog}.querySelector('[aria-label=Close]').click();`);
  await ctl({ sn: false, staffPerms: null });
}

async function run() {
  require("fs").writeFileSync(`${DIR}/tour-import.csv`, "Order Number\nT09\n");
  try { await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify({ pref: null }) }); } catch {}

  // ── 默认日期 ──
  const LA = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  await goto(`${APP}/tour-confirmation/tracking`);
  await waitFor("location.search.includes('date=')");
  check("默认洛杉矶今天、地址栏补 ?date=", (await evaluate("return location.search;")) === `?date=${LA}`);
  // 上次中途断掉时 ☰ Columns 那段没走到 Reset，本机会留着「隐藏 Phone / 显示 Hotel Note」，下面的列检查就全错。
  await evaluate("localStorage.removeItem('npe_ops_tour_col_vis');");

  let before = (await mockLog()).length;
  await open();
  const tq = (await since(before, (e) => e.path === "/api/notifications/tour-confirmation/tracking"))[0];
  check("按 ?date= 查", tq?.q.date === D);
  check("同旧版不套外框（没有侧栏）", await evaluate("return !document.querySelector('nav[aria-label=Main]');"));
  // 最上面的 My shortcuts 条（Annie 2026-10-19「tour tracking 动手」）；页面原来的 ← Back 去掉，只留条里的。
  await waitFor("document.querySelector('section[aria-label=\"My shortcuts\"] [data-shortcut=tracking_widget]')");
  check("最上面有 My shortcuts 条：钉在顶端（sticky）、是 main 里的第一块", await evaluate("const b = document.querySelector('section[aria-label=\"My shortcuts\"]'); const w = b.parentElement; return getComputedStyle(w).position === 'sticky' && w === document.querySelector('main').firstElementChild && Math.round(w.getBoundingClientRect().top) === 0;"));
  check("条里有 ← Back、Dashboard 第一个、Tracking 小部件在最左（Annie 2026-10-24「可以把tracking放到左边么」）", await evaluate("const b = document.querySelector('section[aria-label=\"My shortcuts\"]'); const li = [...b.querySelectorAll('li[data-shortcut]')]; const w = b.querySelector('[data-shortcut=tracking_widget]'); return b.querySelector('button').textContent.trim() === '← Back' && li[0].dataset.shortcut === 'dashboard' && !!w && w.getBoundingClientRect().right <= li[0].getBoundingClientRect().left;"));
  check("整页只有一个 ← Back（在条里），页面原来的去掉了", await evaluate("return [...document.querySelectorAll('a, button')].filter(e => e.textContent.trim() === '← Back').length === 1;"));
  check("小部件：Tour 页上 Tour 圆标不显示（已经在它所属的页面），另两个照常显示", await evaluate("const w = document.querySelector('[data-shortcut=tracking_widget]'); const c = Object.fromEntries([...w.querySelectorAll('[data-tracking-circle]')].map(e => [e.dataset.trackingCircle, e])); return !c.tour && !!c.morning && !!c.tickets && [...w.querySelectorAll('[data-tracking-circle]')].length === 2;"));
  check("页面其余部分不变：绿色顶栏标题和 Send 键还在", await evaluate("const h = document.querySelector('h1'); return h.textContent === 'Tour Confirmation Tracking' && !![...document.querySelectorAll('a')].find(a => a.textContent === 'Send' && a.getAttribute('href') === '/tour-confirmation/send');"));

  // ── 按钮、统计、午餐 ──
  check("团型按钮：All 4/6、接口顺序和短名、没有单的 0/0、接口里没有的团补在后面", await evaluate("return [...document.querySelectorAll('[aria-label=\"Filter by tour\"] button')].map(b => b.textContent).join('|') === 'All4/6|AC-U1/2|AC-L1/1|South1/1|West1/1|mystery_tour0/1';"), await evaluate("return [...document.querySelectorAll('[aria-label=\"Filter by tour\"] button')].map(b => b.textContent).join('|');"));
  const statText = "return document.querySelector('section[aria-label=Summary]').textContent.replace(/\\s+/g, '');";
  check("统计（4① A 一行数字）：Total 6 / YES 2 / Modify 1 / Pending 2 / Cancel 1 / 75% replied", await evaluate("const t = document.querySelector('section[aria-label=Summary]').textContent.replace(/\\s+/g, ''); return t.includes('6Total') && t.includes('2YES') && t.includes('1Modify') && t.includes('2Pending') && t.includes('1Cancel') && t.includes('75%replied');"), await evaluate(statText));
  check("午餐：Antelope 🦃1 🥗1 🥩0（有牛肉）、South 🦃2 🥗0（没牛肉），数字之间空格不用中点（同旧页面）", await evaluate("return /🦃 1\\s+🥗 1\\s+🥩 0/.test(document.querySelector('[data-lunch=Antelope]').textContent) && /🦃 2\\s+🥗 0/.test(document.querySelector('[data-lunch=South]').textContent) && !document.querySelector('[data-lunch=Antelope]').textContent.includes('·') && !document.querySelector('[data-lunch=South]').textContent.includes('🥩');"));
  check("顶部压缩：团按钮是小长方形（圆角 5px），不是胶囊", await evaluate("return [...document.querySelectorAll('[aria-label=\"Filter by tour\"] button')].every(b => getComputedStyle(b).borderRadius === '5px');"));
  check("顶部压缩 4① A：没有大卡片；数字一行和日期在同一行", await evaluate("const s = document.querySelector('section[aria-label=Summary]'); const d = document.querySelector('input[aria-label=\"Tour date\"]'); return s.tagName === 'SECTION' && s.querySelectorAll('[data-phone-stat]').length === 6 && Math.abs(s.getBoundingClientRect().top - d.getBoundingClientRect().top) < 14;"), await evaluate("return [document.querySelector('section[aria-label=Summary]').getBoundingClientRect().top, document.querySelector('input[aria-label=\"Tour date\"]').getBoundingClientRect().top].join(',');"));
  check("顶部压缩 4② A：午餐数接在数字那一行里", await evaluate("return !!document.querySelector('section[aria-label=Summary] [data-lunch=Antelope]') && !!document.querySelector('section[aria-label=Summary] [data-lunch=South]');"));
  // 4③ A：黄框不要了，📣 Broadcast 键上标当天条数；点数字 ⇒ 键下展开列表；点键 ⇒ 发送窗
  const bcWrap = "document.querySelector('[data-broadcast-wrap=desktop]')";
  check("4③ A：没有群发黄框；📣 Broadcast 键上小数字 1（title 写明）", await evaluate(`return !document.querySelector('[data-broadcast-panel]') && !document.body.textContent.includes('Broadcasts sent for this date') && ${bcWrap}.querySelector('[data-broadcast-count]').textContent === '1' && ${bcWrap}.querySelector('[data-broadcast-count]').title === '1 broadcast sent for this date — click to see it';`));
  await evaluate(`${bcWrap}.querySelector('[data-broadcast-count]').click();`);
  await waitFor("document.querySelector('[data-broadcast-panel]')");
  check("4③ A：点小数字 ⇒ 键下展开当天列表（Broadcasts sent for this date (1)、Weather delay），不开发送窗", await evaluate(`const p = document.querySelector('[data-broadcast-panel]'); return p.textContent.includes('Broadcasts sent for this date (1)') && p.textContent.includes('Weather delay') && !document.querySelector('[role=dialog]') && p.getBoundingClientRect().top > ${bcWrap}.querySelector('[data-broadcast-button]').getBoundingClientRect().bottom - 1;`));
  await evaluate("document.querySelector('[data-broadcast-panel] summary').click();");
  await sleep(150);
  check("4③ A：列表里点一条看正文", await evaluate("return document.querySelector('[data-broadcast-panel] details').open && document.querySelector('[data-broadcast-panel]').textContent.includes('Hi all');"));
  await evaluate("document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));");
  await sleep(150);
  check("4③ A：点别处 ⇒ 列表收起", await evaluate("return !document.querySelector('[data-broadcast-panel]');"));
  check("How to use：数字那句、⬇ CSV、Broadcast 小数字那句；没有 Upload 那句", await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Tour Confirmation Tracking')).textContent; return d.includes('Click a number at the top (YES, Modify, Modified, Pending, Cancel) to see only those guests.') && !d.includes('Click a number box') && d.includes('⬇ CSV saves everything for this date') && !d.includes('Download CSV') && !d.includes('⬆ Upload') && d.includes('The small number on 📣 Broadcast is how many broadcasts were sent for this date; click the number to see what was sent, when and by whom.');"));

  // ── 表格 ──
  check("17 列、顺序同旧页面", (await heads()).join("|").startsWith("Order #|Status|Tour|Tour Date|Guest Name|Phone|Party|📧 Email|📱 SMS|🦃 T|🥗 V|🥩 B|🏛️ MTLV"), (await heads()).join("|"));
  check("WhatsApp 没处理的 T05 顶到最上", (await evaluate("return document.querySelector('tbody tr').dataset.id;")) === "5");
  check("表头数字：Notes 2 红、MTLV 2 红、Tickets 1 红", await evaluate("const b = (c) => document.querySelector(`[data-bubble=${c}]`); return b('notes').textContent === '2' && b('notes').className.includes('dc3545') && b('mtlv').textContent === '2' && b('tickets').textContent === '1';"), await evaluate("return ['notes','mtlv','tickets'].map(c => document.querySelector(`[data-bubble=${c}]`).textContent).join(',');"));
  check("邮件 / 短信：Opened、Delivered、Undelivered（不是 Delivered）、Failed", await evaluate(`return ${cell(1, "email")}.textContent === 'Opened' && ${cell(1, "sms")}.textContent === 'Delivered' && ${cell(2, "sms")}.textContent === 'Undelivered' && ${cell(3, "email")}.textContent === 'Failed' && ${cell(3, "sms")}.textContent === 'Failed';`));
  check("置顶 109 Q1：没号码 / 没邮箱（skipped - no …）写灰字 No email / No number，不显示原文、不当 Failed", await evaluate(`const e = ${cell(6, "email")}, m = ${cell(6, "sms")}; const g = (x) => getComputedStyle(x.querySelector('span') ?? x).color === 'rgb(107, 107, 107)'; return e.textContent === 'No email' && m.textContent === 'No number' && g(e) && g(m);`), await evaluate(`return ${cell(6, "email")}.outerHTML + ' | ' + ${cell(6, "sms")}.outerHTML;`));
  check("午餐格：YES + 有午餐才可点；South 没牛肉；Modify 是 —", await evaluate(`return !!${cell(1, "turkey")}.querySelector('button') && ${cell(1, "beef")}.querySelector('button')?.textContent === '0' && ${cell(3, "turkey")}.querySelector('button')?.textContent === '2' && !${cell(3, "beef")}.querySelector('button') && !${cell(2, "turkey")}.querySelector('button');`));
  check("MTLV：🎫 2 / 没回 Pending / 取消划掉 0；没资格 —", await evaluate(`return ${cell(1, "mtlv")}.textContent === '🎫 2' && ${cell(3, "mtlv")}.textContent === 'Pending' && ${cell(4, "mtlv")}.textContent === '0' && ${cell(2, "mtlv")}.textContent === '—';`));
  check("★：提交过不止一次", await evaluate(`return ${cell(1, "status")}.textContent.includes('★') && !${cell(2, "status")}.textContent.includes('★');`));
  check("Notes 列：没有消息时显示客人确认页留言", await evaluate(`return ${cell(2, "notes")}.textContent.includes('Can we move to 7am?');`));
  check("团名缩写；接口里没有的团显示代码", await evaluate(`return ${cell(1, "tour")}.textContent === 'AC-U' && ${cell(6, "tour")}.textContent === 'mystery_tour';`));

  // ── 后端 `7c03bd3`：Modified 状态、Actioned 按 notes_unhandled、Notes 预览先写改期内容 ──
  check("Modified：统计卡（紫字）、状态下拉、筛选下拉都有", await evaluate(`const card = [...document.querySelectorAll('section[aria-label=Summary] button')].find(b => b.textContent.replace(/\\s+/g, '') === '0Modified'); return !!card && card.firstElementChild.className.includes('4c3da8') && (await $selOptions(${cell(2, "status")}.querySelector('select, [data-select-menu]'))).map(o => o.value).join(',') === 'yes,modify_req,modified,pending,cancel' && (await $selOptions(document.querySelector(':is(select,[data-select-menu])[aria-label=Status]'))).some(o => o.value === 'modified');`));
  check("点过 Take action、之后没新留言：✓ Annie", await evaluate(`return ${cell(4, "notes")}.textContent.includes('✓ Annie');`));
  await ctl({ staleAction: true, modifyMsg: true });
  await evaluate("$btn('↻ Refresh').click();");
  await waitFor(`${cell(4, "notes")}.textContent.includes('Take action')`);
  check("点过 Take action、之后又来客人留言（notes_unhandled）：回到 ⚠️ Take action，Notes 表头算进没处理（3）", await evaluate(`return ${cell(4, "notes")}.textContent.includes('⚠️ Take action') && !${cell(4, "notes")}.textContent.includes('✓ Annie') && document.querySelector('[data-bubble=notes]').textContent === '3';`), await evaluate(`return ${cell(4, "notes")}.textContent + ' / ' + document.querySelector('[data-bubble=notes]').textContent;`));
  // G47：处理过、又来了新留言的单显示 ⚠️ Take action，点一下 = 记成处理（want=on，后端重新记谁、几点），不是撤销。
  before = (await mockLog()).length;
  await evaluate(`[...${cell(4, "notes")}.querySelectorAll('button')].find(b => b.textContent.includes('Take action')).click();`);
  const g47 = (await waitReq(before, (e) => e.path === "/api/bookings/4/take-action"))[0];
  await ctl({ staleAction: false });
  await evaluate("$btn('↻ Refresh').click();");
  await waitFor(`${cell(4, "notes")}.textContent.includes('✓ Annie')`);
  check("G47：处理过又来新留言的 ⚠️ Take action，点一下带 want=on，还是记着 ✓ Annie（不会被清掉）", g47?.q.want === "on" && (await evaluate(`return ${cell(4, "notes")}.textContent.includes('✓ Annie');`)), JSON.stringify(g47?.q));
  await ctl({ staleAction: true });
  check("Modify 的单有新对话：预览先写改期请求，再接最新一条（同旧页面 notesBody）", await evaluate(`return ${cell(2, "notes")}.textContent.includes('Can we move to 7am? — Thanks, see you');`), await evaluate(`return ${cell(2, "notes")}.textContent;`));
  await pick(`${cell(2, "status")}.querySelector('select, [data-select-menu]')`, "modified");
  before = (await mockLog()).length;
  await evaluate(`${cell(2, "status")}.querySelector('[aria-label="Save status for T02"]').click();`);
  const mdf = (await waitReq(before, (e) => e.path === "/api/bookings/2/confirmation"))[0]?.body;
  await waitFor("[...document.querySelectorAll('section[aria-label=Summary] button')].some(b => b.textContent.replace(/\\s+/g, '') === '1Modified')");
  check("改成 Modified：PUT confirmation=modified、统计 Modify 0 / Modified 1、紫字、预览仍先写改期请求", mdf?.confirmation === "modified" && (await evaluate(`const t = document.querySelector('section[aria-label=Summary]').textContent.replace(/\\s+/g, ''); return t.includes('0Modify') && t.includes('1Modified') && ${cell(2, "status")}.querySelector('select, [data-select-menu]').className.includes('4c3da8') && ${cell(2, "notes")}.textContent.includes('Can we move to 7am? — Thanks, see you');`)), JSON.stringify(mdf));
  await evaluate("[...document.querySelectorAll('section[aria-label=Summary] button')].find(b => b.textContent.replace(/\\s+/g, '') === '1Modified').click();");
  await sleep(200);
  check("点 Modified 卡片：只剩 T02", await evaluate("return document.querySelectorAll('tr[data-id]').length === 1 && !!document.querySelector('tr[data-id=\"2\"]') && document.querySelector(':is(select,[data-select-menu])[aria-label=Status]').value === 'modified';"));
  await evaluate("[...document.querySelectorAll('section[aria-label=Summary] button')].find(b => b.textContent.endsWith('Total')).click();");
  // 改回 Modify，后面的检查照原数据。
  await pick(`${cell(2, "status")}.querySelector('select, [data-select-menu]')`, "modify_req");
  await evaluate(`${cell(2, "status")}.querySelector('[aria-label="Save status for T02"]').click();`);
  await ctl({ staleAction: false, modifyMsg: false });
  await waitFor("[...document.querySelectorAll('section[aria-label=Summary] button')].some(b => b.textContent.replace(/\\s+/g, '') === '0Modified')");
  await evaluate("$btn('↻ Refresh').click();");
  await waitFor(`${cell(4, "notes")}.textContent.includes('✓ Annie')`);

  // 筛选
  await evaluate("[...document.querySelectorAll('section[aria-label=Summary] button')].find(b => b.textContent.endsWith('YES')).click();");
  await sleep(200);
  check("点 YES 卡片：只剩 YES、状态下拉跟着变", await evaluate("return document.querySelectorAll('tr[data-id]').length === 2 && document.querySelector(':is(select,[data-select-menu])[aria-label=Status]').value === 'yes';"));
  await evaluate("[...document.querySelectorAll('section[aria-label=Summary] button')].find(b => b.textContent.endsWith('Total')).click();");
  await evaluate("[...document.querySelectorAll('[aria-label=\"Filter by tour\"] button')].find(b => b.textContent.startsWith('South')).click();");
  await sleep(200);
  check("点团型按钮：只剩这个团、统计跟着变", await evaluate("return document.querySelectorAll('tr[data-id]').length === 1 && document.querySelector('section[aria-label=Summary]').textContent.replace(/\\s+/g, '').includes('1Total');"));
  await evaluate("[...document.querySelectorAll('[aria-label=\"Filter by tour\"] button')].find(b => b.textContent.startsWith('All')).click();");
  await evaluate("$setValue(document.querySelector('input[type=search],input[inputmode=search]'), 'zz two');");
  await sleep(200);
  check("搜索名字", await evaluate("return document.querySelectorAll('tr[data-id]').length === 1 && !!document.querySelector('tr[data-id=\"2\"]');"));
  await evaluate("$setValue(document.querySelector('input[type=search],input[inputmode=search]'), '');");
  await sleep(200);

  // ── 拖列宽、自动列宽、窗口底部浮条（Annie 2026-10-14）──
  await resizeChecks({ evaluate, check, sleep, page: "tt", refresh: async () => { await evaluate("$btn('↻ Refresh').click();"); await sleep(1200); }, skipWidths: { Notes: "200px", WhatsApp: "180px" } });

  // ── 状态：✓ 存 / ✕ 撤销 ──
  await pick(`${cell(2, "status")}.querySelector('select, [data-select-menu]')`, "yes");
  check("改状态：出现 ✓ ✕，不发请求", await evaluate(`return !!${cell(2, "status")}.querySelector('[aria-label="Save status for T02"]');`));
  await evaluate(`${cell(2, "status")}.querySelector('[aria-label="Undo status for T02"]').click();`);
  await sleep(150);
  check("✕ 撤销：回到 Modify", await evaluate(`return ${cell(2, "status")}.querySelector('select, [data-select-menu]').value === 'modify_req' && !${cell(2, "status")}.querySelector('[aria-label="Save status for T02"]');`));
  await ctl({ confFail: true });
  await pick(`${cell(2, "status")}.querySelector('select, [data-select-menu]')`, "yes");
  await evaluate(`${cell(2, "status")}.querySelector('[aria-label="Save status for T02"]').click();`);
  await waitFor("document.body.textContent.includes('was not saved')");
  check("存失败：写原因、改动留着可再存", await evaluate(`return document.body.textContent.includes('Order T02: the status was not saved. Invalid confirmation: maybe') && ${cell(2, "status")}.querySelector('select, [data-select-menu]').value === 'yes';`));
  await ctl({ confFail: false });
  await evaluate(`${cell(2, "status")}.querySelector('[aria-label="Undo status for T02"]').click();`);

  // ── MTLV 票 ──
  before = (await mockLog()).length;
  await pick(`${cell(1, "tickets")}.querySelector('select, [data-select-menu]')`, "sent");
  const tk = (await waitReq(before, (e) => e.path === "/api/bookings/1/mtlv-ticket-status"))[0]?.body;
  await waitFor(`${cell(1, "tickets")}.textContent.includes('Annie Z')`);
  check("MTLV 票改 Sent：PUT、重拉后写谁和时间、Tickets 表头变 1 绿", tk?.mtlv_ticket_status === "sent" && (await evaluate(`return ${cell(1, "tickets")}.textContent.includes('✓ Annie Z') && document.querySelector('[data-bubble=tickets]').className.includes('28a745');`)));

  // ── 午餐 ──
  await evaluate(`${cell(3, "turkey")}.querySelector('button').click();`);
  await waitFor(dialog);
  check("午餐弹窗：South 没有牛肉格", await evaluate(`return ${dialog}.textContent.includes('Edit Lunch Selection') && ${dialog}.querySelectorAll('input[type=number]').length === 2;`));
  await evaluate(`$setValue(${dialog}.querySelectorAll('input[type=number]')[0], '3');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${dialog}).click();`);
  const lu = (await waitReq(before, (e) => e.path === "/api/bookings/3/lunch"))[0]?.body;
  await waitFor(`!${dialog}`);
  await waitFor(`${cell(3, "turkey")}.textContent === "3"`, 5000); // regress: wait for the silent reload
  check("午餐保存：送三个数（没牛肉的团送 0）、关窗、表格更新", lu?.lunch_turkey === 3 && lu?.lunch_veggie === 0 && lu?.lunch_beef === 0 && (await evaluate(`return ${cell(3, "turkey")}.textContent === '3';`)), JSON.stringify(lu));

  // ── 改成 Cancel：连带清零 ──
  await pick(`${cell(1, "status")}.querySelector('select, [data-select-menu]')`, "cancel");
  before = (await mockLog()).length;
  await evaluate(`${cell(1, "status")}.querySelector('[aria-label="Save status for T01"]').click();`);
  const cf = (await waitReq(before, (e) => e.path === "/api/bookings/1/confirmation"))[0]?.body;
  await waitFor(`${cell(1, "mtlv")}.textContent === '0'`);
  check("改 Cancel：PUT confirmation、重拉后午餐 —、MTLV 0、✓ 收起", cf?.confirmation === "cancel" && (await evaluate(`return !${cell(1, "turkey")}.querySelector('button') && !${cell(1, "status")}.querySelector('[aria-label="Save status for T01"]');`)));

  // ── 列 ──
  before = (await mockLog()).length;
  await evaluate("window.__dt = new DataTransfer(); document.querySelector('th[data-col=status]').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.__dt }));");
  await sleep(150);
  await evaluate("document.querySelector('th[data-col=order_number]').dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__dt }));");
  await sleep(150);
  await evaluate("document.querySelector('th[data-col=order_number]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dt }));");
  await sleep(150);
  const pr = (await waitReq(before, (e) => e.path === "/api/user-prefs/tour_col_order" && e.method === "PUT"))[0]?.body;
  check("拖列头：Status 挪到最前、存进账号（列号数组，同旧页面格式）", (await heads())[0] === "Status" && pr?.value === JSON.stringify(["1", "0", ...Array.from({ length: 15 }, (_, i) => String(i + 2))]), pr?.value);
  // 往右拖：Status（现在第一）拖到 Tour 上 → 落在 Tour 后面（同旧页面）
  before = (await mockLog()).length;
  await evaluate("window.__dt = new DataTransfer(); document.querySelector('th[data-col=status]').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.__dt }));");
  await sleep(150);
  await evaluate("document.querySelector('th[data-col=tour]').dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__dt }));");
  await sleep(150);
  await evaluate("document.querySelector('th[data-col=tour]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dt }));");
  await sleep(300);
  check("往右拖：落在目标后面（Order # | Tour | Status）", (await heads()).slice(0, 3).join("|") === "Order #|Tour|Status", (await heads()).slice(0, 3).join("|"));
  await ctl({ pref: JSON.stringify(["16", ...Array.from({ length: 16 }, (_, i) => String(i))]) });
  await evaluate("localStorage.removeItem('npe_ops_tour_col_order');");
  await open();
  await waitFor("document.querySelector('thead th').textContent.includes('Submitted')");
  check("账号里的列顺序（旧页面存的列号）：Submitted 在最前", (await heads())[0] === "Submitted");
  await ctl({ pref: JSON.stringify(["1", "0"]) });
  await evaluate("localStorage.removeItem('npe_ops_tour_col_order');");
  await open();
  await sleep(500);
  check("列数对不上的旧设置：不用，回默认顺序", (await heads())[0] === "Order #");

  await evaluate("$btn('☰ Columns').click();");
  await waitFor(dialog);
  check("☰ Columns：17 个页面列 + 这天上传名单的列", await evaluate(`return ${dialog}.querySelectorAll('input[type=checkbox]').length === 17 + 3 && ${dialog}.textContent.includes('Hotel Note') && ${dialog}.textContent.includes('Agent');`));
  await evaluate(`[...${dialog}.querySelectorAll('label')].find(l => l.textContent.trim() === 'Phone').querySelector('input').click();`);
  await evaluate(`[...${dialog}.querySelectorAll('label')].find(l => l.textContent.trim() === 'Hotel Note').querySelector('input').click();`);
  await evaluate(`$btn('Done', ${dialog}).click();`);
  await sleep(200);
  check("隐藏 Phone、显示上传列 Hotel Note（在最右）", await evaluate("const h = [...document.querySelectorAll('thead th')].map(th => th.textContent); return !h.some(t => t.includes('Phone')) && h.at(-1) === 'Hotel Note';") && (await evaluate(`return ${tr(1)}.lastElementChild.textContent === 'Late check-in';`)));
  await open();
  check("列显示设置存在本机，刷新还在", await evaluate("return [...document.querySelectorAll('thead th')].at(-1).textContent === 'Hotel Note';"));
  await evaluate("$btn('☰ Columns').click();");
  await waitFor(dialog);
  await evaluate(`$btn('Reset to default', ${dialog}).click();`);
  await evaluate(`$btn('Done', ${dialog}).click();`);
  await sleep(200);

  // ── 对话 ──
  before = (await mockLog()).length;
  await evaluate(`${cell(2, "notes")}.querySelector('[role=button]').click();`);
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Hi from guest')`);
  const nr = (await since(before, (e) => e.path === "/booking-notes/by-order/T02"))[0];
  check("打开对话：按订单号读、不带 line（看这单所有线）", nr && nr.method === "GET" && nr.q.line === undefined, JSON.stringify(nr?.q));
  check("对话框写电话、短信 Undelivered 标红", await evaluate(`return ${dialog}.textContent.includes('+15550000000') && ${dialog}.textContent.includes('Undelivered');`));
  check("电话 AI 留言标签 Phone AI（后端 E188）", await evaluate(`return ${dialog}.textContent.includes('Phone AI') && ${dialog}.textContent.includes('Guest called: no confirmation yet');`));
  check("116 How to use：回复发出去就算处理过（原句，Annie「句子没问题」）", await evaluate("return document.body.textContent.includes('When your reply goes out to the guest (SMS or email sent), it counts as handled and the cell shows ✓ with your name. If no reply is needed, click Take action. If a new message or a new date-change request comes in afterward');"));
  check("How to use 写了 Phone AI 留言（后端 E188）", await evaluate("return document.body.textContent.includes('A Phone AI message means a guest called');"));
  // ── 132（Annie「直接给个跳转到订单的main manifest这条订单并勾选，就跟search bar的那个操作一样」「D动手」；Q1–Q3 按推荐）──
  {
    const strip = `${dialog}.querySelector('[data-manifest-links]')`;
    const reopen = async (mode) => {
      await ctl({ mlinks: mode });
      await evaluate(`${dialog}.querySelector('[aria-label=Close]').click();`);
      await waitFor(`!${dialog}`);
      const b0 = (await mockLog()).length;
      await evaluate(`${cell(2, "notes")}.querySelector('[role=button]').click();`);
      await waitFor(`${dialog} && ${dialog}.textContent.includes('Hi from guest')`);
      for (let k = 0; k < 20 && !(await since(b0, (e) => e.path === "/api/operations/orders/T02")).length; k++) await sleep(150);
      await sleep(400);
      return b0;
    };
    const prod = `document.getElementById('conversation-title').querySelector('[data-conversation-product]')`;
    check("132 读不到订单详情（旧后端 / 404）：对话框没有 Main manifest 那一行，照常能用", !(await evaluate(`return !!${strip};`)) && (await evaluate(`return !!${dialog}.querySelector('textarea');`)));
    check("132 读不到订单详情：标题只写 Order 单号，没有产品名", await evaluate(`return !${prod} && document.getElementById('conversation-title').textContent.trim() === 'Order T02';`));
    let b0 = await reopen("one");
    await waitFor(prod, 10000);
    check("132 产品名：标题「Order T02」同一行后面接产品名，浅白普通字，没有 +more，鼠标提示是全名", await evaluate(`const h = document.getElementById('conversation-title'); const p = ${prod}; const o = h.firstElementChild; return o.textContent === 'Order T02' && p.textContent === 'Grand Canyon West Rim' && Math.abs(p.getBoundingClientRect().top - o.getBoundingClientRect().top) < 6 && getComputedStyle(p).fontWeight === '400' && getComputedStyle(p).color === getComputedStyle(h.parentElement.querySelector('p')).color && !p.querySelector('[data-conversation-product-more]') && p.title === 'Grand Canyon West Rim';`), await evaluate(`return ${prod}?.outerHTML;`));
    // dev 的 reactStrictMode 会先挂一次再拆再挂：第一次请求马上 abort，但有时已经发到 mock（★ Note 打通后打开时多了两个请求，更容易碰上）；生产只一次。
    check("132 打开对话框：读一次这单的订单详情（搜索栏同一个接口；dev 双挂最多 2 次）", [1, 2].includes((await since(b0, (e) => e.path === "/api/operations/orders/T02")).length), JSON.stringify((await since(b0, (e) => e.path.startsWith("/api/") || e.path.startsWith("/booking"))).map((e) => e.method + " " + e.path)));
    await waitFor(strip, 10000);
    check("132 标题正下方一行「Main manifest: Open in Main manifest →」", await evaluate(`const s = ${strip}; const head = document.getElementById('conversation-title').closest('div.flex'); return head.nextElementSibling === s && s.textContent.includes('Main manifest:') && s.querySelector('[data-open-in-manifest]').textContent.trim() === 'Open in Main manifest →';`));
    check("132 键：网址同搜索栏（/manifests?date&tab&pill&row，不带 tick）、开新标签", await evaluate(`const a = ${strip}.querySelector('[data-open-in-manifest]'); const u = new URL(a.href); return u.pathname === '/manifests' && u.searchParams.get('date') === '2026-10-10' && u.searchParams.get('tab') === 'tour' && u.searchParams.get('pill') === 't:grand' && u.searchParams.get('row') === 'T02|T1|2026-10-10' && !u.searchParams.has('tick') && a.target === '_blank' && a.rel.includes('noopener');`));
    check("132 键是蓝色实心（#3b82f6）、白色粗字；白底对话框里 Main manifest: 是灰字", await evaluate(`const a = ${strip}.querySelector('[data-open-in-manifest]'); const cs = getComputedStyle(a); const lab = getComputedStyle(${strip}.firstElementChild); return cs.backgroundColor === 'rgb(59, 130, 246)' && cs.color === 'rgb(255, 255, 255)' && cs.fontWeight === '700' && lab.color === 'rgb(107, 114, 128)';`));
    b0 = await reopen("hold");
    await waitFor(strip, 10000);
    check("132 On Hold：照给键但网址带 tick=0，旁边深黄字", await evaluate(`const s = ${strip}; const a = s.querySelector('[data-open-in-manifest]'); const h = s.querySelector('[data-manifest-hold]'); return new URL(a.href).searchParams.get('tick') === '0' && h.textContent.includes('On Hold — it will not be pre-ticked. Check Order List before sending.') && getComputedStyle(h).color === 'rgb(138, 90, 0)';`));
    check("132 Q5 A 一单两个产品：写最早那个 + 灰字「+1 more」，鼠标提示列出全部产品名", await evaluate(`const p = ${prod}; const m = p.querySelector('[data-conversation-product-more]'); return p.firstElementChild.textContent === 'Zion Shuttle Outbound' && m && m.textContent === '+1 more' && getComputedStyle(m).color !== getComputedStyle(p).color && p.title === 'Zion Shuttle Outbound\\nZion Shuttle Return';`), await evaluate(`return ${prod}?.outerHTML;`));
    b0 = await reopen("long");
    await waitFor(prod, 10000);
    check("132 Q6 B 名字太长：最多两行再「…」，鼠标提示是全名，单号不被挤", await evaluate(`const p = ${prod}; const n = p.firstElementChild; const cs = getComputedStyle(n); const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3; const h = n.getBoundingClientRect().height; const full = n.cloneNode(true); full.style.webkitLineClamp = 'unset'; full.style.display = 'block'; n.parentElement.appendChild(full); const fh = full.getBoundingClientRect().height; full.remove(); return cs.webkitLineClamp === '2' && h > lh * 1.5 && h < lh * 2.5 && fh > h + lh * 0.5 && p.title.startsWith('Las Vegas to Grand Canyon South Rim') && document.getElementById('conversation-title').firstElementChild.textContent === 'Order T02' && document.getElementById('conversation-title').firstElementChild.getBoundingClientRect().width > 50;`), await evaluate(`const n = ${prod}.firstElementChild; return JSON.stringify({ clamp: getComputedStyle(n).webkitLineClamp, lh: getComputedStyle(n).lineHeight, h: n.getBoundingClientRect().height, sh: n.scrollHeight, ch: n.clientHeight });`));
    b0 = await reopen("cancel");
    await waitFor(strip, 10000);
    check("132 订单详情没有产品名：标题只写 Order 单号", await evaluate(`return !${prod};`));
    check("132 已取消：灰字 + Open Order List →（带单号、开新标签、蓝键）", await evaluate(`const s = ${strip}; const a = [...s.querySelectorAll('a')].find(x => x.textContent.includes('Open Order List')); return s.querySelector('[data-manifest-none]').textContent === 'Cancelled orders are not on Main manifest. Check Order List.' && new URL(a.href).pathname === '/orders' && new URL(a.href).searchParams.get('q') === 'T02' && a.target === '_blank' && getComputedStyle(a).backgroundColor === 'rgb(59, 130, 246)';`));
    await reopen(false);
  }
  check("How to use 写了短信最多 300 字、只能普通字符、超了发 email（Annie 2026-10-15）", await evaluate("return document.body.textContent.includes('clicking it once does not clear later messages too. SMS can be at most 306 characters (134 if it has a character such as Δ), plain characters only (no emoji, accents such as á, or symbols such as € and { }; curly quotes and long dashes are changed to plain ones automatically); if your reply is longer, SMS to guest is greyed out and it goes by email only. Shorten it to use SMS again, then tick SMS to guest again.');"));
  await evaluate(`$setValue(${dialog}.querySelector('textarea'), 'See you at 7');`);
  await sleep(100);
  check("对话框字数提示 12 / 306 chars", (await evaluate(`return ${dialog}.querySelector('[data-sms-count]')?.textContent.trim();`)) === "12 / 306 chars",
    await evaluate(`return ${dialog}.querySelector('[data-sms-count]')?.textContent;`));
  before = (await mockLog()).length;
  await evaluate(`$btn('Send', ${dialog}).click();`);
  const np = (await waitReq(before, (e) => e.path === "/booking-notes/by-order/T02" && e.method === "POST"))[0]?.body;
  check("发给客人：写的记成 line=tour、默认勾短信", np?.line === "tour" && np?.send_sms === true && np?.direction === "sms_out", JSON.stringify(np));
  // 置顶 109 W3（后端 ceba9aaa）：回包带 sms_outcome。没号码 = 灰字、不算失败；号码错 = 照旧黄框 NOT delivered。
  {
    const notice = `${dialog}.querySelector('[data-notice-tone]')`;
    await ctl({ w3Note: "no_number" });
    await evaluate(`$setValue(${dialog}.querySelector('textarea'), 'ZZ Test W3 no number');`);
    await sleep(100);
    await evaluate(`$btn('Send', ${dialog}).click();`);
    await waitFor(notice);
    check("109 W3 staff 回复没号码（sms_outcome no_address、note.sms_status null）：灰字「Saved. No number on file, so no SMS was sent.」、不出 NOT delivered", await evaluate(`const n = ${notice}; return n.dataset.noticeTone === 'info' && n.textContent === 'Saved. No number on file, so no SMS was sent.' && n.className.includes('text-[#6B6B6B]') && !${dialog}.textContent.includes('NOT delivered');`), await evaluate(`return ${notice}?.outerHTML;`));
    await ctl({ w3Note: "failed" });
    await evaluate(`$setValue(${dialog}.querySelector('textarea'), 'ZZ Test W3 failed');`);
    await sleep(100);
    await evaluate(`$btn('Send', ${dialog}).click();`);
    await waitFor(`${notice}?.dataset.noticeTone === 'warn'`);
    check("109 W3 staff 回复号码错（sms_outcome failed）：照旧黄框「Saved, but NOT delivered to the guest via SMS…」", await evaluate(`return ${notice}.textContent.startsWith('Saved, but NOT delivered to the guest via SMS.');`), await evaluate(`return ${notice}?.textContent;`));
    await ctl({ w3Note: "" });
  }
  // 置顶 116（Annie「全部同意推荐。动手」）：回复真发给客人（任一渠道 sent）⇒ 后端记成回复人处理过；
  // 前端发完重拉，弹窗底部和表格格子都显示 ✓。只 Save note、没号码、发送失败 ⇒ 不变。
  {
    const footer = `[...${dialog}.querySelectorAll('button')].find((b) => /Mark as actioned|Actioned by/.test(b.textContent))?.textContent.trim()`;
    const t02Cell = `${cell(2, "notes")}.textContent`;
    await ctl({ autoAction: true, w3Note: "" });
    await evaluate(`$setValue(${dialog}.querySelector('textarea'), 'ZZ Test 116 internal note');`);
    await sleep(100);
    before = (await mockLog()).length;
    await evaluate(`$btn('Save note', ${dialog}).click();`);
    await waitReq(before, (e) => e.path === "/booking-notes/by-order/T02" && e.method === "POST");
    await sleep(800);
    check("116 只 Save note：不算处理过——弹窗底部仍是「✓ Mark as actioned」、格子仍是 ⚠️ Take action", (await evaluate(`return ${footer};`)) === "✓ Mark as actioned" && (await evaluate(`return ${t02Cell}.includes('Take action');`)), await evaluate(`return ${footer} + ' | ' + ${t02Cell};`));
    for (const [kind, label] of [["no_contact", "没号码也没邮箱（两个渠道都 No contact）"], ["failed", "号码错、发送失败、没邮箱"]]) {
      await ctl({ autoAction: true, w3Note: kind });
      await evaluate(`$setValue(${dialog}.querySelector('textarea'), 'ZZ Test 116 ${kind}');`);
      await sleep(100);
      before = (await mockLog()).length;
      await evaluate(`$btn('Send', ${dialog}).click();`);
      await waitReq(before, (e) => e.path === "/booking-notes/by-order/T02" && e.method === "POST");
      await sleep(800);
      check(`116 ${label}：没真发出去 ⇒ 不算处理过，仍是 ✓ Mark as actioned / ⚠️ Take action`, (await evaluate(`return ${footer};`)) === "✓ Mark as actioned" && (await evaluate(`return ${t02Cell}.includes('Take action');`)), await evaluate(`return ${footer} + ' | ' + ${t02Cell};`));
    }
    await ctl({ autoAction: true, w3Note: "" });
    await evaluate(`$setValue(${dialog}.querySelector('textarea'), 'ZZ Test 116 reply');`);
    await sleep(100);
    before = (await mockLog()).length;
    await evaluate(`$btn('Send', ${dialog}).click();`);
    await waitReq(before, (e) => e.path === "/booking-notes/by-order/T02" && e.method === "POST");
    check("116 回复发出去（SMS sent）⇒ 发完重拉：弹窗底部变「✓ Actioned by Annie」", await waitFor(`${footer} === '✓ Actioned by Annie'`, 8000), await evaluate(`return ${footer};`));
    check("116 回复发出去 ⇒ 表格 T02 的 Notes 格变「✓ Annie」、不再是 ⚠️ Take action", await waitFor(`${t02Cell}.includes('✓ Annie') && !${t02Cell}.includes('Take action')`, 8000), await evaluate(`return ${t02Cell};`));
    await ctl({ autoAction: false });
    // 撤回，后面的检查要 T02 还是没处理。
    await evaluate(`[...${dialog}.querySelectorAll('button')].find((b) => b.textContent.trim() === '✓ Actioned by Annie').click();`);
    await waitFor(`${footer} === '✓ Mark as actioned'`, 8000);
  }
  await evaluate(`[...${dialog}.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Close' || b.textContent.trim() === '×').click();`);
  await waitFor(`!${dialog}`);

  // ── regress fix 1：读所有线时接口回的处理人可能是别的线（早班行），按钮只认本行 ──
  await ctl({ notesActionBy: "Morning Guy" });
  await evaluate(`${cell(2, "notes")}.querySelector('[role=button]').click();`);
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Hi from guest')`);
  check("对话框处理人只认本行：接口回别的线的 Morning Guy，T02 本行没处理 → Mark as actioned", await evaluate(`return ${dialog}.textContent.includes('✓ Mark as actioned') && !${dialog}.textContent.includes('Morning Guy');`), await evaluate(`return ${dialog}.textContent.slice(-80);`));
  before = (await mockLog()).length;
  await evaluate(`$btn('✓ Mark as actioned', ${dialog}).click();`);
  const tma = (await waitReq(before, (e) => e.path === "/api/bookings/2/take-action"))[0];
  await waitFor(`${dialog}.textContent.includes('✓ Actioned by Annie')`);
  check("Mark as actioned：改本行 bookings/2、want=on，按钮变 Actioned by（表格重拉后的显示名）", !!tma && tma.q.want === "on" && (await evaluate(`return ${dialog}.textContent.includes('✓ Actioned by Annie') && !${dialog}.textContent.includes('Morning Guy');`)), await evaluate(`return ${dialog}.textContent.slice(-80);`));
  before = (await mockLog()).length;
  await evaluate(`$btn('✓ Actioned by', ${dialog}).click();`);
  await waitFor(`${dialog}.textContent.includes('✓ Mark as actioned')`);
  const undo = (await waitReq(before, (e) => e.path === "/api/bookings/2/take-action"))[0];
  check("再点一次撤销：带 want=off，回到 Mark as actioned（不显示 Morning Guy）", undo?.q.want === "off" && await evaluate(`return ${dialog}.textContent.includes('✓ Mark as actioned') && !${dialog}.textContent.includes('Morning Guy');`));
  await ctl({ notesActionBy: "" });
  await evaluate(`[...${dialog}.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Close').click();`);
  await waitFor(`!${dialog}`);

  // Take action
  before = (await mockLog()).length;
  await evaluate(`[...${cell(5, "whatsapp")}.querySelectorAll('button')].find(b => b.textContent.includes('Take action')).click();`);
  const ta = (await waitReq(before, (e) => e.path === "/api/bookings/5/take-action"))[0];
  check("Take action：按 bookings.id、不带 source、want=on（按钮显示 ⚠️ Take action）", ta && ta.q.source === undefined && ta.q.want === "on", JSON.stringify(ta?.q));

  // ── 新消息提示条 ──
  await ctl({ newMsg: true });
  await evaluate("$btn('↻ Refresh').click();");
  await waitFor("document.body.textContent.includes('New messages')");
  check("重拉后消息数变多：提示条列出那一单", await evaluate("return [...document.querySelectorAll('[role=status] button')].some(b => b.textContent === 'T03');"));
  await ctl({ newMsg: false });

  // ── 群发 ──
  await evaluate("$btn('📣 Broadcast').click();");
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Step 2')`);
  await evaluate(`[...${dialog}.querySelectorAll('label')].find(l => l.textContent.trim() === 'AC-U')?.querySelector('input').click();`);
  await sleep(200);
  check("群发：人群是 General / MTLV（不是 All / Pending / Confirmed），AC-U General 2、MTLV 1", await evaluate(`const t = ${dialog}.textContent; return t.includes('General') && t.includes('MTLV eligible guests only') && !t.includes('Confirmed') && /General.*2 guests/.test(t) && /MTLV eligible guests only.*1 guests/.test(t);`), await evaluate(`return ${dialog}.textContent;`));
  await evaluate(`[...${dialog}.querySelectorAll('input[type=radio]')].find(r => r.value === 'mtlv').click();`);
  await pick(`${dialog}.querySelector('select, [data-select-menu]')`, "t1");
  await evaluate(`$btn('📣 Send', ${dialog})?.click() ?? [...${dialog}.querySelectorAll('button')].find(b => b.textContent.includes('Send')).click();`);
  // G62：确认框要等查重（/booking-notes/broadcast/check）回来才出现。
  await waitFor(`$btn('Yes, send now', ${dialog})`);
  if (await evaluate(`return [...${dialog}.querySelectorAll('button')].some(b => /^Send to|Yes, send|Confirm/.test(b.textContent.trim()));`)) {
    await evaluate(`[...${dialog}.querySelectorAll('button')].find(b => /^Send to|Yes, send|Confirm/.test(b.textContent.trim())).click();`);
  }
  before = (await mockLog()).length;
  const bc = (await waitReq(0, (e) => e.path === "/booking-notes/broadcast/send"))[0]?.body;
  check("群发请求：module tour、group_filter mtlv、只发 T01、产品名 AC-U", bc?.module === "tour" && bc?.group_filter === "mtlv" && bc?.recipients.map((r) => r.order_number).join(",") === "T01" && bc?.product_label === "AC-U", JSON.stringify(bc && { m: bc.module, g: bc.group_filter, r: bc.recipients.map((r) => r.order_number), p: bc.product_label }));
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Broadcast sent')`);
  await evaluate(`$btn('Done', ${dialog}).click();`);
  await sleep(200);

  // ── 群发「By pickup location」（后端 2026-10-09 `a5b3bfd`）──
  await waitFor(`!${dialog}`);
  await evaluate("$btn('📣 Broadcast').click();");
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Step 2')`);
  const modeRadio = (v) => `${dialog}.querySelector('input[name=broadcast-mode][value=${v}]')`;
  check("群发 Step 1：Select recipients，By tour / By pickup location，默认 By tour", await evaluate(`return ${dialog}.textContent.includes('Step 1 — Select recipients') && ${modeRadio("tour")}.checked && !${modeRadio("pickup")}.checked && !${dialog}.querySelector('[data-pickup-checks]');`));
  await evaluate(`${modeRadio("pickup")}.click();`);
  await waitFor(`${dialog}.querySelector('[data-pickup-checks]')`);
  const pk = (n) => `${dialog}.querySelector('[data-pickup="${n}"]')`;
  check("按接站点分组：对上 Settings 的按站点名排序，同一家的不同写法合并、写 Also written as", await evaluate(`const names = [...${dialog}.querySelectorAll('[data-pickup-checks] > div:nth-child(2) [data-pickup]')].map(l => l.getAttribute('data-pickup')).join('|'); const m = ${pk("MGM Grand")}.textContent; return names === 'MGM Grand|Treasure Island' && m.includes('3 guest(s) · AC-U') && m.includes('Also written as: MGM, MGM Grand Hotel') && !${pk("Treasure Island")}.textContent.includes('Also written as');`), await evaluate(`return ${dialog}.querySelector('[data-pickup-checks]').textContent;`));
  check("对不上的列在 Not found in Settings → Pickup Locations 下；没填的归 (no pickup location on file)", await evaluate(`const u = ${dialog}.querySelector('[data-pickup-unknown]'); return !!u && u.textContent.includes('Not found in Settings → Pickup Locations') && [...u.querySelectorAll('[data-pickup]')].map(l => l.getAttribute('data-pickup')).join('|') === '(no pickup location on file)|Somewhere Odd';`), await evaluate(`return ${dialog}.querySelector('[data-pickup-unknown]')?.textContent;`));
  await pick(`${dialog}.querySelector('select, [data-select-menu]')`, "t1");
  await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
  await sleep(150);
  check("没选站点就发：Please select at least one pickup location.", await evaluate(`return ${dialog}.querySelector('[role=alert]')?.textContent.includes('Please select at least one pickup location.');`));
  await evaluate(`${pk("MGM Grand")}.querySelector('input').click();`);
  await evaluate(`${pk("Somewhere Odd")}.querySelector('input').click();`);
  await waitFor(`${dialog}.textContent.includes('4 recipient(s)')`);
  check("选两个站点：4 人，名单上每人写哪个团、几点接", await evaluate(`const t = ${dialog}.querySelector('[data-recipient-list]').textContent; return t.includes('ZZ One') && t.includes('Upper Antelope Canyon Bus Tour · 6:30 AM') && t.includes('ZZ Four') && !t.includes('ZZ Three');`), await evaluate(`return ${dialog}.querySelector('[data-recipient-list]').textContent;`));
  before = (await mockLog()).length;
  await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
  await waitFor(`$btn('Yes, send now', ${dialog})`);
  await evaluate(`$btn('Yes, send now', ${dialog}).click();`);
  const bcp = (await waitReq(before, (e) => e.path === "/booking-notes/broadcast/send"))[0]?.body;
  check("按接站点发：group_filter pickup、产品名存站点名、只发所选站点的客人", bcp?.group_filter === "pickup" && bcp?.product_label === "MGM Grand, Somewhere Odd" && bcp?.recipients.map((r) => r.order_number).sort().join(",") === "T01,T02,T04,T06", JSON.stringify(bcp && { g: bcp.group_filter, p: bcp.product_label, r: bcp.recipients.map((r) => r.order_number) }));
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Broadcast sent')`);
  await evaluate(`$btn('Done', ${dialog}).click();`);
  await waitFor(`!${dialog}`);
  await evaluate("$btn('📣 Broadcast').click();");
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Step 2')`);
  check("再打开：回到 By tour（不记上一次用的方式）", await evaluate(`return ${modeRadio("tour")}.checked && !${dialog}.querySelector('[data-pickup-checks]');`));
  // ── Broadcast 订单行标签（Annie 2026-11-17「按tour选的时候，每个订单带上它的pick up location，选loction的订单带上tour的名字」，1A / 2A / 3A）──
  {
    const lbl = (name) => `[...${dialog}.querySelectorAll('[data-recipient-list] label')].find(l => l.textContent.includes('${name}'))?.querySelector('[data-recipient-label]')`;
    const tourBtn = (t) => `[...${dialog}.querySelectorAll('label')].find(l => l.textContent.trim() === '${t}').querySelector('input').click();`;
    await evaluate(tourBtn("AC-U"));
    await evaluate(tourBtn("West"));
    await waitFor(`${dialog}.querySelector('[data-recipient-label]')`, 3000);
    const got = await evaluate(`return [...${dialog}.querySelectorAll('[data-recipient-list] label')].map(l => l.textContent).join(' | ');`);
    check("By tour：每行写接站点 · 接客时间（对上 Settings 的写站点名）", await evaluate(`return ${lbl("ZZ One")}?.textContent === 'MGM Grand · 6:30 AM' && ${lbl("ZZ One")}.dataset.recipientLabel === 'pickup';`), got);
    check("By tour：对不上 Settings 的写客人原文", await evaluate(`return ${lbl("ZZ Four")}?.textContent === 'Somewhere Odd · 6:30 AM';`), got);
    check("By tour：没填接站点 ⇒ 灰色斜体 No pickup on file", await evaluate(`const e = ${lbl("ZZ Five")}; return e?.textContent === 'No pickup on file' && e.classList.contains('italic');`), got);
    check("How to use：Broadcast 那条最后写名单每行带接站点 / 团名", await evaluate("return document.body.textContent.includes('Each guest in the list shows their pickup location and time when you pick by tour, and their tour and pickup time when you pick by pickup location.');"));
    check("标签排在名字后、电话 / 邮箱前", await evaluate(`const e = ${lbl("ZZ One")}; return e.previousElementSibling.textContent === 'ZZ One' && e.nextElementSibling.textContent === '+15550000000';`));
  }
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await sleep(200);
  // By pickup location：shuttle 写产品名（没有就写代码），没设团写 No tour set。
  await ctl({ shuttle: true, noTourRow: true });
  await evaluate("$btn('↻ Refresh').click();");
  await sleep(800);
  await waitFor(`!${dialog}`);
  await evaluate("$btn('📣 Broadcast').click();");
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Step 2')`);
  await evaluate(`${modeRadio("pickup")}.click();`);
  await waitFor(`${dialog}.querySelector('[data-pickup-checks]')`);
  await evaluate(`${pk("MGM Grand")}.querySelector('input').click();`);
  await waitFor(`${dialog}.querySelector('[data-recipient-label]')`, 3000);
  {
    const lbl = (name) => `[...${dialog}.querySelectorAll('[data-recipient-list] label')].find(l => l.textContent.includes('${name}'))?.querySelector('[data-recipient-label]')`;
    const got = await evaluate(`return [...${dialog}.querySelectorAll('[data-recipient-list] label')].map(l => l.textContent).join(' | ');`);
    check("By pickup location：shuttle 写产品名 · 时间，没产品名写代码", await evaluate(`return ${lbl("ZZ Shuttle A")}?.textContent === 'One-way Shuttle: Las Vegas to Page · 6:30 AM' && ${lbl("ZZ Shuttle B")}?.textContent === 'BCRT · 6:30 AM' && ${lbl("ZZ Shuttle A")}.dataset.recipientLabel === 'tour';`), got);
    check("By pickup location：没设团 ⇒ 灰色斜体 No tour set", await evaluate(`const e = ${lbl("ZZ No Tour")}; return e?.textContent === 'No tour set' && e.classList.contains('italic');`), got);
  }
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await sleep(200);
  await ctl({ shuttle: false, noTourRow: false });
  await evaluate("$btn('↻ Refresh').click();");
  await sleep(800);

  // ── 短信 300 字 / 特殊字符（Annie 2026-10-15）：客人名字里的特殊字符不算，staff 写的（含签名）才算 ──
  await ctl({ specialName: true });
  await evaluate("$btn('↻ Refresh').click();");
  await sleep(800);
  await waitFor(`!${dialog}`);
  await evaluate("$btn('📣 Broadcast').click();");
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Step 2')`);
  await evaluate(`[...${dialog}.querySelectorAll('label')].find(l => l.textContent.trim() === 'AC-U').querySelector('input').click();`);
  await waitFor(`${dialog}.textContent.includes('2 recipient(s)')`);
  await pick(`${dialog}.querySelector('select, [data-select-menu]')`, "t1");
  await waitFor(`${dialog}.querySelector('textarea').value !== ''`);
  {
    const counter = () => evaluate(`const p = ${dialog}.querySelector('[data-sms-count]'); return p ? { text: p.textContent.trim(), red: p.className.includes('c0392b') } : null;`);
    // 12-10 群发分开写：只改 SMS 框（模板已经填了 Email 框）。
    const setBody = async (v) => { await evaluate(`$setValue(${dialog}.querySelector('[aria-label="SMS text"]'), ${JSON.stringify(v)});`); await sleep(100); };
    const sendOff = () => evaluate(`return $btn('📣 Send broadcast', ${dialog}).disabled;`);
    const BOTH_ON = JSON.stringify({ Both: "on", "SMS only": "off", "Email only": "off" });
    const chan = () => evaluate(`return Object.fromEntries([...${dialog}.querySelectorAll('button[aria-pressed]')].filter(b => ['Both', 'SMS only', 'Email only'].includes(b.textContent.trim())).map(b => [b.textContent.trim(), (b.getAttribute('aria-pressed') === 'true' ? 'on' : 'off') + (b.disabled ? ',disabled' : '')]));`);
    const problem = () => evaluate(`const b = ${dialog}.querySelector('[data-sms-problem]'); return b ? { text: b.textContent, marks: [...b.querySelectorAll('[data-sms-bad-char]')].map(m => m.textContent), why: [...b.querySelectorAll('[data-sms-why-line]')].map(l => l.textContent.trim()), replace: !!b.querySelector('[data-sms-replace]') } : null;`);
    // 规则照后端 sms.py（ae 2026-11-18）：每条短信前面加 "Hi 名字, "，按最长那位算；两段 = 纯 GSM 306 / 有 > U+00FF 的字 134。
    // "Hi Joaquín, " 12 + 模板 "Hi Joaquín, weather on " 23 + 日期 + "." 1 + 签名（换行 + - NPE）6
    const dateLen = new Date(`${D}T12:00:00`).toLocaleString("en-US", { month: "long" }).length + 9;
    let ctr = await counter();
    check("群发：客人名字 Joaquín 里的 í（≤ U+00FF）不算坏字、不红；字数含开头 \"Hi Joaquín, \"、按最长名字算、上限 306", ctr && ctr.text === `${42 + dateLen} / 306 chars` && !ctr.red, JSON.stringify(ctr));
    await setBody("Hi {first_name}, " + "x".repeat(276));
    ctr = await counter();
    check("群发：\"Hi Joaquín, \" + 正文 + 签名 = 306：不红、三个渠道都能选、没有原因块", ctr && ctr.text === "306 / 306 chars" && !ctr.red && JSON.stringify(await chan()) === JSON.stringify({ Both: "on", "SMS only": "off", "Email only": "off" }) && !(await problem()), JSON.stringify({ ctr, ch: await chan() }));
    await setBody("Hi {first_name}, " + "x".repeat(277));
    ctr = await counter();
    let ch = await chan();
    let pb = await problem();
    check("SMS 超两段 群发 307：计数红 307 / 306 chars；不自动换渠道（Both 照旧、键不灰）、Send 灰", ctr && ctr.text === "307 / 306 chars" && ctr.red &&
      JSON.stringify(ch) === BOTH_ON && (await sendOff()), JSON.stringify({ ctr, ch }));
    check("群发 307：原因块写 Too long for SMS: 307 / 306 characters (1 over, counting the \"Hi (name),\" greeting, the signature and the longest guest name)…",
      pb && pb.text.includes("Too long for SMS: 307 / 306 characters (1 over, counting the \"Hi (name),\" greeting, the signature and the longest guest name). An SMS can be at most 306 characters (2 text messages); longer ones are cut off or not delivered. Shorten the SMS text, or choose Email only.") && pb.marks.length === 0, JSON.stringify(pb));
    await setBody("Hi {first_name}, the bus is “late” — sorry…");
    ctr = await counter();
    check("弯引号 / 长破折号 / 省略号：后端自动换成普通字符，不算坏字、不红、Send 能按；… 按换完的 ... 算字数",
      ctr && !ctr.red && !(await problem()) && JSON.stringify(await chan()) === BOTH_ON && !(await sendOff()) &&
      ctr.text === `${12 + "Hi Joaquín, the bus is \"late\" - sorry...".length + 6} / 306 chars`, JSON.stringify({ ctr, ch: await chan() }));
    await setBody("Hi {first_name}, Δ ok");
    ctr = await counter();
    check("staff 写的 Δ（GSM 希腊字母、> U+00FF）：不算坏字，但上限变 134", ctr && !ctr.red && /^\d+ \/ 134 chars$/.test(ctr.text) && !(await problem()), JSON.stringify(ctr));
    await setBody("Hi {first_name}, Δ " + "x".repeat(103));
    pb = await problem();
    check("Δ 135 字：超两段，原因写 This message has Δ, so an SMS can be at most 134 characters (2 text messages)",
      pb && pb.text.includes("Too long for SMS: 135 / 134 characters (1 over,") && pb.text.includes("This message has Δ, so an SMS can be at most 134 characters (2 text messages); longer ones are cut off or not delivered."), JSON.stringify(pb));
    await setBody("Price 5 € {x} ^ ok");
    pb = await problem();
    check("€ { } ^（GSM 扩展表）算坏字：标红、原因 is a character SMS can't send. Remove it.、没有 Replace",
      pb && JSON.stringify(pb.marks) === JSON.stringify(["€", "{", "}", "^"]) && pb.why.includes("€ is a character SMS can't send. Remove it.") && pb.why.includes("{ is a character SMS can't send. Remove it.") && !pb.replace, JSON.stringify(pb));
    await setBody("Hi {first_name}, see you on {tour_date}. Gracias, adiós");
    ctr = await counter();
    pb = await problem();
    check("群发：一模一样的 {first_name} {tour_date} 不标红；staff 写的 ó 才算坏字（不标名字里的 í）", ctr && ctr.red && pb && JSON.stringify(pb.marks) === JSON.stringify(["ó"]), JSON.stringify({ ctr, pb }));
    check("群发坏字：第一句 SMS can't send 1 character in this message (marked in red below)…、原因 ó is a letter with an accent SMS can't send. Use o instead.、有 Replace、不写 Too long",
      pb && pb.text.includes("SMS can't send 1 character in this message (marked in red below). Fix them in the SMS text, or choose Email only.") &&
      JSON.stringify(pb.why) === JSON.stringify(["ó is a letter with an accent SMS can't send. Use o instead."]) && pb.replace && !pb.text.includes("Too long"), JSON.stringify(pb));
    check("群发坏字：不自动换渠道、Send 灰、SMS 框红框", JSON.stringify(await chan()) === BOTH_ON && (await sendOff()) && (await evaluate(`return ${dialog}.querySelector('[aria-label="SMS text"]').className.includes('dc2626');`)), JSON.stringify(await chan()));
    // 自己选 Email only ⇒ SMS 框收起、Send 能按、直接进确认（不问 Yes / No）；再选回 Both，SMS 框原文还在
    await evaluate(`[...${dialog}.querySelectorAll('button[aria-pressed]')].find(b => b.textContent.trim() === 'Email only').click();`);
    await sleep(100);
    before = (await mockLog()).length;
    await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
    await waitFor(`$btn('Yes, send now', ${dialog})`);
    check("群发坏字 → 选 Email only：Send 不问 Yes / No，直接进确认（没有 data-too-long、No, edit the message）",
      await evaluate(`return !${dialog}.querySelector('[data-too-long]') && !$btn('No, edit the message', ${dialog}) && ${dialog}.textContent.includes('Send this message to');`));
    await evaluate(`$btn('Back', ${dialog}).click();`);
    await sleep(100);
    await evaluate(`[...${dialog}.querySelectorAll('button[aria-pressed]')].find(b => b.textContent.trim() === 'Both').click();`);
    await sleep(100);
    await evaluate(`${dialog}.querySelector('[data-sms-replace]').click();`);
    await sleep(150);
    ctr = await counter();
    check("Replace with plain characters：ó 换成 o、计数不红、原因块收起", (await evaluate(`return ${dialog}.querySelector('[aria-label="SMS text"]').value;`)) === "Hi {first_name}, see you on {tour_date}. Gracias, adios" && ctr && !ctr.red && !(await problem()), JSON.stringify(ctr));
    check("回到限内：Both 照旧、Send 能按", JSON.stringify(await chan()) === BOTH_ON && !(await sendOff()), JSON.stringify(await chan()));
    await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
    await waitFor(`$btn('Yes, send now', ${dialog})`);
    check("群发：名字里有 í、正文普通字符、Both ⇒ 直接进确认（照发 SMS）", await evaluate(`return !${dialog}.querySelector('[data-sms-problem]') && ${dialog}.textContent.includes('Send this message to') && /SMS/.test(${dialog}.textContent);`));
    await evaluate(`$btn('Back', ${dialog}).click();`);
    await sleep(100);
    // 客人名字带 Ł（> U+00FF）⇒ 这位的短信按 UCS-2 算，上限 134（后端 sms_segments 看最终文字）
    await evaluate(`$btn('Cancel', ${dialog}).click();`);
    await waitFor(`!${dialog}`);
    await ctl({ specialName: false, wideName: true });
    await evaluate("$btn('↻ Refresh').click();");
    await sleep(800);
    await evaluate("$btn('📣 Broadcast').click();");
    await waitFor(`${dialog} && ${dialog}.textContent.includes('Step 2')`);
    await evaluate(`[...${dialog}.querySelectorAll('label')].find(l => l.textContent.trim() === 'AC-U').querySelector('input').click();`);
    await waitFor(`${dialog}.textContent.includes('2 recipient(s)')`);
    // "Hi Łukasz, " 11 + 正文 + 签名 6：正文 117 = 134
    await setBody("x".repeat(117));
    ctr = await counter();
    check("名字带 Ł：上限变 134、134 / 134 不红", ctr && ctr.text === "134 / 134 chars" && !ctr.red && !(await problem()), JSON.stringify(ctr));
    await setBody("x".repeat(118));
    ctr = await counter();
    pb = await problem();
    check("名字带 Ł：135 / 134 变红、SMS 灰掉，原因写 A guest name has Ł, so an SMS can be at most 134 characters",
      ctr && ctr.text === "135 / 134 chars" && ctr.red && pb && pb.text.includes("A guest name has Ł, so an SMS can be at most 134 characters (2 text messages)") &&
      JSON.stringify(await chan()) === BOTH_ON && (await sendOff()), JSON.stringify({ ctr, pb }));

    await ctl({ wideName: false, specialName: true });
  }
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await waitFor(`!${dialog}`);
  await ctl({ specialName: false });
  await evaluate("$btn('↻ Refresh').click();");
  await sleep(800);

  // ── regress fix 4：群发弹窗开着时表格重拉多了 T07，发出去的仍是打开时看到的那些人 ──
  await waitFor(`!${dialog}`);
  await evaluate("$btn('📣 Broadcast').click();");
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Step 2')`);
  await evaluate(`[...${dialog}.querySelectorAll('label')].find(l => l.textContent.trim() === 'AC-U').querySelector('input').click();`);
  await waitFor(`${dialog}.textContent.includes('2 recipient(s)')`);
  await ctl({ extraRow: true });
  await evaluate("$btn('↻ Refresh').click();");
  await waitFor("!!document.querySelector('tr[data-id=\"7\"]')");
  check("（前提）弹窗开着时表格已重拉出 T07", await evaluate("return !!document.querySelector('tr[data-id=\"7\"]');"));
  check("群发弹窗用打开时的名单：仍是 2 人、没有 ZZ Seven", await evaluate(`const t = ${dialog}.textContent; return t.includes('2 recipient(s)') && !t.includes('ZZ Seven');`), await evaluate(`return ${dialog}.textContent.slice(-300);`));
  await pick(`${dialog}.querySelector('select, [data-select-menu]')`, "t1");
  before = (await mockLog()).length;
  await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
  await waitFor(`$btn('Yes, send now', ${dialog})`);
  await evaluate(`$btn('Yes, send now', ${dialog}).click();`);
  const bc4 = (await waitReq(before, (e) => e.path === "/booking-notes/broadcast/send"))[0]?.body;
  check("群发只发确认时看到的人：T01、T05，不含 T07", bc4?.recipients.map((r) => r.order_number).sort().join(",") === "T01,T05", JSON.stringify(bc4?.recipients.map((r) => r.order_number)));
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Broadcast sent')`);
  await evaluate(`$btn('Done', ${dialog}).click();`);
  await waitFor(`!${dialog}`);
  await ctl({ extraRow: false });
  await evaluate("$btn('↻ Refresh').click();");
  await waitFor("!document.querySelector('tr[data-id=\"7\"]') && !!document.querySelector('tr[data-id=\"1\"]')");

  // ── G189：shuttle 单（Annie 2026-10-26 preview 第 3 版「动手」第 2 题 A）──
  await ctl({ shuttle: true });
  await evaluate("$btn('↻ Refresh').click();");
  await waitFor("!!document.querySelector('tr[data-id=\"8\"]')");
  check("G189 团型按钮：所有 shuttle 单合成最后一颗 Shuttle", await evaluate("const b = [...document.querySelectorAll('[aria-label=\"Filter by tour\"] button')].map(b => b.textContent); return b[b.length - 1] === 'Shuttle1/2' && !b.some(t => t.startsWith('shuttle:'));"), await evaluate("return [...document.querySelectorAll('[aria-label=\"Filter by tour\"] button')].map(b => b.textContent).join('|');"));
  check("G189 Tour 列：橙色 Shuttle 标签 + 产品名；没有产品名写产品代码", await evaluate(`return ${cell(8, "tour")}.textContent === 'ShuttleOne-way Shuttle: Las Vegas to Page' && ${cell(9, "tour")}.textContent === 'ShuttleBCRT' && !!${cell(8, "tour")}.querySelector('[data-shuttle-tour]');`), await evaluate(`return ${cell(8, "tour")}?.textContent + ' / ' + ${cell(9, "tour")}?.textContent;`));
  check("G189 shuttle 行的午餐 / MTLV 空着（不写 —、没有按钮）", await evaluate(`return ['turkey', 'veggie', 'mtlv'].every(c => { const td = ${tr(8)}.querySelector('td[data-c="' + c + '"]'); return !td || td.textContent.trim() === ''; });`), await evaluate(`return ['turkey', 'veggie', 'mtlv'].map(c => ${tr(8)}.querySelector('td[data-c="' + c + '"]')?.textContent).join('|');`));
  await evaluate("[...document.querySelectorAll('[aria-label=\"Filter by tour\"] button')].find(b => b.textContent.startsWith('Shuttle')).click();");
  await waitFor("!document.querySelector('tr[data-id=\"1\"]')");
  check("G189 点 Shuttle：只剩两张 shuttle 单", await evaluate("return [...document.querySelectorAll('tbody tr[data-id]')].map(t => t.dataset.id).sort().join(',') === '8,9';"), await evaluate("return [...document.querySelectorAll('tbody tr[data-id]')].map(t => t.dataset.id).join(',');"));
  await evaluate("[...document.querySelectorAll('[aria-label=\"Filter by tour\"] button')].find(b => b.textContent.startsWith('All')).click();");
  await ctl({ shuttle: false });
  await evaluate("$btn('↻ Refresh').click();");
  await waitFor("!document.querySelector('tr[data-id=\"8\"]') && !!document.querySelector('tr[data-id=\"1\"]')");

  // ── G62：同一团期已经收过一模一样消息的默认跳过，勾 Send anyway 才再发（Tracking / Manifests 互认）──
  // AC-U General = T01（ZZ One）、T05（ZZ Five）。
  const openAcu = async () => {
    await waitFor(`!${dialog}`);
    await evaluate("$btn('📣 Broadcast').click();");
    await waitFor(`${dialog} && ${dialog}.textContent.includes('Step 2')`);
    await evaluate(`[...${dialog}.querySelectorAll('label')].find(l => l.textContent.trim() === 'AC-U').querySelector('input').click();`);
    await waitFor(`${dialog}.textContent.includes('2 recipient(s)')`);
    // 模板是弹窗打开时才拉的：等选项到了、下拉能用再选（不等的话有时选不上，正文空着 ⇒「Please enter a message.」）。
    await waitFor(`${dialog}.querySelector('select option[value="t1"]') && !${dialog}.querySelector('select, [data-select-menu]').disabled`);
    await pick(`${dialog}.querySelector('select, [data-select-menu]')`, "t1");
    await waitFor(`${dialog}.querySelector('textarea').value.startsWith('Hi {first_name}')`);
  };
  const already = `${dialog}.querySelector('[data-broadcast-already]')`;
  const anyAll = `[...${dialog}.querySelectorAll('[data-broadcast-already] label')].find(l => l.textContent.trim() === 'Send anyway (all)')?.querySelector('input')`;
  const yesBtn = `$btn('Yes, send now', ${dialog})`;
  await ctl({ bcAlready: ["T05"] });
  await openAcu();
  before = (await mockLog()).length;
  await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
  await waitFor(already);
  const ck = (await since(before, (e) => e.path === "/booking-notes/broadcast/check"))[0]?.body;
  check("G62 发之前先 POST /booking-notes/broadcast/check：团期、带签名的正文、勾的单号；还没发", ck?.tour_date === D && ck?.message_body === "Hi {first_name}, weather on {tour_date}.\n- NPE" && (ck?.order_numbers ?? []).slice().sort().join(",") === "T01,T05" && (await since(before, (e) => e.path === "/booking-notes/broadcast/send")).length === 0, JSON.stringify(ck));
  check("G62 确认框：Send this message to 1 guest(s) now?；写 1 already got …；T05 一行写名字、Sent by veronica on Oct 9, 3:00 PM、Send anyway 不勾", await evaluate(`const t = ${dialog}.textContent; const r = ${dialog}.querySelector('label[data-already="T05"]'); return t.includes('Send this message to 1 guest(s) now?') && ${already}.textContent.includes('1 already got the same text for this tour date. What they already got is skipped unless you tick Send anyway. Anything they have not got still goes out.') && ${dialog}.querySelectorAll('label[data-already]').length === 1 && r.textContent.includes('ZZ Five') && r.textContent.includes('Sent by veronica on Oct 9, 3:00 PM') && !r.querySelector('input[data-anyway="T05"]').checked && !${anyAll}.checked && /(^|[^0-9])1 SMS/.test(t) && !${yesBtn}.disabled;`), await evaluate(`return ${dialog}.textContent.slice(-500);`));
  await evaluate(`${dialog}.querySelector('input[data-anyway="T05"]').click();`);
  check("G62 勾 T05 的 Send anyway：变 2 guest(s)、Send anyway (all) 跟着勾上", await evaluate(`return ${dialog}.textContent.includes('Send this message to 2 guest(s) now?') && /(^|[^0-9])2 SMS/.test(${dialog}.textContent) && ${anyAll}.checked;`));
  before = (await mockLog()).length;
  await evaluate(`${yesBtn}.click();`);
  await waitFor(`${dialog}.textContent.includes('Broadcast sent')`);
  let bs = (await since(before, (e) => e.path === "/booking-notes/broadcast/send"))[0]?.body;
  check("G62 Send anyway 的请求：send_anyway [T05]、preview_at = check 回的 checked_at、发 T01 + T05", JSON.stringify(bs?.send_anyway) === '["T05"]' && bs?.preview_at === "2026-10-10T16:00:00+00:00" && bs?.recipients.map((r) => r.order_number).sort().join(",") === "T01,T05", JSON.stringify(bs && { a: bs.send_anyway, p: bs.preview_at }));
  check("G62 Send anyway 发完：Broadcast sent.、没有跳过那一行", await evaluate(`return ${dialog}.textContent.includes('Broadcast sent.') && !${dialog}.querySelector('[data-broadcast-skipped]');`));
  await evaluate(`$btn('Done', ${dialog}).click();`);
  // 不勾 Send anyway：服务端跳过 T05
  await openAcu();
  await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
  await waitFor(already);
  before = (await mockLog()).length;
  await evaluate(`${yesBtn}.click();`);
  await waitFor(`${dialog}.querySelector('[data-broadcast-skipped]')`);
  bs = (await since(before, (e) => e.path === "/booking-notes/broadcast/send"))[0]?.body;
  check("G62 不勾 Send anyway：请求不带 send_anyway / preview_at；结果 Broadcast sent.、写 Skipped 1 (already got this message): T05.", !("send_anyway" in (bs ?? {})) && !("preview_at" in (bs ?? {})) && (await evaluate(`return ${dialog}.textContent.includes('Broadcast sent.') && ${dialog}.querySelector('p[data-broadcast-skipped]').textContent === 'Skipped 1 (already got this message): T05.';`)), JSON.stringify(bs && Object.keys(bs)));
  await evaluate(`$btn('Done', ${dialog}).click();`);
  // 全都收过：写 Everyone already got…、Yes 灰掉；Send anyway (all) 勾上就能发
  await ctl({ bcAlready: ["T01", "T05"] });
  await openAcu();
  await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
  await waitFor(already);
  check("G62 全都收过：写 Everyone already got this message. Tick Send anyway to send it again.、Yes, send now 灰掉、不写 will go out", await evaluate(`const t = ${dialog}.textContent; return t.includes('Everyone already got this message. Tick Send anyway to send it again.') && ${dialog}.querySelectorAll('label[data-already]').length === 2 && ${yesBtn}.disabled && !t.includes('will go out');`), await evaluate(`return ${dialog}.textContent.slice(-500);`));
  await evaluate(`${anyAll}.click();`);
  check("G62 Send anyway (all)：两位都勾上、Send this message to 2 guest(s) now?、Yes 能点", await evaluate(`return [...${dialog}.querySelectorAll('input[data-anyway]')].every(c => c.checked) && ${dialog}.textContent.includes('Send this message to 2 guest(s) now?') && !${yesBtn}.disabled;`));
  await evaluate(`${anyAll}.click();`);
  check("G62 Send anyway (all) 取消：都不勾、Yes 又灰掉", await evaluate(`return [...${dialog}.querySelectorAll('input[data-anyway]')].every(c => !c.checked) && ${yesBtn}.disabled;`));
  await evaluate(`$btn('Back', ${dialog}).click();`);
  // 查重之后别人抢先发了：服务端全跳过 ⇒ broadcast_id null ⇒ Nothing was sent
  await ctl({ bcAlready: [], bcRace: ["T01", "T05"] });
  await waitFor(`$btn('📣 Send broadcast', ${dialog})`);
  await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
  await waitFor(`${yesBtn} && !${yesBtn}.disabled`);
  check("G62 没人收过：确认框里没有已收过的名单", await evaluate(`return !${already} && ${dialog}.textContent.includes('Send this message to 2 guest(s) now?');`));
  await evaluate(`${yesBtn}.click();`);
  await waitFor(`${dialog}.querySelector('[data-broadcast-skipped]')`);
  check("G62 服务端全跳过（broadcast_id null）：Nothing was sent: everyone already got this message.、列出跳过的两单", await evaluate(`const t = ${dialog}.textContent; return t.includes('Nothing was sent: everyone already got this message.') && !t.includes('Broadcast sent.') && ${dialog}.querySelector('p[data-broadcast-skipped]').textContent === 'Skipped 2 (already got this message): T01, T05.';`), await evaluate(`return ${dialog}.textContent.slice(0, 400);`));
  await evaluate(`$btn('Done', ${dialog}).click();`);
  // 置顶 109 W3（后端 ceba9aaa）：回包带 sent / failed / no_contact + results ⇒ 按客人写 Sent / Failed / No contact，
  // 发失败的单红字带原因，没地址的灰字；不再写 SMS: x sent, y failed。
  await ctl({ bcRace: [], w3: { T01: "failed", T05: "no_contact" } });
  await openAcu();
  await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
  await waitFor(`${yesBtn} && !${yesBtn}.disabled`);
  await evaluate(`${yesBtn}.click();`);
  await waitFor(`${dialog}.querySelector('[data-broadcast-outcomes]')`);
  check("109 W3 群发结果：一个都没发出 ⇒ 标题「No message went out. See below.」（不说 Broadcast sent.）", await evaluate(`return ${dialog}.textContent.includes('No message went out. See below.') && !${dialog}.textContent.includes('Broadcast sent.');`));
  check("109 W3 群发结果：一行 Sent 0 / Failed 1 / No contact 1（绿 / 红 / 灰），不写 SMS: x sent", await evaluate(`const s = [...${dialog}.querySelectorAll('[data-broadcast-outcomes] span')].map(x => x.textContent + '|' + x.className); return s.length === 3 && s[0].startsWith('Sent 0|') && s[0].includes('#3B6D11') && s[1].startsWith('Failed 1|') && s[1].includes('#A32D2D') && s[2].startsWith('No contact 1|') && s[2].includes('#6B6B6B') && !${dialog}.textContent.includes('SMS: ');`), await evaluate(`return ${dialog}.textContent.slice(0, 400);`));
  check("109 W3 群发结果：T01 红字「Failed: T01 (ZZ One) — SMS Failed: Invalid phone」；T05 灰字 No contact；T01 没邮箱灰字 No email", await evaluate(`const f = ${dialog}.querySelector('[data-broadcast-failed="T01"]'); const n = ${dialog}.querySelector('[data-broadcast-no-contact]'); return !!f && f.textContent === 'Failed: T01 (ZZ One) — SMS Failed: Invalid phone' && f.className.includes('#A32D2D') && !!n && n.textContent === 'No contact (no phone number or email): T05 (ZZ Five).' && n.className.includes('#6B6B6B') && ${dialog}.querySelector('[data-broadcast-no-email]')?.textContent === 'No email: T01 (ZZ One).';`), await evaluate(`return ${dialog}.textContent.slice(0, 500);`));
  await evaluate(`$btn('Done', ${dialog}).click();`);
  await ctl({ w3: {} });
  await openAcu();
  await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
  await waitFor(`${yesBtn} && !${yesBtn}.disabled`);
  await evaluate(`${yesBtn}.click();`);
  await waitFor(`${dialog}.querySelector('[data-broadcast-outcomes]')`);
  check("109 W3 群发都发出：Sent 2 / Failed 0 / No contact 0，没有红字 / 灰字名单", await evaluate(`const t = ${dialog}.querySelector('[data-broadcast-outcomes]').textContent; return t === 'Sent 2Failed 0No contact 0' && !${dialog}.querySelector('[data-broadcast-failed],[data-broadcast-no-contact],[data-broadcast-no-number]') && ${dialog}.textContent.includes('Broadcast sent.');`), await evaluate(`return ${dialog}.textContent.slice(0, 300);`));
  await evaluate(`$btn('Done', ${dialog}).click();`);
  await ctl({ w3: null });
  // 409：同一团期别人正在群发，什么都没发 ⇒ 回到编辑、写原因
  await ctl({ bcRace: [], bcBusy: true });
  await openAcu();
  await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
  await waitFor(`${yesBtn} && !${yesBtn}.disabled`);
  before = (await mockLog()).length;
  await evaluate(`${yesBtn}.click();`);
  await waitFor(`${dialog}.querySelector('[role=alert]')`);
  check("G62 409：回到编辑、写 Nothing was sent: Someone is already sending a message for this day…（不说可能已发）、不重拉群发记录", await evaluate(`const t = ${dialog}.querySelector('[role=alert]').textContent; return t === 'Nothing was sent: Someone is already sending a message for this day. Wait a minute and try again.' && !!$btn('📣 Send broadcast', ${dialog}) && !${dialog}.textContent.includes('Broadcast sent');`) && (await since(before, (e) => e.path === "/api/broadcasting-log")).length === 0, await evaluate(`return ${dialog}.querySelector('[role=alert]')?.textContent;`));
  // 查重出错：留在编辑、写原因、不发
  await ctl({ bcBusy: false, bcCheckFail: 500 });
  before = (await mockLog()).length;
  await evaluate(`$btn('📣 Send broadcast', ${dialog}).click();`);
  await waitFor(`${dialog}.querySelector('[role=alert]')?.textContent.startsWith('Could not check')`);
  check("G62 查重出错：留在编辑、写 Could not check who already got this message: …、不发", (await evaluate(`return ${dialog}.querySelector('[role=alert]').textContent.startsWith('Could not check who already got this message: ') && !${yesBtn};`)) && (await since(before, (e) => e.path === "/booking-notes/broadcast/send")).length === 0, await evaluate(`return ${dialog}.querySelector('[role=alert]')?.textContent;`));
  await ctl({ bcCheckFail: 0 });
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await waitFor(`!${dialog}`);

  // ── ⬆ Upload 藏了（Annie 2026-11-17「把upload隐藏吧」，题 7「所有人都隐藏」）：电脑和手机 ⋯ 里都没有；弹窗代码留着 ──
  check("题 7 A：页面上没有 ⬆ Upload 键", await evaluate("return ![...document.querySelectorAll('button')].some(b => b.textContent.includes('Upload'));"));

  check("4⑤ A：⬇ CSV 链接（原 Download CSV）", (await evaluate("return [...document.querySelectorAll('a')].find(a => a.textContent.trim() === '⬇ CSV').getAttribute('href');")) === `/api/notifications/tour-confirmation/export-csv?date=${D}`);

  // 换日期
  await evaluate("document.querySelector('[aria-label=\"Next day\"]').click();");
  await waitFor("document.body.textContent.includes('No records found')");
  check("› 下一天：地址栏跟着变、没有单写 No records found.", (await evaluate("return location.search;")) === "?date=2026-10-11");

  // ── regress fix 3：Take action 还没写完就换了日期 → 写完重拉的是新日期，旧日期的行不会跑到新日期下 ──
  await evaluate("document.querySelector('[aria-label=\"Previous day\"]').click();");
  await waitFor("location.search === '?date=2026-10-10' && !!document.querySelector('tr[data-id=\"5\"]')");
  await watchFetches();
  await ctl({ slowTake: 1500 });
  before = (await mockLog()).length;
  await evaluate(`[...${cell(5, "whatsapp")}.querySelectorAll('button')].find(b => /Take action|click to undo/.test(b.textContent)).click();`);
  await waitReq(before, (e) => e.path === "/api/bookings/5/take-action");
  await evaluate("document.querySelector('[aria-label=\"Next day\"]').click();");
  await waitFor("location.search === '?date=2026-10-11'");
  // 换日期 1 次 + 写完重拉 1 次，两次 10-11 的请求都回到浏览器。
  await waitFor(`${doneCount("tracking?date=2026-10-11")} >= 2`, 10000);
  await sleep(400); // 等最后一次响应渲染完
  const rq3 = await reloadAfterTake(before);
  check("写完重拉用当前日期（10-11），不是点的时候的 10-10", rq3?.q.date === "2026-10-11", JSON.stringify(rq3));
  check("换日期后表格仍是 No records found.（旧日期的行没回来）", await evaluate("return !document.querySelector('tr[data-id]') && document.body.textContent.includes('No records found');"));
  await ctl({ slowTake: 0 });

  // ── partner 勾了 tour.view + 所有发送类：tracking 页能看、能写内部备注，但没有 📣 Broadcast、对话框没有 Send → / SMS / Email 勾；
  //    发送页整页打不开（Annie 2026-10-27「发送只能是我们内部员工发送」）。──
  await ctl({ partner: true });
  await goto(`${APP}/tour-confirmation/tracking?date=${D}`);
  await waitFor("document.querySelector('tr[data-id=\"2\"]')", 60000);
  await helpers();
  check("partner：tracking 页照常显示", await evaluate("return !document.querySelector('[data-no-access]');"));
  check("partner 勾了 broadcast.send：也没有 📣 Broadcast", await evaluate("return ![...document.querySelectorAll('button')].some((b) => b.textContent.includes('Broadcast') && b.offsetParent !== null);"));
  await evaluate(`${cell(2, "notes")}.querySelector('[role=button]').click();`);
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Hi from guest')`);
  check("partner 勾了 messages.reply：对话格没有 Take action", await evaluate("return ![...document.querySelectorAll('td[data-c=notes] button, td[data-c=whatsapp] button')].some((b) => /Take action|click to undo/.test(b.textContent));"));
  check(
    "partner 勾了 messages.reply：对话框只看往来——没有输入框、Save note、Send →、SMS to guest、Email to guest、Mark as actioned",
    await evaluate(`const t = [...${dialog}.querySelectorAll('button')].map((b) => b.textContent.trim()); return !${dialog}.querySelector('textarea') && !t.some((x) => x.includes('Save note') || x.includes('Send →') || x.includes('Mark as actioned') || x.includes('Actioned by')) && !${dialog}.textContent.includes('SMS to guest') && !${dialog}.textContent.includes('Email to guest');`),
    await evaluate(`return JSON.stringify([...${dialog}.querySelectorAll('button')].map((b) => b.textContent.trim()));`),
  );
  await evaluate(`$btn('×', ${dialog})?.click() ?? document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);
  // 没勾 messages.view（后端 d7 53a1a39d 读对话也按勾）：对话格只写 —，点了不开、不请求 /booking-notes/*。
  await ctl({ partnerCodes: ["tour.view"] });
  await goto(`${APP}/tour-confirmation/tracking?date=${D}`);
  await waitFor("document.querySelector('tr[data-id=\"2\"]')", 60000);
  await helpers();
  before = (await mockLog()).length;
  check("partner 没勾 messages.view：对话格没有预览、不能点开", await evaluate(`return !${cell(2, "notes")}.querySelector('[role=button]') && !${cell(2, "notes")}.querySelector('button');`));
  await evaluate(`${cell(2, "notes")}.click();`);
  await sleep(600);
  check("partner 没勾 messages.view：点了也不开对话框、不请求 /booking-notes/*", await evaluate(`return !${dialog};`) && (await mockLog()).slice(before).every((r) => !r.path.startsWith("/booking-notes")), JSON.stringify((await mockLog()).slice(before).map((r) => r.path)));
  await ctl({ partnerCodes: null });
  before = (await mockLog()).length;
  await goto(`${APP}/tour-confirmation/send`);
  check("partner 勾了 tour.send：发送页写 You don't have access to this page.", await waitFor("document.querySelector('[data-no-access]')", 60000));
  await sleep(500);
  const sendReqs = (await mockLog()).slice(before).filter((r) => !["/api/me", "/api/me/permissions", "/api/settings/dashboard-widgets", "/api/nav-config"].some((g) => r.path === g || r.path.startsWith(`${g}/`)) && !r.path.startsWith("/api/user-prefs/"));
  check("partner：发送页不请求它自己的接口", sendReqs.length === 0, JSON.stringify(sendReqs.map((r) => `${r.method} ${r.path}`)));
  await ctl({ partner: false });

  // dashboard / 发送页链接
  await goto(`${APP}/tour-confirmation/send`);
  await waitFor("[...document.querySelectorAll('a')].some(a => a.textContent === 'View Tracking')");
  check("发送页 View Tracking（已切换）→ ops 新 tracking 页", (await evaluate("return [...document.querySelectorAll('a')].find(a => a.textContent === 'View Tracking').getAttribute('href');")) === "/tour-confirmation/tracking");

  // 401
  // ── 员工也按勾（Annie 2026-10-30 置顶 10c）：没勾 broadcast.send 看不到 📣 Broadcast；Super Admin 一项没勾也有 ──
  for (const [label, opts, canBroadcast] of [
    ["员工只勾 tour.view", { staffPerms: ["tour.view"] }, false],
    ["员工勾 broadcast.send", { staffPerms: ["tour.view", "broadcast.send"] }, true],
    ["Super Admin（一项都没勾）", { staffPerms: null, superAdmin: true }, true],
  ]) {
    await ctl({ staffPerms: null, superAdmin: false, ...opts });
    await open();
    await sleep(800);
    const has = await evaluate("return !!$btn('📣 Broadcast');");
    check(`${label}：${canBroadcast ? "有" : "没有"} 📣 Broadcast`, has === canBroadcast, String(has));
  }
  await ctl({ staffPerms: null, superAdmin: false });
  // ── 题 8：没勾 orders.money_view ⇒ 上传名单里的 Agent 这类列在 ☰ Columns 里不出（mock 照样给 = 旧后端）；勾了 / Super Admin 照旧 ──
  for (const [label, opts, see] of [
    ["员工没勾 orders.money_view", { staffPerms: ["tour.view"] }, false],
    ["员工勾了 orders.money_view", { staffPerms: ["tour.view", "orders.money_view"] }, true],
    ["Super Admin（一项都没勾）", { staffPerms: null, superAdmin: true }, true],
  ]) {
    await ctl({ staffPerms: null, superAdmin: false, ...opts });
    await open();
    await sleep(800);
    await evaluate("$btn('☰ Columns').click();");
    await waitFor(dialog);
    const st = await evaluate(`const d = ${dialog}; return { n: d.querySelectorAll('input[type=checkbox]').length, agent: [...d.querySelectorAll('label')].some(l => l.textContent.trim() === 'Agent'), note: d.textContent.includes('Hotel Note') };`);
    check(`${label}：☰ Columns ${see ? "有" : "没有"}上传列 Agent，Hotel Note 照旧`, st.agent === see && st.note && st.n === 17 + (see ? 3 : 2), JSON.stringify(st));
  }
  await ctl({ staffPerms: null, superAdmin: false });

  // ── G180 Main manifest 同步：灰底版（Annie 2026-11-05「同意全部推荐，动手」，preview Fz4f3awLiNauihh2n655JT）──
  await ctl({ pref: null, sync: false });
  await evaluate("localStorage.removeItem('npe_ops_tour_col_order'); localStorage.removeItem('npe_ops_tour_order_status_after'); localStorage.removeItem('npe_ops_tour_col_vis');");
  await open();
  const oldHeads = await heads();
  const summaryOf = () => evaluate("return document.querySelector('section[aria-label=Summary]').textContent.replace(/\\s+/g, '');");
  const pillsOf = () => evaluate("return [...document.querySelectorAll('[aria-label=\"Filter by tour\"] button')].map(b => b.textContent).join('|');");
  const oldSummary = await summaryOf();
  const oldPills = await pillsOf();
  const oldRecords = await evaluate("return [...document.querySelectorAll('span')].find((e) => /^\\d+ records$/.test(e.textContent))?.textContent;");
  check("G180 旧后端（没有 send_state / order_state）：没有 Order Status 列、没有灰底说明、没有 To notify 卡", !oldHeads.includes("Order Status") && !(await evaluate("return !!document.querySelector('[data-unsent-note]') || !!document.querySelector('tr[data-unsent]');")) && !oldSummary.includes("tonotify"), oldHeads.join("|"));

  await ctl({ sync: true });
  await open();
  await waitFor("document.querySelector('tr[data-id=\"23\"]')");
  const syncHeads = await heads();
  check("G180：Order Status 列紧跟 Order #，其余列顺序不变，没有 Notified 列", syncHeads[0] === "Order #" && syncHeads[1] === "Order Status" && syncHeads.filter((h) => h !== "Order Status").join("|") === oldHeads.join("|") && !syncHeads.some((h) => /Notified/.test(h)), syncHeads.join("|"));
  const ids = await evaluate("return [...document.querySelectorAll('tbody tr[data-id]')].map((r) => r.dataset.id + (r.hasAttribute('data-unsent') ? 'u' : ''));");
  check("G180：没发过的 N201–N203 排在发过的下面（接口里夹在中间），两组里面顺序照旧", ids.slice(-3).join(",") === "21u,22u,23u" && ids.slice(0, -3).every((x) => !x.endsWith("u")), ids.join(","));
  check("G180：灰行整行底色 #e1e4e8，发过的行不是灰的", await evaluate(`return getComputedStyle(${tr(21)}).backgroundColor === 'rgb(225, 228, 232)' && getComputedStyle(${tr(23)}).backgroundColor === 'rgb(225, 228, 232)' && getComputedStyle(${tr(6)}).backgroundColor !== 'rgb(225, 228, 232)';`));
  check("G180：灰行 Status 写「—」、没有下拉；发过的照旧有下拉", await evaluate(`return ${cell(21, "status")}.textContent === '—' && !${cell(21, "status")}.querySelector('select, [data-select-menu]') && !!${cell(6, "status")}.querySelector('select, [data-select-menu]');`));
  check("G180：Order Status 照 order_state 写（灰行也照写）：T02 On hold 橙、T04 Cancelled 红、N203 On hold、N201 Confirmed", await evaluate(`const t = (id) => ${tr("' + id + '")}; const os = (id) => document.querySelector('tr[data-id="' + id + '"] td[data-c="order_status"]'); return os(2).textContent === 'On hold' && getComputedStyle(os(2)).color === 'rgb(180, 83, 9)' && os(4).textContent === 'Cancelled' && getComputedStyle(os(4)).color === 'rgb(185, 28, 28)' && os(23).textContent === 'On hold' && os(21).textContent === 'Confirmed' && os(6).textContent === 'Confirmed';`));
  const syncSummary = await summaryOf();
  check("G180：数字只算发过的（和旧后端一样）+ 灰字 · 3 to notify", syncSummary.replace("·3tonotify", "") === oldSummary && syncSummary.includes("·3tonotify·"), `${oldSummary}  ⇒  ${syncSummary}`);
  check("G180：to notify 是灰字、不是筛选键", await evaluate("const c = document.querySelector('[data-to-notify]'); return c.tagName === 'SPAN' && !c.closest('button') && getComputedStyle(c).color === 'rgb(91, 100, 112)';"));
  check("G180：团胶囊只算发过的（和旧后端一样）", (await pillsOf()) === oldPills, await pillsOf());
  check("G180：records 数含灰行（多 3）", await evaluate("return [...document.querySelectorAll('span')].find((e) => /^\\d+ records$/.test(e.textContent))?.textContent;") === `${Number(oldRecords.split(" ")[0]) + 3} records`);
  check("4⑤ A：灰色图例进工具行「Grey = not sent yet」+ 灰色小方块，全句（题 1 A 原文）停上去看", await evaluate("const n = document.querySelector('[data-unsent-note]'); return n.textContent.trim() === 'Grey = not sent yet' && n.title === 'Grey rows: no confirmation, Last Minute, Shuttle or Broadcast message has been sent yet.' && !!n.closest('[data-tools-row]') && getComputedStyle(n.querySelector('span')).backgroundColor === 'rgb(225, 228, 232)';"));
  await evaluate("[...document.querySelector('section[aria-label=Summary]').children].find((x) => x.textContent.endsWith('Pending')).click();");
  await sleep(300);
  check("G180：点 Pending 卡筛客人回复：灰行不出现", await evaluate(`return !${tr(21)} && !${tr(22)} && !${tr(23)} && !!document.querySelector('tbody tr[data-id]');`));
  await evaluate("[...document.querySelector('section[aria-label=Summary]').children].find((x) => x.textContent.endsWith('Total')).click();");
  await sleep(300);
  check("G180：How to use 第一条 = 题 6 A 原文；Broadcast 那条后面接灰行那句", await evaluate("const t = document.body.textContent; return t.includes(\"Every order in the Main manifest shows here. A grey row means nothing has been sent for that order yet: no confirmation, Last Minute, Shuttle or Broadcast message (Morning pickup messages don't count). Grey rows are listed below the others, are not counted in the numbers at the top, and show — in Status.\") && t.includes('⇄ Farmed out means the order was handed to a partner.') && t.includes('add an alias there later to merge the spelling. The list includes guests in grey rows too. On hold and Cancelled orders are left out. Once it is sent, those rows are no longer grey and move up.');"));
  // ☰ Columns：Order Status 能隐藏
  await evaluate("$btn('☰ Columns').click();");
  await waitFor(dialog);
  check("G180：☰ Columns 里有 Order Status（紧跟 Order #）", await evaluate(`const l = [...${dialog}.querySelectorAll('label')].map((x) => x.textContent.trim()); return l[0] === 'Order #' && l[1] === 'Order Status';`), await evaluate(`return [...${dialog}.querySelectorAll('label')].map((x) => x.textContent.trim()).join('|');`));
  await evaluate(`[...${dialog}.querySelectorAll('label')].find((x) => x.textContent.trim() === 'Order Status').querySelector('input').click();`);
  await sleep(200);
  check("G180：取消勾 Order Status ⇒ 列不见了", !(await heads()).includes("Order Status"));
  await evaluate(`[...${dialog}.querySelectorAll('label')].find((x) => x.textContent.trim() === 'Order Status').querySelector('input').click();`);
  await sleep(200);
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(200);
  if (await evaluate(`return !!${dialog};`)) await evaluate("$btn('☰ Columns').click();");
  // 拖动：Order Status 拖到 Tour 上 ⇒ 落在 Tour 后面；账号里照旧只存 17 个列号（旧页面要正好 17 个）
  before = (await mockLog()).length;
  await evaluate("window.__dt = new DataTransfer(); document.querySelector('th[data-col=order_status]').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.__dt }));");
  await sleep(150);
  await evaluate("document.querySelector('th[data-col=tour]').dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__dt }));");
  await sleep(150);
  await evaluate("document.querySelector('th[data-col=tour]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dt }));");
  await sleep(300);
  const prs = (await waitReq(before, (e) => e.path === "/api/user-prefs/tour_col_order" && e.method === "PUT"))[0]?.body;
  check("G180：拖 Order Status 到 Tour 上 ⇒ 落在 Tour 后面", (await heads()).slice(0, 4).join("|") === "Order #|Status|Tour|Order Status", (await heads()).slice(0, 4).join("|"));
  check("G180：拖完账号里存的还是 17 个旧列号（不含 Order Status，旧页面能读）", prs && JSON.parse(prs.value).length === 17 && prs.value === JSON.stringify(Array.from({ length: 17 }, (_, i) => String(i))), prs?.value);
  await open();
  await waitFor("document.querySelector('th[data-col=order_status]')");
  check("G180：重开页面，Order Status 还在 Tour 后面（本机记得）", (await heads()).slice(0, 4).join("|") === "Order #|Status|Tour|Order Status", (await heads()).slice(0, 4).join("|"));
  await evaluate("localStorage.removeItem('npe_ops_tour_order_status_after');");
  await ctl({ pref: null });
  // 群发：灰行在名单里，On hold / Cancelled 不在
  await evaluate("$btn('📣 Broadcast').click();");
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Step 2')`);
  for (const t of ["AC-U", "AC-L", "South", "West"]) await evaluate(`[...${dialog}.querySelectorAll('label')].find(l => l.textContent.trim() === '${t}')?.querySelector('input').click();`);
  await sleep(300);
  const bcText = await evaluate(`return ${dialog}.textContent;`);
  check("G180 群发 By tour：灰行 N201 / N202 在名单里；On hold（T02、N203）和 Cancelled（T04）不在", /ZZ Test Lee/.test(bcText) && /ZZ Test Garcia/.test(bcText) && !/ZZ Test Patel/.test(bcText) && !/ZZ Two/.test(bcText) && !/ZZ Four/.test(bcText), bcText.slice(0, 600));
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await sleep(200);
  // 手机：8 张卡一行、不横晃、说明收成一行
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await openPage(`${APP}/tour-confirmation/tracking?date=${D}`);
  await waitFor("document.querySelector('tr[data-id=\"23\"]')");
  await sleep(400);
  check("G180 手机：数字一行小字（含 to notify）、灰色图例看得到、整页不左右晃", await evaluate("const s = document.querySelector('section[aria-label=\"Summary\"]'); const n = document.querySelector('[data-unsent-note]'); return s.getBoundingClientRect().height > 0 && !!s.querySelector('[data-to-notify]') && n.getBoundingClientRect().height > 0 && document.documentElement.scrollWidth <= innerWidth + 1;"));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ sync: false });

  // ── 手机版第 ③ 批（Annie 2026-11-01 手机版规则）：统计 7 格一行、团按钮一行、Columns / Download / Upload 进 ⋯、拖动提示不显示、不横晃 ──
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await openPage(`${APP}/tour-confirmation/tracking?date=${D}`);
  await sleep(600);
  check("手机：Tour Tracking 整页不左右晃", await evaluate(`const vis = (el) => !!el && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().width > 0; const noSway = document.documentElement.scrollWidth <= innerWidth + 1; const btn = (t, root = document) => [...root.querySelectorAll('button, a')].find((b) => b.textContent.trim().startsWith(t)); return noSway;`));
  await waitFor("document.querySelector('tr[data-id]')");
  check("手机：数字一行小字（6 个可点）、午餐收进 i、团按钮一行", await evaluate(`const p = [...(document.querySelector('[aria-label="Filter by tour"]')?.children ?? [])]; const lunch = document.querySelector('section[aria-label=Summary] [data-lunch]'); return !!lunch && p.length > 1 && document.querySelectorAll('section[aria-label="Summary"] [data-phone-stat]').length === 6 && lunch.getBoundingClientRect().height === 0 && !!document.querySelector('[data-phone-info]') && new Set(p.map((x) => Math.round(x.getBoundingClientRect().top))).size === 1;`), await evaluate(`return [!!document.querySelector('[aria-label="Filter by tour"]'), !!document.querySelector('[data-lunch=Antelope]'), document.querySelectorAll('tr[data-id]').length, document.querySelector('section[aria-label=Summary]')?.textContent].join(' | ');`));
  check("4③ 手机：⋯ 上标当天群发条数 1；⋯ 里的 📣 Broadcast 也带 1", await evaluate(`const b = document.querySelector('[data-phone-more-badge]'); if (!b || b.textContent !== '1') return false; document.querySelector('[data-tools-row] [data-phone-more]').click(); await new Promise((r) => setTimeout(r, 200)); const w = document.querySelector('[data-phone-more-menu] [data-broadcast-wrap=phone]'); return !!w && w.querySelector('[data-broadcast-count]').textContent === '1';`));
  check("手机：⬇ CSV 不在外面、有 ⋯；拖动提示不显示", await evaluate(`const vis = (el) => !!el && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().width > 0; const noSway = document.documentElement.scrollWidth <= innerWidth + 1; const btn = (t, root = document) => [...root.querySelectorAll('button, a')].find((b) => b.textContent.trim().startsWith(t)); const out = [...document.querySelectorAll('main a, main button')].filter((b) => /⬇ CSV|⬆ Upload/.test(b.textContent) && vis(b) && !b.closest('[data-phone-more-menu]')); const drag = [...document.querySelectorAll('span')].find((s) => s.textContent.includes('Drag to reorder')); return out.length === 0 && vis(document.querySelector('[data-phone-more]')) && !vis(drag);`));
  await cdp("Emulation.clearDeviceMetricsOverride");

  // ── 置顶 95：G180 三档开关（Annie「全按推荐，动手」，preview 7DDLeUsSSczzovwb2pncrb 三题全 A）──
  {
    const sw = "document.querySelector('[data-sync-switch]')";
    const sel = "document.querySelector(':is(select,[data-select-menu])[aria-label=\"Main manifest sync\"]')";
    const help = "document.querySelector('[data-sync-help]')?.title.replace(' Only Super Admins see this setting.', '')";
    const pick = (v) => evaluate(`const s = ${sel}; return $sel(s, '${v}');`);
    const isPut = (e) => e.path === "/api/settings/tracking-sync" && e.method === "PUT";
    const isGetTracking = (e) => e.path === "/api/notifications/tour-confirmation/tracking" && e.method === "GET";
    await ctl({ superadmin: false, syncMode: "off", syncFail: "", sync: false });
    await open();
    check("置顶 95：不是 Super Admin ⇒ 没有 Main manifest sync 下拉", await evaluate(`return !${sw} && !document.querySelector('[data-sync-help]');`));
    await ctl({ superadmin: true, syncMode: null });
    await open();
    await sleep(500);
    check("置顶 95：Super Admin 但读不到（旧后端 404）⇒ 不出下拉", await evaluate(`return !${sw};`));
    await ctl({ syncMode: "off" });
    await open();
    await waitFor(sw);
    check("置顶 95：电脑上只有一个 Main manifest sync 框（不再两个一样的），靠右", await evaluate(`const all = document.querySelectorAll('[data-sync-switch]'); const r = all[0].getBoundingClientRect(); const row = all[0].parentElement.closest('div').getBoundingClientRect(); return all.length === 1 && document.querySelectorAll(':is(select,[data-select-menu])[aria-label="Main manifest sync"]').length === 1 && row.right - r.right < 40;`), await evaluate(`return document.querySelectorAll('[data-sync-switch]').length;`));
    check("置顶 95 + 4④ A：Super Admin ⇒「Main manifest sync [下拉] (i)」Off / Super Admin only / Staff，当前 Off；没有虚线框、小字收进 (i)", await evaluate(`const s = ${sel}; return (await $selOptions(s)).map((o) => o.textContent).join('|') === 'Off|Super Admin only|Staff' && s.value === 'off' && ${sw}.querySelector('[data-sync-help]').title.endsWith('Only Super Admins see this setting.') && !${sw}.textContent.includes('Only Super Admins') && getComputedStyle(${sw}).borderStyle !== 'dashed' && !document.querySelector('[data-sync-help-text]');`));
    await evaluate("document.querySelector('[data-sync-help]').click();");
    await sleep(150);
    check("4④ A：点 (i) ⇒ 展开两句说明", (await evaluate("return document.querySelector('[data-sync-help-text]')?.textContent;")) === "Off: orders that have not been sent yet don't show here, and there is no Order Status column. The page works as before. Only Super Admins see this setting.");
    await evaluate("document.querySelector('[data-sync-help]').click();");
    check("置顶 95：Off 的说明原文", (await evaluate(`return ${help};`)) === "Off: orders that have not been sent yet don't show here, and there is no Order Status column. The page works as before.");
    let b = (await mockLog()).length;
    await pick("super_admin_only");
    await waitFor(`${sw}.querySelector('[data-sync-result]')?.textContent === 'Saved'`);
    await sleep(400);
    check("置顶 95：选 Super Admin only ⇒ 马上 PUT {mode}、绿字 Saved、说明换、页面重读", JSON.stringify((await since(b, isPut))[0]?.body) === JSON.stringify({ mode: "super_admin_only" }) && (await evaluate(`return getComputedStyle(${sw}.querySelector('[data-sync-result]')).color === 'rgb(21, 128, 61)';`)) && (await evaluate(`return ${help};`)) === "Super Admin only: you see grey rows and Order Status. Staff still see the page as before." && (await since(b, isGetTracking)).length >= 1);
    b = (await mockLog()).length;
    await pick("staff");
    await waitFor("document.querySelector('[data-sync-confirm]')");
    check("置顶 95：选 Staff ⇒ 先出黄框原文、还没存", (await evaluate("return document.querySelector('[data-sync-confirm]').textContent.replace(/\\s+/g, ' ');")).includes("Staff will start seeing grey rows (orders not sent yet) and the Order Status column on this page. Turn on for staff?") && (await since(b, isPut)).length === 0);
    await evaluate("[...document.querySelectorAll('[data-sync-confirm] button')].find((x) => x.textContent === 'Cancel').click();");
    await sleep(200);
    check("置顶 95：Cancel ⇒ 黄框没了、退回 Super Admin only、没存", (await evaluate(`return !document.querySelector('[data-sync-confirm]') && ${sel}.value === 'super_admin_only';`)) && (await since(b, isPut)).length === 0);
    await pick("staff");
    await waitFor("document.querySelector('[data-sync-confirm]')");
    await evaluate("[...document.querySelectorAll('[data-sync-confirm] button')].find((x) => x.textContent === 'Turn on for staff').click();");
    await waitFor(`!document.querySelector('[data-sync-confirm]') && ${sel}.value === 'staff'`);
    check("置顶 95：Turn on for staff ⇒ PUT staff、说明换成 Staff 那句", JSON.stringify((await since(b, isPut))[0]?.body) === JSON.stringify({ mode: "staff" }) && (await evaluate(`return ${help};`)) === "Staff: everyone who can open this page sees grey rows and Order Status.");
    await ctl({ syncFail: "Only a Super Admin can change this." });
    await pick("off");
    await waitFor(`${sw}.querySelector('[role=alert]')`);
    check("置顶 95：存不上 ⇒ 红字照原话、下拉退回原档", (await evaluate(`return ${sw}.querySelector('[role=alert]').textContent;`)) === "Only a Super Admin can change this." && (await evaluate(`return ${sel}.value;`)) === "staff");
    check("置顶 95：How to use 不提开关", !(await evaluate("return document.body.textContent.includes('Main manifest sync') && [...document.querySelectorAll('details')].some((d) => d.textContent.includes('Main manifest sync'));")));
    await ctl({ superadmin: false, syncMode: "off", syncFail: "" });
  }

  // ── Open chat →（订单生命周期 Chat history，Annie「全部同意推荐。动手」）：?chat=单号 打开对话框 ──
  {
    await goto(`${APP}/tour-confirmation/tracking?date=${D}&q=T01&chat=T01`);
    const opened = await waitFor("document.querySelector('[role=dialog]')", 30000);
    check("?chat=单号：这天有这单（T01）⇒ 直接打开它的对话框；地址栏的 chat 拿掉", opened && !(await evaluate("return location.search.includes('chat=');")), await evaluate("return location.search;"));
    await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1;");
    await sleep(200);
    await goto(`${APP}/tour-confirmation/tracking?date=${D}&q=ZZNOPE9&chat=ZZNOPE9`);
    const nf = await waitFor("document.querySelector('[data-chat-not-found]')", 30000);
    check("?chat=单号：这天没有这单 ⇒ 黄字「This order is not on this day's list.」、不开对话框", nf && (await evaluate("return document.querySelector('[data-chat-not-found] span').textContent === \"This order is not on this day's list.\" && !document.querySelector('[role=dialog]');")));
    await evaluate("[...document.querySelectorAll('[data-chat-not-found] button')].find(b => b.textContent === 'Dismiss').click(); return 1;");
    await sleep(150);
    check("?chat=单号：Dismiss 收起黄字", await evaluate("return !document.querySelector('[data-chat-not-found]');"));
  }

  // ── 搜索不限日期（Annie 2026-11-23「Tracking搜索全部同意推荐，动手」；Q1–Q6 A、Q7 B；接口照 lib/tracking-find-api.ts 草案）──
  {
    const E = "2026-10-12";
    const box = "document.querySelector('input[aria-label=\"Search\"]')";
    const type = (v) => evaluate(`$setValue(${box}, ${JSON.stringify(v)}); return 1;`);
    const enter = () => evaluate(`${box}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 1;`);
    const note = () => evaluate("return document.querySelector('[data-anydate-note]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '';");
    const banner = () => evaluate("return document.querySelector('[data-anydate-banner]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '';");
    const finds = (before) => since(before, (e) => e.path === "/api/notifications/tracking/find-order");
    const openDay = async (d) => {
      await goto(`${APP}/tour-confirmation/tracking?date=${d}`);
      await waitFor("document.querySelector('input[aria-label=\"Search\"]')", 30000);
      await sleep(700);
      await helpers();
    };

    // 这一天就有：照旧只筛这一天，按 Enter 也不去别的日子找（Q1 A）
    await openDay(D);
    await waitFor("document.querySelectorAll('table tbody tr[data-id]').length > 1", 15000);
    let before = (await mockLog()).length;
    await type("T01");
    await enter();
    await sleep(400);
    check("不限日期 Q1：这一天就有这单（T01）：按 Enter 不去别的日子找、不跳", (await finds(before)).length === 0 && (await evaluate("return new URLSearchParams(location.search).get('date');")) === D && !(await banner()));
    await type("ZZ One");
    await enter();
    await sleep(400);
    check("不限日期 Q2：名字这一天对得上（ZZ One）：按 Enter 也不去别的日子找", (await finds(before)).length === 0 && !(await note()));
    await type("T0");
    await sleep(200);
    check("不限日期 Q1：只打字不按 Enter：照旧只筛这一天，不发请求", (await finds(before)).length === 0);

    // 别的日子的单号 ⇒ 跳过去（Q3 A / Q6 A）
    await openDay(E);
    before = (await mockLog()).length;
    await type("t02");
    await enter();
    await waitFor("document.querySelector('[data-anydate-banner]')", 15000);
    await waitFor("document.querySelector('[data-anydate-hit]')", 15000);
    check("不限日期：在 Mon, Oct 12 输入别的日子的单号 t02 按 Enter ⇒ 查 /api/notifications/tracking/find-order?order=t02（不分大小写），跳到 2026-10-10", (await finds(before)).some((e) => e.q?.order === "t02") && (await evaluate("return new URLSearchParams(location.search).get('date');")) === D, JSON.stringify(await finds(before)));
    check("不限日期 Q6 A：搜索框留着单号 T02、只显示这一单、整行描黄（橙黄描边）", (await evaluate(`return ${box}.value;`)) === "T02" && (await evaluate("const rows = [...document.querySelectorAll('table tbody tr[data-id]')]; const h = document.querySelector('[data-anydate-hit]'); return rows.length === 1 && !!h && h.textContent.includes('T02') && getComputedStyle(h).outlineColor === 'rgb(245, 158, 11)';")));
    check("不限日期：选中这单所在的团胶囊（AC-L）", await evaluate("const b = [...document.querySelectorAll('[aria-label=\"Filter by tour\"] button')].find(x => x.textContent.trim().startsWith('AC-L')); const all = [...document.querySelectorAll('[aria-label=\"Filter by tour\"] button')].find(x => x.textContent.trim().startsWith('All')); return !!b && b.className !== all.className;"));
    check("不限日期：蓝条「T02 is on Sat, Oct 10 · Lower Antelope Canyon. Moved here from Mon, Oct 12. ← Back to Mon, Oct 12」", (await banner()) === "T02 is on Sat, Oct 10 · Lower Antelope Canyon. Moved here from Mon, Oct 12. ← Back to Mon, Oct 12", await banner());
    await evaluate("document.querySelector('[data-anydate-back]').click(); return 1;");
    await waitFor(`new URLSearchParams(location.search).get('date') === '${E}'`, 15000);
    await sleep(300);
    check("不限日期：← Back 回到 Mon, Oct 12、搜索框清空、蓝条没了", (await evaluate(`return ${box}.value;`)) === "" && !(await banner()));

    // 多产品（Q3 A）：先去这一页有的团，蓝条列出别的产品
    await type("T03");
    await enter();
    await waitFor("document.querySelector('[data-anydate-banner]')", 15000);
    check("不限日期 Q3：多产品 T03：先去这一页的团（Sat, Oct 10 · Grand Canyon South Rim），蓝条写 Also on this order: <门票> → Tickets Tracking", (await banner()).startsWith("T03 is on Sat, Oct 10 · Grand Canyon South Rim. Also on this order:") && (await evaluate("return document.querySelector('[data-anydate-other]').textContent.includes('Upper Antelope – Tsosie → Tickets Tracking');")), await banner());
    await evaluate("document.querySelector('[data-anydate-back]').click(); return 1;");
    await waitFor(`new URLSearchParams(location.search).get('date') === '${E}'`, 15000);
    await sleep(300);
    await helpers();

    // 打字清掉蓝条
    await type("T02");
    await enter();
    await waitFor("document.querySelector('[data-anydate-banner]')", 15000);
    await type("T0");
    await sleep(200);
    check("不限日期：跳过去以后再打字：蓝条、描黄都没了", !(await banner()) && !(await evaluate("return !!document.querySelector('[data-anydate-hit]');")));

    // Q5 A：Order List 里取消了、两页都没有 ⇒ 不跳，写状态 + Open in Order List
    await openDay(E);
    await type("CHD7001");
    await enter();
    await waitFor("document.querySelector('[data-anydate-note=warn]')", 15000);
    check("不限日期 Q5：取消了、不在 Tracking 上：不跳；搜索框下写「CHD7001 is Cancelled in the Order List (Sun, Oct 11 · Grand Canyon West Rim) and is not on Tour Tracking. Open in Order List →」", (await note()) === "CHD7001 is Cancelled in the Order List (Sun, Oct 11 · Grand Canyon West Rim) and is not on Tour Tracking. Open in Order List →" && (await evaluate("return document.querySelector('[data-anydate-note] a').getAttribute('href');")) === "/orders?q=CHD7001" && (await evaluate("return new URLSearchParams(location.search).get('date');")) === E, await note());
    // Order List 说在 10-10，那天表里却没有
    await type("T09");
    await enter();
    await waitFor("document.querySelector('[data-anydate-note=error]')", 15000);
    check("不限日期：Order List 说在 Sat, Oct 10，那天表里没有 ⇒ 跳过去，红字「T09 is in the Order List for Sat, Oct 10 but is not on Tour Tracking yet.」", (await note()) === "T09 is in the Order List for Sat, Oct 10 but is not on Tour Tracking yet.", await note());

    // 哪天都没有
    await openDay(E);
    await type("CHD9999");
    await enter();
    await waitFor("document.querySelector('[data-anydate-note=error]')", 15000);
    check("不限日期：哪天都没有：红字「No order CHD9999 found on any date.」（中性，partner 看不到的单也是 404）", (await note()) === "No order CHD9999 found on any date.", await note());

    // Q2 A：名字这一天没有 ⇒ Search all dates →，点了列出所有日子对得上的单，点一个跳过去
    await type("ZZ Two");
    await enter();
    await waitFor("document.querySelector('[data-anydate-all]')", 15000);
    check("不限日期 Q2：名字这一天没有：「No match on Mon, Oct 12. Search all dates →」", (await note()) === "No match on Mon, Oct 12. Search all dates →", await note());
    before = (await mockLog()).length;
    await evaluate("document.querySelector('[data-anydate-all]').click(); return 1;");
    await waitFor("document.querySelector('[data-anydate-result]')", 15000);
    check("不限日期 Q2：Search all dates 查 /api/notifications/tracking/search-all-dates?q=ZZ Two，列出 T02 · Sat, Oct 10 · Lower Antelope Canyon · ZZ Two", (await since(before, (e) => e.path === "/api/notifications/tracking/search-all-dates" && e.q?.q === "ZZ Two")).length === 1 && (await evaluate("const t = document.querySelector('[data-anydate-result]').textContent; return t.includes('T02') && t.includes('Sat, Oct 10') && t.includes('Lower Antelope Canyon') && t.includes('ZZ Two');")), await evaluate("return document.querySelector('[data-anydate-result]').textContent;"));
    await evaluate("document.querySelector('[data-anydate-result]').click(); return 1;");
    await waitFor("document.querySelector('[data-anydate-hit]')", 15000);
    check("不限日期 Q2：点一单 ⇒ 跳到 Sat, Oct 10、搜索框换成 T02、描黄", (await evaluate("return new URLSearchParams(location.search).get('date');")) === D && (await evaluate(`return ${box}.value;`)) === "T02");

    // 合同：products 日期早的在前；第一项是 Admin fee（page null）⇒ 跳到这一页有的那一项（Q3 A）
    await openDay(E);
    await type("T01");
    await enter();
    await waitFor("document.querySelector('[data-anydate-hit]')", 15000);
    check("不限日期（合同）：第一项 page null（Admin fee、日期早）⇒ 跳到这一页的那一项（Sat, Oct 10），蓝条把 Admin fee 写成别的产品（带状态、不带页名）", (await evaluate("return new URLSearchParams(location.search).get('date');")) === D && (await evaluate("return document.querySelector('[data-anydate-other]')?.textContent.trim();")) === "Thu, Oct 1 · Manual Admin Item (Confirmed)", await evaluate("return document.querySelector('[data-anydate-other]')?.textContent;"));
    // 超过 20 行：truncated 那句
    await openDay(E);
    await type("ZZ Many");
    await enter();
    await waitFor("document.querySelector('[data-anydate-all]')", 15000);
    await evaluate("document.querySelector('[data-anydate-all]').click(); return 1;");
    await waitFor("document.querySelectorAll('[data-anydate-result]').length === 20", 15000);
    check("不限日期（合同）：超过 20 行（truncated）⇒ 列 20 行，最后写「Showing the first 20. Type more of the name or number.」", await evaluate("return document.querySelector('[data-anydate-results]').textContent.includes('Showing the first 20. Type more of the name or number.');"));
    // 400 原话原样
    await type("Z");
    await enter();
    await waitFor("document.querySelector('[data-anydate-all]')", 15000);
    await evaluate("document.querySelector('[data-anydate-all]').click(); return 1;");
    await waitFor("document.querySelector('[data-anydate-note=error]')", 15000);
    check("不限日期（合同）：名字太短 ⇒ 后端 400 原话「Type at least 2 letters of the name.」原样红字", (await note()) === "Type at least 2 letters of the name.", await note());

    // Q4 A：只有门票的单 ⇒ 带去 Tickets Tracking（?date=&q=&from=）
    await openDay(E);
    await type("CHDZZ1");
    await enter();
    await waitFor("location.pathname === '/tickets-reminder/tracking'", 15000);
    check("不限日期 Q4：在 Tour Tracking 输入只有门票的单 ⇒ 带去 Tickets Tracking", (await evaluate("return location.pathname;")) === "/tickets-reminder/tracking");

    // How to use 新句
    await openDay(D);
    check("不限日期：How to use 新句（Tour：that day and tour）", await evaluate("return [...document.querySelectorAll('details li')].some(li => li.textContent.replace(/\\s+/g, ' ').trim() === 'The search box finds an order #, name or phone on this day. To find an order on any day, type the whole order # and press Enter: the page moves to that day and tour, shows the order and marks it. Click ← Back to return to the day you were on. If the order is cancelled or is not on this page, a line under the search box says so. For a name or phone that is not on this day, click Search all dates.');"));
  }

  await ctl({ fail401: true });
  await goto(`${APP}/tour-confirmation/tracking?date=${D}`);
  await waitFor("location.pathname === '/auth/login'");
  check("未登录跳旧后台登录页", (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=`));
  await ctl({ fail401: false });
}
// ── G446 后续：接客时间待选红框（preview AeA2v7zt5WFgKePgpCuFX5，Q1 A 行底色不变）──
async function pickupChoiceChecks() {
  await ctl({ pickupChoice: true, sync: false, fail401: false, partner: false });
  await cdp("Emulation.clearDeviceMetricsOverride");
  await open();
  const box = "document.querySelector('[data-pickup-needs-choice]')";
  const info = await evaluate(`const w = ${box}; if (!w) return null; const tag = w.querySelector('[data-pickup-needs-choice-tag]'); const a = w.querySelector('[data-pickup-needs-choice-link]'); const cs = getComputedStyle(tag); return { inT03: !!w.closest('tr[data-id="3"] td[data-c="order_number"]'), text: tag.textContent, bg: cs.backgroundColor, color: cs.color, border: cs.borderTopColor, href: a.getAttribute('href'), target: a.target, linkText: a.textContent.trim(), linkColor: getComputedStyle(a).color, sameLine: Math.abs(tag.getBoundingClientRect().top - w.firstElementChild.getBoundingClientRect().top) < 6, rowBg: getComputedStyle(document.querySelector('tr[data-id="3"]')).backgroundColor, n: document.querySelectorAll('[data-pickup-needs-choice]').length };`);
  check("G446 红框：pickup_needs_choice true ⇒ T03 的 Order # 格单号后红框「Pickup time needs a choice」（底 #fde2e2、字 #A32D2D、边 #f1a9a9）", !!info && info.inT03 && info.text === "Pickup time needs a choice" && info.bg === "rgb(253, 226, 226)" && info.color === "rgb(163, 45, 45)" && info.border === "rgb(241, 169, 169)", JSON.stringify(info));
  check("G446 红框：蓝字 Choose 链接 /orders/T03?tour_date=2026-10-10、新标签页打开；电脑版同一行", !!info && info.linkText === "Choose" && info.href === "/orders/T03?tour_date=2026-10-10" && info.target === "_blank" && info.linkColor === "rgb(59, 130, 246)" && info.sameLine, JSON.stringify(info));
  check("G446 红框：false（T05）和没有这个字段的行（T01，旧后端）都不出；全页只有 1 个", !!info && info.n === 1 && !(await evaluate(`return !!${tr(5)}.querySelector('[data-pickup-needs-choice]') || !!${tr(1)}.querySelector('[data-pickup-needs-choice]');`)), JSON.stringify(info));
  check("G446 Q1 A：红框这一行底色不变（不是 Main Manifest 的淡红 #fdeceb）", !!info && info.rowBg !== "rgb(253, 236, 235)", info && info.rowBg);
  await evaluate("document.querySelector('[data-farm-out-toggle=\"3\"]').click(); return 1;");
  await waitFor("document.querySelector('[data-farm-out-row=\"3\"]')", 5000);
  const farm = await evaluate("const r = document.querySelector('[data-farm-out-row=\"3\"]'); const s = r?.querySelector('[data-pickup-needs-choice-farm]'); return s ? { text: s.parentElement.textContent, color: getComputedStyle(s).color } : null;");
  check("G446 ⇄ Farmed out 卡：Our pickup 写红字「Pickup time needs a choice · 地点」", !!farm && farm.text.includes("Pickup time needs a choice · treasure island") && farm.color === "rgb(163, 45, 45)", JSON.stringify(farm));
  check("G446 How to use 加的那一条（原文）", await evaluate("return [...document.querySelectorAll('details li')].some(li => li.textContent.replace(/\\s+/g, ' ').trim() === 'A red “Pickup time needs a choice” next to the order number means Rezdy’s pickup time is different from the time in Settings → Pickup Locations, or Rezdy has no time. Click Choose to open the order, pick Rezdy time, Our time or Type a time, then click Save choice. For Type a time, type the pickup time, not the check-in time. The guest receives a time 15 minutes earlier.');"));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await openPage(`${APP}/tour-confirmation/tracking?date=${D}`);
  await waitFor(box, 15000);
  await sleep(400);
  const ph = await evaluate(`const w = ${box}; const k = [...w.children].map((e) => e.getBoundingClientRect()); return { tops: k.map((r) => Math.round(r.top)), lefts: k.map((r) => Math.round(r.left)), noSway: document.documentElement.scrollWidth <= innerWidth + 1 };`);
  check("G446 手机：单号、红框、Choose 竖排（一个在一个下面、左对齐）；整页不左右晃", ph.tops[0] < ph.tops[1] && ph.tops[1] < ph.tops[2] && new Set(ph.lefts).size === 1 && ph.noSway, JSON.stringify(ph));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ pickupChoice: false });
}

main().catch((e) => { console.error(e); process.exit(2); });
