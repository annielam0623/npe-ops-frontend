// 用 Chrome DevTools 协议驱动 headless Chrome，检查 Dashboard 的任务框（任务包阶段三）。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const path = require("path");
const { SELECT_HELPERS } = require("./select-menu-helper");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9334;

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

const HELPERS = SELECT_HELPERS + `
window.$q = (s, root=document) => root.querySelector(s);
window.$btn = (text, root=document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === text);
window.$tasksSection = () => document.querySelector('section[aria-label="My tasks"]') || document.querySelector('section[aria-label="Today\\'s tasks"]');
window.$li = (text, root=document) => [...root.querySelectorAll('li')].find(li => li.textContent.includes(text));
window.$dialog = () => document.querySelector('[role=dialog]');
window.$msgs = () => document.getElementById('messages-title')?.closest('section');
window.$vcur = (root) => root?.querySelector('[data-visibility-control] [role=radio][aria-checked=true]')?.dataset.visibility;
window.$vset = (root, v) => root.querySelector('[data-visibility-control] [data-visibility="' + v + '"]').click();
// 时间线框里完整看得见的任务行（G202：一次露 3 条）。
window.$visibleRows = (root) => {
  const box = root.querySelector('[data-timeline-scroll]');
  const r = box.getBoundingClientRect();
  return [...box.querySelectorAll('li[data-task-id]')].filter((li) => {
    const b = li.getBoundingClientRect();
    return b.height > 0 && b.top >= r.top - 1 && b.bottom <= r.bottom + 1;
  }).map((li) => li.textContent);
};
// 任务行（不含 Handovers / Notice 里同名的那几行）。
window.$row = (text, root = document) => [...root.querySelectorAll('li[data-task-id]')].find((li) => li.textContent.includes(text));
window.$part = (name, root = $tasksSection()) => root.querySelector('[data-timeline-part=' + name + ']');
window.$parts = (root = $tasksSection()) => [...root.querySelectorAll('[data-timeline-part]')].map((c) => c.dataset.timelinePart).join();
window.$setValue = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
`;
async function helpers() {
  await evaluate(HELPERS);
}
async function openDashboard() {
  await goto(`${APP}/dashboard`);
  await waitFor(
    "document.querySelector('section[aria-label=\"My tasks\"]') || document.querySelector('section[aria-label=\"Today\\'s tasks\"]') || document.body.textContent.includes('Staff access required')",
  );
  await helpers();
}

// ── Today's team 在线同事 + 站内消息（Annie 2026-10-30「两件都动手」；后端没上，mock 照前端提的形状）──
async function runMessaging() {
  const msgs = async () => (await fetch(`${MOCK}/__messages`)).json();
  const row = (name) => `document.querySelector('[data-team-row="${name}"]')`;
  // 员工 Lizzie，开关默认只 Super Admin：不出 Online now，名字不能点
  await ctl({ reset: true, fail401: false, failGet: false, notReady: false, now: null, perms: null, legacyShape: false, handoverAgeH: null, confirmNotices: false, me: "lizzie", supervisor: false, admin: false, superadmin: false, notices: true, teamOnline: true, directMsg: true, gates: "open", gateVis: { team_messages_direct: "super_admin_only" } });
  await openDashboard();
  await waitFor("document.querySelector('[data-today-team] [data-team-row]')", 20000);
  await sleep(1500);
  check("消息功能开关（默认只 Super Admin）：员工没有 Online now、名字不能点", await evaluate("return !document.querySelector('[data-online-now]') && !document.querySelector('[data-team-message]');"));
  // 标题下的提示（Annie 2026-12-28「点击在线的名字可以发message给他」）
  const HINT = "document.querySelector('[data-today-team] [data-team-hint]')";
  check("提示 · 对我关着：不出", await evaluate(`return !${HINT};`));
  // 开给员工
  await ctl({ gates: "open", gateVis: { team_messages_direct: "staff", dashboard_today_team: "staff" } });
  await openDashboard();
  // 排班名单（5 人）画完再判：名单还在载入时，排班的人会先算进 Online now。
  await waitFor("document.querySelector('[data-online-now]') && document.querySelectorAll('[data-today-team] [data-team-row]').length === 5", 20000);
  check("Online now：登录了、不在排班名单里的员工（ZZ Test Admin、Mia），A–Z；排班的人（Jing）不重复", await evaluate("const r = [...document.querySelectorAll('[data-online-row]')].map(x => x.dataset.onlineRow); return JSON.stringify(r) === JSON.stringify(['Mia', 'ZZ Test Admin']);"), await evaluate("return JSON.stringify([...document.querySelectorAll('[data-online-row]')].map(x => x.dataset.onlineRow));"));
  check("排班名单里在线的人（Jing）名字能点、带绿点；没在线的（Nadia）不能点；自己那一行不能点", await evaluate(`return !!${row("Jing")}?.querySelector('[data-team-message]') && !!${row("Jing")}?.querySelector('[data-team-online]') && !${row("Nadia")}?.querySelector('[data-team-message]') && !${row("Lizzie")}?.querySelector('[data-team-message]');`));
  check("提示 · 有同事在线：标题下面一句 Click an online name to send a message.（电脑）", await evaluate(`const h = ${HINT}; const t = document.querySelector('[data-today-team] h2').getBoundingClientRect(); return h?.innerText.trim() === 'Click an online name to send a message.' && h.getBoundingClientRect().top >= t.bottom - 6 && h.getBoundingClientRect().bottom <= document.querySelector('[data-team-row]').getBoundingClientRect().top;`), await evaluate(`return ${HINT}?.innerText;`));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(400);
  check("提示 · 手机宽 390：Tap an online name to message.，在屏幕里，整页不左右晃", await evaluate(`const h = ${HINT}; const r = h?.getBoundingClientRect(); return h?.innerText.trim() === 'Tap an online name to message.' && r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;`), await evaluate(`return ${HINT}?.innerText + ' ' + document.documentElement.scrollWidth;`));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(300);
  // 点 Mia（没登记 Email）：黄字，Send 蓝色，先灰
  await evaluate("document.querySelector('[data-online-row=\"Mia\"] button').click();");
  await waitFor("document.querySelector('[data-team-message-dialog]')");
  check("发消息小框：标题 Message Mia；没 Email 写黄字；Send 是蓝色、没写字时灰", await evaluate("const d = document.querySelector('[data-team-message-dialog]'); const send = [...d.querySelectorAll('button')].find(b => b.textContent === 'Send'); return d.querySelector('h2').textContent === 'Message Mia' && d.querySelector('[data-no-email]').textContent.includes('No email on file') && getComputedStyle(send).backgroundColor === 'rgb(59, 130, 246)' && send.disabled;"));
  await evaluate("const t = document.querySelector('[data-team-message-dialog] textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, 'ZZ test: please check the 3pm list'); t.dispatchEvent(new Event('input', { bubbles: true }));");
  await sleep(200);
  await evaluate("[...document.querySelectorAll('[data-team-message-dialog] button')].find(b => b.textContent === 'Send').click();");
  await waitFor("document.querySelector('[data-team-message-dialog] [role=status]')");
  let m = await msgs();
  check("Send：POST /api/team/messages {to_user_id: 34, body}；绿字 Sent（没 Email 不写 emailed）", m.length === 1 && m[0].kind === "send" && m[0].to_user_id === 34 && m[0].body === "ZZ test: please check the 3pm list" && (await evaluate("const s = document.querySelector('[data-team-message-dialog] [role=status]'); return s.textContent === '✓ Sent.' && getComputedStyle(s).color === 'rgb(74, 222, 128)';")), JSON.stringify(m));
  check("置顶 109：没 Team Email（后端 email.no_email）⇒ Sent 下面灰字 No email on file, so it was not emailed.，不是红字", await evaluate("const g = document.querySelector('[data-team-message-dialog] [data-message-email]'); return !!g && g.dataset.messageEmail === 'no_email' && g.textContent === 'No email on file, so it was not emailed.' && g.className.includes('text-white/55');"));
  await evaluate("[...document.querySelectorAll('[data-team-message-dialog] button')].find(b => b.textContent === 'Close').click();");
  // 点 Jing（排班名单里、有 Email）
  await evaluate(`${row("Jing")}.querySelector('[data-team-message]').click();`);
  await waitFor("document.querySelector('[data-team-message-dialog]')");
  check("排班的人也能点：Message Jing，有 Email 不出黄字，写 also gets it by email", await evaluate("const d = document.querySelector('[data-team-message-dialog]'); return d.querySelector('h2').textContent === 'Message Jing' && !d.querySelector('[data-no-email]') && d.textContent.includes('gets it by email');"));
  // 置顶 109：有 Email 发出 ⇒ 「✓ Sent — also emailed.」；发信出错（email.failed）⇒ 仍是绿字 Sent（站内已写），下面红字 The email could not be sent.
  const typeMsg = "const t = document.querySelector('[data-team-message-dialog] textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, 'ZZ test: email check'); t.dispatchEvent(new Event('input', { bubbles: true }));";
  const sendMsg = "[...document.querySelectorAll('[data-team-message-dialog] button')].find(b => b.textContent === 'Send').click();";
  await evaluate(typeMsg); await sleep(200); await evaluate(sendMsg);
  await waitFor("document.querySelector('[data-team-message-dialog] [role=status]')");
  check("有 Email、发出：✓ Sent — also emailed.，没有灰 / 红小字", await evaluate("const d = document.querySelector('[data-team-message-dialog]'); return d.querySelector('[role=status]').textContent === '✓ Sent — also emailed.' && !d.querySelector('[data-message-email]');"));
  await ctl({ msgEmailFail: true });
  await evaluate(typeMsg); await sleep(200); await evaluate(sendMsg);
  await waitFor("document.querySelector('[data-team-message-dialog] [data-message-email]')");
  check("发信出错：绿字 ✓ Sent.，下面红字 The email could not be sent. They'll only see it in their Notice.", await evaluate("const d = document.querySelector('[data-team-message-dialog]'); const r = d.querySelector('[data-message-email]'); return d.querySelector('[role=status]').textContent === '✓ Sent.' && r.dataset.messageEmail === 'failed' && r.textContent.includes('The email could not be sent.') && getComputedStyle(r).color === 'rgb(248, 113, 113)';"));
  await ctl({ msgEmailFail: false, msgLegacy: true });
  await evaluate(typeMsg); await sleep(200); await evaluate(sendMsg);
  await sleep(800);
  check("旧后端（只有 emailed）：照旧 ✓ Sent — also emailed.", await evaluate("const d = document.querySelector('[data-team-message-dialog]'); return d.querySelector('[role=status]')?.textContent === '✓ Sent — also emailed.' && !d.querySelector('[data-message-email]');"));
  await ctl({ msgLegacy: false });
  await evaluate("[...document.querySelectorAll('[data-team-message-dialog] button')].find(b => b.textContent === 'Close').click();");
  // Notice 里的站内消息（昨天来的也在）：Message 标签、全文、Reply 站内回复
  await waitFor("document.querySelector('[data-message-body]')", 15000);
  check("Notice：同事的站内消息（昨天来的、没读）显示，标签 Message，全文分行", await evaluate("const b = document.querySelector('[data-message-body]'); const li = b.closest('li'); return li.textContent.includes('Jing sent you a message') && li.textContent.toLowerCase().includes('message') && b.textContent.includes('They asked about bags.');"));
  await evaluate("[...document.querySelector('[data-message-body]').closest('li').querySelectorAll('button')].find(b => b.textContent === 'Reply').click();");
  await waitFor("document.querySelector('textarea[aria-label=Reply]')");
  await evaluate("const t = document.querySelector('textarea[aria-label=Reply]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, 'ZZ test: on it'); t.dispatchEvent(new Event('input', { bubbles: true }));");
  await sleep(200);
  await evaluate("[...document.querySelector('[data-message-body]').closest('li').querySelectorAll('button')].find(b => b.textContent === 'Send').click();");
  await waitFor("document.querySelector('[data-message-body]').closest('li').querySelector('[role=status]')");
  m = await msgs();
  check("Reply：POST /api/team/messages/7/reply {body}，绿字 Reply sent", m.some((x) => x.kind === "reply" && x.id === 7 && x.body === "ZZ test: on it") && (await evaluate("return document.querySelector('[data-message-body]').closest('li').querySelector('[role=status]').textContent === '✓ Reply sent.';")), JSON.stringify(m));
  // 发送失败：后端 400 原话红字
  await evaluate(`${row("Jing")}.querySelector('[data-team-message]').click();`);
  await waitFor("document.querySelector('[data-team-message-dialog]')");
  await ctl({ msgFail: true });
  await evaluate("const t = document.querySelector('[data-team-message-dialog] textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, 'x'); t.dispatchEvent(new Event('input', { bubbles: true }));");
  await sleep(200);
  await evaluate("[...document.querySelectorAll('[data-team-message-dialog] button')].find(b => b.textContent === 'Send').click();");
  await waitFor("document.querySelector('[data-team-message-dialog] [role=alert]')");
  check("发送失败：红字 Not sent — 后端原话", await evaluate("return document.querySelector('[data-team-message-dialog] [role=alert]').textContent === 'Not sent — Write a message first.';"));
  await ctl({ msgFail: false });
  await evaluate("[...document.querySelectorAll('[data-team-message-dialog] button')].find(b => b.textContent === 'Cancel').click();");
  // 只有自己在线：名单空，不出提示
  await ctl({ teamOnline: "alone" });
  await openDashboard();
  await waitFor("document.querySelector('[data-online-now]') && document.querySelectorAll('[data-today-team] [data-team-row]').length === 5", 20000);
  check("提示 · 只有自己在线：写 No one else is online.，不出提示", await evaluate(`return document.querySelector('[data-online-now]').textContent.includes('No one else is online.') && !${HINT};`));
  // 开关没对我开（后端 403）：不出 Online now，名字不能点
  await ctl({ teamOnline: "403" });
  await openDashboard();
  await waitFor("document.querySelector('[data-today-team] [data-team-row]')", 20000);
  await sleep(1500);
  check("提示 · 在线名单 403：不出", await evaluate(`return !${HINT};`));
  check("在线名单 403（开关没对我开）：Today's team 照旧，不出 Online now、名字不能点", await evaluate("return !document.querySelector('[data-online-now]') && !document.querySelector('[data-team-message]');"));
  // 后端没上（404）：不出 Online now，名字不能点，Today's team 照旧
  await ctl({ teamOnline: false });
  await openDashboard();
  await waitFor("document.querySelector('[data-today-team] [data-team-row]')", 20000);
  await sleep(1500);
  check("提示 · 在线名单 404：不出", await evaluate(`return !${HINT};`));
  check("后端在线名单没上（404）：Today's team 照旧，不出 Online now、名字不能点", await evaluate("return !document.querySelector('[data-online-now]') && !document.querySelector('[data-team-message]');"));
  await ctl({ reset: true, teamOnline: false, directMsg: false, gates: "open", gateVis: {} });
}

/**
 * 点 Mark all as read，等能 Got it 的每一条的已读 POST 都到了 mock、面板上也拿掉了（最多 10 秒），再多等 300ms
 * （不该有的 POST 要出也出来了）。原来固定睡 700ms，机器忙时一条 POST 都还没到。等不到不报错，交给后面的检查判断。
 */
async function markAllAndSettle(NOTICE, from) {
  const canGot = `[...${NOTICE}.querySelectorAll('li')].filter(l => l.dataset.noticeKind !== 'handover' && $btn('Got it', l)).length`;
  const expected = await evaluate(`return ${canGot};`);
  await evaluate(`$btn('Mark all as read', ${NOTICE}).click();`);
  for (let i = 0; i < 65; i++) {
    const posts = await since(from, (e) => e.method === "POST" && /^\/api\/notices\/\d+\/read$/.test(e.path));
    if (posts.length >= expected && (await evaluate(`return ${canGot};`)) === 0) break;
    await sleep(150);
  }
  await sleep(300);
}

