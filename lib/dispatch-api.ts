import type { DriverFollowed } from "@/lib/driver-follow";
import { apiFetch } from "@/lib/api-client";
import { cclRemovedPayload, type CclRemovedCar } from "@/lib/ccl-removed";
import type {
  BlockedPerson,
  IncompleteCar,
  IncompleteMissing,
} from "@/lib/dispatch-incomplete";
import { ApiError } from "@/types";
import type {
  DispatchCopyResult,
  DispatchDay,
  DispatchEditTiming,
  DispatchImports,
  DispatchPrefill,
  DispatchPrivateMatchResult,
  DispatchPullResult,
  DispatchRow,
  DispatchSaveResult,
  DispatchSectionSaveResult,
  DispatchSeating,
  SeatingMoveResult,
  ManifestTextSize,
  ManifestTextSizeChange,
  MorningSendResult,
} from "@/types";

/**
 * Dispatch → Assignments。全部 require_staff。
 * ⚠️ 保存是**整天覆盖**、后存的赢（没有版本检查）；保存后司机手机页和 manifest 立刻读到新排车。
 * 保存不发短信；手填了 HR 里没有的人时，服务端给 Annie 发一封邮件（每个名字一次）。
 */
const API = "/api/dispatch";

/** date 不传 = 服务端默认（洛杉矶明天）。 */
export function fetchDispatchDay(
  date: string | null,
  signal?: AbortSignal,
): Promise<DispatchDay> {
  return apiFetch<DispatchDay>(`${API}/day`, {
    cache: "no-store",
    signal,
    query: date ? { date } : undefined,
  });
}

/** 送去保存的行：去掉只用来显示的名字和 CCL 原文，只送 CCL 是哪一行。 */
function postRows(rows: DispatchRow[]) {
  return rows.map((r) => ({
    id: r.id,
    shift: r.shift,
    driver_hr_id: r.driver_hr_id,
    driver_typed_name: r.driver_typed_name,
    vehicle_id: r.vehicle_id,
    manifest_id: r.manifest_id,
    custom_tour_name: r.custom_tour_name,
    guide_hr_id: r.guide_hr_id,
    guide_typed_name: r.guide_typed_name,
    bus_label: r.bus_label,
    note: r.note,
    location_ids: r.location_ids,
    // Private Tour 手填酒店：undefined 不送（后端没上线）；不是 Private 车一律 null（后端 CHECK 只许 private_tour）。
    ...(r.pickup_typed !== undefined
      ? {
          pickup_typed:
            r.shift === "private_tour" ? r.pickup_typed?.trim() || null : null,
        }
      : {}),
    ccl_line_id: r.ccl?.line_id ?? null,
    // Farm out（G40）：只有 Farm out 车才带这两个字段（普通车不带，后端没上线时请求和以前一模一样）。
    // 点了 Back to our bus 的车明确送 false，免得后端留着旧的 Farm out。
    ...(r.farm_out
      ? { farm_out: true, partner_id: r.partner_id ?? null }
      : r.farm_out === false
        ? { farm_out: false, partner_id: null }
        : {}),
    // G82：undefined 时 JSON 不带这个键（后端没上线）；有了就必须原样送回，漏送订单号会丢。
    order_number: r.order_number,
    order_number_set_by_staff: r.order_number_set_by_staff,
    // 临时调座位数：同上，undefined 不送；有了必须原样送回，漏送 = 调整被静默清零。
    seat_adjustment: r.seat_adjustment,
    // CCL 去掉的车（后端 32）：undefined 不送；有了原样送回，漏送 = 重开不红。
    ...cclRemovedPayload(r),
    // Relay 助理（后端 migrate_v206）：每一行都送这三个键（不带键 = 后端沿用旧值，那是给旧页面的）；
    // 不是 relay 车一律 false / null（后端只拦「非 relay 车带助理」）。没勾 ⇒ 不送人（后端也会存成没有助理）。
    ...assistantPayload(r),
  }));
}

/** 一行要送的助理三个键。 */
export function assistantPayload(r: DispatchRow): {
  needs_assistant: boolean;
  assistant_hr_id: number | null;
  assistant_typed_name: string | null;
} {
  // 同后端 RELAY_SHIFTS（只有这两种车能带助理）。
  const on =
    (r.shift === "relay" || r.shift === "relay_2") &&
    r.needs_assistant === true;
  const typed = on ? r.assistant_typed_name?.trim() || null : null;
  return {
    needs_assistant: on,
    assistant_hr_id: on && !typed ? (r.assistant_hr_id ?? null) : null,
    assistant_typed_name: typed,
  };
}

/**
 * G82：把页面上当前的 Private 车送去配订单（无状态）。key 是页面给每行起的标识，原样带回；
 * 座位数服务端按 vehicle_id 查。staff 选的（set_by_staff）行原样保留。
 */
export function matchPrivateOrders(
  date: string,
  rows: {
    key: string;
    vehicle_id: number;
    order_number: string | null;
    order_number_set_by_staff: boolean;
  }[],
): Promise<DispatchPrivateMatchResult> {
  return apiFetch<DispatchPrivateMatchResult>(`${API}/private-match`, {
    method: "POST",
    body: { date, rows },
  });
}

