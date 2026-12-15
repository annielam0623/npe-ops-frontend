// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /tickets-reminder/tracking。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const { halfScreenChecks } = require("./half-screen-checks");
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
    `--user-data-dir=${path.join(__dirname, process.env.CHROME_PROFILE || "chrome-profile")}`,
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
    await halfScreenChecks({ cdp, evaluate, openPage, check, sleep, url: `${APP}/orders`, sel: "table", label: "Order List", fitAt: [1920, 950], narrowAt: [{ width: 760, max: 760 }], scrollAt: [640] });
    await refreshChecks();
    await staffNoteChecks();
    await mirrorChecks();
    await g444Checks();
  } finally {
    ws.close();
    chrome.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}


// ── Orders 检查（拼在 harness-head.js 后面运行） ──
const dialog = "document.querySelector('[role=dialog]')";
async function since(before, filter) {
  return (await mockLog()).slice(before).filter(filter);
}
// 全站下拉（Annie 2026-11-21）：$sel 原生 select 和新 SelectMenu 都认（select-menu-helper.js）。
const SEL = SELECT_HELPERS + `
window.$card = (t) => [...document.querySelectorAll('section')].find(s => s.getAttribute('aria-label') === t);`;

async function run() {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  await goto(`${APP}/orders`);
  await waitFor("document.querySelectorAll('tbody tr').length === 50");
  await helpers();
  await evaluate(SEL);
  let log = await mockLog();
  check("默认 Upcoming：date_field=tour、从今天起", log.some((e) => e.query === `?date_field=tour&date_from=${today}&page=1&page_size=50`), JSON.stringify(log.map((e) => e.query)));
  const rows = await evaluate("return $rows();");
  check("列：类型 / 状态标签，空电话显示邮箱", rows[0][3] === "Bus Tour" && rows[0][4] === "Pending" && rows[2][3] === "Tickets" && rows[2][4] === "WEIRD" && rows[0][1].includes("g1@x"), JSON.stringify(rows[0]));
  check("订单号链接到详情页", (await evaluate("return document.querySelector('tbody a').getAttribute('href');")) === "/orders/CHDZZ1");
  check("分页 / 记录数 / 导出按钮带数量", (await evaluate("return document.body.textContent.includes('Page 1 of 2') && document.body.textContent.includes('70 records') && document.body.textContent.includes('⬇ Export (70)');")));
  let before = (await mockLog()).length;
  await evaluate("$setValue(document.querySelector('main input[type=search],main input[inputmode=search]'), 'CHDZZ7');");
  await sleep(900);
  check("搜索防抖后查、回第 1 页", (await since(before, (e) => e.query.includes("q=CHDZZ7"))).length >= 1);
  before = (await mockLog()).length;
  await evaluate("return $sel(document.querySelector('[aria-label=\"Tour date\"]'), 'all');");
  await sleep(500);
  check("All dates：不带日期", (await since(before, (e) => e.query === "?q=CHDZZ7&page=1&page_size=50")).length >= 1);
  await evaluate("return $sel(document.querySelector('[aria-label=\"Tour date\"]'), 'custom');");
  check("全站下拉：Tour date 选 Custom ⇒ 菜单不关，下面出 From / To 两个日期和蓝色 Apply", await evaluate("const b = document.querySelector('[aria-label=\"Tour date\"]'); const f = document.querySelector('[data-select-footer]'); return b.getAttribute('aria-expanded') === 'true' && !!f && !!f.querySelector('[aria-label=From]') && !!f.querySelector('[aria-label=To]') && getComputedStyle($btn('Apply', f)).backgroundColor === 'rgb(59, 130, 246)';"));
  await evaluate("$btn('Apply', document.querySelector('[data-select-footer]')).click();");
  check("Custom 没填日期按 Apply ⇒ 菜单里红字 Please select both dates.、菜单不关", await waitFor("document.querySelector('[data-select-footer] [role=alert]')?.textContent === 'Please select both dates.' && document.querySelector('[aria-label=\"Tour date\"]').getAttribute('aria-expanded') === 'true'", 3000));
  await evaluate("$setValue(document.querySelector('[aria-label=From]'), '1999-01-01'); $setValue(document.querySelector('[aria-label=To]'), '2000-01-01'); $btn('Apply', document.querySelector('[data-select-footer]')).click();");
  check("Custom 填好按 Apply ⇒ 菜单关上，旁边写 Showing: 1999-01-01 – 2000-01-01", await waitFor("!document.querySelector('[data-select-menu-list]') && document.body.textContent.includes('Showing: 1999-01-01 – 2000-01-01')", 5000));
  await waitFor("document.body.textContent.includes('No orders with a tour date in')");
  check("范围内没有：提示并给 Search all dates", await evaluate("return !!$btn('Search all dates');"));
  await evaluate("$btn('Search all dates').click();");
  await waitFor("document.querySelectorAll('tbody tr').length >= 1 && !document.body.textContent.includes('No orders with')");
  check("Search all dates 生效", true);

  // ── 导出 ──
  await goto(`${APP}/orders`);
  await waitFor("document.querySelectorAll('tbody tr').length === 50");
  await helpers();
  await evaluate(`
    window.__blob = null;
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { window.__blob = b; return orig(b); };
    HTMLAnchorElement.prototype.click = function () { window.__download = this.download; };
  `);
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.startsWith('⬇ Export')).click();");
  await waitFor("!!window.__download");
  const dl = await evaluate("return String(window.__download);");
  check("导出：后端 xlsx，文件名取自响应头", dl === "orders_2026-10-03.xlsx", dl);
  await ctl({ failExport: true });
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.startsWith('⬇ Export')).click();");
  await waitFor("document.body.textContent.includes('Export failed')");
  check("导出失败：说明原因", await evaluate("return document.body.textContent.includes('Internal Server Error');"));
  await ctl({ failExport: false });

  // ── ?q= 进来 ──
  before = (await mockLog()).length;
  await goto(`${APP}/orders?q=CHDZZ12`);
  await waitFor("document.querySelectorAll('tbody tr').length >= 1 && document.querySelector('main input[type=search],main input[inputmode=search]').value === 'CHDZZ12'");
  check("带 ?q= 进来：搜这一单、查全部日期（旧页面不读）", (await since(before, (e) => e.query === "?q=CHDZZ12&page=1&page_size=50")).length >= 1);

  // ── 详情 ──
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor("!!$card('Price')");
  await helpers();
  await evaluate(SEL);
  const body = await evaluate("return document.querySelector('main').textContent;");
  check("详情：多件商品的提示、🔒、代理备注照原样", body.includes("2 products in this order") && body.includes("🔒 Price locked") && body.includes("<b>hi</b>"));
  // 原始数据块（默认收起）里是完整 JSON，同旧页面；只看票务卡。
  const tickets = await evaluate("return $card('Ticket Breakdown').textContent;");
  check("条码默认只显示后 4 位", tickets.includes("••••3456") && !tickets.includes("ABCDEF123456"), tickets);
  await evaluate("$btn('show').click();");
  check("点 show 显示完整条码", (await evaluate("return $card('Ticket Breakdown').textContent;")).includes("ABCDEF123456"));

  // 运营卡
  await evaluate("$btn('Edit', $card('Operations')).click();");
  await evaluate("$setValue($card('Operations').querySelector('input[type=text]'), ''); $setValue([...$card('Operations').querySelectorAll('input[type=number]')][0], '');  $setValue([...$card('Operations').querySelectorAll('input[type=number]')][1], '3');");
  before = (await mockLog()).length;
  await evaluate("$btn('Save', $card('Operations')).click();");
  await waitFor("!$card('Operations').querySelector('input')");
  let patch = (await since(before, (e) => e.method === "PATCH"))[0];
  check("运营卡：空确认号 = 清空（null）、空午餐不改、改了的才传", patch && patch.body.confirmation_no === null && !("lunch_turkey" in patch.body) && patch.body.lunch_veggie === 3 && Object.keys(patch.body).length === 2, JSON.stringify(patch?.body));
  await evaluate("$btn('Edit', $card('Operations')).click();");
  await evaluate("$setValue([...$card('Operations').querySelectorAll('input[type=number]')][0], '-1');");
  await evaluate("$btn('Save', $card('Operations')).click();");
  await waitFor("$card('Operations').querySelector('[role=alert]')");
  check("422：写出字段和原因（旧页面显示 JSON）", (await evaluate("return $card('Operations').querySelector('[role=alert]').textContent;")) === "lunch_turkey: Input should be greater than or equal to 0");
  await evaluate("$btn('Cancel', $card('Operations')).click();");

  // 价格卡
  await evaluate("$btn('Edit', $card('Price')).click();");
  await evaluate("$setValue([...$card('Price').querySelectorAll('input[type=number]')][0], '150'); $setValue([...$card('Price').querySelectorAll('input[type=number]')][2], '');");
  await evaluate("$btn('Save', $card('Price')).click();");
  await waitFor(dialog);
  check("价格保存先确认，写明清空的字段", (await evaluate(`return ${dialog}.textContent;`)).includes("You are also clearing: total_due."));
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${dialog}).click();`);
  await waitFor(`!${dialog}`);
  patch = (await since(before, (e) => e.method === "PATCH"))[0];
  check("价格：只传改了的字段", patch && patch.body.total_amount === 150 && patch.body.total_due === null && Object.keys(patch.body).length === 2, JSON.stringify(patch?.body));
  await waitFor("$card('Price').textContent.includes('USD 150.00')");
  check("保存后重新显示", true);
  await evaluate("$btn('Unlock', $card('Price')).click();");
  await waitFor(dialog);
  before = (await mockLog()).length;
  await evaluate(`$btn('Unlock', ${dialog}).click();`);
  await waitFor("!$card('Price').textContent.includes('Price locked')");
  check("Unlock：POST unlock-price", (await since(before, (e) => e.path.endsWith("/unlock-price"))).length === 1);

  // 只读 / 找不到 / 未登录
  await goto(`${APP}/orders/CHDNEW`);
  await waitFor("!!$card('Price')");
  check("只读的单：红字说明、没有 Edit", (await evaluate("return document.body.textContent.includes('Read-only — this order is stored in the new Rezdy table');")) && !(await evaluate("return [...document.querySelectorAll('button')].some(b => b.textContent === 'Edit');")));
  // Farm out（G40）：转单订单两套上车资料，顺序听后端的 lead_with；没有 farm_out_view 的单照旧。
  await goto(`${APP}/orders/CHDFOP`);
  await waitFor("document.querySelector('[data-farm-out-view]')");
  check("转单订单（通知已发）：合作公司那套在上面、黄色 Answer with this，我方那套在下面；不写合作公司名", await evaluate("const c = document.querySelector('[data-farm-out-view]'); const b = [...c.querySelectorAll('[data-block]')].map(x => x.dataset.block).join(','); const t = c.textContent; return b === 'partner,ours' && t.toLowerCase().includes('answer with this') && t.includes('Bellagio South Tour Lobby') && t.includes('6:40 AM') && t.includes('6:50 AM') && t.includes('Notice sent by Annie') && t.includes('7:50 AM') && t.toLowerCase().includes('our booking (not used on the day)') && t.includes(\"Do not tell the guest the partner's name.\");"));
  await goto(`${APP}/orders/CHDFOO`);
  await waitFor("document.querySelector('[data-farm-out-view]')");
  check("转单订单（还没发通知）：我方那套在上面，合作公司那套写 Use on tour day + 通知还没发", await evaluate("const c = document.querySelector('[data-farm-out-view]'); const b = [...c.querySelectorAll('[data-block]')].map(x => x.dataset.block).join(','); const t = c.textContent; return b === 'ours,partner' && t.toLowerCase().includes('use on tour day') && t.includes('Farm out notice not sent yet') && !t.toLowerCase().includes('answer with this');"));
  await goto(`${APP}/orders/CHDNEW`);
  await waitFor("!!$card('Price')");
  check("没有 farm_out_view 的单：页面里没有转单卡片", await evaluate("return !document.querySelector('[data-farm-out-view]');"));
  await goto(`${APP}/orders/NOPE`);
  await waitFor("document.body.textContent.includes('Order not found.')");
  check("找不到：Order not found.", true);
  // ── partner（ZZ Test Partner）勾了 orders.view / orders.edit / orders.export：只能看（Annie 2026-10-27「合作方只能看manifest和订单，不能改或者选任何功能」）──
  await ctl({ partner: ["orders.view", "orders.edit", "orders.export"] });
  await goto(`${APP}/orders`);
  await waitFor("document.querySelector('table tbody tr')", 60000);
  await sleep(500);
  check("partner 订单列表：照常显示、没有侧栏", await evaluate("return !document.querySelector('[data-no-access]') && !document.querySelector('nav[aria-label=Main]') && !!document.querySelector('[data-partner-topbar]');"));
  check("partner 订单列表：没有 ⬇ Export", await evaluate("return ![...document.querySelectorAll('main button')].some((b) => b.offsetParent !== null && b.textContent.includes('Export'));"));
  check("partner 订单列表：没有 Agent 列（G204 给的 agent_name 是「—」）", await evaluate("const h = [...document.querySelectorAll('main thead th')].map((t) => t.textContent); return !h.includes('Agent') && h.includes('Source') && document.querySelector('main tbody tr').children.length === h.length;"));
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor("!!document.querySelector('section[aria-label=\"Operations\"]')", 60000);
  await helpers();
  await evaluate(SEL);
  await sleep(500);
  check("partner 订单详情：Price / Operations 没有 Edit、Unlock", await evaluate("return ![...document.querySelectorAll('main button')].some((b) => ['Edit', 'Unlock'].includes(b.textContent.trim()));"));
  check("partner 订单详情：没有 Agent & Commission 卡片（N2 B）", await evaluate("return !$card('Agent & Commission') && !document.querySelector('main').textContent.includes('Viator');"));
  check("partner 订单详情：没有 Raw Rezdy、How to use、条码的 show", await evaluate("const t = document.querySelector('main').textContent; return !t.includes('Raw Rezdy') && !t.includes('How to use') && ![...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'show') && t.includes('••••3456');"));
  check("partner 订单详情：没勾 orders.money_view ⇒ 没有 Price 卡（题 8）、没有 Agent 行，页面照常", await evaluate("return !$card('Price') && !!$card('Operations') && ![...$card('Operations').querySelectorAll('dt, th, td, span, div')].some((e) => e.textContent.trim() === 'Agent');"));
  check("partner 订单详情：不写 Read-only 那行（那是给员工的）", await evaluate("return !document.querySelector('main').textContent.includes('Read-only — this order');"));
  await goto(`${APP}/orders/CHDFOP`);
  await waitFor("!!document.querySelector('section[aria-label=\"Price\"]')", 60000);
  await helpers();
  await evaluate(SEL);
  check("partner 订单详情：转单的单也不出 Farm out 卡片", await evaluate("return !document.querySelector('[data-farm-out-view]');"));
  await ctl({ partner: null });

  // ── 员工也按勾（Annie 2026-10-30 置顶 10c）：没勾 orders.edit 没有 Edit / Unlock，也不写 Read-only 那行；Super Admin 全有 ──
  for (const [label, opts, canEdit] of [
    ["员工只勾 orders.view", { staffPerms: ["orders.view", "orders.money_view"] }, false],
    ["员工勾 orders.edit", { staffPerms: ["orders.view", "orders.edit", "orders.money_view"] }, true],
    ["Super Admin（一项都没勾）", { staffPerms: null, superAdmin: true }, true],
  ]) {
    await ctl({ staffPerms: null, superAdmin: false, ...opts });
    await goto(`${APP}/orders/CHDTESTORDER1`);
    await waitFor("!!document.querySelector('section[aria-label=\"Price\"]')", 60000);
    await helpers();
    await sleep(500);
    const st = await evaluate("return { edit: [...document.querySelectorAll('main button')].some((b) => ['Edit', 'Unlock'].includes(b.textContent.trim())), readOnlyLine: document.querySelector('main').textContent.includes('Read-only — this order') };");
    check(`${label}：订单详情 ${canEdit ? "有" : "没有"} Edit / Unlock，不写 Read-only 那行`, st.edit === canEdit && !st.readOnlyLine, JSON.stringify(st));
  }
  await ctl({ staffPerms: null, superAdmin: false });

  // ── 题 8：没勾 See prices, agent & commission（orders.money_view）⇒ 价格 / 代理商整栏整块不出；勾了 / Super Admin 照旧 ──
  // keepMoney = 模拟旧后端照样给数据：前端也要自己藏。
  for (const [label, opts, see] of [
    ["员工没勾 orders.money_view（新后端，price = null）", { staffPerms: ["orders.view", "orders.edit"] }, false],
    ["员工没勾 orders.money_view（旧后端照样给）", { staffPerms: ["orders.view", "orders.edit"], keepMoney: true }, false],
    ["员工勾了 orders.money_view", { staffPerms: ["orders.view", "orders.edit", "orders.money_view"] }, true],
    ["Super Admin（一项都没勾）", { staffPerms: null, superAdmin: true }, true],
  ]) {
    await ctl({ staffPerms: null, superAdmin: false, keepMoney: false, ...opts });
    await goto(`${APP}/orders`);
    await waitFor("document.querySelector('main table tbody tr')", 60000);
    await sleep(500);
    const list = await evaluate("const h = [...document.querySelectorAll('main thead th')].map((t) => t.textContent.trim()); return { agent: h.includes('Agent'), viator: document.querySelector('main tbody').textContent.includes('Viator'), cells: document.querySelector('main tbody tr').children.length, heads: h.length };");
    check(`${label}：订单列表 ${see ? "有" : "没有"} Agent 列，每行格数 = 表头数`, list.agent === see && list.viator === see && list.cells === list.heads, JSON.stringify(list));
    // 置顶 75（定 B）：能看 agent 的人搜索框提示字带 agent ref、How to use 多一句；没权限的人都不提。
    const ph = await evaluate("const i = document.querySelector('main input[type=search]'); const t = [...document.querySelectorAll('details')].find((d) => d.textContent.includes('How to use — Orders'))?.textContent ?? ''; return { ph: i.placeholder, how: t.includes('you can also search by the agent reference'), code: t.includes('Search by order #, name, email, phone, product or product code (part of a code is enough, like PHSU5Q).') };");
    check(`${label}：搜索框提示字 / How to use ${see ? "提" : "不提"} agent ref`, see ? ph.ph === "Search order#, name, email, phone, product, product code, agent ref..." && ph.how && ph.code : ph.ph === "Search order#, name, email, phone, product, product code..." && !ph.how && ph.code, JSON.stringify(ph));
    if (see) {
      await evaluate("const i = document.querySelector('main input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'TA-55001'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1;");
      const hit = await waitFor("document.querySelector('main [data-matched-agent-ref]')", 20000);
      check(`${label}：按 agent ref 搜到的单，单号下面写 Matched by agent reference: TA-55001`, hit && (await evaluate("return document.querySelector('main [data-matched-agent-ref]').textContent === 'Matched by agent reference: TA-55001';")));
    }
    await goto(`${APP}/orders/CHDTESTORDER1`);
    await waitFor("!!document.querySelector('section[aria-label=\"Operations\"]')", 60000);
    await helpers();
    await evaluate(SEL);
    await sleep(500);
    const d = await evaluate("const t = document.querySelector('main').textContent; return { price: !!$card('Price'), agentCard: !!$card('Agent & Commission'), agentRow: [...$card('Operations').querySelectorAll('span')].some((e) => e.textContent.trim() === 'Agent'), ticketPrice: t.includes('$99.75'), raw: t.includes('Raw Rezdy'), howPrice: t.includes('Change the price') };");
    const all = see ? Object.values(d).every(Boolean) : !Object.values(d).some(Boolean);
    check(`${label}：订单详情 ${see ? "有" : "没有"} Price 卡 / Agent & Commission / Agent 行 / 票价 / Raw Rezdy / How to use 价格那条`, all, JSON.stringify(d));
  }
  await ctl({ staffPerms: null, superAdmin: false, keepMoney: false });
  // ── 置顶 51 B：Order details 整页顶上「Main manifest:」——有 manifest_links 才出；partner 不出 ──
  await ctl({ mlinks: true, partner: null, staffPerms: null });
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor("document.querySelector('[data-open-in-manifest]')", 60000);
  check("Order details 整页：白键 Open in Main manifest →，网址带 row", await evaluate("const a = document.querySelector('[data-open-in-manifest]'); const u = new URL(a.href); return a.textContent.trim() === 'Open in Main manifest →' && u.pathname === '/manifests' && u.searchParams.get('row') === 'CHDTESTORDER1|PBZ|2026-10-03';"));
  await ctl({ mlinks: false });
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor("!!document.querySelector('main h1')", 60000);
  await sleep(500);
  check("旧后端：整页没有 Main manifest 那一行", await evaluate("return !document.querySelector('[data-manifest-links]');"));

  // ── No show 改方向（Annie 2026-11-17「动手」，N3 A / N8 A）：订单页 Day of tour 卡，只看，放 Operations 后面 ──
  await ctl({ dayOfTour: "legs", partner: null, staffPerms: null });
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor("document.querySelector('[data-day-of-tour]')", 60000);
  check("Day of tour 卡紧跟 Operations 卡", await evaluate("const t = [...document.querySelectorAll('section[aria-label]')].map((s) => s.getAttribute('aria-label')); return t.indexOf('Day of tour') === t.indexOf('Operations') + 1;"), await evaluate("return [...document.querySelectorAll('section[aria-label]')].map((s) => s.getAttribute('aria-label')).join(',');"));
  check("按团期 + leg 分段，新的在前：Mon, Oct 5, 2026 · Outbound / · Return / Sat, Oct 3, 2026 · Outbound + Old tour date", await evaluate("const l = [...document.querySelectorAll('[data-day-of-tour-leg]')]; return l.map((x) => x.dataset.dayOfTourLeg).join(',') === '2026-10-05|,2026-10-05|return,2026-10-03|' && l[0].textContent.includes('Mon, Oct 5, 2026 · Outbound') && !l[0].querySelector('[data-old-tour-date]') && l[2].querySelector('[data-old-tour-date]')?.textContent === 'Old tour date';"), await evaluate("return [...document.querySelectorAll('[data-day-of-tour-leg]')].map((x) => x.textContent).join(' | ');"));
  check("回程那条：小标签「Return」（同 Old tour date 的写法），去程没有", await evaluate("const l = [...document.querySelectorAll('[data-day-of-tour-leg]')]; const t = l[1].querySelector('[data-return-leg]'); return !!t && t.textContent === 'Return' && getComputedStyle(t).borderTopLeftRadius === '4px' && !l[0].querySelector('[data-return-leg]') && !l[2].querySelector('[data-return-leg]') && !l[1].textContent.includes('Outbound');"));
  check("第一段：Relay Picked up · by Mike (relay) · 2101 · 6:58 AM；Bus Boarded（绿）· changed by Lizzie (staff) · 9:15 AM + 灰字 Original: No show · by Joe (guide) · Bus A (3001) · 7:12 AM", await evaluate("const t = document.querySelector('[data-day-of-tour-leg=\"2026-10-05|\"]').textContent; return t.includes('Picked upby Mike (relay) · 2101 · 6:58 AM') && t.includes('Boardedchanged by Lizzie (staff) · 9:15 AM') && t.includes('Original: No show · by Joe (guide) · Bus A (3001) · 7:12 AM');"), await evaluate("return document.querySelector('[data-day-of-tour-leg=\"2026-10-05|\"]').textContent;"));
  check("回程没标：Relay「—」、Bus「Not marked」；旧团期短信链接进来：by the relay driver (text link)", await evaluate("const r = document.querySelector('[data-day-of-tour-leg=\"2026-10-05|return\"]').textContent; const o = document.querySelector('[data-day-of-tour-leg=\"2026-10-03|\"]').textContent; return r.includes('Relay—') && r.includes('BusNot marked') && o.includes('by the relay driver (text link) · 2104 · 6:50 AM');"));
  check("只看：卡里没有输入框 / 下拉 / 按钮；右上「Open in Morning Tracking →」链到 /morning-pickup/tracking?date=2026-10-05&q=单号", await evaluate("const c = document.querySelector('section[aria-label=\"Day of tour\"]'); const a = c.querySelector('[data-day-of-tour-open]'); const u = new URL(a.href); return !c.querySelector('input,select,button') && a.textContent.trim() === 'Open in Morning Tracking →' && u.pathname === '/morning-pickup/tracking' && u.searchParams.get('date') === '2026-10-05' && u.searchParams.get('q') === 'CHDTESTORDER1';"));
  await ctl({ dayOfTour: "empty" });
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor("document.querySelector('[data-day-of-tour]')", 60000);
  check("带了 day_of_tour 但没有标记：卡照样在，写 No relay or bus marks yet.", await evaluate("return document.querySelector('[data-day-of-tour]').textContent.trim() === 'No relay or bus marks yet.';"));
  await ctl({ dayOfTour: "legs", partner: ["orders.view"] });
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor("!!document.querySelector('main h1')", 60000);
  await sleep(500);
  check("partner：不出 Day of tour 卡", await evaluate("return !document.querySelector('[data-day-of-tour]');"));
  await ctl({ dayOfTour: null, partner: null });
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor("!!document.querySelector('main h1')", 60000);
  await sleep(500);
  check("旧后端（没有 day_of_tour）：不出 Day of tour 卡", await evaluate("return !document.querySelector('[data-day-of-tour]');"));

  await ctl({ fail401: true });
  await goto(`${APP}/orders`);
  await waitFor("location.pathname === '/auth/login'");
  check("未登录跳旧后台登录页", (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=`));
  await ctl({ fail401: false });
}

