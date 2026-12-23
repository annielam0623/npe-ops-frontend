import { noAddressLabel } from "@/lib/send-outcome";
import type { ContactBadge } from "@/components/ui/conversation-modal";
import { LA_TIME_ZONE } from "@/lib/la-date";
import type {
  MorningTrackingRow,
  TrackingMark,
  TrackingMarkCol,
  TrackingMarkValue,
} from "@/types";

/** 与旧页面同频：60 秒一轮，只在看今天、且没过追踪窗口时自动刷新。 */
export const POLL_INTERVAL_MS = 60_000;

// ── 列 ──────────────────────────────────────────────────────────────────────

export type ColumnKey =
  | "order_number"
  | "name"
  | "tour_short"
  | "checkin_status"
  | "checkin_time"
  | "driver_mark"
  | "relay_mark"
  | "bus_mark"
  | "notes"
  | "whatsapp"
  | "phone"
  | "quantities"
  | "vehicle_no"
  | "driver"
  | "guest_viewed"
  | "pickup_time"
  | "pickup_location"
  | "arrived_at"
  | "left_at"
  | "sms_status"
  | "email_status"
  | "agent_name";

/** 默认顺序和表头文字照旧页面（tracking_morning.html 的 COL_DEFS）。键名不能改：列顺序存在账号偏好里，和旧页面共用。 */
export const COLUMNS: readonly { key: ColumnKey; label: string }[] = [
  { key: "order_number", label: "Order #" },
  { key: "name", label: "Name" },
  // 团简写（Annie 2026-12-22「Tour 列动手」）：紧跟 Name。旧后台不认这个键，会自己丢掉；拖过列的人插在 Name 后面。
  { key: "tour_short", label: "Tour" },
  { key: "checkin_status", label: "Check-in" },
  { key: "checkin_time", label: "Check-in Time" },
  // 司机 / 导游在手机上标的 Picked up / Boarded / No show（司机实时页 ⑥ A，Annie 2026-11-02「动手」）。
  // 旧后台不认这个键，会自己丢掉（tracking_morning.html loadColOrder 只留认识的）。
  { key: "driver_mark", label: "Driver mark" },
  // No show 改方向（Annie 2026-11-17「动手」，N9 A）：Driver mark 拆成 Relay、Bus 两列，后端带了新键时
  // 替换 Driver mark 出在同一个位置（Driver mark 只给旧后端用）。
  { key: "relay_mark", label: "Relay" },
  { key: "bus_mark", label: "Bus" },
  { key: "notes", label: "Notes" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "phone", label: "Phone" },
  { key: "quantities", label: "PAX" },
  { key: "vehicle_no", label: "Bus #" },
  { key: "driver", label: "Driver" },
  // 后端 2026-10-08 加，紧跟 Driver。拖过列的人存档里没有这个键，会补在最后（同旧页面）。
  { key: "guest_viewed", label: "Guest Viewed" },
  { key: "pickup_time", label: "Pickup Time" },
  { key: "pickup_location", label: "Pickup Location" },
  // 置顶 58（Annie「在tracking表上加两列吧，arrived at Left at」）：Samsara 记到的 relay 车到 / 离接客酒店的时间。
  // 旧后台不认这两个键，会自己丢掉；拖过列的人存档里没有，补在最后（parseColumnOrder）。
  { key: "arrived_at", label: "Arrived at" },
  { key: "left_at", label: "Left at" },
  { key: "sms_status", label: "SMS Status" },
  { key: "email_status", label: "Email Status" },
  { key: "agent_name", label: "Agent" },
];

export const DEFAULT_COLUMN_ORDER: readonly ColumnKey[] = COLUMNS.map(
  (c) => c.key,
);

const KNOWN_KEYS = new Set<string>(DEFAULT_COLUMN_ORDER);

/** 存档里没有这一列时插在哪一列后面。 */
const NEW_COLUMN_AFTER: Partial<Record<ColumnKey, ColumnKey>> = {
  tour_short: "name",
  driver_mark: "checkin_time",
  // Relay / Bus 紧跟 Driver mark（拖过列的人：Driver mark 在哪，两列就出在哪，N9 A「替换」）。
  relay_mark: "driver_mark",
  bus_mark: "relay_mark",
  arrived_at: "pickup_location",
  left_at: "arrived_at",
};

/**
 * 存下来的顺序 → 能用的顺序：认识的键按存的顺序，新加的列补在后面，不认识的丢掉。
 * 解析不了（不是 JSON 数组）时返回 null。
 */
