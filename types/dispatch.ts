import type { DriverFollowResult } from "@/lib/driver-follow";

import type { FarmOutOrder } from "./farm-out";

/** Dispatch → Assignments（后端 app/routers/dispatch.py）。全部 require_staff。 */

export type DispatchShift = "relay" | "relay_2" | "bus_tour" | "private_tour";

/**
 * CCL 原文。预填 / 改版的行全都有；存过的一天（GET /day，Annie 2026-10-30 选 C：存过、重开都还要看到 CCL 写的名字）
 * 只带三段原文，其余可能没有。
 */
export interface DispatchCcl {
  line_id?: number | null;
  driver_text: string | null;
  guide_text: string | null;
  vehicle_text: string | null;
  is_driver_guide?: boolean;
  route_label?: string | null;
  ccl_note?: string | null;
  driver_candidates?: { id: number; name: string }[];
  guide_candidates?: { id: number; name: string }[];
}

/** 一台车（一行）。页面上的工作副本也是这个形状。 */
export interface DispatchRow {
  /** 库里原来的编号；新加的车是 null。只随保存送回（服务端靠它保留已删导游的名字）。 */
  id: number | null;
  shift: string;
  driver_hr_id: number | null;
  vehicle_id: number | null;
  manifest_id: number | null;
  guide_hr_id: number | null;
  bus_label: string | null;
  driver_typed_name: string | null;
  guide_typed_name: string | null;
  custom_tour_name: string | null;
  /**
   * Private Tour 手填的接客酒店（后端 dispatch_assignment.pickup_typed，最长 120 字；只 private_tour 车能有）。
   * 不进 Pickup Locations。undefined = 后端没上线（保存不带键）；有了必须原样送回（整天覆盖，漏送 = 被清掉）。
   */
  pickup_typed?: string | null;
  note: string;
  location_ids: number[];
  /** 只显示：人从 HR 删掉后记下的名字。不送回。 */
  driver_name: string | null;
  guide_name: string | null;
  /** 只显示：CCL 预填带来的原文。不送回（只送 ccl_line_id）。 */
  ccl: DispatchCcl | null;
  /**
   * Farm out 车（G40）：整单转给合作公司，不要司机 / 车号 / 导游 / 酒店。后端没上线时没有这几个字段（= 普通车）。
   * partner_name 只显示，不送回。
   */
  farm_out?: boolean;
  partner_id?: number | null;
  partner_name?: string | null;
  /**
   * G82（后端 draft，2026-10-16）：这台 Private 车对的 Rezdy 订单号。后端没上线时没有这两个字段（undefined）：
   * 保存时也不送，免得旧后端不认。有了以后原样送回（漏送 = 订单号静默丢掉）。
   */
  order_number?: string | null;
  /** staff 自己选的订单（Pinned）：自动配对不改它。 */
  order_number_set_by_staff?: boolean;
  /**
   * 这一天这台车临时增减的座位数（后端 `migrate_v104`，Annie 2026-10-17）：0 = 照 Vehicles 里的座位数。
   * 不改 `vehicles.seats`，只影响这一天；保存是整天覆盖，必须原样送回。后端没上线时是 undefined（保存时不送）。
   */
  seat_adjustment?: number;
  /**
   * CCL 去掉了这台车、staff 还没删 / 换车号（后端 32，Annie 2026-11-27「Q1选B，Q2选A，动手」）：整张卡标红，
   * Send to driver / guide 不能发。后端没上线时是 undefined（保存时不送）。字段名见 lib/ccl-removed.ts。
   */
  ccl_removed?: boolean;
  /**
   * 只在页面上：Apply CCL 改版时，CCL 写了、但空着或谁都对不上的格子（改版 changes 的 unmatched）。存着的值不动，
   * 框下面写橙字（Annie Q3「用A吧」）。后端只在 pending 的改版里带，GET day 不带 ⇒ 存了 / 重开就没了。不送回。
   */
  ccl_unmatched?: CclUnmatched[];
  /**
   * 只在页面上：Apply CCL 改版换掉的格子和原来的值（Annie「CCL更改任何信息只替换并在下面标注改了什么，staff保存后提示就消失」）。
   * was = 原来显示的名字 / 车号，空着 = null（写 Filled by CCL）。存成功就清掉。不送回。
   */
  ccl_changed?: { field: string; was: string | null }[];
  /**
   * 只在页面上：红卡按了 Keep、还没存（先选后存）。页面上不红；存时先 POST /api/dispatch/ccl-keep 再存。不送回。见 lib/ccl-removed.ts。
   */
  ccl_keep_pending?: boolean;
  /**
   * Relay 助理（后端 migrate_v206，Annie 2026-12-15「动手」，preview 6825GgxW1Q8WXGdjYg8sib v4）：只有 relay / relay_2 车有。
   * assistant_hr_id（从 day.guides 选）与 assistant_typed_name（手打）二选一；assistant_name 只读，人从 HR 删掉后记下的名字。
   * ⚠️ 保存整天覆盖：needs_assistant / assistant_hr_id / assistant_typed_name 每一行都要送（不带键 = 后端沿用旧值，只给旧页面用）。
   * 旧后端没有这几个键 ⇒ undefined，当没勾。
   */
  needs_assistant?: boolean;
  assistant_hr_id?: number | null;
  assistant_typed_name?: string | null;
  /** 只显示，不送回。 */
  assistant_name?: string | null;
}

