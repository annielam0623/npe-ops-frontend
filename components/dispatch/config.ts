import type { DispatchDay, DispatchMeta, DispatchRow } from "@/types";
import { isCclRemoved } from "@/lib/ccl-removed";
import { assistantPayload } from "@/lib/dispatch-api";
import { DEFAULT_BUS_LETTERS } from "@/lib/bus-letter";

import { checkBusLetters, type LetterCheck } from "./bus-letters";

/**
 * 排车页的 7 个常量：以 `GET /api/dispatch/day` 的 `meta` 为准（后端 `dispatch.page_meta()`，与旧页面模板同一份），
 * 每读一天就用 `applyDispatchMeta()` 换上。下面的值只在接口没带 `meta`（旧后端）时兜底。
 */
export const META: DispatchMeta = {
  coverage_shifts: ["relay", "relay_2"],
  round_names: { relay: "1st Round", relay_2: "2nd Round" },
  relay_shifts: ["relay", "relay_2"],
  bus_tour_shift: "bus_tour",
  shift_assignment: {
    relay: "morning_relay",
    relay_2: "morning_relay",
    bus_tour: "bus_tour",
    private_tour: "private_tour",
  },
  assignment_labels: {
    morning_relay: "Morning Relay",
    bus_tour: "Bus Tour",
    private_tour: "Private Tour",
  },
  // G485（Annie 2026-12-26「把bus 编号的ABC增加到FG」）：后端 meta.bus_labels 也是 A–G；没带时用这份。
  bus_labels: [...DEFAULT_BUS_LETTERS],
};

/** 换上接口给的常量；缺的键、类型不对的键保留原值。 */
export function applyDispatchMeta(m: Partial<DispatchMeta> | undefined): void {
  if (!m || typeof m !== "object") return;
  const strList = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every((x) => typeof x === "string");
  const strMap = (v: unknown): v is Record<string, string> =>
    !!v &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    Object.values(v).every((x) => typeof x === "string");
  if (strList(m.coverage_shifts)) META.coverage_shifts = [...m.coverage_shifts];
  if (strMap(m.round_names)) META.round_names = { ...m.round_names };
  if (strList(m.relay_shifts)) META.relay_shifts = [...m.relay_shifts];
  if (typeof m.bus_tour_shift === "string" && m.bus_tour_shift)
    META.bus_tour_shift = m.bus_tour_shift;
  if (strMap(m.shift_assignment))
    META.shift_assignment = { ...m.shift_assignment };
  if (strMap(m.assignment_labels))
    META.assignment_labels = { ...m.assignment_labels };
  if (strList(m.bus_labels)) META.bus_labels = [...m.bus_labels];
}

/** 手填名字 / 团名的长度上限（同服务端 `_typed_text()`）。 */
export const NAME_MAX = 60;
export const TOUR_NAME_MAX = 100;

export function isRelay(shift: string): boolean {
  return META.relay_shifts.includes(shift);
}

/** 一行车属于哪一块：团车按「班次 + 团」，其余按班次。 */
export function secOf(r: {
  shift: string;
  manifest_id: number | null;
}): string {
  return r.shift === META.bus_tour_shift
    ? `${r.shift}:${r.manifest_id}`
    : r.shift;
}

/**
 * 按单元保存的单元（后端 POST /api/dispatch/section 的 unit）：Morning Relay 一个（两轮一起）、
 * 每个巴士团一个、Private Tour 一个。
 */
export function unitOf(r: {
  shift: string;
  manifest_id: number | null;
}): string {
  if (isRelay(r.shift)) return "relay";
  if (r.shift === META.bus_tour_shift) return `tour:${r.manifest_id}`;
  return r.shift;
}

/**
 * 还没排的车：没选车、也没有司机（停的酒店不算：+ Add vehicle 会带默认酒店）。
 * Copy 1st Round 只换掉这种车，排过车或司机的不盖掉。
 */
export function isBlankRow(r: DispatchRow): boolean {
  return !r.vehicle_id && !r.driver_hr_id && !r.driver_typed_name?.trim();
}

export function cloneRow(
  r: Partial<DispatchRow> & { shift: string },
): DispatchRow {
  return {
    id: r.id ?? null,
    shift: r.shift,
    driver_hr_id: r.driver_hr_id || null,
    vehicle_id: r.vehicle_id ?? null,
    manifest_id: r.manifest_id ?? null,
    guide_hr_id: r.guide_hr_id || null,
    bus_label: r.bus_label || null,
    driver_typed_name: r.driver_typed_name || null,
    guide_typed_name: r.guide_typed_name || null,
    custom_tour_name: r.custom_tour_name || null,
    // undefined 留着（后端没上线时保存不送）。
    pickup_typed: r.pickup_typed,
    note: r.note ?? "",
    location_ids: [...(r.location_ids ?? [])],
    driver_name: r.driver_name || null,
    guide_name: r.guide_name || null,
    ccl: r.ccl ?? null,
    ...(r.farm_out
      ? {
          farm_out: true,
          partner_id: r.partner_id ?? null,
          partner_name: r.partner_name ?? null,
        }
      : {}),
    // 后端没上线时这两个是 undefined，保存时不送（见 lib/dispatch-api postRows）。
    order_number: r.order_number,
    order_number_set_by_staff: r.order_number_set_by_staff,
    seat_adjustment: r.seat_adjustment,
    ccl_removed: r.ccl_removed,
    ...(r.ccl_unmatched?.length
      ? { ccl_unmatched: r.ccl_unmatched.map((u) => ({ ...u })) }
      : {}),
    ...(r.ccl_changed?.length
      ? { ccl_changed: r.ccl_changed.map((u) => ({ ...u })) }
      : {}),
    ...(r.ccl_keep_pending ? { ccl_keep_pending: true } : {}),
    // Relay 助理：没勾时也留着选过的人（页面上取消勾再勾回来还是同一个人；存时 assistantPayload 不送）。
    needs_assistant: r.needs_assistant === true,
    assistant_hr_id: r.assistant_hr_id || null,
    assistant_typed_name: r.assistant_typed_name || null,
    assistant_name: r.assistant_name || null,
  };
}