export function parseColumnOrder(raw: string | null): ColumnKey[] | null {
  if (!raw) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) {
    return null;
  }
  const seen = new Set<string>();
  const order: ColumnKey[] = [];
  for (const key of parsed) {
    if (typeof key === "string" && KNOWN_KEYS.has(key) && !seen.has(key)) {
      seen.add(key);
      order.push(key as ColumnKey);
    }
  }
  for (const key of DEFAULT_COLUMN_ORDER) {
    if (!seen.has(key)) {
      // 存档里没有的新列：Driver mark 插在 Check-in Time 后面，Arrived at / Left at 跟在 Pickup Location 后面
      // （置顶 58，看接客时一起看）；找不到再补在最后，别的新列照旧补在最后。
      const anchor = NEW_COLUMN_AFTER[key];
      const after = anchor ? order.indexOf(anchor) : -1;
      if (after >= 0) order.splice(after + 1, 0, key);
      else order.push(key);
    }
  }
  return order;
}

/** 本机也存一份：账号偏好拉不到时先用它（和旧页面同一个键）。 */
export const LOCAL_COLUMN_ORDER_KEY = "npe_morning_col_order";

/**
 * 平板（iPad）自己的列顺序（Annie 2026-12-22 填表 ①② Q1 A、Q2 A）：只存在这台 iPad 的浏览器，
 * 不读、不写账号里的 morning_col_order，电脑上的顺序不变。
 */
export const TABLET_COLUMN_ORDER_KEY = "npe_morning_col_order_tablet";

/**
 * 平板默认顺序（Q2 A 原样）：Order # · Name · Check-in · Bus # · Driver · Pickup Time · Pickup Location · Relay · Bus ·
 * Notes · WhatsApp · Phone · PAX · Check-in Time · Guest Viewed · Arrived at · Left at · SMS Status · Email Status · Agent。
 * 表里没列的照派工放最后：Tour（tour_short，12-22 新加，填表时还没有）、Driver mark（只给没带 Relay / Bus 两列的旧后端用）。
 */
const TABLET_LISTED: readonly ColumnKey[] = [
  "order_number",
  "name",
  "checkin_status",
  "vehicle_no",
  "driver",
  "pickup_time",
  "pickup_location",
  "relay_mark",
  "bus_mark",
  "notes",
  "whatsapp",
  "phone",
  "quantities",
  "checkin_time",
  "guest_viewed",
  "arrived_at",
  "left_at",
  "sms_status",
  "email_status",
  "agent_name",
];
export const TABLET_COLUMN_ORDER: readonly ColumnKey[] = [
  ...TABLET_LISTED,
  ...DEFAULT_COLUMN_ORDER.filter((k) => !TABLET_LISTED.includes(k)),
];

/** 平板上冻结在左边的列（Q3 A）。 */
export const FREEZABLE = new Set<string>(["order_number", "name"]);

// ── 状态 ────────────────────────────────────────────────────────────────────

export type DeliveryTone = "good" | "bad" | "neutral" | "none";

/**
 * 短信状态是原始串（例 "sent:SM…"），按子串归类。⚠️ 顺序不能换：
 * "undelivered" 含 "delivered"，必须先判。
 */
export function smsStatusOf(raw: string): {
  label: string;
  tone: DeliveryTone;
  /** 算进签到率的分母（成功发出去的短信）。 */
  sent: boolean;
} {
  const s = raw.toLowerCase();
  if (!s) return { label: "—", tone: "none", sent: false };
  if (s.includes("undelivered"))
    return { label: "Undelivered", tone: "bad", sent: true };
  if (s.includes("delivered"))
    return { label: "Delivered", tone: "good", sent: true };
  if (s.includes("sent") || s.includes("queued"))
    return { label: "Sent", tone: "neutral", sent: true };
  if (s.includes("failed"))
    return { label: "Failed", tone: "bad", sent: false };
  // 置顶 109 Q1：没号码、没试（后端 W1 起写 skipped - no phone）⇒ 灰字 No number，不显示原文。
  return {
    label: noAddressLabel(raw, "sms") ?? raw,
    tone: "none",
    sent: false,
  };
}

export function emailStatusOf(state: MorningTrackingRow["email_state"]): {
  label: string;
  tone: DeliveryTone;
} {
  switch (state) {
    case "clicked":
      return { label: "Clicked", tone: "good" };
    case "opened":
      return { label: "Opened", tone: "good" };
    case "delivered":
      return { label: "Delivered", tone: "good" };
    case "sent":
      return { label: "Sent", tone: "neutral" };
    case "failed":
      return { label: "Failed", tone: "bad" };
    default:
      return { label: "—", tone: "none" };
  }
}