// ── 置顶 111：Order 详情页「Refresh from Rezdy」（后端 3e 形状，mock）──
async function refreshChecks() {
  const btn = "document.querySelector('[data-order-refresh]')";
  const card = "document.querySelector('[data-order-refresh-result]')";
  const openDetail = async (id) => {
    await goto(`${APP}/orders/${id}`);
    await waitFor("document.querySelector('h1')?.textContent.startsWith('CHD')", 20000);
    await sleep(300);
    await helpers();
  };
  await ctl({ partner: null, staffPerms: null, superAdmin: false, refresh: "updated", refreshDelay: 0 });

  // 旧表的单（editable = true）不出键
  await openDetail("CHDTESTORDER1");
  check("Refresh：旧表的单（能编辑）不出 Refresh from Rezdy 键", !(await evaluate(`return !!${btn};`)));

  // 新 Rezdy 表的单出键（权限总开关关着 = 照旧都有）
  await openDetail("CHDNEW");
  const b = await evaluate(`const b = ${btn}; const h = b?.closest('header'); return b ? { text: b.textContent, bg: getComputedStyle(b).backgroundColor, inHead: !!h && h.querySelector('h1').textContent === 'CHDNEW', last: h?.lastElementChild === b || h?.lastElementChild === b.parentElement && b.parentElement.lastElementChild === b } : null;`);
  check("Refresh：新 Rezdy 表的单 ⇒ 订单号那一行最右边琥珀黄「Refresh from Rezdy」（Annie 2026-11-19「把refresh键换成黄色的吧」）", b && b.text === "Refresh from Rezdy" && b.bg === "rgb(245, 158, 11)" && b.inHead && b.last, JSON.stringify(b));
  check("Refresh：How to use 多一句（原文）", await evaluate("return document.body.textContent.includes(\"Refresh from Rezdy (the yellow button next to the order number): gets this order from Rezdy again and updates Order List right away.\");"));
  check("Refresh：按之前没有结果卡", !(await evaluate(`return !!${card};`)));

  // updated：不弹确认，Refreshing…，绿字 + 表，静默重读
  await ctl({ refreshDelay: 800 });
  let n0 = (await mockLog()).length;
  await evaluate(`${btn}.click();`);
  check("Refresh：点了不弹确认，键马上变灰「Refreshing…」", await waitFor(`${btn}.disabled && ${btn}.textContent === 'Refreshing…' && !document.querySelector('[role=dialog]')`, 3000));
  await waitFor(`!!${card}`, 8000);
  const post = (await mockLog()).slice(n0).filter((e) => e.method === "POST" && e.path === "/api/operations/orders/CHDNEW/refresh-from-rezdy");
  check("Refresh：POST /api/operations/orders/CHDNEW/refresh-from-rezdy 一次", post.length === 1, JSON.stringify(post));
  const r = await evaluate(`const c = ${card}; return { msg: c.querySelector('[data-order-refresh-message]')?.textContent, color: getComputedStyle(c.querySelector('[data-order-refresh-message]')).color, rows: [...c.querySelectorAll('[data-order-refresh-change]')].map((tr) => [...tr.children].map((td) => td.textContent)), strike: getComputedStyle(c.querySelector('[data-order-refresh-change] td:nth-child(2)')).textDecorationLine };`);
  check("Refresh：updated ⇒ 绿字原话「Updated from Rezdy: 2 field(s) changed.」", r.msg === "Updated from Rezdy: 2 field(s) changed." && r.color === "rgb(21, 128, 61)", JSON.stringify(r));
  check("Refresh：改了什么列成表 Field / Before → After，空的写 empty，Before 划掉", JSON.stringify(r.rows) === JSON.stringify([["Phone", "+1555", "→", "+15550109999"], ["Pickup time (P0ABCD)", "empty", "→", "5:45 AM"]]) && r.strike === "line-through", JSON.stringify(r));
  check("Refresh：成功后静默重读 ⇒ Guest 卡电话已是新值、Activity 多一条 Refreshed from Rezdy、不闪 Loading", await waitFor("document.body.textContent.includes('+15550109999') && document.body.textContent.includes(\"Refreshed from Rezdy — Phone: '+1555' → '+15550109999'\") && !document.body.textContent.includes('Loading…')", 8000));
  check("Refresh：重读后结果卡还在、键恢复", await evaluate(`return !!${card} && !${btn}.disabled && ${btn}.textContent === 'Refresh from Rezdy';`));
  await ctl({ refreshDelay: 0 });

  // 其他结果
  const press = async (kind) => {
    await ctl({ refresh: kind });
    const before = await evaluate(`return ${card}?.textContent ?? '';`);
    await evaluate(`${btn}.click();`);
    await waitFor(`${card} && ${card}.textContent !== ${JSON.stringify(before)} && !${btn}.disabled`, 8000);
    await sleep(200);
  };
  await press("same");
  check("Refresh：没变化 ⇒ 绿字「Already up to date with Rezdy. Nothing changed.」，没有表", await evaluate(`const c = ${card}; return c.querySelector('[data-order-refresh-message]').textContent === 'Already up to date with Rezdy. Nothing changed.' && !c.querySelector('[data-order-refresh-changes]');`));
  await press("kept");
  const k = await evaluate(`const c = ${card}; return { msg: c.querySelector('[data-order-refresh-message]').textContent, kept: [...c.querySelectorAll('[data-order-refresh-kept]')].map((e) => [e.textContent, getComputedStyle(e).backgroundColor]) };`);
  check("Refresh：kept ⇒ 绿字只写前半句，「Rezdy has no phone…kept the existing one.」单独一行黄框，不重复", k.msg === "Updated from Rezdy: 1 field(s) changed." && k.kept.length === 1 && k.kept[0][0] === "Rezdy has no phone for this order — kept the existing one." && k.kept[0][1] === "rgb(255, 248, 225)", JSON.stringify(k));
  await press("not_applied");
  check("Refresh：not_applied ⇒ 黄框原话，没有绿字", await evaluate(`const c = ${card}; const e = c.querySelector('[data-order-refresh-not-applied]'); return !!e && e.textContent === 'Rezdy sent this order without its details (status PROCESSING). Nothing was changed.' && getComputedStyle(e).backgroundColor === 'rgb(255, 248, 225)' && !c.querySelector('[data-order-refresh-message]');`));
  for (const [kind, text] of [
    ["404", "Order not found in Rezdy. Nothing was changed."],
    ["409busy", "A refresh for this order is already running. Please wait a moment."],
    ["502", "Could not reach Rezdy. Nothing was changed. Please try again in a minute."],
    ["503", "Refresh from Rezdy is not available right now. Nothing was changed."],
    ["500", "Could not save the update from Rezdy. Nothing was changed."],
  ]) {
    await press(kind);
    check(`Refresh：${kind} ⇒ 红字原话「${text}」，键恢复可按`, await evaluate(`const e = ${card}.querySelector('[data-order-refresh-error]'); return !!e && e.textContent === ${JSON.stringify(text)} && getComputedStyle(e).color === 'rgb(179, 38, 30)' && !${btn}.disabled;`));
  }
  await press("cancelled");
  check("Refresh：Rezdy 已取消 ⇒ 绿字原话 + Status CONFIRMED → CANCELLED", await evaluate(`const c = ${card}; return c.querySelector('[data-order-refresh-message]').textContent === 'This order is CANCELLED in Rezdy. Order List now shows it as cancelled.' && c.querySelector('[data-order-refresh-change=Status]')?.textContent.includes('CANCELLED');`));

  // 401 ⇒ 跳登录
  await ctl({ refresh: "updated" });
  await openDetail("CHDNEW");
  await ctl({ fail401: true });
  await evaluate(`${btn}.click();`);
  check("Refresh：没登录（401）⇒ 跳旧后台登录页", await waitFor("location.pathname === '/auth/login'", 8000));
  await ctl({ fail401: false });

  // 权限总开关开着：没勾 orders.edit 不出键；勾了出
  await ctl({ staffPerms: ["orders.view"] });
  await openDetail("CHDNEW");
  check("Refresh：权限开着、没勾 orders.edit ⇒ 不出键", !(await evaluate(`return !!${btn};`)));
  await ctl({ staffPerms: ["orders.view", "orders.edit"] });
  await openDetail("CHDNEW");
  check("Refresh：勾了 orders.edit ⇒ 出键", await evaluate(`return !!${btn};`));
  // partner 不出
  await ctl({ staffPerms: null, partner: ["orders.view", "orders.edit"] });
  await openDetail("CHDNEW");
  check("Refresh：partner ⇒ 不出键", !(await evaluate(`return !!${btn};`)));
  await ctl({ partner: null, staffPerms: null, refresh: "updated" });

  // ── G280（Annie「tripguru的动手」；「TripGuru的订单和Rezdy的订单是一个级别的，怎么处理Rezdy就怎么处理TripGuru的」）──
  // Order List：Source 留原位（Agent 后、Created 前），写 Rezdy / TripGuru；表头 Status；TripGuru 小写状态同 Rezdy 标签。
  await ctl({ tripguru: true });
  await goto(`${APP}/orders`);
  await waitFor("document.body.textContent.includes('NPE-ZZ1001')", 30000);
  const heads = await evaluate("return [...document.querySelectorAll('thead th')].map(t => t.textContent.trim());");
  check("G280 表头：Rezdy Status 改 Status；Source 留原位（Agent 后、Created 前）", heads.includes("Status") && !heads.includes("Rezdy Status") && heads.indexOf("Source") === heads.indexOf("Created") - 1 && heads.indexOf("Source") === heads.indexOf("Agent") + 1, JSON.stringify(heads));
  const rowText = (o) => `[...document.querySelectorAll('tbody tr')].find(tr => tr.textContent.includes('${o}'))`;
  const cellOf = (o, h) => `(() => { const i = [...document.querySelectorAll('thead th')].findIndex(t => t.textContent.trim() === '${h}'); return ${rowText(o)}.children[i].textContent.trim(); })()`;
  check("G280 Source：TripGuru 单写 TripGuru、Rezdy 单写 Rezdy（不再是小写 rezdy）", (await evaluate(`return ${cellOf("NPE-ZZ1001", "Source")};`)) === "TripGuru" && (await evaluate(`return ${cellOf("CHDZZ1", "Source")};`)) === "Rezdy");
  check("G280 TripGuru 状态首字母大写、同 Rezdy 标签：confirmed ⇒ Confirmed、pending ⇒ Pending", (await evaluate(`return ${cellOf("NPE-ZZ1001", "Status")};`)) === "Confirmed" && (await evaluate(`return ${cellOf("NPE-ZZ1002", "Status")};`)) === "Pending");
  check("G280 How to use 加了 Source 那句（原文）", await evaluate("return document.body.textContent.includes('The Source column shows where an order came from: Rezdy or TripGuru. TripGuru orders open read-only. Pickup time, pickup location and agent are blank for TripGuru orders for now.');"));
  // ── Order List Source 筛选（Annie 2026-11-21「全部同意推荐，动手」，preview Pg75scdcQoVKohB775PpXe 题 1 A / 题 2 A）──
  const srcSel = "document.querySelector('[data-select-menu][aria-label=\"Source\"]')";
  const tdSel = "document.querySelector('[data-select-menu][aria-label=\"Tour date\"]')";
  await evaluate(SEL);
  check("Source：在 Tour date 后面，「Source · All ▾」，选项 All / Rezdy / TripGuru，默认 All", await evaluate(`const s = ${srcSel}; const td = ${tdSel}; const o = await $selOptions(s); return !!s && $selValue(s) === '' && o.map((x) => x.label).join('|') === 'All|Rezdy|TripGuru' && s.textContent.replace(/\\s+/g, '') === 'Source·All▾' && td.nextElementSibling === s;`), await evaluate(`const s = ${srcSel}; return JSON.stringify({ t: s.textContent, v: $selValue(s), next: ${tdSel}.nextElementSibling === s });`));
  check("Source All：两种单都有，请求不带 source", (await evaluate("return document.body.textContent.includes('NPE-ZZ1001') && document.body.textContent.includes('CHDZZ1');")) && (await mockLog()).filter((e) => e.path === "/api/operations/orders").every((e) => !e.query.includes("source=")));
  await evaluate(SEL);
  let sb = (await mockLog()).length;
  await evaluate(`return $sel(${srcSel}, 'tripguru');`);
  await waitFor("!document.body.textContent.includes('CHDZZ1') && document.body.textContent.includes('NPE-ZZ1001')", 15000);
  let sreq = await since(sb, (e) => e.path === "/api/operations/orders");
  check("Source TripGuru：选了马上查（不用 Save），请求带 source=tripguru、回第 1 页；只剩 TripGuru 单，条数和 Export 跟着变", sreq.length >= 1 && sreq.every((e) => e.query.includes("source=tripguru") && e.query.includes("page=1")) && (await evaluate("const t = document.body.textContent; return t.includes('2 records') && t.includes('⬇ Export (2)') && !t.includes('CHDZZ1');")), JSON.stringify(sreq.map((e) => e.query)));
  sb = (await mockLog()).length;
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.startsWith('⬇ Export')).click();");
  await waitFor("!document.body.textContent.includes('Preparing...')");
  const sexp = await since(sb, (e) => e.path === "/api/operations/orders/export");
  check("Source TripGuru：⬇ Export 也带 source=tripguru", sexp.length === 1 && sexp[0].query.includes("source=tripguru"), JSON.stringify(sexp.map((e) => e.query)));
  await evaluate(`return $sel(${srcSel}, 'rezdy');`);
  await waitFor("document.body.textContent.includes('CHDZZ1') && !document.body.textContent.includes('NPE-ZZ1001')", 15000);
  check("Source Rezdy：只剩 Rezdy 单（含旧表的单）", await evaluate("return !document.body.textContent.includes('NPE-ZZ1002') && document.body.textContent.includes('70 records');"), await evaluate("return document.querySelector('main').textContent.slice(0, 300);"));
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Clear').click();");
  await waitFor(`$selValue(${srcSel}) === '' && document.body.textContent.includes('NPE-ZZ1001')`, 15000);
  check("题 1 A：Clear 把 Source 放回 All", await evaluate(`return $selValue(${srcSel}) === '' && $selValue(${tdSel}) === 'upcoming';`));
  await evaluate(`return $sel(${srcSel}, 'tripguru');`);
  await waitFor("!document.body.textContent.includes('CHDZZ1')", 15000);
  await goto(`${APP}/orders`);
  await waitFor("document.body.textContent.includes('NPE-ZZ1001')", 30000);
  await evaluate(SEL);
  check("题 2 A：不记，重开页面回到 All", await evaluate(`return $selValue(${srcSel}) === '' && document.body.textContent.includes('CHDZZ1');`));
  check("How to use 加了 Source 筛选那句（原文），在 Tour date 那句后面", await evaluate("const lis = [...[...document.querySelectorAll('details')].find((d) => d.textContent.includes('How to use — Orders')).querySelectorAll('li')].map((l) => l.textContent.trim()); const i = lis.indexOf('Use Source to show only Rezdy orders or only TripGuru orders; All shows both. The list, the record count and ⬇ Export all follow it. Clear sets it back to All.'); return i > 0 && lis[i - 1].startsWith('Click 📅 Tour date');"));
  // ── 全站下拉 SelectMenu（Annie 2026-11-21「第二题，那就把整个框撑开适应文字，要漂亮一些。其他全部同意推荐，动手」，preview NBeBrZJELNg1Y8vJcb5pxa v2）──
  await evaluate(`${tdSel}.click();`);
  await waitFor("document.querySelector('[data-select-menu-list]')", 3000);
  const geo = await evaluate(`const b = ${tdSel}.getBoundingClientRect(); const m = document.querySelector('[data-select-menu-list]').getBoundingClientRect(); return { dx: Math.round(m.left - b.left), dy: Math.round(m.top - b.bottom), mw: m.width, bw: b.width };`);
  check("下拉：菜单从按钮正下方 4px 展开、左对齐、不比按钮窄", geo.dx === 0 && geo.dy === 4 && geo.mw >= geo.bw - 0.5, JSON.stringify(geo));
  const look = await evaluate(`const m = document.querySelector('[data-select-menu-list]'); const on = m.querySelector('[role=option][aria-selected=true]'); const cs = getComputedStyle(on); const lefts = [...m.querySelectorAll('[role=option]')].map((o) => Math.round(o.querySelector('span').getBoundingClientRect().left)); return { ck: !m.textContent.includes('✓'), bg: cs.backgroundColor, fw: cs.fontWeight, fs: getComputedStyle(m).fontSize, menuBg: getComputedStyle(m).backgroundColor, others: new Set(lefts).size === 1 };`);
  check("下拉：电脑每行 28px 高（Annie「行间距别做那么宽」）", (await evaluate("return Math.round(document.querySelector('[data-select-menu-list] [role=option]').getBoundingClientRect().height);")) === 28, await evaluate("return document.querySelector('[data-select-menu-list] [role=option]').getBoundingClientRect().height;"));
  check("下拉：选中项只加粗，不打 ✓、没有蓝底；各项文字左边对齐；菜单白底 13px", look.ck && look.others && !/rgb\(\s*(30|0|59|37), (111|120|130|99|102)/.test(look.bg) && Number(look.fw) >= 600 && look.fs === "13px" && look.menuBg === "rgb(255, 255, 255)", JSON.stringify(look));
  await evaluate("const o = [...document.querySelectorAll('[data-select-menu-list] [role=option]')].find((x) => x.dataset.value === 'today'); o.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); o.dispatchEvent(new MouseEvent('mouseenter'));");
  check("下拉：鼠标停留的那项浅灰底 #f1f2f4", await waitFor("getComputedStyle([...document.querySelectorAll('[data-select-menu-list] [role=option]')].find((x) => x.dataset.value === 'today')).backgroundColor === 'rgb(241, 242, 244)'", 2000));
  const key = (k) => `${tdSel}.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', bubbles: true }));`;
  await evaluate(key("Escape"));
  check("下拉：Esc 关菜单", await waitFor(`!document.querySelector('[data-select-menu-list]') && ${tdSel}.getAttribute('aria-expanded') === 'false'`, 2000));
  sb = (await mockLog()).length;
  await evaluate(`${tdSel}.focus(); ${key("ArrowDown")}`);
  await waitFor("document.querySelector('[data-select-menu-list]')", 2000);
  await evaluate(key("ArrowDown"));
  await sleep(100);
  await evaluate(key("Enter"));
  check("下拉：键盘 ↓ 打开、↓ 移一项、Enter 选中（Upcoming → Today）并关上", await waitFor(`$selValue(${tdSel}) === 'today' && !document.querySelector('[data-select-menu-list]')`, 3000), await evaluate(`return $selValue(${tdSel});`));
  await evaluate(`return $sel(${tdSel}, 'upcoming');`);
  await evaluate(`${srcSel}.click();`);
  await waitFor("document.querySelector('[data-select-menu-list]')", 3000);
  await evaluate("document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));");
  check("下拉：点菜单外面关上", await waitFor("!document.querySelector('[data-select-menu-list]')", 2000));
  check("下拉：合起来的按钮字体统一 13px、跟页面同一字体", await evaluate(`const b = getComputedStyle(${srcSel}); return b.fontSize === '13px' && b.fontFamily === getComputedStyle(document.body).fontFamily;`), await evaluate(`const b = getComputedStyle(${srcSel}); return b.fontSize + ' ' + b.fontFamily;`));
  // night 主题：深底白字
  await evaluate("document.documentElement.setAttribute('data-theme', 'night');");
  await evaluate(`${srcSel}.click();`);
  await waitFor("document.querySelector('[data-select-menu-list]')", 3000);
  check("下拉 night 主题：菜单深底 #0f1c2d", await evaluate("return getComputedStyle(document.querySelector('[data-select-menu-list]')).backgroundColor === 'rgb(15, 28, 45)';"), await evaluate("return getComputedStyle(document.querySelector('[data-select-menu-list]')).backgroundColor;"));
  await evaluate(`${srcSel}.click();`);
  await evaluate("document.documentElement.removeAttribute('data-theme');");
  // 手机：菜单不出屏幕（离边 16px）
  await cdp("Emulation.setDeviceMetricsOverride", { width: 375, height: 760, deviceScaleFactor: 2, mobile: true });
  await sleep(400);
  await evaluate(`${srcSel}.scrollIntoView(); ${srcSel}.click();`);
  await waitFor("document.querySelector('[data-select-menu-list]')", 3000);
  const ph = await evaluate("const m = document.querySelector('[data-select-menu-list]').getBoundingClientRect(); const o = document.querySelector('[data-select-menu-list] [role=option]').getBoundingClientRect(); return { l: m.left, r: m.right, vw: document.documentElement.clientWidth, h: o.height };");
  check("下拉 手机：菜单在屏幕里（左右离边 ≥ 16px），每行 32px 高", ph.l >= 15.5 && ph.r <= ph.vw - 15.5 && Math.round(ph.h) === 32, JSON.stringify(ph));
  await evaluate(`${srcSel}.click();`);
  await cdp("Emulation.clearDeviceMetricsOverride");
  // 详情
  await goto(`${APP}/orders/NPE-ZZ1001`);
  await waitFor("document.querySelector('[data-tripguru-items]')", 30000);
  check("G280 详情：订单号旁 Confirmed + TripGuru；只读红字「Read-only — this order comes from TripGuru…」；没有 Edit", await evaluate("const t = document.querySelector('main').textContent; return t.includes('Confirmed') && t.includes('TripGuru') && t.includes('Read-only — this order comes from TripGuru. Confirmation #, lunch counts and price cannot be edited here.') && ![...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Edit');"));
  check("G280 详情：不出 Refresh from Rezdy、不出 Agent & Commission", await evaluate(`return !${btn} && !document.querySelector('main').textContent.includes('Agent & Commission');`));
  check("G280 详情 Items：产品、Option Standard、Date、Time 7:30 AM – 6:00 PM、Adult 2、booking field 键值", await evaluate("const t = document.querySelector('[data-tripguru-items]').innerText.replace(/\\n+/g, ' | '); return t.includes('Grand Canyon West Rim Bus Tour') && t.includes('Standard') && t.includes('2026-11-12') && t.includes('7:30 AM – 6:00 PM') && t.includes('Adult') && t.includes('ZZ Test Hotel');"), await evaluate("return document.querySelector('[data-tripguru-items]')?.innerText;"));
  check("G280 详情：Internal note (TripGuru) 卡写快照里的 supplier.internalNote；How to use 加了 TripGuru 那句", await evaluate("return document.querySelector('[data-tripguru-internal-note]')?.textContent.includes('window seat') && document.body.textContent.includes('Orders from TripGuru open read-only.');"));
  check("G280 详情：底部 Raw TripGuru items / order（不写 Raw Rezdy）", await evaluate("const t = [...document.querySelectorAll('main details > summary')].map(x => x.textContent.trim().toUpperCase()); return t.includes('RAW TRIPGURU ITEMS') && t.includes('RAW TRIPGURU ORDER') && !t.some(x => x.startsWith('RAW REZDY'));"), await evaluate("return [...document.querySelectorAll('main details > summary')].map(x => x.textContent.trim()).join(' | ');"));
  await goto(`${APP}/orders/NPE-ZZ1002`);
  await waitFor("document.querySelector('[data-tripguru-items]')", 30000);
  check("G280 详情：没有内部备注（null）⇒ 不出 Internal note 卡", await evaluate("return !document.querySelector('[data-tripguru-internal-note]') && ![...document.querySelectorAll('main h2, main h3, main [class*=uppercase]')].some(x => x.textContent.trim().toUpperCase() === 'INTERNAL NOTE (TRIPGURU)');"));
  await tgOrderFields();
  // 同 Rezdy 规矩：没勾 See prices 看不到价格；partner 看不到内部备注
  await ctl({ staffPerms: ["orders.view"] });
  await goto(`${APP}/orders/NPE-ZZ1001`);
  await waitFor("document.querySelector('[data-tripguru-items]')", 30000);
  check("G280 同 Rezdy：没勾 orders.money_view ⇒ 不出 Price 卡、不出 Raw TripGuru", await evaluate("const t = document.querySelector('main').textContent.toUpperCase(); return !t.includes('USD 258') && !t.includes('RAW TRIPGURU');"));
  await ctl({ staffPerms: null, partner: ["orders.view"] });
  await goto(`${APP}/orders/NPE-ZZ1001`);
  await waitFor("document.querySelector('[data-tripguru-items]')", 30000);
  check("G280 partner：不出 Internal note（只给员工）", await evaluate("return !document.querySelector('[data-tripguru-internal-note]');"));
  await ctl({ partner: null, staffPerms: null });
  await g405Details();
  await ctl({ partner: null, staffPerms: null, tgBlock: false });
  await tgPackFull(cellOf);
  await ctl({ partner: null, staffPerms: null, tripguru: false, tgBlock: false, countedAs: null, mirror: false, sn: false, refileFail: false });
  await g405OrderPage();
  await ctl({ partner: null, staffPerms: null, tripguru: false, g405: false });
  await g297();
}

