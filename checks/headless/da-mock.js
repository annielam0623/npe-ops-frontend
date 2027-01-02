// 模拟后端：Dispatch Assignments。控制：POST /__ctl；GET /__log。
const http = require("http");
const outcomeMock = require("./outcome-mock");
const staffPerm = require("./staff-perm-mock");
// 截图用：环境变量 MOCK_CTL（JSON）在启动时预设控制项，例 MOCK_CTL='{"completed":true}'（shoot.js 起模拟接口时会带上环境变量）。
const DRIVER_PAGE_OFF = "Driver page is off. Turn it on in Page visibility before sending.";
const GUIDE_PAGE_OFF = "Guide page is off. Turn it on in Page visibility before sending.";
const GUIDE_EXTRA_MAX = 60;
// 135（后端 14，暂定字段 confirm_date）：日子不是「今天」（ctl.mockToday，默认 2026-10-05）又没带对得上的 confirm_date ⇒ 400 字符串 detail。
// detail 原文照后端 b645fe97（docs/interfaces/send-other-day-confirm-2026-11-13.md）。
const NOT_TODAY = (d) => { const t = new Date(d + "T12:00:00Z"); return `This send is for ${t.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" })} (${d}), not today. Confirm that date to send.`; };
function notToday(b) { return b.date !== (ctl.mockToday || "2026-10-05") && b.confirm_date !== b.date; }
const ctl = { marks: false, noticeMarks: {},
  // G491 Hoover Dam 发送块（后端 d4 第二批的字段）：hoover = null 关；{} = 新后端。old = 旧后端（一个新字段都不带）；auto = hoover_auto 原样给（不写 = 开着 08:30）；
  // marks = Hoover 那一份自己的发过记录 {"driver:hr:61": {sent_at, sent_by}}；red = 红卡去掉的排车行；loadFail = 带 tour 的名单 500；
  // noSection = 当天 Tour bus pick up 里没有 Hoover 那一节；late = 打开确认框之后别人发过的；fail / deny = 那一份（driver / guide）发送 502 / 400；bounce = 短信没送到；blockAtSend = 发送那刻才发现红卡。
  hoover: null,
  // 防漏发小改动（2026-12-28）：driverPeople / guidePeople = 整份名单照给（段名照后端原文「Morning Relay · 1st Round」），null = 下面原来的几位。
  driverPeople: null, guidePeople: null, completed: false, saveErr: "", fail401: false, pullStatus: "nothing", dayDelay: 0, failDay: false, altMeta: false, noMeta: false, relaySent: [], relayExtra: false, relayHotels: false, relayLater: [], relayRace: [], relayGone: [], relay409: false, relay502: false, driverFail: false, saveDelay: 0, driverAlt: false, relayBlocked: false, relayOnlyBad: false, relayBlockLate: false, foDraft: false, driverAllOk: false, emptyHoover: false, emptyCards: null,
  // G118 tour_car 轮（Hoover Dam）：tourCar = 这个团当天排了 bus_tour 车、有客人；tourCarNoCar = 排了团但当天一台 bus_tour 车都没排（整块挡住）；
  // tourCarBlocked = 排了车但没司机（这台车挡住，客人进 blocked_cars）。
  // tourCarB2 = 后端已补 car.tour_name / bus_label（B2），并且这个团排了两台车（Bus A / Bus B）。
  tourCar: false, tourCarNoCar: false, tourCarBlocked: false, tourCarB2: false,
  // Farm out（G40）：farmOut = 开着才有 /api/farm-out/*（关着 404，页面和以前一样）；foSendErr = 发通知某一批 500。
  farmOut: false, foSendErr: false,
  // G263 v3（后端 2c 8f951f4c）：foProducts = "multi" ⇒ Seat guests 的 farm_out 带 rate_item_id / product_display_name / product_options
  // （Partner A × West Rim 两个产品，CHDF001 选了 Premium Pass、另两单没选）；"single" ⇒ 只有一个产品、都没选（后端自动用它）；
  // false = 旧后端，没有这几个键。
  foProducts: false,
  // 「谁看得到」开关 farm_out_dispatch（2026-10-25）：默认当已放给所有人（其余检查照旧）；null = 后端还没登记（404，前端按默认只 Super Admin 算）。
  foVis: "staff",
  // G71 编辑锁：lockOther = {by, since, by_me?}（GET 带 edit_lock；by_me 不为 true 时占的时候 409）；lock409 = 只有占的时候 409（GET 不带）；
  // acquireErr = 占的时候 400 的原话；acquireDelay = 占得慢（ms）；hb409 / save409 / copy409 = 那一步 409；
  // timing = {remind_after_s, auto_save_after_s, heartbeat_every_s}（不设 = GET 不带 edit_timing，页面用 600/300/60）。
  lockOther: null, lock409: false, acquireErr: "", acquireDelay: 0, hb409: false, save409: false, copy409: false, timing: null,
  // Take over（lock-takeover 2026-11-27）：superAdmin ⇒ GET edit-lock 的 can_take_over；takeOverChanged = {by, since} ⇒ 下一次接手回 409 holder_changed、
  // 锁换成这个人；hbTaken ⇒ 心跳回 409 lock_taken_over（套两层）。
  takeOverChanged: null, hbTaken: false,
  // CCL 去掉的车留着标红（后端 32 暂定契约，Annie 2026-11-27「Q1选B，Q2选A，动手」）：cclKept ⇒ driver-notice / guide-notice 带 ccl_removed[]
  // （按存着的 ccl_removed 车算），有就 send 回 400 CCL_REMOVED；cclSend400 ⇒ GET 没有、send 时才 400（别人刚存过），之后 GET 也有。
  cclKept: false, cclSend400: false };
if (process.env.MOCK_CTL) Object.assign(ctl, JSON.parse(process.env.MOCK_CTL));
const log = [];
// G266：ctl.marks 开着时，driver-notice / guide-notice 的 people 每行带 sent_at / sent_by / failed_at（照后端 notice_marks）。
function send(res, status, body) {
  if (ctl.marks && body && Array.isArray(body.people) && body.run_date) body = { ...body, people: body.people.map((x) => ({ ...x, ...(ctl.noticeMarks[x.key] || { sent_at: null, sent_by: "", failed_at: null }) })) };
  res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(body)); }
function readRaw(req) { return new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c).toString("utf8"))); }); }
const TODAY = process.env.DA_TODAY || "2026-10-04"; // 截图时设成 2026-10-05，跟发送的「今天」一致
const row = (o) => ({ id: null, shift: "relay", driver_hr_id: null, vehicle_id: null, note: "", manifest_id: null, guide_hr_id: null, bus_label: null,
  driver_name: null, guide_name: null, driver_typed_name: null, guide_typed_name: null, custom_tour_name: null, location_ids: [], ...(ctl.typedHotel ? { pickup_typed: null } : {}), ...o });
// G82（后端 draft，2026-10-16）：2026-10-23 有 3 张 Rezdy Private 订单、3 台 Private 车。ctl.noG82 = 后端没上线（不带订单字段）。
const PRIVATE_DAY = "2026-10-23";
const SEAT_DAY = "2026-11-06";
// Morning Relay 座位提醒（Annie 12-11「A 动手」，preview Ltn97mLqT8NYqnBqtBCY2s v1）：11/03 那种 23 座车接 39 位。
const RELAY_SEAT_DAY = "2026-11-24";
// Morning Relay 填位（Annie 12-13「动手」，preview NUv3d4u5xznXjesDSYQrkt）：截图那三台车 + 那几家酒店。
const RELAY_FILL_DAY = "2026-11-25";
const FILL_LOCS = [["Plaza", 200], ["Circus Circus", 201], ["Westgate", 202], ["Mandalay Bay", 203], ["Horseshoe", 204], ["Virgin", 205], ["Bellagio", 206], ["ZZ Motel", 207], ["ZZ Inn", 208], ["ZZ Farm Hotel", 209], ["ZZ Red Hotel", 210]];
const PRIVATE_SEATS = { 11: null, 14: 14, 15: 24, 16: 56 };
const privateOrders = () => [
  { order_number: "CHDWNB38F", guest_name: "ZZ Test Guest", pax: 4, product: "Private Upper Antelope Canyon", pickup_time: "5:30 AM", pickup_location: ctl.typedHotel ? "Cosmopolitan 5:15 AM" : "Sunset Station", notes: ctl.typedHotel ? "Pickup at Cosmopolitan @6am. ZZ Test guest." : "Pickup Point: Sunset Station at 6:00AM / Main Valet. ZZ Test wheelchair guest." },
  { order_number: "CHDK70GRP", guest_name: "ZZ Test Group", pax: 70, product: "Private Hoover Dam Tour", pickup_time: "8:00 AM", pickup_location: "Excalibur", notes: "Corporate group, meet in the lobby at 7:45 AM." },
  { order_number: "CHDNOCAR1", guest_name: "ZZ Test Nocar", pax: 6, product: "Private Valley of Fire Tour", pickup_time: "8:15 AM", pickup_location: "Venetian", notes: null, skip_match: true },
];
// Keep 过的车（日期|车号），同后端按车记、跟卡的 id 无关。
const keptCars = new Set();
// 每天存的排车
const saved = {
  // G300：存过的一天，CCL 改版去掉两台 Relay 车——951 有备注（kept_for_note，Apply 不删）、952 没备注（照删）；953 改了司机，备注不动。
  "2026-11-03": [
    row({ id: 951, shift: "relay", driver_hr_id: 1, vehicle_id: 10, note: "V please keep these hotels assigned to Bus A", location_ids: [100] }),
    row({ id: 952, shift: "relay_2", driver_hr_id: 2, vehicle_id: 11, location_ids: [101] }),
    row({ id: 953, shift: "relay", driver_hr_id: 4, vehicle_id: 12, note: "ZZ note stays", location_ids: [102] }),
  ],
  // CCL 去掉的车（后端 32）：961 Relay、962 West Rim Bus B 被 CCL 去掉（kept ⇒ 留着标红），963 改了司机。
  "2026-11-04": [
    row({ id: 961, shift: "relay", driver_hr_id: 1, vehicle_id: 10, location_ids: [100] }),
    row({ id: 962, shift: "bus_tour", manifest_id: 3, driver_hr_id: 2, vehicle_id: 13, bus_label: "B", location_ids: [102] }),
    row({ id: 963, shift: "relay", driver_hr_id: 4, vehicle_id: 12, location_ids: [101] }),
    // 964：staff 自己加的、CCL 从没有过（后端 32 removed reason not_in_ccl）⇒ Apply 留着、不红、条上不列。
    row({ id: 964, shift: "relay_2", driver_hr_id: 5, vehicle_id: null, location_ids: [101] }),
  ],
  // CCL 只替换、下面标注（Annie 2026-11-29「CCL更改任何信息只替换并在下面标注改了什么，staff保存后提示就消失」+ Q3 A）：
  // 971 West Rim：导游 PAM → GIA（changed）、司机 JOHNNY 对不上（kept FREDDY）、车空着（kept 2056）；酒店 / 备注 / 座位 / 字母不动。
  // 972 Relay：车空着 → CCL 填 1328（Filled by CCL）。973 relay_2 staff 自己加的（not_in_ccl）。974 有备注、CCL 去掉（红、留着）。
  "2026-11-09": [
    row({ id: 971, shift: "bus_tour", manifest_id: 3, driver_hr_id: 1, guide_hr_id: 6, vehicle_id: 11, bus_label: "B", note: "ZZ Test card note", location_ids: [101, 102], seat_adjustment: -1 }),
    row({ id: 972, shift: "relay", driver_hr_id: 4, vehicle_id: null, location_ids: [100] }),
    row({ id: 973, shift: "relay_2", driver_hr_id: 5, vehicle_id: null, location_ids: [101] }),
    row({ id: 974, shift: "relay", driver_hr_id: 2, vehicle_id: 13, note: "ZZ Test relay note", location_ids: [102] }),
  ],
  "2026-10-05": [
    row({ id: 801, shift: "relay", driver_hr_id: 1, vehicle_id: 10, location_ids: [100, 101] }),
    row({ id: 802, shift: "bus_tour", manifest_id: 3, driver_hr_id: 2, guide_hr_id: 2, vehicle_id: 11, bus_label: "A", location_ids: [102] }),
    row({ id: 803, shift: "bus_tour", manifest_id: 3, driver_hr_id: 2, vehicle_id: 11, bus_label: "A", location_ids: [102] }),
  ],
  "2026-10-06": [],
  "2026-10-07": [row({ id: 901, shift: "relay", driver_hr_id: 1, vehicle_id: 10, location_ids: [100] })],
  // Seat guests：West Rim 两台车（A / B），Hoover Dam 一台车。
  "2026-10-09": [
    row({ id: 1101, shift: "bus_tour", manifest_id: 3, driver_hr_id: 2, vehicle_id: 11, bus_label: "A", location_ids: [102] }),
    row({ id: 1102, shift: "bus_tour", manifest_id: 3, driver_hr_id: 4, vehicle_id: 12, bus_label: "B", location_ids: [101] }),
    row({ id: 1103, shift: "bus_tour", manifest_id: 4, driver_hr_id: 5, vehicle_id: 10, bus_label: null, location_ids: [] }),
  ],
  // 按人数开车窗（G29 第 3 条）：West Rim 存了三台、只要两台（B 没人坐 ⇒ 标黄）；Hoover Dam 没车、要一台（补开）。
  "2026-10-10": [
    row({ id: 1201, shift: "bus_tour", manifest_id: 3, driver_hr_id: 2, vehicle_id: 11, bus_label: "A", location_ids: [102] }),
    row({ id: 1202, shift: "bus_tour", manifest_id: 3, driver_hr_id: 4, vehicle_id: 12, bus_label: "B", location_ids: [101] }),
    row({ id: 1203, shift: "bus_tour", manifest_id: 3, driver_hr_id: 5, vehicle_id: 10, bus_label: "C", location_ids: [101] }),
  ],
};
// resetDay（日期）：那天的排车回到上面这份（sendHold 要 10-05 的 801 / 802 原样；整套前面的检查重存过会换 id、换顺序）。
const SAVED_PRISTINE = JSON.stringify(saved);
saved[PRIVATE_DAY] = [
  row({ id: 3001, shift: "private_tour", driver_hr_id: 5, vehicle_id: 14, custom_tour_name: "ZZ Test Charter", order_number: null, order_number_set_by_staff: false }),
  row({ id: 3002, shift: "private_tour", driver_hr_id: 4, vehicle_id: 16, order_number: null, order_number_set_by_staff: false }),
  row({ id: 3003, shift: "private_tour", driver_hr_id: 1, vehicle_id: 15, order_number: null, order_number_set_by_staff: false }),
];
// Private Tour 手填酒店 preview（2026-12-27，只截图用）：ctl.typedHotel ⇒ 10-23 多一台 West Rim 大巴（对比用）、
// 3003 已排 Wynn Hotel；3001 / 3002 没酒店；那天 Add hotel 列真实一点的 Las Vegas 酒店。
// da-test typedHotel 段：POST /__ctl {typedHotel:true, typedHotelReset:true} 运行中换成这份；{typedHotel:false, typedHotelReset:true} 换回原来的三台。
const PRIVATE_PRISTINE = JSON.stringify(saved[PRIVATE_DAY]);
const typedHotelRows = () => [
  row({ id: 3101, shift: "bus_tour", manifest_id: 3, driver_hr_id: 2, guide_hr_id: 6, vehicle_id: 13, bus_label: null, location_ids: [101, 102] }),
  row({ id: 3001, shift: "private_tour", driver_hr_id: 5, guide_hr_id: 6, vehicle_id: 14, custom_tour_name: "ZZ Test Charter", order_number: null, order_number_set_by_staff: false }),
  row({ id: 3002, shift: "private_tour", driver_hr_id: 4, guide_hr_id: 2, vehicle_id: 16, order_number: "CHDK70GRP", order_number_set_by_staff: false }),
  row({ id: 3003, shift: "private_tour", driver_hr_id: 1, guide_typed_name: "ZZ Test Guide", vehicle_id: 15, order_number: "CHDK70GRP", order_number_set_by_staff: false, location_ids: [111] }),
].map((r) => ({ ...r, pickup_typed: null }));
if (ctl.typedHotel) saved[PRIVATE_DAY] = typedHotelRows();
// 后端 pt-typed-hotel §3：CHDWNB38F 对不上名单 ⇒ typed 原文；另两张对上名单（Excalibur / Venetian）。
const TYPED_SUGGEST = { CHDWNB38F: { location_id: null, typed: "Cosmopolitan 5:15 AM" }, CHDK70GRP: { location_id: 100, typed: null }, CHDNOCAR1: { location_id: 113, typed: null } };
const TYPED_LOCS = [[100, "Excalibur"], [101, "MGM Grand"], [102, "Treasure Island"], [105, "Aria"], [111, "Wynn Hotel"], [112, "Bellagio Hotel"], [113, "Venetian"], [114, "Caesars Palace"], [115, "Paris Las Vegas"], [116, "Planet Hollywood"], [117, "Mandalay Bay"], [118, "Luxor"], [119, "New York-New York"], [120, "Flamingo"], [121, "Harrah's"], [122, "The LINQ Hotel"], [123, "Circus Circus"], [124, "Sahara"]]
  .map(([id, name]) => ({ id, name, active: true, is_tour_bus: true, is_shuttle: false, ...(id === 102 ? { is_tour_departure: true } : {}) }))
  .concat([{ id: 104, name: "St George – Main St", active: true, is_tour_bus: false, is_shuttle: true }]);
