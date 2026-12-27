// 模拟后端：Daily Operation Report（形状按后端设计稿 §3 / §11，2026-10-24；最终样例出来后核对字段名）。
// 控制：POST /__ctl {supervisor, superadmin, partner, tick: {switchOn, codes}, putFail, visible, widgets404, reports403, notifyOff, notifyError, noUpdates, reset}；GET /__log。
const http = require("http");
const { permsBody } = require("./role-standard");

const ctl = { supervisor: true, superadmin: false, putFail: false, visible: true, widgets404: false, reports403: false, notifyOff: true, notifyError: false };
const log = [];

const PEOPLE = [
  { id: 7, username: "annie", display_name: "Annie" },
  { id: 8, username: "lizzie", display_name: "Lizzie" },
  { id: 9, username: "jing", display_name: "Jing" },
];
const person = (id) => PEOPLE.find((p) => p.id === id) || null;

function seed() {
  return [
    { id: 1, report_type: "accident", complaint_about: null, headline: "Bus 3", order_number: null, subject_name: null,
      what_happened: "ZZ Minor scrape in the hotel driveway.", status: "in_progress", follow_up: person(7),
      created_by: person(7), created_at: "2026-10-24T07:05:12-07:00", updated_at: "2026-10-24T07:20:40-07:00", resolved_at: null, resolved_by: null,
      details: { occurred_at: "2026-10-24T06:50:00-07:00", location: "Hotel driveway", vehicle_no: "Bus 3", driver_name: "Sample driver", injuries: "None", police_report: "no" } },
    { id: 2, report_type: "complaint", complaint_about: "driver", headline: "Sample driver", order_number: "CHDABC123", subject_name: "Sample driver",
      what_happened: "ZZ Guest says the bus left before the scheduled time.", status: "open", follow_up: null,
      created_by: person(8), created_at: "2026-10-24T08:12:00-07:00", updated_at: "2026-10-24T08:12:00-07:00", resolved_at: null, resolved_by: null, details: {} },
    { id: 3, report_type: "complaint", complaint_about: "itinerary", headline: "Antelope Canyon day tour", order_number: "CHDXYZ789", subject_name: "Antelope Canyon day tour",
      what_happened: "ZZ Guest asked for a refund: the Slot Canyon stop was too short.", status: "open", follow_up: person(8),
      created_by: person(8), created_at: "2026-10-24T09:40:00-07:00", updated_at: "2026-10-24T09:41:00-07:00", resolved_at: null, resolved_by: null, details: {} },
    { id: 4, report_type: "emergency", complaint_about: null, headline: "Two guests, Hoover Dam stop", order_number: null, subject_name: "Two guests, Hoover Dam stop",
      what_happened: "ZZ Guest felt faint at the stop, resolved after rest.", status: "resolved", follow_up: person(9),
      created_by: person(9), created_at: "2026-10-22T10:00:00-07:00", updated_at: "2026-10-22T11:00:00-07:00", resolved_at: "2026-10-22T11:00:00-07:00", resolved_by: "jing", details: {} },
  ];
}
// Updates（G224）：只能加，从旧到新。
function seedUpdates() {
  return [
    { id: 1, report_id: 1, text: "ZZ Called the hotel, no damage to their gate.", created_at: "2026-10-24T07:30:00-07:00", created_by: person(7) },
    { id: 2, report_id: 1, text: "ZZ Photos sent to the insurance company.\nWaiting for reply.", created_at: "2026-10-24T09:05:00-07:00", created_by: person(9) },
  ];
}
// G361 No show：ctl {ns: true} 时多一份 No show（id 5，Morning Tracking 建的，Farm out）；不开 = 旧套不受影响。
function seedNoShow() {
  return { id: 5, report_type: "no_show", complaint_about: null, headline: "ZZ Test Guest", order_number: "CHDNS0001", subject_name: "ZZ Test Guest",
    what_happened: "", status: "open", follow_up: null, created_by: person(8), created_at: "2026-11-26T07:42:00-08:00", updated_at: "2026-11-26T07:42:00-08:00",
    resolved_at: null, resolved_by: null,
    details: { tour_date: "2026-11-26", product_code: "GCW01", product_name: "Grand Canyon West Rim Day Tour", pickup_location: "Circus Circus",
      driver_name: "ZZ Test Driver", guide_name: "ZZ Test Guide", vehicle: "Bus 1328", reported_by: "office", reason: "wrong_pickup_info", source: "tracking", farm_out: true } };
}
// Lunch 类别（后端 dor-lunch 8d3ce95d，lunch_reports.py）：ctl {lunch: true} 时列表多 id 9、counts 多 lunch 键；
// ctl {lunchAll: true} 再多 10（导游没确认、现在 7 人 6 份）和 11（四个数一样、当天导游还没按）。
// 详情形状照 lunch_reports.extras：lunch {…, dispatch, guide, current, submits, guide_not_confirmed, compare} + receipts。
const T = (pax, turkey, veggie, beef) => ({ pax, turkey, veggie, beef });
function lunchRow(id, sub, flags) {
  return { id, report_type: "lunch", complaint_about: null, headline: sub, order_number: null, subject_name: sub,
    what_happened: `Lunch check for ${sub} on Wed Dec 16, 2026.`, status: "open", follow_up: null, created_by: { username: "kevin", display_name: "ZZ Test Kevin" },
    created_at: "2026-12-15T17:04:00-08:00", updated_at: "2026-12-16T11:20:00-08:00", resolved_at: null, resolved_by: null, details: {}, lunch_flags: flags,
    event_date: "2026-12-16", run_date: "2026-12-16", tour_name: sub.replace(/ · Bus.*/, ""), tour_date: "2026-12-16", tour_short: sub.includes("Antelope") ? "Lower" : "South", manifest_id: sub.includes("Antelope") ? 43 : 42, bus_number: sub.replace(/.*Bus /, ""), agent_name: null };
}
function seedLunch() {
  return lunchRow(9, "ZZ Test Grand Canyon South · Bus 12", { differences: true, guide_not_confirmed: false });
}
// ctl.lunchNoDate：一条 tour_date 为 null 的 Lunch（b3 非阻断 ⑤：不丢，归到表末尾 No date）。
function lunchNoDate() {
  return { ...lunchRow(12, "ZZ Test Unknown run · Bus 5", { differences: false, guide_not_confirmed: false }), event_date: null, run_date: null, tour_date: null, tour_short: null, manifest_id: null };
}
function seedLunchMore() {
  return [lunchRow(10, "ZZ Test Antelope Canyon · Bus 7", { differences: false, guide_not_confirmed: true }),
    lunchRow(11, "ZZ Test Grand Canyon South · Bus 3", { differences: false, guide_not_confirmed: false })];
}
const LUNCH_DETAIL = {
  9: { run_date: "2026-12-16", manifest_id: 42, tour: "ZZ Test Grand Canyon South", bus_key: "B", bus_number: "12", guide_name: "ZZ Test Guide Maria", driver_name: "ZZ Test Driver Tom", restaurant: "ZZ Test Canyon Café",
    dispatch: { by: "ZZ Test Kevin", at: "2026-12-15T17:04:00-08:00", totals: T(13, 11, 1, 1) }, guide: { by: "ZZ Test Guide Maria", at: "2026-12-16T11:20:00-08:00", totals: T(14, 8, 3, 3) },
    submits: [{ by: "ZZ Test Kevin", at: "2026-12-15T16:30:00-08:00", totals: T(12, 10, 1, 1) }, { by: "ZZ Test Kevin", at: "2026-12-15T17:04:00-08:00", totals: T(13, 11, 1, 1) }],
    guide_not_confirmed: false, current: { totals: T(14, 8, 3, 3) }, compare: { against: "guide", same: false, totals_delta: T(1, -3, 2, 2) } },
  10: { run_date: "2026-12-16", manifest_id: 43, tour: "ZZ Test Antelope Canyon", bus_key: "A", bus_number: "7", guide_name: "ZZ Test Guide Leo", driver_name: "", restaurant: "ZZ Test Canyon Café",
    dispatch: { by: "ZZ Test Kevin", at: "2026-12-15T17:20:00-08:00", totals: T(6, 4, 0, 2) }, guide: null,
    submits: [{ by: "ZZ Test Kevin", at: "2026-12-15T17:20:00-08:00", totals: T(6, 4, 0, 2) }],
    guide_not_confirmed: true, current: { totals: T(7, 4, 0, 2) }, compare: { against: "current", same: false, totals_delta: T(1, 0, 0, 0) } },
  11: { run_date: "2026-12-16", manifest_id: 42, tour: "ZZ Test Grand Canyon South", bus_key: "A", bus_number: "3", guide_name: "ZZ Test Guide Ana", driver_name: "ZZ Test Driver Sam", restaurant: "",
    dispatch: { by: "ZZ Test Kevin", at: "2026-12-16T10:48:00-08:00", totals: T(9, 5, 2, 2) }, guide: null,
    submits: [{ by: "ZZ Test Kevin", at: "2026-12-16T10:48:00-08:00", totals: T(9, 5, 2, 2) }],
    guide_not_confirmed: false, current: null, compare: { against: "current", same: true, totals_delta: null } },
};
function seedReceipts() {
  return [{ id: 1, report_id: 9, file_name: "IMG_2040.jpg", content_type: "image/jpeg", size: 182000, uploaded_by: "ZZ Test Guide Maria", by_guide: true, uploaded_at: "2026-12-16T12:05:00-08:00",
    read_totals: C3(8, 2, 2), read_error: "", read_at: "2026-12-16T12:05:00-08:00", totals: C3(8, 2, 2), edited: false, edited_by: null, edited_at: null }];
}
// ── DOR Lunch 第二步（后端 6f675005：app/services/lunch_reports.py receipt_summary / guide_vs_receipt / _file_out / reread_receipt /
// set_receipt_totals / hide_outcome，app/routers/operation_reports.py，operation_reports._apply_lunch_rules；12-17 按真代码核对）──
// ctl {receipt2: true}：详情 lunch 多 receipt（各张 totals 相加，全 0 的不算）/ guide_receipt_differ / compare.receipt_delta，
// receipts[] 多 read_totals / read_error / read_at / totals / edited / edited_by / edited_at（b3 12-17 定的形状）；上传读完才回（ctl.readDelay 毫秒），
// ctl.readFail ⇒ 读不出（201 + read_error）；同文件名 409；POST …/read 重读；PUT …/totals 改份数（ctl.totalsFail ⇒ 400）；
// lunch.receipt 多 unread；compare.receipt_against（导游没确认 = current）/ receipt_delta（= 小票 − 那份）；guide_vs_receipt；
// PATCH details 只收 outcome，读的时候在 lunch.outcome / outcome_by / outcome_at；guide_receipt_differ 且没 outcome ⇒ 拒 Resolved 400。不开 = 第一步的形状。
function C3(turkey, veggie, beef) { return { turkey, veggie, beef }; }
const STEP2_KEYS = ["read_totals", "read_error", "read_at", "totals", "edited", "edited_by", "edited_at"];
// lunch_reports.ERR_READ_NONE 原文；ERR_DUPLICATE / ERR_RESOLVE_OUTCOME 同下。
const READ_ERROR = "No sandwich counts were found on this receipt. Enter the counts by hand.";
const NO_OUTCOME = "Write what was done in Outcome before setting Resolved.";
function pubReceipt(rc) {
  const { report_id, ...x } = rc;
  if (!ctl.receipt2) STEP2_KEYS.forEach((k) => delete x[k]);
  return x;
}
// 同 lunch_reports.receipt_summary：有份数的都算（0 / 0 / 0 也算一张）；by / at = 最后一次变化那张（改过 ⇒ edited_by，否则 uploaded_by）。
function receiptTotal(id) {
  const mine = receipts.filter((x) => x.report_id === id);
  const list = mine.filter((x) => x.totals);
  if (!list.length) return null;
  const t = C3(0, 0, 0);
  list.forEach((x) => { t.turkey += x.totals.turkey; t.veggie += x.totals.veggie; t.beef += x.totals.beef; });
  const key = (f) => f.edited_at || f.read_at || f.uploaded_at || "";
  const last = list.reduce((a, b) => (key(b) > key(a) ? b : a));
  return { totals: t, source: list.some((x) => x.edited) ? "edited" : "read", count: list.length, unread: mine.length - list.length,
    by: last.edited ? last.edited_by : last.uploaded_by, at: last.edited_at || last.read_at || last.uploaded_at };
}
// 修改历史（action_log）：add_receipt、receipt_read（上传后 / Read again）、receipt_totals、Outcome 的 update（field details，整份 details）。
let rcLog = [];
// DOR Lunch 订餐快照（Annie 2026-12-21「Lunch 订餐快照动手」；形状照后端 G462 正式接口，后端代码还没上线）：
// ctl {snapshot: true} ⇒ 详情 lunch 多 ordered {totals（整团）, bus_totals（这台车订餐那刻 | null）, buses, by, task_name, at, restaurant} | null
// + ordered_vs_guide {same, totals_delta（导游 − bus_totals）} | null（导游没确认或 bus_totals null ⇒ null）；新数据 dispatch = null。
// 9 = 订过、导游 +1；10 = 订餐时这台车还没排（bus_totals null，只有整团）；11 = 没订过（ordered null，快照上线前 Dispatch 交过 ⇒ dispatch 照留）。
const ORDERED = {
  9: { totals: T(40, 24, 8, 8), bus_totals: T(13, 7, 3, 3), buses: 3, by: "ZZ Test Mia", task_name: "South Lunch", at: "2026-12-15T13:05:00-08:00", restaurant: "ZZ Test Canyon Café" },
  10: { totals: T(20, 12, 4, 4), bus_totals: null, buses: 0, by: "ZZ Test Mia", task_name: "Antelope Lunch", at: "2026-12-15T14:10:00-08:00", restaurant: "ZZ Test Canyon Café" },
  11: null,
};
function lunchDetail(id) {
  const d = lunchDetail0(id);
  if (!d || !ctl.snapshot) return d;
  // partner：ordered.by / task_name 给空串，数字照给（G462 补充）
  const o0 = ORDERED[id] ?? null;
  const o = o0 && ctl.partner ? { ...o0, by: "", task_name: "" } : o0;
  const g = d.guide && d.guide.totals;
  const b = o && o.bus_totals;
  const delta = b && g ? T(g.pax - b.pax, g.turkey - b.turkey, g.veggie - b.veggie, g.beef - b.beef) : null;
  return { ...d, dispatch: o ? null : d.dispatch, submits: o ? [] : d.submits, ordered: o,
    ordered_vs_guide: delta ? { same: !delta.pax && !delta.turkey && !delta.veggie && !delta.beef, totals_delta: delta } : null };
}
function lunchDetail0(id) {
  const base = LUNCH_DETAIL[id];
  if (!base || !ctl.receipt2) return base || null;
  const receipt = receiptTotal(id);
  const against = base.guide ? "guide" : "current";
  // 导游没确认：后端比的就是小表 Bus Manifest now 行那个 current（同一个数，b3 12-17 核对），没有别的基准
  const a = against === "guide" ? base.guide.totals : base.current && base.current.totals;
  const delta = receipt && a ? C3(receipt.totals.turkey - a.turkey, receipt.totals.veggie - a.veggie, receipt.totals.beef - a.beef) : null;
  const differ = !!delta && (delta.turkey !== 0 || delta.veggie !== 0 || delta.beef !== 0);
  const gv = receipt && base.guide ? C3(receipt.totals.turkey - base.guide.totals.turkey, receipt.totals.veggie - base.guide.totals.veggie, receipt.totals.beef - base.guide.totals.beef) : null;
  const r = lunchReports.find((x) => x.id === id) || {};
  // partner：outcome 三个键给空（extras show_receipts=False），lunch.receipt 合计照给
  const hide = !!ctl.partner;
  return { ...base, receipt, guide_receipt_differ: differ, guide_vs_receipt: gv ? { same: !gv.turkey && !gv.veggie && !gv.beef, delta: gv } : null,
    compare: { ...base.compare, receipt_against: receipt ? against : null, receipt_delta: delta },
    outcome: hide ? "" : r.outcome || "", outcome_by: hide ? "" : r.outcome_by || "", outcome_at: hide ? null : r.outcome_at || null };
}
let receipts = seedReceipts();
let nextReceiptId = 2;
// 1×1 PNG（看图接口回的图）。
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");
let lunchReports = [];
let contacts = [];
let nextContactId = 1;
// 改期新单 CHDNS0009：ctl.nsBoarded = 新单已上车（ready_to_close）。
const PREFILL = {
  CHDNS0001: [
    { tour_date: "2026-11-26", product_code: "GCW01", product_name: "Grand Canyon West Rim Day Tour", guest_name: "ZZ Test Guest", pickup_location: "Circus Circus", driver_name: "ZZ Test Driver", guide_name: "ZZ Test Guide", vehicle: "Bus 1328", farm_out: true, on_main_manifest: true },
  ],
  CHDNS0002: [
    { tour_date: "2026-11-26", product_code: "GCW01", product_name: "Grand Canyon West Rim Day Tour", guest_name: "ZZ Two Days", pickup_location: "Excalibur", driver_name: "ZZ Test Driver", guide_name: "", vehicle: "Bus 1328", farm_out: false, on_main_manifest: true },
    { tour_date: "2026-11-27", product_code: "HD01", product_name: "Hoover Dam Tour", guest_name: "ZZ Two Days", pickup_location: "Excalibur", driver_name: "", guide_name: "", vehicle: "", farm_out: false, on_main_manifest: true },
  ],
};
// DOR 总表（preview v9，2026-12-17）：ctl {summary: true} 多一批 No show（id 101–108，几天几个团，带 B3/B6/B8 的键）；
// ctl {b6: false} 时去掉 tour_short / agent_name / tour_date（后端还没补的样子，前端用 product_name 兜底）；
// ctl {b7: true} 回 counts_unresolved；ctl {departures: [分钟, …]}（相对现在，null = 拿不到）回 today_departures，{departures: []} = 今天没有团；
// ctl {todayNs: true} 多一份团期今天、今天登记、已解决的 No show（id 110）。
const LA_DAY = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
function nsRow(id, o) {
  // 生产形状（ro_query 2026-12-17：80 份 No show 的 subject_name 全空、what_happened 全有一句）：存的 subject_name 空、
  // headline = 订单号（operation_reports.headline）；客人名由后端从订单补（_guest，fillName 里换；924b0e5e 起两种模式 + 单条 GET 都补）。
  return { id, report_type: "no_show", complaint_about: null, headline: o.order, order_number: o.order, subject_name: null, _guest: o.guest || null,
    what_happened: `Driver ${o.driver || "Freddy L"} marked No show (Bus) at 4:57 AM. Added later (G452).`, status: o.status || "resolved", follow_up: null, created_by: person(8), created_at: o.created, updated_at: o.created, resolved_at: null, resolved_by: null,
    event_date: o.date, tour_date: o.date, tour_short: o.short ?? null, manifest_id: o.mid ?? null, agent_name: o.agent ?? null, order_lane: "rezdy_bookings",
    // tour_note（b3 BLOCKING-2）：只有 ctl.notes 时带这个键，没有 = 后端还没加的样子。
    ...(ctl.notes ? { tour_note: o.note ?? null } : {}),
    details: { tour_date: o.date, product_code: o.code || "", product_name: o.name || "", pickup_location: "", driver_name: o.driver || "", guide_name: o.guide || "", vehicle: "", reported_by: "office", reason: "guest_did_not_show", source: "manual", farm_out: false } };
}
// 后端真实句式（docs/interfaces/dor-summary-2026-12-17.md）：后半句只在后面有真团时才有。
const NOTE_ADMIN = "The booking in Rezdy only had an Admin fee line on this date; the actual tour was on Nov 26, 2026.";
const NOTE_WEST = "The booking in Rezdy only had an Admin fee line on this date.";
function seedSummary() {
  return [
    nsRow(101, { order: "CHDSUM101", guest: "ZZ Test Gil", date: "2026-12-15", short: "Lower", mid: 11, code: "PV1RDJ", name: "ZZ Lower Antelope Canyon Tour", agent: "Klook", guide: "Scarlett G", driver: "Freddy L", status: "open", created: "2026-12-15T04:57:00-08:00" }),
    nsRow(102, { order: "CHDSUM102", guest: "ZZ Test Jasmin", date: "2026-12-15", short: "South", mid: 12, code: "PGYQV2", name: "ZZ Grand Canyon South Rim Tour", agent: "Las Vegas Grand Canyon Tours", guide: "Carlos C", driver: "Carlos C", created: "2026-12-15T09:00:00-08:00" }),
    nsRow(103, { order: "CHDSUM103", guest: "ZZ Test William", date: "2026-12-15", short: "South", mid: 12, code: "PFCM0U", name: "ZZ Grand Canyon South Rim Tour with Lunch", agent: null, guide: "Carlos C", driver: "Carlos C", created: "2026-12-15T08:00:00-08:00" }),
    nsRow(104, { order: "CHDSUM104", guest: "ZZ Test Alix", date: "2026-12-14", short: "West", mid: 13, code: "PEE0Y0", name: "ZZ Grand Canyon West Rim Tour", agent: "Hotelbeds", guide: "Brandon L", driver: "WAYNE L", status: "in_progress", created: "2026-12-14T07:00:00-08:00" }),
    nsRow(105, { order: "CHDSUM105", guest: "ZZ Test Phuong", date: "2026-12-13", short: "CHD", mid: 20, code: "PFYF01", name: "Admin fee", agent: "Viator", note: NOTE_ADMIN, created: "2026-12-13T07:00:00-08:00" }),
    nsRow(106, { order: "CHDSUM106", guest: "ZZ Test Henry", date: "2026-12-13", short: "HD Bus Tour", mid: 14, code: "PJD1EQ", name: "ZZ Hoover Dam Bus Tour", agent: "Go City", guide: "Dan A", driver: "Dan A", status: "waiting_reschedule", created: "2026-12-13T08:00:00-08:00" }),
    nsRow(107, { order: "CHDSUM107", guest: "ZZ Test Edwin", date: "2026-12-13", short: "West", mid: 13, code: "PEE0Y0", name: "ZZ Grand Canyon West Rim Tour", agent: "Hotelbeds", guide: "Joe-TG", driver: "Shannon H", note: NOTE_WEST, created: "2026-12-13T09:00:00-08:00" }),
    nsRow(108, { order: "CHDSUM108", guest: "ZZ Test Heather", date: "2026-12-13", short: "West", mid: 13, code: "PBTPFU", name: "ZZ Grand Canyon West Rim Tour with Lunch", agent: "GetYourGuide", guide: "Brandon L", driver: "Luis R", note: NOTE_WEST, created: "2026-12-13T10:00:00-08:00" }),
  ];
}
// DOR 一打开就是全部类型总表（preview BFsCC3hXKgDPk7UajAvzLJ，2026-12-21）：ctl {mixed: true} 多三份别的类型，
// 跟 seedSummary 的 12-15 Lower（101）同一天同一团 / 同一天 No tour，用来查行内类型排序、第二行合写、Complaint 团期挪到单后面。
function seedMixed() {
  const base = { complaint_about: null, follow_up: null, created_by: person(8), resolved_at: null, resolved_by: null, order_lane: "rezdy_bookings", manifest_id: null, tour_note: null };
  return [
    { ...base, id: 131, report_type: "complaint", complaint_about: "guide", headline: "ZZ Test Mixer", order_number: "CHDMIX131", subject_name: "ZZ Test Mixer",
      what_happened: "ZZ Guest says the guide skipped a stop.", status: "open", created_at: "2026-12-15T10:00:00-08:00", updated_at: "2026-12-15T10:00:00-08:00",
      event_date: "2026-12-15", tour_date: "2026-12-13", tour_short: "Lower", manifest_id: 11, agent_name: "Klook", details: {} },
    { ...base, id: 132, report_type: "accident", headline: "Bus 22", order_number: null, subject_name: "ZZ Driver K",
      what_happened: "ZZ Mirror hit a pole at the lot.", status: "resolved", created_at: "2026-12-15T06:00:00-08:00", updated_at: "2026-12-15T07:00:00-08:00",
      event_date: "2026-12-15", tour_date: null, tour_short: "Lower", agent_name: null,
      details: { occurred_at: "2026-12-15T05:40:00-08:00", location: "Lot", vehicle_no: "Bus 22", driver_name: "ZZ Driver K", injuries: "None", police_report: "no" } },
    { ...base, id: 133, report_type: "emergency", headline: "ZZ Guest fainted", order_number: null, subject_name: "ZZ Guest fainted",
      what_happened: "ZZ Guest fainted at the lot.", status: "in_progress", created_at: "2026-12-15T11:00:00-08:00", updated_at: "2026-12-15T11:00:00-08:00",
      event_date: "2026-12-15", tour_date: null, tour_short: null, agent_name: null, details: {} },
  ];
}
function seedToday() {
  const today = LA_DAY();
  return nsRow(110, { order: "CHDSUM110", guest: "ZZ Test Tom", date: today, short: "West", mid: 13, code: "PEE0Y0", name: "ZZ Grand Canyon West Rim Tour", agent: "Viator", guide: "Brandon L", driver: "Luis R", status: "resolved", created: new Date(Date.now() - 20 * 60_000).toISOString() });
}
// dor-resolved-result（preview Cv9AAc5kjDyVEynaUBSUoC，Annie 2026-12-19）：ctl {results: true} 多一批已解决的（id 119–129），
// 每种结果一份（含 Lunch 128 / 129，放在 reports 里）；ctl {resultFields: true} 再带后端以后加的 last_contact / closed_by_field / mark_note（No show）/ last_update（Complaint 等）。
const LONG_SHEET = "ZZ Guest texted us last night and said they will not join the tour today, told them non-refundable, and asked us to email the receipt to the travel agent as well because the agent needs it for the insurance claim";
function seedResults() {
  const at = "2026-12-12T09:12:00-08:00";
  // ctl {resultsToday: true}：120 / 121 / 126 的团期换成今天 ⇒ Dashboard 块（今天团期的 No show 不管状态）也列出来。
  const today = ctl.resultsToday ? { date: LA_DAY() } : {};
  const ns = (id, o, details, extra = {}) => {
    const r = nsRow(id, { date: "2026-12-12", short: "West", mid: 13, code: "PEE0Y0", name: "ZZ Grand Canyon West Rim Tour", status: "resolved", created: "2026-12-12T05:00:00-08:00", ...o });
    return { ...r, resolved_by: "ZZ Test Staff", resolved_at: at, ...extra, details: { ...r.details, ...details } };
  };
  const rows = [
    ns(120, { order: "CHDRES120", guest: "ZZ Test Sheet", ...today }, {}, { resolved_by: "No show sheet", resolved_at: "2026-12-12T04:40:00-08:00",
      what_happened: `${LONG_SHEET}\nSheet: Tour type: West · Guest: ZZ TEST / SHEET\nAdded from the No show sheet (row 3).` }),
    ns(121, { order: "CHDRES121", guest: "ZZ Test Accepted", ...today }, { decision: "accepted", new_order_number: "CHDZZNEW22" }),
    ns(122, { order: "CHDRES122", guest: "ZZ Test Declined" }, { decision: "declined" }, ctl.resultFields ? { last_contact: { guest_said: "told them non-refundable", reached: true, method: "phone", at: "2026-12-12T09:00:00-08:00", by: "ZZ Test Staff" } } : {}),
    // mark_note: null（后端有这个键、没有备注）；不开 resultFields = 没有这个键（旧后端 / 没 orders.view / partner）。
    ns(123, { order: "CHDRES123", guest: "ZZ Test NoReply" }, { decision: "no_reply" }, ctl.resultFields ? { mark_note: null } : {}),
    ns(124, { order: "CHDRES124", guest: "ZZ Test Tracking" }, { source: "tracking", tracking_cleared_at: "2026-12-12T05:41:00-08:00" },
      { what_happened: "Marked No show in Morning Tracking (Bus column).", ...(ctl.resultFields ? { mark_note: { text: "ZZ Guest called at 5:10, overslept.\nWill call back about a new date.", by: "ZZ Test Anita", at: "2026-12-12T05:12:00-08:00" } } : {}) }),
    // 125：what_happened 空、没有 mark_note ⇒ 收起卡片没有「发生了什么」那一行。
    ns(125, { order: "CHDRES125", guest: "ZZ Test Plain" }, {}, ctl.resultFields ? { what_happened: "", last_contact: { guest_said: null, reached: false, method: "text", at: "2026-12-12T08:00:00-08:00", by: "ZZ Test Staff" } } : { what_happened: "" }),
    // 司机 / 导游撤掉 No show 后自动关的（后端 closed_by_field）；旧后端没有这个键 ⇒ 兜底「Resolved by …」。
    ns(119, { order: "CHDRES119", guest: "ZZ Test Field" }, { source: "driver", reported_by: "driver" }, { resolved_by: "ZZ Driver Freddy L", ...(ctl.resultFields ? { closed_by_field: true } : {}) }),
    ns(126, { order: "CHDRES126", guest: "ZZ Test Waiting", status: "waiting_reschedule", ...today }, { decision: "accepted", new_order_number: "CHDZZNEW26" }, { resolved_by: null, resolved_at: null }),
    { id: 127, report_type: "complaint", complaint_about: "driver", headline: "ZZ Test Driver", order_number: "CHDRES127", subject_name: "ZZ Test Driver",
      what_happened: "ZZ Guest says the driver was rude.", status: "resolved", follow_up: person(9), created_by: person(9),
      created_at: "2026-12-12T08:15:00-08:00", updated_at: at, resolved_at: "2026-12-13T14:40:00-08:00", resolved_by: "ZZ Test Staff", details: {},
      ...(ctl.resultFields ? { last_update: { text: "ZZ Called guest, apologised,\n20% refund approved", at: "2026-12-13T14:30:00-08:00", by: "Jing" } } : {}) },
  ];
  const lunch = (id, sub, flags, details) => ({ ...lunchRow(id, sub, flags), status: "resolved", resolved_by: "ZZ Test Staff", resolved_at: "2026-12-17T11:02:00-08:00", details });
  rows.push(lunch(128, "ZZ Test Grand Canyon South · Bus 31", { differences: true, guide_not_confirmed: false },
    { outcome: "ZZ Restaurant charged 2 extra turkey, refund asked", outcome_by: "ZZ Test Staff", outcome_at: "2026-12-17T11:00:00-08:00" }));
  rows.push(lunch(129, "ZZ Test Grand Canyon South · Bus 32", { differences: false, guide_not_confirmed: false }, {}));
  return rows;
}
const B_KEYS = ["event_date", "order_lane", "run_date", "tour_name", "tour_date", "tour_short", "manifest_id", "agent_name", "bus_number", "tour_note"];
// 后端 924b0e5e（dor-summary-2026-12-17.md）：带不带 date_by=event、单条 GET 都按单号补空的 subject_name；
// 只给 orders.view（ctl.noOrdersView = 没有）、partner 不补、Lunch 不补（Lunch 行没有 _guest），headline 不变。
// dor-noshow-lunch（后端 a2 2026-12-22 定的形状）：ctl.nsLunch 选一种（yes / default / check / changed / mix / none / missing / old），
// 订单 CHDNS0001 的 lunch_by_day 跟着变；ctl.listLunch = 后端 B1 已上 ⇒ No show 列表项 / 单条 GET 带 lunch（missing ⇒ null）。
const NS_LUNCH = {
  yes: { has_lunch: true, turkey: 1, veggie: 1, beef: 0, defaulted: false, changed: false, check: false, restaurant: "ZZ Test Diner" },
  default: { has_lunch: true, turkey: 2, veggie: 0, beef: 0, defaulted: true, changed: false, check: false, restaurant: "ZZ Test Diner" },
  check: { has_lunch: true, turkey: 1, veggie: 0, beef: 0, defaulted: false, changed: false, check: true, restaurant: "ZZ Test Diner" },
  changed: { has_lunch: true, turkey: 1, veggie: 0, beef: 1, defaulted: false, changed: true, check: false, restaurant: "ZZ Test Diner" },
  mix: { has_lunch: true, turkey: 2, veggie: 2, beef: 1, defaulted: false, changed: false, check: false, restaurant: null },
  none: { has_lunch: false, turkey: 0, veggie: 0, beef: 0, defaulted: false, changed: false, check: false, restaurant: null },
  old: { has_lunch: true, turkey: 1, veggie: 1, beef: 0, defaulted: false, changed: false, check: false, restaurant: "ZZ Test Diner" },
};
function nsLunchOf(r) {
  if (!ctl.nsLunch || r.order_number !== "CHDNS0001") return null;
  return NS_LUNCH[ctl.nsLunch] || null;
}
function lunchByDay() {
  const other = { tour_date: "2026-11-27", product: "HD01", bus_label: "B", has_lunch: true, turkey: 5, veggie: 5, beef: 5, defaulted: false, check: false, changed: false, text: "5 Turkey, 5 Veggie, 5 Roast Beef", restaurant: "ZZ Other Day Diner" };
  const l = NS_LUNCH[ctl.nsLunch];
  if (!l) return [other];
  const text = [[l.turkey, "Turkey"], [l.veggie, "Veggie"], [l.beef, "Roast Beef"]].filter(([n]) => n).map(([n, k]) => n + " " + k).join(", ");
  const day = { tour_date: "2026-11-26", product: "GCW01", bus_label: "A", text, ...l };
  if (ctl.nsLunch === "old") { delete day.turkey; delete day.veggie; delete day.beef; delete day.defaulted; delete day.check; delete day.changed; }
  return [day, other];
}
function fillName(r) {
  if (ctl.listLunch && r.report_type === "no_show") r = { ...r, lunch: nsLunchOf(r) };
  if (!("_guest" in r)) return r;
  const { _guest, ...o } = r;
  return !ctl.partner && !ctl.noOrdersView && !o.subject_name && _guest ? { ...o, subject_name: _guest } : o;
}
function outItem(r) {
  r = fillName(r);
  if (ctl.b6 === false) { const o = { ...r }; B_KEYS.forEach((k) => delete o[k]); return o; }
  if (r.report_type === "lunch" && !ctl.b4) { const o = { ...r }; B_KEYS.forEach((k) => delete o[k]); return o; }
  return r;
}
function eventDay(r) {
  if (r.report_type === "no_show") return r.details?.tour_date || LA_DAY(new Date(r.created_at));
  if (r.report_type === "lunch") return r.tour_date || null;
  if (r.report_type === "accident" && r.details?.occurred_at) return LA_DAY(new Date(r.details.occurred_at));
  return LA_DAY(new Date(r.created_at));
}
let updates = seedUpdates();
let nextUpdateId = 3;
let reports = seed();
let nextId = 5;
const tokens = new Map();

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}
function raw(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}
function counts(items) {
  const c = { complaint: 0, accident: 0, emergency: 0, no_show: 0, total: items.length };
  items.forEach((r) => { if (r.report_type in c) c[r.report_type] += 1; });
  return c;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") {
    const body = JSON.parse((await raw(req)) || "{}");
    if (body.reset) Object.assign(ctl, { nsLunch: undefined, listLunch: false, resolve422: false, results: false, resultFields: false, resultsToday: false, summary: false, b4: false, b6: undefined, b7: false, departures: undefined, todayNs: false, notes: false, shift: false, lunchNoDate: false, mixed: false, snapshot: false });
    if (body.reset) { receipts = seedReceipts(); rcLog = []; nextReceiptId = 2; reports = seed(); nextId = 5; updates = seedUpdates(); nextUpdateId = 3; tokens.clear(); log.length = 0; contacts = []; nextContactId = 1; }
    if (body.ns) { reports = reports.filter((r) => r.id !== 5).concat(seedNoShow()); nextId = Math.max(nextId, 6); }
    // G452：ctl {field: true} ⇒ No show 5 是司机现场标的（source driver、Reported by Driver），History 多 field_cleared / field_reopened /
    // tracking_cleared（后端这几种 changes 为空）。
    if ("field" in body) { const r5 = reports.find((r) => r.id === 5); if (r5) Object.assign(r5.details, body.field ? { source: "driver", reported_by: "driver" } : { source: "tracking", reported_by: "office" }); }
    Object.assign(ctl, body, { reset: undefined });
    if ("mixed" in body || "summary" in body || "todayNs" in body || "notes" in body || "results" in body || "resultFields" in body || "resultsToday" in body || body.reset) reports = reports.filter((r) => r.id < 100).concat(ctl.summary ? seedSummary() : [], ctl.todayNs ? [seedToday()] : [], ctl.results ? seedResults() : [], ctl.mixed ? seedMixed() : []);
    if ("lunch" in body || "lunchAll" in body || "lunchNoDate" in body || body.reset) lunchReports = ctl.lunch ? [seedLunch(), ...(ctl.lunchAll ? seedLunchMore() : []), ...(ctl.lunchNoDate ? [lunchNoDate()] : [])] : [];
    return send(res, 200, ctl);
  }
  if (p === "/auth/login") { res.setHeader("Content-Type", "text/html"); return res.end("LOGIN"); }
  const entry = { method: req.method, path: p, query: url.search };
  log.push(entry);

  if (ctl.tick && p === "/api/me/permissions")
    return send(res, 200, { is_superadmin: false, permissions: ctl.tick.codes.map((code) => ({ code, module: code.split(".")[0], wired: true })), default_home: "/dashboard" });
  // 只看勾（2026-11-01）：没设 tick 时按角色标准回（partner 不在这里回，照旧 404 = 什么都不给）。
  if (p === "/api/me/permissions" && !ctl.partner)
    return send(res, 200, permsBody(ctl.superadmin ? "superadmin" : ctl.supervisor ? "supervisor" : "staff"));
  if (p === "/api/me")
    return send(res, 200, { id: 8, username: "lizzie", display_name: "Lizzie", initials: "L", role: ctl.partner ? "partner" : ctl.supervisor ? "supervisor" : "staff", is_admin: ctl.superadmin, is_superadmin: ctl.superadmin, is_supervisor: ctl.supervisor });

  if (p === "/api/settings/dashboard-widgets") {
    if (ctl.widgets404) return send(res, 404, { detail: "Not Found" });
    if (req.method === "PUT") {
      const body = JSON.parse(await raw(req));
      entry.body = body;
      if (!ctl.superadmin) return send(res, 403, { detail: "Super Admin access required." });
      if (ctl.putFail) return send(res, 500, { detail: "mock save failed" });
      // 三档：存请求里的那一档（staff / admin / super_admin_only）。
      ctl.visible = body.widgets?.daily_operation_report ?? ctl.visible;
    }
    // 后端：Super Admin 永远 visible_to_me=true；其他人看开关。
    // ctl.visible：true = staff、false = super_admin_only，或者 PUT 存下的那一档。
    const dorVis = ctl.visible === true ? "staff" : ctl.visible === false ? "super_admin_only" : ctl.visible;
    return send(res, 200, { readable: true, widgets: [{ key: "daily_operation_report", label: "Daily Operation Report", visibility: dorVis, default: "super_admin_only", visible_to_me: dorVis === "staff" || ctl.superadmin },
      // 统计行（本批新板块，默认只 Super Admin）：这套检查要看里面的 Open reports，当作已放给员工。
      { key: "dashboard_stats", label: "Today at a glance", visibility: "staff", default: "super_admin_only", visible_to_me: true },
      // No show Order story（Annie 2026-12-15「新块取代旧的 Evidence，动手」）：跟订单生命周期开关走。ctl.story = 这个人看得到生命周期
      // （不设 ⇒ 看不到 ⇒ 照旧出 Evidence，以前的检查不变）。
      { key: "order_lifecycle", label: "Order lookup · Order lifecycle", visibility: ctl.story ? "staff" : "super_admin_only", default: "super_admin_only", visible_to_me: !!ctl.story },
      // 全部按照勾选：ctl.tick = { switchOn, codes } 时回员工权限总开关。
      ...(ctl.tick ? [{ key: "staff_permissions", label: "Staff permissions (ops gating)", visibility: ctl.tick.switchOn ? "staff" : "super_admin_only", default: "super_admin_only", visible_to_me: !!ctl.tick.switchOn }] : [])] });
  }

  if (p.startsWith("/api/operation-reports")) {
    if (ctl.reports403) return send(res, 403, { detail: "This section is not available yet." });
    if (p === "/api/operation-reports/assignees") return send(res, 200, { users: PEOPLE });
    // G361：No show 带出（后端契约 §4）。
    if (p === "/api/operation-reports/no-show/prefill") {
      const o = (url.searchParams.get("order_number") || "").toUpperCase();
      const days = PREFILL[o] || [];
      return send(res, 200, { order_number: o, found: days.length > 0, days });
    }
    // G361 N6：这单以前的记录。ctl.noOrdersView = 没有 orders.view ⇒ 不带 staff_notes / no_show_marks。
    if (p === "/api/operation-reports/order-context") {
      const o = (url.searchParams.get("order_number") || "").toUpperCase();
      const mine = reports.filter((r) => r.order_number === o || r.details?.new_order_number === o).sort((a, b) => b.id - a.id)
        .map((r) => ({ ...r, updates: updates.filter((u) => u.report_id === r.id), rescheduled_into_this_order: r.order_number !== o }));
      const out = { order_number: o, reports: mine };
      if (!ctl.noOrdersView && o === "CHDNS0001") {
        out.staff_notes = [{ id: 31, order_number: o, product_code: "GCW01", body: "ZZ Guest asked to change pickup to Circus Circus. The phone line gave Resorts World before, please double check with the guest.", source: "tracking", author: { username: "lizzie", display_name: "Lizzie" }, created_at: "2026-11-25T15:00:00-08:00" }];
        out.no_show_marks = [{ tour_date: "2026-11-26", col: "bus", source: "field", by: "ZZ Test Driver", at: "2026-11-26T07:40:00-08:00" }];
      } else if (!ctl.noOrdersView) { out.staff_notes = []; out.no_show_marks = []; }
      return send(res, 200, out);
    }
    const mc = p.match(/^\/api\/operation-reports\/(\d+)\/contacts$/);
    if (mc && req.method === "POST") {
      const body = JSON.parse((await raw(req)) || "{}");
      entry.body = body;
      if (ctl.partner) return send(res, 403, { detail: "Partners can read reports but cannot add contacts." });
      const r = reports.find((x) => x.id === Number(mc[1]));
      if (!r || r.report_type !== "no_show") return send(res, 400, { detail: "Contact attempts are only for No show reports." });
      const missing = ["method", "contacted_at", "reached"].filter((k) => body[k] === undefined || body[k] === "");
      if (body.reached && !body.guest_said) missing.push("guest_said");
      if (missing.length) return send(res, 400, { detail: "Please fill in: " + missing.join(", "), missing });
      const LBL = { phone: "Phone", text: "Text", whatsapp: "WhatsApp", email: "Email", in_person: "In person" };
      const c = { id: nextContactId++, report_id: r.id, method: body.method, method_label: LBL[body.method], contacted_at: body.contacted_at, reached: body.reached,
        guest_said: body.guest_said || null, created_at: "2026-11-26T10:41:00-08:00", created_by: { username: "lizzie", display_name: "Lizzie" } };
      contacts.push(c);
      return send(res, 201, { contact: c });
    }
    // DOR Lunch receipts（routers/operation_reports.py:137-177）：POST multipart file ⇒ 201 {receipt}；partner 403；GET 图片。
    const mr = p.match(/^\/api\/operation-reports\/(\d+)\/receipts(?:\/(\d+))?$/);
    if (mr && req.method === "POST" && !mr[2]) {
      const body = await raw(req);
      const fn = (/filename="([^"]*)"/.exec(body) || [])[1] || "";
      entry.file_name = fn;
      entry.multipart = /name="file"/.test(body);
      if (ctl.partner) return send(res, 403, { detail: "Partners can read reports but cannot add receipts." });
      const r = lunchReports.find((x) => x.id === Number(mr[1]));
      if (!r) return send(res, 400, { detail: "Receipts can only be added to Lunch reports." });
      if (ctl.receiptFail) return send(res, 400, { detail: "That file is not a picture we can read. Use JPG, PNG or WebP." });
      if (ctl.receipt2 && receipts.some((x) => x.report_id === r.id && x.file_name === fn)) return send(res, 409, { detail: "This receipt is already added." });
      if (ctl.receipt2 && ctl.readDelay) await new Promise((ok) => setTimeout(ok, ctl.readDelay));
      const read = ctl.readFail ? null : C3(0, 0, 1);
      const rc = { id: nextReceiptId++, report_id: r.id, file_name: fn, content_type: "image/jpeg", size: 1000, uploaded_by: "Lizzie", by_guide: false, uploaded_at: "2026-12-16T16:58:00-08:00",
        read_totals: read, read_error: read ? "" : READ_ERROR, read_at: "2026-12-16T16:58:00-08:00", totals: read, edited: false, edited_by: null, edited_at: null };
      receipts.push(rc);
      if (ctl.receipt2) rcLog.push({ report_id: r.id, at: "2026-12-16T16:58:00-08:00", by: "Lizzie", action: "add_receipt", changes: [] }, { report_id: r.id, at: "2026-12-16T16:58:00-08:00", by: "Lizzie", action: "receipt_read", changes: [] });
      return send(res, 201, { receipt: pubReceipt(rc) });
    }
    // 第二步：重读 / 改份数。
    const mx = p.match(/^\/api\/operation-reports\/(\d+)\/receipts\/(\d+)\/(read|totals)$/);
    if (mx) {
      const rc = receipts.find((x) => x.report_id === Number(mx[1]) && x.id === Number(mx[2]));
      if (!ctl.receipt2) return send(res, 404, { detail: "Not Found" });
      if (ctl.partner) return send(res, 403, { detail: "Partners cannot change receipts." });
      if (!rc) return send(res, 404, { detail: "That receipt does not exist." });
      if (mx[3] === "read" && req.method === "POST") {
        if (ctl.readDelay) await new Promise((ok) => setTimeout(ok, ctl.readDelay));
        const read = ctl.readFail ? null : C3(0, 0, 1);
        // reread_receipt：读出来的只放 read_totals，staff 改过的份数不动（totals = 改过的优先，否则读到的）
        Object.assign(rc, { read_totals: read, read_error: read ? "" : READ_ERROR, read_at: "2026-12-16T17:05:00-08:00" });
        if (!rc.edited) rc.totals = read;
        rcLog.push({ report_id: rc.report_id, at: "2026-12-16T17:05:00-08:00", by: "ZZ Test Annie", action: "receipt_read", changes: [] });
        return send(res, 200, { receipt: pubReceipt(rc) });
      }
      if (mx[3] === "totals" && req.method === "PUT") {
        const body = JSON.parse((await raw(req)) || "{}");
        entry.body = body;
        if (ctl.totalsFail) return send(res, 400, { detail: "mock: the counts could not be saved." });
        // clean_counts 原文：三个都要给，0–999 整数
        const LBL = { turkey: "Turkey", veggie: "Veggie", beef: "Roast Beef" };
        const bad = ["turkey", "veggie", "beef"].filter((k) => typeof body[k] === "boolean" || !Number.isInteger(body[k]) || body[k] < 0 || body[k] > 999);
        if (bad.length) return send(res, 400, { detail: `${LBL[bad[0]]} must be a whole number from 0 to 999.` });
        const next = C3(body.turkey, body.veggie, body.beef);
        if (rc.totals && JSON.stringify(rc.totals) === JSON.stringify(next)) return send(res, 200, { receipt: pubReceipt(rc) });   // 值没变 ⇒ 不写、不记
        Object.assign(rc, { totals: next, edited: true, edited_by: "ZZ Test Annie", edited_at: "2026-12-16T17:03:00-08:00" });
        rcLog.push({ report_id: rc.report_id, at: "2026-12-16T17:03:00-08:00", by: "ZZ Test Annie", action: "receipt_totals", changes: [] });
        return send(res, 200, { receipt: pubReceipt(rc) });
      }
      return send(res, 405, { detail: "Method Not Allowed" });
    }
    if (mr && req.method === "GET" && mr[2]) {
      if (ctl.partner) return send(res, 403, { detail: "Partners cannot view receipts." });
      res.statusCode = 200;
      res.setHeader("Content-Type", "image/png");
      return res.end(PNG);
    }
    let m = p.match(/^\/api\/operation-reports\/(\d+)$/);
    if (m && req.method === "GET") {
      const r = reports.find((x) => x.id === Number(m[1])) || lunchReports.find((x) => x.id === Number(m[1]));
      if (!r) return send(res, 404, { detail: "That report does not exist." });
      const mine = updates.filter((u) => u.report_id === r.id);
      // 加过 Updates 的，修改记录里多一条 add_update（changes 为空，前端不显示）。
      const added = mine.map((u) => ({ at: u.created_at, by: u.created_by.display_name, action: "add_update", changes: [] }));
      const extras = r.report_type === "lunch" ? { lunch: lunchDetail(r.id), receipts: ctl.partner ? [] : receipts.filter((x) => x.report_id === r.id).map(pubReceipt) } : r.report_type !== "no_show" ? {} : (() => {
        const no = r.details.new_order_number;
        const resched = no ? { order_number: no, found: no === "CHDNS0009", tour_date: no === "CHDNS0009" ? "2026-11-29" : null, status: no === "CHDNS0009" ? "Confirmed" : "", live: no === "CHDNS0009", boarded: !!ctl.nsBoarded } : null;
        return { contacts: contacts.filter((c) => c.report_id === r.id), rescheduled: resched, ready_to_close: r.status === "waiting_reschedule" && !!resched && resched.boarded && resched.live };
      })();
      return send(res, 200, { report: fillName(r), history: [{ at: r.created_at, by: "Annie", action: "create", changes: [] }, ...(r.status !== "open" ? [{ at: r.updated_at, by: "Annie", action: "update", changes: [{ field: "status", from: "open", to: r.status }] }] : []), ...added, ...(r.report_type === "lunch" ? [{ at: "2026-12-15T17:04:00-08:00", by: "ZZ Test Kevin", action: "lunch_submit", changes: [] }, { at: "2026-12-16T11:20:00-08:00", by: "ZZ Test Guide Maria", action: "lunch_confirm", changes: [] }, { at: "2026-12-16T12:05:00-08:00", by: "ZZ Test Guide Maria", action: "add_receipt", changes: [] }, ...rcLog.filter((h) => h.report_id === r.id).map(({ report_id, ...h }) => (ctl.partner ? { ...h, changes: h.changes.filter((c) => c.field !== "details") } : h))] : []), ...(ctl.field && r.id === 5 ? [{ at: "2026-11-26T07:50:00-08:00", by: "ZZ Driver Freddy L", action: "field_cleared", changes: [] }, { at: "2026-11-26T07:55:00-08:00", by: "ZZ Driver Freddy L", action: "field_reopened", changes: [] }, { at: "2026-11-26T08:10:00-08:00", by: "Lizzie", action: "tracking_cleared", changes: [] }] : [])], ...(ctl.noUpdates ? {} : { updates: mine }), ...extras });
    }
    const mu = p.match(/^\/api\/operation-reports\/(\d+)\/updates$/);
    if (mu && req.method === "POST") {
      const body = JSON.parse((await raw(req)) || "{}");
      entry.body = body;
      if (ctl.partner) return send(res, 403, { detail: "Partners can read reports but cannot add updates." });
      const r = reports.find((x) => x.id === Number(mu[1]));
      if (!r) return send(res, 404, { detail: "That report does not exist." });
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) return send(res, 400, { detail: "Write the update before saving.", missing: ["text"] });
      if (text.length > 2000) return send(res, 400, { detail: `The update is ${text.length} characters - the limit is 2000.` });
      const u = { id: nextUpdateId++, report_id: r.id, text, created_at: "2026-10-24T12:45:00-07:00", created_by: person(8) };
      updates.push(u);
      return send(res, 201, { update: u });
    }
    if (m && req.method === "PATCH") {
      const body = JSON.parse(await raw(req));
      entry.body = body;
      const r = reports.find((x) => x.id === Number(m[1])) || lunchReports.find((x) => x.id === Number(m[1]));
      if (!r) return send(res, 404, { detail: "That report does not exist." });
      // G361 契约 §3：No show 的 details 整份替换 staff 那部分（系统键保留）；决定的必填照后端。
      if (r.report_type === "no_show" && body.details) {
        const SERVER = ["source", "farm_out", "follow_up_task_id", "follow_up_task_for", "tracking_cleared_at", "ready_to_close_at"];
        if (SERVER.some((k) => k in body.details)) return send(res, 400, { detail: "Unknown or read-only details key." });
        const d = body.details;
        const fu = "follow_up_user_id" in body ? body.follow_up_user_id : r.follow_up?.id;
        if ((d.decision === "declined" || d.decision === "no_reply") && (!fu || !d.follow_up_due)) {
          const missing = [...(!fu ? ["follow_up_user_id"] : []), ...(!d.follow_up_due ? ["follow_up_due"] : [])];
          return send(res, 400, { detail: "Please fill in: " + missing.join(", "), missing });
        }
        if (d.decision === "accepted" && !d.new_order_number) return send(res, 400, { detail: "Please fill in: new_order_number", missing: ["new_order_number"] });
        const kept = Object.fromEntries(Object.entries(r.details).filter(([k]) => SERVER.includes(k)));
        r.details = { ...kept, ...d };
        if (d.decision === "accepted") r.status = "waiting_reschedule";
        else if (d.decision && (r.status === "open" || r.status === "waiting_reschedule")) r.status = "in_progress";
      }
      // 第二步：Lunch 的 details 只收 outcome（后端填 outcome_by / outcome_at）；要写 Outcome 的没写 ⇒ 拒 Resolved。
      if (r.report_type === "lunch" && ctl.receipt2) {
        if (body.details) {
          // validate_update：details 只能是 {outcome}；空字符串 = 清掉（后端允许）
          const keys = Object.keys(body.details);
          if (keys.length !== 1 || keys[0] !== "outcome") return send(res, 400, { detail: "On a Lunch report only details.outcome can be changed." });
          const text = typeof body.details.outcome === "string" ? body.details.outcome.trim() : "";
          if (text !== (r.outcome || "")) {
            rcLog.push({ report_id: r.id, at: "2026-12-16T17:10:00-08:00", by: "ZZ Test Annie", action: "update", changes: [{ field: "details", from: { outcome: r.outcome || "", outcome_by: r.outcome_by || "" }, to: { outcome: text, outcome_by: text ? "ZZ Test Annie" : "" } }] });
            Object.assign(r, text ? { outcome: text, outcome_by: "ZZ Test Annie", outcome_at: "2026-12-16T17:10:00-08:00" } : { outcome: "", outcome_by: "", outcome_at: null });
          }
        }
        if (body.status === "resolved" && lunchDetail(r.id)?.guide_receipt_differ && !r.outcome) return send(res, 400, { detail: NO_OUTCOME });
      }
      // dor-noshow-lunch：No show 转成 resolved 那一刻要有 decision（后端 a2 原话 422）；ctl.resolve422 = 前端放行了但后端还是拒（看原话红字）。
      if (r.report_type === "no_show" && body.status === "resolved" && r.status !== "resolved" && (!["accepted", "declined", "no_reply"].includes(r.details.decision) || ctl.resolve422))
        return send(res, 422, { detail: "Pick the guest decision (Accepted reschedule, Declined or No reply) before resolving.", missing: ["decision"] });
      if (body.status) { r.status = body.status; r.resolved_at = body.status === "resolved" ? "2026-10-24T12:00:00-07:00" : null; }
      if ("follow_up_user_id" in body) r.follow_up = person(body.follow_up_user_id);
      // 每次改都换（同后端）：前端靠 updated_at 变了才重拉详情。No show 才用跳动的，旧套照旧固定值。
      r.updated_at = r.report_type === "no_show" || (r.report_type === "lunch" && ctl.receipt2) ? new Date().toISOString() : "2026-10-24T12:00:00-07:00";
      return send(res, 200, { report: r });
    }
    if (p === "/api/operation-reports" && req.method === "GET") {
      const q = url.searchParams;
      const ALL = ["open", "in_progress", "waiting_reschedule", "resolved"];
      const statuses = q.get("status") === "all" ? ALL : (q.get("status") || "open,in_progress,waiting_reschedule").split(",");
      // 同后端 operation_reports.py:392-446：type 逗号分隔，只认 TYPES（ctl.lunch = Lunch 已上线，多认 lunch），不认识 ⇒ 400；
      // counts 按「状态 + 其他筛选、不含类型筛选」算，列表 / total 才按类型筛。
      const TYPES = ["complaint", "accident", "emergency", "no_show", ...(ctl.lunch ? ["lunch"] : [])];
      const types = q.get("type") ? q.get("type").split(",") : [];
      if (types.some((t) => !TYPES.includes(t))) return send(res, 400, { detail: `type must be one or more of: ${TYPES.join(", ")}.` });
      let items = reports.filter((r) => statuses.includes(r.status));
      if (ctl.lunch) items = items.concat(lunchReports.filter((r) => statuses.includes(r.status)));
      if (q.get("q")) items = items.filter((r) => (r.what_happened + (r.order_number || "")).toLowerCase().includes(q.get("q").toLowerCase()));
      if (q.get("follow_up_user_id") === "none") items = items.filter((r) => !r.follow_up);
      // B1：date_by=event 时 from / to 按事件日期；不带 date_by 的 from / to 照旧不筛（旧套不受影响）。
      if (q.get("date_by") === "event") {
        if (q.get("from")) items = items.filter((r) => (eventDay(r) || "") >= q.get("from"));
        if (q.get("to")) items = items.filter((r) => (eventDay(r) || "") <= q.get("to"));
      }
      const c = counts(items);
      if (ctl.lunch) c.lunch = items.filter((r) => r.report_type === "lunch").length;
      const extra = {};
      if (ctl.b7) {
        let un = reports.filter((r) => ALL.slice(0, 3).includes(r.status));
        if (ctl.lunch) un = un.concat(lunchReports.filter((r) => ALL.slice(0, 3).includes(r.status)));
        if (q.get("follow_up_user_id") === "none") un = un.filter((r) => !r.follow_up);
        if (q.get("q")) un = un.filter((r) => (r.what_happened + (r.order_number || "")).toLowerCase().includes(q.get("q").toLowerCase()));
        extra.counts_unresolved = counts(un);
        if (ctl.lunch) extra.counts_unresolved.lunch = un.filter((r) => r.report_type === "lunch").length;
      }
      if (ctl.departures === null) extra.today_departures = null; // 后端读不到
      else if (Array.isArray(ctl.departures)) extra.today_departures = Object.fromEntries(ctl.departures.map((m, i) => [String(40 + i), m === null ? null : new Date(Date.now() + m * 60_000).toISOString()]));
      if (types.length) items = items.filter((r) => types.includes(r.report_type));
      items = [...items].sort((a, b) => b.id - a.id);
      const total = items.length;
      // 总表翻页（B2）：带 offset 时照 limit / offset 切。
      const limit = Number(q.get("limit")) || 50, offset = Number(q.get("offset")) || 0;
      // ctl.shift：翻页期间进来一条新报告，后面的往下挤一格 ⇒ 第二页起会重复上一页最后一条（b3 非阻断 ①）。
      const from = ctl.shift && offset > 0 ? offset - 1 : offset;
      if (q.has("offset") || ctl.page) items = items.slice(from, from + Math.min(limit, ctl.page || 200));
      return send(res, 200, { items: items.map((r) => outItem(r)), counts: c, ...extra, total, limit, offset });
    }
    if (p === "/api/operation-reports" && req.method === "POST") {
      const body = JSON.parse(await raw(req));
      entry.body = body;
      // 手工建 Lunch ⇒ 400（operation_reports.py:189-190 NO_MANUAL）。
      if (body.report_type === "lunch") return send(res, 400, { detail: "Lunch reports are made by Submit lunch on the Bus Manifest." });
      if (body.report_type === "no_show") {
        const missing = [...(!body.order_number ? ["order_number"] : []), ...(!body.details?.tour_date ? ["tour_date"] : [])];
        if (missing.length) return send(res, 400, { detail: "Please fill in: " + missing.join(", "), missing });
        const open = reports.find((r) => r.report_type === "no_show" && r.status !== "resolved" && r.order_number === body.order_number && r.details?.tour_date === body.details.tour_date);
        if (open) return send(res, 409, { detail: "There is already an open No show report for this order and tour date.", existing_id: open.id });
        const r = { id: nextId++, report_type: "no_show", complaint_about: null, headline: body.subject_name || body.order_number, order_number: body.order_number,
          subject_name: body.subject_name, what_happened: body.what_happened || "", status: "open", follow_up: person(body.follow_up_user_id), created_by: person(8),
          created_at: "2026-11-26T12:30:00-08:00", updated_at: "2026-11-26T12:30:00-08:00", resolved_at: null, resolved_by: null,
          details: { ...body.details, source: "manual", ...(PREFILL[body.order_number]?.[0]?.farm_out ? { farm_out: true } : {}) } };
        reports.push(r);
        return send(res, 201, { report: r, duplicate: false, notification: { in_app: 3, email: 0, used_fallback: false } });
      }
      if (!body.what_happened) return send(res, 400, { detail: "Please fill in: what_happened", missing: ["what_happened"] });
      const key = `${body.client_token}`;
      // 后端最终形状（5faa891e）：{report, duplicate, notification}；duplicate:true 时 notification 是 null；
      // 开关关着多 skipped:"switch_off"，通知出错 skipped:"error"。
      const notification = ctl.notifyError ? { in_app: 0, email: 0, used_fallback: false, skipped: "error" } : ctl.notifyOff ? { in_app: 0, email: 0, used_fallback: false, skipped: "switch_off" } : { in_app: 2, email: 3, used_fallback: true };
      // 置顶 109 W4 第二段（后端 f30d895a）：按人算的 sent / failed / no_contact；ctl.notifyFailed = 部门邮箱发不出；ctl.notifyAllFailed = 谁都没通知到；ctl.notifyLegacy = 旧后端。
      const RES = { name: "reservations@nationalparkexpress.com", error: "Email could not be sent" };
      if (!ctl.notifyLegacy) Object.assign(notification, notification.skipped ? { sent: [], failed: [], no_contact: [] } : ctl.notifyAllFailed ? { sent: [], failed: [{ name: "Sup", error: "In-app notice could not be written; email could not be sent" }, RES], no_contact: [] } : { sent: ["Staff Two", "Sup", ...(ctl.notifyFailed ? [] : [RES.name])], failed: ctl.notifyFailed ? [RES] : [], no_contact: [] });
      if (tokens.has(key)) return send(res, 200, { report: tokens.get(key), notification: null, duplicate: true });
      const r = {
        id: nextId++, report_type: body.report_type, complaint_about: body.complaint_about,
        headline: body.subject_name || body.details?.vehicle_no || TYPE_NAME[body.report_type], order_number: body.order_number, subject_name: body.subject_name,
        what_happened: body.what_happened, status: "open", follow_up: person(body.follow_up_user_id), created_by: person(8),
        created_at: "2026-10-24T12:30:00-07:00", updated_at: "2026-10-24T12:30:00-07:00", resolved_at: null, resolved_by: null, details: body.details || {},
      };
      reports.push(r);
      tokens.set(key, r);
      return send(res, 201, { report: r, duplicate: false, notification });
    }
  }
  // G361 Evidence：订单页现成接口（只给 Evidence 用到的键）；Phone AI 按号码搜（只 Super Admin）。
  if (p.startsWith("/api/operations/orders/") && req.method === "GET") {
    const o = decodeURIComponent(p.split("/").pop());
    if (o !== "CHDNS0001") return send(res, 404, { detail: "Order not found." });
    // Order story：ctl.order403 ⇒ 能看 DOR 但没有订单详情权限。
    if (ctl.order403) return send(res, 403, { detail: "You don't have permission to view orders." });
    return send(res, 200, {
      order_number: o, status: "Confirmed", source: "rezdy", booking_type: "", editable: true,
      guest: { name: "ZZ Test Guest", email: "azhou@nationalparkexpress.com", phone: "+1 702 555 0101", pax: 2 },
      product: { code: "GCW01", name: "Grand Canyon West Rim Day Tour", tour_date: "11/26/2026" },
      confirmations: [
        { module: "tour_confirmation", tour_date: "2026-11-26", status: "unanswered", submitted_at: null, send_state: "sent", sent_at: "2026-11-24T15:10:00-08:00", email_status: "delivered", sms_status: "delivered" },
        { module: "morning_pickup", tour_date: "2026-11-26", status: "unanswered", submitted_at: null, send_state: "sent", sent_at: "2026-11-25T18:00:00-08:00", email_status: null, sms_status: "failed" },
      ],
      rezdy_changes: [{ at: "2026-11-25T10:00:00-08:00", source: "rezdy_push", by: "", changes: [{ field: "Pickup", before: "Resorts World", after: "Circus Circus" }] }],
      day_of_tour: [{ tour_date: "2026-11-26", leg: "", product_code: "GCW01", relay_mark: null, relay_original: null,
        bus_mark: { value: "no_show", label: "No show", by: "ZZ Test Driver", role: "guide", vehicle: "Bus 1328", at: "2026-11-26T07:40:00-08:00" }, bus_original: null }],
      staff_notes: [{ id: 31 }, { id: 32 }],
      ...(ctl.nsLunch ? { lunch_by_day: lunchByDay() } : {}),
      // Order story 用到的键（订单详情接口本来就有）：Booked / Received、对话（含早班，后端给 line）。
      order_detail: { dateCreated: "2026-11-20T09:15:00-08:00" },
      activity_log: [{ id: 901, event_type: "booking_created", detail: "Booking created", actor: "Rezdy", actor_type: "system", created_at: "11/20/2026 9:16 AM" }],
      booking_notes: [
        { id: 71, author: "ZZ Test Staff", direction: "sms_out", body: "Your tour on Nov 26: pickup 6:30 AM at Circus Circus.", sms_status: "delivered", email_status: "", created_at: "11/24/2026 3:10 PM", channel: "sms", line: "tour" },
        { id: 72, author: "ZZ Test Staff", direction: "staff_note", body: "Called the hotel desk.", sms_status: "", email_status: "", created_at: "11/25/2026 9:00 AM", channel: null, line: "tour" },
        { id: 73, author: "", direction: "email_in", body: "Old email without a line.", sms_status: "", email_status: "", created_at: "11/25/2026 10:00 AM", channel: null },
        { id: 74, author: "ZZ Test Driver", direction: "sms_out", body: "Your driver is at Circus Circus now.", sms_status: "delivered", email_status: "", created_at: "11/26/2026 6:35 AM", channel: "sms", line: "morning" },
        { id: 75, author: "", direction: "sms_in", body: "Coming down", sms_status: "", email_status: "", created_at: "11/26/2026 6:41 AM", channel: "sms", line: "morning" },
        // G452：后端 line 取 tour / tickets / morning / null。
        { id: 76, author: "ZZ Test Staff", direction: "email_out", body: "Your Hoover Dam tickets are attached.", sms_status: "", email_status: "sent", created_at: "11/26/2026 7:30 AM", channel: null, line: "tickets" },
      ],
    });
  }
  // G477 v1.3：Lunch 总表改从 lunch-range 取（详细检查在 dorlunch 套）；这里只回空表。
  // G477 v1.4：明天的车从 lunch-day 来；这里回空。
  if (p === "/api/operation-reports/lunch-day") return send(res, 200, { date: url.searchParams.get("date"), start_date: "2026-12-17", before_start: false, can_confirm: true, can_upload: false, buses: [] });
  if (p === "/api/operation-reports/lunch-range") return send(res, 200, { from: "2026-12-17", to: "2026-12-25", start_date: "2026-12-17", limit: 20, offset: 0, total: 0, can_confirm: true, can_upload: true, groups: [], counts: { unresolved: 0, tours: [] } });
  if (p === "/api/voice/call-log/search" && req.method === "POST") {
    entry.body = JSON.parse((await raw(req)) || "{}");
    if (!ctl.superadmin) return send(res, 403, { detail: "Super Admin only." });
    return send(res, 200, { count: 1, calls: [] });
  }
  send(res, 404, { detail: "mock: not found" });
}).listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("dor mock on", process.env.MOCK_PORT || 8799));

const TYPE_NAME = { complaint: "Complaint", accident: "Accident", emergency: "Emergency", no_show: "No show" };