async function run() {
  // testPerson：名单里多一个测试用的人（is_test），每天有班；Dashboard 两块都不该出现他（Annie 2026-10-30 选 A）。
  await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, now: null, testPerson: true });
  let from = (await mockLog()).length;
  await openDashboard();

  // ── 员工视角：Lizzie（Pre-closer） ──
  // Dashboard 改版（Annie 2026-10-20，preview v15）：My tasks 和 Notice 在 My shortcuts / Messages 下面，My tasks 标题带蓝点。
  check(
    "改版（2026-10-24）：My tasks 在 Messages 下面（员工视角，Annie 原顺序：Messages 在前）、Daily Operation Report 上面；标题带蓝色强调点",
    await evaluate(`const secs = [...document.querySelectorAll('main section')]; const idx = (f) => secs.findIndex(f); const sc = idx((s) => s.getAttribute('aria-label') === 'My shortcuts'); const ms = idx((s) => s.getAttribute('aria-labelledby') === 'messages-title'); const mt = idx((s) => s.getAttribute('aria-label') === 'My tasks'); const dr = idx((s) => s.getAttribute('aria-label') === 'Daily Operation Report'); const dot = document.querySelector('section[aria-label="My tasks"] h2 > span[aria-hidden]'); return sc === 0 && ms > sc && mt > ms && dr > mt && !!dot;`),
  );
  check("先拉 /api/me 再拉 /api/tasks/today", await (async () => {
    const l = (await mockLog()).slice(from);
    const me = l.findIndex((e) => e.path === "/api/me");
    const t = l.findIndex((e) => e.path === "/api/tasks/today");
    return me >= 0 && t > me;
  })());
  check("标题：My tasks · 9:30 AM–5:30 PM（后端 24 小时 09:30 转成 12 小时），不写现在几点、没有 NOW（G202）", await evaluate("const t = $tasksSection().querySelector('h2').textContent; return t.includes('My tasks · 9:30 AM–5:30 PM') && !/now/i.test(t) && !$tasksSection().textContent.includes('NOW');"), await evaluate("return $tasksSection().querySelector('h2').textContent;"));
  check("汇总行 2 of 6 done（6 条角色任务，不含待接受的那条）", await evaluate("return $tasksSection().textContent.includes('2 of 6 done');"));
  check("🔔 汇总条去掉了（G202 v3 没有；Annie 2026-10-30 改回 v3）", await evaluate("const t = $tasksSection().textContent; return !t.includes('due within the hour') && !t.includes('🔔');"), await evaluate("return $tasksSection().textContent.slice(0, 400);"));
  check("超时的 Send Last mins Confirmation：Overdue · was due 2:00 PM，标红底", await evaluate("const li = $li('Send Last mins Confirmation'); return li.textContent.includes('Overdue') && li.textContent.includes('2:00 PM') && li.dataset.dueStatus === 'overdue';"));
  check("已完成的两条有删除线、Done 徽章", await evaluate("const li = $li('South Lunch'); return li.querySelector('input[type=checkbox]').checked && li.textContent.includes('Done');"));
  // ── Notice 面板（Annie 2026-10-19）：待接受的交接在这里，不在 My tasks 里 ──
  const NOTICE = "document.querySelector('aside[aria-label=\"Notice\"]')";
  check("待接受的交接在 Notice 面板里：Handover 标签、谁交的、说明", await evaluate(`const t = ${NOTICE}?.textContent ?? ''; return t.includes('Handover') && t.includes('Veronica passed you') && t.includes('Check Shuttle and remind Tour Guide for Shuttle Pickup') && t.includes('From Veronica') && t.includes("didn’t get to it");`), await evaluate(`return ${NOTICE}?.textContent ?? 'no notice panel';`));
  check("My tasks 里没有黄色「Passed over to you」那一块，待接受的那条也不在清单里", await evaluate("return !$tasksSection().textContent.includes('Passed over to you') && !$li('Check Shuttle and remind Tour Guide for Shuttle Pickup', $tasksSection());"));
  check("Notice 里只有 Accept 一个按钮，没有 Decline", await evaluate(`const b = [...${NOTICE}.querySelectorAll('button')].map(x => x.textContent.trim()); return b.includes('Accept') && !b.some(t => /decline/i.test(t));`));
  check("后端没有排班提醒接口（404）：Notice 只有交接这一条、写 1 new，没有 Mark all as read", await evaluate(`const t = ${NOTICE}.textContent; return t.includes('1 new') && !t.includes('Mark all as read') && !t.includes('Schedule');`));
  check("区块顺序：My shortcuts → Notice（紧挨着、整行宽）→ 统计块 → Messages → My tasks（员工，占 2/3）", await evaluate(`const s = document.querySelector('section[aria-label="My shortcuts"]').getBoundingClientRect(); const n = ${NOTICE}.getBoundingClientRect(); const st = document.querySelector('[data-stats-row]').getBoundingClientRect(); const t = $tasksSection().getBoundingClientRect(); const m = document.getElementById('messages-title').getBoundingClientRect(); const main = document.querySelector('main').getBoundingClientRect(); return s.bottom <= n.top + 1 && n.top - s.bottom < 40 && n.width > main.width * 0.75 && n.bottom <= st.top + 1 && st.bottom <= m.top + 1 && m.bottom <= t.top + 1 && t.width > n.width * 0.55 && t.width < n.width * 0.75;`), await evaluate(`const g = (e) => Math.round(e.getBoundingClientRect().top); return JSON.stringify([g(document.querySelector('section[aria-label="My shortcuts"]')), g(${NOTICE}), g(document.querySelector('[data-stats-row]')), g($tasksSection()), g(document.getElementById('messages-title')), Math.round($tasksSection().getBoundingClientRect().width)]);`));
  // ── Today's team（Annie 2026-10-24「可以只显示今日，整周的放在页面最下面」；05 2026-10-25 定整行宽、Full week 滚到底部整周块）──
  await waitFor("document.querySelectorAll('[data-team-row]').length === 5", 8000);
  check("Today's team 和 My tasks 同一排：任务 2/3 在左、Today's team 1/3 在右、等高；下面 Daily Operation Report；整周 Schedule 在最底部（Annie 2026-10-30）", await evaluate(`const g = (s) => document.querySelector(s).getBoundingClientRect(); const team = g('[data-today-team]'); const t = $tasksSection().getBoundingClientRect(); const dor = g('section[aria-label="Daily Operation Report"]'); const sch = g('[data-dashboard-schedule]'); const main = document.querySelector('main').getBoundingClientRect(); const secs = [...document.querySelectorAll('main section')]; return Math.abs(team.top - t.top) < 2 && Math.abs(team.bottom - t.bottom) < 2 && team.left >= t.right && team.width > main.width * 0.25 && team.width < main.width * 0.4 && t.width > team.width * 1.8 && team.bottom <= dor.top + 1 && dor.bottom <= sch.top + 1 && secs[secs.length - 1].hasAttribute('data-dashboard-schedule');`), await evaluate(`const r = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; }; return JSON.stringify([r($tasksSection()), r(document.querySelector('[data-today-team]'))]);`));
  check("Today's team：每人一行（5 人），今天上班的在前；Lizzie Mid 9:30 AM – 5:30 PM，没排班的写 Off", await evaluate("const rows = [...document.querySelectorAll('[data-team-row]')]; const l = document.querySelector('[data-team-row=Lizzie]'); const offs = rows.filter((r) => r.querySelector('[data-team-off]')); const firstOff = rows.findIndex((r) => r.querySelector('[data-team-off]')); return rows.length === 5 && l.textContent.includes('Mid') && l.textContent.includes('9:30 AM – 5:30 PM') && offs.length === 2 && offs.every((r) => r.textContent.includes('Off')) && firstOff === 3;"), await evaluate("return [...document.querySelectorAll('[data-team-row]')].map((r) => r.textContent).join(' | ');"));
  check("测试用的人（is_test）：Today's team 和整周 Schedule 里都没有 ZZ Test Person", await evaluate("return ![...document.querySelectorAll('[data-team-row]')].some((r) => r.textContent.includes('ZZ Test Person')) && !document.querySelector('[aria-label=Schedule]').textContent.includes('ZZ Test Person');"));
  check("Today's team：自己那一行（Lizzie）淡蓝底", await evaluate("return document.querySelector('[data-team-row=Lizzie]').className.includes('bg-sky-400');"));
  // My schedule 3A（Annie 2026-11-19「我不要链接，就要一个按键」）：Schedule 块右上、Open schedule → 前面，跟总表页头同一个白底醒目键。
  check("My schedule 3A · Dashboard Schedule 块：Open schedule → 前面一个白底按键 My schedule →，链到 /my-schedule?week=这一周", await evaluate("const b = document.querySelector('[data-dashboard-schedule]'); const k = b.querySelector('[data-my-schedule-key]'); const open = [...b.querySelectorAll('a')].find((a) => a.textContent === 'Open schedule →'); const cs = k && getComputedStyle(k); return !!k && !!open && k.textContent === 'My schedule →' && /^\\/my-schedule\\?week=\\d{4}-\\d{2}-\\d{2}$/.test(k.getAttribute('href')) && (k.compareDocumentPosition(open) & Node.DOCUMENT_POSITION_FOLLOWING) && cs.backgroundColor === 'rgb(255, 255, 255)';"), await evaluate("return document.querySelector('[data-dashboard-schedule] [data-my-schedule-key]')?.outerHTML ?? 'none';"));
  await evaluate("window.scrollTo(0, 0); [...document.querySelectorAll('[data-today-team] button')].find((b) => b.textContent.includes('Full week')).click();");
  await sleep(1200);
  check("点「Full week ↗」：页内滚到最底部的整周排班块（滚到块顶，或页面已到底），不跳页", await evaluate("const r = document.querySelector('[data-dashboard-schedule]').getBoundingClientRect(); const atEnd = window.scrollY + innerHeight >= document.documentElement.scrollHeight - 2; return location.pathname === '/dashboard' && window.scrollY > 0 && r.top > -10 && (r.top < 200 || atEnd);"), await evaluate("return Math.round(document.querySelector('[data-dashboard-schedule]').getBoundingClientRect().top);"));
  await evaluate("window.scrollTo(0, 0);");

  // ── 统计块（Annie 2026-10-24）：四个可点的普通文字，数字小，点了页内滚到对应那块 ──
  check("统计块：Messages need reply / Tasks remaining / Handover to accept / Open reports 四项，数字对得上（6 / 4 / 1 / 0）", await evaluate(`const g = (k) => document.querySelector('[data-stat=' + k + ']')?.textContent.replace('→', '').trim(); return g('messages') === '6Messages need reply' && g('tasks') === '4Tasks remaining' && g('handovers') === '1Handover to accept' && g('reports') === '0Open reports';`), await evaluate(`return document.querySelector('[data-stats-row]')?.textContent;`));
  check("统计块是普通文字：没有底色、没有边框、不是胶囊、不用蓝色；数字 17px", await evaluate(`return [...document.querySelectorAll('[data-stat]')].every((b) => { const s = getComputedStyle(b); const n = b.querySelector('span'); return s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.borderTopWidth === '0px' && s.borderRadius === '0px' && s.color === 'rgb(255, 255, 255)' && getComputedStyle(n).fontSize === '17px'; });`));
  check("统计块占地很小：整行高度 < 40px，在 Notice 和 My tasks 之间", await evaluate(`const r = document.querySelector('[data-stats-row]').getBoundingClientRect(); const n = ${NOTICE}.getBoundingClientRect(); const t = $tasksSection().getBoundingClientRect(); return r.height < 40 && r.top >= n.bottom - 1 && r.bottom <= t.top + 1;`));
  await evaluate("window.scrollTo(0, 0);");
  await evaluate("document.querySelector('[data-stat=messages]').click();");
  await sleep(900);
  check("点 Messages need reply：页内滚到 Messages 那一块（滚到页面底也到不了顶栏下面时，至少在窗口上半屏）", await evaluate("const t = document.getElementById('messages-title').closest('section').getBoundingClientRect().top; return window.scrollY > 0 && t > 40 && t < innerHeight * 0.5;"), await evaluate("return document.getElementById('messages-title').closest('section').getBoundingClientRect().top + ' / ' + scrollY;"));
  await evaluate("window.scrollTo(0, document.body.scrollHeight);");
  await evaluate("document.querySelector('[data-stat=handovers]').click();");
  await sleep(900);
  check("点 Handover to accept：滚到 Notice", await evaluate("const t = document.querySelector('aside[aria-label=\"Notice\"]').getBoundingClientRect().top; return t > 40 && t < 200;"), await evaluate("return document.querySelector('aside[aria-label=\"Notice\"]').getBoundingClientRect().top + '';"));
  await evaluate("window.scrollTo(0, 0);");
  check("My tasks 高度上限是屏幕高度的比例（68vh，不写死像素）", await evaluate(`const a = $tasksSection(); return a.getBoundingClientRect().height <= innerHeight * 0.68 + 1 && Math.abs(parseFloat(getComputedStyle(a).maxHeight) - innerHeight * 0.68) < 1;`), await evaluate(`return JSON.stringify([$tasksSection().getBoundingClientRect().height, innerHeight]);`));
  check("Notice 标题旁是红点（有未读 = 红，Annie 2026-10-24 全站规则），不是琥珀", await evaluate(`const d = ${NOTICE}.querySelector('h2 > span[aria-hidden]'); return !!d && getComputedStyle(d).backgroundColor === 'rgb(220, 53, 69)';`));
  check("My tasks 的任务区有竖向细滚动条（overflow-y: auto，scrollbar-width: thin）", await evaluate(`const tl = $tasksSection().querySelector('[data-timeline]').parentElement; const s = getComputedStyle(tl); return s.overflowY === 'auto' && s.scrollbarWidth === 'thin';`));
  // ── 说明文字收起键：在右边（「N of M done」旁），点了收起 / 展开 ──
  check("Hide 键在标题行右边，和「2 of 6 done」挨着", await evaluate("const h = $q('button[aria-controls=my-tasks-copy]'); const d = [...$tasksSection().querySelectorAll('span')].find(s => /\\d+ of \\d+ done/.test(s.textContent)); const t = $tasksSection().querySelector('h2').getBoundingClientRect(); return !!h && !!d && h.getBoundingClientRect().left > t.right - 4 && h.getBoundingClientRect().left > d.getBoundingClientRect().left;"));
  await evaluate("$q('button[aria-controls=\"my-tasks-copy\"]').click();");
  await sleep(150);
  check("点 Hide：两句说明收起，键变 Show", await evaluate("return $q('#my-tasks-copy').hidden && $q('button[aria-controls=my-tasks-copy]').textContent.includes('Show');"));
  await evaluate("$q('button[aria-controls=\"my-tasks-copy\"]').click();");
  await sleep(150);
  check("点 Show：说明回来", await evaluate("return !$q('#my-tasks-copy').hidden && $q('button[aria-controls=my-tasks-copy]').textContent.includes('Hide');"));

  // ── Accept（在 Notice 里点） ──
  from = (await mockLog()).length;
  await evaluate(`[...${NOTICE}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Accept').click();`);
  await sleep(700);
  check("点 Accept 调 POST …/accept", (await since(from, (e) => e.method === "POST" && /\/accept$/.test(e.path))).length === 1);
  check("接受后任务进 My tasks 清单，显示来自 Veronica 的说明；Notice 变 No new notices", await evaluate("const li = $li('Check Shuttle and remind Tour Guide for Shuttle Pickup', $tasksSection()); return !!li && li.textContent.includes('From Veronica') && document.querySelector('[aria-label=\"Notice\"]').textContent.includes('No new notices') && !document.body.textContent.includes('Passed over to you');"));

  // ── 勾完成 ──
  from = (await mockLog()).length;
  await evaluate("const li = $li('BZ Lunch'); li.querySelector('input[type=checkbox]').click();");
  await sleep(600);
  let reqs = await since(from, (e) => e.method === "PUT" && /\/done$/.test(e.path));
  check("勾选调 PUT …/done，body {done:true}", reqs.length === 1 && reqs[0].body?.done === true, JSON.stringify(reqs));

  // ── Pass over ──
  from = (await mockLog()).length;
  await evaluate("const li = $li('CCL - Bus Assignments on 7 Days'); $btn('Pass over', li).click();");
  await waitFor("$dialog()");
  check("后端 G202 没上线（shifts 没有 next_shift_start）：弹窗没有 Finish by 一格", await evaluate("return !$dialog().querySelector('input[type=time]') && !$dialog().textContent.includes('Finish by');"));
  await evaluate("$setValue($q('textarea', $dialog()), 'Still waiting on the bus list from Discord.');");
  await evaluate("$btn('Pass over', $dialog()).click();");
  await sleep(700);
  reqs = await since(from, (e) => e.method === "POST" && /\/pass-over$/.test(e.path));
  check("Pass over 提交调 POST …/pass-over，带 note；后端没上线时不带 finish_by", reqs.length === 1 && reqs[0].body?.note === "Still waiting on the bus list from Discord." && !("finish_by" in (reqs[0].body || {})), JSON.stringify(reqs));
  check("交出去的任务灰掉、写 Waiting for Nadia to accept，checkbox 禁用", await evaluate("const li = $li('CCL - Bus Assignments on 7 Days'); return li.textContent.includes('Waiting for Nadia to accept') && li.querySelector('input[type=checkbox]').disabled;"));

  // ── 提醒弹窗 ──
  check("右下角提醒弹窗列出到期 / 超时的任务，有 Got it", await evaluate("const el = document.querySelector('[aria-label=\"Task reminder\"]'); return !!el && el.textContent.includes('Got it') && el.textContent.includes('Overdue');"));
  await evaluate("document.querySelector('[aria-label=\"Task reminder\"] button').click();");
  await sleep(200);
  check("点 Got it 关掉提醒弹窗", !(await evaluate("return !!document.querySelector('[aria-label=\"Task reminder\"]');")));

  // ── Notice：后端有排班提醒时（模拟接口 /api/notices） ──
  await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: true });
  from = (await mockLog()).length;
  await goto(`${APP}/dashboard`);
  await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('Schedule')`);
  await helpers();
  // 2026-10-25 修：后端真实形状是 {unread_count, notices:[{kind, href, read, …}]}，以前前端读 items / type，线上通知一直是空的。
  check("真实形状（notices / kind / href / read，后端 main 的样子）下排班通知能显示，请求带 include_read=false", await (async () => {
    const wire = await evaluate("const r = await fetch('/api/notices?include_read=false&limit=50'); return await r.json();");
    const req = (await since(from, (e) => e.path === "/api/notices"))[0];
    return Array.isArray(wire.notices) && !("items" in wire) && wire.notices.every((n) => "kind" in n && "read" in n && !("type" in n)) &&
      (req?.query || "").includes("include_read=false") &&
      await evaluate(`const t = ${NOTICE}.textContent; return t.includes('Schedule changed') && t.includes('Your shift on Fri Oct 23 changed') && t.includes('4 new');`);
  })());
  check("Notice 横排：默认只放今天的通知 + 24 小时内的交接（Annie 2026-10-25），交接排第一；3 天前那条不在，写 4 new", await evaluate(`const t = ${NOTICE}.textContent; const lis = [...${NOTICE}.querySelectorAll('li')]; return lis.length === 4 && lis[0].dataset.noticeKind === 'handover' && t.includes('4 new') && !t.includes('Oct 18 – Oct 24') && !t.includes('more') && !t.includes('Show all');`), await evaluate(`return ${NOTICE}.textContent;`));
  check("Notice 横排：交接之后的通知按时间倒序（最新在最前）：Fri Oct 23 → Thu Oct 22 → Wed Oct 21", await evaluate(`const lis = [...${NOTICE}.querySelectorAll('li')].slice(1); return lis.length === 3 && lis[0].textContent.includes('Fri Oct 23') && lis[1].textContent.includes('Thu Oct 22') && lis[2].textContent.includes('Wed Oct 21');`));
  check("Notice 横排：卡并排成一行、每张宽 329px 不被挤变形，底部有横向细滚动条（超出一屏就能向右拖）", await evaluate(`const ul = ${NOTICE}.querySelector('[data-notice-row]'); const lis = [...ul.querySelectorAll('li')]; const tops = lis.map((l) => Math.round(l.getBoundingClientRect().top)); const s = getComputedStyle(ul); return lis.every((l) => Math.round(l.getBoundingClientRect().width) === 329) && new Set(tops).size === 1 && s.overflowX === 'auto' && s.scrollbarWidth === 'thin' && ul.scrollWidth > ul.clientWidth && lis[0].getBoundingClientRect().left < lis[1].getBoundingClientRect().left;`));
  check("今天的通知、今天的交接只写钟点（没有日期、没有星期）", await evaluate(`const lis = [...${NOTICE}.querySelectorAll('li')]; return lis.every((l) => /\\d{1,2}:\\d{2} (AM|PM)/.test(l.textContent) && !/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \\d{1,2}, \\d{1,2}:\\d{2}/.test(l.textContent) && !/(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \\d{1,2}:\\d{2}/.test(l.textContent));`));
  check("右上角有 Check history（白边框普通按钮，不是蓝色），在 Mark all as read 旁边", await evaluate(`const b = ${NOTICE}.querySelector('[data-check-history]'); if (!b) return false; const c = getComputedStyle(b).color; return b.textContent.trim() === 'Check history' && !/rgb\\(56, 189, 248\\)|rgb\\(59, 130, 246\\)/.test(c) && ${NOTICE}.textContent.includes('Mark all as read');`));
  // ── Check history：弹窗，最近 30 天，按天分组，最新在最前；红点没读、绿点读过；只列通知不列交接 ──
  from = (await mockLog()).length;
  await evaluate(`${NOTICE}.querySelector('[data-check-history]').click();`);
  await waitFor("document.querySelector('[data-notice-history] [data-history-item]')", 8000);
  check("Check history：请求 include_read=true&limit=200，弹窗标题 Notice history，底部写 Showing the last 30 days.", (await since(from, (e) => e.path === "/api/notices" && (e.query || "").includes("include_read=true") && (e.query || "").includes("limit=200"))).length >= 1 && await evaluate("const d = document.querySelector('[data-notice-history]'); return d.textContent.includes('Notice history') && d.textContent.includes('Showing the last 30 days.');"));
  check("历史：4 条通知都在（含 3 天前那条），没有交接；按天分组，第一组是 Today", await evaluate("const d = document.querySelector('[data-notice-history]'); const days = [...d.querySelectorAll('[data-history-day]')]; return d.querySelectorAll('[data-history-item]').length === 4 && !d.textContent.includes('Handover') && !d.textContent.includes('passed you') && days.length === 2 && days[0].querySelector('h3').textContent.startsWith('Today') && days[1].textContent.includes('Oct 18 – Oct 24');"), await evaluate("return document.querySelector('[data-notice-history]').textContent;"));
  check("历史：不是今天的写日期 + 钟点（如 Oct 22, 10:42 AM），不只写星期", await evaluate("const li = [...document.querySelectorAll('[data-history-item]')].find((l) => l.textContent.includes('Oct 18 – Oct 24')); return /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \\d{1,2}(, \\d{4})?, \\d{1,2}:\\d{2} (AM|PM)/.test(li.textContent) && !/(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \\d{1,2}:\\d{2}/.test(li.textContent);"), await evaluate("return [...document.querySelectorAll('[data-history-item]')].map((l) => l.textContent).join(' | ');"));
  check("历史：最新在最前（Fri Oct 23 → Thu Oct 22 → Wed Oct 21 → 3 天前的发布），没读的红点", await evaluate("const items = [...document.querySelectorAll('[data-history-item]')]; return items[0].textContent.includes('Fri Oct 23') && items[1].textContent.includes('Thu Oct 22') && items[2].textContent.includes('Wed Oct 21') && items[3].textContent.includes('Oct 18 – Oct 24') && items.every((l) => l.querySelector('[data-status-dot=unhandled]'));"));
  from = (await mockLog()).length;
  await evaluate("const li = [...document.querySelectorAll('[data-history-item]')].find((l) => l.textContent.includes('Oct 18 – Oct 24')); [...li.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Got it').click();");
  await sleep(500);
  check("历史里点 Got it：POST /api/notices/1/read，这条变绿点、Got it 消失", (await since(from, (e) => e.method === "POST" && e.path === "/api/notices/1/read")).length === 1 && await evaluate("const li = [...document.querySelectorAll('[data-history-item]')].find((l) => l.textContent.includes('Oct 18 – Oct 24')); return !!li.querySelector('[data-status-dot=handled]') && ![...li.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Got it');"));
  await evaluate("document.querySelector('[data-notice-history]').closest('[role=dialog]').querySelector('[aria-label=Close]').click();");
  await sleep(200);
  check("关掉历史回到 Notice（今天的 4 条还在）", await evaluate(`return !document.querySelector('[data-notice-history]') && [...${NOTICE}.querySelectorAll('li')].length === 4;`));
  check("排班提醒只写一句（Annie 2026-10-31「notice里不需要显示详情」）：Your schedule for the week of Sun, Oct 18 has changed.，不列逐条改动", await evaluate(`const lis = [...${NOTICE}.querySelectorAll('li')]; const a = lis.find(l => l.textContent.includes('Oct 23')); const b = lis.find(l => l.textContent.includes('Oct 22')); return a.textContent.includes('Your schedule for the week of Sun, Oct 18 has changed.') && !a.textContent.includes('you were added.') && !a.textContent.includes('you were removed.') && b.textContent.includes('Your schedule for the week of Sun, Oct 18 has changed.');`), await evaluate(`return ${NOTICE}.textContent;`));
  check("排班提醒有 See my schedule 链接（去 /schedule）和 Got it", await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('Oct 23')); const a = li.querySelector('a'); return !!a && a.textContent.includes('See my schedule') && a.getAttribute('href').includes('schedule') && !!$btn('Got it', li);`));
  from = (await mockLog()).length;
  await evaluate(`$btn('Got it', [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('Oct 23'))).click();`);
  await sleep(500);
  check("点 Got it：调 POST /api/notices/4/read，这一条从面板拿掉，3 new", (await since(from, (e) => e.method === "POST" && e.path === "/api/notices/4/read")).length === 1 && (await evaluate(`return !${NOTICE}.textContent.includes('Oct 23') && ${NOTICE}.textContent.includes('3 new');`)));
  from = (await mockLog()).length;
  await evaluate(`$btn('Mark all as read', ${NOTICE}).click();`);
  await sleep(500);
  // Annie 2026-12-04「只有订单被发了以后才能从notice消掉」：后端 read-all 不分类型，前端不再调它，改为逐条标能 Got it 的。
  check("Mark all as read：不调 /api/notices/read-all，逐条 POST /api/notices/{id}/read；排班提醒清空，待接受的交接还在（只能 Accept）", (await since(from, (e) => e.method === "POST" && e.path === "/api/notices/read-all")).length === 0 && (await since(from, (e) => e.method === "POST" && e.path.startsWith("/api/notices/") && e.path.endsWith("/read"))).length >= 1 && (await evaluate(`const t = ${NOTICE}.textContent; return !t.includes('Schedule') && t.includes('Handover') && t.includes('1 new') && !t.includes('Mark all as read') && !!${NOTICE}.querySelector('[data-check-history]');`)));

  // ── 交接超过 24 小时不显示（Annie 2026-10-25「交接就是24小时内的」）；今天什么都没有：No new notices today. + Check history ──
  await ctl({ handoverAgeH: 25 }); // 先设好：reset 时按它重建交接
  await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: true });
  await goto(`${APP}/dashboard`);
  await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('Schedule')`, 8000);
  await helpers();
  check("交接是 25 小时前交出的：Notice 里不显示（只剩今天的 3 条通知），统计行的 Handover to accept 不算它", await evaluate(`const t = ${NOTICE}.textContent; return !t.includes('Handover') && !t.includes('passed you') && [...${NOTICE}.querySelectorAll('li')].length === 3;`), await evaluate(`return ${NOTICE}.textContent;`));
  await evaluate(`$btn('Mark all as read', ${NOTICE}).click();`);
  await sleep(500);
  check("今天什么都没有：写 No new notices today.，右上角 Check history 还在", await evaluate(`const n = document.querySelector('[aria-label="Notice"]'); return !!n && n.textContent.includes('No new notices today.') && !!n.querySelector('[data-check-history]');`), await evaluate(`return document.querySelector('[aria-label="Notice"]')?.textContent;`));
  await ctl({ handoverAgeH: null });

  // ── Notice：后端 G138 实际发的两类类型字符串 ──
  // 旧草案形状（items / type / is_read / link）也还认得（兼容，后端没用过）
  await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: true, legacyShape: true });
  await goto(`${APP}/dashboard`);
  await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('Schedule')`, 8000);
  check("旧草案形状（items / type / link）也照样显示排班通知（兼容）", await evaluate(`const t = ${NOTICE}.textContent; return t.includes('Your shift on Fri Oct 23 changed') && !!${NOTICE}.querySelector('a[href*="/schedule"]');`));
  await ctl({ legacyShape: false });
  await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: true, confirmNotices: true });
  await goto(`${APP}/dashboard`);
  await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('Confirm your schedule')`);
  await helpers();
  await evaluate(`const b = [...${NOTICE}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Show all'); if (b) b.click();`);
  await sleep(150);
  check("schedule_confirm_request：标签 Confirm your schedule，链接 Review my schedule →（去 /schedule）", await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('Oct 25 – Oct 31')); if (!li) return false; const a = li.querySelector('a'); return li.textContent.includes('Confirm your schedule') && !!a && a.textContent.includes('Review my schedule') && a.getAttribute('href').includes('/schedule');`), await evaluate(`return ${NOTICE}.textContent;`));
  check("schedule_confirm_declined：标签 Notice，按后端 title + body 通用显示，链接 See my schedule →", await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('Mon Oct 26')); if (!li) return false; const a = li.querySelector('a'); return li.textContent.includes('Notice') && !li.textContent.includes('Confirm your schedule') && li.textContent.includes('was not approved.') && !!a && a.textContent.includes('See my schedule') && !!$btn('Got it', li);`), await evaluate(`return ${NOTICE}.textContent;`));
  check("schedule_confirm_request 只写一句：Please confirm your schedule for the week of Sun, Oct 25.（后端那句 Open the schedule… 不显示）", await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('Oct 25 – Oct 31')); return !!li && li.textContent.includes('Please confirm your schedule for the week of Sun, Oct 25.') && !li.textContent.includes('tap Accept or Change');`));
  check("主管收的 Schedule edited：标题显示成 Schedule published — week of 2026-10-25，一句 The schedule for the week of Sun, Oct 25 has been published.，不列 Jessica / Lizzie 那些行，链接 See my schedule →", await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('week of 2026-10-25')); if (!li) return false; const a = li.querySelector('a'); return li.textContent.includes('Schedule published — week of 2026-10-25') && !li.textContent.includes('Schedule edited') && li.textContent.includes('The schedule for the week of Sun, Oct 25 has been published.') && !li.textContent.includes('Jessica') && !li.textContent.includes('Lizzie —') && !!a && a.textContent.includes('See my schedule') && !!$btn('Got it', li);`), await evaluate(`return ${NOTICE}.textContent;`));
  await evaluate("document.querySelector('[data-check-history]').click();");
  await waitFor("document.querySelector('[data-notice-history] [data-history-item=\"9\"]')", 8000);
  check("Notice history 也一样：Schedule published — week of 2026-10-25 + 一句，不列明细", await evaluate("const li = document.querySelector('[data-notice-history] [data-history-item=\"9\"]'); return !!li && li.textContent.includes('Schedule published — week of 2026-10-25') && li.textContent.includes('The schedule for the week of Sun, Oct 25 has been published.') && !li.textContent.includes('Jessica');"), await evaluate("return document.querySelector('[data-notice-history] [data-history-item=\"9\"]')?.textContent ?? 'none';"));
  await evaluate("document.querySelector('[data-notice-history]').closest('[role=dialog]').querySelector('[aria-label=Close]').click();");
  await sleep(200);

  check("operation_report：标签 Incident logged，链接 Open report → 去 /daily-report?id=12，有 Got it", await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('Accident logged')); if (!li) return false; const a = li.querySelector('a'); return li.textContent.includes('Incident logged') && !!a && a.textContent.includes('Open report') && a.getAttribute('href') === '/daily-report?id=12' && !!$btn('Got it', li);`), await evaluate(`return ${NOTICE}.textContent;`));
  check("不认识的类型、缺 body / link / actions：不崩，标签 Notice + 标题，有 Got it，没有链接", await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('ZZ Unknown kind notice')); if (!li) return false; return li.textContent.includes('Notice') && !li.querySelector('a') && !!$btn('Got it', li);`), await evaluate(`return ${NOTICE}.textContent;`));

  // ── G297：pickup_missing 红色（标签红字、左边红边），Open order → 去订单页带 tour_date ──
  await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: true, confirmNotices: true, pickupNotice: true });
  await goto(`${APP}/dashboard`);
  await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('CHDZZ8J8VYD')`);
  await helpers();
  const pm = await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('CHDZZ8J8VYD')); if (!li) return null; const kind = li.querySelector('p'); const a = [...li.querySelectorAll('a')].find(x => x.textContent.includes('Open order')); const cs = getComputedStyle(li);
    return { urgent: li.dataset.noticeUrgent, kind: kind.textContent, kindColor: getComputedStyle(kind).color, left: cs.borderLeftWidth + ' ' + cs.borderLeftColor, href: a?.getAttribute('href'), gotIt: [...li.querySelectorAll('button')].some(b => b.textContent.trim() === 'Got it') };`);
  check("G297 pickup_missing：标签 Pickup location missing 红字、左边 3px 红边、Open order → 去 /orders/CHDZZ8J8VYD?tour_date=2026-11-13、没有 Got it（发送类只靠发出去才消，Annie 2026-12-04「把got it取消」）", !!pm && pm.urgent === "true" && /pickup location missing/i.test(pm.kind) && pm.kindColor === "rgb(248, 113, 113)" && pm.left === "3px rgb(248, 113, 113)" && pm.href === "/orders/CHDZZ8J8VYD?tour_date=2026-11-13" && !pm.gotIt, JSON.stringify(pm));
  check("G297：title / body 当纯文本显示（body 里的 <b>x</b> 原样显示成文字，不变粗体）", await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('CHDZZ8J8VYD')); return li.textContent.includes('Pickup location missing: CHDZZ8J8VYD') && li.textContent.includes('click Send tour confirmation.<b>x</b>') && !li.querySelector('b');`));
  {
    const from2 = (await mockLog()).length;
    await markAllAndSettle(NOTICE, from2);
    const posts = await since(from2, (e) => e.method === "POST" && e.path.startsWith("/api/notices/"));
    const m = await evaluate(`const lis = [...${NOTICE}.querySelectorAll('li')]; return { n: lis.filter(l => l.dataset.noticeKind !== 'handover').length, pm: lis.some(l => l.textContent.includes('CHDZZ8J8VYD')), mark: ${NOTICE}.textContent.includes('Mark all as read'), count: ${NOTICE}.querySelector('[data-notice-count]')?.textContent };`);
    check("发送类 pickup_missing：Mark all as read 之后还在（没有 POST /api/notices/97/read、没调 read-all），别的清掉；只剩发送类时不出 Mark all as read",
      m.pm && m.n === 1 && !m.mark && !posts.some((e) => e.path === "/api/notices/97/read" || e.path === "/api/notices/read-all") && posts.length >= 1, JSON.stringify({ m, posts: posts.map((e) => e.path) }));
    await goto(`${APP}/dashboard`);
    await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('CHDZZ8J8VYD')`);
    await helpers();
  }
  check("G297：别的 Notice 标签照旧黄字、没有红边", await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('Accident logged')); return !!li && !li.dataset.noticeUrgent && getComputedStyle(li.querySelector('p')).color === 'rgb(251, 191, 36)';`));

  // ── G446：pickup_time_choice 跟 pickup_missing 一样红色（Annie 2026-12-16「我还需要在notice里显示，红框」「不改不消」）；
  //    后端带 can_got_it false、和旧回包没有字段（退回 SEND_NOTICES 名单）两种都测 ──
  for (const flags of [true, false]) {
    await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: true, confirmNotices: true, pickupNotice: false, g414Notices: false, pickupTimeNotice: true, g414Flags: flags });
    await goto(`${APP}/dashboard`);
    await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('CHDZZTIME01')`);
    await helpers();
    const pt = await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('CHDZZTIME01')); if (!li) return null; const kind = li.querySelector('p'); const a = [...li.querySelectorAll('a')].find(x => x.textContent.includes('Open order')); const cs = getComputedStyle(li);
      return { urgent: li.dataset.noticeUrgent, kind: kind.textContent, kindColor: getComputedStyle(kind).color, left: cs.borderLeftWidth + ' ' + cs.borderLeftColor, href: a?.getAttribute('href'), gotIt: [...li.querySelectorAll('button')].some(b => b.textContent.trim() === 'Got it') };`);
    check(`G446 pickup_time_choice（${flags ? "后端带 can_got_it false" : "旧回包没字段，退回名单"}）：标签 Pickup time needs a choice 红字、左边 3px 红边、Open order → 去 /orders/CHDZZTIME01?tour_date=2026-12-18、没有 Got it`,
      !!pt && pt.urgent === "true" && /pickup time needs a choice/i.test(pt.kind) && pt.kindColor === "rgb(248, 113, 113)" && pt.left === "3px rgb(248, 113, 113)" && pt.href === "/orders/CHDZZTIME01?tour_date=2026-12-18" && !pt.gotIt, JSON.stringify(pt));
    const from3 = (await mockLog()).length;
    await markAllAndSettle(NOTICE, from3);
    const posts = await since(from3, (e) => e.method === "POST" && e.path.startsWith("/api/notices/"));
    const m = await evaluate(`const lis = [...${NOTICE}.querySelectorAll('li')]; return { n: lis.filter(l => l.dataset.noticeKind !== 'handover').length, pt: lis.some(l => l.textContent.includes('CHDZZTIME01')), mark: ${NOTICE}.textContent.includes('Mark all as read') };`);
    check(`G446 pickup_time_choice（${flags ? "带字段" : "没字段"}）：Mark all as read 之后还在（没有 POST /api/notices/96/read、没调 read-all），别的清掉（不改不消）`,
      m.pt && m.n === 1 && !m.mark && !posts.some((e) => e.path === "/api/notices/96/read" || e.path === "/api/notices/read-all") && posts.length >= 1, JSON.stringify({ m, posts: posts.map((e) => e.path) }));
  }

  // ── G491：hoover_not_sent（Got it 只看后端 can_got_it；没有 Won't send）──
  for (const kind of ["open", "locked"]) {
    await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: true, confirmNotices: true, pickupNotice: false, pickupTimeNotice: false, g414Notices: false, g414Flags: true, hooverNotice: kind });
    await goto(`${APP}/dashboard`);
    await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('some were not sent')`);
    await helpers();
    const hv = await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('some were not sent')); if (!li) return null; const a = li.querySelector('a'); return { kind: li.querySelector('p').textContent, link: a?.textContent.trim(), href: a?.getAttribute('href'), gotIt: [...li.querySelectorAll('button')].some(b => b.textContent.trim() === 'Got it'), wont: /won.t send/i.test(li.textContent) };`);
    check(`G491 hoover_not_sent（can_got_it ${kind === "open"}）：标签 Hoover Dam · not sent，Open Dispatch → 带日期和 tab=send，${kind === "open" ? "有" : "没有"} Got it，没有 Won't send`, !!hv && /hoover dam · not sent/i.test(hv.kind) && hv.link === "Open Dispatch →" && hv.href === "/dispatch?date=2027-01-01&tab=send&until=09:15&at=auto" && hv.gotIt === (kind === "open") && !hv.wont, JSON.stringify(hv));
  }
  await ctl({ hooverNotice: false });

  // ── DOR Lunch：lunch_mismatch 标签「Lunch doesn't match」、不红、有 Got it、Open report → /daily-report?id=9（带 / 不带 can_got_it 两种）──
  for (const flags of [true, false]) {
    await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: true, confirmNotices: false, pickupNotice: false, g414Notices: false, pickupTimeNotice: false, lunchNotice: true, g414Flags: flags });
    await goto(`${APP}/dashboard`);
    await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('Bus 12')`);
    await helpers();
    const ln = await evaluate(`const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('Bus 12')); if (!li) return null; const kind = li.querySelector('p'); const a = [...li.querySelectorAll('a')].find(x => x.textContent.includes('Open report')); const cs = getComputedStyle(li);
      return { urgent: li.dataset.noticeUrgent || '', kind: kind.textContent, kindColor: getComputedStyle(kind).color, left: cs.borderLeftColor, href: a?.getAttribute('href'), gotIt: [...li.querySelectorAll('button')].some(b => b.textContent.trim() === 'Got it'), text: li.textContent };`);
    check(`DOR Lunch lunch_mismatch（${flags ? "带 can_got_it" : "没字段"}）：标签 Lunch doesn't match（黄字不红、没红边）、标题正文照后端、Open report → /daily-report?id=9、有 Got it`,
      !!ln && !ln.urgent && /Lunch doesn.t match/i.test(ln.kind) && ln.kindColor === "rgb(251, 191, 36)" && ln.left !== "rgb(248, 113, 113)" && ln.href === "/daily-report?id=9" && ln.gotIt && ln.text.includes("does not match what Dispatch submitted. Open the report to compare."), JSON.stringify(ln));
  }
  await ctl({ lunchNotice: false });

  // ── G414：发送类按后端 can_got_it 判断（voice_resend 不再出 Got it，后端对它的 /read 回 409）；旧回包没有字段时退回名单 ──
  for (const flags of [true, false]) {
    await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: true, g414Notices: true, g414Flags: flags });
    await goto(`${APP}/dashboard`);
    await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('ZZTESTVOICE1')`);
    await helpers();
    await evaluate(`const b = [...${NOTICE}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Show all'); if (b) b.click();`);
    await sleep(150);
    const g = await evaluate(`const got = (t) => { const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes(t)); return li ? [...li.querySelectorAll('button')].some(b => b.textContent.trim() === 'Got it') : null; };
      return { voice: got('ZZTESTVOICE1'), future: got('ZZ future send notice'), phone: got('ZZ phone invalid notice') };`);
    if (flags) {
      check("G414 有 can_got_it：voice_resend 没有 Got it、后端标发送类的新类型也没有、phone_invalid（can_got_it true）照旧有 Got it", g.voice === false && g.future === false && g.phone === true, JSON.stringify(g));
      const from3 = (await mockLog()).length;
      await markAllAndSettle(NOTICE, from3);
      const posts = await since(from3, (e) => e.method === "POST" && e.path.startsWith("/api/notices/"));
      check("G414：Mark all as read 不碰 can_got_it false 的（没有 /71/read、/72/read），phone_invalid 照常标", !posts.some((e) => e.path === "/api/notices/71/read" || e.path === "/api/notices/72/read") && posts.some((e) => e.path === "/api/notices/73/read"), JSON.stringify(posts.map((e) => e.path)));
    } else {
      check("G414 旧回包（没有 can_got_it）：voice_resend 按名单没有 Got it，不认识的类型有 Got it，phone_invalid 有 Got it", g.voice === false && g.future === true && g.phone === true, JSON.stringify(g));
    }
  }

  // ── G398：给排班的人的两种提醒（后端 f085f208）：标签有名字，链接 Open the schedule → 去 HR › Schedule 总览，title + body 照后端 ──
  await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: true, g398Notices: true });
  await goto(`${APP}/dashboard`);
  await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('ZZ Publish next week')`);
  await helpers();
  await evaluate(`const b = [...${NOTICE}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Show all'); if (b) b.click();`);
  await sleep(150);
  const g398n = await evaluate(`const one = (k) => { const li = [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes(k)); if (!li) return null; const a = li.querySelector('a'); return { kind: li.querySelector('p')?.textContent.trim(), text: li.textContent, link: a?.textContent.trim(), href: a?.getAttribute('href'), urgent: li.dataset.noticeUrgent ?? null }; };
    return { empty: one('ZZ Empty week'), pub: one('ZZ Publish next week') };`);
  check(
    "G398 schedule_empty_week / schedule_publish_reminder：标签 Empty schedule week / Publish next week，正文照后端，链接 Open the schedule → 去 /settings/hr?tab=schedule，不是红色",
    !!g398n.empty && !!g398n.pub &&
      /Empty schedule week/.test(g398n.empty.kind) && g398n.empty.text.includes("Week 4 has no one on it yet.") && g398n.empty.link === "Open the schedule →" && g398n.empty.href === "/settings/hr?tab=schedule" && !g398n.empty.urgent &&
      /Publish next week/.test(g398n.pub.kind) && g398n.pub.text.includes("2 shift change requests waiting, 1 gap.") && g398n.pub.link === "Open the schedule →" && g398n.pub.href === "/settings/hr?tab=schedule",
    JSON.stringify(g398n),
  );
  await evaluate("document.querySelector('[data-check-history]').click();");
  await waitFor("document.querySelector('[data-notice-history] [data-history-item=\"91\"]')", 8000);
  check("G398 Notice history 里也一样：Open the schedule → 去总览", await evaluate("const li = document.querySelector('[data-notice-history] [data-history-item=\"91\"]'); const a = li?.querySelector('a'); return !!a && a.textContent.trim() === 'Open the schedule →' && a.getAttribute('href') === '/settings/hr?tab=schedule' && li.textContent.includes('Empty schedule week');"), await evaluate("return document.querySelector('[data-notice-history] [data-history-item=\"91\"]')?.textContent ?? 'none';"));
  await evaluate("document.querySelector('[data-notice-history]').closest('[role=dialog]').querySelector('[aria-label=Close]').click();");
  await sleep(200);
  if (process.env.SHOT_DIR) { const fsx = require("fs"), px = require("path"); fsx.mkdirSync(process.env.SHOT_DIR, { recursive: true }); for (const [w, h, mobile, name] of [[1440, 900, false, "notice-desk"], [390, 844, true, "notice-phone"]]) { await cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 2, mobile }); await sleep(600); await evaluate(`${NOTICE}.scrollIntoView({ block: 'start' }); window.scrollBy(0, -20);`); await sleep(300); const r = await cdp("Page.captureScreenshot", { format: "png" }); fsx.writeFileSync(px.join(process.env.SHOT_DIR, name + ".png"), Buffer.from(r.data, "base64")); } await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false }); await goto(`${APP}/dashboard?theme=night`); await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('CHDZZ8J8VYD')`); await sleep(600); await evaluate(`${NOTICE}.scrollIntoView({ block: 'start' }); window.scrollBy(0, -20);`); await sleep(300); const r2 = await cdp("Page.captureScreenshot", { format: "png" }); fsx.writeFileSync(px.join(process.env.SHOT_DIR, "notice-night.png"), Buffer.from(r2.data, "base64")); await goto(`${APP}/dashboard?theme=day`); await cdp("Emulation.clearDeviceMetricsOverride"); }

  // ── ★ Note @（Annie 2026-11-21 动手；后端合同 v1 第 4 点；灰字 5e 同日：ref 有哪段写哪段，都没有不出）──
  await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: true, confirmNotices: false, pickupNotice: false, mentionNotices: true });
  await goto(`${APP}/dashboard`);
  await waitFor(`${NOTICE} && ${NOTICE}.textContent.includes('CHDSN1')`);
  await helpers();
  const mli = (t) => `[...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes(${JSON.stringify(t)}))`;
  const mn = await evaluate(`const li = ${mli("mentioned you on CHDSN1")}; if (!li) return null; const a = [...li.querySelectorAll('a')].find(x => x.textContent.includes('Open order')); return { kind: li.querySelector('p').textContent, team: !!li.querySelector('[data-notice-team]'), detail: li.querySelector('[data-mention-detail]')?.textContent, href: a?.getAttribute('href'), gotIt: !!$btn('Got it', li), body: li.textContent.includes('Bus 3 is full') };`);
  check("★ @ 个人：标签 Mention、没有 team 小标签、正文、Open order → 去 /orders/CHDSN1?product=GCW01、有 Got it", !!mn && /mention/i.test(mn.kind) && !mn.team && mn.body && mn.href === "/orders/CHDSN1?product=GCW01" && mn.gotIt, JSON.stringify(mn));
  check("★ @ 个人：灰字「客人 · Tour date MM/DD/YYYY · from Order details」", mn && mn.detail === "ZZ Test Guest A · Tour date 11/22/2026 · from Order details", JSON.stringify(mn && mn.detail));
  const mt = await evaluate(`const li = ${mli("mentioned ZZ Test Dispatch")}; if (!li) return null; return { chip: li.querySelector('[data-notice-team]')?.textContent, detail: li.querySelector('[data-mention-detail]')?.textContent, title: li.textContent.includes('ZZ Test Annie mentioned ZZ Test Dispatch on CHDSN1') };`);
  check("★ @ team：标题写 team、Mention 旁边 team 小标签", !!mt && mt.title && mt.chip === "ZZ Test Dispatch", JSON.stringify(mt));
  check("★ @ team：tour_date null ⇒ 那段不写；source migrated 写 from old Notes；末尾 Sent to your team", mt && mt.detail === "ZZ Test Guest A · from old Notes · Sent to your team ZZ Test Dispatch", JSON.stringify(mt && mt.detail));
  check("★ guest_name \"\" / tour_date null / 没 source ⇒ 不出灰字", await evaluate(`const li = ${mli("ZZ plain mention")}; return !!li && !li.querySelector('[data-mention-detail]');`));

  // ── 主管视角、有 Notice：Notice 只占左半，右半先留空；整行任务框在 Messages 下面 ──
  await ctl({ reset: true, me: "annie", supervisor: true, fail401: false, failGet: false, notReady: false, notices: true, confirmNotices: true });
  await goto(`${APP}/dashboard`);
  await waitFor(`${NOTICE} && $tasksSection()`);
  await helpers();
  check("主管视角：统计块没有 Handover to accept（主管没有这个概念），其余三项在", await evaluate("const keys = [...document.querySelectorAll('[data-stat]')].map((b) => b.dataset.stat); return keys.join() === 'messages,tasks,reports';"), await evaluate("return document.querySelector('[data-stats-row]')?.textContent;"));
  check("主管视角：Notice 整行宽、在 shortcuts 下面，统计块在它下面，任务框在 Messages 下面、占 2/3，右边 Today's team 同一排", await evaluate(`const s = document.querySelector('section[aria-label="My shortcuts"]').getBoundingClientRect(); const n = ${NOTICE}.getBoundingClientRect(); const st = document.querySelector('[data-stats-row]').getBoundingClientRect(); const m = document.getElementById('messages-title').getBoundingClientRect(); const t = $tasksSection().getBoundingClientRect(); const team = document.querySelector('[data-today-team]').getBoundingClientRect(); const main = document.querySelector('main').getBoundingClientRect(); return n.top >= s.bottom - 1 && n.width > main.width * 0.75 && st.top >= n.bottom - 1 && m.top >= st.bottom - 1 && t.top >= m.bottom - 1 && t.width > n.width * 0.55 && t.width < n.width * 0.75 && Math.abs(team.top - t.top) < 2 && team.left >= t.right;`), await evaluate(`const n = ${NOTICE}.getBoundingClientRect(); const main = document.querySelector('main').getBoundingClientRect(); return JSON.stringify([n.width, main.width, $tasksSection().getBoundingClientRect().width]);`));

  // ── 主管视角 ──
  await ctl({ reset: true, me: "annie", supervisor: true, fail401: false, failGet: false, notReady: false, notices: false, confirmNotices: false });
  from = (await mockLog()).length;
  await goto(`${APP}/dashboard`);
  await waitFor("$tasksSection()");
  await helpers();
  check("标题：Today's tasks · all shifts · 6 of 23 done，不写现在几点", await evaluate("const t = $tasksSection().querySelector('h2').textContent; return t.includes('Today\u2019s tasks') && !/now/i.test(t) && t.includes('6 of 23 done');"), await evaluate("return $tasksSection().querySelector('h2').textContent;"));
  check("每条写是谁的：没指定人的写 All shift，没有 Pre-closer / Whole team 标签", await evaluate("const t = $tasksSection().textContent; const who = [...$tasksSection().querySelectorAll('[data-task-who]')].map((w) => w.textContent); return who.length === 23 && who.filter((w) => w === 'All shift').length === 22 && !/Pre-closer|Whole team/i.test(t);"), await evaluate("return [...$tasksSection().querySelectorAll('[data-task-who]')].map((w) => w.textContent).join();"));
  check("指定给 Veronica 的那条写 Veronica（不再按人分组）", await evaluate("return [...$tasksSection().querySelectorAll('li[data-task-id]')].find((l) => l.textContent.includes('Check Shuttle')).querySelector('[data-task-who]').textContent === 'Veronica' && !$tasksSection().querySelector('[data-person]');"));
  check("待接受的交接那条写 Passing to Lizzie — not accepted yet", await evaluate("return $tasksSection().textContent.includes('Passing to Lizzie — not accepted yet');"));
  check("Handovers 块：Veronica passed … to Lizzie — waiting for accept；后端没 B4 字段时不写 finish by、没有 YESTERDAY", await evaluate("const h = document.querySelector('[data-handovers]'); return !!h && h.querySelector('h3').textContent === 'Handovers' && h.textContent.includes('Veronica passed') && h.textContent.includes('waiting for accept') && !h.textContent.includes('finish by') && !/yesterday/i.test(h.textContent);"));

  // ── 时间线（G202，preview 3ktywUdNA5AHHP5zY47a2w 第 3 版：一列、不分段、一次露 3 条、停在下一条）──
  check("主管：没有 AM / PM 卡；Overdue 红框 → Earlier today（收起）→ 时间线（3:30 PM 时没有 Anytime）", !(await evaluate("return !!document.querySelector('[data-period]');")) && (await evaluate("return $parts();")) === "overdue,earlier,list", await evaluate("return $parts();"));
  check("Overdue 红框置顶：过了时间没做的两条（11 AM Check Shuttle、2 PM Send Last mins）全显示，标题红字，写 2 to do", await evaluate("const o = $part('overdue'); const st = getComputedStyle(o.querySelector('h3')); return o.querySelectorAll('li[data-task-id]').length === 2 && o.textContent.includes('Check Shuttle') && o.textContent.includes('Send Last mins') && st.color === 'rgb(248, 113, 113)' && o.querySelector('[data-timeline-count]').textContent === '2 to do';"));
  check("Earlier today：过了时间做完的 6 条收成一行（默认收起），写 Earlier today · 6 done", await evaluate("const e = $part('earlier'); return !e.open && e.querySelector('summary').textContent.includes('Earlier today · 6 done') && e.querySelectorAll('li[data-task-id]').length === 6;"));
  check("时间线：其余 15 条按截止时间从早到晚排成一列（不分段）", await evaluate("const l = $part('list'); const times = [...l.querySelectorAll('input[type=time]')].map((i) => i.value); return times.length === 15 && times.join() === [...times].sort().join() && times[0] === '16:00';"), await evaluate("return [...$part('list').querySelectorAll('input[type=time]')].map((i) => i.value).join();"));
  check("时间线框里一次露 3 条（4 PM 的 CCL / Check which tour / Manifest），其余在框里竖向细滚动条往下滚", await evaluate("const v = $visibleRows($tasksSection()); const box = $tasksSection().querySelector('[data-timeline-scroll]'); const s = getComputedStyle(box); return v.length === 3 && v[0].includes('CCL') && v[1].includes('Check which tour') && v[2].includes('Manifest') && box.scrollHeight > box.clientHeight + 20 && s.overflowY === 'auto' && s.scrollbarWidth === 'thin';"), await evaluate("return JSON.stringify($visibleRows($tasksSection()).map((t) => t.slice(0, 30)));"));
  // Annie 2026-11-01「overdue和旁边的时间明显是重复的，不需要显示了。然后把task完整地显示出来」：主管行不再挂 Overdue 签，标题不截断。
  check("过期的行仍标红，但不再挂「Overdue · was due」签（时间框已写 14:00）", await evaluate("const li = [...$part('overdue').querySelectorAll('li')].find((l) => l.textContent.includes('Send Last mins')); return li.dataset.dueStatus === 'overdue' && !li.textContent.includes('Overdue') && li.querySelector('input[type=time]').value === '14:00';"));
  check("主管行标题完整显示：不截断（没有 truncate、文字没被省略）", await evaluate("const li = [...$part('overdue').querySelectorAll('li')].find((l) => l.textContent.includes('Check Shuttle')); const t = [...li.querySelectorAll('span')].find((x) => x.textContent === 'Check Shuttle and remind Tour Guide for Shuttle Pickup'); return !!t && !t.className.includes('truncate') && t.scrollWidth <= t.clientWidth + 1;"));
  check("任务行仍只有一个时间（一个 Finish-by 框）", await evaluate("return [...$tasksSection().querySelectorAll('li')].filter((li) => li.querySelector('input[type=checkbox]')).every((li) => li.querySelectorAll('input[type=time]').length === 1);"));

  // 边界：每小时重复、没有截止时间 → Anytime；11:59 AM / 12:00 PM 不再分卡，过期一起进 Overdue 按时间排
  await ctl({ reset: true, edge: true, me: "annie", supervisor: true });
  await goto(`${APP}/dashboard`);
  await waitFor("$tasksSection() && document.querySelector('[data-timeline-part=any]')");
  await helpers();
  check("Anytime 虚线框在最上面：每小时重复的、没有截止时间的在这里，不在时间线里", await evaluate("const a = $part('any'); return $parts().startsWith('any,') && a.querySelector('h3').textContent === 'Anytime' && a.textContent.includes('ZZ Hourly check') && a.textContent.includes('ZZ Free task') && !$part('list').textContent.includes('ZZ Hourly') && getComputedStyle(a).borderTopStyle === 'dashed';"), await evaluate("return $parts();"));
  check("Anytime 带 0 of 2 done；没有时间的那条显示 When free", await evaluate("const a = $part('any'); return a.querySelector('[data-timeline-count]').textContent === '0 of 2 done' && a.textContent.includes('When free');"));
  check("11:59 AM、12:00 PM 两条不再分 AM / PM，过了时间都在 Overdue，按时间排（11:59 在前）", await evaluate("const t = $part('overdue').textContent; return t.indexOf('ZZ Edge 11:59 AM') >= 0 && t.indexOf('ZZ Edge 11:59 AM') < t.indexOf('ZZ Edge 12:00 PM');"));

  // 员工（Lizzie）12:30 PM：时间线停在下一条还没做的，前面做完的滚出框外
  await ctl({ reset: true, me: "lizzie", supervisor: false, now: "2026-10-16T19:30:00.000Z" });
  await goto(`${APP}/dashboard`);
  await waitFor("$tasksSection() && document.querySelector('[data-timeline-scroll] li')");
  await helpers();
  await sleep(300);
  check("员工 12:30 PM：只有时间线一块（没有过期、没有 Earlier、没有 Anytime），没有 AM / PM 卡", (await evaluate("return $parts();")) === "list" && !(await evaluate("return !!document.querySelector('[data-period]');")), await evaluate("return $parts();"));
  check("员工：打开时自动停在下一条没做的（Send Last mins），露 3 条；1 PM / 2 PM 已做完的两条在框上面滚出去了", await evaluate("const v = $visibleRows($tasksSection()); const box = $tasksSection().querySelector('[data-timeline-scroll]'); return v.length === 3 && v[0].includes('Send Last mins') && v[1].includes('CCL') && v[2].includes('BZ Lunch') && box.scrollTop > 0;"), await evaluate("return JSON.stringify($visibleRows($tasksSection()).map((t) => t.slice(0, 30)));"));
  check("员工：Pass over 键、勾选、By … 小标签都还在", await evaluate("const li = $li('Send Last mins Confirmation', $tasksSection()); return [...li.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Pass over') && !!li.querySelector('input[type=checkbox]') && li.textContent.includes('2:00 PM');"));
  await evaluate("$li('Send Last mins Confirmation', $tasksSection()).querySelector('input[type=checkbox]').click();");
  await sleep(700);
  check("勾掉下一条：自动停到再下一条（CCL），框里露 CCL / BZ Lunch / Driver manifests", await evaluate("const v = $visibleRows($tasksSection()); return v.length === 3 && v[0].includes('CCL') && v[2].includes('Driver manifests');"), await evaluate("return JSON.stringify($visibleRows($tasksSection()).map((t) => t.slice(0, 30)));"));

  // 员工 2:30 PM：2 PM 那条没做 → 移进 Overdue 置顶，做完的收进 Earlier today，时间线从 4 PM 起
  await ctl({ reset: true, me: "lizzie", supervisor: false, now: "2026-10-16T21:30:00.000Z" });
  await goto(`${APP}/dashboard`);
  await waitFor("$tasksSection() && document.querySelector('[data-timeline-scroll] li')");
  await helpers();
  await sleep(300);
  check("员工 2:30 PM：Overdue 红框在 Earlier today、时间线上面；2 PM 没做的 Send Last mins 在 Overdue", (await evaluate("return $parts();")) === "overdue,earlier,list" && (await evaluate("return $part('overdue').textContent.includes('Send Last mins') && !$part('list').textContent.includes('Send Last mins');")), await evaluate("return $parts();"));
  check("员工 2:30 PM：时间线露 CCL / BZ Lunch / Driver manifests 3 条（Overdue、Earlier 不算在 3 条里）", await evaluate("const v = $visibleRows($tasksSection()); return v.length === 3 && v[0].includes('CCL') && v[2].includes('Driver manifests');"), await evaluate("return JSON.stringify($visibleRows($tasksSection()).map((t) => t.slice(0, 30)));"));

  // ── G202 后端字段（B1–B5，字段名暂定）到了以后 ──
  await ctl({ reset: true, me: "lizzie", supervisor: false, g202: true, notices: false, now: null });
  await goto(`${APP}/dashboard`);
  await waitFor(`$tasksSection() && ${NOTICE}?.textContent.includes('Accept')`);
  await helpers();
  check("G202 · Notice 里待接受的交接写 Finish by 4:00 PM", await evaluate(`return !!${NOTICE}.querySelector('[data-finish-by]')?.textContent.includes('Finish by 4:00 PM');`), await evaluate(`return ${NOTICE}.textContent.slice(0, 300);`));
  await evaluate(`[...${NOTICE}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Accept').click();`);
  await sleep(800);
  check("G202 · Accept 后按交出人设的 4:00 PM 排进时间线（原 11 AM 不算过期），不另放 Handed over 块", await evaluate("const li = $li('Check Shuttle and remind Tour Guide', $tasksSection()); return !!li && $part('list').contains(li) && li.dataset.dueStatus === 'due_soon' && li.textContent.includes('4:00 PM') && !$tasksSection().textContent.includes('Handed over');"), await evaluate("return $parts();"));
  check("G202 · 时间线停在它（4:00 PM 最早、还没做）", await evaluate("return !!$visibleRows($tasksSection())[0]?.includes('Check Shuttle');"), await evaluate("return JSON.stringify($visibleRows($tasksSection()).map((t) => t.slice(0, 30)));"));
  from = (await mockLog()).length;
  await evaluate("const li = $li('BZ Lunch', $tasksSection()); $btn('Pass over', li).click();");
  await waitFor("$dialog()");
  check("G202 · Pass over 弹窗有 Finish by：默认 Nadia 上班后 1 小时（14:30），只能选她的班次 13:30–21:30", await evaluate("const i = $dialog().querySelector('input[type=time]'); return !!i && i.value === '14:30' && i.min === '13:30' && i.max === '21:30' && i.required;"), await evaluate("const i = $dialog().querySelector('input[type=time]'); return i ? JSON.stringify([i.value, i.min, i.max]) : 'none';"));
  check("G202 · 弹窗写 Goes to Nadia (next shift, 1:30 PM–9:30 PM)，灰字写排在对方列表的 2:30 PM", await evaluate("const t = $dialog().textContent; return t.includes('Goes to Nadia (next shift, 1:30 PM–9:30 PM)') && $dialog().querySelector('[data-finish-by-hint]').textContent.includes('Shows in Nadia’s list at 2:30 PM');"), await evaluate("return $dialog().textContent;"));
  await evaluate("$setValue($dialog().querySelector('input[type=time]'), '22:00');");
  await evaluate("$btn('Pass over', $dialog()).click();");
  await sleep(400);
  check("G202 · 选了班次外的时间（10 PM）：红字提示，不发请求", (await since(from, (e) => /\/pass-over$/.test(e.path))).length === 0 && (await evaluate("return !!$dialog().querySelector('[role=alert]')?.textContent.includes('within Nadia');")));
  await evaluate("$setValue($dialog().querySelector('input[type=time]'), '15:00');");
  await evaluate("$btn('Pass over', $dialog()).click();");
  await sleep(700);
  reqs = await since(from, (e) => e.method === "POST" && /\/pass-over$/.test(e.path));
  check("G202 · 提交带 finish_by（3:00 PM 洛杉矶 = 22:00Z）", reqs.length === 1 && reqs[0].body?.finish_by === "2026-10-16T22:00:00.000Z", JSON.stringify(reqs));

  await ctl({ reset: true, me: "annie", supervisor: true, g202: true });
  await goto(`${APP}/dashboard`);
  await waitFor("document.querySelector('[data-handovers]')");
  await helpers();
  check("G202 · 主管 Handovers：昨晚的那条标 YESTERDAY、写 finish by 10:00 AM、accepted, not done", await evaluate("const li = document.querySelector('[data-handover=\"50\"]'); return !!li && li.textContent.includes('Yesterday') && li.textContent.includes('finish by 10:00 AM') && li.textContent.includes('accepted, not done');"), await evaluate("return document.querySelector('[data-handovers]').textContent;"));
  check("G202 · 超过 24 小时还没 Done 的也列出来：写日期 Oct 14 · 8:10 PM、older than 24 h", await evaluate("const li = document.querySelector('[data-handover=\"51\"]'); return !!li && li.textContent.includes('Oct 14 · 8:10 PM') && li.textContent.includes('older than 24 h');"), await evaluate("return document.querySelector('[data-handover=\"51\"]')?.textContent;"));
  check("G202 · 主管 Handovers 右上写条数（N handovers，和列出来的行数一致）", await evaluate("const h = document.querySelector('[data-handovers]'); const n = h.querySelectorAll('[data-handover]').length; return n >= 4 && h.textContent.includes(n + ' handovers');"));

  await ctl({ reset: true, me: "annie", supervisor: true });
  await goto(`${APP}/dashboard`);
  await waitFor("$tasksSection()");
  await helpers();

  // ── 改截止时间 ──
  from = (await mockLog()).length;
  await evaluate("const li = $row('BZ Lunch'); $setValue(li.querySelector('input[type=time]'), '17:30');");
  await sleep(600);
  reqs = await since(from, (e) => e.method === "PUT" && /\/due$/.test(e.path));
  check("改时间调 PUT …/due，带新的 due_at", reqs.length === 1 && typeof reqs[0].body?.due_at === "string", JSON.stringify(reqs));

  // ── 加任务（12-19 P1：表单平时收起，点「+ Add task for today」才展开）──
  check("加任务表单默认收起；+ Add task for today aria-expanded=false", await evaluate("return !$q('[data-add-task-form]') && !$q('input[placeholder=\"What needs to be done\"]') && $q('[data-add-task-toggle]').getAttribute('aria-expanded') === 'false';"));
  await evaluate("$q('[data-add-task-toggle]').click();");
  await waitFor("$q('[data-add-task-form]')");
  check("点 + Add task for today：表单在两个键下面、任务列表上面展开，aria-expanded=true", await evaluate("const fm = $q('[data-add-task-form]').getBoundingClientRect(); const acts = $q('[data-task-actions]').getBoundingClientRect(); const tl = $q('[data-timeline-scroll]').getBoundingClientRect(); return fm.top >= acts.bottom && fm.bottom <= tl.top && $q('[data-add-task-toggle]').getAttribute('aria-expanded') === 'true';"));
  check("表单里的 Add 照旧蓝色", await evaluate("return getComputedStyle($btn('Add')).backgroundColor === 'rgb(59, 130, 246)';"));
  from = (await mockLog()).length;
  await evaluate("const inp = $q('input[placeholder=\"What needs to be done\"]'); $setValue(inp, 'ZZ Test one-off task');");
  await evaluate("$btn('Add').click();");
  await sleep(600);
  reqs = await since(from, (e) => e.method === "POST" && e.path === "/api/tasks/today");
  check("Add 调 POST /api/tasks/today：title + assigned_admin_user_id=null，不再带 role / assigned_to_username", reqs.length === 1 && reqs[0].body?.title === "ZZ Test one-off task" && reqs[0].body?.assigned_admin_user_id === null && !("role" in reqs[0].body) && !("assigned_to_username" in reqs[0].body), JSON.stringify(reqs));
  check("Add 成功后表单还开着（preview 没写收起，照派工默认留着）", await evaluate("return !!$q('[data-add-task-form]');"));
  check("新任务（没设时间）在 Anytime 里，写 All shift", await evaluate("const li = $row('ZZ Test one-off task'); return !!li && $part('any').contains(li) && li.querySelector('[data-task-who]').textContent === 'All shift';"));

  // ── 主管加任务：可指定今天在班的某个人（后端 G160；Annie 2026-10-23「主管加任务：动手」）──
  const forSel = "$q(':is(select,[data-select-menu])[aria-label=\"For\"]')";
  check("加任务下拉：第一项 Everyone on shift today（默认选中），后面是今天在班的每个人带班次时间", await evaluate(`const s = ${forSel}; const o = [...s.options].map((x) => x.textContent); return s.value === '' && o[0] === 'Everyone on shift today' && o.length === 6 && o.includes('Lizzie · 9:30 AM–5:30 PM') && o.includes('Veronica · 2:00 AM–10:00 AM');`), await evaluate(`return [...${forSel}.options].map((x) => x.textContent).join('|');`));
  check("下拉没有蓝色底（蓝色只给 Add 键）", await evaluate(`const bg = getComputedStyle(${forSel}).backgroundColor; return !bg.includes('24, 95, 165');`));
  const setFor = (v) => evaluate(`const s = ${forSel}; return $sel(s, '${v}');`);
  await setFor("lizzie");
  from = (await mockLog()).length;
  await evaluate("const inp = $q('input[placeholder=\"What needs to be done\"]'); $setValue(inp, 'ZZ Test for Lizzie');");
  await evaluate("$btn('Add').click();");
  await sleep(600);
  reqs = await since(from, (e) => e.method === "POST" && e.path === "/api/tasks/today");
  check("选 Lizzie 再 Add：POST 带 assigned_to_username=lizzie", reqs.length === 1 && reqs[0].body?.assigned_to_username === "lizzie" && reqs[0].body?.title === "ZZ Test for Lizzie", JSON.stringify(reqs));
  check("加好之后下拉回到 Everyone on shift today、标题清空", await evaluate(`return ${forSel}.value === '' && $q('input[placeholder="What needs to be done"]').value === '';`));
  check("新任务写 Lizzie（不是 All shift）", await evaluate("const li = $row('ZZ Test for Lizzie'); return !!li && li.querySelector('[data-task-who]').textContent === 'Lizzie';"));
  // 400：后端原话，红字在标题框下面；输入和选择都留着，改好能直接再点 Add
  await ctl({ inactive: ["jing"] });
  await setFor("jing");
  await evaluate("const inp = $q('input[placeholder=\"What needs to be done\"]'); $setValue(inp, 'ZZ Test for Jing');");
  await evaluate("$btn('Add').click();");
  await sleep(600);
  check("指定的人被停用（400）：后端原话写在标题框下的红字里", await evaluate("const a = [...document.querySelectorAll('section[aria-label=\"Today\\'s tasks\"] [role=alert]')].map((x) => x.textContent); return a.includes(\"No active staff account with username 'jing'\");"), await evaluate("return [...document.querySelectorAll('[role=alert]')].map((x) => x.textContent).join('|');"));
  check("400 之后标题和选择都留着，没有新任务", await evaluate(`return ${forSel}.value === 'jing' && $q('input[placeholder="What needs to be done"]').value === 'ZZ Test for Jing' && !$li('ZZ Test for Jing');`));
  await ctl({ inactive: [] });
  await evaluate("$btn('Add').click();");
  await sleep(600);
  check("改好后再点 Add：加上了、红字消失", await evaluate("return !!$li('ZZ Test for Jing') && ![...document.querySelectorAll('section[aria-label=\"Today\\'s tasks\"] [role=alert]')].some((x) => x.textContent.includes('No active staff'));"));

  // 收起表单：没填东西不问；填了没 Add 的先问，选取消就不收
  await evaluate("window.__asked = 0; window.confirm = () => { window.__asked++; return false; };");
  await evaluate("$q('[data-add-task-toggle]').click();");
  await sleep(200);
  check("没填东西时点 + Add task for today 收起，不问", await evaluate("return window.__asked === 0 && !$q('[data-add-task-form]');"));
  await evaluate("$q('[data-add-task-toggle]').click();");
  await waitFor("$q('[data-add-task-form]')");
  await evaluate("$setValue($q('input[placeholder=\"What needs to be done\"]'), 'ZZ Test unsaved');");
  await sleep(100);
  await evaluate("$q('[data-add-task-toggle]').click();");
  await sleep(200);
  check("填了没 Add 时收起先问；取消 ⇒ 表单和文字都留着", await evaluate("return window.__asked === 1 && $q('input[placeholder=\"What needs to be done\"]')?.value === 'ZZ Test unsaved';"));
  await evaluate("window.confirm = () => { window.__asked++; return true; };");
  await evaluate("$q('[data-add-task-toggle]').click();");
  await sleep(200);
  check("确定丢掉 ⇒ 表单收起", await evaluate("return window.__asked === 2 && !$q('[data-add-task-form]');"));
  await evaluate("$q('[data-add-task-toggle]').click();");
  await waitFor("$q('[data-add-task-form]')");
  check("再展开是空的", await evaluate("return $q('input[placeholder=\"What needs to be done\"]').value === '';"));

  // ── 本批新板块 / 功能的开关（Annie 2026-10-25「从 my task 开始的所有新板块都要有这个开关，只有 super admin 可以控制」）──
  // 三档：Everyone（staff）/ Admins（admin）/ Super Admin only。后端还没登记 key 时按前端默认值算（统计行、Today's team、Reply 只 Super Admin）。
  await ctl({ reset: true, me: "lizzie", supervisor: false, admin: false, notices: true, gates: "unregistered", superadmin: false, gateVis: {} });
  await openDashboard();
  await waitFor("document.querySelector('[data-message-card]')", 8000);
  await sleep(800);
  check("开关（key 未登记）· 员工：统计行、Today's team 都不画；整周排班照旧在", await evaluate("return !document.querySelector('[data-stats-row]') && !document.querySelector('[data-today-team]') && !!document.querySelector('[data-dashboard-schedule]');"));
  check("开关（key 未登记）· 员工：没有任何「Visible to」控件", await evaluate("return !document.querySelector('[data-visibility-control]');"));
  check("开关（key 未登记）· 员工：消息卡没有小的 Tracking page 链接，说明写 reply on its tracking page", await evaluate("return !document.querySelector('[data-message-card] a') && document.body.textContent.includes('Click a message to reply on its tracking page.');"));
  await evaluate("document.querySelector('[data-message-card]').click();");
  await waitFor("location.pathname.includes('tracking')", 8000);
  check("开关（key 未登记）· 员工：点消息卡照旧跳 tracking 页，不弹对话框", await evaluate("return location.pathname.includes('morning-pickup/tracking');"), await evaluate("return location.href;"));
  // Super Admin：key 未登记时照样看得到，黄色虚线框 + 控件选在 Super Admin only。
  await ctl({ reset: true, me: "annie", supervisor: true, admin: false, notices: false, gates: "unregistered", superadmin: true, gateVis: {} });
  await openDashboard();
  await waitFor("document.querySelector('[data-stats-row]') && document.querySelectorAll('[data-team-row]').length === 5", 8000);
  check("开关（key 未登记）· Super Admin：统计行、Today's team 都在，黄色虚线框（还没放给员工）", await evaluate("return document.querySelector('[data-stats-row]').hasAttribute('data-staff-hidden') && document.querySelector('[data-today-team]').hasAttribute('data-staff-hidden');"));
  check("开关 · Super Admin：统计行、Today's team、Messages（Reply pop-up）各一个三档控件，都选在 Super Admin only，写着谁看得到", await evaluate("const st = document.querySelector('[data-stats-row]'), tm = document.querySelector('[data-today-team]'), ms = $msgs(); return [st, tm, ms].every((x) => $vcur(x) === 'super_admin_only' && x.querySelectorAll('[data-visibility-control] [role=radio]').length === 3) && ms.textContent.includes('Reply pop-up:') && tm.textContent.includes('Only Super Admin can see this.');"));
  check("开关 · 控件不用蓝色（蓝色只给提交键）", await evaluate("return [...document.querySelectorAll('[data-visibility-control] [role=radio]')].every((b) => !b.className.includes('3b82f6') && getComputedStyle(b).backgroundColor !== 'rgb(59, 130, 246)');"));
  check("开关 · Super Admin：点消息卡直接弹对话框（Reply 弹框对 Super Admin 可用）", await (async () => { await evaluate("document.querySelector('[data-message-card]').click();"); await sleep(1200); const ok = await evaluate("return location.pathname === '/dashboard' && !!document.querySelector('[data-conversation-context], [role=dialog]');"); await evaluate("document.querySelector('[aria-label=Close]')?.click(); [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Close')?.click();"); await sleep(300); return ok; })());
  from = (await mockLog()).length;
  await evaluate("$vset(document.querySelector('[data-today-team]'), 'staff');");
  await waitFor("$vcur(document.querySelector('[data-today-team]')) === 'staff'", 5000);
  check("开关 · Super Admin 把 Today's team 设成 Everyone：PUT {widgets:{dashboard_today_team:'staff'}}，虚线框消失、写 Everyone can see this", (await since(from, (e) => e.method === "PUT" && e.path === "/api/settings/dashboard-widgets" && e.body?.widgets?.dashboard_today_team === "staff")).length > 0 && await evaluate("const s = document.querySelector('[data-today-team]'); return !s.hasAttribute('data-staff-hidden') && s.textContent.includes('Everyone can see this');"));
  from = (await mockLog()).length;
  await evaluate("$vset($msgs(), 'staff');");
  await waitFor("$vcur($msgs()) === 'staff'", 5000);
  check("开关 · Super Admin 把 Reply pop-up 设成 Everyone：PUT {widgets:{dashboard_reply:'staff'}}", (await since(from, (e) => e.method === "PUT" && e.body?.widgets?.dashboard_reply === "staff")).length > 0);
  from = (await mockLog()).length;
  await evaluate("$vset(document.querySelector('[data-stats-row]'), 'admin');");
  await waitFor("$vcur(document.querySelector('[data-stats-row]')) === 'admin'", 5000);
  check("开关 · Super Admin 把统计行设成 Admins：PUT {widgets:{dashboard_stats:'admin'}}，仍是虚线框（员工看不到）、写 Only admins and Super Admin", (await since(from, (e) => e.method === "PUT" && e.body?.widgets?.dashboard_stats === "admin")).length > 0 && await evaluate("const s = document.querySelector('[data-stats-row]'); return s.hasAttribute('data-staff-hidden') && s.textContent.includes('Only admins and Super Admin can see this.');"));
  // 放给员工后：员工看得到 Today's team、能在 Dashboard 里直接回复；统计行是 Admins，员工仍看不到。没有控件。
  await ctl({ me: "lizzie", supervisor: false, admin: false, superadmin: false });
  await openDashboard();
  await waitFor("document.querySelectorAll('[data-team-row]').length === 5", 8000);
  check("放给员工后 · 员工：Today's team 在（实线框、没有控件），统计行（Admins）仍看不到", await evaluate("const s = document.querySelector('[data-today-team]'); return !s.hasAttribute('data-staff-hidden') && !document.querySelector('[data-visibility-control]') && !document.querySelector('[data-stats-row]');"));
  check("放给员工后 · 员工：消息卡有小的 Tracking page 链接，说明写 reply right here", await evaluate("return !!document.querySelector('[data-message-card] a') && document.body.textContent.includes('Click a message to reply right here.');"));
  // Admins 这一档：admin 看得到统计行，supervisor 看不到；两人都没有控件。
  await ctl({ me: "lizzie", supervisor: true, admin: false, superadmin: false });
  await openDashboard();
  await waitFor("document.querySelectorAll('[data-team-row]').length === 5", 8000);
  check("统计行设成 Admins · supervisor：看不到统计行、没有控件", await evaluate("return !document.querySelector('[data-stats-row]') && !document.querySelector('[data-visibility-control]');"));
  await ctl({ me: "lizzie", supervisor: true, admin: true, superadmin: false });
  await openDashboard();
  await waitFor("document.querySelector('[data-stats-row]')", 8000);
  check("统计行设成 Admins · admin：看得到统计行、没有控件", await evaluate("return !!document.querySelector('[data-stats-row]') && !document.querySelector('[data-visibility-control]');"));
  // ── Notice / 任务块的开关（Annie 2026-10-25「把task和notice都加上开关」）：默认 Everyone，key 读不到也当 Everyone ──
  check("Notice / 任务开关（key 未登记）· 员工：Notice、My tasks 照旧都在（默认 Everyone）", await (async () => { await ctl({ admin: false, supervisor: false, gateVis: {} }); await openDashboard(); return evaluate(`return !!${NOTICE} && !!document.querySelector('section[aria-label="My tasks"]') && !document.querySelector('[data-visibility-control]');`); })());
  check("Today's team 对员工关着：My tasks 占满整行，不留空位", await (async () => { await ctl({ admin: false, supervisor: false, gateVis: { dashboard_today_team: "super_admin_only" } }); await openDashboard(); const r = await evaluate(`const t = $tasksSection().getBoundingClientRect(); const n = ${NOTICE}.getBoundingClientRect(); return !document.querySelector('[data-today-team]') && t.width > n.width * 0.95;`); await ctl({ gateVis: { dashboard_today_team: "staff" } }); return r; })());
  await ctl({ reset: true, me: "annie", supervisor: true, admin: false, notices: true, gates: "unregistered", superadmin: true, gateVis: {} });
  await openDashboard();
  await waitFor(`${NOTICE} && $vcur($tasksSection())`, 8000);
  check("Notice / 任务开关 · Super Admin：Notice、Today's tasks 标题行各一个控件，默认选在 Everyone、实线框", await evaluate(`const t = $tasksSection(); return $vcur(${NOTICE}) === 'staff' && $vcur(t) === 'staff' && ${NOTICE}.textContent.includes('Everyone can see this') && !t.hasAttribute('data-staff-hidden') && !${NOTICE}.hasAttribute('data-staff-hidden');`));
  from = (await mockLog()).length;
  await evaluate(`$vset($tasksSection(), 'super_admin_only');`);
  await waitFor(`$vcur($tasksSection()) === 'super_admin_only'`, 5000);
  check("Notice / 任务开关 · Super Admin 把任务块设成 Super Admin only：PUT {widgets:{dashboard_tasks:'super_admin_only'}}，自己仍看得到、变黄色虚线框", (await since(from, (e) => e.method === "PUT" && e.body?.widgets?.dashboard_tasks === "super_admin_only")).length > 0 && await evaluate(`return $tasksSection().hasAttribute('data-staff-hidden');`));
  from = (await mockLog()).length;
  await evaluate(`$vset(${NOTICE}, 'super_admin_only');`);
  await waitFor(`$vcur(${NOTICE}) === 'super_admin_only'`, 5000);
  check("Notice / 任务开关 · Super Admin 把 Notice 设成 Super Admin only：PUT {widgets:{dashboard_notice:'super_admin_only'}}", (await since(from, (e) => e.method === "PUT" && e.body?.widgets?.dashboard_notice === "super_admin_only")).length > 0);
  // 员工（统计行放开，好看依赖的那两项是否跟着藏）：任务块、Notice 都不画，Tasks remaining / Handover to accept 不显示，任务提醒小窗也不出
  await ctl({ me: "lizzie", supervisor: false, admin: false, superadmin: false, gateVis: { dashboard_tasks: "super_admin_only", dashboard_notice: "super_admin_only", dashboard_stats: "staff" } });
  await goto(`${APP}/dashboard`);
  await waitFor("document.querySelector('[data-stats-row]')", 10000);
  await sleep(2500);
  await helpers();
  check("关掉后 · 员工：没有 My tasks、没有 Notice、没有 Task reminder 小窗；统计行里没有 Tasks remaining、Handover to accept，Messages need reply 还在", await evaluate(`const s = document.querySelector('[data-stats-row]'); return !document.querySelector('section[aria-label="My tasks"]') && !${NOTICE} && !document.querySelector('[aria-label="Task reminder"]') && !s.querySelector('[data-stat=tasks]') && !s.querySelector('[data-stat=handovers]') && !!s.querySelector('[data-stat=messages]');`), await evaluate("return document.querySelector('[data-stats-row]')?.textContent;"));
  await ctl({ reset: true, gates: "open", superadmin: false, admin: false, gateVis: {} });

  // ── 后端没上线（404，就是现在真实的情况）：整块安静收起，不挡其余 Dashboard ──
  // ── 任务块按 tasks.view_own 显示（后端 d7 d51b9111：/api/tasks/today 只认它）──
  await ctl({ reset: true, me: "lizzie", supervisor: false, admin: false, superadmin: false, notices: false, gates: "open", gateVis: {}, perms: ["dashboard.view", "tasks.view_all"] });
  await goto(`${APP}/dashboard`);
  await waitFor("document.querySelector('section[aria-label=\"My shortcuts\"]')");
  await sleep(1500);
  await helpers();
  check("权限开着、只勾 tasks.view_all（没有 view_own）：不出任务块、统计行没有 Tasks remaining", await evaluate("return !$tasksSection() && !document.querySelector('[data-stat=tasks]');"));
  await ctl({ perms: ["dashboard.view", "tasks.view_own"] });
  await goto(`${APP}/dashboard`);
  await waitFor("document.querySelector('section[aria-label=\"My tasks\"]')");
  check("勾了 tasks.view_own：任务块照常（员工样子不变）", await evaluate("return !!document.querySelector('section[aria-label=\"My tasks\"]');"));
  await ctl({ perms: null });

  await ctl({ reset: true, notReady: true, failGet: false, fail401: false });
  await goto(`${APP}/dashboard`);
  await waitFor("document.body.textContent.includes('My shortcuts')");
  await helpers();
  check("Dashboard 其余部分照常显示，任务框安静收起（不写错误、不占位）", await evaluate("return document.body.textContent.includes('My shortcuts') && !document.querySelector('section[aria-label=\"My tasks\"]') && !document.querySelector('section[aria-label=\"Today\\'s tasks\"]') && !document.body.textContent.includes('Could not load today');"));

  // ── 500：错误提示 + 不影响页面其余部分 ──
  await ctl({ reset: true, notReady: false, failGet: true, fail401: false });
  from = (await mockLog()).length;
  await goto(`${APP}/dashboard`);
  await waitFor("document.body.textContent.includes('Could not load')");
  check("接口 500：写 Could not load today's tasks", await evaluate("return document.body.textContent.includes(\"Could not load today\\u2019s tasks\");"));

  // ── 401：跳旧后台登录页 ──
  await ctl({ reset: true, notReady: false, failGet: false, fail401: true });
  await goto(`${APP}/dashboard`);
  await waitFor("location.href.includes('/auth/login')", 8000);
  check("401 跳登录页，带 next", await evaluate("return location.href.includes('/auth/login') && location.href.includes('next=');"), await evaluate("return location.href;"));
}

