import { apiFetch } from "@/lib/api-client";
import type {
  LunchExpected,
  LunchFinal,
  LunchMeal,
  LunchReceiptTotal,
  LunchStaffMeal,
  LunchStaffPerson,
  LunchStaffRole,
  LunchStaffTotals,
  LunchTotals,
  ReportPerson,
  ReportStatus,
} from "@/types";

/**
 * G477 DOR Lunch 总表 + 员工餐（Annie 2026-12-24 preview v1.3 https://claude.ai/artifact/LBDQUQ7QB9o3qMs8S3qMBM；
 * Q1 A / Q2 A / Q3 C / Q4 A，12-25「preview可以，明天再动手吧」）。
 *
 * 接口（后端 main，后端子窗口-84；docs/interfaces/G477_v12_lunch_api.md + G477_v13_lunch_staff_api.md）：
 * - GET  /api/operation-reports/lunch-range：按 Tour date × 团分页（今天在最前，再新日期在上），每台带餐车一项；
 *   counts = Q3 C 的未处理数（只按日期范围）。
 * - POST /api/operation-reports/lunch-day/confirm {date, manifest_id, bus_key, staff}：staff Confirm（report.edit；partner 403）。
 * - POST /api/operation-reports/lunch-day/open {date, manifest_id, bus_key}：还没有报告行的车（只有今天的）先建行，再传小票。
 *
 * 数据从哪来、到哪去：Order List → Main manifest → Dispatch 排车 → Bus Manifest（后端实时读那台车的午餐单 = Guests，
 * 车块的导游 / 司机 = 默认员工）。G477 v1.4（后端 9d594e93）两块单独：
 * - Staff count（staff_block）：staff 在 DOR 详情选口味、加 / 减人、按 Confirm ⇒ 存 Bus Manifest 那一刻的客人份数 + 员工餐；今天、明天、以前的车都能确认。
 * - Guide count（guide_block）：导游（或司兼导）在导游页按 Confirm lunch ⇒ 只存上车后的客人份数，不碰 staff 那一块。
 * 小票核对 = 导游的客人份数（导游没确认 ⇒ Bus Manifest 现在的）+ staff 那一块的员工餐；两块不同不标红。不去 Rezdy。
 * - GET /api/operation-reports/lunch-day?date=明天：明天的车（lunch-range 只到今天）；can_confirm 到明天，can_upload 只到今天。
 */

/** 后端 lunch_reports.START_DATE：DOR Lunch 从这天起（之前的日子不能确认 / 补单）。 */
export const LUNCH_START_DATE = "2026-12-17";

/** lunch-range / lunch-day 每台车（lunch_day._bus_out）。 */
export interface LunchRangeBus {
  manifest_id: number;
  bus_key: string;
  tour: string;
  bus_number: string;
  guide_name: string;
  driver_name: string;
  restaurant: string;
  /** null = 还没有报告行（只有今天的车会这样；过去的日子后端已补行）。 */
  report_id: number | null;
  status: ReportStatus | null;
  on_bus_manifest: boolean;
  /** Bus Manifest 现在的午餐合计（No show 不算）；车已不在 Bus Manifest ⇒ null。 */
  bus_manifest: LunchTotals | null;
  /** = guide_block（旧名）。 */
  final: LunchFinal | null;
  /** G477 v1.4：staff 统计（团出发前，带员工餐 staff；旧的 Submit 存的 role / staff 为 null）。 */
  staff_block?: LunchFinal | null;
  /** G477 v1.4：导游统计（上车后，只有客人份数）。 */
  guide_block?: LunchFinal | null;
  no_show_changed: boolean;
  receipt: LunchReceiptTotal | null;
  receipts: number;
  staff_default: LunchStaffPerson[];
  driver_is_guide: boolean;
  staff_final: LunchStaffMeal[] | null;
  staff_totals: LunchStaffTotals;
  /**
   * 小票该有的数（Should be on receipt，后端 ae352201 lunch_reports.receipt_expected；没小票也给）：
   * 客人份数（导游那一块，没确认 ⇒ Bus Manifest 现在的）+ 员工餐；算不出来（没有客人份数）⇒ null。前端不再自己算。
   */
  expected?: LunchExpected | null;
  /** 没点口味的员工几人（同 staff_totals.unpicked，只进 expected.total）；expected = null 时也是 null。 */
  unpicked?: number | null;
  crew_changed: boolean;
  follow_up: ReportPerson | null;
  differences: boolean;
}

export interface LunchRangeGroup {
  date: string;
  manifest_id: number;
  tour: string;
  buses: LunchRangeBus[];
}

export interface LunchRangeCounts {
  unresolved: number;
  tours: { manifest_id: number; tour: string; unresolved: number }[];
}

export interface LunchRange {
  from: string;
  to: string;
  start_date: string;
  limit: number;
  offset: number;
  /** 组数（Tour date × 团），按筛选。 */
  total: number;
  can_confirm: boolean;
  can_upload: boolean;
  groups: LunchRangeGroup[];
  counts: LunchRangeCounts;
}

