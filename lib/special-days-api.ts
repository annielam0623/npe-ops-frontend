import { apiFetch } from "@/lib/api-client";
import { isStatus } from "@/lib/api-errors";

/**
 * G430 Special days（Annie 2026-12-10「430动手」，preview v2 https://claude.ai/artifact/XpB7F4oy24PP4mDJCSwFWz ）。
 * 后端合同：npe-confirmation-service task/g430-special-days @ c2be2c3d，docs/interfaces/special-days-draft-2026-12-09.md 第 4 节。
 * 编辑接口全部 settings.content；400 / 404 的 detail 是英文一句话，原样红字显示。
 */

/** 内置类别（只能改名、不能停用；只能用在 tour，要勾那天供应的餐）。 */
export const LUNCH_CATEGORY = "lunch_options_change";

/** 一次范围最多多少天（后端校验同数）。 */
export const MAX_RANGE_DAYS = 62;
export const TITLE_MAX = 200;
export const BODY_MAX = 2000;

export type ProductGroup = "tour" | "ticket";

export interface SpecialDayCategory {
  key: string;
  label: string;
  is_builtin: boolean;
  is_active: boolean;
  sort_order: number;
}

export interface SpecialDayProduct {
  product_code: string;
  name: string;
}

/**
 * Bus Manifest 车组（团 › tour 节）。Special days 的 Tour 按车组选（Annie 2026-12-23「不要按照产品来，把这些都归到bus里，
 * 然后按照bus manifest来选」→「可以，动手」；preview https://claude.ai/artifact/97DJcyL9WyMy6gmpQP215v v2）。
 * 后端合同（b9 定稿）：GET /api/settings/special-days/bus-groups?category=<key>，按 label 字母序；
 * lunch_options_change 只回 has_lunch_choice 的。key 例 "3:lower"，整组 "4:"。
 */
export interface SpecialDayBusGroup {
  key: string;
  manifest_id: number;
  section: string;
  label: string;
  tour_type?: string | null;
  has_lunch_choice: boolean;
  /** 这个车组现在的产品：旧的按产品存的行，Edit 时用它预勾所在车组。 */
  products: SpecialDayProduct[];
}

export interface SpecialDayBusGroupRef {
  key: string;
  label: string;
}

export interface SpecialDay {
  id: number;
  day: string;
  category_key: string;
  category_label: string;
  product_group: ProductGroup;
  title: string;
  body: string;
  product_codes: string[];
  products: SpecialDayProduct[];
  /** 按车组存的（Tour）。旧的按产品存的行是 [] 或没有这个字段，product_codes 照样生效。 */
  bus_groups?: SpecialDayBusGroupRef[];
  /** 只读：车组现在的产品 + 按产品存的产品码（后端算好）。 */
  covers_product_codes?: string[];
  /** 只有 lunch_options_change 有，其它 null。 */
  allowed_lunch: string[] | null;
  is_active: boolean;
  /** 只有 Content Studio 列表（/api/settings/special-days）带；Main manifest / 员工只读接口不带（a4 6f5fbc34），那边不读。 */
  updated_by?: string | null;
  updated_at?: string | null;
}

export interface LunchKind {
  key: string;
  label: string;
}

export interface SpecialDayConflict {
  day: string;
  order_number: string;
  guest_name: string;
  product_code: string;
  product_codes?: string[];
  picked: { turkey?: number; veggie?: number; beef?: number };
  offered?: string[];
  not_offered: string[];
  special_day_ids?: number[];
}

/** Main manifest 行上的标记（只 Bus 标签；partner 一律 null）。 */
export interface SpecialDayRowConflict {
  not_offered: string[];
  special_day_ids?: number[];
  special_day_id?: number;
}

/** 写进去的字段（POST 加 days 或 date_from / date_to；PUT 任选）。 */
export interface SpecialDayFields {
  category_key: string;
  product_group: ProductGroup;
  product_codes: string[];
  /** Tour 按车组存；不带 = PUT 时沿用原值。 */
  bus_groups?: string[];
  title: string;
  body: string;
  allowed_lunch: string[] | null;
}

const API = "/api/settings/special-days";
const CAT_API = "/api/settings/special-day-categories";

