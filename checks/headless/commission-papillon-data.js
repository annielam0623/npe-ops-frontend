// G480 Papillon 对账单的模拟接口（形状照后端G480-85 接口v1.3：上传同步读、上限 65 秒；readable；金额能改）。
// 单号、人名、金额全是编的。commission-mock.js 用：handle() 认得就回 true。日期按请求的 from 往后排（同 commission-mock）。
// 对比结果由 linesOf + ENTRIES 现算，改了行再拉 supplier-check 会跟着变。
// 控制（POST /__ctl）：papReadFail = "error" | "timeout"（上传 / Read again 照样 201 / 200，read_status error）；
// papReading = Read again 回 409（正在读）；papCut = "saved" | "lost"（上传断线：文件存上了、状态 waiting / 没存上），这时叫 send(null)，由 commission-mock 掐断连接；
// papSaveFail = "400"（第 1 行不行）| "409"（version 不同）；papNoAddon = 没有带 (Papillon) 的 add-on；
// papUnknown = 26 号行回一个前端不认识的结果；papCheckFail = supplier-check 回 500。
const H = "GCW - Over The Edge (Papillon)";
const FILE = "Papillon_ZZ.pdf";
const TIMEOUT = "The file is saved, but reading took too long. No need to upload it again.";
const FAILED = "The file is saved, but it could not be read.";
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const norm = (v) => (v || "").replace(/\s+/g, "").toUpperCase();
const loose = (v) => norm(v).replace(/O/g, "0").replace(/I/g, "1");