// ── tg-order-fields（后端 355d177e，Annie 2026-12-02 TG 4 题「都按推荐，动手」）──
async function tgOrderFields() {
  const price = "const c = $card('Price'); return { sale: c.querySelector('[data-order-sale-price]')?.textContent, com: c.querySelector('[data-order-commission]')?.textContent, rec: c.querySelector('[data-order-receivable]')?.textContent, total: [...c.querySelectorAll('span')].some(s => s.textContent.trim() === 'Total'), dashed: !!c.querySelector('[data-order-price-extra]') && getComputedStyle(c.querySelector('[data-order-price-extra]')).borderTopStyle === 'dashed' };";
  // Q1 A：TG 有佣金
  await goto(`${APP}/orders/NPE-ZZ2001`);
  await waitFor("document.querySelector('[data-order-pickup-check]')", 30000);
  await helpers();
  await evaluate(SEL);
  let p = await evaluate(price);
  check("TG 价格 Q1 A：Total 改名 Sale price（不再有 Total），虚线下 Commission USD 24.80、Receivable USD 99.20", p.sale === "USD 124.00" && p.com === "USD 24.80" && p.rec === "USD 99.20" && !p.total && p.dashed, JSON.stringify(p));
  // Q2 A：mismatch
  const pc = await evaluate("const e = document.querySelector('[data-order-pickup-check]'); const t = e.querySelector('[data-order-pickup-check-text]'); return { kind: e.dataset.orderPickupCheck, time: e.firstElementChild.textContent, timeColor: getComputedStyle(e.firstElementChild).color, text: t?.textContent, color: t && getComputedStyle(t).color, row: e.closest('div')?.firstElementChild?.textContent };");
  check("TG 接客时间 Q2 A：mismatch ⇒ Product 卡 Pickup 行时间红字 5:05 AM，下面红色小字写后端原句", pc.kind === "mismatch" && pc.time === "5:05 AM" && pc.timeColor === "rgb(163, 45, 45)" && pc.text === "TripGuru's pickup time (4:50 AM) doesn't match ours (5:05 AM). Check it in TripGuru." && pc.color === "rgb(163, 45, 45)", JSON.stringify(pc));
  // Q3 A：Meeting point，纯文本（<b> 原样显示，不当 HTML）
  const mp = await evaluate("const e = document.querySelector('[data-order-meeting-point]'); const row = e?.closest('div'); const prev = row?.previousElementSibling; return { text: e?.textContent, html: !!e?.querySelector('b'), key: row?.firstElementChild?.textContent, prevKey: prev?.firstElementChild?.textContent };");
  check("TG 集合说明 Q3 A：Location 下面一行 Meeting point，纯文本显示（<b> 不当 HTML）", mp.key === "Meeting point" && mp.prevKey === "Location" && mp.text === "Meet outside the Tour and Travel Lobby Entrance by rideshare pickup area. <b>ZZ</b>" && !mp.html, JSON.stringify(mp));
  // TG 没佣金 + conflict + 没说明
  await goto(`${APP}/orders/NPE-ZZ2002`);
  await waitFor("document.querySelector('[data-order-pickup-check]')", 30000);
  await helpers();
  await evaluate(SEL);
  p = await evaluate(price);
  check("TG 价格：没佣金 ⇒ Commission 写「—」（不是 0），Receivable USD 149.00", p.sale === "USD 149.00" && p.com === "—" && p.rec === "USD 149.00", JSON.stringify(p));
  check("TG 接客时间：conflict ⇒ 红字写后端原句", await evaluate("const e = document.querySelector('[data-order-pickup-check]'); return e.dataset.orderPickupCheck === 'conflict' && e.querySelector('[data-order-pickup-check-text]').textContent === 'Rezdy orders for this tour and hotel have different pickup times; using the earliest (4:20 AM). Please check.';"));
  check("TG 集合说明空 ⇒ 不出 Meeting point 行", await evaluate("return !document.querySelector('[data-order-meeting-point]') && !document.querySelector('main').textContent.includes('Meeting point');"));
  // 第 4 块：TG 酒店空着 ⇒ 叫人去 TripGuru 改
  await goto(`${APP}/orders/NPE-ZZ2003`);
  await waitFor("document.querySelector('[data-order-pickup-missing]')", 30000);
  const tm = await evaluate("return { alert: document.querySelector('[data-order-pickup-missing]').textContent, loc: document.querySelector('[data-order-location-missing]')?.textContent, check: !!document.querySelector('[data-order-pickup-check]'), howto: document.querySelector('main').textContent.includes('For a TripGuru order, fix the pickup location in TripGuru; it updates here automatically.') };");
  check("TG 缺地点：订单号下面红框「Pickup location is missing in TripGuru…」，Location 写 Missing — fix it in TripGuru；没有 pickup_check 不出红时间；How to use 加了 TripGuru 那句", tm.alert === "⚠️ Pickup location is missing in TripGuru. Fix it in TripGuru; it updates here automatically." && tm.loc === "Missing — fix it in TripGuru" && !tm.check && tm.howto, JSON.stringify(tm));
  // Rezdy 单：Commission 来自订单，Receivable 恒 —；没有 pickup_check
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor("!!$card('Price')", 30000);
  await helpers();
  await evaluate(SEL);
  p = await evaluate(price);
  check("Rezdy 价格：Sale price 有值（前面的检查已存成 150），Commission USD 20.00，Receivable「—」；没有红时间、没有 Meeting point", /^USD \d+\.\d\d$/.test(p.sale || "") && p.com === "USD 20.00" && p.rec === "—" && !p.total && (await evaluate("return !document.querySelector('[data-order-pickup-check]') && !document.querySelector('[data-order-meeting-point]');")), JSON.stringify(p));
  await evaluate("$btn('Edit', $card('Price')).click();");
  check("Rezdy 价格编辑框：第一格也叫 Sale price", await evaluate("return [...$card('Price').querySelectorAll('label')].some(l => l.textContent.trim().startsWith('Sale price')) && ![...$card('Price').querySelectorAll('label')].some(l => l.textContent.trim().startsWith('Total'));"));
  await evaluate("$btn('Cancel', $card('Price')).click();");
}

