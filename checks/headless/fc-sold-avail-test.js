// 7 Days Forecast：所有产品都用 Sold / Avail（Annie 2026-12-10「Forecast动手」，preview 8J1PDhnwDtVhuM6yMouZtY）。
// 前提：mock（fc-mock.js）开 MOCK_CTL={"canyon":"live","allSeats":true,"tickets":"live"}，next dev 指向 mock。
// 用法：APP_URL=http://localhost:3271 MOCK_URL=http://127.0.0.1:8871 node checks/headless/fc-sold-avail-test.js
const { spawn } = require("child_process");
const path = require("path");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9341;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  → ${detail}` : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ctl(body) {
  await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(body) });
}

let ws;
let msgId = 0;
const pending = new Map();
const pageErrors = [];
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
async function openForecast() {
  // dev server 第一次编译 / 换宽度后有时超过 15 秒：等久一点，不行就重开一次。
  for (let attempt = 0; attempt < 2; attempt++) {
    await cdp("Page.navigate", { url: `${APP}/forecast` });
    await sleep(300);
    // 上一次停在 Ticket 标签的话会记住：先切回 Bus Tour。
    await waitFor("document.querySelector('[data-forecast-tab=\"bus\"]')", 30000);
    await evaluate(`const t = document.querySelector('[data-forecast-tab="bus"]'); if (t && t.getAttribute('aria-selected') !== 'true') t.click(); return true;`);
    if (await waitFor("document.querySelector('[data-sold-avail]') && document.querySelector('[data-canyon-bar]')", 30000)) {
      await sleep(300);
      return;
    }
  }
  throw new Error("Forecast page did not load");
}

// 子行（data-kind=sub）里某一天的格子；文字去掉多余空白。
const SUB = (block, label, section = "") =>
  `tr[data-block="${block}"][data-section="${section}"][data-kind="sub"][data-label="${label}"]`;
const cellText = (block, label, day, section = "") =>
  evaluate(`const e = document.querySelector('${SUB(block, label, section)} td[data-day="${day}"]'); return e ? e.textContent.split(String.fromCharCode(160)).join(' ').split(' ').filter(Boolean).join(' ') : null;`);
const cellState = (block, label, day, section = "") =>
  evaluate(`const e = document.querySelector('${SUB(block, label, section)} td[data-day="${day}"] [data-sold-avail]'); return e ? e.dataset.state : null;`);
const availColor = (block, label, day, section = "") =>
  evaluate(`const e = document.querySelector('${SUB(block, label, section)} td[data-day="${day}"] [data-avail]'); return e ? getComputedStyle(e).color : null;`);
const RED = "rgb(248, 113, 113)";
const YELLOW = "rgb(252, 211, 77)";
const BLUE = "rgb(125, 211, 252)";

async function main() {
  const chrome = spawn(CHROME, [
    "--headless=new",
    "--disable-gpu",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, process.env.CHROME_PROFILE || "chrome-profile-fcsa")}`,
    "--window-size=1280,1000",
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
    } else if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params.exceptionDetails || {};
      pageErrors.push(`${d.exception?.description || d.text || "exception"} @ ${d.url || d.scriptId || "?"}:${d.lineNumber}`);
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      pageErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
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

