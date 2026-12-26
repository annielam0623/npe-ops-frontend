import type { DispatchRow, DispatchSeating } from "@/types";
import { isCclRemoved } from "@/lib/ccl-removed";
import { RELAY_REASON_NO_CAR, type RelayPull } from "@/lib/dispatch-api";
import { META, isRelay, secOf, type Lookup, type RailIssue } from "./config";

/**
 * ⑦ Not enough seats (Annie 2026-11-27「QS1选A，动手」, preview J1z29Ssgx412iBfzsToeyC v3): a Bus car with more
 * guests than seats gets an amber line on the card + an amber Schedule check item. Warn only, sending is not blocked.
 * - Seats: the vehicle picked on the page now (Vehicles seat count) + this day's seat adjustment, min 1
 *   (same as bus-windows.ts assignedCapacities / backend tour_manifest.py:2177). No seat count = no line.
 * - Guests: the saved seating (GET /api/dispatch/seating), matched by the saved row's Bus letter. G432 (Annie 2026-12-09):
 *   seats used, not head count — tour guests + max(outbound shuttle, inbound shuttle), same as Bus manifest BUS SEATS USED.
 *   Lettered: the bus `seats_used`; single bus: the tour `seats_used` (the bus one is 0 there). Old backend ⇒ `pax`.
 * - Bus cars only (no Morning Relay), not Farm out cars (no seat limit).
 * Add seats (Annie 2026-12-22「当客人的数量达到我们设置的seats的数字但还没有超过caps的数字的时候，提醒staff调整+-来装客人」,
 * Q1 A「Caps 刚好坐满不提醒，动手」, preview TbAEXEeUz3mV69ayEQ82Xd v1797965448-9a4b): the vehicle has Caps and
 * seats today < guests ≤ Caps ⇒ kind "add" (amber "Add seats: …", + gets an amber ring). More than Caps, or no Caps ⇒
 * kind "short", the "Not enough seats" text above, word for word. One of the two per car. Warn only.
 */
export interface SeatShort {
  /** "add" = fits if staff press + up to Caps; "short" = doesn't fit (no Caps, or more than Caps). */
  kind: "add" | "short";
  /** Caps of the vehicle (null = not set). */
  caps: number | null;
  seats: number;
  /** Seats the guests take (G432 seat count, see above): shown as "N seats needed" (Annie 2026-12-09 text A). */
  needed: number;
  short: number;
  /** Another Bus of the same tour with room for all of them (the one with most free seats); null = none. */
  to: { label: string; free: number } | null;
}

const s = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function seatShortByIdx(
  rows: DispatchRow[],
  base: DispatchRow[],
  seating: DispatchSeating | null,
  L: Lookup,
): Map<number, SeatShort> {
  const out = new Map<number, SeatShort>();
  if (!seating || seating.run_date !== L.day.run_date) return out;
  // Each Bus car: seats now + guests in the saved seating.
  const info = rows.map((r) => {
    // CCL removed (red) cars only show the red; they are not a place to move guests either.
    if (
      r.shift !== META.bus_tour_shift ||
      r.farm_out ||
      r.id == null ||
      isCclRemoved(r)
    )
      return null;
    const t = seating.tours.find((x) => x.manifest_id === r.manifest_id);
    if (!t?.uploaded || (t.mode !== "single" && t.mode !== "lettered"))
      return null;
    const saved = base.find((b) => b.id === r.id);
    if (!saved) return null;
    const bus =
      t.mode === "single"
        ? t.buses.length === 1
          ? t.buses[0]
          : undefined
        : t.buses.find((b) => b.label != null && b.label === saved.bus_label);
    if (!bus || bus.farm_out) return null;
    const veh = L.vehicle(r.vehicle_id);
    const v = veh?.seats;
    if (v == null) return null;
    const seats = Math.max(1, v + (r.seat_adjustment ?? 0));
    const used =
      t.mode === "single"
        ? (t.seats_used ?? t.pax_ours ?? t.pax)
        : (bus.seats_used ?? bus.pax);
    return {
      sec: secOf(r),
      label: bus.label,
      seats,
      needed: used,
      caps: veh?.caps ?? null,
    };
  });
  info.forEach((a, i) => {
    if (!a || a.needed <= a.seats) return;
    const short = a.needed - a.seats;
    let to: SeatShort["to"] = null;
    info.forEach((b, j) => {
      if (!b || j === i || b.sec !== a.sec || b.label == null) return;
      const free = b.seats - b.needed;
      if (free >= short && (!to || free > to.free))
        to = { label: b.label, free };
    });
    const kind = a.caps != null && a.needed <= a.caps ? "add" : "short";
    out.set(i, {
      kind,
      caps: a.caps,
      seats: a.seats,
      needed: a.needed,
      short,
      to,
    });
  });
  return out;
}