/** Relay 助理的琥珀提示（后端 assistant_warnings，GET day / POST day / section 都带）：只提示不拦。 */
export interface AssistantWarning {
  assignment_id: number;
  shift: string;
  van: string | null;
  kind: "is_driver" | "two_cars";
  /** 现成英文句子，照着出。 */
  text: string;
}

/** 改版 changed 里的一格：CCL 写的原文（空着 = ""）。 */
export interface CclUnmatched {
  field: string;
  ccl_text: string;
}

/** 当天已同步的一张 Rezdy Private 订单（G82）。 */
export interface DispatchPrivateOrder {
  order_number: string;
  guest_name: string;
  pax: number;
  /** Rezdy 产品名：配上订单的车，团名用它。 */
  product: string;
  /** 结构化字段，可能不是真实接客安排，要和 notes 一起看。 */
  pickup_time: string | null;
  pickup_location: string | null;
  /** Rezdy 订单备注原文，原样给。 */
  notes: string | null;
  /** 配到这张订单的车（行 id；一张订单可以几台车），空 = 还没配到车。 */
  assigned_assignment_ids: number[];
  /**
   * 后端 pt-typed-hotel §3：配上这张单时给车自动带出的接客酒店（后端 tour_manifest.private_pickup_suggest 定「带什么」）。
   * location_id = Rezdy 接客地点对上了名单里启用的酒店；typed = 对不上时的 Rezdy 原文（≤120）；都 null = Rezdy 没写。旧后端没有这个键。
   */
  pickup_suggest?: { location_id: number | null; typed: string | null };
}

/** POST /api/dispatch/private-match（G82）。 */
export interface DispatchPrivateMatchResult {
  matches: {
    key: string;
    order_number: string | null;
    over_capacity: boolean;
  }[];
  unmatched_orders: string[];
}

export interface DispatchSection {
  shift: string;
  manifest_id: number | null;
  title: string;
  sub: string;
  default_location_ids: number[];
  /**
   * Settings → Products → Manifest setup 配的团颜色（G142，后端 2026-10-20 `e5bdec9`）；
   * `#rrggbb` 或 null（没配颜色，或者 `relay` / `relay_2` / `private_tour` 这三类块——恒 null）。
   * 旧后端没有这个字段时不会出现在 JSON 里，等同 null。
   */
  color?: string | null;
}

