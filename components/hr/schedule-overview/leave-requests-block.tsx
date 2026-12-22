"use client";

import { useState } from "react";

import { CountBubble } from "@/components/ui/count-bubble";
import { usePhoneInfo } from "@/components/ui/phone";
import { compBalanceOf, compDays } from "@/lib/holiday-comp-api";
import { laToday } from "@/lib/la-date";
import { leaveKindLabel } from "@/lib/leave-api";
import { clockRange, datesBetween, dayLabel } from "@/lib/schedule-leave";
import type { OverviewLeaveRequest } from "@/lib/schedule-leave-api";
import { cn } from "@/lib/utils";

/*
 * 待批请假大块（Annie 2026-12-20「leave的request申请现在太不显眼了，要像message一样显眼而且放大…waiting的数字就像其他未读信息一样用红色带数字的气泡显示」，
 * 「两件都动手」，L1 A；preview https://claude.ai/artifact/7VttSniL1zQz1gzLVy1jvj ）：
 * Settings › HR › Schedule 白卡片上方一整块，外框 / 18px 标题 / How to use / Collapse 照 Dashboard Messages（messages-section.tsx），
 * 标题旁红色数字气泡 = 等我批的条数（GET /api/schedule/leave-requests?status=pending 的 pending_count，所有组合计）。
 * 一条一张卡片，点卡片或 Open 打开原来的批复框（LeaveRequestDialog，不改）。0 条整块不出。
 * 手机（< 640px）：说明收进「i」，先露两张，其余点「Show N more」。
 * 数据从哪来：员工在 My schedule 提交请假 → 后端按 Manager / Team lead 分给批复人 → 这里读 queue；
 * 到哪去：批复框 Approve / Reject → 写进排班、给员工发邮件 → 重读后这一条离开本块、数字减 1。
 */

const HELP_ITEMS = [
  "These are the leave requests waiting for your approval. The red number is how many are waiting.",
  "Click a request (or Open) to approve or reject it. You can change the date, hours or type before you approve. The person gets an email either way.",
  "“Has N shifts on these days” means the person is on the schedule then: give each shift to someone, or choose Not needed, before you approve.",
  "Requests from another section open in that section.",
];

/** 手机上先露几张。 */
const PHONE_FIRST = 2;

function whenText(r: OverviewLeaveRequest): string {
  if (r.start_time && r.end_time) return `${dayLabel(r.date_from)} · ${clockRange(r.start_time, r.end_time)}`;
  return r.date_from === r.date_to ? dayLabel(r.date_from) : `${dayLabel(r.date_from)} – ${dayLabel(r.date_to)}`;
}

function askedText(createdAt: string | null | undefined, today: string): string {
  if (!createdAt) return "";
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return "";
  const ymd = laToday(d);
  return ymd === today ? "Asked today" : `Asked ${dayLabel(ymd)}`;
}

function metaText(r: OverviewLeaveRequest, today: string): string {
  const hourly = !!(r.start_time && r.end_time);
  const n = r.days ?? datesBetween(r.date_from, r.date_to).length;
  const parts: string[] = [];
  if (!hourly && n > 0) parts.push(`${n} ${n === 1 ? "day" : "days"}`);
  const asked = askedText(r.created_at, today);
  if (asked) parts.push(asked);
  // G429：调休申请带 comp_balance ⇒「N comp days left」（批这一张之前还剩几天；available 已扣了这一张，同 alert-bars 原来的写法）。
  const b = compBalanceOf(r.comp_balance);
  if (b?.eligible && !hourly) parts.push(`${compDays(b.available + datesBetween(r.date_from, r.date_to).length)} left`);
  return parts.join(" · ");
}

