// 模拟后端：G430 Special days（形状照后端 a4 task/g430-special-days @ c2be2c3d 第 4 节）。
// 自己只管 /api/settings/special-days*、/api/settings/special-day-categories*，并在 /api/manifests 的回包里加
// 顶层 special_days[] 和 Bus 行的 special_day_conflict（partner 一律 null）；其余原样转给现成的模拟：
// upstream "cs"（cs-mock，Content Studio）或 "man"（man-mock，Main manifest），在 MOCK_PORT+11 / +12 上由本进程起。
// 控制：POST /__ctl {reset, upstream: "cs"|"man", man: {...转给 man-mock 的 __ctl}, postFail, catFail, conflicts}；GET /__log（只记本模拟管的写请求）。
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const PORT = Number(process.env.MOCK_PORT) || 8799;
const CS_PORT = PORT + 11;
const MAN_PORT = PORT + 12;
const kids = [];
function start(file, port) {
  kids.push(spawn(process.execPath, [path.join(__dirname, file)], { env: { ...process.env, MOCK_PORT: String(port) }, stdio: "ignore" }));
}
start("cs-mock.js", CS_PORT);
start("man-mock.js", MAN_PORT);
const stopKids = () => kids.forEach((k) => { try { k.kill(); } catch {} });
process.on("exit", stopKids);
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

const LUNCH_KINDS = [{ key: "turkey", label: "Turkey" }, { key: "veggie", label: "Veggie" }, { key: "beef", label: "Beef" }];
// a4 6f5fbc34：group=tour 只回 bus_tour（不含 shuttle）。
const PRODUCTS = {
  tour: [{ product_code: "PANTX1", name: "ZZ Test Antelope X & Horseshoe Bend" }, { product_code: "PANTE2", name: "ZZ Test Antelope Express" }, { product_code: "PGCSR3", name: "ZZ Test Grand Canyon South Rim" }, { product_code: "PWEST5", name: "ZZ Test West Rim" }, { product_code: "PSUNS9", name: "ZZ Test Antelope Sunset" }],
  ticket: [{ product_code: "TUPPER", name: "ZZ Test Upper Antelope ticket" }, { product_code: "TLOWER", name: "ZZ Test Lower Antelope ticket" }],
};
// 车组（b9 定稿 ①）：label 字母序；West Rim 没有午餐选择；PSUNS9 不在任何车组（旧行对不上的那种）。
const BUS_GROUPS = [
  { key: "4:", manifest_id: 4, section: "", label: "GCSouth", tour_type: "south_rim", has_lunch_choice: true, products: [{ product_code: "PGCSR3", name: "ZZ Test Grand Canyon South Rim" }] },
  { key: "3:lower", manifest_id: 3, section: "LOWER", label: "Page › LOWER", tour_type: "lower", has_lunch_choice: true, products: [{ product_code: "PANTE2", name: "ZZ Test Antelope Express" }] },
  { key: "3:upper", manifest_id: 3, section: "UPPER", label: "Page › UPPER", tour_type: "upper", has_lunch_choice: true, products: [{ product_code: "PANTX1", name: "ZZ Test Antelope X & Horseshoe Bend" }] },
  { key: "5:", manifest_id: 5, section: "", label: "West Rim", tour_type: null, has_lunch_choice: false, products: [{ product_code: "PWEST5", name: "ZZ Test West Rim" }] },
];
const nameOf = (code) => [...PRODUCTS.tour, ...PRODUCTS.ticket].find((p) => p.product_code === code)?.name ?? code;
const laToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const shift = (ymd, n) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

