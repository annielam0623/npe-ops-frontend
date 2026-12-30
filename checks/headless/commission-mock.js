// 模拟后端：Settings › Human Resource › Guide & Driver Commission（后端 G480 形状，app/routers/guide_commission.py）
// + Supplier files / Supplier check（v2.7，后端待做，路径照 lib/commission-api.ts 的提议）
// + 销售报表 Add-ons（/api/sales-report/add-ons）。控制：POST /__ctl；GET /__log。只连 localhost，绝不连真实后端。
// 行的日期按请求的 from 往后排（不随真实日期变）。
const http = require("http");
const { STANDARD, permsBody } = require("./role-standard");
const pap = require("./commission-papillon-data");

const ctl = {
  /** superadmin / admin（带 manage）/ staff（只有 enter）。 */
  role: "superadmin",
  /** true ⇒ supplier-files / supplier-check 有；false ⇒ 404（后端还没做）。 */
  supplier: false,
  /** save 时第几行（index）回失败（后端原句）。 */
  saveFailIndex: null,
  /** set paid 回 400。 */
  paidFail: false,
  /** 销售报表 add-ons 去掉 commission（没有 Manage）。 */
  salesNoMoney: false,
  /** true ⇒ G480 的 Papillon 数据和接口（commission-papillon-data.js，pap* 控制也在那里）；false ⇒ 旧后端的样子。 */
  pap: false,
  /** 上传 / 读行等几毫秒才回。 */
  papDelay: 0,
  /** 改 / 停用 Papillon add-on 先回 409 confirm。 */
  papConfirm: false,
};
const log = [];

function send(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}
function readRaw(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}
async function readBody(req) {
  const s = (await readRaw(req)).toString("utf8");
  return s ? JSON.parse(s) : null;
}
const addDays = (ymd, n) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekOf = (ymd) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  const jan1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const days = Math.round((d - jan1) / 86400000);
  return Math.floor((days + ((jan1.getUTCDay() + 6) % 7)) / 7) + 1;
};
const manage = () => ctl.role !== "staff";

const ADDONS = [
  { id: 1, manifest_id: 11, tour: "Grand Canyon West", label: "Helicopter", product_name: "GCW - Over The Edge (Papillon)", sort_order: 0, active: true, rate: "30.00" },
  { id: 2, manifest_id: 11, tour: "Grand Canyon West", label: "Air tour", product_name: "GCW - Flight of the Condor (Scenic)", sort_order: 1, active: true, rate: "16.00" },
  { id: 3, manifest_id: 12, tour: "Grand Canyon South", label: "Helicopter", product_name: "GCS - North Canyon Tour (Papillon)", sort_order: 0, active: true, rate: "30.00" },
  { id: 4, manifest_id: 12, tour: "Grand Canyon South", label: "Walking Tour", product_name: "GCS - Walking Tour Gray Line", sort_order: 1, active: true, rate: "10.00" },
];
const P = {
  ben: { hr_id: 201, name: "ZZ Test Ben", in_hr: true },
  gina: { hr_id: 202, name: "ZZ Test Gina", in_hr: true },
  ray: { hr_id: 301, name: "ZZ Test Ray", in_hr: true },
  al: { hr_id: 302, name: "ZZ Test Al", in_hr: true },
};
// 行：day = 从 from 起第几天。金额同样本：费率 × 人数，导游司机各一半。
const SEED = [
  { id: 11, order_number: "CHD4TT10A", supplier_conf: "659DWQ", lead_guest_name: "ZZ Test Mark", day: 0, pax: 5, addon_id: 1, guide: P.ben, driver: P.ray, paid: false, source: "guide", supplier_pay: "" },
  { id: 12, order_number: "CHD8QW22B", supplier_conf: "SC-4410", lead_guest_name: "ZZ Test Ann", day: 1, pax: 2, addon_id: 2, guide: P.gina, driver: P.al, paid: true, source: "guide", supplier_pay: "yes" },
  { id: 13, order_number: "CHD1NN35C", supplier_conf: "NC-1170", lead_guest_name: "ZZ Test Lucas", day: 2, pax: 4, addon_id: 3, guide: P.ben, driver: null, paid: true, source: "office", supplier_pay: "debited" },
  { id: 14, order_number: "CHD6GG48D", supplier_conf: "GL-0921", lead_guest_name: "ZZ Test Emma", day: 3, pax: 3, addon_id: 4, guide: null, driver: P.al, paid: false, source: "guide", supplier_pay: "na" },
  { id: 15, order_number: "CHD2VB57E", supplier_conf: "GL-0933", lead_guest_name: "ZZ Test Noah", day: 4, pax: 6, addon_id: 4, guide: P.gina, driver: P.ray, paid: false, source: "guide", supplier_pay: "" },
];
const PAP_SEED = pap.ENTRIES.map(([id, order_number, supplier_conf, lead_guest_name, day, pax]) => ({ id, order_number, supplier_conf, lead_guest_name, day, pax, addon_id: 1, guide: id % 2 ? P.ben : P.gina, driver: P.ray, paid: false, source: "guide", supplier_pay: "" }));
// 26 号跟 21–25 同一个 conf #，故意放到 29 号后面：页面要把它排回去
PAP_SEED.splice(8, 0, PAP_SEED.splice(5, 1)[0]);
const deleted = new Set();

