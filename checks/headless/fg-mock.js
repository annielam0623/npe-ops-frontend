// day() 是旧模板那一份（只给比对用的 /__day），接口回的是 apiDay()：照后端 app/services/field_day_api.py 逐个挑字段（docs/interfaces/field-day-api-2026-12-31.md）。
// 模拟后端：导游手机页 /field/guide（形状照旧模板 app/templates/field/guide_home.html 用的那一份 + call_url / wa_url，后端 1d59a3a1
// 的 tour_manifest.guide_view / guide_list、lunch_reports.field_state、restaurant_notify.status、guide_commission.field_state）。
// 只连本机，不连真实后端，什么都不会真发。人名、单号、电话都是编的。
// 控制：POST /__ctl {reset, day: "today"|"tomorrow"|"none"|"past", auth: "ok"|"expired"|"closed"|"role", dayFail (GET day 500), dayDelay,
//   writeFail: {boarding|all|lunch|confirm|receipt|commission|delete|preview|send: {status, detail}}, sendMode: "ok"|"partly"|"fail",
//   me: "staff"|"partner" (有 dispatch.view)|"noperm"（预览用），preview: 401|403|500, guides: [] (选人页没人)，
//   skip (一键时跳过的客人 id), me: 401|"pw", one (只留一台车), html (GET /guide 回的旧页，比对用)}；GET /__log。
const http = require("http");
const { lunchCheck, confirmLunch, refuse } = require("./crew-lunch-helper.js");
const PORT = Number(process.env.MOCK_PORT) || 8799;

let ctl, log, db;
const G = (id, last, first, order, pax, o = {}) => ({
  id, order_number: order, guide_name: `${last} / ${first}`, pax, seat_pax: pax, short_tag: "", phone: "+1 702 555 0100",
  boarding: null, relay_status: null, lunch: { has_lunch: true, beef: 0, turkey: pax, veggie: 0 }, changed: null, ...o,
});
const CREW = [{ name: "ZZ Test Maria Lopez", role: "guide" }, { name: "ZZ Test Ken Wu", role: "driver" }];
function reset() {
  ctl = { day: "today", auth: "ok", writeFail: {}, sendMode: "ok" };
  log = [];
  db = {
    1: {
      id: 1, tour: "ZZ Test West Rim", van: "Van 12", bus_label: "A", stops: true, unplaced: 2, not_split: false, dg_hidden: [],
      restaurant: null, confirm: null, office: null, crew: CREW, meals: ["beef", "turkey", "veggie"], sent: null,
      buttons: [{ addon_id: 11, label: "Helicopter" }, { addon_id: 12, label: "Air tour" }],
      entries: { "ZZ-1002": { 11: { pax: 2, supplier_conf: "PAP123", paid: false } }, "ZZ-1003": { 12: { pax: 1, supplier_conf: "", paid: true } } },
      blocks: [
        { kind: "tour", label: "Bus tour", section: "West Rim", time: "", hotel: "", product: "", guests: [
          G(101, "Alvarez", "Zoe", "ZZ-1001", 3, { lunch: { has_lunch: true, beef: 1, turkey: 2, veggie: 0 }, relay_status: "picked_up" }),
          G(102, "Brown", "Zed", "ZZ-1002", 4, { lunch: { has_lunch: true, beef: 1, turkey: 2, veggie: 0 }, phone: "+44 20 7946 0000" }),
          G(103, "Chen", "Zara", "ZZ-1003", 2, { relay_status: "no_show", pickup_location: "Excalibur", lunch: { has_lunch: true, beef: 0, turkey: 1, veggie: 1 } }),
          G(104, "Dubois-Montgomery-Fitzgerald", "Zacharie", "ZZ-1004", 1, { phone: "12345", changed: "Changed by Maria at 9:44 AM · was 1 B" }),
        ] },
        { kind: "outbound", label: "Shuttle out", section: "", time: "6:45 AM", hotel: "Treasure Island", product: "ZZ Shuttle to Page", guests: [
          G(105, "Evans", "Zack", "ZZ-1005", 2, { short_tag: "PG", lunch: { has_lunch: false, beef: 0, turkey: 0, veggie: 0 }, phone: "" }),
        ] },
      ],
    },
    2: {
      id: 2, tour: "ZZ Test South Rim", van: "Van 7", bus_label: "", stops: false, unplaced: 0, not_split: false, dg_hidden: [],
      restaurant: { name: "ZZ Test Diner", address: "1 Test Road, Tusayan, AZ", phone: "(702) 555-0199", text_number: "+17025550111", email: "azhou@nationalparkexpress.com", can_send: true },
      confirm: null, office: null, crew: CREW, meals: ["turkey", "veggie"], sent: null,
      buttons: [{ addon_id: 11, label: "Helicopter" }, { addon_id: 21, label: "Walking Tour" }], entries: {},
      blocks: [
        { kind: "tour", label: "Bus tour", section: "South Rim", time: "", hotel: "", product: "", guests: [
          G(201, "Foster", "Zane", "ZZ-2001", 2),
          G(202, "Garcia", "Zia", "ZZ-2002", 5, { lunch: { has_lunch: true, beef: 2, turkey: 2, veggie: 1 } }),
        ] },
        { kind: "tour", label: "Bus tour", section: "South Rim + Hummer", time: "", hotel: "", product: "", guests: [G(203, "Hall", "Zuri", "ZZ-2003", 1)] },
      ],
    },
  };
}
reset();

