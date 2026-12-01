import { apiFetch } from "@/lib/api-client";
import type { ScheduleSlot, ScheduleTimeOff, ScheduleWeekStatus } from "@/types";

/*
 * G398 员工四周（preview v2 https://claude.ai/artifact/Hy6TuYcTL8WxEJxtr2sSzA 第 3 节，Annie 11-30「G398动手」）。
 * 后端 GET /api/schedule/my-weeks（schedule.view，只读、不建周；后端 main f085f208 / 合并 01d98e5a）：
 * 本周日起 4 周，每周 position 1..4、stage final | to_confirm | plan、status published | draft | null（没建）、slots、time_off。
 * 没发布的周里别人的假 kind / kind_label / note 是 null ⇒ 这里补成整天「Leave」（kind personal），页面不会出 "null"。
 */

export type MyWeekStage = "final" | "to_confirm" | "plan";

export interface MyWeek {
  week_start: string;
  position: number;
  stage: MyWeekStage;
  status: ScheduleWeekStatus | null;
  slots: ScheduleSlot[];
  time_off: ScheduleTimeOff[];
}

interface RawTimeOff extends Omit<ScheduleTimeOff, "kind"> {
  kind: ScheduleTimeOff["kind"] | null;
}
interface RawWeek extends Omit<MyWeek, "time_off" | "slots"> {
  slots?: ScheduleSlot[] | null;
  time_off?: RawTimeOff[] | null;
}

export async function fetchMyWeeks(signal?: AbortSignal): Promise<MyWeek[]> {
  const res = await apiFetch<{ weeks: RawWeek[] }>("/api/schedule/my-weeks", { cache: "no-store", signal });
  return (res.weeks ?? []).map((w) => ({
    ...w,
    slots: w.slots ?? [],
    time_off: (w.time_off ?? []).map((t) => ({
      ...t,
      kind: t.kind ?? "personal",
      kind_label: t.kind_label ?? (t.kind == null ? "Leave" : t.kind_label),
      note: t.note ?? null,
    })),
  }));
}
