"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { ErrorBanner } from "@/components/ui/panel";
import { usePhoneInfo } from "@/components/ui/phone";
import { SelectMenu } from "@/components/ui/select-menu";
import { describeError, isStatus } from "@/lib/api-errors";
import { downloadCsv } from "@/lib/csv";
import {
  fetchFieldCalendarAll,
  fetchFieldCalendarOne,
} from "@/lib/hr-working-record-api";
import { laToday, shiftYmd } from "@/lib/la-date";
import { cn } from "@/lib/utils";
import type {
  FieldCalendarDay,
  FieldCalendarPerson,
  FieldRole,
} from "@/types/hr-working-record";

import { profileSection } from "./fields";
import {
  HR_BTN_CLASS,
  HR_BTN_PRIMARY_CLASS,
  HR_CARD_CLASS,
  HR_CARD_HEADER_CLASS,
  HR_CARD_TITLE_CLASS,
  HR_EMPTY_CLASS,
} from "./legacy-ui";
import { SnapshotDialog, type SnapshotTarget } from "./snapshot-dialog";
import {
  dayHeader,
  EXPORT_HEADERS,
  exportRows,
  filterPeople,
  groupRuns,
  hasText,
  monthGrid,
  monthRange,
  monthTitle,
  jobLabel,
  jobMatches,
  NO_FILTER,
  roundLabel,
  runTitle,
  isNotCompleted,
  totalsOf,
  tourOptions,
  weekDays,
  weekTitle,
  WORK_FILTER_OPTIONS,
  WORK_SECTIONS,
  type WorkFilter,
  type WorkingRecordFilter,
} from "./working-record-utils";

/**
 * Settings › Human Resource › Working Record（置顶 86，Annie「working record这里全部同意推荐，动手」，preview v2
 * https://claude.ai/artifact/U951qPXH1hNBzLbuSGY6Hm）：
 * Q1 C 默认周表看所有人（Drivers / Guides 两节），点名字看此人月历 + 当月合计；Q2 A 格子写角色色 + 团名 + 车号，
 * 📷 有快照、虚线 + live 未存档；Q3 A 快照弹窗；Q4 A 合计 + ⬇ Export for payroll（CSV）；Hours 不做（Annie 2026-11-05「上下班是打卡」）；
 * Q6 A 📷 只给也能看 Live drivers 的人（canSnapshot）。整块先只 Super Admin 可见（hr-view 按开关 hr_working_record 判）。
 * 只看不改：没有要存的东西。
 */

type Mode =
  | { view: "all"; span: "week" | "month"; anchor: string }
  | {
      view: "person";
      hrId: number;
      name: string;
      anchor: string;
      back: "week" | "month";
    };

type Load<T> =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: T };

