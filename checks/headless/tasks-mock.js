// 模拟后端：任务框（阶段三）。响应形状已对齐后端 G131（2026-10-22 上线，app/routers/tasks.py）：
// role / from_role 恒为 null、班次时间是 24 小时 "HH:MM"、新增任务收 assigned_admin_user_id。
// 内部仍用 role 决定「谁能看到哪条」（相当于后端按时间段重叠算出的结果），发出去之前由 scrub() 抹成真实形状。
// 控制：POST /__ctl {me, supervisor, fail401, failGet, now, inactive（停用的用户名，加任务指定他会 400）, reset}；GET /__log。
const http = require("http");
const H = 3600 * 1000;
const isoAgo = (ago) => new Date(Date.now() - ago).toISOString();
const todayLA = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
// 通知和交接的「现在」：洛杉矶今天还不到 1:30 AM 时挪到今天 1:30 AM，「15 分钟 / 1 小时前」的通知才不会跨过午夜变成昨天
// （00:00–01:00 跑 tasks 时「只放今天的」那几条会挂，98 2026-10-31 要求改成任何时候跑都过）。只给通知 / 交接用，任务本身不动。
function noticeNow() {
  const now = Date.now();
  const [h, m] = new Date(now).toLocaleTimeString("en-GB", { timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit", hour12: false }).split(":").map(Number);
  const mins = (h % 24) * 60 + m;
  return mins >= 90 ? now : now + (90 - mins) * 60000;
}

// 洛杉矶今天所在那周的周日（YYYY-MM-DD），每次请求现算，同页面 lib/la-date.ts weekStartYmd(laToday())。
// weeks = 1 是下周的周日。
function laWeekStart(weeks = 0, now = Date.now()) {
  const ymd = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - d.getUTCDay() + weeks * 7);
  return d.toISOString().slice(0, 10);
}

function __unused_send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}
function __unused_readBody(req) {
  return new Promise((r) => {
    let d = "";
    req.setEncoding("utf8");
    req.on("data", (c) => (d += c));
    req.on("end", () => r(d ? JSON.parse(d) : null));
  });
}
function card(lane, i, body) {
  return {
    order_number: `${lane.toUpperCase()}${i}`, name: `ZZ Test ${lane} ${i}`, trip: "Yosemite", trip_fallback: "",
    channel: "sms", fallback_channel: "", direction: "sms_in", body, created_at: isoAgo(i * H), pending_since: isoAgo(i * H),
    is_modify: false, tour_date: todayLA, track_url: `/admin/notifications/morning-pickup/tracking?date=${todayLA}`,
  };
}
const LONG = "This guest wrote a much longer message so that this card is taller than the others in the window — ".repeat(3);





const ctl = { gates: "open", superadmin: false, admin: false, gateVis: {}, me: "lizzie", supervisor: false, fail401: false, failGet: false, notReady: false, notices: false, now: null, inactive: [] };
const log = [];

const DATE = "2026-10-16";
const NEXT_DATE = "2026-10-17"; // Closer 晚上核对的是明天的 manifest，不是今天的
const DEFAULT_NOW = `${DATE}T22:30:00.000Z`; // 3:30 PM 洛杉矶（PDT，UTC-7）

const SHIFTS = [
  { username: "veronica", display_name: "Veronica", role: "opening", shift_start: "2:00 AM", shift_end: "10:00 AM", next_username: "lizzie", next_display_name: "Lizzie" },
  { username: "jing", display_name: "Jing", role: "opening", shift_start: "6:00 AM", shift_end: "2:00 PM", next_username: "lizzie", next_display_name: "Lizzie" },
  { username: "lizzie", display_name: "Lizzie", role: "pre_closer", shift_start: "9:30 AM", shift_end: "5:30 PM", next_username: "nadia", next_display_name: "Nadia" },
  { username: "nadia", display_name: "Nadia", role: "closer", shift_start: "1:30 PM", shift_end: "9:30 PM", next_username: null, next_display_name: "tomorrow’s Opening" },
  { username: "anita", display_name: "Anita", role: null, shift_start: "8:00 AM", shift_end: "4:00 PM", next_username: null, next_display_name: null },
];

// 后端 G160 起 shifts[] 每项带 admin_user_id。
SHIFTS.forEach((s, i) => { s.admin_user_id = 11 + i; });
const USERS = Object.fromEntries(SHIFTS.map((s) => [s.username, s]));
USERS.annie = { username: "annie", display_name: "Annie", role: null, shift_start: null, shift_end: null, next_username: null, next_display_name: null };

// 本周排班小表（D5，只读；Dashboard 上挨着任务框显示）。⚠️ 占位数据：阶段二（在线排班）的
// 数据结构由另一条分支定，这里只是照着设计参考的样子造一周假数据，字段名没有和阶段二核过。
// 今天（DATE，周五）这一行要和上面 SHIFTS 对得上。
const WEEK_START = "2026-10-11"; // 周日
const WEEK_DAY_DATES = ["10/11", "10/12", "10/13", "10/14", "10/15", "10/16", "10/17"];
const TODAY_INDEX = 5; // 周五
const off = { shift: "off", time: null };
const WEEK_SCHEDULE = {
  week_label: "week of Oct 11 – 17",
  day_dates: WEEK_DAY_DATES,
  today_index: TODAY_INDEX,
  rows: [
    {
      username: "veronica",
      display_name: "Veronica",
      days: [off, { shift: "open", time: "2:00 AM–10:00 AM" }, { shift: "open", time: "2:00 AM–10:00 AM" }, { shift: "open", time: "2:00 AM–10:00 AM" }, { shift: "open", time: "2:00 AM–10:00 AM" }, { shift: "open", time: "2:00 AM–10:00 AM" }, off],
    },
    {
      username: "jing",
      display_name: "Jing",
      days: [{ shift: "close", time: "12:00 PM–9:30 PM" }, { shift: "open", time: "6:00 AM–2:00 PM" }, { shift: "open", time: "6:00 AM–2:00 PM" }, off, { shift: "open", time: "6:00 AM–2:00 PM" }, { shift: "open", time: "6:00 AM–2:00 PM" }, { shift: "close", time: "1:30 PM–9:30 PM" }],
    },
    {
      username: "lizzie",
      display_name: "Lizzie",
      days: [off, off, { shift: "mid", time: "9:30 AM–5:30 PM" }, { shift: "mid", time: "9:30 AM–5:30 PM" }, { shift: "mid", time: "9:30 AM–5:30 PM" }, { shift: "mid", time: "9:30 AM–5:30 PM" }, { shift: "mid", time: "9:30 AM–5:30 PM" }],
    },
    {
      username: "nadia",
      display_name: "Nadia",
      days: [{ shift: "open", time: "2:00 AM–12:00 PM" }, { shift: "mid", time: "9:00 AM–5:00 PM" }, { shift: "close", time: "10:00 AM–9:30 PM" }, { shift: "close", time: "1:30 PM–9:30 PM" }, { shift: "close", time: "1:30 PM–9:30 PM" }, { shift: "close", time: "1:30 PM–9:30 PM" }, { shift: "open", time: "2:00 AM–11:00 PM" }],
    },
    {
      username: "anita",
      display_name: "Anita",
      days: [off, { shift: "mid", time: "8:00 AM–4:00 PM" }, off, off, off, { shift: "mid", time: "8:00 AM–4:00 PM" }, off],
    },
  ],
};

