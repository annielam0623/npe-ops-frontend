// 模拟后端：G382 HR 排班总览（Settings › HR › Schedule）。照后端契约
// npe-confirmation-service origin/task/g382-hr-schedule 的 docs/g382-hr-schedule/interface.md 和后端代码 @ d9a78076（2026-11-25，7d）。
// ⚠️ 后端 d9a78076 还没做（mock 先照契约做着，等后端有了再对）：gap 的 reason、GET weeks/{w} 的 violations、PUT /api/schedule/time-off/{id}。
// 违规行照后端 schedule_rule_check._v 多 rule_id / blocking；只有 blocking 的「新」违规让 range/changes 回 409 rule_violation。
//   后端 _v 没有 employee_name（契约有）——mock 照契约留着，页面别依赖它，用 employee_id 对 employees。
// 控制：POST /__ctl {reset, viewer: "editor"|"approver"|"hrview"|"none", canPublish, canManageLeaveTypes,
//        weekStatus: {"YYYY-MM-DD": "published"|"draft"}, fail: {"<METHOD> <path 正则>": status}, today}
//       GET /__log（只记写请求：{op, method, path, body}）。
// 种子（preview v2 https://claude.ai/artifact/B2WxdSVvzdQATs53tkzp7B 的例子，名字都是 ZZ Test 开头）：
//   2026-11-15 起 4 周，前两周 published、后两周 draft；五人 Veronica / Lizzie / Nadia / Jing / Anita。
//   班：Open 02:00–08:00、Mid 08:00–16:30、Close 13:00–21:30（工作时间 02:00–21:30）。
//   请假：Nadia Fri 11/27 15:00–17:00 Leave 待批；Jing Thu 11/26 – Fri 11/27 Sick 待批（那两天 Mid、Close）；Anita Wed 12/2 14:00–16:00 PTO 已批。
//   空档：Wed 12/2 14:00–16:00（Anita leave）、Sat 12/12 02:00–11:30（nobody）。
//   违规：Lizzie Sat 11/28 Close → Sun 11/29 Mid 只休 10.5 h（min_rest）；Nadia 12/6 那周 51 h（weekly_hours_alert）。
//   换班请求：Jing Fri 12/4 Close 换给 Anita。
const http = require("http");

const PORT = Number(process.env.MOCK_PORT || 8799);
const FROM0 = "2026-11-15";
const TYPES = {
  open: { label: "Open", start: "02:00", end: "08:00" },
  mid: { label: "Mid", start: "08:00", end: "16:30" },
  close: { label: "Close", start: "13:00", end: "21:30" },
};
const WINDOW = { start: "02:00", end: "21:30" };
const TYPES_ORIGINAL = JSON.stringify(TYPES);
const MIN_REST_H = 12;
const WEEKLY_ALERT_H = 50;

const EMP = { V: 1, L: 2, N: 3, J: 4, A: 5 };
const NAMES = { 1: "ZZ Test Veronica", 2: "ZZ Test Lizzie", 3: "ZZ Test Nadia", 4: "ZZ Test Jing", 5: "ZZ Test Anita" };

// ---- 日期 / 时间小工具 ----
const addDays = (ymd, n) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekday = (ymd) => new Date(`${ymd}T12:00:00Z`).getUTCDay();
const weekOf = (ymd) => addDays(ymd, -weekday(ymd));
const mins = (hm) => {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
};
const hm = (n) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
const isHalfHour = (s) => typeof s === "string" && /^([01]\d|2[0-3]):(00|30)$/.test(s);
// 「Sat 11/28」（同契约 message 的例子）
const dayLabel = (ymd) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()]} ${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
};
const typeLabel = (t) => (TYPES[t] ? TYPES[t].label : t);

let state;
let nextId;
// 后端 86（11-26）：version = schedule_weeks.updated_at 的 ISO 文本（schedule.py:926 _version()）；还没建的周 null。
let verN = 0;
const bumpVer = () => new Date(Date.UTC(2026, 10, 26, 12, 0, ++verN)).toISOString().replace(".000Z", "+00:00");
const log = [];
const ctl = {};

// 对照表 20：员工顺序（PUT /api/schedule/employees/order 改它，range 照它排）。
let empOrder = [];
// G411（94）：两组。Admin 一开始规则空、7 天 Off、没有班次类型（Annie 12-03「规则空下来我来填」）。
const g411 = {};
function g411Reset() {
  Object.keys(g411).forEach((k) => delete g411[k]);
  Object.assign(g411, {
    on: false,
    sections: [{ key: "reservation_team", label: "Reservation Team", sort_order: 1, is_active: true }, { key: "admin_office", label: "Admin - Office staff", sort_order: 2, is_active: true }],
    sectionOf: {},
    added: [],
    reads: [],
    mySection: null,
    adminChange: [],
    futureShifts: {},
    admin: { same: false /* 契约 §3：7 天全 Off ⇒ same_every_day false */, days: Array.from({ length: 7 }, () => ({ start_time: "09:00", end_time: "17:00", off: true })), shift_types: [], rules: { version: 1, rules: [], updated_at: null, updated_by: null } },
  });
}
g411Reset();

function reset() {
  nextId = 500;
  // G427：⚙ Settings 改了默认时间的还原。
  for (const [k, t] of Object.entries(JSON.parse(TYPES_ORIGINAL))) Object.assign(TYPES[k], t);
  ctl.carry = null;
  ctl.carryFail = null;
  empOrder = Object.values(EMP);
  Object.assign(ctl, {
    meName: null,
    // 0f 2026-12-11：往来记录（{ "周|员工": events[] }）；null ⇒ 照旧 404（History 不出）。
    history: null,
    people: {},
    empFlags: {},
    // G435 尾巴（后端 490c2910）：这些员工 id 的班在 range 里标 employee_inactive true（Team 账号停用、名单还在职）；其余 false。
    inactiveSlotEmps: [],
    g435Unlinked: null,
    g435Emails: {},
    pending: {},
    unsent: undefined,
    forceStale: false,
    extraViolations: [],
    extraGaps: [],
    extraLeave: [],
    extraChange: [],
    // 2026-12-20：这些请假 id 在 range 里 can_decide false（后端 decided 列表里不是 pending 的那种）。
    cannotDecide: [],
    viewer: "editor",
    canPublish: true,
    canManageLeaveTypes: true,
    weekStatus: {},
    fail: {},
    today: "2026-11-25",
    rules: [],
    lockMode: "",
    superAdmin: false,
    takenWeeks: [],
    // 周锁加固（week-lock-hardening 2026-11-27）：busyWeeks = 这些周别人占着（占的时候 409）；lockedAtSave = 存的那一刻别人占着（range/changes 409 locked）；
    // renewTokens ⇒ 回包 lock_tokens 给新 token（renewed-<w>）。
    busyWeeks: [],
    lockedAtSave: [],
    renewTokens: false,
    logGets: false,
    approveGaps: null,
  });
  const slots = [];
  const add = (date, type, emp, start, end, note = null) =>
    slots.push({
      id: nextId++,
      date,
      shift_type: type,
      start_time: start || TYPES[type].start,
      end_time: end || TYPES[type].end,
      employee_id: emp,
      note,
      updated_by: 1,
      updated_at: "2026-11-20T12:00:00+00:00",
    });
  // 默认一天：Open Veronica；Mid 周日–周三 Anita、周四–周六 Jing；Close 周日–周三 Lizzie、周四–周六 Nadia。
  const override = {
    "2026-11-23": { close: [EMP.N] }, // Mon：Lizzie 那周少一班（不到 50 h）
    "2026-11-26": { close: [EMP.L] }, // Thu：Nadia 明天 Mid，今天不排 Close（不多出一条 min_rest）
    "2026-11-27": { mid: [EMP.N, "08:00", "17:30"], close: [EMP.J] }, // Fri：Nadia 待批 3–5 PM；Jing 的 Close
    "2026-11-28": { mid: [EMP.A], close: [EMP.L] }, // Sat：Lizzie Close → 明天 Mid（10.5 h）
    "2026-11-29": { mid: [EMP.L], close: [EMP.N] },
    "2026-12-02": { close: [EMP.L, "16:00", "21:30"] }, // Wed：Anita 2–4 PM PTO ⇒ 14:00–16:00 空档
    "2026-12-04": { mid: [EMP.A], close: [EMP.J] }, // Fri：Jing Close（换班请求）
    "2026-12-05": { mid: [EMP.A] },
    "2026-12-12": { open: null, mid: [EMP.J, "11:30", "20:00"], close: [EMP.L] }, // Sat：02:00–11:30 没人
  };
  for (let i = 0; i < 28; i++) {
    const date = addDays(FROM0, i);
    const wd = weekday(date);
    const inLastWeek = date >= "2026-12-06";
    const day = {
      open: [EMP.V],
      mid: [wd <= 3 ? EMP.A : EMP.J],
      close: [inLastWeek ? (wd <= 5 ? EMP.N : EMP.L) : wd <= 3 ? EMP.L : EMP.N],
      ...(override[date] || {}),
    };
    for (const t of ["open", "mid", "close"]) if (day[t]) add(date, t, day[t][0], day[t][1], day[t][2]);
  }
  state = {
    weeks: {
      "2026-11-15": { status: "published", version: "2026-11-20T12:00:07+00:00" },
      "2026-11-22": { status: "published", version: "2026-11-21T12:00:04+00:00" },
      "2026-11-29": { status: "draft", version: "2026-11-22T12:00:02+00:00" },
      "2026-12-06": { status: "draft", version: "2026-11-23T12:00:01+00:00" },
    },
    slots,
    time_off: [
      { id: 31, employee_id: EMP.A, date: "2026-12-02", kind: "pto", start_time: "14:00", end_time: "16:00", note: null },
    ],
    categories: [
      { key: "pto", label: "PTO", sort_order: 1, is_active: true },
      { key: "sick", label: "Sick", sort_order: 2, is_active: true },
      { key: "personal", label: "Leave", sort_order: 3, is_active: true },
    ],
    leave_requests: [
      leaveReq(71, EMP.N, "2026-11-27", "2026-11-27", "personal", "15:00", "17:00", "Doctor appointment"),
      leaveReq(72, EMP.J, "2026-11-26", "2026-11-27", "sick", null, null, "Flu"),
    ],
    // 改班 / 换班请求（平铺存，GET range 时按周包成 confirmations 的形状，见 changeRequestsOut）。
    // 行的形状照 sch-mock 的 GET weeks/{w}/confirmations requests[]（G138）。
    change_requests: [
      {
        week_start: "2026-11-29",
        id: 81,
        kind: "swap",
        status: "pending",
        from: { employee_id: EMP.J, name: NAMES[EMP.J] },
        my_slot: { date: "2026-12-04", shift_type: "close" },
        their_slot: null,
        peer: { employee_id: EMP.A, name: NAMES[EMP.A] },
        date: "2026-12-04",
        shift_type: "close",
        peer_timed_out: false,
        created_at: "2026-11-24T18:00:00+00:00",
        decided_at: null,
      },
    ],
  };
}

