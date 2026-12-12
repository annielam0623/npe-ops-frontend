import {
  creditDays,
  type DayIndex,
  type DayShift,
  fullDayLeave,
  generateWeek,
  holidayWeekdays,
  type PlannedShift,
  type Rule,
  runReportFlags,
  seedFromBase,
  type WeekPlan,
} from "@/lib/schedule-engine";
import type { ScheduleEmployee, ScheduleSettings, ScheduleWeek } from "@/types";

/*
 * G398 ① admin 打开就往下排（preview v2 https://claude.ai/artifact/Hy6TuYcTL8WxEJxtr2sSzA 第 4 节，Annie 11-30「G398动手」）。
 * 本周起 4 周里，没发布、一个人都没排上的周（没建过 / 只复制了班次没人）用「上一周为底 + Rules」排：
 * 同 Auto-fill 的「Copy a base week, then fix by the rules」（auto-fill-dialog.tsx runBase），只是底稿 = 紧挨着的上一周
 * （上一周也是刚排出来的就接着用它），一周接一周往下排。已批的假当休息。纯逻辑，不连接口；存由 overview-view 做。
 */

/** 滚动的四周：本周 = Week 1。 */
export const ROLL_WEEKS = 4;
/** 往前看几周当历史（同 Auto-fill：周末轮值接着往下排、跨周休息间隔用）。 */
export const ROLL_HISTORY = 4;

export function planOf(week: ScheduleWeek, employees: { id: number }[]): WeekPlan {
  const byEmployee: Record<number, DayShift[]> = {};
  for (const e of employees) byEmployee[e.id] = new Array(7).fill(null);
  for (const s of week.slots) {
    if (s.employee_id == null || !byEmployee[s.employee_id]) continue;
    const d = dayOf(week.week_start, s.date);
    if (d < 0 || d > 6 || byEmployee[s.employee_id][d]) continue;
    byEmployee[s.employee_id][d] = { type: s.shift_type, start: s.start_time, end: s.end_time };
  }
  const plan: WeekPlan = { weekStart: week.week_start, byEmployee };
  // G433 ⑧：这一周「算一天」的日子（整天请假 ∪ 没上班的公司假日），历史周算「每 4 周至少 n 天」用。
  plan.credit = creditDays(
    plan,
    fullDayLeave(week.week_start, week.time_off ?? []),
    holidayWeekdays(week.week_start, (week.holidays ?? []).map((h) => h.date)),
  );
  return plan;
}