export interface DispatchDriver {
  id: number;
  name: string;
  initials: string;
  license_state: "ok" | "soon" | "expired" | "none";
  license_days: number | null;
  /** 在正在排的这一天之前驾照已过期：不进下拉。 */
  license_blocked: boolean;
  position: "driver" | "both";
  /** 空 = 每一段都能跑。 */
  assignments: string[];
}

export interface DispatchDay {
  run_date: string;
  today: string;
  rows: DispatchRow[];
  sections: DispatchSection[];
  orphans: number[];
  drivers: DispatchDriver[];
  /** seats：Settings → Vehicles 填的座位数（2026-10-16 紧急加的字段），没填是 null，不是 0。 */
  vehicles: {
    id: number;
    van_no: string;
    has_tracking: boolean;
    seats: number | null;
    /** Caps（Settings › Vehicles，Annie 2026-12-22）：Bus 车卡当天最多能加到几位。null / 没这个键（旧后端）= 没设，照旧规则。 */
    caps?: number | null;
  }[];
  locations: {
    id: number;
    name: string;
    active: boolean;
    /** Pickup Locations 的 Tour bus 勾（后端 21 加）：true = Las Vegas，「Add hotel」放上面；false / null = Shuttle。没带 = 后端还没上，不分组。 */
    is_tour_bus?: boolean | null;
    is_shuttle?: boolean | null;
    /** G420 Pickup Locations 的 Event 勾：只勾 Event 的点在「Add hotel」的 Event 组。没带 = 后端还没上。 */
    is_event?: boolean | null;
    /** Pickup Locations 的「Tour bus departure」勾（TI）：团车在这里直接上客，不算进 Morning Relay 检查。没带 = 后端还没上。 */
    is_tour_departure?: boolean | null;
  }[];
  tours: {
    id: number;
    display_name: string;
    is_active: boolean;
    own_section: boolean;
    time_note: string | null;
    default_location_ids: number[];
  }[];
  guides: { id: number; name: string }[];
  copy_from: string | null;
  /** G82：当天已同步的 Rezdy Private 订单，一张一个。后端没上线时没有这个字段，Private 页面照旧。 */
  private_orders?: DispatchPrivateOrder[];
  /** 排车页的 7 个常量（后端 `dispatch.page_meta()`，与旧页面模板同一份；2026-10-04 加）。 */
  meta?: DispatchMeta;
  /** 这一天排班的版本（G71）：占住编辑时原样带回。后端没上线时没有。 */
  version?: string;
  /** 谁正在改这一天（G71）；null = 没人。by_me = 是当前登录的人（别的标签页）。 */
  edit_lock?: DispatchEditLock | null;
  /** 编辑锁的计时（秒，G71）：前端照这几个数计时，不写死。 */
  edit_timing?: DispatchEditTiming;
  /** Relay 助理提示（后端 migrate_v206）；旧后端没有。 */
  assistant_warnings?: AssistantWarning[];
}

export interface DispatchEditLock {
  by: string;
  /** ISO 时间。 */
  since: string;
  by_me: boolean;
}

export interface DispatchEditTiming {
  /** 最后一次动手后多久弹 Save / Exit 提醒。 */
  remind_after_s: number;
  /** 提醒弹出后多久没人选就自动保存。 */
  auto_save_after_s: number;
  /** 占住期间多久心跳一次。 */
  heartbeat_every_s: number;
}

export interface DispatchMeta {
  coverage_shifts: string[];
  round_names: Record<string, string>;
  relay_shifts: string[];
  bus_tour_shift: string;
  shift_assignment: Record<string, string>;
  assignment_labels: Record<string, string>;
  bus_labels: string[];
}

/** G388：保存时被换了字母的 Farm out 车（后端 settle_bus_letters）。 */
export interface FarmOutRelettered {
  manifest_id: number;
  tour: string;
  from: string;
  to: string;
}

