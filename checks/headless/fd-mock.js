// 模拟后端：司机手机页 /field/driver、Print version、预览（形状照旧模板 app/templates/field/driver_home.html 用的那一份 + call_url / wa_url，
// 后端 1d59a3a1 的 field._driver_day_context、relay_pull、driver_tour_view、tour_manifest、driver_messages）。
// 只连本机，不连真实后端，什么都不会真发。人名、单号、电话都是编的。
// 控制：POST /__ctl {reset, segs: [要出的段 id], day: "today"|"tomorrow"|"past", role, auth: "ok"|"expired"|"closed"|"password", dayFail, dayDelay,
//   inbox: 500 / inboxDelay, templates: 500, thread: 500, read: 500, sendMode: "ok"|"failed"|"nomap"|500, sendDelay,
//   fail: {boarding|all|relay|lunch|confirm…: {status, detail}}, skip, me: "staff"|"noperm", preview: 401|403, drivers, print: "ok"|"none"|"notyours"|500,
//   availability, noMessages, html（/old 回的旧页，比对用）}；GET /__log、/__day。
const http = require("http");
const { lunchCheck, confirmLunch, refuse } = require("./crew-lunch-helper.js");
const PORT = Number(process.env.MOCK_PORT) || 8799;

let ctl, log, db, talks;
const digits = (p) => (p || "").replace(/\D/g, "");
const callUrl = (p) => (/^\+?1/.test((p || "").replace(/\s/g, "")) && digits(p).length === 11 ? `tel:+${digits(p)}` : "");
const waUrl = (p) => (digits(p).length > 9 ? `https://wa.me/${digits(p)}` : "");
const R = (id, first, last, order, pax, o = {}) => ({ id, first_name: first, last_name: last, order_number: order, order_line: `${order} - WR - 2457=A`, pax, phone: "+1 702 555 0100", relay_status: null, checked_in_at: "", ...o });
const T = (id, first, last, order, pax, o = {}) => {
  const lunch = { has_lunch: true, beef: 0, turkey: pax, veggie: 0, default: false, ...(o.lunch || {}) };
  return { id, first_name: first, last_name: last, name: `${first} ${last}`, order_number: order, pax, seat_pax: pax, short_tag: "", phone: "+1 702 555 0100", pickup_location: "Excalibur", ticket: `${pax} Adult`, boarding: null, relay_status: null, changed: "", ...o, lunch };
};
function reset() {
  ctl = { day: "today", segs: [10], auth: "ok", fail: {}, sendMode: "ok", role: "Driver", print: "ok" };
  log = [];
  const tourBlocks = (n) => [
    { kind: "tour", label: "Bus tour", section: "West Rim", time: "", hotel: "", product: "", guests: [
      T(n + 1, "Zoe", "Alvarez", `ZZ-${n + 1}`, 3, { lunch: { beef: 1, turkey: 2 }, relay_status: "picked_up", short_tag: "WR" }),
      T(n + 2, "Zed", "Brown", `ZZ-${n + 2}`, 4, { lunch: { beef: 1, turkey: 2 }, phone: "+44 20 7946 0000", ticket: "2 Adult 2 Child" }),
      T(n + 3, "Zara", "Chen", `ZZ-${n + 3}`, 2, { relay_status: "no_show", pickup_location: n === 400 ? "Luxor" : "", lunch: { turkey: 1, veggie: 1 } }),
      T(n + 4, "Zacharie", "Dubois-Montgomery", `ZZ-${n + 4}`, 1, { phone: "12345", ticket: "", lunch: { default: true }, changed: "Changed by Maria at 9:44 AM · was 1 B" }),
    ] },
    { kind: "outbound", label: "Shuttle out", section: "", time: "6:45 AM", hotel: "Treasure Island", product: "ZZ Shuttle to Page", guests: [
      T(n + 5, "Zack", "Evans", `ZZ-${n + 5}`, 2, { short_tag: "PG", lunch: { has_lunch: false, turkey: 0 }, phone: "" }),
      T(n + 6, "Zack", "Evans", `ZZ-${n + 5}`, 2, { seat_pax: 0, short_tag: "PG", lunch: { has_lunch: false, turkey: 0 }, phone: "" }),
    ] },
  ];
  const base = { bus_tour: true, kind: "Bus Tour", tour_unset: false, when: "7:00 AM", crew_line: "", stops: [], print_copy: true, driver_guide: false, dg_hidden: [], restaurant: null };
  db = {
    10: { ...base, id: 10, bus_tour: false, type: "relay", kind: "Morning Relay", title: "Morning Relay", when: "3:45 AM – 5:00 AM", van: "2415", crew_line: "Relay assistant: ZZ Test Helper", print_copy: false,
      stops: [{ hotel: "Excalibur", spot: "Tour lobby" }], blocks: [
        { time: "3:55 AM", hotel: "Excalibur", spot: "Tour lobby, lower level", guests: [
          R(101, "Zoe", "Alvarez", "ZZ-101", 3, { checked_in_at: "3:41 AM" }), R(102, "Zed", "Brown", "ZZ-102", 4, { phone: "+44 20 7946 0000" }), R(103, "Zara", "Chen", "ZZ-103", 2, { phone: "12345" })] },
        { time: "4:10 AM", hotel: "New York New York", spot: "", guests: [R(104, "Zia", "Garcia", "ZZ-104", 5, { relay_status: "picked_up", checked_in_at: "4:02 AM" }), R(105, "Zuri", "Hall", "ZZ-105", 1, { relay_status: "no_show", phone: "" })] }],
      bus_bars: [{ text: "Antelope: Yan + Lankun - 2457", color: "#f8c9a0", pax: 10 }, { text: "BZ: Jimmy - 2415=B", color: "#b9d3f0", pax: 5 }],
      other_bus_bars: [{ text: "West Rim: Sam - 2656", color: "#cde8c5" }],
      farm_out_guests: [{ pickup_time: "4:20 AM", first_name: "Zeno", last_name: "Ito", pax: 2, pickup_location: "Luxor", tour: "ZZ Partner Tour", order_number: "ZZ-190" }] },
    20: { ...base, id: 20, type: "tour", title: "ZZ Test West Rim", van: "2457", unplaced: 2, blocks: tourBlocks(200) },
    30: { ...base, id: 30, type: "numbers", title: "ZZ Test Antelope", van: "2656", compact: { total: 41, guide: "ZZ Test Guide", ti: 12, my_relay: 9, other_relay: 18, no_show: 2, not_split: false, unplaced: 1,
      shuttles: [{ label: "Shuttle out", kind: "outbound", time: "6:45 AM", hotel: "Treasure Island", product: "ZZ Shuttle to Page", pax: 2, bookings: 1 }] } },
    40: { ...base, id: 40, type: "tour", driver_guide: true, title: "ZZ Test South Rim", van: "2700", unplaced: 0, blocks: tourBlocks(400), stopsOnCard: true,
      restaurant: { name: "ZZ Test Diner", address: "1 Test Road, Tusayan, AZ", phone: "(702) 555-0199", text_number: "+17025550111", email: "azhou@nationalparkexpress.com", can_send: true }, sent: null, confirm: null, office: null, crew: [{ name: "ZZ Test Tom Reed", role: "driver_guide" }], meals: ["beef", "turkey", "veggie"],
      buttons: [{ addon_id: 11, label: "Helicopter" }, { addon_id: 12, label: "Air tour" }], entries: { "ZZ-402": { 11: { pax: 2, supplier_conf: "PAP123", paid: false } }, "ZZ-403": { 12: { pax: 1, supplier_conf: "", paid: true } } } },
    50: { ...base, id: 50, type: "none", title: "ZZ Test Zion", van: "2801", print_copy: false, stops: [{ hotel: "Excalibur", spot: "Tour lobby" }, { hotel: "Luxor", spot: "" }] },
    60: { ...base, id: 60, type: "none", bus_tour: false, kind: "", title: "Tour not set", tour_unset: true, van: "2802", when: "", print_copy: false },
    70: { ...base, id: 70, type: "relay", bus_tour: false, kind: "Morning Relay", title: "Morning Relay", van: "2415", print_copy: false, blocks: [], bus_bars: [], other_bus_bars: [], farm_out_guests: [] },
  };
  const talk = (order, name, unread, messages) => ({ order, name, unread, messages });
  talks = [
    talk("ZZ-102", "Zed Brown", true, [{ from: "office", name: "Maria", text: "Good morning! Your pickup is at 3:55 AM.", time: "3:20 AM" }, { from: "guest", text: "We are at the wrong door <b>help</b>", time: "3:58 AM", channel: "web" }]),
    talk("ZZ-104", "Zia Garcia", false, [{ from: "guest", text: "Coming down", time: "4:01 AM" }, { from: "you", text: "I have arrived at your pickup point.\nPlease come to the bus.", time: "4:03 AM", status: "failed" }]),
    talk("ZZ-401", "Zoe Alvarez", true, [{ from: "guest", text: "Is lunch at noon?", time: "6:10 AM", channel: "sms" }]),
  ];
}
reset();

