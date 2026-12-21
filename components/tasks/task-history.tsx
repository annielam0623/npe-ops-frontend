"use client";

import { useEffect, useRef, useState } from "react";

import { ActionLogPanel } from "@/components/action-log/action-log-panel";
import { describeError, isStatus } from "@/lib/api-errors";
import { shiftYmd } from "@/lib/la-date";
import { fetchTaskActionLog, fetchTaskHistory } from "@/lib/tasks-api";
import { cn } from "@/lib/utils";
import type { TaskHistory, TaskHistoryRow } from "@/types";

import { formatClock } from "./config";

/**
 * Today's tasks 页脚的 History（Annie 2026-12-19：「task还是要需要有log」「记录她们的操作时间，还有任务完成得时间和是否真的而执行了」
 * 「不用给我看preview了，就在页脚放个history就可以了」「每天都要把执行这个任务的人是否完成了这项工作，什么时候完成的，pass over 了」
 * 「哪些工作出去」）。只在主管视角；默认收起，展开才拉。
 * 数据从哪来：后端 2f GET /api/tasks/history?date=（每条任务的负责人、done_by / done_at、late、pass_overs）和
 * GET /api/tasks/action-log（勾完成、改 Finish by、交接、换人、改标题这些操作，后端已经记了）。前端只读，不写。
 * 到哪去：只显示在这里。没 tasks.view_all（403）⇒ 整块藏起来。
 */

/** ‹ › 前后一天：照 Morning Tracking 的 NAV_BTN（morning-tracking-view.tsx）。 */
const NAV_BTN =
  "flex size-8 cursor-pointer items-center justify-center rounded-[7px] border border-white/15 bg-[#1a2f4a] text-[16px] text-[#a0c0e0] hover:bg-[#1e3a5f] hover:text-white disabled:opacity-60";
const DATE_INPUT =
  "h-8 rounded-md border border-white/15 bg-white/[.04] px-2 text-[12.5px] text-white [color-scheme:dark] outline-none focus:border-[#185FA5]";

const GREEN = "text-[#4ade80]";
const RED = "text-[#f87171]";
const ORANGE = "text-[#fb923c]";

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: TaskHistory };

export function TaskHistorySection({
  today,
  onUnauthorized,
}: {
  /** 洛杉矶今天（GET /api/tasks/today 的 date）。 */
  today: string;
  onUnauthorized: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(today);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [forbidden, setForbidden] = useState(false);
  const [reload, setReload] = useState(0);
  // 外面每次渲染可能给新的函数；放 ref 里，免得每轮轮询都重拉。
  const onUnauthorizedRef = useRef(onUnauthorized);
  useEffect(() => {
    onUnauthorizedRef.current = onUnauthorized;
  });

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setState({ kind: "loading" });
    fetchTaskHistory(date, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setState({ kind: "ready", data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorizedRef.current();
        else if (isStatus(error, 403)) setForbidden(true);
        else setState({ kind: "error", message: describeError(error) });
      });
    return () => controller.abort();
  }, [open, date, reload]);

  if (forbidden) return null;

  return (
    <div data-task-history className="mt-5 border-t border-white/[.12] pt-3">
      <button
        type="button"
        data-task-history-toggle
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="cursor-pointer text-[13.5px] font-bold tracking-[.03em] text-white"
      >
        <span aria-hidden>{open ? "▾" : "▸"}</span> History
      </button>
      {open ? (
        <div className="mt-2.5 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-label="Previous day"
              title="Previous day"
              onClick={() => setDate(shiftYmd(date, -1))}
              className={NAV_BTN}
            >
              ‹
            </button>
            <input
              type="date"
              aria-label="History date"
              value={date}
              max={today}
              onChange={(e) => setDate(e.target.value || today)}
              className={DATE_INPUT}
            />
            <button
              type="button"
              aria-label="Next day"
              title="Next day"
              onClick={() => setDate(shiftYmd(date, 1))}
              disabled={date >= today}
              className={NAV_BTN}
            >
              ›
            </button>
          </div>

          {state.kind === "loading" ? (
            <p className="text-[12.5px] text-white/55">Loading…</p>
          ) : state.kind === "error" ? (
            <p role="alert" className="text-[12.5px] text-[#f87171]">
              Could not load the history: {state.message}{" "}
              <button
                type="button"
                onClick={() => setReload((n) => n + 1)}
                className="cursor-pointer underline"
              >
                Retry
              </button>
            </p>
          ) : (
            <HistoryBody data={state.data} />
          )}

          {/* 操作记录：共用 Action Log 面板（同 Dispatch / Manifests 等页），在深色块里用 night 样子。 */}
          <div data-theme="night" className="[&>section]:mb-0">
            <ActionLogPanel
              load={(before, signal) => fetchTaskActionLog(before, signal)}
              refreshKey={0}
              reloadOnOpen
              onUnauthorized={onUnauthorized}
              emptyText="No task changes recorded yet."
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function HistoryBody({ data }: { data: TaskHistory }) {
  const s = data.summary;
  return (
    <>
      <p data-history-summary className="text-[12.5px] text-white/70">
        {`${s.done} of ${s.total} done · ${s.not_done} not done · ${s.late} late · ${s.passed_over} passed over`}
      </p>
      {data.tasks.length === 0 ? (
        <p className="text-[12.5px] text-white/55">No tasks on this day.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {data.tasks.map((t) => (
            <HistoryRow key={t.id} task={t} />
          ))}
        </ul>
      )}
    </>
  );
}

function HistoryRow({ task }: { task: TaskHistoryRow }) {
  const passed = task.pass_overs.length > 0;
  const who = task.responsible.map((r) => r.display_name).join(", ") || "—";
  return (
    <li
      data-history-task={task.id}
      data-passed-over={passed || undefined}
      className={cn(
        "flex flex-col gap-0.5 rounded-lg border px-2.5 py-2 text-[12.5px]",
        passed
          ? "border-l-[3px] border-[#fbbf24]/45 border-l-[#fbbf24] bg-[#fbbf24]/[.05]"
          : "border-white/5 bg-white/[.015]",
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="min-w-0 font-medium break-words">{task.title}</span>
        <span data-history-status className="shrink-0">
          {task.done ? (
            <span className={GREEN}>
              Done
              {task.done_at ? ` ${formatClock(task.done_at)}` : ""}
              {task.done_by_display_name
                ? ` by ${task.done_by_display_name}`
                : ""}
            </span>
          ) : (
            <span className={RED}>Not done</span>
          )}
          {typeof task.late_minutes === "number" ? (
            <span data-history-late className={ORANGE}>
              {` · ${task.late_minutes} min late`}
            </span>
          ) : task.late ? (
            <span data-history-late className={ORANGE}>
              {" · late"}
            </span>
          ) : null}
        </span>
      </div>
      <span data-history-who className="text-[11.5px] text-white/50">
        {who}
      </span>
      {task.pass_overs.map((p, i) => (
        <span
          key={i}
          data-history-pass
          className="text-[12px] font-semibold text-[#fbbf24]"
        >
          ↪ Passed over to {p.to_display_name} at {formatClock(p.at)}
          {p.accepted_at ? (
            <span className="font-normal text-white/60">
              {` · accepted ${formatClock(p.accepted_at)}`}
            </span>
          ) : (
            <span className={cn("font-normal", ORANGE)}>
              {" · not accepted yet"}
            </span>
          )}
        </span>
      ))}
    </li>
  );
}
