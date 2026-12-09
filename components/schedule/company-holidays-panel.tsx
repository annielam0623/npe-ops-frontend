"use client";

import { useEffect, useMemo, useState } from "react";

import {
  BTN_BLUE,
  BTN_GREEN,
  BTN_PLAIN,
  INP,
  LABEL,
  MINI_TABLE,
  MINI_TD,
  MINI_TH,
} from "@/components/hr/schedule-leave/ui";
import { usePhoneInfo } from "@/components/ui/phone";
import { describeError } from "@/lib/api-errors";
import {
  type CompBalance,
  fetchCompBalance,
  fetchHolidaySettings,
  type HolidayDay,
  type HolidayRule,
  type HolidaySettings,
  isMoved,
  ruleText,
  saveHolidaySettings,
  shortDay,
} from "@/lib/holiday-comp-api";
import { laToday } from "@/lib/la-date";
import type { LeaveCategory } from "@/lib/schedule-leave-api";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type { ScheduleEmployee } from "@/types";

/*
 * G429 Rules 弹框里的「Company holidays」一块（preview v1 第 1 节 https://claude.ai/artifact/BTS211dprZF66QcbFtfTHa ，
 * Annie 2026-12-09「G429动手」）。只在不是 Reservation Team 的组出现（调用方判断）。
 * 先选后存：开关、Count holidays from、类别、+ Add a day、Remove 都只暂存，按蓝色 Save 才 PUT 整份。
 * 能改 = Settings: Schedule（Super Admin，第 2 题 A；后端也按这一项查）；其他人只读。
 */

const NAME_MAX = 40;

interface Props {
  section: string;
  sectionLabel: string;
  /** Settings: Schedule（同 Leave types 的 can_manage_leave_types）。 */
  canChange: boolean;
  /** 能不能看每个人的调休额度（GET holiday-comp/{id} 要 schedule.edit）。 */
  canSeeBalances: boolean;
  settings: HolidaySettings;
  categories: LeaveCategory[];
  /** 这一组的人（Comp days 表）。 */
  employees: ScheduleEmployee[];
  onSaved: (next: HolidaySettings) => void;
  onDirtyChange: (dirty: boolean) => void;
}

interface Draft {
  on: boolean;
  countFrom: string;
  kind: string;
  holidays: HolidayRule[];
}

function draftOf(s: HolidaySettings, section: string): Draft {
  return {
    on: s.sections.includes(section),
    countFrom: s.count_from ?? "",
    kind: s.comp_leave_kind ?? "",
    holidays: s.holidays,
  };
}

const REASON: Record<string, string> = { worked: "worked", "day off": "day off", upcoming: "upcoming" };

