import { apiFetch } from "@/lib/api-client";
import { describeError } from "@/lib/api-errors";
import { ApiError } from "@/types";

/**
 * G408：Bug Reports 改读写 Trello「Daily Task」看板（Annie 2026-12-03「Q1 A，Q2 A，动手」，样稿 v5
 * https://claude.ai/artifact/NNbPNU1EmeVk8SyDMBPSY5）。
 * 契约：后端 docs/interfaces/g408-trello-bugs-2026-12-03.md（de 写，task/g408-trello-bugs @ bbd97710）。全部 bugs.use。
 * ⚠️ 每一次写都进线上 Trello，本系统删不掉。ClickUp 旧单的只读 History 和 Task Board 仍走 lib/bug-reports-api.ts。
 * 前缀、卡名截短、正文排版、Reported by（登录人 ops 名字）、评论前的「名字: 」都由服务端做，前端不加。
 * 出错：Trello 出错 502 {err, where, upstream_status, upstream_err?}；没配 TRELLO_* 时 503 {err, missing}。
 */
const API = "/api/bug-reports/cards";

/** 按列的位置定：第一列 to_do、最后一列 done、中间都是 in_progress（不比列名）。 */
export type TrelloStatus = "to_do" | "in_progress" | "done";

export interface TrelloMember {
  id: string;
  /** Trello 上的名字（不是 ops 名字，两边没有对照表）。 */
  full_name: string;
  username?: string;
  initials?: string | null;
  avatar_url?: string | null;
}

export interface TrelloBug {
  id: string;
  /** 去掉【Bug】/[Bug] 前缀后的卡名。 */
  title: string;
  url: string | null;
  list_name?: string;
  status: TrelloStatus;
  /** UTC ISO（从卡片 id 读出的建卡时间）；前端换成洛杉矶日期算第几天。 */
  created_at: string;
  urgent: boolean;
  /** Hotel / Tour / Ticket / Transport / OA / Financial 里有的（标准写法）。 */
  workstreams: string[];
  /** 卡片成员 = 负责人（在 Trello 上指派，每次实时读）。 */
  members: TrelloMember[];
  reported_by: string | null;
  description: string;
  expected: string;
  links: string[];
  attachment_count: number;
  comment_count?: number;
}

export interface TrelloAttachment {
  id: string;
  name: string;
  mime_type?: string | null;
  bytes?: number | null;
  is_upload: boolean;
  created_at?: string;
  /** 上传的文件：我们的下载代理（/api/bug-reports/cards/{id}/attachments/{att}/download）；链接附件为 null。 */
  url: string | null;
  /** 链接附件的地址。 */
  external_url?: string | null;
}

export interface TrelloBugDetail extends TrelloBug {
  attachments: TrelloAttachment[];
}

export interface TrelloComment {
  id: string;
  /** 正文（经 ops 发的，服务端已加「名字: 」；直接在 Trello 里写的没有）。 */
  text: string;
  created_at: string;
  /** 写这条评论的 Trello 账号（ops 发的都是同一个公用账号）。 */
  trello_member?: { full_name?: string | null; username?: string | null } | null;
}

/** 已经是「名字: 」开头（ops 发的，服务端加的；名字不含换行、冒号，最长 60 字）。 */
const NAME_PREFIX = /^[^\s:][^:\n]{0,59}: /;

/**
 * 显示用的正文（05 2026-12-03 定）：直接在 Trello 里写的评论没有「名字: 」，前面补「<Trello full_name>: 」，
 * 跟 ops 发的一样；已经有前缀的、拿不到 full_name 的照原样。
 */
export function commentDisplayText(c: TrelloComment): string {
  const name = c.trello_member?.full_name?.trim();
  if (!name || NAME_PREFIX.test(c.text)) return c.text;
  return `${name}: ${c.text}`;
}

export interface NewTrelloBug {
  description: string;
  expected: string;
  /** 一行一个的原文，服务端拆。 */
  links: string;
  workstream: string | null;
  urgent: boolean;
}

/** 附件能不能当图片显示：上传的文件、image/*、有代理地址。 */
export function isImageAttachment(a: TrelloAttachment): boolean {
  return !!a.url && a.is_upload && (a.mime_type ?? "").startsWith("image/");
}

/** 附件的地址：只认我们自己的下载代理（同源 /api/…）或 http(s) 外链。 */
export function attachmentHref(a: TrelloAttachment): string | null {
  if (a.url && a.url.startsWith("/api/bug-reports/cards/")) return a.url;
  const ext = a.external_url;
  if (!ext) return null;
  try {
    const u = new URL(ext);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

export function fetchTrelloBugs(
  signal?: AbortSignal,
): Promise<{ cards: TrelloBug[] }> {
  return apiFetch(API, { cache: "no-store", signal });
}

export function fetchTrelloBug(
  id: string,
  signal?: AbortSignal,
): Promise<TrelloBugDetail> {
  return apiFetch(`${API}/${encodeURIComponent(id)}`, {
    cache: "no-store",
    signal,
  });
}

/** 201：新卡（同列表里的卡）。 */
export function createTrelloBug(body: NewTrelloBug): Promise<TrelloBug> {
  return apiFetch(API, { method: "POST", body });
}

export function uploadTrelloAttachment(
  id: string,
  file: File,
): Promise<TrelloAttachment> {
  const form = new FormData();
  form.append("file", file);
  return apiFetch(`${API}/${encodeURIComponent(id)}/attachments`, {
    method: "POST",
    body: form,
  });
}

export async function fetchTrelloComments(
  id: string,
  signal?: AbortSignal,
): Promise<TrelloComment[]> {
  const result = await apiFetch<{ comments?: TrelloComment[] }>(
    `${API}/${encodeURIComponent(id)}/comments`,
    { cache: "no-store", signal },
  );
  return result.comments ?? [];
}

/** 只传纯文本；「名字: 」由服务端加。 */
export async function postTrelloComment(id: string, text: string): Promise<void> {
  await apiFetch(`${API}/${encodeURIComponent(id)}/comments`, {
    method: "POST",
    body: { text },
  });
}

/**
 * 出错说明：Trello 出错 502 写 Trello 给的原因；没配 TRELLO_* 时 503 写缺哪几个变量（只有名字）；
 * 其余（400 的 err、413 文件太大等）照通用的。
 */
export function describeTrelloError(error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body as {
      err?: string;
      bad?: string[];
      missing?: string[];
      upstream_status?: number;
      upstream_err?: string;
    } | null;
    if (body?.missing?.length)
      return `Trello is not configured (missing ${body.missing.join(", ")})`;
    if (body && (body.upstream_err || body.upstream_status)) {
      return body.upstream_err
        ? `Trello returned ${body.upstream_status ?? error.status}: ${body.upstream_err}`
        : `Trello returned ${body.upstream_status}`;
    }
    if (body?.err && body.bad?.length)
      return `${body.err}. Not valid: ${body.bad.join(", ")}`;
    if (body?.err) return body.err;
  }
  return describeError(error);
}
