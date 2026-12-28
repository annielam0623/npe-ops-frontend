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

/** 段名：title（没有就用团名），relay 加轮次。合计「By tour」也用它。 */
export function runTitle(run: FieldRun): string {
  const base = (run.title || run.tour_name || "").trim();
  const round = roundLabel(run);
  if (!base) return round ?? "";
  return round ? `${base} · ${round}` : base;
}

/** 月表格子里 relay 的写法：R1 / R2；团车为 null。 */
export function roundShort(run: Pick<FieldRun, "shift">): string | null {
  if (run.shift === "relay") return "R1";
  if (run.shift === "relay_2") return "R2";
  return null;
}

/** 这个月 1 号到最后一天。 */
export function monthDays(anyDay: string): string[] {
  const { from, to } = monthRange(anyDay);
  return Array.from({ length: Number(to.slice(8)) }, (_, i) =>
    shiftYmd(from, i),
  );
}

export const ROLE_TEXT: Record<FieldRole, string> = {
  driver: "text-[#1d4ed8] night:text-[#93c5fd]",
  guide: "text-[#7c3aed] night:text-[#c4b5fd]",
  both: "text-[#0f766e] night:text-[#5eead4]",
  relay_assistant: "text-[#9d174d] night:text-[#f9a8d4]",
};
/** 卡片底色跟角色走（126，Annie 2026-11-12「全部选A，动手」）：中间一档，live 卡也上；night 用同色系深底、角色字换浅色。 */
export const ROLE_BG: Record<FieldRole, string> = {
  driver: "bg-[#dbeafe] night:bg-[#1e3a8a]/50",
  guide: "bg-[#ede9fe] night:bg-[#4c1d95]/50",
  both: "bg-[#ccfbf1] night:bg-[#134e4a]/60",
  // Relay 助理（不算工资）：同 relay 的粉色，但只有边框、不填底（边框由用的地方画，见 RELAY_ASSISTANT_*）。
  relay_assistant: "",
};

/**
 * Annie 2026-12-28「relay用一个颜色标记吧，和tour分开」：R1 / R2 一律粉色，不跟角色走；团的颜色照旧跟角色。
 * 月表、当天弹窗、个人月历、周表都从 jobColor 取。
 */
export function jobColor(role: FieldRole, run?: Pick<FieldRun, "shift">) {
  if (role !== "relay_assistant" && run && roundShort(run)) {
    return {
      bg: "bg-[#fbcfe8] night:bg-[#9d174d]/70",
      text: "text-[#9d174d] night:text-[#fbcfe8]",
    };
  }
  return { bg: ROLE_BG[role], text: ROLE_TEXT[role] };
}

/** 同一段（同 shift + 段名 + 车）既开车又带团 ⇒ 合成一张「Driver & Guide」。Relay 助理那趟单独一张灰卡、不合并。 */
export function groupRuns(runs: FieldRun[]) {
  const out: Array<{ run: FieldRun; role: FieldRole }> = [];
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
    byTour: [],
    notCompletedDays: 0,
  };
  const tours = new Map<string, number>();
  for (const d of days) {
    if (d.date < from || d.date > to) continue;
    if (d.role !== "relay_assistant") out.days[d.role] += 1;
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
