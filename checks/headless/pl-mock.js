// 模拟后端：Pickup Locations 页。控制：POST /__ctl {fail401, staff, failList}；GET /__log。
const http = require("http");
const ctl = { fail401: false, staff: false, failList: false, depFail: false, split: false, timesFail: false, importFail: false, importConflict: false, previewBad: false, direction: false, dirFail: false, event: false, tourTimes: false, tourFail: false, tourConflict: false };
// 置顶 72：POST /__ctl {direction:true} ⇒ GET 每行带 direction（后端 57 的形状），另加三家团车酒店；dirFail ⇒ PATCH /direction 400。
const DIR_SEED = { Bellagio: "flexible", "Treasure Island": "flexible" };
const DIR_EXTRA = [
  { hotel_name: "Aria", instruction_short: "Aria", direction: "south" },
  { hotel_name: "Wynn", instruction_short: "Wynn", direction: "north" },
  { hotel_name: "ZZ Test Direction Inn", instruction_short: "ZZ", direction: null },
];
const log = [];
let nextId = 50;
let locations = [
  { id: 1, hotel_name: "Aria", photo_url: "https://nationalparkexpress.com/pickup/aria", instruction: "Meet at the tour lobby", instruction_short: "Tour lobby", aliases: "", map_image_url: "https://example.test/aria.png\nhttps://example.test/missing.png", is_active: true, is_tour_departure: false },
  { id: 2, hotel_name: "Resorts World", photo_url: null, instruction: null, instruction_short: "", aliases: "ResortsWLD, RWLV", map_image_url: "", is_active: true },
  { id: 3, hotel_name: "ZZ Test Qzx \"Quote\" <b>Inn</b>", photo_url: "javascript:alert(1)", instruction: "x", instruction_short: "y", aliases: "", map_image_url: "", is_active: false },
];
const OLD_INN = [["Hotel Name", "Old Inn"], ["Photo URL", ""], ["Details (email & guest page & AI Agent)", "Gone"], ["Short (for SMS)", ""], ["Aliases", ""], ["Map image", ""], ["Tour bus departure", "No"]];
const ACTION_LOG = [
  { id: "3-1", at: "2026-10-01T16:00:00+00:00", by: "Annie Z", action: "update", label: "Aria", what: "Short (for SMS)", from: "Lobby", to: "Tour lobby" },
  ...OLD_INN.map(([what, from], i) => ({ id: `2-${i + 1}`, at: "2026-09-30T16:00:00+00:00", by: "annie", action: "delete", label: "Old Inn", what, from, to: null })),
  { id: "1-1", at: "2026-09-29T16:00:00+00:00", by: "Max", action: "deactivate", label: "ZZ Test", what: "Status", from: "Active", to: "Inactive" },
];
const OLDER = [{ id: "0-1", at: "2026-08-21T16:00:00+00:00", by: "Max", action: "update", label: "", what: "Imported 12 hotels from the old list", from: null, to: null }];
const entries = [
  { id: 3, entity_id: "1", label: "Aria", action: "update", before: { hotel_name: "Aria", instruction_short: "Lobby", photo_url: "", instruction: "", aliases: "", map_image_url: "" }, after: { hotel_name: "Aria", instruction_short: "Tour lobby", photo_url: "", instruction: "", aliases: "", map_image_url: "" }, actor: "annie", actor_name: "Annie Z", created_at: "2026-10-01T16:00:00+00:00" },
  { id: 2, entity_id: "9", label: "Old Inn", action: "delete", before: { hotel_name: "Old Inn", photo_url: "", instruction: "Gone", instruction_short: "", aliases: "", map_image_url: "" }, after: null, actor: "annie", actor_name: "", created_at: "2026-09-30T16:00:00+00:00" },
  { id: 1, entity_id: "3", label: "ZZ Test", action: "deactivate", before: { is_active: true }, after: { is_active: false }, actor: "max", actor_name: "Max", created_at: "2026-09-29T16:00:00" },
];