function entryOut(s, from) {
  const a = ADDONS.find((x) => x.id === s.addon_id);
  const date = addDays(from, s.day);
  const rate = a ? Number(a.rate) : null;
  const total = rate !== null ? Math.round(rate * s.pax * 100) : null;
  const g = s.guide, d = s.driver;
  const half = total !== null && g && d ? Math.round(total / 2) : null;
  const dueG = total === null ? null : g ? (d ? half : total) : null;
  const dueD = total === null ? null : d ? (g ? total - half : total) : null;
  const m = (c) => (c === null ? null : (c / 100).toFixed(2));
  const out = {
    id: s.id, order_number: s.order_number, supplier_conf: s.supplier_conf, lead_guest_name: s.lead_guest_name,
    service_date: date, week: weekOf(date), pax: s.pax, addon_id: s.addon_id, product_name: a ? a.product_name : "",
    guide: g, driver: d, status: s.paid ? "paid" : "pending", status_label: s.paid ? "Paid" : "Pending",
    source: s.source, paid_at: s.paid ? "2026-12-20T18:00:00Z" : null, paid_by: s.paid ? "Annie" : "", no_rate: false,
    created_by: s.source === "guide" ? (g ? g.name : "ZZ Test Al") : "ZZ Test Lisa", created_at: "2026-12-21T23:12:00Z",
    updated_by: s.id === 11 ? "ZZ Test Lisa" : (s.source === "guide" ? (g ? g.name : "ZZ Test Al") : "ZZ Test Lisa"),
    updated_at: "2026-12-22T17:05:00Z",
    // 4d 合同（2026-12-26）：行带团、带 locked（Paid 行员工不能改）
    manifest_id: a ? a.manifest_id : null, tour: a ? a.tour : "No tour", locked: s.paid && !manage(),
  };
  if (manage())
    Object.assign(out, {
      rate: a ? a.rate : null, commission: m(total), due_guide: m(dueG), due_driver: m(dueD),
      supplier_pay: s.supplier_pay, supplier_pay_label: { "": "", yes: "Yes", debited: "Debited", na: "N/A" }[s.supplier_pay],
    });
  return out;
}

