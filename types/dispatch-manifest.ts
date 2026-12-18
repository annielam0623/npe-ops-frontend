/** Dispatch → Tour manifest（后端 app/routers/tour_manifest.py）。全部 require_staff。 */

import type { TrackingMark } from "./morning-tracking";

export type ManifestMode = "none" | "single" | "lettered" | "unlettered";

/** GET /api/dispatch/manifests?date= 的一张卡（排车页上的一个 bus tour 区块）。 */
export interface ManifestCard {
  manifest_id: number;
  /** 区块标题；停用的团带 " (inactive)"。 */
  title: string;
  name: string;
  buses: number;
  mode: ManifestMode;
  uploaded: boolean;
  /** 以下只在 uploaded 时有。 */
  pax?: number;
  guests?: number;
  not_on_bus?: number;
  /** 要开几台车（G432 起按 seats_used 算，服务端算）；没传名单时 null。 */
  buses_needed?: number | null;
  guests_per_bus?: number;
  /** 每台车（字母）现在坐了几位。 */
  bus_pax?: Record<string, number>;
  /**
   * G432：座位口径（团的人 + max(去程 shuttle, 回程 shuttle)，同 Bus manifest BUS SEATS USED）。上面 pax 类字段仍是人头。
   * seats_used = 我们车上一共占几座；bus_seats_used = 每台车（字母）占几座；not_on_bus_seats = 没上车的要几座。旧后端没有。
   */
  seats_used?: number;
  bus_seats_used?: Record<string, number>;
  not_on_bus_seats?: number;
  lunch?: { turkey: number; veggie: number; beef: number };
  file_name?: string;
  uploaded_at?: string | null;
  uploaded_by?: string;
  /** G65：取消 / 改到别处、留在名单上显示 0 人的单数（不算进 pax / guests）。旧后端没有这个字段。 */
  gone_orders?: number;
  /** G65：主 Manifest 里找不到、原因不明的单数（照算人数、橙字）。 */
  missing_orders?: number;
}

/** G65：名单上这一行和主 Manifest 对不上的情况。null = 正常。 */
export type ManifestSyncStatus = "cancelled" | "moved" | "missing" | null;

/**
 * Step 1 全部团传完、staff 点过 Completed（G33，`migrate_v78`）。共享、持久化，没有取消键——
 * 任何一团重传（Apply）后端会自动清掉，前端只读。
 */
export interface GuestListsDone {
  completed_by: string | null;
  /** ISO 时刻。 */
  completed_at: string | null;
}

