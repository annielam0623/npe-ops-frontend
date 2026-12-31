import { apiFetch } from "@/lib/api-client";

/**
 * 导游自己的可工作日（后端 routers/guide_availability.py，G484）。只认账号登录，不认短信链接；
 * 是哪位导游由后端从登录账号取，不传 hr_id。
 */
export type AvailabilityStatus = "available" | "off";

export interface AvailabilityDay {
  day: string;
  status: AvailabilityStatus | null;
  editable: boolean;
}

export interface MyMonth {
  month: string;
  name: string;
  days: AvailabilityDay[];
  /** 回自己主页的链接和字；后端还没带时没有。 */
  home?: string;
  home_label?: string;
}

export function fetchMyMonth(month: string): Promise<MyMonth> {
  return apiFetch<MyMonth>("/my-availability/api/month", {
    query: { month },
    cache: "no-store",
  });
}

export function saveMyDays(
  changes: { day: string; status: AvailabilityStatus }[],
): Promise<{ ok: boolean; changed: number }> {
  return apiFetch("/my-availability/api/days", {
    method: "PUT",
    body: { changes },
  });
}
