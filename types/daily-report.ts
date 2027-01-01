// Daily Operation Report（DOR）。形状来自后端设计稿 §3（task/dor-backend-design，2026-10-24）：
// 后端是权威，7d 会发最终样例，字段名以最终样例为准。

/** lunch（DOR Lunch，后端 dor-lunch / migrate_v207）：只由 Bus Manifest 的 Submit lunch、导游 Confirm lunch 建，Log an incident 不出。 */
export type ReportType =
  "complaint" | "accident" | "emergency" | "no_show" | "lunch";
/** 顶上计数 / 列表 type 筛选用（counts 有 lunch 键 = 后端 Lunch 已上线）。 */
export type ReportCountType = ReportType;
/** Log an incident 能建的类型（Lunch 不能手工建，后端 400）。 */
export type ManualReportType = Exclude<ReportType, "lunch">;
/** office = Office / Booking（G361 Q4）。 */
export type ComplaintAbout = "driver" | "guide" | "itinerary" | "office";
/** waiting_reschedule：只有 No show、选了 Accepted + 新单号后后端设（G361）。 */
export type ReportStatus =
  "open" | "in_progress" | "waiting_reschedule" | "resolved";
export type PoliceReport = "yes" | "no" | "unknown";

export interface ReportPerson {
  id?: number;
  username: string;
  display_name: string;
}

/** Accident 专属字段（details）；其他类型 details 为空对象。 */
export interface AccidentDetails {
  /** 带偏移的 ISO 时间（洛杉矶）。 */
  occurred_at: string;
  location: string;
  vehicle_no: string;
  driver_name: string;
  injuries: string;
  police_report: PoliceReport;
}

/** No show（G361）的 details：staff 能填的键 + 后端写的只读键（后端契约 no-show-2026-11-26.md §2）。 */
export type NoShowReportedBy = "driver" | "guide" | "office";
export type NoShowReason =
  "guest_did_not_show" | "wrong_pickup_info" | "not_notified" | "other";
export type NoShowDecision = "accepted" | "declined" | "no_reply";
export type ContactMethod =
  "phone" | "text" | "whatsapp" | "email" | "in_person";

export interface NoShowClientDetails {
  /** YYYY-MM-DD，必填。 */
  tour_date: string;
  product_code: string;
  product_name: string;
  pickup_location: string;
  driver_name: string;
  guide_name: string;
  vehicle: string;
  reported_by: NoShowReportedBy;
  reason: NoShowReason;
  decision: NoShowDecision;
  new_order_number: string;
  /** YYYY-MM-DD。 */
  follow_up_due: string;
}

export interface NoShowServerDetails {
  /** G452（后端 9f0e5e65）：driver / guide = 司机 Relay 页、司机 Bus 页、导游 Bus 页标 No show 自动建的。 */
  /** relay_assistant：Relay 助理在司机页上标的（后端 migrate_v206；reported_by 仍是 driver）。 */
  source: "manual" | "tracking" | "driver" | "guide" | "relay_assistant";
  farm_out: boolean;
  follow_up_task_id: number;
  follow_up_task_for: string;
  tracking_cleared_at: string;
  ready_to_close_at: string;
}

/** 后端 SERVER_FIELDS：只读，送上去 ⇒ 400。 */
export const NO_SHOW_SERVER_KEYS: readonly (keyof NoShowServerDetails)[] = [
  "source",
  "farm_out",
  "follow_up_task_id",
  "follow_up_task_for",
  "tracking_cleared_at",
  "ready_to_close_at",
];

/** Lunch 第二步（dor-lunch-receipt）：列表 / 详情的 details 里带处理结果（partner 后端去掉，lunch_reports.hide_outcome）。 */
export interface LunchOutcomeDetails {
  outcome: string | null;
  outcome_by: string | null;
  outcome_at: string | null;
}

export type ReportDetails = Partial<AccidentDetails> &
  Partial<NoShowClientDetails> &
  Partial<NoShowServerDetails> &
  Partial<LunchOutcomeDetails>;