export interface ManifestGuest {
  id: number;
  order_number: string;
  /** 名单行序（后端排序最后一个键，同序时稳定用）；旧数据可能没有。 */
  row_no?: number;
  first_name: string;
  last_name: string;
  phone: string;
  quantities: string;
  pax: number;
  product: string;
  pickup_time: string;
  pickup_location: string;
  special_requirements: string;
  bus_label: string | null;
  /**
   * 导游在手机上标的；No show 改方向（Annie 2026-11-17「动手」，N5 A）后是最终值：staff 在 Morning Tracking 改过就是 staff 的。
   */
  boarding: "boarded" | "no_show" | null;
  /** 最终那份的明细（谁、身份、车号、时间）；旧后端没有。⚠️ 字段名以后端合同为准。 */
  boarding_mark?: TrackingMark | null;
  /** staff 改过（显示「Edited by …」）；没有这个键时按 boarding_mark.role === "staff" 判。 */
  boarding_staff_changed?: boolean;
  /** 导游原来标的；没标为 null。 */
  boarding_original?: TrackingMark | null;
  /** 「First Last」（后端 _name）；页面上不再用它显示（Annie 12-18 Last 在前），只当兜底。 */
  name: string;
  /**
   * 后端 B6 拼好的「Last / First」（都空「(no name)」）。旧后端没有 ⇒ 前端用 last_name / first_name 自己拼（lib/guest-name）。
   */
  guest_name?: string;
  lunch_text: string;
  /** Quantities 的票种说明（例 "2 Adult, 1 Child (0-1 yrs)"）。 */
  ticket: string;
  /** 去掉三明治后的 Special Requirements；notes_check 时是 Rezdy 原文。 */
  notes: string;
  /** 三明治读不出来：notes 是原文，要人工核对。G333 起「不带餐却写了三明治」也是 true（原因在 lunch_note）。 */
  notes_check: boolean;
  /** G333：这一单不带餐（不含餐的团、shuttle 节、No Lunch 票）却写了三明治 ⇒ 原因一句（英文）；别的情况 null / 没有。 */
  lunch_note?: string | null;
  /**
   * Special Requirements 可编辑（Annie 2026-10-18）：`notes` 是「有效值」（staff 改过就是改后的）；
   * `notes_edited` = staff 改过（含删空）；`rezdy_notes` = Rezdy 原文（Reset 用）。
   * 后端没带 `notes_edited`（还没上线）⇒ 这一格只读，页面照旧。
   */
  notes_edited?: boolean;
  rezdy_notes?: string | null;
  /** 票种里有 "+"：标黄。 */
  ticket_hl: boolean;
  /** 票型格底色（后端照纸本取色，bus-footer-style ③）；null = 不涂。没带（旧后端）⇒ 照 ticket_hl 涂亮黄。 */
  ticket_color?: string | null;
  /** 产品挂的 Extra 名（Bus Manifest setup，例 Heli）；没有为 ""。有值时整行用 `extra_row_color`。 */
  extra?: string;
  /** G65：只会是 null 或 "missing"（取消 / 改期的行在 ManifestView.gone 里）。 */
  sync_status?: ManifestSyncStatus;
  /** missing 时「Not in main manifest — check Rezdy」。 */
  sync_note?: string | null;
  /**
   * Bus Manifest 三版式（后端 task/bus-manifest-versions）：屏幕上印的酒店简称（Pickup Locations 的 Aliases 逗号前第一个；
   * 没填 = 接客点名去掉 Hotel；对不上 = 订单原文）和去掉 AM / PM 的接客时间。只用在 Bus Manifest。没带 = 照原值。
   */
  hotel_short?: string;
  pickup_time_short?: string;
  /** G253（后端 4c54e895）：订单上车点对上的 Pickup Locations id；空、OFFICE、对不上 = null。旧后端没有这个键。 */
  pickup_location_id?: number | null;
  /**
   * G253：上车点是不是 Vegas 酒店（对上那家的 is_tour_bus）；对不上 = null。旧后端没有这个键。
   * Dispatch 的 Shuttle 上车点提示只不算 true 的（Annie 2026-11-05「只有这个location不属于vegas酒店，就要提醒」）。
   */
  pickup_is_vegas?: boolean | null;
  /**
   * 后端 36 给的 Pick-up Location 涂色（relay_color + hotel_first）：Annie 还没定哪几家涂、涂什么色（纸本是节色 / 车色、不是每家都涂），
   * 先不用，照旧隔组涂节色。
   */
  relay_color?: string | null;
  hotel_first?: boolean;
  /** Lunch 格的 B / T / V 三个固定位置（例 ["1 B", "", "2 V"]，0 份留空）；null = 没点餐 / 读不出，格里写「-」。 */
  lunch_slots?: [string, string, string] | null;
  /** 这单的餐份数和 Pax 对不上（含读不出、没写按默认算的）：屏幕上整格 Lunch 标红。 */
  lunch_mismatch?: boolean;
  /** G364：客人在 Tour Confirmation 确认页选的餐（这单这天）；没选 = null。partner / 旧后端没有这几个键。 */
  guest_lunch?: LunchCounts | null;
  /** G364：这单当天所有 Bus Manifest 的餐合计（含导游改）；没午餐 = null。 */
  manifest_lunch?: LunchCounts | null;
  /** G364：后端算好的「客人选的跟 Bus manifest 不一样」（前端不自己算）。true ⇒ Special Requirements 格出橙字。 */
  guest_lunch_differs?: boolean;
}

/** G364：三种三明治的份数（整数）。 */
export interface LunchCounts {
  turkey: number;
  veggie: number;
  beef: number;
}

/** G364：客人选的跟 Bus manifest 不一样的一单（每车 `guest_lunch_differs_orders`）：打印 / 下载前提醒，不拦。 */
export interface ManifestGuestLunchDiffers {
  order_number: string;
  guest: string;
  pax: number;
  guest_lunch: LunchCounts | null;
  manifest_lunch: LunchCounts | null;
  bus_label: string;
  tour: string;
}

