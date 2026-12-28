import { LA_TIME_ZONE, shiftYmd, weekStartYmd } from "@/lib/la-date";
import type {
  FieldCalendarDay,
  FieldCalendarPerson,
  FieldRole,
  FieldRun,
} from "@/types/hr-working-record";

import type { ProfileSection } from "./fields";

/**
 * Working Record（置顶 86）的纯逻辑：格子文字、合计、Export 的行。没有 React，方便单独核。
 */

export const ROLE_LABEL: Record<FieldRole, string> = {
  driver: "Driver",
  guide: "Guide",
  both: "Driver & Guide",
  relay_assistant: "Relay assistant",
};

/** relay 两轮靠 shift 分（Dispatch 的 relay / relay_2）。 */
export function roundLabel(run: Pick<FieldRun, "shift">): string | null {
  if (run.shift === "relay") return "1st round";
  if (run.shift === "relay_2") return "2nd round";
  return null;
}

/**
 * 这一趟写什么角色（⚠ PREVIEW，Annie 2026-12-28「只是需要把relay和tour driver区分开」）：开 relay 车写 Relay driver，开团照旧 Driver；
 * 助理写明 not paid。一整天的角色（Export 的 Role、合计）照旧用 ROLE_LABEL。
 */
export function jobLabel(role: FieldRole, run?: Pick<FieldRun, "shift">) {
  if (role === "relay_assistant") return "Relay assistant · not paid";
  return run && roundLabel(run) ? "Relay driver" : ROLE_LABEL[role];
}

/** 段名：title（没有就用团名），relay 加轮次。合计「By tour」也用它。 */
export function runTitle(run: FieldRun): string {
  const base = (run.title || run.tour_name || "").trim();
  const round = roundLabel(run);
  if (!base) return round ?? "";
  return round ? `${base} · ${round}` : base;
}

export interface WorkJob {
  run: FieldRun;
  role: FieldRole;
}

/** 同一段（同 shift + 段名 + 车）既开车又带团 ⇒ 合成一张「Driver & Guide」。Relay 助理那趟单独一张灰卡、不合并。 */
export function groupRuns(runs: FieldRun[]): WorkJob[] {
  const out: WorkJob[] = [];
  for (const r of runs) {
    if (r.as === "relay_assistant") {
      out.push({ run: r, role: "relay_assistant" });
      continue;
    }
    const same = out.find(
      (x) =>
        x.run.as !== "relay_assistant" &&
        x.run.shift === r.shift &&
        runTitle(x.run) === runTitle(r) &&
        (x.run.van ?? "") === (r.van ?? ""),
    );
    if (same && same.role !== r.as) same.role = "both";
    else if (!same) out.push({ run: r, role: r.as });
  }
  return out;
}

/** ⚠ PREVIEW：总表的筛选（Annie 2026-12-28「可以根据tour 来查询，也可以根据工作来查询」）。空字符串 = All。 */
export type WorkFilter = "" | "relay" | "guide" | "driver" | "both";
export interface WorkingRecordFilter {
  work: WorkFilter;
  /** 卡片上那行团名（runTitle），原样比，不合并不同写法。 */
  tour: string;
}
export const NO_FILTER: WorkingRecordFilter = { work: "", tour: "" };
export const WORK_FILTER_OPTIONS: Array<{ value: WorkFilter; label: string }> =
  [
    { value: "", label: "All" },
    { value: "relay", label: "Relay" },
    { value: "guide", label: "Tour guide" },
    { value: "driver", label: "Bus driver" },
    { value: "both", label: "Driver & Guide" },
  ];

/** 一张卡只归一类：relay 两轮（开车、助理）都是 Relay；其余按卡上的角色。 */
export function jobWork(job: WorkJob): Exclude<WorkFilter, ""> {
  return job.role === "relay_assistant" || roundLabel(job.run)
    ? "relay"
    : job.role;
}

export function jobMatches(
  job: WorkJob | null,
  { work, tour }: WorkingRecordFilter,
): boolean {
  if (!work && !tour) return true;
  if (!job) return false;
  const kind = jobWork(job);
  return (
    (!work || kind === work) &&
    (!tour || (kind !== "relay" && runTitle(job.run) === tour))
  );
}

/** 这段日期里至少有一张卡符合的人。 */
export function filterPeople(
  people: FieldCalendarPerson[],
  filter: WorkingRecordFilter,
  from: string,
  to: string,
): FieldCalendarPerson[] {
  return people.filter((p) =>
    p.days.some(
      (d) =>
        d.date >= from &&
        d.date <= to &&
        groupRuns(d.runs).some((job) => jobMatches(job, filter)),
    ),
  );
}

/** 这段日期里实际有的团（relay 不算团）；正选着的团这段没有也留在单子里。 */
export function tourOptions(
  people: FieldCalendarPerson[],
  from: string,
  to: string,
  selected: string,
): Array<{ value: string; label: string }> {
  const names = new Set(selected ? [selected] : []);
  for (const d of people.flatMap((p) => p.days)) {
    if (d.date < from || d.date > to) continue;
    for (const job of groupRuns(d.runs)) {
      const name = runTitle(job.run);
      if (name && jobWork(job) !== "relay") names.add(name);
    }
  }
  return [...names]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ value: name, label: name }));
}

export function hasText(value: string | null | undefined): value is string {
  return !!value && value.trim() !== "";
}

/** 周表一列：周日开始的七天。 */
export function weekDays(anyDay: string): string[] {
  const start = weekStartYmd(anyDay);
  return Array.from({ length: 7 }, (_, i) => shiftYmd(start, i));
}

/** 这个月的第一天 / 最后一天。 */
export function monthRange(anyDay: string): { from: string; to: string } {
  const from = `${anyDay.slice(0, 8)}01`;
  const [y, m] = from.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from, to: `${from.slice(0, 8)}${String(last).padStart(2, "0")}` };
}

