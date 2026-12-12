// 模拟后端：Staff Schedule（阶段二，拖拽排班版）。控制：POST /__ctl {role}；GET /__log。
// role: "staff" | "supervisor" | "admin" | "superadmin"（默认 supervisor，方便直接测排班）。
const http = require("http");
const { permsBody, STANDARD } = require("./role-standard");
/** 后端 require_perm：Super Admin 全放行；设了 ctl.tick 按勾，否则按角色标准。 */
const holds = (code) => ctl.role === "superadmin" || (ctl.tick ? ctl.tick.codes.includes(code) : (STANDARD[ctl.role] || []).includes(code));
// phase2: true ⇒ 二期字段（备注 note / 休假 time_off / 班次默认时间）和接口都开（POST /__ctl {phase2:true}）。
const ctl = { fail401: false, role: "supervisor", meName: "", rulesMissing: false, phase2: false, rulesFailDetail: null };
let timeOff = []; // {id, employee_id, date, kind, note}
let nextTimeOffId = 1;
// 往来记录（ctl.history）：`${week}|${employee_id}` → events（从旧到新）。Jing（4）默认一整套 9 种，别人空。
const histories = {};
let nextHistoryId = 100;
function addDays(ymd, n) { const [y, m, d] = ymd.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
function historyOf(week, id) {
  const key = `${week}|${id}`;
  // ctl.historyG138：Nadia（3）一整套 G138 新的 5 种（换班 / 改天上 / 加班 / 发布时关掉）
  if (id === 3 && ctl.historyG138 && !histories[key]?.g138) {
    const slot = (n, t) => ({ date: addDays(week, n), shift_type: t });
    histories[key] = Object.assign([
      { id: 31, at: "2026-10-28T20:00:00+00:00", kind: "change_requested", by: "Nadia", by_kind: "employee", lines: [], channels: [], via: "login", request_kind: "move", from_slot: slot(4, "close"), request: slot(5, "close") },
      { id: 32, at: "2026-10-28T20:00:01+00:00", kind: "change_requested", by: "Nadia", by_kind: "employee", lines: [], channels: [], via: "login", request_kind: "add", request: slot(3, "open") },
      { id: 33, at: "2026-10-28T20:00:02+00:00", kind: "swap_requested", by: "Nadia", by_kind: "employee", lines: [], channels: [], request_kind: "swap", from_slot: slot(0, "close"), request: slot(4, "close"), peer: "Veronica" },
      { id: 34, at: "2026-10-28T22:10:00+00:00", kind: "swap_agreed", by: "Veronica", by_kind: "employee", lines: [], channels: [], request_kind: "swap", from_slot: slot(0, "close"), request: slot(4, "close"), peer: "Nadia" },
      { id: 35, at: "2026-10-28T22:30:00+00:00", kind: "swap_declined_by_peer", by: "Lizzie", by_kind: "employee", lines: [], channels: [], request_kind: "swap", from_slot: slot(2, "close"), request: slot(1, "mid"), peer: "Nadia" },
      // 照后端 _event_out：空值不给键（没有 by / lines / channels / peer / from_slot）
      { id: 36, at: "2026-10-31T17:00:00+00:00", kind: "request_closed_on_publish", by_kind: "system", request_kind: "add", request: slot(3, "open") },
      // 后端 5aeadbbb 主管批准 / 拒绝：move 只带目标日（shift_type null），swap 不带 request
      { id: 37, at: "2026-10-31T18:00:00+00:00", kind: "approved", by: "Max", by_kind: "staff", lines: [], channels: [], request_kind: "move", request: { date: addDays(week, 5), shift_type: null } },
      { id: 38, at: "2026-10-31T18:01:00+00:00", kind: "declined", by: "Max", by_kind: "staff", lines: [], channels: [], request_kind: "swap" },
      // 16 2026-11-01 补全后：换班带 requester + peer + 两个班，move 带原来那天的班
      { id: 39, at: "2026-10-31T18:02:00+00:00", kind: "approved", by: "Max", by_kind: "staff", lines: [], channels: [], request_kind: "swap", from_slot: slot(0, "close"), request: slot(4, "close"), peer: "Veronica", requester: "Nadia" },
      { id: 40, at: "2026-10-31T18:03:00+00:00", kind: "declined", by: "Max", by_kind: "staff", lines: [], channels: [], request_kind: "move", from_slot: slot(4, "close"), request: slot(5, "close") },
      { id: 41, at: "2026-10-31T18:04:00+00:00", kind: "request_closed_on_publish", by_kind: "system", request_kind: "swap", from_slot: slot(0, "close"), request: slot(4, "close"), peer: "Veronica", requester: "Nadia" },
      // G298（8e 2026-11-18）：撤回（by 发起人、只带 peer）、那周开始了系统关、被别的换班换走主管关；最后一条没带全字段
      { id: 42, at: "2026-10-31T18:05:00+00:00", kind: "swap_withdrawn", by: "Nadia", by_kind: "employee", lines: [], channels: [], via: "login", request_kind: "swap", from_slot: slot(0, "close"), request: slot(4, "close"), peer: "Veronica" },
      { id: 43, at: "2026-10-31T18:06:00+00:00", kind: "request_closed_week_started", by_kind: "system", request_kind: "swap", from_slot: slot(0, "close"), request: slot(4, "close"), peer: "Veronica", requester: "Nadia" },
      { id: 44, at: "2026-10-31T18:07:00+00:00", kind: "request_closed_other_swap", by: "Max", by_kind: "staff", lines: [], channels: [], request_kind: "swap", from_slot: slot(0, "close"), request: slot(4, "close"), peer: "Veronica", requester: "Nadia" },
      { id: 45, at: "2026-10-31T18:08:00+00:00", kind: "request_closed_week_started", by_kind: "system", request_kind: "swap" },
      // 0f 2026-12-11：班被删掉、后端关掉（detail 同 other_swap，by_kind staff + by）。
      { id: 46, at: "2026-10-31T18:09:00+00:00", kind: "request_closed_shift_removed", by: "Max", by_kind: "staff", lines: [], channels: [], request_kind: "swap", from_slot: slot(0, "close"), request: slot(4, "close"), peer: "Veronica", requester: "Nadia" },
    ], { g138: true });
  }
  if (!histories[key]) {
    histories[key] = id !== 4 ? [] : [
      { id: 1, at: "2026-10-28T16:00:03+00:00", kind: "confirm_sent", by: null, by_kind: "system", lines: [], channels: ["email", "in_app"], title: `Please confirm your schedule — week of ${week}` },
      { id: 2, at: "2026-10-28T21:14:00+00:00", kind: "answered", by: "Jing", by_kind: "employee", lines: [], channels: [], answer: "accepted", via: "link" },
      { id: 3, at: "2026-10-29T17:05:00+00:00", kind: "changes_sent", by: "Annie Z", by_kind: "staff", lines: ["Mon 11/2: Open 2:00 AM – 12:00 PM → Open 2:00 AM – 11:45 AM"], channels: ["email", "in_app"], title: `Please confirm your schedule changes — week of ${week}`, failed: ["in_app"] },
      { id: 4, at: "2026-10-29T17:05:01+00:00", kind: "answer_reset", by: "Annie Z", by_kind: "staff", lines: [], channels: [] },
      { id: 5, at: "2026-10-29T18:30:00+00:00", kind: "answered", by: "Jing", by_kind: "employee", lines: [], channels: [], answer: "wants_changes", via: "login" },
      { id: 6, at: "2026-10-29T18:30:01+00:00", kind: "requested", by: "Jing", by_kind: "employee", lines: [], channels: [], via: "login", request: { date: addDays(week, 3), shift_type: "mid" } },
      { id: 7, at: "2026-10-29T20:10:00+00:00", kind: "approved", by: "Max", by_kind: "staff", lines: [], channels: [], request: { date: addDays(week, 3), shift_type: "mid" } },
      { id: 8, at: "2026-10-29T20:11:00+00:00", kind: "declined", by: "Max", by_kind: "staff", lines: [], channels: [], request: { date: addDays(week, 5), shift_type: "close" } },
      { id: 9, at: "2026-10-29T22:02:00+00:00", kind: "published", by: "Annie Z", by_kind: "staff", lines: [], channels: ["email"], title: `Your schedule — week of ${week}` },
      { id: 10, at: "2026-10-30T15:00:00+00:00", kind: "republished", by: "Annie Z", by_kind: "staff", lines: ["Mon 11/2: Open 2:00 AM – 12:00 PM → Open 2:00 AM – 11:45 AM", "Wed 11/4: not scheduled → Mid 10:00 AM – 6:00 PM"], channels: ["email", "in_app"], title: `Your schedule changed — week of ${week}` },
    ];
  }
  return histories[key];
}
const DEFAULT_TIMES = { open: ["02:00", "10:00"], mid: ["08:00", "17:00"], close: ["13:30", "21:30"] };
let rulesDoc = { version: 1, rules: [], updated_at: null, updated_by: null };
const log = [];
const publishLog = []; // 每次 POST publish 的 body（检查 allow_gaps 用），GET /__publishes 读
let confirmWeek = "";
// Jing（4）这周的回应：null = 不在名单里。ctl.jingAccepted 设成 Looks good；Send to confirm 发送成功后后端把 accepted 重置成 no_answer（G217 ef）。
let jingAnswer = null;
let savedWeekStatus = null;
// ctl.confirmSwaps：再加两条换班——903 Nadia 的 Sun ↔ Veronica 的 Thu（Veronica 已同意，等批）；904 Lizzie 的 Tue ↔ Jing 的 Fri（等 Jing 回）。
const swapState = { 903: "pending", 904: "awaiting_peer", 905: "pending" };
const SWAPS = [
  { id: 903, from: [3, "Nadia", "2026-10-04"], peer: [1, "Veronica", "2026-10-08"] },
  { id: 904, from: [2, "Lizzie", "2026-10-06"], peer: [4, "Jing", "2026-10-09"] },
];
// G298 / 前端 142（ctl.pubSwaps）：已发布的 9/27 那周，发布后的换班（after_publish）。
// 951 Nadia 的 Sun Close ⇄ Veronica 的 Thu Close（Veronica 已同意）——批了 Veronica 周日 Close、周一 Open ⇒ 晚接早，挡；
// 952 Jing 的 Tue Close ⇄ Lizzie 的 Fri Close（Lizzie 已同意，能批）；953 Lizzie 的 Mon Close ⇄ Jing 的 Fri Open（等 Jing）；
// 954 撤回了；955 那周开始关掉了；956 里面的班被删了、后端关掉（0f 2026-12-11）。
const pubState = { 951: "pending", 952: "pending", 953: "awaiting_peer", 954: "withdrawn", 955: "closed", 956: "closed" };
const PUB_SWAPS = [
  { id: 951, from: [3, "Nadia", "2026-09-27", "close"], peer: [1, "Veronica", "2026-10-01", "close"] },
  { id: 952, from: [4, "Jing", "2026-09-29", "close"], peer: [2, "Lizzie", "2026-10-02", "close"] },
  { id: 953, from: [2, "Lizzie", "2026-09-28", "close"], peer: [4, "Jing", "2026-10-02", "open"] },
  { id: 954, from: [3, "Nadia", "2026-09-27", "close"], peer: [2, "Lizzie", "2026-09-30", "close"] },
  { id: 955, from: [1, "Veronica", "2026-09-30", "open"], peer: [3, "Nadia", "2026-10-01", "open"], closed_reason: "week_started" },
  { id: 956, from: [2, "Lizzie", "2026-09-28", "close"], peer: [3, "Nadia", "2026-10-01", "open"], closed_reason: "shift_removed" },
];
function pubSwaps(ws) {
  if (!ctl.pubSwaps || ws !== "2026-09-27") return [];
  const wk = weeks.get(ws);
  const find = (emp, date, type) => wk?.slots.find((x) => x.employee_id === emp && x.date === date && x.shift_type === type);
  const rs = (x) => ({ id: x.id, date: x.date, shift_type: x.shift_type, start_time: x.start_time, end_time: x.end_time });
  return PUB_SWAPS.flatMap((w) => {
    const a = find(w.from[0], w.from[2], w.from[3]);
    const b = find(w.peer[0], w.peer[2], w.peer[3]);
    if (!a || !b) return [];
    return [{ id: w.id, kind: "swap", status: pubState[w.id], after_publish: true, closed_reason: pubState[w.id] === "closed" ? w.closed_reason : null,
      from: { employee_id: w.from[0], name: w.from[1] }, my_slot: rs(a), their_slot: rs(b), peer: { employee_id: w.peer[0], name: w.peer[1] },
      date: null, shift_type: null, peer_timed_out: false, created_at: "2026-09-25T19:10:00+00:00", decided_at: null }];
  });
}
function confirmSwaps(ws) {
  if (!ctl.confirmSwaps || ws !== "2026-10-04") return [];
  const wk = weeks.get(ws);
  const find = (emp, date) => wk?.slots.find((x) => x.employee_id === emp && x.date === date);
  const rs = (x) => ({ id: x.id, date: x.date, shift_type: x.shift_type, start_time: x.start_time, end_time: x.end_time });
  // 905：Jing 的 Mon Close 改到 Wed（move，等批）
  const jm = find(4, "2026-10-05");
  const move = jm ? [{ id: 905, kind: "move", status: swapState[905], from: { employee_id: 4, name: "Jing" }, my_slot: rs(jm), their_slot: null, peer: null,
    date: "2026-10-07", shift_type: null, peer_timed_out: false, created_at: "2026-10-07T18:20:00+00:00", decided_at: null }] : [];
  return [...move, ...SWAPS.flatMap((w) => {
    const a = find(w.from[0], w.from[2]);
    const b = find(w.peer[0], w.peer[2]);
    if (!a || !b) return [];
    return [{ id: w.id, kind: "swap", status: swapState[w.id], from: { employee_id: w.from[0], name: w.from[1] }, my_slot: rs(a), their_slot: rs(b),
      peer: { employee_id: w.peer[0], name: w.peer[1] }, date: null, shift_type: null, peer_timed_out: false, created_at: "2026-10-07T18:10:00+00:00", decided_at: null }];
  })];
}
const confirmReqs = [
  { id: 901, employee_id: 2, shift_type: "mid", dayIdx: 3, status: "pending" },
  { id: 902, employee_id: 2, shift_type: "open", dayIdx: 5, status: "pending" },
];

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve) => {
    let d = "";
    req.setEncoding("utf8");
    req.on("data", (c) => (d += c));
    req.on("end", () => resolve(d ? JSON.parse(d) : null));
  });
}