/** Card line, first sentence (bold). */
export function seatShortTitle(x: SeatShort): string {
  if (x.kind === "add")
    return `Add seats: ${s(x.seats, "seat")}, ${s(x.needed, "seat")} needed — ${x.short} short. This vehicle can take up to ${x.caps} (Caps).`;
  return `Not enough seats: ${s(x.seats, "seat")}, ${s(x.needed, "seat")} needed — ${x.short} short.`;
}

/** Card line, the suggestion. */
export function seatShortHint(x: SeatShort): string {
  if (x.kind === "add")
    return `Click + under Seats to add ${s(x.short, "seat")} for today, then Save.`;
  return x.to
    ? `Move ${s(x.short, "guest")} to Bus ${x.to.label} (${s(x.to.free, "seat")} free) in Arrange seats, or change to a vehicle with at least ${x.needed} seats.`
    : `Change to a vehicle with at least ${x.needed} seats, or add a bus.`;
}

/** Schedule check items (amber), Fix › goes to the card. */
export function seatShortIssues(
  short: Map<number, SeatShort>,
  rows: DispatchRow[],
  L: Lookup,
): RailIssue[] {
  return [...short.entries()].map(([i, x]) => {
    const r = rows[i];
    const sec = L.day.sections.find((z) => secOf(z) === secOf(r));
    const van = L.vehicle(r.vehicle_id)?.van_no;
    const bus = r.bus_label ? `Bus ${r.bus_label}` : `Bus #${van ?? "?"}`;
    if (x.kind === "add")
      return {
        title: `${sec?.title ?? "Bus tour"}: ${bus} needs ${s(x.short, "more seat")}`,
        detail: `${s(x.needed, "seat")} needed, ${s(x.seats, "seat")}. Click + under Seats to add ${x.short} (Caps ${x.caps}).`,
        idx: i,
      };
    return {
      title: `${sec?.title ?? "Bus tour"}: ${bus} is ${s(x.short, "seat")} short`,
      detail: `${s(x.needed, "seat")} needed, ${s(x.seats, "seat")}. ${
        x.to
          ? `Move ${s(x.short, "guest")} to Bus ${x.to.label} or change to a bigger vehicle.`
          : "Change to a bigger vehicle or add a bus."
      }`,
      idx: i,
    };
  });
}

/**
 * Morning Relay 座位提醒（Annie 12-11「A 动手」，preview Ltn97mLqT8NYqnBqtBCY2s v1 ④ 12 条）：relay 车这一轮要接的客人
 * 比座位多 ⇒ 卡上琥珀框 + Schedule check 琥珀一条，只提醒，照样能存能发（一台车可能跑两趟）。
 * - 客人 = relay-pull（Main manifest → 已存的排车 → 后端 split()）给这台车（car.id = 行 id）这一轮的 guests 人数之和，
 *   人数空着的单算 1；Farm out 的不管（Annie 12-11「不用管farm out的」）。两轮各算各的（每轮一行）。
 *   同一轮两台车共用一家酒店：split() 把这家客人全给一台，照它算（跟司机名单一样）。TI / Need a look 不在车上，不算。
 * - 座位 = 页面上现在选的车 + 当天调整，最少 1；没座位数 = 不出（同 Bus）。
 * - 这张卡的酒店改了没存、新加没存的车：不出（客人数是按已存的排车算的，宁可不出也不出错数）。
 */
export interface RelaySeatShort {
  seats: number;
  guests: number;
  short: number;
}

/** relay-pull ⇒ 每台 relay 车（行 id）这一轮的客人数。 */
export function relayGuestCounts(pull: RelayPull): Map<number, number> {
  const out = new Map<number, number>();
  for (const [round, blocks] of Object.entries(pull.rounds ?? {})) {
    if (!isRelay(round)) continue;
    for (const b of blocks) {
      if (b.car.id == null) continue;
      const n = b.guests.reduce((t, g) => t + (g.pax ?? 1), 0);
      out.set(b.car.id, (out.get(b.car.id) ?? 0) + n);
    }
  }
  return out;
}

