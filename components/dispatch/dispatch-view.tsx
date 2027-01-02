"use client";

import {
  type CSSProperties,
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  CompletedBar,
  EmptyToursToggle,
  ManifestsPanel,
  type SyncInfo,
} from "@/components/dispatch-manifest/manifests-panel";
import type { ActionResult } from "@/components/ui/action-result";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageLink } from "@/components/ui/page-link";
import { Panel } from "@/components/ui/panel";
import { describeError, isStatus } from "@/lib/api-errors";
import { isCclRemoved } from "@/lib/ccl-removed";
import {
  cclKeepSupported,
  copyDispatchDay,
  fetchDispatchDay,
  fetchDispatchPrefill,
  fetchRelayPull,
  fetchSeating,
  matchPrivateOrders,
  moveSeating,
  pullFromDiscord,
  type RelayPull,
  saveDispatchDay,
  saveDispatchSection,
  keepCclRemoved,
} from "@/lib/dispatch-api";
import {
  clearCclNotes,
  clearCclNotesOnEdit,
  clearOnVehicleChange,
  keepRowIds,
  keepsRemoved,
  keepsRemovedRed,
} from "@/lib/ccl-removed";
import {
  fetchManifest,
  isEmptyTourCard,
  syncManifests,
} from "@/lib/dispatch-manifest-api";
import {
  type DriverFollowResult,
  followSkippedText,
  followUpdatedText,
  hasFollowNews,
} from "@/lib/driver-follow";
import { fetchCurrentUserFresh } from "@/lib/auth-api";
import { isYmd, laToday, loginDefaultDate, shiftYmd } from "@/lib/la-date";
import { resolveTourColor } from "@/lib/tour-colors";
import { usePageVisibility } from "@/lib/page-visibility";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import {
  fetchRoster,
  type Roster,
  type RosterPerson,
} from "@/lib/dispatch-roster-api";
import { ActionLogPanel } from "@/components/action-log/action-log-panel";
import { fetchActionLog } from "@/lib/action-log";
import { byTick } from "@/lib/permissions";
import { usePermissions } from "@/lib/staff-permissions";
import { replaceUrl, useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import { ViewOnly } from "@/components/ui/view-only";
import type {
  DispatchClosure,
  DispatchDay,
  DispatchPrefill,
  DispatchRow,
  DispatchSeating,
  GuestListsDone,
  SeatingOrder,
} from "@/types";

import { CclBanner } from "./ccl-banner";
import { CclKeepContext } from "./ccl-keep";
import { FarmOutBlock } from "./farm-out-block";
import { FarmOutGuests, productState, whenText } from "./farm-out-guests";
import { FarmOutNoticeDialog } from "./farm-out-notice-dialog";
import { RosterDialog } from "./roster-dialog";
import { usePartners } from "./use-farm-out";
import {
  hasDriver,
  analyze,
  applyDispatchMeta,
  cloneRow,
  cloneRows,
  countChanges,
  fieldShown,
  needsShuttlePickup,
  type RailIssue,
  type RelayNoCar,
  type ShuttleByBus,
  fmtLong,
  fmtShort,
  isBlankRow,
  isRelay,
  makeLookup,
  META,
  rowKey,
  secOf,
  unitOf,
  applyPickupSuggest,
} from "./config";
import {
  ADDVAN,
  ADDVAN_DARK,
  BANNER,
  BTN_DISCORD,
  BTN_GHOST,
  DNAV,
  DPICK,
  ERRBAR,
  HOWTO,
  HOWTO_OL,
  HOWTO_SUMMARY,
  MUTED,
  TM_BTN,
  ADDVAN_ADD,
} from "./legacy-styles";
import { reletteredText, settleBusLetters } from "./bus-letters";
import { BusIcon } from "./icons";
import { Rail, useCheckOpen } from "./rail";
import { RelayPanel } from "./relay-panel";
import type { AutoGo } from "./hoover-auto";
import { GoCarContext, HooverCardNote } from "./hoover-crew-rows";
import { SendUnsavedDialog } from "./send-unsaved-dialog";
import { unsavedUnits } from "./send-holds";
import {
  type RowError,
  type UnsavedVehicle,
  firstToFix,
  fullName,
  nextAfter,
  notSavedCount,
  notSavedNames,
  rowErrorOf,
  unsavedVehicles,
} from "./unsaved-vehicles";
import {
  UnsavedCarsContext,
  RemovedNote,
  UnsavedVehicleLinks,
  VehicleNote,
} from "./unsaved-vehicles-ui";
import { useRelayListOpener } from "./relay-list-open";
import {
  isAutoWindow,
  notNeededRows,
  openWindows,
  type TourNeed,
  withoutAutoWindows,
} from "./bus-windows";
import { UnitError, UnitStatus } from "./unit-save";
import {
  ArrangeBoard,
  plural,
  seatNotes,
  type SeatDayState,
  type SeatMove,
  SingleBusGuests,
  TourSeatingNotes,
} from "./seating";
import {
  relayFillByIdx,
  relayGuestCounts,
  relayHotelCounts,
  relayNoCarByRound,
  relayRoundHotelPax,
  relaySeatShortByIdx,
  relaySeatShortIssues,
  seatShortByIdx,
  seatShortIssues,
  type SeatShort,
} from "./seat-short";
import { StepBox, useStepInfoHide } from "./step-box";
import { PhoneMore, usePhoneInfo } from "@/components/ui/phone";
import { lockedByText, useEditLock } from "./use-edit-lock";
import { TakeOverDialog } from "@/components/ui/take-over-dialog";
import {
  fetchDispatchLockStatus,
  takeOverDispatchLock,
  type EditLockHolder,
} from "@/lib/edit-lock-takeover";
import { OpenWindowLink, useOpenTodayWindow } from "./open-window-setting";
import { PickupMoveBox } from "./pickup-move";
import { fmtHhmm, type OpenTodayWindow } from "@/lib/dispatch-open-today-api";
import { PrivateOrderCards } from "./private-orders";
import { RelayRow, VanBlock } from "./vehicle-row";

const RING = ["#0ea5e9", "#6366f1", "#a855f7", "#14b8a6"];

type Banner = "none" | "prefill" | "revision";

type Pending = { kind: "leave"; to: string } | { kind: "copy" } | null;

/**
 * 页面多久没有活动才自动存（Annie 2026-10-15 去掉整天的 Save 键、改动自动保存；2026-10-18 改成每个单元自己的 Save 键，
 * 自动保存退成后备、60 秒；2026-10-29「把每个小项的自动保存转成正常的一个小section的手动保存……除非是超过10分钟页面没有活动，
 * 那才需要自动保存一下」）。没有活动 = 这个页面没有键盘、鼠标、触摸操作；切到别的标签页也算没有活动，计时照走。
 */
const AUTOSAVE_MS = 10 * 60 * 1000;
/** Pull from Discord 后那句「Last pull from Discord: 时间.」的开头（置顶 115 P2 手机上认它收进 ⋯）。 */
const LAST_PULL = "Last pull from Discord:";

/** 算「有活动」的事件（键盘、鼠标、点击、滚动、触摸；Annie 2026-10-29「没有在本页面有任何动作……或者完全没动鼠标」）。 */
const ACTIVITY_EVENTS = [
  "keydown",
  "mousedown",
  "mousemove",
  "wheel",
  "scroll",
  "touchstart",
] as const;

/** headless 检查（checks/headless/da-test.js）可以设 window.__dispatchAutosaveMs 改等待时间；staff 一律 10 分钟。 */
function autosaveDelay(): number {
  const v = (window as { __dispatchAutosaveMs?: unknown }).__dispatchAutosaveMs;
  return typeof v === "number" && v >= 0 ? v : AUTOSAVE_MS;
}

/** 一个单元里要存的车（不含补开的空车）。 */
function unitRowsOf(list: DispatchRow[], unit: string): DispatchRow[] {
  return withoutAutoWindows(list).filter((r) => unitOf(r) === unit);
}

/** 这个单元和已存的不一样（按行内容配对，同「N unsaved changes」）。 */
function unitDirty(
  base: DispatchRow[],
  list: DispatchRow[],
  unit: string,
): boolean {
  return (
    countChanges(
      base.filter((r) => unitOf(r) === unit),
      unitRowsOf(list, unit),
    ) > 0
  );
}

function omitKey<T>(o: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = o;
  void _gone;
  return rest;
}

const SAVED_AT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  hour: "numeric",
  minute: "2-digit",
});
/** 「All changes saved · 9:42 PM」的时间（洛杉矶）。 */
function savedTime(): string {
  return SAVED_AT.format(new Date()).replace(/\s/g, " ");
}

/** 一个通知（存完的结果、复制丢了几台车、邮件没发出去）。不像旧页面用 alert，也不会 3 秒就消失。 */
type Notice = { tone: "ok" | "warn"; text: string } | null;

/** 浅色提示条上的白键（Check again / Reload，不是提交，所以不用蓝色）。 */
const LOCK_BTN =
  "h-[30px] cursor-pointer rounded-[8px] border border-black/20 bg-white px-3 text-[12.5px] font-semibold whitespace-nowrap text-[#1a1a1a] hover:bg-[#f5f5f4] disabled:cursor-not-allowed disabled:opacity-50";

/**
 * Annie 2026-10-07 定：Assign = 分配车、司机、酒店（Step 1 Guest lists、Step 2 Buses & drivers）；
 * Send = 发给司机（手机版 manifest 的链接）+ 原来的早班发送（Morning Relay 按轮发）。
 * 中间的检查点：Send 读的是存好的排车，有没存的改动时只关涉及那个团 / 那一轮的发送键（2026-12-22 方案 A，send-holds.ts）。地址带 ?tab=send。
 */
type Tab = "assign" | "send";
// 步骤条（Annie 2026-10-11 选的方案 B：原来的小标签找不到；步骤条一看就是功能，跟下面的巴士分开）：
// ① Assign › ② Send，当前那块琥珀色框 + 底线；不用蓝色（蓝色只给提交键）。
// Annie 2026-10-15：去掉 FIRST / THEN 那一行，改成圈数字放在名字前，每块只留两行。
const TABS: readonly [Tab, string, string, string][] = [
  [
    "assign",
    "①",
    "Assign",
    "Guest lists · buses, drivers, hotels · arrange seats",
  ],
  ["send", "②", "Send", "Driver texts · morning pickup texts"],
];