// ── 点已读之前发出的 GET 晚到（12-28）：旧回包不能把已读的写回面板；新提醒照样进来；没存上的照旧回来 ──
// TASKS_ONLY=staleNotices：只跑这一段。
async function runStaleNotices() {
  const NOTICE = "document.querySelector('aside[aria-label=\"Notice\"]')";
  // 藏到后台再回来 = 马上轮询一次（lib/visible-poll.ts）。
  const poll = () => evaluate("for (const v of ['hidden', 'visible']) { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); }");
  const listGet = (e) => e.method === "GET" && e.path === "/api/notices";
  const readPost = (e) => e.method === "POST" && /^\/api\/notices\/\d+\/read$/.test(e.path);
  const until = async (fn, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(100); } return false; };
  const kinds = () => evaluate(`return [...${NOTICE}.querySelectorAll('li')].filter(l => l.dataset.noticeKind !== 'handover').map(l => l.textContent.slice(0, 60));`);
  const got = (t) => `$btn('Got it', [...${NOTICE}.querySelectorAll('li')].find(l => l.textContent.includes('${t}')))`;
  const openFresh = async () => {
    await ctl({ reset: true, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: true, confirmNotices: false, pickupNotice: false, g414Notices: false, pickupTimeNotice: false, lunchNotice: false, holdNotices: 0, failRead: false });
    await evaluate("window.__stale = true;");
    await goto(`${APP}/dashboard`);
    await waitFor(`!window.__stale && ${NOTICE} && ${NOTICE}.textContent.includes('Oct 23')`);
    await helpers();
    await sleep(1000); // 首次载入的 GET 都回来（dev 会请求两次）
    // 数面板 GET 收到几个回包，等「压住的那条到了」用。
    await evaluate("window.__lists = 0; const f = window.fetch; window.fetch = async (...a) => { const r = await f(...a); if (/\\/api\\/notices\\?.*limit=50/.test(String(a[0]?.url ?? a[0]))) setTimeout(() => { window.__lists++; }, 200); return r; };");
  };
  const HOLD = 4000;
  /** 发一条被压住的 GET → 点 → 已读都存好 → 旧回包到了；返回点完和旧回包到了以后的面板。 */
  const staleRun = async (clickJs, posts) => {
    await openFresh();
    const before = await kinds();
    const from4 = (await mockLog()).length;
    await ctl({ holdNotices: HOLD });
    await poll();
    const sent = await until(async () => (await since(from4, listGet)).length >= 1);
    await ctl({ holdNotices: 0 });
    await evaluate(clickJs);
    const saved = await until(async () => (await since(from4, readPost)).length >= posts(before));
    const after = await kinds();
    const inFlight = (await evaluate("return window.__lists;")) === 0; // 这时旧回包还没到，才算测到
    const late = await until(() => evaluate("return window.__lists >= 1;"));
    return { before, after, later: await kinds(), ok: sent && saved && inFlight && late };
  };
  const one = await staleRun(`${got("Oct 23")}.click();`, () => 1);
  check("点 Got it 之前发出的 GET 晚到（压住 4 秒）：已读的那条不会回到面板，别的提醒都在",
    one.ok && one.before.length > 1 && one.after.length === one.before.length - 1 && JSON.stringify(one.later) === JSON.stringify(one.after), JSON.stringify(one));
  const all = await staleRun(`$btn('Mark all as read', ${NOTICE}).click();`, (b) => b.length);
  check("点 Mark all as read 之前发出的 GET 晚到（压住 4 秒）：已读的都不会回到面板", all.ok && all.before.length > 1 && all.after.length === 0 && all.later.length === 0, JSON.stringify(all));
  await ctl({ lunchNotice: true });
  await poll();
  check("已读以后下一次轮询：新来的提醒照样进来，已读的不回来", (await waitFor(`${NOTICE}.textContent.includes('Bus 12')`)) && (await kinds()).length === 1, JSON.stringify(await kinds()));
  // 没存上（500）：照旧重拉，提醒回到面板。
  for (const [name, clickJs] of [["Got it", `${got("Oct 23")}.click();`], ["Mark all as read", `$btn('Mark all as read', ${NOTICE}).click();`]]) {
    await openFresh();
    const before = await kinds();
    const from5 = (await mockLog()).length;
    await ctl({ failRead: true });
    const gone = await evaluate(`${clickJs} await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return true;`);
    const back = await until(async () => (await since(from5, readPost)).length >= 1 && JSON.stringify(await kinds()) === JSON.stringify(before) && (await evaluate("return window.__lists >= 1;")));
    check(`${name} 没存上（500）：重拉后提醒回到面板，不会被藏掉`, gone && back, JSON.stringify({ before, now: await kinds() }));
  }
  await ctl({ failRead: false, holdNotices: 0, lunchNotice: false });
}