const sameStops = (a: number[], b: number[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** relay-pull ⇒ 每台 relay 车（行 id）这一轮每家酒店（location_id）的客人数；认不出酒店的客人（location_id 空）只算总数。 */
export function relayHotelCounts(
  pull: RelayPull,
): Map<number, Map<number, number>> {
  const out = new Map<number, Map<number, number>>();
  for (const [round, blocks] of Object.entries(pull.rounds ?? {})) {
    if (!isRelay(round)) continue;
    for (const b of blocks) {
      if (b.car.id == null) continue;
      const m = out.get(b.car.id) ?? new Map<number, number>();
      out.set(b.car.id, m);
      for (const g of b.guests) {
        if (g.location_id == null) continue;
        m.set(g.location_id, (m.get(g.location_id) ?? 0) + (g.pax ?? 1));
      }
    }
  }
  return out;
}

/**
 * 每轮有客人、没车停的酒店（Annie 12-24 红字）：need_a_look 里 reason =「No relay car stops at this hotel in this round」、带 round 的，
 * 按酒店（location_id）合人数，A–Z。名字用后端的 hotel（官方酒店名），没有就用订单上车点。Send 每轮上面的红框用。
 */
export function relayNoCarByRound(
  pull: RelayPull,
): Record<string, { location_id: number; name: string; pax: number }[]> {
  const out: Record<
    string,
    { location_id: number; name: string; pax: number }[]
  > = {};
  for (const g of pull.need_a_look ?? []) {
    if (g.reason !== RELAY_REASON_NO_CAR || !g.round) continue;
    if (g.location_id == null) continue;
    const hs = (out[g.round] ??= []);
    const h = hs.find((x) => x.location_id === g.location_id);
    if (h) h.pax += g.pax ?? 1;
    else
      hs.push({
        location_id: g.location_id,
        name: g.hotel || g.pickup_location,
        pax: g.pax ?? 1,
      });
  }
  for (const hs of Object.values(out))
    hs.sort((a, b) =>
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
    );
  return out;
}

/**
 * Relay「Add hotel」下拉的人数（Annie 2026-12-24「你可以在下拉菜单里的酒店后面也带上人数么」，preview v2）：
 * 轮次 → 酒店（location_id）→ 这一轮在这家酒店的客人数 = 车上的（rounds[轮次] 每台车 guests）+ 没车停的
 * （need_a_look「No relay car stops…」带 round）。跟车 chip、红字行同一次 relay-pull。人数空着的单算 1；
 * 认不出酒店的、别的原因进 Need a look 的（没接客时间等）不算。
 */
export function relayRoundHotelPax(
  pull: RelayPull,
): Map<string, Map<number, number>> {
  const out = new Map<string, Map<number, number>>();
  const add = (round: string, loc: number | null | undefined, n: number) => {
    if (loc == null) return;
    const m = out.get(round) ?? new Map<number, number>();
    out.set(round, m);
    m.set(loc, (m.get(loc) ?? 0) + n);
  };
  for (const [round, blocks] of Object.entries(pull.rounds ?? {})) {
    if (!isRelay(round)) continue;
    out.set(round, out.get(round) ?? new Map<number, number>());
    for (const b of blocks)
      for (const g of b.guests) add(round, g.location_id, g.pax ?? 1);
  }
  for (const g of pull.need_a_look ?? [])
    if (g.reason === RELAY_REASON_NO_CAR && g.round && isRelay(g.round))
      add(g.round, g.location_id, g.pax ?? 1);
  return out;
}

/**
 * Morning Relay 填位（Annie 12-13「动手」，preview NUv3d4u5xznXjesDSYQrkt v1797148108-484f）：每台 relay 车常显
 * 「N guests · N seats · N free / Full / N short」，每家酒店 chip 带这家这一轮的人数。规则同上面的座位提醒：
 * - guests：只有页面上的酒店、轮次跟上次存的一样，且 relay-pull 里有这台车（后端每台 relay 车都给一块，没客人 = 0）才给；
 *   酒店 / 轮次改了没存 ⇒ guests null + stale（灰字「Save to update guests」）；读不到 relay-pull / 新车没存过 ⇒ guests null。
 * - seats：页面上现在选的车 + 当天调整，最少 1（换车马上跟）；没选车 = "none"，车没座位数 = "unset"。
 * - 没酒店、Farm out、CCL 去掉的车：不出。
 */
export interface RelayFill {
  guests: number | null;
  seats: number | "unset" | "none";
  stale: boolean;
  /** guests 有数时每家酒店的人数；没有这家 = 0。 */
  hotels: Map<number, number> | null;
}

export function relayFillByIdx(
  rows: DispatchRow[],
  base: DispatchRow[],
  counts: Map<number, number> | null,
  hotels: Map<number, Map<number, number>> | null,
  L: Lookup,
): Map<number, RelayFill> {
  const out = new Map<number, RelayFill>();
  rows.forEach((r, i) => {
    if (!isRelay(r.shift) || r.farm_out || isCclRemoved(r)) return;
    if (!r.location_ids.length) return;
    const v = r.vehicle_id == null ? undefined : L.vehicle(r.vehicle_id);
    const seats: RelayFill["seats"] = !v
      ? "none"
      : v.seats == null
        ? "unset"
        : Math.max(1, v.seats + (r.seat_adjustment ?? 0));
    const saved = r.id == null ? undefined : base.find((b) => b.id === r.id);
    const stale =
      !!saved &&
      (saved.shift !== r.shift ||
        !sameStops(r.location_ids, saved.location_ids));
    const guests =
      saved && !stale && counts && r.id != null
        ? (counts.get(r.id) ?? null)
        : null;
    out.set(i, {
      guests,
      seats,
      stale,
      hotels:
        guests == null || r.id == null
          ? null
          : (hotels?.get(r.id) ?? new Map<number, number>()),
    });
  });
  return out;
}

/** 填位那一行的状态：room / full / short（有人数也有座位数）；其他 = info（只显示知道的）。 */
export function relayFillState(
  f: RelayFill,
): "room" | "full" | "short" | "info" {
  if (f.guests == null || typeof f.seats !== "number") return "info";
  return f.guests < f.seats ? "room" : f.guests === f.seats ? "full" : "short";
}

export const plural = s;

export function relaySeatShortByIdx(
  rows: DispatchRow[],
  base: DispatchRow[],
  counts: Map<number, number> | null,
  L: Lookup,
): Map<number, RelaySeatShort> {
  const out = new Map<number, RelaySeatShort>();
  if (!counts) return out;
  rows.forEach((r, i) => {
    if (!isRelay(r.shift) || r.id == null || r.farm_out || isCclRemoved(r))
      return;
    const saved = base.find((b) => b.id === r.id);
    if (!saved || saved.shift !== r.shift) return;
    if (!sameStops(r.location_ids, saved.location_ids)) return;
    const guests = counts.get(r.id);
    if (guests == null) return;
    const v = L.vehicle(r.vehicle_id)?.seats;
    if (v == null) return;
    const seats = Math.max(1, v + (r.seat_adjustment ?? 0));
    if (guests > seats) out.set(i, { seats, guests, short: guests - seats });
  });
  return out;
}

/** 卡上琥珀框第 1 句（粗）。 */
export function relaySeatShortTitle(x: RelaySeatShort): string {
  return `Not enough seats: ${s(x.seats, "seat")}, ${s(x.guests, "guest")} at these hotels — ${x.short} short.`;
}

/** 卡上琥珀框第 2 句。 */
export function relaySeatShortHint(x: RelaySeatShort): string {
  return `Fine if this car makes two trips. If not, move a hotel to another relay car in this round, or change to a vehicle with at least ${s(x.guests, "seat")}.`;
}

/** Schedule check（琥珀），Fix › 到那张卡。 */
export function relaySeatShortIssues(
  short: Map<number, RelaySeatShort>,
  rows: DispatchRow[],
  L: Lookup,
): RailIssue[] {
  return [...short.entries()].map(([i, x]) => {
    const r = rows[i];
    const round = META.round_names[r.shift] ?? r.shift;
    const van = L.vehicle(r.vehicle_id)?.van_no ?? "?";
    return {
      title: `${round}: #${van} is ${s(x.short, "seat")} short`,
      detail: `${s(x.guests, "guest")} at its hotels, ${s(x.seats, "seat")}. Fine if it makes two trips; if not, move a hotel to another car or change to a bigger vehicle.`,
      idx: i,
    };
  });
}
