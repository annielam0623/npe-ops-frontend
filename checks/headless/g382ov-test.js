// 用 Chrome DevTools 协议驱动 headless Chrome，检查 G382 HR 排班总览（Settings › HR › Schedule）。
// 前提：g382ov-mock 在 MOCK_PORT，next dev 在 APP_PORT（run-all.js 自动起）。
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
  leaveReqs: "[data-ov-leave-block]", // 待批请假大块（2026-12-20 leave-prominent：原来白卡片里的 Leave requests 黄条搬到卡片上方）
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

async function run() {
  // 「现在」固定成 2026-11-25（mock 的 today），偏移着走，计时器照常。
  await cdp("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => { const R = Date; const delta = ${FAKE_NOW} - R.now();
      class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + delta); } static now() { return R.now() + delta; } }
      globalThis.Date = D; })();`,
  });
  // G398 打开就往下排：老的检查（没建的周等）照旧不排；网址带 roll=1 的才排（G398 那一段）。
  await cdp("Page.addScriptToEvaluateOnNewDocument", {
    source: `if (!/[?&]roll=1/.test(location.search)) window.__scheduleNoAutoRoll = true;`,
  });
  await ctl({ reset: true, viewer: "editor", canPublish: true });
  if (!(await openOverview())) skipAll = true;

  // ── 版面 ──
  await maybe("4 周 = 4 块往下排，每块 7 列，从本周开始（Nov 22 – Dec 19；Annie 2026-12-03「最上面一张卡显示的应该是本周的」）", async () => {
    const m = await evaluate(`const w = [...document.querySelectorAll('${SEL.week}')]; return { n: w.length, cols: w.map((x) => x.querySelectorAll('${SEL.dayCol}').length), down: w.every((x, i) => i === 0 || x.getBoundingClientRect().top > w[i - 1].getBoundingClientRect().top), weeks: w.map((x) => x.dataset.ovWeek) };`);
    check("4 周 = 4 块往下排，每块 7 列，从本周开始（Nov 22 – Dec 19；Annie 2026-12-03「最上面一张卡显示的应该是本周的」）", m.n === 4 && m.cols.every((c) => c === 7) && m.down && m.weeks.join(",") === "2026-11-22,2026-11-29,2026-12-06,2026-12-13", JSON.stringify(m));
  });
  await maybe("页顶 3 条提醒栏（Gaps / Rule problems / Shift change requests；Leave requests 搬到卡片上方的大块）", async () => {
    const n = await evaluate(`return document.querySelectorAll('${SEL.alerts}').length;`);
    const leaveBar = await evaluate(`return !!document.querySelector('[data-ov-alert="leave"], [data-ov-leave-requests]');`);
    check("页顶 3 条提醒栏（Gaps / Rule problems / Shift change requests；Leave requests 搬到卡片上方的大块）", n === 3 && !leaveBar, `n=${n} leaveBar=${leaveBar}`);
  });
  await leaveBlockChecks();
  await maybe("半屏 950：时间字 ≥ 6px、不折行", async () => {
    await cdp("Emulation.setDeviceMetricsOverride", { width: 950, height: 1000, deviceScaleFactor: 1, mobile: false });
    await sleep(500);
    const m = await evaluate(`const t = [...document.querySelectorAll('${SEL.time}')]; const fs = t.map((e) => parseFloat(getComputedStyle(e).fontSize)); return { n: t.length, min: Math.min(...fs), multi: t.filter((e) => e.getClientRects().length !== 1 || e.scrollHeight > e.clientHeight + 1).length };`);
    check("半屏 950：时间字 ≥ 6px、不折行", m.n > 0 && m.min >= 6 && m.multi === 0, JSON.stringify(m));
    await cdp("Emulation.clearDeviceMetricsOverride");
    await sleep(300);
  });

  // ── Day timeline（旧 Staff Schedule 搬来，对照表 57 / 58；Annie 2026-12-03「以前的所有功能都必须保留」）──
  await maybe("Day timeline：周表下面一张同色的浅色卡片，Working hours 一行、4 个周键、7 个日期键，默认今天（11/25），有 now 竖线和人的时间条", async () => {
    const m = await evaluate(`const c = document.querySelector('[data-ov-day-timeline]'); if (!c) return null;
      const wk = [...document.querySelectorAll('${SEL.week}')].pop();
      const on = c.querySelector('[data-day-tab][aria-selected="true"]');
      return { below: !!wk && c.getBoundingClientRect().top > wk.getBoundingClientRect().bottom, title: c.querySelector('h2')?.textContent ?? '',
        hours: c.querySelector('[data-working-hours]')?.textContent ?? '', weeks: c.querySelectorAll('[data-ov-tl-week]').length,
        tabs: c.querySelectorAll('[data-day-tab]').length, on: on?.dataset.dayTab, rows: c.querySelectorAll('[data-timeline-row]').length,
        now: !!c.querySelector('[data-now-line]'), bg: getComputedStyle(c).backgroundColor, ref: getComputedStyle(document.querySelector('[data-how-to-use]')).backgroundColor,
        name: getComputedStyle(c.querySelector('[data-timeline-row] > div') || c).color };`);
    check("Day timeline：周表下面一张同色的浅色卡片，Working hours 一行、4 个周键、7 个日期键，默认今天（11/25），有 now 竖线和人的时间条",
      !!m && m.below && /Day timeline/.test(m.title) && /^Working hours .+ — gaps are checked inside these hours\.$/.test(m.hours.trim()) && m.weeks === 4 && m.tabs === 7 && m.on === "2026-11-25" && m.rows > 0 && m.now && m.bg === m.ref && m.name !== "rgba(255, 255, 255, 0.7)",
      JSON.stringify(m));
  });
  await maybe("Day timeline：有空档的周键 / 日期键带红点；点那天 ⇒ 红色 Nobody 行 + 「Gaps on 那天: Nobody on …」", async () => {
    const m = await evaluate(`const c = document.querySelector('[data-ov-day-timeline]');
      const wk = c.querySelector('[data-ov-tl-week][data-has-gap]'); if (!wk) return { wk: null };
      wk.click(); await new Promise((r) => setTimeout(r, 300));
      const day = c.querySelector('[data-day-tab][data-has-gap]'); if (!day) return { wk: wk.dataset.ovTlWeek, day: null };
      day.click(); await new Promise((r) => setTimeout(r, 300));
      return { wk: wk.dataset.ovTlWeek, day: day.dataset.dayTab, sel: c.querySelector('[data-day-tab][aria-selected="true"]')?.dataset.dayTab,
        nobody: c.querySelectorAll('[data-nobody-row]').length, line: c.querySelector('[data-gaps-line]')?.textContent ?? '' };`);
    check("Day timeline：有空档的周键 / 日期键带红点；点那天 ⇒ 红色 Nobody 行 + 「Gaps on 那天: Nobody on …」",
      !!m.wk && !!m.day && m.sel === m.day && m.nobody > 0 && /Gaps on .+: .*Nobody on/.test(m.line), JSON.stringify(m));
  });
  await maybe("Day timeline 手机 390：Working hours 收进「i」，点 i 才出；整页不左右晃", async () => {
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await sleep(500);
    const m = await evaluate(`const c = document.querySelector('[data-ov-day-timeline]'); const h = () => c.querySelector('[data-working-hours]');
      const before = h().getClientRects().length; c.querySelector('[data-phone-info]').click(); await new Promise((r) => setTimeout(r, 200));
      return { before, after: h().getClientRects().length, wide: document.documentElement.scrollWidth - window.innerWidth };`);
    check("Day timeline 手机 390：Working hours 收进「i」，点 i 才出；整页不左右晃", m.before === 0 && m.after > 0 && m.wide <= 0, JSON.stringify(m));
    await cdp("Emulation.clearDeviceMetricsOverride");
    await sleep(300);
  });

  // ── 先选后存 ──
  let moved = null;
  await maybe("拖班只改草稿，没调接口；红字 Not saved yet: 1 change (1 shift moved)", async () => {
    moved = await pickDraftMove();
    if (!moved) throw new Error("no draft-week shift to move");
    const before = (await mockLog()).length;
    const r = await drag(`[data-ov-shift="${moved.key}"]`, `[data-ov-cell="null|${moved.date}"]`);
    const shown = await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000);
    const text = await evaluate(`return document.querySelector('${SEL.unsaved}')?.textContent ?? '';`);
    const where = await evaluate(`return document.querySelector('[data-ov-shift="${moved.key}"]')?.closest('${SEL.cell}')?.dataset.ovCell ?? '';`);
    const w = await writes(before);
    check("拖班只改草稿，没调接口；红字 Not saved yet: 1 change (1 shift moved)", r === "ok" && shown && text === "Not saved yet: 1 change (1 shift moved)" && where === `null|${moved.date}` && w.length === 0, JSON.stringify({ r, text, where, writes: w.map((x) => x.method + " " + x.path), moved }));
  });
  await maybe("按 Save 才发一次 range/changes（weeks + ops，assign 给 Unassigned，base_version 字符串），绿字 Saved", async () => {
    const before = (await mockLog()).length;
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor(`document.querySelector('${SEL.saved}') || document.querySelector('[data-ov-save-error]')`, 10000);
    const posts = (await writes(before)).filter((l) => l.path === "/api/schedule/range/changes");
    const b = posts[0]?.body;
    const ok =
      posts.length === 1 &&
      Array.isArray(b?.weeks) && Array.isArray(b?.ops) &&
      b.ops.length === 1 && b.ops[0].op === "assign" && b.ops[0].employee_id == null && String(b.ops[0].slot) === String(moved?.key) &&
      b.weeks.some((w) => typeof w.base_version === "string" && typeof w.lock_token === "string") &&
      (await evaluate(`const s = document.querySelector('${SEL.saved}'); return !!s && /^✓ Saved · \\d{1,2}:\\d{2}\\s[AP]M$/.test(s.textContent.trim()) && getComputedStyle(s).color === 'rgb(21, 128, 61)' && !document.querySelector('${SEL.unsaved}');`));
    check("按 Save 才发一次 range/changes（weeks + ops，assign 给 Unassigned，base_version 字符串），绿字 Saved", ok, JSON.stringify(posts).slice(0, 400));
  });

  // ── Add shift / Add leave 一次几天（Annie 2026-12-03「原来可以选择一周那几天执行这个shift的选项怎么没有了」「以前的所有功能都必须保留」）──
  // 照旧 Add shift 弹窗（components/schedule/add-shift-dialog.tsx）的 Days 一排：默认选中点的那天，多选 ⇒「Add N shifts」/「Add N days off」。
  // 在眼前能改的周里找一个人，这一周有 n 格空着（没班、没假）：{ emp, week, dates }（日子按先后）。
  const emptyRow = async (n) =>
    evaluate(`for (const W of document.querySelectorAll('[data-ov-week]')) { const by = {}; for (const c of W.querySelectorAll('[data-ov-cell]')) { const [e, d] = c.dataset.ovCell.split('|'); if (e === 'null') continue; if (!c.querySelector('[data-ov-shift]') && !c.querySelector('[data-ov-leave]')) (by[e] = by[e] || []).push(d); } for (const [e, ds] of Object.entries(by)) if (ds.length >= ${n}) return { emp: e, week: W.dataset.ovWeek, dates: ds.sort().slice(0, ${n}) }; } return null;`);
  const dayBtn = (d) => `document.querySelector('[data-ov-days] [data-day="${d}"]')`;
  await maybe("Add shift 一次几天：点空格 ⇒ 弹窗有 Days 一排（7 天，点的那天已选）；再选两天 ⇒ 键写 Add 3 shifts；加进草稿 3 个班，Save 一次发 3 个 create", async () => {
    const row = await emptyRow(3);
    if (!row) return check("Add shift 一次几天：找到一个人这一周有 3 格空着", false, "no empty row");
    const [a, b2, c] = row.dates;
    await evaluate(`document.querySelector('[data-ov-cell="${row.emp}|${a}"]').click(); return 1;`);
    await waitFor("document.querySelector('[data-ov-days]')", 5000);
    const d0 = await evaluate("const b = [...document.querySelectorAll('[data-ov-days] [data-day]')]; return { n: b.length, on: b.filter((x) => x.getAttribute('aria-pressed') === 'true').map((x) => x.dataset.day), first: b[0]?.textContent.trim() };");
    await evaluate(`${dayBtn(b2)}.click(); ${dayBtn(c)}.click(); return 1;`);
    await sleep(150);
    const label = await evaluate("return document.querySelector('[data-ov-apply-shift]').textContent.trim();");
    const before = (await mockLog()).length;
    await evaluate("document.querySelector('[data-ov-apply-shift]').click(); return 1;");
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 5000);
    const unsaved = await evaluate(`return document.querySelector('${SEL.unsaved}')?.textContent.trim();`);
    const noWrite = (await writes(before)).filter((l) => l.path === "/api/schedule/range/changes").length === 0;
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor(`document.querySelector('${SEL.saved}') || document.querySelector('[data-ov-save-error]')`, 10000);
    const post = (await writes(before)).filter((l) => l.path === "/api/schedule/range/changes");
    const creates = (post[0]?.body?.ops ?? []).filter((o) => o.op === "create");
    check("Add shift 一次几天：点空格 ⇒ 弹窗有 Days 一排（7 天，点的那天已选）；再选两天 ⇒ 键写 Add 3 shifts；加进草稿 3 个班，Save 一次发 3 个 create",
      d0.n === 7 && d0.on.join(",") === a && d0.first === `Sun ${row.week.slice(5).replace("-", "/")}` && label === "Add 3 shifts" && unsaved === "Not saved yet: 3 changes (3 shifts added)" && noWrite && post.length === 1 && creates.length === 3 && creates.map((o) => o.date).sort().join(",") === [a, b2, c].join(",") && creates.every((o) => String(o.employee_id) === row.emp),
      JSON.stringify({ row, d0, label, unsaved, noWrite, creates }));
  });
  await maybe("改已有的班：不出 Days 一排", async () => {
    const key = await evaluate("return document.querySelector('[data-ov-week] [data-ov-cell] [data-ov-shift]')?.dataset.ovShift ?? null;");
    await evaluate(`document.querySelector('[data-ov-shift="${key}"]').click(); return 1;`);
    await waitFor("document.querySelector('[data-ov-apply-shift]')", 5000);
    const r = await evaluate("return { days: !!document.querySelector('[data-ov-days]'), label: document.querySelector('[data-ov-apply-shift]').textContent.trim() };");
    await evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel')?.click(); return 1;");
    await sleep(200);
    check("改已有的班：不出 Days 一排（键照旧 Change）", !r.days && r.label === "Change", JSON.stringify(r));
  });
  await maybe("Add leave 一次几天：Add shift 里点 Add leave ⇒ 也有 Days 一排；选两天 ⇒ Add 2 days off；Save 发 2 个 time_off_set", async () => {
    const row = await emptyRow(2);
    if (!row) return check("Add leave 一次几天：找到一个人这一周有 2 格空着", false, "no empty row");
    const [a, b2] = row.dates;
    await evaluate(`document.querySelector('[data-ov-cell="${row.emp}|${a}"]').click(); return 1;`);
    await waitFor("document.querySelector('[data-ov-to-leave]')", 5000);
    await evaluate("document.querySelector('[data-ov-to-leave]').click(); return 1;");
    await waitFor("document.querySelector('[data-add-leave]') && document.querySelector('[data-ov-days]')", 5000);
    const on0 = await evaluate("return [...document.querySelectorAll('[data-ov-days] [aria-pressed=true]')].map((x) => x.dataset.day).join(',');");
    await evaluate(`${dayBtn(b2)}.click(); return 1;`);
    await sleep(150);
    const label = await evaluate("return document.querySelector('[data-add-leave]').textContent.trim();");
    const before = (await mockLog()).length;
    await evaluate("document.querySelector('[data-add-leave]').click(); return 1;");
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 5000);
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor(`document.querySelector('${SEL.saved}') || document.querySelector('[data-ov-save-error]')`, 10000);
    const post = (await writes(before)).filter((l) => l.path === "/api/schedule/range/changes");
    const offs = (post[0]?.body?.ops ?? []).filter((o) => o.op === "time_off_set");
    check("Add leave 一次几天：Add shift 里点 Add leave ⇒ 也有 Days 一排；选两天 ⇒ Add 2 days off；Save 发 2 个 time_off_set",
      on0 === a && label === "Add 2 days off" && post.length === 1 && offs.length === 2 && offs.map((o) => o.date).sort().join(",") === [a, b2].join(","),
      JSON.stringify({ row, on0, label, offs, n: post.length }));
  });
  // ── A 组 2 / 3 / 4 / 5 / 11（照旧 Add shift 弹窗；Annie「以前的所有功能都必须保留」）──
  const dlgStart = "document.querySelector('[role=dialog] input[aria-label=\"Start\"]')";
  const dlgEnd = "document.querySelector('[role=dialog] input[aria-label=\"End\"]')";
  const closeDlg = () => evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel')?.click(); return 1;");
  await maybe("A3 / A4 / A5：班次是彩色按钮（不是下拉）；时间是自制的 TimePicker（不是浏览器的 type=time）；Open 没默认时间 ⇒ 用当天 Working hours 2:00 AM – 9:30 PM；点 Mid ⇒ 8:00 AM – 4:30 PM", async () => {
    await ctl({ noDefaultOpen: true });
    await openOverview();
    const row = await emptyRow(1);
    if (!row) return check("A3/A4/A5：找到一个空格", false, "no empty row");
    await evaluate(`document.querySelector('[data-ov-cell="${row.emp}|${row.dates[0]}"]').click(); return 1;`);
    await waitFor("document.querySelector('[data-ov-types]')", 5000);
    const m0 = await evaluate(`const d = document.querySelector('[data-ov-types]').closest('[role=dialog]') || document; const bs = [...document.querySelectorAll('[data-ov-types] [role=radio]')]; return { types: bs.map((b) => b.textContent.trim()), on: bs.filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent.trim()), select: !!d.querySelector('select'), nativeTime: !!document.querySelector('input[type=time]'), startType: ${dlgStart}?.type, start: ${dlgStart}?.value, end: ${dlgEnd}?.value };`);
    await evaluate("document.querySelector('[data-ov-type=\"mid\"]').click(); return 1;");
    await sleep(150);
    const m1 = await evaluate(`return { start: ${dlgStart}?.value, end: ${dlgEnd}?.value, on: document.querySelector('[data-ov-type=\"mid\"]').getAttribute('aria-checked') };`);
    await closeDlg();
    await ctl({ noDefaultOpen: false });
    check("A3 / A4 / A5：班次是彩色按钮（不是下拉）；时间是自制的 TimePicker（不是浏览器的 type=time）；Open 没默认时间 ⇒ 用当天 Working hours 2:00 AM – 9:30 PM；点 Mid ⇒ 8:00 AM – 4:30 PM",
      m0.types.join(",") === "Open,Mid,Close" && m0.on.join(",") === "Open" && !m0.select && !m0.nativeTime && m0.startType === "text" && m0.start === "2:00 AM" && m0.end === "9:30 PM" && m1.on === "true" && m1.start === "8:00 AM" && m1.end === "4:30 PM",
      JSON.stringify({ m0, m1 }));
  });
  await maybe("A11：结束不晚于开始 ⇒ 只出黄字 End isn't after start，照样能加（后端当跨夜班）", async () => {
    await openOverview();
    const row = await emptyRow(1);
    if (!row) return check("A11：找到一个空格", false, "no empty row");
    await evaluate(`document.querySelector('[data-ov-cell="${row.emp}|${row.dates[0]}"]').click(); return 1;`);
    await waitFor("document.querySelector('[data-ov-types]')", 5000);
    await evaluate("document.querySelector('[data-ov-type=\"close\"]').click(); return 1;");
    await evaluate(`await $setValue(${dlgEnd}, '1:00 AM'); return 1;`);
    await sleep(200);
    const warn = await evaluate("return document.querySelector('[data-ov-time-warn]')?.textContent.trim() ?? null;");
    await evaluate("document.querySelector('[data-ov-apply-shift]').click(); return 1;");
    const closed = await waitFor("!document.querySelector('[data-ov-types]')", 3000);
    const err = await evaluate("return document.querySelector('[role=dialog] [role=alert]')?.textContent ?? null;");
    const added = await waitFor(`document.querySelector('[data-ov-cell="${row.emp}|${row.dates[0]}"] [data-ov-shift]')`, 5000);
    check("A11：结束不晚于开始 ⇒ 只出黄字 End isn't after start，照样能加（后端当跨夜班）", warn === "End isn't after start" && closed && !err && added, JSON.stringify({ warn, closed, err, added }));
  });
  await maybe("A2：有班的人加班 ⇒ 上面一排 Recent（这一周他的班），点一下填上班次和时间", async () => {
    await openOverview();
    const row = await evaluate(`for (const W of document.querySelectorAll('[data-ov-week]')) { const by = {}; const has = {}; for (const c of W.querySelectorAll('[data-ov-cell]')) { const [e, d] = c.dataset.ovCell.split('|'); if (e === 'null') continue; if (c.querySelector('[data-ov-shift]')) has[e] = 1; else if (!c.querySelector('[data-ov-leave]')) (by[e] = by[e] || []).push(d); } for (const [e, ds] of Object.entries(by)) if (has[e]) return { emp: e, date: ds[0] }; } return null;`);
    if (!row) return check("A2：找到一个这周有班、也有空格的人", false, "none");
    await evaluate(`document.querySelector('[data-ov-cell="${row.emp}|${row.date}"]').click(); return 1;`);
    await waitFor("document.querySelector('[data-ov-types]')", 5000);
    const r0 = await evaluate("const b = [...document.querySelectorAll('[data-ov-recents] [data-recent-shift]')]; return b.map((x) => x.textContent.trim());");
    let after = null;
    if (r0.length) {
      await evaluate("document.querySelector('[data-ov-recents] [data-recent-shift]').click(); return 1;");
      await sleep(150);
      after = await evaluate(`const on = document.querySelector('[data-ov-types] [aria-checked=true]')?.textContent.trim(); return on + ' · ' + ${dlgStart}.value + ' – ' + ${dlgEnd}.value;`);
    }
    await closeDlg();
    check("A2：有班的人加班 ⇒ 上面一排 Recent（这一周他的班），点一下填上班次和时间", r0.length >= 1 && after === r0[0], JSON.stringify({ row, r0, after }));
  });
  // ── A 组 10 / 14（照旧 week-grid.tsx：删班先灰着可以 Undo；卡片标 moved / time / new / note，原位置留虚线影子）──
  await maybe("A10：点卡片上的 × ⇒ 先灰着划线（不马上没了），红字 1 change；点 Undo ⇒ 回来，没有改动", async () => {
    await openOverview();
    const key = await evaluate("const c = [...document.querySelectorAll('[data-ov-week] [data-ov-cell] [data-ov-shift]')].find((x) => !x.querySelector('[data-ov-mark]')); return c?.dataset.ovShift ?? null;");
    if (!key) return check("A10：找到一张没改过的班", false, "none");
    await evaluate(`document.querySelector('[data-ov-remove="${key}"]').click(); return 1;`);
    await waitFor(`document.querySelector('[data-ov-removed="${key}"]')`, 5000);
    const m0 = await evaluate(`return { removed: !!document.querySelector('[data-ov-removed="${key}"]'), card: !!document.querySelector('[data-ov-shift="${key}"]'), strike: getComputedStyle(document.querySelector('[data-ov-removed="${key}"] b')).textDecorationLine, unsaved: document.querySelector('${SEL.unsaved}')?.textContent.trim() };`);
    await evaluate(`document.querySelector('[data-ov-undo="${key}"]').click(); return 1;`);
    await waitFor(`document.querySelector('[data-ov-shift="${key}"]')`, 5000);
    const m1 = await evaluate(`return { removed: !!document.querySelector('[data-ov-removed="${key}"]'), card: !!document.querySelector('[data-ov-shift="${key}"]'), unsaved: !!document.querySelector('${SEL.unsaved}') };`);
    check("A10：点卡片上的 × ⇒ 先灰着划线（不马上没了），红字 1 change；点 Undo ⇒ 回来，没有改动", m0.removed && !m0.card && m0.strike.includes("line-through") && m0.unsaved === "Not saved yet: 1 change (1 shift removed)" && !m1.removed && m1.card && !m1.unsaved, JSON.stringify({ key, m0, m1 }));
  });
  await maybe("A14：拖到 Unassigned ⇒ 卡片标 moved、原来那格留虚线影子；拖回去 ⇒ 标记和影子都没了", async () => {
    const pick = await evaluate("for (const c of document.querySelectorAll('[data-ov-week] [data-ov-cell]')) { const [e, d] = c.dataset.ovCell.split('|'); if (e === 'null') continue; const sh = c.querySelector('[data-ov-shift]'); if (sh && !sh.querySelector('[data-ov-mark]') && document.querySelector('[data-ov-cell=\"null|' + d + '\"]')) return { key: sh.dataset.ovShift, emp: e, date: d }; } return null;");
    if (!pick) return check("A14：找到一张能拖的班", false, "none");
    await drag(`[data-ov-shift="${pick.key}"]`, `[data-ov-cell="null|${pick.date}"]`);
    await waitFor(`document.querySelector('[data-ov-cell="null|${pick.date}"] [data-ov-shift="${pick.key}"]')`, 5000);
    const m0 = await evaluate(`return { mark: document.querySelector('[data-ov-shift="${pick.key}"] [data-ov-mark]')?.textContent.trim(), ghost: !!document.querySelector('[data-ov-cell="${pick.emp}|${pick.date}"] [data-ov-ghost="${pick.key}"]') };`);
    await drag(`[data-ov-shift="${pick.key}"]`, `[data-ov-cell="${pick.emp}|${pick.date}"]`);
    await waitFor(`document.querySelector('[data-ov-cell="${pick.emp}|${pick.date}"] [data-ov-shift="${pick.key}"]')`, 5000);
    const m1 = await evaluate(`return { mark: !!document.querySelector('[data-ov-shift="${pick.key}"] [data-ov-mark]'), ghost: !!document.querySelector('[data-ov-ghost]') };`);
    check("A14：拖到 Unassigned ⇒ 卡片标 moved、原来那格留虚线影子；拖回去 ⇒ 标记和影子都没了", m0.mark === "moved" && m0.ghost && !m1.mark && !m1.ghost, JSON.stringify({ pick, m0, m1 }));
  });
  await maybe("A14：新加的班标 new", async () => {
    const row = await emptyRow(1);
    if (!row) return check("A14 new：找到一个空格", false, "none");
    await evaluate(`document.querySelector('[data-ov-cell="${row.emp}|${row.dates[0]}"]').click(); return 1;`);
    await waitFor("document.querySelector('[data-ov-apply-shift]')", 5000);
    await evaluate("document.querySelector('[data-ov-apply-shift]').click(); return 1;");
    await waitFor(`document.querySelector('[data-ov-cell="${row.emp}|${row.dates[0]}"] [data-ov-shift] [data-ov-mark]')`, 5000);
    const mark = await evaluate(`return document.querySelector('[data-ov-cell="${row.emp}|${row.dates[0]}"] [data-ov-shift] [data-ov-mark]')?.textContent.trim();`);
    check("A14：新加的班标 new", mark === "new", String(mark));
  });
  // ── A 组 9（照旧 time-edit-popup.tsx）：点卡片上的时间 ⇒ 贴着卡片的小窗；改过点外面问 Done / Discard ──
  await maybe("A9：点卡片上的时间 ⇒ 改时间小窗；改了点外面 ⇒ Unsaved changes + Done / Discard；Done ⇒ 卡片换成新时间、标 time，不调接口", async () => {
    await openOverview();
    const key = await evaluate("const c = [...document.querySelectorAll('[data-ov-week] [data-ov-cell] [data-ov-shift]')].find((x) => !x.querySelector('[data-ov-mark]')); return c?.dataset.ovShift ?? null;");
    if (!key) return check("A9：找到一张没改过的班", false, "none");
    const before = (await mockLog()).length;
    await evaluate(`document.querySelector('[data-ov-shift="${key}"] [data-ov-time]').click(); return 1;`);
    const opened = await waitFor("document.querySelector('[data-time-popup]')", 5000);
    const shiftDlg = await evaluate("return !!document.querySelector('[data-ov-types]');");
    await evaluate("await $setValue(document.querySelector('[data-time-popup] input[aria-label=\"Start time\"]'), '6:30 AM'); return 1;");
    await sleep(150);
    await evaluate("document.querySelector('[data-time-popup-backdrop]').click(); return 1;");
    const asked = await waitFor("document.querySelector('[data-time-popup-unsaved]')", 3000);
    const btns = await evaluate("return [document.querySelector('[data-time-popup-done]')?.textContent.trim(), document.querySelector('[data-time-popup-cancel]')?.textContent.trim()];");
    await evaluate("document.querySelector('[data-time-popup-done]').click(); return 1;");
    await waitFor("!document.querySelector('[data-time-popup]')", 3000);
    await waitFor(`document.querySelector('[data-ov-shift="${key}"] [data-ov-mark]')`, 5000);
    const m = await evaluate(`return { time: document.querySelector('[data-ov-shift="${key}"] [data-ov-time]').textContent, mark: document.querySelector('[data-ov-shift="${key}"] [data-ov-mark]')?.textContent.trim() };`);
    const w = (await writes(before)).filter((l) => l.path === "/api/schedule/range/changes");
    check("A9：点卡片上的时间 ⇒ 改时间小窗；改了点外面 ⇒ Unsaved changes + Done / Discard；Done ⇒ 卡片换成新时间、标 time，不调接口",
      opened && !shiftDlg && asked && btns[0] === "Done" && btns[1] === "Discard" && m.time.startsWith("6:30") && m.mark?.includes("time") && w.length === 0,
      JSON.stringify({ key, opened, shiftDlg, asked, btns, m, writes: w.length }));
    // 收拾：丢掉这次没存的改动，后面的检查从干净的草稿开始。
    await evaluate("document.querySelector('[data-ov-discard]')?.click(); return 1;");
    await waitFor(`!document.querySelector('${SEL.unsaved}')`, 5000);
  });
  // ── A 组 8（照旧 week-grid.tsx:1068-1193）：卡片上直接改备注 ──
  await maybe("A8：没备注的卡有「+ note」；点了出输入框，打字按 Enter ⇒ 卡片写上备注、标 note，不调接口；点备注再清空 Done ⇒ 备注没了", async () => {
    await openOverview();
    const key = await evaluate("const c = [...document.querySelectorAll('[data-ov-week] [data-ov-cell] [data-ov-shift]')].find((x) => x.querySelector('[data-ov-add-note]') && !x.querySelector('[data-ov-mark]')); return c?.dataset.ovShift ?? null;");
    if (!key) return check("A8：找到一张没备注的班", false, "none");
    const before = (await mockLog()).length;
    await evaluate(`document.querySelector('[data-ov-add-note="${key}"]').click(); return 1;`);
    const opened = await waitFor(`document.querySelector('[data-ov-shift="${key}"] [data-ov-note-editor] input')`, 3000);
    const dlg = await evaluate("return !!document.querySelector('[data-ov-types]');");
    await evaluate(`const i = document.querySelector('[data-ov-shift="${key}"] [data-ov-note-editor] input'); await $setValue(i, 'ZZ Test note on card'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 1;`);
    await waitFor(`document.querySelector('[data-ov-note="${key}"]')`, 3000);
    const m0 = await evaluate(`return { note: document.querySelector('[data-ov-note="${key}"]')?.textContent, mark: document.querySelector('[data-ov-shift="${key}"] [data-ov-mark]')?.textContent.trim() };`);
    await evaluate(`document.querySelector('[data-ov-note="${key}"]').click(); return 1;`);
    await waitFor(`document.querySelector('[data-ov-shift="${key}"] [data-ov-note-editor] input')`, 3000);
    await evaluate(`await $setValue(document.querySelector('[data-ov-shift="${key}"] [data-ov-note-editor] input'), ''); document.querySelector('[data-ov-shift="${key}"] [data-ov-note-done]').click(); return 1;`);
    await waitFor(`document.querySelector('[data-ov-add-note="${key}"]')`, 3000);
    const m1 = await evaluate(`return { note: !!document.querySelector('[data-ov-note="${key}"]'), mark: document.querySelector('[data-ov-shift="${key}"] [data-ov-mark]')?.textContent.trim() ?? null };`);
    const w = (await writes(before)).filter((l) => l.path === "/api/schedule/range/changes");
    check("A8：没备注的卡有「+ note」；点了出输入框，打字按 Enter ⇒ 卡片写上备注、标 note，不调接口；点备注再清空 Done ⇒ 备注没了",
      opened && !dlg && m0.note === "ZZ Test note on card" && m0.mark === "note" && !m1.note && m1.mark === null && w.length === 0,
      JSON.stringify({ key, opened, dlg, m0, m1, writes: w.length }));
    await evaluate("document.querySelector('[data-ov-discard]')?.click(); return 1;");
    await waitFor(`!document.querySelector('${SEL.unsaved}')`, 5000);
  });
  // ── A 组 15（照旧 schedule-view.tsx:683）：Save 400 op_index ⇒ 那张卡标红 ──
  await maybe("A15：Save 被后端 400 拒（带 op_index）⇒ 红字原话 + 出错的那张卡标红；再改一下红框就清掉", async () => {
    await openOverview();
    const key = await evaluate("const c = [...document.querySelectorAll('[data-ov-week] [data-ov-cell] [data-ov-shift]')].find((x) => x.querySelector('[data-ov-add-note]') && !x.querySelector('[data-ov-mark]')); return c?.dataset.ovShift ?? null;");
    if (!key) return check("A15：找到一张没备注的班", false, "none");
    await evaluate(`document.querySelector('[data-ov-add-note="${key}"]').click(); return 1;`);
    await waitFor(`document.querySelector('[data-ov-shift="${key}"] [data-ov-note-editor] input')`, 3000);
    await evaluate(`const i = document.querySelector('[data-ov-shift="${key}"] [data-ov-note-editor] input'); await $setValue(i, 'ZZBAD note'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 1;`);
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 3000);
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor("document.querySelector('[data-ov-save-error]')", 8000);
    const m = await evaluate(`return { err: document.querySelector('[data-ov-save-error]')?.textContent.trim(), red: document.querySelector('[data-ov-shift="${key}"]')?.hasAttribute('data-ov-error'), others: document.querySelectorAll('[data-ov-error]').length };`);
    await evaluate(`document.querySelector('[data-ov-note="${key}"]').click(); return 1;`);
    await waitFor(`document.querySelector('[data-ov-shift="${key}"] [data-ov-note-editor] input')`, 3000);
    await evaluate(`const i = document.querySelector('[data-ov-shift="${key}"] [data-ov-note-editor] input'); await $setValue(i, 'ZZ ok note'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 1;`);
    await sleep(300);
    const cleared = await evaluate("return document.querySelectorAll('[data-ov-error]').length === 0;");
    check("A15：Save 被后端 400 拒（带 op_index）⇒ 红字原话 + 出错的那张卡标红；再改一下红框就清掉", (m.err ?? "").includes("ZZ bad note") && m.red && m.others === 1 && cleared, JSON.stringify({ key, m, cleared }));
    await evaluate("document.querySelector('[data-ov-discard]')?.click(); return 1;");
    await waitFor(`!document.querySelector('${SEL.unsaved}')`, 5000);
  });
  await maybe("409 rule_violation：出「Can’t save: rule problems」框，列后端原话，只有 Back to edit；没存", async () => {
    const pick = await pickRestBreak();
    if (!pick) throw new Error("no Close → next-day Open/Mid pair in the draft weeks");
    await drag(`[data-ov-shift="${pick.key}"]`, `[data-ov-cell="${pick.to}"]`);
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000);
    const before = (await mockLog()).length;
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor(`document.querySelector('${SEL.ruleBox}')`, 10000);
    const m = await evaluate(`
      const b = document.querySelector('${SEL.ruleBox}'); if (!b) return null;
      const h = document.getElementById('ov-rule-box');
      let panel = h; while (panel && !panel.contains(b)) panel = panel.parentElement;
      const btns = [...panel.querySelectorAll('button')].filter((x) => x.getAttribute('aria-label') !== 'Close').map((x) => x.textContent.trim());
      return { title: h?.textContent, btns, items: [...b.querySelectorAll('li')].map((li) => li.textContent), unsaved: !!document.querySelector('${SEL.unsaved}') };`);
    const post = (await writes(before)).filter((l) => l.path === "/api/schedule/range/changes");
    check("409 rule_violation：出「Can’t save: rule problems」框，列后端原话，只有 Back to edit；没存",
      !!m && m.title === "Can’t save: rule problems" && m.btns.length === 1 && m.btns[0] === "Back to edit" && m.items.some((t) => /rest between/.test(t)) && m.unsaved && post.length === 1,
      JSON.stringify({ m, pick }));
    await evaluate("[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Back to edit')?.click(); return 1;");
    await waitFor(`!document.querySelector('${SEL.ruleBox}')`, 5000);
  });
  await maybe("先问要不要存 → Save → 409 rule_violation：问存框关掉，「Can’t save: rule problems」框留着、列后端原话", async () => {
    // 上一条 Back to edit 以后，违规的改动还在草稿里。
    if (!(await evaluate(`return !!document.querySelector('${SEL.unsaved}');`))) throw new Error("rule-breaking change not in the draft");
    const pend = await evaluate(`return document.querySelector('${SEL.pending}')?.dataset.ovPending ?? null;`);
    if (!pend) throw new Error("no pending leave in the grid");
    const before = (await mockLog()).length;
    await evaluate(`document.querySelector('[data-ov-pending="${pend}"]').click(); return 1;`);
    const asked = await waitFor(`document.querySelector('${SEL.askSave}')`, 5000);
    await evaluate("document.querySelector('[data-ov-ask-save-btn]').click(); return 1;");
    const boxed = await waitFor(`document.querySelector('${SEL.ruleBox}')`, 10000);
    await sleep(400); // 关框的 setState 要是有，也已经跑完
    const m = await evaluate(`return { box: !!document.querySelector('${SEL.ruleBox}'), ask: !!document.querySelector('${SEL.askSave}'), items: [...(document.querySelector('${SEL.ruleBox}')?.querySelectorAll('li') ?? [])].map((li) => li.textContent), leave: [...document.querySelectorAll('[role=dialog] h2')].some((h) => h.textContent.startsWith('Leave request')), unsaved: !!document.querySelector('${SEL.unsaved}') };`);
    const post = (await writes(before)).filter((l) => l.path === "/api/schedule/range/changes");
    check("先问要不要存 → Save → 409 rule_violation：问存框关掉，「Can’t save: rule problems」框留着、列后端原话",
      asked && boxed && m.box && !m.ask && !m.leave && m.items.some((t) => /rest between/.test(t)) && m.unsaved && post.length === 1,
      JSON.stringify({ asked, boxed, m, posts: post.length }));
    await evaluate("[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Back to edit')?.click(); return 1;");
    await waitFor(`!document.querySelector('${SEL.ruleBox}')`, 5000);
  });
  await maybe("有没存的改动时点请假：先问要不要存；Don't save 以后打开批假框、改动丢掉", async () => {
    if (!(await evaluate(`return !!document.querySelector('${SEL.unsaved}');`))) {
      const mv = await pickDraftMove();
      await drag(`[data-ov-shift="${mv.key}"]`, `[data-ov-cell="null|${mv.date}"]`);
      await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000);
    }
    const pend = await evaluate(`return document.querySelector('${SEL.pending}')?.dataset.ovPending ?? null;`);
    if (!pend) throw new Error("no pending leave in the grid");
    await evaluate(`document.querySelector('[data-ov-pending="${pend}"]').click(); return 1;`);
    const asked = await waitFor(`document.querySelector('${SEL.askSave}')`, 5000);
    const askText = await evaluate(`return document.querySelector('${SEL.askSave}')?.textContent ?? '';`);
    await evaluate("document.querySelector('[data-ov-ask-discard]').click(); return 1;");
    const opened = await waitFor("[...document.querySelectorAll('[role=dialog] h2')].some((h) => h.textContent.startsWith('Leave request'))", 8000);
    const clean = await waitFor(`!document.querySelector('${SEL.unsaved}')`, 8000);
    check("有没存的改动时点请假：先问要不要存；Don't save 以后打开批假框、改动丢掉", asked && /unsaved change/.test(askText) && opened && clean, JSON.stringify({ asked, askText, opened, clean }));
    await evaluate("[...document.querySelectorAll('button[aria-label=Close]')].forEach((b) => b.click()); return 1;");
    await sleep(300);
  });
  await maybe("有没存的改动时离开页面（点侧栏链接）：拦下来问，网址不变；Cancel 以后改动还在", async () => {
    const mv = await pickDraftMove();
    await drag(`[data-ov-shift="${mv.key}"]`, `[data-ov-cell="null|${mv.date}"]`);
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000);
    const href = await evaluate(`const a = [...document.querySelectorAll('a[href]')].find((x) => { const h = x.getAttribute('href'); return h && h.startsWith('/') && !h.startsWith('/settings/hr') && x.offsetParent; }); if (!a) return null; a.click(); return a.getAttribute('href');`);
    const asked = await waitFor(`document.querySelector('${SEL.askSave}')`, 5000);
    const stay = await evaluate("return location.pathname + location.search;");
    await evaluate("[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Cancel')?.click(); return 1;");
    await sleep(300);
    const kept = await evaluate(`return !!document.querySelector('${SEL.unsaved}');`);
    check("有没存的改动时离开页面（点侧栏链接）：拦下来问，网址不变；Cancel 以后改动还在", !!href && asked && stay === "/settings/hr?tab=schedule" && kept, JSON.stringify({ href, asked, stay, kept }));
    await evaluate("document.querySelector('[data-ov-discard]')?.click(); return 1;");
    await waitFor(`!document.querySelector('${SEL.unsaved}')`, 8000);
  });

  // ── Q-1 B：没建的周（后端 86 bf80cd51）──
  await ctl({ reset: true, viewer: "editor", canPublish: true });
  if (!skipAll && !(await openOverview())) skipAll = true;
  await maybe("没建的周：第一次改班先 GET weeks/{w} 建周（复制上一周的班、不带人），改动叠在上面；Save 一次存成", async () => {
    await evaluate("document.querySelector('button[aria-label=Later]').click(); return 1;");
    if (!(await waitFor("document.querySelector('[data-ov-week=\"2026-12-13\"]')", 15000))) throw new Error("week 12/13 not shown");
    await sleep(300);
    const nb = "[data-ov-week=\"2026-12-13\"] [data-ov-shift]";
    const before0 = await evaluate("return document.querySelectorAll('" + nb + "').length;");
    const pick = await evaluate("for (const c of document.querySelectorAll('[data-ov-cell$=\"|2026-12-12\"]')) { const emp = c.dataset.ovCell.split('|')[0]; if (emp === 'null') continue; const sh = c.querySelector('[data-ov-shift]'); if (sh) return { key: sh.dataset.ovShift, emp }; } return null;");
    if (!pick) throw new Error("no assigned Sat 12/12 shift");
    const before = (await mockLog()).length;
    const r = await drag('[data-ov-shift="' + pick.key + '"]', '[data-ov-cell="' + pick.emp + '|2026-12-13"]');
    await waitFor("document.querySelector('" + SEL.unsaved + "')", 10000);
    const builtLog = (await mockLog()).slice(before).filter((l) => l.op === "build");
    const after = await evaluate("return { n: document.querySelectorAll('" + nb + "').length, unassigned: document.querySelectorAll('[data-ov-week=\"2026-12-13\"] [data-ov-cell^=\"null|\"] [data-ov-shift]').length, moved: document.querySelector('[data-ov-cell=\"" + pick.emp + "|2026-12-13\"] [data-ov-shift]') ? 1 : 0, unsaved: document.querySelector('" + SEL.unsaved + "')?.textContent ?? '' };");
    const b2 = (await mockLog()).length;
    await evaluate("document.querySelector('" + SEL.save + "').click(); return 1;");
    await waitFor("document.querySelector('" + SEL.saved + "') || document.querySelector('[data-ov-save-error]')", 10000);
    const post = (await writes(b2)).filter((l) => l.path === "/api/schedule/range/changes");
    const body = post[0]?.body;
    const wk = body?.weeks?.find((w) => w.week_start === "2026-12-13");
    const saved = await evaluate("return !!document.querySelector('" + SEL.saved + "');");
    const ops = (body?.ops || []).map((o) => o.op + (o.date ? "@" + o.date : ""));
    check("没建的周：第一次改班先 GET weeks/{w} 建周（复制上一周的班、不带人），改动叠在上面；Save 一次存成",
      before0 === 0 && r === "ok" && builtLog.length === 1 && builtLog[0].path === "/api/schedule/weeks/2026-12-13" &&
        after.unassigned > 0 && after.moved === 1 && after.unsaved === "Not saved yet: 2 changes (1 shift added · 1 shift removed)" &&
        post.length === 1 && typeof wk?.base_version === "string" && ops.includes("create@2026-12-13") && ops.includes("delete") && ops.length === 2 && saved,
      JSON.stringify({ before0, r, builtLog: builtLog.length, after, ops, wk, saved }));
  });

  // ── Super Admin Take over（preview v3 HnwCg1oWJgYGuaiB72QPfz，K1–K3 A；后端 lock-takeover 2026-11-27）──
  const TAKE_LINE = "Super Admin: if someone else is editing a week, press Take over in the red message to edit it yourself. Their changes that weren’t saved are lost, and they see a message within a minute.";
  const howLines = () => evaluate(`return [...document.querySelectorAll('${SEL.howTo} li')].map((li) => li.textContent);`);
  await maybe("Take over：不是 Super Admin ⇒ 动手改时红框照旧，没有 Take over；How to use 没有那一行", async () => {
    await ctl({ reset: true, viewer: "editor", lockMode: "busy", superAdmin: false });
    if (!(await openOverview())) throw new Error("overview did not open");
    const mv = await pickDraftMove();
    await drag(`[data-ov-shift="${mv.key}"]`, `[data-ov-cell="null|${mv.date}"]`);
    await waitFor("document.querySelector('[data-ov-edit-error]')", 8000);
    await sleep(600);
    const m = await evaluate("return { box: document.querySelector('[data-ov-edit-error]')?.textContent, take: !!document.querySelector('[data-ov-take-over]'), unsaved: !!document.querySelector('" + SEL.unsaved + "') };");
    const lines = await howLines();
    check("Take over：不是 Super Admin ⇒ 动手改时红框照旧，没有 Take over；How to use 没有那一行",
      /ZZ Test Sam is editing/.test(m.box || "") && !m.take && !m.unsaved && !lines.includes(TAKE_LINE), JSON.stringify({ m, lines }));
  });
  await maybe("Take over：Super Admin ⇒ 红框里白键 Take over → 确认框原文 + 红色实心键 → 接手（带 holder_since）→ 再改一次照常，Save 用新 token", async () => {
    await ctl({ reset: true, viewer: "editor", lockMode: "busy", superAdmin: true });
    if (!(await openOverview())) throw new Error("overview did not open");
    const lines = await howLines();
    const mv = await pickDraftMove();
    const week = await evaluate(`return document.querySelector('[data-ov-shift="${mv.key}"]').closest('${SEL.week}').dataset.ovWeek;`);
    await drag(`[data-ov-shift="${mv.key}"]`, `[data-ov-cell="null|${mv.date}"]`);
    const shown = await waitFor("document.querySelector('[data-ov-take-over]')", 8000);
    const white = await evaluate("const b = document.querySelector('[data-ov-take-over]'); return !!b && document.querySelector('[data-ov-edit-error]').contains(b) && getComputedStyle(b).backgroundColor === 'rgb(255, 255, 255)';");
    await evaluate("document.querySelector('[data-ov-take-over]').click(); return 1;");
    await waitFor("document.querySelector('[data-take-over-text]')", 5000);
    const dlg = await evaluate("const ok = [...document.querySelectorAll('[role=dialog] button')].find((x) => x.textContent.trim() === 'Take over'); return { text: document.querySelector('[data-take-over-text]').textContent, red: !!ok && getComputedStyle(ok).backgroundColor === 'rgb(163, 45, 45)' };");
    const before = (await mockLog()).length;
    await evaluate("[...document.querySelectorAll('[role=dialog] button')].find((x) => x.textContent.trim() === 'Take over').click(); return 1;");
    await waitFor("!document.querySelector('[data-take-over-text]') && !document.querySelector('[data-ov-edit-error]')", 6000);
    const takes = (await mockLog()).slice(before).filter((l) => /\/edit-lock\/take-over$/.test(l.path));
    // 再改一次：照常进草稿、不再去占这一周
    await sleep(400);
    const mv2 = await pickDraftMove();
    const b2 = (await mockLog()).length;
    await drag(`[data-ov-shift="${mv2.key}"]`, `[data-ov-cell="null|${mv2.date}"]`);
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000);
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor(`document.querySelector('${SEL.saved}') || document.querySelector('[data-ov-save-error]')`, 10000);
    const save = (await mockLog()).slice(b2).find((l) => l.path === "/api/schedule/range/changes");
    const tok = save?.body?.weeks?.find((w) => w.week_start === week)?.lock_token;
    check("Take over：Super Admin ⇒ 红框里白键 Take over → 确认框原文 + 红色实心键 → 接手（带 holder_since）→ 再改一次照常，Save 用新 token",
      shown && white && dlg.red &&
      dlg.text === "ZZ Test Sam is editing this week (since 3:05 PM). If you take over, changes they haven't saved will be lost. Take over?" &&
      takes.length === 1 && takes[0].path === `/api/schedule/weeks/${week}/edit-lock/take-over` && takes[0].body?.holder_since === "2026-11-25T23:05:00Z" &&
      tok === `taken-${week}` && lines.includes(TAKE_LINE),
      JSON.stringify({ shown, white, dlg, takes, tok, week, hasLine: lines.includes(TAKE_LINE) }));
  });
  await maybe("SA-3：占着的周被接手 → Save 先心跳、等回来 → 409 ⇒ 不调 range/changes，红框写原话 + Reload，整页只能看", async () => {
    await ctl({ reset: true, viewer: "editor" });
    if (!(await openOverview())) throw new Error("overview did not open");
    const mv = await pickDraftMove();
    const week = await evaluate(`return document.querySelector('[data-ov-shift="${mv.key}"]').closest('${SEL.week}').dataset.ovWeek;`);
    await drag(`[data-ov-shift="${mv.key}"]`, `[data-ov-cell="null|${mv.date}"]`);
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000);
    await ctl({ takenWeeks: [week] });
    const before = (await mockLog()).length;
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor("document.querySelector('[data-ov-lost]')", 8000);
    const log = (await mockLog()).slice(before);
    const hb = log.filter((l) => l.path === `/api/schedule/weeks/${week}/edit-lock/heartbeat`);
    const saves = log.filter((l) => l.path === "/api/schedule/range/changes");
    const m = await evaluate(`return { text: document.querySelector('[data-ov-lost]').textContent, reload: !!document.querySelector('[data-ov-lost-reload]'), saveOff: document.querySelector('${SEL.save}').disabled, drag: !!document.querySelector('${SEL.shift}[draggable=true]'), autofill: !!document.querySelector('[data-ov-autofill]')?.disabled };`);
    check("SA-3：占着的周被接手 → Save 先心跳、等回来 → 409 ⇒ 不调 range/changes，红框写原话 + Reload，整页只能看",
      hb.length === 1 && hb[0].body?.token === `lock-${week}` && saves.length === 0 &&
      m.text.includes("Annie took over editing at 3:30 PM. Your changes that weren't saved were not kept.") && m.reload && m.saveOff && !m.drag && m.autofill,
      JSON.stringify({ hb: hb.length, saves: saves.length, m }));
    await ctl({ takenWeeks: [] });
    await evaluate("document.querySelector('[data-ov-lost-reload]').click(); return 1;");
    const back = await waitFor(`!document.querySelector('[data-ov-lost]') && !document.querySelector('${SEL.unsaved}') && !!document.querySelector('${SEL.shift}[draggable=true]')`, 8000);
    check("SA-3：Reload ⇒ 红框没了、没存的改动丢掉、又能改", back);
  });
  await maybe("Auto-fill：先占每一周的锁、经 range/changes 存（带 lock token）；不调 slots/bulk、不调 PUT time-off", async () => {
    await ctl({ reset: true, viewer: "editor" });
    if (!(await openOverview())) throw new Error("overview did not open");
    const before = (await mockLog()).length;
    await evaluate("document.querySelector('[data-ov-autofill]').click(); return 1;");
    const dlgSel = "[...document.querySelectorAll('[role=dialog], .fixed.inset-0')].find((d) => /Auto-fill|Preview/.test(d.textContent))";
    await waitFor(`${dlgSel} && [...${dlgSel}.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Preview')`, 15000);
    // 「Copy a base week」：mock 没有规则，照上一周抄，保证有班要存。
    await evaluate(`[...${dlgSel}.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Copy a base week')).click(); return 1;`);
    await sleep(300);
    await evaluate(`[...${dlgSel}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Preview').click(); return 1;`);
    // 置顶 117：先出 Leave 表 ⇒ Continue；然后预览 ⇒ Create draft(s)
    for (let i = 0; i < 5; i++) {
      const next = await waitFor(`[...(${dlgSel}?.querySelectorAll('button') ?? [])].some((b) => /^(Continue|Preview|Create draft)/.test(b.textContent.trim()) && !b.disabled)`, 20000);
      if (!next) break;
      const label = await evaluate(`const bs = [...${dlgSel}.querySelectorAll('button')].filter((b) => !b.disabled); const b = bs.find((b) => /^Create draft/.test(b.textContent.trim())) || bs.find((b) => /^Continue/.test(b.textContent.trim())) || bs.find((b) => b.textContent.trim() === 'Preview'); b.click(); return b.textContent.trim();`);
      if (/^Create draft/.test(label)) break;
      await sleep(300);
    }
    // B 组 31：Create draft 只放进页面草稿（先选后存），没调存的接口；绿字横幅 + Not saved yet；按 Save 才一次 range/changes（带 token）。
    await waitFor(`!(${dlgSel})`, 20000);
    const put = (await mockLog()).slice(before);
    const banner = await evaluate("return document.querySelector('[data-ov-banner]')?.textContent.trim() ?? '';");
    const unsaved = await evaluate(`return !!document.querySelector('${SEL.unsaved}');`);
    const savesBefore = put.filter((l) => l.path === "/api/schedule/range/changes").length;
    const b2 = (await mockLog()).length;
    await evaluate(`document.querySelector('${SEL.save}')?.click(); return 1;`);
    await waitFor(`document.querySelector('${SEL.saved}') || document.querySelector('[data-ov-save-error]')`, 15000);
    const log = (await mockLog()).slice(before);
    const bad = log.filter((l) => /\/slots(\/|$)|\/api\/schedule\/time-off/.test(l.path));
    const saves = (await mockLog()).slice(b2).filter((l) => l.path === "/api/schedule/range/changes");
    const locks = log.filter((l) => /\/edit-lock$/.test(l.path) && l.method === "POST").map((l) => l.path.split("/")[4]);
    const tokOk = saves.every((s) => (s.body?.weeks ?? []).every((w) => typeof w.lock_token === "string" && locks.includes(w.week_start)));
    const err = await evaluate("return document.querySelector('[data-ov-save-error]')?.textContent ?? null;");
    check("Auto-fill：先放进页面草稿、不存（横幅「Put N shifts on the schedule. Click Save to keep them.」）；按 Save 才经 range/changes 存（带 lock token）；不调 slots/bulk、不调 PUT time-off",
      // 照上一周抄可能碰上 mock 的休息规则（409 rule_violation）：那也是经 range/changes 存、红字写后端原话，算对。
      savesBefore === 0 && unsaved && /^Put \d+ shifts? on the schedule\. Click Save to keep them\./.test(banner) &&
        bad.length === 0 && saves.length === 1 && tokOk && (!err || /schedule rule/.test(err)),
      JSON.stringify({ savesBefore, unsaved, banner, bad: bad.map((l) => l.path), saves: saves.map((s) => ({ weeks: s.body?.weeks, ops: s.body?.ops?.length })), locks, err }));
    await evaluate("document.querySelector('[data-ov-discard]')?.click(); [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Back to edit')?.click(); return 1;");
    await sleep(300);
  });
  // ── 整周清空 / 已发布周 Auto-fill（preview v4 https://claude.ai/artifact/5gUjRSFZq8S765uHY4PYqX ，Annie 12-08「1 动手」）──
  //    mock：11-22 那周 published（本周，默认第一块）、11-29 / 12-06 draft、12-13 没建。
  const PUB = "2026-11-22";
  const clearSel = (w) => `[data-ov-week="${w}"] [data-ov-clear-week="${w}"]`;
  const shiftsIn = (w) => `document.querySelectorAll('[data-ov-week="${w}"] [data-ov-shift]').length`;
  const clickClear = async (w) => {
    await evaluate(`[...document.querySelectorAll('[data-ov-clear-week="${w}"]')].find((b) => b.getClientRects().length).click(); return 1;`);
    await waitFor("[...document.querySelectorAll('[role=dialog] button')].some((b) => /^Delete \\d+ shifts?$/.test(b.textContent.trim()))", 5000);
  };
  const confirmClear = async () => {
    await evaluate("[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Delete \\d+ shifts?$/.test(b.textContent.trim())).click(); return 1;");
    await waitFor("![...document.querySelectorAll('[role=dialog]')].some((d) => /Delete the .*schedule for the week of/.test(d.textContent))", 5000);
  };
  await maybe("整周清空：「Delete this week's schedule」只在已发布周（Send to confirm / Publish again 左边、白底红字），草稿周没有", async () => {
    await ctl({ reset: true, viewer: "editor", canPublish: true });
    if (!(await openOverview())) throw new Error("overview did not open");
    const m = await evaluate(`
      const all = [...document.querySelectorAll('[data-ov-clear-week]')].filter((b) => b.getClientRects().length);
      const b = all[0]; const bar = b?.closest('[data-ov-week]');
      const send = bar?.querySelector('[data-ov-send]'); const pub = bar?.querySelector('[data-ov-publish]');
      const cs = b ? getComputedStyle(b) : null;
      return { weeks: all.map((x) => x.dataset.ovClearWeek), text: b?.textContent.trim(), left: !!b && !!send && !!pub && b.getBoundingClientRect().right <= send.getBoundingClientRect().left && send.getBoundingClientRect().right <= pub.getBoundingClientRect().left,
        color: cs?.color, bg: cs?.backgroundColor, sendBg: send ? getComputedStyle(send).backgroundColor : null, disabled: b?.disabled };`);
    // 白底 = 跟旁边白键 Send to confirm 同一个底色（HR_BTN_CLASS 的 bg-paper），不是蓝色提交键。
    check("整周清空：「Delete this week's schedule」只在已发布周（Send to confirm / Publish again 左边、白底红字），草稿周没有",
      m.weeks.join(",") === PUB && m.text === "Delete this week's schedule" && m.left && m.color === "rgb(185, 28, 28)" && m.bg === m.sendBg && m.disabled === false, JSON.stringify(m));
  });
  let pubCount = 0;
  await maybe("整周清空：确认框英文原文（23 shifts 那句、Save / Discard、Publish again），键「Delete N shifts」红色；Cancel 什么都不动", async () => {
    pubCount = await evaluate(`return ${shiftsIn(PUB)};`);
    const before = (await mockLog()).length;
    await clickClear(PUB);
    const m = await evaluate(`const d = [...document.querySelectorAll('[role=dialog]')].find((x) => /Delete the/.test(x.textContent));
      const ps = [...d.querySelectorAll('p')].map((p) => p.textContent.replace(/\\s+/g, ' ').trim());
      const k = [...d.querySelectorAll('button')].find((b) => /^Delete \\d+/.test(b.textContent.trim()));
      return { title: d.querySelector('h2')?.textContent.trim(), ps, key: k?.textContent.trim(), keyBg: getComputedStyle(k).backgroundColor };`);
    const n = pubCount;
    const okText =
      /^Delete the (Reservation Team )?schedule for the week of Nov 22\?$/.test(m.title || "") &&
      new RegExp(`^This removes all ${n} shifts( \\(including \\d+ unassigned\\))?( for Reservation Team)? from Sun Nov 22 to Sat Nov 28\\. Leave and leave requests stay\\.$`).test(m.ps[0] || "") &&
      m.ps[1] === "The shifts are removed on this page first. Click Save to keep the change, or Discard to undo it." &&
      m.ps[2] === "This week is published. Staff keep seeing the old schedule until you click Publish again." &&
      m.key === `Delete ${n} shifts`;
    await evaluate("[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Cancel').click(); return 1;");
    await sleep(300);
    const after = await evaluate(`return { n: ${shiftsIn(PUB)}, unsaved: !!document.querySelector('${SEL.unsaved}') };`);
    const w = await writes(before);
    check("整周清空：确认框英文原文（23 shifts 那句、Save / Discard、Publish again），键「Delete N shifts」红色；Cancel 什么都不动",
      n > 0 && okText && /^rgb\((1[5-9]\d|2\d\d), (\d|[1-6]\d), (\d|[1-6]\d)\)$/.test(m.keyBg) && after.n === n && !after.unsaved && w.length === 0, JSON.stringify({ n, m, after, w: w.map((x) => x.path) }));
  });
  await maybe("整周清空：确认后只在页面上标删除（没调接口），红字 Not saved yet: N changes (N shifts removed)，键变灰；Discard 全部还原", async () => {
    const before = (await mockLog()).length;
    await clickClear(PUB);
    await confirmClear();
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 5000);
    const m = await evaluate(`return { left: ${shiftsIn(PUB)}, removed: document.querySelectorAll('[data-ov-week="${PUB}"] [data-ov-removed]').length,
      text: document.querySelector('${SEL.unsaved}')?.textContent ?? '', dis: document.querySelector('${clearSel(PUB)}').disabled, tip: document.querySelector('${clearSel(PUB)}').title };`);
    const w = (await writes(before)).filter((x) => x.op !== "build");
    await evaluate("document.querySelector('[data-ov-discard]').click(); return 1;");
    await waitFor(`${shiftsIn(PUB)} === ${pubCount}`, 8000);
    const back = await evaluate(`return { n: ${shiftsIn(PUB)}, unsaved: !!document.querySelector('${SEL.unsaved}'), dis: document.querySelector('${clearSel(PUB)}').disabled };`);
    check("整周清空：确认后只在页面上标删除（没调接口），红字 Not saved yet: N changes (N shifts removed)，键变灰；Discard 全部还原",
      m.left === 0 && m.removed === pubCount && m.text === `Not saved yet: ${pubCount} changes (${pubCount} shifts removed)` && m.dis && m.tip === "There are no shifts in this week." &&
        w.length === 0 && back.n === pubCount && !back.unsaved && !back.dis,
      JSON.stringify({ m, back, w: w.map((x) => x.method + " " + x.path) }));
  });
  await maybe("整周清空 Save 顺序：① POST slots/bulk（slots [], replace true, lock_token）② GET 这一周 ③ 其余改动 range/changes（不含这周的 delete）；绿字 Saved；琥珀字 Changes are not sent until you publish again.；没发布", async () => {
    await ctl({ logGets: true });
    const moved = await pickDraftMove();
    if (!moved) throw new Error("no draft-week shift to move");
    await drag(`[data-ov-shift="${moved.key}"]`, `[data-ov-cell="null|${moved.date}"]`);
    await clickClear(PUB);
    await confirmClear();
    const before = (await mockLog()).length;
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor(`document.querySelector('${SEL.saved}') || document.querySelector('[data-ov-save-error]')`, 15000);
    await waitFor(`document.querySelector('[data-ov-week="${PUB}"] [data-unsent-changes]')`, 8000);
    const log = (await writes(before)).filter((l) => l.op === "get-week" || l.method !== "GET");
    const seq = log.filter((l) => /slots\/bulk$|range\/changes$|publish$/.test(l.path) || (l.op === "get-week" && l.path.endsWith(PUB))).map((l) => `${l.method} ${l.path.replace("/api/schedule/", "")}`);
    const bulk = log.find((l) => /slots\/bulk$/.test(l.path));
    const rc = log.find((l) => /range\/changes$/.test(l.path));
    const iB = seq.indexOf(`POST weeks/${PUB}/slots/bulk`), iG = seq.indexOf(`GET weeks/${PUB}`), iR = seq.indexOf("POST range/changes");
    const m = await evaluate(`return { saved: document.querySelector('${SEL.saved}')?.textContent.trim() ?? null, err: document.querySelector('[data-ov-save-error]')?.textContent ?? null, left: ${shiftsIn(PUB)},
      amber: document.querySelector('[data-ov-week="${PUB}"] [data-unsent-changes]')?.textContent.trim() ?? null, dis: document.querySelector('${clearSel(PUB)}').disabled };`);
    await ctl({ logGets: false });
    check("整周清空 Save 顺序：① POST slots/bulk（slots [], replace true, lock_token）② GET 这一周 ③ 其余改动 range/changes（不含这周的 delete）；绿字 Saved；琥珀字 Changes are not sent until you publish again.；没发布",
      iB >= 0 && iG > iB && iR > iG && bulk.body.replace === true && Array.isArray(bulk.body.slots) && bulk.body.slots.length === 0 && typeof bulk.body.lock_token === "string" &&
        rc.body.ops.length === 1 && rc.body.ops[0].op === "assign" && !rc.body.weeks.some((w) => w.week_start === PUB) &&
        !seq.some((s) => /publish$/.test(s)) && !!m.saved && !m.err && m.left === 0 && m.amber === "Changes are not sent until you publish again." && m.dis,
      JSON.stringify({ seq, bulk: bulk?.body, rc: rc?.body, m }));
  });
  await maybe("整周清空：bulk 失败 ⇒ 整个 Save 停（不调 range/changes）、红字后端原话、改动留在页面上；Discard 还原", async () => {
    await ctl({ reset: true, viewer: "editor", canPublish: true, fail: { "POST /slots/bulk$": 500 } });
    if (!(await openOverview())) throw new Error("overview did not open");
    const n0 = await evaluate(`return ${shiftsIn(PUB)};`);
    const moved = await pickDraftMove();
    await drag(`[data-ov-shift="${moved.key}"]`, `[data-ov-cell="null|${moved.date}"]`);
    await clickClear(PUB);
    await confirmClear();
    const before = (await mockLog()).length;
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor("document.querySelector('[data-ov-save-error]')", 10000);
    const w = await writes(before);
    const m = await evaluate(`const e = document.querySelector('[data-ov-save-error]'); return { err: e?.textContent ?? null, color: e ? getComputedStyle(e).color : null,
      unsaved: document.querySelector('${SEL.unsaved}')?.textContent ?? null, left: ${shiftsIn(PUB)} };`);
    await evaluate("document.querySelector('[data-ov-discard]').click(); return 1;");
    await waitFor(`${shiftsIn(PUB)} === ${n0}`, 8000);
    const back = await evaluate(`return { n: ${shiftsIn(PUB)}, unsaved: !!document.querySelector('${SEL.unsaved}') };`);
    check("整周清空：bulk 失败 ⇒ 整个 Save 停（不调 range/changes）、红字后端原话、改动留在页面上；Discard 还原",
      w.some((l) => /slots\/bulk$/.test(l.path)) && !w.some((l) => /range\/changes$/.test(l.path)) &&
        /^Not saved: ZZ Test: the server had a problem\. Nothing was saved; your changes are still on the page\.$/.test((m.err || "").trim()) && m.color === "rgb(185, 28, 28)" &&
        /^Not saved yet: \d+ changes/.test(m.unsaved || "") && m.left === 0 && back.n === n0 && !back.unsaved,
      JSON.stringify({ w: w.map((l) => l.method + " " + l.path), m, back, n0 }));
  });
  /** 打开 Auto-fill（By the rules），走到「already has N shifts」那一步，选 Replace / Add，一路点到 Create draft。返回各步看到的字。 */
  const autoFillPublished = async (choice) => {
    await evaluate("document.querySelector('[data-ov-autofill]').click(); return 1;");
    const dlg = "[...document.querySelectorAll('.fixed.inset-0')].find((d) => /Auto-fill|Preview/.test(d.textContent))";
    await waitFor(`${dlg} && [...${dlg}.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Preview')`, 15000);
    await evaluate(`[...${dlg}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Preview').click(); return 1;`);
    const seen = { leaveAllPub: false, existing: null, skipped: false };
    for (let i = 0; i < 6; i++) {
      const ok = await waitFor(`[...(${dlg}?.querySelectorAll('button') ?? [])].some((b) => /^(Continue|Preview|Create draft)/.test(b.textContent.trim()) && !b.disabled)`, 20000);
      if (!ok) break;
      const s = await evaluate(`const d = ${dlg}; return { text: d.textContent, ex: d.querySelector('[data-autofill-existing]')?.textContent ?? null };`);
      if (/All these weeks are published/.test(s.text)) seen.leaveAllPub = true;
      if (/published — skipped/.test(s.text)) seen.skipped = true;
      if (s.ex) {
        seen.existing = s.ex;
        await evaluate(`[...${dlg}.querySelectorAll('[data-autofill-existing] button')].find((b) => b.textContent.trim() === ${JSON.stringify(choice)}).click(); return 1;`);
        await sleep(200);
      }
      const label = await evaluate(`const bs = [...${dlg}.querySelectorAll('button')].filter((b) => !b.disabled); const b = bs.find((b) => /^Create draft/.test(b.textContent.trim())) || bs.find((b) => /^Continue/.test(b.textContent.trim())) || bs.find((b) => b.textContent.trim() === 'Preview'); b.click(); return b.textContent.trim();`);
      if (/^Create draft/.test(label)) break;
      await sleep(300);
    }
    await waitFor(`!(${dlg})`, 20000);
    return seen;
  };
  await maybe("已发布周 Auto-fill · Replace them：弹窗不再写 published — skipped，已发布周也问 Replace / Add；先放页面上，Save 时这一周走 slots/bulk（replace），再 range/changes", async () => {
    await ctl({ reset: true, viewer: "editor", canPublish: true, rules: RULES_FIXTURE, logGets: true });
    if (!(await openOverview())) throw new Error("overview did not open");
    const before = (await mockLog()).length;
    const seen = await autoFillPublished("Replace them");
    const put = await writes(before);
    const savesBefore = put.filter((l) => /slots\/bulk$|range\/changes$/.test(l.path)).length;
    const b2 = (await mockLog()).length;
    await evaluate(`document.querySelector('${SEL.save}')?.click(); return 1;`);
    await waitFor(`document.querySelector('${SEL.saved}') || document.querySelector('[data-ov-save-error]')`, 15000);
    const log = (await mockLog()).slice(b2).filter((l) => !/\/edit-lock/.test(l.path));
    const seq = log.filter((l) => /slots\/bulk$|range\/changes$/.test(l.path) || (l.op === "get-week" && l.path.endsWith(PUB))).map((l) => `${l.method} ${l.path.replace("/api/schedule/", "")}`);
    const bulk = log.find((l) => l.path.endsWith(`${PUB}/slots/bulk`));
    const rc = log.find((l) => /range\/changes$/.test(l.path));
    const pubIds = new Set((rc?.body?.ops ?? []).filter((o) => o.op === "delete").map((o) => o.slot));
    const err = await evaluate("return document.querySelector('[data-ov-save-error]')?.textContent ?? null;");
    await ctl({ logGets: false });
    check("已发布周 Auto-fill · Replace them：弹窗不再写 published — skipped，已发布周也问 Replace / Add；先放页面上，Save 时这一周走 slots/bulk（replace），再 range/changes",
      !seen.leaveAllPub && !seen.skipped && /Nov 22/.test(seen.existing || "") && savesBefore === 0 &&
        !!bulk && bulk.body.replace === true && typeof bulk.body.lock_token === "string" && bulk.body.slots.every((s) => s.date >= PUB && s.date <= "2026-11-28") &&
        seq.indexOf(`GET weeks/${PUB}`) > seq.indexOf(`POST weeks/${PUB}/slots/bulk`) && (!rc || (seq.indexOf("POST range/changes") > seq.indexOf(`GET weeks/${PUB}`) && !(rc.body.weeks || []).some((w) => w.week_start === PUB))) &&
        (!err || /schedule rule/.test(err)),
      JSON.stringify({ seen, savesBefore, seq, bulk: bulk && { n: bulk.body.slots.length, replace: bulk.body.replace }, rcWeeks: rc?.body?.weeks?.map((w) => w.week_start), pubDeletes: pubIds.size, err }));
    await evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Back to edit')?.click(); document.querySelector('[data-ov-discard]')?.click(); return 1;");
    await sleep(300);
  });
  await maybe("已发布周 Auto-fill · Add to them：不调 slots/bulk；已发布周只加班（range/changes 里这周没有 delete）", async () => {
    await ctl({ reset: true, viewer: "editor", canPublish: true, rules: RULES_FIXTURE });
    if (!(await openOverview())) throw new Error("overview did not open");
    const ids0 = await evaluate(`return [...document.querySelectorAll('[data-ov-week="${PUB}"] [data-ov-shift]')].map((s) => s.dataset.ovShift);`);
    const seen = await autoFillPublished("Add to them");
    const b2 = (await mockLog()).length;
    await evaluate(`document.querySelector('${SEL.save}')?.click(); return 1;`);
    await waitFor(`document.querySelector('${SEL.saved}') || document.querySelector('[data-ov-save-error]') || !document.querySelector('${SEL.save}:not([disabled])')`, 15000);
    const log = await writes(b2);
    const rc = log.find((l) => /range\/changes$/.test(l.path));
    const pubDeletes = (rc?.body?.ops ?? []).filter((o) => o.op === "delete" && ids0.includes(String(o.slot)));
    const err = await evaluate("return document.querySelector('[data-ov-save-error]')?.textContent ?? null;");
    check("已发布周 Auto-fill · Add to them：不调 slots/bulk；已发布周只加班（range/changes 里这周没有 delete）",
      /Nov 22/.test(seen.existing || "") && !log.some((l) => /slots\/bulk$/.test(l.path)) && pubDeletes.length === 0 && (!err || /schedule rule/.test(err)),
      JSON.stringify({ seen, writes: log.map((l) => l.method + " " + l.path), pubDeletes, err }));
    await evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Back to edit')?.click(); document.querySelector('[data-ov-discard]')?.click(); return 1;");
    await sleep(300);
  });
  await maybe("整周清空 手机 390：标题条不露键，「⋯」里有 Send to confirm、Delete this week's schedule（草稿周没有 ⋯）；点了照样出确认框；整页不左右晃", async () => {
    await ctl({ reset: true, viewer: "editor", canPublish: true });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    if (!(await openOverview())) throw new Error("overview did not open");
    await sleep(400);
    const m = await evaluate(`const bar = document.querySelector('[data-ov-week="${PUB}"]');
      const shown = [...bar.querySelectorAll('[data-ov-clear-week], [data-ov-send]')].filter((b) => b.getClientRects().length).length;
      const more = bar.querySelector('[data-ov-week-more] [data-phone-more]'); more?.click(); await new Promise((r) => setTimeout(r, 200));
      const menu = bar.querySelector('[data-ov-week-more-menu]');
      return { shown, more: !!more, items: menu ? [...menu.querySelectorAll('button')].map((b) => b.textContent.trim()) : null,
        draftMore: document.querySelectorAll('[data-ov-week="2026-11-29"] [data-ov-week-more]').length, wide: document.documentElement.scrollWidth - window.innerWidth };`);
    await evaluate(`[...document.querySelectorAll('[data-ov-week-more-menu] [data-ov-clear-week]')][0]?.click(); return 1;`);
    const dlg = await waitFor("[...document.querySelectorAll('[role=dialog]')].some((d) => /Delete the .*schedule for the week of Nov 22/.test(d.textContent))", 5000);
    await evaluate("[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Cancel')?.click(); return 1;");
    await cdp("Emulation.clearDeviceMetricsOverride");
    await sleep(300);
    check("整周清空 手机 390：标题条不露键，「⋯」里有 Send to confirm、Delete this week's schedule（草稿周没有 ⋯）；点了照样出确认框；整页不左右晃",
      m.shown === 0 && m.more && JSON.stringify(m.items) === JSON.stringify(["Send to confirm", "Delete this week's schedule"]) && m.draftMore === 0 && m.wide <= 0 && dlg, JSON.stringify({ m, dlg }));
  });
  await maybe("整周清空：只能批假的人（can_edit=false）看不到 Delete this week's schedule；How to use 有新的一条（原文）", async () => {
    await ctl({ reset: true, viewer: "editor", canPublish: true });
    if (!(await openOverview())) throw new Error("overview did not open");
    const how = await evaluate("return [...document.querySelectorAll('[data-how-to-use] li')].map((l) => l.textContent.trim());");
    await ctl({ reset: true, viewer: "approver" });
    if (!(await openOverview())) throw new Error("overview did not open");
    const n = await evaluate("return document.querySelectorAll('[data-ov-clear-week]').length;");
    await ctl({ reset: true, viewer: "editor", canPublish: true });
    check("整周清空：只能批假的人（can_edit=false）看不到 Delete this week's schedule；How to use 有新的一条（原文）",
      n === 0 && how.includes("To redo a whole week, click Delete this week's schedule in its title bar. It removes every shift of that week in this section, all seven days (leave stays). Click Save to keep it, then add the new shifts or use Auto-fill (it works on published weeks too). In a published week nobody is notified when you save; staff see the change only after you click Publish again. If the week has gaps, Publish again stops and lists them; an admin can still publish with Publish again anyway."),
      JSON.stringify({ n, how: how.slice(-2) }));
  });
  // 整周清空（preview v4，后端 9a41d099）：slots/bulk 现在带 lock_token，只许 lib/schedule-api.ts 的 bulkReplaceScheduleWeek 调（body 带 lock_token）。
  check("slots/bulk 只有 bulkReplaceScheduleWeek 一处调用，body 带 replace:true 和 lock_token", (() => {
    const fs = require("fs"), path = require("path");
    const code = fs.readFileSync(path.resolve(__dirname, "../../lib/schedule-api.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    const m = /export function bulkReplaceScheduleWeek[\s\S]*?\r?\n}\r?\n/.exec(code);
    return !!m && /\/slots\/bulk/.test(m[0]) && /replace: true/.test(m[0]) && /lock_token: body\.lock_token/.test(m[0]) && code.split("/slots/bulk").length === 2;
  })());
  check("源码里没有直接改班 / 改假的调用（/slots、/api/schedule/time-off；后端要所有这些接口都带编辑锁）", (() => {
    const fs = require("fs"), path = require("path");
    const root = path.resolve(__dirname, "../..");
    const hits = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else if (/\.(ts|tsx)$/.test(e.name)) {
          let code = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
          // 带锁的 bulkReplaceScheduleWeek（上一项查过）不算。
          if (/lib[\\/]schedule-api\.ts$/.test(f)) code = code.replace(/export function bulkReplaceScheduleWeek[\s\S]*?\r?\n}\r?\n/, "");
          if (/\/api\/schedule\/weeks\/[^`'"]*\/slots|\/slots\/bulk|\/api\/schedule\/time-off/.test(code)) hits.push(path.relative(root, f));
        }
      }
    };
    for (const d of ["app", "components", "lib"]) walk(path.join(root, d));
    if (hits.length) console.log("  tokenless callers:", hits.join(", "));
    return hits.length === 0;
  })());
  // ── 周锁加固（后端 week-lock-hardening 2026-11-27）：只改假的周也要占锁、带 token；回包 lock_tokens 换上；被占走同一个红框 + Take over ──
  const LEAVE_WEEK = "2026-11-29"; // mock 的假 id 31 在 12/2
  const deleteSeedLeave = async () => {
    await waitFor("document.querySelector('[data-ov-leave=\"31\"]')", 8000);
    await evaluate("document.querySelector('[data-ov-leave=\"31\"]').click(); return 1;");
    await waitFor("[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Delete leave')", 5000);
    await evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Delete leave').click(); return 1;");
  };
  await maybe("周锁加固：只删一条假 ⇒ 先占那一周、Save 时这一周带 token（不是 null），列的是这条假所在的周", async () => {
    await ctl({ reset: true, viewer: "editor" });
    if (!(await openOverview())) throw new Error("overview did not open");
    const before = (await mockLog()).length;
    await deleteSeedLeave();
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000);
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor(`document.querySelector('${SEL.saved}') || document.querySelector('[data-ov-save-error]')`, 10000);
    const log = (await mockLog()).slice(before);
    const acq = log.filter((l) => l.path === `/api/schedule/weeks/${LEAVE_WEEK}/edit-lock`);
    const save = log.find((l) => l.path === "/api/schedule/range/changes");
    const wk = save?.body?.weeks ?? [];
    const saved = await evaluate(`return !!document.querySelector('${SEL.saved}');`);
    check("周锁加固：只删一条假 ⇒ 先占那一周、Save 时这一周带 token（不是 null），列的是这条假所在的周",
      acq.length >= 1 && wk.length === 1 && wk[0].week_start === LEAVE_WEEK && wk[0].lock_token === `lock-${LEAVE_WEEK}` &&
        JSON.stringify(save.body.ops) === JSON.stringify([{ op: "time_off_delete", id: 31 }]) && saved,
      JSON.stringify({ acq: acq.length, weeks: wk, ops: save?.body?.ops, saved }));
  });
  await maybe("周锁加固：回包 lock_tokens 换上（存完放锁用的是新 token）", async () => {
    await ctl({ reset: true, viewer: "editor", renewTokens: true });
    if (!(await openOverview())) throw new Error("overview did not open");
    const before = (await mockLog()).length;
    await deleteSeedLeave();
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000);
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor(`document.querySelector('${SEL.saved}')`, 10000);
    await sleep(500);
    const rel = (await mockLog()).slice(before).filter((l) => l.path === `/api/schedule/weeks/${LEAVE_WEEK}/edit-lock/release`);
    check("周锁加固：回包 lock_tokens 换上（存完放锁用的是新 token）", rel.length === 1 && rel[0].body?.token === `renewed-${LEAVE_WEEK}`, JSON.stringify(rel.map((r) => r.body)));
  });
  await maybe("周锁加固：只改假的周存的那一刻被别人占着（409 locked）⇒ 同一个红框 + Take over（Super Admin），没存", async () => {
    await ctl({ reset: true, viewer: "editor", superAdmin: true });
    if (!(await openOverview())) throw new Error("overview did not open");
    await deleteSeedLeave();
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000);
    await ctl({ lockedAtSave: [LEAVE_WEEK] });
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    const shown = await waitFor("document.querySelector('[data-ov-take-over]')", 8000);
    const m = await evaluate(`return { box: document.querySelector('[data-ov-edit-error]')?.textContent ?? '', unsaved: !!document.querySelector('${SEL.unsaved}') };`);
    await evaluate("document.querySelector('[data-ov-take-over]')?.click(); return 1;");
    const dlg = await waitFor("document.querySelector('[data-take-over-text]')?.textContent.startsWith('ZZ Test Sam is editing this week')", 5000);
    await evaluate("[...document.querySelectorAll('[role=dialog] button')].find((x) => x.textContent.trim() === 'Cancel')?.click(); return 1;");
    check("周锁加固：只改假的周存的那一刻被别人占着（409 locked）⇒ 同一个红框 + Take over（Super Admin），没存",
      shown && /ZZ Test Sam is editing this week/.test(m.box) && m.unsaved && dlg, JSON.stringify({ shown, m, dlg }));
  });
  await maybe("周锁加固：只改假的周一开始就被别人占着 ⇒ 动手那一下红框 + Take over，改动没进草稿", async () => {
    await ctl({ reset: true, viewer: "editor", superAdmin: true, busyWeeks: [LEAVE_WEEK] });
    if (!(await openOverview())) throw new Error("overview did not open");
    await deleteSeedLeave();
    const shown = await waitFor("document.querySelector('[data-ov-take-over]')", 8000);
    const unsaved = await evaluate(`return !!document.querySelector('${SEL.unsaved}');`);
    check("周锁加固：只改假的周一开始就被别人占着 ⇒ 动手那一下红框 + Take over，改动没进草稿", shown && !unsaved, JSON.stringify({ shown, unsaved }));
  });

  // ── 只能批假的人 ──
  await ctl({ reset: true, viewer: "approver" });
  if (!skipAll && !(await openOverview())) skipAll = true;
  await maybe("can_edit=false：没有任何编辑键、没有 Save、只有 Leave requests 能点、没有 Shift change requests 栏", async () => {
    const m = await evaluate(`return { edit: document.querySelectorAll('${SEL.editKey}').length, save: !!document.querySelector('${SEL.save}'), leave: !!document.querySelector('${SEL.leaveReqs}'), change: !!document.querySelector('${SEL.changeReqs}'), cells: document.querySelectorAll('${SEL.cell}').length, viewOnly: document.querySelector('[data-ov-view-only]')?.textContent ?? '' };`);
    check("can_edit=false：没有任何编辑键、没有 Save、只有 Leave requests 能点、没有 Shift change requests 栏", m.edit === 0 && !m.save && m.leave && !m.change && m.cells === 0 && /View only/.test(m.viewOnly), JSON.stringify(m));
  });
  await maybe("can_edit=false：Day timeline 照样有，但没有 Working hours 一行、红点、Nobody 行、Gaps 一句（同旧页 showGaps）", async () => {
    const m = await evaluate(`const c = document.querySelector('[data-ov-day-timeline]'); if (!c) return null;
      return { rows: c.querySelectorAll('[data-day-tab]').length, hours: !!c.querySelector('[data-working-hours]'), dots: c.querySelectorAll('[data-has-gap]').length,
        nobody: c.querySelectorAll('[data-nobody-row]').length, gaps: !!c.querySelector('[data-gaps-line]') };`);
    check("can_edit=false：Day timeline 照样有，但没有 Working hours 一行、红点、Nobody 行、Gaps 一句（同旧页 showGaps）",
      !!m && m.rows === 7 && !m.hours && m.dots === 0 && m.nobody === 0 && !m.gaps, JSON.stringify(m));
  });

  // ── Settings › Rules 弹窗：浅色底板上的字看得清（Annie 2026-11-27「检查所有浅色底板，这个是staff schedule的rules」）──
  // 以前弹窗是浅色 bg-paper、里面的 RulesView 是深色外框的白字 ⇒ 规则名、说明、Edit / Delete、标题都几乎看不见。
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: RULES_FIXTURE });
  // 班卡右上角的「!」（规则问题）：白字 9px，底色同一个橙色系里深一档（orange-700），对比度 ≥ 4.5（fe 转 f2 量的 orange-600 只有 3.58）。
  await maybe("班卡「!」：白字对比度 ≥ 4.5、还是 13px 圆点", async () => {
    if (!(await openOverview())) throw new Error("overview did not open");
    await evaluate(CONTRAST_HELPERS);
    const m = await evaluate(`const b = [...document.querySelectorAll('${SEL.shift} > span')].filter((s) => s.textContent.trim() === '!'); return { n: b.length, marks: b.map((x) => ({ r: $contrastOf(x).ratio, w: Math.round(x.getBoundingClientRect().width), round: getComputedStyle(x).borderRadius })) };`);
    check("班卡「!」：白字对比度 ≥ 4.5、还是 13px 圆点", m.n > 0 && m.marks.every((x) => x.r >= 4.5 && x.w === 13 && x.round !== "0px"), JSON.stringify(m));
  });
  for (const w of [1600, 390]) {
    await maybe(`Rules 弹窗 ${w}：浅色底上的字对比度都 ≥ 4.5（标题、说明、规则名、说明行、Edit / Delete）`, async () => {
      if (w === 390) await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      if (!(await openOverview())) throw new Error("overview did not open");
      await evaluate(CONTRAST_HELPERS);
      await openRules();
      const m = await evaluate(`const d = document.querySelector('[data-rules-view]').closest('[role=dialog]'); return { rows: document.querySelectorAll('[data-rule-row]').length, bad: $lowContrast(d), edit: [...d.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Edit').map((b) => $contrastOf(b).ratio), title: $contrastOf(d.querySelector('#ov-rules')).ratio, paper: getComputedStyle(d).backgroundColor };`);
      check(`Rules 弹窗 ${w}：浅色底上的字对比度都 ≥ 4.5（标题、说明、规则名、说明行、Edit / Delete）`, m.rows === RULES_FIXTURE.length && m.bad.length === 0 && m.edit.length === RULES_FIXTURE.length && m.edit.every((r) => r >= 4.5) && m.title >= 4.5, JSON.stringify(m));
      if (w === 390) await cdp("Emulation.clearDeviceMetricsOverride");
    });
  }
  await maybe("Rules 弹窗 ?theme=night：照旧深色底、白字", async () => {
    await goto(`${PAGE}&theme=night`);
    await waitFor(`document.querySelector('${SEL.root}') && document.querySelectorAll('${SEL.week}').length > 0`, 30000);
    await helpers();
    await evaluate(CONTRAST_HELPERS);
    await openRules();
    const m = await evaluate(`const d = document.querySelector('[data-rules-view]').closest('[role=dialog]'); const name = d.querySelector('[data-rule-row] b'); return { theme: document.documentElement.dataset.theme, panel: $contrastOf(name).bg, light: $contrastOf(name).light, name: getComputedStyle(name).color, title: getComputedStyle(d.querySelector('#ov-rules')).color, ratio: $contrastOf(name).ratio };`);
    check("Rules 弹窗 ?theme=night：照旧深色底、白字", m.theme === "night" && !m.light && m.name === "rgb(255, 255, 255)" && m.title === "rgb(255, 255, 255)" && m.ratio >= 4.5, JSON.stringify(m));
    await goto(`${PAGE}&theme=day`);
  });

  // ── 过去的问题不提醒（Annie 2026-11-27「过去的周有任何问题都不要再来做现在的限制或提醒了」「动手」）：
  //    日期全在今天（11-25）以前的违规 / 空档不出卡片 ! 和橙框、不进 Rule problems / Gaps 栏；跨天的（昨天 Close + 今天早班、min_rest 12h）留着；以后的留着。
  await ctl({ reset: true, viewer: "editor", canPublish: true });
  if (!skipAll && !(await openOverview())) skipAll = true;
  await maybe("过去的问题不提醒：只全在过去的藏、跨到今天的和以后的留", async () => {
    const TODAY = "2026-11-25";
    const rng = await (await fetch(`${MOCK}/api/schedule/range?from=2026-11-15&weeks=4`)).json();
    const bad0 = await evaluate(`return [...document.querySelectorAll('[data-ov-shift][data-ov-bad]')].map((e) => e.dataset.ovShift);`);
    const free = rng.slots.filter((s) => s.employee_id != null && !bad0.includes(String(s.id)));
    const past = free.filter((s) => s.date < "2026-11-24").slice(0, 2);
    const yest = free.find((s) => s.date === "2026-11-24");
    const tod = free.find((s) => s.date === TODAY);
    const fut = free.find((s) => s.date > TODAY);
    if (past.length < 2 || !yest || !tod || !fut) throw new Error("mock has no free slots for the fixture: " + JSON.stringify({ past: past.length, yest: !!yest, tod: !!tod, fut: !!fut }));
    const rest = (a, b, msg) => ({ rule: "min_rest", rule_id: "zz-rest", blocking: true, employee_id: a.employee_id, employee_name: "ZZ", dates: [a.date, b.date].sort(), slot_ids: [a.id, b.id], message: msg });
    const countOf = (sel) => evaluate(`const el = document.querySelector('${sel}'); const b = el?.querySelector('[data-count-bubble]'); if (b) return Number(b.textContent); const m = (el?.textContent ?? '').match(/· (\\d+)/); return m ? Number(m[1]) : 0;`);
    const rules0 = await countOf("[data-ov-rules]");
    const gaps0 = await countOf("[data-ov-gaps]");
    await ctl({
      extraViolations: [
        rest(past[0], past[1], "ZZ PAST pair: 8 h rest (needs 12)."),
        rest(yest, tod, "ZZ CROSS pair: yesterday Close then today early, 8 h rest (needs 12)."),
        { rule: "max_per_shift_day", rule_id: "zz-max", blocking: true, employee_id: null, employee_name: null, dates: [fut.date], slot_ids: [fut.id], message: "ZZ FUTURE: 3 people on Morning (max 2)." },
        { rule: "weekly_hours_alert", rule_id: "zz-hours", blocking: false, employee_id: past[0].employee_id, employee_name: "ZZ", dates: ["2026-11-16", "2026-11-17"], slot_ids: [], week: "2026-11-15", message: "ZZ PAST WEEK hours alert." },
        // 86 细化（2026-11-27）：按周的看整周过完没有。当前周（11-22 那周）的「不够天数」dates = [那个周日] 也要留；上一周的藏。
        { rule: "min_days_on_shift", rule_id: "zz-min", blocking: false, employee_id: past[0].employee_id, employee_name: "ZZ", dates: ["2026-11-22"], slot_ids: [], week: "2026-11-22", message: "ZZ CURRENT WEEK min days." },
        { rule: "min_days_on_shift", rule_id: "zz-min", blocking: false, employee_id: past[0].employee_id, employee_name: "ZZ", dates: ["2026-11-15"], slot_ids: [], week: "2026-11-15", message: "ZZ LAST WEEK min days." },
      ],
      extraGaps: [
        { date: "2026-11-20", start_time: "03:00", end_time: "04:00", reason: { kind: "nobody" } },
        { date: "2026-11-27", start_time: "03:00", end_time: "04:00", reason: { kind: "nobody" } },
      ],
    });
    await openOverview();
    await sleep(300);
    const rulesText = await evaluate(`return document.querySelector('[data-ov-rules]')?.textContent ?? '';`);
    check("过去的问题不提醒 · Rule problems：多了跨天的、以后的、当前周 min days（dates = 周日）三条（+3）；全在过去的那对、上周的 hours alert 和 min days 不出", (await countOf("[data-ov-rules]")) === rules0 + 3 && rulesText.includes("ZZ CROSS pair") && rulesText.includes("ZZ FUTURE") && rulesText.includes("ZZ CURRENT WEEK min days") && !rulesText.includes("ZZ PAST") && !rulesText.includes("ZZ LAST WEEK"), `${rules0} → ${await countOf("[data-ov-rules]")} · ${rulesText}`);
    const bad = await evaluate(`return [...document.querySelectorAll('[data-ov-shift][data-ov-bad]')].map((e) => e.dataset.ovShift);`);
    check("过去的问题不提醒 · 卡片 ! 和橙框：过去那对的两张没有；跨天那对（昨天 + 今天）和以后那张有", !bad.includes(String(past[0].id)) && !bad.includes(String(past[1].id)) && bad.includes(String(yest.id)) && bad.includes(String(tod.id)) && bad.includes(String(fut.id)), JSON.stringify({ bad, past: past.map((s) => s.id), yest: yest.id, tod: tod.id, fut: fut.id }));
    const gapsText = await evaluate(`return document.querySelector('[data-ov-gaps]')?.textContent ?? '';`);
    check("过去的问题不提醒 · Gaps：只多以后那个（+1），11/20 那个不出", (await countOf("[data-ov-gaps]")) === gaps0 + 1 && !/11\/20/.test(gapsText) && /11\/27/.test(gapsText), `${gaps0} → ${await countOf("[data-ov-gaps]")} · ${gapsText}`);
    // 默认从本周开始（2026-12-03），上周不在眼前 ⇒ 点 ‹ 翻到上周再看，看完翻回来。
    await evaluate(`document.querySelector('button[aria-label="Earlier"]').click(); return 1;`);
    await waitFor(`document.querySelector('[data-ov-week="2026-11-15"]')`, 10000);
    await sleep(300);
    const pastWeekGaps = await evaluate(`return document.querySelector('[data-ov-week="2026-11-15"]')?.textContent.includes('3:00') ?? null;`);
    check("过去的问题不提醒 · 过去那周的 Gaps 行没有 11/20 那个（点 ‹ 翻到上周看）", pastWeekGaps === false, String(pastWeekGaps));
    await evaluate(`document.querySelector('button[aria-label="Later"]').click(); return 1;`);
    await waitFor(`!document.querySelector('[data-ov-week="2026-11-15"]')`, 10000);
    await ctl({ extraViolations: [], extraGaps: [] });
  });

  // ── 请假框 Approve / Reject 不能悄悄失败（2026-12-20 Annie：Veronica 12/30–1/03 那条点 Reject 没反应；后端查：员工 12-18 已撤回，
  //    reject 回 409 already_decided「Veronica already withdrew this request.」）：can_decide false ⇒ 没有 Approve / Reject；
  //    409 ⇒ 后端原话红框、框不关、底部只剩 Close，总览重读、过时那条从列表消失。
  await ctl({ reset: true, viewer: "editor", canPublish: true });
  if (!skipAll && !(await openOverview())) skipAll = true;
  await maybe("请假框：can_decide false 没有 Approve / Reject；409 后端原话红框 + 重读列表", async () => {
    const countOf = (sel) => evaluate(`const el = document.querySelector('${sel}'); const b = el?.querySelector('[data-count-bubble]'); if (b) return Number(b.textContent); const m = (el?.textContent ?? '').match(/· (\\d+)/); return m ? Number(m[1]) : 0;`);
    const openReq = async (id) => {
      await waitFor(`document.querySelector('[data-ov-pending="${id}"]')`, 8000);
      await evaluate(`document.querySelector('[data-ov-pending="${id}"]').click(); return 1;`);
      return waitFor(`document.querySelector('[role="dialog"] [data-leave-close], [role="dialog"] [data-leave-reject]')`, 8000);
    };
    const closeDialog = async () => {
      await evaluate(`document.querySelector('[role="dialog"] button[aria-label="Close"]')?.click(); return 1;`);
      await waitFor(`!document.querySelector('[role="dialog"]')`, 5000);
    };

    // ① can_decide false
    await ctl({ cannotDecide: [71] });
    await openOverview();
    check("请假框 can_decide false：框打开了", await openReq(71));
    const f = await evaluate(`const d = document.querySelector('[role="dialog"]'); return { approve: !!d.querySelector('[data-leave-approve]'), reject: !!d.querySelector('[data-leave-reject]'), close: !!d.querySelector('[data-leave-close]'), note: !!d.querySelector('input[maxlength="120"]') };`);
    check("请假框 can_decide false：没有 Approve / Reject、没有 Note，只有 Close", !f.approve && !f.reject && f.close && !f.note, JSON.stringify(f));
    await closeDialog();
    await ctl({ cannotDecide: [] });

    // ② 页面开着，员工撤回 ⇒ Reject 409
    await openOverview();
    const n0 = await countOf("[data-ov-leave-block]");
    await ctl({ withdrawLeave: [71] });
    check("请假框 409：（撤回之后）框照样打开（页面没刷新，还当 pending）", await openReq(71));
    const w0 = (await mockLog()).length;
    await evaluate(`document.querySelector('[role="dialog"] [data-leave-reject]').click(); return 1;`);
    const shown = await waitFor(`document.querySelector('[role="dialog"] [data-dialog-error]')?.textContent.includes('Nadia already withdrew this request.')`, 8000);
    const box = await evaluate(`const e = document.querySelector('[role="dialog"] [data-dialog-error]'); if (!e) return null; const c = getComputedStyle(e).color.match(/\\d+/g).map(Number); const r = e.getBoundingClientRect(), p = e.closest('.overflow-y-auto').getBoundingClientRect(); return { text: e.textContent, rgb: c, inView: r.top >= p.top - 1 && r.bottom <= p.bottom + 1 };`);
    check("请假框 409：后端原话「Nadia already withdrew this request.」红字、在框里看得见", shown && box && box.rgb[0] > box.rgb[1] + 60 && box.rgb[0] > box.rgb[2] + 60 && box.inView, JSON.stringify(box));
    const posted = (await mockLog()).slice(w0).filter((l) => /leave-requests\/71\/reject$/.test(l.path)).length;
    check("请假框 409：真的发了 POST reject（一次）", posted === 1, String(posted));
    const after = await evaluate(`const d = document.querySelector('[role="dialog"]'); return d ? { approve: !!d.querySelector('[data-leave-approve]'), reject: !!d.querySelector('[data-leave-reject]'), close: !!d.querySelector('[data-leave-close]') } : null;`);
    check("请假框 409：框不关，Approve / Reject 收起、只剩 Close", !!after && !after.approve && !after.reject && after.close, JSON.stringify(after));
    const gone = await waitFor(`!document.querySelector('[data-ov-pending="71"]')`, 8000);
    const n1 = await countOf("[data-ov-leave-block]");
    check("请假框 409：总览重读，撤回的那条不在格子里、Leave requests 少一条", gone && n1 === n0 - 1, `${n0} → ${n1}`);
    await closeDialog();
  });

  // ── 过去的请求不列、不计数（Annie 2026-11-27「P1选A，动手」）：请假 date_to 早于今天（11-25）的不列；跨过今天的、以后的照旧。
  //    改班请求看它的日子（取最晚那天）；页面上虚线的待批请假卡过去的日子也不出。
  await ctl({ reset: true, viewer: "editor", canPublish: true });
  if (!skipAll && !(await openOverview())) skipAll = true;
  await maybe("过去的请求不列、不计数：只全在过去的藏，跨过今天的和以后的留", async () => {
    const countOf = (sel) => evaluate(`const el = document.querySelector('${sel}'); const b = el?.querySelector('[data-count-bubble]'); if (b) return Number(b.textContent); const m = (el?.textContent ?? '').match(/· (\\d+)/); return m ? Number(m[1]) : 0;`);
    const leave0 = await countOf("[data-ov-leave-block]");
    const change0 = await evaluate(`return document.querySelectorAll('[data-change-request]').length;`);
    const changeN0 = await countOf("[data-change-requests-bar]");
    await ctl({
      extraLeave: [
        [901, 5, "2026-11-18", "2026-11-20", "pto", null, null, "ZZ PAST leave"],
        [902, 5, "2026-11-23", "2026-11-26", "pto", null, null, "ZZ SPANNING leave"],
        [903, 2, "2026-11-30", "2026-11-30", "pto", null, null, "ZZ FUTURE leave"],
      ],
      extraChange: [
        { id: 911, kind: "move", status: "pending", from: { employee_id: 2, name: "ZZ" }, my_slot: { date: "2026-11-18", shift_type: "morning" }, their_slot: null, peer: null, date: "2026-11-19", shift_type: "morning", peer_timed_out: false, created_at: "2026-11-17T18:00:00+00:00", decided_at: null },
        { id: 912, kind: "swap", status: "awaiting_peer", from: { employee_id: 2, name: "ZZ" }, my_slot: { date: "2026-11-24", shift_type: "close" }, their_slot: { date: "2026-11-26", shift_type: "close" }, peer: { employee_id: 5, name: "ZZ Peer" }, date: null, shift_type: null, peer_timed_out: false, created_at: "2026-11-23T18:00:00+00:00", decided_at: null },
      ],
    });
    await openOverview();
    await sleep(300);
    check("过去的请求 · Leave requests · N waiting：只多跨过今天的和以后的两条（+2），全在过去的不算", (await countOf("[data-ov-leave-block]")) === leave0 + 2, `${leave0} → ${await countOf("[data-ov-leave-block]")} · ${await evaluate("return document.querySelector('[data-ov-leave-block]')?.textContent;")}`);
    const cards = await evaluate(`return [...document.querySelectorAll('[data-ov-pending]')].map((e) => e.dataset.ovPending);`);
    check("过去的请求 · 格子里虚线待批卡：过去那条（901）一张都没有；跨过今天的（902）和以后的（903）有", !cards.includes("901") && cards.includes("902") && cards.includes("903"), JSON.stringify(cards));
    const ids = await evaluate(`return [...document.querySelectorAll('[data-change-request]')].map((e) => e.dataset.changeRequest);`);
    check("过去的请求 · Shift change requests：过去那条（911，11/19）不列、不计数；跨过今天的换班（912，11/24 ↔ 11/26）留", !ids.includes("911") && ids.includes("912") && (await countOf("[data-change-requests-bar]")) === changeN0 + 1, JSON.stringify({ change0, ids, n0: changeN0, n: await countOf("[data-change-requests-bar]") }));
    await ctl({ extraLeave: [], extraChange: [] });
  });

  // ── G398 打开就往下排（preview v2 https://claude.ai/artifact/Hy6TuYcTL8WxEJxtr2sSzA 第 4 节）──
  //    mock：today 11-25 ⇒ 本周 11-22（Week 1，已发布）、11-29（Week 2，草稿有人）、12-06（Week 3，草稿有人）、12-13（Week 4，没建）。
  const ROLL = `${PAGE}&roll=1`;
  const W4 = "2026-12-13";
  const rollLine = (tone) => `document.querySelector('[data-ov-roll-line="${tone}"]')`;
  await ctl({ reset: true, viewer: "editor", canPublish: true });
  let rollFrom = (await mockLog()).length;
  if (!skipAll) await openOverview(ROLL);
  await maybe("G398 打开就排：只排空的第 4 周（先 GET 建周 → 占锁 → range/changes 带 token、删复制来的空班 + 建有人的班 → 放锁），不发布", async () => {
    await waitFor(rollLine("ok"), 20000);
    const log = (await mockLog()).slice(rollFrom);
    const saves = log.filter((l) => l.path === "/api/schedule/range/changes");
    const b = saves[0]?.body;
    const ops = b?.ops ?? [];
    const m = {
      built: log.some((l) => l.op === "build" && l.path.endsWith(W4)),
      acq: log.filter((l) => l.method === "POST" && /edit-lock$/.test(l.path)).map((l) => l.path.split("/")[4]),
      rel: log.some((l) => l.method === "POST" && l.path === `/api/schedule/weeks/${W4}/edit-lock/release`),
      saves: saves.length,
      weeks: b?.weeks,
      del: ops.filter((o) => o.op === "delete").length,
      create: ops.filter((o) => o.op === "create").length,
      allPeople: ops.filter((o) => o.op === "create").every((o) => o.employee_id != null && o.date >= W4 && o.date <= "2026-12-19"),
      publish: log.some((l) => /publish/.test(l.path)),
    };
    check(
      "G398 打开就排：只排空的第 4 周（先 GET 建周 → 占锁 → range/changes 带 token、删复制来的空班 + 建有人的班 → 放锁），不发布",
      m.built && m.acq.join(",") === W4 && m.rel && m.saves === 1 && b.weeks.length === 1 && b.weeks[0].week_start === W4 && b.weeks[0].lock_token === `lock-${W4}` && typeof b.weeks[0].base_version === "string" && m.del > 0 && m.create > 0 && m.allPeople && !m.publish,
      JSON.stringify(m),
    );
  });
  await maybe("G398 绿字原文 + 颜色；第 4 周就在默认 4 周里 ⇒ 不出 Show week 4 ›", async () => {
    const m = await evaluate(`const e = ${rollLine("ok")}; const wrap = e?.closest('[data-phone-oneline]'); return { t: e?.textContent.trim(), c: wrap ? getComputedStyle(wrap).color : null, show: !!document.querySelector('[data-ov-roll-show4]') };`);
    check(
      "G398 绿字原文 + 颜色；第 4 周就在默认 4 周里 ⇒ 不出 Show week 4 ›",
      m.t === "Auto-filled 1 empty week as a draft: Dec 13 – Dec 19 (week 4). Check it, then it goes out for confirmation on Wednesday Dec 9." && m.c === "rgb(74, 222, 128)" && !m.show,
      JSON.stringify(m),
    );
  });
  await maybe("G398 每周标签：Week 1 · This week / Published · staff see: Final；Week 2 · Next week / Draft · staff see: Waiting for confirmation + 「Goes out for confirmation Wed Nov 25, 9:00 AM.」；默认 4 张卡 = 第 1–4 周，没有上一周", async () => {
    const m = await evaluate(`const out = {}; for (const w of document.querySelectorAll('[data-ov-week]')) out[w.dataset.ovWeek] = { tag: w.querySelector('[data-ov-roll-tag]')?.textContent.trim() ?? null, st: w.querySelector('[data-ov-status]')?.textContent.trim(), note: w.querySelector('[data-ov-week-note]')?.textContent.trim() ?? null }; return out;`);
    const ok =
      !m["2026-11-15"] && m["2026-12-13"]?.tag === "Week 4" &&
      m["2026-11-22"]?.tag === "Week 1 · This week" && m["2026-11-22"]?.st === "Published · staff see: Final" && m["2026-11-22"]?.note === null &&
      m["2026-11-29"]?.tag === "Week 2 · Next week" && m["2026-11-29"]?.st === "Draft · staff see: Waiting for confirmation" && m["2026-11-29"]?.note === "Goes out for confirmation Wed Nov 25, 9:00 AM." &&
      m["2026-12-06"]?.tag === "Week 3" && m["2026-12-06"]?.st === "Draft · staff see: Plan" && m["2026-12-06"]?.note === null;
    check("G398 每周标签：Week 1 · This week / Published · staff see: Final；Week 2 · Next week / Draft · staff see: Waiting for confirmation + 「Goes out for confirmation Wed Nov 25, 9:00 AM.」；默认 4 张卡 = 第 1–4 周，没有上一周", ok, JSON.stringify(m));
  });
  await maybe("G398 第 4 周默认就在眼前（不用点 Show week 4 ›）：Week 4 · Draft · staff see: Plan，班已排上人", async () => {
    await waitFor(`document.querySelector('[data-ov-week="${W4}"]')`, 10000);
    await sleep(300);
    const m = await evaluate(`const w = document.querySelector('[data-ov-week="${W4}"]'); return { tag: w?.querySelector('[data-ov-roll-tag]')?.textContent.trim(), st: w?.querySelector('[data-ov-status]')?.textContent.trim(), people: w ? [...w.querySelectorAll('[data-ov-cell^="null|"] [data-ov-shift]')].length : -1, shifts: w ? w.querySelectorAll('[data-ov-shift]').length : -1 };`);
    check("G398 第 4 周默认就在眼前（不用点 Show week 4 ›）：Week 4 · Draft · staff see: Plan，班已排上人", m.tag === "Week 4" && m.st === "Draft · staff see: Plan" && m.shifts > 0 && m.people === 0, JSON.stringify(m));
  });
  await maybe("G398 再打开：第 4 周已有人 ⇒ 不再排、不出字", async () => {
    rollFrom = (await mockLog()).length;
    await openOverview(ROLL);
    await sleep(2500);
    const w = (await writes(rollFrom)).filter((l) => l.path === "/api/schedule/range/changes");
    const lines = await evaluate(`return document.querySelectorAll('[data-ov-roll-line]').length;`);
    check("G398 再打开：第 4 周已有人 ⇒ 不再排、不出字", w.length === 0 && lines === 0, JSON.stringify({ saves: w.length, lines }));
  });
  await maybe("G398 How to use 加了四周滚动的 4 条", async () => {
    const t = await evaluate(`return document.querySelector('${SEL.howTo}')?.textContent ?? '';`);
    check("G398 How to use 加了四周滚动的 4 条", t.includes("When you open this page, any empty week from this week to 3 weeks ahead is filled for you as a draft") && t.includes("Staff see four weeks: \"staff see\" in each week's title bar"), t.slice(-300));
  });
  await maybe("Not needed（12-14）：How to use 请假那条写 give / Not needed，没有 delete", async () => {
    const t = await evaluate(`return document.querySelector('${SEL.howTo}')?.textContent ?? '';`);
    check("Not needed（12-14）：How to use 请假那条写 give / Not needed，没有 delete",
      t.includes("Leave requests: click one to approve, reject, or change the date, hours or type first. For all-day leave, give each of that day’s shifts to someone, or choose Not needed if nobody has to work it; the day then shows only the leave, and that shift no longer counts as work. In a published week, Not needed that leaves nobody on works only on Allow gaps days (press Got it); on other days, give the shift to someone. For leave by the hour in a published week, pick who covers those hours before you approve.") &&
      !t.includes("give that day’s shifts to someone or delete them"), t.slice(0, 300));
  });
  await maybe("G398 别人在改第 4 周 ⇒ 跳过、黄字原文，不存", async () => {
    await ctl({ reset: true, viewer: "editor", canPublish: true, busyWeeks: [W4] });
    rollFrom = (await mockLog()).length;
    await openOverview(ROLL);
    await waitFor(rollLine("warn"), 20000);
    const m = await evaluate(`const e = ${rollLine("warn")}; return { t: e?.textContent.trim(), c: e ? getComputedStyle(e.closest('[data-phone-oneline]')).color : null, ok: !!${rollLine("ok")} };`);
    const w = (await writes(rollFrom)).filter((l) => l.path === "/api/schedule/range/changes");
    check(
      "G398 别人在改第 4 周 ⇒ 跳过、黄字原文，不存",
      m.t === "Week 4 (Dec 13 – Dec 19) was not auto-filled: ZZ Test Sam is editing it. It will be filled the next time someone opens this page." && m.c === "rgb(252, 211, 77)" && !m.ok && w.length === 0,
      JSON.stringify({ ...m, saves: w.length }),
    );
  });
  await maybe("G398 规则不过（409 rule_violation）⇒ 不存、红字原文，放锁", async () => {
    await ctl({ reset: true, viewer: "editor", canPublish: true, ruleViolationAtSave: true });
    rollFrom = (await mockLog()).length;
    await openOverview(ROLL);
    await waitFor(rollLine("bad"), 20000);
    const m = await evaluate(`const e = ${rollLine("bad")}; return { t: e?.textContent.trim(), c: e ? getComputedStyle(e).color : null, ok: !!${rollLine("ok")} };`);
    const log = (await mockLog()).slice(rollFrom);
    const rel = log.some((l) => l.path === `/api/schedule/weeks/${W4}/edit-lock/release`);
    check(
      "G398 规则不过（409 rule_violation）⇒ 不存、红字原文，放锁",
      m.t === "Week 4 (Dec 13 – Dec 19) could not be auto-filled: rule problems. Use Auto-fill to do it by hand." && m.c === "rgb(252, 165, 165)" && !m.ok && rel,
      JSON.stringify({ ...m, rel }),
    );
  });
  await maybe("G398 第 2 周那一行：发过 ⇒「Sent for confirmation … Answers close … Publish on Friday.」；空的没发 ⇒「Not sent — the week was empty.」", async () => {
    await ctl({ reset: true, viewer: "editor", canPublish: true, confirmMeta: { "2026-11-29": { sent_at: "2026-11-25T17:00:00+00:00", deadline: "2026-11-26T20:00:00+00:00" } } });
    await openOverview();
    const a = await evaluate(`return document.querySelector('[data-ov-week="2026-11-29"] [data-ov-week-note]')?.textContent.trim() ?? null;`);
    await ctl({ confirmMeta: { "2026-11-29": { sent_at: null, empty_draft: true } } });
    await openOverview();
    const b = await evaluate(`return document.querySelector('[data-ov-week="2026-11-29"] [data-ov-week-note]')?.textContent.trim() ?? null;`);
    check(
      "G398 第 2 周那一行：发过 ⇒「Sent for confirmation … Answers close … Publish on Friday.」；空的没发 ⇒「Not sent — the week was empty.」",
      a === "Sent for confirmation Wed Nov 25, 9:00 AM. Answers close Thu Nov 26, 12:00 PM. Publish on Friday." && b === "Not sent — the week was empty.",
      JSON.stringify({ a, b }),
    );
  });
  await maybe("G398 只能批假的人（approver）打开：不排、不占锁、没有第 2 周那一行", async () => {
    await ctl({ reset: true, viewer: "approver" });
    rollFrom = (await mockLog()).length;
    await openOverview(ROLL);
    await sleep(2500);
    const log = (await mockLog()).slice(rollFrom);
    const note = await evaluate(`return document.querySelectorAll('[data-ov-week-note]').length;`);
    check("G398 只能批假的人（approver）打开：不排、不占锁、没有第 2 周那一行", log.length === 0 && note === 0, JSON.stringify({ log: log.map((l) => l.path), note }));
  });

  await bGroupChecks();
  await responsesCardChecks();
  await g411Checks();
  await g411SwitchChecks();
  await g427Checks();
  await g435Checks();

  // ── 手机 390 ──（带 roll=1：绿字那一行也不能撑宽页面）
  await ctl({ reset: true, viewer: "editor", canPublish: true });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  if (!skipAll && !(await openOverview(ROLL))) skipAll = true;
  await waitFor(rollLine("ok"), 20000);
  await maybe("手机 390：没有横向滚动条、How to use 在最底", async () => {
    await sleep(500);
    const m = await evaluate(`const h = document.querySelector('${SEL.howTo}'); const d = document.documentElement; // 收起的 <details> 里的列表项在新版 Chrome 里照样有尺寸（content-visibility 藏着）⇒ How to use 自己的子孙不算。
    const bottom = Math.max(...[...document.querySelectorAll('${SEL.root} *')].filter((e) => !h || !h.contains(e)).map((e) => e.getBoundingClientRect().bottom)); return { sw: d.scrollWidth, cw: d.clientWidth, how: !!h, howBottom: h ? Math.round(h.getBoundingClientRect().bottom) : null, maxBottom: Math.round(bottom) };`);
    check("手机 390：没有横向滚动条、How to use 在最底", m.sw <= m.cw && m.how && m.howBottom >= m.maxBottom - 1, JSON.stringify(m));
  });
  await cdp("Emulation.clearDeviceMetricsOverride");
}

// ── 56 Responses 卡（旧 Staff Schedule 搬来，Annie 2026-12-03「以前的所有功能都必须保留」；05 派 b2）──
// 做法全照旧卡：草稿周的请求 Approve / Decline 点了就存（05 定不改）；发布后的换班先暂存按 Save（旧页 sch 套在测）。
async function responsesCardChecks() {
  const SEED_MOVE = [{ week_start: "2026-11-29", id: 85, kind: "move", status: "pending", from: { employee_id: 4, name: "ZZ Test Jing" }, my_slot: { id: 99901, date: "2026-12-04", shift_type: "close", start_time: "13:00", end_time: "21:30" }, their_slot: null, peer: null, date: "2026-12-05", shift_type: "close", peer_timed_out: false, created_at: "2026-11-24T18:00:00+00:00", decided_at: null }];
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [],
    people: { "2026-11-29": [{ employee_id: 4, answer: "wants_changes" }, { employee_id: 2, answer: "no_answer" }] }, seedChange: SEED_MOVE });
  if (!(await openOverview())) return;
  await maybe("56 Responses 卡：发过确认的周（11/22 已发布）和有回应的周（11/29）各一张浅色卡，每人 Answer、What they asked；没发过、没人回的周不出", async () => {
    await waitFor("document.querySelector('[data-responses] [data-approve]')", 8000);
    const m = await evaluate(`const cards = [...document.querySelectorAll('[data-responses]')]; const c = cards.find((x) => x.querySelector('h2')?.textContent.includes('11/29'));
      const row = (id) => c?.querySelector('[data-response="' + id + '"]')?.textContent.replace(/\\s+/g, ' ').trim();
      return { n: cards.length, weeks: cards.map((x) => x.querySelector('h2')?.textContent.trim()), title: c?.querySelector('h2')?.textContent.trim(), jing: row(4), lizzie: row(2),
        bg: c ? getComputedStyle(c).backgroundColor : null, ref: getComputedStyle(document.querySelector('[data-how-to-use]')).backgroundColor,
        approve: !!c?.querySelector('[data-approve="85"]') };`);
    check("56 Responses 卡：发过确认的周（11/22 已发布）和有回应的周（11/29）各一张浅色卡，每人 Answer、What they asked；没发过、没人回的周不出",
      m.n === 2 && m.weeks.join("|") === "Responses · week of 11/22|Responses · week of 11/29" && m.title === "Responses · week of 11/29" && /Wants changes/.test(m.jing ?? "") && /Waiting for you|agreed/.test(m.jing ?? "") && /No answer yet/.test(m.lizzie ?? "") && m.bg === m.ref && m.approve,
      JSON.stringify(m));
  });
  await maybe("56 草稿周请求：Approve 点了就存（POST approve 一次），整段重读后这条不在了", async () => {
    const before = (await mockLog()).length;
    await evaluate("document.querySelector('[data-responses] [data-approve=\"85\"]')?.click(); return 1;");
    await waitFor("!document.querySelector('[data-approve=\"85\"]')", 8000);
    const posts = (await mockLog()).slice(before).filter((x) => x.method === "POST" && /confirmation-requests\/85\/approve$/.test(x.path));
    const bar = await evaluate("return document.querySelector('[data-ov-change-requests]')?.textContent ?? '';");
    check("56 草稿周请求：Approve 点了就存（POST approve 一次），整段重读后这条不在了", posts.length === 1 && /^Shift change requests1(?!\d)/.test(bar) /* leave-prominent L3：数是红色气泡 */, JSON.stringify({ posts: posts.length, bar }));
  });
  await maybe("56 有没存的排班改动时点 Approve：拦下、红框说先存，不调接口", async () => {
    await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [],
      people: { "2026-11-29": [{ employee_id: 4, answer: "wants_changes" }] }, seedChange: SEED_MOVE });
    if (!(await openOverview())) throw new Error("overview did not open");
    await waitFor("document.querySelector('[data-responses] [data-approve=\"85\"]')", 8000);
    const mv = await pickDraftMove();
    if (!mv) throw new Error("no draft-week shift to move");
    await drag(`[data-ov-shift="${mv.key}"]`, `[data-ov-cell="null|${mv.date}"]`);
    if (!(await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000))) throw new Error("draft change did not show");
    const before = (await mockLog()).length;
    await evaluate("document.querySelector('[data-responses] [data-approve=\"85\"]')?.click(); return 1;");
    await sleep(600);
    const posts = (await mockLog()).slice(before).filter((x) => /confirmation-requests/.test(x.path));
    const err = await evaluate("return document.querySelector('[data-ov-edit-error]')?.textContent ?? '';");
    check("56 有没存的排班改动时点 Approve：拦下、红框说先存，不调接口", posts.length === 0 && /Save or discard your schedule changes first/.test(err), JSON.stringify({ posts: posts.length, err }));
  });
  // 0f 2026-12-11：换班里的班被排班的人删掉，后端自动关（closed_reason shift_removed）⇒ 照 other_swap / week_started 一样写一句灰字。
  await maybe("56 发布后换班被关：班被删掉（shift_removed）写 Closed: a shift in this swap was removed from the schedule", async () => {
    const SEED_SWAP = [{ week_start: "2026-11-22", id: 86, kind: "swap", status: "closed", after_publish: true, closed_reason: "shift_removed",
      from: { employee_id: 4, name: "ZZ Test Jing" }, my_slot: { id: 99902, date: "2026-11-24", shift_type: "close", start_time: "13:00", end_time: "21:30" },
      their_slot: { id: 99903, date: "2026-11-25", shift_type: "open", start_time: "06:00", end_time: "14:00" }, peer: { employee_id: 2, name: "ZZ Test Lizzie" },
      date: null, shift_type: null, peer_timed_out: false, created_at: "2026-11-20T18:00:00+00:00", decided_at: "2026-11-21T18:00:00+00:00" }];
    const slotH = (date, shift_type) => ({ date, shift_type, start_time: shift_type === "open" ? "06:00" : "13:00", end_time: shift_type === "open" ? "14:00" : "21:30" });
    await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [], seedChange: SEED_SWAP,
      people: { "2026-11-22": [{ employee_id: 4, answer: "accepted" }] },
      history: { "2026-11-22|4": [{ id: 1, at: "2026-11-21T18:00:00+00:00", kind: "request_closed_shift_removed", by: "ZZ Test Max", by_kind: "staff", lines: [], channels: [],
        request_kind: "swap", from_slot: slotH("2026-11-24", "close"), request: slotH("2026-11-25", "open"), peer: "ZZ Test Lizzie", requester: "ZZ Test Jing" }] } });
    if (!(await openOverview())) throw new Error("overview did not open");
    await waitFor("document.querySelector('[data-swap-id=\"86\"]')", 8000);
    const t = await evaluate("return document.querySelector('[data-swap-id=\"86\"]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '';");
    check("56 发布后换班被关：班被删掉（shift_removed）写 Closed: a shift in this swap was removed from the schedule",
      t.includes("Closed: a shift in this swap was removed from the schedule") && !t.includes("Closed when published"), t);
    // 往来记录：新事件 request_closed_shift_removed 写一句灰字（同 other_swap 的写法）。
    await waitFor("document.querySelector('[data-history-toggle=\"4\"]')", 8000);
    await evaluate("document.querySelector('[data-history-toggle=\"4\"]')?.click(); return 1;");
    await waitFor("document.querySelector('[data-history-row=\"4\"] [data-history-event]')", 8000);
    const h = await evaluate("return [...document.querySelectorAll('[data-history-row=\"4\"] [data-history-event]')].map((e) => e.dataset.historyEvent + ' | ' + e.querySelector('[data-history-body]').innerText.replace(/\\s+/g, ' ').trim());");
    check("56 往来记录：request_closed_shift_removed 写 Swap closed — a shift in this swap was removed from the schedule: Jing's … ↔ Lizzie's …",
      h.length === 1 && h[0].startsWith("request_closed_shift_removed | Swap closed — a shift in this swap was removed from the schedule: ZZ Test Jing’s ") && h[0].includes("↔ ZZ Test Lizzie’s "), JSON.stringify(h));
  });
}

