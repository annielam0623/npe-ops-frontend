// Team 权限 v2 的模拟接口（/api/team/* + Users 页要的几条）。数据按后端 v119 / v121：21 个模块、58 项、9 个职责、28 个账号 + 部门邮箱。
// 控制：/__control?reset=1 | viewer=superadmin|admin|anon | nohome=1（列表行不带 home_path）| nodefault=1（catalog 不带 default_items）
//       | detailfail=<id>（这个人的详情 500）| team500=1（/api/team/* 全部 500）| team403=1（/api/team/* 全部 403）| log=1
//       | acctype=1（后端上线账号类型：列表行带 account_type，多一个 partner 账号 CCL；新建 / 邀请按 account_type 存）
//       | typefail=1（下一次切换账号类型回 404 Member not found）
//       | staffonly=1（后端 d7：catalog 每项带 staff_only；关着时不带，前端按 isSendCode 判断）
//       | wl=1（White Label 第三类，后端 a6 2026-12-22：account_type 三值、多一个 White Label 账号 zz.grayline 绑 operator 2、
//         GET /api/team/partner-operators、PUT /api/team/members/{id}/operator；要和 acctype=1 一起）| opfail=1（下一次 PUT …/operator 回 400 "Unknown partner company."）
//       | guide=1（G484：GET /api/team/guide-candidates 有名单，新建收 account_type guide + hr_profile_id；关着 404，页面不出 Guide）
//       | stay=1（Stay signed in，后端 c9 2026-12-22：每行 / 详情带 stay_signed_in + stay_signed_in_allowed，
//         PUT /api/team/members/{id}/stay-signed-in {on}；只 Super Admin）| stayfail=1（下一次那个 PUT 回 400 原话）
// 后端 d7（53a1a39d）：外部账号存勾选时去掉发送项（B1），切成 partner 时删掉发送勾、返回删完的 items（B2）。
const http = require("http");
const MOCK_PORT = Number(process.env.MOCK_PORT) || 8799;

// 后端 d7：只给内部员工的 7 项（staff_only: true）。reports.send_daily 不在里面，staffonly=1 时测「按标记走、不按名字猜」。
const STAFF_ONLY = new Set(["dispatch.send", "manifests.send", "tour.send", "morning.send", "tickets.send", "broadcast.send", "messages.reply"]);
let staffOnlyFlag = false;
// White Label（后端 a6）：wl=1 打开。operator 2 = Gray Line（开关关着）。
let wl = false, opFail = false;
let stay = false, stayFail = false;
let guideOn = false;
const OFFICE = ["staff", "supervisor", "admin", "superadmin"];
const stayAllowedOf = (p) => OFFICE.includes(p.role || "staff");
const stayFields = (p) => (stay ? { stay_signed_in: !!p.stay && stayAllowedOf(p), stay_signed_in_allowed: stayAllowedOf(p) } : {});
const STAY_400 = "Stay signed in is only for office accounts (Staff, Supervisor, Admin, Super Admin).";
const OPERATORS = [{ id: 2, label: "Gray Line Las Vegas", name: "Gray Line Las Vegas", live: false }];
const WL_NO_PERMS = "A White Label account has no permissions or duties.";
const typeOf = (p) => (p.role === "partner" ? "partner" : p.role === "white_label" ? "white_label" : "staff");
const wlFields = (p) => (wl ? { operator_id: p.operator_id ?? null, operator_label: OPERATORS.find((o) => o.id === p.operator_id)?.label ?? null } : {});
// d7 之前的后端（staffonly=0）不去发送项，原样存。
const stripSend = (items) => (staffOnlyFlag ? (items || []).filter((c) => !STAFF_ONLY.has(c)) : items || []);
const MODULES = [
  ["dashboard", "Dashboard", [["dashboard.view", "View Dashboard"]]],
  ["forecast", "30 Days Forecast", [["forecast.view", "View 30 Days Forecast"], ["forecast.edit", "Edit 30 Days Forecast"]]],
  ["manifests", "Manifests", [["manifests.view", "View Manifests"], ["manifests.edit", "Edit Manifests"], ["manifests.send", "Send from Manifests"], ["manifests.export", "Export Manifests"]]],
  ["orders", "Orders", [["orders.view", "View Orders"], ["orders.edit", "Edit Orders"], ["orders.export", "Export Orders"]]],
  ["dispatch", "Dispatch", [["dispatch.view", "View Dispatch"], ["dispatch.edit", "Edit Dispatch"], ["dispatch.send", "Send from Dispatch"]]],
  ["forms", "Forms", [["forms.view", "View Forms"], ["forms.edit", "Edit Forms"]]],
  ["schedule", "Staff Schedule", [["schedule.view", "View Staff Schedule"], ["schedule.edit", "Edit Staff Schedule"], ["schedule.publish", "Publish Staff Schedule"]]],
  ["tasks", "Tasks", [["tasks.view_own", "View own tasks"], ["tasks.view_all", "View everyone's tasks"], ["tasks.manage", "Manage tasks", "Templates, add tasks, assign to a person, change due time"]]],
  ["report", "Daily Operation Report", [["report.view", "View Daily Operation Report"], ["report.create", "Create report entries"], ["report.edit", "Edit report entries", "Status and follow-up person"]]],
  ["morning", "Morning Pickup", [["morning.view", "View Morning Pickup"], ["morning.send", "Send Morning Pickup"]]],
  ["tour", "Tour Confirmation", [["tour.view", "View Tour Confirmation"], ["tour.send", "Send Tour Confirmation"]]],
  ["tickets", "Ticket Reminder", [["tickets.view", "View Ticket Reminder"], ["tickets.send", "Send Ticket Reminder"]]],
  ["broadcast", "Broadcast", [["broadcast.send", "Send Broadcast"]]],
  ["messages", "Messages", [["messages.view", "View Messages"], ["messages.reply", "Reply to Messages"]]],
  ["logs", "Logs", [["logs.view", "View Logs", "Order / Send / Broadcast logs"], ["logs.export", "Export Logs"], ["logs.delete", "Delete send records by date"]]],
  ["reports", "Reports", [["reports.view", "View Reports"], ["reports.export", "Export Reports"], ["reports.send_daily", "Send the nightly 3-day operations Excel"]]],
  ["workspace", "My Workspace / Quotation", [["workspace.use", "Use My Workspace"], ["quotation.create", "Create quotations"], ["quotation.rates_edit", "Edit quotation rates", "Rate card and event calendar"]]],
  ["settings", "Settings", [["settings.content", "Settings: Content"], ["settings.pickup", "Settings: Pickup locations"], ["settings.products", "Settings: Products"], ["settings.forecast", "Settings: Forecast"], ["settings.farm_out", "Settings: Farm-out (writes, prices, export)"], ["settings.vehicles", "Settings: Vehicles"], ["settings.auto_send", "Settings: Auto send"], ["settings.test_orders", "Settings: Test orders"], ["settings.users", "Settings: Users and teams"], ["settings.schedule", "Settings: Schedule work window and shift types"], ["settings.hr.view", "HR › Profile: View"], ["settings.hr.edit", "HR › Profile: Edit"], ["settings.hr.schedule.view", "HR › Schedule: View"], ["settings.hr.record.view", "HR › Working Record: View"], ["settings.payroll.view", "HR › Payroll: View"], ["settings.payroll.edit", "HR › Payroll: Edit"], ["settings.promotions", "Settings: Promotions upload"]]],
  ["team", "Team", [["team.staff_add", "Add staff to the roster"]]],
  ["taskboard", "Task Board", [["taskboard.use", "Use the internal Task Board"]]],
  ["bugs", "Bug Reports", [["bugs.use", "Use Bug Reports"]]],
];
const WIRED_ITEMS = new Set(["schedule.publish", "report.view", "report.create", "report.edit"]);
const ALL = MODULES.flatMap((m) => m[2].map((i) => i[0]));
const STAFF = ["dashboard.view", "forecast.view", "forecast.edit", "manifests.view", "manifests.edit", "manifests.send", "manifests.export", "orders.view", "orders.edit", "dispatch.view", "dispatch.edit", "dispatch.send", "forms.view", "forms.edit", "morning.view", "morning.send", "tour.view", "tour.send", "tickets.view", "tickets.send", "broadcast.send", "messages.view", "messages.reply", "logs.view", "logs.export", "reports.view", "reports.send_daily", "schedule.view", "tasks.view_own", "report.view", "report.create", "workspace.use", "quotation.create", "orders.export", "taskboard.use", "bugs.use", "reports.export"];
const SUPERVISOR = [...STAFF, "schedule.edit", "schedule.publish", "tasks.view_all", "tasks.manage", "report.edit", "team.staff_add", "settings.hr.view", "settings.hr.schedule.view", "settings.hr.record.view"];
const ADMIN = ALL.filter((c) => c !== "settings.schedule");
const DUTIES = [["guest_messages", "Guest messages"], ["complaints", "Complaints"], ["accidents_emergencies", "Accidents & emergencies"], ["cancellations", "Cancellations"], ["refunds", "Refunds"], ["dispatching", "Dispatching"], ["finance", "Finance"], ["products_suppliers", "Products & suppliers"], ["quotations", "Quotations"]];
const TEAMS = [{ id: 1, name: "Reservations", color: "#2563eb" }, { id: 2, name: "Operations", color: "#15803d" }, { id: 3, name: "Morning", color: "#b45309" }, { id: 4, name: "Tickets", color: "#dc2626" }, { id: 5, name: "Dispatch", color: "#7c3aed" }];

