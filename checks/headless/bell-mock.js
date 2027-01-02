// 顶栏铃铛（Annie 2027-01-01）的模拟后端：提醒 / 交接 / 轻接口 / 身份自己答，页面别的数据原样转给现成的模拟
//   （/morning-pickup 用 mt、/tour-confirmation 用 tt、/tickets-reminder 用 tk；其余用 mt），/dispatch 用 da；各在 MOCK_PORT+21…+24 上由本进程起。
// 控制：POST /__ctl {urgent: [急事], takeDelay, takeFail, upstream, role, codes, noticeVis, bell404, bellFail, noticesFail, slow, reset…}；GET /__log（只记自己答的）。
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const PORT = Number(process.env.MOCK_PORT) || 8799;
const UP = { mt: PORT + 21, tt: PORT + 22, tk: PORT + 23, da: PORT + 24 };
const kids = Object.entries(UP).map(([name, port]) =>
  spawn(process.execPath, [path.join(__dirname, `${name}-mock.js`)], { env: { ...process.env, MOCK_PORT: String(port) }, stdio: "ignore" }));
const stop = () => kids.forEach((k) => { try { k.kill(); } catch {} });
process.on("exit", stop);
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

// 「今天」的提醒：离现在不远，但不落到昨天（洛杉矶 0 点后跑也不会）。
const laDay = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const ago = (min) => {
  let t = Date.now() - min * 60_000;
  while (laDay(t) !== laDay(Date.now())) t += 60_000;
  return new Date(t).toISOString();
};
const DEF = { upstream: "mt", role: "staff", codes: null, noticeVis: "staff", bell404: false, bellFail: false, noticesFail: false, fail401: false, slow: 0, empty: false, many: 0, supervisor: false, urgent: [], takeDelay: 0, takeFail: false, userId: 1 };
let ctl, notices, tasks, log = [];
function reset() {
  ctl = { ...DEF };
  const n = (id, kind, title, body, min, more = {}) => ({ id, kind, title, body, created_at: ago(min), href: null, read: false, ref: null, can_got_it: true, can_wont_send: false, ...more });
  const send = { can_got_it: false, can_wont_send: true };
  notices = [
    n(1, "hoover_not_sent", "Hoover Dam · 2 guests not sent", "Send it by hand in Dispatch.", 5, { href: "/dispatch?date=2027-01-01&tab=send", ...send }),
    n(2, "message", "ZZ Test Ben sent you a message", "Can you check bus 3?", 20, { ref: { kind: "message", message_id: 77, from_user_id: 9, from_display_name: "ZZ Test Ben" } }),
    n(3, "operation_report", "Accident logged: ZZ Bus 3", "Minor scrape in the hotel driveway.", 30, { href: "/daily-report?id=12" }),
    n(4, "unsent_order", "ZZ Test new order R0001", "Not sent yet.", 2, { href: "/manifests/confirmations?order=R0001", ...send }),
    n(5, "pickup_missing", "Pickup location missing · R0002", "Add the hotel, then send.", 40, { href: "/orders/R0002?tour_date=2027-01-02", ...send }),
    // 以前没读的通知类：Dashboard 和铃铛都不列，数字也不算。
    { ...n(6, "operation_report", "Old accident report", "Three days ago.", 0), created_at: new Date(Date.now() - 3 * 864e5).toISOString() },
  ];
  tasks = [{
    id: 501, template_id: null, title: "ZZ Check Shuttle", role: null, assigned_to_username: "zzv", assigned_to_display_name: "ZZ Veronica",
    priority: "high", due_at: null, frequency: "daily", due_note: "", done: false, done_by_username: null, done_by_display_name: null, done_at: null,
    link_href: null, link_label: null,
    pass_over: { from_username: "zzv", from_display_name: "ZZ Veronica", from_role: null, to_username: "zztest", to_display_name: "ZZ Test", note: "Text the guide", at: new Date(Date.now() - 50 * 60_000).toISOString(), accepted_at: null, accepted_by_username: null, accepted_by_display_name: null },
  }];
}
reset();
const ALL = ["dashboard.view", "tasks.view_own", "orders.view", "tour.view", "tickets.view", "morning.view", "messages.view", "schedule.view"];
const codes = () => ctl.codes ?? ALL;
const list = () => [
  ...(ctl.empty ? [] : notices),
  ...Array.from({ length: ctl.many }, (_, i) => ({ id: 900 + i, kind: "operation_report", title: `ZZ many ${i}`, body: "Row", created_at: ago(60), href: "/daily-report?id=1", read: false, ref: null, can_got_it: true, can_wont_send: false })),
];
const pending = () => (ctl.empty || ctl.supervisor ? [] : tasks.filter((t) => !t.pass_over.accepted_at));
// 铃铛数和 view=bell 的列表同一份条件（G528 方案第 3 节）。
const inBell = (x) => !x.read && x.kind !== "unsent_order" && (x.kind === "message" || !x.can_got_it || laDay(Date.parse(x.created_at)) === laDay(Date.now()));
const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const buf = Buffer.concat(chunks);
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p === "/__log") return json(res, 200, log);
  if (p === "/__ctl") {
    const b = JSON.parse(buf.toString() || "{}");
    if (b.reset) reset();
    if (b.clearLog) log = [];
    if (b.da) {
      await fetch(`http://127.0.0.1:${UP.da}/__ctl`, { method: "POST", body: JSON.stringify(b.da) });
      delete b.da;
    }
    Object.assign(ctl, b);
    return json(res, 200, ctl);
  }
  // G528 急事：popup = 在班而且没人（有效）接手。ctl.urgent 一项：{id, kind, duty=true, taken}；taken: {name, at, mine, minsAgo}。
  const WORDS = {
    hoover_not_sent: { title: "Hoover Dam not sent", what: "2 orders, 2 drivers, 1 guide", how_to: "Tick Send manually, then click Preview & send.", link: "/dispatch?date=2027-01-01&tab=send&at=auto", link_label: "Open Dispatch", notice_id: 1, counts: { orders: 2, drivers: 2, guides: 1 } },
    pickup_missing: { title: "R0002 not sent", what: "No pickup location", how_to: "Add it in Rezdy, click Refresh from Rezdy, then Send tour confirmation.", link: "/orders/R0002?tour_date=2027-01-02", link_label: "Open order", notice_id: 5, counts: null },
    pickup_time_choice: { title: "R0003 not sent", what: "Two different pickup times", how_to: "Choose the right one on the order.", link: "/orders/R0003?tour_date=2027-01-02", link_label: "Open order", notice_id: 71, counts: null },
  };
  const wire = (u) => {
    const t = u.taken ? { name: u.taken.name, at: new Date(Date.now() - (u.taken.minsAgo ?? 0) * 60_000).toISOString(), mine: !!u.taken.mine, expired: (u.taken.minsAgo ?? 0) >= 10 } : null;
    return { id: u.id, kind: u.kind, ...WORDS[u.kind], order_number: null, tour_date: "2027-01-02", since: ago(11), popup: u.duty !== false && (!t || t.expired), taken: t };
  };
  const mine = p === "/api/me" || p === "/api/me/permissions" || p === "/api/settings/dashboard-widgets" || p.startsWith("/api/notices") || p.startsWith("/api/tasks/today") || p.startsWith("/api/team/messages/");
  if (!mine) {
    const port = UP[ctl.upstream] ?? UP.mt;
    const up = http.request({ host: "127.0.0.1", port, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on("error", () => json(res, 502, { detail: "upstream mock down" }));
    return up.end(buf);
  }
  log.push({ method: req.method, path: p, search: url.search, body: buf.toString() });
  const sup = ctl.role === "superadmin";
  if (p === "/api/me") return json(res, 200, { id: ctl.userId, username: "zztest", display_name: "ZZ Test", initials: "ZT", role: ctl.role, is_admin: sup || ctl.role === "admin", is_superadmin: sup, is_supervisor: false });
  if (p === "/api/me/permissions") return json(res, 200, { is_superadmin: sup, permissions: codes().map((code) => ({ code, module: code.split(".")[0], wired: true })), default_home: "/dashboard" });
  if (p === "/api/settings/dashboard-widgets") return json(res, 200, { readable: true, widgets: [{ key: "dashboard_notice", label: "Notice", visibility: ctl.noticeVis, default: "staff", visible_to_me: ctl.noticeVis === "staff" || sup }] });
  if (ctl.fail401) return json(res, 401, { detail: "Authentication required" });
  if (p === "/api/notices/bell") {
    if (ctl.bell404) return json(res, 404, { detail: "Not Found" });
    if (ctl.bellFail) return json(res, 500, { detail: "mock: down" });
    if (ctl.role === "partner") return json(res, 403, { detail: "No permission" });
    const n = list().filter(inBell).length + pending().length + ctl.urgent.filter((u) => !list().some((x) => x.id === WORDS[u.kind].notice_id)).length;
    return json(res, 200, { now: new Date().toISOString(), bell_count: n, urgent: ctl.urgent.map(wire) });
  }
  const take = /^\/api\/notices\/urgent\/(\d+)\/take$/.exec(p);
  if (take) {
    if (ctl.takeDelay) await new Promise((r) => setTimeout(r, ctl.takeDelay));
    if (ctl.takeFail) return json(res, 500, { detail: "Server is busy." });
    const u = ctl.urgent.find((x) => x.id === Number(take[1]));
    if (!u) return json(res, 404, { detail: "Not found" });
    if (!u.taken || (u.taken.minsAgo ?? 0) >= 10) u.taken = { name: "ZZ Test", mine: true, minsAgo: 0 };
    return json(res, 200, wire(u));
  }
  if (p === "/api/notices" && req.method === "GET") {
    if (ctl.slow) await new Promise((r) => setTimeout(r, ctl.slow));
    if (ctl.noticesFail) return json(res, 500, { detail: "mock: down" });
    const rows = list().filter((x) => (url.searchParams.get("view") === "bell" ? inBell(x) : !x.read));
    return json(res, 200, { unread_count: rows.length, notices: rows });
  }
  const read = /^\/api\/notices\/(\d+)\/read$/.exec(p);
  if (read) {
    const hit = notices.find((x) => x.id === Number(read[1]));
    if (hit && !hit.can_got_it) return json(res, 409, { detail: "This notice closes when it is sent." });
    if (hit) hit.read = true;
    return json(res, 200, { ok: true });
  }
  const acc = /^\/api\/tasks\/today\/(\d+)\/accept$/.exec(p);
  if (acc) {
    const t = tasks.find((x) => x.id === Number(acc[1]));
    t.pass_over = { ...t.pass_over, accepted_at: new Date().toISOString(), accepted_by_username: "zztest", accepted_by_display_name: "ZZ Test" };
    t.assigned_to_username = "zztest";
    return json(res, 200, t);
  }
  if (p === "/api/tasks/today") {
    if (!sup && !codes().includes("tasks.view_own")) return json(res, 403, { detail: "No permission" });
    return json(res, 200, { date: laDay(Date.now()), now: new Date().toISOString(), is_supervisor_view: ctl.supervisor, me: { username: "zztest", display_name: "ZZ Test", role: null, shift_start: null, shift_end: null }, shifts: [], tasks: tasks.filter((t) => t.pass_over.accepted_at), pending_pass_overs: pending(), pass_over_notices: [] });
  }
  if (p.startsWith("/api/team/messages/")) return json(res, 200, { ok: true, id: 78 });
  return json(res, 404, { detail: "mock: not found" });
}).listen(PORT, () => console.log("bell mock on", PORT));