// ── B 组（Annie 2026-12-03「以前的所有功能都必须保留」；05 派 61）：旧 /schedule 搬漏的发布框 / 保存 / 名单 / 列头例外 ──
async function bGroupChecks() {
  const cancel = "[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Cancel')?.click(); return 1;";

  // 21 自己那一行在最上面、高亮
  await ctl({ reset: true, viewer: "editor", canPublish: true, meName: "ZZ Test Lizzie" });
  if (!(await openOverview())) return;
  await maybe("B 21 自己那一行（按名字对上）在每周最上面、高亮", async () => {
    const m = await evaluate(`const w = document.querySelector('[data-ov-week="2026-11-29"]'); const top = (id) => w.querySelector('[data-ov-cell^="' + id + '|"]')?.getBoundingClientRect().top ?? 1e9; const me = w.querySelector('[data-me-row]'); return { me: me?.textContent.trim(), bg: me ? getComputedStyle(me).backgroundColor : null, first: [1, 3, 4, 5].every((id) => top(2) < top(id)), rows: document.querySelectorAll('[data-me-row]').length };`);
    check("B 21 自己那一行（按名字对上）在每周最上面、高亮", m.me === "ZZ Test Lizzie" && m.first && m.bg === "rgb(232, 241, 251)" && m.rows === 4, JSON.stringify(m));
  });

  // 25 单独的 + Add employee
  await maybe("B 25 工具条有单独的「+ Add employee」，点了开加人的框", async () => {
    await evaluate("document.querySelector('[data-ov-add-employee]')?.click(); return 1;");
    const ok = await waitFor("[...document.querySelectorAll('[role=dialog]')].some((d) => d.textContent.includes('Add employee') && d.querySelector('input'))", 5000);
    check("B 25 工具条有单独的「+ Add employee」，点了开加人的框", ok);
    await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1;");
    await evaluate(cancel);
    await sleep(300);
  });

  // 47 发布框：没处理完的请求
  await maybe("B 47 第一次 Publish：发布框列出没处理完的请求（发布会关掉并告诉本人）", async () => {
    await evaluate("document.querySelector('[data-ov-publish=\"2026-11-29\"]')?.click(); return 1;");
    await waitFor("document.querySelector('[data-publish-open-requests]')", 8000);
    const t = await evaluate("return document.querySelector('[data-publish-open-requests]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '';");
    check("B 47 第一次 Publish：发布框列出没处理完的请求（发布会关掉并告诉本人）", t.startsWith("1 request is still open. Publishing closes it and tells each person:") && t.includes("ZZ Test Jing: ⇄") && t.includes("ZZ Test Anita"), t);
    await evaluate(cancel);
    await sleep(300);
  });

  // 48 Publish again：整周没变
  await ctl({ unsent: false });
  await maybe("B 48 Publish again 整周没变：「Nothing has changed since the last publish, so no one will be notified.」", async () => {
    await evaluate("document.querySelector('[data-ov-publish=\"2026-11-22\"]')?.click(); return 1;");
    const ok = await waitFor("document.querySelector('[data-publish-nothing-changed]')?.textContent.includes('Nothing has changed since the last publish, so no one will be notified.')", 8000);
    const noOpen = await evaluate("return !document.querySelector('[data-publish-open-requests]');");
    check("B 48 Publish again 整周没变：「Nothing has changed since the last publish, so no one will be notified.」", ok && noOpen);
    await evaluate(cancel);
    await sleep(300);
  });
  await ctl({ unsent: true });
  await maybe("B 48 改过没发（has_unsent_changes = true）⇒ 不出那句", async () => {
    await evaluate("document.querySelector('[data-ov-publish=\"2026-11-22\"]')?.click(); return 1;");
    await waitFor("[...document.querySelectorAll('[role=dialog]')].some((d) => d.textContent.includes('Publish again the week'))", 8000);
    await sleep(800);
    check("B 48 改过没发（has_unsent_changes = true）⇒ 不出那句", await evaluate("return !document.querySelector('[data-publish-nothing-changed]');"));
    await evaluate(cancel);
    await sleep(300);
  });

  // 36 / 38 / 39 / 37 保存栏（rules 清空：别让前面段落留下的规则先拦下这次保存）
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [], ruleViolationAtSave: false });
  if (!(await openOverview())) return;
  await evaluate("window.__scheduleIdleRemindS = 1; return 1;");
  const mv = await pickDraftMove();
  await maybe("B 38 没存满 10 分钟（检查里改成 1 秒）出提醒，不自动存", async () => {
    const before = (await mockLog()).length;
    await drag(`[data-ov-shift="${mv.key}"]`, `[data-ov-cell="null|${mv.date}"]`);
    const ok = await waitFor("document.querySelector('[data-ov-idle-nudge]')", 6000);
    const t = await evaluate("return document.querySelector('[data-ov-idle-nudge]')?.textContent ?? '';");
    const w = await writes(before);
    check("B 38 没存满 10 分钟（检查里改成 1 秒）出提醒，不自动存", ok && t === "You haven't saved for 10 minutes. Click Save to keep your changes; they are not saved automatically." && w.length === 0, JSON.stringify({ t, w: w.length }));
  });
  await ctl({ forceStale: true });
  await maybe("B 39 409 stale：红字 + Reload (drop my changes) / Keep editing；Keep editing 改动还在", async () => {
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    const ok = await waitFor("document.querySelector('[data-ov-stale-reload]') && document.querySelector('[data-ov-stale-keep]')", 10000);
    const t = await evaluate("return document.querySelector('[data-ov-save-error]')?.textContent ?? document.querySelector('[data-ov-saved]')?.textContent ?? document.querySelector('[data-ov-unsaved]')?.textContent ?? 'none';");
    if (!ok) throw new Error(`no stale keys: ${t}`);
    await evaluate("document.querySelector('[data-ov-stale-keep]').click(); return 1;");
    await sleep(300);
    const kept = await evaluate(`return !document.querySelector('[data-ov-save-error]') && !!document.querySelector('${SEL.unsaved}');`);
    check("B 39 409 stale：红字 + Reload (drop my changes) / Keep editing；Keep editing 改动还在", ok && t.includes("Someone else changed this week.") && t.includes("Nothing was saved; your changes are still on the page.") && kept, JSON.stringify({ ok, t, kept }));
  });
  await maybe("B 39 Reload (drop my changes) = 丢掉改动、重读", async () => {
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor("document.querySelector('[data-ov-stale-reload]')", 10000);
    await evaluate("document.querySelector('[data-ov-stale-reload]').click(); return 1;");
    const ok = await waitFor(`!document.querySelector('${SEL.unsaved}') && !document.querySelector('[data-ov-save-error]')`, 8000);
    check("B 39 Reload (drop my changes) = 丢掉改动、重读", ok);
  });
  await ctl({ forceStale: false });

  // 27 / 28 列头单日例外
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [{ id: "m1", type: "max_per_shift_day", enabled: true, params: { max: 1, exceptions: [{ from: "2026-11-30", max: 2, shift_type: "close" }] } }] });
  if (!(await openOverview())) return;
  await maybe("B 28 例外的日子列头灰字「… max 2 today」", async () => {
    const ok = await waitFor("document.querySelector('[data-day-exception=\"2026-11-30\"]')", 10000);
    const t = await evaluate("return document.querySelector('[data-day-exception=\"2026-11-30\"]')?.textContent.trim() ?? '';");
    check("B 28 例外的日子列头灰字「… max 2 today」", ok && /max 2 today$/.test(t), t);
  });
  await maybe("B 27 点列头日期开单日例外的框（同旧 day-rule-dialog）", async () => {
    await evaluate("document.querySelector('[data-day-rule=\"2026-12-01\"]')?.click(); return 1;");
    const ok = await waitFor("document.querySelector('[role=dialog]')?.textContent.includes('2')", 5000);
    check("B 27 点列头日期开单日例外的框（同旧 day-rule-dialog）", ok && (await evaluate("return document.querySelectorAll('[data-day-rule]').length === 28;")));
    await evaluate(cancel);
  });

  // 54 / 55 Send to confirm：每人「N changes」/「Sent to X 时间」+ Send to confirm / Send again；Looks good 的人发送框提醒会重置
  const item = (date) => ({ date, before: "Open 6:00 AM – 2:00 PM", after: "Mid 10:00 AM – 6:00 PM" });
  await ctl({
    reset: true, viewer: "editor", canPublish: true, rules: [],
    pending: { "2026-11-22": [
      { employee_id: 2, name: "ZZ Test Lizzie", items: [item("2026-11-26"), item("2026-11-27")], sent_at: null, sent_by: null, has_login: true },
      { employee_id: 3, name: "ZZ Test Nadia", items: [item("2026-11-27")], sent_at: "2026-11-24T18:05:00+00:00", sent_by: "ZZ Test", has_login: true },
    ] },
    people: { "2026-11-22": [{ employee_id: 3, answer: "accepted" }, { employee_id: 2, answer: "no_answer" }] },
  });
  if (!(await openOverview())) return;
  // A 组 54（照旧 week-grid.tsx:695-730、:759-793）：周卡上每人名字下面「N changes」/ 淡黄「Sent to X 时间」；改过还没发给本人的格子琥珀框
  await maybe("A54 周卡每人一行：Lizzie 名字下「2 changes」、Nadia 淡黄「Sent to ZZ Test Nadia …」；改过的格子琥珀框，没改的没有", async () => {
    await waitFor("document.querySelector('[data-ov-week=\"2026-11-22\"] [data-ov-person-changes=\"2\"]')", 8000);
    const m = await evaluate("const W = document.querySelector('[data-ov-week=\"2026-11-22\"]'); const ch = (k) => W.querySelector('[data-ov-cell=\"' + k + '\"]')?.hasAttribute('data-ov-changed') ?? null; const tag = W.querySelector('[data-ov-person-sent=\"3\"]'); return { changes: W.querySelector('[data-ov-person-changes=\"2\"]')?.textContent.trim(), sent: tag?.textContent.trim(), sentBg: tag ? getComputedStyle(tag).backgroundColor : null, c26: ch('2|2026-11-26'), c27: ch('2|2026-11-27'), n27: ch('3|2026-11-27'), c25: ch('2|2026-11-25'), outline: getComputedStyle(W.querySelector('[data-ov-cell=\"2|2026-11-26\"]')).outlineStyle };");
    check("A54 周卡每人一行：Lizzie 名字下「2 changes」、Nadia 淡黄「Sent to ZZ Test Nadia …」；改过的格子琥珀框，没改的没有",
      m.changes === "2 changes" && /^Sent to ZZ Test Nadia \d{1,2}:\d{2} [AP]M$/.test(m.sent ?? "") && m.sentBg === "rgb(250, 238, 218)" && m.c26 === true && m.c27 === true && m.n27 === true && m.c25 === false && m.outline === "solid",
      JSON.stringify(m));
  });
  await maybe("B 54 Send to confirm 每人一行：没发过「2 changes」+ Send to confirm；发过淡黄「Sent to X 时间」+ Send again", async () => {
    await evaluate("document.querySelector('[data-ov-send=\"2026-11-22\"]')?.click(); return 1;");
    await waitFor("document.querySelectorAll('[data-ov-send-row]').length === 2", 8000);
    const m = await evaluate("const row = (id) => document.querySelector('[data-ov-send-row=\"' + id + '\"]'); const f = (id) => ({ text: row(id)?.textContent.replace(/\\s+/g, ' ').trim(), btn: row(id)?.querySelector('button')?.textContent.trim() }); return { l: f(2), n: f(3), tag: !!row(3)?.querySelector('[data-ov-sent-tag]') };");
    check("B 54 Send to confirm 每人一行：没发过「2 changes」+ Send to confirm；发过淡黄「Sent to X 时间」+ Send again",
      m.l.text.startsWith("ZZ Test Lizzie2 changes") && m.l.btn === "Send to confirm" && m.tag && /^ZZ Test NadiaSent to ZZ Test Nadia \d{1,2}:\d{2}\s[AP]M/.test(m.n.text) && m.n.btn === "Send again", JSON.stringify(m));
  });
  await maybe("B 55 发给回过 Looks good 的人：发送框提醒「… answered Looks good before. Sending this resets the answer …」", async () => {
    await evaluate("document.querySelector('[data-ov-send-row=\"3\"] button')?.click(); return 1;");
    const ok = await waitFor("document.querySelector('[data-answer-reset-note]')", 8000);
    const t = await evaluate("return document.querySelector('[data-answer-reset-note]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '';");
    check("B 55 发给回过 Looks good 的人：发送框提醒「… answered Looks good before. Sending this resets the answer …」", ok && t.startsWith("ZZ Test Nadia answered Looks good before. Sending this resets the answer to No answer"), t);
    await evaluate(cancel);
    await sleep(300);
  });
  await maybe("B 55 没回过 Looks good 的人：没有那句提醒", async () => {
    await evaluate("[...document.querySelectorAll('[role=dialog] button')].find((b) => /^(Close|Cancel)$/.test(b.textContent.trim()))?.click(); return 1;");
    await sleep(300);
    if (!(await evaluate("return !!document.querySelector('[data-ov-send-row=\"2\"]');"))) {
      await evaluate("document.querySelector('[data-ov-send=\"2026-11-22\"]')?.click(); return 1;");
      await waitFor("document.querySelector('[data-ov-send-row=\"2\"]')", 8000);
    }
    await evaluate("document.querySelector('[data-ov-send-row=\"2\"] button')?.click(); return 1;");
    await waitFor("[...document.querySelectorAll('[role=dialog]')].some((d) => d.textContent.includes('ZZ Test Lizzie'))", 8000);
    await sleep(300);
    check("B 55 没回过 Looks good 的人：没有那句提醒", await evaluate("return !document.querySelector('[data-answer-reset-note]');"));
    await evaluate(cancel);
  });

  // 32 Auto-fill 能选排几周
  await ctl({ reset: true, viewer: "editor", rules: [] });
  if (!(await openOverview())) return;
  await maybe("B 32 Auto-fill 有「Which weeks」：默认全部，点 This week 只排一周（标题跟着变）", async () => {
    await evaluate("document.querySelector('[data-ov-autofill]').click(); return 1;");
    await waitFor("document.querySelector('[data-period-weeks]')", 15000);
    const m0 = await evaluate("const g = document.querySelector('[data-period-weeks]'); const pills = [...g.querySelectorAll('button')]; const h = g.closest('[role=dialog]')?.querySelector('h2')?.textContent; return { n: pills.length, labels: pills.map((b) => b.textContent.replace(/\\s+/g, ' ').trim()), h };");
    await evaluate("[...document.querySelectorAll('[data-period-weeks] button')][0].click(); return 1;");
    await sleep(300);
    const h1 = await evaluate("return document.querySelector('[data-period-weeks]').closest('[role=dialog]')?.querySelector('h2')?.textContent;");
    check("B 32 Auto-fill 有「Which weeks」：默认全部，点 This week 只排一周（标题跟着变）",
      m0.n >= 2 && m0.labels[0].startsWith("This week · ") && m0.labels[1].startsWith("2 weeks · ") && h1 !== m0.h && h1 === `Auto-fill ${m0.labels[0].slice("This week · ".length)}`, JSON.stringify({ m0, h1 }));
    await evaluate("[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Cancel')?.click(); return 1;");
    await sleep(300);
  });

  // 43 占着锁 15 分钟没动手、也没有没存的改动 ⇒ 自动放开（检查里改成 2 秒）；有没存的改动不放
  await ctl({ reset: true, viewer: "editor", rules: [] });
  if (!(await openOverview())) return;
  await evaluate("window.__scheduleIdleExitS = 2; return 1;");
  const mv43 = await pickDraftMove();
  await maybe("B 43 有没存的改动：过了时限也不放锁", async () => {
    const before = (await mockLog()).length;
    await drag(`[data-ov-shift="${mv43.key}"]`, `[data-ov-cell="null|${mv43.date}"]`);
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000);
    await sleep(3500);
    const rel = (await mockLog()).slice(before).filter((l) => /\/edit-lock\/release$/.test(l.path));
    const took = (await mockLog()).slice(before).filter((l) => /\/edit-lock$/.test(l.path) && l.method === "POST");
    check("B 43 有没存的改动：过了时限也不放锁", took.length >= 1 && rel.length === 0, JSON.stringify({ took: took.length, rel: rel.length }));
  });
  await maybe("B 43 改回原样（没有没存的改动）、过了时限没动手 ⇒ 自动放锁", async () => {
    const before = (await mockLog()).length;
    await drag(`[data-ov-shift="${mv43.key}"]`, `[data-ov-cell="${mv43.emp}|${mv43.date}"]`);
    const clean = await waitFor(`!document.querySelector('${SEL.unsaved}')`, 8000);
    const ok = await waitFor("true", 100);
    await sleep(3500);
    const rel = (await mockLog()).slice(before).filter((l) => /\/edit-lock\/release$/.test(l.path));
    check("B 43 改回原样（没有没存的改动）、过了时限没动手 ⇒ 自动放锁", clean && ok && rel.length >= 1, JSON.stringify({ clean, rel: rel.map((l) => l.path) }));
  });
  await evaluate("window.__scheduleIdleExitS = undefined; return 1;");
  // ── W2（94）：16 / 17 当场重算空档、50 后半 Publish 旁的空档、22 Test / Not counted、49 没邮箱、Day timeline 读 range 的 counts_for_coverage ──
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [] });
  if (!(await openOverview())) return;
  const W2 = "2026-11-29";
  const gapSet = (w) => evaluate(`return [...document.querySelectorAll('[data-ov-week="${w}"] [data-ov-gap]')].map((g) => g.dataset.ovGap).sort();`);
  const gaps0 = await gapSet(W2);
  const openKey = await evaluate(`const c = document.querySelector('[data-ov-week="${W2}"] [data-ov-cell$="|2026-12-01"]:not([data-ov-cell^="null"]) [data-ov-shift]');
    const all = [...document.querySelectorAll('[data-ov-week="${W2}"] [data-ov-cell$="|2026-12-01"] [data-ov-shift]')];
    const o = all.find((s) => /^Open/.test(s.textContent.trim()) && !s.closest('[data-ov-cell^="null"]'));
    return o ? o.dataset.ovShift : null;`);
  await maybe("W2 16 删掉 Tue 12/1 的 Open（没存）⇒ 这一周当场多一段空档 2:00–8:00，其余空档跟后端一样", async () => {
    await evaluate(`document.querySelector('[data-ov-remove="${openKey}"]').click(); return 1;`);
    await waitFor(`document.querySelector('[data-ov-removed="${openKey}"]')`, 5000);
    await sleep(300);
    const g1 = await gapSet(W2);
    const want = [...gaps0, "2026-12-01 02:00"].sort();
    check("W2 16 删掉 Tue 12/1 的 Open（没存）⇒ 这一周当场多一段空档 2:00–8:00，其余空档跟后端一样", !!openKey && JSON.stringify(g1) === JSON.stringify(want), JSON.stringify({ openKey, gaps0, g1 }));
  });
  await maybe("W2 17 造成空档的那张卡标红，写「This leaves a 6 hour gap (2:00 – 8:00 AM).」", async () => {
    const m = await evaluate(`const c = document.querySelector('[data-ov-removed="${openKey}"]');
      return { red: c?.hasAttribute('data-ov-gap-card'), note: c?.querySelector('[data-gap-note]')?.textContent.trim(), others: document.querySelectorAll('[data-ov-gap-card]').length };`);
    check("W2 17 造成空档的那张卡标红，写「This leaves a 6 hour gap (2:00 – 8:00 AM).」", m.red && m.note === "This leaves a 6 hour gap (2:00 – 8:00 AM)." && m.others === 1, JSON.stringify(m));
  });
  await maybe("W2 50 Publish 左边写「Gap(s): Tue 12/01 · nobody 2:00–8:00 AM (working hours start 2:00 AM)」", async () => {
    const t = await evaluate(`return document.querySelector('[data-ov-week="${W2}"] [data-gap-summary]')?.innerText.replace(/\\s+/g, ' ').trim() ?? '';`);
    check("W2 50 Publish 左边写「Gap(s): Tue 12/01 · nobody 2:00–8:00 AM (working hours start 2:00 AM)」", /^Gaps?:/.test(t) && /Tue 12\/01 · nobody 2:00–8:00 AM ?\(working hours start 2:00 AM\)/.test(t), t);
  });
  await maybe("W2 50 点「Tue 12/01 · nobody …」⇒ Day timeline 选中 12/01", async () => {
    await evaluate(`document.querySelector('[data-ov-week="${W2}"] [data-gap-link="2026-12-01"]').click(); return 1;`);
    const ok = await waitFor(`document.querySelector('[data-ov-day-timeline] [data-day-tab][aria-selected="true"]')?.dataset.dayTab === '2026-12-01'`, 5000);
    check("W2 50 点「Tue 12/01 · nobody …」⇒ Day timeline 选中 12/01", ok);
  });
  await maybe("W2 16 / 17 Undo ⇒ 空档和红卡都没了，回到后端那份", async () => {
    await evaluate(`document.querySelector('[data-ov-undo="${openKey}"]').click(); return 1;`);
    await waitFor(`document.querySelector('[data-ov-shift="${openKey}"]')`, 5000);
    await sleep(300);
    const g2 = await gapSet(W2);
    const red = await evaluate("return document.querySelectorAll('[data-ov-gap-card]').length;");
    check("W2 16 / 17 Undo ⇒ 空档和红卡都没了，回到后端那份", JSON.stringify(g2) === JSON.stringify(gaps0) && red === 0, JSON.stringify({ g2, red }));
  });
  await maybe("W2 17 拖走（换给 Unassigned）也算：原来那张卡标红", async () => {
    await drag(`[data-ov-shift="${openKey}"]`, `[data-ov-cell="null|2026-12-01"]`);
    await sleep(500);
    const m = await evaluate(`const c = document.querySelector('[data-ov-shift="${openKey}"]'); return { red: c?.hasAttribute('data-ov-gap-card'), un: !!c?.closest('[data-ov-cell^="null"]') };`);
    check("W2 17 拖走（换给 Unassigned）也算：原来那张卡标红", m.red && m.un, JSON.stringify(m));
    await drag(`[data-ov-shift="${openKey}"]`, `[data-ov-cell$="|2026-12-01"]:not([data-ov-cell^="null"])`);
  });

  // 22 / 49 / Day timeline：range 员工带 email / is_test / counts_for_coverage（后端 51f92354）
  await ctl({
    reset: true, viewer: "editor", canPublish: true, rules: [],
    empFlags: {
      1: { email: "zztest1@example.com", is_test: true, counts_for_coverage: true },
      2: { email: "", is_test: false, counts_for_coverage: true },
      3: { email: null, is_test: false, counts_for_coverage: true },
      4: { email: "zztest4@example.com", is_test: false, counts_for_coverage: true },
      5: { email: "zztest5@example.com", is_test: false, counts_for_coverage: false },
    },
  });
  if (!(await openOverview())) return;
  await maybe("W2 22 名字下面：Veronica「Test」，Anita「Not counted」，别人没有；Anita 的卡变淡（虚线）", async () => {
    const m = await evaluate(`const wk = document.querySelector('[data-ov-week="${W2}"]');
      const tags = [...wk.querySelectorAll('[data-ov-emp-tag]')].map((t) => ({ who: (t.parentElement.querySelector('span.truncate')?.textContent ?? '').trim(), t: t.textContent.trim() }));
      const anita = [...wk.querySelectorAll('[data-ov-cell^="5|"] [data-ov-shift]')];
      const other = [...wk.querySelectorAll('[data-ov-cell^="2|"] [data-ov-shift]')];
      return { tags, anita: anita.length, faded: anita.filter((s) => s.hasAttribute('data-ov-not-counted')).length, op: anita[0] ? getComputedStyle(anita[0]).opacity : null, other: other.filter((s) => s.hasAttribute('data-ov-not-counted')).length };`);
    const v = m.tags.find((x) => x.who.startsWith("ZZ Test Veronica"));
    const a = m.tags.find((x) => x.who.startsWith("ZZ Test Anita"));
    check("W2 22 名字下面：Veronica「Test」，Anita「Not counted」，别人没有；Anita 的卡变淡（虚线）",
      m.tags.length === 2 && v?.t === "Test" && a?.t === "Not counted" && m.anita > 0 && m.faded === m.anita && m.op === "0.55" && m.other === 0, JSON.stringify(m));
  });
  await maybe("W2 Day timeline 读 range 的 counts_for_coverage：不再多读 GET /api/schedule/employees；Anita 不在时间条里、底下灰字列出", async () => {
    const m = await evaluate(`const c = document.querySelector('[data-ov-day-timeline]');
      return { reads: performance.getEntriesByType('resource').filter((e) => /\\/api\\/schedule\\/employees(\\?|$)/.test(e.name)).length,
        notShown: c.querySelector('[data-not-shown]')?.textContent ?? '', rows: [...c.querySelectorAll('[data-timeline-row]')].map((r) => r.dataset.timelineRow) };`);
    check("W2 Day timeline 读 range 的 counts_for_coverage：不再多读 GET /api/schedule/employees；Anita 不在时间条里、底下灰字列出",
      m.reads === 0 && m.notShown.includes("ZZ Test Anita") && !m.rows.includes("5"), JSON.stringify(m));
  });
  await maybe("W2 49 草稿周 Publish 框：「2 people scheduled this week have no email and won't be emailed: ZZ Test Lizzie, ZZ Test Nadia. Add their email under Employees first.」", async () => {
    await evaluate(`document.querySelector('[data-ov-publish="${W2}"]').click(); return 1;`);
    const ok = await waitFor("document.querySelector('[data-publish-no-email]')", 8000);
    const t = await evaluate("return document.querySelector('[data-publish-no-email]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '';");
    check("W2 49 草稿周 Publish 框：「2 people scheduled this week have no email and won't be emailed: ZZ Test Lizzie, ZZ Test Nadia. Add their email under Employees first.」",
      ok && t === "2 people scheduled this week have no email and won't be emailed: ZZ Test Lizzie, ZZ Test Nadia. Add their email under Employees first.", t);
    await evaluate(cancel);
    await sleep(300);
  });
  await maybe("W2 49 已发布的周（Publish again）不出没邮箱那句（同旧页）", async () => {
    await evaluate("document.querySelector('[data-ov-publish=\"2026-11-22\"]').click(); return 1;");
    await waitFor("[...document.querySelectorAll('[role=dialog]')].some((d) => d.textContent.includes('Publish again the week'))", 8000);
    await sleep(500);
    check("W2 49 已发布的周（Publish again）不出没邮箱那句（同旧页）", await evaluate("return !document.querySelector('[data-publish-no-email]');"));
    await evaluate(cancel);
    await sleep(300);
  });
  await ctl({ empFlags: {} });
  // ── 收尾（94）：23「N h this week」、26 超人数上限琥珀提示、40 409 coverage_gap 逐段写 ──
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [
    { id: "m1", type: "max_per_shift_day", enabled: true, params: { max: 1 } },
    { id: "h1", type: "weekly_hours_alert", enabled: true, params: { hours: 20 } },
  ] });
  if (!(await openOverview())) return;
  await maybe("收尾 23 超每周工时提醒的人：名字下琥珀字「N h this week」，悬停写 You can still save and publish", async () => {
    const ok = await waitFor(`document.querySelector('[data-ov-week="2026-11-29"] [data-over-hours]')`, 8000);
    const m = await evaluate(`const e = document.querySelector('[data-ov-week="2026-11-29"] [data-over-hours]'); return { t: e?.textContent.trim(), title: e?.title };`);
    check("收尾 23 超每周工时提醒的人：名字下琥珀字「N h this week」，悬停写 You can still save and publish", ok && /^\d+(\.\d+)? h this week$/.test(m.t || "") && /You can still save and publish/.test(m.title || ""), JSON.stringify(m));
  });
  await maybe("收尾 26 把 12/1 的 Open 拖给 12/2 别人 ⇒ 12/2 列头「Open 2 (max 1)」，两张 Open 卡琥珀框（没存也标）", async () => {
    const mv = await evaluate(`const wk = document.querySelector('[data-ov-week="2026-11-29"]');
      const open = (d) => [...wk.querySelectorAll('[data-ov-cell$="|' + d + '"]:not([data-ov-cell^="null"]) [data-ov-shift]')].find((s) => /^Open/.test(s.textContent.trim()));
      const a = open('2026-12-01'), b = open('2026-12-02'); if (!a || !b) return null;
      const bEmp = b.closest('[data-ov-cell]').dataset.ovCell.split('|')[0];
      const target = [...wk.querySelectorAll('[data-ov-cell$="|2026-12-02"]')].find((c) => !c.dataset.ovCell.startsWith('null') && !c.dataset.ovCell.startsWith(bEmp + '|'));
      return { key: a.dataset.ovShift, other: b.dataset.ovShift, to: target.dataset.ovCell };`);
    await drag(`[data-ov-shift="${mv.key}"]`, `[data-ov-cell="${mv.to}"]`);
    const ok = await waitFor(`document.querySelector('[data-over-cap="2026-12-02|open"]')`, 5000);
    const m = await evaluate(`return { head: document.querySelector('[data-over-cap="2026-12-02|open"]')?.textContent.trim(),
      a: document.querySelector('[data-ov-shift="${mv.key}"]')?.hasAttribute('data-slot-over-cap'), b: document.querySelector('[data-ov-shift="${mv.other}"]')?.hasAttribute('data-slot-over-cap'),
      n: document.querySelectorAll('[data-slot-over-cap]').length };`);
    check("收尾 26 把 12/1 的 Open 拖给 12/2 别人 ⇒ 12/2 列头「Open 2 (max 1)」，两张 Open 卡琥珀框（没存也标）", ok && m.head === "Open 2 (max 1)" && m.a && m.b && m.n === 2, JSON.stringify({ mv, m }));
    await evaluate(`document.querySelector('[data-ov-discard]')?.click(); return 1;`);
    await waitFor(`!document.querySelector('${SEL.unsaved}')`, 5000);
  });

  // 40：已发布的周删掉一个 Open ⇒ 后端（mock）409 coverage_gap
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [] });
  if (!(await openOverview())) return;
  const pubOpen = await evaluate(`const wk = document.querySelector('[data-ov-week="2026-11-22"]');
    const s = [...wk.querySelectorAll('[data-ov-cell$="|2026-11-27"]:not([data-ov-cell^="null"]) [data-ov-shift]')].find((x) => /^Open/.test(x.textContent.trim()));
    return s ? s.dataset.ovShift : null;`);
  await maybe("收尾 40 已发布的周删 Fri 11/27 Open、Save 被 409 coverage_gap 拒 ⇒ 红字照旧 + 逐段「Fri 11/27, 2:00–8:00 AM is not covered — caused by your change to ZZ Test …'s Open shift.」", async () => {
    await evaluate(`document.querySelector('[data-ov-remove="${pubOpen}"]').click(); return 1;`);
    await waitFor(`document.querySelector('[data-ov-removed="${pubOpen}"]')`, 5000);
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    const ok = await waitFor("document.querySelector('[data-ov-save-error] [data-rejected-gaps]')", 8000);
    const m = await evaluate(`const e = document.querySelector('[data-ov-save-error]'); return { head: e?.firstChild?.textContent ?? '', lines: [...(e?.querySelectorAll('[data-rejected-gaps] li') ?? [])].map((l) => l.textContent.trim()) };`);
    check("收尾 40 已发布的周删 Fri 11/27 Open、Save 被 409 coverage_gap 拒 ⇒ 红字照旧 + 逐段「Fri 11/27, 2:00–8:00 AM is not covered — caused by your change to ZZ Test …'s Open shift.」",
      ok && /^Not saved: .+ Nothing was saved; your changes are still on the page\.$/.test(m.head) && m.lines.length === 1 && /^Fri 11\/27, 2:00–8:00 AM is not covered — caused by your change to ZZ Test \w+'s Open shift\.$/.test(m.lines[0]), JSON.stringify(m));
  });
  await maybe("收尾 40 又改了页面（红字收起）⇒「Your last Save was refused because of these gaps…」那几段照样留着；Discard 就没了", async () => {
    const mv = await pickDraftMove();
    await drag(`[data-ov-shift="${mv.key}"]`, `[data-ov-cell="null|${mv.date}"]`);
    const ok = await waitFor("document.querySelector('[data-save-rejected] [data-rejected-gaps] li')", 5000);
    const t = await evaluate("return document.querySelector('[data-save-rejected]')?.firstChild?.textContent.trim() ?? '';");
    await evaluate(`document.querySelector('[data-ov-discard]')?.click(); return 1;`);
    const gone = await waitFor("!document.querySelector('[data-save-rejected]') && !document.querySelector('[data-rejected-gaps]')", 5000);
    check("收尾 40 又改了页面（红字收起）⇒「Your last Save was refused because of these gaps…」那几段照样留着；Discard 就没了", ok && t === "Your last Save was refused because of these gaps. Fix them, then click Save again." && gone, JSON.stringify({ ok, t, gone }));
  });

  // ── W1 20（照旧 SV:561-605）：拖名字格左边的 ⠿ 排员工顺序；先暂存，页底 Save 才 PUT /api/schedule/employees/order ──
  const rowIds = () => evaluate("return [...document.querySelector('[data-ov-week] ').querySelectorAll('[data-person-row]')].map((r) => Number(r.dataset.personRow));");
  await ctl({ reset: true, viewer: "editor", rules: [] });
  if (!(await openOverview())) return;
  await maybe("W1 20 拖员工排序：拖了先排在页面上（琥珀框、Not saved yet 写 staff order changed、不调接口）；Save ⇒ PUT employees/order 新顺序、绿字 Saved、琥珀框没了", async () => {
    const ids0 = await rowIds();
    const before = (await mockLog()).length;
    const r = await drag(`[data-row-handle="${ids0[2]}"]`, `[data-person-row="${ids0[0]}"]`);
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 5000);
    const ids1 = await rowIds();
    const unsaved = await evaluate(`return document.querySelector('${SEL.unsaved}')?.textContent || '';`);
    const moved = await evaluate("return document.querySelectorAll('[data-ov-week] [data-row-moved]').length;");
    const w0 = (await writes(before)).length;
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    const saved = await waitFor(`document.querySelector('${SEL.saved}')`, 8000);
    const puts = (await writes(before)).filter((l) => l.path === "/api/schedule/employees/order");
    const ranges = (await writes(before)).filter((l) => l.path === "/api/schedule/range/changes");
    const ids2 = await rowIds();
    const movedAfter = await evaluate("return document.querySelectorAll('[data-row-moved]').length;");
    const want = [ids0[2], ids0[0], ids0[1], ...ids0.slice(3)];
    check("W1 20 拖员工排序：拖了先排在页面上（琥珀框、Not saved yet 写 staff order changed、不调接口）；Save ⇒ PUT employees/order 新顺序、绿字 Saved、琥珀框没了",
      r === "ok" && JSON.stringify(ids1) === JSON.stringify(want) && /staff order changed/.test(unsaved) && moved >= 1 && w0 === 0 &&
        saved && puts.length === 1 && JSON.stringify(puts[0].body.employee_ids) === JSON.stringify(want) && ranges.length === 0 &&
        JSON.stringify(ids2) === JSON.stringify(want) && movedAfter === 0,
      JSON.stringify({ r, ids0, ids1, unsaved, moved, w0, saved, puts: puts.map((p) => p.body), ranges: ranges.length, ids2, movedAfter }));
  });
  await maybe("W1 20 拖了再 Discard ⇒ 回到存好的顺序、不调接口", async () => {
    const ids0 = await rowIds();
    const before = (await mockLog()).length;
    await drag(`[data-row-handle="${ids0[3]}"]`, `[data-person-row="${ids0[1]}"]`);
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 5000);
    await evaluate("document.querySelector('[data-ov-discard]').click(); return 1;");
    await waitFor(`!document.querySelector('${SEL.unsaved}')`, 5000);
    await sleep(500);
    const ids1 = await rowIds();
    const puts = (await writes(before)).filter((l) => l.path === "/api/schedule/employees/order");
    check("W1 20 拖了再 Discard ⇒ 回到存好的顺序、不调接口", JSON.stringify(ids1) === JSON.stringify(ids0) && puts.length === 0, JSON.stringify({ ids0, ids1, puts: puts.length }));
  });
  await maybe("W1 20 拖班卡到名字格不算排序；拖员工行到格子里不挪班", async () => {
    const ids0 = await rowIds();
    const before = (await mockLog()).length;
    const cell = await evaluate("return document.querySelector('[data-ov-week] [data-ov-cell]')?.dataset.ovCell;");
    await drag(`[data-row-handle="${ids0[2]}"]`, `[data-ov-cell="${cell}"]`);
    await sleep(400);
    const dirty = await evaluate(`return !!document.querySelector('${SEL.unsaved}');`);
    check("W1 20 拖班卡到名字格不算排序；拖员工行到格子里不挪班", !dirty && (await writes(before)).length === 0, JSON.stringify({ dirty }));
  });

  // ── W1 9：改时间小窗在浅色总览上用浅色（白底、Done 灰绿、Cancel 白），句子说 Save 在下面 ──
  await maybe("W1 9 改时间小窗浅色：白底深字、Done 灰绿 #6b8e74、提示写 Save at the bottom", async () => {
    await openOverview();
    const key = await evaluate("return document.querySelector('[data-ov-week] [data-ov-cell] [data-ov-shift]')?.dataset.ovShift ?? null;");
    await evaluate(`document.querySelector('[data-ov-shift="${key}"] [data-ov-time]').click(); return 1;`);
    await waitFor("document.querySelector('[data-time-popup]')", 5000);
    const st = await evaluate(`
      const box = document.querySelector('[data-time-popup]');
      return { bg: getComputedStyle(box).backgroundColor, ink: getComputedStyle(box).color,
        done: getComputedStyle(document.querySelector('[data-time-popup-done]')).backgroundColor,
        text: box.textContent };`);
    await evaluate("document.querySelector('[data-time-popup-cancel]').click(); return 1;");
    await waitFor("!document.querySelector('[data-time-popup]')", 3000);
    check("W1 9 改时间小窗浅色：白底深字、Done 灰绿 #6b8e74、提示写 Save at the bottom",
      st.bg === "rgb(255, 255, 255)" && st.ink === "rgb(26, 26, 26)" && st.done === "rgb(107, 142, 116)" && /Save at the bottom/.test(st.text),
      JSON.stringify(st));
  });

  // ── W1 13（照旧 week-grid 点选换人；只在手机上）：点卡片 = 选中（不开弹窗），点格子 = 挪过去 ──
  await ctl({ reset: true, viewer: "editor", rules: [] });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  try {
    if (!(await openOverview())) return;
    const mv = await pickDraftMove();
    await maybe("W1 13 手机：点卡片 ⇒ 选中（不开弹窗、底部提示条）；再点同一天 Unassigned 那格 ⇒ 班挪过去、标 moved、不调接口", async () => {
      const before = (await mockLog()).length;
      const handleShown = await evaluate("const h = document.querySelector('[data-row-handle]'); return h ? getComputedStyle(h).display !== 'none' : false;");
      await evaluate(`document.querySelector('[data-ov-shift="${mv.key}"]').click(); return 1;`);
      await sleep(300);
      const dlg = await evaluate("return !!document.querySelector('[data-ov-types]') || !!document.querySelector('[data-ov-apply-shift]');");
      const picked = await evaluate(`return document.querySelector('[data-ov-shift="${mv.key}"]')?.hasAttribute('data-ov-picked');`);
      const bar = await evaluate("return document.querySelector('[data-ov-pick-bar]')?.textContent || '';");
      await evaluate(`document.querySelector('[data-ov-cell="null|${mv.date}"]').click(); return 1;`);
      const moved = await waitFor(`document.querySelector('[data-ov-cell="null|${mv.date}"] [data-ov-shift="${mv.key}"]')`, 5000);
      const mark = await evaluate(`return document.querySelector('[data-ov-shift="${mv.key}"] [data-ov-mark]')?.textContent || '';`);
      const barGone = await evaluate("return !document.querySelector('[data-ov-pick-bar]');");
      const w = (await writes(before)).filter((l) => l.path === "/api/schedule/range/changes");
      check("W1 13 手机：点卡片 ⇒ 选中（不开弹窗、底部提示条）；再点同一天 Unassigned 那格 ⇒ 班挪过去、标 moved、不调接口",
        !handleShown && !dlg && picked && /tap a cell to move it/.test(bar) && moved && /moved/.test(mark) && barGone && w.length === 0,
        JSON.stringify({ mv, handleShown, dlg, picked, bar, moved, mark, barGone, w: w.length }));
      await evaluate("document.querySelector('[data-ov-discard]')?.click(); return 1;");
      await waitFor(`!document.querySelector('${SEL.unsaved}')`, 5000);
    });
    await maybe("W1 13 手机：选中后点提示条 Edit shift ⇒ 开改班弹窗；Cancel ⇒ 取消选中", async () => {
      await sleep(500);
      await evaluate(`document.querySelector('[data-ov-shift="${mv.key}"]').click(); return 1;`);
      await waitFor("document.querySelector('[data-ov-pick-bar]')", 3000);
      await evaluate("document.querySelector('[data-ov-pick-cancel]').click(); return 1;");
      await sleep(200);
      const cancelled = await evaluate("return !document.querySelector('[data-ov-pick-bar]') && !document.querySelector('[data-ov-picked]');");
      await evaluate(`document.querySelector('[data-ov-shift="${mv.key}"]').click(); return 1;`);
      await waitFor("document.querySelector('[data-ov-pick-edit]')", 3000);
      await evaluate("document.querySelector('[data-ov-pick-edit]').click(); return 1;");
      const dlg = await waitFor("document.querySelector('[data-ov-apply-shift]')", 5000);
      await evaluate("[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Cancel')?.click(); return 1;");
      await sleep(300);
      check("W1 13 手机：选中后点提示条 Edit shift ⇒ 开改班弹窗；Cancel ⇒ 取消选中", cancelled && dlg, JSON.stringify({ cancelled, dlg }));
    });
  } finally {
    await cdp("Emulation.clearDeviceMetricsOverride");
  }
  await maybe("W1 13 电脑：点卡片照旧开改班弹窗，不选中", async () => {
    await openOverview();
    const key = await evaluate("return document.querySelector('[data-ov-week] [data-ov-cell] [data-ov-shift]')?.dataset.ovShift ?? null;");
    await evaluate(`document.querySelector('[data-ov-shift="${key}"]').click(); return 1;`);
    const dlg = await waitFor("document.querySelector('[data-ov-apply-shift]')", 5000);
    const picked = await evaluate("return !!document.querySelector('[data-ov-picked]') || !!document.querySelector('[data-ov-pick-bar]');");
    await evaluate("[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Cancel')?.click(); return 1;");
    await sleep(300);
    check("W1 13 电脑：点卡片照旧开改班弹窗，不选中", dlg && !picked, JSON.stringify({ dlg, picked }));
  });

  // ── W1 51 / 52（照旧 schedule-view.tsx:1447-1465）：已发布的周标题写发布时间；存过改动没 Publish again 写琥珀字提醒 ──
  const headOf = (w) => evaluate(`return document.querySelector('[data-ov-week="${w}"] [data-ov-status]')?.parentElement?.textContent || '';`);
  await maybe("W1 51 / 52 已发布的周：Published · 发布时间（洛杉矶）；has_unsent_changes ⇒「Changes are not sent until you publish again.」；草稿周都没有", async () => {
    await ctl({ reset: true, viewer: "editor", rules: [], publishedAt: "2026-11-21T02:02:00+00:00", unsent: true });
    await openOverview();
    const weeks = await evaluate("return [...document.querySelectorAll('[data-ov-week]')].map((w) => ({ w: w.dataset.ovWeek, pub: /Published/.test(w.querySelector('[data-ov-status]')?.textContent || '') }));");
    const pub = weeks.find((x) => x.pub), draft = weeks.find((x) => !x.pub);
    const hp = pub ? await headOf(pub.w) : "", hd = draft ? await headOf(draft.w) : "";
    await ctl({ reset: true, viewer: "editor", rules: [], publishedAt: "2026-11-21T02:02:00+00:00", unsent: false });
    await openOverview();
    const hp2 = pub ? await headOf(pub.w) : "";
    check("W1 51 / 52 已发布的周：Published · 发布时间（洛杉矶）；has_unsent_changes ⇒「Changes are not sent until you publish again.」；草稿周都没有",
      !!pub && !!draft && hp.includes("Published · 11/20/2026, 6:02:00 PM") && hp.includes("Changes are not sent until you publish again.") &&
        !/6:02:00 PM|not sent until/.test(hd) && hp2.includes("6:02:00 PM") && !hp2.includes("not sent until"),
      JSON.stringify({ weeks, hp, hd, hp2 }));
  });
  await maybe("W1 52 只读的人（approver）看不到「Changes are not sent…」，发布时间照写", async () => {
    await ctl({ reset: true, viewer: "approver", publishedAt: "2026-11-21T02:02:00+00:00", unsent: true });
    await openOverview();
    const all = await evaluate("return [...document.querySelectorAll('[data-ov-week]')].map((w) => w.querySelector('[data-ov-status]')?.parentElement?.textContent || '').join(' | ');");
    check("W1 52 只读的人（approver）看不到「Changes are not sent…」，发布时间照写", all.includes("6:02:00 PM") && !all.includes("not sent until"), all);
  });
}

