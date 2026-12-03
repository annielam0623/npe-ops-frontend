// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /sales-report（2026-11-29 改版：By product / By agent 两个视角）。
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
  require("fs").writeSync(1, `${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  → ${detail}` : ""}
`);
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
    await halfScreenChecks({ cdp, evaluate, openPage, check, sleep, url: `${APP}/sales-report`, sel: "table", label: "Sales Report", fitAt: [1920, 950], narrowAt: [{ width: 760, max: 720 }], scrollAt: [640] });
  } finally {
    ws.close();
    chrome.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

// ── Sales Report 检查（拼在上面 harness 后面运行） ──
// 数字来自 sales-mock.js 的 FACTS：第 k 期（W1 = 1）每条事实 o×k 单、每单 2 人、$ = 人数×单价 + 0.13；两条以上合计时 Orders ×0.9 取整（去重）。
async function since(before, filter) {
  return (await mockLog()).slice(before).filter(filter);
}
const SEL = `${SELECT_HELPERS}
window.$trs = (key) => [...document.querySelectorAll('tbody tr')].filter((tr) => tr.dataset.node === key);
window.$vals = (key, metric) => $trs(key).flatMap((tr) => [...tr.querySelectorAll('td[data-metric="' + metric + '"]')].map((td) => td.textContent.trim()));
window.$tot = (key, metric) => { const td = $trs(key).map((tr) => tr.querySelector('td[data-total="' + metric + '"]')).find(Boolean); return td ? td.textContent.trim() : null; };
window.$gvals = (metric) => [...document.querySelectorAll('tr[data-grand] td[data-metric="' + metric + '"]')].map((td) => td.textContent.trim());
window.$byText = (sel, text) => [...document.querySelectorAll(sel)].find((e) => e.textContent.trim().startsWith(text));
window.$lbl = (td) => td.textContent.trim().replace(/^[▸▾]\\s*/, '').replace(/\\s+/g, ' ');
window.$nodes = (depth) => [...document.querySelectorAll('tbody tr[data-node]')].filter((tr) => tr.querySelector('td[data-lbl]') && (depth === undefined || tr.dataset.depth === String(depth))).map((tr) => $lbl(tr.querySelector('td[data-lbl]')));
window.$keys = () => [...new Set([...document.querySelectorAll('tbody tr[data-node]')].map((tr) => tr.dataset.node))];
window.$toggle = (key) => $trs(key)[0].querySelector('button[aria-expanded]').click();
window.$heads = () => [...document.querySelectorAll('thead tr')].map((tr) => [...tr.children].map((th) => th.textContent.trim().replace(/\\s+/g, ' ')));
window.$on = () => [...document.querySelectorAll('[aria-pressed=true]')].map((b) => b.textContent.trim());
`;
const isProd = (e) => e.path === "/api/sales-report/by-product";
const isAgents = (e) => e.path === "/api/sales-report/by-agent";
const isReport = (e) => isProd(e) || isAgents(e);
const metricOf = (e) => new URLSearchParams(e.query).get("metric");
// 一次刷新：三个指标各一次（dev 的 StrictMode 可能让同一个请求多发一次）。
const threeMetrics = (list) => new Set(list.map(metricOf)).size === 3 && list.length <= 6 && ["orders", "pax", "amount"].every((k) => list.some((e) => metricOf(e) === k));

// 路径同 lib/sales-report-tree.ts：后端每层的 key 用 / 连（部分 bus…、块 g:<group id>、节 = 名字、代理商 = 名字）。
const K = {
  bus: "bus",
  ant: "bus/g:3",
  upper: "bus/g:3/UPPER",
  upperGyg: "bus/g:3/UPPER/GetYourGuide",
  wr: "bus/g:4",
  rt: "bus/g:4/Roundtrip shuttle",
  md: "bus/g:9",
  kens: "tickets/g:20",
  chd: "admin_fee/g:30",
};

async function settle() {
  await waitFor("!document.body.textContent.includes('Loading...')");
  await sleep(300);
  await evaluate(SEL);
}

async function run() {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const [y, m] = today.split("-").map(Number);
  await goto(`${APP}/sales-report`);
  await waitFor("document.querySelector('tr[data-node]')");
  await helpers();
  await evaluate(SEL);

  // ── 默认：By product、All three、每行三行、本月按周 ──
  let log = (await mockLog()).filter(isReport);
  check("默认 By product：三个指标各请求 /by-product 一次，周期参数相同（本月按周）", log.every(isProd) && threeMetrics(log) && log.every((e) => e.query.includes(`granularity=week&year=${y}&month=${m}`)), JSON.stringify(log.map((e) => e.query)));
  check("默认：By product、All three、3 rows per line、Week 选中", await evaluate("const on = $on(); return on.includes('By product') && on.includes('All three') && on.includes('3 rows per line') && on.includes('Week');"));
  check("周期按钮：Day / Week / Month / Quarter / Half-year / Year / Custom", JSON.stringify(await evaluate("return [...document.querySelector('[aria-label=\"Period type\"]').children].map((b) => b.textContent.trim());")) === JSON.stringify(["Day", "Week", "Month", "Quarter", "Half-year", "Year", "Custom"]));
  // 固定到 2026 年 10 月，后面的数字才可预期
  await evaluate("await $sel(document.querySelector('[aria-label=Year]'), '2026'); await $sel(document.querySelector('[aria-label=Month]'), '10');");
  await sleep(500);
  await waitFor("$heads()[0] && $heads()[0].includes('W5')");
  await settle();

  const heads = await evaluate("return $heads();");
  check("表头：Part › Line / Supplier › Section › Agent | Count | W1…W5 | Total", JSON.stringify(heads[0]) === JSON.stringify(["Part › Line / Supplier › Section › Agent", "Count", "W1", "W2", "W3", "W4", "W5", "Total"]), JSON.stringify(heads));
  check("四部分照后端顺序 Bus Tour / Tickets / Admin fee（名字 CHD）/ Not on Main Manifest", JSON.stringify(await evaluate("return $nodes(0);")) === JSON.stringify(["Bus Tour", "Tickets - SelfDrive", "CHD", "Not on Main Manifest"]), JSON.stringify(await evaluate("return $nodes(0);")));
  check("S2 A：各部分打开到线 / 供应商，照后端顺序（同 7 Days）；节和代理商收起", JSON.stringify(await evaluate("return $nodes(1);")) === JSON.stringify(["Antelope Canyon", "West Rim", "KensTours", "HoganHiking", "CHD", "Gift Vouchers"]) && (await evaluate("return $nodes(2).length === 0;")), JSON.stringify(await evaluate("return $nodes();")));
  check("后端不给的三项全 0 的线（Old Line）不出现", await evaluate("return !$nodes().includes('Old Line');"));
  check("只显示名字：没有产品码，也没有「For checking against the old report」对账行（S6 A）", await evaluate("const t = document.querySelector('table').textContent; return !/[A-Z]{3}\\d{3}/.test(t) && !t.includes('For checking against the old report') && !t.includes('not in Products');"));
  check("表头附近写着口径（G401 后端原文）：Orders / Pax 只算 confirmed、同 Main Manifest，$ 只算 confirmed（USD）、Range", await evaluate("const t = document.querySelector('[data-basis]').textContent; return t.includes('Orders / Pax: Confirmed bookings only (same as Main Manifest)') && !t.includes('pending') && t.includes('$ Amount: Confirmed bookings only (USD)') && t.includes('Range: 2026-10-01 → 2026-10-31');"));
  check("按钮里没有蓝色（只有 Custom 的 Show 是提交键，现在不在）", await evaluate("return [...document.querySelectorAll('main button')].every((b) => getComputedStyle(b).backgroundColor !== 'rgb(59, 130, 246)');"));

  // ── 展开到节、代理商；数字 ──
  await evaluate(`$toggle(${JSON.stringify(K.ant)});`);
  await sleep(150);
  await evaluate(SEL);
  check("点开 Antelope Canyon：UPPER / LOWER / Outbound shuttle / Inbound shuttle（后端顺序）", JSON.stringify(await evaluate("return $nodes(2);")) === JSON.stringify(["UPPER", "LOWER", "Outbound shuttle", "Inbound shuttle"]), JSON.stringify(await evaluate("return $nodes(2);")));
  await evaluate(`$toggle(${JSON.stringify(K.upper)});`);
  await sleep(150);
  check("点开 UPPER：代理商按 $ 从多到少（GetYourGuide 在 Viator 前）", JSON.stringify(await evaluate("return $nodes(3);")) === JSON.stringify(["GetYourGuide", "Viator"]), JSON.stringify(await evaluate("return $nodes(3);")));
  check("UPPER 的 Orders 用后端去重的数：4/9/13/18/22，合计 66（下面相加是 5/10/15/20/25）", JSON.stringify(await evaluate(`return $vals(${JSON.stringify(K.upper)}, 'orders');`)) === JSON.stringify(["4", "9", "13", "18", "22"]) && (await evaluate(`return $tot(${JSON.stringify(K.upper)}, 'orders');`)) === "66");
  check("UPPER › GetYourGuide：Orders 3…15 合计 45，Pax 6 起，$ $474.13 起", JSON.stringify(await evaluate(`return $vals(${JSON.stringify(K.upperGyg)}, 'orders');`)) === JSON.stringify(["3", "6", "9", "12", "15"]) && (await evaluate(`return $tot(${JSON.stringify(K.upperGyg)}, 'orders');`)) === "45" && (await evaluate(`return $vals(${JSON.stringify(K.upperGyg)}, 'pax')[0];`)) === "6" && (await evaluate(`return $vals(${JSON.stringify(K.upperGyg)}, 'amount')[0];`)) === "$474.13");
  check("代理商行没有 ▸（最底层）", await evaluate(`return !$trs(${JSON.stringify(K.upperGyg)})[0].querySelector('button[aria-expanded]');`));
  await evaluate(`$toggle(${JSON.stringify(K.wr)});`);
  await sleep(150);
  await evaluate(SEL);
  check("West Rim：BUS TOUR、Roundtrip shuttle 一行；三项全 0 的 SUNSET 不画", (await evaluate(`return $keys().filter((k) => k.startsWith(${JSON.stringify(K.wr + "/")}) && k.split('/').length === 3).map((k) => k.split('/')[2]);`)).join() === "BUS TOUR,Roundtrip shuttle");
  check("Roundtrip shuttle：$ 第一周 $98.13", (await evaluate(`return $vals(${JSON.stringify(K.rt)}, 'amount')[0];`)) === "$98.13");
  check("G401：只有 pending 的 Multi-day 后端不再给 ⇒ 不出这一行", (await evaluate(`return $trs(${JSON.stringify(K.md)}).length;`)) === 0);
  await evaluate(`$toggle(${JSON.stringify(K.kens)}); $toggle(${JSON.stringify(K.chd)});`);
  await sleep(150);
  check("Tickets 供应商 KensTours 直接是代理商（没有节）：Viator、Headout", (await evaluate(`return $keys().filter((k) => k.startsWith(${JSON.stringify(K.kens + "/")})).map((k) => k.split('/')[2]);`)).join() === "Viator,Headout");
  check("Admin fee › CHD 下面是代理商：Direct（$ 多）在 NPE.com 前", (await evaluate(`return $keys().filter((k) => k.startsWith(${JSON.stringify(K.chd + "/")})).map((k) => k.split('/')[2]);`)).join() === "Direct,NPE.com");
  check("Grand total：Orders 第一周 28（后端去重；G401 不含只 pending 的单），Pax 64", (await evaluate("return $gvals('orders')[0];")) === "28" && (await evaluate("return $gvals('pax')[0];")) === "64", JSON.stringify([await evaluate("return $gvals('orders')[0];"), await evaluate("return $gvals('pax')[0];")]));
  await evaluate(`$toggle(${JSON.stringify(K.bus)});`);
  await sleep(150);
  check("收起 Bus Tour：下面的线都不见了，Tickets 照旧", await evaluate("return !$keys().some((k) => k.startsWith('bus/')) && $keys().includes('tickets/g:20');"));
  await evaluate(`$toggle(${JSON.stringify(K.bus)});`);
  await sleep(150);
  check("再打开 Bus Tour：里面原来开着的 Antelope Canyon / UPPER 仍开着", await evaluate(`return $keys().includes(${JSON.stringify(K.upperGyg)});`));

  // ── Collapse all / Expand all ──
  await evaluate("$byText('button', 'Collapse all').click();");
  await sleep(150);
  check("Collapse all：只剩四部分 + Grand total", JSON.stringify(await evaluate("return $nodes();")) === JSON.stringify(["Bus Tour", "Tickets - SelfDrive", "CHD", "Not on Main Manifest"]) && (await evaluate("return !!document.querySelector('tr[data-grand]');")));
  await evaluate("$byText('button', 'Expand all').click();");
  await sleep(200);
  check("Expand all：一直开到代理商（各部分的代理商都出来）", await evaluate("const k = $keys(); return k.includes('bus/g:4/BUS TOUR/GetYourGuide') && k.includes('tickets/g:21/Direct') && k.includes('admin_fee/g:30/NPE.com') && k.includes('other/g:40/Viator');"));

  // ── Count 开关：只换显示，不重新请求 ──
  let before = (await mockLog()).length;
  await evaluate("$byText('button', 'Orders').click();");
  await waitFor("$heads()[0] && !$heads()[0].includes('Count')");
  await sleep(300);
  check("Count = Orders：不重新请求，表头没有 Count 列，每行一行", (await since(before, isReport)).length === 0 && (await evaluate(`return $trs(${JSON.stringify(K.upper)}).length;`)) === 1 && (await evaluate(`return $vals(${JSON.stringify(K.upper)}, 'orders').join();`)) === "4,9,13,18,22");
  await evaluate("$byText('button', '$ Amount').click();");
  await sleep(200);
  check("Count = $ Amount：只有 $ 格子", (await evaluate(`return $vals(${JSON.stringify(K.upperGyg)}, 'amount')[0];`)) === "$474.13" && (await evaluate(`return $vals(${JSON.stringify(K.upperGyg)}, 'orders').length;`)) === 0);
  await evaluate("$byText('button', 'Pax').click();");
  await sleep(200);
  check("Count = Pax：整数", (await evaluate(`return $vals(${JSON.stringify(K.upperGyg)}, 'pax').join();`)) === "6,12,18,24,30");
  await evaluate("$byText('button', 'All three').click();");
  await waitFor("$heads()[0].includes('Count')");

  // ── 三种排法 ──
  await evaluate("$byText('button', '3 columns per period').click();");
  await sleep(200);
  const hc = await evaluate("return $heads();");
  check("3 columns per period：两行表头，Orders / Pax / $ 子列", hc.length === 2 && hc[0].includes("W5") && hc[1].filter((x) => x === "Orders").length === 6 && hc[1].filter((x) => x === "$").length === 6, JSON.stringify(hc));
  check("3 columns per period：一行 18 个数字格（5 期 × 3 + 3 个合计）", await evaluate(`return $trs(${JSON.stringify(K.upper)}).length === 1 && $trs(${JSON.stringify(K.upper)})[0].querySelectorAll('td[data-metric], td[data-total]').length === 18;`));
  await evaluate("$byText('button', 'Totals only').click();");
  await sleep(200);
  check("Totals only：只有三个合计列", JSON.stringify((await evaluate("return $heads();"))[0].map((x) => x.replace(/incl\. pending|confirmed/g, ""))) === JSON.stringify(["Part › Line / Supplier › Section › Agent", "Orders", "Pax", "$ Amount"]));
  await evaluate("$byText('button', '3 rows per line').click();");
  await sleep(200);

  // ── 导出 ──
  await evaluate(`
    window.__blob = null; window.__download = null;
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { window.__blob = b; return orig(b); };
    HTMLAnchorElement.prototype.click = function () { window.__download = this.download; };
  `);
  await evaluate("$byText('button', '⬇ Export CSV').click();");
  await sleep(250);
  let csv = (await evaluate("return await window.__blob.text();")).replace(/^﻿/, "");
  let lines = csv.split("\r\n");
  check("Export CSV：文件名 sales-report_by-product_2026-10-01_2026-10-31_all-three.csv", (await evaluate("return window.__download;")) === "sales-report_by-product_2026-10-01_2026-10-31_all-three.csv", String(await evaluate("return window.__download;")));
  check("导出表头：Row type, Part, Line / Supplier, Section, Agent，每期三列", lines[0].startsWith("Row type,Part,Line / Supplier,Section,Agent,W1 Orders (confirmed),W1 Pax (confirmed),") && lines[0].includes("W1 $ Amount (USD, confirmed)"), lines[0]);
  const gygLine = lines.find((l) => l.startsWith("Agent,Bus Tour,Antelope Canyon,UPPER,GetYourGuide,"));
  check("导出代理商行：各层名字分列、$ 是纯数字（474.13）", !!gygLine && gygLine.startsWith("Agent,Bus Tour,Antelope Canyon,UPPER,GetYourGuide,3,6,474.13,"), gygLine);
  check("导出：Tickets 代理商行 Section 空着；收起的行也导出；没有 Old Line；最后一行 Grand total", lines.some((l) => l.startsWith("Agent,Tickets - SelfDrive,KensTours,,Viator,")) && !csv.includes("Old Line") && lines[lines.length - 1].startsWith("Grand total,"));

  // ── By agent ──
  before = (await mockLog()).length;
  await evaluate("$byText('button', 'By agent').click();");
  await waitFor("$heads()[0] && $heads()[0][0].startsWith('Agent')");
  await settle();
  const ag = await since(before, isReport);
  check("By agent：三个指标各请求 /api/sales-report/by-agent，周期同一个", ag.every(isAgents) && threeMetrics(ag) && ag.every((e) => e.query.includes("granularity=week&year=2026&month=10")), JSON.stringify(ag.map((e) => e.path + e.query)));
  check("By agent 表头：Agent › Part › Line / Supplier › Section", (await evaluate("return $heads()[0][0];")) === "Agent › Part › Line / Supplier › Section");
  check("S3 A：每家一行、全部收起，按 $ 从多到少（照 $ 那次的后端顺序）", JSON.stringify(await evaluate("return $nodes();")) === JSON.stringify(["GetYourGuide", "Viator", "Direct", "Headout", "Klook", "NPE.com"]), JSON.stringify(await evaluate("return $nodes();")));
  check("GetYourGuide 合计 $35,791.95", (await evaluate("return $tot('GetYourGuide', 'amount');")) === "$35,791.95", await evaluate("return $tot('GetYourGuide', 'amount');"));
  await evaluate("$toggle('Direct');");
  await sleep(150);
  await evaluate(SEL);
  check("点开 Direct：Bus Tour / Tickets / CHD 三部分", JSON.stringify(await evaluate("return $nodes(1);")) === JSON.stringify(["Bus Tour", "Tickets - SelfDrive", "CHD"]));
  await evaluate("$toggle('Direct/bus');");
  await sleep(150);
  check("Direct › Bus Tour：线只有 Antelope Canyon（G401：只 pending 的 Multi-day 不再列）", JSON.stringify(await evaluate("return $nodes(2);")) === JSON.stringify(["Antelope Canyon"]));
  await evaluate("$toggle('Direct/bus/g:3');");
  await sleep(150);
  check("Direct › Bus Tour › Antelope Canyon：节 LOWER（最底层，没有 ▸）", JSON.stringify(await evaluate("return $nodes(3);")) === JSON.stringify(["LOWER"]) && (await evaluate("return !$trs('Direct/bus/g:3/LOWER')[0].querySelector('button[aria-expanded]');")));
  await evaluate("$toggle('Viator');");
  await sleep(150);
  check("Viator：Bus Tour / Tickets / Not on Main Manifest（第四部分排最后）", (await evaluate("return $keys().filter((k) => k.startsWith('Viator/') && k.split('/').length === 2).map((k) => k.split('/')[1]).join();")) === "bus,tickets,other");
  await evaluate("$toggle('Klook');");
  await sleep(100);
  await evaluate("$toggle('Klook/bus');");
  await sleep(100);
  await evaluate("$toggle('Klook/bus/g:4');");
  await sleep(150);
  check("Klook › West Rim：只有 Roundtrip shuttle", (await evaluate("return $keys().filter((k) => k.startsWith('Klook/bus/g:4/')).join();")) === "Klook/bus/g:4/Roundtrip shuttle");
  await evaluate("$byText('button', '⬇ Export CSV').click();");
  await sleep(250);
  csv = (await evaluate("return await window.__blob.text();")).replace(/^﻿/, "");
  lines = csv.split("\r\n");
  check("By agent 导出：文件名 by-agent，列 Agent, Part, Line / Supplier, Section", (await evaluate("return window.__download;")) === "sales-report_by-agent_2026-10-01_2026-10-31_all-three.csv" && lines[0].startsWith("Row type,Agent,Part,Line / Supplier,Section,") && lines.some((l) => l.startsWith("Section,Direct,Bus Tour,Antelope Canyon,LOWER,")));

  before = (await mockLog()).length;
  await evaluate("$byText('button', 'By product').click();");
  await waitFor("$heads()[0] && $heads()[0][0].startsWith('Part')");
  await settle();
  check("切回 By product：重新请求 /by-product；刚才展开的样子还在（Expand all 的状态）", (await since(before, isReport)).every(isProd) && (await evaluate(`return $keys().includes(${JSON.stringify(K.upperGyg)});`)));

  // ── 周期 ──
  before = (await mockLog()).length;
  await evaluate("$byText('button', 'Day').click();");
  await waitFor("$heads()[0].includes('31')");
  let q = await since(before, isProd);
  check("S4 A · Day：granularity=day&year&month，一天一列 1…31 + Total", threeMetrics(q) && q.every((e) => e.query.includes("granularity=day&year=2026&month=10")) && JSON.stringify((await evaluate("return $heads();"))[0].slice(2)) === JSON.stringify([...Array.from({ length: 31 }, (_, i) => String(i + 1)), "Total"]), JSON.stringify(q.map((e) => e.query)));
  check("Day：有 Year 和 Month 下拉", await evaluate("return !!document.querySelector('[aria-label=Year]') && !!document.querySelector('[aria-label=Month]');"));
  before = (await mockLog()).length;
  await evaluate("$byText('button', 'Half-year').click();");
  await waitFor("$heads()[0].includes('H2')");
  q = await since(before, isProd);
  check("S5 A · Half-year：granularity=half&year，两列 H1 / H2，没有 Month 下拉", threeMetrics(q) && q.every((e) => e.query.includes("granularity=half&year=2026")) && JSON.stringify((await evaluate("return $heads();"))[0].slice(2)) === JSON.stringify(["H1", "H2", "Total"]) && (await evaluate("return !document.querySelector('[aria-label=Month]');")));
  before = (await mockLog()).length;
  await evaluate("$byText('button', 'Month').click();");
  await waitFor("$heads()[0].includes('Dec')");
  q = await since(before, isProd);
  check("Month：granularity=month&year，Jan…Dec", threeMetrics(q) && q.every((e) => e.query.includes("granularity=month&year=2026")));
  before = (await mockLog()).length;
  await evaluate("$byText('button', 'Quarter').click();");
  await waitFor("$heads()[0].includes('Q4')");
  q = await since(before, isProd);
  check("Quarter：granularity=quarter，Q1…Q4", threeMetrics(q) && q.every((e) => e.query.includes("granularity=quarter&year=2026")));
  before = (await mockLog()).length;
  await evaluate("$byText('button', 'Year').click();");
  await waitFor("$heads()[0].includes('2024')");
  q = await since(before, isProd);
  check("Year：granularity=year&years=3，最近三年", threeMetrics(q) && q.every((e) => e.query.includes("granularity=year&year=2026&years=3")));
  before = (await mockLog()).length;
  await evaluate("await $sel(document.querySelector('[aria-label=\"Years shown\"]'), '5');");
  await waitFor("$heads()[0].includes('2022')");
  check("Years shown = 5：years=5", (await since(before, isProd)).every((e) => e.query.includes("years=5")));

  await evaluate("$byText('button', 'Custom').click();");
  await waitFor("document.querySelector('[aria-label=\"Start date\"]')");
  await sleep(300);
  check("Custom：起止日期、Columns 下拉（默认 One Total column）、蓝色 Show 键", await evaluate("const s = $byText('button', 'Show'); const c = document.querySelector('[aria-label=Columns]'); return !!s && getComputedStyle(s).backgroundColor === 'rgb(59, 130, 246)' && c.value === 'none';"));
  await evaluate("$setValue(document.querySelector('[aria-label=\"Start date\"]'), '2026-10-01'); $setValue(document.querySelector('[aria-label=\"End date\"]'), '2026-10-03');");
  before = (await mockLog()).length;
  await evaluate("$byText('button', 'Show').click();");
  await waitFor("$heads()[0].length === 4");
  q = await since(before, isProd);
  check("Custom + One Total column：bucket=none，一个 Total 列", threeMetrics(q) && q.every((e) => e.query.includes("start_date=2026-10-01&end_date=2026-10-03&bucket=none")));
  await evaluate("await $sel(document.querySelector('[aria-label=Columns]'), 'day');");
  before = (await mockLog()).length;
  await evaluate("$byText('button', 'Show').click();");
  await waitFor("$heads()[0].includes('Oct 3')");
  q = await since(before, isProd);
  check("Custom + By day：bucket=day，列 Oct 1 / Oct 2 / Oct 3", q.every((e) => e.query.includes("bucket=day")) && JSON.stringify((await evaluate("return $heads();"))[0].slice(2, 5)) === JSON.stringify(["Oct 1", "Oct 2", "Oct 3"]));
  await evaluate("await $sel(document.querySelector('[aria-label=Columns]'), 'half');");
  before = (await mockLog()).length;
  await evaluate("$byText('button', 'Show').click();");
  await sleep(800);
  check("Custom + By half-year：bucket=half", (await since(before, isProd)).some((e) => e.query.includes("bucket=half")));
  before = (await mockLog()).length;
  await evaluate("$setValue(document.querySelector('[aria-label=\"Start date\"]'), '2026-11-01'); $byText('button', 'Show').click();");
  await sleep(300);
  check("起始日期晚于结束日期：红字提示、不发请求", (await evaluate("return document.body.textContent.includes('The start date is after the end date.');")) && (await since(before, isReport)).length === 0);
  await evaluate("$setValue(document.querySelector('[aria-label=\"Start date\"]'), ''); $byText('button', 'Show').click();");
  await sleep(100);
  check("缺日期：提示选日期", await evaluate("return document.body.textContent.includes('Pick both a start date and an end date.');"));
  await evaluate("$byText('button', 'Week').click();");
  await waitFor("$heads()[0].includes('W1')");
  await settle();

  // ── 后端误给了三项全 0 的行：页面自己也藏（三项都要看过）──
  await ctl({ leakZero: true });
  await evaluate("await $sel(document.querySelector('[aria-label=Month]'), '7');");
  await waitFor("$heads()[0] && !document.body.textContent.includes('Loading...')");
  await settle();
  await evaluate("$byText('button', 'Expand all').click();");
  await sleep(200);
  const leaked = await (await fetch(`${MOCK}/api/sales-report/by-product?metric=amount&granularity=week&year=2026&month=7`)).text();
  check("后端给了三项全 0 的 Old Line / SUNSET / Nobody Travel：页面不画", leaked.includes("Old Line") && leaked.includes("SUNSET") && (await evaluate("const t = document.querySelector('table').textContent; return !t.includes('Old Line') && !t.includes('SUNSET') && !t.includes('Nobody Travel') && $keys().includes('bus/g:3/UPPER/GetYourGuide');")));
  await ctl({ leakZero: false });

  // ── 参数不对：400 的原话照写 ──
  await ctl({ bad400: "That range has 150 columns - the limit is 120. Use a larger bucket or a shorter range." });
  await evaluate("await $sel(document.querySelector('[aria-label=Month]'), '6');");
  await waitFor("document.body.textContent.includes('Failed to load')");
  check("400：Failed to load + 后端原话", await evaluate("return document.body.textContent.includes('Failed to load: That range has 150 columns - the limit is 120. Use a larger bucket or a shorter range.');"));
  await ctl({ bad400: "" });
  await evaluate("$byText('button', 'Retry').click();");
  await waitFor("document.querySelector('tr[data-node]')");
  await settle();

  // ── 失败 / 没数据 ──
  await ctl({ failMetric: "pax" });
  await evaluate("await $sel(document.querySelector('[aria-label=Month]'), '9');");
  await waitFor("document.body.textContent.includes('Pax could not load')");
  await evaluate(SEL);
  check("All three 里 Pax 失败：红字写原因 + Retry，Pax 格子写 —，其余照常", await evaluate(`return document.body.textContent.includes('mock: pax is down') && !!$byText('button', 'Retry') && $vals(${JSON.stringify(K.upper)}, 'pax').every((v) => v === '—') && $vals(${JSON.stringify(K.upper)}, 'orders')[0] === '4';`));
  await evaluate("$byText('button', 'Orders').click();");
  await sleep(200);
  check("只看 Orders 时不提 Pax 失败", await evaluate("return !document.body.textContent.includes('could not load');"));
  await evaluate("$byText('button', 'All three').click();");
  check("切回 All three：Pax 失败的红字又出来", await waitFor("document.body.textContent.includes('Pax could not load') && !!$byText('button', 'Retry')"));
  await ctl({ failMetric: "" });
  await evaluate("$byText('button', 'Retry').click();");
  await waitFor("!document.body.textContent.includes('could not load') && !!document.querySelector('tr[data-node]')");
  await settle();
  check("Retry：Pax 回来", (await evaluate(`return $vals(${JSON.stringify(K.upper)}, 'pax')[0];`)) === "10");
  await ctl({ failAll: true });
  await evaluate("await $sel(document.querySelector('[aria-label=Month]'), '8');");
  await waitFor("document.body.textContent.includes('Failed to load')");
  check("三个都失败：Failed to load + 原因 + Retry", await evaluate("return document.body.textContent.includes('Failed to load: mock: everything is down') && !!$byText('button', 'Retry');"));
  await ctl({ failAll: false, zero: true });
  await evaluate("$byText('button', 'Retry').click();");
  await waitFor("document.body.textContent.includes('Nothing booked in this range.')");
  check("全是 0：黄条 Nothing booked in this range.，表里没有行（三项全 0 不画）", await evaluate("return !document.querySelector('tr[data-node]') && document.body.textContent.includes('No data');"));
  await ctl({ zero: false });

  // ── How to use ──
  check("How to use 折叠着，讲了两个视角、Count、周期和 Custom 的 Columns、三项全 0 才藏、Orders 每行只算一次、CHD 和 Not on Main Manifest；G401 三项只算 confirmed 那句；TG 没 agent 记 Not recorded (TripGuru)、两边都卖的代理商合一行", await evaluate("const d = [...document.querySelectorAll('details')].find((x) => x.textContent.includes('How to use — Sales Report')); const t = d.textContent; return !!d && !d.open && t.includes('By agent') && t.includes('Half-year') && t.includes('all 0') && t.includes('Do not add them up by hand') && t.includes('Not on Main Manifest: bookings for products') && t.includes('By half-year') && t.includes('counted once per row') && t.includes('CHD is the admin fee part') && t.includes('All three count confirmed bookings only, the same as Main Manifest. Pending, on hold and cancelled bookings are not counted.') && !t.includes('include pending') && t.includes('A Rezdy booking with no agent shows as Direct; a TripGuru booking with no agent shows as Not recorded (TripGuru).') && t.includes('An agent that sells on both Rezdy and TripGuru (Wannar, Go City, Jolly K) shows as one row, under its Rezdy name (for example WANNAR TRAVEL INC.).');"));

  // ── 手机 390px（S7 A：默认 $ Amount） ──
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await goto(`${APP}/sales-report`);
  await waitFor("document.querySelector('tr[data-node]')");
  await helpers();
  await settle();
  check("手机：默认 Count = $ Amount（S7 A），表头没有 Count 列", (await evaluate("return $on().includes('$ Amount') && !$on().includes('All three');")) && (await evaluate("return !$heads()[0].includes('Count');")));
  check("手机：整页不左右晃（表格在框里滑）", await evaluate("return document.documentElement.scrollWidth <= innerWidth + 1;"), String(await evaluate("return document.documentElement.scrollWidth + ' / ' + innerWidth;")));
  check("手机：口径说明收进「i」，点开才出来", (await evaluate("return getComputedStyle(document.querySelector('[data-basis]')).display === 'none' && !!document.querySelector('[data-phone-info]');")) && (await evaluate("document.querySelector('[data-phone-info]').click(); await new Promise((r) => setTimeout(r, 150)); return getComputedStyle(document.querySelector('[data-basis]')).display !== 'none';")));
  check("手机：Collapse all / Expand all / Export 收进 ⋯", await evaluate("const more = document.querySelector('[data-phone-more]'); if (!more) return false; const visible = [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Expand all' && b.offsetParent); if (visible.length) return false; more.click(); await new Promise((r) => setTimeout(r, 150)); return !!document.querySelector('[data-phone-more-menu]') && [...document.querySelector('[data-phone-more-menu]').querySelectorAll('button')].some((b) => b.textContent.trim() === 'Expand all');"));
  check("手机：第一列最窄 132px，名字可以折行", await evaluate("const td = document.querySelector('tbody td[data-lbl]'); const w = td.getBoundingClientRect().width; return w >= 131 && w <= 151;"), String(await evaluate("return document.querySelector('tbody td[data-lbl]').getBoundingClientRect().width;")));
  check("手机：How to use 在页面最底", await evaluate("const d = [...document.querySelectorAll('details')].find((x) => x.textContent.includes('How to use — Sales Report')); const s = document.querySelector('section[aria-label=\"Sales report\"]'); return d.getBoundingClientRect().top > s.getBoundingClientRect().bottom;"));
  await cdp("Emulation.clearDeviceMetricsOverride");

  // ── 仅 Super Admin 可见（Annie 2026-10-25 / 10-26）──
  await ctl({ salesVis: null, sa: false });
  const beforeGate = (await mockLog()).length;
  await goto(`${APP}/sales-report`);
  check("开关没登记 · 员工：整页写 This page is not available yet.", await waitFor("document.querySelector('[data-page-hidden=sales_report]') && document.body.textContent.includes('This page is not available yet.')"));
  check("开关没登记 · 员工：不请求 /api/sales-report/*", (await mockLog()).slice(beforeGate).every((e) => !e.path.startsWith("/api/sales-report/")));
  await ctl({ salesVis: "admin" });
  await goto(`${APP}/sales-report`);
  check("开关设成 Admins · 员工：仍看不到", await waitFor("document.querySelector('[data-page-hidden=sales_report]')"));
  await ctl({ salesVis: null, sa: true });
  await goto(`${APP}/sales-report`);
  check("开关没登记 · Super Admin：照常看到报表", await waitFor("document.querySelector('tr[data-node]')"));
  await ctl({ salesVis: "staff", sa: false });

  await ctl({ fail401: true });
  await goto(`${APP}/sales-report`);
  await waitFor("location.pathname === '/auth/login'");
  check("未登录跳旧后台登录页", (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=`));
  await ctl({ fail401: false });
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
