import { apiFetch } from "@/lib/api-client";
import {
  ApiError,
  type GuideAvailabilityChange,
  type GuideCandidate,
  type GuideMonth,
  type GuideRoster,
  type GuideRosterSave,
} from "@/types";

/** 一周（最多 62 天）的排导游表。forecast.view；partner 403。 */
export function fetchGuideRoster(
  from: string,
  to: string,
  signal?: AbortSignal,
): Promise<GuideRoster> {
  return apiFetch<GuideRoster>("/api/guide-roster", {
    query: { from, to },
    cache: "no-store",
    signal,
  });
}

/** 一次存完：加、撤、Notes 全成或全不成。 */
export async function saveGuideRoster(body: GuideRosterSave): Promise<void> {
  await apiFetch("/api/guide-roster", { method: "PUT", body });
}

export function fetchGuideMonth(
  month: string,
  signal?: AbortSignal,
): Promise<GuideMonth> {
  return apiFetch<GuideMonth>("/api/guide-availability/month", {
    query: { month },
    cache: "no-store",
    signal,
  });
}

export async function saveGuideAvailability(
  changes: GuideAvailabilityChange[],
): Promise<void> {
  await apiFetch("/api/guide-availability", {
    method: "PUT",
    body: { changes },
  });
}

/** Team 页 Guide 类型：HR 里还没有账号的导游。 */
export async function fetchGuideCandidates(
  signal?: AbortSignal,
): Promise<GuideCandidate[]> {
  const r = await apiFetch<{ items: GuideCandidate[] }>(
    "/api/team/guide-candidates",
    { cache: "no-store", signal },
  );
  return r.items;
}

/** 400 里说明是哪一项存不了；不是某一项的问题 ⇒ null。 */
export function failedItem(
  error: unknown,
): { list: string; index: number } | null {
  if (!(error instanceof ApiError)) return null;
  const f = (error.body as { failed?: { list?: unknown; index?: unknown } })
    ?.failed;
  return f && typeof f.list === "string" && typeof f.index === "number"
    ? { list: f.list, index: f.index }
    : null;
}