// ── split（preview v3 Pickup 分开 + Shuttle 站时间）：POST /__ctl {split:true} 换成下面这份数据 ──
// 形状照 preview「需要后端」B1–B3b 暂定。季节按今天（LA）算：Summer = 今天前 30 天到后 3 天，Winter = 接着 120 天，之后没接上。
const ymd = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(d);
const plusDays = (s, n) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const TODAY = ymd(new Date());
const ROUTES = [
  { product_id: 11, label: "Las Vegas → St George" },
  { product_id: 12, label: "Las Vegas → Zion" },
  { product_id: 13, label: "St George → Las Vegas" },
  { product_id: 14, label: "Las Vegas → Page" },
];
const routeLabel = (id) => ROUTES.find((r) => r.product_id === id)?.label ?? `#${id}`;
let seasons = [];
let nextSeasonId = 3;
const tm = (product_id, run_no, season_id, stop_time) => ({ product_id, route_label: routeLabel(product_id), run_no, season_id, stop_time, no_service: stop_time === null });
function splitData() {
  seasons = [
    { id: 1, name: `Summer ${plusDays(TODAY, -30).slice(0, 4)}`, starts_on: plusDays(TODAY, -30), ends_on: plusDays(TODAY, 3) },
    { id: 2, name: `Winter ${plusDays(TODAY, 4).slice(0, 4)}`, starts_on: plusDays(TODAY, 4), ends_on: plusDays(TODAY, 124) },
  ];
  const base = { photo_url: null, instruction: "Meet at the front entrance", aliases: "", map_image_url: "", is_active: true, is_tour_departure: false };
  return [
    { ...base, id: 1, hotel_name: "Bellagio", instruction_short: "Bell", is_tour_bus: true, is_shuttle: false, times: [] },
    { ...base, id: 2, hotel_name: "Treasure Island", instruction_short: "TI", is_tour_departure: true, is_tour_bus: true, is_shuttle: true, times: [tm(11, 1, 1, "07:00"), tm(11, 1, 2, "07:30"), tm(12, 1, 1, "06:30"), tm(12, 1, 2, null)] },
    { ...base, id: 3, hotel_name: "St George – Main St", instruction_short: "St George", is_tour_bus: false, is_shuttle: true, times: [tm(11, 1, 1, "09:45"), tm(11, 1, 2, "10:15"), tm(13, 1, 1, "15:30")] },
    { ...base, id: 4, hotel_name: "Kanab – Visitor Center", instruction_short: "Kanab", is_tour_bus: false, is_shuttle: true, times: [] },
    { ...base, id: 5, hotel_name: "The Strat", instruction_short: "Strat", is_tour_bus: null, is_shuttle: null, times: [] },
  ];
}
// ── Tour pickup times（12-14，后端 [68d67b] 草案）：POST /__ctl {tourTimes:true} 才有这组接口（没开 = 404，同后端还没上线）；
// tourFail ⇒ PUT 整批 400（detail 写明哪一格）。列故意不按字母排，检查前端照数组顺序画列。
const TOUR_TYPES = [
  { key: "upper_antelope", label: "Upper Antelope" },
  { key: "hoover_dam", label: "Hoover Dam" },
  { key: "grand_canyon_west", label: "GC West Rim" },
];
let tourTimes = [];
function tourTimesSeed() {
  tourTimes = [
    { location_id: 1, tour_type: "upper_antelope", stop_time: "05:05" },
    { location_id: 1, tour_type: "grand_canyon_west", stop_time: "06:15" },
    { location_id: 2, tour_type: "upper_antelope", stop_time: "05:14" },
    { location_id: 2, tour_type: "hoover_dam", stop_time: "09:59" },
    { location_id: 2, tour_type: "grand_canyon_west", stop_time: "00:10" },
  ].map((t) => ({ ...t, updated_at: "2026-12-14T16:00:00+00:00", updated_by: "Annie Z" }));
}
function tourTimesBody() {
  const locs = locations.filter((l) => l.is_tour_bus).map((l) => ({ location_id: l.id, hotel_name: l.hotel_name }));
  return { tour_types: TOUR_TYPES, locations: locs, times: tourTimes };
}
function overlapError(list) {
  const s = [...list].sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  for (let i = 1; i < s.length; i++) if (s[i].starts_on <= s[i - 1].ends_on) return `${s[i - 1].name} and ${s[i].name} overlap.`;
  return null;
}
function timesError(times) {
  const seen = new Set();
  for (const t of times) {
    if (!seasons.some((x) => x.id === t.season_id)) return "That season does not exist.";
    if (!ROUTES.some((r) => r.product_id === t.product_id)) return "That route is not a shuttle product.";
    if (!t.no_service && !/^\d\d:\d\d$/.test(t.stop_time || "")) return "Time is not valid.";
    const k = `${t.product_id}|${t.run_no}|${t.season_id}`;
    if (seen.has(k)) return `${routeLabel(t.product_id)} is listed twice for one season.`;
    seen.add(k);
  }
  return null;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve) => {
    let d = "";
    req.on("data", (c) => (d += c));
    req.on("end", () => resolve(d ? JSON.parse(d) : null));
  });
}
function readRaw(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}
// ⬆ Import（全站通用导入，后端还没上；形状是前端提给后端的，见 types/pickup-locations.ts PickupImportRow）。
const IMPORT_PREVIEW = {
  columns: ["hotel_name", "instruction_short", "aliases", "is_tour_departure"],
  rows: [
    { status: "update", id: 1, row: 2, values: { hotel_name: "Aria", instruction_short: "Tour lobby east", aliases: "", is_tour_departure: "No" }, before: { instruction_short: "Tour lobby" }, changed: ["instruction_short"], blanked: ["aliases"], errors: [], matched_alias: null },
    { status: "update", id: 2, row: 3, values: { hotel_name: "RWLV", instruction_short: "", aliases: "ResortsWLD, RWLV", is_tour_departure: "Yes" }, before: { is_tour_departure: "No" }, changed: ["is_tour_departure"], blanked: ["instruction_short"], errors: [], matched_alias: "RWLV" },
    { status: "new", id: null, row: 4, values: { hotel_name: "ZZ Test Import Inn", instruction_short: "Front door", aliases: "", is_tour_departure: "No" }, before: {}, changed: [], blanked: [], errors: [], matched_alias: null },
    { status: "error", id: null, row: 5, values: { hotel_name: "ZZ Test <b>Long</b>", instruction_short: "x".repeat(130), aliases: "", is_tour_departure: "No" }, before: {}, changed: [], blanked: [], errors: [{ field: "instruction_short", message: "Short (for SMS) is 130 characters — the limit is 120." }], matched_alias: null },
    { status: "error", id: null, row: 6, values: { hotel_name: "ZZ Test Import Inn", instruction_short: "", aliases: "", is_tour_departure: "" }, before: {}, changed: [], blanked: [], errors: [{ field: null, message: "Repeated above — skipped." }], matched_alias: null },
  ],
  // 后端 G220（76de8f3）：preview 多 counts；matched_alias 只在按别名对上时才有（这里照旧都给）。
  counts: { new: 1, update: 2, unchanged: 0, error: 2 },
};
function validate(body, selfId) {
  if (body.instruction_short.length > 120) return `Short (for SMS) is ${body.instruction_short.length} characters — the limit is 120.`;
  if (body.map_image_url.split("\n").filter(Boolean).length > 2) return "Up to 2 map images per hotel";
  if (!body.hotel_name) return "hotel_name is required";
  if (selfId === undefined && locations.some((l) => l.hotel_name.toLowerCase() === body.hotel_name.toLowerCase())) return `"${body.hotel_name}" already exists`;
  for (const a of body.aliases.split(",").map((x) => x.trim()).filter(Boolean)) {
    const other = locations.find((l) => l.id !== selfId && l.aliases.toLowerCase().split(/,\s*/).includes(a.toLowerCase()));
    if (other) return `"${a}" already points to "${other.hotel_name}".`;
  }
  return null;
}

