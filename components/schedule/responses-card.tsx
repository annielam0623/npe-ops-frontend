"use client";

import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  CARD as LIGHT_SHIFT_CARD,
} from "@/components/hr/schedule-overview/week-block";
import {
  HR_BTN_SAVE_CLASS,
  HR_CARD_CLASS,
  HR_CARD_HEADER_CLASS,
} from "@/components/hr/legacy-ui";
import { DARK_PRIMARY_BUTTON_CLASS } from "@/components/ui/buttons";
import { HowToUse } from "@/components/ui/how-to-use";
import { describeError, isStatus } from "@/lib/api-errors";
import { laToday, shiftYmd } from "@/lib/la-date";
import { requestsNotPast } from "@/lib/schedule-past";
import {
  approveRequest,
  type ConfirmRequest,
  declineRequest,
  fetchWeekConfirmations,
  isUnavailable,
  type RequestSlot,
  type WeekConfirmations,
} from "@/lib/schedule-confirm-api";
import { swapRestProblem } from "@/lib/schedule-swap-rest";
import { ackableGapsOf } from "@/lib/schedule-gap-ack";
import type { Rule } from "@/lib/schedule-engine";
import { GapAckDialog } from "./gap-ack-dialog";
import { shiftColorOf } from "@/lib/schedule-shift-colors";
import { formatRange } from "@/lib/schedule-time";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type {
  ScheduleEmployee,
  ScheduleGap,
  ScheduleShiftType,
  ScheduleSlot,
} from "@/types";

import {
  CARD,
  CARD_HEADER,
  DAY_LABELS,
  MUTED,
  personDotColor,
  shiftCardClass,
} from "./config";
import {
  HistoryError,
  HistoryThread,
  usePersonHistory,
} from "./person-history";

const WHEN = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});
const DEADLINE_FMT = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Los_Angeles",
});

function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : WHEN.format(d);
}

/** ymd 是 weekStart 之后的第几天（0–6）。 */
function shiftDays(weekStart: string, ymd: string): number {
  return Math.round((Date.parse(ymd) - Date.parse(weekStart)) / 86400000);
}

