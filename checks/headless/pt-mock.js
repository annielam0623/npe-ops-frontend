// 模拟后端：G83 Private Tour 报价（后端 W1 [a14943]，confirm docs/interfaces/g83-private-tour-api.md）+ 工作项接口。
// 只连本机，绝不连真实后端。校验（build_snapshot 的「Not ready yet」、价格格子）照后端 app/services/pt_quote.py 简化抄。
// 控制：POST /__ctl {role, unauth, reset, failPreview, failGenerate, maxBytes, noListExtras, widgetsVisible, extract}；GET /__log 看请求。
// extract（Hotels「Fill from screenshot」，后端 pt_hotel_extract.to_form 的形状）：full / partial / nocity / e400 / e503 / e500 / hang。
const http = require("http");
const { permsBody } = require("./role-standard");

const ctl = { role: "superadmin", unauth: false, failPreview: "", failGenerate: "", maxBytes: 15728640, noListExtras: false, extract: "full", extractDelay: 0 };
const log = [];

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}
function readRaw(req) {
  return new Promise((r) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => r(Buffer.concat(chunks)));
  });
}
// 1×1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const NOW = "2026-12-12T21:41:00Z";
const ph = (photo_id, is_cover = false) => ({ photo_id, is_cover, width: 1600, height: 1067, caption: "", is_active: true });
let cities, attractions, hotels, days, vehicles, photos, terms, quotes, items, idSeq, quoteSeq;
function reset() {
  cities = [
    { id: 1, name: "Las Vegas", state: "NV", sort_order: 0, is_active: true, updated_at: NOW },
    { id: 2, name: "Page", state: "AZ", sort_order: 0, is_active: true, updated_at: NOW },
    { id: 3, name: "Grand Canyon Village", state: "AZ", sort_order: 0, is_active: true, updated_at: NOW },
  ];
  attractions = [
    { id: 1, name: "Upper Antelope Canyon", heading: "", description: "Slot canyon.", city_id: 2, product_code: "UAC01", photos: [ph(11, true), ph(12)], sort_order: 0, is_active: true, updated_at: NOW },
    { id: 2, name: "Horseshoe Bend", heading: "", description: "", city_id: 2, product_code: null, photos: [ph(13, true)], sort_order: 0, is_active: true, updated_at: NOW },
    { id: 3, name: "Valley of Fire", heading: "", description: "", city_id: 1, product_code: null, photos: [ph(14, true), ph(15)], sort_order: 0, is_active: true, updated_at: NOW },
    { id: 4, name: "El Tovar Dining Room", heading: "El Tovar Dining Room | Over a Century of History", description: "Opened in 1905.", city_id: 3, product_code: null, photos: [], sort_order: 0, is_active: true, updated_at: NOW },
  ];
  hotels = [
    { id: 1, name: "Hampton Inn Page", address: "", city_id: 2, heading: "Hampton Inn", description: "Near Lake Powell.", breakfast_included: true, rate_per_night: "189.00", rate_note: "group rate", photos: [ph(21, true)], sort_order: 0, is_active: true, updated_at: NOW },
    { id: 2, name: "Hyatt Place Page", address: "", city_id: 2, heading: "", description: "", breakfast_included: true, rate_per_night: "199.00", rate_note: "group rate", photos: [], sort_order: 0, is_active: true, updated_at: NOW },
    { id: 3, name: "Maswik Lodge", address: "202 S Village Loop Dr", city_id: 3, heading: "Maswik Lodge — Peaceful Forest Retreat", description: "Among ponderosa pines.", breakfast_included: false, rate_per_night: "289.00", rate_note: "Group rate, 2027 season", photos: [ph(22, true), ph(23)], sort_order: 0, is_active: true, updated_at: NOW },
    { id: 4, name: "Thunderbird Lodge", address: "", city_id: 3, heading: "", description: "", breakfast_included: false, rate_per_night: null, rate_note: "", photos: [], sort_order: 0, is_active: true, updated_at: NOW },
    { id: 5, name: "ZZ Test Old Motel", address: "", city_id: 2, heading: "", description: "", breakfast_included: false, rate_per_night: null, rate_note: "", photos: [], sort_order: 0, is_active: false, updated_at: NOW },
  ];
  days = [
    { id: 1, title: "DAY 01 | Valley of Fire & Page", body: "Depart Las Vegas at 7:30 AM PT.", attraction_ids: [3], overnight_city_id: 2, product_code: null, sort_order: 0, is_active: true, updated_at: NOW },
    { id: 2, title: "DAY 02 | Antelope Canyon & Horseshoe Bend", body: "Upper Antelope Canyon guided tour.", attraction_ids: [1, 2], overnight_city_id: null, product_code: null, sort_order: 0, is_active: true, updated_at: NOW },
    { id: 3, title: "DAY 01 | Route 66 & Grand Canyon South Rim", body: "Grand Canyon.", attraction_ids: [4], overnight_city_id: 3, product_code: null, sort_order: 0, is_active: true, updated_at: NOW },
  ];
  vehicles = [
    { id: 1, name: "17-seat Mercedes-Benz High-Top", seats: 17, intro: "Luxury van.", tech_lines: "Automatic\nABS, ESP", amenity_lines: "Air conditioning", photos: [ph(31, true)], sort_order: 0, is_active: true, updated_at: NOW },
    { id: 2, name: "19-seat Luxury Sprinter", seats: 19, intro: "", tech_lines: "", amenity_lines: "", photos: [], sort_order: 0, is_active: true, updated_at: NOW },
  ];
  photos = [11, 12, 13, 14, 15, 21, 22, 23, 31, 40].map((id) => ({ id, sha256: `sha${id}`, mime: "image/png", width: 1600, height: 1067, size_bytes: 200000, caption: id === 40 ? "ZZ Test spare" : "", is_active: true, created_at: NOW }));
  terms = [
    { key: "pt_valid_days", kind: "number", label: "Private tour: quote valid for (days)", value: "14", sort_order: 300 },
    { key: "pt_option_inclusions", kind: "text", label: "Private tour: inclusions staff tick on each option (one per line)", value: "Luxury van with driver-guide\nDriver tips\nHotel breakfast", sort_order: 310 },
    { key: "pt_inclusions_text", kind: "text", label: "Private tour: package inclusions on the pricing page", value: "Van, driver tips, tours, park fees and hotel.", sort_order: 320 },
    { key: "pt_not_included_text", kind: "text", label: "Private tour: not included on the pricing page", value: "Other meals.", sort_order: 330 },
    { key: "pt_pricing_notes_text", kind: "text", label: "Private tour: pricing notes", value: "Estimated prices in USD per guest.", sort_order: 340 },
    { key: "pt_terms_text", kind: "text", label: "Private tour: terms", value: "This quote is valid for {valid_days} days.", sort_order: 350 },
  ];
  items = [
    { id: 482, item_no: "WS-482", title: "", source: "quote", status_code: "draft", next_step: "Build the private tour quote", read_error: "", owner_id: 1,
      destination_code: "private_tour", destination_name: "Private Tour Quotation", created_at: NOW, updated_at: NOW, raw_text: "ZZ Test email", parsed: null, edited: null, files: [], history: [] },
  ];
  const opt = (key, code, title, hotelsList) => ({ key, code, title, days: [], blocks: [], hotels: hotelsList, hero_photo_ids: [], small_photo_ids: [], hotel_note: "", budget_option: "", inclusions: [] });
  quotes = [
    blankQuote(11, 482, { status: "generated", quote_no: "NPE-2026-0011", client: { name: "ZZ Test Hiking Club", phone: "", email: "" },
      trip: { start_date: "2027-02-20", end_date: "2027-02-22", guests: 12, room_basis: "" },
      options: [opt("o1", "01", "Southwest", []), opt("o2", "02", "Canyon", [])], vehicles: [{ key: "v1", library_id: 2, name: "19-seat Luxury Sprinter", seats: 19, intro: "", tech_lines: [], amenity_lines: [], photo_ids: [] }],
      prices: { "o1|-|v1": 63000, "o2|-|v1": 82850 }, generated_at: "2026-12-08T19:05:00Z", updated_at: "2026-12-08T19:05:00Z", generated_by_name: "Lily", created_by_name: "Lily" }),
    blankQuote(14, 482, { status: "generated", quote_no: "NPE-2026-0014", revised_from: 11, client: { name: "ZZ Test Hiking Club", phone: "", email: "" },
      trip: { start_date: "2027-02-20", end_date: "2027-02-22", guests: 12, room_basis: "" }, options: [opt("o1", "01", "Southwest", []), opt("o2", "02", "Canyon", [])],
      generated_at: "2026-12-10T23:12:00Z", updated_at: "2026-12-10T23:12:00Z", generated_by_name: "Lily", created_by_name: "Lily" }),
    blankQuote(15, 482, { client: { name: "ZZ Test Lin Family", phone: "+1 555 010 0000", email: "azhou@nationalparkexpress.com" },
      trip: { start_date: "2027-01-08", end_date: "2027-01-09", guests: 15, room_basis: "Individual hotel rooms" },
      updated_at: "2026-12-13T05:41:00Z", created_by_name: "Annie" }),
  ];
  idSeq = 100;
  quoteSeq = 15;
}
function defaultTexts() {
  const t = Object.fromEntries(terms.map((x) => [x.key, x.value]));
  return { vehicles_intro: "", budget_summary: "", inclusions: t.pt_inclusions_text, not_included: t.pt_not_included_text,
    pricing_notes: t.pt_pricing_notes_text, terms: t.pt_terms_text, valid_days: Number(t.pt_valid_days) || 14 };
}
function blankQuote(id, item_id, extra = {}) {
  return { id, status: "draft", quote_no: null, item_id, item_no: `WS-${item_id}`, item_status: "draft", revised_from: null, layout: "southwest_dark",
    client: { name: "", phone: "", email: "" }, trip: { start_date: null, end_date: null, guests: null, room_basis: "" },
    options: [], vehicles: [], prices: {}, texts: defaultTexts(), internal_note: "", snapshot: null,
    created_at: NOW, updated_at: NOW, generated_at: null, created_by_name: "ZZ Test", generated_by_name: "", history: [], ...extra };
}
reset();

