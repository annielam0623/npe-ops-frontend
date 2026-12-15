import type { StaffNote } from "@/lib/staff-notes-api";

import type { OrderReport } from "./daily-report";
import type { FarmOutView } from "./farm-out";
import type { TrackingMark } from "./morning-tracking";

/** 订单页 Day of tour 卡的一段：某个团期、某个产品、去程（leg ""）或回程（"return"）。 */
export interface DayOfTourLeg {
  tour_date: string;
  leg: string;
  /** 对不上订单产品时是 ""（G321 合同），这时用 product_name。 */
  product_code: string;
  /** G321 合同第 4 节：Main manifest 上的产品名（旧后端没有）。 */
  product_name?: string;
  relay_mark: TrackingMark | null;
  relay_original: TrackingMark | null;
  bus_mark: TrackingMark | null;
  bus_original: TrackingMark | null;
}

/** GET /api/operations/orders 的一行。缺的值是字符串 "—"（不是 null），日期是显示用的文字。 */
export interface OrderRow {
  order_number: string;
  /** G444（后端 agency-emails-2026-12-12 第 4 条）：这张单（或它的 TG / Rezdy 孪生单）有旅行社邮件 ⇒ 单号旁边小信封。旧后端没有。 */
  has_agency_email?: boolean;
  lane: string;
  name: string;
  email: string;
  phone: string;
  product_name: string;
  /** bus_tour / ticket / 其他 / "—"。 */
  product_type: string;
  /** "MM/DD/YYYY" 或 "—"。 */
  tour_date: string;
  pickup_time: string;
  pickup_location: string;
  quantities: string;
  agent_name: string;
  source: string;
  created_at: string;
  updated_at: string;
  /** confirmed / pending / cancelled / Rezdy 原值 / "—"。 */
  status: string;
  /**
   * 置顶 75（Annie「同意全部推荐。动手」，定 B）：Agent reference（Rezdy resellerReference）。只有 orders.money_view 的人后端才给、
   * 才按它搜；旧后端没有。
   */
  reseller_reference?: string;
  /** 这一行是靠 agent reference 对上的（后端标；没权限的人永远不会是 true）。 */
  matched_agent_ref?: boolean;
  /**
   * tg-both-numbers（后端 5c，契约 docs/interfaces/tg-both-numbers-2026-12-04.md 第 2 节）：true = 这一行不是 q 直接对上的，
   * 是 q 对上的那张单的 TG ↔ Rezdy 同一单（order_mirror 配对，同 Mirror 列）被一起带出来的。旧后端没有这个键。
   */
  matched_by_mirror?: boolean;
  /**
   * G405（后端 d49f66bb，契约 docs/interfaces/g405-order-page-2026-12-04.md 第 2 节）：客人的第二个电话（Rezdy 发了两个不同的号）；
   * 没有 / TripGuru ⇒ ""；q 也按它搜。旧后端没有这个键。
   */
  other_phone?: string;
  /**
   * Mirror：另一个渠道的孪生单（Rezdy 行给 TripGuru 单号，TripGuru 行给 Rezdy 单号）；没有 = []，按单号排。
   * 后端 95（95281e41）：新后端每行都有这个键；旧后端没有 ⇒ Orders 页不出 Mirror 列。缓存 60 秒；查不到 = []。
   */
  /** tg-pack-full：TripGuru 行配上的 Rezdy 单号；Mirror 格写「Counted on CHDxxx」。没有 / Rezdy 行 ⇒ []。 */
  counted_as?: string[];
  mirror?: OrderMirror[];
}

/** Mirror 里的一单（后端 95 合同，95281e41）。 */
export interface OrderMirror {
  order_number: string;
  /** rezdy / tripguru。 */
  source: string;
  /** 怎么对上的（排好序）："reseller_ref" = Rezdy agent ref 里有 TripGuru 单号；"guest_session" = 同日同时间同客人同电话同产品。可能没有。 */
  matched_by?: string[];
}

