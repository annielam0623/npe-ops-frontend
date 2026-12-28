// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /dispatch/relay-preview（Relay preview，Annie 2026-12-04「动手」，
// preview https://claude.ai/artifact/TxMM36Ja9bXDhVBHH9dCoU）。前提：rp-mock 在 8799，next dev 在 3198。只连本机 mock。
const { spawn } = require("child_process");
const path = require("path");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9333;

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
/** 打印成 PDF（照页面的 @page），返回页数。 */
async function pdfPages() {
  const r = await cdp("Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
  const pdf = Buffer.from(r.data, "base64").toString("latin1");
  return (pdf.match(/\/Type\s*\/Page(?!s)/g) || []).length;
}

const D = "2026-12-05";
const URL0 = `${APP}/dispatch/relay-preview?date=${D}`;
const R1 = "document.querySelector('[data-relay-preview-round=relay]')";
const R2 = "document.querySelector('[data-relay-preview-round=relay_2]')";

async function run() {
  await ctl({ fail401: false, fail403: false, fail500: false, empty: false, both: false, round2Empty: false, lookNoPax: false });
  const before = (await mockLog()).length;
  await goto(URL0);
  check("打开：两轮各一张单，顺序 relay、relay_2", await waitFor("document.querySelectorAll('[data-relay-preview-round]').length === 2", 60000) && (await evaluate("return [...document.querySelectorAll('[data-relay-preview-round]')].map(s => s.dataset.relayPreviewRound).join(',');")) === "relay,relay_2");
  check("用正式 Relay list 的单子样式（.rl-sheet、Calibri、白纸 210mm）", await evaluate(`const s = ${R1}; const cs = getComputedStyle(s); return s.classList.contains('rl-sheet') && cs.fontFamily.includes('Calibri') && cs.backgroundColor === 'rgb(255, 255, 255)' && Math.abs(s.getBoundingClientRect().width - 210 * 96 / 25.4) < 2;`));
  check("抬头灰色 #c8cdd3：PREVIEW · Morning Relay · 1st Round + 4:30–5:30 AM + Service Date: 12/5/26", await evaluate(`const h = ${R1}.querySelector('.rl-head'); const t = h.textContent.replace(/\\s+/g, ' '); return getComputedStyle(h).backgroundColor === 'rgb(200, 205, 211)' && t.includes('PREVIEW · Morning Relay · 1st Round') && t.includes('4:30–5:30 AM') && t.includes('Service Date: 12/5/26');`), await evaluate(`return ${R1}.querySelector('.rl-head').textContent;`));
  check("7 列同正式车单：Time · Hotel · Qty · Full Name · Phone # · Product · Order #", (await evaluate(`return [...${R1}.querySelectorAll('thead th')].map(t => t.textContent.trim()).join('|');`)) === "Time|Hotel|Qty|Full Name|Phone #|Product|Order #");
  {
    const rows = await evaluate(`return [...${R1}.querySelectorAll('tr[data-relay-row]')].map(r => [...r.children].map(td => td.textContent.trim()));`);
    check("酒店照后端顺序 BEL → CP → EXC，酒店里照后端顺序；Hotel 写简称、Product 写简称、电话照原样", JSON.stringify(rows.map((r) => r[6])) === JSON.stringify(["ZZRP01", "ZZRP02", "ZZRP03", "ZZRP04", "ZZRP05"]) && rows[0][1] === "BEL" && rows[2][1] === "CP" && rows[4][1] === "EXC" && rows[1][5] === "GC South" && rows[0][4] === "(702) 555-0101", JSON.stringify(rows));
  }
  check("换酒店空一行：BEL 和 CP 之间、CP 和 EXC 之间各一行，同酒店之间没有", await evaluate(`const rows = [...${R1}.querySelectorAll('tbody tr')]; const gapBefore = (o) => { const i = rows.findIndex(r => r.dataset.relayRow === o); return !!rows[i - 1]?.querySelector('.rl-gap'); }; return gapBefore('ZZRP03') && gapBefore('ZZRP05') && !gapBefore('ZZRP02') && !gapBefore('ZZRP04');`));
  check("Hotel 格涂抬头的灰（同正式单 Hotel 格涂车色）", await evaluate(`return [...${R1}.querySelectorAll('tr[data-relay-row] td:nth-child(2)')].every(td => getComputedStyle(td).backgroundColor === 'rgb(200, 205, 211)');`));
  check("Total Pax = 这一轮人数 9", (await evaluate(`return ${R1}.querySelector('[data-relay-total-pax]').textContent.trim();`)) === "9");
  check("底部色条：BZ B · 6 pax（#9dc3e6）、GC South · 3 pax（#c5e8b7）", await evaluate(`const b = [...${R1}.querySelectorAll('[data-relay-bus]')]; return b.length === 2 && b[0].textContent.trim() === 'BZ B · 6 pax' && getComputedStyle(b[0]).backgroundColor === 'rgb(157, 195, 230)' && b[1].textContent.trim() === 'GC South · 3 pax' && getComputedStyle(b[1]).backgroundColor === 'rgb(197, 232, 183)';`));
  check("不写司机、不写车号（客人行带的大巴有 ZZ Driverjim / 2415 / 1855，单子上一个都没有），没有 Relay 1", await evaluate(`const t = ${R1}.textContent + ${R2}.textContent; return !['ZZ Driverjim', 'ZZ Driverlee', 'ZZ Guideann', '2415', '1855', 'Relay 1'].some(x => t.includes(x));`));
  check("2nd Round：自己一张，LUX 一家，Total Pax 3", await evaluate(`const t = ${R2}.querySelector('.rl-head').textContent; return t.includes('PREVIEW · Morning Relay · 2nd Round') && t.includes('5:30–6:30 AM') && [...${R2}.querySelectorAll('tr[data-relay-row]')].map(r => r.dataset.relayHotel).join(',') === 'LUX' && ${R2}.querySelector('[data-relay-total-pax]').textContent.trim() === '3';`));
  check("Need a look 单独一块（不在单子里）：1 order, 2 pax；Round 1st Round、Why No pickup time；只在屏幕上", await evaluate(`const n = document.querySelector('[data-relay-preview-look]'); const r = n?.querySelector('tr[data-relay-look-row=ZZRP07]'); const c = r && [...r.children].map(td => td.textContent.trim()); return !!n && !n.closest('.rl-sheet') && n.classList.contains('rl-screen-only') && n.textContent.includes('Need a look — 1 order, 2 pax') && c[0] === '1st Round' && c[7] === 'No pickup time' && !${R1}.textContent.includes('ZZRP07');`));
  check("How to use — Relay preview：默认收起、6 句（12-28 加 Summary 一句）", await evaluate(`const d = [...document.querySelectorAll('details')].find(x => x.querySelector('summary')?.textContent.includes('How to use — Relay preview')); return !!d && !d.open && d.querySelectorAll('li').length === 6;`));
  check("页头：‹ Dispatch 回这天的 Dispatch、标题 Relay preview、说明一句 Read-only…；没有 Save / Print / Excel / Settings 键", await evaluate(`const h = document.querySelector('[data-relay-preview-header]'); const a = h.querySelector('a'); return a.getAttribute('href') === '/dispatch?date=${D}' && h.querySelector('h1').textContent.trim() === 'Relay preview' && h.textContent.includes('Read-only.') && !h.querySelector('button');`), await evaluate("return document.querySelector('[data-relay-preview-header]').outerHTML;"));
  {
    const reqs = (await mockLog()).slice(before).filter((e) => e.path.startsWith("/api/"));
    const pv = reqs.filter((e) => e.path === "/api/dispatch/relay-preview");
    check("只读：只 GET relay-preview（date=这天）一次；没有 POST / PUT / DELETE，不读 relay-pull", pv.length === 1 && pv[0].query.date === D && pv[0].method === "GET" && reqs.every((e) => e.method === "GET") && !reqs.some((e) => e.path === "/api/dispatch/relay-pull"), JSON.stringify(reqs));
  }
  check("打印：两张单两页，Need a look / 页头 / How to use 不印", (await pdfPages()) === 2);

  // Summary（Annie 2026-12-28「在relay preview里加一个summary表格，统计1st round和2nd round各酒店的pick up 人数是多少」）。
  const SUM = "document.querySelector('[data-relay-preview-summary]')";
  const sumRows = () => evaluate(`return [...${SUM}.querySelectorAll('tr')].map(r => [...r.children].map(td => td.textContent.trim()).join('|')).join(' / ');`);
  const sumOk = () => evaluate(`const t = [...${SUM}.querySelector('[data-relay-summary-total]').children].map(td => td.textContent.trim()); const p = (s) => s.querySelector('[data-relay-total-pax]')?.textContent.trim() ?? '0'; const a = p(${R1}), b = p(${R2}); return t[1] === a && t[2] === b && Number(t[3]) === Number(a) + Number(b);`);
  const EXPECT = "Hotel|1st Round|2nd Round|Total / BEL|3|—|3 / CP|4|—|4 / EXC|2|—|2 / LUX|—|3|3 / Total|9|3|12";
  check("Summary：在两张单上面，四列、每家酒店一行、合计", (await sumRows()) === EXPECT && (await evaluate(`return !!(${SUM}.compareDocumentPosition(${R1}) & Node.DOCUMENT_POSITION_FOLLOWING);`)), await sumRows());
  check("Summary：合计 = 下面两张单的 Total Pax", await sumOk());
  check("Summary：Need a look 没算进去，写 Not counted: 2 guests in Need a look；只在屏幕上", await evaluate(`return ${SUM}.querySelector('[data-relay-summary-look]').textContent.trim() === 'Not counted: 2 guests in Need a look' && ${SUM}.classList.contains('rl-screen-only');`));
  await ctl({ both: true });
  await goto(URL0);
  await waitFor(`${SUM}?.textContent.includes('OYO')`, 30000);
  check("Summary 两轮都有：BEL 只占一行；没有 id 的按文字并（不分大小写）；按最早接客时间排", (await sumRows()) === "Hotel|1st Round|2nd Round|Total / BEL|3|3|6 / CP|4|—|4 / EXC|2|—|2 / ZZ Side Street Inn|1|2|3 / OYO|—|4|4 / LUX|—|3|3 / Total|10|12|22", await sumRows());
  check("Summary 两轮都有：合计 = Total Pax；两轮的 Need a look 加起来 3 guests", (await sumOk()) && (await evaluate(`return ${SUM}.querySelector('[data-relay-summary-look]').textContent.includes('3 guests');`)));
  check("Summary 两轮都有：打印仍是两张单两页", (await pdfPages()) === 2);
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(500);
  check("Summary 手机 390：四列放得下、不用滑，整页不晃", await evaluate(`const s = ${SUM}; return document.documentElement.scrollWidth <= innerWidth && s.scrollWidth <= s.clientWidth && s.getBoundingClientRect().right <= innerWidth;`));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ both: false, round2Empty: true });
  await goto(URL0);
  await waitFor(`${SUM} && !${SUM}.textContent.includes('EXC')`, 30000);
  check("Summary 第二轮没人：2nd Round 全是 —，合计 0；没有 Need a look 就不写那句", (await sumRows()) === "Hotel|1st Round|2nd Round|Total / BEL|3|—|3 / CP|4|—|4 / Total|7|0|7" && (await sumOk()) && (await evaluate(`return !${SUM}.querySelector('[data-relay-summary-look]');`)), await sumRows());
  await ctl({ round2Empty: false, lookNoPax: true });
  await goto(URL0);
  await waitFor(`${SUM}?.textContent.includes('EXC')`, 30000);
  check("Summary Need a look 有一单没写人数：改写单数 2 orders，不少算", (await evaluate(`return ${SUM}.querySelector('[data-relay-summary-look]').textContent.trim();`)) === "Not counted: 2 orders in Need a look");
  await ctl({ lookNoPax: false });
  await goto(URL0);
  await waitFor(`${SUM}?.textContent.includes('EXC')`, 30000);

  // 手机：整页不左右晃，单子在框里滑。
  await cdp("Emulation.setDeviceMetricsOverride", { width: 375, height: 800, deviceScaleFactor: 2, mobile: true });
  await sleep(500);
  check("手机 375：整页不左右晃（A4 单子在自己的框里左右滑）、说明一句摊开", await evaluate("return document.documentElement.scrollWidth <= innerWidth + 1 && !!document.querySelector('[data-relay-preview-about]').offsetParent;"));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(300);

  await ctl({ empty: true });
  await goto(URL0);
  check("这天没客人：两张单都写 No guests in this round.，没有 Total Pax / 色条 / Need a look", await waitFor("document.querySelectorAll('[data-relay-preview-round]').length === 2", 30000) && (await evaluate("return [...document.querySelectorAll('[data-relay-preview-round]')].every(s => s.textContent.includes('No guests in this round.') && !s.querySelector('[data-relay-total-pax], [data-relay-bus]')) && !document.querySelector('[data-relay-preview-look]');")));
  check("Summary 两轮都没人：写 No guests in these rounds.，没有合计行", (await sumRows()) === "Hotel|1st Round|2nd Round|Total / No guests in these rounds.", await sumRows());
  await ctl({ empty: false });

  await goto(`${APP}/dispatch/relay-preview`);
  check("没带日期：写一句从 Dispatch 打开，不崩", await waitFor("document.body.textContent.includes('This link is missing the date. Open the Relay preview from Dispatch.')", 30000));
  await ctl({ fail403: true });
  await goto(URL0);
  check("403：写 You don't have access to Dispatch.", await waitFor("document.body.textContent.includes(\"You don't have access to Dispatch.\")", 30000));
  await ctl({ fail403: false, fail500: true });
  await goto(URL0);
  check("后端出错：红框写 Could not load the relay preview + Retry", await waitFor("document.body.textContent.includes('Could not load the relay preview') && [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Retry')", 30000));
  await ctl({ fail500: false });
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Retry').click();");
  check("Retry：重读一次就出单子", await waitFor("document.querySelectorAll('[data-relay-preview-round]').length === 2", 30000));
  await ctl({ fail401: true });
  await goto(URL0);
  await waitFor("location.pathname === '/auth/login'", 30000);
  check("未登录跳旧后台登录页", (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=`));
  await ctl({ fail401: false });
}

async function main() {
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, process.env.CHROME_PROFILE || "chrome-profile")}`, "--window-size=1600,1000", "about:blank"]);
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
