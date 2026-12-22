"use client";

import type { ReactNode } from "react";
import { useState } from "react";

import { ShiftChangeRequestsBar } from "@/components/hr/schedule-requests";
import type { ConfirmRequest } from "@/lib/schedule-confirm-api";
import { clockRange, dayLabel } from "@/lib/schedule-leave";
import { cn } from "@/lib/utils";
import type { ScheduleGap, ScheduleShiftType, ScheduleViolation } from "@/types";

/*
 * 页顶提醒栏（preview v3 第 1 节）：Gaps（红）、Rule problems（橙）、Shift change requests（灰，6e 的组件，N1 A）。
 * Leave requests 原来是这里的黄条，2026-12-20 起搬到白卡片上方的大块（leave-requests-block.tsx，Annie「两件都动手」L1 A）。
 * 没有内容的那条不出。手机上（< 640px）每条只露第一项 + 「+N」，点「+N」展开（同 6e 的改班栏）。
 * 只能批假的人（can_edit=false）：Gaps / Rule problems 只看不点；没有 Shift change requests（后端给 []）。
 */

const TONE = {
  gap: "border-[#f3a5a5] bg-[#fef2f2] text-[#991b1b]",
  rule: "border-[#f7b27a] bg-[#fff7ed] text-[#9a3412]",
} as const;

function Bar({
  tone,
  title,
  items,
  attr,
}: {
  tone: keyof typeof TONE;
  title: string;
  items: ReactNode[];
  attr: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div
      data-ov-alert={tone}
      {...attr}
      className={cn(
        "flex min-w-0 items-start gap-2.5 rounded-[8px] border px-2.5 py-[7px] text-[12.5px] max-sm:flex-wrap max-sm:gap-x-2 max-sm:gap-y-0.5 max-sm:px-2 max-sm:py-1.5",
        open && "max-sm:[&>span:last-child]:flex-wrap",
        TONE[tone],
      )}
    >
      <span className="min-w-[150px] font-extrabold whitespace-nowrap max-sm:min-w-0">{title}</span>
      <span className="flex min-w-0 flex-1 flex-wrap gap-x-3.5 gap-y-1 max-sm:flex-nowrap">
        {items.map((it, i) => (
          <span
            key={i}
            className={cn(
              i > 0 && !open && "max-sm:hidden",
              "min-w-0",
              !open && "max-sm:block max-sm:flex-1 max-sm:truncate max-sm:[&>*]:inline",
            )}
          >
            {it}
          </span>
        ))}
        {items.length > 1 && !open ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="shrink-0 cursor-pointer font-bold underline sm:hidden"
          >
            +{items.length - 1}
          </button>
        ) : null}
      </span>
    </div>
  );
}

const LINK = "cursor-pointer text-left underline underline-offset-2";

export function gapLine(g: ScheduleGap, weekIsDraft: boolean): string {
  const why =
    g.reason?.kind === "leave"
      ? `${g.reason.employee_name ?? "Someone"} leave ${clockRange(g.start_time, g.end_time)}${g.reason.leave_kind_label ? ` (${g.reason.leave_kind_label})` : ""}`
      : "nobody on";
  // 12-10 Allow gaps（Q6）：在 Allow gaps 规则日子里的空档照样列，后面加「(allowed)」。
  return `${dayLabel(g.date)} ${clockRange(g.start_time, g.end_time)} · ${why}${weekIsDraft ? " · draft week" : ""}${g.allowed === true ? " (allowed)" : ""}`;
}

export function AlertBars({
  canEdit,
  gaps,
  violations,
  changeRequests,
  shiftTypes,
  isDraftWeek,
  onGap,
  onRule,
  onChangeRequest,
}: {
  canEdit: boolean;
  gaps: ScheduleGap[];
  violations: ScheduleViolation[];
  changeRequests: ConfirmRequest[];
  shiftTypes: ScheduleShiftType[];
  isDraftWeek: (date: string) => boolean;
  onGap: (g: ScheduleGap) => void;
  onRule: (v: ScheduleViolation) => void;
  onChangeRequest: (r: ConfirmRequest) => void;
}) {
  const hasAny =
    gaps.length || violations.length || (canEdit && changeRequests.length);
  if (!hasAny) return null;
  return (
    <div className="grid grid-cols-1 gap-1.5 px-3.5 py-2.5 max-sm:px-2.5 max-sm:py-2 [&>*]:min-w-0">
      {gaps.length ? (
        <Bar
          tone="gap"
          title={`Gaps · ${gaps.length}`}
          attr={{ "data-ov-gaps": "" }}
          items={gaps.map((g, i) =>
            canEdit ? (
              <button key={i} type="button" className={LINK} data-ov-edit onClick={() => onGap(g)}>
                {gapLine(g, isDraftWeek(g.date))}
              </button>
            ) : (
              <span key={i}>{gapLine(g, isDraftWeek(g.date))}</span>
            ),
          )}
        />
      ) : null}
      {violations.length ? (
        <Bar
          tone="rule"
          title={`Rule problems · ${violations.length}`}
          attr={{ "data-ov-rules": "" }}
          items={violations.map((v, i) =>
            canEdit ? (
              <button key={i} type="button" className={LINK} onClick={() => onRule(v)}>
                {v.message}
              </button>
            ) : (
              <span key={i}>{v.message}</span>
            ),
          )}
        />
      ) : null}
      {canEdit && changeRequests.length ? (
        <div data-ov-alert="resp" data-ov-change-requests="">
          <ShiftChangeRequestsBar
            requests={changeRequests}
            shiftTypes={shiftTypes}
            onOpen={onChangeRequest}
          />
        </div>
      ) : null}
    </div>
  );
}
