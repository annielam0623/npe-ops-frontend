"use client";

import { LABEL } from "@/components/hr/schedule-leave/ui";
import { cn } from "@/lib/utils";

/**
 * 「Days」一排：一周 7 天的按钮，可以多选（默认选中点的那天）。照旧排班页 Add shift 弹窗
 * （components/schedule/add-shift-dialog.tsx 的 Days 一排）搬回来，颜色换成总览的浅色卡片配色。
 * Annie 2026-12-03「在add shift这里，原来可以选择一周那几天执行这个shift的选项怎么没有了」「以前的所有功能都必须保留」。
 */
const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function DayPicker({
  days,
  picked,
  onToggle,
}: {
  /** 这一周的 7 个日子（YYYY-MM-DD，周日起）。 */
  days: readonly string[];
  picked: ReadonlySet<string>;
  onToggle: (date: string) => void;
}) {
  return (
    <div className="grid gap-[3px]" data-ov-days>
      <span className={LABEL}>Days</span>
      <div className="flex flex-wrap gap-1.5">
        {days.map((d, i) => (
          <button
            key={d}
            type="button"
            data-day={d}
            aria-pressed={picked.has(d)}
            onClick={() => onToggle(d)}
            className={cn(
              "cursor-pointer rounded-[6px] border px-2.5 py-1 text-[12px] font-bold",
              picked.has(d)
                ? "border-[#378ADD] bg-[#E6F1FB] text-[#185FA5] night:border-sky-400/60 night:bg-sky-400/20 night:text-sky-200"
                : "border-black/20 text-[#1a1a1a]/70 hover:border-black/40 night:border-white/20 night:text-white/70",
            )}
          >
            {DAY_LABELS[i]} {d.slice(5).replace("-", "/")}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 多选天的状态：默认选中点的那天；至少要选一天才能加。 */
export function toggleIn(set: ReadonlySet<string>, d: string): Set<string> {
  const next = new Set(set);
  if (next.has(d)) next.delete(d);
  else next.add(d);
  return next;
}