const noShow = (g) => g.boarding === "no_show" || (g.relay_status === "no_show" && g.boarding !== "boarded");
const all = (r) => (r.blocks || []).flatMap((b) => b.guests);
const find = (id) => { for (const r of Object.values(db)) for (const g of all(r)) if (g.id === id) return { r, g }; return null; };
const shown = () => ctl.segs.map((id) => db[id]);
const links = (g) => ({ has_phone: !!g.phone, has_call: !!callUrl(g.phone), has_wa: !!waUrl(g.phone), call_url: callUrl(g.phone), wa_url: waUrl(g.phone) });
const sum = (list, f) => list.reduce((n, g) => n + f(g), 0);
function counts(r) {
  const t = { beef: 0, turkey: 0, veggie: 0 };
  all(r).forEach((g) => { if (g.lunch.has_lunch && !noShow(g)) for (const k in t) t[k] += g.lunch[k]; });
  return t;
}
// cutoff = 过了 5:40 AM。
const lunchOf = (r) => ({ today: ctl.day === "today", cutoff: !!ctl.cutoff, by: "ZZ Test Driver", now: counts(r), noShow: sum(all(r).filter((g) => g.lunch.has_lunch && noShow(g)), (g) => g.pax) });
const LETTERS = [["beef", "B", "Roast Beef"], ["turkey", "T", "Turkey"], ["veggie", "V", "Veggie"]];
// can_change_lunch = false 时三样份数是 0（同导游页的接口）。
const canChange = (dg, gl, kind, g) => dg && !!gl && kind === "tour" && g.boarding !== "no_show";
function tourGuest(g, kind, r) {
  const dg = r.driver_guide, off = (k, v) => (dg && r.dg_hidden.includes(k) ? "" : v);
  const { changed, first_name, last_name, phone, ...rest } = g;
  const text = LETTERS.filter(([k]) => g.lunch[k]).map(([k, l]) => `${g.lunch[k]} ${l}`).join(" ");
  const d = g.lunch.beef + g.lunch.turkey + g.lunch.veggie - g.pax;
  const gl = g.lunch.has_lunch ? { text, bad: d !== 0, why: d ? (d < 0 ? `${-d} short` : `${d} extra`) : "" } : null;
  const add_ons = dg ? r.buttons.map((b) => ({ ...b, pax: null, supplier_conf: null, paid: false, ...r.entries[g.order_number]?.[b.addon_id] })) : [];
  if (!canChange(dg, gl, kind, g)) rest.lunch = { ...rest.lunch, beef: 0, turkey: 0, veggie: 0 };
  return { ...rest, ...links(g), name: off("name", g.name), short_tag: off("order", g.short_tag), order_number: off("order", g.order_number), pickup_location: dg && g.relay_status !== "no_show" ? "" : g.pickup_location, message_order: g.order_number, ticket: off("ticket", g.ticket), add_ons, lunch_no_show: g.lunch.has_lunch && noShow(g), lunch_text: dg || !g.lunch.has_lunch ? "" : g.lunch.default ? `${g.pax} Turkey (default)` : text,
    guide_name: dg ? off("name", `${last_name} / ${first_name}`) : "", guide_lunch: dg ? off("lunch", gl) || null : null, guide_changed: dg ? off("lunch", changed) : "", can_change_lunch: canChange(dg, gl, kind, g) };
}
function segment(r) {
  const today = ctl.day === "today";
  const { type, blocks: raw, compact, sent, confirm, office, crew, meals, old, driverLunch, buttons, entries, unplaced, stopsOnCard, bus_bars, other_bus_bars, farm_out_guests, ...common } = r;
  const seg = { ...common, load_failed: false, restaurant: null, lunch_check: null, commission: null, relay: null, tour_compact: null, driver_lunch: driverLunch || null, manifest: null };
  if (type === "numbers") seg.tour_compact = compact;
  if (type === "relay") {
    const gs = all(r), st = (s) => sum(gs.filter((g) => g.relay_status === s), (g) => g.pax);
    const blocks = raw.map((b) => ({ ...b, pax: sum(b.guests, (g) => g.pax), bookings: new Set(b.guests.map((g) => g.order_number)).size, guests: b.guests.map(({ phone, ...g }) => ({ ...g, ...links({ phone }) })) }));
    seg.relay = { summary: !gs.length ? null : { pax: sum(gs, (g) => g.pax), pickups: raw.length, first: raw[0]?.time || "", last: raw.at(-1)?.time || "", picked_up: st("picked_up"), no_show: st("no_show") }, blocks, bus_bars, other_bus_bars, farm_out_guests, checkins_failed: !!ctl.checkinsFailed };
    if (ctl.checkinsFailed) blocks.forEach((b) => b.guests.forEach((g) => (g.checked_in_at = "")));
  }
  if (type === "tour") {
    const dg = r.driver_guide, gs = all(r), t = counts(r), seats = (s) => sum(gs.filter((g) => g.boarding === s), (g) => g.seat_pax);
    const blocks = raw.map((b) => ({ ...b, pax: sum(b.guests, (g) => g.seat_pax), bookings: new Set(b.guests.map((g) => g.order_number)).size, guests: b.guests.map((g) => tourGuest(g, b.kind, r)) }));
    const pax = sum(gs, (g) => g.seat_pax), withLunch = sum(gs.filter((g) => g.lunch.has_lunch), (g) => g.pax);
    seg.manifest = { totals: { pax, boarded: seats("boarded") }, summary: { pax, pickups: 4, first: "5:30 AM", last: "6:45 AM", picked_up: seats("boarded"), no_show: seats("no_show") },
      show_stops: r.driver_guide ? !!stopsOnCard : true, lunch_mismatch: 0, lunch_bar: raw.length ? [["Turkey", t.turkey], ["Veggie", t.veggie], ["Roast Beef", t.beef], ["No lunch", pax - withLunch]].map(([label, n]) => ({ label, n })) : [], lunch_total: t.beef + t.turkey + t.veggie,
      not_picked_up: sum(gs.filter((g) => g.relay_status === "no_show"), (g) => g.seat_pax), not_split: false, unplaced, blocks };
    if (dg) {
      Object.assign(seg.manifest, { lunch_bar: LETTERS.map(([k, , label]) => ({ label, n: t[k] })), lunch_mismatch: gs.filter((g) => g.lunch.has_lunch && g.lunch.beef + g.lunch.turkey + g.lunch.veggie !== g.pax).length });
      const key = JSON.stringify(t);
      const { text_number, email, ...rest } = r.restaurant || {};
      seg.restaurant = r.restaurant && { ...rest, has_phone: !!rest.phone, no_contact: !(rest.phone || rest.can_send || rest.address), send: !sent ? { state: "send", label: "" } : { state: sent === key ? "sent" : "update", label: "Sent by ZZ Test Driver on Dec 31, 9:05 AM" } };
      seg.lunch_check = lunchCheck(r, lunchOf(r));
      seg.commission = { buttons, can_edit: today };
    }
  }
  if (ctl.loadFailed === r.id) Object.assign(seg, { load_failed: true, relay: null, manifest: null });
  return seg;
}
const DATES = { today: ["2026-12-31", "Thursday, December 31"], tomorrow: ["2027-01-01", "Friday, January 1"], past: ["2026-12-30", "Wednesday, December 30"] };
// 员工预览：号码一律不给（同导游页的接口）。
const forPreview = (d) => JSON.parse(JSON.stringify(d), (k, v) => (k === "call_url" || k === "wa_url" ? "" : k === "restaurant" && v ? { ...v, phone: "" } : v));
function day() {
  const segments = shown().map(segment);
  return { name: "ZZ Test Driver", role_label: ctl.role, view_date: DATES[ctl.day][0], today_label: DATES[ctl.day][1], is_today: ctl.day === "today", can_mark_relay: ctl.day === "today",
    opens_note: ctl.day === "tomorrow" ? "Opens on Fri Jan 1" : null, show_availability: !!ctl.availability, show_messages: !segments.length || !segments.every((s) => s.tour_compact), segments,
    other_vans: ctl.others ? [{ van: "2900", driver: "ZZ Test Other", stop_count: 1 }, { van: "", driver: "ZZ Test Third", stop_count: 3 }] : [] };
}
const place = (order) => { for (const r of shown()) for (const b of r.blocks || []) for (const g of b.guests) if (g.order_number === order) return { pickup_location: b.hotel || g.pickup_location || "", pickup_time: b.time, pax: g.pax }; return null; };
const mine = () => (ctl.noMessages ? [] : talks.filter((t) => place(t.order)));
function inbox() {
  const threads = mine().map((t) => {
    const last = t.messages.at(-1), guest = [...t.messages].reverse().find((m) => m.from === "guest");
    return { order_number: t.order, guest_name: t.name, ...place(t.order), last: { text: last.text, time: last.time, from: last.from }, last_guest_text: guest ? guest.text : "", unread: t.unread };
  });
  return { unread_total: threads.filter((t) => t.unread).length, threads };
}
const TEMPLATES = [{ id: 1, body: "I have arrived at your pickup point." }, { id: 2, body: "I can't find you.\nPlease walk to your bus." }];
const PRINT = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0;background:#e9ecef;font-family:Arial}.pages{display:flex;flex-direction:column;align-items:center;gap:16px;padding:16px}.page{width:297mm;min-height:210mm;background:#fff}</style></head><body><div class="pages"><div class="page" id="p1">ZZ Test Bus Manifest</div></div><script>var p=document.getElementById('p1');p.dataset.ran='1';addEventListener('load',function(){var o;try{parent.document.title;o='open'}catch(e){o='closed'}parent.postMessage({ran:o},'*')});function R(){var r=p.getBoundingClientRect();parent.postMessage({box:[r.left,r.right,r.bottom,innerWidth,innerHeight]},'*')}addEventListener('resize',R);addEventListener('load',R)</script></body></html>`;

