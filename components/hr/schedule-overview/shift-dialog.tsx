"use client";

import { useId, useState } from "react";

import {
  BTN_GREEN,
  BTN_PLAIN,
  BTN_RED,
  ErrorBox,
  HINT,
  INP,
  LABEL,
  LeaveDialogShell,
} from "@/components/hr/schedule-leave/ui";
import { TimePicker } from "@/components/schedule/time-picker";
import { dayLabel } from "@/lib/schedule-leave";
import type { RecentShift } from "@/lib/schedule-recent";
import { shiftColorOf } from "@/lib/schedule-shift-colors";
import { formatClock, hasBadTimeRange } from "@/lib/schedule-time";
import { cn } from "@/lib/utils";
import type { ScheduleShiftType } from "@/types";

import { DayPicker, toggleIn } from "./day-picker";
import type { DraftSlot } from "./draft";
import { CARD } from "./week-block";

/*
 * 点空格子 = 加一个班（或改去录假）；点已有的班 = 改班次 / 时间 / 备注、删掉。
 * 都只改页面草稿（灰绿键），页底 Save 才存（先选后存，CLAUDE.md）。
 * Annie 2026-12-03「以前的所有功能都必须保留」（61 对照表 A 组）：照旧 Add shift 弹窗（components/schedule/add-shift-dialog.tsx）补回
 * 2 Recent、3 班次彩色按钮、4 自制 TimePicker（Annie 10-20「排班时间选择器 - 动手」）、5 没默认时间用当天 Working hours、
 * 11 结束不晚于开始只出黄字照样能加（后端把它当跨夜班，schedule.py:765）。颜色用总览卡片的莫兰蒂色（week-block CARD）。
 */

const NOTE_MAX = 120;