// ── G297：Order 页「Send tour confirmation」──
async function g297() {
  const SHOT = process.env.SHOT_DIR;
  const fsx = require("fs"), px = require("path");
  const shot = async (name, sel) => { if (!SHOT) return; fsx.mkdirSync(SHOT, { recursive: true }); if (sel) { await evaluate(`document.querySelector('${sel}')?.scrollIntoView({ block: 'center' });`); await sleep(200); } const r = await cdp("Page.captureScreenshot", { format: "png" }); fsx.writeFileSync(px.join(SHOT, name + ".png"), Buffer.from(r.data, "base64")); };
  await ctl({ staffPerms: null, partner: null, superAdmin: false, sendTour: "sent", sendDelay: 0, resetHotel: true, mlinks: true });
  await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-13`);
  await waitFor("document.querySelector('[data-order-send-tour]')", 30000);
  // Annie 2026-11-12「他点进订单后应该看到提醒这单缺少的信息是什么然后怎样解决…看到红字消失了才可以发」
  const miss = await evaluate("const b = document.querySelector('[data-order-send-tour]'); const a = document.querySelector('[data-order-pickup-missing]'); const loc = document.querySelector('[data-order-location-missing]'); return { disabled: b.disabled, why: document.querySelector('[data-order-send-no-hotel]')?.textContent, alert: a?.textContent, alertColor: a && getComputedStyle(a).color, loc: loc?.textContent, under: !!a && a.getBoundingClientRect().top > document.querySelector('main header').getBoundingClientRect().bottom };");
  check("G297 Order 页酒店空着：订单号下面红字写缺什么、怎么改；Location 那一行红字 Missing — add it in Rezdy；Send 灰掉、旁边写 Add the pickup location first.", miss.disabled && miss.why === "Add the pickup location first." && miss.alert === "⚠️ Pickup location is missing. Add the pickup location to this order in Rezdy, then click Refresh from Rezdy. You can send the tour confirmation once this message is gone." && miss.alertColor === "rgb(163, 45, 45)" && miss.loc === "Missing — add it in Rezdy" && miss.under, JSON.stringify(miss));
  await shot("order-missing");
  let before = (await mockLog()).length;
  await evaluate("document.querySelector('[data-order-send-tour]').click();");
  await sleep(300);
  check("G297 酒店空着：点灰着的 Send 不发请求", (await mockLog()).slice(before).every((e) => e.path !== "/api/manifests/send-tour-order"));
  await evaluate("document.querySelector('[data-order-refresh]').click();");
  await waitFor("!document.querySelector('[data-order-pickup-missing]')", 8000);
  const b = await evaluate("const b = document.querySelector('[data-order-send-tour]'); const r = document.querySelector('[data-order-refresh]'); return { text: b.textContent, bg: getComputedStyle(b).backgroundColor, disabled: b.disabled, row: !!b.closest('[data-manifest-links]'), afterOpen: (() => { const row = b.closest('[data-manifest-links]'); const opens = row ? [...row.querySelectorAll('[data-open-in-manifest]')] : []; return opens.length > 0 && !!(opens[opens.length - 1].compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); })(), header: !!b.closest('header'), refreshAlone: !!r.closest('header') && !r.closest('header').querySelector('[data-order-send-tour]'), refreshBg: getComputedStyle(r).backgroundColor, refreshColor: getComputedStyle(r).color, resultBelow: true, howto: document.querySelector('main').textContent.includes('If the pickup location is missing, a red message says what to fix and the button stays grey'), loc: !document.querySelector('[data-order-location-missing]') && document.querySelector('main').textContent.includes('Excalibur'), why: !document.querySelector('[data-order-send-no-hotel]') };");
  check("G297 Refresh from Rezdy 补上酒店后：红字消失、Location 写 Excalibur、蓝色 Send tour confirmation 能按；How to use 有一句", b.text === "Send tour confirmation" && b.bg === "rgb(59, 130, 246)" && !b.disabled && b.howto && b.loc && b.why, JSON.stringify(b));
  // Annie 2026-11-19（样稿 X7VrqrYfLnnxz2Vr4KM2uJ，「挪到Open in Main manifest旁边，让refresh from rezdy键单独在那边以防按错」「把refresh键换成黄色的吧」「动手」）
  check("11-19 Send tour confirmation 在「Main manifest:」那一行、Open in Main manifest → 后面，不在订单号那一行", !!b.row && b.afterOpen && !b.header, JSON.stringify({ afterOpen: b.afterOpen, header: b.header }));
  check("11-19 Refresh from Rezdy 单独在订单号那一行，琥珀黄 #f59e0b、深色字 #1a1a1a", b.refreshAlone && b.refreshBg === "rgb(245, 158, 11)" && b.refreshColor === "rgb(26, 26, 26)", JSON.stringify({ alone: b.refreshAlone, bg: b.refreshBg, color: b.refreshColor }));
  check("11-19 How to use — Order Detail 默认收起（details 没有 open），标题看得见、内容看不见", await evaluate("const d = document.querySelector('[data-order-howto]'); return !!d && d.tagName === 'DETAILS' && !d.open && d.querySelector('summary').textContent.includes('How to use — Order Detail') && !d.querySelector('ol').checkVisibility();"), await evaluate("const d = document.querySelector('[data-order-howto]'); return JSON.stringify({ tag: d?.tagName, open: d?.open, sum: d?.querySelector('summary')?.textContent, ol: d?.querySelector('ol') ? d.querySelector('ol').offsetParent?.tagName ?? null : 'none' });"));
  await evaluate("document.querySelector('[data-order-howto] summary').click();");
  check("11-19 点 How to use 标题展开", await waitFor("document.querySelector('[data-order-howto]').open && document.querySelector('[data-order-howto] ol').checkVisibility()", 3000));
  check("11-19 How to use 两句位置说法跟着改", await evaluate("const t = document.querySelector('[data-order-howto]').textContent.replace(/\\s+/g, ' '); return t.includes('Send tour confirmation (after Open in Main manifest →, on the Main manifest line): sends this') && t.includes('Refresh from Rezdy (the yellow button next to the order number)');"));
  await evaluate("document.querySelector('[data-order-howto] summary').click();");
  // 旧后端没带 manifest_links：没有「Main manifest:」那一行，Send 自己一行，照样在订单号那一行下面。
  await ctl({ mlinks: false });
  await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-13`);
  await waitFor("document.querySelector('[data-order-send-tour]')", 30000);
  check("11-19 旧后端（没有 Main manifest 那一行）：Send tour confirmation 还在，不在订单号那一行", await evaluate("return !document.querySelector('[data-manifest-links]') && !document.querySelector('[data-order-send-tour]').closest('header');"));
  await ctl({ mlinks: true });
  await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-13`);
  await waitFor("document.querySelector('[data-order-send-tour]')", 30000);
  await shot("order-refreshed");
  before = (await mockLog()).length;
  await evaluate("document.querySelector('[data-order-send-tour]').click();");
  await waitFor("document.querySelector('[data-order-send-result]')", 8000);
  const req = (await mockLog()).slice(before).find((e) => e.path === "/api/manifests/send-tour-order");
  check("G297 Order 页：POST /api/manifests/send-tour-order {date: 网址 tour_date, order_number}", req?.body?.date === "2026-11-13" && req?.body?.order_number === "CHDZZ8J8VYD", JSON.stringify(req?.body));
  check("11-19 发送结果在「Main manifest:」那一行下面", await evaluate("const r = document.querySelector('[data-order-send-result]'), row = document.querySelector('[data-manifest-links]'); return !!r && !!row && !!(row.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING) && r.getBoundingClientRect().top >= row.getBoundingClientRect().bottom - 1;"));
  check("G297 发成功：绿字「✓ Tour confirmation sent.」，Email / SMS 两格绿字 Sent", await evaluate("const c = document.querySelector('[data-order-send-result]'); const h = c.querySelector('[data-order-send-headline]'); const tds = [...c.querySelectorAll('tr[data-outcome] td')]; return h.textContent === '✓ Tour confirmation sent.' && getComputedStyle(h).color === 'rgb(21, 128, 61)' && tds[2].textContent === 'Sent' && tds[3].textContent === 'Sent';"));
  await shot("order-sent", "[data-order-send-result]");
  await ctl({ sendTour: "nohotel" });
  await evaluate("document.querySelector('[data-order-send-tour]').click();");
  await waitFor("document.querySelector('[data-order-send-result] [data-skipped]')", 8000);
  check("G297 酒店还空着（后端留下）：红字「Not sent.」+ 红行「Not sent: Pickup location is empty in Rezdy」", await evaluate("const c = document.querySelector('[data-order-send-result]'); const tr = c.querySelector('tr[data-skipped]'); return c.querySelector('[data-order-send-headline]').textContent === 'Not sent.' && tr.dataset.skipped === 'no_pickup_location' && tr.textContent.includes('Not sent: Pickup location is empty in Rezdy') && getComputedStyle(tr).backgroundColor === 'rgb(253, 236, 236)';"));
  await shot("order-nohotel", "[data-order-send-result]");
  await ctl({ sendTour: "failed" });
  await evaluate("document.querySelector('[data-order-send-tour]').click();");
  await waitFor("document.querySelector('[data-order-send-result] tr[data-outcome=failed]')", 8000);
  check("G297 发送失败：红字 Not sent.，两格红字 Failed: 原因", await evaluate("const c = document.querySelector('[data-order-send-result]'); const tds = [...c.querySelectorAll('tr[data-outcome] td')]; return c.querySelector('[data-order-send-headline]').textContent === 'Not sent.' && tds[2].textContent.startsWith('Failed: SendGrid 550') && tds[3].textContent.startsWith('Failed: Twilio 21211');"));
  await ctl({ sendTour: "400" });
  await evaluate("document.querySelector('[data-order-send-tour]').click();");
  await waitFor("document.querySelector('[data-order-send-error]')", 8000);
  check("G297 被拒（400）：红字后端原话", await evaluate("return document.querySelector('[data-order-send-error]').textContent === 'Order CHDZZ8J8VYD is not on the Main manifest for 2026-11-13. Nothing was sent.';"));
  await ctl({ sendTour: "sent", sendDelay: 1500 });
  await evaluate("document.querySelector('[data-order-send-tour]').click();");
  await sleep(200);
  check("G297 发送中：键写 Sending… 并灰掉", await evaluate("const b = document.querySelector('[data-order-send-tour]'); return b.textContent === 'Sending…' && b.disabled;"));
  await waitFor("document.querySelector('[data-order-send-tour]').textContent === 'Send tour confirmation'", 8000);
  await ctl({ sendDelay: 0 });
  // 网址没有 tour_date ⇒ 用订单的 Tour date（11/13/2026）
  await goto(`${APP}/orders/CHDZZ8J8VYD`);
  await waitFor("document.querySelector('[data-order-send-tour]')", 30000);
  before = (await mockLog()).length;
  await evaluate("document.querySelector('[data-order-send-tour]').click();");
  await waitFor("document.querySelector('[data-order-send-result]')", 8000);
  const req2 = (await mockLog()).slice(before).find((e) => e.path === "/api/manifests/send-tour-order");
  check("G297 网址没有 tour_date ⇒ 用订单的 Tour date（11/13/2026 → 2026-11-13）", req2?.body?.date === "2026-11-13", JSON.stringify(req2?.body));
  // 都没有日期 ⇒ 灰掉 + 一行小字
  await goto(`${APP}/orders/CHDNODATE`);
  await waitFor("document.querySelector('[data-order-send-tour]')", 30000);
  check("G297 没有日期：键灰掉、旁边写 No tour date for this order, so it cannot be sent from here.", await evaluate("return document.querySelector('[data-order-send-tour]').disabled && document.querySelector('[data-order-send-no-date]')?.textContent === 'No tour date for this order, so it cannot be sent from here.';"));
  await shot("order-nodate");

  // ── G446 三选一（Annie 2026-12-14「三选一动手」，preview RE22HFcSjV5T8art2FvuFP）：订单页 Pickup time 卡 ──
  {
    const C = "document.querySelector('[data-pickup-choice]')";
    const opt = (v) => `${C}.querySelector('[data-pickup-option=${v}]')`;
    await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-13`);
    await waitFor("document.querySelector('[data-order-send-tour]')", 30000);
    await sleep(500);
    check("G446 旧后端（pickup-time 404）：不出 Pickup time 卡，Send 键照常能按", !(await evaluate(`return !!${C};`)) && (await evaluate("return !document.querySelector('[data-order-send-tour]').disabled && !document.querySelector('[data-order-send-no-time]');")));
    await ctl({ pickupTime: "choose", pickupPut400: false });
    before = (await mockLog()).length;
    await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-13`);
    await waitFor(`${C} && ${C}.querySelector('[data-pickup-option]')`, 30000);
    await helpers();
    const getReq = (await mockLog()).slice(before).find((e) => e.path === "/api/manifests/pickup-time" && e.method === "GET");
    check("G446：按网址 tour_date 取 GET /api/manifests/pickup-time?date=2026-11-13&order_number=CHDZZ8J8VYD", !!getReq && getReq.query.includes("date=2026-11-13") && getReq.query.includes("order_number=CHDZZ8J8VYD"), JSON.stringify(getReq));
    check("G446：卡在订单号下面、Main manifest 那一行之前，标签红字 Needs a choice，说明句带酒店名", await evaluate(`const c = ${C}; const st = c.querySelector('[data-pickup-choice-state]'); const links = document.querySelector('[data-manifest-links]'); return st.textContent === 'Needs a choice' && st.dataset.pickupChoiceState === 'choose' && c.textContent.includes('Rezdy and Pickup Locations disagree for Excalibur. Pick the time the bus gets to the hotel. The guest is told 15 minutes earlier.') && (!links || !!(c.compareDocumentPosition(links) & Node.DOCUMENT_POSITION_FOLLOWING));`), await evaluate(`return ${C}.textContent;`));
    const opts = await evaluate(`return ['rezdy','ours','manual'].map((v) => [${C}.querySelector('[data-pickup-option=' + v + ']').textContent.replace(/\\s+/g, ' ').trim()]);`);
    check("G446：三个选项 Rezdy time 11:40 PM（Guest is told 11:25 PM）/ Our time 6:30 AM（6:15 AM）/ Type a time（Guest is told —）", JSON.stringify(opts).includes("Rezdy time11:40 PMGuest is told 11:25 PM") && JSON.stringify(opts).includes("Our time6:30 AMGuest is told 6:15 AM") && JSON.stringify(opts).includes("Guest is told —"), JSON.stringify(opts));
    check("G446：没选 ⇒ Send tour confirmation 灰掉、旁边红字 Choose a pickup time first.；Save choice 灰着", await evaluate(`return document.querySelector('[data-order-send-tour]').disabled && document.querySelector('[data-order-send-no-time]')?.textContent === 'Choose a pickup time first.' && ${C}.querySelector('[data-pickup-choice-save]').disabled;`));
    before = (await mockLog()).length;
    await evaluate(`${opt("ours")}.querySelector('input[type=radio]').click();`);
    await sleep(200);
    check("G446：点 Our time ⇒ 框变蓝、Not saved yet、Save choice 能按，还没发 PUT（先选后存）", (await evaluate(`return ${opt("ours")}.hasAttribute('data-on') && !!${C}.querySelector('[data-pickup-choice-unsaved]') && !${C}.querySelector('[data-pickup-choice-save]').disabled;`)) && (await mockLog()).slice(before).every((e) => e.method !== "PUT"));
    check("G446：有没存的选择 ⇒ 离开页面会拦", await evaluate("const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented;"));
    // 手填：Type a time 输入 07:05（同 Pickup Locations 的 TimePicker 用法）
    await evaluate(`const el = ${opt("manual")}.querySelector('input[data-time-input]'); el.focus(); $setValue(el, '07:05'); el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));`);
    await sleep(300);
    check("G446：Type a time 填 7:05 ⇒ 自动选上这一项，下面 Guest is told 6:50 AM", await evaluate(`return ${opt("manual")}.hasAttribute('data-on') && ${opt("manual")}.querySelector('[data-pickup-option-guest]').textContent === 'Guest is told 6:50 AM';`), await evaluate(`return ${opt("manual")}.outerHTML;`));
    before = (await mockLog()).length;
    await evaluate(`${C}.querySelector('[data-pickup-choice-save]').click();`);
    await waitFor(`${C}.querySelector('[data-pickup-choice-result=ok]')`, 8000);
    const put = (await mockLog()).slice(before).find((e) => e.path === "/api/manifests/pickup-time" && e.method === "PUT");
    check("G446：Save choice 发 PUT {date, order_number, product_code, choice:manual, manual_time:07:05}", put && put.body.date === "2026-11-13" && put.body.order_number === "CHDZZ8J8VYD" && put.body.product_code === "GCW01" && put.body.choice === "manual" && put.body.manual_time === "07:05", JSON.stringify(put?.body));
    check("G446：存好 ⇒ 绿字「✓ Saved: Typed time 7:05 AM (guest 6:50 AM)」，标签变绿 Chosen，Send 键能按、红字没了", await evaluate(`const r = ${C}.querySelector('[data-pickup-choice-result=ok]'); const st = ${C}.querySelector('[data-pickup-choice-state]'); return r.textContent === '✓ Saved: Typed time 7:05 AM (guest 6:50 AM)' && getComputedStyle(r).color === 'rgb(59, 109, 17)' && st.textContent === 'Chosen' && !${C}.querySelector('[data-pickup-choice-unsaved]') && !document.querySelector('[data-order-send-tour]').disabled && !document.querySelector('[data-order-send-no-time]');`), await evaluate(`return ${C}.textContent;`));
    check("G446：存完离开不再拦", await evaluate("const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented;"));
    // 重开页面：选过的那项预先选上，写 Using …
    await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-13`);
    await waitFor(`${C} && ${C}.querySelector('[data-pickup-choice-current]')`, 30000);
    check("G446：重开页面 ⇒ Type a time 预先选上、填着 7:05 AM，灰字 Using Typed time 7:05 AM (guest 6:50 AM).，Save 灰着", await evaluate(`return ${opt("manual")}.hasAttribute('data-on') && ${opt("manual")}.querySelector('input[data-time-input]').dataset.value === '07:05' && ${C}.querySelector('[data-pickup-choice-current]').textContent.replace(/\\s+/g,' ').trim() === 'Using Typed time 7:05 AM (guest 6:50 AM).' && ${C}.querySelector('[data-pickup-choice-save]').disabled;`), await evaluate(`return ${C}.textContent;`));
    // 400：红字后端原话，选择留着
    await ctl({ pickupPut400: true });
    await evaluate(`${opt("ours")}.querySelector('input[type=radio]').click();`);
    await sleep(150);
    await evaluate(`${C}.querySelector('[data-pickup-choice-save]').click();`);
    await waitFor(`${C}.querySelector('[data-pickup-choice-result=error]')`, 8000);
    check("G446：后端 400 ⇒ 红字原话，Our time 还选着、Not saved yet 还在", await evaluate(`const r = ${C}.querySelector('[data-pickup-choice-result=error]'); return r.textContent === "Rezdy's pickup time already matches ours. Nothing to choose." && getComputedStyle(r).color === 'rgb(163, 45, 45)' && ${opt("ours")}.hasAttribute('data-on') && !!${C}.querySelector('[data-pickup-choice-unsaved]');`), await evaluate(`return ${C}.textContent;`));
    await ctl({ pickupPut400: false });
    check("G446：How to use 补了 Pickup time 一条（英文）", await evaluate("return document.querySelector('[data-order-howto]').textContent.replace(/\\s+/g,' ').includes('Pickup time (shows only when Rezdy') && document.querySelector('[data-order-howto]').textContent.includes('in Dispatch, the guest moves out of Need a look.') && document.querySelector('[data-order-howto]').textContent.replace(/\\s+/g,' ').includes('Every choice is listed in the Action Log with who chose it and when.');"));
    // items 空（这张单这天不用比对）⇒ 不出卡
    await ctl({ pickupTime: "empty" });
    await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-13`);
    await waitFor("document.querySelector('[data-order-send-tour]')", 30000);
    await sleep(500);
    check("G446：items 空 ⇒ 不出卡，Send 键能按", await evaluate(`return !${C} && !document.querySelector('[data-order-send-tour]').disabled;`));
    // ── G446 后续 (A)：多日期的单（manifest_links 11-13 / 11-14），网址没带 tour_date ⇒ 每一天都查、都出 ──
    const IT = `[...${C}.querySelectorAll('[data-pickup-choice-item]')]`;
    const sendOff = "document.querySelector('[data-order-send-tour]').disabled";
    await ctl({ pickupTime: "choose", pickupMulti: true, pickupDup: false });
    before = (await mockLog()).length;
    await goto(`${APP}/orders/CHDZZ8J8VYD`);
    await waitFor(`${C} && ${IT}.length === 2`, 30000);
    await helpers();
    const gets = (await mockLog()).slice(before).filter((e) => e.path === "/api/manifests/pickup-time" && e.method === "GET").map((e) => new URLSearchParams(e.query).get("date"));
    check("G446 (A)：没有网址 tour_date ⇒ Main manifest 上的每一天都查 GET pickup-time（11-13、11-14 都查，manifest_links 里重复的 11-14 不多出一段，不查别的日期；dev 的 StrictMode 会把第一轮中止重发，不数次数）", new Set(gets).size === 2 && gets.includes("2026-11-13") && gets.includes("2026-11-14"), JSON.stringify(gets));
    const segs = await evaluate(`return ${IT}.map((e) => ({ date: e.dataset.pickupChoiceDate, code: e.dataset.pickupChoiceItem, day: e.querySelector('[data-pickup-choice-day]')?.textContent, state: e.dataset.status, head: e.querySelector('h3').textContent }));`);
    check("G446 (A)：两段，订单团期 11-13 那天在前；标题写日期「· Fri, Nov 13, 2026」「· Sat, Nov 14, 2026」+ 产品名（照以前：卡里不止一段就写），都 Needs a choice", segs[0].date === "2026-11-13" && segs[0].code === "GCW01" && segs[0].day === "· Fri, Nov 13, 2026" && segs[1].date === "2026-11-14" && segs[1].code === "UAC01" && segs[1].day === "· Sat, Nov 14, 2026" && segs.every((x) => x.state === "choose") && segs[0].head.includes("· Grand Canyon West Rim Bus Tour") && segs[1].head.includes("· Upper Antelope Canyon Bus Tour"), JSON.stringify(segs));
    check("G446 (A)：两天都没选 ⇒ Send tour confirmation 灰、红字 Choose a pickup time first.", await evaluate(`return ${sendOff} && document.querySelector('[data-order-send-no-time]')?.textContent === 'Choose a pickup time first.';`));
    await shot("order-pickup-multiday", "[data-pickup-choice]");
    // 只选 11-14 那天 ⇒ PUT 带 date 2026-11-14；11-13 还没选 ⇒ Send 照样灰
    const seg2 = `${IT}[1]`;
    await evaluate(`${seg2}.querySelector('[data-pickup-option=ours] input[type=radio]').click();`);
    await sleep(150);
    check("G446 (A)：只改了 11-14 那段 ⇒ 那段 Not saved yet，11-13 那段没有；离开页面会拦", await evaluate(`return !!${seg2}.querySelector('[data-pickup-choice-unsaved]') && !${IT}[0].querySelector('[data-pickup-choice-unsaved]') && (() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })();`));
    before = (await mockLog()).length;
    await evaluate(`${seg2}.querySelector('[data-pickup-choice-save]').click();`);
    await waitFor(`${IT}[1].querySelector('[data-pickup-choice-result=ok]')`, 8000);
    const put2 = (await mockLog()).slice(before).find((e) => e.path === "/api/manifests/pickup-time" && e.method === "PUT");
    check("G446 (A)：存 11-14 那段 ⇒ PUT {date:2026-11-14, product_code:UAC01, choice:ours}", put2 && put2.body.date === "2026-11-14" && put2.body.product_code === "UAC01" && put2.body.choice === "ours", JSON.stringify(put2?.body));
    check("G446 (A)：11-14 存好变 Chosen，11-13 还 Needs a choice ⇒ Send 照样灰（任何一天没选都灰）", await evaluate(`return ${IT}[1].dataset.status === 'chosen' && ${IT}[0].dataset.status === 'choose' && ${sendOff};`), JSON.stringify(await evaluate(`return ${IT}.map((e) => e.dataset.status);`)));
    await evaluate(`${IT}[0].querySelector('[data-pickup-option=rezdy] input[type=radio]').click();`);
    await sleep(150);
    await evaluate(`${IT}[0].querySelector('[data-pickup-choice-save]').click();`);
    await waitFor(`${IT}[0].dataset.status === 'chosen'`, 8000);
    check("G446 (A)：两天都选好 ⇒ Send 能按、红字没了，离开不拦", await evaluate(`return !${sendOff} && !document.querySelector('[data-order-send-no-time]') && (() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; })();`));
    // 网址带 tour_date=2026-11-14 ⇒ 那天排最前，别的天照样出
    await ctl({ pickupTime: "choose" });
    await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-14`);
    await waitFor(`${C} && ${IT}.length === 2`, 30000);
    check("G446 (A)：网址 tour_date=2026-11-14 ⇒ 11-14 那段排最前，11-13 照样出", JSON.stringify(await evaluate(`return ${IT}.map((e) => e.dataset.pickupChoiceDate);`)) === JSON.stringify(["2026-11-14", "2026-11-13"]), JSON.stringify(await evaluate(`return ${IT}.map((e) => e.dataset.pickupChoiceDate);`)));
    // ── 后端审 CR-1：同一产品两天（选择按 (单号, 产品) 只存一份）⇒ 存一天，两段都变 Chosen、Send 不灰 ──
    await ctl({ pickupTime: "choose", pickupMulti: true, pickupSame: true });
    await goto(`${APP}/orders/CHDZZ8J8VYD`);
    await waitFor(`${C} && ${IT}.length === 2`, 30000);
    check("CR-1：同一产品 GCW01 在 11-13、11-14 两天都要选 ⇒ 两段，都 Needs a choice", JSON.stringify(await evaluate(`return ${IT}.map((e) => e.dataset.pickupChoiceDate + "|" + e.dataset.pickupChoiceItem + "|" + e.dataset.status);`)) === JSON.stringify(["2026-11-13|GCW01|choose", "2026-11-14|GCW01|choose"]), JSON.stringify(await evaluate(`return ${IT}.map((e) => e.dataset.status);`)));
    before = (await mockLog()).length;
    await evaluate(`${IT}[0].querySelector('[data-pickup-option=ours] input[type=radio]').click();`);
    await sleep(150);
    await evaluate(`${IT}[0].querySelector('[data-pickup-choice-save]').click();`);
    await waitFor(`${IT}.every((e) => e.dataset.status === 'chosen')`, 8000);
    const re = (await mockLog()).slice(before).filter((e) => e.path === "/api/manifests/pickup-time" && e.method === "GET").map((e) => new URLSearchParams(e.query).get("date"));
    const cr1 = await evaluate(`return { all: ${IT}.every((e) => e.dataset.status === 'chosen'), cur: ${IT}[1].querySelector('[data-pickup-choice-current]')?.textContent.replace(/\\s+/g, ' ').trim(), send: ${sendOff}, why: !!document.querySelector('[data-order-send-no-time]') };`);
    check("CR-1：存 11-13 那天 ⇒ 重取 11-14（GET date=2026-11-14，不重取 11-13），两段都 Chosen，11-14 写 Using Our time 6:30 AM (guest 6:15 AM).，Send 不灰、红字没了", re.includes("2026-11-14") && !re.includes("2026-11-13") && cr1.all && cr1.cur === "Using Our time 6:30 AM (guest 6:15 AM)." && !cr1.send && !cr1.why, JSON.stringify({ re, cr1 }));
    await ctl({ pickupSame: false });
    // ── G446 后续 (B)：同一天同一产品两行（一行 ok、一行 choose）⇒ 只出一段、是要选的那段 ──
    await ctl({ pickupTime: "choose", pickupMulti: false, pickupDup: true });
    await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-13`);
    await waitFor(`${C} && ${IT}.length >= 1`, 30000);
    await sleep(500);
    const dup = await evaluate(`return ${IT}.map((e) => ({ code: e.dataset.pickupChoiceItem, state: e.dataset.status, day: !!e.querySelector('[data-pickup-choice-day]'), our: e.querySelector('[data-pickup-option=rezdy] [data-pickup-option-time]').textContent }));`);
    check("G446 (B)：同产品两行（ok + choose）⇒ 只一段 GCW01、Needs a choice（Rezdy 11:40 PM 那行），标题不写日期，Send 灰", dup.length === 1 && dup[0].code === "GCW01" && dup[0].state === "choose" && !dup[0].day && dup[0].our === "11:40 PM" && (await evaluate(`return ${sendOff};`)), JSON.stringify(dup));
    await ctl({ pickupTime: null, pickupDup: false });
  }
  // 判空照后端：去掉空格后为空才算；「TBD」当有值
  await goto(`${APP}/orders/CHDTBD?tour_date=2026-10-05`);
  await waitFor("document.querySelector('[data-order-send-tour]')", 30000);
  check("G297 判空照后端：Location 是 TBD ⇒ 不算缺（没有红字、键能按）", await evaluate("return !document.querySelector('[data-order-pickup-missing]') && !document.querySelector('[data-order-location-missing]') && !document.querySelector('[data-order-send-tour]').disabled;"));
  await goto(`${APP}/orders/CHDSPACES?tour_date=2026-10-05`);
  await waitFor("document.querySelector('[data-order-send-tour]')", 30000);
  check("G297 判空照后端：Location 只有空格 ⇒ 算缺（红字、键灰）", await evaluate("return !!document.querySelector('[data-order-pickup-missing]') && document.querySelector('[data-order-send-tour]').disabled;"));
  // 没勾 manifests.send ⇒ 不出键；partner 不出
  await ctl({ staffPerms: ["orders.view", "orders.edit"] });
  await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-13`);
  await waitFor("document.querySelector('main h1')", 30000);
  await sleep(500);
  check("G297 没勾 manifests.send：不出 Send tour confirmation 键", await evaluate("return !document.querySelector('[data-order-send-tour]');"));
  await ctl({ staffPerms: null, partner: ["orders.view"] });
  await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-13`);
  await waitFor("document.querySelector('main h1')", 30000);
  await sleep(500);
  check("G297 partner：不出 Send tour confirmation 键", await evaluate("return !document.querySelector('[data-order-send-tour]');"));
  await ctl({ partner: null, staffPerms: null });
  if (SHOT) {
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await ctl({ resetHotel: true });
    await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-13`);
    await waitFor("document.querySelector('[data-order-send-tour]')", 30000);
    await sleep(600);
    await evaluate("document.querySelector('main h1').scrollIntoView({ block: 'start' }); window.scrollBy(0, -60);");
    await sleep(200);
    await shot("order-phone");
    check("G297 手机：整页不左右晃", await evaluate("return document.documentElement.scrollWidth <= window.innerWidth + 1;"));
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await goto(`${APP}/orders/CHDZZ8J8VYD?tour_date=2026-11-13&theme=night`);
    await waitFor("document.querySelector('[data-order-pickup-missing]')", 30000);
    await sleep(300);
    await shot("order-night-missing");
    await evaluate("document.querySelector('[data-order-refresh]').click();");
    await waitFor("!document.querySelector('[data-order-pickup-missing]')", 8000);
    await evaluate("document.querySelector('[data-order-send-tour]').click();");
    await waitFor("document.querySelector('[data-order-send-result]')", 8000);
    await sleep(300);
    await shot("order-night");
    await goto(`${APP}/orders/CHDZZ8J8VYD?theme=day`);
    await cdp("Emulation.clearDeviceMetricsOverride");
  }
}

