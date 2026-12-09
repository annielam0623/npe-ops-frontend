"use client";

import { useId, useState } from "react";
import { DayPicker, toggleIn } from "@/components/hr/schedule-overview/day-picker";

import { cleanNote } from "@/components/schedule/add-shift-dialog";
import { dayLabel, hourlyError, isHourly } from "@/lib/schedule-leave";
import { leaveErrorText, type LeaveCategory } from "@/lib/schedule-leave-api";
import type { ScheduleTimeOff } from "@/types";

import { COMP_WHOLE_DAYS, compCheck, CompLine, useCompBalance } from "./comp-balance";
import {
  BTN_BLUE,
  BTN_GREEN,
  BTN_PLAIN,
  BTN_RED,
  ErrorBox,
  HalfHourSelect,
  HINT,
  INP,
  LABEL,
  LeaveDialogShell,
  type LeaveDialogData,
} from "./ui";

/** 录 / 改一条假时交出去的内容（一人一天一条，Q10 A）。 */
export interface LeaveEntry {
  employee_id: number;
  date: string;
  kind: string;
  /** 都 null = 整天。 */
  start_time: string | null;
  end_time: string | null;
  note: string | null;
}

interface AddLeaveDialogProps {
  data: LeaveDialogData;
  employeeId: number;
  date: string;
  /** 有 = 改这条已有的假（设计 2.3「调整请假」，经 range/changes 的 time_off op 存）；日期不改。 */
  existing?: ScheduleTimeOff | null;
  /**
   * stage = 先放到页面草稿上，页底 Save 才存（preview v2 灰绿 Add）；
   * direct = 点了就存（蓝键）。
   */
  mode?: "stage" | "direct";
  /** 返回 null = 成功（框关）；返回 / 抛出 = 报错，框不关、红框显示后端原话。 */
  onSubmit: (entry: LeaveEntry) => Promise<string | null> | string | null;
  /** 改已有的假时可以删（直接存，红键）。 */
  onDelete?: (timeOff: ScheduleTimeOff) => Promise<string | null>;
  onClose: () => void;
  /**
   * 这一周的 7 天 + 一次交几天：有 = 新录假时出「Days」一排，可以一次录几天（照旧 Add shift 弹窗的 Day off「Add N days off」，
   * Annie 2026-12-03「以前的所有功能都必须保留」）；改已有的假不出。给了它就用 onSubmitMany 交，不走 onSubmit。
   */
  weekDays?: readonly string[];
  onSubmitMany?: (entries: LeaveEntry[]) => Promise<string | null> | string | null;
}

/**
 * 主管直接录假 / 改假（点格子 → Add leave）：所有在用的类别、整天或按小时（半小时一档）。
 * 整天的照旧：那天有班就不能录（同后端 schedule.py:1576-1579 那句，这里先挡）。
 */
