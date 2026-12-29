// 模拟后端：Relay list（/dispatch/relay-list，task/relay-print）。只回 relay-pull 加了打印字段的形状（后端 fc 定的键）。
// 控制：POST /__ctl {fail401, fail500, old, many, swap, excel, noExport, partner, noSettings, edit, failPut, reset}
//   swap = 1st Round 多一台 2556：relay 卡司机 ZZ Robert，当天这台车是 Antelope 大巴（大巴司机 ZZ John + 导游 ZZ Olivia）。
//   many = 2nd Round 那台车 40 个客人，一张单要印两页；old = 旧后端，没有 phone / product_short / bus / location_ids / tour_buses；
//   置顶 73：noSettings = 设置接口还没上线（404）；edit = 我有 dispatch.edit；failPut = 存设置 500；reset = 设置回默认。GET /__log。
const http = require("http");
const layoutMock = require("./print-layout-mock");
// 置顶 92 版式设置：ctl.layout = true ⇒ 有 /api/settings/print-layout?page=relay_list；__ctl {layoutReset: true} 清掉存的。
const textStore = {};
function readRaw(req) { return new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c).toString("utf8"))); }); }

// assist：Relay 助理（后端 migrate_v206）——1724 带助理 ZZ Maria、1855（South 的大巴当 relay 车）带助理 ZZ Sam。
const ctl = { fail401: false, fail500: false, old: false, many: false, swap: false, noSettings: false, edit: false, failPut: false, assist: false };
if (process.env.MOCK_CTL) Object.assign(ctl, JSON.parse(process.env.MOCK_CTL));
const log = [];

// ── 置顶 73：Relay list 颜色 + 每张单方向（GET / PUT /api/settings/relay-list，形状照后端 main ee601775）──
const DEFAULT_COLORS = ["#fff605", "#ffc05b", "#83b7e8", "#c5e8b7", "#d9c8f0", "#f6c6d6"];
// 启用的团：当天有的是 3 Antelope（A/B）、1 South Rim（C）、2 West Rim、4 Bryce&Zion；9 Hoover Dam 当天没有（Show all tours 才出）。
const TOURS = [
  { manifest_id: 3, name: "Antelope Canyon", default_color: "#7a6ba8", buses: [{ label: "A", default_color: "#afc0f4" }, { label: "B", default_color: "#db92c8" }] },
  { manifest_id: 1, name: "South Rim", default_color: "#b5de86", buses: [{ label: "C", default_color: "#b5de86" }] },
  { manifest_id: 2, name: "West Rim", default_color: "#6861a6", buses: [] },
  { manifest_id: 4, name: "Bryce&Zion", default_color: "#f4938e", buses: [] },
  { manifest_id: 9, name: "Hoover Dam", default_color: "#d9fbfe", buses: [{ label: "A", default_color: "#d9fbfe" }] },
];
const P = "portrait";
// colors / orientations.relay：[] 或 6 格，null = 那格用默认（同后端）。
const fresh = () => ({ colors: [], tour_colors: {}, orientations: { relay: [], tours: {} } });
let st = fresh();
// 取色顺序同后端：staff 设的字母 → staff 设的 All buses → 纸本字母 → 纸本团 → 团色（mock 里字母的 default_color 已含后三层）。
const defaultColor = (mid, label) => {
  const t = TOURS.find((x) => x.manifest_id === mid);
  const b = t && label && t.buses.find((x) => x.label === label);
  return (b && b.default_color) || (t && t.default_color) || "#c8cdd3";
};
const tourColor = (mid, label) => {
  const tc = st.tour_colors[mid] || {};
  return (label && tc.buses && tc.buses[label]) || tc.all || defaultColor(mid, label);
};
const relayColor = (i) => st.colors[i] || DEFAULT_COLORS[i];
const relayOrient = (i) => st.orientations.relay[i] || P;
const tourOrient = (mid, label) => {
  const to = st.orientations.tours[mid] || {};
  return (label && to.buses && to.buses[label]) || to.all || P;
};
function settingsBody() {
  const entry = (mid, label) => {
    const tc = st.tour_colors[mid] || {};
    const to = st.orientations.tours[mid] || {};
    const set = label ? !!(tc.buses && tc.buses[label]) : !!tc.all;
    const oset = label ? !!(to.buses && to.buses[label]) : !!to.all;
    const c = tourColor(mid, label), d = defaultColor(mid, label);
    return { color: c, default_color: d, header_color: c, header_default_color: d, orientation: tourOrient(mid, label), color_set: set, orientation_set: oset };
  };
  return {
    ...JSON.parse(JSON.stringify(st)),
    defaults: { colors: DEFAULT_COLORS, orientations: { summary: P, relay: [P, P, P, P, P, P] } },
    tours: TOURS.map((t) => ({ manifest_id: t.manifest_id, name: t.name, ...entry(t.manifest_id, null), buses: t.buses.map((b) => ({ label: b.label, ...entry(t.manifest_id, b.label) })) })),
  };
}
// PUT：只改传进来的部分，按团 / 字母合并，null = 回默认（照 9e）。
function merge(patch) {
  const slots = (cur, raw) => { const out = [...cur, ...Array(6 - cur.length).fill(null)]; raw.forEach((v, i) => (out[i] = v)); return out.some(Boolean) ? out : []; };
  if (patch.colors === null) st.colors = [];
  else if (Array.isArray(patch.colors)) st.colors = slots(st.colors, patch.colors);
  for (const [mid, v] of Object.entries(patch.tour_colors || {})) {
    const cur = (st.tour_colors[mid] ||= {});
    if ("all" in v) cur.all = v.all;
    for (const [l, c] of Object.entries(v.buses || {})) (cur.buses ||= {})[l] = c;
  }
  const o = patch.orientations || {};
  if ("summary" in o) st.orientations.summary = o.summary;
  if (Array.isArray(o.relay)) st.orientations.relay = slots(st.orientations.relay, o.relay);
  for (const [mid, v] of Object.entries(o.tours || {})) {
    const cur = (st.orientations.tours[mid] ||= {});
    if ("all" in v) cur.all = v.all;
    for (const [l, x] of Object.entries(v.buses || {})) (cur.buses ||= {})[l] = x;
  }
}