function meFor(role) {
  const is_admin = role === "admin" || role === "superadmin";
  const is_superadmin = role === "superadmin";
  const is_supervisor = role !== "staff"; // supervisor 及以上
  return {
    id: 1,
    username: "zztest",
    display_name: ctl.meName || "ZZ Test",
    initials: "ZT",
    role,
    is_admin,
    is_superadmin,
    is_supervisor,
  };
}

// ---- 设置：工作时段 + 班次类型（总共就 3 种：Open / Mid / Close；对象数组，不写死字符串）。
const settings = {
  work_window: { start_time: "02:00", end_time: "21:30" },
  shift_types: [
    { key: "open", label: "Open", sort_order: 1, is_active: true },
    { key: "mid", label: "Mid", sort_order: 2, is_active: true },
    { key: "close", label: "Close", sort_order: 3, is_active: true },
  ],
};

// ---- 员工名单。
let nextEmployeeId = 6;
const employees = [
  // sort_order：排班表的顺序（后端 schedule-employee-flags，GET 按 sort_order, name, id 排）。
  { id: 1, name: "Veronica", email: "veronica@nationalparkexpress.com", is_active: true, sort_order: 1 },
  { id: 2, name: "Lizzie", email: "lizzie@nationalparkexpress.com", is_active: true, sort_order: 2 },
  { id: 3, name: "Nadia", email: "nadia@nationalparkexpress.com", is_active: true, sort_order: 3 },
  { id: 4, name: "Jing", email: "jing@nationalparkexpress.com", is_active: true, sort_order: 4 },
  { id: 5, name: "Anita", email: "anita@nationalparkexpress.com", is_active: true, sort_order: 5 },
];

// G411（94）：两组的状态。Admin 一开始规则空、7 天 Off、没有班次类型（Annie 12-03「规则空下来我来填」）。
const g411 = {
  sections: [{ key: "reservation_team", label: "Reservation Team", sort_order: 1, is_active: true }, { key: "admin_office", label: "Admin - Office staff", sort_order: 2, is_active: true }],
  admin: { same: false /* 契约 §3：7 天全 Off ⇒ same_every_day false */, days: Array.from({ length: 7 }, () => ({ start_time: "09:00", end_time: "17:00", off: true })), shift_types: [], rules: { version: 1, rules: [], updated_at: null, updated_by: null } },
};

let nextSlotId = 100;
// 整周 Save（G218）：每周一个 version，时段一改就变；changesLog 记每次 POST …/changes 的 body（GET /__changes 读）。
let versionSeq = 0;
function bumpVersion(w) {
  w.version = `v${++versionSeq}`;
}
const changesLog = [];
function slot(date, shiftType, startTime, endTime, employeeId) {
  return {
    id: nextSlotId++,
    date,
    shift_type: shiftType,
    start_time: startTime,
    end_time: endTime,
    employee_id: employeeId,
    note: null,
    updated_by: 1,
    updated_at: "2026-10-01T12:00:00+00:00",
  };
}

// ---- 两周种子数据：9/27 一周已发布（干净，没有空档）；10/4 一周草稿，周一 Jing 的时间打错（任务包验收第 4 条）。
const weeks = new Map();
function setWeek(weekStart, status, slots, publishedMeta) {
  weeks.set(weekStart, {
    week_start: weekStart,
    status,
    published_at: publishedMeta ? publishedMeta.at : null,
    published_by: publishedMeta ? publishedMeta.by : null,
    copied_from: null,
    slots,
  });
}

setWeek(
  "2026-09-27",
  "published",
  [
    slot("2026-09-27", "open", "02:00", "12:00", 1),
    slot("2026-09-27", "close", "11:30", "21:30", 3),
    slot("2026-09-28", "open", "02:00", "11:30", 1),
    slot("2026-09-28", "close", "11:30", "21:30", 2),
    slot("2026-09-29", "open", "02:00", "12:00", 2),
    slot("2026-09-29", "close", "11:30", "21:30", 4),
    slot("2026-09-30", "open", "02:00", "10:00", 1),
    slot("2026-09-30", "close", "09:30", "17:30", 2),
    slot("2026-09-30", "close", "13:30", "21:30", 3),
    slot("2026-10-01", "open", "02:00", "12:00", 3),
    slot("2026-10-01", "close", "11:30", "21:30", 1),
    slot("2026-10-02", "open", "02:00", "12:00", 4),
    slot("2026-10-02", "close", "11:30", "21:30", 2),
    slot("2026-10-03", "open", "02:00", "12:00", 5),
    slot("2026-10-03", "close", "11:30", "21:30", 3),
  ],
  { at: "2026-09-25T18:00:00+00:00", by: 1 },
);

setWeek("2026-10-04", "draft", [
  slot("2026-10-04", "open", "02:00", "12:00", 1),
  slot("2026-10-04", "close", "11:30", "21:30", 3),
  // 周一：Jing 时间打成 11:30 PM（23:30）而不是 11:30 AM，9:30 PM 下班没变——
  // 23:30 在工作时段（02:00–21:30）之外，等于这一格没有任何覆盖，5–9:30PM 出现空档（验收第 4 条）。
  slot("2026-10-05", "open", "02:00", "11:30", 1),
  slot("2026-10-05", "mid", "11:30", "17:00", 2),
  slot("2026-10-05", "close", "23:30", "21:30", 4),
  slot("2026-10-06", "open", "02:00", "12:00", 2),
  slot("2026-10-06", "close", "11:30", "21:30", 4),
  // 周三：Veronica + Lizzie 9:30–10:00AM 重叠，Lizzie + Nadia 1:30–5:30PM 重叠，没有空档（验收第 7 条）。
  slot("2026-10-07", "open", "02:00", "10:00", 1),
  slot("2026-10-07", "close", "09:30", "17:30", 2),
  slot("2026-10-07", "close", "13:30", "21:30", 3),
  slot("2026-10-08", "open", "02:00", "12:00", 3),
  slot("2026-10-08", "close", "11:30", "21:30", 1),
  slot("2026-10-09", "open", "02:00", "12:00", 4),
  slot("2026-10-09", "close", "11:30", "21:30", 2),
  slot("2026-10-10", "open", "02:00", "12:00", 5),
  slot("2026-10-10", "close", "11:30", "21:30", 3),
]);