/** 列表项上的最后一条联系记录（只 No show；同详情 contacts 的最后一条）。后端 dor-resolved-result 加，旧后端没有。 */
export interface ReportLastContact {
  /** reached = false 时可能是 null。 */
  guest_said: string | null;
  reached: boolean;
  method: ContactMethod;
  /** 带偏移的 ISO。 */
  at: string;
  /** 显示名。 */
  by: string;
}

/** No show 标记时写的备注（Annie 2026-12-19「你就把notes放到红框的第一行就好了」）。 */
export interface ReportMarkNote {
  text: string;
  /** 显示名。 */
  by: string;
  /** 带偏移的 ISO。 */
  at: string;
}

/** 列表项上的最后一条 Update（只 Complaint / Accident / Emergency）。后端 dor-resolved-result 加，旧后端没有。 */
export interface ReportLastUpdate {
  text: string;
  /** 带偏移的 ISO。 */
  at: string;
  /** 显示名。 */
  by: string;
}

export interface OperationReport {
  id: number;
  report_type: ReportType;
  complaint_about: ComplaintAbout | null;
  /** 列表第一行「对谁」，后端算好。 */
  headline: string;
  order_number: string | null;
  subject_name: string | null;
  what_happened: string;
  status: ReportStatus;
  /** null = 还没指定跟进人（当班轮班跟进）。 */
  follow_up: ReportPerson | null;
  created_by: ReportPerson;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  details: ReportDetails;
  /** 只有 Lunch 有：列表上的两个标记（后端 list_flags，只按四个合计算）。 */
  lunch_flags?: LunchFlags;
  // ── DOR 总表（preview v9 第 5 节 B3 / B4 / B6 / B8）：后端补上之前没有这些键，前端照「没补之前」兜底。──
  /** YYYY-MM-DD：No show = details.tour_date；Lunch = run_date；Complaint / Accident / Emergency 按订单号从 Main manifest 带（拿不到 null）。 */
  tour_date?: string | null;
  /** 团简写 product_short(fallback=True)，同 Relay 打印单。 */
  tour_short?: string | null;
  /** B1：date_by=event 用的那个日期（LA）；读不到时后端用登记日兜底。旧后端没有。 */
  event_date?: string | null;
  /** 订单从哪条线读的；Order details 只用 order_number 打开。 */
  order_lane?: "rezdy_bookings" | "legacy" | "tripguru" | null;
  /** 只 Lunch：run_date、团名。 */
  run_date?: string | null;
  tour_name?: string | null;
  /** 后端给的这一条的团注释（例如那天 Rezdy 里只有 Admin fee 行）：有就在团简写后加「*」、表下列原文；前端不判断哪个团。 */
  tour_note?: string | null;
  manifest_id?: number | null;
  /** 只 Lunch：车号。 */
  bus_number?: string | null;
  /** 订单的代理商名，口径同 Order List 的 Agent 列；没 orders.money_view 的人 / partner 后端给 null。 */
  agent_name?: string | null;
  // ── 收起卡片 / 总表行上的 Result（dor-resolved-result，Annie 2026-12-19「全部同意推荐…动手」）：后端补上之前没有这三个键。──
  /** 只 No show：最后一条联系记录；Declined 且 guest_said 有字 ⇒「Declined: 原话」。 */
  last_contact?: ReportLastContact | null;
  /** 只 No show：司机 / 导游撤掉 No show 后自动关的（History 最后一条是 field_cleared）。 */
  closed_by_field?: boolean;
  /** 只 Complaint / Accident / Emergency：最后一条 Update，当结果显示（带它的 by / at）。 */
  last_update?: ReportLastUpdate | null;
  /** 只 No show：标 No show 时 staff 写的备注（列表、详情都带）。后端以后加，旧后端没有 ⇒ Details 那块不变。 */
  mark_note?: ReportMarkNote | null;
  /**
   * 只 No show：这单那天的餐（Bus Manifest 同一套算法，后端 B1，dor-noshow-lunch）。后端还没上 ⇒ 没有这个键，卡片第二行不写；
   * null = 那天 Bus Manifest 上读不到这单。字段名以后端为准（2026-12-22 按 preview To6tTWcpgDAj4ALrz6Jn3a 第 6 节假设）。
   */
  lunch?: NoShowLunch | null;
}

