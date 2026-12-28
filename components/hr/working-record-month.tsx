"use client";

import { Fragment, useEffect, useMemo, useRef } from "react";

import { cn } from "@/lib/utils";
import type {
  FieldCalendarDay,
  FieldCalendarPerson,
  FieldRole,
  FieldRun,
} from "@/types/hr-working-record";

import { profileSection } from "./fields";
import {
  HR_CARD_CLASS,
  HR_CARD_HEADER_CLASS,
  HR_CARD_TITLE_CLASS,
  HR_EMPTY_CLASS,
} from "./legacy-ui";
import {
  groupRuns,
  hasText,
  isNotCompleted,
  jobColor,
  monthDays,
  monthTitle,
  ROLE_BG,
  ROLE_LABEL,
  ROLE_TEXT,
  roundShort,
  runTitle,
  totalsOf,
  WORK_SECTIONS,
} from "./working-record-utils";

/**
 * ⚠ PREVIEW（Annie 还没说「动手」，不合 main）：Working Record 的 Month = 一个月一张表。
 * Annie：Q10 备注「同时也把HR的work record也换成这种排列方式」+ 12-28「4题都按推荐」第 1 题 (a)。
 * 排法同 7 Days › Monthly availability：名字左边固定、1～31 号连成一条、每格写团简称、行尾合计。
 */
