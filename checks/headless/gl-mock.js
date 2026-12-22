// 模拟后端：White Label 合作方的 Morning Pickup 页（Annie 2026-12-22「Gray Line 页动手」，preview A1Fq2p3oHwqVPLjmZBNgU8 v2）
// + White Label 账号的外框 / 登录落地 + Team 页 White Label 第三类。
// 形状 = 后端子窗口-c9 app/routers/partner.py + app/services/partner_tracking.py（WIP f70e636e），错误原话照抄后端；
// Team 接口（后端 a6）转给 tp-mock（MOCK_PORT+12，本进程起，带 wl=1）。
// 控制：POST /__ctl {reset, clearLog, role: white_label|superadmin|admin|staff|partner, linked, live, notesFail}；GET /__log（本模拟管的请求）。
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const PORT = Number(process.env.MOCK_PORT) || 8799;
const TP_PORT = PORT + 12;
const kid = spawn(process.execPath, [path.join(__dirname, "tp-mock.js")], { env: { ...process.env, MOCK_PORT: String(TP_PORT) }, stdio: "ignore" });
const stopKid = () => { try { kid.kill(); } catch {} };
process.on("exit", stopKid);
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

const NOT_PARTNER = "This page is for White Label accounts only.";
const NOT_LINKED = "This account is not linked to a partner company. Please contact National Park Express.";
const NOT_AVAILABLE = "This page is not available yet.";
const CHOOSE_PARTNER = "Choose a partner company (operator_id).";
const BAD_DATE = "Date must be YYYY-MM-DD.";
const NOT_FOUND = "Order not found.";
const NO_LIVE_MAP = "This bus has no live map.";
const OPERATOR = { id: 2, name: "Gray Line Las Vegas", logo_url: null };

let ctl;
const log = [];
function reset() {
  ctl = { role: "white_label", linked: true, live: true, notesFail: false };
}
reset();

function laToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function shift(ymd, days) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const range = () => { const t = laToday(); return { min: shift(t, -7), max: shift(t, 1), today: t }; };

function row(id, o) {
  return {
    id, order_number: o.order, name: o.name, phone: o.phone || "", email: o.email || "", quantities: o.pax || 1,
    pickup_time: o.time || "6:05 AM", pickup_location: o.loc || "Bellagio – Tour Bus Lobby", driver: o.driver || "ZZ Test Driver A",
    vehicle_no: o.van || "7", tour_short: o.tour || "GC West", samsara_url: "", live_url: o.live === false || o.date !== laToday() ? "" : `http://confirm.example/api/partner/morning-tracking/live-map?order=${o.order}&date=${o.date}`,
    driver_live_van: "7", guest_viewed_at: o.viewed || null, guest_link_stale: false,
    arrived_at: o.arrived || null, left_at: o.left || null, driver_followed: null,
    sms_status: o.sms || "delivered", email_state: o.emailState || "opened",
    checkin_status: o.checkin ? "checked_in" : "pending", checkin_time: o.checkin || null,
    action_taken_by: "", agent_name: "Gray Line Las Vegas",
    notes_count: o.notes ? o.notes.length : 0, latest_note_author: o.notes ? "ZZ Test Staff" : "", latest_note_body: o.notes ? o.notes[o.notes.length - 1] : "",
    latest_note_direction: o.notes ? "staff_note" : "", latest_note_channel: "", notes_unhandled: !!o.unhandled,
    wa_count: o.wa ? 1 : 0, latest_wa_author: "", latest_wa_body: o.wa || "", latest_wa_direction: o.wa ? "sms_in" : "", latest_wa_ts: "",
    wa_unhandled: !!o.wa, wa_is_newer: !!o.wa, wa_in_ts: "", wa_fallback: "",
    live_status: o.bus ? "boarded" : null, live_status_at: null, live_driver: "", live_van: "", ns_unhandled: !!o.ns,
    relay_applicable: true,
    relay_mark: o.relay ? { value: o.relay, label: o.relay === "no_show" ? "No show" : "Picked up", by: "ZZ Test Driver A", role: "relay", vehicle: "Van 12", at: `${o.date}T14:07:00Z` } : null,
    relay_original: null,
    bus_mark: o.bus ? { value: o.bus, label: o.bus === "no_show" ? "No show" : "Boarded", by: "ZZ Test Guide", role: "guide", vehicle: "Bus 7", at: `${o.date}T14:41:00Z` } : null,
    bus_original: null,
  };
}
function rowsFor(date) {
  const t = laToday();
  if (date === t) {
    return [
      row(1001, { date, order: "RZ-ZZ1001", name: "ZZ Test Alpha", phone: "702-555-0111", email: "zz.alpha@example.com", pax: 2, checkin: `${date}T13:58:00Z`, relay: "picked_up", bus: "boarded", notes: ["Lunch – 1 veggie."], arrived: `${date}T14:03:00Z`, left: `${date}T14:08:00Z` }),
      row(1002, { date, order: "RZ-ZZ1002", name: "ZZ Test Bravo", phone: "+44 7700 900123", email: "zz.bravo@example.com", pax: 4, checkin: `${date}T14:01:00Z`, relay: "picked_up", wa: "We are at the door.", time: "6:10 AM", loc: "Caesars Palace – Taxi Line" }),
      row(1003, { date, order: "RZ-ZZ1003", name: "ZZ Test Charlie", phone: "702-555-0113", email: "zz.charlie@example.com", relay: "no_show", ns: true, notes: ["Called twice, no answer."], unhandled: true, van: "9", time: "6:20 AM", loc: "MGM Grand – Lobby", sms: "undelivered", emailState: "failed" }),
      row(1004, { date, order: "RZ-ZZ1004", name: "ZZ Test Delta", phone: "702-555-0114", email: "zz.delta@example.com", pax: 3, van: "9", live: false, time: "6:20 AM", loc: "MGM Grand – Lobby", emailState: "clicked" }),
    ];
  }
  if (date === shift(t, -1)) return [row(2001, { date, order: "RZ-ZZ2001", name: "ZZ Test Yesterday", checkin: `${date}T13:50:00Z`, relay: "picked_up", bus: "boarded" })];
  return [];
}