/** No show 列表项上的餐（后端 B1）：份数 + 默认 Turkey / 导游改过 / 合计 ≠ 人数。 */
export interface NoShowLunch {
  has_lunch: boolean;
  turkey: number;
  veggie: number;
  beef: number;
  /** 没写三明治，按人数全算 Turkey。 */
  defaulted?: boolean;
  /** 导游改过。 */
  changed?: boolean;
  /** 合计 ≠ 人数。 */
  check?: boolean;
  restaurant?: string | null;
}

// ── DOR Lunch（后端 app/services/lunch_reports.py，只比合计：Annie 2026-12-16「总数多少，分项是多少就可以」）──

/** 一份午餐单的合计：人数 + 三种三明治（= 午餐单底行）。 */
export interface LunchTotals {
  pax: number;
  turkey: number;
  veggie: number;
  beef: number;
}

/** Dispatch 交的 / 导游确认的一份：谁、什么时候（洛杉矶 ISO）、四个合计。 */
export interface LunchStamp {
  by: string | null;
  at: string | null;
  totals: LunchTotals;
}

/** 小票上的三种份数（没有人数）。 */
export interface LunchCounts3 {
  turkey: number;
  veggie: number;
  beef: number;
}

/**
 * 第二步：所有小票加起来的合计（后端 lunch_reports.receipt_summary）。count = 有份数的张数（0 / 0 / 0 的也算一张，加起来是 0）；
 * 一张都没有份数 ⇒ 整个是 null。
 */
export interface LunchReceiptTotal {
  totals: LunchCounts3;
  /** edited = 至少一张是 staff 改过的。 */
  source: "read" | "edited";
  count: number;
  /** 没有份数的张数（读不出、也没人填）。 */
  unread?: number;
  /** 最后一次变化的那张：改过 ⇒ edited_by，没改过 ⇒ uploaded_by；at = edited_at / read_at / uploaded_at。 */
  by: string | null;
  at: string | null;
}

export interface LunchFlags {
  differences: boolean;
  guide_not_confirmed: boolean;
}

export interface LunchTotalsDiff {
  same: boolean;
  totals_before: LunchTotals;
  totals_after: LunchTotals;
  totals_delta: LunchTotals;
}

/** GET /api/dispatch/manifest/lunch/status 里一台车（只列已有 Lunch 报告的车）。 */
export interface LunchBusStatus {
  report_id: number;
  submitted: LunchStamp | null;
  /** 每次 Submit，最后一条最新。 */
  submits: LunchStamp[];
  /** same === false ⇒ Submit update + 橙字。 */
  current_vs_submitted: LunchTotalsDiff | null;
  guide: LunchStamp | null;
}

export interface LunchStatus {
  buses: Record<string, LunchBusStatus>;
}

export interface LunchSubmitResult {
  report_id: number;
  submitted: LunchStamp;
  submits: LunchStamp[];
}

// ── G477 v1.3 DOR Lunch 员工餐（Staff meals, no charge）──
export type LunchStaffRole = "guide" | "driver" | "driver_guide" | "other";
export type LunchMeal = keyof LunchCounts3;

/** 默认的员工（Bus Manifest 车块的导游 / 司机排出来的，hr_id 现在一律 null）。 */
export interface LunchStaffPerson {
  name: string;
  role: LunchStaffRole;
  hr_id?: number | null;
}

/** 确认时定下的员工：meal = null 是还没选。 */
export interface LunchStaffMeal {
  name: string;
  role: LunchStaffRole;
  meal: LunchMeal | null;
}

/** 小票核对算进去的员工：几个、各点了哪种、没点的几个。 */
export interface LunchStaffTotals {
  count: number;
  turkey: number;
  veggie: number;
  beef: number;
  unpicked: number;
}

export interface LunchExpected {
  total: number;
  /** G477 员工餐口味可选（Annie 12-26「不需要登记picked」「可以选口味」）：三种是最少要有的数（客人 + 点了这种的员工）。 */
  turkey: number;
  veggie: number;
  beef: number;
}