export function LeaveRequestsBlock({
  requests,
  count,
  sectionLabelOf,
  onOpen,
}: {
  requests: OverviewLeaveRequest[];
  /** 红气泡上的数（pending_count）。 */
  count: number;
  /** 别的组的请求：卡片上写在哪一组；当前组 / 只有一组 ⇒ null。 */
  sectionLabelOf: (r: OverviewLeaveRequest) => string | null;
  onOpen: (r: OverviewLeaveRequest) => void;
}) {
  const [howtoOpen, setHowtoOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const info = usePhoneInfo("About leave requests");
  if (!requests.length && !(count > 0)) return null;
  const today = laToday();
  const more = requests.length - PHONE_FIRST;

  return (
    <section
      aria-labelledby="leave-requests-title"
      data-ov-leave-block
      className="mb-[18px] flex flex-col rounded-[16px] border border-[#f5b942]/55 bg-[#f5b942]/[.045] p-[14px] shadow-[0_1px_0_0_rgba(255,255,255,.08)_inset,0_14px_32px_-16px_rgba(0,0,0,.55)] max-sm:mb-3 max-sm:rounded-[14px] max-sm:p-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-[9px] gap-y-1">
        <h2
          id="leave-requests-title"
          className="db-title m-0 inline-flex items-center gap-[8px] text-[18px] tracking-[-.01em] max-sm:text-[16px]"
        >
          Leave requests
          <CountBubble count={count} size="lg" label={`${count} waiting`} data-ov-leave-count="" />
        </h2>
        {info.button}
        <button
          type="button"
          aria-expanded={howtoOpen}
          aria-controls="leave-requests-howto"
          title="How to use Leave requests"
          onClick={() => setHowtoOpen((o) => !o)}
          className={cn(
            "inline-flex items-center gap-[5px] rounded-full border border-[#38bdf8]/45 py-0.5 pr-[9px] pl-[7px] text-xs font-semibold text-[#38bdf8] hover:border-[#7dd3fc] hover:text-[#7dd3fc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38bdf8] max-sm:hidden",
            howtoOpen && "bg-[#38bdf8]/[.14]",
          )}
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden
            className="size-3.5 fill-none stroke-current stroke-2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z" />
            <path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z" />
          </svg>
          How to use
        </button>
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-controls="leave-requests-cards"
          aria-label={collapsed ? "Show leave requests" : "Collapse leave requests"}
          data-ov-leave-collapse
          onClick={() => setCollapsed((c) => !c)}
          className="ml-auto inline-flex items-center gap-1.5 rounded px-0.5 py-1 text-[13px] font-semibold text-[#38bdf8] hover:text-[#7dd3fc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38bdf8]"
        >
          <span aria-hidden className={cn("transition-transform", collapsed && "-rotate-90")}>
            ⌄
          </span>
          <span className="max-sm:hidden">{collapsed ? "Show" : "Collapse"}</span>
        </button>
      </div>

      <div className={cn("mt-[4px] mb-3 flex flex-col gap-[6px] text-[12px] text-white", collapsed && "mb-0", !howtoOpen && info.hide)}>
        <p className={cn("m-0 text-white/60", collapsed && "hidden")}>Click a request to approve or reject it.</p>
        <ul
          id="leave-requests-howto"
          data-ov-leave-howto
          hidden={!howtoOpen && !info.open}
          className="m-0 flex list-disc flex-col gap-[7px] rounded-[10px] border border-white/10 bg-white/[.03] py-3 pr-4 pl-[34px] leading-[1.6] font-light tracking-[.01em]"
        >
          {HELP_ITEMS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>

      <div id="leave-requests-cards" hidden={collapsed}>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3 max-sm:grid-cols-1 max-sm:gap-2">
          {requests.map((r, i) => {
            const n = r.shifts?.length ?? 0;
            const sec = sectionLabelOf(r);
            const kind = r.kind_label ?? leaveKindLabel(r.kind);
            return (
              <div
                key={r.id}
                role="button"
                tabIndex={0}
                data-ov-leave-card={r.id}
                data-ov-leave-other={sec ?? undefined}
                aria-label={`Open leave request from ${r.employee_name}`}
                onClick={() => onOpen(r)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpen(r);
                  }
                }}
                className={cn(
                  "db-emboss flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-[14px] border border-[#f5b942]/[.32] bg-white/[.03] px-[13px] py-3 hover:border-[#f5b942]/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f5b942] max-sm:gap-1 max-sm:p-2.5",
                  i >= PHONE_FIRST && !showAll && "max-sm:hidden",
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span aria-hidden className="size-2 shrink-0 rounded-full bg-[#dc3545]" />
                  <span className="min-w-0 text-[15.5px] font-bold break-words text-white">{r.employee_name}</span>
                  <span className="ml-auto shrink-0 rounded-[6px] border border-[#f5b942]/40 bg-[#f5b942]/[.12] px-2 py-0.5 text-[10.5px] font-bold tracking-[.04em] whitespace-nowrap text-[#f5b942]">
                    {kind}
                  </span>
                </div>
                <div className="text-[15px] font-semibold text-[#fde7b0]" data-ov-leave-when>
                  {whenText(r)}
                </div>
                <div className="text-[12.5px] text-white/60" data-ov-leave-meta>
                  {metaText(r, today)}
                  {sec ? ` · ${sec}` : ""}
                </div>
                {!r.start_time && n ? (
                  <div className="text-[12.5px] text-[#fca5a5]" data-ov-leave-shifts>
                    Has {n} {n === 1 ? "shift" : "shifts"} on these days
                  </div>
                ) : null}
                <button
                  type="button"
                  data-ov-leave-open={r.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(r);
                  }}
                  className="mt-1 self-start rounded-[8px] border border-white/30 bg-white/[.06] px-3 py-[5px] text-[12.5px] font-semibold text-white hover:border-white/55 hover:bg-white/[.1]"
                >
                  Open
                </button>
              </div>
            );
          })}
        </div>
        {more > 0 && !showAll ? (
          <button
            type="button"
            data-ov-leave-more
            onClick={() => setShowAll(true)}
            className="mt-2 w-full text-center text-[12.5px] font-semibold text-[#38bdf8] sm:hidden"
          >
            Show {more} more
          </button>
        ) : null}
      </div>
    </section>
  );
}
