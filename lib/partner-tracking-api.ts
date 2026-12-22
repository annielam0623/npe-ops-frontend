import { apiFetch } from "@/lib/api-client";
import { buildQueryString } from "@/lib/utils";
import type { BookingNotes } from "@/types";
import type {
  PartnerContext,
  PartnerMorningTracking,
  PartnerOperatorOption,
} from "@/types/partner-tracking";

/**
 * White Label 合作方的 Morning Pickup 页（Annie 2026-12-22「Gray Line 页动手」，preview A1Fq2p3oHwqVPLjmZBNgU8 v2）。
 * 接口 = 后端子窗口-c9（app/routers/partner.py），全部只读，没有写的接口：
 *
 *   GET /api/partner/context                                  → PartnerContext
 *   GET /api/partner/morning-tracking?date=&operator_id=      → PartnerMorningTracking
 *   GET /api/partner/morning-tracking/notes?order=&date=&operator_id=   → 同 /booking-notes/by-order/{单号}?line=morning
 *   GET /api/partner/morning-tracking/live-map?order=&date=&operator_id= → 302 到那台车的地图
 *
 * operator_id 只给 Super Admin 预览用（没带 400 "Choose a partner company (operator_id)."）；White Label 账号带了后端也不理。
 * 错误一律 { detail: 英文一句 }，页面照原话显示。
 */
const API = "/api/partner";

export function fetchPartnerContext(
  signal?: AbortSignal,
): Promise<PartnerContext> {
  return apiFetch<PartnerContext>(`${API}/context`, {
    cache: "no-store",
    signal,
  });
}

export function fetchPartnerMorningTracking(
  date: string | null,
  operatorId: number | null,
  signal?: AbortSignal,
): Promise<PartnerMorningTracking> {
  return apiFetch<PartnerMorningTracking>(`${API}/morning-tracking`, {
    cache: "no-store",
    signal,
    query: {
      date: date || undefined,
      operator_id: operatorId ?? undefined,
    },
  });
}

export function fetchPartnerNotes(
  orderNumber: string,
  date: string,
  operatorId: number | null,
  signal?: AbortSignal,
): Promise<BookingNotes> {
  return apiFetch<BookingNotes>(`${API}/morning-tracking/notes`, {
    cache: "no-store",
    signal,
    query: {
      order: orderNumber,
      date,
      operator_id: operatorId ?? undefined,
    },
  });
}

/**
 * 车号链接：后端给的 live_url 是绝对地址（指向后端域名）。换成同一个网址下的路径，经 ops 转发打开、带 ops 的登录态；
 * Super Admin 预览时补上 operator_id。没有 live_url（这台车没地图）⇒ null，车号是普通字。
 */
export function partnerLiveMapHref(
  liveUrl: string | undefined,
  operatorId: number | null,
): string | null {
  if (!liveUrl) return null;
  let url: URL;
  try {
    url = new URL(liveUrl, "http://ops.local");
  } catch {
    return null;
  }
  if (!url.pathname.startsWith(`${API}/morning-tracking/live-map`)) return null;
  const params = Object.fromEntries(url.searchParams);
  if (operatorId !== null) params.operator_id = String(operatorId);
  return `${url.pathname}?${buildQueryString(params)}`;
}

/** Super Admin 预览时选公司用（Team 页的「Partner company」下拉也用这一条）：不含 NPE、不含停用的。 */
export async function fetchPartnerOperators(
  signal?: AbortSignal,
): Promise<PartnerOperatorOption[]> {
  const res = await apiFetch<{ items?: PartnerOperatorOption[] }>(
    "/api/team/partner-operators",
    { cache: "no-store", signal },
  );
  return res.items ?? [];
}