/** G65：取消 / 改期、留在名单上的单（不在车上、不算总数）。pickup_time 已减 15。 */
export interface ManifestGoneGuest {
  id: number;
  order_number: string;
  /** 后端 B4 起「Last / First」（以前「First Last」）。另带了 last_name / first_name 时前端自己拼 Last / First。 */
  name: string;
  first_name?: string;
  last_name?: string;
  product: string;
  pickup_time: string;
  pickup_location: string;
  /** 原来在哪台车；没分过车为 null / ""。 */
  bus_label: string | null;
  pax: 0;
  was_pax: number;
  sync_status: "cancelled" | "moved";
  /** 例「Cancelled in Rezdy (Oct 14, 8:12 PM)」「Moved to 10/15 South Rim」。 */
  sync_note: string;
}

export interface ManifestAttraction {
  checkin_time: string;
  pax_text: string;
  tour_time: string;
  confirmation_no: string;
}

export interface ManifestSection {
  /** 黄框的键（= title）。 */
  key: string;
  kind: "tour" | "outbound" | "inbound";
  title: string;
  /** 例 "LOWER ANTELOPE {32}"。 */
  heading: string;
  pax: number;
  color: string;
  guests: ManifestGuest[];
  /** 只有车的区块里有（Not on a bus 没有）。 */
  attraction?: ManifestAttraction;
  attraction_filled?: boolean;
  /**
   * G198（后端 8a）：只有 kind "tour" 的节带。这一节在 Manifest setup 勾了「Cfm #」时为 true，
   * 这时 `heading` 是后端拼好的打印版（「UPPER 12:40P (CHECK-IN 12:10P) - 18 PAX · CFM # 4471」，缺的部分不写）。
   * 没有这个键 = 后端没上线（照旧显示黄框）；有这个键就不再画黄框（打印 / Excel 也去掉了）。
   */
  show_cfm?: boolean;
  /** G198：这一节的 Cfm #（Main Manifest 按日期 + 团 + 节填一次）；开了格时是号或 ""，没开格是 null。 */
  cfm_no?: string | null;
  /** G198：Max allotments 的 Time 原文，例 "12:40P"；没设是 ""。 */
  tour_time?: string;
  /** G198：tour_time 减 30 分钟，写法同 tour_time；没设或读不懂是 ""。 */
  checkin_time?: string;
}

/** G198 午餐表的一行（后端 `lunch_sheet()`）。`defaulted` = 读不出三明治、按默认算，整行标黄。 */
export interface ManifestLunchRow {
  name: string;
  pax: number;
  turkey: number;
  veggie: number;
  beef: number;
  defaulted: boolean;
  /** 三明治读不准时的 Rezdy 原文（Notes 列红字）。后端现在不带，带了才画。 */
  check_text?: string;
  /** 客人的忌口 / 要求（Special Requirements 去掉三明治后剩的字，例「NO FETA」）：有字就黄底（照纸本 NOTES）。 */
  notes?: string;
  /** true = 三明治读不准，notes 是 Rezdy 原文、写红字。 */
  notes_check?: boolean;
  /**
   * G455（后端 0e314c0e `lunch_view()`）：上车后标了 No show ⇒ true：名字划线、标「No show」；
   * 这一行的份数照原样显示，但不在 `totals` 里（前端别按行加）。旧后端不带 ⇒ 当 false。
   */
  no_show?: boolean;
}

/** G198：每台车后面接的 Bee's 午餐表（团没分配午餐店时为 null，不出）。 */
export interface ManifestLunch {
  /** 例 "Bee's Marketplace"（G199 前的暂定字段，后端没带过；有 `title` 时不看它）。 */
  vendor?: string;
  /** G199（后端 8a）：抬头「NPE Lunch Box - 店名」，后端拼好，照原文显示。 */
  title?: string;
  /** G199：店名。 */
  restaurant?: string;
  /** 整团午餐单 M3（Annie 2026-11-25「同意推荐。动手」）：店的 Phone（E.164，空 = ''）。只在没分车那张的屏幕上显示；旧后端没有。 */
  phone?: string;
  /** title 后端已拼好，例「LOWER 1P - 12 PAX」，照原文显示。 */
  /** color：这一节标题的颜色（后端照纸本午餐单取色，没有 ⇒ 同 Bus Manifest 节色）；没带（旧后端）⇒ 前端按节名找。 */
  sections: {
    title: string;
    rows: ManifestLunchRow[];
    color?: string | null;
  }[];
  totals: { pax: number; turkey: number; veggie: number; beef: number };
  /** 页脚（最多两行，用 \n 分开，换行照印）。 */
  note: string;
}

