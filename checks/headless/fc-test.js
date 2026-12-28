// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /forecast（7 Days Forecast）。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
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
let META;
async function meta() {
  if (!META) META = await (await fetch(`${MOCK}/__meta`)).json();
  return META;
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

const HELPERS = `
window.$t = (sel) => [...document.querySelectorAll(sel)].map(e => e.textContent.trim());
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
  await waitFor("document.querySelector('table')");
  await helpers();
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

async function main() {
  const chrome = spawn(CHROME, [
    "--headless=new",
    "--disable-gpu",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, process.env.CHROME_PROFILE || "chrome-profile")}`,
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

const dialog = "document.querySelector('[role=dialog]')";
// 块的身份是 (manifest_id, section)，不只是 manifest_id（forecast-sections，后端 a48311e）——
// section 默认 ""（主块），测单独成块的节（如 Sunset）时显式传。
const cclCell = (block, day, section = "") => `document.querySelector('td[data-block="${block}"][data-section="${section}"][data-kind="crew-ccl"][data-day="${day}"]')`;
const pastCell = (block, day, section = "") => `document.querySelector('td[data-block="${block}"][data-section="${section}"][data-kind="crew-plan-past"][data-day="${day}"]')`;
const planCell = (block, day, section = "") => `document.querySelector('td[data-block="${block}"][data-section="${section}"][data-kind="crew-plan"][data-day="${day}"]')`;
const totalCell = (block, day, section = "") => `document.querySelector('td[data-block="${block}"][data-section="${section}"][data-kind="total-cell"][data-day="${day}"]')`;
const totalRow = (block, section = "") => `document.querySelector('tr[data-block="${block}"][data-section="${section}"][data-kind="total"]')`;
const subRows = (block, section = "") => `[...document.querySelectorAll('tr[data-block="${block}"][data-section="${section}"][data-kind="sub"]')]`;
async function since(before, filter) {
  return (await mockLog()).slice(before).filter(filter);
}
async function waitReq(before, filter) {
  for (let i = 0; i < 40; i++) {
    const s = await since(before, filter);
    if (s.length) return s;
    await sleep(150);
  }
  return since(before, filter);
}

async function run() {
  const { days: DAYS, today: TODAY } = await meta();

  await openPage(`${APP}/forecast`);
  check("标题", await evaluate("return document.querySelector('h1').textContent === '7 Days Forecast';"));

  // ── Ticket 标签（Annie 2026-12-02「1A 2拿掉 3沿用， 7 days 默认打开时Bus页面。 动手」）──
  {
    const tab = (k) => `document.querySelector('[data-forecast-tab="${k}"]')`;
    const tcell = (kind, day, session) => `document.querySelector('tr[data-ticket-product="P0JEQM"][data-kind="${kind}"]${session ? `[data-session="${session}"]` : ""} td[data-day="${day}"]')`;
    const ttext = (kind, day, session) => evaluate(`return ${tcell(kind, day, session)}.textContent.trim();`);
    const tstate = (kind, day, session) => evaluate(`return ${tcell(kind, day, session)}.querySelector('[data-sold-avail]').dataset.state;`);
    await sleep(800);
    check(
      "Ticket：后端没上线、不是 Super Admin ⇒ 没有 Ticket 标签（也不出只有一个的标签条），Bus Tour 照旧",
      await evaluate(`return !document.querySelector('[role=tablist][aria-label="Forecast type"]') && !document.querySelector('[data-forecast-tab]') && !!document.querySelector('[data-forecast-grid]');`),
    );
    await ctl({ superAdmin: true });
    await openPage(`${APP}/forecast`);
    await waitFor(tab("ticket"));
    check(
      "Ticket：后端没上线、Super Admin ⇒ 有 Ticket 标签、带 SOON；默认是 Bus Tour",
      await evaluate(`return ${tab("bus")}.getAttribute('aria-selected') === 'true' && ${tab("ticket")}.getAttribute('aria-selected') === 'false' && ${tab("bus")}.textContent === 'Bus Tour' && ${tab("ticket")}.textContent === 'TicketSOON' && !!document.querySelector('[data-forecast-grid]') && !document.querySelector('[data-ticket-view]');`),
    );
    const before = (await mockLog()).length;
    await evaluate(`${tab("ticket")}.click(); return true;`);
    await waitFor("document.querySelector('[data-ticket-missing]')");
    check(
      "Ticket：后端没上线（404）⇒ 一句 Ticket numbers are not available yet.，Bus Tour 的表不显示",
      await evaluate(`return document.querySelector('[data-ticket-missing]').textContent === 'Ticket numbers are not available yet.' && !document.querySelector('[data-forecast-grid]') && ${tab("ticket")}.getAttribute('aria-selected') === 'true';`),
    );
    check("Ticket：点标签读 GET /api/forecast/tickets-60-day", (await since(before, (e) => e.path === "/api/forecast/tickets-60-day")).length === 1);
    await ctl({ tickets: "live", superAdmin: false });
    await openPage(`${APP}/forecast`);
    await waitFor(tab("ticket"));
    check(
      "Ticket：后端上线 ⇒ 员工也有 Ticket 标签、没有 SOON；默认仍是 Bus Tour",
      await evaluate(`return ${tab("ticket")}.textContent === 'Ticket' && ${tab("bus")}.getAttribute('aria-selected') === 'true' && !!document.querySelector('[data-forecast-grid]');`),
    );
    await evaluate(`${tab("ticket")}.click(); return true;`);
    await waitFor("document.querySelector('[data-ticket-grid]')");
    check(
      "Ticket：Lower TKT 一块，粗体汇总行在上，下面三场按时间，没开始时间的排最后（No start time）",
      await evaluate(`const rows = [...document.querySelectorAll('tr[data-ticket-product="P0JEQM"]')]; return rows.length === 5 && rows[0].dataset.kind === 'total' && rows[0].querySelector('td').textContent === "Lower TKT" && rows.slice(1).map(r => r.querySelector('td').textContent).join('|') === '8:00 AM|10:30 AM|1:00 PM|No start time';`),
    );
    check(
      "Ticket：日期横排 60 天，今天那列标 Today",
      await evaluate(`const ths = [...document.querySelectorAll('[data-ticket-grid] th[data-day]')]; return ths.length === 60 && document.querySelector('[data-ticket-grid] th[data-day="${TODAY}"]').textContent.includes('Today');`),
    );
    check(
      "Ticket：今天 汇总 50 / 12（含没时间的 2 位，浅蓝），10:30 AM 20 / 0（红）；No start time 行 2 / —",
      (await ttext("session", TODAY, "none")) === "2 / —" && (await ttext("total", TODAY)) === "50 / 12" && (await tstate("total", TODAY)) === "normal" && (await ttext("session", TODAY, "10:30")) === "20 / 0" && (await tstate("session", TODAY, "10:30")) === "full",
      `${await ttext("total", TODAY)} ${await ttext("session", TODAY, "10:30")}`,
    );
    check(
      "Ticket：超卖显示负数、红色（汇总 63 / -3，8:00 AM 20 / -1）",
      (await ttext("total", DAYS[2])) === "63 / -3" && (await tstate("total", DAYS[2])) === "full" && (await ttext("session", DAYS[2], "08:00")) === "20 / -1" && (await tstate("session", DAYS[2], "08:00")) === "full",
    );
    check(
      "Ticket：Rezdy 没数据 ⇒「—」，带鼠标提示",
      (await ttext("total", DAYS[3])) === "20 / —" && (await evaluate(`return ${tcell("session", DAYS[3], "13:00")}.querySelector('[data-avail]').title === 'No seat data from Rezdy for that day';`)),
      await ttext("total", DAYS[3]),
    );
    check("Ticket：后端不给 low_max 也照 Bus 阈值，剩 1–5 黄色（1:00 PM 剩 3）", (await ttext("session", DAYS[4], "13:00")) === "17 / 3" && (await tstate("session", DAYS[4], "13:00")) === "low");
    check(
      "Ticket：没有 Bus Tour 的选项（车型颜色、Hide rows），有自己的 How to use，页头说明换成门票",
      await evaluate(`return ![...document.querySelectorAll('label')].some(l => l.textContent.includes('Hide rows')) && [...document.querySelectorAll('details summary')].some(s => s.textContent.includes('How to use — Ticket')) && document.querySelector('header p').textContent.includes('One block per ticket product');`),
    );
    const beforeRefresh = (await mockLog()).length;
    await evaluate("document.querySelector('[data-ticket-refresh]').click(); return true;");
    await waitFor("document.querySelector('[data-ticket-updated]').textContent.includes('11:30 AM')", 8000);
    check(
      "Ticket：点 Refresh ⇒ POST 拉 Rezdy 一次、重读这页，时间更新（LA 11:30 AM）",
      (await since(beforeRefresh, (e) => e.method === "POST" && e.path === "/api/forecast/canyon-availability/refresh")).length === 1 &&
        (await since(beforeRefresh, (e) => e.path === "/api/forecast/tickets-60-day")).length === 1 &&
        (await evaluate("return document.querySelector('[data-ticket-updated]').textContent.includes('11:30 AM');")),
    );
    await ctl({ ticketRowInBus: true });
    await openPage(`${APP}/forecast`);
    check(
      "Bus Tour：重新打开回到 Bus Tour；60-day 带了门票行也不画（「2拿掉」）",
      await evaluate(`return ${tab("bus")}.getAttribute('aria-selected') === 'true' && !!document.querySelector('[data-forecast-grid]') && ![...document.querySelectorAll('[data-forecast-grid] tr')].some(r => r.textContent.includes('Lower TKT'));`),
    );
    await ctl({ ticketRowInBus: false, tickets: "" });
    await openPage(`${APP}/forecast`);
  }

  // ── 今天高亮（today 是 days[1]，不是 index 0——不能是前端写死的）──
  check(
    "今天那一列表头标 Today、带高亮属性",
    await evaluate(`return document.querySelector('th[data-day="${TODAY}"]').getAttribute('data-today') === 'true' && document.querySelector('th[data-day="${TODAY}"]').textContent.includes('Today');`),
  );
  check(
    "前一天（index 0）不标 Today",
    await evaluate(`return document.querySelector('th[data-day="${DAYS[0]}"]').getAttribute('data-today') === null && !document.querySelector('th[data-day="${DAYS[0]}"]').textContent.includes('Today');`),
  );

  // ── 多细行的块（West Rim Bus Tour）──
  check(
    "West Rim 块：Total 行 + 3 行细行（tour/outbound/inbound 都显示，hideZero 关着）",
    await evaluate(`return !!${totalRow(3)} && ${subRows(3)}.length === 3;`),
    await evaluate(`return ${subRows(3)}.map(r => r.dataset.label).join('|');`),
  );
  check(
    "Total 行文字：只有路线名，不写 Total（Annie 2026-10-13）",
    await evaluate(`return ${totalRow(3)}.querySelector('td').textContent.trim() === 'West Rim Bus Tour';`),
  );
  check(
    "West Rim 当天 Total = 20 + max(5,0) = 25",
    await evaluate(`return ${totalCell(3, TODAY)}.textContent.trim() === '25';`),
  );

  // ── 只有一个分项、和粗体行一样的块（模拟数据里的 Hoover Dam）只显示粗体行——同 CCL 表里的 VOF 两块（Annie 2026-10-13 截图）──
  check(
    "单分项且等于粗体行的块：只有粗体行，没有分项（同 CCL 的 VOF）",
    await evaluate(`return !!${totalRow(4)} && ${subRows(4)}.length === 0;`),
  );

  // ── CCL 表里还没数据的行先占位（Annie 2026-10-13：「全部保留它的表格」）──
  const cclRows = (block, section = "") => `[...document.querySelectorAll('tr[data-block="${block}"][data-section="${section}"][data-kind="ccl"]')].map(r => r.dataset.label)`;
  check(
    "CCL 行：普通块 Driver / Guide 下面有 Crew notes、Notes，没字的格子写 —（Notes 同 Crew notes）",
    await evaluate(`const rows = [...document.querySelectorAll('tr[data-block="4"][data-section=""]')]; const kinds = rows.map(r => r.dataset.kind + ':' + (r.dataset.label || '')); return JSON.stringify(kinds) === JSON.stringify(['total:', 'crew:', 'ccl:Crew notes', 'ccl:Notes']) && rows.slice(-1)[0].querySelectorAll('td')[1].textContent.startsWith('—');`),
    await evaluate(`return JSON.stringify([...document.querySelectorAll('tr[data-block="4"][data-section=""]')].map(r => r.dataset.kind + ':' + (r.dataset.label || '')));`),
  );
  check(
    "CCL 行：Sunset 块粗体行上面有 Sunset depart times（块的粗分隔线画在它上面），下面只有 Crew notes、没有 Notes",
    await evaluate(`const r = document.querySelector('tr[data-block="7"][data-section="Sunset"]'); return r.dataset.kind === 'ccl' && r.dataset.label === 'Sunset depart times' && r.querySelector('td').className.includes('border-t-[3px]') && !${totalRow(7, "Sunset")}.querySelector('td').className.includes('border-t-[3px]') && JSON.stringify(${cclRows(7, "Sunset")}) === JSON.stringify(['Sunset depart times', 'Crew notes']);`),
  );

  // ── 车型上色（tiers 有数据）──
  // 柔和的配色（Annie 2026-10-12 在预览里选的）。
  const swatchGreen = hexToRgb("#64877a");
  const swatchYellow = hexToRgb("#cbbb84");
  const defaultBg = hexToRgb("#13263f");
  check(
    "Color totals by vehicle 默认开着：West Rim 当天 Total(25) 落在 Temsa 档，上绿色",
    await evaluate(`return getComputedStyle(${totalCell(3, TODAY)}).backgroundColor === '${swatchGreen}';`),
    await evaluate(`return getComputedStyle(${totalCell(3, TODAY)}).backgroundColor;`),
  );
  check(
    "Hoover 当天 Total(15) 落在 Sprinter 档，上黄色（深色字）",
    await evaluate(`const s = getComputedStyle(${totalCell(4, TODAY)}); return s.backgroundColor === '${swatchYellow}' && s.color === 'rgb(28, 25, 23)';`),
    await evaluate(`const s = getComputedStyle(${totalCell(4, TODAY)}); return s.backgroundColor + ' / ' + s.color;`),
  );
  check(
    "Hoover index 2（Total=0）一律不上色",
    await evaluate(`return getComputedStyle(${totalCell(4, DAYS[2])}).backgroundColor === '${defaultBg}';`),
  );
  check(
    "图例：按 vehicle_tiers 顺序和文字生成（含档位数字）",
    await evaluate("return document.body.textContent.includes('Sprinter (≤ 20)') && document.body.textContent.includes('Temsa (≤ 39)') && document.body.textContent.includes('Additional vehicle (> 54)');"),
  );
  await evaluate("[...document.querySelectorAll('label')].find(l => l.textContent.includes('Color totals by vehicle')).querySelector('input').click();");
  await sleep(150);
  check(
    "关掉开关：West Rim 当天 Total 回到默认底色、图例消失",
    await evaluate(`return getComputedStyle(${totalCell(3, TODAY)}).backgroundColor === '${defaultBg}' && !document.body.textContent.includes('Sprinter (≤ 20)');`),
  );
  await evaluate("[...document.querySelectorAll('label')].find(l => l.textContent.includes('Color totals by vehicle')).querySelector('input').click();");
  await sleep(150);
  check("重新打开：又上色了", await evaluate(`return getComputedStyle(${totalCell(3, TODAY)}).backgroundColor === '${swatchGreen}';`));

  // ── Hide rows that are all 0 ──
  check("Ghost Tour（全零块）默认显示", await evaluate(`return !!${totalRow(9)};`));
  check("West Rim 的 Inbound（全零子行）默认显示", await evaluate(`return ${subRows(3)}.some(r => r.dataset.label === 'Inbound');`));
  await evaluate("[...document.querySelectorAll('label')].find(l => l.textContent.includes('Hide rows that are all 0')).querySelector('input').click();");
  await sleep(150);
  check("勾选后：Ghost Tour 整块消失", await evaluate(`return !${totalRow(9)};`));
  check(
    "勾选后：West Rim 的 Inbound 消失，Total 和 Outbound 还在",
    await evaluate(`return !${subRows(3)}.some(r => r.dataset.label === 'Inbound') && ${subRows(3)}.some(r => r.dataset.label === 'Outbound') && !!${totalRow(3)};`),
  );
  check("勾选后：West Rim 的 Driver / Guide 行还在（不会被连带隐藏）", await evaluate(`return !!document.querySelector('tr[data-block="3"][data-kind="crew"]');`));
  await evaluate("[...document.querySelectorAll('label')].find(l => l.textContent.includes('Hide rows that are all 0')).querySelector('input').click();");
  await sleep(150);
  check("取消勾选：Ghost Tour 和 Inbound 都回来了", await evaluate(`return !!${totalRow(9)} && ${subRows(3)}.some(r => r.dataset.label === 'Inbound');`));

  // ── CCL 来源：只读、不可点 ──
  check(
    "CCL 来源格子：没有 CCL / PLAN 胶囊（Annie 2026-10-13 拿掉）、readable 文案、没有 button（不可点）",
    await evaluate(`const c = ${cclCell(3, DAYS[4])}; return !c.textContent.includes('CCL') && c.textContent.includes('Bus A: FREDDY / GIA · 768') && !c.querySelector('button');`),
  );
  check(
    "CCL 关闭的那天：显示 Closed 和原因",
    await evaluate(`return document.querySelector('td[data-block="3"][data-kind="crew-ccl"][data-day="${DAYS[5]}"]').textContent.includes('Closed: Road closed for weather');`),
  );

  // ── 最左一列字号统一（Annie 2026-10-30「15px 半粗 动手」，preview 第 5 版）──
  check(
    "左列所有名字（黄色路线名、产品行、Driver / Guide、Crew notes、Notes 等）都是 15px、半粗 600，路线名照旧黄色",
    await evaluate(`const tds = [...document.querySelectorAll('tbody tr[data-kind] > td:first-child')]; const kinds = new Set(tds.map((td) => td.closest('tr').dataset.kind)); const bad = tds.filter((td) => { const s = getComputedStyle(td); return s.fontSize !== '15px' || s.fontWeight !== '600'; }).map((td) => td.closest('tr').dataset.kind + ':' + td.textContent.trim().slice(0, 20)); return tds.length > 20 && ['total', 'sub', 'crew', 'ccl'].every((k) => kinds.has(k)) && bad.length === 0 && getComputedStyle(${totalRow(3)}.firstElementChild).color === 'rgb(250, 204, 21)' || JSON.stringify(bad);`) === true,
  );
  check(
    "左列宽度不变；长路线名（Grand Canyon West · Sunset）折行，不压到第一天的格子上",
    await evaluate(`const td = ${totalRow(7, "Sunset")}.firstElementChild; const next = td.nextElementSibling; return td.getBoundingClientRect().width <= 191 && td.scrollWidth <= td.clientWidth + 1 && td.getBoundingClientRect().right <= next.getBoundingClientRect().left + 1 && td.getBoundingClientRect().height > 30;`),
  );
  check(
    "表头日期和格子里的数字不动（12.5px）",
    await evaluate(`return getComputedStyle(document.querySelector('thead th[data-day]')).fontSize === '12.5px' && getComputedStyle(${totalCell(3, TODAY)}).fontSize === '12.5px';`),
  );

  // ── forecast-sections：单独成块的节（Grand Canyon West · Sunset，和主块共用 manifest_id 7）──
  check(
    "主块和 Sunset 块都渲染，各自的 Total 和名字对（(manifest_id, section) 当 key，不互相覆盖）",
    await evaluate(`return ${totalRow(7)}.textContent.includes('Grand Canyon West') && !${totalRow(7)}.textContent.includes('Sunset') && ${totalRow(7, "Sunset")}.textContent.includes('Grand Canyon West · Sunset') && ${totalCell(7, TODAY)}.textContent.trim() === '18' && ${totalCell(7, TODAY, "Sunset")}.textContent.trim() === '10';`),
  );
  check(
    "Sunset 块 CCL 当天：lines 恒为空、in_main_block 占位「See Grand Canyon West」，不是普通的「—」",
    await evaluate(`const c = ${cclCell(7, DAYS[4], "Sunset")}; return c.textContent.includes('See Grand Canyon West') && !c.textContent.trim().endsWith('—') && !c.querySelector('button');`),
  );
  check(
    "同一天主块显示真实车次（不受 Sunset 占位影响）",
    await evaluate(`const c = ${cclCell(7, DAYS[4])}; return c.textContent.includes('Bus C: RAY · 512');`),
  );
  check(
    "不开团的日子标「-」不标 0（Annie 2026-10-14）：West Rim CCL Closed 那天粗体行和分项都是 -；别的 0 照旧写 0",
    await evaluate(`const cells = [...document.querySelectorAll('tr[data-block="3"][data-section=""] td[data-day="${DAYS[5]}"]')].filter(td => td.closest('tr').dataset.kind === 'total' || td.closest('tr').dataset.kind === 'sub'); return cells.length >= 2 && cells.every(td => td.textContent.trim() === '-') && ${totalCell(4, DAYS[2])}.textContent.trim() === '0';`),
  );
  check(
    "CCL 写了 Closed 却有人订（不该有）：照样显示人数，不藏成 -",
    await evaluate(`return ${totalCell(7, DAYS[5])}.textContent.trim() === '18';`),
  );
  check(
    "Sunset 是独立的一条线（Annie 2026-10-11）：主块 Closed 那天，Sunset 不跟着关、显示它自己的车",
    await evaluate(`const s = ${cclCell(7, DAYS[5], "Sunset")}; return ${cclCell(7, DAYS[5])}.textContent.includes('Closed: Snow') && !s.textContent.includes('Closed') && s.textContent.includes('Bus S: LEE · 610') && !s.textContent.includes('See ');`),
  );

  // Sunset 块排导游：POST 要带这个块自己的 section，不能漏传或传成主块的 ""。
  check("Sunset 块 Plan 格子可点", await evaluate(`return !!${planCell(7, DAYS[2], "Sunset")}.querySelector('button');`));
  await evaluate(`${planCell(7, DAYS[2], "Sunset")}.querySelector('button').click();`);
  await waitFor(dialog);
  check(
    "编辑框标题是 Sunset 块的名字（不是主块名字）",
    await evaluate(`return ${dialog}.textContent.includes('Grand Canyon West · Sunset');`),
  );
  await evaluate(`$setValue(${dialog}.querySelector('input[aria-label="Guide name"]'), 'GIA');`);
  let gcwBefore = (await mockLog()).length;
  await evaluate(`$btn('Add guide', ${dialog}).click();`);
  const addSunset = (await waitReq(gcwBefore, (e) => e.path === "/api/forecast/guide-plan" && e.method === "POST"))[0];
  check(
    "请求体带 section: \"Sunset\"（不是主块的 \"\"）",
    addSunset?.body.manifest_id === 7 && addSunset.body.section === "Sunset",
    JSON.stringify(addSunset?.body),
  );
  await waitFor(`${dialog}.textContent.includes('GIA')`);
  await evaluate(`$btn('Close', ${dialog}).click();`);
  await sleep(150);
  check(
    "加到 Sunset 块后，同一天主块的 Plan 格子不受影响（两块的排班不串）",
    await evaluate(`return !${planCell(7, DAYS[2])}.textContent.includes('GIA');`),
  );

  // ── 过去的日子：即使是 plan 来源也不能点 ──
  check(
    "过去的日子（index 0，plan 来源）：没有 Plan 胶囊、显示名字、没有 button",
    await evaluate(`const c = ${pastCell(3, DAYS[0])}; return !c.textContent.includes('Plan') && c.textContent.includes('Past Guide (not editable)') && !c.querySelector('button');`),
  );

  // 样式（Annie 2026-10-13）：分项行文字和数字高亮白；Driver / Guide 左对齐（10-13 晚，原来居中）；图例文字高亮白；有内容的那几天列加宽
  check("分项行文字和数字是高亮白（text-white，不是 /70）", await evaluate(`const r = ${subRows(3)}[0]; return [...r.children].every(td => td.className.split(' ').includes('text-white'));`));
  check("Driver / Guide 标签和上面的分项行一样左对齐（Annie 2026-10-13 晚，取代居中）", await evaluate(`const c = document.querySelector('tr[data-kind=crew] td'); const s = ${subRows(3)}[0].children[0]; return getComputedStyle(c).textAlign === 'left' && getComputedStyle(c).paddingLeft === getComputedStyle(s).paddingLeft;`));
  check("页头说明收进 i（样稿 A）：默认不出，点 i 才出；不限宽，1440 宽下一行放下", await evaluate(`const p = document.querySelector('main header p'); const hid = p.getClientRects().length === 0; document.querySelector('[data-forecast-info]').click(); await new Promise((r) => setTimeout(r, 150)); if (!hid) return false; return getComputedStyle(p).maxWidth === 'none' && p.getClientRects().length === 1 && p.offsetHeight < 30;`), await evaluate(`return document.querySelector('main header p').offsetHeight;`));
  check("Full screen 键：浏览器支持全屏时显示，放在两个选项后面", await evaluate(`const b = [...document.querySelectorAll('button')].find(e => e.textContent.includes('Full screen')); return !document.fullscreenEnabled || (!!b && b.closest('div').textContent.includes('Hide rows that are all 0'));`), await evaluate(`return String(document.fullscreenEnabled);`));
  check("图例文字高亮白（text-white，不是 /60）", await evaluate(`const s = [...document.querySelectorAll('span')].find(e => e.textContent.trim() === 'Sprinter (≤ 20)'); return !!s && getComputedStyle(s).color === 'rgb(255, 255, 255)';`));
  check("有 Driver / Guide 内容的那天列加宽（150），没内容但有 Max allotments 的 88（G63；后端没上线时 74 见后面）", await evaluate(`const cols = [...document.querySelectorAll('colgroup col')].slice(1).map(c => parseInt(c.style.width)); return cols[4] === 150 && cols[1] === 88;`), await evaluate(`return [...document.querySelectorAll('colgroup col')].map(c => c.style.width).join(',');`));

  // ── Plan 来源：可点，打开编辑框 ──
  check("Plan 来源格子：Plan 标签、可点（有 button）", await evaluate(`return !!${planCell(3, DAYS[2])}.querySelector('button');`));
  await evaluate(`${planCell(3, DAYS[2])}.querySelector('button').click();`);
  await waitFor(dialog);
  check(
    "编辑框：块名 + 日期、一开始没有导游",
    await evaluate(`return ${dialog}.textContent.includes('West Rim Bus Tour') && ${dialog}.textContent.includes('No guide planned yet.');`),
  );

  // 新增失败：mock 返回 400 detail
  await ctl({ addFail: "That name is already planned for this day." });
  await evaluate(`$setValue(${dialog}.querySelector('input[aria-label="Guide name"]'), 'Someone');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Add guide', ${dialog}).click();`);
  await waitFor(`${dialog}.textContent.includes('already planned')`);
  check(
    "新增失败：原话显示在编辑框里、没有加进列表、输入框内容还在",
    await evaluate(`return ${dialog}.textContent.includes('That name is already planned for this day.') && ${dialog}.textContent.includes('No guide planned yet.') && ${dialog}.querySelector('input[aria-label="Guide name"]').value === 'Someone';`),
  );
  await ctl({ addFail: "" });

  // 新增成功：选已有候选人（PAM）→ 发 guide_hr_id，不发 guide_name
  await evaluate(`$setValue(${dialog}.querySelector('input[aria-label="Guide name"]'), 'PAM');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Add guide', ${dialog}).click();`);
  const addPam = (await waitReq(before, (e) => e.path === "/api/forecast/guide-plan" && e.method === "POST"))[0];
  check(
    "选候选人新增：run_date/manifest_id 对、发 guide_hr_id 不发 guide_name",
    addPam?.body.run_date === DAYS[2] && addPam.body.manifest_id === 3 && addPam.body.guide_hr_id === 6 && !("guide_name" in addPam.body),
    JSON.stringify(addPam?.body),
  );
  await waitFor(`${dialog}.textContent.includes('PAM')`);
  check(
    "加成功：编辑框和背后的格子都显示 PAM、输入框清空",
    await evaluate(`return ${dialog}.textContent.includes('PAM') && ${planCell(3, DAYS[2])}.textContent.includes('PAM') && ${dialog}.querySelector('input[aria-label="Guide name"]').value === '';`),
  );

  // 新增成功：手打不在候选名单里的名字 → 发 guide_name，不发 guide_hr_id
  await evaluate(`$setValue(${dialog}.querySelector('input[aria-label="Guide name"]'), 'ZZ Test Chris');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Add guide', ${dialog}).click();`);
  const addChris = (await waitReq(before, (e) => e.path === "/api/forecast/guide-plan" && e.method === "POST"))[0];
  check(
    "手打新名字：发 guide_name 不发 guide_hr_id",
    addChris?.body.guide_name === "ZZ Test Chris" && !("guide_hr_id" in addChris.body),
    JSON.stringify(addChris?.body),
  );
  await waitFor(`${dialog}.textContent.includes('ZZ Test Chris')`);

  // 删除：移掉 PAM，Chris 还在
  before = (await mockLog()).length;
  await evaluate(`[...${dialog}.querySelectorAll('li')].find(li => li.textContent.includes('PAM')).querySelector('button').click();`);
  const delPam = (await waitReq(before, (e) => e.method === "DELETE"))[0];
  check("删除：按记录自己的 id 调 DELETE", !!delPam, JSON.stringify(delPam));
  await waitFor(`!${dialog}.textContent.includes('PAM')`);
  check(
    "删除后：编辑框和格子都不再显示 PAM，Chris 还在",
    await evaluate(`return !${dialog}.textContent.includes('PAM') && ${dialog}.textContent.includes('ZZ Test Chris') && !${planCell(3, DAYS[2])}.textContent.includes('PAM') && ${planCell(3, DAYS[2])}.textContent.includes('ZZ Test Chris');`),
  );

  // 关闭编辑框
  await evaluate(`$btn('Close', ${dialog}).click();`);
  await sleep(150);
  check("Close：编辑框关掉", await evaluate(`return !${dialog};`));

  // 刷新整页：mock 真的存住了（不是只改了本地状态）
  await openPage(`${APP}/forecast`);
  check(
    "刷新页面：ZZ Test Chris 还在（mock 真的存住了），PAM 没有",
    await evaluate(`const c = ${planCell(3, DAYS[2])}; return c.textContent.includes('ZZ Test Chris') && !c.textContent.includes('PAM');`),
  );

  // ── unassigned 警告条 ──
  check(
    "unassigned 警告：产品名、pax、指向 Settings → Products 的链接",
    await evaluate("const t = document.body.textContent; return t.includes('ZZ Test Unassigned Product') && t.includes('3 pax') && !!document.querySelector('a[href=\"/settings/products\"]');"),
  );
  check(
    "unassigned 警告放在最下面（表格、How to use 之后，Annie 2026-10-13），文字写 above",
    await evaluate("const b = [...document.querySelectorAll('[role=alert]')].find(e => e.textContent.includes('not grouped to any route')); const last = [...document.querySelectorAll('main details')].pop(); return !!b && !!last && !!(last.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(document.querySelector('main table').compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) && b.textContent.includes('any block above');"),
  );

  // ── ccl_other（默认收起）──
  check(
    "ccl_other：默认收起，展开前看不到内容文字",
    await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('not matched to a route')); return !!d && !d.open;"),
  );
  await evaluate("[...document.querySelectorAll('details')].find(x => x.textContent.includes('not matched to a route')).querySelector('summary').click();");
  await sleep(150);
  check(
    "展开后：按日期分组显示那一行",
    await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('not matched to a route')); return d.open && d.textContent.includes('Private Tour: BOB · 2056');"),
  );

  // ── How to use：默认收起 ──
  check("How to use：默认收起", await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use')); return !!d && !d.open;"));

  // ── G63（后端 4f 2026-10-15；Annie 看预览第 10 版同意）──
  await openPage(`${APP}/forecast`);
  const ccl = (block, label, section = "") => `document.querySelector('tr[data-block="${block}"][data-section="${section}"][data-kind="ccl"][data-label="${label}"]')`;
  const cclTd = (block, label, day, section = "") => `${ccl(block, label, section)}.querySelector('td[data-day="${day}"]')`;
  check(
    "不开团（Products 设的每周不开）：粗体行和分项写 -，鼠标移上去看原因",
    await evaluate(`const t = ${totalCell(3, DAYS[6])}; return t.textContent.trim() === '-' && t.title === 'Not running on Mondays';`),
  );
  check(
    "Antelope：没有 Lower or Upper inventory 行；分项下面 Max allotments，Driver / Guide 下面 Crew notes、Notes",
    await evaluate(`return !document.body.textContent.includes('Lower or Upper inventory') && JSON.stringify(${cclRows(11)}) === JSON.stringify(['Max allotments', 'Crew notes', 'Notes']);`),
    await evaluate(`return JSON.stringify(${cclRows(11)});`),
  );
  check(
    "Max allotments：上限只在最左边写一次（U 30 · 12:40p 等），下面小字 cells: seats left",
    await evaluate(`const t = ${ccl(11, "Max allotments")}.querySelector('td').textContent; return t.includes('U 30 · 12:40p') && t.includes('L 35 · 1p') && t.includes('X 30 · 12:20p') && t.includes('cells: seats left');`),
  );
  check(
    "Max allotments 格子：每档一行只写剩几位（U 18 / L 21 / X 30），剩几位浅蓝 #7dd3fc，不折行；格子居中、三行之间左对齐（Annie 10-16）",
    await evaluate(`const td = ${cclTd(11, "Max allotments", TODAY)}; const lines = [...td.querySelectorAll('[data-allot]')].map(d => d.textContent.trim()); const u = td.querySelector('[data-allot="Upper"] span'); return JSON.stringify(lines) === JSON.stringify(['U 18', 'L 21', 'X 30']) && getComputedStyle(u).color === 'rgb(125, 211, 252)' && getComputedStyle(td).whiteSpace === 'nowrap' && getComputedStyle(td).textAlign === 'center' && getComputedStyle(td.querySelector('[data-allot]').parentElement).textAlign === 'left';`),
    await evaluate(`return ${cclTd(11, "Max allotments", TODAY)}.textContent;`),
  );
  check(
    "卖超：剩几位红字负数（L -2）",
    await evaluate(`const s = ${cclTd(11, "Max allotments", DAYS[10])}.querySelector('[data-allot="Lower"] span'); return s.textContent === '-2' && getComputedStyle(s).color === 'rgb(248, 113, 113)';`),
  );
  check(
    "日期段另设的上限：那天补黄字 /20 11a，title 说明",
    await evaluate(`const d = ${cclTd(11, "Max allotments", DAYS[8])}.querySelector('[data-allot="Lower"]'); return d.textContent.replace(/\\s+/g, ' ').trim() === 'L 6 /20 11a' && !!d.querySelector('[title="Different cap on these dates"]');`),
    await evaluate(`return ${cclTd(11, "Max allotments", DAYS[8])}.textContent;`),
  );
  check(
    "有 Max allotments、没别的内容的日子列宽 88；有手写字的日子 150",
    await evaluate(`const cols = [...document.querySelectorAll('colgroup col')].slice(1).map(c => parseInt(c.style.width)); return cols[3] === 88 && cols[7] === 150;`),
    await evaluate(`return [...document.querySelectorAll('colgroup col')].map(c => c.style.width).join(',');`),
  );
  check(
    "没 GPS 的车号标红（768）",
    await evaluate(`const c = ${cclCell(3, DAYS[4])}; const s = c.querySelector('[data-no-gps]'); return !!s && s.textContent === '768' && s.title === 'No GPS on this vehicle' && c.textContent.includes('FREDDY');`),
  );
  check(
    "Sunset depart times：自动带出 Rezdy 出发时间",
    await evaluate(`return ${cclTd(7, "Sunset depart times", DAYS[7], "Sunset")}.textContent.trim() === '2:20 PM' && ${cclTd(7, "Sunset depart times", DAYS[6], "Sunset")}.textContent.trim() === '—';`),
  );
  check(
    "Private：CCL major events 在最上面；Private tours 逐单列；Pax 手写格",
    await evaluate(`const kinds = [...document.querySelectorAll('tr[data-block="12"][data-section=""]')].map(r => r.dataset.kind + ':' + (r.dataset.label || '')); const o = ${cclTd(12, "Private tours (CHD#, pax, tour, pick-up place & time)", DAYS[7])}.textContent; return kinds[0] === 'ccl:CCL major events' && kinds[1] === 'total:' && o.includes('CHDP71A · 6 · Hoover Dam Private · Bellagio 7:45 AM') && o.includes('CHDP72C') && ${cclTd(12, "Pax (tour 1, tour 2)", DAYS[7])}.textContent.includes('6, 3') && ${cclTd(12, "CCL major events", DAYS[7])}.textContent.includes('SEMA Show');`),
    await evaluate(`return JSON.stringify([...document.querySelectorAll('tr[data-block="12"][data-section=""]')].map(r => r.dataset.kind + ':' + (r.dataset.label || '')));`),
  );
  check(
    "逐单列订单那行：行名靠上（行很高时也看得到）",
    await evaluate(`return getComputedStyle(${ccl(12, "Private tours (CHD#, pax, tour, pick-up place & time)")}.querySelector('td')).verticalAlign === 'top' && getComputedStyle(${ccl(12, "Pax (tour 1, tour 2)")}.querySelector('td')).verticalAlign === 'middle';`),
  );
  check(
    "Crew notes：有字的格子显示字，鼠标移上去写谁、何时（洛杉矶时间）；过去的日子只读",
    await evaluate(`const b = ${cclTd(3, "Crew notes", DAYS[7])}.querySelector('button'); const past = ${cclTd(3, "Crew notes", DAYS[0])}; return b.textContent.includes('Scarlett N/A') && b.title === 'by Veronica, Oct 9, 8:02 AM' && past.dataset.kind === 'cell-past' && !past.querySelector('button');`),
    await evaluate(`return ${cclTd(3, "Crew notes", DAYS[7])}.querySelector('button')?.title;`),
  );
  check(
    "页头 Updated by 谁 · 何时（最后一个改手写格子的人）；Day Tour Live Link 已删（后端 55eb308），页面上没有",
    await evaluate(`return document.querySelector('[data-updated-by]').textContent.includes('Updated by Veronica · Oct 9, 8:02 AM') && !document.body.textContent.includes('Live Link') && !document.querySelector('[data-live-link]');`),
  );

  // 写一格 Crew notes（Hoover，DAYS[2]）
  let cellBefore = (await mockLog()).length;
  await evaluate(`${cclTd(4, "Crew notes", DAYS[2])}.querySelector('button').click();`);
  await waitFor(dialog);
  await helpers();
  check("点 Crew notes 格子：弹出编辑框，标题写行名和团名", await evaluate(`return ${dialog}.textContent.includes('Crew notes · Hoover Dam');`));
  await evaluate(`$setValue(${dialog}.querySelector('textarea'), '  ZZ Test note  '); $btn('Save', ${dialog}).click();`);
  let puts = await waitReq(cellBefore, (e) => e.path === "/api/forecast/cells");
  check(
    "Save：PUT /api/forecast/cells，带 row_key / date / manifest_id / section，字去掉首尾空格",
    puts.length === 1 && JSON.stringify(puts[0].body) === JSON.stringify({ row_key: "crew_notes", date: DAYS[2], manifest_id: 4, section: "", value: "ZZ Test note" }),
    JSON.stringify(puts.map((e) => e.body)),
  );
  await waitFor(`!${dialog}`);
  check(
    "存好：框关掉、格子显示新字，页头 Updated by 换成 ZZ Test Staff",
    await evaluate(`return !${dialog} && ${cclTd(4, "Crew notes", DAYS[2])}.textContent.includes('ZZ Test note') && document.querySelector('[data-updated-by]').textContent.includes('ZZ Test Staff');`),
  );

  // Notes 行（2026-10-28 Annie「1 A」）：原来是占位行，改成手写格 guide_notes，同 Crew notes。
  check("Notes：今天以后的格子能点（+ Add），过去的日子只读", await evaluate(`return !!${cclTd(4, "Notes", DAYS[2])}.querySelector('button') && !${cclTd(4, "Notes", DAYS[0])}.querySelector('button');`));
  cellBefore = (await mockLog()).length;
  await evaluate(`${cclTd(4, "Notes", DAYS[2])}.querySelector('button').click();`);
  await waitFor(dialog);
  await helpers();
  check("点 Notes 格子：弹出编辑框，标题写 Notes 和团名", await evaluate(`return ${dialog}.textContent.includes('Notes · Hoover Dam');`));
  await evaluate(`$setValue(${dialog}.querySelector('textarea'), ' ZZ Test Glenn confirmed '); $btn('Save', ${dialog}).click();`);
  puts = await waitReq(cellBefore, (e) => e.path === "/api/forecast/cells");
  await waitFor(`!${dialog}`);
  check(
    "Notes 存：PUT /api/forecast/cells row_key guide_notes（同 Crew notes 的接口），存好格子显示新字",
    puts.length === 1 && JSON.stringify(puts[0].body) === JSON.stringify({ row_key: "guide_notes", date: DAYS[2], manifest_id: 4, section: "", value: "ZZ Test Glenn confirmed" }) && (await evaluate(`return ${cclTd(4, "Notes", DAYS[2])}.textContent.includes('ZZ Test Glenn confirmed');`)),
    JSON.stringify(puts.map((e) => e.body)),
  );

  // 后端拒绝：框不关、字不丢、写后端原话
  await ctl({ cellFail: "Dates more than 60 days ahead cannot be changed." });
  await evaluate(`${cclTd(4, "Crew notes", DAYS[2])}.querySelector('button').click();`);
  await waitFor(dialog);
  await helpers();
  await evaluate(`$setValue(${dialog}.querySelector('textarea'), 'ZZ Test changed'); $btn('Save', ${dialog}).click();`);
  await waitFor(`${dialog}.querySelector('[role=alert]')`);
  check(
    "保存失败：框还在、写后端原话、字还在",
    await evaluate(`return ${dialog}.querySelector('[role=alert]').textContent.includes('Dates more than 60 days ahead cannot be changed.') && ${dialog}.querySelector('textarea').value === 'ZZ Test changed';`),
  );
  await ctl({ cellFail: "" });
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await waitFor(`!${dialog}`);
  check("Cancel：格子还是原来的字", await evaluate(`return ${cclTd(4, "Crew notes", DAYS[2])}.textContent.includes('ZZ Test note');`));

  // 清空 = 删掉
  cellBefore = (await mockLog()).length;
  await evaluate(`${cclTd(4, "Crew notes", DAYS[2])}.querySelector('button').click();`);
  await waitFor(dialog);
  await helpers();
  await evaluate(`$setValue(${dialog}.querySelector('textarea'), ''); $btn('Save', ${dialog}).click();`);
  puts = await waitReq(cellBefore, (e) => e.path === "/api/forecast/cells");
  await waitFor(`!${dialog}`);
  check(
    "清空再 Save：value 是空（删掉），格子回到绿色 +；后端回 null 时间，页头 Updated by 不乱改",
    puts.length === 1 && puts[0].body.value === "" && (await evaluate(`return !!${cclTd(4, "Crew notes", DAYS[2])}.querySelector('[data-add-plus]') && document.querySelector('[data-updated-by]').textContent.includes('Updated by ZZ Test Staff · Oct 9');`)),
    JSON.stringify(puts.map((e) => e.body)),
  );

  // 整页一行：CCL major events 不带 manifest_id
  cellBefore = (await mockLog()).length;
  await evaluate(`${cclTd(12, "CCL major events", DAYS[3])}.querySelector('button').click();`);
  await waitFor(dialog);
  await helpers();
  await evaluate(`$setValue(${dialog}.querySelector('textarea'), 'ZZ Test event'); $btn('Save', ${dialog}).click();`);
  puts = await waitReq(cellBefore, (e) => e.path === "/api/forecast/cells");
  await waitFor(`!${dialog}`);
  check(
    "CCL major events：整页一行，PUT 不带 manifest_id",
    puts.length === 1 && JSON.stringify(puts[0].body) === JSON.stringify({ row_key: "major_events", date: DAYS[3], value: "ZZ Test event" }) && (await evaluate(`return ${cclTd(12, "CCL major events", DAYS[3])}.textContent.includes('ZZ Test event');`)),
    JSON.stringify(puts.map((e) => e.body)),
  );

  // 刷新：mock 真的存住了
  await openPage(`${APP}/forecast`);
  check("刷新：major events 还在", await evaluate(`return ${cclTd(12, "CCL major events", DAYS[3])}.textContent.includes('ZZ Test event');`));

  // ── 数字格不能点（Annie 2026-10-28「不能点就是不能点，你把能edit里的-都改成绿色的+就可以了」，preview 第 2 版，10-30 动手）──
  // 按天开 / 关团、按天改上限不再在 Forecast 上改；以前改过的（G81）照样生效，小黄点、鼠标提示照旧；Action Log 照旧。
  await openPage(`${APP}/forecast`);
  const dot = (cell) => `${cell}.querySelector('[data-day-edited]')`;
  check(
    "数字格一律不能点：粗体人数格、Max allotments 格里都没有按钮，鼠标不是手指；还没手改过没有小黄点",
    await evaluate(`const cells = [...document.querySelectorAll('td[data-kind="total-cell"], td[data-kind="allotments"]')]; return cells.length > 20 && cells.every(c => !c.querySelector('button') && getComputedStyle(c).cursor !== 'pointer') && !document.querySelector('[data-day-edited]');`),
  );
  let dayBefore = (await mockLog()).length;
  await evaluate(`${totalCell(9, TODAY)}.click(); ${cclTd(11, "Max allotments", TODAY)}.click(); return 1;`);
  await sleep(400);
  check(
    "点今天的粗体人数格、Max allotments 格：没弹框、没发请求",
    !(await evaluate(`return !!${dialog};`)) && (await since(dayBefore, (e) => e.path.startsWith("/api/forecast/day-"))).length === 0,
  );
  check(
    "Action Log 照旧（默认收起，只有一行标题，没有表）",
    await evaluate(`const b = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')); return !!b && b.getAttribute('aria-expanded') === 'false' && !document.querySelector('[data-action-log]');`),
  );

  // 以前在 Forecast 上按天改过的照样生效（Q2）：小黄点、鼠标提示照旧，只是格子不能点
  const putMock = (path, body) => fetch(`${MOCK}${path}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  await putMock("/api/forecast/day-running", { date: DAYS[3], manifest_id: 9, section: "", running: false, reason: "ZZ Test canyon closed" });
  await putMock("/api/forecast/day-allotment", { date: TODAY, manifest_id: 11, row_label: "Lower", time_label: "1p", max_pax: 20 });
  await openPage(`${APP}/forecast`);
  await waitFor(dot(totalCell(9, DAYS[3])));
  check(
    "旧的按天关团照样生效：这格写 -、右上角小黄点、鼠标移上去写原因 / 谁 / 何时，没有按钮",
    await evaluate(`const c = ${totalCell(9, DAYS[3])}; return c.textContent.trim() === '-' && !!c.querySelector('[data-day-edited]') && c.title === 'Not running - ZZ Test canyon closed · by ZZ Test Staff, Oct 16, 11:00 AM' && !c.querySelector('button');`),
    await evaluate(`return ${totalCell(9, DAYS[3])}.title;`),
  );
  check(
    "旧的按天改上限照样生效：Lower 剩 6、补黄字 /20 1p、小黄点、title 写谁 / 何时，没有按钮",
    await evaluate(`const td = ${cclTd(11, "Max allotments", TODAY)}; return td.querySelector('[data-allot="Lower"]').textContent.replace(/\\s+/g, ' ').trim() === 'L 6 /20 1p' && !!td.querySelector('[data-day-edited]') && td.title === 'Lower: 20 @ 1p · by ZZ Test Staff, Oct 16, 11:00 AM' && !td.querySelector('button');`),
    await evaluate(`const td = ${cclTd(11, "Max allotments", TODAY)}; return td.textContent + ' | ' + td.title;`),
  );
  // Action Log 能展开、新的在上
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')).click();`);
  await waitFor("document.querySelector('[data-action-log] tbody tr')");
  const logRows = await evaluate(`return [...document.querySelectorAll('[data-action-log] tbody tr')].map(r => [...r.children].map(c => c.textContent.trim().replace(/\\s+/g, ' ')));`);
  check(
    "展开 Action Log：列 When / Who / What / From → To，最上面是刚才的 Lower 上限",
    logRows.length >= 2 && logRows[0][2].startsWith("ChangedAntelope Canyon · ") && logRows[0][2].endsWith(" · Lower limit") && (await evaluate(`return [...document.querySelectorAll('[data-action-log] thead th')].map(t => t.textContent).join('|');`)) === "When|Who|What|From → To",
    JSON.stringify(logRows[0]),
  );
  // 放回原样，别影响后面
  await putMock("/api/forecast/day-running", { date: DAYS[3], manifest_id: 9, section: "", running: null, reason: "" });
  await putMock("/api/forecast/day-allotment", { date: TODAY, manifest_id: 11, row_label: "Lower", time_label: "1p", max_pax: null });

  // 能编辑的空格：一直显示绿色 +；过去的日子、只读的空格照旧 —
  await openPage(`${APP}/forecast`);
  check(
    "能编辑的空手写格（今天起）：一直显示绿色 +（不用鼠标移上去），没有 — 和 + Add",
    await evaluate(`const cells = [...document.querySelectorAll('td[data-kind="cell"]')].filter(td => !td.querySelector('button').textContent.replace('+', '').trim()); return cells.length > 5 && cells.every(td => { const p = td.querySelector('[data-add-plus]'); return !!p && p.textContent === '+' && getComputedStyle(p).color === 'rgb(74, 222, 128)' && getComputedStyle(p).opacity === '1' && !td.textContent.includes('—') && !td.textContent.includes('Add'); });`),
  );
  check(
    "写了字的手写格照旧显示字、没有绿 +",
    await evaluate(`const cells = [...document.querySelectorAll('td[data-kind="cell"]')].filter(td => td.querySelector('button').textContent.replace('+', '').trim()); return cells.length >= 1 && cells.every(td => !td.querySelector('[data-add-plus]'));`),
  );
  check(
    "过去的日子、只读的空格：照旧 —，没有绿 +，不能点",
    await evaluate(`const past = [...document.querySelectorAll('td[data-kind="cell-past"], td[data-kind="crew-plan-past"], td[data-kind="crew-ccl"]')]; return past.length > 0 && past.every(td => !td.querySelector('[data-add-plus]') && !td.querySelector('button')) && past.filter(td => td.textContent.trim() === '—').length > 0;`),
  );
  check(
    "数字格、Session / 出发时间 / Private 逐单这些只读格没有绿 +",
    await evaluate(`return ![...document.querySelectorAll('td[data-kind="total-cell"], td[data-kind="allotments"], td[data-kind="session"], td[data-kind="orders"]')].some(td => td.querySelector('[data-add-plus]'));`),
  );
  check(
    "Driver / Guide 行（Q1）：照旧能点；没排导游的空格显示绿色 +，没有 + guide",
    await evaluate(`const cells = [...document.querySelectorAll('td[data-kind="crew-plan"]')]; const empty = cells.filter(td => !!td.querySelector('[data-add-plus]')); return cells.length > 0 && cells.every(td => !!td.querySelector('button')) && empty.length > 0 && empty.every(td => !td.textContent.includes('—') && !td.textContent.includes('guide'));`),
  );
  await evaluate(`[...document.querySelectorAll('td[data-kind="crew-plan"]')].find(td => td.querySelector('[data-add-plus]')).querySelector('button').click(); return 1;`);
  check("点没排导游的绿 +：照旧打开导游排班框", await waitFor(dialog));
  await openPage(`${APP}/forecast`);

  // 后端有 G63 但没有 G81：表照旧，不能点，没有 Action Log
  await ctl({ noG81: true });
  await openPage(`${APP}/forecast`);
  check(
    "后端没有 G81（没带 running_meta / day_meta）：数字格不能点，没有 Action Log，没有小黄点",
    await evaluate(`return !document.querySelector('td[data-kind="total-cell"] button, td[data-kind="allotments"] button') && ![...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')) && !document.querySelector('[data-day-edited]') && ${cclTd(11, "Max allotments", TODAY)}.querySelectorAll('[data-allot]').length === 3;`),
  );
  await ctl({ noG81: false });

  // 后端 G63 还没上线：页面照旧
  await ctl({ noG63: true });
  await openPage(`${APP}/forecast`);
  check(
    "后端没上线（没有新字段）：没有 Updated by 行，Max allotments 格子是 —，不开团只认 CCL（day6 是 0），列宽 74，车号不标红，手写格子不能点",
    await evaluate(`const cols = [...document.querySelectorAll('colgroup col')].slice(1).map(c => parseInt(c.style.width)); return !document.querySelector('[data-updated-by]') && ${cclTd(11, "Max allotments", TODAY)}.textContent.trim() === '—' && ${totalCell(3, DAYS[6])}.textContent.trim() === '0' && cols[1] === 74 && !${cclCell(3, DAYS[4])}.querySelector('[data-no-gps]') && !${cclTd(4, "Crew notes", DAYS[2])}.querySelector('button');`),
    await evaluate(`return [...document.querySelectorAll('colgroup col')].map(c => c.style.width).join(',');`),
  );
  await ctl({ noG63: false });

  // ── tiers 空数组：不上色、没有开关、没有图例 ──
  await ctl({ tiersEmpty: true });
  await openPage(`${APP}/forecast`);
  check(
    "tiers 空：没有 Color totals by vehicle 开关、没有图例、Total 都是默认底色",
    await evaluate(
      `return !document.body.textContent.includes('Color totals by vehicle') && !document.body.textContent.includes('Sprinter') && getComputedStyle(${totalCell(3, TODAY)}).backgroundColor === '${defaultBg}' && getComputedStyle(${totalCell(4, TODAY)}).backgroundColor === '${defaultBg}';`,
    ),
  );
  await ctl({ tiersEmpty: false });

  // ── 回看过去的日子（Annie 2026-11-01，preview v4「动手」；后端 64 0db87bc3）──
  // mock：有快照的是今天前 1、2、4、5、9 天；快照第一列粗体人数 = 900 + 往前几天。
  const back = (k) => {
    const [y, m, d] = TODAY.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d) - k * 86400000).toISOString().slice(0, 10);
  };
  const pastHeads = "return [...document.querySelectorAll('th[data-past]')].map(th => th.dataset.day).join(',');";
  await openPage(`${APP}/forecast`);
  check("后端没有回看接口（404）：左上角不出箭头，页面照旧", await evaluate("return !document.querySelector('[data-history-arrows]') && !document.querySelector('th[data-past]');"));
  await ctl({ history: true });
  await openPage(`${APP}/forecast`);
  await waitFor("document.querySelector('[data-history-arrows]')");
  check(
    "有快照：左上角「‹ Today ›」，Today 下面写今天的日期；默认从今天开始（没有 Saved 列），› 灰、‹ 可点",
    await evaluate(`const a = document.querySelector('[data-history-arrows]'); const t = document.querySelector('[data-history-today]'); return a.closest('th') === document.querySelector('thead th') && t.textContent.startsWith('Today') && /\\d+\\/\\d+/.test(t.textContent) && t.disabled && !document.querySelector('th[data-past]') && document.querySelector('[data-history-newer]').disabled && !document.querySelector('[data-history-older]').disabled;`),
  );
  before = (await mockLog()).length;
  await evaluate("document.querySelector('[data-history-older]').click();");
  await waitFor("document.querySelector('th[data-past]')");
  check(
    "点一下 ‹：今天左边接上前一天，灰表头写 Saved；格子是那天快照的第一列（粗体人数 901）",
    await evaluate(`const th = document.querySelector('th[data-past]'); return th.dataset.day === '${back(1)}' && th.textContent.includes('Saved') && getComputedStyle(th).backgroundColor === 'rgb(51, 65, 85)' && document.querySelector('td[data-kind="total-cell"][data-block="3"][data-day="${back(1)}"]').textContent.trim() === '901';`),
    await evaluate(pastHeads),
  );
  check(
    "接上的那天在今天左边、只读（没有按钮 / 绿色 +）；今天照旧写 Today、今天以后照样能点",
    await evaluate(`const ths = [...document.querySelectorAll('thead th[data-day]')].map(t => t.dataset.day); const past = [...document.querySelectorAll('td[data-day="${back(1)}"]')]; return ths[0] === '${back(1)}' && ths[1] === '${TODAY}' && past.length > 0 && past.every(td => !td.querySelector('button') && !td.querySelector('[data-add-plus]')) && document.querySelector('th[data-day="${TODAY}"]').textContent.includes('Today') && !!${cclTd(4, "Notes", DAYS[2])}.querySelector('button');`),
  );
  const subPast = await evaluate(`return [...document.querySelectorAll('tr[data-kind="sub"]')].map(tr => { const td = tr.querySelector('td[data-day="${back(1)}"]'); return td ? td.textContent.trim() : null; }).filter(t => t !== null && /^[0-9]+$/.test(t));`);
  check("往前翻：细行的数字也换成那天快照的（每行 801），不是今天的", subPast.length > 0 && subPast.every((t) => t === "801"), JSON.stringify(subPast));
  check("只读了那一天的快照", (await since(before, (e) => e.path.startsWith("/api/forecast/history/"))).map((e) => e.path).join(",") === `/api/forecast/history/${back(1)}`, JSON.stringify(await since(before, (e) => e.path.startsWith("/api/forecast/history"))));
  before = (await mockLog()).length;
  await evaluate("document.querySelector('[data-history-older]').click();");
  await waitFor(`document.querySelectorAll('th[data-past]').length === 2`);
  await evaluate("document.querySelector('[data-history-older]').click();");
  await waitFor(`document.querySelectorAll('th[data-past]').length === 3`);
  check("照日历一天一天接：往前 3 天、早的在左", (await evaluate(pastHeads)) === [back(3), back(2), back(1)].join(","), await evaluate(pastHeads));
  check(
    "没存快照的那天（往前 3 天）：表头写 No snapshot，整列格子只显示「—」",
    await evaluate(`const th = document.querySelector('th[data-day="${back(3)}"]'); const td = document.querySelector('td[data-kind="total-cell"][data-block="3"][data-day="${back(3)}"]'); return th.textContent.includes('No snapshot') && getComputedStyle(td).color === 'rgba(0, 0, 0, 0)' && getComputedStyle(td, '::before').content === '"—"';`),
  );
  check("没存的那天不去读接口", !(await since(before, (e) => e.path === `/api/forecast/history/${back(3)}`)).length);
  for (let i = 0; i < 6; i++) {
    if (await evaluate("return document.querySelector('[data-history-older]').disabled;")) break;
    await evaluate("document.querySelector('[data-history-older]').click();");
    await sleep(400);
  }
  await waitFor(`document.querySelectorAll('th[data-past]').length === 7`);
  check(
    "最多往回接 7 天：接满 7 天 ‹ 变灰（往前 9 天还有快照也不再接）",
    (await evaluate("return document.querySelectorAll('th[data-past]').length;")) === 7 && (await evaluate("return document.querySelector('[data-history-older]').disabled;")),
    await evaluate(pastHeads),
  );
  await evaluate("document.querySelector('[data-history-newer]').click();");
  await waitFor(`document.querySelectorAll('th[data-past]').length === 6`);
  check("点 ›：少接一天（6 天），‹ 又能点", !(await evaluate("return document.querySelector('[data-history-older]').disabled;")));
  await evaluate("document.querySelector('[data-history-today]').click();");
  await waitFor("!document.querySelector('th[data-past]')");
  check(
    "点 Today：一下回到今天在第一列，› 灰、Today 键不可点",
    await evaluate(`return [...document.querySelectorAll('thead th[data-day]')].every(t => t.dataset.day >= '${DAYS[0]}') && document.querySelector('[data-history-newer]').disabled && document.querySelector('[data-history-today]').disabled;`),
  );
  const subToday = await evaluate(`return [...document.querySelectorAll('tr[data-kind="sub"]')].map(tr => tr.querySelector('td[data-day="${TODAY}"]')?.textContent.trim() || '');`);
  check("点 Today 回到今天：细行数字回到实时的（没有 80x）", subToday.length > 0 && !subToday.some((t) => /^80\d$/.test(t)), JSON.stringify(subToday));
  // 快照那天还没有某一块（manifest 4）：接上去那一列是 0，不是今天的数
  await ctl({ historyDropBlock: 4 });
  await openPage(`${APP}/forecast`);
  await waitFor("document.querySelector('[data-history-arrows]')");
  await evaluate("document.querySelector('[data-history-older]').click();");
  await waitFor("document.querySelector('th[data-past]')");
  const drop = await evaluate(`const td = document.querySelector('td[data-kind="total-cell"][data-block="4"][data-day="${back(1)}"]'); return td ? td.textContent.trim() : null;`);
  check("快照里没有这一块：往前翻那一列是 0 / 空，不拿今天的数垫", drop !== null && (drop === "0" || drop === "" || drop === "—" || drop === "-"), String(drop));
  await ctl({ historyDropBlock: 0 });
  check("How to use 说明了 Past days（‹ › Today、7 天、No snapshot）", await evaluate("const t = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use')).textContent; return t.includes('Past days') && t.includes('up to 7 days back') && t.includes('No snapshot');"));
  await ctl({ history: false });

  // ── 403：Staff access required ──
  await ctl({ forbid: true });
  await goto(`${APP}/forecast`);
  await waitFor("document.body.textContent.includes('Staff access required')");
  check("非 staff：显示 Staff access required，不跳转", (await evaluate("return location.pathname;")) === "/forecast");
  await ctl({ forbid: false });

  // ── 500：错误提示 + Retry ──
  await ctl({ error: true });
  await goto(`${APP}/forecast`);
  await waitFor("document.body.textContent.includes('Failed to load the forecast')");
  await helpers();
  await ctl({ error: false });
  await evaluate("$btn('Retry').click();");
  check("加载失败后点 Retry 能恢复", await waitFor("document.querySelector('table')"));

  // ── 401：跳旧后台登录页 ──
  await ctl({ fail401: true });
  await goto(`${APP}/forecast`);
  await waitFor("location.pathname === '/auth/login'");
  check(
    "未登录跳旧后台登录页，next 带上 /forecast",
    (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=${encodeURIComponent("/forecast")}`),
  );
  await ctl({ fail401: false });

  // ── 样式调整（Annie 2026-10-16）：日期行固定、0 变小、团名黄色、今天竖线、灰字改白 ──
  await openPage(`${APP}/forecast`);
  check(
    "团名（粗体行第一格）是黄色",
    await evaluate(`return getComputedStyle(${totalRow(3)}.querySelector('td')).color === 'rgb(250, 204, 21)';`),
  );
  check(
    "人数里的 0 字更小、不加粗（data-zero），非 0 不带",
    await evaluate(`const z = document.querySelector('tr[data-kind="total"] [data-zero], tr[data-kind="sub"] [data-zero]'); if (!z) return false; const cs = getComputedStyle(z); return parseFloat(cs.fontSize) < 12 && Number(cs.fontWeight) < 600 && z.textContent === '0' && ![...document.querySelectorAll('[data-zero]')].some(e => e.textContent !== '0');`),
  );
  check(
    "今天那一列用左右边框（不再是 ring 框）",
    await evaluate(`const c = document.querySelector('tr[data-kind="sub"] td[data-day="${TODAY}"]'); const cs = getComputedStyle(c); return parseFloat(cs.borderLeftWidth) >= 1 && parseFloat(cs.borderRightWidth) >= 1 && cs.boxShadow === 'none';`),
  );
  check(
    "表格行名没有半透明灰字（sub 行行名是纯白）",
    await evaluate(`return getComputedStyle(document.querySelector('tr[data-kind="sub"] td')).color === 'rgb(255, 255, 255)';`),
  );
  await evaluate("window.scrollTo(0, 0); return true;");
  const h0 = await evaluate("return document.documentElement.scrollHeight;");
  check("页面够长能滚动（检查日期行固定的前提）", h0 > 1400, String(h0));
  const topOf = `return document.querySelector('thead th[data-day]').getBoundingClientRect().top;`;
  const t0 = await evaluate(topOf);
  await evaluate("window.scrollTo(0, 700); return true;");
  await sleep(400);
  const t1 = await evaluate(topOf);
  const barBottom = await evaluate("return document.querySelector('[data-app-topbar]').getBoundingClientRect().bottom;");
  check("往下滚 700：日期行停在顶栏正下方（不跟着滚走）", Math.abs(t1 - barBottom) <= 2 && t1 > 0, `top=${t1} bar=${barBottom} (滚前 ${t0})`);
  check(
    "日期行固定时，首列表头的 transform 一起走；页头文字没有固定",
    await evaluate(`const th = document.querySelector('thead th'); const h1 = document.querySelector('h1'); return th.style.transform.startsWith('translateY') && h1.getBoundingClientRect().bottom < 0;`),
  );
  await evaluate("window.scrollTo(0, 0); return true;");
  await sleep(300);
  check("滚回顶部：日期行回到原位", await evaluate("return document.querySelector('thead th').style.transform === '';"));

  // ── 手机版（Annie 2026-10-16）：页头、Refresh、分项顺序、亮框跟着屏幕走 ──
  await ctl({ canyon: "live" });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 400, height: 900, deviceScaleFactor: 1, mobile: false });
  await goto(`${APP}/forecast`);
  await waitFor("document.querySelector('table')");
  await sleep(800);
  check(
    "手机（样稿 A，Annie 2026-12-03「动手」）：页头只留标签 + i，大标题 / 说明 / Updated by 不显示，页面上只有一个 Refresh（Antelope 那个），在标签右边、同一行",
    await evaluate(`const vis = (e) => !!e && e.getBoundingClientRect().width > 0; const h1 = document.querySelector('h1'); const tabs = document.querySelector('[role=tablist][aria-label="Forecast type"]') || document.querySelector('[data-forecast-info]'); const btns = [...document.querySelectorAll('button')].filter((b) => b.textContent.includes('Refresh')); const btn = btns[0]; const tr = tabs.getBoundingClientRect(), br = btn.getBoundingClientRect(); return btns.length === 1 && btn.hasAttribute('data-canyon-refresh') && !vis(h1) && vis(tabs) && vis(document.querySelector('[data-forecast-info]')) && vis(btn) && br.left > tr.right && Math.abs(br.top - tr.top) < 16 && !vis(document.querySelector('[data-updated-by]')) && !vis(document.querySelector('header p'));`),
  );
  check(
    "手机：Color totals / Hide rows / Full screen 收起",
    await evaluate(`return ![...document.querySelectorAll('label, button')].some((e) => /Color totals|Hide rows|Full screen/.test(e.textContent) && e.getBoundingClientRect().width > 0);`),
  );
  check(
    "手机：打开时今天那列挨着固定列（昨天在左边被滑走）、亮框（data-lead）在今天这列",
    await evaluate(`const w = document.querySelector('[data-forecast-grid]'); const t = document.querySelector('thead th[data-today]'); const first = document.querySelector('thead th'); return w.scrollLeft > 0 && Math.abs(t.getBoundingClientRect().left - first.getBoundingClientRect().right) <= 2 && t.hasAttribute('data-lead');`),
  );
  await evaluate("const w = document.querySelector('[data-forecast-grid]'); w.scrollTo({ left: w.scrollLeft + 130 }); return true;");
  await sleep(900);
  check(
    "手机：往右滑，亮框换到挨着固定列的那一列，整张表只有这一列有框",
    await evaluate(`const w = document.querySelector('[data-forecast-grid]'); const first = document.querySelector('thead th'); const lead = document.querySelector('thead th[data-lead]'); const tds = new Set([...w.querySelectorAll('[data-lead]')].map((c) => [...c.parentElement.children].indexOf(c))); return !!lead && !lead.hasAttribute('data-today') && Math.abs(lead.getBoundingClientRect().left - first.getBoundingClientRect().right) <= 2 && tds.size === 1;`),
  );
  const sub = await evaluate(`return [...document.querySelectorAll('tr[data-kind=sub][data-block]')].filter((r) => r.dataset.block === '11').map((r) => r.dataset.label);`);
  check("手机：Antelope 的分项顺序是 Upper / Lower / X", JSON.stringify(sub) === JSON.stringify(["Upper", "Lower", "X"]), JSON.stringify(sub));
  const west = await evaluate(`return [...document.querySelectorAll('tr[data-kind=sub][data-block]')].filter((r) => r.dataset.block !== '11' && ['Outbound','Inbound'].includes(r.dataset.label)).map((r) => r.dataset.label);`);
  check("手机：Outbound 在 Inbound 前面", west[0] === "Outbound" && west[1] === "Inbound", JSON.stringify(west));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ canyon: "" });
  await goto(`${APP}/forecast`);
  await waitFor("document.querySelector('table')");
  check(
    "电脑宽度：页头说明还在（收在 i 里）、没有 data-lead",
    await evaluate(`const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Refresh')); return !!document.querySelector('[data-forecast-info]') && document.querySelector('header p').textContent.includes('One block per') && !document.querySelector('[data-lead]') && (!btn || btn.getBoundingClientRect().width === 0);`),
  );

  // ── Antelope 剩余座位（后端快照 bbff78d）+ 2026-10-16 版式：销售 / 剩余、Session 行、居中、每列细线 ──
  await ctl({ canyon: "", canyonRefreshFail: false });
  await openPage(`${APP}/forecast`);
  check(
    "快照接口 404（后端没上线）：没有 Antelope 状态条，没有 Sold / Avail，这一行照旧 Max allotments",
    await evaluate(`return !document.querySelector('[data-canyon-bar]') && !document.querySelector('[data-sold-avail]') && !document.querySelector('td[data-kind="session"]') && [...document.querySelectorAll('tr[data-kind="ccl"]')].some(r => r.dataset.label === 'Max allotments' && r.querySelector('td').textContent.startsWith('Max allotments'));`),
  );
  await ctl({ canyon: "live" });
  await openPage(`${APP}/forecast`);
  await waitFor("document.querySelector('[data-canyon-bar]')");
  const SUB = (label) => `tr[data-block="11"][data-kind="sub"][data-label="${label}"]`;
  const cellText = (day, label) => evaluate(`const e = document.querySelector('${SUB(label)} td[data-day="${day}"]'); return e ? e.textContent.split(String.fromCharCode(160)).join(' ').split(' ').filter(Boolean).join(' ') : null;`);
  const stateOf = (day, label) => evaluate(`const e = document.querySelector('${SUB(label)} td[data-day="${day}"] [data-sold-avail]'); return e ? e.dataset.state : null;`);
  check(
    "页头条：Seats: updated … · estimate + Refresh 键（全部产品 Sold / Avail，Annie 2026-12-10）",
    await evaluate(`const b = document.querySelector('[data-canyon-bar]'); return b.textContent.includes('Seats: updated') && !b.textContent.includes('Antelope seats') && b.textContent.includes('· estimate') && b.querySelector('[data-canyon-refresh]').textContent === 'Refresh';`),
  );
  check(
    "Upper / Lower / X 行名后面写 Sold / Avail，Avail 是浅蓝",
    await evaluate(`return ['Upper','Lower','X'].every((l) => { const td = document.querySelector('tr[data-block="11"][data-kind="sub"][data-label="' + l + '"] td'); const b = td.querySelector('b'); return td.textContent.includes('Sold / Avail') && b && b.textContent === 'Avail' && getComputedStyle(b).color === 'rgb(125, 211, 252)'; });`),
  );
  check(
    "今天：Upper 12 / 18 normal，Lower 14 / 4 low，X 0 / 7 normal",
    (await cellText(TODAY, "Upper")) === "12 / 18" && (await stateOf(TODAY, "Upper")) === "normal" &&
      (await cellText(TODAY, "Lower")) === "14 / 4" && (await stateOf(TODAY, "Lower")) === "low" &&
      (await cellText(TODAY, "X")) === "0 / 7" && (await stateOf(TODAY, "X")) === "normal",
    `${await cellText(TODAY, "Upper")} | ${await cellText(TODAY, "Lower")} | ${await cellText(TODAY, "X")}`,
  );
  check(
    "联动：Upper A0 6、S0 10、现在卖 12 ⇒ 4 黄；Lower 估算 16 夹在总容量 14",
    (await cellText(DAYS[2], "Upper")) === "12 / 4" && (await stateOf(DAYS[2], "Upper")) === "low" && (await cellText(DAYS[2], "Lower")) === "14 / 14",
    `${await cellText(DAYS[2], "Upper")} ${await cellText(DAYS[2], "Lower")}`,
  );
  check(
    "估算到 0 和 A0 就是 0 都显示 12 / 0 红",
    (await cellText(DAYS[3], "Upper")) === "12 / 0" && (await stateOf(DAYS[3], "Upper")) === "full" && (await cellText(DAYS[4], "Upper")) === "12 / 0" && (await stateOf(DAYS[4], "Upper")) === "full",
  );
  check(
    "超卖如实显示负数：A0 -17 ⇒ 12 / -17 红（Annie 2026-12-24「超卖就显示负数」），不是 No data / 0",
    (await cellText(DAYS[7], "Upper")) === "12 / -17" && (await stateOf(DAYS[7], "Upper")) === "full" &&
      (await evaluate(`const e = document.querySelector('${SUB("Upper")} td[data-day="${DAYS[7]}"] [data-avail]'); return getComputedStyle(e).color === 'rgb(248, 113, 113)';`)),
    `${await cellText(DAYS[7], "Upper")} ${await stateOf(DAYS[7], "Upper")}`,
  );
  check(
    "Rezdy 容量被人调成 0（cap）⇒ 12 / Cap，灰色小字 + 提示；No data 的提示是「Rezdy has no session that day」（Annie 2026-12-24「把no data改成Cap」）",
    (await cellText(DAYS[9], "Upper")) === "12 / Cap" && (await stateOf(DAYS[9], "Upper")) === "cap" &&
      (await evaluate(`const q = (d) => document.querySelector('${SUB("Upper")} td[data-day="' + d + '"] [data-avail]'); const c = q('${DAYS[9]}'), n = q('${DAYS[5]}'); return c.title === ${JSON.stringify("The session's capacity was set to 0 in Rezdy (see Notes)")} && n.title === 'Rezdy has no session that day' && c.className === n.className;`)),
    `${await cellText(DAYS[9], "Upper")} ${await stateOf(DAYS[9], "Upper")}`,
  );
  check(
    "销售数 0 变小（data-zero），剩余里的 0 不变小；红 / 黄 / 浅蓝",
    await evaluate(`const q = (d, l) => document.querySelector('tr[data-block="11"][data-kind="sub"][data-label="' + l + '"] td[data-day="' + d + '"] [data-avail]'); const zero = q('${DAYS[3]}', 'Upper'), ok = q('${TODAY}', 'Upper'), low = q('${TODAY}', 'Lower'); const xs = document.querySelector('tr[data-block="11"][data-kind="sub"][data-label="X"] td[data-day="${TODAY}"] [data-zero]'); return getComputedStyle(zero).fontSize === getComputedStyle(ok).fontSize && getComputedStyle(zero).color === 'rgb(248, 113, 113)' && getComputedStyle(low).color === 'rgb(252, 211, 77)' && getComputedStyle(ok).color === 'rgb(125, 211, 252)' && !!xs && parseFloat(getComputedStyle(xs).fontSize) < parseFloat(getComputedStyle(ok).fontSize) && !zero.hasAttribute('data-zero');`),
  );
  check(
    "拉过但没有那一场 ⇒ 12 / No data（不是 0）；还没拉过 ⇒ 12 / Not synced",
    (await cellText(DAYS[5], "Upper")) === "12 / No data" && (await stateOf(DAYS[5], "Upper")) === "nodata" && (await cellText(DAYS[6], "Upper")) === "12 / Not synced" && (await stateOf(DAYS[6], "Upper")) === "unsynced",
    `${await cellText(DAYS[5], "Upper")} ${await cellText(DAYS[6], "Upper")}`,
  );
  const SESS = `tr[data-block="11"][data-kind="ccl"][data-label="Max allotments"]`;
  check(
    "Session 行：最左边只写 Session（没有 U / L / X 和时间）",
    await evaluate(`return document.querySelector('${SESS} td').textContent.trim() === 'Session';`),
    await evaluate(`return document.querySelector('${SESS} td').textContent;`),
  );
  const sess = (day) => evaluate(`return [...document.querySelectorAll('${SESS} td[data-day="${day}"] [data-session]')].map((e) => e.textContent.trim().split(String.fromCharCode(160)).join(' ')).join(' | ');`);
  check(
    "Session 格：每天三行时间（今天 U 12:40p | L 1p | X 12:20p），某天改过的（11a）按天显示",
    (await sess(TODAY)) === "U 12:40p | L 1p | X 12:20p" && (await sess(DAYS[8])) === "U 12:40p | L 11a | X 12:20p",
    `${await sess(TODAY)} // ${await sess(DAYS[8])}`,
  );
  check("这一行的格子不能点（上限 / 每天上限的编辑去掉）", await evaluate(`return !document.querySelector('${SESS} button[data-edit="allotment"]');`));
  check(
    "居中：日期表头、人数、Sold / Avail、Session、Driver / Guide 格子都居中；最左边一列靠左",
    await evaluate(`const al = (e) => getComputedStyle(e).textAlign; const t = document.querySelector('thead th[data-day]'); const total = document.querySelector('tr[data-kind="total"] td[data-day]'); const sub = document.querySelector('tr[data-block="11"][data-kind="sub"][data-label="Upper"] td[data-day]'); const sess = document.querySelector('${SESS} td[data-day]'); const crewBtn = document.querySelector('tr[data-kind="crew"] td[data-day] button'); const first = document.querySelector('tr[data-kind="total"] td'); return [t, total, sub, sess].every((e) => al(e) === 'center') && (!crewBtn || al(crewBtn) === 'center') && al(first) !== 'center';`),
  );
  check(
    "每列细线：日期格左边有淡竖线，今天那一列左右是蓝线",
    await evaluate(`const sub = document.querySelector('tr[data-block="11"][data-kind="sub"][data-label="Upper"] td[data-day="${DAYS[3]}"]'); const today = document.querySelector('tr[data-block="11"][data-kind="sub"][data-label="Upper"] td[data-day="${TODAY}"]'); const a = getComputedStyle(sub), b = getComputedStyle(today); return parseFloat(a.borderLeftWidth) >= 1 && a.borderLeftColor.endsWith('/ 0.1)') && parseFloat(b.borderLeftWidth) >= 1 && parseFloat(b.borderRightWidth) >= 1 && b.borderLeftColor !== a.borderLeftColor && b.borderLeftColor.endsWith('/ 0.7)') && b.borderRightColor === b.borderLeftColor;`),
  );
  check("Notes 行：行名只写 Notes", await evaluate(`return [...document.querySelectorAll('tr[data-kind="ccl"]')].some((r) => r.dataset.label === 'Notes' && r.querySelector('td').textContent.trim() === 'Notes');`));
  // Refresh：向后端要新快照，页头时间变，第 6 天由「还没同步」变「No data」
  const logBefore = (await mockLog()).length;
  await evaluate("document.querySelector('[data-canyon-refresh]').click(); return true;");
  await waitFor("document.querySelector('[data-canyon-updated]').textContent.includes('11:30 AM')", 8000);
  check("点 Refresh：POST 一次，页头时间更新（LA 11:30 AM）", (await mockLog()).slice(logBefore).filter((e) => e.method === "POST" && e.path === "/api/forecast/canyon-availability/refresh").length === 1);
  check("Refresh 以后第 6 天变 12 / No data（已拉过）、其它数字不变", (await cellText(DAYS[6], "Upper")) === "12 / No data" && (await cellText(TODAY, "Upper")) === "12 / 18");
  await ctl({ canyonRefreshFail: true });
  await evaluate("document.querySelector('[data-canyon-refresh]').click(); return true;");
  await waitFor("document.querySelector('[data-canyon-error]')", 8000);
  check(
    "Refresh 失败：后端原话显示在页头，旧数字保留，键还能再点",
    (await evaluate("return document.querySelector('[data-canyon-error]').textContent;")) === "Rezdy is not responding. Try again in a minute." &&
      (await cellText(TODAY, "Upper")) === "12 / 18" &&
      (await evaluate("return !document.querySelector('[data-canyon-refresh]').disabled;")),
  );
  await ctl({ canyonRefreshFail: false });
  await ctl({ canyon: "never" });
  await openPage(`${APP}/forecast`);
  await waitFor("document.querySelector('[data-canyon-bar]')");
  check(
    "快照表是空的（never_synced）：页头写 not synced yet，每格 12 / Not synced",
    (await evaluate("return document.querySelector('[data-canyon-updated]').textContent;")).includes("not synced yet") && (await cellText(TODAY, "Upper")) === "12 / Not synced",
  );
  await ctl({ canyon: "" });

  // ── Antelope 分项顺序（Annie 2026-10-17）：后端给乱序，电脑 / 手机宽度都固定排 ──
  await ctl({ antScramble: true });
  await goto(`${APP}/forecast`);
  await waitFor("document.querySelector('table')");
  const antRows = await evaluate(`return [...document.querySelectorAll('tr[data-kind=sub][data-block="11"]')].map((r) => r.dataset.label);`);
  check(
    "Antelope 分项：Upper / Lower / X / VIP Lower / Secret / Outbound / Inbound（BUS TOUR 这种不认识的排最前）",
    JSON.stringify(antRows) === JSON.stringify(["BUS TOUR", "Upper", "Lower", "X", "VIP LOWER", "Secret", "Outbound shuttle", "Inbound shuttle"]),
    JSON.stringify(antRows),
  );
  check(
    "别的团的分项顺序不动（West Rim：tour / Outbound / Inbound 照接口）",
    JSON.stringify(await evaluate(`return [...document.querySelectorAll('tr[data-kind=sub][data-block="3"]')].map((r) => r.dataset.label);`)) === JSON.stringify(["West Rim Bus Tour", "Outbound", "Inbound"]),
  );
  await ctl({ antScramble: false });

  check(
    "电脑宽度：Private 的「Private tours (CHD#, …)」行名在首列里折行，不跨进日期列",
    await evaluate(`const td = [...document.querySelectorAll('tr[data-kind=ccl]')].find((r) => r.dataset.label && r.dataset.label.startsWith('Private tours')).firstElementChild; const next = td.nextElementSibling; return td.scrollWidth <= td.clientWidth + 1 && td.getBoundingClientRect().height > 40 && getComputedStyle(td).whiteSpace !== 'nowrap' && td.getBoundingClientRect().right <= next.getBoundingClientRect().left + 1;`),
  );

  // ── 403 Password change required：跳改密码页 ──
  await ctl({ pwdChange: true });
  await goto(`${APP}/forecast`);
  await waitFor("location.pathname === '/auth/change-password'", 8000);
  check(
    "403 Password change required：跳站内改密码页带 next",
    (await evaluate("return location.href;")).startsWith(`${APP}/auth/change-password?next=${encodeURIComponent("/forecast")}`),
  );
  await ctl({ pwdChange: false });

  // ── 员工权限（staff_permissions 总开关开着）：只勾 forecast.view 的人（CCL 账号，2026-10-26）──
  await ctl({ perms: ["forecast.view"], defaultHome: "/forecast", canyon: "live" });
  const logStart = (await mockLog()).length;
  await goto(`${APP}/forecast`);
  await waitFor("document.querySelector('table')");
  await helpers();
  check("只勾 forecast.view：Forecast 页完整打开（表格 + Antelope 座位行）", await evaluate("return !!document.querySelector('table') && !!document.querySelector('[data-canyon-updated]');"));
  check("只读：没有 Refresh", await evaluate("return !document.querySelector('[data-canyon-refresh]');"));
  check(
    "只读：开不开团 / Max allotments / 导游 / 手写格子都不能点",
    await evaluate(`return !document.querySelector('table button[data-edit]') && !document.querySelector('td[data-kind="crew-plan"]') && !document.querySelector('td[data-kind="cell"]') && !!document.querySelector('td[data-kind="crew-plan-past"]');`),
  );
  check("Action Log 照常能看", await evaluate("return [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Action Log'));"));
  check("顶栏没有订单搜索（没有 orders.view）", await evaluate("return !document.querySelector('[data-top-order-search]');"));
  await evaluate("document.querySelector('nav[aria-label=Main] button[aria-label=\"Open menu\"]')?.click();");
  await sleep(300);
  const navLinks = await evaluate("return [...document.querySelectorAll('nav[aria-label=Main] section a[href]')].map((a) => a.getAttribute('href'));");
  check(
    "侧栏只剩 7 Days Forecast（没有 Settings、Messages）",
    JSON.stringify(navLinks) === JSON.stringify(["/forecast"]) && !(await evaluate("return !!document.querySelector('nav[aria-label=Main] section[aria-label=Settings], nav[aria-label=Main] section[aria-label=Messages]');")),
    JSON.stringify(navLinks),
  );
  check("NPE 点了回 /forecast（default_home）", await evaluate("return [...document.querySelectorAll('nav[aria-label=Main] a')].filter((a) => a.textContent.trim() === 'NPE').every((a) => a.getAttribute('href') === '/forecast');"));
  const pageReqs = (await mockLog()).slice(logStart).map((r) => `${r.method} ${r.path}`);
  const GLOBAL = ["/api/me", "/api/me/permissions", "/api/settings/dashboard-widgets", "/api/nav-config", "/api/user-prefs"];
  const others = pageReqs.filter((r) => { const path = r.split(" ")[1]; return !path.startsWith("/api/forecast/") && path !== "/api/guide-roster" && !GLOBAL.some((g) => path === g || path.startsWith(`${g}/`)); });
  // /api/guide-roster：问一次后端有没有 Guides（G484）。
  check("Forecast 页只请求 /api/forecast/*、/api/guide-roster 和全局接口", others.length === 0, JSON.stringify(others));
  check("只读时没有发任何写请求", pageReqs.every((r) => r.startsWith("GET ")), JSON.stringify(pageReqs.filter((r) => !r.startsWith("GET "))));
  await goto(`${APP}/dashboard`);
  check("没有 dashboard.view：打开 Dashboard 换到 default_home /forecast", await waitFor("location.pathname === '/forecast' && document.querySelector('table')", 60000));
  const manStart = (await mockLog()).length;
  await goto(`${APP}/manifests`);
  check("没勾的页面整页写 You don't have access to this page.", await waitFor("document.querySelector('[data-no-access]')?.textContent.includes(\"You don't have access to this page.\")", 60000), await evaluate("return location.pathname + ' | ' + (document.querySelector('main') || document.body).textContent.slice(0, 200);"));
  await sleep(500);
  const manReqs = (await mockLog()).slice(manStart).filter((r) => r.path.startsWith("/api/manifest"));
  check("没勾的页面不请求它的接口", manReqs.length === 0, JSON.stringify(manReqs));
  // 有 forecast.edit：照旧能改。
  await ctl({ perms: ["forecast.view", "forecast.edit"] });
  await goto(`${APP}/forecast`);
  await waitFor("document.querySelector('table')");
  check("有 forecast.edit：Refresh 和编辑格子都在", await waitFor("document.querySelector('[data-canyon-refresh]') && document.querySelector('td[data-kind=\"cell\"] button') && document.querySelector('td[data-kind=\"crew-plan\"]')"));

  // ── 外部账号 partner（CCL，Annie 2026-10-26 方案 B）：总开关关着也按勾 ──
  // partner 首页（Annie 2026-10-27「动手」）：/dashboard 就是 partner 首页（整张 Forecast），不看 dashboard.view、不看 default_home；
  // 每一页都没有侧栏、没有 My shortcuts 条，只有 partner 顶栏（Home + 勾了的页面）；只能看，勾了 .edit 也不给改。
  await ctl({ perms: ["forecast.view"], defaultHome: "/forecast", partner: true });
  const partnerLogFrom = (await mockLog()).length;
  await goto(`${APP}/dashboard`);
  check("partner 打开 /dashboard：留在 /dashboard，是 partner 首页（整张 Forecast）", await waitFor("location.pathname === '/dashboard' && document.querySelector('[data-partner-home-page] table')", 60000));
  await sleep(800);
  check("partner：不按 default_home 跳走", await evaluate("return location.pathname === '/dashboard';"));
  check(
    "partner：Forecast 只读（没有 Refresh、格子不能点）",
    await evaluate(`return !document.querySelector('[data-canyon-refresh]') && !document.querySelector('table button[data-edit]') && !document.querySelector('td[data-kind="crew-plan"]') && !document.querySelector('td[data-kind="cell"]');`),
  );
  // G208：Forecast 的 Action Log 后端对 partner 403，没归组的产品提示链接去 Settings › Products，partner 都不出。
  check("partner：Forecast 底部没有 Action Log", await evaluate("return ![...document.querySelectorAll('button')].some(b => b.textContent.includes('Action Log')) && !document.querySelector('[data-action-log]');"));
  check("partner：没有「not grouped to any route」提示（不链去 Settings）", await evaluate("return ![...document.querySelectorAll('[role=alert]')].some(e => e.textContent.includes('not grouped to any route')) && !document.querySelector('main a[href^=\"/settings\"]');"));
  check("partner：不请求 /api/forecast/action-log", (await mockLog()).slice(partnerLogFrom).filter(r => r.path.startsWith("/api/forecast/action-log")).length === 0);
  check("partner：没有侧栏", await evaluate("return !document.querySelector('nav[aria-label=Main]');"));
  check("partner：有 partner 顶栏和 Home 键（回 /dashboard）", await evaluate("const h = document.querySelector('[data-partner-topbar] a[data-partner-home]'); return !!h && h.getAttribute('href') === '/dashboard' && h.textContent.trim() === 'Home';"));
  check("partner：没有 My shortcuts 条（← Back）", await evaluate("return ![...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '← Back');"));
  check("partner：没有员工 Dashboard 的东西（My shortcuts 卡片 / Messages）", await evaluate("return !/My shortcuts|Messages/.test(document.querySelector('main')?.textContent || '');"));
  const partnerTabs = await evaluate("return [...document.querySelectorAll('nav[aria-label=\"Partner pages\"] a[href]')].map((a) => a.getAttribute('href'));");
  check("partner：只勾了 Forecast 时顶栏不列页面（Forecast 就是首页）", JSON.stringify(partnerTabs) === "[]", JSON.stringify(partnerTabs));
  check("partner：顶栏没有订单搜索（没勾 orders.view）", await evaluate("return !document.querySelector('[data-top-order-search]');"));
  await goto(`${APP}/orders`);
  check("partner：打开别的页面写 You don't have access to this page.", await waitFor("document.querySelector('[data-no-access]')", 60000));
  check("partner：别的页面也没有侧栏、有 Home 键", await evaluate("return !document.querySelector('nav[aria-label=Main]') && !!document.querySelector('a[data-partner-home]');"));
  // 不在权限表里的页面（Notifications 之类，接口对 partner 都是 403）：partner 也不给开（员工照旧，见 nav / ns）。
  const notifStart = (await mockLog()).length;
  await goto(`${APP}/settings/notifications`);
  check("partner：不在权限表里的页面也写 You don't have access to this page.", await waitFor("document.querySelector('[data-no-access]')", 60000));
  await sleep(500);
  const notifReqs = (await mockLog()).slice(notifStart).filter((r) => !GLOBAL.some((g) => r.path === g || r.path.startsWith(`${g}/`)));
  check("partner：那一页不请求它自己的接口", notifReqs.length === 0, JSON.stringify(notifReqs.map((r) => `${r.method} ${r.path}`)));
  // 勾了的页面进顶栏；勾了 orders.view 有订单搜索（Q4 B）；Farm out Report 勾了 reports.view 也打不开（Annie「关」）。
  await ctl({ perms: ["forecast.view", "manifests.view", "dispatch.view", "orders.view", "reports.view"] });
  await goto(`${APP}/dashboard`);
  await waitFor("document.querySelector('[data-partner-home-page] table')", 60000);
  const tabs2 = await evaluate("return [...document.querySelectorAll('nav[aria-label=\"Partner pages\"] a[href]')].map((a) => a.getAttribute('href'));");
  check("partner：顶栏列出勾了的页面（Manifests / Orders / Dispatch）", ["/manifests", "/orders", "/dispatch"].every((h) => tabs2.includes(h)) && !tabs2.includes("/forecast") && !tabs2.includes("/dashboard"), JSON.stringify(tabs2));
  check("partner：顶栏没有 Farm out Report", !tabs2.includes("/farm-out-report"), JSON.stringify(tabs2));
  check("partner 勾了 orders.view：顶栏有订单搜索", await evaluate("return !!document.querySelector('[data-partner-topbar] [data-top-order-search]');"));
  await goto(`${APP}/farm-out-report`);
  check("partner 勾了 reports.view：/farm-out-report 写 You don't have access to this page.", await waitFor("document.querySelector('[data-no-access]')", 60000));
  // 发送页：partner 勾了 view 和 send 也打不开（Annie 2026-10-27「发送只能是我们内部员工发送」）；tracking 页照勾能开。
  await ctl({ perms: ["forecast.view", "tour.view", "tour.send", "morning.view", "morning.send", "tickets.view", "tickets.send", "broadcast.send"] });
  for (const url of ["/tour-confirmation/send", "/morning-pickup/send", "/tickets-reminder/send"]) {
    const start = (await mockLog()).length;
    await goto(`${APP}${url}`);
    check(`partner 勾了发送：${url} 写 You don't have access to this page.`, await waitFor("document.querySelector('[data-no-access]')", 60000));
    await sleep(500);
    const reqs = (await mockLog()).slice(start).filter((r) => !GLOBAL.some((g) => r.path === g || r.path.startsWith(`${g}/`)));
    check(`partner：${url} 不请求它自己的接口`, reqs.length === 0, JSON.stringify(reqs.map((r) => `${r.method} ${r.path}`)));
  }
  const sendLinks = await evaluate("return [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')).filter((h) => h.split('?')[0].endsWith('/send'));");
  check("partner：顶栏 / 链接里没有发送页", sendLinks.length === 0, JSON.stringify(sendLinks));
  // partner 首页没有 Messages：勾不勾 messages.view 都不拉 /api/notifications/unhandled。
  for (const codes of [["forecast.view", "dashboard.view", "tour.view"], ["forecast.view", "dashboard.view", "tour.view", "messages.view"]]) {
    await ctl({ perms: codes });
    const start = (await mockLog()).length;
    await goto(`${APP}/dashboard`);
    await waitFor("document.querySelector('[data-partner-home-page] table')", 60000);
    await sleep(2500);
    const polled = (await mockLog()).slice(start).some((r) => r.path === "/api/notifications/unhandled");
    check(`partner 首页${codes.includes("messages.view") ? "勾了" : "没勾"} messages.view：不拉 /api/notifications/unhandled`, !polled, JSON.stringify((await mockLog()).slice(start).map((r) => r.path)));
  }
  // partner 没勾 forecast.view：首页不请求 Forecast（后端会 403），只写一句话（原来照 Forecast 页报错）。
  await ctl({ perms: ["orders.view"] });
  const noFcStart = (await mockLog()).length;
  await goto(`${APP}/dashboard`);
  await waitFor("document.querySelector('[data-partner-no-forecast]')", 60000);
  check(
    "partner 没勾 forecast.view：首页写一句话、不报错、不请求 /api/forecast",
    !(await evaluate("return document.querySelector('[role=alert]') && document.querySelector('main').textContent.includes('Could not');")) && !(await mockLog()).slice(noFcStart).some((r) => r.path === "/api/forecast"),
    JSON.stringify((await mockLog()).slice(noFcStart).map((r) => r.path)),
  );
  // 员工（总开关开着）也按 messages.view（STAFF_MESSAGES_BY_TICK = true）：没勾不拉，勾了才拉。
  await ctl({ partner: false });
  for (const [codes, want] of [[["forecast.view", "dashboard.view", "tour.view"], false], [["forecast.view", "dashboard.view", "tour.view", "messages.view"], true]]) {
    await ctl({ perms: codes });
    const start = (await mockLog()).length;
    await goto(`${APP}/dashboard`);
    await waitFor("location.pathname === '/dashboard' && document.querySelector('main')", 60000);
    await sleep(2500);
    const polled = (await mockLog()).slice(start).some((r) => r.path === "/api/notifications/unhandled");
    check(`员工 Dashboard ${want ? "勾了" : "没勾"} messages.view：${want ? "拉" : "不拉"} /api/notifications/unhandled`, polled === want, JSON.stringify((await mockLog()).slice(start).map((r) => r.path)));
  }
  check("员工：照旧有侧栏、没有 partner 顶栏", await evaluate("return !!document.querySelector('nav[aria-label=Main]') && !document.querySelector('[data-partner-topbar]');"));
  await ctl({ partner: true });
  // partner 勾了 forecast.edit 也只能看（Annie 2026-10-27「合作方只能看…不能改或者选任何功能」）。
  await ctl({ perms: ["forecast.view", "forecast.edit"] });
  await goto(`${APP}/forecast`);
  await waitFor("document.querySelector('table')");
  await sleep(800);
  check("partner + forecast.edit：照样只读（没有 Refresh、格子不能点）", await evaluate(`return !document.querySelector('[data-canyon-refresh]') && !document.querySelector('table button[data-edit]') && !document.querySelector('td[data-kind="crew-plan"]');`));
  await ctl({ perms: null, defaultHome: null, canyon: "", partner: false });
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
