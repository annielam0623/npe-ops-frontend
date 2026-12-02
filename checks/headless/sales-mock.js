// 模拟后端：Sales Report 两个视角（2026-11-29 改版；契约：后端 docs/interfaces/sales-report-split-2026-11-29.md）。
// 控制：POST /__ctl {fail401, failMetric, failAll, zero, leakZero, bad400, salesVis, sa}；GET /__log。
// leakZero：故意把三项全 0 的行也给出来（契约说后端不给），检查页面自己也会藏。
const http = require("http");
// sa：当 Super Admin。salesVis：「谁看得到」开关 sales_report 的档（2026-10-25）；默认当已放给所有人，null = 后端还没登记（404）。
const ctl = { fail401: false, salesVis: "staff", failMetric: "", failAll: false, zero: false, leakZero: false, bad400: "", sa: false };
const log = [];
if (process.env.MOCK_CTL) Object.assign(ctl, JSON.parse(process.env.MOCK_CTL));

// ── 最底层的事实：哪家代理商、哪部分、哪条线 / 供应商、哪一节，每期 o×(第几期) 单，每单 2 人，单价 price ──
// pending：只有 pending 的单。G401（12-01）起三项都只算 confirmed ⇒ 后端不再给这种行（live() 去掉）。o = 0 的行三项全 0 → 页面不画。
const F = (agent, part, block, row, kind, o, price, pending = false) => ({ agent, part, block, row, kind, o, price, pending });
const FACTS = [
  F("GetYourGuide", "bus", "Antelope Canyon", "UPPER", "tour", 3, 79),
  F("Viator", "bus", "Antelope Canyon", "UPPER", "tour", 2, 79),
  F("GetYourGuide", "bus", "Antelope Canyon", "LOWER", "tour", 4, 89),
  F("Direct", "bus", "Antelope Canyon", "LOWER", "tour", 1, 89),
  F("Viator", "bus", "Antelope Canyon", "Outbound shuttle", "outbound", 1, 59),
  F("Viator", "bus", "Antelope Canyon", "Inbound shuttle", "inbound", 1, 59),
  F("GetYourGuide", "bus", "West Rim", "BUS TOUR", "tour", 5, 120),
  F("Klook", "bus", "West Rim", "Roundtrip shuttle", "roundtrip", 1, 49),
  F("Klook", "bus", "West Rim", "SUNSET", "tour", 0, 188),
  F("Direct", "bus", "Multi-day", "BUS TOUR", "tour", 1, 0, true),
  F("Nobody Travel", "bus", "Old Line", "BUS TOUR", "tour", 0, 99),
  F("Viator", "tickets", "KensTours", null, null, 6, 60),
  F("Headout", "tickets", "KensTours", null, null, 2, 60),
  F("Direct", "tickets", "HoganHiking", null, null, 2, 40),
  F("NPE.com", "admin_fee", "CHD", null, null, 1, 5),
  F("Direct", "admin_fee", "CHD", null, null, 2, 5),
  // 第四部分 Not on Main Manifest（Annie 2026-11-29 同意加）：内部层级等 3d 契约，先按 部分 › 块 › 代理商 画。
  F("Viator", "other", "Gift Vouchers", null, null, 1, 25),
];
// 部分的名字（契约）：Admin fee 用 CHD 组的显示名 CHD；other = Not on Main Manifest。
const PART_NAME = { bus: "Bus Tour", tickets: "Tickets - SelfDrive", admin_fee: "CHD", other: "Not on Main Manifest" };
const PART_ORDER = ["bus", "tickets", "admin_fee", "other"];
// 线 / 供应商（块）：key g:<group id>；顺序同 7 Days（后端排好）。
const BLOCK = {
  "Antelope Canyon": 3, "West Rim": 4, "Multi-day": 9, "Old Line": 12,
  KensTours: 20, HoganHiking: 21, CHD: 30, "Gift Vouchers": 40,
};
const BLOCK_ORDER = Object.keys(BLOCK);

