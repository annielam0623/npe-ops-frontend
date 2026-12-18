/**
 * Bus Manifest 没存的换车：客人先挪到新车那一节，前端在那一节里排（同后端 tour_manifest._sections 的节内顺序）。
 * 纯逻辑，不依赖 React（checks/headless/guest-order-unit.mjs 直接测）。
 */
import type {
  ManifestGuest,
  ManifestSection,
} from "../../types/dispatch-manifest";

/** 「7:15 AM」→ 分钟（读不懂排最后）。 */
function minutesOf(t: string): number {
  const m = /^\s*(\d{1,2}):(\d{2})\s*([AP]M)?/i.exec(t ?? "");
  if (!m) return 24 * 60;
  const ap = m[3]?.toUpperCase();
  // 带 AM / PM：12 AM = 0 点、12 PM = 12 点；不带就当 24 小时。
  const h = ap ? (Number(m[1]) % 12) + (ap === "PM" ? 12 : 0) : Number(m[1]);
  return h * 60 + Number(m[2]);
}

const low = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const cmp = (a: string | number, b: string | number) =>
  a < b ? -1 : a > b ? 1 : 0;
type Key = (string | number)[];
const cmpKey = (a: Key, b: Key) => {
  for (let i = 0; i < a.length; i++) {
    const c = cmp(a[i], b[i]);
    if (c) return c;
  }
  return 0;
};

/**
 * 团的节：同后端 _lunch_order()（12-18 B6，Annie「按照last name的order来排列」）——last name（空用 first）→ first name → 单号，
 * 不分大小写；同一单的几行（往返）按这一单第一行的键排、挨着，再按行序稳定。
 */
function tourKey(g: ManifestGuest): Key {
  const last = low(g.last_name);
  const first = low(g.first_name);
  return [last || first, first, g.order_number ?? ""];
}

/**
 * shuttle 节（outbound / inbound）：照旧（Annie「shuttle 还是按照原来的规则」，同后端 _sections）——
 * 接客时间 → 酒店 → 没有 first name 的排后 → first name → last name → 行序。
 */
function shuttleKey(g: ManifestGuest): Key {
  return [
    minutesOf(g.pickup_time),
    low(g.pickup_location),
    low(g.first_name) ? 0 : 1,
    low(g.first_name),
    low(g.last_name),
  ];
}

/**
 * 没存的换车（挪到新车的那一节里重排）用；存了以后照后端给的顺序。最后按 row_no（没有就按原来位置）稳定。
 */
export function sortGuests(
  guests: ManifestGuest[],
  kind: ManifestSection["kind"],
): ManifestGuest[] {
  const rows = guests.map((g, i) => ({ g, i, r: g.row_no ?? i }));
  if (kind !== "tour") {
    return rows
      .sort(
        (a, b) =>
          cmpKey(shuttleKey(a.g), shuttleKey(b.g)) || a.r - b.r || a.i - b.i,
      )
      .map((x) => x.g);
  }
  const keys = new Map<string, Key>();
  for (const g of guests)
    if (!keys.has(g.order_number)) keys.set(g.order_number, tourKey(g));
  return rows
    .sort(
      (a, b) =>
        cmpKey(keys.get(a.g.order_number)!, keys.get(b.g.order_number)!) ||
        a.r - b.r ||
        a.i - b.i,
    )
    .map((x) => x.g);
}