/** 存这一天。`editToken` = 占住编辑拿到的（G71）；存成功后服务器自动放开这一天。别人占着 ⇒ 409。 */
export function saveDispatchDay(
  date: string,
  rows: DispatchRow[],
  cclImportId: number | null,
  editToken: string | null,
): Promise<DispatchSaveResult> {
  return apiFetch<DispatchSaveResult>(`${API}/day`, {
    method: "POST",
    body: {
      date,
      rows: postRows(rows),
      ccl_import_id: cclImportId,
      edit_token: editToken,
    },
  });
}

/**
 * 只存一个单元（relay / tour:<manifest_id> / private_tour）：`rows` 是这一块的全部车，整块替换；
 * 别的块和它们的行 id 不动。带 `edit_token`，不放锁、不改 Completed。
 */
export function saveDispatchSection(
  date: string,
  unit: string,
  rows: DispatchRow[],
  editToken: string | null,
): Promise<DispatchSectionSaveResult> {
  return apiFetch<DispatchSectionSaveResult>(`${API}/section`, {
    method: "POST",
    body: {
      date,
      unit,
      rows: postRows(rows),
      edit_token: editToken,
    },
  });
}

/**
 * 红卡 Keep（后端 task/ccl-keep 契约第 5 节）：Save 时先逐张调，row_id 用 GET day 的 id（存会重写 id）。
 * 200 {ok, kept}；400 = 这张卡已经不红（或刚 Keep 过），无害；409 = 同 Save 的锁。
 */
export function keepCclRemoved(
  date: string,
  rowId: number,
  editToken: string | null,
): Promise<{ ok: boolean; kept: boolean }> {
  return apiFetch<{ ok: boolean; kept: boolean }>(`${API}/ccl-keep`, {
    method: "POST",
    body: { date, row_id: rowId, edit_token: editToken },
  });
}

/**
 * 后端有没有 Keep：GET 这个只收 POST 的路由，新后端回 405，旧后端回 404。不写任何东西。
 * 拿不准（网络错、别的状态）一律当没有，不出 Keep 键。
 */
export async function cclKeepSupported(): Promise<boolean> {
  try {
    await apiFetch(`${API}/ccl-keep`, { cache: "no-store" });
    return false;
  } catch (e) {
    return e instanceof ApiError && e.status === 405;
  }
}

/** 照抄另一天：**直接写库**（不经过 Save）。同 Save 带 `edit_token`（G71）。 */
export function copyDispatchDay(
  date: string,
  from: string,
  editToken: string | null,
): Promise<DispatchCopyResult> {
  return apiFetch<DispatchCopyResult>(`${API}/copy`, {
    method: "POST",
    body: { date, from, edit_token: editToken },
  });
}

// ── 同一天同时只能一个人编辑（后端 G71，Annie 2026-10-15）────────────────────────

/**
 * 第一次动手改之前占住这一天。`stale: true` = 打开之后别人存过（先重读再改）；别人在改 ⇒ 409（detail 一句话）。
 * 只能占今天 −7 … +365 天。
 */
export function acquireEditLock(
  date: string,
  version: string | null,
): Promise<{
  token: string;
  stale: boolean;
  version: string;
  edit_timing?: DispatchEditTiming;
}> {
  return apiFetch(`${API}/edit-lock`, {
    method: "POST",
    body: { date, version },
  });
}

/** 占住期间定时心跳；`edited` = 上一次心跳以来动没动过手。409 ⇒ 编辑已结束（超时 / 重启 / 别的标签页接走）。 */
export function editLockHeartbeat(
  date: string,
  token: string,
  edited: boolean,
): Promise<{ ok: boolean }> {
  return apiFetch(`${API}/edit-lock/heartbeat`, {
    method: "POST",
    body: { date, token, edited },
  });
}

/** 不保存就放开（Discard / Exit / 换日期）。 */
export function releaseEditLock(
  date: string,
  token: string,
): Promise<{ released: boolean }> {
  return apiFetch(`${API}/edit-lock/release`, {
    method: "POST",
    body: { date, token },
  });
}

/** 关页面 / 离开时放开：keepalive 让请求在页面卸载后照样发出去（同源，带 cookie）。 */
export function releaseEditLockOnLeave(date: string, token: string): void {
  try {
    void fetch(`${API}/edit-lock/release`, {
      method: "POST",
      credentials: "include",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date, token }),
    }).catch(() => {});
  } catch {
    // 放不开也没关系：心跳断了服务器 3 分钟后自己放开。
  }
}

/** CCL 当前这一版（预填 / 改版 / 关闭的线）。拿不到就当没有。 */
export async function fetchDispatchPrefill(
  date: string,
): Promise<DispatchPrefill | null> {
  const result = await apiFetch<{ prefill: DispatchPrefill | null }>(
    `${API}/imports/day`,
    { cache: "no-store", query: { date } },
  );
  return result.prefill;
}