// 最新 Work Checklist（任务包「阶段三」种子数据，2026-10-14 定稿）：原表 Duty 照录在 duty 字段，
// role 是 ops 按「Pre Close / Closer 按第 16、17 条分；其余多岗位取第一个」这条判断规则算出来的
// —— 这条判断规则本身是 ops 的设计判断，不是任务包写明的，预览时要请 Annie 确认。
// ⚠️ Max 2026-10-16 更正并澄清一个跨天的边界情况：「Hoover Dam Dispatch」（9-10AM，duty 写
// "Dispatch / Morning Assist"）实际上是头一天晚上的 Closer 就开始准备、整夜 open 着，到早上
// 9-10AM 才收口——归属上是从 Closing team 开始的，不是单纯的 Opening 工作。这里仍然简化归到
// role: "opening"（今天单日排班的 mock 模型，9-10AM 这个窗口是 Veronica/Jing 在班、也是实际把它
// 收口的人），因为真要做「归到前一天的 Closer 名下、跨天 open 着」需要跨天任务归属模型，
// 这条留给 Annie / 后端定怎么处理，不在这版 mock 里展开。
const TEMPLATES = [
  { title: "Next 3 days confirmation", duty: "Morning Assist", role: "opening", due: "13:00" },
  { title: "Check in next day confirmation and follow up next day No-Show guest", duty: "Morning Assist", role: "opening", due: "14:00" },
  { title: "Check Flixbus Booking", duty: "Morning Assist", role: "opening", due: "15:00" },
  { title: "Hoover Dam Dispatch", duty: "Dispatch / Morning Assist", role: "opening", due: "17:00", link_href: "/dispatch", link_label: "Dispatch" },
  { title: "Check Shuttle and remind Tour Guide for Shuttle Pickup", duty: "Morning Assist / Pre Close", role: "opening", due: "18:00" },
  { title: "South Lunch", duty: "Pre Close", role: "pre_closer", due: "20:00" },
  { title: "Antelope Lunch putting on Excel", duty: "Pre Close", role: "pre_closer", due: "21:00" },
  { title: "Send Last mins Confirmation", duty: "Pre Close", role: "pre_closer", due: "21:00" },
  { title: "CCL - Bus Assignments on 7 Days", duty: "Pre Close / Closer", role: "pre_closer", due: "23:00" },
  { title: "Check which tour need to be capped", duty: "Closer", role: "closer", due: "23:00" },
  { title: "Manifest", duty: "Closer", role: "closer", due: "23:00", link_href: "/dispatch/manifest", link_label: "Dispatch" },
  { title: "BZ Lunch", duty: "Pre Close", role: "pre_closer", due: "23:00" },
  { title: "Driver manifests SCREENSHOTS", duty: "Pre Close / Closer", role: "pre_closer", due: "2026-10-17T00:00:00.000Z", link_href: "/dispatch/manifest", link_label: "Dispatch" },
  { title: "Call and Text Antelope Lunch", duty: "Pre Close / Closer", role: "closer", due: "2026-10-17T01:00:00.000Z" },
  { title: "Print Shuttle Manifest", duty: "Pre Close / Closer", role: "closer", due: "2026-10-17T03:00:00.000Z", link_href: "/dispatch/manifest", link_label: "Dispatch" },
  { title: "West Lunch", duty: "Pre Close / Closer", role: "closer", due: "2026-10-17T03:00:00.000Z" },
  { title: "Email Guest Bus Letter", duty: "Pre Close / Closer", role: "closer", due: "2026-10-17T03:00:00.000Z" },
  { title: "West & South Bus Tour Helicopter (Papillon)", duty: "Pre Close / Closer", role: "closer", due: "2026-10-17T03:00:00.000Z" },
  { title: "Check Flixbus Booking (evening)", duty: "Pre Close / Closer", role: "closer", due: "2026-10-17T03:00:00.000Z" },
  { title: "Prepare South Tour Book", duty: "Pre Close / Closer", role: "closer", due: "2026-10-17T03:00:00.000Z" },
  { title: "Re-do Relay Split", duty: "Closer", role: "closer", due: "2026-10-17T04:00:00.000Z", link_href: "/dispatch", link_label: "Dispatch" },
  { title: "Checking last mins and make sure they all on Manifest", duty: "Closer", role: "closer", due: "2026-10-17T04:00:00.000Z", link_href: `/manifests?date=${NEXT_DATE}`, link_label: "Manifests" },
  { title: "Scan Manifest", duty: "Closer", role: "closer", due: "2026-10-17T04:00:00.000Z" },
].map((t, i) => ({
  ...t,
  id: 100 + i,
  priority: "high",
  due_at: /^\d{2}:\d{2}$/.test(t.due) ? `${DATE}T${t.due}:00.000Z` : t.due,
}));

// G462：店名、lunch_ordered 的形状（后端子窗口-c8 12-21）。line 是后端拼好的英文原文，前端照抄。
const RESTAURANT_NAMES = { 7: "ZZ Test South Rim Cafe", 8: "ZZ Test Bee's" };
const RESTAURANT_GONE = "That restaurant is no longer there. Reload the page.";
function lunchOrdered(state, savedAt = null, line = "") {
  return { state, tour_date: "2026-10-17", saved_at: savedAt, by: savedAt ? "Lizzie" : null, line,
    tours: state === "saved" || state === "kept" ? [{ manifest_id: 42, tour: "ZZ Test Grand Canyon South Rim", buses: 2, totals: { pax: 24, turkey: 14, veggie: 6, beef: 4 } }] : [] };
}

function freshTasks() {
  let id = 1;
  const mk = (tpl, overrides) => ({
    id: id++,
    template_id: tpl.id,
    title: tpl.title,
    role: tpl.role,
    assigned_to_username: null,
    assigned_to_display_name: null,
    priority: tpl.priority,
    due_at: tpl.due_at,
    frequency: "daily",
    due_note: "",
    done: false,
    done_by_username: null,
    done_by_display_name: null,
    done_at: null,
    link_href: tpl.link_href ?? null,
    link_label: tpl.link_label ?? null,
    pass_over: null,
    work_date: DATE,
    ...overrides,
  });

  const tasks = TEMPLATES.map((tpl) => mk(tpl));
  // 按标题找，不按下标——Work Checklist 改了顺序也不会错位。

  // Opening 的清单（D4「两人共用一张清单、记录谁勾的」）：开工班已经下班，前 4 条做完了。
  const openingDone = [
    ["Next 3 days confirmation", "veronica"],
    ["Check in next day confirmation and follow up next day No-Show guest", "jing"],
    ["Check Flixbus Booking", "veronica"],
    ["Hoover Dam Dispatch", "jing"],
  ];
  for (const [title, who] of openingDone) {
    const t = tasks.find((x) => x.title === title);
    t.done = true;
    t.done_by_username = who;
    t.done_by_display_name = who === "veronica" ? "Veronica" : "Jing";
    t.done_at = t.due_at;
  }

  // "Check Shuttle…" 示范交接：Veronica 下班前没做完，交给 Lizzie，还没 Accept。
  // 接受前任务仍在交出的人（Veronica）名下，见 TaskPassOver 的注释。
  const shuttle = tasks.find((t) => t.title === "Check Shuttle and remind Tour Guide for Shuttle Pickup");
  shuttle.assigned_to_username = "veronica";
  shuttle.assigned_to_display_name = "Veronica";
  shuttle.pass_over = {
    from_username: "veronica",
    from_display_name: "Veronica",
    from_role: "opening",
    to_username: "lizzie",
    to_display_name: "Lizzie",
    note: "Shuttle guide needs a text before the 2pm pickup — didn’t get to it before I left.",
    // 交接只显示 24 小时内的（Annie 2026-10-25）：按真实时钟放在 50 分钟前；ctl.handoverAgeH 改成几小时前（测超过 24 小时不显示）。
    // 默认 50 分钟前（按 noticeNow，跨午夜也是今天）；handoverAgeH（测「超过 24 小时不显示」）按真实时间算，不挪。
    at: new Date(ctl.handoverAgeH != null ? Date.now() - ctl.handoverAgeH * 3600 * 1000 : noticeNow() - (50 / 60) * 3600 * 1000).toISOString(),
    accepted_at: null,
    accepted_by_username: null,
    accepted_by_display_name: null,
  };

  // 其余 Pre-closer 任务示范岗位共用清单：assigned_to 留空，这两条已完成。
  for (const title of ["South Lunch", "Antelope Lunch putting on Excel"]) {
    const t = tasks.find((x) => x.title === title);
    t.done = true;
    t.done_by_username = "lizzie";
    t.done_by_display_name = "Lizzie";
    t.done_at = t.due_at;
  }

  // Max 2026-10-16：staff 的工作和时间点按 Work Checklist 原表走，mock 种子数据不再加原表没有的
  // 示例任务——主管临时指定任务（第 18 条）、Anita 这类无固定清单的人，这些能力本身还在
  // （Add a task 面板、"team" 角色），只是不在种子数据里编一条假任务出来演示。

  return tasks;
}

let tasks = freshTasks();
// 139 = G269 Daily task list：/api/tasks/templates（只有主管，tasks.manage）。校验同后端 daily_tasks.py 的原话。
function freshTemplates() {
  const t = (id, title, priority, ws, we, frequency, extra = {}) => ({ id, title, priority, window_start_time: ws, window_end_time: we, time_limit_minutes: null, frequency, frequency_every_n_days: null, link_href: null, link_label: null, duty_note: null, is_active: true, sort_order: id, ...extra });
  return [
    t(1, "Check tomorrow’s Dispatch is complete", "high", "08:00", "10:00", "daily", { link_href: "/dispatch", link_label: "Dispatch" }),
    t(2, "Reply to guest messages in Tracking", "moderate", "08:00", "21:30", "hourly", { link_href: "/tour-confirmation/tracking", link_label: "Tour Tracking", duty_note: "Reply within 15 minutes during the day." }),
    t(3, "Print the Morning Relay list", "low", "17:00", "19:00", "daily", { link_href: "/dispatch", link_label: "Dispatch" }),
    t(4, "Update the weekly forecast", "moderate", null, null, "every_n_days", { frequency_every_n_days: 7, link_href: "/forecast", link_label: "7 Days Forecast", is_active: false }),
  ];
}
let templates = freshTemplates();
function templateError(t) {
  if (!t.title || !String(t.title).trim()) return "Title is required";
  if (!["high", "moderate", "low"].includes(t.priority)) return "priority must be one of ('high', 'moderate', 'low')";
  if (!["daily", "hourly", "every_n_days", "when_free"].includes(t.frequency)) return "frequency must be one of ('daily', 'hourly', 'every_n_days', 'when_free')";
  if (t.frequency === "every_n_days" && !(Number.isInteger(t.frequency_every_n_days) && t.frequency_every_n_days > 0)) return "frequency_every_n_days must be a positive integer when frequency is every_n_days";
  if (t.frequency === "hourly" && (!t.window_start_time || !t.window_end_time)) return "window_start_time and window_end_time are required when frequency is hourly";
  if (t.window_start_time && t.window_end_time && t.window_end_time < t.window_start_time) return "window_end_time cannot be before window_start_time";
  if (t.title === "ZZ Test too long") return "title must be at most 200 characters";
  return null;
}

let nextId = Math.max(...tasks.map((t) => t.id)) + 1;

