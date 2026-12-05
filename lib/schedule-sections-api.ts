import { apiFetch } from "@/lib/api-client";
import { ApiError } from "@/types";

/*
 * G411 排班分组（Annie 2026-12-04「G411 确认，动手」，Q1 A 顶上切换、一次看一组；样稿 https://claude.ai/artifact/C7geTZhFNN3WRnE7rW4xaX）。
 * 后端方案（8f）：section key reservation_team / admin_office；现有 /api/schedule/* 和 /api/settings/schedule* 加可选 section，
 * 不传 = Reservation Team；GET /api/schedule/sections、PUT /api/schedule/sections/{key} 改名。
 * 旧后端没有 sections 接口（404 / 405 / 501）⇒ fetchScheduleSections 回 null，页面不出切换、不带 section，同今天。
 */

/** 不传 section 时后端用的组（现有数据全归它）。 */
export const RESERVATION_SECTION = "reservation_team";

/** range / weeks/{ws} 一次回所有组（只用来数切换键上的「· N waiting」）。 */
export const ALL_SECTIONS = "all";

export interface ScheduleSection {
  key: string;
  label: string;
  sort_order: number;
  is_active?: boolean;
}

/** 接口函数带 section 的 query：没给 ⇒ 不带（后端默认 Reservation）。 */
export function sectionQuery(section?: string): { section?: string } {
  return section ? { section } : {};
}

/** 网址 / 带 query 的路径后面接 ?section=（或 &section=）；没给原样回。 */
export function withSection(path: string, section?: string): string {
  if (!section) return path;
  return `${path}${path.includes("?") ? "&" : "?"}section=${encodeURIComponent(section)}`;
}

function isMissing(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 405 || error.status === 501);
}

export interface ScheduleSectionsInfo {
  /** 按 sort_order。 */
  sections: ScheduleSection[];
  /**
   * 看的人自己在哪一组（排班名单里按登录账号对上的员工；不是排班员工 = null）。
   * 前端要后端加（d9 2026-12-04）：/schedule 和四周页只看本人那组，名单和班次类型要按这组读；旧回包没有 = null。
   */
  mine: string | null;
}

/** 所有组 + 本人所在组。旧后端 ⇒ null。回包是数组或 {sections: [...], my_section} 都收（契约到了再定一种）。 */
export async function fetchScheduleSections(signal?: AbortSignal): Promise<ScheduleSectionsInfo | null> {
  try {
    const res = await apiFetch<ScheduleSection[] | { sections: ScheduleSection[]; my_section?: string | null }>(
      "/api/schedule/sections",
      { cache: "no-store", signal },
    );
    const list = Array.isArray(res) ? res : (res?.sections ?? []);
    const sections = [...list]
      .filter((s) => s.is_active !== false)
      .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));
    const mine = Array.isArray(res) ? null : (res?.my_section ?? null);
    return { sections, mine: mine && sections.some((s) => s.key === mine) ? mine : null };
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/**
 * 改组的显示名字（settings.schedule 权限；后端写 action_log）。
 * 契约 §2：回包是 {"section": {key, label, sort_order}}；平铺的也收（防后端以后改）。
 */
export async function renameScheduleSection(key: string, label: string): Promise<ScheduleSection> {
  const res = await apiFetch<ScheduleSection | { section: ScheduleSection }>(
    `/api/schedule/sections/${encodeURIComponent(key)}`,
    { method: "PUT", body: { label } },
  );
  return res && "section" in res && res.section && typeof res.section === "object" ? res.section : (res as ScheduleSection);
}

/** 员工换组被挡（409 code has_future_shifts）：detail 是样稿 ④ 的英文原句，weeks 列原组本周起还有班的周和日期。 */
export interface FutureShiftsError {
  detail: string;
  code: "has_future_shifts";
  employee?: { id: number; name: string };
  from_section?: { key: string; label: string };
  to_section?: { key: string; label: string };
  weeks: { week_start: string; dates: string[] }[];
}

/** 读员工 PUT 的 409 换组错误：{detail: {...}} 和平铺两种都收；不是这种错误 ⇒ null。 */
export function futureShiftsErrorOf(error: unknown): FutureShiftsError | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const body = error.body as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return null;
  const inner = body.detail && typeof body.detail === "object" ? (body.detail as Record<string, unknown>) : body;
  if (inner.code !== "has_future_shifts" || typeof inner.detail !== "string") return null;
  return {
    ...(inner as unknown as FutureShiftsError),
    weeks: Array.isArray(inner.weeks) ? (inner.weeks as FutureShiftsError["weeks"]) : [],
  };
}
