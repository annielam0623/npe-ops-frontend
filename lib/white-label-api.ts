import { apiFetch } from "@/lib/api-client";
import type {
  RezdyAgent,
  WhiteLabelOperatorInput,
  WhiteLabelPartner,
} from "@/types/white-label";

/**
 * Content Studio › White Label（Annie 2026-12-20「White Label 全部同意推荐，动手」，
 * preview https://claude.ai/artifact/EJmpehWK7Z8ezSb5vXtJgH ）。
 *
 * 接口 = 后端正式形状（后端子窗口-72 2026-12-21，app/routers/white_label.py + app/services/white_label.py，migrate_v211），
 * 权限 settings.content。读列表 404 = 后端还没上线（release 没跑）：页面照样画出来，Save 不能点（white-label-panel.tsx）。
 *
 *   GET  /api/white-label/operators                       → { items: WhiteLabelPartner[] }（NPE 第一个，is_default=true）
 *   GET  /api/white-label/operators/{id}                  → { item }（页面没用）
 *   POST /api/white-label/operators                       body WhiteLabelOperatorInput → { item }
 *   PUT  /api/white-label/operators/{id}                  同 body → { item }；没带的键不改；可选 active（页面不出开关、不发）
 *   PUT  /api/white-label/operators/{id}/live             body { live: bool } → { item }（Annie 12-22 每家一个上线开关，后端 a521fbd6）：
 *                                                         只有 Super Admin（403 "Superadmin access required"）；400 "Live must be true or false."；
 *                                                         NPE 400 "National Park Express has no switch: it is always live."；404 不存在。最多 30 秒生效。
 *   GET  /api/white-label/rezdy-agents                    → { items: RezdyAgent[] }（operator_name = 那家 label，没 label 用名字）
 *   POST /api/white-label/operators/{id}/agents           body { reseller_id } → { item }；挂在别家 409
 *                                                         "This agent is already ticked for <label>. Untick it there first."
 *   DELETE /api/white-label/operators/{id}/agents/{rid}   → { item }
 *   POST /api/white-label/operators/{id}/logo             multipart file（PNG/JPG ≤ 1 MB，后端按文件头查）→ { item }
 *   DELETE /api/white-label/operators/{id}/logo           → { item }（回到用 NPE logo）
 *   GET  /api/white-label/action-log?before=&limit=       → 统一 action_log_response（Content Studio 底部 Action Log）
 *   GET  /brand/{id}/logo                                 公开的 logo 图（邮件里用）
 *   错误一律 { detail: 英文一句 }，页面原样红字。
 *
 * 「Use NPE」= 那一格的值发 null（后端 2f 2026-12-20 确认，没有单独的 use_npe 字段）；合作方没有自己的 logo = 用 NPE 的。
 * 「Partner label」= label（只在本页用，切换按钮上的字）。
 * 打勾 agent、换 logo 在后端是各自马上生效的接口，但页面规矩是先选后存：都暂存在页面上，按 Save 才
 * 依次 PUT → agent POST / DELETE → logo 上传；哪一步失败逐条红字（components/content-studio/white-label-panel.tsx）。
 */
const API = "/api/white-label";

export const WHITE_LABEL_ACTION_LOG = `${API}/action-log`;

/** Logo：只收 PNG / JPG，最大 1 MB（W4）。 */
export const LOGO_MAX_BYTES = 1024 * 1024;
export const LOGO_TYPES = ["image/png", "image/jpeg"];

/** 不对就返回英文一句话（红字），对就 null。 */
export function logoProblem(file: File): string | null {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  if (!LOGO_TYPES.includes(file.type) || !["png", "jpg", "jpeg"].includes(ext))
    return "The logo must be a PNG or JPG file.";
  if (file.size > LOGO_MAX_BYTES) return "The logo must be 1 MB or smaller.";
  return null;
}

/**
 * 文字格的上限和页面上的名字：照后端 app/services/white_label.py 的 FIELDS（列宽 / 名字），存之前前端先拦，
 * 红字和后端原话一字不差（所以 Reply-To 两格用后端的名字「Reply-To」「Tickets Reply-To」）。
 */
export const WHITE_LABEL_LIMITS: Record<
  keyof WhiteLabelOperatorInput,
  { max: number; name: string; email?: boolean; url?: boolean }