const noShow = (g) => g.boarding === "no_show" || (g.relay_status === "no_show" && g.boarding !== "boarded");
const all = (r) => r.blocks.flatMap((b) => b.guests);
const find = (id) => { for (const r of Object.values(db)) for (const g of all(r)) if (g.id === id) return { r, g }; return null; };
const digits = (p) => (p || "").replace(/\D/g, "");
const callUrl = (p) => (/^\+?1/.test((p || "").replace(/\s/g, "")) && digits(p).length === 11 ? `tel:+${digits(p)}` : "");
const waUrl = (p) => (digits(p).length > 9 ? `https://wa.me/${digits(p)}` : "");
const plural = (n) => (n === 1 ? "" : "s");
function counts(r) {
  const t = { beef: 0, turkey: 0, veggie: 0 };
  all(r).forEach((g) => { if (g.lunch.has_lunch && !noShow(g)) for (const k in t) t[k] += g.lunch[k]; });
  return t;
}
// cutoff = 过了 5:40 AM。
const lunchOf = (r) => ({ today: ctl.day === "today", cutoff: !!ctl.cutoff, by: "ZZ Test Guide", now: counts(r), noShow: all(r).filter((g) => g.lunch.has_lunch && noShow(g)).reduce((n, g) => n + g.pax, 0) });
function guest(g, kind) {
  const { changed, ...rest } = g;
  const n = g.lunch.beef + g.lunch.turkey + g.lunch.veggie;
  const text = [["beef", "B"], ["turkey", "T"], ["veggie", "V"]].filter(([k]) => g.lunch[k]).map(([k, l]) => `${g.lunch[k]} ${l}`).join(" ");
  const d = n - g.pax;
  const gl = g.lunch.has_lunch ? { text, bad: d !== 0, why: d ? (d < 0 ? `${-d} short` : `${d} extra`) : "" } : null;
  return { ...rest, guide_lunch: gl, guide_changed: changed || "", can_change_lunch: !!gl && kind === "tour" && g.boarding !== "no_show",
    lunch_no_show: g.lunch.has_lunch && noShow(g), call_url: callUrl(g.phone), wa_url: waUrl(g.phone) };
}
function run(r) {
  const today = ctl.day === "today";
  const blocks = r.blocks.map((b) => ({ ...b, pax: b.guests.reduce((n, g) => n + g.seat_pax, 0), bookings: new Set(b.guests.map((g) => g.order_number)).size, guests: b.guests.map((g) => guest(g, b.kind)) }));
  const gs = blocks.flatMap((b) => b.guests);
  const t = counts(r);
  const seats = (f) => gs.filter(f).reduce((n, g) => n + g.seat_pax, 0);
  const key = JSON.stringify(t);
  return {
    id: r.id, tour: r.tour, van: r.van, bus_label: r.bus_label, dg_hidden: r.dg_hidden,
    relay_no_show: gs.filter((g) => g.relay_status === "no_show"),
    restaurant: r.restaurant && { ...r.restaurant, send: !r.sent ? { state: "send", label: "" } : { state: r.sent === key ? "sent" : "update", label: "Sent by ZZ Test Guide on Dec 31, 9:05 AM" } },
    lunch_check: r.noCheck ? null : lunchCheck(r, lunchOf(r)),
    commission: r.buttons.length ? { buttons: r.buttons, entries: r.entries, can_edit: today } : undefined,
    manifest: r.noList ? null : {
      summary: { pax: blocks.reduce((n, b) => n + b.pax, 0), pickups: 3, first: "5:30 AM", last: "6:45 AM", picked_up: seats((g) => g.boarding === "boarded"), no_show: seats((g) => g.boarding === "no_show") },
      guide_card_stops: r.stops, not_split: r.not_split, unplaced: r.unplaced, lunch_total: r.noTotal ? null : t.beef + t.turkey + t.veggie,
      guide_lunch_bar: [{ label: "Roast Beef", n: t.beef }, { label: "Turkey", n: t.turkey }, { label: "Veggie", n: t.veggie }],
      guide_mismatch: gs.filter((g) => g.guide_lunch?.bad).length, guide_blocks: blocks, blocks,
    },
  };
}
function day() {
  const runs = ctl.day === "none" ? [] : Object.values(db).filter((r) => !ctl.one || r.id === ctl.one).map(run);
  return { name: "ZZ Test Guide", role_label: "Guide", is_today: ["today", "none"].includes(ctl.day),
    view_date: { tomorrow: "2027-01-01", past: "2026-12-30" }[ctl.day] || "2026-12-31",
    today_label: { tomorrow: "Friday, January 1", past: "Wednesday, December 30" }[ctl.day] || "Thursday, December 31",
    opens_note: ctl.day === "tomorrow" ? "Opens on Fri Jan 1" : null, runs };
}