export interface OrderListPage {
  total: number;
  page: number;
  pages: number;
  records: OrderRow[];
}

export interface OrderListQuery {
  q: string;
  /** 按团期筛（洛杉矶日期）；空 = 不限。 */
  dateFrom: string;
  dateTo: string;
  page: number;
  /**
   * Source 筛选（Annie 2026-11-21「全部同意推荐，动手」，preview Pg75scdcQoVKohB775PpXe）：rezdy（含旧表的单）/ tripguru；
   * 不带 = 全部（后端 source 参数，列表和 Export 都认）。
   */
  source?: OrderSource;
}

export type OrderSource = "rezdy" | "tripguru";

/**
 * tg-order-fields（后端 355d177e，app/services/tg_pickup.py pickup_check）：TripGuru 单接客时间的红标，订单页和 Main Manifest 共用。
 * mismatch = TG 的时间跟借来的 Rezdy 时间不一样；conflict = 同团同酒店的 Rezdy 单时间不一致、用了最早的。text = 后端英文原句，纯文本显示。
 */
export interface PickupCheck {
  kind: "mismatch" | "conflict";
  tg_time: string | null;
  our_time: string | null;
  text: string;
}

export interface OrderDetail {
  order_number: string;
  status: string;
  /**
   * 置顶 51 B（后端待做，形状照 fa preview 拟）：这单在 Main manifest 上的位置，一单的行可能分在几个标签 / 胶囊上；
   * 不在 Main manifest 上 = []；旧后端没有这个字段 ⇒ 订单卡片不出「Main manifest:」那一行。
   */
  manifest_links?: {
    date: string;
    tab: string;
    tab_label?: string;
    pill: string | null;
    pill_label?: string;
    row_keys: string[];
  }[];
  /**
   * No show 改方向（Annie 2026-11-17「动手」，N3 A / N8 A）：Day of tour 卡，按团期 + 产品 + leg 一段一条。
   * 后端按订单号单独存（manifest_mark_overrides + 司机 / 导游原始标记），Rezdy 同步 / 改期 / 取消 / 重建 manifest 都不删改；
   * 改期后旧团期那段照样给。旧后端没有这个字段 ⇒ 不出卡。⚠️ 字段名以后端合同为准。
   */
  day_of_tour?: DayOfTourLeg[];
  /** Mirror（后端 95 合同）：订单详情顶层也带孪生单；没有（旧后端）就用搜索那一行的。 */
  mirror?: OrderMirror[];
  source: string;
  booking_type: string;
  /** false：订单在新的 Rezdy 表里，暂时只读。 */
  editable: boolean;
  guest: {
    name: string;
    email: string;
    phone: string;
    /** G405：Rezdy 发了两个不同的号 ⇒ 另一个；没有 / TripGuru ⇒ ""。旧后端没有。 */
    other_phone?: string;
    pax: string | number | null;
  };
  product: {
    code: string;
    name: string;
    type: string;
    tour_date: string;
    tour_time: string;
    pickup_time: string;
    pickup_location: string;
    /** tg-order-fields（后端 355d177e）：TripGuru 的集合说明，只在订单页显示（Meeting point）；Rezdy 单 / 没有 ⇒ ""。纯文本渲染。 */
    pickup_instructions?: string;
    /** G405：卡片那一项的接客地址（Rezdy pickupLocation.address / TG selection.pickup.address）；没有 ⇒ ""。旧后端没有。 */
    pickup_address?: string;
    item_count: number;
  };
  /** tg-order-fields：TripGuru 单接客时间的红标；没有 / Rezdy 单 ⇒ null（旧后端不带）。 */
  pickup_check?: PickupCheck | null;
  /**
   * G405（后端 79a871b2，docs/interfaces/g405-tg-order-fields-2026-12-03.md 第 2 节）：TripGuru 单的结构化信息，
   * 「TripGuru details」块读它。Rezdy 单 ⇒ null；旧后端没有这个键 ⇒ undefined（照旧出 Items / Internal note 卡）。
   * 值是 null = TG 没给，或这个人没权限看（后端按 partner / money_view 已经藏好）。外来文字，按纯文本渲染。
   */
  tripguru?: TripGuruBlock | null;
  /**
   * tg-pack-full（后端 bb，docs/interfaces/tg-pack-full-2026-12-03.md）：TripGuru 单配上的 Rezdy 单号（通常一张）；
   * Rezdy 单 / 没配上 ⇒ []。只有一张时 activity_log、booking_notes、staff_notes、生命周期、day_of_tour、farm_out_view、
   * operation_reports、manifest_links 都是那张 Rezdy 单的。旧后端没有 ⇒ undefined。
   */
  counted_as?: string[];
  ops: {
    driver: string;
    vehicle_no: string;
    driver_phone: string;
    agent_name: string;
    confirmation_no: string;
    tt_number: string;
    lunch_turkey: number;
    lunch_veggie: number;
    lunch_beef: number;
  };
  price: {
    total_amount: number | null;
    currency: string;
    total_paid: number | null;
    total_due: number | null;
    overridden: boolean;
    /**
     * tg-order-fields（Annie 2026-12-02「最好能显示售价，commission和应收金额」）：sale_amount 同 total_amount；
     * commission：TG = 各项佣金之和，Rezdy = 订单 commission；receivable：TG = financials.receivableAmount，Rezdy 恒 null。
     * null ⇒「—」，不是 0。partner 收到的 commission / receivable 是 null。
     */
    sale_amount?: number | null;
    commission?: number | null;
    receivable?: number | null;
  };
  /**
   * G405（契约第 1 节）：Rezdy 单的每一项，按出发时间排；TripGuru 单 ⇒ null；旧后端没有 ⇒ undefined。
   * 有内容时订单页出「Rezdy details」卡，空 / 没有照旧出 Ticket Breakdown。
   */
  items?: RezdyOrderItem[] | null;
  /** G405：Rezdy 整单问题里有答案的 [{label, value}]，Rezdy 原顺序；TripGuru ⇒ null。 */
  booking_fields?: { label: string; value: string }[] | null;
  /** Rezdy 原始数据（只读展示）。 */
  items_detail: unknown;
  order_detail: unknown;
  special_requirements: string;
  notes: string;
  created_at: string;
  updated_at: string;
  activity_log: {
    id: number;
    event_type: string;
    detail: string;
    actor: string;
    actor_type: string;
    created_at: string;
  }[];
  booking_notes: {
    id: number;
    author: string;
    direction: string;
    body: string;
    sms_status: string;
    email_status: string;
    created_at: string;
    /** bf 第 2 项（后端 bde07c1a）："whatsapp" = 走 WhatsApp（收 sms_in / 回 sms_out）；null = 旧行 / 邮件 / 备注；旧后端没有。 */
    channel?: "sms" | "whatsapp" | null;
    /**
     * No show Order story（后端主窗口-4a 2026-12-15 定，判据同 /booking-notes/by-order?line=）：这条对话是哪条线；
     * 旧后端没有 ⇒ 不出 Tour / Morning 小标签。
     */
    line?: "morning" | "tour" | "tickets" | null;
  }[];
  /**
   * ★ Note 打通（Annie 2026-11-21 动手，preview 9BLMZq2ShCAZeVpbQ1j21A v3；后端合同 v1 第 6 点）：这单全部 ★ Note，
   * 最新在前，每条带 product_code / 产品名 / 来源 / @。booking_notes 不变（照旧含 staff_note，前端自己从 Chat history 里滤掉，Q5 B）。
   * partner 也回（只读，Annie 2026-11-22）；旧后端没有 ⇒ 不出 ★ Notes 卡，Chat history 照旧混着显示。
   */
  staff_notes?: StaffNote[];
  /** 转给合作公司的订单才有：两套上车资料 + 谁放前面（后端算）。 */
  farm_out_view?: FarmOutView;
  /** 订单生命周期（bf 合同草稿 2026-11-18，旧后端没有这三个键）：按单的客人答复。 */
  confirmations?: {
    module: string;
    tour_date: string;
    status: string;
    submitted_at: string | null;
    /**
     * bf 第 2 项（固定状态，Annie 同意）：Tracking 行上发没发、最新发送时间（ISO）、送达状态、谁发的（同单同日同模块最新 send_log；
     * tour_confirmation 也算 last_minute；没有 = ""）。旧后端没有这些键。
     */
    send_state?: "sent" | "unsent";
    sent_at?: string | null;
    email_status?: string | null;
    sms_status?: string | null;
    sent_by?: string;
    /**
     * 这一行 tracking 上存的三明治份数（第 4 件「客人选的餐」）：客人在确认页选的，或 tracking_sync 从 Rezdy 抄来的，谁新留谁；
     * 三格都 0 ⇒ null。旧后端没有。
     */
    lunch?: {
      turkey: number;
      veggie: number;
      beef: number;
      updated_at: string | null;
    } | null;
    /** 这张单有没有过客人选餐的记录（activity_log lunch_selected）；⚠️ 整张单一个值，不是每行（后端 lunch.source 还没做）。 */
    lunch_by_guest?: boolean;
  }[];
  /** 按单的餐（text 例 "2 Turkey, 1 Veggie"）和餐厅——Bus Manifest 的数（Rezdy 文字 + 导游改过的）。 */
  lunch_by_day?: {
    tour_date: string;
    product: string;
    bus_label: string;
    has_lunch: boolean;
    text: string;
    restaurant: string | null;
    turkey?: number;
    veggie?: number;
    beef?: number;
    /** 没写三明治，按默认算 Turkey。 */
    defaulted?: boolean;
    /** 合计 ≠ pax。 */
    check?: boolean;
    /** 导游改过的餐。 */
    changed?: boolean;
  }[];
  /** 按单的接客到站（只 relay 接客才有）。 */
  live_by_day?: {
    tour_date: string;
    live_status: string;
    live_status_at: string | null;
    live_driver: string;
    live_van: string;
    arrived_at: string | null;
    left_at: string | null;
    /** G360：大巴回程第一个 Las Vegas 下客站（团结束时间，Annie「以bus回到拉斯维加斯停在第一家酒店为准」）；没有 ⇒ null / ""。旧后端没有这几个键。 */
    tour_ended_at?: string | null;
    tour_ended_where?: string;
    /** G360：回程最后一站。 */
    last_stop_at?: string | null;
    last_stop_where?: string;
  }[];
  /**
   * 生命周期第 2 项（bf 合同，从上线起记）：Rezdy 推送 / Refresh from Rezdy 改了什么，新 → 旧。
   * by：push 是 ""、Refresh 是员工名。field 例「Phone」「Tour date (PRTSET)」「Item PRTSET」（加 / 删项目时 before 或 after 为 null）。
   */
  /**
   * G361 Q5 A：这单的 Daily Operation Report 登记（四类，新的在前，带 updates）。看不到 DOR 的人（板块不可见 / 没 report.view）
   * 这个键不在 ⇒ 生命周期不出 Daily report 那一格。
   */
  operation_reports?: OrderReport[];
  rezdy_changes?: {
    at: string;
    source: "rezdy_push" | "refresh_from_rezdy";
    by: string;
    changes: { field: string; before: string | null; after: string | null }[];
  }[];
}

