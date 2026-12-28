import type { GuideStatus, RosterRowState } from "@/types";

/** 离开没存的改动时问的那句（切周 / 切月 / 切标签 / 离开页面都用同一句）。 */
export const GUIDES_LEAVE_MESSAGE =
  "You have changes that are not saved yet. Leave without saving them?";

export const STATUS_LABEL: Record<"available" | "off" | "none", string> = {
  available: "Available",
  off: "OFF",
  none: "Not answered",
};

export function statusLabel(status: GuideStatus): string {
  return STATUS_LABEL[status ?? "none"];
}

/** 月汇总和下拉里的状态色：沿用这页车型色那组柔和的绿 / 红，再压深一点让白字读得清。 */
export const STATUS_BG: Record<"available" | "off" | "none", string> = {
  available: "#4d7263",
  off: "#8f5757",
  none: "#26354a",
};

/** 排导游表的行色（方案 §2）：灰 = 没客人 / 停开；粉 = 导游不够；橙 = 2 台车以上；白 = 其他。 */
export const ROW_COLOR: Record<
  RosterRowState,
  { bg: string; text: string; off: string; add: string; line: string }
> = (() => {
  const light = {
    text: "#1c1917",
    off: "#a01414",
    add: "#2c6239",
    line: "rgba(0,0,0,.16)",
  };
  const grey = {
    bg: "#2c394c",
    text: "#dbe3ec",
    off: "#fca5a5",
    add: "#4ade80",
    line: "rgba(255,255,255,.12)",
  };
  return {
    closed: grey,
    no_guests: grey,
    short: { bg: "#eec5cf", ...light },
    multi_bus: { bg: "#e9bd8c", ...light },
    ok: { bg: "#e6ebf0", ...light },
  };
})();

/** "2027-01" 前后翻月。 */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

const fmt = (opts: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts });
  return (ymd: string) => f.format(new Date(`${ymd}T00:00:00Z`));
};
export const monthTitle = fmt({ month: "long", year: "numeric" });
export const shortDate = fmt({ month: "short", day: "numeric" });
export const weekdayShort = fmt({ weekday: "short" });
export const weekdayLetter = fmt({ weekday: "narrow" });

export function plural(n: number, one: string, many = "s"): string {
  return `${n} ${one}${n === 1 ? "" : many}`;
}