/** 月历 / 按月叠的周表：从这个月 1 号那一周的周日，到最后一天那一周的周六（最多 42 天，≤ 93）。 */
export function monthGrid(anyDay: string): string[][] {
  const { from, to } = monthRange(anyDay);
  const weeks: string[][] = [];
  for (
    let start = weekStartYmd(from);
    start <= to;
    start = shiftYmd(start, 7)
  ) {
    weeks.push(weekDays(start));
  }
  return weeks;
}

const WEEKDAY_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  month: "numeric",
  day: "numeric",
});
const MONTH_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});
const RANGE_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  month: "numeric",
  day: "numeric",
});

function utc(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** "Sun 11/1" */
export function dayHeader(ymd: string): string {
  return WEEKDAY_FORMAT.format(utc(ymd)).replace(",", "");
}

/** "November 2026" */
export function monthTitle(ymd: string): string {
  return MONTH_FORMAT.format(utc(ymd));
}

/** "Sun 11/1 – Sat 11/7, 2026" */
export function weekTitle(days: string[]): string {
  const first = RANGE_FORMAT.format(utc(days[0])).replace(",", "");
  const last = RANGE_FORMAT.format(utc(days[days.length - 1])).replace(",", "");
  return `${first} – ${last}, ${days[days.length - 1].slice(0, 4)}`;
}

const CLOCK_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
});

/** "4:26 AM"（洛杉矶）；没有 / 读不懂为 null。 */
export function clock(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : CLOCK_FORMAT.format(t);
}

export interface PersonTotals {
  days: Record<"driver" | "guide" | "both", number>;
  /**
   * Relay 助理（后端 migrate_v206，Annie 2026-12-15：只记录、不算工资）：当过助理的天数（同一天还开车 / 带团也算一天），
   * 合计里单独一行「Days as Relay assistant (not paid)」。
   */
  assistantDays: number;
  /** 算在 Driver 里、但那天只开了 relay（没开团）的天数。 */
  relayOnlyDays: number;
  /** 各段几次（一天两段各记 1 次），按次数多到少、再按名字。 */
  byTour: Array<{ title: string; count: number }>;
  /** 136：Dispatch 还没点 Completed 的天。 */
  notCompletedDays: number;
}

/** 136：那天 Dispatch 还没点 Completed（只看 status；没带 status 的旧后端当作 completed）。 */
export function isNotCompleted(day: Pick<FieldCalendarDay, "status">): boolean {
  return day.status === "not_completed";
}

/** 合计：只算 [from, to] 里的天（月历前后补的格子不算）。 */
export function totalsOf(
  days: FieldCalendarDay[],
  from: string,
  to: string,
): PersonTotals {
  const out: PersonTotals = {
    days: { driver: 0, guide: 0, both: 0 },
    assistantDays: 0,
    relayOnlyDays: 0,
    byTour: [],
    notCompletedDays: 0,
  };
  const tours = new Map<string, number>();
  for (const d of days) {
    if (d.date < from || d.date > to) continue;
    if (d.role !== "relay_assistant") out.days[d.role] += 1;
    if (
      d.role === "driver" &&
      d.runs.length &&
      d.runs.every((r) => roundLabel(r))
    )
      out.relayOnlyDays += 1;
    if (d.runs.some((r) => r.as === "relay_assistant")) out.assistantDays += 1;
    if (isNotCompleted(d)) out.notCompletedDays += 1;
    for (const r of d.runs) {
      const t = runTitle(r) || "No tour name";
      tours.set(t, (tours.get(t) ?? 0) + 1);
    }
  }
  out.byTour = [...tours]
    .map(([title, count]) => ({ title, count }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
  return out;
}

/** 分节同 Profile（fields.ts profileSection）；Position not set 的说明换成这里能用的一句（这里不能改 Position）。 */
export const WORK_SECTIONS: readonly {
  key: ProfileSection;
  title: string;
  note: string;
}[] = [
  { key: "drivers", title: "Drivers", note: "Driver and Driver + Guide" },
  { key: "guides", title: "Guides", note: "Guide only" },
  {
    key: "unset",
    title: "Position not set",
    note: "Set the position in Profile",
  },
];

export const EXPORT_HEADERS = [
  "Name",
  "Date",
  "Role",
  "Tours",
  "Vans",
  "Status",
] as const;

/** ⬇ Export for payroll：每人每天一行 + 每人一行合计（[from, to] 里的天）。 */
export function exportRows(
  people: FieldCalendarPerson[],
  from: string,
  to: string,
): unknown[][] {
  const rows: unknown[][] = [];
  for (const p of people) {
    const days = p.days
      .filter((d) => d.date >= from && d.date <= to)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (!days.length) continue;
    for (const d of days) {
      rows.push([
        p.name,
        d.date,
        ROLE_LABEL[d.role],
        d.runs.map((r) => runTitle(r) || "No tour name").join(" / "),
        d.runs.map((r) => (hasText(r.van) ? r.van : "No van")).join(" / "),
        isNotCompleted(d) ? "Not completed" : "Completed",
      ]);
    }
    const t = totalsOf(days, from, to);
    rows.push([
      `${p.name} — total`,
      `${from} to ${to}`,
      `Driver ${t.days.driver} · Guide ${t.days.guide} · Driver & Guide ${t.days.both}${
        t.assistantDays
          ? ` · Relay assistant ${t.assistantDays} (not paid)`
          : ""
      }`,
      t.byTour.map((x) => `${x.title} ×${x.count}`).join(" / "),
      "",
      t.notCompletedDays ? `${t.notCompletedDays} day(s) not completed` : "",
    ]);
  }
  return rows;
}