// ── ★ Note 打通 + @（Annie 2026-11-21 动手，preview 9BLMZq2ShCAZeVpbQ1j21A v3；后端合同 v1） ──
async function openSn(order) {
  await goto(`${APP}/orders/${order}`);
  await waitFor("document.querySelector('main h1')", 30000);
  await sleep(400);
  await helpers();
  await evaluate(SEL);
}
const CARD = "document.querySelector('[data-staff-notes-card]')";
async function typeNote(text) {
  await evaluate(`const t = ${CARD}.querySelector('textarea'); t.focus(); $setValue(t, ${JSON.stringify(text)}); t.setSelectionRange(t.value.length, t.value.length); t.dispatchEvent(new Event('select', { bubbles: true }));`);
  await sleep(150);
}
async function pickOption(kind, name) {
  await evaluate(`const o = [...document.querySelectorAll('[data-mention-option=${kind}]')].find(b => b.textContent.includes(${JSON.stringify(name)})); o.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));`);
  await sleep(200);
}
async function staffNoteChecks() {
  await ctl({ sn: false, snFail: null, partner: null, staffPerms: null });
  await openSn("CHDSN1");
  check("★ 旧后端（没有 staff_notes）：不出 ★ Notes 卡", await evaluate(`return !${CARD};`));
  check("★ 旧后端：Notes 卡照旧混着显示 ★ Note", await evaluate("return $card('Notes').textContent.includes('Bus 3 is full');"));

  await ctl({ sn: true });
  await openSn("CHDSN1");
  check("★ 新后端：出 ★ Notes 卡", await waitFor(CARD, 8000));
  const items = await evaluate(`return [...${CARD}.querySelectorAll('[data-staff-note]')].map(li => li.textContent);`);
  check("★ 名单最新在上（3 条）", items.length === 3 && items[0].includes("Guest wants to upgrade") && items[2].includes("Pickup at main lobby"), JSON.stringify(items));
  const tags = await evaluate(`return [...${CARD}.querySelectorAll('[data-note-product]')].map(e => e.textContent);`);
  check("★ 每条带产品标签，整单的写 Order note", JSON.stringify(tags) === JSON.stringify(["Skywalk Ticket", "Grand Canyon West Bus", "Order note"]), JSON.stringify(tags));
  check("★ 来源写在时间后面（Main manifest / Order details / Moved from old Notes）", items[0].includes("Main manifest") && items[1].includes("Order details") && items[2].includes("Moved from old Notes"));
  check("★ 正文里的 @名字 高亮（人 = 蓝底）", await evaluate(`const m = ${CARD}.querySelector('[data-mention=person]'); return !!m && m.textContent === '@ZZ Test Lily' && getComputedStyle(m).backgroundColor === 'rgb(219, 234, 254)';`));
  check("★ 有 @ 的那条下面写 Notified", await evaluate(`return ${CARD}.querySelector('[data-staff-note-notified]')?.textContent === 'Notified: ZZ Test Lily';`));
  check("★ Q5 B：Notes 卡只放客人对话（★ Note 挪走了）", await evaluate("const t = $card('Notes').textContent; return t.includes('running late') && !t.includes('Bus 3 is full');"));
  check("★ Add note 是蓝色 #3b82f6，没打字时按不了", await evaluate(`const b = ${CARD}.querySelector('[data-staff-note-add]'); return b.disabled && getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)';`));
  check("★ 多产品：出「For」选产品（Choose + 2 个产品）", await waitFor(`${CARD}.querySelector('[data-staff-note-product]')?.options.length === 3`, 8000));

  // 多产品没选产品：前端先挡，不发请求。
  let before = (await mockLog()).length;
  await typeNote("ZZ Test note without product");
  await evaluate(`${CARD}.querySelector('[data-staff-note-add]').click();`);
  await sleep(300);
  check("★ 多产品没选：红字 Choose which product，不发请求", (await evaluate(`return ${CARD}.querySelector('[data-staff-note-error]')?.textContent;`)) === "Not saved. Choose which product this note is for." && !(await since(before, (e) => e.method === "POST" && e.path === "/api/staff-notes")).length);

  // @ 下拉。
  await typeNote("Hi @zz");
  check("★ 打 @ 出下拉", await waitFor("document.querySelector('[data-mention-list]')", 5000));
  const groups = await evaluate("return [...document.querySelector('[data-mention-list]').children].map(e => e.textContent.trim()).filter(t => t === 'Teams' || t === 'People');");
  check("★ 下拉分两组：Teams 在上、People 在下", JSON.stringify(groups) === '["Teams","People"]', JSON.stringify(groups));
  check("★ team 写人数，人写 team + online", await evaluate("const t = document.querySelector('[data-mention-option=team]').textContent; const p = document.querySelector('[data-mention-option=person]').textContent; return t.includes('@ZZ Test Dispatch') && t.includes('6 people') && p.includes('ZZ Test Lily') && p.includes('online');"));
  await pickOption("team", "ZZ Test Dispatch");
  check("★ 选 team：正文换成「@ZZ Test Dispatch 」", (await evaluate(`return ${CARD}.querySelector('textarea').value;`)) === "Hi @ZZ Test Dispatch ");
  await typeNote("Hi @ZZ Test Dispatch and @max");
  check("★ 接着打字过滤：只剩 ZZ Test Max", await evaluate("const o = [...document.querySelectorAll('[data-mention-option]')]; return o.length === 1 && o[0].textContent.includes('ZZ Test Max');"));
  await pickOption("person", "ZZ Test Max");
  await typeNote("Hi @ZZ Test Dispatch and @ZZ Test Max please check @nobody");
  check("★ 没对上：No teammate or team matches", await evaluate("return document.querySelector('[data-mention-empty]')?.textContent.includes('No teammate or team matches');"));
  await evaluate("const t = document.querySelector('[data-staff-notes-card] textarea'); t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));");
  await sleep(150);
  check("★ Esc 收起下拉", await evaluate("return !document.querySelector('[data-mention-list]');"));
  await typeNote("Hi @ZZ Test Dispatch and @ZZ Test Max please check.");
  await evaluate(`$sel(${CARD}.querySelector('[data-staff-note-product]'), 'SKY01');`);
  before = (await mockLog()).length;
  await evaluate(`${CARD}.querySelector('[data-staff-note-add]').click();`);
  await waitFor(`${CARD}.querySelector('[data-staff-note-added]')`, 8000);
  const post = (await since(before, (e) => e.method === "POST" && e.path === "/api/staff-notes"))[0];
  check("★ POST /api/staff-notes：单号 + 选的产品 + source + @ 的人和 team", post && post.body.order_number === "CHDSN1" && post.body.product_code === "SKY01" && post.body.source === "order_details" && JSON.stringify(post.body.mentions) === "[42]" && JSON.stringify(post.body.mention_team_ids) === "[31]" && post.body.body === "Hi @ZZ Test Dispatch and @ZZ Test Max please check.", JSON.stringify(post && post.body));
  check("★ 加好：绿字 Added. + Notified", (await evaluate(`return ${CARD}.querySelector('[data-staff-note-added]').textContent;`)) === "Added. Notified: ZZ Test Max, ZZ Test Dispatch (6 people)");
  check("★ 加好：框清空，新的一条在最上面，team = 白底蓝框", await evaluate(`const li = ${CARD}.querySelector('[data-staff-note]'); const t = li.querySelector('[data-mention=team]'); return ${CARD}.querySelector('textarea').value === '' && li.textContent.includes('please check.') && !!t && getComputedStyle(t).borderTopColor === 'rgb(29, 78, 216)';`));

  // 超长。
  await typeNote("x".repeat(2001));
  check("★ 超过 2000 字：数字变红、Add note 按不了", await evaluate(`const c = ${CARD}.querySelector('[data-staff-note-count]'); return c.textContent === '2001 / 2000 — 1 over the limit' && ${CARD}.querySelector('[data-staff-note-add]').disabled;`));

  // 单产品：不出 For；404 / 400 照原话，字留着。
  await openSn("CHDSN2");
  await waitFor(CARD, 8000);
  await sleep(500);
  check("★ 单产品：不出「For」", await evaluate(`return !${CARD}.querySelector('[data-staff-note-product]');`));
  await ctl({ snFail: 404 });
  await typeNote("ZZ Test single product note");
  await evaluate(`${CARD}.querySelector('[data-staff-note-add]').click();`);
  await waitFor(`${CARD}.querySelector('[data-staff-note-error]')`, 8000);
  check("★ 404：红框 isn't in Order List，字留着", (await evaluate(`return ${CARD}.querySelector('[data-staff-note-error]').textContent;`)) === "Not saved. This order isn't in Order List yet, so notes can't be added." && (await evaluate(`return ${CARD}.querySelector('textarea').value;`)) === "ZZ Test single product note");
  await ctl({ snFail: 400 });
  await evaluate(`${CARD}.querySelector('[data-staff-note-add]').click();`);
  await sleep(600);
  check("★ 400：Not saved. + 后端原话", (await evaluate(`return ${CARD}.querySelector('[data-staff-note-error]').textContent;`)) === "Not saved. Pick which product this note is about.");
  await ctl({ snFail: null });
  before = (await mockLog()).length;
  await evaluate(`${CARD}.querySelector('[data-staff-note-add]').click();`);
  await waitFor(`${CARD}.querySelector('[data-staff-note-added]')`, 8000);
  const p2 = (await since(before, (e) => e.method === "POST" && e.path === "/api/staff-notes"))[0];
  check("★ 单产品：自动带这个产品，没 @ 就空数组", p2 && p2.body.product_code === "UAC01" && JSON.stringify(p2.body.mentions) === "[]" && JSON.stringify(p2.body.mention_team_ids) === "[]", JSON.stringify(p2 && p2.body));
  check("★ 没 @：绿字只写 Added.", (await evaluate(`return ${CARD}.querySelector('[data-staff-note-added]').textContent;`)) === "Added.");

  // 手机。
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await openSn("CHDSN1");
  await waitFor(CARD, 8000);
  await sleep(400);
  check("★ 手机：说明收进「i」，整页不左右晃", await evaluate(`return !!${CARD}.querySelector('[data-phone-info]') && document.documentElement.scrollWidth <= window.innerWidth + 1;`));
  await cdp("Emulation.clearDeviceMetricsOverride");

  // partner：只读（Annie 2026-11-22「partner 都能看」；后端 c76644da 给 partner 也回 staff_notes）。看得到全部 ★ Note，没有输入框、没有 @，不去调 require_staff 的 /api/staff-notes*。
  await ctl({ partner: ["orders.view"] });
  const pBefore = (await mockLog()).length;
  await openSn("CHDSN1");
  await waitFor(`${CARD}?.querySelector('[data-staff-note-list]')`, 8000);
  await sleep(600);
  check("★ partner：★ Notes 卡照出，全部 ★ Note 都看得到", await evaluate(`return !!${CARD} && ${CARD}.querySelectorAll('[data-staff-note-list] > li').length >= 3 && ${CARD}.textContent.includes('Bus 3 is full') && ${CARD}.textContent.includes('Pickup at main lobby');`), await evaluate(`return ${CARD} ? ${CARD}.textContent.slice(0, 300) : 'no card';`));
  check("★ partner：没有输入框、没有 Add、没有 @ 下拉", await evaluate(`return !${CARD}.querySelector('[data-staff-note-composer]') && !${CARD}.querySelector('textarea') && !${CARD}.querySelector('[data-staff-note-add]') && !document.querySelector('[data-mention-list]');`));
  check("★ partner：说明写「Read only」", await evaluate(`return ${CARD}.textContent.includes('Notes from the operations team. Read only.');`));
  const pCalls = await since(pBefore, (e) => e.path.startsWith("/api/staff-notes"));
  check("★ partner：不调 /api/staff-notes、/api/staff-notes/directory（后端 require_staff 会 403）", pCalls.length === 0, JSON.stringify(pCalls));
  await ctl({ partner: null, sn: false });
}