export function MonthTable({
  people,
  loading,
  range,
  today,
  withVans,
  onOpen,
  onOpenDay,
}: {
  people: FieldCalendarPerson[];
  loading: boolean;
  range: { from: string; to: string };
  today: string;
  /** 第 1 题 B 的样子：格子里多写一行车号。 */
  withVans: boolean;
  onOpen: (p: FieldCalendarPerson) => void;
  onOpenDay: (p: FieldCalendarPerson, d: FieldCalendarDay) => void;
}) {
  const days = useMemo(() => monthDays(range.from), [range.from]);
  const notCompleted = useMemo(
    () =>
      new Set(
        people.flatMap((p) => p.days.filter(isNotCompleted).map((d) => d.date)),
      ),
    [people],
  );
  const totals = useMemo(
    () =>
      new Map(
        people.map((p) => [p.hr_id, totalsOf(p.days, range.from, range.to)]),
      ),
    [people, range.from, range.to],
  );
  // 当过 Relay 助理才出这一列（同个人月历的「Days as Relay assistant (not paid)」）。
  const withAssistant = [...totals.values()].some((t) => t.assistantDays > 0);
  const totalCols = withAssistant ? 5 : 4;

  // 放不下一屏时（手机）：打开就滚到今天，不用从 1 号划过来。
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current;
    const cell = box?.querySelector<HTMLElement>("[data-wrm-today]");
    const name = box?.querySelector<HTMLElement>("[data-wrm-name-head]");
    if (!box || !cell || !name || box.scrollWidth <= box.clientWidth) return;
    box.scrollLeft =
      cell.offsetLeft + cell.offsetWidth * 2 - box.clientWidth + 2;
  }, [loading, range.from]);

  if (loading || !people.length) {
    return (
      <div className={HR_CARD_CLASS}>
        <p className={HR_EMPTY_CLASS}>
          {loading ? "Loading…" : "No one worked in this period."}
        </p>
      </div>
    );
  }

  return (
    <section data-wr-month-table className={HR_CARD_CLASS}>
      <div className={HR_CARD_HEADER_CLASS}>
        <h3 className={HR_CARD_TITLE_CLASS}>{monthTitle(range.from)}</h3>
        <Legend withAssistant={withAssistant} />
      </div>
      <div ref={scroller} className="relative overflow-x-auto">
        <table
          className={cn(
            "w-full table-fixed border-separate border-spacing-0 text-[11px]",
            // 尺寸同 Monthly availability：窄屏 名字 126 / 日期 28 / 合计 40；1400 起 150 / 30 / 46；手机 96 / 34 / 40。
            "[--day:28px] [--name:126px] [--sum:40px] max-sm:[--day:34px] max-sm:[--name:96px] min-[1400px]:[--day:30px] min-[1400px]:[--name:150px] min-[1400px]:[--sum:46px]",
          )}
          style={{
            minWidth: `calc(var(--name) + ${days.length} * var(--day) + ${totalCols} * var(--sum))`,
          }}
        >
          <colgroup>
            <col className="w-(--name)" />
            {days.map((d) => (
              <col key={d} />
            ))}
            {Array.from({ length: totalCols }, (_, i) => (
              <col key={i} className="w-(--sum)" />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th
                data-wrm-name-head
                className={cn(
                  HEAD,
                  NAME,
                  "bg-[#fafafa] px-2 text-left night:bg-[#1b2433]",
                )}
              >
                Name
              </th>
              {days.map((d) => (
                <th
                  key={d}
                  data-wrm-today={d === today ? "" : undefined}
                  className={cn(
                    HEAD,
                    dayEdges(d, today),
                    "text-center",
                    d === today && "text-[#1d4ed8] night:text-sky-300",
                  )}
                >
                  <span className="block text-[9.5px] font-normal">
                    {"SMTWTFS"[weekday(d)]}
                  </span>
                  {Number(d.slice(8))}
                  <span
                    title={
                      notCompleted.has(d)
                        ? "Not completed on Dispatch yet"
                        : undefined
                    }
                    className="block h-[11px] text-[9px] leading-[11px] font-bold text-[#b45309] night:text-[#fcd34d]"
                  >
                    {notCompleted.has(d) ? "NC" : ""}
                  </span>
                </th>
              ))}
              <TotalHead first>Driver</TotalHead>
              <TotalHead>Guide</TotalHead>
              <TotalHead>Driver & Guide</TotalHead>
              {withAssistant ? (
                <TotalHead>Relay asst. not paid</TotalHead>
              ) : null}
              <TotalHead>Total days</TotalHead>
            </tr>
          </thead>
          {WORK_SECTIONS.map((section) => {
            const list = people
              .filter((p) => profileSection(p.position) === section.key)
              .sort((a, b) => a.name.localeCompare(b.name));
            if (section.key === "unset" && !list.length) return null;
            return (
              <tbody key={section.key} data-wr-section={section.key}>
                <tr>
                  <th
                    colSpan={1 + days.length + totalCols}
                    className="border-b-[0.5px] border-black/10 bg-[#f1efe9] px-2 py-1 text-left text-[11.5px] font-semibold night:border-white/10 night:bg-white/[.07]"
                  >
                    <span className="sticky left-2">
                      {section.title} — {list.length}
                      <span className="ml-2 font-normal text-[#555] night:text-white/55">
                        {list.length
                          ? section.note
                          : `No ${section.title.toLowerCase()} worked in this period.`}
                      </span>
                    </span>
                  </th>
                </tr>
                {list.map((p) => {
                  const byDate = new Map(p.days.map((d) => [d.date, d]));
                  const t = totals.get(p.hr_id)!;
                  return (
                    <tr key={p.hr_id} data-wr-row={p.hr_id}>
                      <td
                        className={cn(
                          CELL,
                          NAME,
                          "bg-paper px-2 night:bg-[#141c2a]",
                        )}
                      >
                        <button
                          type="button"
                          data-wr-name={p.hr_id}
                          data-phone-keep
                          onClick={() => onOpen(p)}
                          className="cursor-pointer text-left text-[12px] leading-[1.2] font-bold text-[#1f4e79] underline night:text-sky-300"
                        >
                          {p.name}
                        </button>
                      </td>
                      {days.map((d) => {
                        const day = byDate.get(d);
                        return (
                          <td
                            key={d}
                            data-wr-cell={`${p.hr_id}|${d}`}
                            className={cn(
                              CELL,
                              dayEdges(d, today),
                              "h-[30px] px-[0.5px] py-px text-center",
                            )}
                          >
                            {day ? (
                              <DayButton
                                day={day}
                                person={p}
                                withVans={withVans}
                                onClick={() => onOpenDay(p, day)}
                              />
                            ) : null}
                          </td>
                        );
                      })}
                      <Total first value={t.days.driver} role="driver" />
                      <Total value={t.days.guide} role="guide" />
                      <Total value={t.days.both} role="both" />
                      {withAssistant ? (
                        <Total value={t.assistantDays} role="relay_assistant" />
                      ) : null}
                      <Total
                        value={t.days.driver + t.days.guide + t.days.both}
                      />
                    </tr>
                  );
                })}
              </tbody>
            );
          })}
        </table>
      </div>
    </section>
  );
}

const HEAD =
  "border-b-[0.5px] border-black/15 bg-[#fafafa] py-1 text-[11px] font-semibold night:border-white/10 night:bg-white/[.03]";
const CELL =
  "border-b-[0.5px] border-black/[.08] align-middle night:border-white/[.08]";
const NAME =
  "sticky left-0 z-10 border-r border-r-black/20 night:border-r-white/20";

function weekday(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** 周末底色、周日左边粗线、今天左右蓝线（同 Monthly availability）。 */
function dayEdges(ymd: string, today: string): string {
  const w = weekday(ymd);
  return cn(
    (w === 0 || w === 6) && "bg-black/[.035] night:bg-white/[.04]",
    ymd === today
      ? // 蓝线画在格子边上（不占格子的宽，字才放得下）。
        "relative border-l-[0.5px] border-l-transparent after:pointer-events-none after:absolute after:inset-y-0 after:-right-px after:-left-px after:border-x-2 after:border-[#3b82f6] after:content-['']"
      : w === 0
        ? "border-l-2 border-l-black/25 night:border-l-white/25"
        : "border-l-[0.5px] border-l-black/[.08] night:border-l-white/[.08]",
  );
}

function TotalHead({
  children,
  first = false,
}: {
  children: React.ReactNode;
  first?: boolean;
}) {
  return (
    <th
      className={cn(
        HEAD,
        "px-0.5 text-center text-[10px] leading-[1.15] max-[1399px]:text-[9px]",
        first && "border-l-2 border-l-black/25 night:border-l-white/25",
      )}
    >
      {children}
    </th>
  );
}

function Total({
  value,
  role,
  first = false,
}: {
  value: number;
  role?: FieldRole;
  first?: boolean;
}) {
  return (
    <td
      className={cn(
        CELL,
        "text-center text-[12px] tabular-nums",
        first && "border-l-2 border-l-black/25 night:border-l-white/25",
        !value
          ? "text-[#8a8a8a] night:text-white/40"
          : role
            ? ROLE_TEXT[role]
            : "font-bold",
      )}
    >
      {value}
    </td>
  );
}

function shortOf(run: FieldRun): string {
  return (
    run.short?.trim() || run.tour_name?.trim() || run.title?.trim() || "No name"
  );
}

/** 一天一格：relay 写 R1 / R2（同一行），每个团一行简称；点开看全名、车号、📷。 */
function DayButton({
  day,
  person,
  withVans,
  onClick,
}: {
  day: FieldCalendarDay;
  person: FieldCalendarPerson;
  withVans: boolean;
  onClick: () => void;
}) {
  const jobs = groupRuns(day.runs);
  const relays = jobs.filter((j) => roundShort(j.run));
  const tours = jobs.filter((j) => !roundShort(j.run));
  const dashed = isNotCompleted(day);
  const full = jobs
    .map(
      (j) =>
        `${ROLE_LABEL[j.role]}: ${runTitle(j.run) || "no tour name"} · ${hasText(j.run.van) ? j.run.van : "no van"}`,
    )
    .join("\n");
  const chip = ({ run, role }: (typeof jobs)[number]) => {
    const color = jobColor(role, run);
    return cn(
      "block min-w-0 flex-1 overflow-hidden rounded-[3px] py-px text-[10px] leading-[13px] font-bold tracking-[-.03em] whitespace-nowrap sm:max-[1399px]:text-[9.5px] sm:max-[1399px]:tracking-[-.05em]",
      color.bg,
      color.text,
      dashed
        ? "outline-1 -outline-offset-1 outline-[#b45309] outline-dashed"
        : role === "relay_assistant" &&
            "outline-1 -outline-offset-1 outline-[#db2777] night:outline-[#f472b6]",
    );
  };
  return (
    <button
      type="button"
      data-wrm-day
      data-phone-keep
      title={full}
      aria-label={`${person.name}, ${day.date}: ${full}`}
      onClick={onClick}
      className="flex w-full cursor-pointer flex-col gap-px"
    >
      {relays.length ? (
        <span className="flex gap-px">
          {relays.map((j, i) => (
            <span key={i} data-wrm-chip={j.role} className={chip(j)}>
              {roundShort(j.run)}
            </span>
          ))}
        </span>
      ) : null}
      {tours.map((j, i) => (
        <span key={i} data-wrm-chip={j.role} className={chip(j)}>
          <TourName name={shortOf(j.run)} />
          {withVans ? (
            <span className="block text-[9px] leading-[11px] font-normal text-[#1a1a1a] night:text-white/80">
              {hasText(j.run.van) ? j.run.van : "no van"}
            </span>
          ) : null}
        </span>
      ))}
    </button>
  );
}

/** 5 个字母以内 10px 一行；更长的字小一号、在空格 / 大写处折成两行，不截断（没设 Short name 的团名才会这么长）。 */
function TourName({ name }: { name: string }) {
  if (name.length <= 5) return name;
  return (
    <span className="block text-[8.5px] leading-[9.5px] tracking-[-.05em] [overflow-wrap:anywhere] whitespace-normal sm:max-[1399px]:text-[8px] sm:max-[1399px]:tracking-[-.08em]">
      {name.split(/(?<=[a-z])(?=[A-Z])/).map((part, i) => (
        <Fragment key={i}>
          {i ? <wbr /> : null}
          {part}
        </Fragment>
      ))}
    </span>
  );
}

function Legend({ withAssistant }: { withAssistant: boolean }) {
  const roles: FieldRole[] = ["driver", "guide", "both"];
  const relay = jobColor("driver", { shift: "relay" });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[#555] night:text-white/60">
      {roles.map((r) => (
        <span key={r} className="flex items-center gap-1">
          <span
            className={cn("inline-block size-3 rounded-[3px]", ROLE_BG[r])}
          />
          <b className={ROLE_TEXT[r]}>{ROLE_LABEL[r]}</b>
        </span>
      ))}
      <span className="flex items-center gap-1">
        <span className={cn("inline-block size-3 rounded-[3px]", relay.bg)} />
        <b className={relay.text}>Relay</b> R1 / R2 = round 1 / 2
      </span>
      {withAssistant ? (
        <span className="flex items-center gap-1">
          <span className="inline-block size-3 rounded-[3px] border border-[#db2777] night:border-[#f472b6]" />
          <b className={ROLE_TEXT.relay_assistant}>Relay assistant</b>
          (not paid)
        </span>
      ) : null}
      <span className="flex items-center gap-1">
        <span className="inline-block size-3 rounded-[3px] border border-dashed border-[#b45309]" />
        NC = Not completed
      </span>
    </div>
  );
}
