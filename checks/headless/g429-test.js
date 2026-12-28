// G429 公司假日 + 调休（39，2026-12-09）：总览 Rules › Company holidays、周视图假日标记、请假框调休余额、Res team 看不到。
// mock = g382ov-mock（ctl.hol 打开 G429 那几条接口）。前提：next dev 在 APP_PORT（run-all.js 自动起）。
const { spawn } = require("child_process");
const path = require("path");
const { SELECT_HELPERS } = require("./select-menu-helper");
const { CONTRAST_HELPERS } = require("./contrast-helper");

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
  if ($isSelectMenu(el)) return $sel(el, value);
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

// ── G382 总览（Settings › HR › Schedule）。页面 = ab 的 components/hr/schedule-overview/*（task/g382-ov-ab），
//    依据 preview v3 https://claude.ai/artifact/B2WxdSVvzdQATs53tkzp7B、后端契约 interface.md @ 77404fa0。
//    骨架（61）的 10 项 SKIP 换成真操作（e2 2026-11-26）。页面打不开时整套照旧报 SKIP（不算通过，退出码 1）。
//    mock 的种子是 2026-11-15 起 4 周、today = 11-25 ⇒ 浏览器里的「现在」固定成 2026-11-25（偏移 Date，时间照走）。
const PAGE = `${APP}/settings/hr?tab=schedule`;
const SEL = {
  root: "[data-schedule-overview]", // 整个总览
  week: "[data-ov-week]", // 一周一块（data-ov-week="2026-11-15"）
  dayCol: "[data-ov-day]", // 每块里的一天一列
  time: "[data-ov-time]", // 班上的时间字
  alerts: "[data-ov-alert]", // 页顶提醒栏
  save: "[data-ov-save]", // 蓝色 Save
  unsaved: "[data-ov-unsaved]", // 红字 Not saved yet: N changes (按种类)
  saved: "[data-ov-saved]", // 绿字 ✓ Saved · 时间
  ruleBox: "[data-ov-rule-problems]", // 「Can’t save: rule problems」框（内容；键在框的底栏）
  editKey: "[data-ov-edit]", // 任何编辑键
  shift: "[data-ov-shift]", // 一个班（data-ov-shift=<slot key>）
  cell: "[data-ov-cell]", // 一格（data-ov-cell="<emp>|<date>"，emp 空 = Unassigned 那行 "null|…"）
  pending: "[data-ov-pending]", // 格子里待批的请假
  leaveReqs: "[data-ov-leave-block]", // 待批请假大块（2026-12-20 leave-prominent，原 Leave requests 黄条）
  changeReqs: "[data-ov-change-requests]", // Shift change requests 栏
  askSave: "[data-ov-ask-save]", // 「Save your changes first?」框
  howTo: "[data-how-to-use]",
};
const FAKE_NOW = Date.UTC(2026, 10, 25, 19, 0, 0); // LA 2026-11-25 11:00
let skipAll = false;
function todo(name) {
  results.push({ name, ok: false, detail: "SKIP: page not built yet" });
  console.log(`SKIP  ${name}`);
}
async function maybe(name, fn) {
  if (skipAll) return todo(name);
  try {
    await fn();
  } catch (e) {
    check(name, false, String(e && e.message ? e.message : e));
  }
}
/** 只算写请求里跟编辑锁无关的（占锁 / 心跳 / 放锁不算「存」）。 */
const writes = async (from = 0) =>
  (await mockLog()).slice(from).filter((l) => !/\/edit-lock/.test(l.path));
/** Settings › Rules 弹窗用的几条规则（一条关着，看划掉的那行）。 */
const RULES_FIXTURE = [
  { id: "r1", type: "weekend_rotation", enabled: true, params: { slots: [{ day: 6, shift_type: "open" }, { day: 0, shift_type: "open" }], employee_ids: [1, 2], exclusive: true } },
  { id: "r2", type: "cannot_work", enabled: true, params: { employee_id: 3, shift_type: "close", days: [1, 2] } },
  { id: "r3", type: "fixed_shift", enabled: false, params: { employee_id: 4, shift_type: "mid", days: [3] } },
];
async function openRules() {
  await evaluate("[...document.querySelectorAll('button[data-ov-edit]')].find((b) => b.textContent.trim() === 'Rules')?.click() ?? (() => { const more = [...document.querySelectorAll('button')].find((b) => /More|⋯/.test(b.textContent.trim())); more?.click(); })();");
  if (!(await waitFor("document.querySelector('[data-rules-view] [data-rule-row]')", 3000))) {
    await evaluate("[...document.querySelectorAll('button[data-ov-edit]')].find((b) => b.textContent.trim() === 'Rules')?.click();");
    if (!(await waitFor("document.querySelector('[data-rules-view] [data-rule-row]')", 10000))) throw new Error("Rules dialog did not open");
  }
  await sleep(300);
}
async function openOverview(url = PAGE) {
  await goto(url);
  // G411：没人的组（Admin 一开始）不出周块，只出「No one in … yet.」框，也算打开了。
  const ok = await waitFor(`document.querySelector('${SEL.root}') && (document.querySelectorAll('${SEL.week}').length > 0 || document.querySelector('[data-ov-section-empty]'))`, 30000);
  if (ok) await helpers();
  return ok;
}
/** 页面里的拖放：在 from 上 dragstart（班卡自己 setData），把同一个 DataTransfer 拿去 target 上 dragover + drop。 */
async function drag(fromSel, toSel) {
  return evaluate(`
    const a = document.querySelector(${JSON.stringify(fromSel)}), b = document.querySelector(${JSON.stringify(toSel)});
    if (!a || !b) return 'missing ' + (!a ? ${JSON.stringify(fromSel)} : ${JSON.stringify(toSel)});
    const dt = new DataTransfer();
    a.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    b.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
    b.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    b.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    a.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return 'ok';`);
}
/**
 * 草稿周里挑一个有人的班，拖到同一天 Unassigned 那一格：只少一个人、不会造出新违规（草稿周的空档也不拦存）。
 * 返回 {key, emp, date}。
 */