// 形状同后端：客人身上的 bus 带 id（排车行）、没有 manifest_id；car.tour_buses / day_buses 相反，没有 id（routers/relay_pull._BUS_KEYS）。
const BUS = {
  antA: { id: 801, label: "A", tour: "Antelope Canyon", tour_short: "Antelope", sections: [{ name: "LOWER", short: "Lower", color: "#bcd7f0" }, { name: "UPPER", short: "Upper", color: "#f6c7a0" }], driver: "ZZ Luis", guide: "ZZ Scarlett", van: "2056", color: "#c6c8f0" },
  antB: { id: 802, label: "B", tour: "Antelope Canyon", tour_short: "Antelope", sections: [{ name: "Canyon X", short: "CanyonX", color: "#c5e0a5" }], driver: "ZZ Lankun", guide: "ZZ Lankun", van: "2622", color: "#e7a3dc" },
  south: { id: 803, label: "C", tour: "South Rim", tour_short: "South", sections: [], driver: "ZZ Carlos", guide: "ZZ Glenn", van: "1855", color: "#b5de86" },
  west: { id: 804, label: null, tour: "West Rim", tour_short: "West", sections: [], driver: "ZZ Leo", guide: "ZZ Teresa", van: "1456", color: "#6861a6" },
};
const { id: _i, sections: _s, ...SOUTH_BASE } = BUS.south;
const southCar = () => ({ ...SOUTH_BASE, manifest_id: 1 });

const g = (o) => ({ id: 0, order_number: "", name: "ZZ Guest", pax: 2, pickup_time: "4:35 AM", pickup_location: "", location_id: null, hotel: "", tour: "", sent: false, sent_at: null, sent_by: "", relay_status: "", changed: [], ...o });
const rich = (o, extra) => (ctl.old ? g(o) : g({ ...o, ...extra }));

