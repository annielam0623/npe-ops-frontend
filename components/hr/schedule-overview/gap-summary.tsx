"use client";

/*
 * 对照表 50 后半（照旧 /schedule SV:2103-2190 PublishControl，Annie 2026-10-29「你要提醒是哪一天有问题，而不是让人去找问题在哪里」）：
 * Publish 键左边直接写哪天哪段没人：「Gap: Sat 11/07 · nobody 2:00–8:00 AM」，点了跳到下面 Day timeline 的那一天。
 * 几段就逐段写，超过 3 段写「+N more」；空档贴着那天 Working hours 开头 / 结尾时补一句（Annie 2026-11-02 ⑥A）。
 * 发布过、还有空档（Publish anyway 过）的周写「Published with a gap」。
 * 跟旧页不同：总览是白卡片，红字用深红（旧页深色底用 red-300）。
 */
import { gapDayLabel, gapRange } from "@/lib/schedule-gaps";
import { type HoursOf, WEEKDAY_NAMES, weekdayOf } from "@/lib/schedule-work-hours";
import type { ScheduleGap } from "@/types";

function formatBadgeTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const period = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

export function GapSummary({
  gaps,
  publishedWithGaps,
  hoursOf,
  byDay,
  onJump,
  isAllowed,
}: {
  /** 12-10 Allow gaps：这段在 Allow gaps 的日子里 ⇒ 后面加「(allowed)」。不传 = 不标。 */
  isAllowed?: (gap: ScheduleGap) => boolean;
  /** 这一周的空档（已滤掉过去的），按日期排好。 */
  gaps: readonly ScheduleGap[];
  publishedWithGaps: boolean;
  hoursOf: HoursOf | null;
  /** Working hours 按天不同：那句话带星期几。 */
  byDay: boolean;
  onJump: (date: string) => void;
}) {
  if (!gaps.length) return null;
  const edgeNote = (g: ScheduleGap) => {
    if (!hoursOf) return null;
    const h = hoursOf(g.date);
    const atStart = g.start_time === h.start_time;
    const atEnd = g.end_time === h.end_time;
    if (atStart && atEnd) return null;
    const day = byDay ? `${WEEKDAY_NAMES[weekdayOf(g.date)]} ` : "";
    if (atEnd) return `(${day}working hours end ${formatBadgeTime(h.end_time)})`;
    if (atStart) return `(${day}working hours start ${formatBadgeTime(h.start_time)})`;
    return null;
  };
  const shown = gaps.slice(0, 3);
  const more = gaps.length - shown.length;
  return (
    <span data-gap-summary className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[#b91c1c]">
      <span aria-hidden className="inline-block size-2 rounded-full bg-red-500" />
      <span>{publishedWithGaps ? "Published with a gap" : gaps.length > 1 ? "Gaps" : "Gap"}:</span>
      {shown.map((g, i) => (
        <span key={`${g.date} ${g.start_time}`}>
          <button
            type="button"
            data-gap-link={g.date}
            onClick={() => onJump(g.date)}
            className="cursor-pointer font-semibold text-[#991b1b] underline decoration-red-400/60 underline-offset-2"
          >
            {gapDayLabel(g.date)} · nobody {gapRange(g)}
          </button>
          {isAllowed?.(g) ? (
            // 12-10 Allow gaps（preview ⑦）：放行的空档照样列，后面灰字「(allowed)」，不做胶囊。
            <span data-gap-allowed className="ml-1 font-normal text-[#475569] night:text-white/60">
              (allowed)
            </span>
          ) : null}
          {edgeNote(g) ? (
            <span data-gap-edge className="ml-1 text-[#b91c1c]/80">
              {edgeNote(g)}
            </span>
          ) : null}
          {i < shown.length - 1 ? "," : ""}
        </span>
      ))}
      {more > 0 ? <span>+{more} more</span> : null}
    </span>
  );
}
