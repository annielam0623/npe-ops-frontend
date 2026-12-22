"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SchedulePendingChange } from "@/types";
import { TimeEditPopup } from "@/components/schedule/time-edit-popup";
import { pushRecentShift, readRecentShifts, type RecentShift } from "@/lib/schedule-recent";
import { hoursOfSettings, sameEveryDay } from "@/lib/schedule-work-hours";

import {
  AddLeaveDialog,
  FillGapDialog,
  type LeaveDialogData,
  LeaveRequestDialog,
  LeaveTypesDialog,
} from "@/components/hr/schedule-leave";
import { BTN_BLUE, BTN_PLAIN, LeaveDialogShell } from "@/components/hr/schedule-leave/ui";
import { ShiftChangeRequestDialog } from "@/components/hr/schedule-requests";
import { HR_BTN_CLASS, HR_CARD_CLASS } from "@/components/hr/legacy-ui";
import { AddEmployeeDialog } from "@/components/schedule/add-employee-dialog";
import { AutoFillDialog, type AutoFillWeekSave } from "@/components/schedule/auto-fill-dialog";
import { DayRuleDialog, dayRuleTarget } from "@/components/schedule/day-rule-dialog";
import { EmployeesDialog } from "@/components/schedule/employees-dialog";
import { type PublishNotice, publishNotice } from "@/components/schedule/publish-notice";
import { RulesView } from "@/components/schedule/rules-view";
import { GapAckDialog } from "@/components/schedule/gap-ack-dialog";
import { allowRulePhrase, gapAllowTag, isGapAllowed } from "@/components/schedule/rules";
import { CompanyHolidaysPanel } from "@/components/schedule/company-holidays-panel";
import {
  compKindForSection,
  fetchHolidaySettings,
  type HolidaySettings,
  sectionCanUseHolidays,
} from "@/lib/holiday-comp-api";
import { SendChangesDialog, sentTime } from "@/components/schedule/send-changes-dialog";
import { ScheduleSettingsDialog } from "@/components/schedule/settings-dialog";
import { SharePeriodDialog } from "@/components/schedule/share-period-dialog";
import type { ActionResult } from "@/components/ui/action-result";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Modal } from "@/components/ui/modal";
import { CountBubble } from "@/components/ui/count-bubble";
import { PhoneOneLine } from "@/components/ui/phone";
import { TakeOverDialog } from "@/components/ui/take-over-dialog";
import { describeError, errorCode, isStatus } from "@/lib/api-errors";
import {
  fetchScheduleLockStatus,
  LOCK_TAKEN_OVER,
  takeOverScheduleLock,
  type EditLockHolder,
} from "@/lib/edit-lock-takeover";
import { gapDayLabel, gapRange } from "@/lib/schedule-gaps";
import { leaveNotPast, notPastGaps, notPastViolations, requestsNotPast } from "@/lib/schedule-past";
import { fetchCurrentUser } from "@/lib/auth-api";
import { fetchLeaveQueue } from "@/lib/leave-api";
import { isYmd, laMinuteOfDay, laToday, weekStartYmd } from "@/lib/la-date";
import { usePageVisibility } from "@/lib/page-visibility";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import {
  addScheduleEmployee,
  bulkReplaceScheduleWeek,
  fetchScheduleEmployees,
  fetchScheduleSettings,
  fetchScheduleWeek,
  publishScheduleWeek,
  saveScheduleEmployeeOrder,
  updateScheduleEmployee,
} from "@/lib/schedule-api";
import type { ConfirmRequest } from "@/lib/schedule-confirm-api";
import { clockRange, dayLabel } from "@/lib/schedule-leave";
import {
  FALLBACK_LEAVE_CATEGORIES,
  fetchLeaveCategories,
  type LeaveCategory,
  leaveErrorOf,
  leaveErrorText,
  type OverviewLeaveRequest,
} from "@/lib/schedule-leave-api";
import { fetchScheduleRange, saveScheduleRange } from "@/lib/schedule-overview-api";
import { fetchScheduleRules, saveScheduleRules } from "@/lib/schedule-rules-api";
import { ALL_SECTIONS, futureShiftsErrorOf, RESERVATION_SECTION } from "@/lib/schedule-sections-api";
import { useScheduleSection, type ScheduleSectionState } from "@/lib/use-schedule-section";
import { exceptionsOn, type Rule } from "@/lib/schedule-engine";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { useIsPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import type {
  ScheduleEmployee,
  ScheduleGap,
  ScheduleSettings,
  ScheduleSlot,
  ScheduleTimeOff,
  ScheduleViolation,
  ScheduleWeek,
} from "@/types";
import { ApiError } from "@/types";
import type { RangeOp, ScheduleRange } from "@/types/schedule-overview";

import { AlertBars } from "./alert-bars";
import { LeaveRequestsBlock } from "./leave-requests-block";
import { DayTimelineCard } from "./day-timeline-card";
import { GapSummary } from "./gap-summary";
import { countsForCoverage, liveGaps, type LiveGaps } from "./live-gaps";
import { weekChecks } from "./week-checks";
import { ResponsesCards } from "./responses-cards";
import {
  confirmWednesday,
  isEmptyDraft,
  laStamp,
  longWed,
  planRoll,
  ROLL_HISTORY,
  ROLL_WEEKS,
  rollLabel,
  shortDay,
  weekRange,
} from "./auto-roll";
import {
  addSlot,
  bulkWeeksOf,
  clearWeek,
  deleteOff,
  deleteSlot,
  type Draft,
  type DraftOff,
  draftFrom,
  diffDraft,
  editSlot,
  type Key,
  moveSlot,
  setOff,
  weeksOfSlotChange,
} from "./draft";
import { HOW_TO_USE, HOW_TO_USE_APPROVER, HOW_TO_USE_HOLIDAYS, HOW_TO_USE_ROLL, HOW_TO_USE_TAKE_OVER, howToSections } from "./how-to";
import { ShiftDialog } from "./shift-dialog";
import { useRangeLocks } from "./use-range-locks";
import { addDaysYmd, md, WeekBlock } from "./week-block";

/*
 * G382 Settings › Human Resource › Schedule 总览（preview v3 https://claude.ai/artifact/B2WxdSVvzdQATs53tkzp7B ，
 * Annie 2026-11-26「preview v3 我同意了，动手」）。后端合同 task/g382-hr-schedule @ 77404fa0 interface.md 2.1 / 2.2。
 * - 连续几周（默认 4 = 上一周 + 本周 + 后两周，Q5 A），一周一块竖着排（N2）。
 * - 先选后存：拖班、加删班、录假、Fill gap 都只改页面草稿，页底一个 Save 管所有周（range/changes 一个事务）；离开 / 换周拦下问。
 * - 新违规拦下不能存（Q4 A）：「Can’t save: rule problems」只有 Back to edit；不拦的提醒灰字列在下面。
 * - can_edit=false（只能批假的人，N3 A）：整个总览照看，没有任何编辑键，只能点 Leave requests。
 * - 工具条照旧挂 Staff Schedule 搬过来的老功能（Auto-fill / Rules / Leave types / Employees / ⚙ Settings / Share with staff），
 *   接口和行为不变（fe 11-26 定「全挂」）。
 */

const WEEK_CHOICES = [2, 4, 6, 8] as const;
const BTN_SM = "inline-flex h-[26px] items-center px-2! py-0! text-[12px]!";
const BTN_XS = "inline-flex h-[24px] items-center px-2! py-0! text-[11.5px]!";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const mdy = (ymd: string) => `${MON[Number(ymd.slice(5, 7)) - 1]} ${Number(ymd.slice(8, 10))}`;

type Load =
  | { kind: "loading" }
  | { kind: "forbidden"; detail: string }
  | { kind: "error"; detail: string }
  | { kind: "ready"; range: ScheduleRange };

type Dialog =
  | { kind: "shift"; key?: Key; employeeId: number | null; date: string }
  | { kind: "leave"; employeeId: number; date: string; existing?: DraftOff }
  | { kind: "fill"; gap: ScheduleGap }
  | { kind: "leave-request"; request: OverviewLeaveRequest }
  | { kind: "change-request"; request: ConfirmRequest }
  | { kind: "rule-box"; blocking: ScheduleViolation[]; other: ScheduleViolation[] }
  | { kind: "ask-save"; then: () => void }
  | { kind: "publish"; week: string; allowGaps: boolean }
  | { kind: "clear-week"; week: string }
  | { kind: "send"; week: string }
  | { kind: "auto-fill" }
  | { kind: "rules" }
  | { kind: "leave-types" }
  | { kind: "employees" }
  | { kind: "add-employee" }
  | { kind: "day-rule"; date: string }
  | { kind: "settings" }
  | { kind: "share" }
  | null;

type RollLine = { tone: "ok" | "warn" | "bad"; text: string };

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: number }
  | { kind: "error"; text: string; stale?: boolean };

/** 10 分钟没存只出提醒、不自动存（同旧 /schedule，B9 Q4）。检查脚本可以设 window.__scheduleIdleRemindS 改短。 */
const IDLE_REMIND_S = 10 * 60;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** 「3 changes (1 shift added · 1 shift moved · 1 time changed)」：照旧 /schedule 的 summaryOf（week-draft.ts），按 op 种类数。 */
function unsavedSummary(ops: readonly RangeOp[]): string {
  const c = { create: 0, assign: 0, time: 0, note: 0, delete: 0, time_off_set: 0, time_off_delete: 0 };
  for (const o of ops) c[o.op]++;
  const parts = [
    c.create ? plural(c.create, "shift added", "shifts added") : "",
    c.assign ? plural(c.assign, "shift moved", "shifts moved") : "",
    c.time ? plural(c.time, "time changed", "times changed") : "",
    c.note ? plural(c.note, "note changed", "notes changed") : "",
    c.delete ? plural(c.delete, "shift removed", "shifts removed") : "",
    c.time_off_set ? plural(c.time_off_set, "time off set", "time off set") : "",
    c.time_off_delete ? plural(c.time_off_delete, "time off removed", "time off removed") : "",
  ].filter(Boolean);
  return `${plural(ops.length, "change", "changes")} (${parts.join(" · ")})`;
}

/**
 * 对照表 20：在用的人按 `order`（id 新顺序）重新排，停用的人留在原来的位置（range 的员工按 sort_order 排，含停用的）。
 * order 里没有的在用的人（别人刚加的）排在最后。
 */
/**
 * G435 尾巴（后端 490c2910）：停用的人——名单停用（is_active false），或 Team 账号停用但名单还开着（range 班上的 employee_inactive，
 * 来源同 /week 的 _inactive_employee_ids）。同周视图 schedule-view.tsx inactiveIds：只看库里的班（暂存里改派给别人的那张还带着原来的标记）。
 */
export function inactiveIdsOf(rg: { employees: readonly { id: number; is_active: boolean }[]; slots: readonly ScheduleSlot[] }): Set<number> {
  const ids = new Set(rg.employees.filter((e) => !e.is_active).map((e) => e.id));
  for (const s of rg.slots) if (s.employee_id != null && s.employee_inactive === true) ids.add(s.employee_id);
  return ids;
}

export function placeOrder<T extends { id: number; is_active: boolean }>(list: readonly T[], order: readonly number[]): T[] {
  const byId = new Map(list.map((e) => [e.id, e]));
  const active = [
    ...order.map((id) => byId.get(id)).filter((e): e is T => !!e && e.is_active),
    ...list.filter((e) => e.is_active && !order.includes(e.id)),
  ];
  let i = 0;
  return list.map((e) => (e.is_active ? active[i++] : e));
}

const toSlot = (s: Draft["slots"][number]): ScheduleSlot => ({
  id: typeof s.key === "number" ? s.key : -Number(String(s.key).slice(1)) || -1,
  date: s.date,
  shift_type: s.shift_type,
  start_time: s.start_time,
  end_time: s.end_time,
  employee_id: s.employee_id,
  note: s.note,
  updated_by: null,
  updated_at: null,
});
const toOff = (t: DraftOff): ScheduleTimeOff => ({
  id: typeof t.key === "number" ? t.key : -1,
  employee_id: t.employee_id,
  date: t.date,
  kind: t.kind,
  kind_label: t.kind_label ?? null,
  start_time: t.start_time,
  end_time: t.end_time,
  note: t.note,
});

function isBlocking(v: ScheduleViolation): boolean {
  return (v as ScheduleViolation & { blocking?: boolean }).blocking !== false;
}

/**
 * G411（Annie 2026-12-04「G411 确认，动手」，Q1 A；样稿 https://claude.ai/artifact/C7geTZhFNN3WRnE7rW4xaX ①）：
 * 外层管日期范围、顶上的组切换和切换键上的「· N waiting」；内层（OverviewSection）按组 key 重新挂载，
 * 每组各自的草稿、锁、Publish、自动补空周，跟今天的页面一样。旧后端没有组 ⇒ 不出切换、不带 section。
 */
export function ScheduleOverview() {
  const today = laToday();
  const thisWeek = weekStartYmd(today);
  // Annie 2026-12-03「在staff schedule里，最上面一张卡显示的应该是本周的若不是过去的」：打开就从本周开始（第 1–4 周），
  // 不再从上周开始（fc4b6f9b 的默认值）；看上周点 ‹。Today 键同样回到本周。换组时日期不变。
  // G411 (a)：从 /schedule?section=别组&week=… 跳来的（或通知链接）⇒ 从网址那一周开始；没有 / 不合法照旧本周。
  const [from, setFrom] = useState(() => {
    const w = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("week");
    return isYmd(w) ? weekStartYmd(w) : thisWeek;
  });
  const [count, setCount] = useState<number>(4);
  const [meName, setMeName] = useState<string | null>(null);
  const [all, setAll] = useState<ScheduleRange | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    fetchCurrentUser(ac.signal)
      .then((me) => setMeName(me.display_name?.trim().toLowerCase() || null))
      .catch(() => {});
    return () => ac.abort();
  }, []);
  // 本人所在组（第一次打开、网址和这台电脑都没选过时用）：按名字对，同内层的 meEmployee。
  const own = meName ? all?.employees.find((e) => e.is_active && e.name.trim().toLowerCase() === meName)?.section : undefined;
  const sect = useScheduleSection(own);
  const multi = (sect.sections?.length ?? 0) > 1;
  // 所有组一次读（section=all），只用来数每组等人处理的请假 / 换班请求、找本人所在组；读不到就不标。
  useEffect(() => {
    if (!multi) return;
    const ac = new AbortController();
    fetchScheduleRange(from, count, ac.signal, ALL_SECTIONS)
      .then((r) => !ac.signal.aborted && setAll(r))
      .catch(() => {});
    return () => ac.abort();
  }, [multi, from, count, tick]);
  // 待批请假大块（2026-12-20 leave-prominent L1 A）：GET leave-requests?status=pending（所有组合计，同 pending_count）。
  // 放外层：换组时不重读、不闪；处理完（内层 onChanged ⇒ tick）重读。读不到 = null，内层退回用 range 里这一组的。
  const [leaveQueue, setLeaveQueue] = useState<{ count: number; requests: OverviewLeaveRequest[] } | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    fetchLeaveQueue("pending", ac.signal)
      .then((q) => {
        if (ac.signal.aborted) return;
        // 形状同 range 的 leave_requests（后端同一个 queue()，_out + shifts / would_gap / comp_balance）。
        const requests = q.requests.filter((x) => x.status === "pending") as unknown as OverviewLeaveRequest[];
        setLeaveQueue({ count: q.pending_count, requests });
      })
      .catch(() => !ac.signal.aborted && setLeaveQueue(null));
    return () => ac.abort();
  }, [tick]);
  /** 大块里点了别的组的请求：先换组，新组读好 range 再打开批复框。 */
  const [openLeave, setOpenLeave] = useState<OverviewLeaveRequest | null>(null);
  const waiting = useMemo(() => {
    const out = new Map<string, number>();
    if (!all) return out;
    const secOf = new Map(all.employees.map((e) => [e.id, e.section ?? RESERVATION_SECTION]));
    const add = (k: string | undefined) => k && out.set(k, (out.get(k) ?? 0) + 1);
    for (const x of leaveNotPast(all.leave_requests, today))
      if (x.status === "pending") add(x.section ?? (x.employee_id != null ? secOf.get(x.employee_id) : undefined));
    for (const c of all.change_requests)
      for (const x of requestsNotPast(c.requests ?? [], today))
        if (x.status === "pending" || x.status === "awaiting_peer") add(c.section);
    return out;
  }, [all, today]);
  if (!sect.ready)
    return (
      <div className="px-1 py-6 text-[13px] text-white/70" data-ov-sections-loading>
        Loading…
      </div>
    );
  return (
    <OverviewSection
      key={sect.key ?? "-"}
      section={sect.key}
      sect={sect}
      waiting={waiting}
      leaveQueue={leaveQueue}
      openLeave={openLeave}
      onOpenLeave={setOpenLeave}
      from={from}
      count={count}
      onRange={(f, c) => {
        setFrom(f);
        setCount(c);
      }}
      onChanged={() => setTick((n) => n + 1)}
    />
  );
}