// ── 139 = G269 Daily task list（Annie 2026-11-14「B, A, A, A 动手」，preview ②）──
async function runDailyTaskList() {
  // 员工：没有 Daily task list 键
  await ctl({ reset: true, me: "lizzie", supervisor: false, admin: false, superadmin: false, notices: false, gates: "open" });
  await openDashboard();
  check("139 · 员工（My tasks）没有 Edit fixed tasks / Add task for today 键", await evaluate("return !!$tasksSection() && !document.querySelector('[data-daily-task-list-open]') && !document.querySelector('[data-add-task-toggle]');"));

  await ctl({ reset: true, me: "annie", supervisor: true, admin: false, superadmin: false, notices: false, gates: "open" });
  await openDashboard();
  await waitFor("document.querySelector('[data-daily-task-list-open]')");
  // 12-19 Look C + P1（Annie「选C」「动手」）：两个键并排在说明文字下面，Annie 12-19 改成白底黑字（#fff / #000），13.5px 粗、34px 高、圆角 10px
  const KEY_STYLE = "(b) => { const c = getComputedStyle(b); return c.backgroundColor === 'rgb(255, 255, 255)' && c.color === 'rgb(0, 0, 0)' && c.fontSize === '13.5px' && c.fontWeight === '700' && Math.round(b.getBoundingClientRect().height) === 34 && c.borderTopLeftRadius === '10px' && !!b.querySelector('svg'); }";
  check("12-19 · 两个键：Edit fixed tasks / Add task for today，白底黑字（13.5px 粗、34px 高、圆角 10、带图标）", await evaluate(`const st = ${KEY_STYLE}; const e = document.querySelector('[data-daily-task-list-open]'); const a = document.querySelector('[data-add-task-toggle]'); return e.textContent.trim() === 'Edit fixed tasks' && a.textContent.trim() === 'Add task for today' && st(e) && st(a);`), await evaluate("const e = document.querySelector('[data-daily-task-list-open]'); const c = getComputedStyle(e); return [e.textContent, c.backgroundColor, c.color, c.fontSize, c.fontWeight, e.getBoundingClientRect().height, c.borderTopLeftRadius].join('|');"));
  check("12-19 · 标题行没有键，只有 Visible to 开关那一格", await evaluate("const row = $tasksSection().querySelector('h2').parentElement; return row.querySelectorAll('button:not([role=radio])').length === 0 && !row.contains(document.querySelector('[data-daily-task-list-open]'));"), await evaluate("return $tasksSection().querySelector('h2').parentElement.innerHTML.slice(0, 400);"));
  check("12-19 · 两个键并排在灰色说明文字下面、任务列表上面", await evaluate("const e = document.querySelector('[data-daily-task-list-open]').getBoundingClientRect(); const a = document.querySelector('[data-add-task-toggle]').getBoundingClientRect(); const ps = $tasksSection().querySelectorAll(':scope > p'); const lastP = ps[ps.length - 1].getBoundingClientRect(); const tl = $tasksSection().querySelector('[data-timeline-scroll]').getBoundingClientRect(); return Math.abs(e.top - a.top) < 2 && a.left > e.right && e.top >= lastP.bottom && e.bottom <= tl.top;"));
  // 手机宽：两个键都露在外面（不进 ⋯），跟全站一起缩到 26px、13px 字
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(500);
  check("12-19 · 手机宽 390：两个键都看得见，缩成 26px 高、13px 字；整页不左右晃", await evaluate("return [...document.querySelectorAll('[data-daily-task-list-open],[data-add-task-toggle]')].every((b) => { const r = b.getBoundingClientRect(); const c = getComputedStyle(b); return r.width > 0 && Math.round(r.height) === 26 && c.fontSize === '13px' && r.right <= innerWidth; }) && document.documentElement.scrollWidth <= innerWidth;"), await evaluate("return [...document.querySelectorAll('[data-daily-task-list-open],[data-add-task-toggle]')].map((b) => [b.getBoundingClientRect().height, getComputedStyle(b).fontSize, b.getBoundingClientRect().right].join('/')).join(' ');"));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(300);
  let from = (await mockLog()).length;
  // dev 的 StrictMode 会把窗口挂载两次，第一次的请求随即取消；取消前常常已到 mock，mock 就记成 2 次。
  // 所以在页面里记，数没被取消的：真的多发一次照样挂。
  await evaluate("window.__tplGets = []; const f = window.__tplFetch = window.fetch; window.fetch = (...a) => { const m = (a[1]?.method ?? a[0]?.method ?? 'GET').toUpperCase(); if (m === 'GET' && new URL(String(a[0]?.url ?? a[0]), location.href).pathname === '/api/tasks/templates') window.__tplGets.push(a[1]?.signal ?? a[0]?.signal ?? null); return f(...a); };");
  await evaluate("document.querySelector('[data-daily-task-list-open]').click();");
  await waitFor("document.querySelectorAll('[data-daily-task-list] tr[data-template-id]').length === 4");
  let reqs = await since(from, (e) => e.method === "GET" && e.path === "/api/tasks/templates");
  const liveGets = await evaluate("window.fetch = window.__tplFetch; return window.__tplGets.filter((s) => !s?.aborted).length;");
  check("139 · 点 Edit fixed tasks 打开窗口：标题 Daily task list，GET /api/tasks/templates，列出 4 条", reqs.length >= 1 && liveGets === 1 && (await evaluate("const d = document.querySelector('[data-daily-task-list]'); return d.getAttribute('role') === 'dialog' && d.querySelector('h2').textContent === 'Daily task list' && d.textContent.includes('Changes start from tomorrow’s list.');")), "没取消的 " + liveGets + " 次；mock " + JSON.stringify(reqs.map((e) => e.path + e.query)) + " " + (await evaluate("return document.querySelectorAll('[data-daily-task-list] tr[data-template-id]').length + ' ' + !!document.querySelector('[data-daily-task-list]');")));
  const row = (id) => `document.querySelector('[data-daily-task-list] tr[data-template-id="${id}"]')`;
  check("139 · 列：Task / Priority / Time / How often / Opens；8:00 – 10:00 AM、Every day、Dispatch", await evaluate(`const h = [...document.querySelectorAll('[data-daily-task-list] th')].map(x => x.textContent.trim()); const c = [...${row(1)}.cells].map(x => x.textContent); return h.slice(0,5).join('|') === 'Task|Priority|Time|How often|Opens' && c[1] === 'High' && c[2] === '8:00 – 10:00 AM' && c[3] === 'Every day' && c[4] === 'Dispatch';`), await evaluate(`return [...${row(1)}.cells].map(x => x.textContent).join('|');`));
  check("139 · 跨上下午写全（8:00 AM – 9:30 PM）、Every hour", await evaluate(`const c = [...${row(2)}.cells].map(x => x.textContent); return c[2] === '8:00 AM – 9:30 PM' && c[3] === 'Every hour';`), await evaluate(`return [...${row(2)}.cells].map(x => x.textContent).join('|');`));
  check("139 · 停用的：灰色、标 OFF，All shift、Every 7 days", await evaluate(`const r = ${row(4)}; const c = [...r.cells].map(x => x.textContent); return r.dataset.templateOff === 'true' && c[0].endsWith('OFF') && c[2] === 'All shift' && c[3] === 'Every 7 days' && getComputedStyle(r).color !== 'rgb(255, 255, 255)';`));
  check("139 · 窗口里有 How to use — Daily task list（5 条）", await evaluate("const d = document.querySelector('[data-daily-task-list] details'); return d.textContent.includes('How to use — Daily task list') && d.querySelectorAll('li').length === 5;"));

  // 编辑：只发改了的字段
  await evaluate(`${row(2)}.querySelector('button').click();`);
  await waitFor("document.querySelector('[data-template-form]')");
  const f = (k) => `document.querySelector('[data-template-form] [data-field="${k}"]')`;
  const setSel = (k, v) => evaluate(`const s = ${f(k)}; return $sel(s, '${v}');`);
  check("139 · Edit：表单在这一行下面展开，带原值（标题、Every hour、08:00–21:30、Tour Tracking、Note、Active 勾着）", await evaluate(`return ${row(2)}.nextElementSibling.contains(document.querySelector('[data-template-form]')) && ${f("title")}.value === 'Reply to guest messages in Tracking' && ${f("frequency")}.value === 'hourly' && ${f("from")}.value === '08:00' && ${f("to")}.value === '21:30' && ${f("link")}.value === '/tour-confirmation/tracking' && ${f("note")}.value.startsWith('Reply within') && ${f("active")}.checked;`));
  const saveBtn = "[...document.querySelectorAll('[data-template-form] button')].find(b => b.textContent === 'Save')";
  check("139 · Save 是蓝色 #3b82f6（提交键）", await evaluate(`return getComputedStyle(${saveBtn}).backgroundColor === 'rgb(59, 130, 246)';`));
  await evaluate(`$setValue(${f("title")}, 'ZZ Test reply to guests');`);
  await setSel("priority", "high");
  from = (await mockLog()).length;
  await sleep(200);
  check("139 · 改了还没按 Save：不发请求（先暂存）", (await since(from, (e) => e.method === "PATCH")).length === 0);
  await evaluate(`${saveBtn}.click();`);
  await waitFor("document.querySelector('[data-template-form] [role=status]')");
  reqs = await since(from, (e) => e.method === "PATCH");
  check("139 · Save：PATCH /api/tasks/templates/2 只带改了的 title、priority", reqs.length === 1 && reqs[0].path === "/api/tasks/templates/2" && JSON.stringify(Object.keys(reqs[0].body).sort()) === '["priority","title"]' && reqs[0].body.title === "ZZ Test reply to guests" && reqs[0].body.priority === "high", JSON.stringify(reqs));
  check("139 · 存好：绿字 Saved — starts from tomorrow’s list；表格这一行跟着变", await evaluate(`const s = document.querySelector('[data-template-form] [role=status]'); return s.textContent === 'Saved — starts from tomorrow’s list' && getComputedStyle(s).color === 'rgb(74, 222, 128)' && ${row(2)}.cells[0].textContent === 'ZZ Test reply to guests' && ${row(2)}.cells[1].textContent === 'High';`));

  // 前端先挡：Every hour 没有 From
  await evaluate(`$setValue(${f("from")}, '');`);
  from = (await mockLog()).length;
  await evaluate(`${saveBtn}.click();`);
  await sleep(300);
  check("139 · Every hour 清空 From：红字 Every hour needs a From and To.，不发请求", (await since(from, (e) => e.method === "PATCH")).length === 0 && (await evaluate("const a = document.querySelector('[data-template-form] [role=alert]'); return a?.textContent === 'Every hour needs a From and To.' && getComputedStyle(a).color === 'rgb(248, 113, 113)';")));

  // 有没存的改动：Close 先问；选「留下」窗口还在
  await evaluate("window.__asked = 0; window.confirm = () => { window.__asked++; return false; };");
  await evaluate("[...document.querySelectorAll('[data-daily-task-list] button')].find(b => b.textContent === 'Close').click();");
  await sleep(200);
  check("139 · 没存的改动点 Close：先问，选留下窗口还在、改动还在", await evaluate(`return window.__asked === 1 && !!document.querySelector('[data-daily-task-list]') && ${f("from")}.value === '';`));
  await evaluate("[...document.querySelectorAll('[data-template-form] button')].find(b => b.textContent === 'Cancel').click();");
  await sleep(150);
  check("139 · Cancel：表单收起，不存", await evaluate("return !document.querySelector('[data-template-form]');"));

  // 停用：取消 Active ⇒ PATCH {is_active:false}，这一行变灰标 OFF
  await evaluate(`${row(1)}.querySelector('button').click();`);
  await waitFor("document.querySelector('[data-template-form]')");
  await evaluate(`${f("active")}.click();`);
  from = (await mockLog()).length;
  await evaluate(`${saveBtn}.click();`);
  await waitFor("document.querySelector('[data-template-form] [role=status]')");
  reqs = await since(from, (e) => e.method === "PATCH");
  check("139 · 取消 Active 再 Save：PATCH /api/tasks/templates/1 {is_active:false}，这一行灰色标 OFF", reqs.length === 1 && reqs[0].path === "/api/tasks/templates/1" && JSON.stringify(reqs[0].body) === '{"is_active":false}' && (await evaluate(`return ${row(1)}.dataset.templateOff === 'true' && ${row(1)}.cells[0].textContent.endsWith('OFF');`)), JSON.stringify(reqs));
  await evaluate("[...document.querySelectorAll('[data-template-form] button')].find(b => b.textContent === 'Cancel').click();");

  // 后端 400：原话红字，表单内容留着
  await evaluate(`${row(3)}.querySelector('button').click();`);
  await waitFor("document.querySelector('[data-template-form]')");
  await evaluate(`$setValue(${f("title")}, 'ZZ Test too long');`);
  await evaluate(`${saveBtn}.click();`);
  await waitFor("document.querySelector('[data-template-form] [role=alert]')");
  check("139 · 后端 400：红字后端原话，表单里的字留着", await evaluate(`return document.querySelector('[data-template-form] [role=alert]').textContent === 'title must be at most 200 characters' && ${f("title")}.value === 'ZZ Test too long' && ${row(3)}.cells[0].textContent === 'Print the Morning Relay list';`));
  await evaluate("window.__asked = 0; window.confirm = () => { window.__asked++; return true; };");

  // + Add task：只打开表单（ghost 键），Save 才 POST
  from = (await mockLog()).length;
  await evaluate("document.querySelector('[data-template-add]').click();");
  await waitFor("document.querySelector('[data-template-form] strong')?.textContent === 'New task'");
  check("139 · 有没存的改动点 + Add task：先问一句；表单 New task 在表格上面，键不是蓝色，没发请求", (await evaluate("const form = document.querySelector('[data-template-form]'); const t = document.querySelector('[data-daily-task-list] table'); return window.__asked === 1 && !!(form.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) && getComputedStyle(document.querySelector('[data-template-add]')).backgroundColor === 'rgba(0, 0, 0, 0)';")) && (await since(from, (e) => e.method !== "GET")).length === 0);
  await evaluate(`$setValue(${f("title")}, 'ZZ Test daily check');`);
  await evaluate(`$setValue(${f("from")}, '09:00');`);
  await evaluate(`$setValue(${f("to")}, '11:00');`);
  await setSel("frequency", "every_n_days");
  await sleep(100);
  await evaluate(`$setValue(${f("every-n")}, '3');`);
  await setSel("link", "/manifests");
  await evaluate(`${saveBtn}.click();`);
  await waitFor("document.querySelector('[data-template-form] [role=status]')");
  reqs = await since(from, (e) => e.method === "POST" && e.path === "/api/tasks/templates");
  const b = reqs[0]?.body ?? {};
  check("139 · 新加 Save：POST 带 title、every_n_days 3、09:00–11:00、Manifests、排在最后（sort_order 5）", reqs.length === 1 && b.title === "ZZ Test daily check" && b.frequency === "every_n_days" && b.frequency_every_n_days === 3 && b.window_start_time === "09:00" && b.window_end_time === "11:00" && b.link_href === "/manifests" && b.link_label === "Manifests" && b.sort_order === 5, JSON.stringify(reqs));
  check("139 · 新的一条出现在表格最后：9:00 – 11:00 AM、Every 3 days；绿字 Saved", await evaluate("const rows = [...document.querySelectorAll('[data-daily-task-list] tr[data-template-id]')]; const c = [...rows[rows.length - 1].cells].map(x => x.textContent); return rows.length === 5 && c[0] === 'ZZ Test daily check' && c[2] === '9:00 – 11:00 AM' && c[3] === 'Every 3 days' && c[4] === 'Manifests' && !!document.querySelector('[data-template-form] [role=status]');"), await evaluate("const rows = [...document.querySelectorAll('[data-daily-task-list] tr[data-template-id]')]; return [...rows[rows.length - 1].cells].map(x => x.textContent).join('|');"));

  // 手机宽：窗口在屏幕内、整页不左右晃（表格自己横滚），How to use 排到最下面
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(500);
  check("139 · 手机宽 390：整页不左右晃，窗口在屏幕内；How to use 排在表格下面", await evaluate("const d = document.querySelector('[data-daily-task-list]'); const r = d.getBoundingClientRect(); const det = d.querySelector('details').parentElement; const tbl = d.querySelector('table').parentElement; return document.documentElement.scrollWidth <= innerWidth && r.left >= 0 && r.right <= innerWidth + 1 && det.getBoundingClientRect().top > tbl.getBoundingClientRect().top;"), await evaluate("const d = document.querySelector('[data-daily-task-list]').getBoundingClientRect(); return JSON.stringify([document.documentElement.scrollWidth, innerWidth, d.left, d.right]);"));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(300);

  // 没改动时 Close 不问
  await evaluate("window.__asked = 0;");
  await evaluate("[...document.querySelectorAll('[data-daily-task-list] button')].find(b => b.textContent === 'Close').click();");
  await sleep(200);
  check("139 · 没改动点 Close：不问，直接关", await evaluate("return window.__asked === 0 && !document.querySelector('[data-daily-task-list]');"));
}

