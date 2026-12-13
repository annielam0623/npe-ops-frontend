"use client";

import type { CSSProperties, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import { holidayByDate, type HolidayDay, holidayLabel } from "@/lib/holiday-comp-api";
import { clock, clockRange } from "@/lib/schedule-leave";
import type { LeaveCategory, OverviewLeaveRequest } from "@/lib/schedule-leave-api";
import { leaveCategoryLabel } from "@/lib/schedule-leave-api";
import { shiftColorOf, type ShiftColor } from "@/lib/schedule-shift-colors";
import { cn } from "@/lib/utils";
import { sentTime } from "@/components/schedule/send-changes-dialog";
import type { ScheduleGap, SchedulePendingChange, ScheduleShiftType, ScheduleViolation } from "@/types";
import type { OverviewEmployee, OverviewWeekInfo } from "@/types/schedule-overview";

import { gapSentence } from "@/components/schedule/week-draft";

import type { DraftOff, DraftSlot, Key } from "./draft";
import type { WeekChecks } from "./week-checks";

/*
 * 一周一块（N2，Annie：「就像现在的schedule example里那样一周周地竖排下来就好了。当半屏时就缩小时间的显示就好了」）。
 * 样子照 components/hr/schedule-example.tsx:120-151 的周卡 + preview v3 第 1 节：名字列 + Sun–Sat，每格班名 + 完整时间。
 * 半屏：时间一行，卡片窄了字跟着缩，最小 6px（同 Staff Schedule week-grid.tsx:1045 的 --tlen 做法）；
 * 手机（< 640px）：块里左右滑、名字列固定。
 */

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/**
 * 白卡片上的班次颜色：莫兰蒂色板（Annie 2026-11-27「颜色选莫兰蒂。其他同意推荐，动手」，preview LSBzjLDAiXpcYKEjryb2Ax 色板 B）。
 * 同 Dashboard 每个班的色调，调灰、调淡给白底用；底 / 边框 / 字照 preview 色值表，字对底都 ≥ 4.5:1。
 * 只改这一页（C3 A）：Dashboard、My schedule、旧周表（components/schedule/config.ts）不动。
 */
export const CARD: Record<ShiftColor, string> = {
  open: "border-[#8fa894] bg-[#d5e0d6] text-[#2f4634]",
  mid: "border-[#8aa0b4] bg-[#d3dde6] text-[#2b3e50]",
  close: "border-[#a08fb0] bg-[#ddd5e3] text-[#43345a]",
  amber: "border-[#b9a26a] bg-[#ebe0c4] text-[#5a4718]",
  rose: "border-[#b48a8c] bg-[#ead3d3] text-[#5c2f33]",
  teal: "border-[#82a8a0] bg-[#cfe0dc] text-[#284844]",
  orange: "border-[#b8916f] bg-[#ead8c8] text-[#5a3a1f]",
  grey: "border-[#a3a39c] bg-[#e1e1de] text-[#3a3a36]",
};

/* Off / 整天请假 / 按小时请假：同一种莫兰蒂黄（preview 色板 B）；等批的虚线框、违规橙框、空档红字照旧。 */
const OFF_CLS =
  "flex flex-1 items-center rounded-[6px] border border-[#bfae6a] bg-[#ece6c6] px-2 py-1 text-[12.5px] leading-tight font-bold text-[#4f4416]";
/* 12-10 Annie「假日那格标清楚是什么假日」：公司假日没班、没请假的格子写假日名（淡红底、玫瑰红字，同日期栏）。 */
const HOL_CLS =
  "flex flex-1 items-center rounded-[6px] border border-[#fda4af] bg-[#ffe4e6] px-2 py-1 text-[12px] leading-tight font-bold text-[#be123c]";
const LEAVE_CLS =
  "flex flex-1 flex-col justify-center rounded-[6px] border border-[#a89550] bg-[#e3d7a4] px-2 py-1 text-[12.5px] leading-tight font-extrabold text-[#4a3d0f]";
const PEND_CLS =
  "flex flex-1 flex-col justify-center rounded-[6px] border-[1.5px] border-dashed border-amber-600 bg-amber-50 px-2 py-1 text-[11px] leading-tight font-bold text-amber-800";

export function addDaysYmd(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
/** 51：发布时间，同旧 /schedule 写法（en-US、洛杉矶时间，如「12/3/2026, 6:02:00 PM」）；读不出就不写。 */
export function publishedAt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-US", { timeZone: "America/Los_Angeles" });
}
export const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;

export interface WeekBlockProps {
  week: string;
  info: OverviewWeekInfo | undefined;
  today: string;
  /** 已排好：自己那一行在最前（同旧 /schedule SV:549-553）。 */
  employees: OverviewEmployee[];
  /** G435：停用的人的员工 id（名单停用 + 账号停用，overview-view inactiveIdsOf）；没传 = 只看 is_active。 */
  inactiveIds?: ReadonlySet<number>;
  /** 当前登录的人对应哪个员工：那一行高亮（同旧 WG:644）。 */
  meId?: number | null;
  /** 有 Max people 规则、能改时：点列头日期开单日例外（同旧 WG:366）。 */
  onDayRule?: (date: string) => void;
  /** 每天的单日 / 日期段例外：列头灰字「max 2 today」。 */
  exceptionsByDate?: ReadonlyMap<string, { label: string | null; max: number }[]>;
  /** G429：公司假日（用公司假日的组才有；Res team / 老后端没有）：日期下玫瑰色假日名 + 整列淡玫瑰底（preview v1 第 2 节）。 */
  holidays?: readonly HolidayDay[];
  /** G429：调休类别（这一组用公司假日时）：那种假的卡片玫瑰色。 */
  compKind?: string | null;
  slots: DraftSlot[];
  timeOff: DraftOff[];
  gaps: ScheduleGap[];
  /** 17（照旧 week-grid.tsx:977-978、1055-1062）：这次改动新造成的空档，记在造成它的卡上（红框 + 「This leaves a … gap」）。 */
  gapCards?: ReadonlyMap<Key, ScheduleGap[]>;
  /** 26 / 23（照旧 rule-checks.ts，week-checks.ts）：超人数上限的日子 / 卡，超每周工时的人。只给能改排班的人传。 */
  checks?: WeekChecks;
  violations: ScheduleViolation[];
  pending: OverviewLeaveRequest[];
  shiftTypes: ScheduleShiftType[];
  categories: LeaveCategory[];
  canEdit: boolean;
  /** 草稿里改过的班 / 假（虚线边）。 */
  changedKeys: ReadonlySet<Key>;
  /** 周标题条右边（Publish / Send to confirm）。 */
  actions?: ReactNode;
  /** G398：本周起四周的「Week 1 · This week」小标签 + 员工那边看到什么（staff see: …）。 */
  roll?: { tag: string; staffSee: string };
  /** G398：标题栏下一行（第 2 周确认发了没有）。 */
  note?: string;
  onMove: (key: Key, employeeId: number | null, date: string) => void;
  onShift: (key: Key) => void;
  onCell: (employeeId: number | null, date: string) => void;
  onLeave: (off: DraftOff) => void;
  onPending: (r: OverviewLeaveRequest) => void;
  onFill: (gap: ScheduleGap) => void;
  /**
   * Annie 2026-12-03「以前的所有功能都必须保留」（61 对照表 A 组 10 / 14，照旧 week-grid.tsx:883-892、985-1023）：
   * marks = 没存的改动写在卡片右上角（new / moved / time / note）；removed = 草稿里删掉的班（灰着、划线、可以 Undo）；
   * ghosts = 挪走的班在原来那格留一个虚线影子。
   */
  marks?: ReadonlyMap<Key, string[]>;
  removed?: DraftSlot[];
  ghosts?: DraftSlot[];
  onRemove?: (key: Key) => void;
  onUndo?: (key: Key) => void;
  /** A 组 9（照旧 week-grid 的 onStartEdit）：点卡片上的时间 ⇒ 贴着卡片的改时间小窗（time-edit-popup.tsx）。 */
  onTime?: (key: Key, anchor: HTMLElement | null) => void;
  /** A 组 8（照旧 week-grid.tsx:1068-1193）：卡片上直接改备注；null = 删掉备注。只改草稿，页底 Save 才存。 */
  onNote?: (key: Key, note: string | null) => void;
  /**
   * A 组 54（照旧 week-grid.tsx:695-730、:759-793，同 61 的 Send to confirm 弹窗 8c09f52e，读同一份 GET /api/schedule/weeks/{week} 的 pending_changes）：
   * 已发布的周，每人名字下面写「N changes」或淡黄「Sent to X 时间」；改过、还没发给本人确认的格子加琥珀框。
   */
  pendingChanges?: SchedulePendingChange[];
  /** A 组 15：上次 Save 后端 400 op_index 指出的那张卡：标红（照旧 week-grid 的 error）。 */
  errorKey?: Key | null;
  /**
   * 对照表 20（照旧 schedule-view.tsx:561-605、week-grid.tsx:459-492 / 583-670）：拖名字格左边的 ⠿ 排员工顺序，
   * 放下前后画蓝线；拖过还没存的行琥珀框。只给能改排班的人；自己那一行固定最上面、不拖也不当落点；手机上不拖（旧题 ⑤A）。
   */
  reorder?: {
    canDrag: (id: number) => boolean;
    moved: ReadonlySet<number>;
    onReorder: (dragId: number, targetId: number, after: boolean) => void;
  };
  /**
   * 对照表 13（照旧 week-grid.tsx:194-206、:560-566 的点选换人；12-03 交接定只在手机上）：
   * 传了 onPick ⇒ 手机点选模式：点卡片 = 选中 / 再点取消；选中后点格子 = 挪到那一格（同拖）。电脑上不传，点卡片照旧开弹窗。
   */
  picked?: Key | null;
  onPick?: (key: Key | null) => void;
}

/** 拖员工行用的 dataTransfer 类型（跟拖班的 text/x-ov-slot 分开，格子不接它）。 */
const ROW_MIME = "text/x-ov-row";

export function WeekBlock(p: WeekBlockProps) {
  const dates = DAYS.map((_, i) => addDaysYmd(p.week, i));
  const holidayOf = holidayByDate(p.holidays as HolidayDay[] | undefined);
  const [over, setOver] = useState<string | null>(null);
  const [noting, setNoting] = useState<Key | null>(null);
  // 20：正拖着哪一行、放下落在哪一行的前 / 后（蓝线）。
  const [rowDrag, setRowDrag] = useState<number | null>(null);
  const [rowDrop, setRowDrop] = useState<{ id: number; after: boolean } | null>(null);
  const changeOf = (emp: number) => p.pendingChanges?.find((c) => c.employee_id === emp);
  const changedCell = (emp: number | null, date: string) =>
    emp != null && !!changeOf(emp)?.items.some((i) => i.date === date);
  const inWeek = (d: string) => d >= dates[0] && d <= dates[6];
  const slots = p.slots.filter((s) => inWeek(s.date));
  const people = p.employees.filter(
    (e) => e.is_active || slots.some((s) => s.employee_id === e.id),
  );
  const unassigned = slots.filter((s) => s.employee_id == null);
  const gaps = p.gaps.filter((g) => inWeek(g.date));
  const badSlots = new Map<Key, string[]>();
  for (const v of p.violations)
    for (const id of v.slot_ids ?? []) badSlots.set(id, [...(badSlots.get(id) ?? []), v.message]);
  // 22（照旧 week-grid.tsx:187-192、679-685、970）：不算人头的人（不含测试的人，他们有 Test 标签）只给能改排班的人标，卡片变淡。
  const notCounted = new Set(
    p.canEdit ? p.employees.filter((e) => !e.is_test && e.counts_for_coverage === false).map((e) => e.id) : [],
  );
  // G435（preview VadCGNZF8VWYFMfSDoD6Cj 第 3 节）：停用的人（名单停用）留在已发布周里的班——卡片红框 +「Deactivated — reassign」，
  // 不算覆盖（overview-view 的 skip 里也排除了）。名单停用看员工的 is_active；账号停用看 range 班上的 employee_inactive（后端 490c2910，
  // overview-view 的 inactiveIdsOf 汇成 inactiveIds 传进来）。灰行「(deactivated)」同周视图只看名单 is_active（账号停用的人名单还在职，行不变灰）。
  const inactive = new Set([...p.employees.filter((e) => !e.is_active).map((e) => e.id), ...(p.inactiveIds ?? [])]);
  const label = (k: string) => p.shiftTypes.find((t) => t.key === k)?.label ?? k;
  const catLabel = (o: DraftOff) => o.kind_label || leaveCategoryLabel(p.categories, o.kind);
  const status = p.info?.status ?? "draft";
  // 后端 51f92354 range 每周加的两个字段（契约 docs/interfaces/hr-schedule-range-fields-2026-12-03.md）；没带 = 不显示。
  const weekMeta = (p.info ?? {}) as { published_at?: string | null; has_unsent_changes?: boolean };

  const drop = (emp: number | null, date: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!p.canEdit || e.dataTransfer.types.includes(ROW_MIME)) return;
      e.preventDefault();
      setOver(`${emp}|${date}`);
    },
    onDragLeave: () => setOver(null),
    onDrop: (e: React.DragEvent) => {
      if (!p.canEdit) return;
      e.preventDefault();
      setOver(null);
      const raw = e.dataTransfer.getData("text/x-ov-slot");
      if (!raw) return;
      const key: Key = /^\d+$/.test(raw) ? Number(raw) : raw;
      p.onMove(key, emp, date);
    },
  });

  const shiftCard = (s: DraftSlot) => {
    const time = `${clock(s.start_time)} – ${clock(s.end_time)}`;
    const bad = badSlots.get(s.key);
    const gapNote = p.gapCards?.get(s.key);
    const faded = s.employee_id != null && notCounted.has(s.employee_id);
    const overCap = !!p.checks?.overKeys.has(s.key);
    const gone = s.employee_id != null && inactive.has(s.employee_id);
    return (
      <div
        key={s.key}
        data-ov-shift={s.key}
        {...(p.canEdit ? { "data-ov-edit": "" } : {})}
        draggable={p.canEdit && noting !== s.key}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/x-ov-slot", String(s.key));
          e.dataTransfer.effectAllowed = "move";
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (!p.canEdit) return;
          if (p.onPick) p.onPick(p.picked === s.key ? null : s.key);
          else p.onShift(s.key);
        }}
        {...(p.onPick && p.picked === s.key ? { "data-ov-picked": "" } : {})}
        title={bad ? bad.join("\n") : `${label(s.shift_type)} ${time}${s.note ? ` · ${s.note}` : ""}`}
        className={cn(
          "group/card relative @container flex flex-1 flex-col justify-center rounded-[6px] border px-2 py-1 leading-tight",
          CARD[shiftColorOf(s.shift_type)],
          p.canEdit && "cursor-grab",
          p.changedKeys.has(s.key) && "border-dashed",
          bad && "outline-2 outline-offset-1 outline-orange-600",
          // 26（照旧 WG:980）：落在超人数格子里的班琥珀框（有后端违规的橙框优先）。
          !bad && overCap && "outline-2 outline-offset-1 outline-[#f59e0b]",
          p.errorKey != null && p.errorKey === s.key && "border-red-500 ring-2 ring-red-500/70",
          faded && "border-dashed opacity-55",
          // 造成空档：红的优先于改动的虚线和变淡（同旧卡片）。
          gapNote?.length && "border-2 border-solid border-red-500 bg-red-100 text-red-900 opacity-100",
          gone && "border-2 border-solid !border-red-500 !bg-red-50 opacity-100",
          p.onPick && p.picked === s.key && "ring-2 ring-sky-500",
        )}
        {...(faded ? { "data-ov-not-counted": "" } : {})}
        {...(gone ? { "data-ov-inactive": "" } : {})}
        {...(overCap ? { "data-slot-over-cap": "" } : {})}
        {...(gapNote?.length ? { "data-ov-gap-card": "" } : {})}
        {...(p.errorKey != null && p.errorKey === s.key ? { "data-ov-error": "" } : {})}
        {...(bad ? { "data-ov-bad": "" } : {})}
      >
        {bad ? (
          <span className="absolute -top-1 -right-1 grid size-[13px] place-items-center rounded-full bg-orange-700 text-[9px] leading-none font-extrabold text-white">
            !
          </span>
        ) : null}
        <span className="flex items-center justify-between gap-1">
          <b className="text-[12.5px] max-sm:text-[11.5px]">{label(s.shift_type)}</b>
          <span className="flex items-center gap-0.5">
            {p.marks?.get(s.key)?.length ? (
              <span data-ov-mark className="rounded bg-amber-200/80 px-1 text-[9.5px] font-bold text-amber-900">
                {p.marks.get(s.key)!.join(" · ")}
              </span>
            ) : null}
            {p.canEdit && p.onRemove ? (
              <button
                type="button"
                data-ov-remove={s.key}
                title="Remove this shift"
                aria-label="Remove this shift"
                onClick={(e) => {
                  e.stopPropagation();
                  p.onRemove!(s.key);
                }}
                className="cursor-pointer rounded px-1 text-[13px] leading-none opacity-60 hover:bg-red-500/15 hover:text-red-700 hover:opacity-100"
              >
                ×
              </button>
            ) : null}
          </span>
        </span>
        <span
          data-ov-time
          role={p.canEdit && p.onTime ? "button" : undefined}
          tabIndex={p.canEdit && p.onTime ? 0 : undefined}
          title={p.canEdit && p.onTime ? "Change the time" : undefined}
          onClick={(e) => {
            if (!p.canEdit || !p.onTime) return;
            e.stopPropagation();
            p.onTime(s.key, (e.currentTarget as HTMLElement).closest("[data-ov-shift]") as HTMLElement | null);
          }}
          style={{ "--tlen": (time.length * 0.55).toFixed(2) } as CSSProperties}
          className={cn(
            "overflow-hidden font-mono text-[clamp(6px,calc(100cqi/var(--tlen)),10.5px)] font-semibold whitespace-nowrap",
            p.canEdit && p.onTime && "cursor-pointer hover:underline",
          )}
        >
          {time}
        </span>
        {gone ? (
          <span data-ov-inactive-note className="text-[10.5px] leading-tight font-bold text-[#b91c1c]">
            Deactivated — reassign
          </span>
        ) : null}
        {gapNote?.length ? (
          <span data-gap-note className="text-[10.5px] leading-tight font-bold text-[#b91c1c]">
            {gapSentence(gapNote)}
          </span>
        ) : null}
        {p.canEdit && p.onNote && noting === s.key ? (
          <NoteEditor
            initial={s.note ?? ""}
            onSave={(note) => {
              p.onNote!(s.key, note);
              setNoting(null);
            }}
            onCancel={() => setNoting(null)}
          />
        ) : s.note ? (
          p.canEdit && p.onNote ? (
            <button
              type="button"
              data-ov-note={s.key}
              title="Edit note"
              onClick={(e) => {
                e.stopPropagation();
                setNoting(s.key);
              }}
              className="w-fit max-w-full cursor-text truncate text-left text-[10px] opacity-75 hover:underline"
            >
              {s.note}
            </button>
          ) : (
            <span className="truncate text-[10px] opacity-75">{s.note}</span>
          )
        ) : p.canEdit && p.onNote ? (
          // 没有备注：悬停（或聚焦）这张卡才出现「+ note」，手机没有悬停就一直淡淡地显示（照旧）。
          <button
            type="button"
            data-ov-add-note={s.key}
            onClick={(e) => {
              e.stopPropagation();
              setNoting(s.key);
            }}
            className="w-fit cursor-pointer text-left text-[10px] leading-tight opacity-0 transition-opacity group-hover/card:opacity-60 hover:underline focus:opacity-100 [@media(hover:none)]:opacity-50"
          >
            + note
          </button>
        ) : null}
      </div>
    );
  };

  const cell = (emp: number | null, date: string) => {
    const mine = slots
      .filter((s) => s.employee_id === emp && s.date === date)
      .sort((a, b) => a.start_time.localeCompare(b.start_time));
    const off = emp == null ? undefined : p.timeOff.find((t) => t.employee_id === emp && t.date === date);
    const pend =
      emp == null
        ? undefined
        : p.pending.find((r) => r.employee_id === emp && r.date_from <= date && date <= r.date_to);
    const hourlyOff = off && off.start_time != null;
    const isToday = date === p.today;
    const isHoliday = holidayOf.has(date);
    const key = `${emp}|${date}`;
    return (
      <div
        key={key}
        {...drop(emp, date)}
        onClick={() => {
          if (!p.canEdit) return;
          // 13：手机上选中了一张卡 ⇒ 点格子 = 挪过去（同拖）；挪完取消选中。
          if (p.onPick && p.picked != null) {
            p.onMove(p.picked, emp, date);
            p.onPick(null);
            return;
          }
          p.onCell(emp, date);
        }}
        {...(p.onPick && p.picked != null ? { "data-ov-target": "" } : {})}
        {...(p.canEdit ? { "data-ov-add-leave": "", "data-ov-cell": key } : {})}
        {...(changedCell(emp, date) ? { "data-ov-changed": "" } : {})}
        className={cn(
          "flex min-h-[46px] min-w-0 flex-col gap-[2px] rounded-[5px]",
          isHoliday && "bg-[#fff1f2]",
          isToday && "bg-[#eef6ff]",
          changedCell(emp, date) && "outline-2 outline-offset-[-2px] outline-amber-500",
          over === key && "ring-2 ring-[#3b82f6]",
          p.onPick && p.picked != null && "outline-1 outline-offset-[-1px] outline-dashed outline-sky-500/60",
          p.canEdit && "cursor-pointer",
        )}
      >
        {mine.map(shiftCard)}
        {(p.removed ?? [])
          .filter((r) => r.employee_id === emp && r.date === date)
          .map((r) => (
            <div
              key={`del-${r.key}`}
              data-ov-removed={r.key}
              {...(p.gapCards?.get(r.key)?.length ? { "data-ov-gap-card": "" } : {})}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "flex flex-1 flex-col justify-center rounded-[6px] border border-dashed border-amber-500/80 bg-black/[.03] px-2 py-1 leading-tight text-[#1a1a1a]/45",
                p.gapCards?.get(r.key)?.length && "border-2 border-solid border-red-500 bg-red-50",
              )}
            >
              <span className="flex items-center justify-between gap-1">
                <b className="text-[12.5px] line-through">{label(r.shift_type)}</b>
                {p.canEdit && p.onUndo ? (
                  <button
                    type="button"
                    data-ov-undo={r.key}
                    title="Put this shift back"
                    onClick={() => p.onUndo!(r.key)}
                    className="cursor-pointer rounded px-1 text-[10.5px] font-semibold text-amber-800 hover:bg-amber-200/60"
                  >
                    Undo
                  </button>
                ) : null}
              </span>
              <span className="font-mono text-[10.5px] line-through">{clock(r.start_time)} – {clock(r.end_time)}</span>
              {p.gapCards?.get(r.key)?.length ? (
                <span data-gap-note className="text-[10.5px] leading-tight font-bold text-[#b91c1c]">
                  {gapSentence(p.gapCards.get(r.key)!)}
                </span>
              ) : null}
            </div>
          ))}
        {(p.ghosts ?? [])
          .filter((g) => g.employee_id === emp && g.date === date)
          .map((g) => (
            <div
              key={`ghost-${g.key}`}
              data-ov-ghost={g.key}
              aria-hidden
              className="flex flex-1 items-center rounded-[6px] border border-dashed border-black/30 px-2 py-1 text-[10.5px] leading-tight text-[#1a1a1a]/40"
            >
              {label(g.shift_type)} · moved
            </div>
          ))}
        {off && !hourlyOff ? (
          <button
            type="button"
            data-ov-leave={off.key}
            onClick={(e) => {
              e.stopPropagation();
              if (p.canEdit) p.onLeave(off);
            }}
            {...(p.compKind && off.kind === p.compKind ? { "data-ov-comp-leave": "" } : {})}
            className={cn(
              LEAVE_CLS,
              "text-left",
              p.compKind && off.kind === p.compKind && "border-[#fda4af] bg-[#fde2e7] text-[#9d174d]",
              p.changedKeys.has(off.key) && "border-dashed",
            )}
          >
            {catLabel(off)}
            <span className="text-[9.5px] font-semibold">all day</span>
          </button>
        ) : null}
        {off && hourlyOff ? (
          <button
            type="button"
            data-ov-leave={off.key}
            onClick={(e) => {
              e.stopPropagation();
              if (p.canEdit) p.onLeave(off);
            }}
            className={cn(
              "truncate rounded-[4px] bg-[#e3d7a4] px-1 text-left text-[9.5px] font-bold text-[#4a3d0f]",
              p.changedKeys.has(off.key) && "outline-1 outline-dashed outline-amber-700",
            )}
          >
            Leave {clockRange(off.start_time!, off.end_time!)} ({catLabel(off)})
          </button>
        ) : null}
        {pend ? (
          <button
            type="button"
            data-ov-pending={pend.id}
            onClick={(e) => {
              e.stopPropagation();
              p.onPending(pend);
            }}
            className={pend.start_time ? "truncate rounded-[4px] border border-dashed border-amber-600 bg-amber-50 px-1 text-left text-[9.5px] font-bold text-amber-800" : PEND_CLS + " text-left"}
          >
            {pend.start_time
              ? `${clockRange(pend.start_time, pend.end_time ?? pend.start_time)} ${pend.kind_label ?? ""}?`
              : `${pend.kind_label ?? "Leave"}?`}
            {pend.start_time ? null : <span className="font-semibold">waiting</span>}
          </button>
        ) : null}
        {emp != null && !mine.length && !off && !pend ? (
          isHoliday ? (
            <div data-ov-holiday-cell={date} className={HOL_CLS}>
              {holidayLabel(holidayOf.get(date)!)}
            </div>
          ) : (
            <div className={OFF_CLS}>Off</div>
          )
        ) : null}
      </div>
    );
  };

  return (
    <section
      data-ov-week={p.week}
      className="overflow-hidden rounded-[10px] border-[0.5px] border-black/[.12]"
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b-[0.5px] border-black/[.08] bg-[#fafaf9] px-2.5 py-[7px]">
        {p.roll ? (
          <span data-ov-roll-tag className="rounded-[6px] bg-[#f1f5f9] px-[7px] py-px text-[11px] font-semibold text-[#1a1a1a]">
            {p.roll.tag}
          </span>
        ) : null}
        <b className="text-[12.5px]">
          Week of {md(p.week)} · {md(dates[0])} – {md(dates[6])}
        </b>
        {status === "published" ? (
          <span className="text-[11px] font-semibold text-[#15803d]" data-ov-status>
            Published
            {/* 对照表 51（照旧 schedule-view.tsx:1447-1453）：发布时间，洛杉矶时间、同旧页写法。 */}
            {weekMeta.published_at ? (
              <span data-ov-published-at> · {publishedAt(weekMeta.published_at)}</span>
            ) : null}
            {p.roll ? ` · staff see: ${p.roll.staffSee}` : ""}
          </span>
        ) : (
          <span className="text-[11px] font-semibold text-[#92400e]" data-ov-status>
            {p.roll ? `Draft · staff see: ${p.roll.staffSee}` : "Draft · not published"}
          </span>
        )}
        {gaps.length ? (
          <span className="text-[11px] font-semibold text-[#b91c1c]">
            · {gaps.length} {gaps.length === 1 ? "gap" : "gaps"}
          </span>
        ) : null}
        {/* 对照表 52（照旧 schedule-view.tsx:1455-1465，Annie 10-29「改完再发」）：已发布的周存过改动、还没 Publish again。只给能改的人看。 */}
        {p.canEdit && status === "published" && weekMeta.has_unsent_changes ? (
          <span data-unsent-changes className="text-[11px] font-semibold text-[#92400e]">
            Changes are not sent until you publish again.
          </span>
        ) : null}
        {p.actions ? <span className="ml-auto flex flex-wrap items-center gap-2">{p.actions}</span> : null}
      </div>
      {p.note ? (
        <div data-ov-week-note className="border-b-[0.5px] border-black/[.06] bg-[#fdf6e7] px-2.5 py-[6px] text-[12px] text-[#8a5a00]">
          {p.note}
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <div className="grid grid-cols-[96px_repeat(7,minmax(0,1fr))] gap-[2px] px-1.5 pt-1.5 pb-2 text-[11px] max-sm:min-w-max max-sm:grid-cols-[70px_repeat(7,104px)]">
          <div className="sticky left-0 z-[2] bg-white pl-1.5 text-[11px] font-bold tracking-[.06em] uppercase">
            Staff
          </div>
          {dates.map((d, i) => (
            <div
              key={d}
              data-ov-day={d}
              className={cn(
                "pb-1 text-center text-[11px] font-bold tracking-[.06em] text-[#1a1a1a] uppercase",
                holidayOf.has(d) && "rounded-[5px] bg-[#fff1f2]",
                d === p.today && "rounded-[5px] bg-[#eef6ff]",
              )}
            >
              {p.onDayRule ? (
                // 同旧 /schedule（WG:366-382）：点日期 ⇒ 这一天某个班允许 2 个人（Rules 的同一份 exceptions）。
                <button
                  type="button"
                  data-day-rule={d}
                  onClick={() => p.onDayRule?.(d)}
                  title="Allow 2 people on a shift this day"
                  className="mx-auto block cursor-pointer rounded px-1 uppercase hover:bg-black/[.05]"
                >
                  {DAYS[i]}
                  <small className="block font-mono text-[10px] font-medium tracking-normal normal-case">{md(d)}</small>
                </button>
              ) : (
                <>
                  {DAYS[i]}
                  <small className="block font-mono text-[10px] font-medium tracking-normal normal-case">
                    {md(d)}
                  </small>
                </>
              )}
              {holidayOf.has(d) ? (
                <span
                  data-ov-holiday={d}
                  className="mt-0.5 block text-[10.5px] leading-tight font-bold tracking-normal text-[#be123c] normal-case"
                >
                  {holidayLabel(holidayOf.get(d)!)}
                </span>
              ) : null}
              {(p.exceptionsByDate?.get(d) ?? []).map((x, k) => (
                // 同旧 WG:393-402：例外的日子灰字小标「max 2 today」。
                <div key={k} data-day-exception={d} className="mt-0.5 text-[10.5px] font-normal tracking-normal text-[#64748b] normal-case">
                  {x.label ? `${x.label} ` : ""}max {x.max} today
                </div>
              ))}
              {(p.checks?.overByDate.get(d) ?? []).map((o) => (
                // 26（照旧 WG:421-434）：这天这个班的人数超了 Max people on a shift。后端存的时候会拦（故意的），这里改的时候就标出来。
                <div
                  key={o.type}
                  data-over-cap={`${d}|${o.type}`}
                  title="More people on this shift than the Max people on a shift rule allows."
                  className="mt-0.5 flex items-center justify-center gap-1 text-[10.5px] font-semibold tracking-normal text-[#b45309] normal-case"
                >
                  <span aria-hidden className="inline-block size-2 rounded-full bg-[#f59e0b]" />
                  {o.label} {o.count} (max {o.max})
                </div>
              ))}
            </div>
          ))}
          {p.canEdit || unassigned.length ? (
            <>
              <div className="sticky left-0 z-[2] flex items-center bg-white pl-1.5 text-[12.5px] font-semibold text-[#64748b] max-sm:text-[11.5px]">
                Unassigned
              </div>
              {dates.map((d) => cell(null, d))}
            </>
          ) : null}
          {people.map((e) => (
            <Row
              key={e.id}
              id={e.id}
              name={e.name}
              inactive={!e.is_active}
              mine={e.id === p.meId}
              flags={
                e.is_test || notCounted.has(e.id) ? (
                  <span data-ov-emp-tag className="flex flex-wrap gap-1">
                    {e.is_test ? (
                      <span data-test-tag className="rounded bg-black/[.06] px-1 text-[10px] font-semibold text-[#475569]">
                        Test
                      </span>
                    ) : null}
                    {notCounted.has(e.id) ? (
                      <span data-not-counted-tag className="rounded bg-amber-100 px-1 text-[10px] font-semibold whitespace-nowrap text-amber-800">
                        Not counted
                      </span>
                    ) : null}
                  </span>
                ) : null
              }
              hours={
                // 23（照旧 WG:686-694）：超了 Rules 里的每周工时提醒，只提醒、照样能存能发布（后端也只提醒）。
                p.checks?.overHours.has(e.id) ? (
                  <span
                    data-over-hours={e.id}
                    title="Over the weekly hours alert in the Rules. You can still save and publish."
                    className="truncate text-[11px] font-semibold text-[#b45309]"
                  >
                    {p.checks.overHours.get(e.id)} h this week
                  </span>
                ) : null
              }
              reorder={
                p.reorder && p.canEdit
                  ? {
                      canDrag: p.reorder.canDrag(e.id),
                      dragging: rowDrag === e.id,
                      dropLine: rowDrop?.id === e.id && rowDrag !== e.id ? (rowDrop.after ? "after" : "before") : null,
                      moved: p.reorder.moved.has(e.id),
                      onDragStart: () => setRowDrag(e.id),
                      onDragEnd: () => {
                        setRowDrag(null);
                        setRowDrop(null);
                      },
                      onDragOver: (after) => {
                        if (p.reorder!.canDrag(e.id)) setRowDrop({ id: e.id, after });
                      },
                      onDrop: (dragId, after) => {
                        setRowDrag(null);
                        setRowDrop(null);
                        if (!p.reorder!.canDrag(e.id) || dragId === e.id) return;
                        p.reorder!.onReorder(dragId, e.id, after);
                      },
                    }
                  : undefined
              }
              tag={(() => {
                const c = changeOf(e.id);
                if (!c || !c.items.length) return null;
                return c.sent_at ? (
                  <span data-ov-person-sent={e.id} className="rounded-md bg-[#FAEEDA] px-1.5 py-px text-[10px] font-normal whitespace-nowrap text-[#BA7517]">
                    Sent to {e.name} {sentTime(c.sent_at)}
                  </span>
                ) : (
                  <span data-ov-person-changes={e.id} className="text-[10px] font-semibold whitespace-nowrap text-[#BA7517]">
                    {c.items.length} {c.items.length === 1 ? "change" : "changes"}
                  </span>
                );
              })()}
            >
              {dates.map((d) => cell(e.id, d))}
            </Row>
          ))}
          {gaps.length ? (
            <>
              <div className="sticky left-0 z-[2] flex items-center bg-white pl-1.5 text-[10.5px] font-semibold text-[#64748b]">
                Gaps
              </div>
              {dates.map((d) => (
                <div key={d} className="flex min-w-0 flex-col gap-[2px]">
                  {gaps
                    .filter((g) => g.date === d)
                    .map((g, i) => (
                      <div
                        key={i}
                        data-ov-gap={`${g.date} ${g.start_time}`}
                        className="rounded-[5px] border border-red-400 bg-red-100 px-[3px] py-[2px] text-[9.5px] leading-tight font-bold text-red-800"
                      >
                        Gap {clockRange(g.start_time, g.end_time)}
                        {p.canEdit ? (
                          <>
                            {" "}
                            <button
                              type="button"
                              data-ov-fill
                              data-ov-edit
                              onClick={() => p.onFill(g)}
                              className="cursor-pointer underline"
                            >
                              Fill
                            </button>
                          </>
                        ) : null}
                      </div>
                    ))}
                </div>
              ))}
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
}

interface RowReorder {
  canDrag: boolean;
  dragging: boolean;
  /** 放下后落在这一行的前面 / 后面：画一条蓝线。 */
  dropLine: "before" | "after" | null;
  moved: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (after: boolean) => void;
  onDrop: (dragId: number, after: boolean) => void;
}

function Row({
  id,
  name,
  inactive = false,
  mine = false,
  flags,
  hours,
  tag,
  reorder,
  children,
}: {
  id: number;
  name: string;
  /** G435：停用的人（这一周还有留着的班才有这一行）：名字变灰 +「(deactivated)」。 */
  inactive?: boolean;
  mine?: boolean;
  /** 22：名字下面一行 Test / Not counted（照旧 week-grid.tsx:679-685）。 */
  flags?: ReactNode;
  /** 23：「N h this week」（照旧 week-grid.tsx:686-694）。 */
  hours?: ReactNode;
  tag?: ReactNode;
  reorder?: RowReorder;
  children: ReactNode;
}) {
  const line = (
    <div data-row-drop-line aria-hidden className="col-span-full -my-[1px] h-[3px] rounded-full bg-[#3b82f6]" />
  );
  const lower = (e: React.DragEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY > r.top + r.height / 2;
  };
  return (
    <>
      {reorder?.dropLine === "before" ? line : null}
      <div
        data-me-row={mine || undefined}
        data-person-row={id}
        data-row-moved={reorder?.moved || undefined}
        onDragOver={
          reorder
            ? (e) => {
                if (!e.dataTransfer.types.includes(ROW_MIME)) return;
                e.preventDefault();
                reorder.onDragOver(lower(e));
              }
            : undefined
        }
        onDrop={
          reorder
            ? (e) => {
                const dragId = Number(e.dataTransfer.getData(ROW_MIME));
                if (!dragId) return;
                e.preventDefault();
                reorder.onDrop(dragId, lower(e));
              }
            : undefined
        }
        className={cn(
          "sticky left-0 z-[2] flex min-w-0 flex-col justify-center pl-1.5 text-[12.5px] font-bold text-[#1a1a1a] max-sm:text-[11.5px]",
          mine ? "bg-[#e8f1fb]" : "bg-white",
          reorder?.dragging && "opacity-40",
          reorder?.moved && "rounded-[5px] ring-1 ring-amber-500",
        )}
      >
        <span className="flex min-w-0 items-center gap-1">
          {reorder ? (
            reorder.canDrag ? (
              // 拖动把手（照旧 week-grid.tsx:650-669）：按住上下拖；手机上不拖。
              <span
                data-row-handle={id}
                draggable
                title="Drag to change the order"
                onDragStart={(e) => {
                  e.dataTransfer.setData(ROW_MIME, String(id));
                  e.dataTransfer.effectAllowed = "move";
                  reorder.onDragStart();
                }}
                onDragEnd={reorder.onDragEnd}
                className="w-2.5 shrink-0 cursor-grab text-[12px] leading-none tracking-[-2px] text-black/35 select-none hover:text-[#3b82f6] active:cursor-grabbing max-sm:hidden"
              >
                ⠿
              </span>
            ) : (
              <span aria-hidden className="w-2.5 shrink-0 max-sm:hidden" />
            )
          ) : null}
          <span className={cn("truncate", inactive && "text-[#94a3b8]")}>{name}</span>
          {inactive ? (
            <span data-ov-deactivated className="shrink-0 text-[11px] font-normal text-[#94a3b8]">
              (deactivated)
            </span>
          ) : null}
        </span>
        {flags}
        {hours}
        {tag ? <span className="truncate">{tag}</span> : null}
      </div>
      {children}
      {reorder?.dropLine === "after" ? line : null}
    </>
  );
}

/** 改备注的小输入框（照旧 week-grid.tsx NoteEditor，浅色）：Enter / Done 放到草稿上，Esc / Cancel / 点外面 = 不改；清空再 Done = 删掉备注。 */
function NoteEditor({
  initial,
  onSave,
  onCancel,
}: {
  initial: string;
  onSave: (note: string | null) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const rootRef = useRef<HTMLDivElement>(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useEffect(() => {
    function onOutsideClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) cancel.current();
    }
    document.addEventListener("click", onOutsideClick);
    return () => document.removeEventListener("click", onOutsideClick);
  }, []);
  const save = () => {
    const t = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
    onSave(t === "" ? null : t);
  };
  return (
    <div ref={rootRef} onClick={(e) => e.stopPropagation()} className="flex flex-col gap-1" data-ov-note-editor>
      <input
        type="text"
        autoFocus
        aria-label="Note"
        value={value}
        maxLength={120}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          } else if (e.key === "Escape") onCancel();
        }}
        className="w-full rounded border border-black/25 bg-white px-1.5 py-0.5 text-[11px] text-[#1a1a1a]"
      />
      <div className="flex gap-1">
        <button
          type="button"
          data-ov-note-done
          onClick={save}
          className="cursor-pointer rounded border border-black/20 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#1a1a1a] hover:bg-black/5"
        >
          Done
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="cursor-pointer rounded border border-black/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#1a1a1a]/75 hover:bg-red-500/10 hover:text-red-700"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