export interface DispatchSaveResult {
  ok: true;
  /** G234：这次改了司机，已发过短信的客人链接改跟新司机（后端没上线 / 旧后端没有这个键）。 */
  driver_follow?: DriverFollowResult;
  saved: number;
  ccl_applied: boolean;
  typed_alert: "sent" | "not_set_up" | "failed" | null;
  typed_names: string[];
  /** Farm out（G40）：这次保存撤销了哪些转单（Farm out 车被删 / 取消 / 换了合作公司）；already_notified = 其中已发过通知的订单号。 */
  farm_out?: { revoked: string[]; already_notified: string[] };
  /** G388：这次保存里 Farm out 车的字母跟我们的车撞了，后端换成了空字母。旧后端没有这个键。 */
  farm_out_relettered?: FarmOutRelettered[];
  /** Relay 助理提示（存后整天的，以后端为准）；旧后端没有。 */
  assistant_warnings?: AssistantWarning[];
}

/** POST /api/dispatch/section：只存一个单元（后端 K，docs/interfaces/dispatch-section-save-2026-10-18.md）。 */
export interface DispatchSectionSaveResult {
  ok: true;
  /** G234：同 DispatchSaveResult.driver_follow。 */
  driver_follow?: DriverFollowResult;
  unit: string;
  saved: number;
  /** 这一块新的行 id，顺序同请求的 rows。 */
  ids: number[];
  version: string;
  typed_alert: "sent" | "not_set_up" | "failed" | null;
  typed_names: string[];
  farm_out?: { revoked: string[]; already_notified: string[] };
  /** G388：同 DispatchSaveResult.farm_out_relettered。 */
  farm_out_relettered?: FarmOutRelettered[];
  /** Relay 助理提示（存后整天的）；旧后端没有。 */
  assistant_warnings?: AssistantWarning[];
}

export interface DispatchCopyResult {
  ok: true;
  /** G234：同 DispatchSaveResult.driver_follow。 */
  driver_follow?: DriverFollowResult;
  saved: number;
  dropped: number;
  dropped_expired: number;
  dropped_deleted: number;
  /** Farm out 车不抄（G40）：没抄的车数。 */
  dropped_farm_out?: number;
}

export interface DispatchClosure {
  ccl_section: string;
  shift: string | null;
  manifest_id: number | null;
  note: string | null;
}

export type DispatchChange =
  | {
      kind: "changed";
      row_id: number;
      ccl_row: number;
      /** 后端 32：可以是 []（只有 unmatched，或 CCL 原样加回留着的车）。 */
      fields: string[];
      /** 后端 32：CCL 写了、但空着或谁都对不上的值；存着的不清掉。页面怎么显示等 Annie 看 preview。 */
      unmatched?: CclUnmatched[];
    }
  | { kind: "added"; ccl_row: number }
  | {
      kind: "removed";
      row_id: number;
      /** G300：CCL 去掉的这台车有 staff 写的备注 ⇒ Apply 不删（Annie：备注除非手动删，一律不被 CCL 覆盖）。 */
      kept_for_note?: boolean;
      /** 后端 32：CCL 去掉的车一律留着（Apply 不删、整张卡标红）。没带（旧后端）= 照旧删。见 lib/ccl-removed.ts。 */
      kept?: boolean;
      reason?: string | null;
    };

export interface DispatchPrefill {
  import_id: number;
  title: string;
  status: "pending" | "applied" | string;
  is_revision: boolean;
  raw_content: string;
  rows: DispatchRow[];
  unread: { raw_line: string; ccl_section: string; reason: string }[];
  closures: DispatchClosure[];
  changes: DispatchChange[] | null;
}

export interface DispatchPullResult {
  status: "new" | "revision" | "nothing" | "busy" | "failed";
  message: string;
  new?: number;
  revisions?: number;
  last_ok?: string;
}

/**
 * GET /api/dispatch/seating?date=：当天每个巴士团每台车装了哪些订单（G29 第 4 条 Seat guests，后端 `seating_view`）。
 * 客人只来自 Step 1 上传的名单（自动从 Rezdy 进来是后端待办 G35，还没做）。
 * 车 = Step 2 **已保存**的那几台（按 manifest_id + bus_label 对上）。
 */