/** 同后端 partner_tracking.resolve：不能看 ⇒ [status, detail]。 */
function resolve(operatorId) {
  if (ctl.role === "superadmin") {
    if (String(operatorId || "") !== "2") return [400, CHOOSE_PARTNER];
    return null;
  }
  if (ctl.role !== "white_label") return [403, NOT_PARTNER];
  if (!ctl.linked) return [403, NOT_LINKED];
  if (!ctl.live) return [403, NOT_AVAILABLE];
  return null;
}
function parseDate(raw) {
  const r = range();
  if (!raw) return [null, r.today];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return [[400, BAD_DATE]];
  if (raw < r.min || raw > r.max) return [[400, `Date must be between ${r.min} and ${r.max}.`]];
  return [null, raw];
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers });
  res.end(body === undefined ? "" : JSON.stringify(body));
}
function forward(req, res, raw) {
  const up = http.request({ host: "127.0.0.1", port: TP_PORT, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${TP_PORT}` } }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on("error", () => send(res, 502, { detail: "tp-mock down" }));
  up.end(raw);
}

const me = () => {
  const base = { id: 50, username: "zz.grayline", display_name: "ZZ Test Gray Line", initials: "ZG", is_admin: false, is_superadmin: false, is_supervisor: false, field_roles: [] };
  if (ctl.role === "superadmin") return { ...base, id: 1, username: "annie", display_name: "Annie", role: "superadmin", is_admin: true, is_superadmin: true };
  if (ctl.role === "admin") return { ...base, id: 2, username: "zz.admin", display_name: "ZZ Test Admin", role: "admin", is_admin: true };
  if (ctl.role === "staff") return { ...base, id: 9, username: "zz.test", display_name: "ZZ Test Staff", role: "staff" };
  if (ctl.role === "partner") return { ...base, id: 30, username: "ccl", display_name: "CCL Transportation", role: "partner" };
  return { ...base, role: "white_label" };
};

http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    const m = req.method;
    if (p === "/__log") return send(res, 200, log);
    if (p === "/__ctl") {
      const body = raw ? JSON.parse(raw) : {};
      if (body.reset) { reset(); log.length = 0; }
      if (body.clearLog) log.length = 0;
      Object.assign(ctl, Object.fromEntries(Object.entries(body).filter(([k]) => k !== "reset" && k !== "clearLog")));
      return send(res, 200, { ok: true });
    }
    // Team 接口、Users 页：转给 tp-mock（它有自己的 /__control）。
    if (p === "/__control" || p.startsWith("/api/team/") || p.startsWith("/api/users") || p === "/api/admin/teams" || p.startsWith("/api/leave")) {
      log.push(`${m} ${p}${url.search}`);
      return forward(req, res, raw);
    }
    log.push(`${m} ${p}${url.search}`);
    const wl = ctl.role === "white_label";
    if (p === "/api/me") return send(res, 200, me());
    if (p === "/api/me/permissions") {
      if (wl) return send(res, 200, { is_superadmin: false, permissions: [], default_home: "/partner/morning-tracking" });
      if (ctl.role === "superadmin") return send(res, 200, { is_superadmin: true, permissions: [], default_home: null });
      const codes = ctl.role === "partner" ? ["forecast.view", "morning.view"] : ["dashboard.view", "morning.view", "messages.view"];
      return send(res, 200, { is_superadmin: false, permissions: codes.map((code) => ({ code, module: code.split(".")[0], wired: true })), default_home: null });
    }
    // 后端：White Label 不在 ALL_ROLES / PERM_ROLES，员工接口一律 403。
    if (wl && !p.startsWith("/api/partner/") && p.startsWith("/api/")) return send(res, 403, { detail: "Not available for White Label accounts." });
    if (p === "/api/partner/context") {
      if (!wl || resolve()) return send(res, 200, { operator: null, morning_tracking: false });
      return send(res, 200, { operator: OPERATOR, morning_tracking: true });
    }
    if (p.startsWith("/api/partner/morning-tracking")) {
      const bad = resolve(url.searchParams.get("operator_id"));
      if (bad) return send(res, bad[0], { detail: bad[1] });
      const [dbad, day] = parseDate(url.searchParams.get("date"));
      if (dbad) return send(res, dbad[0], { detail: dbad[1] });
      if (p === "/api/partner/morning-tracking") {
        return send(res, 200, { date: day, operator: OPERATOR, date_range: range(), tracking_window: { end_minute: 23 * 60 + 59, end_label: "11:59 PM" }, rows: rowsFor(day) });
      }
      const order = url.searchParams.get("order") || "";
      const r = rowsFor(day).find((x) => x.order_number === order);
      if (p === "/api/partner/morning-tracking/notes") {
        if (!r || ctl.notesFail) return send(res, 404, { detail: NOT_FOUND });
        const notes = [
          { id: 1, booking_id: r.id, author_username: "ZZ Test Staff", direction: "sms_out", body: "Your pickup is at 6:05 AM.", sms_status: "sent", email_status: null, created_at: `${day} 05:00` },
          { id: 2, booking_id: r.id, author_username: "", direction: "sms_in", body: "Thanks, see you.", sms_status: null, email_status: null, created_at: `${day} 05:10` },
          { id: 3, booking_id: r.id, author_username: "ZZ Test Staff", direction: "staff_note", body: r.latest_note_body || "Internal note.", sms_status: null, email_status: null, created_at: `${day} 05:20` },
        ];
        return send(res, 200, { notes, guest_note: "", action_taken_by: "" });
      }
      if (p === "/api/partner/morning-tracking/live-map") {
        if (!r) return send(res, 404, { detail: NOT_FOUND });
        if (!r.live_url) return send(res, 404, { detail: NO_LIVE_MAP });
        return send(res, 302, undefined, { Location: `http://127.0.0.1:${PORT}/zz-samsara?van=${r.vehicle_no}` });
      }
    }
    if (p === "/zz-samsara") { res.writeHead(200, { "Content-Type": "text/html" }); return res.end("<html><body>ZZ Samsara map</body></html>"); }
    if (p === "/api/settings/dashboard-widgets") return send(res, 200, { readable: true, widgets: [] });
    return send(res, 404, { detail: "Not Found" });
  });
}).listen(PORT, () => console.log(`gl mock on ${PORT}`));
