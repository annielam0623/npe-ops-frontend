// 模拟后端：Products 页。控制：POST /__ctl {fail401, staff, failMissing}；GET /__log。
const http = require("http");
// G374：每团的票名改名表（manifest_id → rows）。
const ticketLabels = {
  1: [
    { id: 1, source: "Adult +skywalk +Meal Voucher", label: "Premium" },
    { id: 2, source: "Adult +skywalk +Grab and Go lunch", label: "Sky + GnG" },
    { id: 3, source: "Adult Premium", label: "Premium" },
  ],
};
let nextTicketId = 10;
const ctl = { fail401: false, staff: false, failMissing: false, slowNextProductPut: 0, slowNextGroupPut: 0, noRelay: false, relayFail: false, failSection: 0, categories: false, forecastSettings: false, forecastFail: "", g198: false, cfmSections: ["UPPER"], g199: false, rezdySlow: 0, rezdy503: false, rezdyEmpty: false };
let busOrder = [];
// task/relay-print：Short name（团 + 节）。
let shortNames = { group: "Antelope", sections: { LOWER: "Lower", "Canyon X": "" } };
// 7 Days Forecast 设置（后端 G63）：团 1 有主块和单独成块的 SUNSET。
let fcNextId = 600;
const fc = {
  blocks: [
    { manifest_id: 1, section: "", name: "Upper Antelope", rows: ["UPPER", "LOWER", "X"] },
    { manifest_id: 1, section: "SUNSET", name: "Upper Antelope · SUNSET", rows: ["SUNSET"] },
    { manifest_id: 2, section: "", name: "Other tour", rows: ["TOUR"] },
    { manifest_id: 7, section: "", name: "Private", rows: ["BUS TOUR"] },
  ],
  run_days: [{ manifest_id: 1, section: "", weekdays: [1, 2, 3, 4, 5, 6] }],
  closed_dates: [{ id: 501, manifest_id: 1, section: "", date_from: "2026-11-26", date_to: "2026-11-26", note: "ZZ Test holiday" }],
  allotments: [
    { id: null, manifest_id: 1, row_label: "UPPER", section: "", time_label: "12:40p", max_pax: 30, date_from: null, date_to: null },
    { id: 502, manifest_id: 1, row_label: "LOWER", section: "", time_label: "11a", max_pax: 20, date_from: "2026-11-20", date_to: "2026-11-30" },
  ],
  unmatched: [
    { kind: "allotment", manifest_id: 1, section: null, row_label: "VIP LOWER", id: null, date_from: null, label: 'Max allotments for "VIP LOWER" (25, 11a)' },
    // Products 页顶部提醒区（attention-banner.tsx）④ 类用：manifest_id 7，kind order_detail——
    // 现有的 forecast 测试不会删它（run_days / allotment 的 DELETE 只按各自 kind 过滤），一直留着给提醒区测试用。
    { kind: "order_detail", manifest_id: 7, section: "", row_label: null, id: null, date_from: null, label: 'Lists each order for "BUS TOUR" (renamed section)' },
  ],
  order_detail_blocks: [],
};
const log = [];
const groups = [
  { id: 1, name: "upper_antelope", display_name: "Upper Antelope", booking_type: "bus_tour", is_active: true, sort_order: 1 },
  { id: 2, name: "shuttle_lv", display_name: "LV Shuttle", booking_type: "shuttle", is_active: true, sort_order: 2 },
  { id: 3, name: "old", display_name: "Old Group", booking_type: null, is_active: false, sort_order: 3 },
  // manifest-setup 的 Private（id 7）同时出现在这份清单里，和线上一致（两个接口本来是同一张表）；
  // 提醒区（attention-banner.tsx）④ 类跳过去时按它显示 Private，不用退到 "Tour #7"。
  { id: 7, name: "private", display_name: "Private", booking_type: "bus_tour", is_active: true, sort_order: 4 },
];
let products = [
  { id: 10, product_code: "UAC01", product_name: "Upper Antelope Bus", internal_name: "UA Bus", manifest_id: 1, booking_type: "bus_tour", is_active: true },
  { id: 11, product_code: "UAC02", product_name: "Upper Antelope VIP", internal_name: "", manifest_id: 1, booking_type: null, is_active: true },
  { id: 12, product_code: "SHT01", product_name: "LV Shuttle <b>x</b>", internal_name: "", manifest_id: 2, booking_type: "shuttle", is_active: true },
  { id: 13, product_code: "PFYF01", product_name: "", internal_name: "", manifest_id: null, booking_type: null, is_active: false },
  { id: 14, product_code: "LEG01", product_name: "Legacy", internal_name: "", manifest_id: null, booking_type: "weird_old", is_active: true },
];
let nextId = 100;
let nextExtraId = 50;
const missing = [
  { product_code: "NEW01", product_name: "ZZ Test New Tour", upcoming_rows: 5, total_rows: 7, first_date: "2026-10-05", last_date: "2026-11-02" },
  { product_code: "NEW02", product_name: "ZZ Test Fails", upcoming_rows: 2, total_rows: 2, first_date: "2026-10-09", last_date: "2026-10-09" },
  { product_code: "OLD01", product_name: "", upcoming_rows: 0, total_rows: 3, first_date: "2025-06-01", last_date: "2025-08-01" },
  // Products 页顶部提醒区（attention-banner.tsx）③ 类专用：别的测试都不碰这一条，past-only（不影响
  // "N products on upcoming orders" 那条断言），专门留给认领成功的 Leave as is 测试用。
  { product_code: "ZZTEST99", product_name: "ZZ Test Orphan Claim", upcoming_rows: 0, total_rows: 1, first_date: "2026-01-10", last_date: "2026-01-10" },
];
// + Add product（后端 d0 rezdy-catalog）：Rezdy 上的全部产品；接口自己去掉已在 Products 表里的码。
// 真后端不回名字含 test / draft 的产品（d0 12-09）；这里的 ZZ Test 名字只为照测试规矩，前端不按名字筛。
// 25 个 ZZ Test 产品 + NEW01（也在 missing 里，页面要把它去掉）+ RZFAIL（POST 回 400）。
const rezdyCatalog = [
  ...Array.from({ length: 25 }, (_, i) => ({ product_code: "RZ" + String(i + 1).padStart(2, "0"), name: "ZZ Test Rezdy Tour " + (i + 1), product_type: i % 3 ? "DAYTOUR" : "TRANSFER", internal_code: "", date_created: "2026-0" + ((i % 9) + 1) + "-15T10:00:00Z", date_updated: null })),
  { product_code: "NEW01", name: "ZZ Test New Tour", product_type: "DAYTOUR", internal_code: "", date_created: "2026-09-01T10:00:00Z", date_updated: null },
  { product_code: "RZFAIL", name: "ZZ Test Will Fail", product_type: "DAYTOUR", internal_code: "", date_created: null, date_updated: null },
];
const setup = {
  groups: [{ id: 1, display_name: "Upper Antelope", is_active: true, manifest_color: "#8db76f", manifest_lunch_note: null,
    guests_per_bus: 54, forecast_split_sections: [], section_order: [], relay_round: "relay",
    counters: [], extras: [{ id: 5, name: "HELI", seats: 12 }],
    products: [{ id: 10, manifest_id: 1, product_code: "UAC01", product_name: "Upper Antelope Bus", internal_name: "UA Bus", is_active: true, manifest_section: "", manifest_section_kind: "tour", manifest_extra_id: null, return_pickup_time: "", return_pickup_place: "" },
      { id: 11, manifest_id: 1, product_code: "UAC02", product_name: "Upper Antelope VIP", internal_name: "", is_active: true, manifest_section: "", manifest_section_kind: "tour", manifest_extra_id: null, return_pickup_time: "", return_pickup_place: "" }] }],
  kinds: [{ value: "tour", label: "Tour" }, { value: "outbound", label: "Shuttle outbound" }, { value: "inbound", label: "Shuttle inbound" }, { value: "roundtrip", label: "Shuttle round trip" }],
  default_section: "BUS TOUR",
  // 后端 7c 减 15：Morning Relay 第几轮按团设。ctl.noRelay = 后端还没上线（没有这两个键）。
  relay_rounds: [{ value: "", label: "Not on Morning Relay" }, { value: "relay", label: "1st Round" }, { value: "relay_2", label: "2nd Round" }],
};
// 第二个团（同线上：Private 是 manifests.id 7、bus_tour、没有单独成块）——测切换团后 Forecast 设置 9–11 跟着换（Annie 10-15 说 Private 里看不到第 11 项）。
setup.groups.push({ id: 7, display_name: "Private", is_active: true, manifest_color: null, manifest_lunch_note: null,
  guests_per_bus: 54, forecast_split_sections: [], section_order: [], relay_round: "",
  counters: [], extras: [], products: [] });
