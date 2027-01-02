"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { NoticeBell } from "@/components/notice-bell/notice-bell";
import {
  TrackingBanner,
  TrackingNotice,
} from "@/components/tracking-ui/banners";
import {
  BROADCAST_COUNT_HOW_TO,
  BROADCAST_TEXTS_HOW_TO,
  BroadcastButton,
  BroadcastCountDot,
} from "@/components/tracking-ui/broadcast-button";
import { trackingFont } from "@/components/tracking-ui/font";
import { BroadcastDialog } from "@/components/ui/broadcast-dialog";
import { ColumnPicker } from "@/components/ui/column-picker";
import { ConversationModal } from "@/components/ui/conversation-modal";
import { HowToUse } from "@/components/ui/how-to-use";
import { SelectMenu } from "@/components/ui/select-menu";
import { describeError, isStatus } from "@/lib/api-errors";
import { toggleTakeAction } from "@/lib/booking-notes-api";
import { isYmd, laToday, shiftYmd } from "@/lib/la-date";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { fetchTourTypes } from "@/lib/tour-send-api";
import {
  buildTourExportUrl,
  fetchTourBroadcasts,
  fetchTourTracking,
  updateMtlvTicketStatus,
  updateTourConfirmation,
} from "@/lib/tour-tracking-api";
import { withoutMoneyHeaders } from "@/lib/money-view";
import { usePermissions } from "@/lib/staff-permissions";
import { useTick } from "@/lib/use-tick";
import { fetchUserPref, saveUserPref } from "@/lib/user-prefs-api";
import { cn, takeSearchParam } from "@/lib/utils";
import { useAnyDateSearch } from "@/components/tracking-ui/any-date-search";
import { ChatNotFound } from "@/components/tracking-ui/chat-not-found";
import { useOpenChatFromUrl } from "@/lib/open-chat-param";
import type {
  BroadcastLogEntry,
  TourTracking,
  TourTrackingRow,
  TourTypeOption,
} from "@/types";

import {
  broadcastCandidates,
  broadcastRows,
  COLUMN_ORDER_CACHE_KEY,
  COLUMN_VIS_KEY,
  computeStats,
  defaultOrder,
  emailBadgeOf,
  hasSyncFields,
  isUnsent,
  isShuttleTourType,
  matchesSearch,
  SHUTTLE_PILL,
  shuttleProductLabel,
  matchesTourPill,
  ORDER_STATUS_AFTER_KEY,
  orderRows,
  orderStatusAfter,
  parseLegacyOrder,
  parseTabletOrder,
  parseVis,
  POLL_INTERVAL_MS,
  smsBadgeOf,
  statusOf,
  SYSTEM_COLUMNS,
  type SystemColumnKey,
  TABLET_COLUMN_ORDER_KEY,
  tabletDefaultOrder,
  toLegacyOrder,
  type TourColumnVis,
  tourMeta,
  tourPills,
  toursOnDate,
  UNSENT_NOTE,
  UNSENT_ROW_BG,
  uploadedHeaders,
  visibleColumns,
  withOrderStatus,
} from "./config";
import { LunchDialog } from "./lunch-dialog";
import { TourTable } from "./tour-table";
import { PageShortcutBar } from "@/components/nav/page-shortcut-bar";
import {
  PhoneMore,
  PhoneShortcutStar,
  usePhoneInfo,
} from "@/components/ui/phone";
import { PageLink } from "@/components/ui/page-link";
import { TourUploadDialog } from "./tour-upload-dialog";
import { useTrackingSyncSwitch } from "./sync-switch";
import { setVisibleInterval } from "@/lib/visible-poll";
import { isTabletNow, useIsTablet } from "@/lib/tablet";

type LoadState =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: TourTracking };

/** WhatsApp 窗口倒计时自己走，不等 60 秒一轮。 */
const CLOCK_TICK_MS = 30_000;
/** 新消息提示条最多直接列几单。 */
const BANNER_MAX = 3;
/** ⬆ Upload 键（Annie 2026-11-17「把upload隐藏吧」，题 7「所有人都隐藏」）：false = 不出；弹窗和代码留着。 */
const SHOW_UPLOAD = false;

const STATUS_FILTERS: readonly { value: string; label: string }[] = [
  { value: "", label: "All Statuses" },
  { value: "yes", label: "YES" },
  { value: "modify_req", label: "Modify" },
  { value: "modified", label: "Modified" },
  { value: "pending", label: "Pending" },
  { value: "cancel", label: "Cancel" },
];

function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 无痕窗口等存不了：只是下次不记得。
  }
}

const messageCount = (r: TourTrackingRow) => r.notes_count + r.wa_count;

/** G180 How to use（题 6 A 原文，Annie 2026-11-05「同意全部推荐，动手」）：加在最前面。 */
const SYNC_HOW_TO =
  "Every order in the Main manifest shows here. A grey row means nothing has been sent for that order yet: no confirmation, Last Minute, Shuttle or Broadcast message (Morning pickup messages don't count). Grey rows are listed below the others, are not counted in the numbers at the top, and show — in Status. Once a message is sent, the row is no longer grey and moves up, even if the message failed; check the Email and SMS columns to see if it arrived. The guest's reply is in Status. A rescheduled order shows as a grey row on its new date. Order Status comes from the Order List: if an order is put on hold or cancelled, it shows On hold or Cancelled there, and the row stays as a record. ⇄ Farmed out means the order was handed to a partner.";
/** 题 6 A：接在 Broadcast 那一条后面。 */
const SYNC_BROADCAST_HOW_TO =
  "The list includes guests in grey rows too. On hold and Cancelled orders are left out. Once it is sent, those rows are no longer grey and move up.";

