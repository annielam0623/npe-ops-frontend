// 用 Chrome DevTools 协议驱动 headless Chrome，检查 G422 公共邮箱 + G425 电话 AI 留言：
// Dashboard › Messages › Multi Orders 的新卡（公共邮箱对上 / 对不上、搜索挑单、Phone AI message + Morning、Not a guest — dismiss、
// ?multi_orders= 高亮、How to use 两句、手机版），普通卡不变，以及 Settings › Public Mailboxes（三块一个 Save；第四块 Ignored senders 另一个接口、404 不出）。
// preview https://claude.ai/artifact/Dfi5xZLZnpcRmM7QrNaVrj v3（Annie 2026-12-09「两个都动手」）。
// 前提：g422-mock（= mt-mock + g422-data）在 8799，next dev 在 3198。
const { spawn } = require("child_process");
const path = require("path");
const { SELECT_HELPERS } = require("./select-menu-helper");
const { PUB_MATCHED, PUB_UNMATCHED, VOICE_MORNING, VOICE_MIXED } = require("./g422-data");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9333;
const MULTI_ONE = "+15551230001";
const MULTI_ZERO = "zztest-zero@example.test";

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
  const r = await cdp("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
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

const HELPERS = `
window.$btn = (text, root=document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text) && b.getClientRects().length);
window.$setValue = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
window.$card = (addr, note) => [...document.querySelectorAll('[data-address]')].find(c => c.dataset.address === addr && (note == null || c.dataset.noteId === String(note)));
window.$txt = (el) => el ? el.textContent.replace(/\\s+/g, ' ').trim() : '';
`;
const card = (addr, note) => `$card(${JSON.stringify(addr)}${note != null ? `, ${note}` : ""})`;
async function lastPost(p) {
  return (await mockLog()).filter((e) => e.path === p && e.method === "POST").pop();
}
async function postsSince(n, p) {
  return (await mockLog()).slice(n).filter((e) => e.path === p);
}

async function openDashboard(query = "") {
  await goto(`${APP}/dashboard${query}`);
  await waitFor(`document.querySelector('[data-address]')`, 60000);
  await evaluate(HELPERS);
}

async function run() {
  await ctl({ multi: true, g422: true, dismiss409: false, role: "admin", multi404: false, ignored: false, ignored400: false });
  await openDashboard();
  await waitFor(`${card(PUB_MATCHED, 9001)}`);

  // ── 公共邮箱、对上一位客人 ──
  let t = await evaluate(`return $txt(${card(PUB_MATCHED, 9001)});`);
  check("公共邮箱对上卡：标题 = 邮箱 · 客人名", (await evaluate(`const h = ${card(PUB_MATCHED, 9001)}.querySelector('[data-card-title]'); return h.textContent + '|' + h.nextElementSibling.textContent;`)) === `${PUB_MATCHED}|· ZZ Test Maria`, t);
  check("公共邮箱对上卡：Subject 行", (await evaluate(`return $txt(${card(PUB_MATCHED, 9001)}.querySelector('[data-subject]'));`)) === "Subject: Re: Your Grand Canyon West Rim booking [ZZG4201]");
  check("公共邮箱对上卡：2 orders，单子每行带名字 · 电话", t.includes("2 orders") && (await evaluate(`return [...${card(PUB_MATCHED, 9001)}.querySelectorAll('[data-order-contact]')].map($txt).join('|');`)) === "ZZ Test Maria · +17025550148|ZZ Test Maria · +17025550148");
  check("公共邮箱对上卡：没有 Dismiss 键（只给对不上的卡）", !(await evaluate(`return !!${card(PUB_MATCHED, 9001)}.querySelector('[data-dismiss]');`)));

  // ── 公共邮箱、对不上：一封信一张卡 ──
  check("公共邮箱对不上：同一个邮箱两封信 = 两张卡（note 9002 / 9003）", (await evaluate(`return [...document.querySelectorAll('[data-address]')].filter(c => c.dataset.address === ${JSON.stringify(PUB_UNMATCHED)}).map(c => c.dataset.noteId).join(',');`)) === "9002,9003");
  t = await evaluate(`return $txt(${card(PUB_UNMATCHED, 9002)});`);
  check("对不上卡：标题只有邮箱、粉胶囊 Booking not found、Subject、不列单", t.startsWith(PUB_UNMATCHED) && t.includes("Booking not found") && t.includes("Subject: Pickup time question") && !(await evaluate(`return !!${card(PUB_UNMATCHED, 9002)}.querySelector('ul');`)), t);
  check("对不上卡：主题空的那封不出 Subject 行", !(await evaluate(`return !!${card(PUB_UNMATCHED, 9003)}.querySelector('[data-subject]');`)));
  check("对不上卡：有 Not a guest — dismiss", await evaluate(`return $txt(${card(PUB_UNMATCHED, 9002)}.querySelector('[data-dismiss]')) === 'Not a guest — dismiss';`));

  // ── 电话 AI 留言 ──
  t = await evaluate(`return $txt(${card(VOICE_MORNING)});`);
  check("Phone AI 早班卡：标题 = 回电号码、Phone AI message + MORNING 标签、电话图标", (await evaluate(`return $txt(${card(VOICE_MORNING)}.querySelector('[data-card-title]'));`)) === VOICE_MORNING && t.includes("Phone AI message") && !!(await evaluate(`return ${card(VOICE_MORNING)}.querySelector('[data-morning-tag]')?.textContent === 'Morning';`)) && (await evaluate(`return !!${card(VOICE_MORNING)}.querySelector('[aria-label="Phone AI"]');`)), t);
  check("Phone AI 卡：Not verified 一行照原文单独一行显示，没被截掉 / 折叠", await evaluate(`const b = ${card(VOICE_MORNING)}.querySelector('[data-voice-body]'); const l = [...b.querySelectorAll('span.block > span.block')].find(s => s.textContent === 'Not verified: the caller gave this number and these details. Check it is the guest before giving any booking details.'); return !!l && l.getClientRects().length > 0 && b.scrollHeight <= b.clientHeight + 1 && getComputedStyle(b).webkitLineClamp === 'none' && !b.closest('details:not([open])');`));
  check("Phone AI 卡：留言整段保留换行（每行一块），Call back on 在", await evaluate(`const b = ${card(VOICE_MORNING)}.querySelector('[data-voice-body]'); return !!b && b.querySelectorAll('span.block > span.block').length >= 10 && b.textContent.includes('Call back on: +17025550122');`));
  check("Phone AI 卡：Recording 是 https 链接，新标签页 noopener", await evaluate(`const a = ${card(VOICE_MORNING)}.querySelector('[data-recording-link]'); return !!a && a.href === 'https://example.test/rec/CA19f2' && a.target === '_blank' && a.rel.includes('noopener');`));
  check("Phone AI 卡：不列任何订单；有 Dismiss（全是电话 AI 留言）", await evaluate(`const c = ${card(VOICE_MORNING)}; return !c.querySelector('ul') && !!c.querySelector('[data-dismiss]');`));
  t = await evaluate(`return $txt(${card(VOICE_MIXED)});`);
  check("混了普通短信的号码：Phone AI message、没有 Morning、没有 Dismiss", t.includes("Phone AI message") && !(await evaluate(`return !!${card(VOICE_MIXED)}.querySelector('[data-morning-tag]') || !!${card(VOICE_MIXED)}.querySelector('[data-dismiss]');`)), t);
  check("混了短信的卡：对话里电话 AI 那条标 PHONE AI、短信标 GUEST；http 的 Recording 不做成链接", t.includes("Phone AI") && t.includes("Guest") && !(await evaluate(`return !!${card(VOICE_MIXED)}.querySelector('a');`)), t);

  // ── 普通卡不变 ──
  t = await evaluate(`return $txt(${card(MULTI_ONE)});`);
  check("普通卡不变：标题客人名、2 orders、没有 Subject / 名字电话 / Dismiss / Morning", t.startsWith("ZZ Test Multi One") && t.includes("2 orders") && (await evaluate(`const c = ${card(MULTI_ONE)}; return c.dataset.cardKind === 'normal' && !c.querySelector('[data-subject],[data-order-contact],[data-dismiss],[data-morning-tag],[data-voice-body]');`)), t);
  check("普通卡不变：没单的卡照旧有分隔线（空 ul）", await evaluate(`return !!${card(MULTI_ZERO)}.querySelector('ul');`));

  // ── How to use ──
  check("How to use 两句新原文", await evaluate(`const t = document.getElementById('messages-howto').textContent; return t.includes('Public mailbox cards are emails from agencies and partners who book for many guests. Each email gets its own card. If the system could not tell which booking it is about, click Assign to order, search by order number, guest name or phone, and pick the booking. Not about any booking (ads, spam)? Click Not a guest — dismiss.') && t.includes('Phone AI message cards are calls the phone AI could not match to a booking. Find the booking, click Assign, then call the guest back on the "Call back on" number.');`));

  // ── 搜索挑单（对不上卡 9002）──
  await evaluate(`$btn('Assign to order', ${card(PUB_UNMATCHED, 9002)}).click();`);
  check("对不上卡 Assign：出搜索框 + 规则提示", await waitFor(`${card(PUB_UNMATCHED, 9002)}.querySelector('[data-order-search] input') && $txt(${card(PUB_UNMATCHED, 9002)}.querySelector('[data-search-status]')).startsWith('Full order number, phone (7+ digits) or guest name (3+ letters).')`));
  let before = (await mockLog()).length;
  await evaluate(`$setValue(${card(PUB_UNMATCHED, 9002)}.querySelector('[data-order-search] input'), 'ZZ');`);
  await sleep(600);
  check("不够 3 个字母 / 7 位数字：不搜", (await postsSince(before, "/booking-notes/multi/search-orders")).length === 0);
  await evaluate(`$setValue(${card(PUB_UNMATCHED, 9002)}.querySelector('[data-order-search] input'), 'maria');`);
  check("按名字搜：两条候选（单号 / 名字 · 电话 / 团 / 车道）", await waitFor(`${card(PUB_UNMATCHED, 9002)}.querySelectorAll('[data-search-row]').length === 2`) && (await evaluate(`return $txt(${card(PUB_UNMATCHED, 9002)}.querySelector('[data-search-row="ZZG4201"]'));`)).includes("ZZ Test Maria · +17025550148"));
  const sReq = (await postsSince(before, "/booking-notes/multi/search-orders")).pop();
  check("搜索请求 GET /booking-notes/multi/search-orders?q=maria", sReq && sReq.query === "?q=maria", JSON.stringify(sReq));
  await evaluate(`$btn('Move', ${card(PUB_UNMATCHED, 9002)}).click();`);
  check("没选就 Move：Pick an order first.", await waitFor(`${card(PUB_UNMATCHED, 9002)}.textContent.includes('Pick an order first.')`));
  await evaluate(`${card(PUB_UNMATCHED, 9002)}.querySelector('[data-search-row="ZZG4202"] input').click();`);
  await evaluate(`$btn('Move', ${card(PUB_UNMATCHED, 9002)}).click();`);
  await waitFor(`!${card(PUB_UNMATCHED, 9002)}.querySelector('[data-order-search]')`);
  let req = await lastPost("/booking-notes/multi/assign");
  check("Move：POST /multi/assign 带 address + 搜出来的单号 + note_id", req && req.body.address === PUB_UNMATCHED && req.body.order_number === "ZZG4202" && req.body.note_id === 9002, JSON.stringify(req?.body));

  // 409：后端那句英文原样红字。
  await evaluate(`$btn('Assign to order', ${card(PUB_UNMATCHED, 9003)}).click();`);
  await waitFor(`${card(PUB_UNMATCHED, 9003)}.querySelector('[data-order-search] input')`);
  await evaluate(`$setValue(${card(PUB_UNMATCHED, 9003)}.querySelector('[data-order-search] input'), '2125550176');`);
  check("按电话（≥7 位）搜", await waitFor(`${card(PUB_UNMATCHED, 9003)}.querySelector('[data-search-row="ZZG4204"]')`));
  await evaluate(`${card(PUB_UNMATCHED, 9003)}.querySelector('[data-search-row="ZZG4204"] input').click(); $btn('Move', ${card(PUB_UNMATCHED, 9003)}).click();`);
  check("后端 409：detail 原样红字", await waitFor(`[...${card(PUB_UNMATCHED, 9003)}.querySelectorAll('[role=alert]')].some(e => e.textContent === 'This order cannot take this email.' && getComputedStyle(e).color === 'rgb(248, 113, 113)')`));
  await evaluate(`$btn('Cancel', ${card(PUB_UNMATCHED, 9003)}).click();`);

  // Take action（对不上卡）：也用搜索框挑单，Close under this order 带 note_id。
  await evaluate(`$btn('Take action', ${card(PUB_UNMATCHED, 9003)}).click();`);
  check("对不上卡 Take action：搜索框 + Which order should this be filed under?", await waitFor(`${card(PUB_UNMATCHED, 9003)}.querySelector('[data-order-search]') && ${card(PUB_UNMATCHED, 9003)}.textContent.includes('Which order should this be filed under?')`));
  await evaluate(`$setValue(${card(PUB_UNMATCHED, 9003)}.querySelector('[data-order-search] input'), 'ZZG4201');`);
  await waitFor(`${card(PUB_UNMATCHED, 9003)}.querySelector('[data-search-row="ZZG4201"]')`);
  await evaluate(`${card(PUB_UNMATCHED, 9003)}.querySelector('[data-search-row="ZZG4201"] input').click(); $btn('Close under this order', ${card(PUB_UNMATCHED, 9003)}).click();`);
  await waitFor(`!${card(PUB_UNMATCHED, 9003)}.querySelector('[data-order-search]')`);
  req = await lastPost("/booking-notes/multi/take-action");
  check("Close under this order：POST /multi/take-action 带单号 + note_id", req && req.body.order_number === "ZZG4201" && req.body.note_id === 9003, JSON.stringify(req?.body));

  // 对上卡：单选列表（候选）+ note_id。
  await evaluate(`$btn('Assign to order', ${card(PUB_MATCHED, 9001)}).click();`);
  check("对上卡 Assign：照旧单选列表（候选带名字电话），没有搜索框", await waitFor(`${card(PUB_MATCHED, 9001)}.querySelectorAll('input[type=radio]').length === 2`) && !(await evaluate(`return !!${card(PUB_MATCHED, 9001)}.querySelector('[data-order-search]');`)));
  await evaluate(`[...${card(PUB_MATCHED, 9001)}.querySelectorAll('input[type=radio]')].find(r => r.value === 'ZZG4201').click(); $btn('Move', ${card(PUB_MATCHED, 9001)}).click();`);
  await waitFor(`!${card(PUB_MATCHED, 9001)}.querySelector('input[type=radio]')`);
  req = await lastPost("/booking-notes/multi/assign");
  check("对上卡 Move：带 note_id 9001", req && req.body.order_number === "ZZG4201" && req.body.note_id === 9001, JSON.stringify(req?.body));

  // Reply：公共邮箱带 note_id、提示主题 Re:；普通卡请求体不变。
  await evaluate(`$btn('Reply', ${card(PUB_MATCHED, 9001)}).click();`);
  check("公共邮箱 Reply：Reply via email to 邮箱 · Subject: Re: 原主题", await waitFor(`${card(PUB_MATCHED, 9001)}.textContent.includes('Reply via email to ${PUB_MATCHED} · Subject: Re: Re: Your Grand Canyon West Rim booking [ZZG4201]')`));
  await evaluate(`$setValue(${card(PUB_MATCHED, 9001)}.querySelector('textarea'), 'Sure, done.'); $btn('Send', ${card(PUB_MATCHED, 9001)}).click();`);
  await waitFor(`!${card(PUB_MATCHED, 9001)}.querySelector('textarea')`);
  req = await lastPost("/booking-notes/multi/reply");
  check("公共邮箱 Reply：请求体带 note_id 9001", req && req.body.note_id === 9001 && req.body.address === PUB_MATCHED, JSON.stringify(req?.body));
  await evaluate(`$btn('Reply', ${card(MULTI_ONE)}).click();`);
  await waitFor(`${card(MULTI_ONE)}.querySelector('textarea')`);
  await evaluate(`$setValue(${card(MULTI_ONE)}.querySelector('textarea'), 'Hello'); $btn('Send', ${card(MULTI_ONE)}).click();`);
  await waitFor(`!${card(MULTI_ONE)}.querySelector('textarea')`);
  req = await lastPost("/booking-notes/multi/reply");
  check("普通卡 Reply：请求体只有 address / body（没有 note_id 键）", req && JSON.stringify(Object.keys(req.body).sort()) === '["address","body"]', JSON.stringify(req?.body));

  // Phone AI 卡：按号码搜、Assign 不带 note_id。
  await evaluate(`$btn('Assign to order', ${card(VOICE_MORNING)}).click();`);
  await waitFor(`${card(VOICE_MORNING)}.querySelector('[data-order-search] input')`);
  await evaluate(`$setValue(${card(VOICE_MORNING)}.querySelector('[data-order-search] input'), '702-555-0122');`);
  check("Phone AI 卡：按回电号码搜到 ZZ Test Kenji", await waitFor(`${card(VOICE_MORNING)}.querySelector('[data-search-row="ZZG4203"]')`));
  await evaluate(`${card(VOICE_MORNING)}.querySelector('[data-search-row="ZZG4203"] input').click(); $btn('Move', ${card(VOICE_MORNING)}).click();`);
  await waitFor(`!${card(VOICE_MORNING)}.querySelector('[data-order-search]')`);
  req = await lastPost("/booking-notes/multi/assign");
  check("Phone AI 卡 Move：按号码、不带 note_id", req && req.body.address === VOICE_MORNING && req.body.order_number === "ZZG4203" && !("note_id" in req.body), JSON.stringify(req?.body));

  // Dismiss：先问一次。
  await evaluate(`${card(VOICE_MORNING)}.querySelector('[data-dismiss]').click();`);
  check("Dismiss 先确认：Dismiss this phone message? + 说明", await waitFor(`$txt(${card(VOICE_MORNING)}.querySelector('[data-dismiss-confirm]')).startsWith('Dismiss this phone message?Use this only if it is not about any booking (ads, spam, wrong number). It leaves Multi Orders and is kept in the log only.')`));
  await evaluate(`$btn('Dismiss', ${card(VOICE_MORNING)}.querySelector('[data-dismiss-confirm]')).click();`);
  await waitFor(`!${card(VOICE_MORNING)}.querySelector('[data-dismiss-confirm]')`);
  req = await lastPost("/booking-notes/multi/dismiss");
  check("Phone AI Dismiss：POST /multi/dismiss {address}（不带 note_id）", req && JSON.stringify(req.body) === JSON.stringify({ address: VOICE_MORNING }), JSON.stringify(req?.body));
  await evaluate(`${card(PUB_UNMATCHED, 9002)}.querySelector('[data-dismiss]').click();`);
  check("公共邮箱 Dismiss 确认写 email", await waitFor(`$txt(${card(PUB_UNMATCHED, 9002)}.querySelector('[data-dismiss-confirm]')).startsWith('Dismiss this email?')`));
  await evaluate(`$btn('Dismiss', ${card(PUB_UNMATCHED, 9002)}.querySelector('[data-dismiss-confirm]')).click();`);
  await waitFor(`!${card(PUB_UNMATCHED, 9002)}.querySelector('[data-dismiss-confirm]')`);
  req = await lastPost("/booking-notes/multi/dismiss");
  check("公共邮箱 Dismiss：带 note_id 9002", req && req.body.address === PUB_UNMATCHED && req.body.note_id === 9002, JSON.stringify(req?.body));
  await ctl({ dismiss409: true });
  await evaluate(`${card(VOICE_MORNING)}.querySelector('[data-dismiss]').click();`);
  await waitFor(`${card(VOICE_MORNING)}.querySelector('[data-dismiss-confirm]')`);
  await evaluate(`$btn('Dismiss', ${card(VOICE_MORNING)}.querySelector('[data-dismiss-confirm]')).click();`);
  check("Dismiss 被后端退回（409）：detail 原样红字，确认框留着", await waitFor(`${card(VOICE_MORNING)}.querySelector('[data-dismiss-confirm] [role=alert]')?.textContent === 'Only Phone AI messages can be dismissed for this number.'`));
  await ctl({ dismiss409: false });

  // ── Notice 链接 ?multi_orders= ──
  await openDashboard(`?multi_orders=${encodeURIComponent(VOICE_MORNING)}`);
  check("?multi_orders=<号码>：那张卡粉色描边亮", await waitFor(`${card(VOICE_MORNING)}?.dataset.highlight === 'true' && getComputedStyle(${card(VOICE_MORNING)}).boxShadow.includes('236, 72, 153')`));
  check("只亮那一张", await evaluate(`return document.querySelectorAll('[data-highlight]').length === 1;`));
  await sleep(3400);
  check("3 秒后描边退掉", await evaluate(`return !${card(VOICE_MORNING)}.dataset.highlight;`));
  await openDashboard(`?multi_orders=${encodeURIComponent("+19999999999")}`);
  await sleep(500);
  check("号码不在列表里：什么都不亮、不报错", await evaluate(`return document.querySelectorAll('[data-highlight]').length === 0;`));

  // ── 手机版 ──
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await openDashboard();
  await waitFor(`${card(PUB_UNMATCHED, 9002)}`);
  check("手机：对不上卡 Take action / Dismiss 收进 ⋯", await evaluate(`const c = ${card(PUB_UNMATCHED, 9002)}; const m = c.querySelector('[data-phone-more]'); return !!m && m.getClientRects().length > 0 && !$btn('Take action', c) && !$btn('Not a guest', c);`));
  await evaluate(`${card(PUB_UNMATCHED, 9002)}.querySelector('[data-phone-more]').click();`);
  check("手机：点 ⋯ 出 Take action 和 Not a guest — dismiss", await waitFor(`(() => { const m = ${card(PUB_UNMATCHED, 9002)}.querySelector('[data-phone-more-menu]'); return m && m.textContent.includes('Take action') && m.textContent.includes('Not a guest — dismiss'); })()`));
  check("手机：普通卡 Take action 照旧露着（没收进 ⋯）", await evaluate(`return !!$btn('Take action', ${card(MULTI_ONE)}) && !${card(MULTI_ONE)}.querySelector('[data-phone-more]');`));
  check("手机：整页不左右晃", await evaluate(`return document.documentElement.scrollWidth <= window.innerWidth;`), await evaluate(`return document.documentElement.scrollWidth + ' > ' + window.innerWidth;`));
  await cdp("Emulation.clearDeviceMetricsOverride");

  // ── 旧后端（没有 G422 键）：照旧画 ──
  await ctl({ g422: false });
  await openDashboard();
  await waitFor(`${card(MULTI_ONE)}`);
  check("旧后端没有新键：卡片全是普通卡，没有 Subject / Dismiss / Phone AI", await evaluate(`return [...document.querySelectorAll('[data-address]')].every(c => c.dataset.cardKind === 'normal') && !document.querySelector('[data-subject],[data-dismiss],[data-voice-body]');`));
  await ctl({ g422: true });

  // ── Settings › Public Mailboxes ──
  await goto(`${APP}/settings/public-mailboxes`);
  await waitFor(`document.querySelector('[data-pm-block=prefixes]')`, 60000);
  await evaluate(HELPERS);
  check("名单页：三块，块名 Start of address / Public addresses / Not public", (await evaluate(`return [...document.querySelectorAll('[data-pm-block] h2')].map(h => h.textContent).join('|');`)) === "Start of address|Public addresses|Not public");
  check("名单页：读出存好的（5 words / 1 address / 0 addresses、None yet）", (await evaluate(`return [...document.querySelectorAll('[data-pm-count]')].map($txt).join('|');`)) === "10 words|1 address|0 addresses" && (await evaluate(`return $txt(document.querySelector('[data-pm-block=exceptions]')).includes('None yet');`)));
  check("名单页：Save 一开始灰着；只有一个 Save（页面底部）", await evaluate(`return document.querySelectorAll('[data-pm-save]').length === 1 && document.querySelector('[data-pm-save]').disabled;`));
  const blk = (k) => `document.querySelector('[data-pm-block=${k}]')`;
  await evaluate(`$setValue(${blk("prefixes")}.querySelector('input'), 'ab c'); ${blk("prefixes")}.querySelector('[data-pm-add]').click();`);
  check("开头词只收字母：Letters only (a–z), no spaces.", await waitFor(`$txt(${blk("prefixes")}.querySelector('[role=alert]')) === 'Letters only (a–z), no spaces.'`));
  await evaluate(`$setValue(${blk("prefixes")}.querySelector('input'), 'service'); ${blk("prefixes")}.querySelector('[data-pm-add]').click();`);
  check("重复：Already on the list.", await waitFor(`$txt(${blk("prefixes")}.querySelector('[role=alert]')) === 'Already on the list.'`));
  await evaluate(`$setValue(${blk("prefixes")}.querySelector('input'), 'Agency'); ${blk("prefixes")}.querySelector('[data-pm-add]').click();`);
  check("Add 灰绿 #6b8e74、只先加在页面上（虚线 New），Save 亮起 + Unsaved changes", await waitFor(`${blk("prefixes")}.querySelector('[data-pm-chip=agency][data-added]')`) && (await evaluate(`return getComputedStyle(${blk("prefixes")}.querySelector('[data-pm-add]')).backgroundColor === 'rgb(107, 142, 116)' && !document.querySelector('[data-pm-save]').disabled && document.body.textContent.includes('Unsaved changes') && getComputedStyle(document.querySelector('[data-pm-save]')).backgroundColor === 'rgb(59, 130, 246)';`)) && !(await lastPost("/booking-notes/multi/public-mailboxes")));
  await evaluate(`${blk("prefixes")}.querySelector('[data-pm-chip=info] button').click();`);
  check("× 先划线、出 Undo", await waitFor(`${blk("prefixes")}.querySelector('[data-pm-chip=info][data-removed]') && ${blk("prefixes")}.querySelector('[data-pm-chip=info] button').textContent === 'Undo'`));
  await evaluate(`${blk("prefixes")}.querySelector('[data-pm-chip=info] button').click();`);
  check("Undo 回来", await waitFor(`!${blk("prefixes")}.querySelector('[data-pm-chip=info][data-removed]')`));
  await evaluate(`${blk("prefixes")}.querySelector('[data-pm-chip=info] button').click();`);
  await evaluate(`$setValue(${blk("exceptions")}.querySelector('input'), 'info.jane@zztest.example'); ${blk("exceptions")}.querySelector('[data-pm-add]').click();`);
  await evaluate(`document.querySelector('[data-pm-save]').click();`);
  check("Save：Saved 绿字", await waitFor(`$txt(document.querySelector('[data-pm-result]')) === 'Saved' && getComputedStyle(document.querySelector('[data-pm-result] span')).color === 'rgb(74, 222, 128)'`));
  const put = (await mockLog()).filter((e) => e.path === "/booking-notes/multi/public-mailboxes" && e.method === "PUT").pop();
  check("Save：一次 PUT 整份三张单（加的进、划掉的出）", put && put.body.prefixes.includes("agency") && !put.body.prefixes.includes("info") && put.body.exceptions.join() === "info.jane@zztest.example" && put.body.emails.join() === "yoko@zztest-qsm.example", JSON.stringify(put?.body));
  check("存完：New / 划线都没了，Save 又灰", await evaluate(`return !document.querySelector('[data-added],[data-removed]') && document.querySelector('[data-pm-save]').disabled;`));
  await evaluate(`$setValue(${blk("exceptions")}.querySelector('input'), 'yoko@zztest-qsm.example'); ${blk("exceptions")}.querySelector('[data-pm-add]').click();`);
  await evaluate(`document.querySelector('[data-pm-save]').click();`);
  check("后端 400：红字 Not saved. + 后端那句英文，改动留着", await waitFor(`$txt(document.querySelector('[data-pm-result]')) === 'Not saved. “yoko@zztest-qsm.example” is in both Public addresses and Not public.' && getComputedStyle(document.querySelector('[data-pm-result] [role=alert]')).color === 'rgb(248, 113, 113)'`) && (await evaluate(`return !!document.querySelector('[data-pm-chip="yoko@zztest-qsm.example"][data-added]');`)));
  // Ignored senders（12-11）：第四块，另一个接口；默认 404 ⇒ 不出。
  check("Ignored senders：后端 404 ⇒ 不出这块、说明里不出那一句", await evaluate(`return !document.querySelector('[data-pm-block=ignored]') && !document.querySelector('[data-pm-ignored-intro]');`));
  await ctl({ ignored: true, ignored400: false });
  await goto(`${APP}/settings/public-mailboxes`);
  await waitFor(`document.querySelector('[data-pm-block=ignored]')`, 60000);
  await evaluate(HELPERS);
  check("Ignored senders：第四块，排在 Not public 下面", (await evaluate(`return [...document.querySelectorAll('[data-pm-block] h2')].map(h => h.textContent).join('|');`)) === "Start of address|Public addresses|Not public|Ignored senders");
  check("Ignored senders：读出 3 个种子地址 + 说明原文", (await evaluate(`return $txt(${blk("ignored")}.querySelector('[data-pm-count]'));`)) === "3 addresses" && (await evaluate(`return [...${blk("ignored")}.querySelectorAll('[data-pm-chip]')].map(c => c.dataset.pmChip).join('|');`)) === "noreply@rezdy.com|no-reply@reply.getyourguide.com|no-reply@ticketure.com" && (await evaluate(`return ${blk("ignored")}.textContent.includes('Email from these addresses is not taken in (no order thread, no card). Add the full address.');`)));
  check("Ignored senders：页头说明多一句", (await evaluate(`return $txt(document.querySelector('[data-pm-ignored-intro]'));`)) === "Add an address under Ignored senders to stop its emails coming in (e.g. booking-platform notifications).");
  await evaluate(`$setValue(${blk("ignored")}.querySelector('input'), 'rezdy.com'); ${blk("ignored")}.querySelector('[data-pm-add]').click();`);
  check("Ignored senders：不是完整地址 ⇒ Enter a full email address.", await waitFor(`$txt(${blk("ignored")}.querySelector('[role=alert]')) === 'Enter a full email address.'`));
  const xss = '<b>zz</b>"q@zztest.example';
  await evaluate(`$setValue(${blk("ignored")}.querySelector('input'), ${JSON.stringify(xss)}); ${blk("ignored")}.querySelector('[data-pm-add]').click();`);
  check("Ignored senders：带 < > \" 的地址只当文字显示（不出 <b>）", await waitFor(`[...${blk("ignored")}.querySelectorAll('[data-pm-chip][data-added]')].some(c => c.dataset.pmChip === ${JSON.stringify(xss)} && c.textContent.includes(${JSON.stringify(xss)}) && !c.querySelector('b'))`));
  await evaluate(`${blk("ignored")}.querySelector('[data-pm-chip="noreply@rezdy.com"] button').click();`);
  const putsBefore = (await mockLog()).filter((e) => e.method === "PUT").length;
  await evaluate(`document.querySelector('[data-pm-save]').click();`);
  check("Ignored senders Save：Saved 绿字", await waitFor(`$txt(document.querySelector('[data-pm-result]')) === 'Saved' && getComputedStyle(document.querySelector('[data-pm-result] span')).color === 'rgb(74, 222, 128)'`));
  let puts = (await mockLog()).filter((e) => e.method === "PUT").slice(putsBefore);
  check("Ignored senders Save：只 PUT ignored-senders 一次（三张名单没改不 PUT），emails = 去掉划掉的 + 新加的", puts.length === 1 && puts[0].path === "/booking-notes/multi/ignored-senders" && JSON.stringify(puts[0].body) === JSON.stringify({ emails: ["no-reply@reply.getyourguide.com", "no-reply@ticketure.com", xss] }), JSON.stringify(puts));
  check("Ignored senders 存完：3 addresses、没有 New / 划线、Save 又灰", (await evaluate(`return $txt(${blk("ignored")}.querySelector('[data-pm-count]'));`)) === "3 addresses" && (await evaluate(`return !document.querySelector('[data-added],[data-removed]') && document.querySelector('[data-pm-save]').disabled;`)));
  await ctl({ ignored400: true });
  await evaluate(`$setValue(${blk("ignored")}.querySelector('input'), 'alerts@zztest.example'); ${blk("ignored")}.querySelector('[data-pm-add]').click();`);
  await evaluate(`document.querySelector('[data-pm-save]').click();`);
  check("Ignored senders 400：红字写明 Ignored senders not saved. + 后端原话，改动留着", await waitFor(`$txt(document.querySelector('[data-pm-result]')) === 'Ignored senders not saved. This address cannot be ignored.' && getComputedStyle(document.querySelector('[data-pm-result] [role=alert]')).color === 'rgb(248, 113, 113)'`) && (await evaluate(`return !!document.querySelector('[data-pm-chip="alerts@zztest.example"][data-added]');`)));
  // 一好一坏：三张名单 400（同一地址在两块）、Ignored senders 存上。
  await ctl({ ignored400: false });
  await evaluate(`$setValue(${blk("exceptions")}.querySelector('input'), 'yoko@zztest-qsm.example'); ${blk("exceptions")}.querySelector('[data-pm-add]').click();`);
  const putsBefore2 = (await mockLog()).filter((e) => e.method === "PUT").length;
  await evaluate(`document.querySelector('[data-pm-save]').click();`);
  check("两部分一起存、一好一坏：红字 Public mailbox lists not saved. + 原话，绿字 Ignored senders saved.", await waitFor(`$txt(document.querySelector('[data-pm-result]')) === 'Public mailbox lists not saved. “yoko@zztest-qsm.example” is in both Public addresses and Not public. Ignored senders saved.'`) && (await evaluate(`const r = document.querySelector('[data-pm-result]'); return getComputedStyle(r.querySelector('[data-pm-part=lists] [role=alert]')).color === 'rgb(248, 113, 113)' && getComputedStyle(r.querySelector('[data-pm-part=ignored] span')).color === 'rgb(74, 222, 128)';`)), await evaluate(`return $txt(document.querySelector('[data-pm-result]'));`));
  puts = (await mockLog()).filter((e) => e.method === "PUT").slice(putsBefore2);
  check("一好一坏：两个接口各 PUT 一次；存上的 New 清掉，没存上的（Not public 那条）留着、Save 还亮", puts.map((e) => e.path).sort().join() === "/booking-notes/multi/ignored-senders,/booking-notes/multi/public-mailboxes" && (await evaluate(`return !${blk("ignored")}.querySelector('[data-added]') && !!${blk("exceptions")}.querySelector('[data-pm-chip="yoko@zztest-qsm.example"][data-added]') && !document.querySelector('[data-pm-save]').disabled;`)), JSON.stringify(puts.map((e) => e.path)));
  await ctl({ ignored: false });

  // 手机：说明收进 i、Add 默认收起。
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await goto(`${APP}/settings/public-mailboxes`);
  await waitFor(`document.querySelector('[data-pm-block=prefixes]')`, 60000);
  check("手机：说明收进 i、Add 那行默认收起（+ Add）、开头词只露 8 个 + Show all", await evaluate(`const b = document.querySelector('[data-pm-block=prefixes]'); return !!b.querySelector('[data-phone-info]') && b.querySelector('form').getClientRects().length === 0 && [...b.querySelectorAll('button')].some(x => x.textContent === '+ Add' && x.getClientRects().length) && [...b.querySelectorAll('[data-pm-chip]')].filter(c => c.getClientRects().length).length === 8 && b.textContent.includes('Show all');`));
  check("手机：名单页不左右晃", await evaluate(`return document.documentElement.scrollWidth <= window.innerWidth;`));
  await cdp("Emulation.clearDeviceMetricsOverride");

  // 侧栏：Notifications 下面一项 Public Mailboxes；staff 看不到、页面 Admin access required。
  await goto(`${APP}/dashboard`);
  await waitFor(`document.querySelector('nav[aria-label=Main] button[aria-label="Open menu"]')`, 30000);
  await evaluate(`document.querySelector('nav[aria-label=Main] button[aria-label="Open menu"]').click();`);
  await waitFor(`document.querySelector('a[href="/settings/notifications"]')`, 10000);
  check("侧栏 Settings：Notifications 下面一项是 Public Mailboxes", await evaluate(`const a = [...document.querySelectorAll('a[href^="/settings/"]')].map(x => x.getAttribute('href')); const i = a.indexOf('/settings/notifications'); return i >= 0 && a[i + 1] === '/settings/public-mailboxes';`), await evaluate(`return JSON.stringify([...document.querySelectorAll('a[href^="/settings/"]')].map(x => x.getAttribute('href')));`));
  await ctl({ role: "staff" });
  await goto(`${APP}/settings/public-mailboxes`);
  check("Public Mailboxes 按角色藏（staff）：直接打网址只见 Admin access required，不出名单、没有 Save", await waitFor(`document.body.textContent.includes('Admin access required')`, 30000) && !(await evaluate(`return !!document.querySelector('[data-pm-block],[data-pm-save]');`)));
  check("Public Mailboxes 按角色藏（staff）：侧栏没有 Public Mailboxes", !(await evaluate(`return !!document.querySelector('a[href="/settings/public-mailboxes"]');`)));
  await ctl({ role: "supervisor" });
  await goto(`${APP}/settings/public-mailboxes`);
  check("Public Mailboxes 按角色藏（supervisor，没有 supervisorVisible）：直接打网址只见 Admin access required，不出名单、没有 Save", await waitFor(`document.body.textContent.includes('Admin access required')`, 30000) && !(await evaluate(`return !!document.querySelector('[data-pm-block],[data-pm-save]');`)));
  check("Public Mailboxes 按角色藏（supervisor，没有 supervisorVisible）：侧栏没有 Public Mailboxes", !(await evaluate(`return !!document.querySelector('a[href="/settings/public-mailboxes"]');`)));
  await ctl({ role: "superadmin" });
  await goto(`${APP}/settings/public-mailboxes`);
  check("Public Mailboxes 按角色（superadmin）：页面出三块名单", await waitFor(`document.querySelectorAll('[data-pm-block]').length === 3`, 30000));
  await evaluate(`document.querySelector('nav[aria-label=Main] button[aria-label="Open menu"]')?.click(); return 1;`);
  check("Public Mailboxes 按角色（superadmin）：侧栏有 Public Mailboxes", await waitFor(`document.querySelector('a[href="/settings/public-mailboxes"]')`, 10000));
  await ctl({ role: "admin" });
}

async function main() {
  const chrome = spawn(CHROME, [
    "--headless=new",
    "--disable-gpu",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, "chrome-profile-g422")}`,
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
    // 离开名单页时有没存的改动会弹 beforeunload / confirm：headless 里直接答应。
    if (msg.method === "Page.javascriptDialogOpening") {
      ws.send(JSON.stringify({ id: ++msgId, method: "Page.handleJavaScriptDialog", params: { accept: true } }));
      return;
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
  } finally {
    ws.close();
    chrome.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