// ── G411（94）：⚙ Settings / Rules / Employees / + Add employee / Leave types 按当前组
//    （样稿 C7geTZhFNN3WRnE7rW4xaX ③④，Annie 12-03「所有的功能都一样，就是规则空下来我来填」、12-04「G411 确认，动手」）。
/**
 * G427（preview https://claude.ai/artifact/6iAqbrjN6UHDS6C47Dq6ZW ，Annie 2026-12-09「两个都动手」）：⚙ Settings 改班次默认时间，
 * 后端把今天起的班一起改。六种状态：存前琥珀小字、存后绿字 + 已发布周琥珀字、nothing moved、locked、rule_violation 逐条、
 * 总览有没存的班时挡住（那一行不发、草稿不丢）；外加 How to use 那句、清空时间那句。
 */
async function g427Checks() {
  const D = "document.querySelector('[data-schedule-settings]')";
  const NOTE = `${D}?.querySelector('[data-shift-time-note]')`;
  const openSettings = async () => {
    await evaluate(`[...document.querySelectorAll('button[data-ov-edit]')].find((b) => b.textContent.trim() === '⚙ Settings')?.click(); return 1;`);
    return waitFor(`!!${D}?.querySelector('input[aria-label="Open start"]')`, 10000);
  };
  const setOpen = (a, b) => evaluate(`await $setValue(${D}.querySelector('input[aria-label="Open start"]'), '${a}'); await $setValue(${D}.querySelector('input[aria-label="Open end"]'), '${b}'); return 1;`);
  const save = () => evaluate(`${D}.querySelector('[data-settings-save]').click(); return 1;`);
  const putsSince = async (from) => (await mockLog()).slice(from).filter((l) => l.method === "PUT" && l.path.startsWith("/api/settings/schedule/shift-types"));
  const AMBER = "rgb(252, 211, 77)";

  await ctl({ reset: true, viewer: "editor", canPublish: true, canManageLeaveTypes: true, carry: { slots_updated: 9, weeks: [{ week_start: "2026-12-06", status: "published", slots_updated: 4 }, { week_start: "2026-12-13", status: "draft", slots_updated: 5 }] } });
  if (!(await openOverview())) return check("G427 打开总览", false, "overview did not load");
  if (!(await openSettings())) return check("G427 打开 ⚙ Settings（Open 有时间格）", false);

  await maybe("G427 How to use / 说明：第一句改成会跟着改今天起的班，How to use 加改时间那句", async () => {
    const t = await evaluate(`return ${D}.querySelector('[data-settings-defaults]').textContent.replace(/\\s+/g, ' ');`);
    check("G427 How to use / 说明：第一句改成会跟着改今天起的班，How to use 加改时间那句",
      t.includes("Default times pre-fill new shifts. Changing them also moves every shift of that type from today on to the new times, including shifts with their own time; past shifts stay.") &&
        t.includes("To change a shift type’s time, change its default times and press Save: every shift of that type from today on moves to the new time, and past shifts stay as they were. In a published week, staff are not told until you press Publish again on that week.") &&
        !t.includes("pre-fill new shifts only"), t);
  });
  await maybe("G427 ① 改了 Open 时间、没按 Save：那一行下面琥珀小字（没有数字），没发请求", async () => {
    const none = await evaluate(`return !${NOTE};`);
    const from = (await mockLog()).length;
    await setOpen("03:00", "12:00");
    const ok = await waitFor(`${NOTE}?.textContent === 'From today on, every Open shift moves to 3:00 AM – 12:00 PM when you save, including shifts with their own time. Past shifts stay.'`, 5000);
    const color = await evaluate(`return ${NOTE} ? getComputedStyle(${NOTE}).color : null;`);
    check("G427 ① 改了 Open 时间、没按 Save：那一行下面琥珀小字（没有数字），没发请求", none && ok && color === AMBER && (await putsSince(from)).length === 0, JSON.stringify({ none, color, note: await evaluate(`return ${NOTE}?.textContent ?? null;`) }));
  });
  await maybe("G427 ③ 按 Save：一次 PUT open；绿字写改了几个班、哪几周；已发布周琥珀字提醒 Publish again", async () => {
    const from = (await mockLog()).length;
    await save();
    await waitFor(`!!${D}.querySelector('[data-settings-saved]')`, 8000);
    const w = await putsSince(from);
    const m = await evaluate(`const s = ${D}.querySelector('[data-settings-saved]'), u = [...${D}.querySelectorAll('[data-settings-unsent]')];
      return { saved: s?.textContent, green: !!s?.classList.contains('text-emerald-400'), unsent: u.map((e) => e.textContent), uc: u[0] ? getComputedStyle(u[0]).color : null, note: !!${NOTE} };`);
    check("G427 ③ 按 Save：一次 PUT open {03:00, 12:00}；绿字「Saved. Open: 9 shifts from today on moved to 3:00 AM – 12:00 PM (Dec 6–12, Dec 13–19).」；琥珀字「Dec 6–12 is published: … Publish again on that week.」；小字收起",
      w.length === 1 && w[0].path === "/api/settings/schedule/shift-types/open" && w[0].body?.default_start_time === "03:00" && w[0].body?.default_end_time === "12:00" &&
        m.saved === "Saved. Open: 9 shifts from today on moved to 3:00 AM – 12:00 PM (Dec 6–12, Dec 13–19)." && m.green &&
        JSON.stringify(m.unsent) === JSON.stringify(["Dec 6–12 is published: staff aren’t told until you press Publish again on that week."]) && m.uc === AMBER && !m.note,
      JSON.stringify({ w: w.map((l) => [l.path, l.body?.default_start_time, l.body?.default_end_time]), m }));
  });
  await maybe("G427 nothing moved：绿字「Saved. Open: no shifts from today on needed to move.」，没有琥珀字", async () => {
    await ctl({ carry: { slots_updated: 0, weeks: [] } });
    await setOpen("04:00", "12:00");
    await waitFor(`!!${NOTE}`, 5000);
    await save();
    const ok = await waitFor(`${D}.querySelector('[data-settings-saved]')?.textContent === 'Saved. Open: no shifts from today on needed to move.'`, 8000);
    check("G427 nothing moved：绿字「Saved. Open: no shifts from today on needed to move.」，没有琥珀字", ok && (await evaluate(`return !${D}.querySelector('[data-settings-unsent]');`)), await evaluate(`return ${D}.querySelector('[data-settings-saved]')?.textContent ?? null;`));
  });
  await maybe("G427 ④ locked：红字「Shift type not saved — Open: 后端原话」，改动留在页面上", async () => {
    await ctl({ carryFail: "locked" });
    await setOpen("05:00", "12:00");
    await waitFor(`!!${NOTE}`, 5000);
    await save();
    const ok = await waitFor(`${D}.querySelector('[data-settings-error]')?.textContent === 'Shift type not saved — Open: Sam is editing the week of Dec 13–19, so the shifts were not moved to the new time. Try again after they save or leave.'`, 8000);
    const m = await evaluate(`return { v: ${D}.querySelector('input[aria-label="Open start"]').value, dis: ${D}.querySelector('[data-settings-save]').disabled, note: !!${NOTE}, err: ${D}.querySelector('[data-settings-error]')?.textContent ?? null };`);
    check("G427 ④ locked：红字「Shift type not saved — Open: 后端原话（谁在改哪一周）」，改动留在页面上（5:00 AM、小字还在，Save 能再按）", ok && (m.v === "5:00 AM" || m.v === "05:00") && !m.dis && m.note, JSON.stringify(m));
  });
  await maybe("G427 ④ rule_violation：红字后端原话 + 下面逐条「• 违规原句」", async () => {
    await ctl({ carryFail: "rule" });
    await save();
    await waitFor(`/schedule rule/.test(${D}.querySelector('[data-settings-error]')?.textContent ?? '')`, 8000);
    const lines = await evaluate(`return [...${D}.querySelectorAll('[data-settings-error] > div')].map((d) => d.textContent);`);
    check("G427 ④ rule_violation：红字后端原话 + 下面逐条「• 违规原句」", JSON.stringify(lines) === JSON.stringify(["Shift type not saved — Open: This change breaks a schedule rule, so it wasn't saved.", "• Maria: 9 h rest between Thu 12/10 Close and Fri 12/11 Open (needs 10)."]), JSON.stringify(lines));
    await ctl({ carryFail: null });
  });
  await maybe("G427 ⑦ 把时间清空：小字「Clearing the default time doesn’t change any scheduled shifts.」", async () => {
    await evaluate(`for (const l of ['Open start', 'Open end']) { const el = ${D}.querySelector('input[aria-label="' + l + '"]'); el.focus(); await $setValue(el, ''); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); } return 1;`);
    const ok = await waitFor(`${NOTE}?.textContent === 'Clearing the default time doesn’t change any scheduled shifts.'`, 5000);
    check("G427 ⑦ 把时间清空：小字「Clearing the default time doesn’t change any scheduled shifts.」", ok, await evaluate(`return ${NOTE}?.textContent ?? null;`));
  });

  // ⑤ 总览有没存的班：重新打开页面，先拖一个班（只进草稿），再开 Settings 改时间。
  await ctl({ reset: true, viewer: "editor", canPublish: true, canManageLeaveTypes: true });
  if (!(await openOverview())) return check("G427 ⑤ 重新打开总览", false, "overview did not load");
  await maybe("G427 ⑤ 总览有没存的班：改 Open 默认时间，那一行红字、按 Save 不发这一行，页脚红字，总览的草稿还在", async () => {
    const moved = await pickDraftMove();
    if (!moved) throw new Error("no draft-week shift to move");
    await drag(`[data-ov-shift="${moved.key}"]`, `[data-ov-cell="null|${moved.date}"]`);
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000);
    const before = await evaluate(`return document.querySelector('${SEL.unsaved}')?.textContent ?? null;`);
    await openSettings();
    await setOpen("01:00", "07:00");
    const NOTE_TEXT = "You have unsaved shift changes on the schedule. Save or discard them first; the new time changes the same weeks.";
    const note = await waitFor(`${NOTE}?.textContent === ${JSON.stringify(NOTE_TEXT)}`, 5000);
    const red = await evaluate(`return ${NOTE}?.classList.contains('text-red-300') ?? false;`);
    const from = (await mockLog()).length;
    await save();
    const err = await waitFor(`${D}.querySelector('[data-settings-error]')?.textContent === ${JSON.stringify("Shift type not saved — Open: " + NOTE_TEXT)}`, 5000);
    await sleep(800);
    const w = await putsSince(from);
    const after = await evaluate(`return document.querySelector('${SEL.unsaved}')?.textContent ?? null;`);
    check("G427 ⑤ 总览有没存的班：改 Open 默认时间，那一行红字、按 Save 不发这一行，页脚红字，总览的草稿还在（Not saved yet 没变）",
      note && red && err && w.length === 0 && !!before && after === before, JSON.stringify({ note, red, err: await evaluate(`return ${D}.querySelector('[data-settings-error]')?.textContent ?? null;`), w: w.map((l) => l.path), before, after }));
  });
}