export function TourTrackingView() {
  // date 为空表示还没在浏览器里算出要看哪天（避免服务端 / 浏览器不一致）。
  const [date, setDate] = useState("");
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [tourTypes, setTourTypes] = useState<TourTypeOption[]>([]);
  const [typesError, setTypesError] = useState<string | null>(null);
  const [broadcasts, setBroadcasts] = useState<BroadcastLogEntry[]>([]);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [tourFilter, setTourFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [order, setOrder] = useState<SystemColumnKey[]>(defaultOrder);
  // 平板（iPad）另有一套列顺序，只存在这台 iPad 上，不读不写账号的 tour_col_order（Annie 2026-12-22 ①② Q1 A）。
  const isTablet = useIsTablet();
  useEffect(() => {
    if (isTablet)
      setOrder(
        parseTabletOrder(readLocal(TABLET_COLUMN_ORDER_KEY)) ??
          tabletDefaultOrder(),
      );
  }, [isTablet]);
  const [vis, setVis] = useState<TourColumnVis>({ hide: [], file: [] });
  const [uploadOpen, setUploadOpen] = useState(false);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  // partner 不能群发（Annie 2026-10-27「发送只能是我们内部员工发送」）：没有 📣 Broadcast 键。
  const perms = usePermissions();
  // 员工也按勾（Annie 2026-10-30 置顶 10c）：没勾 broadcast.send 看不到群发键；总开关关着照旧全给，Super Admin 全给。
  const canBroadcast = useTick("broadcast.send");
  const noBroadcast = perms.partnerLacks("broadcast.send") || !canBroadcast;
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [lunchId, setLunchId] = useState<number | null>(null);
  /** 置顶 115 题 8 A：手机上午餐小卡收进 i。 */
  const lunchInfo = usePhoneInfo("Lunch counts", { onPaper: true });
  /** 状态下拉改了还没按 ✓ 的（按行 id）。 */
  const [drafts, setDrafts] = useState<Map<number, string>>(new Map());
  const [busyId, setBusyId] = useState<number | null>(null);
  const [newMessageIds, setNewMessageIds] = useState<number[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const redirectingRef = useRef(false);
  /** 只认最新一次请求的结果：换日期以后，旧日期晚到的响应丢掉。 */
  const requestSeqRef = useRef(0);
  /** 当前看的日期：写完 / 弹窗回调里重拉用它，点的时候那天已经换走了也不会把旧日期的行拉回来。 */
  const dateRef = useRef(date);
  dateRef.current = date;
  /** 上一轮各单的消息数（按 id），用来发现新消息；换日期时清空。 */
  const lastCountsRef = useRef<Map<number, number> | null>(null);
  /** 这次打开后拖过列：账号里的列顺序晚到时不再覆盖。 */
  const orderTouchedRef = useRef(false);
  /** 搜索不限日期：页面一打开就要用（hook 在下面才建好）。 */
  const arriveRef = useRef<(order: string, from: string, target: string) => void>(() => {});

  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("date");
    const startDate = isYmd(fromUrl) ? fromUrl : laToday();
    setDate(startDate);
    // dashboard 订单查询的「Open tracking →」带 ?q=单号：搜索框预填这一单。
    const q = takeSearchParam("q");
    setSearch(q ?? "");
    // 搜索不限日期（Q4 A）：从 Tickets Tracking 带过来的还带 ?from=原来那天 ⇒ 读到这一天就定位、蓝条给 ← Back。
    const cameFrom = takeSearchParam("from");
    if (q && cameFrom && isYmd(cameFrom))
      arriveRef.current(q, cameFrom, startDate);
    setVis(parseVis(readLocal(COLUMN_VIS_KEY)));
    // G180：账号里只有 17 个旧列；Order Status 排在哪一列后面另记在本机。
    const statusAfter = readLocal(ORDER_STATUS_AFTER_KEY);
    const cached = parseLegacyOrder(readLocal(COLUMN_ORDER_CACHE_KEY));
    setOrder(withOrderStatus(cached ?? defaultOrder(), statusAfter));
    const controller = new AbortController();
    // 列顺序跟着账号（tour_col_order，和旧页面共用、存列号）：本机缓存先画，账号里的到了再覆盖。
    // 没存过（null）或读不到就保持本机的（同旧页面）。
    fetchUserPref("tour_col_order", controller.signal)
      .then((raw) => {
        const remote = parseLegacyOrder(raw);
        if (remote && !orderTouchedRef.current && !isTabletNow()) {
          setOrder(withOrderStatus(remote, readLocal(ORDER_STATUS_AFTER_KEY)));
          writeLocal(COLUMN_ORDER_CACHE_KEY, toLegacyOrder(remote));
        }
      })
      .catch(() => {
        // 用本机的。
      });
    fetchTourTypes(controller.signal)
      .then(setTourTypes)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) redirectToLogin();
        else setTypesError(describeError(error));
      });
    return () => controller.abort();
  }, [redirectToLogin]);

  // 置顶 95：开关存好后静悄悄重读这一天（灰行跟着出 / 不出）。
  const reloadRef = useRef<() => void>(() => {});
  const syncSwitch = useTrackingSyncSwitch(() => reloadRef.current());

  const load = useCallback(
    async (target: string, silent: boolean) => {
      const seq = ++requestSeqRef.current;
      if (!silent) setState({ kind: "loading" });
      try {
        const [data, sent] = await Promise.all([
          fetchTourTracking(target),
          // 群发记录只是参考信息，拉不到不影响表格。
          fetchTourBroadcasts(target).catch(() => null),
        ]);
        if (seq !== requestSeqRef.current) return;
        // 和上一轮比，消息数变多的单进提示条（第一轮只记基线，不提示）。
        const counts = new Map(data.rows.map((r) => [r.id, messageCount(r)]));
        const previous = lastCountsRef.current;
        if (previous) {
          const grown = data.rows
            // 上一轮没有的单（换到这天、刚补录的）不算新消息（同旧页面）。
            .filter(
              (r) =>
                previous.has(r.id) && messageCount(r) > previous.get(r.id)!,
            )
            .map((r) => r.id);
          if (grown.length)
            setNewMessageIds((ids) => [...new Set([...grown, ...ids])]);
        }
        lastCountsRef.current = counts;
        setState({ kind: "ready", data });
        if (sent) setBroadcasts(sent);
        setRefreshError(null);
        setNow(Date.now());
      } catch (error) {
        if (seq !== requestSeqRef.current) return;
        if (isStatus(error, 401)) redirectToLogin();
        else if (isStatus(error, 403)) setState({ kind: "forbidden" });
        else if (silent) setRefreshError(describeError(error));
        else setState({ kind: "error", message: describeError(error) });
      }
    },
    [redirectToLogin],
  );

  useEffect(() => {
    if (!date) return;
    // 地址栏跟着日期走，刷新 / 分享链接还是这一天。
    const url = new URL(window.location.href);
    url.searchParams.set("date", date);
    window.history.replaceState(null, "", url);
    lastCountsRef.current = null;
    setNewMessageIds([]);
    setBroadcasts([]);
    setDrafts(new Map());
    void load(date, false);
  }, [date, load]);

  // 每 60 秒静默重拉整表（不闪 Loading）。
  useEffect(() => {
    if (!date) return;
    return setVisibleInterval(() => void load(date, true), POLL_INTERVAL_MS);
  }, [date, load]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  function saveOrder(next: SystemColumnKey[]) {
    orderTouchedRef.current = true;
    setOrder(next);
    if (isTablet) {
      writeLocal(TABLET_COLUMN_ORDER_KEY, JSON.stringify(next));
      return;
    }
    const payload = toLegacyOrder(next);
    writeLocal(COLUMN_ORDER_CACHE_KEY, payload);
    writeLocal(ORDER_STATUS_AFTER_KEY, orderStatusAfter(next));
    // partner 不存账号偏好（后端 G204 对 partner 的列 / 版面 key 回 403），只记在本机。
    if (perms.partnerView) return;
    saveUserPref("tour_col_order", payload).catch(() => {
      // 存不进账号时这台电脑上照样记得。
    });
  }

  function moveColumn(from: SystemColumnKey, to: SystemColumnKey) {
    // 往右拖放在目标后面、往左拖放在目标前面（同旧页面；列顺序和旧页面共用，落点必须一样）。
    const toIndex = order.indexOf(to);
    const next = order.filter((k) => k !== from);
    next.splice(toIndex, 0, from);
    saveOrder(next);
  }

  function updateVis(next: TourColumnVis) {
    setVis(next);
    writeLocal(COLUMN_VIS_KEY, JSON.stringify(next));
  }

  reloadRef.current = () => {
    if (date) void load(date, true);
  };

  function changeDate(next: string) {
    if (!isYmd(next) || next === date) return;
    setTourFilter("");
    setRefreshError(null);
    setActionError(null);
    setDate(next);
  }

  /** 改完一单后静默重拉（午餐清零、MTLV 连带、显示名都以服务端为准）。 */
  async function mutate(
    row: TourTrackingRow,
    what: string,
    run: () => Promise<void>,
  ) {
    if (busyId !== null) return false;
    setBusyId(row.id);
    setActionError(null);
    try {
      await run();
      await load(dateRef.current, true);
      return true;
    } catch (error) {
      if (isStatus(error, 401)) redirectToLogin();
      else
        setActionError(
          `Order ${row.order_number}: ${what} was not saved. ${describeError(error)}`,
        );
      return false;
    } finally {
      setBusyId(null);
    }
  }

  function setDraft(row: TourTrackingRow, value: string | null) {
    setDrafts((d) => {
      const next = new Map(d);
      if (value === null) next.delete(row.id);
      else next.set(row.id, value);
      return next;
    });
  }

  async function saveStatus(row: TourTrackingRow) {
    const value = drafts.get(row.id);
    if (value === undefined) return;
    const ok = await mutate(row, "the status", () =>
      updateTourConfirmation(row.id, value),
    );
    // 存好了才收起 ✓ / ✕；失败时保留改动，可以再点 ✓ 或点 ✕ 撤销（旧页面失败直接改回）。
    if (ok) setDraft(row, null);
  }

  const data = state.kind === "ready" ? state.data : null;
  const allRows = useMemo(() => data?.rows ?? [], [data]);
  // 订单生命周期「Open chat →」：?chat=单号 ⇒ 这天有这单就打开对话框，没有就黄字（Annie「全部同意推荐。动手」）。
  const chatParam = useOpenChatFromUrl(data ? allRows : null, (row) =>
    setConversationId(row.id),
  );
  const meta = useMemo(() => tourMeta(tourTypes), [tourTypes]);
  // 搜索不限日期（Annie 2026-11-23「Tracking搜索全部同意推荐，动手」）：按 Enter、这一天没有 ⇒ 去别的日子找、跳过去。
  const anyDate = useAnyDateSearch({
    page: "tour",
    date,
    data,
    rows: data ? data.rows : null,
    search,
    setSearch,
    changeDate,
    matches: matchesSearch,
    onLocate: (row) => {
      setStatusFilter("");
      setTourFilter(
        isShuttleTourType(row.tour_type) ? SHUTTLE_PILL : row.tour_type,
      );
    },
    productOf: (row) =>
      isShuttleTourType(row.tour_type)
        ? shuttleProductLabel(row)
        : meta.label(row.tour_type),
    onUnauthorized: redirectToLogin,
  });
  arriveRef.current = anyDate.arrive;
  // G180（灰底版，Annie 2026-11-05「同意全部推荐，动手」）：旧后端没有 send_state / order_state ⇒ 页面跟现在一样。
  const sync = useMemo(() => hasSyncFields(allRows), [allRows]);
  /** 团胶囊、数字卡只算发过的（11/03 题 2 A）。 */
  const sentRows = useMemo(
    () => allRows.filter((r) => !isUnsent(r)),
    [allRows],
  );
  const pills = useMemo(() => tourPills(sentRows, meta), [sentRows, meta]);
  // 没勾 orders.money_view（题 8）：上传名单里算钱 / 代理商的表头不出，Columns 里也勾不上。
  const headers = useMemo(
    () => withoutMoneyHeaders(uploadedHeaders(allRows), perms.canSeeMoney),
    [allRows, perms.canSeeMoney],
  );
  const columns = visibleColumns(
    sync ? order : order.filter((k) => k !== "order_status"),
    vis,
    headers,
  );
  const filtered = useMemo(
    () =>
      orderRows(
        allRows.filter(
          (r) =>
            matchesTourPill(r, tourFilter) &&
            matchesSearch(r, search) &&
            // 点数字卡筛客人回复：灰行没发过、不算在那些数里，也不出现。
            (!statusFilter || (statusOf(r) === statusFilter && !isUnsent(r))),
        ),
      ),
    [allRows, tourFilter, search, statusFilter],
  );
  const stats = data
    ? computeStats(
        filtered.filter((r) => !isUnsent(r)),
        meta,
      )
    : null;
  /** To notify 卡：当前团 / 搜索下的灰行数。 */
  const unsentCount = filtered.filter(isUnsent).length;
  const today = date ? laToday(new Date(now)) : "";
  const tomorrow = today ? shiftYmd(today, 1) : "";
  const allReplied = sentRows.filter((r) => statusOf(r) !== "pending").length;

  const conversationRow =
    conversationId === null
      ? null
      : (allRows.find((r) => r.id === conversationId) ?? null);
  const lunchRow =
    lunchId === null ? null : (allRows.find((r) => r.id === lunchId) ?? null);
  const bannerRows = newMessageIds
    .map((id) => allRows.find((r) => r.id === id))
    .filter((r): r is TourTrackingRow => !!r);

  const placeholder =
    state.kind === "loading"
      ? "Loading…"
      : state.kind === "error"
        ? "Failed to load. Please refresh."
        : filtered.length === 0
          ? "No records found."
          : null;

  return (
    // 整页照旧页面 tracking_tour.html（不套站点外框）：沙色底 #f4f0e6、64px 绿色顶栏、IBM Plex Sans。
    <main
      data-phone-compact
      className={cn(
        trackingFont.className,
        "min-h-screen bg-[#f4f0e6] text-[14px] leading-[normal] font-medium text-[#1f2d25]",
      )}
    >
      {/* 最上面的 My shortcuts 条（Annie 2026-10-19 「tour tracking 动手」）；页面原来的 ← Back 去掉，只留条里的。 */}
      <PageShortcutBar />
      <div className="relative flex h-16 items-center justify-between overflow-hidden bg-[linear-gradient(135deg,#1a3a2a_0%,#2f5e46_60%,#3a7055_100%)] px-6 shadow-[0_4px_20px_rgba(26,58,42,0.3)] max-sm:h-14 max-sm:px-3">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{ background: TOPBAR_GLOW }}
        />
        {/* 底边的沙色弧线（旧页面 .topbar::after）。 */}
        <div
          aria-hidden
          className="pointer-events-none absolute right-0 -bottom-[18px] left-0 h-9 rounded-[50%_50%_0_0/100%_100%_0_0] bg-[#f4f0e6]"
        />
        <div className="relative z-[1] flex min-w-0 items-center gap-3.5 max-sm:gap-2">
          <PhoneShortcutStar />
          <h1 className="text-[17px] font-bold tracking-[.2px] text-white max-sm:truncate max-sm:text-[15px]">
            Tour Confirmation Tracking
          </h1>
          <NoticeBell tracking />
        </div>
        {/* ops 才有：去发送页（旧页面顶栏右边是空的）。 */}
        <div className="relative z-[1] flex gap-2">
          <PageLink href="/tour-confirmation/send" className={TOPBAR_BTN}>
            Send
          </PageLink>
        </div>
      </div>

      <div className="mx-auto w-full px-6 pt-7 pb-6 max-sm:px-3 max-sm:pt-3">
        {state.kind === "forbidden" ? (
          <TrackingNotice>
            <p className="font-semibold text-[#1a3a2a]">
              Staff access required
            </p>
            <p className="mt-1">This page is for back-office staff only.</p>
          </TrackingNotice>
        ) : (
          <>
            {/* 顶部压缩（Annie 2026-11-17 提，11-20 Excel 4①–⑤ A「动手」，样稿 v5 https://claude.ai/artifact/XkJzYXepzr6Yog9ciiFszr ）：
                第一行 = 日期 + 一行数字（点数字筛选，原来 8 张大卡）+ 午餐数 + 最右 Main manifest sync；
                第二行 = 团按钮（小长方形）+ 工具，同一行，窗口窄了才自己折成两行。 */}
            <div className="mb-2 flex flex-wrap items-center gap-x-1.5 gap-y-1.5">
              <button
                type="button"
                aria-label="Previous day"
                onClick={() => changeDate(shiftYmd(date, -1))}
                disabled={!date}
                className={NAV_BTN}
              >
                ‹
              </button>
              <input
                type="date"
                aria-label="Tour date"
                value={date}
                onChange={(e) => changeDate(e.target.value)}
                className="min-w-[124px] cursor-pointer rounded-[7px] border border-[#d0e0d4] bg-paper px-2.5 py-[3px] text-center font-[inherit] text-[12.5px] font-semibold shadow-[0_1px_4px_rgba(26,58,42,0.07)] outline-none focus:border-[#2f5e46] max-sm:w-[124px] max-sm:min-w-0 max-sm:px-1.5"
              />
              <button
                type="button"
                aria-label="Next day"
                onClick={() => changeDate(shiftYmd(date, 1))}
                disabled={!date}
                className={NAV_BTN}
              >
                ›
              </button>
              <button
                type="button"
                data-tap
                aria-pressed={!!date && date === today}
                onClick={() => changeDate(laToday())}
                className={GREEN_BTN}
              >
                Today
              </button>
              <button
                type="button"
                data-tap
                aria-pressed={!!date && date === tomorrow}
                onClick={() => changeDate(shiftYmd(laToday(), 1))}
                className={BTN}
              >
                Tomorrow
              </button>

              {/* 4① A：数字一行，点数字照旧筛选（手机上本来就是这一行）；4② A：午餐数接在后面（手机上收进 i）。 */}
              <section
                aria-label="Summary"
                data-phone-stats
                className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[12.5px] text-[#1a1a1a] sm:ml-2.5 max-sm:order-last max-sm:basis-full max-sm:text-[12px]"
              >
                {(
                  [
                    ["Total", stats?.total, "", ""],
                    ["YES", stats?.yes, "text-[#1e7a45]", "yes"],
                    ["Modify", stats?.modify, "text-[#c97a00]", "modify_req"],
                    ["Modified", stats?.modified, "text-[#4c3da8]", "modified"],
                    ["Pending", stats?.pending, "text-[#185FA5]", "pending"],
                    ["Cancel", stats?.cancel, "text-[#c94040]", "cancel"],
                  ] as const
                ).map(([label, value, color, filter], i) => (
                  <Fragment key={label}>
                    {i ? (
                      <span aria-hidden className="text-[#9aa6a0]">
                        ·
                      </span>
                    ) : null}
                    <button
                      type="button"
                      data-phone-keep
                      data-phone-stat={label}
                      data-tap="y"
                      aria-pressed={!!filter && statusFilter === filter}
                      title={filter ? `Filter ${label}` : "Show all"}
                      onClick={() => setStatusFilter(filter)}
                      className={cn(
                        "cursor-pointer rounded-[4px] px-0.5 whitespace-nowrap",
                        filter &&
                          statusFilter === filter &&
                          "bg-[#d4e8d8] font-semibold",
                      )}
                    >
                      <b className={cn("font-extrabold tabular-nums", color)}>
                        {value ?? "—"}
                      </b>{" "}
                      {label}
                    </button>
                  </Fragment>
                ))}
                {sync ? (
                  <span
                    data-to-notify
                    className="whitespace-nowrap text-[#5b6470]"
                    title="Grey rows: orders from the Main manifest with nothing sent yet"
                  >
                    · <b className="tabular-nums">{data ? unsentCount : "—"}</b>{" "}
                    to notify
                  </span>
                ) : null}
                <span
                  className="whitespace-nowrap"
                  title="Replied (non-pending) / successfully sent"
                >
                  ·{" "}
                  <b className="tabular-nums">
                    {stats
                      ? stats.responseRate === null
                        ? "—"
                        : `${stats.responseRate}%`
                      : "—"}
                  </b>{" "}
                  replied
                </span>
                {stats?.lunch.length ? (
                  <>
                    <span aria-hidden className="text-[#9aa6a0] max-sm:hidden">
                      |
                    </span>
                    {stats.lunch.map((g) => (
                      <span
                        key={g.label}
                        data-lunch={g.label}
                        className="font-semibold whitespace-nowrap max-sm:hidden"
                      >
                        <b className="text-[10.5px] font-bold tracking-[.04em] text-[#2f5e46] uppercase">
                          {g.label}
                        </b>{" "}
                        {/* 同旧页面：数字之间空两格，不用中点。 */}
                        🦃 {g.turkey}&nbsp; 🥗 {g.veggie}
                        {g.hasBeef ? <>&nbsp; 🥩 {g.beef}</> : null}
                      </span>
                    ))}
                    {lunchInfo.button}
                  </>
                ) : null}
                {stats?.lunch.length && lunchInfo.open ? (
                  <div
                    data-phone-lunch
                    className="flex basis-full flex-wrap gap-1 sm:hidden"
                  >
                    {stats.lunch.map((g) => (
                      <span
                        key={g.label}
                        className="rounded-[7px] border border-[#d0e0d4] bg-white/90 px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap"
                      >
                        <b className="text-[10.5px] text-[#2f5e46] uppercase">
                          {g.label}
                        </b>{" "}
                        🦃 {g.turkey}&nbsp; 🥗 {g.veggie}
                        {g.hasBeef ? <>&nbsp; 🥩 {g.beef}</> : null}
                      </span>
                    ))}
                  </div>
                ) : null}
              </section>

              {/* 置顶 95：G180 三档开关，只给 Super Admin（读不到就不出）；4④ A：日期行最右「Main manifest sync [下拉] (i)」。 */}
              {syncSwitch.control}
            </div>
            {syncSwitch.below}

            {typesError ? (
              <TrackingBanner>
                Could not load the tour list: {typesError} Tour buttons and
                lunch counts may be missing. Reload the page to try again.
              </TrackingBanner>
            ) : null}
            {state.kind === "error" ? (
              <TrackingBanner
                actionLabel="Retry"
                onAction={() => void load(date, false)}
              >
                Could not load the tour list for this date: {state.message}
              </TrackingBanner>
            ) : null}
            {chatParam.notFound ? (
              <ChatNotFound
                text={chatParam.notFound}
                onDismiss={chatParam.dismiss}
              />
            ) : null}
            {refreshError ? (
              <TrackingBanner
                actionLabel="Retry"
                onAction={() => void load(date, true)}
              >
                Not updating — {refreshError}
              </TrackingBanner>
            ) : null}
            {actionError ? (
              <TrackingBanner
                actionLabel="Dismiss"
                onAction={() => setActionError(null)}
              >
                {actionError}
              </TrackingBanner>
            ) : null}

            {/* 团按钮 + 工具并一行（Annie「这两行合并一行，屏幕缩窄了才转成两行」）；手机上照旧分两行。 */}
            <div className="mb-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 max-sm:block">
              {data ? (
                <div
                  role="group"
                  aria-label="Filter by tour"
                  // 手机上排成一行、左右滑（手机版规则：统计一行）。
                  className="flex flex-wrap gap-[5px] max-sm:mb-2 max-sm:flex-nowrap max-sm:overflow-x-auto"
                >
                  <TourPillButton
                    active={!tourFilter}
                    label="All"
                    replied={allReplied}
                    total={sentRows.length}
                    onClick={() => setTourFilter("")}
                  />
                  {pills.map((p) => (
                    <TourPillButton
                      key={p.key}
                      active={tourFilter === p.key}
                      label={p.label}
                      replied={p.replied}
                      total={p.total}
                      onClick={() => setTourFilter(p.key)}
                    />
                  ))}
                </div>
              ) : null}

              <div
                data-tools-row
                className="flex grow flex-wrap items-center gap-1.5"
              >
                <span className="text-[12px] whitespace-nowrap text-[#1a1a1a] max-sm:hidden">
                  {data ? `${filtered.length} records` : "— records"}
                </span>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => anyDate.onType(e.target.value)}
                  onKeyDown={anyDate.onKeyDown}
                  placeholder="Search order #, name, phone…"
                  aria-label="Search"
                  className="w-[190px] rounded-[7px] border border-[#d0e0d4] bg-white/90 px-[9px] py-[3px] font-[inherit] text-[12px] shadow-[0_1px_4px_rgba(26,58,42,0.06)] outline-none focus:border-[#2f5e46] max-sm:order-first max-sm:w-auto max-sm:min-w-0 max-sm:flex-1 [&::-webkit-search-cancel-button]:appearance-none"
                />
                {/* 搜索不限日期：搜索框下面那一行（找不到 / 取消了 / Search all dates）。 */}
                {anyDate.note}
                <SelectMenu
                  aria-label="Status"
                  value={statusFilter}
                  options={STATUS_FILTERS}
                  onChange={(next) => setStatusFilter(next)}
                  className="rounded-[7px] border border-[#d0e0d4] bg-white/90 px-2 py-[3px] shadow-[0_1px_4px_rgba(26,58,42,0.06)]"
                />
                {/* 手机上 Columns / CSV / Broadcast 收进「⋯」（手机版规则：次要按钮）；浅色页，⋯ 用深色字和边。
                    4③：当天发过群发 ⇒ ⋯ 上也标条数。 */}
                <PhoneMore
                  label="More actions"
                  className="[&_[data-phone-more]]:border-[#d0e0d4] [&_[data-phone-more]]:bg-paper [&_[data-phone-more]]:text-[#1a3a2a]"
                  badge={
                    !noBroadcast && broadcasts.length ? (
                      <BroadcastCountDot count={broadcasts.length} />
                    ) : undefined
                  }
                >
                  <ColumnPicker
                    columns={
                      sync
                        ? SYSTEM_COLUMNS
                        : SYSTEM_COLUMNS.filter((c) => c.key !== "order_status")
                    }
                    prefs={vis}
                    headers={headers}
                    note="Hidden columns and uploaded-file columns are saved in this browser only. Column order (drag the headers) is saved to your account."
                    onChange={updateVis}
                    onReset={() => updateVis({ hide: [], file: [] })}
                    buttonClassName={BTN}
                    menuTop={28}
                  />
                  {/* 4⑤ A：Download CSV ⇒「⬇ CSV」。 */}
                  <a
                    href={date ? buildTourExportUrl(date) : undefined}
                    title="Download CSV: everything for this date — every column of the uploaded manifest, then the status columns"
                    className={cn(
                      BTN,
                      "border-[#378ADD] text-[#185fa5] hover:border-[#378ADD] hover:bg-[#eaf3fc]",
                    )}
                  >
                    ⬇ CSV
                  </a>
                  {/* Annie 2026-11-17「把upload隐藏吧，现在不需要了」+ 题 7「所有人都隐藏」：键不出，弹窗和代码留着，以后改 SHOW_UPLOAD 就能放回。 */}
                  {SHOW_UPLOAD ? (
                    <button
                      type="button"
                      onClick={() => setUploadOpen(true)}
                      disabled={!date || !tourTypes.length}
                      title="Add orders that were not sent from this system"
                      className="inline-flex cursor-pointer items-center gap-[5px] rounded-[7px] border-none bg-[#378ADD] px-[9px] py-[3px] font-[inherit] text-[11.5px] font-semibold text-white shadow-[0_1px_4px_rgba(26,58,42,0.07)] hover:bg-[#2b74c0] disabled:opacity-60"
                    >
                      ⬆ Upload
                    </button>
                  ) : null}
                  {noBroadcast ? null : (
                    <BroadcastButton
                      phone
                      items={broadcasts}
                      onOpen={() => setBroadcastOpen(true)}
                      disabled={!data}
                      className="self-start sm:hidden"
                    />
                  )}
                </PhoneMore>
                <button
                  type="button"
                  onClick={() => date && void load(date, false)}
                  disabled={!date || state.kind === "loading"}
                  className={GREEN_BTN}
                >
                  ↻ Refresh
                </button>
                {/* 4⑤ A：灰色图例进工具行，全句停上去看。 */}
                {sync ? (
                  <span
                    data-unsent-note
                    title={UNSENT_NOTE}
                    className="inline-flex items-center gap-1.5 text-[12px] whitespace-nowrap text-[#1a1a1a] max-sm:order-last max-sm:basis-full"
                  >
                    <span
                      aria-hidden
                      className="inline-block h-3 w-3 shrink-0 rounded-[3px] border border-[#c7cad1]"
                      style={{ background: UNSENT_ROW_BG }}
                    />
                    Grey = not sent yet
                  </span>
                ) : null}
                {/* 4③ A：键上标当天已发条数（0 不标），点小数字在键下展开当天列表；点键本身照旧开发送窗。 */}
                {noBroadcast ? null : (
                  <BroadcastButton
                    items={broadcasts}
                    onOpen={() => setBroadcastOpen(true)}
                    disabled={!data}
                    className="ml-auto max-sm:hidden"
                  />
                )}
              </div>
            </div>

            <section className="overflow-hidden rounded-[14px] border border-[#d0e0d4] bg-white/[.92] shadow-[0_4px_20px_rgba(26,58,42,0.08)]">
              <div className="flex items-center border-b border-[#d0e0d4] bg-[linear-gradient(180deg,#e8f2ea_0%,#ddeae0_100%)] px-[18px] py-[11px]">
                <h2 className="text-[13px] font-bold text-[#1a3a2a]">
                  Dashboard
                </h2>
                {bannerRows.length ? (
                  <span
                    role="status"
                    className="ml-2 inline-flex items-center gap-[5px] rounded-[5px] border border-[#f0c040] bg-[#fff8e1] px-2 py-0.5 text-[11px] text-[#856404]"
                  >
                    💬 New messages:
                    {bannerRows.slice(0, BANNER_MAX).map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          setConversationId(r.id);
                          setNewMessageIds((ids) =>
                            ids.filter((id) => id !== r.id),
                          );
                        }}
                        className="cursor-pointer font-semibold underline"
                      >
                        {r.order_number}
                      </button>
                    ))}
                    {bannerRows.length > BANNER_MAX
                      ? `+${bannerRows.length - BANNER_MAX} more`
                      : null}
                    <button
                      type="button"
                      aria-label="Dismiss"
                      onClick={() => setNewMessageIds([])}
                      className="cursor-pointer pl-1 text-[13px] leading-none text-[#856404]"
                    >
                      ×
                    </button>
                  </span>
                ) : null}
                {/* 纯操作提示：手机上不显示（手机版规则）。 */}
                <span className="ml-auto text-[11px] whitespace-nowrap text-[#9ED3A9] max-sm:hidden">
                  ⇆ Drag to reorder · ↔ Drag to resize
                </span>
              </div>
              {anyDate.banner ? (
                <div className="px-3 pt-2">{anyDate.banner}</div>
              ) : null}
              <div className="relative max-h-[calc(100vh-64px-180px)] overflow-x-auto overflow-y-visible">
                <TourTable
                  hitOrder={anyDate.hitOrder}
                  rows={filtered}
                  columns={columns}
                  meta={meta}
                  onMoveColumn={moveColumn}
                  drafts={drafts}
                  onDraft={setDraft}
                  onSaveStatus={(row) => void saveStatus(row)}
                  onEditLunch={(row) => setLunchId(row.id)}
                  onTicketStatus={(row, value) =>
                    void mutate(row, "the MTLV ticket status", () =>
                      updateMtlvTicketStatus(row.id, value),
                    )
                  }
                  onOpenConversation={(row) => setConversationId(row.id)}
                  onToggleAction={(row, want) =>
                    void mutate(row, "Take action", async () => {
                      await toggleTakeAction(row.id, undefined, want);
                    })
                  }
                  busyId={busyId}
                  now={now}
                  placeholder={placeholder}
                />
              </div>
            </section>

            <HowToUse
              title="How to use — Tour Confirmation Tracking"
              items={[
                ...(sync ? [SYNC_HOW_TO] : []),
                "Pick the tour date with the arrows, the date box, Today or Tomorrow. Click a tour button to see one tour only.",
                // 顶部压缩 4① A：数字卡换成一行数字。
                "Click a number at the top (YES, Modify, Modified, Pending, Cancel) to see only those guests. Click Total to see everyone.",
                "The search box finds an order #, name or phone on this day. To find an order on any day, type the whole order # and press Enter: the page moves to that day and tour, shows the order and marks it. Click ← Back to return to the day you were on. If the order is cancelled or is not on this page, a line under the search box says so. For a name or phone that is not on this day, click Search all dates.",
                // 「Once you’ve called …」一句照旧页面（后端 `7c03bd3`）；Cancel 那句是 ops 原有的。
                "To change a guest’s status, pick it in the Status column, then click ✓ to save or ✕ to undo. Cancel also clears the lunch and the MTLV tickets. Once you’ve called the guest and locked in their new date, set the status to Modified — it keeps the order on this page as a record, but takes it off the orange Modify list. It does not change the headcount or lunch count for any tour: those only change once the date is actually updated in Rezdy.",
                "A red “Pickup time needs a choice” next to the order number means Rezdy’s pickup time is different from the time in Settings → Pickup Locations, or Rezdy has no time. Click Choose to open the order, pick Rezdy time, Our time or Type a time, then click Save choice. For Type a time, type the pickup time, not the check-in time. The guest receives a time 15 minutes earlier.",
                "Click a lunch number (🦃 🥗 🥩) to edit the lunch selection. Only YES guests on tours with lunch have one.",
                "MTLV guests: 🏛️ MTLV shows how many tickets the guest asked for. Set 🎟️ Tickets to Sent once you have sent them; it records who and when.",
                "Click a Notes or WhatsApp cell to read the guest’s messages and reply. When your reply goes out to the guest (SMS or email sent), it counts as handled and the cell shows ✓ with your name. If no reply is needed, click Take action. If a new message or a new date-change request comes in afterward, the cell goes back to ⚠️ Take action — clicking it once does not clear later messages too. SMS can be at most 306 characters (134 if it has a character such as Δ), plain characters only (no emoji, accents such as á, or symbols such as € and { }; curly quotes and long dashes are changed to plain ones automatically); if your reply is longer, SMS to guest is greyed out and it goes by email only. Shorten it to use SMS again, then tick SMS to guest again.",
                "A Phone AI message means a guest called and did not get the confirmation, or said our email or phone is wrong. The message says what the AI promised the guest, usually that it will be sent within 15 minutes, so do it right away: check the details with the guest if they gave a new email or phone, resend the confirmation, then click Take action. The same message also goes to reservations@.",
                "☰ Columns chooses what shows on the page. Untick a page column to hide it. Under From the uploaded file, tick any column of the manifest you uploaded to show it. Reset to default brings back the normal page. This choice is kept in this browser only.",
                "Drag a column header to move it. Drag its right edge to make it wider. The order is saved to your account and is the same as on the old admin page.",
                // 4⑤ A 改名「⬇ CSV」；⬆ Upload 藏了（题 7 A），那句删掉。
                "⬇ CSV saves everything for this date, whatever columns are showing: every column of the uploaded manifest, then the status columns. Older orders have no manifest columns, so those cells are blank.",
                // 照旧页面（`a5b3bfd`）这一条替换了原来 ops 自己写的「📣 Broadcast sends … Untick anyone」那句。
                `Broadcast sends one message to many guests at once. By tour picks guests from the tours you check. By pickup location ignores tour and groups today’s guests by where they get picked up — pick one or more locations, review the names, then send. Guests whose pickup spot is not in Settings → Pickup Locations show up under “Not found” so you can still message them; add an alias there later to merge the spelling.${sync ? ` ${SYNC_BROADCAST_HOW_TO}` : ""} Each guest in the list shows their pickup location and time when you pick by tour, and their tour and pickup time when you pick by pickup location. ${BROADCAST_COUNT_HOW_TO} ${BROADCAST_TEXTS_HOW_TO}`,
              ]}
              warning="If the list does not load, click ↻ Refresh or reload the page. If it still fails, take a screenshot and tell Annie."
            />
          </>
        )}
      </div>

      {broadcastOpen && date && !noBroadcast ? (
        <BroadcastDialog
          theme="tour"
          module="tour"
          templateSet="tour"
          audience="mtlv"
          byPickup
          tourDate={date}
          tours={toursOnDate(broadcastRows(allRows), meta)}
          // G180：灰行也在名单里，On hold / Cancelled 不在；发完重读，那些行不再是灰的。
          candidates={broadcastCandidates(broadcastRows(allRows), meta)}
          onClose={() => setBroadcastOpen(false)}
          onSent={() => void load(dateRef.current, true)}
          onUnauthorized={redirectToLogin}
        />
      ) : null}

      {uploadOpen && date ? (
        <TourUploadDialog
          tourDate={date}
          tourTypes={tourTypes}
          onClose={() => setUploadOpen(false)}
          onInserted={() => void load(dateRef.current, true)}
          onUnauthorized={redirectToLogin}
        />
      ) : null}

      {lunchRow ? (
        <LunchDialog
          key={lunchRow.id}
          row={lunchRow}
          hasBeef={meta.hasBeef(lunchRow.tour_type)}
          onClose={() => setLunchId(null)}
          onSaved={() => void load(dateRef.current, true)}
          onUnauthorized={redirectToLogin}
        />
      ) : null}

      {conversationRow ? (
        <ConversationModal
          key={conversationRow.id}
          theme="tour"
          target={{
            bookingId: conversationRow.id,
            orderNumber: conversationRow.order_number,
            guestName: conversationRow.guest_name || conversationRow.first_name,
            phone: conversationRow.phone,
            email: conversationRow.email,
            smsBadge: smsBadgeOf(conversationRow),
            emailBadge: emailBadgeOf(conversationRow),
            actionTakenBy: conversationRow.action_taken_by,
          }}
          // 读这单所有线的对话、写的记成 tour（同旧页面）。
          source={{ kind: "order", line: "tour", readAllLines: true }}
          onClose={() => setConversationId(null)}
          onChanged={() => void load(dateRef.current, true)}
          onUnauthorized={redirectToLogin}
        />
      ) : null}
    </main>
  );
}

