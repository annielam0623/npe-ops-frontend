// 模拟后端：Orders。控制：POST /__ctl {fail401, failExport, partner}；GET /__log。
// partner = 勾了的项数组：/api/me 回 role=partner（ZZ Test Partner），/api/me/permissions 回这些项；null = 照旧（这些接口 404）。
const http = require("http");
const staffPerm = require("./staff-perm-mock");
const staffNotes = require("./staff-notes-mock");
const agencyMock = require("./agency-mock");
const ctl = { fail401: false, failExport: false, partner: null, mirror: false };
// G446：订单页 Pickup time 三选一的状态，按日期（ctl.pickupTime = "choose" 时重置）。后端一次只查一天，没有的日期 ⇒ items []。
// G446 后续：ctl.pickupMulti ⇒ 详情带 manifest_links 11-13 / 11-14 两天，11-14 另有一项 UAC01 要选（多日期单）；
// ctl.pickupDup ⇒ 11-13 同一产品 GCW01 回两行（先一行 ok、再一行 choose，同后端 Main Manifest 分两行）。
let pickupByDate = {};
const pickItem = (o) => ({ product_code: "GCW01", product_label: "Grand Canyon West Rim Bus Tour", status: "choose", choice: null, rezdy: "11:40 PM", ours: "6:30 AM", manual: "", effective: "", guest_rezdy: "11:25 PM", guest_ours: "6:15 AM", guest_effective: "", ...o });
function pickupReset() {
  pickupByDate = { "2026-11-13": { order_number: "CHDZZ8J8VYD", tour_date: "2026-11-13", items: [...(ctl.pickupDup ? [pickItem({ status: "ok", rezdy: "6:30 AM", guest_rezdy: "6:15 AM" })] : []), pickItem()] } };
  // ctl.pickupSame ⇒ 11-14 那项也是 GCW01（同一产品两天；后端选择按 (单号, 产品) 只存一份，存一天两天都变）。
  if (ctl.pickupMulti) pickupByDate["2026-11-14"] = { order_number: "CHDZZ8J8VYD", tour_date: "2026-11-14", items: [ctl.pickupSame ? pickItem() : pickItem({ product_code: "UAC01", product_label: "Upper Antelope Canyon Bus Tour", rezdy: "4:30 AM", ours: "4:10 AM", guest_rezdy: "4:15 AM", guest_ours: "3:55 AM" })] };
}
pickupReset();
// Mirror 占位数据：CHDZZ2 ↔ NPE-ZZ1001；CHDZZ4 对上两张 TripGuru 单。
// 形状照后端 95 合同（95281e41）：[{order_number, source, matched_by}]，按单号排。
const MIRROR = {
  CHDZZ2: [{ order_number: "NPE-ZZ1001", source: "tripguru", matched_by: ["reseller_ref"] }],
  "NPE-ZZ1001": [{ order_number: "CHDZZ2", source: "rezdy", matched_by: ["reseller_ref"] }],
  CHDZZ4: [{ order_number: "NPE-ZZ1002", source: "tripguru", matched_by: ["guest_session"] }, { order_number: "NPE-ZZ1003", source: "tripguru", matched_by: ["guest_session", "reseller_ref"] }],
};
const log = [];
const row = (i, o = {}) => ({ order_number: `CHDZZ${i}`, lane: "legacy", name: `ZZ Guest ${i}`, email: `g${i}@x`, phone: i % 2 ? "—" : `+1555${i}`, product_name: "Upper Antelope Bus Tour With Lunch And More", product_type: i % 3 === 0 ? "ticket" : "bus_tour", tour_date: "10/05/2026", pickup_time: "7:00 AM", pickup_location: "Aria", quantities: "2", agent_name: "Viator", source: "rezdy", created_at: "10/1/2026 9:00 AM", updated_at: "10/2/2026 9:00 AM", status: ["confirmed", "pending", "cancelled", "WEIRD"][i % 4], ...o });
const all = Array.from({ length: 70 }, (_, i) => row(i + 1));
const detail = {
  CHDTESTORDER1: {
    order_number: "CHDTESTORDER1", status: "confirmed", source: "excel", booking_type: "bus_tour", editable: true,
    guest: { name: "ZZ Test Guest", email: "zz@x", phone: "+1555", pax: 2 },
    product: { code: "UAC01", name: "Upper Antelope", type: "upper_antelope", tour_date: "10/05/2026", tour_time: "", pickup_time: "7:00 AM", pickup_location: "Aria", item_count: 2 },
    ops: { driver: "Bob", vehicle_no: "B1", driver_phone: "", agent_name: "Viator", confirmation_no: "C-1", tt_number: "", lunch_turkey: 1, lunch_veggie: 1, lunch_beef: 0 },
    // tg-order-fields（后端 355d177e）：Rezdy 单 commission = 订单 commission，receivable 恒 null。
    price: { total_amount: 199.5, currency: "USD", total_paid: 199.5, total_due: 0, overridden: true, sale_amount: 199.5, commission: 20, receivable: null },
    items_detail: [{ productName: "Upper Antelope", quantities: [{ optionLabel: "Adult", optionPrice: 99.75, value: 2 }], participants: [{ fields: [{ label: "Ticket Barcode", value: "ABCDEF123456" }, { label: "Name", value: "ZZ" }] }] }],
    order_detail: { resellerName: "Viator", commission: 20, paymentOption: "CC", resellerReference: "V-1", sourceChannel: "API", resellerComments: "<b>hi</b>" },
    special_requirements: "", notes: "", created_at: "10/1/2026", updated_at: "10/2/2026",
    activity_log: [{ id: 1, event_type: "field_updated", detail: "confirmation_no: 'C-0' → 'C-1'", actor: "annie", actor_type: "staff", created_at: "10/2/2026 9:00 AM" }],
    booking_notes: [],
  },
};
// G297：Notice 点进来的那一单（酒店空着）。
detail.CHDZZ8J8VYD = { ...detail.CHDTESTORDER1, order_number: "CHDZZ8J8VYD", editable: false, guest: { name: "ZZ Test Annie", email: "azhou@nationalparkexpress.com", phone: "+15550100000", pax: 2 }, product: { ...detail.CHDTESTORDER1.product, code: "GCW01", name: "Grand Canyon West Rim Bus Tour", type: "bus_tour", tour_date: "11/13/2026", pickup_location: "", pickup_time: "6:30 AM" } };
detail.CHDTBD = { ...detail.CHDTESTORDER1, order_number: "CHDTBD", editable: false, product: { ...detail.CHDTESTORDER1.product, pickup_location: "TBD" } };
detail.CHDSPACES = { ...detail.CHDTESTORDER1, order_number: "CHDSPACES", editable: false, product: { ...detail.CHDTESTORDER1.product, pickup_location: "   " } };
detail.CHDNODATE = { ...detail.CHDTESTORDER1, order_number: "CHDNODATE", product: { ...detail.CHDTESTORDER1.product, tour_date: "" } };
detail.CHDNEW = { ...detail.CHDTESTORDER1, order_number: "CHDNEW", editable: false, price: { ...detail.CHDTESTORDER1.price, overridden: false } };
// G280（后端 task/tripguru-intake 26fdfa29）：ctl.tripguru = 列表最前面两张 TripGuru 单（source tripguru、小写 status、pickup / agent「—」）。
const TG_ROWS = [
  { ...row(901), order_number: "NPE-ZZ1001", lane: "tripguru", source: "tripguru", status: "confirmed", name: "ZZ TripGuru One", phone: "+15550109001", product_name: "Grand Canyon West Rim Bus Tour", product_type: "bus_tour", pickup_time: "—", pickup_location: "—", agent_name: "—", quantities: "2" },
  { ...row(902), order_number: "NPE-ZZ1002", lane: "tripguru", source: "tripguru", status: "pending", name: "ZZ TripGuru Two", phone: "—", email: "tg2@x", product_name: "Antelope Canyon Tickets", product_type: "ticket", pickup_time: "—", pickup_location: "—", agent_name: "—", quantities: "3" },
];
detail["NPE-ZZ1001"] = {
  ...detail.CHDTESTORDER1, order_number: "NPE-ZZ1001", status: "confirmed", source: "tripguru", booking_type: "bus_tour", editable: false,
  guest: { name: "ZZ TripGuru One", email: "azhou@nationalparkexpress.com", phone: "+15550109001", pax: 2 },
  product: { code: "GCW01", name: "Grand Canyon West Rim Bus Tour", type: "bus_tour", tour_date: "11/12/2026", tour_time: "", pickup_time: "—", pickup_location: "—", item_count: 1 },
  ops: { driver: "", vehicle_no: "", driver_phone: "", agent_name: "", confirmation_no: "", tt_number: "", lunch_turkey: 0, lunch_veggie: 0, lunch_beef: 0 },
  price: { total_amount: 258, currency: "USD", total_paid: 258, total_due: 0, overridden: false },
  // 形状照后端 docs/integrations/tripguru-webhook-handoff-2026-11-10.md 第 2 节样例（35 转）：units {unitId, label, quantity}、startsAt / endsAt 带时区；
  // bookingFields / participants 形状未知，这里放一个通用键值的例子（真单到了再换）。
  items_detail: [{ itemId: "it-1", product: { id: "p-1", code: "GCW01", name: "Grand Canyon West Rim Bus Tour" }, selection: { kind: "timed", serviceDate: "2026-11-12", startsAt: "2026-11-12T07:30:00-08:00", endsAt: "2026-11-12T18:00:00-08:00", timezone: "America/Los_Angeles", option: { id: "o-1", code: "STD", name: "Standard" }, units: [{ unitId: "u-1", label: "Adult", quantity: 2 }] }, bookingFields: [{ key: "hotel", value: "ZZ Test Hotel" }], participants: [] }],
  order_detail: { orderNumber: "NPE-ZZ1001", status: "confirmed", resellerReference: "TG-ZZ-77", supplier: { internalNote: "ZZ Test internal note: guest asked for a window seat." }, notes: "Celebrating an anniversary" },
  special_requirements: "Celebrating an anniversary", notes: "", created_at: "11/10/2026", updated_at: "11/10/2026",
  activity_log: [], booking_notes: [],
};
// 没有内部备注（internalNote null）⇒ 详情不出 Internal note 卡。
detail["NPE-ZZ1002"] = { ...detail["NPE-ZZ1001"], order_number: "NPE-ZZ1002", status: "pending", order_detail: { ...detail["NPE-ZZ1001"].order_detail, orderNumber: "NPE-ZZ1002", supplier: { internalNote: null } } };
// tg-order-fields（后端 355d177e，文字照 app/services/tg_pickup.py pickup_check 原句）：
// ZZ2001 = TG 有佣金 + 时间对不上 + 集合说明（带一段 HTML，看是不是当纯文本）；ZZ2002 = TG 没佣金 + 冲突、没说明；ZZ2003 = TG 酒店空着。
const TG_BASE = detail["NPE-ZZ1001"];
detail["NPE-ZZ2001"] = {
  ...TG_BASE, order_number: "NPE-ZZ2001",
  product: { ...TG_BASE.product, pickup_time: "5:05 AM", pickup_location: "The STRAT Hotel", pickup_instructions: "Meet outside the Tour and Travel Lobby Entrance by rideshare pickup area. <b>ZZ</b>" },
  pickup_check: { kind: "mismatch", tg_time: "4:50 AM", our_time: "5:05 AM", text: "TripGuru's pickup time (4:50 AM) doesn't match ours (5:05 AM). Check it in TripGuru." },
  price: { total_amount: 124, currency: "USD", total_paid: 124, total_due: 0, overridden: false, sale_amount: 124, commission: 24.8, receivable: 99.2 },
};
detail["NPE-ZZ2002"] = {
  ...TG_BASE, order_number: "NPE-ZZ2002",
  product: { ...TG_BASE.product, pickup_time: "4:20 AM", pickup_location: "Excalibur Hotel", pickup_instructions: "", pickup_address: "3850 S Las Vegas Blvd, Las Vegas, NV 89109" },
  pickup_check: { kind: "conflict", tg_time: null, our_time: "4:20 AM", text: "Rezdy orders for this tour and hotel have different pickup times; using the earliest (4:20 AM). Please check." },
  price: { total_amount: 149, currency: "USD", total_paid: 149, total_due: 0, overridden: false, sale_amount: 149, commission: null, receivable: 149 },
};
detail["NPE-ZZ2003"] = {
  ...TG_BASE, order_number: "NPE-ZZ2003",
  product: { ...TG_BASE.product, pickup_time: "", pickup_location: "", pickup_instructions: "" },
  pickup_check: null,
};