/** Bus Manifest 版式：按团存，谁打开都一样（Annie 10-28 定 15 / 定 22）。 */
/** West Rim：Annie 10-29 定西峡用的版式（后端 20 加的第四种，migrate_v126）。 */
export type ManifestVersion = "general" | "lankun" | "marcello" | "west";

/** 餐不符的一单（每车 `lunch_mismatch_orders`）：发送 / 打印 / 下载前的提醒用。`lunch_text` 读不出时是「-」。 */
export interface ManifestLunchMismatch {
  order_number: string;
  guest: string;
  pax: number;
  lunch_text: string;
  bus_label: string;
  tour: string;
  /** G333：不带餐却写了三明治 ⇒ 原因一句（英文）；其他餐不符 ⇒ null / 没有。 */
  reason?: string | null;
}

/** Lankun 版合计一排下面的餐厅块（定 19 / Q30）：店名、Contact 两行、这台车的 B / T / V 合计。 */
export interface ManifestRestaurant {
  name: string;
  /** 「NPE Lunch Box - 店名」，后端拼好。 */
  title: string;
  footer_lines: string[];
  totals: { beef: number; turkey: number; veggie: number; total: number };
}

/** G197 一层字号设定：`d` 整数 px（−2..+10），`bold` 不设 = 跟下一层。 */
export interface ManifestTextLayer {
  d?: number;
  bold?: boolean;
}

/** G197：一台车那张表存的字号（全页 / 整列〔列键〕/ 整行〔订单号〕）。 */
export interface ManifestTextSize {
  page: ManifestTextLayer;
  columns: Record<string, ManifestTextLayer>;
  rows: Record<string, ManifestTextLayer>;
  /**
   * 只有 Relay list 有（置顶 112，后端 78 relay-spacing）：行内上下空白 row 1–10、酒店之间空隙 gap 偶数 2–24；
   * 没给的项 = 默认（车单 row 4、总表 row 2、gap 12）。新后端总带这个键（没调过 = {}），旧后端没有。
   */
  spacing?: { row?: number; gap?: number };
}

export interface ManifestTextSizeChange {
  by: string;
  at: string;
  what: string;
}

export interface ManifestTotals {
  pax: number;
  guests: number;
  boarded: number;
  no_show: number;
  /** 只在整团的 `totals` 上有：我们车上的人 / 转单（Affiliate）的人；`pax` = 两者之和，页面不展示总和。 */
  pax_ours?: number;
  pax_farm_out?: number;
}

/**
 * 被转单（Farm out）的客人，整个团一栏，标题只写 Affiliate（Annie 2026-10-18）：
 * 不分车、不分合作公司，整个 JSON 不含 partner_name；形状同 `unplaced`。旧后端没有这个键。
 */
export interface ManifestAffiliate {
  sections: ManifestSection[];
  /** 转单客人自己的合计，只给 Affiliate 栏底部用，别加进主表。 */
  totals: ManifestTotals;
  empty_notes: boolean;
}

export interface ManifestFooterCell {
  /** 格子是什么（seats / seats_left / seats_used / inbound / outbound / no_lunch / lunch / extra / 票型 / section / other）；旧后端没有。 */
  key?: string;
  /** 照这个字画（后端按团的版式给，照纸本）。 */
  label: string;
  value: number | null;
  /** Extra 的「<名字> SEATS LEFT」格（Bus Manifest setup 里设的，底色不同）。 */
  custom: boolean;
}