function apiGuest(g, hidden, c) {
  const off = (k) => hidden.includes(k);
  const phone = { has_phone: !!g.phone, has_call: !!g.call_url, has_wa: !!g.wa_url, call_url: g.call_url, wa_url: g.wa_url };
  const mine = c?.entries[g.order_number] || {};
  return { id: g.id, guide_name: off("name") ? "" : g.guide_name, order_number: off("order") ? "" : g.order_number, short_tag: off("order") ? "" : g.short_tag, pax: g.pax, seat_pax: g.seat_pax,
    guide_lunch: off("lunch") ? null : g.guide_lunch, guide_changed: off("lunch") ? "" : g.guide_changed, can_change_lunch: g.can_change_lunch, lunch: g.can_change_lunch ? g.lunch : { has_lunch: g.lunch.has_lunch, beef: 0, turkey: 0, veggie: 0 }, lunch_no_show: g.lunch_no_show,
    relay_status: g.relay_status, pickup_location: g.relay_status === "no_show" ? g.pickup_location || "" : "", boarding: g.boarding, ...phone,
    add_ons: !c || !g.order_number ? [] : c.buttons.map((b) => { const e = mine[b.addon_id]; return { addon_id: b.addon_id, label: b.label, pax: e ? e.pax : null, supplier_conf: e ? e.supplier_conf || "" : null, paid: !!e?.paid }; }) };
}
function apiRun(r) {
  const m = r.manifest, c = r.commission, t = r.restaurant;
  return { id: r.id, tour: r.tour, bus_label: r.bus_label, van: r.van, dg_hidden: r.dg_hidden,
    manifest: m && { summary: m.summary, show_stops: m.guide_card_stops, lunch_total: m.lunch_total ?? null, lunch_bar: m.guide_lunch_bar, lunch_mismatch: m.guide_mismatch, not_split: m.not_split, unplaced: m.unplaced,
      blocks: m.guide_blocks.map((b) => ({ section: b.section, kind: b.kind, label: b.label, time: b.time, hotel: b.hotel, product: b.product, pax: b.pax, bookings: b.bookings, guests: b.guests.map((g) => apiGuest(g, r.dg_hidden, c)) })) },
    relay_no_show: r.relay_no_show.map((g) => ({ id: g.id, guide_name: g.guide_name, pax: g.pax, pickup_location: g.pickup_location || "", phone: g.phone || "", has_phone: !!g.phone, has_call: !!g.call_url, has_wa: !!g.wa_url, call_url: g.call_url, wa_url: g.wa_url })),
    restaurant: t && { name: t.name, address: t.address, phone: t.phone, has_phone: !!t.phone, can_send: t.can_send, no_contact: !(t.phone || t.can_send || t.address), send: t.send },
    lunch_check: r.lunch_check || null, commission: c ? { buttons: c.buttons, can_edit: c.can_edit } : null };
}
// 员工预览：号码一律不给（后端 for_preview）。
const forPreview = (d) => JSON.parse(JSON.stringify(d), (k, v) => (k === "call_url" || k === "wa_url" ? "" : k === "restaurant" && v ? { ...v, phone: "" } : v));
const apiDay = () => { const d = day(); return { ...d, show_availability: !ctl.noAvail, runs: d.runs.map(apiRun) }; };