// ── G405 订单页（后端 d49f66bb，契约 docs/interfaces/g405-order-page-2026-12-04.md）──
// CHDZZ405 = 两个产品 + 第二个号码 + 接客地址 / 说明 + 整单问题；第 2 项票号要遮住。
// CHDZZ405B = 一个产品、第二个号码跟主号码只差 +1（G421）、没有整单问题；CHDZZ405E = items 空 ⇒ 照旧 Ticket Breakdown。
detail.CHDZZ405 = {
  ...detail.CHDTESTORDER1, order_number: "CHDZZ405", source: "rezdy", editable: false,
  guest: { name: "ZZ Test Guest", email: "azhou@nationalparkexpress.com", phone: "+1 702 555 0100", other_phone: "+1 213 555 0199", pax: 3 },
  product: { code: "PYZF0H", name: "Grand Canyon West Rim + Skywalk", type: "bus_tour", tour_date: "03/17/2027", tour_time: "5:15 AM", pickup_time: "4:55 AM", pickup_location: "Excalibur Hotel", pickup_address: "3850 S Las Vegas Blvd, Las Vegas, NV 89109", pickup_instructions: "Meet at the Tour Bus Lobby, south entrance, 15 minutes early. <b>ZZ</b>", item_count: 2 },
  price: { total_amount: 587, currency: "USD", total_paid: 587, total_due: 0, overridden: false, sale_amount: 587, commission: null, receivable: null },
  items: [
    { code: "PYZF0H", name: "Grand Canyon West Rim + Skywalk", tour_date: "03/17/2027", tour_time: "5:15 AM", pickup_time: "4:55 AM", pickup_location: "Excalibur Hotel", pickup_address: "3850 S Las Vegas Blvd, Las Vegas, NV 89109", pickup_instructions: "Meet at the Tour Bus Lobby, south entrance, 15 minutes early.", pax: 2, options: [{ label: "Adult", value: 2 }], amount: 458, guest_answers: [[{ label: "First Name", value: "ZZ Test" }, { label: "Last Name", value: "Guest" }, { label: "Mobile", value: "+1 702 555 0100" }], [{ label: "First Name", value: "ZZ Test" }, { label: "Last Name", value: "Friend" }]] },
    { code: "PHD7K2", name: "Hoover Dam Express", tour_date: "03/18/2027", tour_time: "8:00 AM", pickup_time: "7:30 AM", pickup_location: "Excalibur Hotel", pickup_address: "3850 S Las Vegas Blvd, Las Vegas, NV 89109", pickup_instructions: "", pax: 1, options: [{ label: "Hoover Dam Ticket", value: 1 }], amount: 129, guest_answers: [[{ label: "Ticket number", value: "HD99004821" }]] },
  ],
  booking_fields: [{ label: "How did you hear about us?", value: "Hotel concierge" }, { label: "Special Requirements", value: "One guest uses a cane." }],
  // 原始 items（老车道整单一份）：单价从这里取。第 2 项故意排在前面，看是不是按代码 + 时间配。
  items_detail: [
    { productCode: "PHD7K2", productName: "Hoover Dam Express", startTimeLocal: "2027-03-18 08:00:00", quantities: [{ optionLabel: "Hoover Dam Ticket", optionPrice: 129, value: 1 }] },
    { productCode: "PYZF0H", productName: "Grand Canyon West Rim + Skywalk", startTimeLocal: "2027-03-17 05:15:00", quantities: [{ optionLabel: "Adult", optionPrice: 229, value: 2 }] },
  ],
  special_requirements: "One guest uses a cane.",
};
detail.CHDZZ405B = {
  ...detail.CHDZZ405, order_number: "CHDZZ405B",
  guest: { ...detail.CHDZZ405.guest, phone: "+17025550100", other_phone: "7025550100" },
  product: { ...detail.CHDZZ405.product, item_count: 1 },
  items: [detail.CHDZZ405.items[0]],
  booking_fields: [],
};
detail.CHDZZ405E = { ...detail.CHDZZ405, order_number: "CHDZZ405E", guest: { ...detail.CHDZZ405.guest, other_phone: "" }, product: { ...detail.CHDZZ405.product, pickup_address: "", item_count: 1 }, items: [], booking_fields: [] };
// 列表：ctl.g405 ⇒ 最前面三行；q 按主号码和第二个号码的数字都搜（契约第 2 节）。
const G405_ROWS = [
  { ...row(405), order_number: "CHDZZ405", name: "ZZ Test Guest", phone: "+1 702 555 0100", other_phone: "+1 213 555 0199" },
  { ...row(406), order_number: "CHDZZ406", name: "ZZ Test Other", phone: "+1 213 555 0199", other_phone: "" },
  { ...row(407), order_number: "CHDZZ405B", name: "ZZ Test Plus One", phone: "+17025550100", other_phone: "7025550100" },
];

