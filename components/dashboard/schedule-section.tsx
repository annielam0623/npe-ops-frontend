"use client";

import { useCallback, useEffect, useState } from "react";

import { MY_SCHEDULE_KEY } from "@/components/schedule/config";
import { OffCard } from "@/components/schedule/week-grid";
import { PageLink } from "@/components/ui/page-link";
import {
  DAY_LABELS,
  personDotColor,
  shiftCardClass,
} from "@/components/schedule/config";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchCurrentUser } from "@/lib/auth-api";
import { laToday, shiftYmd, weekStartYmd } from "@/lib/la-date";
import { usePageVisibility } from "@/lib/page-visibility";
import { formatClock } from "@/lib/schedule-time";
import { withSection } from "@/lib/schedule-sections-api";
import { cn } from "@/lib/utils";
import type { ScheduleEmployee, ScheduleSlot, ScheduleWeek } from "@/types";

import {
  loadGroupWeeks,
  loadScheduleGroups,
  notPublishedLine,
  type GroupWeeks,
  type ScheduleGroup,
  type ScheduleGroups,
} from "./schedule-groups";
import type { BlockGate } from "./widget-gates";

/** 名字一列 104px、每天一列 122px、格子高约 56px（Annie 2026-10-18 看预览定）。 */
// Annie 2026-12-26「所有的框都一样宽」：七天列从固定 122px 改成「至少 122px、平分剩下的宽」，表格撑满大框，右边不再空一截。
// 全深色格子间距大、四周留了光的位置，每天最少 116px，合起来和平时一样宽才开始横滑。
const COLS =
  "grid-cols-[104px_repeat(7,minmax(122px,1fr))] night:grid-cols-[104px_repeat(7,minmax(116px,1fr))]";

type Shared = ScheduleGroups & { meName: string | null };

type WeekState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; weeks: GroupWeeks };

function rangeLabel(weekStart: string): string {
  const fmt = (ymd: string) =>
    new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  return `${fmt(weekStart)} – ${fmt(shiftYmd(weekStart, 6))}`;
}

/**
 * Dashboard 上的排班表：单独一块、占整行（不再和任务框并排，Annie 2026-10-18 看预览定）。
 * 只读，一行一个人、一列一天（版式同排班页），只显示已发布的周；改排班去 /schedule。
 * 不依赖任务接口：直接读排班接口，任务框没数据时这一块照样显示。
 */
