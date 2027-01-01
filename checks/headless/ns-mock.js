// 模拟后端：Settings → Notifications（统一自动通知开关页；形状按后端设计稿 §11.4 和 7d 的草案，2026-10-24）。
// 控制：POST /__ctl {role: "superadmin"|"admin"|"staff", failPut, failScPut, extras, serverText, autoSendOn, unreadable, fail401, g380…, shift…, reset}；GET /__log。
const http = require("http");

const ctl = { role: "superadmin", failPut: "", failScPut: "", extras: false, serverText: false, autoSendOn: false, unreadable: false, fail401: false };
// 截图用：环境变量 MOCK_CTL（JSON）在启动时预设控制项。
if (process.env.MOCK_CTL) Object.assign(ctl, JSON.parse(process.env.MOCK_CTL));
const log = [];

// 形状按后端 task/dor-backend-impl 5faa891e 的真实代码（2026-10-24，26 给的最终字段）：
// {readable, switches:[{key,label,description,group,enabled,managed_elsewhere,can_edit,wired}]}；
// enabled_at 只有 operation_report_notify / daily_task_reminders 有；没有 trigger / recipients / sample；
// auto_send_tour / auto_send_tickets 只在 superadmin 的 GET 里；PUT body {"switches": {key: bool}}，返回整份。
let state;
let widgetVis;
let sc;
// Page visibility「Also allowed」（后端 33，2026-11-08）：ctl.allowList 开着时 schedule_period 带 allow_list / allowed_users。
const PEOPLE = [
  { id: 7, name: "Lina Park", role: "admin" },
  { id: 8, name: "Joy Chen", role: "supervisor" },
  { id: 9, name: "Ken Ito", role: "staff" },
];
let allowed;
// 新司机页 / 新导游页两个开关（后端 953dfea7）：ctl.fieldPages 开着才有，名单也收司机 / 导游账号；ctl.usersFail：/api/users 读不到。
const FIELD_PEOPLE = [
  { id: 40, name: "ZZ Test Driver", role: "driver" },
  { id: 41, name: "ZZ Test Guide", role: "guide" },
  { id: 42, name: "ZZ Test Left", role: "driver", off: true },
];
const FIELD_KEYS = { new_driver_page: "New driver page", new_guide_page: "New guide page" };
let fieldAllowed;
// G380（后端 1e 03e9a574）：ctl.g380 开着 = 新后端，开关列表多 unsent_order_notice（group Main manifest，默认关），
// 另有 GET / PUT /api/settings/unsent-order-notice（只 Super Admin）。ctl.g380TeamMissing：存着的 team 被删了；ctl.g380Put400：PUT 回 400。
const TEAMS = [
  { id: 5, name: "Reservations", color: "#3b82f6", description: null, member_count: 4, created_at: null },
  { id: 6, name: "Night Desk", color: "#22c55e", description: null, member_count: 2, created_at: null },
];
let unsentTeam;
// 员工下班汇总邮件（后端 ad79b484，2026-12-20）：ctl.shift 开着 = 新后端，开关列表多 daily_task_shift_summary（group Daily tasks，默认关），
// 另有 GET / PUT /api/settings/task-shift-summary（只 Super Admin）。ctl.shiftWarn：存着的抄送人里有停用的（30）和不存在的（44）；
// ctl.shiftTen：已经抄送 10 人；ctl.shiftPut400：PUT 回 400 这句话。
const SHIFT_USERS = {
  1: { name: "ZZ Test", active: true, email: "azhou@nationalparkexpress.com" },
  7: { name: "Lina Park", active: true, email: "lina@example.com" },
  8: { name: "Joy Chen", active: true, email: "joy@example.com" },
  9: { name: "Ken Ito", active: true, email: null },
  30: { name: "Old Staff", active: false, email: "old@example.com" },
};
let shiftCfg;
function shiftView() {
  return { ...shiftCfg, cc_users: shiftCfg.cc_user_ids.map((id) => { const u = SHIFT_USERS[id]; return { id, name: u ? u.name : null, missing: !u, active: u ? u.active : false, has_email: u ? !!u.email : false }; }) };
}
function fresh() {
  shiftCfg = { before_end_minutes: 20, after_end_minutes: 30, cc_user_ids: [1] };
  allowed = [7];
  fieldAllowed = { new_driver_page: [], new_guide_page: [] };
  state = { operation_report_notify: { on: false, at: null }, daily_task_reminders: { on: false, at: null }, unsent_order_notice: { on: false, at: null }, daily_task_shift_summary: { on: false, at: null } };
  unsentTeam = { team_id: null, team_name: null, team_missing: false };
  // 「谁看得到」开关（2026-10-25）：开始时一个都没登记（同后端现状），PUT 过的才有。
  widgetVis = {};
  sc = { enabled: false, weekday: "wed", time: "09:00" };
}
fresh();