function OverviewSection({
  section,
  sect,
  waiting,
  leaveQueue,
  openLeave,
  onOpenLeave,
  from,
  count,
  onRange,
  onChanged,
}: {
  /** 当前组的 key，所有接口都带；旧后端 undefined。 */
  section: string | undefined;
  sect: ScheduleSectionState;
  /** 组 key → 等人处理的请假 + 换班请求数（切换键上的红色数字气泡）。 */
  waiting: ReadonlyMap<string, number>;
  /** 待批请假（所有组）；读不到 = null ⇒ 大块用 range 里这一组的。 */
  leaveQueue: { count: number; requests: OverviewLeaveRequest[] } | null;
  /** 换组后要自动打开的那条请假（大块里点了别的组的）；打开后清掉。 */
  openLeave: OverviewLeaveRequest | null;
  onOpenLeave: (r: OverviewLeaveRequest | null) => void;
  from: string;
  count: number;
  onRange: (from: string, count: number) => void;
  /** 存好 / 处理了请求 ⇒ 外层重数切换键气泡、重读待批请假。 */
  onChanged: () => void;
}) {
  const today = laToday();
  const thisWeek = weekStartYmd(today);
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [reload, setReload] = useState(0);
  const [settings, setSettings] = useState<ScheduleSettings | null>(null);
  const [categories, setCategories] = useState<LeaveCategory[]>(FALLBACK_LEAVE_CATEGORIES);
  /** G429：公司假日设置（老后端 / 读不到 = null，功能关着）。 */
  const [holidaySettings, setHolidaySettings] = useState<HolidaySettings | null>(null);
  /** G429：Rules 弹框里 Company holidays 有没存的改动 ⇒ 关弹框先问。 */
  const [holidaysDirty, setHolidaysDirty] = useState(false);
  const [askCloseRules, setAskCloseRules] = useState(false);
  const [base, setBase] = useState<Draft>({ slots: [], timeOff: [] });
  const [draft, setDraft] = useState<Draft>({ slots: [], timeOff: [] });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [banner, setBanner] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [notice, setNotice] = useState<PublishNotice | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  /** 当前登录的人（按名字对员工名单，同旧 /schedule：/api/me 没有邮箱）。 */
  const [meName, setMeName] = useState<string | null>(null);
  /**
   * Super Admin 接手（preview v3 第 3 节，K1 A）：动手改时别人占着那一周 ⇒ 红框里多一个白键 Take over（后端 can_take_over 说了算）。
   * lost = 自己的编辑被接手 / 存之前核对时已结束（SA-3）：红框写后端原话 + Reload，整页只能看。
   */
  const [takeOverOf, setTakeOverOf] = useState<{ week: string; holder: EditLockHolder } | null>(null);
  const [takingOver, setTakingOver] = useState<{ week: string; holder: EditLockHolder } | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [fullEmployees, setFullEmployees] = useState<ScheduleEmployee[] | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  /** A 组 9：点卡片上的时间开的小窗（照旧 week-grid 的 timeEdit）。 */
  const [timeEdit, setTimeEdit] = useState<{ key: Key; anchor: HTMLElement | null } | null>(null);
  /** A 组 15：Save 400 op_index 指出的那张卡（标红）；再改动或存好就清掉。 */
  const [errorKey, setErrorKey] = useState<Key | null>(null);
  /** 40（照旧 SV:1001-1016、1848-1860）：上次 Save 被 409 coverage_gap 拒时后端列的空档；再改页面也留着，直到下次 Save / Discard。 */
  const [rejectedGaps, setRejectedGaps] = useState<ScheduleGap[] | null>(null);
  /** 12-10 Allow gaps：Save 被拒、但空档全在 Allow gaps 的日子里（acknowledgeable）⇒ 弹 Got it 框（preview ③）。 */
  /** 12-10 Allow gaps：Got it 框（gaps）；text = 按 Cancel 关框后 Save 旁边的红字（框开着时不出红字，同 preview ③）。 */
  const [gapAck, setGapAck] = useState<{ gaps: ScheduleGap[]; text: string } | null>(null);
  /** 对照表 20：拖过还没存的员工顺序（在用的人的 id，新顺序）；null = 没拖过。按 Save 才存（同旧 SV:561-605）。 */
  const [orderDraft, setOrderDraft] = useState<number[] | null>(null);
  /** 对照表 13：手机上点选中的那张卡（再点格子挪过去）。 */
  const [picked, setPicked] = useState<Key | null>(null);
  /**
   * 整周清空（preview v4 https://claude.ai/artifact/5gUjRSFZq8S765uHY4PYqX ，Annie 12-08「1 动手」）：
   * 已发布的周按了「Delete this week's schedule」或 Auto-fill 选 Replace ⇒ 页面上先把这一周的班全删（暂存），记在这里；
   * 按 Save 时这几周先走 slots/bulk（replace，不查新空档），再 GET、再把其余改动走 range/changes。Discard / 重读清掉。
   */
  const [cleared, setCleared] = useState<ReadonlySet<string>>(() => new Set());
  const isPhone = useIsPhone();
  const pageVisibility = usePageVisibility();

  const redirectToLogin = useCallback(() => {
    if (typeof window !== "undefined")
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
  }, []);
  const locks = useRangeLocks(redirectToLogin, (detail) => setLost(detail), () => dirtyRef.current, section);
  /** G398 ① 打开就往下排：结果几行字（绿 / 黄 / 红），排好的第 4 周不在眼前时给「Show week 4 ›」。 */
  const [roll, setRoll] = useState<{ running: boolean; lines: RollLine[]; week4: string | null }>({
    running: false,
    lines: [],
    week4: null,
  });
  const rolled = useRef(false);

  // ---- 读数据 ----
  useEffect(() => {
    const ac = new AbortController();
    setLoad((l) => (l.kind === "ready" ? l : { kind: "loading" }));
    fetchScheduleRange(from, count, ac.signal, section)
      .then((range) => {
        if (ac.signal.aborted) return;
        const d = draftFrom(range.slots, range.time_off);
        setBase(d);
        setDraft(d);
        setCleared(new Set());
        setLoad({ kind: "ready", range });
      })
      .catch((error) => {
        if (ac.signal.aborted) return;
        if (isStatus(error, 401)) return redirectToLogin();
        if (isStatus(error, 403))
          return setLoad({ kind: "forbidden", detail: leaveErrorOf(error, "You don't have access to the schedule overview.").detail });
        setLoad({ kind: "error", detail: describeError(error) });
      });
    return () => ac.abort();
  }, [from, count, reload, redirectToLogin, section]);

  useEffect(() => {
    const ac = new AbortController();
    fetchScheduleSettings(ac.signal, section).then(setSettings).catch(() => {});
    fetchLeaveCategories({ signal: ac.signal })
      .then((c) => c.length && setCategories(c))
      .catch(() => {});
    fetchHolidaySettings(ac.signal)
      .then((h) => !ac.signal.aborted && setHolidaySettings(h))
      .catch(() => {});
    fetchCurrentUser(ac.signal)
      .then((me) => {
        setMeName(me.display_name?.trim().toLowerCase() || null);
        setIsAdmin(me.is_admin === true || me.is_superadmin === true);
        setIsSuperAdmin(me.is_superadmin === true);
      })
      .catch(() => {});
    return () => ac.abort();
  }, [section]);

  const range = load.kind === "ready" ? load.range : null;
  const canEdit = !!range?.can_edit;
  /** 编辑被接手 / 已结束：格子拖不动、点不开，Save / Discard 灰掉，直到 Reload。 */
  const editable = canEdit && !lost;
  const diff = useMemo(() => diffDraft(base, draft), [base, draft]);
  const dirty = diff.ops.length > 0 || orderDraft != null;
  // 10 分钟没存：只提醒，不自动存、不放开锁（同旧 /schedule）。草稿每变一次重新计时。
  const lastChangeRef = useRef(0);
  const [idleNudge, setIdleNudge] = useState(false);
  useEffect(() => {
    lastChangeRef.current = Date.now();
    setIdleNudge(false);
  }, [draft]);
  useEffect(() => {
    if (!dirty) {
      setIdleNudge(false);
      return;
    }
    const id = setInterval(() => {
      const v = (window as { __scheduleIdleRemindS?: unknown }).__scheduleIdleRemindS;
      const limit = (typeof v === "number" && v >= 0 ? v : IDLE_REMIND_S) * 1000;
      if (Date.now() - lastChangeRef.current >= limit) setIdleNudge(true);
    }, 1000);
    return () => clearInterval(id);
  }, [dirty]);
  // 存失败：红字滚到屏幕中间（Save 在页面最下面，人常常在上面的周卡那里看不到）。
  const saveErrorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (save.kind === "error") saveErrorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [save]);
  // 列头「max 2 today」和点日期开单日例外要规则：能改的人打开就读一次（读不到就不出，不报错）。
  useEffect(() => {
    if (!canEdit || rules) return;
    let live = true;
    fetchScheduleRules(undefined, section)
      .then((doc) => live && setRules((cur) => cur ?? doc.rules))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [canEdit, rules, section]);
  const changedKeys = useMemo(() => {
    const out = new Set<Key>();
    const b = new Map(base.slots.map((s) => [s.key, s]));
    for (const s of draft.slots) if (JSON.stringify(b.get(s.key)) !== JSON.stringify(s)) out.add(s.key);
    const bo = new Map(base.timeOff.map((t) => [t.key, t]));
    for (const t of draft.timeOff) if (JSON.stringify(bo.get(t.key)) !== JSON.stringify(t)) out.add(t.key);
    return out;
  }, [base, draft]);

  // A 组 10 / 14（照旧 week-grid.tsx markWords）：卡片右上角写没存的改动；删掉的灰着可以 Undo；挪走的原位置留影子。
  const slotMarks = useMemo(() => {
    const b = new Map(base.slots.map((s) => [s.key, s]));
    const out = new Map<Key, string[]>();
    for (const s of draft.slots) {
      const o = b.get(s.key);
      if (!o) {
        out.set(s.key, ["new"]);
        continue;
      }
      const w = [
        o.employee_id !== s.employee_id || o.date !== s.date ? "moved" : "",
        o.start_time !== s.start_time || o.end_time !== s.end_time ? "time" : "",
        (o.note ?? null) !== (s.note ?? null) ? "note" : "",
      ].filter(Boolean);
      if (w.length) out.set(s.key, w);
    }
    return out;
  }, [base, draft]);
  const removedSlots = useMemo(() => {
    const keys = new Set(draft.slots.map((s) => s.key));
    return base.slots.filter((s) => !keys.has(s.key));
  }, [base, draft]);
  const ghostSlots = useMemo(() => {
    const now = new Map(draft.slots.map((s) => [s.key, s]));
    return base.slots.filter((s) => {
      const n = now.get(s.key);
      return n && (n.employee_id !== s.employee_id || n.date !== s.date);
    });
  }, [base, draft]);

  // 对照表 16 / 17（照旧 SV:940-1000、week-draft.ts:344-380）：改过的周照页面上的班当场算空档，没改的周用后端的；
  // 这次改动新造成的空档记到造成它的那张卡上。测试的人 / 不算人头的人不算覆盖（range 的 is_test / counts_for_coverage）。
  const hoursOf = useMemo(() => (settings ? hoursOfSettings(settings) : null), [settings]);
  const liveGapsOf = useMemo<LiveGaps | null>(() => {
    const rg = load.kind === "ready" ? load.range : null;
    if (!rg || !hoursOf) return null;
    const weeksList = Array.from({ length: rg.weeks }, (_, i) => addDaysYmd(rg.from, i * 7));
    // G435：停用的人留着的班也不算覆盖（同后端 _NOT_COVERING_SQL）：名单停用（is_active false）+ 账号停用（range 班上的 employee_inactive）。
    const skip = new Set([
      ...rg.employees.filter((e) => !countsForCoverage(e) || !e.is_active).map((e) => e.id),
      ...inactiveIdsOf(rg),
    ]);
    // 只留洛杉矶「现在」起的将来那部分（同后端 future_gaps）。
    const now = { date: laToday(), minute: laMinuteOfDay() };
    return liveGaps(weeksList, base, draft, rg.gaps, hoursOf, skip, now);
  }, [load, base, draft, hoursOf]);
  /** 点 Publish 旁边的「Gap: …」⇒ 下面 Day timeline 跳到那一天（同旧 jumpToDay）。 */
  const [timelineJump, setTimelineJump] = useState<{ date: string; n: number } | null>(null);

  const changedRef = useRef(onChanged);
  useEffect(() => {
    changedRef.current = onChanged;
  });
  const reloadRange = useCallback(() => {
    setReload((n) => n + 1);
    changedRef.current();
  }, []);

  // A 组 54：已发布的周每人「N changes / Sent to X」+ 格子琥珀框；读 GET /api/schedule/weeks/{week} 的 pending_changes（同 Send to confirm 弹窗）。
  // 页面数据换了（读到新范围 / Save 以后 base 变了）就重读；发送弹窗关了也重读（sendTick）。
  const [pendingByWeek, setPendingByWeek] = useState<Map<string, SchedulePendingChange[]>>(new Map());
  const [sendTick, setSendTick] = useState(0);
  const loadedRange = load.kind === "ready" ? load.range : null;
  useEffect(() => {
    if (!loadedRange?.can_edit) return;
    const ac = new AbortController();
    const pub = loadedRange.weeks_info.filter((x) => x.status === "published").map((x) => x.week_start);
    Promise.all(
      pub.map((w) =>
        fetchScheduleWeek(w, ac.signal, section)
          .then((wk) => [w, wk.pending_changes ?? []] as const)
          .catch(() => [w, [] as SchedulePendingChange[]] as const),
      ),
    ).then((rows) => {
      if (!ac.signal.aborted) setPendingByWeek(new Map(rows));
    });
    return () => ac.abort();
  }, [loadedRange, base, sendTick, section]);

  /**
   * G398 ① admin 打开就往下排（preview v2 第 4 节）：本周起 4 周里没发布、一个人都没排上的周，「上一周为底 + Rules」排成草稿，
   * 一周一周存（占那一周的锁 → range/changes → 放锁）。不发布、不通知。这是系统替 admin 先排的草稿，不走页面的先改后存（preview 已写明）。
   * 别人在改 ⇒ 跳过、黄字；规则不过（409 rule_violation）⇒ 不存、红字；排好 ⇒ 绿字。每次打开页面只跑一次。
   */
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const autoRoll = async () => {
    const targets = Array.from({ length: ROLL_WEEKS }, (_, i) => addDaysYmd(thisWeek, i * 7));
    const label = (w: string, n: number) => `Week ${n} (${weekRange(w)})`;
    const lines: RollLine[] = [];
    try {
      // 先 GET 建周（没建过的周后端照上一周复制班、不带人）。
      const weeksNow: ScheduleWeek[] = [];
      for (const w of targets) weeksNow.push(await fetchScheduleWeek(w, undefined, section));
      if (!weeksNow.some(isEmptyDraft)) return;
      setRoll((x) => ({ ...x, running: true }));
      const [employees, rulesDoc, st] = await Promise.all([
        fetchScheduleEmployees(undefined, false, section),
        fetchScheduleRules(undefined, section).catch(() => ({ rules: [] as Rule[] })),
        fetchScheduleSettings(undefined, section),
      ]);
      const history: ScheduleWeek[] = [];
      for (let i = ROLL_HISTORY; i >= 1; i--) history.push(await fetchScheduleWeek(addDaysYmd(thisWeek, -i * 7), undefined, section));
      const plans = planRoll({ history, targets: weeksNow, employees, rules: rulesDoc.rules, settings: st });
      const filled: { w: string; n: number }[] = [];
      for (const p of plans) {
        if (!p.todo || !p.create.length) continue;
        const r = await locks.ensure([p.weekStart]);
        if (!r.ok) {
          if (!r.busy) {
            lines.push({ tone: "bad", text: `${label(p.weekStart, p.position)} could not be auto-filled: ${r.detail}` });
            continue;
          }
          let who = "someone else";
          try {
            const s = await fetchScheduleLockStatus(p.weekStart, section);
            if (s.edit_lock?.by) who = s.edit_lock.by;
          } catch {
            // 读不到是谁：写 someone else。
          }
          lines.push({
            tone: "warn",
            text: `${label(p.weekStart, p.position)} was not auto-filled: ${who} is editing it. It will be filled the next time someone opens this page.`,
          });
          continue;
        }
        const ops: RangeOp[] = [
          ...p.deleteIds.map((id): RangeOp => ({ op: "delete", slot: id })),
          ...p.create.map(
            (s, i): RangeOp => ({
              op: "create",
              ref: `roll${p.position}-${i}`,
              date: s.date,
              shift_type: s.type,
              start_time: s.start,
              end_time: s.end,
              employee_id: s.employeeId,
              note: null,
            }),
          ),
        ];
        try {
          await saveScheduleRange({
            weeks: [{ week_start: p.weekStart, lock_token: locks.token(p.weekStart), base_version: p.version }],
            ops,
          }, section);
          filled.push({ w: p.weekStart, n: p.position });
        } catch (error) {
          if (isStatus(error, 401)) return redirectToLogin();
          const e = leaveErrorOf(error, describeError(error));
          lines.push({
            tone: "bad",
            text:
              e.code === "rule_violation"
                ? `${label(p.weekStart, p.position)} could not be auto-filled: rule problems. Use Auto-fill to do it by hand.`
                : `${label(p.weekStart, p.position)} could not be auto-filled: ${leaveErrorText(error, describeError(error))}`,
          });
        } finally {
          locks.release(p.weekStart);
        }
      }
      if (filled.length) {
        const list = filled.map((f) => `${weekRange(f.w)} (week ${f.n})`).join(", ");
        const wed = filled.length === 1 && confirmWednesday(filled[0].w) >= today ? longWed(filled[0].w) : null;
        lines.unshift({
          tone: "ok",
          text:
            filled.length === 1
              ? `Auto-filled 1 empty week as a draft: ${list}. ${wed ? `Check it, then it goes out for confirmation on ${wed}.` : "Check it."}`
              : `Auto-filled ${filled.length} empty weeks as drafts: ${list}. Check them. Each goes out for confirmation on the Wednesday before it starts.`,
        });
        if (!dirtyRef.current) reloadRange();
      }
      const w4 = filled.find((f) => f.n === ROLL_WEEKS);
      setRoll({ running: false, lines, week4: w4 ? w4.w : null });
    } catch (error) {
      if (isStatus(error, 401)) return redirectToLogin();
      setRoll({
        running: false,
        lines: [{ tone: "bad", text: `Empty weeks could not be auto-filled: ${describeError(error)}` }],
        week4: null,
      });
    } finally {
      setRoll((x) => (x.running ? { ...x, running: false } : x));
    }
  };
  const autoRollRef = useRef(autoRoll);
  autoRollRef.current = autoRoll;
  const readyCanEdit = load.kind === "ready" && load.range.can_edit;
  useEffect(() => {
    if (!readyCanEdit || rolled.current) return;
    rolled.current = true;
    // 老的 headless 检查（checks/headless/g382ov-test.js）测「没建的周」等，可以设 window.__scheduleNoAutoRoll 关掉；staff 一律照排。
    if ((window as { __scheduleNoAutoRoll?: boolean }).__scheduleNoAutoRoll) return;
    void autoRollRef.current();
  }, [readyCanEdit]);

  // ---- 没存的改动：离开页面拦下（同 Staff Schedule 的 LeaveDialog 做法） ----
  const leaveAsk = useCallback(
    () =>
      new Promise<boolean>((resolve) =>
        setDialog({
          kind: "ask-save",
          then: () => resolve(true),
        }),
      ),
    [],
  );
  useLeaveGuard(dirty, "You have changes that are not saved. Leave without saving?", leaveAsk);

  /** 先存再做（换周、点请假 / 改班、Auto-fill 等会重读数据的动作）。 */
  const afterSave = (then: () => void) => {
    if (!dirty) return then();
    setDialog({ kind: "ask-save", then });
  };

  // ---- 改草稿 ----
  /**
   * Q-1 B（后端 86，interface.md §2.1）：range 只读、不建周；还没建的周（version=null）第一次改班前
   * 先 GET weeks/{w}——后端照上一周复制班（不带人）建成草稿、给 version。再把复制来的班并进 base 和草稿，
   * 用户的改动叠在上面。没权限的 GET 给 403，什么都不建。返回报错文字或 null。
   */
  const buildWeeks = async (weeks: string[]): Promise<string | null> => {
    if (!range) return null;
    const need = [...new Set(weeks)]
      .filter((w) => {
        const i = range.weeks_info.find((x) => x.week_start === w);
        return i && i.version == null;
      })
      .sort();
    if (!need.length) return null;
    let fresh: ScheduleRange;
    try {
      for (const w of need) await fetchScheduleWeek(w, undefined, section);
      fresh = await fetchScheduleRange(range.from, range.weeks, undefined, section);
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return "Please sign in again.";
      }
      return leaveErrorText(error, describeError(error));
    }
    const built = new Set(need);
    const inBuilt = (x: { date: string }) => built.has(weekStartYmd(x.date));
    const copied = draftFrom(fresh.slots.filter(inBuilt), []).slots;
    // 按 id 去重：两次改动几乎同时到（range 还没刷新）时第二次 GET 拿到的是同一批班，不能并两遍。
    const ids = new Set(copied.map((s) => s.key));
    setBase((b) => ({
      ...b,
      slots: [...b.slots.filter((s) => !inBuilt(s) && !ids.has(s.key)), ...copied],
    }));
    setDraft((d) => ({ ...d, slots: [...d.slots.filter((s) => !ids.has(s.key)), ...copied] }));
    setLoad((l) =>
      l.kind !== "ready"
        ? l
        : {
            kind: "ready",
            range: {
              ...l.range,
              weeks_info: l.range.weeks_info.map(
                (i) =>
                  (built.has(i.week_start) &&
                    fresh.weeks_info.find((f) => f.week_start === i.week_start)) ||
                  i,
              ),
              slots: [...l.range.slots.filter((s) => !inBuilt(s)), ...fresh.slots.filter(inBuilt)],
              gaps: [...l.range.gaps.filter((g) => !inBuilt(g)), ...fresh.gaps.filter(inBuilt)],
            },
          },
    );
    if (copied.length)
      setBanner({
        tone: "ok",
        text: `Set up ${need.map((w) => `the week of ${mdy(w)}`).join(", ")} from the week before (shifts copied, no people). Your change is added on top. Press Save to keep it.`,
      });
    return null;
  };

  const edit = async (
    weeks: string[],
    change: (d: Draft) => Draft,
    opts?: { leaveOnly?: boolean },
  ): Promise<boolean> => {
    if (lost) return false;
    setEditError(null);
    setErrorKey(null);
    setTakeOverOf(null);
    if (!opts?.leaveOnly) {
      const err = await buildWeeks(weeks);
      if (err) {
        setEditError(err);
        return false;
      }
    }
    const r = await locks.ensure(weeks);
    if (!r.ok) {
      setEditError(r.detail);
      if (r.busy && r.week) void offerTakeOver(r.week);
      return false;
    }
    setDraft((d) => change(d));
    if (save.kind !== "saving") setSave({ kind: "idle" });
    return true;
  };

  const weekInfo = (w: string) => range?.weeks_info.find((x) => x.week_start === w);
  /** 没建的周 ⇒ "draft"；不在这几周里 ⇒ null（请假框自己查）。 */
  const weekStatusOf = (date: string): "draft" | "published" | null => {
    const i = weekInfo(weekStartYmd(date));
    return i ? (i.status === "published" ? "published" : "draft") : null;
  };

  // G429：这一组用公司假日 ⇒ 调休类别；Res team 的请假框不列调休类别（第 11 题 A）。
  const compKind = compKindForSection(holidaySettings, section);
  const holidayKind = holidaySettings?.comp_leave_kind ?? holidaySettings?.effective_comp_leave_kind ?? null;
  const hiddenKinds = !sectionCanUseHolidays(section) && holidayKind ? [holidayKind] : [];
  const dialogData = (useDraft: boolean): LeaveDialogData => ({
    employees: (range?.employees ?? []).map((e) => ({ ...e, email: e.email ?? "" }) as ScheduleEmployee),
    slots: useDraft ? draft.slots.map(toSlot) : (range?.slots ?? []),
    timeOff: useDraft ? draft.timeOff.map(toOff) : (range?.time_off ?? []),
    shiftTypes: settings?.shift_types ?? [],
    categories,
    weekStatusOf,
    section,
    compKind,
    hiddenKinds,
    rules,
  });

  /** 别人占着这一周：问后端能不能接手（只有 Super Admin 是 true），能就在红框里出 Take over。 */
  const offerTakeOver = async (week: string) => {
    try {
      const s = await fetchScheduleLockStatus(week, section);
      if (s.can_take_over && s.edit_lock && !s.edit_lock.by_me) setTakeOverOf({ week, holder: s.edit_lock });
    } catch (error) {
      if (isStatus(error, 401)) redirectToLogin();
      // 别的错：不出 Take over，红框照旧。
    }
  };

  /** 不知道是哪一周被占（range/changes 回 409 locked）：一周一周问，第一个别人占着的出 Take over。 */
  const offerTakeOverAny = async (weeks: string[]) => {
    for (const w of weeks) {
      try {
        const s = await fetchScheduleLockStatus(w, section);
        if (s.edit_lock && !s.edit_lock.by_me) {
          if (s.can_take_over) setTakeOverOf({ week: w, holder: s.edit_lock });
          return;
        }
      } catch (error) {
        if (isStatus(error, 401)) return redirectToLogin();
      }
    }
  };

  /** 被接手 / 已结束：只能看。 */
  const loseEditing = (detail: string) => {
    setLost(detail);
    setTakeOverOf(null);
    setEditError(null);
    setSave({ kind: "idle" });
  };

  /** Reload：作废的 token 只忘掉，丢掉没存的改动，重读。 */
  const reloadAfterLost = () => {
    locks.forgetAll();
    setLost(null);
    setDraft(base);
    setCleared(new Set());
    setRejectedGaps(null);
    setSave({ kind: "idle" });
    setEditError(null);
    reloadRange();
  };

  /**
   * Auto-fill 排出来的周（B 组 31，Annie 2026-10-29「先选后存」/ 12-03「以前的所有功能都必须保留」）：
   * 跟旧 /schedule 一样先放进页面上的草稿，按 Save 才存（不再直接调 range/changes）。
   * 走 edit()：没建的周先建、先占每一周的锁，再改草稿。Replace = 草稿里删掉这一周现在的全部班。
   * Leave 记成 PTO、整天；那天这个人还留着班（Add to them）的不放，跟旧的一样在提示里写出来。
   */
  const autoFillPut = useRef<{ shifts: number; leaveSkipped: string[] } | null>(null);
  const saveAutoFill = async (items: AutoFillWeekSave[]): Promise<void> => {
    if (lost) throw new Error(lost);
    const weeks = [...new Set(items.map((i) => i.weekStart))].sort();
    const apply = (d0: Draft, skipped?: string[]): Draft => {
      let d = d0;
      for (const it of items) {
        if (it.replace) d = { ...d, slots: d.slots.filter((s) => weekStartYmd(s.date) !== it.weekStart) };
        for (const s of it.create)
          d = addSlot(d, { date: s.date, shift_type: s.type, start_time: s.start, end_time: s.end, employee_id: s.employeeId, note: null });
      }
      for (const it of items)
        for (const [id, dates] of Object.entries(it.leave))
          for (const date of [...dates].sort()) {
            if (d.slots.some((s) => s.employee_id === Number(id) && s.date === date)) {
              skipped?.push(`${range?.employees.find((e) => e.id === Number(id))?.name ?? `#${id}`} ${dayLabel(date)}`);
              continue;
            }
            d = setOff(d, { employee_id: Number(id), date, kind: "pto", start_time: null, end_time: null, note: null });
          }
      return d;
    };
    const leaveSkipped: string[] = [];
    apply(draft, leaveSkipped);
    const ok = await edit(weeks, (d) => apply(d));
    // edit() 没改（别人占着 / 建周失败）：页顶红框已经写了原因；弹窗这边报错、不关。
    if (!ok) throw new Error("Auto-fill was not put on the page. See the message at the top of the page.");
    // preview v4 已定 8：已发布的周选 Replace ⇒ Save 时整周走 slots/bulk（replace，不查新空档）；Add to them 照旧 range/changes。
    const pubReplace = items.filter((it) => it.replace && weekStatusOf(it.weekStart) === "published").map((it) => it.weekStart);
    if (pubReplace.length) setCleared((c) => new Set([...c, ...pubReplace]));
    autoFillPut.current = { shifts: items.reduce((n, it) => n + it.create.length, 0), leaveSkipped };
  };

  // ---- Save ----
  /** 页底 Save：先存班（range/changes），再存员工顺序（同旧 SV saveAll:598-604）。 */
  const doSave = async (
    /** 12-10 Allow gaps：已经按了 Got it ⇒ range/changes 带 ack_gaps=true。 */
    ack = false,
  ): Promise<boolean> => {
    if (!range || !dirty) return true;
    if (lost) return false;
    if (diff.ops.length && !(await saveSlots(ack))) return false;
    return saveOrder();
  };

  /** 存员工顺序（PUT /api/schedule/employees/order，全公司一份，不占周锁、不动周的 version）。 */
  const saveOrder = async (): Promise<boolean> => {
    if (!orderDraft) return true;
    setSave({ kind: "saving" });
    try {
      const saved = await saveScheduleEmployeeOrder(orderDraft, section);
      const rank = new Map(saved.map((e, i) => [e.id, i]));
      // 页面上的名单马上照存好的顺序排（不用等重读）；停用的人照旧排在后面。
      setLoad((l) =>
        l.kind !== "ready"
          ? l
          : { kind: "ready", range: { ...l.range, employees: placeOrder(l.range.employees, saved.filter((e) => rank.has(e.id)).map((e) => e.id)) } },
      );
      setOrderDraft(null);
      setSave({ kind: "saved", at: Date.now() });
      return true;
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return false;
      }
      setSave({ kind: "error", text: `Staff order not saved: ${describeError(error)}` });
      return false;
    }
  };

  const saveSlots = async (ack = false): Promise<boolean> => {
    if (!range) return false;
    setSave({ kind: "saving" });
    setRejectedGaps(null);
    setGapAck(null);
    // SA-3：先给每个占着的周心跳一次、等回来；被接手 / 已结束 ⇒ 不存（电脑睡了很久醒来马上 Save，后端认不出来）。
    const v = await locks.verify();
    if (!v.ok) {
      loseEditing(v.detail);
      return false;
    }
    // 周锁加固（后端 week-lock-hardening 2026-11-27）：range/changes 要列出的每一周都占着，只改假的周也一样 ⇒ 每周都先占、都带 token。
    const listed = [...diff.weeks].sort();
    const r = await locks.ensure(listed);
    if (!r.ok) {
      setSave({ kind: "error", text: r.detail });
      if (r.busy && r.week) {
        setEditError(r.detail);
        void offerTakeOver(r.week);
      }
      return false;
    }
    // 整周清空（preview v4 第 4 节「按 Save 时怎么存」）：① 清空 / Auto-fill Replace 的已发布周先单独 POST slots/bulk
    // （replace；这一周页面上新加的班一起带上）② 重新 GET 这一周（version 变了）③ 其余改动照旧 range/changes。
    // bulk 失败 ⇒ 整个 Save 停、红字后端原话、页面上的标删除留着（可 Discard）。已经存好的那几周并进 base，不会重存。
    const bulk = bulkWeeksOf(base, draft, cleared, (w) => weekInfo(w)?.status === "published");
    const done: { week: string; fresh: Set<Key>; made: Draft["slots"]; version: string | null }[] = [];
    const applyDone = (b: Draft, d: Draft): [Draft, Draft] => {
      for (const x of done) {
        const inW = (s: { date: string }) => weekStartYmd(s.date) === x.week;
        b = { ...b, slots: [...b.slots.filter((s) => !inW(s)), ...x.made] };
        d = { ...d, slots: [...d.slots.filter((s) => !x.fresh.has(s.key)), ...x.made] };
      }
      return [b, d];
    };
    /** 存到一半停下：已经 bulk 存好的周并进页面（base / 草稿 / version），清空标记去掉。 */
    const keepDone = () => {
      if (!done.length) return;
      const list = [...done];
      setBase((b) => applyDone(b, b)[0]);
      setDraft((d) => applyDone(d, d)[1]);
      setCleared((c) => new Set([...c].filter((w) => !list.some((x) => x.week === w))));
      setLoad((l) =>
        l.kind !== "ready"
          ? l
          : {
              kind: "ready",
              range: {
                ...l.range,
                weeks_info: l.range.weeks_info.map((i) => {
                  const x = list.find((y) => y.week === i.week_start);
                  return x ? { ...i, version: x.version } : i;
                }),
              },
            },
      );
    };
    for (const w of bulk) {
      const fresh = draft.slots.filter((s) => weekStartYmd(s.date) === w && typeof s.key === "string");
      try {
        const res = await bulkReplaceScheduleWeek(
          w,
          {
            slots: fresh.map((s) => ({
              date: s.date,
              shift_type: s.shift_type,
              start_time: s.start_time,
              end_time: s.end_time,
              employee_id: s.employee_id,
              note: s.note,
            })),
            lock_token: locks.token(w),
          },
          section,
        );
        if (res.lock_token) locks.adopt(w, res.lock_token);
        const wk = await fetchScheduleWeek(w, undefined, section);
        done.push({
          week: w,
          fresh: new Set(fresh.map((s) => s.key)),
          made: draftFrom(res.slots ?? [], []).slots,
          version: wk.version ?? null,
        });
      } catch (error) {
        keepDone();
        if (isStatus(error, 401)) {
          redirectToLogin();
          return false;
        }
        if (errorCode(error) === LOCK_TAKEN_OVER) {
          loseEditing(describeError(error));
          return false;
        }
        const e = leaveErrorOf(error, describeError(error));
        if (errorCode(error) === "locked") {
          const text = describeError(error);
          setSave({ kind: "error", text });
          setEditError(text);
          void offerTakeOver(w);
          return false;
        }
        if (e.code === "rule_violation") {
          setSave({ kind: "error", text: "Not saved: your changes break a schedule rule." });
          setDialog({
            kind: "rule-box",
            blocking: e.violations ?? [],
            other: notPastViolations(range.violations ?? [], today).filter((x) => !isBlocking(x)),
          });
          return false;
        }
        setSave({
          kind: "error",
          text: `Not saved: ${leaveErrorText(error, describeError(error))}${done.length ? "" : " Nothing was saved; your changes are still on the page."}`,
        });
        return false;
      }
    }
    const [restBase, restDraft] = applyDone(base, draft);
    const rest = done.length ? diffDraft(restBase, restDraft) : diff;
    const versionOf = (w: string) => {
      const x = done.find((y) => y.week === w);
      return x ? x.version : (weekInfo(w)?.version ?? null);
    };
    if (!rest.ops.length) {
      locks.releaseAll();
      setSave({ kind: "saved", at: Date.now() });
      reloadRange();
      return true;
    }
    const restWeeks = [...rest.weeks].sort();
    try {
      const res = await saveScheduleRange({
        weeks: restWeeks.map((w) => ({
          week_start: w,
          lock_token: locks.token(w),
          base_version: versionOf(w),
        })),
        ops: rest.ops,
      }, section, ack);
      for (const [w, out] of Object.entries(res.weeks ?? {})) locks.adopt(w, out.lock_token);
      for (const [w, t] of Object.entries(res.lock_tokens ?? {})) locks.adopt(w, t);
      locks.releaseAll();
      setSave({ kind: "saved", at: Date.now() });
      reloadRange();
      return true;
    } catch (error) {
      // 清空的那几周已经存好（bulk）：并进页面，下次 Save 只存剩下的。
      keepDone();
      const nothing = done.length
        ? " The cleared week was saved; your other changes were not and are still on the page."
        : " Nothing was saved; your changes are still on the page.";
      if (isStatus(error, 401)) {
        redirectToLogin();
        return false;
      }
      // A 组 15（照旧 schedule-view.tsx:683）：400 带 op_index ⇒ 标红那张卡（op_index 是整批 ops 的第几条，后端 schedule.py:1677）。
      if (error instanceof ApiError) {
        const body = error.body as { op_index?: unknown; detail?: { op_index?: unknown } } | null;
        const idx = typeof body?.op_index === "number" ? body.op_index : typeof body?.detail === "object" && body.detail && typeof body.detail.op_index === "number" ? body.detail.op_index : null;
        setErrorKey(idx != null ? (rest.keys[idx] ?? null) : null);
      }
      if (errorCode(error) === LOCK_TAKEN_OVER) {
        loseEditing(describeError(error));
        return false;
      }
      if (errorCode(error) === "locked") {
        // 别人占着其中一周：同动手改时的红框 + Take over（Super Admin）。
        const text = describeError(error);
        setSave({ kind: "error", text });
        setEditError(text);
        void offerTakeOverAny(listed);
        return false;
      }
      const e = leaveErrorOf(error, describeError(error));
      if (e.code === "coverage_gap" && Array.isArray(e.gaps) && e.gaps.length) {
        // 40：照旧 /schedule 的写法——「Not saved: 原话 Nothing was saved; …」，下面逐段写哪天几点、是哪个改动造成的（见 rejectedLines）。
        setRejectedGaps(e.gaps as ScheduleGap[]);
        const text = `Not saved: ${e.detail}${nothing}`;
        // 12-10 Allow gaps（preview ③）：空档全在 Allow gaps 的日子里 ⇒ 只弹 Got it 框；按 Cancel 关框才出红字（还没存上）。
        if (!ack && e.acknowledgeable === true) {
          setSave({ kind: "idle" });
          setGapAck({ gaps: e.gaps as ScheduleGap[], text });
        } else setSave({ kind: "error", text });
      } else if (e.code === "rule_violation") {
        setSave({ kind: "error", text: "Not saved: your changes break a schedule rule." });
        setDialog({
          kind: "rule-box",
          blocking: e.violations ?? [],
          other: notPastViolations(range.violations ?? [], today).filter((v) => !isBlocking(v)),
        });
      } else {
        // 409 stale：照旧 /schedule 给两个键 Reload (drop my changes) / Keep editing（SV:1826-1845）。
        setSave(
          e.code === "stale"
            ? { kind: "error", text: `${e.detail}${nothing}`, stale: true }
            : { kind: "error", text: leaveErrorText(error, describeError(error)) },
        );
      }
      return false;
    }
  };

  const discard = () => {
    setDraft(base);
    setCleared(new Set());
    setRejectedGaps(null);
    setGapAck(null);
    setOrderDraft(null);
    setPicked(null);
    locks.releaseAll();
    setSave({ kind: "idle" });
    setEditError(null);
    reloadRange();
  };

  // ---- 发布 ----
  const doPublish = async (week: string, allowGaps: boolean, ackGaps = false): Promise<ActionResult> => {
    try {
      const result = await publishScheduleWeek(week, { allowGaps, section, ackGaps });
      setNotice(publishNotice(result));
      setDialog(null);
      reloadRange();
      return { status: "ok" };
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return { status: "redirecting" };
      }
      if (isStatus(error, 400) && error instanceof ApiError) {
        const inner = (error.body as { detail?: unknown } | null)?.detail;
        if (inner && typeof inner === "object") {
          const b = inner as { detail?: string; gaps?: ScheduleGap[] };
          // 12-10 preview ④：有放行的段时每段标 allowed / 不在时段内。后端判的跟页面不一样（例如刚有人关掉规则）⇒ 重读一次。
          if (b.gaps?.length) reloadRange();
          const lines = (b.gaps ?? []).map(
            (g) => `${dayLabel(g.date)} ${clockRange(g.start_time, g.end_time)}${gapAllowTag(g, b.gaps ?? [], rules)}`,
          );
          return {
            status: "error",
            message: [b.detail ?? describeError(error), ...lines.map((l) => `• ${l}`)].join("\n"),
          };
        }
      }
      return { status: "error", message: describeError(error) };
    }
  };

  // ---- 老功能要的完整员工名单 / 规则（打开时才读） ----
  const needEmployees = async () => {
    if (fullEmployees) return fullEmployees;
    const list = await fetchScheduleEmployees(undefined, false, section);
    setFullEmployees(list);
    return list;
  };
  const needRules = async () => {
    if (rules) return rules;
    const doc = await fetchScheduleRules(undefined, section);
    setRules(doc.rules);
    return doc.rules;
  };
  const openWith = async (kind: "auto-fill" | "rules" | "employees" | "settings") => {
    setMoreOpen(false);
    try {
      await needEmployees();
      if (kind !== "employees") await needRules().catch(() => setRules([]));
      setDialog({ kind });
    } catch (error) {
      if (isStatus(error, 401)) return redirectToLogin();
      setEditError(describeError(error));
    }
  };

  // 大块里点了别的组的请假：换组（本组件按组 key 重新挂载）、range 读好以后打开批复框；用 range 里那条（更新），找不到用大块那条。
  const autoOpenRange = load.kind === "ready" ? load.range : null;
  useEffect(() => {
    if (!openLeave || !autoOpenRange) return;
    const hit = autoOpenRange.leave_requests.find((x) => x.id === openLeave.id && x.status === "pending");
    onOpenLeave(null);
    setDialog({ kind: "leave-request", request: hit ?? openLeave });
  }, [openLeave, autoOpenRange, onOpenLeave]);

  // ---- 画 ----
  if (load.kind === "loading")
    return <div className="p-4 text-[13px] text-white/70">Loading the schedule…</div>;
  if (load.kind === "forbidden")
    return (
      <section className={cn(HR_CARD_CLASS, "p-4 text-[13px]")} data-schedule-overview-forbidden>
        {load.detail}
      </section>
    );
  if (load.kind === "error")
    return (
      <section className={cn(HR_CARD_CLASS, "p-4 text-[13px] text-[#b91c1c]")} role="alert">
        Could not load the schedule: {load.detail}{" "}
        <button type="button" className="cursor-pointer underline" onClick={reloadRange}>
          Try again
        </button>
      </section>
    );

  const r = load.range;
  // 过去的问题不提醒（Annie 2026-11-27「动手」）：只滤显示，保存 / 发布照旧（lib/schedule-past.ts）。
  // 16：有没存的改动的周照页面上算（liveGapsOf），存的时候以后端为准。
  // 40：被 409 coverage_gap 拒时后端列的那几段也并进来（周表、Publish 旁、Day timeline 跟着标），两边算得不一样也不会漏。
  const liveList = liveGapsOf?.gaps ?? r.gaps;
  const shownGaps = notPastGaps(
    [
      ...liveList,
      ...(dirty && rejectedGaps ? rejectedGaps : []).filter(
        (g) => !liveList.some((b) => b.date === g.date && b.start_time === g.start_time && b.end_time === g.end_time),
      ),
    ].sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time)),
    today,
  );
  const gapCards = new Map<Key, ScheduleGap[]>();
  for (const [k, list] of liveGapsOf?.byCard ?? []) {
    const left = notPastGaps(list, today);
    if (left.length) gapCards.set(k, left);
  }
  const gapsByDay = !!settings && !sameEveryDay(settings);
  const shownViolations = notPastViolations(r.violations, today);
  const weeks = Array.from({ length: r.weeks }, (_, i) => addDaysYmd(r.from, i * 7));
  const end = addDaysYmd(r.from, r.weeks * 7 - 1);
  // 过去的请求不列、不计数（Annie 2026-11-27「P1选A，动手」）：请假看 date_to，改班看它的日子。
  const multiSection = (sect.sections?.length ?? 0) > 1;
  /** G411 样稿 ①：这组还没有人 ⇒ 不画空周表，写一句该做什么。 */
  const emptySection = multiSection && !r.employees.some((e) => e.is_active);
  const otherLabels = (sect.sections ?? []).filter((s) => s.key !== section).map((s) => s.label);
  const pending = leaveNotPast(r.leave_requests, today).filter((x) => x.status === "pending");
  // 待批请假大块（leave-prominent L1 A）：列所有组的（queue），读不到退回这一组 range 里的。
  const blockLeave = leaveQueue ? leaveNotPast(leaveQueue.requests, today) : pending;
  const blockCount = leaveQueue ? leaveQueue.count : pending.length;
  const sectionKeys = new Set((sect.sections ?? []).map((s) => s.key));
  const otherSectionOf = (x: OverviewLeaveRequest) =>
    multiSection && x.section && x.section !== section && sectionKeys.has(x.section) ? x.section : null;
  const openFromBlock = (x: OverviewLeaveRequest) => {
    const other = otherSectionOf(x);
    if (other) return afterSave(() => {
      onOpenLeave(x);
      sect.setSection(other);
    });
    const hit = r.leave_requests.find((y) => y.id === x.id) ?? x;
    afterSave(() => setDialog({ kind: "leave-request", request: hit }));
  };
  const changeRequests = requestsNotPast(r.change_requests.flatMap((c) => c.requests ?? []), today)
    .filter((x) => x.status === "pending" || x.status === "awaiting_peer");
  const shiftTypes = settings?.shift_types ?? [];
  const canPublish = r.can_publish;
  const showShare = canPublish && pageVisibility.visible("schedule_period");
  // 自己那一行固定在最上面并高亮（同旧 /schedule SV:549-553、WG:644）：按名字对，对不上就照存好的顺序。
  const meEmployee = meName ? r.employees.find((e) => e.is_active && e.name.trim().toLowerCase() === meName) : undefined;
  // 对照表 20：拖过没存的顺序先排上（只排在用的人，停用的留在原位）。
  const ordered = orderDraft ? placeOrder(r.employees, orderDraft) : r.employees;
  // G435：停用的人（名单停用 + 账号停用）——卡片红框 +「Deactivated — reassign」（同周视图；灰行「(deactivated)」照旧只给名单停用的人）。
  const inactiveIds = inactiveIdsOf(r);
  const rowEmployees = meEmployee ? [meEmployee, ...ordered.filter((e) => e.id !== meEmployee.id)] : ordered;
  const savedActive = r.employees.filter((e) => e.is_active).map((e) => e.id);
  const movedRows = new Set(orderDraft ? orderDraft.filter((id, i) => savedActive[i] !== id) : []);
  /** 拖员工行：dragId 放到 targetId 前面（after = 后面）。拖回原样就当没改（照旧 SV:561-569）。 */
  const handleReorder = (dragId: number, targetId: number, after: boolean) => {
    const ids = (orderDraft ?? savedActive).filter((id) => id !== dragId);
    const at = ids.indexOf(targetId);
    if (at < 0) return;
    ids.splice(after ? at + 1 : at, 0, dragId);
    setOrderDraft(ids.every((id, i) => id === savedActive[i]) ? null : ids);
    if (save.kind !== "saving") setSave({ kind: "idle" });
  };
  const tapToMove = isPhone && editable;
  const nameOf = (id: number | null) => (id == null ? null : (r.employees.find((e) => e.id === id)?.name ?? null));
  // 40：「Sat 11/07, 2:00–3:00 AM is not covered — caused by your change to ZZ Test Veronica's Open shift.」（同旧 gapCauseIds：库里原来有人、跟这段有交集、现在被删 / 挪走 / 改了时间；只改备注的不算）。
  const gapCause = (g: ScheduleGap): string | null => {
    const now = new Map(draft.slots.map((s) => [s.key, s]));
    const causes = base.slots
      .filter((o) => {
        if (o.employee_id == null || o.date !== g.date || !(o.start_time < g.end_time && g.start_time < o.end_time)) return false;
        const c = now.get(o.key);
        return !c || c.employee_id !== o.employee_id || c.date !== o.date || c.start_time !== o.start_time || c.end_time !== o.end_time;
      })
      .map((o) => `${nameOf(o.employee_id) ?? "Someone"}'s ${shiftTypes.find((t) => t.key === o.shift_type)?.label ?? o.shift_type} shift`);
    return causes.length ? causes.join(" and ") : null;
  };
  const rejectedLines = (dirty && rejectedGaps ? rejectedGaps : []).map((g) => {
    const cause = gapCause(g);
    // 12-10 preview ④：这一批里有放行的段时，每段后面标 allowed / 不在时段内。
    return `${gapDayLabel(g.date)}, ${gapRange(g)} is not covered${cause ? ` — caused by your change to ${cause}` : ""}.${gapAllowTag(g, rejectedGaps ?? [], rules)}`;
  });
  // 列头单日例外（同旧 /schedule：rule-checks.ts exceptionByDate + day-rule-dialog）。
  const onRules = (rules ?? []).filter((x) => x.enabled);
  const exceptionsByDate = new Map<string, { label: string | null; max: number }[]>();
  for (const w of weeks)
    for (let i = 0; i < 7; i++) {
      const d = addDaysYmd(w, i);
      const list = exceptionsOn(onRules, d).map((x) => ({
        label: x.shift_type ? (shiftTypes.find((t) => t.key === x.shift_type)?.label ?? x.shift_type) : null,
        max: x.max,
      }));
      if (list.length) exceptionsByDate.set(d, list);
    }
  const onDayRule = editable && rules && dayRuleTarget(rules) ? (date: string) => setDialog({ kind: "day-rule", date }) : undefined;
  const unsavedN = diff.ops.length + (orderDraft ? 1 : 0);
  const autoStart = r.from < thisWeek ? thisWeek : r.from;
  const autoWeeks = Math.max(1, Math.round((Date.parse(end) - Date.parse(autoStart)) / 864e5 / 7 + 1 / 7));

  /** 照旧 week-grid.tsx:1217-1235：这一周这个人的班 + 这台浏览器记住的，去重、最多 8 个。 */
  const recentsFor = (emp: number, week: string): RecentShift[] => {
    const end7 = addDaysYmd(week, 7);
    const fromWeek = draft.slots
      .filter((x) => x.employee_id === emp && x.date >= week && x.date < end7)
      .map((x) => ({ type: x.shift_type, start: x.start_time, end: x.end_time }));
    const seen = new Set<string>();
    return [...fromWeek, ...readRecentShifts(emp)]
      .filter((r) => {
        const k = `${r.type}|${r.start}|${r.end}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 8);
  };

  const go = (nextFrom: string, nextCount = count) =>
    afterSave(() => onRange(nextFrom, nextCount));

  /** 已发布周标题条的 Send to confirm（电脑上排开，手机上在 ⋯ 里）。 */
  const sendKey = (w: string) => (
    <button type="button" data-ov-edit data-ov-send={w} className={cn(HR_BTN_CLASS, BTN_XS)} onClick={() => afterSave(() => setDialog({ kind: "send", week: w }))}>
      Send to confirm
    </button>
  );
  /**
   * preview v4：已发布周标题条的「Delete this week's schedule」，白底红字（不是提交键）；只有能改排班的人看到（actions 只在 canEdit 时画）。
   * 这一周页面上没有班 ⇒ 灰掉，悬停字「There are no shifts in this week.」。点了先出确认框。
   */
  const clearKey = (w: string, on: boolean) => {
    const n = draft.slots.filter((s) => weekStartYmd(s.date) === w).length;
    return (
      <button
        type="button"
        data-ov-edit
        data-ov-clear-week={w}
        disabled={!on || n === 0}
        title={n === 0 ? "There are no shifts in this week." : undefined}
        className={cn(
          HR_BTN_CLASS,
          BTN_XS,
          "border-[#fca5a5] text-[#b91c1c] disabled:cursor-not-allowed disabled:opacity-45 night:border-red-400/50 night:text-red-300",
        )}
        onClick={() => setDialog({ kind: "clear-week", week: w })}
      >
        Delete this week&apos;s schedule
      </button>
    );
  };

  const secondary = canEdit ? (
    <>
      <button type="button" className={cn(HR_BTN_CLASS, BTN_SM)} data-ov-edit onClick={() => void openWith("rules")}>
        Rules
      </button>
      {r.can_manage_leave_types ? (
        <button type="button" className={cn(HR_BTN_CLASS, BTN_SM)} data-ov-edit onClick={() => { setMoreOpen(false); setDialog({ kind: "leave-types" }); }}>
          Leave types
        </button>
      ) : null}
      <button type="button" className={cn(HR_BTN_CLASS, BTN_SM)} data-ov-edit onClick={() => void openWith("employees")}>
        Employees
      </button>
      {/* 同旧 /schedule 工具条的单独「+ Add employee」键（SV:1228-1230、2071-2079）。 */}
      <button type="button" className={cn(HR_BTN_CLASS, BTN_SM)} data-ov-edit data-ov-add-employee onClick={() => { setMoreOpen(false); setDialog({ kind: "add-employee" }); }}>
        + Add employee
      </button>
      <button type="button" className={cn(HR_BTN_CLASS, BTN_SM)} data-ov-edit onClick={() => void openWith("settings")}>
        ⚙ Settings
      </button>
      {showShare ? (
        <button type="button" className={cn(HR_BTN_CLASS, BTN_SM)} data-ov-edit onClick={() => afterSave(() => { setMoreOpen(false); setDialog({ kind: "share" }); })}>
          Share with staff
        </button>
      ) : null}
    </>
  ) : null;

  return (
    <div data-schedule-overview="" data-can-edit={canEdit ? "1" : "0"}>
      {banner ? (
        <div
          role="status"
          data-ov-banner
          className={cn(
            "mb-3 flex items-start justify-between gap-2 rounded-[10px] border px-3.5 py-2 text-[13px] whitespace-pre-line",
            banner.tone === "error"
              ? "border-red-400/40 bg-red-500/10 text-red-200"
              : "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
          )}
        >
          <span>{banner.text}</span>
          <button type="button" aria-label="Dismiss" className="cursor-pointer" onClick={() => setBanner(null)}>
            ✕
          </button>
        </div>
      ) : null}

      {roll.running || roll.lines.length ? (
        <div className="mb-3 grid gap-1 text-[12.5px]" data-ov-roll>
          {roll.running ? (
            <span className="text-white/70" data-ov-roll-running>
              Filling empty weeks…
            </span>
          ) : null}
          {roll.lines.map((l, i) =>
            l.tone === "bad" ? (
              <span key={i} role="alert" className="text-[#fca5a5]" data-ov-roll-line="bad">
                {l.text}
              </span>
            ) : (
              <PhoneOneLine
                key={i}
                className={cn("min-w-0", l.tone === "ok" ? "font-semibold text-[#4ade80]" : "text-[#fcd34d]")}
              >
                <span data-ov-roll-line={l.tone}>
                  {l.text}
                  {l.tone === "ok" && roll.week4 && addDaysYmd(r.from, r.weeks * 7) <= roll.week4 ? (
                    <>
                      {" "}
                      <button
                        type="button"
                        data-ov-roll-show4
                        className="cursor-pointer font-normal text-[#93c5fd] underline"
                        onClick={() => go(addDaysYmd(from, 7))}
                      >
                        Show week 4 ›
                      </button>
                    </>
                  ) : null}
                </span>
              </PhoneOneLine>
            ),
          )}
        </div>
      ) : null}

      {notice ? (
        <div role="status" data-ov-publish-notice className="mb-3 flex items-start justify-between gap-2 rounded-[10px] border border-white/15 bg-white/[.04] px-3.5 py-2 text-[13px]">
          <span className="grid gap-0.5">
            {notice.ok ? <span className="text-emerald-300">{notice.ok}</span> : null}
            {notice.unreached ? <span className="text-red-300">{notice.unreached}</span> : null}
            {notice.noContact ? <span className="text-white/60">{notice.noContact}</span> : null}
          </span>
          <button type="button" aria-label="Dismiss" className="cursor-pointer text-white/70" onClick={() => setNotice(null)}>
            ✕
          </button>
        </div>
      ) : null}

      <LeaveRequestsBlock
        requests={blockLeave}
        count={blockCount}
        sectionLabelOf={(x) => {
          const k = otherSectionOf(x);
          return k ? (sect.sections?.find((s) => s.key === k)?.label ?? null) : null;
        }}
        onOpen={openFromBlock}
      />

      <section className={HR_CARD_CLASS}>
        {multiSection ? (
          // G411 样稿 ①：日期那一行上面一条组切换，一次看一组；别的组有等人处理的请假 / 换班请求 ⇒ 红色数字气泡
          // （2026-12-20 leave-prominent L3 B：原来的橙字「· N waiting」换成气泡，数照旧 = 请假 + 换班请求合计）。
          // 有没存的改动先问存不存（同换日期）。手机上占满一行、两个键平分。
          <div
            data-ov-sections
            className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-black/[.08] bg-[#fafaf9] px-3.5 py-2 max-sm:px-2 night:bg-white/[.03]"
          >
            <span className="text-[12px] font-semibold text-[#475569] max-sm:hidden night:text-white/60">Section</span>
            <span role="group" aria-label="Section" className="inline-flex overflow-hidden rounded-[7px] border border-black/20 max-sm:flex max-sm:w-full">
              {(sect.sections ?? []).map((s) => {
                const on = s.key === section;
                const n = on ? 0 : (waiting.get(s.key) ?? 0);
                return (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={on}
                    data-ov-section={s.key}
                    onClick={() => (on ? undefined : afterSave(() => sect.setSection(s.key)))}
                    className={cn(
                      "inline-flex cursor-pointer items-center justify-center gap-1.5 border-l border-black/10 px-3 py-1 text-[12.5px] font-semibold first:border-l-0 max-sm:flex-1 max-sm:py-2",
                      on ? "bg-[#f1f1ef] shadow-[inset_0_-2px_0_#1a1a1a]" : "bg-white",
                    )}
                  >
                    {s.label}
                    <CountBubble count={n} label={`${n} waiting`} data-ov-section-waiting="" />
                  </button>
                );
              })}
            </span>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-2 border-b-[0.5px] border-black/[.08] px-3.5 py-2.5 max-sm:px-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-label="Earlier" className={cn(HR_BTN_CLASS, BTN_SM)} onClick={() => go(addDaysYmd(from, -7))}>
              ‹
            </button>
            <span className="text-[13px] font-bold" data-ov-range>
              {mdy(r.from)} – {mdy(end)}, {end.slice(0, 4)}
            </span>
            <button type="button" aria-label="Later" className={cn(HR_BTN_CLASS, BTN_SM)} onClick={() => go(addDaysYmd(from, 7))}>
              ›
            </button>
            <button type="button" className={cn(HR_BTN_CLASS, BTN_SM, "max-sm:hidden")} onClick={() => go(thisWeek)}>
              Today
            </button>
            <span className="inline-flex overflow-hidden rounded-[7px] border border-black/20" role="group" aria-label="Weeks shown">
              {WEEK_CHOICES.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={count === n}
                  data-ov-weeks={n}
                  onClick={() => go(from, n)}
                  className={cn(
                    "cursor-pointer border-l border-black/10 px-2.5 py-1 text-[12px] font-semibold first:border-l-0",
                    count === n ? "bg-[#f1f1ef] shadow-[inset_0_-2px_0_#1a1a1a]" : "bg-white",
                  )}
                >
                  {n}
                </button>
              ))}
            </span>
            <span className="text-[12px] text-[#475569] max-sm:hidden">weeks</span>
          </div>
          {canEdit ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-ov-edit
                data-ov-autofill
                className={cn(HR_BTN_CLASS, BTN_SM)}
                disabled={!!lost}
                onClick={() => (dirty ? setEditError("Save or discard your changes first, then use Auto-fill.") : void openWith("auto-fill"))}
              >
                Auto-fill
              </button>
              <div className="contents max-sm:hidden">{secondary}</div>
              <div className="relative sm:hidden">
                <button
                  type="button"
                  aria-label="More actions"
                  aria-expanded={moreOpen}
                  data-phone-more
                  className={cn(HR_BTN_CLASS, BTN_SM, "font-bold tracking-[.1em]")}
                  onClick={() => setMoreOpen((v) => !v)}
                >
                  ⋯
                </button>
                {moreOpen ? (
                  <div className="absolute right-0 z-40 mt-1 flex min-w-[180px] flex-col items-stretch gap-1.5 rounded-[10px] border border-black/15 bg-white p-2 shadow-[0_12px_32px_rgba(0,0,0,.25)]">
                    {secondary}
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <span className="text-[12px] text-[#475569]" data-ov-view-only>
              View only · you can approve leave for your team
            </span>
          )}
        </div>

        <AlertBars
          canEdit={canEdit}
          gaps={shownGaps}
          violations={shownViolations}
          changeRequests={changeRequests}
          shiftTypes={shiftTypes}
          isDraftWeek={(d) => weekStatusOf(d) !== "published"}
          onGap={(gap) => setDialog({ kind: "fill", gap })}
          onRule={(v) => {
            const id = v.slot_ids?.[0];
            const el = id != null ? document.querySelector(`[data-ov-shift="${id}"]`) : null;
            el?.scrollIntoView({ behavior: "smooth", block: "center" });
          }}
          onChangeRequest={(request) => afterSave(() => setDialog({ kind: "change-request", request }))}
        />

        {lost ? (
          <div role="alert" data-ov-lost className="mx-3.5 mb-2 flex flex-wrap items-center gap-2.5 rounded-[7px] border border-[#f87171] bg-[#fef2f2] px-2.5 py-[7px] text-[12.5px] text-[#991b1b]">
            <span className="min-w-0 flex-[1_1_240px]">{lost}</span>
            <button type="button" className={BTN_PLAIN} onClick={reloadAfterLost} data-ov-lost-reload>
              Reload
            </button>
          </div>
        ) : editError ? (
          <div role="alert" data-ov-edit-error className="mx-3.5 mb-2 flex flex-wrap items-center gap-2.5 rounded-[7px] border border-[#f87171] bg-[#fef2f2] px-2.5 py-[7px] text-[12.5px] text-[#991b1b]">
            <span className="min-w-0 flex-[1_1_240px]">{editError}</span>
            {/* K2 A：红框里的 Take over 是白键（只打开确认框）。 */}
            {takeOverOf ? (
              <button type="button" className={BTN_PLAIN} onClick={() => setTakingOver(takeOverOf)} data-ov-take-over>
                Take over
              </button>
            ) : null}
          </div>
        ) : null}
        {takingOver ? (
          <TakeOverDialog
            scope="week"
            holder={takingOver.holder}
            take={async (holderSince) => {
              const r = await takeOverScheduleLock(takingOver.week, holderSince, section);
              locks.take(takingOver.week, r.token);
            }}
            reread={() => fetchScheduleLockStatus(takingOver.week, section)}
            onTaken={() => {
              setTakingOver(null);
              setTakeOverOf(null);
              setEditError(null);
              // 对方存过的要看到；有自己没存的改动时不重读（存的时候版本不对会照常提示）。
              if (!dirty) reloadRange();
            }}
            onFree={() => {
              setTakingOver(null);
              setTakeOverOf(null);
              setEditError(null);
            }}
            onClose={() => setTakingOver(null)}
            onUnauthorized={redirectToLogin}
          />
        ) : null}

        {emptySection ? (
          <div
            data-ov-section-empty
            className="mx-3.5 my-3 rounded-[8px] border border-dashed border-black/25 px-3 py-2.5 text-[12.5px] text-[#334155] max-sm:mx-2 night:border-white/25 night:text-white/80"
          >
            <b>No one in {sect.current?.label ?? "this section"} yet.</b>
            {canEdit ? (
              <>
                {" "}
                Click + Add employee to add people to this section.
                {otherLabels.length
                  ? ` To move someone from ${otherLabels.join(" or ")}, open Employees in ${otherLabels.join(" or ")} and change their Section.`
                  : null}
                {!shiftTypes.length ? (
                  <>
                    <br />
                    This section has no rules, no shift types and no working hours yet, so nothing is checked for gaps. Set them up in Rules and ⚙ Settings.
                  </>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
        <div className="grid gap-3 px-3.5 pb-3 max-sm:px-2">
          {(emptySection ? [] : weeks).map((w) => {
            const info = weekInfo(w);
            const published = info?.status === "published";
            const lab = rollLabel(w, thisWeek, published);
            return (
              <WeekBlock
                key={w}
                week={w}
                info={info}
                roll={lab ? { tag: lab.tag, staffSee: lab.staffSee } : undefined}
                note={
                  canEdit && lab?.position === 2 && !published
                    ? weekTwoNote(w, r.change_requests.find((c) => c.week_start === w), today)
                    : undefined
                }
                today={today}
                employees={rowEmployees}
                inactiveIds={inactiveIds}
                meId={meEmployee?.id ?? null}
                onDayRule={onDayRule}
                exceptionsByDate={exceptionsByDate}
                holidays={r.holidays}
                compKind={compKind}
                slots={draft.slots}
                timeOff={draft.timeOff}
                gaps={shownGaps}
                gapCards={gapCards}
                checks={canEdit ? weekChecks(rules, w, draft.slots, r.employees, shiftTypes) : undefined}
                violations={shownViolations.filter(isBlocking)}
                pending={pending}
                shiftTypes={shiftTypes}
                categories={categories}
                canEdit={editable}
                changedKeys={changedKeys}
                marks={slotMarks}
                removed={removedSlots}
                ghosts={ghostSlots}
                onRemove={(key) => void edit(weeksOfSlotChange(draft, key), (d) => deleteSlot(d, key))}
                onTime={(key, anchor) => setTimeEdit({ key, anchor })}
                pendingChanges={published ? pendingByWeek.get(w) : undefined}
                errorKey={errorKey}
                reorder={
                  editable
                    ? {
                        canDrag: (id) => id !== meEmployee?.id && savedActive.includes(id),
                        moved: movedRows,
                        onReorder: handleReorder,
                      }
                    : undefined
                }
                picked={tapToMove ? picked : null}
                onPick={tapToMove ? setPicked : undefined}
                onNote={(key, note) => {
                  const ns = draft.slots.find((x) => x.key === key);
                  if (ns) void edit([weekStartYmd(ns.date)], (d) => editSlot(d, key, { note }));
                }}
                onUndo={(key) => {
                  const orig = base.slots.find((x) => x.key === key);
                  if (orig) void edit([weekStartYmd(orig.date)], (d) => ({ ...d, slots: [...d.slots, orig] }));
                }}
                actions={
                  canEdit ? (
                    <>
                      {/* 50 后半（照旧 SV:2103-2190）：Publish 左边写哪天哪段没人，点了跳到 Day timeline 那一天。 */}
                      <GapSummary
                        gaps={shownGaps.filter((g) => weekStartYmd(g.date) === w)}
                        publishedWithGaps={published && (info?.published_with_gaps ?? true)}
                        hoursOf={hoursOf}
                        byDay={gapsByDay}
                        isAllowed={(g) => isGapAllowed(g, rules)}
                        onJump={(date) => setTimelineJump((j) => ({ date, n: (j?.n ?? 0) + 1 }))}
                      />
                      {published ? (
                        // preview v4 第 1 节：电脑上 Delete this week's schedule / Send to confirm 排在 Publish again 左边；手机上收进 ⋯。
                        <span className="contents max-sm:hidden">
                          {clearKey(w, editable)}
                          {sendKey(w)}
                        </span>
                      ) : null}
                      {canPublish ? (
                        <button
                          type="button"
                          data-ov-edit
                          data-ov-publish={w}
                          className={cn(published ? HR_BTN_CLASS : BTN_BLUE, BTN_XS)}
                          onClick={() => afterSave(() => setDialog({ kind: "publish", week: w, allowGaps: false }))}
                        >
                          {published ? "Publish again" : "Publish"}
                        </button>
                      ) : null}
                      {published ? (
                        <WeekMore week={w}>
                          {sendKey(w)}
                          {clearKey(w, editable)}
                        </WeekMore>
                      ) : null}
                    </>
                  ) : null
                }
                onMove={(key, emp, date) => {
                  const s = draft.slots.find((x) => x.key === key);
                  if (!s || (s.employee_id === emp && s.date === date)) return;
                  void edit(weeksOfSlotChange(draft, key, date), (d) => moveSlot(d, key, emp, date));
                }}
                onShift={(key) => {
                  const s = draft.slots.find((x) => x.key === key);
                  if (s) setDialog({ kind: "shift", key, employeeId: s.employee_id, date: s.date });
                }}
                onCell={(employeeId, date) => setDialog({ kind: "shift", employeeId, date })}
                onLeave={(off) => setDialog({ kind: "leave", employeeId: off.employee_id, date: off.date, existing: off })}
                onPending={(request) => afterSave(() => setDialog({ kind: "leave-request", request }))}
                onFill={(gap) => setDialog({ kind: "fill", gap })}
              />
            );
          })}
        </div>

        {tapToMove && picked != null && draft.slots.some((x) => x.key === picked)
          ? (() => {
              const ps = draft.slots.find((x) => x.key === picked)!;
              return (
                // 对照表 13（照旧 week-grid.tsx:560-566 那句，手机上贴在屏幕底部，选了卡往下滑也看得到）。
                <div
                  data-ov-pick-bar
                  className="fixed inset-x-0 bottom-0 z-[50] flex flex-wrap items-center gap-2 border-t border-sky-200 bg-[#f0f9ff] px-3 py-2 text-[12.5px] text-[#0c4a6e] shadow-[0_-4px_12px_rgba(0,0,0,.12)]"
                >
                  <span className="min-w-0 flex-1">
                    Shift selected ({nameOf(ps.employee_id) ?? "Unassigned"} · {dayLabel(ps.date)}) — tap a cell to move it there, or tap the shift again to cancel.
                  </span>
                  <button
                    type="button"
                    data-ov-pick-edit
                    className={cn(HR_BTN_CLASS, BTN_SM)}
                    onClick={() => {
                      setPicked(null);
                      setDialog({ kind: "shift", key: ps.key, employeeId: ps.employee_id, date: ps.date });
                    }}
                  >
                    Edit shift
                  </button>
                  <button type="button" data-ov-pick-cancel className={cn(HR_BTN_CLASS, BTN_SM)} onClick={() => setPicked(null)}>
                    Cancel
                  </button>
                </div>
              );
            })()
          : null}

        <Legend />

        {canEdit ? (
          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t-[0.5px] border-black/[.08] px-3.5 py-2.5">
            {save.kind === "saving" ? (
              <span className="text-[12px] text-[#475569]">Saving…</span>
            ) : save.kind === "saved" && !dirty ? (
              <span className="text-[12px] font-semibold text-[#15803d]" data-ov-saved>
                ✓ Saved ·{" "}
                {new Date(save.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" })}
              </span>
            ) : save.kind === "error" ? (
              <div ref={saveErrorRef} role="alert" className="text-[12px] font-semibold whitespace-pre-line text-[#b91c1c]" data-ov-save-error>
                {save.text}
                {rejectedLines.length ? <RejectedGapList lines={rejectedLines} /> : null}
                {save.stale ? (
                  <span className="mt-1.5 flex flex-wrap justify-end gap-2">
                    <button type="button" className={cn(HR_BTN_CLASS, BTN_SM)} onClick={discard} data-ov-stale-reload>
                      Reload (drop my changes)
                    </button>
                    <button type="button" className={cn(HR_BTN_CLASS, BTN_SM)} onClick={() => setSave({ kind: "idle" })} data-ov-stale-keep>
                      Keep editing
                    </button>
                  </span>
                ) : null}
              </div>
            ) : null}
            {save.kind !== "error" && save.kind !== "saving" && !gapAck && rejectedLines.length ? (
              // 40（照旧 SV:1848-1860）：红字收起以后（又改了页面），被拒的那几段照样留着，直到下次 Save / Discard。
              <div role="alert" data-save-rejected className="basis-full text-right text-[12px] font-semibold text-[#b91c1c]">
                Your last Save was refused because of these gaps. Fix them, then click Save again.
                <RejectedGapList lines={rejectedLines} />
              </div>
            ) : null}
            {dirty ? (
              <span className="text-[12px] font-semibold text-[#b91c1c]" data-ov-unsaved>
                Not saved yet: {[diff.ops.length ? unsavedSummary(diff.ops) : "", orderDraft ? "staff order changed" : ""].filter(Boolean).join(" · ")}
              </span>
            ) : null}
            {dirty && idleNudge ? (
              <span className="basis-full text-right text-[12px] font-semibold text-[#b91c1c]" data-ov-idle-nudge>
                You haven&apos;t saved for 10 minutes. Click Save to keep your changes; they are not saved automatically.
              </span>
            ) : null}
            <button type="button" className={cn(HR_BTN_CLASS, BTN_SM)} disabled={!dirty || save.kind === "saving" || !!lost} onClick={discard} data-ov-discard>
              Discard
            </button>
            <button
              type="button"
              className={cn(BTN_BLUE, BTN_SM)}
              disabled={!dirty || save.kind === "saving" || !!lost}
              onClick={() => void doSave()}
              data-ov-save
            >
              Save
            </button>
          </div>
        ) : null}
        {gapAck && dirty ? (
          <GapAckDialog
            gaps={gapAck.gaps}
            causeOf={gapCause}
            rules={rules}
            onClose={() => {
              setSave({ kind: "error", text: gapAck.text });
              setGapAck(null);
            }}
            onConfirm={async () => {
              // 存不上（例如这期间规则被关掉）：关框，红字在 Save 旁边（doSave 已经写好后端原话）。
              await doSave(true);
              setGapAck(null);
              return { status: "ok" };
            }}
          />
        ) : null}
      </section>

      {/* 旧 Staff Schedule 的 Responses 卡（对照表 56，同旧页：能改排班 + My schedule 页开着才出）：组件在 responses-cards.tsx。 */}
      {canEdit && pageVisibility.visible("schedule_confirm_page") ? (
        <ResponsesCards
          section={section}
          rules={rules}
          range={r}
          weeks={weeks}
          shiftTypes={shiftTypes}
          beforeEdit={async (w) => {
            if (dirty) {
              setEditError("Save or discard your schedule changes first, then approve or decline the request.");
              return false;
            }
            const res = await locks.ensure([w]);
            if (!res.ok) {
              setEditError(res.detail);
              if (res.busy && res.week) void offerTakeOver(res.week);
              return false;
            }
            return true;
          }}
          onChanged={reloadRange}
          onUnauthorized={redirectToLogin}
        />
      ) : null}

      {/* 旧 Staff Schedule 的 Day timeline（对照表 57 / 58）：组件在 day-timeline-card.tsx。 */}
      <DayTimelineCard
        from={r.from}
        weeks={r.weeks}
        employees={r.employees}
        slots={draft.slots.map(toSlot)}
        gaps={shownGaps}
        settings={settings}
        canEdit={canEdit}
        jump={timelineJump}
        isDateAllowed={(d) => isGapAllowed({ date: d }, rules)}
      />

      <details className={HR_CARD_CLASS} data-how-to-use>
        <summary className="cursor-pointer px-3.5 py-2.5 text-[13px] font-semibold">How to use</summary>
        <ul className="list-disc px-8 pb-3 text-[12.5px]">
          {[
            ...(multiSection ? [howToSections(sect.sections ?? [])] : []),
            ...(canEdit ? [...HOW_TO_USE, ...HOW_TO_USE_ROLL] : HOW_TO_USE_APPROVER),
            ...(canEdit && isSuperAdmin ? HOW_TO_USE_TAKE_OVER : []),
            ...(holidaySettings && sectionCanUseHolidays(section) ? HOW_TO_USE_HOLIDAYS : []),
          ].map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </details>

      {renderDialog()}
      {timeEdit
        ? (() => {
            const ts = draft.slots.find((x) => x.key === timeEdit.key);
            if (!ts) return null;
            const typeLabel = shiftTypes.find((t) => t.key === ts.shift_type)?.label ?? ts.shift_type;
            return (
              <TimeEditPopup
                key={String(ts.key)}
                anchor={timeEdit.anchor}
                title={`${nameOf(ts.employee_id) ?? "Unassigned"} · ${dayLabel(ts.date)} · ${typeLabel}`}
                start={ts.start_time}
                end={ts.end_time}
                onDone={(start, end) => {
                  setTimeEdit(null);
                  // 照旧 schedule-view.tsx:804：改了时间也记进这个人的 Recent。
                  if (ts.employee_id != null) pushRecentShift(ts.employee_id, { type: ts.shift_type, start, end });
                  void edit([weekStartYmd(ts.date)], (d) => editSlot(d, ts.key, { start_time: start, end_time: end }));
                }}
                onClose={() => setTimeEdit(null)}
                tone="light"
              />
            );
          })()
        : null}
    </div>
  );

  function renderDialog() {
    if (!dialog || !range) return null;
    const close = () => setDialog(null);
    switch (dialog.kind) {
      case "shift": {
        const s = dialog.key != null ? draft.slots.find((x) => x.key === dialog.key) : null;
        const w = weekStartYmd(dialog.date);
        return (
          <ShiftDialog
            slot={s}
            date={dialog.date}
            personName={nameOf(dialog.employeeId)}
            shiftTypes={shiftTypes}
            onClose={close}
            weekDays={Array.from({ length: 7 }, (_, i) => addDaysYmd(w, i))}
            recents={dialog.employeeId != null && !s ? recentsFor(dialog.employeeId, w) : []}
            dayHours={settings ? hoursOfSettings(settings)(dialog.date) : null}
            onApply={(v, dates) => {
              close();
              // 照旧（schedule-view.tsx:745 / :804）：加班 / 改班记进这个人的 Recent（这台浏览器）。
              const emp = s ? s.employee_id : dialog.employeeId;
              if (emp != null) pushRecentShift(emp, { type: v.shift_type, start: v.start_time, end: v.end_time });
              if (s) void edit([w], (d) => editSlot(d, s.key, v));
              // 照旧 Add shift：选了几天就加几个班（同一周，都只进草稿，页底 Save 才存）。
              else
                void edit([w], (d) =>
                  dates.reduce((acc, date) => addSlot(acc, { ...v, date, employee_id: dialog.employeeId }), d),
                );
            }}
            onDelete={s ? () => { close(); void edit([w], (d) => deleteSlot(d, s.key)); } : undefined}
            onAddLeave={
              dialog.employeeId != null && !s
                ? () => setDialog({ kind: "leave", employeeId: dialog.employeeId!, date: dialog.date })
                : undefined
            }
          />
        );
      }
      case "leave": {
        const ex = dialog.existing;
        return (
          <AddLeaveDialog
            data={dialogData(true)}
            employeeId={dialog.employeeId}
            date={dialog.date}
            existing={ex ? toOff(ex) : null}
            mode="stage"
            onClose={close}
            onSubmit={(entry) => {
              close();
              void edit([weekStartYmd(entry.date)], (d) => setOff(d, { ...entry, kind_label: null }), {
                leaveOnly: true,
              });
              return null;
            }}
            weekDays={ex ? undefined : Array.from({ length: 7 }, (_, i) => addDaysYmd(weekStartYmd(dialog.date), i))}
            onSubmitMany={(entries) => {
              close();
              // 照旧 Day off「Add N days off」：一次录几天（同一周，进草稿）。
              void edit(
                [weekStartYmd(dialog.date)],
                (d) => entries.reduce((acc, e) => setOff(acc, { ...e, kind_label: null }), d),
                { leaveOnly: true },
              );
              return null;
            }}
            onDelete={
              ex
                ? async () => {
                    close();
                    await edit([weekStartYmd(ex.date)], (d) => deleteOff(d, ex.key), {
                      leaveOnly: true,
                    });
                    return null;
                  }
                : undefined
            }
          />
        );
      }
      case "fill":
        return (
          <FillGapDialog
            data={dialogData(true)}
            gap={dialog.gap}
            onClose={close}
            onStage={(op) => {
              close();
              void edit([weekStartYmd(op.date)], (d) =>
                addSlot(d, {
                  date: op.date,
                  shift_type: op.shift_type,
                  start_time: op.start_time,
                  end_time: op.end_time,
                  employee_id: op.employee_id,
                  note: op.note,
                }),
              );
            }}
          />
        );
      case "leave-request":
        return (
          <LeaveRequestDialog
            data={dialogData(false)}
            request={dialog.request}
            onClose={close}
            onStale={reloadRange}
            onDone={(result) => {
              close();
              setBanner({ tone: "ok", text: result === "approved" ? "Leave approved." : "Leave rejected." });
              reloadRange();
            }}
          />
        );
      case "change-request":
        return (
          <ShiftChangeRequestDialog
            data={dialogData(false)}
            request={dialog.request}
            onClose={close}
            onDone={(result) => {
              close();
              setBanner({ tone: "ok", text: result === "approved" ? "Request approved." : "Request declined." });
              reloadRange();
            }}
          />
        );
      case "rule-box":
        return <RuleBox blocking={dialog.blocking} other={dialog.other} onClose={close} />;
      case "ask-save":
        return (
          <AskSave
            count={unsavedN}
            onCancel={close}
            onDiscard={() => {
              setDraft(base);
              setOrderDraft(null);
              setPicked(null);
              locks.releaseAll();
              setSave({ kind: "idle" });
              const then = dialog.then;
              close();
              then();
            }}
            onSave={async () => {
              const then = dialog.then;
              const ok = await doSave();
              if (ok) {
                close();
                then();
                return;
              }
              // doSave 已经开了 RuleBox（409 rule_violation）就留着，只关还是 ask-save 的框。
              setDialog((d) => (d?.kind === "ask-save" ? null : d));
            }}
          />
        );
      case "publish": {
        const published = weekInfo(dialog.week)?.status === "published";
        const weekGaps = range.gaps.filter((g) => weekStartYmd(g.date) === dialog.week);
        // 列出来的只留今天以后的；发不发 allowGaps 照旧按全部（不改发布行为）。
        const shownWeekGaps = notPastGaps(weekGaps, today);
        // 12-10 Allow gaps（Q4，preview ⑤）：空档全在 Allow gaps 的日子里 ⇒ 能发布的人都按「Got it — Publish」，带 ack_gaps（不要 admin）。
        const allAllowed = weekGaps.length > 0 && weekGaps.every((g) => isGapAllowed(g, rules));
        const pubLabel = published ? "Publish again" : "Publish";
        return (
          <ConfirmDialog
            title={`${pubLabel} the week of ${md(dialog.week)}?`}
            confirmLabel={allAllowed ? `Got it — ${pubLabel}` : `${pubLabel}${shownWeekGaps.length && isAdmin ? " anyway" : ""}`}
            busyLabel="Publishing…"
            submit
            onClose={close}
            onConfirm={() =>
              allAllowed ? doPublish(dialog.week, false, true) : doPublish(dialog.week, weekGaps.length > 0 && isAdmin)
            }
          >
            {shownWeekGaps.length ? (
              <div data-publish-gaps>
                <p>Nobody is scheduled on this part of the week:</p>
                <ul className="mt-1 list-disc pl-5 text-[#b91c1c] night:text-red-300">
                  {shownWeekGaps.map((g, i) => (
                    <li key={i}>
                      <b>{dayLabel(g.date)}</b> · {clockRange(g.start_time, g.end_time)}
                      {allAllowed ? (
                        <span data-publish-gap-allowed className="ml-1 text-[12px] font-semibold text-[#475569] night:text-white/60">
                          allowed
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {allAllowed ? (
                  <p data-publish-gap-ack className="mt-1">
                    These days are covered by {allowRulePhrase(rules, shownWeekGaps.map((g) => g.date))}. Press Got it to publish anyway.
                  </p>
                ) : !isAdmin ? (
                  <p className="mt-1">Fill the gaps first. Only an admin can publish with a gap.</p>
                ) : null}
              </div>
            ) : null}
            <p>
              {published
                ? "People whose shifts or time off changed since the last publish will get a system notification and an email. People who can edit the schedule (except you) get a notice listing the changes. No one else is notified. This can't be undone."
                : "Everyone scheduled this week will get a system notification and an email. This can't be undone."}
              {weekGaps.length ? " Publishing with a gap is written in the Action Log." : ""}
            </p>
            <PublishNotes
              section={section}
              week={dialog.week}
              published={published}
              openLines={
                published
                  ? []
                  : requestsNotPast(range.change_requests.filter((c) => c.week_start === dialog.week).flatMap((c) => c.requests ?? []), today)
                      .filter((x) => x.status === "pending" || x.status === "awaiting_peer")
                      .map((x) => `${x.from.name}: ${requestLine(x, shiftTypes)}`)
              }
            />
            {(() => {
              // 49（照旧 SV:966-970、1693-1704）：这周排了班、名单里没有邮箱的人发布时收不到邮件（只提醒，不拦发布）。
              // 旧后端 range 不带 email（undefined）时不列，免得把所有人都列进来。
              if (published) return null;
              const onWeek = new Set(
                range.slots.filter((s) => weekStartYmd(s.date) === dialog.week).map((s) => s.employee_id),
              );
              const names = range.employees
                .filter((e) => onWeek.has(e.id) && e.email !== undefined && !e.email?.trim())
                .map((e) => e.name);
              if (!names.length) return null;
              return (
                <p
                  data-publish-no-email
                  className="mt-3 rounded-[8px] border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-[#92400e]"
                >
                  {names.length} {names.length === 1 ? "person" : "people"} scheduled this week{" "}
                  {names.length === 1 ? "has" : "have"} no email and won&apos;t be emailed: {names.join(", ")}. Add their email
                  under Employees first.
                </p>
              );
            })()}
          </ConfirmDialog>
        );
      }
      case "clear-week": {
        // preview v4 第 2 节确认框（英文原文照样稿）。只在页面上标删除，Save 才存；数的是页面上这一周现在的班。
        const wk = dialog.week;
        const onWeek = draft.slots.filter((s) => weekStartYmd(s.date) === wk);
        const n = onWeek.length;
        const open = onWeek.filter((s) => s.employee_id == null).length;
        const label = sect.current?.label;
        const shifts = plural(n, "shift", "shifts");
        return (
          <ConfirmDialog
            title={`Delete the ${label ? `${label} ` : ""}schedule for the week of ${mdy(wk)}?`}
            confirmLabel={`Delete ${shifts}`}
            busyLabel="Deleting…"
            danger
            onClose={close}
            onConfirm={async () => {
              const ok = await edit([wk], (d) => clearWeek(d, wk));
              if (!ok) return { status: "error", message: "The shifts were not removed. See the message at the top of the page." };
              setCleared((c) => new Set([...c, wk]));
              close();
              return { status: "ok" };
            }}
          >
            <p data-ov-clear-text>
              This removes all <b>{shifts}</b>
              {open ? ` (including ${open} unassigned)` : ""}
              {label ? ` for ${label}` : ""} from {shortDay(wk)} to {shortDay(addDaysYmd(wk, 6))}. Leave and leave requests stay.
            </p>
            <p>
              The shifts are removed on this page first. Click <b>Save</b> to keep the change, or Discard to undo it.
            </p>
            <p>
              This week is published. Staff keep seeing the old schedule until you click <b>Publish again</b>.
            </p>
          </ConfirmDialog>
        );
      }
      case "send":
        return (
          <SendPanel
            section={section}
            week={dialog.week}
            employees={range.employees}
            answers={new Map((range.change_requests.find((c) => c.week_start === dialog.week)?.people ?? []).map((p) => [p.employee_id, p.answer]))}
            onClose={() => {
              close();
              setSendTick((n) => n + 1); // 周卡上的「Sent to X」跟着更新（A 组 54）
            }}
            onUnauthorized={redirectToLogin}
          />
        );
      case "auto-fill":
        return settings && fullEmployees ? (
          <AutoFillDialog
            section={section}
            publishedToo
            weekStart={autoStart}
            rules={(rules ?? []).filter((x) => x.enabled)}
            employees={fullEmployees}
            settings={settings}
            period={{
              start: autoStart,
              weeks: autoWeeks,
              ctx: { employees: fullEmployees, shiftTypes },
            }}
            onClose={close}
            saveWeeks={saveAutoFill}
            onDone={() => {
              // B 组 31：排出来的只在页面上（草稿），不重读（重读会冲掉草稿）。字照旧 /schedule 的「Put N shifts on this week. Click Save to keep them.」。
              const put = autoFillPut.current;
              autoFillPut.current = null;
              close();
              const n = put?.shifts ?? 0;
              const skipped = put?.leaveSkipped.length
                ? ` Leave not saved because the shift there was kept: ${put.leaveSkipped.join(", ")}. Remove that shift, then add the leave on the schedule.`
                : "";
              setBanner({
                tone: "ok",
                text: `Put ${n} shift${n === 1 ? "" : "s"} on the schedule. Click Save to keep them.${skipped} Nothing is published and nobody was notified.`,
              });
            }}
          />
        ) : null;
      case "rules": {
        // G429：Company holidays 有没存的改动 ⇒ 关之前先问（先选后存）。
        const closeRules = () => (holidaysDirty ? setAskCloseRules(true) : close());
        return fullEmployees && rules ? (
          <Modal titleId="ov-rules" night onDismiss={closeRules} panelClassName="max-h-[92vh] w-full max-w-[980px] overflow-y-auto p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="ov-rules" className="text-[15px] font-bold text-[#1a1a1a] night:text-white">
                Rules
              </h2>
              <button type="button" aria-label="Close" className="cursor-pointer text-[#475569] night:text-white/70" onClick={closeRules}>
                ✕
              </button>
            </div>
            {askCloseRules ? (
              <div data-holidays-ask-close className="mb-3 rounded-[10px] border border-[#eab308] bg-[#fef9c3] p-3 text-[12.5px] text-[#713f12]">
                <p className="mb-2">You have unsaved changes in Company holidays. Close without saving?</p>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" className={cn(HR_BTN_CLASS, BTN_SM)} onClick={() => setAskCloseRules(false)}>
                    Keep editing
                  </button>
                  <button
                    type="button"
                    data-holidays-discard
                    className={cn(HR_BTN_CLASS, BTN_SM)}
                    onClick={() => {
                      setAskCloseRules(false);
                      setHolidaysDirty(false);
                      close();
                    }}
                  >
                    Discard
                  </button>
                </div>
              </div>
            ) : null}
            <RulesView
              onPaper
              sectionLabel={sect.current?.label}
              rules={rules}
              ctx={{ employees: fullEmployees, shiftTypes }}
              canEdit={canEdit}
              onSave={async (next) => {
                const saved = await saveScheduleRules(next, section);
                setRules(saved.rules);
                reloadRange();
                return saved.rules;
              }}
            />
            {holidaySettings && section && sectionCanUseHolidays(section) ? (
              <CompanyHolidaysPanel
                section={section}
                sectionLabel={sect.current?.label ?? "this section"}
                canChange={!!r.can_manage_leave_types}
                canSeeBalances={canEdit}
                settings={holidaySettings}
                categories={categories}
                employees={fullEmployees}
                onDirtyChange={setHolidaysDirty}
                onSaved={(next) => {
                  setHolidaySettings(next);
                  reloadRange();
                }}
              />
            ) : null}
          </Modal>
        ) : null;
      }
      case "leave-types":
        return (
          <LeaveTypesDialog
            shared={!!sect.sections}
            categories={categories}
            onClose={close}
            onSaved={(next) => setCategories(next)}
          />
        );
      case "day-rule":
        return rules && dayRuleTarget(rules) ? (
          <DayRuleDialog
            date={dialog.date}
            rules={rules}
            shiftTypes={settings?.shift_types ?? []}
            onSave={async (next) => {
              const saved = await saveScheduleRules(next, section);
              setRules(saved.rules);
              reloadRange();
              return saved.rules;
            }}
            onClose={close}
          />
        ) : null;
      case "add-employee":
        return (
          <AddEmployeeDialog
            sectionLabel={sect.current?.label}
            onClose={close}
            onSubmit={async (input) => {
              try {
                const created = await addScheduleEmployee(input, section);
                setFullEmployees((prev) => (prev ? [...prev, created] : prev));
                close();
                reloadRange();
                return { status: "ok" };
              } catch (error) {
                if (isStatus(error, 401)) {
                  redirectToLogin();
                  return { status: "redirecting" };
                }
                return { status: "error", message: describeError(error) };
              }
            }}
          />
        );
      case "employees":
        return fullEmployees ? (
          <EmployeesDialog
            employees={fullEmployees}
            section={sect.current ?? undefined}
            sections={sect.sections ?? undefined}
            onClose={() => {
              close();
              reloadRange();
            }}
            onAdd={async (input) => {
              try {
                const created = await addScheduleEmployee(input, section);
                setFullEmployees((prev) => [...(prev ?? []), created]);
                return { status: "ok" };
              } catch (error) {
                if (isStatus(error, 401)) {
                  redirectToLogin();
                  return { status: "redirecting" };
                }
                return { status: "error", message: describeError(error) };
              }
            }}
            onUpdate={async (id, input) => {
              try {
                const updated = await updateScheduleEmployee(id, input);
                // G411 ④：换到别的组 ⇒ 从本组名单拿掉（排班表 reloadRange 时跟着变）。
                const moved = !!section && !!input.section && input.section !== section;
                setFullEmployees((prev) => (moved ? (prev ?? []).filter((e) => e.id !== id) : (prev ?? []).map((e) => (e.id === id ? updated : e))));
                return { status: "ok" };
              } catch (error) {
                // G411 ④：本组本周起还有班 ⇒ 后端 409 has_future_shifts，弹窗里出红框（样稿 ④ 原句）。
                const future = futureShiftsErrorOf(error);
                if (future) return { status: "future_shifts", info: future };
                if (isStatus(error, 401)) {
                  redirectToLogin();
                  return { status: "redirecting" };
                }
                return { status: "error", message: describeError(error) };
              }
            }}
          />
        ) : null;
      case "settings":
        return settings ? (
          <ScheduleSettingsDialog
            settings={settings}
            section={sect.current ?? undefined}
            onRenamed={() => void sect.reload()}
            canChange={r.can_manage_leave_types}
            rules={rules}
            ruleCtx={{ employees: fullEmployees ?? [], shiftTypes }}
            pageDirty={dirty}
            onSaved={(next) => {
              setSettings(next);
              // G427：重读会用库里的班把页面草稿整个换掉（setDraft）⇒ 有没存的班时不重读，免得悄悄丢掉。
              // 这时改时间那一行本来就不发（pageDirty），别的设置等下次 Save / 重读再跟上。
              if (!dirty) reloadRange();
            }}
            onClose={close}
          />
        ) : null;
      case "share":
        return (
          <SharePeriodDialog
            start={autoStart}
            weeks={autoWeeks}
            section={section}
            onClose={close}
            onUnauthorized={redirectToLogin}
          />
        );
    }
  }
}

/**
 * G398：第 2 周（下周）没发布时标题栏下一行写确认发了没有（range change_requests[] 的 sent_at / deadline / empty_draft，
 * 后端 routers/schedule.py:605-606；preview v2 第 4 节）。
 */
function weekTwoNote(
  week: string,
  cr: { sent_at: string | null; deadline?: string | null; empty_draft?: boolean } | undefined,
  today: string,
): string {
  if (cr?.sent_at)
    return `Sent for confirmation ${laStamp(cr.sent_at)}.${cr.deadline ? ` Answers close ${laStamp(cr.deadline)}.` : ""} Publish on Friday.`;
  if (cr?.empty_draft) return "Not sent — the week was empty.";
  const wed = confirmWednesday(week);
  return wed >= today
    ? `Goes out for confirmation ${shortDay(wed)}, 9:00 AM.`
    : `Not sent for confirmation on ${shortDay(wed)}.`;
}

/** 40：被拒的空档逐段一行（照旧 SV RejectedGapList）。 */
function RejectedGapList({ lines }: { lines: string[] }) {
  return (
    <ul data-rejected-gaps className="mt-1 list-disc pl-5 text-left font-normal whitespace-normal">
      {lines.map((line, i) => (
        <li key={i}>{line}</li>
      ))}
    </ul>
  );
}

function Legend() {
  const sw = (cls: string) => <i className={cn("inline-block h-3 w-3.5 rounded-[3px] border", cls)} />;
  return (
    <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 border-t-[0.5px] border-black/[.06] px-3.5 py-2 text-[11.5px] text-[#475569] max-sm:hidden">
      <span className="inline-flex items-center gap-1">{sw("border-yellow-600/40 bg-yellow-100")}Off</span>
      <span className="inline-flex items-center gap-1">{sw("border-yellow-600/60 bg-amber-200")}Leave (all day / hours)</span>
      <span className="inline-flex items-center gap-1">{sw("border-dashed border-amber-600 bg-amber-50")}Leave waiting for approval</span>
      <span className="inline-flex items-center gap-1">{sw("border-orange-600 bg-white outline-2 outline-orange-600")}Rule problem</span>
      <span className="inline-flex items-center gap-1">{sw("border-red-400 bg-red-100")}Gap</span>
      <span className="inline-flex items-center gap-1">{sw("border-dashed border-slate-500 bg-white")}Changed, not saved yet</span>
    </div>
  );
}

/** Q4 A：这次改动造成新的违规 ⇒ 不能存，只有 Back to edit（preview v3 第 2 节「Can’t save: rule problems」）。 */
function RuleBox({
  blocking,
  other,
  onClose,
}: {
  blocking: ScheduleViolation[];
  other: ScheduleViolation[];
  onClose: () => void;
}) {
  return (
    <LeaveDialogShell
      titleId="ov-rule-box"
      title="Can’t save: rule problems"
      onClose={onClose}
      footer={
        <button type="button" className={BTN_PLAIN} onClick={onClose}>
          Back to edit
        </button>
      }
    >
      <div data-ov-rule-problems className="grid gap-2">
        <span className="sr-only">Can’t save: rule problems</span>
        <div>Your changes break these rules:</div>
        <ul className="list-disc pl-[18px] text-[12.5px]">
          {blocking.map((v, i) => (
            <li key={i}>{v.message}</li>
          ))}
        </ul>
        <div className="text-[12.5px] text-[#475569]">
          Change these shifts, then press Save again. Nothing was saved. Problems that were already saved don&apos;t stop
          you saving other changes.
        </div>
        {other.length ? (
          <div className="text-[12px] text-[#475569]">
            Not blocking (shown under Rule problems only):{" "}
            {other.map((v) => v.message).join(" ")}
          </div>
        ) : null}
      </div>
    </LeaveDialogShell>
  );
}

/** 有没存的改动时要换周 / 点请假 / 发布 / 离开页面：先问要不要存。 */
function AskSave({
  count,
  onSave,
  onDiscard,
  onCancel,
}: {
  count: number;
  onSave: () => Promise<void>;
  onDiscard: () => void;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <LeaveDialogShell
      titleId="ov-ask-save"
      title="Save your changes first?"
      onClose={onCancel}
      busy={busy}
      footer={
        <>
          <button type="button" className={BTN_PLAIN} disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={BTN_PLAIN} disabled={busy} onClick={onDiscard} data-ov-ask-discard>
            Don&apos;t save
          </button>
          <button
            type="button"
            className={BTN_BLUE}
            disabled={busy}
            data-ov-ask-save-btn
            onClick={async () => {
              setBusy(true);
              await onSave();
              setBusy(false);
            }}
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div data-ov-ask-save className="text-[13px]">
        You have {count} unsaved {count === 1 ? "change" : "changes"} on the schedule. Save them before you go on?
      </div>
    </LeaveDialogShell>
  );
}

/**
 * 已发布周标题条在手机上的「⋯」（preview v4 第 1 节：手机版统一规则「次要按钮收进 ⋯」）：Send to confirm、Delete this week's schedule。
 * 白卡片上用白底菜单（同工具条的 ⋯）；电脑上不出。点菜单里的键后收起。
 */
function WeekMore({ week, children }: { week: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div ref={ref} className="relative sm:hidden" data-ov-week-more={week}>
      <button
        type="button"
        aria-label="More actions"
        aria-expanded={open}
        data-phone-more
        className={cn(HR_BTN_CLASS, BTN_XS, "font-bold tracking-[.1em]")}
        onClick={() => setOpen((v) => !v)}
      >
        ⋯
      </button>
      {open ? (
        <div
          data-ov-week-more-menu
          onClick={() => setOpen(false)}
          className="absolute right-0 z-40 mt-1 flex min-w-[220px] flex-col items-stretch gap-1.5 rounded-[10px] border border-black/15 bg-white p-2 shadow-[0_12px_32px_rgba(0,0,0,.25)]"
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** 已发布的周：把改过的班单独发给本人确认（Staff Schedule 搬过来的 Send to confirm，接口不变）。 */
function SendPanel({
  week,
  employees,
  answers,
  onClose,
  onUnauthorized,
  section,
}: {
  week: string;
  employees: { id: number; name: string }[];
  /** 这一周周三确认的回应（员工 id → answer）；「accepted」= Looks good，发送会重置（同旧 SV:1595-1597）。 */
  answers: ReadonlyMap<number, string>;
  onClose: () => void;
  onUnauthorized: () => void;
  /** G411 当前组的 key；旧后端 undefined。 */
  section?: string;
}) {
  const [data, setData] = useState<ScheduleWeek | null>(null);
  const [full, setFull] = useState<ScheduleEmployee[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState<number | null>(null);
  const [n, setN] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    Promise.all([fetchScheduleWeek(week, undefined, section), fetchScheduleEmployees(undefined, false, section)])
      .then(([w, list]) => {
        if (!mounted.current) return;
        setData(w);
        setFull(list);
      })
      .catch((e) => {
        if (isStatus(e, 401)) return onUnauthorized();
        if (mounted.current) setError(describeError(e));
      });
    return () => {
      mounted.current = false;
    };
  }, [week, n, onUnauthorized, section]);
  const changes = data?.pending_changes ?? [];
  const sendingEmp = full.find((e) => e.id === sending);
  const sendingChange = changes.find((c) => c.employee_id === sending);
  if (sendingEmp && sendingChange)
    return (
      <SendChangesDialog
        weekStart={week}
        weekLabel={`${md(week)} – ${md(addDaysYmd(week, 6))}, ${week.slice(0, 4)}`}
        employee={sendingEmp}
        change={sendingChange}
        answeredLooksGood={answers.get(sendingEmp.id) === "accepted"}
        onClose={() => setSending(null)}
        onSent={() => setN((x) => x + 1)}
        onUnauthorized={onUnauthorized}
        section={section}
      />
    );
  return (
    <LeaveDialogShell
      titleId="ov-send"
      title={`Send to confirm · week of ${md(week)}`}
      onClose={onClose}
      footer={
        <button type="button" className={BTN_PLAIN} onClick={onClose}>
          Close
        </button>
      }
    >
      {error ? <div role="alert" className="text-[#b91c1c]">{error}</div> : null}
      {!data && !error ? <div className="text-[#475569]">Loading…</div> : null}
      {data && !changes.length ? (
        <div data-ov-send-none>No changes to send. Everyone has the latest schedule for this week.</div>
      ) : null}
      {changes.length ? (
        <ul className="grid gap-1.5" data-ov-send-list>
          {changes.map((c) => (
            <li key={c.employee_id} className="flex flex-wrap items-center justify-between gap-2" data-ov-send-row={c.employee_id}>
              <span className="flex flex-wrap items-center gap-1.5">
                {employees.find((e) => e.id === c.employee_id)?.name ?? `#${c.employee_id}`}
                {/* 同旧 /schedule 每人一行（WG:695-730）：发过 = 淡黄「Sent to X 时间」，没发 = 「N changes」。 */}
                {c.sent_at ? (
                  <span data-ov-sent-tag className="rounded-md bg-[#FAEEDA] px-1.5 py-px text-[11px] whitespace-nowrap text-[#BA7517]">
                    Sent to {employees.find((e) => e.id === c.employee_id)?.name ?? c.name} {sentTime(c.sent_at)}
                  </span>
                ) : (
                  <span data-ov-change-count className="text-[11px] font-semibold whitespace-nowrap text-[#BA7517]">
                    {c.items.length} {c.items.length === 1 ? "change" : "changes"}
                  </span>
                )}
              </span>
              <button type="button" className={BTN_BLUE} onClick={() => setSending(c.employee_id)}>
                {c.sent_at ? "Send again" : "Send to confirm"}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </LeaveDialogShell>
  );
}

/** 一条改班 / 换班请求写成一行（同旧 /schedule 的 responses-card.tsx requestText）。 */
function requestLine(r: ConfirmRequest, shiftTypes: readonly { key: string; label: string }[]): string {
  const type = (k: string | null) => (k ? (shiftTypes.find((t) => t.key === k)?.label ?? k) : "");
  const slot = (s: ConfirmRequest["my_slot"]) => (s ? `${dayLabel(s.date)} ${type(s.shift_type)}` : "");
  const day = (d: string | null) => (d ? dayLabel(d) : "");
  return r.kind === "swap"
    ? `⇄ ${slot(r.my_slot)} ↔ ${r.peer?.name ?? ""}'s ${slot(r.their_slot)}`
    : r.kind === "move"
      ? `→ ${slot(r.my_slot)} to ${day(r.date)}`
      : `+ ${day(r.date)} ${type(r.shift_type)} (extra shift)`;
}

/**
 * 发布框里旧 /schedule 有的两条（SV:1659-1692）：
 * - 第一次 Publish：还没处理完的请求（发布会关掉并告诉本人）；
 * - Publish again：整周没变 ⇒「Nothing has changed since the last publish, so no one will be notified.」
 *   （has_unsent_changes 只在单周 GET weeks/{w} 里有；range 没带，打开时读一次，这一周已经建过、不会新建。）
 */
function PublishNotes({
  week,
  published,
  openLines,
  section,
}: {
  week: string;
  published: boolean;
  openLines: readonly string[];
  /** G411 当前组的 key。 */
  section?: string;
}) {
  const [unsent, setUnsent] = useState<boolean | null>(null);
  useEffect(() => {
    if (!published) return;
    const controller = new AbortController();
    fetchScheduleWeek(week, controller.signal, section)
      .then((w) => {
        if (!controller.signal.aborted) setUnsent(w.has_unsent_changes ?? null);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [week, published, section]);
  const box = "mt-3 rounded-[8px] border border-[#f5d58a] bg-[#fdf6e3] px-3 py-2 text-[13px] text-[#7a5410] night:border-amber-300/30 night:bg-amber-300/10 night:text-amber-100";
  return (
    <>
      {openLines.length ? (
        <div data-publish-open-requests className={box}>
          <p>
            {openLines.length} {openLines.length === 1 ? "request is still open" : "requests are still open"}. Publishing closes{" "}
            {openLines.length === 1 ? "it" : "them"} and tells each person:
          </p>
          <ul className="mt-1 list-disc pl-5">
            {openLines.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {published && unsent === false ? (
        <p data-publish-nothing-changed className="mt-3 font-semibold text-[#BA7517] night:text-amber-200">
          Nothing has changed since the last publish, so no one will be notified.
        </p>
      ) : null}
    </>
  );
}