/**
 * Dispatch Imports：CCL 消息的导入记录（只读）。since 不传 = 服务端默认（今天往前 7 天）；读不懂 400。
 * 名字 / 车按**现在**的 HR 重新匹配（不给导入那一刻的 id 快照）。
 */
export function fetchDispatchImports(
  since: string | null,
  signal?: AbortSignal,
): Promise<DispatchImports> {
  return apiFetch<DispatchImports>(`${API}/imports`, {
    cache: "no-store",
    signal,
    query: since ? { since } : undefined,
  });
}

/** 从 Discord 拉 CCL 的消息（读 Discord、写导入表，不动排车）。服务端自带锁和 5 秒冷却；永远 200。 */
export function pullFromDiscord(
  trigger: "page" | "manual",
): Promise<DispatchPullResult> {
  return apiFetch<DispatchPullResult>(`${API}/imports/pull`, {
    method: "POST",
    body: { trigger },
  });
}

// ── Morning Relay guests（后端 relay_pull，2026-10-04 合进 main）────────────────

export interface RelayGuest {
  id: number;
  order_number: string;
  name: string;
  pax: number | null;
  pickup_time: string;
  pickup_location: string;
  /** 酒店在 pickup_locations 里的 id（后端 2026-10-19）；认不出是哪家酒店 = null。旧后端没有这个字段。 */
  location_id?: number | null;
  /** 官方酒店名；location_id 为 null 时是 ""。 */
  hotel?: string;
  tour: string;
  /** 这一天已经发过早班短信（send_log 有成功记录）。 */
  sent: boolean;
  /** 最近一次发出去的时间（ISO）；没发过 = null（后端 G61）。 */
  sent_at?: string | null;
  /** 最近一次谁发的；没发过 = ""。 */
  sent_by?: string;
  /** 司机在酒店标的：no_show / 空。 */
  relay_status: string;
  /** 发过之后又改了的地方（接客时间、酒店；G234 题 5 起后端不再算只换车）；不会自动重发。 */
  changed: string[];
  /** G234：发过之后在 Dispatch 换了司机，链接已改跟新司机；没换过 = null（旧后端没有这个键）。 */
  driver_followed?: DriverFollowed | null;
  // ── Relay list 打印单（task/relay-print，后端 fc；旧后端没有这几个键，打印单上对应的格子空着）──
  /** 客人电话。 */
  phone?: string;
  /** 这位客人的团（manifests.id）。 */
  manifest_id?: number | null;
  /** Tour 列的简称：有节 = 节简称 → 节名；没节 = 团简称 → 团名（纸本的 GC South / LOWER / X）。 */
  product_short?: string;
  /** 只在设了简称时才有值（没设 = ""，不回落）：给司机页 / 导游页订单号旁用，Relay list 不用（用 product_short）。 */
  short_tag?: string;
  /** 酒店简称（同 Bus Manifest 的 hotel_short）；没有就用 hotel / pickup_location。 */
  hotel_short?: string;
  /** 这位客人要上的大巴（Dispatch 排车）；没分到车 = null。 */
  bus?: RelayBus | null;
}

/** 当天一辆大巴（Bus Tour 排车）：Relay list 底部色条、总表图例用。 */
export interface RelayBus {
  /**
   * 排车页那一行（dispatch_assignment.id，同 Bus Manifest 一页一台车）。后端 5dde636d 起带；
   * 两台都没字母的车只能靠它分开。旧后端没有 ⇒ 按 团|字母|车号 去重。
   */
  id?: number;
  /** 这个团当天分车时的字母（A / B…）；只有一台车 = null。 */
  label: string | null;
  tour: string;
  /** 团简称（Bus Manifest setup 设的，没设 = ""）。 */
  tour_short?: string;
  /** 这辆车上客人的节（Lower & Upper），name = 节名、short = 节简称、color = 节色（同 Bus Manifest）。 */
  sections?: { name: string; short: string; color: string }[];
  driver: string | null;
  guide: string | null;
  van: string | null;
  /** 团色（manifest_color，同 Bus Manifest 抬头）。置顶 73 后端起是最终色（staff 设的 → 纸本 → 团色）。 */
  color: string | null;
  /** 置顶 73：这辆大巴所在团 / 字母设的纸张方向（同时是 relay 车的那张单用它）；没有 = portrait。 */
  orientation?: "portrait" | "landscape";
  /** 置顶 73：这辆大巴是哪个团（Relay list 设置弹窗对「Also a relay car today」用）；旧后端没有 ⇒ 按团名对。 */
  manifest_id?: number;
}

/** 整车不发的 relay 车（缺司机 / 没排接客站点）：`orders` 是这一轮被挡下的订单号，没客人的坏车是 []。 */
export interface RelayBlockedCar {
  /** 没排车的团的占位块（tour_car 轮，2026-11-12 TI）是 null。 */
  car_id: number | null;
  car: string;
  problems: string[];
  orders: string[];
  /** G129：这一次被 `send_anyway` 覆盖、照发的订单号（`orders` 现在只含仍然被挡的）；预览接口永远是 []。 */
  overridden_orders?: string[];
  /** G368：缺什么（driver / bus_no / guide）；没站点的 relay 车没有代码。旧后端不带。 */
  missing?: IncompleteMissing[];
}

