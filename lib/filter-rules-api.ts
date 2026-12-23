import { fetchActionLog } from "@/lib/action-log";
import { apiFetch } from "@/lib/api-client";
import type { ActionLogPage } from "@/types";

/**
 * G474 收信过滤规则（Settings › Public Mailboxes 第 4 块 Filter rules；Annie「Filter rules 动手」）。
 * 后端正式形状：后端子窗口-20，docs/interfaces/inbound-filter-rules-2026-12-22.md（后端分支 task/inbound-filter-rules）。
 * 全部 require_admin（admin / Super Admin），其他人 403。后端的键只在这个文件里读；页面只用下面的 camelCase 形状。
 * - 规则没有 id：一条规则就是它的 {sender, text}；"" = 没填。返回的规则后端已规整（小写、合并空白、排序、去重）。
 * - GET 404（后端没上线）⇒ 页面退回旧的 Ignored senders 块。
 */

export interface FilterRule {
  /** 完整地址（小写）；"" = Any sender。 */
  sender: string;
  /** 主题或正文包含的一句话；"" = Any text。 */
  text: string;
}

export interface FilterPreviewEmail {
  noteId: number | null;
  receivedAt: string | null;
  from: string;
  subject: string;
  orderNumber: string | null;
}

export interface FilterPreview {
  total: number;
  /** 确认删除时原样带回 PUT（delete_note_ids）。 */
  noteIds: number[];
  /** 一封信可能对上几条规则：加起来可以 > total。 */
  byRule: (FilterRule & { count: number })[];
  /** 最新的几封（后端给 20 封）。 */
  samples: FilterPreviewEmail[];
}

export interface FilterSaveResult {
  rules: FilterRule[];
  /** 确认那一刻真删了几封。 */
  deleted: number;
  /** 预检那批里已经不在 / 不再符合、没删的封数。 */
  skipped: number;
}

// ── 校验（同后端 inbound_ignore.clean_rules；前端先拦时用同样原文）──
export const MIN_TEXT = 5;
export const MIN_TEXT_ANY_SENDER = 10;
export const MAX_TEXT = 300;
export const MAX_RULES = 2000;

/** 同后端 _EMAIL_OK：完整地址。 */
export const isFullAddress = (v: string) =>
  /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$/.test(v);

/** 同后端 norm()：小写、连续空白算一个空格、去头尾。用来查重。 */
export const normText = (s: string) =>
  s.split(/\s+/).filter(Boolean).join(" ").toLowerCase();

/** 显示 / 发给后端用：只合并空白、去头尾（大小写照 staff 打的，后端会再规整）。 */
export const tidyText = (s: string) => s.split(/\s+/).filter(Boolean).join(" ");

export const ruleKey = (r: FilterRule) =>
  `${r.sender.trim().toLowerCase()}\u0000${normText(r.text)}`;

/** 一句话的长度校验，原文同后端 400；没问题回 ""。 */
export function textProblem(sender: string, text: string): string {
  const t = normText(text);
  if (!t) return "";
  if (t.length > MAX_TEXT)
    return `Filter rules: a text can be at most ${MAX_TEXT} characters.`;
  if (t.length < MIN_TEXT)
    return `Filter rules: the text "${t}" is too short (at least ${MIN_TEXT} characters).`;
  if (!sender && t.length < MIN_TEXT_ANY_SENDER)
    return `Filter rules: the text "${t}" is too short for a rule with no sender (at least ${MIN_TEXT_ANY_SENDER} characters; it would apply to every sender).`;
  return "";
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;

function readRules(v: unknown): FilterRule[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({ sender: str(r.sender), text: str(r.text) }))
    .filter((r) => r.sender || r.text);
}

const body = (rules: FilterRule[]) =>
  rules.map((r) => ({
    sender: r.sender.trim().toLowerCase(),
    text: tidyText(r.text),
  }));

export async function fetchFilterRules(
  signal?: AbortSignal,
): Promise<FilterRule[]> {
  const res = await apiFetch<{ rules?: unknown }>(
    "/booking-notes/multi/filter-rules",
    { cache: "no-store", signal },
  );
  return readRules(res?.rules);
}

/** 只读：整份规则（页面上的）在已经进来的信里符合几封。400 时 detail 一句英文。 */
export async function previewFilterRules(
  rules: FilterRule[],
): Promise<FilterPreview> {
  const res = await apiFetch<Record<string, unknown>>(
    "/booking-notes/multi/filter-rules/preview",
    { method: "POST", body: { rules: body(rules) } },
  );
  const byRule = Array.isArray(res?.by_rule) ? res.by_rule : [];
  const samples = Array.isArray(res?.samples) ? res.samples : [];
  return {
    total: num(res?.total),
    noteIds: Array.isArray(res?.note_ids)
      ? res.note_ids.filter((x): x is number => typeof x === "number")
      : [],
    byRule: byRule
      .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
      .map((r) => ({
        sender: str(r.sender),
        text: str(r.text),
        count: num(r.count),
      })),
    samples: samples
      .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
      .map((r) => ({
        noteId: typeof r.note_id === "number" ? r.note_id : null,
        receivedAt: str(r.received_at) || null,
        from: str(r.from),
        subject: str(r.subject),
        orderNumber: str(r.order_number) || null,
      })),
  };
}

/**
 * 整份存；deleteNoteIds = 预检的 note_ids（staff 确认要删的）。存规则和删信同一个事务。
 * 没有要删的就不带 delete_note_ids。400 时 detail 一句英文。
 */
export async function saveFilterRules(
  rules: FilterRule[],
  deleteNoteIds: number[],
): Promise<FilterSaveResult> {
  const res = await apiFetch<Record<string, unknown>>(
    "/booking-notes/multi/filter-rules",
    {
      method: "PUT",
      body: {
        rules: body(rules),
        ...(deleteNoteIds.length ? { delete_note_ids: deleteNoteIds } : {}),
      },
    },
  );
  return {
    rules: readRules(res?.rules),
    deleted: num(res?.deleted),
    skipped: num(res?.skipped),
  };
}

/** 规则改动 + 删信记录，连 12-11 起旧名单的记录。 */
export function fetchFilterRulesActionLog(
  before: string | null,
  signal?: AbortSignal,
): Promise<ActionLogPage> {
  return fetchActionLog(
    "/booking-notes/multi/filter-rules/action-log",
    before,
    signal,
  );
}
