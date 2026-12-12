import { apiFetch } from "@/lib/api-client";
import type {
  IgnoredSenders,
  IgnoredSendersSaveResult,
  MultiAssignResult,
  MultiDismissResult,
  MultiReplyResult,
  MultiSearchOrder,
  PublicMailboxLists,
  PublicMailboxSaveResult,
  UnhandledMessages,
} from "@/types";

/** staff 及以上可调；纯读。未登录抛 401 的 ApiError。 */
export function fetchUnhandledMessages(
  signal?: AbortSignal,
): Promise<UnhandledMessages> {
  return apiFetch<UnhandledMessages>("/api/notifications/unhandled", {
    cache: "no-store",
    signal,
  });
}

// ── Multi Orders 卡片上的动作（号码 / 邮箱名下有 ≥2 张没出发的单、来信不挂单的对话）──
// 不在 /api 下，host 不认库里没有的地址一律 404（见后端 booking_notes.py 的说明）。
// ⚠️ reply 会真实发短信 / 邮件给客人。
// G422（后端 24）：公共邮箱卡一封信一张卡，每个动作都带 note_id（不带 ⇒ 409）；普通卡、电话 AI 卡不带，请求体跟以前一样。

/** 只在有 note_id 时才加这个键：普通卡的请求体一个字不变。 */
function withNote<T extends object>(
  body: T,
  noteId: number | null | undefined,
): T & { note_id?: number } {
  return noteId == null ? body : { ...body, note_id: noteId };
}

export function postMultiReply(
  address: string,
  body: string,
  noteId?: number | null,
): Promise<MultiReplyResult> {
  return apiFetch<MultiReplyResult>("/booking-notes/multi/reply", {
    method: "POST",
    body: withNote({ address, body }, noteId),
  });
}

/** 带 note_id 时可以挂到任何存在的单（搜索框挑出来的），只挪这一封信。 */
export function postMultiAssign(
  address: string,
  orderNumber: string,
  noteId?: number | null,
): Promise<MultiAssignResult> {
  return apiFetch<MultiAssignResult>("/booking-notes/multi/assign", {
    method: "POST",
    body: withNote({ address, order_number: orderNumber }, noteId),
  });
}

/** 不传 orderNumber：仅当这个地址名下已经没有没出发的单时允许（后端校验）；带 note_id 时单号必填。 */
export function postMultiTakeAction(
  address: string,
  orderNumber?: string,
  noteId?: number | null,
): Promise<MultiAssignResult> {
  return apiFetch<MultiAssignResult>("/booking-notes/multi/take-action", {
    method: "POST",
    body: withNote({ address, order_number: orderNumber ?? null }, noteId),
  });
}

/**
 * G422「Not a guest — dismiss」：不挂任何单关掉卡片，信留在库里和日志里。
 * 带 note_id = 公共邮箱的这一封；不带 = 这个地址全部没挂上的来信（只给公共邮箱 / 全是电话 AI 留言的号码，否则 409）。
 */
export function postMultiDismiss(
  address: string,
  noteId?: number | null,
): Promise<MultiDismissResult> {
  return apiFetch<MultiDismissResult>("/booking-notes/multi/dismiss", {
    method: "POST",
    body: withNote({ address }, noteId),
  });
}

/** G422 挑单搜索：整个单号 / 电话（≥7 位数字）/ 名字（≥3 字母），所有订单，最多 20 条。 */
export function searchMultiOrders(
  q: string,
  signal?: AbortSignal,
): Promise<{ orders: MultiSearchOrder[] }> {
  return apiFetch<{ orders: MultiSearchOrder[] }>(
    `/booking-notes/multi/search-orders?q=${encodeURIComponent(q)}`,
    { cache: "no-store", signal },
  );
}

/** G422 Settings › Public Mailboxes：admin / Super Admin（其他人 403）。 */
export function fetchPublicMailboxes(
  signal?: AbortSignal,
): Promise<PublicMailboxLists> {
  return apiFetch<PublicMailboxLists>("/booking-notes/multi/public-mailboxes", {
    cache: "no-store",
    signal,
  });
}

/** 整份三张单一起存；400 时 detail 是一句英文。 */
export function savePublicMailboxes(
  lists: PublicMailboxLists,
): Promise<PublicMailboxSaveResult> {
  return apiFetch<PublicMailboxSaveResult>(
    "/booking-notes/multi/public-mailboxes",
    { method: "PUT", body: lists },
  );
}

/**
 * Ignored senders（Annie 2026-12-11「两件都动手」）：admin / Super Admin。
 * 后端没上线时 404 ⇒ 页面不出这一块。
 */
export function fetchIgnoredSenders(
  signal?: AbortSignal,
): Promise<IgnoredSenders> {
  return apiFetch<IgnoredSenders>("/booking-notes/multi/ignored-senders", {
    cache: "no-store",
    signal,
  });
}

/** 整份名单一起存；400 时 detail 是一句英文。 */
export function saveIgnoredSenders(
  emails: string[],
): Promise<IgnoredSendersSaveResult> {
  return apiFetch<IgnoredSendersSaveResult>(
    "/booking-notes/multi/ignored-senders",
    { method: "PUT", body: { emails } },
  );
}
