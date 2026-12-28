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
// 大项折叠（Annie 2026-11-21「动手」）：Products 页默认收起。除了专门测折叠的那几项，其余检查打开页面后先全部展开。
let autoExpand = false;
async function goto(url) {
  await cdp("Page.navigate", { url });
  await sleep(300);
  if (autoExpand && url.includes("/settings/products")) await expandAll();
}
async function expandAll() {
  if (!(await waitFor("document.querySelector('[data-fold-tools]')", 5000))) return;
  await evaluate("const t = document.querySelector('[data-setup-toggle]'); if (t && t.getAttribute('aria-expanded') === 'false') t.click(); const b = [...document.querySelectorAll('[data-fold-tools] button')].find((x) => x.textContent.trim() === 'Expand all'); if (b && !b.disabled) b.click(); return 1;");
  await sleep(150);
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


// ── + Add product 检查（Annie 2026-12-09「Add product动手」；后端 d0 rezdy-catalog）。模拟后端 = products-mock。 ──
const dialog = "document.querySelector('[role=dialog]')";
async function since(before, filter) {
  return (await mockLog()).slice(before).filter(filter);
}
const SEL_HELPER = `
window.$q = (s) => document.querySelector(s);
window.$blur = (el) => el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
window.$prodCount = () => [...document.querySelectorAll('section:not([data-missing-card]) [aria-label^="Internal name for"]')].length;
window.$prodRow = (code) => [...document.querySelectorAll('section:not([data-missing-card]) tbody tr')].find(tr => tr.children[1] && tr.children[1].textContent === code && tr.querySelector('[aria-label^="Internal name for"]'));
`;
async function h() {
  await helpers();
  await evaluate(SEL_HELPER);
}
async function waitPut(before, path) {
  for (let i = 0; i < 40; i++) {
    const hit = (await since(before, (e) => e.path === path && e.body !== undefined))[0];
    if (hit) return hit;
    await sleep(150);
  }
  return null;
}

const PANEL = "document.querySelector('[data-add-from-rezdy]')";
const rowsShown = () => evaluate("return [...document.querySelectorAll('[data-rezdy-row]')].map((r) => r.dataset.rezdyRow);");
async function openPanel() {
  await evaluate("document.querySelector('[data-add-product]').click(); return 1;");
  await waitFor(PANEL, 5000);
}
async function search(q) {
  await evaluate(`$setValue(document.querySelector('input[aria-label="Search Rezdy products"]'), ${JSON.stringify(q)}); return 1;`);
  await sleep(200);
}

async function run() {
  await goto(`${APP}/settings/products`);
  await waitFor("document.body.textContent.includes('All Products') && document.querySelector('[data-add-product]')");
  await h();

  // 键：白色开关键，在 All Products 标题栏 Search 前面；默认收着
  check("+ Add product 键在 All Products 标题栏、Search 前面、默认收着（aria-expanded=false，没面板）", await evaluate("const b = document.querySelector('[data-add-product]'); const s = document.querySelector('input[aria-label=Search]'); return b.textContent.trim() === '+ Add product' && b.getAttribute('aria-expanded') === 'false' && !!(b.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) && !document.querySelector('[data-add-from-rezdy]');"));
  check("+ Add product 键不是蓝色、也不是灰绿（只是打开面板）", await evaluate("const c = getComputedStyle(document.querySelector('[data-add-product]')).backgroundColor; return c !== 'rgb(59, 130, 246)' && c !== 'rgb(107, 142, 116)';"), await evaluate("return getComputedStyle(document.querySelector('[data-add-product]')).backgroundColor;"));

  // Loading
  await ctl({ rezdySlow: 1500 });
  let before = (await mockLog()).length;
  await openPanel();
  check("Loading：打开就去拿，显示 Loading Rezdy products… 那句", await waitFor("document.querySelector('[data-rezdy-loading]')?.textContent.includes('Loading Rezdy products… This can take a few seconds the first time.')", 3000));
  await ctl({ rezdySlow: 0 });
  await waitFor("document.querySelector('[data-rezdy-row]')", 8000);
  const firstCall = (await since(before, (e) => e.path === "/api/settings/products/rezdy-catalog"))[0];
  check("接口：GET /api/settings/products/rezdy-catalog，没搜时不带 q", !!firstCall && firstCall.method === "GET" && firstCall.query === "", JSON.stringify(firstCall));
  check("键变 aria-expanded=true", await evaluate("return document.querySelector('[data-add-product]').getAttribute('aria-expanded') === 'true';"));

  // 列表 / Show 20 more
  let rows = await rowsShown();
  check("列表：先显示 20 行", rows.length === 20, rows.length);
  check("订单里出现过的码（橙色卡 NEW01）不出", !rows.includes("NEW01") && (await evaluate("return !document.querySelector('[data-rezdy-row=\"NEW01\"]');")));
  check("计数：26 on Rezdy, not in this list（27 减 NEW01）", await evaluate("return document.querySelector('[data-rezdy-count]').textContent.trim() === '26 on Rezdy, not in this list';"), await evaluate("return document.querySelector('[data-rezdy-count]')?.textContent;"));
  check("Show more 键写 Show 6 more、旁边 20 of 26 shown", await evaluate("const b = document.querySelector('[data-rezdy-more]'); return b.textContent.trim() === 'Show 6 more' && b.parentElement.textContent.includes('20 of 26 shown');"), await evaluate("return document.querySelector('[data-rezdy-more]')?.parentElement.textContent;"));
  await evaluate("document.querySelector('[data-rezdy-more]').click(); return 1;");
  await sleep(200);
  rows = await rowsShown();
  check("点 Show more：26 行全出，键消失", rows.length === 26 && (await evaluate("return !document.querySelector('[data-rezdy-more]');")), rows.length);
  check("每行：码、Rezdy 名字、下面小字 Rezdy type · created 日期", await evaluate("const r = document.querySelector('[data-rezdy-row=\"RZ01\"]'); const t = r.textContent; return t.includes('RZ01') && t.includes('ZZ Test Rezdy Tour 1') && /Rezdy type TRANSFER · created Jan 15, 2026/.test(t);"), await evaluate("return document.querySelector('[data-rezdy-row=\"RZ01\"]').textContent;"));
  check("每行有 Group / Category 下拉、Internal name 格子、蓝色 Add 键", await evaluate("const r = document.querySelector('[data-rezdy-row=\"RZ02\"]'); const b = [...r.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Add'); return !!r.querySelector('[aria-label=\"Group for RZ02\"]') && !!r.querySelector('[aria-label=\"Category for RZ02\"]') && !!r.querySelector('[aria-label=\"Internal name for RZ02\"]') && !!b && getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)';"), await evaluate("const b = [...document.querySelector('[data-rezdy-row=\"RZ02\"]').querySelectorAll('button')].find((x) => x.textContent.trim() === 'Add'); return b && getComputedStyle(b).backgroundColor;"));

  // 搜索：只在页面上筛，不再发请求（d0 审查 12-09：取一次、本地筛）
  const searchStart = (await mockLog()).length;
  await search("rz1");
  rows = await rowsShown();
  check("搜索 rz1（不分大小写，按码）：只剩 RZ10–RZ19", rows.length === 10 && rows.every((c) => c.startsWith("RZ1")), rows.join(","));
  check("搜索时计数写 (matching)", await evaluate("return document.querySelector('[data-rezdy-count]').textContent.trim() === '10 on Rezdy, not in this list (matching)';"), await evaluate("return document.querySelector('[data-rezdy-count]')?.textContent;"));
  await search("rezdy tour 2");
  rows = await rowsShown();
  check("搜索按名字：rezdy tour 2 ⇒ Tour 2、20–25（7 行）", rows.length === 7 && rows.includes("RZ02") && rows.includes("RZ25"), rows.join(","));
  await search("new01");
  check("搜 NEW01（橙色卡里有）：不出，显示没找到那句", await evaluate("return !document.querySelector('[data-rezdy-row]') && document.querySelector('[data-rezdy-empty]')?.textContent.includes('No Rezdy product matches “new01” that is not already in this list. Check the code, or look in All Products and the orange card.');"), await evaluate("return document.querySelector('[data-rezdy-empty]')?.textContent;"));
  await search("zzz-nothing");
  check("没找到：No Rezdy product matches “zzz-nothing”…", await evaluate("return (document.querySelector('[data-rezdy-empty]')?.textContent ?? '').startsWith('No Rezdy product matches “zzz-nothing”');"));
  await search("");
  rows = await rowsShown();
  check("清掉搜索：回到前 20 行（Show more 重新算）", rows.length === 20 && (await evaluate("return document.querySelector('[data-rezdy-more]')?.textContent.trim() === 'Show 6 more';")), rows.length);
  const searchCalls = (await since(searchStart, (e) => e.path === "/api/settings/products/rezdy-catalog")).length;
  check("打字搜索一次请求都不发（面板打开时取一次就够）", searchCalls === 0, searchCalls);

  // Add → Added ✓
  await search("RZ03");
  await evaluate("await $sel(document.querySelector('[aria-label=\"Group for RZ03\"]'), '1'); await $sel(document.querySelector('[aria-label=\"Category for RZ03\"]'), 'bus_tour'); $setValue(document.querySelector('[aria-label=\"Internal name for RZ03\"]'), 'ZZ Test RZ3'); return 1;");
  await sleep(150);
  before = (await mockLog()).length;
  await evaluate("[...document.querySelector('[data-rezdy-row=\"RZ03\"]').querySelectorAll('button')].find((x) => x.textContent.trim() === 'Add').click(); return 1;");
  await waitFor("document.querySelector('[data-rezdy-row=\"RZ03\"]')?.dataset.added", 5000);
  const post = (await since(before, (e) => e.path === "/api/settings/products" && e.method === "POST"))[0];
  check("Add：POST /api/settings/products，带码、Rezdy 名字、Group、Category、Internal name", JSON.stringify(post?.body) === JSON.stringify({ product_code: "RZ03", product_name: "ZZ Test Rezdy Tour 3", internal_name: "ZZ Test RZ3", manifest_id: 1, booking_type: "bus_tour" }), JSON.stringify(post?.body));
  check("Add 成功：行原地写 Added ✓、绿色、不消失", await evaluate("const r = document.querySelector('[data-rezdy-row=\"RZ03\"]'); const bg = getComputedStyle(r).backgroundColor; return r.textContent.includes('Added ✓') && /rgb\\((2[0-4]\\d|1\\d\\d), 2[2-5]\\d, 2[0-4]\\d\\)/.test(bg);"), await evaluate("return getComputedStyle(document.querySelector('[data-rezdy-row=\"RZ03\"]')).backgroundColor;"));
  await waitFor("$prodRow('RZ03')", 5000);
  check("Add 成功：All Products 里出现 RZ03", await evaluate("return !!$prodRow('RZ03');"));
  check("Add 成功：面板还开着", await evaluate(`return !!${PANEL};`));
  await search("RZ0");
  check("Add 之后不重取 Rezdy 列表；换个搜索 RZ03 还写 Added ✓", (await since(before, (e) => e.path === "/api/settings/products/rezdy-catalog")).length === 0 && (await evaluate("return !!document.querySelector('[data-rezdy-row=\"RZ03\"]')?.dataset.added;")));

  // 失败红字
  await search("RZFAIL");
  await evaluate("[...document.querySelector('[data-rezdy-row=\"RZFAIL\"]').querySelectorAll('button')].find((x) => x.textContent.trim() === 'Add').click(); return 1;");
  await waitFor("document.querySelector('[data-rezdy-row=\"RZFAIL\"] [role=alert]')", 5000);
  check("Add 失败：名字下红字 Not added: …（后端 detail），Add 键还在", await evaluate("const r = document.querySelector('[data-rezdy-row=\"RZFAIL\"]'); const a = r.querySelector('[role=alert]'); return a.textContent.trim() === 'Not added: \"RZFAIL\" is already in the list.' && getComputedStyle(a).color === 'rgb(163, 45, 45)' && !r.dataset.added && [...r.querySelectorAll('button')].some((x) => x.textContent.trim() === 'Add');"), await evaluate("return document.querySelector('[data-rezdy-row=\"RZFAIL\"] [role=alert]')?.textContent;"));

  // 503 红框 + Retry（收起再打开 = 重新取）
  await evaluate("document.querySelector('[data-add-product]').click(); return 1;");
  await sleep(150);
  await ctl({ rezdy503: true });
  await openPanel();
  await waitFor("document.querySelector('[data-rezdy-error]')", 8000);
  check("503：红框 Could not load Rezdy products: …（后端 detail）+ Retry，没有手工输入", await evaluate("const e = document.querySelector('[data-rezdy-error]'); return !!e && e.textContent.includes('Could not load Rezdy products: Rezdy is not reachable right now. Try again in a minute.') && [...e.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Retry') && getComputedStyle(e).color === 'rgb(163, 45, 45)' && !document.querySelector('[data-rezdy-row]');"), await evaluate("return document.querySelector('[data-rezdy-error]')?.textContent;"));
  await ctl({ rezdy503: false });
  before = (await mockLog()).length;
  await evaluate("[...document.querySelector('[data-rezdy-error]').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Retry').click(); return 1;");
  await waitFor("document.querySelector('[data-rezdy-row]')", 8000);
  const retry = (await since(before, (e) => e.path === "/api/settings/products/rezdy-catalog")).length;
  check("点 Retry：再拿一次，红框没了、列表出来", retry === 1 && (await evaluate("return !document.querySelector('[data-rezdy-error]') && document.querySelectorAll('[data-rezdy-row]').length > 0;")), retry);

  // 全都在表里
  await evaluate("document.querySelector('[data-add-product]').click(); return 1;");
  await sleep(150);
  await ctl({ rezdyEmpty: true });
  await openPanel();
  await waitFor("document.querySelector('[data-rezdy-empty]')", 8000);
  check("Rezdy 上的都已在表里：Every Rezdy product is already in this list.", await evaluate("return document.querySelector('[data-rezdy-empty]')?.textContent.trim() === 'Every Rezdy product is already in this list.';"), await evaluate("return document.querySelector('[data-rezdy-empty]')?.textContent;"));
  await ctl({ rezdyEmpty: false });

  // 再点键收起
  await evaluate("document.querySelector('[data-add-product]').click(); return 1;");
  await sleep(150);
  check("再点 + Add product：面板收起", await evaluate("return !document.querySelector('[data-add-from-rezdy]') && document.querySelector('[data-add-product]').getAttribute('aria-expanded') === 'false';"));

  // How to use
  check("How to use 写了 Add product 一条（英文原文，含 test / draft 不列出）", await evaluate("return [...document.querySelectorAll('details li')].some((li) => { const t = li.textContent.replace(/\\s+/g, ' '); return t.includes('Add product (button next to Search in All Products): for a product that is on Rezdy but not in this list yet') && t.includes('Rezdy products with “test” or “draft” in the name are not listed.'); });"));
  await evaluate("document.querySelector('[data-add-product]').click(); return 1;");
  await waitFor(PANEL, 5000);
  check("面板说明写 test / draft 产品不列出（d0 12-09 改动）", await evaluate("return document.querySelector('[data-add-from-rezdy]').textContent.replace(/\\s+/g, ' ').includes('Products with “test” or “draft” in the name are not listed.');"));
  await evaluate("document.querySelector('[data-add-product]').click(); return 1;");
  await sleep(150);

  // 手机
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await goto(`${APP}/settings/products`);
  await waitFor("document.querySelector('[data-add-product]')", 15000);
  await h();
  await openPanel();
  await waitFor("document.querySelector('[data-rezdy-row]')", 8000);
  await sleep(300);
  check("手机 390：整页不左右晃", await evaluate("return document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;"), await evaluate("return document.documentElement.scrollWidth + ' / ' + document.documentElement.clientWidth;"));
  check("手机：面板表头藏起、每行变上下排（格子前写列名）", await evaluate("const p = document.querySelector('[data-add-from-rezdy]'); const th = p.querySelector('thead'); const td = p.querySelector('[data-rezdy-row] td[data-l=\"Group\"]'); return (!th || getComputedStyle(th).display === 'none') && getComputedStyle(td).display === 'block' && getComputedStyle(td, '::before').content.includes('Group');"));
  check("手机：说明收进 i（长说明藏起，有 i 键）", await evaluate("const p = document.querySelector('[data-add-from-rezdy]'); const s = [...p.querySelectorAll('span')].find((x) => x.textContent.includes('first order comes in')); return !!s && s.getClientRects().length === 0 && !!p.querySelector('button[aria-label*=\"About adding\"], button[title*=\"About adding\"]');"), await evaluate("return [...document.querySelector('[data-add-from-rezdy]').querySelectorAll('button')].map((b) => (b.getAttribute('aria-label') || b.title || b.textContent)).join('|');"));
  await cdp("Emulation.clearDeviceMetricsOverride");
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