let viewer, nohome, nodefault, acctype, typeFail, team500, team403, detailFail, delFail, contact404, importBad, importFail, importConflict, people, contact, nextId;
// G212 B5 / B6 / B7 + SA-2 / SA-6 + B3（后端 f4，没上线；形状照 94 转的）：g212=1 打开。
//   admin 能读 /api/team/*（名单去掉 Super Admin 行和部门邮箱行），每行 can_edit + edit_block_reason；
//   写按层级 403 / 400；/api/users 每行也带 can_edit；删不掉 409 新句子；多一个司机账号、两个 admin 范围外的邀请。
let g212 = false;
const LEVEL = { superadmin: 4, admin: 3, supervisor: 2 };
const lvl = (role) => LEVEL[role] || 1;
const viewerId = () => (viewer === "superadmin" ? 1 : 2);
const ownItems = () => people.find((x) => x.id === viewerId())?.items || [];
// G397 多重身份（后端 7e，docs/interfaces/team-field-roles-2026-11-30.md）：g397=1 打开（要和 g212=1 一起，名单才从 /api/team/members 来）。
//   列表行带 field_roles + hr_profile；/api/me 带 field_roles + field_pages；hr-candidates / field-roles 只给 Super Admin。
//   多一个 David H（id 77，admin，没连 HR；HR 54「David H」both 没连账号 —— 照 7e 上午查的生产现状）。
//   frfail=1：下一次 PUT field-roles 回 400「已连别的账号」。
let g397 = false, frFail = false, hr = [];
// G435（后端 30a67e18）：g435=1 ⇒ 每行带 can_edit_contact（Super Admin 那几行 = 看的人是不是账号主人；其余 = can_edit），
// 多一个 Super Admin「Leon Chen」；g435owner=0 ⇒ 看的人不是账号主人；g435stale=1 ⇒ 列表照旧给 true、PUT …/contact 回 403。
let g435 = false, g435owner = true, g435stale = false;
const OWNER_ONLY = "Only the account owner can change a Super Admin's email or mobile.";
const POS = (d, g) => (d && g ? "both" : d ? "driver" : g ? "guide" : "");
const linkedHr = (uid) => hr.find((h) => h.user_id === uid) || null;
const hrProfileOf = (uid) => { const h = linkedHr(uid); return h ? { id: h.id, name: h.name, position: h.position } : null; };
const fieldRolesOf = (p) => {
  if (p.role === "partner") return [];
  const pos = linkedHr(p.id)?.position || "";
  return [...(pos === "driver" || pos === "both" ? ["driver"] : []), ...(pos === "guide" || pos === "both" ? ["guide"] : [])];
};
function resetHr() {
  hr = [
    { id: 54, name: "David H", position: "both", user_id: null },
    { id: 56, name: "Spare Person", position: "", user_id: null },
    { id: 58, name: "Grace Liu", position: "guide", user_id: 2 },
    { id: 60, name: "Mike R", position: "driver", user_id: 999 },
  ];
}
/** 同后端 team_tiers.row_reason：null = 能改。 */
function blockReason(p) {
  if (p.id === viewerId()) return "You cannot change your own access. Ask a Super Admin.";
  if (p.role === "superadmin") return "A Super Admin account cannot be edited here.";
  if (viewer === "superadmin") return null;
  if (lvl(p.role) >= lvl("admin")) return "Only a Super Admin can change another admin.";
  // SA-2：admin 看待接受邀请，含自己没有的权限 ⇒ 不能分享 / 撤销。
  if (!p.invite_used && p.items.some((c) => !ownItems().includes(c))) return "Only a Super Admin can share this invite.";
  return null;
}
// Team 页 Columns（后端 92）：账号里存的 team_list_layout（JSON 字符串；null = 没存过）；teamLayout404 = 后端还没认这个键。
let teamLayout = null, teamLayout404 = false;
const log = [];
// 停用 / 恢复成功后多出来的 Action Log 行（新的在上），reset 清空。
const extraLog = [];
// G212 SA-8：待注册的人勾的集合 / 账号类型真的变了 ⇒ 换新令牌（tokv + 1），旧链接作废。
const tokenOf = (p) => "tok-" + p.id + (p.tokv ? "-v" + p.tokv : "");
const sameSet = (a, b) => { const x = new Set(a), y = new Set(b); return x.size === y.size && [...x].every((c) => y.has(c)); };
function person(id, username, display_name, items, o = {}) {
  return { id, username, display_name, email: o.email === undefined ? `${username}@example.com` : o.email, role: o.role || "staff",
    is_active: o.is_active !== false, invite_used: o.invite_used !== false, items: [...items].sort(),
    duties: o.duties || [], team_ids: o.team_ids || [], home_path: o.home_path || null,
    phone: o.phone || null, hr_phone: o.hr_phone || null };
}
function reset() {
  teamLayout = null; teamLayout404 = false;
  extraLog.length = 0;
  g212 = false;
  g397 = false; frFail = false; resetHr();
  g435 = false; g435owner = true; g435stale = false;
  wl = false; opFail = false;
  stay = false; stayFail = false;
  viewer = "superadmin"; detailFail = 0; delFail = ""; contact404 = false; importBad = false; importFail = false; importConflict = false; nohome = false; nodefault = false; guideOn = false; acctype = false; typeFail = false; team500 = false; team403 = false;
  people = [
    person(1, "annie", "Annie", ALL, { role: "superadmin", team_ids: [1, 2] }),
    person(2, "grace", "Grace Liu", ADMIN, { role: "admin", duties: ["complaints", "refunds"], team_ids: [1] }),
    person(3, "kevin", "Kevin Ho", ADMIN, { role: "admin", duties: ["dispatching"], team_ids: [2, 5], home_path: "/dispatch" }),
    person(4, "mia", "Mia Chen", ADMIN, { role: "admin", duties: ["finance"], team_ids: [1] }),
    person(5, "daniel", "Daniel Park", SUPERVISOR, { role: "supervisor", duties: ["guest_messages"], team_ids: [2, 3], home_path: "/manifests" }),
    person(6, "sofia", "Sofia Ruiz", SUPERVISOR, { role: "supervisor", team_ids: [1, 4] }),
  ];
  const staff = ["ben", "chloe", "ethan", "fiona", "gabe", "hana", "ivan", "jade", "kai", "lena", "marco", "nina", "omar", "priya", "quinn", "rosa", "sam", "tara", "uma", "zz.test"];
  staff.forEach((u, i) => people.push(person(7 + i, u, u === "zz.test" ? "ZZ Test Staff" : u[0].toUpperCase() + u.slice(1) + " Staff", STAFF,
    { team_ids: i % 5 === 4 ? [] : [(i % 5) + 1], is_active: u !== "uma", home_path: u === "ben" ? "/morning-pickup/tracking" : null })));
  people.push(person(27, "__pending_abcd1234", null, STAFF, { invite_used: false, is_active: false, email: null }));
  people.push(person(28, "__pending_efgh5678", null, [], { invite_used: false, is_active: false, email: null }));
  nextId = 29;
  contact = { kind: "dept_contact", id: 1, name: "Reservations", email: "reservations@nationalparkexpress.com", duties: ["complaints"] };
}
reset();

