import { apiFetch } from "@/lib/api-client";
import { isStatus } from "@/lib/api-errors";
import { RESERVATION_SECTION } from "@/lib/schedule-sections-api";

/*
 * G429 公司假日 + 调休（只对 Admin - Office staff 组；Annie 2026-12-09「G429动手」，preview v1
 * https://claude.ai/artifact/BTS211dprZF66QcbFtfTHa ）。
 * 契约：后端 task/holiday-comp docs/interfaces/holiday-comp-2026-12-09.md（窗口 fb）。接口的形状、字段名只在这一个文件里认，
 * 契约改了只改这里。老后端（回包没有 holidays / comp_balance、设置接口 404）⇒ 页面照旧画、功能关着。
 */

/** 页面上显示的一个假日（weeks / range / my-weeks 顶层的 holidays）。date 是挪过之后的那天。 */
export interface HolidayDay {
  date: string;
  name: string;
  /** 原本的日子（周六 / 周日挪过时跟 date 不同）。 */
  actual_date?: string | null;
}

/** 设置里的一条假日规则（契约第 1 节）。weekday 0 = 周日 … 6 = 周六；n -1 = 最后一个。 */
export type HolidayRule =
  | { id: string; name: string; kind: "fixed"; month: number; day: number }
  | { id: string; name: string; kind: "nth_weekday"; month: number; weekday: number; n: number }
  | { id: string; name: string; kind: "after"; of: string; days: number }
  | { id: string; name: string; kind: "date"; date: string };

export interface HolidaySettings {
  version?: number;
  /** 哪几组用；空 = 关着（没存过时就是空）。 */
  sections: string[];
  /** 第 12 题 A：周六挪周五、周日挪周一。页面上不给改（已定），原样带回。 */
  observed: boolean;
  /** 调休用哪个 Leave type；null = 后端自动认 key / 名字以 holid 开头的那个。 */
  comp_leave_kind: string | null;
  /** 从哪天起的假日算调休；null = 第一次打开某组时后端记成那天。 */
  count_from: string | null;
  holidays: HolidayRule[];
  updated_at?: string | null;
  updated_by?: number | null;
  /** GET 才有：现在实际认的那个类别（没有 Holiday 类别时 null）。 */
  effective_comp_leave_kind?: string | null;
}

/** 契约第 3 节。eligible=false（Res team）⇒ 页面不显示。available 可以是负数（预支过、假日又没上班被扣回）。 */
export interface CompBalance {
  eligible: boolean;
  comp_leave_kind: string | null;
  earned: number;
  used: number;
  pending: number;
  available: number;
  earned_items: { date: string; name: string; reason: "worked" | "day off" | "upcoming" | string }[];
}

const SETTINGS = "/api/settings/schedule/holidays";

/** 能看排班的人都能读。老后端没有 ⇒ null（功能关着）。 */
export async function fetchHolidaySettings(signal?: AbortSignal): Promise<HolidaySettings | null> {
  try {
    const res = await apiFetch<Partial<HolidaySettings>>(SETTINGS, { cache: "no-store", signal });
    if (!res || !Array.isArray(res.holidays)) return null;
    return normalize(res);
  } catch (error) {
    if (signal?.aborted) throw error;
    if (isStatus(error, 404) || isStatus(error, 405) || isStatus(error, 501)) return null;
    throw error;
  }
}

/** 整份替换（只有 Settings: Schedule = Super Admin）。400 是后端人话。 */
export async function saveHolidaySettings(doc: HolidaySettings): Promise<HolidaySettings> {
  const body = {
    version: doc.version ?? 1,
    sections: doc.sections,
    observed: doc.observed,
    comp_leave_kind: doc.comp_leave_kind,
    count_from: doc.count_from,
    holidays: doc.holidays,
  };
  return normalize(await apiFetch<Partial<HolidaySettings>>(SETTINGS, { method: "PUT", body }));
}