const tourLunch = { 1: null, 7: null };
const entries = [
  { id: 1, entity_id: "10", label: "UAC01", action: "update", before: { internal_name: "", manifest_id: 3, booking_type: null }, after: { internal_name: "UA Bus", manifest_id: 1, booking_type: "bus_tour" }, actor: "annie", actor_name: "Annie Z", created_at: "2026-10-02T16:00:00+00:00" },
];

const withGroup = (p) => {
  const g = groups.find((x) => x.id === p.manifest_id);
  return { ...p, group_name: g ? g.display_name : null, group_sort: g ? g.sort_order : null };
};
const categories = [
  { code: "bus_tour", display_name: "Bus Tour", is_builtin: true, is_active: true },
  { code: "shuttle", display_name: "Shuttle", is_builtin: true, is_active: true },
  { code: "ticket", display_name: "Ticket", is_builtin: true, is_active: true },
  { code: "unmapped", display_name: "Unmapped", is_builtin: true, is_active: true },
];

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

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") { Object.assign(ctl, await readBody(req)); return send(res, 200, ctl); }
  if (p === "/auth/login") { res.setHeader("Content-Type", "text/html"); return res.end("LOGIN"); }
  const entry = { method: req.method, path: p, query: url.search };
  log.push(entry);
  if (ctl.fail401) return send(res, 401, { detail: "Authentication required" });
  if (p === "/api/me") return send(res, 200, { id: 1, username: "zztest", display_name: "ZZ Test", initials: "ZT", role: ctl.staff ? "staff" : "admin", is_admin: !ctl.staff, is_superadmin: false });
  const B = "/api/settings/products";
  if (p === B && req.method === "GET") {
    const sorted = [...products].map(withGroup).sort((a, b) => (a.group_sort ?? 99) - (b.group_sort ?? 99) || a.product_name.localeCompare(b.product_name));
    // 产品来源标签（后端 95 加 source）：ctl.source ⇒ UAC01 rezdy、UAC02 tripguru、SHT01 both，其余不带（看缺字段不出标签）。
    const SRC = { UAC01: "rezdy", UAC02: "tripguru", SHT01: "both" };
    // G381 TripGuru twin（后端 33 草案）：ctl.twin ⇒ UAC01、SHT01 是 TG 产品 UAC02 选项的 Rezdy 别名（SHT01 historical）；
    // UAC02 是 TG 产品，两个选项：A → UAC01 + PZ81AB（不在 Products、historical）；B → SHT01。其余 twin=null、options=[]。
    const TWIN = {
      UAC01: { product_id: "tg-1", product_code: "UAC02", product_name: "ZZ Test TG Antelope", option_id: "opt-a", option_code: "OA", option_name: "ZZ Option A", is_primary: true, historical_order_only: false },
      SHT01: { product_id: "tg-1", product_code: "UAC02", product_name: "ZZ Test TG Antelope", option_id: "opt-b", option_code: "OB", option_name: "ZZ Option B", is_primary: true, historical_order_only: true, in_products: true },
      // TG 编码在 Products 里没有行（合同补 in_products）；产品名 / 选项名空着 ⇒ 用 option_code。
      PFYF01: { product_id: "tg-9", product_code: "PT92S6CJ", product_name: null, option_id: "opt-c", option_code: "OC", option_name: null, is_primary: true, historical_order_only: false, in_products: false },
    };
    const OPTS = {
      UAC02: [
        { option_id: "opt-a", option_code: "OA", option_name: "ZZ Option A", rezdy: [
          { product_code: "UAC01", in_products: true, is_primary: true, historical_order_only: false },
          { product_code: "PZ81AB", in_products: false, is_primary: false, historical_order_only: true }] },
        { option_id: "opt-b", option_code: "OB", option_name: "ZZ Option B", rezdy: [
          { product_code: "SHT01", in_products: true, is_primary: true, historical_order_only: true }] },
      ],
    };
    const withTwin = (x) => (ctl.twin ? { ...x, tripguru_twin: TWIN[x.product_code] ?? null, tripguru_options: OPTS[x.product_code] ?? [] } : x);
    return send(res, 200, { products: (ctl.source ? sorted.map((x) => (SRC[x.product_code] ? { ...x, source: SRC[x.product_code] } : x)) : sorted).map(withTwin) });
  }
  // Categories（后端 G141 实际形状）：清单随 GET /groups 下发（见下）；code 正则同后端；内置四个不能停用；没有删除。
  if (p === `${B}/categories` && req.method === "POST") {
    if (!ctl.categories) return send(res, 404, { detail: "Not Found" });
    const body = await readBody(req);
    entry.body = body;
    if (typeof body.code !== "string" || !/^[a-z][a-z0-9_]{1,19}$/.test(body.code.trim())) return send(res, 400, { detail: "Code must be lowercase letters, numbers and underscores only, starting with a letter, 2-20 characters (for example chd_fee). It cannot be changed later." });
    if (typeof body.display_name !== "string" || !body.display_name.trim()) return send(res, 400, { detail: "Display name is required. It is the name staff see in the Category list." });
    if (categories.some((c) => c.code === body.code.trim())) return send(res, 400, { detail: "Someone else just added a category with that code. Reload the page." });
    const created = { code: body.code.trim(), display_name: body.display_name.trim().replace(/\s+/g, " "), is_builtin: false, is_active: true };
    categories.push(created);
    return send(res, 200, created);
  }
  const catActive = p.match(/^\/api\/settings\/products\/categories\/([^/]+)$/);
  if (catActive && req.method === "PATCH") {
    const body = await readBody(req);
    entry.body = body;
    const c = categories.find((x) => x.code === decodeURIComponent(catActive[1]));
    if (!c) return send(res, 400, { detail: "That category does not exist any more. Reload the page." });
    if (c.is_builtin) return send(res, 400, { detail: `"${c.display_name}" is a built-in category and cannot be deactivated.` });
    if (typeof body.is_active !== "boolean") return send(res, 400, { detail: "Active must be yes or no. Reload the page and try again." });
    c.is_active = body.is_active;
    return send(res, 200, c);
  }
  // Groups 管理（后端 85a5d95）：显示名不分大小写不能重复；Short name / Category 建了不能改；没有删除。
  if (p === `${B}/groups` && req.method === "POST") {
    const body = await readBody(req);
    entry.body = body;
    if (!/^[A-Za-z0-9]+$/.test(body.name || "")) return send(res, 400, { detail: "Short name: letters and numbers only, no spaces." });
    if (!body.booking_type) return send(res, 400, { detail: "Pick a category." });
    if (groups.some((g) => g.display_name.toLowerCase() === String(body.display_name).trim().toLowerCase())) return send(res, 400, { detail: `A group called "${body.display_name}" already exists.` });
    const g = { id: Math.max(...groups.map((x) => x.id)) + 1, name: body.name, display_name: String(body.display_name).trim(), booking_type: body.booking_type, is_active: true, sort_order: body.sort_order ?? Math.max(...groups.map((x) => x.sort_order)) + 1 };
    groups.push(g);
    groups.sort((a, b) => a.sort_order - b.sort_order);
    return send(res, 200, g);
  }
  const gm = p.match(/^\/api\/settings\/products\/groups\/(\d+)$/);
  if (gm && req.method === "PATCH") {
    const body = await readBody(req);
    entry.body = body;
    const g = groups.find((x) => x.id === Number(gm[1]));
    if ("name" in body || "booking_type" in body) return send(res, 400, { detail: "Short name and Category cannot be changed." });
    if ("sort_order" in body && !Number.isInteger(body.sort_order)) return send(res, 400, { detail: "Order must be a whole number from 0 to 9999." });
    if ("display_name" in body && groups.some((x) => x.id !== g.id && x.display_name.toLowerCase() === String(body.display_name).trim().toLowerCase())) return send(res, 400, { detail: `A group called "${body.display_name}" already exists.` });
    Object.assign(g, body);
    groups.sort((a, b) => a.sort_order - b.sort_order);
    return send(res, 200, g);
  }
  if (p === `${B}/groups`) {
    const active = (ctl.categories ? categories : categories.slice(0, 4)).filter((c) => c.is_active).map((c) => c.code).sort();
    return send(res, 200, ctl.categories ? { groups, booking_types: active, categories } : { groups, booking_types: active });
  }
  if (p === `${B}/rezdy-catalog` && req.method === "GET") {
    if (ctl.rezdySlow) await new Promise((r) => setTimeout(r, ctl.rezdySlow));
    if (ctl.rezdy503) return send(res, 503, { detail: "Rezdy is not reachable right now. Try again in a minute." });
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const have = new Set(products.map((x) => x.product_code));
    const list = ctl.rezdyEmpty ? [] : rezdyCatalog.filter((x) => !have.has(x.product_code) && (!q || x.product_code.toLowerCase().includes(q) || x.name.toLowerCase().includes(q)));
    return send(res, 200, { products: list, total: list.length, fetched_at: "2026-12-09T18:00:00Z" });
  }
  if (p === `${B}/missing`) return ctl.failMissing ? send(res, 500, { detail: "boom" }) : send(res, 200, { missing });
  // G203 共用读接口（后端 3686fea）：组 id、分类后端已换成名字，空值 ""。
  if (p === `${B}/action-log`) return send(res, 200, { next_cursor: null, entries: [
    { id: "1-1", at: "2026-10-02T16:00:00+00:00", by: "Annie Z", action: "update", label: "UAC01", what: "Internal name", from: "", to: "UA Bus" },
    { id: "1-2", at: "2026-10-02T16:00:00+00:00", by: "Annie Z", action: "update", label: "UAC01", what: "Group", from: "Old Group", to: "Upper Antelope" },
    { id: "1-3", at: "2026-10-02T16:00:00+00:00", by: "Annie Z", action: "update", label: "UAC01", what: "Category", from: "", to: "Bus Tour" },
  ] });
  if (p === B && req.method === "POST") {
    const body = await readBody(req);
    entry.body = body;
    if (body.product_code === "RZFAIL") return send(res, 400, { detail: `"RZFAIL" is already in the list.` });
    if (body.product_code === "NEW02") return send(res, 400, { detail: `"NEW02" is already in the list.` });
    // attention_dismissed（顶部提醒区「Leave as is」认领孤儿代码时带的）：真实后端会一起存，这里照做，
    // 不然认领完立刻又被判定成「没分组没分类」重新出现在提醒区里。
    const created = { id: nextId++, product_code: body.product_code, product_name: body.product_name, internal_name: body.internal_name, manifest_id: body.manifest_id, booking_type: body.booking_type || null, is_active: true };
    if (body.attention_dismissed !== undefined) created.attention_dismissed = body.attention_dismissed;
    products.push(created);
    return send(res, 200, { id: nextId - 1, product_code: body.product_code });
  }
  if (p === `${B}/bulk`) {
    const body = await readBody(req);
    entry.body = body;
    let updated = 0, unchanged = 0;
    for (const id of body.ids) {
      const prod = products.find((x) => x.id === id);
      const before = JSON.stringify(prod);
      if ("manifest_id" in body) prod.manifest_id = body.manifest_id;
      if ("booking_type" in body) prod.booking_type = body.booking_type || null;
      JSON.stringify(prod) === before ? unchanged++ : updated++;
    }
    return send(res, 200, { updated, unchanged, missing: 0 });
  }
  let m = p.match(/^\/api\/settings\/products\/(\d+)$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    entry.at = Date.now();
    if (ctl.slowNextProductPut) {
      const ms = ctl.slowNextProductPut;
      ctl.slowNextProductPut = 0;
      await new Promise((r) => setTimeout(r, ms));
    }
    entry.doneAt = Date.now();
    if (body.internal_name.length > 100 || body.internal_name === "FAIL") return send(res, 400, { detail: "Internal name is too long - the limit is 100." });
    Object.assign(products.find((x) => x.id === Number(m[1])), { ...body, booking_type: body.booking_type || null });
    return send(res, 200, { success: true });
  }
  m = p.match(/^\/api\/settings\/products\/(\d+)\/active$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    products.find((x) => x.id === Number(m[1])).is_active = body.active;
    return send(res, 200, { success: true, is_active: body.active });
  }
  const S = "/api/settings/manifest-setup";
  // G374 票名改名表（后端窗口 47 合同 g374-ticket-labels-2026-11-23）：ctl.tickets ⇒ groups[] 带 ticket_labels；默认不带 = 后端没上线（不出这一块）。
  // 第一个团（Upper Antelope）先有 3 行，其余空；PUT 照合同校验（文字照后端原话）。ctl.ticketFail500 ⇒ 500。
  if (p === S && ctl.tickets && req.method === "GET")
    return send(res, 200, { ...setup, groups: setup.groups.map((g) => ({ ...g, ticket_labels: ticketLabels[g.id] ?? [] })) });
  m = p.match(/^\/api\/settings\/manifest-setup\/groups\/(\d+)\/ticket-labels$/);
  if (m && req.method === "PUT") {
    const body = await readBody(req);
    entry.body = body;
    if (ctl.ticketFail500) return send(res, 500, { detail: "Could not save. Nothing was changed - try again." });
    if (!body || !Array.isArray(body.rows)) return send(res, 400, { detail: "The ticket names could not be read. Please reload the page." });
    const norm = (v) => String(v ?? "").trim().split(/\s+/).filter(Boolean).join(" ");
    const rows = [];
    let n = 0;
    const seen = new Map();
    for (const r of body.rows) {
      n++;
      const source = norm(r.source), label = norm(r.label);
      if (!source && !label) continue;
      if (!source) return send(res, 400, { detail: `Ticket name row ${n}: type the original text, or clear the name to show too.` });
      if (!label) return send(res, 400, { detail: `"${source}": type the name to show.` });
      if (label.startsWith("=")) return send(res, 400, { detail: `"${label}": the name to show cannot start with =.` });
      if (source.length > 200) return send(res, 400, { detail: `Ticket name row ${n}: the original text is ${source.length} characters - the limit is 200.` });
      if (label.length > 60) return send(res, 400, { detail: `Ticket name row ${n}: the name to show is ${label.length} characters - the limit is 60.` });
      const k = source.toLowerCase().replace(/\s+/g, "");
      if (seen.has(k)) return send(res, 400, { detail: `"${source}" is listed twice (rows ${seen.get(k)} and ${n}). Keep one.` });
      seen.set(k, n);
      rows.push({ source, label });
    }
    if (rows.length > 100) return send(res, 400, { detail: "At most 100 ticket names per tour." });
    ticketLabels[Number(m[1])] = rows.map((r) => ({ id: ++nextTicketId, ...r }));
    return send(res, 200, { ok: true, rows: ticketLabels[Number(m[1])] });
  }
  if (ctl.shortReset) {
    shortNames = { group: "Antelope", sections: { LOWER: "Lower", "Canyon X": "" } };
    ctl.shortReset = false;
  }
  // busOrder：后端 64 的 Bus Manifest section order（置顶 41）：groups[] 带 bus_section_order；默认不带 = 后端没上线。
  if (p === S && ctl.busOrder)
    return send(res, 200, { ...setup, groups: setup.groups.map((g, i) => ({ ...g, bus_section_order: i === 0 ? busOrder : [] })) });
  // task/relay-print（后端 fc）：groups[] 带 short_name + section_short_names；默认不带 = 后端没上线（不出 Short name 这项）。
  if (p === S && ctl.shortNames)
    return send(res, 200, { ...setup, groups: setup.groups.map((g, i) => ({ ...g, short_name: i === 0 ? shortNames.group : "", section_short_names: i === 0 ? Object.entries(shortNames.sections).map(([section, short_name]) => ({ section, short_name })) : [] })) });
  m = p.match(/^\/api\/settings\/manifest-setup\/groups\/(\d+)\/short-name$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    if ((body.short_name || "").length > 30) return send(res, 400, { detail: "Short name must be 30 characters or fewer." });
    shortNames.group = body.short_name;
    return send(res, 200, { ok: true, short_name: body.short_name });
  }
  m = p.match(/^\/api\/settings\/manifest-setup\/groups\/(\d+)\/section-short-name$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    if (ctl.shortSectionFail) return send(res, 400, { detail: `Unknown section '${body.section}' for this group.` });
    shortNames.sections[body.section] = body.short_name;
    return send(res, 200, { ok: true, section: body.section, short_name: body.short_name });
  }
  // G333（后端 82f9fec8）：ctl.g333 ⇒ groups[] 带 includes_lunch（tourLunch 存着；null = 没设过）；PUT …/includes-lunch。ctl.tourLunchFail：400 原话。
  m = p.match(/^\/api\/settings\/manifest-setup\/groups\/(\d+)\/includes-lunch$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    if (typeof body.includes_lunch !== "boolean") return send(res, 400, { detail: "Tick or untick Includes lunch, then try again." });
    if (ctl.tourLunchFail) return send(res, 400, { detail: ctl.tourLunchFail });
    const id = Number(m[1]);
    if (body.includes_lunch) for (const k of Object.keys(tourLunch)) if (tourLunch[k] === null) tourLunch[k] = false;
    if (body.includes_lunch || tourLunch[id] !== null) tourLunch[id] = body.includes_lunch;
    return send(res, 200, { ok: true, includes_lunch: body.includes_lunch });
  }
  if (p === S && ctl.g333)
    return send(res, 200, { ...setup, groups: setup.groups.map((g) => ({ ...g, includes_lunch: tourLunch[g.id] ?? null })) });
  if (p === S) {
    // G198（后端 8a bbf3d08）：groups[] 带 cfm_sections；第一组多几个有名字的节（LOWER / Canyon X 是 tour，PAGE 是班车）。
    if (ctl.g198) {
      const named = (id, section, kind) => ({ id, manifest_id: 1, product_code: `ZZ${id}`, product_name: `ZZ Test ${section}`, internal_name: "", is_active: true, manifest_section: section, manifest_section_kind: kind, manifest_extra_id: null, return_pickup_time: "", return_pickup_place: "" });
      return send(res, 200, { ...setup, groups: setup.groups.map((g, i) => ({ ...g, cfm_sections: i === 0 ? ctl.cfmSections : [],
        products: i === 0 ? [...g.products, named(901, "LOWER", "tour"), named(902, "Canyon X", "tour"), named(903, "PAGE", "outbound")] : g.products })) });
    }
    // G199（后端 8a）：每组带 lunch_restaurant {id, name} | null，不再带 manifest_lunch_note。
    if (ctl.g199)
      return send(res, 200, { ...setup, groups: setup.groups.map(({ manifest_lunch_note, ...g }, i) => (void manifest_lunch_note, { ...g, lunch_restaurant: i === 0 ? { id: 1, name: "ZZ Test Bee's" } : null })) });
    if (!ctl.noRelay) return send(res, 200, setup);
    const { relay_rounds, ...old } = setup;
    void relay_rounds;
    return send(res, 200, { ...old, groups: old.groups.map(({ relay_round, ...g }) => (void relay_round, g)) });
  }
  m = p.match(/^\/api\/settings\/manifest-setup\/groups\/(\d+)\/cfm-sections$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    const bad = (body.sections || []).find((s) => !["UPPER", "LOWER", "Canyon X"].includes(s));
    if (bad) return send(res, 400, { detail: `Unknown section '${bad}' for this group.` });
    ctl.cfmSections = body.sections;
    return send(res, 200, { sections: body.sections });
  }
  m = p.match(/^\/api\/settings\/manifest-setup\/groups\/(\d+)\/relay-round$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    if (!["relay", "relay_2", ""].includes(body.relay_round)) return send(res, 400, { detail: "Pick 1st Round, 2nd Round or Not on Morning Relay." });
    if (ctl.relayFail) return send(res, 400, { detail: "Only admins can change the Morning Relay round." });
    setup.groups[0].relay_round = body.relay_round || null;
    // 同后端 put_relay_round（9102912）：清空时回 ""（GET 里是 null）。
    return send(res, 200, { ok: true, relay_round: body.relay_round || "" });
  }
  m = p.match(/^\/api\/settings\/manifest-setup\/groups\/(\d+)$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    entry.at = Date.now();
    if (ctl.slowNextGroupPut) {
      const ms = ctl.slowNextGroupPut;
      ctl.slowNextGroupPut = 0;
      await new Promise((r) => setTimeout(r, ms));
    }
    entry.doneAt = Date.now();
    // G198 后端 8a：午餐单那一行最多两行，三行 400。
    // G199：后端忽略 lunch_note，回包不带 manifest_lunch_note。
    if (ctl.g199) {
      setup.groups[0].manifest_color = body.color || null;
      if ("guests_per_bus" in body) setup.groups[0].guests_per_bus = +body.guests_per_bus;
      return send(res, 200, { ok: true, manifest_color: body.color || null, guests_per_bus: setup.groups[0].guests_per_bus });
    }
    if (body.lunch_note.split("\n").length > 2 || body.lunch_note === "BAD") return send(res, 400, { detail: "The lunch sheet line can have at most two lines." });
    // 同后端 clean_guests_per_bus：不在 payload 里 = 不改；1–99 的整数，否则 400。
    if ("guests_per_bus" in body && !(/^\d+$/.test(String(body.guests_per_bus).trim()) && +body.guests_per_bus >= 1 && +body.guests_per_bus <= 99))
      return send(res, 400, { detail: "Guests per bus must be a whole number between 1 and 99." });
    setup.groups[0].manifest_color = body.color || null;
    setup.groups[0].manifest_lunch_note = body.lunch_note;
    if ("guests_per_bus" in body) setup.groups[0].guests_per_bus = +body.guests_per_bus;
    return send(res, 200, { ok: true, manifest_color: body.color || null, manifest_lunch_note: body.lunch_note, guests_per_bus: setup.groups[0].guests_per_bus });
  }
  m = p.match(/^\/api\/settings\/manifest-setup\/groups\/(\d+)\/forecast-split-sections$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    const out = body.sections.map((s) => s.trim()).filter(Boolean);
    if (out.some((s) => s.toLowerCase() === "bus tour")) return send(res, 400, { detail: "BUS TOUR is the main part of the tour - it cannot be its own block." });
    setup.groups[0].forecast_split_sections = out;
    return send(res, 200, { ok: true, sections: out });
  }
  // Bus Manifest section order（后端 64）：整组替换；不是这个团的节（这里拿 NOPE 当）/ 重复 / 超过 20 个 ⇒ 400 原话。
  m = p.match(/^\/api\/settings\/manifest-setup\/groups\/(\d+)\/bus-section-order$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    const out = body.sections.map((s) => s.trim()).filter(Boolean);
    const seen = new Set();
    for (const s of out) {
      if (s.toUpperCase() === "NOPE") return send(res, 400, { detail: `${s} is not a section of this tour. Check the Section column of its products.` });
      if (seen.has(s.toLowerCase())) return send(res, 400, { detail: `${s} is in the list twice.` });
      seen.add(s.toLowerCase());
    }
    busOrder = out;
    return send(res, 200, { ok: true, sections: out });
  }
  // Section order（后端 G50）：整组替换；不分大小写不能重复，最多 20 个。
  m = p.match(/^\/api\/settings\/manifest-setup\/groups\/(\d+)\/section-order$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    const out = body.sections.map((s) => s.trim()).filter(Boolean);
    const seen = new Set();
    for (const s of out) {
      if (seen.has(s.toLowerCase())) return send(res, 400, { detail: `${s} is in the list twice.` });
      seen.add(s.toLowerCase());
    }
    if (out.length > 20) return send(res, 400, { detail: "At most 20 sections can be put in order per tour." });
    setup.groups[0].section_order = out;
    return send(res, 200, { ok: true, sections: out });
  }
  // Extra（后端 ad8b7ab）：整组送，没送回来的删掉、挂着它的产品变回 Tour；座位 1–999；同团不分大小写不能重名。
  m = p.match(/^\/api\/settings\/manifest-setup\/groups\/(\d+)\/extras$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    const names = new Set();
    for (const x of body.extras) {
      if (!/^\d+$/.test(String(x.seats)) || +x.seats < 1 || +x.seats > 999) return send(res, 400, { detail: `${x.name}: seats must be a whole number between 1 and 999.` });
      if (names.has(x.name.toLowerCase())) return send(res, 400, { detail: `Two extras are called ${x.name}. Give each one its own name.` });
      names.add(x.name.toLowerCase());
    }
    const g = setup.groups[0];
    g.extras = body.extras.map((x) => ({ id: x.id ?? ++nextExtraId, name: x.name, seats: +x.seats }));
    const ids = new Set(g.extras.map((x) => x.id));
    for (const pr of g.products) if (pr.manifest_extra_id !== null && !ids.has(pr.manifest_extra_id)) pr.manifest_extra_id = null;
    return send(res, 200, { ok: true, extras: g.extras });
  }
  m = p.match(/^\/api\/settings\/manifest-setup\/products\/(\d+)$/);
  if (m) {
    const body = await readBody(req);
    entry.body = body;
    const sec = body.section.trim().toUpperCase();
    if (ctl.failSection && Number(m[1]) === ctl.failSection) return send(res, 400, { detail: "Section name already used by another group." });
    const pr = setup.groups[0].products.find((x) => x.id === Number(m[1])) ?? setup.groups[0].products[0];
    if (body.extra_id != null && body.kind !== "tour") return send(res, 400, { detail: "Only a Tour product can have an extra." });
    Object.assign(pr, { manifest_section: sec, manifest_section_kind: body.kind });
    if ("extra_id" in body) pr.manifest_extra_id = body.extra_id;
    // G36：回程接客时间 / 地点，不传 = 不改；同后端去掉首尾空格。
    if ("return_pickup_time" in body) pr.return_pickup_time = String(body.return_pickup_time).trim();
    if ("return_pickup_place" in body) pr.return_pickup_place = String(body.return_pickup_place).trim();
    return send(res, 200, { ok: true, section: sec, kind: body.kind, extra_id: pr.manifest_extra_id, return_pickup_time: pr.return_pickup_time, return_pickup_place: pr.return_pickup_place });
  }
  // ── 7 Days Forecast 设置（后端 G63，admin）。ctl.forecastSettings = false：后端还没上线（404），面板不显示 9–11。──
  if (p.startsWith("/api/settings/forecast")) {
    if (!ctl.forecastSettings) return send(res, 404, { detail: "Not Found" });
    if (ctl.staff) return send(res, 403, { detail: "Admin access required" });
    const F = fc;
    if (p === "/api/settings/forecast" && req.method === "GET") {
      return send(res, 200, F);
    }
    const body = req.method === "GET" || req.method === "DELETE" ? null : await readBody(req);
    entry.body = body;
    if (ctl.forecastFail) return send(res, 400, { detail: ctl.forecastFail });
    if (p === "/api/settings/forecast/run-days" && req.method === "PUT") {
      F.run_days = F.run_days.filter((r) => !(r.manifest_id === body.manifest_id && r.section === body.section));
      if (body.weekdays.length < 7) F.run_days.push({ manifest_id: body.manifest_id, section: body.section, weekdays: body.weekdays });
      F.unmatched = F.unmatched.filter((u) => !(u.kind === "run_days" && u.manifest_id === body.manifest_id && u.section === body.section));
      return send(res, 200, { ok: true });
    }
    if (p === "/api/settings/forecast/closed-dates" && req.method === "POST") {
      const id = ++fcNextId;
      F.closed_dates.push({ id, ...body });
      return send(res, 200, { ok: true, id });
    }
    let fm = p.match(/^\/api\/settings\/forecast\/closed-dates\/(\d+)$/);
    if (fm && req.method === "DELETE") {
      F.closed_dates = F.closed_dates.filter((c) => c.id !== +fm[1]);
      return send(res, 200, { ok: true });
    }
    if (p === "/api/settings/forecast/allotments" && req.method === "PUT") {
      F.allotments = F.allotments.filter((a) => !(a.date_from === null && a.manifest_id === body.manifest_id && a.row_label.toLowerCase() === body.row_label.toLowerCase()));
      F.allotments.push({ id: null, manifest_id: body.manifest_id, row_label: body.row_label, section: "", time_label: body.time_label, max_pax: body.max_pax, date_from: null, date_to: null });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/settings/forecast/allotments" && req.method === "DELETE") {
      const mid = +url.searchParams.get("manifest_id");
      const row = url.searchParams.get("row_label");
      F.allotments = F.allotments.filter((a) => !(a.date_from === null && a.manifest_id === mid && a.row_label.toLowerCase() === row.toLowerCase()));
      F.unmatched = F.unmatched.filter((u) => !(u.kind === "allotment" && !u.date_from && u.manifest_id === mid && u.row_label === row));
      return send(res, 200, { ok: true });
    }
    if (p === "/api/settings/forecast/allotments/dates" && req.method === "POST") {
      const clash = F.allotments.find((a) => a.date_from && a.manifest_id === body.manifest_id && a.row_label === body.row_label && a.date_from <= body.date_to && body.date_from <= a.date_to);
      if (clash) return send(res, 400, { detail: `${body.row_label} already has a different cap from ${clash.date_from} to ${clash.date_to}.` });
      const id = ++fcNextId;
      F.allotments.push({ id, manifest_id: body.manifest_id, row_label: body.row_label, section: "", time_label: body.time_label, max_pax: body.max_pax, date_from: body.date_from, date_to: body.date_to });
      return send(res, 200, { ok: true, id });
    }
    fm = p.match(/^\/api\/settings\/forecast\/allotments\/dates\/(\d+)$/);
    if (fm && req.method === "DELETE") {
      F.allotments = F.allotments.filter((a) => a.id !== +fm[1]);
      return send(res, 200, { ok: true });
    }
    if (p === "/api/settings/forecast/order-detail" && req.method === "PUT") {
      F.order_detail_blocks = body.blocks;
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { detail: "mock: not found" });
  }
  send(res, 404, { detail: "mock: not found" });
}).listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("products mock on", process.env.MOCK_PORT || 8799));