/**
 * 后端 pt-typed-hotel §3 自动带出（Annie 11-19「三个关键信息，其余自动带出」）：车的订单变了（staff 选 / 自动配）时调。
 * 只在这台 Private 车还没有任何酒店（名单的、手填的都没有）时带；有了就不动（staff 改过就不再自动改）。只改页面，按 Save 才存。
 */
export function applyPickupSuggest(
  row: DispatchRow,
  orders: DispatchDay["private_orders"],
): DispatchRow {
  if (row.shift !== "private_tour" || !row.order_number) return row;
  if (row.location_ids.length || row.pickup_typed?.trim()) return row;
  const s = orders?.find(
    (o) => o.order_number === row.order_number,
  )?.pickup_suggest;
  if (!s) return row;
  if (s.location_id != null) return { ...row, location_ids: [s.location_id] };
  if (s.typed) return { ...row, pickup_typed: s.typed };
  return row;
}

export function cloneRows(rows: DispatchRow[]): DispatchRow[] {
  return rows.map(cloneRow);
}

/** 比较用的签名：显示用的名字、CCL 原文、id 不算；站点顺序不算。 */
export function rowKey(r: DispatchRow): string {
  return [
    r.shift,
    r.driver_hr_id,
    r.vehicle_id,
    r.manifest_id,
    r.guide_hr_id,
    r.bus_label,
    r.note,
    r.driver_typed_name,
    r.guide_typed_name,
    r.custom_tour_name,
    r.order_number ?? "",
    r.order_number_set_by_staff ? 1 : 0,
    r.seat_adjustment ?? 0,
    [...r.location_ids].sort((a, b) => a - b).join(","),
    r.pickup_typed ?? "",
    r.farm_out ? `fo${r.partner_id ?? ""}` : "",
    r.ccl_removed ? "cclx" : "",
    assistantSig(r),
  ].join("|");
}

/** Relay 助理在签名里：按要送的值算（没勾时选过的人不算改动）。 */
export function assistantSig(r: DispatchRow): string {
  const a = assistantPayload(r);
  return a.needs_assistant
    ? `as${a.assistant_hr_id ?? ""}:${a.assistant_typed_name ?? ""}`
    : "";
}

/** 「N unsaved changes」按行数、按内容配对（不按下标）。 */
export function countChanges(base: DispatchRow[], rows: DispatchRow[]): number {
  const pool = new Map<string, number>();
  for (const r of base) pool.set(rowKey(r), (pool.get(rowKey(r)) ?? 0) + 1);
  let now = 0;
  for (const r of rows) {
    const k = rowKey(r);
    const n = pool.get(k) ?? 0;
    if (n) pool.set(k, n - 1);
    else now++;
  }
  let before = 0;
  pool.forEach((n) => (before += n));
  return Math.max(now, before);
}

/** Farm out 车（G40）不要司机：算「有」，保存、Issues 都不再报没司机。 */
export function hasDriver(r: DispatchRow): boolean {
  return !!(r.farm_out || r.driver_hr_id || r.driver_typed_name);
}

export function isDriverGuide(r: DispatchRow): boolean {
  return !!r.guide_hr_id && r.guide_hr_id === r.driver_hr_id;
}

export function canRun(d: { assignments: string[] }, shift: string): boolean {
  const a = d.assignments || [];
  return !a.length || a.includes(META.shift_assignment[shift]);
}

// ── 日期：全程 'YYYY-MM-DD' 字符串，不碰 new Date(str)（按 UTC 解析会差一天） ──