export function ScheduleSection({
  onUnauthorized,
  gate,
}: {
  onUnauthorized: () => void;
  /** Super Admin 的「谁看得到」控件（key dashboard_week_schedule）；员工看不到时虚线框。 */
  gate?: BlockGate;
}) {
  const [shared, setShared] = useState<Shared | null>(null);
  const [hidden, setHidden] = useState(false);
  const [thisWeek] = useState(() => weekStartYmd(laToday()));
  const [weekStart, setWeekStart] = useState(thisWeek);
  const [week, setWeek] = useState<WeekState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  // My schedule 6A：按键跟 Confirm your schedule 同一个开关。
  const myScheduleOn = usePageVisibility(onUnauthorized).visible(
    "schedule_confirm_page",
  );

  // 设置 + 名单 + 自己是谁：和具体哪一周无关，加载一次。
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      try {
        // G411：按组读（schedule-groups.ts）；名单已滤掉不在职 / is_test、按名字排。
        const [me, groups] = await Promise.all([
          fetchCurrentUser(signal),
          loadScheduleGroups(signal),
        ]);
        if (signal.aborted) return;
        setShared({
          ...groups,
          meName: me.display_name?.trim().toLowerCase() ?? null,
        });
      } catch (error) {
        if (signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else if (isStatus(error, 403) || isStatus(error, 404)) setHidden(true);
        else setWeek({ kind: "error", message: describeError(error) });
      }
    })();
    return () => controller.abort();
  }, [onUnauthorized, reloadKey]);

  const loadWeek = useCallback(
    async (groups: ScheduleGroups, signal: AbortSignal) => {
      setWeek({ kind: "loading" });
      try {
        // 草稿 / 员工看不到的周当「还没发布」（loadGroupWeeks 里按组判断）。
        const weeks = await loadGroupWeeks(groups, weekStart, signal);
        if (signal.aborted) return;
        setWeek({ kind: "ready", weeks });
      } catch (error) {
        if (signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else setWeek({ kind: "error", message: describeError(error) });
      }
    },
    [weekStart, onUnauthorized],
  );

  useEffect(() => {
    if (!shared) return;
    const controller = new AbortController();
    void loadWeek(shared, controller.signal);
    return () => controller.abort();
  }, [shared, loadWeek, reloadKey]);

  if (hidden) return null;

  const isThisWeek = weekStart === thisWeek;
  return (
    <section
      aria-label="Schedule"
      data-dashboard-schedule
      data-staff-hidden={gate?.hiddenFromStaff || undefined}
      className={cn(
        "db-section mb-[18px] rounded-[16px] border p-[18px]",
        gate?.hiddenFromStaff
          ? "border-dashed border-[#fbbf24]/50"
          : "border-white/[.14]",
      )}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="db-title text-[18px]">
          Schedule · {rangeLabel(weekStart)}
        </h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {gate?.staffSwitch ? (
            <span className="mr-2">{gate.staffSwitch}</span>
          ) : null}
          <WeekPill active={isThisWeek} onClick={() => setWeekStart(thisWeek)}>
            This week
          </WeekPill>
          <WeekPill
            active={weekStart === shiftYmd(thisWeek, 7)}
            onClick={() => setWeekStart(shiftYmd(thisWeek, 7))}
          >
            Next week
          </WeekPill>
          {/* My schedule 3A（Annie 2026-11-19「我不要链接，就要一个按键」）：跟排班总表页头同一个白底醒目键，打开这一周。 */}
          {myScheduleOn ? (
            <PageLink
              href={`/my-schedule?week=${weekStart}`}
              data-my-schedule-key
              className={cn(MY_SCHEDULE_KEY, "ml-1.5")}
            >
              My schedule →
            </PageLink>
          ) : null}
          {/* 分组时每组标题行各一个 Open schedule →（带 section，已定 5）；不分组时照旧放这里。 */}
          {shared && !shared.showHeadings ? (
            <OpenScheduleLink
              weekStart={weekStart}
              section={shared.groups[0]?.key ?? undefined}
              className="ml-1.5"
            />
          ) : null}
        </div>
      </div>
      {week.kind === "loading" || !shared ? (
        week.kind === "error" ? (
          <ErrorLine
            message={week.message}
            onRetry={() => setReloadKey((k) => k + 1)}
          />
        ) : (
          <p className="text-[12.5px] text-white/60">Loading…</p>
        )
      ) : week.kind === "error" ? (
        <ErrorLine
          message={week.message}
          onRetry={() => setReloadKey((k) => k + 1)}
        />
      ) : (
        // G411 Q1 A：上下两张表，自己那组在上（schedule-groups.ts 排好）。
        shared.groups.map((g, i) => {
          const data = week.weeks.get(g.key) ?? null;
          return (
            <div
              key={g.key ?? "default"}
              data-schedule-group={g.key ?? undefined}
            >
              {shared.showHeadings ? (
                <GroupHeading group={g} first={i === 0}>
                  <OpenScheduleLink
                    weekStart={weekStart}
                    section={g.key ?? undefined}
                    className="ml-auto"
                  />
                </GroupHeading>
              ) : null}
              {data ? (
                <ScheduleTable
                  weekStart={weekStart}
                  week={data}
                  group={g}
                  meName={shared.meName}
                />
              ) : (
                <p data-not-published className="text-[13px] text-white/70">
                  {notPublishedLine(
                    g,
                    shared.showHeadings,
                    isThisWeek ? "this week" : "next week",
                  )}
                </p>
              )}
            </div>
          );
        })
      )}
    </section>
  );
}

function OpenScheduleLink({
  weekStart,
  section,
  className,
}: {
  weekStart: string;
  section?: string;
  className?: string;
}) {
  return (
    <a
      href={withSection(`/schedule?week=${weekStart}`, section)}
      className={cn(
        "text-[12.5px] font-semibold text-[#38bdf8] hover:text-[#7dd3fc]",
        className,
      )}
    >
      Open schedule →
    </a>
  );
}

/**
 * 组名一行（G411 Dashboard 已定 1 / 2）：组的显示名字；自己那组旁写「Your team」。
 * 第一组上面不画分隔线。Today's team 也用这个。
 */
export function GroupHeading({
  group,
  first,
  children,
}: {
  group: ScheduleGroup;
  /** 第一组：上面不画分隔线。 */
  first: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div
      data-group-heading={group.key ?? undefined}
      className={cn(
        "mb-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1",
        first ? "mt-1" : "mt-3.5 border-t border-white/[.12] pt-2.5",
      )}
    >
      <span className="text-[13px] font-bold text-white/90">{group.label}</span>
      {group.mine ? (
        <span data-your-team className="text-[11px] font-semibold text-sky-300">
          Your team
        </span>
      ) : null}
      {children}
    </div>
  );
}

function WeekPill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "cursor-pointer rounded-[8px] border px-3 py-1 text-[12px] font-bold text-white transition",
        active
          ? "border-sky-400/50 bg-sky-400/[.15] text-sky-300"
          : "border-white/20 hover:bg-white/[.08]",
      )}
    >
      {children}
    </button>
  );
}

function ErrorLine({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <p className="text-[12.5px] text-[#fca5a5]">
      Could not load the schedule: {message}{" "}
      <button
        type="button"
        onClick={onRetry}
        className="cursor-pointer text-[#38bdf8] hover:underline"
      >
        Retry
      </button>
    </p>
  );
}