export function WorkingRecord({
  canSnapshot,
  onUnauthorized,
}: {
  canSnapshot: boolean;
  onUnauthorized: () => void;
}) {
  const today = laToday();
  const [mode, setMode] = useState<Mode>({
    view: "all",
    span: "week",
    anchor: today,
  });
  const [reloadKey, setReloadKey] = useState(0);
  const [load, setLoad] = useState<Load<FieldCalendarPerson[]>>({
    kind: "loading",
  });
  const [snapshot, setSnapshot] = useState<SnapshotTarget | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  /** 筛选（Annie 2026-12-28「然后做个filter」「这里的work改成Role」）：只筛这张总表的显示；换周 / 换月、进出个人月历都保留。不存。 */
  const [filter, setFilter] = useState<WorkingRecordFilter>(NO_FILTER);
  const info = usePhoneInfo("About Working Record");

  /** 这一页要的天：周表七天；按月叠的周表 / 月历是整月补满的周。 */
  const weeks = useMemo(
    () =>
      mode.view === "all" && mode.span === "week"
        ? [weekDays(mode.anchor)]
        : monthGrid(mode.anchor),
    [mode],
  );
  /** 合计 / Export 只算这段（月历前后补的格子不算）。 */
  const range = useMemo(
    () =>
      mode.view === "all" && mode.span === "week"
        ? { from: weeks[0][0], to: weeks[0][6] }
        : monthRange(mode.anchor),
    [mode, weeks],
  );
  const fetchFrom = weeks[0][0];
  const fetchTo = weeks[weeks.length - 1][6];
  const personId = mode.view === "person" ? mode.hrId : null;

  const applyError = useCallback(
    (error: unknown) => {
      if (isStatus(error, 401)) onUnauthorized();
      else if (isStatus(error, 404)) setLoad({ kind: "missing" });
      // 后端 require_widget：开关 hr_working_record 没对这个人开（例如页开着时 Super Admin 刚关掉）。
      else if (isStatus(error, 403)) setLoad({ kind: "forbidden" });
      else setLoad({ kind: "error", message: describeError(error) });
    },
    [onUnauthorized],
  );

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoad({ kind: "loading" });
    (async () => {
      try {
        const people =
          personId === null
            ? (await fetchFieldCalendarAll(fetchFrom, fetchTo, signal)).people
            : [
                await fetchFieldCalendarOne(
                  personId,
                  fetchFrom,
                  fetchTo,
                  signal,
                ),
              ];
        if (!signal.aborted) setLoad({ kind: "ready", data: people });
      } catch (error) {
        if (!signal.aborted) applyError(error);
      }
    })();
    return () => controller.abort();
  }, [personId, fetchFrom, fetchTo, reloadKey, applyError]);

  const people = load.kind === "ready" ? load.data : [];

  function step(dir: -1 | 1) {
    setMode((m) => {
      if (m.view === "all" && m.span === "week") {
        return { ...m, anchor: shiftYmd(m.anchor, dir * 7) };
      }
      const [y, mo] = m.anchor.split("-").map(Number);
      const next = new Date(Date.UTC(y, mo - 1 + dir, 1))
        .toISOString()
        .slice(0, 10);
      return { ...m, anchor: next };
    });
  }

  /** Q4 A：Export 一律是整月（周表看的是哪一周，就导出那周起始日所在的月）；周表的数据不够整月就另读一次。 */
  async function runExport() {
    if (exporting) return;
    const month = monthRange(mode.anchor);
    const name =
      mode.view === "person"
        ? `${mode.name.replace(/[^A-Za-z0-9]+/g, "-")}_`
        : "";
    setExporting(true);
    setExportError(null);
    try {
      const rows =
        fetchFrom <= month.from && fetchTo >= month.to
          ? people
          : (await fetchFieldCalendarAll(month.from, month.to)).people;
      downloadCsv(
        `working-record_${name}${month.from}_${month.to}.csv`,
        EXPORT_HEADERS,
        exportRows(rows, month.from, month.to),
      );
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else if (isStatus(error, 403)) setLoad({ kind: "forbidden" });
      else setExportError(`Could not export — ${describeError(error)}`);
    } finally {
      setExporting(false);
    }
  }

  function openPerson(p: FieldCalendarPerson) {
    setMode((m) => ({
      view: "person",
      hrId: p.hr_id,
      name: p.name,
      anchor: m.anchor,
      back: m.view === "all" ? m.span : m.back,
    }));
  }

  const onThisPeriod =
    mode.view === "all" && mode.span === "week"
      ? weeks[0].includes(today)
      : mode.anchor.slice(0, 7) === today.slice(0, 7);
  const title =
    mode.view === "all" && mode.span === "week"
      ? weekTitle(weeks[0])
      : monthTitle(range.from);
  const canExport = load.kind === "ready";
  const filterText = [
    WORK_FILTER_OPTIONS.find((o) => o.value && o.value === filter.work)?.label,
    filter.tour,
  ]
    .filter(Boolean)
    .join(" · ");
  const shown =
    mode.view === "all" && filterText
      ? filterPeople(people, filter, range.from, range.to)
      : people;

  return (
    <div data-working-record>
      <p className="mb-3 text-[12px] text-[#888] night:text-white/55">
        What each driver and guide did each day, for payroll.
        {info.button}
      </p>
      <div
        className={cn(
          "mb-3 max-w-[760px] text-[12px] text-[#888] night:text-white/55",
          info.hide,
        )}
      >
        Click a name for that person&apos;s month and totals.
        {canSnapshot ? " 📷 opens that day's snapshot." : ""} A dashed box means
        nobody has clicked Completed on Dispatch for that day yet.
      </div>

      <div
        data-wr-bar
        className="mb-3 flex flex-wrap items-center gap-2 text-[12.5px]"
      >
        {mode.view === "person" ? (
          <>
            <button
              type="button"
              data-wr-back
              onClick={() =>
                setMode({ view: "all", span: mode.back, anchor: mode.anchor })
              }
              className={HR_BTN_CLASS}
            >
              ← All people
            </button>
            <span
              data-wr-person
              className="text-[14px] font-bold text-white night:text-white"
            >
              {mode.name}
              {load.kind === "ready" && people[0]?.position ? (
                <span className="font-normal text-white/70">
                  {" "}
                  · {positionLabel(people[0].position)}
                </span>
              ) : null}
            </span>
          </>
        ) : (
          <div role="group" aria-label="Period" className="flex gap-1.5">
            {(["week", "month"] as const).map((s) => (
              <button
                key={s}
                type="button"
                data-wr-span={s}
                aria-pressed={mode.span === s}
                onClick={() => setMode({ ...mode, span: s })}
                className={
                  mode.span === s ? HR_BTN_PRIMARY_CLASS : HR_BTN_CLASS
                }
              >
                {s === "week" ? "Week" : "Month"}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          aria-label="Previous"
          data-wr-prev
          onClick={() => step(-1)}
          className={HR_BTN_CLASS}
        >
          ‹
        </button>
        <span
          data-wr-title
          className="font-semibold whitespace-nowrap text-white night:text-white"
        >
          {title}
        </span>
        <button
          type="button"
          aria-label="Next"
          data-wr-next
          onClick={() => step(1)}
          className={HR_BTN_CLASS}
        >
          ›
        </button>
        {!onThisPeriod ? (
          <button
            type="button"
            data-wr-today
            onClick={() => setMode({ ...mode, anchor: today })}
            className={HR_BTN_CLASS}
          >
            {mode.view === "all" && mode.span === "week"
              ? "This week"
              : "This month"}
          </button>
        ) : null}
        {mode.view === "all" ? (
          <div
            data-wr-filter
            className="flex gap-1.5 max-sm:grid max-sm:w-full max-sm:grid-cols-2 sm:ml-2"
          >
            <SelectMenu<WorkFilter>
              aria-label="Filter by role"
              data-wr-filter-work
              value={filter.work}
              options={WORK_FILTER_OPTIONS}
              onChange={(work) => setFilter((f) => ({ ...f, work }))}
              renderValue={(o) => <>Role: {o?.label}</>}
              className={HR_BTN_CLASS}
            />
            <SelectMenu
              aria-label="Filter by tour"
              data-wr-filter-tour
              value={filter.tour}
              options={[
                { value: "", label: "All" },
                ...tourOptions(people, range.from, range.to, filter.tour),
              ]}
              onChange={(tour) => setFilter((f) => ({ ...f, tour }))}
              renderValue={(o) => <>Tour: {o?.label}</>}
              className={HR_BTN_CLASS}
            />
          </div>
        ) : null}
        {mode.view === "all" && filterText ? (
          <span
            data-wr-export-note
            className="ml-auto text-[11.5px] text-white/70"
          >
            exports everyone
          </span>
        ) : null}
        <button
          type="button"
          data-wr-export
          disabled={!canExport || exporting}
          onClick={() => void runExport()}
          className={cn(
            HR_BTN_CLASS,
            !(mode.view === "all" && filterText) && "ml-auto",
          )}
        >
          {exporting ? "Preparing…" : "⬇ Export for payroll"}
        </button>
      </div>
      {filterText ? (
        <p data-wr-filter-note className="mb-3 text-[12.5px] text-white/85">
          {mode.view === "person" ? (
            <>This is the full month and totals. The filter is not used here.</>
          ) : (
            <>
              Filtered: <b className="text-white">{filterText}</b>. Everything
              else is hidden.{" "}
              <button
                type="button"
                data-wr-filter-clear
                data-phone-keep
                onClick={() => setFilter(NO_FILTER)}
                className="cursor-pointer font-semibold text-[#7ab3e0] underline"
              >
                Clear
              </button>
            </>
          )}
        </p>
      ) : null}
      {exportError ? (
        <p
          role="alert"
          data-wr-export-error
          className="mb-3 text-[12.5px] text-[#f87171]"
        >
          {exportError}
        </p>
      ) : null}

      {load.kind === "error" ? (
        <ErrorBanner
          actionLabel="Retry"
          onAction={() => setReloadKey((k) => k + 1)}
        >
          Could not load the Working Record: {load.message}
        </ErrorBanner>
      ) : load.kind === "missing" ? (
        <div data-wr-missing className={HR_CARD_CLASS}>
          <p className={HR_EMPTY_CLASS}>
            The Working Record is not available on the server yet.
          </p>
        </div>
      ) : load.kind === "forbidden" ? (
        <div data-wr-forbidden className={HR_CARD_CLASS}>
          <p className={HR_EMPTY_CLASS}>
            The Working Record is not open to you yet. Ask a Super Admin if you
            need it.
          </p>
        </div>
      ) : mode.view === "person" ? (
        <PersonMonth
          person={people[0] ?? null}
          loading={load.kind === "loading"}
          weeks={weeks}
          range={range}
          today={today}
          canSnapshot={canSnapshot}
          onSnapshot={setSnapshot}
        />
      ) : filterText && load.kind === "ready" && !shown.length ? (
        <div data-wr-filter-empty className={HR_CARD_CLASS}>
          <p className={HR_EMPTY_CLASS}>
            {filter.work === "relay" && filter.tour
              ? "No matches. Relay is not part of a tour: set Tour to All to see relay."
              : "No matches in this period."}
          </p>
        </div>
      ) : (
        <AllPeople
          people={shown}
          allPeople={people}
          filter={filter}
          loading={load.kind === "loading"}
          weeks={weeks}
          range={range}
          today={today}
          canSnapshot={canSnapshot}
          onOpen={openPerson}
          onSnapshot={setSnapshot}
        />
      )}

      {snapshot ? (
        <SnapshotDialog
          target={snapshot}
          onClose={() => setSnapshot(null)}
          onUnauthorized={onUnauthorized}
        />
      ) : null}
    </div>
  );
}

function positionLabel(position: string): string {
  if (position === "driver") return "Driver";
  if (position === "guide") return "Guide";
  if (position === "both") return "Driver + Guide";
  return "Position not set";
}

interface GridProps {
  weeks: string[][];
  range: { from: string; to: string };
  today: string;
  canSnapshot: boolean;
  onSnapshot: (t: SnapshotTarget) => void;
}

function AllPeople({
  people,
  allPeople,
  filter,
  loading,
  weeks,
  range,
  today,
  canSnapshot,
  onOpen,
  onSnapshot,
}: GridProps & {
  /** 筛过的人（没开筛选时 = 全部）。 */
  people: FieldCalendarPerson[];
  /** 没筛的全部人：日期下面的 Not completed 说的是那一天，不跟着筛。 */
  allPeople: FieldCalendarPerson[];
  filter: WorkingRecordFilter;
  loading: boolean;
  onOpen: (p: FieldCalendarPerson) => void;
}) {
  const notCompleted = useMemo(
    () =>
      new Set(
        allPeople.flatMap((p) =>
          p.days.filter(isNotCompleted).map((d) => d.date),
        ),
      ),
    [allPeople],
  );
  return (
    <>
      {WORK_SECTIONS.map((section) => {
        const list = people
          .filter((p) => profileSection(p.position) === section.key)
          .sort((a, b) => a.name.localeCompare(b.name));
        const filtering = !loading && (filter.work || filter.tour);
        if ((section.key === "unset" || filtering) && !list.length) return null;
        return (
          <section
            key={section.key}
            data-wr-section={section.key}
            className={HR_CARD_CLASS}
          >
            <div className={HR_CARD_HEADER_CLASS}>
              <h3 className={HR_CARD_TITLE_CLASS}>
                {section.title} — {loading ? "…" : list.length}
              </h3>
              <span className="text-[11.5px] text-[#555] night:text-white/55">
                {section.note}
                {list.length ? " · click a name for the month" : ""}
              </span>
            </div>
            {loading ? (
              <p className={HR_EMPTY_CLASS}>Loading…</p>
            ) : !list.length ? (
              <p className={HR_EMPTY_CLASS}>
                No {section.title.toLowerCase()} worked in this period.
              </p>
            ) : (
              <div className="overflow-x-auto">
                {/* 136 题 2 A：Not completed 每天只写一次，写在日期下面（Completed 按天点，同一天所有人一样）。 */}
                <table className="w-full min-w-[860px] table-fixed border-collapse text-[11.5px]">
                  <colgroup>
                    <col className="w-[130px]" />
                    {weeks[0].map((d) => (
                      <col key={d} />
                    ))}
                  </colgroup>
                  {weeks.map((week) => (
                    <tbody key={week[0]} data-wr-week={week[0]}>
                      <tr>
                        <th className="border-b-[0.5px] border-black/10 bg-[#fafafa] px-2 py-1.5 text-left text-[11px] font-semibold night:border-white/10 night:bg-white/[.03]">
                          Name
                        </th>
                        {week.map((d) => (
                          <th
                            key={d}
                            className={cn(
                              "border-b-[0.5px] border-black/10 bg-[#fafafa] px-2 py-1.5 text-left text-[11px] font-semibold night:border-white/10 night:bg-white/[.03]",
                              d === today &&
                                "text-[#1d4ed8] night:text-sky-300",
                              (d < range.from || d > range.to) && "opacity-40",
                            )}
                          >
                            {dayHeader(d)}
                            {d >= range.from &&
                            d <= range.to &&
                            notCompleted.has(d) ? (
                              <NotCompletedLabel block />
                            ) : null}
                          </th>
                        ))}
                      </tr>
                      {list.map((p) => {
                        const byDate = new Map(p.days.map((d) => [d.date, d]));
                        return (
                          <tr key={p.hr_id} data-wr-row={p.hr_id}>
                            <td className="border-b-[0.5px] border-black/[.06] px-2 py-1.5 align-top night:border-white/[.06]">
                              <button
                                type="button"
                                data-wr-name={p.hr_id}
                                onClick={() => onOpen(p)}
                                className="cursor-pointer text-left text-[12px] font-bold text-[#1f4e79] underline night:text-sky-300"
                              >
                                {p.name}
                              </button>
                            </td>
                            {week.map((d) => {
                              const outside = d < range.from || d > range.to;
                              const day = outside ? undefined : byDate.get(d);
                              return (
                                <td
                                  key={d}
                                  data-wr-cell={`${p.hr_id}|${d}`}
                                  className={cn(
                                    "h-[54px] border-b-[0.5px] border-l-[0.5px] border-black/[.06] px-1.5 py-1 align-top night:border-white/[.06]",
                                    outside &&
                                      "bg-black/[.03] night:bg-white/[.02]",
                                  )}
                                >
                                  {day ? (
                                    <DayJobs
                                      day={day}
                                      filter={filter}
                                      person={p}
                                      canSnapshot={canSnapshot}
                                      onSnapshot={onSnapshot}
                                    />
                                  ) : null}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  ))}
                </table>
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}

function PersonMonth({
  person,
  loading,
  weeks,
  range,
  today,
  canSnapshot,
  onSnapshot,
}: GridProps & { person: FieldCalendarPerson | null; loading: boolean }) {
  if (loading || !person) {
    return (
      <div className={HR_CARD_CLASS}>
        <p className={HR_EMPTY_CLASS}>Loading…</p>
      </div>
    );
  }
  const byDate = new Map(person.days.map((d) => [d.date, d]));
  const totals = totalsOf(person.days, range.from, range.to);
  return (
    <div className="flex flex-wrap items-start gap-4">
      <section
        data-wr-month
        className={cn(HR_CARD_CLASS, "min-w-0 flex-[2_1_520px] p-2.5")}
      >
        <div className="overflow-x-auto">
          <div className="grid min-w-[560px] grid-cols-7 gap-1">
            {weeks[0].map((d) => (
              <div
                key={d}
                className="px-1 py-0.5 text-[11px] font-semibold text-[#555] night:text-white/55"
              >
                {dayHeader(d).split(" ")[0]}
              </div>
            ))}
            {weeks.flat().map((d) => {
              const outside = d < range.from || d > range.to;
              const day = outside ? undefined : byDate.get(d);
              return (
                <div
                  key={d}
                  data-wr-cell={`${person.hr_id}|${d}`}
                  className={cn(
                    "min-h-[70px] rounded-[6px] border-[0.5px] px-1 py-0.5 text-[11px]",
                    outside
                      ? "border-dashed border-black/15 opacity-50 night:border-white/15"
                      : "border-black/[.12] bg-white night:border-white/10 night:bg-white/[.03]",
                  )}
                >
                  <div
                    className={cn(
                      "text-[10.5px] text-[#555] night:text-white/55",
                      d === today &&
                        "font-bold text-[#1d4ed8] night:text-sky-300",
                    )}
                  >
                    {Number(d.slice(8))}
                    {day && isNotCompleted(day) ? <NotCompletedLabel /> : null}
                  </div>
                  {day ? (
                    <DayJobs
                      day={day}
                      person={person}
                      canSnapshot={canSnapshot}
                      onSnapshot={onSnapshot}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </section>
      <section
        data-wr-totals
        className={cn(HR_CARD_CLASS, "min-w-[280px] flex-[1_1_280px]")}
      >
        <div className={HR_CARD_HEADER_CLASS}>
          <h3 className={HR_CARD_TITLE_CLASS}>
            {monthTitle(range.from).split(" ")[0]} totals
          </h3>
          {totals.notCompletedDays ? (
            <span
              data-wr-totals-nc
              className="text-[11px] text-[#b45309] night:text-amber-300"
            >
              includes {totals.notCompletedDays} day
              {totals.notCompletedDays === 1 ? "" : "s"} not completed
            </span>
          ) : null}
        </div>
        <table className="w-full border-collapse text-[12px]">
          <tbody>
            <TotalsHead label="Worked" />
            <TotalsRow
              label="Days as Driver"
              note={
                // Annie 2026-12-28「合计加上 relay only 小字」。
                totals.relayOnlyDays
                  ? `${totals.relayOnlyDays} of these: relay only`
                  : undefined
              }
              value={totals.days.driver}
            />
            <TotalsRow label="Days as Guide" value={totals.days.guide} />
            <TotalsRow
              label="Days as Driver & Guide"
              value={totals.days.both}
            />
            {/* Relay 助理（后端 migrate_v206）：只记录、不算工资；当过才出这一行。 */}
            {totals.assistantDays ? (
              <TotalsRow
                label="Days as Relay assistant (not paid)"
                value={totals.assistantDays}
              />
            ) : null}
            <TotalsHead label="By tour" />
            {totals.byTour.length ? (
              totals.byTour.map((t) => (
                <TotalsRow key={t.title} label={t.title} value={t.count} />
              ))
            ) : (
              <tr>
                <td colSpan={2} className="px-2.5 py-1.5 text-[#8a8a8a]">
                  No tours this month.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function TotalsHead({ label }: { label: string }) {
  return (
    <tr>
      <th
        colSpan={2}
        className="border-b-[0.5px] border-black/[.08] bg-[#fafafa] px-2.5 py-1 text-left text-[11px] font-semibold text-[#555] night:border-white/10 night:bg-white/[.03] night:text-white/55"
      >
        {label}
      </th>
    </tr>
  );
}

function TotalsRow({
  label,
  note,
  value,
}: {
  label: string;
  note?: string;
  value: number | string;
}) {
  return (
    <tr>
      <td className="border-b-[0.5px] border-black/[.08] px-2.5 py-1 night:border-white/10">
        {label}
        {note ? (
          <span className="block text-[10.5px] text-[#555] night:text-white/55">
            {note}
          </span>
        ) : null}
      </td>
      <td className="border-b-[0.5px] border-black/[.08] px-2.5 py-1 text-right tabular-nums night:border-white/10">
        {value}
      </td>
    </tr>
  );
}

const ROLE_TEXT: Record<FieldRole, string> = {
  driver: "text-[#1d4ed8] night:text-[#93c5fd]",
  guide: "text-[#7c3aed] night:text-[#c4b5fd]",
  both: "text-[#0f766e] night:text-[#5eead4]",
  // Relay 助理：跟 relay 同色系，只有粉边框、不填底（Annie 2026-12-28；原来是灰卡）。
  relay_assistant: "text-[#9d174d] night:text-[#f9a8d4]",
};
/** 卡片底色跟角色走（126，Annie 2026-11-12「全部选A，动手」）：中间一档，live 卡也上；night 用同色系深底、角色字换浅色。 */
const ROLE_BG: Record<FieldRole, string> = {
  driver: "bg-[#dbeafe] night:bg-[#1e3a8a]/50",
  guide: "bg-[#ede9fe] night:bg-[#4c1d95]/50",
  both: "bg-[#ccfbf1] night:bg-[#134e4a]/60",
  // 同 relay 的粉色，但只有边框、不填底（不算工资）。
  relay_assistant: "",
};
/** 开 relay 车的那一趟用粉色，和开团的蓝色分开（Annie 2026-12-28，preview CZ1kw4dZMdUSPzFYNs5wEf 第 6 版「动手」）。 */
const RELAY_COLOR = {
  bg: "bg-[#fbcfe8] night:bg-[#9d174d]/70",
  text: "text-[#9d174d] night:text-[#fbcfe8]",
};

function DayJobs({
  day,
  filter = NO_FILTER,
  person,
  canSnapshot,
  onSnapshot,
}: {
  day: FieldCalendarDay;
  /** 不给 = 不筛（个人月历）。 */
  filter?: WorkingRecordFilter;
  person: FieldCalendarPerson;
  canSnapshot: boolean;
  onSnapshot: (t: SnapshotTarget) => void;
}) {
  // 136 题 1 A：虚线框只标 Dispatch 还没点 Completed 的天（看 status，不看 source），卡上不再写 live。
  const notDone = isNotCompleted(day);
  const all = groupRuns(day.runs);
  const jobs = all.length ? all : [null];
  const showCam = canSnapshot && day.snapshot;
  return (
    <>
      {jobs
        .filter((job) => jobMatches(job, filter))
        .map((job, i) => {
          const role: FieldRole = job?.role ?? day.role;
          const title = job ? runTitle(job.run) : "";
          const color =
            job && role !== "relay_assistant" && roundLabel(job.run)
              ? RELAY_COLOR
              : { bg: ROLE_BG[role], text: ROLE_TEXT[role] };
          return (
            <span
              key={i}
              data-wr-job
              data-wr-not-completed={notDone ? "" : undefined}
              data-wr-role={role}
              className={cn(
                "mb-[3px] block rounded-[5px] border-[0.5px] px-[5px] py-0.5 leading-[1.3] text-[#1a1a1a] night:text-white/90",
                color.bg,
                notDone
                  ? "border border-dashed border-[#b45309]"
                  : role === "relay_assistant"
                    ? "border-[#db2777] night:border-[#f472b6]"
                    : "border-black/15 night:border-white/15",
              )}
            >
              <b className={cn("block text-[10.5px]", color.text)}>
                {jobLabel(role, job?.run)}
                {showCam && i === 0 ? (
                  <button
                    type="button"
                    data-wr-cam={`${person.hr_id}|${day.date}`}
                    aria-label={`Open the snapshot for ${person.name} on ${day.date}`}
                    onClick={() =>
                      onSnapshot({
                        hrId: person.hr_id,
                        name: person.name,
                        date: day.date,
                        kind: day.role === "guide" ? "guide" : "driver",
                        other: day.role === "both" ? "guide" : null,
                      })
                    }
                    className="float-right cursor-pointer text-[11px]"
                  >
                    📷
                  </button>
                ) : null}
              </b>
              {hasText(title) ? (
                title
              ) : (
                <span className="text-[#8a8a8a] italic">no tour name</span>
              )}
              {" · "}
              {job && hasText(job.run.van) ? (
                job.run.van
              ) : (
                <span className="text-[#8a8a8a] italic">no van</span>
              )}
            </span>
          );
        })}
    </>
  );
}

/** 136 题 2 A：普通文字，橙棕加粗（night 浅黄），不做胶囊、不用蓝色。周表写在日期下一行（block），月历写在号码旁。 */
function NotCompletedLabel({ block = false }: { block?: boolean }) {
  return (
    <span
      data-wr-nc-label
      className={cn(
        "text-[10.5px] font-bold text-[#b45309] night:text-[#fcd34d]",
        block ? "mt-px block" : "ml-1",
      )}
    >
      Not completed
    </span>
  );
}