> = {
  label: { max: 120, name: "Partner label" },
  operator_name: { max: 120, name: "Operator name" },
  cs_phone: { max: 40, name: "Customer service phone" },
  cs_email: { max: 200, name: "Customer service email", email: true },
  website: { max: 200, name: "Website", url: true },
  sms_brand: { max: 60, name: "SMS opening brand" },
  email_sender_name: { max: 120, name: "Email sender name" },
  reply_to: { max: 200, name: "Reply-To", email: true },
  reply_to_tickets: { max: 200, name: "Tickets Reply-To", email: true },
};
const BAD_CHARS = /[<>"\r\n\t]/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** 网址要以小写 www. / http:// / https:// 开头：邮件页脚只把这样的字变成链接，分大小写（后端 tour_confirmation._URL_RE、white_label._WEBSITE_RE）。 */
const URL_START = /^(www\.|https?:\/\/)\S+$/;

/**
 * 一格要存的值（已 trim）有没有问题：后端 _clean_text 的三条（太长 / < > " 换行 / 邮箱格式），原话照抄；没问题 null。
 * 空不在这里管（空的另外按「fill in …」提示）。
 */
export function whiteLabelTextProblem(
  key: keyof WhiteLabelOperatorInput,
  value: string,
): string | null {
  const { max, name, email, url } = WHITE_LABEL_LIMITS[key];
  if (Array.from(value).length > max)
    return `${name} is too long (at most ${max} characters).`;
  if (url && (BAD_CHARS.test(value) || /\s/.test(value)))
    return `${name} can't contain spaces, < > " or line breaks.`;
  if (BAD_CHARS.test(value))
    return `${name} can't contain < > " or line breaks.`;
  if (url && value && !URL_START.test(value))
    return `${name} must start with www. or https:// (for example www.glvegas.com).`;
  if (email && value && !EMAIL_RE.test(value))
    return `${name}: this email address does not look right.`;
  return null;
}

/** 页面上显示的 logo 地址：后端给了 logo_url 用它，只给 has_logo 就用公开地址；没有 = null（显示名字文字）。 */
export function logoSrc(p: WhiteLabelPartner): string | null {
  if (p.logo_url) return p.logo_url;
  if (p.has_logo && p.id != null) return `/brand/${p.id}/logo`;
  return null;
}

export async function fetchWhiteLabelPartners(
  signal?: AbortSignal,
): Promise<WhiteLabelPartner[]> {
  const res = await apiFetch<{ items?: WhiteLabelPartner[] }>(
    `${API}/operators`,
    { cache: "no-store", signal },
  );
  return res.items ?? [];
}

export async function fetchRezdyAgents(
  signal?: AbortSignal,
): Promise<RezdyAgent[]> {
  const res = await apiFetch<{ items?: RezdyAgent[] }>(`${API}/rezdy-agents`, {
    cache: "no-store",
    signal,
  });
  return res.items ?? [];
}

export async function createWhiteLabelPartner(
  body: WhiteLabelOperatorInput,
): Promise<WhiteLabelPartner> {
  const res = await apiFetch<{ item: WhiteLabelPartner }>(`${API}/operators`, {
    method: "POST",
    body,
  });
  return res.item;
}

export async function updateWhiteLabelPartner(
  id: number,
  body: WhiteLabelOperatorInput,
): Promise<WhiteLabelPartner> {
  const res = await apiFetch<{ item: WhiteLabelPartner }>(
    `${API}/operators/${id}`,
    { method: "PUT", body },
  );
  return res.item;
}

/** 合作方的上线开关（只有 Super Admin）。回来的 item.live 是新值。 */
export async function setWhiteLabelLive(
  id: number,
  live: boolean,
): Promise<WhiteLabelPartner> {
  const res = await apiFetch<{ item: WhiteLabelPartner }>(
    `${API}/operators/${id}/live`,
    { method: "PUT", body: { live } },
  );
  return res.item;
}

export async function attachRezdyAgent(
  id: number,
  resellerId: string,
): Promise<WhiteLabelPartner> {
  const res = await apiFetch<{ item: WhiteLabelPartner }>(
    `${API}/operators/${id}/agents`,
    { method: "POST", body: { reseller_id: resellerId } },
  );
  return res.item;
}

export async function detachRezdyAgent(
  id: number,
  resellerId: string,
): Promise<WhiteLabelPartner> {
  const res = await apiFetch<{ item: WhiteLabelPartner }>(
    `${API}/operators/${id}/agents/${encodeURIComponent(resellerId)}`,
    { method: "DELETE" },
  );
  return res.item;
}

export async function uploadWhiteLabelLogo(
  id: number,
  file: File,
): Promise<WhiteLabelPartner> {
  const form = new FormData();
  form.append("file", file);
  const res = await apiFetch<{ item: WhiteLabelPartner }>(
    `${API}/operators/${id}/logo`,
    { method: "POST", body: form },
  );
  return res.item;
}

/** 合作方的 Logo 改回「Use NPE」并存：删掉自己的 logo（回到 NPE logo）。 */
export async function deleteWhiteLabelLogo(
  id: number,
): Promise<WhiteLabelPartner> {
  const res = await apiFetch<{ item: WhiteLabelPartner }>(
    `${API}/operators/${id}/logo`,
    { method: "DELETE" },
  );
  return res.item;
}

/**
 * 后端还没上线（读列表 404）时页面照样画出来给 Annie 看（2026-12-20 主窗口转达）：NPE 用这些示例值，Save 不能点。
 * 值照 preview / 模拟数据，不是线上真实设置。
 */
export const NPE_PLACEHOLDER: WhiteLabelPartner = {
  id: 0,
  is_default: true,
  label: null,
  operator_name: "National Park Express",
  cs_phone: "702-948-4190",
  cs_email: "reservations@nationalparkexpress.com",
  website: "www.nationalparkexpress.com",
  sms_brand: "NPE",
  email_sender_name: "National Park Express",
  reply_to: "reservations@nationalparkexpress.com",
  reply_to_tickets: "antelope@nationalparkexpress.com",
  logo_url: null,
  has_logo: false,
  updated_by: null,
  updated_at: null,
};