async function run() {
  const meta = await (await fetch(`${MOCK}/__meta`)).json();
  const D = meta.days; // D[1] = today
  await ctl({ canyon: "live", allSeats: true, tickets: "live", canyonRefreshFail: false });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
  await openForecast();

  // ── 页头 ──
  check(
    "页头：Seats: updated … · estimate（不再写 Antelope seats）",
    await evaluate(`const b = document.querySelector('[data-canyon-bar]'); return b.textContent.includes('Seats: updated') && !b.textContent.includes('Antelope') && b.textContent.includes('· estimate');`),
  );

  // ── 单一产品的团：多一行「Sold / Avail」，粗体总数行不动 ──
  for (const [block, label, section, name] of [
    [4, "Hoover Dam", "", "Hoover Dam"],
    [7, "Grand Canyon West", "", "Grand Canyon West"],
    [7, "Grand Canyon West · Sunset", "Sunset", "Sunset"],
    [9, "Ghost Tour", "", "Ghost Tour（没座位数）"],
    [12, "Private", "", "Private（没座位数）"],
  ]) {
    check(
      `单一产品 ${name}：粗体总数行下多一行产品行，行名只写「Sold / Avail」`,
      await evaluate(`const rows = [...document.querySelectorAll('tr[data-block="${block}"][data-section="${section}"][data-kind="sub"]')]; if (rows.length !== 1 || rows[0].dataset.label !== '${label}') return false; const t = rows[0].querySelector('td').textContent.trim(); return t === 'Sold / Avail';`),
    );
    check(
      `单一产品 ${name}：粗体总数行照旧是一个数字，没有 Sold / Avail`,
      await evaluate(`const tr = document.querySelector('tr[data-block="${block}"][data-section="${section}"][data-kind="total"]'); return !!tr && !tr.querySelector('[data-sold-avail]') && /^\\d+$/.test(tr.querySelector('td[data-day="${D[1]}"]').textContent.trim());`),
    );
  }
  check(
    "Hoover 总数行今天还是 15（没被改成 Sold / Avail）",
    (await evaluate(`return document.querySelector('td[data-block="4"][data-section=""][data-kind="total-cell"][data-day="${D[1]}"]').textContent.trim();`)) === "15",
  );

  // ── 数字和颜色 ──
  check("Hoover 今天 15 / 9 浅蓝", (await cellText(4, "Hoover Dam", D[1])) === "15 / 9" && (await availColor(4, "Hoover Dam", D[1])) === BLUE);
  check("Hoover 卖出 0 那天：估算封顶到总座位 24", (await cellText(4, "Hoover Dam", D[2])) === "0 / 24");
  check(
    // Annie 2026-12-24「超卖就显示负数，我们需要如实反映…」：取代原来的「显示 0、不出负数」。A0 5、S0 0、现在 15 ⇒ -10。
    "超卖（估算算出来是负数）：如实显示负数 -10、红色",
    (await cellText(4, "Hoover Dam", D[3])) === "15 / -10" &&
      (await cellState(4, "Hoover Dam", D[3])) === "full" &&
      (await availColor(4, "Hoover Dam", D[3])) === RED,
    String(await cellText(4, "Hoover Dam", D[3])),
  );
  check("West Rim 今天 20 / 36 浅蓝", (await cellText(3, "West Rim Bus Tour", D[1])) === "20 / 36" && (await availColor(3, "West Rim Bus Tour", D[1])) === BLUE);
  check("West Rim 剩 3：黄色", (await cellText(3, "West Rim Bus Tour", D[2])) === "20 / 3" && (await availColor(3, "West Rim Bus Tour", D[2])) === YELLOW);
  check("West Rim 剩 0：红色", (await cellText(3, "West Rim Bus Tour", D[3])) === "20 / 0" && (await availColor(3, "West Rim Bus Tour", D[3])) === RED);
  check(
    "Grand Canyon West：Rezdy 那天没场次 ⇒ No data + 提示",
    (await cellText(7, "Grand Canyon West", D[4])) === "18 / No data" &&
      (await evaluate(`return document.querySelector('${SUB(7, "Grand Canyon West")} td[data-day="${D[4]}"] [data-avail]').title === 'Rezdy has no session that day';`)),
  );
  check(
    "Upper Antelope：Rezdy 容量被人调成 0（cap）⇒ 12 / Cap + 提示（Annie 2026-12-24「把no data改成Cap」）",
    (await cellText(11, "Upper", D[9])) === "12 / Cap" &&
      (await cellState(11, "Upper", D[9])) === "cap" &&
      (await evaluate(`return document.querySelector('${SUB(11, "Upper")} td[data-day="${D[9]}"] [data-avail]').title === ${JSON.stringify("The session's capacity was set to 0 in Rezdy (see Notes)")};`)),
    String(await cellText(11, "Upper", D[9])),
  );
  check("Grand Canyon West 主块：18 / 12（30 − 已卖 18）", (await cellText(7, "Grand Canyon West", D[1])) === "18 / 12");
  check("Sunset 块（section=Sunset）用自己的座位数：10 / 2（12 − 已卖 10）", (await cellText(7, "Grand Canyon West · Sunset", D[1], "Sunset")) === "10 / 2");

  // ── 没有座位数 ⇒ 「—」+ 提示 ──
  check(
    "Private 没有座位数：9 / —，悬停 No seat count from Rezdy for this tour.",
    (await cellText(12, "Private", D[7])) === "9 / —" &&
      (await cellState(12, "Private", D[7])) === "none" &&
      (await evaluate(`return document.querySelector('${SUB(12, "Private")} td[data-day="${D[7]}"] [data-avail]').title === 'No seat count from Rezdy for this tour.';`)),
  );
  check("Ghost Tour 没有座位数：0 / —", (await cellText(9, "Ghost Tour", D[1])) === "0 / —");

  // ── Shuttle（outbound / inbound）──
  check(
    "West Rim Outbound shuttle：行名 + Sold / Avail，格子 5 / —",
    (await evaluate(`return document.querySelector('${SUB(3, "Outbound")} td').textContent;`)) === "OutboundSold / Avail" &&
      (await cellText(3, "Outbound", D[1])) === "5 / —",
  );
  check("West Rim Inbound shuttle：0 / —", (await cellText(3, "Inbound", D[1])) === "0 / —");
  check(
    "Antelope 多产品照旧：Upper / Lower / X 行名 + Sold / Avail，格子 12 / 18、14 / 4、0 / 7",
    (await evaluate(`return document.querySelector('${SUB(11, "Upper")} td').textContent;`)) === "UpperSold / Avail" &&
      (await cellText(11, "Upper", D[1])) === "12 / 18" &&
      (await cellText(11, "Lower", D[1])) === "14 / 4" &&
      (await cellText(11, "X", D[1])) === "0 / 7",
  );

  // ── 停开的那天 ──
  check(
    "停开的那天（West Rim 10-14）：子行格子是「-」，不是 Sold / Avail",
    (await cellText(3, "West Rim Bus Tour", D[6])) === "-" &&
      !(await evaluate(`return !!document.querySelector('${SUB(3, "West Rim Bus Tour")} td[data-day="${D[6]}"] [data-sold-avail]');`)),
  );

  // ── How to use ──
  await evaluate(`const d = [...document.querySelectorAll('details')].find((e) => e.textContent.includes('How to use')); if (d) d.open = true; return true;`);
  check(
    "How to use 有 Sold / Avail 那一条（英文）",
    await evaluate(`const t = document.body.textContent; return t.includes('Sold / Avail: each product row shows two numbers') && t.includes('means we don') && t.includes('click Refresh for the latest');`),
  );

  check(
    "电脑 1280：整页不左右晃",
    await evaluate("return document.documentElement.scrollWidth <= window.innerWidth;"),
  );

  // ── Ticket 标签：左上角 Sold / Avail ──
  await evaluate(`document.querySelector('[data-forecast-tab="ticket"]').click(); return true;`);
  await waitFor("document.querySelector('[data-ticket-grid]')", 8000);
  check(
    "Ticket 标签：左上角写 Sold / Avail（不是 Sold / Left）",
    await evaluate(`const g = document.querySelector('[data-ticket-grid]'); return g.textContent.includes('Sold / Avail') && !g.textContent.includes('Sold / Left');`),
  );

  // ── 快照接口没上线（404）：页面照旧，没有 Sold / Avail ──
  await ctl({ canyon: "" });
  await cdp("Page.navigate", { url: `${APP}/forecast` });
  await waitFor("document.querySelector('tr[data-kind=total]')");
  await sleep(800);
  check(
    "快照 404：没有 Sold / Avail，单一产品的团照旧不画产品行",
    await evaluate(`return !document.querySelector('[data-sold-avail]') && document.querySelectorAll('tr[data-block="4"][data-kind="sub"]').length === 0;`),
  );
  await ctl({ canyon: "live" });

  // ── 手机 390 ──
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await openForecast();
  check(
    "手机 390：整页不左右晃",
    await evaluate("return document.documentElement.scrollWidth <= window.innerWidth;"),
  );
  check(
    "手机 390：每个产品行的行名 + Sold / Avail 都装在左列里，不溢出",
    await evaluate(`const tds = [...document.querySelectorAll('tr[data-kind="sub"] td:first-child')]; return tds.length >= 10 && tds.every((td) => td.scrollWidth <= td.clientWidth + 1);`),
  );
  check("手机 390：Hoover 15 / 9", (await cellText(4, "Hoover Dam", D[1])) === "15 / 9");

  check("整个过程页面没有报错", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