// ⑦ Not enough seats：relay 一台（2010，5 座，不出这一条）；West Rim A 少 3 座、B 有 19 空位、C 没填座位数；Hoover 一台少 2 座。
saved[SEAT_DAY] = [
  row({ id: 4101, shift: "relay", driver_hr_id: 1, vehicle_id: 20, location_ids: [100] }),
  row({ id: 4102, shift: "bus_tour", manifest_id: 3, driver_hr_id: 2, guide_hr_id: 2, vehicle_id: 17, bus_label: "A", location_ids: [102] }),
  row({ id: 4103, shift: "bus_tour", manifest_id: 3, driver_hr_id: 4, guide_hr_id: 6, vehicle_id: 18, bus_label: "B", location_ids: [101] }),
  row({ id: 4104, shift: "bus_tour", manifest_id: 3, driver_hr_id: 5, guide_hr_id: 6, vehicle_id: 10, bus_label: "C", location_ids: [101] }),
  row({ id: 4105, shift: "bus_tour", manifest_id: 4, driver_hr_id: 3, guide_hr_id: 6, vehicle_id: 19, bus_label: null, location_ids: [100] }),
];
// Morning Relay 座位提醒：1st Round 2207（23 座）39 位 ⇒ 少 16；2211（14 座）11 位够；2215 没填座位数 30 位 ⇒ 不出。
// 2nd Round 2207 20 位够（两轮分开）；2219（10 座）和 2211 都排了 MGM：split() 把 12 位全给后面的 2211 ⇒ 都不出。
saved[RELAY_SEAT_DAY] = [
  row({ id: 5101, shift: "relay", driver_hr_id: 1, vehicle_id: 21, location_ids: [100, 101] }),
  row({ id: 5102, shift: "relay", driver_hr_id: 2, vehicle_id: 22, location_ids: [102] }),
  row({ id: 5106, shift: "relay", driver_hr_id: 3, vehicle_id: 23, location_ids: [103] }),
  row({ id: 5103, shift: "relay_2", driver_hr_id: 1, vehicle_id: 21, location_ids: [100] }),
  row({ id: 5104, shift: "relay_2", driver_hr_id: 4, vehicle_id: 24, location_ids: [101] }),
  row({ id: 5105, shift: "relay_2", driver_hr_id: 5, vehicle_id: 22, location_ids: [101] }),
];
// 填位：1st 1725（15 座）11 位 4 free；1328（14 座）14 位 Full；2719（14 座）17 位 3 short；2215 没座位数；没选车；
// Farm out、CCL 红卡、没酒店的不出。2nd 1725 7 位（一位认不出酒店，只算总数）；1328 0 位；2719 relay-pull 里没有 ⇒ 只灰字座位。
saved[RELAY_FILL_DAY] = [
  row({ id: 6101, shift: "relay", driver_hr_id: 4, vehicle_id: 31, location_ids: [200, 201, 202] }),
  row({ id: 6102, shift: "relay", driver_hr_id: 1, vehicle_id: 32, location_ids: [203, 204, 205] }),
  row({ id: 6103, shift: "relay", driver_hr_id: 2, vehicle_id: 33, location_ids: [100, 206] }),
  row({ id: 6104, shift: "relay", driver_hr_id: 3, vehicle_id: 34, location_ids: [207] }),
  row({ id: 6105, shift: "relay", driver_hr_id: 5, vehicle_id: null, location_ids: [208] }),
  row({ id: 6106, shift: "relay", driver_hr_id: null, vehicle_id: 35, location_ids: [209], farm_out: true }),
  row({ id: 6107, shift: "relay", driver_hr_id: null, vehicle_id: 36, location_ids: [210], ccl_removed: true }),
  row({ id: 6108, shift: "relay", driver_hr_id: null, vehicle_id: 37, location_ids: [] }),
  row({ id: 6111, shift: "relay_2", driver_hr_id: 4, vehicle_id: 31, location_ids: [200, 201, 202] }),
  row({ id: 6112, shift: "relay_2", driver_hr_id: 1, vehicle_id: 32, location_ids: [203] }),
  row({ id: 6113, shift: "relay_2", driver_hr_id: 2, vehicle_id: 33, location_ids: [100] }),
];
// Relay 助理（Annie 2026-12-15「动手」，后端 migrate_v206）：12-16 1st Round 三台——7101 FREDDY + 助理 GIA（2）；
// 7102 JOHNNY 勾了没选人；7103 BOB 没勾；2nd Round 7104 FREDDY 勾了、助理已从 HR 删掉（只剩 assistant_name）；7105 West Rim 团车。
const ASSIST_DAY = "2026-12-16";
saved[ASSIST_DAY] = [
  row({ id: 7101, shift: "relay", driver_hr_id: 1, vehicle_id: 10, location_ids: [100], needs_assistant: true, assistant_hr_id: 2, assistant_typed_name: null, assistant_name: null }),
  row({ id: 7102, shift: "relay", driver_hr_id: 4, vehicle_id: 12, location_ids: [101], needs_assistant: true, assistant_hr_id: null, assistant_typed_name: null, assistant_name: null }),
  row({ id: 7103, shift: "relay", driver_hr_id: 5, vehicle_id: 11, location_ids: [102], needs_assistant: false, assistant_hr_id: null, assistant_typed_name: null, assistant_name: null }),
  row({ id: 7104, shift: "relay_2", driver_hr_id: 1, vehicle_id: 10, location_ids: [100], needs_assistant: true, assistant_hr_id: null, assistant_typed_name: null, assistant_name: "OLD GUIDE" }),
  row({ id: 7105, shift: "bus_tour", manifest_id: 3, driver_hr_id: 2, guide_hr_id: 6, vehicle_id: 13, bus_label: "A", location_ids: [102], needs_assistant: false, assistant_hr_id: null, assistant_typed_name: null, assistant_name: null }),
];
// G71 编辑锁专用：10-20 两轮各一台；10-21 空、照抄 10-20；10-22 只有 1st Round（Copy 1st Round）。
saved["2026-10-20"] = [
  row({ id: 2001, shift: "relay", driver_hr_id: 1, vehicle_id: 10, location_ids: [100] }),
  row({ id: 2002, shift: "relay_2", driver_hr_id: 5, vehicle_id: 12, location_ids: [101] }),
];
saved["2026-10-22"] = [row({ id: 2201, shift: "relay", driver_hr_id: 1, vehicle_id: 10, location_ids: [100] })];
// 2026-10-16 紧急：按已选车的座位数开车窗（不再只看 guests_per_bus）。59 人、Bus A 选了 59 座的 1960（id 13）⇒ 不该冒出 Bus B。
saved["2026-10-17"] = [row({ id: 2301, shift: "bus_tour", manifest_id: 3, driver_hr_id: 2, vehicle_id: 13, bus_label: "A", location_ids: [102] })];
// Farm out（G40）：10-18 = West Rim Bus A + Bus B（Farm out，转给 Partner A）；10-19 = 两台普通车（点 Farm out 键用）。
saved["2026-10-18"] = [
  row({ id: 2401, shift: "bus_tour", manifest_id: 3, driver_hr_id: 2, vehicle_id: 11, bus_label: "A", location_ids: [102] }),
  row({ id: 2402, shift: "bus_tour", manifest_id: 3, bus_label: "B", farm_out: true, partner_id: 1, partner_name: "Partner A" }),
];
saved["2026-10-19"] = [
  row({ id: 2501, shift: "bus_tour", manifest_id: 3, driver_hr_id: 2, vehicle_id: 11, bus_label: "A", location_ids: [102] }),
  row({ id: 2502, shift: "bus_tour", manifest_id: 3, driver_hr_id: 4, vehicle_id: 12, bus_label: "B", location_ids: [101] }),
];
// Shuttle 站人数 + Relay 酒店统计（Annie 12-26「dispatch动手」）：ctl.pv1225 ⇒ 10-19 另有 1st Round 一台（Excalibur、MGM）、2nd Round 一台（Excalibur）。
// 启动时（MOCK_CTL）和 POST /__ctl 时都按 pv1225 加 / 去掉这两台。
function applyPv1225() {
  saved["2026-10-19"] = saved["2026-10-19"].filter((r) => r.id !== 2503 && r.id !== 2504);
  if (ctl.pv1225) saved["2026-10-19"].push(row({ id: 2503, shift: "relay", driver_hr_id: 1, vehicle_id: 10, location_ids: [100, 101] }), row({ id: 2504, shift: "relay_2", driver_hr_id: 5, vehicle_id: 12, location_ids: [100] }));
}
applyPv1225();
const FO_SENT = "2026-10-16T01:12:00+00:00";
const foFarm = (o) => ({ partner_id: 1, partner_location_id: null, checkin_time: null, checkin_time_set_by_staff: false, depart_time: null, depart_time_set_by_staff: false,
  payable_amount: null, payable_set_by_staff: false, payable_changed_by: null, payable_changed_at: null, notice_sent_at: null, notice_sent_by: null, ...o });
