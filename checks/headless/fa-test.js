// fa 套：导游填可工作日 /field/availability（旧后台 /my-availability 原样搬，Annie 2026-12-31「动手」）。mock 用 fa-mock.js，不连真实后端。
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9333;
const results = [];
const check = (name, ok, detail = "") => { results.push(!!ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  → ${detail}` : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ctl = (b) => fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(b) });
const log = async () => (await fetch(`${MOCK}/__log`)).json();
const puts = async () => (await log()).filter((e) => e.method === "PUT");
let ws, seq = 0;
const pending = new Map();
const errors = [];
const dialogs = [];
let accept = true;
const cdp = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++seq, { resolve, reject }); ws.send(JSON.stringify({ id: seq, method, params })); });
async function ev(expr) {
  const r = await cdp("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function waitFor(expr, ms = 12000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await ev(`return !!(${expr});`)) return true; } catch {} await sleep(80); }
  return false;
}
// 今天固定 2026-12-31 晚上 9 点（洛杉矶）= UTC 已经是 1 月 1 日；$d 某一天的键，$b 按字找键。
const HELP = `
{ const R = Date, t0 = R.now(), T = R.UTC(2027, 0, 1, 5); globalThis.Date = class extends R { constructor(...a) { a.length ? super(...a) : super(T + R.now() - t0); } static now() { return T + R.now() - t0; } }; }
window.$d = (d) => document.querySelector('[data-day="' + d + '"]');
window.$b = (t) => [...document.querySelectorAll('.av-bar button')].find((b) => b.textContent.startsWith(t));
window.$s = () => document.querySelector('[data-av-status]')?.textContent;
window.$red = (sel) => getComputedStyle(document.querySelector(sel)).color;
window.$m = () => document.querySelector('.av-nav strong')?.textContent;`;
const vw = (w) => cdp("Emulation.setDeviceMetricsOverride", { width: w, height: 844, deviceScaleFactor: 1, mobile: true });
async function open(c = {}, ready = "$d('2027-01-10')") {
  accept = true;
  await ctl({ reset: true, ...c });
  await cdp("Page.navigate", { url: `${APP}/field/availability` });
  await sleep(150);
  return waitFor(ready);
}

async function run() {
  await vw(390);
  await open();
  check("打开：不套后台外框，NPE + Guide + Sign out，标题、名字、返回链接、网页标题", await ev("return !document.querySelector('nav, [data-app-topbar]') && document.querySelector('.brand').textContent === 'NPEGuide' && document.querySelector('h1').textContent === 'My availability' && document.querySelector('[data-av-name]').textContent === 'ZZ Test Guide' && document.querySelector('.av-back').textContent === 'Back to my day' && document.title === 'My availability — NPE';"));
  check("先开能改的第一天那个月（洛杉矶 12-31 ⇒ January 2027），只读这一个月", await ev("return $m();") === "January 2027" && (await log()).filter((e) => e.path.endsWith("/month")).every((e) => e.query === "?month=2027-01"));
  check("1 月 1 日在周五那一列，31 天", await ev("return document.querySelectorAll('.av-day').length === 31 && document.querySelectorAll('.av-grid > span').length === 5;"));
  const LOOK = "const g = (e, p) => { const c = getComputedStyle(e, p); return [c.backgroundColor, c.borderTopColor, c.color, c.boxShadow === 'none' ? 'dark' : 'glow'].join(' '); };";
  const CLEAR = "rgba(0, 0, 0, 0)", RED = "rgb(251, 113, 133)", YELLOW = "rgb(251, 191, 36)", GREY = "rgb(229, 231, 235)";
  const red = `${CLEAR} ${RED} rgb(253, 164, 175) glow`, yellow = `${CLEAR} ${YELLOW} rgb(252, 211, 77) glow`, grey = `${CLEAR} ${GREY} rgb(255, 255, 255) glow`;
  let look = await ev(LOOK + "return ['2027-01-05', '2027-01-06', '2027-01-07'].map((d) => g($d(d)));");
  check("透明底发光边：Available 红、OFF 黄、没填灰", look.join() === [red, yellow, grey].join(), look.join());
  look = await ev(LOOK + "return [...document.querySelectorAll('.av-k')].map((e) => g(e, '::before').replace(/ rgb\\([^)]*\\) glow$/, ' glow'));");
  check("图例同样：透明底、红 / 黄 / 灰发光边", look.join() === [RED, YELLOW, GREY].map((c) => `${CLEAR} ${c} glow`).join(), look.join());
  look = await ev(LOOK + "return [$b('Available'), $b('OFF')].map((e) => g(e));");
  check("Available / OFF 两个键同样", look.join() === [red, yellow].join(), look.join());
  check("锁住的：透明底、淡、不发光", await ev("const c = getComputedStyle($d('2027-01-02')); return c.backgroundColor === 'rgba(0, 0, 0, 0)' && c.boxShadow === 'none' && c.opacity === '0.45';"));
  check("读屏文字：日期、状态、锁没锁", await ev("return $d('2027-01-06').getAttribute('aria-label') + ' / ' + $d('2027-01-02').getAttribute('aria-label');") === "January 6, OFF / January 2, Not answered, locked");
  check("全站的 /api/* 都回 403：人还在这一页", await ev("return location.pathname;") === "/field/availability");
  check("没选时四个键都灰", await ev("return [...document.querySelectorAll('.av-bar button')].every((b) => b.disabled);"));

  await ev("$d('2027-01-02').click();");
  check("点锁住的日子：红字说明，选不上", await waitFor("$s() === 'This week is locked. Call the office to change it.'") && await ev("return $red('[data-av-status]') === 'rgb(252, 165, 165)' && $d('2027-01-02').getAttribute('aria-pressed') === 'false';"));

  await ev("$d('2027-01-10').click();"); await ev("$d('2027-01-11').click();"); await ev("$d('2027-01-12').click();"); await ev("$d('2027-01-12').click();");
  check("能多选，再点一下取消；Available / OFF 亮，Save 还灰", await waitFor("document.querySelectorAll('.av-picked').length === 2 && getComputedStyle($d('2027-01-10')).outlineColor === 'rgb(56, 189, 248)' && !$b('Available').disabled && !$b('OFF').disabled && $b('Save').disabled && $s() === ''"));
  await ev("$b('OFF').click();");
  check("按 OFF：变黄、虚线框、Save 2 days、Not saved yet；还没有存", await waitFor("$b('Save 2 days') && $s() === 'Not saved yet. Tap Save.' && getComputedStyle($d('2027-01-10')).borderStyle === 'dashed' && getComputedStyle($d('2027-01-10')).borderTopColor === 'rgb(251, 191, 36)'") && (await puts()).length === 0);
  await ev("$d('2027-01-05').click();"); await ev("$b('Available').click();");
  check("设回原来的状态不算改动（还是 2 天）", await waitFor("$b('Save 2 days') && !$d('2027-01-05').classList.contains('av-draft')"));
  await ev("$b('Undo changes').click();");
  check("Undo changes：全部撤掉", await waitFor("!document.querySelector('.av-draft') && $b('Save').disabled && $s() === ''"));

  // 换月不丢，存两个月的
  await ev("$d('2027-01-31').click();"); await ev("$b('Available').click();");
  await waitFor("$b('Save 1 day')");
  await ev("document.querySelector('[aria-label=\"Next month\"]').click();");
  check("换到二月：没存的还在（Save 1 day）", await waitFor("$m() === 'February 2027' && $d('2027-02-28') && $b('Save 1 day')") && await ev("return $b('Save 1 day').textContent === 'Save 1 day' && !$d('2027-01-31');"));
  await ev("$d('2027-02-01').click();"); await ev("$b('OFF').click();");
  await waitFor("$b('Save 2 days')");
  await ctl({ saveDelay: 500 });
  await ev("$b('Save 2 days').click();");
  check("存的时候写 Saving…，键和换月都灰", await waitFor("$s() === 'Saving…'") && await ev("return [...document.querySelectorAll('.av-bar button, .av-nav button')].every((b) => b.disabled);"));
  check("Saved. 绿字，虚线没了", await waitFor("$s() === 'Saved.' && !document.querySelector('.av-draft')") && await ev("return $red('[data-av-status]');") === "rgb(74, 222, 128)");
  check("一次存完，按日期排，只传日期和状态", JSON.stringify((await puts()).map((e) => e.body)) === '[{"changes":[{"day":"2027-01-31","status":"available"},{"day":"2027-02-01","status":"off"}]}]');

  // 存失败
  await ctl({ saveDelay: 0, saveFail: { status: 400, detail: "This week is locked. Call the office to change it." } });
  await ev("$d('2027-02-03').click();"); await ev("$b('Available').click();"); await waitFor("$b('Save 1 day')"); await ev("$b('Save 1 day').click();");
  check("存失败：红字写后端原话，改动还在，能再按", await waitFor("$s() === 'This week is locked. Call the office to change it.' && $d('2027-02-03').classList.contains('av-draft') && !$b('Save 1 day').disabled"));
  await ctl({ saveFail: { status: 502 } });
  await ev("$b('Save 1 day').click();");
  check("没给原因：Something went wrong…", await waitFor("$s() === 'Something went wrong. Try again, or call the office.'"));
  await ctl({ saveFail: null, auth: "out" });
  await ev("$b('Save 1 day').click();");
  check("存的时候掉了登录：不跳走，说明原因，改动还在", await waitFor("$s() === 'You are signed out. Open this page again to sign in.' && $b('Save 1 day')") && await ev("return location.pathname;") === "/field/availability");
  await ctl({ auth: "ok" });

  // 离开提醒
  accept = false; dialogs.length = 0;
  await ev("document.querySelector('.av-back').click();"); await sleep(300);
  check("有没存的就离开：先问，选留下就留下", dialogs.length === 1 && await ev("return location.pathname === '/field/availability' && !!$b('Save 1 day');"), JSON.stringify(dialogs));
  await ev("history.back();"); await sleep(500);
  check("手机后退也先问，选留下就留下", dialogs.length === 2 && await ev("return location.pathname === '/field/availability' && !!$b('Save 1 day');"), JSON.stringify(dialogs));
  accept = true;
  await ev("$b('Save 1 day').click();"); await waitFor("$s() === 'Saved.'"); await sleep(400); dialogs.length = 0;
  await ev("document.querySelector('.av-back').click();");
  check("存完离开不问；后端没给 home ⇒ 去 /guide", await waitFor("location.pathname === '/guide'") && dialogs.length === 0, JSON.stringify(dialogs));

  // 换月的先后、读失败
  await open({ slow: { "2027-02": 900 } });
  await ev("document.querySelector('[aria-label=\"Next month\"]').click();"); await waitFor("$m() === 'February 2027'");
  await ev("document.querySelector('[aria-label=\"Next month\"]').click();"); await waitFor("$d('2027-03-01')"); await sleep(1100);
  check("翻得快：晚到的二月不盖三月", await ev("return $m() === 'March 2027' && !!$d('2027-03-31');"));
  await ctl({ monthFail: { status: 500, detail: "Something went wrong. Nothing was changed - try again." } });
  await ev("document.querySelector('[aria-label=\"Next month\"]').click();");
  check("换月读失败：红字，月份照换、没有日子", await waitFor("$m() === 'April 2027' && $s().startsWith('Something went wrong. Nothing')") && await ev("return !document.querySelector('.av-day');"));
  await ctl({ monthFail: null });
  for (let i = 0; i < 4; i++) await ev("document.querySelector('[aria-label=\"Previous month\"]').click();");
  check("往回翻过年：December 2026，全锁", await waitFor("$m() === 'December 2026' && $d('2026-12-28')") && await ev("return document.querySelectorAll('.av-day.av-locked').length === 31;"));

  await open({ home: true });
  check("后端给了 home ⇒ 照它", await ev("return document.querySelector('.av-back').getAttribute('href');") === "/driver");

  // 登录、没连档案
  await open({ auth: "out" }, "location.pathname === '/auth/login'");
  check("没登录：去登录页，带着回来的地址", await ev("return location.pathname + location.search;") === "/auth/login?next=%2Ffield%2Favailability");
  await open({ auth: "pw" }, "location.pathname === '/auth/change-password'");
  check("还没改初始密码：去改密码页，带着回来的地址", await ev("return location.pathname + location.search;") === "/auth/change-password?next=%2Ffield%2Favailability");
  await open({ auth: "notLinked" }, "document.querySelector('[role=alert]')?.textContent");
  check("账号没连导游档案：只写后端原话，没有月历", await ev("return document.querySelector('.av-err').textContent === 'Your login is not linked to a guide record. Ask the office.' && !document.querySelector('.av-grid, .av-bar, .av-howto');"));

  // 手机宽、How to use
  await open();
  await ev("document.querySelector('.av-howto').open = true;");
  check("How to use 7 条，有编号", await ev("return document.querySelectorAll('.av-howto li').length === 7 && getComputedStyle(document.querySelector('.av-howto ol')).listStyleType === 'decimal';"));
  for (const w of [320, 360, 390, 1280]) { await vw(w); check(`宽 ${w}：整页不左右晃`, await ev("return document.documentElement.scrollWidth <= innerWidth;")); }
  if (process.env.SHOT_DIR) {
    await vw(390); await open();
    const s = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    fs.writeFileSync(path.join(process.env.SHOT_DIR, "fa-390.png"), Buffer.from(s.data, "base64"));
  }
  check("页面没有脚本报错", errors.length === 0, errors.slice(0, 3).join(" | "));
}

async function main() {
  const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, "chrome-profile-fa")}`, "about:blank"]);
  let page;
  for (let i = 0; i < 50 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === "page"); } catch {}
    if (!page) await sleep(200);
  }
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === "Page.javascriptDialogOpening") { dialogs.push(`${m.params.type}: ${m.params.message}`); void cdp("Page.handleJavaScriptDialog", { accept }); }
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    const p = m.id && pending.get(m.id);
    if (p) { pending.delete(m.id); if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result); }
  };
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: HELP });
  await cdp("Runtime.enable");
  try { await run(); } catch (e) { check("suite ran to the end", false, e.message); } finally { ws.close(); chrome.kill(); }
  const bad = results.filter((r) => !r).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
}
main();