function dayOf(weekStart: string, date: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${weekStart}T00:00:00Z`)) / 86_400_000);
}

/** 没发布、而且一个人都没排上 ⇒ 自动排。有人的周、已发布的周一律不动。 */
export function isEmptyDraft(week: ScheduleWeek): boolean {
  return week.status !== "published" && !week.slots.some((s) => s.employee_id != null);
}

/** 同 Auto-fill：开着的规则 + 班次默认时间（后端正式来源，排在最后盖过旧的 shift_times）。 */
export function rollRules(rules: Rule[], settings: ScheduleSettings): Rule[] {
  return [
    ...rules.filter((r) => r.enabled),
    ...settings.shift_types.flatMap((t): Rule[] =>
      t.default_start_time && t.default_end_time
        ? [{ type: "shift_times", enabled: true, params: { shift_type: t.key, start: t.default_start_time, end: t.default_end_time } }]
        : [],
    ),
  ];
}

export interface RollWeek {
  weekStart: string;
  /** 1–4（本周 = 1）。 */
  position: number;
  /** 要不要排（空草稿周）。 */
  todo: boolean;
  /** 排出来要建的班。 */
  create: PlannedShift[];
  /** 存之前先删掉的班（后端照上一周复制来的、没人的班；同 Auto-fill 按基础周排时整周换掉）。 */
  deleteIds: number[];
  /** 这一周的版本（存的时候当 base_version）。 */
  version: string | null;
}

export function planRoll(input: {
  /** 本周之前的几周，旧的在前（最后一个 = 上一周）。 */
  history: ScheduleWeek[];
  /** 本周起 4 周，按顺序。 */
  targets: ScheduleWeek[];
  employees: ScheduleEmployee[];
  rules: Rule[];
  settings: ScheduleSettings;
  seed?: number;
}): RollWeek[] {
  const active = input.employees.filter((e) => e.is_active);
  const emps = active.map((e) => ({ id: e.id, name: e.name }));
  const rules = rollRules(input.rules, input.settings);
  // Working hours 按星期几（后端 weekday 0 = 周一；这边 0 = 周日）：off 的那天不排（同 Auto-fill runBase）。
  const offDays = new Set(
    (input.settings.work_hours?.days ?? []).filter((d) => d.off).map((d) => (d.weekday + 1) % 7),
  );
  const withoutOff = (plan: WeekPlan): WeekPlan =>
    offDays.size
      ? {
          ...plan,
          byEmployee: Object.fromEntries(
            Object.entries(plan.byEmployee).map(([id, days]) => [id, days.map((x, d) => (offDays.has(d) ? null : x))]),
          ),
        }
      : plan;

  const hist = input.history.map((w) => planOf(w, active));
  let previous: WeekPlan | null = hist.pop() ?? null;
  const flags = input.targets.map((w) => !isEmptyDraft(w));
  const out: RollWeek[] = [];
  input.targets.forEach((w, i) => {
    const todo = isEmptyDraft(w);
    if (!todo) {
      out.push({ weekStart: w.week_start, position: i + 1, todo, create: [], deleteIds: [], version: w.version ?? null });
      if (previous) hist.push(previous);
      previous = planOf(w, active);
      return;
    }
    // G433 ⑧：只有整天的假算请假天（按小时的那天照样能排班）。
    const leave: Record<number, DayIndex[]> = fullDayLeave(w.week_start, w.time_off ?? []);
    // 12-10 Annie「遇到假日就skip假日」：这一周的公司假日（后端 holidays[]，Reservation = []）那天谁都不排。
    const holidays = holidayWeekdays(w.week_start, (w.holidays ?? []).map((h) => h.date));
    const base = withoutOff(previous ?? { weekStart: w.week_start, byEmployee: {} });
    const { seed: locked } = seedFromBase({
      rules,
      base,
      weekStart: w.week_start,
      previous,
      employees: emps,
      existing: null,
      leave,
      holidays,
    });
    const result = generateWeek({
      weekStart: w.week_start,
      employees: emps,
      rules,
      previous,
      history: [...hist],
      fallbackTimes: { start: input.settings.work_window.start_time, end: input.settings.work_window.end_time },
      seed: (input.seed ?? 1) * 101 + i,
      ...runReportFlags(flags, i),
      locked,
      leave,
      holidays,
    });
    const plan = withoutOff(result.plan);
    out.push({
      weekStart: w.week_start,
      position: i + 1,
      todo,
      create: result.shifts.filter((s) => !offDays.has(dayOf(w.week_start, s.date))),
      deleteIds: w.copied_from ? w.slots.map((s) => s.id) : [],
      version: w.version ?? null,
    });
    if (previous) hist.push(previous);
    previous = plan;
  });
  return out;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const mdy = (ymd: string) => `${MON[Number(ymd.slice(5, 7)) - 1]} ${Number(ymd.slice(8, 10))}`;
function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** 「Dec 20 – Dec 26」 */
export const weekRange = (w: string) => `${mdy(w)} – ${mdy(addDays(w, 6))}`;
/** 那一周确认发出的周三（周日 − 4 天）。 */
export const confirmWednesday = (w: string) => addDays(w, -4);
/** 「Wednesday Dec 16」 */
export const longWed = (w: string) => `Wednesday ${mdy(confirmWednesday(w))}`;
/** 「Wed Dec 2」 */
export const shortDay = (ymd: string) => `${DOW[new Date(`${ymd}T00:00:00Z`).getUTCDay()]} ${mdy(ymd)}`;

/** 后端 ISO 时间 ⇒ 洛杉矶「Wed Dec 2, 9:00 AM」。 */
export function laStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).formatToParts(d);
  const v = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${v("weekday")} ${v("month")} ${v("day")}, ${v("hour")}:${v("minute")} ${v("dayPeriod")}`;
}

/** Week 1–4 的小标签 + 员工那边看到什么。不在滚动四周里 ⇒ null。 */
export function rollLabel(
  week: string,
  thisWeek: string,
  published: boolean,
): { position: number; tag: string; staffSee: string } | null {
  const n = Math.round(dayOf(thisWeek, week) / 7) + 1;
  if (n < 1 || n > ROLL_WEEKS) return null;
  const tag = n === 1 ? "Week 1 · This week" : n === 2 ? "Week 2 · Next week" : `Week ${n}`;
  const staffSee = published ? "Final" : n === 1 ? "Not published yet" : n === 2 ? "Waiting for confirmation" : "Plan";
  return { position: n, tag, staffSee };
}