// ── 139 = G269 今天任务的 Edit（preview ①；PATCH /api/tasks/today/{id} 按后端 25 草稿，mock）──
// ── 页脚 History（Annie 2026-12-19「就在页脚放个history就可以了」「哪些工作出去」；后端 2f，mock 照接口说明）──
async function runHistory() {
  const H = "document.querySelector('[data-task-history]')";
  const toggle = `${H}.querySelector('[data-task-history-toggle]')`;
  const row = (id) => `document.querySelector('[data-history-task="${id}"]')`;
  // 员工视角没有 History
  await ctl({ reset: true, me: "lizzie", supervisor: false, admin: false, superadmin: false, notices: false, gates: "open" });
  await openDashboard();
  check("History · 员工（My tasks）没有 History", await evaluate(`return !!$tasksSection() && !${H};`));

  await ctl({ reset: true, me: "annie", supervisor: true, admin: false, superadmin: false, notices: false, gates: "open" });
  await openDashboard();
  await waitFor(H);
  let from = (await mockLog()).length;
  check("History · 主管：在 Today's tasks 块最底下，默认收起、还没拉接口", await evaluate(`const sec = $tasksSection(); const h = ${H}; return sec.contains(h) && sec.lastElementChild === h && ${toggle}.getAttribute('aria-expanded') === 'false' && ${toggle}.textContent.includes('History') && !h.querySelector('[data-history-summary]');`) && (await since(0, (e) => e.path === "/api/tasks/history")).length === 0);
  await evaluate(`${toggle}.click();`);
  await waitFor(`${H}.querySelector('[data-history-summary]')`);
  let reqs = await since(from, (e) => e.path === "/api/tasks/history");
  check("History · 展开：GET /api/tasks/history?date=今天（2026-10-16），日期框是今天，› 不能点", reqs.length === 1 && reqs[0].query.includes("date=2026-10-16") && (await evaluate(`return ${H}.querySelector('input[type=date]').value === '2026-10-16' && ${H}.querySelector('[aria-label="Next day"]').disabled;`)), JSON.stringify(reqs));
  check("History · 汇总一行纯文字：2 of 4 done · 2 not done · 1 late · 2 passed over（不是胶囊、不蓝）", await evaluate(`const p = ${H}.querySelector('[data-history-summary]'); const c = getComputedStyle(p); return p.textContent === '2 of 4 done · 2 not done · 1 late · 2 passed over' && c.backgroundColor === 'rgba(0, 0, 0, 0)' && c.borderTopWidth === '0px';`), await evaluate(`return ${H}.querySelector('[data-history-summary]').textContent;`));
  check("History · Done 绿字：Done 1:05 PM by Anita；负责人 Anita", await evaluate(`const r = ${row(501)}; const st = r.querySelector('[data-history-status] span'); return st.textContent === 'Done 1:05 PM by Anita' && getComputedStyle(st).color === 'rgb(74, 222, 128)' && r.querySelector('[data-history-who]').textContent === 'Anita' && !r.dataset.passedOver;`), await evaluate(`return ${row(501)}.textContent;`));
  check("History · 迟了（后端带 late_minutes 40，2026-12-20）：Done 12:40 PM by Jing 后面橙色 · 40 min late；负责人 Lizzie, Jing", await evaluate(`const r = ${row(502)}; const sp = r.querySelectorAll('[data-history-status] > span'); return sp[0].textContent === 'Done 12:40 PM by Jing' && sp[1].textContent === ' · 40 min late' && getComputedStyle(sp[1]).color === 'rgb(251, 146, 60)' && r.querySelector('[data-history-who]').textContent === 'Lizzie, Jing';`), await evaluate(`return ${row(502)}.textContent;`));
  check("History · Not done 红字；不晚（late false、late_minutes null）不写 late", await evaluate(`const r = ${row(503)}; const st = r.querySelector('[data-history-status] span'); return st.textContent === 'Not done' && getComputedStyle(st).color === 'rgb(248, 113, 113)' && !r.querySelector('[data-history-late]') && !r.querySelector('[data-history-status]').textContent.includes('late');`));
  check("History · 交接出去的：琥珀左边框一眼看得出；写 Passed over to Nadia at 2:10 PM · accepted 2:15 PM", await evaluate(`const r = ${row(503)}; return r.dataset.passedOver === 'true' && getComputedStyle(r).borderLeftWidth === '3px' && getComputedStyle(r).borderLeftColor === 'rgb(251, 191, 36)' && r.querySelector('[data-history-pass]').textContent === '↪ Passed over to Nadia at 2:10 PM · accepted 2:15 PM';`), await evaluate(`return ${row(503)}.textContent;`));
  check("History · 没接受的交接：Passed over to Mia at 4:20 PM 后面橙色 · not accepted yet；没有负责人写 —", await evaluate(`const r = ${row(504)}; const pass = r.querySelector('[data-history-pass]'); const tail = pass.querySelector('span'); return r.dataset.passedOver === 'true' && pass.textContent === '↪ Passed over to Mia at 4:20 PM · not accepted yet' && getComputedStyle(tail).color === 'rgb(251, 146, 60)' && r.querySelector('[data-history-who]').textContent === '—';`), await evaluate(`return ${row(504)}.textContent;`));

  // ‹ 前一天 / › 后一天
  from = (await mockLog()).length;
  await evaluate(`${H}.querySelector('[aria-label="Previous day"]').click();`);
  await waitFor(`${row(401)}`);
  reqs = await since(from, (e) => e.path === "/api/tasks/history");
  check("History · ‹：请求 date=2026-10-15，列出那天的任务，› 能点了", reqs.length === 1 && reqs[0].query.includes("date=2026-10-15") && (await evaluate(`return ${H}.querySelector('input[type=date]').value === '2026-10-15' && !${H}.querySelector('[aria-label="Next day"]').disabled && ${H}.querySelector('[data-history-summary]').textContent === '0 of 1 done · 1 not done · 1 late · 0 passed over';`)), JSON.stringify(reqs));
  check("History · late true 但 late_minutes 是 null：照旧橙色 · late（不写分钟）", await evaluate(`const sp = ${row(401)}.querySelector('[data-history-late]'); return !!sp && sp.textContent === ' · late' && getComputedStyle(sp).color === 'rgb(251, 146, 60)';`), await evaluate(`return ${row(401)}.textContent;`));
  from = (await mockLog()).length;
  await evaluate(`${H}.querySelector('[aria-label="Previous day"]').click();`);
  await waitFor(`${H}.textContent.includes('No tasks on this day.')`);
  reqs = await since(from, (e) => e.path === "/api/tasks/history");
  check("History · 再 ‹：date=2026-10-14，没任务写 No tasks on this day.", reqs.length === 1 && reqs[0].query.includes("date=2026-10-14"), JSON.stringify(reqs));
  from = (await mockLog()).length;
  await evaluate(`${H}.querySelector('[aria-label="Next day"]').click();`);
  await waitFor(`${row(401)}`);
  reqs = await since(from, (e) => e.path === "/api/tasks/history");
  check("History · ›：回到 date=2026-10-15", reqs.length === 1 && reqs[0].query.includes("date=2026-10-15"), JSON.stringify(reqs));

  // Action Log：共用面板，展开才拉，Show more 用 next_cursor
  from = (await mockLog()).length;
  const logBtn = `[...${H}.querySelectorAll('button')].find((b) => b.textContent.includes('Action Log'))`;
  check("History · 下面有 Action Log（默认收起，没拉）", await evaluate(`return !!${logBtn} && ${logBtn}.getAttribute('aria-expanded') === 'false';`) && (await since(0, (e) => e.path === "/api/tasks/action-log")).length === 0);
  await evaluate(`${logBtn}.click();`);
  await waitFor(`${H}.querySelectorAll('[data-action-log] tbody tr').length === 3`);
  reqs = await since(from, (e) => e.path === "/api/tasks/action-log");
  check("History · 展开 Action Log：GET /api/tasks/action-log?limit=50，3 行（时间、人、任务 · 字段、From → To）", reqs.length === 1 && reqs[0].query.includes("limit=50") && !reqs[0].query.includes("before") && (await evaluate(`const t = ${H}.querySelector('[data-action-log] tbody tr').textContent; return t.includes('Anita') && t.includes('ZZ Hist check overnight replies') && t.includes('Status') && t.includes('Not done') && t.includes('Done');`)), JSON.stringify(reqs));
  from = (await mockLog()).length;
  await evaluate(`[...${H}.querySelectorAll('[data-action-log] button')].find((b) => b.textContent === 'Show more').click();`);
  await waitFor(`${H}.querySelectorAll('[data-action-log] tbody tr').length === 4`);
  reqs = await since(from, (e) => e.path === "/api/tasks/action-log");
  check("History · Show more：带 before=c-page2，多一行 Passed over to Nadia；翻完写 That's everything.", reqs.length === 1 && reqs[0].query.includes("before=c-page2") && (await evaluate(`const a = ${H}.querySelector('[data-action-log]'); return a.textContent.includes('Passed over to') && a.textContent.includes('Nadia') && a.textContent.includes('That' + String.fromCharCode(39) + 's everything.') && ![...a.querySelectorAll('button')].some((b) => b.textContent === 'Show more');`)), JSON.stringify(reqs));

  // 手机 390：整页不左右晃，History 不超出任务框
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(500);
  check("History · 手机宽 390：整页不左右晃，History 不超出任务框", await evaluate(`const h = ${H}.getBoundingClientRect(); const sec = $tasksSection().getBoundingClientRect(); return document.documentElement.scrollWidth <= innerWidth && h.right <= sec.right + 1 && h.left >= sec.left - 1;`), await evaluate(`return JSON.stringify([document.documentElement.scrollWidth, innerWidth]);`));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(300);

  // 400：后端原话红字，带 Retry
  await ctl({ historyBad: true });
  await evaluate(`${H}.querySelector('[aria-label="Next day"]').click();`);
  await waitFor(`${H}.querySelector('[role=alert]')`);
  check("History · 400：红字 Could not load the history: date must be YYYY-MM-DD，有 Retry", await evaluate(`const a = ${H}.querySelector('[role=alert]'); return a.textContent.includes('Could not load the history:') && a.textContent.includes('date must be YYYY-MM-DD') && !!a.querySelector('button');`), await evaluate(`return ${H}.querySelector('[role=alert]')?.textContent;`));
  await ctl({ historyBad: false });
  await evaluate(`${H}.querySelector('[role=alert] button').click();`);
  await waitFor(`${row(501)}`);
  check("History · Retry：重拉成功，红字消失", await evaluate(`return !${H}.querySelector('[role=alert]') && !!${row(501)};`));

  // 403：整块藏起来
  await ctl({ historyForbidden: true });
  await openDashboard();
  await waitFor(H);
  await evaluate(`${toggle}.click();`);
  await sleep(800);
  check("History · 403（没 tasks.view_all）：整块藏起来", await evaluate(`return !!$tasksSection() && !${H};`));
  await ctl({ historyForbidden: false });
}