const NOTICES = [
  { id: 1, task_title: "Check Shuttle and remind Tour Guide for Shuttle Pickup", from_display_name: "Veronica", to_display_name: "Lizzie", at: `${DATE}T16:50:00.000Z`, accepted: false },
  { id: 2, task_title: "Check Flixbus Booking", from_display_name: "Jing", to_display_name: "Veronica", at: `${DATE}T14:05:00.000Z`, accepted: true },
];

function to24h(t) {
  const m = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(t);
  if (!m) return t;
  const h = (Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0);
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}
// 真实后端：role 恒为 null、班次是 24 小时 "HH:MM"。
function scrub(v) {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === "role" && ["opening", "pre_closer", "closer", "team"].includes(x)) o[k] = null;
      else if (k === "from_role") o[k] = null;
      else if (k === "shift_start" || k === "shift_end") o[k] = typeof x === "string" ? to24h(x) : x;
      else o[k] = scrub(x);
    }
    return o;
  }
  return v;
}
function send(res, status, body) {
  if (body && typeof body === "object" && ("tasks" in body || "title" in body)) body = scrub(body);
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

function meUser() {
  return USERS[ctl.me] ?? USERS.lizzie;
}

// G202（后端 B1–B5，字段名暂定）：ctl.g202 开着才带，关着 = 后端还没上线的现状。
function shiftsWire() {
  if (!ctl.g202) return SHIFTS;
  return SHIFTS.map((s) => {
    const next = s.next_username ? USERS[s.next_username] : null;
    return {
      ...s,
      next_shift_start: next ? to24h(next.shift_start) : null,
      next_shift_end: next ? to24h(next.shift_end) : null,
      next_work_date: next ? DATE : null,
    };
  });
}
function noticesWire202() {
  if (!ctl.g202) return NOTICES;
  return [
    ...NOTICES.map((n) => ({ work_date: DATE, done: false, finish_by: null, ...n })),
    // 昨晚交的（跨午夜，24 小时内）、已接受、还没做完。
    { id: 50, task_title: "Re-do Relay Split", from_display_name: "Jing", to_display_name: "Lizzie", at: `${DATE}T04:55:00.000Z`, accepted: true, work_date: "2026-10-15", done: false, finish_by: `${DATE}T17:00:00.000Z` },
    // B5：超过 24 小时还没 Done 的。
    { id: 51, task_title: "Prepare South Tour Book", from_display_name: "Nadia", to_display_name: "Veronica", at: "2026-10-15T03:10:00.000Z", accepted: true, work_date: "2026-10-14", done: false, finish_by: "2026-10-15T16:00:00.000Z" },
  ];
}

function buildToday() {
  const me = meUser();
  const supervisor = ctl.supervisor;
  const now = ctl.now ?? DEFAULT_NOW;
  if (supervisor) {
    return {
      date: DATE,
      now,
      is_supervisor_view: true,
      me: { username: me.username, display_name: me.display_name, role: me.role, shift_start: me.shift_start, shift_end: me.shift_end },
      shifts: shiftsWire(),
      tasks,
      pending_pass_overs: [],
      pass_over_notices: noticesWire202(),
      week_schedule: WEEK_SCHEDULE,
    };
  }
  const belongsToMe = (t) =>
    t.assigned_to_username ? t.assigned_to_username === me.username : t.role === me.role;
  const pendingToMe = (t) =>
    !!t.pass_over && !t.pass_over.accepted_at && t.pass_over.to_username === me.username;
  const pending = tasks.filter(pendingToMe);
  const activeMine = tasks.filter((t) => belongsToMe(t) && !pendingToMe(t));
  return {
    date: DATE,
    now,
    is_supervisor_view: false,
    me: { username: me.username, display_name: me.display_name, role: me.role, shift_start: me.shift_start, shift_end: me.shift_end },
    shifts: shiftsWire(),
    tasks: activeMine,
    pending_pass_overs: pending,
    week_schedule: WEEK_SCHEDULE,
  };
}

// 排班提醒：时间用「今天」之外的日子 + 今天，覆盖 "Thu 10:42 AM" 和 "12:05 PM" 两种写法。
function freshSchedNotices() {
  const now = new Date(noticeNow());
  const ago = (ms) => new Date(now.getTime() - ms).toISOString();
  const mk = (id, type, title, body, createdAt) => ({
    id, type, title, body, created_at: createdAt, is_read: false, read_at: null,
    ref: { kind: "week", week_start: "2026-10-18" }, link: "/schedule?week=2026-10-18", actions: [],
  });
  return [
    mk(1, "schedule_published", "Schedule for Oct 18 – Oct 24 is out", "", ago(3 * 24 * 3600 * 1000)),
    mk(2, "schedule_changed", "Your shift on Wed Oct 21 changed", "Wed 10/21 Open: time is now 09:00–17:00.", ago(3600 * 1000)),
    mk(3, "schedule_changed", "Your shift on Thu Oct 22 changed", "", ago(1800 * 1000)),
    mk(4, "schedule_changed", "Your shift on Fri Oct 23 changed", "Fri 10/23 Mid: you were added.\nFri 10/23 Open: you were removed.", ago(900 * 1000)),
  ];
}
let schedNotices = freshSchedNotices();
const teamMessages = [];
const directMsgNotices = [{
  id: 50, type: "message", title: "Jing sent you a message", body: "Can you call the 2pm pickup guest?\nThey asked about bags.",
  created_at: new Date(Date.now() - 20 * 3600 * 1000).toISOString(), is_read: false, read_at: null,
  ref: { kind: "message", message_id: 7, from_user_id: 31, from_display_name: "Jing" }, link: null, actions: [],
}];

// 后端 G138 实际发的两类通知（字符串以 npe-confirmation-service schedule_confirm.py / schedule.py 为准）。
// 2026-10-22 后端核实：/api/notices 压根不下发 actions 字段（任何 category 都没有），这里故意不带，
// 用来测前端缺字段时的兜底（lib/notices-api.ts fetchNotices 里补 ?? []）。
function confirmNotices() {
  const now = noticeNow();
  const mk = (id, type, title, body, ago) => ({
    id, type, title, body, created_at: new Date(now - ago).toISOString(), is_read: false, read_at: null,
    ref: { kind: "week", week_start: "2026-10-25" }, link: "/schedule?week=2026-10-25",
  });
  return [
    mk(5, "schedule_confirm_request", "Please confirm your schedule for Oct 25 – Oct 31", "Open the schedule and tap Accept or Change.", 600 * 1000),
    mk(6, "schedule_confirm_declined", "Your requested shift on Mon Oct 26 was declined", "Mon 10/26 Mid was not approved.", 300 * 1000),
    // 主管收的 Publish again 明细（后端 schedule_notices.py 把逐条改动写进 body）：页面上只写一句、标题显示成 published（Annie 2026-10-31）。
    mk(9, "schedule_changed", "Schedule edited — week of 2026-10-25", "Jessica — Fri 10/30: Close 11:30 AM – 9:30 PM → Close 1:30 PM – 9:30 PM\nLizzie — Sat 10/31: not scheduled → Mid 10:00 AM – 6:00 PM", 250 * 1000),
    // Daily Operation Report 登记后的通知（后端设计稿 §6.4）：link 去 /daily-report?id=。
    { ...mk(7, "operation_report", "Accident logged: ZZ Bus 3", "Minor scrape in the hotel driveway.", 200 * 1000), ref: { kind: "operation_report", id: 12 }, link: "/daily-report?id=12" },
    // 将来后端加的不认识的类型，字段还缺着（没有 body / link / actions / ref）：面板不能崩，按 title 降级显示。
    { id: 8, type: "zz_brand_new_kind", title: "ZZ Unknown kind notice", created_at: new Date(now - 100 * 1000).toISOString(), is_read: false, read_at: null },
  ];
}


// 后端 main 真实形状（app/services/notices.py）：{unread_count, notices:[{id, kind, title, body, created_at, href, read}]}，
// 默认只给没读的，?include_read=true 才带已读。ctl.legacyShape：按旧草案（items / type / is_read / link）发，测前端兼容。
function noticesWire(list, url) {
  const incRead = url.searchParams.get("include_read") === "true";
  const rows = list.filter((n) => incRead || !n.is_read);
  const unread = list.filter((n) => !n.is_read).length;
  if (ctl.legacyShape) return { unread_count: unread, items: rows };
  return {
    unread_count: unread,
    notices: rows.map((n) => {
      const o = { id: n.id, kind: n.type, title: n.title, created_at: n.created_at, read: !!n.is_read };
      if ("body" in n) o.body = n.body;
      if ("link" in n) o.href = n.link;
      // DG-4（后端 21，98 2026-11-01 转）：每条都带 ref——消息类是 {kind: "message", message_id, …}（Reply 用），其余一律 null。
      o.ref = n.type === "message" || n.type === "mention" ? n.ref : null;
      // G414（后端 3438d893）：每条带 can_got_it / can_wont_send；ctl.g414Flags 关着 = 旧回包没有这两个字段。
      if (ctl.g414Flags) {
        o.can_got_it = "can_got_it" in n ? n.can_got_it : true;
        o.can_wont_send = "can_wont_send" in n ? n.can_wont_send : false;
      }
      return o;
    }),
  };
}

// ── 页脚 History（后端 2f）的样例 ──
const laIso = (d, hm) => `${d}T${hm}:00-07:00`;
function historyFor(d) {
  const P = (u, n) => ({ username: u, display_name: n });
  const base = { priority: "moderate", window_start: null, window_end: null, due_at: null, finish_by: null, assigned_to_username: null, assigned_to_display_name: null, done_by_username: null, done_by_display_name: null, done_at: null, late: false, late_minutes: null, pass_overs: [] };
  if (d === DATE) {
    const tasks = [
      { ...base, id: 501, title: "ZZ Hist check overnight replies", window_start: "08:00", window_end: "09:00", due_at: laIso(d, "09:00"), responsible: [P("anita", "Anita")], assigned_to_username: "anita", assigned_to_display_name: "Anita", done: true, done_by_username: "anita", done_by_display_name: "Anita", done_at: laIso(d, "13:05") },
      { ...base, id: 502, title: "ZZ Hist confirm pickups", due_at: laIso(d, "12:00"), responsible: [P("lizzie", "Lizzie"), P("jing", "Jing")], done: true, done_by_username: "jing", done_by_display_name: "Jing", done_at: laIso(d, "12:40"), late: true, late_minutes: 40 },
      { ...base, id: 503, title: "ZZ Hist send reminders", due_at: laIso(d, "15:00"), responsible: [P("veronica", "Veronica")], done: false,
        pass_overs: [{ from_username: "veronica", from_display_name: "Veronica", to_username: "nadia", to_display_name: "Nadia", note: "Half done", at: laIso(d, "14:10"), accepted_at: laIso(d, "14:15"), accepted_by_username: "nadia", accepted_by_display_name: "Nadia", finish_by: null, from_role: null }] },
      { ...base, id: 504, title: "ZZ Hist close the day", responsible: [], done: false,
        pass_overs: [{ from_username: "lizzie", from_display_name: "Lizzie", to_username: "mia", to_display_name: "Mia", note: "", at: laIso(d, "16:20"), accepted_at: null, accepted_by_username: null, accepted_by_display_name: null, finish_by: null, from_role: null }] },
    ];
    return { date: d, summary: { total: 4, done: 2, not_done: 2, late: 1, passed_over: 2 }, tasks };
  }
  if (d === "2026-10-15") {
    // late_minutes: null + late: true = 后端没给分钟（照旧只写 · late）。
    return { date: d, summary: { total: 1, done: 0, not_done: 1, late: 1, passed_over: 0 }, tasks: [{ ...base, id: 401, title: "ZZ Hist yesterday task", due_at: laIso(d, "10:00"), responsible: [P("anita", "Anita")], done: false, late: true, late_minutes: null }] };
  }
  return { date: d, summary: { total: 0, done: 0, not_done: 0, late: 0, passed_over: 0 }, tasks: [] };
}
const TASK_LOG_PAGE1 = [
  { id: "31-0", at: "2026-10-16T21:05:00Z", by: "Anita", action: "update", label: "ZZ Hist check overnight replies", what: "Status", from: "Not done", to: "Done" },
  { id: "30-0", at: "2026-10-16T20:00:00Z", by: "Annie", action: "create", label: "ZZ Hist close the day", what: "Title", from: null, to: "ZZ Hist close the day" },
  { id: "30-1", at: "2026-10-16T20:00:00Z", by: "Annie", action: "create", label: "ZZ Hist close the day", what: "Finish by", from: null, to: "5:00 PM" },
];
const TASK_LOG_PAGE2 = [
  { id: "29-0", at: "2026-10-16T19:00:00Z", by: "Veronica", action: "update", label: "ZZ Hist send reminders", what: "Passed over to", from: null, to: "Nadia" },
];

// G462：模板改店 ⇒ 模板 + 今天及以后没 Done 的同名任务各记一条 "Lunch restaurant"（最新在前）。
let lunchLog = [];

function findTask(id) {
  return tasks.find((t) => t.id === id);
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    if (p === "/__log") return send(res, 200, log);
    if (p === "/__ctl") {
      const b = (await readBody(req)) || {};
      if (b.reset) {
        tasks = freshTasks();
        templates = freshTemplates();
        schedNotices = freshSchedNotices();
        nextId = Math.max(...tasks.map((t) => t.id)) + 1;
        ctl.g202 = false; // 每次 reset 回到「后端 G202 没上线」，要测的套自己带 g202: true
        ctl.mentionNotices = false; // ★ Note @：要测的那段自己带 mentionNotices: true
        ctl.g398Notices = false; // G398：要测的那段自己带 g398Notices: true
        ctl.pickupTimeNotice = false; // G446：要测的那段自己带 pickupTimeNotice: true
        ctl.historyForbidden = false; // 页脚 History：要测 403 / 400 的那段自己带
        ctl.historyBad = false;
        ctl.lunchOrder = false; // 订餐快照：要测的那段自己带 lunchOrder: true
        ctl.lunchNothing = false;
        ctl.lunchFail = false;
        lunchLog = [];
        ctl.restaurantsFail = false;
        delete b.reset;
      }
      // edge：加几条边界任务（AM / PM 分界 12:00 洛杉矶、每小时重复、没有截止时间），测 AM / PM 两张卡和 Anytime 条。
      if (b.edge) {
        const base = { template_id: null, role: "pre_closer", assigned_to_username: null, assigned_to_display_name: null, priority: "moderate", frequency: "daily", due_note: "", done: false, done_by_username: null, done_by_display_name: null, done_at: null, link_href: null, link_label: null, pass_over: null };
        tasks.push(
          { ...base, id: 900, title: "ZZ Edge 11:59 AM", due_at: `${DATE}T18:59:00.000Z` },
          { ...base, id: 901, title: "ZZ Edge 12:00 PM", due_at: `${DATE}T19:00:00.000Z` },
          { ...base, id: 902, title: "ZZ Hourly check", due_at: `${DATE}T17:30:00.000Z`, frequency: "hourly" },
          { ...base, id: 903, title: "ZZ Free task", due_at: null, due_note: "When free" },
        );
        nextId = Math.max(...tasks.map((t) => t.id)) + 1;
        delete b.edge;
      }
      // 139：mineTask ⇒ 把「Antelope Lunch putting on Excel」指定给 Lizzie（员工自己名下的，能 Edit）。
      // 再加「BZ Lunch」（没做完的，样稿截图用）。
      if (b.mineTask) {
        for (const t of tasks.filter((x) => x.title === "Antelope Lunch putting on Excel" || x.title === "BZ Lunch")) {
          t.assigned_to_username = "lizzie";
          t.assigned_to_display_name = "Lizzie";
        }
        delete b.mineTask;
      }
      // 139：carryOver ⇒ 加一条前一天交给 Lizzie、已接受没做完的（work_date 不是今天；后端 37a796b9 起也能 PATCH）。
      if (b.carryOver) {
        tasks.push({
          ...tasks[0],
          id: 900,
          template_id: null,
          title: "ZZ Test Carry over task",
          work_date: "2026-10-15",
          assigned_to_username: "lizzie",
          assigned_to_display_name: "Lizzie",
          done: false, done_by_username: null, done_by_display_name: null, done_at: null,
          due_at: null, due_note: "All shift",
          pass_over: { from_username: "jing", from_display_name: "Jing", from_role: null, to_username: "lizzie", to_display_name: "Lizzie", note: "", at: "2026-10-16T04:55:00.000Z", accepted_at: "2026-10-16T05:10:00.000Z", accepted_by_username: "lizzie", accepted_by_display_name: "Lizzie" },
        });
        delete b.carryOver;
      }
      // DOR Lunch 订餐快照（Annie 2026-12-21「Lunch 订餐快照动手」；形状照后端 G462 正式接口，后端代码还没上线）：
      // lunchOrder ⇒ 模板带 lunch_restaurant_id / lunch_restaurant_name（South Lunch = 7）；今天的 South Lunch 带店、没勾（lunch_ordered state none）；
      // Antelope Lunch 已勾、GET 回 state saved + line。勾 South Lunch ⇒ PUT 回 state saved + line；ctl.lunchNothing ⇒ nothing；ctl.lunchFail ⇒ failed；
      // 已存过再勾 ⇒ kept（不覆盖，Q4 A）；取消勾不删（state 照 GET 规则：存过 = saved，没存过 = none）。
      if (b.lunchOrder) {
        for (const t of templates) Object.assign(t, { lunch_restaurant_id: null, lunch_restaurant_name: null });
        templates.push({ id: 5, title: "South Lunch", priority: "moderate", window_start_time: "12:00", window_end_time: "13:00", time_limit_minutes: null, frequency: "daily", frequency_every_n_days: null, link_href: null, link_label: null, duty_note: "Pre Close", is_active: true, sort_order: 5, lunch_restaurant_id: 7, lunch_restaurant_name: RESTAURANT_NAMES[7] });
        for (const t of tasks) Object.assign(t, { lunch_restaurant_id: null, lunch_restaurant_name: null, lunch_ordered: null });
        const south = tasks.find((x) => x.title === "South Lunch");
        Object.assign(south, { done: false, done_by_username: null, done_by_display_name: null, done_at: null, lunch_restaurant_id: 7, lunch_restaurant_name: RESTAURANT_NAMES[7], lunch_ordered: lunchOrdered("none") });
        const ant = tasks.find((x) => x.title === "Antelope Lunch putting on Excel");
        Object.assign(ant, { lunch_restaurant_id: 8, lunch_restaurant_name: RESTAURANT_NAMES[8], lunch_ordered: lunchOrdered("saved", "2026-10-16T20:05:00.000Z", "Lunch ordered for Sat Oct 17 saved at 1:05 PM: ZZ Test Antelope Canyon 12 pax (T 8 / V 2 / B 2).") });
      }
      Object.assign(ctl, b);
      // G202：待 Lizzie 接受的那条带交出人设的 Finish by（4:00 PM 洛杉矶；原 due_at 11:00 AM 不动）。
      if (ctl.g202) {
        const shuttle = tasks.find((t) => t.title === "Check Shuttle and remind Tour Guide for Shuttle Pickup");
        if (shuttle?.pass_over && !("finish_by" in shuttle.pass_over)) shuttle.pass_over.finish_by = `${DATE}T23:00:00.000Z`;
      }
      return send(res, 200, { ctl });
    }
    if (p === "/auth/login") {
      res.setHeader("Content-Type", "text/html");
      return res.end("LOGIN");
    }

    const entry = { method: req.method, path: p, query: url.search };
    log.push(entry);
    if (ctl.fail401) return send(res, 401, { detail: "Authentication required" });

    if (p === "/api/me") {
      const me = meUser();
      return send(res, 200, {
        id: 1,
        username: me.username,
        display_name: me.display_name,
        initials: me.display_name.slice(0, 2).toUpperCase(),
        role: ctl.supervisor ? "supervisor" : "staff",
        is_admin: !!ctl.admin,
        is_superadmin: ctl.superadmin,
        is_supervisor: ctl.supervisor,
      });
    }

    // ── G411 Dashboard 分两组（dbsec 套）：ctl.sections 开着 = 后端上了组（契约 docs/interfaces/schedule-sections-2026-12-04.md）。
    //   ctl.mySection = GET sections 的 my_section；ctl.adminEmpty = Admin 组没有在职的人；
    //   ctl.adminWeek = "published"（默认）| "hidden"（员工看不到的草稿，visible:false）| "nextHidden"（只有下周起是 visible:false）。
    //   Admin 组：Annie（21，周一到周五 Office）、ZZ Test Eva（22，每天 Half day）、ZZ Test Office（23，is_test，每天 Office，不该出现）。
    if (ctl.sections) {
      const sec = url.searchParams.get("section");
      if (p === "/api/schedule/sections") return send(res, 200, { sections: [{ key: "reservation_team", label: "Reservation Team", sort_order: 1 }, { key: "admin_office", label: "Admin - Office staff", sort_order: 2 }], my_section: ctl.mySection ?? null });
      if (sec === "admin_office" && p === "/api/settings/schedule") return send(res, 200, { work_window: { start_time: "09:00", end_time: "17:30" }, section: "admin_office", shift_types: [{ key: "s2_office", label: "Office", sort_order: 1, is_active: true, color: "teal" }, { key: "s2_half", label: "Half day", sort_order: 2, is_active: true, color: "amber" }] });
      if (sec === "admin_office" && p === "/api/schedule/employees") return send(res, 200, { employees: ctl.adminEmpty ? [] : [{ id: 22, name: "ZZ Test Eva", email: "", is_active: true, section: "admin_office" }, { id: 21, name: "Annie", email: "", is_active: true, section: "admin_office" }, { id: 23, name: "ZZ Test Office", email: "", is_active: true, is_test: true, section: "admin_office" }] });
      const wa = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})$/.exec(p);
      if (wa && sec === "all") {
        const days = [0, 1, 2, 3, 4, 5, 6].map((i) => new Date(Date.parse(wa[1]) + i * 86400000).toISOString().slice(0, 10));
        let id = 900;
        const res1 = days.flatMap((date, i) => [
          { id: id++, date, shift_type: "open", start_time: "02:00", end_time: "10:00", employee_id: i % 2 ? 4 : 1, section: "reservation_team" },
          { id: id++, date, shift_type: "mid", start_time: "09:30", end_time: "17:30", employee_id: 2, section: "reservation_team" },
          { id: id++, date, shift_type: "close", start_time: "13:30", end_time: "21:30", employee_id: i % 3 ? 3 : 5, section: "reservation_team" },
        ]);
        const adm = ctl.adminEmpty ? [] : days.flatMap((date, i) => [
          ...(i >= 1 && i <= 5 ? [{ id: id++, date, shift_type: "s2_office", start_time: "09:00", end_time: "17:30", employee_id: 21, section: "admin_office" }] : []),
          { id: id++, date, shift_type: "s2_half", start_time: "09:00", end_time: "13:00", employee_id: 22, section: "admin_office" },
          { id: id++, date, shift_type: "s2_office", start_time: "09:00", end_time: "17:30", employee_id: 23, section: "admin_office" },
        ]);
        // 「这周」按洛杉矶今天所在那周（周日起，同页面 weekStartYmd(laToday())）比，不拿 UTC 零点跟 Date.now() 比：
        // 以前洛杉矶周六 16:00 以后（UTC 已是周日）下周的周日零点 ≤ now，下周被当成这周，nextHidden 不藏，Next week 那条挂。
        const thisWeek = wa[1] <= laWeekStart();
        const admHidden = ctl.adminWeek === "hidden" || (ctl.adminWeek === "nextHidden" && !thisWeek);
        const base = { week_start: wa[1], status: "published", published_at: "2026-10-16T18:00:00+00:00", published_by: 1, copied_from: null, gaps: [], time_off: [] };
        const resSlots = res1.map(({ section, ...s }) => s);
        return send(res, 200, {
          section: "all",
          week_start: wa[1],
          sections: [
            { ...base, section: "reservation_team", visible: true, slots: resSlots },
            admHidden ? { section: "admin_office", visible: false } : { ...base, section: "admin_office", visible: true, slots: adm.map(({ section, ...s }) => s) },
          ],
          slots: [...res1, ...(admHidden ? [] : adm)],
          time_off: [],
          gaps: [],
          violations: [],
        });
      }
    }

    // 排班块（Dashboard 最底部，整周）：本周（按请求的周）给一份已发布的排班；下下周以后没发布。
    if (p === "/api/settings/schedule") return send(res, 200, { work_window: { start_time: "02:00", end_time: "21:30" }, shift_types: [{ key: "open", label: "Open", sort_order: 1, is_active: true }, { key: "mid", label: "Mid", sort_order: 2, is_active: true }, { key: "close", label: "Close", sort_order: 3, is_active: true }] });
    if (p === "/api/schedule/employees") return send(res, 200, { employees: [["Veronica", 1], ["Lizzie", 2], ["Nadia", 3], ["Jing", 4], ["Anita", 5]].map(([name, id]) => ({ id, name, email: name.toLowerCase() + "@nationalparkexpress.com", is_active: true })).concat(ctl.testPerson ? [{ id: 7, name: "ZZ Test Person", email: "zztest@example.test", is_active: true, is_test: true }] : []) });
    const wk = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})$/.exec(p);
    if (wk) {
      // 按洛杉矶今天所在那周比（同上面 ctl.sections 那段），不拿 UTC 零点减 Date.now()：以前洛杉矶周五 16:00（夏令时 17:00）以后，
      // 离下下周的周日不到 8 天，下下周也回成已发布。
      if (wk[1] > laWeekStart(1)) return send(res, 200, { week_start: wk[1], status: "draft", published_at: null, published_by: null, copied_from: null, slots: [], gaps: [] });
      let id = 900;
      const days = [0, 1, 2, 3, 4, 5, 6].map((i) => new Date(Date.parse(wk[1]) + i * 86400000).toISOString().slice(0, 10));
      const slots = days.flatMap((date, i) => [
        { id: id++, date, shift_type: "open", start_time: "02:00", end_time: "10:00", employee_id: i % 2 ? 4 : 1 },
        { id: id++, date, shift_type: "mid", start_time: "09:30", end_time: "17:30", employee_id: 2 },
        { id: id++, date, shift_type: "close", start_time: "13:30", end_time: "21:30", employee_id: i % 3 ? 3 : 5 },
        // ctl.testPerson：测试用的人（is_test，Annie 2026-10-30 选 A）每天一个班；Dashboard 不该出现他。
        ...(ctl.testPerson ? [{ id: id++, date, shift_type: "mid", start_time: "08:00", end_time: "16:00", employee_id: 7 }] : []),
      ]);
      return send(res, 200, { week_start: wk[1], status: "published", published_at: "2026-10-16T18:00:00+00:00", published_by: 1, copied_from: null, slots, gaps: [] });
    }

    // Messages 三个窗口（统计块「Messages need reply」用，沿用 dr-mock 的假卡片）；count = 6。
    if (p === "/api/notifications/unhandled") {
      return send(res, 200, { today: todayLA, window_end: "10:30 AM", count: 6, lanes: {
        morning: [card("m", 1, LONG), card("m", 2, "short one"), card("m", 3, "third"), card("m", 4, "fourth")],
        tour: [card("t", 1, "only one")],
        tickets: [card("k", 1, "first"), card("k", 2, "second")],
        multi: [] } });
    }

    // Daily Operation Report 板块：对这个用户可见，没有未结记录（块本身的检查在 dor 套）。
    // 本批新板块的开关（Annie 2026-10-25）：gates "open" = 三个都已放给员工（其余检查照旧）；"unregistered" = 后端还没登记这三个 key（现在的真实情况）。
    // PUT 后这个 key 当作已登记，visibility 按请求存（Super Admin 才能改）。
    if (p === "/api/settings/dashboard-widgets") {
      if (req.method === "PUT") {
        const b = await readBody(req);
        entry.body = b;
        if (!ctl.superadmin) return send(res, 403, { detail: "Super Admin access required." });
        Object.assign(ctl.gateVis, b.widgets || {});
      }
      const extra = [["dashboard_stats", "Today at a glance"], ["dashboard_today_team", "Today's team"], ["dashboard_reply", "Reply pop-up in Messages"], ["dashboard_notice", "Notice"], ["dashboard_tasks", "Tasks"], ["team_messages_direct", "Today's team: online staff + messages"]].flatMap(([key, label]) => {
        const vis = ctl.gateVis[key] ?? (ctl.gates === "open" ? "staff" : null);
        // 三档（后端 2026-10-25）：staff = 所有人；admin = admin 和 Super Admin；super_admin_only = 只 Super Admin。
        const seen = vis === "staff" || ctl.superadmin || (vis === "admin" && ctl.admin);
        return vis ? [{ key, label, visibility: vis, default: "super_admin_only", visible_to_me: seen }] : [];
      });
      // perms：员工权限总开关开着（staff_permissions 对我可见），/api/me/permissions 回这几项。
      if (ctl.perms) extra.push({ key: "staff_permissions", label: "Staff permissions", visibility: "staff", default: "super_admin_only", visible_to_me: true });
      return send(res, 200, { readable: true, widgets: [{ key: "daily_operation_report", label: "Daily Operation Report", visibility: "staff", default: "super_admin_only", visible_to_me: true }, ...extra] });
    }
    if (p === "/api/me/permissions") {
      if (!ctl.perms) return send(res, 404, { detail: "mock: not found" });
      return send(res, 200, { is_superadmin: false, permissions: ctl.perms.map((code) => ({ code, module: code.split(".")[0], wired: true })), default_home: null });
    }
    if (p === "/api/operation-reports") return send(res, 200, { items: [], counts: { complaint: 0, accident: 0, emergency: 0, total: 0 }, total: 0, limit: 50, offset: 0 });

    // Today's team 在线同事 + 站内消息（前端提的形状，后端 57 排）：ctl.teamOnline 开着才有接口。
    if (p === "/api/team/online" && req.method === "GET") {
      if (!ctl.teamOnline) return send(res, 404, { detail: "mock: not found" });
      // 后端 21：只列 30 分钟内来过的（online 恒 true），开关没对我开 ⇒ 403。
      if (ctl.teamOnline === "403") return send(res, 403, { detail: "This section is not available yet." });
      // 后端不列自己：只有自己在线时是空名单。
      if (ctl.teamOnline === "alone") return send(res, 200, { online_minutes: 30, people: [] });
      const seen = new Date().toISOString();
      return send(res, 200, { online_minutes: 30, people: [
        { id: 31, display_name: "Jing", username: "jing", role: "staff", online: true, last_seen_at: seen, has_email: true },
        { id: 33, display_name: "ZZ Test Admin", username: "zz.admin", role: "admin", online: true, last_seen_at: seen, has_email: true },
        { id: 34, display_name: "Mia", username: "mia", role: "staff", online: true, last_seen_at: seen, has_email: false },
      ] });
    }
    if (p === "/api/team/messages" && req.method === "POST") {
      const b = await readBody(req);
      teamMessages.push({ kind: "send", ...b });
      if (ctl.msgFail) return send(res, 400, { detail: "Write a message first." });
      // 置顶 109 W4 第二段（后端 f30d895a）：加 sent / failed / no_contact 和 email 人数；Mia（34）没 Team Email；ctl.msgEmailFail = 发信出错；ctl.msgLegacy = 旧后端只有 emailed。
      const emailed = b.to_user_id !== 34 && !ctl.msgEmailFail;
      if (ctl.msgLegacy) return send(res, 200, { ok: true, id: 100 + teamMessages.length, emailed });
      const email = b.to_user_id === 34 ? { sent: 0, failed: 0, no_email: 1 } : ctl.msgEmailFail ? { sent: 0, failed: 1, no_email: 0 } : { sent: 1, failed: 0, no_email: 0 };
      return send(res, 200, { ok: true, id: 100 + teamMessages.length, emailed, recipients: 1, emailed_count: email.sent, sent: [b.to_user_id === 34 ? "Mia" : "Jing"], failed: [], no_contact: [], email });
    }
    const replyMatch = p.match(/^\/api\/team\/messages\/(\d+)\/reply$/);
    if (replyMatch && req.method === "POST") {
      const b = await readBody(req);
      teamMessages.push({ kind: "reply", id: Number(replyMatch[1]), ...b });
      return send(res, 200, { ok: true, id: 100 + teamMessages.length });
    }
    if (p === "/__messages") return send(res, 200, teamMessages);
    // 排班类提醒（Notice 面板）。ctl.notices 开着才有这个接口；关着返回 404，模拟「后端还没上线」。
    if (p === "/api/notices" && req.method === "GET") {
      if (!ctl.notices) return send(res, 404, { detail: "mock: not found" });
      // confirmNotices：再带上后端 G138 实际发的两类（schedule_confirm_request / schedule_confirm_declined）。
      const base = ctl.confirmNotices ? [...schedNotices, ...confirmNotices()] : schedNotices;
      // directMsg：同事昨天发来的站内消息（type message，没读就一直在 Notice，不只今天的）。
      let items = ctl.directMsg ? [...base, ...directMsgNotices.filter((n) => !n.is_read)] : base;
      // G297：ctl.pickupNotice ⇒ 最前面一条「酒店空着、团确认没发」（category pickup_missing，href 到订单页带 tour_date）。
      // G398（后端 f085f208）：ctl.g398Notices ⇒ 周二空周提醒 + 周五 Publish 提醒（link 都是 /schedule?week=）。
      if (ctl.g398Notices) {
        const at = new Date(Date.now() - 90 * 1000).toISOString();
        const base = { is_read: false, read_at: null, actions: [], created_at: at, ref: { kind: "week", week_start: "2026-12-20" }, link: "/schedule?week=2026-12-20" };
        items = [
          { ...base, id: 91, type: "schedule_empty_week", title: "ZZ Empty week: Dec 20 – Dec 26", body: "Week 4 has no one on it yet. Open the schedule to fill it." },
          { ...base, id: 92, type: "schedule_publish_reminder", title: "ZZ Publish next week: Dec 6 – Dec 12", body: "2 shift change requests waiting, 1 gap." },
          ...items,
        ];
      }
      // G491：ctl.hooverNotice ⇒ Hoover 8:30 自动发有没发出去的（第一批 can_got_it 一直 true、can_wont_send false）；值是 false 时模拟第二批的锁定。
      if (ctl.hooverNotice) items = [{ id: 94, type: "hoover_not_sent", title: "Hoover Dam morning reminder: some were not sent", body: "Bus 2214 has no driver (2 guests). Open Dispatch to send them.", created_at: new Date(Date.now() - 30 * 1000).toISOString(), is_read: false, read_at: null, ref: null, link: "/dispatch?date=2027-01-01&tab=send&until=09:15", can_got_it: ctl.hooverNotice !== "locked", can_wont_send: false, actions: [] }, ...items];
      if (ctl.pickupNotice) items = [{ id: 97, type: "pickup_missing", title: "Pickup location missing: CHDZZ8J8VYD", body: "The tour confirmation for CHDZZ8J8VYD (Fri Nov 13, 2026) was not sent: the pickup location is empty in Rezdy. Add the pickup location to the order in Rezdy, click Refresh from Rezdy on the order, then click Send tour confirmation.<b>x</b>", created_at: new Date(Date.now() - 120 * 1000).toISOString(), is_read: false, read_at: null, ref: null, link: "/orders/CHDZZ8J8VYD?tour_date=2026-11-13" }, ...items];
      // G446（后端 pickup_notice.py TIME_CATEGORY）：ctl.pickupTimeNotice ⇒ 「接客时间要三选一」，发送类（can_got_it false），href 到订单页带 tour_date。
      if (ctl.pickupTimeNotice) items = [{ id: 96, type: "pickup_time_choice", title: "Pickup time needs a choice: CHDZZTIME01", body: "The tour confirmation for CHDZZTIME01 (Fri Dec 18, 2026) is held back: the pickup time in Rezdy does not match the time in Tour Tracking. Open the order and choose which pickup time to send.", created_at: new Date(Date.now() - 60 * 1000).toISOString(), is_read: false, read_at: null, ref: null, link: "/orders/CHDZZTIME01?tour_date=2026-12-18", can_got_it: false, can_wont_send: false }, ...items];
      // DOR Lunch（后端 lunch_reports.notify_mismatch）：ctl.lunchNotice ⇒ lunch_mismatch，不是发送类（can_got_it true），link /daily-report?id=9。
      if (ctl.lunchNotice) items = [{ id: 95, type: "lunch_mismatch", title: "Lunch doesn't match: ZZ Test Grand Canyon South · Bus 12", body: "ZZ Test Guide Maria confirmed lunch for ZZ Test Grand Canyon South · Bus 12 (Wed Dec 16, 2026) and it does not match what Dispatch submitted. Open the report to compare.", created_at: new Date(Date.now() - 45 * 1000).toISOString(), is_read: false, read_at: null, ref: null, link: "/daily-report?id=9", ...(ctl.g414Flags === false ? {} : { can_got_it: true, can_wont_send: false }) }, ...items];
      // G414：ctl.g414Notices ⇒ voice_resend（发送类，后端标 can_got_it false）+ 一种前端不认识、后端标发送类的 + phone_invalid（照旧 Got it）。
      if (ctl.g414Notices) {
        const at = new Date(Date.now() - 100 * 1000).toISOString();
        const base = { is_read: false, read_at: null, ref: null, created_at: at };
        items = [
          { ...base, id: 71, type: "voice_resend", title: "Phone AI: resend confirmation for ZZTESTVOICE1", body: "A guest called the phone AI about ZZTESTVOICE1. This notice goes away by itself once it has been sent.", link: "/orders/ZZTESTVOICE1?tour_date=2026-12-05", can_got_it: false, can_wont_send: true },
          { ...base, id: 72, type: "zz_future_send", title: "ZZ future send notice", body: "ZZ backend says send-type.", link: null, can_got_it: false, can_wont_send: true },
          { ...base, id: 73, type: "phone_invalid", title: "ZZ phone invalid notice", body: "ZZ keeps Got it.", link: null, can_got_it: true, can_wont_send: false },
          ...items,
        ];
      }
      // ★ Note @（后端合同 v1 第 4 点 + 5e 2026-11-21：ref 加 guest_name / tour_date / source）：ctl.mentionNotices ⇒ 三条 mention。
      if (ctl.mentionNotices) {
        const at = new Date(Date.now() - 60 * 1000).toISOString();
        const base = { body: "", is_read: false, read_at: null, actions: [], created_at: at };
        const ref = (o) => ({ kind: "mention", note_id: 9002, order_number: "CHDSN1", product_code: "GCW01", from_user_id: 7, from_display_name: "ZZ Test Annie", to_team_id: null, to_team_name: null, ...o });
        items = [
          { ...base, id: 81, type: "mention", title: "ZZ Test Annie mentioned you on CHDSN1", body: "Bus 3 is full, @ZZ Test Lily please move this order to Bus 4.", link: "/orders/CHDSN1?product=GCW01", ref: ref({ guest_name: "ZZ Test Guest A", tour_date: "2026-11-22", source: "order_details" }) },
          { ...base, id: 82, type: "mention", title: "ZZ Test Annie mentioned ZZ Test Dispatch on CHDSN1", body: "@ZZ Test Dispatch guest moved to 7:00 AM pickup.", link: "/orders/CHDSN1?product=GCW01", ref: ref({ to_team_id: 31, to_team_name: "ZZ Test Dispatch", guest_name: "ZZ Test Guest A", tour_date: null, source: "migrated" }) },
          { ...base, id: 83, type: "mention", title: "ZZ Test Max mentioned you on CHDSN2", body: "ZZ plain mention", link: "/orders/CHDSN2?product=UAC01", ref: ref({ order_number: "CHDSN2", guest_name: "", tour_date: null }) },
          ...items,
        ];
      }
      const wire = noticesWire(items, url);
      // holdNotices（毫秒）：面板那条 GET（limit=50）按现在的已读状态算好、压住再回，模拟点已读之前发出、点完才到的旧回包。
      if (ctl.holdNotices && url.searchParams.get("limit") === "50") await new Promise((r) => setTimeout(r, ctl.holdNotices));
      return send(res, 200, wire);
    }
    const readMatch = p.match(/^\/api\/notices\/(\d+)\/read$/);
    if (readMatch && req.method === "POST") {
      if (ctl.failRead) return send(res, 500, { detail: "mock: read failed" });
      const n = [...schedNotices, ...directMsgNotices].find((x) => x.id === Number(readMatch[1]));
      if (n) { n.is_read = true; n.read_at = new Date().toISOString(); }
      return send(res, 200, { ok: true, unread_count: schedNotices.filter((x) => !x.is_read).length });
    }
    if (p === "/api/notices/read-all" && req.method === "POST") {
      schedNotices.forEach((n) => { n.is_read = true; });
      return send(res, 200, { ok: true, unread_count: 0 });
    }

    // 页脚 History（后端 2f）：GET /api/tasks/history?date= 和 /api/tasks/action-log。
    // ctl.historyForbidden ⇒ 403；ctl.historyBad 或日期格式不对 ⇒ 400 后端原话。
    if (p === "/api/tasks/history" && req.method === "GET") {
      if (ctl.historyForbidden) return send(res, 403, { detail: "Missing permission: tasks.view_all" });
      const d = url.searchParams.get("date") || "";
      if (ctl.historyBad || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return send(res, 400, { detail: "date must be YYYY-MM-DD" });
      return send(res, 200, historyFor(d));
    }
    if (p === "/api/tasks/action-log" && req.method === "GET") {
      if (ctl.historyForbidden) return send(res, 403, { detail: "Missing permission: tasks.view_all" });
      const before = url.searchParams.get("before");
      if (!before) return send(res, 200, { entries: [...lunchLog, ...TASK_LOG_PAGE1], next_cursor: "c-page2" });
      if (before === "c-page2") return send(res, 200, { entries: TASK_LOG_PAGE2, next_cursor: null });
      return send(res, 200, { entries: [], next_cursor: null });
    }

    // Supplier › Restaurant（订餐快照的下拉用；形状同 types/supplier.ts RestaurantList）。ctl.restaurantsFail ⇒ 403。
    if (p === "/api/supplier/restaurants" && req.method === "GET") {
      if (ctl.restaurantsFail) return send(res, 403, { detail: "Admin access required" });
      const r = (id, name, groups) => ({ id, name, footer: "", staff_note: "", updated_by: "", updated_at: null, groups });
      return send(res, 200, { restaurants: [r(7, "ZZ Test South Rim Cafe", [{ id: 42, display_name: "ZZ Test Grand Canyon South Rim" }, { id: 44, display_name: "ZZ Test South Rim + Skywalk" }]), r(8, "ZZ Test Bee's", [])], groups: [] });
    }

    if (p === "/api/tasks/templates" || p.startsWith("/api/tasks/templates/")) {
      if (!ctl.supervisor) return send(res, 403, { detail: "Supervisor access required" });
      if (p === "/api/tasks/templates" && req.method === "GET") return send(res, 200, templates);
      // 订餐快照 B1：POST / PATCH 收 lunch_restaurant_id（只在 ctl.lunchOrder 时记，旧后端不认这个键）。
      if (p === "/api/tasks/templates" && req.method === "POST") {
        const b = await readBody(req);
        entry.body = b;
        const t = { id: Math.max(0, ...templates.map((x) => x.id)) + 1, title: (b.title || "").trim(), priority: b.priority ?? "moderate", window_start_time: b.window_start_time ?? null, window_end_time: b.window_end_time ?? null, time_limit_minutes: b.time_limit_minutes ?? null, frequency: b.frequency, frequency_every_n_days: b.frequency_every_n_days ?? null, link_href: b.link_href ?? null, link_label: b.link_label ?? null, duty_note: b.duty_note ?? null, is_active: true, sort_order: b.sort_order ?? 0 };
        if (ctl.lunchOrder) {
          if (b.lunch_restaurant_id != null && !RESTAURANT_NAMES[b.lunch_restaurant_id]) return send(res, 400, { detail: RESTAURANT_GONE });
          t.lunch_restaurant_id = b.lunch_restaurant_id ?? null;
          t.lunch_restaurant_name = RESTAURANT_NAMES[t.lunch_restaurant_id] ?? null;
        }
        const err = templateError(t);
        if (err) return send(res, 400, { detail: err });
        templates.push(t);
        return send(res, 200, t);
      }
      if (req.method === "PATCH") {
        const id = Number(p.split("/").pop());
        const cur = templates.find((x) => x.id === id);
        if (!cur) return send(res, 404, { detail: "Template not found" });
        const b = await readBody(req);
        entry.body = b;
        const next = { ...cur };
        for (const k of ["title", "priority", "window_start_time", "window_end_time", "time_limit_minutes", "frequency", "frequency_every_n_days", "link_href", "link_label", "duty_note", "is_active", "sort_order", ...(ctl.lunchOrder ? ["lunch_restaurant_id"] : [])]) if (k in b) next[k] = b[k];
        if (ctl.lunchOrder && "lunch_restaurant_id" in b) {
          if (b.lunch_restaurant_id != null && !RESTAURANT_NAMES[b.lunch_restaurant_id]) return send(res, 400, { detail: RESTAURANT_GONE });
          next.lunch_restaurant_name = RESTAURANT_NAMES[b.lunch_restaurant_id] ?? null;
          if ((cur.lunch_restaurant_id ?? null) !== (b.lunch_restaurant_id ?? null)) {
            const at = new Date().toISOString();
            const entry = (label) => ({ id: `L${lunchLog.length}`, at, by: meUser().display_name, action: "update", label, what: "Lunch restaurant", from: cur.lunch_restaurant_name ?? null, to: next.lunch_restaurant_name });
            const affected = tasks.filter((t) => t.title === cur.title && !t.done);
            for (const t of affected) Object.assign(t, { lunch_restaurant_id: b.lunch_restaurant_id ?? null, lunch_restaurant_name: next.lunch_restaurant_name });
            lunchLog = [...affected.map((t) => entry(t.title)), entry(cur.title), ...lunchLog];
          }
        }
        const err = templateError(next);
        if (err) return send(res, 400, { detail: err });
        Object.assign(cur, next);
        return send(res, 200, cur);
      }
    }

    if (p === "/api/tasks/today" && req.method === "GET") {
      // notReady：模拟现在真实的情况——后端还没有这个接口，页面要安静收起这一块，不挡其余 Dashboard。
      if (ctl.notReady) return send(res, 404, { detail: "mock: not found" });
      if (ctl.failGet) return send(res, 500, { detail: "Internal Server Error" });
      return send(res, 200, buildToday());
    }

    // 139 = G269：PATCH /api/tasks/today/{id}（后端 02935894，报错原文照后端合同；37a796b9 起 carry-over 也能改；1d064c1f 起 carry-over 换负责人时挪到今天，只改标题 / 优先级不挪）。
    const editMatch = p.match(/^\/api\/tasks\/today\/(\d+)$/);
    if (editMatch && req.method === "PATCH") {
      const task = findTask(Number(editMatch[1]));
      const b = await readBody(req);
      entry.body = b;
      if (!task) return send(res, 404, { detail: "Task not found. It may not be one of today's tasks." });
      const keys = Object.keys(b);
      if (keys.length === 0) return send(res, 400, { detail: "Nothing to change. Send title, priority or assigned_admin_user_id." });
      const unknown = keys.find((k) => !["title", "priority", "assigned_admin_user_id"].includes(k));
      if (unknown) return send(res, 400, { detail: `Unknown field: ${unknown}. Only title, priority and assigned_admin_user_id can be changed.` });
      const me = meUser();
      if (!ctl.supervisor) {
        if ("assigned_admin_user_id" in b) return send(res, 403, { detail: "Only a supervisor or admin can change who a task is assigned to. Use Pass over instead." });
        if (task.assigned_to_username === null) return send(res, 403, { detail: "Only a supervisor or admin can edit an all-shift task." });
        if (task.assigned_to_username !== me.username) return send(res, 403, { detail: "You can only edit your own tasks." });
      }
      if ("title" in b && !(typeof b.title === "string" && b.title.trim())) return send(res, 400, { detail: "Title is required." });
      if ("title" in b && b.title.trim().length > 200) return send(res, 400, { detail: "Title must be at most 200 characters." });
      if ("priority" in b && !["high", "moderate", "low"].includes(b.priority)) return send(res, 400, { detail: "Priority must be high, moderate or low." });
      let assignee;
      if ("assigned_admin_user_id" in b) {
        assignee = b.assigned_admin_user_id === null ? null : SHIFTS.find((s) => s.admin_user_id === b.assigned_admin_user_id);
        if (assignee === undefined) return send(res, 400, { detail: "That person is not an active staff account." });
        const changing = (assignee ? assignee.username : null) !== task.assigned_to_username;
        if (changing && task.pass_over && !task.pass_over.accepted_at) return send(res, 409, { detail: "This task has a pass over waiting to be accepted. Change who it is assigned to after it is accepted." });
      }
      if ("title" in b) task.title = b.title.trim();
      if ("priority" in b) task.priority = b.priority;
      if (assignee !== undefined) {
        const changed = (assignee ? assignee.username : null) !== task.assigned_to_username;
        task.assigned_to_username = assignee ? assignee.username : null;
        task.assigned_to_display_name = assignee ? assignee.display_name : null;
        if (changed && task.work_date !== DATE) task.work_date = DATE;
      }
      return send(res, 200, task);
    }

    const doneMatch = p.match(/^\/api\/tasks\/today\/(\d+)\/done$/);
    if (doneMatch && req.method === "PUT") {
      const task = findTask(Number(doneMatch[1]));
      if (!task) return send(res, 404, { detail: "Task not found" });
      const b = await readBody(req);
      entry.body = b;
      task.done = !!b.done;
      const me = meUser();
      task.done_by_username = task.done ? me.username : null;
      task.done_by_display_name = task.done ? me.display_name : null;
      task.done_at = task.done ? (ctl.now ?? DEFAULT_NOW) : null;
      if (ctl.lunchOrder && task.lunch_restaurant_id) {
        const had = task._lunchSaved;
        if (!task.done) task.lunch_ordered = had ? { ...had, state: "saved" } : lunchOrdered("none");
        else if (had) task.lunch_ordered = { ...had, state: "kept", line: "Lunch for Sat Oct 17 was already saved at 3:30 PM – kept the first counts." };
        else if (ctl.lunchFail) task.lunch_ordered = lunchOrdered("failed", null, "Lunch counts for Sat Oct 17 could not be saved. Tick it again or tell a supervisor.");
        else if (ctl.lunchNothing) task.lunch_ordered = lunchOrdered("nothing", null, `No lunch sheet for ${task.lunch_restaurant_name} on Sat Oct 17 – nothing saved.`);
        else task.lunch_ordered = task._lunchSaved = lunchOrdered("saved", task.done_at, "Lunch ordered for Sat Oct 17 saved at 3:30 PM: ZZ Test Grand Canyon South Rim 24 pax (T 14 / V 6 / B 4).");
      }
      return send(res, 200, task);
    }

    const dueMatch = p.match(/^\/api\/tasks\/today\/(\d+)\/due$/);
    if (dueMatch && req.method === "PUT") {
      const task = findTask(Number(dueMatch[1]));
      if (!task) return send(res, 404, { detail: "Task not found" });
      const b = await readBody(req);
      entry.body = b;
      task.due_at = b.due_at ?? null;
      return send(res, 200, task);
    }

    const passMatch = p.match(/^\/api\/tasks\/today\/(\d+)\/pass-over$/);
    if (passMatch && req.method === "POST") {
      const task = findTask(Number(passMatch[1]));
      if (!task) return send(res, 404, { detail: "Task not found" });
      const b = await readBody(req);
      entry.body = b;
      const me = meUser();
      const next = SHIFTS.find((s) => s.username === me.username);
      const nextUser = next?.next_username ? USERS[next.next_username] : null;
      // 任务仍在我名下，直到对方 Accept（任务包第 21 条「仍在 A 名下并显示等待接受」）。
      task.assigned_to_username = me.username;
      task.assigned_to_display_name = me.display_name;
      task.pass_over = {
        from_username: me.username,
        from_display_name: me.display_name,
        from_role: me.role,
        to_username: nextUser ? nextUser.username : me.username,
        to_display_name: nextUser ? nextUser.display_name : me.display_name,
        note: b.note || "",
        ...(b.finish_by ? { finish_by: b.finish_by } : {}),
        at: ctl.now ?? DEFAULT_NOW,
        accepted_at: null,
        accepted_by_username: null,
        accepted_by_display_name: null,
      };
      NOTICES.unshift({
        id: NOTICES.length + 1,
        task_title: task.title,
        from_display_name: me.display_name,
        to_display_name: task.pass_over.to_display_name,
        at: ctl.now ?? DEFAULT_NOW,
        accepted: false,
      });
      return send(res, 200, task);
    }

    const acceptMatch = p.match(/^\/api\/tasks\/today\/(\d+)\/accept$/);
    if (acceptMatch && req.method === "POST") {
      const task = findTask(Number(acceptMatch[1]));
      if (!task) return send(res, 404, { detail: "Task not found" });
      if (!task.pass_over || task.pass_over.accepted_at) {
        return send(res, 409, { detail: "This task is not waiting for you to accept." });
      }
      const me = meUser();
      task.pass_over.accepted_at = ctl.now ?? DEFAULT_NOW;
      task.pass_over.accepted_by_username = me.username;
      task.pass_over.accepted_by_display_name = me.display_name;
      // 接受后任务才转到接受人名下。
      task.assigned_to_username = me.username;
      task.assigned_to_display_name = me.display_name;
      const notice = NOTICES.find((n) => n.task_title === task.title && !n.accepted);
      if (notice) notice.accepted = true;
      return send(res, 200, task);
    }

    if (p === "/api/tasks/today" && req.method === "POST") {
      const b = await readBody(req);
      entry.body = b;
      if (!b.title || !b.title.trim()) return send(res, 400, { detail: "Title is required." });
      // 后端 G160：assigned_to_username（按 shifts[].username 精确匹配）或 assigned_admin_user_id，指向同一个人才行；
      // 不存在 / 停用 → 400；都不传 = 全班共用。
      if (b.assigned_to_username !== undefined && typeof b.assigned_to_username !== "string") return send(res, 400, { detail: "assigned_to_username must be a string." });
      const byName = b.assigned_to_username !== undefined ? SHIFTS.find((s) => s.username === b.assigned_to_username.trim() && !ctl.inactive.includes(s.username)) : null;
      if (b.assigned_to_username !== undefined && !byName) return send(res, 400, { detail: `No active staff account with username '${b.assigned_to_username}'` });
      const byId = b.assigned_admin_user_id ? SHIFTS.find((s) => s.admin_user_id === b.assigned_admin_user_id) : null;
      if (b.assigned_admin_user_id && !byId) return send(res, 404, { detail: "User not found" });
      if (byName && byId && byName !== byId) return send(res, 400, { detail: "assigned_to_username and assigned_admin_user_id point at different people." });
      const assignee = byName || byId || null;
      const task = {
        id: nextId++,
        template_id: null,
        work_date: DATE,
        title: b.title.trim(),
        role: "team",
        assigned_to_username: assignee ? assignee.username : null,
        assigned_to_display_name: assignee ? assignee.display_name : null,
        priority: "moderate",
        due_at: b.due_at ?? null,
        frequency: "daily",
        due_note: b.due_at ? "" : "When free",
        done: false,
        done_by_username: null,
        done_by_display_name: null,
        done_at: null,
        link_href: null,
        link_label: null,
        pass_over: null,
      };
      tasks.push(task);
      return send(res, 200, task);
    }

    send(res, 404, { detail: "mock: not found" });
  })
  .listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("tasks mock on", process.env.MOCK_PORT || 8799));
