/** GET /api/settings/products 的一个商品（Rezdy 产品代码一行）。 */
export interface Product {
  id: number;
  product_code: string;
  /** Rezdy 来的名字，webhook 每次推送都会覆盖，本页不能改。 */
  product_name: string;
  /** 我们自己的短名，Rezdy 不碰。 */
  internal_name: string;
  /** 所属组（manifests.id）；没有为 null。 */
  manifest_id: number | null;
  /** 分类：决定订单算进哪些报表。null = 本表不下结论，订单落回自己存的值。 */
  booking_type: string | null;
  is_active: boolean;
  group_name: string | null;
  group_sort: number | null;
  /**
   * 门票 tour type 的键（只有 booking_type = ticket 的产品才有），决定 Manifests 的 Tickets 标签里归哪颗胶囊。
   * 后端 manifests-fields 包落地前的接口没有这个字段（undefined）。
   */
  ticket_tour_type?: string | null;
  /**
   * 不是门票的产品（巴士团等）默认的 tour type 键（后端 auto-send，migrate_v95）：定时自动发送按它发团确认，
   * 人工发送弹窗用它预填。null = 还没配（自动发送跳过）。后端没上线时没有这个字段。
   */
  bus_tour_type?: string | null;
  /**
   * 「Leave as is」（Annie 2026-10-23，Products 顶部提醒区）：在提醒区点了以后不再提醒。
   * 后端没上线这一列时字段不存在（undefined），当没 dismiss 过一样处理。
   */
  attention_dismissed?: boolean;
  /**
   * 这个产品码的订单从哪来（后端 95，按产品码算）：rezdy / tripguru / both。名字旁的小标签照它画；
   * 没有这个字段（旧后端）⇒ 不出标签（以前写死 REZDY，TripGuru 的 PHSU5Q6F / PPU4WY9C 也标成 REZDY，Annie 2026-11-21 发现）。
   */
  source?: "rezdy" | "tripguru" | "both" | null;
  /**
   * G381 TripGuru twin（后端 33，tripguru_product_map 表，只读）：这一行的 product_code 是某个 TG 选项的 Rezdy 别名时 = 那个
   * TG 产品 + 选项，否则 null。每个 Rezdy 编码只对一个 TG 选项。后端没上时字段不存在（undefined）⇒ 不显示。
   */
  tripguru_twin?: TripGuruTwin | null;
  /**
   * G381：这一行的 product_code 是 TG 产品编码时 = 它在对照表里的各个选项（每个选项列出全部 Rezdy 编码），否则 []。
   * 后端没上时字段不存在 ⇒ 不显示。
   */
  tripguru_options?: TripGuruOption[];
}

/** G381：Rezdy 行对应的 TripGuru 产品 + 选项。 */
export interface TripGuruTwin {
  product_id: string;
  product_code: string;
  /** 导出里空着时为 null（后端 33 合同）。 */
  product_name: string | null;
  option_id: string;
  option_code: string | null;
  option_name: string | null;
  is_primary: boolean;
  /** TripGuru 只为老订单保留这个编码 ⇒ 挂「historical orders only」小标。 */
  historical_order_only: boolean;
  /**
   * 这个 TG 产品编码在 Products 里有没有自己的行（后端 33 合同补）：false ⇒ 灰字「(not in Products)」不能点。
   * 字段不存在（早期后端）⇒ 当 true；页面上找不到那一行时点了也不动。
   */
  in_products?: boolean;
}

/** G381：TG 行的一个选项和它的 Rezdy 编码（最多 10 个）。 */
export interface TripGuruOption {
  option_id: string;
  option_code: string | null;
  option_name: string | null;
  rezdy: TripGuruRezdyCode[];
}

export interface TripGuruRezdyCode {
  product_code: string;
  /** false = 这个 Rezdy 编码在 Products 里还没有行（照样列出，灰字，不能点）。 */
  in_products: boolean;
  is_primary: boolean;
  historical_order_only: boolean;
}

export interface ProductGroup {
  id: number;
  name: string;
  display_name: string;
  booking_type: string | null;
  is_active: boolean;
  sort_order: number | null;
}

/** booking_categories 表一行（后端 G141）。code 建了不能改，display_name 也不能改。 */
export interface ProductCategory {
  code: string;
  display_name: string;
  is_builtin: boolean;
  is_active: boolean;
}

