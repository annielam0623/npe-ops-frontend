"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  type CSSProperties,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { fmtShort } from "@/components/dispatch/config";
import { hasInAppHistory } from "@/components/nav/in-app-history";
import { ErrorBanner } from "@/components/ui/panel";
import { PhoneOneLine } from "@/components/ui/phone";
import { LineIcon } from "./line-icons";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  ATTR_LEN,
  driverCopyLayout,
  fetchDriverCopyStatus,
  fetchManifest,
  fetchLunchStatus,
  CANYON_PARAM,
  MANIFEST_DOWNLOAD_URL,
  manifestGuideUrl,
  manifestPrintUrl,
  saveAttraction,
  saveGuestNotes,
  saveBusHiddenColumns,
  saveManifestVersion,
  saveTextSize,
  setGuestBus,
} from "@/lib/dispatch-manifest-api";
import { isYmd, laToday, shiftYmd } from "@/lib/la-date";
import { prettyPhone } from "@/components/supplier/restaurant-view";
import { replaceUrl, useLeaveGuard } from "@/lib/use-leave-guard";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { tourColorFor } from "@/lib/tour-colors";
import { cn } from "@/lib/utils";
import { PageLink } from "@/components/ui/page-link";
import { useViewOnly, ViewOnly } from "@/components/ui/view-only";
import {
  fetchPrintLayout,
  ptText,
  type PrintLayoutResponse,
  type PrintLayoutSettings,
} from "@/lib/print-layout";
import {
  fetchRelayListSettings,
  type RelayListSettings,
  type RelaySettingsDraft,
  toDraft,
} from "@/lib/relay-list-settings-api";
import {
  type ActionVerb,
  ActionLogPanel,
} from "@/components/action-log/action-log-panel";
import { fetchActionLog } from "@/lib/action-log";
import { byTick } from "@/lib/permissions";
import { usePermissions } from "@/lib/staff-permissions";
import { usePageVisibility } from "@/lib/page-visibility";

import { AffiliateCard } from "./affiliate-card";
import { hotelMarks, sectionColor } from "./hotel-marks";
import { FarmOutButton, usePartners } from "./farm-out-button";
import { CanyonOrderPicker } from "./canyon-order";
import {
  applyLayout,
  DEFAULT_LOOK,
  ManifestLookContext,
  useManifestLook,
} from "./apply-layout";
import { ManifestLayoutDialog, relayHeaderColor } from "./layout-dialog";
import {
  enterFullscreen,
  PaperView,
  VIEW_ONLY_HOW_TO,
  VIEW_PARAM,
} from "./paper-view";
import {
  applyCanyonOrder,
  applyMoves,
  attrKey,
  type AttrValues,
  EMPTY_PENDING,
  isDirty,
  LeaveDialog,
  newPageBefore,
  type Pending,
  pendingSummary,
  SaveFirstDialog,
  savedBusOf,
  Stage,
  UNSAVED_RING,
  UNSAVED_TAG,
  useStage,
} from "./page-save";
import {
  LunchMismatchDialog,
  type MismatchAction,
} from "./lunch-mismatch-dialog";
import {
  cellText,
  editCellClass,
  EMPTY_TEXT_SIZE,
  HEAD_PX,
  isPicked,
  layerOf,
  type ManifestColumnKey,
  type TextMode,
  type TextPick,
  TextSizeHistory,
  TextSizeToolbar,
  togglePick,
  updateLayers,
  usePhoneWidth,
} from "./text-size";
import type {
  ManifestAutoFit,
  ManifestBlock,
  ManifestFooterCell,
  ManifestPaperColors,
  ManifestGoneGuest,
  ManifestGuest,
  ManifestGuestLunchDiffers,
  ManifestLunch,
  ManifestLunchMismatch,
  ManifestRestaurant,
  ManifestSection,
  ManifestTextSize,
  ManifestVersion,
  ManifestView as ManifestData,
  LunchBusStatus,
  DriverCopyBusStatus,
} from "@/types";
import { LunchSubmit } from "./lunch-submit";
import { DriverCopy } from "./driver-copy";
import { busManifestGuestLunchNote } from "@/lib/guest-lunch";

/** 打印 / 下载前要提醒的单：餐和人数对不上（原来的）+ G364 客人选的不一样（只提醒，不拦）。 */
type OutputReminders = {
  mismatch: ManifestLunchMismatch[];
  differs: ManifestGuestLunchDiffers[];
};
const NO_REMINDERS: OutputReminders = { mismatch: [], differs: [] };
import {
  isStaffMark,
  markLabel,
  markWho,
} from "@/components/morning-tracking/config";
import { SelectMenu } from "@/components/ui/select-menu";

/** ✓ 列：staff 在 Morning Tracking 改过（No show 改方向，N5 A）。 */
function boardingStaffChanged(g: ManifestGuest): boolean {
  return g.boarding_staff_changed ?? isStaffMark(g.boarding_mark);
}

/** ✓ 列鼠标移上去：一行「Boarded · by Joe (guide) · …」；staff 改过加第二行「Original: …」。 */
function boardingHover(g: ManifestGuest): string {
  const mark = g.boarding_mark;
  if (!mark) return "";
  const first = `${markLabel(mark)} · ${markWho(mark, "bus")}`;
  if (!boardingStaffChanged(g)) return first;
  const o = g.boarding_original;
  return `${first}\nOriginal: ${o ? `${markLabel(o)} · ${markWho(o, "bus")}` : "not marked"}`;
}

type ViewState =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "bad-link" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: ManifestData };

/**
 * 页头的人数只算我们车上的（Annie 2026-10-18：「不需要统计 our 和 A 的总数」）：后端整团 `totals.pax` 已含转单客人，
 * 用 `pax_ours`；旧后端没有这个字段（也没有 affiliate）时就是 `totals.pax`。订单数同理，扣掉 Affiliate 的。
 */
function ourPax(data: ManifestData): number {
  return (
    data.totals.pax_ours ?? data.totals.pax - (data.affiliate?.totals.pax ?? 0)
  );
}
function ourOrders(data: ManifestData): number {
  return data.totals.guests - (data.affiliate?.totals.guests ?? 0);
}

/** 客人表的一列：列键（G197 存「整列」用，换版式不丢）+ 表头。 */
interface Column {
  key: ManifestColumnKey;
  label: string;
}

/** General / Marcello 的列（Marcello = 字大的 General，定 14）。 */
const GENERAL_COLUMNS: Column[] = [
  { key: "order_number", label: "Order Number" },
  { key: "pickup_time", label: "Pick-up Time" },
  { key: "pickup_location", label: "Pick-up Location" },
  { key: "last_name", label: "Last Name" },
  { key: "first_name", label: "First Name" },
  { key: "phone", label: "Customer Phone" },
  { key: "pax", label: "#" },
  { key: "ticket", label: "Quantities" },
  { key: "notes", label: "Special Requirements" },
];

/** Lankun 的列序（定 5，同后端 LANKUN_COLUMNS）；没有 ✓ 列。 */
const LANKUN_COLUMNS: Column[] = [
  { key: "order_number", label: "Order #" },
  { key: "pickup_time", label: "Time" },
  { key: "pickup_location", label: "Hotel" },
  { key: "phone", label: "Phone" },
  { key: "ticket", label: "Ticket" },
  { key: "pax", label: "Pax" },
  { key: "last_name", label: "Last Name" },
  { key: "first_name", label: "First Name" },
  { key: "notes", label: "Special Requirements" },
];

/** West Rim 的列序（Annie 10-29，后端 20 转）：没有 ✓ 列。 */
const WEST_COLUMNS: Column[] = [
  { key: "order_number", label: "Order #" },
  { key: "pickup_time", label: "Time" },
  { key: "pickup_location", label: "Hotel" },
  { key: "phone", label: "Phone" },
  { key: "last_name", label: "Last Name" },
  { key: "first_name", label: "First Name" },
  { key: "pax", label: "Pax" },
  { key: "ticket", label: "Quantities" },
  { key: "notes", label: "Special Requirements" },
];

/**
 * 这个版式的列（同后端 `version_columns()`）。排了餐厅的团（`lunch_column`）三个版式都出 Lunch，
 * 放在 Special Requirements 左边（Q19 A、Q26）。
 */
function columnsFor(
  version: ManifestVersion,
  lunch: boolean,
  hidden: readonly string[] = [],
): Column[] {
  const cols = [
    ...(version === "lankun"
      ? LANKUN_COLUMNS
      : version === "west"
        ? WEST_COLUMNS
        : GENERAL_COLUMNS),
  ];
  if (lunch)
    cols.splice(
      cols.findIndex((c) => c.key === "notes"),
      0,
      { key: "lunch", label: "Lunch" },
    );
  // G275 隐藏列（Annie 11-30「隐藏列动手」，H1 C）：屏幕照这个团存的隐藏列去列。
  // 全部列都能藏（Annie 11-30「把全部列都设为可选隐藏项」，取代 H3 A 的锁 4 列）。
  return cols.filter((c) => !hidden.includes(c.key));
}

/** 屏幕上照着画的隐藏列：没存的（tour 上已换成暂存值）或库里的。 */
function hiddenOf(data: ManifestData): string[] {
  return data.tour.bus_hidden_columns ?? [];
}

/**
 * 151 编辑页手机一屏（Annie 2026-11-22「动手」= preview 3RS1yP6wErhpT9wJdXLuY5 推荐：① C 自动横竖屏 + Full screen；
 * ② A 竖屏 6 列；③ B Text size 编辑卡手机上也一直打开，照 114「不要隐藏」）。只改屏幕上的样子：
 * 存的字号、打印、Download、每个团藏的列都不变。电脑（宽 ≥ 640 且不是横拿的手机）照旧。
 *   - portrait：屏宽 < 640（全站手机分界）；
 *   - landscape：横拿的手机（宽 640–1023、高 ≤ 500）。
 */
type Fit = "portrait" | "landscape" | null;
const FitContext = createContext<Fit>(null);
const PORTRAIT_MQ = "(max-width: 639.98px)";
const LANDSCAPE_MQ =
  "(min-width: 640px) and (max-width: 1023.98px) and (max-height: 500px) and (orientation: landscape)";
/** 竖屏只出这 6 列（加最后的 ✓；Lankun / West Rim 没有 ✓ 就是 5 列），其余横屏 / 电脑才出（题 ② A）。 */
const PORTRAIT_KEYS: readonly ManifestColumnKey[] = [
  "pickup_time",
  "pickup_location",
  "last_name",
  "pax",
  "notes",
];
/** 手机上表格的字按这个比例缩（纸本 16.5 px ⇒ 约 10 px），相对大小同纸本。 */
const FIT_SCALE = 0.62;

function useFit(): Fit {
  const [fit, setFit] = useState<Fit>(null);
  useEffect(() => {
    const p = window.matchMedia(PORTRAIT_MQ);
    const l = window.matchMedia(LANDSCAPE_MQ);
    const update = () =>
      setFit(p.matches ? "portrait" : l.matches ? "landscape" : null);
    update();
    p.addEventListener("change", update);
    l.addEventListener("change", update);
    return () => {
      p.removeEventListener("change", update);
      l.removeEventListener("change", update);
    };
  }, []);
  return fit;
}

/** 手机上缩字（只改屏幕）：「16.5px」⇒「10px」，取到半 px。 */
function fitPx(px: number, fit: Fit): number {
  return fit ? Math.round(px * FIT_SCALE * 2) / 2 : px;
}

const VERSIONS: { value: ManifestVersion; label: string }[] = [
  { value: "general", label: "General" },
  { value: "lankun", label: "Lankun" },
  { value: "marcello", label: "Marcello" },
  { value: "west", label: "West Rim" },
];

function versionOf(data: ManifestData): ManifestVersion {
  const v = data.tour.manifest_version;
  return v === "lankun" || v === "marcello" || v === "west" ? v : "general";
}

// 样子照旧后台 admin/tour_manifest.html（Annie 2026-10-07：和旧版一模一样）。
/** .mf-nav a.back */
const NAV_LINK =
  "inline-flex h-7 items-center rounded-lg border border-[rgba(147,197,253,.35)] px-[11px] text-[13px] text-[#93c5fd] no-underline hover:bg-white/[.07]";
/** .mf-warn */
const WARN =
  "mb-3.5 rounded-[10px] border border-[rgba(251,191,36,.34)] bg-[rgba(251,191,36,.10)] px-3.5 py-2.5 text-[13px] text-[#fde68a]";
/** .mf-card */
const CARD =
  "mb-[22px] overflow-hidden rounded-[10px] bg-paper px-3 pt-2.5 pb-3 font-[Arial,'Helvetica_Neue',Helvetica,sans-serif] text-[#111]";
/** .mf-band a.print */
/** 页头白键（置顶 114：照 Relay list 新版的 Print / Excel / Settings，34px、线条图标；不是提交键，不用蓝色）。 */
const MF_WHITE_KEY =
  "inline-flex h-[28px] cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-black/25 bg-paper px-3 text-[12.5px] font-bold whitespace-nowrap text-[#111] max-sm:px-2 max-sm:text-[12px]";
const BAND_LINK =
  "inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-black/25 bg-paper px-3 text-[12px] font-bold text-[#111] no-underline";
/** .mf-card th / td。客人表的字号 / 粗细照纸本（G198 Q1：正文 16.5px 粗体、人数 19px），每格由 `cellText()` 给。 */
const TH =
  "border border-[#9aa] bg-[#e6eaee] px-1.5 py-1 text-left text-[9.5px] font-bold whitespace-nowrap [@media_screen_and_(min-width:640px)]:whitespace-normal";
const TD =
  "border border-[#c8ced2] px-[7px] py-[3px] align-middle whitespace-nowrap";
/** 名字、酒店、票型：太长就在格里换行，不截断（定 8）；单号、时间、电话、人数、餐不折行。 */
const WRAP_TD =
  "border border-[#c8ced2] px-[7px] py-[3px] align-middle whitespace-normal [overflow-wrap:anywhere]";
/** 取消 / 改期那一块照旧的小字（不是车上的名单）。 */
const TD_SMALL = cn(TD, "text-[13.5px]");

/**
 * 一个团、一天的 manifest，照纸本版式（同旧页面 /admin/dispatch/manifest）。
 * 车来自排车页已保存的排车，客人从主 Manifest 同步（G35，打开排车页时）。
 */
/**
 * Bus Manifest 的动作名（后端 64 逐个核过的 action 值，2026-10-30）：print / export / apply_upload / sync / seat_move 是一句话的记录
 * （what = 那句话、label 空）；Special Requirements / Text size / 导游午餐 / Version 都是 update（共用的 Changed）。
 */
const MANIFEST_LOG_VERBS: Record<string, ActionVerb> = {
  print: { label: "Printed", tone: "change" },
  export: { label: "Downloaded", tone: "change" },
  apply_upload: { label: "Uploaded", tone: "add" },
  sync: { label: "Synced", tone: "add" },
  seat_move: { label: "Moved", tone: "change" },
};