export function CompanyHolidaysPanel({
  section,
  sectionLabel,
  canChange,
  canSeeBalances,
  settings,
  categories,
  employees,
  onSaved,
  onDirtyChange,
}: Props) {
  const saved = useMemo(() => draftOf(settings, section), [settings, section]);
  const [draft, setDraft] = useState<Draft>(saved);
  useEffect(() => setDraft(saved), [saved]);
  // 年份只列后端 dates 给的（今年 + 明年）；日期一律用后端算的，前端不算（2d 审 G429）。
  const years = Object.keys(settings.dates).sort();
  const thisYear = laToday().slice(0, 4);
  const [pickedYear, setYear] = useState<string | null>(null);
  const year = pickedYear && years.includes(pickedYear) ? pickedYear : years.includes(thisYear) ? thisYear : (years[0] ?? "");
  const [addName, setAddName] = useState("");
  const [addDate, setAddDate] = useState("");
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string }
  >({ kind: "idle" });
  const info = usePhoneInfo("About company holidays");

  const dirty = canChange && JSON.stringify(draft) !== JSON.stringify(saved);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useLeaveGuard(dirty, "You have unsaved company holidays.");

  const edit = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setState({ kind: "idle" });
  };

  const activeCats = categories.filter((c) => c.is_active || c.key === draft.kind);
  const autoKind = settings.effective_comp_leave_kind ?? "";
  const kindValue = draft.kind || autoKind;

  // 存过、没改的规则：到这一年后端算好的日子里按名字找；改过 / 新加的：存了以后才有日子。
  const savedById = new Map(settings.holidays.map((h) => [h.id, JSON.stringify(h)]));
  const pool = [...(settings.dates[year] ?? [])];
  const rows: { rule: HolidayRule; day: HolidayDay | null }[] = [];
  for (const rule of draft.holidays) {
    if (savedById.get(rule.id) !== JSON.stringify(rule)) {
      rows.push({ rule, day: null });
      continue;
    }
    const i = pool.findIndex((d) => d.name === rule.name);
    if (i < 0) continue; // 这一年没有（例如别的年份临时加的那天）
    rows.push({ rule, day: pool.splice(i, 1)[0] });
  }
  rows.sort((a, b) => (a.day && b.day ? a.day.date.localeCompare(b.day.date) : a.day ? -1 : b.day ? 1 : 0));

  const addProblem =
    !addName.trim() && !addDate
      ? null
      : !addName.trim()
        ? "Type a name for the day."
        : !addDate
          ? "Pick a date."
          : draft.holidays.some((h) => h.kind === "date" && h.date === addDate)
            ? "That day is already on the list."
            : null;

  function add() {
    if (!addName.trim() || !addDate || addProblem) {
      setState({ kind: "error", message: addProblem ?? "Type a name and pick a date." });
      return;
    }
    const id = `x${Date.now().toString(36)}`;
    edit({ holidays: [...draft.holidays, { id, name: addName.trim(), kind: "date", date: addDate }] });
    setAddName("");
    setAddDate("");
  }

  async function save() {
    setState({ kind: "saving" });
    try {
      const others = settings.sections.filter((s) => s !== section);
      const next = await saveHolidaySettings({
        ...settings,
        sections: draft.on ? [...others, section] : others,
        count_from: draft.countFrom || null,
        comp_leave_kind: draft.kind || null,
        holidays: draft.holidays,
      });
      // 存完重新 GET 一次（日期以后端为准）；读不到就用 PUT 的回包。
      const fresh = await fetchHolidaySettings().catch(() => null);
      onSaved(fresh ?? next);
      setState({ kind: "saved" });
    } catch (e) {
      setState({ kind: "error", message: describeError(e) });
    }
  }

  return (
    <section
      data-company-holidays
      data-holidays-on={saved.on ? "1" : "0"}
      className="mt-3 rounded-[14px] border border-black/[.08] text-[13px] text-[#1a1a1a]"
    >
      <div className="border-b border-black/[.08] px-4 py-3">
        <h3 className="text-[14px] font-semibold">
          Company holidays {info.button}
        </h3>
        <p className={cn("text-[12px] text-[#475569]", info.hide)}>
          On a company holiday, anyone in {sectionLabel} who works, or whose day off it already is, gets 1 comp day.
          Staff use comp days by requesting leave with the Holiday type.
        </p>
      </div>

      <div className="grid grid-cols-[44px_1fr] items-center gap-3 px-4 py-2.5">
        <button
          type="button"
          role="switch"
          data-holidays-switch
          aria-checked={draft.on}
          aria-label={draft.on ? "Turn company holidays off" : "Turn company holidays on"}
          disabled={!canChange}
          onClick={() => edit({ on: !draft.on })}
          className={cn(
            "relative h-5 w-9 rounded-full transition-colors",
            draft.on ? "bg-blue-500" : "bg-[#cbd5e1]",
            canChange ? "cursor-pointer" : "cursor-default opacity-80",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all",
              draft.on ? "left-[18px]" : "left-0.5",
            )}
          />
        </button>
        <div className="min-w-0">
          <b className="block text-[13.5px]">Use company holidays and comp days for {sectionLabel}</b>
          <span className="text-[12.5px] text-[#475569]" data-holidays-state>
            {draft.on
              ? "On. Holidays show for this section and comp days count."
              : "Off. Holidays are not shown and nobody earns comp days."}
          </span>
        </div>
      </div>

      <div className={cn(!draft.on && "opacity-50")} data-holidays-body>
        <div className="flex flex-wrap items-end gap-3.5 px-4 py-2">
          <label className="grid gap-[3px]">
            <span className={LABEL}>Count holidays from</span>
            <input
              type="date"
              data-holidays-count-from
              className={INP}
              value={draft.countFrom}
              disabled={!canChange}
              onChange={(e) => edit({ countFrom: e.target.value })}
            />
          </label>
          <label className="grid gap-[3px]">
            <span className={LABEL}>Comp days use leave type</span>
            <select
              data-holidays-kind
              className={INP}
              value={kindValue}
              disabled={!canChange}
              onChange={(e) => edit({ kind: e.target.value })}
            >
              {kindValue ? null : <option value="">Pick a leave type</option>}
              {activeCats.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-[3px]">
            <span className={LABEL}>Show dates for</span>
            <select
              data-holidays-year
              className={INP}
              value={year}
              disabled={!years.length}
              onChange={(e) => setYear(e.target.value)}
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        </div>
        {draft.on && !draft.countFrom ? (
          <p className="px-4 text-[12px] text-[#475569]">
            Leave Count holidays from empty to count from the day you save.
          </p>
        ) : null}

        <div className="overflow-x-auto px-4 pb-2">
          <table className={MINI_TABLE} data-holidays-table>
            <thead>
              <tr>
                <th className={MINI_TH}>Holiday</th>
                <th className={MINI_TH}>Rule</th>
                <th className={MINI_TH}>Date</th>
                <th className={MINI_TH}>Day off on</th>
                <th className={MINI_TH} />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ rule, day }) => (
                <tr key={rule.id} data-holiday-row={rule.id}>
                  <td className={MINI_TD}>
                    <b>{rule.name}</b>
                  </td>
                  <td className={MINI_TD}>{ruleText(rule, draft.holidays)}</td>
                  {day ? (
                    <>
                      <td className={cn(MINI_TD, "whitespace-nowrap")}>{shortDay(day.actual_date || day.date)}</td>
                      <td className={cn(MINI_TD, "whitespace-nowrap")}>
                        {isMoved(day) ? (
                          <span data-holiday-moved className="text-[#92400e]">
                            {shortDay(day.date)} (moved)
                          </span>
                        ) : (
                          shortDay(day.date)
                        )}
                      </td>
                    </>
                  ) : (
                    <td colSpan={2} data-holiday-unsaved className={cn(MINI_TD, "text-[#475569]")}>
                      Dates update after you save.
                    </td>
                  )}
                  <td className={cn(MINI_TD, "text-right")}>
                    {rule.kind === "date" && canChange ? (
                      <button
                        type="button"
                        data-holiday-remove={rule.id}
                        className={BTN_PLAIN}
                        onClick={() => edit({ holidays: draft.holidays.filter((h) => h.id !== rule.id) })}
                      >
                        Remove
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {canChange ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                data-holiday-add-name
                className={cn(INP, "w-[200px]")}
                placeholder="e.g. Company day off"
                maxLength={NAME_MAX}
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
              />
              <input
                type="date"
                data-holiday-add-date
                className={INP}
                value={addDate}
                onChange={(e) => setAddDate(e.target.value)}
              />
              <button type="button" data-holiday-add className={BTN_GREEN} onClick={add}>
                + Add a day
              </button>
            </div>
          ) : null}
          <p className="mt-1.5 text-[12px] text-[#475569]">
            Holidays on a Saturday move to the Friday before; on a Sunday, to the Monday after.
          </p>
        </div>

        {saved.on && canSeeBalances ? <CompDaysTable employees={employees} settings={settings} /> : null}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-black/[.08] px-4 py-2.5">
        <span className="min-w-0 flex-1 text-[12.5px]">
          {!canChange ? (
            <span data-holidays-readonly className="text-[#475569]">
              Only Super Admin can change company holidays.
            </span>
          ) : state.kind === "error" ? (
            <span role="alert" data-holidays-msg className="text-[#b91c1c]">
              {state.message}
            </span>
          ) : state.kind === "saved" && !dirty ? (
            <span data-holidays-msg className="font-semibold text-[#15803d]">
              Saved.
            </span>
          ) : dirty ? (
            <span data-holidays-msg className="text-[#92400e]">
              Not saved yet.
            </span>
          ) : null}
        </span>
        {canChange ? (
          <button
            type="button"
            data-holidays-save
            className={BTN_BLUE}
            disabled={!dirty || state.kind === "saving"}
            onClick={() => void save()}
          >
            {state.kind === "saving" ? "Saving…" : "Save"}
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** 每个人挣了几天、用了几天、等批、还剩（GET holiday-comp/{id}，一人一次）。 */
function CompDaysTable({ employees, settings }: { employees: ScheduleEmployee[]; settings: HolidaySettings }) {
  const people = useMemo(() => employees.filter((e) => e.is_active && !e.is_test), [employees]);
  const [data, setData] = useState<Map<number, CompBalance | null> | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    Promise.all(people.map((e) => fetchCompBalance(e.id, ac.signal).then((b) => [e.id, b] as const)))
      .then((list) => !ac.signal.aborted && setData(new Map(list)))
      .catch(() => {});
    return () => ac.abort();
  }, [people, settings]);
  if (!people.length) return null;
  return (
    <div className="px-4 pb-2.5" data-comp-days>
      <b className="text-[12.5px]">Comp days</b>
      {data == null ? (
        <p className="text-[12px] text-[#475569]">Loading…</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={cn(MINI_TABLE, "mt-1")}>
            <thead>
              <tr>
                <th className={MINI_TH}>Employee</th>
                <th className={cn(MINI_TH, "text-right")}>Earned</th>
                <th className={cn(MINI_TH, "text-right")}>Used</th>
                <th className={cn(MINI_TH, "text-right")}>Waiting</th>
                <th className={cn(MINI_TH, "text-right")}>Left</th>
                <th className={MINI_TH}>Earned on</th>
              </tr>
            </thead>
            <tbody>
              {people.map((e) => {
                const b = data.get(e.id);
                return (
                  <tr key={e.id} data-comp-row={e.id}>
                    <td className={MINI_TD}>{e.name}</td>
                    {b && b.eligible ? (
                      <>
                        <td className={cn(MINI_TD, "text-right")}>{b.earned}</td>
                        <td className={cn(MINI_TD, "text-right")}>{b.used}</td>
                        <td className={cn(MINI_TD, "text-right")}>{b.pending}</td>
                        <td className={cn(MINI_TD, "text-right font-bold", b.available < 0 && "text-[#b91c1c]")}>
                          {b.available}
                        </td>
                        <td className={MINI_TD}>
                          {b.earned_items.length
                            ? b.earned_items
                                .map((it) => `${shortDay(it.date)} ${it.name} (${REASON[it.reason] ?? it.reason})`)
                                .join(" · ")
                            : "—"}
                        </td>
                      </>
                    ) : (
                      <td className={cn(MINI_TD, "text-[#475569]")} colSpan={5}>
                        {b ? "Doesn't earn comp days." : "Couldn't load."}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-1 text-[12px] text-[#475569]">
        Upcoming holidays count right away. If someone then doesn&apos;t work a holiday that is one of their work days,
        that comp day is taken back.
      </p>
    </div>
  );
}
