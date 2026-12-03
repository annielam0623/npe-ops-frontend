import type { TrelloBug, TrelloStatus } from "@/lib/bug-reports-trello-api";

/** Workstream 标签（Annie 2026-12-03「标签用Hotel，Tour， Ticket，Transport，OA，Financial」）。 */
export const TRELLO_WORKSTREAMS = [
  "Hotel",
  "Tour",
  "Ticket",
  "Transport",
  "OA",
  "Financial",
] as const;

/** 看板三种状态（按列的位置：第一列 / 中间 / 最后一列）。 */
export const TRELLO_STATUSES: readonly TrelloStatus[] = [
  "to_do",
  "in_progress",
  "done",
];

/** 第几天起标红（Annie「第三天就可以标红了」；提交当天算第 1 天）。 */
export const RED_FROM_DAY = 3;

/** 卡名最长多少字（Description 第一行截短；后端也截，这里给预览用）。 */
export const TITLE_MAX = 80;

const LA_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** 某个时刻在洛杉矶是哪一天（YYYY-MM-DD）。 */
export function laDay(ms: number): string {
  return LA_DAY.format(new Date(ms));
}

/** 提交当天算第 1 天（按洛杉矶日期）。时间读不出来返回 null。 */
export function openDay(createdAt: string, now: number): number | null {
  const t = Date.parse(createdAt);
  if (Number.isNaN(t)) return null;
  const a = Date.parse(`${laDay(t)}T00:00:00Z`);
  const b = Date.parse(`${laDay(now)}T00:00:00Z`);
  return Math.max(1, Math.round((b - a) / 86_400_000) + 1);
}

export const isDone = (b: TrelloBug) => b.status === "done";

/** 没完成、到第 3 天：标红。 */
export function isOverdue(b: TrelloBug, now: number): boolean {
  if (isDone(b)) return false;
  const d = openDay(b.created_at, now);
  return d !== null && d >= RED_FROM_DAY;
}

export type TrelloStatKey = "open" | "urgent" | "no-owner" | "overdue";

export function matchesTrelloStat(
  b: TrelloBug,
  key: TrelloStatKey | null,
  now: number,
): boolean {
  if (!key) return true;
  if (isDone(b)) return false;
  if (key === "urgent") return b.urgent;
  if (key === "no-owner") return !b.members.length;
  if (key === "overdue") return isOverdue(b, now);
  return true;
}

export type TrelloSortKey = "urgent" | "oldest";

/** 完成的永远排最后；默认 Urgent 在前，再按新建时间（新的在前）。 */
export function compareTrelloBugs(
  a: TrelloBug,
  b: TrelloBug,
  sort: TrelloSortKey,
): number {
  const done = Number(isDone(a)) - Number(isDone(b));
  if (done) return done;
  const ta = Date.parse(a.created_at) || 0;
  const tb = Date.parse(b.created_at) || 0;
  if (sort === "oldest") return ta - tb;
  const u = Number(b.urgent) - Number(a.urgent);
  if (u) return u;
  return tb - ta;
}

/** Description 第一行，截到 80 字（卡名预览；后端同样规则）。 */
export function titleFromDescription(description: string): string {
  const first =
    description
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  return first.length > TITLE_MAX
    ? `${first.slice(0, TITLE_MAX - 1).trimEnd()}…`
    : first;
}

/** 后端 400 的原句（契约 §3.4，SA-1 防 javascript: 链接）；前端先挡用同一句。 */
export const LINK_RULE_MESSAGE =
  "Each Link line must be a web address starting with http:// or https://";

/** Link 框里不合格的行（非空、不是 http:// 或 https:// 开头）。 */
export function badLinkLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^https?:\/\/\S/i.test(l));
}

/** 红字：原句 + 不合格的那几行。 */
export function linkRuleError(bad: string[]): string {
  return `${LINK_RULE_MESSAGE}. Not valid: ${bad.join(", ")}`;
}

export const formatCreated = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t)
    ? "—"
    : new Date(t).toLocaleDateString("en-US", {
        timeZone: "America/Los_Angeles",
      });
};

export type TrelloLang = "zh" | "en";

/** 中英双语，默认中文（同 ClickUp 那页，Annie 2026-09-17 定保留双语）。Trello 里的数据不翻译。 */
export const TRELLO_TEXT = {
  zh: {
    pageSub: "数据来自 Trello · Daily Task",
    refresh: "刷新数据",
    newBug: "＋ 新建 Bug",
    history: "History (ClickUp)",
    langButton: "EN",
    loading: "正在从 Trello 拉取数据...",
    connError: "连接失败，请稍后重试",
    connErrorNote: "这不代表没有 bug，是取数据失败了。",
    noResult: "没有符合条件的 bug",
    empty: "目前为空",
    cleared: "✓ 已从该项移出",
    noOwner: "No assignee",
    allBug: "全部 Bug",
    open: "未完成",
    urgent: "Urgent",
    noAssignee: "无负责人",
    overdue: "Open 3+ days",
    search: "搜索 bug 标题、负责人...",
    showing: (n: number, t: number) => `显示 ${n} / ${t} 条`,
    openDays: (d: number) => `Open ${d} day${d === 1 ? "" : "s"}`,
    created: (d: string) => `创建: ${d}`,
    reportedBy: (n: string) => `Reported by: ${n}`,
    viewTrello: "在 Trello 查看 ↗",
    allPill: "全部",
    lists: { to_do: "待办", in_progress: "进行中", done: "完成" } as Record<
      TrelloStatus,
      string
    >,
    urgentAll: "Urgent：全部",
    urgentOnly: "只看 Urgent",
    notUrgent: "不是 Urgent",
    allStatus: "所有状态",
    allWorkstreams: "所有 Workstream",
    allAssignees: "所有负责人",
    allReporters: "所有提交人",
    sortUrgent: "Urgent 在前（默认）",
    sortOldest: "最早的在前",
  },
  en: {
    pageSub: "Data from Trello · Daily Task",
    refresh: "Refresh",
    newBug: "＋ New Bug",
    history: "History (ClickUp)",
    langButton: "中文",
    loading: "Loading from Trello...",
    connError: "Connection failed. Please try again.",
    connErrorNote: "This does not mean there are no bugs — the fetch failed.",
    noResult: "No bugs found",
    empty: "Currently empty",
    cleared: "✓ All cleared",
    noOwner: "No assignee",
    allBug: "All Bugs",
    open: "Open",
    urgent: "Urgent",
    noAssignee: "No assignee",
    overdue: "Open 3+ days",
    search: "Search bug title, assignee...",
    showing: (n: number, t: number) => `Showing ${n} / ${t}`,
    openDays: (d: number) => `Open ${d} day${d === 1 ? "" : "s"}`,
    created: (d: string) => `Created: ${d}`,
    reportedBy: (n: string) => `Reported by: ${n}`,
    viewTrello: "View in Trello ↗",
    allPill: "All",
    lists: { to_do: "To do", in_progress: "In progress", done: "Done" } as Record<
      TrelloStatus,
      string
    >,
    urgentAll: "Urgent: All",
    urgentOnly: "Urgent only",
    notUrgent: "Not urgent",
    allStatus: "All Status",
    allWorkstreams: "All Workstreams",
    allAssignees: "All Assignees",
    allReporters: "All Reporters",
    sortUrgent: "Urgent first (default)",
    sortOldest: "Oldest first",
  },
} as const;

export type TrelloText = (typeof TRELLO_TEXT)[TrelloLang];
