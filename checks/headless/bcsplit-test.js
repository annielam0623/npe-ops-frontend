// 12-10 群发 SMS / Email 分开写（preview https://claude.ai/artifact/M97pQokQ5m3Ckt7Eti3FBN ，Annie「群发分开写动手」）：Tour Tracking 群发框。
// mock = tt-mock（bcsplit-mock.js 引用它；按渠道查重 = ctl.bcCh）。前提：next dev 在 APP_PORT（run-all.js 自动起）。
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

const SMS_BOX = `${dialog}?.querySelector('textarea[aria-label="SMS text"]')`;
const EMAIL_BOX = `${dialog}?.querySelector('textarea[aria-label="Email text"]')`;
const SEND = `$btn('📣 Send broadcast', ${dialog})`;
const chBtn = (label) => `[...${dialog}.querySelectorAll('button[aria-pressed]')].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
const red = (el) => `(() => { const e = ${el}; if (!e) return false; const s = getComputedStyle(e); return s.outlineStyle !== 'none' && /220, 38, 38/.test(s.outlineColor); })()`;
const set = (el, v) => evaluate(`$setValue(${el}, ${JSON.stringify(v)}); return 1;`);

/** AC-U General = T01（ZZ One）、T05（ZZ Five）；套模板 t1。 */
async function openAcu() {
  await waitFor(`!${dialog}`);
  await evaluate("$btn('📣 Broadcast').click();");
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Step 2')`);
  await evaluate(`[...${dialog}.querySelectorAll('label')].find(l => l.textContent.trim() === 'AC-U').querySelector('input').click();`);
  await waitFor(`${dialog}.textContent.includes('2 recipient(s)')`);
  await waitFor(`${dialog}.querySelector('select option[value="t1"]') && !${dialog}.querySelector('select, [data-select-menu]').disabled`);
  await pick(`${dialog}.querySelector('select, [data-select-menu]')`, "t1");
  await waitFor(`${SMS_BOX}?.value.startsWith('Hi {first_name}')`);
}
async function closeDialog() {
  await evaluate(`(${dialog}?.querySelector('button[aria-label="Close"]') || $btn('Done', ${dialog}) || $btn('Cancel', ${dialog}))?.click(); return 1;`);
  await waitFor(`!${dialog}`, 5000);
}