/**
 * G443（Annie 12-11「动手」，preview D7271ZKiKLiSQJradNe6K7 v4）：relay-pull 顶层 day_buses = 当天全部大巴
 * （排车页的大巴行，不含 Farm out）。后端仍会给；车单不再显示（Annie 2026-12-28「把relay list里不在这个relay子页的Bus情况拿掉」）。
 */
export interface RelayDayBus {
  manifest_id: number;
  label: string | null;
  tour: string;
  tour_short?: string;
  driver: string | null;
  guide: string | null;
  van: string | null;
  color: string | null;
  orientation?: "portrait" | "landscape";
}

export interface RelayPull {
  run_date: string;
  /** G443：当天全部大巴（见 RelayDayBus）；页面不用。 */
  day_buses?: RelayDayBus[];

  /**
   * G491：Hoover Dam 自动发的状态（员工读不到 Settings › Auto Send，后端放在这里）。null = 读不到，没有这个键 = 旧后端。
   */
  hoover_auto?: {
    enabled: boolean;
    /** "HH:MM" 洛杉矶时间。 */
    time: string;
    manifest_id?: number | null;
    send_guests?: boolean;
    send_drivers?: boolean;
    send_guides?: boolean;
  } | null;

  round_labels: Record<string, { name: string; when: string }>;
  rounds: Record<
    string,
    {
      car: {
        /** G491：这台车是 Hoover Dam 的（按团设的轮次判，跟自动发开关无关）；TI 上车的别的团是 false。旧后端没有。 */
        hoover?: boolean;
        /** tour_car 轮里没排车的团给的占位块是 null（后端 2026-11-12 TI，问题写 No bus assigned to this tour）。 */
        id: number | null;
        /** 这一块是哪个团（tour_car 轮；占位块靠它区分）。 */
        manifest_id?: number | null;
        van: string | null;
        driver: string | null;
        /** Relay 助理名字（后端 migrate_v206）：勾了且填了人才有；没有 = null。旧后端没有这个键。 */
        assistant?: string | null;
        /**
         * 这台车有没有实时定位（Vehicles 里有 Samsara 链接；后端 2026-11-03 fc880e40）。false 只标「No tracking」、
         * 不挡发送；没配车号的车后端也给 false（页面只在有车号时标）。旧后端没有 ⇒ 当 true。
         */
        has_tracking?: boolean;
        /** 这台车不能发的原因（英文整句）；空 / 没有 = 可以发。 */
        problems?: string[];
        /** tour_car 轮（Tour bus pick up）：这台车是哪个团的（后端待补 B2；没有就从客人的 Tour 取）。 */
        tour_name?: string | null;
        /** tour_car 轮：这台车在团里的字母（A / B…，同 Assign 的 Bus A；后端待补 B2）。 */
        bus_label?: string | null;
        /** 这台车排车页的站序（pickup_locations.id，按 sort_order）。Relay list 照它排。 */
        location_ids?: number[];
        /** 这台车（按 vehicle）当天也是哪几辆大巴：0 个 = 普通 relay 车；1 个 = 抬头写这辆大巴；2 个以上 = 排错了，都列出来。 */
        tour_buses?: Omit<RelayBus, "sections">[];
        /** 只给 Relay list 看的提示（例如「This van is on 2 tour buses today.」）；不挡发送（挡发送的是 problems）。 */
        print_warnings?: string[];
        /** 这台车在 Relay 单上的颜色（后端，照纸本：每轮从 Relay 1 编号；也是大巴的车用团色、不占号）。没带 = 用前端色盘。 */
        relay_color?: string | null;
        /** 置顶 73：这张车单的纸张方向（后端按 Relay N / 团 / 字母的设置算好）；没有 = portrait。 */
        orientation?: "portrait" | "landscape";
        /**
         * 置顶 92 Q5（后端 07 c71452ca）：这张车单当天字号的 sheet（"car:<轮>:<车号>"）；没车号 = null（不能调）。
         * 旧后端 / tour_car 轮没有这几个键。
         */
        text_size_sheet?: string | null;
        text_size?: ManifestTextSize;
        text_size_history?: ManifestTextSizeChange[];
      };
      guests: RelayGuest[];
    }[]
  >;
  /** 置顶 92 Q5：两轮总表当天字号（sheet = "summary:<轮>"）；旧后端没有这个键 = 不出 Aa 键。 */
  summary_text_size?: Record<
    string,
    {
      sheet: string;
      text_size: ManifestTextSize;
      history: ManifestTextSizeChange[];
    }
  >;
  need_a_look: (RelayGuest & {
    reason: string;
    /**
     * 置顶 94（后端 307d6895）：这位客人的团在 Bus Manifest setup 设的轮次——"relay" / "relay_2"；
     * Hoover 这类 tour_car 团是 "tour_car"。旧后端没有这个键。
     */
    round?: string | null;
  })[];
  /** 置顶 73：RELAY SPLITS 总表的纸张方向；没有 = portrait。 */
  summary_orientation?: "portrait" | "landscape";
  /** 在团车出发点（Tour bus departure）上车、不进 relay 的单数。 */
  departure: number;
  /** 查发送状态之前的服务器时间：勾 Send anyway 时原样带回发送键（preview_at）。 */
  checked_at?: string;
}