export interface ProductGroups {
  groups: ProductGroup[];
  /** 合法分类（只含启用的 code），由后端下发（booking_categories 表），前端不写死。 */
  booking_types: string[];
  /** 全部分类（含停用的），Categories 卡用；G141 之前的后端没有。 */
  categories?: ProductCategory[];
  /** 门票 tour type 的下拉选项（label 已去重），前端不写死；后端 manifests-fields 包落地前没有。 */
  ticket_tour_types?: TicketTourType[];
  /** 巴士团 tour type 的下拉选项（同人工发 Tour confirmation 弹窗那一份）；后端没上线时没有。 */
  bus_tour_types?: TicketTourType[];
}

export interface TicketTourType {
  key: string;
  label: string;
}

/** 订单上出现过、但还不在列表里的产品代码。 */
export interface MissingProduct {
  product_code: string;
  product_name: string;
  upcoming_rows: number;
  total_rows: number;
  first_date: string;
  last_date: string;
}

/**
 * Products 页「+ Add product」（Annie 2026-12-09「Add product动手」，后端 d0）：
 * GET /api/settings/products/rezdy-catalog?q= 的一行——Rezdy 上有、manifest_products 里还没有的产品，Rezdy 新建的在前。
 * product_type（DAYTOUR / ACTIVITY …）只是参考，不是我们的 Category。
 */
export interface RezdyCatalogProduct {
  product_code: string;
  /** Rezdy 上的名字（建档时就是 product_name）。 */
  name: string;
  product_type: string;
  internal_code: string;
  /** ISO 时刻；Rezdy 没给时为空。 */
  date_created: string | null;
  date_updated: string | null;
}

export interface RezdyCatalog {
  products: RezdyCatalogProduct[];
  total: number;
  fetched_at: string;
}

export interface ProductLogEntry {
  id: number;
  entity_id: string;
  /** 产品代码。 */
  label: string;
  action: "create" | "update" | "deactivate" | "reactivate";
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  actor: string;
  actor_name: string;
  created_at: string;
}

export interface ProductCreateInput {
  product_code: string;
  product_name: string;
  internal_name: string;
  manifest_id: number | null;
  booking_type: string;
  /** 顶部提醒区「Leave as is」认领孤儿代码时顺带传 true；后端没上线这个键时被忽略。 */
  attention_dismissed?: boolean;
}

/** 单个修改：⚠️ 整体覆盖，三项都要传，缺的会被清空。 */
export interface ProductUpdateInput {
  internal_name: string;
  manifest_id: number | null;
  booking_type: string;
  /** 顶部提醒区「Leave as is」时顺带传 true；后端没上线这个键时被忽略。 */
  attention_dismissed?: boolean;
}

/** 批量：只改带了的键；带了但为空 = 清空。 */
export interface ProductBulkInput {
  ids: number[];
  manifest_id?: number | null;
  booking_type?: string;
  /** 门票 tour type 的键或 null（清空）。选中的产品里有非门票的，后端整批 400、一个都不改。 */
  ticket_tour_type?: string | null;
  /** 巴士团 tour type 的键或 null。要单独应用；选中的产品里有门票的，后端整批 400（清空不限）。 */
  bus_tour_type?: string | null;
}

export interface ProductBulkResult {
  updated: number;
  unchanged: number;
  missing: number;
}

// ── Manifest setup ──────────────────────────────────────────────────────────

/** roundtrip：当天来回的 shuttle（后端 G36，migrate_v88）——客人在去程节、回程节各出现一次。 */
export type ManifestSectionKind = "tour" | "outbound" | "inbound" | "roundtrip";

/**
 * Bus Manifest 的 Extra（后端 2026-10-12 `ad8b7ab`，migrate_v87）：Heli 这类 combo 产品。客人留在自己的节、整行标色，
 * 底部多一格「NAME SEATS LEFT」。取代了原来按票型字眼计数的 counters（接口过渡期还返回 `counters: []`，不读）。
 */
export interface ManifestExtra {
  id: number;
  name: string;
  seats: number;
}

export interface ManifestSetupProduct {
  id: number;
  manifest_id: number;
  product_code: string;
  product_name: string;
  internal_name: string;
  is_active: boolean;
  manifest_section: string;
  manifest_section_kind: ManifestSectionKind;
  /** 挂的 Extra（只有 kind tour 的产品能挂）；null = 没挂。 */
  manifest_extra_id: number | null;
  /** 往返 shuttle 的回程接客时间 / 地点（G36；"" = 没填，manifest 上写 not set）。只有 kind roundtrip 用。 */
  return_pickup_time: string;
  return_pickup_place: string;
}