function minutesOf(hhmm) {
  if (!hhmm) return null;
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function datesOfWeek(weekStart) {
  const [y, mo, d] = weekStart.split("-").map(Number);
  const out = [];
  for (let i = 0; i < 7; i++) {
    const dt = new Date(Date.UTC(y, mo - 1, d + i));
    out.push(dt.toISOString().slice(0, 10));
  }
  return out;
}

/** 按工作时段算每天的空档（下班 <= 上班、或没排到人的时段不算覆盖）。 */
// Working hours 按星期几（后端 v144，36 定）：ctl.workHours = true 时 GET 多回 work_hours，PUT /work-hours 能用。
// 没开时每天都是 work_window（旧后端）。weekday 0 = Mon … 6 = Sun。
let workDays = null; // [{start_time, end_time, off}] × 7；null = 7 天都跟 work_window
let workSame = true;
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const weekdayOf = (ymd) => (new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7;
function workDaysNow() {
  return workDays || DAY_NAMES.map(() => ({ start_time: settings.work_window.start_time, end_time: settings.work_window.end_time, off: false }));
}
function workHoursPayload() {
  return { same_every_day: workSame, days: workDaysNow().map((d, weekday) => ({ weekday, ...d })) };
}

function gapsFor(weekData) {
  const gaps = [];
  for (const date of datesOfWeek(weekData.week_start)) {
    const day = ctl.workHours ? workDaysNow()[weekdayOf(date)] : settings.work_window;
    if (day.off) continue;
    const winStart = minutesOf(day.start_time);
    const winEnd = minutesOf(day.end_time);
    // 不算值班人头的人（counts_for_coverage = false）的班不算覆盖，同后端 _week_gaps。
    // G435：停用的人（名单停用 / ctl.g435Inactive = 账号停用）的班也不算，同后端 _NOT_COVERING_SQL。
    const notCounted = new Set(employees.filter((e) => e.counts_for_coverage === false || !e.is_active || (ctl.g435Inactive || []).includes(e.id)).map((e) => e.id));
    const intervals = weekData.slots
      .filter((s) => s.date === date && s.employee_id != null && !notCounted.has(s.employee_id))
      .map((s) => [minutesOf(s.start_time), minutesOf(s.end_time)])
      .filter(([s, e]) => s != null && e != null && e > s)
      .map(([s, e]) => [Math.max(s, winStart), Math.min(e, winEnd)])
      .filter(([s, e]) => s < e)
      .sort((a, b) => a[0] - b[0]);
    let cursor = winStart;
    for (const [s, e] of intervals) {
      if (s > cursor) gaps.push({ date, start_time: hhmm(cursor), end_time: hhmm(Math.min(s, winEnd)) });
      cursor = Math.max(cursor, e);
    }
    if (cursor < winEnd) gaps.push({ date, start_time: hhmm(cursor), end_time: hhmm(winEnd) });
  }
  return gaps;
}

function hhmm(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function shiftWeekStart(date, days) {
  const [y, mo, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * 这一周第一次打开、还没存过任何时段时，直接照上一周复制一份当起点（任务包：直接在上周的基础上改，
 * 不用先点「复制上一周」）；上一周也不存在就是真的空周（例如离种子数据很远的日期）。
 */
function getOrCreateWeek(weekStart) {
  if (weeks.has(weekStart)) return weeks.get(weekStart);
  const prevStart = shiftWeekStart(weekStart, -7);
  const prev = weeks.get(prevStart);
  const created = {
    week_start: weekStart,
    status: "draft",
    published_at: null,
    published_by: null,
    copied_from: prev ? prevStart : null,
    slots: prev
      ? prev.slots.map((s) => ({ ...s, id: nextSlotId++, date: shiftWeekStart(s.date, 7) }))
      : [],
  };
  weeks.set(weekStart, created);
  return created;
}

// 发布前单独发给本人确认（Annie 10-29「员工确认」）：每个人和上次发布比改了哪几天（只算时段，mock 不算休息日）。
const clock = (hm) => { const [h, m] = hm.split(":").map(Number); return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const shiftWord = (t) => t.charAt(0).toUpperCase() + t.slice(1);
function pendingChangesOf(weekData) {
  if (weekData.status !== "published" || !weekData.snapshot) return [];
  const desc = (rows) => (rows.length ? rows.map(([, t, a, b]) => `${shiftWord(t)} ${clock(a)} – ${clock(b)}`).join(", ") : null);
  const out = [];
  const ids = new Set([...Object.keys(weekData.snapshot).map(Number), ...weekData.slots.map((s) => s.employee_id).filter((x) => x != null)]);
  for (const id of ids) {
    const before = JSON.parse(weekData.snapshot[id] || "[]");
    const after = weekData.slots.filter((s) => s.employee_id === id).map((s) => [s.date, s.shift_type, s.start_time, s.end_time]);
    const dates = [...new Set([...before, ...after].map((r) => r[0]))].sort();
    const items = dates
      .map((d) => ({ date: d, before: desc(before.filter((r) => r[0] === d)), after: desc(after.filter((r) => r[0] === d)) }))
      .filter((i) => i.before !== i.after);
    if (!items.length) continue;
    const emp = employees.find((e) => e.id === id);
    const sent = (weekData.sent || {})[id];
    out.push({ employee_id: id, name: emp ? emp.name : `#${id}`, items, sent_at: sent ? sent.at : null, sent_by: sent ? sent.by : null,
      // 后端 G217：has_login = 有登录账号才收站内通知。ctl.noLogin = 这些员工 id 没有账号。
      has_login: !(ctl.noLogin || []).includes(id) });
  }
  return out;
}
const sendLog = [];

function weekPayload(weekData) {
  const g = gapsFor(weekData);
  const out = { ...weekData, gaps: g, published_with_gaps: weekData.status === "published" && g.length > 0, has_unsent_changes: weekData.status === "published" && !!weekData.unsent && ctl.role !== "staff", version: weekData.version || "v0" };
  delete out.unsent;
  delete out.sent;
  // 后端 G217：只给有 schedule.edit 的人，staff 永远 []。
  out.pending_changes = ctl.role === "staff" ? [] : pendingChangesOf(weekData);
  delete out.snapshot;
  if (ctl.phase2) {
    const dates = datesOfWeek(weekData.week_start);
    out.time_off = timeOff.filter((t) => dates.includes(t.date));
  } else {
    out.slots = weekData.slots.map(({ note, ...rest }) => rest);
  }
  // G435（后端 get_week schedule.py:1292）：停用的人的班标 employee_inactive。只在 ctl.g435 开着时带（= 后端上了这个字段）。
  if (ctl.g435)
    out.slots = (out.slots || weekData.slots).map((s) => ({
      ...s,
      employee_inactive: s.employee_id != null && (!employees.find((e) => e.id === s.employee_id)?.is_active || (ctl.g435Inactive || []).includes(s.employee_id)),
    }));
  return out;
}

// 班次类型的颜色（置顶 85，后端 schedule_shift_types.color）：ctl.shiftColors 打开时 GET 才带 color（= 后端上了这一列）。
const SHIFT_COLOR_NAMES = ["open", "mid", "close", "amber", "rose", "teal", "orange", "grey"];
const INITIAL_SHIFT_TYPES = JSON.stringify(settings.shift_types);
function shiftTypeOut(t) {
  const { color, ...rest } = t;
  const out = { ...rest };
  if (ctl.shiftColors) out.color = color || (["open", "mid", "close"].includes(t.key) ? t.key : "grey");
  return out;
}
function settingsPayload() {
  const base = ctl.workHours ? { ...settings, work_hours: workHoursPayload() } : { ...settings };
  // 后端 ORDER BY sort_order, key。
  const sorted = [...settings.shift_types].sort((a, b) => a.sort_order - b.sort_order || (a.key < b.key ? -1 : 1));
  if (!ctl.phase2) return { ...base, shift_types: sorted.map(shiftTypeOut) };
  return {
    ...base,
    shift_types: sorted.map((t) => ({
      ...shiftTypeOut(t),
      default_start_time: (DEFAULT_TIMES[t.key] || [null, null])[0],
      default_end_time: (DEFAULT_TIMES[t.key] || [null, null])[1],
    })),
  };
}

function normNote(raw) {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, detail: "note must be text or null." };
  const v = raw.trim();
  if (/[\u0000-\u001f\u007f]/.test(v)) return { ok: false, detail: "note can't contain line breaks or control characters." };
  if (v.length > 120) return { ok: false, detail: "note must be at most 120 characters." };
  return { ok: true, value: v === "" ? null : v };
}

function findSlot(weekData, slotId) {
  return weekData.slots.find((s) => s.id === slotId);
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    if (p === "/__log") return send(res, 200, log);
    if (p === "/__publishes") return send(res, 200, publishLog);
    if (p === "/__changes") return send(res, 200, changesLog);
    if (p === "/__bump") {
      const w = weeks.get(url.searchParams.get("week"));
      if (w) bumpVersion(w);
      return send(res, 200, { version: w ? w.version : null });
    }
    if (p === "/__sends") return send(res, 200, sendLog);
    if (p === "/__ctl") {
      Object.assign(ctl, await readBody(req));
      // G435：ctl.g435SetActive = {id, active} 直接改名单的 is_active（造「名单停用、已发布周里还有班」）。
      if (ctl.g435SetActive) {
        const e = employees.find((x) => x.id === ctl.g435SetActive.id);
        if (e) e.is_active = ctl.g435SetActive.active;
        ctl.g435SetActive = null;
      }
      // G382（6e 2026-11-25）：ctl.g382Seed = 周日 "YYYY-MM-DD" ⇒ 那周已发布：Anita 周一 Mid + 2–4 PM 按小时请假（PTO），
      // Lizzie 周二整天 Sick（带 kind_label）；下一周是草稿。用来查 Staff Schedule 搬家后的只读样子（g382-staff-test.js）。
      if (ctl.g382Seed) {
        const w = ctl.g382Seed;
        setWeek(w, "published", [slot(addDays(w, 1), "mid", "08:00", "17:00", 5), slot(addDays(w, 1), "close", "16:00", "21:30", 2)], { at: "2026-11-22T17:00:00+00:00", by: 1 });
        setWeek(addDays(w, 7), "draft", [slot(addDays(w, 8), "open", "02:00", "10:00", 1)]);
        timeOff.push({ id: nextTimeOffId++, employee_id: 5, date: addDays(w, 1), kind: "pto", kind_label: "PTO", start_time: "14:00", end_time: "16:00", note: null });
        timeOff.push({ id: nextTimeOffId++, employee_id: 2, date: addDays(w, 2), kind: "sick", kind_label: "Sick", start_time: null, end_time: null, note: null });
        delete ctl.g382Seed;
      }
      // G298（2026-11-19）：ctl.futurePublished = "YYYY-MM-DD" ⇒ 那周是已发布、还没开始、从上周复制来的（员工去 Your schedule 换班那行字）。
      if (ctl.futurePublished) {
        const fw = ctl.futurePublished;
        setWeek(fw, "published", [slot(fw, "open", "02:00", "10:00", 1), slot(fw, "mid", "10:00", "18:00", 4)], { at: "2026-11-18T17:12:00+00:00", by: 1 });
        weeks.get(fw).copied_from = addDays(fw, -7);
        delete ctl.futurePublished;
      }
      // G382 搬家后 Staff Schedule 只读、草稿周看不到（e2 2026-11-26）：ctl.publishAs = "YYYY-MM-DD" ⇒ 那周原样改成已发布（不查空档），给只读检查用。
      if (ctl.publishAs) {
        const w = weeks.get(ctl.publishAs);
        if (w) Object.assign(w, { status: "published", published_at: "2026-10-03T22:00:00+00:00", published_by: 1 });
        delete ctl.publishAs;
      }
      // ctl.resetShiftTypes：班次类型回到种子的 Open / Mid / Close（置顶 85 的用例加过、改过之后）。
      if (ctl.resetShiftTypes) {
        settings.shift_types = JSON.parse(INITIAL_SHIFT_TYPES);
        for (const k of Object.keys(DEFAULT_TIMES)) if (!["open", "mid", "close"].includes(k)) delete DEFAULT_TIMES[k];
        delete ctl.resetShiftTypes;
      }
      if (ctl.confirmReset) {
        confirmReqs.forEach((r) => (r.status = "pending"));
        ctl.confirmReset = false;
      }
      // ctl.draftWeek：把这一周临时当草稿（测第一次 Publish 的确认框）；ctl.restoreWeek：改回原来的状态。
      if (ctl.draftWeek) {
        const w = weeks.get(ctl.draftWeek);
        if (w) {
          savedWeekStatus = { ws: ctl.draftWeek, status: w.status, published_at: w.published_at };
          w.status = "draft";
          w.published_at = null;
        }
        delete ctl.draftWeek;
      }
      if (ctl.restoreWeek && savedWeekStatus) {
        const w = weeks.get(savedWeekStatus.ws);
        if (w) Object.assign(w, { status: savedWeekStatus.status, published_at: savedWeekStatus.published_at });
        savedWeekStatus = null;
        delete ctl.restoreWeek;
      }
      if (ctl.jingAccepted !== undefined) {
        jingAnswer = ctl.jingAccepted ? "accepted" : null;
        delete ctl.jingAccepted;
      }
      // ctl.jingAnswer：直接设 Jing 的回应（"wants_changes" / "no_answer" / null = 不在名单）。
      if (ctl.jingAnswer !== undefined) {
        jingAnswer = ctl.jingAnswer;
        delete ctl.jingAnswer;
      }
      return send(res, 200, ctl);
    }
    if (p === "/auth/login") {
      res.setHeader("Content-Type", "text/html");
      return res.end("LOGIN");
    }
    const entry = { method: req.method, path: p, query: url.search };
    log.push(entry);
    if (ctl.fail401) return send(res, 401, { detail: "Authentication required" });
    // ── G411（94）：两组（Reservation Team / Admin - Office staff）。ctl.sections = true 时打开（= 后端上了 sections）。
    //   ?section=admin_office 的设置 / 规则 / 员工各自一份；不带 section = Reservation（照旧那份）。
    //   改名 PUT /api/schedule/sections/{key}；员工换组 PUT employees/{id} {section}，本组本周起还有班 ⇒ 409 has_future_shifts（照后端方案）。
    if (ctl.sections) {
      const sec = url.searchParams.get("section") || "reservation_team";
      const secOf = (e) => e.section || "reservation_team";
      if (p === "/api/schedule/sections" && req.method === "GET") return send(res, 200, { sections: g411.sections, my_section: ctl.mySection ?? null });
      const secMatch = /^\/api\/schedule\/sections\/([a-z_]+)$/.exec(p);
      if (secMatch && req.method === "PUT") {
        if (!holds("settings.schedule")) return send(res, 403, { detail: "You don't have permission: Settings: Schedule work window and shift types." });
        const b = await readBody(req);
        entry.body = b;
        const s = g411.sections.find((x) => x.key === secMatch[1]);
        if (!s) return send(res, 404, { detail: "Section not found." });
        const label = String(b.label || "").trim();
        if (!label) return send(res, 400, { detail: "label cannot be blank." });
        if (label.length > 60) return send(res, 400, { detail: "label must be at most 60 characters." });
        if (ctl.renameFail) return send(res, 500, { detail: "Mock failure." });
        s.label = label;
        // 契约 §2（8f schedule-sections-2026-12-04）：回 {"section": {key, label, sort_order}}。
        return send(res, 200, { section: s });
      }
      if (p === "/api/schedule/employees" && req.method === "GET") {
        const all = url.searchParams.get("include_inactive") === "1" && ctl.role !== "staff";
        const byOrder = (a, b) => (a.sort_order ?? 1e9) - (b.sort_order ?? 1e9) || a.name.localeCompare(b.name) || a.id - b.id;
        return send(res, 200, { employees: employees.filter((e) => secOf(e) === sec && (all || e.is_active)).sort(byOrder) });
      }
      if (p === "/api/schedule/employees" && req.method === "POST" && sec !== "reservation_team") {
        if (ctl.role === "staff") return send(res, 403, { detail: "Only an admin or supervisor can add employees." });
        const b = await readBody(req);
        entry.body = b;
        const name = String(b.name || "").trim();
        if (!name) return send(res, 400, { detail: "Name is required." });
        const created = { id: nextEmployeeId++, name, email: String(b.email || "").trim(), is_active: true, section: sec, sort_order: Math.max(0, ...employees.map((e) => e.sort_order ?? 0)) + 1 };
        employees.push(created);
        return send(res, 200, created);
      }
      const em = /^\/api\/schedule\/employees\/(\d+)$/.exec(p);
      if (em && req.method === "PUT" && ctl.role !== "staff") {
        const b = await readBody(req);
        req.g411Body = b;
        const e = employees.find((x) => x.id === Number(em[1]));
        if (e && b.section !== undefined && b.section !== secOf(e)) {
          const from = g411.sections.find((x) => x.key === secOf(e));
          const to = g411.sections.find((x) => x.key === b.section);
          if (!to) return send(res, 400, { detail: "Unknown section." });
          const since = ctl.futureFrom || "0000-00-00";
          const byWeek = new Map();
          for (const [ws, w] of weeks) for (const s of w.slots) if (s.employee_id === e.id && s.date >= since) byWeek.set(ws, [...(byWeek.get(ws) || []), s.date]);
          if (byWeek.size) {
            const list = [...byWeek].sort(([a], [b2]) => (a < b2 ? -1 : 1)).map(([week_start, ds]) => ({ week_start, dates: [...new Set(ds)].sort() }));
            return send(res, 409, {
              detail: `Can't move ${e.name} to ${to.label} yet. ${e.name} still has shifts in ${from.label} from this week on. Delete them or give them to someone else, then try again.`,
              code: "has_future_shifts", employee: { id: e.id, name: e.name },
              from_section: { key: from.key, label: from.label }, to_section: { key: to.key, label: to.label }, weeks: list,
            });
          }
          e.section = b.section;
          e.sort_order = Math.max(0, ...employees.map((x) => x.sort_order ?? 0)) + 1;
        }
        // 其余字段照下面原来那段处理（body 已读，交给它）。
      }
      if (sec === "admin_office") {
        const A = g411.admin;
        const payload = () => ({
          work_window: A.days[0].off ? { start_time: "09:00", end_time: "17:00" } : { start_time: A.days[0].start_time, end_time: A.days[0].end_time },
          work_hours: { same_every_day: A.same, days: A.days.map((d, weekday) => ({ weekday, ...d })) },
          shift_types: [...A.shift_types].sort((a, b) => a.sort_order - b.sort_order || (a.key < b.key ? -1 : 1)),
        });
        if (p === "/api/settings/schedule" && req.method === "GET") return send(res, 200, payload());
        if (p === "/api/schedule/rules" && req.method === "GET") return send(res, 200, A.rules);
        if (p.startsWith("/api/settings/schedule/") || p === "/api/schedule/rules") {
          if (!holds("settings.schedule") && p !== "/api/schedule/rules") return send(res, 403, { detail: "You don't have permission: Settings: Schedule work window and shift types." });
          const b = await readBody(req);
          entry.body = b;
          if (p === "/api/schedule/rules" && req.method === "PUT") {
            A.rules = { version: 1, rules: b.rules || [], updated_at: new Date().toISOString().slice(0, 19), updated_by: 1 };
            return send(res, 200, A.rules);
          }
          if (p === "/api/settings/schedule/work-hours" && req.method === "PUT") {
            A.days = [...b.days].sort((x, y) => x.weekday - y.weekday).map((d) => ({ start_time: d.start_time ?? "09:00", end_time: d.end_time ?? "17:00", off: !!d.off }));
            A.same = !!b.same_every_day;
            return send(res, 200, payload().work_hours);
          }
          if (p === "/api/settings/schedule/work-window" && req.method === "PUT") {
            A.days = A.days.map(() => ({ start_time: b.start_time, end_time: b.end_time, off: false }));
            A.same = true;
            return send(res, 200, payload());
          }
          if (p === "/api/settings/schedule/shift-types" && req.method === "POST") {
            // 契约 §3：Admin 组新建 key 自动加 s2_（已带就不重复加），超 20 截短。
            const raw = String(b.key || "").trim().toLowerCase();
            const key = raw && !raw.startsWith("s2_") ? `s2_${raw}`.slice(0, 20) : raw;
            const label = String(b.label || "").trim();
            if (!key || !label) return send(res, 400, { detail: "key and label are required." });
            if (A.shift_types.some((t) => t.key === key)) return send(res, 400, { detail: `Shift type "${key}" already exists.` });
            const t = { key, label, sort_order: b.sort_order ?? 0, is_active: true, default_start_time: b.default_start_time ?? null, default_end_time: b.default_end_time ?? null, ...(b.color ? { color: b.color } : {}) };
            A.shift_types.push(t);
            return send(res, 200, t);
          }
          const stm = /^\/api\/settings\/schedule\/shift-types\/([a-z0-9_]+)$/.exec(p);
          if (stm && req.method === "PUT") {
            const t = A.shift_types.find((x) => x.key === stm[1]);
            if (!t) return send(res, 404, { detail: `Shift type "${stm[1]}" does not exist.` });
            for (const k of ["label", "sort_order", "is_active", "default_start_time", "default_end_time", "color"]) if (b[k] !== undefined) t[k] = b[k];
            return send(res, 200, t);
          }
        }
      }
    }
    // 全部按照勾选（置顶 10c）：ctl.tick = { switchOn, codes } 时回员工权限总开关和我的勾；没有 tick 照旧（接口 404 = 开关关着）。
    if (ctl.tick && p === "/api/settings/dashboard-widgets") return send(res, 200, { readable: true, widgets: [{ key: "staff_permissions", label: "Staff permissions (ops gating)", visibility: ctl.tick.switchOn ? "staff" : "super_admin_only", default: "super_admin_only", visible_to_me: !!ctl.tick.switchOn }] });
    if (ctl.tick && p === "/api/me/permissions") return send(res, 200, { is_superadmin: false, permissions: ctl.tick.codes.map((code) => ({ code, module: code.split(".")[0], wired: true })), default_home: "/dashboard" });
    // 只看勾（2026-11-01）：没设 tick 时按角色标准回（同后端开关关着、标准内全勾）。
    if (p === "/api/me/permissions") return send(res, 200, permsBody(ctl.role));
    if (p === "/api/me") return send(res, 200, meFor(ctl.role));
    // G398（g398-staff-test.js）：ctl.myWeeks = [...] ⇒ GET /api/schedule/my-weeks 原样回 {weeks}；没设 = 404（后端还没有，页面照旧一周一周看）。
    if (p === "/api/schedule/my-weeks" && req.method === "GET")
      // 12-10：ctl.myHolidays = [...] ⇒ 顶层 holidays（G429 契约；用公司假日的组才有）。
      return ctl.myWeeks
        ? send(res, 200, { weeks: ctl.myWeeks, ...(ctl.myHolidays ? { holidays: ctl.myHolidays } : {}) })
        : send(res, 404, { detail: "Not Found" });

    // ── 排班按周编辑占用（Annie 2026-10-19「动手改才提示」；后端排班还没有这组接口，形状照 Dispatch 的 edit-lock）──
    // ctl.lockMode：""（默认）= 接口没上线(404)；"ok" = 占得到；"busy" = 别人在改(409，detail 写谁)。
    const lm = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/edit-lock(\/heartbeat|\/release)?$/.exec(p);
    if (lm && req.method === "POST") {
      if (!ctl.lockMode) return send(res, 404, { detail: "Not Found" });
      if (!lm[2]) {
        if (ctl.lockMode === "busy") return send(res, 409, { detail: "Sam is editing this schedule (since 3:05 PM). Please try again later." });
        return send(res, 200, { token: "lock-tok-1", heartbeat_every_s: 60 });
      }
      if (lm[2] === "/heartbeat") return ctl.lockEnded ? send(res, 409, { detail: "Your editing session ended." }) : send(res, 200, { ok: true });
      return send(res, 200, { released: true });
    }

    // ── Period › Share with staff（后端 33 task/schedule-period-share，2026-11-08）：ctl.periodShare 没开 = 404 ──
    if (p === "/api/schedule/period/share" && req.method === "POST") {
      const b = await readBody(req);
      entry.body = b;
      if (!ctl.periodShare) return send(res, 404, { detail: "Not Found" });
      if (typeof b?.dry_run !== "boolean") return send(res, 400, { detail: "dry_run must be true or false." });
      const add = (ymd, n) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
      const week_starts = Array.from({ length: b.weeks }, (_, i) => add(b.start, i * 7));
      const unpublished = week_starts.filter((w) => weeks.get(w)?.status !== "published");
      const recipients = [{ employee_id: 1, name: "Veronica" }, { employee_id: 2, name: "Lizzie" }];
      // 置顶 109 W4 第二段：no_contact（没邮箱，why "No email"）+ failed（ctl.periodFailed：Bo 链接做不出）；not_reached = failed + no_contact（过渡旧形状）；ctl.periodLegacy = 旧后端只有 not_reached。
      const no_contact = [{ employee_id: 5, name: "Anita", why: "No email" }];
      const failed = ctl.periodFailed ? [{ employee_id: 6, name: "Bo", reason: "link could not be made" }] : [];
      const not_reached = [...failed, ...no_contact.map((p) => ({ employee_id: p.employee_id, name: p.name, reason: "no email" }))];
      const split = ctl.periodLegacy ? {} : { no_contact, failed };
      const end = add(b.start, b.weeks * 7 - 1);
      if (b.dry_run) return send(res, 200, { start: b.start, end, weeks: b.weeks, week_starts, unpublished, recipients, not_reached, ...split, already_shared: ctl.periodShared ? [{ at: "2026-10-03T22:15:00+00:00", by: "Annie" }] : [] });
      if (unpublished.length) return send(res, 409, { detail: { detail: "Publish every week first.", code: "unpublished", weeks: unpublished } });
      ctl.periodShared = true;
      return send(res, 200, { start: b.start, end, weeks: b.weeks, notified: recipients.map((r) => ({ ...r, channels: ["email", "in_app"] })), not_reached, ...split });
    }

    // ── 周三确认下周排班（后端 G138 已上线，`npe-confirmation-service` 4368567，接口说明
    // docs/interfaces/schedule-wed-confirm-2026-10-20.md）── ctl.confirm 没开 = 当没有这个功能（404）。
    // 想加的班：Lizzie 周三 Mid、周五 Open，等 Approve / Decline。
    const cm = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/confirmations$/.exec(p);
    if (cm) {
      if (!ctl.confirm) return send(res, 404, { detail: "Not Found" });
      confirmWeek = cm[1];
      const days = datesOfWeek(cm[1]);
      // 后端 schedule-history：每行带 history_count（ctl.history 开着、ctl.noHistoryCount 没开 = 新后端）
      const withCount = (p) => (ctl.history && !ctl.noHistoryCount ? { ...p, history_count: historyOf(cm[1], p.employee_id).length } : p);
      return send(res, 200, {
        sent_at: "2026-10-07T16:00:00+00:00",
        // G138 形状（4e 2026-10-30 晚「最终接口」）：people 只有回应，请求平铺在 requests 里。
        deadline: "2026-10-01T12:00:00-07:00",
        past_deadline: false,
        empty_draft: false,
        people: [
          { employee_id: 1, name: "Veronica", answer: "accepted", answered_at: "2026-10-07T16:41:00+00:00" },
          { employee_id: 2, name: "Lizzie", answer: "wants_changes", answered_at: "2026-10-07T18:02:00+00:00" },
          { employee_id: 3, name: "Nadia", answer: "counted_accepted", answered_at: null },
          ...(jingAnswer ? [{ employee_id: 4, name: "Jing", answer: jingAnswer, answered_at: jingAnswer === "no_answer" ? null : "2026-10-07T17:00:00+00:00" }] : []),
        ].map(withCount),
        requests: [...pubSwaps(cm[1]), ...confirmSwaps(cm[1]), ...confirmReqs.map((r) => ({
          id: r.id, kind: "add", status: r.status, from: { employee_id: 2, name: "Lizzie" }, my_slot: null, their_slot: null, peer: null,
          date: days[r.dayIdx], shift_type: r.shift_type, peer_timed_out: false, created_at: "2026-10-07T18:02:00+00:00", decided_at: null,
        }))],
      });
    }
    const am = /^\/api\/schedule\/confirmation-requests\/(\d+)\/(approve|decline)$/.exec(p);
    if (am && req.method === "POST") {
      if (!ctl.confirm) return send(res, 404, { detail: "Not Found" });
      if (pubState[am[1]]) {
        if (pubState[am[1]] !== "pending") return send(res, 409, { detail: "This request has already been decided." });
        if (am[2] === "approve" && am[1] === "951") return send(res, 409, { detail: "Veronica can't work Open on Mon 9/28 after a Close on Sun 9/27. A Close shift can't be followed by an Open or Morning shift the next day. Pick another day." });
        pubState[am[1]] = am[2] === "approve" ? "approved" : "declined";
        return send(res, 200, { ok: true });
      }
      if (swapState[am[1]]) {
        if (swapState[am[1]] === "awaiting_peer") return send(res, 409, { detail: "Jing hasn't answered yet." });
        swapState[am[1]] = am[2] === "approve" ? "approved" : "declined";
        return send(res, 200, { ok: true });
      }
      const r = confirmReqs.find((x) => x.id === Number(am[1]));
      if (!r) return send(res, 404, { detail: "Request not found." });
      r.status = am[2] === "approve" ? "approved" : "declined";
      if (r.status === "approved" && confirmWeek) {
        const wk = getOrCreateWeek(confirmWeek);
        const [st, en] = DEFAULT_TIMES[r.shift_type];
        wk.slots.push(slot(datesOfWeek(confirmWeek)[r.dayIdx], r.shift_type, st, en, r.employee_id));
      }
      return send(res, 200, { ok: true });
    }

    if (p === "/api/settings/schedule" && req.method === "GET") {
      // ctl.sundayOff：后端 Working hours 按星期几（work_hours，weekday 0 = 周一 … 6 = 周日），周日 off。
      const base = settingsPayload();
      return send(res, 200, ctl.sundayOff ? { ...base, work_hours: { same_every_day: false, days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start_time: "02:00", end_time: "21:30", off: weekday === 6 })) } } : base);
    }
    // 新增班次类型（置顶 85；后端 routers/schedule.py create_shift_type：key 小写 ≤20、label ≤40、key 重了 400）。
    if (p === "/api/settings/schedule/shift-types" && req.method === "POST" && ctl.phase2) {
      if (!holds("settings.schedule")) return send(res, 403, { detail: "You don't have permission: Settings: Schedule work window and shift types." });
      const b = await readBody(req);
      entry.body = b;
      const key = String(b.key || "").trim().toLowerCase();
      const label = String(b.label || "").trim();
      if (!key || !label) return send(res, 400, { detail: "key and label are required." });
      if (key.length > 20 || label.length > 40) return send(res, 400, { detail: "key must be at most 20 characters and label at most 40." });
      if (ctl.failCreateLabel && label === ctl.failCreateLabel) return send(res, 400, { detail: "Mock failure for this shift type." });
      if (settings.shift_types.some((t) => t.key === key)) return send(res, 400, { detail: `Shift type "${key}" already exists.` });
      const hasS = b.default_start_time != null;
      if (hasS !== (b.default_end_time != null)) return send(res, 400, { detail: "Send both default_start_time and default_end_time, or neither." });
      if (ctl.shiftColors && b.color !== undefined && !SHIFT_COLOR_NAMES.includes(b.color)) return send(res, 400, { detail: "Unknown colour." });
      settings.shift_types.push({ key, label, sort_order: b.sort_order ?? 0, is_active: true, ...(ctl.shiftColors && b.color ? { color: b.color } : {}) });
      DEFAULT_TIMES[key] = hasS ? [b.default_start_time, b.default_end_time] : [null, null];
      return send(res, 200, settingsPayload().shift_types.find((t) => t.key === key));
    }
    const stMatch = /^\/api\/settings\/schedule\/shift-types\/([a-z0-9_]+)$/.exec(p);
    if (stMatch && req.method === "PUT" && ctl.phase2) {
      if (!holds("settings.schedule")) return send(res, 403, { detail: "You don't have permission: Settings: Schedule work window and shift types." });
      const b = await readBody(req);
      entry.body = b;
      const t = settings.shift_types.find((x) => x.key === stMatch[1]);
      if (!t) return send(res, 404, { detail: `Shift type "${stMatch[1]}" does not exist.` });
      const hasS = b.default_start_time !== undefined && b.default_start_time !== null;
      const hasE = b.default_end_time !== undefined && b.default_end_time !== null;
      if (hasS !== hasE) return send(res, 400, { detail: "Send both default_start_time and default_end_time, or neither." });
      if (b.label !== undefined && !String(b.label).trim()) return send(res, 400, { detail: "label cannot be blank." });
      if (hasS && b.default_start_time === b.default_end_time) return send(res, 400, { detail: "default_start_time and default_end_time cannot be the same." });
      if (ctl.shiftTypePutFail === stMatch[1]) return send(res, 500, { detail: "Mock failure." });
      if (ctl.shiftColors && b.color !== undefined && !SHIFT_COLOR_NAMES.includes(b.color)) return send(res, 400, { detail: "Unknown colour." });
      if (b.label !== undefined) t.label = String(b.label).trim();
      if (b.sort_order !== undefined) t.sort_order = b.sort_order;
      if (b.is_active !== undefined) t.is_active = b.is_active;
      // 旧后端不认 color：ctl.shiftColors 没开时照样收、不存（同 payload.get 忽略多的键）。
      if (ctl.shiftColors && b.color !== undefined) t.color = b.color;
      DEFAULT_TIMES[stMatch[1]] = hasS ? [b.default_start_time, b.default_end_time] : [null, null];
      return send(res, 200, settingsPayload().shift_types.find((x) => x.key === stMatch[1]));
    }

    // ---- 二期：休假。
    if (ctl.phase2 && p === "/api/schedule/time-off" && req.method === "PUT") {
      if (ctl.role === "staff") return send(res, 403, { detail: "Only a supervisor or above can edit the schedule." });
      const b = await readBody(req);
      entry.body = b;
      if (!["pto", "sick", "personal"].includes(b.kind || "pto")) {
        return send(res, 400, { detail: "kind must be one of: pto, sick, personal." });
      }
      const emp = employees.find((e) => e.id === b.employee_id);
      if (!emp) return send(res, 400, { detail: "Employee not found." });
      const n = normNote(b.note);
      if (!n.ok) return send(res, 400, { detail: n.detail });
      for (const d of b.dates || []) {
        const clash = [...weeks.values()].some((w) =>
          w.slots.some((s) => s.date === d && s.employee_id === emp.id),
        );
        if (clash) {
          return send(res, 400, { detail: `${emp.name} already has a shift on ${d}, so time off can't be set for that day.` });
        }
      }
      const written = [];
      for (const d of [...new Set(b.dates || [])].sort()) {
        let row = timeOff.find((t) => t.employee_id === emp.id && t.date === d);
        if (!row) {
          row = { id: nextTimeOffId++, employee_id: emp.id, date: d, kind: "pto", note: null };
          timeOff.push(row);
        }
        row.kind = b.kind || "pto";
        row.note = n.value;
        written.push(row);
      }
      return send(res, 200, { time_off: written });
    }
    const toMatch = /^\/api\/schedule\/time-off\/(\d+)$/.exec(p);
    if (ctl.phase2 && toMatch && req.method === "DELETE") {
      if (ctl.role === "staff") return send(res, 403, { detail: "Only a supervisor or above can edit the schedule." });
      const id = Number(toMatch[1]);
      if (!timeOff.some((t) => t.id === id)) return send(res, 404, { detail: "Time off not found." });
      timeOff = timeOff.filter((t) => t.id !== id);
      return send(res, 200, { ok: true });
    }
    if (p === "/api/settings/schedule/work-window" && req.method === "PUT") {
      if (!holds("settings.schedule")) {
        return send(res, 403, { detail: "You don't have permission: Settings: Schedule work window and shift types." });
      }
      const b = await readBody(req);
      entry.body = b;
      settings.work_window = { start_time: b.start_time, end_time: b.end_time };
      // 旧接口：7 天都设成这一组、off 全取消、same_every_day = true（同后端）。
      workDays = null;
      workSame = true;
      return send(res, 200, settings);
    }
    if (p === "/api/settings/schedule/work-hours" && req.method === "PUT" && ctl.workHours) {
      if (!holds("settings.schedule")) {
        return send(res, 403, { detail: "You don't have permission: Settings: Schedule work window and shift types." });
      }
      const b = await readBody(req);
      entry.body = b;
      if (!Array.isArray(b.days) || b.days.length !== 7) return send(res, 400, { detail: "days must list all 7 weekdays." });
      const cur = workDaysNow();
      const next = [];
      for (const d of [...b.days].sort((x, y) => x.weekday - y.weekday)) {
        const keep = cur[d.weekday];
        const st = d.start_time ?? (d.off ? keep.start_time : null);
        const en = d.end_time ?? (d.off ? keep.end_time : null);
        if (!st || !en) return send(res, 400, { detail: `${DAY_NAMES[d.weekday]}: start and end time are required.` });
        if (st === en) return send(res, 400, { detail: `${DAY_NAMES[d.weekday]}: start and end time cannot be the same.` });
        next.push({ start_time: st, end_time: en, off: !!d.off });
      }
      if (b.same_every_day && next.some((d) => d.start_time !== next[0].start_time || d.end_time !== next[0].end_time || d.off !== next[0].off)) {
        return send(res, 400, { detail: "Same every day is on, so all 7 days must have the same hours." });
      }
      workDays = next;
      workSame = !!b.same_every_day;
      settings.work_window = { start_time: next[0].start_time, end_time: next[0].end_time };
      return send(res, 200, workHoursPayload());
    }

    if (p === "/api/schedule/employees" && req.method === "GET") {
      const all = url.searchParams.get("include_inactive") === "1" && ctl.role !== "staff";
      const byOrder = (a, b) => (a.sort_order ?? 1e9) - (b.sort_order ?? 1e9) || a.name.localeCompare(b.name) || a.id - b.id;
      const list = (all ? employees : employees.filter((e) => e.is_active)).slice().sort(byOrder);
      // G435（后端 list_employees schedule.py:743-748）：ctl.g435 开着才带 account_linked；ctl.g435Unlinked = 没绑账号的 id，
      // ctl.g435Emails = {id: email} 只改 GET 回的邮箱（造「同邮箱另一行已绑」）。
      return send(res, 200, { employees: ctl.g435 ? list.map((e) => ({ ...e, email: (ctl.g435Emails || {})[e.id] ?? e.email, account_linked: !(ctl.g435Unlinked || []).includes(e.id) })) : list });
    }
    // 存排班表的员工顺序（后端 schedule-employee-flags）：在用的人整份按新顺序，缺 / 多 / 重复 ⇒ 400。
    if (p === "/api/schedule/employees/order" && req.method === "PUT") {
      if (ctl.role === "staff") return send(res, 403, { detail: "Only a supervisor or above can edit the schedule." });
      const b = await readBody(req);
      entry.body = b;
      const ids = b && b.employee_ids;
      const active = employees.filter((e) => e.is_active).map((e) => e.id);
      if (ctl.orderFail || !Array.isArray(ids) || ids.length !== active.length || new Set(ids).size !== ids.length || !ids.every((id) => active.includes(id))) {
        return send(res, 400, { detail: "employee_ids must list every active employee exactly once." });
      }
      ids.forEach((id, i) => { employees.find((e) => e.id === id).sort_order = i + 1; });
      return send(res, 200, { employees: ids.map((id) => employees.find((e) => e.id === id)) });
    }
    if (p === "/api/schedule/employees" && req.method === "POST") {
      if (ctl.role === "staff") {
        return send(res, 403, { detail: "Only an admin or supervisor can add employees." });
      }
      const b = await readBody(req);
      entry.body = b;
      const name = String(b.name || "").trim();
      if (!name) return send(res, 400, { detail: "Name is required." });
      const created = { id: nextEmployeeId++, name, email: String(b.email || "").trim(), is_active: true, sort_order: Math.max(0, ...employees.map((e) => e.sort_order ?? 0)) + 1 };
      employees.push(created);
      return send(res, 200, created);
    }

    // ---- 规则（后端 GET / PUT /api/schedule/rules；只存、只校验）和整周批量建（slots/bulk）。
    if (p === "/api/schedule/rules") {
      if (ctl.rulesMissing) return send(res, 404, { detail: "Not Found" });
      if (req.method === "GET") return send(res, 200, rulesDoc);
      if (req.method === "PUT") {
        if (ctl.role === "staff") return send(res, 403, { detail: "Only a supervisor or above can change the rules." });
        const b = await readBody(req);
        entry.body = b;
        if (b.version !== 1) return send(res, 400, { detail: 'Only "version": 1 is supported.' });
        // 1a 11-10：强制回后端 G272（b898617f）的 400 原话，看前端是不是原样红字。
        if (ctl.rulesFailDetail) return send(res, 400, { detail: ctl.rulesFailDetail });
        // 置顶 110（后端 40 核过的形状）：多了 max_per_shift_day、weekly_hours_alert；min_days_on_shift 选人三选一、employee_ids: [] 拒。
        const pre = (i, r) => `Rule ${i + 1} (${r.type}, id "${r.id}"): `;
        const known = ["shift_times", "fixed_shift", "weekend_rotation", "cannot_work", "days_per_week", "min_days_on_shift", "min_rest", "after_shift", "coverage", "exclude_from_rotation", "max_per_shift_day", "weekly_hours_alert"];
        for (let i = 0; i < (b.rules || []).length; i++) {
          const r = b.rules[i];
          // 置顶 118：max_days_on_shift 后端还没加进白名单（schedule_rules.py _RULE_SPECS）⇒ 照后端原话 400；ctl.maxDaysOk 模拟后端加好以后。
          const allowed = ctl.maxDaysOk ? [...known, "max_days_on_shift"] : known;
          if (!allowed.includes(r.type)) return send(res, 400, { detail: `Rule ${i + 1} (id "${r.id}"): type must be one of: ${known.join(", ")}.` });
          const pr = r.params || {};
          if (r.type === "min_days_on_shift") {
            const given = ["employee_id", "employee_ids", "exclude_employee_ids"].filter((k) => pr[k] != null);
            if (given.length > 1) return send(res, 400, { detail: `Rule ${i + 1} (min_days_on_shift, id "${r.id}"): params: use only one of employee_id, employee_ids, exclude_employee_ids.` });
            if (Array.isArray(pr.employee_ids) && !pr.employee_ids.length) return send(res, 400, { detail: `Rule ${i + 1} (min_days_on_shift, id "${r.id}"): params.employee_ids must list at least one employee.` });
          }
          if (r.type === "max_per_shift_day" && !(Number.isInteger(pr.max) && pr.max >= 1 && pr.max <= 20)) return send(res, 400, { detail: `Rule ${i + 1} (max_per_shift_day, id "${r.id}"): params.max must be a whole number from 1 to 20.` });
          // 置顶 110 续（后端 G272 b898617f 已上 main，文案照后端）：exceptions [{from, to?, max, shift_type?}]。
          if (r.type === "max_per_shift_day" && pr.exceptions != null) {
            if (!Array.isArray(pr.exceptions)) return send(res, 400, { detail: `${pre(i, r)}params.exceptions must be a list.` });
            for (let j = 0; j < pr.exceptions.length; j++) {
              const x = pr.exceptions[j];
              const bad = Object.keys(x).filter((k) => !["from", "to", "max", "shift_type"].includes(k));
              if (bad.length) return send(res, 400, { detail: `${pre(i, r)}params.exceptions item ${j + 1} has unknown key(s): ${bad.join(", ")}.` });
              if (!/^\d{4}-\d{2}-\d{2}$/.test(x.from || "")) return send(res, 400, { detail: `${pre(i, r)}params.exceptions item ${j + 1}: from must be a date like "2026-11-15".` });
              if (x.to != null && (!/^\d{4}-\d{2}-\d{2}$/.test(x.to) || x.to < x.from)) return send(res, 400, { detail: `${pre(i, r)}params.exceptions item ${j + 1}: to must be on or after from.` });
              if (!(Number.isInteger(x.max) && x.max >= 1 && x.max <= 20)) return send(res, 400, { detail: `${pre(i, r)}params.exceptions item ${j + 1}: max must be a whole number from 1 to 20.` });
            }
          }
          if (r.type === "weekly_hours_alert" && !(typeof pr.hours === "number" && pr.hours >= 1 && pr.hours <= 80)) return send(res, 400, { detail: `Rule ${i + 1} (weekly_hours_alert, id "${r.id}"): params.hours must be a number from 1 to 80.` });
        }
        rulesDoc = { version: 1, rules: b.rules || [], updated_at: new Date().toISOString().slice(0, 19), updated_by: 1 };
        return send(res, 200, rulesDoc);
      }
    }
    const bulkMatch = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/slots\/bulk$/.exec(p);
    if (bulkMatch && req.method === "POST") {
      if (ctl.role === "staff") return send(res, 403, { detail: "Only a supervisor or above can edit the schedule." });
      const b = await readBody(req);
      entry.body = b;
      const ws = bulkMatch[1];
      const existing = weeks.get(ws);
      if (existing && existing.status === "published") {
        return send(res, 400, { detail: "This week has already been published, so slots can't be bulk-created for it." });
      }
      const list = b.slots || [];
      if (list.length > 300) return send(res, 400, { detail: "Too many slots in one request (max 300)." });
      const inWeek = datesOfWeek(ws);
      for (let i = 0; i < list.length; i++) {
        const sl = list[i];
        if (!inWeek.includes(sl.date)) return send(res, 400, { detail: `Slot ${i + 1}: date must fall within this week.` });
        if (sl.employee_id != null && !employees.some((e) => e.id === sl.employee_id && e.is_active)) {
          return send(res, 400, { detail: `Slot ${i + 1}: employee ${sl.employee_id} is not active.` });
        }
      }
      const weekData = existing || { week_start: ws, status: "draft", published_at: null, published_by: null, copied_from: null, slots: [] };
      weeks.set(ws, weekData);
      const deleted = b.replace ? weekData.slots.length : 0;
      if (b.replace) weekData.slots = [];
      const made = list.map((sl) => slot(sl.date, sl.shift_type, sl.start_time, sl.end_time, sl.employee_id ?? null));
      weekData.slots.push(...made);
      return send(res, 200, { week_start: ws, status: weekData.status, deleted, slots: made });
    }

    const empMatch = /^\/api\/schedule\/employees\/(\d+)$/.exec(p);
    if (empMatch && req.method === "PUT") {
      if (ctl.role === "staff") return send(res, 403, { detail: "Only an admin or supervisor can edit employees." });
      const b = req.g411Body || (await readBody(req));
      entry.body = b;
      const e = employees.find((x) => x.id === Number(empMatch[1]));
      if (!e) return send(res, 404, { detail: "Employee not found." });
      if (b.name !== undefined) {
        if (!String(b.name).trim()) return send(res, 400, { detail: "name cannot be blank." });
        e.name = String(b.name).trim();
      }
      if (b.email !== undefined) {
        const em = String(b.email).trim() || null;
        if (em && employees.some((x) => x.id !== e.id && x.email === em)) {
          return send(res, 400, { detail: `"${em}" is already on the schedule roster.` });
        }
        e.email = em;
      }
      // 重新启用的人排到最后（后端 schedule-employee-flags：sort_order = 最大值 + 1）。
      if (b.is_active === true && !e.is_active) e.sort_order = Math.max(0, ...employees.map((x) => x.sort_order ?? 0)) + 1;
      if (b.is_active !== undefined) e.is_active = !!b.is_active;
      // 测试用的人（Annie 2026-10-30 选 A，后端 57 在加 schedule_employees.is_test）
      if (b.is_test !== undefined) e.is_test = !!b.is_test;
      // 算不算值班人头（Annie 11-02「Anita不算的」，后端 9e 在加 schedule_employees.counts_for_coverage）
      if (b.counts_for_coverage !== undefined) e.counts_for_coverage = !!b.counts_for_coverage;
      return send(res, 200, e);
    }

    // 已发布的周被改动（后端 8e「改完再发」）：记下有没发的改动，Publish again 时清掉。
    const editMatch = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/slots/.exec(p);
    if (editMatch && req.method !== "GET" && ctl.role !== "staff") {
      const w = weeks.get(editMatch[1]);
      if (w && w.status === "published") w.unsent = true;
      // 单项接口改了时段：version 跟着变（后端 G218：version = schedule_weeks.updated_at）。
      if (w) bumpVersion(w);
    }

    const weekMatch = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})$/.exec(p);
    if (weekMatch && req.method === "GET") {
      const weekData = getOrCreateWeek(weekMatch[1]);
      if (ctl.role === "staff" && weekData.status !== "published") {
        return send(res, 403, { detail: "This week hasn't been published yet." });
      }
      return send(res, 200, weekPayload(weekData));
    }

    // ── 整周一个 Save（后端 G218，ef task/g218-week-save 57f250e，docs/interfaces/schedule-week-changes-2026-10-30.md）──
    // 整批一个事务；409 locked / stale / coverage_gap、400 带 op_index（detail 句子从 1 数）。
    // ctl.changesLocked = 别人占着锁；ctl.inactiveEmployee = 这个员工 id 不在职（批量里指派会被拒）；
    // ctl.changesNewToken = 锁过期被重新占住时回的新 token。GET /__bump?week= 模拟别人存过（version 变）。
    const changesMatch = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/changes$/.exec(p);
    if (changesMatch && req.method === "POST") {
      if (ctl.role === "staff") return send(res, 403, { detail: "Only a supervisor or above can edit the schedule." });
      const b = await readBody(req);
      entry.body = b;
      changesLog.push({ week: changesMatch[1], body: b });
      const token = ctl.changesNewToken || b.lock_token || "lock-tok-1";
      // ctl.changes404 = 生产后端还没部署 G218（这条路由不存在，FastAPI 回 404 {detail:"Not Found"}）。
      if (ctl.changes404) return send(res, 404, { detail: "Not Found" });
      if (ctl.changesLocked) return send(res, 409, { detail: { detail: "Sam is editing this week (since 8:40 PM). Wait until Sam saves, then save again.", code: "locked" } });
      if (!b || !Array.isArray(b.ops) || !b.ops.length) return send(res, 400, { detail: "Send at least one change." });
      if (!b.base_version) return send(res, 400, { detail: "base_version is required." });
      const weekData = getOrCreateWeek(changesMatch[1]);
      const cur = weekData.version || "v0";
      if (b.base_version !== cur) {
        return send(res, 409, { detail: { detail: "This week was changed by someone else at 8:47 PM, after you opened it.", code: "stale", version: cur, lock_token: token } });
      }
      const work = weekData.slots.map((s) => ({ ...s }));
      const created = {};
      const refs = {};
      const fail = (i, msg, slotRef) => send(res, 400, { detail: { detail: `Change ${i + 1}: ${msg}`, op_index: i, slot: slotRef ?? null, lock_token: token } });
      const find = (ref) => (typeof ref === "string" ? work.find((s) => s.id === refs[ref]) : work.find((s) => s.id === ref));
      const canWork = (empId, date) => {
        if (empId == null) return null;
        const emp = employees.find((e) => e.id === empId);
        if (!emp) return "That employee doesn't exist.";
        if (!emp.is_active || ctl.inactiveEmployee === empId) return `${emp.name} is not an active employee, so they can't be scheduled.`;
        const off = timeOff.find((t) => t.employee_id === empId && t.date === date);
        if (ctl.phase2 && off) return `${emp.name} has time off on ${date}, so they can't be scheduled that day.`;
        return null;
      };
      for (let i = 0; i < b.ops.length; i++) {
        const op = b.ops[i];
        if (op.op === "create") {
          if (!settings.shift_types.some((t) => t.key === op.shift_type)) return fail(i, "Unknown shift type.", op.ref);
          const why = canWork(op.employee_id, op.date);
          if (why) return fail(i, why, op.ref);
          const s = slot(op.date, op.shift_type, op.start_time, op.end_time, op.employee_id ?? null);
          s.note = op.note ?? null;
          work.push(s);
          if (op.ref) {
            refs[op.ref] = s.id;
            created[op.ref] = s.id;
          }
          continue;
        }
        const s = find(op.slot);
        if (!s) return fail(i, "That shift no longer exists.", op.slot);
        if (op.op === "assign") {
          const why = canWork(op.employee_id, s.date);
          if (why) return fail(i, why, op.slot);
          s.employee_id = op.employee_id ?? null;
        } else if (op.op === "time") {
          s.start_time = op.start_time;
          s.end_time = op.end_time;
        } else if (op.op === "note") {
          const n = normNote(op.note ?? "");
          if (!n.ok) return fail(i, n.detail, op.slot);
          s.note = n.value;
        } else if (op.op === "delete") {
          work.splice(work.indexOf(s), 1);
        } else return fail(i, "Unknown change.", op.slot);
      }
      if (weekData.status === "published") {
        // 照后端 _new_gaps：只列这次改动造成的新空档（改动前就有的、被包住的不算）；原话照后端 EditGapError。
        const before = gapsFor(weekData);
        const fresh = gapsFor({ ...weekData, slots: work }).filter((g) => !before.some((b) => b.date === g.date && b.start_time <= g.start_time && g.end_time <= b.end_time));
        if (fresh.length) {
          return send(res, 409, { detail: { detail: "This change would leave a gap in coverage, so it wasn't saved.", code: "coverage_gap", gaps: fresh } });
        }
        weekData.unsent = true;
      }
      weekData.slots = work;
      bumpVersion(weekData);
      return send(res, 200, { week: weekPayload(weekData), created, applied: b.ops.length, notified: [], lock_token: token });
    }

    const slotsMatch = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/slots$/.exec(p);
    if (slotsMatch && req.method === "POST") {
      if (ctl.role === "staff") {
        return send(res, 403, { detail: "Only a supervisor or above can edit the schedule." });
      }
      const b = await readBody(req);
      entry.body = b;
      const weekData = getOrCreateWeek(slotsMatch[1]);
      const created = slot(b.date, b.shift_type, b.start_time, b.end_time, null);
      if (ctl.phase2 && b.note !== undefined) {
        const n = normNote(b.note);
        if (!n.ok) return send(res, 400, { detail: n.detail });
        created.note = n.value;
      }
      weekData.slots.push(created);
      return send(res, 200, created);
    }

    const slotIdMatch = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/slots\/(\d+)$/.exec(p);
    if (slotIdMatch && req.method === "DELETE") {
      if (ctl.role === "staff") {
        return send(res, 403, { detail: "Only a supervisor or above can edit the schedule." });
      }
      const weekData = getOrCreateWeek(slotIdMatch[1]);
      const id = Number(slotIdMatch[2]);
      weekData.slots = weekData.slots.filter((s) => s.id !== id);
      return send(res, 200, { ok: true });
    }

    const slotTimeMatch = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/slots\/(\d+)\/time$/.exec(p);
    if (slotTimeMatch && req.method === "PUT") {
      if (ctl.role === "staff") {
        return send(res, 403, { detail: "Only a supervisor or above can edit the schedule." });
      }
      const b = await readBody(req);
      entry.body = b;
      const weekData = getOrCreateWeek(slotTimeMatch[1]);
      const s = findSlot(weekData, Number(slotTimeMatch[2]));
      if (!s) return send(res, 404, { detail: "That slot no longer exists." });
      s.start_time = b.start_time;
      s.end_time = b.end_time;
      s.updated_by = 1;
      s.updated_at = new Date().toISOString();
      return send(res, 200, s);
    }

    const slotNoteMatch = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/slots\/(\d+)\/note$/.exec(p);
    if (ctl.phase2 && slotNoteMatch && req.method === "PUT") {
      if (ctl.role === "staff") return send(res, 403, { detail: "Only a supervisor or above can edit the schedule." });
      const b = await readBody(req);
      entry.body = b;
      const weekData = getOrCreateWeek(slotNoteMatch[1]);
      const s = findSlot(weekData, Number(slotNoteMatch[2]));
      if (!s) return send(res, 404, { detail: "That slot no longer exists." });
      const n = normNote(b.note);
      if (!n.ok) return send(res, 400, { detail: n.detail });
      s.note = n.value;
      return send(res, 200, s);
    }

    const slotAssignMatch =/^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/slots\/(\d+)\/assign$/.exec(p);
    if (slotAssignMatch && req.method === "PUT") {
      if (ctl.role === "staff") {
        return send(res, 403, { detail: "Only a supervisor or above can edit the schedule." });
      }
      const b = await readBody(req);
      entry.body = b;
      const weekData = getOrCreateWeek(slotAssignMatch[1]);
      const s = findSlot(weekData, Number(slotAssignMatch[2]));
      if (!s) return send(res, 404, { detail: "That slot no longer exists." });
      if (ctl.phase2 && b.employee_id != null) {
        const off = timeOff.find((t) => t.employee_id === b.employee_id && t.date === s.date);
        if (off) {
          const emp = employees.find((e) => e.id === b.employee_id);
          return send(res, 400, { detail: `${emp.name} has time off on ${s.date}, so they can't be scheduled that day.` });
        }
      }
      s.employee_id = b.employee_id ?? null;
      s.updated_by = 1;
      s.updated_at = new Date().toISOString();
      return send(res, 200, s);
    }

    // ── 每个人这一周的往来记录（后端 ef task/schedule-person-history 的约定形状，还没上 main）──
    // ctl.history 没开 = 后端还没上（404）；staff（没有 schedule.edit）403；ctl.historyFail = 500 原话。
    // Jing（4）默认一整套 9 种；别人没有记录。Send to confirm 发送成功会追加 changes_sent（重置了 Looks good 再加 answer_reset）。
    const hm = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/employees\/(\d+)\/history$/.exec(p);
    if (hm && req.method === "GET") {
      if (!ctl.history) return send(res, 404, { detail: "Not Found" });
      if (ctl.role === "staff") return send(res, 403, { detail: "You don't have access to schedule.edit." });
      if (ctl.historyFail) return send(res, 500, { detail: ctl.historyFail });
      const emp = employees.find((e) => e.id === Number(hm[2]));
      if (!emp) return send(res, 404, { detail: "No such employee." });
      return send(res, 200, { week_start: hm[1], employee_id: emp.id, name: emp.name, events: historyOf(hm[1], emp.id) });
    }

    const sendMatch = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/employees\/(\d+)\/send-changes$/.exec(p);
    if (sendMatch && req.method === "POST") {
      if (ctl.role === "staff") return send(res, 403, { detail: "Only a supervisor or above can send schedule changes." });
      const emp = employees.find((e) => e.id === Number(sendMatch[2]));
      if (!emp) return send(res, 404, { detail: "No such employee." });
      // 错误原话照后端 G217（ef）：400 没邮箱 / 没变化 / 非生产；409 要先 Publish again；502 / 503。ctl.sendFailStatus 默认 400。
      if (!emp.email) return send(res, 400, { detail: `No email for ${emp.name}. Add it in Employees, then send.` });
      if (ctl.sendFail) return send(res, ctl.sendFailStatus || 400, { detail: ctl.sendFail });
      const weekData = getOrCreateWeek(sendMatch[1]);
      const at = new Date().toISOString();
      weekData.sent = { ...(weekData.sent || {}), [emp.id]: { at, by: "ZZ Test" } };
      sendLog.push({ week: sendMatch[1], employee_id: emp.id });
      // 往来记录：这次发的那几行（照后端 changes_sent）；重置了 Looks good 再记一条 answer_reset。
      const sentLines = (pendingChangesOf(weekData).find((c) => c.employee_id === emp.id)?.items || []).map((i) => `${i.date}: ${i.before ?? "not scheduled"} → ${i.after ?? "removed"}`);
      if (ctl.history) historyOf(sendMatch[1], emp.id).push({ id: nextHistoryId++, at, kind: "changes_sent", by: "ZZ Test", by_kind: "staff", lines: sentLines, channels: ctl.sendEmailOnly ? ["email"] : ["email", "in_app"], title: `Please confirm your schedule changes — week of ${sendMatch[1]}` });
      if (ctl.history && emp.id === 4 && jingAnswer === "accepted") historyOf(sendMatch[1], emp.id).push({ id: nextHistoryId++, at, kind: "answer_reset", by: "ZZ Test", by_kind: "staff", lines: [], channels: [] });
      // G217 ef（Annie 定「重置」）：发送成功后，原来点 Looks good 的人回到 No answer；wants_changes 不动。
      if (emp.id === 4 && jingAnswer === "accepted") jingAnswer = "no_answer";
      return send(res, 200, { sent_at: at, sent_by: "ZZ Test", channels: ctl.sendEmailOnly ? ["email"] : ["email", "in_app"] });
    }

    const publishMatch = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/publish$/.exec(p);
    if (publishMatch && req.method === "POST") {
      if (ctl.role === "staff") {
        return send(res, 403, { detail: "Only a supervisor or above can publish the schedule." });
      }
      const weekData = getOrCreateWeek(publishMatch[1]);
      const gaps = gapsFor(weekData);
      // Publish anyway（preview 需要后端 B1）：body {allow_gaps: true}，只给 admin 及以上；supervisor 带了也 403。
      const pubBody = await readBody(req).catch(() => null);
      publishLog.push({ week: publishMatch[1], body: pubBody, role: ctl.role });
      const allowGaps = !!(pubBody && pubBody.allow_gaps === true);
      // 后端 d2bc2cf：不是 admin / superadmin 却带了 allow_gaps ⇒ 403，不管有没有空档。
      if (allowGaps && !(ctl.role === "admin" || ctl.role === "superadmin")) {
        return send(res, 403, { detail: "Only admins can publish with a gap. Fill the gap first." });
      }
      if (gaps.length > 0 && !allowGaps) {
        // 后端 HTTPException(400, {detail, gaps}) ⇒ 响应体 {detail: {detail, gaps}}。
        return send(res, 400, {
          detail: { detail: "Can't publish — there's a gap in coverage.", gaps },
        });
      }
      // 已发布的周再 Publish：不再 409，成功；republished = true。
      // 通知规则（Annie 10-29「同意」）：重新发布只发给班有变化的人（和他们的主管，mock 不算主管）。
      const republished = weekData.status === "published";
      const shiftsOf = (id) => JSON.stringify(weekData.slots.filter((s) => s.employee_id === id).map((s) => [s.date, s.shift_type, s.start_time, s.end_time]).sort());
      const before = weekData.snapshot || {};
      const ids = new Set([...Object.keys(before).map(Number), ...weekData.slots.map((s) => s.employee_id).filter((x) => x != null)]);
      const changed = new Set([...ids].filter((id) => (before[id] || "[]") !== shiftsOf(id)));
      weekData.snapshot = Object.fromEntries([...ids].map((id) => [id, shiftsOf(id)]));
      weekData.unsent = false;
      weekData.sent = {};
      weekData.status = "published";
      bumpVersion(weekData);
      weekData.published_at = new Date().toISOString();
      weekData.published_by = 1;
      const scheduledIds = new Set(weekData.slots.filter((s) => s.employee_id != null).map((s) => s.employee_id));
      const notified = employees
        .filter((e) => scheduledIds.has(e.id))
        .map((e) => ({ employee_id: e.id, name: e.name, channels: e.email ? ["in_app", "email"] : ["in_app"] }));
      return send(res, 200, {
        week_start: publishMatch[1],
        status: "published",
        published_at: weekData.published_at,
        published_by: weekData.published_by,
        republished,
        // 后端 82：Publish again 且整周一点没变 ⇒ true（ctl.noNothingChanged = 旧后端，不带这个字段）
        ...(ctl.noNothingChanged ? {} : { nothing_changed: republished && changed.size === 0 }),
        gaps,
        // 置顶 15（后端 ef task/republish-recipients-by-perm）：notified 只列真发出去的；ctl.notReached = {员工 id: 原因} 的人挪到 not_reached。
        ...(() => {
          const all = republished ? employees.filter((e) => changed.has(e.id)).map((e) => ({ employee_id: e.id, name: e.name, channels: e.email ? ["in_app", "email"] : ["in_app"] })) : notified;
          const nr = ctl.notReached || {};
          return {
            notified: all.filter((p) => !(p.employee_id in nr)),
            ...(ctl.notReached ? { not_reached: all.filter((p) => p.employee_id in nr).map((p) => ({ employee_id: p.employee_id, name: p.name, reason: nr[p.employee_id] })) } : {}),
            // 置顶 109 W4 第二段（后端 f30d895a）：not_reached 拆成 no_contact（why "No email or login"）/ failed（reason 原话）；ctl.legacyNotReached = 旧后端只有 not_reached。
            ...(ctl.notReached && !ctl.legacyNotReached
              ? {
                  no_contact: all.filter((p) => nr[p.employee_id] === "no email or login").map((p) => ({ employee_id: p.employee_id, name: p.name, why: "No email or login" })),
                  failed: all.filter((p) => p.employee_id in nr && nr[p.employee_id] !== "no email or login").map((p) => ({ employee_id: p.employee_id, name: p.name, reason: nr[p.employee_id] })),
                }
              : {}),
          };
        })(),
        // 后端 G217（ef，10-30）：有人变了才通知主管层（所有在用的 supervisor / admin / superadmin，去掉按的人）；首次发布 / 没人变 = []。
        // ctl.noSupervisors：除了按的人没有别的主管（测主管 0 人时不写后半句）。
        notified_supervisors: republished && changed.size && !ctl.noSupervisors && !ctl.noneReached ? [{ user_id: 91, name: "ZZ Test Sup A", channels: ["in_app", "email"] }, { user_id: 92, name: "ZZ Test Sup B", channels: ["in_app"] }] : [],
      });
    }

    return send(res, 404, { detail: `No mock route for ${req.method} ${p}` });
  })
  .listen(Number(process.env.MOCK_PORT||8799), () => console.log("sch mock up"));
