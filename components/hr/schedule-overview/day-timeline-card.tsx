"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { DayTimeline } from "@/components/schedule/day-timeline";
import type { LaNow } from "@/components/schedule/week-draft";
import { HR_CARD_CLASS, HR_CARD_HEADER_CLASS, HR_CARD_TITLE_CLASS } from "@/components/hr/legacy-ui";
import { usePhoneInfo } from "@/components/ui/phone";
import { laMinuteOfDay, laToday, weekStartYmd } from "@/lib/la-date";
import { hoursOfSettings, workHoursSummary } from "@/lib/schedule-work-hours";
import { cn } from "@/lib/utils";
import type { OverviewEmployee } from "@/types/schedule-overview";
import type { ScheduleEmployee, ScheduleGap, ScheduleSettings, ScheduleSlot } from "@/types";

import { addDaysYmd, md } from "./week-block";

/**
 * 总览里的 Day timeline（旧 Staff Schedule schedule-view.tsx:1428-1505 搬过来，Annie 2026-12-03「以前的所有功能都必须保留」，对照表 57 / 58）：
 * 按天的时间轴、空档那天多一行红色 Nobody、日期键上的红点、「Gaps on 这天」+「Other days」、Overlap、不算人头的人另列、
 * now 竖线；能改排班的人卡片头上写「Working hours … — gaps are checked inside these hours」。
 * 数据全部来自总览已经读到的 range（slots 用页面上的草稿，跟周表一样；gaps 改过的周照页面当场算、没改的周是后端算的，已滤掉过去的——live-gaps.ts）和 Schedule settings；
 * 不存任何东西。总览一次看几周，所以多一排「周」键，有空档的周带红点。
 */

/** 洛杉矶的此刻；检查脚本可以设 window.__scheduleNow = "YYYY-MM-DDTHH:MM" 固定（同 schedule-view.tsx readLaNow）。 */
function readLaNow(): LaNow {
  const o = typeof window !== "undefined" ? (window as { __scheduleNow?: unknown }).__scheduleNow : undefined;
  const m = typeof o === "string" ? /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(o) : null;
  if (m) return { date: m[1], minute: Number(m[2]) * 60 + Number(m[3]) };
  return { date: laToday(), minute: laMinuteOfDay() };
}

function useLaNow(): LaNow {
  const [now, setNow] = useState<LaNow>(readLaNow);
  useEffect(() => {
    const tick = () => setNow(readLaNow());
    const id = setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", tick);
    };
  }, []);
  return now;
}

export function DayTimelineCard({
  from,
  weeks,
  employees,
  slots,
  gaps,
  settings,
  canEdit,
  jump,
  isDateAllowed,
}: {
  /** 12-10 Allow gaps：这一天在 Allow gaps 的日子里 ⇒ 空档后面加「(allowed)」。 */
  isDateAllowed?: (date: string) => boolean;
  from: string;
  weeks: number;
  employees: OverviewEmployee[];
  slots: ScheduleSlot[];
  gaps: ScheduleGap[];
  settings: ScheduleSettings | null;
  canEdit: boolean;
  /** 跳到某一天（n 每次加一，同一天也能再跳）。 */
  jump?: { date: string; n: number } | null;
}) {
  const now = useLaNow();
  const info = usePhoneInfo("About Day timeline", { onPaper: true });
  const weekStarts = useMemo(() => Array.from({ length: weeks }, (_, i) => addDaysYmd(from, i * 7)), [from, weeks]);
  const end = addDaysYmd(from, weeks * 7);
  const inRange = (d: string) => d >= from && d < end;
  const [picked, setPicked] = useState<string | null>(null);
  // 默认今天（在这段里时），否则这段第一周的周一（同旧页 dates[1]）。换了范围、选的日子不在里面就回默认。
  const date = picked && inRange(picked) ? picked : inRange(now.date) ? now.date : addDaysYmd(from, 1);
  const week = weekStartYmd(date);

  // 「算不算值班人头」「测试的人」直接读 range 员工的 is_test / counts_for_coverage（后端 51f92354），不再另读 GET /api/schedule/employees。
  const people = useMemo<ScheduleEmployee[]>(
    () =>
      employees
        .filter((e) => e.is_active)
        .map((e) => ({
          id: e.id,
          name: e.name,
          is_active: e.is_active,
          email: e.email ?? "",
          is_test: e.is_test,
          counts_for_coverage: e.counts_for_coverage,
        }) as ScheduleEmployee),
    [employees],
  );

  // 点 Publish 旁边的「Gap: …」跳过来（50 后半，同旧 jumpToDay）：选那一天，卡片滚到眼前。
  const rootRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!jump) return;
    setPicked(jump.date);
    rootRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [jump]);

  const weekGaps = gaps.filter((g) => weekStartYmd(g.date) === week);
  const gapWeeks = new Set(gaps.map((g) => weekStartYmd(g.date)));
  const hoursOf = useMemo(
    () => (settings ? hoursOfSettings(settings) : () => ({ off: false, start_time: "00:00", end_time: "24:00" })),
    [settings],
  );

  return (
    <section ref={rootRef} className={HR_CARD_CLASS} data-ov-day-timeline>
      <div className={HR_CARD_HEADER_CLASS}>
        <div className="min-w-0">
          <h2 className={HR_CARD_TITLE_CLASS}>
            Day timeline
            {canEdit && settings ? info.button : null}
          </h2>
          {canEdit && settings ? (
            <p data-working-hours className={cn("text-[12px] text-[#64748b] night:text-white/55", info.hide)}>
              Working hours {workHoursSummary(settings)} — gaps are checked inside these hours.
            </p>
          ) : null}
        </div>
        {weekStarts.length > 1 ? (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Week">
            {weekStarts.map((w) => {
              const hasGap = canEdit && gapWeeks.has(w);
              const on = w === week;
              return (
                <button
                  key={w}
                  type="button"
                  aria-pressed={on}
                  data-ov-tl-week={w}
                  data-has-gap={hasGap || undefined}
                  title={hasGap ? "This week has a gap in coverage" : undefined}
                  onClick={() => setPicked(inRange(now.date) && weekStartYmd(now.date) === w ? now.date : addDaysYmd(w, 1))}
                  className={cn(
                    "relative cursor-pointer rounded-[7px] border px-2.5 py-1 text-[12px] font-medium",
                    on
                      ? "border-[#1a1a1a] bg-[#1a1a1a] text-white night:border-white/40 night:bg-white/15"
                      : "border-black/15 bg-paper text-[#475569] hover:bg-[#f4f4f2] night:border-white/10 night:bg-white/[.03] night:text-white/55",
                  )}
                >
                  {md(w)} – {md(addDaysYmd(w, 6))}
                  {hasGap ? (
                    <span aria-hidden className="absolute -top-1 -right-1 size-2.5 rounded-full bg-red-500 ring-2 ring-white night:ring-[#111a2a]" />
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      <div className="p-4 max-sm:p-2.5">
        <DayTimeline
          tone="light"
          weekStart={week}
          slots={slots}
          employees={people}
          hoursOf={hoursOf}
          selectedDate={date}
          onSelectDate={setPicked}
          weekGaps={weekGaps}
          showGaps={canEdit}
          shiftTypes={settings?.shift_types ?? []}
          now={now}
          isDateAllowed={isDateAllowed}
        />
      </div>
    </section>
  );
}