export function ManifestView() {
  const [params, setParams] = useState<{ date: string; tour: number } | null>(
    null,
  );
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  // 整团午餐单 M8（Annie 2026-11-25「同意推荐。动手」）：这一份名单是几点拉的（打开 Dispatch 时同步过），写在没分车那张午餐单上。
  const [countedAt, setCountedAt] = useState<Date | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  // 整页 Save（Annie 2026-10-29「缓存，然后等整页存」）：版式、字号、换车、黄框都先放在这里。
  const [pending, setPending] = useState<Pending>(EMPTY_PENDING);
  const [saveState, setSaveState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "saved"; at: string }
    | { kind: "error"; message: string }
  >({ kind: "idle" });
  /** 151 View only：开着时 = "all" 或车字母（网址上 ?view= 同步）。 */
  const [paper, setPaper] = useState<string | null>(null);
  /** 151 编辑页手机一屏：竖屏 / 横屏（电脑 = null）；⛶ Full screen 开着时 = 看哪一台车（blocks 的下标）。 */
  const fit = useFit();
  const [full, setFull] = useState<number | null>(null);
  // 只这一页：横拿手机时藏 shortcut 条、顶栏变 48px；Full screen 时整个顶栏都藏（globals.css）。
  useEffect(() => {
    const root = document.documentElement;
    if (fit) root.dataset.mfFit = fit;
    else delete root.dataset.mfFit;
    return () => {
      delete root.dataset.mfFit;
    };
  }, [fit]);
  useEffect(() => {
    if (full === null) return;
    const root = document.documentElement;
    root.dataset.mfFull = "1";
    window.scrollTo({ top: 0 });
    let wasFull = !!document.fullscreenElement;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.fullscreenElement) setFull(null);
    };
    // 真全屏（Android / 电脑）被浏览器退出（返回键、Esc）⇒ 也退出 Full screen。
    const onFs = () => {
      if (document.fullscreenElement) wasFull = true;
      else if (wasFull) setFull(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      delete root.dataset.mfFull;
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFs);
      if (document.fullscreenElement)
        document.exitFullscreen().catch(() => undefined);
    };
  }, [full]);
  /** 有没存的改动时按 Print / Download / View only：先问「Save before printing?」（Q3）。 */
  const [saveFirst, setSaveFirst] = useState<{
    /** view = 151 的 View only（看的是库里存好的，先存）。 */
    action: MismatchAction | "view";
    ordersOf: (d: ManifestData) => OutputReminders;
    go: () => void;
  } | null>(null);
  /** 离开页面时的三个键（Save / Don't save / Cancel）；resolve(true) = 走。 */
  const [leaveAsk, setLeaveAsk] = useState<{
    resolve: (leave: boolean) => void;
  } | null>(null);
  const [mismatch, setMismatch] = useState<{
    action: MismatchAction;
    orders: ManifestLunchMismatch[];
    differs: ManifestGuestLunchDiffers[];
    go: () => void;
  } | null>(null);
  const downloadRef = useRef<HTMLFormElement>(null);
  const redirectingRef = useRef(false);
  const router = useRouter();
  // partner 只看：不换车、不改备注 / 景点，导游页不出。
  // 打印：后端打印页只要 dispatch.view（G208，Annie：partner 也能打印 manifest），partner 勾了就出。
  // Download 后端只给员工（require_staff），partner 一律不出（Annie 10-27「A 不能下载」）。
  const perms = usePermissions();
  // 员工也按勾（Annie 2026-10-30 置顶 10c「全部按照勾选」）：dispatch.edit 或 manifests.edit 任一勾了才能改（同后端）；
  // 总开关关着照旧全给，Super Admin 全给。partner 照旧只看（Annie 10-27「合作方只能看」）。
  const isSuperAdmin = usePageVisibility().isSuperAdmin;
  const viewOnly =
    perms.partnerLacks("manifests.edit") ||
    !byTick(perms, ["dispatch.edit", "manifests.edit"], {
      superAdmin: isSuperAdmin,
    });
  const canPrint = !viewOnly || !perms.partnerLacks("dispatch.view");
  const canDownload = !perms.isPartner;
  // 第二辆车的 ⇄ Farm out（Annie 10-28「要」，preview Q1–Q5 照推荐）：开关同 Dispatch（farm_out_dispatch），要 dispatch.edit，partner 没有。
  const farmOutOn =
    usePageVisibility().visible("farm_out_dispatch") &&
    !viewOnly &&
    !perms.isPartner &&
    perms.can("dispatch.edit");
  const partners = usePartners(farmOutOn);
  /** 刚转出去的车：页面上方黄条提醒去 Dispatch 选酒店、发通知（Q3），点 × 关掉。 */
  const [farmedOut, setFarmedOut] = useState<{
    bus: string;
    partner: string;
  } | null>(null);

  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    let date = q.get("date");
    // 整团午餐单 M7（Annie 2026-11-25「同意推荐。动手」）：date=tomorrow = 洛杉矶的明天，给 Tasks 里「打电话给 Bee's」
    // 那条的固定链接用（/dispatch/manifest?date=tomorrow&tour=<团>）。打开后网址换成具体日期，刷新还是同一天。
    if (date === "tomorrow") {
      date = shiftYmd(laToday(), 1);
      q.set("date", date);
      replaceUrl(
        `${window.location.pathname}?${q.toString()}${window.location.hash}`,
      );
    }
    const tour = Number(q.get("tour"));
    if (!isYmd(date) || !Number.isInteger(tour) || tour <= 0) {
      setView({ kind: "bad-link" });
      return;
    }
    setParams({ date, tour });
    // 151：网址带 view=all / view=<车字母>（入口页 Bus Manifests 点车进来）⇒ 直接打开 View only。
    const v = q.get(VIEW_PARAM);
    if (v) setPaper(v);
  }, []);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!params) return;
      try {
        const data = await fetchManifest(params.date, params.tour, signal);
        if (!signal?.aborted) {
          setView({ kind: "ready", data });
          setCountedAt(new Date());
        }
      } catch (error) {
        if (signal?.aborted) return;
        if (isStatus(error, 401)) redirectToLogin();
        else if (isStatus(error, 403)) setView({ kind: "forbidden" });
        else setView({ kind: "error", message: describeError(error) });
      }
    },
    [params, redirectToLogin],
  );

  useEffect(() => {
    if (!params) return;
    const controller = new AbortController();
    setView((v) => (v.kind === "ready" ? v : { kind: "loading" }));
    void load(controller.signal);
    return () => controller.abort();
  }, [params, reloadKey, load]);

  function onActionError(error: unknown) {
    if (isStatus(error, 401)) redirectToLogin();
    else setActionError(describeError(error));
  }

  // 版式设置（置顶 92 第 1 批）：读不到（后端没上线 404 / 出错）就当没有，页面照旧、不出 ⚙ 键。
  // 车抬头的颜色在 Relay list 设置里（同 Relay list ⚙），一起读。改了先暂存在这里，单子马上跟着变，Save 才存。
  const [layout, setLayout] = useState<PrintLayoutResponse | null>(null);
  const [layoutDraft, setLayoutDraft] = useState<PrintLayoutSettings | null>(
    null,
  );
  const [relaySettings, setRelaySettings] = useState<RelayListSettings | null>(
    null,
  );
  const [relayDraft, setRelayDraft] = useState<RelaySettingsDraft | null>(null);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const layoutEdit =
    !perms.isPartner &&
    byTick(perms, "dispatch.edit", { superAdmin: isSuperAdmin });
  useEffect(() => {
    if (!params) return;
    const controller = new AbortController();
    fetchPrintLayout("bus_manifest", controller.signal)
      .then(setLayout)
      .catch((e: unknown) => {
        if (!controller.signal.aborted && isStatus(e, 401)) redirectToLogin();
      });
    fetchRelayListSettings(params.date, controller.signal)
      .then(setRelaySettings)
      .catch(() => undefined);
    return () => controller.abort();
  }, [params, reloadKey, redirectToLogin]);

  const data = view.kind === "ready" ? view.data : null;
  const dirty = !viewOnly && isDirty(pending);

  // DOR Lunch Submit lunch 的状态（preview v11 第 2 节）：整团一次读，页面每次重读 / 存完（data 换了一份）、交完都重读。
  // 只看的员工（dispatch.view 没 edit）照 preview v11 只看状态文字、不出键；后端 status 是 _view = require_perm("dispatch.view")
  // （routers/tour_manifest.py:46、:481-487），partner 按勾也放行，但前端定 partner 整行不出、不读（主窗口-70 12-17）。
  // 404（旧后端）/ 403 ⇒ 整行不出。
  const [lunchStatus, setLunchStatus] = useState<{
    buses: Record<string, LunchBusStatus> | null;
    error: string | null;
    missing?: boolean;
  } | null>(null);
  const [lunchKey, setLunchKey] = useState(0);
  const wantLunch = !perms.isPartner && !!data?.blocks.some((b) => b.lunch);
  useEffect(() => {
    if (!wantLunch || !params || !data) return;
    const controller = new AbortController();
    fetchLunchStatus(params.date, params.tour, controller.signal)
      .then((s) => setLunchStatus({ buses: s.buses ?? {}, error: null }))
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) redirectToLogin();
        else if (isStatus(e, 404) || isStatus(e, 403))
          setLunchStatus({ buses: null, error: null, missing: true });
        else setLunchStatus({ buses: null, error: describeError(e) });
      });
    return () => controller.abort();
  }, [wantLunch, params, data, lunchKey, redirectToLogin]);
  /**
   * Canyon order 拖出来的顺序和分页（置顶 41，Annie 2026-11-01 改定「只管这一次」）：只在这一页上，不存、不算没存的改动；
   * 打印 / 下载时带给后端；换天、换团、重开页面都回到后端给的默认。整页 Save 重读后照旧保留。
   */
  const [canyon, setCanyon] = useState<{
    key: string;
    pages: string[][];
  } | null>(null);
  const canyonKey = params ? `${params.date}|${params.tour}` : "";
  const canyonPages =
    canyon && canyon.key === canyonKey ? canyon.pages : data?.tour.canyon_pages;

  // B8 Send to driver 的状态（Annie 12-18「用send to driver以后的」）：整团一次读，页面每次重读 / 存完（data 换了一份）都重读，
  // 发完直接换成后端回的那一份。partner 不读、不出；只看的员工只出状态字（同 Submit lunch）。404（旧后端）/ 403 ⇒ 整块不出。
  const [driverCopy, setDriverCopy] = useState<{
    buses: Record<string, DriverCopyBusStatus> | null;
    error: string | null;
    missing?: boolean;
  } | null>(null);
  const wantDriverCopy =
    !perms.isPartner && !!data?.manifest && (data?.blocks.length ?? 0) > 0;
  /**
   * Canyon order 拖过的那串（同打印页 ?layout=，后端 a6 a6f8c2da）：发和读状态都带同一串，
   * 司机拿到的就是眼前的预览；没拖过 / 超 2000 字不带（按默认顺序）。拖了就重读状态。
   */
  const driverLayout = driverCopyLayout(
    canyon && canyon.key === canyonKey ? canyon.pages : null,
    data?.tour.canyon_pages,
  );
  useEffect(() => {
    if (!wantDriverCopy || !params || !data) return;
    const controller = new AbortController();
    fetchDriverCopyStatus(
      params.date,
      params.tour,
      controller.signal,
      driverLayout,
    )
      .then((s) => {
        const buses: Record<string, DriverCopyBusStatus> = {};
        for (const b of s.buses ?? []) buses[b.bus_key ?? ""] = b;
        setDriverCopy({ buses, error: null });
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) redirectToLogin();
        else if (isStatus(e, 404) || isStatus(e, 403))
          setDriverCopy({ buses: null, error: null, missing: true });
        else setDriverCopy({ buses: null, error: describeError(e) });
      });
    return () => controller.abort();
  }, [wantDriverCopy, params, data, driverLayout, redirectToLogin]);
  /** 换车（Q4 改了：没存之前就在页面上挪到新车）。换回库里那辆 = 没改。 */
  function stageMove(guest: ManifestGuest, label: string) {
    if (!data) return;
    const saved = savedBusOf(data).get(guest.id) ?? "";
    setPending((p) => {
      const moves = { ...p.moves };
      if (label === saved) delete moves[guest.id];
      else moves[guest.id] = label;
      return { ...p, moves };
    });
    setSaveState({ kind: "idle" });
  }

  /** 版式下拉：只在页面上照新版式画，整页 Save 才存成这个团的（定 22：谁打开都一样）。 */
  function stageVersion(version: ManifestVersion) {
    if (!data) return;
    setPending((p) => ({
      ...p,
      version: version === versionOf(data) ? null : version,
    }));
    setSaveState({ kind: "idle" });
  }

  /** 置顶 113 Columns：勾了先放在页面上（同 Version），整页 Save 才存成这个团的；和库里一样 = 没改。 */
  function stageHiddenColumns(cols: string[]) {
    if (!data) return;
    const saved = [...(data.tour.bus_hidden_columns ?? [])].sort();
    const next = [...cols].sort();
    setPending((p) => ({
      ...p,
      hiddenColumns:
        JSON.stringify(next) === JSON.stringify(saved) ? null : next,
    }));
    setSaveState({ kind: "idle" });
  }

  /** Aa Text size 框按 Done（Q2）：调好的字号留在页面上；和库里一样 = 没改。 */
  function stageTextSize(busKey: string, textSize: ManifestTextSize) {
    if (!data) return;
    const saved = data.blocks.find((b) => b.bus_key === busKey)?.text_size;
    setPending((p) => {
      const textSizes = { ...p.textSizes };
      if (JSON.stringify(textSize) === JSON.stringify(saved))
        delete textSizes[busKey];
      else textSizes[busKey] = textSize;
      return { ...p, textSizes };
    });
    setSaveState({ kind: "idle" });
  }

  /**
   * Special Requirements 按 Done / Reset to Rezdy（Annie 2026-10-30「并进整页一起存 A 动手」）：只放进暂存，整页 Save 才存。
   * null = 恢复 Rezdy 原文；和库里一样（没改过又按 Reset、或改回原样）= 没改。
   */
  function changeNotes(guest: ManifestGuest, notes: string | null) {
    const same = notes === null ? !guest.notes_edited : notes === guest.notes;
    setPending((p) => {
      const next = { ...p.notes };
      if (same) delete next[guest.id];
      else next[guest.id] = { notes, order: guest.order_number };
      return { ...p, notes: next };
    });
    setSaveState({ kind: "idle" });
  }

  /** 黄框（Q5 并进整页 Save）：和库里一样 = 没改。 */
  function stageAttraction(
    busKey: string,
    section: ManifestSection,
    values: AttrValues,
  ) {
    const initial = section.attraction;
    const same =
      !!initial &&
      (Object.keys(values) as (keyof AttrValues)[]).every(
        (k) => values[k].trim() === (initial[k] ?? "").trim(),
      );
    setPending((p) => {
      const attractions = { ...p.attractions };
      const key = attrKey(busKey, section.key);
      if (same) delete attractions[key];
      else
        attractions[key] = {
          busKey,
          section: section.key,
          title: section.title,
          values,
        };
      return { ...p, attractions };
    });
    setSaveState({ kind: "idle" });
  }

  /**
   * 整页 Save：照现有接口依次存（版式 → 每位换车的客人 → 每辆车的字号 → 每个黄框），不加批量接口。
   * 存上的拿掉；没存上的留着（继续标琥珀色），红字写哪几样、后端原话。最后重读一次。
   * 返回没存上的原因（全部存上 = null）和重读到的数据（打印前要用新的餐不符名单）。
   */
  async function savePending(): Promise<{
    error: string | null;
    data: ManifestData | null;
  }> {
    if (!params || !data) return { error: null, data };
    setSaveState({ kind: "saving" });
    setActionError(null);
    const next: Pending = {
      version: pending.version,
      textSizes: { ...pending.textSizes },
      moves: { ...pending.moves },
      attractions: { ...pending.attractions },
      notes: { ...pending.notes },
      hiddenColumns: pending.hiddenColumns,
    };
    const fails: string[] = [];
    let unauthorized = false;
    const attempt = async (what: string, run: () => Promise<unknown>) => {
      if (unauthorized) return false;
      try {
        await run();
        return true;
      } catch (error) {
        if (isStatus(error, 401)) unauthorized = true;
        else fails.push(`${what}: ${describeError(error)}`);
        return false;
      }
    };
    if (next.version) {
      const v = next.version;
      if (await attempt("Version", () => saveManifestVersion(params.tour, v)))
        next.version = null;
    }
    if (next.hiddenColumns !== null) {
      const cols = next.hiddenColumns;
      if (
        await attempt("Hide columns", () =>
          saveBusHiddenColumns(params.tour, cols),
        )
      )
        next.hiddenColumns = null;
    }
    const orders = new Map<number, string>();
    for (const b of data.blocks)
      for (const sec of b.sections)
        for (const g of sec.guests) orders.set(g.id, g.order_number);
    for (const sec of data.unplaced.sections)
      for (const g of sec.guests) orders.set(g.id, g.order_number);
    // 换车先存、字号后存：后端字号的整行只收「这台车上现在的订单号」，换到新车的客人要先落库才能调那一行。
    const moved: Pending["moves"] = {};
    for (const [id, label] of Object.entries(pending.moves)) {
      if (
        await attempt(`Bus for ${orders.get(Number(id)) ?? id}`, () =>
          setGuestBus(Number(id), label || null),
        )
      ) {
        moved[Number(id)] = label;
        delete next.moves[Number(id)];
      }
    }
    // Special Requirements 放在换车之后发（主窗口 eb 2026-10-30）：每位客人一条 PUT，null = 恢复 Rezdy 原文。
    for (const [id, n] of Object.entries(pending.notes)) {
      if (
        await attempt(`Special Requirements for ${n.order}`, () =>
          saveGuestNotes(Number(id), n.notes),
        )
      )
        delete next.notes[Number(id)];
    }
    const placed = applyMoves(data, moved);
    for (const [busKey, textSize] of Object.entries(pending.textSizes)) {
      const bus = placed.blocks.find((b) => b.bus_key === busKey);
      // 已经不在这台车上的单（换走了、或换车没存上），整行的设定不送，免得后端 400。
      const onBus = new Set(
        bus?.sections.flatMap((s) => s.guests.map((g) => g.order_number)) ?? [],
      );
      const rows = Object.fromEntries(
        Object.entries(textSize.rows).filter(([order]) => onBus.has(order)),
      );
      if (
        data.manifest &&
        (await attempt(`Text size on Bus ${bus?.bus_number ?? busKey}`, () =>
          saveTextSize({
            tourManifestId: data.manifest!.id,
            busKey,
            textSize: { ...textSize, rows },
          }),
        ))
      )
        delete next.textSizes[busKey];
    }
    for (const [key, a] of Object.entries(pending.attractions)) {
      if (
        data.manifest &&
        (await attempt(`${a.title} confirmation box`, () =>
          saveAttraction({
            tourManifestId: data.manifest!.id,
            busKey: a.busKey,
            section: a.section,
            ...a.values,
          }),
        ))
      )
        delete next.attractions[key];
    }
    if (unauthorized) {
      redirectToLogin();
      return { error: "Signed out.", data: null };
    }
    // 存上的那几样等重读回来再从暂存里拿掉，和新数据同一次换上：先拿掉的话，重读回来之前页面按旧数据画，
    // 版式、字号、换车、备注会先闪回存之前的样子（09 发现，mf「West Rim 列序」偶尔失败也是它）。
    let fresh: ManifestData | null = null;
    try {
      fresh = await fetchManifest(params.date, params.tour);
    } catch (error) {
      if (isStatus(error, 401)) redirectToLogin();
      else
        setActionError(
          `Saved, but the page could not be refreshed: ${describeError(error)} Reload the page.`,
        );
    }
    // 当场画完（离开提醒跟着撤掉），再交回去：「Save 再离开」接着就放行跳页，要等提醒撤了才跳得对。
    flushSync(() => {
      setPending(next);
      if (fresh) {
        setView({ kind: "ready", data: fresh });
        setCountedAt(new Date());
      }
    });
    if (fails.length) {
      const total =
        (pending.version ? 1 : 0) +
        (pending.hiddenColumns !== null ? 1 : 0) +
        Object.keys(pending.textSizes).length +
        Object.keys(pending.moves).length +
        Object.keys(pending.attractions).length +
        Object.keys(pending.notes).length;
      const message = `Could not save: ${fails.join("; ")}. ${fails.length < total ? "The rest was saved. " : ""}What was not saved is still marked; click Save to try again.`;
      setSaveState({ kind: "error", message });
      return { error: message, data: fresh };
    }
    setSaveState({
      kind: "saved",
      at: new Date().toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
      }),
    });
    return { error: null, data: fresh };
  }

  // 有没存的改动时离开页面：拦下来问 Save / Don't save / Cancel（关标签 / 刷新是浏览器自己的提示）。
  useLeaveGuard(
    dirty,
    "You have unsaved changes on this Bus Manifest. Leave without saving?",
    () => new Promise<boolean>((resolve) => setLeaveAsk({ resolve })),
  );

  /**
   * 打印 / 下载前：有餐不符的单就先弹提醒（定 12 / Q21），staff 按「… anyway」才继续；没有就直接做。
   * 返回 true = 已拦下（调用方要 preventDefault）。
   */
  function guardMismatch(
    action: MismatchAction,
    { mismatch: orders, differs }: OutputReminders,
    go: () => void,
  ): boolean {
    // G364 Q3 A：只有「客人选的不一样」也弹框（只提醒，按「… anyway」照常继续）。
    if (!orders.length && !differs.length) return false;
    setMismatch({ action, orders, differs, go });
    return true;
  }

  /**
   * 打印 / 下载：有没存的改动先问要不要存（Q3；打印页和 Excel 都按库里已存的出）；
   * 没有就照旧看餐不符。返回 true = 拦下了。ordersOf 从（存好后重读的）数据里取餐不符的单。
   */
  function guardOutput(
    action: MismatchAction,
    ordersOf: (d: ManifestData) => OutputReminders,
    go: () => void,
  ): boolean {
    if (dirty) {
      setSaveFirst({ action, ordersOf, go });
      return true;
    }
    return data ? guardMismatch(action, ordersOf(data), go) : false;
  }
  const remindersOf = (blocks: ManifestData["blocks"]): OutputReminders => ({
    mismatch: blocks.flatMap((b) => b.lunch_mismatch_orders ?? []),
    differs: blocks.flatMap((b) => b.guest_lunch_differs_orders ?? []),
  });
  const allOrders = (d: ManifestData) => remindersOf(d.blocks);
  const busOrders = (busKey: string) => (d: ManifestData) =>
    remindersOf(d.blocks.filter((b) => b.bus_key === busKey));

  /** 网址上的 ?view=（只改地址，保留离开提醒的记号）。 */
  function setViewParam(key: string | null) {
    const url = new URL(window.location.href);
    if (key) url.searchParams.set(VIEW_PARAM, key);
    else url.searchParams.delete(VIEW_PARAM);
    replaceUrl(url);
  }
  function showPaper(key: string) {
    setPaper(key);
    setViewParam(key);
  }
  /**
   * 151 View only（Annie「点击view only之后就出现，可以打印可以下载，就是不需要编辑」「然后是全屏显示」）：
   * 有没存的改动先问要不要存（纸样是库里存好的）；没有就在这一下点击里请求真全屏，再打开。
   */
  function openPaper(key: string) {
    if (dirty) {
      setSaveFirst({
        action: "view",
        ordersOf: () => NO_REMINDERS,
        // 存完再开：刚点过「Save and view」，浏览器多半还让请求真全屏；不让就是页面内全屏。
        go: () => {
          enterFullscreen();
          showPaper(key);
        },
      });
      return;
    }
    enterFullscreen();
    showPaper(key);
  }
  function closePaper() {
    setPaper(null);
    setViewParam(null);
  }

  /** 页面上画的样子 = 库里的 + 没存的版式 / Canyon order / 换车 + 版式设置的颜色（置顶 92）。 */
  const shownRaw = data
    ? (() => {
        const tour = {
          ...data.tour,
          ...(pending.version ? { manifest_version: pending.version } : {}),
          // 置顶 113 / G275：没存的 Hide columns 也马上照着画（Lunch 列只有排了餐厅的团才有）。
          ...(pending.hiddenColumns !== null
            ? {
                bus_hidden_columns: pending.hiddenColumns,
                lunch_column:
                  hasLunchVendor(data) &&
                  !pending.hiddenColumns.includes("lunch"),
              }
            : {}),
          ...(canyonPages ? { canyon_pages: canyonPages } : {}),
        };
        return applyMoves(
          applyCanyonOrder({ ...data, tour }, tour.canyon_pages),
          pending.moves,
        );
      })()
    : null;
  const laid =
    shownRaw && layout
      ? applyLayout(
          shownRaw,
          layoutDraft ?? layout.settings,
          layout.defaults,
          // 没在改的时候照后端算好的车抬头色（band_color）；改的时候按暂存的 Relay list 设置画。
          (busKey) =>
            relayDraft
              ? relayHeaderColor(
                  relaySettings,
                  relayDraft,
                  shownRaw.tour.id,
                  busKey,
                )
              : null,
        )
      : null;
  const shown = laid ? laid.data : shownRaw;
  const look = laid?.look ?? DEFAULT_LOOK;
  const savedBus = data ? savedBusOf(data) : new Map<number, string>();
  const movedFrom = new Map(
    Object.keys(pending.moves).map((id) => [
      Number(id),
      savedBus.get(Number(id)) ?? "",
    ]),
  );
  const summary =
    data && dirty
      ? pendingSummary(
          pending,
          data,
          (v) => VERSIONS.find((x) => x.value === v)?.label ?? v,
          versionOf(data),
        )
      : [];
  const backHref = params ? `/dispatch?date=${params.date}` : "/dispatch";

  /** 页面数据里现在的颜色（版式设置弹窗里没设时显示的那个色）。 */
  const dataColor = (key: string): string | null => {
    if (!data) return null;
    const p = data.paper_colors ?? {};
    const m: Record<string, string | undefined> = {
      shuttle_out: data.shuttle_colors.outbound,
      shuttle_in: data.shuttle_colors.inbound,
      extra_row: data.extra_row_color,
      notes: p.notes ?? "#fff200",
      confirm_box: p.confirm_box ?? "#fff27a",
      foot_head: p.foot_head ?? "#c9d3dc",
      lunch_bar: p.lunch_bar ?? "#fff27a",
      lunch_notes: p.lunch_notes ?? "#fff909",
      lunch_default_row: p.lunch_default_row ?? "#fff200",
      column_titles: "#e6eaee",
      foot_custom: "#ddd0f0",
      lunch_mismatch: "#ffe1e1",
    };
    return m[key] ?? null;
  };
  const tourSections = data
    ? [
        ...new Map(
          [...data.blocks.flatMap((b) => b.sections), ...data.unplaced.sections]
            .filter((sec) => sec.kind === "tour")
            .map((sec) => [sec.title, { title: sec.title, color: sec.color }]),
        ).values(),
      ]
    : [];

  return (
    <ManifestLookContext.Provider value={look}>
      <FitContext.Provider value={fit}>
        <ViewOnly.Provider value={viewOnly}>
          <main data-phone-compact className="text-stone-800">
            {/* 手机上整页排成一列，How to use 用 order 放到最底（Annie 2026-11-01 手机版规则）。 */}
            <div className="max-sm:flex max-sm:flex-col">
              {/* 后端 G29 第 5 条（2026-10-05）：‹ Back 回到点进来的那一页（排车页回去还是那一天、原来的位置）；
            直接打开的 ⇒ 去排车页的这一天。Dispatch · <日子> 不管从哪来都打开排车页的这一天。 */}
              <nav
                aria-label="Back"
                className={cn(
                  "flex flex-wrap gap-2",
                  full !== null && "hidden",
                )}
              >
                <Link
                  href={backHref}
                  onClick={(e) => {
                    if (!hasInAppHistory()) return;
                    e.preventDefault();
                    router.back();
                  }}
                  className={NAV_LINK}
                >
                  ‹ Back
                </Link>
                <Link href={backHref} className={NAV_LINK}>
                  {params ? `Dispatch · ${fmtShort(params.date)}` : "Dispatch"}
                </Link>
              </nav>

              {view.kind === "bad-link" ? (
                <div className={cn(WARN, "mt-3.5")}>
                  <p className="font-medium">
                    This link is missing the day or the tour.
                  </p>
                  <p className="mt-1">
                    Open the manifest from{" "}
                    <PageLink
                      href="/dispatch"
                      className="text-[#93c5fd] underline"
                    >
                      Dispatch
                    </PageLink>
                    .
                  </p>
                </div>
              ) : view.kind === "forbidden" ? (
                <p className="mt-3.5 text-[13px] text-[#94a3b8]">
                  Staff access required
                </p>
              ) : view.kind === "error" ? (
                <div className="mt-3.5">
                  <ErrorBanner
                    actionLabel="Retry"
                    onAction={() => setReloadKey((k) => k + 1)}
                  >
                    Could not load this manifest: {view.message}
                  </ErrorBanner>
                </div>
              ) : view.kind === "loading" || !data || !shown || !params ? (
                <p className="py-10 text-center text-[13px] text-[#94a3b8]">
                  Loading…
                </p>
              ) : (
                <>
                  {/* 151 ⛶ Full screen：页面其他部分先藏起来（不卸载，暂存、选中的格子都留着），弹窗照旧在下面。 */}
                  <div
                    data-mf-page
                    className={cn("contents", full !== null && "hidden")}
                  >
                    {/* .mf-head：标题和返回键在左、Print all / Download 在右 */}
                    <header className="mt-1 mb-3.5 flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <h1 className="m-0 flex items-center gap-2.5 text-[24px] font-bold tracking-[-.02em] text-white">
                          {/* 团色（同 Main manifest / Dispatch，Annie 2026-10-14）。 */}
                          <span
                            aria-hidden
                            className="size-3.5 rounded-[4px]"
                            style={{ background: tourColorFor(data.tour.name) }}
                          />
                          {data.tour.name}
                        </h1>
                        <p className="mt-1 text-[13px] text-[#94a3b8]">
                          {data.date_label} ·{" "}
                          {data.manifest
                            ? `${ourOrders(data)} orders, ${ourPax(data)} pax · ${data.manifest.file_name}`
                            : "no guests yet"}
                        </p>
                      </div>
                      {/* 置顶 114（Annie「我要变的是格式，不是功能。现在这些编辑工具杂乱地显示在那里，我需要它relay list那样整齐明了」）：
                    排法照 Relay list 新版——右边一排「● 没存黄字｜Save｜Version｜Canyon order｜Columns｜Print all buses｜Download｜⚙ Settings」，
                    键 34px、前面线条图标，蓝色只给 Save；手机不收进 ⋯，Print all buses / Download / Settings 一排三格。作用一个不变。 */}
                      <div
                        data-mf-header-actions
                        className="flex flex-wrap items-center justify-end gap-2 max-sm:w-full max-sm:justify-start"
                      >
                        {/* 存好绿、失败红、有没存的黄（全站规矩）；照 Relay list 放在 Save 左边，前面黄点。 */}
                        {viewOnly ? null : saveState.kind === "error" ? (
                          <span
                            role="alert"
                            data-page-save-error
                            className="text-[11.5px] font-semibold text-[#fca5a5] max-sm:order-first max-sm:basis-full"
                          >
                            {saveState.message}
                          </span>
                        ) : dirty ? (
                          <span
                            data-page-unsaved
                            className="inline-flex max-w-[460px] items-start gap-1.5 text-[11.5px] font-semibold text-[#fcd34d] max-sm:order-first max-sm:max-w-none max-sm:basis-full"
                          >
                            <i className="mt-[5px] inline-block h-2 w-2 shrink-0 rounded-full bg-[#fbbf24]" />
                            <span>
                              Not saved yet: {summary.join(" · ")}. Click Save
                              to keep
                              {summary.length === 1 ? " it" : " them"}.
                            </span>
                          </span>
                        ) : saveState.kind === "saved" ? (
                          <span
                            role="status"
                            data-page-saved
                            className="text-[11.5px] font-semibold text-[#4ade80] max-sm:order-first max-sm:basis-full"
                          >
                            ✓ Saved · {saveState.at}
                          </span>
                        ) : null}
                        {/* 整页 Save（Q1）：蓝色提交键；没有改动时灰的。 */}
                        {viewOnly ? null : (
                          <button
                            type="button"
                            data-page-save
                            data-phone-keep
                            disabled={!dirty || saveState.kind === "saving"}
                            onClick={() => void savePending()}
                            className="inline-flex h-[28px] cursor-pointer items-center gap-1.5 rounded-[8px] bg-[#3b82f6] px-3 text-[12.5px] font-bold text-white disabled:cursor-default disabled:opacity-45 max-sm:text-[12px]"
                          >
                            <LineIcon name="save" />
                            {saveState.kind === "saving" ? "Saving…" : "Save"}
                          </button>
                        )}
                        {/* 151 题 ① C：手机上（竖屏、横屏）多一个 ⛶ Full screen，只剩客人表；白键（不是提交键）。电脑上没有。 */}
                        {fit && shown.blocks.length > 0 ? (
                          <button
                            type="button"
                            data-mf-fullscreen
                            data-phone-keep
                            onClick={() => {
                              enterFullscreen();
                              setFull(0);
                            }}
                            className={MF_WHITE_KEY}
                          >
                            <span aria-hidden>⛶</span>
                            Full screen
                          </button>
                        ) : null}
                        {data.tour.manifest_version !== undefined ? (
                          <VersionPicker
                            version={versionOf(shown)}
                            readOnly={viewOnly}
                            unsaved={pending.version !== null}
                            onChange={stageVersion}
                          />
                        ) : null}
                        {shown?.tour.canyon_pages &&
                        data.tour.canyon_sections ? (
                          <CanyonOrderPicker
                            pages={shown.tour.canyon_pages}
                            readOnly={viewOnly}
                            onChange={(pages) =>
                              setCanyon({ key: canyonKey, pages })
                            }
                          />
                        ) : null}
                        {data.tour.bus_column_options?.length ? (
                          <ColumnsPicker
                            options={data.tour.bus_column_options}
                            hidden={
                              pending.hiddenColumns ??
                              data.tour.bus_hidden_columns ??
                              []
                            }
                            version={versionOf(shown)}
                            assistColumn={!!data.tour.assist_column}
                            noLunchVendor={!hasLunchVendor(data)}
                            readOnly={viewOnly}
                            unsaved={pending.hiddenColumns !== null}
                            onChange={stageHiddenColumns}
                          />
                        ) : null}
                        <div
                          data-mf-output-keys
                          className="contents max-sm:grid max-sm:basis-full max-sm:grid-cols-3 max-sm:gap-2"
                        >
                          {/* 151 题 ⑤：白键「View only」在 Print all buses 前面（白色：蓝色只给提交键），能开这一页的人都有（题 ⑦）。 */}
                          {data.manifest && data.blocks.length > 0 ? (
                            <button
                              type="button"
                              data-view-only="all"
                              data-phone-keep
                              onClick={() => openPaper("all")}
                              className={MF_WHITE_KEY}
                            >
                              View only
                            </button>
                          ) : null}
                          {canPrint &&
                          data.manifest &&
                          data.blocks.length > 0 ? (
                            <a
                              href={manifestPrintUrl(
                                params.date,
                                params.tour,
                                undefined,
                                canyonPages,
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-phone-keep
                              onClick={(e) => {
                                const url = e.currentTarget.href;
                                if (
                                  guardOutput("print", allOrders, () =>
                                    window.open(
                                      url,
                                      "_blank",
                                      "noopener,noreferrer",
                                    ),
                                  )
                                )
                                  e.preventDefault();
                              }}
                              className={cn(MF_WHITE_KEY, "no-underline")}
                            >
                              <LineIcon name="print" />
                              <span className="max-sm:hidden">
                                Print all buses
                              </span>
                              <span className="sm:hidden">Print all</span>
                            </a>
                          ) : null}
                          {viewOnly || !canDownload ? null : (
                            <form
                              ref={downloadRef}
                              method="post"
                              action={MANIFEST_DOWNLOAD_URL}
                              className="m-0 max-sm:contents"
                              onSubmit={(e) => {
                                // form.submit() 不会再触发 onSubmit，所以「Download anyway」直接交。
                                if (
                                  guardOutput("download", allOrders, () =>
                                    downloadRef.current?.submit(),
                                  )
                                )
                                  e.preventDefault();
                              }}
                            >
                              <input
                                type="hidden"
                                name="date"
                                value={params.date}
                              />
                              <input
                                type="hidden"
                                name="tour"
                                value={params.tour}
                              />
                              {canyonPages ? (
                                <input
                                  type="hidden"
                                  name={CANYON_PARAM}
                                  value={JSON.stringify(canyonPages)}
                                />
                              ) : null}
                              <button
                                type="submit"
                                data-phone-keep
                                disabled={!data.manifest}
                                className={cn(
                                  MF_WHITE_KEY,
                                  "disabled:cursor-default disabled:opacity-50 max-sm:w-full",
                                )}
                              >
                                <LineIcon name="download" />
                                Download
                              </button>
                            </form>
                          )}
                          {layout && !perms.isPartner ? (
                            <button
                              type="button"
                              data-layout-open
                              data-phone-keep
                              onClick={() => {
                                setLayoutDraft(layout.settings);
                                setRelayDraft(
                                  relaySettings ? toDraft(relaySettings) : null,
                                );
                                setLayoutOpen(true);
                              }}
                              className={MF_WHITE_KEY}
                            >
                              <LineIcon name="gear" />
                              Settings
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </header>

                    {!data.manifest ? (
                      <Warn>
                        The main manifest has no orders for this tour on this
                        day. An order whose product has no Group is not on any
                        tour: set its Group in Settings → Products.
                      </Warn>
                    ) : null}
                    {data.mode === "none" ? (
                      <Warn>
                        No bus is scheduled for this tour on this day yet. Add
                        one on the Dispatch page.
                      </Warn>
                    ) : data.mode === "unlettered" ? (
                      <Warn>
                        This tour has more than one bus, but not every bus has
                        its own letter. Give each bus a letter (A, B ...) on the
                        Dispatch page. Until then no guest can be put on a bus.
                      </Warn>
                    ) : null}

                    {actionError ? (
                      // .mf-err
                      <div
                        role="alert"
                        className="mb-3.5 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[rgba(239,68,68,.35)] bg-[rgba(239,68,68,.12)] px-3.5 py-2.5 text-[13px] text-[#fecaca]"
                      >
                        <span>{actionError}</span>
                        <button
                          type="button"
                          onClick={() => setActionError(null)}
                          className="text-[12px] text-[#fecaca] underline"
                        >
                          Dismiss
                        </button>
                      </div>
                    ) : null}

                    {farmedOut ? (
                      // Q3：转完提醒还要去 Dispatch 选酒店、发 Farm out 通知；点 × 关掉。
                      <div
                        data-farm-out-done
                        className="mb-3.5 flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-[10px] border border-[rgba(251,191,36,.34)] bg-[rgba(251,191,36,.10)] px-3.5 py-2.5 text-[13px] text-[#fde68a] max-sm:flex-nowrap"
                      >
                        <PhoneOneLine className="max-sm:min-w-0 max-sm:flex-1">
                          Bus {farmedOut.bus} is farmed out to{" "}
                          <b>{farmedOut.partner}</b>. Pick each order&rsquo;s
                          hotel and send the farm out notice on{" "}
                          <Link
                            href={backHref}
                            className="text-[#93c5fd] underline"
                          >
                            Dispatch
                          </Link>
                          .
                        </PhoneOneLine>
                        <button
                          type="button"
                          aria-label="Dismiss"
                          onClick={() => setFarmedOut(null)}
                          className="ml-auto text-[12px] text-[#fde68a] underline"
                        >
                          ×
                        </button>
                      </div>
                    ) : null}

                    <Stage.Provider
                      value={{
                        movedFrom,
                        attractions: pending.attractions,
                        stageAttraction,
                        notes: pending.notes,
                        failed: saveState.kind === "error",
                      }}
                    >
                      {shown.blocks.map((block, i) => (
                        <BusCard
                          key={block.bus.id}
                          data={shown}
                          params={params}
                          block={block}
                          farmOut={
                            // 只有第二辆车有（同 Dispatch 的规矩，Q1）。
                            farmOutOn && i === 1 ? (
                              <FarmOutButton
                                date={params.date}
                                tour={params.tour}
                                block={block}
                                partners={partners}
                                blocked={dirty}
                                onDone={(partner) => {
                                  setActionError(null);
                                  setFarmedOut({
                                    bus: block.bus_number,
                                    partner,
                                  });
                                  setReloadKey((k) => k + 1);
                                }}
                                onError={(m) => setActionError(m)}
                                onUnauthorized={redirectToLogin}
                              />
                            ) : null
                          }
                          viewOnly={viewOnly}
                          canPrint={canPrint}
                          onBusChange={stageMove}
                          onNotesChange={changeNotes}
                          onActionError={onActionError}
                          stagedTextSize={pending.textSizes[block.bus_key]}
                          onStageTextSize={(ts) =>
                            stageTextSize(block.bus_key, ts)
                          }
                          onPrintGuard={(go) =>
                            guardOutput("print", busOrders(block.bus_key), go)
                          }
                          onViewOnly={() => openPaper(block.bus_key || "all")}
                          driverCopy={
                            wantDriverCopy && !driverCopy?.missing ? (
                              <DriverCopy
                                date={params.date}
                                manifestId={params.tour}
                                busKey={block.bus_key}
                                busNumber={block.bus_number}
                                layout={driverLayout}
                                status={
                                  driverCopy === null
                                    ? undefined
                                    : (driverCopy.buses?.[block.bus_key] ??
                                      null)
                                }
                                statusError={driverCopy?.error ?? null}
                                blocked={dirty}
                                readOnly={viewOnly}
                                onSent={(st) =>
                                  setDriverCopy((cur) => ({
                                    buses: {
                                      ...(cur?.buses ?? {}),
                                      [block.bus_key]: st,
                                    },
                                    error: null,
                                  }))
                                }
                                onUnauthorized={redirectToLogin}
                              />
                            ) : null
                          }
                          lunchSubmit={
                            // 整团（Not on a bus yet）那张不出；partner 不出；只看的员工只看状态文字；没午餐单的车 block.lunch 为空、整张不出。
                            !perms.isPartner &&
                            block.lunch &&
                            !lunchStatus?.missing ? (
                              <LunchSubmit
                                date={params.date}
                                manifestId={params.tour}
                                busKey={block.bus_key}
                                busNumber={block.bus_number}
                                status={
                                  lunchStatus === null
                                    ? undefined
                                    : (lunchStatus.buses?.[block.bus_key] ??
                                      null)
                                }
                                statusError={lunchStatus?.error ?? null}
                                blocked={dirty}
                                readOnly={viewOnly}
                                onSubmitted={() => setLunchKey((k) => k + 1)}
                                onUnauthorized={redirectToLogin}
                              />
                            ) : null
                          }
                        />
                      ))}

                      {shown.unplaced.sections.length > 0 ? (
                        <section aria-label="Not on a bus yet" className={CARD}>
                          {/* 旧页同样是一个 .mf-card + 团色条，标题写 Not on a bus yet。 */}
                          <div
                            className="flex flex-wrap items-end gap-[22px] rounded-[3px] px-3 py-1.5"
                            style={{ background: data.tour.band_color }}
                          >
                            <span className="text-[26px] font-extrabold">
                              Not on a bus yet · {data.unplaced.totals.pax} pax
                            </span>
                            <span className="ml-auto text-[19px] font-bold">
                              {data.date_label}
                            </span>
                          </div>
                          <GuestTable
                            data={shown}
                            sections={shown.unplaced.sections}
                            onBusChange={stageMove}
                            onNotesChange={changeNotes}
                            attraction={null}
                          />
                        </section>
                      ) : null}
                      {/* 整团午餐单 M1 / M5（Annie 2026-11-25「同意推荐。动手」）：没分车的人也出一张午餐单，样子同每车的，长就长；
                          一台车都没排时就是整团完整那张（头一天 17:00 打电话给餐厅报数用）。 */}
                      {shown.unplaced.sections.length > 0 &&
                      data.unplaced.lunch ? (
                        <LunchSheet
                          lunch={data.unplaced.lunch}
                          paper={data.paper_colors}
                          dateLabel={data.date_label}
                          tourSections={data.unplaced.sections}
                          countedAt={countedAt}
                        />
                      ) : null}
                    </Stage.Provider>

                    {data.affiliate ? (
                      <AffiliateCard
                        affiliate={data.affiliate}
                        data={data}
                        hidden={hiddenOf(shown ?? data)}
                      />
                    ) : null}

                    {data.gone?.length ? <GoneCard gone={data.gone} /> : null}

                    {viewOnly ? null : (
                      <div className="max-sm:order-last">
                        <HowToUse
                          layout={!!layout}
                          columns={!!data.tour.bus_column_options?.length}
                          autoFit={data.blocks.some((b) => b.auto_fit != null)}
                        />
                      </div>
                    )}
                    {/* 改动记录（Annie 2026-10-30「同意所有推荐。动手」，preview https://claude.ai/artifact/YEgERHNDiL45TCkbzyJisa ）：
                  页面最下面，同 Dispatch 页那块；只看当前这个团（c）、打印 / 下载也列（a）、能改这页的人才看得到（b）。 */}
                    {viewOnly || !params ? null : (
                      <div className="mt-6" data-manifest-log>
                        <ActionLogPanel
                          refreshKey={`${params.date}|${params.tour}|${saveState.kind === "saved" ? saveState.at : ""}`}
                          reloadOnOpen
                          onUnauthorized={redirectToLogin}
                          verbs={MANIFEST_LOG_VERBS}
                          note={
                            <>
                              Changes to the Bus Manifest for{" "}
                              <b>{data.tour.name}</b> on{" "}
                              <b>{data.date_label}</b>. Newest first.
                            </>
                          }
                          load={(before, signal) =>
                            fetchActionLog(
                              "/api/dispatch/manifest/action-log",
                              before,
                              signal,
                              { date: params.date, tour: String(params.tour) },
                            )
                          }
                        />
                      </div>
                    )}
                  </div>
                  {full !== null && shown.blocks.length > 0 ? (
                    <Stage.Provider
                      value={{
                        movedFrom,
                        attractions: pending.attractions,
                        stageAttraction,
                        notes: pending.notes,
                        failed: saveState.kind === "error",
                      }}
                    >
                      <FullScreenBus
                        data={shown}
                        index={Math.min(full, shown.blocks.length - 1)}
                        onIndex={setFull}
                        onClose={() => setFull(null)}
                        textSizes={pending.textSizes}
                        onBusChange={stageMove}
                        onNotesChange={changeNotes}
                        onActionError={onActionError}
                      />
                    </Stage.Provider>
                  ) : null}
                  {saveFirst ? (
                    <SaveFirstDialog
                      action={saveFirst.action}
                      items={summary}
                      onCancel={() => setSaveFirst(null)}
                      onConfirm={async () => {
                        const r = await savePending();
                        if (r.error) return r.error;
                        const { action, ordersOf, go } = saveFirst;
                        setSaveFirst(null);
                        // 存好了：照新的数据看餐不符，没有就直接打开 / 下载；View only 直接打开（打印时再看餐不符）。
                        if (action === "view") go();
                        else if (
                          !guardMismatch(action, ordersOf(r.data ?? data), go)
                        )
                          go();
                        return null;
                      }}
                    />
                  ) : null}
                  {leaveAsk ? (
                    <LeaveDialog
                      items={summary}
                      onCancel={() => {
                        leaveAsk.resolve(false);
                        setLeaveAsk(null);
                      }}
                      onDiscard={() => {
                        leaveAsk.resolve(true);
                        setLeaveAsk(null);
                      }}
                      onSave={async () => {
                        const r = await savePending();
                        if (r.error) return r.error;
                        leaveAsk.resolve(true);
                        setLeaveAsk(null);
                        return null;
                      }}
                    />
                  ) : null}
                  {mismatch && !paper ? (
                    <LunchMismatchDialog
                      action={mismatch.action}
                      dateLabel={data.date_label}
                      orders={mismatch.orders}
                      differs={mismatch.differs}
                      onCancel={() => setMismatch(null)}
                      onConfirm={() => {
                        const { go } = mismatch;
                        setMismatch(null);
                        go();
                      }}
                    />
                  ) : null}
                </>
              )}
            </div>
          </main>
          {paper && data && params && data.manifest ? (
            <PaperView
              date={params.date}
              tour={params.tour}
              title={data.tour.name}
              dateLabel={data.date_label}
              buses={data.blocks
                .filter((b) => b.bus_key)
                .map((b) => ({ key: b.bus_key, id: b.bus.id }))}
              selected={
                data.blocks.some((b) => b.bus_key === paper) ? paper : "all"
              }
              canyonPages={canyonPages}
              canPrint={canPrint}
              // 题 ⑥（Annie「可以打印可以下载」）：只读的 staff 账号在 View only 里也能下载；partner 后端不给，照旧没有。
              canDownload={canDownload}
              guardPrint={(key, go) =>
                guardOutput("print", key ? busOrders(key) : allOrders, go)
              }
              guardDownload={(go) => guardOutput("download", allOrders, go)}
              onSelect={showPaper}
              onClose={closePaper}
              notOnBus={data.unplaced?.totals ?? null}
            >
              {mismatch ? (
                <LunchMismatchDialog
                  action={mismatch.action}
                  dateLabel={data.date_label}
                  orders={mismatch.orders}
                  differs={mismatch.differs}
                  onCancel={() => setMismatch(null)}
                  onConfirm={() => {
                    const { go } = mismatch;
                    setMismatch(null);
                    go();
                  }}
                />
              ) : null}
            </PaperView>
          ) : null}
          {layoutOpen && layout && data ? (
            <ManifestLayoutDialog
              tour={{ id: data.tour.id, name: data.tour.name }}
              version={shown?.tour.manifest_version ?? "general"}
              sectionTitles={tourSections}
              busKeys={data.blocks.map((b) => b.bus_key).filter(Boolean)}
              layout={layout}
              draft={layoutDraft ?? layout.settings}
              onDraft={setLayoutDraft}
              relay={relaySettings}
              relayDraft={relayDraft}
              onRelayDraft={setRelayDraft}
              dataColor={dataColor}
              canEdit={layoutEdit}
              superAdmin={isSuperAdmin}
              onSaved={(next) => {
                setLayout(next);
                setLayoutDraft(null);
                setRelayDraft(null);
                // 车抬头等颜色后端重算：重读这一页（和 Relay list 设置）。
                setReloadKey((k) => k + 1);
              }}
              onClose={() => {
                setLayoutOpen(false);
                setLayoutDraft(null);
                setRelayDraft(null);
              }}
            />
          ) : null}
        </ViewOnly.Provider>
      </FitContext.Provider>
    </ManifestLookContext.Provider>
  );
}

/**
 * G65 只增不删：Rezdy 取消、改到别的日期 / 团的单留在名单上，单独一组、0 人、写原因（Annie 2026-10-13 定）。
 * 不在任何车上、不算总数，打印 / Excel / 司机 / 导游页都没有它们（后端管）。
 */
function GoneCard({ gone }: { gone: ManifestGoneGuest[] }) {
  return (
    <section aria-label="Cancelled or moved" data-gone className={CARD}>
      <div className="flex flex-wrap items-end gap-[22px] rounded-[3px] bg-[#d6d3cc] px-3 py-1.5">
        <span className="text-[22px] font-extrabold">
          Cancelled / moved · {gone.length} order{gone.length === 1 ? "" : "s"}
        </span>
        <span className="ml-auto text-[13px] font-bold">
          0 pax — not counted, not printed
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="mt-1.5 w-full min-w-[980px] border-collapse [@media_screen_and_(min-width:640px)]:min-w-[650px]">
          <thead>
            <tr>
              {[
                "Order Number",
                "Pick-up Time",
                "Pick-up Location",
                "Name",
                "Product",
                "Was on bus",
                "#",
                "Why",
              ].map((c) => (
                <th key={c} className={TH}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {gone.map((g) => (
              <tr
                key={g.id}
                data-gone-row={g.order_number}
                className="text-[#57534e]"
              >
                <td className="border border-[#c8ced2] px-[7px] py-[3px] align-middle font-['Courier_New',monospace] text-[13px] whitespace-nowrap line-through">
                  {g.order_number}
                </td>
                <td className={TD_SMALL}>{g.pickup_time}</td>
                <td className={TD_SMALL}>{g.pickup_location}</td>
                <td className={TD_SMALL}>{g.name}</td>
                <td className={TD_SMALL}>{g.product}</td>
                <td className={TD_SMALL}>{g.bus_label || "—"}</td>
                <td className="border border-[#c8ced2] px-[7px] py-[3px] text-center align-middle text-[15px] font-extrabold whitespace-nowrap">
                  0
                  <span className="ml-1 text-[11px] font-normal">
                    (was {g.was_pax})
                  </span>
                </td>
                <td
                  className={cn(
                    TD_SMALL,
                    "font-bold",
                    g.sync_status === "cancelled"
                      ? "text-[#b3261e]"
                      : "text-[#1d4ed8]",
                  )}
                >
                  {g.sync_note}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * 一台车的 Bus Manifest（色条 + 名单 + 合计行），后面接这台车的午餐表（G198）。
 * G197 字号编辑：后端带了 `text_size` 才出编辑卡（上线前看不到）；partner 只读，看得到存好的样子、没有编辑卡。
 * 置顶 114（Annie「我不要二级菜单，不要隐藏，否则staff都不知道这些功能」→「1.A 2 动手」）：没有 Aa 键，编辑卡一直显示在色条下面；
 * 调的字号马上放进整页暂存、按页头 Save 才存（同 Relay list）；电脑没有 Cancel / Done，手机底部 Cancel（撤掉这台车没存的字号）/ Done（取消选中）。
 * 点格子是选中；Special Requirements 格照旧点开编辑（整列靠点表头选），Bus 下拉照旧。
 */
/**
 * 打印自动适配的结果（前端表 F4 A，原文照 preview T7CHqsFu8ehaWHUS1bNjah v4 R4）：每台车一行，放在 Print 旁边。
 * 一页「Auto fit: guest text 22.5pt · 1 page」；放不下一页红字「… · 2 pages (too many guests for one page)」。打印不印。
 */
function AutoFitLine({ fit }: { fit: ManifestAutoFit }) {
  const over = fit.pages > 1 || !fit.one_page;
  return (
    <>
      <span
        data-auto-fit={over ? "over" : "ok"}
        className={cn(
          "self-center text-[12.5px] font-bold whitespace-nowrap max-sm:whitespace-normal print:hidden",
          over ? "text-[#b91c1c]" : "text-[#1f2937]",
        )}
      >
        Auto fit: guest text {ptText(fit.guest_pt)}pt · {fit.pages}{" "}
        {fit.pages === 1 ? "page" : "pages"}
        {over ? " (too many guests for one page)" : ""}
      </span>
      {/* Fit on one page（preview D69baw9raVNRiVkGmQC9E4 v2 ②）：只给放不下的车，后端回了 fit_pt 才有这一句；勾在打印页上。 */}
      {over && fit.fit_pt !== undefined ? (
        <span
          data-auto-fit-hint={fit.fit_pt == null ? "long" : "fit"}
          className="self-center text-[12.5px] font-bold whitespace-nowrap text-[#92400e] max-sm:whitespace-normal print:hidden"
        >
          {fit.fit_pt == null
            ? "· Too long for one page: download the Excel to adjust"
            : `· Fits on one page at ${ptText(fit.fit_pt)}pt: tick it on the print page`}
        </span>
      ) : null}
    </>
  );
}

function BusCard({
  data,
  params,
  block,
  farmOut,
  viewOnly,
  canPrint,
  onBusChange,
  onNotesChange,
  onActionError,
  stagedTextSize,
  onStageTextSize,
  onPrintGuard,
  onViewOnly,
  driverCopy = null,
  lunchSubmit = null,
}: {
  data: ManifestData;
  params: { date: string; tour: number };
  block: ManifestBlock;
  /** 第二辆车色条上的 ⇄ Farm out 键（没有 = null）。 */
  farmOut: React.ReactNode;
  viewOnly: boolean;
  /** 这一车的 Print 键（partner 勾了 dispatch.view 也有，见上面 canPrint）。 */
  canPrint: boolean;
  onBusChange: (guest: ManifestGuest, label: string) => void;
  onNotesChange: (guest: ManifestGuest, notes: string | null) => void;
  onActionError: (e: unknown) => void;
  /** 按了 Done、还没整页 Save 的字号（Q2）。 */
  stagedTextSize: ManifestTextSize | undefined;
  onStageTextSize: (textSize: ManifestTextSize) => void;
  /** 有没存的改动先问要不要存，再看这一车的餐不符；返回 true = 拦下了。 */
  onPrintGuard: (go: () => void) => boolean;
  /** 151：这一台车的 View only。 */
  onViewOnly: () => void;
  /** B8：色条上 Print 旁边的 Send to driver（没有 = null）。 */
  driverCopy?: React.ReactNode;
  /** DOR Lunch：这台车午餐单底下的 Submit lunch 一行（没有 = null）。 */
  lunchSubmit?: React.ReactNode;
}) {
  const phone = usePhoneWidth();
  const version = versionOf(data);
  const columns = columnsFor(version, !!data.tour.lunch_column, hiddenOf(data));
  const saved = block.text_size;
  const canEdit = !viewOnly && saved !== undefined;
  /** 后端有打印自动适配（这台车回了 auto_fit）：整页字号由系统算，编辑卡里 Page 不出 A− / A+（F5 A）。 */
  const pageAuto = block.auto_fit != null;
  const [mode, setMode] = useState<TextMode>("column");
  const [picks, setPicks] = useState<TextPick[]>([]);
  /** 页面上现在的字号：调了没存的，否则库里的。 */
  const current = stagedTextSize ?? saved;
  const base = current ?? EMPTY_TEXT_SIZE;
  /** 每调一下马上放进整页暂存（和库里一样 = 没改，stageTextSize 自己会撤掉）。 */
  function change(fn: (t: ManifestTextSize) => ManifestTextSize) {
    onStageTextSize(fn(base));
  }

  const names = new Map<string, string>();
  for (const s of block.sections)
    for (const g of s.guests) names.set(g.order_number, g.name);
  const pickedLabel = picks
    .map((p) =>
      p.kind === "page"
        ? "the whole page"
        : p.kind === "column"
          ? `column “${columns.find((c) => c.key === p.id)?.label ?? p.id}”`
          : `row ${names.get(p.id) ?? p.id}`,
    )
    .join(", ");
  const currentLayer = picks.length ? layerOf(base, picks[0]) : {};

  return (
    <>
      <section aria-label={`Bus ${block.bus_number}`} className={CARD}>
        {/* .mf-band */}
        <div
          className="flex flex-wrap items-end gap-[22px] rounded-[3px] px-3 py-1.5"
          // 每辆车自己的抬头色（后端照纸本，bus-footer-style ④）；旧后端没带 ⇒ 团色。
          style={{ background: block.band_color || data.tour.band_color }}
        >
          <span className="text-[26px] font-extrabold">{data.tour.name}</span>
          {/* 司机兼导游（纸本「Driver Guide: Lankun」，Annie 2026-11-02「全部同意。动手」）：同一个人只写一格。 */}
          {sameCrew(block.bus) ? (
            <Person label="Driver Guide" value={block.bus.driver} />
          ) : (
            <>
              <Person label="Driver" value={block.bus.driver} />
              <Person label="Guide" value={block.bus.guide} />
            </>
          )}
          <span className="ml-auto text-[19px] font-bold">
            {data.date_label}
          </span>
          <span className="text-[19px] font-extrabold">
            BUS #: {block.bus_number}
          </span>
          {data.manifest ? (
            <button
              type="button"
              data-view-only={block.bus_key}
              onClick={onViewOnly}
              className={cn(BAND_LINK, "cursor-pointer")}
            >
              View only
            </button>
          ) : null}
          {data.manifest && canPrint ? (
            <a
              href={manifestPrintUrl(
                params.date,
                params.tour,
                block.bus.id,
                data.tour.canyon_pages,
              )}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                const url = e.currentTarget.href;
                if (
                  onPrintGuard(() =>
                    window.open(url, "_blank", "noopener,noreferrer"),
                  )
                )
                  e.preventDefault();
              }}
              className={BAND_LINK}
            >
              <LineIcon name="print" />
              Print
            </a>
          ) : null}
          {data.manifest ? driverCopy : null}
          {data.manifest && block.auto_fit ? (
            <AutoFitLine fit={block.auto_fit} />
          ) : null}
          {/* 导游看到的样子（导游还没账号时 staff 从这里看，同旧页面）：后端渲染的页面，新标签页打开。 */}
          {viewOnly ? null : (
            <a
              href={manifestGuideUrl(block.bus.id)}
              target="_blank"
              rel="noopener noreferrer"
              className={BAND_LINK}
            >
              Guide view
            </a>
          )}
          {stagedTextSize ? (
            <span data-text-size-unsaved className={UNSAVED_TAG}>
              Text size not saved
            </span>
          ) : null}
          {farmOut}
        </div>
        {!viewOnly && block.text_size_history ? (
          <TextSizeHistory history={block.text_size_history} />
        ) : null}
        {canEdit ? (
          <TextSizeToolbar
            always
            pageAuto={pageAuto}
            mode={mode}
            onMode={(m) => {
              setMode(m);
              setPicks(m === "page" ? [{ kind: "page" }] : []);
            }}
            picks={picks}
            pickedLabel={pickedLabel}
            current={currentLayer}
            onStep={(n) =>
              change((d) =>
                updateLayers(
                  d,
                  // 自动适配：整页的字号系统算，A− / A+ 只管整列 / 整行。
                  pageAuto ? picks.filter((p) => p.kind !== "page") : picks,
                  (l) => ({ ...l, d: (l.d ?? 0) + n }),
                ),
              )
            }
            onBold={(bold) =>
              change((d) => updateLayers(d, picks, (l) => ({ ...l, bold })))
            }
            onResetSelection={() =>
              change((d) => updateLayers(d, picks, () => ({})))
            }
            onResetAll={() => change(() => EMPTY_TEXT_SIZE)}
            onCancel={() => {
              if (saved) onStageTextSize(saved);
              setPicks(mode === "page" ? [{ kind: "page" }] : []);
            }}
            onDone={() => setPicks([])}
          />
        ) : null}
        <GuestTable
          data={data}
          sections={block.sections}
          onBusChange={onBusChange}
          onNotesChange={onNotesChange}
          textSize={current}
          phone={phone}
          edit={
            canEdit
              ? {
                  mode,
                  picks,
                  onPick: (p) => {
                    if (mode !== "page") setPicks((cur) => togglePick(cur, p));
                  },
                }
              : null
          }
          attraction={
            data.manifest
              ? {
                  tourManifestId: data.manifest.id,
                  busKey: block.bus_key,
                  onError: onActionError,
                }
              : null
          }
        />
        <Footer
          cells={block.footer}
          headColor={data.paper_colors?.foot_head}
          sandwich={block.restaurant?.totals ?? null}
          big={version === "marcello"}
        />
      </section>
      {/* 午餐单：所有版式都接在车后面。Lankun 也单独一张、合计下面不再放餐厅块（Annie 2026-11-22「Lankun 餐单两个都选A，动手」，取代定 19）。 */}
      {block.lunch ? (
        <LunchSheet
          lunch={block.lunch}
          paper={data.paper_colors}
          dateLabel={data.date_label}
          block={block}
          tourSections={block.sections}
          footer={lunchSubmit}
        />
      ) : null}
    </>
  );
}

/**
 * 151 题 ① C：⛶ Full screen（手机）。只剩一条细栏（团名 · 车、A / B 换车、✕）和这台车的客人表；
 * 页面其他东西先藏起来（不卸载）。顶栏由 globals.css 跟着 html[data-mf-full] 藏；整页照旧用窗口滚，右下角 ↑↓ 照用。
 * 表里照旧能改备注、换车（暂存，回到页面按 Save 才存）；字号编辑卡不在这里出（回到页面照旧一直打开）。
 */
function FullScreenBus({
  data,
  index,
  onIndex,
  onClose,
  textSizes,
  onBusChange,
  onNotesChange,
  onActionError,
}: {
  data: ManifestData;
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  textSizes: Record<string, ManifestTextSize>;
  onBusChange: (guest: ManifestGuest, label: string) => void;
  onNotesChange: (guest: ManifestGuest, notes: string | null) => void;
  onActionError: (e: unknown) => void;
}) {
  const phone = usePhoneWidth();
  const block = data.blocks[index];
  const label = (b: ManifestBlock) => b.bus_key || b.bus_number;
  return (
    <div data-mf-full className="-mx-3 -mt-3">
      <div
        data-mf-full-bar
        className="sticky top-0 z-20 flex items-center gap-2 bg-[#0b1724] py-1.5 pr-[max(10px,env(safe-area-inset-right))] pl-[max(10px,env(safe-area-inset-left))] text-[13px] text-[#e2e8f0]"
      >
        <b className="min-w-0 flex-1 truncate" data-mf-full-title>
          {data.tour.name} · Bus {block.bus_number}
        </b>
        {data.blocks.length > 1 ? (
          <span
            role="group"
            aria-label="Bus"
            className="inline-flex flex-none overflow-hidden rounded-[8px] border border-white/30"
          >
            {data.blocks.map((b, i) => (
              <button
                key={b.bus.id}
                type="button"
                data-mf-full-bus={label(b)}
                aria-pressed={i === index}
                onClick={() => {
                  onIndex(i);
                  window.scrollTo({ top: 0 });
                }}
                className={cn(
                  "h-[26px] cursor-pointer px-2.5 text-[12.5px] font-semibold",
                  i === index
                    ? "bg-[#e2e8f0] text-[#0b1724]"
                    : "bg-transparent text-[#e2e8f0]",
                )}
              >
                {label(b)}
              </button>
            ))}
          </span>
        ) : null}
        <button
          type="button"
          data-mf-full-close
          aria-label="Exit full screen"
          title="Exit full screen (Esc)"
          onClick={onClose}
          className="inline-flex h-[26px] flex-none cursor-pointer items-center justify-center rounded-[8px] border border-white/30 px-2.5 text-[14px] text-[#e2e8f0]"
        >
          ✕
        </button>
      </div>
      <div className="bg-paper px-1.5 pb-2 font-[Arial,'Helvetica_Neue',Helvetica,sans-serif] text-[#111]">
        <GuestTable
          data={data}
          sections={block.sections}
          onBusChange={onBusChange}
          onNotesChange={onNotesChange}
          textSize={textSizes[block.bus_key] ?? block.text_size}
          phone={phone}
          attraction={
            data.manifest
              ? {
                  tourManifestId: data.manifest.id,
                  busKey: block.bus_key,
                  onError: onActionError,
                }
              : null
          }
        />
      </div>
    </div>
  );
}

/**
 * 版式下拉（定 22 选 B）：在 Print / Download 旁边，选了马上存成这个团的，谁打开都一样。
 * 不用蓝色（蓝色只给提交键）。只读的人（partner）只看到文字。
 */
function VersionPicker({
  version,
  readOnly,
  unsaved,
  onChange,
}: {
  version: ManifestVersion;
  readOnly: boolean;
  /** 选了还没整页 Save（琥珀色框 + Unsaved）。 */
  unsaved: boolean;
  onChange: (v: ManifestVersion) => void;
}) {
  const label = VERSIONS.find((v) => v.value === version)?.label ?? version;
  if (readOnly)
    return (
      <span data-version-text className="text-[11.5px] text-[#cbd5e1]">
        Version: {label}
      </span>
    );
  return (
    <label
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-[8px] border pr-1 pl-2.5 text-[11.5px] text-[#cbd5e1]",
        unsaved ? "border-[#f59e0b]" : "border-white/[.18]",
      )}
    >
      Version:
      <SelectMenu
        data-version-select
        data-phone-keep
        aria-label="Bus Manifest version"
        value={String(version)}
        options={[
          ...VERSIONS.map((v) => ({
            value: String(v.value),
            label: String(v.label),
          })),
        ]}
        onChange={(next) => onChange(next as ManifestVersion)}
        className="h-6 cursor-pointer rounded-md border-0 bg-transparent px-1 py-0 text-[11.5px] leading-none font-semibold text-white disabled:opacity-50 [&>option]:text-[#111]"
      />
      {unsaved ? (
        <span
          data-version-unsaved
          className="pr-1.5 text-[10.5px] font-bold text-[#fcd34d]"
        >
          Unsaved
        </span>
      ) : null}
    </label>
  );
}

/** 黄框提示：手机上压成一行 + More（手机版规则）。 */
function Warn({ children }: { children: React.ReactNode }) {
  return (
    <p className={WARN}>
      <PhoneOneLine>{children}</PhoneOneLine>
    </p>
  );
}

/** 司机和导游是同一个人：后端的 driver_is_guide；没带时自己比（不分大小写、去头尾空格；两边都要有名字）。 */
function sameCrew(bus: {
  driver: string;
  guide: string;
  driver_is_guide?: boolean;
}): boolean {
  if (bus.driver_is_guide !== undefined) return bus.driver_is_guide;
  const d = (bus.driver || "").trim().toLowerCase();
  return !!d && d === (bus.guide || "").trim().toLowerCase();
}

function Person({ label, value }: { label: string; value: string }) {
  return (
    // .mf-band .kv：小字标签在上、斜体名字在下
    <span className="flex flex-col">
      <span className="text-[10px] opacity-75">{label}:</span>
      <span className="text-[19px] font-bold italic">{value || "—"}</span>
    </span>
  );
}

const SHUTTLE_WORD: Record<string, string> = {
  outbound: "OUTBOUND",
  inbound: "INBOUND",
};

/** G197 编辑中：现在选的是哪种、选了哪些，点表格时回调。 */
interface TextEdit {
  mode: TextMode;
  picks: TextPick[];
  onPick: (p: TextPick) => void;
}

/** 一格的字号 / 粗细（G197）+ 编辑时的选中框和改过的橙线。 */
interface CellFont {
  style: (col: ManifestColumnKey, order: string | null) => CSSProperties;
  edit: (
    col: ManifestColumnKey,
    order: string | null,
  ) => {
    className: string;
    onClick?: () => void;
  };
}

function GuestTable({
  data,
  sections,
  onBusChange,
  onNotesChange,
  attraction,
  textSize,
  phone = false,
  edit = null,
}: {
  data: ManifestData;
  sections: ManifestSection[];
  onBusChange: (guest: ManifestGuest, label: string) => void;
  onNotesChange: (guest: ManifestGuest, notes: string | null) => void;
  /** 有车、有 manifest 时才有黄框。 */
  attraction: {
    tourManifestId: number;
    busKey: string;
    onError: (e: unknown) => void;
  } | null;
  /** G197 存好的（或编辑中的）字号；没有 = 纸本默认。 */
  textSize?: ManifestTextSize;
  phone?: boolean;
  edit?: TextEdit | null;
}) {
  // 151：手机竖屏只出 6 列（Bus 换车、ASSIST、Lunch 等横屏才出），横屏全出；两种都缩字、不设最小宽度。
  const fit = useContext(FitContext);
  const portrait = fit === "portrait";
  const lettered = data.mode === "lettered" && !portrait;
  const version = versionOf(data);
  const hidden = hiddenOf(data);
  const allColumns = columnsFor(version, !!data.tour.lunch_column, hidden);
  const columns = portrait
    ? allColumns.filter((c) => PORTRAIT_KEYS.includes(c.key))
    : allColumns;
  // ✓（司机标的上车）：Lankun（定 5）和 West Rim 不要这一列。
  // ✓ 列（司机标的上车 / No show）：West Rim 没有；Lankun 只在屏幕上有、打印不出（Annie 2026-10-30「5 按推荐动手」：
  // 屏幕上留、打印去掉；打印页和 Excel 是后端出的，照旧没有）。
  // G275 H1 C：Hide columns 勾了 ✓ / ASSIST，屏幕上也不出（Lankun 屏幕的 ✓ 也藏）。
  const boarding = version !== "west" && !hidden.includes("boarding");
  const boardingClass = version === "lankun" ? "print:hidden" : "";
  const assist =
    !!data.tour.assist_column && !portrait && !hidden.includes("assist");
  const cols =
    columns.length + (lettered ? 1 : 0) + (assist ? 1 : 0) + (boarding ? 1 : 0);
  // 版式设置（置顶 92）：Column titles 的底色（没设 = 照旧 #e6eaee）。
  const look = useManifestLook();
  // 每天的起点字号（置顶 92 第 2 批）：表头 / 节标题 / 正文 / 人数各加减 d、可改粗细。
  const tt = look.text;
  const thPx = HEAD_PX[version].th + (tt.column_titles?.d ?? 0);
  const th = {
    fontSize: `${fit ? Math.max(8, Math.round(thPx * 0.9 * 2) / 2) : thPx}px`,
    ...(tt.column_titles?.bold === false ? { fontWeight: 400 } : null),
    ...(look.columnTitles ? { background: look.columnTitles } : null),
  };
  const start = { cell: tt.table_text, pax: tt.pax };
  // Canyon order 分页的地方（置顶 41 题 3 A）：屏幕上画一条「New page」虚线；真正换页在后端的打印页。
  const breaks = newPageBefore(sections, data.tour.canyon_pages);
  if (sections.length === 0) {
    return (
      <p className="px-1 py-3.5 text-[13px] text-[#1a1a1a]">
        No guests on this bus yet.
      </p>
    );
  }
  const font: CellFont = {
    style: (col, order) => {
      const t = cellText(textSize, col, order, phone, version, start);
      return {
        fontSize: fit ? `${fitPx(parseFloat(t.fontSize), fit)}px` : t.fontSize,
        fontWeight: t.fontWeight,
      };
    },
    edit: (col, order) => {
      if (!edit) return { className: "" };
      const selected =
        isPicked(edit.picks, "page") ||
        isPicked(edit.picks, "column", col) ||
        (order !== null && isPicked(edit.picks, "row", order));
      const changed = cellText(
        textSize,
        col,
        order,
        false,
        version,
        start,
      ).changed;
      return {
        className: cn(editCellClass(selected, changed), "cursor-pointer"),
        onClick: () =>
          edit.onPick(
            edit.mode === "row" && order !== null
              ? { kind: "row", id: order }
              : { kind: "column", id: col },
          ),
      };
    },
  };
  return (
    <div className="overflow-x-auto">
      <table
        data-mf-fit={fit ?? undefined}
        className={cn(
          "mt-1.5 w-full border-collapse",
          // 手机上格子左右边距缩小（7 ⇒ 3 px），表才放得进一屏。
          // 半屏适配（Annie 2026-11-23）：屏幕 ≥ 640px 时最窄 650px（表头可以换行；单号、时间、电话、人数、餐照定 8 不折行）；打印照旧 980px。
          fit
            ? "[&_td]:px-[3px] [&_th]:px-[3px]"
            : "min-w-[980px] [@media_screen_and_(min-width:640px)]:min-w-[650px]",
          edit &&
            isPicked(edit.picks, "page") &&
            "outline-2 outline-offset-2 outline-[#2563eb]",
        )}
      >
        <thead>
          <tr>
            {columns.map(({ key, label }) => {
              const picked = !!edit && isPicked(edit.picks, "column", key);
              return (
                <th
                  key={key}
                  data-col={key}
                  style={th}
                  className={cn(
                    TH,
                    key === "lunch" && "text-center",
                    edit && "cursor-pointer",
                    picked && "outline-2 -outline-offset-2 outline-[#2563eb]",
                  )}
                  onClick={
                    edit && edit.mode === "column"
                      ? () => edit.onPick({ kind: "column", id: key })
                      : undefined
                  }
                >
                  {label}
                </th>
              );
            })}
            {assist ? (
              <th data-assist-col className={TH} style={th}>
                ASSIST
              </th>
            ) : null}
            {lettered ? (
              <th className={TH} style={th}>
                Bus
              </th>
            ) : null}
            {boarding ? (
              <th
                data-boarding-col
                className={cn(TH, boardingClass)}
                style={th}
              >
                ✓
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {sections.map((s) => (
            <SectionRows
              key={s.key}
              data={data}
              section={s}
              newPage={breaks.has(s.key)}
              columns={columns}
              cols={cols}
              lettered={lettered}
              assist={assist}
              boarding={boarding}
              boardingClass={boardingClass}
              sectionPx={fitPx(
                HEAD_PX[version].section + (tt.section_titles?.d ?? 0),
                fit,
              )}
              onBusChange={onBusChange}
              onNotesChange={onNotesChange}
              attraction={attraction}
              font={font}
              editing={!!edit}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * 节标题（G198 Q4 / Q11 / Q12）。开了 Cfm # 格的 tour 节（`show_cfm`）用后端拼好的 `heading`（就是打印版，
 * 「UPPER 12:40P (CHECK-IN 12:10P) - 18 PAX · CFM # 4471」，缺的部分后端不写），check-in 那段小一号；
 * 网页上另外照字段画灰字：没号「· CFM # —」、没设时间「No tour time …」，这两样打印都不印。
 * 没开格的 tour 节写「节名 - N PAX」；Shuttle 节照后端的标题。
 */
function SectionHeading({ section: s }: { section: ManifestSection }) {
  if (s.kind !== "tour") return <>{s.heading}</>;
  if (!s.show_cfm) return <>{`${s.title} - ${s.pax} PAX`}</>;
  const m = /^(.*?)( \(CHECK-IN [^)]*\))(.*)$/.exec(s.heading);
  return (
    <>
      {m ? (
        <>
          {m[1]}
          <span data-checkin className="text-[.8em] font-bold">
            {m[2]}
          </span>
          {m[3]}
        </>
      ) : (
        s.heading
      )}
      {!s.cfm_no ? (
        <span data-no-cfm className="text-[#6b7280] print:hidden">
          {" "}
          · CFM # —
        </span>
      ) : null}
      {!s.tour_time ? (
        <span
          data-no-tour-time
          className="ml-2 text-[11px] font-normal text-[#4b5563] print:hidden"
        >
          No tour time in Bus Manifest setup (Max allotments)
        </span>
      ) : null}
    </>
  );
}

/**
 * Special Requirements 一格（Annie 2026-10-18「special requirment 那里改成可以编辑，带进来的内容也可以删除或者编辑」）：
 * 点格子改；清空再 Done = 删除；Cancel 不改；改过的格子有 edited 小标记，Reset to Rezdy 恢复原文。
 * 2026-10-30 并进整页 Save（Annie「并进整页一起存 A 动手」）：Done / Reset to Rezdy 只放进暂存，格子标琥珀色、写 not saved，
 * 按整页 Save 才存；存不上的留着继续标。
 * 后端没带 `notes_edited`（编辑接口还没上线）时这一格只读，样子和以前一样。
 */
function NotesCell({
  guest: g,
  hl,
  onSave,
  font,
  editing: textEditing,
}: {
  guest: ManifestGuest;
  /** 有字的黄底（后端 paper_colors.notes，照纸本）；没带 ⇒ 照旧 #fff200。 */
  hl?: string;
  /** 暂存（null = 恢复 Rezdy 原文）。 */
  onSave: (guest: ManifestGuest, notes: string | null) => void;
  font: CellFont;
  /** G197 字号编辑中（置顶 114 起一直是）：能编辑备注的格子照旧点开编辑，整列靠点表头选；不能编辑的点了是选中。 */
  editing: boolean;
}) {
  const viewOnly = useViewOnly();
  const { notes: stagedNotes } = useStage();
  const editable = !viewOnly && g.notes_edited !== undefined;
  const textEdit = font.edit("notes", g.order_number);
  // 151：手机上备注在格里换行，表格才放得进一屏。
  const fit = useContext(FitContext);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const staged = stagedNotes[g.id];
  // 页面上显示的：暂存了就显示暂存的（恢复原文显示 Rezdy 原文），否则库里的。
  const shown = staged
    ? staged.notes === null
      ? (g.rezdy_notes ?? "")
      : staged.notes
    : g.notes;
  const edited = staged ? staged.notes !== null : !!g.notes_edited;

  function done(next: string | null) {
    onSave(g, next);
    setEditing(false);
  }

  if (editing) {
    return (
      <td
        data-notes-editor
        className={cn(
          "border border-[#c8ced2] bg-white px-[5px] py-1 align-top",
          fit ? "min-w-[150px]" : "min-w-[240px]",
        )}
      >
        <textarea
          autoFocus
          aria-label="Special Requirements"
          value={value}
          maxLength={2000}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
          }}
          className="min-h-[46px] w-full resize-y rounded border border-[#888] px-1.5 py-[3px] font-[Arial,sans-serif] text-[13px] font-normal text-[#111]"
        />
        <div className="mt-1 flex items-center gap-1.5">
          {/* Done 是白色（不是提交键，同 Text size 框的 Done）：真正存在整页 Save。 */}
          <button
            type="button"
            data-notes-done
            onClick={() => done(value.trim())}
            className="cursor-pointer rounded-[5px] border border-[#888] bg-white px-[9px] py-0.5 text-[11px] font-bold text-[#333]"
          >
            Done
          </button>
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="cursor-pointer rounded-[5px] border border-[#888] bg-white px-[9px] py-0.5 text-[11px] font-bold text-[#333]"
          >
            Cancel
          </button>
          {g.notes_edited || staged ? (
            <button
              type="button"
              data-notes-reset
              onClick={() => done(null)}
              className="ml-auto cursor-pointer text-[11px] text-[#1d4ed8] underline"
            >
              Reset to Rezdy
            </button>
          ) : null}
        </div>
      </td>
    );
  }

  return (
    <td
      data-notes-cell
      data-notes-unsaved={staged ? "" : undefined}
      onClick={
        editable
          ? () => {
              setValue(shown);
              setEditing(true);
            }
          : textEditing
            ? textEdit.onClick
            : undefined
      }
      style={{
        ...font.style("notes", g.order_number),
        ...(shown && hl ? { background: hl } : null),
      }}
      className={cn(
        "border border-[#c8ced2] px-[7px] py-[3px] align-middle",
        textEdit.className,
        shown && !hl && "bg-[#fff200]",
        g.notes_check
          ? cn(
              "whitespace-pre-wrap text-[#d00000]",
              fit ? "[overflow-wrap:anywhere]" : "min-w-[220px]",
            )
          : fit
            ? "[overflow-wrap:anywhere] whitespace-normal"
            : "whitespace-nowrap",
        editable && "cursor-text",
        staged && UNSAVED_RING,
      )}
      title={
        g.notes_check
          ? // G333：不带餐却写了三明治也是红字，后端给原因（lunch_note）；没有 ⇒ 照旧「读不出」那句（同旧页 tour_manifest.html）。
            g.lunch_note ||
            "Sandwiches could not be read: this is the full Rezdy text. Check the booking."
          : editable
            ? "Click to edit"
            : undefined
      }
    >
      {shown}
      {edited ? (
        <span
          data-notes-edited
          className="ml-1.5 rounded-full bg-[#fed7aa] px-1.5 text-[10px] font-bold text-[#7c2d12]"
        >
          edited
        </span>
      ) : null}
      {staged ? (
        <span data-notes-staged className={cn(UNSAVED_TAG, "ml-1.5")}>
          not saved
        </span>
      ) : null}
      {/* G333 Q2 B（Annie 2026-11-27「其他同意推荐，动手」）：不带餐却写了三明治 ⇒ 红字下面一行小红字原因（后端 lunch_note），
          位置同下面 G364 橙字、在它上面；只在屏幕上（View only / 打印 / Excel 不出），悬停照旧。staff 改过这一格（不再红）就不出。 */}
      {!viewOnly && g.notes_check && g.lunch_note ? (
        <span
          data-no-lunch-why
          className={cn(
            "block text-[11.5px] leading-[1.25] font-semibold text-[#c00000]",
            fit ? "whitespace-normal" : "whitespace-nowrap",
          )}
        >
          {g.lunch_note}
        </span>
      ) : null}
      {/* G364 Q2 (a)：后端说客人选的不一样 ⇒ 一行橙字提醒去 Rezdy 查。只显示，不存、不印（View only = 纸上的样子，不出）。 */}
      {!viewOnly && g.guest_lunch_differs === true && g.guest_lunch ? (
        <span
          data-guest-lunch-differs
          className={cn(
            "block text-[11.5px] leading-[1.25] font-semibold text-[#c2410c]",
            fit ? "whitespace-normal" : "whitespace-nowrap",
          )}
        >
          {busManifestGuestLunchNote(g.guest_lunch)}
        </span>
      ) : null}
    </td>
  );
}

/**
 * Lunch 格（定 6 / 定 21）：一格里 B / T / V 三个固定位置，0 份留空，竖着对齐；没点餐 / 读不出写「-」（Q28）。
 * 餐份数和 Pax 对不上（`lunch_mismatch`）整格红字浅红底（定 9 / Q28），只在屏幕上，纸上不印红（Q17）。
 */
function LunchCell({
  guest: g,
  font,
}: {
  guest: ManifestGuest;
  font: CellFont;
}) {
  const e = font.edit("lunch", g.order_number);
  // 版式设置（置顶 92）：「Lunch doesn't match Pax」可以关、可以换色；没设 = 照旧浅红底红字。
  const look = useManifestLook();
  const mismatch = g.lunch_mismatch && look.lunchMismatch.on;
  const fill = look.columnFill.lunch;
  return (
    <td
      data-lunch-cell
      data-mismatch={mismatch || undefined}
      onClick={e.onClick}
      style={{
        ...(fill ? { background: fill } : null),
        ...font.style("lunch", g.order_number),
        ...(mismatch && look.lunchMismatch.color
          ? { background: look.lunchMismatch.color }
          : null),
      }}
      className={cn(
        TD,
        "border-x-2 border-x-[#444] text-center",
        mismatch &&
          (look.lunchMismatch.color
            ? "text-[#c00000]"
            : "bg-[#ffe1e1] text-[#c00000]"),
        e.className,
      )}
    >
      {g.lunch_slots ? (
        <span className="inline-grid grid-cols-[repeat(3,2.6em)] gap-x-0.5 text-left align-middle">
          {g.lunch_slots.map((x, i) => (
            <span key={i}>{x}</span>
          ))}
        </span>
      ) : (
        "-"
      )}
    </td>
  );
}

function SectionRows({
  data,
  section: s,
  newPage = false,
  columns,
  cols,
  lettered,
  assist,
  boarding,
  boardingClass,
  sectionPx,
  onBusChange,
  onNotesChange,
  attraction,
  font,
  editing,
}: {
  data: ManifestData;
  section: ManifestSection;
  /** Canyon order：这一节从新的一页开始，前面画「New page」虚线（只在屏幕上）。 */
  newPage?: boolean;
  columns: Column[];
  cols: number;
  lettered: boolean;
  /** 出不出 ASSIST 空格（手机竖屏不出）。 */
  assist: boolean;
  /** 出不出 ✓ 列（Lankun 不出）。 */
  boarding: boolean;
  /** Lankun：✓ 列只在屏幕上（print:hidden）。 */
  boardingClass: string;
  /** 节标题字号（Marcello 放大）。 */
  sectionPx: number;
  onBusChange: (guest: ManifestGuest, label: string) => void;
  onNotesChange: (guest: ManifestGuest, notes: string | null) => void;
  attraction: {
    tourManifestId: number;
    busKey: string;
    onError: (e: unknown) => void;
  } | null;
  font: CellFont;
  editing: boolean;
}) {
  const color = sectionColor(data, s);
  // 151：手机上节标题可以折行；黄框不许把表撑宽（auto-fit 网格的本来宽度约 770px）。
  const fit = useContext(FitContext);
  // 版式设置（置顶 92）：隔组标色可以关；整列上色是最底下一层（格子自己的颜色、Extra 整行盖过它）。
  // 12-18 去掉过酒店隔组底色，12-21 Annie「恢复以前的按照pick up time和酒店名字排列，然后颜色区分酒店」恢复（同后端打印 / Excel）。
  const look = useManifestLook();
  const marks =
    s.kind === "tour" && look.hotelGroup ? hotelMarks(s.guests) : [];
  /** 一格的 className / style / 点击（字号来自 G197，编辑时可点选）。 */
  const cell = (col: ManifestColumnKey, g: ManifestGuest, className = TD) => {
    const e = font.edit(col, g.order_number);
    const fill =
      g.extra && data.extra_row_color && data.extra_row_color !== "transparent"
        ? undefined
        : look.columnFill[col];
    return {
      className: cn(className, e.className),
      style: {
        ...(fill ? { background: fill } : null),
        ...font.style(col, g.order_number),
      },
      onClick: e.onClick,
    };
  };
  return (
    <>
      {newPage ? (
        <tr data-new-page className="print:hidden">
          <td colSpan={cols} className="border-0 bg-white p-0">
            <div className="flex items-center gap-2.5 px-1.5 py-[9px] text-[11px] leading-none font-semibold tracking-[.08em] text-[#6b7280] uppercase before:flex-1 before:border-t-2 before:border-dashed before:border-[#9ca3af] before:content-[''] after:flex-1 after:border-t-2 after:border-dashed after:border-[#9ca3af] after:content-['']">
              New page
            </div>
          </td>
        </tr>
      ) : null}
      <tr>
        <td
          colSpan={cols}
          className={cn(fit ? WRAP_TD : TD, "text-center font-extrabold")}
          style={{
            background: color,
            fontSize: `${sectionPx}px`,
            ...(look.text.section_titles?.bold === false
              ? { fontWeight: 400 }
              : null),
          }}
        >
          <SectionHeading section={s} />
        </td>
      </tr>
      {s.guests.map((g, i) => (
        <tr
          key={g.id}
          data-guest={g.order_number}
          // Extra 客人（Heli 这类 combo 产品）整行标色（后端 bus-manifest-extras ad8b7ab，同旧 tour_manifest.html / 打印页）。
          style={
            g.extra && data.extra_row_color
              ? { background: data.extra_row_color }
              : undefined
          }
        >
          {columns.map(({ key }) => {
            switch (key) {
              case "order_number":
                // 纸本：单号同正文一样的大号粗体（G198 Q1），不再用等宽小字。
                return (
                  <td key={key} {...cell("order_number", g)}>
                    {g.order_number}
                    {/* G65 主 Manifest 里找不到的单不再另提醒「check Rezdy」（Annie 2026-10-30「4 全按推荐 动手」；订单流固定：状态查 Order List）。 */}
                  </td>
                );
              case "pickup_time":
                // 去掉 AM / PM（定 3）：只改显示，排序照原值。
                return (
                  <td key={key} {...cell("pickup_time", g)}>
                    {g.pickup_time_short ?? g.pickup_time}
                  </td>
                );
              case "pickup_location": {
                // 酒店简称（定 7）；隔组标色照旧按订单原文比。名字长的在格里换行（定 8）。
                const c = cell("pickup_location", g, WRAP_TD);
                return (
                  <td
                    key={key}
                    {...c}
                    data-hotel-mark={marks[i] || undefined}
                    title={
                      g.hotel_short && g.hotel_short !== g.pickup_location
                        ? g.pickup_location
                        : undefined
                    }
                    style={
                      marks[i]
                        ? {
                            ...c.style,
                            background: look.hotelGroupColor ?? color,
                          }
                        : c.style
                    }
                  >
                    {g.hotel_short ?? g.pickup_location}
                  </td>
                );
              }
              case "last_name":
              case "first_name":
                return (
                  <td key={key} {...cell(key, g, WRAP_TD)}>
                    {g[key]}
                  </td>
                );
              case "phone":
                return (
                  <td key={key} {...cell("phone", g)}>
                    {g.phone}
                  </td>
                );
              case "pax":
                return (
                  <td key={key} {...cell("pax", g, cn(TD, "text-center"))}>
                    {g.pax}
                  </td>
                );
              case "ticket":
                return (
                  <td
                    key={key}
                    {...cell(
                      "ticket",
                      g,
                      cn(
                        WRAP_TD,
                        // 旧后端没带 ticket_color ⇒ 照旧带「+」亮黄。
                        g.ticket_color === undefined &&
                          g.ticket_hl &&
                          "bg-[#fff200]",
                      ),
                    )}
                    // 票型格照纸本取色（后端 ticket_color，bus-footer-style ③）；null = 不涂。
                    style={
                      g.ticket_color
                        ? { background: g.ticket_color }
                        : undefined
                    }
                  >
                    {g.ticket}
                    {s.kind !== "tour" &&
                    !g.ticket.toUpperCase().includes(SHUTTLE_WORD[s.kind]) ? (
                      <b className="font-extrabold text-[#d00000]">
                        {" "}
                        {SHUTTLE_WORD[s.kind]}
                      </b>
                    ) : null}
                  </td>
                );
              case "lunch":
                return <LunchCell key={key} guest={g} font={font} />;
              case "notes":
                return (
                  <NotesCell
                    key={key}
                    guest={g}
                    hl={data.paper_colors?.notes}
                    onSave={onNotesChange}
                    font={font}
                    editing={editing}
                  />
                );
              default:
                return null;
            }
          })}
          {/* ASSIST（纸本只有 Antelope 有，后端 assist_column）：空格子，给手写打勾。 */}
          {assist ? (
            <td data-assist-cell className={cn(TD, "min-w-[54px]")} />
          ) : null}
          {lettered ? (
            <td className={TD}>
              <BusSelect
                guest={g}
                labels={data.bus_labels}
                onChange={onBusChange}
              />
            </td>
          ) : null}
          {boarding ? (
            <td
              className={cn(TD, boardingClass)}
              // No show 改方向（Annie 2026-11-17「动手」，N5 A）：后端给最终值（staff 在 Morning Tracking 改过就是 staff 的）；
              // 鼠标移上去：staff 改过两行（staff 的 + 导游原来的），没改过一行。导游手机页照旧只看他自己标的。
              title={boardingHover(g) || undefined}
              data-boarding={g.boarding ?? ""}
            >
              {g.boarding === "boarded" ? (
                <span className="rounded-full bg-[#e6f4ec] px-[7px] py-px text-[11px] font-bold whitespace-nowrap text-[#1e6b43]">
                  ✓
                </span>
              ) : g.boarding === "no_show" ? (
                <span className="rounded-full bg-[#fdeceb] px-[7px] py-px text-[11px] font-bold whitespace-nowrap text-[#b3261e]">
                  No show
                </span>
              ) : null}
              {boardingStaffChanged(g) ? (
                <span
                  data-boarding-edited
                  className="mt-0.5 block text-[10px] whitespace-nowrap text-[#8a6d00] print:hidden"
                >
                  Edited by {g.boarding_mark?.by || "staff"}
                </span>
              ) : null}
            </td>
          ) : null}
        </tr>
      ))}
      {/* G198：开了 Cfm # 格的组（tour.confirm_box = false）整团不画黄框，号和时间在节标题里（Annie「把下面的cfm的小表去掉」）；其他团照旧。 */}
      {attraction &&
      s.kind === "tour" &&
      s.attraction &&
      data.tour.confirm_box !== false ? (
        <tr>
          <td colSpan={cols} className="border-0 px-0 py-0.5">
            <div className={fit ? "w-0 min-w-full" : undefined}>
              <AttractionBox
                section={s}
                color={color}
                boxColor={data.paper_colors?.confirm_box}
                tourManifestId={attraction.tourManifestId}
                busKey={attraction.busKey}
                onError={attraction.onError}
              />
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function BusSelect({
  guest,
  labels,
  onChange,
}: {
  guest: ManifestGuest;
  labels: string[];
  onChange: (guest: ManifestGuest, label: string) => void;
}) {
  const viewOnly = useViewOnly();
  const { movedFrom } = useStage();
  const value = guest.bus_label ?? "";
  const unset = !value || !labels.includes(value);
  const moved = movedFrom.has(guest.id);
  if (viewOnly)
    return (
      <span data-bus-text className="text-[12px] text-[#111]">
        {value || "—"}
      </span>
    );
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <SelectMenu
        aria-label={`Bus for ${guest.name}`}
        value={String(value)}
        options={[
          { value: "", label: "—" },
          ...(value && !labels.includes(value)
            ? [{ value: String(value), label: String(value) }]
            : []),
          ...labels.map((l) => ({ value: String(l), label: String(l) })),
        ]}
        // 换车先放在页面上（客人马上挪到新车），整页 Save 才存（Q4）。
        onChange={(next) => onChange(guest, next)}
        className={cn(
          // .mf-card select.bus（.unset 橙框）
          "h-[26px] rounded-md px-1 font-[inherit] text-[12px] text-[#111]",
          moved
            ? cn("border border-[#f59e0b] bg-[#fffbeb]", UNSAVED_RING)
            : unset
              ? "border border-[#e0a63a] bg-[#fffaf0]"
              : "border-[0.5px] border-black/25 bg-paper",
        )}
      />
      {moved ? (
        <span data-moved-from className={UNSAVED_TAG}>
          from {movedFrom.get(guest.id) || "no bus"} · not saved
        </span>
      ) : null}
    </span>
  );
}

const ATTR_FIELDS = [
  ["checkin_time", "Check-in Time"],
  ["pax_text", "# of Pax"],
  ["tour_time", "Tour Time"],
  ["confirmation_no", "Confirmation"],
] as const;

/** 黄框（Q5 并进整页 Save）：改了先放在页面上，标琥珀色；整页 Save 才存。 */
function AttractionBox({
  section,
  color,
  boxColor,
  busKey,
}: {
  section: ManifestSection;
  color: string;
  /** 节没有自己的颜色时的黄（后端 paper_colors.confirm_box，照纸本）；没带 ⇒ 照旧 #fff27a。 */
  boxColor?: string;
  tourManifestId: number;
  busKey: string;
  onError: (e: unknown) => void;
}) {
  const viewOnly = useViewOnly();
  const { attractions, stageAttraction } = useStage();
  const initial = section.attraction!;
  const staged = attractions[attrKey(busKey, section.key)];
  const values: AttrValues = staged?.values ?? {
    checkin_time: initial.checkin_time,
    pax_text: initial.pax_text,
    tour_time: initial.tour_time,
    confirmation_no: initial.confirmation_no,
  };

  return (
    <div
      role="group"
      aria-label={`${section.title} Confirmation Information`}
      data-attr-unsaved={staged ? true : undefined}
      // .mf-attr：旧页只在节有自己的颜色时才换底色，否则是黄色 #fff27a。
      className={cn(
        "my-0.5 grid max-w-[820px] grid-cols-[repeat(auto-fit,minmax(140px,1fr))] items-end gap-x-3 gap-y-1.5 rounded border border-[#c9b200] bg-[#fff27a] px-2.5 py-1.5",
        staged && UNSAVED_RING,
      )}
      style={
        section.color
          ? { background: color }
          : boxColor
            ? { background: boxColor }
            : undefined
      }
    >
      <div className="col-span-full text-[11px] font-extrabold">
        {section.title} Confirmation Information
        {staged ? (
          <span className={cn(UNSAVED_TAG, "ml-2")}>not saved</span>
        ) : null}
      </div>
      {ATTR_FIELDS.map(([k, label]) => (
        <label
          key={k}
          className="flex flex-col gap-0.5 text-[10.5px] font-bold"
        >
          {label}
          <input
            value={values[k]}
            readOnly={viewOnly}
            maxLength={ATTR_LEN[k]}
            onChange={(e) =>
              stageAttraction(busKey, section, {
                ...values,
                [k]: e.target.value,
              })
            }
            className="h-7 rounded-[5px] border-[0.5px] border-black/30 bg-paper px-2 font-[inherit] text-[13px] font-normal text-[#111]"
          />
        </label>
      ))}
    </div>
  );
}

function Footer({
  cells,
  headColor,
  sandwich = null,
  big = false,
}: {
  cells: ManifestFooterCell[];
  /** 格头的灰（后端 paper_colors.foot_head，照纸本）；没带 ⇒ 照旧 #c9d3dc。自定的格子照旧淡紫。 */
  headColor?: string;
  /** Lankun：合计一排最后加 TOTAL SANDWICH（定 18，读不出的按 Turkey 算，后端算好，读 block.restaurant.totals；没带 ⇒ 不出这格）。 */
  sandwich?: ManifestRestaurant["totals"] | null;
  /** Marcello：合计一排的数字一起放大（Q24）。 */
  big?: boolean;
}) {
  const look = useManifestLook();
  if (!cells.length) return null;
  return (
    // .mf-foot：一排连在一起的格子
    <div className="mt-2.5 flex overflow-x-auto border border-[#9aa]">
      {cells.map((c) => (
        <div
          key={c.key ?? c.label}
          data-footer-key={c.key}
          className="flex min-w-[92px] flex-[1_1_0] flex-col items-center border-r border-[#9aa] last:border-r-0"
        >
          <span
            className={cn(
              "flex h-8 w-full items-center justify-center px-[3px] py-0.5 text-center text-[11px] leading-[1.2] font-extrabold text-[#222] uppercase",
              c.custom
                ? !look.footCustom && "bg-[#ddd0f0]"
                : !headColor && "bg-[#c9d3dc]",
            )}
            style={
              c.custom
                ? look.footCustom
                  ? { background: look.footCustom }
                  : undefined
                : headColor
                  ? { background: headColor }
                  : undefined
            }
          >
            {/* 名字照后端给的画（后端按团的版式写死，照纸本；Annie「全部按照我上传的纸本颜色来，不要改」）。 */}
            {c.label}
          </span>
          <span
            className={cn(
              "py-[3px] font-extrabold",
              big ? "text-[27px]" : "text-[22px]",
            )}
          >
            {c.value ?? "—"}
          </span>
        </div>
      ))}
      {sandwich ? (
        <div
          data-total-sandwich
          className="flex min-w-[150px] flex-[2.2_1_0] flex-col items-center border-l-2 border-[#444]"
        >
          <span
            className={cn(
              "flex h-8 w-full items-center justify-center px-[3px] py-0.5 text-center text-[11px] leading-[1.2] font-extrabold text-[#222] uppercase",
              !look.sandwichHead && "bg-[#fff200]",
            )}
            style={
              look.sandwichHead ? { background: look.sandwichHead } : undefined
            }
          >
            TOTAL SANDWICH
          </span>
          <span className="py-[3px] text-[17px] font-extrabold whitespace-nowrap">
            <b className="mr-1.5 text-[22px]">{sandwich.total}</b>={" "}
            {sandwich.beef} B &nbsp;{sandwich.turkey} T &nbsp;{sandwich.veggie}{" "}
            V
          </span>
        </div>
      ) : null}
    </div>
  );
}

/**
 * G198：每台车 Bus Manifest 后面的 Bee's 午餐表，照打印模板（后端 tour_manifest_print.html 的 .lpage）：
 * 日期黄条在上、下面一行「NPE Lunch Box - 店名」（Annie「日期在上，餐厅信息在下」，不挪位置）；
 * 列头写各口味总数；没写口味默认 Turkey 整行标黄；读不准的 Notes 红字原文；
 * 底部黄字提示、Bus # / Tour Guide / Driver 一行（Annie「把下面小表的3行信息改成一行」）、亮黄两行页脚。
 * 字号同 Bus Manifest 默认（G198 Q13 A），不跟 A− / A+。节标题 = 节名 + Tour time + 人数（Q14）。只看，不能改。
 */
function LunchSheet({
  lunch,
  paper,
  dateLabel,
  block,
  tourSections,
  countedAt,
  footer = null,
}: {
  lunch: ManifestLunch;
  /** 纸本颜色（后端 paper_colors）；没带 ⇒ 照旧写死的颜色。 */
  paper?: ManifestPaperColors;
  dateLabel: string;
  /** 这一张是哪台车的；没有 = 还没分车的人那张（整团午餐单，Annie 2026-11-25「同意推荐。动手」）。 */
  block?: ManifestBlock;
  tourSections: ManifestSection[];
  /** 没分车那张：名单几点拉的（M8 「Counted at …」，只在屏幕上）。 */
  countedAt?: Date | null;
  /** 最底下一行（DOR Lunch 的 Submit lunch，只在屏幕上）。 */
  footer?: React.ReactNode;
}) {
  const look = useManifestLook();
  const LTD =
    "border border-[#c8ced2] px-1.5 leading-6 text-[16.5px] font-bold whitespace-nowrap";
  const N = cn(LTD, "w-[72px] text-center text-[17px]");
  const t = lunch.totals;
  const info: [string, string][] = block
    ? [
        ["Bus #", block.bus_number],
        ...((sameCrew(block.bus)
          ? [["Driver Guide", block.bus.driver]]
          : [
              ["Tour Guide", block.bus.guide || "—"],
              ["Driver", block.bus.driver || "—"],
            ]) as [string, string][]),
      ]
    : [
        ["Bus #", "Not on a bus yet"],
        ["Tour Guide", "—"],
        ["Driver", "—"],
      ];
  const phone = !block && lunch.phone ? lunch.phone : "";
  return (
    <section
      aria-label={
        block ? `Lunch ${block.bus_number}` : "Lunch not on a bus yet"
      }
      data-lunch={block ? "" : "not-on-bus"}
      className={cn(CARD, "max-w-[820px]")}
    >
      <div
        className={cn(
          "p-1.5 text-center text-[24px] font-extrabold",
          !paper?.lunch_bar && "bg-[#fff27a]",
        )}
        style={paper?.lunch_bar ? { background: paper.lunch_bar } : undefined}
      >
        {dateLabel}
      </div>
      <div className="mt-0.5 mb-1.5 text-center text-[12px] text-[#333]">
        {lunch.title ||
          `NPE Lunch Box${lunch.vendor ? ` - ${lunch.vendor}` : ""}`}
      </div>
      {!block && countedAt ? (
        <div
          data-lunch-counted
          className="-mt-1 mb-1.5 text-center text-[12px] text-[#555]"
        >
          Counted at{" "}
          {countedAt.toLocaleString("en-US", {
            timeZone: "America/Los_Angeles",
            hour: "numeric",
            minute: "2-digit",
            weekday: "short",
            month: "short",
            day: "numeric",
          })}
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[600px] border-collapse">
          <thead>
            <tr>
              <th className={cn(TH, "text-center whitespace-normal")}>
                Lead Guest Name
              </th>
              <th className={cn(TH, "text-center whitespace-normal")}>
                Number of Passengers
              </th>
              {(
                [
                  [t.turkey, "Turkey"],
                  [t.veggie, "Veggie"],
                  [t.beef, "Roast Beef"],
                ] as const
              ).map(([n, label]) => (
                <th key={label} className={cn(TH, "text-center")}>
                  {n}
                  <br />
                  {label}
                </th>
              ))}
              <th className={cn(TH, "text-center")}>Notes</th>
            </tr>
          </thead>
          <tbody>
            {lunch.sections.map((s) => {
              // 后端的 title 已拼好（「LOWER 1P - 12 PAX」）：按节名开头找这一节的颜色，名字长的先配（VIP LOWER 不配到 LOWER）。
              // 后端照纸本给了午餐单节色就用它；旧后端没带 ⇒ 照节名找 Bus Manifest 的节色。
              const color =
                s.color ||
                [...tourSections]
                  .sort((a, b) => b.title.length - a.title.length)
                  .find(
                    (x) =>
                      s.title === x.title || s.title.startsWith(`${x.title} `),
                  )?.color;
              return (
                <Fragment key={s.title}>
                  <tr>
                    <td
                      colSpan={6}
                      className={cn(
                        LTD,
                        "text-center text-[17px] font-extrabold",
                      )}
                      style={color ? { background: color } : undefined}
                    >
                      {s.title}
                    </td>
                  </tr>
                  {s.rows.map((r, i) => {
                    // G455（Annie 2026-12-17「可以」）：上车后标了 No show 的客人留在单上——名字划线、后面标 No show，
                    // 份数照原样显示；这一行后端已不算进 lunch.totals（合计只读 totals，前端不按行加）。
                    // 黄底（按默认给 Turkey）同后端打印 / Excel：No show 的行不标黄。旧后端没有 no_show ⇒ 当 false，页面不变。
                    const ns = !!r.no_show;
                    const yellow = r.defaulted && !ns;
                    return (
                      <tr
                        key={`${r.name}-${i}`}
                        data-lunch-row={r.name}
                        data-lunch-no-show-row={ns ? "" : undefined}
                        className={
                          yellow && !paper?.lunch_default_row
                            ? "bg-[#fff200]"
                            : undefined
                        }
                        style={
                          yellow && paper?.lunch_default_row
                            ? { background: paper.lunch_default_row }
                            : undefined
                        }
                      >
                        <td className={LTD}>
                          {ns ? (
                            <>
                              <span data-lunch-name className="line-through">
                                {r.name}
                              </span>
                              <span
                                data-lunch-no-show
                                className="ml-1.5 text-[13px] font-bold text-[#b3261e]"
                              >
                                No show
                              </span>
                            </>
                          ) : (
                            r.name
                          )}
                        </td>
                        <td className={N}>{r.pax}</td>
                        <td className={N}>{r.turkey}</td>
                        <td className={N}>{r.veggie}</td>
                        <td className={N}>{r.beef}</td>
                        <LunchNotes row={r} hl={paper?.lunch_notes} />
                      </tr>
                    );
                  })}
                </Fragment>
              );
            })}
            <tr
              className={cn(!look.lunchTotalRow && "bg-[#dfe5ea]")}
              style={
                look.lunchTotalRow
                  ? { background: look.lunchTotalRow }
                  : undefined
              }
            >
              <td className={LTD} />
              <td className={cn(N, "font-extrabold")}>{t.pax}</td>
              <td className={cn(N, "font-extrabold")}>{t.turkey}</td>
              <td className={cn(N, "font-extrabold")}>{t.veggie}</td>
              <td className={cn(N, "font-extrabold")}>{t.beef}</td>
              <td className="border border-[#c8ced2]" />
            </tr>
          </tbody>
        </table>
      </div>
      <p className="my-2 text-center text-[12px] font-bold">
        ALL GUESTS HIGHLIGHTED IN YELLOW WILL BE RECEIVING A TURKEY SANDWICH NO
        EXCEPTIONS.
      </p>
      <table data-lunch-info className="border-collapse">
        <tbody>
          <tr>
            {info.flatMap(([k, v]) => [
              <td
                key={k}
                className="border border-[#999] px-2.5 py-[3px] text-[15px]"
              >
                {k}
              </td>,
              <td
                key={`${k}-v`}
                className="border border-[#999] px-2.5 py-[3px] text-[15px]"
              >
                {v}
              </td>,
            ])}
          </tr>
        </tbody>
      </table>
      {lunch.note ? (
        <div
          data-lunch-note
          className={cn(
            "mt-2.5 px-1.5 py-1 text-center text-[14px] leading-[1.45] font-bold whitespace-pre-line",
            !paper?.lunch_bar && "bg-[#ffff00]",
          )}
          style={paper?.lunch_bar ? { background: paper.lunch_bar } : undefined}
        >
          {lunch.note}
        </div>
      ) : null}
      {phone ? (
        // M3 选 B（Annie 2026-11-25：staff 是打电话报数）：只给电话、点了拨号；只在屏幕上，不印。
        <p
          data-lunch-phone
          className="mt-2.5 border-t border-dashed border-[#bbb] pt-2 text-[14px]"
        >
          {lunch.restaurant ? `${lunch.restaurant} · ` : ""}Phone{" "}
          <a href={`tel:${phone}`} className="font-bold text-[#1d4ed8]">
            {prettyPhone(phone)}
          </a>
        </p>
      ) : null}
      {footer}
    </section>
  );
}

/**
 * 午餐单 NOTES（照纸本第 4 页「NO FETA」黄底，后端 rows[].notes / notes_check）：读不准 = Rezdy 原文红字；
 * 有忌口 / 要求 = 黄底照写；旧后端只有 check_text 时照旧红字。
 */
function LunchNotes({
  row: r,
  hl,
}: {
  row: ManifestLunch["sections"][number]["rows"][number];
  /** 黄底（后端 paper_colors.lunch_notes）；没带 ⇒ 照旧 #fff909。 */
  hl?: string;
}) {
  const red =
    r.notes !== undefined ? !!r.notes_check && !!r.notes : !!r.check_text;
  const text = r.notes !== undefined ? r.notes : (r.check_text ?? "");
  return (
    <td
      data-lunch-notes={text || undefined}
      className={cn(
        "border border-[#c8ced2] px-1.5",
        red
          ? "w-[240px] text-[11px] leading-[13px] font-bold whitespace-normal text-[#d00000]"
          : text &&
              cn(
                "text-[15px] font-bold whitespace-normal",
                !hl && "bg-[#fff909]",
              ),
      )}
      style={!red && text && hl ? { background: hl } : undefined}
    >
      {text}
    </td>
  );
}

/** 置顶 92 Q11 A 原文（Annie「同意全部推荐」）。 */
const LAYOUT_HOW_TO =
  "⚙ Colours, text & page: choose the colour of each box on the sheet, turn colouring on or off for each box, add or remove ticket colours and colour choices, set the everyday text size, and set the paper, Portrait or Landscape, and margins. Pick All tours, or pick a tour to give it its own colours. Changes show on the sheet right away; press Save to keep them. Reset puts one item back to the paper default, and Reset all to paper puts everything back. Saved settings are used on screen, when you print and in ⬇ Excel, for everyone and every day. The text size card above each bus changes one day's sheet on top of the everyday size.";

/** G275 H5 A 原文（Annie 11-26「CAAAA」，11-30「隐藏列动手」）；11-30 全部列可藏后删掉「… are always shown.」一句（b2 转）。 */
const COLUMNS_HOW_TO =
  "Hide columns: open Hide columns at the top, tick each column you do not want, then press Save. Ticked columns are left off this tour's Bus Manifest for everyone and every day — on screen, when printed and in Excel. The lunch sheet and lunch counts do not change.";

/**
 * 打印自动适配（Annie 12-01「要，今天一起做完」，前端表 F3–F7，preview T7CHqsFu8ehaWHUS1bNjah v4）：后端回了 auto_fit 才换这两句。
 * LAYOUT_HOW_TO 最后一句（整页字号在每天的起点上加减）换成 LAYOUT_AUTO_FIT_TAIL；另加 AUTO_FIT_HOW_TO 一条。
 */
const LAYOUT_TAIL =
  "The text size card above each bus changes one day's sheet on top of the everyday size.";
const LAYOUT_AUTO_FIT_TAIL =
  "Guest text on the printout and in Excel is sized for each bus automatically (see Auto fit).";
/**
 * Fit on one page（preview D69baw9raVNRiVkGmQC9E4 v2 ⑦ 原文）：有 Auto fit 就一直显示（f8 12-11：How to use 是说明，
 * 没有车要勾的日子 staff 也该能先读到）。一页放得下的车后端不回 fit_pt，分不出旧后端，所以不按 fit_pt 判断。
 */
const FIT_ONE_PAGE_HOW_TO =
  "Fit on one page: on the print page, a bus that runs a few rows onto a second page shows a tick box above it. Tick it to print that bus on one page with slightly smaller guest text (at most 2pt below Min). A bus that is too long for that says so: download the Excel and adjust it there. Nothing is saved; the box is unticked every time you open the print page.";
const AUTO_FIT_HOW_TO =
  "Auto fit: when you print or download, each bus gets the biggest guest text that fits on one page, between Min and Max in ⚙ Colours, text & page › Text (only a Super Admin can change them). The line next to Print shows the size and the number of pages; red means the guests do not fit on one page even at Min, so it prints on more pages. In the text size card, Page only changes Regular / Bold; Column and Row still make text bigger or smaller on top of the automatic size, and the page is fitted again. The screen is not changed.";

function HowToUse({
  layout,
  columns,
  autoFit = false,
}: {
  layout: boolean;
  columns: boolean;
  autoFit?: boolean;
}) {
  return (
    // .howto-d（旧页的蓝框，默认收起）
    <details className="group mt-6 mb-8 max-w-[760px] rounded-[10px] border border-[#b5d4f4] bg-[#e8f3fc] px-5 py-3 text-[12px] leading-[1.9] text-[#0c3a6b]">
      <summary className="cursor-pointer font-semibold text-[#185FA5] group-open:mb-1.5">
        📖 How to use — Tour manifest
      </summary>
      <ol className="list-decimal pl-[18px]">
        <li>
          This page shows one tour for one day, laid out like the paper
          manifest. Each bus on the Dispatch schedule gets its own block.
        </li>
        <li>{VIEW_ONLY_HOW_TO[0]}</li>
        <li>{VIEW_ONLY_HOW_TO[1]}</li>
        {/* 151 编辑页手机一屏（preview 3RS1yP6wErhpT9wJdXLuY5 How to use 第 1、2、4 句；第 3 句是 ③ A 的，③ 定 B 不加）。 */}
        <li>
          On a phone held upright, each bus shows Pick-up Time, Pick-up
          Location, Last Name, #, Special Requirements and ✓. Turn the phone
          sideways to see every column.
        </li>
        <li>
          Tap ⛶ Full screen to show only the guest list. Tap A or B to switch
          buses, and ✕ to go back. On an iPhone the browser bar stays at the
          top.
        </li>
        <li>
          Fitting the page to the phone does not change the text sizes, the
          printed or downloaded manifest, or the columns hidden for this tour.
        </li>
        {layout ? (
          <li data-how-to-layout>
            {autoFit
              ? LAYOUT_HOW_TO.replace(LAYOUT_TAIL, LAYOUT_AUTO_FIT_TAIL)
              : LAYOUT_HOW_TO}
          </li>
        ) : null}
        {autoFit ? <li data-how-to-auto-fit>{AUTO_FIT_HOW_TO}</li> : null}
        {autoFit ? (
          <li data-how-to-fit-one-page>{FIT_ONE_PAGE_HOW_TO}</li>
        ) : null}
        {columns ? <li>{COLUMNS_HOW_TO}</li> : null}
        <li>
          Changes to the Version, text size, a guest&rsquo;s bus, the yellow
          boxes and Special Requirements stay on the page, marked orange, until
          you click Save at the top. To change Special Requirements, click the
          cell, edit it and click Done; Reset to Rezdy brings back the Rezdy
          text. Saved turns green; anything that could not be saved stays orange
          with the reason in red. If you print, download or leave the page
          first, it asks whether to save.
        </li>
        <li>
          Farm out the second bus: click ⇄ Farm out on its colour bar, pick the
          company and click Farm out. It takes effect right away (not with Save
          at the top): the driver, vehicle and guide come off that bus and its
          guests move to Affiliate at the bottom. Then pick each order&rsquo;s
          hotel and send the farm out notice on Dispatch. To undo, use Back to
          our bus on Dispatch. Save your other changes on this page first; the
          button is greyed out until you do.
        </li>
        <li>
          If the tour has two or more buses, pick a bus for every guest in the
          Bus column; the guest moves to that bus right away (not saved until
          you click Save). Guests without a bus are marked orange and listed
          under Not on a bus yet.
        </li>
        <li>
          Fill in the yellow box under a section (Check-in time, # of Pax, Tour
          time, Confirmation), then click Save at the top. Only sections with
          something filled in print a yellow box.
        </li>
        <li>
          Red text under Special Requirements means the sandwiches could not be
          read, so the full Rezdy text is shown. Check the booking in Rezdy and
          tell the lunch place. Red text can also mean the guest wrote
          sandwiches but has no lunch (a tour without lunch, a shuttle, or a No
          Lunch ticket). The reason is under the red text. Those sandwiches are
          not counted and are not on the lunch sheet. Check the order.
        </li>
        <li>
          Version (next to Print all buses): General, Lankun, Marcello or West
          Rim. When you click Save it is saved for this tour, so everyone who
          opens it gets the same one, on screen, when printed and in Excel.
          Hotel names use the first Alias in Settings → Pickup Locations, and
          times have no AM / PM.
        </li>
        <li>
          Canyon order (Section order on some tours), next to Version: drag a
          canyon up or down to change the order, into another page to print it
          there, or onto the dashed box to start a new page. It only changes
          this Print or Download and is not saved: reload the page to go back to
          the default order (set in Settings → Products). A dashed New page line
          shows where the printout starts a new page. Shuttle sections stay at
          the end; the Driver and Guide pages always use the default order.
        </li>
        <li>
          Tours with a lunch place have a Lunch column (B = Beef, T = Turkey, V
          = Veggie). A red Lunch cell means the sandwiches don&rsquo;t add up to
          the pax, or could not be read (-). Orange &ldquo;Guest picked:
          …&rdquo; in Special Requirements means the guest picked a different
          lunch in the tour confirmation, so the lunch in Rezdy is probably
          wrong. Check it and fix Special Requirements in Rezdy. Before you
          print or download, the page lists these bookings; check them, or print
          / download anyway.
        </li>
        <li>
          Click Print on a bus (or Print all buses), then Print in the new tab.
          It prints on A4 landscape and goes onto more pages when needed. The
          lunch sheet prints after it for tours that have one. Guests not on a
          bus yet are not printed; the print tab says how many.
        </li>
        <li>Click Download for an Excel copy with the same columns.</li>
        {/* 12-21 节里恢复按接客时间 → 酒店排、酒店隔组标色（Annie「恢复以前的按照pick up time和酒店名字排列，然后颜色区分酒店」；后端排）。 */}
        <li data-how-to-names>
          In each section, guests are listed by pick-up time, then hotel. Every
          other hotel group is shaded in the Pick-up Location column.
        </li>
        {/* B8 Send to driver（Annie 12-18「用send to driver以后的」）。 */}
        <li data-how-to-driver-copy>
          When a bus is ready, click Send to driver next to its Print. The
          driver&rsquo;s Print version is the manifest as it was at that moment.
          If the bus changes afterwards, it says &ldquo;Changed after sending —
          send again&rdquo;; click Send to driver again. Save your changes
          first.
        </li>
        {/* DOR Lunch（preview v11 第 5 节）。 */}
        <li data-how-to-lunch-submit>
          After you give the lunch place the numbers, click Submit lunch under
          that bus&rsquo;s lunch sheet. If the totals change, click Submit
          update. Save your other changes first. The Daily operation report
          compares what you submitted with what the guide confirmed.
        </li>
        <li>
          Sections, colours and Extras come from Settings → Products (Bus
          Manifest setup). A guest on an Extra (for example Heli) has the whole
          row coloured, and each Extra has its own SEATS LEFT box at the bottom.
          Seats come from Settings → Vehicles.
        </li>
        <li>
          Back returns to the page you came from. The Dispatch button opens
          Dispatch on this manifest&rsquo;s day.
        </li>
        <li>
          The guest list comes from the main manifest and updates each time
          Dispatch is opened. To change it, change the order in Rezdy.
        </li>
        <li>
          Orders are never taken off the list by an update. An order cancelled
          in Rezdy, or moved to another day or tour, moves to Cancelled / moved
          at the bottom with 0 pax and the reason; it is not counted, printed or
          downloaded, and drivers and guides don&rsquo;t see it. If it comes
          back in Rezdy, it returns to its bus by itself.
        </li>
      </ol>
    </details>
  );
}

/**
 * 这个团排了午餐店（Lunch 列只有这种团才有）：看 tour.lunch_restaurant（不受藏列影响，3e）；
 * 旧后端没带这个键时，退回看 Lunch 列 / 午餐表。
 */
function hasLunchVendor(d: ManifestData): boolean {
  if (d.tour.lunch_restaurant !== undefined) return !!d.tour.lunch_restaurant;
  return !!d.tour.lunch_column || d.blocks.some((b) => !!b.lunch);
}

/**
 * G275 下拉里的列序（Annie 11-26 H3 A / H4 A，preview JGCb9SzskKzcFh9fWXr4pU）：照 General 的列序（11-30 起全部列都能勾，没有锁住的）。
 * 能勾的键和名字照后端 tour.bus_column_options；后端多给了这里没排的键，接在最后。
 */
const HIDE_ORDER: string[] = [
  "order_number",
  "pickup_time",
  "pickup_location",
  "last_name",
  "first_name",
  "phone",
  "pax",
  "ticket",
  "lunch",
  "notes",
  "assist",
  "boarding",
];

/**
 * G275「Hide columns ▾」（Annie 11-30「隐藏列动手」= 11-26「CAAAA」）：页头一个下拉，勾 = 藏，Lunch 并在里面。
 * 按团存，屏幕 / 打印 / Excel 一起不出（H1 C）；全部列都能藏（Annie 11-30「把全部列都设为可选隐藏项」，取代 H3 A 的锁 4 列）。
 * 先选后存：勾了先放在页面上（框变橙），按页头蓝色 Save 才存。只列这个团的版式有的列（没 ASSIST 的团不出 ASSIST、West Rim 没有 ✓）。
 * 手机上下拉不浮出来，在页头里往下展开占整行（不挡表、不左右晃）。没编辑权只看灰字。
 */
function ColumnsPicker({
  options,
  hidden,
  version,
  assistColumn,
  noLunchVendor,
  readOnly,
  unsaved,
  onChange,
}: {
  options: { key: string; label: string }[];
  hidden: string[];
  version: ManifestVersion;
  /** 这个团有没有 ASSIST 列（tour.assist_column）。 */
  assistColumn: boolean;
  noLunchVendor: boolean;
  readOnly: boolean;
  unsaved: boolean;
  onChange: (hidden: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    function onPointer(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const labelOf = new Map(options.map((o) => [o.key, o.label]));
  const applies = (key: string) =>
    (key !== "assist" || assistColumn) &&
    (key !== "boarding" || version !== "west");
  const items: { key: string; label: string }[] = [
    ...HIDE_ORDER.flatMap((key) => {
      const label = labelOf.get(key);
      return label !== undefined && applies(key) ? [{ key, label }] : [];
    }),
    ...options.filter((o) => !HIDE_ORDER.includes(o.key)),
  ];
  const summary =
    options
      .filter((o) => hidden.includes(o.key))
      .map((o) => o.label)
      .join(", ") || "None";
  if (readOnly)
    return (
      <span data-columns-text className="text-[11.5px] text-[#cbd5e1]">
        Hide columns: {summary}
      </span>
    );
  return (
    <span
      ref={wrapRef}
      data-columns-picker
      className="relative inline-block max-sm:basis-full"
    >
      <button
        type="button"
        data-columns-button
        data-phone-keep
        aria-expanded={open}
        aria-haspopup="true"
        title="Tick a column to leave it off this tour's Bus Manifest — on screen, when printed and in Excel, for everyone, every day. Press Save at the top to keep it."
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "inline-flex h-7 max-w-full cursor-pointer items-center gap-1 rounded-[8px] border bg-transparent px-2.5 text-[11.5px] text-[#cbd5e1] max-sm:w-full",
          unsaved ? "border-[#f59e0b]" : "border-white/[.18]",
        )}
      >
        Hide columns:
        <b data-columns-summary className="truncate font-semibold text-white">
          {summary}
        </b>
        <span aria-hidden>▾</span>
        {unsaved ? (
          <span
            data-columns-unsaved
            className="pl-1 text-[10.5px] font-bold text-[#fcd34d]"
          >
            Unsaved
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          data-columns-menu
          role="group"
          aria-label="Hide columns for this tour"
          className="absolute top-8 left-0 z-[60] w-[270px] rounded-[8px] border border-white/[.22] bg-[#0f1b2b] px-2.5 py-2 text-left shadow-[0_8px_24px_rgba(0,0,0,.45)] max-sm:static max-sm:mt-1.5 max-sm:w-auto"
        >
          <div className="mb-1 text-[11px] text-[#94a3b8]">
            Tick a column to leave it off this tour&rsquo;s Bus Manifest.
          </div>
          {items.map((it) => {
            const noVendor = it.key === "lunch" && noLunchVendor;
            return (
              <label
                key={it.key}
                className="flex cursor-pointer items-center gap-[7px] py-[3px] text-[12px] font-semibold text-white"
                title={
                  noVendor
                    ? "No lunch vendor for this tour, so there is no Lunch column."
                    : undefined
                }
              >
                <input
                  type="checkbox"
                  data-columns-option={it.key}
                  data-phone-keep
                  checked={hidden.includes(it.key)}
                  onChange={(e) =>
                    onChange(
                      e.target.checked
                        ? [...hidden, it.key]
                        : hidden.filter((k) => k !== it.key),
                    )
                  }
                  className="h-3.5 w-3.5"
                />
                {it.label}
                {noVendor ? (
                  <span
                    data-columns-no-vendor
                    className="text-[11px] font-normal text-[#94a3b8]"
                  >
                    (no lunch vendor)
                  </span>
                ) : null}
              </label>
            );
          })}
          <div className="mt-1.5 flex justify-end">
            <button
              type="button"
              data-columns-done
              data-phone-keep
              onClick={() => setOpen(false)}
              className="h-6 cursor-pointer rounded-[6px] border border-[#cbd5e1] bg-paper px-2.5 text-[11px] font-bold text-[#0f172a]"
            >
              Done
            </button>
          </div>
        </div>
      ) : null}
    </span>
  );
}