async function runTodayEdit() {
  const f = (id, k) => `document.querySelector('[data-task-edit-form="${id}"] [data-field="${k}"]')`;
  const btnIn = (id, text) => `[...document.querySelector('[data-task-edit-form="${id}"]').querySelectorAll('button')].find(b => b.textContent === '${text}')`;
  const idOf = (title) => evaluate(`return Number($row(${JSON.stringify(title)}).dataset.taskId);`);
  const setSel = (sel, v) => evaluate(`const s = ${sel}; return $sel(s, ${JSON.stringify(v)});`);

  // ── 主管：三项都能改 ──
  await ctl({ reset: true, me: "annie", supervisor: true, admin: false, superadmin: false, notices: false, gates: "open" });
  await openDashboard();
  await waitFor("$row('BZ Lunch')");
  check("139 编辑 · 主管：每一行都有 Edit（ghost，不是蓝色）", await evaluate("const rows = [...$tasksSection().querySelectorAll('li[data-task-id]')]; return rows.length > 5 && rows.every(li => li.querySelector('[data-task-edit]')) && getComputedStyle(rows[0].querySelector('[data-task-edit]')).backgroundColor === 'rgba(0, 0, 0, 0)';"));
  const bz = await idOf("BZ Lunch");
  await evaluate(`$row('BZ Lunch').querySelector('[data-task-edit]').click();`);
  await waitFor(`document.querySelector('[data-task-edit-form="${bz}"]')`);
  check("139 编辑 · 点 Edit：这一行里展开 Task / Priority / For，带原值（For = Everyone on shift today），Edit 键收起，行框变蓝", await evaluate(`const li = $row('BZ Lunch'); return li.contains(document.querySelector('[data-task-edit-form="${bz}"]')) && ${f(bz, "title")}.value === 'BZ Lunch' && ${f(bz, "priority")}.value === 'high' && ${f(bz, "for")}.value === '' && ${f(bz, "for")}.options[0].textContent === 'Everyone on shift today' && !li.querySelector('[data-task-edit]') && li.className.includes('border-[#3b82f6]');`));
  check("139 编辑 · 表单下写 Changes this task for today only. Tomorrow’s comes from the Daily task list.；Save 蓝色", await evaluate(`const fm = document.querySelector('[data-task-edit-form="${bz}"]'); return fm.textContent.includes('Changes this task for today only. Tomorrow’s comes from the Daily task list.') && getComputedStyle(${btnIn(bz, "Save")}).backgroundColor === 'rgb(59, 130, 246)';`));
  const lizzieVal = await evaluate(`return [...${f(bz, "for")}.options].find(o => o.textContent.startsWith('Lizzie')).value;`);
  await evaluate(`$setValue(${f(bz, "title")}, 'ZZ Test BZ Lunch');`);
  await setSel(f(bz, "for"), lizzieVal);
  let from = (await mockLog()).length;
  await sleep(200);
  check("139 编辑 · 改了没按 Save：不发请求", (await since(from, (e) => e.method === "PATCH")).length === 0);
  await evaluate(`${btnIn(bz, "Save")}.click();`);
  await waitFor(`document.querySelector('[data-task-edit-form="${bz}"] [role=status]')`);
  let reqs = await since(from, (e) => e.method === "PATCH");
  check("139 编辑 · Save：PATCH /api/tasks/today/{id} 只带 title + assigned_admin_user_id（Lizzie 的 id）", reqs.length === 1 && reqs[0].path === `/api/tasks/today/${bz}` && JSON.stringify(Object.keys(reqs[0].body).sort()) === '["assigned_admin_user_id","title"]' && reqs[0].body.title === "ZZ Test BZ Lunch" && `u:${reqs[0].body.assigned_admin_user_id}` === lizzieVal, JSON.stringify(reqs));
  await sleep(400);
  check("139 编辑 · 存好：绿字 Saved，Cancel 变 Close；行里标题、负责人跟着变", await evaluate(`const s = document.querySelector('[data-task-edit-form="${bz}"] [role=status]'); const li = $row('ZZ Test BZ Lunch'); return s.textContent === 'Saved' && getComputedStyle(s).color === 'rgb(74, 222, 128)' && !!${btnIn(bz, "Close")} && !!li && li.querySelector('[data-task-who]').textContent === 'Lizzie';`));
  await evaluate(`${btnIn(bz, "Close")}.click();`);
  await sleep(150);
  check("139 编辑 · Close：表单收起，Edit 键回来", await evaluate(`return !document.querySelector('[data-task-edit-form="${bz}"]') && !!$row('ZZ Test BZ Lunch').querySelector('[data-task-edit]');`));

  // 交接没接受：换人 409，红字原话，表单留着
  const sh = await idOf("Check Shuttle and remind Tour Guide for Shuttle Pickup");
  await evaluate(`$row('Check Shuttle and remind Tour Guide for Shuttle Pickup').querySelector('[data-task-edit]').click();`);
  await waitFor(`document.querySelector('[data-task-edit-form="${sh}"]')`);
  await setSel(f(sh, "for"), "");
  await evaluate(`${btnIn(sh, "Save")}.click();`);
  await waitFor(`document.querySelector('[data-task-edit-form="${sh}"] [role=alert]')`);
  check("139 编辑 · 交接还没 Accept 时换人：409 红字后端原话 This task has a pass over waiting to be accepted…，表单选择留着", await evaluate(`const a = document.querySelector('[data-task-edit-form="${sh}"] [role=alert]'); return a.textContent === 'This task has a pass over waiting to be accepted. Change who it is assigned to after it is accepted.' && getComputedStyle(a).color === 'rgb(248, 113, 113)' && ${f(sh, "for")}.value === '';`));

  // 可以同时开几条；有没存的改动按 Cancel 先问
  await evaluate(`$row('Manifest').querySelector('[data-task-edit]').click();`);
  await sleep(200);
  check("139 编辑 · 再开另一条：两条都开着，前一条没存的改动还在", await evaluate(`return document.querySelectorAll('[data-task-edit-form]').length === 2 && ${f(sh, "for")}.value === '';`));
  await evaluate("window.__asked = 0; window.confirm = () => { window.__asked++; return false; };");
  await evaluate(`${btnIn(sh, "Cancel")}.click();`);
  await sleep(150);
  check("139 编辑 · 有没存的改动按 Cancel：先问，选留下表单还在", await evaluate(`return window.__asked === 1 && !!document.querySelector('[data-task-edit-form="${sh}"]');`));
  await evaluate("window.confirm = () => { window.__asked++; return true; };");
  await evaluate(`${btnIn(sh, "Cancel")}.click();`);
  await sleep(150);
  check("139 编辑 · 选放弃：表单收起，没发请求改负责人", await evaluate(`return !document.querySelector('[data-task-edit-form="${sh}"]') && $row('Check Shuttle and remind Tour Guide for Shuttle Pickup').querySelector('[data-task-who]').textContent === 'Veronica';`));

  // ── 员工：只改自己名下的标题、优先级 ──
  await ctl({ reset: true, mineTask: true, me: "lizzie", supervisor: false, admin: false, superadmin: false, notices: false, gates: "open" });
  await openDashboard();
  await waitFor("$row('Antelope Lunch putting on Excel')");
  check("139 编辑 · 员工：自己名下的（Antelope Lunch）有 Edit；Everyone on shift 的（Send Last mins Confirmation）没有", await evaluate("return !!$row('Antelope Lunch putting on Excel').querySelector('[data-task-edit]') && !$row('Send Last mins Confirmation').querySelector('[data-task-edit]');"));
  const al = await idOf("Antelope Lunch putting on Excel");
  await evaluate(`$row('Antelope Lunch putting on Excel').querySelector('[data-task-edit]').click();`);
  await waitFor(`document.querySelector('[data-task-edit-form="${al}"]')`);
  check("139 编辑 · 员工表单：只有 Task、Priority，没有 For；提示只写 Changes this task for today only.", await evaluate(`const fm = document.querySelector('[data-task-edit-form="${al}"]'); return !!${f(al, "title")} && !!${f(al, "priority")} && !${f(al, "for")} && fm.textContent.includes('Changes this task for today only.') && !fm.textContent.includes('Daily task list');`));
  await setSel(f(al, "priority"), "low");
  from = (await mockLog()).length;
  await evaluate(`${btnIn(al, "Save")}.click();`);
  await waitFor(`document.querySelector('[data-task-edit-form="${al}"] [role=status]')`);
  reqs = await since(from, (e) => e.method === "PATCH");
  check("139 编辑 · 员工 Save：PATCH 只带 priority（不带 assigned_admin_user_id），绿字 Saved", reqs.length === 1 && JSON.stringify(reqs[0].body) === '{"priority":"low"}', JSON.stringify(reqs));
  // 空标题：前端先挡
  await evaluate(`$setValue(${f(al, "title")}, '   ');`);
  from = (await mockLog()).length;
  await evaluate(`${btnIn(al, "Save")}.click();`);
  await sleep(250);
  check("139 编辑 · 标题清空：红字 Write the task first.，不发请求", (await since(from, (e) => e.method === "PATCH")).length === 0 && (await evaluate(`return document.querySelector('[data-task-edit-form="${al}"] [role=alert]')?.textContent === 'Write the task first.';`)));

  // 手机宽：表单在框里、整页不左右晃
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(500);
  check("139 编辑 · 手机宽 390：整页不左右晃，表单不超出任务框", await evaluate(`const fm = document.querySelector('[data-task-edit-form="${al}"]').getBoundingClientRect(); const sec = $tasksSection().getBoundingClientRect(); return document.documentElement.scrollWidth <= innerWidth && fm.right <= sec.right + 1 && fm.left >= sec.left - 1;`), await evaluate(`return JSON.stringify([document.documentElement.scrollWidth, innerWidth]);`));
  await cdp("Emulation.clearDeviceMetricsOverride");

  // carry-over（前几天带过来的，work_date 不是今天）：Annie 2026-11-16 定也能改，规则同今天的任务（后端 37a796b9）。
  // 后端 1d064c1f：主管给 carry-over 换负责人（别人或整班）时挪到今天（work_date 变今天）；只改标题 / 优先级不挪。前端存好后重读列表。
  await ctl({ reset: true, mineTask: true, carryOver: true, me: "lizzie", supervisor: false, admin: false, superadmin: false, notices: false, gates: "open" });
  await openDashboard();
  await waitFor("$row('ZZ Test Carry over task')");
  check("139 编辑 · 员工：前几天带过来的（ZZ Test Carry over task）也有 Edit", await evaluate("return !!$row('ZZ Test Carry over task').querySelector('[data-task-edit]') && !!$row('Antelope Lunch putting on Excel').querySelector('[data-task-edit]');"));
  await evaluate("$row('ZZ Test Carry over task').querySelector('[data-task-edit]').click();");
  await waitFor(`document.querySelector('[data-task-edit-form="900"]')`);
  await evaluate(`$setValue(${f(900, "title")}, 'ZZ Test Carry over task edited');`);
  from = (await mockLog()).length;
  await evaluate(`${btnIn(900, "Save")}.click();`);
  await waitFor(`document.querySelector('[data-task-edit-form="900"] [role=status]')`);
  await sleep(400);
  reqs = await since(from, (e) => e.method === "PATCH");
  let after = await evaluate("const r = await fetch('/api/tasks/today'); const d = await r.json(); const t = d.tasks.find(x => x.id === 900); return t ? [t.work_date, t.title] : null;");
  check("139 编辑 · 员工只改 carry-over 的标题：PATCH /api/tasks/today/900 只带 title，绿字 Saved，存后 work_date 还是 2026-10-15、行还在", reqs.length === 1 && reqs[0].path === "/api/tasks/today/900" && JSON.stringify(reqs[0].body) === '{"title":"ZZ Test Carry over task edited"}' && JSON.stringify(after) === '["2026-10-15","ZZ Test Carry over task edited"]' && (await evaluate("return !!$row('ZZ Test Carry over task edited');")), JSON.stringify([reqs, after]));
  await ctl({ me: "annie", supervisor: true });
  await openDashboard();
  await waitFor("$row('ZZ Test Carry over task edited')");
  await evaluate("$row('ZZ Test Carry over task edited').querySelector('[data-task-edit]').click();");
  await waitFor(`document.querySelector('[data-task-edit-form="900"]')`);
  check("139 编辑 · 主管：carry-over 那一行也有 Edit，表单有 For（现在是 Lizzie）", await evaluate(`return !!${f(900, "for")} && ${f(900, "for")}.selectedOptions[0].textContent.startsWith('Lizzie');`));
  await setSel(f(900, "for"), "");
  from = (await mockLog()).length;
  await evaluate(`${btnIn(900, "Save")}.click();`);
  await waitFor(`document.querySelector('[data-task-edit-form="900"] [role=status]')`);
  await sleep(400);
  const log = await since(from, () => true);
  const pi = log.findIndex((e) => e.method === "PATCH");
  after = await evaluate("const r = await fetch('/api/tasks/today'); const d = await r.json(); const t = d.tasks.find(x => x.id === 900); return t ? [t.work_date, t.assigned_to_username] : null;");
  check("139 编辑 · 主管把 carry-over 改成整班：PATCH 只带 assigned_admin_user_id: null，存后重读 GET /api/tasks/today，这条 work_date 变成今天 2026-10-16", pi >= 0 && JSON.stringify(log[pi].body) === '{"assigned_admin_user_id":null}' && log.slice(pi + 1).some((e) => e.method === "GET" && e.path === "/api/tasks/today") && JSON.stringify(after) === '["2026-10-16",null]', JSON.stringify([log.map((e) => e.method + " " + e.path), after]));
}