function listFor(role) {
  const sup = role === "superadmin";
  // Annie 2026-10-24：只有 Super Admin 能改任何通知开关（PUT 对 admin 也 403），admin 的 GET 里 can_edit 全是 false。
  const canEdit = sup;
  const out = [
    { key: "operation_report_notify", label: "Daily Operation Report: notify the people in charge", group: "Daily Operation Report", enabled: state.operation_report_notify.on, enabled_at: state.operation_report_notify.at, managed_elsewhere: false, can_edit: canEdit, wired: true,
      description: "When someone logs an incident, the people in charge are notified (in the system and by email). While this is off, incidents are still saved but nobody is notified." },
    { key: "daily_task_reminders", label: "Daily tasks: reminders and shift-end alerts", group: "Daily tasks", enabled: state.daily_task_reminders.on, enabled_at: state.daily_task_reminders.at, managed_elsewhere: false, can_edit: canEdit, wired: true,
      description: "Reminds people 30 minutes before a task is due and again when it is overdue, and tells the supervisors when a shift ends with tasks still open. While this is off, none of these are sent." },
    { key: "schedule_confirm", label: "Wednesday schedule confirmation", group: "Staff schedule", enabled: sc.enabled, managed_elsewhere: false, can_edit: sup, wired: true,
      description: "Sends staff next week's schedule to confirm every Wednesday. While this is off, nothing is sent." },
  ];
  if (ctl.shift)
    out.splice(2, 0, { key: "daily_task_shift_summary", label: "Daily tasks: shift summary emails", group: "Daily tasks", enabled: state.daily_task_shift_summary.on, enabled_at: state.daily_task_shift_summary.at, managed_elsewhere: false, can_edit: canEdit, wired: true,
      description: "Before a shift ends, emails the staff member which of their tasks are done and which are still open. After the shift ends, emails them a summary (done on time, late, not done, passed over) with a copy to the people set in Settings. While this is off, none of these are sent." });
  if (ctl.g380)
    out.push({ key: "unsent_order_notice", label: "Main manifest: notice for new orders not sent", group: "Main manifest", enabled: state.unsent_order_notice.on, enabled_at: state.unsent_order_notice.at, managed_elsewhere: false, can_edit: canEdit, wired: true,
      description: "Sends a Notice to the Reservations team on shift for each new order for the next 3 days that has not been sent. While this is off, nothing is sent; the red box on Main manifest is always shown." });
  if (sup) {
    out.push({ key: "auto_send_tour", label: "Tour confirmations (scheduled)", group: "Auto-send", enabled: ctl.autoSendOn, managed_elsewhere: true, can_edit: false, wired: true, manage_api: "/api/settings/auto-send", description: "Managed on the Auto Send page." });
    out.push({ key: "auto_send_tickets", label: "Ticket reminders (scheduled)", group: "Auto-send", enabled: false, managed_elsewhere: true, can_edit: false, wired: true, manage_api: "/api/settings/auto-send", description: "Managed on the Auto Send page." });
    // G491：Hoover Dam（只读，只给 Super Admin）。
    if (ctl.autoHoover) out.push({ key: "auto_send_hoover", label: "Scheduled sending: Hoover Dam morning reminder", group: "Auto-send", enabled: true, managed_elsewhere: true, can_edit: false, wired: true, manage_api: "/api/settings/auto-send", description: "Managed on the Auto Send page." });
  }
  if (ctl.serverText) {
    const d = out.find((s) => s.key === "daily_task_reminders");
    d.trigger = "SERVER TRIGGER"; d.recipients = "SERVER RECIPIENTS"; d.sample = "SERVER SAMPLE";
  }
  if (ctl.extras) {
    // 登记了但还没接线的项；以及只带最少字段、sample 是纯字符串的未知项。
    out.push({ key: "future_thing", label: "Future thing", group: "Other", enabled: true, wired: false, can_edit: true, description: "Not wired yet." });
    out.push({ key: "mystery", label: "Mystery notification", sample: "Plain string sample" });
  }
  return { readable: !ctl.unreadable, switches: out };
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}
function raw(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") {
    const body = JSON.parse((await raw(req)) || "{}");
    if (body.reset) { fresh(); log.length = 0; }
    delete body.reset;
    Object.assign(ctl, body);
    return send(res, 200, ctl);
  }
  if (p === "/auth/login") { res.setHeader("Content-Type", "text/html"); return res.end("LOGIN"); }
  const entry = { method: req.method, path: p };
  log.push(entry);
  // G203 第二批：共用读接口（后端 f76d5e9）。
  if (p === "/api/settings/notification-switches/action-log") return send(res, 200, { next_cursor: null, entries: [{ id: "2-1", at: "2026-10-28T17:00:00+00:00", by: "Annie Z", action: "update", label: "ZZ Test item", what: "Name", from: "Old", to: "New" }, { id: "1-1", at: "2026-10-27T17:00:00+00:00", by: "Max", action: "create", label: "ZZ Test item", what: "Name", from: null, to: "Old" }] });
  if (ctl.fail401) return send(res, 401, { detail: "Authentication required" });
  const role = ctl.role;

  if (p === "/api/me")
    return send(res, 200, { id: 1, username: "zztest", display_name: "ZZ Test", initials: "ZT", role, is_admin: role !== "staff", is_superadmin: role === "superadmin" });

  if (p === "/api/settings/dashboard-widgets") {
    if (req.method === "PUT") {
      const body = JSON.parse(await raw(req));
      entry.body = body;
      if (role !== "superadmin") return send(res, 403, { detail: "Super Admin access required." });
      if (body.allowed_users) {
        if (ctl.allowFail) return send(res, 400, { detail: "Only active staff accounts can be added." });
        for (const [k, ids] of Object.entries(body.allowed_users)) {
          if (k in fieldAllowed) fieldAllowed[k] = [...ids];
          else allowed = [...ids];
        }
      }
      Object.assign(widgetVis, body.widgets || {});
    }
    const widgets = Object.entries(widgetVis).map(([key, visibility]) => ({ key, label: key, visibility, default: visibility, visible_to_me: visibility === "staff" || role === "superadmin" || (visibility === "admin" && role === "admin") }));
    if (ctl.allowList && !widgetVis.schedule_period)
      widgets.push({ key: "schedule_period", label: "Staff Schedule · Period", visibility: "super_admin_only", default: "super_admin_only", visible_to_me: role === "superadmin", allow_list: true, ...(role === "superadmin" ? { allowed_users: allowed.map((id) => PEOPLE.find((x) => x.id === id)) } : {}) });
    if (ctl.fieldPages)
      for (const [key, label] of Object.entries(FIELD_KEYS)) {
        const old = widgets.findIndex((w) => w.key === key);
        if (old >= 0) widgets.splice(old, 1);
        const visibility = widgetVis[key] || "super_admin_only";
        widgets.push({ key, label, visibility, default: "super_admin_only", visible_to_me: visibility === "staff" || role === "superadmin", allow_list: true, allow_field_accounts: true, ...(role === "superadmin" ? { allowed_users: fieldAllowed[key].map((id) => { const { off: _off, ...u } = [...PEOPLE, ...FIELD_PEOPLE].find((x) => x.id === id); return u; }) } : {}) });
      }
    return send(res, 200, { readable: true, widgets });
  }

  if (p === "/api/users") {
    if (ctl.usersFail) return send(res, 500, { detail: "Could not read the accounts." });
    return send(res, 200, [...PEOPLE, ...FIELD_PEOPLE, { id: 20, name: "CCL", role: "partner" }, { id: 1, name: "ZZ Test", role: "superadmin" }].map((x) => ({ id: x.id, username: `u${x.id}`, display_name: x.name, initials: null, role: x.role, is_active: !x.off, invite_used: true, invite_token: null, created_by: null, created_at: null, team_ids: [], is_self: x.id === 1 })));
  }

  if (p === "/api/team/members")
    return send(res, 200, [
      ...PEOPLE.map((x) => ({ kind: "user", id: x.id, username: x.name.toLowerCase().replace(" ", "."), display_name: x.name, email: ctl.shift ? SHIFT_USERS[x.id].email : null, can_login: true, pending_invite: false, is_superadmin: false, team_ids: [], item_count: 0, duties: [], role: x.role, is_active: true })),
      { kind: "user", id: 1, username: "zztest", display_name: "ZZ Test", email: null, can_login: true, pending_invite: false, is_superadmin: true, team_ids: [], item_count: 0, duties: [], role: "superadmin", is_active: true },
      { kind: "user", id: 20, username: "partner", display_name: "CCL", email: null, can_login: true, pending_invite: false, is_superadmin: false, team_ids: [], item_count: 0, duties: [], role: "partner", account_type: "partner", is_active: true },
    ]);

  if (p === "/api/settings/notification-switches") {
    if (req.method === "PUT" && role !== "superadmin") return send(res, 403, { detail: "Super Admin access required" });
    if (req.method === "PUT") {
      const body = JSON.parse(await raw(req));
      entry.body = body;
      if (ctl.failPut) return send(res, 500, { detail: ctl.failPut });
      const ch = body.switches;
      if (!ch || typeof ch !== "object") return send(res, 400, { detail: 'Send {"switches": {"<switch key>": true}}.' });
      const known = ["operation_report_notify", "daily_task_reminders", "schedule_confirm", ...(ctl.g380 ? ["unsent_order_notice"] : []), ...(ctl.shift ? ["daily_task_shift_summary"] : [])];
      const unknown = Object.keys(ch).filter((k) => !known.includes(k));
      if (unknown.length) return send(res, 400, { detail: "Unknown notification switch: " + unknown.join(", ") });
      for (const [k, v] of Object.entries(ch)) if (typeof v !== "boolean") return send(res, 400, { detail: `Switch '${k}' must be true or false.` });
      if ("schedule_confirm" in ch && role !== "superadmin") return send(res, 403, { detail: "Only a Super Admin can change: schedule_confirm" });
      for (const [k, v] of Object.entries(ch)) {
        if (k === "schedule_confirm") sc.enabled = v;
        else { state[k].on = v; state[k].at = v ? "2026-10-24T17:42:00-07:00" : null; }
      }
    }
    return send(res, 200, listFor(role));
  }

  if (p === "/api/admin/teams") return send(res, 200, TEAMS);
  if (p === "/api/settings/unsent-order-notice") {
    if (role !== "superadmin") return send(res, 403, { detail: "Super Admin access required." });
    if (ctl.g380TeamMissing) { unsentTeam = { team_id: 4, team_name: null, team_missing: true }; ctl.g380TeamMissing = false; }
    if (req.method === "PUT") {
      const body = JSON.parse(await raw(req));
      entry.body = body;
      if (ctl.g380Put400) return send(res, 400, { detail: ctl.g380Put400 });
      if (body.team_id === null) unsentTeam = { team_id: null, team_name: null, team_missing: false };
      else {
        const t = TEAMS.find((x) => x.id === body.team_id);
        if (!t) return send(res, 400, { detail: `Team ${body.team_id} does not exist.` });
        unsentTeam = { team_id: t.id, team_name: t.name, team_missing: false };
      }
    }
    return send(res, 200, unsentTeam);
  }
  if (p === "/api/settings/task-shift-summary") {
    if (role !== "superadmin") return send(res, 403, { detail: "Super Admin access required." });
    if (ctl.shiftWarn) { shiftCfg.cc_user_ids = [1, 9, 30, 44]; ctl.shiftWarn = false; }
    if (ctl.shiftTen) { shiftCfg.cc_user_ids = [1, 9, 30, 44, 45, 46, 47, 48, 49, 50]; ctl.shiftTen = false; }
    if (req.method === "PUT") {
      const body = JSON.parse(await raw(req));
      entry.body = body;
      if (ctl.shiftPut400) return send(res, 400, { detail: ctl.shiftPut400 });
      for (const k of ["before_end_minutes", "after_end_minutes"])
        if (k in body && !(Number.isInteger(body[k]) && body[k] >= 0 && body[k] <= 240)) return send(res, 400, { detail: `${k} must be a whole number from 0 to 240.` });
      if ("cc_user_ids" in body && body.cc_user_ids.length > 10) return send(res, 400, { detail: "Up to 10 people can get a copy." });
      Object.assign(shiftCfg, body);
    }
    return send(res, 200, shiftView());
  }
  if (p === "/api/settings/schedule-confirm") {
    if (req.method === "PUT") {
      const body = JSON.parse(await raw(req));
      entry.body = body;
      if (role !== "superadmin") return send(res, 403, { detail: "Super Admin access required" });
      if (ctl.failScPut) return send(res, 400, { detail: ctl.failScPut });
      sc = { enabled: body.enabled === true, weekday: "wed", time: body.time };
    }
    return send(res, 200, sc);
  }

  send(res, 404, { detail: "mock: not found" });
}).listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("ns mock on", process.env.MOCK_PORT || 8799));
