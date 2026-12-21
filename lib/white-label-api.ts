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
 * ⚠️ TODO(white-label-api)：路径是后端 AWS2-2f 暂定给的（2026-12-20），字段名明天定；字段一定下来只改这个文件和
 * types/white-label.ts。权限同 Content Studio 其他编辑（settings.content）。读列表 404 = 后端还没上线：首页不出这张卡。
 *
 *   GET  /api/white-label/operators                       → { items: WhiteLabelPartner[] }（NPE 默认一行 is_default=true）
 *   POST /api/white-label/operators                       body WhiteLabelOperatorInput → { item }
 *   PUT  /api/white-label/operators/{id}                  body WhiteLabelOperatorInput → { item }（含 active，页面不出开关、不发）
 *   GET  /api/white-label/rezdy-agents                    → { items: RezdyAgent[] }（reseller_id, agent_name, orders, operator_id, operator_name）
 *   POST /api/white-label/operators/{id}/agents           body { reseller_id }（已挂别家 ⇒ 409，detail 带那家名字）
 *   DELETE /api/white-label/operators/{id}/agents/{rid}
 *   POST /api/white-label/operators/{id}/logo             multipart file=<PNG/JPG ≤ 1 MB>
 *   DELETE /api/white-label/operators/{id}/logo
 *   GET  /brand/{id}/logo                                 公开的 logo 图（邮件里用）
 *   Action Log：后端写进现有 action_log（entity operator_profiles / operator_profile_agents）；
 *   读接口暂定 GET /api/white-label/action-log（TODO：后端给了真实路径再改 WHITE_LABEL_ACTION_LOG）。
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

export async function attachRezdyAgent(
  id: number,
  resellerId: string,
): Promise<void> {
  await apiFetch<unknown>(`${API}/operators/${id}/agents`, {
    method: "POST",
    body: { reseller_id: resellerId },
  });
}

export async function detachRezdyAgent(
  id: number,
  resellerId: string,
): Promise<void> {
  await apiFetch<unknown>(
    `${API}/operators/${id}/agents/${encodeURIComponent(resellerId)}`,
    { method: "DELETE" },
  );
}

export async function uploadWhiteLabelLogo(
  id: number,
  file: File,
): Promise<void> {
  const form = new FormData();
  form.append("file", file);
  await apiFetch<unknown>(`${API}/operators/${id}/logo`, {
    method: "POST",
    body: form,
  });
}

/** 合作方的 Logo 改回「Use NPE」并存：删掉自己的 logo。 */
export async function deleteWhiteLabelLogo(id: number): Promise<void> {
  await apiFetch<unknown>(`${API}/operators/${id}/logo`, { method: "DELETE" });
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
  sms_brand: "NPE",
  email_sender_name: "National Park Express",
  reply_to: "reservations@nationalparkexpress.com",
  reply_to_tickets: "antelope@nationalparkexpress.com",
  logo_url: null,
  has_logo: false,
  updated_by: null,
  updated_at: null,
};