// ── Mirror（Rezdy ↔ TripGuru 孪生单，Annie 在后端窗口「动手」；⚠️ 形状是占位，等后端 95 合同）──
async function mirrorChecks() {
  const fs = require("fs");
  const SHOTS = process.env.SHOT_DIR || "";
  const shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
  };
  const heads = "[...document.querySelectorAll('main thead th')].map((t) => t.textContent.trim())";
  const cellOf = (on) => `[...document.querySelectorAll('main tbody tr')].find((tr) => tr.querySelector('a')?.textContent.trim() === ${JSON.stringify(on)})?.querySelector('[data-mirror-cell]')`;
  await ctl({ partner: null, tripguru: true, mirror: false });
  await goto(`${APP}/orders?range=all`);
  await waitFor("document.querySelectorAll('main tbody tr').length > 10", 60000);
  await sleep(400);
  check("Mirror：后端还没给 mirror 键 ⇒ 不出 Mirror 列（同现在）", !(await evaluate(`return ${heads}.includes('Mirror');`)));
  await ctl({ mirror: true });
  await goto(`${APP}/orders?range=all`);
  await waitFor(`${heads}.includes('Mirror')`, 60000);
  await sleep(400);
  await helpers();
  const h = await evaluate(`return ${heads};`);
  check("Mirror：列紧跟在 Source 后面", h.indexOf("Mirror") === h.indexOf("Source") + 1, JSON.stringify(h));
  check("Mirror：Rezdy 单 CHDZZ2 写它的 TripGuru 单号 NPE-ZZ1001（TripGuru 蓝底蓝字），点了去 /orders/NPE-ZZ1001", await evaluate(`const c = ${cellOf("CHDZZ2")}; const a = c?.querySelector('[data-mirror-link]'); return !!a && a.textContent === 'NPE-ZZ1001' && a.getAttribute('href') === '/orders/NPE-ZZ1001' && getComputedStyle(a).backgroundColor === 'rgb(230, 241, 251)' && getComputedStyle(a).color === 'rgb(24, 95, 165)';`));
  check("Mirror：反过来 TripGuru 单 NPE-ZZ1001 写 Rezdy 单号 CHDZZ2（Rezdy 灰底）", await evaluate(`const a = ${cellOf("NPE-ZZ1001")}?.querySelector('[data-mirror-link]'); return !!a && a.textContent === 'CHDZZ2' && a.getAttribute('href') === '/orders/CHDZZ2' && getComputedStyle(a).backgroundColor === 'rgb(241, 239, 232)';`));
  check("Mirror：对上两张的 CHDZZ4 一行一个、都能点", await evaluate(`const as = [...(${cellOf("CHDZZ4")}?.querySelectorAll('[data-mirror-link]') ?? [])]; return as.length === 2 && as[0].textContent === 'NPE-ZZ1002' && as[1].textContent === 'NPE-ZZ1003' && as[1].getBoundingClientRect().top > as[0].getBoundingClientRect().top;`));
  check("Mirror：悬停提示写渠道、单号和 matched_by（reseller_ref / guest_session）", await evaluate(`const a = ${cellOf("CHDZZ2")}.querySelector('[data-mirror-link]'); const b = ${cellOf("CHDZZ4")}.querySelectorAll('[data-mirror-link]')[1]; return a.title === 'TripGuru order NPE-ZZ1001 — open its order details. Matched: the Rezdy agent reference has the TripGuru order number.' && b.title === 'TripGuru order NPE-ZZ1003 — open its order details. Matched: same date, start time, guest name, phone and product; and the Rezdy agent reference has the TripGuru order number.';`), await evaluate(`return ${cellOf("CHDZZ4")}.querySelectorAll('[data-mirror-link]')[1].title;`));
  check("Mirror：没有孪生单的格子写「—」", await evaluate(`const c = ${cellOf("CHDZZ1")}; return !!c && c.textContent.trim() === '—' && !c.querySelector('a');`));
  check("Mirror：How to use 多一句（另一个渠道的单号、能点、— = 没有、怎么配对）", await evaluate("return [...document.querySelectorAll('details')].some((d) => d.textContent.includes('Mirror shows the same booking in the other channel') && d.textContent.includes('when the Rezdy agent reference has the TripGuru order number'));"));
  await evaluate(`${cellOf("CHDZZ2")}.scrollIntoView({ block: 'center', inline: 'center' }); return 1;`);
  await sleep(200);
  await shot("orders-list-mirror-1600.png");
  await evaluate(`${cellOf("CHDZZ2")}.querySelector('[data-mirror-link]').click(); return 1;`);
  check("Mirror：点单号打开那一单的 Order details", await waitFor("location.pathname === '/orders/NPE-ZZ1001'", 20000));
  // 手机：表格在卡片里左右滑，整页不晃
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await goto(`${APP}/orders?range=all`);
  await waitFor(`${heads}.includes('Mirror')`, 60000);
  await sleep(400);
  check("Mirror 手机：整页不左右晃（表格在卡片里横滑）", await evaluate("return document.documentElement.scrollWidth <= innerWidth + 1;"));
  await evaluate(`${cellOf("CHDZZ2")}.scrollIntoView({ block: 'center', inline: 'center' }); return 1;`);
  await sleep(200);
  await shot("orders-list-mirror-phone-390.png");
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ tripguru: false, mirror: false });
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});

// ── G405 TripGuru details（Annie 2026-12-03「TripGuru 样稿动手」，样稿 9DBQ1Mzh6dzmYkeii9VRbs；后端 79a871b2）──
async function g405Details() {
  await ctl({ tripguru: true, tgBlock: true });
  await goto(`${APP}/orders/NPE-ZZ1001`);
  await waitFor("document.querySelector('[data-tripguru-details]')", 30000);
  const card = "document.querySelector('[data-tripguru-details]').closest('section')";
  const txt = await evaluate(`return ${card}.innerText.replace(/\\n+/g, ' | ');`);
  check("G405 有 tripguru 块：出一块 TRIPGURU DETAILS，原来的 Items / Internal note (TripGuru) 卡不出", await evaluate(`return ${card}.getAttribute('aria-label') === 'TripGuru details' && !document.querySelector('[data-tripguru-items]') && !document.querySelector('[data-tripguru-internal-note]');`));
  check("G405 整行宽：TripGuru details 跟卡片网格一样宽", await evaluate(`const c = ${card}.getBoundingClientRect(); const g = ${card}.parentElement.getBoundingClientRect(); return Math.abs(c.width - g.width) < 2;`), await evaluate(`return [${card}.getBoundingClientRect().width, ${card}.parentElement.getBoundingClientRect().width].join(' / ');`));
  check("G405 整单：TripGuru order ID、Reseller reference、Origin、Channel、Payment collection、Created / Updated（洛杉矶）、Internal note", ["TripGuru order ID | 7f3c2a91-1b0e-4c55-9d2e-6a1f0c8e44b2", "Reseller reference | W-20261203-118", "Origin | supplier", "Channel | api", "Payment collection | FULL_AGENT", "Created in TripGuru | Dec 3, 2026, 10:20 AM", "Updated in TripGuru | Dec 3, 2026, 10:24 AM"].every((x) => txt.includes(x)) && txt.includes("Internal note | Guest asked for 2:00 PM slot; <b>agent</b> paid."), txt);
  check("G405 纯文本：internal_note 里的 <b> 原样写出来，不变成粗体", await evaluate(`return !${card}.querySelector('b') && ${card}.textContent.includes('<b>agent</b>');`));
  check("G405 项目 1：Item 1 of 2、产品、Confirmed、Option 名字 + 代码、Date、Starts 带时区、Adult × 3、Ticket status、接客三行", ["Item 1 of 2", "Lower Antelope Canyon Admission Ticket", "Confirmed", "Option | Ken's Tours (KEN_S_TOURS)", "Date | Dec 24, 2026", "Starts | 2:00 PM (America/Phoenix)", "Quantities | Adult × 3", "Ticket status | issued", "Pickup | Wynn Hotel", "Address | 3131 S Las Vegas Blvd, Las Vegas, NV 89109", "Instructions | Wait at the north entrance."].every((x) => txt.includes(x)), txt);
  check("G405 项目 1 价格：Item sale amount、单价表、Pricing model、Contract sale、Supplier net、Reseller margin (TripGuru)、Catalog retail", ["Item sale amount | USD 327.00", "USD 109.00", "Pricing model | netRate", "Contract sale | USD 327.00", "Supplier net | USD 240.00", "Reseller margin (TripGuru) | USD 87.00", "Catalog retail | USD 327.00"].every((x) => txt.includes(x)), txt);
  check("G405 不重复：块里没有 Commission（commission_amount 12.5 不出）、没有 Wannar Travel（= Agent）、没有整单 411", !/Commission/i.test(txt) && !txt.includes("12.50") && !txt.includes("Wannar Travel") && !txt.includes("411"), txt);
  check("G405 题目照列、没答 ⇒「—」；参与人表（名字、邮箱、答案；空的人一行「—」）", txt.includes("Antelope Confirmation # | —") && txt.includes("TT # | —") && txt.includes("Passport name: LILY ZZ") && (await evaluate(`return ${card}.querySelectorAll('[data-tripguru-guests] tbody tr').length === 2;`)), txt);
  check("G405 项目 2：Extras Parking pass × 1；pickup = null ⇒ Pickup —；commercial = null ⇒ TripGuru pricing —；没有题目 / 参与人 ⇒ —", ["Item 2 of 2", "Horseshoe Bend Entry", "Extras | Parking pass × 1", "Ticket status | —", "Pickup | —", "Questions | —", "TripGuru pricing | —", "Guests | —"].every((x) => txt.includes(x)), txt);
  check("G405 Product 卡：2 products in this order … See TripGuru details below", await evaluate("return document.querySelector('main').textContent.includes('2 products in this order — the card above shows the first one. See TripGuru details and Raw TripGuru items below.');"), await evaluate("return [...document.querySelectorAll('section')].find((x) => x.getAttribute('aria-label') === 'Product')?.innerText;"));
  check("G405 How to use：TripGuru 那条换成新句（看得到价格的版本）", await evaluate("return document.body.textContent.includes('Orders from TripGuru open read-only. TripGuru details shows everything TripGuru sent for this order: each product with its status, option, start time, quantities, extras, pickup, booking questions, guests and TripGuru prices, plus the internal note, which is never shown to guests. A dash means TripGuru did not send it.') && !document.body.textContent.includes('Items shows each product with its');"));
  check("G405 电脑：两个项目都展开", await evaluate(`return [...${card}.querySelectorAll('[data-tripguru-item]')].every((it) => it.lastElementChild.getBoundingClientRect().height > 0);`));
  // 手机 390：第一个项目展开，第二个收起，点标题展开；整页不左右晃
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await goto(`${APP}/orders/NPE-ZZ1001`);
  await waitFor("document.querySelector('[data-tripguru-details]')", 30000);
  const ph = await evaluate(`const its = [...document.querySelectorAll('[data-tripguru-item]')]; const h = (it) => it.lastElementChild.getBoundingClientRect().height; return { a: h(its[0]), b: h(its[1]), sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth };`);
  check("G405 手机：第一个项目展开、第二个收起；整页不左右晃", ph.a > 0 && ph.b === 0 && ph.sw <= ph.vw, JSON.stringify(ph));
  await evaluate("document.querySelector('[data-tripguru-item=\"2\"] button').click();");
  check("G405 手机：点 Item 2 标题展开", await waitFor("document.querySelector('[data-tripguru-item=\"2\"]').lastElementChild.getBoundingClientRect().height > 0", 3000));
  await cdp("Emulation.clearDeviceMetricsOverride");
  // 没勾 money_view：后端去掉代理商 / 付款方 / 价格 ⇒ 这些行不画；Internal note 照出
  await ctl({ staffPerms: ["orders.view"] });
  await goto(`${APP}/orders/NPE-ZZ1001`);
  await waitFor("document.querySelector('[data-tripguru-details]')", 30000);
  const nm = await evaluate(`return ${card}.innerText.replace(/\\n+/g, ' | ');`);
  check("G405 没勾 money_view：没有 Reseller reference / Payment collection / Channel / Price (TripGuru) 一栏，不画一排「—」；Internal note 照出；How to use 去掉 and TripGuru prices", (!nm.includes("Reseller reference") && !nm.includes("Payment collection") && !nm.includes("Channel") && !/price \(tripguru\)/i.test(nm) && !nm.includes("USD") && nm.includes("Internal note | Guest asked") && (await evaluate("return document.body.textContent.includes('booking questions and guests, plus the internal note') && !document.body.textContent.includes('and TripGuru prices');"))), nm);
  // partner：再没有 Internal note
  await ctl({ staffPerms: null, partner: ["orders.view"] });
  await goto(`${APP}/orders/NPE-ZZ1001`);
  await waitFor("document.querySelector('[data-tripguru-details]')", 30000);
  const pt = await evaluate(`return ${card}.innerText.replace(/\\n+/g, ' | ');`);
  check("G405 partner：没有 Internal note / Reseller reference / Payment collection / 价格；项目照出", !pt.includes("Internal note") && !pt.includes("Reseller reference") && !pt.includes("Payment collection") && !/price \(tripguru\)/i.test(pt) && pt.includes("Option | Ken's Tours (KEN_S_TOURS)"), pt);
}