async function g411Checks() {
  const ADMIN = `${PAGE}&section=admin_office`;
  const dlg = (sel) => `document.querySelector('${sel}')?.closest('[role=dialog]')`;
  const clickEdit = (label) => evaluate(`[...document.querySelectorAll('button[data-ov-edit]')].find((b) => b.textContent.trim() === ${JSON.stringify(label)})?.click(); return 1;`);
  const closeDialogs = () => evaluate(`document.querySelectorAll('[role=dialog] button[aria-label="Close"]').forEach((b) => b.click()); return 1;`);

  await ctl({ reset: true, viewer: "editor", canPublish: true, canManageLeaveTypes: true, g411: { on: true } });
  if (!(await openOverview(ADMIN))) return check("G411 Admin 组打开总览", false, "overview did not load");

  await maybe("G411 ③ Admin 组 ⚙ Settings：标题「· Admin - Office staff」、最上面 Section name、7 天都 Off 那句、没有班次类型那句、Staff confirmation 写 Shared by both sections", async () => {
    await clickEdit("⚙ Settings");
    const ok = await waitFor("document.querySelector('[data-section-name-input]')", 10000);
    const m = await evaluate(`const d = document.querySelector('[data-schedule-settings]'); return {
      title: d?.querySelector('[data-settings-section-title]')?.textContent ?? '', name: d?.querySelector('[data-section-name-input]')?.value ?? '',
      off: d?.querySelector('[data-settings-hours-all-off]')?.textContent.trim() ?? '', none: d?.querySelector('[data-settings-no-shift-types]')?.innerText ?? '',
      shared: d?.querySelector('[data-settings-confirm-shared]')?.textContent ?? '' };`);
    check("G411 ③ Admin 组 ⚙ Settings：标题「· Admin - Office staff」、最上面 Section name、7 天都 Off 那句、没有班次类型那句、Staff confirmation 写 Shared by both sections",
      ok && /Admin - Office staff/.test(m.title) && m.name === "Admin - Office staff" &&
        m.off === "All days are Off for this section until you set them, so no gaps are checked yet." &&
        /^No shift types in this section yet\./.test(m.none) && /Click \+ Add shift type/.test(m.none) && /^Shared by both sections\./.test(m.shared), JSON.stringify(m));
  });
  await maybe("G411 ③ 组名清空按 Save：红字 Section name can’t be empty.，没发请求", async () => {
    const from = (await mockLog()).length;
    await evaluate(`await $setValue(document.querySelector('[data-section-name-input]'), ''); return 1;`);
    await evaluate(`document.querySelector('[data-schedule-settings] [data-settings-save]').click(); return 1;`);
    const ok = await waitFor(`document.querySelector('[data-schedule-settings] [data-settings-error]')?.textContent.includes('Section name can’t be empty.')`, 5000);
    const w = (await mockLog()).slice(from).filter((l) => l.method === "PUT");
    check("G411 ③ 组名清空按 Save：红字 Section name can’t be empty.，没发请求", ok && w.length === 0, JSON.stringify(w));
  });
  await maybe("G411 ③ 改组名「ZZ Test Office」按 Save：PUT /api/schedule/sections/admin_office {label}，绿字 Saved，标题跟着变", async () => {
    const from = (await mockLog()).length;
    await evaluate(`await $setValue(document.querySelector('[data-section-name-input]'), 'ZZ Test Office'); return 1;`);
    await waitFor(`!!document.querySelector('[data-schedule-settings] [data-settings-unsaved]')`, 5000);
    await evaluate(`document.querySelector('[data-schedule-settings] [data-settings-save]').click(); return 1;`);
    const ok = await waitFor(`!!document.querySelector('[data-schedule-settings] [data-settings-saved]')`, 8000);
    const w = (await mockLog()).slice(from).filter((l) => l.method === "PUT");
    const title = await waitFor(`/ZZ Test Office/.test(document.querySelector('[data-settings-section-title]')?.textContent ?? '')`, 5000);
    // 契约 §2 回包 {"section": {...}}：存好以后名字格照回包的 label（以前当平铺读会变空）。
    const nameAfter = await evaluate("return document.querySelector('[data-section-name-input]')?.value ?? null;");
    check("G411 ③ 改组名「ZZ Test Office」按 Save：PUT /api/schedule/sections/admin_office {label}，绿字 Saved，标题跟着变；回包 {section:{…}} 读对，名字格还是 ZZ Test Office",
      ok && title && nameAfter === "ZZ Test Office" && w.length === 1 && w[0].path === "/api/schedule/sections/admin_office" && w[0].body?.label === "ZZ Test Office", JSON.stringify({ w, nameAfter }));
    await ctl({ g411: { sections: [{ key: "reservation_team", label: "Reservation Team", sort_order: 1, is_active: true }, { key: "admin_office", label: "Admin - Office staff", sort_order: 2, is_active: true }] } });
    await closeDialogs();
  });
  // 契约 §3：Admin 组新建班次 key 后端加 s2_（Open → s2_open）。新加时不勾 Active ⇒ 建好再停用，要用回包的 s2_ key。
  await openOverview(ADMIN);
  await maybe("G411 ③ Admin 组新加班次「Open」不勾 Active 按 Save：POST 带 section=admin_office，停用的 PUT 打到 s2_open（后端回的 key），绿字 Saved", async () => {
    await clickEdit("⚙ Settings");
    await waitFor("document.querySelector('[data-schedule-settings] [data-add-shift-type]')", 10000);
    const from = (await mockLog()).length;
    await evaluate(`document.querySelector('[data-schedule-settings] [data-add-shift-type]').click(); return 1;`);
    await waitFor(`!!document.querySelector('[data-schedule-settings] [data-shift-type-row][data-new]')`, 5000);
    await evaluate(`const r = document.querySelector('[data-schedule-settings] [data-shift-type-row][data-new]'); await $setValue(r.querySelector('input[data-shift-type-name]'), 'Open'); const a = r.querySelector('input[data-shift-type-active]'); if (a.checked) a.click(); return 1;`);
    await evaluate(`document.querySelector('[data-schedule-settings] [data-settings-save]').click(); return 1;`);
    const ok = await waitFor(`!!document.querySelector('[data-schedule-settings] [data-settings-saved]')`, 8000);
    const w = (await mockLog()).slice(from).filter((l) => (l.method === "POST" || l.method === "PUT") && l.path.startsWith("/api/settings/schedule/shift-types"));
    const err = await evaluate("return document.querySelector('[data-schedule-settings] [data-settings-error]')?.textContent ?? '';");
    check("G411 ③ Admin 组新加班次「Open」不勾 Active 按 Save：POST 带 section=admin_office，停用的 PUT 打到 s2_open（后端回的 key），绿字 Saved",
      ok && !err && w.length === 2 && w[0].method === "POST" && /section=admin_office/.test(w[0].query || "") && w[1].method === "PUT" && w[1].path === "/api/settings/schedule/shift-types/s2_open",
      JSON.stringify({ w: w.map((l) => [l.method, l.path, l.query]), err }));
    await closeDialogs();
  });

  await openOverview(ADMIN);
  await maybe("G411 ③ Admin 组 Rules：标题「Rules · Admin - Office staff」，没有规则写「No rules for Admin - Office staff yet. Click + Add rule…」", async () => {
    await clickEdit("Rules");
    const ok = await waitFor("document.querySelector('[data-rules-section]')", 10000);
    const m = await evaluate(`const v = document.querySelector('[data-rules-view]'); return { sec: v?.querySelector('[data-rules-section]')?.textContent ?? '', t: v?.innerText ?? '' };`);
    check("G411 ③ Admin 组 Rules：标题「Rules · Admin - Office staff」，没有规则写「No rules for Admin - Office staff yet. Click + Add rule…」",
      ok && /Admin - Office staff/.test(m.sec) && m.t.includes("No rules for Admin - Office staff yet. Click + Add rule to add one. Rules only use people and shift types from this section."), JSON.stringify(m));
    await closeDialogs();
  });
  await maybe("G411 ③ Admin 组 + Add employee：标题带组名；加「ZZ Test Office」进 Admin 组（Reservation 名单里没有）", async () => {
    await evaluate(`document.querySelector('[data-ov-add-employee]').click(); return 1;`);
    const ok = await waitFor("document.querySelector('[data-add-employee-section]')", 8000);
    const t = await evaluate(`return document.querySelector('[data-add-employee-section]')?.textContent ?? '';`);
    await evaluate(`const d = document.querySelector('[data-add-employee-section]').closest('[role=dialog]'); await $setValue(d.querySelector('input'), 'ZZ Test Office'); $btn('Add', d.querySelector('form') ?? d)?.click(); return 1;`);
    await waitFor("!document.querySelector('[data-add-employee-section]')", 8000);
    const admin = await (await fetch(`${MOCK}/api/schedule/employees?section=admin_office`)).json();
    const resv = await (await fetch(`${MOCK}/api/schedule/employees?section=reservation_team`)).json();
    check("G411 ③ Admin 组 + Add employee：标题带组名；加「ZZ Test Office」进 Admin 组（Reservation 名单里没有）",
      ok && /Admin - Office staff/.test(t) && admin.employees.some((e) => e.name === "ZZ Test Office") && !resv.employees.some((e) => e.name === "ZZ Test Office"), JSON.stringify({ t, admin: admin.employees.map((e) => e.name) }));
  });
  await maybe("G411 Leave types 弹窗写「Leave types: shared by both sections」", async () => {
    await clickEdit("Leave types");
    const ok = await waitFor("document.querySelector('[data-types-shared]')", 8000);
    const t = await evaluate(`return document.querySelector('[data-types-shared]')?.textContent ?? '';`);
    check("G411 Leave types 弹窗写「Leave types: shared by both sections」", ok && /Leave types: shared by both sections/.test(t), t);
    await closeDialogs();
  });

  // ④ 换组：ZZ Test Veronica 本周起还有 Reservation 的班 ⇒ 409 红框；ZZ Test Lizzie 没有 ⇒ 换过去、名单里不见了。
  await ctl({ reset: true, viewer: "editor", canPublish: true, g411: { on: true, futureShifts: { 1: [{ week_start: "2026-12-06", dates: ["2026-12-06", "2026-12-08"] }, { week_start: "2026-12-13", dates: ["2026-12-15"] }] } } });
  await openOverview(`${PAGE}&section=reservation_team`);
  const editTo = async (id, to) => {
    await evaluate(`$btn('Edit', document.querySelector('[data-employee-row="${id}"]')).click(); return 1;`);
    await waitFor(`document.querySelector('[data-employee-section="${id}"]')`, 5000);
    await evaluate(`await $setValue(document.querySelector('[data-employee-section="${id}"]'), ${JSON.stringify(to)}); return 1;`);
    await evaluate(`$btn('Save', document.querySelector('[data-employee-edit="${id}"]')).click(); return 1;`);
  };
  await maybe("G411 ④ Employees：标题带组名、写怎么换组；Edit 里有 Section 下拉", async () => {
    await clickEdit("Employees");
    const ok = await waitFor("document.querySelector('[data-employees-section]')", 10000);
    const m = await evaluate(`return { sec: document.querySelector('[data-employees-section]')?.textContent ?? '', note: document.querySelector('[data-employees-move-note]')?.textContent ?? '' };`);
    check("G411 ④ Employees：标题带组名、写怎么换组；Edit 里有 Section 下拉",
      ok && /Reservation Team/.test(m.sec) && m.note.includes("Each person is in one section. To move someone, click Edit and change Section."), JSON.stringify(m));
  });
  await maybe("G411 ④ 本周起还有班的人换组 ⇒ 409，红框照样稿 ④ 逐周写日子和怎么办，人留在本组", async () => {
    const from = (await mockLog()).length;
    await editTo(1, "admin_office");
    const ok = await waitFor("document.querySelector('[data-future-shifts]')", 8000);
    const m = await evaluate(`const b = document.querySelector('[data-future-shifts]'); return { t: b?.innerText ?? '', weeks: [...(b?.querySelectorAll('[data-future-week]') ?? [])].map((l) => l.textContent.trim()), bg: b ? getComputedStyle(b).backgroundColor : '' };`);
    const put = (await mockLog()).slice(from).find((l) => l.path === "/api/schedule/employees/1");
    check("G411 ④ 本周起还有班的人换组 ⇒ 409，红框照样稿 ④ 逐周写日子和怎么办，人留在本组",
      ok && put?.body?.section === "admin_office" &&
        m.t.startsWith("Can’t move ZZ Test Veronica to Admin - Office staff yet. ZZ Test Veronica still has shifts in Reservation Team from this week on:") &&
        JSON.stringify(m.weeks) === JSON.stringify(["Week of Dec 6: Sun Dec 6, Tue Dec 8", "Week of Dec 13: Tue Dec 15"]) &&
        m.t.includes("What to do: close this box, delete these shifts in Reservation Team or drag them to someone else, and press Save.") &&
        m.t.includes("Past shifts stay in Reservation Team.") && m.bg === "rgb(254, 242, 242)", JSON.stringify({ m, body: put?.body }));
  });
  await maybe("G411 ④ 没有以后的班的人换组：PUT {section: admin_office} 成功，从 Reservation 名单里拿掉", async () => {
    await evaluate(`$btn('Cancel', document.querySelector('[data-employee-edit="1"]'))?.click(); return 1;`);
    await editTo(2, "admin_office");
    const gone = await waitFor(`!document.querySelector('[data-employee-row="2"]') && !document.querySelector('[data-employee-edit="2"]')`, 8000);
    const admin = await (await fetch(`${MOCK}/api/schedule/employees?section=admin_office`)).json();
    check("G411 ④ 没有以后的班的人换组：PUT {section: admin_office} 成功，从 Reservation 名单里拿掉", gone && admin.employees.some((e) => e.id === 2), JSON.stringify(admin.employees.map((e) => e.name)));
    await closeDialogs();
  });
  await ctl({ reset: true });
}

