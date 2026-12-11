import { ApiError, type ScheduleGap } from "@/types";

/*
 * 12-10 Allow gaps 的 Got it（Annie「排班动手」，preview https://claude.ai/artifact/JG8yBeaeVn3BfTowmH5SYr ③⑤⑥）。
 * 契约：后端 docs/interfaces/schedule-allow-gaps-2026-12-10.md §2 / §3：
 * - 存的时候留下新空档：409 {detail, code: "coverage_gap", gaps[], acknowledgeable}（FastAPI 可能包一层 detail）；
 * - Publish：400 {detail, gaps[], acknowledgeable}；
 * acknowledgeable: true ⇒ 列空档 + Got it，同一个请求网址加 ack_gaps=true 原样重发；false ⇒ 照旧拦。
 */

/** 同一个请求网址要加的 query（ack 为真才带）。 */
export function ackGapsQuery(ack?: boolean): { ack_gaps?: string } {
  return ack ? { ack_gaps: "true" } : {};
}

export interface GapRefusal {
  detail: string;
  gaps: ScheduleGap[];
  /** true = 空档全在 Allow gaps 的日子里，按 Got it 就能存 / 发布。旧后端不带 = false。 */
  acknowledgeable: boolean;
}

/**
 * 读空档拒绝（409 coverage_gap，或 Publish 的 400 带 gaps）。不是这种错 = null。
 * 回包形状：{detail: {...}} 或平铺 {detail: "…", code, gaps, acknowledgeable}。
 */
export function gapRefusalOf(error: unknown): GapRefusal | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status !== 409 && error.status !== 400) return null;
  const body = error.body as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return null;
  const inner =
    body.detail && typeof body.detail === "object"
      ? (body.detail as Record<string, unknown>)
      : body;
  const gaps = inner.gaps;
  if (!Array.isArray(gaps) || gaps.length === 0) return null;
  if (error.status === 409 && inner.code !== "coverage_gap") return null;
  return {
    detail: typeof inner.detail === "string" ? inner.detail : "",
    gaps: gaps as ScheduleGap[],
    acknowledgeable: inner.acknowledgeable === true,
  };
}

/** 能按 Got it 放行的空档拒绝；别的错（含 acknowledgeable: false）= null。 */
export function ackableGapsOf(error: unknown): GapRefusal | null {
  const r = gapRefusalOf(error);
  return r && r.acknowledgeable ? r : null;
}