// 契约 d9a78076：change_requests = 每周一项 {week_start, …同 GET /api/schedule/weeks/{w}/confirmations}；还没建的周不出。
function changeRequestsOut(wkList) {
  return wkList
    .filter((w) => state.weeks[w])
    .map((w) => ({
      week_start: w,
      sent_at: weekStatus(w) === "published" ? "2026-11-20T16:00:00+00:00" : null,
      deadline: null,
      past_deadline: false,
      empty_draft: false,
      // G398：ctl.confirmMeta[w] 盖 sent_at / deadline / empty_draft（测第 2 周那一行）。
      ...((ctl.confirmMeta || {})[w] || {}),
      // B 组 55：ctl.people[w] = [{employee_id, answer}]（accepted = Looks good）。
      people: ((ctl.people || {})[w]) || [],
      requests: state.change_requests.filter((r) => r.week_start === w).map(({ week_start, ...r }) => r),
    }));
}

function leaveReq(id, emp, from, to, kind, start, end, note) {
  return {
    id,
    employee_id: emp,
    user_id: 100 + emp,
    employee_name: NAMES[emp],
    date_from: from,
    date_to: to,
    kind,
    kind_label: catLabel(kind),
    start_time: start,
    end_time: end,
    note,
    status: "pending",
    created_at: "2026-11-24T16:00:00Z",
    decided_by: null,
    decided_by_name: null,
    decided_at: null,
    decision_note: null,
  };
}

function catLabel(key) {
  const c = state && state.categories.find((x) => x.key === key);
  return c ? c.label : { pto: "PTO", sick: "Sick", personal: "Leave" }[key] || key;
}

const timeOffOut = (t) => ({ ...t, kind_label: catLabel(t.kind) });
// 还没建的周 status = null（interface.md §2.1，后端 86 bf80cd51）。
const weekStatus = (w) => ctl.weekStatus[w] || state.weeks[w]?.status || null;

// ---- 12-10 Allow gaps：ctl.rules 里开着的 allow_gaps（from ≤ 日 ≤ to，to 空 = 不结束）放行那一天（同后端）。 ----
const hasAllowRules = () => (ctl.rules || []).some((r) => r.type === "allow_gaps");
const allowedOn = (date) =>
  (ctl.rules || []).some((r) => r.type === "allow_gaps" && r.enabled && r.from && r.from <= date && (!r.to || date <= r.to));
/** 收到 ack_gaps=true 的请求（检查用：GET /__ack 读）。 */
const ackSeen = [];
/** 后端 §2：空档拒绝的附加字段（每段 allowed + acknowledgeable）。 */
const gapRefusal = (gaps) => {
  const marked = gaps.map((g) => ({ ...g, allowed: allowedOn(g.date) }));
  return { gaps: marked, acknowledgeable: marked.every((g) => g.allowed) };
};

// ---- 空档：工作时间里没人在班的时段（按小时请假那段不算在班）；只算 today 起的将来 ----
function gapsFor(slots, timeOff, dates) {
  const out = [];
  for (const date of dates) {
    if (date < ctl.today) continue;
    const covered = [];
    for (const s of slots.filter((x) => x.date === date && x.employee_id != null)) {
      const offs = timeOff.filter((t) => t.employee_id === s.employee_id && t.date === date);
      if (offs.some((t) => t.start_time == null)) continue;
      let segs = [[mins(s.start_time), mins(s.end_time)]];
      for (const t of offs) {
        const a = mins(t.start_time);
        const b = mins(t.end_time);
        segs = segs.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [[x, a], [b, y]].filter(([p, q]) => q > p)));
      }
      covered.push(...segs);
    }
    covered.sort((p, q) => p[0] - q[0]);
    let cur = mins(WINDOW.start);
    const end = mins(WINDOW.end);
    const holes = [];
    for (const [a, b] of covered) {
      if (a > cur) holes.push([cur, Math.min(a, end)]);
      cur = Math.max(cur, b);
      if (cur >= end) break;
    }
    if (cur < end) holes.push([cur, end]);
    for (const [a, b] of holes.filter(([p, q]) => q > p)) {
      const leave = timeOff.find((t) => t.date === date && t.start_time != null && mins(t.start_time) < b && mins(t.end_time) > a);
      out.push({
        date,
        start_time: hm(a),
        end_time: hm(b),
        reason: leave
          ? { kind: "leave", employee_id: leave.employee_id, employee_name: NAMES[leave.employee_id], leave_kind_label: catLabel(leave.kind) }
          : { kind: "nobody", employee_id: null, employee_name: null, leave_kind_label: null },
        // 12-10 Allow gaps（后端 docs/interfaces/schedule-allow-gaps-2026-12-10.md §4）：规则里有 allow_gaps 时每段带 allowed。
        ...(hasAllowRules() ? { allowed: allowedOn(date) } : {}),
      });
    }
  }
  return out;
}

// ---- 规则：min_rest（相邻两天两班之间 < 12 h）、weekly_hours_alert（一周 > 50 h，扣掉按小时请假） ----
function violationsFor(slots, timeOff) {
  const out = [];
  for (const emp of Object.values(EMP)) {
    const mine = slots.filter((s) => s.employee_id === emp).sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time));
    for (let i = 1; i < mine.length; i++) {
      const p = mine[i - 1];
      const n = mine[i];
      if (addDays(p.date, 1) !== n.date) continue;
      const rest = (24 * 60 - mins(p.end_time) + mins(n.start_time)) / 60;
      if (rest < MIN_REST_H)
        out.push({
          rule: "min_rest",
          rule_id: 1,
          blocking: true,
          employee_id: emp,
          employee_name: NAMES[emp],
          dates: [p.date, n.date],
          slot_ids: [p.id, n.id],
          message: `${NAMES[emp]}: ${rest} h rest between ${dayLabel(p.date)} ${typeLabel(p.shift_type)} and ${dayLabel(n.date)} ${typeLabel(n.shift_type)} (needs ${MIN_REST_H}).`,
        });
    }
    const byWeek = {};
    for (const s of mine) {
      let m = mins(s.end_time) - mins(s.start_time);
      for (const t of timeOff.filter((x) => x.employee_id === emp && x.date === s.date && x.start_time != null))
        m -= Math.max(0, Math.min(mins(s.end_time), mins(t.end_time)) - Math.max(mins(s.start_time), mins(t.start_time)));
      const w = weekOf(s.date);
      (byWeek[w] = byWeek[w] || { m: 0, ids: [], dates: [] }).m += m;
      byWeek[w].ids.push(s.id);
      byWeek[w].dates.push(s.date);
    }
    for (const [w, v] of Object.entries(byWeek))
      if (v.m / 60 > WEEKLY_ALERT_H)
        out.push({
          rule: "weekly_hours_alert",
          rule_id: 2,
          blocking: false,
          week: w,
          employee_id: emp,
          employee_name: NAMES[emp],
          dates: [...new Set(v.dates)],
          slot_ids: v.ids,
          message: `${NAMES[emp]}: ${v.m / 60} h in the week of ${dayLabel(w)} (alert above ${WEEKLY_ALERT_H}).`,
        });
  }
  return out;
}
// 后端 c336d008 CR-5（schedule_rule_check._key / new_blocking）：按周的规则（带 week）身份 = (rule, rule_id, employee_id, week)，
// 同人同周本来就超了，只有 dates 数变多才算新；其余规则身份带 dates。
const vKey = (v) => (v.week ? `${v.rule}|${v.rule_id}|${v.employee_id}|w${v.week}` : `${v.rule}|${v.employee_id}|${v.dates.join(",")}`);
function newBlocking(before, after) {
  const old = new Map(before.map((v) => [vKey(v), v]));
  return after.filter((v) => v.blocking && (!old.has(vKey(v)) || (v.week && v.dates.length > old.get(vKey(v)).dates.length)));
}

function rangeDates(from, weeks) {
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(from, i));
}

// G435（后端 list_employees schedule.py:743-748）：ctl.g435Unlinked 设了 ⇒ 名单带 account_linked（这些 id = false）；
// ctl.g435Emails = {id: email} 只改名单 GET 回的邮箱（造「同邮箱另一行已绑」）。
function g435Emp(e) {
  if (!ctl.g435Unlinked) return e;
  return { ...e, email: (ctl.g435Emails || {})[e.id] ?? e.email, account_linked: !ctl.g435Unlinked.includes(e.id) };
}

function canSee() {
  return ctl.viewer !== "none";
}
const canEdit = () => ctl.viewer === "editor";