// ── leave-prominent（Annie 2026-12-20「leave的request申请现在太不显眼了，要像message一样显眼而且放大…waiting的数字就像其他未读信息一样用红色带数字的气泡显示」，
//    「两件都动手」L1 A / L3；preview https://claude.ai/artifact/7VttSniL1zQz1gzLVy1jvj ）：白卡片上方一整块，样子照 Dashboard Messages。
//    mock：71 Nadia 11/27 3–5 PM Leave（按小时），72 Jing 11/26–11/27 Sick（整天，那几天有班）；今天 11-25。
async function leaveBlockChecks() {
  const B = "[data-ov-leave-block]";
  await maybe("leave-prominent 大块在白卡片上方（不在卡片里）、是深色外框上的琥珀框、16px 圆角", async () => {
    await waitFor(`document.querySelector('${B} [data-ov-leave-card]')`, 10000);
    const m = await evaluate(`const b = document.querySelector('${B}'); const card = document.querySelector('${SEL.root} section [data-ov-range]')?.closest('section');
      if (!b || !card) return { b: !!b, card: !!card };
      const s = getComputedStyle(b);
      const probe = document.createElement('div'); probe.className = 'border border-[#f5b942]/55'; /* 同一个 Tailwind 类（浏览器可能写成 lab()） */ b.appendChild(probe); const want = getComputedStyle(probe).borderTopColor; probe.remove();
      return { before: !!(b.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING), inside: card.contains(b), above: b.getBoundingClientRect().bottom <= card.getBoundingClientRect().top, radius: s.borderTopLeftRadius, border: s.borderTopColor, want };`);
    check("leave-prominent 大块在白卡片上方（不在卡片里）、是深色外框上的琥珀框、16px 圆角",
      m.before && !m.inside && m.above && m.radius === "16px" && m.border === m.want, JSON.stringify(m));
  });
  await maybe("leave-prominent 标题「Leave requests」18px 粗体白字 + 红色数字气泡 2（#dc3545 白字，22px），How to use、Collapse 都有", async () => {
    const m = await evaluate(`const b = document.querySelector('${B}'); const h = b.querySelector('h2'); const n = b.querySelector('[data-ov-leave-count]'); const hs = getComputedStyle(h), ns = getComputedStyle(n);
      return { title: h.childNodes[0].textContent.trim(), fs: hs.fontSize, fw: hs.fontWeight, color: hs.color, n: n.textContent, bg: ns.backgroundColor, fg: ns.color, h: Math.round(n.getBoundingClientRect().height),
        how: !![...b.querySelectorAll('button')].find((x) => x.textContent.trim() === 'How to use'), col: b.querySelector('[data-ov-leave-collapse]')?.textContent.trim() ?? '', sub: b.textContent.includes('Click a request to approve or reject it.') };`);
    check("leave-prominent 标题「Leave requests」18px 粗体白字 + 红色数字气泡 2（#dc3545 白字，22px），How to use、Collapse 都有",
      m.title === "Leave requests" && m.fs === "18px" && Number(m.fw) >= 700 && m.color === "rgb(255, 255, 255)" && m.n === "2" && m.bg === "rgb(220, 53, 69)" && m.fg === "rgb(255, 255, 255)" && m.h === 22 && m.how && /Collapse/.test(m.col) && m.sub, JSON.stringify(m));
  });
  await maybe("leave-prominent 数 = GET /api/schedule/leave-requests?status=pending（pending_count）", async () => {
    // 读请求看页面实际发的 fetch（performance 条目）。
    const got = await evaluate(`return performance.getEntriesByType('resource').map((e) => e.name).filter((u) => /\\/api\\/schedule\\/leave-requests\\?status=pending/.test(u)).length;`);
    check("leave-prominent 数 = GET /api/schedule/leave-requests?status=pending（pending_count）", got > 0, String(got));
  });
  await maybe("leave-prominent 一条一张卡：红点、名字、类别、日期 / 时段、几天 · 什么时候申请的、那几天有班的红字；Open 是白框普通键（不是蓝）", async () => {
    const m = await evaluate(`const card = (id) => document.querySelector('${B} [data-ov-leave-card="' + id + '"]');
      const one = (id) => { const c = card(id); if (!c) return null; const o = c.querySelector('[data-ov-leave-open]'); const os = getComputedStyle(o);
        return { text: c.innerText.replace(/\\s+/g, ' ').trim(), when: c.querySelector('[data-ov-leave-when]').textContent, meta: c.querySelector('[data-ov-leave-meta]').textContent, shifts: c.querySelector('[data-ov-leave-shifts]')?.textContent ?? null,
          dot: getComputedStyle(c.querySelector('span[aria-hidden]')).backgroundColor, open: o.textContent, openBg: os.backgroundColor }; };
      return { order: [...document.querySelectorAll('${B} [data-ov-leave-card]')].map((c) => c.dataset.ovLeaveCard), n: one(71), j: one(72) };`);
    check("leave-prominent 一条一张卡：红点、名字、类别、日期 / 时段、几天 · 什么时候申请的、那几天有班的红字；Open 是白框普通键（不是蓝）",
      !!m.n && !!m.j && m.order.length === 2 &&
        /ZZ Test Nadia/.test(m.n.text) && /Leave/.test(m.n.text) && m.n.when === "Fri 11/27 · 3:00–5:00 PM" && m.n.meta === "Asked Tue 11/24" && m.n.shifts === null &&
        /ZZ Test Jing/.test(m.j.text) && /Sick/.test(m.j.text) && m.j.when === "Thu 11/26 – Fri 11/27" && m.j.meta === "2 days · Asked Tue 11/24" && m.j.shifts === "Has 2 shifts on these days" &&
        m.n.dot === "rgb(220, 53, 69)" && m.n.open === "Open" && /0\.06\)$/.test(m.n.openBg) /* 白色 6% 透明底，不是蓝色实心 */, JSON.stringify(m));
  });
  await maybe("leave-prominent 点 Open ⇒ 原来的批复框（Approve / Reject）；点卡片本身也打开", async () => {
    await evaluate(`document.querySelector('${B} [data-ov-leave-open="72"]').click(); return 1;`);
    const a = await waitFor(`document.querySelector('[role="dialog"] [data-leave-approve]') && /Jing/.test(document.querySelector('[role="dialog"]').textContent)`, 8000);
    await evaluate(`document.querySelector('[role="dialog"] button[aria-label="Close"]')?.click(); return 1;`);
    await waitFor(`!document.querySelector('[role="dialog"]')`, 5000);
    await evaluate(`document.querySelector('${B} [data-ov-leave-card="71"] [data-ov-leave-when]').click(); return 1;`);
    const b = await waitFor(`document.querySelector('[role="dialog"] [data-leave-approve]') && /Nadia/.test(document.querySelector('[role="dialog"]').textContent)`, 8000);
    await evaluate(`document.querySelector('[role="dialog"] button[aria-label="Close"]')?.click(); return 1;`);
    await waitFor(`!document.querySelector('[role="dialog"]')`, 5000);
    check("leave-prominent 点 Open ⇒ 原来的批复框（Approve / Reject）；点卡片本身也打开", a && b, JSON.stringify({ a, b }));
  });
  await maybe("leave-prominent How to use 点开出说明；Collapse 收起卡片、气泡留着，再点 Show 回来", async () => {
    const m = await evaluate(`const b = document.querySelector('${B}'); const how = [...b.querySelectorAll('button')].find((x) => x.textContent.trim() === 'How to use'); const list = b.querySelector('[data-ov-leave-howto]');
      const h0 = list.hidden; how.click(); await new Promise((r) => setTimeout(r, 150)); const h1 = list.hidden; const txt = list.textContent; how.click();
      const col = b.querySelector('[data-ov-leave-collapse]'); col.click(); await new Promise((r) => setTimeout(r, 150));
      const c1 = { cards: [...b.querySelectorAll('[data-ov-leave-card]')].filter((c) => c.getClientRects().length).length, bubble: !!b.querySelector('[data-ov-leave-count]')?.getClientRects().length, label: col.textContent.trim() };
      col.click(); await new Promise((r) => setTimeout(r, 150));
      return { h0, h1, txt: txt.slice(0, 60), c1, c2: [...b.querySelectorAll('[data-ov-leave-card]')].filter((c) => c.getClientRects().length).length };`);
    check("leave-prominent How to use 点开出说明；Collapse 收起卡片、气泡留着，再点 Show 回来",
      m.h0 && !m.h1 && /waiting for your approval/.test(m.txt) && m.c1.cards === 0 && m.c1.bubble && /Show/.test(m.c1.label) && m.c2 === 2, JSON.stringify(m));
  });
  await maybe("leave-prominent 手机 390：How to use 收进「i」；先露两张、其余「Show 1 more」；卡片占满一行；整页不左右晃", async () => {
    await ctl({ extraLeave: [[904, 2, "2026-12-01", "2026-12-01", "pto", null, null, "ZZ third"]] });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    if (!(await openOverview())) throw new Error("overview did not open");
    await waitFor(`document.querySelectorAll('${B} [data-ov-leave-card]').length === 3`, 10000);
    const m = await evaluate(`const b = document.querySelector('${B}'); const vis = () => [...b.querySelectorAll('[data-ov-leave-card]')].filter((c) => c.getClientRects().length);
      const how = [...b.querySelectorAll('button')].find((x) => x.textContent.trim() === 'How to use'); const i = b.querySelector('[data-phone-info]'); const list = b.querySelector('[data-ov-leave-howto]');
      const r0 = { n: b.querySelector('[data-ov-leave-count]').textContent, how: how.getClientRects().length, i: !!i?.getClientRects().length, list: list.getClientRects().length, shown: vis().length, more: b.querySelector('[data-ov-leave-more]')?.textContent.trim() ?? '',
        full: vis().every((c) => c.getBoundingClientRect().width > b.getBoundingClientRect().width - 30) };
      i.click(); await new Promise((r) => setTimeout(r, 150)); const r1 = list.getClientRects().length; i.click();
      b.querySelector('[data-ov-leave-more]').click(); await new Promise((r) => setTimeout(r, 150));
      return { ...r0, listAfterI: r1, after: vis().length, moreGone: !b.querySelector('[data-ov-leave-more]'), wide: document.documentElement.scrollWidth - window.innerWidth };`);
    check("leave-prominent 手机 390：How to use 收进「i」；先露两张、其余「Show 1 more」；卡片占满一行；整页不左右晃",
      m.n === "3" && m.how === 0 && m.i && m.list === 0 && m.listAfterI > 0 && m.shown === 2 && m.more === "Show 1 more" && m.full && m.after === 3 && m.moreGone && m.wide <= 0, JSON.stringify(m));
    await cdp("Emulation.clearDeviceMetricsOverride");
    await ctl({ extraLeave: [] });
  });
  await maybe("leave-prominent 老后端（leave-requests 404）：大块照样出，用 range 里这一组的（2 条）", async () => {
    await ctl({ queueMissing: true });
    if (!(await openOverview())) throw new Error("overview did not open");
    const ok = await waitFor(`document.querySelectorAll('${B} [data-ov-leave-card]').length === 2`, 10000);
    const n = await evaluate(`return document.querySelector('${B} [data-ov-leave-count]')?.textContent ?? '';`);
    check("leave-prominent 老后端（leave-requests 404）：大块照样出，用 range 里这一组的（2 条）", ok && n === "2", n);
    await ctl({ queueMissing: false });
  });
  await maybe("leave-prominent 没有待批的：整块不出", async () => {
    await ctl({ withdrawLeave: [71, 72] });
    if (!(await openOverview())) throw new Error("overview did not open");
    await sleep(800);
    const has = await evaluate(`return !!document.querySelector('${B}');`);
    check("leave-prominent 没有待批的：整块不出", !has, String(has));
  });
  await ctl({ reset: true, viewer: "editor", canPublish: true });
  await openOverview();
}