let files = [
  { id: 1, file_name: "Papillon_Statement.xlsx", size: 48000, content_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", note: "Papillon weekly statement", uploaded_by: "ZZ Test Lisa", uploaded_at: "2026-12-21T18:14:00Z", read_status: "read", read_error: null, lines: 9, inline: false, week: 52 },
  { id: 2, file_name: "IMG_2231.jpg", size: 1200000, content_type: "image/jpeg", note: "", uploaded_by: "ZZ Test Lisa", uploaded_at: "2026-12-21T18:16:00Z", read_status: "read", read_error: null, lines: 3, inline: true, week: 52 },
  { id: 3, file_name: "GrayLine_Invoice.pdf", size: 210000, content_type: "application/pdf", note: "", uploaded_by: "Annie", uploaded_at: "2026-12-22T17:02:00Z", read_status: "error", read_error: "Could not read this file.", lines: 0, inline: true, week: 52 },
];
let nextFileId = 10;

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") {
    const b = await readBody(req);
    if (b.reset) {
      deleted.clear();
      log.length = 0;
      Object.assign(ctl, { pap: false, papDelay: 0, papConfirm: false, papReadFail: null, papReading: false, papCut: null, papSaveFail: null, papNoAddon: false, papUnknown: false, papCheckFail: false, papItem: false, papTwice: false, papNotFound: false, papInvoice: false, papLinesFail: false, papMaybe: false, papPaid: false, entriesFail: false });
      pap.reset(b);
    }
    Object.assign(ctl, b);
    return send(res, 200, ctl);
  }
  if (p === "/auth/login") { res.setHeader("Content-Type", "text/html"); return res.end("LOGIN"); }
  const entry = { method: req.method, path: p, query: url.search };
  log.push(entry);

  if (p === "/api/me/permissions") {
    if (ctl.role === "superadmin") return send(res, 200, permsBody("superadmin"));
    if (ctl.role === "admin")
      return send(res, 200, permsBody("admin", [...STANDARD.admin, "settings.hr.commission.enter", "settings.hr.commission.manage"]));
    return send(res, 200, permsBody("staff", [...STANDARD.staff, "settings.hr.commission.enter"]));
  }
  if (p === "/api/me")
    return send(res, 200, { id: 1, username: "zztest", display_name: "ZZ Test", initials: "ZT", role: ctl.role === "staff" ? "staff" : ctl.role, is_admin: ctl.role !== "staff", is_superadmin: ctl.role === "superadmin", is_supervisor: ctl.role !== "staff" });
  if (p === "/api/hr/profiles") return send(res, 200, { profiles: [] });
  if (p === "/api/hr/linkable-users") return send(res, 200, { users: [] });
  if (p === "/api/hr/action-log") return send(res, 200, { next_cursor: null, entries: [] });

  // ── Commission ──
  if (p === "/api/commission/options") {
    const out = {
      can_manage: manage(),
      addons: ADDONS.map(({ rate, ...a }) => (manage() ? { ...a, rate_today: rate, rates: [{ id: a.id * 10, addon_id: a.id, from: "2026-01-01", rate, created_by: "Annie" }] } : a)),
      guides: [{ hr_id: 201, name: "ZZ Test Ben" }, { hr_id: 202, name: "ZZ Test Gina" }],
      drivers: [{ hr_id: 301, name: "ZZ Test Ray" }, { hr_id: 302, name: "ZZ Test Al" }],
      supplier_pay: [{ value: "", label: "" }, { value: "yes", label: "Yes" }, { value: "debited", label: "Debited" }, { value: "na", label: "N/A" }],
    };
    if (manage()) out.tours = [{ id: 11, name: "Grand Canyon West", active: true }, { id: 12, name: "Grand Canyon South", active: true }];
    return send(res, 200, out);
  }
  if (p === "/api/commission/entries") {
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    if (ctl.entriesFail) return send(res, 500, { detail: "ZZ Test entries error" });
    let rows = (ctl.pap ? PAP_SEED.map((s) => ({ ...s, day: pap.dayOf(s.id, s.day, ctl), paid: !!ctl.papPaid && s.id === 33 })) : SEED).filter((s) => !deleted.has(s.id)).map((s) => entryOut(s, from)).filter((r) => r.service_date <= to);
    const person = url.searchParams.get("person");
    if (person) rows = rows.filter((r) => `hr:${r.guide?.hr_id}` === person || `hr:${r.driver?.hr_id}` === person);
    const st = url.searchParams.get("status");
    if (st) rows = rows.filter((r) => r.status === st);
    const tq = url.searchParams.get("tour");
    if (tq) rows = rows.filter((r) => (tq === "none" ? r.manifest_id === null : String(r.manifest_id) === tq));
    const gmap = new Map();
    for (const r of rows) {
      const g = gmap.get(r.manifest_id) ?? { manifest_id: r.manifest_id, tour: r.tour, rows: 0, pax: 0 };
      g.rows += 1; g.pax += r.pax; gmap.set(r.manifest_id, g);
    }
    return send(res, 200, { can_manage: manage(), from, to, rows, groups: [...gmap.values()] });
  }
  if (p === "/api/commission/entries/save" && req.method === "POST") {
    const b = await readBody(req);
    entry.body = b;
    const results = b.rows.map((r, index) => {
      if (ctl.saveFailIndex === index) return { index, ok: false, status: 400, error: "# of pax must be a whole number from 1 to 999." };
      const old = r.id ? SEED.find((s) => s.id === r.id) : null;
      if (old && old.paid && !manage()) return { index, ok: false, status: 403, error: "This row is paid. Only an admin can change it." };
      const warnings = r.order_number === "CHD5MM81B" ? ["CHD5MM81B already has a GCW - Flight of the Condor (Scenic) row on 2026-12-21. Check it is not entered twice."] : [];
      return { index, ok: true, changed: true, warnings };
    });
    return send(res, 200, { results });
  }
  const del = /^\/api\/commission\/entries\/(\d+)$/.exec(p);
  if (del && req.method === "DELETE") {
    deleted.add(Number(del[1]));
    return send(res, 200, { deleted: Number(del[1]) });
  }
  if (p === "/api/commission/entries/paid" && req.method === "POST") {
    const b = await readBody(req);
    entry.body = b;
    if (ctl.paidFail) return send(res, 400, { detail: "CHD4TT10A has no commission rate, so it can't be paid yet." });
    return send(res, 200, { changed: [] });
  }
  if (p === "/api/commission/entries.csv") { res.setHeader("Content-Type", "text/csv"); return res.end("Supplier Pay NPE?\n"); }
  if (p === "/api/commission/lookup") {
    const o = url.searchParams.get("order");
    if (o === "CHD7KQ2XA")
      return send(res, 200, { found: true, days: [{ service_date: "2026-12-22", week: 52, order_number: "CHD7KQ2XA", lead_guest_name: "ZZ Test Olivia", tour: "Grand Canyon West Rim", guide: { hr_id: 201, name: "ZZ Test Ben" }, driver: { hr_id: 301, name: "ZZ Test Ray" } }] });
    if (o === "CHDMULTI")
      return send(res, 200, { found: true, days: [
        { service_date: "2026-12-22", week: 52, order_number: "CHDMULTI", lead_guest_name: "ZZ Test Two", tour: "Grand Canyon West Rim", guide: null, driver: null },
        { service_date: "2026-12-24", week: 52, order_number: "CHDMULTI", lead_guest_name: "ZZ Test Two", tour: "Grand Canyon South Rim", guide: { hr_id: 202, name: "ZZ Test Gina" }, driver: null },
      ] });
    return send(res, 200, { found: false, days: [] });
  }
  if (/^\/api\/commission\/entries\/\d+\/history$/.test(p))
    return send(res, 200, { next_cursor: null, entries: [
      { id: "2-1", at: "2026-12-22T17:05:00Z", by: "ZZ Test Lisa", action: "update", label: "Commission CHD4TT10A", what: "# of Pax", from: "4", to: "5" },
      { id: "1-1", at: "2026-12-21T22:51:00Z", by: "ZZ Test Ben", action: "create", label: "Commission CHD4TT10A", what: null, from: null, to: null },
    ] });
  if (p === "/api/commission/action-log") return send(res, 200, { next_cursor: null, entries: [] });
  if (p === "/api/commission/addons" && req.method === "PUT") {
    entry.body = await readBody(req);
    if (ctl.papConfirm === "other") return send(res, 409, { detail: "ZZ Test other conflict." });
    if (ctl.papConfirm && !entry.body.confirm_papillon) return send(res, 409, { detail: `Without "(Papillon)" in the product name, ${entry.body.label} will not be checked against Papillon statements. Save anyway?`, confirm: "papillon" });
    return send(res, 200, { changed: true, addon: entry.body, rate: null });
  }
  if (p === "/api/commission/rates" && req.method === "PUT") { entry.body = await readBody(req); return send(res, 200, { changed: true, rate: { id: 99, ...entry.body, created_by: "ZZ Test" } }); }

  // ── Supplier files / check（v2.7）──
  if (p.startsWith("/api/commission/supplier-") && !ctl.supplier) return send(res, 404, { detail: "Not Found" });
  if (ctl.papNotFound && req.method === "GET" && /^\/api\/commission\/supplier-files\/\d+\/file$/.test(p)) {
    res.writeHead(200, { "Content-Type": "image/png" });
    return res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  }
  if (ctl.pap && p.startsWith("/api/commission/supplier-")) {
    let body = null, fileName = null;
    if (req.method === "POST" && p === "/api/commission/supplier-files") fileName = /filename="([^"]+)"/.exec((await readRaw(req)).toString("latin1"))?.[1] ?? null;
    else if (req.method === "PUT") body = entry.body = await readBody(req);
    if (ctl.papDelay && req.method !== "GET") await new Promise((r) => setTimeout(r, ctl.papDelay));
    if (pap.handle({ method: req.method, path: p, query: url.searchParams, body, fileName, ctl, send: (st, b) => (st === null ? req.socket.destroy() : send(res, st, b)) })) return;
  }
  if (p === "/api/commission/supplier-files" && req.method === "GET") return send(res, 200, { files });
  if (p === "/api/commission/supplier-files" && req.method === "POST") {
    const raw = (await readRaw(req)).toString("latin1");
    const name = /filename="([^"]+)"/.exec(raw)?.[1] ?? "file";
    entry.body = { name, hasFrom: raw.includes('name="from"'), note: /name="note"\r\n\r\n([^\r]*)/.exec(raw)?.[1] ?? null };
    const f = { id: nextFileId++, file_name: name, size: 1000, content_type: "text/csv", note: entry.body.note ?? "", uploaded_by: "ZZ Test", uploaded_at: "2026-12-26T18:00:00Z", read_status: "waiting", read_error: "Reading supplier sheets is not set up yet. The file is saved.", lines: 0, inline: false, week: 52 };
    files = [...files, f];
    return send(res, 201, { file: f });
  }
  const rr = /^\/api\/commission\/supplier-files\/(\d+)\/read$/.exec(p);
  if (rr) {
    files = files.map((f) => (f.id === Number(rr[1]) ? { ...f, read_status: "read", read_error: null, lines: 4 } : f));
    return send(res, 200, { file: files.find((f) => f.id === Number(rr[1])) });
  }
  const fd = /^\/api\/commission\/supplier-files\/(\d+)$/.exec(p);
  if (fd && req.method === "DELETE") { files = files.filter((f) => f.id !== Number(fd[1])); return send(res, 200, { deleted: Number(fd[1]) }); }
  if (p === "/api/commission/supplier-check") {
    const from = url.searchParams.get("from");
    return send(res, 200, {
      by_entry: { 11: { result: "matched" }, 12: { result: "not_on_sheet" }, 13: { result: "pax_differs", supplier_pax: 3 }, 14: { result: "none" }, 15: { result: "matched" } },
      not_logged: [{ line_id: 501, file_id: 1, file_name: "Papillon_Statement.xlsx", supplier_conf: "659EAB", service_date: addDays(from, 2), lead_guest_name: "ZZ Test Carl", product_name: "GCW - Over The Edge (Papillon)", addon_id: 1, pax: 2, manifest_id: 11, tour: "Grand Canyon West" }],
      groups: [
        { manifest_id: 11, tour: "Grand Canyon West", matched: 1, pax_differs: 0, not_on_sheet: 1, none: 0, not_logged: 1 },
        { manifest_id: 12, tour: "Grand Canyon South", matched: 1, pax_differs: 1, not_on_sheet: 0, none: 1, not_logged: 0 },
      ],
      files_read: 2, files_waiting: 0,
    });
  }

  // ── 销售报表 Add-ons ──
  if (p === "/api/sales-report/add-ons") {
    const periods = [{ key: "w1", label: "W1", start: "2026-12-01", end: "2026-12-06" }, { key: "w2", label: "W2", start: "2026-12-07", end: "2026-12-13" }];
    const cell = (orders, pax, c) => ({ orders, rows: orders, pax, ...(ctl.salesNoMoney ? {} : { commission: c }), no_rate_rows: 0 });
    const item = (name, a, b) => ({ product_name: name, manifest_id: name.startsWith("GCW") ? 11 : 12, tour: name.startsWith("GCW") ? "Grand Canyon West" : "Grand Canyon South", cells: { w1: a, w2: b }, total: cell(a.orders + b.orders, a.pax + b.pax, ctl.salesNoMoney ? undefined : (Number(a.commission) + Number(b.commission)).toFixed(2)) });
    const items = [
      item("GCS - Walking Tour Gray Line", cell(1, 3, "30.00"), cell(2, 6, "60.00")),
      item("GCW - Flight of the Condor (Scenic)", cell(1, 2, "32.00"), cell(0, 0, "0.00")),
      item("GCW - Over The Edge (Papillon)", cell(3, 9, "270.00"), cell(5, 16, "480.00")),
    ];
    // 4d 合同：没有总合计，只有每团 tours
    const tours = [
      { manifest_id: 11, tour: "Grand Canyon West", cells: { w1: cell(4, 11, "302.00"), w2: cell(5, 16, "480.00") }, total: cell(9, 27, "782.00") },
      { manifest_id: 12, tour: "Grand Canyon South", cells: { w1: cell(1, 3, "30.00"), w2: cell(2, 6, "60.00") }, total: cell(3, 9, "90.00") },
    ];
    return send(res, 200, { range: { start: "2026-12-01", end: "2026-12-31" }, periods, items, tours });
  }
  send(res, 404, { detail: "mock: not found" });
}).listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("commission mock up"));