// [id, 订单号, conf #, 客人, 第几天, 人数]
const ENTRIES = [
  [21, "CHD4TT10A", "7QK2M9XB", "ZZ Test Mark", 0, 2], [22, "CHD4TT11B", "7QK2M9XB", "ZZ Test Ann", 0, 2],
  [23, "CHD4TT12C", "7QK2M9XB", "ZZ Test Lucas", 0, 2], [24, "CHD4TT13D", "7QK2M9XB", "ZZ Test Emma", 0, 5],
  [25, "CHD4TT14E", "7QK2M9XB", "ZZ Test Noah", 0, 5], [26, "CHD4TT15F", "7QK2M9XB", "ZZ Test Olivia", 0, 2],
  [27, "CHD6GG48D", "4HTW8RN3", "ZZ Test Carl", 1, 2], [28, "CHD6GG49E", "4HTW8RN3", "ZZ Test Dina", 1, 1],
  [29, "CHD2VB57E", "BOR6IKTD", "ZZ Test Eli", 2, 1], [30, "CHD2VB58F", "3MD8KE5U", "ZZ Test Ivy", 3, 2],
  [31, "CHD2VB59G", "6YH2TC7N", "ZZ Test Jon", 4, 4], [32, "CHD1NN35C", "", "ZZ Test Gus", 5, 2],
  [33, "CHD1NN36D", "5ZN4PLW7", "ZZ Test Hal", 5, 4],
];
// [第几天, Order, Reference, Invoice, 人数, 金额, 看不清的格子]
const LINES = [
  [0, "7QK2M9XB", "2LD8WQ4T", "INV-5101", 18, "1080.00", []], [1, "4HTW8RN3", "6PX3NC9A", "INV-5102", 5, "300.00", []],
  [2, "B0R61KTD", "8FJ5YH2K", "INV-5103", 1, "60.00", ["supplier_conf"]], [4, "3MD8KE5U", "9RT4VB6L", "INV-5104", 2, "120.00", []],
  [4, "6YH2TC7N", "5WC7XS3J", "INV-5105", null, null, ["pax", "amount"]], [4, "9XC5VJ2P", "3GM7ZR6E", "INV-5106", 3, "180.00", []],
];
const EDITABLE = ["supplier_conf", "service_date", "pax", "addon_id", "amount"];
// 要不要核对：跟后端 to_check 同一个条件（problems 不为空，或可改的格子没看清）
const toCheck = (l) => l.addon_id == null || l.problems.length > 0 || l.unsure.some((k) => EDITABLE.includes(k));
let files, lines, version, nextId;
// papTwice：第 2 行在文件里出现两次、只差产品名；papInvoice：第 1 行发票合计对不上，把 amount 发回来就算确认
function reset(ctl = {}) {
  files = [{ id: 1, file_name: FILE, status: "read", error: null, edited: false }];
  lines = LINES.map(([day, supplier_conf, reference, invoice, pax, amount, unsure], i) => ({ line_id: `1-${i + 1}`, day, service_date: null, supplier_conf, reference, invoice, sheet_product: "[ZZ1] Over the Edge with Heli and Boat", product_name: H, addon_id: 1, pax, amount, unsure: [...unsure], problems: [], edited_by: null, edited_at: null }));
  if (ctl.papTwice) Object.assign(lines[1], { twice: true, unsure: ["sheet_product"], problems: ["ZZ Test: this row is in the file twice. The other row says ZZ Test product."] });
  if (ctl.papInvoice) Object.assign(lines[0], { badInvoice: true, unsure: ["invoice_total"], problems: ["ZZ Test: the invoice total doesn't match its rows."] });
  if (ctl.papNotFound) files.push(...NOT_FOUND_FILES.map((f) => ({ status: "error", edited: false, ...f })));
  version = 1;
  nextId = 10;
}
reset();
const dated = (from) => lines.map(({ day, twice, badInvoice, ...l }) => ({ ...l, service_date: l.service_date ?? addDays(from, day), to_check: toCheck(l) }));
const sum = (list) => list.reduce((a, l) => a + Math.round(Number(l.amount ?? 0) * 100), 0) / 100;
const totals = () => ({ lines: lines.length, pax: lines.reduce((a, l) => a + (l.pax ?? 0), 0), amount: sum(lines).toFixed(2), invoice_total: null, pax_unread: lines.filter((l) => l.pax === null).length, amount_unread: lines.filter((l) => l.amount === null).length });
// 读不出的几句是后端 commission_supplier_read.py 的原句（ERR_NOT_FOUND / ERR_SLOW / ERR_FAILED）；54、55 是后端以后改了文字
const NF = "No Papillon statement was found in this file. Check that it is the right file. The file is saved";
const NOT_FOUND_FILES = [
  { id: 51, file_name: "ZZ_other.jpg", type: "image/jpeg", error: `${NF}; you can press Read again.` },
  { id: 52, file_name: "ZZ_other.pdf", error: `${NF}; you can press Read again.` },
  { id: 53, file_name: "ZZ_other.heic", type: "image/heic", inline: false, error: `${NF}; you can press Read again.` },
  { id: 54, file_name: "ZZ_new_tail.jpg", type: "image/jpeg", error: `${NF}.` },
  { id: 55, file_name: "ZZ_new_text.jpg", type: "image/jpeg", error: "ZZ Test new sentence; you can press Read again." },
  { id: 56, file_name: "ZZ_slow.jpg", type: "image/jpeg", error: "Reading took too long. The file is saved. Press Read again in a minute." },
  { id: 57, file_name: "ZZ_failed.jpg", type: "image/jpeg", error: "Reading didn't work this time. The file is saved. Press Read again in a minute." },
];
const readable = (f) => !/\.(xlsx|xls|csv)$/i.test(f.file_name);
function fileOut(f) {
  const done = f.status === "read";
  const todo = done ? lines.filter(toCheck).length : 0;
  return { id: f.id, file_name: f.file_name, size: 210000, content_type: f.type ?? "application/pdf", inline: f.inline ?? true, note: "", week: 52, readable: readable(f), uploaded_by: "ZZ Test Lisa", uploaded_at: "2026-12-26T18:00:00Z", read_status: f.status, read_error: f.error, lines: done ? lines.length : 0, edited: f.edited, notice: todo ? `${todo} ${todo === 1 ? "row needs" : "rows need"} checking against the file.` : null, totals: done ? totals() : null };
}
// papMaybe：没填号的 32、号不在单子上的 33 跟红字行 9XC5VJ2P 同一天（CR-10 弹框）
const dayOf = (id, day, ctl) => (ctl.papMaybe && (id === 32 || id === 33) ? 4 : day);
function entries(from, ctl) {
  return ENTRIES.map(([id, order_number, supplier_conf, lead_guest_name, day, pax]) => ({ id, order_number, supplier_conf, lead_guest_name, day, pax, service_date: addDays(from, dayOf(id, day, ctl)), addon_id: 1 }));
}
function check(from, ctl) {
  const ls = ctl.papNoAddon || !files.some((f) => f.status === "read") ? null : dated(from);
  // papItem：27 号行报成别的产品（号在当天的单子上），不跟同号的 28 号加在一起
  const isItem = (e) => ctl.papItem && e.id === 27;
  const es = entries(from, ctl), by_entry = {}, used = new Set(), confs = new Map();
  for (const e of es) {
    const out = { result: "none", supplier_pax: null, conf_key: null, sheet_conf: null, sheet_date: null };
    by_entry[e.id] = out;
    if (!ls) continue;
    const conf = norm(e.supplier_conf);
    if (!conf) { out.result = "no_conf"; continue; }
    if (isItem(e)) { out.result = "check_item"; continue; }
    const same = ls.filter((l) => norm(l.supplier_conf) === conf);
    const hit = same.filter((l) => l.service_date === e.service_date);
    const near = ls.find((l) => l.service_date === e.service_date && loose(l.supplier_conf) === loose(conf));
    if (hit.length) {
      hit.forEach((l) => used.add(l.line_id));
      const group = es.filter((x) => !isItem(x) && norm(x.supplier_conf) === conf && x.service_date === e.service_date);
      const logged = group.reduce((a, x) => a + x.pax, 0);
      const pax = hit.some((l) => l.pax === null) ? null : hit.reduce((a, l) => a + l.pax, 0);
      out.conf_key = `${conf}|${e.service_date}`;
      out.supplier_pax = pax;
      out.result = pax === null ? "check_pax" : pax === logged ? "matched" : "pax_differs";
      confs.set(out.conf_key, { key: out.conf_key, supplier_conf: e.supplier_conf, service_date: e.service_date, entry_ids: group.map((x) => x.id), orders: group.length, logged_pax: logged, supplier_pax: pax, amount: hit.some((l) => l.amount === null) ? null : sum(hit).toFixed(2) });
    } else if (same.length) { used.add(same[0].line_id); out.result = "check_date"; out.sheet_date = same[0].service_date; }
    else if (near) { used.add(near.line_id); out.result = "check_conf"; out.sheet_conf = near.supplier_conf; }
    else out.result = "not_on_sheet";
  }
  if (ctl.papUnknown) by_entry[26].result = "zz_new_value";
  const not_logged = (ls ?? []).filter((l) => !used.has(l.line_id)).map((l) => ({ line_id: l.line_id, file_id: 1, file_name: FILE, supplier_conf: l.supplier_conf, service_date: l.service_date, lead_guest_name: "", product_name: H, addon_id: 1, pax: l.pax, amount: l.amount, manifest_id: 11, tour: "Grand Canyon West" }));
  const g = { manifest_id: 11, tour: "Grand Canyon West", matched: 0, pax_differs: 0, check_conf: 0, check_date: 0, check_pax: 0, check_item: 0, no_conf: 0, not_on_sheet: 0, none: 0, not_logged: not_logged.length };
  for (const r of Object.values(by_entry)) if (r.result in g) g[r.result] += 1;
  return { by_entry, confs: [...confs.values()], not_logged, groups: [g], notice: ctl.papNoAddon ? `No add-on has "(Papillon)" in its product name, so Papillon statements can't be checked. An admin can fix this in Add-ons.` : null, files_read: ls ? 1 : 0, files_waiting: 0 };
}
const read = (f, ctl) => !readable(f) ? f : Object.assign(f, { status: ctl.papReadFail ? "error" : "read", error: ctl.papReadFail ? (ctl.papReadFail === "timeout" ? TIMEOUT : FAILED) : null });