const row = (p) => {
  const r = { kind: "user", id: p.id, username: p.username, display_name: p.display_name, email: p.email,
    can_login: p.is_active && p.invite_used, pending_invite: !p.invite_used, is_superadmin: p.role === "superadmin",
    team_ids: p.team_ids, item_count: p.items.length, duties: p.duties, phone: p.phone };
  if (!nohome) r.home_path = p.home_path;
  if (acctype) r.account_type = typeOf(p);
  Object.assign(r, wlFields(p), stayFields(p));
  if (g212) {
    const reason = blockReason(p);
    Object.assign(r, { role: p.role, is_active: p.is_active, initials: null, is_self: p.id === viewerId(),
      created_by: "annie", created_at: "2026-09-27T03:30:00+00:00",
      invite_token: !p.invite_used && !reason ? tokenOf(p) : null,
      can_edit: reason === null, edit_block_reason: reason,
      ...(g435 ? { can_edit_contact: p.role === "superadmin" ? g435owner : reason === null } : {}) });
  }
  if (g397) Object.assign(r, { field_roles: fieldRolesOf(p), hr_profile: hrProfileOf(p.id) });
  return r;
};
const detail = (p) => ({ id: p.id, username: p.username, display_name: p.display_name, email: p.email,
  can_login: p.is_active && p.invite_used, pending_invite: !p.invite_used, is_superadmin: p.role === "superadmin",
  items: p.items, duties: p.duties, team_ids: p.team_ids, home_path: p.home_path,
  phone: p.phone, hr_phone: p.hr_phone,
  ...(acctype ? { account_type: typeOf(p) } : {}), ...wlFields(p), ...stayFields(p) });