async function pickDraftMove() {
  return evaluate(`
    // 周块页头：「Week of …」后面跟 Published / Draft · not published。
    const draftWeeks = [...document.querySelectorAll('${SEL.week}')].filter((w) => !/Published/.test(w.querySelector('b')?.parentElement?.textContent || ''));
    for (const w of draftWeeks) {
      for (const s of w.querySelectorAll('${SEL.shift}')) {
        const c = s.closest('${SEL.cell}');
        if (!c) continue;
        const [emp, date] = c.dataset.ovCell.split('|');
        if (emp === 'null') continue;
        if (!w.querySelector('[data-ov-cell="null|' + date + '"]')) continue;
        return { key: s.dataset.ovShift, emp, date };
      }
    }
    return null;`);
}
/**
 * 造一个新的 min_rest（要拦的）：草稿周里 P 某天上 Close（9:30 PM 下班），把第二天别人的一个 Open / Mid 拖给 P。
 * 休息 = 2.5 h + 第二天开始时间 < 12 h。返回 {key, to}。
 */
async function pickRestBreak() {
  return evaluate(`
    const add = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const cells = [...document.querySelectorAll('${SEL.cell}')];
    const weekOfCell = (c) => c.closest('${SEL.week}');
    const isDraft = (w) => !/Published/.test(w.querySelector('b')?.parentElement?.textContent || '');
    for (const c of cells) {
      const [emp, date] = c.dataset.ovCell.split('|');
      if (emp === 'null' || !isDraft(weekOfCell(c))) continue;
      const close = [...c.querySelectorAll('${SEL.shift}')].find((s) => /^Close/.test(s.textContent.trim()));
      if (!close) continue;
      const next = add(date, 1);
      const target = document.querySelector('[data-ov-cell="' + emp + '|' + next + '"]');
      if (!target || !isDraft(weekOfCell(target)) || target.querySelector('${SEL.shift}')) continue;
      const donor = cells.find((d) => d.dataset.ovCell.endsWith('|' + next) && !d.dataset.ovCell.startsWith(emp + '|') &&
        [...d.querySelectorAll('${SEL.shift}')].some((s) => /^(Open|Mid)/.test(s.textContent.trim())));
      if (!donor) continue;
      const s = [...donor.querySelectorAll('${SEL.shift}')].find((x) => /^(Open|Mid)/.test(x.textContent.trim()));
      return { key: s.dataset.ovShift, to: emp + '|' + next, from: donor.dataset.ovCell };
    }
    return null;`);
}


// ───────── G429 ─────────
const HOL7 = [
  { id: "new_year", name: "New Year's Day", kind: "fixed", month: 1, day: 1 },
  { id: "memorial", name: "Memorial Day", kind: "nth_weekday", month: 5, weekday: 1, n: -1 },
  { id: "independence", name: "Independence Day", kind: "fixed", month: 7, day: 4 },
  { id: "labor", name: "Labor Day", kind: "nth_weekday", month: 9, weekday: 1, n: 1 },
  { id: "thanksgiving", name: "Thanksgiving Day", kind: "nth_weekday", month: 11, weekday: 4, n: 4 },
  { id: "family_day", name: "Family Day", kind: "after", of: "thanksgiving", days: 1 },
  { id: "christmas", name: "Christmas", kind: "fixed", month: 12, day: 25 },
];
const bal = (available, pending = 0) => ({
  eligible: true, comp_leave_kind: "holidy", earned: available + pending, used: 0, pending, available,
  earned_items: [{ date: "2026-11-26", name: "Thanksgiving Day", reason: "upcoming" }],
});
const D = (date, name, actual = date) => ({ date, name, actual_date: actual, moved: actual !== date });
// 后端算好的日子（GET 的 dates，今年 + 明年）；页面只显示这一份，不自己算。
const DATES = {
  2026: [D("2026-01-01", "New Year's Day"), D("2026-05-25", "Memorial Day"), D("2026-07-03", "Independence Day", "2026-07-04"), D("2026-09-07", "Labor Day"),
    D("2026-11-26", "Thanksgiving Day"), D("2026-11-27", "Family Day"), D("2026-12-25", "Christmas")],
  2027: [D("2027-01-01", "New Year's Day"), D("2027-05-31", "Memorial Day"), D("2027-07-05", "Independence Day", "2027-07-04"), D("2027-09-06", "Labor Day"),
    D("2027-11-25", "Thanksgiving Day"), D("2027-11-26", "Family Day"), D("2027-12-24", "Christmas", "2027-12-25")],
};
function holCtl(sections = []) {
  return {
    dates: JSON.parse(JSON.stringify(DATES)),
    doc: { version: 1, sections, observed: true, comp_leave_kind: null, count_from: null, holidays: HOL7 },
    days: [
      { date: "2026-11-26", name: "Thanksgiving Day", actual_date: "2026-11-26" },
      { date: "2026-11-27", name: "Family Day", actual_date: "2026-11-27" },
    ],
    balance: { 3: bal(1, 1), 5: bal(0) },
    request: {
      id: 91, employee_id: 3, user_id: 103, employee_name: "ZZ Test Nadia", date_from: "2026-12-08", date_to: "2026-12-08",
      kind: "holidy", kind_label: "Holidy", start_time: null, end_time: null, note: null, status: "pending",
      created_at: "2026-11-24T16:00:00Z", decided_by: null, decided_by_name: null, decided_at: null, decision_note: null,
      route: "super_admin", approver_names: ["ZZ Test"], can_decide: true, shifts: [], blocked: false, team_names: [],
    },
  };
}
const ADMIN = `${PAGE}&section=admin_office`;
const RES = `${PAGE}&section=reservation_team`;
const G411 = { on: true, sectionOf: { 3: "admin_office", 5: "admin_office" } };
async function openHolRules() {
  await openRules().catch(async () => {
    // Admin 组可能没有规则行：只等弹框。
    await waitFor("document.querySelector('[data-rules-view]')", 10000);
  });
  return waitFor("document.querySelector('[data-company-holidays]') || document.querySelector('[data-rules-view]')", 8000);
}
async function closeDialogs() {
  await evaluate(`document.querySelectorAll('[role=dialog] button[aria-label="Close"]').forEach((b) => b.click()); return 1;`);
  await sleep(300);
}