const DOW = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const MON = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function parts(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m, d, dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

/** "Monday, October 5" */
export function fmtLong(iso: string): string {
  const p = parts(iso);
  return `${DOW[p.dow]}, ${MON[p.m - 1]} ${p.d}`;
}

/** "Mon, Oct 5" */
export function fmtShort(iso: string): string {
  const p = parts(iso);
  return `${DOW[p.dow].slice(0, 3)}, ${MON[p.m - 1].slice(0, 3)} ${p.d}`;
}

// ── 查表 ──

export type Lookup = ReturnType<typeof makeLookup>;

export function makeLookup(day: DispatchDay) {
  const drivers = new Map(day.drivers.map((d) => [d.id, d]));
  const vehicles = new Map(day.vehicles.map((v) => [v.id, v]));
  const locations = new Map(day.locations.map((l) => [l.id, l]));
  const guides = new Map(day.guides.map((g) => [g.id, g]));
  return {
    day,
    driver: (id: number | null) => (id ? (drivers.get(id) ?? null) : null),
    driverName: (id: number | null) =>
      id ? (drivers.get(id)?.name ?? "") : "",
    vehicle: (id: number | null) => (id ? (vehicles.get(id) ?? null) : null),
    locName: (id: number) => locations.get(id)?.name ?? "(removed hotel)",
    guide: (id: number | null) => (id ? (guides.get(id) ?? null) : null),
    /** 新加一台车时默认带的站点（返回新数组）。 */
    defaultStops: (shift: string, tourId: number | null) => [
      ...(day.sections.find(
        (s) => s.shift === shift && s.manifest_id === tourId,
      )?.default_location_ids ?? []),
    ],
  };
}

// ── 提示（只提示，不拦；判据同旧页面） ──

/** 同一块里这一行的司机还开了哪几台（别的）车。 */
export function alsoOnVans(
  rows: DispatchRow[],
  idx: number,
  L: Lookup,
): string[] {
  const row = rows[idx];
  if (!row.driver_hr_id) return [];
  const seen = new Set<number>();
  const out: string[] = [];
  rows.forEach((r, i) => {
    if (i === idx || secOf(r) !== secOf(row)) return;
    if (r.driver_hr_id !== row.driver_hr_id) return;
    if (!r.vehicle_id || r.vehicle_id === row.vehicle_id) return;
    if (seen.has(r.vehicle_id)) return;
    seen.add(r.vehicle_id);
    out.push(
      L.vehicle(r.vehicle_id)?.van_no ?? "a vehicle no longer in the pool",
    );
  });
  return out;
}

/**
 * Relay 助理的琥珀提示（只提示，不拦）。判据和英文原句照后端 `dispatch.assistant_warnings()`（migrate_v206），
 * 页面上没存也能马上看到，存后跟后端回包的一样：
 *  · is_driver：助理就是本车司机；
 *  · two_cars：同一轮（relay / relay_2）里这个人在另一台车上也是司机或助理。
 * 只比 HR 档案（手打名字不比，同名不等于同一个人）。
 * ⚠️ 这是后端 app/services/dispatch.py `assistant_warnings()` 的复刻：改规则或文字要前后端一起改
 * （da-test 的 relayAssistant 段按这些原句检查）。
 */
export function assistantWarnings(
  rows: DispatchRow[],
  idx: number,
  L: Lookup,
): { kind: "is_driver" | "two_cars"; text: string }[] {
  const row = rows[idx];
  const aid = assistantOf(row);
  if (!isRelay(row.shift) || aid == null) return [];
  const who = L.guide(aid)?.name || L.driverName(aid) || "The assistant";
  const out: { kind: "is_driver" | "two_cars"; text: string }[] = [];
  if (aid === row.driver_hr_id) {
    out.push({
      kind: "is_driver",
      text: `${who} is both the driver and the assistant of this car.`,
    });
  }
  const other = rows.some(
    (r, i) =>
      i !== idx &&
      r.shift === row.shift &&
      (r.driver_hr_id === aid || assistantOf(r) === aid),
  );
  if (other) {
    out.push({
      kind: "two_cars",
      text: `${who} is also on another vehicle in this round.`,
    });
  }
  return out;
}

/** 这台车勾了助理、从 HR 选了人 ⇒ 助理的 HR id；否则 null。 */
function assistantOf(r: DispatchRow): number | null {
  return isRelay(r.shift) && r.needs_assistant && !r.assistant_typed_name
    ? (r.assistant_hr_id ?? null)
    : null;
}

/** 同一块里这台车还被谁开着（只数有名有姓的司机）。 */
export function alsoDriving(
  rows: DispatchRow[],
  idx: number,
  L: Lookup,
): string[] {
  const row = rows[idx];
  if (!row.vehicle_id) return [];
  const seen = new Set<number>();
  const out: string[] = [];
  rows.forEach((r, i) => {
    if (i === idx || secOf(r) !== secOf(row)) return;
    if (r.vehicle_id !== row.vehicle_id) return;
    if (!r.driver_hr_id || r.driver_hr_id === row.driver_hr_id) return;
    if (seen.has(r.driver_hr_id)) return;
    seen.add(r.driver_hr_id);
    out.push(L.driverName(r.driver_hr_id) || "a driver no longer on the list");
  });
  return out;
}

/** 整行重复（同一块 + 同司机 + 同车）：{行下标: {key, n}}。 */
export function duplicateRows(
  rows: DispatchRow[],
): Map<number, { key: string; n: number }> {
  const key = (r: DispatchRow) =>
    `${secOf(r)}|${r.driver_hr_id}|${r.vehicle_id}`;
  const count = new Map<string, number>();
  for (const r of rows) {
    if (!r.driver_hr_id || !r.vehicle_id) continue;
    count.set(key(r), (count.get(key(r)) ?? 0) + 1);
  }
  const dup = new Map<number, { key: string; n: number }>();
  rows.forEach((r, i) => {
    if (!r.driver_hr_id || !r.vehicle_id) return;
    const n = count.get(key(r)) ?? 0;
    if (n > 1) dup.set(i, { key: key(r), n });
  });
  return dup;
}

export interface SectionStat {
  key: string;
  name: string;
  when: string;
  vans: number;
  hotels: number;
}

export interface RailIssue {
  title: string;
  detail: string;
  /** 点 Fix 滚到哪一行。 */
  idx?: number;
  /** 滚到那一行以后把光标放到哪一格（data-f）：缺司机 = driver。 */
  field?: string;
  /** 指不到某一行、只指得到某一块时：点 Fix 滚到这一块（data-sec）。 */
  sec?: string;
  /** 没排车的酒店名单（多于 4 家时收起）。 */
  names?: string[];
  namesKey?: string;
  /** G308：点 Fix 去 Send 标签的 Need a look 那一块。 */
  go?: "need-a-look";
  /** G308 补：点 Fix 打开这台 Farm out 车的客人名单（团 manifest_id + 车字母），光标放到第一个没选的酒店。 */
  farm?: { mid: number; label: string };
  /** G308 补：点 Fix 滚到页面上这一块（CSS 选择器，例如 Arrange seats 里的 Not on a bus）、闪黄。 */
  target?: string;
  /** 红的一条（CCL 去掉的车，后端 32）：红「!」、红标题，排在最上面。 */
  bad?: boolean;
}

export interface Analysis {
  sections: SectionStat[];
  issues: RailIssue[];
  /** issue box 副标题用：跟右栏同一份。 */
  missingTitles: string[];
  /**
   * Relay 没车停的酒店（Annie 2026-12-24「把relay里没有被选到但是有客人的酒店列出来提醒，用红色字体」）：
   * 轮次 → 「MGM (5)」名单，跟 Schedule check 那条同一份（relay-pull need_a_look、扣掉页面上没存的已加酒店）。
   * 只在有后端清单（relayNoCar）时有；没清单 = 空，卡上不显示。
   */
  relayNoCarNames: Record<string, string[]>;
  coverage: { shift: string; covered: number; total: number }[];
  driversUsed: number;
  dup: Map<number, { key: string; n: number }>;
  /**
   * 巴士团还没选 Shuttle 上车点：车的行号 → 这台车上的 Shuttle 客人数（车上「Add hotel」右边出提示）。
   * 按车（Annie 11-28「哪台车有shuttle就哪台车显示，没有的就不显示」，G388 preview 第 4 节）。
   */
  shuttleAsk: Map<number, ShuttleAsk>;
  /**
   * 巴士车「Add hotel」下拉里 Shuttle 站后面的人数（Annie 2026-12-25「shuttle如果有客人也要放数字在上面」）：
   * 车的行号 → 站（location_id）→ 这台车上在这个站上车的 Shuttle 客人数；没客人的站不写。
   */
  shuttleStopPax: Map<number, Map<number, number>>;
  /**
   * Morning Relay 每轮标题旁的 Left（Annie 2026-12-25「total hotels / assign / left」）：轮次 → 有客人、没车停的酒店家数，
   * 跟卡片红字「Hotels with guests but no relay car」同一份（扣掉页面上没存的已加酒店）。没有后端清单 = 没这一轮。
   */
  relayLeft: Record<string, number>;
  /** G388：团车字母的检查（2 台起缺字母 / 重复标红；Farm out 撞字母的说明）。 */
  letters: LetterCheck;
}

/**
 * Bus manifest 里每台车那一块的 Shuttle 客人（G388 / 92：按车提示）。id = 那一块的 bus.id（dispatch 行 id，
 * 存一次换一次，所以同时带字母兜底）；没上车的 Shuttle 客人不算（靠已有的「not on a bus」那条，preview Q1）。
 */
export type ShuttleByBus = Record<
  number,
  {
    id: number;
    label: string | null;
    pax: number;
    /**
     * Annie 2026-12-25「提醒shuttle需要选择的那个提示需要直接标出站点的名字」：这块 Shuttle 客人按上车点合的人数。
     * id = 订单上车点对上的 Pickup Locations id（G253 pickup_location_id）；对不上 = null，name 是订单原文。
     */
    stops?: { id: number | null; name: string; pax: number }[];
  }[]
>;

/** 一台车还没选的 Shuttle 站（提示 / Schedule check 用）：pax = 这些站的客人合计。 */
export interface ShuttleAsk {
  pax: number;
  stops: { id: number | null; name: string; pax: number }[];
}

/** 「St George – Main St (2), Page – Lake Powell Blvd (1)」；对不上 Pickup Locations 的写「OFFICE (1, not in Pickup Locations)」。 */
export function shuttleStopList(a: ShuttleAsk): string {
  return a.stops
    .map((x) =>
      x.id != null
        ? `${x.name} (${x.pax})`
        : x.name
          ? `${x.name} (${x.pax}, not in Pickup Locations)`
          : `No pickup on the order (${x.pax})`,
    )
    .join(", ");
}

/**
 * Shuttle 客人要不要提醒选上车点：看订单上车点（Annie 2026-11-05「是要看他们的上车点，也就是出发的location，
 * 只有这个location不属于vegas酒店，就要提醒」）。后端 G253 pickup_is_vegas：true（Vegas 酒店，如 TI）⇒ 不提醒；
 * false（外地 shuttle 站）、null（空 / OFFICE / 对不上）、旧后端没这个键 ⇒ 提醒（宁多不漏）。
 */
export function needsShuttlePickup(g: {
  pickup_is_vegas?: boolean | null;
}): boolean {
  return g.pickup_is_vegas !== true;
}

/** 右栏 Schedule check、顶部统计（同旧页面 render / renderRail 的口径）。 */
/**
 * shuttlePax：团（manifest_id）→ 当天 Bus manifest 每台车那一块要在 Shuttle 站上车的 Shuttle 客人数
 * （Shuttle 节里上车点不是 Vegas 酒店的，见 needsShuttlePickup）；没读到的团不提醒。
 */
/**
 * relayNoCar：轮次（relay / relay_2）→ relay-pull need_a_look 里「No relay car stops at this hotel in this round」的酒店
 * （置顶 94，Annie「94 全按推荐，动手」：按已保存的排车算，只含这一轮有客人的酒店，TI 上车的不在里面）。
 * 没给 = 读不到 / 后端没带 round ⇒ Schedule check 照旧按所有 Vegas 酒店算。
 */
export type RelayNoCar = Record<
  string,
  { location_id: number; name: string; pax: number }[]
>;

export function analyze(
  rows: DispatchRow[],
  L: Lookup,
  shuttlePax?: ShuttleByBus,
  relayNoCar?: RelayNoCar,
  /** G308：relay-pull need_a_look 有几单（读不到 = undefined，不提醒）。 */
  needLook?: number,
  /** G308 补：要座位表才算得出的（Farm out 车名单上没做完的、Not on a bus 的单），页面算好传进来，放在最后。 */
  farmOut?: RailIssue[],
): Analysis {
  const day = L.day;
  const sectionKey = (s: { shift: string; manifest_id: number | null }) =>
    secOf(s);
  const relayHotels: Record<string, Set<number>> = {};
  META.coverage_shifts.forEach((c) => (relayHotels[c] = new Set()));
  const usedDrivers = new Set<number>();
  const sections: SectionStat[] = day.sections.map((s) => {
    const key = sectionKey(s);
    const mine = rows.filter((r) => secOf(r) === key);
    const hotels = new Set<number>();
    // Private Tour 手填的酒店：按名字（不分大小写）另算，两台车手填同一家算一家。
    const typed = new Set<string>();
    for (const r of mine) {
      if (r.pickup_typed?.trim())
        typed.add(r.pickup_typed.trim().toLowerCase());
      if (r.driver_hr_id) usedDrivers.add(r.driver_hr_id);
      for (const l of r.location_ids) {
        hotels.add(l);
        relayHotels[r.shift]?.add(l);
      }
    }
    return {
      key,
      name: s.title,
      when: s.sub,
      vans: mine.length,
      hotels: hotels.size + typed.size,
    };
  });
  const byKey = new Map(sections.map((s) => [s.key, s]));
  const blockName = (r: DispatchRow) => byKey.get(secOf(r))?.name || r.shift;
  const covName = (c: string) => byKey.get(c)?.name || "the relay round";
  // Morning Relay 只接 Las Vegas 的酒店（Annie 2026-10-31「morning relay只放vegas的酒店，shuttle那些不要放进来」）：
  // 只算 is_tour_bus === true 的点；后端还没带 is_tour_bus（一个点都没有这个键）时照旧全算。
  // 勾了「Tour bus departure」的点（TI）不算：团车在那里直接上客（Annie 2026-10-31 选 A，11-01「动手」）。
  const vegasKnown = day.locations.some((l) => l.is_tour_bus !== undefined);
  const activeLocs = day.locations.filter(
    (l) =>
      l.active !== false &&
      (!vegasKnown || l.is_tour_bus === true) &&
      l.is_tour_departure !== true,
  );

  const issues: RailIssue[] = [];
  const noDrv = rows.flatMap((r, i) => (hasDriver(r) ? [] : [i]));
  if (noDrv.length) {
    issues.push({
      title:
        noDrv.length === 1
          ? "1 vehicle has no driver yet"
          : `${noDrv.length} vehicles have no driver yet`,
      detail:
        "Saving is fine. A vehicle with no driver is left out when you send.",
      idx: noDrv[0],
      field: "driver",
    });
  }

  const missingTitles: string[] = [];
  const relayNoCarNames: Record<string, string[]> = {};
  const relayLeft: Record<string, number> = {};
  META.coverage_shifts.forEach((c, i) => {
    // 标题旁的 Left（Annie 12-25 算酒店家数）：每轮都算（0 台车的轮也算），跟下面红字同一份。
    if (relayNoCar)
      relayLeft[c] = (relayNoCar[c] ?? []).filter(
        (h) => !relayHotels[c].has(h.location_id),
      ).length;
    // 后面几轮没车：按所有酒店算会把整张酒店表列出来（这一轮可能本来就不用），跳过；
    // 有后端那份清单（只含这一轮有客人的酒店）时照样列（G308：11-13 2nd Round 0 台车、13 位 West Rim 客人没提醒）。
    if (i > 0 && !byKey.get(c)?.vans && !relayNoCar) return;
    // 置顶 94：用后端那份清单（这一轮有客人、没车停的酒店，带人数「MGM (4)」）；页面上这一轮加了那家酒店（没存）先拿掉。
    const names = relayNoCar
      ? (relayNoCar[c] ?? [])
          .filter((h) => !relayHotels[c].has(h.location_id))
          .map((h) => `${h.name} (${h.pax})`)
      : activeLocs.filter((l) => !relayHotels[c].has(l.id)).map((l) => l.name);
    if (!names.length) return;
    if (relayNoCar) relayNoCarNames[c] = names;
    const title = `${names.length} hotel${names.length === 1 ? "" : "s"} with no ${covName(c)} vehicle`;
    missingTitles.push(title);
    issues.push({
      title,
      detail: relayNoCar
        ? "Only hotels with guests on this round's tours. Treasure Island is left out because the tours start there."
        : `Only ${covName(c)} counts here - each round is counted on its own, and the tours start from Treasure Island.`,
      names,
      namesKey: `missing:${c}`,
      // 红字（Annie 12-24）：有后端清单（有客人的酒店）时整条红；没清单时照旧琥珀。
      bad: relayNoCar ? true : undefined,
      sec: c,
    });
  });

  // Shuttle 上车点（Annie 2026-10-31，preview BewNcepgfaJMDPDMvo2Pdz v3 样子 1 + Schedule check；11-05 起上车点是 Vegas 酒店的客人不算，见 needsShuttlePickup）：这个团当天有要提醒的 Shuttle 客人、
  // 这个团哪台车都还没有 Shuttle 站（Pickup Locations 勾了 Shuttle 的点；G420 起只认 is_shuttle === true，Event 点不算，
  // 不然车上加个 Event 点会把提醒悄悄压掉）时提醒；默认第一台车，在别的车选了也算（不拦）。
  // 后端没带 is_tour_bus 时分不出 Shuttle 站，不提醒。
  const shuttleAsk = new Map<number, ShuttleAsk>();
  const shuttleStopPax = new Map<number, Map<number, number>>();
  if (vegasKnown && shuttlePax) {
    const shuttleStop = new Set(
      day.locations.filter((l) => l.is_shuttle === true).map((l) => l.id),
    );
    const locName = new Map(day.locations.map((l) => [l.id, l.name]));
    for (const s of day.sections) {
      if (s.shift !== META.bus_tour_shift || s.manifest_id == null) continue;
      const blocks = shuttlePax[s.manifest_id] ?? [];
      if (!blocks.some((b) => b.pax > 0)) continue;
      const key = sectionKey(s);
      const mine = rows.flatMap((r, i) =>
        secOf(r) === key && !r.farm_out ? [i] : [],
      );
      // 哪台车有 Shuttle 客人就提醒哪台：先按行 id 对（存好重读后对得上），对不上再按字母，一台车一块时就是它。
      for (const i of mine) {
        const r = rows[i];
        const block =
          blocks.find((b) => r.id != null && b.id === r.id) ??
          (r.bus_label
            ? blocks.find((b) => b.label === r.bus_label)
            : mine.length === 1 && blocks.length === 1
              ? blocks[0]
              : undefined);
        const pax = block?.pax ?? 0;
        if (pax <= 0) continue;
        // Annie 12-25「提示需要直接标出站点的名字」：按站列。对得上 Pickup Locations 的站：这台车没加这个站就列；
        // 对不上的（订单上车点空 / OFFICE / 不在 Pickup Locations）：照旧规则，这台车加了任何 Shuttle 站就不列。
        const stops = (block?.stops ?? [{ id: null, name: "", pax }]).map(
          (x) =>
            x.id != null && locName.has(x.id)
              ? { ...x, name: locName.get(x.id)! }
              : { ...x, id: null },
        );
        const counts = new Map<number, number>();
        for (const x of stops)
          if (x.id != null) counts.set(x.id, (counts.get(x.id) ?? 0) + x.pax);
        if (counts.size) shuttleStopPax.set(i, counts);
        const anyShuttle = r.location_ids.some((l) => shuttleStop.has(l));
        // 对得上、但不是 Shuttle 站的（如 Event 点）不列：提示只叫人加 Shuttle 站（is_shuttle === true，同上面 shuttleStop）。
        const missing = stops
          .filter((x) =>
            x.id != null
              ? shuttleStop.has(x.id) && !r.location_ids.includes(x.id)
              : !anyShuttle,
          )
          .sort(
            (a, b) =>
              Number(a.id == null) - Number(b.id == null) ||
              a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
          );
        if (!missing.length) continue;
        // 旧前端数据没带 stops：只有一条无名的，提示照旧只写人数。
        const ask: ShuttleAsk = {
          pax: missing.reduce((n, x) => n + x.pax, 0),
          stops: block?.stops ? missing : [],
        };
        shuttleAsk.set(i, ask);
        const n = ask.pax;
        const list = shuttleStopList(ask);
        issues.push({
          title: `${s.title}${r.bus_label ? ` · Bus ${r.bus_label}` : ""}: shuttle pick-up not chosen`,
          detail: list
            ? `${n} shuttle guest${n === 1 ? "" : "s"} on this bus: ${list} · pick ${ask.stops.length === 1 ? "this stop" : "these stops"} on this bus.`
            : `${n} shuttle guest${n === 1 ? "" : "s"} on this bus · pick a Shuttle stop on this bus.`,
          idx: i,
          field: "addstop",
        });
      }
    }
  }

  // G388：我们自己的车 2 台起缺字母 / 字母重复，一个团一条（后端同一句，保存会被拒）。只标不拦。
  const letters = checkBusLetters(
    rows,
    META.bus_tour_shift,
    META.bus_labels,
    (mid) => day.sections.find((s) => s.manifest_id === mid)?.title,
  );
  for (const x of letters.tours)
    issues.push({
      title: x.sentence,
      detail:
        "Saving is refused until each of our buses has its own letter. Farm out cars do not count.",
      idx: x.idx,
      field: "bus",
    });

  // G308（Annie「guide都没选，怎么all good？」「对，任何没有完成的都要标出来」）：车卡上「Needs …」的每一项都算一条，
  // 一台车一条，Fix 光标放到第一个没填的框。只标不拦。缺司机上面已经合成一条，这里不重复。
  rows.forEach((row, idx) => {
    if (row.farm_out) {
      if (row.partner_id == null)
        issues.push({
          title: `${blockName(row)}: a farmed-out bus has no partner`,
          detail: "Pick the partner company on that bus.",
          idx,
        });
      return;
    }
    const relay = isRelay(row.shift);
    const miss: [string, string][] = [];
    if (
      !relay &&
      !isDriverGuide(row) &&
      !row.guide_hr_id &&
      !row.guide_typed_name
    )
      miss.push(["guide", "guide"]);
    if (!row.vehicle_id) miss.push(["vehicle", "vehicle"]);
    // 大巴团不提醒酒店（92 样稿，Annie 选 A）；Shuttle 站另有上面那条按车的提醒。
    // Private Tour 手填了酒店（pickup_typed）也算有酒店。
    if (
      !row.location_ids.length &&
      !row.pickup_typed?.trim() &&
      row.shift !== META.bus_tour_shift
    )
      miss.push(["hotel", "addstop"]);
    if (!miss.length) return;
    const v = L.vehicle(row.vehicle_id);
    const drv = L.driverName(row.driver_hr_id);
    const who = row.bus_label
      ? `Bus ${row.bus_label}`
      : v
        ? `vehicle ${v.van_no}`
        : drv
          ? `${drv}’s vehicle`
          : "a vehicle";
    const what = miss.map((m) => m[0]);
    const needs = what.map((w) => `a ${w}`);
    issues.push({
      title: `${blockName(row)}: ${who} has no ${what.length > 1 ? `${what.slice(0, -1).join(", ")} or ${what[what.length - 1]}` : what[0]}`,
      detail:
        needs.length > 1
          ? `Needs ${needs.slice(0, -1).join(", ")} and ${needs[needs.length - 1]}.`
          : `Needs ${needs[0]}.`,
      idx,
      field: miss[0][1],
    });
  });

  if (needLook) {
    issues.push({
      title: `${needLook} order${needLook === 1 ? "" : "s"} in Need a look`,
      detail:
        "On the Send tab. These guests are not on any round yet - each one says why.",
      go: "need-a-look",
    });
  }

  const seen = new Set<string>();
  rows.forEach((row, idx) => {
    if (!row.driver_hr_id) return;
    const key = `${secOf(row)}:${row.driver_hr_id}`;
    if (seen.has(key)) return;
    const also = alsoOnVans(rows, idx, L);
    if (!also.length) return;
    const vans = [
      ...(row.vehicle_id
        ? [
            L.vehicle(row.vehicle_id)?.van_no ??
              "a vehicle no longer in the pool",
          ]
        : []),
      ...also,
    ];
    if (vans.length < 2) return;
    seen.add(key);
    issues.push({
      title: `${L.driverName(row.driver_hr_id) || "A driver no longer on the list"} is on ${vans.length} vehicles`,
      detail: `${blockName(row)} — ${vans.join(", ")}. Normal if they swap mid-run.`,
      idx,
    });
  });

  const seenVan = new Set<string>();
  rows.forEach((row, idx) => {
    if (!row.vehicle_id) return;
    const key = `${secOf(row)}:v${row.vehicle_id}`;
    if (seenVan.has(key)) return;
    const also = alsoDriving(rows, idx, L);
    if (!also.length) return;
    const names = [
      ...(row.driver_hr_id
        ? [L.driverName(row.driver_hr_id) || "a driver no longer on the list"]
        : []),
      ...also,
    ];
    if (names.length < 2) return;
    seenVan.add(key);
    issues.push({
      title: `${L.vehicle(row.vehicle_id)?.van_no ?? "That vehicle"} has ${names.length} drivers`,
      detail: `${blockName(row)} — ${names.join(", ")}. Normal if they share the vehicle.`,
      idx,
    });
  });

  const dup = duplicateRows(rows);
  const dupSeen = new Set<string>();
  rows.forEach((row, idx) => {
    const d = dup.get(idx);
    if (!d || dupSeen.has(d.key)) return;
    dupSeen.add(d.key);
    const v = L.vehicle(row.vehicle_id);
    issues.push({
      title: `${L.driverName(row.driver_hr_id) || "A driver no longer on the list"} is on ${v ? `vehicle ${v.van_no}` : "the same vehicle"} ${d.n === 2 ? "twice" : `${d.n} times`}`,
      detail: `${blockName(row)} — ${d.n === 2 ? "two rows" : `${d.n} rows`} with the same driver and the same vehicle. Merge the hotels into one row unless this is deliberate.`,
      idx,
    });
  });

  const sharedSeen = new Set<string>();
  rows.forEach((row, idx) => {
    if (row.shift !== META.bus_tour_shift) return;
    for (const l of row.location_ids) {
      const k = `${secOf(row)}:h${l}`;
      if (sharedSeen.has(k)) continue;
      const who = rows
        .filter((r) => secOf(r) === secOf(row) && r.location_ids.includes(l))
        .map(
          (r) => L.driverName(r.driver_hr_id) || "a vehicle with no driver yet",
        );
      if (who.length < 2) continue;
      sharedSeen.add(k);
      issues.push({
        title: `${L.locName(l)} is on ${who.length} vehicles`,
        detail: `${blockName(row)} — ${who.join(", ")}. Fine if both buses really stop there.`,
        idx,
      });
    }
  });

  if (day.orphans.length) {
    const n = day.orphans.length;
    issues.push({
      title: `${n} vehicle${n === 1 ? "" : "s"} on this day cannot be shown`,
      detail:
        "They belong to a tour that no longer has its own section. Saving this day will be refused until that is sorted out - ask Annie.",
    });
  }

  const badLic = new Set<number>();
  rows.forEach((row, idx) => {
    const d = L.driver(row.driver_hr_id);
    if (!d || badLic.has(d.id)) return;
    if (d.license_state === "expired") {
      badLic.add(d.id);
      issues.push({
        title: `${d.name}’s license has expired`,
        detail: "Shown for information. It does not block saving.",
        idx,
      });
    } else if (d.license_state === "soon") {
      badLic.add(d.id);
      issues.push({
        title: `${d.name}’s license expires in ${d.license_days} days${d.license_blocked ? ", before this day" : ""}`,
        detail: d.license_blocked
          ? "Pick another driver. It does not block saving."
          : "",
        idx,
      });
    }
  });

  const noGps = new Set<number>();
  rows.forEach((row, idx) => {
    const v = L.vehicle(row.vehicle_id);
    if (!v || v.has_tracking || noGps.has(v.id)) return;
    noGps.add(v.id);
    issues.push({
      // Annie 2026-11-03：没定位的车照发链接、客人照样签到，短信 / 邮件不提 live tracking（后端自动换字）；只标不拦。
      title: `${v.van_no} has no tracking`,
      detail:
        "Guests on it still get the link and can check in. The text doesn’t mention live tracking.",
      idx,
    });
  });

  if (farmOut) issues.push(...farmOut);

  // CCL 去掉、staff 还没删 / 换车号的车（Annie「在check list就要提示staff把车删掉或改其它车，因为CCL已经没有派这台车了」）：
  // 一台一条，排最上面，红字。Send to driver / guide 也挡（Q1 B，relay-panel）。
  const cclGone: RailIssue[] = [];
  rows.forEach((row, idx) => {
    if (!isCclRemoved(row)) return;
    const v = L.vehicle(row.vehicle_id);
    const who = row.bus_label
      ? `Bus ${row.bus_label}`
      : v
        ? `vehicle ${v.van_no}`
        : "a vehicle";
    cclGone.push({
      title: `CCL removed ${who} (${blockName(row)})`,
      detail:
        "CCL no longer sends this vehicle. Remove it or change it to another vehicle.",
      idx,
      bad: true,
    });
  });
  issues.unshift(...cclGone);

  return {
    sections,
    issues,
    missingTitles,
    relayNoCarNames,
    coverage: META.coverage_shifts.map((c) => ({
      shift: c,
      covered: activeLocs.filter((l) => relayHotels[c].has(l.id)).length,
      total: activeLocs.length,
    })),
    driversUsed: usedDrivers.size,
    shuttleAsk,
    shuttleStopPax,
    relayLeft,
    letters,
    dup,
  };
}

/**
 * CCL 改版里这一格空着 / 对不上（Annie Q3「用A吧」），而且存着的有值 ⇒ 返回 CCL 原文和存着的那个值（名字 / 车号）。
 * 存着的也是空的：返回 null，照旧显示「CCL wrote … - pick …」。
 */
export function cclUnmatchedKept(
  r: DispatchRow,
  field: string,
  L: Lookup,
): { ccl_text: string; kept: string } | null {
  const u = r.ccl_unmatched?.find((x) => x.field === field);
  if (!u) return null;
  const kept = fieldShown(r, field, L);
  return kept ? { ccl_text: (u.ccl_text ?? "").trim(), kept } : null;
}

/** 框里现在显示的名字 / 车号（司机 / 导游 / 车）；空着 = null。 */
export function fieldShown(
  r: DispatchRow,
  field: string,
  L: Lookup,
): string | null {
  if (field === "driver")
    return (
      r.driver_typed_name ||
      (r.driver_hr_id ? L.driverName(r.driver_hr_id) || null : null)
    );
  if (field === "guide")
    return (
      r.guide_typed_name ||
      (r.guide_hr_id
        ? (L.guide(r.guide_hr_id)?.name ??
          (L.driverName(r.guide_hr_id) || null))
        : null)
    );
  if (field === "vehicle") return L.vehicle(r.vehicle_id)?.van_no ?? null;
  return null;
}

/** 这一天 CCL 预填后还有几个名字没对上（手填的不算）。 */
export function unmatchedNames(rows: DispatchRow[]): number {
  let miss = 0;
  for (const r of rows) {
    if (!hasDriver(r)) miss++;
    if (
      r.ccl &&
      r.ccl.guide_text &&
      !r.ccl.is_driver_guide &&
      !r.guide_hr_id &&
      !r.guide_typed_name
    )
      miss++;
  }
  return miss;
}
