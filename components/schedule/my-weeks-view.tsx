"use client";

import { DEEP_PILL } from "@/components/ui/buttons";
import { useEffect, useRef, useState } from "react";

import { PageLink } from "@/components/ui/page-link";
import { ErrorBanner } from "@/components/ui/panel";
import { PhoneOneLine, usePhoneInfo } from "@/components/ui/phone";
import { describeError, isStatus } from "@/lib/api-errors";
import { laMinuteOfDay, laToday, shiftYmd } from "@/lib/la-date";
import { fetchMyWeeks, type MyWeek } from "@/lib/schedule-my-weeks-api";
import { isUnavailable } from "@/lib/schedule-confirm-api";
import { hoursOfSettings } from "@/lib/schedule-work-hours";
import { cn } from "@/lib/utils";
import type { ScheduleEmployee, ScheduleSettings } from "@/types";

import { CARD, MUTED } from "./config";
import { WeekGrid } from "./week-grid";

/*
 * G398 ② 员工 Staff Schedule 一次四周（preview v2 https://claude.ai/artifact/Hy6TuYcTL8WxEJxtr2sSzA 第 3 / 5 / 8 节，
 * Annie 11-30「G398动手」）。本周 = Week 1（Final），下周 = Week 2（Waiting for confirmation），再后两周 = Plan · may change；
 * 后端还没有的周只写「Not planned yet.」。不再翻周，四周就是全部。每周用现有的周表格（week-grid.tsx），只读，自己的班照旧绿色；
 * 计划周 / 没发布的本周整张表画成灰色。数据：GET /api/schedule/my-weeks（lib/schedule-my-weeks-api.ts）。
 */

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const mdy = (ymd: string) => `${MON[Number(ymd.slice(5, 7)) - 1]} ${Number(ymd.slice(8, 10))}`;
const dayMdy = (ymd: string) => `${DOW[new Date(`${ymd}T00:00:00Z`).getUTCDay()]} ${mdy(ymd)}`;

export const MY_WEEKS_HOW_TO: readonly string[] = [
  "You always see four weeks: this week, next week and the two after.",
  "Final means the week is published. This is the schedule you work.",
  "Waiting for confirmation is next week's draft. On Wednesday you get a notice. Press Confirm or change, then Looks good, or move your shifts and press Send my changes before Thursday 12:00 PM. If you don't answer, it counts as Looks good. Next week is published on Friday.",
  "Plan · may change: weeks 3 and 4 are a plan only. They can still change, and you will be asked to confirm each one when it becomes next week.",
  "On Sunday everything moves up one week.",
];

function tagOf(n: number): string {
  return n === 1 ? "Week 1 · This week" : n === 2 ? "Week 2 · Next week" : `Week ${n}`;
}

type Load = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; weeks: MyWeek[] };