/** 最后一次确认：谁、几点、合计、谁按的（guide / driver / staff）、定下的员工。 */
export interface LunchFinal {
  by: string | null;
  at: string | null;
  totals: LunchTotals | null;
  role: string | null;
  staff: LunchStaffMeal[] | null;
}

// ── G512（Annie 2026-12-31；后端 docs/interfaces/crew-meal-2026-12-31.md）：导游在手机上确认、5:40 AM 锁住、office 之后能改 ──

export type LunchGuestCount = LunchCounts3 & { total: number };

/** 司机 / 导游一人一项；meal = null 是没选。 */
export interface LunchCrewPerson extends LunchStaffMeal {
  /** 后端给的身份写法（Tour Guide / Driver / Driver Guide / Staff）。 */
  role_label: string;
}

/** 一次确认（或 office 一次修改）：谁、几点、客人三种份数、每个人选的口味。 */
export interface LunchCrewCount {
  by: string;
  at: string;
  /** 「5:18 AM」，照写。 */
  at_label: string;
  /** 5:40 AM 以后才第一次确认（后端判，前端不看钟）；office 的没有。 */
  late?: boolean;
  guests: LunchGuestCount;
  /** null = 在旧导游页确认的，没带口味。 */
  staff: LunchCrewPerson[] | null;
}

export interface LunchCrewConfirm {
  guide: LunchCrewCount | null;
  /** guide 也有 ⇒ Changed by；guide 是 null ⇒ Entered by。 */
  office: LunchCrewCount | null;
  /** 算数的那份（office 在前、导游在后）；null = 还没确认。 */
  final: { source: "office" | "guide"; guests: LunchGuestCount; staff: LunchCrewPerson[] | null } | null;
  locked: boolean;
  changed_after_confirm: boolean;
}

export interface LunchHistoryEntry extends LunchCrewCount {
  latest: boolean;
}

export interface LunchOfficeEdit {
  /** 过了 5:40 AM（或以后的日子）并且这个人能改。 */
  can_change: boolean;
  opens_label: string;
  /** 打开时导游最后确认的时间，Save 时带回去比对；null = 没确认。 */
  guide_at: string | null;
  /** 格子里的起始数。 */
  start: { guests: LunchCounts3; staff: LunchCrewPerson[] };
  meal_options: { key: LunchMeal; label: string }[];
}

