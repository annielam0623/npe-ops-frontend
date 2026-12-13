import { apiFetch } from "@/lib/api-client";
import type { AgencyEmails, AgencyReplyResult } from "@/types/agency-emails";

/**
 * G444 旅行社邮件（后端 docs/interfaces/agency-emails-2026-12-12.md）。不在 /api 下：
 * next.config.ts 给 /booking-notes/agency/:path* 加了转发（fallback 本来也转，写清楚）。
 */

/** 一单的旅行社邮件（TG / Rezdy 两个号都算，后端自己带上另一个号）；新的在前。权限 messages.view。 */
export function fetchAgencyEmails(
  orderNumber: string,
  signal?: AbortSignal,
): Promise<AgencyEmails> {
  return apiFetch<AgencyEmails>(
    `/booking-notes/agency/by-order/${encodeURIComponent(orderNumber)}`,
    { cache: "no-store", signal },
  );
}

/** 附件下载地址（Content-Disposition: attachment）：普通链接打开，浏览器下载。 */
export function agencyAttachmentUrl(attachmentId: number): string {
  return `/booking-notes/agency/attachments/${attachmentId}`;
}

/**
 * 回给旅行社（⚠️ 真实发送）：发到那封信的 from_address，主题 Re: 原主题。权限 messages.reply。
 * 400 正文空 / @同事（detail 原文）；404 不是旅行社邮件。不进客人对话；发送成功、信只挂一张单 ⇒ 那张单算处理过（G283，后端 192481fa）。
 */
export function postAgencyReply(
  noteId: number,
  body: string,
): Promise<AgencyReplyResult> {
  return apiFetch<AgencyReplyResult>("/booking-notes/agency/reply", {
    method: "POST",
    body: { note_id: noteId, body },
  });
}
