import { apiFetch } from "@/lib/api-client";
import { ApiError } from "@/types";
import type {
  PtHotelExtract,
  PtKind,
  PtLibraryMap,
  PtMeta,
  PtPhoto,
  PtPhotoLink,
  PtProduct,
  PtQuote,
  PtQuotePatch,
  PtQuoteSummary,
  PtTerm,
} from "@/types/pt";

/**
 * G83 Private Tour 报价（后端 W1 [a14943]，confirm 仓库 docs/interfaces/g83-private-tour-api.md）。
 * 做报价、读素材 = quotation.create；改素材库 / 照片 / 默认文字 = quotation.rates_edit。
 * 错误一律 {detail}（给 staff 看的英文一句话），原样显示。
 * ⚠️ ops 连生产：Generate quote 会真的取单号（跟 TCQ 共用流水号）、改 My Workspace 任务状态。测试只用 ZZ Test。
 */

export function fetchPtMeta(signal?: AbortSignal): Promise<PtMeta> {
  return apiFetch("/api/pt/meta", { cache: "no-store", signal });
}

export async function searchPtProducts(
  q: string,
  signal?: AbortSignal,
): Promise<PtProduct[]> {
  const r = await apiFetch<{ products: PtProduct[] }>("/api/pt/products", {
    cache: "no-store",
    signal,
    query: { q },
  });
  return r.products;
}

// ── 素材库 ──

export async function fetchLibrary<K extends PtKind>(
  kind: K,
  opts: { activeOnly?: boolean; cityId?: number | null } = {},
  signal?: AbortSignal,
): Promise<PtLibraryMap[K][]> {
  const r = await apiFetch<{ items: PtLibraryMap[K][] }>(
    `/api/pt/library/${kind}`,
    {
      cache: "no-store",
      signal,
      query: {
        active_only: opts.activeOnly === false ? "false" : "true",
        city_id: opts.cityId ?? undefined,
      },
    },
  );
  return r.items;
}

/** 新建（id = null）或部分更新（只发改了的字段）。photos 给了就整份替换。 */
export function saveLibraryItem<K extends PtKind>(
  kind: K,
  id: number | null,
  body: Record<string, unknown> & { photos?: PtPhotoLink[] },
): Promise<PtLibraryMap[K]> {
  return apiFetch(
    id == null ? `/api/pt/library/${kind}` : `/api/pt/library/${kind}/${id}`,
    { method: id == null ? "POST" : "PUT", body },
  );
}

/** 页面最多等 150 秒（后端要求至少 120；next.config.ts 代理放了 5 分钟）。 */
export const HOTEL_EXTRACT_TIMEOUT_MS = 150000;

/**
 * Hotels「Fill from screenshot」（G83 §2a，权限同改酒店 quotation.rates_edit）：
 * multipart，字段名 `files` 重复 1–5 个。不写库、不存文件；只回表单字段，staff 按 Save 才存。
 * 超时 ⇒ 抛 name === "TimeoutError" 的 DOMException；signal（关掉表单时）中止 ⇒ "AbortError"。
 */
export function extractHotel(
  files: File[],
  signal?: AbortSignal,
): Promise<PtHotelExtract> {
  const form = new FormData();
  for (const f of files) form.append("files", f, f.name);
  const timeout = AbortSignal.timeout(HOTEL_EXTRACT_TIMEOUT_MS);
  return apiFetch("/api/pt/library/hotels/extract", {
    method: "POST",
    body: form,
    signal: signal ? anySignal(signal, timeout) : timeout,
  });
}

/** AbortSignal.any 老一点的 iPhone Safari（< 17.4）没有：自己接一下，保留先中止那个的 reason。 */
function anySignal(a: AbortSignal, b: AbortSignal): AbortSignal {
  if (typeof AbortSignal.any === "function") return AbortSignal.any([a, b]);
  const c = new AbortController();
  for (const s of [a, b]) {
    if (s.aborted) {
      c.abort(s.reason);
      break;
    }
    s.addEventListener("abort", () => c.abort(s.reason), { once: true });
  }
  return c.signal;
}

// ── 照片 ──

export function fetchPhotos(
  signal?: AbortSignal,
): Promise<{ photos: PtPhoto[]; max_bytes: number }> {
  return apiFetch("/api/pt/photos", {
    cache: "no-store",
    signal,
    query: { active_only: "true" },
  });
}

export function uploadPhoto(file: File, caption = ""): Promise<PtPhoto> {
  const form = new FormData();
  form.append("file", file);
  form.append("caption", caption);
  return apiFetch("/api/pt/photos", { method: "POST", body: form });
}

/** `<img src>` 直接用（同源，cookie 随请求带上）。 */
export function photoUrl(id: number): string {
  return `/api/pt/photos/${id}/image`;
}

// ── 默认文字 ──

export function fetchPtSettings(
  signal?: AbortSignal,
): Promise<{ terms: PtTerm[]; photo_max_bytes: number }> {
  return apiFetch("/api/pt/settings", { cache: "no-store", signal });
}

export function savePtTerms(
  body: Record<string, string>,
): Promise<{ terms: PtTerm[] }> {
  return apiFetch("/api/pt/settings/terms", { method: "PUT", body });
}

// ── 报价 ──

export async function fetchPtQuotes(
  signal?: AbortSignal,
): Promise<PtQuoteSummary[]> {
  const r = await apiFetch<{ quotes: PtQuoteSummary[] }>("/api/pt/quotes", {
    cache: "no-store",
    signal,
  });
  return r.quotes;
}

export async function fetchItemPtQuotes(
  itemId: number,
  signal?: AbortSignal,
): Promise<PtQuoteSummary[]> {
  const r = await apiFetch<{ quotes: PtQuoteSummary[] }>(
    `/api/workspace/items/${itemId}/pt-quotes`,
    { cache: "no-store", signal },
  );
  return r.quotes;
}

/** New quote：不带 itemId = 从 Quotation 进（后端同时建一条 private_tour 任务）。 */
export function createPtQuote(itemId?: number): Promise<PtQuote> {
  return apiFetch("/api/pt/quotes", {
    method: "POST",
    body: itemId == null ? {} : { item_id: itemId },
  });
}

export function fetchPtQuote(
  id: number,
  signal?: AbortSignal,
): Promise<PtQuote> {
  return apiFetch(`/api/pt/quotes/${id}`, { cache: "no-store", signal });
}

export function savePtQuote(id: number, patch: PtQuotePatch): Promise<PtQuote> {
  return apiFetch(`/api/pt/quotes/${id}`, { method: "PUT", body: patch });
}

export function generatePtQuote(id: number): Promise<PtQuote> {
  return apiFetch(`/api/pt/quotes/${id}/generate`, { method: "POST" });
}

export function revisePtQuote(id: number): Promise<PtQuote> {
  return apiFetch(`/api/pt/quotes/${id}/revise`, { method: "POST" });
}

/** Preview PDF（按已存的草稿画，不取号）：回 PDF 本身；400 = 没填完的清单（ApiError.message 原文）。 */
export async function previewPtQuote(id: number): Promise<Blob> {
  const res = await fetch(`/api/pt/quotes/${id}/preview`, {
    method: "POST",
    credentials: "include",
  });
  if (!res.ok) throw await ApiError.fromResponse(res);
  return res.blob();
}

/** 已 Generate 的 PDF（附件下载，文件名 = 单号）。 */
export function ptQuotePdfUrl(id: number): string {
  return `/api/pt/quotes/${id}/pdf`;
}