/** 旧页面 .topbar::before 的两团亮光。 */
const TOPBAR_GLOW =
  "radial-gradient(circle at 80% 30%, rgba(255,255,255,0.12), transparent 40%), url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='900' height='64'%3E%3Cellipse cx='700' cy='80' rx='320' ry='90' fill='rgba(255,255,255,0.04)'/%3E%3Cellipse cx='820' cy='20' rx='120' ry='60' fill='rgba(255,255,255,0.06)'/%3E%3C/svg%3E\") right center / auto 100% no-repeat";

/** 旧页面 .back-btn（顶栏里的按钮；ops 的 Send 也用它）。 */
const TOPBAR_BTN =
  "rounded-md border-[0.5px] border-white/35 px-2.5 py-1 text-[12px] text-white/80 no-underline hover:border-white/70 hover:text-white";

/** 旧页面 .btn：白底绿字。 */
const BTN =
  "inline-flex cursor-pointer items-center gap-[5px] rounded-[7px] border border-[#d0e0d4] bg-paper px-[9px] py-[3px] font-[inherit] text-[11.5px] font-semibold text-[#2f5e46] no-underline shadow-[0_1px_4px_rgba(26,58,42,0.07)] hover:border-[#4f7f62] hover:bg-[#d4e8d8] disabled:opacity-60";