// 类别至少勾一个（后端原话）；event 时三个勾（G420 后端 400 原话）。
function typeError(body) {
  if (!ctl.split || !("is_tour_bus" in body)) return null;
  if (ctl.event) return !body.is_tour_bus && !body.is_shuttle && !body.is_event ? "Pick at least one type: Tour bus pick-up, Shuttle stop or Event pick-up." : null;
  return !body.is_tour_bus && !body.is_shuttle ? "Pick Tour bus, Shuttle, or both." : null;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") {
    const b = await readBody(req);
    if (b && b.split && !ctl.split) locations = splitData();
    // G420：POST /__ctl {event:true} ⇒ 每行带 is_event（后端 v199 的形状：另两个有值 ⇒ false，三个都没归类 ⇒ null），
    // Bellagio 也是 Event，另加只勾 Event 的 ZZ Test Stadium、Shuttle + Event 的 ZZ Test Airport；{event:false} 去掉这些。
    if (b && b.event && !ctl.event) {
      for (const l of locations) l.is_event = l.is_tour_bus == null && l.is_shuttle == null ? null : l.hotel_name === "Bellagio";
      const base = { photo_url: null, instruction: "Meet at the bus lot", aliases: "", map_image_url: "", is_active: true, is_tour_departure: false, times: [] };
      locations.push({ ...base, id: nextId++, hotel_name: "ZZ Test Stadium", instruction_short: "Stadium lot", is_tour_bus: false, is_shuttle: false, is_event: true });
      locations.push({ ...base, id: nextId++, hotel_name: "ZZ Test Airport", instruction_short: "Airport T1", is_tour_bus: false, is_shuttle: true, is_event: true });
    }
    if (b && b.event === false && ctl.event) {
      locations = locations.filter((l) => !/^ZZ Test (Stadium|Airport|Event)/.test(l.hotel_name));
      for (const l of locations) delete l.is_event;
    }
    if (b && b.direction && !ctl.direction) {
      for (const l of locations) if (!("direction" in l)) l.direction = DIR_SEED[l.hotel_name] ?? null;
      for (const x of DIR_EXTRA) locations.push({ id: nextId++, photo_url: null, instruction: "Meet at the front entrance", aliases: "", map_image_url: "", is_active: true, is_tour_departure: false, is_tour_bus: true, is_shuttle: false, times: [], ...x });
    }
    if (b && b.tourTimes) tourTimesSeed();
    Object.assign(ctl, b);
    return send(res, 200, ctl);
  }
  if (p === "/auth/login") { res.setHeader("Content-Type", "text/html"); return res.end("LOGIN"); }
  const entry = { method: req.method, path: p, query: url.search };
  log.push(entry);
  if (ctl.fail401) return send(res, 401, { detail: "Authentication required" });
  if (p === "/api/me") return send(res, 200, { id: 1, username: "zztest", display_name: "ZZ Test", initials: "ZT", role: ctl.staff ? "staff" : "admin", is_admin: !ctl.staff, is_superadmin: false });
  if (p === "/api/pickup-locations/import/preview" || p === "/api/pickup-locations/import/commit") {
    const raw = await readRaw(req);
    entry.hasFile = /filename="pl-import\.csv"/.test(raw);
    if (p.endsWith("/preview")) {
      if (ctl.previewBad) return send(res, 400, { detail: "Missing column: Hotel Name" });
      return send(res, 200, IMPORT_PREVIEW);
    }
    if (ctl.importFail) return send(res, 500, { detail: "Database is busy" });
    // 后端原话（pickup_locations.py）：整批一个事务，中途有人改了酒店清单就 409、全回滚。
    if (ctl.importConflict) return send(res, 409, { detail: "Someone changed the hotel list while this file was being saved. Nothing was saved — check the preview again." });
    locations.find((l) => l.id === 1).instruction_short = "Tour lobby east";
    locations.find((l) => l.id === 2).is_tour_departure = true;
    locations.push({ id: nextId++, hotel_name: "ZZ Test Import Inn", photo_url: null, instruction: null, instruction_short: "Front door", aliases: "", map_image_url: "", is_active: true, is_tour_departure: false });
    return send(res, 200, { created: 1, updated: 2, unchanged: 0, skipped: 2 });
  }
  // G203 共用读接口（后端 3686fea）：第一页 + next_cursor，before=older 再给一页更早的。
  if (p === "/api/pickup-locations/action-log") {
    if (url.searchParams.get("before") === "older") return send(res, 200, { entries: OLDER, next_cursor: null });
    return send(res, 200, { entries: ACTION_LOG, next_cursor: "older" });
  }
  if (p === "/api/pickup-locations/seasons") {
    if (!ctl.split) return send(res, 404, { detail: "Not Found" });
    if (req.method === "PUT") {
      const body = await readBody(req);
      entry.body = body;
      const err = overlapError(body.seasons);
      if (err) return send(res, 400, { detail: err });
      // b0 定稿：删掉还有站在用的季节 ⇒ 409，detail 一句话。
      const keep = new Set(body.seasons.map((x) => x.id).filter(Boolean));
      const used = seasons.find((s) => !keep.has(s.id) && locations.some((l) => (l.times ?? []).some((t) => t.season_id === s.id)));
      if (used) return send(res, 409, { detail: `${used.name} still has stop times. Remove them first.` });
      seasons = body.seasons.map((x) => ({ ...x, id: x.id ?? nextSeasonId++ }));
    }
    return send(res, 200, { seasons: [...seasons].sort((a, b) => a.starts_on.localeCompare(b.starts_on)) });
  }
  if (p === "/api/pickup-locations/tour-times") {
    if (!ctl.tourTimes) return send(res, 404, { detail: "Not Found" });
    if (req.method === "PUT") {
      const body = await readBody(req);
      entry.body = body;
      const changes = body.changes || [];
      const seen = new Set();
      for (const c of changes) {
        const loc = locations.find((l) => l.id === c.location_id);
        const tt = TOUR_TYPES.find((t) => t.key === c.tour_type);
        const k = c.location_id + "|" + c.tour_type;
        if (seen.has(k)) return send(res, 400, { detail: "The same box is listed twice. Reload the page and try again." });
        seen.add(k);
        if (!tt) return send(res, 400, { detail: `${loc?.hotel_name ?? "#" + c.location_id}: tour ${c.tour_type} is not on the list any more. Reload the page and try again.` });
        if (c.stop_time !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(c.stop_time)) return send(res, 400, { detail: `Time not understood: ${String(c.stop_time).slice(0, 20)}. Use the time picker.` });
      }
      // 后端 pickup_locations.py save_tour_times：409 = 跟别人同时存撞上了（IntegrityError）。报错原文照后端 pickup_tour_times.py。
      if (ctl.tourConflict) return send(res, 409, { detail: "Someone else changed these times just now. Reload the page and try again." });
      if (ctl.tourFail) return send(res, 400, { detail: "A hotel is no longer an active Tour bus pick-up. Reload the page and try again." });
      for (const c of changes) {
        tourTimes = tourTimes.filter((t) => !(t.location_id === c.location_id && t.tour_type === c.tour_type));
        if (c.stop_time) tourTimes.push({ ...c, updated_at: new Date().toISOString(), updated_by: "ZZ Test" });
      }
    }
    return send(res, 200, tourTimesBody());
  }
  if (p === "/api/pickup-locations/shuttle-routes") {
    if (!ctl.split) return send(res, 404, { detail: "Not Found" });
    return send(res, 200, { routes: ROUTES });
  }
  if (p === "/api/pickup-locations" && req.method === "GET") {
    if (ctl.failList) return send(res, 500, { detail: "Internal Server Error" });
    // arrival：后端 samsara-arrivals 上线了（每条带 latitude / longitude / arrival_radius_m，默认 10）。
    const withArrival = (l) => (ctl.arrival ? { latitude: null, longitude: null, arrival_radius_m: 10, ...l } : l);
    return send(res, 200, { locations: [...locations].sort((a, b) => a.hotel_name.localeCompare(b.hotel_name)).map(withArrival) });
  }
  // PATCH …/arrival-point（后端 samsara_arrivals.clean_point 同样的校验和原话）。
  const ap = p.match(/^\/api\/pickup-locations\/(\d+)\/arrival-point$/);
  if (ap && req.method === "PATCH") {
    const body = await readBody(req);
    entry.body = body;
    if (ctl.arrivalFail) return send(res, 500, { detail: "Internal Server Error" });
    const { latitude: lat, longitude: lon, radius_m: r } = body;
    if ((lat == null) !== (lon == null)) return send(res, 400, { detail: "Send both latitude and longitude, or neither to clear them." });
    if (lat != null && (typeof lat !== "number" || typeof lon !== "number")) return send(res, 400, { detail: "Latitude and longitude must be numbers." });
    if (r != null && (!Number.isInteger(r) || r < 1 || r > 500)) return send(res, 400, { detail: "radius_m must be a whole number from 1 to 500." });
    const loc = locations.find((l) => l.id === Number(ap[1]));
    if (!loc) return send(res, 404, { detail: "That hotel is not in the list any more." });
    Object.assign(loc, { latitude: lat, longitude: lon, arrival_radius_m: r ?? loc.arrival_radius_m ?? 10 });
    return send(res, 200, { success: true, latitude: loc.latitude, longitude: loc.longitude, arrival_radius_m: loc.arrival_radius_m });
  }
  if (p === "/api/pickup-locations" && req.method === "POST") {
    const body = await readBody(req);
    entry.body = body;
    const err = validate(body) || typeError(body);
    if (err) return send(res, 400, { detail: err });
    const loc = { id: nextId++, ...body, is_active: true, ...(ctl.split ? { times: [] } : {}) };
    locations.push(loc);
    return send(res, 200, { id: loc.id, hotel_name: loc.hotel_name });
  }
  let m = p.match(/^\/api\/pickup-locations\/(\d+)$/);
  if (m && req.method === "PUT") {
    const body = await readBody(req);
    entry.body = body;
    const err = validate(body, Number(m[1])) || typeError(body) || (ctl.split && body.times ? timesError(body.times) : null) || (ctl.split && ctl.timesFail ? "Las Vegas → St George is listed twice for one season." : null);
    if (err) return send(res, 400, { detail: err });
    const loc = locations.find((l) => l.id === Number(m[1]));
    Object.assign(loc, body);
    if (ctl.split && body.times) loc.times = body.times.map((t) => ({ ...t, route_label: routeLabel(t.product_id) }));
    return send(res, 200, { success: true });
  }
  if (m && req.method === "DELETE") {
    if (m[1] === "1") return send(res, 409, { detail: "Aria is in the Dispatch schedule (Oct 3). It cannot be deleted while it is scheduled." });
    locations = locations.filter((l) => l.id !== Number(m[1]));
    return send(res, 200, { success: true });
  }
  m = p.match(/^\/api\/pickup-locations\/(\d+)\/direction$/);
  if (m && req.method === "PATCH") {
    const body = await readBody(req);
    entry.body = body;
    if (ctl.dirFail || !["north", "south", "flexible", null].includes(body.direction)) return send(res, 400, { detail: "Direction must be North, South, Flexible, or Not set." });
    const loc = locations.find((l) => l.id === Number(m[1]));
    if (!loc) return send(res, 404, { detail: "That hotel is not in the list any more." });
    loc.direction = body.direction;
    return send(res, 200, { success: true, direction: body.direction });
  }
  m = p.match(/^\/api\/pickup-locations\/(\d+)\/tour-departure$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    if (ctl.depFail) return send(res, 403, { detail: "Admin access required" });
    locations.find((l) => l.id === Number(m[1])).is_tour_departure = body.tour_departure;
    return send(res, 200, { success: true, is_tour_departure: body.tour_departure });
  }
  m = p.match(/^\/api\/pickup-locations\/(\d+)\/active$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    locations.find((l) => l.id === Number(m[1])).is_active = body.active;
    return send(res, 200, { success: true, is_active: body.active });
  }
  send(res, 404, { detail: "mock: not found" });
}).listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("pickup mock on", process.env.MOCK_PORT || 8799));