/** need_a_look 里「这一轮没有 relay 车停这家酒店」那条的原话（后端 relay_pull.REASON_NO_CAR）。 */
export const RELAY_REASON_NO_CAR =
  "No relay car stops at this hotel in this round";

/** 当天两轮 + Need a look（只读：按已保存的排车和当天上传的 manifest 算，不写库、不发东西）。 */
export function fetchRelayPull(date: string): Promise<RelayPull> {
  return apiFetch<RelayPull>(`${API}/relay-pull`, {
    cache: "no-store",
    query: { date },
  });
}

// ── Relay preview（Annie 2026-12-04「动手」；后端 a2 e13d7736 GET /api/dispatch/relay-preview）──────────

/**
 * 一家酒店：这一轮在这里上车的客人（后端按最早接客时间排好酒店，酒店里按时间、再按名字）。
 * 客人 = 这一轮 relay 车上的 + 这家酒店这一轮还没 relay 车停的（后端 relay_preview.py）。
 */
export interface RelayPreviewHotel {
  location_id: number | null;
  hotel: string;
  hotel_short: string;
  first_pickup: string;
  pax: number;
  /** 同 relay-pull 的客人行。 */
  guests: RelayGuest[];
}

/** 一轮（relay / relay_2）：不写司机、不写车号，抬头灰色（color）。 */
export interface RelayPreviewRound {
  round: string;
  name: string;
  when: string;
  color: string;
  guest_count: number;
  pax: number;
  hotels: RelayPreviewHotel[];
  /** 底部色条：团简称 + 字母、团色、人数（不写司机 / 车号）。 */
  bus_bars: { text: string; color: string | null; pax: number }[];
  /** 这一轮接客时间读不出 / 酒店配不上的客人：单独列，不进 hotels（没 relay 车停的酒店的客人在 hotels 里）。 */
  need_a_look: (RelayGuest & { reason: string; round?: string | null })[];
}

export interface RelayPreview {
  run_date: string;
  checked_at?: string;
  /** 永远两轮，顺序 relay、relay_2。 */
  rounds: RelayPreviewRound[];
}

/** Relay preview（只读：Main manifest → relay-pull 的客人按酒店排好；不写库、不发东西）。 */
export function fetchRelayPreview(date: string): Promise<RelayPreview> {
  return apiFetch<RelayPreview>(`${API}/relay-preview`, {
    cache: "no-store",
    query: { date },
  });
}

/**
 * Relay list 下载 Excel（置顶 92 Q8 A：一张单一个工作表，颜色 / 字号 / 纸张 / 方向照页面；后端 07 生成）。
 * 带 car（页面 &car=）只出那一台车那张。
 * 不是 JSON，所以不走 apiFetch：出错照样抛 ApiError（401 跳登录、4xx 写原话）。
 */
export async function downloadRelayListExcel(
  date: string,
  car: number | null = null,
): Promise<{ blob: Blob; filename: string }> {
  const q = new URLSearchParams({ date });
  if (car !== null) q.set("car", String(car));
  const res = await fetch(`${API}/relay-list/excel?${q}`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) throw await ApiError.fromResponse(res);
  const disposition = res.headers.get("content-disposition") ?? "";
  const filename =
    /filename="?([^";]+)"?/.exec(disposition)?.[1] ??
    `relay-list-${date}${car !== null ? `-car-${car}` : ""}.xlsx`;
  return { blob: await res.blob(), filename };
}

/** 发某一轮之前：这次会发几位、已经发过几位（服务端重算，只读）。 */
export function fetchRelaySendPreview(
  date: string,
  round: string,
  /** 131：tour_car 轮按团发，只看这个团（manifest_id）。relay / relay_2 不能带（后端 400）。 */
  tour?: number | null,
): Promise<{
  to_send: number;
  already_sent: number;
  already_sent_orders?: string[];
  checked_at?: string;
  /** 被挡下的车（`to_send` 不含它们的客人）；没有 = 空数组 / 老后端没这个字段。 */
  blocked_cars?: RelayBlockedCar[];
}> {
  return apiFetch(`${API}/relay-send/preview`, {
    cache: "no-store",
    query: { date, round, ...(typeof tour === "number" ? { tour } : {}) },
  });
}

/**
 * Dispatch 发客人的早班接客提醒一律短信 + 邮件（Annie：「我设置的是 sms 和 email 都要用」，置顶 101 选 A）。
 * ⚠️ 后端 relay_pull 没带 send_type 时当 "sms"，所以每次都要明确带上。
 */
export const RELAY_SEND_TYPE = "combined" as const;

/**
 * ⚠️ 真实发送：给这一轮还没发过的客人发早班接客提醒（短信 + 邮件，同 Morning Pickup 发送页的消息）。
 * 服务端自己重算名单、跳过发过的；同一轮同时只能一个人发（409）；只能发今天 / 明天（或全是测试单的测试日）。
 * G61：`order_numbers` 只发勾的这几单；发过的要再发放进 `send_anyway`，`preview_at` 带 relay-pull 的 checked_at。
 */