function ScheduleTable({
  weekStart,
  week,
  group,
  meName,
}: {
  weekStart: string;
  week: ScheduleWeek;
  group: ScheduleGroup;
  meName: string | null;
}) {
  const dates = DAY_LABELS.map((_, i) => shiftYmd(weekStart, i));
  const today = laToday();
  // 班次名字按这一组自己的班次类型（Admin 组 key 带 s2_，只显示 label，已定 6）。
  const label = (key: string) =>
    group.settings.shift_types.find((t) => t.key === key)?.label ?? key;

  // 自己对应的那一行固定在最上面（按名字对名单，同排班页）。
  const me = meName
    ? group.employees.find((e) => e.name.trim().toLowerCase() === meName)
    : undefined;
  const employees = me
    ? [me, ...group.employees.filter((e) => e.id !== me.id)]
    : group.employees;
  const unassigned = week.slots.filter((s) => s.employee_id == null);

  function cellSlots(employeeId: number | null, date: string): ScheduleSlot[] {
    return week.slots.filter(
      (s) => s.employee_id === employeeId && s.date === date,
    );
  }

  return (
    <div className="overflow-x-auto">
      <div
        className={cn(
          "grid w-max min-w-full gap-[2px] night:gap-1.5 night:p-2",
          COLS,
        )}
      >
        <div className="pb-1.5 pl-[22px] text-[11px] font-bold tracking-[.06em] text-white/90 uppercase">
          Staff
        </div>
        {dates.map((date, i) => (
          <div
            key={date}
            className={cn(
              "pb-1.5 text-center",
              date === today ? "text-sky-300" : "text-white/90",
            )}
          >
            <div className="text-[11px] font-bold tracking-[.06em] uppercase">
              {DAY_LABELS[i]}
            </div>
            <div className="font-mono text-[10px] text-white/80">
              {date.slice(5).replace("-", "/")}
            </div>
          </div>
        ))}

        {unassigned.length > 0 ? (
          <>
            <NameCell tint="bg-red-500/[.08]">
              <span className="text-[15px] leading-tight font-bold text-red-200">
                Unassigned
              </span>
            </NameCell>
            {dates.map((date) => (
              <Cell key={date} today={date === today}>
                {cellSlots(null, date).map((s) => (
                  <ShiftCard key={s.id} slot={s} label={label(s.shift_type)} />
                ))}
              </Cell>
            ))}
          </>
        ) : null}

        {employees.map((e) => (
          <PersonCells
            key={e.id}
            employee={e}
            mine={e.id === me?.id}
            dates={dates}
            today={today}
            slotsFor={(date) => cellSlots(e.id, date)}
            label={label}
          />
        ))}
      </div>
    </div>
  );
}

function PersonCells({
  employee,
  mine,
  dates,
  today,
  slotsFor,
  label,
}: {
  employee: ScheduleEmployee;
  mine: boolean;
  dates: string[];
  today: string;
  slotsFor: (date: string) => ScheduleSlot[];
  label: (key: string) => string;
}) {
  return (
    <>
      <NameCell tint={mine ? "bg-sky-400/[.12]" : "bg-transparent"}>
        <span className="flex items-center gap-[7px] text-[15px] leading-tight font-bold text-white">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: personDotColor(employee.id) }}
          />
          <span className="min-w-0 break-words">{employee.name}</span>
        </span>
      </NameCell>
      {dates.map((date) => {
        const slots = slotsFor(date);
        return (
          <Cell key={date} today={date === today} mine={mine}>
            {slots.length === 0 ? <OffCard /> : null}
            {slots.map((s) => (
              <ShiftCard key={s.id} slot={s} label={label(s.shift_type)} />
            ))}
          </Cell>
        );
      })}
    </>
  );
}

function NameCell({
  tint,
  children,
}: {
  tint: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-h-[56px] flex-col justify-center rounded-[6px] px-2",
        tint,
      )}
    >
      {children}
    </div>
  );
}

function Cell({
  today,
  mine,
  children,
}: {
  today: boolean;
  mine?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-h-[56px] flex-col gap-[2px] rounded-[6px] night:gap-1.5",
        today && "bg-sky-400/[.05]",
        mine && "bg-sky-400/[.08]",
      )}
    >
      {children}
    </div>
  );
}

function ShiftCard({ slot, label }: { slot: ScheduleSlot; label: string }) {
  return (
    <div
      className={cn(
        "flex flex-1 flex-col justify-center gap-0.5 rounded-[6px] border px-2 py-1 text-[11px] leading-tight",
        slot.employee_id == null
          ? "sched-glow-red border-dashed border-red-400/70 bg-red-500/[.1] text-red-200"
          : // 柔和玻璃块（preview v15 效果：半透明 + 描边）+ 按班次换色（Annie 2026-10-21：
            // 「我当时探讨的是色块的效果不是颜色」，玻璃质感保留，颜色改回按班次区分。
            shiftCardClass(slot.shift_type),
      )}
    >
      <b className="text-[12.5px]">{label}</b>
      <span className="font-mono text-[10px] font-semibold tracking-[-.2px] whitespace-nowrap text-white">
        {formatClock(slot.start_time)} – {formatClock(slot.end_time)}
      </span>
    </div>
  );
}