const STATUSES = [
  { code: "draft", name: "Draft", color: "#fbbf24", sort_order: 10, is_active: true, is_closed: false },
  { code: "quote_sent", name: "Quote sent", color: "#38bdf8", sort_order: 30, is_active: true, is_closed: false },
];
function fullItem(it) {
  const s = STATUSES.find((x) => x.code === it.status_code);
  return { ...it, read_failed: false, owner_name: "ZZ Test", status_name: s?.name ?? null, status_color: s?.color ?? null, is_closed: false };
}

// ── 价格格子 / 校验（照 pt_quote.py）──
function cellKeys(q) {
  const out = [];
  for (const o of q.options) for (const h of o.hotels.length ? o.hotels : [null]) for (const v of q.vehicles) out.push({ o, h, v, k: `${o.key}|${h ? h.key : "-"}|${v.key}` });
  return out;
}
const optLabel = (o) => { let c = (o.code || "").trim(); if (/^\d+$/.test(c)) c = String(Number(c)); return c ? `Option ${c}` : o.title || "Option"; };
const vehLabel = (v) => (v.seats ? `${v.seats}-seat` : v.name || "Vehicle");
function cellLabel(o, h, v) { return [optLabel(o), ...(h ? [h.name || "hotel"] : []), vehLabel(v)].join(" · "); }
function cleanPrices(merged, q) {
  const out = {};
  for (const { o, h, v, k } of cellKeys(q)) {
    const x = merged[k];
    if (x == null || x === "") out[k] = null;
    else if (!Number.isInteger(x) || x < 0 || x > 10000000) throw new Error(`${cellLabel(o, h, v)}: the price must be from $0 to $100,000 per guest.`);
    else out[k] = x;
  }
  return out;
}
function problems(q) {
  const p = [];
  if (!q.trip.start_date || !q.trip.end_date) p.push("Travel dates: fill in both the first and the last day.");
  if (!q.trip.guests) p.push("Guests: fill in the number of guests.");
  if (!q.options.length) p.push("Add at least one option.");
  if (!q.vehicles.length) p.push("Pick at least one vehicle.");
  for (const o of q.options) {
    if (!o.title) p.push(`${optLabel(o)}: fill in the title.`);
    if (!o.days.length) p.push(`${optLabel(o)}: add at least one day.`);
    if (!o.hero_photo_ids.length) p.push(`${optLabel(o)}: pick 1 or 2 large photos.`);
    if (o.small_photo_ids.length < 3 || o.small_photo_ids.length > 5) p.push(`${optLabel(o)}: pick 3 to 5 small photos.`);
  }
  for (const { o, h, v, k } of cellKeys(q)) if (q.prices[k] == null) p.push(`Price table, ${cellLabel(o, h, v)}: no price.`);
  return p;
}
function summary(q) {
  const s = { id: q.id, quote_no: q.quote_no, status: q.status, item_id: q.item_id, item_no: q.item_no, item_status: q.item_status, revised_from: q.revised_from,
    client_name: q.client.name, start_date: q.trip.start_date, end_date: q.trip.end_date, options_n: q.options.length,
    created_at: q.created_at, updated_at: q.updated_at, generated_at: q.generated_at, created_by_name: q.created_by_name };
  if (!ctl.noListExtras) Object.assign(s, { guests: q.trip.guests, option_codes: q.options.map((o) => o.code) });
  return s;
}
const KINDS = { cities: () => cities, attractions: () => attractions, hotels: () => hotels, days: () => days, vehicles: () => vehicles };
const REQUIRED = { cities: ["name"], attractions: ["name"], hotels: ["name"], days: ["title"], vehicles: ["name", "seats"] };

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    if (p === "/__log") return send(res, 200, log);
    if (p === "/__ctl") {
      const b = JSON.parse((await readRaw(req)).toString() || "{}");
      if (b.reset) reset();
      delete b.reset;
      Object.assign(ctl, b);
      log.length = 0;
      return send(res, 200, ctl);
    }
    const raw = req.method === "GET" ? null : await readRaw(req);
    const isMultipart = (req.headers["content-type"] || "").startsWith("multipart/");
    let body = null;
    if (raw && !isMultipart) body = JSON.parse(raw.toString() || "null");
    const parts = isMultipart ? [...raw.toString("latin1").matchAll(/name="([^"]+)"(?:; filename="([^"]*)")?/g)].map((x) => ({ field: x[1], filename: x[2] })) : null;
    log.push({ method: req.method, path: p, query: url.search, body: isMultipart ? { multipart: raw.length, parts } : body });

    if (p === "/auth/login") { res.setHeader("Content-Type", "text/html"); return res.end("<h1>LEGACY LOGIN</h1>"); }
    if (p === "/api/me/permissions") return send(res, 200, permsBody(ctl.role));
    if (p === "/api/me") return send(res, 200, { id: 1, username: "zztest", display_name: "ZZ Test", initials: "ZT", role: ctl.role, is_admin: ctl.role !== "staff", is_superadmin: ctl.role === "superadmin" });
    // quotation 页面开关：员工可见（不然非 Super Admin 整页不画）。
    if (p === "/api/settings/dashboard-widgets") return send(res, 200, { readable: true, widgets: [{ key: "quotation", label: "Quotation", visibility: "staff", default: "super_admin_only", visible_to_me: true }] });
    if (p.startsWith("/api/user-prefs/")) return send(res, 200, { key: p.split("/").pop(), value: null });
    if (p === "/api/nav-config") return send(res, 404, { detail: "Not Found" });
    if (ctl.unauth && (p.startsWith("/api/pt") || p.startsWith("/api/workspace"))) return send(res, 401, { detail: "Not authenticated" });

    // ── 工作项 ──
    if (p === "/api/workspace/statuses") return send(res, 200, { statuses: STATUSES });
    if (p === "/api/workspace/colleagues") return send(res, 200, { colleagues: [{ id: 1, name: "ZZ Test" }] });
    let m = /^\/api\/workspace\/items\/(\d+)$/.exec(p);
    if (m) {
      const it = items.find((i) => i.id === Number(m[1]));
      return it ? send(res, 200, fullItem(it)) : send(res, 404, { detail: "Work item not found." });
    }
    m = /^\/api\/workspace\/items\/(\d+)\/pt-quotes$/.exec(p);
    if (m) return send(res, 200, { quotes: quotes.filter((q) => q.item_id === Number(m[1])).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)).map(summary) });

    const rates = ctl.role === "admin" || ctl.role === "superadmin";
    const needRates = () => (rates ? false : (send(res, 403, { detail: "You do not have permission to edit the library." }), true));

    // ── meta / products ──
    if (p === "/api/pt/meta") {
      return send(res, 200, { layouts: [{ key: "southwest_dark", name: "Southwest Dark" }], default_layout: "southwest_dark",
        option_inclusions: terms.find((t) => t.key === "pt_option_inclusions").value.split("\n").filter(Boolean), default_texts: defaultTexts() });
    }
    if (p === "/api/pt/products") {
      const q = (url.searchParams.get("q") || "").toLowerCase();
      const all = [{ product_code: "UAC01", product_name: "Upper Antelope Canyon Tour", internal_name: "" }, { product_code: "GCS01", product_name: "Grand Canyon South Rim", internal_name: "" }];
      return send(res, 200, { products: all.filter((x) => !q || x.product_code.toLowerCase().includes(q) || x.product_name.toLowerCase().includes(q)) });
    }

    // ── 酒店截图读字（不写库）──
    if (p === "/api/pt/library/hotels/extract" && req.method === "POST") {
      if (needRates()) return;
      const mode = ctl.extract;
      if (ctl.extractDelay) await new Promise((r) => setTimeout(r, ctl.extractDelay));
      if (mode === "hang") return; // 不回答：页面自己超时
      if (mode === "e400") return send(res, 400, { detail: "Couldn't read this image. Fill in by hand." });
      if (mode === "e503") return send(res, 503, { detail: "Reading screenshots is not set up yet. Fill in by hand." });
      if (mode === "e500") return send(res, 500, { detail: "Internal Server Error" });
      if (mode === "partial")
        return send(res, 200, { fields: { name: "ZZ Test Canyon View Lodge", address: "", city_id: null, heading: "", description: "", breakfast_included: null, rate_per_night: null, rate_note: "" }, city_read: "", city_matched: false });
      if (mode === "nocity")
        return send(res, 200, { fields: { name: "ZZ Test Red Cliffs Motel", address: "55 W Center St, Kanab, UT 84741", city_id: null, heading: "", description: "", breakfast_included: false, rate_per_night: null, rate_note: "" }, city_read: "Kanab, UT", city_matched: false });
      return send(res, 200, { fields: { name: "ZZ Test Canyon View Lodge", address: "", city_id: 2, heading: "ZZ Test Canyon View Lodge | Lakeside Rooms Near Horseshoe Bend",
        description: "A quiet lodge above the lake with free parking.", breakfast_included: true, rate_per_night: "189.50", rate_note: "from screenshot" }, city_read: "Page, AZ", city_matched: true });
    }

    // ── 素材库 ──
    m = /^\/api\/pt\/library\/([a-z]+)(?:\/(\d+))?$/.exec(p);
    if (m) {
      const get = KINDS[m[1]];
      if (!get) return send(res, 404, { detail: "Not found." });
      let list = get();
      if (req.method === "GET") {
        if (url.searchParams.get("active_only") !== "false") list = list.filter((x) => x.is_active);
        return send(res, 200, { items: list });
      }
      if (needRates()) return;
      if (body && body.name === "ZZ Test bad") return send(res, 400, { detail: "Name must be text of at most 120 characters." });
      if (req.method === "POST") {
        for (const f of REQUIRED[m[1]]) if (body[f] == null || body[f] === "") return send(res, 400, { detail: `${f} is empty.` });
        if (m[1] === "cities" && cities.some((c) => c.name.toLowerCase() === body.name.toLowerCase() && (c.state || "").toLowerCase() === (body.state || "").toLowerCase())) return send(res, 400, { detail: "This city is already in the list." });
        const it = { id: ++idSeq, sort_order: 0, is_active: true, updated_at: new Date().toISOString(), ...body };
        if (it.rate_per_night != null && it.rate_per_night !== "") it.rate_per_night = Number(it.rate_per_night).toFixed(2);
        if ("photos" in it) it.photos = it.photos.map((x) => ({ ...ph(x.photo_id, x.is_cover) }));
        list.push(it);
        return send(res, 200, it);
      }
      const it = list.find((x) => x.id === Number(m[2]));
      if (!it) return send(res, 404, { detail: "Not found." });
      Object.assign(it, body, { updated_at: new Date().toISOString() });
      if ("rate_per_night" in body && body.rate_per_night != null) it.rate_per_night = Number(body.rate_per_night).toFixed(2);
      if ("photos" in body) it.photos = body.photos.map((x) => ph(x.photo_id, x.is_cover));
      return send(res, 200, it);
    }

    // ── 照片 ──
    m = /^\/api\/pt\/photos\/(\d+)\/image$/.exec(p);
    if (m) { res.setHeader("Content-Type", "image/png"); return res.end(PNG); }
    if (p === "/api/pt/photos" && req.method === "GET") return send(res, 200, { photos: photos.filter((x) => x.is_active), max_bytes: ctl.maxBytes });
    if (p === "/api/pt/photos" && req.method === "POST") {
      if (needRates()) return;
      if (raw.length > ctl.maxBytes + 2000) return send(res, 400, { detail: "This photo is too large." });
      const ph2 = { id: ++idSeq, sha256: `sha${idSeq}`, mime: "image/png", width: 1, height: 1, size_bytes: raw.length, caption: "", is_active: true, created_at: NOW, existing: false };
      photos.push(ph2);
      return send(res, 200, ph2);
    }

    // ── 默认文字 ──
    if (p === "/api/pt/settings") { if (needRates()) return; return send(res, 200, { terms, photo_max_bytes: ctl.maxBytes }); }
    if (p === "/api/pt/settings/terms") {
      if (needRates()) return;
      for (const [k, v] of Object.entries(body)) {
        const t = terms.find((x) => x.key === k);
        if (!t) return send(res, 400, { detail: `Unknown setting: ${k}.` });
        if (t.kind === "number" && !/^\d+$/.test(String(v))) return send(res, 400, { detail: `${t.label} must be a whole number from 1 to 365.` });
        t.value = String(v);
      }
      return send(res, 200, { terms });
    }

    // ── 报价 ──
    if (p === "/api/pt/quotes" && req.method === "GET") return send(res, 200, { quotes: [...quotes].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)).map(summary) });
    if (p === "/api/pt/quotes" && req.method === "POST") {
      let itemId = body?.item_id;
      if (itemId == null) {
        itemId = ++idSeq;
        items.push({ ...items[0], id: itemId, item_no: `WS-${itemId}` });
      } else if (!items.some((i) => i.id === itemId)) return send(res, 404, { detail: "Work item not found." });
      const q = blankQuote(++quoteSeq, itemId, { created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      quotes.push(q);
      return send(res, 200, q);
    }
    m = /^\/api\/pt\/quotes\/(\d+)(?:\/(preview|generate|revise|pdf))?$/.exec(p);
    if (m) {
      const q = quotes.find((x) => x.id === Number(m[1]));
      if (!q) return send(res, 404, { detail: "Quote not found." });
      const action = m[2];
      if (!action && req.method === "GET") return send(res, 200, q);
      if (!action && req.method === "PUT") {
        if (q.status !== "draft") return send(res, 400, { detail: "This quote has been generated and is locked. Use Revise to make a new draft." });
        for (const k of ["client", "trip", "options", "vehicles", "texts", "layout", "internal_note"]) if (k in body) q[k] = body[k];
        try {
          q.prices = cleanPrices({ ...q.prices, ...(body.prices || {}) }, q);
        } catch (e) {
          return send(res, 400, { detail: e.message });
        }
        q.updated_at = new Date().toISOString();
        return send(res, 200, q);
      }
      if (action === "preview") {
        if (ctl.failPreview) return send(res, 400, { detail: ctl.failPreview });
        const pr = problems(q);
        if (pr.length) return send(res, 400, { detail: "Not ready yet: " + pr.join(" | ") });
        res.setHeader("Content-Type", "application/pdf");
        return res.end("%PDF-1.4 mock preview");
      }
      if (action === "generate") {
        if (ctl.failGenerate) return send(res, 400, { detail: ctl.failGenerate });
        if (q.status !== "draft") return send(res, 400, { detail: "This quote has already been generated. Use Revise to make a new version." });
        const pr = problems(q);
        if (pr.length) return send(res, 400, { detail: "Not ready yet: " + pr.join(" | ") });
        Object.assign(q, { status: "generated", quote_no: `NPE-2026-${String(++quoteSeq).padStart(4, "0")}`, generated_at: new Date().toISOString(), generated_by_name: "ZZ Test", updated_at: new Date().toISOString() });
        const it = items.find((i) => i.id === q.item_id);
        if (it) { it.status_code = "quote_sent"; it.next_step = `Send ${q.quote_no} to the client`; }
        return send(res, 200, q);
      }
      if (action === "revise") {
        if (q.status !== "generated") return send(res, 400, { detail: "Only a generated quote can be revised. This one is still a draft; edit it directly." });
        const n = blankQuote(++quoteSeq, q.item_id, { ...JSON.parse(JSON.stringify(q)), id: quoteSeq, status: "draft", quote_no: null, revised_from: q.id, generated_at: null, generated_by_name: "", updated_at: new Date().toISOString() });
        quotes.push(n);
        return send(res, 200, n);
      }
      if (action === "pdf") {
        if (q.status !== "generated") return send(res, 400, { detail: "This quote is still a draft. Use Preview, or Generate it first." });
        res.setHeader("Content-Type", "application/pdf");
        return res.end("%PDF-1.4 mock");
      }
    }
    return send(res, 404, { detail: "Not Found" });
  })
  .listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("pt mock up"));