/** PATCH 的字段：只传要改的；null = 清空。 */
export interface OrderPatch {
  confirmation_no?: string | null;
  lunch_turkey?: number;
  lunch_veggie?: number;
  lunch_beef?: number;
  total_amount?: number | null;
  total_paid?: number | null;
  total_due?: number | null;
  currency?: string | null;
}

/**
 * Order 详情页「Refresh from Rezdy」（置顶 111，后端 3e task/order-refresh-rezdy）：
 * POST /api/operations/orders/{单号}/refresh-from-rezdy（无请求体，orders.edit）。
 */
export interface OrderRefreshResult {
  order_number: string;
  /** updated = 照 Rezdy 写了（可能什么都没变）；not_applied = Rezdy 回的单没有细节，什么都没改。 */
  result: "updated" | "not_applied";
  rezdy_status: string | null;
  /** 原样显示（可能接着 kept 那句）。 */
  message: string;
  /** 改了的每一项；before / after null = 空。field 例：Phone、Pickup time (P0ABCD)、Item P0ABCD。 */
  changed: { field: string; before: string | null; after: string | null }[];
  /** Rezdy 那项是空的、Order List 保留原值的字段（例 ["Phone"]）。 */
  kept: string[];
}

/** G405：订单详情 `items[]` 的一项（Rezdy 单）。没给的值是 ""。 */
export interface RezdyOrderItem {
  code: string;
  name: string;
  /** MM/DD/YYYY 或 ""。 */
  tour_date: string;
  /** "5:15 AM" 或 ""。 */
  tour_time: string;
  pickup_time: string;
  pickup_location: string;
  pickup_address: string;
  pickup_instructions: string;
  pax: number | null;
  /**
   * 数量大于 0 的票种。unit_price（后端 g405-item-unit-price 契约 2026-12-07）：这一项自己的单价，Rezdy 没给 = null；
   * 没勾 orders.money_view 的员工没有这个键（partner 有）；老后端没有这个键。
   */
  options: { label: string; value: number; unit_price?: number | null }[];
  /** 这一项的售价；没勾 orders.money_view 的员工没有这个键。 */
  amount?: number | null;
  /** 每位答了题的客人一组 [{label, value}]（空答案已去掉）。 */
  guest_answers: { label: string; value: string }[][];
}