function rangeBody(from, weeks) {
  const dates = rangeDates(from, weeks);
  const last = dates[dates.length - 1];
  const inRange = (d) => d >= from && d <= last;
  const around = (d) => d >= addDays(from, -1) && d <= addDays(last, 1);
  const wkList = Array.from({ length: weeks }, (_, i) => addDays(from, 7 * i));
  return {
    from,
    weeks,
    can_edit: canEdit(),
    can_publish: canEdit() && !!ctl.canPublish,
    can_manage_leave_types: !!ctl.canManageLeaveTypes,
    weeks_info: wkList.map((w) => ({
      week_start: w,
      status: weekStatus(w),
      version: state.weeks[w]?.version ?? null,
      published_with_gaps: false,
      // 后端 51f92354（契约 hr-schedule-range-fields-2026-12-03）：发布时间；改了还没 Publish again。没发布 / 没 edit 恒 false。
      published_at: weekStatus(w) === "published" ? (ctl.publishedAt || null) : null,
      has_unsent_changes: weekStatus(w) === "published" && canEdit() && ctl.unsent === true,
    })),
    // 后端 hr-schedule-range-fields（51f92354）：ctl.empFlags[id] = { email, is_test, counts_for_coverage } 原样并进去（不给就照旧只有三个键）。
    employees: empOrder.map((id) => ({ id, name: NAMES[id], is_active: true, ...((ctl.empFlags || {})[id] || {}) })),
    // G435 尾巴（后端 490c2910）：每个班都带 employee_inactive（来源同 /week 的 _inactive_employee_ids；没排人的班 false）。
    slots: state.slots
      .filter((s) => inRange(s.date))
      .map((s) => ({ ...s, employee_inactive: s.employee_id != null && (ctl.inactiveSlotEmps || []).includes(s.employee_id) })),
    time_off: state.time_off.filter((t) => inRange(t.date)).map(timeOffOut),
    // 过去的问题不提醒（2026-11-27）：ctl.extraViolations / extraGaps 原样加进去（模拟后端还没滤过去的时候）。
    gaps: [...gapsFor(state.slots, state.time_off, dates), ...(ctl.extraGaps || [])],
    violations: [...violationsFor(state.slots.filter((s) => around(s.date)), state.time_off).filter((v) => v.dates.some(inRange)), ...(ctl.extraViolations || [])],
    leave_requests: state.leave_requests
      .filter((r) => r.status === "pending")
      // 只能批假的人（approver）：只回自己能批的那条（Nadia 的）。can_decide 给页面判断按钮。
      .filter((r) => ctl.viewer !== "approver" || r.employee_id === EMP.N)
      .map((r) => ({ ...r, kind_label: catLabel(r.kind), can_decide: ctl.viewer !== "hrview" && !(ctl.cannotDecide || []).includes(r.id), shifts: shiftsOf(r), would_gap: r.start_time ? wouldGap(r, r.date_from, r.start_time, r.end_time) : null }))
      // 过去的请求不列（2026-11-27 P1 A）：ctl.extraLeave / extraChange 原样加进去（模拟后端还没滤过去的）。
      .concat((ctl.extraLeave || []).map((x) => leaveReq(...x))),
    change_requests: canEdit()
      ? changeRequestsOut(wkList).concat((ctl.extraChange || []).length ? [{ week_start: "2026-11-15", sent_at: null, deadline: null, past_deadline: false, empty_draft: false, people: [], requests: ctl.extraChange }] : [])
      : [],
  };
}

// would_gap（后端 86 _new_gaps）：这条假批了以后多出来的空档 = 批后的空档里、批前没有的那几段。不写库；没建的周 ⇒ []；整天 ⇒ []。
function wouldGap(r, date, st, en) {
  if (!st || !en) return [];
  if (!state.weeks[weekOf(date)]) return [];
  const before = gapsFor(state.slots, state.time_off, [date]);
  const off = state.time_off
    .filter((t) => !(t.employee_id === r.employee_id && t.date === date))
    .concat([{ id: -1, employee_id: r.employee_id, date, kind: r.kind, start_time: st, end_time: en, note: null }]);
  return gapsFor(state.slots, off, [date]).filter((g) => !before.some((b) => b.start_time <= g.start_time && b.end_time >= g.end_time));
}

function shiftsOf(r) {
  return state.slots
    .filter((s) => s.employee_id === r.employee_id && s.date >= r.date_from && s.date <= r.date_to)
    .map((s) => ({ slot_id: s.id, date: s.date, shift_type: s.shift_type, label: typeLabel(s.shift_type), start_time: `${s.start_time}:00`, end_time: `${s.end_time}:00` }));
}

// ---- HTTP ----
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
    req.on("end", () => {
      try {
        resolve(d ? JSON.parse(d) : null);
      } catch {
        resolve(undefined);
      }
    });
  });
}
// FastAPI 的 HTTPException(dict) 形状：{detail: {detail, code, …}}，同现有 sch-mock 的 coverage_gap。
const conflict = (res, detail, code, extra) => send(res, 409, { detail: { detail, code, ...extra } });