const ctl = { upstream: "cs" };
const log = [];
let cats, days, nextId;
function fresh() {
  const t = laToday();
  cats = [
    { key: "lunch_options_change", label: "Lunch options change", is_builtin: true, is_active: true, sort_order: 0 },
    { key: "road_closure", label: "Road closure", is_builtin: false, is_active: true, sort_order: 1 },
  ];
  nextId = 10;
  days = [
    // 1 是旧的按产品存的行（bus_groups []）：PANTX1 / PANTE2 对得上 Page 两节，PSUNS9 对不上。
    item({ id: 1, day: shift(t, 14), category_key: "lunch_options_change", product_group: "tour", title: "Holiday lunch — no Beef", body: "Turkey or Veggie only on this date.", product_codes: ["PANTX1", "PANTE2", "PSUNS9"], allowed_lunch: ["turkey", "veggie"] }),
    item({ id: 2, day: shift(t, 30), category_key: "road_closure", product_group: "ticket", title: "Hwy 89 closed", body: "Allow extra time.", product_codes: ["TUPPER"], allowed_lunch: null }),
    item({ id: 3, day: shift(t, -40), category_key: "lunch_options_change", product_group: "tour", title: "Old lunch day", body: "", product_codes: ["PANTX1"], allowed_lunch: ["turkey"] }),
    item({ id: 4, day: shift(t, 20), category_key: "road_closure", product_group: "tour", title: "Switched off", body: "", product_codes: ["PGCSR3"], allowed_lunch: null, is_active: false }),
    // 今天的（Main manifest 用）：tour 一条（带 Beef 冲突）+ ticket 一条。
    item({ id: 5, day: t, category_key: "lunch_options_change", product_group: "tour", title: "Today lunch change", body: "Please note: Turkey or Veggie only today.", product_codes: [], bus_groups: ["3:upper"], allowed_lunch: ["turkey", "veggie"] }),
    item({ id: 6, day: t, category_key: "road_closure", product_group: "ticket", title: "Ticket road note", body: "Road works near the canyon.", product_codes: ["TUPPER"], allowed_lunch: null }),
    // 7：存过的车组 9: 后来从 Bus Manifest 上没了（后端 4bd79b92：label「Bus group <key> (no longer on Bus Manifest)」，不再限制客人）。
    item({ id: 7, day: shift(t, 22), category_key: "road_closure", product_group: "tour", title: "Gone group", body: "", product_codes: [], bus_groups: ["3:lower", "9:"], allowed_lunch: null }),
  ];
}
function item(x) {
  const cat = cats.find((c) => c.key === x.category_key);
  const keys = (x.bus_groups ?? []).map((k) => (typeof k === "string" ? k : k.key));
  const groups = keys.map((k) => ({ key: k, label: BUS_GROUPS.find((g) => g.key === k)?.label ?? `Bus group ${k} (no longer on Bus Manifest)` }));
  const covers = [...new Set([...groups.flatMap((g) => BUS_GROUPS.find((b) => b.key === g.key)?.products.map((p) => p.product_code) ?? []), ...x.product_codes])];
  return { is_active: true, updated_by: "zztest", updated_at: "2026-12-10T18:00:00Z", ...x, category_label: cat?.label ?? x.category_key, products: x.product_codes.map((c) => ({ product_code: c, name: nameOf(c) })), bus_groups: groups, covers_product_codes: covers };
}
// ctl.noBus：模拟后端还没上车组（bus-groups 404、列表不带 bus_groups / covers_product_codes）。
const out = (d) => { if (!ctl.noBus) return d; const { bus_groups, covers_product_codes, ...rest } = d; return rest; };
fresh();

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(body === undefined ? "" : JSON.stringify(body));
}
function raw(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}
function proxy(req, res, body) {
  const port = ctl.upstream === "man" ? MAN_PORT : CS_PORT;
  const up = http.request({ host: "127.0.0.1", port, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on("error", () => send(res, 502, { detail: "upstream mock down" }));
  up.end(body);
}

// 后端校验（同 4.2）：返回 detail 或 null。
function validate(b, partial) {
  const cat = b.category_key !== undefined ? cats.find((c) => c.key === b.category_key) : null;
  if (b.category_key !== undefined && (!cat || !cat.is_active)) return "That category does not exist or is switched off.";
  if (b.product_group !== undefined && !["tour", "ticket"].includes(b.product_group)) return "Choose Tour or Ticket.";
  if (b.bus_groups !== undefined && !Array.isArray(b.bus_groups)) return "bus_groups must be a list of bus group keys.";
  const keys = (b.bus_groups ?? []).map((k) => (typeof k === "string" ? k : k.key));
  if (b.product_group === "ticket" && keys.length) return "Bus groups are for tours only. Pick ticket products instead.";
  if (keys.length > 200) return "At most 200 bus groups.";
  for (const k of keys) {
    if ((b._oldKeys ?? []).includes(k)) continue;
    const g = BUS_GROUPS.find((x) => x.key === k);
    if (!g) return `Not an active bus group: ${k}. Reload the page and try again.`;
    if (b.category_key === "lunch_options_change" && !g.has_lunch_choice) return `Not a bus group with a lunch choice: ${k}. Reload the page and try again.`;
  }
  if (b.product_group === "tour" && !ctl.noBus) {
    if (!keys.length && !b.product_codes?.length) return "Pick at least one bus group.";
  } else if (!b.product_codes?.length) return "Pick at least one product.";
  const ok = PRODUCTS[b.product_group]?.map((p) => p.product_code) ?? [];
  if ((b.product_codes ?? []).some((c) => !ok.includes(c))) return "A product is not active in this group.";
  if ((b.title ?? "").length > 200) return "Title is too long (200 characters at most).";
  if ((b.body ?? "").length > 2000) return "Guest message is too long (2000 characters at most).";
  if (b.category_key === "lunch_options_change") {
    if (b.product_group !== "tour") return "Lunch options change can only be used for tours.";
    if (!b.allowed_lunch?.length) return "Tick at least one lunch option.";
  } else if (b.category_key !== undefined && b.allowed_lunch?.length) return "Only Lunch options change can limit lunch.";
  return null;
}
const conflictsFor = (ds) =>
  (ctl.conflicts ?? true) && ds.some((d) => d.category_key === "lunch_options_change" && !(d.allowed_lunch ?? []).includes("beef"))
    ? ds
        .filter((d) => d.category_key === "lunch_options_change" && !(d.allowed_lunch ?? []).includes("beef"))
        .slice(0, 2)
        .flatMap((d, i) => [{ day: d.day, order_number: `R-90${i}1`, guest_name: "ZZ Test Jane", product_code: d.covers_product_codes[0], product_codes: [d.covers_product_codes[0]], picked: { turkey: 0, veggie: 0, beef: 2 }, offered: d.allowed_lunch, not_offered: ["beef"], special_day_ids: [d.id] }])
    : [];

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const buf = await raw(req);
  const json = () => (buf.length ? JSON.parse(buf.toString("utf8")) : {});
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") {
    const b = json();
    if (b.reset) { fresh(); log.length = 0; delete b.reset; for (const k of ["postFail", "catFail", "conflicts", "partner", "noBus", "busFail"]) delete ctl[k]; }
    if (b.man) { await fetch(`http://127.0.0.1:${MAN_PORT}/__ctl`, { method: "POST", body: JSON.stringify(b.man) }); delete b.man; }
    Object.assign(ctl, b);
    return send(res, 200, ctl);
  }

  if (p === "/api/settings/special-days" && req.method === "GET") {
    const from = url.searchParams.get("from") || laToday();
    const inactive = url.searchParams.get("include_inactive") === "true";
    log.push({ method: "GET", path: p, query: url.search });
    const items = days.filter((d) => d.day >= from && (inactive || (d.is_active && cats.find((c) => c.key === d.category_key)?.is_active))).sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id);
    return send(res, 200, { items: items.map(out), lunch_kinds: LUNCH_KINDS });
  }
  if (p === "/api/settings/special-days/bus-groups" && req.method === "GET") {
    log.push({ method: "GET", path: p, query: url.search });
    if (ctl.noBus) return send(res, 404, { detail: "Not Found" });
    if (ctl.busFail) return send(res, 500, { detail: ctl.busFail });
    const lunch = url.searchParams.get("category") === "lunch_options_change";
    return send(res, 200, { items: BUS_GROUPS.filter((g) => !lunch || g.has_lunch_choice) });
  }
  if (p === "/api/settings/special-days/products") return send(res, 200, { items: PRODUCTS[url.searchParams.get("group")] ?? [] });
  if (p === "/api/settings/special-days" && req.method === "POST") {
    const b = json();
    log.push({ method: "POST", path: p, body: b });
    if (ctl.postFail) return send(res, 400, { detail: ctl.postFail });
    let list;
    if (b.days) list = b.days;
    else if (b.date_from && b.date_to) {
      list = [];
      for (let d = b.date_from; d <= b.date_to; d = shift(d, 1)) list.push(d);
      if (list.length > 62) return send(res, 400, { detail: "Pick 62 days or fewer." });
    } else return send(res, 400, { detail: "Pick at least one day." });
    const bad = validate(b, false);
    if (bad) return send(res, 400, { detail: bad });
    const made = list.map((day) => item({ id: nextId++, day, category_key: b.category_key, product_group: b.product_group, title: b.title, body: b.body, product_codes: b.product_codes ?? [], bus_groups: b.bus_groups ?? [], allowed_lunch: b.allowed_lunch?.length ? b.allowed_lunch : null }));
    days.push(...made);
    return send(res, 201, { items: made.map(out), conflicts: conflictsFor(made) });
  }
  const dm = p.match(/^\/api\/settings\/special-days\/(\d+)$/);
  if (dm && req.method === "PUT") {
    const b = json();
    log.push({ method: "PUT", path: p, body: b });
    const i = days.findIndex((d) => d.id === Number(dm[1]));
    if (i < 0) return send(res, 404, { detail: "Not found." });
    // PUT 不带 bus_groups ⇒ 沿用原值；已存、后来没了的 key 放行。
    const oldKeys = days[i].bus_groups.map((g) => g.key);
    const merged = { ...days[i], ...b, bus_groups: b.bus_groups ?? oldKeys, _oldKeys: oldKeys };
    const bad = validate(merged, true);
    if (bad) return send(res, 400, { detail: bad });
    delete merged._oldKeys;
    days[i] = item({ ...merged, allowed_lunch: merged.allowed_lunch?.length ? merged.allowed_lunch : null });
    return send(res, 200, { item: out(days[i]), conflicts: days[i].is_active ? conflictsFor([days[i]]) : [] });
  }
  if (p === "/api/settings/special-day-categories" && req.method === "GET") return send(res, 200, { items: cats });
  if (p === "/api/settings/special-day-categories" && req.method === "POST") {
    const b = json();
    log.push({ method: "POST", path: p, body: b });
    if (ctl.catFail) return send(res, 400, { detail: ctl.catFail });
    if (cats.some((c) => c.label.toLowerCase() === String(b.label).trim().toLowerCase())) return send(res, 400, { detail: "A category with that name already exists." });
    const c = { key: String(b.label).toLowerCase().replace(/[^a-z0-9]+/g, "_"), label: String(b.label).trim(), is_builtin: false, is_active: true, sort_order: cats.length };
    cats.push(c);
    return send(res, 201, c);
  }
  const cm = p.match(/^\/api\/settings\/special-day-categories\/([a-z0-9_]+)$/);
  if (cm && req.method === "PUT") {
    const b = json();
    log.push({ method: "PUT", path: p, body: b });
    const c = cats.find((x) => x.key === cm[1]);
    if (!c) return send(res, 404, { detail: "Not found." });
    if (c.is_builtin && b.is_active === false) return send(res, 400, { detail: "The built-in category can only be renamed." });
    Object.assign(c, b);
    days = days.map((d) => (d.category_key === c.key ? { ...d, category_label: c.label } : d));
    return send(res, 200, c);
  }

  // Main manifest：顶层 special_days（今天启用的、类别也启用），Bus 行第一行带 Beef 冲突（partner 一律 null）。
  if (p === "/api/manifests" && req.method === "GET") {
    const r = await fetch(`http://127.0.0.1:${MAN_PORT}${req.url}`, { headers: { cookie: req.headers.cookie || "" } });
    const body = await r.json();
    if (r.ok && body && Array.isArray(body.rows)) {
      const date = body.date || url.searchParams.get("date") || laToday();
      // a4 6f5fbc34：Main manifest 的 special_days 不带 updated_by / updated_at。
      body.special_days = days
        .filter((d) => d.day === date && d.is_active && cats.find((c) => c.key === d.category_key)?.is_active)
        .map(({ updated_by, updated_at, ...rest }) => out(rest));
      const tourDay = body.special_days.find((d) => d.product_group === "tour" && d.allowed_lunch && !d.allowed_lunch.includes("beef"));
      body.rows = body.rows.map((row, i) =>
        body.tab === "bus"
          ? { ...row, special_day_conflict: !ctl.partner && tourDay && i < 1 ? { not_offered: ["beef"], special_day_ids: [tourDay.id], special_day_id: tourDay.id } : null }
          : row,
      );
    }
    return send(res, r.status, body);
  }
  return proxy(req, res, buf);
}).listen(PORT, () => console.log("sd mock up on " + PORT));