const badTypeText = () => (wl ? "Account type must be staff, partner or white_label." : "Account type must be staff or partner.");
const TYPES = () => (wl ? ["staff", "partner", "white_label"] : ["staff", "partner"]);
const badType = (b) => acctype && b.account_type !== undefined && !TYPES().includes(b.account_type);
const wlHasPerms = (b) => b.account_type === "white_label" && ((b.items || []).length > 0 || (b.duties || []).length > 0);
function validate(b) {
  const bad = (b.items || []).filter((c) => !ALL.includes(c));
  if (bad.length) return "Unknown permission item(s): " + bad.join(", ");
  if (b.home_path && !/^\/[A-Za-z0-9/_-]*$/.test(b.home_path)) return "Home page must be a path inside the site, such as /manifests";
  return null;
}
function apply(p, b) {
  p.items = [...new Set(b.items || [])].sort();
  p.duties = [...new Set(b.duties || [])].sort();
  p.team_ids = [...new Set(b.team_ids || [])].sort((a, c) => a - c);
  p.home_path = b.home_path || null;
}

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(body === undefined ? "" : JSON.stringify(body));
}

http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    const m = req.method;
    if (p === "/__control") {
      const q = Object.fromEntries(url.searchParams);
      if (q.reset) { reset(); log.length = 0; }
      if (q.viewer) viewer = q.viewer;
      if (q.nohome) nohome = q.nohome === "1";
      if (q.nodefault) nodefault = q.nodefault === "1";
      if (q.acctype === "1" && !acctype) {
        acctype = true;
        people.push(person(nextId++, "ccl", "CCL Transportation", ["forecast.view"], { role: "partner", email: "ops@ccl.example", home_path: "/forecast" }));
      }
      if (q.typefail) typeFail = q.typefail === "1";
      if (q.wl === "1" && !wl) {
        wl = true;
        const g = person(nextId++, "zz.grayline", "ZZ Test Gray Line", [], { role: "white_label", email: null });
        g.operator_id = 2;
        people.push(g);
      }
      if (q.opfail) opFail = q.opfail === "1";
      if (q.guide) guideOn = q.guide === "1";
      if (q.stay) stay = q.stay === "1";
      if (q.stayfail) stayFail = q.stayfail === "1";
      if (q.stayon) { const who = people.find((x) => x.username === q.stayon); if (who) who.stay = true; }
      if (q.staffonly) staffOnlyFlag = q.staffonly === "1";
      if (q.team500) team500 = q.team500 === "1";
      if (q.team403) team403 = q.team403 === "1";
      if (q.detailfail) detailFail = Number(q.detailfail);
      if (q.contact404) contact404 = q.contact404 === "1";
      if (q.delfail) delFail = q.delfail === "0" ? "" : q.delfail;
      if (q.teamlayout404) teamLayout404 = q.teamlayout404 === "1";
      if (q.teamlayout === "get") return send(res, 200, { value: teamLayout });
      if (q.noemail) people.find((x) => x.id === Number(q.noemail)).email = null;
      if (q.importbad) importBad = q.importbad === "1";
      if (q.importfail) importFail = q.importfail === "1";
      if (q.importconflict) importConflict = q.importconflict === "1";
      if (q.g435 === "1" && !g435) {
        g435 = true;
        people.push(person(nextId++, "leon", "Leon Chen", [], { role: "superadmin", email: "leon@zztest.example", phone: "(702) 555-0100" }));
      }
      if (q.g435owner) g435owner = q.g435owner === "1";
      if (q.g435stale) g435stale = q.g435stale === "1";
      if (q.hrphone) people.find((x) => x.id === Number(q.hrphone)).hr_phone = "(702) 555-0199";
      if (q.g212 === "1" && !g212) {
        g212 = true;
        // 司机账号（不在 /api/team/members，只在 /api/users）；admin 角色的邀请（SA-6）；含 settings.schedule 的邀请（SA-2，admin 没这一项）。
        people.push(person(nextId++, "zz.driver", "ZZ Test Driver", [], { role: "driver", email: null }));
        people.push(person(nextId++, "__pending_admin0001", null, ADMIN, { role: "admin", invite_used: false, is_active: false, email: null }));
        people.push(person(nextId++, "__pending_sched0001", null, [...STAFF, "settings.schedule"], { invite_used: false, is_active: false, email: null }));
      }
      if (q.g397 === "1" && !g397) {
        g397 = true;
        people.push(person(77, "David_H", "David H", ADMIN, { role: "admin" }));
      }
      if (q.frfail) frFail = q.frfail === "1";
      if (q.hr === "get") return send(res, 200, hr);
      if (q.log) return send(res, 200, log);
      return send(res, 200, { ok: true });
    }
    log.push(`${m} ${p} ${raw}`);
    // G203 第二批：共用读接口（后端 f76d5e9），只给 Super Admin。
    if (p === "/api/team/action-log") return send(res, 200, { next_cursor: null, entries: [
      ...extraLog,
      { id: "2-1", at: "2026-10-28T17:00:00+00:00", by: "Annie Z", action: "update", label: "Grace Liu", what: "Team", from: "Ops", to: "Sales" },
      { id: "1-1", at: "2026-10-27T17:00:00+00:00", by: "Max", action: "update", label: "Ben", what: "Display name", from: "Benny", to: "Ben" },
    ] });
    // Team ⬆ Import（全站通用导入，preview ③-1）：后端还没有，照 types/bulk-import.ts 的标准形状模拟。
    if (p === "/api/team/contacts/import/preview" || p === "/api/team/contacts/import/commit") {
      if (viewer !== "superadmin") return send(res, 403, { detail: "Superadmin access required" });
      if (!/filename="team-import.csv"/.test(raw)) return send(res, 400, { detail: "No file uploaded" });
      if (p.endsWith("/preview")) {
        if (importBad) return send(res, 400, { detail: "Missing column: Username." });
        const R = (row, status, id, values, o = {}) => ({ row, status, id, values, before: o.before || {}, changed: o.changed || [], blanked: o.blanked || [], errors: o.errors || [] });
        const rows = [
          R(2, "update", 2, { username: "grace", name: "Grace Liu", email: "grace@example.com", phone: "(702) 555-0142" }, { before: { phone: "" }, changed: ["phone"] }),
          R(3, "update", 7, { username: "ben", name: "Ben Staff", email: "ben.new@example.com", phone: "" }, { before: { email: "ben@example.com" }, changed: ["email"], blanked: ["phone"] }),
          R(4, "unchanged", 3, { username: "kevin", name: "Kevin Ho", email: "kevin@example.com", phone: "" }),
          R(5, "error", 4, { username: "mia", name: "Mia Chen", email: "kevin@example.com", phone: "" }, { errors: [{ field: "email", message: "That email address is already used by Kevin Ho (@kevin)." }] }),
          // 后端 64（task/team-contacts-import 3953c04b）的原话：对不上的人 field = "username"；文件里重复 field = null。
          R(6, "error", null, { username: "sofya", name: "", email: "s@example.com", phone: "" }, { errors: [{ field: "username", message: "No one with username “sofya”. Did you mean sofia (Sofia Ruiz)? Fix it in the file and upload again." }] }),
          R(7, "error", 8, { username: "chloe", name: "Chloe Staff", email: "", phone: "555-01" }, { errors: [{ field: "phone", message: "Phone number looks wrong. Use 10 digits, or + and the country code." }] }),
          R(8, "error", null, { username: "", name: "Nobody", email: "n@example.com", phone: "" }, { errors: [{ field: "username", message: "Username is required." }] }),
          R(9, "error", 9, { username: "ethan", name: "Ethan Staff", email: "ben.new@example.com", phone: "" }, { errors: [{ field: "email", message: "That email address is already used by Ben Staff (@ben) in row 3 of this file." }] }),
          R(10, "error", 2, { username: "grace", name: "Grace Liu", email: "", phone: "" }, { errors: [{ field: null, message: "Repeated above — skipped." }] }),
          R(11, "error", 10, { username: "fiona", name: "Fiona Staff", email: "", phone: "(702) 555-0100" }, { errors: [{ field: "phone", message: "Mobile comes from Human Resource — change it there." }] }),
        ];
        // status 只有 update / unchanged / error（Team 导入不建账号，没有 new）。
        return send(res, 200, { columns: ["username", "name", "email", "phone"], rows, counts: { new: 0, update: 2, unchanged: 1, error: 7 } });
      }
      if (importFail) return send(res, 500, { detail: "Database is busy" });
      // 后端 64 原话：两个人同时改到同一个 email（唯一约束）⇒ 409，整份回滚。
      if (importConflict) return send(res, 409, { detail: "Someone changed an email address while this file was being saved. Nothing was saved — check the preview again." });
      people.find((x) => x.id === 2).phone = "(702) 555-0142";
      people.find((x) => x.id === 7).email = "ben.new@example.com";
      // 每人一条 action_log，action "import"（Team 日志面板读得到）。
      extraLog.unshift({ id: `${20 + extraLog.length}-1`, at: "2026-10-30T21:00:00+00:00", by: "Annie Z", action: "import", label: "grace", what: "Mobile", from: "", to: "(702) 555-0142" });
      extraLog.unshift({ id: `${20 + extraLog.length}-1`, at: "2026-10-30T21:00:00+00:00", by: "Annie Z", action: "import", label: "ben", what: "Email", from: "ben@example.com", to: "ben.new@example.com" });
      return send(res, 200, { created: 0, updated: 2, unchanged: 1, skipped: 7 });
    }
    const body = raw ? JSON.parse(raw) : null;
    if (viewer === "anon") return send(res, 401, { detail: "Authentication required" });
    // 后端 92：GET → {key, value}；PUT {value: "<JSON 字符串>"} → staff 200 {ok:true}，partner 403。
    if (p === "/api/user-prefs/team_list_layout") {
      if (teamLayout404) return send(res, 404, { detail: "Not Found" });
      if (m === "GET") return send(res, 200, { key: "team_list_layout", value: teamLayout });
      if (m === "PUT") {
        if (viewer === "partner") return send(res, 403, { detail: "Not available for partner accounts." });
        teamLayout = body && typeof body.value === "string" ? body.value : null;
        return send(res, 200, { ok: true });
      }
    }
    if (p === "/api/me") {
      return send(res, 200, { id: viewer === "superadmin" ? 1 : 2, username: viewer === "superadmin" ? "annie" : "grace",
        display_name: "Viewer", initials: "VW", role: viewer, is_admin: true, is_superadmin: viewer === "superadmin", is_supervisor: true,
        ...(g397 ? (() => { const fr = fieldRolesOf(people.find((x) => x.id === viewerId())); return { field_roles: fr, field_pages: fr.map((k) => ({ kind: k, path: "/" + k })) }; })() : {}) });
    }

    // G212 ②：只返回生效的勾（同后端 Qd 拦截用的那份）。
    if (g212 && p === "/api/me/permissions" && m === "GET") {
      return send(res, 200, { is_superadmin: viewer === "superadmin", default_home: null,
        permissions: ownItems().map((code) => ({ code, module: code.split(".")[0], wired: true })) });
    }

    if (p.startsWith("/api/team/")) {
      if (team500) return send(res, 500, { detail: "Internal Server Error" });
      // G212 B6：admin 也能用 Team 页（读 + 按层级写）；部门邮箱职责、导入只给 Super Admin。
      const adminOk = g212 && viewer === "admin" && !p.startsWith("/api/team/contacts");
      if (team403 || (viewer !== "superadmin" && !adminOk)) return send(res, 403, { detail: "Superadmin access required" });
      // G397：两个新接口只挂 require_superadmin，不走 team_tiers（Super Admin 那一行、给自己也能设）。
      const frm = g397 && p.match(/^\/api\/team\/members\/(\d+)\/(hr-candidates|field-roles)$/);
      if (frm) {
        if (viewer !== "superadmin") return send(res, 403, { detail: "Superadmin access required" });
        const who = people.find((x) => x.id === Number(frm[1]));
        if (!who || ["driver", "guide"].includes(who.role)) return send(res, 404, { detail: "Member not found" });
        if (frm[2] === "hr-candidates" && m === "GET")
          return send(res, 200, hr.filter((h) => h.user_id === null || h.user_id === who.id).sort((a, b) => a.name.localeCompare(b.name))
            .map((h) => ({ id: h.id, name: h.name, position: h.position, linked_to_this_member: h.user_id === who.id })));
        if (frm[2] === "field-roles" && m === "PUT") {
          if (frFail) { frFail = false; return send(res, 400, { detail: 'That HR record is already linked to another login account ("jlee2"). Unlink it there first.' }); }
          // 7e 最终 5 句（原文）：partner / 停用（只在勾选时）/ 没选档案 / 档案没了 / 档案已连别人。
          if (who.role === "partner") return send(res, 400, { detail: "An external partner account cannot be a driver or guide." });
          if ((body.driver || body.guide) && !who.is_active) return send(res, 400, { detail: "This login account is disabled. Re-enable it first." });
          const cur = linkedHr(who.id);
          if (body.driver || body.guide) {
            const hid = body.hr_profile_id ?? cur?.id;
            if (!hid) return send(res, 400, { detail: "Pick this person's HR record first." });
            const h = hr.find((x) => x.id === hid);
            if (!h) return send(res, 400, { detail: "That HR record no longer exists." });
            if (h.user_id !== null && h.user_id !== who.id) {
              const o = people.find((x) => x.id === h.user_id);
              return send(res, 400, { detail: `That HR record is already linked to another login account ("${o ? o.username : "someone"}"). Unlink it there first.` });
            }
            if (cur && cur.id !== h.id) cur.user_id = null;
            h.user_id = who.id;
            h.position = POS(body.driver, body.guide);
          } else if (cur) {
            cur.position = "";
            cur.user_id = null;
          }
          return send(res, 200, { ok: true, field_roles: fieldRolesOf(who), hr_profile: hrProfileOf(who.id) });
        }
      }
      if (g212 && viewer === "admin") {
        const tm = p.match(/^\/api\/team\/members\/(\d+)/);
        const who = tm && people.find((x) => x.id === Number(tm[1]));
        if (who && who.role === "superadmin") return send(res, 404, { detail: "Member not found" });
        if (who && m !== "GET" && blockReason(who)) return send(res, 403, { detail: blockReason(who) });
        if (tm && m === "PUT" && !p.endsWith("/contact") && !p.endsWith("/account-type")) {
          const own = ownItems();
          const want = new Set(body.items || []);
          const diff = [...new Set([...who.items, ...want])].filter((c) => who.items.includes(c) !== want.has(c) && !own.includes(c)).sort();
          if (diff.length) return send(res, 400, { detail: `You can only give or take away permissions you have yourself: ${diff.join(", ")}` });
        }
        if (p === "/api/team/members" && m === "GET")
          return send(res, 200, people.filter((x) => x.role !== "superadmin" && !["driver", "guide"].includes(x.role)).map(row));
      }
      if (p === "/api/team/guide-candidates" && m === "GET" && guideOn) return send(res, 200, { items: require("./guides-data.js").candidates });
      if (p === "/api/team/members" && m === "POST" && guideOn && body.account_type === "guide") {
        const extra = ["items", "duties", "team_ids", "home_path"].filter((k) => k in body);
        if (extra.length) return send(res, 400, { detail: `Guide accounts do not take ${extra.join(", ")}.` });
        if (!body.hr_profile_id) return send(res, 400, { detail: "Choose the guide's HR record." });
        if (!body.username || body.username.length < 3) return send(res, 400, { detail: "Username must be at least 3 characters." });
        if (!body.password || body.password.length < 6) return send(res, 400, { detail: "Password must be at least 6 characters." });
        const cand = require("./guides-data.js").candidates.find((c) => c.hr_profile_id === body.hr_profile_id);
        const role = cand.position === "both" ? "driver" : "guide";
        people.push({ id: nextId, username: body.username, display_name: cand.name, role, is_active: true, invite_used: true, items: [], duties: [], team_ids: [] });
        return send(res, 201, { ok: true, id: nextId++, member: { role, account_type: "guide" } });
      }
      if (p === "/api/team/catalog" && m === "GET") {
        const out = {
          modules: MODULES.map(([code, display_name, items]) => {
            const its = items.map(([c, n, d]) => ({ code: c, display_name: n, description: d || "", wired: WIRED_ITEMS.has(c), ...(staffOnlyFlag ? { staff_only: STAFF_ONLY.has(c) } : {}) }));
            return { code, display_name, wired: its.every((i) => i.wired), items: its };
          }),
          duties: DUTIES.map(([code, display_name]) => ({ code, display_name, description: "" })),
          teams: TEAMS,
        };
        if (!nodefault) out.default_items = STAFF;
        return send(res, 200, out);
      }
      // 司机 / 导游不在 Team 名单（后端 PERM_ROLES），只在 /api/users。
      if (p === "/api/team/members" && m === "GET") return send(res, 200, [...people.filter((x) => !["driver", "guide"].includes(x.role)).map(row), contact]);
      if (p === "/api/team/members" && m === "POST") {
        if (!body.username || body.username.length < 3) return send(res, 400, { detail: "Username must be at least 3 characters." });
        if (people.some((x) => x.username.toLowerCase() === body.username.toLowerCase())) return send(res, 400, { detail: "That username is already taken. Please choose another." });
        if (!body.password || body.password.length < 6) return send(res, 400, { detail: "Password must be at least 6 characters." });
        if (badType(body)) return send(res, 400, { detail: badTypeText() });
        if (wlHasPerms(body)) return send(res, 400, { detail: WL_NO_PERMS });
        const err = validate(body);
        if (err) return send(res, 400, { detail: err });
        const np = person(nextId++, body.username, body.display_name || body.username, [], { role: body.account_type === "partner" || body.account_type === "white_label" ? body.account_type : "staff", email: body.email ?? null, phone: body.phone ?? null });
        apply(np, np.role === "partner" ? { ...body, items: stripSend(body.items) } : body);
        people.push(np);
        return send(res, 201, { ok: true, id: np.id, member: detail(np) });
      }
      if (p === "/api/team/invites" && m === "POST") {
        if (badType(body)) return send(res, 400, { detail: badTypeText() });
        if (wlHasPerms(body)) return send(res, 400, { detail: WL_NO_PERMS });
        const err = validate(body);
        if (err) return send(res, 400, { detail: err });
        const token = "tptok" + nextId;
        const np = person(nextId++, "__pending_" + token, null, [], { invite_used: false, is_active: false, email: body.email ?? null, phone: body.phone ?? null, role: body.account_type === "partner" || body.account_type === "white_label" ? body.account_type : "staff" });
        apply(np, np.role === "partner" ? { ...body, items: stripSend(body.items) } : body);
        people.push(np);
        return send(res, 201, { ok: true, id: np.id, invite_url: "http://127.0.0.1:" + MOCK_PORT + "/register/" + token, invite_token: token, member: detail(np) });
      }
      const mm = p.match(/^\/api\/team\/members\/(\d+)$/);
      if (mm) {
        const who = people.find((x) => x.id === Number(mm[1]));
        if (!who) return send(res, 404, { detail: "Member not found" });
        if (m === "GET" && who.id === detailFail) return send(res, 500, { detail: "Internal Server Error" });
        if (m === "GET") return send(res, 200, detail(who));
        if (m === "PUT") {
          if (who.role === "superadmin") return send(res, 403, { detail: "A Super Admin account cannot be edited here" });
          if ((body.items || []).includes("FAIL")) return send(res, 400, { detail: "Unknown permission item(s): FAIL" });
          // 后端 8a 安全修补：partner 不能有职责，带了 duties 就 400。
          if (who.role === "partner" && body.duties !== undefined) return send(res, 400, { detail: "External partner accounts cannot have notification duties." });
          if (who.role === "white_label" && ((body.items || []).length || (body.duties || []).length)) return send(res, 400, { detail: WL_NO_PERMS });
          const err = validate(body);
          if (err) return send(res, 400, { detail: err });
          const beforeItems = [...who.items];
          apply(who, who.role === "partner" ? { ...body, items: stripSend(body.items) } : body);
          if (!who.invite_used && !sameSet(beforeItems, who.items)) who.tokv = (who.tokv || 0) + 1;
          return send(res, 200, { ok: true, member: detail(who) });
        }
      }
      // staff 联络方式（前端提给后端的形状）：格式不对 / email 重了 400 {detail: {field, message}}；有 HR 档案的不收 phone。
      const ctm = p.match(/^\/api\/team\/members\/(\d+)\/contact$/);
      if (ctm && m === "PUT") {
        const who = people.find((x) => x.id === Number(ctm[1]));
        // 后端 G219（acbae995）：账号不在了也是 {field, message}，status 404。
        if (!who || contact404) { contact404 = false; return send(res, 404, { detail: { field: "email", message: "That account is not on the Team page any more. Reload the page." } }); }
        if (g435 && who.role === "superadmin" && (!g435owner || g435stale)) return send(res, 403, { detail: OWNER_ONLY });
        const email = body.email;
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(res, 400, { detail: { field: "email", message: "Email address looks wrong." } });
        const other = email && people.find((x) => x.id !== who.id && (x.email || "").toLowerCase() === email.toLowerCase());
        if (other) return send(res, 400, { detail: { field: "email", message: `That email address is already used by ${other.display_name} (@${other.username}).` } });
        who.email = email;
        if ("phone" in body) who.phone = body.phone;
        return send(res, 200, { ok: true, member: detail(who) });
      }
      // 切换账号类型（后端 8a）：只 superadmin 能调；勾选不动；partner → staff 一律 role=staff。
      const am = p.match(/^\/api\/team\/members\/(\d+)\/account-type$/);
      if (am && m === "PUT") {
        const who = people.find((x) => x.id === Number(am[1]));
        if (typeFail) { typeFail = false; return send(res, 404, { detail: "Member not found" }); }
        if (!who) return send(res, 404, { detail: "Member not found" });
        if (who.role === "superadmin") return send(res, 403, { detail: "A Super Admin account cannot be edited here" });
        if (!TYPES().includes(body.account_type)) return send(res, 400, { detail: badTypeText() });
        const wasPartner = who.role === "partner";
        if (!who.invite_used && typeOf(who) !== body.account_type) who.tokv = (who.tokv || 0) + 1;
        // White Label（后端 a6）：切成 white_label 清空勾和职责；切出自动解绑公司。
        if (body.account_type === "white_label") {
          who.role = "white_label"; who.items = []; who.duties = [];
          return send(res, 200, { ok: true, member: detail(who) });
        }
        if (who.role === "white_label") { who.operator_id = null; who.role = "staff"; }
        if (body.account_type === "partner") {
          who.role = "partner";
          who.items = stripSend(who.items).sort();
        } else if (who.role === "partner") who.role = "staff";
        return send(res, 200, { ok: true, member: detail(who) });
      }
      // White Label（后端 a6）：公司名单 / 绑公司，只 Super Admin（上面已挡 403）。
      if (wl && p === "/api/team/partner-operators" && m === "GET") return send(res, 200, { items: OPERATORS });
      const om = wl && p.match(/^\/api\/team\/members\/(\d+)\/operator$/);
      if (om && m === "PUT") {
        const who = people.find((x) => x.id === Number(om[1]));
        if (!who) return send(res, 404, { detail: "Member not found" });
        if (who.role === "superadmin") return send(res, 403, { detail: "A Super Admin account cannot be edited here" });
        if (opFail) { opFail = false; return send(res, 400, { detail: "Unknown partner company." }); }
        if (who.role !== "white_label") return send(res, 400, { detail: "Only a White Label account can be linked to a partner company." });
        if (body.operator_id !== null && !OPERATORS.some((o) => o.id === body.operator_id)) return send(res, 400, { detail: "Unknown partner company." });
        who.operator_id = body.operator_id;
        return send(res, 200, { ok: true, member: detail(who) });
      }
      const sm = stay && p.match(/^\/api\/team\/members\/(\d+)\/stay-signed-in$/);
      if (sm && m === "PUT") {
        if (viewer !== "superadmin") return send(res, 403, { detail: "Superadmin access required" });
        const who = people.find((x) => x.id === Number(sm[1]));
        if (!who) return send(res, 404, { detail: "Member not found" });
        if (typeof body.on !== "boolean") return send(res, 422, { detail: "on must be true or false" });
        if (stayFail) { stayFail = false; return send(res, 400, { detail: STAY_400 }); }
        if (body.on && !stayAllowedOf(who)) return send(res, 400, { detail: STAY_400 });
        who.stay = body.on;
        return send(res, 200, { id: who.id, stay_signed_in: body.on && stayAllowedOf(who) });
      }
      const cm = p.match(/^\/api\/team\/contacts\/(\d+)\/duties$/);
      if (cm && m === "PUT") {
        if (Number(cm[1]) !== contact.id) return send(res, 404, { detail: "Department contact not found" });
        // 后端按职责的 sort_order 排（不是按字母）。
        contact.duties = DUTIES.map((x) => x[0]).filter((c) => body.duties.includes(c));
        return send(res, 200, { ok: true, duties: contact.duties });
      }
    }

    // 合并后的 Team 页：名单从 /api/users 读（同一批人），Super Admin 再并进 /api/team。
    if (p === "/api/users" && m === "GET") {
      if (viewer === "anon") return send(res, 401, { detail: "Authentication required" });
      return send(res, 200, people.map((x) => ({ id: x.id, username: x.username, display_name: x.display_name,
        initials: null, role: x.role, is_active: x.is_active, invite_used: x.invite_used, invite_token: x.invite_used ? null : tokenOf(x),
        created_by: "annie", created_at: "2026-09-27T03:30:00+00:00", team_ids: x.team_ids, is_self: g212 ? x.id === viewerId() : x.id === 1,
        // G212 ①：/api/users 每行也带（同一个判断）；admin 看司机 / 导游 = true。
        ...(g212 ? { can_edit: blockReason(x) === null, edit_block_reason: blockReason(x) } : {}) })));
    }
    // 彻底删除（后端 G212 DELETE /api/users/{id}，3d 269c3ae）：delfail=linked / self / super / 403 / 404 照后端原话回错。
    const um = p.match(/^\/api\/users\/(\d+)(\/deactivate)?$/);
    if (um && (m === "DELETE" || (m === "POST" && um[2]))) {
      const who = people.find((x) => x.id === Number(um[1]));
      if (!who) return send(res, 404, { detail: "User not found" });
      if (m === "DELETE") {
        const DEL_FAIL = {
          linked: g212
            ? [409, `${who.display_name} is still linked to 3 task handovers and 12 Dispatch assignments, so the account cannot be deleted. Deactivate it instead, or reassign those first.`]
            : [400, "This account is still linked to dispatch or task records, so it cannot be deleted. Deactivate it instead."],
          self: [400, "Cannot delete yourself"],
          super: [400, "Cannot delete a superadmin account"],
          403: [403, "Superadmin access required"],
          404: [404, "User not found"],
        }[delFail];
        if (DEL_FAIL) return send(res, DEL_FAIL[0], { detail: DEL_FAIL[1] });
        people = people.filter((x) => x !== who);
        return send(res, 200, { ok: true });
      }
      who.is_active = false;
      extraLog.unshift({ id: `${10 + extraLog.length}-1`, at: "2026-10-30T20:00:00+00:00", by: "Annie Z", action: "update", label: who.username, what: "Status", from: "Active", to: "Inactive" });
      return send(res, 200, { ok: true });
    }
    // G212 B4：恢复也记进 Team 的 Action Log。
    const ra = p.match(/^\/api\/users\/(\d+)\/reactivate$/);
    if (ra && m === "POST") {
      const who = people.find((x) => x.id === Number(ra[1]));
      if (!who) return send(res, 404, { detail: "User not found" });
      who.is_active = true;
      extraLog.unshift({ id: `${10 + extraLog.length}-1`, at: "2026-10-30T20:00:00+00:00", by: "Annie Z", action: "update", label: who.username, what: "Status", from: "Inactive", to: "Active" });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/admin/teams" && m === "GET") return send(res, 200, TEAMS.map((t) => ({ ...t, description: null, member_count: 0, created_at: null })));
    if (p === "/api/users/invite" && m === "POST") return send(res, 200, { invite_url: "http://127.0.0.1:" + MOCK_PORT + "/register/basic1", invite_token: "basic1" });
    const rm = p.match(/^\/api\/users\/(\d+)\/role$/);
    if (rm && m === "POST") {
      const who = people.find((x) => x.id === Number(rm[1]));
      if (g212 && viewer === "admin") {
        if (blockReason(who)) return send(res, 403, { detail: blockReason(who) });
        if (lvl(body.role) >= lvl("admin")) return send(res, 400, { detail: "You can only give a role below your own." });
      }
      who.role = body.role;
      return send(res, 200, { ok: true, role: body.role });
    }
    send(res, 404, { detail: "Not Found" });
  });
}).listen(MOCK_PORT, () => console.log("mock on " + MOCK_PORT));