export function sendRelayRound(
  date: string,
  round: string,
  pick?: {
    order_numbers: string[];
    send_anyway?: string[];
    preview_at?: string;
    /** 131：tour_car 轮按团发（manifest_id），只发这个团的客人。relay / relay_2 不能带（后端 400）。 */
    tour?: number;
    /** 135：日子不是洛杉矶今天时带（staff 在 This is not today 框点了 Yes），见 lib/other-day.ts。 */
    confirm_date?: string;
  },
): Promise<{
  round: string;
  /** 131：后端原样回这次发的团。 */
  tour?: number | null;
  sent: number;
  failed: number;
  /** 以前发过、这次跳过的个数（不在 results 里）。 */
  already_sent: number;
  already_sent_orders?: string[];
  /** 发过、这次因 Send anyway 重发的。 */
  resent?: string[];
  /** 勾了但已不在这一轮名单上（没发）。 */
  not_on_round?: string[];
  checked_at?: string;
  /** 缺司机 / 没排接客站点的车整车不发（后端 G108）；这些车上的客人不进上面任何一项，HTTP 仍是 200。 */
  blocked_cars?: RelayBlockedCar[];
  /** G129：真的发出去了的、带着车问题（被 `send_anyway` 覆盖）的订单号。 */
  overridden_orders?: string[];
  /** 这次逐位的结果，和 Morning Pickup 发送页同一个形状（后端同一个 `send_morning_row()`）。 */
  results: MorningSendResult[];
}> {
  return apiFetch(`${API}/relay-send`, {
    method: "POST",
    body: { date, round, send_type: RELAY_SEND_TYPE, ...pick },
    cache: "no-store",
  });
}

/**
 * 司机 / 导游通知 send 的返回。no_contact（置顶 109 Q6，后端 W4；旧后端没有）：这次勾了、HR 里有这个人但没号码的，
 * why = "No number" / "No email" / "No number or email"。不算失败，页面灰字列出。
 */
export interface NoticeSendResult {
  sent: string[];
  failed: { name: string; error: string }[];
  no_contact?: { name: string; why: string }[];
  /** G368：这次勾了、但在缺司机 / Bus # / 导游的车上，没发的人（后端原话 why）。旧后端没有。 */
  blocked?: BlockedPerson[];
  /** G491（带 tour + preview_at）：打开确认框之后已经有人 / 自动发过，这次跳过的。 */
  already_sent?: {
    key: string;
    name: string;
    sent_at?: string;
    sent_by?: string;
  }[];
  /** G491（guide-notice 带 tour）：司机兼导游，只发司机那条，这里不发。 */
  driver_guide?: { key: string; name: string }[];
}

/** 手打的名字发不了：写缺什么、去哪里补（加进名单后，今天及以后手打的同名会自动连上）。 */
export const WHY_TYPED =
  "No mobile number. On Assign, add their name and number in Drivers & guides.";

/** 手打的 Morning Relay 助理不会自动连上（后端只连司机、导游两格），还要回那台车重选。 */
export const WHY_TYPED_ASSISTANT = WHY_TYPED.replace(
  /\.$/,
  ", then pick them as the assistant and Save.",
);

/** 名单里「Typed in by hand, not in HR」换成上面那句（Annie 2027-01-01 不要再出现那句）。 */
function plainTyped<N extends DriverNotice | GuideNotice>(n: N): N {
  if (!n.people?.some((p) => /^Typed in by hand/i.test(p.why))) return n;
  return {
    ...n,
    people: n.people.map((p) =>
      /^Typed in by hand/i.test(p.why)
        ? {
            ...p,
            why: p.cars.some((c) => "role" in c && c.role === "relay_assistant")
              ? WHY_TYPED_ASSISTANT
              : WHY_TYPED,
          }
        : p,
    ),
  } as N;
}

/** G491：tour = 只发这个团（manifest_id）那一份；preview_at = 名单的 checked_at 原样带回，在那之后发过的人跳过。 */
export interface NoticeTour {
  tour?: number;
  preview_at?: string;
}

/** 打开确认框之后已经发过、这次跳过的人那一句（灰字，G491）；没有 = null。 */
export function alreadySentLine(res: NoticeSendResult): string | null {
  const list = res.already_sent ?? [];
  if (!list.length) return null;
  return `Skipped, already sent: ${list.map((p) => p.name).join(", ")}.`;
}

/** 没联系方式的人那一句（灰字）；没有 = null。 */
export function noContactLine(res: NoticeSendResult): string | null {
  const list = res.no_contact ?? [];
  if (!list.length) return null;
  return `No contact: ${list.map((p) => `${p.name} (${p.why})`).join(", ")}.`;
}