export function DispatchView() {
  // 手机上页头那句黄字收进日期后的「i」（Annie 2026-11-01 手机版规则）。
  const headInfo = usePhoneInfo("About this page");
  const [day, setDay] = useState<DispatchDay | null>(null);
  const [rows, setRows] = useState<DispatchRow[]>([]);
  const [base, setBase] = useState<DispatchRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  /** G234 题 7 A：这次存（整天 / 单元 / 复制）改了几位已发过客人的链接、哪几台车没改成。下一次存、换天时换掉。 */
  const [follow, setFollow] = useState<DriverFollowResult | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  /**
   * staff 动过手、还没存（自动保存只存 staff 改的；打开时 CCL 预填、按人数补开的车不自动存——
   * 只是看一眼不会把这一天存掉、占住。它们在 staff 改了任何地方或点 Completed 时一起存）。
   */
  const [userEdited, setUserEdited] = useState(false);
  /**
   * staff 自己动过手（不算页面打开后自动改的：按人数给车补字母 / 补开空车、私人团自动配订单）。
   * CCL 预填 / 改版只在「staff 动过手、还没存」时才不碰——自动改的也算进去的话，CCL 晚一点到，
   * 改版卡和步骤框下面的通知就都不出来（Annie 2026-11-02「怎么不见了」）。
   */
  const staffEditedRef = useRef(false);
  /** 上一次自动保存存不上时的行（同样的行不再重试，staff 再改才试）。 */
  const lastFailRef = useRef<string | null>(null);
  /** 按单元保存：正在存的单元（只锁它）/ 每个单元挡下来的原因（原文）/ 自动保存存不上的那份行（不重试）。 */
  const [unitBusy, setUnitBusy] = useState<Record<string, boolean>>({});
  const anyUnitBusy = Object.keys(unitBusy).length > 0;
  /** 进 Send 时要不要弹「没存的车」（见 goTo 上面那一段）。 */
  const [sendAsk, setSendAsk] = useState<"wait" | "show" | null>(null);
  const [unitError, setUnitError] = useState<Record<string, string>>({});
  /**
   * 存不上的那台车（Annie 2026-12-22「动手」）：后端 400 的「Row N:」按当次送去的车单对成那台车（id / 第几台新车），
   * 车卡上出红框、黄条上那台车写 could not be saved。对不上（没有 Row N）就没有这一项，只在团标题下（unitError）。
   */
  const [rowErrors, setRowErrors] = useState<Record<string, RowError>>({});
  /** 这次打开这一天以来存好过的单元（✓ Saved / Auto-saved 3:42 PM 一直留到再改，preview Q3）。换天清掉。 */
  const [unitSaved, setUnitSaved] = useState<
    Record<string, { auto: boolean; at: string }>
  >({});
  const unitBusyRef = useRef<Set<string>>(new Set());
  const unitFailRef = useRef<Record<string, string>>({});
  const [prefill, setPrefill] = useState<DispatchPrefill | null>(null);
  const [banner, setBanner] = useState<Banner>("none");
  const [cclImportId, setCclImportId] = useState<number | null>(null);
  /**
   * 12-11 Annie「我点击了apply，但是没有地方可以存，然后刷新又恢复原样了」：改版 Apply 完页面上什么都没变
   * （只有不列、不计数的 not_in_ccl），没有 Save 可按，这份 CCL 就一直是 pending、刷新又出来。
   * 这时 Apply 直接整天存一次（带 ccl_import_id，后端标 applied），排车本身一点不变。
   */
  const [cclAckPending, setCclAckPending] = useState(false);
  // 红卡的 Keep 键：后端有这个接口才出（GET 回 405 = 有；旧后端 404 = 没有，不出键）。
  const [canKeep, setCanKeep] = useState(false);
  useEffect(() => {
    let live = true;
    void cclKeepSupported().then((ok) => {
      if (live) setCanKeep(ok);
    });
    return () => {
      live = false;
    };
  }, []);
  const [pullMsg, setPullMsg] = useState("");
  // 打开页面后台拉一次、没出错时只写这一句（置顶 115 P2：手机上收进 ⋯）。
  const pullMsgLastOnly = pullMsg.startsWith(LAST_PULL);
  const [pulling, setPulling] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [manifestVersion, setManifestVersion] = useState(0);
  /** 最近一次 Step 1 名单同步的结果（G35）。 */
  const [syncInfo, setSyncInfo] = useState<SyncInfo | null>(null);
  /**
   * 提速（Annie 2026-11-05「动手」，后端主窗口转）：名单同步放后台跑，跑完名单真的变了就加一，
   * 只让 Step 1 卡片 / 待处理、Seat guests 重读；不碰排车行（没存的改动不丢），也不重建 Relay 面板。
   */
  const [syncTick, setSyncTick] = useState(0);
  /** Seat guests（每台车下面的客人）：读的是已保存的排车 + Step 1 的名单。 */
  const [seating, setSeating] = useState<DispatchSeating | null>(null);
  const [seatVersion, setSeatVersion] = useState(0);
  /** 这一天点没点过 Completed、之后新进来的单（G56，Step 1 读到后报上来）：车下面的名单据此关掉 Auto、标新单。 */
  const [seatDay, setSeatDay] = useState<
    (SeatDayState & { date: string }) | null
  >(null);
  const [seatMoving, setSeatMoving] = useState(false);
  /** 按人数开车窗（G29 第 3 条）：团 id → 要几台车，来自 Step 1 的卡片（只放传过名单的团）。换天清掉。 */
  const [need, setNeed] = useState<Record<number, TourNeed>>({});
  /** 加 1 = 重新看一遍要不要补开（CCL 预填完、Discard 以后：行整个换掉了）。 */
  const [openTick, setOpenTick] = useState(0);
  /** Step 1 卡片点 Seat guests：哪个团的车下面名单要展开（n 每点一次加 1）。 */
  const [seatOpen, setSeatOpen] = useState<{ mid: number; n: number } | null>(
    null,
  );
  /** 挪车出错：哪个团、什么原因（写在那个团的车下面）。 */
  const [seatError, setSeatError] = useState<{
    mid: number;
    text: string;
  } | null>(null);
  // Farm out 有开关（farm_out_dispatch，默认只 Super Admin；Annie 2026-10-25「虽然上线了但是功能还在讨论中」
  // 「Farm out都还没有开始，你就加吧」；2026-10-26「还没有做好……就仅 super admin 可见」）：看不到时和没有 Farm out
  // 功能一样——不出 Farm out 键、不出 Send farm out notice，已转出去的车也只画成普通车（座位板、人数、车行都不标
  // Farm out）。只改画法：行数据原样保存，farm_out 等字段不动。
  // partner 只看（Annie 2026-10-27「合作方只能看…不能改或者选任何功能」，勾了 dispatch.edit 也一样，partnerLacks 对非 .view 永远 true）：
  // 不占编辑、不存、不拉 Discord、不按 CCL 预填、不补开空车、不配 Private 订单、不挪座位，只画存好的排车。
  // ② Send partner 一律不出（Annie「发送只能是我们内部员工发送」）。
  // Farm out 对 partner 关（Annie 2026-10-27「关」）：键、车下的名单、Farm out 车都不出，也不读合作公司名单（后端名单只给员工）。
  const perms = usePermissions();
  // 员工也按勾（Annie 2026-10-30 置顶 10c「全部按照勾选」「动手」）：总开关对他开着时，没勾 dispatch.edit 就是只看、
  // 没勾 dispatch.send 就没有 Send 标签；关着照旧全给（legacy）。Super Admin 全给。partner 照旧只看、不发。
  const isSuperAdmin = usePageVisibility().isSuperAdmin;
  /** 147 第二部分：Open 班进 Dispatch 是 today 的时间段（只 Super Admin 读得到；读不到 = null，不出链接）。 */
  const openWin = useOpenTodayWindow(isSuperAdmin);
  const tick = (code: string) =>
    byTick(perms, code, { superAdmin: isSuperAdmin });
  const viewOnly =
    perms.partnerLacks("dispatch.edit") || !tick("dispatch.edit");
  const canSend = !perms.partnerLacks("dispatch.send") && tick("dispatch.send");
  const viewOnlyRef = useRef(viewOnly);
  viewOnlyRef.current = viewOnly;
  const farmOutVisible =
    usePageVisibility().visible("farm_out_dispatch") &&
    !viewOnly &&
    !perms.isPartner;
  /** Farm out（G40）：合作公司名单（后端没上线 / 读不到 = 没有，页面和以前一样）。只看时、partner 不读。 */
  const partners = usePartners(!viewOnly && !perms.isPartner);
  // G192 司机 / 导游名单（Annie 2026-10-26 preview 全 A）：开关 dispatch_roster 对我开着才读；读不到（后端没上线 404、
  // 没勾 403、出错）就当没有，不出键、不报错。partner 也能用（只看 Dispatch 时这个键单独出现），Add 看 dispatch.edit 的勾。
  const rosterVisible = usePageVisibility().visible("dispatch_roster");
  const canAddRoster = perms.can("dispatch.edit") && !viewOnly;
  const [roster, setRoster] = useState<Roster | null>(null);
  const [rosterOpen, setRosterOpen] = useState(false);
  /** 发 Farm out 通知的弹窗：哪个团、哪些订单。 */
  const [farmNotice, setFarmNotice] = useState<{
    mid: number;
    tourName: string;
    orders: SeatingOrder[];
  } | null>(null);
  /** 把已发过通知的订单挪回我们的车以后的提醒（系统不自动补发，G40 第 16 条）。 */
  const [seatRemind, setSeatRemind] = useState<{
    mid: number;
    text: string;
  } | null>(null);
  /** CCL 关闭的线：跟 prefill 分开存（Discard 不能把 Closed 一起丢掉）。 */
  const [closures, setClosures] = useState<DispatchClosure[]>([]);
  /** 换天的读取还在路上：不让改、不让存。 */
  const [loading, setLoading] = useState(false);
  /**
   * 重新读这一天失败了：页面上这份已经不能代表服务端（例如刚 Copy / Save 成功、重读失败）。
   * 这时 Save 是整天覆盖，一按就把旧的写回去 ⇒ 全部按钮关掉，只能刷新（同旧页面 load().catch 的 setControls(false)）。
   */
  const [stale, setStale] = useState(false);
  const loadSeqRef = useRef(0);
  const startedRef = useRef(false);
  const redirectingRef = useRef(false);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Assign Bus 跳过来的那一块（闪 2 秒）。 */
  const [flashSec, setFlashSec] = useState<string | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [tab, setTab] = useState<Tab>("assign");
  const tabRef = useRef(tab);
  tabRef.current = tab;
  /** Schedule check 浮窗展开 / 折起（记在这个浏览器里）。 */
  const [checkOpen, toggleCheck] = useCheckOpen();
  /**
   * Step 1 的卡片（这一天）：团 id → 有没有客人、几位；Completed 点没点过。
   * Step 2 据此收起没客人的团、在团名右边写人数（Annie 2026-10-15），底下的 Completed 据此显示。
   */
  const [tourCards, setTourCards] = useState<{
    date: string;
    byId: Record<number, { uploaded: boolean; pax: number }>;
    done: GuestListsDone | null;
    any: boolean;
    /** G290：后端 can_complete；旧后端没有 ⇒ null（照旧只给 Super Admin）。 */
    canComplete: boolean | null;
  } | null>(null);
  /**
   * 每个巴士团当天 Bus manifest 里要提醒选上车点的 Shuttle 客人数（Annie 2026-10-31 Shuttle 上车点提示）。
   * 按上车点（Annie 2026-11-05「是要看他们的上车点…只有这个location不属于vegas酒店，就要提醒」）：Shuttle 节（outbound / inbound）里
   * pickup_is_vegas === true 的不算；false / null / 旧后端没这个键照算（needsShuttlePickup）。
   * 卡片每次重读（存好、同步、上传）都跟着重读；读不到的团不提醒。
   */
  const [shuttlePax, setShuttlePax] = useState<{
    date: string;
    byId: ShuttleByBus;
  } | null>(null);
  useEffect(() => {
    if (!tourCards) return;
    const { date } = tourCards;
    const ids = Object.entries(tourCards.byId)
      .filter(([, c]) => c.uploaded && c.pax > 0)
      .map(([id]) => Number(id));
    const ac = new AbortController();
    Promise.all(
      ids.map((id) =>
        fetchManifest(date, id, ac.signal).then(
          (m) => {
            // G388 / 92：按车数（哪台车有 Shuttle 客人就提醒哪台）；没上车的不算，靠「not on a bus」那条。
            const buses = m.blocks.map((b) => {
              let n = 0;
              // Annie 12-25：按上车点合（对上 Pickup Locations 的按 id，对不上的按订单原文）。
              const stops = new Map<
                string,
                { id: number | null; name: string; pax: number }
              >();
              for (const sec of b.sections)
                if (sec.kind !== "tour")
                  for (const g of sec.guests ?? [])
                    if (needsShuttlePickup(g)) {
                      n += g.pax;
                      const id = g.pickup_location_id ?? null;
                      const name = (g.pickup_location ?? "").trim();
                      const k = id != null ? `#${id}` : `t:${name}`;
                      const x = stops.get(k) ?? { id, name, pax: 0 };
                      x.pax += g.pax;
                      stops.set(k, x);
                    }
              return {
                id: b.bus.id,
                label: b.bus.bus_label,
                pax: n,
                stops: [...stops.values()],
              };
            });
            return [id, buses] as const;
          },
          () => null,
        ),
      ),
    ).then((list) => {
      if (ac.signal.aborted) return;
      const byId: ShuttleByBus = {};
      for (const x of list) if (x) byId[x[0]] = x[1];
      setShuttlePax({ date, byId });
    });
    return () => ac.abort();
  }, [tourCards]);
  /**
   * 置顶 94（Annie「94 全按推荐，动手」）：Schedule check「hotels with no Morning Relay · … vehicle」只列这一轮
   * relay-pull need_a_look 里「No relay car stops at this hotel in this round」的酒店，按酒店合并人数。
   * 后端按已保存的排车算 ⇒ 打开这一天、每次存好（base 换了）都重读；读不到 / 后端没带 round ⇒ null，照旧算。
   */
  const [relayNoCar, setRelayNoCar] = useState<{
    date: string;
    byRound: RelayNoCar;
  } | null>(null);
  /** G308：Need a look 有几单（Schedule check 算一条）；同一次读。读不到 = null，不提醒。 */
  const [needLook, setNeedLook] = useState<{ date: string; n: number } | null>(
    null,
  );
  /** Morning Relay 座位提醒（Annie 12-11「A 动手」）：同一次 relay-pull 里每台 relay 车（行 id）这一轮的客人数。 */
  const [relayCounts, setRelayCounts] = useState<{
    date: string;
    byId: Map<number, number>;
    /** Morning Relay 填位（Annie 12-13「动手」）：同一次读里每台车每家酒店的人数。 */
    byHotel: Map<number, Map<number, number>>;
    /** Relay Add hotel 下拉人数（Annie 12-24）：轮次 → 酒店 → 这一轮的客人数。 */
    byRound: Map<string, Map<number, number>>;
  } | null>(null);
  /** 同一次读的原样：Hoover 车卡上写几点自动发（hoover-auto.ts）。 */
  const [autoPull, setAutoPull] = useState<{
    date: string;
    pull: RelayPull;
  } | null>(null);
  const noCarDate = day?.run_date;
  /** 一份 relay-pull ⇒ Need a look 数（Schedule check、G307 Send 顶上提醒）+ 每轮没车停的酒店。 */
  const applyRelayPull = useCallback((date: string, pull: RelayPull) => {
    const list = pull.need_a_look ?? [];
    setAutoPull({ date, pull });
    setNeedLook({ date, n: list.length });
    setRelayCounts({
      date,
      byId: relayGuestCounts(pull),
      byHotel: relayHotelCounts(pull),
      byRound: relayRoundHotelPax(pull),
    });
    if (list.length && !list.some((g) => g.round)) {
      setRelayNoCar(null);
      return;
    }
    // 同 Send 每轮上面的红框（relay-panel）一个口径。
    setRelayNoCar({ date, byRound: relayNoCarByRound(pull) });
  }, []);
  // G307（后端 PASS 时提）：跟 Send 标签的面板同一个触发（manifestVersion：换天 / 存好 / 复制以后重读）；
  // 面板自己再拉（自动 / ↻ Refresh）时由 onPulled 同步，两个数跟 Need a look 那一块一样。
  useEffect(() => {
    if (!noCarDate) return;
    let gone = false;
    fetchRelayPull(noCarDate).then(
      (pull) => {
        if (!gone) applyRelayPull(noCarDate, pull);
      },
      () => {
        if (gone) return;
        setAutoPull(null);
        setRelayNoCar(null);
        setNeedLook(null);
        setRelayCounts(null);
      },
    );
    return () => {
      gone = true;
    };
  }, [noCarDate, base, manifestVersion, applyRelayPull]);
  /** 没客人的团展开没有：Step 1、Step 2 同一个开关。 */
  const [showEmpty, setShowEmpty] = useState(false);
  /** G82：点 Re-match 加 1，重新给 Private 车配订单。 */
  const [matchTick, setMatchTick] = useState(0);
  const matchSeqRef = useRef(0);
  /** 点过 Completed：加 1 让 Step 1 重读卡片（拿到谁、几点）。 */
  const [doneTick, setDoneTick] = useState(0);
  /** 点过 Completed：步骤条的 ② Send 闪 2 秒。 */
  const [flashSend, setFlashSend] = useState(false);
  // CCL 改版：点了 Not now 卡收起，但步骤框下面的通知留着，直到 Apply（Annie 2026-10-31 动手，preview PmUDb4Cbxb72XThPEPzfQn v3 样子 1）。
  const [revisionLater, setRevisionLater] = useState(false);
  // 点通知的「Review changes ↓」：Apply changes 卡黄框闪 2 秒。
  const [flashCcl, setFlashCcl] = useState(false);
  const flashCclTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashSendTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 异步回调里要读最新的值。
  const stateRef = useRef({ rows, base, day, prefill });
  stateRef.current = { rows, base, day, prefill };

  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  useEffect(() => {
    if (!rosterVisible) {
      setRoster(null);
      return;
    }
    const controller = new AbortController();
    fetchRoster(controller.signal)
      .then(setRoster)
      .catch((e) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) redirectToLogin();
        else setRoster(null);
      });
    return () => controller.abort();
  }, [rosterVisible, redirectToLogin]);

  /** 名单里加了人：这一页的司机 / 导游下拉马上有他（Q4 A：只加进本页的名单，不重读这一天，免得丢正在存的改动）。 */
  function rosterAdded(p: RosterPerson, side: "driver" | "guide") {
    setRoster((r) =>
      r
        ? side === "driver"
          ? { ...r, drivers: [...r.drivers, p] }
          : { ...r, guides: [...r.guides, p] }
        : r,
    );
    setDay((d) => {
      if (!d) return d;
      if (side === "driver") {
        if (d.drivers.some((x) => x.id === p.id)) return d;
        return {
          ...d,
          drivers: insertByName(d.drivers, {
            id: p.id,
            name: p.name,
            initials: initialsOf(p.name),
            license_state: "none",
            license_days: null,
            license_blocked: false,
            position: p.type === "both" ? "both" : "driver",
            // 还没勾 Assignment ⇒ 每一段都能跑（同现在的规则）。
            assignments: [],
          }),
        };
      }
      if (d.guides.some((x) => x.id === p.id)) return d;
      return {
        ...d,
        guides: insertByName(d.guides, { id: p.id, name: p.name }),
      };
    });
  }

  /** 名单里改了名字 / 电话：这一页的名单和司机 / 导游下拉马上换成新名字（不重读这一天）。 */
  function rosterEdited(p: RosterPerson) {
    const swap = <T extends { id: number; name: string }>(list: T[]) =>
      list.map((x) =>
        x.id === p.id ? { ...x, name: p.name, phone: p.phone } : x,
      );
    setRoster((r) =>
      r ? { ...r, drivers: swap(r.drivers), guides: swap(r.guides) } : r,
    );
    setDay((d) => {
      if (!d) return d;
      return {
        ...d,
        drivers: d.drivers.map((x) =>
          x.id === p.id
            ? { ...x, name: p.name, initials: initialsOf(p.name) }
            : x,
        ),
        guides: d.guides.map((x) =>
          x.id === p.id ? { ...x, name: p.name } : x,
        ),
      };
    });
  }

  const L = useMemo(() => (day ? makeLookup(day) : null), [day]);
  /**
   * G308 补（Annie「任何没有完成的都要标出来」）：Farm out 车客人名单底下的黄字 / 红字（没选上车酒店、没选产品、没填 Payable）
   * 也算进 Schedule check，一台车一条。跟名单同一份座位表、同样的条件（看得到 Farm out、这台车存过、有字母）。
   */
  const seeMoney = perms.canSeeMoney;
  const farmOutIssues = useMemo(() => {
    if (!day || seating?.run_date !== day.run_date) return undefined;
    const out: RailIssue[] = [];
    // Arrange seats 里橙色的 Not on a bus（没车坐的单）：一个团一条，Fix 滚到那一栏。
    for (const t of seating.tours) {
      if (!t.uploaded || t.mode !== "lettered") continue;
      const left = t.orders.filter((o) => o.bus_label == null);
      if (!left.length) continue;
      const pax = left.reduce((k, o) => k + o.pax, 0);
      const sec = day.sections.find(
        (x) =>
          x.shift === META.bus_tour_shift && x.manifest_id === t.manifest_id,
      );
      out.push({
        title: `${sec?.title || t.title || t.name}: ${left.length} order${left.length === 1 ? "" : "s"} not on a bus`,
        detail: `${pax} guest${pax === 1 ? "" : "s"}. In Arrange seats, drag each order onto a bus or pick its bus.`,
        target: `[data-unplaced="${t.manifest_id}"]`,
      });
    }
    if (!farmOutVisible) return out;
    for (const r of rows) {
      if (!r.farm_out || r.id == null || r.shift !== META.bus_tour_shift)
        continue;
      const t = seating.tours.find((x) => x.manifest_id === r.manifest_id);
      if (!t?.uploaded || t.mode !== "lettered") continue;
      const label = base.find((b) => b.id === r.id)?.bus_label;
      if (label == null || !t.buses.some((b) => b.label === label)) continue;
      const orders = t.orders.filter(
        (o) => o.bus_label === label && o.farm_out,
      );
      const noHotel = orders.filter(
        (o) => o.farm_out!.partner_location_id == null,
      ).length;
      const noProduct = orders.filter(
        (o) => productState(o) === "unpicked",
      ).length;
      const noPay = seeMoney
        ? orders.filter(
            (o) =>
              o.farm_out!.payable_amount == null &&
              !o.farm_out!.payable_set_by_staff,
          ).length
        : 0;
      const n = (k: number) => `${k} order${k === 1 ? "" : "s"}`;
      const parts = [
        noHotel ? `No pick-up hotel for ${n(noHotel)}.` : null,
        noProduct ? `Product is not picked for ${n(noProduct)}.` : null,
        noPay ? `Payable is not set for ${n(noPay)}.` : null,
      ].filter(Boolean) as string[];
      if (!parts.length) continue;
      const sec = day.sections.find(
        (x) =>
          x.shift === META.bus_tour_shift && x.manifest_id === t.manifest_id,
      );
      out.push({
        title: `${sec?.title || t.title || t.name}: farm-out Bus ${label} is not finished`,
        detail: parts.join(" "),
        farm: { mid: t.manifest_id, label },
      });
    }
    return out;
  }, [day, farmOutVisible, seating, rows, base, seeMoney]);
  /** ⑦ 座位不够（Annie 2026-11-27「QS1选A，动手」）：卡上琥珀色一条 + Schedule check 一条，只提示。 */
  const seatShort = useMemo(
    () =>
      L ? seatShortByIdx(rows, base, seating, L) : new Map<number, SeatShort>(),
    [rows, base, seating, L],
  );
  /** Morning Relay 座位提醒（preview Ltn97mLqT8NYqnBqtBCY2s v1）：relay 车这一轮的客人比座位多，同上只提示。 */
  const relaySeatShort = useMemo(
    () =>
      L
        ? relaySeatShortByIdx(
            rows,
            base,
            relayCounts?.date === L.day.run_date ? relayCounts.byId : null,
            L,
          )
        : new Map<number, never>(),
    [rows, base, relayCounts, L],
  );
  /** Morning Relay 填位（preview NUv3d4u5xznXjesDSYQrkt）：每台 relay 车常显客人 / 座位 + 每家酒店人数。 */
  const relayFill = useMemo(() => {
    if (!L) return new Map<number, never>();
    const c = relayCounts?.date === L.day.run_date ? relayCounts : null;
    return relayFillByIdx(rows, base, c?.byId ?? null, c?.byHotel ?? null, L);
  }, [rows, base, relayCounts, L]);
  const railExtra = useMemo(() => {
    if (!L) return farmOutIssues;
    const relay = relaySeatShortIssues(relaySeatShort, rows, L);
    if (farmOutIssues === undefined)
      return relay.length ? relay : farmOutIssues;
    return [...seatShortIssues(seatShort, rows, L), ...relay, ...farmOutIssues];
  }, [farmOutIssues, seatShort, relaySeatShort, rows, L]);
  const analysis = useMemo(
    () =>
      L
        ? analyze(
            rows,
            L,
            shuttlePax?.date === L.day.run_date ? shuttlePax.byId : undefined,
            relayNoCar?.date === L.day.run_date
              ? relayNoCar.byRound
              : undefined,
            needLook?.date === L.day.run_date ? needLook.n : undefined,
            railExtra,
          )
        : null,
    [rows, L, shuttlePax, relayNoCar, needLook, railExtra],
  );
  // Step 1 团卡片（ManifestsPanel，另读 /api/dispatch/manifests，没有 color 字段）要和这里的团色条
  // 用同一个颜色：从 day.sections（有 color，G142）按 manifest_id 做一张表传过去。
  const colorByManifestId = useMemo(() => {
    const m: Record<number, string | null> = {};
    for (const s of day?.sections ?? [])
      if (s.manifest_id != null) m[s.manifest_id] = s.color ?? null;
    return m;
  }, [day]);
  /** CCL 当天关掉的巴士团（manifest_id → CCL 的说明或 null）：Step 1 卡写 Closed（Annie 2026-11-18「动手」）。 */
  const closedTours = useMemo(() => {
    const m: Record<number, string | null> = {};
    for (const c of closures)
      if (c.shift === META.bus_tour_shift && c.manifest_id != null)
        m[c.manifest_id] = c.note || null;
    return m;
  }, [closures]);
  /**
   * 按人数开车窗（2026-10-16 紧急）要看页面上**当前选的车**，不等存：staff 换车但没点别的（没改 need /
   * closures），车窗该不该开也要跟着变。只取巴士团每行的 manifest_id:vehicle_id，字段以外的改动（备注、酒店……）
   * 不影响这个信号，避免每次按键都重算一轮车窗。
   */
  const busCapacitySignal = rows
    .filter((r) => r.shift === META.bus_tour_shift)
    .map((r) => `${r.manifest_id}:${r.vehicle_id ?? ""}`)
    .sort()
    .join("|");
  const changes = countChanges(base, rows);
  const dirty = changes > 0;
  /** 和已存的不一样（不算补开的空车：它们不存、重读后自己再开）。Send 读的是已存的排车。 */
  const unsaved = countChanges(base, withoutAutoWindows(rows)) > 0;
  /**
   * 哪几个单元没存（Annie 2026-12-22 方案 A）：Send 页每个发送入口只看自己涉及的团 / 轮，不再整页一起灰。
   * 和 unsaved 同一个比法（按单元分开比；有任何一个 ⇔ unsaved）。
   */
  const unsavedList = useMemo(
    () => (unsaved ? unsavedUnits(base, withoutAutoWindows(rows), day) : []),
    [unsaved, base, rows, day],
  );
  /** staff 改了、还没存好：离开要问、标签上写 Saving。 */
  const pendingSave = userEdited && unsaved;
  /**
   * 逐台列出没存的车（Annie 2026-12-22「动手」，preview LWA9isS8xyDWjVsj6FEwog）：按行 id 一台对一台比 rows / base，
   * 只在 unsavedList 的单元里比（同一份数据）。Send 黄条的车链接、Assign 车卡的说明行、Next unsaved vehicle 都用这一份。
   */
  const unsavedCars = useMemo(
    () =>
      L && unsavedList.length
        ? unsavedVehicles(base, rows, unsavedList, L, rowErrors)
        : [],
    [L, unsavedList, base, rows, rowErrors],
  );

  // 同一天同时只能一个人编辑（后端 G71，Annie 2026-10-15 看过预览）。
  /** 占的时候 409（别人在改）的原话；null = 看 day.edit_lock。 */
  const [blockedBy, setBlockedBy] = useState<string | null>(null);
  /** Save / Copy 被 409 拒（别人在改 / 自己的编辑已结束）的原话。 */
  const [saveEnded, setEditEnded] = useState<string | null>(null);
  const lock = useEditLock({
    date: day?.run_date ?? null,
    version: day?.version ?? null,
    timing: day?.edit_timing,
    onUnauthorized: redirectToLogin,
    onIdleExit: () =>
      setNotice({
        tone: "warn",
        text: "You stopped editing this day after 15 minutes without changes, so others can edit it. Your changes that could not be saved are still on the page; change anything to try again.",
      }),
  });
  /** 编辑被结束了（心跳 / Save 409）：红条 + Reload，只能看。 */
  const endedText = lock.ended ?? saveEnded;
  /** 别人正在改这一天：只能看。 */
  const readOnlyText =
    blockedBy ??
    (day?.edit_lock && !day.edit_lock.by_me && !lock.holding
      ? lockedByText(day.edit_lock)
      : null);

  /**
   * Super Admin 接手（preview v3 第 2 节）：别人在改时问后端 GET edit-lock，can_take_over 是 true（只有 Super Admin）
   * 而且不是自己 ⇒ 琥珀条上多一个白键 Take over。别人看到的照旧。
   */
  const [takeOverHolder, setTakeOverHolder] = useState<EditLockHolder | null>(
    null,
  );
  const [takingOver, setTakingOver] = useState<EditLockHolder | null>(null);
  const lockDate = day?.run_date ?? null;
  useEffect(() => {
    setTakeOverHolder(null);
    if (!readOnlyText || !lockDate) return;
    let live = true;
    fetchDispatchLockStatus(lockDate)
      .then((s) => {
        if (live && s.can_take_over && s.edit_lock && !s.edit_lock.by_me)
          setTakeOverHolder(s.edit_lock);
      })
      .catch(() => {
        // 读不到就不出 Take over，照旧只能看。
      });
    return () => {
      live = false;
    };
  }, [readOnlyText, lockDate]);

  /** CCL：预填（没存过的一天）/ 改版（存过的一天）/ 关闭的线。动过手就不碰。 */
  const prefillInner = useCallback(async (date: string) => {
    if (viewOnlyRef.current) {
      // 只看的人（Annie 2026-11-18 关团题 2 A）：只拿 CCL 关团（Step 1 / Step 2 都写 Closed），不预填、不列改版、不改东西。
      // 接口只要 dispatch.view。拿不到就当没关团。
      setClosures([]);
      try {
        const p = await fetchDispatchPrefill(date);
        if (p && stateRef.current.day?.run_date === date)
          setClosures(p.closures ?? []);
      } catch {
        // 拿不到不影响看排班。
      }
      return;
    }
    setBanner("none");
    setRevisionLater(false);
    setPrefill(null);
    setClosures([]);
    setCclImportId(null);
    let p: DispatchPrefill | null = null;
    try {
      p = await fetchDispatchPrefill(date);
    } catch {
      return; // 拿不到不影响排班
    }
    const cur = stateRef.current;
    if (!p || cur.day?.run_date !== date) return;
    // 关闭的线：存没存过都标出来。
    setClosures(p.closures ?? []);
    // 动过手 / 已应用：不预填、不列改版（同旧页面：这时也不记 prefill）。按人数补开的空车、页面自动改的不算动过手（Annie 2026-10-11）。
    if (staffDirty(staffEditedRef.current, cur) || p.status !== "pending")
      return;
    setPrefill(p);
    stateRef.current = { ...cur, prefill: p };
    if (!cur.base.length) {
      if (!p.rows?.length) return;
      setCclImportId(p.import_id);
      const filled = cloneRows(p.rows);
      setRows(filled);
      // 按人数补开空车的 effect 可能在重画之前先跑：不同步的话它拿旧的空行算，把刚填的 CCL 整个盖掉。
      stateRef.current = { ...stateRef.current, rows: filled };
      setBanner("prefill");
    } else if (p.changes?.length) {
      setBanner("revision");
    }
  }, []);

  /** 预填以后行可能整个换成 CCL 的：再按人数补一遍（CCL 给的车不够时，多出来的空着等 farm out）。 */
  const maybePrefill = useCallback(
    async (date: string) => {
      await prefillInner(date);
      setOpenTick((t) => t + 1);
    },
    [prefillInner],
  );

  /**
   * 后台同步 Step 1 名单（见 load）。只认最后一次（连点换天时先发的可能后到）；跑完时已换到别的日子就不管。
   * 结果 / 报错照旧交给 Step 1（syncInfo）；名单有变化才 syncTick + 1。
   */
  const syncSeqRef = useRef(0);
  const runSync = useCallback(
    async (date: string) => {
      const seq = ++syncSeqRef.current;
      let info: SyncInfo;
      try {
        info = { date, result: await syncManifests(date) };
      } catch (e) {
        if (isStatus(e, 401)) {
          redirectToLogin();
          return;
        }
        info = {
          date,
          error:
            e instanceof TypeError
              ? "Could not reach the server."
              : describeError(e),
        };
      }
      if (seq !== syncSeqRef.current) return;
      if (stateRef.current.day?.run_date !== date) return;
      setSyncInfo(info);
      if (
        info.result?.tours.some(
          (t) => t.changed_any || t.added || t.removed || t.changed,
        )
      )
        setSyncTick((t) => t + 1);
    },
    [redirectToLogin],
  );

  const load = useCallback(
    async (
      date: string | null,
      opts: { sync?: boolean } = {},
    ): Promise<boolean> => {
      // 只认最后一次读取（连点 › 时先发的可能后到）。
      const seq = ++loadSeqRef.current;
      try {
        const d = await fetchDispatchDay(date);
        if (seq !== loadSeqRef.current) return false;
        // 打开页面 / 换天：按主 Manifest 同步 Step 1 的名单（G35，Annie 2026-10-12）。保存 / 复制后的重读不同步（名单没动）。
        // 提速（2026-11-05）：不再等同步跑完才画页面——先用已存的名单画出来，同步在后台跑（runSync），
        // 名单真的变了再让卡片、车下面的名单重读。同步失败不挡排车，Step 1 照旧写出来。
        if (opts.sync && !viewOnlyRef.current) void runSync(d.run_date);
        applyDispatchMeta(d.meta);
        setStale(false);
        setBlockedBy(null);
        setEditEnded(null);
        setClosures([]);
        setDay(d);
        setRows(cloneRows(d.rows));
        setBase(cloneRows(d.rows));
        setUserEdited(false);
        staffEditedRef.current = false;
        lastFailRef.current = null;
        unitFailRef.current = {};
        setUnitError({});
        setRowErrors({});
        setActionError(null);
        setLoadError(null);
        setPrefill(null);
        setBanner("none");
        setRevisionLater(false);
        setCclImportId(null);
        setManifestVersion((v) => v + 1);
        if (d.run_date !== stateRef.current.day?.run_date) {
          setNeed({});
          // 换天：上一天的「All changes saved」「✓ Saved」不留。
          setSaved(null);
          setUnitSaved({});
        }
        const url = new URL(window.location.href);
        url.searchParams.set("date", d.run_date);
        // 不直接 replaceState(null)：会冲掉离开提醒的记号。
        replaceUrl(url);
        stateRef.current = {
          rows: d.rows,
          base: d.rows,
          day: d,
          prefill: null,
        };
        return true;
      } catch (e) {
        if (seq !== loadSeqRef.current) return false;
        setStale(true);
        if (isStatus(e, 401)) redirectToLogin();
        else if (isStatus(e, 403)) setForbidden(true);
        else
          setLoadError(
            e instanceof TypeError
              ? "Could not reach the server. Check your connection, then reload the page."
              : `Could not load this day: ${describeError(e)} Reload the page to try again.`,
          );
        return false;
      }
    },
    [redirectToLogin, runSync],
  );

  const pull = useCallback(
    async (trigger: "page" | "manual") => {
      if (viewOnlyRef.current) return;
      const quiet = trigger === "page";
      setPulling(true);
      if (!quiet) setPullMsg("Pulling from Discord...");
      let res;
      try {
        res = await pullFromDiscord(trigger);
      } catch (e) {
        if (isStatus(e, 401)) {
          redirectToLogin();
          return;
        }
        setPullMsg(
          e instanceof TypeError
            ? "Pull failed: could not reach the server. Check your connection and try again."
            : `Pull failed: ${describeError(e)}`,
        );
        setPulling(false);
        return;
      }
      setPulling(false);
      const last = res.last_ok ? `${LAST_PULL} ${res.last_ok}.` : "";
      if (quiet && res.status !== "failed") setPullMsg(last);
      else
        setPullMsg(`${res.message || "Pull failed."}${last ? ` ${last}` : ""}`);
      const cur = stateRef.current;
      if ((res.status === "new" || res.status === "revision") && cur.day) {
        const isDirty = staffDirty(staffEditedRef.current, cur);
        const untouched =
          !!cur.prefill &&
          !cur.base.length &&
          cur.prefill.status === "pending" &&
          JSON.stringify(cloneRows(cur.prefill.rows).map(rowKey).sort()) ===
            JSON.stringify(withoutAutoWindows(cur.rows).map(rowKey).sort());
        if (!isDirty) {
          void maybePrefill(cur.day.run_date);
        } else if (untouched) {
          setRows(cloneRows(cur.base));
          stateRef.current = { ...cur, rows: cur.base };
          void maybePrefill(cur.day.run_date);
        } else {
          setPullMsg(
            `CCL posted something new while you were editing this day. It will be listed once your changes are saved.${last ? ` ${last}` : ""}`,
          );
        }
      }
    },
    [maybePrefill, redirectToLogin],
  );

  // 打开：先显示已存的排车，再看 CCL，再在后台去 Discord 拉一次（同旧页面）。认 ?date=（旧页面不认）。
  useEffect(() => {
    // StrictMode 下开发环境会跑两次：只读一次、只拉一次 Discord。
    if (startedRef.current) return;
    startedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("date");
    if (params.get("tab") === "send" && canSend) setTab("send");
    void (async () => {
      // 默认看哪天，依次：网址里的 date → 147 今天 Open 班并在时间窗内（后端 dispatch_open_today，每次打开现问）⇒ 今天
      // → 置顶 83 / 134：12:00 AM–8:30 AM（洛杉矶）登录的看今天（直到再次登录）→ 照旧由后端默认明天。
      // 读不到 /api/me 不挡页面。staff 自己换了日期就写进网址，刷新照网址，不跳回。
      let d = isYmd(fromUrl) ? fromUrl : null;
      if (!d) {
        try {
          const me = await fetchCurrentUserFresh();
          d =
            me.dispatch_open_today === true
              ? laToday()
              : loginDefaultDate(me.logged_in_at);
        } catch {
          d = null;
        }
      }
      if (await load(d, { sync: true })) {
        const cur = stateRef.current.day;
        if (cur) await maybePrefill(cur.run_date);
        if (tabRef.current === "send") setSendAsk("wait");
        await pull("page");
      }
    })();
  }, [load, maybePrefill, pull, canSend]);

  // 改了还没存好时离开先问：关标签 / 刷新、站内链接（侧栏、Open manifest）、浏览器后退 / 前进。
  useLeaveGuard(pendingSave, `${notSavedNames(unsavedCars)}. Leave anyway?`);

  // Seat guests：换天、保存 / 重读（manifestVersion）、Step 1 Apply、挪车、后台名单同步有变化（syncTick）以后重读。读不到就不显示（不挡排车）。
  const runDate = day?.run_date ?? null;
  useEffect(() => {
    if (!runDate) return;
    const controller = new AbortController();
    fetchSeating(runDate, controller.signal)
      .then((d) => {
        if (d.run_date === runDate) setSeating(d);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) redirectToLogin();
        else setSeating(null);
      });
    return () => controller.abort();
  }, [runDate, manifestVersion, seatVersion, syncTick, redirectToLogin]);

  // 名单（卡片）一到就补开，不等 CCL（Annie 2026-10-11）；CCL 预填、存好重读以后再补一遍。补开的空车不存。
  useEffect(() => {
    const cur = stateRef.current;
    if (!cur.day || !L || viewOnlyRef.current) return;
    const next = openWindows(
      cur.rows,
      cur.day.sections,
      need,
      (s) =>
        closures.some(
          (c) =>
            c.shift &&
            secOf({ shift: c.shift, manifest_id: c.manifest_id }) === secOf(s),
        ),
      L.defaultStops,
      (id) => L.vehicle(id)?.seats ?? null,
    );
    if (next) {
      setRows(next);
      stateRef.current = { ...cur, rows: next };
    }
    // busCapacitySignal：staff 换车（哪怕还没存）要立刻重算车够不够坐，不等 need / closures 变。
  }, [need, closures, L, openTick, busCapacitySignal]);

  /**
   * G82：Private 车自动配 Rezdy 订单（Annie 2026-10-16 看过预览）。打开某一天、换了车、加了车、点 Re-match 时去问后端；
   * 后端只告诉我们每台车配哪张订单，页面把没被 staff 指定（Pinned）的行换成配好的。真有变化才走 edit()（照常自动保存）。
   * 只看车换没换（不看订单号）：staff 清空一行的订单不会马上又被配回去。
   */
  const privateSignal =
    day?.private_orders && day.run_date >= day.today
      ? rows
          .flatMap((r) =>
            r.shift === "private_tour" && r.vehicle_id ? [r.vehicle_id] : [],
          )
          .join(",")
      : "";
  useEffect(() => {
    if (!privateSignal) return;
    const timer = setTimeout(() => void rematchPrivate(), 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [privateSignal, matchTick, runDate]);

  async function rematchPrivate() {
    const cur = stateRef.current;
    const d = cur.day;
    if (viewOnlyRef.current || !d?.private_orders || d.run_date < d.today)
      return;
    const sent = cur.rows.flatMap((r, i) =>
      r.shift === "private_tour" && r.vehicle_id
        ? [{ i, vehicleId: r.vehicle_id, r }]
        : [],
    );
    if (!sent.length) return;
    const seq = ++matchSeqRef.current;
    try {
      const res = await matchPrivateOrders(
        d.run_date,
        sent.map(({ i, vehicleId, r }) => ({
          key: `r${i}`,
          vehicle_id: vehicleId,
          order_number: r.order_number ?? null,
          order_number_set_by_staff: !!r.order_number_set_by_staff,
        })),
      );
      const now = stateRef.current;
      if (seq !== matchSeqRef.current || now.day?.run_date !== d.run_date)
        return;
      let changed = false;
      const next = now.rows.map((r, i) => {
        const m = res.matches.find((x) => x.key === `r${i}`);
        const asked = sent.find((x) => x.i === i);
        if (
          !m ||
          !asked ||
          r.vehicle_id !== asked.vehicleId ||
          r.order_number_set_by_staff ||
          (m.order_number ?? null) === (r.order_number ?? null)
        )
          return r;
        changed = true;
        // 后端 pt-typed-hotel §3：自动配上订单也算「订单变了」⇒ 没酒店的车带出订单的接客酒店。
        return applyPickupSuggest(
          {
            ...r,
            order_number: m.order_number,
            order_number_set_by_staff: false,
          },
          now.day?.private_orders,
        );
      });
      if (changed) edit(next, { auto: true });
    } catch (e) {
      if (isStatus(e, 401)) redirectToLogin();
      // 配不上不挡排车：订单下拉还是能手选。
    }
  }

  /** 挪一张或几张订单（Arrange seats：勾选 / 拖拽成组）；成功 = true，板据此决定先改的数字留不留。 */
  async function moveSeatMany(
    mid: number,
    orders: SeatingOrder[],
    to: string | null,
  ): Promise<boolean> {
    if (viewOnlyRef.current || seatMoving || !orders.length) return false;
    const order = orders[0];
    setSeatMoving(true);
    setSeatError(null);
    setSeatRemind(null);
    try {
      const r = await moveSeating(
        orders.flatMap((o) => o.guest_ids),
        to,
      );
      // 撤销时已发过通知的订单：以后端 `farm_out.already_notified` 为准；
      // 后端没回 farm_out 才退回页面自己的判断（这一单的 notice_sent_at）。
      const notified: string[] = r?.farm_out
        ? r.farm_out.already_notified
        : orders
            .filter((o) => o.farm_out?.notice_sent_at && to !== o.bus_label)
            .map((o) => o.order_number ?? "");
      if (notified.length)
        setSeatRemind({
          mid,
          text:
            orders.length === 1 &&
            notified.length === 1 &&
            notified[0] === order.order_number
              ? `Moved back: ${order.name || order.order_number} (${order.order_number}) already received a farm out notice${order.farm_out?.notice_sent_at ? ` on ${whenText(order.farm_out.notice_sent_at)}` : ""}. Nothing was re-sent — contact the guest yourself.`
              : `Moved back: ${notified.join(", ")} already received a farm out notice. Nothing was re-sent — contact the guest${notified.length === 1 ? "" : "s"} yourself.`,
        });
      // Completed 那天后端不自动分车（G56）：客人还在 Not on a bus，提示 staff 自己选车。
      if (r?.auto_skipped)
        setSeatError({ mid, text: "This day is Completed — pick a bus." });
      return true;
    } catch (e) {
      if (isStatus(e, 401)) {
        redirectToLogin();
        return false;
      }
      setSeatError({
        mid,
        text:
          e instanceof TypeError
            ? "Could not reach the server - the order was not moved. Try again."
            : `Not moved: ${describeError(e)}`,
      });
      return false;
    } finally {
      setSeatMoving(false);
      setSeatVersion((v) => v + 1);
    }
  }

  async function moveSeat(mid: number, { order, to }: SeatMove) {
    await moveSeatMany(mid, [order], to);
  }

  useEffect(
    () => () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    },
    [],
  );

  /** 「All changes saved · 时间」一直留着（换天清掉），不像原来 3 秒就消失。 */
  function flashSaved(text: string) {
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    setSaved(text);
  }

  /**
   * 动手改：没占住这一天就先占（G71）。别人在改 ⇒ 不改、页面只读；打开之后别人存过 ⇒ 先换成最新的、这一下不算。
   * 占的那一下页面是灰的（acquiring），不会有第二个改动叠上来。
   */
  function edit(next: DispatchRow[], opts: { auto?: boolean } = {}) {
    if (viewOnlyRef.current) return;
    if (lock.token()) {
      apply(next, opts);
      return;
    }
    const date = day?.run_date;
    void (async () => {
      const r = await lock.ensure();
      if (!date || stateRef.current.day?.run_date !== date) return;
      if (r.kind === "ok") apply(next, opts);
      else await lockFailed(r, date);
    })();
  }

  /** auto：页面自己改的（私人团自动配订单），照常存，但不算 staff 动过手（CCL 照样列）。 */
  function apply(next: DispatchRow[], opts: { auto?: boolean } = {}) {
    if (!opts.auto) staffEditedRef.current = true;
    lock.markEdited();
    // CCL 去掉的红卡换了车号 ⇒ 不红（Annie「把车删掉或改其它车」）。
    setRows(clearCclNotesOnEdit(rows, clearOnVehicleChange(rows, next)));
    setUserEdited(true);
    setActionError(null);
  }

  /** 占不住 / 打开之后别人存过：说明原因（stale 时换成最新的这一天）。 */
  async function lockFailed(
    r: Exclude<Awaited<ReturnType<typeof lock.ensure>>, { kind: "ok" }>,
    date: string,
  ) {
    if (r.kind === "busy") {
      setBlockedBy(r.detail);
      return;
    }
    if (r.kind === "error") {
      setActionError(r.detail);
      return;
    }
    if (await load(date)) {
      setNotice({
        tone: "warn",
        text: "Someone saved this day after you opened it. The page now shows the latest schedule. Make your change again.",
      });
      await maybePrefill(date);
    }
  }

  /** 别人在改时：再看一次放开了没有；放开了就换成最新的这一天（别人刚存过）。 */
  const recheckLock = useCallback(async () => {
    const date = stateRef.current.day?.run_date;
    if (!date) return;
    try {
      const d = await fetchDispatchDay(date);
      if (stateRef.current.day?.run_date !== date) return;
      if (!d.edit_lock || d.edit_lock.by_me) {
        if (await load(date)) await maybePrefill(date);
      } else {
        setBlockedBy(null);
        setDay((cur) =>
          cur?.run_date === date ? { ...cur, edit_lock: d.edit_lock } : cur,
        );
      }
    } catch (e) {
      if (isStatus(e, 401)) redirectToLogin();
    }
  }, [load, maybePrefill, redirectToLogin]);

  // 别人在改时每隔一个心跳的时间看一次（Annie 2026-10-15 看过预览：对方存完就能改）。
  const lockPollS = lock.timing.heartbeat_every_s;
  useEffect(() => {
    if (!readOnlyText) return;
    const id = setInterval(() => void recheckLock(), lockPollS * 1000);
    return () => clearInterval(id);
  }, [readOnlyText, recheckLock, lockPollS]);

  /**
   * 进 Send 时还有没存的车 ⇒ 弹窗（send-unsaved-dialog）。wait = 正在读 / 正在存，等完再看；show = 弹着。
   * 已经在 Send 上才出现的没存改动不弹（黄条照旧写着）。只读、别人在改、编辑已结束：自己存不了，不弹。
   */
  const canFix = !viewOnly && !readOnlyText && !endedText;
  useEffect(() => {
    if (sendAsk !== "wait" || !day || loading || busy || anyUnitBusy) return;
    setSendAsk(canFix && unsavedCars.length ? "show" : null);
  }, [sendAsk, day, loading, busy, anyUnitBusy, canFix, unsavedCars]);

  async function goTo(date: string) {
    setNotice(null);
    setFollow(null);
    setLoading(true);
    lock.clearEnded();
    await lock.release();
    try {
      if (await load(date, { sync: true })) {
        await maybePrefill(date);
        if (tabRef.current === "send") setSendAsk("wait");
      }
    } finally {
      setLoading(false);
    }
  }

  function requestGo(date: string) {
    // 日期框边打字边触发 change（年份打到一半是 0202-…）：没打完的年份不跳。
    if (!day || !isYmd(date) || date < "2000-01-01" || date === day.run_date)
      return;
    if (pendingSave) setPending({ kind: "leave", to: date });
    else void goTo(date);
  }

  /** 换标签：只换显示（两边都留着，没存的改动、拉过的名单都在），地址里记 ?tab=。 */
  /** 步骤框下面 CCL 通知的「Review changes ↓」：回到 Assign、把收起的 Apply changes 卡打开，滚过去闪 2 秒。 */
  function reviewCclChanges() {
    if (tab !== "assign") switchTab("assign");
    setBanner("revision");
    setRevisionLater(false);
    requestAnimationFrame(() =>
      document
        .getElementById("ccl-apply-card")
        ?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
    if (flashCclTimerRef.current) clearTimeout(flashCclTimerRef.current);
    setFlashCcl(true);
    flashCclTimerRef.current = setTimeout(() => setFlashCcl(false), 2000);
  }

  function switchTab(next: Tab) {
    setTab(next);
    // 每次进 Send 都看一遍有没有没存的车（已经在 Send 上再点一次也算）。
    setSendAsk(next === "send" ? "wait" : null);
    const url = new URL(window.location.href);
    if (next === "send") url.searchParams.set("tab", "send");
    else url.searchParams.delete("tab");
    replaceUrl(url);
  }

  function focusRow(idx: number, field?: string) {
    // 存的时候缺司机 / 服务端点名哪一行：行在 Assign 里，先切回去，显示出来以后再滚。
    if (tab !== "assign") {
      switchTab("assign");
      setTimeout(() => scrollToRow(idx, field), 0);
      return;
    }
    scrollToRow(idx, field);
  }

  /** G308：Schedule check「N orders in Need a look」的 Fix：切到 Send，等那一块画出来再滚过去、闪黄 2 秒。 */
  function goNeedLook() {
    if (tab !== "send") switchTab("send");
    let tries = 0;
    const go = () => {
      const el = document.querySelector<HTMLElement>(
        '#panel-send [aria-label="Need a look"]',
      );
      if (!el || !el.offsetParent) {
        if (++tries < 60) setTimeout(go, 150);
        return;
      }
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.style.boxShadow = "0 0 0 3px #f5c518";
      setTimeout(() => {
        el.style.boxShadow = "";
      }, 2000);
    };
    setTimeout(go, 0);
  }

  /** G308 补：Schedule check 里 Farm out 车那一条的 Fix：打开那个团的 Farm out 名单，滚过去、闪黄，光标到第一个没选的酒店。 */
  function goFarm(f: { mid: number; label: string }) {
    if (tab !== "assign") switchTab("assign");
    setSeatOpen((o) => ({ mid: f.mid, n: (o?.n ?? 0) + 1 }));
    let tries = 0;
    const go = () => {
      const box = document.querySelector<HTMLElement>(
        `[data-farm-out-guests="${f.mid}:${CSS.escape(f.label)}"]`,
      );
      if (!box || !box.querySelector("table")) {
        if (++tries < 60) setTimeout(go, 150);
        return;
      }
      box.scrollIntoView({ behavior: "smooth", block: "center" });
      box.style.boxShadow = "0 0 0 3px #f5c518";
      setTimeout(() => {
        box.style.boxShadow = "";
      }, 2000);
      // 全站下拉（SelectMenu）：酒店下拉是 button[data-select-menu]，值在 value / data-value 上。
      const empty = [
        ...box.querySelectorAll<HTMLButtonElement>(
          '[data-select-menu][aria-label^="Pick-up hotel"]',
        ),
      ].find((x) => x.value === "");
      empty?.focus({ preventScroll: true });
    };
    setTimeout(go, 0);
  }

  /**
   * Send 红框的 Fix it（Annie 12-24「点击fix it直接跳到assign页面红字提醒那里」）：切到 Assign，滚到这一轮卡片上的红字行、闪黄 2 秒；
   * 红字行已经没了（页面上加了那家酒店、还没存）⇒ 滚到这一轮的卡片（goSection）。
   */
  function goNoCar(round: string) {
    if (tab !== "assign") switchTab("assign");
    let tries = 0;
    const go = () => {
      const el = document.querySelector<HTMLElement>(
        `[data-relay-nocar="${CSS.escape(round)}"]`,
      );
      if (!el || !el.offsetParent) {
        if (++tries < 20) setTimeout(go, 150);
        else goSectionRef.current(secOf({ shift: round, manifest_id: null }));
        return;
      }
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.style.boxShadow = "0 0 0 3px #f5c518";
      setTimeout(() => {
        el.style.boxShadow = "";
      }, 2000);
    };
    setTimeout(go, 0);
  }

  /** G308 补：Schedule check 的 Fix 滚到页面上某一块（Not on a bus），闪黄 2 秒。 */
  function goTarget(selector: string) {
    if (tab !== "assign") switchTab("assign");
    let tries = 0;
    const go = () => {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el || !el.offsetParent) {
        if (++tries < 40) setTimeout(go, 150);
        return;
      }
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.style.boxShadow = "0 0 0 3px #f5c518";
      setTimeout(() => {
        el.style.boxShadow = "";
      }, 2000);
    };
    setTimeout(go, 0);
  }

  function scrollToRow(idx: number, field?: string) {
    const el = document.querySelector<HTMLElement>(`.vrow[data-idx="${idx}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    // Schedule check 的 Fix：这台车框闪黄 2 秒。
    el.style.boxShadow = "0 0 0 3px #f5c518";
    // 两秒内又跳到同一台：旧的计时不能把新的黄框关掉。
    clearTimeout(Number(el.dataset.flash));
    el.dataset.flash = String(
      window.setTimeout(() => {
        el.style.boxShadow = "";
      }, 2000),
    );
    if (field)
      el.querySelector<HTMLElement>(`[data-f="${field}"]`)?.focus({
        preventScroll: true,
      });
  }

  /**
   * Step 1 团卡片上的 Assign Bus：滚到 Step 2 里这个团的那一块、闪 2 秒（同旧页面 dispatch:assign-bus）。
   * 这个团今天没有块（停用了、没排）⇒ 滚到 Step 2 开头。
   */
  function assignBus(manifestId: number) {
    goSection(secOf({ shift: META.bus_tour_shift, manifest_id: manifestId }));
  }

  /** 滚到 Step 2 里某一块（团 / Relay 轮次，key 是 secOf）并闪 2 秒；Schedule check 的 Fix 也用它。 */
  function goSection(key: string, unfolded = false) {
    const sec = document.querySelector<HTMLElement>(
      `[data-sec="${CSS.escape(key)}"]`,
    );
    // 没客人的团收起来了（hidden 里滚不过去）：先展开，画出来以后再滚。
    if (sec?.closest("[hidden]") && tab === "assign" && !unfolded) {
      setShowEmpty(true);
      setTimeout(() => goSection(key, true), 0);
      return;
    }
    (sec ?? document.getElementById("step2"))?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
    if (!sec) return;
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    setFlashSec(key);
    flashTimerRef.current = setTimeout(() => setFlashSec(null), 2000);
  }

  const goSectionRef = useRef(goSection);
  goSectionRef.current = goSection;

  /**
   * 跳到一台没存的车（Send 黄条的车链接 / Back to Assign / 红字里的团名 / Next unsaved vehicle ›）：
   * 不在 Assign 就先切过去；滚到车、闪黄框 2 秒、光标放到改过的第一格（或后端点名那格）。删掉的车跳到它的团。
   */
  function goVehicle(v: UnsavedVehicle | null) {
    if (!v) return;
    const go = () =>
      v.idx != null ? scrollToRow(v.idx, v.field) : goSectionRef.current(v.sec);
    if (tab !== "assign") {
      switchTab("assign");
      setTimeout(go, 0);
      return;
    }
    go();
  }

  /** Hoover 自动发提示里的「Go to Bus 1840 ›」：切到 Assign、滚到那台车、光标放到缺的那一格；没有车就到这个团。 */
  function goAutoCar(go: AutoGo, tour: number | null) {
    if ("vehicle" in go) return goVehicle(go.vehicle);
    const idx =
      go.carId === null ? -1 : rows.findIndex((r) => r.id === go.carId);
    if (idx >= 0) return focusRow(idx, go.field);
    if (tab !== "assign") switchTab("assign");
    setTimeout(
      () =>
        goSectionRef.current(
          secOf({ shift: META.bus_tour_shift, manifest_id: tour }),
        ),
      0,
    );
  }

  /**
   * 点了 Completed（Annie 2026-10-15）：重读 Step 1 的卡片（拿到谁、几点），滚到最上面的步骤条、② Send 闪 2 秒。
   * 不切过去、不发东西：要不要现在发由 staff 自己决定。
   */
  function completed() {
    setDoneTick((t) => t + 1);
    document
      .getElementById("dispatch-steps")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (flashSendTimerRef.current) clearTimeout(flashSendTimerRef.current);
    setFlashSend(true);
    flashSendTimerRef.current = setTimeout(() => setFlashSend(false), 2000);
  }

  /**
   * 红卡按了 Keep 的车：存之前先逐张 POST /api/dispatch/ccl-keep（用 GET day 的 id，存会重写 id；同一个 edit_token）。
   * 400 = 这张卡在后端已经不红（别人刚 Keep / 换了车），无害，照常存；409 / 401 / 别的错往外抛，走存的那套处理（锁框、红字）。
   */
  async function postKeeps(date: string, rows: DispatchRow[]) {
    for (const id of keepRowIds(rows)) {
      try {
        await keepCclRemoved(date, id, lock.token());
      } catch (e) {
        if (isStatus(e, 400)) continue;
        throw e;
      }
    }
  }

  /**
   * 存这一天（自动保存、点 Completed 前都走这里；Annie 2026-10-15 去掉了 Save schedule 键）。存好返回 true。
   * 补开的空车不存（重读后按人数自己再开）。缺司机 / 服务端拒：不跳、不滚，原因写在底下的条上，标红那几行。
   */
  async function save(): Promise<boolean> {
    if (viewOnly || !day || busy || unitBusyRef.current.size) return false;
    const toSave = withoutAutoWindows(rows);
    const date = day.run_date;
    // 没动过手也可能要存（点 Completed 时 CCL 预填的车）：存之前占住（G71）。
    const got = await lock.ensure();
    if (got.kind !== "ok") {
      await lockFailed(got, date);
      return false;
    }
    setBusy(true);
    setActionError(null);
    try {
      await postKeeps(date, toSave);
      const j = await saveDispatchDay(date, toSave, cclImportId, lock.token());
      // 存好服务器就放开了。
      lock.forget();
      setFollow(hasFollowNews(j.driver_follow) ? j.driver_follow! : null);
      if (!(await load(date))) return false;
      const names = j.typed_names ?? [];
      // Farm out 车被删 / 取消 / 换了合作公司：只在客人已经收过通知时才说一句（不自动补发）。
      const foNotified = j.farm_out?.already_notified ?? [];
      const moved = reletteredText(j.farm_out_relettered);
      flashSaved(
        `All changes saved · ${savedTime()}${
          names.length && j.typed_alert === "sent"
            ? `. Annie was emailed to add ${names.join(", ")} to Human Resource.`
            : ""
        }${moved ? `. ${moved}` : ""}`,
      );
      if (
        names.length &&
        (j.typed_alert === "failed" || j.typed_alert === "not_set_up")
      ) {
        setNotice({
          tone: "warn",
          text: `Saved. The email to Annie about ${names.join(", ")} (not in Human Resource) could not be sent. Please tell Annie.`,
        });
      }
      if (
        foNotified.length &&
        !(
          names.length &&
          (j.typed_alert === "failed" || j.typed_alert === "not_set_up")
        )
      ) {
        setNotice({
          tone: "warn",
          text: `Saved. A farm out was taken back for ${foNotified.join(", ")}, and the guest already received a farm out notice. Nothing was re-sent — contact ${foNotified.length === 1 ? "the guest" : "the guests"} yourself.`,
        });
      }
      await maybePrefill(date);
      return true;
    } catch (e) {
      if (isStatus(e, 401)) {
        redirectToLogin();
        return false;
      }
      // 409（G71）：别人在改 / 自己的编辑已结束。照原文显示，页面变只读。
      if (isStatus(e, 409)) {
        lock.forget();
        setEditEnded(describeError(e));
        return false;
      }
      setActionError(
        e instanceof TypeError
          ? "Not saved: could not reach the server. Check your connection; it saves again when you change something."
          : `Not saved: ${describeError(e)}`,
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  const saveRef = useRef(save);
  saveRef.current = save;
  /**
   * Assign 顶上统计条旁的 Relay List 键（置顶 70，Annie 2026-11-03「Relay List  动手」）：新标签打开这天的 Relay list，
   * 有没存的改动先问要不要存（只读的人不存，直接看已保存的）。Send 页原来的 📋 Relay list 键拿掉（题 2 B）。
   */
  const relayList = useRelayListOpener({
    date: day?.run_date ?? "",
    dirty: unsaved,
    cars: unsavedCars,
    onSave: viewOnly ? undefined : () => saveRef.current(),
  });

  /**
   * 只存一个单元（Annie 2026-10-18「动手」；后端 POST /api/dispatch/section）：这个单元所有的车整块替换，
   * 别的单元的行和没存的改动都不碰（所以不重读整天，只换这一块的行 id、已存的底稿和版本）。只锁正在存的单元。
   * 缺司机的前端先挡（后端放宽落地后去掉）；服务端拒绝就把原文写在这个单元的标题下面。
   */
  async function saveUnit(unit: string, auto = false): Promise<boolean> {
    const cur = stateRef.current;
    const d = cur.day;
    if (
      viewOnly ||
      !d ||
      busy ||
      loading ||
      stale ||
      unitBusyRef.current.has(unit)
    )
      return false;
    // 打开的是 CCL 预填的一天：按单元存不会把这份 CCL 记成「已采用」，所以第一次存还是整天存。
    if (cclImportId != null) {
      const ok = await save();
      if (ok) markSaved([...new Set(stateRef.current.rows.map(unitOf))], auto);
      return ok;
    }
    const date = d.run_date;
    const toSave = unitRowsOf(cur.rows, unit);
    const got = await lock.ensure();
    if (got.kind !== "ok") {
      await lockFailed(got, date);
      return false;
    }
    unitBusyRef.current.add(unit);
    setUnitBusy((b) => ({ ...b, [unit]: true }));
    setUnitError((e) => omitKey(e, unit));
    setRowErrors((e) => omitKey(e, unit));
    try {
      await postKeeps(date, toSave);
      const j = await saveDispatchSection(date, unit, toSave, lock.token());
      const latest = stateRef.current;
      if (latest.day?.run_date !== date) return true;
      if (j.ids.length !== toSave.length) {
        // 后端回的行数对不上：不猜，整天重读。
        await load(date);
        return true;
      }
      // G388：后端存的时候可能换了字母（Farm out 撞字母、1 台我们的车配空字母）；按同一条规则在页面上改好，不重读整天。
      const savedRows = settleBusLetters(
        toSave.map((r, i) => cloneRow({ ...r, id: j.ids[i] })),
        META.bus_tour_shift,
        META.bus_labels,
      );
      // 只记后端换过字母的那几台：存的那一两秒里 staff 又改的字母不盖掉。
      const letterOf = new Map(
        savedRows.flatMap((r, i) =>
          r.bus_label !== toSave[i].bus_label
            ? [[r.id, r.bus_label] as const]
            : [],
        ),
      );
      // 存的那一两秒里这一块又被改了（加 / 删 / 改了某台车）：不拿存之前的样子盖回去，
      // 只把行 id 换成存好的新 id（按旧 id 对），改的内容留着、Save 照旧是蓝的。
      const unitNow = latest.rows.filter(
        (r) => unitOf(r) === unit && !isAutoWindow(r),
      );
      const untouched =
        unitNow.length === toSave.length &&
        unitNow.every((r, i) => r === toSave[i]);
      const newId = new Map<number, number>();
      toSave.forEach((r, i) => {
        if (r.id != null) newId.set(r.id, j.ids[i]);
      });
      let k = 0;
      const nextRows = latest.rows.map((r) =>
        unitOf(r) !== unit || isAutoWindow(r)
          ? r
          : // 存好了：Apply CCL 留下的「Changed by CCL / not matched」说明去掉（Annie「staff保存后提示就消失」）。
            clearCclNotes([
              untouched
                ? (savedRows[k++] ?? r)
                : r.id != null && newId.has(r.id)
                  ? {
                      ...r,
                      id: newId.get(r.id)!,
                      bus_label: letterOf.has(newId.get(r.id)!)
                        ? (letterOf.get(newId.get(r.id)!) ?? null)
                        : r.bus_label,
                    }
                  : r,
            ])[0],
      );
      const nextBase = [
        ...latest.base.filter((r) => unitOf(r) !== unit),
        ...savedRows.map(cloneRow),
      ];
      const nextDay = { ...latest.day, version: j.version };
      stateRef.current = {
        ...latest,
        rows: nextRows,
        base: nextBase,
        day: nextDay,
      };
      setRows(nextRows);
      setBase(nextBase);
      setDay(nextDay);
      delete unitFailRef.current[unit];
      // 这个团的客人后端重新分过车了；Relay 面板、Step 1 卡片跟着重读（同整天保存后）。
      setManifestVersion((v) => v + 1);
      setFollow(hasFollowNews(j.driver_follow) ? j.driver_follow! : null);
      const names = j.typed_names ?? [];
      const foNotified = j.farm_out?.already_notified ?? [];
      const moved = reletteredText(j.farm_out_relettered);
      flashSaved(
        `${auto ? `Auto-saved ${savedTime()}` : `All changes saved · ${savedTime()}`}${moved ? `. ${moved}` : ""}`,
      );
      markSaved([unit], auto);
      if (
        names.length &&
        (j.typed_alert === "failed" || j.typed_alert === "not_set_up")
      ) {
        setNotice({
          tone: "warn",
          text: `Saved. The email to Annie about ${names.join(", ")} (not in Human Resource) could not be sent. Please tell Annie.`,
        });
      } else if (foNotified.length) {
        setNotice({
          tone: "warn",
          text: `Saved. A farm out was taken back for ${foNotified.join(", ")}, and the guest already received a farm out notice. Nothing was re-sent — contact ${foNotified.length === 1 ? "the guest" : "the guests"} yourself.`,
        });
      }
      return true;
    } catch (e) {
      if (isStatus(e, 401)) {
        redirectToLogin();
        return false;
      }
      // 409（G71）：别人在改 / 自己的编辑已结束。照原文显示，页面变只读。
      if (isStatus(e, 409)) {
        lock.forget();
        setEditEnded(describeError(e));
        return false;
      }
      setUnitError((er) => ({
        ...er,
        [unit]:
          e instanceof TypeError
            ? "Not saved: could not reach the server. Check your connection, then press Save again."
            : `Not saved: ${describeError(e)}`,
      }));
      // 「Row N:」是这次送去的这个单元的第 N 台车（后端 services/dispatch.py 一律 f"Row {i + 1}: …"）：
      // 用 toSave 对成那台车存下来，页面后来再改、行序变了也不会对错。10 分钟自动保存失败也走这里。
      const re =
        e instanceof TypeError ? null : rowErrorOf(describeError(e), toSave);
      if (re) setRowErrors((er) => ({ ...er, [unit]: re }));
      return false;
    } finally {
      unitBusyRef.current.delete(unit);
      setUnitBusy((b) => omitKey(b, unit));
    }
  }
  const saveUnitRef = useRef(saveUnit);
  saveUnitRef.current = saveUnit;

  function markSaved(units: string[], auto: boolean) {
    const at = savedTime();
    setUnitSaved((m) => {
      const next = { ...m };
      for (const u of units) next[u] = { auto, at };
      return next;
    });
  }

  // 自动保存（Annie 2026-10-15；2026-10-18 退成后备；2026-10-29 改成 10 分钟）：staff 改了没存、页面 10 分钟没有活动，
  // 才把没存的单元一个个存掉（同一个 POST /api/dispatch/section）。存不上的同一份不再重试，staff 再改才试。
  const autosaveBlocked =
    busy || anyUnitBusy || loading || stale || !!readOnlyText || !!endedText;
  const lastChangeRef = useRef(0);
  useEffect(() => {
    lastChangeRef.current = Date.now();
  }, [rows]);
  useEffect(() => {
    const touch = () => {
      lastChangeRef.current = Date.now();
    };
    for (const e of ACTIVITY_EVENTS)
      window.addEventListener(e, touch, { passive: true, capture: true });
    return () => {
      for (const e of ACTIVITY_EVENTS)
        window.removeEventListener(e, touch, { capture: true });
    };
  }, []);
  useEffect(() => {
    if (!pendingSave || autosaveBlocked) return;
    const key = JSON.stringify(rows);
    // 每 250ms 看一次停手够不够久（不用一次性的 setTimeout：检查脚本中途改等待时间也能马上生效）。
    const id = setInterval(() => {
      if (Date.now() - lastChangeRef.current < autosaveDelay()) return;
      clearInterval(id);
      void (async () => {
        // 打开的是 CCL 预填的一天：只有整天保存才会把这份 CCL 记成「已采用」，所以照旧整天存。
        if (cclImportId != null) {
          if (key === lastFailRef.current) return;
          if (await saveRef.current())
            markSaved([...new Set(stateRef.current.rows.map(unitOf))], true);
          else lastFailRef.current = JSON.stringify(stateRef.current.rows);
          return;
        }
        const { rows: now, base: was } = stateRef.current;
        const units = new Set([...now, ...was].map(unitOf));
        for (const u of units) {
          const cur = stateRef.current;
          if (!unitDirty(cur.base, cur.rows, u)) continue;
          if (
            unitFailRef.current[u] === JSON.stringify(unitRowsOf(cur.rows, u))
          )
            continue;
          if (!(await saveUnitRef.current(u, true)))
            unitFailRef.current[u] = JSON.stringify(
              unitRowsOf(stateRef.current.rows, u),
            );
        }
      })();
    }, 250);
    return () => clearInterval(id);
  }, [rows, pendingSave, autosaveBlocked, cclImportId]);

  async function copy(): Promise<ActionResult> {
    if (viewOnly || !day?.copy_from) return { status: "ok" };
    const date = day.run_date;
    const got = await lock.ensure();
    if (got.kind !== "ok") {
      setPending(null);
      await lockFailed(got, date);
      return { status: "ok" };
    }
    setBusy(true);
    setActionError(null);
    try {
      const j = await copyDispatchDay(date, day.copy_from, lock.token());
      lock.forget();
      setFollow(hasFollowNews(j.driver_follow) ? j.driver_follow! : null);
      setPending(null);
      if (await load(date)) {
        const lines: string[] = [];
        if (j.dropped) {
          lines.push(
            j.dropped === 1
              ? "1 hotel was left out - it is no longer active."
              : `${j.dropped} hotels were left out - they are no longer active.`,
          );
        }
        if (j.dropped_expired) {
          lines.push(
            j.dropped_expired === 1
              ? "1 vehicle was left out: its driver's license will have expired by this day. Assign its hotels to another driver."
              : `${j.dropped_expired} vehicles were left out: their drivers' licenses will have expired by this day. Assign their hotels to other drivers.`,
          );
        }
        if (j.dropped_deleted) {
          lines.push(
            j.dropped_deleted === 1
              ? "1 vehicle was left out: its driver was removed from Human Resource. Add a vehicle for its hotels with another driver."
              : `${j.dropped_deleted} vehicles were left out: their drivers were removed from Human Resource. Add vehicles for their hotels with other drivers.`,
          );
        }
        if (j.dropped_farm_out) {
          lines.push(
            j.dropped_farm_out === 1
              ? "1 farm out car was not copied. Add it again if you need it."
              : `${j.dropped_farm_out} farm out cars were not copied. Add them again if you need them.`,
          );
        }
        // 旧页面什么都没丢时一声不吭；这里说一句。
        setNotice({
          tone: lines.length ? "warn" : "ok",
          text: `Copied ${fmtShort(day.copy_from)}: ${j.saved} vehicle${j.saved === 1 ? "" : "s"}.${lines.length ? ` ${lines.join(" ")}` : ""}`,
        });
        await maybePrefill(date);
      }
      return { status: "ok" };
    } catch (e) {
      if (isStatus(e, 401)) {
        redirectToLogin();
        return { status: "redirecting" };
      }
      // 409（G71）：同 Save。
      if (isStatus(e, 409)) {
        lock.forget();
        setPending(null);
        setEditEnded(describeError(e));
        return { status: "ok" };
      }
      return {
        status: "error",
        message:
          e instanceof TypeError
            ? "Could not reach the server. Check your connection and try again - nothing was changed."
            : describeError(e),
      };
    } finally {
      setBusy(false);
    }
  }

  /** 改版的 Apply：只改 CCL 说了算的（司机、导游、车；Bus 字母不改）；加 / 去掉车。不存。 */
  function applyRevision() {
    if (!prefill?.changes) return;
    const byId = new Map(
      rows.filter((r) => r.id != null).map((r) => [r.id, cloneRow(r)]),
    );
    const drop = new Set<number>();
    const added: DispatchRow[] = [];
    for (const c of prefill.changes) {
      if (c.kind === "removed") {
        // 后端 32（Annie 2026-11-27「Q1选B，Q2选A，动手」）：CCL 去掉的车一律留着、整张卡标红，staff 删掉或换车号。
        // 旧后端不带 kept：G300 有备注的车整台留着，其余照旧删。
        // not_in_ccl（staff 自己加的、CCL 从没有过）：留着、不红。
        if (keepsRemovedRed(c)) {
          const r = byId.get(c.row_id);
          if (r) r.ccl_removed = true;
        } else if (!keepsRemoved(c)) drop.add(c.row_id);
        continue;
      }
      const n = prefill.rows[c.ccl_row];
      if (c.kind === "added") {
        // CCL 又把留着的红卡加回来、后端还当 added 发（契约 ③ 是 changed）：不另加一张，红卡变回普通卡，
        // 司机 / 导游照 CCL；Bus 字母、酒店、备注不动。同一块、同一台车才算。
        const back = [...byId.values()].find(
          (r) =>
            r.ccl_removed &&
            r.vehicle_id != null &&
            r.vehicle_id === n.vehicle_id &&
            secOf(r) === secOf(n),
        );
        if (back) {
          Object.assign(back, {
            driver_hr_id: n.driver_hr_id,
            driver_typed_name: n.driver_typed_name,
            driver_name: null,
            guide_hr_id: n.guide_hr_id,
            guide_typed_name: n.guide_typed_name,
            guide_name: null,
            ccl: n.ccl,
            ccl_removed: false,
          });
          continue;
        }
        added.push(cloneRow(n));
        continue;
      }
      const r = byId.get(c.row_id);
      if (!r) continue;
      // 换掉的格子框下面写「Changed by CCL: was …」，存成功就去掉（Annie「只替换并在下面标注改了什么，staff保存后提示就消失」）。
      const changed: { field: string; was: string | null }[] = [];
      for (const f of c.fields) {
        if (f === "driver" || f === "guide" || f === "vehicle") {
          const was = L ? fieldShown(r, f, L) : null;
          const now = L ? fieldShown(n, f, L) : null;
          if (was !== now || !L) changed.push({ field: f, was });
        }
        if (f === "driver")
          Object.assign(r, {
            driver_hr_id: n.driver_hr_id,
            driver_typed_name: n.driver_typed_name,
            driver_name: null,
          });
        else if (f === "guide")
          Object.assign(r, {
            guide_hr_id: n.guide_hr_id,
            guide_typed_name: n.guide_typed_name,
            guide_name: null,
          });
        else if (f === "vehicle") r.vehicle_id = n.vehicle_id;
        // CCL 不改 Bus 字母（Annie 2026-11-27 晚：车号就是派车，字母不算条件；后端 32 aabf8c12 不再发 bus_label）。
        // 旧后端万一还发，照样不动字母。
      }
      r.ccl = n.ccl;
      // CCL 写了、但空着或对不上的格子（Annie Q3「用A吧」）：存着的不动，框下面写橙字。
      // 后端只在 pending 的改版里带 unmatched，GET day 不带 ⇒ 存了 / 重开就没了。
      const um = (c.unmatched ?? []).filter((u) => !c.fields.includes(u.field));
      if (um.length) r.ccl_unmatched = um.map((u) => ({ ...u }));
      else delete r.ccl_unmatched;
      if (changed.length) r.ccl_changed = changed;
      else delete r.ccl_changed;
      // CCL 又把这台车加回来（后端 32 发 changed）：变回普通卡。
      if (r.ccl_removed) r.ccl_removed = false;
    }
    const next = rows
      .map((r) => (r.id != null && byId.has(r.id) ? byId.get(r.id)! : r))
      .filter((r) => !(r.id != null && drop.has(r.id)))
      .concat(added);
    // 页面上原来没有没存的、Apply 完也没有要存的 ⇒ 没有 Save 可按：直接整天存一次，记下这份 CCL 已处理。
    // 原来就有没存的改动：那些单元的 Save 是蓝的，按了照样整天存（cclImportId 有值），不在这里替 staff 存。
    const nothingToSave =
      !unsaved && countChanges(base, withoutAutoWindows(next)) === 0;
    if (!nothingToSave) edit(next);
    setCclImportId(prefill.import_id);
    setBanner("none");
    setRevisionLater(false);
    if (nothingToSave) setCclAckPending(true);
  }
  // 等 cclImportId 进了 save() 再存（save 读的是这一轮渲染的 cclImportId）。
  useEffect(() => {
    if (!cclAckPending || cclImportId == null) return;
    setCclAckPending(false);
    void saveRef.current();
  }, [cclAckPending, cclImportId]);

  function addVehicle(shift: string, tour: number | null, order?: string) {
    if (!L) return;
    edit([
      ...rows,
      // 后端 pt-typed-hotel §3：加在订单卡下面的新车带出这张单的接客酒店。
      applyPickupSuggest(
        cloneRow({
          shift,
          manifest_id: shift === META.bus_tour_shift ? tour : null,
          location_ids: L.defaultStops(shift, tour),
          // G82：后端认订单号时，Private 新车明确写上（加在订单卡下面 = staff 指定）。
          ...(shift === "private_tour" && day?.private_orders
            ? {
                order_number: order ?? null,
                order_number_set_by_staff: !!order,
              }
            : {}),
        }),
        day?.private_orders,
      ),
    ]);
  }

  /**
   * 第 2 轮「Copy 1st Round」（Annie 2026-10-14，后端 7c）：把第 1 轮每台车（车、司机、停的酒店）复制成第 2 轮的新行，
   * 只改页面、没存；staff 再改、照常 Save（整天覆盖，接口不变）。
   * 第 2 轮还没有车、或者只有什么都没填的空车时给（Annie 10-14：空车也算没排），空车被复制的车换掉；排过一点的车不盖掉。
   */
  function canCopyFirstRound(target: string): boolean {
    return (
      rows.some((r) => r.shift === META.relay_shifts[0]) &&
      rows.filter((r) => r.shift === target).every(isBlankRow)
    );
  }

  function copyFirstRound(target: string) {
    if (!canCopyFirstRound(target)) return;
    const first = rows.filter((r) => r.shift === META.relay_shifts[0]);
    edit([
      ...rows.filter((r) => r.shift !== target),
      ...first.map((r) =>
        cloneRow({ ...r, id: null, shift: target, ccl: null }),
      ),
    ]);
  }

  /** Send 页第 2 轮的 Copy 1st Round：复制完切回 Assign，让人看过、Save 了再回 Send（自动重取）。 */
  function copyFirstRoundFromSend() {
    copyFirstRound(META.relay_shifts[1]);
    switchTab("assign");
    setNotice({
      tone: "ok",
      text: "Copied the 1st Round cars into the 2nd Round. Check them; once they are saved, go back to Send: the guests load again.",
    });
  }

  if (forbidden) {
    return (
      <Shell>
        <Panel>
          <p className="font-medium text-stone-800">Staff access required</p>
        </Panel>
      </Shell>
    );
  }

  const today = day?.today ?? "";
  const tag = day
    ? day.run_date === today
      ? "Today"
      : day.run_date === shiftYmd(today, 1)
        ? "Tomorrow"
        : ""
    : "";
  /** 换日期、Send 标签、挪座位：别人在改时照样能用（只看、不改排车）。 */
  const navDisabled = !day || busy || loading || stale;
  const hasUnitError = Object.keys(unitError).length > 0;
  /** 单元标题行的保存区要的东西；只锁正在存的这个单元。 */
  const unitSaveState = (unit: string) => ({
    dirty: unitDirty(base, rows, unit),
    saving: !!unitBusy[unit],
    error: unitError[unit] ?? null,
    saved: unitSaved[unit] ?? null,
    disabled:
      viewOnly ||
      navDisabled ||
      !!readOnlyText ||
      !!endedText ||
      lock.acquiring,
    onSave: () => void saveUnit(unit),
  });
  /** 没存的车（按 rows 下标）→ 车卡里的说明行（黄：改了什么；红：后端退回的原话）。 */
  const carByIdx = new Map(
    unsavedCars.flatMap((v) => (v.idx != null ? [[v.idx, v] as const] : [])),
  );
  const carNote = (i: number) => {
    const v = carByIdx.get(i);
    const note = v ? (
      <VehicleNote
        v={v}
        next={nextAfter(unsavedCars, v)}
        onGo={goVehicle}
        flush={isRelay(rows[i].shift)}
      />
    ) : undefined;
    const row = rows[i];
    if (
      row.shift !== META.bus_tour_shift ||
      row.farm_out ||
      !day ||
      !autoPull?.pull.hoover_auto ||
      autoPull.date !== day.run_date
    )
      return note;
    return (
      <HooverCardNote
        input={{
          pull: autoPull.pull,
          date: day.run_date,
          tour: row.manifest_id,
          id: row.id,
          missing: {
            driver: !hasDriver(row),
            guide: !(row.guide_hr_id || row.guide_typed_name),
            bus: !row.vehicle_id,
          },
          unsaved: v,
          redCard: isCclRemoved(row),
        }}
        next={v ? nextAfter(unsavedCars, v) : null}
        onGo={goVehicle}
      >
        {note}
      </HooverCardNote>
    );
  };
  /** 团标题下：这一块删掉的车。 */
  const removedNotes = (sec: string) =>
    unsavedCars
      .filter((v) => v.kind === "removed" && v.sec === sec)
      .map((v) => (
        <RemovedNote
          key={v.key}
          v={v}
          next={nextAfter(unsavedCars, v)}
          onGo={goVehicle}
        />
      ));
  /** 改排车的控件：再加上别人在改 / 编辑已结束 / 正在占（G71）。 */
  const disabled =
    viewOnly || navDisabled || !!readOnlyText || !!endedText || lock.acquiring;

  return (
    <ViewOnly.Provider value={viewOnly}>
      <CclKeepContext.Provider value={canKeep}>
        <Shell gutter={checkOpen}>
          {/* 照旧页面 `.dhead`：日期是这一页的主标题（深底上，白字），右边换日期。 */}
          {/* 置顶 115 题 8 A（Annie「114，115，107全选A。动手」）：手机上大标题并进日期那一行——日期框本来就写着日期，
            大字收起，i 和 TOMORROW 跟在 ‹ 日期 › Today 后面。电脑版不变。 */}
          <header className="mb-4 flex flex-wrap items-start justify-between gap-[18px] max-sm:mb-3 max-sm:items-center max-sm:justify-start max-sm:gap-1">
            <div className="max-sm:order-2 max-sm:flex-none">
              <h1 className="m-0 flex flex-wrap items-center gap-3 text-[29px] leading-[1.12] font-bold tracking-[-.02em] text-white max-sm:flex-nowrap max-sm:gap-1 max-sm:text-[22px]">
                <span>
                  <span data-day-title className="max-sm:hidden">
                    {day ? fmtLong(day.run_date) : " "}
                  </span>
                  {viewOnly ? null : headInfo.button}
                </span>
                {tag ? (
                  <span className="tag-glow relative -top-0.5 rounded-full border border-[rgba(59,130,246,.35)] bg-[rgba(59,130,246,.18)] px-2.5 py-1 text-[11px] font-bold tracking-[.05em] text-[#93c5fd] uppercase [--g:#3b82f6] max-sm:top-0 max-sm:px-1.5 max-sm:py-0.5 max-sm:text-[9.5px] max-sm:tracking-normal">
                    {tag}
                  </span>
                ) : null}
              </h1>
              {/* 原来写「Saving sends nothing…」；分步以后照后端 G29 第 7 条改成按步骤说；10-07 拆成两个标签。 */}
              {/* Annie 2026-10-15：这句改黄色（琥珀，同步骤条当前块）。 */}
              {viewOnly ? null : (
                <p
                  className={cn(
                    "mt-1.5 mb-0 text-[13.5px] text-[#fbbf24]",
                    headInfo.hide,
                  )}
                >
                  Assign the buses, drivers and hotels, then Send: driver texts
                  first, then guests&rsquo; morning pickup texts.
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 max-sm:contents">
              <button
                type="button"
                aria-label="Previous day"
                disabled={navDisabled}
                onClick={() => day && requestGo(shiftYmd(day.run_date, -1))}
                className={DNAV}
              >
                ‹
              </button>
              <input
                type="date"
                aria-label="Day"
                disabled={navDisabled}
                value={day?.run_date ?? ""}
                onChange={(e) => e.target.value && requestGo(e.target.value)}
                className={DPICK}
              />
              <button
                type="button"
                aria-label="Next day"
                disabled={navDisabled}
                onClick={() => day && requestGo(shiftYmd(day.run_date, 1))}
                className={DNAV}
              >
                ›
              </button>
              <button
                type="button"
                disabled={navDisabled}
                onClick={() => requestGo(today)}
                className={BTN_GHOST}
              >
                Today
              </button>
              {/* 置顶 21（Annie 2026-10-30「让前端加入口」）：Driver / Guide page preview 两个链接。
                Annie 2026-11-19「把这两个preview链接改成所有人可见」「司机基本都是CCL派的，他们可以看关于车和司机的所有信息」：
                能开 Dispatch 的人都出（staff、只看账号、CCL partner），后端 /driver/preview、/guide/preview 改成 require_perm("dispatch.view")。
                司机页、导游页（2026-12-31 起）是 ops 自己的 /field/preview/driver、/field/preview/guide（旧 /driver/preview、/guide/preview 原样搬），不带 hr_id 是选人页。
                Annie 2026-11-19（样稿 8JrSpmyzU3YmnsAiGKRhvG，「只改driver和guide那个链接吧，把preview这个字拿掉就好」「全部同意推荐，动手」）：
                这两个改成按键「Driver page ↗」「Guide page ↗」，样子同 Today（BTN_GHOST）；手机上收进 Today 旁边的 ⋯（PhoneMore）。
                Annie 2026-11-19（样稿 Aot6cngarzBxtDyGzQZKcc 选 B，「用B」「动手」）：边框照顶上 Tracking 三个图标（tracking-widget.tsx）——
                Driver 用 Morning 的蓝 #3b82f6、Guide 用 Tour 的绿 #22c55e：同色淡边 + 淡色底，鼠标移上去外面一圈同色光；字色、去哪里都不变（PAGE_BTN）。
                「Open shift opens today ⚙」照旧只 Super Admin（openWin 只给 Super Admin 读），样子、位置都不动（手机上照旧在日期下面单独一行）。 */}
              {day ? (
                <PhoneMore label="Driver and guide pages">
                  <a
                    href={`/field/preview/driver?date=${day.run_date}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-driver-preview
                    style={{ "--ac": "#3b82f6" } as CSSProperties}
                    className={PAGE_BTN}
                  >
                    Driver page ↗
                  </a>
                  <a
                    href={`/field/preview/guide?date=${day.run_date}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-guide-preview
                    style={{ "--ac": "#22c55e" } as CSSProperties}
                    className={PAGE_BTN}
                  >
                    Guide page ↗
                  </a>
                </PhoneMore>
              ) : null}
              {day && isSuperAdmin && openWin.window ? (
                <span className="contents max-sm:order-3 max-sm:flex max-sm:basis-full max-sm:gap-3">
                  <OpenWindowLink
                    value={openWin.window}
                    onSaved={openWin.setWindow}
                    onUnauthorized={redirectToLogin}
                  />
                </span>
              ) : null}
            </div>
          </header>

          {loadError ? (
            <p role="alert" className={cn(ERRBAR, "mb-4")}>
              {loadError}
            </p>
          ) : null}

          {!day || !L || !analysis ? (
            loadError ? null : (
              <p className={cn(MUTED, "py-10 text-center text-[13px]")}>
                Loading…
              </p>
            )
          ) : (
            <>
              {/* Assign / Send 两个标签：旧页面没有（Annie 2026-10-07 定的新功能），样子用旧后台深色那一套。 */}
              {canSend ? (
                <div
                  id="dispatch-steps"
                  role="tablist"
                  aria-label="Dispatch"
                  className="mb-[18px] flex scroll-mt-24 flex-row max-sm:mb-3"
                >
                  {TABS.map(([key, step, label, desc], n) => {
                    const on = tab === key;
                    return (
                      <Fragment key={key}>
                        {n > 0 ? (
                          <span
                            aria-hidden
                            className="relative z-[2] hidden w-0 flex-none sm:block"
                          >
                            <span className="absolute top-1/2 -left-[15px] flex size-[30px] -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-[#06101c] text-[18px] text-[#94a3b8]">
                              ›
                            </span>
                          </span>
                        ) : null}
                        <button
                          type="button"
                          role="tab"
                          id={`tab-${key}`}
                          aria-selected={on}
                          aria-controls={`panel-${key}`}
                          onClick={() => switchTab(key)}
                          // 两行：圈数字一栏，名字和下面那行小字在第二栏、字头左对齐（Annie 2026-10-15）。
                          // 点过 Completed：② Send 黄框闪 2 秒（同 Check the bus 闪团块）。
                          className={cn(
                            "grid flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5 border px-5 py-3.5 text-left transition-colors",
                            // 手机上也并排一行（Annie 2026-11-01 手机版规则）。
                            n === 0 ? "rounded-l-[14px]" : "rounded-r-[14px]",
                            on
                              ? "border-[rgba(251,191,36,.6)] bg-[rgba(251,191,36,.10)] text-white shadow-[inset_0_-3px_0_#fbbf24]"
                              : "border-white/10 bg-white/[.04] text-[#cbd5e1] hover:bg-white/[.07]",
                            key === "send" &&
                              flashSend &&
                              "ring-[3px] ring-[#fbbf24] ring-inset",
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "text-[20px] leading-tight font-bold max-sm:text-[16px]",
                              on ? "text-[#fbbf24]" : "text-[#94a3b8]",
                            )}
                          >
                            {step}
                          </span>
                          <span className="flex flex-wrap items-center gap-2 text-[20px] leading-tight font-bold tracking-[-.01em] max-sm:text-[16px]">
                            {label}
                            {key === "assign" &&
                            pendingSave &&
                            (actionError || hasUnitError) ? (
                              <span
                                data-not-saved
                                className="text-[12px] font-bold tracking-normal text-[#fde68a]"
                              >
                                not saved
                              </span>
                            ) : null}
                          </span>
                          <span className="col-start-2 text-[12.5px] text-[#94a3b8] max-sm:hidden">
                            {desc}
                          </span>
                        </button>
                      </Fragment>
                    );
                  })}
                </div>
              ) : null}

              {/* Nov 18–22 临时：只在 3 家酒店接客（Annie 2026-11-17「动手」）。过了这几天自动不出；partner 不出。 */}
              {!perms.isPartner ? (
                <PickupMoveBox
                  date={day.run_date}
                  tourIds={
                    tourCards?.date === day.run_date
                      ? Object.entries(tourCards.byId)
                          .filter(([, c]) => c.uploaded && c.pax > 0)
                          .map(([id]) => Number(id))
                      : null
                  }
                  onRefreshed={() => {
                    if (!viewOnly) void runSync(day.run_date);
                  }}
                  onUnauthorized={redirectToLogin}
                />
              ) : null}

              {(banner === "revision" || revisionLater) &&
              prefill?.changes?.length &&
              day ? (
                <CclNotice
                  count={prefill.changes.length}
                  day={day.run_date}
                  onReview={reviewCclChanges}
                />
              ) : null}

              {/* 两个标签都留着（hidden），来回切不丢没存的改动、拉过的名单。
              Assign：1 Guest lists → 2 Buses & drivers（后端 G29 第一批的前两步）。
              步骤框之间 18px（旧 `.dstep{margin-bottom:18px}`）。 */}
              <div
                role="tabpanel"
                id="panel-assign"
                aria-labelledby="tab-assign"
                hidden={tab !== "assign"}
                className="flex flex-col gap-[18px]"
              >
                {/* G71（Annie 2026-10-15 看过预览）：编辑被结束 = 红条 + Reload；别人在改 = 琥珀条 + Check again。 */}
                {endedText ? (
                  <div
                    role="alert"
                    data-edit-ended
                    className={cn(ERRBAR, "flex flex-wrap items-center gap-3")}
                  >
                    <span className="min-w-0 flex-[1_1_260px]">
                      {endedText}
                    </span>
                    <button
                      type="button"
                      disabled={navDisabled}
                      onClick={() => {
                        lock.clearEnded();
                        setEditEnded(null);
                        void (async () => {
                          if (await load(day.run_date))
                            await maybePrefill(day.run_date);
                        })();
                      }}
                      className={LOCK_BTN}
                    >
                      Reload
                    </button>
                  </div>
                ) : readOnlyText ? (
                  <div
                    role="status"
                    data-edit-locked
                    className={cn(BANNER, "flex flex-wrap items-center gap-3")}
                  >
                    <span className="min-w-0 flex-[1_1_260px]">
                      🔒 {readOnlyText}
                    </span>
                    <button
                      type="button"
                      disabled={navDisabled}
                      onClick={() => void recheckLock()}
                      className={LOCK_BTN}
                    >
                      Check again
                    </button>
                    {/* K2 A：条上的 Take over 是白键（只打开确认框），确认框里的才是红色。 */}
                    {takeOverHolder ? (
                      <button
                        type="button"
                        data-take-over
                        disabled={navDisabled}
                        onClick={() => setTakingOver(takeOverHolder)}
                        className={LOCK_BTN}
                      >
                        Take over
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {takingOver ? (
                  <TakeOverDialog
                    scope="day"
                    holder={takingOver}
                    take={async (holderSince) => {
                      const r = await takeOverDispatchLock(
                        day.run_date,
                        day.version ?? null,
                        holderSince,
                      );
                      lock.adopt(r.token);
                    }}
                    reread={() => fetchDispatchLockStatus(day.run_date)}
                    onTaken={() => {
                      setTakingOver(null);
                      setTakeOverHolder(null);
                      setBlockedBy(null);
                      // 对方刚才存过的也要看到：重读这一天（锁已经是自己的，读回来 by_me）。
                      void (async () => {
                        if (await load(day.run_date))
                          await maybePrefill(day.run_date);
                      })();
                    }}
                    onFree={() => {
                      setTakingOver(null);
                      void recheckLock();
                    }}
                    onClose={() => setTakingOver(null)}
                    onUnauthorized={redirectToLogin}
                  />
                ) : null}
                <ManifestsPanel
                  key={day.run_date}
                  date={day.run_date}
                  colorByManifestId={colorByManifestId}
                  closedTours={closedTours}
                  // 三个都只会变大：存好 / 重读、点过 Completed、后台名单同步有变化（syncTick）都让卡片重读。
                  version={manifestVersion + doneTick + syncTick}
                  sync={syncInfo?.date === day.run_date ? syncInfo : null}
                  // 上传 Rezdy CSV 并 Apply 了：重读卡片和车下面的名单（同上）。
                  onUnauthorized={redirectToLogin}
                  onAssignBus={(mid) => assignBus(mid)}
                  showEmpty={showEmpty}
                  onToggleEmpty={() => setShowEmpty((v) => !v)}
                  onCards={(date, cards, done, canComplete) => {
                    if (date !== stateRef.current.day?.run_date) return;
                    setTourCards({
                      date,
                      // 一位客人都没有、也没排车的团（isEmptyTourCard）：Step 1 不出卡，Step 2 也当没名单（收起来，同没名单的团）。
                      byId: Object.fromEntries(
                        cards.map((c) => [
                          c.manifest_id,
                          {
                            uploaded:
                              c.uploaded &&
                              !isEmptyTourCard(
                                c,
                                !!closedTours && c.manifest_id in closedTours,
                              ),
                            pax: c.pax ?? 0,
                          },
                        ]),
                      ),
                      done,
                      any: cards.length > 0,
                      canComplete,
                    });
                    const m: Record<number, TourNeed> = {};
                    for (const c of cards)
                      if (c.uploaded && typeof c.buses_needed === "number")
                        m[c.manifest_id] = {
                          needed: c.buses_needed,
                          pax: c.pax ?? 0,
                          seats: c.seats_used,
                          bus_pax: c.bus_pax ?? {},
                          guests_per_bus: c.guests_per_bus,
                        };
                    setNeed(m);
                  }}
                  onCompletedState={(date, st) =>
                    setSeatDay({
                      date,
                      completed: st.completed,
                      newOrders: new Set(st.newOrders),
                    })
                  }
                  onSeatGuests={(mid) => {
                    setSeatOpen((o) => ({ mid, n: (o?.n ?? 0) + 1 }));
                    assignBus(mid);
                  }}
                />

                <StepBox
                  n={2}
                  id="step2"
                  title="Buses & drivers"
                  desc="CCL's schedule from Discord fills in the vehicles. Fix anything in red. Only tours with bookings need a bus."
                >
                  {/* 旧 `.s2bar`。只看（partner）：整条不出（拉 Discord、导入记录、Copy、保存状态都是改排车用的），
                    只留 Drivers & guides（G192：partner 勾了 dispatch.view 也能看名单）。 */}
                  {viewOnly ? (
                    roster ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <RosterButton onClick={() => setRosterOpen(true)} />
                      </div>
                    ) : null
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={pulling || !day}
                        onClick={() => void pull("manual")}
                        className={BTN_DISCORD}
                      >
                        <DiscordIcon />
                        Pull from Discord
                      </button>
                      {/* 置顶 115 题 8 A：手机上 Import history、Drivers & guides、Copy 收进 ⋯，只留 Pull from Discord。 */}
                      <PhoneMore label="More Step 2 actions">
                        {/* Dispatch Imports 合进 Dispatch、侧栏不再单列（Annie 2026-10-11）：入口放在用得着它的地方——
                    拉 Discord 旁边，看拉过哪些、读没读懂。 */}
                        <PageLink
                          href={
                            day
                              ? `/dispatch/imports?back=${day.run_date}`
                              : "/dispatch/imports"
                          }
                          className={cn(
                            BTN_GHOST,
                            "inline-flex items-center no-underline",
                          )}
                        >
                          Import history →
                        </PageLink>
                        {roster ? (
                          <RosterButton onClick={() => setRosterOpen(true)} />
                        ) : null}
                        {day.copy_from ? (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() =>
                              rows.length
                                ? setPending({ kind: "copy" })
                                : void copy()
                            }
                            className={BTN_GHOST}
                          >
                            Copy {fmtShort(day.copy_from)}
                          </button>
                        ) : null}
                        {/* 置顶 115 P2（Annie「115全部同意推荐，动手」）：手机上只写「Last pull from Discord: …」那句时收进 ⋯；
                        拉的结果 / 报错照旧露在外面。电脑上这份不出（外面那句照旧）。 */}
                        {pullMsgLastOnly ? (
                          <span
                            data-phone-last-pull
                            className="px-1 text-[11.5px] text-[#94a3b8] sm:hidden"
                          >
                            {pullMsg}
                          </span>
                        ) : null}
                      </PhoneMore>
                      {/* Save schedule 键去掉了（Annie 2026-10-15）：这里写自动保存的状态。 */}
                      <span
                        role="status"
                        data-save-state
                        className={cn(
                          "text-[12.5px]",
                          pendingSave && (actionError || hasUnitError)
                            ? "font-semibold text-[#fde68a]"
                            : pendingSave || busy || anyUnitBusy
                              ? "text-[#cbd5e1]"
                              : "text-[#86efac]",
                        )}
                      >
                        {busy || anyUnitBusy
                          ? "Saving…"
                          : pendingSave
                            ? actionError
                              ? "Not saved - see the message at the bottom"
                              : hasUnitError
                                ? "Not saved - see the message on the section"
                                : "Unsaved changes"
                            : saved
                              ? `✓ ${saved}`
                              : ""}
                      </span>
                      {pullMsg ? (
                        <span
                          role="status"
                          data-pull-msg
                          className={cn(
                            "text-[11.5px] text-[#94a3b8]",
                            pullMsgLastOnly && "max-sm:hidden",
                          )}
                        >
                          {pullMsg}
                        </span>
                      ) : null}
                    </div>
                  )}

                  {viewOnly ? null : (
                    <HowToUse
                      keep={canKeep}
                      farmOut={farmOutVisible}
                      openWindow={openWin.window}
                      takeOver={isSuperAdmin}
                    />
                  )}

                  {banner !== "none" && prefill ? (
                    <div
                      id="ccl-apply-card"
                      className={cn(
                        "scroll-mt-24 rounded-[12px] transition-shadow",
                        flashCcl && "ring-[3px] ring-[#fbbf24]",
                      )}
                    >
                      <CclBanner
                        kind={banner}
                        prefill={prefill}
                        rows={rows}
                        L={L}
                        onApply={applyRevision}
                        onLater={() => {
                          if (banner === "revision") setRevisionLater(true);
                          setBanner("none");
                        }}
                      />
                    </div>
                  ) : null}

                  {!day.drivers.length && !viewOnly ? (
                    <p className={BANNER}>
                      <b>No drivers yet.</b> Drivers come from Human Resource:
                      set a person&rsquo;s <b>Position</b> to Driver or Driver +
                      Guide there, then come back here. No login account is
                      needed to be scheduled.
                    </p>
                  ) : null}

                  {/* 旧页面这些话是 alert（差异清单 112），这里一直在的一条；样子同旧页面深底上的 `.cclbar`。 */}
                  {notice ? (
                    <p
                      role="status"
                      className={cn(
                        "flex items-start justify-between gap-3 rounded-xl border px-4 py-[13px] text-[13px] leading-[1.55]",
                        notice.tone === "ok"
                          ? "border-[rgba(74,222,128,.30)] bg-[rgba(74,222,128,.09)] text-[#bbf7d0]"
                          : "border-[rgba(251,191,36,.38)] bg-[rgba(251,191,36,.10)] text-[#fde68a]",
                      )}
                    >
                      <span>{notice.text}</span>
                      <button
                        type="button"
                        onClick={() => setNotice(null)}
                        className="text-[12px] whitespace-nowrap underline"
                      >
                        Dismiss
                      </button>
                    </p>
                  ) : null}

                  {/* G234 题 7 A（preview ④）：改了司机、Save 后——灰字说跟了几位，没改成的车红字（后端原因原样 + 句号）。 */}
                  {follow ? (
                    <div
                      role="status"
                      data-driver-follow
                      className="flex items-start justify-between gap-3 rounded-xl border border-white/10 bg-white/[.04] px-4 py-[13px] text-[13px] leading-[1.55]"
                    >
                      <div className="flex flex-col gap-1">
                        {follow.updated_orders > 0 ? (
                          <span data-follow-updated className="text-[#cbd5e1]">
                            {followUpdatedText(follow)}
                          </span>
                        ) : null}
                        {follow.skipped.map((s, i) => (
                          <span
                            key={i}
                            data-follow-skipped
                            className="text-[#fca5a5]"
                          >
                            {followSkippedText(s)}
                          </span>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setFollow(null)}
                        className="text-[12px] whitespace-nowrap text-[#cbd5e1] underline"
                      >
                        Dismiss
                      </button>
                    </div>
                  ) : null}

                  {/* 旧 `.toprow`：统计条（三个数）+ 右上角要看的事。 */}
                  {/* 统计条 + Relay List 键（置顶 70）：始终同一行、一样高；窗口变窄统计条跟着缩，键不换行。 */}
                  <section
                    aria-label="Summary"
                    className="flex min-w-0 items-stretch gap-3"
                  >
                    <div className="flex min-w-0 flex-1 flex-nowrap items-stretch overflow-hidden rounded-[14px] border border-white/10 bg-white/[.04] px-1.5 py-0.5 max-sm:rounded-[10px] max-sm:px-0.5 max-sm:py-0">
                      <Stat
                        icon="👤"
                        value={analysis.driversUsed}
                        label="drivers"
                      />
                      <Stat
                        icon="🚐"
                        value={rows.length}
                        label="vehicles"
                        border
                      />
                      {analysis.coverage.map((c) => (
                        <Stat
                          key={c.shift}
                          icon="🏨"
                          value={
                            <>
                              {c.covered}
                              <span className="text-[13px] font-semibold text-[#94a3b8]">
                                {" "}
                                / {c.total}
                              </span>
                            </>
                          }
                          label={`relay hotels · ${META.round_names[c.shift] ?? c.shift}`}
                          border
                        />
                      ))}
                    </div>
                    {/* Relay preview（Annie 2026-12-04「动手」，preview https://claude.ai/artifact/TxMM36Ja9bXDhVBHH9dCoU）：
                        紧挨 Relay List 左边；白底（不是提交键不用蓝，黄色留给 Relay List）。新标签打开，有没存的改动先问存不存。 */}
                    <button
                      type="button"
                      data-relay-preview
                      disabled={navDisabled}
                      onClick={() => relayList.openPreview()}
                      className="inline-flex flex-none items-center gap-1.5 rounded-[14px] border border-black/25 bg-paper px-5 text-[16px] font-bold whitespace-nowrap text-[#111] hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 max-sm:rounded-[10px] max-sm:px-2.5 max-sm:py-0 max-sm:text-[13px]"
                    >
                      <span className="max-sm:hidden">Relay preview</span>
                      <span className="sm:hidden">Preview</span>
                    </button>
                    <button
                      type="button"
                      data-relay-list
                      disabled={navDisabled}
                      onClick={() => relayList.open(null)}
                      className="inline-flex flex-none items-center gap-1.5 rounded-[14px] border border-[#fff605] bg-[#fff605] px-5 text-[16px] font-bold whitespace-nowrap text-[#111] hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 max-sm:rounded-[10px] max-sm:px-2.5 max-sm:py-0 max-sm:text-[13px]"
                    >
                      📋 Relay List
                    </button>
                  </section>
                  {relayList.dialog}

                  {/* 旧 `.cols`：≤1300px 拆成一栏，右栏落到卡片下面。 */}
                  <div className="grid grid-cols-1 items-start gap-[18px]">
                    <div className="flex min-w-0 flex-col gap-4">
                      {(() => {
                        type Sec = DispatchDay["sections"][number];
                        // 巴士团在 Step 1 的卡片：有没有客人、几位（Relay、Private Tour 没有卡片，照常显示）。
                        const tourCard = (s: Sec) =>
                          tourCards?.date === day.run_date &&
                          s.shift === META.bus_tour_shift &&
                          s.manifest_id != null
                            ? tourCards.byId[s.manifest_id]
                            : undefined;
                        // 跟着 Step 1 收起没客人的团（Annie 2026-10-15）；万一排了车就不收，免得车藏起来。
                        const isFolded = (s: Sec) => {
                          const c = tourCard(s);
                          return (
                            !!c &&
                            !c.uploaded &&
                            !rows.some((r) => secOf(r) === secOf(s))
                          );
                        };
                        // Morning Relay 标题右边「N vehicles · 」后面（Annie 2026-12-25「total hotels / assign / left」，
                        // 12-26「我让你把变动加在vehicle后面，hotel变成个统计」）：换掉「N hotels」，同一行同样子，Left > 0 红字。
                        // Total = 这一轮有客人的酒店（同 Add hotel 下拉人数那份 relay-pull，人数空着算 1）；
                        // Left = 卡片红字那份的家数（扣掉页面上没存的已加酒店）；Assigned = Total − Left。
                        // 读不到 relay-pull ⇒ null，调用处照旧写「N hotels」。
                        const relayHotelCount = (shift: string) => {
                          const m =
                            relayCounts?.date === day.run_date
                              ? relayCounts.byRound.get(shift)
                              : undefined;
                          const left = analysis.relayLeft[shift];
                          if (!m || left === undefined) return null;
                          const total = [...m.values()].filter(
                            (n) => n > 0,
                          ).length;
                          return (
                            <span data-relay-hotel-count={shift}>
                              Total hotels: <b>{total}</b> · Assigned:{" "}
                              <b>{Math.max(0, total - left)}</b> · Left:{" "}
                              <b
                                className={
                                  left > 0 ? "text-[#b91c1c]" : undefined
                                }
                              >
                                {left}
                              </b>
                            </span>
                          );
                        };
                        // 一台车（VanBlock / RelayRow）要的属性：普通卡片和 Private 订单卡共用。
                        const vanProps = (i: number, cardIdx: number) => ({
                          rows,
                          idx: i,
                          L,
                          ring: RING[cardIdx % RING.length],
                          isDup: analysis.dup.has(i),
                          // 座位调整还没存：后端只按已保存的调整分车，小块旁写 Saving…。
                          seatPending:
                            (rows[i].seat_adjustment ?? 0) !==
                            (base.find(
                              (b) => b.id != null && b.id === rows[i].id,
                            )?.seat_adjustment ?? 0),
                          disabled: disabled || !!unitBusy[unitOf(rows[i])],
                          onChange: (n: DispatchRow) => {
                            edit(rows.map((r, j) => (j === i ? n : r)));
                          },
                          onRemove: () => edit(rows.filter((_, j) => j !== i)),
                          orders: day.private_orders,
                          save: unitSaveState(unitOf(rows[i])),
                          shuttleAsk: analysis.shuttleAsk.get(i),
                          shuttleStopPax: analysis.shuttleStopPax.get(i),
                          seatShort: seatShort.get(i),
                          relaySeatShort: relaySeatShort.get(i),
                          relayFill: relayFill.get(i),
                          stopPax:
                            relayCounts?.date === day.run_date
                              ? relayCounts.byRound.get(rows[i].shift)
                              : undefined,
                          letterIssue: analysis.letters.rows.get(i)?.card,
                          unsavedNote: carNote(i),
                        });
                        const renderSec = (s: Sec, cardIdx: number) => {
                          // G82：后端带了 Rezdy 订单 => Private Tour 按订单分卡（上面订单 / 团名，下面这张订单的车）。
                          const unit = unitOf(s);
                          const secDisabled = disabled || !!unitBusy[unit];
                          if (
                            s.shift === "private_tour" &&
                            day.private_orders
                          ) {
                            const us = unitSaveState(unit);
                            return (
                              <PrivateOrderCards
                                key={secOf(s)}
                                sectionKey={secOf(s)}
                                orders={day.private_orders}
                                rows={rows}
                                L={L}
                                disabled={secDisabled}
                                saveBar={
                                  <>
                                    <div className="flex items-center justify-end gap-3">
                                      <span className="mr-auto text-[14px] font-semibold text-[#cfe0f2]">
                                        {s.title}
                                      </span>
                                      <UnitStatus
                                        unit={unit}
                                        s={us}
                                        tone="dark"
                                      />
                                    </div>
                                    {us.dirty ? (
                                      <UnitError
                                        unit={unit}
                                        text={us.error}
                                        tone="dark"
                                      />
                                    ) : null}
                                    {removedNotes(secOf(s))}
                                  </>
                                }
                                renderVan={(i) => (
                                  <VanBlock key={i} {...vanProps(i, cardIdx)} />
                                )}
                                onAdd={(order) =>
                                  addVehicle(s.shift, s.manifest_id, order)
                                }
                                onRematch={() => setMatchTick((n) => n + 1)}
                              />
                            );
                          }
                          const key = secOf(s);
                          const tc = tourCard(s);
                          const idxs = rows.flatMap((r, i) =>
                            secOf(r) === key ? [i] : [],
                          );
                          const hotels = new Set(
                            idxs.flatMap((i) => rows[i].location_ids),
                          ).size;
                          const closed = closures.find(
                            (c) =>
                              c.shift &&
                              secOf({
                                shift: c.shift,
                                manifest_id: c.manifest_id,
                              }) === key,
                          );
                          const relay = isRelay(s.shift);
                          // Seat guests 只看巴士团；车按「已保存的那一行」的字母对上（没存的新车 / 改了没存的字母对不上，存了才算）。
                          const seat0 =
                            s.shift === META.bus_tour_shift &&
                            seating?.run_date === day.run_date
                              ? seating.tours.find(
                                  (t) => t.manifest_id === s.manifest_id,
                                )
                              : undefined;
                          // Farm out 车（G40）：后端没标就按已保存排车的 farm_out 补上，下拉里写 Farm out。
                          const farmLabels = new Set(
                            base.flatMap((r) =>
                              r.farm_out && r.bus_label && secOf(r) === key
                                ? [r.bus_label]
                                : [],
                            ),
                          );
                          // partner 不碰 Farm out（Annie 2026-10-27「关」）：Farm out 车和车下的客人名单整辆不画。
                          const seat =
                            seat0 && perms.partnerView
                              ? {
                                  ...seat0,
                                  buses: seat0.buses
                                    .filter(
                                      (b) =>
                                        !b.farm_out &&
                                        !(
                                          b.label != null &&
                                          farmLabels.has(b.label)
                                        ),
                                    )
                                    .map((b) => ({ ...b, farm_out: false })),
                                }
                              : seat0 && !farmOutVisible
                                ? {
                                    ...seat0,
                                    buses: seat0.buses.map((b) => ({
                                      ...b,
                                      farm_out: false,
                                    })),
                                  }
                                : seat0 && farmLabels.size
                                  ? {
                                      ...seat0,
                                      buses: seat0.buses.map((b) => ({
                                        ...b,
                                        farm_out:
                                          b.farm_out ??
                                          (b.label != null &&
                                            farmLabels.has(b.label)),
                                      })),
                                    }
                                  : seat0;
                          const savedIdxs = idxs.filter(
                            (i) => rows[i].id != null,
                          );
                          const dayState =
                            seatDay?.date === day.run_date
                              ? seatDay
                              : undefined;
                          const extra = notNeededRows(
                            rows,
                            s.manifest_id,
                            need,
                            (id) => L.vehicle(id)?.seats ?? null,
                          );
                          const seatFor = (i: number) => {
                            if (!seat?.uploaded || rows[i].id == null)
                              return null;
                            if (seat.mode === "single")
                              return i === savedIdxs[0] ? (
                                <SingleBusGuests tour={seat} />
                              ) : null;
                            if (seat.mode !== "lettered") return null;
                            const label = base.find(
                              (b) => b.id === rows[i].id,
                            )?.bus_label;
                            // 没字母的 Farm out 草稿车（label: null）不画成可放人的车，也不能拿 null 去对「没上车」的订单。
                            const bus =
                              label != null
                                ? seat.buses.find((b) => b.label === label)
                                : undefined;
                            if (bus && rows[i].farm_out && farmOutVisible)
                              return (
                                <FarmOutGuests
                                  tour={seat}
                                  bus={bus}
                                  date={day.run_date}
                                  partnerId={rows[i].partner_id ?? null}
                                  openSignal={
                                    seatOpen?.mid === seat.manifest_id
                                      ? seatOpen.n
                                      : undefined
                                  }
                                  disabled={navDisabled || seatMoving}
                                  onMove={(m) =>
                                    void moveSeat(seat.manifest_id, m)
                                  }
                                  onChanged={() => setSeatVersion((v) => v + 1)}
                                  onSend={
                                    farmOutVisible && canSend
                                      ? (orders) =>
                                          setFarmNotice({
                                            mid: seat.manifest_id,
                                            tourName: seat.title || seat.name,
                                            orders,
                                          })
                                      : undefined
                                  }
                                />
                              );
                            // 普通车下面不再各列一条：这个团的车并排放在团下面的 Arrange seats 板里。
                            return null;
                          };
                          return (
                            <section
                              key={key}
                              data-sec={key}
                              aria-label={s.title}
                              // 团色条 + 图标块用团的颜色（同 Main manifest / Step 1 / Bus manifest，Annie
                              // 2026-10-14；G142 起认接口给的 `s.color`，没配时按团名猜）。
                              style={
                                {
                                  "--c": resolveTourColor(s.color, s.title),
                                } as CSSProperties
                              }
                              className={cn(
                                // 旧 `.card`：白卡片，深字。闪一下 = 旧 `.card.flash`（3px #fbbf24）。
                                "scroll-mt-20 overflow-hidden rounded-xl border-[0.5px] border-l-[5px] border-black/10 border-l-[var(--c)] bg-paper text-[#1a1a1a] transition-shadow duration-300",
                                flashSec === key && "ring-[3px] ring-[#fbbf24]",
                              )}
                            >
                              <div
                                className={cn(
                                  "flex flex-wrap items-center gap-3.5 border-b border-[#e5e7eb] px-5 pt-3.5 pb-3",
                                  closed ? "bg-[#f3f3f1]" : "bg-paper",
                                )}
                              >
                                <span
                                  aria-hidden
                                  className="flex size-10 flex-none items-center justify-center rounded-[10px] bg-[color-mix(in_srgb,var(--c)_16%,var(--paper))] text-[var(--c)]"
                                >
                                  <BusIcon className="size-[22px]" />
                                </span>
                                <span className="text-[18px] font-bold tracking-[-.01em] text-[#111827]">
                                  {s.title}
                                </span>
                                {closed ? (
                                  <span className="max-w-full rounded-full bg-[#e9e9e6] px-2.5 py-[3px] text-[11.5px] font-bold whitespace-normal text-[#1a1a1a]">
                                    {closed.note || "Closed"}
                                  </span>
                                ) : null}
                                {s.sub ? (
                                  <span className="inline-flex items-center gap-[5px] rounded-full border border-[#cfdcf3] bg-[#eef4ff] py-[3px] pr-3 pl-[11px] text-[12.5px] font-medium text-[#111827] tabular-nums">
                                    <ClockIcon />
                                    {s.sub}
                                  </span>
                                ) : null}
                                <span className="ml-auto text-[13px] text-[#1a1a1a] tabular-nums">
                                  {/* 有客人的巴士团先写人数（Annie 2026-10-15）。 */}
                                  {tc?.uploaded ? (
                                    <>
                                      <b>{tc.pax}</b> pax
                                      {farmOutVisible && seat0?.pax_farm_out ? (
                                        <span data-pax-split>
                                          {" "}
                                          (
                                          {seat0.pax_ours ??
                                            tc.pax - seat0.pax_farm_out}{" "}
                                          ours · {seat0.pax_farm_out} Farm out)
                                        </span>
                                      ) : null}{" "}
                                      ·{" "}
                                    </>
                                  ) : null}
                                  <b>{idxs.length}</b> vehicles ·{" "}
                                  {(relay && relayHotelCount(s.shift)) || (
                                    <>
                                      <b>{hotels}</b> hotels
                                    </>
                                  )}
                                  {seatNotes(seat, dirty).map((t) => (
                                    <span
                                      key={t}
                                      data-seat-note
                                      className="ml-2.5 text-[11.5px] font-medium text-[#8a5a00]"
                                    >
                                      {t}
                                    </span>
                                  ))}
                                </span>
                                <UnitStatus
                                  unit={unit}
                                  s={unitSaveState(unit)}
                                />
                              </div>
                              {unitSaveState(unit).dirty ? (
                                <UnitError
                                  unit={unit}
                                  text={unitError[unit] ?? null}
                                />
                              ) : null}
                              {removedNotes(key)}
                              {relay &&
                              analysis.relayNoCarNames[s.shift]?.length ? (
                                // Annie 12-24「把relay里没有被选到但是有客人的酒店列出来提醒，用红色字体」：
                                // 跟 Schedule check 同一份（relay-pull need_a_look，扣掉没存的已加酒店）；不拦保存 / 发送。
                                <p
                                  data-relay-nocar={s.shift}
                                  className="m-0 border-b border-[#e5e7eb] px-5 py-[9px] text-[12.5px] leading-[1.45] font-semibold text-[#b91c1c]"
                                >
                                  Hotels with guests but no relay car:{" "}
                                  {analysis.relayNoCarNames[s.shift].join(", ")}
                                </p>
                              ) : null}
                              <div className="px-5 pt-0.5 pb-4 text-[#111827]">
                                {idxs.length === 0 ? (
                                  closed ? (
                                    <p className="m-0 px-2 pt-[18px] pb-4 text-center text-[13px] text-[#1a1a1a]">
                                      CCL closed this tour for the day. No
                                      vehicles can be added.
                                    </p>
                                  ) : (
                                    <div className="flex flex-col items-center gap-[11px] px-2 pt-[22px] pb-5">
                                      <span className="text-[14px] font-semibold text-[#1a1a1a]">
                                        No vehicles assigned yet
                                      </span>
                                      {viewOnly ? null : (
                                        <div className="flex flex-wrap justify-center gap-2.5">
                                          <button
                                            type="button"
                                            disabled={secDisabled}
                                            onClick={() =>
                                              addVehicle(s.shift, s.manifest_id)
                                            }
                                            className={ADDVAN_DARK}
                                          >
                                            + Add vehicle
                                          </button>
                                          {s.shift === META.relay_shifts[1] &&
                                          canCopyFirstRound(s.shift) ? (
                                            <button
                                              type="button"
                                              disabled={secDisabled}
                                              onClick={() =>
                                                copyFirstRound(s.shift)
                                              }
                                              className={ADDVAN}
                                            >
                                              Copy 1st Round
                                            </button>
                                          ) : null}
                                        </div>
                                      )}
                                    </div>
                                  )
                                ) : (
                                  <>
                                    {!viewOnly &&
                                    s.shift === META.relay_shifts[1] &&
                                    canCopyFirstRound(s.shift) ? (
                                      // 第 2 轮只有空车（什么都没填）：也给复制，空车被换掉。
                                      <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3">
                                        <span className="text-[12.5px] text-[#4a5568]">
                                          Nothing filled in yet.
                                        </span>
                                        <button
                                          type="button"
                                          disabled={secDisabled}
                                          onClick={() =>
                                            copyFirstRound(s.shift)
                                          }
                                          className={ADDVAN}
                                        >
                                          Copy 1st Round
                                        </button>
                                      </div>
                                    ) : null}
                                    {relay ? (
                                      <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,0.85fr)_minmax(0,1.35fr)_150px] gap-[18px] border-b border-[#e5e7eb] pt-3 pb-2 text-[11px] font-[650] tracking-[.06em] text-[#1a1a1a] uppercase max-[860px]:hidden">
                                        <span>Driver</span>
                                        <span>Vehicle</span>
                                        <span>Hotel pickup stops</span>
                                        <span>Actions</span>
                                      </div>
                                    ) : null}
                                    {idxs.map((i) => {
                                      const props = {
                                        ...vanProps(i, cardIdx),
                                        notNeeded: extra.get(i),
                                      };
                                      if (relay)
                                        return <RelayRow key={i} {...props} />;
                                      const r = rows[i];
                                      const savedLabel = base.find(
                                        (b) => b.id === r.id,
                                      )?.bus_label;
                                      const needHotel = seat
                                        ? seat.orders.filter(
                                            (o) =>
                                              o.farm_out &&
                                              o.farm_out.partner_location_id ==
                                                null &&
                                              o.bus_label === savedLabel,
                                          ).length
                                        : undefined;
                                      // ⇄ Farm out 键：只有巴士团的第二台车有（Annie 2026-10-15），后端没有合作公司就不出现。
                                      const act =
                                        partners.state === "ready"
                                          ? partners.data.filter(
                                              (p) => p.is_active,
                                            )
                                          : [];
                                      // Annie 2026-10-17 夜：第二台车一直显示键，不按人数限制（超过 10 位也不消失，选不选 Farm out 是 staff 的事）；没有合作公司时键灰着、点不了。
                                      const canFarmOut =
                                        farmOutVisible &&
                                        s.shift === META.bus_tour_shift &&
                                        idxs.indexOf(i) === 1 &&
                                        // 后端没有 Farm out（接口读不到）时整个不出现，跟以前一样。
                                        partners.state === "ready";
                                      const noPartners =
                                        partners.state === "ready" &&
                                        act.length === 0;
                                      return (
                                        <Fragment key={i}>
                                          {r.farm_out && farmOutVisible ? (
                                            <FarmOutBlock
                                              row={r}
                                              partners={partners}
                                              needHotel={needHotel}
                                              disabled={secDisabled}
                                              onChange={(n) =>
                                                props.onChange(
                                                  n.farm_out === false
                                                    ? {
                                                        ...n,
                                                        location_ids:
                                                          L.defaultStops(
                                                            n.shift,
                                                            n.manifest_id,
                                                          ),
                                                      }
                                                    : n,
                                                )
                                              }
                                              onRemove={props.onRemove}
                                              save={props.save}
                                              idx={i}
                                              unsavedNote={props.unsavedNote}
                                              letterNote={analysis.letters.farmNotes.get(
                                                i,
                                              )}
                                            />
                                          ) : (
                                            <VanBlock
                                              {...props}
                                              farmOutOff={
                                                noPartners
                                                  ? "No farm out partners yet. An admin adds them in Supplier → Partners."
                                                  : undefined
                                              }
                                              onFarmOut={
                                                canFarmOut
                                                  ? () =>
                                                      props.onChange({
                                                        ...r,
                                                        farm_out: true,
                                                        // Farm out 车必须有车字母（后端 400 A farm out car needs a bus letter.）。
                                                        bus_label:
                                                          r.bus_label ??
                                                          META.bus_labels.find(
                                                            (l) =>
                                                              !idxs.some(
                                                                (j) =>
                                                                  rows[j]
                                                                    .bus_label ===
                                                                  l,
                                                              ),
                                                          ) ??
                                                          null,
                                                        partner_id:
                                                          act.length === 1
                                                            ? act[0].id
                                                            : null,
                                                        partner_name:
                                                          act.length === 1
                                                            ? act[0].name
                                                            : null,
                                                        driver_hr_id: null,
                                                        driver_typed_name: null,
                                                        vehicle_id: null,
                                                        guide_hr_id: null,
                                                        guide_typed_name: null,
                                                        location_ids: [],
                                                      })
                                                  : undefined
                                              }
                                            />
                                          )}
                                          {seatFor(i)}
                                        </Fragment>
                                      );
                                    })}
                                    {seat?.uploaded &&
                                    seat.mode === "lettered" ? (
                                      <ArrangeBoard
                                        tour={seat}
                                        day={dayState}
                                        disabled={navDisabled || seatMoving}
                                        onMoveMany={(orders, to) =>
                                          moveSeatMany(
                                            seat.manifest_id,
                                            orders,
                                            to,
                                          )
                                        }
                                      />
                                    ) : null}
                                    {seat ? (
                                      <TourSeatingNotes
                                        tour={seat}
                                        error={
                                          seatError?.mid === seat.manifest_id
                                            ? seatError.text
                                            : null
                                        }
                                      />
                                    ) : null}
                                    {seatRemind?.mid === s.manifest_id ? (
                                      <p
                                        data-farm-out-remind
                                        role="status"
                                        className="mt-2 mb-0 rounded-[10px] border border-[#f0d080] bg-[#fff8e1] px-4 py-2.5 text-[12px] leading-[1.7] text-[#7C4A00]"
                                      >
                                        {seatRemind.text}
                                      </p>
                                    ) : null}
                                    {!closed && !viewOnly ? (
                                      <button
                                        type="button"
                                        disabled={secDisabled}
                                        onClick={() =>
                                          addVehicle(s.shift, s.manifest_id)
                                        }
                                        className={cn(ADDVAN_ADD, "mt-3.5")}
                                      >
                                        + Add vehicle
                                      </button>
                                    ) : null}
                                  </>
                                )}
                              </div>
                            </section>
                          );
                        };
                        const folded = day.sections.flatMap((s, i) =>
                          isFolded(s) ? [{ s, i }] : [],
                        );
                        // Private Tour 没有 Step 1 卡片，看有没有排车（Annie 2026-10-15：先收口，回头做）。
                        const privateTourIdx = day.sections.findIndex(
                          (s) => s.shift === "private_tour",
                        );
                        const privateTourSection =
                          privateTourIdx >= 0
                            ? day.sections[privateTourIdx]
                            : undefined;
                        // 有 Rezdy 订单（G82）就不收起：订单要看得见，哪怕还没排车。
                        const privateTourFolded =
                          !!privateTourSection &&
                          !day.private_orders?.length &&
                          !rows.some(
                            (r) => secOf(r) === secOf(privateTourSection),
                          );
                        return (
                          <>
                            {day.sections.map((s, i) =>
                              isFolded(s) ||
                              (privateTourFolded && i === privateTourIdx)
                                ? null
                                : renderSec(s, i),
                            )}
                            {folded.length || privateTourFolded ? (
                              <>
                                <EmptyToursToggle
                                  names={folded.map(({ s }) => s.title)}
                                  extra={
                                    privateTourFolded
                                      ? "Private Tour (no vehicles)"
                                      : undefined
                                  }
                                  open={showEmpty}
                                  onToggle={() => setShowEmpty((v) => !v)}
                                />
                                <div
                                  data-empty-sections
                                  hidden={!showEmpty}
                                  className="flex flex-col gap-4"
                                >
                                  {folded.map(({ s, i }) => renderSec(s, i))}
                                  {privateTourFolded && privateTourSection
                                    ? renderSec(
                                        privateTourSection,
                                        privateTourIdx,
                                      )
                                    : null}
                                </div>
                              </>
                            ) : null}
                          </>
                        );
                      })()}
                    </div>
                  </div>
                  <Rail
                    analysis={analysis}
                    guests={Object.fromEntries(
                      analysis.sections.flatMap((s) => {
                        const sec = day.sections.find(
                          (d) => secOf(d) === s.key,
                        );
                        const card =
                          tourCards?.date === day.run_date &&
                          sec &&
                          sec.shift === META.bus_tour_shift &&
                          sec.manifest_id != null
                            ? tourCards.byId[sec.manifest_id]
                            : undefined;
                        return card ? [[s.key, card.pax]] : [];
                      }),
                    )}
                    open={checkOpen}
                    onToggle={toggleCheck}
                    onGoto={(i, f) => focusRow(i, f)}
                    onGoSection={(k) => goSection(k)}
                    onGoNeedLook={canSend ? goNeedLook : undefined}
                    onGoFarm={goFarm}
                    onGoTarget={goTarget}
                  />

                  {!viewOnly &&
                  tourCards?.date === day.run_date &&
                  tourCards.any ? (
                    <CompletedBar
                      date={day.run_date}
                      done={tourCards.done}
                      onDone={completed}
                      onUnauthorized={redirectToLogin}
                      // 先把还没存的（包括 CCL 预填的车）存好；存不上就不标完成，原因写在底下的条上。
                      beforeComplete={() =>
                        unsaved ? saveRef.current() : Promise.resolve(true)
                      }
                      disabled={disabled}
                      // G290：Super Admin 或这天的 Open shift（后端算好）；旧后端没有 can_complete 时照旧只给 Super Admin。
                      canComplete={tourCards.canComplete ?? isSuperAdmin}
                    />
                  ) : null}
                </StepBox>
              </div>

              {/* Send：1 Send to drivers → 2 Morning Relay（早班发送）。都读存好的排车。 */}
              {canSend ? (
                <div
                  role="tabpanel"
                  id="panel-send"
                  aria-labelledby="tab-send"
                  hidden={tab !== "send"}
                  className="flex flex-col gap-[18px]"
                >
                  {/* Annie 2026-12-22 方案 A：只挡没存的团 / 轮，这里列出是哪几个（发送键旁边另有红字）。 */}
                  {unsavedList.length ? (
                    <div
                      role="alert"
                      data-unsaved-banner
                      className={cn(
                        BANNER,
                        "flex flex-wrap items-center gap-3",
                      )}
                    >
                      {/* 一句话 + 逐台链接，点哪台跳哪台（Annie 2027-01-01「现在页面上的信息太多了」，看过短版图）。 */}
                      <span
                        data-banner-text
                        className="mr-auto min-w-0 flex-1 max-sm:basis-full"
                      >
                        <b>{notSavedCount(unsavedCars)}.</b> Save to send:
                        <UnsavedVehicleLinks
                          list={unsavedCars}
                          onGo={goVehicle}
                        />
                      </span>
                      {/* Annie 2026-12-22「动手」：Back to Assign 跳到第一台没存的车（存不上的先跳）。 */}
                      <button
                        type="button"
                        data-back-to-assign
                        onClick={() =>
                          unsavedCars.length
                            ? goVehicle(firstToFix(unsavedCars))
                            : switchTab("assign")
                        }
                        className={cn(TM_BTN, "max-sm:order-last")}
                      >
                        Back to Assign
                      </button>
                    </div>
                  ) : null}
                  {/* 红字里的团名可以点：跳到这个团第一台没存的车（Annie 2026-12-22 Q1 = A）。 */}
                  <GoCarContext.Provider value={goAutoCar}>
                    <UnsavedCarsContext.Provider
                      value={{ list: unsavedCars, go: goVehicle }}
                    >
                      <RelayPanel
                        // manifestVersion 每次读好这一天（换天 / 存好 / 复制）都加一：面板跟着重建，
                        // 不留存之前读的司机名单（服务端按存好的排车发）。
                        key={`relay-${day.run_date}-${manifestVersion}`}
                        date={day.run_date}
                        active={tab === "send"}
                        unsaved={unsavedList}
                        unsavedCars={unsavedCars}
                        disabled={navDisabled}
                        onUnauthorized={redirectToLogin}
                        onCopyFirstRound={
                          canCopyFirstRound(META.relay_shifts[1])
                            ? copyFirstRoundFromSend
                            : undefined
                        }
                        // Relay list 前有没存的改动：先存（只读的人不存，直接看已保存的）。
                        onSave={viewOnly ? undefined : () => saveRef.current()}
                        // 131：Tour bus pick up 每个团的节头用团色（同 Assign 团卡片 / Bus Manifest）。
                        tourColors={colorByManifestId}
                        onPulled={(pull) => applyRelayPull(day.run_date, pull)}
                        // Annie 12-24「可以把这个红框放到那个round的上面么」：每轮上面一个红框，Fix it 跳到 Assign 那一轮的红字行。
                        onFixNoCar={goNoCar}
                        /* G307（Annie 2026-11-13「need a look放得太朝下了，没人会注意」，11-19 选 B「0单时就不出现」+「动手」）：
                    Need a look 那一块位置不动（Step 2 最下面），Send 标签最上面加一条橙色提醒，View › 滚过去（同 Schedule check 的 Fix ›）。
                    数字同 Schedule check（同一次 relay-pull 读）；0 单 / 读不到不出。不能发送的人没有 Send 标签，自然看不到。 */
                        // 它上面还有一条自动发的红框（面板里出）。
                        needLook={
                          needLook?.date === day.run_date && needLook.n > 0 ? (
                            <div
                              role="status"
                              data-need-look-alert
                              className={cn(
                                BANNER,
                                "flex flex-wrap items-center gap-3",
                              )}
                            >
                              <span className="mr-auto">
                                ⚠ {plural(needLook.n, "order")} in Need a look —
                                these guests will not get the morning reminder
                                until each one is sorted out.
                              </span>
                              <button
                                type="button"
                                data-need-look-view
                                onClick={goNeedLook}
                                className="cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-[#1d4ed8] underline underline-offset-2 hover:text-[#1e40af]"
                              >
                                View ›
                              </button>
                            </div>
                          ) : null
                        }
                      />
                    </UnsavedCarsContext.Provider>
                  </GoCarContext.Provider>
                </div>
              ) : null}
            </>
          )}

          {/* G203 第四批：这一天的排车改动记录（后端 dispatch.edit 才能读；partner、没有 edit 的不出、不请求）。
            换日期、存好一块（day.version 变了）就重读。 */}
          {day && !perms.isPartner && perms.can("dispatch.edit") ? (
            <div className="mt-[18px]">
              <ActionLogPanel
                refreshKey={`${day.run_date}|${day.version ?? ""}`}
                reloadOnOpen
                onUnauthorized={redirectToLogin}
                load={(before, signal) =>
                  fetchActionLog("/api/dispatch/action-log", before, signal, {
                    date: day.run_date,
                  })
                }
              />
            </div>
          ) : null}

          {/* 旧 `.savebar`：内容栏里贴底（sticky）。改动自动保存（Annie 2026-10-15），这条只在存不上 / 出错时出现，写原因。 */}
          {actionError ? (
            <div
              data-save-error
              className="sticky bottom-3 z-40 mt-4 rounded-xl border border-white/16 bg-[rgba(6,16,28,.92)] px-3.5 py-[11px] shadow-[0_10px_30px_rgba(0,0,0,.35)] backdrop-blur-[9px]"
            >
              <div
                role="status"
                className="pr-10 text-[13px] leading-[1.45] font-semibold text-[#fecaca]"
              >
                {actionError}
              </div>
            </div>
          ) : null}

          {rosterOpen && roster ? (
            <RosterDialog
              roster={roster}
              canAdd={canAddRoster}
              canEdit={canAddRoster && roster.can_edit === true}
              onClose={() => setRosterOpen(false)}
              onAdded={rosterAdded}
              onEdited={rosterEdited}
              onUnauthorized={redirectToLogin}
            />
          ) : null}

          {farmNotice && day ? (
            <FarmOutNoticeDialog
              manifestId={farmNotice.mid}
              tourName={farmNotice.tourName}
              date={day.run_date}
              orders={farmNotice.orders}
              onClose={() => setFarmNotice(null)}
              onDone={() => setSeatVersion((v) => v + 1)}
            />
          ) : null}

          {sendAsk === "show" &&
          tab === "send" &&
          !pending &&
          canFix &&
          unsavedCars.length ? (
            <SendUnsavedDialog
              list={unsavedCars}
              ccl={cclImportId != null}
              pull={
                autoPull && autoPull.date === day?.run_date
                  ? autoPull.pull
                  : null
              }
              date={day?.run_date ?? ""}
              colors={colorByManifestId}
              onGo={goVehicle}
              onClose={() => setSendAsk(null)}
            />
          ) : null}
          {pending?.kind === "leave" ? (
            <ConfirmDialog
              title={notSavedCount(unsavedCars)}
              confirmLabel="Leave without saving"
              busyLabel="Loading…"
              danger
              onClose={() => setPending(null)}
              onConfirm={async () => {
                const to = pending.to;
                setPending(null);
                await goTo(to);
                return { status: "ok" };
              }}
            >
              <p>
                {unsavedCars.map(fullName).join(", ")}. Leave and lose the
                changes?
              </p>
            </ConfirmDialog>
          ) : pending?.kind === "copy" && day?.copy_from ? (
            <ConfirmDialog
              title={`Copy ${fmtShort(day.copy_from)}?`}
              confirmLabel="Copy and replace"
              busyLabel="Copying…"
              danger
              onClose={() => setPending(null)}
              onConfirm={copy}
            >
              <p>
                This will replace everything already scheduled on this day
                {pendingSave
                  ? ", including your changes that are not saved yet"
                  : ""}
                . It is saved right away.
              </p>
            </ConfirmDialog>
          ) : null}
        </Shell>
      </CclKeepContext.Provider>
    </ViewOnly.Provider>
  );
}

/**
 * Step 2 按钮条里 Import history 旁边的键（G192 Q1 A）。图标：细线两个人形、橙色 #f97316
 *（Annie 2026-10-26「用你推荐的人形，但是要C的颜色」，图标 preview 第 2 版 D）；按钮照旧是灰描边键。
 */
function RosterButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      data-roster-open
      onClick={onClick}
      className={cn(BTN_GHOST, "inline-flex items-center gap-[7px]")}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#f97316"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        data-roster-icon
        className="size-4 flex-none"
      >
        <circle cx="9" cy="8" r="3.2" />
        <path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" />
        <circle cx="16.5" cy="9" r="2.6" />
        <path d="M15.5 14.2c2.6-.3 4.6 1.3 5 4.3" />
      </svg>
      Drivers &amp; guides
    </button>
  );
}

/** 两个字母的头像缩写（新加的司机；下次读这一天后端给的为准）。 */
function initialsOf(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return (
    parts.length > 1
      ? parts[0][0] + parts[parts.length - 1][0]
      : name.slice(0, 2)
  ).toUpperCase();
}

/** 按名字插进已排好的名单（不重排别的人）。 */
function insertByName<T extends { name: string }>(list: T[], item: T): T[] {
  const at = list.findIndex(
    (x) =>
      x.name.localeCompare(item.name, undefined, { sensitivity: "base" }) > 0,
  );
  return at < 0
    ? [...list, item]
    : [...list.slice(0, at), item, ...list.slice(at)];
}

function Shell({
  children,
  gutter = false,
}: {
  children: React.ReactNode;
  /** Schedule check 浮窗展开：宽屏右边让出位置，不盖住内容（窄屏浮窗直接盖在上面，用胶囊折起）。 */
  gutter?: boolean;
}) {
  // 底色、外边距由整站外框（照 base.html）给；白卡片里的字靠 text-stone-800 以外各自写死的颜色。
  return (
    // Dispatch 整页常规粗细的字一律 500（Annie 2026-10-31「你把页面上400的都改成500」「dispatch这一页」）；
    // 下拉里的选项 Chrome 只认 option 自己的粗细，所以也给 option 设。
    <main
      className={cn(
        "font-medium text-stone-800 [&_option]:font-medium",
        gutter && "min-[1301px]:pr-[330px]",
      )}
    >
      {children}
    </main>
  );
}

/**
 * Dispatch 顶上的 Driver page ↗ / Guide page ↗（Annie 2026-11-19 选 B）：尺寸、字色同 BTN_GHOST（Today），
 * 边框和底色照 Tracking 图标（tracking-widget.tsx）：--ac 的 38% 细边、12% 淡底，鼠标移上去 14px 同色光。
 */
const PAGE_BTN =
  "tag-glow [--g:var(--ac)] inline-flex h-8 items-center rounded-[9px] border border-[color-mix(in_srgb,var(--ac)_38%,transparent)] bg-[color-mix(in_srgb,var(--ac)_12%,transparent)] px-[13px] text-[12.5px] whitespace-nowrap text-[#cbd5e1] no-underline transition hover:shadow-[0_0_14px_color-mix(in_srgb,var(--ac)_35%,transparent)] focus-visible:shadow-[0_0_14px_color-mix(in_srgb,var(--ac)_35%,transparent)] focus-visible:outline-none";

/** 旧 `.sitem`：图标块 + 大数字 + 小字；第二格起左边一条竖线。 */
function Stat({
  icon,
  value,
  label,
  border = false,
}: {
  icon: string;
  value: React.ReactNode;
  label: string;
  border?: boolean;
}) {
  return (
    // 四格等宽、图标对齐，数字在上、说明在下（置顶 70）；窄了说明字截成「…」。
    <div
      className={cn(
        "flex min-w-0 flex-1 basis-0 items-center gap-2.5 px-[clamp(8px,1.2vw,16px)] py-1.5 max-sm:gap-1 max-sm:px-1.5 max-sm:py-1",
        border && "border-l border-white/10",
      )}
    >
      <span
        aria-hidden
        className="flex size-6 flex-none items-center justify-center rounded-lg bg-white/[.07] text-[12px] max-sm:hidden"
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-col leading-[1.15]">
        <span className="text-[17px] font-bold whitespace-nowrap text-white tabular-nums max-sm:text-[14px]">
          {value}
        </span>
        <span
          className="truncate text-[11.5px] text-[#94a3b8] max-sm:text-[10.5px]"
          title={label}
        >
          {label}
        </span>
      </span>
    </div>
  );
}

/** 卡头时间胶囊里的钟（旧 `.card-header .when` 的背景图）。 */
function ClockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="#2f5fb3"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
      className="size-3.5 flex-none"
    >
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

/** staff 自己动过手、还有没存的（CCL 不碰这种）。edited = staffEditedRef。 */
function staffDirty(
  edited: boolean,
  cur: { base: DispatchRow[]; rows: DispatchRow[] },
): boolean {
  return edited && countChanges(cur.base, withoutAutoWindows(cur.rows)) > 0;
}

/** Pull from Discord 上的 Discord 标志（旧 `.btn-discord .dico`）。 */
/**
 * 步骤框正下方的 CCL 通知（Annie 2026-10-31「加在assign和send的框下面，做的漂亮一些」，选「样子 1 · 左边琥珀色条 + Discord 图标」）：
 * 只在 CCL 有改版还没 Apply 时出现；点「Review changes ↓」滚到下面 Step 2 的 Apply changes 卡。琥珀描边键，不是蓝色（蓝色只给提交）。
 */
function CclNotice({
  count,
  day,
  onReview,
}: {
  count: number;
  day: string;
  onReview: () => void;
}) {
  return (
    <div
      role="status"
      data-ccl-notice
      className="mb-[18px] flex flex-wrap items-center gap-3.5 rounded-[14px] border border-l-4 border-[rgba(251,191,36,.35)] border-l-[#fbbf24] bg-[linear-gradient(90deg,rgba(251,191,36,.12),rgba(251,191,36,.04))] px-[18px] py-3"
    >
      <span
        aria-hidden
        className="flex size-[34px] flex-none items-center justify-center rounded-[10px] bg-[#5865F2] text-white"
      >
        <DiscordIcon />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14.5px] font-bold text-white">
          CCL posted {count} change{count === 1 ? "" : "s"} for {fmtShort(day)}
        </span>
        <span className="mt-0.5 block text-[12px] text-[#fde68a]">
          Not applied yet — the buses below still show the saved plan.
        </span>
      </span>
      <button
        type="button"
        onClick={onReview}
        className="flex-none cursor-pointer rounded-[9px] border border-[#fbbf24] bg-transparent px-3.5 py-1.5 text-[12.5px] font-bold whitespace-nowrap text-[#fbbf24] hover:bg-[rgba(251,191,36,.12)]"
      >
        Review changes ↓
      </button>
    </div>
  );
}

function DiscordIcon() {
  return (
    <svg
      viewBox="0 0 127.14 96.36"
      aria-hidden="true"
      className="h-[13px] w-[17px] flex-none"
    >
      <path
        fill="currentColor"
        d="M107.7,8.07A105.15,105.15,0,0,0,81.47,0a72.06,72.06,0,0,0-3.36,6.83A97.68,97.68,0,0,0,49,6.83,72.37,72.37,0,0,0,45.64,0,105.89,105.89,0,0,0,19.39,8.09C2.79,32.65-1.71,56.6.54,80.21h0A105.73,105.73,0,0,0,32.71,96.36,77.7,77.7,0,0,0,39.6,85.25a68.42,68.42,0,0,1-10.85-5.18c.91-.66,1.8-1.34,2.66-2a75.57,75.57,0,0,0,64.32,0c.87.71,1.76,1.39,2.66,2a68.68,68.68,0,0,1-10.87,5.19,77,77,0,0,0,6.89,11.1A105.25,105.25,0,0,0,126.6,80.22h0C129.24,52.84,122.09,29.11,107.7,8.07ZM42.45,65.69C36.18,65.69,31,60,31,53s5-12.74,11.43-12.74S54,46,53.89,53,48.84,65.69,42.45,65.69Zm42.24,0C78.41,65.69,73.25,60,73.25,53s5-12.74,11.44-12.74S96.23,46,96.12,53,91.08,65.69,84.69,65.69Z"
      />
    </svg>
  );
}

function HowToUse({
  keep,
  farmOut,
  openWindow,
  takeOver,
}: {
  /** 后端有 Keep 才写那两句（同红条上的 Keep 键）。 */
  keep: boolean;
  farmOut: boolean;
  /** K3 A：Take over 那一行只给 Super Admin 看。 */
  takeOver: boolean;
  /** 147：Super Admin 读得到时写存着的时间段；别人读不到 ⇒ 写默认 12:00 AM–10:00 AM（同 preview ④ 原文）。 */
  openWindow: OpenTodayWindow | null;
}) {
  // 手机上跟着 Step 2 标题后的「i」显示 / 收起。
  const stepHide = useStepInfoHide();
  const winStart = openWindow ? fmtHhmm(openWindow.start) : "12:00 AM";
  const winEnd = openWindow ? fmtHhmm(openWindow.end) : "10:00 AM";
  return (
    <details className={cn(HOWTO, stepHide)}>
      <summary className={HOWTO_SUMMARY}>
        📖 How to use — Buses &amp; drivers
      </summary>
      <ol className={HOWTO_OL}>
        <li>
          Which day opens: If you are on today&rsquo;s Open shift in the
          published Staff Schedule, Dispatch opens on today each time you open
          it between <span data-howto-window>{winStart}</span> and{" "}
          <span data-howto-window-end>{winEnd}</span> (Las Vegas time; Super
          Admin can change these times). Everyone else: if you signed in between
          12:00 AM and 8:30 AM (Las Vegas time), Dispatch opens on today until
          you sign in again; otherwise it opens on tomorrow. Change the day any
          time &mdash; the page stays on the day you picked.
        </li>
        <li>
          CCL&rsquo;s schedule fills in the buses and drivers. Orange text means
          a name or vehicle did not match: pick it from the list, or choose
          &quot;Not in the list? Type a name...&quot; once (Annie is emailed to
          add the person to Human Resource).
        </li>
        <li>
          No tracking (red) under a vehicle means it has no live GPS. Guests on
          it still get the link and can check in; the text doesn&rsquo;t mention
          live tracking.
        </li>
        <li>
          Schedule check (right side) lists everything not done yet: a vehicle
          with no driver, guide, vehicle or hotel, a tour or round with guests
          but no vehicle, orders in Need a look, and more. Fix › takes you
          there. It shows &#10003; All good only when nothing is left. Nothing
          in it stops you from saving.
        </li>
        <li>
          Morning Relay: pick each car&rsquo;s hotels in Add hotel. 2nd Round:
          Copy 1st Round copies the cars, drivers and hotels.
        </li>
        {/* Relay 没车停的酒店 + 下拉人数（Annie 2026-12-24「是，红字和下拉人数先动手」，preview CJotSUD5CQMEMNw2poqVEr v2）。 */}
        <li data-howto-relay-nocar>
          Morning Relay: red text at the top of a round lists hotels that have
          guests in that round but no relay car stopping there, with the number
          of guests (for example &ldquo;MGM Grand (4)&rdquo;). Add the hotel to
          a car, then Save. It is only a reminder: you can still save and send.
          It goes away when every hotel with guests has a car. In Add hotel, the
          number after each Las Vegas hotel is its guests in that round, for
          example &ldquo;MGM Grand (4)&rdquo;; (0) means no guests in that
          round. On the Send tab, a red box above each round lists the same
          hotels, from the saved schedule; Fix it takes you to that round on the
          Assign tab.
        </li>
        {/* Relay 助理（Annie 2026-12-15「动手」；原句后端 ee 给）。 */}
        <li data-howto-relay-assistant>
          Tick Needs assistant on a Morning Relay car, then pick a guide (or
          type a name). The assistant gets the same text and link as the driver
          when you press Send to drivers. A typed-in name can&rsquo;t receive
          the text.
        </li>
        {/* Morning Relay 填位（Annie 12-13「动手」，preview NUv3d4u5xznXjesDSYQrkt ① 原文；取代 12-11 座位提醒那句）。 */}
        <li data-howto-relay-seats>
          Morning Relay: under each car&rsquo;s vehicle you see its guests in
          that round, its seats, and how many seats are free,
          &ldquo;Full&rdquo;, or how many short. Each hotel shows its guests for
          that car. If a car is short, the line turns amber and the card and
          Schedule check show &ldquo;Not enough seats&rdquo;. It is only a
          reminder: you can still save and send (a car may make two trips). The
          numbers are the guests the relay list gives that car, from the last
          Save; after you change a car&rsquo;s hotels, Save to update them.
        </li>
        {/* G420（Annie 2026-12-10「G420 Q1选A动手」，preview 6fMsRqciSu8AmuEMYJqgMA ④ 原文）。 */}
        <li data-howto-add-hotel-groups>
          Add hotel lists Las Vegas hotels first, then Shuttle Pick up stops,
          then Event Pick up places, each A to Z. The type comes from Settings
          &rsaquo; Pickup Locations.
        </li>
        {/* Private Tour 手填接客酒店（Annie 2026-12-27「动手」，preview 66F9ku9ErnhSq61bhMSRiW v3 原文；接口 pt-typed-hotel-2026-12-27）。 */}
        <li data-howto-private-typed-hotel>
          Private Tour: if the guest&rsquo;s hotel is not in Add hotel, type it
          in the Type a hotel box next to it. When you pick the order, the hotel
          from the booking fills in if the vehicle has none yet; change it if
          needed. A typed hotel is only for that vehicle and is not added to
          Pickup Locations.
        </li>
        {/* G368（后端 2c 契约 2026-12-02）：导游空着不再算 Driver & Guide。 */}
        <li data-howto-required>
          Before you send, fill in every vehicle: a driver and a bus number, and
          for a Bus Tour a guide. If the driver also guides, pick Driver &amp;
          Guide; an empty guide box no longer counts as Driver &amp; Guide. A
          vehicle that isn&rsquo;t complete: its driver and guide are not
          texted, and its guests&rsquo; reminder is held until you fill it in or
          press Send anyway. Farm out cars are not checked.
        </li>
        <li>
          &quot;Not on a bus&quot; (orange) lists orders with no room. Drag an
          order onto another bus of the tour, or pick the bus in its list.
        </li>
        {/* G485（Annie 2026-12-26「把bus 编号的ABC增加到FG，然后再多一个手填的选项」；后端接口原句）。 */}
        <li data-howto-bus-letter-typed>
          Bus letter: pick A&ndash;G, or choose &quot;Type a bus letter...&quot;
          to type your own (for example Blue Coach). Two buses on one tour
          cannot have the same letter.
        </li>
        {/* G388（Annie 2026-11-30「1.2动手」，preview 39ChnzfapqLDP3mygMTw6c 英文原文）。 */}
        <li data-howto-bus-letters>
          A tour with one of our buses does not need a bus letter. With 2 or
          more of our buses, give each bus its own letter (A, B &hellip;) before
          you save; farm out cars do not count. Changing or swapping a
          bus&rsquo;s letter keeps its guests on that bus.
        </li>
        <li>
          Arrange seats lists each bus by hotel, A to Z, with the same hotel
          together. Click a hotel above a list to tick all its orders (click
          again to untick; you can pick several), then pick the bus under the
          lists and click Move selected orders.
        </li>
        {/* 135 题 2 B（Annie 2026-11-13「135  -1A 2B」「动手」）：跟 Farm out 键一起显示（看不到 Farm out 就不写这一句）。 */}
        {farmOut ? (
          <li data-howto-farm-out-other-day>
            Send farm out notice: if the day is not today (Los Angeles time), a
            box shows that day in large red letters. Click &ldquo;Yes, I need to
            send for &hellip;&rdquo; only if you really mean to send for that
            day; Cancel sends nothing. Farm out notices are usually sent the day
            before, so the box shows almost every time.
          </li>
        ) : null}
        <li>
          A yellow bar means CCL posted a change: Apply changes puts it on the
          page.
        </li>
        <li data-howto-ccl-removed>
          Your private notes are never changed by CCL. When CCL drops a vehicle,
          Apply changes keeps it on the page in red (&ldquo;CCL removed this
          car&rdquo;) and Schedule check lists it at the top. Remove it or
          change it to another vehicle, then Save. Until you do, Send to driver
          and Send to guide are blocked for this day. Changing only the driver,
          guide, hotels or bus letter keeps it red.
          {keep ? (
            <span data-howto-ccl-keep>
              {" "}
              Press Keep if you still need this vehicle, then Save. Once saved,
              the vehicle stays for that day even if CCL&rsquo;s later versions
              leave it out.
            </span>
          ) : null}
        </li>
        <li data-howto-ccl-unmatched>
          If CCL writes a name or vehicle that matches nobody, or leaves it
          empty, what you saved stays. An orange line under the box shows what
          CCL wrote.
        </li>
        <li data-howto-ccl-changed>
          After Apply changes, CCL changes only the driver, guide or vehicle it
          lists. Under each one it changed, &ldquo;Changed by CCL: was
          &hellip;&rdquo; shows what was there before (&ldquo;Filled by
          CCL&rdquo; if it was empty). These notes go away when you Save.
        </li>
        <li>
          Press Save next to Edit to save that tour &mdash; all its cars are
          saved together. Changes save by themselves only after 10 minutes
          without activity on the page. If you leave or change the day before
          saving, the page asks first. A red message says what to fix. Only one
          person can edit a day at a time.
        </li>
        {/* Annie 2026-12-22「动手」（preview LWA9isS8xyDWjVsj6FEwog 第七节原文）。 */}
        <li data-howto-unsaved-vehicle>
          A vehicle with changes that aren&rsquo;t saved has a yellow note
          saying what you changed; press Save on that vehicle. If it
          couldn&rsquo;t be saved, the note is red and says what to fix first.
          Next unsaved vehicle takes you to the next one.
        </li>
        {takeOver ? (
          <li data-howto-take-over>
            Super Admin: if someone else is editing this day, press Take over on
            the yellow bar to edit it yourself. Their changes that weren&rsquo;t
            saved are lost, and they see a message within a minute.
          </li>
        ) : null}
      </ol>
    </details>
  );
}