/** 详情里的 lunch（GET /api/operation-reports/{id}）。 */
export interface LunchDetail {
  // G512：没有这几个键 = 旧后端，详情照旧。
  crew_confirm?: LunchCrewConfirm | null;
  /** 每一次确认，旧的在上。 */
  confirm_history?: LunchHistoryEntry[];
  office_edit?: LunchOfficeEdit | null;
  run_date: string;
  manifest_id: number;
  tour: string;
  bus_key: string;
  bus_number: string;
  guide_name: string;
  driver_name: string;
  restaurant: string;
  dispatch: LunchStamp | null;
  guide: LunchStamp | null;
  submits: LunchStamp[];
  /** 团当天过了导游还没按 Confirm。 */
  guide_not_confirmed: boolean;
  current: { totals: LunchTotals } | null;
  compare: {
    against: "guide" | "current" | null;
    same: boolean;
    totals_delta: LunchTotals | null;
    /** 第二步：小票合计跟谁比（导游没确认 ⇒ current = 现在的 Bus Manifest）。 */
    receipt_against?: "office" | "guide" | "current" | null;
    /** 第二步：小票合计 − receipt_against 那份（前端不显示）。 */
    receipt_delta?: LunchCounts3 | null;
    /**
     * G477 v1.3 Q2 A：小票该有的数（客人 + 员工；没点餐的员工只进 total）。后端 ae352201 起没有小票也给（Should be on receipt 只读这个，
     * 前端不再自己算）；没有客人份数（车不在 Bus Manifest、导游也没确认）⇒ null。
     */
    expected?: LunchExpected | null;
    /** 没点口味的员工几人（跟 expected 并排，不在 expected 里）；expected = null 时也是 null。 */
    unpicked?: number | null;
  };
  /**
   * 第二步：导游确认的 vs 小票合计。G477 v1.3（Q2 A）多 expected / mismatch（每种严格相等）/ staff（人数），
   * total_delta = 小票合计 − (客人合计 + 员工人数)。
   */
  guide_vs_receipt?: {
    same: boolean;
    delta: LunchCounts3;
    total_delta?: number;
    expected?: LunchExpected;
    mismatch?: Record<keyof LunchCounts3, boolean>;
    staff?: number;
    /** 没点口味的员工几人（同 compare.unpicked）。 */
    unpicked?: number;
  } | null;
  // ── G477 v1.3（后端 docs/interfaces/G477_v13_lunch_staff_api.md）：没有这些键 = 旧后端，详情照老样子 ──
  /** 最后一次确认（导游 / 司兼导 / staff，role 说是谁）。 */
  final?: LunchFinal | null;
  /** Bus Manifest 现在的数（No show 不算）；车已不在 Bus Manifest ⇒ null。 */
  bus_manifest?: LunchTotals | null;
  staff_default?: LunchStaffPerson[];
  driver_is_guide?: boolean;
  staff_final?: LunchStaffMeal[] | null;
  staff_totals?: LunchStaffTotals;
  crew_changed?: boolean;
  /**
   * G477 v1.4（后端 9d594e93，Annie 12-25「数据就是两块……两块就单独的」）：两块各存各的。
   * staff_block = staff 统计（团出发前：客人份数 + 员工餐 staff；= dispatch，旧名）；guide_block = 导游统计（上车后：只有客人份数；= guide = final）。
   * 旧的 Bus Manifest Submit 存的 staff_block：role = null、staff = null。
   */
  staff_block?: LunchFinal | null;
  guide_block?: LunchFinal | null;
  /** 后端 b0307fb7：确认后 Bus Manifest 上的 No show 变了（同 lunch-range buses[].no_show_changed；没确认 / 车不在 Bus Manifest 上 = false）。 */
  no_show_changed?: boolean;
  /**
   * 第二步（dor-lunch-receipt）：没有这个键 = 后端还没上第二步，Receipt 行 / 读份数 / Outcome 都不出；
   * null = 还没有（算进合计的）小票。
   */
  receipt?: LunchReceiptTotal | null;
  /** 第二步：小票合计跟 receipt_against 那份三种份数任一不同 ⇒ true（要写 Outcome 才能 Resolved）。 */
  guide_receipt_differ?: boolean;
  /**
   * 第二步：处理结果。写的时候走现有 PATCH {details: {outcome}}（Lunch 的 details 只收这一个键），
   * 读的时候在这里；outcome_by / outcome_at 后端填。
   */
  outcome?: string | null;
  outcome_by?: string | null;
  outcome_at?: string | null;
}

/** 餐馆小票照片（只加不删；partner 拿到空列表）。 */
export interface LunchReceipt {
  id: number;
  file_name: string;
  content_type: string;
  size: number;
  uploaded_by: string;
  by_guide: boolean;
  uploaded_at: string | null;
  // ── 第二步（dor-lunch-receipt）：后端没上第二步时这几个键都没有 ──
  /** 系统从照片读到的；读不出 = null。 */
  read_totals?: LunchCounts3 | null;
  /** 读不出时后端原话（红字照写）；读出了 = ""。 */
  read_error?: string | null;
  read_at?: string | null;
  /** 算进合计的（staff 改过的优先，否则读到的）；全 0 = 这张不算。没有份数 = null。 */
  totals?: LunchCounts3 | null;
  /** staff 改过这一张的份数。 */
  edited?: boolean;
  edited_by?: string | null;
  edited_at?: string | null;
}

/** No show 联系记录（只加，旧的在上）。 */
export interface NoShowContact {
  id: number;
  report_id: number;
  method: ContactMethod;
  method_label: string;
  contacted_at: string;
  reached: boolean;
  guest_said: string | null;
  created_at: string;
  created_by: ReportPerson;
}