export interface ManifestBlock {
  bus: {
    /** dispatch_assignment.id：打印单台车用。⚠️ 排车页每次保存会换。 */
    id: number;
    bus_label: string | null;
    van: string;
    seats: number | null;
    driver: string;
    guide: string;
    /** 司机兼导游（后端 36）：true 时抬头写一格「Driver Guide」，午餐单底行也一样。没带时前端自己比名字。 */
    driver_is_guide?: boolean;
  };
  /** 黄框存的车键：单车时 ""，否则字母。 */
  bus_key: string;
  bus_number: string;
  sections: ManifestSection[];
  totals: ManifestTotals;
  footer: ManifestFooterCell[];
  /** 这辆车抬头的颜色（后端照纸本，按字母 / 团；没有 ⇒ 团色）。没带（旧后端）⇒ tour.band_color。 */
  band_color?: string;
  empty_notes: boolean;
  /** G198：这台车的午餐表；没有这个键（后端没上线）或 null（团没分配午餐店）都不出。 */
  lunch?: ManifestLunch | null;
  /** 这台车餐不符的单（三版式；团没排餐厅时是 []）。没带 = 后端没上线，不提醒。 */
  lunch_mismatch_orders?: ManifestLunchMismatch[];
  /** G364：这台车客人选的餐跟 Bus manifest 不一样的单；没带 / 查失败 = []，不提醒。 */
  guest_lunch_differs_orders?: ManifestGuestLunchDiffers[];
  /** Lankun 版且排了餐厅才有；其余 null / 不带。 */
  restaurant?: ManifestRestaurant | null;
  /** G197：存好的字号（只存这一天、这个团、这台车）；没有这个键 = 后端没上线（不出 Text size 键，照纸本默认画）。 */
  text_size?: ManifestTextSize;
  /** G197：最近 5 条改动（新的在前）。 */
  text_size_history?: ManifestTextSizeChange[];
  /**
   * 打印自动适配（Annie 12-01「要，今天一起做完」，preview T7CHqsFu8ehaWHUS1bNjah v4 / 前端表 F3–F7）：后端给这台车打印 / Excel
   * 算好的客人字号（pt，步长 0.5）和页数。自己的车才有，Farm out 卡没有；没带 = 后端还没上线（照旧，不出 Auto fit 那一行）。
   */
  auto_fit?: ManifestAutoFit | null;
}

export interface ManifestAutoFit {
  guest_pt: number;
  pages: number;
  one_page: boolean;
  /**
   * Fit on one page（Annie 12-11「两件都动手」，preview D69baw9raVNRiVkGmQC9E4 v2）：放不下的车，后端在 Min−2 … Min 之间
   * 找能放进一页的最大字号；number = 打印页上能勾「Fit on one page」，null = 太长（让 staff 下载 Excel 自己调）。
   * 没有这个键 = 旧后端，照今天显示。
   */
  fit_pt?: number | null;
}

export interface ManifestView {
  run_date: string;
  date_label: string;
  tour: {
    id: number;
    name: string;
    color: string;
    band_color: string;
    section_color: string;
    lunch_note: string;
    /** G198：底部确认号黄框出不出（后端 `confirm_boxes()`）：Manifest setup 开了 Cfm # 格的组 false；没带 = 照旧出。 */
    confirm_box?: boolean;
    /** 这个团的 Bus Manifest 版式；没带 = 后端没上线（照 General，不出下拉）。 */
    manifest_version?: ManifestVersion;
    /** 出不出 Lunch 列（排了餐厅的团才出，三个版式都出）。 */
    lunch_column?: boolean;
    /**
     * 置顶 113（Annie「113全选A，动手」）：这个团 Bus Manifest 藏起来的列键（[] = 都显示），按团存、对所有人一样；
     * 能藏的列在 bus_column_options（今晚只有 lunch）。没带 = 后端没上线，不出 Columns。
     * G275（后端 87）：键扩成 order_number / first_name / phone / ticket / notes / assist / boarding / lunch；
     * 打印 / Excel 后端去列，屏幕前端照这份自己去。11-30 起全部列都能藏（加 pickup_time / pickup_location / last_name / pax，后端 7e）。
     */
    bus_hidden_columns?: string[];
    /** 这个团的午餐店（不受藏列影响，后端 3e test_bus_hidden_columns 钉住）：null = 没排午餐店。 */
    lunch_restaurant?: { name?: string; footer?: string } | null;
    bus_column_options?: { key: string; label: string }[];
    /** 底部汇总框的版式（后端按团写死，照纸本）：standard / south / west / hoover。前端不出下拉，只照 footer 画。 */
    footer_style?: string;
    /** 纸本只有 Antelope 有：true 时 Special Requirements 右边多一列空的 ASSIST（给手写打勾）。 */
    assist_column?: boolean;
    /**
     * Canyon order（置顶 41，Annie 2026-11-01「两件都动手」）：团里有两节以上 tour 节时才带。
     * canyon_sections = 这个团可能有的 tour 节名（Manifest setup）；canyon_pages = 默认的顺序和分页（每页一串节名：
     * LOWER → UPPER → CANYON X、一页），恰好盖住 canyon_sections。staff 拖了只管这一次，不存（Annie 11-01 改定）。没带 = 后端没上线或只有一节，不出 Canyon order。
     */
    canyon_sections?: string[];
    canyon_pages?: string[][];
  };
  shuttle_colors: { outbound: string; inbound: string };
  /** Extra 客人整行的底色（后端 `EXTRA_ROW_COLOR`）。 */
  extra_row_color?: string;
  /** 不分团的纸本颜色（后端 paper_colors.page_constants()，bus-footer-style ③）。没带（旧后端）⇒ 照旧写死的颜色。 */
  paper_colors?: ManifestPaperColors;
  manifest: {
    id: number;
    file_name: string;
    uploaded_at: string | null;
    uploaded_by: string;
  } | null;
  mode: ManifestMode;
  /** 只在 lettered 时有值。 */
  bus_labels: string[];
  blocks: ManifestBlock[];
  unplaced: {
    sections: ManifestSection[];
    totals: ManifestTotals;
    empty_notes: boolean;
    /**
     * 整团午餐单 M1（Annie 2026-11-25「同意推荐。动手」）：还没分车的人的午餐单，形状同每车的 lunch。
     * 一台车都没排时就是整团完整那张。旧后端没有 / 团没设午餐店 ⇒ 不出。
     */
    lunch?: ManifestLunch | null;
  };
  totals: ManifestTotals;
  affiliate?: ManifestAffiliate;
  /** G65：取消 / 改期的单，单独一组显示 0 人和原因；旧后端没有这个字段。 */
  gone?: ManifestGoneGuest[];
}

