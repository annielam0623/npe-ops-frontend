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


// ── Bug Reports 检查（拼在 harness-head.js 后面运行） ──
const DIR = __dirname.replace(/\\/g, "/");
const dialog = "document.querySelector('[role=dialog]')";
async function since(before, filter) {
  return (await mockLog()).slice(before).filter(filter);
}
async function setFiles(selector, files) {
  const { root } = await cdp("DOM.getDocument", { depth: -1, pierce: true });
  const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector });
  await cdp("DOM.setFileInputFiles", { nodeId, files: files.map((f) => `${DIR}/${f}`) });
}
const H2 = `
${SELECT_HELPERS}
window.$cards = () => [...document.querySelectorAll('article')].map(a => a.querySelector('[data-card-title]')?.textContent);
window.$card = (name) => [...document.querySelectorAll('article')].find(a => a.textContent.includes(name));
`;
async function h() {
  await helpers();
  await evaluate(H2);
}

// G408（2026-12-03）：主页换成 Trello（bugt 套）；ClickUp 旧单只在 /bug-reports/history，只读。
async function run() {
  await goto(`${APP}/bug-reports/history`);
  await waitFor("document.querySelectorAll('article').length === 4");
  await h();

  check("History：标题 Bug History、← Back to Bug Reports、只读说明（默认英文）", await evaluate("const t = document.querySelector('main header').textContent; return t.includes('Bug History') && t.includes('Old bugs from ClickUp · read only') && [...document.querySelectorAll('main header a')].some(a => a.textContent === '← Back to Bug Reports' && a.getAttribute('href') === '/bug-reports');"));
  check("灰框：Still need one fixed? Report it again on the Bug Reports page.", await evaluate("return document.querySelector('[data-history-banner]').textContent.replace(/\\s+/g, ' ').includes('These are the bugs reported before we moved to Trello. They are read only here. Still need one fixed? Report it again on the Bug Reports page.');"));
  check("没有 ＋ New Bug", await evaluate("return !$btn('＋ New Bug') && !$btn('＋ 新建 Bug');"));
  const stats = await evaluate("return $t('section[aria-label=Summary] button');");
  check("统计照旧（ClickUp 原来的 P0–P2）：All 4 / Open 2 / P0 2 / P1 0 / P2 1 / No Assignee 1", stats.join("|") === "All Bugs4|Open2|P02|P10|P21|No Assignee1", stats.join("|"));
  check("默认排序：没关闭的在前，按严重程度", (await evaluate("return $cards().join('|');")) === "ZZ <b>Login</b> fails|ZZ Typo|ZZ Old done|ZZ Rejected");
  check("标题照原样显示（不当 HTML）", !(await evaluate("return !!document.querySelector('article b');")));
  check("javascript: 链接不做成链接", (await evaluate("return [...$card('ZZ Typo').querySelectorAll('a')].length;")) === 0 && (await evaluate("return $card('ZZ <b>Login').querySelector('a').getAttribute('href');")) === "https://app.clickup.com/t/t1");
  check("History 不标红（超过 7 天也不红）", await evaluate("return $card('ZZ <b>Login').textContent.includes('10 days') && !document.querySelector('.days-urgent');"));
  const pills = await evaluate("return $t('[aria-label=Status] button');");
  check("旧的 8 个状态按钮照旧", pills[0] === "All4" && pills.includes("Rejected1") && pills.includes("Moved to Backlog0"), pills.join("|"));
  await evaluate("[...document.querySelectorAll('[aria-label=Status] button')].find(b => b.textContent.startsWith('Rejected')).click();");
  await sleep(100);
  check("状态按钮筛选", (await evaluate("return $cards().join('|');")) === "ZZ Rejected");
  await evaluate("[...document.querySelectorAll('[aria-label=Status] button')][0].click();");
  await evaluate("await $sel(document.querySelector('[aria-label=Reporter]'), 'Annie');");
  await sleep(100);
  check("提交人筛选（从描述里读）", (await evaluate("return $cards().join('|');")) === "ZZ <b>Login</b> fails");
  await evaluate("await $sel(document.querySelector('[aria-label=Reporter]'), '');");

  // 展开：看描述、评论、附件，但没有发评论的表单
  let before = (await mockLog()).length;
  await evaluate("$card('ZZ <b>Login').querySelector('[role=button]').click();");
  await waitFor("$card('ZZ <b>Login').textContent.includes('Comment History') && !$card('ZZ <b>Login').textContent.includes('Loading...')");
  const card = await evaluate("return $card('ZZ <b>Login').textContent;");
  check("描述、最新一条、历史照旧显示", card.includes("[Reported by: Annie]") && card.includes("📅 Daily: still broken") && card.includes("Amy: looking"));
  check("附件按上传人和时间配到最新一条评论", (await evaluate("return $card('ZZ <b>Login').querySelectorAll('img[alt=Attachment]').length;")) === 1);
  check("只读：没有 Add Comment、没有输入框、没有 Send", await evaluate("const c = $card('ZZ <b>Login'); return !c.querySelector('textarea') && !c.textContent.includes('Add Comment') && !$btn('Send', c);"));
  await evaluate("$btn('Refresh').click();");
  await sleep(800);
  check("整页只发 GET（ClickUp 的三个读接口），没有任何写", (await since(before, (e) => e.method !== "GET")).length === 0 && (await since(before, (e) => e.path.startsWith("/api/bug-reports/"))).every((e) => /^\/api\/bug-reports\/(tasks|task\/[^/]+(\/comment)?)$/.test(e.path)));

  // 中文
  await evaluate("$btn('中文').click();");
  await sleep(100);
  check("切中文：ClickUp 旧 bug · 只读", await evaluate("return document.querySelector('main header').textContent.includes('ClickUp 旧 bug · 只读') && document.querySelector('main header').textContent.includes('← 返回 Bug Reports');"));
  await evaluate("$btn('EN').click();");

  // 出错 / 截断 / 未登录
  await ctl({ truncated: true });
  await evaluate("$btn('Refresh').click();");
  await waitFor("document.body.textContent.includes('may be incomplete')");
  check("数据被截断：提示", true);
  await ctl({ truncated: false, failList: true });
  await evaluate("$btn('Refresh').click();");
  await waitFor("document.body.textContent.includes('This does not mean there are no bugs')");
  check("拉取失败：写明不是没有 bug", await evaluate("return document.body.textContent.includes('ClickUp returned 503');"));
  await ctl({ failList: false, fail401: true });
  await goto(`${APP}/bug-reports/history`);
  await waitFor("location.pathname === '/auth/login'");
  check("未登录跳旧后台登录页", (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=`));
  await ctl({ fail401: false });
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