export interface LunchRangeQuery {
  from?: string;
  to?: string;
  /** open / in_progress / resolved，逗号分开；不带 = 全部。 */
  status?: string;
  tour?: number;
  follow_up_user_id?: number | "none";
  q?: string;
  limit?: number;
  offset?: number;
}

/** 后端每页最多 100 组。 */
export const LUNCH_RANGE_MAX = 100;

export function fetchLunchRange(
  query: LunchRangeQuery,
  signal?: AbortSignal,
): Promise<LunchRange> {
  return apiFetch<LunchRange>("/api/operation-reports/lunch-range", {
    cache: "no-store",
    signal,
    query: { ...query },
  });
}

export interface LunchBusRef {
  date: string;
  manifest_id: number;
  bus_key: string;
}

export interface LunchConfirmResult {
  report_id: number;
  /** G477 v1.4：存好的 staff 统计那一块（final 是它的旧名，跟 lunch-day 的 final 不是一回事，不用）。 */
  staff_block: LunchFinal;
}

/** GET lunch-day 某一天（明天的车从这里来；lunch-range 只到今天）。 */
export interface LunchDay {
  date: string;
  start_date: string;
  before_start: boolean;
  can_confirm: boolean;
  can_upload: boolean;
  buses: LunchRangeBus[];
}

export function fetchLunchDay(date: string, signal?: AbortSignal): Promise<LunchDay> {
  return apiFetch<LunchDay>("/api/operation-reports/lunch-day", {
    cache: "no-store",
    signal,
    query: { date },
  });
}

/** YYYY-MM-DD 加几天（按日历算，不碰时区）。 */
export function addDaysYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 两块的取法：后端 v1.4 之前没有 staff_block / guide_block ⇒ guide 用 final，staff 当没有。 */
export function guideBlockOf(b: { guide_block?: LunchFinal | null; final?: LunchFinal | null }): LunchFinal | null {
  return b.guide_block !== undefined ? b.guide_block : (b.final ?? null);
}
export function staffBlockOf(b: { staff_block?: LunchFinal | null }): LunchFinal | null {
  return b.staff_block ?? null;
}

/**
 * staff Confirm：存 staff 统计那一块——这台车现在的 Bus Manifest 客人份数 + staff（谁、角色、口味）。导游那一块不动。
 * 明天的车也行；后天及以后 400「You can confirm only up to tomorrow.」。
 * 400 {detail} 原话照写（例「Driver & guide: at most 9 people.」）；403 没权限。
 */
export function confirmLunchBus(
  bus: LunchBusRef,
  staff: LunchStaffMeal[],
): Promise<LunchConfirmResult> {
  return apiFetch<LunchConfirmResult>(
    "/api/operation-reports/lunch-day/confirm",
    { method: "POST", body: { ...bus, staff } },
  );
}

/** 还没有报告行的车：先建行拿 report_id（不算编辑），再传小票。 */
export function openLunchBus(
  bus: LunchBusRef,
): Promise<{ report_id: number; created: boolean }> {
  return apiFetch<{ report_id: number; created: boolean }>(
    "/api/operation-reports/lunch-day/open",
    { method: "POST", body: bus },
  );
}

// ── 显示用 ─────────────────────────────────────────────────────────────

export const MEALS: { key: LunchMeal; long: string; short: string }[] = [
  { key: "turkey", long: "Turkey", short: "T" },
  { key: "veggie", long: "Veggie", short: "V" },
  { key: "beef", long: "Roast Beef", short: "B" },
];

export const ROLE_LABEL: Record<LunchStaffRole, string> = {
  guide: "Tour guide",
  driver: "Driver",
  driver_guide: "Driver/guide",
  other: "Other",
};
/** 手机上的短写（preview 第 5 节「Sara Kim · Guide」）。 */
export const ROLE_SHORT: Record<LunchStaffRole, string> = {
  guide: "Guide",
  driver: "Driver",
  driver_guide: "Driver/guide",
  other: "Other",
};

/** 三种加起来（Total = Turkey + Veggie + Roast Beef）。 */
export function mealTotal(t: { turkey: number; veggie: number; beef: number }): number {
  return t.turkey + t.veggie + t.beef;
}

/** 列表那一行「Staff 2 (V, B)」括号里的口味字母（按 T / V / B 顺序，几份写几个）。 */
export function staffLetters(t: LunchStaffTotals): string[] {
  const out: string[] = [];
  for (const m of MEALS) for (let i = 0; i < (t[m.key] || 0); i++) out.push(m.short);
  return out;
}

/** 编辑起点：确认定下的员工；没确认 ⇒ 默认的员工、口味空。 */
export function initialStaff(
  staffFinal: LunchStaffMeal[] | null | undefined,
  staffDefault: LunchStaffPerson[] | null | undefined,
): LunchStaffMeal[] {
  if (staffFinal) return staffFinal.map((p) => ({ name: p.name, role: p.role, meal: p.meal ?? null }));
  return (staffDefault ?? []).map((p) => ({ name: p.name, role: p.role, meal: null }));
}