function handle({ method, path, query, body, fileName, ctl, send }) {
  const base = "/api/commission/supplier-files";
  if (method === "GET" && /^\/api\/commission\/supplier-files\/\d+\/lines$/.test(path) && ctl.papLinesFail) { send(500, { detail: "ZZ Test lines error" }); return true; }
  const from = query.get("from") ?? "2026-12-21";
  if (path === "/api/commission/supplier-check") {
    if (ctl.papCheckFail) send(500, { detail: "ZZ Test check error" });
    else send(200, check(from, ctl));
    return true;
  }
  if (path === base && method === "GET") { send(200, { files: files.map(fileOut) }); return true; }
  if (path === base && method === "POST") {
    const name = fileName ?? "file.pdf";
    if (files.some((x) => x.file_name === name)) { send(409, { detail: `${name}: this file is already uploaded for this week.` }); return true; }
    const f = { id: nextId++, file_name: name, status: "waiting", error: null, edited: false };
    if (ctl.papCut !== "lost") files.push(f);
    if (ctl.papCut) send(null);
    else send(201, { file: fileOut(read(f, ctl)) });
    return true;
  }
  const m = /^\/api\/commission\/supplier-files\/(\d+)(?:\/(read|lines))?$/.exec(path);
  const f = m && files.find((x) => x.id === Number(m[1]));
  if (!m) return false;
  if (!f) { send(404, { detail: "File not found. It may have been removed." }); return true; }
  if (m[2] === "read") {
    if (f.edited) send(409, { detail: "Someone has fixed lines in this file, so it can't be read again." });
    else if (!readable(f)) send(400, { detail: "Only Papillon PDFs and photos can be read." });
    else if (ctl.papReading) send(409, { detail: "This file is being read right now. Try again in a minute." });
    else send(200, { file: fileOut(read(f, ctl)) });
    return true;
  }
  if (m[2] === "lines" && method === "GET") { send(200, { file: fileOut(f), lines: dated("2026-12-21"), version }); return true; }
  if (m[2] === "lines" && method === "PUT") {
    if (ctl.papSaveFail === "409" || body.version !== version) { send(409, { detail: "This file changed after you opened it. Reload it and try again." }); return true; }
    const badAddon = body.lines.find((c) => "addon_id" in c && ![1, 3].includes(c.addon_id));
    if (badAddon) { send(400, { detail: "Pick an add-on that is on and has (Papillon) in its product name.", line_id: badAddon.line_id }); return true; }
    if (ctl.papSaveFail === "400") { send(400, { detail: "# of pax must be a whole number from 1 to 999.", line_id: body.lines[0].line_id }); return true; }
    const empty = body.lines.find((c) => EDITABLE.some((k) => k in c && (c[k] === null || c[k] === "")));
    if (empty) { send(400, { detail: "Enter the number of guests.", line_id: empty.line_id }); return true; }
    for (const c of body.lines) {
      const l = lines.find((x) => x.line_id === c.line_id);
      const keys = Object.keys(c).filter((k) => k !== "line_id");
      if (!l || keys.some((k) => !EDITABLE.includes(k))) { send(400, { detail: "This line can't be changed.", line_id: c.line_id }); return true; }
      for (const k of keys) l[k] = c[k];
      l.unsure = l.unsure.filter((k) => !keys.includes(k));
      if (l.twice && keys.length && !l.unsure.some((k) => EDITABLE.includes(k))) Object.assign(l, { twice: false, problems: [] });
      if (l.badInvoice && keys.includes("amount")) Object.assign(l, { badInvoice: false, problems: [] });
      Object.assign(l, { edited_by: "ZZ Test", edited_at: "2026-12-26T19:00:00Z" });
    }
    f.edited = true;
    version += 1;
    send(200, { file: fileOut(f), lines: dated("2026-12-21"), version, changed: body.lines.length });
    return true;
  }
  if (method === "DELETE") { files = files.filter((x) => x !== f); send(200, { deleted: f.id }); return true; }
  return false;
}
module.exports = { ENTRIES, dayOf, entries, handle, reset, check };
