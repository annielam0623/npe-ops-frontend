// 模拟后端：G477 DOR → Lunch 总表 + Staff meals（preview v1.3；v1.4 两块单独：后端 9d594e93，staff_block / guide_block、明天的车 lunch-day；后端 main 4791f84f / ce83925c，
// docs/interfaces/G477_v12_lunch_api.md + G477_v13_lunch_staff_api.md；形状照 app/services/lunch_day.py _bus_out / range_list、
// lunch_reports.py staff_fields / clean_staff / guide_vs_receipt / extras）。只连本机，不连真实后端。
// 控制：POST /__ctl {reset, partner, staff (没有 report.edit), many (多 25 组过去的日子，看 Show more), confirmFail (400 原话), detail400, detailNs, history, dayFail}；GET /__log。
const http = require("http");
const { permsBody } = require("./role-standard");

const LA = (d) => d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const TODAY = LA(new Date());
const dayAgo = (n) => { const d = new Date(`${TODAY}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const TOMORROW = dayAgo(-1);
const START = "2026-12-17";
const KEYS = ["turkey", "veggie", "beef"];
const T = (pax, turkey, veggie, beef) => ({ pax, turkey, veggie, beef });

const ctl = {};
const log = [];
let buses, nextReport, receipts;

function staffTotals(people) {
  const ps = people || [];
  const c = { count: ps.length, turkey: 0, veggie: 0, beef: 0 };
  ps.forEach((p) => { if (KEYS.includes(p.meal)) c[p.meal] += 1; });
  return { ...c, unpicked: c.count - c.turkey - c.veggie - c.beef };
}
// v1.4：员工餐取 staff 那一块（没存 ⇒ 默认员工、meal 空）；客人份数取导游那一块（没确认 ⇒ Bus Manifest 现在的）。
function todayCrew(b) { return ctl.g512 && buses.find((x) => x.b === b)?.date === TODAY ? crew[`${b.manifest_id}|${b.bus_key}`] || null : null; }
// G512：office 改过 ⇒ 全用改后的；没改过 ⇒ 每个人先用导游选的，没有再用 Staff meals 里填的，都没有只算进总数。
function staffUsed(b) {
  const c = todayCrew(b), old = oldStaff(b);
  if (c?.office) return c.office.staff;
  return c?.guide?.staff ? old.map((p) => ({ ...p, meal: c.guide.staff.find((q) => q.name === p.name)?.meal ?? p.meal })) : old;
}
function oldStaff(b) { return b.staff_block?.staff ?? b.staff_default.map((p) => ({ name: p.name, role: p.role, meal: null })); }
// 同 lunch_reports.receipt_expected（后端 ae352201：Should be on receipt 只在后端算，没小票也给）：
// expected = {total, turkey, veggie, beef}（每种 = 客人 + 点了这种的员工；total = 客人合计 + 员工人数），unpicked 在 expected 旁边；没有客人份数 ⇒ null。
// ctl.fakeExp：没小票的车后端给一组前端算不出来的数（证明前端只读后端、不自己算）。
function receiptExpected(b) {
  const base = todayCrew(b)?.office?.guests ?? (b.guide_block ? b.guide_block.totals : b.bus_manifest);
  if (!base) return null;
  if (ctl.fakeExp && !b.receipt) return { expected: { total: 91, turkey: 31, veggie: 32, beef: 28 }, unpicked: 3, staff: 0 };
  const st = staffTotals(staffUsed(b));
  const exp = {}; KEYS.forEach((k) => (exp[k] = base[k] + st[k]));
  return { expected: { total: KEYS.reduce((n, k) => n + base[k], 0) + st.count, ...exp }, unpicked: st.unpicked, staff: st.count };
}
// 同 lunch_reports.guide_vs_receipt（Q2 A）。
function gvr(b) {
  const base = b.guide_block ? b.guide_block.totals : b.bus_manifest;
  if (!base || !b.receipt) return null;
  const e = receiptExpected(b);
  const exp = e.expected;
  const expTotal = exp.total;
  const rec = b.receipt.totals;
  // 员工餐口味可选（Annie 12-26；ed 定的形状）：mismatch[k] = 小票少于最少数；合计照旧严格相等；没点口味的员工 unpicked 只算进 total。
  const mismatch = {}; KEYS.forEach((k) => (mismatch[k] = rec[k] < exp[k]));
  const totalDelta = KEYS.reduce((n, k) => n + rec[k], 0) - expTotal;
  const delta = {}; KEYS.forEach((k) => (delta[k] = rec[k] - base[k]));
  return { same: totalDelta === 0 && !Object.values(mismatch).some(Boolean), delta, total_delta: totalDelta, expected: exp, mismatch, staff: e.staff, unpicked: e.unpicked };
}
function refresh(b) {
  b.final = b.guide_block;                       // 旧名 = guide_block
  b.staff_final = b.staff_block?.staff ?? null;  // = staff_block.staff
  b.staff_totals = staffTotals(staffUsed(b));
  const g = gvr(b);
  b.differences = !!g && !g.same;
  const names = (l) => l.map((p) => p.name.toLowerCase()).sort().join("|");
  b.crew_changed = !!b.staff_final && names(b.staff_default) !== names(b.staff_final);
  return b;
}
function rc(t, v, bf, by = "ZZ Test Guide") { return { totals: { turkey: t, veggie: v, beef: bf }, source: "read", count: 1, unread: 0, by, at: `${TODAY}T12:05:00-08:00` }; }

function bus(o) {
  return refresh({ guide_name: "", driver_name: "", restaurant: "ZZ Test Yavapai Lodge", report_id: null, status: null, on_bus_manifest: true,
    staff_block: null, guide_block: null, no_show_changed: false, receipt: null, receipts: 0, ordered: null, staff_default: [], driver_is_guide: false, staff_final: null,
    follow_up: null, ...o });
}
function seed() {
  nextReport = 300;
  receipts = [];
  const sblock = (by, totals, staff, at = `${TODAY}T07:05:00-08:00`) => ({ by, at, totals, role: "staff", staff });
  const gblock = (by, totals, role = "guide", at = `${TODAY}T12:40:00-08:00`) => ({ by, at, totals, role, staff: null });
  buses = [
    // 今天 · GCSouth Bus 1：两块都有（staff 14 份、导游上车后 13 份 ⇒ 不同也不标红）；员工 V + B；小票 = 导游 5/3/5 + V,B = 5/4/6 对上
    { date: TODAY, mid: 42, b: bus({ manifest_id: 42, bus_key: "A", tour: "ZZ Test GCSouth", bus_number: "1", guide_name: "ZZ Test Maria <b>Lopez</b>", driver_name: "ZZ Test Ken Wu",
      report_id: 201, status: "open", bus_manifest: T(14, 5, 4, 5), staff_default: [{ name: "ZZ Test Maria <b>Lopez</b>", role: "guide", hr_id: 501 }, { name: "ZZ Test Ken Wu", role: "driver", hr_id: 502 }],
      staff_block: sblock("ZZ Test Annie", T(14, 5, 4, 5), [{ name: "ZZ Test Maria <b>Lopez</b>", role: "guide", meal: "veggie" }, { name: "ZZ Test Ken Wu", role: "driver", meal: "beef" }]),
      guide_block: gblock("ZZ Test Maria <b>Lopez</b>", T(13, 5, 3, 5)), receipt: rc(5, 4, 6), receipts: 1 }) },
    // 今天 · GCSouth Bus 2：只有 staff 那一块（司兼导 V）；导游没确认 ⇒ 小票跟 Bus Manifest 5/2/4 + V = 5/3/4 比，Veggie 多一份 ⇒ 红
    { date: TODAY, mid: 42, b: bus({ manifest_id: 42, bus_key: "B", tour: "ZZ Test GCSouth", bus_number: "2", guide_name: "ZZ Test Tom Reed", driver_name: "ZZ Test Tom Reed", driver_is_guide: true,
      report_id: 202, status: "open", bus_manifest: T(11, 5, 2, 4), staff_default: [{ name: "ZZ Test Tom Reed", role: "driver_guide", hr_id: 503 }],
      staff_block: sblock("ZZ Test Annie", T(11, 5, 2, 4), [{ name: "ZZ Test Tom Reed", role: "driver_guide", meal: "veggie" }]), receipt: rc(5, 4, 4), receipts: 1,
      ordered: { totals: T(25, 10, 6, 9), bus_totals: T(12, 5, 3, 4), buses: [], by: "ZZ Test Lisa", task_name: "South Lunch", at: `${dayAgo(1)}T16:10:00-08:00`, restaurant: "" } }) },
    // 今天 · Page：两台都还没有报告行（status null）；Bus A 默认两人，Bus B Dispatch 上没人
    { date: TODAY, mid: 43, b: bus({ manifest_id: 43, bus_key: "A", tour: "ZZ Test Page", bus_number: "A", guide_name: "ZZ Test Sara Kim", driver_name: "ZZ Test Joe Park",
      bus_manifest: T(22, 9, 6, 7), staff_default: [{ name: "ZZ Test Sara Kim", role: "guide", hr_id: 601 }, { name: "ZZ Test Joe Park", role: "driver", hr_id: null }] }) },
    { date: TODAY, mid: 43, b: bus({ manifest_id: 43, bus_key: "B", tour: "ZZ Test Page", bus_number: "B", bus_manifest: T(8, 3, 3, 2), staff_default: [] }) },
    // 昨天 · BZ：只有导游那一块（司兼导司机按的，role driver）；staff 没确认 ⇒ 员工 1 人没点口味；小票 4/5/4 = 客人 4/4/4 + 1 份随便哪种 ⇒ 不红
    { date: dayAgo(1), mid: 44, b: bus({ manifest_id: 44, bus_key: "", tour: "ZZ Test BZ", bus_number: "", driver_name: "ZZ Test Ray Ortiz", driver_is_guide: true,
      report_id: 203, status: "open", bus_manifest: T(12, 4, 4, 4), staff_default: [{ name: "ZZ Test Ray Ortiz", role: "driver_guide", hr_id: 701 }],
      guide_block: gblock("ZZ Test Ray Ortiz", T(12, 4, 4, 4), "driver", `${dayAgo(1)}T11:50:00-08:00`), receipt: rc(4, 5, 4), receipts: 1 }) },
    // 两天前 · Page Bus A：两块都有、Resolved、对上（导游 8/6/6 + T,V = 9/7/6）
    { date: dayAgo(2), mid: 43, b: bus({ manifest_id: 43, bus_key: "A", tour: "ZZ Test Page", bus_number: "A", guide_name: "ZZ Test Sara Kim", driver_name: "ZZ Test Joe Park",
      report_id: 204, status: "resolved", bus_manifest: T(20, 8, 6, 6), staff_default: [{ name: "ZZ Test Sara Kim", role: "guide", hr_id: 601 }, { name: "ZZ Test Joe Park", role: "driver", hr_id: null }],
      staff_block: sblock("ZZ Test Annie", T(20, 8, 6, 6), [{ name: "ZZ Test Sara Kim", role: "guide", meal: "turkey" }, { name: "ZZ Test Joe Park", role: "driver", meal: "veggie" }], `${dayAgo(3)}T15:00:00-08:00`),
      guide_block: gblock("ZZ Test Sara Kim", T(20, 8, 6, 6), "guide", `${dayAgo(2)}T11:30:00-08:00`), receipt: rc(9, 7, 6), receipts: 1 }) },
    // 两天前 · West：staff 确认过、导游一直没按 ⇒ Guide did not confirm（staff Confirm 不算）
    { date: dayAgo(2), mid: 45, b: bus({ manifest_id: 45, bus_key: "A", tour: "ZZ Test West", bus_number: "5", guide_name: "ZZ Test Ann Lee", driver_name: "ZZ Test Bo Chan",
      report_id: 205, status: "open", bus_manifest: T(9, 3, 3, 3), staff_default: [{ name: "ZZ Test Ann Lee", role: "guide", hr_id: 801 }, { name: "ZZ Test Bo Chan", role: "driver", hr_id: 802 }],
      staff_block: sblock("ZZ Test Annie", T(9, 3, 3, 3), [{ name: "ZZ Test Ann Lee", role: "guide", meal: "turkey" }, { name: "ZZ Test Bo Chan", role: "driver", meal: "turkey" }], `${dayAgo(3)}T16:00:00-08:00`) }) },
    // 明天 · Hoover：还没有报告行；lunch-range 不给，只从 lunch-day?date=明天 来
    { date: TOMORROW, mid: 46, b: bus({ manifest_id: 46, bus_key: "A", tour: "ZZ Test Hoover", bus_number: "7", guide_name: "ZZ Test Lee Wong", driver_name: "ZZ Test Kim Diaz",
      bus_manifest: T(10, 4, 3, 3), staff_default: [{ name: "ZZ Test Lee Wong", role: "guide", hr_id: 901 }, { name: "ZZ Test Kim Diaz", role: "driver", hr_id: null }] }) },
  ];
  // ctl.gone：43|B 已不在 Bus Manifest、导游也没确认 ⇒ 没有客人份数，后端 expected / unpicked = null
  if (ctl.gone) { const g = buses.find((x) => x.mid === 43 && x.b.bus_key === "B").b; g.bus_manifest = null; g.on_bus_manifest = false; }
  if (ctl.many) for (let i = 0; i < 25; i++) buses.push({ date: dayAgo(3 + Math.floor(i / 5)), mid: 50 + (i % 5), b: bus({ manifest_id: 50 + (i % 5), bus_key: "A",
    tour: `ZZ Test Extra ${i % 5}`, bus_number: "1", report_id: 400 + i, status: "open", bus_manifest: T(5, 2, 2, 1), staff_default: [] }) });
}
seed();

function send(res, status, body) { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(body)); }
function raw(req) { return new Promise((r) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => r(d)); }); }
const UNRES = ["open", "in_progress", "waiting_reschedule"];
function counts() {
  const map = new Map();
  buses.filter((x) => x.b.report_id && x.date <= TODAY).forEach((x) => {
    const t = map.get(x.mid) || { manifest_id: x.mid, tour: x.b.tour, unresolved: 0 };
    if (UNRES.includes(x.b.status)) t.unresolved += 1;
    map.set(x.mid, t);
  });
  const tours = [...map.values()].sort((a, b) => a.tour.localeCompare(b.tour));
  return { unresolved: tours.reduce((n, t) => n + t.unresolved, 0), tours };
}
function pub(b) {
  const { ...x } = b;
  if (ctl.partner) x.ordered = x.ordered && { ...x.ordered, task_name: "", by: "" };
  // 后端 ae352201 lunch_day._bus_out：每台车带 expected / unpicked（有没有小票都给；算不出来 ⇒ null）
  const e = receiptExpected(b);
  x.expected = e ? e.expected : null;
  x.unpicked = e ? e.unpicked : null;
  return x;
}

function range(q) {
  const from = q.get("from") && q.get("from") > START ? q.get("from") : START;
  const to = q.get("to") && q.get("to") < TODAY ? q.get("to") : TODAY;
  const st = q.get("status") ? q.get("status").split(",") : null;
  const tour = q.get("tour") ? Number(q.get("tour")) : null;
  const fu = q.get("follow_up_user_id");
  const text = (q.get("q") || "").toLowerCase();
  const limit = Math.min(Number(q.get("limit") || 20), 100);
  const offset = Number(q.get("offset") || 0);
  const ok = buses.filter((x) => x.date >= from && x.date <= to && (tour === null || x.mid === tour)
    // 后端 b0307fb7：带任何 status 筛选时，没有报告行的车（今天没确认的）不出；All（不带 status）照出、status / final 为 null。
    && (!st || (!!x.b.report_id && st.includes(x.b.status)))
    && (!fu || (fu === "none" ? !x.b.follow_up : x.b.follow_up?.id === Number(fu)))
    && (!text || [x.b.tour, x.b.bus_number, x.b.guide_name, x.b.driver_name].join(" ").toLowerCase().includes(text)));
  const gmap = new Map();
  ok.forEach((x) => { const k = `${x.date}|${x.mid}`; if (!gmap.has(k)) gmap.set(k, { date: x.date, manifest_id: x.mid, tour: x.b.tour, buses: [] }); gmap.get(k).buses.push(g512(x, pub(x.b))); });
  const groups = [...gmap.values()].sort((a, b) => (a.date === b.date ? a.tour.localeCompare(b.tour) : a.date < b.date ? 1 : -1));
  return { from, to, start_date: START, limit, offset, total: groups.length, can_confirm: !ctl.partner && !ctl.staff, can_upload: !ctl.partner,
    groups: groups.slice(offset, offset + limit), counts: counts() };
}

function findReport(id) { return buses.find((x) => x.b.report_id === id); }
function reportOf(x) {
  const b = x.b;
  const sub = b.bus_key ? `${b.tour} · Bus ${b.bus_number}` : b.tour;
  return { id: b.report_id, report_type: "lunch", complaint_about: null, headline: sub, order_number: null, subject_name: sub,
    what_happened: `Lunch check for ${sub}.`, status: b.status, follow_up: null, created_by: { username: "", display_name: "System" },
    created_at: `${x.date}T08:00:00-08:00`, updated_at: b.final?.at || `${x.date}T08:00:00-08:00`,
    // Resolved 的带 Outcome（原 dor 套 #128 的 Result 行检查搬到这里：Lunch 总表改从 lunch-range 取）
    ...(b.status === "resolved"
      ? { resolved_at: `${x.date}T11:02:00-08:00`, resolved_by: "ZZ Test Staff", details: { outcome: "ZZ Restaurant charged 2 extra turkey, refund asked", outcome_by: "ZZ Test Staff", outcome_at: `${x.date}T11:00:00-08:00` } }
      : { resolved_at: null, resolved_by: null, details: {} }),
    lunch_flags: { differences: b.differences, guide_not_confirmed: false }, event_date: x.date, run_date: x.date, tour_date: x.date, tour_short: b.tour, manifest_id: x.mid, bus_number: b.bus_number };
}
function detailOf(x) {
  const b = x.b;
  const g = gvr(b);
  // 后端 ae352201 extras：compare.expected / unpicked 没小票也给（receipt_expected）；没有客人份数 ⇒ null
  const e = receiptExpected(b);
  const sb = b.staff_block, gb = b.guide_block;
  // v1.4：compare.same / totals_delta 比的是两块（只并排显示，前端不标红）
  const cmp = sb && gb ? { same: ["pax", ...KEYS].every((k) => sb.totals[k] === gb.totals[k]), totals_delta: Object.fromEntries(["pax", ...KEYS].map((k) => [k, gb.totals[k] - sb.totals[k]])) } : { same: true, totals_delta: null };
  return { run_date: x.date, manifest_id: x.mid, tour: b.tour, bus_key: b.bus_key, bus_number: b.bus_number, guide_name: b.guide_name, driver_name: b.driver_name,
    restaurant: b.restaurant, dispatch: sb, guide: gb, submits: [], final: gb, staff_block: sb, guide_block: gb, bus_manifest: b.bus_manifest, guide_not_confirmed: !gb && x.date < TODAY,
    current: b.bus_manifest ? { totals: b.bus_manifest } : null, staff_default: b.staff_default, driver_is_guide: b.driver_is_guide, staff_final: b.staff_final,
    staff_totals: b.staff_totals, crew_changed: b.crew_changed,
    compare: { against: sb && gb ? "guide" : null, ...cmp, receipt_against: g ? (gb ? "guide" : "current") : null, receipt_delta: g ? g.delta : null, expected: e ? e.expected : null, unpicked: e ? e.unpicked : null },
    receipt: b.receipt, guide_vs_receipt: g, ordered: b.ordered, ordered_vs_guide: null, guide_receipt_differ: !!g && !g.same,
    outcome: "", outcome_by: "", outcome_at: null,
    // 后端 b0307fb7：详情 lunch{} 带 no_show_changed。ctl {detailNs: true | false}；不设 = 不带这个键（旧后端）。
    ...(ctl.detailNs == null ? {} : { no_show_changed: ctl.detailNs }) };
}

// ── G512（后端 docs/interfaces/crew-meal-2026-12-31.md）：ctl.g512 = true 才带新键；ctl.after = 过了 5:40 AM。──
const LBL = { guide: "Tour Guide", driver: "Driver", driver_guide: "Driver Guide", other: "Staff" };
const per = (name, role, meal = null) => ({ name, role, role_label: LBL[role], meal });
const cnt = (turkey, veggie, beef) => ({ turkey, veggie, beef, total: turkey + veggie + beef });
const stampAt = (hm, label, by) => ({ by, at: `${TODAY}T${hm}:00-08:00`, at_label: label });
let crew = {};   // "42|A" → { guide, office, hist }
function seedCrew() {
  const mg = (meal) => per("ZZ Test Maria <b>Lopez</b>", "guide", meal), kw = (meal) => per("ZZ Test Ken Wu", "driver", meal);
  const first = { ...stampAt("05:05", "5:05 AM", "Maria <b>"), late: false, guests: cnt(13, 5, 7), staff: [mg("turkey"), kw(null)] };
  const second = { ...stampAt("05:18", "5:18 AM", "Maria <b>"), late: false, guests: cnt(12, 5, 7), staff: [mg("turkey"), kw(null)] };
  crew = {
    // 导游只选了自己的；司机没选 ⇒ 小票核对用 Staff meals 里填的 Beef
    "42|A": { guide: second, office: null, hist: [first, second] },
    "42|B": { guide: null, office: null, hist: [] },
    "43|A": { guide: null, office: null, hist: [] },
    "43|B": { guide: null, office: null, hist: [] },
  };
  if (!ctl.g512) return;
  const b = buses.find((x) => x.date === TODAY && x.mid === 42 && x.b.bus_key === "A").b;
  b.bus_manifest = T(24, 12, 5, 7);
  b.guide_block = { by: second.by, at: second.at, totals: T(24, 12, 5, 7), role: "guide", staff: null };
  b.receipt = rc(13, 5, 8);
  buses.forEach((x) => refresh(x.b));
}
const nowCount = (b) => cnt(b.bus_manifest.turkey, b.bus_manifest.veggie, b.bus_manifest.beef);
function crewOf(x) {
  if (x.date > TODAY) return null;
  const c = x.date === TODAY && crew[`${x.mid}|${x.b.bus_key}`];
  if (!c) return { guide: null, office: null, final: null, locked: false, changed_after_confirm: false };
  const f = c.office || c.guide;
  return { guide: c.guide, office: c.office, final: f ? { source: c.office ? "office" : "guide", guests: f.guests, staff: f.staff } : null,
    locked: !!c.office || (!!c.guide && !!c.guide.staff && !!ctl.after), changed_after_confirm: false };
}
function officeEdit(x) {
  const c = crewOf(x) || {};
  const people = x.b.staff_default.map((p) => per(p.name, p.role));
  const f = c.final;
  return { can_change: !!ctl.after && x.date <= TODAY && !ctl.staff, opens_label: "5:40 AM", guide_at: c.guide ? c.guide.at : null,
    start: { guests: f ? { turkey: f.guests.turkey, veggie: f.guests.veggie, beef: f.guests.beef } : (x.b.bus_manifest ? (({ turkey, veggie, beef }) => ({ turkey, veggie, beef }))(x.b.bus_manifest) : { turkey: 0, veggie: 0, beef: 0 }), staff: (f && f.staff) || people },
    meal_options: [{ key: "beef", label: "Roast Beef" }, { key: "turkey", label: "Turkey" }, { key: "veggie", label: "Veggie" }] };
}
function g512(x, out) { if (ctl.g512) { out.crew_confirm = crewOf(x); out.office_edit = officeEdit(x); } return out; }
// 报数表：ctl.sheet = not_final | may | may_old | final | wide | failed | empty；明天的一律 preliminary。
const TOM = [per("ZZ Test Tom Reed", "driver_guide")], MK = [per("ZZ Test Maria Lopez", "guide"), per("ZZ Test Ken Wu", "driver")], EL = [per("ZZ Test Emma Hall", "guide"), per("ZZ Test Leo Park", "driver")];
const meal = (l, ms) => l.map((p, i) => ({ ...p, meal: ms[i] }));
function shRow(o) { return { kind: "bus", bus_key: o.letter, guide: "", confirmed: false, late: false, guests: null, staff: [], not_assigned: [], crew_confirm: null, not_on_bus: 0, pax: 0, ...o }; }
function done(o, by, label, extra = {}) {
  const guide = { by, ...stampAt("05:10", label, by), late: !!o.late, guests: o.guests, staff: o.staff, ...extra };
  return shRow({ ...o, confirmed: true, crew_confirm: { guide, office: o.office || null, final: { source: o.office ? "office" : "guide", guests: o.guests, staff: o.staff }, locked: true, changed_after_confirm: false } });
}
function table(restaurant, state, tours, notes = []) {
  const rows = tours.flatMap((t) => t.rows.map((r) => ({ ...r, tour: t.tour })));
  const used = state === "preliminary" ? rows : rows.filter((r) => r.confirmed);
  const sum = (k) => used.reduce((n, r) => n + r.guests[k], 0);
  return { restaurant, state, buses: rows.length, buses_confirmed: rows.filter((r) => r.confirmed).length, not_confirmed: state === "preliminary" ? [] : rows.filter((r) => !r.confirmed).map((r) => ({ tour: r.tour, letter: r.letter })),
    totals: used.length ? cnt(sum("turkey"), sum("veggie"), sum("beef")) : null, staff_total: rows.reduce((n, r) => n + r.staff.length, 0), tours, notes };
}
const CAFE = { id: 1, name: "ZZ Test Cafe <i>" };
function sheetOf(date) {
  const base = { date, phase: date > TODAY ? "before" : "tour_day", after_cutoff: date < TODAY || (date === TODAY && !!ctl.after), cutoff_label: "5:40 AM", failed_tours: [], sheets: [] };
  const low = (rows) => ({ manifest_id: 3, tour: "ZZ Lower Antelope", rows });
  if (date > TODAY) {
    if (date !== TOMORROW) return base;
    return { ...base, sheets: [table(CAFE, "preliminary", [
      low([shRow({ letter: "A", guide: "ZZ Test Tom Reed", guests: cnt(4, 11, 2), staff: TOM, pax: 17 }), shRow({ letter: "B", guide: "ZZ Test Maria Lopez", guests: cnt(14, 5, 6), staff: MK, pax: 25 }),
        shRow({ letter: "C", guide: "ZZ Test Emma Hall", guests: cnt(20, 6, 12), staff: EL.slice(0, 1), not_assigned: ["Driver"], pax: 38 }), shRow({ kind: "unplaced", letter: "D", bus_key: null, guests: cnt(2, 1, 0), not_on_bus: 3, pax: 3 })]),
      { manifest_id: 4, tour: "ZZ Upper Antelope", rows: [shRow({ kind: "unlettered", letter: "", bus_key: null, guests: cnt(5, 2, 3), staff: [per("ZZ Test Ava Brooks", "driver_guide")], pax: 10 })] },
    ], [{ kind: "unplaced", tour: "ZZ Lower Antelope", letter: "D", text: "ZZ Lower Antelope, Bus D: 3 guests are not on a bus yet." }, { kind: "unlettered", tour: "ZZ Upper Antelope", letter: "", text: "ZZ Upper Antelope: Buses need letters in Dispatch." }]),
      table(null, "preliminary", [{ manifest_id: 9, tour: "ZZ South Rim", rows: [shRow({ letter: "1", guests: cnt(7, 5, 0), staff: MK, pax: 12 })] }])] };
  }
  const s = ctl.sheet || "not_final";
  if (date !== TODAY || s === "empty") return base;
  const A = done({ letter: "A", guide: "ZZ Test Tom Reed", guests: cnt(3, 9, 2), staff: meal(TOM, ["beef"]), pax: 14 }, "Tom", "5:10 AM");
  const B = done({ letter: "B", guide: "ZZ Test Maria Lopez", guests: cnt(10, 5, 7), staff: meal(MK, ["turkey", null]), pax: 24, office: { ...stampAt("05:43", "5:43 AM", "Annie"), guests: cnt(10, 5, 7), staff: meal(MK, ["turkey", null]) } }, "Maria", "5:18 AM", { guests: cnt(12, 5, 7) });
  const C = done({ letter: "C", guide: "ZZ Test Emma Hall", guests: cnt(20, 6, 11), staff: meal(EL, ["turkey", "veggie"]), late: true, pax: 37 }, "Emma", "5:43 AM");
  if (s === "not_final" || s === "failed") return { ...base, failed_tours: s === "failed" ? ["ZZ Test West"] : [], sheets: [table(CAFE, "not_final", [low([A, B, shRow({ letter: "C", guide: "ZZ Test Emma Hall", staff: EL, pax: 37 })])],
    [{ kind: "changed", tour: "ZZ Lower Antelope", letter: "A", text: "ZZ Lower Antelope, Bus A: changed after it was confirmed. The guide has not confirmed again." }])] };
  if (s === "wide") return { ...base, sheets: [table(CAFE, "final", [low("ABCDEFG".split("").map((l) => done({ letter: l, guide: "ZZ Test Emma Hall", guests: cnt(20, 6, 11), staff: meal(EL, ["turkey", "veggie"]), pax: 37 }, "Emma", "5:12 AM")))])] };
  return { ...base, sheets: [table(CAFE, s === "final" ? "final" : "may_change", [low([A, B, C])])] };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") {
    const body = JSON.parse((await raw(req)) || "{}");
    if (body.reset) { for (const k of Object.keys(ctl)) delete ctl[k]; log.length = 0; }
    Object.assign(ctl, body, { reset: undefined });
    if (body.reset || "many" in body || "gone" in body || "g512" in body) { seed(); seedCrew(); }
    return send(res, 200, ctl);
  }
  if (p === "/auth/login") { res.setHeader("Content-Type", "text/html"); return res.end("LOGIN"); }
  const entry = { method: req.method, path: p, query: url.search };
  log.push(entry);
  if (p === "/api/me/permissions") return ctl.partner ? send(res, 404, { detail: "Not Found" }) : send(res, 200, permsBody(ctl.staff ? "staff" : "supervisor"));
  if (p === "/api/me") return send(res, 200, { id: 8, username: "lizzie", display_name: "Lizzie", initials: "L", role: ctl.partner ? "partner" : ctl.staff ? "staff" : "supervisor", is_admin: false, is_superadmin: false, is_supervisor: !ctl.staff });
  if (p === "/api/settings/dashboard-widgets")
    return send(res, 200, { readable: true, widgets: [{ key: "daily_operation_report", label: "Daily Operation Report", visibility: "staff", default: "super_admin_only", visible_to_me: true }] });
  if (p === "/api/operation-reports/assignees") return send(res, 200, { users: [{ id: 7, username: "annie", display_name: "Annie" }] });
  if (p === "/api/operation-reports/lunch-range") return send(res, 200, range(url.searchParams));
  if (p === "/api/operation-reports/lunch-day" && req.method === "GET") {
    const d = url.searchParams.get("date");
    if (ctl.dayFail) return send(res, 500, { detail: "mock lunch-day failed" });
    return send(res, 200, { date: d, start_date: START, before_start: d < START, can_confirm: !ctl.partner && !ctl.staff && d >= START && d <= TOMORROW,
      can_upload: !ctl.partner && d >= START && d <= TODAY, buses: buses.filter((x) => x.date === d).map((x) => g512(x, pub(x.b))) });
  }
  if (p === "/api/operation-reports/lunch-sheet") {
    if (!ctl.g512) return send(res, 404, { detail: "Not Found" });
    if (ctl.partner) return send(res, 403, { detail: "Partners cannot open the restaurant count." });
    if (ctl.sheetFail) return send(res, 500, { detail: "mock lunch-sheet failed" });
    return send(res, 200, sheetOf(url.searchParams.get("date")));
  }
  if (p === "/api/operation-reports/lunch-day/office" && req.method === "POST") {
    const body = JSON.parse((await raw(req)) || "{}");
    entry.body = body;
    const k = `${body.manifest_id}|${body.bus_key}`, x = buses.find((y) => y.date === body.date && y.mid === body.manifest_id && y.b.bus_key === body.bus_key), c = crew[k];
    if (ctl.officeFail) return send(res, 400, { detail: ctl.officeFail });
    // ctl.late = "43|A"：office 正在填的时候导游刚好补了确认
    if (ctl.late === k && !c.guide) {
      c.guide = { ...stampAt("05:42", "5:42 AM", "Sara"), late: true, guests: cnt(8, 6, 7), staff: x.b.staff_default.map((q, i) => per(q.name, q.role, i ? "beef" : "veggie")) };
      c.hist.push(c.guide);
      x.b.guide_block = { by: "Sara", at: c.guide.at, totals: T(21, 8, 6, 7), role: "guide", staff: null };
      if (!x.b.report_id) { x.b.report_id = nextReport++; x.b.status = "open"; }
    }
    if ((c.guide ? c.guide.at : null) !== body.guide_at) return send(res, 409, { detail: "The guide confirmed at 5:42 AM. Check the numbers.", code: "guide_confirmed", crew_confirm: crewOf(x), office_edit: officeEdit(x) });
    c.office = { ...stampAt("05:50", "5:50 AM", "Lizzie"), guests: cnt(body.guests.turkey, body.guests.veggie, body.guests.beef), staff: body.staff.map((q) => per(q.name, q.role, q.meal)) };
    refresh(x.b);
    if (!x.b.report_id) { x.b.report_id = nextReport++; x.b.status = "open"; }
    return send(res, 200, { report_id: x.b.report_id, changed: true, crew_confirm: crewOf(x) });
  }
  if (p === "/api/operation-reports/lunch-day/confirm" && req.method === "POST") {
    const body = JSON.parse((await raw(req)) || "{}");
    entry.body = body;
    if (ctl.partner || ctl.staff) return send(res, 403, { detail: "You do not have permission to confirm lunch." });
    if (ctl.confirmFail) return send(res, 400, { detail: ctl.confirmFail });
    if (body.date > TOMORROW) return send(res, 400, { detail: "You can confirm only up to tomorrow." });
    const x = buses.find((y) => y.date === body.date && y.mid === body.manifest_id && y.b.bus_key === body.bus_key);
    if (!x) return send(res, 400, { detail: "That bus is not on this tour on that day. Reload the page." });
    let staff = body.staff;
    if (staff == null) staff = x.b.staff_default.map((q) => ({ name: q.name, role: q.role, meal: null }));
    if (!Array.isArray(staff)) return send(res, 400, { detail: "Driver & guide must be a list of people." });
    if (staff.length > 9) return send(res, 400, { detail: "Driver & guide: at most 9 people." });
    for (const q of staff) {
      if (!q || typeof q !== "object" || Object.keys(q).some((k) => !["name", "role", "meal"].includes(k))) return send(res, 400, { detail: "Each driver / guide needs only name, role and meal." });
      if (typeof q.name !== "string" || q.name.trim().length < 1 || q.name.trim().length > 60) return send(res, 400, { detail: "Each driver / guide needs a name of 1 to 60 characters." });
      if (!["guide", "driver", "driver_guide", "other"].includes(q.role)) return send(res, 400, { detail: "Driver / guide role must be guide, driver, driver_guide or other." });
      if (q.meal !== null && !KEYS.includes(q.meal)) return send(res, 400, { detail: "Driver / guide meal must be turkey, veggie, beef or empty." });
    }
    staff = staff.map((q) => ({ name: q.name.trim(), role: q.role, meal: q.meal }));
    if (!x.b.report_id) { x.b.report_id = nextReport++; x.b.status = "open"; }
    // v1.4：只存 staff 那一块；导游那一块不动
    x.b.staff_block = { by: "Lizzie", at: new Date().toISOString(), totals: x.b.bus_manifest, role: "staff", staff };
    refresh(x.b);
    return send(res, 200, { report_id: x.b.report_id, staff_block: x.b.staff_block, final: x.b.staff_block });
  }
  if (p === "/api/operation-reports/lunch-day/open" && req.method === "POST") {
    const body = JSON.parse((await raw(req)) || "{}");
    entry.body = body;
    const x = buses.find((y) => y.date === body.date && y.mid === body.manifest_id && y.b.bus_key === body.bus_key);
    if (!x) return send(res, 400, { detail: "That bus is not on this tour on that day. Reload the page." });
    if (body.date > TOMORROW) return send(res, 400, { detail: "You can confirm only up to tomorrow." });
    const created = !x.b.report_id;
    if (created) { x.b.report_id = nextReport++; x.b.status = "open"; }
    return send(res, 200, { report_id: x.b.report_id, created });
  }
  const mr = p.match(/^\/api\/operation-reports\/(\d+)\/receipts$/);
  if (mr && req.method === "POST") {
    await raw(req);
    const x = findReport(Number(mr[1]));
    if (!x) return send(res, 404, { detail: "That report does not exist." });
    if (x.date > TODAY) return send(res, 400, { detail: "You can only do this on the day of the tour or after." });
    const r = { id: receipts.length + 1, report_id: x.b.report_id, file_name: "receipt.png", content_type: "image/png", size: 100, uploaded_by: "Lizzie", by_guide: false,
      uploaded_at: new Date().toISOString(), read_totals: { turkey: 9, veggie: 6, beef: 7 }, read_error: "", read_at: new Date().toISOString(), totals: { turkey: 9, veggie: 6, beef: 7 }, edited: false, edited_by: null, edited_at: null };
    receipts.push(r);
    x.b.receipts += 1;
    x.b.receipt = rc(9, 6, 7, "Lizzie");
    refresh(x.b);
    const { report_id, ...out } = r;
    return send(res, 201, { receipt: out });
  }
  const mf = p.match(/^\/api\/operation-reports\/(\d+)\/receipts\/(\d+)$/);
  if (mf) { res.setHeader("Content-Type", "image/png"); return res.end(Buffer.from("89504e470d0a1a0a", "hex")); }
  const md = p.match(/^\/api\/operation-reports\/(\d+)$/);
  if (md && req.method === "GET") {
    const x = findReport(Number(md[1]));
    if (!x) return send(res, 404, { detail: "That report does not exist." });
    if (ctl.detail400) return send(res, 500, { detail: "mock detail failed" });
    const own = receipts.filter((r) => r.report_id === x.b.report_id).map(({ report_id, ...r }) => r);
    const seeded = x.b.receipt && !own.length ? [{ id: 900 + x.b.report_id, file_name: "IMG_1.jpg", content_type: "image/jpeg", size: 1, uploaded_by: "ZZ Test Guide", by_guide: true,
      uploaded_at: `${x.date}T12:05:00-08:00`, read_totals: x.b.receipt.totals, read_error: "", read_at: `${x.date}T12:05:00-08:00`, totals: x.b.receipt.totals, edited: false, edited_by: null, edited_at: null }] : [];
    // v1.4：修改记录里 staff 的确认是 lunch_staff_confirm，导游的照旧 lunch_confirm（ctl.history）
    const history = ctl.history ? [{ at: `${x.date}T07:05:00-08:00`, by: "ZZ Test Annie", action: "lunch_staff_confirm", changes: [] }, { at: `${x.date}T12:40:00-08:00`, by: "ZZ Test Maria", action: "lunch_confirm", changes: [] }] : [];
    return send(res, 200, { report: reportOf(x), history, updates: [], lunch: ctl.g512 ? { ...g512(x, detailOf(x)), confirm_history: (x.date === TODAY && crew[`${x.mid}|${x.b.bus_key}`]?.hist || []).map((h, i, l) => ({ ...h, latest: i === l.length - 1 })), ...(x.b.ordered ? { ordered: { ...x.b.ordered, staff: 5 } } : {}) } : detailOf(x), receipts: ctl.partner ? [] : [...seeded, ...own] });
  }
  if (md && req.method === "PATCH") {
    const body = JSON.parse((await raw(req)) || "{}");
    entry.body = body;
    const x = findReport(Number(md[1]));
    if (body.status) x.b.status = body.status;
    return send(res, 200, { report: reportOf(x) });
  }
  if (p === "/api/operation-reports" && req.method === "GET") {
    const c = { complaint: 0, accident: 0, emergency: 0, no_show: 0, lunch: counts().unresolved, total: counts().unresolved };
    const items = url.searchParams.get("type") === "lunch" ? buses.filter((x) => x.b.report_id).map(reportOf) : [];
    return send(res, 200, { items: items.slice(0, Number(url.searchParams.get("limit") || 50)), counts: c, counts_unresolved: c, total: items.length, limit: 50, offset: 0 });
  }
  send(res, 404, { detail: "mock: not found" });
}).listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("dorlunch mock on", process.env.MOCK_PORT || 8799));