export function AddLeaveDialog({
  data,
  employeeId,
  date,
  existing,
  mode = "stage",
  onSubmit,
  onDelete,
  onClose,
  weekDays,
  onSubmitMany,
}: AddLeaveDialogProps) {
  const titleId = useId();
  const person = data.employees.find((e) => e.id === employeeId);
  const active = data.categories.filter(
    (c) =>
      c.key === existing?.kind ||
      (c.is_active && !data.hiddenKinds?.includes(c.key)),
  );
  const [kind, setKind] = useState(existing?.kind ?? active[0]?.key ?? "pto");
  const [hours, setHours] = useState(existing ? isHourly(existing) : false);
  const [start, setStart] = useState(existing?.start_time ?? "09:00");
  const [end, setEnd] = useState(existing?.end_time ?? "11:00");
  const [note, setNote] = useState(existing?.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [days, setDays] = useState<Set<string>>(() => new Set([date]));
  const multi = !existing && !!weekDays?.length && !!onSubmitMany;
  const chosen = multi ? weekDays!.filter((d) => days.has(d)) : [date];

  // G429：调休类别 ⇒ 只按整天、查额度（第 10 题 A；后端存的时候也查）。
  const isComp = !!data.compKind && kind === data.compKind;
  const balance = useCompBalance(employeeId, data.compKind);
  const compN = isComp
    ? chosen.length - (existing?.kind === data.compKind ? 1 : 0)
    : 0;
  const comp =
    isComp && balance?.eligible
      ? compCheck(balance, person?.name ?? "This person", balance.available, compN)
      : null;
  const timeErr = hours ? hourlyError(start, end) : null;
  // 选了的每一天都查（多选时同一句、写哪一天）。
  const shiftDay = chosen.find((d) =>
    data.slots.some((s) => s.employee_id === employeeId && s.date === d),
  );
  const dayBlocked =
    !hours && shiftDay
      ? `${person?.name ?? "This person"} has a shift on ${dayLabel(shiftDay)}. Move or delete the shift first, or add leave by the hour.`
      : null;
  const takenDay = existing
    ? undefined
    : chosen.find((d) =>
        data.timeOff.some((t) => t.employee_id === employeeId && t.date === d),
      );
  const takenByOther = takenDay
    ? chosen.length > 1
      ? `There is already leave on ${dayLabel(takenDay)}. One leave per person per day.`
      : "There is already leave on this day. One leave per person per day."
    : null;
  const noDay = chosen.length ? null : "Pick at least one day.";
  const problem =
    (isComp && hours ? COMP_WHOLE_DAYS : null) ??
    timeErr ??
    noDay ??
    dayBlocked ??
    takenByOther ??
    comp?.over ??
    null;

  async function submit() {
    if (problem || busy) return;
    setBusy(true);
    setError(null);
    try {
      const entryFor = (d: string): LeaveEntry => ({
        employee_id: employeeId,
        date: d,
        kind,
        start_time: hours ? start : null,
        end_time: hours ? end : null,
        note: note.trim() || null,
      });
      const msg =
        multi && onSubmitMany
          ? await onSubmitMany(chosen.map(entryFor))
          : await onSubmit(entryFor(date));
      if (msg) setError(msg);
    } catch (e) {
      setError(leaveErrorText(e, "Couldn't save the leave. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!existing || !onDelete || busy) return;
    setBusy(true);
    setError(null);
    try {
      const msg = await onDelete(existing);
      if (msg) setError(msg);
    } catch (e) {
      setError(leaveErrorText(e, "Couldn't delete the leave."));
    } finally {
      setBusy(false);
    }
  }

  const name = person?.name ?? "Unknown";
  const submitLabel = existing
    ? "Update"
    : chosen.length > 1
      ? `Add ${chosen.length} days off`
      : "Add";
  return (
    <LeaveDialogShell
      titleId={titleId}
      title={`${existing ? "Edit leave" : "Add leave"} · ${name} · ${dayLabel(date)}`}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          {existing && onDelete ? (
            <button
              type="button"
              className={`${BTN_RED} mr-auto`}
              onClick={remove}
              disabled={busy}
            >
              Delete leave
            </button>
          ) : null}
          <button type="button" className={BTN_PLAIN} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            data-add-leave
            className={mode === "stage" ? BTN_GREEN : BTN_BLUE}
            disabled={!!problem || busy}
            onClick={submit}
          >
            {busy ? "Saving…" : submitLabel}
          </button>
        </>
      }
    >
      <div className="grid gap-[3px]">
        <label className={LABEL} htmlFor={`${titleId}-type`}>
          Type
        </label>
        <select
          id={`${titleId}-type`}
          className={INP}
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            if (data.compKind && e.target.value === data.compKind) setHours(false);
          }}
        >
          {active.map((c: LeaveCategory) => (
            <option key={c.key} value={c.key}>
              {c.label}
              {c.is_active ? "" : " (not in use)"}
            </option>
          ))}
        </select>
      </div>
      {comp ? <CompLine text={comp.line} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-[12.5px]">
          <input
            type="radio"
            name={`${titleId}-dur`}
            checked={!hours}
            onChange={() => setHours(false)}
          />{" "}
          All day
        </label>
        <label
          className="flex items-center gap-1 text-[12.5px]"
          title={isComp ? COMP_WHOLE_DAYS : undefined}
          data-leave-hours-label
        >
          <input
            type="radio"
            name={`${titleId}-dur`}
            checked={hours}
            disabled={isComp}
            onChange={() => setHours(true)}
          />{" "}
          Hours
        </label>
        {hours ? (
          <>
            <HalfHourSelect
              value={start}
              onChange={setStart}
              ariaLabel="From"
            />
            –
            <HalfHourSelect
              value={end}
              onChange={setEnd}
              ariaLabel="To"
              min={start}
            />
          </>
        ) : null}
      </div>
      {multi ? (
        <DayPicker
          days={weekDays!}
          picked={days}
          onToggle={(d) => setDays((p) => toggleIn(p, d))}
        />
      ) : null}
      <div className={HINT}>One leave per person per day. Half-hour steps.</div>
      <div className="grid gap-[3px]">
        <label className={LABEL} htmlFor={`${titleId}-note`}>
          Note (optional)
        </label>
        <input
          id={`${titleId}-note`}
          className={INP}
          maxLength={120}
          value={note}
          onChange={(e) => setNote(cleanNote(e.target.value))}
        />
      </div>
      <ErrorBox text={problem ?? error} />
    </LeaveDialogShell>
  );
}