/** 排班主管看某人的额度（schedule.edit）。读不到 ⇒ null（页面不显示余额，后端存的时候照样会拦）。 */
export async function fetchCompBalance(employeeId: number, signal?: AbortSignal): Promise<CompBalance | null> {
  try {
    return compBalanceOf(
      await apiFetch<unknown>(`/api/schedule/holiday-comp/${employeeId}`, { cache: "no-store", signal }),
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

/** 回包里的 comp_balance（可能没有 = 老后端）。 */
export function compBalanceOf(raw: unknown): CompBalance | null {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Partial<CompBalance>;
  if (typeof b.eligible !== "boolean") return null;
  return {
    eligible: b.eligible,
    comp_leave_kind: b.comp_leave_kind ?? null,
    earned: b.earned ?? 0,
    used: b.used ?? 0,
    pending: b.pending ?? 0,
    available: b.available ?? 0,
    earned_items: Array.isArray(b.earned_items) ? b.earned_items : [],
  };
}

function normalize(res: Partial<HolidaySettings>): HolidaySettings {
  return {
    version: res.version ?? 1,
    sections: Array.isArray(res.sections) ? res.sections : [],
    observed: res.observed !== false,
    comp_leave_kind: res.comp_leave_kind ?? null,
    count_from: res.count_from ?? null,
    holidays: Array.isArray(res.holidays) ? res.holidays : [],
    updated_at: res.updated_at ?? null,
    updated_by: res.updated_by ?? null,
    effective_comp_leave_kind: res.effective_comp_leave_kind ?? null,
  };
}

/* ───────── 页面上的判断（只在这里认） ───────── */

/** 这一组能不能出现假日 / 调休：Reservation Team 一律不（第 1、11 题 A）。 */
export function sectionCanUseHolidays(section: string | null | undefined): boolean {
  return (section ?? RESERVATION_SECTION) !== RESERVATION_SECTION;
}

/** 这一组正在用公司假日（设置里勾了）⇒ 调休类别是哪个；没用 ⇒ null。 */
export function compKindForSection(
  settings: HolidaySettings | null,
  section: string | null | undefined,
): string | null {
  if (!settings || !sectionCanUseHolidays(section)) return null;
  if (!settings.sections.includes(section as string)) return null;
  return settings.comp_leave_kind ?? settings.effective_comp_leave_kind ?? null;
}

/** 日期 → 假日（周视图日期栏用）。 */
export function holidayByDate(holidays: HolidayDay[] | null | undefined): Map<string, HolidayDay> {
  return new Map((holidays ?? []).map((h) => [h.date, h]));
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** 日期栏那一行字：「Christmas」，挪过的写「Christmas (Dec 25)」。 */
export function holidayLabel(h: HolidayDay): string {
  if (!h.actual_date || h.actual_date === h.date) return h.name;
  const [, m, d] = h.actual_date.split("-").map(Number);
  return `${h.name} (${MON[m - 1]} ${d})`;
}

/* ───────── 设置块里按年份算日子（暂存的改动也要马上看到，所以前端照契约规则算一遍） ───────── */

function ymd(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
function utc(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function addDays(s: string, n: number): string {
  const d = utc(s);
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}
function nthWeekday(y: number, month: number, weekday: number, n: number): string | null {
  if (n === -1) {
    const last = new Date(Date.UTC(y, month, 0));
    const back = (last.getUTCDay() - weekday + 7) % 7;
    return ymd(y, month, last.getUTCDate() - back);
  }
  const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay();
  const day = 1 + ((weekday - first + 7) % 7) + 7 * (n - 1);
  const days = new Date(Date.UTC(y, month, 0)).getUTCDate();
  return day <= days ? ymd(y, month, day) : null;
}

/** 一条规则在某一年的原本日子（没有 ⇒ null，例如 date 类不在这一年）。 */
export function ruleDate(rule: HolidayRule, year: number, all: HolidayRule[], depth = 0): string | null {
  switch (rule.kind) {
    case "fixed":
      return ymd(year, rule.month, rule.day);
    case "nth_weekday":
      return nthWeekday(year, rule.month, rule.weekday, rule.n);
    case "after": {
      const of = all.find((r) => r.id === rule.of);
      if (!of || depth > 5) return null;
      const base = ruleDate(of, year, all, depth + 1);
      return base ? addDays(base, rule.days) : null;
    }
    case "date":
      return rule.date.startsWith(`${year}-`) ? rule.date : null;
  }
}

/** 第 12 题 A：周六挪前一个周五、周日挪后一个周一（只挪每年都有的，临时加的那天不挪）。 */
export function observedDate(rule: HolidayRule, actual: string, observed: boolean): string {
  if (!observed || rule.kind === "date") return actual;
  const dow = utc(actual).getUTCDay();
  return dow === 6 ? addDays(actual, -1) : dow === 0 ? addDays(actual, 1) : actual;
}

export function shortDay(s: string): string {
  const d = utc(s);
  return `${DOW[d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** 规则那一栏的字。 */
export function ruleText(rule: HolidayRule, all: HolidayRule[]): string {
  const ord = ["", "First", "Second", "Third", "Fourth", "Fifth"];
  switch (rule.kind) {
    case "fixed":
      return `${MON[rule.month - 1]} ${rule.day}`;
    case "nth_weekday":
      return `${rule.n === -1 ? "Last" : ord[rule.n]} ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][rule.weekday]} in ${MON[rule.month - 1]}`;
    case "after": {
      const of = all.find((r) => r.id === rule.of);
      return `${rule.days === 1 ? "Day" : `${rule.days} days`} after ${of?.name ?? "another holiday"}`;
    }
    case "date":
      return "One day only";
  }
}

/** 余额那一行用的「N comp day(s)」。 */
export function compDays(n: number): string {
  return `${n} comp day${Math.abs(n) === 1 ? "" : "s"}`;
}

/** 员工申请调休要提前几天（契约第 4 节，第 7 题）。主管录假不受这个限制。 */
export const COMP_ADVANCE_DAYS = 7;