export function ShiftDialog({
  slot,
  date,
  personName,
  shiftTypes,
  onApply,
  onDelete,
  onAddLeave,
  onClose,
  weekDays,
  recents = [],
  dayHours,
}: {
  /** 有 = 改这个班；没有 = 在 date 加一个。 */
  slot?: DraftSlot | null;
  date: string;
  personName: string | null;
  shiftTypes: ScheduleShiftType[];
  /** dates = 选了的那几天（加班时可多选，改已有的班时只有 date 那天）。 */
  onApply: (v: Pick<DraftSlot, "shift_type" | "start_time" | "end_time" | "note">, dates: string[]) => void;
  onDelete?: () => void;
  /** 有 = 显示「Add leave instead」（人格子，不是 Unassigned）。 */
  onAddLeave?: () => void;
  onClose: () => void;
  /** 这一周的 7 天：有 = 加班时出「Days」一排，可以一次加几天（照旧 Add shift 弹窗）；改已有的班不出。 */
  weekDays?: readonly string[];
  /** 这个人最近排过的班（这一周的 + 这台浏览器记住的），点一下填上班次和时间；改已有的班不出。 */
  recents?: RecentShift[];
  /** 班次没设默认时间时用这一天的 Working hours（照旧 timesFor）。 */
  dayHours?: { start_time: string; end_time: string } | null;
}) {
  const titleId = useId();
  const [days, setDays] = useState<Set<string>>(() => new Set([date]));
  const multi = !slot && !!weekDays?.length;
  const chosen = multi ? weekDays!.filter((d) => days.has(d)) : [date];
  const active = shiftTypes.filter((t) => t.is_active || t.key === slot?.shift_type);
  const first = active[0];
  const [type, setType] = useState(slot?.shift_type ?? first?.key ?? "");
  const t0 = active.find((t) => t.key === type);
  const fallStart = dayHours?.start_time?.slice(0, 5) || "09:00";
  const fallEnd = dayHours?.end_time?.slice(0, 5) || "17:00";
  const hasDefault = (t: ScheduleShiftType | undefined) => !!(t?.default_start_time && t.default_end_time);
  const [start, setStart] = useState(
    slot?.start_time ?? (hasDefault(t0) ? t0!.default_start_time!.slice(0, 5) : fallStart),
  );
  const [end, setEnd] = useState(slot?.end_time ?? (hasDefault(t0) ? t0!.default_end_time!.slice(0, 5) : fallEnd));
  const [note, setNote] = useState(slot?.note ?? "");
  const [error, setError] = useState<string | null>(null);

  // 照旧：只有这个班次设了默认时间才改时间；没设就保持现在填的（可能是刚点的 Recent 或手填的）。
  const pickType = (k: string) => {
    setType(k);
    if (!slot) {
      const t = active.find((x) => x.key === k);
      if (hasDefault(t)) {
        setStart(t!.default_start_time!.slice(0, 5));
        setEnd(t!.default_end_time!.slice(0, 5));
      }
    }
  };
  const bad = hasBadTimeRange(start, end);

  const apply = () => {
    if (!type) return setError("Pick a shift type.");
    if (!chosen.length) return setError("Pick at least one day.");
    if (!/^\d\d:\d\d$/.test(start) || !/^\d\d:\d\d$/.test(end)) return setError("Enter a start and end time.");
    const clean = note.replace(/[\r\n\t]+/g, " ").trim();
    onApply({ shift_type: type, start_time: start, end_time: end, note: clean || null }, chosen);
  };

  return (
    <LeaveDialogShell
      titleId={titleId}
      title={`${slot ? "Shift" : "Add shift"} · ${personName ?? "Unassigned"} · ${dayLabel(date)}`}
      onClose={onClose}
      footer={
        <>
          {slot && onDelete ? (
            <button type="button" className={cn(BTN_RED, "mr-auto")} onClick={onDelete} data-ov-delete-shift>
              Delete shift
            </button>
          ) : null}
          <button type="button" className={BTN_PLAIN} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={BTN_GREEN} onClick={apply} data-ov-apply-shift>
            {slot ? "Change" : chosen.length > 1 ? `Add ${chosen.length} shifts` : "Add"}
          </button>
        </>
      }
    >
      {!slot && onAddLeave ? (
        <div className={HINT}>
          Adding leave instead?{" "}
          <button type="button" className="cursor-pointer font-semibold underline" onClick={onAddLeave} data-ov-to-leave>
            Add leave
          </button>
        </div>
      ) : null}
      {!slot && recents.length ? (
        <div className="grid gap-[3px]" data-ov-recents>
          <span className={LABEL}>Recent</span>
          <div className="flex flex-wrap gap-1.5">
            {recents.map((r) => (
              <button
                key={`${r.type}|${r.start}|${r.end}`}
                type="button"
                data-recent-shift
                onClick={() => {
                  if (active.some((t) => t.key === r.type)) setType(r.type);
                  setStart(r.start.slice(0, 5));
                  setEnd(r.end.slice(0, 5));
                }}
                className={cn(
                  "cursor-pointer rounded-[6px] border px-2 py-1 text-[11.5px] font-semibold",
                  CARD[shiftColorOf(r.type)],
                )}
              >
                {active.find((t) => t.key === r.type)?.label ?? r.type} · {formatClock(r.start)} – {formatClock(r.end)}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="grid gap-[3px]">
        <span className={LABEL} id={`${titleId}-t`}>
          Shift
        </span>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby={`${titleId}-t`} data-ov-types>
          {active.map((t) => (
            <button
              key={t.key}
              type="button"
              role="radio"
              aria-checked={type === t.key}
              data-ov-type={t.key}
              onClick={() => pickType(t.key)}
              className={cn(
                "cursor-pointer rounded-[6px] border px-3 py-1 text-[12.5px] font-bold",
                type === t.key
                  ? cn(CARD[shiftColorOf(t.key)], "ring-2 ring-[#3b82f6]/70")
                  : "border-black/20 text-[#1a1a1a]/75 hover:border-black/40 night:border-white/20 night:text-white/80",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-2.5">
        <label htmlFor={`${titleId}-s`} className={cn(LABEL, "flex flex-col gap-1")}>
          Start
          <TimePicker id={`${titleId}-s`} ariaLabel="Start" value={start} onChange={setStart} className="w-[132px]" tone="light" inline />
        </label>
        <label htmlFor={`${titleId}-e`} className={cn(LABEL, "flex flex-col gap-1")}>
          End
          <TimePicker id={`${titleId}-e`} ariaLabel="End" value={end} onChange={setEnd} className="w-[132px]" tone="light" inline />
        </label>
        {bad ? (
          <span data-ov-time-warn className="pt-6 text-[11.5px] font-semibold text-[#8a5a00] night:text-amber-200">
            End isn&apos;t after start
          </span>
        ) : null}
      </div>
      <div className="grid gap-[3px]">
        <label className={LABEL} htmlFor={`${titleId}-n`}>
          Note (optional)
        </label>
        <input
          id={`${titleId}-n`}
          className={INP}
          maxLength={NOTE_MAX}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      {multi ? <DayPicker days={weekDays!} picked={days} onToggle={(d) => setDays((p) => toggleIn(p, d))} /> : null}
      <div className={HINT}>Nothing is saved until you press Save at the bottom of the page.</div>
      <ErrorBox text={error} />
    </LeaveDialogShell>
  );
}