export interface DriverNotice {
  run_date: string;
  /**
   * 司机页开没开（G215，开关 driver_page 设成 staff 才算开）。false：Send texts now 不能点，旁边灰字写 page_off_text，
   * 后端也拒发（400）。没带这个字段（旧后端）= 照旧能发。
   */
  page_open?: boolean;
  /** 开关关着时 Send 键旁边那句，后端原文。 */
  page_off_text?: string;
  /** 发给司机的那句短信（只有链接）。 */
  text: string;
  /** 读名单那一刻的服务器时间（G491；旧后端没有），发送时原样带回 preview_at。 */
  checked_at?: string;
  last_sent: { at: string; by: string; label: string } | null;
  /** CCL 去掉、还没处理的车（后端 32）：有 ⇒ Send texts now 灰掉、出红框，后端 send 回 400 CCL_REMOVED。旧后端不带。 */
  ccl_removed?: CclRemovedCar[];
  /** G368：缺司机 / Bus # / 导游的车：有 ⇒ 出红框列车；车上的人 people[].can_send = false（why 写原因），别人照发。旧后端不带。 */
  incomplete?: IncompleteCar[];
  people: {
    /** 这一行的稳定 id（`hr:<id>` 或 `typed:<名字>`）：挑着发给谁靠它，不靠数组下标（后端 2026-10-10 `8cdacda`）。 */
    key: string;
    name: string;
    phone: string;
    can_send: boolean;
    /** 发不了的原因（没手机号、HR 没连登录账号等；G368 车不齐：Vehicle not complete: …）。 */
    why: string;
    /** G368：这个人在哪几台不齐的车上（没有 = []；旧后端不带）。 */
    blocked_vehicles?: IncompleteCar[];
    /**
     * G266（后端 60963f35，Annie「G266 Dispatch同意推荐，动手」）：这一天最近一次发成功的时间（UTC ISO），没发过 = null；
     * sent_by 发的人（没发过 = ""）；failed_at 最近一次失败、且晚于最近一次成功时才有（页面照写 Not sent，不另外显示）。
     * 没带这几个键（旧后端）= 不出 Sent 列。上线前的发送记录按名字对，同名的两个人共用一个标记（后端说明）。
     */
    sent_at?: string | null;
    sent_by?: string;
    failed_at?: string | null;
    /**
     * role（后端 migrate_v206 Relay 助理）：driver / relay_assistant；助理那条带 driver = 本车司机名。
     * 同一人当天既是司机又是助理 = 一行，cars 各一条。旧后端没有 role = driver。
     */
    cars: {
      /** 排车行 id（后端 G368 起带）：Send 页按团挡没存的改动时对行用；旧后端没有。 */
      assignment_id?: number | null;
      shift: string;
      van: string | null;
      tour: string | null;
      role?: "driver" | "relay_assistant";
      driver?: string;
      shift_code?: string;
      /** G491：这台是 Hoover Dam 的车；true 时下面三个是 Hoover 那一份自己的（跟 relay 分开记）。 */
      hoover?: boolean;
      sent_at?: string | null;
      sent_by?: string;
      failed_at?: string | null;
    }[];
  }[];
  /** Relay 助理：勾了「Needs assistant」、HR 和手打都没填人的车（shift 是段名）。只提示不拦；旧后端没有。 */
  assistant_missing?: AssistantMissing[];
}

export interface AssistantMissing {
  assignment_id: number;
  shift: string;
  van: string | null;
}

/** Send to driver 表 Runs 一格里的一台车：「relay · 2061」，助理再加「· Relay assistant (with 司机)」。 */
export function driverRunText(
  c: DriverNotice["people"][number]["cars"][number],
): string {
  const base = [c.shift, c.tour, c.van].filter(Boolean).join(" · ");
  if (c.role !== "relay_assistant") return base;
  const d = (c.driver || "").trim();
  return `${base} · Relay assistant${d ? ` (with ${d})` : ""}`;
}

/** assistant_missing 一台车一句（Send to driver 黄框）。 */
export function assistantMissingText(c: AssistantMissing): string {
  return `${c.shift} · ${c.van || "No vehicle"}: Needs assistant is ticked but no assistant is picked. No assistant will be texted for this car.`;
}

/** Send to driver 会发给谁、发什么（只读）。 */
export function fetchDriverNotice(
  date: string,
  /** G491：只看这个团（manifest_id）的车：能不能发、发过没有都按这一份算。 */
  tour?: number,
): Promise<DriverNotice> {
  return apiFetch<DriverNotice>(`${API}/driver-notice`, {
    cache: "no-store",
    query: { date, ...(tour !== undefined ? { tour } : {}) },
  }).then(plainTyped);
}

/**
 * ⚠️ 真实发送：给这一天排了车、能发的司机发短信（他们页面的链接）。同一天同时只能一个人发（409）。
 * `recipients`：勾选的司机 key，只发这些（每次都传；不传后端会发给所有能发的人）。
 */
export function sendDriverNotice(
  date: string,
  recipients: string[],
  /** 135：日子不是洛杉矶今天时带（lib/other-day.ts confirmDateField）。 */
  confirm?: { confirm_date?: string },
  /** G491：只发 Hoover 那一份；不带照旧。 */
  only?: NoticeTour,
): Promise<NoticeSendResult> {
  return apiFetch(`${API}/driver-notice/send`, {
    method: "POST",
    body: { date, recipients, ...confirm, ...only },
    cache: "no-store",
  });
}