export function MyWeeksView({
  employees,
  meId,
  settings,
  confirmVisible,
  focusWeek,
  sectionLabel,
  onUnavailable,
  onUnauthorized,
}: {
  /** G411 样稿 ⑤：有两个以上的组时，本人所在组的名字，写在页头那句前面；没有 = 不写（同今天）。 */
  sectionLabel?: string;
  employees: ScheduleEmployee[];
  meId: number | null;
  settings: ScheduleSettings;
  /** My schedule 页开着（schedule_confirm_page）才出「Confirm or change →」。 */
  confirmVisible: boolean;
  /** 地址栏 ?week=（通知链接）：落在四周里就滚到那一周。 */
  focusWeek: string | null;
  /** 后端还没有 my-weeks（404 / 405 / 501）：页面照旧一周一周看。 */
  onUnavailable: () => void;
  onUnauthorized: () => void;
}) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [reload, setReload] = useState(0);
  const info = usePhoneInfo("About these four weeks");
  const unavailable = useRef(onUnavailable);
  unavailable.current = onUnavailable;
  const unauthorized = useRef(onUnauthorized);
  unauthorized.current = onUnauthorized;

  useEffect(() => {
    const ac = new AbortController();
    setLoad({ kind: "loading" });
    fetchMyWeeks(ac.signal)
      .then((weeks) => !ac.signal.aborted && setLoad({ kind: "ready", weeks }))
      .catch((error) => {
        if (ac.signal.aborted) return;
        if (isStatus(error, 401)) return unauthorized.current();
        if (isUnavailable(error)) return unavailable.current();
        setLoad({ kind: "error", message: describeError(error) });
      });
    return () => ac.abort();
  }, [reload]);

  const scrolled = useRef(false);
  useEffect(() => {
    if (load.kind !== "ready" || !focusWeek || scrolled.current) return;
    scrolled.current = true;
    document.querySelector(`[data-my-week="${focusWeek}"]`)?.scrollIntoView({ block: "start" });
  }, [load, focusWeek]);

  if (load.kind === "loading")
    return (
      <section className={CARD}>
        <div className="p-6 text-center text-white/55">Loading…</div>
      </section>
    );
  if (load.kind === "error")
    return (
      <ErrorBanner dark actionLabel="Retry" onAction={() => setReload((n) => n + 1)}>
        Failed to load your schedule: {load.message}
      </ErrorBanner>
    );

  const today = laToday();
  const minute = laMinuteOfDay();
  const hoursOf = hoursOfSettings(settings);

  return (
    <div data-my-weeks className="flex flex-col gap-3">
      <div className="text-[12.5px] text-white/75">
        {sectionLabel ? (
          <b className="text-white" data-my-weeks-section>
            {sectionLabel}.{" "}
          </b>
        ) : null}
        <span className={info.hide} data-my-weeks-intro>
          Your next 4 weeks. Week 1 is final, week 2 is waiting for your confirmation, weeks 3 and 4 are a plan and may
          still change.
        </span>
        {info.button}
      </div>
      {load.weeks.map((w) => {
        const unpublishedNow = w.position === 1 && w.status !== "published";
        const grey = w.stage === "plan";
        const status =
          w.stage === "final"
            ? { text: "Final", cls: "text-[#6ee7b7]" }
            : w.stage === "to_confirm"
              ? { text: "Waiting for confirmation", cls: "text-[#fcd34d]" }
              : unpublishedNow
                ? { text: "Not published yet", cls: "text-white/55" }
                : { text: "Plan · may change", cls: "text-white/55" };
        // 截止 = 这周之前的周四 12:00 PM（后端 schedule.py:2571-2574）；过了就不出那一行和按钮（preview 第 3 节）。
        const deadline = shiftYmd(w.week_start, -3);
        const open = w.stage === "to_confirm" && (today < deadline || (today === deadline && minute < 12 * 60));
        return (
          <section key={w.week_start} data-my-week={w.week_start} data-stage={w.stage} className={cn(CARD, "scroll-mt-4 overflow-hidden")}>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-white/10 px-4 py-2.5 max-sm:px-3">
              <span data-my-week-tag className="rounded-[6px] bg-white/10 px-[7px] py-px text-[11.5px] font-semibold text-white">
                {tagOf(w.position)}
              </span>
              <b className="text-[13px] text-white max-sm:hidden">
                {mdy(w.week_start)} – {mdy(shiftYmd(w.week_start, 6))}
              </b>
              <span data-my-week-status className={cn("text-[12px] font-semibold", status.cls)}>
                {status.text}
              </span>
              {open && confirmVisible ? (
                <PageLink
                  href={`/my-schedule?week=${w.week_start}`}
                  data-my-week-confirm
                  className={`ml-auto inline-flex h-[26px] items-center rounded-[8px] border border-white/25 bg-white/[.06] px-2.5 text-[12px] font-semibold whitespace-nowrap text-white hover:bg-white/[.12] ${DEEP_PILL}`}
                >
                  <span className="max-sm:hidden">Confirm or change →</span>
                  <span className="sm:hidden">Confirm →</span>
                </PageLink>
              ) : null}
            </div>
            {w.status == null ? (
              <div data-my-week-empty className={cn(MUTED, "px-4 py-3 text-[12.5px]")}>
                Not planned yet.
              </div>
            ) : (
              <div data-my-week-grid className={cn(grey && "opacity-80 grayscale")}>
                <WeekGrid
                  weekStart={w.week_start}
                  holidays={w.holidays}
                  employees={employees}
                  meId={meId}
                  slots={w.slots}
                  timeOff={w.time_off}
                  shiftTypes={settings.shift_types}
                  canEdit={false}
                  hoursOf={hoursOf}
                  onAssign={() => {}}
                  onCreateSlots={() => {}}
                  onDeleteSlot={() => {}}
                  onUpdateTime={() => {}}
                  onSaveNote={() => {}}
                  onSetTimeOff={async () => null}
                  onDeleteTimeOff={() => {}}
                />
              </div>
            )}
            {open ? (
              <div data-my-week-deadline className="border-t border-white/10 bg-amber-400/[.08] px-4 py-2 text-[12px] text-amber-200 max-sm:px-3">
                <PhoneOneLine className="min-w-0">
                  Draft. Please confirm by {dayMdy(deadline)}, 12:00 PM. Not answered by then counts as Looks good.
                </PhoneOneLine>
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
