// Dashboard 排班分两组（G411 补 Dashboard；Annie 2026-12-07「Dashboard排班Q1选A，动手」，
// preview https://claude.ai/artifact/Tr2nZXoKp5rBPEZjSGu5Vv）。模拟后端 = tasks-mock.js 的 ctl.sections 那段。
// 前提：mock 在 MOCK_URL，next dev 在 APP_URL（run-all.js 会起）。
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
async function waitFor(expr, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      if (await evaluate(`return !!(${expr});`)) return true;
    } catch {}
    await sleep(150);
  }
  return false;
}

const BASE = { reset: true, fail401: false, failGet: false, notReady: false, now: null, perms: null, me: "lizzie", supervisor: false, admin: false, superadmin: false, notices: false, teamOnline: false, directMsg: false, gates: "open", gateVis: {}, testPerson: true, sections: false, mySection: null, adminEmpty: false, adminWeek: "published" };
const SCH = "document.querySelector('[data-dashboard-schedule]')";
const TEAM = "document.querySelector('[data-today-team]')";
// 两块都画完（有表 / 有行 / 有没发布那句）。
const READY = `${SCH} && ${TEAM} && (${SCH}.querySelector('.w-max') || ${SCH}.querySelector('[data-not-published]')) && (${TEAM}.querySelector('[data-team-row]') || ${TEAM}.querySelector('[data-not-published]'))`;

async function open(state) {
  await ctl({ ...BASE, ...state });
  await cdp("Page.navigate", { url: `${APP}/dashboard` });
  await sleep(300);
  return waitFor(READY, 30000);
}
const groupsOf = (root) => `return [...${root}.querySelectorAll('[data-group-heading]')].map((h) => h.dataset.groupHeading + (h.querySelector('[data-your-team]') ? '*' : '')).join();`;
const tableNames = (key) => `return [...${SCH}.querySelectorAll('[data-schedule-group="${key}"] .w-max > div')].filter((d) => d.querySelector('.rounded-full')).map((d) => d.textContent.trim()).join('|');`;

