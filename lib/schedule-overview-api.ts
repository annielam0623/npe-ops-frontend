import { apiFetch } from "@/lib/api-client";
import { ackGapsQuery } from "@/lib/schedule-gap-ack";
import { sectionQuery } from "@/lib/schedule-sections-api";
import type {
  RangeChangesBody,
  RangeChangesResult,
  ScheduleRange,
} from "@/types/schedule-overview";

/*
 * G382 排班总览的两条新接口（后端 interface.md 2.1 / 2.2，task/g382-hr-schedule @ 77404fa0）。
 * 出错原话照 lib/schedule-leave-api.ts 的 leaveErrorOf / leaveErrorText 读（409 rule_violation / coverage_gap /
 * locked / stale 都是 {detail: {detail, code, …}}）。
 */

/** 连续几周（from 必须是周日，weeks 1–8）。403 = 不能打开总览。 */
export function fetchScheduleRange(
  from: string,
  weeks: number,
  signal?: AbortSignal,
  /** G411：组的 key（只回这组的人、周、请求）；"all" = 所有组（每个员工 / 请求带 section）；不传 = Reservation Team。 */
  section?: string,
): Promise<ScheduleRange> {
  return apiFetch<ScheduleRange>("/api/schedule/range", {
    query: { from, weeks, ...sectionQuery(section) },
    cache: "no-store",
    signal,
  });
}

/**
 * 跨周一次保存（schedule.edit）：一个事务，全成或全不成；有新违规 409 rule_violation，没有绕过的参数（Q4 A）。
 * G411：后端按每个员工所属的组校验并落到那一组的周（后端方案第 3 节）；页面照样带上当前组（没排人的班靠它落组，锁也按组）。
 */
export function saveScheduleRange(
  body: RangeChangesBody,
  section?: string,
  /** 12-10 Allow gaps：按了 Got it 再存一次时带 ack_gaps=true（lib/schedule-gap-ack.ts）。 */
  ack?: boolean,
): Promise<RangeChangesResult> {
  return apiFetch<RangeChangesResult>("/api/schedule/range/changes", {
    method: "POST",
    body,
    query: { ...sectionQuery(section), ...ackGapsQuery(ack) },
  });
}