/** 旧页面 .btn.btn-green：深绿渐变白字。 */
const GREEN_BTN =
  "inline-flex cursor-pointer items-center gap-[5px] rounded-[7px] border-none bg-[linear-gradient(135deg,#2f5e46,#1a3a2a)] px-[9px] py-[3px] font-[inherit] text-[11.5px] font-semibold text-white shadow-[0_4px_12px_rgba(47,94,70,0.25)] hover:bg-[linear-gradient(135deg,#286645,#162e20)] disabled:opacity-60";

/** 旧页面 .btn-nav：30px 白色方块的 ‹ ›。 */
const NAV_BTN =
  "flex size-[26px] cursor-pointer items-center justify-center rounded-[7px] border border-[#d0e0d4] bg-paper text-[14px] text-[#2f5e46] shadow-[0_1px_4px_rgba(26,58,42,0.07)] hover:bg-[#d4e8d8] disabled:opacity-60";

function TourPillButton({
  active,
  label,
  replied,
  total,
  onClick,
}: {
  active: boolean;
  label: string;
  replied: number;
  total: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-tap
      aria-pressed={active}
      onClick={onClick}
      title="Orders that replied / all orders"
      className={cn(
        "cursor-pointer rounded-[5px] border px-[9px] py-[2px] text-[11.5px] font-semibold whitespace-nowrap max-sm:shrink-0",
        active
          ? "border-transparent bg-[linear-gradient(135deg,#2f5e46,#1a3a2a)] text-white shadow-[0_3px_10px_rgba(47,94,70,0.25)]"
          : "border-[#d0e0d4] bg-white/85 text-[#2f5e46] shadow-[0_1px_3px_rgba(26,58,42,0.06)] hover:border-[#4f7f62] hover:bg-[#d4e8d8]",
      )}
    >
      {label}
      <span
        className={cn(
          "ml-1 text-[11px] tabular-nums",
          active ? "opacity-80" : "opacity-75",
        )}
      >
        {replied}/{total}
      </span>
    </button>
  );
}