// ── DOR Lunch 订餐快照（Annie 2026-12-21「Lunch 订餐快照动手」，preview 1BqVd5viUzZbr7z4jtEeTP；后端 B1 / B2 还没做，mock ctl.lunchOrder 照暂定键名）──
async function lunchShot(name, title) {
  if (!process.env.LUNCH_SHOTS) return;
  if (title) {
    // 任务行在时间线小框里：做完的收在「Earlier today」里先展开；先把整块拉到屏幕上，再把框内滚到这一行。
    await evaluate(`$tasksSection().querySelectorAll('details[data-timeline-part=earlier]').forEach(d => { d.open = true; }); return 1;`);
    await sleep(300);
    await evaluate(`const s = $tasksSection(); window.scrollTo(0, s.getBoundingClientRect().top + scrollY - 70); const li = [...s.querySelectorAll('li[data-task-id]')].find(x => x.textContent.includes(${JSON.stringify(title)})); const box = s.querySelector('[data-timeline-scroll]') || li.parentElement; box.scrollTop += li.getBoundingClientRect().top - box.getBoundingClientRect().top - 40; return 1;`);
    await sleep(400);
  }
  const fsx = require("fs");
  fsx.mkdirSync(process.env.LUNCH_SHOTS, { recursive: true });
  const r = await cdp("Page.captureScreenshot", { format: "png" });
  fsx.writeFileSync(path.join(process.env.LUNCH_SHOTS, name), Buffer.from(r.data, "base64"));
}
// Daily task list How to use 里订餐那 6 句（后端子窗口-c8 12-21 给的原文，字段名对齐表单 Lunch order for）。
const LUNCH_HOWTO = [
  "To make a lunch-order task: open the template, pick the restaurant in Lunch order for, Save. Leave it empty for normal tasks.",
  "When you have phoned the restaurant, tick the task Done. The system saves tomorrow\u2019s lunch totals for every tour of that restaurant (whole tour: guests, Turkey, Veggie, Roast Beef). A grey line under the task shows what was saved.",
  "Ticking it again later does not change the saved numbers. Unticking does not delete them.",
  "\u201cNo lunch sheet \u2026 nothing saved\u201d means no tour of that restaurant has lunch guests tomorrow (no guest list yet, or no lunch orders).",
  "\u201ccould not be saved\u201d means something went wrong. The task is still Done; tell a supervisor.",
  "The saved numbers show in Daily operation report \u203a Lunch as Ordered.",
];
async function runLunchOrder() {
  const DL = "document.querySelector('[data-daily-task-list]')";
  const row = (id) => `document.querySelector('[data-daily-task-list] tr[data-template-id="${id}"]')`;
  const f = (k) => `document.querySelector('[data-template-form] [data-field="${k}"]')`;
  const saveBtn = "[...document.querySelectorAll('[data-template-form] button')].find(b => b.textContent === 'Save')";
  const HINT = "document.querySelector('[data-lunch-order-hint]')";
  const openList = async () => {
    await openDashboard();
    await waitFor("document.querySelector('[data-daily-task-list-open]')");
    await evaluate("document.querySelector('[data-daily-task-list-open]').click();");
    await waitFor("document.querySelectorAll('[data-daily-task-list] tr[data-template-id]').length >= 4");
    await sleep(300);
  };

  // 旧后端（模板没有 lunch_restaurant_id）：没有新格、没有 Lunch for 列、不读店名单
  await ctl({ reset: true, me: "annie", supervisor: true, admin: false, superadmin: false, notices: false, gates: "open" });
  let from = (await mockLog()).length;
  await openList();
  await evaluate(`${row(1)}.querySelector('button').click();`);
  await waitFor("document.querySelector('[data-template-form]')");
  check("订餐快照 · 旧后端：Edit 表单没有 Lunch order for、表格没有 Lunch for 列、不读 /api/supplier/restaurants", (await evaluate("return !document.querySelector('[data-lunch-order-field]') && ![...document.querySelectorAll('[data-daily-task-list] th')].some(x => x.textContent.trim() === 'Lunch for') && document.querySelector('[data-daily-task-list] details').querySelectorAll('li').length === 5;")) && (await since(from, (e) => e.path === "/api/supplier/restaurants")).length === 0);
  await evaluate(`$setValue(${f("title")}, 'ZZ Test check dispatch');`);
  from = (await mockLog()).length;
  await evaluate(`${saveBtn}.click();`);
  await waitFor("document.querySelector('[data-template-form] [role=status]')");
  let reqs = await since(from, (e) => e.method === "PATCH");
  check("订餐快照 · 旧后端：Save 不带 lunch_restaurant_id", reqs.length === 1 && JSON.stringify(Object.keys(reqs[0].body)) === '["title"]', JSON.stringify(reqs.map((r) => r.body)));

  // 后端上了 B1
  await ctl({ reset: true, me: "annie", supervisor: true, admin: false, superadmin: false, notices: false, gates: "open", lunchOrder: true });
  from = (await mockLog()).length;
  await openList();
  await waitFor(`${row(5)}?.querySelector('[data-template-lunch]')?.textContent === 'ZZ Test South Rim Cafe'`);
  check("订餐快照 · 表格多一列 Lunch for（在 Opens 后面）：South Lunch 写店名，别的写 —；读一次 /api/supplier/restaurants", (await evaluate(`const h = [...document.querySelectorAll('[data-daily-task-list] th')].map(x => x.textContent.trim()); return h.indexOf('Lunch for') === h.indexOf('Opens') + 1 && ${row(5)}.querySelector('[data-template-lunch]').textContent === 'ZZ Test South Rim Cafe' && ${row(1)}.querySelector('[data-template-lunch]').textContent === '—';`)) && (await since(from, (e) => e.path === "/api/supplier/restaurants")).length === 1);
  check("订餐快照 · How to use 多 6 句（后端子窗口-c8 给的原文，字段名用 Lunch order for）", await evaluate(`const li = [...document.querySelectorAll('[data-daily-task-list] details li')].map(x => x.textContent); return li.length === 11 && JSON.stringify(li.slice(5)) === ${JSON.stringify(JSON.stringify(LUNCH_HOWTO))};`), await evaluate("return [...document.querySelectorAll('[data-daily-task-list] details li')].map(x => x.textContent).join(' | ');"));
  await evaluate(`${row(5)}.querySelector('button').click();`);
  await waitFor("document.querySelector('[data-lunch-order-field]')");
  check("订餐快照 · Edit South Lunch：Lunch order for 在 Opens page 后面、Note 前面，带原值 7；灰字列出这家店的团（原文）", await evaluate(`const fld = document.querySelector('[data-lunch-order-field]'); const link = ${f("link")}.closest('label'); const note = ${f("note")}.closest('label'); return !!(link.compareDocumentPosition(fld) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(fld.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING) && fld.textContent.startsWith('Lunch order for (optional)') && ${f("lunch")}.value === '7' && ${HINT}.textContent === 'Tours with this restaurant: ZZ Test Grand Canyon South Rim, ZZ Test South Rim + Skywalk. When this task is ticked Done, tomorrow’s lunch counts for these tours are saved as the order sent to the restaurant.';`), await evaluate(`return ${HINT}?.textContent + ' / ' + ${f("lunch")}?.value;`));
  check("订餐快照 · 下拉选项 = None + 店名", await evaluate(`return JSON.stringify((await $selOptions(${f("lunch")})).map(o => o.label)) === JSON.stringify(['None', 'ZZ Test South Rim Cafe', "ZZ Test Bee's"]);`), await evaluate(`return JSON.stringify(await $selOptions(${f("lunch")}));`));
  await evaluate(`${HINT}.scrollIntoView({ block: 'center' });`);
  await sleep(200);
  await lunchShot("tasks-lunch-order-form.png");
  from = (await mockLog()).length;
  await evaluate(`return $sel(${f("lunch")}, '');`);
  await sleep(250);
  check("订餐快照 · 改成 None：先暂存不发请求；灰字换成说明", (await since(from, (e) => e.method === "PATCH")).length === 0 && (await evaluate(`return ${HINT}.textContent.startsWith('Pick the restaurant this task orders lunch from.');`)));
  await evaluate(`${saveBtn}.click();`);
  await waitFor("document.querySelector('[data-template-form] [role=status]')");
  reqs = await since(from, (e) => e.method === "PATCH");
  check("订餐快照 · Save：PATCH /api/tasks/templates/5 只带 {lunch_restaurant_id: null}；表格那格变 —；绿字 Saved", reqs.length === 1 && reqs[0].path === "/api/tasks/templates/5" && JSON.stringify(reqs[0].body) === '{"lunch_restaurant_id":null}' && (await evaluate(`return ${row(5)}.querySelector('[data-template-lunch]').textContent === '—' && getComputedStyle(document.querySelector('[data-template-form] [role=status]')).color === 'rgb(74, 222, 128)';`)), JSON.stringify(reqs.map((r) => r.body)));
  // G462：改店记 action log，Tasks 的 Action Log 显示 "Lunch restaurant"（后端照每条任务记；mock 同样）
  {
    const H = "document.querySelector('[data-task-history]')";
    await evaluate("[...document.querySelectorAll('[data-daily-task-list] button')].find(b => b.textContent === 'Close').click();");
    await sleep(200);
    await evaluate(`${H}.querySelector('[data-task-history-toggle]').click();`);
    await sleep(400);
    await evaluate(`[...${H}.querySelectorAll('button')].find((b) => b.textContent.includes('Action Log')).click();`);
    const ok = await waitFor(`[...${H}.querySelectorAll('[data-action-log] tbody tr')].some(r => r.textContent.includes('Lunch restaurant') && r.textContent.includes('South Lunch') && r.textContent.includes('ZZ Test South Rim Cafe'))`, 8000);
    check("订餐快照 · 改店后 Tasks Action Log 有「South Lunch · Lunch restaurant」ZZ Test South Rim Cafe → —（模板 + 今天没 Done 的任务各一条）", ok && (await evaluate(`return [...${H}.querySelectorAll('[data-action-log] tbody tr')].filter(r => r.textContent.includes('Lunch restaurant')).length === 2;`)), await evaluate(`return [...${H}.querySelectorAll('[data-action-log] tbody tr')].slice(0, 3).map(r => r.textContent).join(' | ');`));
    await evaluate("document.querySelector('[data-daily-task-list-open]').click();");
    await waitFor("document.querySelectorAll('[data-daily-task-list] tr[data-template-id]').length >= 5");
    await sleep(300);
  }
  await evaluate(`${row(1)}.querySelector('button').click();`);
  await waitFor("document.querySelector('[data-lunch-order-field]')");
  await evaluate(`return $sel(${f("lunch")}, '8');`);
  await sleep(200);
  check("订餐快照 · 选了没分团的店：灰字提醒去 Supplier › Restaurant 分团（原文）", await evaluate(`return ${HINT}.textContent === 'No tours use this restaurant yet. Give it tours in Supplier › Restaurant, or nothing will be saved.';`));
  from = (await mockLog()).length;
  await evaluate(`${saveBtn}.click();`);
  await waitFor("document.querySelector('[data-template-form] [role=status]')");
  reqs = await since(from, (e) => e.method === "PATCH");
  check("订餐快照 · Save：PATCH /api/tasks/templates/1 只带 {lunch_restaurant_id: 8}；表格写 ZZ Test Bee's", reqs.length === 1 && JSON.stringify(reqs[0].body) === '{"lunch_restaurant_id":8}' && (await evaluate(`return ${row(1)}.querySelector('[data-template-lunch]').textContent === "ZZ Test Bee's";`)), JSON.stringify(reqs.map((r) => r.body)));
  // + Add task：新加的一条带 lunch_restaurant_id（None = null）
  await evaluate("$btn('Cancel', document.querySelector('[data-template-form]')).click();");
  await sleep(150);
  await evaluate("document.querySelector('[data-template-add]').click();");
  await waitFor("document.querySelector('[data-lunch-order-field]')");
  await evaluate(`$setValue(${f("title")}, 'ZZ Test West Lunch');`);
  await evaluate(`return $sel(${f("lunch")}, '7');`);
  await sleep(150);
  from = (await mockLog()).length;
  await evaluate(`${saveBtn}.click();`);
  await waitFor("document.querySelector('[data-template-form] [role=status]')");
  reqs = await since(from, (e) => e.method === "POST" && e.path === "/api/tasks/templates");
  check("订餐快照 · + Add task：POST 带 lunch_restaurant_id 7", reqs.length === 1 && reqs[0].body.lunch_restaurant_id === 7, JSON.stringify(reqs.map((r) => r.body)));

  // 店名单读不到：红字，表格用后端模板带的 lunch_restaurant_name
  await ctl({ reset: true, me: "annie", supervisor: true, notices: false, gates: "open", lunchOrder: true, restaurantsFail: true });
  await openList();
  await evaluate(`${row(5)}.querySelector('button').click();`);
  await waitFor("document.querySelector('[data-lunch-order-field] [role=alert]')");
  check("订餐快照 · 店名单读不到（403）：红字 Could not load the restaurant list: 原话；现有的店照留（名字用模板的 lunch_restaurant_name）", await evaluate(`const a = document.querySelector('[data-lunch-order-field] [role=alert]'); return a.textContent === 'Could not load the restaurant list: Admin access required' && getComputedStyle(a).color === 'rgb(248, 113, 113)' && ${row(5)}.querySelector('[data-template-lunch]').textContent === 'ZZ Test South Rim Cafe' && ${f("lunch")}.value === '7';`), await evaluate("return document.querySelector('[data-lunch-order-field]')?.textContent;"));

  // Today's tasks：员工勾 South Lunch ⇒ 灰字
  const NOTE = (title) => `$li(${JSON.stringify(title)}, $tasksSection())?.querySelector('[data-lunch-order-note]')`;
  await ctl({ reset: true, me: "lizzie", supervisor: false, admin: false, superadmin: false, notices: false, gates: "open", lunchOrder: true });
  await openDashboard();
  await waitFor(`$li('South Lunch', $tasksSection())`);
  check("订餐快照 · My tasks：已勾的 Antelope Lunch 下灰字照 lunch_ordered.line 原文，不划线；没勾的 South Lunch（state none）没有", await evaluate(`const n = ${NOTE("Antelope Lunch putting on Excel")}; const cs = n && getComputedStyle(n); return !!n && n.textContent === 'Lunch ordered for Sat Oct 17 saved at 1:05 PM: ZZ Test Antelope Canyon 12 pax (T 8 / V 2 / B 2).' && n.dataset.lunchOrderNote === 'saved' && !cs.textDecorationLine.includes('line-through') && cs.color.endsWith('0.5)') && !${NOTE("South Lunch")};`), await evaluate(`const n = ${NOTE("Antelope Lunch putting on Excel")}; return n ? n.textContent + ' | ' + getComputedStyle(n).color + ' | ' + getComputedStyle(n).textDecorationLine : 'none';`));
  from = (await mockLog()).length;
  await evaluate(`$li('South Lunch', $tasksSection()).querySelector('input[type=checkbox]').click();`);
  await waitFor(`${NOTE("South Lunch")}`, 5000);
  reqs = await since(from, (e) => e.method === "PUT" && /\/done$/.test(e.path));
  check("订餐快照 · 勾 South Lunch：照旧马上 PUT done，回来后灰字照 PUT 回的 line 原文", reqs.length === 1 && reqs[0].body.done === true && (await evaluate(`return ${NOTE("South Lunch")}.textContent === 'Lunch ordered for Sat Oct 17 saved at 3:30 PM: ZZ Test Grand Canyon South Rim 24 pax (T 14 / V 6 / B 4).' && ${NOTE("South Lunch")}.dataset.lunchOrderNote === 'saved';`)), await evaluate(`return ${NOTE("South Lunch")}?.textContent;`));
  await lunchShot("tasks-lunch-note-staff.png", "South Lunch");
  // 取消勾：什么都不删（后端 Q4 A），灰字照留
  await evaluate(`$li('South Lunch', $tasksSection()).querySelector('input[type=checkbox]').click();`);
  await waitFor(`!$li('South Lunch', $tasksSection()).querySelector('input[type=checkbox]').checked`, 5000);
  check("订餐快照 · 取消勾：灰字照留（后端不删）", await evaluate(`return ${NOTE("South Lunch")}?.textContent === 'Lunch ordered for Sat Oct 17 saved at 3:30 PM: ZZ Test Grand Canyon South Rim 24 pax (T 14 / V 6 / B 4).';`));
  await evaluate(`$li('South Lunch', $tasksSection()).querySelector('input[type=checkbox]').click();`);
  check("订餐快照 · 再勾：不覆盖，照回的 line 写 kept 那句（灰字）", await waitFor(`${NOTE("South Lunch")}?.dataset.lunchOrderNote === 'kept' && ${NOTE("South Lunch")}.textContent === 'Lunch for Sat Oct 17 was already saved at 3:30 PM – kept the first counts.'`, 5000));
  // 手机 390：不左右晃
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  try {
    await openDashboard();
    await waitFor(`${NOTE("South Lunch")}`);
    check("订餐快照 · 手机 390：灰字折行在卡里，整页不左右晃", await evaluate(`const n = ${NOTE("South Lunch")}; return document.documentElement.scrollWidth <= innerWidth && n.getBoundingClientRect().right <= innerWidth + 1;`));
  } finally {
    await cdp("Emulation.clearDeviceMetricsOverride");
  }

  // 那天没午餐单
  await ctl({ reset: true, me: "lizzie", supervisor: false, notices: false, gates: "open", lunchOrder: true, lunchNothing: true });
  await openDashboard();
  await waitFor(`$li('South Lunch', $tasksSection())`);
  await evaluate(`$li('South Lunch', $tasksSection()).querySelector('input[type=checkbox]').click();`);
  check("订餐快照 · 那天没有午餐单：灰字照 line（state nothing）", await waitFor(`${NOTE("South Lunch")}?.textContent === 'No lunch sheet for ZZ Test South Rim Cafe on Sat Oct 17 – nothing saved.' && ${NOTE("South Lunch")}.dataset.lunchOrderNote === 'nothing'`, 5000));

  // 存失败：红字
  await ctl({ reset: true, me: "lizzie", supervisor: false, notices: false, gates: "open", lunchOrder: true, lunchFail: true });
  await openDashboard();
  await waitFor(`$li('South Lunch', $tasksSection())`);
  await evaluate(`$li('South Lunch', $tasksSection()).querySelector('input[type=checkbox]').click();`);
  check("订餐快照 · 存失败（state failed）：红字照 line 原文，role=alert", (await waitFor(`${NOTE("South Lunch")}?.dataset.lunchOrderNote === 'failed'`, 5000)) && (await evaluate(`const n = ${NOTE("South Lunch")}; return n.textContent === 'Lunch counts for Sat Oct 17 could not be saved. Tick it again or tell a supervisor.' && n.getAttribute('role') === 'alert' && getComputedStyle(n).color === 'rgb(248, 113, 113)';`)));

  // 主管视角：同样有灰字
  await ctl({ reset: true, me: "annie", supervisor: true, notices: false, gates: "open", lunchOrder: true });
  await openDashboard();
  await waitFor(`$li('Antelope Lunch putting on Excel', $tasksSection())`);
  check("订餐快照 · Today's tasks（主管）：Antelope Lunch 下同样的灰字", await evaluate(`return ${NOTE("Antelope Lunch putting on Excel")}?.textContent === 'Lunch ordered for Sat Oct 17 saved at 1:05 PM: ZZ Test Antelope Canyon 12 pax (T 8 / V 2 / B 2).';`));
  await evaluate(`$li('South Lunch', $tasksSection()).querySelector('input[type=checkbox]').click();`);
  check("订餐快照 · 主管勾 South Lunch：灰字出来", await waitFor(`${NOTE("South Lunch")}?.textContent === 'Lunch ordered for Sat Oct 17 saved at 3:30 PM: ZZ Test Grand Canyon South Rim 24 pax (T 14 / V 6 / B 4).'`, 5000));
  await lunchShot("tasks-lunch-note-supervisor.png", "Antelope Lunch putting on Excel");

  // 旧后端：勾了不出灰字
  await ctl({ reset: true, me: "lizzie", supervisor: false, notices: false, gates: "open" });
  await openDashboard();
  await waitFor(`$li('BZ Lunch', $tasksSection())`);
  await evaluate(`$li('BZ Lunch', $tasksSection()).querySelector('input[type=checkbox]').click();`);
  await waitFor(`$li('BZ Lunch', $tasksSection()).querySelector('input[type=checkbox]').checked`, 5000);
  check("订餐快照 · 旧后端：勾了不出灰字", await evaluate("return !document.querySelector('[data-lunch-order-note]');"));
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
    if (process.env.TASKS_ONLY === "staleNotices") await runStaleNotices();
    else {
      await run();
      await runMessaging();
      await runStaleNotices();
      await runDailyTaskList();
      await runTodayEdit();
      await runHistory();
      await runLunchOrder();
    }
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