/** 对话弹窗里电话 / 邮箱旁边的小字：早先那条早班提醒有没有送到。 */
export function smsBadgeOf(raw: string): ContactBadge | null {
  const { label, tone } = smsStatusOf(raw);
  if (tone === "bad") return { text: `✗ ${label}`, tone: "bad" };
  if (tone === "good") return { text: `✓ ${label}`, tone: "good" };
  if (tone === "neutral") return { text: `· ${label}`, tone: "muted" };
  return null;
}

export function emailBadgeOf(
  state: MorningTrackingRow["email_state"],
): ContactBadge | null {
  const { label, tone } = emailStatusOf(state);
  if (tone === "bad") return { text: `✗ ${label}`, tone: "bad" };
  if (tone === "good") return { text: `✓ ${label}`, tone: "good" };
  if (tone === "neutral") return { text: `· ${label}`, tone: "muted" };
  return null;
}

// ── 时间 ────────────────────────────────────────────────────────────────────

const CHECKIN_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** "10/3, 7:42 AM"（洛杉矶）。 */
export function formatCheckinTime(iso: string | null): string {
  if (!iso) {
    return "—";
  }
  const time = new Date(iso).getTime();
  return Number.isNaN(time) ? "—" : CHECKIN_FORMAT.format(time);
}

// Guest Viewed 列，同旧页面：洛杉矶时间「10/8, 7:42 AM」。
const GUEST_VIEWED_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function formatGuestViewed(iso: string | null | undefined): string {
  if (!iso) {
    return "—";
  }
  const time = new Date(iso).getTime();
  return Number.isNaN(time) ? "—" : GUEST_VIEWED_FORMAT.format(time);
}

const DATE_LABEL_FORMAT = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** "2026-10-03" → "Sat, Oct 3, 2026"。按 UTC 解析再按 UTC 格式化，不会偏一天。 */
export function formatYmd(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return Number.isNaN(date.getTime()) ? ymd : DATE_LABEL_FORMAT.format(date);
}

// ── 排序 / 筛选 / 统计 ──────────────────────────────────────────────────────

/**
 * 后端已按「签到的在前（新的在前），再按接客时间」排好。
 * 司机标了 No show、还没人处理的单顶到最上面（最新标的在前，司机实时页 ⑥ A）；
 * 再下面是客人发来 WhatsApp 还没人处理的单（最新的在前），其余保持原顺序。
 */
export function orderRows(rows: MorningTrackingRow[]): MorningTrackingRow[] {
  const noShow = rows
    .filter((r) => r.ns_unhandled)
    .sort((a, b) =>
      (b.live_status_at || "").localeCompare(a.live_status_at || ""),
    );
  const floated = rows
    .filter((r) => !r.ns_unhandled && r.wa_unhandled)
    .sort((a, b) => (b.latest_wa_ts || "").localeCompare(a.latest_wa_ts || ""));
  return [
    ...noShow,
    ...floated,
    ...rows.filter((r) => !r.ns_unhandled && !r.wa_unhandled),
  ];
}

/** 后端带了司机标记那几个键（司机实时页那一版之后）：Driver mark 列才出。 */
export function hasLiveMarks(rows: MorningTrackingRow[]): boolean {
  return rows.some((r) => r.live_status !== undefined);
}

/** 后端带了 Relay / Bus 分开的标记（No show 改方向，G321 返工后）：出 Relay、Bus 两列，不出 Driver mark。 */
export function hasSplitMarks(rows: MorningTrackingRow[]): boolean {
  return rows.some((r) => "bus_mark" in r || "relay_mark" in r);
}

const MARK_TEXT: Record<TrackingMarkValue, string> = {
  picked_up: "Picked up",
  boarded: "Boarded",
  no_show: "No show",
};

/** 「Picked up」「Boarded」「No show」。 */
export function markText(value: string): string {
  return MARK_TEXT[value as TrackingMarkValue] ?? value;
}

/** 一个标记显示的字：后端给的 label（G321 合同「label is always given, show it as is」），没有才按 value 翻。 */
export function markLabel(mark: TrackingMark): string {
  return mark.label?.trim() || markText(mark.value);
}

/** staff 改过（显示的那份是 staff 写的）。 */
export function isStaffMark(mark: TrackingMark | null | undefined): boolean {
  return mark?.role === "staff";
}

/**
 * 一个标记的一行说明（鼠标移上去 / 订单页）：「by Joe (guide) · Bus A (3001) · 7:05 AM」；
 * staff 改的「changed by Lizzie (staff) · 9:15 AM」；短信链接进来、没连账号「by the guide (text link)」。
 */