async function run() {
  await cdp("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => { const R = Date; const delta = ${FAKE_NOW} - R.now();
      class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + delta); } static now() { return R.now() + delta; } }
      globalThis.Date = D; })();`,
  });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `window.__scheduleNoAutoRoll = true;` });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.removeItem('schedule.section'); } catch {}` });
  await ctl({ reset: true, viewer: "editor", canPublish: true, canManageLeaveTypes: true, g411: G411, hol: holCtl([]) });
  if (!(await openOverview(ADMIN))) skipAll = true;

  await maybe("关着（没存过）：Admin 周视图没有假日标记；Rules 里有 Company holidays，开关关、7 个假日列出来（后端 dates 的日子，周六 7/4 ⇒ Fri Jul 3 (moved)）、年份只有后端给的 2026 / 2027、Save 灰", async () => {
    const marks = await evaluate(`return document.querySelectorAll('[data-ov-holiday]').length;`);
    await openHolRules();
    const ok = await waitFor("document.querySelector('[data-company-holidays]')", 8000);
    const m = await evaluate(`const b = document.querySelector('[data-company-holidays]'); return {
      sw: b.querySelector('[data-holidays-switch]').getAttribute('aria-checked'),
      rows: b.querySelectorAll('[data-holiday-row]').length,
      save: b.querySelector('[data-holidays-save]')?.disabled,
      thanks: b.querySelector('[data-holiday-row="thanksgiving"]')?.textContent,
      ind: b.querySelector('[data-holiday-row="independence"]')?.textContent,
      years: [...b.querySelector('[data-holidays-year]').options].map((o) => o.value) };`);
    check("关着（没存过）：Admin 周视图没有假日标记；Rules 里有 Company holidays，开关关、7 个假日列出来（后端 dates 的日子，周六 7/4 ⇒ Fri Jul 3 (moved)）、年份只有后端给的 2026 / 2027、Save 灰",
      marks === 0 && ok && m.sw === "false" && m.rows === 7 && m.save === true && /Thu Nov 26/.test(m.thanks || "") && /Sat Jul 4Fri Jul 3 \(moved\)/.test(m.ind || "") && m.years.join(",") === "2026,2027", JSON.stringify({ marks, ok, m }));
  });

  await maybe("先选后存：开开关 + Add a day 只暂存（没有 PUT），新的那行写「Dates update after you save.」，出「Not saved yet.」、Save 亮；Add 键灰绿", async () => {
    const from = (await mockLog()).length;
    await evaluate(`document.querySelector('[data-holidays-switch]').click(); return 1;`);
    await sleep(200);
    await evaluate(`$setValue(document.querySelector('[data-holiday-add-name]'), 'ZZ Test day off'); $setValue(document.querySelector('[data-holiday-add-date]'), '2026-12-24'); return 1;`);
    await sleep(200);
    await evaluate(`document.querySelector('[data-holiday-add]').click(); return 1;`);
    await sleep(300);
    const m = await evaluate(`const b = document.querySelector('[data-company-holidays]'); return {
      msg: b.querySelector('[data-holidays-msg]')?.textContent, save: b.querySelector('[data-holidays-save]').disabled,
      added: [...b.querySelectorAll('[data-holiday-row]')].some((r) => /ZZ Test day off/.test(r.textContent) && r.querySelector('[data-holiday-unsaved]')?.textContent === 'Dates update after you save.'),
      addBg: getComputedStyle(b.querySelector('[data-holiday-add]')).backgroundColor };`);
    const puts = (await writes(from)).filter((l) => /holidays/.test(l.path));
    check("先选后存：开开关 + Add a day 只暂存（没有 PUT），新的那行写「Dates update after you save.」，出「Not saved yet.」、Save 亮；Add 键灰绿",
      m.msg === "Not saved yet." && m.save === false && m.added && puts.length === 0 && m.addBg === "rgb(107, 142, 116)", JSON.stringify({ m, puts }));
  });

  await maybe("有没存的改动时关 Rules：先问（Close without saving?），弹框不关；Keep editing 回去", async () => {
    await evaluate(`document.querySelector('#ov-rules').closest('[role=dialog]').querySelector('button[aria-label="Close"]').click(); return 1;`);
    const ask = await waitFor("document.querySelector('[data-holidays-ask-close]')", 3000);
    const still = await evaluate(`return !!document.querySelector('[data-company-holidays]');`);
    await evaluate(`[...document.querySelectorAll('[data-holidays-ask-close] button')].find((b) => b.textContent.trim() === 'Keep editing').click(); return 1;`);
    await sleep(200);
    check("有没存的改动时关 Rules：先问（Close without saving?），弹框不关；Keep editing 回去", ask && still, JSON.stringify({ ask, still }));
  });

  await maybe("Save：PUT 整份（sections 含 admin_office、多了临时那天、observed 照带 true），存完临时那天有后端给的日子；绿字 Saved.", async () => {
    const from = (await mockLog()).length;
    await evaluate(`document.querySelector('[data-holidays-save]').click(); return 1;`);
    const ok = await waitFor(`document.querySelector('[data-holidays-msg]')?.textContent === 'Saved.'`, 8000);
    const put = (await writes(from)).find((l) => l.method === "PUT" && /\/api\/settings\/schedule\/holidays$/.test(l.path));
    const color = await evaluate(`return getComputedStyle(document.querySelector('[data-holidays-msg]')).color;`);
    const b = put?.body || {};
    const row = await evaluate(`return [...document.querySelectorAll('[data-holiday-row]')].find((r) => /ZZ Test day off/.test(r.textContent))?.textContent || '';`);
    check("Save：PUT 整份（sections 含 admin_office、多了临时那天、observed 照带 true），存完临时那天有后端给的日子；绿字 Saved.",
      ok && (b.sections || []).includes("admin_office") && (b.holidays || []).some((h) => h.kind === "date" && h.date === "2026-12-24") && b.observed === true && color === "rgb(21, 128, 61)" && /Thu Dec 24/.test(row) && !/Dates update/.test(row),
      JSON.stringify({ ok, body: b, color, row }));
  });

  await maybe("年份换 2027（后端 dates）：Independence Day 周日 ⇒ Mon Jul 5 (moved)；Christmas 周六 ⇒ Fri Dec 24 (moved)；2026 临时那天不在 2027 列", async () => {
    await evaluate(`const y = document.querySelector('[data-holidays-year]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(y, '2027'); y.dispatchEvent(new Event('change', { bubbles: true })); return 1;`);
    await sleep(300);
    const m = await evaluate(`const t = (id) => document.querySelector('[data-holiday-row="' + id + '"]')?.textContent || ''; return { ind: t('independence'), xmas: t('christmas'), extra: [...document.querySelectorAll('[data-holiday-row]')].some((r) => /ZZ Test day off/.test(r.textContent)) };`);
    check("年份换 2027（后端 dates）：Independence Day 周日 ⇒ Mon Jul 5 (moved)；Christmas 周六 ⇒ Fri Dec 24 (moved)；2026 临时那天不在 2027 列",
      /Mon Jul 5 \(moved\)/.test(m.ind) && /Fri Dec 24 \(moved\)/.test(m.xmas) && !m.extra, JSON.stringify(m));
  });

  await maybe("打开以后：Comp days 表按人列出（Earned / Used / Waiting / Left / Earned on），没有任何过期字样", async () => {
    const ok = await waitFor("document.querySelector('[data-comp-days] [data-comp-row]')", 8000);
    const m = await evaluate(`const t = document.querySelector('[data-comp-days]').textContent; return { rows: document.querySelectorAll('[data-comp-row]').length, t, all: document.querySelector('[data-company-holidays]').textContent };`);
    check("打开以后：Comp days 表按人列出（Earned / Used / Waiting / Left / Earned on），没有任何过期字样",
      ok && m.rows === 2 && /Thanksgiving Day \(upcoming\)/.test(m.t) && !/expire|expir/i.test(m.all), JSON.stringify({ ok, rows: m.rows }));
  });

  await maybe("周视图：Thu 11/26、Fri 11/27 日期下玫瑰色假日名 + 整列淡玫瑰底", async () => {
    await closeDialogs();
    const ok = await waitFor("document.querySelector('[data-ov-holiday=\"2026-11-26\"]')", 10000);
    const m = await evaluate(`const h = document.querySelector('[data-ov-holiday="2026-11-26"]'); return { t: h.textContent, c: getComputedStyle(h).color, bg: getComputedStyle(h.closest('[data-ov-day]')).backgroundColor, fam: document.querySelector('[data-ov-holiday="2026-11-27"]')?.textContent };`);
    check("周视图：Thu 11/26、Fri 11/27 日期下玫瑰色假日名 + 整列淡玫瑰底",
      ok && m.t === "Thanksgiving Day" && m.fam === "Family Day" && m.c === "rgb(190, 18, 60)" && m.bg === "rgb(255, 241, 242)", JSON.stringify({ ok, m }));
  });

  await maybe("待批请假大块：调休申请卡片「· 2 comp days left」（批之前还剩几天）", async () => {
    await waitFor(`[...document.querySelectorAll('${SEL.leaveReqs} [data-ov-leave-card]')].some((c) => /Holidy/.test(c.textContent))`, 8000);
    const t = await evaluate(`const c = [...document.querySelectorAll('${SEL.leaveReqs} [data-ov-leave-card]')].find((x) => /Holidy/.test(x.textContent)); return c ? c.textContent : '';`);
    check("待批请假大块：调休申请卡片「· 2 comp days left」（批之前还剩几天）", /ZZ Test Nadia/.test(t) && /Holidy/.test(t) && /· 2 comp days left/.test(t), t);
  });

  await maybe("审批框：余额一行、Hours 灰掉；改成 3 天 ⇒ 红框超额、Approve 灰", async () => {
    await evaluate(`[...document.querySelectorAll('${SEL.leaveReqs} [data-ov-leave-card]')].find((c) => /Holidy/.test(c.textContent)).querySelector('[data-ov-leave-open]').click(); return 1;`);
    const ok = await waitFor("document.querySelector('[data-comp-balance]')", 8000);
    const m1 = await evaluate(`const d = document.querySelector('[data-comp-balance]').closest('[role=dialog]'); return { line: document.querySelector('[data-comp-balance]').textContent, hours: d.querySelector('[data-leave-hours-label] input').disabled, approve: d.querySelector('[data-leave-approve]').disabled };`);
    await evaluate(`const d = document.querySelector('[data-comp-balance]').closest('[role=dialog]'); const ins = [...d.querySelectorAll('input[type=date]')]; $setValue(ins[ins.length - 1], '2026-12-10'); return 1;`);
    await sleep(500);
    const m2 = await evaluate(`const d = document.querySelector('[data-comp-balance]').closest('[role=dialog]'); return { line: document.querySelector('[data-comp-balance]').textContent, err: d.querySelector('[data-dialog-error]')?.textContent || '', approve: d.querySelector('[data-leave-approve]').disabled };`);
    check("审批框：余额一行、Hours 灰掉；改成 3 天 ⇒ 红框超额、Approve 灰",
      ok && /this request 1 day ⇒ 1 left/.test(m1.line) && m1.hours && /⇒ -1 left/.test(m2.line) && /has 2 comp days left, and this request is 3 days/.test(m2.err) && m2.approve === true,
      JSON.stringify({ ok, m1, m2 }));
    await closeDialogs();
  });

  await maybe("主管录假（Anita 0 天）：选 Holidy ⇒ 余额一行、红框、Add 灰；Type 列表里有 Holidy", async () => {
    const cell = await evaluate(`const c = [...document.querySelectorAll('[data-ov-cell^="5|"]')].find((x) => x.dataset.ovCell.split('|')[1] >= '2026-12-06' && !x.querySelector('[data-ov-shift],[data-ov-leave],[data-ov-pending]')); if (!c) return null; c.click(); return c.dataset.ovCell;`);
    if (!cell) throw new Error("no empty Anita cell");
    if (await waitFor("document.querySelector('[data-ov-to-leave]')", 4000)) await evaluate(`document.querySelector('[data-ov-to-leave]').click(); return 1;`);
    const ok = await waitFor("document.querySelector('[data-add-leave]')", 6000);
    const opts = await evaluate(`const s = document.querySelector('[data-add-leave]').closest('[role=dialog]').querySelector('select'); return [...s.options].map((o) => o.value);`);
    await evaluate(`const s = document.querySelector('[data-add-leave]').closest('[role=dialog]').querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'holidy'); s.dispatchEvent(new Event('change', { bubbles: true })); return 1;`);
    await waitFor("document.querySelector('[data-comp-balance]')", 6000);
    const m = await evaluate(`const d = document.querySelector('[data-add-leave]').closest('[role=dialog]'); return { line: d.querySelector('[data-comp-balance]')?.textContent, err: d.querySelector('[data-dialog-error]')?.textContent || '', add: d.querySelector('[data-add-leave]').disabled, hours: d.querySelector('[data-leave-hours-label] input').disabled };`);
    check("主管录假（Anita 0 天）：选 Holidy ⇒ 余额一行、红框、Add 灰；Type 列表里有 Holidy",
      ok && opts.includes("holidy") && /⇒ -1 left/.test(m.line || "") && /ZZ Test Anita has 0 comp days left/.test(m.err) && m.add === true && m.hours === true, JSON.stringify({ cell, ok, opts, m }));
    await closeDialogs();
  });

  await maybe("How to use：Admin 组有 Company holidays 几句（含 7 天前申请），没有过期字样", async () => {
    const t = await evaluate(`return document.querySelector('${SEL.howTo}')?.textContent || '';`);
    check("How to use：Admin 组有 Company holidays 几句（含 7 天前申请），没有过期字样", /Company holidays: Super Admin turns them on/.test(t) && /at least 7 days ahead/.test(t) && !/expire/i.test(t), t.slice(0, 200));
  });

  await maybe("只读（没有 Settings: Schedule）：灰字「Only Super Admin can change company holidays.」，没有 Save / Add，开关不能点", async () => {
    await ctl({ canManageLeaveTypes: false });
    if (!(await openOverview(ADMIN))) throw new Error("overview did not open");
    await openHolRules();
    const ok = await waitFor("document.querySelector('[data-company-holidays]')", 8000);
    const m = await evaluate(`const b = document.querySelector('[data-company-holidays]'); return { ro: b.querySelector('[data-holidays-readonly]')?.textContent, save: !!b.querySelector('[data-holidays-save]'), add: !!b.querySelector('[data-holiday-add]'), sw: b.querySelector('[data-holidays-switch]').disabled };`);
    check("只读（没有 Settings: Schedule）：灰字「Only Super Admin can change company holidays.」，没有 Save / Add，开关不能点",
      ok && m.ro === "Only Super Admin can change company holidays." && !m.save && !m.add && m.sw, JSON.stringify({ ok, m }));
    await closeDialogs();
    await ctl({ canManageLeaveTypes: true });
  });

  await maybe("Reservation Team：Rules 没有 Company holidays、周视图没有假日、请假框 Type 没有 Holidy、How to use 没有假日句", async () => {
    if (!(await openOverview(RES))) throw new Error("overview did not open");
    await sleep(800);
    const marks = await evaluate(`return document.querySelectorAll('[data-ov-holiday]').length;`);
    const how = await evaluate(`return /Company holidays/.test(document.querySelector('${SEL.howTo}')?.textContent || '');`);
    await openHolRules();
    const panel = await evaluate(`return !!document.querySelector('[data-company-holidays]');`);
    await closeDialogs();
    // 大块列所有组的：点这一组自己的第一条（别的组的会换组）。
    await evaluate(`[...document.querySelectorAll('${SEL.leaveReqs} [data-ov-leave-card]:not([data-ov-leave-other])')][0]?.querySelector('[data-ov-leave-open]').click(); return 1;`);
    const ok = await waitFor("document.querySelector('[data-leave-approve]')", 8000);
    const opts = ok ? await evaluate(`return [...document.querySelector('[data-leave-approve]').closest('[role=dialog]').querySelector('select').options].map((o) => o.value);`) : [];
    check("Reservation Team：Rules 没有 Company holidays、周视图没有假日、请假框 Type 没有 Holidy、How to use 没有假日句",
      marks === 0 && !how && !panel && ok && !opts.includes("holidy") && opts.length > 0, JSON.stringify({ marks, how, panel, ok, opts }));
    await closeDialogs();
  });

  await maybe("老后端（没有假日接口 / 回包没 holidays）：Admin 照常打开，没有假日块、没有标记", async () => {
    await ctl({ hol: null });
    if (!(await openOverview(ADMIN))) throw new Error("overview did not open");
    await sleep(800);
    const marks = await evaluate(`return document.querySelectorAll('[data-ov-holiday]').length;`);
    await openHolRules();
    const panel = await evaluate(`return !!document.querySelector('[data-company-holidays]');`);
    check("老后端（没有假日接口 / 回包没 holidays）：Admin 照常打开，没有假日块、没有标记", marks === 0 && !panel, JSON.stringify({ marks, panel }));
    await closeDialogs();
  });

  await maybe("手机 390：Rules 里 Company holidays 说明收进「i」、整页不左右晃", async () => {
    await ctl({ hol: holCtl(["admin_office"]) });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    if (!(await openOverview(ADMIN))) throw new Error("overview did not open");
    await openHolRules();
    const ok = await waitFor("document.querySelector('[data-company-holidays]')", 8000);
    const m = await evaluate(`const b = document.querySelector('[data-company-holidays]'); const p = b.querySelector('h3 + p'); return { hidden: p ? getComputedStyle(p).display === 'none' : null, w: document.documentElement.scrollWidth, iw: innerWidth, panelW: b.getBoundingClientRect().width };`);
    check("手机 390：Rules 里 Company holidays 说明收进「i」、整页不左右晃", ok && m.hidden === true && m.w <= m.iw + 1, JSON.stringify({ ok, m }));
    await cdp("Emulation.clearDeviceMetricsOverride");
  });

  // 12-10 Annie「staff schedule里还是看不到holidy的显示」「我正在排班，现在是preview」：Auto-fill 弹窗的 Leave 表和预览周表也要标假日
  // （G429 只标了周视图 / 总览 / My schedule）。数据 = 弹窗自己读的 GET weeks/{w} 顶层 holidays。
  /** 打开 Auto-fill，走到 Leave 表（stage = "leave"）或预览（"preview"），返回弹窗选择器。 */
  const AF = "[...document.querySelectorAll('.fixed.inset-0')].find((d) => /Auto-fill|Preview/.test(d.textContent))";
  const openAutoFill = async (stage) => {
    await evaluate("document.querySelector('[data-ov-autofill]').click(); return 1;");
    await waitFor(`${AF} && [...${AF}.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Preview')`, 15000);
    await evaluate(`[...${AF}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Preview').click(); return 1;`);
    if (!(await waitFor(`${AF}?.querySelector('[data-autofill-leave-grid]')`, 20000))) throw new Error("Leave step did not show");
    if (stage === "leave") return;
    for (let i = 0; i < 4; i++) {
      if (await waitFor(`${AF}?.querySelector('[data-autofill-week]')`, 1500)) return;
      await evaluate(`const bs = [...${AF}.querySelectorAll('button')].filter((b) => !b.disabled); (bs.find((b) => /^Continue/.test(b.textContent.trim())) || bs.find((b) => b.textContent.trim() === 'Preview'))?.click(); return 1;`);
      await waitFor(`${AF}?.querySelector('[data-autofill-week], [data-autofill-existing]')`, 20000);
    }
    if (!(await waitFor(`${AF}?.querySelector('[data-autofill-week]')`, 5000))) throw new Error("preview did not show");
  };
  const closeAutoFill = async () => {
    await evaluate(`[...(${AF}?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Cancel' || b.textContent.trim() === 'Back')?.click(); return 1;`);
    await sleep(300);
    await evaluate(`[...(${AF}?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Cancel' || b.textContent.trim() === 'Close' || b.getAttribute('aria-label') === 'Close')?.click(); return 1;`);
    await waitFor(`!(${AF})`, 5000);
  };
  const markOf = (scope, date) =>
    `const el = ${scope}?.querySelector('[data-autofill-holiday="${date}"]'); const r = document.createElement('div'); r.className = 'text-rose-300 bg-rose-500/[.12]'; document.body.append(r); const ref = getComputedStyle(r); const want = { c: ref.color, bg: ref.backgroundColor }; r.remove(); return el ? { t: el.textContent, c: getComputedStyle(el).color === want.c, bg: getComputedStyle(el.parentElement).backgroundColor === want.bg, want } : null;`;

  // 12-10：Admin 组给一套能排的设置（Mon–Fri 上班、一种班 Office、每周刚好 5 天、Nadia 固定 Mon–Fri、Office 每天至少 1 人），
  // 这样「别的日子照排、假日那两天空着」看得出来（原来 Admin 7 天全 Off、没班次类型，什么都排不出）。
  const ADMIN_FILL = {
    same: false,
    days: Array.from({ length: 7 }, (_, wd) => ({ start_time: "09:00", end_time: "17:00", off: wd >= 5 })),
    shift_types: [{ key: "s2_office", label: "Office", sort_order: 1, is_active: true, default_start_time: "09:00", default_end_time: "17:00", color: "grey" }],
    rules: { version: 1, updated_at: null, updated_by: null, rules: [
      { id: "a1", type: "days_per_week", enabled: true, params: { mode: "exactly", n: 5 } },
      { id: "a2", type: "fixed_shift", enabled: true, params: { employee_id: 3, shift_type: "s2_office", days: [1, 2, 3, 4, 5] } },
      { id: "a3", type: "coverage", enabled: true, params: { shift_type: "s2_office", min: 1 } },
    ] },
  };
  await maybe("Auto-fill（Admin）：Leave 表 Thu 11/26、Fri 11/27 日期下玫瑰红假日名 + 淡红底（同周视图）", async () => {
    await ctl({ hol: holCtl(["admin_office"]), g411: { admin: JSON.parse(JSON.stringify(ADMIN_FILL)) } });
    if (!(await openOverview(ADMIN))) throw new Error("overview did not open");
    await openAutoFill("leave");
    const grid = `${AF}.querySelector('[data-autofill-leave-grid]')`;
    const a = await evaluate(markOf(grid, "2026-11-26"));
    const b = await evaluate(markOf(grid, "2026-11-27"));
    const n = await evaluate(`return ${grid}.querySelectorAll('[data-autofill-holiday]').length;`);
    check("Auto-fill（Admin）：Leave 表 Thu 11/26、Fri 11/27 日期下玫瑰红假日名 + 淡红底（同周视图）",
      a?.t === "Thanksgiving Day" && b?.t === "Family Day" && a.c && a.bg && b.c && b.bg && n === 2,
      JSON.stringify({ a, b, n }));
  });

  // 12-10 Auto-fill 跳过公司假日（preview https://claude.ai/artifact/AUCKZVMdktVaMTDnqJy3qZ ，Annie「假日跳过动手」）。
  await maybe("12-10 Leave 那一步：假日那几格写假日名、不能点（不是按钮）；说明下多一行红字", async () => {
    const m = await evaluate(`const g = ${AF}.querySelector('[data-autofill-leave-grid]');
      const hol = (d) => [...g.querySelectorAll('[data-holiday-cell="' + d + '"]')];
      const rows = g.querySelectorAll('[data-leave-cell$="|2026-11-25"], [data-leave-saved$="|2026-11-25"]').length;
      return { rows, n26: hol('2026-11-26').length, n27: hol('2026-11-27').length, t: hol('2026-11-26')[0]?.textContent,
        inBtn: [...hol('2026-11-26'), ...hol('2026-11-27')].some((c) => c.closest('button')),
        clickable: g.querySelectorAll('[data-leave-cell$="|2026-11-26"], [data-leave-cell$="|2026-11-27"]').length,
        note: ${AF}.querySelector('[data-autofill-leave-holiday-note]')?.textContent.replace(/\\s+/g, ' ').trim() };`);
    check("12-10 Leave 那一步：假日那几格写假日名、不能点（不是按钮）；说明下多一行红字",
      m.rows > 0 && m.n26 === m.rows && m.n27 === m.rows && m.t === "Thanksgiving Day" && !m.inBtn && m.clickable === 0 &&
        m.note === "Company holidays are shown in red. Nobody is scheduled on them, so there is no need to mark leave.",
      JSON.stringify(m));
  });

  await maybe("Auto-fill（Admin）：预览周表 Nov 22 – Nov 28 的 11/26、11/27 列有假日名 + 淡红底，别的列没有", async () => {
    await openAutoFill("preview").catch(async (e) => {
      // 上一项停在 Leave 表：直接往下点。
      if (!(await evaluate(`return !!${AF}`))) throw e;
    });
    for (let i = 0; i < 4 && !(await evaluate(`return !!${AF}?.querySelector('[data-autofill-week]');`)); i++) {
      await evaluate(`const bs = [...${AF}.querySelectorAll('button')].filter((b) => !b.disabled); (bs.find((b) => /^Continue/.test(b.textContent.trim())) || bs.find((b) => b.textContent.trim() === 'Preview'))?.click(); return 1;`);
      await waitFor(`${AF}?.querySelector('[data-autofill-week], [data-autofill-existing]')`, 20000);
    }
    const wk = `${AF}?.querySelector('[data-autofill-week="2026-11-22"]')`;
    const a = await evaluate(markOf(wk, "2026-11-26"));
    const b = await evaluate(markOf(wk, "2026-11-27"));
    const all = await evaluate(`return [...${AF}.querySelectorAll('[data-autofill-week] [data-autofill-holiday]')].map((e) => e.dataset.autofillHoliday);`);
    check("Auto-fill（Admin）：预览周表 Nov 22 – Nov 28 的 11/26、11/27 列有假日名 + 淡红底，别的列没有",
      a?.t === "Thanksgiving Day" && b?.t === "Family Day" && a.c && a.bg && b.c && b.bg && all.length === 2,
      JSON.stringify({ a, b, all }));
  });

  await maybe("12-10 预览（照 Rules 排）：11/26、11/27 谁都没排新班，空格写假日名（不写 Off）；黄 / 绿框下一行红字；不报这两天的 Coverage", async () => {
    const m = await evaluate(`const wk = ${AF}.querySelector('[data-autofill-week="2026-11-22"]');
      const col = (d) => [...wk.querySelectorAll('[data-autofill-cell$="|' + d + '"]')];
      const summary = (d) => col(d).map((c) => c.querySelector('[data-holiday-cell]') ? 'H' : c.querySelector('[data-off]') ? 'Off' : c.querySelector('[data-autofill-leave]') ? 'L' : 'S');
      const other = col('2026-11-24').filter((c) => !c.querySelector('[data-holiday-cell]') && !c.querySelector('[data-off]')).length;
      const prob = ${AF}.querySelector('[data-autofill-problems]')?.textContent || '';
      return { d26: summary('2026-11-26'), d27: summary('2026-11-27'), other, t: col('2026-11-27')[0]?.querySelector('[data-holiday-cell]')?.textContent,
        note: ${AF}.querySelector('[data-autofill-holiday-note]')?.textContent.replace(/\\s+/g, ' ').trim(),
        probHol: /2026-11-2[67]|Nov 2[67]|Thu Open|Thu Close|Fri Open|Fri Close/.test(prob), prob: prob.slice(0, 300) };`);
    // 固定班 Nadia（3）Mon–Fri：Mon–Wed 照排，Thu / Fri 让路；exactly 5 ⇒ 3 天 + 2 个假日，不报「exactly」。
    const nadia = await evaluate(`const wk = ${AF}.querySelector('[data-autofill-week="2026-11-22"]'); return ['23','24','25','26','27'].map((d) => { const c = wk.querySelector('[data-autofill-cell="3|2026-11-' + d + '"]'); return c?.querySelector('[data-holiday-cell]') ? 'H' : /Office/.test(c?.textContent || '') ? 'O' : '-'; }).join('');`);
    check("12-10 预览（照 Rules 排）：11/26、11/27 谁都没排新班，空格写假日名（不写 Off）；黄 / 绿框下一行红字；不报这两天的 Coverage；固定班 Nadia Mon–Wed 照排、Thu / Fri 让路，不报 exactly",
      m.d26.length > 0 && m.d26.every((x) => x === "H") && m.d27.every((x) => x === "H") && m.t === "Family Day" && m.other > 0 &&
        m.note === "Company holidays are left empty: everyone in this group is off that day." && !m.probHol && !/exactly|Office has|Office needs/.test(m.prob) && nadia === "OOOHH",
      JSON.stringify({ m, nadia }));
    await closeAutoFill();
  });

  await maybe("12-10 预览（Copy a base week, 基础周 11/15 那周，排 11/22 那周）：11/26、11/27 不照抄、写假日名、没有琥珀框", async () => {
    await closeAutoFill();
    await evaluate("document.querySelector('[data-ov-autofill]').click(); return 1;");
    await waitFor(`${AF} && [...${AF}.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Preview')`, 15000);
    await evaluate(`[...${AF}.querySelectorAll('button')].find((b) => /^Copy a base week/.test(b.textContent.trim())).click(); return 1;`);
    await waitFor(`${AF}?.querySelector('[data-base-start]')`, 5000);
    await evaluate(`return $sel(${AF}.querySelector('[data-base-week]'), '2026-11-15');`);
    await evaluate(`return $sel(${AF}.querySelector('[data-base-start]'), '2026-11-22');`);
    await sleep(200);
    await evaluate(`[...${AF}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Preview').click(); return 1;`);
    if (!(await waitFor(`${AF}?.querySelector('[data-autofill-leave-grid]')`, 20000))) throw new Error("Leave step did not show");
    await evaluate(`[...${AF}.querySelectorAll('button')].find((b) => /^Continue/.test(b.textContent.trim())).click(); return 1;`);
    if (!(await waitFor(`${AF}?.querySelector('[data-autofill-week="2026-11-22"]')`, 20000))) throw new Error("preview did not show");
    const m = await evaluate(`const wk = ${AF}.querySelector('[data-autofill-week="2026-11-22"]');
      const col = (d) => [...wk.querySelectorAll('[data-autofill-cell$="|' + d + '"]')];
      return { base: !!${AF}.querySelector('[data-autofill-base-note]'),
        // 这一周已有的草稿班（总览上已经有的）按基础周排时照留（只填空格）：记 K；其余必须是假日名 H；带 ! = 有琥珀框。
        hol: [...col('2026-11-26'), ...col('2026-11-27')].map((c) => (c.querySelector('[data-holiday-cell]') ? 'H' : document.querySelector('[data-ov-cell="' + c.dataset.autofillCell + '"] [data-ov-shift]') ? 'K' : 'X') + (c.dataset.changed ? '!' : '')),
        framedElsewhere: wk.querySelectorAll('[data-changed]').length,
        filled: col('2026-11-24').filter((c) => !c.querySelector('[data-holiday-cell]') && !c.querySelector('[data-off]')).length };`);
    check("12-10 预览（Copy a base week, 基础周 11/15 那周，排 11/22 那周）：11/26、11/27 不照抄、写假日名、没有琥珀框",
      m.base && m.hol.length > 0 && m.hol.every((x) => x === "H" || x === "K") && m.hol.includes("H") && m.filled > 0, JSON.stringify(m));
    await closeAutoFill();
  });

  await maybe("12-10 总览周视图（week-block）：11/26 没班、没请假的人那格写 Thanksgiving Day（淡红底玫瑰红字），不写 Off", async () => {
    await closeAutoFill();
    const m = await evaluate(`const cells = [...document.querySelectorAll('[data-ov-week="2026-11-22"] [data-ov-cell$="|2026-11-26"]')].filter((c) => !c.dataset.ovCell.startsWith('null|'));
      const kinds = cells.map((c) => c.querySelector('[data-ov-holiday-cell]') ? 'H' : c.querySelector('[data-ov-shift], [data-ov-leave], [data-ov-pending]') ? 'S' : /\\bOff\\b/.test(c.textContent) ? 'Off' : '?');
      const h = document.querySelector('[data-ov-holiday-cell="2026-11-26"]');
      const offOther = [...document.querySelectorAll('[data-ov-week="2026-11-22"] [data-ov-cell$="|2026-11-25"]')].some((c) => /\\bOff\\b/.test(c.textContent));
      return { kinds, t: h?.textContent, c: h ? getComputedStyle(h).color : null, bg: h ? getComputedStyle(h).backgroundColor : null, offOther };`);
    check("12-10 总览周视图（week-block）：11/26 没班、没请假的人那格写 Thanksgiving Day（淡红底玫瑰红字），不写 Off",
      m.kinds.includes("H") && !m.kinds.includes("Off") && !m.kinds.includes("?") && m.t === "Thanksgiving Day" && m.c === "rgb(190, 18, 60)" && m.bg === "rgb(255, 228, 230)",
      JSON.stringify(m));
  });

  await maybe("12-10 How to use（Admin）：多一句「Auto-fill leaves company holidays empty…earns a comp day.」", async () => {
    const t = await evaluate(`return document.querySelector('${SEL.howTo}')?.textContent || '';`);
    check("12-10 How to use（Admin）：多一句「Auto-fill leaves company holidays empty…earns a comp day.」",
      t.includes("Auto-fill leaves company holidays empty: staff are off that day, and the holiday counts as one of their days that week. A shift you add on a holiday by hand stays, and earns a comp day."), t.slice(0, 120));
  });

  await maybe("Auto-fill（Reservation Team，holidays []）：Leave 表和预览都没有假日标记", async () => {
    // 12-10：给 Reservation 一条 exactly 5，看 11/26 照排（Reservation 不用公司假日，跟原来一样）。
    await ctl({ rules: [{ id: "r5", type: "days_per_week", enabled: true, params: { mode: "exactly", n: 5 } }] });
    if (!(await openOverview(RES))) throw new Error("overview did not open");
    await openAutoFill("preview");
    const n = await evaluate(`return ${AF}.querySelectorAll('[data-autofill-holiday], [data-holiday-cell], [data-autofill-holiday-note]').length;`);
    const weeks = await evaluate(`return ${AF}.querySelectorAll('[data-autofill-week]').length;`);
    // 12-10：Reservation 照旧——11/26 照排（有人有班）。
    const filled26 = await evaluate(`return [...${AF}.querySelectorAll('[data-autofill-week="2026-11-22"] [data-autofill-cell$="|2026-11-26"]')].filter((c) => !c.querySelector('[data-off]') && !c.querySelector('[data-autofill-leave]')).length;`);
    check("Auto-fill（Reservation Team，holidays []）：Leave 表和预览都没有假日标记；12/10 起照旧 11/26 照排", n === 0 && weeks > 0 && filled26 > 0, JSON.stringify({ n, weeks, filled26 }));
    await closeAutoFill();
  });
  await ctl({ reset: true, hol: null });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