export async function fetchSpecialDays(
  opts: { from?: string; includeInactive?: boolean },
  signal?: AbortSignal,
): Promise<{ items: SpecialDay[]; lunch_kinds: LunchKind[] }> {
  const res = await apiFetch<{
    items?: SpecialDay[];
    lunch_kinds?: LunchKind[];
  }>(API, {
    cache: "no-store",
    signal,
    query: {
      from: opts.from,
      include_inactive: opts.includeInactive ? "true" : undefined,
    },
  });
  return { items: res.items ?? [], lunch_kinds: res.lunch_kinds ?? [] };
}

export async function fetchSpecialDayProducts(
  group: ProductGroup,
  signal?: AbortSignal,
): Promise<SpecialDayProduct[]> {
  const res = await apiFetch<{ items?: SpecialDayProduct[] }>(
    `${API}/products`,
    {
      cache: "no-store",
      signal,
      query: { group },
    },
  );
  return res.items ?? [];
}

/** 车组清单。后端还没有这个接口（404）⇒ null，页面退回按产品勾。 */
export async function fetchSpecialDayBusGroups(
  category: string,
  signal?: AbortSignal,
): Promise<SpecialDayBusGroup[] | null> {
  try {
    const res = await apiFetch<{ items?: SpecialDayBusGroup[] }>(
      `${API}/bus-groups`,
      { cache: "no-store", signal, query: { category } },
    );
    return res.items ?? [];
  } catch (e) {
    if (isStatus(e, 404)) return null;
    throw e;
  }
}

/** 车组的团名：label 里「 › 」前面那段（后端不单给团名）。 */
export function busGroupTour(label: string): string {
  const i = label.indexOf(" › ");
  return i < 0 ? label : label.slice(0, i);
}

export async function createSpecialDays(
  dates: { days: string[] } | { date_from: string; date_to: string },
  fields: SpecialDayFields,
): Promise<{ items: SpecialDay[]; conflicts: SpecialDayConflict[] }> {
  const res = await apiFetch<{
    items?: SpecialDay[];
    conflicts?: SpecialDayConflict[];
  }>(API, {
    method: "POST",
    body: { ...dates, ...fields },
  });
  return { items: res.items ?? [], conflicts: res.conflicts ?? [] };
}

export async function updateSpecialDay(
  id: number,
  patch: Partial<SpecialDayFields> & { day?: string; is_active?: boolean },
): Promise<{ item: SpecialDay; conflicts: SpecialDayConflict[] }> {
  const res = await apiFetch<{
    item: SpecialDay;
    conflicts?: SpecialDayConflict[];
  }>(`${API}/${id}`, {
    method: "PUT",
    body: patch,
  });
  return { item: res.item, conflicts: res.conflicts ?? [] };
}

export async function fetchSpecialDayCategories(
  signal?: AbortSignal,
): Promise<SpecialDayCategory[]> {
  const res = await apiFetch<{ items?: SpecialDayCategory[] }>(CAT_API, {
    cache: "no-store",
    signal,
  });
  return res.items ?? [];
}

export async function createSpecialDayCategory(
  label: string,
): Promise<SpecialDayCategory> {
  return apiFetch<SpecialDayCategory>(CAT_API, {
    method: "POST",
    body: { label },
  });
}

export async function updateSpecialDayCategory(
  key: string,
  patch: { label?: string; is_active?: boolean },
): Promise<SpecialDayCategory> {
  return apiFetch<SpecialDayCategory>(`${CAT_API}/${encodeURIComponent(key)}`, {
    method: "PUT",
    body: patch,
  });
}

/** 含两头的天数（YYYY-MM-DD，按 UTC 算，不受时区影响）；日期不对 ⇒ 0。 */
export function rangeDayCount(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 0;
  return Math.round((b - a) / 86_400_000) + 1;
}

/** 「Thu Dec 24」（按日历日，不受时区影响）。 */
export function dayLabel(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** 「Dec 24」。 */
export function shortDayLabel(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** lunch_kinds 的 label；读不到就把 key 首字母大写。 */
export function lunchLabel(key: string, kinds: LunchKind[]): string {
  return (
    kinds.find((k) => k.key === key)?.label ??
    key.charAt(0).toUpperCase() + key.slice(1)
  );
}

/** 冲突里客人已选的写法：「2 Beef」「1 Beef 2 Turkey」。 */
export function pickedText(
  picked: SpecialDayConflict["picked"],
  kinds: LunchKind[],
): string {
  return (["beef", "turkey", "veggie"] as const)
    .filter((k) => Number(picked[k] ?? 0) > 0)
    .map((k) => `${Number(picked[k])} ${lunchLabel(k, kinds)}`)
    .join(" ");
}