const foOrders = [
  { order_number: "CHDA001", name: "ZZ Test Ours", pax: 3, guest_ids: [20], pickup_time: "6:30 AM", pickup_location: "TI", bus_label: "A", staff: false, ota_conf_number: "CHDA001", adult: 3, child: 0, infant: 0, farm_out: null },
  { order_number: "CHDF001", name: "ZZ Test Sent", pax: 3, guest_ids: [21, 22], pickup_time: "6:40 AM", pickup_location: "Bellagio", bus_label: "B", staff: true, ota_conf_number: "GYG-7731042", adult: 2, child: 1, infant: 0,
    farm_out: foFarm({ partner_location_id: 1, checkin_time: "06:40", depart_time: "06:50", payable_amount: 305, notice_sent_at: FO_SENT, notice_sent_by: "Annie" }) },
  { order_number: "CHDF002", name: "ZZ Test Two", pax: 3, guest_ids: [23], pickup_time: "6:40 AM", pickup_location: "Venetian", bus_label: "B", staff: true, ota_conf_number: "CHDF002", adult: 2, child: 0, infant: 1,
    farm_out: foFarm({ partner_location_id: 2, checkin_time: "06:45", checkin_time_set_by_staff: true, depart_time: "06:55", depart_time_set_by_staff: true, payable_amount: 200, payable_set_by_staff: true, payable_changed_by: "Annie", payable_changed_at: "2026-10-16T00:58:00+00:00" }) },
  { order_number: "CHDF003", name: "ZZ Test Three", pax: 1, guest_ids: [24], pickup_time: "6:40 AM", pickup_location: "Venetian", bus_label: "B", staff: true, ota_conf_number: "VTR-118230", adult: 1, child: 0, infant: 0,
    farm_out: foFarm({ payable_amount: 105 }) },
];
const FO_PRISTINE = JSON.stringify(foOrders);
// G263 v3：Partner A × West Rim 的产品（后端 product_options：只有名字没有价；价钱只给 PATCH 算应付用）。
const FO_PRODUCTS = {
  multi: [{ id: 701, display_name: "West Rim Premium Pass - Partner A", prices: { adult: 98, child: 98 } }, { id: 702, display_name: "West Rim Admission Only - Partner A", prices: { adult: 83, child: 83 } }],
  single: [{ id: 801, display_name: "West Rim VOF-H/D - Partner A", prices: { adult: 70, child: 70 } }],
};
const foRateItem = {};
function foProductFields(o) {
  const list = FO_PRODUCTS[ctl.foProducts];
  if (!list || !o.farm_out) return {};
  const id = o.order_number in foRateItem ? foRateItem[o.order_number] : ctl.foProducts === "multi" && o.order_number === "CHDF001" ? 701 : null;
  const chosen = list.find((x) => x.id === id) ?? null;
  return { rate_item_id: id, product_display_name: chosen?.display_name ?? null, product_options: list.map(({ id, display_name }) => ({ id, display_name })) };
}
const FO_LOCS = [
  { id: 1, hotel_name: "Bellagio", spot: "Underground South Tour Lobby", address: "3600 S Las Vegas Blvd", map_link: "https://goo.gl/maps/x", sort_order: 1 },
  { id: 2, hotel_name: "Venetian", spot: "Ground Transportation Area", address: "3355 S Las Vegas Blvd", map_link: "https://goo.gl/maps/y", sort_order: 2 },
];
// 每天排班的版本：存 / 照抄 / 别人存（ctl otherSave）一次加 1。
const versions = {};
const ver = (d) => `v${versions[d] ?? 1}`;
const bump = (d) => { versions[d] = (versions[d] ?? 1) + 1; };
let tokenSeq = 0;
let sectionSeq = 0;
const LOCK_409 = "veronica is editing this day (since 10:05 AM). You can look, but you cannot change it until they save or leave.";
// Seat guests（GET /api/dispatch/seating）：只有 2026-10-09 有名单。auto = 自动分车会放的那台车。
const seatOrders = [
  { order_number: "SG1", name: "ZZ Test Alpha", pax: 2, guest_ids: [1, 2], pickup_time: "6:30 AM", pickup_location: "TI", auto: "A" },
  { order_number: "SG2", name: "ZZ Test Bravo", pax: 2, guest_ids: [3, 4], pickup_time: "6:30 AM", pickup_location: "TI", auto: "A" },
  { order_number: "SG3", name: "ZZ Test Charlie", pax: 3, guest_ids: [5, 6, 7], pickup_time: "6:40 AM", pickup_location: "Bellagio", auto: "B" },
  { order_number: "SG4", name: "ZZ Test Delta", pax: 2, guest_ids: [8, 9], pickup_time: "6:40 AM", pickup_location: "Bellagio", auto: null },
].map((o, i) => ({ ...o, bus_label: o.auto, staff: false, tour_types: [["upper_antelope"], ["lower_antelope"], ["upper_antelope"], []][i], tour_type: [["upper_antelope"], ["lower_antelope"], ["upper_antelope"], []][i][0] ?? null }));
// 置顶 72 追加（酒店胶囊 + A–Z）：POST /__ctl {pillDemo:true} ⇒ 2026-10-09 换成下面这份（两台 14 座，故意不按顺序给）。
const pillOrders = [
  ["PD1", "ZZ Test Kim", 2, "Wynn", "A"], ["PD2", "ZZ Test Lee", 3, "Circus Circus", "A"], ["PD3", "ZZ Test Adams", 2, "Wynn", "A"], ["PD4", "ZZ Test Moss", 1, "Bellagio", "A"],
  ["PD5", "ZZ Test Park", 2, "Aria", "B"], ["PD6", "ZZ Test Nash", 4, "Mandalay Bay", "B"], ["PD7", "ZZ Test Cole", 3, "Aria", "B"], ["PD8", "ZZ Test Ford", 2, "Bellagio", "B"],
  ["PD9", "ZZ Test Gray", 2, "Excalibur", null], ["PD10", "ZZ Test Hale", 1, "", null],
].map(([order_number, name, pax, hotel, bus], i) => ({ order_number, name, pax, guest_ids: Array.from({ length: pax }, (_, k) => 100 + i * 10 + k), pickup_time: "6:30 AM", pickup_location: hotel || null, auto: bus, bus_label: bus, staff: false, tour_types: [], tour_type: null }));
function seating(date) {
  // ⑦ Not enough seats（Annie 2026-11-27 QS1 A）：SEAT_DAY 的座位表。A 17 位（2077 = 14 座）、B 21 位（2088 = 40 座）、C 30 位（768 没填座位数）；Hoover 一台 12 位（2099 = 10 座）。
  // G432（Annie 2026-12-09）：ctl.g432 = "fit" / "short" ⇒ 后端新字段（座位 = 团的人 + max(去程, 回程)）。
  // Bus A（2077 改成 19 座）同 12-10 South Rim：团 15 + 去程 2 + 2 + 回程 1 ⇒ pax 20、座位 19；Hoover 一台（single）pax 12、
  // 座位 10（fit）/ 11（short），single 下 buses[0].pax / seats_used 都是 0（后端口径），只能看 tour 级 seats_used。
  if (date === SEAT_DAY && ctl.g432) {
    const o = (n, label, pax, kind) => ({ order_number: `SS${n}`, name: `ZZ Test Seat ${n}`, pax, guest_ids: [9000 + n], pickup_time: "6:30 AM", pickup_location: "TI", bus_label: label, staff: false, tour_types: [], tour_type: null,
      seat_tour: kind === "tour" ? pax : 0, seat_inbound: kind === "in" ? pax : 0, seat_outbound: kind === "out" ? pax : 0 });
    const orders = [o(1, "A", 15, "tour"), o(4, "A", 2, "out"), o(5, "A", 2, "out"), o(6, "A", 1, "in"), o(2, "B", 21, "tour"), o(3, "C", 30, "tour")];
    const seatsOn = (l) => { const m = orders.filter((x) => x.bus_label === l); const t = (k) => m.reduce((n, x) => n + x[k], 0); return t("seat_tour") + Math.max(t("seat_inbound"), t("seat_outbound")); };
    const bus = (label, van, seats) => ({ label, van, seats, capacity: seats ?? 54, pax: orders.filter((x) => x.bus_label === label).reduce((n, x) => n + x.pax, 0), seats_used: seatsOn(label) });
    const hoover = ctl.g432 === "short" ? 11 : 10;
    return { run_date: date, tours: [
      { manifest_id: 3, title: "West Rim Bus Tour", name: "West Rim", uploaded: true, mode: "lettered", guests_per_bus: 54, pax: 71, seats_used: 70, buses: [bus("A", "2077", 19), bus("B", "2088", 40), bus("C", "768", null)], orders },
      { manifest_id: 4, title: "Hoover Dam", name: "Hoover Dam", uploaded: true, mode: "single", guests_per_bus: 54, pax: 12, seats_used: hoover, buses: [{ label: null, van: "2099", seats: 10, capacity: 10, pax: 0, seats_used: 0 }], orders: [] },
    ] };
  }
  if (date === SEAT_DAY) {
    const o = (n, label, pax) => ({ order_number: `SS${n}`, name: `ZZ Test Seat ${n}`, pax, guest_ids: [9000 + n], pickup_time: "6:30 AM", pickup_location: "TI", bus_label: label, staff: false, tour_types: [], tour_type: null });
    const orders = [o(1, "A", 17), o(2, "B", 21), o(3, "C", 30)];
    const bus = (label, van, seats) => ({ label, van, seats, capacity: seats ?? 54, pax: orders.filter((x) => x.bus_label === label).reduce((n, x) => n + x.pax, 0) });
    return { run_date: date, tours: [
      { manifest_id: 3, title: "West Rim Bus Tour", name: "West Rim", uploaded: true, mode: "lettered", guests_per_bus: 54, pax: 68, buses: [bus("A", "2077", 14), bus("B", "2088", 40), bus("C", "768", null)], orders },
      { manifest_id: 4, title: "Hoover Dam", name: "Hoover Dam", uploaded: true, mode: "single", guests_per_bus: 54, pax: 12, buses: [{ label: null, van: "2099", seats: 10, capacity: 10, pax: 12 }], orders: [] },
    ] };
  }
  if (ctl.pillDemo && date === "2026-10-09") {
    const bus = (label, van) => ({ label, van, seats: 14, capacity: 14, pax: pillOrders.filter((o) => o.bus_label === label).reduce((n, o) => n + o.pax, 0) });
    return { run_date: date, tours: [{ manifest_id: 3, title: "West Rim Bus Tour", name: "West Rim", uploaded: true, mode: "lettered", guests_per_bus: 14, pax: 22, buses: [bus("A", "768"), bus("B", "1328")], orders: pillOrders.map(({ auto, ...o }) => o) }] };
  }
  if (date === "2026-10-18") {
    // Farm out 车不限座：capacity null（后端第三版接口）。
    const bus = (label, van) => ({ label, van, seats: label === "B" ? null : 14, capacity: label === "B" ? null : 14, pax: foOrders.filter((o) => o.bus_label === label).reduce((n, o) => n + o.pax, 0), ...(label === "B" ? { farm_out: true, partner_name: "Partner A" } : {}) });
    const onB = foOrders.filter((o) => o.bus_label === "B").reduce((n, o) => n + o.pax, 0);
    return { run_date: date, tours: [{ manifest_id: 3, title: "West Rim Bus Tour", name: "West Rim", uploaded: true, mode: "lettered", guests_per_bus: 14, pax: 10, pax_farm_out: onB, pax_ours: 10 - onB,
      buses: [bus("A", "2056"), bus("B", "")], orders: foOrders.map((o) => { const c = JSON.parse(JSON.stringify(o)); if (c.farm_out) Object.assign(c.farm_out, foProductFields(o)); return c; }) }] };
  }
  if (date !== "2026-10-09") return { run_date: date, tours: [{ manifest_id: 3, title: "West Rim Bus Tour", name: "West Rim", uploaded: false, mode: "lettered", guests_per_bus: 4, pax: 0, buses: [], orders: [] }] };
  // G388：ctl.seatDrivers ⇒ buses[] 带 driver（后端新加；A = FREDDY，B 没排司机 = ""）。
  const bus = (label, van) => ({ label, van, seats: 4, capacity: 4, pax: seatOrders.filter((o) => o.bus_label === label).reduce((n, o) => n + o.pax, 0), ...(ctl.seatDrivers ? { driver: label === "A" ? "FREDDY" : "" } : {}) });
  return { run_date: date, tours: [
    { manifest_id: 3, title: "West Rim Bus Tour", name: "West Rim", uploaded: true, mode: "lettered", guests_per_bus: 4, pax: 9,
      // foDraft：没字母、没选合作公司的 Farm out 草稿车（后端 draft-save：label null、capacity null、pax 0、排最后）。
      buses: [bus("A", "768"), bus("B", "1328"), ...(ctl.foDraft ? [{ label: null, van: "", seats: null, capacity: null, pax: 0, farm_out: true, partner_id: null, partner_name: "" }] : [])], orders: seatOrders.map(({ auto, ...o }) => o) },
    { manifest_id: 4, title: "Hoover Dam", name: "Hoover Dam", uploaded: true, mode: "single", guests_per_bus: 50, pax: 5,
      buses: [{ label: null, van: "771", seats: null, capacity: 50, pax: 5 }], orders: [] },
  ] };
}
const drivers = [
  { id: 1, name: "FREDDY", initials: "FL", license_state: "ok", license_days: null, license_blocked: false, position: "driver", assignments: ["morning_relay"] },
  { id: 2, name: "GIA", initials: "GA", license_state: "soon", license_days: 5, license_blocked: false, position: "both", assignments: [] },
  { id: 3, name: "OLD JOE", initials: "", license_state: "expired", license_days: null, license_blocked: true, position: "driver", assignments: [] },
  { id: 4, name: "Bruce O", initials: "BO", license_state: "ok", license_days: null, license_blocked: false, position: "driver", assignments: ["bus_tour"] },
  { id: 5, name: "Bruce W", initials: "BW", license_state: "ok", license_days: null, license_blocked: false, position: "driver", assignments: [] },
];
// G192 司机 / 导游名单（后端 2e dispatch_roster.py）：ctl.roster = "on" 才有接口（默认关 = 404，后端没上线）、"403" = GET 403；
// ctl.rosterVis = 开关 dispatch_roster 的档（null = 没登记）；ctl.rosterPost403 = POST 403。新加的人不进 day() 的下拉（证明页面自己加）。
const PHONES = { 1: "(702) 555-0101", 2: "(702) 555-0117", 3: null, 4: "(725) 555-0122", 5: "(702) 555-0135", 6: "(702) 555-0144" };
const rosterExtra = [];
// 名单编辑（Annie 2026-11-03「Dispatch名单编辑-动手」）：ctl.rosterEdit = true ⇒ GET 带 can_edit、有 PUT /api/dispatch/roster/{id}。
// 改过的名字 / 电话只进名单，不进 day()（证明排车页自己换名字）。
const rosterEdits = {};
function applyRosterEdit(p) {
  const e = rosterEdits[p.id];
  return e ? { ...p, ...e } : p;
}
function roster() {
  const base = rosterBase();
  return {
    drivers: base.drivers.map(applyRosterEdit),
    guides: base.guides.map(applyRosterEdit),
    ...(ctl.rosterEdit ? { can_edit: true } : {}),
  };
}
// 同后端 dispatch_roster.phone_key()：只留数字，正好 10 位前面补 1，其余照完整数字（409 判重用）。
function rosterPhoneKey(v) {
  const d = String(v || "").replace(/\D/g, "");
  return d.length === 10 ? "1" + d : d;
}
function rosterBase() {
  const ds = drivers.map((d) => ({ id: d.id, name: d.name, phone: PHONES[d.id], type: d.position === "both" ? "both" : "driver" }));
  const gs = [{ id: 2, name: "GIA", phone: PHONES[2], type: "both" }, { id: 6, name: "PAM", phone: PHONES[6], type: "guide" }];
  // 后端 2026-12-15 起电话一律存成 +1XXXXXXXXXX：rosterPlus1 ⇒ 多两个司机，一个 +1 美国号、一个末 10 位相同的英国号（只是号码不同的两个人）。
  if (ctl.rosterPlus1) ds.push({ id: 301, name: "ZZ Test PlusOne", phone: "+17025550188", type: "driver" }, { id: 302, name: "ZZ Test Intl", phone: "+447025550188", type: "driver" });
  return { drivers: [...ds, ...rosterExtra.filter((p) => p.type === "driver")], guides: [...gs, ...rosterExtra.filter((p) => p.type === "guide")] };
}
function day(date) {
  // revAuto（CCL 通知不出现的 bug）：10-07 的改版日再存一台没字母的 West Rim 车（按人数要两台 ⇒ 页面自动给它字母 A、补开 B）
  // 和一台没配订单的私人团车（打开就自动配上订单）。这两种自动改动都不算 staff 动过手，改版卡和通知照样要出现。
  const revAuto = date === "2026-10-07" && ctl.revAuto;
  const g82 = (date === PRIVATE_DAY && !ctl.noG82) || revAuto;
  const dayRows = (revAuto ? [...saved[date], row({ id: 902, shift: "bus_tour", manifest_id: 3, driver_hr_id: 4, vehicle_id: 12, bus_label: null, location_ids: [102] }),
    row({ id: 903, shift: "private_tour", driver_hr_id: 5, vehicle_id: 14, custom_tour_name: "ZZ Test Charter", order_number: null, order_number_set_by_staff: false })] : (saved[date] ?? [])).map((r) => {
    const c = { ...r };
    // ⑦ + CCL 红卡：seatRed ⇒ SEAT_DAY 的 Bus A（少 3 座那台）是 CCL 去掉的红卡。
    if (date === SEAT_DAY && ctl.seatRed && c.id === 4102) c.ccl_removed = true;
    // Keep（后端 task/ccl-keep）：keepRed ⇒ 2026-11-09 车 1960 那台又是红卡（测 400 / 409 用）；Keep 过的车不红。
    if (date === "2026-11-09" && ctl.keepRed && c.vehicle_id === 13) c.ccl_removed = true;
    if (date === PRIVATE_DAY && ctl.noG82) { delete c.order_number; delete c.order_number_set_by_staff; }
    return c;
  });
  // hoover.dayRow：Assign 上也有 Hoover 的 Bus A（804），给「没存」那几条用。
  if (date === "2026-10-05" && ctl.hoover?.dayRow) dayRows.push(row({ id: 804, shift: "bus_tour", manifest_id: 4, driver_hr_id: 5, guide_typed_name: "GWEN", vehicle_id: 13, bus_label: "A", ...(ctl.hoover.dayRow === true ? {} : ctl.hoover.dayRow) }));
  if (date === "2026-10-05" && ctl.hoover?.dayRowB) dayRows.push(row({ id: 805, shift: "bus_tour", manifest_id: 4, driver_hr_id: 1, guide_typed_name: "GREG", vehicle_id: 10, bus_label: "B" }));
  return {
    run_date: date, today: TODAY, rows: dayRows,
    ...(g82 ? { private_orders: privateOrders().map(({ skip_match, ...o }) => ({ ...o, ...(ctl.typedHotel ? { pickup_suggest: TYPED_SUGGEST[o.order_number] } : {}), assigned_assignment_ids: dayRows.filter((r) => r.order_number === o.order_number).map((r) => r.id) })) } : {}),
    sections: [
      { shift: "relay", manifest_id: null, title: "Morning Relay · 1st Round", sub: "4:30 - 5:15 AM", default_location_ids: [], color: null },
      { shift: "relay_2", manifest_id: null, title: "Morning Relay · 2nd Round", sub: "5:40 - 6:30 AM", default_location_ids: [], color: null },
      // G142：manifest_id 3 故意配一个和按团名猜（west → 橙 #ee8a2b）不一样的颜色，证明真用了接口的值；
      // manifest_id 4 故意不配（null），证明没配时安静落回按团名猜 / 灰色，不报错。
      { shift: "bus_tour", manifest_id: 3, title: "West Rim Bus Tour", sub: "TI 06:30", default_location_ids: [101, 102], color: "#2563eb" },
      { shift: "bus_tour", manifest_id: 4, title: "Hoover Dam", sub: "", default_location_ids: [], color: null },
      { shift: "private_tour", manifest_id: null, title: "Private Tour", sub: "Other times", default_location_ids: [], color: null },
    ],
    orphans: [], drivers,
    // seats：Settings → Vehicles 填的座位数（2026-10-16 紧急加的字段），没填是 null。1960（id 13）填了 59，专给开车窗那组检查用。
    vehicles: [{ id: 10, van_no: "768", has_tracking: true, seats: null }, { id: 11, van_no: "2056", has_tracking: false, seats: null }, { id: 12, van_no: "1328", has_tracking: true, seats: null }, { id: 13, van_no: "1960", has_tracking: true, seats: 59 },
      // Caps（Annie 2026-12-22，样稿 TbAEXEeUz3mV69ayEQ82Xd）：ctl.caps ⇒ 2077 Caps 20（17 位在 14..20 之间 ⇒ Add seats）、
      // 2088 Caps 39（< 40 座：模拟 Settings 后来把 Caps 改小 ⇒ Over Caps）、2099 Caps 11（12 位 > 11 ⇒ 照旧 Not enough seats）。没开 = 旧后端，没有 caps 键。
      ...(date === SEAT_DAY ? [{ id: 17, van_no: "2077", has_tracking: true, seats: ctl.g432 ? 19 : 14, ...(ctl.caps ? { caps: 20 } : {}) }, { id: 18, van_no: "2088", has_tracking: true, seats: 40, ...(ctl.caps ? { caps: 39 } : {}) }, { id: 19, van_no: "2099", has_tracking: true, seats: 10, ...(ctl.caps ? { caps: 11 } : {}) }, { id: 20, van_no: "2010", has_tracking: true, seats: 5, ...(ctl.caps ? { caps: null } : {}) }] : []),
      ...(date === RELAY_SEAT_DAY ? [{ id: 21, van_no: "2207", has_tracking: true, seats: 23 }, { id: 22, van_no: "2211", has_tracking: true, seats: 14 }, { id: 23, van_no: "2215", has_tracking: true, seats: null }, { id: 24, van_no: "2219", has_tracking: true, seats: 10 }] : []),
      ...(date === RELAY_FILL_DAY ? [{ id: 31, van_no: "1725", has_tracking: true, seats: 15 }, { id: 32, van_no: "1328F", has_tracking: true, seats: 14 }, { id: 33, van_no: "2719", has_tracking: true, seats: 14 }, { id: 34, van_no: "2215F", has_tracking: true, seats: null },
        { id: 35, van_no: "3501", has_tracking: true, seats: 10 }, { id: 36, van_no: "3601", has_tracking: true, seats: 10 }, { id: 37, van_no: "3701", has_tracking: true, seats: 10 }] : []),
      ...(date === PRIVATE_DAY ? [{ id: 14, van_no: "612", has_tracking: true, seats: 14 }, { id: 15, van_no: "22", has_tracking: true, seats: 24 }, { id: 16, van_no: "41", has_tracking: true, seats: 56 }] : [])],
    // ctl.hotelGroups：后端 21 给每个点带 is_tour_bus / is_shuttle（Add hotel 分 Las Vegas / Shuttle pick up 两组）；默认不带 = 后端还没上。
    locations: ctl.typedHotel && date === PRIVATE_DAY ? TYPED_LOCS : ctl.hotelGroups ? [
      { id: 100, name: "Excalibur", active: true, is_tour_bus: true, is_shuttle: false }, { id: 101, name: "MGM", active: true, is_tour_bus: true, is_shuttle: false },
      { id: 102, name: "Treasure Island", active: true, is_tour_bus: true, is_shuttle: false, is_tour_departure: true }, { id: 103, name: "Old Motel", active: false, is_tour_bus: true, is_shuttle: false },
      { id: 104, name: "St George – Main St", active: true, is_tour_bus: false, is_shuttle: true }, { id: 105, name: "aria", active: true, is_tour_bus: true, is_shuttle: false },
      { id: 106, name: "Kanab – Visitor Center", active: true, is_tour_bus: null, is_shuttle: null }, { id: 107, name: "Page – Lake Powell Blvd", active: true, is_tour_bus: false, is_shuttle: true },
    // G420 ctl.eventStops：每个点带 is_event（MGM 也是 Event、Kanab 三个都 null），另加只勾 Event 的两处、Shuttle + Event 的一处。
    ].map((l) => (ctl.eventStops ? { ...l, is_event: l.is_tour_bus == null && l.is_shuttle == null ? null : l.id === 101 } : l)).concat(ctl.eventStops ? [
      { id: 108, name: "ZZ Test Stadium", active: true, is_tour_bus: false, is_shuttle: false, is_event: true }, { id: 109, name: "ZZ Test Arena", active: true, is_tour_bus: false, is_shuttle: false, is_event: true },
      { id: 110, name: "ZZ Test Airport", active: true, is_tour_bus: false, is_shuttle: true, is_event: true },
    ] : []) : [{ id: 100, name: "Excalibur", active: true }, { id: 101, name: "MGM", active: true }, { id: 102, name: "Treasure Island", active: true }, { id: 103, name: "Old Motel", active: false }].concat(date === RELAY_FILL_DAY ? FILL_LOCS.map(([name, id]) => ({ id, name, active: true })) : []),
    tours: [{ id: 3, display_name: "West Rim Bus Tour", is_active: true, own_section: true, time_note: null, default_location_ids: [101, 102] }, { id: 4, display_name: "Hoover Dam", is_active: true, own_section: true, time_note: null, default_location_ids: [] }, { id: 9, display_name: "Old Tour", is_active: false, own_section: false, time_note: null, default_location_ids: [] }],
    guides: [{ id: 2, name: "GIA" }, { id: 6, name: "PAM" }],
    ...(ctl.noMeta ? {} : { meta: ctl.altMeta ? {
      coverage_shifts: ["relay"], round_names: { relay: "Early Round", relay_2: "Late Round" }, relay_shifts: ["relay", "relay_2"],
      bus_tour_shift: "bus_tour", shift_assignment: { relay: "morning_relay", relay_2: "morning_relay", bus_tour: "bus_tour", private_tour: "private_tour" },
      assignment_labels: { morning_relay: "Relay (meta)", bus_tour: "Bus Tour", private_tour: "Private Tour" }, bus_labels: ["A", "B", "C", "D", "E", "F"] } : {
      coverage_shifts: ["relay", "relay_2"], round_names: { relay: "1st Round", relay_2: "2nd Round" }, relay_shifts: ["relay", "relay_2"],
      bus_tour_shift: "bus_tour", shift_assignment: { relay: "morning_relay", relay_2: "morning_relay", bus_tour: "bus_tour", private_tour: "private_tour" },
      assignment_labels: { morning_relay: "Morning Relay", bus_tour: "Bus Tour", private_tour: "Private Tour" }, bus_labels: ["A", "B", "C", "D", "E", "F", "G"] } }),
    copy_from: date === "2026-10-08" ? "2026-10-07" : date === "2026-10-05" ? "2026-10-04" : date === "2026-10-21" ? "2026-10-20" : null,
    version: ver(date),
    edit_lock: ctl.lockOther ? { by_me: false, ...ctl.lockOther } : null,
    ...(ctl.timing ? { edit_timing: ctl.timing } : {}),
  };
}
// Morning Relay（G61）：R2 / R3 一直是发过的；R5 发过、没有 sent_at（只写 Sent）；其余发过的（ctl.relaySent）是 annie 发的。
// 酒店整组勾选（后端 2026-10-19）：relayHotels 开着，每位客人多 location_id / hotel。
// R1、R2、R11 同一家 Aria（R2 的原始文字写法不同）；R3、R4、R5 是 Bellagio；R7、R8 没认出酒店（null），原始文字只差大小写 / 空格；R10 原始文字为空。
const HOTEL_META = {
  R1: { location_id: 2, hotel: "Aria", pickup_location: "Aria" },
  R2: { location_id: 2, hotel: "Aria", pickup_location: "ARIA Resort & Casino" },
  R11: { location_id: 2, hotel: "Aria", pickup_location: "Aria" },
  R3: { location_id: 3, hotel: "Bellagio", pickup_location: "Bellagio" },
  R4: { location_id: 3, hotel: "Bellagio", pickup_location: "Bellagio" },
  R5: { location_id: 3, hotel: "Bellagio", pickup_location: "Bellagio" },
  R7: { location_id: null, hotel: "", pickup_location: "Excalibur Hotel" },
  R8: { location_id: null, hotel: "", pickup_location: " excalibur hotel " },
  R10: { location_id: null, hotel: "", pickup_location: "" },
  R9: { location_id: 3, hotel: "Bellagio", pickup_location: "Bellagio" },
};
const RELAY_PULL_AT = "2026-10-05T11:55:00+00:00";
const RELAY_SENT_META = {
  R2: { sent_at: "2026-10-05T11:30:00+00:00", sent_by: "veronica" },
  R3: { sent_at: "2026-10-05T11:30:00+00:00", sent_by: "veronica" },
  R5: { sent_at: null, sent_by: "" },
};
const relayIsSent = (o) => ["R2", "R3"].includes(o) || (o === "R5" && ctl.relayExtra) || ctl.relaySent.includes(o);
// relayBlocked：1st Round 多一台缺接客站点的车（带 R6），2nd Round 的空车缺司机；relayOnlyBad：1st Round 只有这台坏车（整轮发不出去）。
const relayRound1 = () => (ctl.relayOnlyBad ? ["R6"] : ["R1", "R2", "R3", ...(ctl.relayExtra ? ["R4", "R5"] : []), ...(ctl.relayHotels ? ["R7", "R8", "R10", "R11"] : []), ...(ctl.relayBlocked ? ["R6"] : [])]);
// G368（后端 2c 契约 2026-12-02）：ctl.g368Guide ⇒ 团车被挡的原因换成缺导游（后端原话）；
// ctl.incomplete = [车…] ⇒ driver-notice / guide-notice 带 incomplete[]（按车挡人，不回 400；ctl.sendBlocked ⇒ send 200 带 blocked[]）。
const G368_GUIDE = "Bus 1841 has no guide (pick a guide or Driver & Guide)";
// 2c 更正（按车挡人）：ctl.incompletePeople = { "<people key>": [车…] } ⇒ 那一行 can_send false、why「Vehicle not complete: …」、blocked_vehicles。
// 同后端 dispatch_required.blocked_why()：有车号写 Bus <车号>，没有写 <shift_name> #<id>；几项缺用「, 」，几台车用「; 」。
const g368Why = (cars) => "Vehicle not complete: " + cars.map((c) => `${c.van ? `Bus ${c.van}` : `${c.shift_name} #${c.assignment_id}`} — ${c.labels.join(", ")}`).join("; ");
// 2026-12-22 方案 A（Send 页按团挡没存的改动）：driver-notice 的车带 assignment_id（同后端 G368 起），10-05 的 relay 801、West Rim 802。
// 司机名单的 shift 是段名（后端 services/dispatch.py 的 SHIFTS），不是 relay / bus_tour 这种代号。
const ROUND1 = "Morning Relay · 1st Round", ROUND2 = "Morning Relay · 2nd Round";
// 当天已存的第一条同班次的排车行。ctl.noticeIds = false ⇒ 旧后端，不带。
const SHIFT_CODE = { [ROUND1]: "relay", [ROUND2]: "relay_2", "Bus Tour": "bus_tour", "Private Tour": "private_tour" };
const noticeIds = (people, date) => ctl.noticeIds === false ? people : people.map((p) => ({ ...p, cars: p.cars.map((c) => ({ ...c, assignment_id: (saved[date] ?? []).find((r) => r.shift === SHIFT_CODE[c.shift])?.id ?? null })) }));
const g368People = (people) => people.map((p) => { const cars = ctl.incompletePeople?.[p.key]; return cars ? { ...p, can_send: p.can_send ? false : p.can_send, why: p.can_send ? g368Why(cars) : p.why, blocked_vehicles: cars } : { ...p, blocked_vehicles: [] }; });
const BAD_CAR_1 = { car_id: 803, car: "Relay car 2103", problems: ["Relay car 2103 has no pickup stop"] };
const BAD_CAR_2 = { car_id: 802, car: "Relay car #802", problems: ["Relay car #802 has no driver"] };
const blockedCars = (round) => (round === "relay" && (ctl.relayBlocked || ctl.relayOnlyBad) ? [{ ...BAD_CAR_1, orders: ["R6"] }] : []).concat(round === "relay_2" && ctl.relayBlocked ? [{ ...BAD_CAR_2, orders: [] }] : []).concat(round === "tour_car" && ctl.tourCarBlocked ? [{ car_id: 804, car: "Bus 1841", problems: [ctl.g368Guide ? G368_GUIDE : "Bus 1841 has no driver"], ...(ctl.g368Guide ? { missing: ["guide"] } : {}), orders: ["HD1", "HD2"] }] : [])
  // 2026-11-12 TI：两个没排车的团（占位块，car_id null）。
  .concat(round === "tour_car" && ctl.tourCarTI ? [{ car_id: null, car: "Grand Canyon South", problems: ["No bus assigned to this tour"], orders: ["TS1"] }, { car_id: null, car: "Hoover Dam", problems: ["No bus assigned to this tour"], orders: ["HD3"] }] : []);
// G118 tour_car 轮：tourCarNoCar ⇒ 这个团当天没排 bus_tour 车，整块挡住、没有订单号可发。
// 131：按团发（tour = manifest_id）。TI 那天：TS1 = Grand Canyon South（7）、TI1 = West Rim（3）、HD3 = Hoover（4）。
const TOUR_OF = { TS1: 7, TI1: 3, HD3: 4, HA1: 4, HB1: 4 };
// ── G491：Hoover Dam（manifest 4）三台车 A 804 / B 805 / C 807，West Rim（3）的 806 也在这一轮（TI 客人），不算 Hoover。
// RICK 当天还有 relay（801）；DEE 自己开 B、自己带；GWEN 带 A 和 C；NED 没号码；WAYNE / WES 是 West Rim 的。
const HOOVER_VAN = { 801: "768", 804: "1841", 805: "2205", 806: "1328", 807: "1960" };
const HOOVER_PEOPLE = {
  driver: [["hr:61", "RICK", [801, 804]], ["hr:62", "DEE", [805]], ["hr:64", "NED", [807], "No mobile number in HR"], ["hr:63", "FAY", [801]], ["hr:68", "WAYNE", [806]]],
  guide: [["hr:65", "GWEN", [804, 807]], ["hr:62", "DEE", [805]], ["hr:67", "WES", [806]]],
};
function hooverPeople(kind, tour) {
  const o = ctl.hoover, isH = (id) => [804, 805, 807].includes(id);
  return HOOVER_PEOPLE[kind].filter(([, , ids]) => !tour || ids.some(isH)).map(([key, name, ids, bad]) => {
    if (o.noPhone === key) bad = "No mobile number in HR";
    if (o.why?.[key]) bad = o.why[key];
    const own = o.marks?.[`${kind}:${key}`], rest = ctl.noticeMarks[key];
    const mark = (m) => (m ? { failed_at: null, ...m } : { sent_at: null, sent_by: "", failed_at: null });
    const cars = ids.map((id) => ({
      assignment_id: id, van: HOOVER_VAN[id], tour: id === 801 ? null : isH(id) ? "Hoover Dam" : "West Rim Bus Tour",
      ...(kind === "driver" ? { shift: id === 801 ? "Morning Relay · 1st Round" : "Bus Tour" } : {}),
      ...(o.old ? {} : { shift_code: id === 801 ? "relay" : "bus_tour", hoover: isH(id), ...(isH(id) ? mark(own) : {}) }),
    }));
    // 后端最终形状（d4 2027-01-01）：带 tour 的导游名单直接标 driver_guide，can_send = false。
    const dg = !o.old && tour && kind === "guide" ? (key === "hr:62" ? { driver_guide: true, can_send: false, why: "Also drives this bus, gets the driver link only" } : { driver_guide: false }) : {};
    // 人这一级不含 Hoover 那一份；只有 Hoover 的人例外。
    return { key, name, phone: bad ? "" : "+170255502" + key.slice(3), can_send: !bad, why: bad || "", cars, ...(o.old ? {} : mark(ids.every(isH) ? own : rest)), ...dg };
  });
}
function hooverNotice(kind, q) {
  const o = ctl.hoover, tour = q.tour === "4";
  const sms = kind === "driver" ? "NPE: Your manifest is ready: https://confirm.nationalparkexpress.com/driver" : "NPE guide Mon Oct 5: https://confirm.nationalparkexpress.com/l/<your-link>";
  return { run_date: q.date, text: sms, last_sent: null, ...(o.old ? {} : { page_open: o.pageOff !== kind, page_off_text: kind === "driver" ? DRIVER_PAGE_OFF : GUIDE_PAGE_OFF }),
    ...(o.old ? {} : { tour: tour ? 4 : null, checked_at: "2026-10-05T12:00:00+00:00" }),
    ...(tour ? { ccl_removed: (o.red ?? []).map((id) => ({ assignment_id: id, shift: "Bus Tour", tour: "Hoover Dam", bus_label: null, driver: null, van: HOOVER_VAN[id] })) } : {}),
    ...(kind === "guide" ? { preview_text: sms.replace("<your-link>", "xxxxxxxxxxxxxxxx"), extra_max: GUIDE_EXTRA_MAX } : {}),
    people: hooverPeople(kind, tour) };
}
function hooverSend(kind, b) {
  const o = ctl.hoover, by = Object.fromEntries(HOOVER_PEOPLE[kind].map(([k, n]) => [k, n]));
  const out = { tour: b.tour ?? null, sent: [], failed: [], blocked: [], already_sent: [], tour_only: [], ...(kind === "guide" ? { driver_guide: [] } : {}) };
  o.marks = o.marks ?? {};
  for (const k of b.recipients ?? []) {
    const id = `${kind}:${k}`;
    if (b.tour && kind === "guide" && k === "hr:62") out.driver_guide.push({ key: k, name: by[k] });
    else if (b.tour && o.blockAtSend === k) out.blocked.push({ key: k, name: by[k], why: "Removed by CCL (red card): Bus 2205", vehicles: [] });
    else if (b.preview_at && (o.late ?? []).includes((b.tour ? "" : "day:") + id)) { out.already_sent.push({ key: k, name: by[k], sent_at: "2026-10-05T15:30:00+00:00", sent_by: "scheduler" }); if (b.tour) o.marks[id] = { sent_at: "2026-10-05T15:30:00+00:00", sent_by: "scheduler" }; }
    else if (o.bounce === k) out.failed.push({ name: by[k], error: "Carrier rejected the number" });
    else { out.sent.push(by[k]); const m = { sent_at: "2026-10-05T12:05:00+00:00", sent_by: "Annie" }; if (b.tour) o.marks[id] = m; else ctl.noticeMarks[k] = m; }
  }
  return out;
}
const inTour = (tour) => (o) => tour == null || TOUR_OF[o] === Number(tour);
const tourCarRound = () => (ctl.hoover ? ["TI1", "HA1", "HB1"] : ctl.tourCarTI ? ["TS1", "TI1", "HD3"] : ctl.tourCar && !ctl.tourCarNoCar ? ["HD1", "HD2"] : []);
const ccl = (o) => ({ line_id: 345, driver_text: "FREDDY", guide_text: null, vehicle_text: "768", is_driver_guide: false, route_label: null, ccl_note: null, driver_candidates: [], guide_candidates: [], ...o });
const cclHidden = { import_id: 95, title: "NPE 11/4:", status: "pending", is_revision: true, raw_content: "NPE 11/4:\nANTELOPE\nPAULY JR - PENDING", applied: false, rows: [],
  unread: [{ raw_line: "PAULY JR - PENDING", ccl_section: "ANTELOPE", reason: "No vehicle number" }], closures: [] };
const prefills = {

  "2026-11-03": { import_id: 90, title: "NPE 11/3: Revision", status: "pending", is_revision: true, raw_content: "rev", applied: false,
    rows: [row({ shift: "relay", driver_hr_id: 5, vehicle_id: 12, ccl: ccl({ line_id: 390, driver_text: "BRUCE W", vehicle_text: "1328" }) })],
    unread: [], closures: [], changes: [{ kind: "removed", row_id: 951, kept_for_note: true }, { kind: "removed", row_id: 952 }, { kind: "changed", row_id: 953, ccl_row: 0, fields: ["driver"] }] },
  "2026-11-04": { import_id: 91, title: "NPE 11/4: Revision", status: "pending", is_revision: true, raw_content: "rev", applied: false,
    rows: [row({ shift: "relay", driver_hr_id: 5, vehicle_id: 12, ccl: ccl({ line_id: 391, driver_text: "BRUCE W", vehicle_text: "1328" }) })],
    unread: [], closures: [], changes: [{ kind: "removed", row_id: 961, kept: true, reason: "ccl_removed" }, { kind: "removed", row_id: 962, kept: true, reason: "ccl_removed" }, { kind: "removed", row_id: 964, kept: true, reason: "not_in_ccl" }, { kind: "changed", row_id: 963, ccl_row: 0, fields: ["driver"] }] },
  "2026-11-09": { import_id: 93, title: "NPE 11/9: Revision", status: "pending", is_revision: true, raw_content: "rev", applied: false,
    rows: [
      row({ shift: "bus_tour", manifest_id: 3, driver_hr_id: null, guide_hr_id: 2, vehicle_id: null, ccl: ccl({ line_id: 395, driver_text: "JOHNNY", guide_text: "GIA", vehicle_text: "", route_label: "WESTRIM" }) }),
      row({ shift: "relay", driver_hr_id: 4, vehicle_id: 12, ccl: ccl({ line_id: 396, driver_text: "BOB", vehicle_text: "1328" }) }),
    ],
    unread: [], closures: [], changes: [
      { kind: "changed", row_id: 971, ccl_row: 0, fields: ["guide"], unmatched: [{ field: "driver", ccl_text: "JOHNNY" }, { field: "vehicle", ccl_text: "" }] },
      { kind: "changed", row_id: 972, ccl_row: 1, fields: ["vehicle"] },
      { kind: "removed", row_id: 973, kept: true, reason: "not_in_ccl" },
      { kind: "removed", row_id: 974, kept: true, reason: "ccl_removed", kept_for_note: true },
    ] },
  // 自动填充 + CCL 确认（Annie 2026-10-11）：没存过的一天，名单要两台、CCL 只给一台 ⇒ CCL 那台填进 A，B 留空（等 farm out）。
  "2026-10-12": { import_id: 79, title: "NPE 10/12:", status: "pending", is_revision: false, raw_content: "NPE 10/12: WEST RIM BRUCE O - 1328", applied: false,
    rows: [row({ shift: "bus_tour", manifest_id: 3, driver_hr_id: 4, vehicle_id: 12, bus_label: "A", location_ids: [101, 102], ccl: ccl({ line_id: 360, driver_text: "BRUCE O", vehicle_text: "1328", route_label: "WESTRIM" }) })],
    unread: [], closures: [], changes: null },
  // 没存过的一天：预填
  "2026-10-06": { import_id: 77, title: "NPE 10/6:", status: "pending", is_revision: false, raw_content: "NPE 10/6:\nWEST RIM\nBRUCE - 1328\n**??**", applied: false,
    rows: [
      row({ shift: "relay", driver_hr_id: 1, vehicle_id: 10, ccl: ccl({}) }),
      row({ shift: "bus_tour", manifest_id: 3, vehicle_id: 12, location_ids: [101, 102], ccl: ccl({ line_id: 346, driver_text: "BRUCE", vehicle_text: "1328", route_label: "WESTRIM", driver_candidates: [{ id: 4, name: "Bruce O" }, { id: 5, name: "Bruce W" }] }) }),
    ],
    unread: [{ raw_line: "??", ccl_section: "X", reason: "No dash" }],
    closures: [{ ccl_section: "HOOVER DAM", shift: "bus_tour", manifest_id: 4, note: "Closed due to weather" }], changes: null },
  // 存过的一天：改版
  "2026-10-07": { import_id: 78, title: "NPE 10/7: Revision", status: "pending", is_revision: true, raw_content: "rev", applied: false,
    rows: [row({ shift: "relay", driver_hr_id: 2, vehicle_id: 12, ccl: ccl({ driver_text: "GIA", vehicle_text: "1328" }) }), row({ shift: "private_tour", driver_hr_id: 5, vehicle_id: 11, ccl: ccl({ line_id: 350, driver_text: "BRUCE W" }) })],
    unread: [], closures: [], changes: [{ kind: "changed", row_id: 901, ccl_row: 0, fields: ["driver", "vehicle"] }, { kind: "added", ccl_row: 1 }] },
  // Annie 2026-10-30 选 C：HR 对不上的 CCL 名字（JUAN / LANKUN）存过、重开都还在框下面。没存过的一天，预填。
  "2026-10-24": { import_id: 81, title: "NPE 10/24:", status: "pending", is_revision: false, raw_content: "NPE 10/24:\nRELAY JUAN - 2555\nWEST RIM GIA / LANKUN - 1960", applied: false,
    rows: [
      row({ shift: "relay", vehicle_id: 10, ccl: ccl({ line_id: 370, driver_text: "JUAN", vehicle_text: "2555" }) }),
      // 记忆表里有「JIMMY → Jimmy Vegas」（以前手打过）：预填成手打名，框下面 CCL: JIMMY · Not in HR（Annie 给的模板）。
      row({ shift: "relay_2", driver_typed_name: "Jimmy Vegas", vehicle_id: 11, ccl: ccl({ line_id: 372, driver_text: "JIMMY", vehicle_text: "2415" }) }),
      row({ shift: "bus_tour", manifest_id: 3, driver_hr_id: 2, vehicle_id: 13, bus_label: "A", location_ids: [102], ccl: ccl({ line_id: 371, driver_text: "GIA", guide_text: "LANKUN", vehicle_text: "1960" }) }),
    ],
    unread: [], closures: [], changes: null },
};
// ctl.dayCcl：后端 92 的新形状——存过的一天，从 CCL 来的车在 GET /day 里也带 ccl（line_id、三段原文、is_driver_guide；后端 57 定稿：按同一 tour 区块里四项全同 / 司机同 / 车号同重新配对），
// 存的时候按送来的 ccl_line_id 保留关联。默认关 = 旧后端（存过就没有 ccl）。
const cclLines = Object.fromEntries(Object.values(prefills).flatMap((p) => p.rows.map((r) => r.ccl)).filter(Boolean).map((c) => [c.line_id, c]));
const slimCcl = (id) => { const c = ctl.dayCcl && id != null ? cclLines[id] : null; return c ? { line_id: c.line_id, driver_text: c.driver_text, guide_text: c.guide_text, vehicle_text: c.vehicle_text, is_driver_guide: c.is_driver_guide } : undefined; };
let pmId = 9000;
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const q = Object.fromEntries(url.searchParams);
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") {
    const ctlBody = JSON.parse(await readRaw(req));
    Object.assign(ctl, ctlBody);
    if ("pv1225" in ctlBody) applyPv1225();
    // revAuto：10-07 的改版回到没应用（前面的检查可能 Apply + 存过），存的排车回到只有 901 那台。
    if (ctl.revAuto) { prefills["2026-10-07"].status = "pending"; saved["2026-10-07"] = [row({ id: 901, shift: "relay", driver_hr_id: 1, vehicle_id: 10, location_ids: [100] })]; }
    // resetSeats：Seat guests 的单回到自动分车的位置（前面的检查挪过车）。
    if (ctl.resetFo) { const fresh = JSON.parse(FO_PRISTINE); foOrders.splice(0, foOrders.length, ...fresh); for (const k of Object.keys(foRateItem)) delete foRateItem[k]; ctl.resetFo = false; }
    if (ctl.typedHotelReset) { saved[PRIVATE_DAY] = ctl.typedHotel ? typedHotelRows() : JSON.parse(PRIVATE_PRISTINE); bump(PRIVATE_DAY); ctl.typedHotelReset = false; }
    if (ctl.resetDay) { saved[ctl.resetDay] = JSON.parse(SAVED_PRISTINE)[ctl.resetDay] ?? []; ctl.resetDay = null; }
    // resetPrefill（日期）：那天的 CCL 又是没存过的（整套前面的检查存过会变 applied）。
    if (ctl.resetPrefill) { prefills[ctl.resetPrefill].status = "pending"; delete saved[ctl.resetPrefill]; ctl.resetPrefill = null; }
    if (ctl.resetSeats) { for (const o of seatOrders) { o.bus_label = o.auto; o.staff = false; } ctl.resetSeats = false; }
    // otherSave = {date, vehicle_id}：别人存了这一天（第一台车换车、版本加 1）。
    if (ctl.otherSave) { const o = ctl.otherSave; saved[o.date][0] = { ...saved[o.date][0], vehicle_id: o.vehicle_id }; bump(o.date); ctl.otherSave = null; }
    return send(res, 200, ctl);
  }
  if (p === "/auth/login") { res.setHeader("Content-Type", "text/html"); return res.end("LOGIN"); }
  const entry = { method: req.method, path: p, q };
  log.push(entry);
  if (ctl.fail401) return send(res, 401, { detail: "Authentication required" });
  if (staffPerm(ctl, p, res, send)) return; // 10c：模拟员工权限总开关开着的员工 / Super Admin（staff-perm-mock.js）
  if (p === "/api/dispatch/day" && req.method === "GET") {
    if (ctl.dayDelay) await new Promise((r) => setTimeout(r, ctl.dayDelay));
    if (ctl.failDay) return send(res, 502, { detail: "Bad gateway" });
    // noteDemo：第一台 bus_tour 车和第一行 relay 带一条 Note（车卡 Note 红字 / 只读有字照样显示，Annie 2026-11-11）。
    if (ctl.noteDemo) { const d = day(q.date || "2026-10-05"); const bt = d.rows.find((r) => r.shift === "bus_tour"); const rl = d.rows.find((r) => r.shift === "relay"); if (bt) bt.note = "ZZ Test bus note"; if (rl) rl.note = "ZZ Test relay note"; return send(res, 200, d); }
    return send(res, 200, day(q.date || "2026-10-05"));
  }
  // partner（CCL）：dispatch.edit 按勾（后端 G177 P2）；dispatch.send 勾了也不给；Farm out 开关设成 staff 对 partner 也不画（待 Annie 定）。
  if (ctl.partner) {
    if (p === "/api/me") return send(res, 200, { id: 90, username: "ccl_ops", display_name: "CCL", initials: "CC", role: "partner", is_admin: false, is_superadmin: false, is_supervisor: false });
    if (p === "/api/settings/dashboard-widgets") return send(res, 200, { readable: true, widgets: [{ key: "farm_out_dispatch", label: "Dispatch · Farm out", visibility: "staff", default: "super_admin_only", visible_to_me: true }, ...(ctl.rosterVis ? [{ key: "dispatch_roster", label: "Dispatch: driver / guide roster", visibility: ctl.rosterVis, default: "super_admin_only", visible_to_me: ctl.rosterVis === "staff" }] : [])] });
    if (p === "/api/me/permissions") return send(res, 200, { is_superadmin: false, permissions: (ctl.partnerPerms || ["dispatch.view", "dispatch.edit", "dispatch.send", "manifests.view"]).map((code) => ({ code, module: code.split(".")[0], wired: true })), default_home: "/dispatch" });
  }
  // 置顶 83：ctl.loggedInAt = 这次会话的登录时间（ISO UTC，后端 94 拟的 logged_in_at）；不设或 false = 旧后端没有这个字段。
  if (p === "/api/me") return send(res, 200, { id: 1, username: "annie", display_name: "Annie", initials: "AZ", role: "admin", is_admin: true, is_superadmin: !!ctl.superAdmin, ...(ctl.loggedInAt !== undefined && ctl.loggedInAt !== false ? { logged_in_at: ctl.loggedInAt } : {}), ...(typeof ctl.openToday === "boolean" ? { dispatch_open_today: ctl.openToday } : {}) });
  // 147：ctl.openToday = 后端 dispatch_open_today（今天 Open 班并在时间窗内）；不是 true / false = 旧后端没有这个键。
  if (p === "/api/settings/dashboard-widgets") {
    if (!ctl.foVis && !ctl.rosterVis) return send(res, 404, { detail: "Not Found" });
    return send(res, 200, { readable: true, widgets: [
      ...(ctl.foVis ? [{ key: "farm_out_dispatch", label: "Dispatch · Farm out", visibility: ctl.foVis, default: "super_admin_only", visible_to_me: ctl.foVis !== "super_admin_only" }] : []),
      ...(ctl.rosterVis ? [{ key: "dispatch_roster", label: "Dispatch: driver / guide roster", visibility: ctl.rosterVis, default: "super_admin_only", visible_to_me: ctl.rosterVis !== "super_admin_only" }] : []),
    ] });
  }
  const rm = /^\/api\/dispatch\/roster\/(\d+)$/.exec(p);
  if (rm && ctl.roster === "on" && ctl.rosterEdit && req.method === "PUT") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    const id = Number(rm[1]);
    const r = roster();
    const all = [...r.drivers, ...r.guides];
    const me = all.find((x) => x.id === id);
    if (!me) return send(res, 404, { detail: "That person is no longer on the list." });
    const digits = String(b.phone || "").replace(/\D/g, "");
    if (!String(b.name || "").trim()) return send(res, 400, { detail: "Type a name." });
    if (digits.length < 7 || digits.length > 15) return send(res, 400, { detail: "The phone number needs 7 to 15 digits." });
    const dup = all.find((x) => x.id !== id && rosterPhoneKey(x.phone) === rosterPhoneKey(b.phone));
    if (dup) return send(res, 409, { detail: `This phone number is already on the list (${dup.name}).` });
    const name = b.name.trim();
    const oldName = me.name !== name ? me.name : null;
    rosterEdits[id] = { name, phone: b.phone.trim() };
    return send(res, 200, { id, name, phone: b.phone.trim(), type: me.type, old_name_added: oldName });
  }
  if (p === "/api/dispatch/roster") {
    if (ctl.roster !== "on" && ctl.roster !== "403") return send(res, 404, { detail: "Not Found" });
    if (req.method === "GET") return ctl.roster === "403" ? send(res, 403, { detail: "Not allowed." }) : send(res, 200, roster());
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (ctl.rosterPost403) return send(res, 403, { detail: "Not allowed." });
    const digits = String(b.phone || "").replace(/\D/g, "");
    if (!String(b.name || "").trim()) return send(res, 400, { detail: "Type a name." });
    if (b.type !== "driver" && b.type !== "guide") return send(res, 400, { detail: "Choose driver or guide." });
    if (digits.length < 7 || digits.length > 15) return send(res, 400, { detail: "The phone number needs 7 to 15 digits." });
    const r = roster();
    const dup = [...r.drivers, ...r.guides].find((x) => rosterPhoneKey(x.phone) === rosterPhoneKey(b.phone));
    if (dup) return send(res, 409, { detail: `This phone number is already on the list (${dup.name}).` });
    const person = { id: 200 + rosterExtra.length, name: b.name.trim(), phone: b.phone.trim(), type: b.type };
    rosterExtra.push(person);
    return send(res, 200, person);
  }
  // G71 编辑锁（后端 docs/interfaces/dispatch-edit-lock-2026-10-15.md）。entry.resp 记下回给页面的，测试拿来比 token。
    // G203 第四批：这一天的排车改动记录（后端 c8 4c00a04；date 必填，dispatch.edit）。
    if (p === "/api/dispatch/action-log") {
      if (ctl.dispatchLog403) return send(res, 403, { detail: "Permission required" });
      const date = url.searchParams.get("date");
      if (!date) return send(res, 422, { detail: "date is required" });
      return send(res, 200, { next_cursor: null, entries: [
        { id: "2-1", at: "2026-10-29T17:00:00+00:00", by: "Annie Z", action: "update", label: "Bus Tour", what: "Bus Tour · South Rim · B › Guide", from: "ZZ Test Guide One", to: "ZZ Test Guide Two" },
        { id: "1-1", at: "2026-10-29T16:00:00+00:00", by: "Max", action: "update", label: "Morning Relay", what: "Morning Relay · 1 · car 2 › Driver", from: "ZZ Test Driver", to: "ZZ Test Driver Two" },
        { id: "0-1", at: "2026-10-20T16:00:00+00:00", by: "Max", action: "update", label: "Farm out order ZZ1001", what: "Hotel " + date, from: null, to: null },
      ] });
    }
  if (p === "/api/dispatch/edit-lock" && req.method === "GET") {
    const lk = ctl.lockOther ? { by_me: false, last_edit: null, ...ctl.lockOther } : null;
    return send(res, 200, { edit_lock: lk, can_take_over: !!ctl.superAdmin });
  }
  if (p === "/api/dispatch/edit-lock/take-over") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (!ctl.superAdmin) return send(res, 403, { detail: "Only a Super Admin can take over editing." });
    if (ctl.takeOverChanged) {
      ctl.lockOther = { ...ctl.takeOverChanged };
      ctl.takeOverChanged = null;
      return send(res, 409, { detail: { detail: `${ctl.lockOther.by} is editing this day now. Look again before taking over.`, code: "holder_changed" } });
    }
    if (ctl.lockOther && b.holder_since && b.holder_since !== ctl.lockOther.since)
      return send(res, 409, { detail: { detail: `${ctl.lockOther.by} is editing this day now. Look again before taking over.`, code: "holder_changed" } });
    const from = ctl.lockOther ? { by: ctl.lockOther.by, since: ctl.lockOther.since, last_edit: ctl.lockOther.last_edit ?? null } : null;
    ctl.lockOther = null;
    entry.resp = { token: `tok-${++tokenSeq}`, stale: b.version !== ver(b.date), version: ver(b.date), took_over_from: from, ...(ctl.timing ? { edit_timing: ctl.timing } : {}) };
    return send(res, 200, entry.resp);
  }
  if (p === "/api/dispatch/edit-lock") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (ctl.acquireDelay) await new Promise((r) => setTimeout(r, ctl.acquireDelay));
    if (ctl.acquireErr) return send(res, 400, { detail: ctl.acquireErr });
    if (ctl.lock409 || (ctl.lockOther && !ctl.lockOther.by_me)) return send(res, 409, { detail: LOCK_409 });
    entry.resp = { token: `tok-${++tokenSeq}`, stale: b.version !== ver(b.date), version: ver(b.date), ...(ctl.timing ? { edit_timing: ctl.timing } : {}) };
    return send(res, 200, entry.resp);
  }
  if (p === "/api/dispatch/edit-lock/heartbeat") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (ctl.hbTaken) return send(res, 409, { detail: { detail: "Annie took over editing at 3:30 PM. Your changes that weren't saved were not kept.", code: "lock_taken_over" } });
    if (ctl.hb409) return send(res, 409, { detail: "Your editing session ended (no activity for a while). Reload to see the latest schedule." });
    return send(res, 200, { ok: true });
  }
  if (p === "/api/dispatch/edit-lock/release") {
    // 页面卸载时用 fetch keepalive 发，body 照样是 JSON。
    const raw = await readRaw(req); try { entry.body = JSON.parse(raw); } catch { entry.body = raw; }
    return send(res, 200, { released: true });
  }
  // Caps（后端子窗口-55 dispatch 保存校验，主窗口 12-22 转）：ctl.caps 时有 Caps 的车 seats + seat_adjustment ≤ caps，超了 400
  //「Row N: Bus A can take at most 56 seats (Caps). Lower it with −.」（没字母写 This vehicle）；没 Caps 照旧。
  const CAPS_VEH = { 17: [14, 20], 18: [40, 39], 19: [10, 11] };
  const capsErr = (rows) => {
    if (!ctl.caps) return null;
    for (const [i, r] of rows.entries()) {
      const c = CAPS_VEH[r.vehicle_id];
      if (c && c[0] + (r.seat_adjustment ?? 0) > c[1]) return `Row ${i + 1}: ${r.bus_label ? `Bus ${r.bus_label}` : "This vehicle"} can take at most ${c[1]} seats (Caps). Lower it with −.`;
    }
    return null;
  };
  // 后端 K：只存一个单元（relay / tour:<manifest_id> / private_tour），这一块整块替换，别的块不动。
  if (p === "/api/dispatch/section" && req.method === "POST") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (ctl.save409) return send(res, 409, { detail: "veronica is editing this day now. Your changes were not saved." });
    if (ctl.saveDelay) await new Promise((r) => setTimeout(r, ctl.saveDelay));
    if (ctl.saveErr) return send(res, 400, { detail: ctl.saveErr });
    if (capsErr(b.rows)) return send(res, 400, { detail: capsErr(b.rows) });
    const unitOf = (r) => (r.shift === "relay" || r.shift === "relay_2" ? "relay" : r.shift === "bus_tour" ? `tour:${r.manifest_id}` : r.shift);
    const rest = (saved[b.date] ?? []).filter((r) => unitOf(r) !== b.unit);
    const mine = b.rows.map((r) => row({ ...r, id: 2000 + ++sectionSeq, ccl: slimCcl(r.ccl_line_id), ccl_line_id: undefined, ...(r.farm_out ? { partner_name: r.partner_id === 1 ? "Partner A" : r.partner_id === 2 ? "Partner B" : null } : {}) }));
    saved[b.date] = [...rest, ...mine];
    bump(b.date);
    const typed = b.rows.map((r) => r.driver_typed_name).filter(Boolean);
    return send(res, 200, { ok: true, unit: b.unit, saved: b.rows.length, ids: mine.map((r) => r.id), version: ver(b.date), typed_alert: typed.length ? "not_set_up" : null, typed_names: typed, farm_out: { revoked: [], already_notified: [] }, ...(ctl.driverFollow ? { driver_follow: ctl.driverFollow } : {}), ...(ctl.reletter ? { farm_out_relettered: ctl.reletter } : {}) });
  }
  if (p === "/api/dispatch/day" && req.method === "POST") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (ctl.save409) return send(res, 409, { detail: "veronica is editing this day now. Your changes were not saved." });
    // saveDelay：模拟存得慢（测存的时候行里的框关着）。
    if (ctl.saveDelay) await new Promise((r) => setTimeout(r, ctl.saveDelay));
    if (ctl.saveErr) return send(res, 400, { detail: ctl.saveErr });
    if (capsErr(b.rows)) return send(res, 400, { detail: capsErr(b.rows) });
    saved[b.date] = b.rows.map((r, i) => row({ ...r, id: 1000 + i, ccl: slimCcl(r.ccl_line_id), ccl_line_id: undefined, ...(r.farm_out ? { partner_name: r.partner_id === 1 ? "Partner A" : r.partner_id === 2 ? "Partner B" : null } : {}) }));
    bump(b.date);
    if (b.ccl_import_id && prefills[b.date]) prefills[b.date].status = "applied";
    if (b.ccl_import_id === cclHidden.import_id) cclHidden.status = "applied";
    const typed = b.rows.map((r) => r.driver_typed_name).filter(Boolean);
    return send(res, 200, { ok: true, saved: b.rows.length, ccl_applied: !!b.ccl_import_id, typed_alert: typed.length ? "not_set_up" : null, typed_names: typed, farm_out: { revoked: [], already_notified: [] }, ...(ctl.driverFollow ? { driver_follow: ctl.driverFollow } : {}), ...(ctl.reletter ? { farm_out_relettered: ctl.reletter } : {}) });
  }
  if (p === "/api/dispatch/copy") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (ctl.copy409) return send(res, 409, { detail: "veronica is editing this day now. Nothing was copied." });
    saved[b.date] = (saved[b.from] ?? []).map((r) => ({ ...r }));
    bump(b.date);
    return send(res, 200, { ok: true, saved: saved[b.date].length, dropped: 1, dropped_expired: 1, dropped_deleted: 0, dropped_farm_out: 0 });
  }
  // G82 配订单：staff 指定的行原样保留；其余的按订单人数从大到小配，每张订单拿最大的车直到座位够。
  if (p === "/api/dispatch/private-match" && req.method === "POST") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (ctl.matchErr) return send(res, 500, { detail: "Internal Server Error" });
    // skip_match：模拟"这张订单没车可配"（它不参与配对，永远在 unmatched_orders 里）。
    const orders = privateOrders().filter((o) => !o.skip_match).sort((x, y) => y.pax - x.pax);
    const out = new Map();
    const free = [];
    for (const r of b.rows) {
      if (r.order_number_set_by_staff) out.set(r.key, { key: r.key, order_number: r.order_number, over_capacity: false });
      else free.push(r);
    }
    free.sort((x, y) => (PRIVATE_SEATS[y.vehicle_id] ?? 0) - (PRIVATE_SEATS[x.vehicle_id] ?? 0));
    const unmatched = privateOrders().filter((o) => o.skip_match).map((o) => o.order_number);
    for (const o of orders) {
      if (!free.length) { unmatched.push(o.order_number); continue; }
      let seats = 0;
      while (free.length && seats < o.pax) { const r = free.shift(); seats += PRIVATE_SEATS[r.vehicle_id] ?? 0; out.set(r.key, { key: r.key, order_number: o.order_number, over_capacity: false }); }
      if (seats < o.pax) for (const m of out.values()) if (m.order_number === o.order_number) m.over_capacity = true;
    }
    for (const r of free) out.set(r.key, { key: r.key, order_number: null, over_capacity: false });
    return send(res, 200, { matches: [...out.values()], unmatched_orders: unmatched });
  }
  // Keep（后端 task/ccl-keep 契约第 5 节）：GET 只收 POST 的路由 ⇒ 405（有）；noKeep ⇒ 404（旧后端）。
  // POST：keep400 ⇒ 400（卡已经不红）；keep409 ⇒ 409（同 Save 的锁）；否则记下这台车，存着的那行不红。
  if (p === "/api/dispatch/ccl-keep" && req.method === "GET") return ctl.noKeep ? send(res, 404, { detail: "Not Found" }) : send(res, 405, { detail: "Method Not Allowed" });
  if (p === "/api/dispatch/ccl-keep" && req.method === "POST") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (ctl.noKeep) return send(res, 404, { detail: "Not Found" });
    if (ctl.keep409) return send(res, 409, { detail: "veronica is editing this day now. Your changes were not saved." });
    const r = (saved[b.date] ?? []).find((x) => x.id === b.row_id);
    if (ctl.keep400 || !r || !r.ccl_removed && !(ctl.keepRed && r.vehicle_id === 13)) return send(res, 400, { detail: "This vehicle is not marked as removed by CCL any more. Reload the day." });
    keptCars.add(`${b.date}|${r.vehicle_id}`);
    r.ccl_removed = false;
    return send(res, 200, { ok: true, kept: true });
  }
  // prefillDelay：CCL 那份晚到（生产上常见：人数卡片、私人团配单先回来，页面已经自动改过行）。
  if (p === "/api/dispatch/imports/day" && ctl.prefillDelay) await new Promise((r) => setTimeout(r, ctl.prefillDelay));
  // CCL 又把红卡（Bus B 1960）加回来：ctl.cclReAdd = "changed"（契约 ③）| "added"（安全网）| "same"（后端 32：原样加回 ⇒ changed、fields []、带 unmatched 导游）。
  if (p === "/api/dispatch/imports/day" && q.date === "2026-11-04" && ctl.cclReAdd) {
    const red = (saved["2026-11-04"] ?? []).find((r) => r.ccl_removed);
    // bus_label "A" + fields 带 bus_label（changed）：后端 32 aabf8c12 起不再发字母，前端万一收到也不改字母。
    const back = row({ shift: "bus_tour", manifest_id: 3, driver_hr_id: 5, vehicle_id: 13, bus_label: "A", ccl: ccl({ line_id: 392, driver_text: "BRUCE W", vehicle_text: "1960", route_label: "WESTRIM" }) });
    return send(res, 200, { last_ok: "11/04 02:13 PM", prefill: { import_id: 92, title: "NPE 11/4: Revision 2", status: "pending", is_revision: true, raw_content: "rev2", applied: false, rows: [back], unread: [], closures: [],
      changes: ctl.cclReAdd === "added" ? [{ kind: "added", ccl_row: 0 }] : ctl.cclReAdd === "same" ? [{ kind: "changed", row_id: red?.id ?? -1, ccl_row: 0, fields: [], unmatched: [{ field: "guide", ccl_text: "JOHNNY" }] }] : [{ kind: "changed", row_id: red?.id ?? -1, ccl_row: 0, fields: ["driver", "bus_label"] }] } });
  }
  // 12-11 Annie「点击了apply，但是没有地方可以存，然后刷新又恢复原样了」：改版里只有 not_in_ccl（条上 0 changes）+ 一行读不懂。
  // ctl.cclOnlyHidden ⇒ 11-04 发这份；整天存带 ccl_import_id 95 ⇒ applied、之后不再发。
  if (p === "/api/dispatch/imports/day" && q.date === "2026-11-04" && ctl.cclOnlyHidden) {
    if (cclHidden.status !== "pending") return send(res, 200, { last_ok: "11/04 02:13 PM", prefill: null });
    const mine = (saved["2026-11-04"] ?? []).find((r) => r.shift === "relay_2");
    return send(res, 200, { last_ok: "11/04 02:13 PM", prefill: { ...cclHidden, changes: [{ kind: "removed", row_id: mine?.id ?? -1, kept: true, reason: "not_in_ccl" }] } });
  }
  if (p === "/api/dispatch/imports/day") return send(res, 200, { last_ok: "10/04 02:13 PM", prefill: ctl.hideRev && q.date === "2026-10-07" ? null : (prefills[q.date] ?? null) });
  if (p === "/api/dispatch/imports/pull") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    // pullDelayMs：问 Discord 慢（生产最多 8 秒）；页面不该等它。
    if (ctl.pullDelayMs) await new Promise((r) => setTimeout(r, ctl.pullDelayMs));
    const msg = { nothing: "Nothing new from CCL since the last pull.", failed: "Pull failed: Discord rejected the bot token (401). Check DISCORD_BOT_TOKEN on Railway." }[ctl.pullStatus] ?? "ok";
    return send(res, 200, { status: ctl.pullStatus, message: msg, new: 0, revisions: 0, last_ok: "10/04 02:13 PM" });
  }
  // G61（后端 2026-10-15）：每位客人多 sent_at / sent_by，顶层多 checked_at。
  // relayExtra：1st Round 多 R4（没发过）、R5（发过、没有 sent_at ⇒ 只写 Sent）。
  // relayLater：拉名单之后别人发了（preview 的 already_sent_orders 有、发送时跳过；名单上还是没发）。
  // relayRace：preview 之后才被别人发的（只在发送时跳过）。relayGone：发送时已不在这一轮（not_on_round）。
  if (p === "/api/dispatch/relay-pull" && ctl.pv1225 && q.date === "2026-10-19") {
    // 1st Round：车上 Excalibur 3、MGM 2；没车停：aria 4、Bellagio（人数空着，算 1）。2nd Round：车上 Excalibur 2，全有车。
    const g = (id, loc, hotel, pax, o = {}) => ({ id, order_number: "PV" + id, name: "ZZ Guest", pax, pickup_time: "4:45 AM", pickup_location: hotel, hotel, location_id: loc, tour: "West Rim Bus Tour", sent: false, sent_at: null, sent_by: "", relay_status: "", changed: [], ...o });
    const NC = "No relay car stops at this hotel in this round";
    return send(res, 200, { run_date: q.date, checked_at: RELAY_PULL_AT, round_labels: { relay: { name: "Morning Relay · 1st Round", when: "4:30 - 5:15 AM" }, relay_2: { name: "Morning Relay · 2nd Round", when: "5:40 - 6:30 AM" } },
      rounds: { relay: [{ car: { id: 2503, van: "768", driver: "FREDDY", location_ids: [100, 101] }, guests: [g(1, 100, "Excalibur", 3), g(2, 101, "MGM", 2)] }], relay_2: [{ car: { id: 2504, van: "1328", driver: "BRUCE", location_ids: [100] }, guests: [g(3, 100, "Excalibur", 2)] }], tour_car: [] },
      need_a_look: [g(4, 105, "aria", 4, { reason: NC, round: "relay" }), g(5, 3, "Bellagio", null, { reason: NC, round: "relay" })], departure: 0 });
  }
  if (p === "/api/dispatch/relay-pull") {
    const g = (o) => ({ id: 0, order_number: "", name: "ZZ Guest", pax: 2, pickup_time: "4:45 AM", pickup_location: "Excalibur", tour: "West Rim Bus Tour", sent: false, sent_at: null, sent_by: "", relay_status: "", changed: [], ...o, ...(ctl.relayHotels ? HOTEL_META[o.order_number] ?? {} : {}) });
    const sentMeta = (o) => (relayIsSent(o) ? { sent: true, ...(RELAY_SENT_META[o] ?? { sent_at: "2026-10-05T12:00:00+00:00", sent_by: "annie" }) } : { sent: false });
    const hotelGuests = ctl.relayHotels ? ["R7", "R8", "R10", "R11"].map((o, i) => g({ id: 20 + i, order_number: o, ...sentMeta(o) })) : [];
    const extra = ctl.relayExtra ? [g({ id: 4, order_number: "R4", ...sentMeta("R4") }), g({ id: 5, order_number: "R5", ...sentMeta("R5") })] : [];
    // G118 tour_car 轮（Hoover Dam）：名单不按车上的站点筛，TI 也发；没排车 ⇒ 占位车（no_car）、没有客人。
    const tourCarGuests = ctl.tourCar && !ctl.tourCarNoCar
      ? [g({ id: 30, order_number: "HD1", name: "ZZ Hoover", tour: "Hoover Dam", pickup_time: "9:15 AM", pickup_location: "Excalibur Hotel", ...sentMeta("HD1") }),
         g({ id: 31, order_number: "HD2", name: "ZZ Hoover Two", tour: "Hoover Dam", pickup_time: "9:30 AM", pickup_location: "Horseshoe Hotel", ...sentMeta("HD2") })]
      : [];
    const b2 = (label) => (ctl.tourCarB2 ? { tour_name: "Hoover Dam", bus_label: label } : {});
    const tourCarCar = ctl.tourCarNoCar
      ? { id: null, van: "", driver: "", problems: ["No bus assigned to this tour"], ...b2(null) }
      : { id: 804, van: "1841", driver: "ROBERT L", ...(ctl.tourCarBlocked ? { problems: [ctl.g368Guide ? G368_GUIDE : "Bus 1841 has no driver"] } : {}), ...b2(ctl.tourCarNoCar ? null : "A") };
    // 第二台车：客人都在 Bus A 上，这台空车（团名只能靠后端的 tour_name）。
    const tourCarSecond = ctl.tourCarB2 && !ctl.tourCarNoCar ? [{ car: { id: 805, van: "2205", driver: "ZZ DRIVER", ...b2("B") }, guests: [] }] : [];
    if (q.date === RELAY_FILL_DAY) {
      let oid = 0;
      // n 位客人在一家酒店：每单 2 位，单数时最后一单人数空着（算 1 位）；locId null = 认不出的酒店。
      const gl = (n, hotel, locId) => { const out = []; for (let k = n; k > 0; k -= 2) { oid++; out.push(g({ id: 950 + oid, order_number: `RF${oid}`, pickup_location: hotel, location_id: locId, pax: k === 1 ? null : 2 })); } return out; };
      const car = (id, van, driver) => ({ id, van, driver, location_ids: [] });
      return send(res, 200, { run_date: q.date, checked_at: RELAY_PULL_AT, round_labels: { relay: { name: "Morning Relay · 1st Round", when: "4:30 - 5:15 AM" }, relay_2: { name: "Morning Relay · 2nd Round", when: "5:40 - 6:30 AM" } },
        rounds: {
          relay: [
            { car: car(6101, "1725", "Bruce O"), guests: [...gl(4, "Plaza", 200), ...gl(5, "Circus Circus", 201), ...gl(2, "Westgate", 202)] },
            { car: car(6102, "1328F", "FREDDY"), guests: [...gl(6, "Mandalay Bay", 203), ...gl(3, "Horseshoe", 204), ...gl(5, "Virgin", 205)] },
            { car: car(6103, "2719", "GIA"), guests: [...gl(9, "Excalibur", 100), ...gl(8, "Bellagio", 206)] },
            { car: car(6104, "2215F", "OLD JOE"), guests: gl(5, "ZZ Motel", 207) },
            { car: car(6105, null, "Bruce W"), guests: gl(3, "ZZ Inn", 208) },
            { car: car(6107, "3601", null), guests: gl(4, "ZZ Red Hotel", 210) },
            { car: car(6108, "3701", null), guests: [] },
          ],
          relay_2: [
            { car: car(6111, "1725", "Bruce O"), guests: [...gl(2, "Plaza", 200), ...gl(3, "Circus Circus", 201), ...gl(1, "Westgate", 202), ...gl(1, "Somewhere", null)] },
            { car: car(6112, "1328F", "FREDDY"), guests: [] },
          ],
          tour_car: [],
        },
        need_a_look: [], departure: 0 });
    }
    if (q.date === RELAY_SEAT_DAY) {
      // n 位客人：每单 2 位，单数时最后一单人数空着（算 1 位）。
      let oid = 0;
      const guests = (n, hotel) => { const out = []; for (let k = n; k > 0; k -= 2) { oid++; out.push(g({ id: 900 + oid, order_number: `RS${oid}`, pickup_location: hotel, pax: k === 1 ? null : 2 })); } return out; };
      const car = (id, van, driver) => ({ id, van, driver, location_ids: [] });
      return send(res, 200, { run_date: q.date, checked_at: RELAY_PULL_AT, round_labels: { relay: { name: "Morning Relay · 1st Round", when: "4:30 - 5:15 AM" }, relay_2: { name: "Morning Relay · 2nd Round", when: "5:40 - 6:30 AM" } },
        rounds: {
          relay: [{ car: car(5101, "2207", "FREDDY"), guests: [...guests(20, "Excalibur"), ...guests(19, "MGM")] }, { car: car(5102, "2211", "GIA"), guests: guests(11, "Treasure Island") }, { car: car(5106, "2215", "OLD JOE"), guests: guests(30, "Old Motel") }],
          relay_2: [{ car: car(5103, "2207", "FREDDY"), guests: guests(20, "Excalibur") }, { car: car(5104, "2219", "Bruce O"), guests: [] }, { car: car(5105, "2211", "Bruce W"), guests: guests(12, "MGM") }],
          tour_car: [],
        },
        need_a_look: [], departure: 0 });
    }
    return send(res, 200, { run_date: q.date, checked_at: RELAY_PULL_AT, round_labels: { relay: { name: "Morning Relay · 1st Round", when: "4:30 - 5:15 AM" }, relay_2: { name: "Morning Relay · 2nd Round", when: "5:40 - 6:30 AM" }, tour_car: { name: ctl.hoover ? "Tour bus pick up" : "Morning Relay · Own bus", when: "" } },
      rounds: {
        relay: [...(ctl.relayOnlyBad ? [] : [{ car: { id: 801, van: "768", driver: "FREDDY", ...(ctl.relayNoTracking ? { has_tracking: false } : {}) }, guests: [g({ id: 1, order_number: "R1", ...sentMeta("R1") }), g({ id: 2, order_number: "R2", ...sentMeta("R2"), changed: ["pickup time 4:45 AM → 5:00 AM"], ...(ctl.relayFollowed ? { driver_followed: { from: "BRUCE", to: "FREDDY", at: "2026-10-05T04:10:00-07:00", by: "annie" } } : {}) }), g({ id: 3, order_number: "R3", ...sentMeta("R3"), relay_status: "no_show" }), ...extra, ...hotelGuests] }]),
          ...(ctl.relayBlocked || ctl.relayOnlyBad ? [{ car: { id: 803, van: "2103", driver: "SAM", problems: BAD_CAR_1.problems }, guests: [g({ id: 6, order_number: "R6", name: "ZZ Park", pickup_location: "Best Western" })] }] : [])],
        relay_2: [{ car: { id: 802, van: null, driver: null, ...(ctl.relayNoTracking ? { has_tracking: false } : {}), ...(ctl.relayBlocked ? { problems: BAD_CAR_2.problems } : {}) }, guests: [] }],
        // 2026-11-12 TI（后端 relay-ti-2026-11-12）：Treasure Island 的客人进自己团的车；没排车的团是占位块（id null + manifest_id）。
        // 后端顺序：1st Round 的团 → 2nd Round 的团 → tour_car 的团（Hoover）最后；西峡倒数第二。
        tour_car: ctl.hoover ? [
          { car: { id: 806, manifest_id: 3, tour_name: "West Rim Bus Tour", bus_label: "A", van: "1328", driver: "WAYNE", ...(ctl.hoover.old ? {} : { hoover: !!ctl.hoover.tiMarked }) }, guests: [g({ id: 51, order_number: "TI1", name: "ZZ West TI", tour: "West Rim Bus Tour", pickup_time: "4:45 AM", pickup_location: "Treasure Island", hotel: "Treasure Island", location_id: 102, ...sentMeta("TI1") })] },
          ...(ctl.hoover.noSection ? [] : [[804, "A", "1841", "RICK", "HA1"], [805, "B", "2205", "DEE", "HB1"], [807, "C", "1960", "NED", null]]).filter(([id]) => !ctl.hoover.cars || ctl.hoover.cars.includes(id)).map(([id, bus_label, van, driver, o], i) => ({ car: { id, manifest_id: 4, tour_name: "Hoover Dam", bus_label, van, driver, ...(ctl.hoover.old ? {} : { hoover: true }), ...(ctl.hoover.problems?.[id] ? { problems: ctl.hoover.problems[id] } : {}) },
            guests: o ? [g({ id: 60 + i, order_number: o, name: "ZZ Hoover " + bus_label, tour: "Hoover Dam", pickup_time: "9:15 AM", pickup_location: "Excalibur Hotel", ...sentMeta(o), ...(ctl.hoover.orders?.[o] ?? {}) })] : [] })),
        ] : ctl.tourCarTI ? [
          { car: { id: null, manifest_id: 7, tour_name: "Grand Canyon South", bus_label: null, van: "", driver: "", problems: ["No bus assigned to this tour"] }, guests: [g({ id: 50, order_number: "TS1", name: "ZZ South TI", tour: "Grand Canyon South", pickup_time: "6:00 AM", pickup_location: "Treasure Island", hotel: "Treasure Island", location_id: 102, ...sentMeta("TS1") })] },
          { car: { id: 806, manifest_id: 3, tour_name: "West Rim Bus Tour", bus_label: "A", van: "1328", driver: "BRUCE O" }, guests: [g({ id: 51, order_number: "TI1", name: "ZZ West TI", tour: "West Rim Bus Tour", pickup_time: "6:30 AM", pickup_location: "Treasure Island", hotel: "Treasure Island", location_id: 102, ...sentMeta("TI1") })] },
          { car: { id: null, manifest_id: 4, tour_name: "Hoover Dam", bus_label: null, van: "", driver: "", problems: ["No bus assigned to this tour"] }, guests: [g({ id: 52, order_number: "HD3", name: "ZZ Hoover TI", tour: "Hoover Dam", pickup_time: "9:00 AM", pickup_location: "Treasure Island", hotel: "Treasure Island", location_id: 102, ...sentMeta("HD3") })] },
        ] : ctl.tourCar ? [{ car: tourCarCar, guests: tourCarGuests }, ...tourCarSecond] : [],
      },
      // needRound（置顶 94，后端 307d6895）：每条带 round；1st Round MGM 两单（2 + 3 人）、aria 4 人没车停，
      // relay_2 Excalibur 1 人，Hoover（tour_car）一条别的原因；1st Round 另有一条没时间的（不算没车）。
      need_a_look: ctl.needRound ? [
        g({ id: 40, order_number: "N1", pickup_location: "MGM Grand", location_id: 101, hotel: "MGM", pax: 2, reason: "No relay car stops at this hotel in this round", round: "relay" }),
        g({ id: 41, order_number: "N2", pickup_location: "MGM", location_id: 101, hotel: "MGM", pax: 3, reason: "No relay car stops at this hotel in this round", round: "relay" }),
        g({ id: 42, order_number: "N3", pickup_location: "Aria Resort", location_id: 105, hotel: "aria", pax: 4, reason: "No relay car stops at this hotel in this round", round: "relay" }),
        g({ id: 43, order_number: "N4", pickup_location: "Excalibur", location_id: 100, hotel: "Excalibur", pax: 1, reason: "No relay car stops at this hotel in this round", round: "relay_2" }),
        g({ id: 44, order_number: "N5", pickup_location: "Excalibur", location_id: 100, hotel: "Excalibur", pickup_time: "", reason: "Pickup time could not be worked out from the time in Rezdy", round: "relay" }),
        g({ id: 45, order_number: "N6", tour: "Hoover Dam", pickup_time: "", reason: "Pickup time could not be worked out from the time in Rezdy", round: "tour_car" }),
      ] : ctl.needRoundEmpty ? [] : [g({ id: 9, order_number: "R9", pickup_time: "7:30 AM", reason: "Pickup time could not be worked out from the time in Rezdy" })],
      departure: ctl.tourCarTI ? 0 : 4,
      ...(ctl.hoover && !ctl.hoover.old ? { hoover_auto: ctl.hoover.auto === undefined ? { enabled: true, time: "08:30", manifest_id: 4, send_guests: true, send_drivers: true, send_guides: true } : ctl.hoover.auto } : {}) });
  }
  if (p === "/api/dispatch/relay-send/preview") {
    // relayBlockLate：preview 时还没挡、发送那一刻才挡（整轮只剩坏车 ⇒ sent 0、results 空）。
    if (q.tour != null && q.round !== "tour_car") return send(res, 400, { detail: "tour only works with round tour_car." });
    const bl = (ctl.relayBlockLate ? [] : blockedCars(q.round)).filter((c) => q.tour == null || c.orders.some(inTour(q.tour)));
    const blockedOrders = bl.flatMap((c) => c.orders);
    const orders = (q.round === "relay" ? relayRound1() : q.round === "tour_car" ? tourCarRound() : []).filter(inTour(q.tour)).filter((o) => !blockedOrders.includes(o));
    const already = orders.filter((o) => relayIsSent(o) || ctl.relayLater.includes(o));
    return send(res, 200, { run_date: q.date, round: q.round, ...(q.tour != null ? { tour: Number(q.tour) } : {}), to_send: orders.length - already.length, already_sent: already.length, already_sent_orders: already, checked_at: "2026-10-05T11:58:00+00:00", blocked_cars: bl });
  }
  if (p === "/api/dispatch/relay-send") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (notToday(b)) return send(res, 400, { detail: NOT_TODAY(b.date) });
    if (ctl.relay409) return send(res, 409, { detail: "Someone is already sending this round. Wait a minute and pull again." });
    if (ctl.relay502) return send(res, 502, { detail: "Bad gateway" });
    // 同后端：order_numbers 不传 = 这一轮全部；发过的跳过，除非在 send_anyway 里（带了 preview_at）。
    if (b.tour != null && b.round !== "tour_car") return send(res, 400, { detail: "tour only works with round tour_car." });
    if (Array.isArray(b.order_numbers) && !b.order_numbers.length) return send(res, 400, { detail: "Pick at least one guest to send to." });
    const round = (b.round === "relay" ? relayRound1() : b.round === "tour_car" ? tourCarRound() : []).filter(inTour(b.tour));
    const anyway = new Set(b.preview_at ? b.send_anyway ?? [] : []);
    // G129：被挡的车上的订单号在 send_anyway 里就照发（orders 只含仍被挡的，overridden_orders 是这次覆盖的）。
    const sa = new Set(b.send_anyway ?? []);
    const bl = blockedCars(b.round).filter((c) => b.tour == null || c.orders.some(inTour(b.tour))).map((c) => ({ ...c, orders: c.orders.filter((o) => !sa.has(o)), overridden_orders: c.orders.filter((o) => sa.has(o) && (b.order_numbers ?? round).includes(o)) }));
    const blockedOrders = bl.flatMap((c) => c.orders);
    const asked = (b.order_numbers ?? round).filter((o) => !blockedOrders.includes(o));
    const notOnRound = asked.filter((o) => !round.includes(o) || ctl.relayGone.includes(o));
    const skipped = [], resent = [], sentNow = [];
    for (const o of asked) {
      if (notOnRound.includes(o)) continue;
      const was = relayIsSent(o) || ctl.relayLater.includes(o) || ctl.relayRace.includes(o);
      if (was && !anyway.has(o)) { skipped.push(o); continue; }
      if (was) resent.push(o);
      sentNow.push(o);
      if (!ctl.relaySent.includes(o)) ctl.relaySent.push(o);
    }
    // results 同后端 send_morning_row() 的每行形状（Morning Pickup 发送页同一个）。
    return send(res, 200, { round: b.round, ...(b.tour != null ? { tour: b.tour } : {}), sent: sentNow.length, failed: 0, already_sent: skipped.length, already_sent_orders: skipped, resent, not_on_round: notOnRound, checked_at: "2026-10-05T12:01:00+00:00", blocked_cars: bl, overridden_orders: bl.flatMap((c) => c.overridden_orders).filter((o) => sentNow.includes(o)),
      results: sentNow.map((o) => ({ order: `CHD${o}`, name: "ZZ Test Relay", phone: "+15550000009", pickup_time: "6:15 AM", sms_status: b.send_type === "email" ? "" : "sent:SM1", email_status: b.send_type === "combined" || b.send_type === "email" ? "sent" : "", skipped: false })) });
  }
  // 后端 32：这一天存着的 CCL 去掉、没处理的车。
  const cclGone = (date) => !ctl.cclKept ? null : (saved[date] ?? []).filter((r) => r.ccl_removed).map((r) => ({ shift: r.shift === "bus_tour" ? "Bus Tour" : "Morning Relay", tour: r.shift === "bus_tour" ? "West Rim Bus Tour" : null, bus_label: r.bus_label, driver: { 1: "FREDDY", 2: "GIA", 4: "BOB", 5: "BRUCE W" }[r.driver_hr_id] ?? null, van: { 10: "768", 11: "2056", 12: "1328", 13: "1960" }[r.vehicle_id] ?? null }))
    .concat(ctl.cclSendHit ? [{ shift: "Bus Tour", tour: "West Rim Bus Tour", bus_label: "C", driver: null, van: "2056" }] : []);
  const cclBlock = (date) => { const g = cclGone(date); if (!g) return null; if (ctl.cclSend400) { ctl.cclSend400 = false; ctl.cclSendHit = true; return true; } return g.length > 0; };
  // 后端 32 契约原样：{detail:{detail, code, cars}}。
  const CCL_400 = { detail: { detail: "CCL removed 1 vehicle that is still on Dispatch (red card). Delete it or change it to another vehicle, then send.", code: "CCL_REMOVED", cars: [{ shift: "Bus Tour", tour: "West Rim Bus Tour", bus_label: "C", driver: null, van: "2056" }] } };
  // G215（后端 49c400a）：ctl.driverPage = null（默认，旧后端不带字段）| true | false（司机页开关关着，带后端原文）；ctl.driver400 = 发送时后端拒发。
  if (ctl.hoover && (p === "/api/dispatch/driver-notice" || p === "/api/dispatch/guide-notice")) {
    // loadFail = Hoover 那份读不到；failTour = 别的团那份读不到。不是 Tour bus pick up 的团照真后端回 400（relay_pull.py _notice_tour）。
    if (q.tour === "4" ? ctl.hoover.loadFail : q.tour && q.tour === String(ctl.hoover.failTour)) return send(res, 500, { detail: "ZZ list failed" });
    if (q.tour && q.tour !== "4") return send(res, 400, { detail: "Which tour? Reload the page and try again." });
    return send(res, 200, hooverNotice(p.includes("driver") ? "driver" : "guide", q));
  }
  if (ctl.hoover && (p === "/api/dispatch/driver-notice/send" || p === "/api/dispatch/guide-notice/send")) {
    const kind = p.includes("driver") ? "driver" : "guide";
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (notToday(b)) return send(res, 400, { detail: NOT_TODAY(b.date) });
    if (ctl.hoover.deny === kind) return send(res, 400, { detail: "ZZ refused." });
    if (ctl.hoover.fail === kind) return send(res, 502, { detail: "Bad gateway" });
    return send(res, 200, hooverSend(kind, b));
  }
  if (p === "/api/dispatch/driver-notice") return send(res, 200, { run_date: q.date, ...(ctl.incomplete ? { incomplete: ctl.incomplete } : {}), ...(cclGone(q.date) ? { ccl_removed: cclGone(q.date) } : {}), ...(ctl.driverPage == null ? {} : { page_open: ctl.driverPage, page_off_text: DRIVER_PAGE_OFF }), text: `NPE: Your manifest for Mon, Oct 5 is ready. Log in to see your bus and guests: https://confirm.nationalparkexpress.com/driver?date=${q.date}`, last_sent: ctl.driverSentAt ? { at: "2026-10-04T22:00:00+00:00", by: "annie", label: "Texted 1 driver" } : null,
    people: noticeIds(g368People(ctl.driverPeople ?? [{ key: "hr:1", name: "FREDDY", phone: "+17025550101", can_send: true, why: "", cars: [{ shift: ROUND1, van: "768", tour: null }] },
             // driverAllOk：GIA 也能发（测收起状态的提示行显示 Last sent，而不是橙字）。
             ctl.driverAllOk
               ? { key: "hr:2", name: "GIA", phone: "+17025550103", can_send: true, why: "", cars: [{ shift: "Bus Tour", van: "2056", tour: "West Rim Bus Tour" }] }
               : { key: "hr:2", name: "GIA", phone: "", can_send: false, why: "No mobile number in Human Resource", cars: [{ shift: "Bus Tour", van: "2056", tour: "West Rim Bus Tour" }] },
             // driverAlt：排车存过之后多了一位能发的司机（测 Send texts now 先重读名单）。
             ...(ctl.driverAlt ? [{ key: "typed:PAM", name: "PAM", phone: "+17025550102", can_send: true, why: "", cars: [{ shift: ROUND2, van: "1328", tour: null }] }] : []),
             // Relay 助理（后端 migrate_v206）：ctl.assist ⇒ PAM 是 FREDDY 那台车的助理；手打的 ZZ Test Helper 发不了。
             ...(ctl.assist ? [{ key: "hr:6", name: "PAM", phone: "+17025550106", can_send: true, why: "", cars: [{ shift: ROUND1, van: "768", tour: null, role: "relay_assistant", driver: "FREDDY" }] },
               { key: "typed:ZZ Test Helper", name: "ZZ Test Helper", phone: "", can_send: false, why: "Typed in by hand, not in HR", cars: [{ shift: ROUND1, van: "1328", tour: null, role: "relay_assistant", driver: "JOHNNY" }] }] : [])]), q.date),
    ...(ctl.assist ? { assistant_missing: [{ assignment_id: 7102, shift: "Morning Relay · 1st Round", van: "2056" }] } : {}) });
  if (p === "/api/dispatch/driver-notice/send") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (notToday(b)) return send(res, 400, { detail: NOT_TODAY(b.date) });
    if (cclBlock(b.date)) return send(res, 400, CCL_400);
    ctl.driverSentAt = true;
    if (ctl.marks && !ctl.driver502 && !ctl.driver400) for (const k of b.recipients || []) ctl.noticeMarks[k] = { sent_at: "2026-10-05T04:53:00+00:00", sent_by: "Annie", failed_at: null };
    if (ctl.driver502) return send(res, 502, { detail: "Bad gateway" });
    if (ctl.driver400) return send(res, 400, { detail: DRIVER_PAGE_OFF });
    return send(res, 200, { sent: ["FREDDY"], failed: ctl.driverFail ? [{ name: "BOB", error: "Twilio 21211" }] : [], ...(ctl.sendBlocked ? { blocked: ctl.sendBlocked } : {}),
      // 置顶 109 Q6：新后端多一个 no_contact（HR 里有、但没号码）。
      ...(ctl.noticeNoContact ? { no_contact: [{ name: "GIA", why: "No number" }] } : {}) });
  }
  // Send to guide（Annie 2026-10-30「1. 动手」；后端 57 在改：缩短固定段、extra、extra_max / preview_text、400 原话）。
  // ctl.guidePage = null（默认，没带）| true | false；ctl.guideNoExtra = 后端还不收 extra（不带 extra_max）；
  // ctl.guide400 = 发送时后端拒（原话）；ctl.guideFail = 有一位送不到；ctl.guideAlt = 重读时多一位导游。
  if (p === "/api/dispatch/guide-notice") {
    const fixed = `NPE guide ${q.date === "2026-10-05" ? "Mon Oct 5" : q.date}: https://confirm.nationalparkexpress.com/l/<your-link>`;
    return send(res, 200, {
      run_date: q.date,
      ...(cclGone(q.date) ? { ccl_removed: cclGone(q.date) } : {}),
      ...(ctl.incomplete ? { incomplete: ctl.incomplete } : {}),
      ...(ctl.guidePage == null ? {} : { page_open: ctl.guidePage, page_off_text: GUIDE_PAGE_OFF }),
      text: fixed,
      ...(ctl.guideNoExtra ? {} : { preview_text: fixed.replace("<your-link>", "xxxxxxxxxxxxxxxx"), extra_max: GUIDE_EXTRA_MAX }),
      last_sent: ctl.guideSentAt ? { at: "2026-10-05T13:05:00+00:00", by: "annie", label: "Texted 2 guides for 2026-10-05" } : null,
      people: g368People(ctl.guidePeople ?? [
        { key: "hr:21", name: "KEVIN", phone: "+17025550141", can_send: true, why: "", cars: [{ van: "2041", tour: "Antelope Canyon" }, { van: "2042", tour: "Antelope Canyon" }] },
        { key: "hr:22", name: "MARIA", phone: "+17025550177", can_send: true, why: "", cars: [{ van: "2051", tour: "Grand Canyon South Rim" }] },
        { key: "typed:SAM", name: "SAM", phone: "", can_send: false, why: "Typed in by hand, not in HR", cars: [{ van: "2070", tour: "West Rim" }] },
        ...(ctl.guideAlt ? [{ key: "hr:23", name: "JASON", phone: "+17255550108", can_send: true, why: "", cars: [{ van: "2063", tour: "Zion & Bryce" }] }] : []),
      ]),
    });
  }
  if (p === "/api/dispatch/guide-notice/send") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (notToday(b)) return send(res, 400, { detail: NOT_TODAY(b.date) });
    if (cclBlock(b.date)) return send(res, 400, CCL_400);
    if (ctl.guide400) return send(res, 400, { detail: GUIDE_PAGE_OFF });
    // 后端 78 的三种 400 原话（纯字符串）：非 GSM 字符 / 超长 / 换行。
    // 原话照后端 76992dd3 guide_notice.py（1 character / N characters）。
    if (b.extra != null && b.extra.trim().length > GUIDE_EXTRA_MAX) { const over = b.extra.trim().length - GUIDE_EXTRA_MAX; return send(res, 400, { detail: `Your note is ${over} character${over === 1 ? "" : "s"} too long for one text.` }); }
    if (b.extra != null && b.extra.includes("\n")) return send(res, 400, { detail: "Keep your note on one line." });
    ctl.guideSentAt = true;
    const names = { "hr:21": "KEVIN", "hr:22": "MARIA", "hr:23": "JASON" };
    // G368：ctl.sendBlocked = 发送那一刻才发现车不齐的人 ⇒ 不算进 sent，之后 GET 也标出他们。
    const blockedKeys = new Set((ctl.sendBlocked || []).map((x) => x.key));
    for (const x of ctl.sendBlocked || []) ctl.incompletePeople = { ...(ctl.incompletePeople || {}), [x.key]: x.vehicles };
    const sent = (b.recipients || []).filter((k) => !blockedKeys.has(k)).map((k) => names[k]).filter(Boolean);
    if (ctl.marks) (b.recipients || []).forEach((k, i) => { if (ctl.guideFail && i === 0) ctl.noticeMarks[k] = { ...(ctl.noticeMarks[k] || { sent_at: null, sent_by: "" }), failed_at: "2026-10-05T05:02:00+00:00" }; else ctl.noticeMarks[k] = { sent_at: "2026-10-05T04:55:00+00:00", sent_by: "Annie", failed_at: null }; });
    if (ctl.guideFail) return send(res, 200, { sent: sent.slice(1), failed: [{ name: sent[0], error: "Carrier rejected the number" }] });
    // 置顶 109 Q6：新后端多一个 no_contact（HR 里有、但没号码）。
    if (ctl.noticeNoContact) return send(res, 200, { sent: sent.slice(1), failed: [], no_contact: [{ name: sent[0], why: "No number" }] });
    return send(res, 200, { sent, failed: [], ...(ctl.sendBlocked ? { blocked: ctl.sendBlocked } : {}) });
  }
  // Farm out（G40）：形状照后端真代码（2026-10-17 核对：routers/farm_out*.py、docs 第八节）。ctl.farmOut 开着才有，关着 404。
  // 真后端：GET 结算价 / 上车点 / 时刻表是 admin；这里的模拟用户当 admin 用，不单独模拟 403。
  if (p.startsWith("/api/farm-out/")) {
    if (!ctl.farmOut) return send(res, 404, { detail: "Not Found" });
    if (p === "/api/farm-out/partners") return send(res, 200, ctl.noPartners ? [] : [{ id: 1, name: "Partner A", slug: "partner_a", is_active: true }, { id: 2, name: "Partner B", slug: "partner_b", is_active: true }]);
    if (p === "/api/farm-out/partners/1/locations" || p === "/api/farm-out/partners/2/locations") return send(res, 200, FO_LOCS);
    if (p === "/api/farm-out/partners/1/timetable") return send(res, 200, { hotels: FO_LOCS.map((l) => ({ id: l.id, hotel_name: l.hotel_name })), tours: [{ manifest_id: 3, tour_name: "West Rim" }], cells: { "1_3": "06:50", "2_3": "06:50" } });
    if (p === "/api/farm-out/partners/2/timetable") return send(res, 200, { hotels: FO_LOCS.map((l) => ({ id: l.id, hotel_name: l.hotel_name })), tours: [{ manifest_id: 3, tour_name: "West Rim" }], cells: {} });
    if (p.startsWith("/api/farm-out/orders/") && req.method === "PATCH") {
      const b = JSON.parse(await readRaw(req)); entry.body = b;
      const o = foOrders.find((x) => x.order_number === decodeURIComponent(p.split("/").pop()));
      if (!o?.farm_out) return send(res, 404, { detail: "Not on a farm out vehicle" });
      const f = o.farm_out;
      if ("partner_location_id" in b) { f.partner_location_id = b.partner_location_id; if (b.partner_location_id && !f.depart_time_set_by_staff) { f.checkin_time = "06:40"; f.depart_time = "06:50"; } }
      if ("checkin_time" in b) { f.checkin_time = b.checkin_time; f.checkin_time_set_by_staff = true; }
      if ("depart_time" in b) { f.depart_time = b.depart_time; f.depart_time_set_by_staff = true; }
      // G263：没勾 orders.money_view 改应付 / 换产品 ⇒ 403（后端 routers/farm_out.py 同一道闸）。
      if (ctl.staffPerms && !ctl.staffPerms.includes("orders.money_view") && ("payable_amount" in b || "rate_item_id" in b)) return send(res, 403, { detail: "You do not have permission to do this." });
      const list = FO_PRODUCTS[ctl.foProducts];
      if ("rate_item_id" in b) {
        if (!list) return send(res, 400, { detail: "mock: no products" });
        if (b.rate_item_id != null && !list.some((x) => x.id === b.rate_item_id)) return send(res, 400, { detail: "That product is not on this tour for this partner. Reload the page." });
        foRateItem[o.order_number] = b.rate_item_id;
      }
      if ("payable_amount" in b) { f.payable_amount = b.payable_amount; f.payable_set_by_staff = true; f.payable_changed_by = "Annie"; f.payable_changed_at = "2026-10-16T02:00:00+00:00"; }
      const missing = f.partner_location_id ? [] : ["pick-up location"];
      if (list) {
        const pf = foProductFields(o);
        const chosen = list.find((x) => x.id === pf.rate_item_id) ?? (list.length === 1 ? list[0] : null);
        if (!chosen) missing.push("product (pick one for this order)");
        // 应付没手改过 ⇒ 按选的产品重算（后端 compute_payable：各票种人数 × 价，Infant 没价算 0）。
        if (!f.payable_set_by_staff) f.payable_amount = chosen ? (o.adult || 0) * (chosen.prices.adult ?? 0) + (o.child || 0) * (chosen.prices.child ?? 0) : null;
        return send(res, 200, { ok: true, farm_out: { ...f, ...pf, missing } });
      }
      // 真后端返回 {ok, farm_out: {..., missing}}，不是裸的 farm_out。
      return send(res, 200, { ok: true, farm_out: { ...f, missing } });
    }
    if (p === "/api/farm-out/notices/preview") {
      const b = JSON.parse(await readRaw(req)); entry.body = b;
      return send(res, 200, b.orders.map((r) => r.order_number).map((n) => { const o = foOrders.find((x) => x.order_number === n); const miss = o?.farm_out?.partner_location_id ? [] : ["pick-up location"];
        return { order_number: n, channel_text: { email_subject: "Your West Rim pick-up on Sunday, October 18", email_body: `Thank you for choosing to join us, ${o?.name}!\n\nPlease arrive at the Bellagio South Tour Lobby by 6:40 AM.`, sms_body: `Dear ${o?.name}, be at the Bellagio South Tour Lobby by 6:40 AM.` }, missing: miss, has_phone: true, has_email: n !== "CHDF003", phone: "+1 702 555 0142", email: n === "CHDF003" ? "" : "zz.guest@example.com", already_sent: o?.farm_out?.notice_sent_at ? { sent_at: o.farm_out.notice_sent_at, sent_by: o.farm_out.notice_sent_by } : null }; }));
    }
    if (p === "/api/farm-out/notices/send") {
      const b = JSON.parse(await readRaw(req)); entry.body = b;
      // 135（后端 14 task/farm-out-confirm-date 8974847e）：ctl.foToday 设了才查——日子不是 foToday 又没带对得上的 confirm_date ⇒ 400（同 Dispatch 三个接口的原文）。
      if (ctl.foToday && b.date !== ctl.foToday && b.confirm_date !== b.date) return send(res, 400, { detail: NOT_TODAY(b.date) });
      if (ctl.foSendErr) return send(res, 500, { detail: "Farm out notice failed" });
      // G129：缺资料（没选酒店）默认不发，进 blocked（can_override: true）；订单号在 send_anyway 里就照发。
      const sa = new Set(b.send_anyway ?? []);
      const missingOf = (n) => !foOrders.find((x) => x.order_number === n)?.farm_out?.partner_location_id;
      // foSmsBad：短信有不能发的特殊字符，没有覆盖（can_override: false）。
      const blockedList = b.orders.map((r) => r.order_number).filter((n) => missingOf(n) && !sa.has(n)).map((n) => ({ manifest_id: 3, order_number: n, missing: ["pick-up location"], can_override: true }))
        .concat(ctl.foSmsBad ? b.orders.map((r) => r.order_number).filter((n) => n === ctl.foSmsBad).map((n) => ({ manifest_id: 3, order_number: n, missing: ["The SMS has characters carriers reject"], can_override: false })) : []);
      const results = b.orders.map((r) => r.order_number).filter((n) => !blockedList.some((x) => x.order_number === n)).map((n) => { const o = foOrders.find((x) => x.order_number === n); if (o?.farm_out) { o.farm_out.notice_sent_at = "2026-10-16T03:00:00+00:00"; o.farm_out.notice_sent_by = "Annie"; }
        // 真后端：没发的渠道是 null；成功 "sent" / "sent:<sid>"；失败 "failed: 原因"。
        // 置顶 109：ctl.foNoContact = 这一单没号码也没邮箱（旧后端记两个 skipped、算进 failed）；ctl.newOutcome = 新后端（每行带 outcome）。
        if (ctl.foNoContact === n) { const row = { order_number: n, name: o?.name ?? n, email_status: b.channel === "sms" ? null : "skipped - no email", sms_status: b.channel === "email" ? null : "skipped - no phone", log_failed: false };
          return ctl.newOutcome ? outcomeMock.withOutcome(row, { sms: outcomeMock.channel(row.sms_status, row.sms_status != null), email: outcomeMock.channel(row.email_status, row.email_status != null) }) : row; }
        const row = { order_number: n, name: o?.name ?? n, email_status: b.channel === "sms" ? null : "sent", sms_status: b.channel === "email" ? null : (n === "CHDF002" ? "failed: number unreachable" : "sent:SMabc"), log_failed: false };
        return ctl.newOutcome ? outcomeMock.withOutcome(row, { sms: outcomeMock.channel(row.sms_status, row.sms_status != null), email: outcomeMock.channel(row.email_status, row.email_status != null) }) : row; });
      // 旧后端：两个渠道都没地址的也算 failed（置顶 109 之前的真后端行为）。
      const failed = results.filter((r) => /failed|skipped/.test(`${r.sms_status ?? ""} ${r.email_status ?? ""}`) && !/sent/.test(`${r.sms_status ?? ""} ${r.email_status ?? ""}`)).length;
      // 置顶 109 W3（后端 ceba9aaa）：新后端按客人数——failed 不再含两个渠道都没地址的，另给 no_contact / not_sent。
      if (ctl.newOutcome) {
        const count = (k) => results.filter((r) => r.outcome === k).length;
        return send(res, 200, { ok: true, total: results.length, sent: count("sent"), failed: count("failed"), no_contact: count("no_contact"), not_sent: count("not_sent"), skipped: 0, results, blocked: blockedList, skipped_sent: [], overridden_orders: results.map((r) => r.order_number).filter((n) => missingOf(n) && sa.has(n)) });
      }
      return send(res, 200, { ok: true, total: results.length, sent: results.length - failed, failed, skipped: 0, results, blocked: blockedList, skipped_sent: [], overridden_orders: results.map((r) => r.order_number).filter((n) => missingOf(n) && sa.has(n)) });
    }
    return send(res, 404, { detail: "mock: not found" });
  }
  if (p === "/api/dispatch/seating") return send(res, 200, seating(q.date));
  if (p === "/api/dispatch/seating/move") {
    const b = JSON.parse(await readRaw(req)); entry.body = b;
    if (ctl.seatErr) return send(res, 400, { detail: ctl.seatErr });
    const fo = foOrders.find((x) => x.guest_ids.join() === (b.guest_ids || []).join());
    if (fo) { const wasNotified = !!fo.farm_out?.notice_sent_at; fo.bus_label = b.bus_label; if (b.bus_label === "A") fo.farm_out = null; return send(res, 200, { ok: true, moved: fo.guest_ids.length, bus_label: b.bus_label, run_date: "2026-10-18", manifest_id: 3, auto_skipped: false, farm_out: { farmed: b.bus_label === "B" ? [fo.order_number] : [], revoked: b.bus_label === "A" ? [fo.order_number] : [], already_notified: b.bus_label === "A" && wasNotified ? [fo.order_number] : [] } }); }
    // 一次可以挪几张订单（Arrange seats 勾选 / 拖拽成组，真后端同样收一串 guest_ids）：客人要正好是几张订单的全部客人。
    const ids = b.guest_ids || [];
    const os = (ctl.pillDemo ? pillOrders : seatOrders).filter((x) => x.guest_ids.every((g) => ids.includes(g)));
    if (!os.length || os.reduce((n, x) => n + x.guest_ids.length, 0) !== ids.length) return send(res, 400, { detail: "Some of these guests are no longer on the list. Reload the page." });
    const o = os[0];
    // G56：Completed 那天选 Auto 不自动分车，原样留着、回 auto_skipped（autoSkip 开着时模拟）。
    if (!b.bus_label && ctl.autoSkip) return send(res, 200, { ok: true, moved: 0, bus_label: null, auto_skipped: true, run_date: "2026-10-09", manifest_id: 3 });
    for (const x of os) { if (b.bus_label) { x.bus_label = b.bus_label; x.staff = true; } else { x.bus_label = x.auto; x.staff = false; } }
    return send(res, 200, { ok: true, moved: ids.length, bus_label: b.bus_label || null, run_date: "2026-10-09", manifest_id: 3 });
  }
  // Sync Rezdy（后端 G70）：ctl.rezdy = "ok"（默认）| "fail"（502）；ctl.rezdyLast = {at, by} | 不设（null）。
  if (p === "/api/manifests/rezdy-sync" && req.method === "GET") return send(res, 200, { last_synced: ctl.rezdyLast ?? null });
  if (p === "/api/dispatch/manifests/rezdy-sync" && req.method === "POST") {
    entry.raw = await readRaw(req);
    if (ctl.rezdy === "fail") return send(res, 502, { ok: false, last_synced: ctl.rezdyLast ?? null, error: "Could not reach Rezdy. Nothing was changed. Wait a minute and try again." });
    ctl.rezdyLast = { at: new Date().toISOString(), by: "annie" };
    return send(res, 200, { ok: true, last_synced: ctl.rezdyLast, checked: 4, new: ["CHD1"], cancelled: ["CHD2"], changed: [], failed: ["CHD3"],
      run_date: "2026-10-05", guest_lists: { ok: true, run_date: "2026-10-05", synced: true, tours: [] } });
  }
  // G35：排车页打开 / 换天先同步名单；这里不改任何东西。
  // syncDelayMs：同步慢（生产 150–250ms）；页面先画出来不等它。
  if (p === "/api/dispatch/manifests/sync" && ctl.syncDelayMs) await new Promise((r) => setTimeout(r, ctl.syncDelayMs));
  if (p === "/api/dispatch/manifests/sync") return send(res, 200, { ok: true, run_date: q.date ?? "", synced: true, tours: [] });
  // Step 1 的卡片：3 今天有块（Assign Bus 滚过去闪一下），9 没有块（滚到 Step 2 开头）。
  // G56：completed = 2026-10-09 点过 Completed，之后 SG4 是新单（没坐上车）、SG3 改了。
  if (p === "/api/dispatch/pending") {
    if (ctl.pendingOff) return send(res, 404, { detail: "Not Found" });
    if (!ctl.completed || q.date !== "2026-10-09") return send(res, 200, { run_date: q.date, items: [] });
    return send(res, 200, { run_date: q.date, items: [
      { id: 21, manifest_id: 3, tour: "West Rim Bus Tour", order_number: "SG4", kind: "added", detail: "2 pax · 6:40 AM Bellagio", old_bus: null, relay: "", created_at: "2026-10-10T03:42:00+00:00" },
      { id: 22, manifest_id: 3, tour: "West Rim Bus Tour", order_number: "SG3", kind: "changed", detail: "pax 2 → 3; pickup 6:30 AM TI → 6:40 AM Bellagio", old_bus: "B", relay: "", created_at: "2026-10-10T04:05:00+00:00" },
    ] });
  }
  // 这个团当天 Bus manifest 的 Shuttle 客人（G253 按上车点 pickup_is_vegas，Annie 2026-11-05）：
  //   ctl.shuttleVegas = outbound、上车点 Treasure Island（pickup_is_vegas true）；ctl.shuttleVegasIn = inbound 节、pickup_is_vegas true；
  //   ctl.shuttleFalse = outbound、外地 shuttle 站（St George，false）；ctl.shuttleIn = inbound、外地站（Page，false）；
  //   ctl.shuttleNull = outbound、上车点空 / OFFICE 对不上（null）；ctl.shuttleLegacy = outbound、旧后端没有这个键。
  // 团客（tour 节）一律 TI true 以外的随便写，不算。都没给 = 404，排车页不出 Shuttle 提示。
  // 147 第二部分：Open 班时间段（后端 dispatch_open_today.py）。只 Super Admin（别人 403）；坏值 400 字符串 detail；ctl.owBad = PUT 一律 400。
  if (p === "/api/settings/dispatch-open-today") {
    if (!ctl.superAdmin) return send(res, 403, { detail: "Super Admin only." });
    if (req.method === "GET") return send(res, 200, ctl.openWin || { start: "00:00", end: "10:00" });
    if (req.method === "PUT") {
      const b = JSON.parse(await readRaw(req)); entry.body = b;
      if (ctl.owBad) return send(res, 400, { detail: "Time must be HH:MM (24-hour), like 07:30." });
      if (!(b.start < b.end)) return send(res, 400, { detail: "Start time must be earlier than end time." });
      ctl.openWin = { start: b.start, end: b.end };
      return send(res, 200, ctl.openWin);
    }
  }
  // Nov 18–22 改接客点（pickup-move）：2026-11-18 两个团（West Rim 3、Hoover Dam 4）的名单；Refresh 走单张重拉。
  if (p === "/api/dispatch/manifest" && q.date === "2026-11-18") {
    const g = (order_number, name, pax, pickup_location, extra = {}) => ({ id: pmId++, order_number, name, first_name: name, last_name: "", pax, product: "x", pickup_location, hotel_short: "", pickup_location_id: 1, pickup_is_vegas: true, ...extra });
    if (q.tour === "4") return send(res, 200, { run_date: q.date, tour: { id: 4, name: "Hoover Dam" }, blocks: [{ sections: [{ kind: "tour", pax: 2, guests: [g("CHDPM9", "ZZ Test Hoover", 2, "Bellagio")] }] }], unplaced: { sections: [] } });
    if (q.tour !== "3") return send(res, 404, { detail: "mock: not found" });
    return send(res, 200, { run_date: q.date, tour: { id: 3, name: "West Rim Bus Tour" }, blocks: [{ sections: [{ kind: "tour", pax: 16, guests: [
      g("CHDPM1", "ZZ Test TI", 2, "Treasure Island (TI) Tour Bus Lobby", { hotel_short: "TI" }),
      g("CHDPM2", "ZZ Test Bellagio", 3, "Bellagio"),
      g("CHDPM3", "ZZ Test Aria", 2, "ARIA Resort"),
      g("CHDPM4", "ZZ Test MGM", 4, "MGM Grand"),
      g("CHDPM5", "ZZ Test Private", 15, "8:30 Aria Tour Bus Lobby", { hotel_short: "Aria" }),
      g("CHDPM10", "ZZ Test ParkMGM", 2, "Park MGM", { hotel_short: "Park MGM" }),
      g("CHDPM11", "ZZ Test IMAX", 2, "Grand Canyon IMAX", { pickup_location_id: null, pickup_is_vegas: null }),
    ] }, { kind: "outbound", pax: 1, guests: [g("CHDPM6", "ZZ Test StG", 1, "St George – Main St", { pickup_is_vegas: false })] }] }],
      unplaced: { sections: [{ kind: "tour", pax: 3, guests: [g("CHDPM7", "ZZ Test Empty", 1, "", { pickup_location_id: null, pickup_is_vegas: null }), g("CHDPM8", "ZZ Test Venetian", 2, "The Venetian"), g("CHDPM2", "ZZ Test Bellagio", 3, "Bellagio")] }] } });
  }
  const pmRefresh = p.match(/^\/api\/operations\/orders\/([^/]+)\/refresh-from-rezdy$/);
  if (pmRefresh && req.method === "POST") {
    const n = decodeURIComponent(pmRefresh[1]);
    if (ctl.pmBusy && n === "CHDPM3") return send(res, 503, { detail: "Rezdy is busy right now. Try again in a minute." });
    if (n === "CHDPM4") return send(res, 404, { detail: "Order CHDPM4 was not found in Rezdy." });
    const changed = n === "CHDPM2" ? [{ field: "Pickup location (P0WR)", before: "Bellagio", after: "Treasure Island" }] : [];
    return send(res, 200, { order_number: n, result: "updated", rezdy_status: "CONFIRMED", message: changed.length ? "Updated from Rezdy." : "Already up to date.", changed, kept: [] });
  }
  if (p === "/api/dispatch/manifest") {
    const keys = ["shuttleVegas", "shuttleVegasIn", "shuttleFalse", "shuttleIn", "shuttleNull", "shuttleLegacy", "shuttleOnB", "shuttleUnplaced", "shuttleEmpty", "shuttleEvent"];
    if (!keys.some((k) => ctl[k]) || q.tour !== "3") return send(res, 404, { detail: "mock: not found" });
    const gs = (product, pax, loc, id, vegas) => (pax ? [{ id: 1, product, pax, pickup_location: loc, ...(vegas === undefined ? {} : { pickup_location_id: id, pickup_is_vegas: vegas }) }] : []);
    const out = [
      ...gs("One-way Shuttle: Las Vegas to St.George", ctl.shuttleVegas || 0, "Treasure Island", 14, true),
      ...gs("One-way Shuttle: St. George to Page, Arizona", ctl.shuttleFalse || 0, "St George – Main St", 104, false),
      ...gs("One-way Shuttle: Las Vegas to Page, Arizona", ctl.shuttleNull || 0, "OFFICE", null, null),
      ...gs("One-way Shuttle: Las Vegas to Kanab", ctl.shuttleLegacy || 0, "Treasure Island", undefined, undefined),
      // ctl.shuttleEmpty：outbound、订单上车点空着（id null）⇒ 提示写「No pickup on the order (N)」。
      ...gs("One-way Shuttle: Las Vegas to Page, Arizona", ctl.shuttleEmpty || 0, "", null, null),
      // ctl.shuttleEvent：outbound、上车点是只勾 Event 的点（ZZ Test Stadium 108，要 ctl.eventStops）⇒ 不是 Shuttle 站，提示不列。
      ...gs("One-way Shuttle: Las Vegas to Page, Arizona", ctl.shuttleEvent || 0, "ZZ Test Stadium", 108, false),
    ];
    const inb = [
      ...gs("One-way Shuttle: Page, Arizona to Las Vegas", ctl.shuttleIn || 0, "Page – Lake Powell Blvd", 107, false),
      ...gs("Las Vegas to Grand Canyon South Round-trip Shuttle", ctl.shuttleVegasIn || 0, "Treasure Island", 14, true),
    ];
    const sum = (a) => a.reduce((s, g) => s + g.pax, 0);
    // G388 / 92：按车提示 ⇒ 每台车一块，bus.id = 已保存那台车的行 id（存一次换一次，照当前 saved 取）。
    //   上面这些都在第一台车（Bus A）那块；ctl.shuttleOnB = Bus B 那块外地站（false）几位；ctl.shuttleUnplaced = 没上车的外地站几位（不提醒）。
    const ours = (saved[q.date] ?? []).filter((r) => r.shift === "bus_tour" && r.manifest_id === 3 && !r.farm_out);
    const busOf = (i) => ({ id: ours[i]?.id ?? 0, bus_label: ours[i]?.bus_label ?? null, van: "", seats: null, driver: "", guide: "" });
    const onB = gs("One-way Shuttle: St. George to Page, Arizona", ctl.shuttleOnB || 0, "St George – Main St", 104, false);
    const loose = gs("One-way Shuttle: St. George to Page, Arizona", ctl.shuttleUnplaced || 0, "St George – Main St", 104, false);
    return send(res, 200, { run_date: q.date, blocks: [
      { bus: busOf(0), bus_key: "A", sections: [{ kind: "tour", pax: 9, guests: gs("West Rim Bus Tour", 9, "Excalibur", 7, false) }, { kind: "outbound", pax: sum(out), guests: out }, { kind: "inbound", pax: sum(inb), guests: inb }] },
      ...(ours.length > 1 ? [{ bus: busOf(1), bus_key: "B", sections: [{ kind: "outbound", pax: sum(onB), guests: onB }] }] : []),
    ], unplaced: { sections: [{ kind: "outbound", pax: sum(loose), guests: loose }] } });
  }
  // G290：能不能点 Completed（后端 can_complete = Super Admin 或这天的 Open shift）。ctl.canComplete 没设 ⇒ 跟 superAdmin 一样；
  // ctl.noCanComplete = 旧后端（没有这个键）。ctl.complete403 = POST complete 回 403（后端原话）。
  if (p === "/api/dispatch/manifests/complete" && req.method === "POST" && ctl.complete403)
    return send(res, 403, { detail: "Only the Open shift on this day or a Super Admin can mark it Completed." });
  if (p === "/api/dispatch/manifests") {
    const sendM = (body) => send(res, 200, ctl.noCanComplete ? body : { ...body, can_complete: ctl.canComplete ?? !!ctl.superAdmin });
    const card = (id, title) => ({ manifest_id: id, title, uploaded: false, guests: 0, pax: 0, buses: 0, not_on_bus: 0, lunch: null, uploaded_at: null, uploaded_by: null, mode: "single" });
    // 2026-10-09（Check the bus 改版 cb3887d）：3 车够但还有人没分到车 ⇒ Seat guests；4 要多开一台车 ⇒ Check the bus 实心。
    // guests_per_bus 5 / 3（不是 4 / 2）：2026-10-16 开车窗改按已选车的座位数算，这两台存着的车（11、12）没填 seats、
    // 退回 guests_per_bus 当容量——数要能让「2 台已经够坐」这件事仍然成立（9 ≤ 5+5、5 ≤ 3+3），不然会多冒出一台。
    if (q.date === "2026-11-18") return sendM({ run_date: q.date, cards: [
      { ...card(3, "West Rim Bus Tour"), uploaded: true, pax: 16, guests: 6, buses: 0, mode: "none", not_on_bus: 16, buses_needed: 1, guests_per_bus: 54, bus_pax: {} },
      { ...card(4, "Hoover Dam"), uploaded: true, pax: 2, guests: 1, buses: 0, mode: "none", not_on_bus: 2, buses_needed: 1, guests_per_bus: 54, bus_pax: {} },
    ] });
    if (q.date === "2026-10-09") return sendM({ run_date: q.date, cards: [
      { ...card(3, "West Rim Bus Tour"), uploaded: true, pax: 9, guests: 4, buses: 2, mode: "lettered", not_on_bus: 2, buses_needed: 2, guests_per_bus: 5 },
      { ...card(4, "Hoover Dam"), uploaded: true, pax: 5, guests: 2, buses: 1, mode: "single", not_on_bus: 3, buses_needed: 2, guests_per_bus: 3 },
    ], guest_lists_done: ctl.completed ? { completed_by: "Annie", completed_at: "2026-10-09T22:40:00+00:00" } : null });
    if (q.date === "2026-10-12") return sendM({ run_date: q.date, cards: [
      { ...card(3, "West Rim Bus Tour"), uploaded: true, pax: 70, guests: 30, buses: 0, mode: "none", not_on_bus: 70, buses_needed: 2, guests_per_bus: 54, bus_pax: {} },
    ] });
    // 2026-10-16 紧急：59 人，Bus A 已经选了 1960（59 座，见 vehicles）⇒ 一台够坐，不该冒出 Bus B（旧算法 ceil(59/54)=2 会冒出）。
    // G432：ctl.g432Need ⇒ 60 人头、59 座（有一位回程 shuttle 跟去程不同时占座），卡片 seats_used 59 ⇒ 1960（59 座）仍一台够（按人头 60 会冒出 Bus B）。
    if (q.date === "2026-10-17") return sendM({ run_date: q.date, cards: [
      ctl.g432Need
        ? { ...card(3, "West Rim Bus Tour"), uploaded: true, pax: 60, guests: 21, buses: 1, mode: "lettered", not_on_bus: 0, buses_needed: 1, guests_per_bus: 54, bus_pax: { A: 60 }, seats_used: 59, bus_seats_used: { A: 59 }, not_on_bus_seats: 0 }
        : { ...card(3, "West Rim Bus Tour"), uploaded: true, pax: 59, guests: 20, buses: 1, mode: "lettered", not_on_bus: 0, buses_needed: 2, guests_per_bus: 54, bus_pax: { A: 59 } },
      // Schedule check：当天没客人的团（Hoover Dam，没排车）沉到浮窗最下面一块。
      { ...card(4, "Hoover Dam"), uploaded: true, pax: 0, guests: 0, buses: 0, mode: "none", not_on_bus: 0, buses_needed: 0, guests_per_bus: 50, bus_pax: {} },
    ] });
    // G485：ctl.g485Keys ⇒ 10-19 West Rim 的车有手填的字母（Bus Manifests 按钮排序：A–G → 手填 A–Z 不分大小写）。
    if (ctl.g485Keys && q.date === "2026-10-19") return sendM({ run_date: q.date, cards: [
      { ...card(3, "West Rim Bus Tour"), uploaded: true, pax: 12, guests: 6, buses: 5, mode: "lettered", not_on_bus: 0, buses_needed: 5, guests_per_bus: 14, bus_pax: { vip: 1, B: 2, "Grand Canyon West Rim Express Coach VIP1": 1, A: 3, "Blue Coach": 5 } },
    ] });
    if (q.date === "2026-10-18" || q.date === "2026-10-19") return sendM({ run_date: q.date, cards: [
      { ...card(3, "West Rim Bus Tour"), uploaded: true, pax: 10, guests: 4, buses: 2, mode: "lettered", not_on_bus: 0, buses_needed: 2, guests_per_bus: 14, bus_pax: { A: 3, B: 7 } },
    ] });
    // revAuto：West Rim 9 位、一台车只坐 5 位 ⇒ 要两台（页面给存着的那台字母 A、补开 B）。
    if (q.date === "2026-10-07" && ctl.revAuto) return sendM({ run_date: q.date, cards: [
      { ...card(3, "West Rim Bus Tour"), uploaded: true, pax: 9, guests: 4, buses: 1, mode: "single", not_on_bus: 4, buses_needed: 2, guests_per_bus: 5, bus_pax: {} },
    ] });
    if (q.date === "2026-10-10") return sendM({ run_date: q.date, cards: [
      { ...card(3, "West Rim Bus Tour"), uploaded: true, pax: 7, guests: 3, buses: 3, mode: "lettered", not_on_bus: 0, buses_needed: 2, guests_per_bus: 4, bus_pax: { A: 4, B: 0, C: 3 } },
      { ...card(4, "Hoover Dam"), uploaded: true, pax: 3, guests: 1, buses: 0, mode: "none", not_on_bus: 3, buses_needed: 1, guests_per_bus: 50, bus_pax: {} },
    ] });
    // emptyCards（Annie 2026-12-20「没有客人的multi day怎么会出现在这里」）：Multi-day 名单上只剩 1 张取消单、0 人、没排车 ⇒ Step 1 不出卡。
    // "mixed"：另有 Hoover Dam 0 人但排了 1 台车、Ghost Tour 0 人但有 1 台 Farm out 车 ⇒ 照出；"allHidden"：只有 West Rim（齐了）+ 藏起来的 Multi-day。
    if (ctl.emptyCards) {
      const westRim = { ...card(3, "West Rim Bus Tour"), uploaded: true, pax: 9, guests: 4, buses: 2, farm_out_buses: 0, mode: "lettered", not_on_bus: 0, buses_needed: 2, guests_per_bus: 5, bus_pax: { A: 5, B: 4 } };
      const multiDay = { ...card(12, "Multi-day Tour"), uploaded: true, pax: 0, guests: 0, buses: 0, farm_out_buses: 0, mode: "none", not_on_bus: 0, buses_needed: 0, guests_per_bus: 54, bus_pax: {}, gone_orders: 1 };
      // "wasSaved"：这天存过、点过 Completed，之后 Multi-day 的车拿掉存了、客人也都取消了（卡上 buses 0、pax 0、名单有人传过）。
      if (ctl.emptyCards === "wasSaved") return sendM({ run_date: q.date, cards: [westRim, { ...multiDay, uploaded_at: "2026-10-04T20:00:00+00:00", uploaded_by: "Annie" }], guest_lists_done: { completed_by: "Annie", completed_at: "2026-10-04T22:40:00+00:00" } });
      return sendM({ run_date: q.date, cards: ctl.emptyCards === "allHidden" ? [westRim, multiDay] : [
        westRim,
        multiDay,
        { ...card(4, "Hoover Dam"), uploaded: true, pax: 0, guests: 0, buses: 1, farm_out_buses: 0, mode: "single", not_on_bus: 0, buses_needed: 0, guests_per_bus: 50, bus_pax: {}, gone_orders: 1 },
        { ...card(9, "Ghost Tour"), uploaded: true, pax: 0, guests: 0, buses: 0, farm_out_buses: 1, mode: "single", not_on_bus: 0, buses_needed: 0, guests_per_bus: 50, bus_pax: {}, gone_orders: 2 },
      ] });
    }
    // emptyHoover：Hoover Dam 也有卡片、没客人（没排车）⇒ Step 2 收起来（Annie 2026-10-15）。
    // closedHoover（数字 = 名单上的人数）：Hoover Dam 有卡片、没排车、1 张取消 / 改期留在名单上；2026-10-06 的 CCL 关了这个团（prefill closures）。
    if (ctl.closedHoover != null) return sendM({ run_date: q.date, cards: [{ ...card(3, "West Rim Bus Tour"), uploaded: true, pax: 9, guests: 4, buses: 2, mode: "lettered", not_on_bus: 0, buses_needed: 2, guests_per_bus: 5 }, { ...card(4, "Hoover Dam"), uploaded: true, pax: ctl.closedHoover, guests: ctl.closedHoover ? 1 : 0, buses: 0, mode: "none", not_on_bus: ctl.closedHoover, buses_needed: ctl.closedHoover ? 1 : 0, guests_per_bus: 50, gone_orders: 1 }] });
    return sendM({ run_date: q.date, cards: [card(3, "West Rim Bus Tour"), card(9, "Ghost Tour"), ...(ctl.emptyHoover ? [card(4, "Hoover Dam")] : [])] });
  }
  send(res, 404, { detail: "mock: not found" });
}).listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("da mock on", process.env.MOCK_PORT || 8799));