/**
 * `POST /api/dispatch/manifests/sync`（后端 G35）：这一天各巴士团的名单按主 Manifest 更新。
 * 过去的日子（洛杉矶）不动，`synced: false`。名单没变什么都不写（Completed 不会被清掉）。
 */
export interface DispatchSyncResult {
  ok: true;
  run_date: string;
  synced: boolean;
  tours: {
    manifest_id: number;
    added: number;
    removed: number;
    changed: number;
    rows: number;
    pax: number;
    changed_any: boolean;
    /** 人数读不出来、没放进名单的订单号。 */
    skipped_orders: string[];
    /** G65：留在名单上、主 Manifest 里没有的单。removed 现在是「这次从正常变成取消 / 改期」的行数，不再删。 */
    kept?: {
      order_number: string;
      sync_status: "cancelled" | "moved" | "missing";
      sync_note: string;
    }[];
  }[];
}

/**
 * `GET /api/dispatch/pending`（后端 G56，2026-10-12 草稿）：staff 点了 Completed 以后名单又变了的单，一单一种变化一条。
 * 只返回还没处理的；按团顺序、再按先后。
 */
export interface DispatchPendingItem {
  id: number;
  manifest_id: number;
  tour: string;
  order_number: string;
  kind: "added" | "removed" | "changed";
  /** added「2 pax · 5:15 AM MGM Grand」/ removed「2 pax」/ changed 用「; 」连起来的短句。 */
  detail: string;
  /** 变化前在哪台车（「A」或「A, B」）；新单为 null。 */
  old_bus: string | null;
  /** 影响到哪一轮 / 哪台 Morning Relay 车；后端还没填时是 ""。 */
  relay: string;
  created_at: string;
}

/** GET manifest 的 `paper_colors`（后端 paper_colors.page_constants()）：照 Annie 10/6 纸本取的色。 */
export interface ManifestPaperColors {
  extra_row?: string;
  /** Special Requirements 有字的黄底。 */
  notes?: string;
  /** 午餐单 NOTES（客人的忌口）黄底。 */
  lunch_notes?: string;
  /** 午餐单标题日期黄条、页脚 POC 黄条。 */
  lunch_bar?: string;
  /** 底部汇总框格头的灰。 */
  foot_head?: string;
  /** 确认号小表的黄（节没有自己的颜色时用）。 */
  confirm_box?: string;
  /** 午餐单「没写口味、按 Turkey 算」整行。 */
  lunch_default_row?: string;
}

/**
 * B8 driver-copy（Annie 12-18：司机看的 Print version = staff 按「Send to driver」那一刻的打印版定稿）。
 * 一台车的状态：sent_at null = 没发过；changed_since_sent = 发过之后这台车的 manifest 又变了。
 */
export interface DriverCopyBusStatus {
  /** 同 lunch/submit：团当天一台车 ""，多台车字母。 */
  bus_key: string;
  sent_at: string | null;
  sent_by: string | null;
  changed_since_sent: boolean;
}

/** GET /api/dispatch/manifest/driver-copy?date=&manifest_id= */
export interface DriverCopyStatus {
  buses: DriverCopyBusStatus[];
}
