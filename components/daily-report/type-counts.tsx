"use client";

import { SoonTag } from "@/components/nav/app-frame";
import { cn } from "@/lib/utils";
import type { OperationReportCounts, ReportCountType } from "@/types";

import { TYPE_LABEL, TYPE_TEXT_CLASS } from "./config";

/**
 * 顶上那排计数（Annie 2026-12-16「要全部做成点击就可以filter哦，但是不要用胶囊…把lunch也加进去」，
 * 「计数筛选动手」；preview HHyFVSwTmWL2kREuXzFPnn 第 5 节）：纯彩色字，悬停细下划线；选中粗下划线、其余 40%。
 * 单选：再点取消，点别的切换，0 也能点。Lunch 只在这排出现（Log an incident、Type 下拉等 Lunch 正式上线再加）。
 */
export const COUNT_TYPES: ReportCountType[] = [
  "complaint",
  "accident",
  "emergency",
  "no_show",
  "lunch",
];
export const COUNT_LABEL: Record<ReportCountType, string> = {
  ...TYPE_LABEL,
  lunch: "Lunch",
};
const COUNT_TEXT_CLASS: Record<ReportCountType, string> = {
  ...TYPE_TEXT_CLASS,
  lunch: "text-[#f9a8d4]",
};

/** 后端 counts 里有 lunch 键 = Lunch 类别上线了（之前带 type=lunch 后端回 400）。 */
export function lunchLive(counts: OperationReportCounts | undefined): boolean {
  return !!counts && typeof counts.lunch === "number";
}

export function TypeCounts({
  counts,
  selected,
  onSelect,
  isSuperAdmin,
  className,
}: {
  counts: OperationReportCounts;
  selected: "" | ReportCountType;
  /** 点的就是选中的那个 ⇒ ""（取消）。 */
  onSelect: (next: "" | ReportCountType) => void;
  isSuperAdmin: boolean;
  className?: string;
}) {
  const live = lunchLive(counts);
  return (
    <span
      role="group"
      aria-label="Filter by type"
      data-type-counts
      className={cn(
        "flex flex-wrap gap-x-3 font-bold max-sm:gap-x-3.5",
        className,
      )}
    >
      {COUNT_TYPES.map((t) => {
        if (t === "lunch" && !live) {
          // Lunch 还没上线：只 Super Admin 看到灰字 + SOON，点不了（Soon 规矩 2026-10-26）；员工不显示。
          if (!isSuperAdmin) return null;
          return (
            <span
              key={t}
              data-count-type={t}
              aria-disabled="true"
              title="Lunch reports are not ready yet"
              className="inline-flex items-center gap-1 text-white/45"
            >
              Lunch
              <SoonTag />
            </span>
          );
        }
        const isSel = selected === t;
        return (
          <button
            key={t}
            type="button"
            data-count-type={t}
            data-phone-keep
            aria-pressed={isSel}
            onClick={() => onSelect(isSel ? "" : t)}
            className={cn(
              "-my-1.5 cursor-pointer rounded-[2px] py-1.5 underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f8fafc] max-sm:-my-2 max-sm:py-2.5",
              COUNT_TEXT_CLASS[t],
              isSel
                ? "underline decoration-2"
                : cn(
                    "hover:underline hover:decoration-1",
                    selected && "opacity-40",
                  ),
            )}
          >
            {COUNT_LABEL[t]} {counts[t] ?? 0}
          </button>
        );
      })}
    </span>
  );
}