const round2 = (v) => Math.round(v * 100) / 100;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1-12
const p2 = (n) => String(n).padStart(2, "0");
const iso = (y, m, d) => `${y}-${p2(m)}-${p2(d)}`;
// 列 key / label 照契约表。
function periodsFor(q) {
  const g = q.get("granularity");
  const out = [];
  if (g === "day") {
    const y = Number(q.get("year")), m = Number(q.get("month"));
    for (let d = 1; d <= dim(y, m); d++) out.push({ key: iso(y, m, d), label: String(d), start: iso(y, m, d), end: iso(y, m, d) });
  } else if (g === "week") {
    const y = Number(q.get("year")), m = Number(q.get("month")), L = dim(y, m);
    [[1, 7], [8, 14], [15, 21], [22, 28], [29, L]].forEach(([a, b], k) => { if (a <= L) out.push({ key: `${y}-${p2(m)}-W${k + 1}`, label: `W${k + 1}`, start: iso(y, m, a), end: iso(y, m, Math.min(b, L)) }); });
  } else if (g === "month") {
    const y = Number(q.get("year"));
    for (let m = 1; m <= 12; m++) out.push({ key: `${y}-${p2(m)}`, label: MON[m - 1], start: iso(y, m, 1), end: iso(y, m, dim(y, m)) });
  } else if (g === "quarter") {
    const y = Number(q.get("year"));
    for (let i = 0; i < 4; i++) out.push({ key: `${y}-Q${i + 1}`, label: `Q${i + 1}`, start: iso(y, i * 3 + 1, 1), end: iso(y, i * 3 + 3, dim(y, i * 3 + 3)) });
  } else if (g === "half") {
    const y = Number(q.get("year"));
    out.push({ key: `${y}-H1`, label: "H1", start: iso(y, 1, 1), end: iso(y, 6, 30) });
    out.push({ key: `${y}-H2`, label: "H2", start: iso(y, 7, 1), end: iso(y, 12, 31) });
  } else if (g === "year") {
    const y = Number(q.get("year")), n = Number(q.get("years") || 3);
    for (let i = n - 1; i >= 0; i--) out.push({ key: String(y - i), label: String(y - i), start: iso(y - i, 1, 1), end: iso(y - i, 12, 31) });
  } else if (q.get("start_date")) {
    const s = q.get("start_date"), e = q.get("end_date"), b = q.get("bucket") || "none";
    if (s > e) throw new Error("The start date is after the end date.");
    if (b === "none") out.push({ key: "total", label: "Total", start: s, end: e });
    else if (b === "month") {
      let [y, m] = s.split("-").map(Number);
      const [ey, em] = e.split("-").map(Number);
      while (y < ey || (y === ey && m <= em)) { out.push({ key: `${y}-${p2(m)}`, label: `${MON[m - 1]} ${y}`, start: iso(y, m, 1), end: iso(y, m, dim(y, m)) }); m++; if (m > 12) { m = 1; y++; } }
    } else if (b === "day") {
      for (let t = Date.parse(s); t <= Date.parse(e); t += 86400000) { const d = new Date(t).toISOString().slice(0, 10); out.push({ key: d, label: `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}`, start: d, end: d }); }
      if (out.length > 120) throw new Error(`That range has ${out.length} columns - the limit is 120. Use a larger bucket or a shorter range.`);
    } else if (b === "half") {
      const y = Number(s.slice(0, 4));
      out.push({ key: `${y}-H2`, label: `H2 ${y}`, start: s, end: e });
    } else out.push({ key: `${s.slice(0, 4)}`, label: s.slice(0, 4), start: s, end: e });
  } else throw new Error("Pick a period.");
  return out;
}

function leafCells(f, metric, periods) {
  const data = {};
  periods.forEach((per, i) => {
    const orders = ctl.zero ? 0 : f.o * (i + 1);
    const pax = orders * 2;
    data[per.key] = metric === "orders" ? orders : metric === "pax" ? pax : orders && !f.pending ? round2(pax * f.price + 0.13) : 0;
  });
  return data;
}
const sumVals = (d) => round2(Object.values(d).reduce((s, v) => s + v, 0));
// 合计一组事实：pax / $ 相加；Orders 有两样以上时去重（×0.9 取整），模拟「一张单多项只算一次」。
function agg(facts, metric, periods) {
  const data = {};
  for (const per of periods) data[per.key] = 0;
  for (const f of facts) { const c = leafCells(f, metric, periods); for (const k in c) data[k] = round2(data[k] + c[k]); }
  if (metric === "orders" && facts.length > 1) for (const k in data) data[k] = Math.floor(data[k] * 0.9);
  return { total: sumVals(data), data };
}
const uniq = (list) => [...new Set(list)];
// 契约：只给有 confirmed 单的行（G401 起只有 pending 的行不给）；leakZero 时连三项全 0 的也给。
const live = () => (ctl.zero ? [] : FACTS.filter((f) => ctl.leakZero || (f.o > 0 && !f.pending)));
const byBlock = (a, b) => BLOCK_ORDER.indexOf(a) - BLOCK_ORDER.indexOf(b);
const byPart = (a, b) => PART_ORDER.indexOf(a) - PART_ORDER.indexOf(b);
const node = (level, key, label, cells, children = [], extra = {}) => ({ level, key, label, ...cells, data: cells.data, ...extra, children });
// 代理商：按这个指标的 total 从高到低（契约）。
const agentNodes = (fs, metric, periods) =>
  uniq(fs.map((f) => f.agent)).map((agent) => node("agent", agent, agent, agg(fs.filter((f) => f.agent === agent), metric, periods)))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