// ── G411（d9）：总览最上面的组切换（样稿 C7geTZhFNN3WRnE7rW4xaX ①⑦、Annie 12-04 Q1 A「顶上切换，一次看一组」）。
//    默认顺序：网址 ?section= → 这台电脑上次看的 → 本人所在组 → Reservation；换组写网址 + localStorage；每个接口带 section。
async function g411SwitchChecks() {
  const reads = async () => (await fetch(`${MOCK}/__g411reads`)).json();
  const pressed = () => evaluate(`return document.querySelector('[data-ov-section][aria-pressed=true]')?.dataset.ovSection ?? null;`);
  const clearChoice = async () => {
    await goto(PAGE);
    await evaluate(`localStorage.removeItem('schedule.section'); return 1;`);
  };

  await ctl({ reset: true, viewer: "editor", canPublish: true });
  await maybe("G411 后端没有组（g411 关）：不出组切换", async () => {
    await clearChoice();
    if (!(await openOverview())) throw new Error("overview did not open");
    const has = await evaluate(`return !!document.querySelector('[data-ov-sections]');`);
    check("G411 后端没有组（g411 关）：不出组切换", !has, String(has));
  });

  await ctl({ reset: true, viewer: "editor", canPublish: true, g411: { on: true } });
  await maybe("G411 ① 网址和这台电脑都没选过、本人不在名单：默认 Reservation Team，range 带 section=reservation_team；第二个键是 Admin - Office staff", async () => {
    await clearChoice();
    await ctl({ g411: { reads: [] } });
    if (!(await openOverview())) throw new Error("overview did not open");
    const on = await pressed();
    const labels = await evaluate(`return [...document.querySelectorAll('[data-ov-section]')].map((b) => b.childNodes[0]?.textContent.trim());`);
    const r = await reads();
    const ok = on === "reservation_team" && JSON.stringify(labels) === JSON.stringify(["Reservation Team", "Admin - Office staff"]) &&
      r.some((x) => /^\/api\/schedule\/range\?.*section=reservation_team/.test(x)) && r.some((x) => /^\/api\/schedule\/range\?.*section=all/.test(x));
    check("G411 ① 网址和这台电脑都没选过、本人不在名单：默认 Reservation Team，range 带 section=reservation_team；第二个键是 Admin - Office staff", ok, JSON.stringify({ on, labels, r: r.filter((x) => /range/.test(x)) }));
  });
  await maybe("G411 ⑦ How to use 第一条写两组、一次看一组", async () => {
    const t = await evaluate(`return document.querySelector('${SEL.howTo}')?.textContent ?? '';`);
    check("G411 ⑦ How to use 第一条写两组、一次看一组", t.includes("The schedule has two sections: Reservation Team and Admin - Office staff. Pick one at the top."), t.slice(0, 200));
  });
  await maybe("G411 Admin 组没人：不出周块，出「No one in Admin - Office staff yet.」和没有规则 / 班次类型那句", async () => {
    await goto(`${PAGE}&section=admin_office`);
    const ok = await waitFor(`document.querySelector('[data-ov-section-empty]')`, 20000);
    const m = await evaluate(`return { t: document.querySelector('[data-ov-section-empty]')?.innerText ?? '', weeks: document.querySelectorAll('${SEL.week}').length };`);
    check("G411 Admin 组没人：不出周块，出「No one in Admin - Office staff yet.」和没有规则 / 班次类型那句",
      ok && m.weeks === 0 && m.t.startsWith("No one in Admin - Office staff yet. Click + Add employee to add people to this section.") &&
        m.t.includes("To move someone from Reservation Team, open Employees in Reservation Team and change their Section.") &&
        m.t.includes("This section has no rules, no shift types and no working hours yet"), JSON.stringify(m));
  });

  // ZZ Test Nadia（3）在 Admin 组，她有一条待批的请假 ⇒ 在 Reservation 看时 Admin 键写「· 1 waiting」。
  await ctl({ reset: true, viewer: "editor", canPublish: true, g411: { on: true, sectionOf: { 3: "admin_office" } } });
  // G411 (a)：/schedule?section=别组&week=… 给能管排班的人跳到这里（sch-test 查跳转）；总览照网址选组和起始周。
  await maybe("G411 (a) 打开 /settings/hr?tab=schedule&section=admin_office&week=2026-11-25：选中 Admin 组，第一块周是 11/22（那一周的周日）", async () => {
    await clearChoice();
    if (!(await openOverview(`${PAGE}&section=admin_office&week=2026-11-25`))) throw new Error("overview did not open");
    await waitFor(`document.querySelector('${SEL.week}')`, 10000);
    const m = await evaluate(`return { on: document.querySelector('[data-ov-section][aria-pressed=true]')?.dataset.ovSection ?? null, first: document.querySelector('${SEL.week}')?.dataset.ovWeek ?? null, store: localStorage.getItem('schedule.section') };`);
    check("G411 (a) 打开 /settings/hr?tab=schedule&section=admin_office&week=2026-11-25：选中 Admin 组，第一块周是 11/22（那一周的周日）；不记进这台电脑",
      m.on === "admin_office" && m.first === "2026-11-22" && m.store === null, JSON.stringify(m));
  });
  await maybe("G411 ① 另一组有待批的请假：Admin 键挂红色数字气泡 1（leave-prominent L3，原橙字「· 1 waiting」），当前组的键不挂", async () => {
    await clearChoice();
    if (!(await openOverview())) throw new Error("overview did not open");
    const ok = await waitFor(`document.querySelector('[data-ov-section="admin_office"] [data-ov-section-waiting]')`, 10000);
    const m = await evaluate(`const b = document.querySelector('[data-ov-section="admin_office"] [data-ov-section-waiting]'); return { admin: document.querySelector('[data-ov-section="admin_office"]')?.textContent ?? '', resv: document.querySelector('[data-ov-section="reservation_team"]')?.textContent ?? '', n: b?.textContent ?? '', bg: b ? getComputedStyle(b).backgroundColor : '', fg: b ? getComputedStyle(b).color : '', label: b?.getAttribute('aria-label') ?? '', resvBubble: !!document.querySelector('[data-ov-section="reservation_team"] [data-count-bubble]') };`);
    check("G411 ① 另一组有待批的请假：Admin 键挂红色数字气泡 1（leave-prominent L3，原橙字「· 1 waiting」），当前组的键不挂",
      ok && m.admin === "Admin - Office staff1" && m.n === "1" && m.bg === "rgb(220, 53, 69)" && m.fg === "rgb(255, 255, 255)" && m.label === "1 waiting" && m.resv === "Reservation Team" && !m.resvBubble, JSON.stringify(m));
  });
  // leave-prominent：大块列所有组的待批请假（queue），别的组的卡片写组名；点 Open ⇒ 换到那一组、打开批复框。
  await maybe("leave-prominent 别的组：Reservation 里大块也列 Admin 组 Nadia 那条、写组名；点 Open ⇒ 换到 Admin、批复框打开", async () => {
    await clearChoice();
    if (!(await openOverview())) throw new Error("overview did not open");
    await waitFor(`document.querySelector('[data-ov-leave-card="71"]')`, 10000);
    const m = await evaluate(`const c = document.querySelector('[data-ov-leave-card="71"]'); return { meta: c?.querySelector('[data-ov-leave-meta]')?.textContent ?? '', n: document.querySelector('[data-ov-leave-count]')?.textContent ?? '', cards: document.querySelectorAll('[data-ov-leave-card]').length };`);
    check("leave-prominent 别的组：Reservation 里大块列 Admin 组 Nadia 那条、写组名，气泡 = 两组合计 2", /Admin - Office staff$/.test(m.meta) && m.n === "2" && m.cards === 2, JSON.stringify(m));
    await evaluate(`document.querySelector('[data-ov-leave-open="71"]').click(); return 1;`);
    const ok = await waitFor(`document.querySelector('[data-ov-section="admin_office"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('[role="dialog"] [data-leave-approve]')`, 15000);
    const d = await evaluate(`return document.querySelector('[role="dialog"]')?.textContent ?? '';`);
    check("leave-prominent 别的组：点 Open ⇒ 换到 Admin 组、Nadia 的批复框打开", ok && /Nadia/.test(d), d.slice(0, 160));
    await evaluate(`document.querySelector('[role="dialog"] button[aria-label="Close"]')?.click(); return 1;`);
    await waitFor(`!document.querySelector('[role="dialog"]')`, 5000);
    const own = await evaluate(`return document.querySelector('[data-ov-leave-card="71"] [data-ov-leave-meta]')?.textContent ?? '';`);
    check("leave-prominent 别的组：到了 Admin 组，Nadia 那张卡不再写组名", own !== "" && !/Office staff/.test(own), own);
    // 换组记进了这台电脑：清掉、重新打开（下一项从 Reservation 点 Admin）。
    await clearChoice();
    await openOverview();
  });
  await maybe("G411 ① 点 Admin：网址带 section=admin_office、这台电脑记住，range 带 section=admin_office，名单只有 Admin 的人", async () => {
    await ctl({ g411: { reads: [] } });
    await evaluate(`document.querySelector('[data-ov-section="admin_office"]').click(); return 1;`);
    const ok = await waitFor(`document.querySelector('[data-ov-section="admin_office"]')?.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('${SEL.week}').length > 0`, 15000);
    const m = await evaluate(`return { url: location.search, store: localStorage.getItem('schedule.section'),
      emps: [...new Set([...document.querySelectorAll('${SEL.cell}')].map((c) => c.dataset.ovCell.split('|')[0]).filter((e) => e !== 'null'))] };`);
    const r = await reads();
    check("G411 ① 点 Admin：网址带 section=admin_office、这台电脑记住，range 带 section=admin_office，名单只有 Admin 的人",
      ok && /section=admin_office/.test(m.url) && m.store === "admin_office" && JSON.stringify(m.emps) === JSON.stringify(["3"]) &&
        r.some((x) => /^\/api\/schedule\/range\?.*section=admin_office/.test(x)), JSON.stringify({ m, r: r.filter((x) => /range/.test(x)) }));
    // Responses 卡（weeks/{w}/confirmations）也按组读：后端按 ?section= 回那一组的回应（routers/schedule.py 全局 _section_param）。
    const cf = (await reads()).filter((x) => /\/confirmations/.test(x));
    check("G411 ① Admin 组的 Responses 卡：读 weeks/{w}/confirmations 都带 section=admin_office（不读成 Reservation 的回应）",
      cf.length > 0 && cf.every((x) => /section=admin_office/.test(x)), JSON.stringify(cf));
  });
  await maybe("G411 Admin 组里改动：编辑锁带 section=admin_office；有没存的改动时换组先问「Save your changes first?」", async () => {
    await helpers();
    const from = (await mockLog()).length;
    const mv = await pickDraftMove();
    if (!mv) throw new Error("no draft shift to move in Admin");
    const d = await drag(`[data-ov-shift="${mv.key}"]`, `[data-ov-cell="null|${mv.date}"]`);
    await waitFor(`document.querySelector('${SEL.unsaved}')`, 8000);
    await sleep(800);
    const lock = (await mockLog()).slice(from).filter((l) => /\/edit-lock/.test(l.path) && l.method === "POST");
    await evaluate(`document.querySelector('[data-ov-section="reservation_team"]').click(); return 1;`);
    const ask = await waitFor(`document.querySelector('${SEL.askSave}')`, 5000);
    const still = await pressed();
    check("G411 Admin 组里改动：编辑锁带 section=admin_office；有没存的改动时换组先问「Save your changes first?」",
      d === "ok" && lock.length > 0 && lock.every((l) => /section=admin_office/.test(l.query || "")) && ask && still === "admin_office",
      JSON.stringify({ d, lock: lock.map((l) => l.path + (l.query || "")), ask, still }));
  });
  await maybe("G411 Admin 组 Save：写请求（range save）带 section=admin_office", async () => {
    // 关掉问框，回到页面上按 Save。
    await evaluate(`document.querySelectorAll('[role=dialog] button[aria-label="Close"]').forEach((b) => b.click()); return 1;`);
    await waitFor(`!document.querySelector('${SEL.askSave}')`, 5000);
    const from = (await mockLog()).length;
    await evaluate(`document.querySelector('${SEL.save}').click(); return 1;`);
    await waitFor(`document.querySelector('${SEL.saved}')`, 10000);
    const w = await writes(from);
    check("G411 Admin 组 Save：写请求（range save）带 section=admin_office", w.length > 0 && w.every((l) => /section=admin_office/.test(l.query || "")), JSON.stringify(w.map((l) => l.method + " " + l.path + (l.query || ""))));
  });
  await maybe("G411 ① 重新打开不带 section：用这台电脑上次看的 Admin", async () => {
    if (!(await openOverview())) throw new Error("overview did not open");
    const on = await pressed();
    check("G411 ① 重新打开不带 section：用这台电脑上次看的 Admin", on === "admin_office", String(on));
  });
  await maybe("G411 ① 网址的 section 比这台电脑记的优先", async () => {
    if (!(await openOverview(`${PAGE}&section=reservation_team`))) throw new Error("overview did not open");
    const on = await pressed();
    check("G411 ① 网址的 section 比这台电脑记的优先", on === "reservation_team", String(on));
  });
  await maybe("G411 ① 都没选过、本人（viewer 名字对上 ZZ Test Nadia）在 Admin：默认 Admin，不记进这台电脑", async () => {
    await clearChoice();
    await ctl({ meName: "ZZ Test Nadia" });
    if (!(await openOverview())) throw new Error("overview did not open");
    const ok = await waitFor(`document.querySelector('[data-ov-section="admin_office"]')?.getAttribute('aria-pressed') === 'true'`, 10000);
    const store = await evaluate(`return localStorage.getItem('schedule.section');`);
    check("G411 ① 都没选过、本人（viewer 名字对上 ZZ Test Nadia）在 Admin：默认 Admin，不记进这台电脑", ok && store === null, JSON.stringify({ on: await pressed(), store }));
  });
  await ctl({ reset: true });
}