export function markWho(mark: TrackingMark, col: TrackingMarkCol): string {
  const role = mark.role || (col === "relay" ? "relay" : "guide");
  const at = formatMarkTime(mark.at);
  if (role === "staff") {
    return [`changed by ${mark.by || "staff"} (staff)`, at]
      .filter(Boolean)
      .join(" · ");
  }
  const who = mark.by
    ? `by ${mark.by} (${role})`
    : `by the ${role === "relay" ? "relay driver" : role} (text link)`;
  return [who, mark.vehicle || "", at].filter(Boolean).join(" · ");
}

/** 鼠标移上去的两行：第一行显示的那份；staff 改过时第二行写原来的（N2 A）。 */
export function markHover(
  mark: TrackingMark | null | undefined,
  original: TrackingMark | null | undefined,
  col: TrackingMarkCol,
): string {
  if (!mark) return "";
  const first = `${markLabel(mark)} · ${markWho(mark, col)}`;
  if (!isStaffMark(mark)) return first;
  const second = original
    ? `Original: ${markLabel(original)} · ${markWho(original, col)}`
    : "Original: not marked";
  return `${first}\n${second}`;
}

const MARK_TIME_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
});

/** "6:03 AM"（洛杉矶）；没有 / 读不懂为 ""。 */
export function formatMarkTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? "" : MARK_TIME_FORMAT.format(t);
}

/** 页签上的数：没处理的 No show 单数；有 No show 但都处理了 ⇒ 绿点（站内规矩：没处理红、处理过绿）。 */
export function noShowBadge(rows: MorningTrackingRow[]): {
  unhandled: number;
  any: boolean;
} {
  return {
    unhandled: rows.filter((r) => r.ns_unhandled).length,
    any: rows.some(
      (r) =>
        r.live_status === "no_show" ||
        r.relay_mark?.value === "no_show" ||
        r.bus_mark?.value === "no_show",
    ),
  };
}

export function matchesSearch(
  row: MorningTrackingRow,
  search: string,
): boolean {
  const q = search.trim().toLowerCase();
  if (!q) {
    return true;
  }
  return [row.order_number, row.name, row.phone].some((v) =>
    (v || "").toLowerCase().includes(q),
  );
}

export interface DriverSummary {
  driver: string;
  checkedIn: number;
  total: number;
}

/** 司机按第一次出现的顺序；人数按全部行算（不受搜索影响）。 */
export function summarizeDrivers(rows: MorningTrackingRow[]): DriverSummary[] {
  const map = new Map<string, DriverSummary>();
  for (const row of rows) {
    if (!row.driver) {
      continue;
    }
    const entry = map.get(row.driver) ?? {
      driver: row.driver,
      checkedIn: 0,
      total: 0,
    };
    entry.total += 1;
    if (row.checkin_status === "checked_in") {
      entry.checkedIn += 1;
    }
    map.set(row.driver, entry);
  }
  return [...map.values()];
}

export interface TrackingStats {
  total: number;
  checkedIn: number;
  pending: number;
  /** 短信发出的单里签到的 / 短信发出的单数；分母为 0 时为 null。 */
  rate: number | null;
}

export function computeStats(rows: MorningTrackingRow[]): TrackingStats {
  const checkedIn = rows.filter(
    (r) => r.checkin_status === "checked_in",
  ).length;
  const smsSent = rows.filter((r) => smsStatusOf(r.sms_status).sent);
  // 分子只算短信发出去的单里签到的（同旧页面）；没收到短信自己签到的不算，否则会超过 100%。
  const sentCheckedIn = smsSent.filter(
    (r) => r.checkin_status === "checked_in",
  ).length;
  return {
    total: rows.length,
    checkedIn,
    pending: rows.length - checkedIn,
    rate: smsSent.length
      ? Math.round((sentCheckedIn / smsSent.length) * 100)
      : null,
  };
}

/**
 * Notes 表头的数字：有对话的单里还没处理的数量；都处理了显示有对话的单数（绿色）。
 * 「没处理」= Notes 或 WhatsApp 任意一栏在最后一次 Take action 之后又来了客人留言（后端 `7c03bd3`，同旧页面），
 * 不是单看 action_taken_by。
 */
export function notesHeaderCount(rows: MorningTrackingRow[]): {
  count: number;
  tone: "none" | "unhandled" | "handled";
} {
  const withNotes = rows.filter((r) => r.notes_count + r.wa_count > 0);
  if (!withNotes.length) {
    return { count: 0, tone: "none" };
  }
  const unhandled = withNotes.filter(
    (r) => r.notes_unhandled || r.wa_unhandled,
  ).length;
  return unhandled
    ? { count: unhandled, tone: "unhandled" }
    : { count: withNotes.length, tone: "handled" };
}