/** 一节的默认 tour type（后端 G130，migrate_v110）：section "" = 这个团的主块；tour_type null = 没设。 */
export interface SectionTourType {
  section: string;
  tour_type: string | null;
}

export interface ManifestSetupGroup {
  id: number;
  display_name: string;
  is_active: boolean;
  manifest_color: string | null;
  /** G199 起后端不再带（午餐单页脚搬到 Supplier › Restaurant）。 */
  manifest_lunch_note?: string | null;
  /**
   * G199（后端 8a）：这个团的午餐店；null = 没分配（不出午餐表）。
   * 有这个键 = 后端上线了，Manifest setup 只读显示店名、不再编辑 Lunch sheet line。
   */
  lunch_restaurant?: { id: number; name: string } | null;
  /** Dispatch 按 ceil(人数 / 它) 开几辆车（后端 `c5b8633`，migrate_v81，1–99，默认 54）。 */
  guests_per_bus: number;
  /** 60 天 Forecast 上单独成一块的节（后端 `a48311e`，migrate_v82，最多 6 个）。 */
  forecast_split_sections: string[];
  /**
   * 这个团各节从上到下的顺序（后端 G50，migrate_v85）：Forecast 的小行和 Manifests 的分节都按它。
   * 列了的按列的顺序在前，没列的 A–Z 在后；班车永远最后（去程在回程前）。[] = 旧的排法。
   */
  section_order: string[];
  /**
   * Bus Manifest 各节的默认顺序（置顶 41 后端 64，task/canyon-order）：Bus Manifest 页、打印、Excel、午餐单、司机页、导游页都按它；
   * 和 section_order 分开。[] = 没填（照旧按最早接客时间）。后端没上线时没有这个键（不出这一格）。
   */
  bus_section_order?: string[];
  /**
   * Morning Relay 第几轮（后端 7c 减 15，Annie 2026-10-14：分轮按团、不按时间）："relay" / "relay_2" / null = 不进 Relay。
   * 后端没上线时没有这个键。
   */
  relay_round?: string | null;
  /**
   * G333 团含不含餐（后端 82f9fec8）：true / false；null = 这个设置从没存过（后端照按团之前的判据：票型 / 产品名带 Lunch）。
   * 旧后端没有这个键 ⇒ 不出这一格。
   */
  includes_lunch?: boolean | null;
  extras: ManifestExtra[];
  /**
   * G374 票名改名表（后端合同 g374-ticket-labels-2026-11-23，migrate_v183）：Bus Manifest Pax 格里一种票的原文 → 要显示的名字，
   * 按页面顺序（同名的几行用最上面那行的颜色）。[] = 没设；旧后端没有这个键 ⇒ 不出这一块。
   */
  ticket_labels?: ManifestTicketLabel[];
  products: ManifestSetupProduct[];
  /** 每个有 Tour 产品的节一行（班车节不列），按节名排；后端没上线 G130 时没有这个键。 */
  section_tour_types?: SectionTourType[];
  /**
   * Relay list / 导游页 Tour 那一格的团简称（task/relay-print，Annie 11/2「South，West，Lower，Upper，CanyonX，BZ」）；
   * "" = 没设（写团名）。后端没上线时没有这个键，不出这项设置。
   */
  short_name?: string;
  /** 每个 Tour 节一行的节简称（列法同 section_tour_types），"" = 没设（写节名）。 */
  section_short_names?: { section: string; short_name: string }[];
  /**
   * G198（后端 8a）：Main Manifest 标题行出 Cfm # 格的节名（库里的名字，例 "UPPER"、"LOWER"、"Canyon X"）。
   * 没有这个键 = 后端没上线，不出这项设置。
   */
  cfm_sections?: string[];
}

export interface ManifestSetup {
  groups: ManifestSetupGroup[];
  kinds: { value: ManifestSectionKind; label: string }[];
  default_section: string;
  /** Relay round 下拉（value "" = Not on Morning Relay）。后端没上线时没有 ⇒ 不显示这项设置。 */
  relay_rounds?: { value: string; label: string }[];
  /** 每节 tour type 下拉能选的键（后端 G130）。 */
  tour_types?: { key: string; label: string }[];
}

/** G374 一行票名：source = Bus Manifest 今天显示的原文（去掉人数和「(2 or older)」），label = 要显示的名字。 */
export interface ManifestTicketLabel {
  id: number;
  source: string;
  label: string;
}