// ── G435（preview VadCGNZF8VWYFMfSDoD6Cj 第 2、3、4 节，Annie 2026-12-11「动手」；后端 30a67e18）──
//    Employees 框：No account linked + 灰字 + 新说明；Deactivate 先出确认框。总览：停用的人留着的班红框 + Deactivated — reassign，不算覆盖。
async function g435Checks() {
  const clickEdit = (label) => evaluate(`[...document.querySelectorAll('button[data-ov-edit]')].find((b) => b.textContent.trim() === ${JSON.stringify(label)})?.click(); return 1;`);
  const er = (id) => `document.querySelector('[role=dialog] [data-employee-row="${id}"]')`;
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [], g411: { on: true }, g435Unlinked: [2, 3], g435Emails: { 3: "zztest1@example.com" } });
  if (!(await openOverview(`${PAGE}&section=reservation_team`))) return todo("G435 Employees / deactivated shifts");
  await maybe("G435 Employees: No account linked tag + hints + help text", async () => {
    await clickEdit("Employees");
    await waitFor(er(3), 10000);
    const m = await evaluate(`const g = (id) => { const r = document.querySelector('[role=dialog] [data-employee-row="' + id + '"]'); return { tag: r?.querySelector('[data-no-account-tag]')?.textContent ?? null, hint: r?.querySelector('[data-no-account-hint]')?.textContent ?? null }; };
      return { v: g(1), l: g(2), n: g(3), note: document.querySelector('[data-employees-deactivate-note]')?.textContent.replace(/\\s+/g, ' ').trim() ?? '', old: document.querySelector('[role=dialog]').textContent.includes('Deactivated people disappear') };`);
    check("G435 Employees: amber No account linked on unlinked rows only (Lizzie, Nadia), not on Veronica", m.v.tag === null && m.l.tag === "No account linked" && m.n.tag === "No account linked", JSON.stringify(m));
    check("G435 Employees: hint Add this email to their Team account to link it", m.l.hint === "Add this email to their Team account to link it" && m.v.hint === null, JSON.stringify(m.l));
    check("G435 Employees: same email as a linked active row ⇒ already linked to ZZ Test Veronica’s row", m.n.hint === "This email’s account is already linked to ZZ Test Veronica’s row", JSON.stringify(m.n));
    check("G435 Employees: help text replaced with the preview wording", !m.old && m.note === "Deactivating someone removes their shifts from today on in weeks that are not published yet. Shifts in published weeks stay, marked “Deactivated — reassign this shift”, until you give them to someone else. Past shifts stay. “No account linked” means no Team account has this email yet: add the same email to their Team account and it links by itself.", m.note);
  });
  await maybe("G435 Employees: Deactivate asks first (Cancel = no request; Deactivate = PUT is_active false)", async () => {
    let from = (await mockLog()).length;
    await evaluate(`$btn('Deactivate', ${er(2)}).click(); return 1;`);
    const open = await waitFor("!!document.querySelector('[data-deactivate-confirm]')", 5000);
    const t = await evaluate("return document.querySelector('[data-deactivate-confirm]')?.textContent.replace(/\\s+/g, ' ') ?? '';");
    check("G435 Deactivate opens Deactivate ZZ Test Lizzie? with the 3 preview lines",
      open && t.includes("Deactivate ZZ Test Lizzie?") && t.includes("Their shifts from today on in weeks that are not published yet will be removed.") &&
        t.includes("Shifts in published weeks stay on the schedule, marked “Deactivated — reassign this shift”. Give each one to someone else.") &&
        t.includes("Past shifts stay. Reactivating does not bring removed shifts back."), t);
    await evaluate("$btn('Cancel', document.querySelector('[data-deactivate-confirm]')).click(); return 1;");
    await sleep(300);
    check("G435 Cancel: no PUT, box gone", !(await evaluate("return !!document.querySelector('[data-deactivate-confirm]');")) && !(await mockLog()).slice(from).some((l) => l.method === "PUT"));
    await evaluate(`$btn('Deactivate', ${er(2)}).click(); return 1;`);
    await waitFor("!!document.querySelector('[data-deactivate-confirm]')", 5000);
    from = (await mockLog()).length;
    await evaluate("document.querySelector('[data-deactivate-confirm-ok]').click(); return 1;");
    await waitFor("!document.querySelector('[data-deactivate-confirm]')", 5000);
    await sleep(300);
    const put = (await mockLog()).slice(from).filter((l) => l.method === "PUT");
    check("G435 Deactivate in the box: one PUT {is_active:false} to employee 2", put.length === 1 && put[0].path === "/api/schedule/employees/2" && JSON.stringify(put[0].body) === '{"is_active":false}', JSON.stringify(put));
    await evaluate("[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Close')?.click(); return 1;");
  });

  // 总览：12/1 Open 的人名单停用（range 的 is_active false）⇒ 卡片红框 + Deactivated — reassign、名字灰 + (deactivated)；
  // 删掉这张不算「造成空档」（它本来就不算覆盖）。
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [] });
  if (!(await openOverview())) return;
  const W2 = "2026-11-29";
  const found = await evaluate(`const all = [...document.querySelectorAll('[data-ov-week="${W2}"] [data-ov-cell$="|2026-12-01"] [data-ov-shift]')];
    const o = all.find((s) => /^Open/.test(s.textContent.trim()) && !s.closest('[data-ov-cell^="null"]'));
    return o ? [o.dataset.ovShift, o.closest('[data-ov-cell]').dataset.ovCell.split('|')[0]] : null;`);
  if (!found) return check("G435 overview: found the Tue 12/1 Open shift", false);
  const [okey, oemp] = found;
  await ctl({ empFlags: { [oemp]: { is_active: false } } });
  if (!(await openOverview())) return;
  await maybe("G435 overview: deactivated person's shift red + Deactivated — reassign, row greyed (deactivated)", async () => {
    await waitFor(`document.querySelector('[data-ov-shift="${okey}"]')`, 10000);
    const m = await evaluate(`const c = document.querySelector('[data-ov-shift="${okey}"]'); const r = document.querySelector('[data-ov-week="${W2}"] [data-person-row="${oemp}"]');
      return { inactive: c?.hasAttribute('data-ov-inactive'), note: c?.querySelector('[data-ov-inactive-note]')?.textContent.trim(), border: c ? getComputedStyle(c).borderTopColor : null, row: r?.querySelector('[data-ov-deactivated]')?.textContent.trim() ?? null };`);
    check("G435 overview: deactivated person's shift red + Deactivated — reassign, row greyed (deactivated)", m.inactive && m.note === "Deactivated — reassign" && /^(rgb\(239, 68, 68\)|oklch\(0\.637 0\.237 25|lab\(55\.48)/.test(m.border || "") && m.row === "(deactivated)", JSON.stringify({ found, m }));
  });
  await maybe("G435 overview: removing that shift is not flagged as leaving a gap (it never covered)", async () => {
    await evaluate(`document.querySelector('[data-ov-remove="${okey}"]').click(); return 1;`);
    await waitFor(`document.querySelector('[data-ov-removed="${okey}"]')`, 5000);
    await sleep(300);
    const m = await evaluate(`const c = document.querySelector('[data-ov-removed="${okey}"]'); return { red: c?.hasAttribute('data-ov-gap-card'), gaps: [...document.querySelectorAll('[data-ov-week="${W2}"] [data-ov-gap]')].map((g) => g.dataset.ovGap) };`);
    check("G435 overview: removing that shift is not flagged as leaving a gap (it never covered)", m.red === false && m.gaps.includes("2026-12-01 02:00"), JSON.stringify(m));
    await evaluate(`document.querySelector('[data-ov-undo="${okey}"]')?.click(); return 1;`);
  });

  // G435 尾巴（后端 490c2910，Annie 12-12「1」）：只在 Team 停用、名单还在职（is_active true）⇒ range 班上 employee_inactive true；
  // 同周视图：卡片红框 + Deactivated — reassign、不算空档；行不变灰（名单还在职，同 sch-test「her row not greyed」）。
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [] });
  await ctl({ inactiveSlotEmps: [Number(oemp)] });
  if (!(await openOverview())) return;
  await maybe("G435 tail: account deactivated (roster active) ⇒ shift red + Deactivated — reassign, row not greyed", async () => {
    await waitFor(`document.querySelector('[data-ov-shift="${okey}"]')`, 10000);
    const m = await evaluate(`const c = document.querySelector('[data-ov-shift="${okey}"]'); const r = document.querySelector('[data-ov-week="${W2}"] [data-person-row="${oemp}"]');
      const mine = [...document.querySelectorAll('[data-ov-cell^="${oemp}|"] [data-ov-shift]')];
      return { inactive: c?.hasAttribute('data-ov-inactive'), note: c?.querySelector('[data-ov-inactive-note]')?.textContent.trim(), border: c ? getComputedStyle(c).borderTopColor : null, row: r ? (r.querySelector('[data-ov-deactivated]')?.textContent.trim() ?? null) : 'no-row', mine: mine.length, mineFlagged: mine.filter((x) => x.hasAttribute('data-ov-inactive')).length, others: document.querySelectorAll('[data-ov-inactive]').length };`);
    check("G435 tail: account deactivated (roster active) ⇒ shift red + Deactivated — reassign, row not greyed", m.inactive && m.note === "Deactivated — reassign" && /^(rgb\(239, 68, 68\)|oklch\(0\.637 0\.237 25|lab\(55\.48)/.test(m.border || "") && m.row === null && m.mine > 0 && m.mineFlagged === m.mine && m.others === m.mine, JSON.stringify({ found, m }));
  });
  await maybe("G435 tail: removing that shift is not flagged as leaving a gap (it never covered)", async () => {
    await evaluate(`document.querySelector('[data-ov-remove="${okey}"]').click(); return 1;`);
    await waitFor(`document.querySelector('[data-ov-removed="${okey}"]')`, 5000);
    await sleep(300);
    const m = await evaluate(`const c = document.querySelector('[data-ov-removed="${okey}"]'); return { red: c?.hasAttribute('data-ov-gap-card'), gaps: [...document.querySelectorAll('[data-ov-week="${W2}"] [data-ov-gap]')].map((g) => g.dataset.ovGap) };`);
    check("G435 tail: removing that shift is not flagged as leaving a gap (it never covered)", m.red === false && m.gaps.includes("2026-12-01 02:00"), JSON.stringify(m));
    await evaluate(`document.querySelector('[data-ov-undo="${okey}"]')?.click(); return 1;`);
  });
  await ctl({ reset: true });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