// ── G405 订单页（Annie 2026-12-07「1-4全部，G405动手」，preview XLENAcptjFdw7U1KPNc1ER；后端 d49f66bb）──
async function g405OrderPage() {
  const sec = (t) => `[...document.querySelectorAll('main section')].find((x) => x.getAttribute('aria-label') === '${t}')`;
  const rowsOf = (t) => `[...${sec(t)}.querySelectorAll(':scope > div > div')].map((r) => [r.children[0]?.textContent.trim(), r.children[1]?.textContent.trim()])`;
  const card = "document.querySelector('[data-rezdy-details]')?.closest('section')";
  await ctl({ partner: null, staffPerms: null, tripguru: false });
  await goto(`${APP}/orders/CHDZZ405`);
  await waitFor("document.querySelector('[data-rezdy-details]')", 60000);
  const guest = await evaluate(`return ${rowsOf("Guest")};`);
  const gi = guest.findIndex((r) => r[0] === "Other phone");
  check("G405 Guest 卡：Phone 下面一行 Other phone +1 213 555 0199", gi > 0 && guest[gi - 1][0] === "Phone" && guest[gi][1] === "+1 213 555 0199", JSON.stringify(guest));
  const prod = await evaluate(`return ${rowsOf("Product")};`);
  const pi = prod.findIndex((r) => r[0] === "Pickup address");
  check("G405 Product 卡：Location 下面 Pickup address，再下面 Pickup instructions（Rezdy 不叫 Meeting point，<b> 原样）", pi > 0 && prod[pi - 1][0] === "Location" && prod[pi][1] === "3850 S Las Vegas Blvd, Las Vegas, NV 89109" && prod[pi + 1][0] === "Pickup instructions" && prod[pi + 1][1] === "Meet at the Tour Bus Lobby, south entrance, 15 minutes early. <b>ZZ</b>" && !prod.some((r) => r[0] === "Meeting point"), JSON.stringify(prod));
  check("G405 Product 卡 Items：2 products in this order — the card above shows the first one. See Rezdy details below.", prod.some((r) => r[0] === "Items" && r[1] === "2 products in this order — the card above shows the first one. See Rezdy details below."), JSON.stringify(prod));
  check("G405 Rezdy details 取代 Ticket Breakdown，整行宽", await evaluate(`return ${card}.getAttribute('aria-label') === 'Rezdy details' && !${sec("Ticket Breakdown")} && Math.abs(${card}.getBoundingClientRect().width - ${card}.parentElement.getBoundingClientRect().width) < 2;`));
  const txt = await evaluate(`return ${card}.innerText.replace(/\\n+/g, ' | ').replace(/\\t/g, ' | ');`);
  check("G405 Booking questions：最上面两题照 Rezdy 顺序", txt.indexOf("BOOKING QUESTIONS") >= 0 && txt.indexOf("BOOKING QUESTIONS") < txt.indexOf("Item 1 of 2") && txt.includes("How did you hear about us? | Hotel concierge") && txt.includes("Special Requirements | One guest uses a cane."), txt);
  check("G405 Item 1 of 2：产品、代码、日期、时间、人数、接客四行、Adult 单价 USD 229.00 × 2、Item amount USD 458.00", ["Item 1 of 2", "Grand Canyon West Rim + Skywalk", "Product code | PYZF0H", "Date | 03/17/2027", "Tour time | 5:15 AM", "Pax | 2", "Pickup time | 4:55 AM", "Pickup location | Excalibur Hotel", "Pickup address | 3850 S Las Vegas Blvd, Las Vegas, NV 89109", "Pickup instructions | Meet at the Tour Bus Lobby", "USD 229.00", "× 2", "Item amount | USD 458.00"].every((x) => txt.includes(x)), txt);
  check("G405 Item 2 of 2：单价按代码 + 时间配到 USD 129.00；没给的 Pickup instructions 写「—」", ["Item 2 of 2", "Hoover Dam Express", "Product code | PHD7K2", "Date | 03/18/2027", "Tour time | 8:00 AM", "Pickup instructions | —", "Hoover Dam Ticket", "USD 129.00", "Item amount | USD 129.00"].every((x) => txt.includes(x)), txt);
  const guests = await evaluate(`return [...${card}.querySelectorAll('[data-rezdy-guests] tbody tr')].map((r) => r.innerText.replace(/\\s+/g, ' ').trim());`);
  check("G405 Guests：每位客人一行，回答用 · 隔开；票号只显示后 4 位 + show", guests.length === 3 && guests[0] === "1 First Name: ZZ Test · Last Name: Guest · Mobile: +1 702 555 0100" && guests[1] === "1 First Name: ZZ Test · Last Name: Friend".replace(/^1/, "2") && guests[2] === "1 Ticket number: ••••4821show" && !txt.includes("HD99004821"), JSON.stringify(guests));
  await evaluate(`[...${card}.querySelectorAll('button')].find((b) => b.textContent === 'show').click(); return 1;`);
  check("G405 点 show 显示完整票号", await waitFor(`${card}.textContent.includes('HD99004821')`, 3000));
  check("G405 Raw Rezdy 折叠块照旧在", await evaluate("return document.querySelector('main').textContent.toUpperCase().includes('RAW REZDY');"));
  check("G405 电脑：两个产品都展开", await evaluate(`return [...${card}.querySelectorAll('[data-rezdy-item-body]')].every((b) => b.getBoundingClientRect().height > 0);`));
  await g405Shot("g405-order-rezdy-details-1440.png");
  // 手机 390：第一个展开、第二个收起，点标题展开；整页不左右晃
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await goto(`${APP}/orders/CHDZZ405`);
  await waitFor("document.querySelector('[data-rezdy-details]')", 30000);
  const ph = await evaluate("const b = [...document.querySelectorAll('[data-rezdy-item-body]')].map((x) => x.getBoundingClientRect().height); return { a: b[0], b: b[1], sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth };");
  check("G405 手机：第一个产品展开、第二个收起；整页不左右晃", ph.a > 0 && ph.b === 0 && ph.sw <= ph.vw + 1, JSON.stringify(ph));
  await evaluate("document.querySelector('[data-rezdy-item=\"2\"] button').click(); return 1;");
  check("G405 手机：点 Item 2 of 2 展开", await waitFor("document.querySelector('[data-rezdy-item=\"2\"] [data-rezdy-item-body]').getBoundingClientRect().height > 0", 3000));
  await evaluate(`${card}.scrollIntoView(); return 1;`);
  await g405Shot("g405-order-rezdy-details-phone-390.png");
  await cdp("Emulation.clearDeviceMetricsOverride");
  // 没勾 money_view：没有 Unit price 列、没有 Item amount（后端不给 amount）
  await ctl({ staffPerms: ["orders.view"] });
  await goto(`${APP}/orders/CHDZZ405`);
  await waitFor("document.querySelector('[data-rezdy-details]')", 30000);
  const nm = await evaluate(`return { t: ${card}.innerText, unit: !!${card}.querySelector('[data-rezdy-unit-price]'), amt: !!${card}.querySelector('[data-rezdy-item-amount]') };`);
  check("G405 没勾 money_view：没有 Unit price 列、没有 Item amount、没有金额", !nm.unit && !nm.amt && !nm.t.includes("Unit price") && !nm.t.includes("USD") && nm.t.includes("Adult"), JSON.stringify(nm));
  // partner：看得到 Item amount（契约），没有 Unit price，票号没有 show
  await ctl({ staffPerms: null, partner: ["orders.view", "orders.money_view"] });
  await goto(`${APP}/orders/CHDZZ405`);
  await waitFor("document.querySelector('[data-rezdy-details]')", 30000);
  const pt = await evaluate(`return { t: ${card}.innerText, amt: ${card}.querySelector('[data-rezdy-item-amount]')?.innerText.replace(/\\s+/g, ' '), show: [...${card}.querySelectorAll('button')].some((b) => b.textContent === 'show'), unit: [...${card}.querySelectorAll('[data-rezdy-unit-price]')].map((x) => x.textContent) };`);
  check("G405 partner：Item amount 照出；票号只看后 4 位、没有 show", pt.amt === "Item amount USD 458.00" && !pt.show && pt.t.includes("••••4821"), JSON.stringify(pt));
  await ctl({ partner: null, staffPerms: null });
  // 新后端：options[].unit_price（后端 g405-item-unit-price 契约 2026-12-07）
  await ctl({ unitPrice: true });
  await goto(`${APP}/orders/CHDZZ405`);
  await waitFor("document.querySelector('[data-rezdy-details]')", 30000);
  const up = () => evaluate(`return [...${card}.querySelectorAll('[data-rezdy-item]')].map((it) => [...it.querySelectorAll('[data-rezdy-unit-price]')].map((x) => x.textContent.trim()));`);
  const u1 = await up();
  check("G405 单价新键：读 options[].unit_price（第 2 项 USD 135.00，不是原始的 129）；Rezdy 没给价（null）⇒「—」", JSON.stringify(u1) === JSON.stringify([["USD 229.00"], ["USD 135.00", "—"]]), JSON.stringify(u1));
  await ctl({ staffPerms: ["orders.view"] });
  await goto(`${APP}/orders/CHDZZ405`);
  await waitFor("document.querySelector('[data-rezdy-details]')", 30000);
  const u2 = await evaluate(`return { cells: ${card}.querySelectorAll('[data-rezdy-unit-price]').length, head: ${card}.innerText.includes('Unit price'), usd: ${card}.innerText.includes('USD') };`);
  check("G405 单价新键：没勾 money_view（键去掉）⇒ 没有 Unit price 列、不写 0 也不写「—」", u2.cells === 0 && !u2.head && !u2.usd, JSON.stringify(u2));
  await ctl({ staffPerms: null, partner: ["orders.view", "orders.money_view"] });
  await goto(`${APP}/orders/CHDZZ405`);
  await waitFor("document.querySelector('[data-rezdy-details]')", 30000);
  const u3 = await up();
  check("G405 单价新键：partner 照样看到每种票的单价", JSON.stringify(u3) === JSON.stringify([["USD 229.00"], ["USD 135.00", "—"]]), JSON.stringify(u3));
  await ctl({ partner: null, staffPerms: null, unitPrice: false });
  // 一个产品、第二个号码只差 +1、没有整单问题
  await goto(`${APP}/orders/CHDZZ405B`);
  await waitFor("document.querySelector('[data-rezdy-details]')", 30000);
  const b = await evaluate(`return { guest: ${rowsOf("Guest")}.map((r) => r[0]), prod: ${rowsOf("Product")}.map((r) => r[0]), q: !!document.querySelector('[data-rezdy-booking-questions]'), t: ${card}.innerText };`);
  check("G405 G421：第二个号码跟主号码只差 +1 ⇒ 不出 Other phone", !b.guest.includes("Other phone"), JSON.stringify(b.guest));
  check("G405 一个产品：Item 1 of 1；没有 Items 行；没有回答 ⇒ 不出 Booking questions", b.t.includes("Item 1 of 1") && !b.prod.includes("Items") && !b.q, JSON.stringify(b));
  // items 空 ⇒ 照旧 Ticket Breakdown；没有地址 / 第二个号码 ⇒ 不出那两行
  await goto(`${APP}/orders/CHDZZ405E`);
  await waitFor(`${sec("Ticket Breakdown")}`, 30000);
  const e = await evaluate(`return { rd: !!document.querySelector('[data-rezdy-details]'), guest: ${rowsOf("Guest")}.map((r) => r[0]), prod: ${rowsOf("Product")}.map((r) => r[0]) };`);
  check("G405 items 空 ⇒ 照旧出 Ticket Breakdown、不出 Rezdy details；没有地址 / 第二个号码不出那两行", !e.rd && !e.guest.includes("Other phone") && !e.prod.includes("Pickup address"), JSON.stringify(e));
  // 旧单（没有 items 键）照旧
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor(`${sec("Ticket Breakdown")}`, 30000);
  check("G405 旧后端（没有 items 键）⇒ 照旧 Ticket Breakdown", await evaluate("return !document.querySelector('[data-rezdy-details]');"));
  // TripGuru：Pickup address 一行；集合说明照旧叫 Meeting point（在 tgOrderFields 查过）；不出 Rezdy details
  await ctl({ tripguru: true });
  await goto(`${APP}/orders/NPE-ZZ2002`);
  await waitFor(`${sec("Product")}`, 30000);
  await sleep(300);
  const tg = await evaluate(`return { prod: ${rowsOf("Product")}, rd: !!document.querySelector('[data-rezdy-details]') };`);
  const ti = tg.prod.findIndex((r) => r[0] === "Pickup address");
  check("G405 TripGuru 单：Location 下面 Pickup address；不出 Rezdy details", ti > 0 && tg.prod[ti - 1][0] === "Location" && tg.prod[ti][1] === "3850 S Las Vegas Blvd, Las Vegas, NV 89109" && !tg.rd, JSON.stringify(tg));
  await ctl({ tripguru: false });
  // Order List：不加列；靠第二个号码对上的那一行 Guest 格下面写 Matched by other phone
  await ctl({ g405: true });
  await goto(`${APP}/orders?range=all`);
  await waitFor("document.querySelector('main table tbody tr')", 60000);
  const heads0 = await evaluate("return [...document.querySelectorAll('main thead th')].map((t) => t.textContent.trim()).join('|');");
  await evaluate("const i = document.querySelector('main input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '2135550199'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1;");
  await waitFor("document.querySelector('main [data-matched-other-phone]')", 20000);
  await sleep(300);
  const ol = await evaluate("const tr = (on) => [...document.querySelectorAll('main tbody tr')].find((r) => r.children[0]?.textContent.startsWith(on)); return { n: document.querySelectorAll('main tbody tr').length, a: tr('CHDZZ405')?.children[1].innerText.replace(/\\n+/g, ' | '), b: tr('CHDZZ406')?.children[1].innerText.replace(/\\n+/g, ' | '), heads: [...document.querySelectorAll('main thead th')].map((t) => t.textContent.trim()).join('|') };");
  check("G405 Order List：靠第二个号码对上的那一行 Guest 格写 Matched by other phone: +1 213 555 0199；主号码对上的不写；列不变", ol.n === 2 && ol.a === "ZZ Test Guest | +1 702 555 0100 | Matched by other phone: +1 213 555 0199" && ol.b === "ZZ Test Other | +1 213 555 0199" && ol.heads === heads0, JSON.stringify({ ...ol, heads0 }));
  await g405Shot("g405-order-list-other-phone-1440.png");
  await evaluate("const i = document.querySelector('main input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '7025550100'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1;");
  await waitFor("[...document.querySelectorAll('main tbody tr')].some((r) => r.children[0]?.textContent.startsWith('CHDZZ405B'))", 20000);
  await sleep(300);
  check("G405 Order List G421：只差 +1 的第二个号码不写 Matched by other phone（主号码本来就对上）", await evaluate("return !document.querySelector('main [data-matched-other-phone]');"), await evaluate("return document.querySelector('main tbody').innerText;"));
  await ctl({ g405: false });
}