reset();

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    const method = req.method;
    if (p === "/__ctl" && method === "POST") {
      const b = (await readBody(req)) || {};
      if (b.reset) reset();
      // G411（94）：自己那份状态。
      if (b.reset) g411Reset();
      if (b.g411) Object.assign(g411, b.g411);
      // 56 Responses 卡：往请求表里加几条（带 week_start），GET range / confirmations / approve 都按它走。
      if (Array.isArray(b.seedChange)) state.change_requests.push(...b.seedChange);
      // 2026-12-20 Veronica 那条：员工在页面打开之后撤回（页面上还是 pending，批 / 驳回 ⇒ 409 already_decided）。
      if (Array.isArray(b.withdrawLeave))
        for (const r of state.leave_requests) if (b.withdrawLeave.includes(r.id)) r.status = "withdrawn";
      for (const k of ["viewer", "canPublish", "canManageLeaveTypes", "weekStatus", "fail", "today", "selfEmp", "extraViolations", "extraGaps", "extraLeave", "extraChange", "cannotDecide", "lockMode", "superAdmin", "takenWeeks", "busyWeeks", "lockedAtSave", "renewTokens", "rules", "confirmMeta", "ruleViolationAtSave", "meName", "unsent", "forceStale", "people", "pending", "noDefaultOpen", "publishedAt", "empFlags", "logGets", "carry", "carryFail", "hol", "approveGaps", "history", "g435Unlinked", "g435Emails", "inactiveSlotEmps"]) if (k in b) ctl[k] = b[k];
      if (b.reset) ackSeen.length = 0;
      return send(res, 200, { ok: true, ctl });
    }
    if (p === "/__log") return send(res, 200, log);
    // G411（d9）：组打开时记下的 GET（path + query）。
    if (p === "/__g411reads") return send(res, 200, g411.reads);
    const body = method === "GET" ? null : await readBody(req);
    if (method !== "GET") log.push({ op: p.split("/").slice(3).join("/"), method, path: p, body, query: url.search });
    for (const [pat, status] of Object.entries(ctl.fail || {})) {
      const [m, re] = pat.split(" ");
      if (m === method && new RegExp(re).test(p)) return send(res, status, { detail: "ZZ Test: the server had a problem." });
    }
    if (body === undefined) return send(res, 422, { detail: [{ type: "json_invalid", loc: ["body"], msg: "JSON decode error" }] });

    // ── G429（39）：公司假日 + 调休。打开：POST /__ctl {hol: {doc, days, balance: {<员工 id>: {...}}, request}}；不给 hol = 老后端（404）。
    //   契约 docs/interfaces/holiday-comp-2026-12-09.md（后端 fb，task/holiday-comp）。
    if (ctl.hol) {
      const H = ctl.hol;
      if (p === "/api/settings/schedule/holidays" && method === "GET")
        return send(res, 200, { ...H.doc, effective_comp_leave_kind: H.doc.comp_leave_kind ?? "holidy", dates: H.dates || {} });
      if (p === "/api/settings/schedule/holidays" && method === "PUT") {
        if (!ctl.canManageLeaveTypes) return send(res, 403, { detail: "You don't have permission to change company holidays." });
        if (H.failPut) return send(res, 400, { detail: H.failPut });
        const b = body || {};
        H.doc = { ...H.doc, ...b, count_from: b.count_from ?? (b.sections?.length ? "2026-11-25" : null) };
        // 后端算日子；mock 只把临时加的那天补进它那一年（够页面看）。
        for (const h of H.doc.holidays || []) {
          if (h.kind !== "date") continue;
          const y = h.date.slice(0, 4);
          H.dates = H.dates || {};
          H.dates[y] = H.dates[y] || [];
          if (!H.dates[y].some((d) => d.name === h.name)) H.dates[y].push({ date: h.date, name: h.name, actual_date: h.date });
        }
        return send(res, 200, { ...H.doc, effective_comp_leave_kind: H.doc.comp_leave_kind ?? "holidy", dates: H.dates || {} });
      }
      const hc = /^\/api\/schedule\/holiday-comp\/(\d+)$/.exec(p);
      if (hc && method === "GET")
        return send(res, 200, (H.balance || {})[hc[1]] ?? { eligible: false, comp_leave_kind: null, earned: 0, used: 0, pending: 0, available: 0, earned_items: [] });
      if (p === "/api/schedule/leave-categories" && method === "GET") {
        const cats = [...state.categories, { key: "holidy", label: "Holidy", sort_order: 9, is_active: true }];
        return send(res, 200, { categories: cats });
      }
    }

    // ── G411（94 这一段）：两组分开的设置 / 规则 / 员工，改组名，员工换组 409 has_future_shifts。
    //   打开：POST /__ctl {g411: {on: true, futureShifts: {<员工 id>: [{week_start, dates}]}}}；{reset: true} 清回原样。
    //   组列表放在 g411.sections（d9 那段 GET /api/schedule/sections 读它），PUT sections/{key} 改这里的 label。
    if (g411.on) {
      const sec = url.searchParams.get("section") || "reservation_team";
      const secOf = (id) => g411.sectionOf[id] || "reservation_team";
      const secM = /^\/api\/schedule\/sections\/([a-z_]+)$/.exec(p);
      if (secM && method === "PUT") {
        const s = g411.sections.find((x) => x.key === secM[1]);
        if (!s) return send(res, 404, { detail: "Section not found." });
        const label = String(body?.label || "").trim();
        if (!label) return send(res, 400, { detail: "label cannot be blank." });
        s.label = label;
        // 契约 §2（8f schedule-sections-2026-12-04）：回 {"section": {key, label, sort_order}}。
        return send(res, 200, { section: s });
      }
      if (p === "/api/schedule/employees" && method === "GET") {
        const all = [...Object.values(EMP).map((id) => ({ id, name: NAMES[id] })), ...g411.added];
        return send(res, 200, { employees: all.filter((e) => secOf(e.id) === sec).map((e, i) => g435Emp({ id: e.id, name: e.name, email: e.email ?? `zztest${e.id}@example.com`, is_active: true, sort_order: i + 1, section: secOf(e.id) })) });
      }
      if (p === "/api/schedule/employees" && method === "POST") {
        const e = { id: 900 + g411.added.length, name: String(body?.name || "").trim(), email: String(body?.email || "").trim() };
        if (!e.name) return send(res, 400, { detail: "Name is required." });
        g411.added.push(e);
        g411.sectionOf[e.id] = sec;
        return send(res, 200, { ...e, is_active: true, sort_order: 99, section: sec });
      }
      const empM = /^\/api\/schedule\/employees\/(\d+)$/.exec(p);
      if (empM && method === "PUT") {
        const id = Number(empM[1]);
        const name = NAMES[id] ?? g411.added.find((e) => e.id === id)?.name;
        if (!name) return send(res, 404, { detail: "Employee not found." });
        if (body?.section !== undefined && body.section !== secOf(id)) {
          const from = g411.sections.find((x) => x.key === secOf(id));
          const to = g411.sections.find((x) => x.key === body.section);
          if (!to) return send(res, 400, { detail: "Unknown section." });
          const weeks = (g411.futureShifts || {})[id];
          if (weeks && weeks.length)
            return send(res, 409, {
              detail: `Can't move ${name} to ${to.label} yet. ${name} still has shifts in ${from.label} from this week on. Delete them or give them to someone else, then try again.`,
              code: "has_future_shifts", employee: { id, name }, from_section: { key: from.key, label: from.label }, to_section: { key: to.key, label: to.label }, weeks,
            });
          g411.sectionOf[id] = body.section;
        }
        return send(res, 200, { id, name: body?.name ?? name, email: body?.email ?? `zztest${id}@example.com`, is_active: body?.is_active ?? true, section: secOf(id) });
      }
      if (sec === "admin_office") {
        const A = g411.admin;
        const payload = () => ({
          work_window: { start_time: A.days[0].start_time, end_time: A.days[0].end_time },
          work_hours: { same_every_day: A.same, days: A.days.map((d, weekday) => ({ weekday, ...d })) },
          shift_types: A.shift_types,
        });
        if (p === "/api/settings/schedule" && method === "GET") return send(res, 200, payload());
        if (p === "/api/schedule/rules" && method === "GET") return send(res, 200, A.rules);
        if (p === "/api/schedule/rules" && method === "PUT") {
          A.rules = { version: 1, rules: body?.rules || [], updated_at: "2026-12-04T10:00:00", updated_by: 1 };
          return send(res, 200, A.rules);
        }
        if (p === "/api/settings/schedule/work-hours" && method === "PUT") {
          A.days = [...body.days].sort((x, y) => x.weekday - y.weekday).map((d) => ({ start_time: d.start_time ?? "09:00", end_time: d.end_time ?? "17:00", off: !!d.off }));
          A.same = !!body.same_every_day;
          return send(res, 200, payload().work_hours);
        }
        if (p === "/api/settings/schedule/shift-types" && method === "POST") {
          // 契约 §3：Admin 组新建 key 自动加 s2_。
          const raw = String(body.key).toLowerCase();
          const t = { key: raw.startsWith("s2_") ? raw : `s2_${raw}`.slice(0, 20), label: body.label, sort_order: body.sort_order ?? A.shift_types.length + 1, is_active: true, default_start_time: body.default_start_time ?? null, default_end_time: body.default_end_time ?? null, color: body.color ?? "grey" };
          A.shift_types.push(t);
          return send(res, 200, t);
        }
        // 改 / 停用 Admin 组的班次类型：只认后端回的 key（s2_…），送没前缀的 key ⇒ 404（同后端）。
        const stM = /^\/api\/settings\/schedule\/shift-types\/([a-z0-9_]+)$/.exec(p);
        if (stM && method === "PUT") {
          const t = A.shift_types.find((x) => x.key === stM[1]);
          if (!t) return send(res, 404, { detail: `Shift type "${stM[1]}" does not exist.` });
          for (const k of ["label", "sort_order", "is_active", "default_start_time", "default_end_time", "color"]) if (body?.[k] !== undefined) t[k] = body[k];
          return send(res, 200, t);
        }
      }
    }

    // ── G411（d9 这一段）：组列表、range 按 ?section= 分、section=all 每人 / 每条请求带 section。
    //   g411.mySection = GET sections 回的 my_section；g411.sectionOf[员工 id] = 那人在哪组（94 那段换组也改它）。
    //   g411.reads 记 GET 的 path + query（测「读接口带 section」）；写请求的 query 记在 /__log 的 query 里。
    if (g411.on) {
      if (method === "GET") g411.reads.push(p + url.search);
      if (p === "/api/schedule/sections" && method === "GET")
        return send(res, 200, { sections: g411.sections, my_section: g411.mySection ?? null });
      if (p === "/api/schedule/range" && method === "GET" && canSee()) {
        const from = url.searchParams.get("from") || "";
        const weeks = Number(url.searchParams.get("weeks") || 4);
        const want = url.searchParams.get("section") || "reservation_team";
        const secOf = (id) => g411.sectionOf[id] || "reservation_team";
        const b = rangeBody(from, weeks);
        const extra = g411.added.map((e) => ({ id: e.id, name: e.name, is_active: true }));
        const emps = [...b.employees, ...extra].map((e) => ({ ...e, section: secOf(e.id) }));
        if (want === "all")
          return send(res, 200, {
            ...b,
            weeks_info: g411.sections.flatMap((s) => b.weeks_info.map((w) => ({ ...w, section: s.key }))),
            employees: emps,
            leave_requests: b.leave_requests.map((r) => ({ ...r, section: secOf(r.employee_id) })),
            change_requests: b.change_requests
              .map((c) => ({ ...c, section: "reservation_team" }))
              .concat((g411.adminChange || []).length ? [{ week_start: from, section: "admin_office", sent_at: null, deadline: null, past_deadline: false, empty_draft: false, people: [], requests: g411.adminChange }] : []),
          });
        const mineIds = new Set(emps.filter((e) => e.section === want).map((e) => e.id));
        const mineOnly = (x) => x.employee_id == null ? want === "reservation_team" : mineIds.has(x.employee_id);
        // G429：用公司假日的组才有 holidays；调休申请带 comp_balance。
        const H = ctl.hol;
        const holOn = H && want !== "reservation_team" && (H.doc.sections || []).includes(want);
        const holReqs = holOn && H.request ? [{ ...H.request, comp_balance: (H.balance || {})[H.request.employee_id] }] : [];
        if (holOn) b.leave_requests = [...b.leave_requests, ...holReqs];
        return send(res, 200, {
          ...(holOn ? { holidays: H.days || [] } : H ? { holidays: [] } : {}),
          ...b,
          employees: emps.filter((e) => mineIds.has(e.id)),
          slots: b.slots.filter(mineOnly),
          time_off: b.time_off.filter(mineOnly),
          gaps: want === "reservation_team" ? b.gaps : [],
          violations: want === "reservation_team" ? b.violations : [],
          leave_requests: b.leave_requests.filter(mineOnly),
          change_requests: want === "reservation_team" ? b.change_requests : [],
        });
      }
    }

    // 2.1 总览
    if (p === "/api/schedule/range" && method === "GET") {
      if (!canSee()) return send(res, 403, { detail: "You don't have access to the schedule overview." });
      const from = url.searchParams.get("from") || "";
      const weeks = Number(url.searchParams.get("weeks") || 4);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || weekday(from) !== 0) return send(res, 400, { detail: 'from must be a Sunday ("YYYY-MM-DD").' });
      if (!Number.isInteger(weeks) || weeks < 1 || weeks > 8) return send(res, 400, { detail: "weeks must be a number from 1 to 8." });
      return send(res, 200, rangeBody(from, weeks));
    }

    // 对照表 20：员工排序（后端 schedule.py reorder_employees：全部在用的人、新顺序）。
    if (p === "/api/schedule/employees/order" && method === "PUT") {
      if (!canEdit()) return send(res, 403, { detail: "You don't have permission to edit the schedule." });
      const ids = body && body.employee_ids;
      if (!Array.isArray(ids) || ids.length !== empOrder.length || !empOrder.every((id) => ids.includes(id)))
        return send(res, 400, { detail: "Send every active employee once, in the new order." });
      empOrder = ids.slice();
      return send(res, 200, { employees: empOrder.map((id, i) => ({ id, name: NAMES[id], is_active: true, sort_order: i + 1 })) });
    }

    // 2.2 跨周一次保存
    if (p === "/api/schedule/range/changes" && method === "POST") {
      if (!canEdit()) return send(res, 403, { detail: "You don't have permission to edit the schedule." });
      if (!body || typeof body !== "object" || Array.isArray(body)) return send(res, 400, { detail: "The body must be a JSON object." });
      // G398：ctl.ruleViolationAtSave = 这次存一律 409 rule_violation（测自动排「规则不过 ⇒ 红字、不存」）。
      if (ctl.ruleViolationAtSave)
        return conflict(res, "This change breaks a schedule rule, so it wasn't saved.", "rule_violation", {
          violations: [{ rule_id: 1, blocking: true, message: "ZZ Test: rule problem.", dates: [], slot_ids: [] }],
        });
      const weeks = body.weeks;
      const ops = body.ops;
      if (!Array.isArray(weeks) || !weeks.length || weeks.length > 8) return send(res, 400, { detail: "weeks must list 1 to 8 weeks." });
      if (!Array.isArray(ops) || !ops.length) return send(res, 400, { detail: "ops must be a non-empty list." });
      // 被 Super Admin 接手的周：旧 token 整批都不存（后端 lock-takeover §3）。
      if (weeks.some((w) => (ctl.takenWeeks || []).includes(w.week_start) && w.lock_token === `lock-${w.week_start}`))
        return conflict(res, "Annie took over editing at 3:30 PM. Your changes that weren't saved were not kept.", "lock_taken_over");
      // 周锁加固：列出的每一周都要占着（只改假的周也算）。别人占着 ⇒ 409 locked（套两层）；没带 token ⇒ 照「没占」处理（mock 记下，测试用来查）。
      for (const w of weeks)
        if ((ctl.lockedAtSave || []).includes(w.week_start))
          return conflict(res, "ZZ Test Sam is editing this week (since 3:05 PM). You can look, but you cannot change it until they save or leave.", "locked");
      const wkSet = new Set(weeks.map((w) => w.week_start));
      // time_off_delete 的那条假要在列出的周里（后端 400「Change n is on a week that isn't in this save.」）。
      for (let i = 0; i < ops.length; i++)
        if (ops[i].op === "time_off_delete") {
          const row = state.time_off.find((t) => t.id === ops[i].id);
          if (row && !wkSet.has(weekOf(row.date))) return send(res, 400, { detail: `Change ${i + 1} is on a week that isn't in this save.` });
        }
      const work = state.slots.map((s) => ({ ...s }));
      const off = state.time_off.map((t) => ({ ...t }));
      const refs = {};
      const createdByWeek = {};
      const appliedByWeek = {};
      const offRows = [];
      const find = (ref) => work.find((s) => s.id === (typeof ref === "string" ? refs[ref] : ref));
      // 后端 d9a78076 的顺序（apply_range_changes）：先所有 time_off_delete，再班的 op（按周、周内照原顺序），最后所有 time_off_set；
      // 全部做完再整体查一次空档和规则。「Change i」的 i 是原来 ops 里的位置。
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        if (op.op === "time_off_delete") continue;
        if (op.op === "time_off_set" || op.op === "create") {
          if (op.date && !wkSet.has(weekOf(op.date))) return send(res, 400, { detail: `Change ${i} is on a week that isn't in this save.` });
        } else if (typeof op.slot === "number") {
          const s0 = state.slots.find((s) => s.id === op.slot);
          if (s0 && !wkSet.has(weekOf(s0.date))) return send(res, 400, { detail: `Change ${i} is on a week that isn't in this save.` });
        }
      }
      // 版本 / 锁在「周对不对」之后查（后端：先整理 ops 分到各周，apply_week_changes 里才查 stale）。
      // 后端 86（11-26）：只有带「班的 op」的周才查锁和版本；base_version 要非空字符串（服务层 schedule.py:1553，否则 400，原话未核）。
      const slotWeeks = new Set();
      for (const op of ops) {
        if (op.op === "time_off_set" || op.op === "time_off_delete") continue;
        if (op.op === "create") slotWeeks.add(weekOf(op.date));
        else { const s0 = state.slots.find((x) => x.id === op.slot); if (s0) slotWeeks.add(weekOf(s0.date)); }
      }
      for (const w of weeks) {
        if (!slotWeeks.has(w.week_start)) continue;
        if (typeof w.base_version !== "string" || !w.base_version) return send(res, 400, { detail: "base_version must be a non-empty string." });
        const cur = state.weeks[w.week_start];
        // 后端：没建过的周带班的 op → 404（range/changes 不建周，要先 GET weeks/{w}）。
        if (!cur) return send(res, 404, { detail: "This week doesn't exist yet. Reload the page." });
        // B 组：ctl.forceStale ⇒ 当成别人刚改过这一周（409 stale）。
        if (w.base_version !== cur.version || ctl.forceStale)
          return conflict(res, "Someone else changed this week. Reload to see the latest.", "stale", { week_start: w.week_start, version: cur.version });
      }
      const idx = ops.map((op, i) => [i, op]);
      const ordered = [
        ...idx.filter(([, op]) => op.op === "time_off_delete"),
        ...idx
          .filter(([, op]) => op.op !== "time_off_delete" && op.op !== "time_off_set")
          .map(([i, op]) => [i, op, weekOf(op.date || state.slots.find((s) => s.id === op.slot)?.date || find(op.slot)?.date || "")])
          .sort((a, b) => a[2].localeCompare(b[2]) || a[0] - b[0])
          .map(([i, op]) => [i, op]),
        ...idx.filter(([, op]) => op.op === "time_off_set"),
      ];
      for (const [i, op] of ordered) {
        // A 组 15：备注里有 ZZBAD ⇒ 400 带 op_index（同后端 schedule.py:1493 DetailError，op_index = 整批第几条）。
        if (op.op === "note" && String(op.note || "").includes("ZZBAD")) return send(res, 400, { detail: `Change ${i + 1}: ZZ bad note.`, op_index: i });
        if (op.op === "time_off_delete") {
          if (typeof op.id !== "number") return send(res, 400, { detail: `Change ${i}: id must be a number.` });
          const k = off.findIndex((t) => t.id === op.id);
          if (k < 0) return send(res, 404, { detail: "Time off not found." });
          off.splice(k, 1);
          continue;
        }
        if (op.op === "time_off_set") {
          const bad = (m) => send(res, 400, { detail: `Change ${i}: ${m}` });
          if (!state.categories.some((c) => c.key === op.kind && c.is_active)) return bad("Pick a leave type.");
          if ((op.start_time == null) !== (op.end_time == null)) return bad("Give both a start and an end time, or neither for the whole day.");
          if (op.start_time != null && (!isHalfHour(op.start_time) || !isHalfHour(op.end_time))) return bad('Times must be on the half hour ("HH:MM").');
          if (op.start_time != null && op.end_time <= op.start_time) return bad("The end time must be after the start time.");
          const ex = off.find((t) => t.employee_id === op.employee_id && t.date === op.date);
          const row = { employee_id: op.employee_id, date: op.date, kind: op.kind, start_time: op.start_time ?? null, end_time: op.end_time ?? null, note: op.note ?? null };
          if (ex) Object.assign(ex, row);
          else off.push({ id: nextId++, ...row });
          offRows.push(ex || off[off.length - 1]);
          continue;
        }
        const wk = weekOf(op.date || find(op.slot)?.date || "");
        appliedByWeek[wk] = (appliedByWeek[wk] || 0) + 1;
        if (op.op === "create") {
          if (!TYPES[op.shift_type]) return send(res, 400, { detail: "Unknown shift type." });
          const s = { id: nextId++, date: op.date, shift_type: op.shift_type, start_time: op.start_time, end_time: op.end_time, employee_id: op.employee_id ?? null, note: op.note ?? null, updated_by: 1, updated_at: new Date().toISOString() };
          work.push(s);
          if (op.ref) refs[op.ref] = (createdByWeek[wk] = createdByWeek[wk] || {})[op.ref] = s.id;
        } else {
          const s = find(op.slot);
          if (!s) return send(res, 400, { detail: `Change ${i}: that shift no longer exists.` });
          if (op.op === "assign") s.employee_id = op.employee_id ?? null;
          else if (op.op === "time") Object.assign(s, { start_time: op.start_time, end_time: op.end_time });
          else if (op.op === "note") s.note = op.note ?? null;
          else if (op.op === "delete") work.splice(work.indexOf(s), 1);
          else return send(res, 400, { detail: `Change ${i}: unknown change.` });
        }
      }
      // 同一天既有班又有整天假 ⇒ 400（同 PUT /api/schedule/time-off 那句）
      for (const t of off.filter((x) => x.start_time == null)) {
        if (work.some((s) => s.employee_id === t.employee_id && s.date === t.date))
          return send(res, 400, { detail: `${NAMES[t.employee_id]} has a shift on ${t.date}. Move the shift before adding a whole day off.` });
      }
      const dates = [...wkSet].flatMap((w) => rangeDates(w, 1));
      const beforeGaps = gapsFor(state.slots, state.time_off, dates);
      const afterGaps = gapsFor(work, off, dates);
      const freshGaps = afterGaps.filter((g) => weekStatus(weekOf(g.date)) === "published" && !beforeGaps.some((b) => b.date === g.date && b.start_time <= g.start_time && g.end_time <= b.end_time));
      if (freshGaps.length) {
        // 12-10 Allow gaps：全在 Allow gaps 的日子里 + ack_gaps=true ⇒ 放行；不然 409 带 acknowledgeable。
        const g = gapRefusal(freshGaps);
        if (g.acknowledgeable && url.searchParams.get("ack_gaps") === "true") ackSeen.push({ path: p, section: url.searchParams.get("section") });
        else
          return conflict(
            res,
            g.acknowledgeable ? "This change leaves a gap in coverage. Press Got it to save it anyway." : "This change would leave a gap in coverage, so it wasn't saved.",
            "coverage_gap",
            hasAllowRules() ? g : { gaps: freshGaps },
          );
      }
      // 只拦「这次新造成的、blocking 的」（后端 schedule_rule_check.new_blocking）；weekly_hours_alert 等只列不拦。
      const afterV = violationsFor(work, off);
      const freshV = newBlocking(violationsFor(state.slots, state.time_off), afterV);
      if (freshV.length) return conflict(res, "This change breaks a schedule rule, so it wasn't saved.", "rule_violation", { violations: freshV });
      state.slots = work;
      state.time_off = off;
      // 回包（后端 d9a78076）：{weeks: {week_start: 同整周 Save 的回包}, time_off: [这次 set 的假], violations}。
      // weeks 只有这次有班的 op 的周；整周 Save 的回包同 sch-mock：{week, created, applied, notified, lock_token}。
      const weeksOut = {};
      for (const w of Object.keys(appliedByWeek).sort()) {
        if (state.weeks[w]) state.weeks[w].version = bumpVer();
        const lock = weeks.find((x) => x.week_start === w)?.lock_token ?? null;
        weeksOut[w] = {
          week: { week_start: w, status: weekStatus(w), version: state.weeks[w]?.version ?? null, slots: state.slots.filter((s) => weekOf(s.date) === w) },
          created: createdByWeek[w] || {},
          applied: appliedByWeek[w],
          notified: [],
          lock_token: lock,
        };
      }
      const lockTokens = Object.fromEntries(weeks.map((w) => [w.week_start, ctl.renewTokens ? `renewed-${w.week_start}` : (w.lock_token ?? `lock-${w.week_start}`)]));
      return send(res, 200, { weeks: weeksOut, lock_tokens: lockTokens, time_off: offRows.map(timeOffOut), violations: afterV });
    }

    // 2.3 请假类别
    if (p === "/api/schedule/leave-categories") {
      if (method === "GET") {
        const active = url.searchParams.get("active") === "1";
        return send(res, 200, { categories: [...state.categories].filter((c) => !active || c.is_active).sort((a, b) => a.sort_order - b.sort_order) });
      }
      if (method === "POST") {
        if (!ctl.canManageLeaveTypes) return send(res, 403, { detail: "You don't have permission to change leave types." });
        const label = String((body && body.label) || "").trim();
        if (!label) return send(res, 400, { detail: "Name the leave type." });
        if (label.length > 30) return send(res, 400, { detail: "Leave type name must be at most 30 characters." });
        if (state.categories.some((c) => c.label.toLowerCase() === label.toLowerCase())) return send(res, 400, { detail: `There is already a leave type called "${label}".` });
        const key = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || `type_${nextId++}`;
        const category = { key, label, sort_order: state.categories.length + 1, is_active: true };
        state.categories.push(category);
        return send(res, 201, { category });
      }
    }
    const cm = /^\/api\/schedule\/leave-categories\/([^/]+)$/.exec(p);
    if (cm && method === "PUT") {
      if (!ctl.canManageLeaveTypes) return send(res, 403, { detail: "You don't have permission to change leave types." });
      const c = state.categories.find((x) => x.key === decodeURIComponent(cm[1]));
      if (!c) return send(res, 404, { detail: "Leave type not found." });
      const b = body || {};
      if ("label" in b) {
        const label = String(b.label || "").trim();
        if (!label) return send(res, 400, { detail: "Name the leave type." });
        if (label.length > 30) return send(res, 400, { detail: "Leave type name must be at most 30 characters." });
        if (state.categories.some((x) => x !== c && x.label.toLowerCase() === label.toLowerCase())) return send(res, 400, { detail: `There is already a leave type called "${label}".` });
        c.label = label;
      }
      if ("is_active" in b) {
        if (typeof b.is_active !== "boolean") return send(res, 400, { detail: "is_active must be true or false." });
        c.is_active = b.is_active;
      }
      if ("sort_order" in b) {
        if (typeof b.sort_order !== "number") return send(res, 400, { detail: "sort_order must be a number." });
        c.sort_order = b.sort_order;
      }
      return send(res, 200, { category: c });
    }

    // 2.4 改一条已有的假
    const tm = /^\/api\/schedule\/time-off\/(\d+)$/.exec(p);
    if (tm && method === "PUT") {
      if (!canEdit()) return send(res, 403, { detail: "You don't have permission to edit the schedule." });
      const t = state.time_off.find((x) => x.id === Number(tm[1]));
      if (!t) return send(res, 404, { detail: "Time off not found." });
      const b = body || {};
      const next = { ...t, ...("kind" in b ? { kind: b.kind } : {}), ...("start_time" in b ? { start_time: b.start_time } : {}), ...("end_time" in b ? { end_time: b.end_time } : {}), ...("note" in b ? { note: b.note } : {}) };
      if (next.start_time == null && state.slots.some((s) => s.employee_id === t.employee_id && s.date === t.date))
        return send(res, 400, { detail: `${NAMES[t.employee_id]} has a shift on ${t.date}. Move the shift before adding a whole day off.` });
      Object.assign(t, next);
      return send(res, 200, { time_off: timeOffOut(t) });
    }

    // GET leave-requests?status=pending（后端 leave_requests.queue；2026-12-20 leave-prominent：总览页白卡片上方的待批请假大块读它）。
    //   条目 = range 的 leave_requests（同一个 queue()，不按日期范围滤），所有组都给、每条带 section；pending_count = 条数。
    //   ctl.queueMissing = 老后端（404 ⇒ 页面退回用 range 里这一组的）。只回 pending；decided 给空。
    if (p === "/api/schedule/leave-requests" && method === "GET") {
      if (ctl.queueMissing) return send(res, 404, { detail: "Not Found" });
      if (url.searchParams.get("status") !== "pending") return send(res, 200, { is_approver: ctl.viewer !== "none", pending_count: 0, requests: [] });
      if (ctl.viewer === "none" || ctl.viewer === "hrview") return send(res, 200, { is_approver: false, pending_count: 0, requests: [] });
      const secOf = (id) => (g411.on ? g411.sectionOf[id] || "reservation_team" : undefined);
      const list = rangeBody("2026-11-22", 1).leave_requests.map((r) => ({ ...r, ...(g411.on ? { section: secOf(r.employee_id) } : {}) }));
      const H = ctl.hol;
      if (g411.on && H && H.request && (H.doc.sections || []).includes(secOf(H.request.employee_id)))
        list.push({ ...H.request, section: secOf(H.request.employee_id), comp_balance: (H.balance || {})[H.request.employee_id] });
      return send(res, 200, { is_approver: true, pending_count: list.length, requests: list });
    }

    // GET leave-requests/{id}/would-gap?date=&start_time=&end_time=（后端 86）：权限同 approve；不能批 ⇒ 404、自己的 ⇒ 403；
    // 校验同 approve 的 adjust（一天、半点）；整天（两个时间都空）⇒ []；已处理 ⇒ 409 already_decided。
    const wgm = /^\/api\/schedule\/leave-requests\/(\d+)\/would-gap$/.exec(p);
    if (wgm && method === "GET") {
      if (ctl.viewer === "none") return send(res, 403, { detail: "You don't have permission: Schedule: View." });
      const r = state.leave_requests.find((x) => x.id === Number(wgm[1]));
      if (!r || (ctl.viewer === "approver" && r.employee_id !== EMP.N)) return send(res, 404, { detail: "Leave request not found." });
      if (ctl.selfEmp != null && r.employee_id === ctl.selfEmp) return send(res, 403, { detail: "You can't decide your own leave request." });
      if (r.status !== "pending") return conflict(res, "This request was already decided.", "already_decided", { request: r });
      const date = url.searchParams.get("date");
      const st = url.searchParams.get("start_time") || null;
      const en = url.searchParams.get("end_time") || null;
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { detail: 'date must be "YYYY-MM-DD".' });
      if (!st && !en) return send(res, 200, { would_gap: [] });
      if (!st || !en) return send(res, 400, { detail: "Give both a start and an end time, or neither for a whole day." });
      if (!isHalfHour(st) || !isHalfHour(en)) return send(res, 400, { detail: 'Times must be on the half hour ("HH:MM").' });
      if (en <= st) return send(res, 400, { detail: "The end time must be after the start time." });
      return send(res, 200, { would_gap: wouldGap(r, date, st, en) });
    }

    // 请假批 / 拒（approve 的 body 可选：adjust / shifts / cover / note，这里只做最简单的：note 长度、批了生成 time_off）
    const lm = /^\/api\/schedule\/leave-requests\/(\d+)\/(approve|reject)$/.exec(p);
    if (lm && method === "POST") {
      const r = state.leave_requests.find((x) => x.id === Number(lm[1]));
      if (!r) return send(res, 404, { detail: "Leave request not found." });
      if (ctl.viewer === "approver" && r.employee_id !== EMP.N) return send(res, 403, { detail: "You can't decide this leave request." });
      // 原话同后端 services/leave_requests.py _already()。
      if (r.status !== "pending")
        return conflict(res, r.status === "withdrawn" ? `${r.employee_name} already withdrew this request.` : `This request was already ${r.status} by ${r.decided_by_name || "someone else"}.`, "already_decided", { request: r });
      const note = body && body.note;
      if (note && String(note).length > 120) return send(res, 400, { detail: "Note must be at most 120 characters." });
      // 12-10 Allow gaps：ctl.approveGaps = [gap…] ⇒ 批这张假会留下这些空档（不在 ack 时 409 coverage_gap）。
      let acked = false;
      if (lm[2] === "approve" && ctl.approveGaps && ctl.approveGaps.length) {
        const g = gapRefusal(ctl.approveGaps);
        if (g.acknowledgeable && url.searchParams.get("ack_gaps") === "true") (acked = true), ackSeen.push({ path: p, body });
        else return conflict(res, g.acknowledgeable ? "This change leaves a gap in coverage. Press Got it to save it anyway." : "This change would leave a gap in coverage, so it wasn't saved.", "coverage_gap", g);
      }
      // approve 的 shifts / cover（后端 c336d008，e2 核）：slot 不在这条假上 / 给不在职的人 ⇒ 400；按天、那天有班没处理 ⇒ 400；
      // 已发布周按小时、没给 cover ⇒ 400。规则 / 空档这里不再查（总览 Save 那条路查）。
      const work = state.slots.map((x) => ({ ...x }));
      if (lm[2] === "approve") {
        const mine = work.filter((x) => x.employee_id === r.employee_id && x.date >= r.date_from && x.date <= r.date_to);
        const hourly = r.start_time != null;
        for (const sh of (body && body.shifts) || []) {
          const slot = mine.find((x) => x.id === sh.slot_id);
          if (!slot) return send(res, 400, { detail: "One of the shifts isn't on this leave. Reload and try again." });
          if (sh.action === "give") {
            if (!NAMES[sh.employee_id]) return send(res, 400, { detail: "Pick an active person to give the shift to." });
            slot.employee_id = sh.employee_id;
          } else if (sh.action === "delete") work.splice(work.indexOf(slot), 1);
          else return send(res, 400, { detail: 'action must be "give" or "delete".' });
        }
        if (!hourly) {
          const left = work.find((x) => x.employee_id === r.employee_id && x.date >= r.date_from && x.date <= r.date_to);
          if (left) return send(res, 400, { detail: `${NAMES[r.employee_id]} has a shift on ${left.date}. Choose what happens to it before approving.` });
        } else if (weekStatus(weekOf(r.date_from)) === "published") {
          const c = body && body.cover;
          // 后端 887c05：空档全在 Allow gaps 里、带了 ack_gaps ⇒ 不用 cover。
          if (!(acked && !c)) {
          if (!c || !NAMES[c.employee_id]) return send(res, 400, { detail: `Pick who covers ${r.start_time} – ${r.end_time} on ${dayLabel(r.date_from)}.` });
          const base = mine[0];
          work.push({ id: nextId++, date: r.date_from, shift_type: base ? base.shift_type : "mid", start_time: r.start_time, end_time: r.end_time, employee_id: c.employee_id, note: `Cover for ${NAMES[r.employee_id]}`, updated_by: 1, updated_at: new Date().toISOString() });
          }
        }
        state.slots = work;
      }
      r.status = lm[2] === "approve" ? "approved" : "rejected";
      r.decided_by = 1;
      r.decided_by_name = "ZZ Test Approver";
      r.decided_at = new Date().toISOString();
      r.decision_note = note || null;
      if (r.status === "approved") {
        for (let d = r.date_from; d <= r.date_to; d = addDays(d, 1)) {
          state.time_off = state.time_off.filter((t) => !(t.employee_id === r.employee_id && t.date === d));
          state.time_off.push({ id: nextId++, employee_id: r.employee_id, date: d, kind: r.kind, start_time: r.start_time, end_time: r.end_time, note: null });
        }
      }
      return send(res, 200, { request: { ...r, kind_label: catLabel(r.kind) } });
    }

    // 往来记录（Responses 卡里每人 History）：ctl.history 有这一周这个人才给，否则 404（同后端没上 / 没发布，页面不出 History）。
    const hm = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/employees\/(\d+)\/history$/.exec(p);
    if (hm && method === "GET") {
      const events = (ctl.history || {})[`${hm[1]}|${hm[2]}`];
      if (!events) return send(res, 404, { detail: "Not found" });
      return send(res, 200, { week_start: hm[1], employee_id: Number(hm[2]), name: "", events });
    }

    // 总览的 Responses 卡（对照表 56）：GET weeks/{w}/confirmations，跟 range 的 change_requests 同一份；没建的周 404。
    const cfm = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/confirmations$/.exec(p);
    if (cfm && method === "GET") {
      if (!canEdit()) return send(res, 403, { detail: "You don't have permission." });
      const one = changeRequestsOut([cfm[1]])[0];
      return one ? send(res, 200, one) : send(res, 404, { detail: "Not found" });
    }

    // 改班 / 换班请求批 / 拒（批改班要 schedule.edit）
    const am = /^\/api\/schedule\/confirmation-requests\/(\d+)\/(approve|decline)$/.exec(p);
    if (am && method === "POST") {
      if (!canEdit()) return send(res, 403, { detail: "You don't have permission to edit the schedule." });
      const k = state.change_requests.findIndex((x) => x.id === Number(am[1]));
      if (k < 0) return send(res, 404, { detail: "That request is no longer waiting." });
      // 12-10 Allow gaps：ctl.approveGaps ⇒ 批这条会留下这些空档。
      if (am[2] === "approve" && ctl.approveGaps && ctl.approveGaps.length) {
        const g = gapRefusal(ctl.approveGaps);
        if (g.acknowledgeable && url.searchParams.get("ack_gaps") === "true") ackSeen.push({ path: p });
        else return conflict(res, g.acknowledgeable ? "This change leaves a gap in coverage. Press Got it to save it anyway." : "This change would leave a gap in coverage, so it wasn't saved.", "coverage_gap", g);
      }
      const [r] = state.change_requests.splice(k, 1);
      if (am[2] === "approve" && r.kind === "swap") {
        const s = state.slots.find((x) => x.date === r.my_slot.date && x.shift_type === r.my_slot.shift_type && x.employee_id === r.from.employee_id);
        if (s) s.employee_id = r.peer.employee_id;
      }
      return send(res, 200, { ok: true, id: r.id, decision: am[2] });
    }

    // ── 页面外壳和总览挂的老功能（ab 11-26 补）：me / 勾、HR 名单、设置、编辑占用、Publish、Send to confirm、Rules ──
    // viewer：editor = supervisor（schedule.edit / publish、settings.hr.view、settings.schedule 照 ctl）；
    //         approver = Team lead（只有 schedule.view，没有 settings.hr.view）；hrview = 只有 settings.hr.view；none = 都没有。
    if (p === "/api/me" && method === "GET") {
      const ed = ctl.viewer === "editor";
      return send(res, 200, { id: 1, username: "zztest", display_name: ctl.meName || (ctl.viewer === "approver" ? "ZZ Test Mia" : "ZZ Test"), initials: "ZT", role: ed ? "supervisor" : "staff", is_admin: false, is_superadmin: !!ctl.superAdmin, is_supervisor: ed });
    }
    if (p === "/api/me/permissions" && method === "GET") {
      const codes = {
        editor: ["schedule.view", "schedule.edit", ...(ctl.canPublish ? ["schedule.publish"] : []), "settings.hr.view", "settings.hr.schedule.view", "settings.hr.record.view", ...(ctl.canManageLeaveTypes ? ["settings.schedule"] : [])],
        approver: ["schedule.view"],
        // v205：现在有 settings.hr.view 的人上线时都播种了 Schedule / Working Record 两个「看」。
        hrview: ["schedule.view", "settings.hr.view", "settings.hr.schedule.view", "settings.hr.record.view"],
        none: [],
      }[ctl.viewer] || [];
      return send(res, 200, { is_superadmin: false, permissions: codes.map((code) => ({ code, module: code.split(".")[0], wired: true })), default_home: "/dashboard" });
    }
    if (p === "/api/hr/profiles" && method === "GET") {
      if (!(ctl.viewer === "editor" || ctl.viewer === "hrview")) return send(res, 403, { detail: "You don't have permission: Settings: View HR profiles." });
      return send(res, 200, { profiles: [] });
    }
    if (p === "/api/settings/schedule" && method === "GET") {
      return send(res, 200, {
        work_window: { start_time: WINDOW.start, end_time: WINDOW.end },
        // ctl.noDefaultOpen ⇒ Open 没设默认时间（测 A5：用当天 Working hours）。
        shift_types: Object.entries(TYPES).map(([key, t], i) => ({ key, label: t.label, sort_order: i + 1, is_active: true, default_start_time: ctl.noDefaultOpen && key === "open" ? null : t.start, default_end_time: ctl.noDefaultOpen && key === "open" ? null : t.end, color: key })),
      });
    }
    // G427：改班次（Reservation 组，不开 G411 时）。默认时间改成新的一组 ⇒ 回 carried = ctl.carry（没设就 {0, []}）；
    // ctl.carryFail = "locked" | "rule" ⇒ 409 整批不存（同后端 docs/interfaces/schedule-shift-time-carry-2026-12-09.md）。
    const g427M = /^\/api\/settings\/schedule\/shift-types\/([a-z0-9_]+)$/.exec(p);
    if (g427M && method === "PUT" && TYPES[g427M[1]]) {
      const t = TYPES[g427M[1]];
      const timesChanged = !!body?.default_start_time && !!body?.default_end_time && (body.default_start_time !== t.start || body.default_end_time !== t.end);
      if (timesChanged && ctl.carryFail === "locked")
        return send(res, 409, { detail: { detail: "Sam is editing the week of Dec 13–19, so the shifts were not moved to the new time. Try again after they save or leave.", code: "locked", week_start: "2026-12-13" } });
      if (timesChanged && ctl.carryFail === "rule")
        return send(res, 409, { detail: { detail: "This change breaks a schedule rule, so it wasn't saved.", code: "rule_violation", violations: [{ rule: "min_rest", blocking: true, employee_id: 1, dates: ["2026-12-10", "2026-12-11"], slot_ids: [1, 2], message: "Maria: 9 h rest between Thu 12/10 Close and Fri 12/11 Open (needs 10)." }] } });
      if (body?.label !== undefined) t.label = body.label;
      if (body?.default_start_time !== undefined) t.start = body.default_start_time;
      if (body?.default_end_time !== undefined) t.end = body.default_end_time;
      const out = { key: g427M[1], label: t.label, sort_order: body?.sort_order ?? 1, is_active: body?.is_active ?? true, default_start_time: t.start, default_end_time: t.end, color: g427M[1] };
      return send(res, 200, timesChanged ? { ...out, carried: ctl.carry ?? { slots_updated: 0, weeks: [] } } : out);
    }
    // Auto-fill 要的设置（GET /api/settings/schedule）：工作时段 + 三种班。
    if (p === "/api/settings/schedule" && method === "GET")
      return send(res, 200, { work_window: WINDOW, shift_types: Object.entries(TYPES).map(([key, t], i) => ({ key, label: t.label, sort_order: i + 1, is_active: true, default_start_time: t.start, default_end_time: t.end, color: key })) });
    if (p === "/api/schedule/employees" && method === "GET") {
      return send(res, 200, { employees: Object.values(EMP).map((id, i) => g435Emp({ id, name: NAMES[id], email: `zztest${id}@example.com`, is_active: true, sort_order: i + 1 })) });
    }
    // ctl.rules：浅色底板字色检查（Annie 2026-11-27「检查所有浅色底板，这个是staff schedule的rules」）用几条规则。
    if (p === "/api/schedule/rules" && method === "GET") return send(res, 200, { version: 1, rules: ctl.rules || [] });
    // 12-10 Allow gaps：整份替换（同后端 §1 的校验：allow_gaps 要 from、params {}；name ≤ 60；to ≥ from）。
    if (p === "/api/schedule/rules" && method === "PUT") {
      const list = body?.rules || [];
      for (let i = 0; i < list.length; i++) {
        const r = list[i];
        if (r.name != null && (String(r.name).trim().length > 60 || /[<>]/.test(r.name))) return send(res, 400, { detail: `rules[${i}].name can't contain < > or control characters.` });
        if (r.to && !r.from) return send(res, 400, { detail: `rules[${i}].to needs from.` });
        if (r.from && r.to && r.to < r.from) return send(res, 400, { detail: `rules[${i}].to must be on or after from.` });
        if (r.type === "allow_gaps" && (!r.from || Object.keys(r.params || {}).length)) return send(res, 400, { detail: `rules[${i}]: allow_gaps needs from and params {}.` });
      }
      ctl.rules = list;
      log.push({ op: "rules", method, path: p, body });
      return send(res, 200, { version: 1, rules: list, updated_at: "2026-12-10T10:00:00", updated_by: 1 });
    }
    if (p === "/__ack" && method === "GET") return send(res, 200, ackSeen);
    // 编辑占用（同 sch-mock 形状）：ctl.lockMode ""/"ok" = 占得到（token 按周），"busy" = 别人在改，"missing" = 接口没上线(404)。
    // Take over（lock-takeover 2026-11-27）：GET edit-lock 回 {edit_lock, can_take_over}（superAdmin 才 true）；POST take-over 换成 taken-<w>；
    // ctl.takenWeeks 里的周：旧 token（lock-<w>）的心跳 / range/changes 一律 409 {detail: {detail, code: "lock_taken_over"}}。
    const TAKEN_TEXT = "Annie took over editing at 3:30 PM. Your changes that weren't saved were not kept.";
    const SAM = { by: "ZZ Test Sam", since: "2026-11-25T23:05:00Z", last_edit: null, by_me: false };
    const lockM = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/edit-lock(\/heartbeat|\/release|\/take-over)?$/.exec(p);
    if (lockM && method === "GET" && !lockM[2]) {
      const busyHere = ctl.lockMode === "busy" || (ctl.busyWeeks || []).includes(lockM[1]) || (ctl.lockedAtSave || []).includes(lockM[1]);
      return send(res, 200, { edit_lock: busyHere ? SAM : null, can_take_over: !!ctl.superAdmin });
    }
    if (lockM && method === "POST") {
      if (ctl.lockMode === "missing") return send(res, 404, { detail: "Not Found" });
      if (lockM[2] === "/take-over") {
        if (!ctl.superAdmin) return send(res, 403, { detail: "Only a Super Admin can take over editing." });
        if (ctl.lockMode === "busy" && body?.holder_since !== SAM.since)
          return conflict(res, "ZZ Test Sam is editing this week now. Look again before taking over.", "holder_changed");
        ctl.lockMode = "ok";
        ctl.busyWeeks = (ctl.busyWeeks || []).filter((x) => x !== lockM[1]);
        ctl.lockedAtSave = (ctl.lockedAtSave || []).filter((x) => x !== lockM[1]);
        return send(res, 200, { token: `taken-${lockM[1]}`, remind_after_s: 600, auto_save_after_s: 300, heartbeat_every_s: 60, took_over_from: { by: SAM.by, since: SAM.since, last_edit: null } });
      }
      if (!lockM[2]) {
        if (ctl.lockMode === "busy" || (ctl.busyWeeks || []).includes(lockM[1])) return send(res, 409, { detail: "ZZ Test Sam is editing this schedule (since 3:05 PM). Please try again later." });
        return send(res, 200, { token: `lock-${lockM[1]}`, heartbeat_every_s: 60 });
      }
      if (lockM[2] === "/heartbeat") {
        if ((ctl.takenWeeks || []).includes(lockM[1]) && body?.token === `lock-${lockM[1]}`) return conflict(res, TAKEN_TEXT, "lock_taken_over");
        return send(res, 200, { ok: true });
      }
      return send(res, 200, { released: true });
    }
    // GET weeks/{w}（后端 schedule.py:641-685 _get_or_create_week / get_week 880）：有 schedule.edit 的人第一次打开没建的周 →
    // 建成草稿，照上一周复制班（类型、时间、备注，不带人），记 copied_from；上一周没班就是空草稿。
    // 没 schedule.edit：不建，没发布 / 没建的周 403「This week hasn't been published yet.」。建周记进 /__log（op "build"）。
    const wm = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})$/.exec(p);
    if (wm && method === "GET") {
      const w = wm[1];
      // 整周清空：ctl.logGets ⇒ GET weeks/{w} 也记进 /__log（op "get-week"），测 Save 顺序 bulk → GET → range/changes。
      if (ctl.logGets) log.push({ op: "get-week", method, path: p, body: null });
      if (!state.weeks[w]) {
        if (!canEdit()) return send(res, 403, { detail: "This week hasn't been published yet." });
        const prev = addDays(w, -7);
        for (const s0 of state.slots.filter((x) => weekOf(x.date) === prev))
          state.slots.push({ ...s0, id: nextId++, date: addDays(s0.date, 7), employee_id: null, updated_at: new Date().toISOString() });
        state.weeks[w] = { status: "draft", version: bumpVer(), copied_from: prev };
        log.push({ op: "build", method, path: p, body: null });
      } else if (!canEdit() && weekStatus(w) !== "published") return send(res, 403, { detail: "This week hasn't been published yet." });
      return send(res, 200, {
        week_start: w,
        status: weekStatus(w),
        version: state.weeks[w].version,
        copied_from: state.weeks[w].copied_from ?? null,
        published_with_gaps: false,
        // G429：get_week 顶层 holidays（按本组；用假日的组才有日子，别的组 []；ctl.hol 没设 = 老后端，不带）。
        ...((H, sec) =>
          !H ? {} : { holidays: sec !== "reservation_team" && (H.doc.sections || []).includes(sec) ? (H.days || []).filter((d) => weekOf(d.date) === w) : [] })(
          ctl.hol, url.searchParams.get("section") || "reservation_team"),
        // B 组：ctl.unsent = true / false ⇒ 带 has_unsent_changes（「Nothing has changed since the last publish」那句）。
        ...(ctl.unsent === undefined ? {} : { has_unsent_changes: ctl.unsent }),
        // B 组 54：ctl.pending[w] = pending_changes（Send to confirm 那张单）。
        ...((ctl.pending || {})[w] ? { pending_changes: ctl.pending[w] } : {}),
        slots: state.slots.filter((x) => weekOf(x.date) === w),
        time_off: state.time_off.filter((t) => weekOf(t.date) === w).map(timeOffOut),
        gaps: gapsFor(state.slots, state.time_off, rangeDates(w, 1)),
        violations: [],
      });
    }
    // 整周清空 / 已发布周 Auto-fill Replace（后端 9a41d099 schedule-published-bulk，docs/interfaces/schedule-rules-bulk-2026-10-18.md §2）：
    // replace:true 先删这一周全部班（七天，含过去的天；请假不动）再建 slots；已发布周也行，不查空档，标未发送（ctl.unsent = true）。
    // 一个事务：先校验整批。回 {week_start, status, deleted, slots, lock_token}，version 变。
    const bm = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/slots\/bulk$/.exec(p);
    if (bm && method === "POST") {
      if (!canEdit()) return send(res, 403, { detail: "You don't have permission to edit the schedule." });
      const w = bm[1];
      const list = body && body.slots;
      if (!Array.isArray(list)) return send(res, 400, { detail: "slots must be a list." });
      if (body.replace !== undefined && typeof body.replace !== "boolean") return send(res, 400, { detail: "replace must be true or false." });
      if (!list.length && body.replace !== true) return send(res, 400, { detail: "Send at least one slot (or set replace to true to clear the week)." });
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const extra = Object.keys(s).filter((k) => !["date", "shift_type", "start_time", "end_time", "employee_id", "note"].includes(k));
        if (extra.length) return send(res, 400, { detail: `Slot ${i + 1}: unknown field(s): ${extra.join(", ")}.` });
        if (weekOf(s.date) !== w) return send(res, 400, { detail: `Slot ${i + 1}: date must fall within this week.` });
        if (!TYPES[s.shift_type]) return send(res, 400, { detail: `Slot ${i + 1}: "${s.shift_type}" is not a known shift type.` });
        if (s.employee_id != null && state.time_off.some((t) => t.employee_id === s.employee_id && t.date === s.date && t.start_time == null))
          return send(res, 400, { detail: `Slot ${i + 1}: ${NAMES[s.employee_id]} has time off on ${s.date}, so they can't be scheduled that day.` });
      }
      const before = state.slots.length;
      if (body.replace === true) state.slots = state.slots.filter((x) => weekOf(x.date) !== w);
      const deleted = before - state.slots.length;
      const made = list.map((s) => ({ id: nextId++, date: s.date, shift_type: s.shift_type, start_time: s.start_time, end_time: s.end_time, employee_id: s.employee_id ?? null, note: s.note ?? null, updated_by: 1, updated_at: new Date().toISOString() }));
      state.slots.push(...made);
      state.weeks[w] = { ...(state.weeks[w] || { status: "draft" }), version: bumpVer() };
      if (weekStatus(w) === "published") ctl.unsent = true;
      return send(res, 200, { week_start: w, status: weekStatus(w), deleted, slots: made, lock_token: body.lock_token ?? `lock-${w}` });
    }
    const pm = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/publish$/.exec(p);
    if (pm && method === "POST") {
      if (!(canEdit() && ctl.canPublish)) return send(res, 403, { detail: "You don't have permission to publish the schedule." });
      const w = pm[1];
      const gaps = gapsFor(state.slots, state.time_off, rangeDates(w, 1));
      if (gaps.length && !(body && body.allow_gaps === true)) {
        // 12-10 Allow gaps §3：全放行 + ack_gaps=true ⇒ 发布；不然 400 带 acknowledgeable。
        const g = gapRefusal(gaps);
        if (g.acknowledgeable && url.searchParams.get("ack_gaps") === "true") ackSeen.push({ path: p, section: url.searchParams.get("section") });
        else return send(res, 400, { detail: { detail: "Can't publish — there's a gap in coverage.", ...(hasAllowRules() ? g : { gaps }) } });
      }
      const republished = weekStatus(w) === "published";
      state.weeks[w] = { ...(state.weeks[w] || { version: null }), status: "published" };
      delete ctl.weekStatus[w];
      state.weeks[w].version = bumpVer();
      return send(res, 200, { week: { week_start: w, status: "published", version: state.weeks[w].version }, republished, notified: [], not_notified: [] });
    }
    const sm = /^\/api\/schedule\/weeks\/(\d{4}-\d{2}-\d{2})\/employees\/(\d+)\/send-changes$/.exec(p);
    if (sm && method === "POST") {
      if (!canEdit()) return send(res, 403, { detail: "Only a supervisor or above can send schedule changes." });
      return send(res, 200, { sent_at: new Date().toISOString(), sent_by: "ZZ Test", channels: ["email", "in_app"] });
    }

    return send(res, 404, { detail: `ZZ Test mock: no route for ${method} ${p}` });
  })
  .listen(PORT, () => console.log("g382ov mock up"));