/**
 * Send to guide（G75 后端早有；前端 Annie 2026-10-30「1. 动手」，preview https://claude.ai/artifact/4hC4p7DrrwmEhNPsSFHwNB
 * 5 处照推荐）：给当天每台 bus tour 车的导游发一条短信，里面是他自己导游页的链接。一个导游带两台车只收一条。
 * 后端 57 在改（eb 10-30 转）：短信固定段缩短、send 收可选 extra、GET 多回 extra_max / preview_text、超长 / 非法字符 400。
 */
export interface GuideNotice {
  run_date: string;
  /** 导游页开没开（开关 guide_page 设成 staff 才算开）。false：Send texts now 灰掉，旁边灰字 page_off_text，后端也拒发。 */
  page_open?: boolean;
  page_off_text?: string;
  /** 发给导游的那句短信（链接是示例）。 */
  text: string;
  /** 固定段（不含 staff 加的那句），预览整条短信用；没带 = 用 text。 */
  preview_text?: string;
  /** staff 在链接后面最多能加几个字（凑满一条短信）；没带 = 后端还不收 extra，不出输入框。 */
  extra_max?: number;
  /** 同 DriverNotice.checked_at。 */
  checked_at?: string;
  last_sent: { at: string; by: string; label: string } | null;
  /** 同 DriverNotice.ccl_removed。 */
  ccl_removed?: CclRemovedCar[];
  /** 同 DriverNotice.incomplete。 */
  incomplete?: IncompleteCar[];
  people: {
    key: string;
    name: string;
    phone: string;
    can_send: boolean;
    why: string;
    /**
     * G266（后端 60963f35，Annie「G266 Dispatch同意推荐，动手」）：这一天最近一次发成功的时间（UTC ISO），没发过 = null；
     * sent_by 发的人（没发过 = ""）；failed_at 最近一次失败、且晚于最近一次成功时才有（页面照写 Not sent，不另外显示）。
     * 没带这几个键（旧后端）= 不出 Sent 列。上线前的发送记录按名字对，同名的两个人共用一个标记（后端说明）。
     */
    sent_at?: string | null;
    sent_by?: string;
    failed_at?: string | null;
    /** assignment_id：排车行 id（后端 G368 起带，旧后端没有），Send 页按团挡没存的改动用。 */
    /** G491（带 tour）：司机兼导游，只收司机那条；这时 can_send = false。 */
    driver_guide?: boolean;
    cars: {
      assignment_id?: number | null;
      van: string | null;
      tour: string | null;
      /** 同 DriverNotice 的 cars[]。 */
      shift_code?: string;
      hoover?: boolean;
      sent_at?: string | null;
      sent_by?: string;
      failed_at?: string | null;
    }[];
  }[];
}

/** Send to guide 会发给谁、发什么（只读）。 */
export function fetchGuideNotice(
  date: string,
  /** G491：只看这个团（manifest_id）的车：能不能发、发过没有都按这一份算。 */
  tour?: number,
): Promise<GuideNotice> {
  return apiFetch<GuideNotice>(`${API}/guide-notice`, {
    cache: "no-store",
    query: { date, ...(tour !== undefined ? { tour } : {}) },
  }).then(plainTyped);
}

/**
 * ⚠️ 真实发送：给这一天排了车、能发的导游发短信。同一天同时只能一个人发（409）；导游页关着 400。
 * `extra`：staff 在链接后面加的一句（可选，空就不带）。超长 / 非法字符后端 400 英文原话。
 */
export function sendGuideNotice(
  date: string,
  recipients: string[],
  extra: string,
  /** 135：日子不是洛杉矶今天时带（lib/other-day.ts confirmDateField）。 */
  confirm?: { confirm_date?: string },
  /** G491：只发 Hoover 那一份；不带照旧。 */
  only?: NoticeTour,
): Promise<NoticeSendResult> {
  return apiFetch(`${API}/guide-notice/send`, {
    method: "POST",
    body: {
      date,
      recipients,
      ...(extra ? { extra } : {}),
      ...confirm,
      ...only,
    },
    cache: "no-store",
  });
}

/** Seat guests：每个巴士团每台车（已保存的排车）装了哪些订单。 */
export function fetchSeating(
  date: string,
  signal?: AbortSignal,
): Promise<DispatchSeating> {
  return apiFetch<DispatchSeating>(`${API}/seating`, {
    cache: "no-store",
    signal,
    query: { date },
  });
}

/**
 * 把一张订单（这几位客人）挪到某台车：busLabel = 字母（标成 staff 定的）；null = Auto（交回自动分车）。
 * 字母必须是这个团已保存的车，否则 400「Bus X is not on the saved schedule…」。
 * auto_skipped（后端 G56）：Completed 那天选 Auto 不自动分车，客人留在 Not on a bus，回 true。
 */
export function moveSeating(
  guestIds: number[],
  busLabel: string | null,
): Promise<SeatingMoveResult> {
  return apiFetch<SeatingMoveResult>(`${API}/seating/move`, {
    method: "POST",
    body: { guest_ids: guestIds, bus_label: busLabel ?? "" },
  });
}
