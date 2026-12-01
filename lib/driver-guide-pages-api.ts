import { apiFetch } from "@/lib/api-client";

/**
 * Content Studio › Driver & Guide › Phone Pages（Annie 2026-11-26「不用分两张，就用Driver&GUide」Q1 B、Q2 B、Q3 A、Q4 A；
 * 12-01 选进今天必做 = 动手；preview v3 https://claude.ai/artifact/VNRUkpatMq8Nfx1G5Q69mV ）。
 * 每个团车团 × 每种手机页（Guide page / Driver & Guide）记下团车客人卡片上哪几样字不显示；后端出导游页、司机页时读它。
 * relay 接人、功能键、人数、relay ✓/✗、没读的客人短信不受它管；也不进打印 / Excel / Bus manifest 屏幕（那是 bus_manifest_hidden_columns）。
 *
 * ⚠️ 接口形状是前端 d9 12-01 拟的草案（经 58 转后端），后端定了以后照后端改。权限同 /api/template-settings（settings.content）。
 *   GET /api/settings/driver-guide-pages ⇒ { pages: [{key, label, items: [{key, label, locked?}]}], tours: [{id, name, hidden: {guide: [], driver_guide: []}}] }
 *   PUT /api/settings/driver-guide-pages/{manifest_id} {guide: [], driver_guide: []}（整组替换，[] = 全显示）⇒ {ok, hidden}
 *   400 的 detail 是英文原话，原样标红。
 */
const API = "/api/settings/driver-guide-pages";

export interface PhonePageItem {
  key: string;
  label: string;
  /** 一直显示、不能关（人数、relay ✓/✗、没读的客人短信）：灰行 always shown；PUT 带这种键后端回 400。 */
  locked?: boolean;
}

export interface PhonePage {
  /** guide / driver_guide（后端给的键，前端不写死能关哪几样）。 */
  key: string;
  label: string;
  items: PhonePageItem[];
}

/** 每种手机页（page key）关掉的字（item key）。 */
export type HiddenByPage = Record<string, string[]>;

export interface PhonePageTour {
  /** 团组 id（tour_manifest 的 manifest_id，同 Bus manifest 隐藏列）。 */
  id: number;
  name: string;
  hidden: HiddenByPage;
}

export interface DriverGuidePages {
  pages: PhonePage[];
  tours: PhonePageTour[];
}

export async function fetchDriverGuidePages(
  signal?: AbortSignal,
): Promise<DriverGuidePages> {
  return apiFetch<DriverGuidePages>(API, { cache: "no-store", signal });
}

/** 存一个团的全部手机页（整组替换）；返回后端存下的值。 */
export async function saveDriverGuidePages(
  tourId: number,
  hidden: HiddenByPage,
): Promise<HiddenByPage> {
  const r = await apiFetch<{ ok: true; hidden: HiddenByPage }>(
    `${API}/${tourId}`,
    { method: "PUT", body: hidden },
  );
  return r.hidden;
}