const blockNode = (block, cells, children) => node("block", `g:${BLOCK[block]}`, block, cells, children, { group_id: BLOCK[block], section: null });
const rowNodes = (bf, metric, periods, withAgents) =>
  uniq(bf.map((f) => `${f.row}|${f.kind}`)).map((rk) => {
    const rf = bf.filter((f) => `${f.row}|${f.kind}` === rk);
    return node("row", rf[0].row, rf[0].row, agg(rf, metric, periods), withAgents ? agentNodes(rf, metric, periods) : [], { kind: rf[0].kind });
  });

function productTree(metric, periods) {
  const facts = live();
  return uniq(facts.map((f) => f.part)).sort(byPart).map((part) => {
    const pf = facts.filter((f) => f.part === part);
    const blocks = uniq(pf.map((f) => f.block)).sort(byBlock).map((block) => {
      const bf = pf.filter((f) => f.block === block);
      return blockNode(block, agg(bf, metric, periods), part === "bus" ? rowNodes(bf, metric, periods, true) : agentNodes(bf, metric, periods));
    });
    return node("part", part, PART_NAME[part], agg(pf, metric, periods), blocks);
  });
}
function agentTree(metric, periods) {
  const facts = live();
  return uniq(facts.map((f) => f.agent)).map((agent) => {
    const af = facts.filter((f) => f.agent === agent);
    const parts = uniq(af.map((f) => f.part)).sort(byPart).map((part) => {
      const pf = af.filter((f) => f.part === part);
      const blocks = uniq(pf.map((f) => f.block)).sort(byBlock).map((block) => {
        const bf = pf.filter((f) => f.block === block);
        return blockNode(block, agg(bf, metric, periods), part === "bus" ? rowNodes(bf, metric, periods, false) : []);
      });
      return node("part", part, PART_NAME[part], agg(pf, metric, periods), blocks);
    });
    return node("agent", agent, agent, agg(af, metric, periods), parts);
  }).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") {
    let d = "";
    req.on("data", (c) => (d += c));
    await new Promise((r) => req.on("end", r));
    Object.assign(ctl, JSON.parse(d || "{}"));
    return send(res, 200, ctl);
  }
  if (p === "/auth/login") { res.setHeader("Content-Type", "text/html"); return res.end("LOGIN"); }
  log.push({ path: p, query: url.search });
  if (ctl.fail401) return send(res, 401, { detail: "Authentication required" });
  if (p === "/api/me") return send(res, 200, { id: 1, username: "zztest", display_name: "ZZ Test", initials: "ZT", role: ctl.sa ? "superadmin" : "staff", is_admin: !!ctl.sa, is_superadmin: !!ctl.sa });
  if (p === "/api/settings/dashboard-widgets") {
    if (!ctl.salesVis) return send(res, 404, { detail: "Not Found" });
    return send(res, 200, { readable: true, widgets: [{ key: "sales_report", label: "Sales Report", visibility: ctl.salesVis, default: "super_admin_only", visible_to_me: ctl.salesVis === "staff" || !!ctl.sa }] });
  }
  const q = url.searchParams;
  if (p === "/api/sales-report/by-product" || p === "/api/sales-report/by-agent") {
    const metric = q.get("metric") || "amount";
    log[log.length - 1].metric = metric;
    if (ctl.failMetric === metric) return send(res, 500, { detail: `mock: ${metric} is down` });
    if (ctl.failAll) return send(res, 500, { detail: "mock: everything is down" });
    if (ctl.bad400) return send(res, 400, { detail: ctl.bad400 });
    let periods;
    try { periods = periodsFor(q); } catch (e) { return send(res, 400, { detail: String(e.message) }); }
    // G401 后端原文（454c864e）。
    const basis = metric === "amount" ? "Confirmed bookings only" : metric === "orders" ? "Confirmed bookings only (same as Main Manifest)" : 'Confirmed bookings only (same as Main Manifest). Guests are counted the way the Manifest counts them (a Private "Group of M" ticket counts as M guests)';
    const unit = metric === "amount" ? "USD" : metric === "pax" ? "guests" : "orders";
    const view = p.endsWith("/by-agent") ? "agent" : "product";
    const tree = view === "agent" ? agentTree(metric, periods) : productTree(metric, periods);
    return send(res, 200, { metric, unit, basis, currency: "USD", range: { start: periods[0].start, end: periods[periods.length - 1].end }, periods, view, tree, grand_total: agg(live(), metric, periods) });
  }
  send(res, 404, { detail: "mock: not found" });
}).listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("sales mock on", process.env.MOCK_PORT || 8799));
