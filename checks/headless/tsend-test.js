// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /tickets-reminder/tracking。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const path = require("path");
const { dropChecks, dropJs } = require("./drop-helper");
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




// ── 门票发送：防重发 / 预览拦截 / 断开提示（拼在 harness-head.js 后面运行） ──
const DIR = __dirname.replace(/\\/g, "/");
const DATE = "2026-10-10";
const dialog = "document.querySelector('[role=dialog]')";
async function since(before, filter) { return (await mockLog()).slice(before).filter(filter); }
async function setFile(selector, file) {
  const { root } = await cdp("DOM.getDocument", { depth: -1, pierce: true });
  const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector });
  await cdp("DOM.setFileInputFiles", { nodeId, files: [`${DIR}/${file}`] });
}
const rowOf = (order, nth = 0) => `[...document.querySelectorAll('tbody tr')].filter(tr => [...tr.children].slice(0, 2).some(td => td.textContent === '${order}'))[${nth}]`;
async function upload(scenario, extra = {}, byDrop = false) {
  await ctl({ scenario, serverSkip: ["T05"], fail502At: 0, reject400: "", noPhone: [], applyDelay: 0, ...extra });
  await goto(`${APP}/tickets-reminder/send`);
  await waitFor("[...document.querySelectorAll('select, [data-select-menu]')].some((s) => [...s.options].some((o) => o.value === 'upper_antelope_tsosie')) && document.querySelector('input[type=file]')");
  await sleep(500);
  await helpers();
  await evaluate(`
    const sel = document.querySelector('select, [data-select-menu]');
    await $sel(sel, 'upper_antelope_tsosie');
    const d = document.querySelector('input[type=date]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(d, '${DATE}');
    d.dispatchEvent(new Event('input', { bubbles: true }));
    d.dispatchEvent(new Event('change', { bubbles: true }));`);
  // 选了团型和日期会重拉消息预览、页面重渲染：等一下再塞文件，免得文件框换了节点（Could not find node）。
  await sleep(600);
  if (byDrop) {
    // 拖放（Annie 12-21）：同一个文件拖进 Manifest 那一行，代替点选。
    const text = require("fs").readFileSync(`${DIR}/manifest-${DATE}.csv`, "utf8");
    await evaluate(dropJs("input[type=file]", [{ name: `manifest-${DATE}.csv`, type: "text/csv", text }]));
  } else await setFile("input[type=file]", `manifest-${DATE}.csv`);
  await sleep(200);
  await evaluate("$btn('📂 Upload & Preview').click();");
  if (!(await waitFor("document.querySelector('tbody tr') && document.body.textContent.includes('booking')"))) {
    console.log("upload: no preview → " + (await evaluate("return document.body.innerText.slice(0, 900).replace(/\s+/g, ' ');")));
  }
}
async function sendAll() {
  await evaluate("[...document.querySelectorAll('button')].find(b => /Send \\d+ Reminder/.test(b.textContent.trim())).click();");
  await waitFor(dialog);
}