export interface SeatingBus {
  label: string | null;
  van: string;
  seats: number | null;
  /** 座位数，没有就按这个团每车几位。Farm out 车不限座，后端给 null（G40）。 */
  capacity: number | null;
  pax: number;
  /**
   * G432：这台车占几座（团的人 + max(去程 shuttle, 回程 shuttle)，同 Bus manifest BUS SEATS USED）。
   * 只有 lettered 才有值；single / none 是 0（拿 tour 级 seats_used）。旧后端没有 ⇒ 退回 pax。
   */
  seats_used?: number;
  /** G388：这台车的司机名（staff 认车靠司机）；没排司机 = ""，旧后端没有这个键。 */
  driver?: string;
  /** Farm out 车（G40）；后端没带时页面按已保存排车的 farm_out 补上。 */
  farm_out?: boolean;
  partner_id?: number | null;
  partner_name?: string | null;
}

/** POST /api/dispatch/seating/move 的返回。farm_out：这次挪动转了 / 撤了哪些订单（订单号），already_notified = 撤销时已发过通知的。 */
export interface SeatingMoveResult {
  ok: boolean;
  moved: number;
  bus_label: string | null;
  run_date?: string;
  manifest_id?: number;
  auto_skipped?: boolean;
  farm_out?: {
    farmed: string[];
    revoked: string[];
    already_notified: string[];
  };
}

export interface SeatingOrder {
  order_number: string | null;
  name: string;
  pax: number;
  guest_ids: number[];
  pickup_time: string | null;
  pickup_location: string | null;
  /** null = 不在今天任何一台车上（装不下）。 */
  bus_label: string | null;
  /** staff 手动挪过（重传 / 改排车时自动分车不动它）。 */
  staff: boolean;
  /** Farm out（G40）：OTA 确认号（没有就是订单号）、成人 / 儿童 / 婴儿数。后端没上线时没有。 */
  ota_conf_number?: string;
  adult?: number;
  child?: number;
  infant?: number;
  /** 客人实付（订单级，G40）。 */
  guest_paid?: number | null;
  /** 只有这单当前坐在 Farm out 车上才非 null。 */
  farm_out?: FarmOutOrder | null;
  /** 产品配的团类型键（upper / lower / antelope_x…）；混类型 / 没配 / 手工名单 = null（后端 a307762）。 */
  tour_type?: string | null;
  /** 这单所有产品的类型键（排序）；没有 = []，只在 All 里出现。 */
  tour_types?: string[];
  /** G432：这张单在这台车上三类各几人（座位 = Σseat_tour + max(Σseat_inbound, Σseat_outbound)）。旧后端没有 ⇒ 按 pax 算 tour。 */
  seat_tour?: number;
  seat_inbound?: number;
  seat_outbound?: number;
}

export interface SeatingTour {
  manifest_id: number;
  title: string;
  name: string;
  /** 这个团今天上传过名单。 */
  uploaded: boolean;
  /** none = 没车；single = 一台车（不列订单）；lettered = 多台车、字母不重复（才列订单）；unlettered = 多台车但字母没填好。 */
  mode: "none" | "single" | "lettered" | "unlettered";
  guests_per_bus: number;
  pax: number;
  /** 人数拆开统计（G40，Annie 2026-10-16 晚）：我们车上的 + Farm out 的；pax 仍是总人数。后端没上线时没有。 */
  pax_ours?: number;
  pax_farm_out?: number;
  /** G432：我们车上一共占几座（一台车 / 没车 = 整团算一次；Farm out 不算）。旧后端没有 ⇒ 退回 pax。 */
  seats_used?: number;
  buses: SeatingBus[];
  orders: SeatingOrder[];
}

export interface DispatchSeating {
  run_date: string;
  tours: SeatingTour[];
}