http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks);
    const send = (code, body, type = "application/json") => { res.writeHead(code, { "Content-Type": type }); res.end(type === "application/json" ? JSON.stringify(body) : body); };
    if (p === "/__ctl") { const c = JSON.parse(raw.toString() || "{}"); if (c.reset) reset(); Object.assign(ctl, c); if (c.patch) for (const [id, v] of Object.entries(c.patch)) Object.assign(db[id], v); return send(200, { ok: true }); }
    if (p === "/__log") return send(200, log);
    if (p === "/__apiday") return send(200, url.search ? forPreview(apiDay()) : apiDay());
    if (p === "/__day") return send(200, day());
    const isForm = (req.headers["content-type"] || "").includes("multipart");
    let body = null;
    if (raw.length && !isForm) try { body = JSON.parse(raw.toString()); } catch {}
    log.push({ method: req.method, path: p, query: url.search, body, form: isForm ? raw.toString("latin1").slice(0, 600) : null });
    if ((p === "/guide" || p === "/guide/preview") && ctl.html) return send(200, ctl.html, "text/html; charset=utf-8");
    // 全站外框读的接口：短信链接进来的人没有后台账号 ⇒ 401；手机上留着要改密码的旧 cookie ⇒ 403。
    if (["staff", "partner", "noperm"].includes(ctl.me)) {
      if (p === "/api/me") return send(200, { username: "zz", display_name: "ZZ Test", email: null, role: ctl.me === "partner" ? "partner" : "admin", is_superadmin: false });
      if (p === "/api/me/permissions") return send(200, { is_superadmin: false, default_home: null, permissions: ctl.me === "noperm" ? [] : [{ code: "dispatch.view", module: "dispatch", wired: true }] });
      if (p.startsWith("/api/")) return send(404, { detail: "Not Found" });
    }
    if (p.startsWith("/api/")) return ctl.me === "pw" ? send(403, { detail: "Password change required" }) : send(401, { detail: "Not authenticated" });
    if (p.startsWith("/auth/")) return send(200, `<h1>login ${url.search}</h1>`, "text/html");
    if (!p.startsWith("/guide/api/")) return send(404, { detail: "Not Found" });
    if (p === "/guide/api/preview" || p === "/guide/api/preview/day") {
      if (ctl.preview) return send(ctl.preview, { detail: { 401: "Not authenticated", 403: "You don't have access to this page." }[ctl.preview] || "" });
      const d = apiDay();
      const { view_date, today_label } = d;
      if (p.endsWith("/preview")) return send(200, { view_date, today_label, guides: ctl.guides || [{ hr_id: 7, name: "ZZ Test Guide", runs: 2 }, { hr_id: 8, name: "ZZ Test Second Guide", runs: 1 }] });
      if (url.searchParams.get("hr_id") !== "7") return send(404, { detail: "No guide with that HR profile." });
      return send(200, { ...forPreview(d), opens_note: null, live_preview: ctl.day === "today" });
    }
    const what = p.slice("/guide/api/".length);
    // 读名单的接口报错带 code；写接口照旧只有 detail。
    const deny = { expired: [401, "link_expired", "This link has expired. Open the newest link in your text messages, or call dispatch.", "Not authenticated"], nosign: [401, "not_signed_in", "Open the link in your text message, or sign in.", "Not authenticated"],
      closed: [403, "page_closed", "Please contact the office.", "This page isn't open yet. Please contact the office."], role: [403, "no_access", "This account can't open this page. Please contact the office.", "Guides only"],
      pw: [403, "password_change", "Change your password first, then open this page again.", "Password change required"] }[ctl.auth];
    if (deny) return what === "day" ? send(deny[0], { detail: deny[2], code: deny[1] }) : send(deny[0], { detail: deny[3] });
    if (what === "day") {
      if (ctl.dayFail) return ctl.dayFail === "html" ? send(200, "<html>bad gateway</html>", "text/html") : ctl.dayFail === 503 ? send(503, { detail: "Could not load your list. Pull down to try again, or call dispatch.", code: "read_failed" }) : send(500, { detail: "" });
      const out = apiDay();
      return setTimeout(() => send(200, out), ctl.dayDelay || 0);
    }
    const name = { boarding: "boarding", "boarding/all": "all", lunch: "lunch", "lunch/confirm": "confirm", "lunch/receipt": "receipt", commission: "commission", "commission/delete": "delete", "restaurant/preview": "preview", "restaurant/send": "send" }[what];
    if (!name) return send(404, { detail: "Not Found" });
    const f = ctl.writeFail[name];
    if (f) return f.status === 502 ? send(502, "<html>bad gateway</html>", "text/html") : send(f.status, { detail: f.detail });
    const hit = body?.guest_id ? find(body.guest_id) : null;
    if (name === "boarding") { hit.g.boarding = body.state; return send(200, { ok: true, id: body.guest_id, boarding: body.state }); }
    if (name === "all") {
      // 同后端 mark_all_boarded（2aa53e44）：车上标过的不动；relay 没接到的要在 relay_no_show_ids 里才标。late = 按下那一刻 relay 司机才标的。
      if (ctl.late) { Object.assign(find(ctl.late).g, { relay_status: "no_show", pickup_location: "Luxor" }); ctl.late = null; }
      const on = body.relay_no_show_ids || [], ids = [...new Set([...body.guest_ids, ...on])];
      if (!ids.length) return send(400, { detail: "Nothing to mark. Reload the page and try again." });
      const ask = ids.filter((id) => !find(id).g.boarding && find(id).g.relay_status === "no_show" && !on.includes(id));
      const marked = ids.filter((id) => !find(id).g.boarding && !ask.includes(id) && id !== ctl.skip);
      marked.forEach((id) => (find(id).g.boarding = "boarded"));
      return send(200, { ok: true, marked, skipped: ids.filter((id) => !marked.includes(id)), relay_no_show: ask });
    }
    if (name === "lunch" && refuse(hit.r, lunchOf(hit.r))) return send(...refuse(hit.r, lunchOf(hit.r)));
    if (name === "lunch") { Object.assign(hit.g.lunch, { beef: body.beef, turkey: body.turkey, veggie: body.veggie }); hit.g.changed = "Changed by ZZ Test Guide at 10:02 AM · was before"; return send(200, { ok: true }); }
    if (name === "confirm") return send(...confirmLunch(db[body.assignment_id], body, lunchOf(db[body.assignment_id])));
    if (name === "commission") { const e = (hit.r.entries[hit.g.order_number] ||= {}); e[body.addon_id] = { pax: body.pax, supplier_conf: body.supplier_conf, paid: false }; return send(200, { ok: true }); }
    if (name === "delete") { delete hit.r.entries[hit.g.order_number][body.addon_id]; return send(200, { ok: true }); }
    if (name === "preview") { const r = db[Number(url.searchParams.get("assignment_id"))]; const t = counts(r); return send(200, { restaurant: r.restaurant.name, to: { sms: r.restaurant.text_number, email: r.restaurant.email }, text: `ZZ Test lunch\nRoast Beef ${t.beef}\nTurkey ${t.turkey}\nVeggie ${t.veggie}` }); }
    if (name === "send") {
      const r = db[body.assignment_id];
      if (ctl.sendMode === "fail") return send(503, { ok: false, failed: ["Text to +17025550111 failed.", "Email failed."] });
      r.sent = JSON.stringify(counts(r));
      return send(200, { ok: true, failed: ctl.sendMode === "partly" ? ["Email failed."] : [] });
    }
  });
}).listen(PORT, () => console.log(`fg mock on ${PORT}`));