export interface NoShowContactInput {
  method: ContactMethod;
  /** 带偏移的 ISO，不能是将来。 */
  contacted_at: string;
  reached: boolean;
  guest_said?: string;
}

/** 改期的新单：Order List 里的状态 + 有没有上车。 */
export interface NoShowRescheduled {
  order_number: string;
  found: boolean;
  tour_date: string | null;
  status: string;
  live: boolean;
  boarded: boolean;
}

/** 订单详情 operation_reports[] 和 order-context 的 reports[] 每一项。 */
export interface OrderReport extends OperationReport {
  updates: OperationReportUpdate[];
  /** 这单是另一份 No show 的改期新单。 */
  rescheduled_into_this_order: boolean;
}

export interface NoShowPrefillDay {
  tour_date: string;
  product_code: string;
  product_name: string;
  guest_name: string;
  pickup_location: string;
  driver_name: string;
  guide_name: string;
  vehicle: string;
  farm_out: boolean;
  on_main_manifest: boolean;
}

export interface NoShowPrefill {
  order_number: string;
  found: boolean;
  days: NoShowPrefillDay[];
}

export interface OrderContextMark {
  tour_date: string;
  col: string;
  source: string;
  by: string;
  at: string;
}

export interface OrderContext {
  order_number: string;
  reports: OrderReport[];
  /** 没有 orders.view ⇒ 不带。 */
  staff_notes?: import("@/lib/staff-notes-api").StaffNote[];
  no_show_marks?: OrderContextMark[];
}

export interface OperationReportCounts {
  complaint: number;
  accident: number;
  emergency: number;
  /** G361 后端加；旧后端没有。 */
  no_show?: number;
  /** 后端 Lunch 类别上线后才有；没有这个键 = 还没上线（前端不带 type=lunch，后端会 400）。 */
  lunch?: number;
  total: number;
}

export interface OperationReportList {
  items: OperationReport[];
  counts: OperationReportCounts;
  /** B7：只数未处理的（open / in_progress / waiting_reschedule），不管请求带的 status；旧后端没有。 */
  counts_unresolved?: OperationReportCounts;
  /** B9：今天（LA）每个团的出发时刻 {manifest_id: LA ISO | null}；空对象 = 今天没有团；旧后端没有。 */
  // 整个 key 为 null = 后端读不到（照刷，不显示停刷新那行字）；值为 null = 那个团出发时间不明，算没出发。
  today_departures?: Record<string, string | null> | null;
  total: number;
  limit: number;
  offset: number;
}