// Farm out（G40）：查单时两套上车资料；lead_with 由后端定（partner = 通知发出后到发车后 1 小时）。
const FV = { partner_pickup: { hotel: "Bellagio South Tour Lobby", checkin_time: "06:40", depart_time: "06:50" }, notice_sent_at: null, notice_sent_by: null };
detail.CHDFOP = { ...detail.CHDTESTORDER1, order_number: "CHDFOP", editable: false, farm_out_view: { ...FV, lead_with: "partner", notice_sent_at: "2026-10-15T18:12:00-07:00", notice_sent_by: "Annie" } };
detail.CHDFOO = { ...detail.CHDTESTORDER1, order_number: "CHDFOO", editable: false, farm_out_view: { ...FV, lead_with: "ours" } };

// ★ Note 打通（后端合同 v1）：CHDSN1 两个产品（Bus + Skywalk），CHDSN2 一个产品；对话里一条客人短信 + 一条 ★ Note。
// ctl.sn = 新后端（详情带 staff_notes，/api/staff-notes 有）；没设 = 旧后端（不带 staff_notes，Chat history 照旧混着）。
const SN_BOOKING_NOTES = [
  { id: 8001, author: "", direction: "sms_in", body: "ZZ guest: running late, sorry!", sms_status: null, email_status: null, created_at: "2026-11-21 07:58" },
  { id: 9002, author: "ZZ Test Annie", direction: "staff_note", body: "Bus 3 is full, @ZZ Test Lily please move this order to Bus 4.", sms_status: null, email_status: null, created_at: "2026-11-21 09:14" },
];
detail.CHDSN1 = { ...detail.CHDTESTORDER1, order_number: "CHDSN1", editable: false, product: { ...detail.CHDTESTORDER1.product, code: "GCW01", name: "Grand Canyon West Bus", item_count: 2 }, booking_notes: SN_BOOKING_NOTES };
detail.CHDSN2 = { ...detail.CHDTESTORDER1, order_number: "CHDSN2", editable: false, product: { ...detail.CHDTESTORDER1.product, item_count: 1 }, booking_notes: SN_BOOKING_NOTES };
// 后端 c76644da（orders.py:935）：新后端每单都带 staff_notes（没有 = []）；partner 也带（只读，Annie 2026-11-22「partner 都能看」）。
function withStaffNotes(id, body) {
  if (!ctl.sn) return body;
  return { ...body, staff_notes: staffNotes.SN_ORDERS[routed(id) ?? id]?.notes ?? [] };
}
// tg-pack-full（后端 bb，docs/interfaces/tg-pack-full-2026-12-03.md）：ctl.countedAs = { "NPE-…": ["CHD…", …] }。
// 列表行和详情都带 counted_as；只有一张时详情的 activity_log / staff_notes 读那张 Rezdy 单；
// 在 TG 单上 POST note ⇒ 存到 Rezdy 单、回 refiled_from；ctl.refileFail ⇒ 400 契约原句。
const routed = (id) => (ctl.countedAs?.[id]?.length === 1 ? ctl.countedAs[id][0] : null);
detail.CHDSN2.activity_log = [{ id: 7101, event_type: "sent", detail: "ZZ Rezdy activity: tour confirmation sent", actor: "ZZ Test Staff", actor_type: "staff", created_at: "12/22/2026 4:12 PM" }];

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
// 后端 G204（bd 0ee8d00）：partner 的订单详情各层（含嵌套）去掉代理商 / 佣金 / 付款这些 key，ops.agent_name 为 ""；列表 agent_name 为「—」。
const PARTNER_STRIP = ["resellerName", "commission", "paymentOption", "resellerReference", "resellerComments", "resellerAlias", "resellerId", "resellerSource", "resellerUser", "payments"];
function strip(v) {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => !PARTNER_STRIP.includes(k)).map(([k, x]) => [k, strip(x)]));
  return v;
}
function forPartner(d) {
  return { ...d, order_detail: strip(d.order_detail), items_detail: strip(d.items_detail), ops: { ...d.ops, agent_name: "" } };
}
// 题 8（后端 36 task/agent-view）：没勾 orders.money_view ⇒ 详情 price = null、ops.agent_name = ""、去掉代理商 / 付款 / 金额；列表 agent_name「—」。
// ctl.keepMoney = true ⇒ 模拟旧后端（照样给），看前端自己藏不藏。
// G405（后端 79a871b2，docs/interfaces/g405-tg-order-fields-2026-12-03.md 第 2 节）：ctl.tgBlock ⇒ NPE- 单的详情带顶层 tripguru。
// 两个项目：第 1 项全有；第 2 项 pickup / commercial = null、没有题目和参与人。internal_note 带一段 HTML，看是不是按纯文本显示。
const TG_BLOCK = {
  order_id: "7f3c2a91-1b0e-4c55-9d2e-6a1f0c8e44b2", origin: "supplier", channel: "api",
  reseller_name: "Wannar Travel", reseller_reference: "W-20261203-118", collection_policy: "FULL_AGENT",
  internal_note: "Guest asked for 2:00 PM slot; <b>agent</b> paid.", order_sale_amount: 411.0,
  created_at: "2026-12-03T18:20:08.629335Z", updated_at: "2026-12-03T18:24:00Z",
  items: [
    { item_id: "it-1", status: "confirmed", ticket_status: "issued", product_code: "PHSU5Q6F", product_name: "Lower Antelope Canyon Admission Ticket",
      option_code: "KEN_S_TOURS", option_name: "Ken's Tours", session_id: "s-1", service_date: "2026-12-24", starts_local: "2026-12-24 2:00 PM", timezone: "America/Phoenix",
      units: [{ label: "Adult", quantity: 3 }], extras: [],
      pickup: { name: "Wynn Hotel", address: "3131 S Las Vegas Blvd, Las Vegas, NV 89109", instructions: "Wait at the north entrance.", pickup_instructions: null },
      sale_amount: 327.0, unit_items: [{ name: "Adult", code: "ADULT", unit_amount: 109.0, sale_amount: 327.0 }],
      commercial: { pricing_model: "netRate", contract_sale_amount: 327.0, supplier_net_amount: 240.0, reseller_margin_amount: 87.0, catalog_retail_amount: 327.0, commission_amount: 12.5 },
      booking_fields: [{ label: "Antelope Confirmation #", value: null }, { label: "TT #", value: null }],
      participants: [
        { first_name: "Lily", last_name: "ZZ Test", email: "azhou@nationalparkexpress.com", phone: "+15550109001", booking_fields: [{ label: "Passport name", value: "LILY ZZ" }] },
        { first_name: null, last_name: null, email: null, phone: null, booking_fields: [] },
      ] },
    { item_id: "it-2", status: "confirmed", ticket_status: null, product_code: "HSB9K2", product_name: "Horseshoe Bend Entry",
      option_code: "GENERAL", option_name: "General", session_id: "s-2", service_date: "2026-12-24", starts_local: "2026-12-24 4:30 PM", timezone: "America/Phoenix",
      units: [{ label: "Adult", quantity: 3 }], extras: [{ name: "Parking pass", quantity: "1" }], pickup: null,
      sale_amount: 84.0, unit_items: [{ name: "Adult", code: "ADULT", unit_amount: 28.0, sale_amount: 84.0 }], commercial: null,
      booking_fields: [], participants: [] },
  ],
};
// 同后端 orders.py：partner / 没勾 money_view 都去掉 PARTNER_HIDDEN（代理商、付款方、commercial）；没勾 money_view 另去 channel / pricing；
// internalNote 只对 partner 去（PARTNER_ONLY_HIDDEN）。
function tgBlockFor() {
  let b = TG_BLOCK;
  const noMoney = lacksMoney();
  if (ctl.partner || noMoney)
    b = { ...b, reseller_name: null, reseller_reference: null, collection_policy: null, items: b.items.map((it) => ({ ...it, commercial: null })) };
  if (noMoney)
    b = { ...b, channel: null, order_sale_amount: null, items: b.items.map((it) => ({ ...it, sale_amount: null, unit_items: [] })) };
  if (ctl.partner) b = { ...b, internal_note: null };
  return b;
}
function lacksMoney() {
  if (ctl.keepMoney) return false;
  const ticks = ctl.staffPerms || ctl.partner;
  return Array.isArray(ticks) && !ctl.superAdmin && !ticks.includes("orders.money_view");
}
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") {
    const cb = await readBody(req);
    Object.assign(ctl, cb);
    if (cb && cb.pickupTime === "choose") pickupReset();
    if (ctl.agencyReset) { agencyMock.reset(); ctl.agencyReset = false; }
    // G297：ctl.resetHotel ⇒ CHDZZ8J8VYD 的酒店重新变空（Refresh from Rezdy 会补上 Excalibur）。
    if (ctl.resetHotel) { detail.CHDZZ8J8VYD.product.pickup_location = ""; ctl.resetHotel = false; }
    return send(res, 200, ctl);
  }
  if (p === "/auth/login") { res.setHeader("Content-Type", "text/html"); return res.end("LOGIN"); }
  const entry = { method: req.method, path: p, query: url.search };
  log.push(entry);
  if (ctl.fail401) return send(res, 401, { detail: "Authentication required" });
  if (staffPerm(ctl, p, res, send)) return; // 10c：模拟员工权限总开关开着的员工 / Super Admin（staff-perm-mock.js）
  // GET（契约「GET /api/staff-notes」）：配上一张的 TG 单 ⇒ 那张 Rezdy 单的产品和 notes + counted_as（字符串）。
  if (ctl.countedAs && ctl.sn && p === "/api/staff-notes" && req.method === "GET" && routed(url.searchParams.get("order_number"))) {
    const on = url.searchParams.get("order_number");
    const o = staffNotes.SN_ORDERS[routed(on)];
    // tg-both-numbers（契约第 3 节）：ctl.countedAsList ⇒ 新后端，counted_as 是列表。
    return send(res, 200, { order_number: on, products: o.products, notes: o.notes, counted_as: ctl.countedAsList ? [routed(on)] : routed(on) });
  }
  if (ctl.countedAs && ctl.sn && p === "/api/staff-notes" && req.method === "POST") {
    const body = await readBody(req);
    entry.body = body;
    const to = routed(body.order_number);
    if (!to) return send(res, 404, { detail: "mock: not a paired TripGuru order" });
    if (ctl.refileFail) return send(res, 400, { detail: `This TripGuru booking is handled on Rezdy order ${to}. Open ${to} and add the note there.` });
    const o = staffNotes.SN_ORDERS[to];
    const prod = o.products.find((x) => x.code === body.product_code) ?? o.products[0];
    const n = { id: 9900 + o.notes.length, order_number: to, refiled_from: body.order_number, product_code: prod.code, product_name: prod.name, body: String(body.body).trim(), source: body.source, author: { username: "zzstaff", display_name: "ZZ Test Staff" }, created_at: new Date().toISOString(), mentions: [], mention_teams: [] };
    o.notes.unshift(n);
    return send(res, 201, { note: n });
  }
  if (await staffNotes(ctl, req, url, res, send, readBody, log)) return;
  if (await agencyMock(ctl, req, url, res, send, readBody, log)) return; // G444
  const q = url.searchParams;
  if (ctl.partner && p === "/api/me") {
    return send(res, 200, { id: 9, username: "zzpartner", display_name: "ZZ Test Partner", initials: "ZP", role: "partner", is_admin: false, is_superadmin: false, is_supervisor: false });
  }
  if (ctl.partner && p === "/api/settings/dashboard-widgets") {
    return send(res, 200, { widgets: [{ key: "staff_permissions", visibility: "super_admin_only", default: "super_admin_only", visible_to_me: false }] });
  }
  if (ctl.partner && p === "/api/me/permissions") {
    return send(res, 200, { is_superadmin: false, permissions: ctl.partner.map((code) => ({ code, module: code.split(".")[0], wired: true })), default_home: null });
  }
  if (p === "/api/operations/orders") {
    let rows = ctl.tripguru ? [...TG_ROWS, ...all] : all;
    // 置顶 75：q 以 TA- 开头 = 按 agent reference 搜（能看 agent 的人才对得上）：第一单带 reseller_reference + matched_agent_ref。
    if (q.get("q")?.startsWith("TA-")) rows = ctl.partner || lacksMoney() ? [] : [{ ...all[0], reseller_reference: "TA-55001", matched_agent_ref: true }];
    else if (ctl.g405 && q.get("q")) {
      const d = q.get("q").replace(/\D/g, "");
      rows = G405_ROWS.filter((r) => r.order_number.includes(q.get("q")) || (d.length >= 4 && [r.phone, r.other_phone].some((v) => v.replace(/\D/g, "").includes(d))));
    } else if (q.get("q")) rows = rows.filter((r) => r.order_number.includes(q.get("q")) || r.name.toLowerCase().includes(q.get("q").toLowerCase()));
    if (q.get("date_to") === "2000-01-01") rows = [];
    // Source 筛选（后端 source=rezdy|tripguru；rezdy 含旧表的单 = 行上 source "rezdy"）。
    if (q.get("source")) rows = rows.filter((r) => r.source === q.get("source"));
    const page = Number(q.get("page") || 1);
    let records = rows.slice((page - 1) * 50, page * 50);
    if (ctl.partner || lacksMoney()) records = records.map((r) => ({ ...r, agent_name: "—" }));
    // Mirror（占位形状，等后端 95 合同）：ctl.mirror ⇒ 每行带 mirror（另一个渠道的孪生单；没有 = []）。
    if (ctl.mirror) records = records.map((r) => ({ ...r, mirror: MIRROR[r.order_number] ?? [] }));
    if (ctl.countedAs) records = records.map((r) => ({ ...r, counted_as: ctl.countedAs[r.order_number] ?? [] }));
    // G444：ctl.agency ⇒ 每行带 has_agency_email（CHDZZ1 / CHDZZ3 true）。
    if (ctl.agency) records = records.map((r) => ({ ...r, has_agency_email: agencyMock.has(r.order_number) }));
    return send(res, 200, { total: rows.length, page, pages: Math.ceil(rows.length / 50), records });
  }
  if (p === "/api/operations/orders/export") {
    if (ctl.failExport) return send(res, 500, { detail: "Internal Server Error" });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="orders_2026-10-03.xlsx"');
    return res.end("XLSX");
  }
  let m = p.match(/^\/api\/operations\/orders\/([^/]+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const d = detail[id];
    // 置顶 51 B：ctl.mlinks = 新后端，详情带 manifest_links（一处）。
    const ml = ctl.pickupMulti && id === "CHDZZ8J8VYD" ? { manifest_links: ["2026-11-14", "2026-11-13", "2026-11-14"].map((d, i) => ({ date: d, tab: "bus", tab_label: "Bus Tour", pill: `g:${i}`, pill_label: "ZZ", row_keys: [`${id}|X|${d}|${i}`] })) } : ctl.mlinks ? { manifest_links: [{ date: "2026-10-03", tab: "bus", tab_label: "Bus Tour", pill: "g:3", pill_label: "Bryce & Zion", row_keys: [`${id}|PBZ|2026-10-03`] }] } : {};
    // No show 改方向（Annie 2026-11-17「动手」，N3 A / N8 A）：ctl.dayOfTour = "legs" 新后端带 day_of_tour（今天团期去 / 回程 + 改期前的旧团期）；"empty" = 带了但没有标记。
    const DOT = {
      legs: [
        { tour_date: "2026-10-05", leg: "", product_code: "UAC01",
          relay_mark: { value: "picked_up", label: "", by: "Mike", role: "relay", vehicle: "2101", at: "2026-10-05T06:58:00-07:00" },
          relay_original: { value: "picked_up", label: "", by: "Mike", role: "relay", vehicle: "2101", at: "2026-10-05T06:58:00-07:00" },
          bus_mark: { value: "boarded", label: "", by: "Lizzie", role: "staff", vehicle: null, at: "2026-10-05T09:15:00-07:00" },
          bus_original: { value: "no_show", label: "", by: "Joe", role: "guide", vehicle: "Bus A (3001)", at: "2026-10-05T07:12:00-07:00" } },
        { tour_date: "2026-10-05", leg: "return", product_code: "UAC01", relay_mark: null, relay_original: null, bus_mark: null, bus_original: null },
        { tour_date: "2026-10-03", leg: "", product_code: "UAC01",
          relay_mark: { value: "no_show", label: "", by: null, role: "relay", vehicle: "2104", at: "2026-10-03T06:50:00-07:00" },
          relay_original: { value: "no_show", label: "", by: null, role: "relay", vehicle: "2104", at: "2026-10-03T06:50:00-07:00" },
          bus_mark: { value: "no_show", label: "", by: "Joe", role: "guide", vehicle: "Bus B (3002)", at: "2026-10-03T07:15:00-07:00" },
          bus_original: { value: "no_show", label: "", by: "Joe", role: "guide", vehicle: "Bus B (3002)", at: "2026-10-03T07:15:00-07:00" } },
      ],
      empty: [],
    };
    if (ctl.dayOfTour) ml.day_of_tour = DOT[ctl.dayOfTour];
    if (ctl.countedAs && d) {
      ml.counted_as = ctl.countedAs[id] ?? [];
      const r = routed(id);
      if (r && detail[r]) ml.activity_log = detail[r].activity_log;
    }
    if (ctl.tgBlock && d && d.source === "tripguru") { ml.tripguru = tgBlockFor(); ml.product = { ...d.product, item_count: 2 }; }
    // G405 单价（后端 g405-item-unit-price 契约 2026-12-07）：ctl.unitPrice ⇒ items[].options[] 带 unit_price。
    // CHDZZ405：第 1 项 Adult 229；第 2 项故意给 135（跟原始 items_detail 的 129 不同，看是不是读新键），再加一种票 Rezdy 没给价 = null。
    let its = d?.items;
    if (ctl.unitPrice && its && id === "CHDZZ405")
      its = its.map((it, i) => ({ ...it, options: i === 0 ? it.options.map((o) => ({ ...o, unit_price: 229 })) : [...it.options.map((o) => ({ ...o, unit_price: 135 })), { label: "Parking pass", value: 1, unit_price: null }] }));
    // G405：没勾 orders.money_view ⇒ items[].amount 和 options[].unit_price 键去掉（契约）；partner 照给。
    if (lacksMoney() && its) its = its.map(({ amount, ...rest }) => ({ ...rest, options: rest.options.map(({ unit_price, ...o }) => o) }));
    if (its) ml.items = its;
    if (req.method === "GET") return d ? send(res, 200, withStaffNotes(id, { ...(lacksMoney() ? { ...forPartner(d), price: null } : ctl.partner ? forPartner(d) : d), ...ml })) : send(res, 404, { detail: "Order not found" });
    const body = await readBody(req);
    entry.body = body;
    if (!d.editable) return send(res, 409, { detail: "This order is stored in the new Rezdy table, which is read-only for now." });
    if (typeof body.lunch_turkey === "number" && body.lunch_turkey < 0) return send(res, 422, { detail: [{ loc: ["body", "lunch_turkey"], msg: "Input should be greater than or equal to 0" }] });
    if ("confirmation_no" in body) d.ops.confirmation_no = body.confirmation_no ?? "";
    for (const k of ["lunch_turkey", "lunch_veggie", "lunch_beef"]) if (k in body) d.ops[k] = body[k];
    let priced = false;
    for (const k of ["total_amount", "total_paid", "total_due", "currency"]) if (k in body) { d.price[k] = body[k]; priced = true; }
    if (priced) d.price.overridden = true;
    return send(res, 200, { updated: Object.keys(body).length, fields: Object.keys(body), price_overridden: priced });
  }
  // 置顶 111「Refresh from Rezdy」（后端 3e 形状）：ctl.refresh = updated | same | cancelled | not_applied | kept | 404 | 409feed | 409busy | 502 | 503 | 500；没设 = updated。
  m = p.match(/^\/api\/operations\/orders\/([^/]+)\/refresh-from-rezdy$/);
  if (m && req.method === "POST") {
    const id = decodeURIComponent(m[1]);
    const d = detail[id];
    const err = { 404: [404, "Order not found in Rezdy. Nothing was changed."], "409feed": [409, "This order is not in Order List's Rezdy feed, so it cannot be refreshed from Rezdy."], "409busy": [409, "A refresh for this order is already running. Please wait a moment."], 502: [502, "Could not reach Rezdy. Nothing was changed. Please try again in a minute."], 503: [503, "Refresh from Rezdy is not available right now. Nothing was changed."], 500: [500, "Could not save the update from Rezdy. Nothing was changed."] }[ctl.refresh];
    if (ctl.refreshDelay) await new Promise((r) => setTimeout(r, ctl.refreshDelay));
    if (err) return send(res, err[0], { detail: err[1] });
    const kind = ctl.refresh || "updated";
    const base = { order_number: id, rezdy_status: "CONFIRMED", kept: [] };
    if (kind === "same") return send(res, 200, { ...base, result: "updated", message: "Already up to date with Rezdy. Nothing changed.", changed: [] });
    if (kind === "not_applied") return send(res, 200, { ...base, result: "not_applied", rezdy_status: "PROCESSING", message: "Rezdy sent this order without its details (status PROCESSING). Nothing was changed.", changed: [] });
    if (kind === "cancelled") { d.status = "cancelled"; return send(res, 200, { ...base, result: "updated", rezdy_status: "CANCELLED", message: "This order is CANCELLED in Rezdy. Order List now shows it as cancelled.", changed: [{ field: "Status", before: "CONFIRMED", after: "CANCELLED" }] }); }
    if (kind === "kept") return send(res, 200, { ...base, result: "updated", message: "Updated from Rezdy: 1 field(s) changed. Rezdy has no phone for this order — kept the existing one.", changed: [{ field: "Email", before: "old@x", after: "new@x" }], kept: ["Phone"] });
    // G297：酒店空着的单 Refresh 后 Rezdy 补上了酒店。
    if (!d.product.pickup_location) {
      d.product = { ...d.product, pickup_location: "Excalibur" };
      return send(res, 200, { ...base, result: "updated", message: "Updated from Rezdy: 1 field(s) changed.", changed: [{ field: "Pickup location", before: null, after: "Excalibur" }] });
    }
    const before = d.guest.phone;
    d.guest = { ...d.guest, phone: "+15550109999" };
    d.activity_log = [{ id: 9001, event_type: "refreshed_from_rezdy", detail: `Refreshed from Rezdy — Phone: '${before}' → '+15550109999'`, actor: "ZZ Test Staff", actor_type: "staff", created_at: "11/9/2026 9:40 PM" }, ...(d.activity_log || [])];
    return send(res, 200, { ...base, result: "updated", message: "Updated from Rezdy: 2 field(s) changed.", changed: [{ field: "Phone", before, after: "+15550109999" }, { field: "Pickup time (P0ABCD)", before: null, after: "5:45 AM" }] });
  }
  // G446 三选一（后端 370f8aba manifests_api.py）：ctl.pickupTime = "choose" | "empty" | null（null = 旧后端 404）；
  // ctl.pickupPut400 ⇒ PUT 回 400 原话。POST /__ctl {pickupTime:"choose"} 会把状态重置成没选。
  if (p === "/api/manifests/pickup-time") {
    if (!ctl.pickupTime) return send(res, 404, { detail: "Not Found" });
    if (req.method === "PUT") {
      const body = await readBody(req);
      entry.body = body;
      if (ctl.pickupPut400) return send(res, 400, { detail: "Rezdy's pickup time already matches ours. Nothing to choose." });
      const pickupState = pickupByDate[body.date];
      const it = pickupState && pickupState.items.find((i) => i.product_code === body.product_code && i.status !== "ok");
      if (!it) return send(res, 400, { detail: `${body.order_number} has no pickup time to check on ${body.date}. Reload the page.` });
      const fmt = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`; };
      const minus15 = (clock) => { const mm = /^(\d+):(\d+) (AM|PM)$/.exec(clock); if (!mm) return ""; let x = ((+mm[1] % 12) + (mm[3] === "PM" ? 12 : 0)) * 60 + +mm[2] - 15; x = (x + 1440) % 1440; return fmt(`${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`); };
      it.status = "chosen"; it.choice = body.choice;
      it.manual = body.choice === "manual" ? fmt(body.manual_time) : "";
      it.effective = body.choice === "rezdy" ? it.rezdy : body.choice === "ours" ? it.ours : it.manual;
      it.guest_effective = minus15(it.effective);
      // 同后端：选择按 (单号, 产品) 只存一份 ⇒ 别的天同一产品要选的行也跟着变。
      for (const day of Object.values(pickupByDate)) for (const o of day.items) if (o !== it && o.product_code === it.product_code && o.status !== "ok") Object.assign(o, { status: it.status, choice: it.choice, manual: it.manual, effective: it.effective, guest_effective: it.guest_effective });
      return send(res, 200, pickupState);
    }
    const q = new URL(req.url, "http://x").searchParams;
    const day = pickupByDate[q.get("date")];
    return send(res, 200, ctl.pickupTime === "empty" || !day ? { order_number: q.get("order_number"), tour_date: q.get("date"), items: [] } : { ...day, order_number: q.get("order_number") });
  }
  // G297：Order 页「Send tour confirmation」。ctl.sendTour = sent | nohotel | 400 | failed；没设 = sent。
  if (p === "/api/manifests/send-tour-order" && req.method === "POST") {
    const body = await readBody(req);
    entry.body = body;
    if (ctl.sendDelay) await new Promise((r) => setTimeout(r, ctl.sendDelay));
    const kind = ctl.sendTour || "sent";
    if (kind === "400") return send(res, 400, { detail: `Order ${body.order_number} is not on the Main manifest for ${body.date}. Nothing was sent.` });
    const d = detail[body.order_number] || {};
    const name = d.guest?.name || "ZZ Test Guest";
    const g = { tour_type: "grand_canyon_west", batch_id: 701, total: 1, sent: 0, results: [], skipped: [], blocked: [] };
    if (kind === "nohotel") g.skipped.push({ order: body.order_number, order_number: body.order_number, name, reason: "no_pickup_location", message: "Pickup location is empty in Rezdy" });
    else if (kind === "failed") g.results.push({ order: body.order_number, name, email_status: "failed: SendGrid 550 mailbox unavailable", sms_status: "failed: Twilio 21211 invalid number" });
    else { g.sent = 1; g.results.push({ order: body.order_number, name, email_status: "sent", sms_status: "sent" }); }
    return send(res, 200, { checked_at: "2026-11-12T10:00:00-08:00", sent: g.sent, groups: [g] });
  }
  m = p.match(/^\/api\/operations\/orders\/([^/]+)\/unlock-price$/);
  if (m) { detail[decodeURIComponent(m[1])].price.overridden = false; return send(res, 200, { unlocked: true }); }
  send(res, 404, { detail: "mock: not found" });
}).listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("orders mock on 8799"));