// ── tg-pack-full（Annie 2026-12-03「TripGuru 样稿动手」；契约 docs/interfaces/tg-pack-full-2026-12-03.md，英文一字不差）──
async function tgPackFull(cellOf) {
  await ctl({ tripguru: true, mirror: true, sn: true, countedAs: { "NPE-ZZ1001": ["CHDSN2"], "NPE-ZZ1002": ["CHDZZ2", "CHDZZ4"] } });
  await goto(`${APP}/orders`);
  await waitFor("document.querySelector('[data-counted-on]')", 30000);
  check("tg-pack-full Order List：配上一张的 TG 行 Mirror 格「Counted on CHDSN2」，单号能点去 /orders/CHDSN2", (await evaluate(`return ${cellOf("NPE-ZZ1001", "Mirror")};`)) === "Counted on CHDSN2" && (await evaluate("return [...document.querySelectorAll('[data-counted-on] a')].some((a) => a.getAttribute('href') === '/orders/CHDSN2');")), await evaluate(`return ${cellOf("NPE-ZZ1001", "Mirror")};`));
  check("tg-pack-full Order List：配上两张写「Counted on CHDZZ2, CHDZZ4」；Rezdy 行 CHDZZ2 照旧写 NPE-ZZ1001", (await evaluate(`return ${cellOf("NPE-ZZ1002", "Mirror")};`)) === "Counted on CHDZZ2, CHDZZ4" && (await evaluate("const tr = [...document.querySelectorAll('tbody tr')].find((r) => r.querySelector('[data-mirror-cell]') && [...r.children].some((c) => c.textContent.trim() === 'CHDZZ2')); return tr?.querySelector('[data-mirror-cell]').textContent.trim();")) === "NPE-ZZ1001", await evaluate(`return ${cellOf("NPE-ZZ1002", "Mirror")};`));
  // 订单页：一张
  await goto(`${APP}/orders/NPE-ZZ1001`);
  await waitFor("document.querySelector('[data-counted-as]')", 30000);
  const one = await evaluate("const b = document.querySelector('[data-counted-as]'); const k = b.querySelector('[data-counted-as-open]'); return { text: b.querySelector('[data-counted-as-text]').textContent.replace(/\\s+/g, ' ').trim(), key: k?.textContent, href: k?.getAttribute('href'), bg: k ? getComputedStyle(k).backgroundColor : '', boxBg: getComputedStyle(b).backgroundColor, beforeManifest: !document.querySelector('[data-manifest-links]') || !!(b.compareDocumentPosition(document.querySelector('main h1')) & Node.DOCUMENT_POSITION_PRECEDING) };");
  check("tg-pack-full 订单页一张：黄框「Same booking as CHDSN2. It is handled there: Main Manifest, notes, sending.」+ 蓝色实心「Open CHDSN2」去 /orders/CHDSN2", one.text === "Same booking as CHDSN2. It is handled there: Main Manifest, notes, sending." && one.key === "Open CHDSN2" && one.href === "/orders/CHDSN2" && one.bg === "rgb(59, 130, 246)" && one.boxBg === "rgb(255, 248, 225)", JSON.stringify(one));
  check("tg-pack-full 订单页：Activity 标「from CHDSN2」、写的是 Rezdy 单的记录；★ Notes 也标", await evaluate("const a = [...document.querySelectorAll('section')].find((x) => x.getAttribute('aria-label') === 'Activity'); const n = document.querySelector('[data-staff-notes-card]'); return a.querySelector('[data-from-order]')?.textContent === 'from CHDSN2' && a.textContent.includes('ZZ Rezdy activity') && n?.querySelector('[data-from-order]')?.textContent === 'from CHDSN2';"));
  check("tg-pack-full 订单页：顶上的 Guest / Product 卡不标 from", await evaluate("return ['Guest', 'Product'].every((t) => ![...document.querySelectorAll('section')].find((x) => x.getAttribute('aria-label') === t).querySelector('[data-from-order]'));"));
  check("tg-pack-full How to use 加了契约那句（原文）", await evaluate("return document.body.textContent.includes('A TripGuru booking that is the same as a Rezdy booking shows \"Counted on CHDxxx\". Open the Rezdy booking to work on it: notes, Main Manifest and sending all use that one.');"));
  // 存 note：存到 Rezdy 单 ⇒ 绿字契约原句
  await helpers();
  await typeNote("ZZ Test refiled note");
  await evaluate(`${CARD}.querySelector('[data-staff-note-add]').click();`);
  await waitFor(`${CARD}.querySelector('[data-staff-note-added]')`, 8000);
  const saved = await evaluate(`const e = ${CARD}.querySelector('[data-staff-note-added]'); return { t: e.textContent, c: getComputedStyle(e).color, listed: ${CARD}.textContent.includes('ZZ Test refiled note') };`);
  const post = (await mockLog()).filter((e) => e.path === "/api/staff-notes" && e.method === "POST").pop();
  check("tg-pack-full ★ Notes 的产品读 GET（配上的 TG 单 ⇒ Rezdy 单的产品）：POST 带 Rezdy 单的产品 UAC01", post?.body?.product_code === "UAC01", JSON.stringify(post?.body));
  check("tg-pack-full 存 note：POST 带 TG 单号；回来带 refiled_from ⇒ 绿字「Saved on CHDSN2, where this booking is handled.」，这条出现在 ★ Notes 里", post?.body?.order_number === "NPE-ZZ1001" && saved.t === "Saved on CHDSN2, where this booking is handled." && saved.c === "rgb(31, 122, 58)" && saved.listed, JSON.stringify({ saved, post: post?.body }));
  await ctl({ refileFail: true });
  await typeNote("ZZ Test refile fails");
  await evaluate(`${CARD}.querySelector('[data-staff-note-add]').click();`);
  await waitFor(`${CARD}.querySelector('[role=alert]')`, 8000);
  check("tg-pack-full 存 note 400：红字照后端原句", await evaluate(`return ${CARD}.querySelector('[role=alert]').textContent.includes('This TripGuru booking is handled on Rezdy order CHDSN2. Open CHDSN2 and add the note there.');`), await evaluate(`return ${CARD}.querySelector('[role=alert]')?.textContent;`));
  await ctl({ refileFail: false });
  // tg-both-numbers（契约第 3 节）：GET /api/staff-notes 的 counted_as 变成列表 ⇒ ★ Notes 照样读到 Rezdy 单的产品、照样能存。
  await ctl({ countedAsList: true });
  await goto(`${APP}/orders/NPE-ZZ1001`);
  await waitFor("document.querySelector('[data-counted-as]')", 30000);
  await helpers();
  const listFrom = (await mockLog()).length;
  await typeNote("ZZ Test counted_as list");
  await evaluate(`${CARD}.querySelector('[data-staff-note-add]').click();`);
  await waitFor(`${CARD}.querySelector('[data-staff-note-added]') || ${CARD}.querySelector('[role=alert]')`, 8000);
  const listPost = (await mockLog()).slice(listFrom).filter((e) => e.path === "/api/staff-notes" && e.method === "POST").pop();
  check("tg-both-numbers：GET /api/staff-notes 的 counted_as 是列表 [CHDSN2] ⇒ ★ Notes 照样带 Rezdy 单的产品 UAC01 存，绿字 Saved on CHDSN2", listPost?.body?.product_code === "UAC01" && (await evaluate(`return ${CARD}.querySelector('[data-staff-note-added]')?.textContent;`)) === "Saved on CHDSN2, where this booking is handled.", JSON.stringify(listPost?.body));
  await ctl({ countedAsList: false });
  // 订单页：几张
  await goto(`${APP}/orders/NPE-ZZ1002`);
  await waitFor("document.querySelector('[data-counted-as]')", 30000);
  const many = await evaluate("const b = document.querySelector('[data-counted-as]'); return { text: b.querySelector('[data-counted-as-text]').textContent.replace(/\\s+/g, ' ').trim(), key: !!b.querySelector('[data-counted-as-open]'), links: [...b.querySelectorAll('[data-counted-as-link]')].map((a) => a.getAttribute('href')), from: !!document.querySelector('[data-from-order]') };");
  check("tg-pack-full 订单页几张：「This booking matches more than one Rezdy order: CHDZZ2, CHDZZ4. Open the one that is handled.」，单号能点、没有蓝键；别的卡不标 from", many.text === "This booking matches more than one Rezdy order: CHDZZ2, CHDZZ4. Open the one that is handled." && !many.key && JSON.stringify(many.links) === JSON.stringify(["/orders/CHDZZ2", "/orders/CHDZZ4"]) && !many.from, JSON.stringify(many));
  // Rezdy 单页面不出黄框
  await goto(`${APP}/orders/CHDSN2`);
  await waitFor("document.querySelector('main h1')", 30000);
  await sleep(500);
  check("tg-pack-full Rezdy 单页面（CHDSN2）：没有黄框、没有 from", await evaluate("return !document.querySelector('[data-counted-as]') && !document.querySelector('[data-from-order]');"));
}

// ── G444 旅行社邮件（preview TKhg7Amn5su1Df6HuugVYc 第 1、3、5 节；agency-mock.js）──
async function g444Checks() {
  await ctl({ partner: null, staffPerms: null, agency: true, agencyFail: false, agencyReply: "sent", agencyReset: true, mirror: false, tripguru: false, g405: false });
  // Order List 小信封
  await goto(`${APP}/orders`);
  await waitFor("document.querySelectorAll('tbody tr').length === 50");
  await helpers();
  const env = await evaluate("return [...document.querySelectorAll('tbody tr')].filter(tr => tr.querySelector('[data-agency-envelope]')).map(tr => tr.querySelector('a').textContent);");
  check("G444 Order List：has_agency_email 的单号旁边小信封（CHDZZ1、CHDZZ3），别的没有；鼠标提示 Has agency emails", env.join() === "CHDZZ1,CHDZZ3" && (await evaluate("return document.querySelector('[data-agency-envelope]').title === 'Has agency emails';")), JSON.stringify(env));
  check("G444 Order List How to use 加了信封那句", await evaluate("return document.body.textContent.includes('An envelope next to an order number means the order has agency emails. Open the order to read them at the bottom of the page.');"));
  // 订单页
  const card = "document.querySelector('[data-agency-emails=card]')";
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor(`${card} && ${card}.querySelector('[data-agency-row]')`, 30000);
  await helpers();
  const c = await evaluate(`const s = ${card}; const secs = [...document.querySelectorAll('main section')]; return { last: secs[secs.length - 1] === s || !secs.slice(secs.indexOf(s) + 1).some(x => !s.contains(x)), title: [...s.querySelector('h3').childNodes].filter(n => n.nodeName !== 'BUTTON').map(n => n.textContent).join(' ').replace(/\\s+/g,' ').trim(), rows: [...s.querySelectorAll('[data-agency-row]')].map(r => r.textContent.replace(/\\s+/g,' ').trim()) };`);
  check("G444 订单页：最下面单独一块 Agency emails 3；新的在前，每行 时间 · 发件地址 · 主题 · 📎", c.last && c.title === "Agency emails 3" && c.rows.length === 3 && c.rows[0].startsWith("12/12 09:14") && c.rows[0].includes("info@zztest-agency.com") && c.rows[0].includes("12-12 SR list") && c.rows[0].includes("📎 1") && c.rows[1].startsWith("12/12 07:05") && c.rows[2].startsWith("12/11 16:02") && !c.rows[2].includes("📎"), JSON.stringify(c));
  check("G444 订单页 How to use 加了 Agency emails 那句（英文）", await evaluate("return document.querySelector('[data-order-howto]').textContent.includes('Agency emails at the bottom of the page are emails from agencies and partners that mention this order.');"));
  // 老信：没附件 + 灰字
  // 名单信（后端判据：附件里的单号全挂）：Also on 20 张，先列 8 个 + 「+12 more」，点开全列，折行不撑破卡片。
  await evaluate(`${card}.querySelectorAll('[data-agency-row]')[1].click();`);
  await waitFor(`${card}.querySelector('[data-agency-also]')`);
  const al = await evaluate(`const s = ${card}; const a = s.querySelector('[data-agency-also]'); return { label: a.firstElementChild.textContent, n: a.querySelectorAll('a').length, more: a.querySelector('[data-agency-also-more]')?.textContent, fits: a.getBoundingClientRect().right <= s.getBoundingClientRect().right + 1 && s.scrollWidth <= s.clientWidth + 1 };`);
  await evaluate(`${card}.querySelector('[data-agency-also-more]').click();`);
  await sleep(200);
  const al2 = await evaluate(`const s = ${card}; const a = s.querySelector('[data-agency-also]'); const tops = new Set([...a.querySelectorAll('a')].map(x => Math.round(x.getBoundingClientRect().top))); return { n: a.querySelectorAll('a').length, more: a.querySelector('[data-agency-also-more]')?.textContent, rows: tops.size, fits: s.scrollWidth <= s.clientWidth + 1 && a.getBoundingClientRect().right <= s.getBoundingClientRect().right + 1 };`);
  check("G444 名单信挂 21 张：Also on (20): 先列 8 个 + 「+12 more」，点开 20 个、折成几行、不撑破卡片，键变 Show less", al.label === "Also on (20):" && al.n === 8 && al.more === "+12 more" && al.fits && al2.n === 20 && al2.more === "Show less" && al2.rows >= 2 && al2.fits, JSON.stringify({ al, al2 }));
  await evaluate(`${card}.querySelectorAll('[data-agency-row]')[2].click();`);
  await waitFor(`${card}.querySelector('[data-agency-old]')`);
  check("G444 12/12 以前的老信：灰字 Received before 12/12/2026: only the reply text was kept, no attachments.；没有 Also on（只挂这一张）", await evaluate(`const s = ${card}; return s.querySelector('[data-agency-old]')?.textContent === 'Received before 12/12/2026: only the reply text was kept, no attachments.' && !s.querySelector('[data-agency-also]') && !s.querySelector('[data-agency-attachment]');`));
  // 一次只展开一封
  await evaluate(`${card}.querySelectorAll('[data-agency-row]')[0].click();`);
  await sleep(200);
  const o = await evaluate(`const s = ${card}; return { open: s.querySelectorAll('[data-agency-open]').length, att: [...s.querySelectorAll('[data-agency-attachment]')].map(a => [a.getAttribute('href'), a.textContent.replace(/\\s+/g,' ').trim()]), also: [...s.querySelectorAll('[data-agency-also] a')].map(a => [a.textContent, a.getAttribute('href')]), reps: [...s.querySelectorAll('[data-agency-reply]')].map(r => r.textContent.replace(/\\s+/g,' ').trim()), sub: s.textContent.includes('Sends to info@zztest-agency.com · Subject: Re: 12-12 SR list') };`);
  check("G444 展开：一次只开一封；附件 SR list.xlsx 18 KB 链到 /booking-notes/agency/attachments/12；Also on 别的单（CHDZZ3、T02）能点；Replies 带 Sent；写明发到哪、主题 Re: …", o.open === 1 && o.att.length === 1 && o.att[0][0] === "/booking-notes/agency/attachments/12" && o.att[0][1].includes("SR list.xlsx") && o.att[0][1].includes("18 KB") && o.also.map((x) => x[0]).join() === "CHDZZ3,T02" && o.also[0][1] === "/orders/CHDZZ3" && o.reps.length === 1 && o.reps[0].includes("ZZ Test Staff") && o.reps[0].includes("Sent") && o.sub, JSON.stringify(o));
  // 回复：400 红字 detail 原文
  await ctl({ agencyReply: "400" });
  await evaluate(`$setValue(${card}.querySelector('[data-agency-reply-text]'), '@Lily ZZ Test');`);
  await evaluate(`${card}.querySelector('[data-agency-send]').click();`);
  await waitFor(`${card}.querySelector('[data-agency-result]')`, 8000);
  const bad = await evaluate(`const p = ${card}.querySelector('[data-agency-result]'); return { tone: p.dataset.agencyResult, text: p.textContent, color: getComputedStyle(p).color, kept: ${card}.querySelector('[data-agency-reply-text]').value };`);
  check("G444 回复 400：红字 Not sent: + detail 原文，写的字留着", bad.tone === "bad" && bad.text === "Not sent: Replies to agencies cannot mention colleagues. Remove the @mention." && bad.color === "rgb(220, 38, 38)" && bad.kept === "@Lily ZZ Test", JSON.stringify(bad));
  // 回复：发送失败（status failed）红字
  await ctl({ agencyReply: "failed" });
  await evaluate(`$setValue(${card}.querySelector('[data-agency-reply-text]'), 'ZZ Test try');`);
  await evaluate(`${card}.querySelector('[data-agency-send]').click();`);
  await waitFor(`${card}.querySelector('[data-agency-result]')?.textContent.startsWith('Not sent.')`, 8000);
  check("G444 回复发失败（status failed）：红字 Not sent. The email did not go out; try again.；Replies 里那条写 Not sent", await evaluate(`const s = ${card}; return s.querySelector('[data-agency-result]').textContent === 'Not sent. The email did not go out; try again.' && [...s.querySelectorAll('[data-agency-reply]')].some(r => r.textContent.includes('ZZ Test try') && r.textContent.includes('Not sent'));`));
  // 回复成功
  await ctl({ agencyReply: "sent" });
  const b0 = (await mockLog()).length;
  await evaluate(`$setValue(${card}.querySelector('[data-agency-reply-text]'), 'ZZ Test thanks');`);
  await evaluate(`${card}.querySelector('[data-agency-send]').click();`);
  await waitFor(`${card}.querySelector('[data-agency-result]')?.dataset.agencyResult === 'ok'`, 8000);
  const post = (await since(b0, (e) => e.path === "/booking-notes/agency/reply")).pop();
  const ok = await evaluate(`const s = ${card}; const p = s.querySelector('[data-agency-result]'); return { text: p.textContent, color: getComputedStyle(p).color, box: s.querySelector('[data-agency-reply-text]').value, reps: s.querySelectorAll('[data-agency-reply]').length };`);
  check("G444 回复成功：POST {note_id 8061, body}，绿字 Sent to info@zztest-agency.com，框清空，重读后 Replies 多一条", post?.body?.note_id === 8061 && post.body.body === "ZZ Test thanks" && ok.text === "Sent to info@zztest-agency.com" && ok.color === "rgb(22, 163, 74)" && ok.box === "" && ok.reps === 3, JSON.stringify({ post, ok }));
  // 没有信 / 读不到
  await goto(`${APP}/orders/CHDZZ8J8VYD`);
  await waitFor(`${card} && !${card}.textContent.includes('Loading…')`, 30000);
  check("G444 没有旅行社信的单：卡片照出，写 No agency emails for this order.", await evaluate(`return ${card}.querySelector('[data-agency-empty]')?.textContent === 'No agency emails for this order.';`));
  await ctl({ agencyFail: true });
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor(`${card} && ${card}.querySelector('[data-agency-error]')`, 30000);
  check("G444 读不到：红字 Could not load agency emails.", await evaluate(`return ${card}.querySelector('[data-agency-error]').textContent === 'Could not load agency emails.';`));
  // partner 不出
  await ctl({ agencyFail: false, partner: ["orders.view", "messages.view", "messages.reply"] });
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor("document.querySelector('main h1')", 30000);
  await sleep(1200);
  check("G444 partner：订单页不出 Agency emails", !(await evaluate(`return !!${card};`)));
  // 手机：回复框默认收起，点 Reply 展开
  await ctl({ partner: null });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await goto(`${APP}/orders/CHDTESTORDER1`);
  await waitFor(`${card} && ${card}.querySelector('[data-agency-row]')`, 30000);
  await evaluate(`${card}.querySelector('[data-agency-row]').click();`);
  await waitFor(`${card}.querySelector('[data-agency-open]')`);
  const ph = await evaluate(`const s = ${card}; const vis = (e) => !!e && getComputedStyle(e).display !== 'none'; return { form: vis(s.querySelector('[data-agency-reply-form]')), btn: vis(s.querySelector('[data-agency-phone-reply]')), i: vis(s.querySelector('[data-phone-info]')), wide: document.documentElement.scrollWidth <= innerWidth + 1 };`);
  await evaluate(`${card}.querySelector('[data-agency-phone-reply]').click();`);
  await sleep(200);
  const ph2 = await evaluate(`const s = ${card}; return getComputedStyle(s.querySelector('[data-agency-reply-form]')).display !== 'none' && !s.querySelector('[data-agency-phone-reply]');`);
  check("G444 手机：卡片标题后有「i」；回复框默认收起、有 Reply 键，点了才展开；整页不左右晃", ph.i && !ph.form && ph.btn && ph.wide && ph2, JSON.stringify({ ph, ph2 }));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ agency: false });
}

/** G405 截图：设了 SHOT_DIR 才存（同上面几段的做法）。 */
async function g405Shot(name) {
  const dir = process.env.SHOT_DIR;
  if (!dir) return;
  const fsx = require("fs");
  fsx.mkdirSync(dir, { recursive: true });
  const r = await cdp("Page.captureScreenshot", { format: "png" });
  fsx.writeFileSync(path.join(dir, name), Buffer.from(r.data, "base64"));
}