function relayPull(date) {
  const r1 = [
    {
      // 1724：站序 MGM（12）在 Aria（11）前面。
      car: { id: 901, van: "1724", driver: "ZZ Bruce", ...(ctl.assist ? { assistant: "ZZ Maria" } : {}), ...(ctl.old ? {} : { location_ids: [12, 11], tour_buses: [], relay_color: "#fff605" }) },
      guests: [
        rich({ id: 1, order_number: "CHDZZA01", name: "Zed Zane", pickup_location: "Aria Resort", location_id: 11, hotel: "Aria Resort", tour: "Antelope Canyon" }, { phone: "+15550100001", manifest_id: 3, product_short: "Lower", short_tag: "Lower", hotel_short: "Aria", bus: BUS.antA }),
        rich({ id: 2, order_number: "CHDZZA02", name: "Amy Abel", pax: 3, pickup_location: "Aria Resort", location_id: 11, hotel: "Aria Resort", tour: "Antelope Canyon" }, { phone: "+15550100002", manifest_id: 3, product_short: "CanyonX", short_tag: "CanyonX", hotel_short: "Aria", bus: BUS.antB }),
        rich({ id: 3, order_number: "CHDZZM01", name: "Mo Mills", pax: 1, pickup_location: "MGM Grand Hotel", location_id: 12, hotel: "MGM Grand Hotel", tour: "South Rim" }, { phone: "+15550100003", manifest_id: 1, product_short: "South", short_tag: "South", hotel_short: "MGM Grand", bus: BUS.south }),
      ],
    },
    // 1855：当天也是 South C 的大巴，顺路接 Horseshoe。
    {
      car: { id: 902, van: "1855", driver: "ZZ Carlos", ...(ctl.assist ? { assistant: "ZZ Sam" } : {}), ...(ctl.old ? {} : { location_ids: [14], tour_buses: [southCar()] }) },
      guests: [rich({ id: 4, order_number: "CHDZZH01", name: "Hana Hill", pickup_time: "4:50 AM", pickup_location: "Horseshoe Las Vegas", location_id: 14, hotel: "Horseshoe Las Vegas", tour: "Antelope Canyon" }, { phone: "+15550100004", manifest_id: 3, product_short: "Upper", short_tag: "Upper", hotel_short: "Horseshoe", bus: BUS.antA })],
    },
    // 1725：还没存站点，没客人（不印分表，图例照列）。
    { car: { id: 903, van: "1725", driver: "ZZ David", problems: ["Relay car 1725 has no pickup stop"], ...(ctl.old ? {} : { location_ids: [], tour_buses: [] }) }, guests: [] },
    // 2017：排错了，同一台车挂在两个团上（只是打印提示，不挡发送）。
    {
      car: { id: 904, van: "2017", driver: "ZZ Paulie", ...(ctl.old ? {} : { location_ids: [15], tour_buses: [southCar(), { label: null, tour: "Bryce&Zion", tour_short: "BZ", driver: "ZZ Paulie", guide: "ZZ Paulie", van: "2017", color: "#f4938e" }], print_warnings: ["This van is on 2 tour buses today."] }) },
      guests: [rich({ id: 5, order_number: "CHDZZX01", name: "Xi Xu", pickup_time: "4:40 AM", pickup_location: "Wynn Hotel", location_id: 15, hotel: "Wynn Hotel", tour: "South Rim" }, { phone: "+15550100005", manifest_id: 1, product_short: "South", short_tag: "South", hotel_short: "Wynn", bus: BUS.south })],
    },
    // 2556：relay 卡换了人开（ZZ Robert），当天这台车是 Antelope 大巴（ZZ John + ZZ Olivia），抬头只写 relay 卡司机。
    ...(ctl.swap && !ctl.old
      ? [{
          car: { id: 907, van: "2556", driver: "ZZ Robert", location_ids: [16], tour_buses: [{ label: null, tour: "Antelope Canyon", driver: "ZZ John", guide: "ZZ Olivia", van: "2556", manifest_id: 3 }] },
          guests: [rich({ id: 8, order_number: "CHDZZR01", name: "Rita Ray", pickup_time: "4:45 AM", pickup_location: "Bellagio", location_id: 16, hotel: "Bellagio", tour: "Antelope Canyon" }, { phone: "+15550100008", manifest_id: 3, product_short: "Lower", short_tag: "Lower", hotel_short: "Bellagio", bus: BUS.antA })],
        }]
      : []),
    // ctl.noLetter（后端 5dde636d：只有一台车 / 没字母的团也带 bus，并带 id）：1726 的客人去 3 台没字母的大巴——
    // BZ 一台车（2415，Annie 纸本 11/18 Relay 1 那张）、Hoover 两台都没字母也还没排车号（旧键 团|字母|车号 会并成一条，要按 id 分开）。
    ...(ctl.noLetter && !ctl.old
      ? [{
          car: { id: 951, van: "1726", driver: "ZZ Bruce", location_ids: [17], tour_buses: [] },
          guests: [
            rich({ id: 41, order_number: "CHDZZB41", name: "Bo Banks", pickup_time: "4:55 AM", pickup_location: "Venetian", location_id: 17, hotel: "Venetian", tour: "Bryce&Zion" }, { phone: "+15550100041", manifest_id: 7, product_short: "BZ", short_tag: "BZ", hotel_short: "Venetian", bus: { id: 703, label: null, tour: "Bryce&Zion", tour_short: "BZ", sections: [], driver: "ZZ Jimmy", guide: null, van: "2415", color: "#f4938e" } }),
            rich({ id: 42, order_number: "CHDZZH42", name: "Hal Hart", pickup_time: "4:55 AM", pickup_location: "Venetian", location_id: 17, hotel: "Venetian", tour: "Hoover Dam" }, { phone: "+15550100042", manifest_id: 8, product_short: "Hoover", short_tag: "", hotel_short: "Venetian", bus: { id: 701, label: null, tour: "Hoover Dam", tour_short: "Hoover", sections: [], driver: "ZZ Yan", guide: "ZZ Lankun", van: "", color: "#ffe08a" } }),
            rich({ id: 43, order_number: "CHDZZH43", name: "Ida Hart", pickup_time: "4:55 AM", pickup_location: "Venetian", location_id: 17, hotel: "Venetian", tour: "Hoover Dam" }, { phone: "+15550100043", manifest_id: 8, product_short: "Hoover", short_tag: "", hotel_short: "Venetian", bus: { id: 702, label: null, tour: "Hoover Dam", tour_short: "Hoover", sections: [], driver: "ZZ Mia", guide: null, van: "", color: "#ffe08a" } }),
            rich({ id: 44, order_number: "CHDZZH44", name: "Jo Hart", pickup_time: "4:55 AM", pickup_location: "Venetian", location_id: 17, hotel: "Venetian", tour: "Hoover Dam" }, { phone: "+15550100044", manifest_id: 8, product_short: "Hoover", short_tag: "", hotel_short: "Venetian", bus: { id: 701, label: null, tour: "Hoover Dam", tour_short: "Hoover", sections: [], driver: "ZZ Yan", guide: "ZZ Lankun", van: "", color: "#ffe08a" } }),
          ],
        }]
      : []),
  ];
  // ctl.legend（Annie 2026-12-28「为什么会有重复显示」）：BZ F 自己也去接客（relay 卡换了 ZZ Nora 开），车上的客人就坐 BZ F；
  // 另有两台 Hoover 都没字母、没车号，要各列一次。
  if (ctl.legend) {
    const bzF = { label: "F", tour: "Bryce&Zion", tour_short: "BZ", driver: "ZZ Tom", guide: "ZZ Ann", van: "2410", color: "#c9e7b1" };
    const hv = (id, driver) => ({ id, label: null, tour: "Hoover Dam", tour_short: "Hoover", sections: [], driver, guide: null, van: "", color: "#ffe08a" });
    const gu = (id, name, manifest_id, bus) => rich({ id, order_number: `CHDZZD${id}`, name, pickup_time: "4:58 AM", pickup_location: "Venetian", location_id: 17, hotel: "Venetian", tour: bus.tour }, { phone: "+15550100061", manifest_id, product_short: bus.tour_short, short_tag: bus.tour_short, hotel_short: "Venetian", bus });
    r1.push({ car: { id: 961, van: "2410", driver: "ZZ Nora", location_ids: [17], tour_buses: [{ ...bzF, manifest_id: 4 }] },
      guests: [gu(61, "Bea Bell", 4, { ...bzF, id: 811, sections: [] }), gu(62, "Hugo Hale", 9, hv(812, "ZZ Yan")), gu(63, "Iris Hale", 9, hv(813, "ZZ Mia"))] });
  }
  // ctl.fit = { relays, short, long, assist, noVan, landscape }（Annie 2026-12-28 总表图例超出纸）：relays 台接驳车 + 7 台大巴（Antelope 3、BZ 1、Hoover 1、South 2），取代第一轮的车。
  if (ctl.fit) {
    const f = ctl.fit;
    const nm = (x, y) => (f.long ? `ZZ ${x}anderson ${y}` : `ZZ ${x}`);
    const bus = (id, tour, short, label, driver, guide, van, color, manifest_id) => ({ id, manifest_id, label, tour, ...(f.short ? { tour_short: short } : {}), sections: [], driver: nm(driver, "Montgomery"), guide: guide && nm(guide, "Villanueva"), van, color });
    const seven = [
      bus(821, "Antelope Canyon", "Antelope", "A", "Luis", "Scarlett", "2056", "#c6c8f0", 3), bus(822, "Antelope Canyon", "Antelope", "B", "Lankun", null, "2622", "#e7a3dc", 3), bus(823, "Antelope Canyon", "Antelope", "C", "Mia", "Yan", "2457", "#7a6ba8", 3),
      bus(824, "BZ", "BZ", "F", "Jimmy", null, "2415", "#f4938e", 4), bus(825, "HooverDam", "Hoover", "B", "Dana", null, "1955", "#d9fbfe", 9), bus(826, "South Rim", "South", "D", "Carlos", "Glenn", "1855", "#b5de86", 1), bus(827, "South Rim", "South", "E", "Leo", "Teresa", "1456", "#c5e8b7", 1),
    ];
    r1.length = 0;
    for (let i = 0; i < f.relays; i++)
      r1.push({ car: { id: 971 + i, van: f.noVan && i === 0 ? "" : String(1724 + i), driver: nm(["Bruce", "David", "Robert", "Milo", "Owen", "Pete"][i], "Fitzgerald"), ...(f.assist ? { assistant: nm("Maria", "Hernandez") } : {}), location_ids: [30 + i], tour_buses: [], relay_color: DEFAULT_COLORS[i] },
        guests: seven.filter((_, j) => j % f.relays === i).map(({ manifest_id, ...b }, j) => rich({ id: 300 + i * 10 + j, order_number: `CHDZZF${i}${j}`, name: "ZZ Guest", pickup_time: `4:${35 + i * 3} AM`, pickup_location: `ZZ Hotel ${i + 1}`, location_id: 30 + i, hotel: `ZZ Hotel ${i + 1}`, tour: b.tour }, { phone: "+15550100071", manifest_id, product_short: b.tour_short || b.tour, short_tag: "", hotel_short: `ZZ Hotel ${i + 1}`, bus: b })) });
  }
  // ctl.many：true = 40 家酒店各 1 单；数字 = 这么多家（置顶 112 自动压的检查用）。
  const nMany = ctl.many === true ? 40 : Number(ctl.many) || 0;
  const extra = nMany
    ? Array.from({ length: nMany }, (_, i) => rich({ id: 100 + i, order_number: `CHDZZL${String(i).padStart(2, "0")}`, name: `ZZ Long ${i}`, pickup_time: "5:45 AM", pickup_location: `ZZ Hotel ${i}`, location_id: 200 + i, hotel: `ZZ Hotel ${i}`, tour: "West Rim" }, { phone: "+15550100100", manifest_id: 2, product_short: "West", short_tag: "West", hotel_short: `ZZ Hotel ${i}`, bus: BUS.west }))
    : [];
  const r2 = [{ car: { id: 905, van: "1724", driver: "ZZ Bruce", ...(ctl.old ? {} : { location_ids: [11], tour_buses: [] }) }, guests: [rich({ id: 6, order_number: "CHDZZW01", name: "Wes West", pickup_time: "5:40 AM", pickup_location: "Aria Resort", location_id: 11, hotel: "Aria Resort", tour: "West Rim" }, { phone: "+15550100006", manifest_id: 2, product_short: "West", short_tag: "West", hotel_short: "Aria", bus: BUS.west }), ...extra] }];
  // Hoover 自己接（Tour bus pick up）：Relay list 不印。
  const tc = [{ car: { id: 906, van: "1955", driver: "ZZ Dan", tour_name: "HooverDam", bus_label: null }, guests: [g({ id: 7, order_number: "CHDZZHD1", name: "Hoover Guest", pickup_time: "9:15 AM", pickup_location: "Excalibur", tour: "HooverDam" })] }];
  if (!ctl.old) {
    for (const round of [r1, r2]) {
      let n = 0;
      for (const b of round) {
        const tb = b.car.tour_buses || [];
        for (const x of tb) {
          if (x.manifest_id != null) {
            x.color = tourColor(x.manifest_id, x.label);
            x.orientation = tourOrient(x.manifest_id, x.label);
          }
        }
        if (tb.length) b.car.orientation = tb[0].orientation || P;
        else {
          b.car.relay_color = relayColor(n % 6);
          b.car.orientation = relayOrient(n % 6);
          n += 1;
        }
      }
    }
  }
  return {
    ...(ctl.old ? {} : { summary_orientation: ctl.fit?.landscape ? "landscape" : st.orientations.summary || P }),
    run_date: date,
    checked_at: "2026-11-02T20:00:00-08:00",
    round_labels: { relay: { name: "Morning Relay · 1st Round", when: "4:30 - 5:15 AM" }, relay_2: { name: "Morning Relay · 2nd Round", when: "5:40 - 6:30 AM" }, tour_car: { name: "Morning Relay · Tour bus pick up", when: "" } },
    rounds: { relay: r1, relay_2: r2, tour_car: tc },
    need_a_look: [rich({ id: 8, order_number: "CHDZZN01", name: "Nia Nguyen", pickup_time: "4:45 AM", pickup_location: "Circus Circus Hotel", location_id: 16, hotel: "Circus Circus Hotel", tour: "South Rim", reason: "No relay car stops at this hotel in this round" }, { phone: "+15550100008", manifest_id: 1, product_short: "South", short_tag: "South", bus: BUS.south })],
    departure: 3,
  };
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    if (p === "/__log") return send(res, 200, log);
    if (p === "/__ctl") {
      let d = "";
      req.on("data", (c) => (d += c));
      await new Promise((r) => req.on("end", r));
      const body = JSON.parse(d || "{}");
      if (body.reset) st = fresh();
      if (body.layoutReset) layoutMock.reset();
      if (body.layoutReset) for (const k of Object.keys(textStore)) delete textStore[k];
      delete body.reset;
      delete body.layoutReset;
      Object.assign(ctl, body);
      return send(res, 200, ctl);
    }
    if (p === "/auth/login") {
      res.setHeader("Content-Type", "text/html");
      return res.end("LOGIN");
    }
    log.push({ path: p, query: url.search });
    if (ctl.fail401) return send(res, 401, { detail: "Authentication required" });
    if (p === "/api/me") return send(res, 200, { id: 1, username: "zztest", display_name: "ZZ Test", initials: "ZT", role: ctl.partner ? "partner" : "staff", is_admin: false, is_superadmin: false });
    // ⬇ Excel 要 manifests.export（默认有；noExport = 没勾）；partner = 合作公司账号（勾了也不给）。
    if (p === "/api/me/permissions") return send(res, 200, { is_superadmin: false, permissions: [{ code: "dispatch.view", module: "dispatch", wired: true }, ...(ctl.edit ? [{ code: "dispatch.edit", module: "dispatch", wired: true }] : []), ...(ctl.noExport ? [] : [{ code: "manifests.export", module: "manifests", wired: true }])], default_home: null });
    // Relay list ⬇ Excel：ctl.excel = "ok" 回一个 xlsx；"fail" = 400 原话；没设 = 404（后端还没上）。
    if (p === "/api/dispatch/relay-list/excel") {
      if (ctl.excel === "ok") {
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="relay-list-${url.searchParams.get("date")}${url.searchParams.get("car") ? `-car-${url.searchParams.get("car")}` : ""}.xlsx"`,
        });
        return res.end(Buffer.from("PK\u0003\u0004mock-xlsx"));
      }
      if (ctl.excel === "fail") return send(res, 400, { detail: "No relay cars are saved for this day yet." });
      return send(res, 404, { detail: "Not Found" });
    }
    {
      const entry = log[log.length - 1];
      entry.method = req.method;
      const q = Object.fromEntries(url.searchParams);
      if (await layoutMock({ ...ctl, layoutForbidden: !ctl.edit }, p, q, req, res, send, readRaw, entry)) return;
      // 置顶 92 Q5：Relay Splits 当天字号（后端 07 c71452ca：只有 PUT；读跟着 relay-pull）。ctl.textSize = true 才有；ctl.textFail = PUT 400 原话。
      if (p === "/api/dispatch/relay-list/text-size") {
        if (!ctl.textSize || req.method !== "PUT") return send(res, 404, { detail: "Not Found" });
        {
          const b = JSON.parse((await readRaw(req)) || "{}"); entry.body = b;
          if (!ctl.edit) return send(res, 403, { detail: "You do not have permission to edit Dispatch." });
          if (ctl.textFail) return send(res, 400, { detail: ctl.textFail });
          // 置顶 112 Spacing（后端 78 relay-spacing 形状）：ctl.spacing = 新后端；旧后端多一个键就 400。
          const sp = b.text_size?.spacing;
          if (sp !== undefined && !ctl.spacing) return send(res, 400, { detail: "Text size is not valid. Reload the page and try again." });
          if (sp && ((sp.row !== undefined && !(Number.isInteger(sp.row) && sp.row >= 1 && sp.row <= 10)) || (sp.gap !== undefined && !(Number.isInteger(sp.gap) && sp.gap % 2 === 0 && sp.gap >= 2 && sp.gap <= 24)))) return send(res, 400, { detail: "Spacing is not valid." });
          if (ctl.spacing && b.text_size) b.text_size = { ...b.text_size, spacing: b.text_size.spacing ?? {} };
          const prev = textStore[b.sheet]?.history ?? [];
          textStore[b.sheet] = { text_size: b.text_size, history: [{ by: "ZZ Test", at: "Nov 3, 6:00 PM", what: "Text size changed" }, ...prev].slice(0, 5) };
          return send(res, 200, { ok: true, sheet: b.sheet, text_size: textStore[b.sheet].text_size, text_size_history: textStore[b.sheet].history });
        }
      }
    }
    if (p === "/api/settings/relay-list") {
      if (ctl.noSettings) return send(res, 404, { detail: "Not Found" });
      if (req.method === "PUT") {
        let d = "";
        req.on("data", (c) => (d += c));
        await new Promise((r) => req.on("end", r));
        log[log.length - 1].body = JSON.parse(d || "{}");
        log[log.length - 1].method = "PUT";
        if (!ctl.edit) return send(res, 403, { detail: "You do not have permission to edit Dispatch." });
        if (ctl.failPut) return send(res, 500, { detail: "Internal Server Error" });
        merge(log[log.length - 1].body);
        return send(res, 200, { ok: true, ...settingsBody() });
      }
      return send(res, 200, settingsBody());
    }
    if (p === "/api/dispatch/relay-pull") {
      if (ctl.fail500) return send(res, 500, { detail: "Internal Server Error" });
      const body = relayPull(url.searchParams.get("date"));
      // G443：ctl.dayBuses ⇒ 顶层 day_buses = 当天全部大巴（同 car.tour_buses 的字段，没有 sections）；BZ A 故意给两遍（只列一次）。
      if (ctl.dayBuses) {
        const strip = ({ id: _y, sections: _x, ...b }) => b;
        const bz = { label: "A", tour: "Bryce&Zion", tour_short: "BZ", driver: "ZZ Tom", guide: "ZZ Ann", van: "2410", color: "#c9e7b1", manifest_id: 5 };
        body.day_buses = [strip({ ...BUS.west, manifest_id: 2 }), bz, strip({ ...BUS.antB, manifest_id: 3 }), strip({ ...BUS.antA, manifest_id: 3 }), strip({ ...BUS.south, manifest_id: 1 }), { ...bz }];
      }

      // ctl.noBusCar ⇒ 这台车的客人都没有大巴（自己没有色条）。
      if (ctl.noBusCar)
        for (const b of Object.values(body.rounds ?? {}).flat())
          if (b.car?.id === ctl.noBusCar) b.guests = b.guests.map((g) => ({ ...g, bus: null }));

      // 后端 07：summary_text_size[轮] = {sheet, text_size, history}；车上 text_size_sheet（没车号 = null）/ text_size / text_size_history。
      if (ctl.textSize) {
        const EMPTY = { page: {}, columns: {}, rows: {}, ...(ctl.spacing ? { spacing: {} } : {}) };
        const got = (sheet) => textStore[sheet] ?? { text_size: EMPTY, history: [] };
        body.summary_text_size = {};
        for (const rnd of ["relay", "relay_2"]) {
          const sheet = `summary:${rnd}`;
          body.summary_text_size[rnd] = { sheet, text_size: got(sheet).text_size, history: got(sheet).history };
          for (const b of body.rounds?.[rnd] ?? []) {
            const van = (b.car.van || "").trim();
            const cs = van ? `car:${rnd}:${van}` : null;
            Object.assign(b.car, { text_size_sheet: cs, text_size: cs ? got(cs).text_size : EMPTY, text_size_history: cs ? got(cs).history : [] });
          }
        }
      }
      return send(res, 200, body);
    }
    return send(res, 404, { detail: "Not Found" });
  })
  .listen(Number(process.env.MOCK_PORT) || 8799);