http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks);
    const send = (code, body, type = "application/json") => { res.writeHead(code, { "Content-Type": type }); res.end(type === "application/json" ? JSON.stringify(body) : body); };
    const later = (ms, go) => (ms ? setTimeout(go, ms) : go());
    if (p === "/__ctl") { const c = JSON.parse(raw.toString() || "{}"); if (c.reset) reset(); Object.assign(ctl, c); if (c.patch) for (const [id, v] of Object.entries(c.patch)) Object.assign(db[id], v); return send(200, { ok: true }); }
    if (p === "/__log") return send(200, log);
    // 没清空、没挑过的原始数据：拿去喂后端的真代码，跟这里的回应逐键比。
    if (p === "/__raw") return send(200, { role: ctl.role, availability: !!ctl.availability, inbox: inbox(), templates: TEMPLATES, print: PRINT, others: day().other_vans,
      segments: shown().map((r) => ({ seg: segment({ ...r, dg_hidden: [] }), hidden: r.dg_hidden, restaurant: r.restaurant, entries: r.entries || {}, guests: Object.fromEntries(all(r).map((g) => [g.id, { phone: g.phone, lunch: g.lunch, order: g.order_number }])) })) });
    if (p === "/__day") return send(200, { ...day(), inbox: inbox(), templates: TEMPLATES });
    const isForm = (req.headers["content-type"] || "").includes("multipart");
    let body = null;
    if (raw.length && !isForm) try { body = JSON.parse(raw.toString()); } catch {}
    log.push({ method: req.method, path: p, query: url.search, body });
    if (p === "/old") return send(200, ctl.html || "", "text/html; charset=utf-8");
    if (["staff", "noperm"].includes(ctl.me)) {
      if (p === "/api/me") return send(200, { username: "zz", display_name: "ZZ Test", email: null, role: "admin", is_superadmin: false });
      if (p === "/api/me/permissions") return send(200, { is_superadmin: false, default_home: null, permissions: ctl.me === "noperm" ? [] : [{ code: "dispatch.view", module: "dispatch", wired: true }] });
      if (p.startsWith("/api/")) return send(404, { detail: "Not Found" });
    }
    if (p.startsWith("/api/")) return send(401, { detail: "Not authenticated" });
    if (p.startsWith("/auth/")) return send(200, `<h1>login ${url.search}</h1>`, "text/html");
    const thread = (canReply) => {
      const t = mine().find((x) => x.order === url.searchParams.get("order_number"));
      const on = url.searchParams.get("order_number"), at = place(on);
      if (!at) return send(400, { detail: "This guest is not on your vehicle today." });
      const g = shown().flatMap(all).find((x) => x.order_number === on);
      return send(200, { order_number: on, guest_name: t ? t.name : `${g.first_name} ${g.last_name}`, ...at, can_reply: canReply, messages: t ? t.messages : [] });
    };
    if (p === "/driver/preview/api/messages/thread") return thread(false);
    if (!p.startsWith("/driver/api/")) return send(404, { detail: "Not Found" });
    const what = p.slice("/driver/api/".length);
    if (what === "preview" || what === "preview/day") {
      if (ctl.preview) return send(ctl.preview, { detail: { 401: "Not authenticated", 403: "You don't have access to this page." }[ctl.preview] });
      const d = day();
      if (what === "preview") return send(200, { view_date: d.view_date, today_label: d.today_label, drivers: ctl.drivers || [{ hr_id: 7, name: "ZZ Test Driver", runs: 1 }, { hr_id: 8, name: "ZZ Test Second Driver", runs: 2 }] });
      if (url.searchParams.get("hr_id") !== "7") return send(404, { detail: "No driver with that HR profile.", code: "not_found" });
      return send(200, { ...forPreview(d), role_label: "Driver", can_mark_relay: false, opens_note: null, show_availability: false, live_preview: ctl.day === "today", messages: ctl.noPreviewMessages ? null : { inbox: inbox(), templates: TEMPLATES } });
    }
    if (ctl.auth === "expired") return send(401, { detail: "This link has expired.", code: "link_expired" });
    if (ctl.auth === "closed") return send(403, { detail: "This page isn't open yet. Please contact the office.", code: "page_closed" });
    if (ctl.auth === "password") return send(403, { detail: "Change your password first.", code: "password_change" });
    if (what === "day") { if (ctl.dayFail) return ctl.dayFail === "html" ? send(200, "<html>bad gateway</html>", "text/html") : send(500, { detail: "" }); const out = day(); return later(ctl.dayDelay, () => send(200, out)); }
    if (what === "print") {
      if (ctl.print === "none") return send(200, { message: "The Bus Manifest has not been sent to you yet." });
      if (ctl.print === "notyours") return send(404, { detail: "This bus is not on your schedule for this day.", code: "not_found" });
      if (ctl.print === "html") return send(200, "<html>bad gateway</html>", "text/html");
      if (ctl.print === 500) return send(500, "x", "text/plain");
      return send(200, { html: PRINT });
    }
    if (what.startsWith("messages/")) {
      const m = what.slice(9);
      if (m === "templates") return ctl.templates ? send(ctl.templates, { detail: "" }) : send(200, { templates: TEMPLATES });
      if (m === "inbox") { if (ctl.inbox === "html") return send(200, "<html>bad gateway</html>", "text/html"); if (ctl.inbox) return send(ctl.inbox, { detail: "Could not load messages. Check your signal and try again." }); const out = inbox(); return later(ctl.inboxDelay, () => send(200, out)); }
      if (m === "thread") return ctl.thread === "html" ? send(200, "<html>bad gateway</html>", "text/html") : ctl.thread ? send(502, "x", "text/plain") : thread(ctl.day === "today");
      if (m === "read") { if (ctl.read) return send(500, { detail: "Could not load messages. Check your signal and try again." }); const t = talks.find((x) => x.order === body.order_number); if (t) t.unread = false; return send(200, { ok: true, unread_total: inbox().unread_total }); }
      if (m === "send") return later(ctl.sendDelay, () => {
        if (ctl.sendMode === 500) return send(500, { detail: "Could not save the message. Call the office." });
        const msg = { from: "you", text: TEMPLATES.find((x) => x.id === body.reply_id).body, time: "4:05 AM", status: ctl.sendMode === "failed" ? "failed" : "sent", ...(ctl.sendMode === "nomap" ? { bus_map: "unavailable" } : {}) };
        const t = talks.find((x) => x.order === body.order_number);
        if (t) t.messages.push(msg); else talks.push({ order: body.order_number, name: "ZZ New", unread: false, messages: [msg] });
        return send(200, { ok: msg.status === "sent", message: msg });
      });
    }
    const name = { boarding: "boarding", "boarding/all": "all", "relay-status": "relay", lunch: "lunch", "lunch/confirm": "confirm", "lunch/receipt": "receipt", commission: "commission", "commission/delete": "delete", "restaurant/preview": "preview", "restaurant/send": "send" }[what];
    if (!name) return send(404, { detail: "Not Found" });
    const f = ctl.fail[name];
    if (f) return f.status === 502 ? send(502, "<html>bad gateway</html>", "text/html") : send(f.status, { detail: f.detail });
    const hit = body?.guest_id ? find(body.guest_id) : null;
    if (name === "relay") { hit.g.relay_status = body.state; return send(200, { ok: true, id: body.guest_id, relay_status: body.state }); }
    if (name === "boarding") { hit.g.boarding = body.state; return send(200, { ok: true, id: body.guest_id, boarding: body.state }); }
    // 同后端 mark_all_boarded（2aa53e44），见 fg-mock.js。
    if (name === "all") {
      const on = body.relay_no_show_ids || [], ids = [...new Set([...body.guest_ids, ...on])];
      const ask = ids.filter((id) => !find(id).g.boarding && find(id).g.relay_status === "no_show" && !on.includes(id));
      const marked = ids.filter((id) => !find(id).g.boarding && !ask.includes(id) && id !== ctl.skip);
      marked.forEach((id) => (find(id).g.boarding = "boarded"));
      return send(200, { ok: true, marked, skipped: ids.filter((id) => !marked.includes(id)), relay_no_show: ask });
    }
    if (name === "lunch" && refuse(hit.r, lunchOf(hit.r))) return send(...refuse(hit.r, lunchOf(hit.r)));
    if (name === "lunch") { Object.assign(hit.g.lunch, { beef: body.beef, turkey: body.turkey, veggie: body.veggie, default: false }); hit.g.changed = "Changed by ZZ Test Driver at 10:02 AM · was before"; return send(200, { ok: true }); }
    if (name === "confirm") return send(...confirmLunch(db[body.assignment_id], body, lunchOf(db[body.assignment_id])));
    if (name === "commission") { const e = (hit.r.entries[hit.g.order_number] ||= {}); e[body.addon_id] = { pax: body.pax, supplier_conf: body.supplier_conf, paid: false }; return send(200, { ok: true }); }
    if (name === "delete") { delete hit.r.entries[hit.g.order_number][body.addon_id]; return send(200, { ok: true }); }
    if (name === "preview") { const r = db[Number(url.searchParams.get("assignment_id"))]; return send(200, { restaurant: r.restaurant.name, to: { sms: r.restaurant.text_number, email: r.restaurant.email }, text: "ZZ Test lunch" }); }
    if (name === "send") { const r = db[body.assignment_id]; r.sent = JSON.stringify(counts(r)); return send(200, { ok: true, failed: [] }); }
  });
}).listen(PORT, () => console.log(`fd mock on ${PORT}`));