async function run() {
  // ── 1. 旧后端（没有 sections 接口）：同以前，不出组名，不带 section ──
  let ok = await open({ sections: false });
  let log = await mockLog();
  check("旧后端：两块都画出来", ok);
  check("旧后端：不出组名；整周表头照旧一个 Open schedule →（不带 section）", await evaluate(`const s = ${SCH}; const a = [...s.querySelectorAll('a')].filter((x) => x.textContent === 'Open schedule →'); return !s.querySelector('[data-group-heading]') && !${TEAM}.querySelector('[data-group-heading]') && a.length === 1 && /^\\/schedule\\?week=\\d{4}-\\d{2}-\\d{2}$/.test(a[0].getAttribute('href'));`), await evaluate(`return ${SCH}.innerHTML.slice(0, 300);`));
  check("旧后端：读周不带 section=all，名单 / 设置不带 section", !log.some((e) => /section=/.test(e.query || "")), JSON.stringify(log.filter((e) => /schedule/.test(e.path)).map((e) => e.path + e.query)));
  check("旧后端：is_test 的人两块都不出", await evaluate(`return !${SCH}.textContent.includes('ZZ Test Person') && !${TEAM}.textContent.includes('ZZ Test Person');`));

  // ── 2. 分组，Reservation 员工（Lizzie，my_section = reservation_team）──
  const from = (await mockLog()).length; // mock 的 log 不随 reset 清：只看这一段的请求
  ok = await open({ sections: true, mySection: "reservation_team" });
  log = (await mockLog()).slice(from);
  check("分组 · Reservation 员工：两块都画出来", ok);
  check("整周：两组上下两张表，Reservation Team 在上（本人那组，旁写 Your team）", (await evaluate(groupsOf(SCH))) === "reservation_team*,admin_office" && (await evaluate(`return ${SCH}.querySelectorAll('[data-schedule-group] .w-max').length;`)) === 2, await evaluate(groupsOf(SCH)));
  check("整周：组名照组的显示名字", await evaluate(`const h = [...${SCH}.querySelectorAll('[data-group-heading]')].map((x) => x.textContent); return h[0].startsWith('Reservation Team') && h[0].includes('Your team') && h[1].startsWith('Admin - Office staff') && !h[1].includes('Your team');`), await evaluate(`return [...${SCH}.querySelectorAll('[data-group-heading]')].map((x) => x.textContent).join(' / ');`));
  check("整周：Admin 组只有在职、不是 is_test 的人，按名字排（Annie、ZZ Test Eva）", (await evaluate(tableNames("admin_office"))) === "Annie|ZZ Test Eva", await evaluate(tableNames("admin_office")));
  check("整周：Reservation 组自己那行（Lizzie）在最上、淡蓝底；没有 Admin 组的人", await evaluate(`${tableNames("reservation_team")}`).then((n) => n.startsWith("Lizzie|") && !n.includes("Annie")) && (await evaluate(`const c = [...${SCH}.querySelectorAll('[data-schedule-group="reservation_team"] .w-max > div')].find((d) => d.textContent.trim() === 'Lizzie'); return c.className.includes('bg-sky-400');`)), await evaluate(tableNames("reservation_team")));
  check("整周：Admin 组的班次写自己的名字（Office / Half day），不露 s2_ key", await evaluate(`const t = ${SCH}.querySelector('[data-schedule-group="admin_office"]').textContent; return t.includes('Office') && t.includes('Half day') && !t.includes('s2_');`));
  check("整周：Open schedule → 每组一个、带各自 section，表头不再有", await evaluate(`const s = ${SCH}; const a = [...s.querySelectorAll('a')].filter((x) => x.textContent === 'Open schedule →'); return a.length === 2 && a[0].closest('[data-schedule-group]')?.dataset.scheduleGroup === 'reservation_team' && /section=reservation_team$/.test(a[0].getAttribute('href')) && /section=admin_office$/.test(a[1].getAttribute('href'));`), await evaluate(`return [...${SCH}.querySelectorAll('a')].map((a) => a.getAttribute('href')).join(' ');`));
  check("整周：This week / Next week、My schedule → 照旧各一个", await evaluate(`const s = ${SCH}; const b = (t) => [...s.querySelectorAll('button')].filter((x) => x.textContent === t).length; return b('This week') === 1 && b('Next week') === 1 && s.querySelectorAll('[data-my-schedule-key]').length <= 1;`));
  check("Today's team：分两段，Reservation 在前，组名 + Your team", (await evaluate(groupsOf(TEAM))) === "reservation_team*,admin_office", await evaluate(groupsOf(TEAM)));
  check("Today's team：Reservation 段 5 人、Admin 段 2 人（ZZ Test Office 不出），Lizzie 那行淡蓝底", await evaluate(`const t = ${TEAM}; const r = (k) => [...t.querySelectorAll('[data-team-group="' + k + '"] [data-team-row]')].map((x) => x.dataset.teamRow); return r('reservation_team').length === 5 && JSON.stringify(r('admin_office').sort()) === '["Annie","ZZ Test Eva"]' && t.querySelector('[data-team-row=Lizzie]').className.includes('bg-sky-400');`), await evaluate(`return [...${TEAM}.querySelectorAll('[data-team-row]')].map((x) => x.dataset.teamRow).join();`));
  check("Today's team：Admin 段班次写 Half day（今天 ZZ Test Eva 每天都有）", await evaluate(`return document.querySelector('[data-team-row="ZZ Test Eva"]').textContent.includes('Half day');`));
  check("读法：周一次 section=all；Admin 组的名单、设置各带 section=admin_office", log.some((e) => /^\/api\/schedule\/weeks\//.test(e.path) && /section=all/.test(e.query)) && log.some((e) => e.path === "/api/schedule/employees" && /section=admin_office/.test(e.query)) && log.some((e) => e.path === "/api/settings/schedule" && /section=admin_office/.test(e.query)) && !log.some((e) => /^\/api\/schedule\/weeks\//.test(e.path) && !/section=all/.test(e.query || "")), JSON.stringify(log.filter((e) => /schedule/.test(e.path)).map((e) => e.path + e.query)));

  // Next week：Admin 下周没发布（员工看不到 = visible:false）
  await ctl({ adminWeek: "nextHidden" });
  await evaluate(`[...${SCH}.querySelectorAll('button')].find((b) => b.textContent === 'Next week').click();`);
  ok = await waitFor(`${SCH}.querySelector('[data-schedule-group="admin_office"] [data-not-published]')`);
  check("Next week：Admin 组没发布 ⇒ 组名照出，下面「Admin - Office staff: next week's schedule hasn't been published yet.」；Reservation 照出表", ok && (await evaluate(`const s = ${SCH}; return s.querySelector('[data-schedule-group="admin_office"] [data-not-published]').textContent === "Admin - Office staff: next week's schedule hasn't been published yet." && !!s.querySelector('[data-schedule-group="reservation_team"] .w-max') && !!s.querySelector('[data-group-heading="admin_office"]');`)), await evaluate(`return ${SCH}.textContent.slice(0, 400);`));

  // ── 3. Office 员工（Annie，my_section = admin_office）──
  ok = await open({ sections: true, me: "annie", mySection: "admin_office" });
  check("Office 员工：整周仍 Reservation 在上、Admin 在下且标 Your team（Annie 12-07「reservation team放上面」），Annie 那行在 Admin 表最上、淡蓝底", ok && (await evaluate(groupsOf(SCH))) === "reservation_team,admin_office*" && (await evaluate(`const h = [...${SCH}.querySelectorAll("[data-group-heading]")].map((x) => x.textContent); return !h[0].includes("Your team") && h[1].includes("Your team");`)) && (await evaluate(tableNames("admin_office"))).startsWith("Annie|") && (await evaluate(`const c = [...${SCH}.querySelectorAll('[data-schedule-group="admin_office"] .w-max > div')].find((d) => d.textContent.trim() === 'Annie'); return c.className.includes('bg-sky-400');`)), await evaluate(groupsOf(SCH)));
  check("Office 员工：Today's team 仍 Reservation 段在前、Admin 段在下标 Your team", (await evaluate(groupsOf(TEAM))) === "reservation_team,admin_office*", await evaluate(groupsOf(TEAM)));

  // ── 4. Super Admin（不在排班名单，my_section = null）：按组顺序，没有 Your team；开关不分组 ──
  ok = await open({ sections: true, me: "annie", mySection: null, superadmin: true });
  check("Super Admin：Reservation Team 在前，两块都没有 Your team", ok && (await evaluate(groupsOf(SCH))) === "reservation_team,admin_office" && (await evaluate(groupsOf(TEAM))) === "reservation_team,admin_office", (await evaluate(groupsOf(SCH))) + " / " + (await evaluate(groupsOf(TEAM))));
  check("Super Admin：「Visible to」开关整周一个、Today's team 一个（不分组）", await evaluate(`return ${SCH}.querySelectorAll('[data-visibility-control]').length === 1 && ${TEAM}.querySelectorAll('[data-visibility-control]').length === 1;`), await evaluate(`return ${SCH}.querySelectorAll('[data-visibility-control]').length + ' / ' + ${TEAM}.querySelectorAll('[data-visibility-control]').length;`));

  // ── 5. Admin 组没有在职的人：整段不出；只剩一组 ⇒ 不出组名（同以前）──
  ok = await open({ sections: true, mySection: "reservation_team", adminEmpty: true });
  check("Admin 组没人：两块都只有 Reservation、不出组名；Open schedule → 回到表头（带 section=reservation_team）", ok && (await evaluate(`const s = ${SCH}; const a = [...s.querySelectorAll('a')].filter((x) => x.textContent === 'Open schedule →'); return !s.querySelector('[data-group-heading]') && !${TEAM}.querySelector('[data-group-heading]') && s.querySelectorAll('[data-schedule-group]').length === 1 && a.length === 1 && /section=reservation_team$/.test(a[0].getAttribute('href')) && !s.textContent.includes('Admin - Office staff');`)), await evaluate(`return ${SCH}.textContent.slice(0, 300);`));

  // ── 6. Admin 这周没发布：Today's team 那段写「Admin - Office staff: today's schedule hasn't been published yet.」──
  ok = await open({ sections: true, mySection: "reservation_team", adminWeek: "hidden" });
  check("Admin 这周没发布：Today's team Admin 段一句没发布，Reservation 段照常", ok && (await evaluate(`const t = ${TEAM}; return t.querySelector('[data-team-group="admin_office"] [data-not-published]')?.textContent === "Admin - Office staff: today's schedule hasn't been published yet." && t.querySelectorAll('[data-team-group="reservation_team"] [data-team-row]').length === 5;`)), await evaluate(`return ${TEAM}.textContent.slice(0, 400);`));
  check("Admin 这周没发布：整周 Admin 组「Admin - Office staff: this week's schedule hasn't been published yet.」", await evaluate(`return ${SCH}.querySelector('[data-schedule-group="admin_office"] [data-not-published]')?.textContent === "Admin - Office staff: this week's schedule hasn't been published yet.";`));

  // ── 7. 手机（390px）：两组都在，整页不左右晃，表在卡片里左右滑 ──
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  ok = await open({ sections: true, mySection: "reservation_team" });
  await sleep(500);
  check("手机：两块都分两组，整页不左右晃（scrollWidth ≤ 390），整周表外层可左右滑", ok && (await evaluate(`const w = document.documentElement.scrollWidth; const wrap = ${SCH}.querySelector('[data-schedule-group="admin_office"] .overflow-x-auto'); return w <= 390 && ${SCH}.querySelectorAll('[data-group-heading]').length === 2 && ${TEAM}.querySelectorAll('[data-group-heading]').length === 2 && wrap && wrap.scrollWidth > wrap.clientWidth && getComputedStyle(wrap).overflowX === 'auto';`)), await evaluate(`return document.documentElement.scrollWidth + ' ' + ${SCH}.getBoundingClientRect().width;`));
  await cdp("Emulation.clearDeviceMetricsOverride");
}

async function main() {
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, "chrome-profile-dbsec")}`, "--window-size=1600,1000", "about:blank"]);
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