async function run() {
  await ctl({ bcAlready: [], bcRace: [], bcBusy: false, bcCheckFail: 0, bcCh: null, w3: null, partner: false });
  await open();

  await maybeRun("① 选模板：SMS text、Email text 两格一起带出（Email 多行），默认 Both 两格都出", async () => {
    await openAcu();
    const m = await evaluate(`return { sms: ${SMS_BOX}?.value, email: ${EMAIL_BOX}?.value, both: ${chBtn("Both")}.getAttribute('aria-pressed'), labels: [...${dialog}.querySelectorAll('label[for^="broadcast-"]')].map((l) => l.textContent.trim()) };`);
    check("① 选模板：SMS text、Email text 两格一起带出（Email 多行），默认 Both 两格都出",
      m.sms === "Hi {first_name}, weather on {tour_date}." && m.email === "Weather on {tour_date}.\n\nLunch stays the same." && m.both === "true" && m.labels.join("|") === "SMS text|Email text", JSON.stringify(m));
  });

  await maybeRun("② Channel：SMS only 只出 SMS 格、Email only 只出 Email 格、Both 两格；切换不丢字", async () => {
    await evaluate(`${chBtn("SMS only")}.click();`);
    await sleep(150);
    const a = await evaluate(`return [!!${SMS_BOX}, !!${EMAIL_BOX}];`);
    await evaluate(`${chBtn("Email only")}.click();`);
    await sleep(150);
    const b = await evaluate(`return [!!${SMS_BOX}, !!${EMAIL_BOX}];`);
    await evaluate(`${chBtn("Both")}.click();`);
    await sleep(150);
    const c = await evaluate(`return [!!${SMS_BOX}, !!${EMAIL_BOX}, ${EMAIL_BOX}.value];`);
    check("② Channel：SMS only 只出 SMS 格、Email only 只出 Email 格、Both 两格；切换不丢字",
      a.join() === "true,false" && b.join() === "false,true" && c[0] && c[1] && c[2] === "Weather on {tour_date}.\n\nLunch stays the same.", JSON.stringify({ a, b, c }));
  });

  await maybeRun("③ SMS 超字数：不再自动改 Email only（Both 还选着）；SMS 格红框 + 红字「…Shorten the SMS text, or choose Email only.」；Send 灰；点 Email only ⇒ Send 能按", async () => {
    await set(SMS_BOX, "Weather update for your tour on {tour_date}. " + "Please read this. ".repeat(22));
    await sleep(300);
    const m = await evaluate(`return { both: ${chBtn("Both")}.getAttribute('aria-pressed'), smsOnlyEnabled: !${chBtn("SMS only")}.disabled, frame: ${red(SMS_BOX)}, prob: ${dialog}.querySelector('[data-broadcast-sms-box] [data-sms-problem]')?.textContent || '', send: ${SEND}.disabled };`);
    await evaluate(`${chBtn("Email only")}.click();`);
    await sleep(200);
    const n = await evaluate(`return { send: ${SEND}.disabled, prob: !!${dialog}.querySelector('[data-sms-problem]') };`);
    check("③ SMS 超字数：不再自动改 Email only（Both 还选着）；SMS 格红框 + 红字「…Shorten the SMS text, or choose Email only.」；Send 灰；点 Email only ⇒ Send 能按",
      m.both === "true" && m.smsOnlyEnabled && m.frame && /Too long for SMS: .* Shorten the SMS text, or choose Email only\.$/.test(m.prob) && m.send === true && n.send === false && !n.prob, JSON.stringify({ m, n }));
    await evaluate(`${chBtn("Both")}.click();`);
    await set(SMS_BOX, "Hi {first_name}, weather on {tour_date}.");
  });

  await maybeRun("④ 要发的那格空着：红字「Write the email text first.」/「Write the SMS text first.」、那格红框，不发查重请求", async () => {
    const before = (await mockLog()).length;
    await set(EMAIL_BOX, "  ");
    await evaluate(`${SEND}.click();`);
    await sleep(300);
    const a = await evaluate(`return { alert: ${dialog}.querySelector('[role=alert]')?.textContent.trim(), frame: ${red(EMAIL_BOX)} };`);
    await evaluate(`${chBtn("SMS only")}.click();`);
    await set(SMS_BOX, "");
    await evaluate(`${SEND}.click();`);
    await sleep(300);
    const b = await evaluate(`return { alert: ${dialog}.querySelector('[role=alert]')?.textContent.trim(), frame: ${red(SMS_BOX)} };`);
    const reqs = (await since(before, (e) => /broadcast\/(check|send)/.test(e.path))).length;
    check("④ 要发的那格空着：红字「Write the email text first.」/「Write the SMS text first.」、那格红框，不发查重请求",
      a.alert === "Write the email text first." && a.frame && b.alert === "Write the SMS text first." && b.frame && reqs === 0, JSON.stringify({ a, b, reqs }));
    await closeDialog();
  });

  await maybeRun("⑤ 查重 / 发送请求：message_body = SMS text + 签名、email_body = Email text + 签名、send_sms / send_email；确认框两段都看得到", async () => {
    await ctl({ bcAlready: [], bcCh: {} });
    await openAcu();
    const before = (await mockLog()).length;
    await evaluate(`${SEND}.click();`);
    await waitFor(`$btn('Yes, send now', ${dialog})`);
    const ck = (await since(before, (e) => e.path === "/booking-notes/broadcast/check"))[0]?.body;
    const conf = await evaluate(`const t = ${dialog}.querySelector('[data-broadcast-confirm-texts]')?.textContent || ''; return t;`);
    await evaluate(`$btn('Yes, send now', ${dialog}).click();`);
    await waitFor(`${dialog}.textContent.includes('Broadcast sent')`);
    const bs = (await since(before, (e) => e.path === "/booking-notes/broadcast/send"))[0]?.body;
    check("⑤ 查重 / 发送请求：message_body = SMS text + 签名、email_body = Email text + 签名、send_sms / send_email；确认框两段都看得到",
      ck?.message_body === "Hi {first_name}, weather on {tour_date}.\n- NPE" && ck?.email_body === "Weather on {tour_date}.\n\nLunch stays the same.\n- NPE" && ck?.send_sms === true && ck?.send_email === true &&
        bs?.message_body === ck.message_body && bs?.email_body === ck.email_body && bs?.send_sms === true && bs?.send_email === true &&
        conf.includes("SMS text") && conf.includes("Email text") && conf.includes("Lunch stays the same."),
      JSON.stringify({ ck, bs: bs && { m: bs.message_body, e: bs.email_body }, conf }));
    await closeDialog();
  });

  await maybeRun("⑥ Email only：查重 / 发送 send_sms false、message_body 空、带 email_body", async () => {
    await openAcu();
    await evaluate(`${chBtn("Email only")}.click();`);
    const before = (await mockLog()).length;
    await evaluate(`${SEND}.click();`);
    await waitFor(`$btn('Yes, send now', ${dialog})`);
    const ck = (await since(before, (e) => e.path === "/booking-notes/broadcast/check"))[0]?.body;
    check("⑥ Email only：查重 / 发送 send_sms false、message_body 空、带 email_body",
      ck?.send_sms === false && ck?.send_email === true && ck?.message_body === "" && ck?.email_body === "Weather on {tour_date}.\n\nLunch stays the same.\n- NPE", JSON.stringify(ck));
    await closeDialog();
  });

  await maybeRun("⑦ 按渠道查重：T05 只收过 SMS ⇒ 淡黄行写「Already got: SMS · Email still goes out」；2 位都发（1 SMS and 2 email(s)）；发完没有跳过那句", async () => {
    await ctl({ bcAlready: ["T05"], bcCh: { T05: ["sms"] } });
    await openAcu();
    await evaluate(`${SEND}.click();`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-already]')`);
    const m = await evaluate(`const t = ${dialog}.textContent; const r = ${dialog}.querySelector('label[data-already="T05"]'); return { head: t.includes('Send this message to 2 guest(s) now?'), note: ${dialog}.querySelector('[data-broadcast-already] p').textContent.replace(/\\s+/g, ' ').trim(), got: r?.querySelector('[data-already-got]')?.textContent, tag: r?.textContent.includes('Sent by veronica on'), counts: /1 SMS and 2 email\\(s\\) will go out/.test(t), yes: !$btn('Yes, send now', ${dialog}).disabled };`);
    const before = (await mockLog()).length;
    await evaluate(`$btn('Yes, send now', ${dialog}).click();`);
    await waitFor(`${dialog}.textContent.includes('Broadcast sent')`);
    const bs = (await since(before, (e) => e.path === "/booking-notes/broadcast/send"))[0]?.body;
    const skipped = await evaluate(`return !!${dialog}.querySelector('[data-broadcast-skipped]');`);
    check("⑦ 按渠道查重：T05 只收过 SMS ⇒ 淡黄行写「Already got: SMS · Email still goes out」；2 位都发（1 SMS and 2 email(s)）；发完没有跳过那句",
      m.head && m.note === "1 already got the same text for this tour date. What they already got is skipped unless you tick Send anyway. Anything they have not got still goes out." &&
        m.got === "Already got: SMS · Email still goes out" && m.tag && m.counts && m.yes && !skipped && !("send_anyway" in (bs ?? {})),
      JSON.stringify({ m, skipped }));
    await closeDialog();
  });

  await maybeRun("⑧ 两样都收过：「Already got: SMS + Email」、只发 1 位；不勾 Send anyway ⇒ 结果「Skipped 1 (already got this message): T05 (SMS + Email).」", async () => {
    await ctl({ bcAlready: ["T05"], bcCh: { T05: ["sms", "email"] } });
    await openAcu();
    await evaluate(`${SEND}.click();`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-already]')`);
    const m = await evaluate(`return { head: ${dialog}.textContent.includes('Send this message to 1 guest(s) now?'), got: ${dialog}.querySelector('label[data-already="T05"] [data-already-got]')?.textContent };`);
    await evaluate(`$btn('Yes, send now', ${dialog}).click();`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-skipped]')`);
    const sk = await evaluate(`return ${dialog}.querySelector('[data-broadcast-skipped]').textContent.replace(/\\s+/g, ' ').trim();`);
    check("⑧ 两样都收过：「Already got: SMS + Email」、只发 1 位；不勾 Send anyway ⇒ 结果「Skipped 1 (already got this message): T05 (SMS + Email).」",
      m.head && m.got === "Already got: SMS + Email" && sk === "Skipped 1 (already got this message): T05 (SMS + Email).", JSON.stringify({ m, sk }));
    await closeDialog();
  });

  await maybeRun("⑨ 没勾的渠道不查：T05 只收过 Email、这次 SMS only ⇒ 没有淡黄行、2 位都发；查重请求 send_email false", async () => {
    await ctl({ bcAlready: ["T05"], bcCh: { T05: ["email"] } });
    await openAcu();
    await evaluate(`${chBtn("SMS only")}.click();`);
    const before = (await mockLog()).length;
    await evaluate(`${SEND}.click();`);
    await waitFor(`$btn('Yes, send now', ${dialog})`);
    const ck = (await since(before, (e) => e.path === "/booking-notes/broadcast/check"))[0]?.body;
    const m = await evaluate(`return { already: !!${dialog}.querySelector('[data-broadcast-already]'), head: ${dialog}.textContent.includes('Send this message to 2 guest(s) now?'), emailBox: !!${dialog}.querySelector('[data-broadcast-confirm-texts]')?.textContent.includes('Email text') };`);
    check("⑨ 没勾的渠道不查：T05 只收过 Email、这次 SMS only ⇒ 没有淡黄行、2 位都发；查重请求 send_email false",
      !m.already && m.head && !m.emailBox && ck?.send_email === false && !("email_body" in (ck ?? {})), JSON.stringify({ m, ck }));
    await closeDialog();
  });

  await maybeRun("⑩ 旧后端（不带 channels）：照旧整单算收过，写「Already got: SMS + Email」", async () => {
    await ctl({ bcAlready: ["T05"], bcCh: null });
    await openAcu();
    await evaluate(`${SEND}.click();`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-already]')`);
    const m = await evaluate(`return { head: ${dialog}.textContent.includes('Send this message to 1 guest(s) now?'), got: ${dialog}.querySelector('label[data-already="T05"] [data-already-got]')?.textContent };`);
    check("⑩ 旧后端（不带 channels）：照旧整单算收过，写「Already got: SMS + Email」", m.head && m.got === "Already got: SMS + Email", JSON.stringify(m));
    await closeDialog();
    await ctl({ bcAlready: [], bcCh: null });
  });

  await maybeRun("⑪ How to use（Tour Tracking）：群发分开写那句原文", async () => {
    const ok = await evaluate(`return document.body.textContent.includes('Pick a template to fill in both texts, then change them if you need to. Both sends the SMS text by text message and the Email text by email. If the SMS text is too long, shorten it, or choose Email only. Guests who already got the same text by SMS or email are not sent it again unless you tick Send anyway.');`);
    check("⑪ How to use（Tour Tracking）：群发分开写那句原文", ok);
  });

  await maybeRun("⑫ 手机 390：两格上下排、各占整宽；整页不左右晃", async () => {
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await open();
    await openAcu();
    const m = await evaluate(`const a = ${SMS_BOX}.getBoundingClientRect(), b = ${EMAIL_BOX}.getBoundingClientRect(); return { stacked: b.top >= a.bottom - 1, sameW: Math.abs(a.width - b.width) < 2, w: document.documentElement.scrollWidth, iw: innerWidth, inside: a.right <= innerWidth + 1 };`);
    check("⑫ 手机 390：两格上下排、各占整宽；整页不左右晃", m.stacked && m.sameW && m.inside && m.w <= m.iw + 1, JSON.stringify(m));
    await closeDialog();
    await cdp("Emulation.clearDeviceMetricsOverride");
  });
}

async function maybeRun(name, fn) {
  try {
    await fn();
  } catch (e) {
    check(name, false, String(e && e.message ? e.message : e));
    try { await closeDialog(); } catch {}
  }
}
main().catch((e) => { console.error(e); process.exit(2); });