export interface OperationReportQuery {
  /** 逗号分隔；不传 = 后端默认 open,in_progress。 */
  status?: string;
  type?: ReportCountType;
  /** "none" = 未分配。 */
  follow_up_user_id?: number | "none";
  order_number?: string;
  /** B1：event = from / to 按事件日期筛（No show 团期、Lunch run_date、Accident 事发日；Complaint / Emergency 仍登记日）。 */
  date_by?: "event";
  /** 洛杉矶日期 YYYY-MM-DD，含端点。 */
  from?: string;
  to?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface OperationReportHistoryChange {
  field: string;
  from: string | number | null;
  to: string | number | null;
}

export interface OperationReportHistoryEntry {
  at: string;
  by: string;
  /** add_update：加了一条 Updates（G224），changes 为空，前端不显示。 */
  /**
   * tracking_cleared：Morning Tracking 撤回 No show 自动关；G452 field_cleared：司机 / 导游撤回自动关，field_reopened：又标回、重开同一份。
   * 这三种 changes 为空。
   */
  action:
    | "create"
    | "update"
    | "add_update"
    | "tracking_cleared"
    | "field_cleared"
    | "field_reopened"
    // DOR Lunch（lunch_reports.py）：Dispatch Submit lunch、导游 Confirm lunch、加 receipt。changes 为空。
    | "lunch_submit"
    | "lunch_confirm"
    // G477 v1.4：staff 在 DOR 按 Confirm（staff 统计那一块）。
    | "lunch_staff_confirm"
    | "add_receipt"
    // 第二步（后端 6f675005 lunch_reports.py）：改了一张小票的份数 receipt_totals / 读份数 receipt_read（上传后、Read again 都记）。
    | "receipt_totals"
    | "receipt_read";
  changes: OperationReportHistoryChange[];
}

/** 报告下面的一条 Updates（G224）：只能加，不能改、删。 */
export interface OperationReportUpdate {
  id: number;
  report_id: number;
  text: string;
  /** 带偏移的 ISO 时间（洛杉矶）。 */
  created_at: string;
  created_by: ReportPerson;
}

export interface OperationReportDetail {
  report: OperationReport;
  history: OperationReportHistoryEntry[];
  /** 从旧到新。后端 G224 上线前没有这个字段。 */
  updates?: OperationReportUpdate[];
  /** 只有 No show 有（G361）。 */
  contacts?: NoShowContact[];
  rescheduled?: NoShowRescheduled | null;
  ready_to_close?: boolean;
  /** 只有 Lunch 有（dor-lunch）。 */
  lunch?: LunchDetail | null;
  receipts?: LunchReceipt[];
}

export interface OperationReportInput {
  report_type: ReportType;
  complaint_about: ComplaintAbout | null;
  order_number: string | null;
  subject_name: string | null;
  what_happened: string;
  details: ReportDetails;
  follow_up_user_id: number | null;
  /** 每次打开弹窗生成一个，防双击重复提交。 */
  client_token: string;
}

export interface OperationReportNotification {
  in_app: number;
  email: number;
  used_fallback: boolean;
  /** "switch_off" = 通知总开关关着，没人被通知；"error" = 通知发送出错（记录已保存）。 */
  skipped?: string;
  /**
   * 置顶 109 W4 第二段（后端 f30d895a，send-outcome 文档第 5 节）：按人算——有账号的人站内或邮件任一发出 = sent（列名字），
   * 部门邮箱 / reservations@ 按地址列；都没发出 = failed（error 英文原话）。no_contact 永远 []（都有账号）。
   * 开关关 / 没收件人（有 skipped）时三份都空。没带 = 旧后端。
   */
  sent?: string[];
  failed?: { name: string; error: string }[];
  no_contact?: { name: string; why: string }[];
}

export interface OperationReportCreateResult {
  report: OperationReport;
  /** duplicate:true（同一个 client_token 再提交）时后端给 null。 */
  notification: OperationReportNotification | null;
  duplicate?: boolean;
}

export interface OperationReportPatch {
  status?: ReportStatus;
  follow_up_user_id?: number | null;
  /** No show：整份替换 staff 能填的那部分（系统键后端保留）。 */
  details?: Partial<NoShowClientDetails> | { outcome: string };
}

export interface ReportAssignee {
  id: number;
  username: string;
  display_name: string;
}

/**
 * 板块 / 页面对谁可见（后端 dashboard_widgets，2026-10-25 起三档）：
 * staff = 所有人；admin = admin 和 Super Admin（supervisor、staff 看不到）；super_admin_only = 只有 Super Admin。
 */
export type DashboardWidgetVisibility = "staff" | "admin" | "super_admin_only";

export interface DashboardWidget {
  /** 板块的 key（后端 dashboard_widgets 登记表），如 "daily_operation_report"。 */
  key: string;
  label: string;
  visibility: DashboardWidgetVisibility;
  default: DashboardWidgetVisibility;
  /** 后端算好的「对我可见吗」：前端只信它，不自己拿角色去推。 */
  visible_to_me: boolean;
  /**
   * 这一项能不能「另外按人放开」（后端 33，2026-11-08：目前只有 schedule_period）。没带 = 后端还旧。
   */
  allow_list?: boolean;
  /** 另外放开的人：Super Admin 拿到 {id, name, role}，其他人只拿到 id。 */
  allowed_users?: (AllowedUser | number)[];
}

/** Page visibility「Also allowed」名单上的一个人（admin_users）。 */
export interface AllowedUser {
  id: number;
  name: string;
  role: string;
}

export interface DashboardWidgets {
  readable: boolean;
  widgets: DashboardWidget[];
}