async function run() {
  require("fs").writeFileSync(`${DIR}/manifest-${DATE}.csv`, "Order Number\nT01\n");
  await goto(`${APP}/tickets-reminder/send`);
  await waitFor("document.querySelector('input[type=file]')");
  await waitFor("[...document.querySelectorAll('select, [data-select-menu]')].some((s) => [...s.options].some((o) => o.value === 'zz_test_new_tour'))", 10000);
  check("G190：Content Studio 新建、已填齐的团接在 Tour Type 下拉 Other 组最后，现有分组不变", await evaluate("const s = [...document.querySelectorAll('select, [data-select-menu]')].find((x) => [...x.options].some((o) => o.value === 'upper_antelope_tsosie')); if (!s) return false; const g = (await $selGroups(s)).filter((x) => x.group); const other = g.find(x => x.group === 'Other'); const last = other.options[other.options.length - 1]; return g.map(x => x.group).join('|') === 'Upper Antelope Canyon|Lower Antelope Canyon|Other' && last.value === 'zz_test_new_tour' && last.label === 'ZZ Test New Tour' && g[0].options.length === 6;"));
  check("上传页：文件框只收 .csv、有 How to use、页面上不提 .xlsx", await evaluate("return document.querySelector('input[type=file]').accept === '.csv' && document.body.textContent.includes('Manifest (.csv)') && !document.body.textContent.includes('.xlsx') && document.body.textContent.includes('How to use — Tickets Reminder');"));
  {
    // 没选文件：三个入口同一句
    const b1 = (await mockLog()).length;
    await evaluate("[...document.querySelectorAll('form [type=submit]')].find(b => b.textContent.includes('Upload & Preview')).click();");
    await sleep(300);
    check("没选文件：提示 Please select a .csv file.，不发请求", await evaluate("return document.body.textContent.includes('Please select a .csv file.');") && (await since(b1, (e) => e.path.includes("preview"))).length === 0);
  }
  // 「改回」（Annie 2026-10-20，审计 #16）：How to use 一字不差照旧 send_tickets.html。
  {
    const pre = `const d = [...document.querySelectorAll('details')].find(x => x.querySelector('summary')?.textContent.includes('How to use — Tickets Reminder')); const n = (e) => e.textContent.replace(/\\s+/g, ' ').trim(); const t = n(d); `;
    check("How to use（Tickets）：共 15 步", await evaluate(pre + "return d.querySelectorAll('ol > li').length === 15;"));
    check("How to use（Tickets）第 13 步：click Send Reminders. The button shows how many have been sent so far.", await evaluate(pre + "return t.includes('then click Send Reminders. The button shows how many have been sent so far. Keep the page open until Send Results appears.');"));
    check("How to use（Tickets）第 14 步 View this send 在", await evaluate(pre + "return n(d.querySelectorAll('ol > li')[14]) === 'Click View this send to open this send in the Send Log. It shows the totals, whether each email and SMS was delivered, and every skipped order with the reason.';"));
    check("How to use（Tickets）末尾 ⚠️ 警告照旧（do not click Send again / Start Over）", await evaluate(pre + "return t.endsWith('⚠️ If the page says it lost contact with the server, stop and do not click Send again. Click View this send to see which reminders went out. If something really went wrong, wait a few minutes, then click Start Over and upload the file again: orders already sent are skipped and never sent twice. If anything else goes wrong, take a screenshot and notify Annie.');"));
    // 「改回」（Annie 2026-10-20，审计 #20）：点 Service Date 输入框任何地方都弹日历，和旧 send_tickets.html 一样。
    check("Service Date：点输入框就弹日历（和 Tour 页一样）", await evaluate("let calls = 0; HTMLInputElement.prototype.showPicker = function () { calls++; }; const el = document.querySelector('input[type=date]'); el.click(); return calls === 1;"));
  }
  // ── 拖放（Annie 2026-12-21「上传拖放按钮照旧整行能拖，动手」）：放下 = 放进原生框 + change，同点选一样先暂存，按 Upload & Preview 才送 ──
  {
    await goto(`${APP}/tickets-reminder/send`);
    await waitFor("document.querySelector('input[type=file]')");
    await sleep(500);
    await helpers();
    const d0 = (await mockLog()).length;
    await dropChecks({ evaluate, waitFor, check, sleep }, {
      tag: "tsend Manifest",
      target: "input[type=file]",
      good: { name: "zz-drop.csv", type: "text/csv", text: "Order Number\nT01\n" },
      bad: { name: "zz-drop.xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
      badText: "Only CSV files can be uploaded. Download the manifest from Rezdy as a CSV and upload it as is, without opening it in Excel.",
      single: true,
      after: "document.querySelector('input[type=file]').files[0]?.name === 'zz-drop.csv' && !document.body.textContent.includes('Only CSV files can be uploaded. Download the manifest from Rezdy as a CSV and upload it as is, without opening it in Excel.')",
      afterName: "原生框显示 zz-drop.csv，红字消失",
      outside: true,
    });
    check("tsend Manifest 拖放：放下后不发请求（按 Upload & Preview 才送）", !(await since(d0, (e) => e.method === "POST")).length);
    check("tsend Manifest 拖放：那一行有 Or drag the file here.", await evaluate("return document.querySelector('input[type=file]').closest('[data-file-drop]').textContent.includes('Or drag the file here.');"));
    await upload("normal", {}, true);
    check("tsend Manifest 拖放：拖进来的文件按 Upload & Preview 出预览表（同点选）", await evaluate("return !!document.querySelector('tbody tr') && document.body.textContent.includes('booking');"));
  }
  await upload("normal");
  check("同一单第二行：Listed twice、没有 Send anyway", await evaluate(`return ${rowOf("T02", 1)}.textContent.includes('Listed twice in this file') && !${rowOf("T02", 1)}.querySelector('label input[type=checkbox]') && !${rowOf("T02", 0)}.textContent.includes('Listed twice');`));
  check("已发过的：Duplicate + Send anyway；CSV 显示人数和 Quantities", await evaluate(`return ${rowOf("T01")}.textContent.includes('Duplicate') && !!${rowOf("T01")}.querySelector('label input[type=checkbox]') && ${rowOf("T03")}.children[6].textContent === '2' && ${rowOf("T03")}.children[7].textContent === 'Adult: 2';`));
  check("提示：1 already sent and 1 listed twice will be skipped；按钮 Send 11", await evaluate("return document.body.textContent.includes('⚠️ 1 already sent and 1 listed twice will be skipped') && !!$btn('✉️ Send 11 Reminders');"));

  // 不勾 Send anyway 发
  await sendAll();
  check("确认框：11 位、2 位跳过", await evaluate(`return ${dialog}.textContent.includes('11 guests') && ${dialog}.textContent.includes('2 will be skipped');`));
  let before = (await mockLog()).length;
  await evaluate(`$btn('Send to 11 guests', ${dialog}).click();`);
  await waitFor("[...document.querySelectorAll('h2')].some(h => h.textContent === '📬 Send Results')");
  let bulks = await since(before, (e) => e.path.endsWith("/send-bulk"));
  const g0 = bulks[0]?.body.guests ?? [];
  check("分两批（10 + 1），不含 T01 和第二个 T02", bulks.length === 2 && bulks[0].body.guests.length === 10 && bulks[1].body.guests.length === 1 && !bulks.flatMap((b) => b.body.guests).some((g) => g.chd_number === "T01") && bulks.flatMap((b) => b.body.guests).filter((g) => g.chd_number === "T02").length === 1, JSON.stringify(bulks.map((b) => b.body.guests.map((g) => g.chd_number))));
  check("每批都带 preview_at 和 send_anyway=[]", bulks.every((b) => b.body.preview_at === "2026-10-04T07:00:00.123456+00:00" && Array.isArray(b.body.send_anyway) && b.body.send_anyway.length === 0));
  const tb = (await since(before, (e) => e.path === "/api/tickets-reminder/batches"))[0]?.body;
  check("先建批次（同旧页面）：产品、日期、方式、文件行数、页面留下的两单；每批带 batch_id", tb && tb.tour_type === "upper_antelope_tsosie" && tb.service_date === DATE && tb.send_type === "combined" && tb.file_rows === 13 && tb.held.map((h) => h.chd_number + ":" + h.message).join("|") === "T01:Already sent for this date and tour|T02:Listed twice in this file" && bulks.every((b) => b.body.batch_id === 701), JSON.stringify(tb));
  check("CSV 送 Quantities 原文和 upload_row", g0[0]?.no_of_pax === "Adult: 2" && g0[0]?.upload_row?.["Order Number"] === g0[0]?.chd_number, JSON.stringify(g0[0]));
  check("结果（置顶 109）：Sent 10、Failed 0、No contact 0、Skipped 3、Total 13", await evaluate("const t = [...document.querySelectorAll('section [data-stat]')].map(e => e.textContent); return t.join('|') === '10|0|0|3|13';"), await evaluate("return [...document.querySelectorAll('section [data-stat]')].map(e => e.textContent).join('|');"));
  check("置顶 109 Q7：Sent 数字和逐单 Sent 都是绿字 #3B6D11", await evaluate("const st = document.querySelector('section [data-stat]'); const cell = [...document.querySelectorAll('section tbody td')].find((td) => td.textContent === 'Sent'); return getComputedStyle(st).color === 'rgb(59, 109, 17)' && !!cell && getComputedStyle(cell).color === 'rgb(59, 109, 17)';"));
  check("结果页 View this send → /send-log?batch=701（新标签页）", await evaluate("const a = [...document.querySelectorAll('a')].find(a => a.textContent.includes('View this send')); return !!a && a.getAttribute('href') === '/send-log?batch=701' && a.target === '_blank';"));
  check("跳过的单逐条写原因（服务端查重跳过的 T05 也在）", await evaluate(`return [...document.querySelectorAll('tr[data-skipped]')].map(tr => tr.textContent).join('|').includes('T05') && document.body.textContent.includes('Skipped: Already sent for this date and tour') && document.body.textContent.includes('Skipped: Listed twice in this file');`));

  // 勾 Send anyway
  await upload("normal", { serverSkip: [] });
  await evaluate(`${rowOf("T01")}.querySelector('label input[type=checkbox]').click();`);
  await sleep(100);
  await sendAll();
  check("确认框说明 Send anyway 只再发一次", await evaluate(`return ${dialog}.textContent.includes('Send anyway: T01 will be sent once more');`));
  before = (await mockLog()).length;
  await evaluate(`$btn('Send to 12 guests', ${dialog}).click();`);
  await waitFor("[...document.querySelectorAll('h2')].some(h => h.textContent === '📬 Send Results')");
  bulks = await since(before, (e) => e.path.endsWith("/send-bulk"));
  check("Send anyway：T01 在 guests 里、每批 send_anyway=['T01']", bulks.flatMap((b) => b.body.guests).some((g) => g.chd_number === "T01") && bulks.every((b) => JSON.stringify(b.body.send_anyway) === '["T01"]'));

  // ── 12-21 Tour 发送页现场同类：计数跨过 1（「s」要删 / 插）时，开着浏览器翻译整页 removeChild 崩。干净 / 模拟翻译各走一遍。
  for (const translated of [false, true]) {
    const tag = translated ? "模拟翻译" : "干净浏览器";
    await upload("normal", { serverSkip: [] });
    if (translated) await evaluate(`const w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); const ns = []; while (w.nextNode()) if (w.currentNode.nodeValue.trim()) ns.push(w.currentNode); for (const n of ns) { const o = document.createElement('font'); o.style.verticalAlign = 'inherit'; const i = document.createElement('font'); i.style.verticalAlign = 'inherit'; i.textContent = n.nodeValue; o.appendChild(i); n.parentNode.replaceChild(o, n); }`);
    const btnText = "return ([...document.querySelectorAll('main button')].find(b => /Send \\d+ Reminder/.test(b.textContent))?.textContent ?? '').replace(/\\s+/g, ' ').trim();";
    const alive = "return !document.body.textContent.includes('Something went wrong on this page.') && !!document.querySelector('tbody tr');";
    await evaluate("document.querySelector('thead input[aria-label=\"Select all\"]').click();");
    await sleep(300);
    const b0 = await evaluate(btnText);
    await evaluate(`${rowOf("T01")}.querySelector('label input[type=checkbox]').click();`);
    await sleep(500);
    const ok1 = await evaluate(alive), b1 = await evaluate(btnText);
    check(`12-21 同类（Tickets 发送键，${tag}）：Select all 取消后勾 T01 Send anyway 不崩，Send 0 Reminders → Send 1 Reminder`, ok1 && b0.includes("Send 0 Reminders") && b1.includes("Send 1 Reminder ("), `${b0} → ${b1} | ${await evaluate("return [...document.querySelectorAll('h1, h1 + p')].map(e => e.textContent).join(' :: ');")}`);
    if (!ok1) continue;
    await evaluate(`${rowOf("T01")}.querySelector('label input[type=checkbox]').click();`);
    await sleep(500);
    check(`12-21 同类（Tickets 发送键，${tag}）：再取消勾也不崩，回到 Send 0 Reminders`, (await evaluate(alive)) && (await evaluate(btnText)).includes("Send 0 Reminders"), await evaluate(btnText));
  }
  // 全选 / 单选（Annie 2026-10-13：所有发送表格都要）
  await upload("normal", { serverSkip: [] });
  check("单选：没发过的默认勾上；已发过的勾选框灰着不勾（跟着 Send anyway）；第二次出现的灰着不勾", await evaluate(`return ${rowOf("T03")}.querySelector('[data-pick]').checked && !${rowOf("T03")}.querySelector('[data-pick]').disabled && !${rowOf("T01")}.querySelector('[data-pick]').checked && ${rowOf("T01")}.querySelector('[data-pick]').disabled && ${rowOf("T02", 1)}.querySelector('[data-pick]').disabled && !${rowOf("T02", 1)}.querySelector('[data-pick]').checked;`));
  await evaluate(`${rowOf("T03")}.querySelector('[data-pick]').click();`);
  await sleep(100);
  check("取消勾 T03：按钮少一位（Send 10）、提示写 1 not ticked", await evaluate("return !!$btn('✉️ Send 10 Reminders') && document.body.textContent.includes('1 not ticked');"), await evaluate("return [...document.querySelectorAll('button')].map(b => b.textContent).join(' | ');"));
  await evaluate("document.querySelector('thead input[aria-label=\"Select all\"]').click();");
  await sleep(100);
  check("表头 Select all 勾回没发过的、碰不到已发过的（还是 Send 11）", await evaluate(`return !!$btn('✉️ Send 11 Reminders') && !${rowOf("T01")}.querySelector('[data-pick]').checked;`));
  await evaluate("document.querySelector('thead input[aria-label=\"Select all\"]').click();");
  await sleep(100);
  check("表头 Select all 取消：一位都不发、发送按钮禁用", await evaluate("const b = [...document.querySelectorAll('button')].find(b => /Send \\d+ Reminder/.test(b.textContent.trim())); return !!b && b.disabled && b.textContent.includes('Send 0');"));
  await evaluate("document.querySelector('thead input[aria-label=\"Select all\"]').click();");
  await evaluate(`${rowOf("T03")}.querySelector('[data-pick]').click();`);
  await sleep(100);
  await sendAll();
  check("确认框：10 位、写 1 not ticked", await evaluate(`return ${dialog}.textContent.includes('10 guests') && ${dialog}.textContent.includes('1 not ticked, not sent.');`), await evaluate(`return ${dialog}.textContent;`));
  before = (await mockLog()).length;
  await evaluate(`$btn('Send to 10 guests', ${dialog}).click();`);
  await waitFor("[...document.querySelectorAll('h2')].some(h => h.textContent === '📬 Send Results')");
  bulks = await since(before, (e) => e.path.endsWith("/send-bulk"));
  check("没勾的 T03 不在发送名单里", bulks.flatMap((b) => b.body.guests).length === 10 && !bulks.flatMap((b) => b.body.guests).some((g) => g.chd_number === "T03"), JSON.stringify(bulks.flatMap((b) => b.body.guests).map((g) => g.chd_number)));

  // 第二批断开（502）
  await upload("normal", { serverSkip: [], fail502At: 2 });
  await sendAll();
  await evaluate(`$btn('Send to 11 guests', ${dialog}).click();`);
  await waitFor("!!document.querySelector('[data-maybe-sent]')");
  check("断开（改回旧页面 #2）：回到预览页，红框第一句 ⛔ Stop. Do not click Send again.，写已确认发出几位、View this send、Send Log；发送键禁用，Start Over 还能点", await evaluate("const box = document.querySelector('[data-maybe-sent]'); const t = box ? box.textContent.replace(/\\s+/g, ' ') : ''; const send = [...document.querySelectorAll('button')].find(b => /Send \\d+ Reminder/.test(b.textContent.trim())); return !!box && t.includes('⛔ Stop. Do not click Send again. The page lost contact with the server, and some or all reminders may already have been sent.') && t.includes('10 reminders were confirmed sent before the connection was lost.') && t.includes('Click View this send to see which reminders went out. If something really went wrong, wait a few minutes, then click Start Over and upload the file again: orders already sent are skipped and never sent twice.') && !!box.querySelector('a[href^=\"/send-log?batch=\"]') && !!box.querySelector('a[href=\"/send-log\"]') && !!send && send.disabled && !!$btn('↩ Start Over') && !$btn('↩ Start Over').disabled && !document.body.textContent.includes('📬 Send Results');"), await evaluate("const box = document.querySelector('[data-maybe-sent]'); const send = [...document.querySelectorAll('button')].find(b => /Send \\d+ Reminder/.test(b.textContent.trim())); return JSON.stringify({box: !!box, text: box && box.textContent.slice(0, 400), send: send ? send.disabled : 'NO-BUTTON', btns: [...document.querySelectorAll('button')].map(b => b.textContent.trim()).join('|'), so: !!$btn('↩ Start Over') && !$btn('↩ Start Over').disabled, res: document.body.textContent.includes('Send Results')});"));
  check("断开：不再列「状态不明」那段（结果页那套不要了）", await evaluate("return !document.body.textContent.includes('may or may not have been sent') && !document.body.textContent.includes('Sending stopped');"));

  // 建批次失败：什么都不发，确认框写原因
  await upload("normal", { serverSkip: [], batchFail: true });
  await sendAll();
  before = (await mockLog()).length;
  await evaluate(`$btn('Send to 11 guests', ${dialog}).click();`);
  await waitFor(`${dialog}.textContent.includes('Nothing was sent')`);
  check("建批次失败：确认框写原因、没发", (await since(before, (e) => e.path.endsWith("/send-bulk"))).length === 0 && (await evaluate(`return ${dialog}.textContent.includes('Could not start the send: send_type must be combined, sms or email. Nothing was sent.');`)));
  await ctl({ batchFail: false });

  // 第一批 400（服务端整批拒，没发）
  await upload("normal", { serverSkip: [], reject400: "Order number, service date and tour type are required: ?" });
  await sendAll();
  await evaluate(`$btn('Send to 11 guests', ${dialog}).click();`);
  await waitFor("document.querySelector('#send-err, [role=alert]') && document.body.textContent.includes('Order number, service date and tour type are required')");
  check("第 1 批 400（改回旧页面 #2）：留在预览页，原因写在发送键旁，发送键可再点，没有「可能已发」红框", await evaluate("const send = [...document.querySelectorAll('button')].find(b => /Send \\d+ Reminder/.test(b.textContent.trim())); return !!send && !send.disabled && document.body.textContent.includes('Order number, service date and tour type are required: ?') && !document.querySelector('[data-maybe-sent]') && !document.body.textContent.includes('📬 Send Results') && !document.body.textContent.includes('Sending stopped');"), await evaluate("return document.querySelector('main').textContent.slice(-500);"));

  // 重新上传：比对 + Apply
  await upload("normal");
  check("第一次上传（系统里没有）：不显示比对框", !(await evaluate("return !!document.querySelector('section[aria-label=\"Changes since the last upload\"]');")));
  await upload("reupload", { applyFail: true });
  const panel = "document.querySelector('section[aria-label=\"Changes since the last upload\"]')";
  check("比对框：计数、Added / Removed / Changed 旧值 → 新值", await evaluate(`const t = ${panel}.textContent; return t.includes('1 added · 1 removed · 1 changed · 1 unchanged') && t.includes('Check-in Time 8:30 AM → 9:00 AM') && t.includes('Already sent') && t.includes('No message is sent to the guest') && t.includes('1 unchanged order is not listed here.');`), await evaluate(`return ${panel}.textContent;`));
  check("表格：每行标 Added / Changed / No change；Removed 的单划掉列在最后", await evaluate(`return ${rowOf("R01")}.textContent.includes('Added') && ${rowOf("R02")}.textContent.includes('Changed') && ${rowOf("R03")}.textContent.includes('No change') && !!document.querySelector('tr[data-removed]') && document.querySelector('tbody tr:last-child').textContent.includes('R09');`));
  before = (await mockLog()).length;
  await evaluate("$btn('Apply 2 changes').click();");
  await waitFor(`${panel}.querySelector('[role=alert]')`);
  check("Apply 失败：直接显示后端原话（同旧页面）、按钮可再点", (await evaluate(`return ${panel}.querySelector('[role=alert]').textContent;`)) === "Guest count not found in Quantities: R01" && !(await evaluate("return $btn('Apply 2 changes').disabled;")));
  // 后端没给原话：写 Apply failed. Nothing was saved.
  await ctl({ applyFail: "nodetail" });
  await evaluate("$btn('Apply 2 changes').click();");
  await waitFor(`${panel}.querySelector('[role=alert]')?.textContent === 'Apply failed. Nothing was saved.'`);
  check("Apply 失败且后端没给原话：Apply failed. Nothing was saved.", (await evaluate(`return ${panel}.querySelector('[role=alert]').textContent;`)) === "Apply failed. Nothing was saved.");
  await ctl({ applyFail: false });
  before = (await mockLog()).length;
  await evaluate("$btn('Apply 2 changes').click();");
  await waitFor(`${panel}.textContent.includes('Saved: 1 updated, 1 added. Nothing was sent.')`);
  const ap = (await since(before, (e) => e.path === "/api/tickets-reminder/apply"))[0]?.body;
  check("Apply：只送 Added + Changed、带团期和产品，不发送", ap && ap.service_date === DATE && ap.tour_type === "upper_antelope_tsosie" && ap.guests.map((g) => g.chd_number).join(",") === "R01,R02" && (await since(before, (e) => e.path.endsWith("/send-bulk"))).length === 0, JSON.stringify(ap));
  check("Apply 后两行变 No change、比对框写已保存", await evaluate(`return ${rowOf("R01")}.textContent.includes('No change') && ${rowOf("R02")}.textContent.includes('No change') && !$btn('Apply 2 changes');`));
  await sendAll();
  before = (await mockLog()).length;
  await evaluate(`[...${dialog}.querySelectorAll('button')].find(b => b.textContent.startsWith('Send to')).click();`);
  await waitFor("[...document.querySelectorAll('h2')].some(h => h.textContent === '📬 Send Results')");
  const sentOrders = (await since(before, (e) => e.path.endsWith("/send-bulk"))).flatMap((b) => b.body.guests.map((g) => g.chd_number));
  check("Removed 的单不在发送名单里", !sentOrders.includes("R09") && sentOrders.includes("R01"), sentOrders.join(","));

  // ── 审查修正 ──
  // No address：只发短信、T03 没手机号 → 单独一格，不算 Failed；行里写 No number
  await upload("normal", { serverSkip: [], noPhone: ["T03"] });
  await evaluate("$btn('📱 SMS Only').click();");
  await sleep(100);
  await sendAll();
  await evaluate(`[...${dialog}.querySelectorAll('button')].find(b => b.textContent.startsWith('Send to')).click();`);
  await waitFor("[...document.querySelectorAll('h2')].some(h => h.textContent === '📬 Send Results')");
  const statsNow = "return [...document.querySelectorAll('section [data-stat]')].map(e => e.textContent).join('|');";
  check("No contact（置顶 109）：Sent 10、Failed 0、No contact 1（只发短信、T03 没手机号）、Skipped 2、Total 13", (await evaluate(statsNow)) === "10|0|1|2|13", await evaluate(statsNow));
  check("No number：T03 那一行 SMS 写 No number，灰字 #6B6B6B（置顶 109 Q1）", await evaluate("const tr = [...document.querySelectorAll('tbody tr')].find(t => t.children[0].textContent === 'T03'); return !!tr && tr.children[3].textContent === 'No number' && getComputedStyle(tr.children[3]).color === 'rgb(107, 107, 107)';"));

  // 置顶 109：新后端（每行带 outcome / *_outcome）——SMS + Email，T03 没手机号但邮件发出 ⇒ Sent；T04 后端说两个渠道都真失败 ⇒ Failed。
  await upload("normal", { serverSkip: [], noPhone: ["T03"], newOutcome: true, outcomeOverride: { T04: { outcome: "failed", sms_outcome: "failed", email_outcome: "failed" } } });
  await sendAll();
  await evaluate(`[...${dialog}.querySelectorAll('button')].find(b => b.textContent.startsWith('Send to')).click();`);
  await waitFor("[...document.querySelectorAll('h2')].some(h => h.textContent === '📬 Send Results')");
  check("新后端：照每行 outcome 数——Sent 10 / Failed 1（T04）/ No contact 0 / Skipped 2 / Total 13", (await evaluate(statsNow)) === "10|1|0|2|13", await evaluate(statsNow));
  check("新后端：T03 邮件绿字 Sent、短信灰字 No number；T04 两格红字 Failed", await evaluate("const row = (o) => [...document.querySelectorAll('tbody tr')].find(t => t.children[0].textContent === o); const a = row('T03'), b = row('T04'); const c = (e) => getComputedStyle(e).color; return a.dataset.outcome === 'sent' && a.children[2].textContent === 'Sent' && c(a.children[2]) === 'rgb(59, 109, 17)' && a.children[3].textContent === 'No number' && b.dataset.outcome === 'failed' && b.children[2].textContent === 'Failed' && c(b.children[3]) === 'rgb(163, 45, 45)';"), await evaluate("return [...document.querySelectorAll('tbody tr')].slice(0, 4).map(t => t.textContent).join(' / ');"));
  await ctl({ newOutcome: false, outcomeOverride: {} });

  // Apply 只在「人数算不出」时拦（Annie 2026-10-23 #15，同旧页面）
  await upload("reupload-conflict");
  const panel2 = "document.querySelector('section[aria-label=\"Changes since the last upload\"]')";
  check("同单列两次内容不同：发送被拦，但 Apply 键可点", await evaluate(`return !$btn('Apply 2 changes').disabled && document.body.textContent.includes('Listed twice in this file with different details: R03');`));
  before = (await mockLog()).length;
  await evaluate("$btn('Apply 2 changes').click();");
  await waitFor(`${panel2}.textContent.includes('Saved: 1 updated, 1 added.')`);
  check("同单列两次内容不同：点 Apply 照常存", (await since(before, (e) => e.path === "/api/tickets-reminder/apply")).length === 1);
  await upload("reupload-badpax");
  check("人数算不出：Apply 键仍是可点的（点了才拦）", await evaluate("return !$btn('Apply 2 changes').disabled;"));
  before = (await mockLog()).length;
  await evaluate("$btn('Apply 2 changes').click();");
  await waitFor(`${panel2}.querySelector('[role=alert]')`);
  check("人数算不出：点 Apply 红字 Fix the guest count first.、不发请求", (await evaluate(`return ${panel2}.querySelector('[role=alert]').textContent;`)) === "Fix the guest count first." && (await since(before, (e) => e.path === "/api/tickets-reminder/apply")).length === 0);

  // Apply 存的时候 Start Over 关着（晚到的 Apply 结果不会盖回别的批次）
  await upload("reupload", { applyDelay: 1500 });
  await evaluate("$btn('Apply 2 changes').click();");
  await sleep(200);
  check("Apply 存的时候 ↩ Start Over 关着", await evaluate("return $btn('↩ Start Over').disabled;"));
  await waitFor("document.body.textContent.includes('Saved: 1 updated, 1 added.')");
  check("Apply 存完 ↩ Start Over 恢复", await evaluate("return !$btn('↩ Start Over').disabled;"));

  // 网络断开：不说「Please try again」（同一个框里正叫人别重发）
  await upload("normal", { serverSkip: [] });
  await sendAll();
  await evaluate("window.__realFetch = window.fetch; let n = 0; window.fetch = (u, o) => (String(u).includes('/send-bulk') && ++n === 2 ? Promise.reject(new TypeError('Failed to fetch')) : window.__realFetch(u, o));");
  await evaluate(`[...${dialog}.querySelectorAll('button')].find(b => b.textContent.startsWith('Send to')).click();`);
  await waitFor("!!document.querySelector('[data-maybe-sent]')");
  check("断网（改回旧页面 #2）：回到预览页，红框写已确认发出几位，没有 Please try again", await evaluate("const t = document.querySelector('[data-maybe-sent]').textContent; return t.includes('The page lost contact with the server') && t.includes('10 reminders were confirmed sent') && !t.includes('Please try again');"), await evaluate("return document.querySelector('[data-maybe-sent]').textContent;"));

  // 预览拦截
  await upload("blocked");
  check("拦截：人数算不出 / 同单内容不同 / 缺订单号，三条都写", await evaluate("const a = document.querySelector('[role=alert]').textContent; return a.includes('Guest count not found in Quantities: B01') && a.includes('Listed twice in this file with different details: B02') && a.includes('No order number: No Order Guest');"));
  check("拦截：发送按钮禁用；行标红；Qty 显示 ?", await evaluate(`return [...document.querySelectorAll('button')].find(b => /Send \\d+ Reminder/.test(b.textContent.trim())).disabled && ${rowOf("B01")}.className.includes('fdecec') && ${rowOf("B01")}.children[6].textContent.startsWith('?') && ${rowOf("B02")}.textContent.includes('Listed twice, details differ');`));
  check("CSV 编码提示", await evaluate("return document.body.textContent.includes('This CSV is not saved as UTF-8.');"));
  check("Check-in Time 是算出来的：预览上方蓝条写按几分钟算", await evaluate("const p = [...document.querySelectorAll('[role=status]')].find(e => e.textContent.includes('Check-in Time was worked out')); return !!p && p.textContent.startsWith('ℹ️') && p.className.includes('eaf2fd');"));
  await upload("normal", { serverSkip: [] });
  check("文件自带 Check-in Time：没有蓝条", await evaluate("return !document.body.textContent.includes('Check-in Time was worked out');"));
  await goto(`${APP}/tickets-reminder/send`);
  await waitFor("document.body.textContent.includes('Upload & Preview')");
  check("上传框下的提示：照 Rezdy 原样上传，不再列必填列", await evaluate("const t = document.body.textContent; return t.includes('Upload the CSV exactly as you downloaded it from Rezdy.') && !t.includes('Required columns');"));
  check("How to use 有 Check-in Time 怎么算的一条", await evaluate("return document.body.textContent.includes('The Rezdy CSV has no Check-in Time column.');"));
  // ── 员工也按勾（Annie 2026-10-30 置顶 10c）：没勾 tickets.send 预览照出、没有 Send 键；Super Admin 一项没勾也有 ──
  for (const [label, opts, canSend] of [
    ["员工只勾 tickets.view", { staffPerms: ["tickets.view"] }, false],
    ["员工勾 tickets.send", { staffPerms: ["tickets.view", "tickets.send"] }, true],
    ["Super Admin（一项都没勾）", { staffPerms: null, superAdmin: true }, true],
  ]) {
    await upload("normal", { staffPerms: null, superAdmin: false, ...opts });
    const has = await evaluate("return !!document.querySelector('tbody tr') && [...document.querySelectorAll('main button')].some(b => /Send \\d+ Reminder/.test(b.textContent));");
    const rows = await evaluate("return !!document.querySelector('tbody tr');");
    check(`${label}：门票发送预览照出、${canSend ? "有" : "没有"} Send 键`, rows && has === canSend, String(has));
  }
  await ctl({ staffPerms: null, superAdmin: false });

  // ── 手机版第 ③ 批（Annie 2026-11-01 手机版规则）：View Tracking 不浮着压标题、上传说明进 i、黄 / 蓝框一行、红框照旧全文 ──
  await ctl({ staffPerms: null, superAdmin: false });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await goto(`${APP}/tickets-reminder/send`);
  await waitFor("document.querySelector('input[type=file]')", 30000);
  await sleep(500);
  check("手机：发送页不左右晃；View Tracking 不浮（在卡片上面）", await evaluate(`const vis = (el) => !!el && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().width > 0; const noSway = document.documentElement.scrollWidth <= innerWidth + 1; const btn = (t, root = document) => [...root.querySelectorAll('button, a')].find((b) => b.textContent.trim().startsWith(t)); const t = btn('View Tracking'); const card = document.querySelector('input[type=file]').closest('form'); return noSway && getComputedStyle(t).position === 'static' && t.getBoundingClientRect().bottom <= card.getBoundingClientRect().top + 1;`));
  check("手机：上传说明默认收着，点标题后的 i 才出", await evaluate(`const vis = (el) => !!el && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().width > 0; const noSway = document.documentElement.scrollWidth <= innerWidth + 1; const btn = (t, root = document) => [...root.querySelectorAll('button, a')].find((b) => b.textContent.trim().startsWith(t)); const hint = [...document.querySelectorAll('p')].find((p) => p.textContent.includes('Upload the CSV exactly')); const before = vis(hint); document.querySelector('[data-phone-info]').click(); await new Promise((r) => setTimeout(r, 200)); return !before && vis(hint);`));
  await upload("blocked");
  check("手机：黄框 / 蓝框压成一行 + More；红框（发不了）照旧全文", await evaluate(`const ones = [...document.querySelectorAll('[data-phone-oneline]')]; const red = document.querySelector('main [role=alert]'); return ones.length >= 2 && ones.every((o) => o.dataset.phoneOneline === 'closed' && o.getBoundingClientRect().height < 30) && !red.querySelector('[data-phone-oneline]') && red.getBoundingClientRect().height > 60;`));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await goto(`${APP}/tickets-reminder/send`);
  await waitFor("document.querySelector('input[type=file]')", 30000);
  await sleep(400);
  check("电脑：View Tracking 照旧浮在右上角；上传说明直接显示", await evaluate(`const vis = (el) => !!el && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().width > 0; const noSway = document.documentElement.scrollWidth <= innerWidth + 1; const btn = (t, root = document) => [...root.querySelectorAll('button, a')].find((b) => b.textContent.trim().startsWith(t)); const hint = [...document.querySelectorAll('p')].find((p) => p.textContent.includes('Upload the CSV exactly')); return getComputedStyle(btn('View Tracking')).position === 'fixed' && vis(hint) && !vis(document.querySelector('[data-phone-info]'));`));
}

main().catch((e) => { console.error(e); process.exit(2); });