/** G405：订单详情顶层 `tripguru` 里的一项（整单全部项目都在 items 里）。 */
export interface TripGuruItem {
  item_id: string | null;
  status: string | null;
  ticket_status: string | null;
  product_code: string | null;
  product_name: string | null;
  option_code: string | null;
  option_name: string | null;
  session_id: string | null;
  service_date: string | null;
  /** 这一项自己时区的当地时间，例「2026-12-24 2:00 PM」。 */
  starts_local: string | null;
  timezone: string | null;
  units: { label: string | null; quantity: number | null }[];
  extras: { name: string | null; quantity: string | null }[];
  /** TG 没给接客 ⇒ null。 */
  pickup: {
    name: string | null;
    address: string | null;
    instructions: string | null;
    pickup_instructions: string | null;
  } | null;
  sale_amount: number | null;
  unit_items: {
    name: string | null;
    code: string | null;
    unit_amount: number | null;
    sale_amount: number | null;
  }[];
  /** partner / 没勾 money_view ⇒ null。reseller_margin_amount 不能叫 Commission（Wannar 算不算佣金 Annie 没定）。 */
  commercial: {
    pricing_model: string | null;
    contract_sale_amount: number | null;
    supplier_net_amount: number | null;
    reseller_margin_amount: number | null;
    catalog_retail_amount: number | null;
    commission_amount: number | null;
  } | null;
  booking_fields: { label: string; value: string | null }[];
  participants: {
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    phone: string | null;
    booking_fields: { label: string; value: string | null }[];
  }[];
}

/** G405：订单详情顶层 `tripguru`。 */
export interface TripGuruBlock {
  order_id: string | null;
  origin: string | null;
  channel: string | null;
  reseller_name: string | null;
  reseller_reference: string | null;
  collection_policy: string | null;
  internal_note: string | null;
  order_sale_amount: number | null;
  /** ISO UTC（可能带微秒）。 */
  created_at: string | null;
  updated_at: string | null;
  items: TripGuruItem[];
}