function md(ymd: string): string {
  return `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
}

/** 同线上周表（week-grid.tsx）：130px 人名列 + 7 天。 */
const COLS = "grid-cols-[130px_repeat(7,minmax(118px,1fr))]";
const SMALL_BTN =
  "cursor-pointer rounded-[5px] border px-2 py-px text-[10.5px] font-semibold disabled:opacity-50";

/**
 * 颜色两套：dark = 旧 Staff Schedule 页（原样不动）；light = HR › Schedule 总览的白卡片
 *（2026-12-03 把 Responses 卡搬进总览，对照表 56，「以前的所有功能都必须保留」），night: 是全深色主题下的样子。
 */
const TONES = {
  dark: {
    card: CARD,
    header: CARD_HEADER,
    title: "text-[14px] font-semibold text-white",
    muted: MUTED,
    line: "border-white/10",
    h3: "text-white",
    th: "text-white/55",
    td: "text-white/75",
    warn: "text-amber-200",
    bad: "text-red-300",
    badAlert: "text-red-200",
    good: "text-emerald-300",
    faint: "text-white/50",
    btn: "border-white/40 text-white",
    approveOn: "border-emerald-300 bg-emerald-400/20 text-emerald-200",
    declineOn: "border-red-300 bg-red-400/15 text-red-200",
    save: DARK_PRIMARY_BUTTON_CLASS,
    unsaved: "text-amber-200",
    accepted: "bg-emerald-400/15 text-emerald-300",
    noAnswer: "bg-white/10 text-white/65",
    gridHead: "text-white/90",
    gridSub: "text-white/80",
    nameCell: "bg-[#0b1727] text-white",
    cell: "bg-white/[.03]",
    req: "border-[rgba(250,204,21,.5)] bg-[rgba(253,224,71,.28)] text-[#fde68a]",
    link: "text-sky-300",
    shift: (k: string | null) => shiftCardClass(k),
  },
  light: {
    card: HR_CARD_CLASS,
    header: HR_CARD_HEADER_CLASS,
    title: "text-[13px] font-semibold text-[#1a1a1a] night:text-white/90",
    muted: "text-[#475569] night:text-white/55",
    line: "border-black/[.08] night:border-white/10",
    h3: "text-[#1a1a1a] night:text-white",
    th: "text-[#64748b] night:text-white/55",
    td: "text-[#334155] night:text-white/75",
    warn: "text-[#92400e] night:text-amber-200",
    bad: "text-[#b91c1c] night:text-red-300",
    badAlert: "text-[#b91c1c] night:text-red-200",
    good: "text-[#15803d] night:text-emerald-300",
    faint: "text-[#64748b] night:text-white/50",
    btn: "border-black/25 bg-paper text-[#1a1a1a] night:border-white/40 night:bg-transparent night:text-white",
    approveOn:
      "border-[#15803d] bg-[#dcfce7] text-[#15803d] night:border-emerald-300 night:bg-emerald-400/20 night:text-emerald-200",
    declineOn:
      "border-[#b91c1c] bg-[#fee2e2] text-[#b91c1c] night:border-red-300 night:bg-red-400/15 night:text-red-200",
    save: HR_BTN_SAVE_CLASS,
    // 没存的一律红字（Annie 2026-10-29「成功的用绿色，失败的用红色」；总览的 Not saved yet 也是红字）。
    unsaved: "font-semibold text-[#b91c1c] night:text-red-300",
    accepted:
      "bg-[#dcfce7] text-[#15803d] night:bg-emerald-400/15 night:text-emerald-300",
    noAnswer:
      "bg-black/[.06] text-[#475569] night:bg-white/10 night:text-white/65",
    gridHead: "text-[#1a1a1a] night:text-white/90",
    gridSub: "text-[#475569] night:text-white/80",
    nameCell: "bg-black/[.04] text-[#1a1a1a] night:bg-[#0b1727] night:text-white",
    cell: "bg-black/[.03] night:bg-white/[.03]",
    req: "border-amber-500/70 bg-[#fef3c7] text-[#78350f] night:border-[rgba(250,204,21,.5)] night:bg-[rgba(253,224,71,.28)] night:text-[#fde68a]",
    link: "text-[#1d4ed8] night:text-sky-300",
    shift: (k: string | null) => LIGHT_SHIFT_CARD[shiftColorOf(k)],
  },
};
type Tone = (typeof TONES)["dark"];

/** 还在走的请求：等对方（awaiting_peer）、等排班的人（pending）。 */
const OPEN_STATUSES = new Set(["awaiting_peer", "pending"]);

interface CellCard {
  key: string;
  shiftType: string;
  start: string;
  end: string;
  note: string;
  request?: ConfirmRequest;
}
interface SlotMark {
  ghost?: string;
  split?: { left: string; right: string; request: ConfirmRequest };
}

/**
 * 排班页里的「Responses」（周三确认）。G138 改版（Annie 2026-10-30「动手」，preview
 * https://claude.ai/artifact/X2bdxVr42yXA6CS8FEEiCc ③）：每人的回应 + 每条请求的状态；下面一张同线上周表的表，
 * 请求画成亮黄卡片（改天上、加班）或一分为二的格子（换班「Jing request / Lizzie original」），
 * 等排班的人处理的格子上 Approve / Decline（同意在前，Annie：「一般是accept之前，decline在后」）；
 * 换班还在等对方（awaiting_peer）时只写 Waiting for Lizzie，不能批。
 * 排班的人不收通知，只在这里看（Annie：「排版人和super admin只需要在管理界面看见他们的action就好」）。
 * 接口还没上线（404）、或这一周没发过确认时整块不显示，不报错。
 */
export function ResponsesCard({
  weekStart,
  canEdit,
  employees,
  slots,
  shiftTypes,
  onChanged,
  onUnauthorized,
  beforeEdit,
  onEdited,
  reloadKey = 0,
  onAnswers,
  onOpenRequests,
  published = false,
  tone = "dark",
  section,
  rules,
}: {
  /** 12-10 Allow gaps：这一组的规则（Got it 框写规则名用）；不传 = 写「an Allow gaps rule」。 */
  rules?: readonly Rule[] | null;
  /** G411：读哪一组的回应和记录（不带 = Reservation Team）。 */
  section?: string;
  /** 卡片底色：dark = 旧 Staff Schedule 页（默认）；light = HR › Schedule 总览的白卡片。 */
  tone?: "dark" | "light";
  weekStart: string;
  /**
   * G298 / 前端 142（Annie 2026-11-18「1A 2A 3B 4A 5A 6A，动手」）：已发布的周 = 员工发布后换班。
   * Approve / Decline 先记在页面上，按蓝色 Save 才生效（题 6 A：直接换、不用 Publish again），没存离开要问；
   * 批准前再挡一次晚接早。上面多一张「Swap requests」表（周三确认的人表可能是空的）。
   */
  published?: boolean;
  /**
   * 变了就重拉回应（G217 ef：Send to confirm 发送成功后，原来点 Looks good 的人被后端重置成 No answer；
   * 整周重拉不会重建这张卡，所以要单独通知）。
   */
  reloadKey?: number;
  /**
   * 每次读到回应都报上去：员工 id → answer（没读到 / 没这个功能 = 空表）。
   * 用在 Send to confirm 发送框：这个人当前是 Looks good 时提醒「发送会重置」（Annie 10-30 第 7b 条）。
   */
  onAnswers?: (answers: ReadonlyMap<number, string>) => void;
  /** 每次读到都报上去：还没处理完的请求（一条一行），第一次 Publish 的确认框列出来。 */
  onOpenRequests?: (lines: readonly string[]) => void;
  canEdit: boolean;
  employees: ScheduleEmployee[];
  slots: ScheduleSlot[];
  shiftTypes: ScheduleShiftType[];
  /** Approve 之后要重拉这一周（班变了）。 */
  onChanged: () => void;
  onUnauthorized: () => void;
  /** 动手前先占住这一周（别人在改 ⇒ 返回 false、已弹提示）；没传就不占。 */
  beforeEdit?: () => Promise<boolean>;
  onEdited?: () => void;
}) {
  const t: Tone = TONES[tone];
  const [data, setData] = useState<WeekConfirmations | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  /** Approve / Decline 之后 +1：每行的 History 重读（多了一条处理记录）。 */
  const [historyBump, setHistoryBump] = useState(0);
  /** G298：发布周里点了、还没 Save 的 Approve / Decline。 */
  const [staged, setStaged] = useState<
    ReadonlyMap<number, "approve" | "decline">
  >(new Map());
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [saveErrors, setSaveErrors] = useState<string[]>([]);
  /**
   * 12-10 Allow gaps（preview ⑥）：批了会留下空档、但全在 Allow gaps 的日子里（acknowledgeable）⇒ Got it 框，
   * 按了把这几条带 ack_gaps=true 再批一次。
   */
  const [gapAck, setGapAck] = useState<{
    ids: number[];
    gaps: ScheduleGap[];
    /** 按 Cancel 关框以后才出的红字（框开着时不出，同 preview ③⑥）。 */
    errs: string[];
    /** true = 从暂存 Save 来的（红字进 saveErrors），false = 点了就存的 Approve（红字进 actionError）。 */
    staged: boolean;
  } | null>(null);
  useLeaveGuard(
    staged.size > 0,
    "Your swap approvals haven't been saved. Leave this page anyway?",
  );
  // 换了一周：没存的不带过去。
  useEffect(() => {
    setStaged(new Map());
    setSavedAt(null);
    setSaveErrors([]);
  }, [weekStart]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetchWeekConfirmations(weekStart, signal, section);
        if (signal?.aborted) return;
        // 过去的改班请求不列、不计数（Annie 2026-11-27「P1选A，动手」）；已决定 / 已关的照旧。
        setData({ ...res, requests: requestsNotPast(res.requests ?? [], laToday()) });
        setError(null);
      } catch (e) {
        if (signal?.aborted) return;
        setData(null);
        if (isUnavailable(e)) setError(null);
        else if (isStatus(e, 401)) onUnauthorized();
        else if (isStatus(e, 403)) setError(null);
        else setError(describeError(e));
      }
    },
    [weekStart, onUnauthorized, section],
  );

  useEffect(() => {
    onAnswers?.(
      new Map((data?.people ?? []).map((p) => [p.employee_id, p.answer])),
    );
  }, [data, onAnswers]);

  useEffect(() => {
    const c = new AbortController();
    void load(c.signal);
    return () => c.abort();
  }, [load, reloadKey]);

  const act = useCallback(
    async (id: number, fn: (id: number) => Promise<unknown>) => {
      if (beforeEdit && !(await beforeEdit())) return;
      setBusyId(id);
      setActionError(null);
      try {
        await fn(id);
        onEdited?.();
        setHistoryBump((n) => n + 1);
        await load();
        onChanged();
      } catch (e) {
        if (isStatus(e, 401)) onUnauthorized();
        else {
          const a = fn === approveRequest ? ackableGapsOf(e) : null;
          if (a)
            setGapAck({ ids: [id], gaps: a.gaps, errs: [describeError(e)], staged: false });
          else setActionError(describeError(e));
        }
      } finally {
        setBusyId(null);
      }
    },
    [beforeEdit, onEdited, load, onChanged, onUnauthorized],
  );

  const requestText = useCallback(
    (r: ConfirmRequest) => {
      const slotText = (s: RequestSlot | null) =>
        s
          ? `${DAY_LABELS[shiftDays(weekStart, s.date)] ?? md(s.date)} ${shiftTypes.find((t) => t.key === s.shift_type)?.label ?? s.shift_type}`
          : "";
      const day = (d: string | null) =>
        d ? (DAY_LABELS[shiftDays(weekStart, d)] ?? md(d)) : "";
      const type = (k: string | null) =>
        k ? (shiftTypes.find((t) => t.key === k)?.label ?? k) : "";
      return r.kind === "swap"
        ? `⇄ ${slotText(r.my_slot)} ↔ ${r.peer?.name ?? ""}'s ${slotText(r.their_slot)}`
        : r.kind === "move"
          ? `→ ${slotText(r.my_slot)} to ${day(r.date)}`
          : `+ ${day(r.date)} ${type(r.shift_type)} (extra shift)`;
    },
    [weekStart, shiftTypes],
  );

  useEffect(() => {
    onOpenRequests?.(
      (data?.requests ?? [])
        .filter((r) => OPEN_STATUSES.has(r.status))
        .map((r) => `${r.from.name}: ${requestText(r)}`),
    );
  }, [data, onOpenRequests, requestText]);

  const dates = useMemo(
    () => DAY_LABELS.map((_, i) => shiftYmd(weekStart, i)),
    [weekStart],
  );
  const dayOf = useCallback(
    (ymd: string) => DAY_LABELS[dates.indexOf(ymd)] ?? md(ymd),
    [dates],
  );
  const typeLabel = useCallback(
    (k: string) => shiftTypes.find((t) => t.key === k)?.label ?? k,
    [shiftTypes],
  );

  /** G298：批准前再挡一次晚接早（排班可能中间改过）。只看发布周的换班。 */
  const restFor = useCallback(
    (r: ConfirmRequest): string | null => {
      if (!r.after_publish || r.kind !== "swap" || !r.my_slot || !r.their_slot)
        return null;
      const problem = swapRestProblem(slots, r.my_slot.id, r.their_slot.id, {
        typeLabel,
        dayText: (ymd) => `${dayOf(ymd)} ${md(ymd)}`,
        nameOf: (id) =>
          employees.find((e) => e.id === id)?.name ??
          (r.from.employee_id === id ? r.from.name : (r.peer?.name ?? "")),
      });
      return problem
        ? problem.replace(
            " Pick another day.",
            " Decline it, or change the schedule first.",
          )
        : null;
    },
    [slots, typeLabel, dayOf, employees],
  );

  const view = useMemo(() => {
    if (!data) return null;
    const requests = data.requests ?? [];
    const marks = new Map<number, SlotMark>();
    const extras = new Map<string, CellCard[]>();
    const pushCard = (emp: number, date: string, c: CellCard) => {
      const k = `${emp}|${date}`;
      extras.set(k, [...(extras.get(k) ?? []), c]);
    };
    const fromSlot = (s: RequestSlot) => ({
      shiftType: s.shift_type,
      start: s.start_time,
      end: s.end_time,
    });
    for (const r of requests) {
      if (!OPEN_STATUSES.has(r.status)) continue;
      const who = r.from.name;
      if (r.kind === "swap" && r.my_slot && r.their_slot && r.peer) {
        marks.set(r.my_slot.id, { ghost: `↔ ${r.peer.name}` });
        marks.set(r.their_slot.id, {
          split: {
            left: `${who} request`,
            right: `${r.peer.name} original`,
            request: r,
          },
        });
        pushCard(r.from.employee_id, r.their_slot.date, {
          key: `r${r.id}a`,
          ...fromSlot(r.their_slot),
          note: `↔ from ${r.peer.name}`,
        });
        pushCard(r.peer.employee_id, r.my_slot.date, {
          key: `r${r.id}b`,
          ...fromSlot(r.my_slot),
          note: `↔ from ${who}`,
        });
      } else if (r.kind === "move" && r.my_slot && r.date) {
        marks.set(r.my_slot.id, { ghost: "asked to move" });
        pushCard(r.from.employee_id, r.date, {
          key: `r${r.id}`,
          ...fromSlot(r.my_slot),
          note: `${who} asked · moved from ${dayOf(r.my_slot.date)}`,
          request: r,
        });
      } else if (r.kind === "add" && r.date && r.shift_type) {
        const sample = slots.find((s) => s.shift_type === r.shift_type);
        pushCard(r.from.employee_id, r.date, {
          key: `r${r.id}`,
          shiftType: r.shift_type,
          start: sample?.start_time ?? "",
          end: sample?.end_time ?? "",
          note: `${who} asked · extra shift`,
          request: r,
        });
      }
    }
    // 表里的人：这一周有班的、或提了请求的
    const ids = new Set<number>();
    for (const s of slots) if (s.employee_id != null) ids.add(s.employee_id);
    for (const r of requests)
      if (OPEN_STATUSES.has(r.status)) ids.add(r.from.employee_id);
    const rows = employees.filter((e) => ids.has(e.id));
    const open = requests.filter((r) => OPEN_STATUSES.has(r.status)).length;
    return { requests, marks, extras, rows, open };
  }, [data, slots, employees, dayOf]);

  if (error)
    return (
      <p role="alert" className={cn("text-[12.5px]", t.muted)}>
        Could not load the schedule responses: {error}
      </p>
    );
  if (!data || !view) return null;
  // G298：发布周里有换班请求就要出（周三确认可能没发过、人表是空的）。
  const swaps = published
    ? view.requests.filter((r) => r.kind === "swap" && r.after_publish === true)
    : [];
  if (
    !data.sent_at &&
    data.people.length === 0 &&
    !data.empty_draft &&
    !swaps.length
  )
    return null;

  const deadline = (() => {
    if (!data.deadline) return "";
    const t = Date.parse(data.deadline);
    return Number.isNaN(t) ? data.deadline : DEADLINE_FMT.format(t);
  })();

  const toggle = (id: number, what: "approve" | "decline") => {
    setSavedAt(null);
    setStaged((m) => {
      const n = new Map(m);
      if (n.get(id) === what) n.delete(id);
      else n.set(id, what);
      return n;
    });
  };

  /** G298 Save：逐条调现有的 approve / decline；失败的留着、红字写哪一条。 */
  const save = async () => {
    if (!staged.size || saving) return;
    if (beforeEdit && !(await beforeEdit())) return;
    setSaving(true);
    setSaveErrors([]);
    setSavedAt(null);
    const errs: string[] = [];
    const left = new Map(staged);
    const ack: { ids: number[]; gaps: ScheduleGap[]; errs: string[] } = { ids: [], gaps: [], errs: [] };
    for (const [id, what] of staged) {
      const r = data.requests.find((x) => x.id === id);
      try {
        await (what === "approve" ? approveRequest : declineRequest)(id);
        left.delete(id);
      } catch (e) {
        if (isStatus(e, 401)) {
          setSaving(false);
          onUnauthorized();
          return;
        }
        const line = `${r ? swapLine(r) : `Request ${id}`}: ${describeError(e)}`;
        const a = what === "approve" ? ackableGapsOf(e) : null;
        if (a) {
          ack.ids.push(id);
          ack.gaps.push(...a.gaps);
          ack.errs.push(line);
        } else errs.push(line);
      }
    }
    setStaged(left);
    setSaveErrors(errs);
    if (ack.ids.length) setGapAck({ ...ack, staged: true });
    if (!errs.length && !ack.ids.length) setSavedAt(SAVED_FMT.format(new Date()));
    onEdited?.();
    setHistoryBump((n) => n + 1);
    await load();
    onChanged();
    setSaving(false);
  };

  const sText = (s: RequestSlot | null) =>
    s ? `${dayOf(s.date)} ${md(s.date)} ${typeLabel(s.shift_type)}` : "";
  const swapLine = (r: ConfirmRequest) =>
    `${r.from.name}'s ${sText(r.my_slot)} ⇄ ${r.peer?.name ?? ""}'s ${sText(r.their_slot)}`;

  const stagedButtons = (r: ConfirmRequest) => {
    const st = staged.get(r.id);
    const blocked = restFor(r);
    return (
      <span className="inline-flex shrink-0 gap-1">
        <button
          type="button"
          data-approve={r.id}
          data-staged={st === "approve" ? "1" : undefined}
          disabled={saving || (!!blocked && st !== "approve")}
          title={blocked ?? undefined}
          onClick={() => toggle(r.id, "approve")}
          className={cn(
            SMALL_BTN,
            st === "approve" ? t.approveOn : t.btn,
          )}
        >
          {st === "approve" ? "✓ Approve" : "Approve"}
        </button>
        <button
          type="button"
          data-decline={r.id}
          data-staged={st === "decline" ? "1" : undefined}
          disabled={saving}
          onClick={() => toggle(r.id, "decline")}
          className={cn(
            SMALL_BTN,
            st === "decline" ? t.declineOn : t.btn,
          )}
        >
          {st === "decline" ? "✕ Decline" : "Decline"}
        </button>
      </span>
    );
  };

  const buttons = (r: ConfirmRequest) =>
    canEdit &&
    r.status === "pending" &&
    r.kind === "swap" &&
    r.after_publish === true ? (
      stagedButtons(r)
    ) : canEdit && r.status === "pending" ? (
      <span className="inline-flex shrink-0 gap-1">
        <button
          type="button"
          data-approve={r.id}
          disabled={busyId === r.id}
          onClick={() => void act(r.id, approveRequest)}
          className={cn(SMALL_BTN, "border-[#3b82f6] bg-[#3b82f6] text-white")}
        >
          Approve
        </button>
        <button
          type="button"
          data-decline={r.id}
          disabled={busyId === r.id}
          onClick={() => void act(r.id, declineRequest)}
          className={cn(SMALL_BTN, t.btn)}
        >
          Decline
        </button>
      </span>
    ) : r.status === "awaiting_peer" ? (
      <span className={cn("text-[10.5px] font-semibold", t.warn)}>
        Waiting for {r.peer?.name}
      </span>
    ) : null;

  return (
    <section className={t.card} data-responses>
      <div className={t.header}>
        <h2 className={t.title}>
          Responses · week of {weekStart.slice(5).replace("-", "/")}
        </h2>
        <span className={cn(t.muted, "text-[12px]")} data-responses-meta>
          {data.sent_at ? `Sent ${when(data.sent_at)} · ` : ""}
          {deadline
            ? data.past_deadline
              ? `Deadline passed ${deadline} · `
              : `Answer by ${deadline} · `
            : ""}
          {data.people.length} {data.people.length === 1 ? "person" : "people"}
          {view.open
            ? ` · ${view.open} request${view.open === 1 ? "" : "s"}`
            : ""}
        </span>
      </div>
      {data.empty_draft ? (
        <p className={cn("px-4 pt-3 text-[13px]", t.warn)} data-empty-draft>
          Wednesday&apos;s confirmation wasn&apos;t sent because the draft was
          empty.
        </p>
      ) : null}
      {swaps.length ? (
        <div className={cn("border-b", t.line)} data-swap-requests>
          <h3 className={cn("px-4 pt-3 text-[13px] font-semibold", t.h3)}>
            Swap requests
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-[13px]">
              <thead>
                <tr className={cn("text-left text-[11px] tracking-[.04em] uppercase", t.th)}>
                  <th className={cn("border-b px-3 py-2", t.line)}>Swap</th>
                  <th className={cn("border-b px-3 py-2", t.line)}>Status</th>
                  <th className={cn("border-b px-3 py-2", t.line)}>Asked</th>
                  <th className={cn("border-b px-3 py-2", t.line)}>
                    <span className="sr-only">Approve or decline</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {swaps.map((r) => {
                  const blocked = r.status === "pending" ? restFor(r) : null;
                  return (
                    <tr key={r.id} data-swap-row={r.status} data-swap-id={r.id}>
                      <td className={cn("border-b px-3 py-2", t.line)}>
                        {swapLine(r)}
                      </td>
                      <td className={cn("border-b px-3 py-2", t.line)}>
                        <span className={statusClass(r, t)}>{statusText(r)}</span>
                        {blocked ? (
                          <div
                            role="alert"
                            data-rest-blocked
                            className={cn("mt-0.5 text-[12px] font-semibold", t.bad)}
                          >
                            {blocked}
                          </div>
                        ) : null}
                      </td>
                      <td className={cn("border-b px-3 py-2 text-[12px]", t.line, t.muted)}>
                        {when(r.created_at)}
                      </td>
                      <td className={cn("border-b px-3 py-2", t.line)}>
                        {r.status === "awaiting_peer" ? (
                          <span className={cn("text-[12px]", t.faint)}>
                            Not yours to approve yet
                          </span>
                        ) : (
                          buttons(r)
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {canEdit ? (
            <div className="flex flex-wrap items-center gap-2.5 px-4 py-2.5">
              {staged.size ? (
                <span
                  className={cn("text-[12.5px]", t.unsaved)}
                  data-swap-unsaved
                >
                  {staged.size} change{staged.size === 1 ? "" : "s"}, not saved
                  yet
                </span>
              ) : null}
              {savedAt && !staged.size ? (
                <span
                  role="status"
                  data-swap-saved
                  className={cn("text-[12.5px] font-semibold", t.good)}
                >
                  ✓ Saved · {savedAt}
                </span>
              ) : null}
              <span className="flex-1" />
              <button
                type="button"
                data-swap-save
                disabled={!staged.size || saving}
                onClick={() => void save()}
                className={t.save}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          ) : null}
          {saveErrors.map((e) => (
            <p
              key={e}
              role="alert"
              data-swap-save-error
              className={cn("px-4 pb-2 text-[13px]", t.bad)}
            >
              Not saved: {e}
            </p>
          ))}
        </div>
      ) : null}
      <div
        className={cn(
          "overflow-x-auto",
          published && data.people.length === 0 && "hidden",
        )}
      >
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className={cn("text-left text-[11px] tracking-[.04em] uppercase", t.th)}>
              <th className={cn("border-b px-3 py-2", t.line)}>Person</th>
              <th className={cn("border-b px-3 py-2", t.line)}>Answer</th>
              <th className={cn("border-b px-3 py-2", t.line)}>
                What they asked
              </th>
              {canEdit ? (
                <th className={cn("border-b px-3 py-2", t.line)}>
                  <span className="sr-only">History</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {data.people.map((p) => {
              const mine = view.requests.filter(
                (r) => r.from.employee_id === p.employee_id,
              );
              return (
                <ResponseRow
                  key={p.employee_id}
                  weekStart={weekStart}
                  employeeId={p.employee_id}
                  name={p.name}
                  historyCount={p.history_count}
                  withHistory={canEdit}
                  shiftLabel={typeLabel}
                  onUnauthorized={onUnauthorized}
                  reloadKey={reloadKey + historyBump}
                  section={section}
                  t={t}
                >
                  <td className={cn("border-b px-3 py-2", t.line)}>
                    {p.name}
                  </td>
                  <td className={cn("border-b px-3 py-2", t.line)}>
                    {p.answer === "accepted" ? (
                      <span className={cn("rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold", t.accepted)}>
                        Accepted
                      </span>
                    ) : p.answer === "wants_changes" ? (
                      <span className="rounded-full bg-[#fcd34d] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#1c1400]">
                        Wants changes
                      </span>
                    ) : p.answer === "counted_accepted" ? (
                      <span className={cn("text-[12px]", t.muted)}>
                        No answer — counted as Looks good
                      </span>
                    ) : (
                      <span className={cn("rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold", t.noAnswer)}>
                        No answer yet
                      </span>
                    )}{" "}
                    <span className={cn("text-[12px]", t.muted)}>
                      {when(p.answered_at)}
                    </span>
                  </td>
                  <td className={cn("border-b px-3 py-2", t.line, t.td)}>
                    {mine.length
                      ? mine.map((r) => (
                          <div key={r.id} data-asked={r.status}>
                            {requestText(r)}:{" "}
                            <span className={statusClass(r, t)}>
                              {statusText(r)}
                            </span>
                          </div>
                        ))
                      : "—"}
                  </td>
                </ResponseRow>
              );
            })}
          </tbody>
        </table>
      </div>
      {actionError ? (
        <p role="alert" className={cn("px-4 pb-2 text-[13px]", t.badAlert)}>
          {actionError}
        </p>
      ) : null}
      {view.open ? (
        <div className="overflow-x-auto p-3" data-responses-grid>
          <div className={cn("grid min-w-[960px] gap-[2px]", COLS)}>
            <div className={cn("pb-1.5 pl-2 text-[11px] font-bold tracking-[.06em] uppercase", t.gridHead)}>
              Staff
            </div>
            {dates.map((d, i) => (
              <div
                key={d}
                className={cn("pb-1.5 text-center text-[11px] font-bold tracking-[.06em] uppercase", t.gridHead)}
              >
                {DAY_LABELS[i]}
                <small className={cn("block font-mono text-[10px] tracking-normal", t.gridSub)}>
                  {md(d)}
                </small>
              </div>
            ))}
            {view.rows.map((e) => (
              <ResponsesRow
                key={e.id}
                employee={e}
                dates={dates}
                slots={slots}
                marks={view.marks}
                extras={view.extras}
                typeLabel={typeLabel}
                buttons={buttons}
                t={t}
              />
            ))}
          </div>
        </div>
      ) : null}
      {swaps.length ? (
        <div className="px-4 pb-3">
          <HowToUse
            dark={tone === "dark"}
            title="How to use — Swap requests"
            items={[
              "Swaps your staff asked for in published weeks show here and as yellow split cells on the table below.",
              '"Waiting for (name)" means the coworker hasn\'t answered yet. You can approve only after they agree.',
              "Press Approve or Decline, then press Save. Nothing changes until you save. Saving swaps the two shifts in the published week (no Publish again), and both people are told.",
              "A Close shift can't be followed by an Open or Morning shift the next day. A swap that would do that can't be approved.",
            ]}
          />
        </div>
      ) : null}
      {gapAck ? (
        <GapAckDialog
          title="Approving this change leaves a gap in coverage"
          gaps={gapAck.gaps}
          rules={rules}
          action="approve it"
          busyLabel="Approving…"
          onClose={() => {
            if (gapAck.staged) setSaveErrors((x) => [...x, ...gapAck.errs]);
            else setActionError(gapAck.errs.join("\n"));
            setGapAck(null);
          }}
          onConfirm={async () => {
            const errs: string[] = [];
            const done: number[] = [];
            for (const id of gapAck.ids) {
              try {
                await approveRequest(id, true);
                done.push(id);
              } catch (e) {
                if (isStatus(e, 401)) {
                  onUnauthorized();
                  return { status: "redirecting" };
                }
                const r = data.requests.find((x) => x.id === id);
                errs.push(
                  `${r ? swapLine(r) : `Request ${id}`}: ${describeError(e)}`,
                );
              }
            }
            setGapAck(null);
            if (gapAck.staged) {
              // 同一次 Save 里别的失败（不能放行的）照旧留着，加上这次还失败的。
              const all = [...saveErrors, ...errs];
              setSaveErrors(all);
              if (!all.length) setSavedAt(SAVED_FMT.format(new Date()));
            } else setActionError(errs.length ? errs.join("\n") : null);
            setStaged((m) => {
              const n = new Map(m);
              for (const id of done) n.delete(id);
              return n;
            });
            onEdited?.();
            setHistoryBump((n) => n + 1);
            await load();
            onChanged();
            return { status: "ok" };
          }}
        />
      ) : null}
    </section>
  );
}

const SAVED_FMT = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Los_Angeles",
});

function ResponsesRow({
  employee,
  dates,
  slots,
  marks,
  extras,
  typeLabel,
  buttons,
  t,
}: {
  t: Tone;
  employee: ScheduleEmployee;
  dates: string[];
  slots: ScheduleSlot[];
  marks: Map<number, SlotMark>;
  extras: Map<string, CellCard[]>;
  typeLabel: (k: string) => string;
  buttons: (r: ConfirmRequest) => ReactNode;
}) {
  return (
    <>
      <div className={cn("flex items-center gap-[7px] rounded-[6px] p-2 text-[16px] font-bold", t.nameCell)}>
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ background: personDotColor(employee.id) }}
        />
        {employee.name}
      </div>
      {dates.map((date) => {
        const own = slots.filter(
          (s) => s.employee_id === employee.id && s.date === date,
        );
        const extra = extras.get(`${employee.id}|${date}`) ?? [];
        return (
          <div
            key={date}
            data-rcell={`${employee.id}|${date}`}
            className={cn("flex min-h-16 flex-col gap-[3px] rounded-[6px] p-[3px]", t.cell)}
          >
            {own.map((s) => {
              const m = marks.get(s.id);
              const label = typeLabel(s.shift_type);
              if (m?.split)
                return (
                  <div
                    key={s.id}
                    className="flex flex-1 flex-col gap-[3px]"
                    data-split={m.split.request.id}
                  >
                    <div className="grid flex-1 grid-cols-2 gap-[3px]">
                      <div
                        className={cn(
                          "flex flex-col justify-center rounded-[6px] border px-1.5 py-1",
                          t.req,
                        )}
                      >
                        <small className="text-[10px] font-bold">
                          {m.split.left}
                        </small>
                        <b className="text-[12px]">{label}</b>
                      </div>
                      <div
                        className={cn(
                          "flex flex-col justify-center rounded-[6px] border px-1.5 py-1",
                          t.shift(s.shift_type),
                        )}
                      >
                        <small className="text-[10px] font-bold">
                          {m.split.right}
                        </small>
                        <b className="text-[12px]">{label}</b>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-1">
                      {m.split.request.status === "pending" ? (
                        <span className={cn("text-[10.5px] font-semibold", t.good)}>
                          {m.split.request.peer_timed_out
                            ? `${m.split.request.peer?.name} didn't reply`
                            : `${m.split.request.peer?.name} agreed`}
                        </span>
                      ) : null}
                      {buttons(m.split.request)}
                    </div>
                  </div>
                );
              return (
                <div
                  key={s.id}
                  className={cn(
                    "flex flex-1 flex-col justify-center gap-px rounded-[6px] border px-2 py-1",
                    t.shift(s.shift_type),
                    m?.ghost && "border-dashed opacity-40",
                  )}
                >
                  <b className="text-[12.5px]">{label}</b>
                  <span className="font-mono text-[10.5px]">
                    {formatRange(s.start_time, s.end_time)}
                  </span>
                  {m?.ghost ? (
                    <small className="text-[10px] font-bold">{m.ghost}</small>
                  ) : null}
                </div>
              );
            })}
            {extra.map((c) => (
              <div key={c.key} className="flex flex-1 flex-col gap-[3px]">
                <div
                  data-req-card={c.request?.status ?? "swap"}
                  className={cn(
                    "flex flex-1 flex-col justify-center gap-px rounded-[6px] border px-2 py-1",
                    t.req,
                  )}
                >
                  <b className="text-[12.5px]">{typeLabel(c.shiftType)}</b>
                  <span className="font-mono text-[10.5px]">
                    {formatRange(c.start, c.end)}
                  </span>
                  <small className="text-[10px] font-bold">{c.note}</small>
                </div>
                {c.request ? (
                  <div className="flex justify-center">
                    {buttons(c.request)}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        );
      })}
    </>
  );
}

function statusText(r: ConfirmRequest): string {
  const peer = r.peer?.name ?? "";
  switch (r.status) {
    case "awaiting_peer":
      return `Waiting for ${peer}`;
    case "pending":
      if (r.kind !== "swap") return "Waiting for you";
      return r.peer_timed_out
        ? `${peer} didn't reply — waiting for you`
        : `${peer} agreed — waiting for you`;
    case "approved":
      return "Approved";
    case "declined":
      return "Declined";
    case "peer_declined":
      return `${peer} declined`;
    case "withdrawn":
      return `${r.from.name} withdrew it`;
    case "closed":
      return r.closed_reason === "week_started"
        ? "Closed: the week started"
        : r.closed_reason === "other_swap"
          ? "Closed: one of the shifts was swapped with someone else"
          : r.closed_reason === "shift_removed"
            ? "Closed: a shift in this swap was removed from the schedule"
            : "Closed when published";
  }
}

function statusClass(r: ConfirmRequest, t: Tone): string {
  if (r.status === "approved") return cn("font-semibold", t.good);
  if (r.status === "declined" || r.status === "peer_declined")
    return cn("font-semibold", t.bad);
  if (r.status === "closed" || r.status === "withdrawn") return t.faint;
  return cn("font-semibold", t.warn);
}

/**
 * Responses 卡上的一行，后面一个「History (N)」（往来记录位置 B，Annie 2026-10-30「动手」）：点开在下面一整行展开，再点收起。
 * 只给能改排班的人（后端要 schedule.edit；403 / 404 就不出这个键）。
 */
function ResponseRow({
  weekStart,
  employeeId,
  name,
  historyCount,
  withHistory,
  shiftLabel,
  onUnauthorized,
  reloadKey,
  children,
  t,
  section,
}: {
  t: Tone;
  section?: string;
  weekStart: string;
  employeeId: number;
  name: string;
  /** 后端 confirmations 每行带的条数：有就直接显示，点开 History 才读这个人的记录（Annie 2026-10-31 嫌页面慢）。 */
  historyCount?: number;
  withHistory: boolean;
  shiftLabel: (key: string) => string;
  onUnauthorized: () => void;
  reloadKey: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // 有 history_count：点开才读；旧后端没带：照旧一进来就读，用来算 N。
  const counted = typeof historyCount === "number";
  const state = usePersonHistory(
    weekStart,
    employeeId,
    onUnauthorized,
    withHistory && (!counted || open),
    reloadKey,
    section,
  );
  const show = withHistory && state.kind !== "hidden";
  const n = counted
    ? open && state.kind === "ready"
      ? state.events.length
      : historyCount
    : state.kind === "ready"
      ? state.events.length
      : null;
  return (
    <>
      <tr data-response={employeeId}>
        {children}
        {withHistory ? (
          <td className={cn("border-b px-3 py-2 text-right whitespace-nowrap", t.line)}>
            {show && (counted || state.kind !== "loading") ? (
              <button
                type="button"
                data-history-toggle={employeeId}
                aria-expanded={open}
                onClick={() => setOpen((o) => !o)}
                className={cn("cursor-pointer text-[12.5px] underline", t.link)}
              >
                {open
                  ? "Hide history"
                  : `History${n === null ? "" : ` (${n})`}`}
              </button>
            ) : null}
          </td>
        ) : null}
      </tr>
      {show && open ? (
        <tr data-history-row={employeeId}>
          <td colSpan={4} className={cn("border-b px-3 pb-3", t.line)}>
            {state.kind === "error" ? (
              <HistoryError message={state.message} />
            ) : state.kind === "ready" ? (
              <HistoryThread
                name={name}
                weekStart={weekStart}
                events={state.events}
                shiftLabel={shiftLabel}
              />
            ) : null}
          </td>
        </tr>
      ) : null}
    </>
  );
}
