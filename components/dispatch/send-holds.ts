import type { DispatchDay, DispatchRow } from "@/types";

import { META, countChanges, unitOf } from "./config";

/**
 * Send 页「没存只挡自己那个团 / 那一轮」（Annie 2026-12-22 认定是 bug，方案 A「dispatch同意推荐，动手」）：
 * 以前 Assign 上任何一处没存，Send 页所有发送键都灰。现在按存的单元（unitOf：Morning Relay 一个、每个巴士团一个、
 * Private Tour 一个）算哪些没存，每个发送入口只看它涉及的单元：
 * - Morning Relay 1st / 2nd Round：Morning Relay 单元 + 这一轮客人所属的团（一轮里有好几个团，任何一个没存这一轮就灰）；
 * - Tour bus pick up 每个团：只看这个团；
 * - Send to drivers / guides：按人，这个人开的车（assignment_id 对已存的行）在没存的单元里就不能勾，别人照发。
 * 数据从哪来：base（上次读 / 存好的排车）vs rows（页面上正在改的），按单元比（同各单元 Save 键的「Unsaved changes」）。
 * 后端不用改：发送读的都是已存的排车。
 */
export interface UnsavedUnit {
  /** unitOf 的键：relay / tour:<manifest_id> / private_tour …… */
  unit: string;
  /** 给 staff 看的名字（英文）：Morning Relay、West Rim Bus Tour、Private Tour。 */
  name: string;
  /** 巴士团的 manifest_id；别的单元 null。 */
  manifestId: number | null;
  /** 这个单元已存的行 id（= 后端 driver / guide notice 的 assignment_id）。 */
  rowIds: number[];
  /** 拿来对团名的名字（小写、去空格）：节标题、团的 display_name、手填团名。 */
  names: string[];
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** 单元给 staff 看的名字。 */
function unitName(
  unit: string,
  day: Pick<DispatchDay, "sections" | "tours"> | null,
  rows: DispatchRow[],
): string {
  if (unit === "relay") return "Morning Relay";
  if (unit.startsWith("tour:")) {
    const id = Number(unit.slice(5));
    const sec = day?.sections.find(
      (s) => s.shift === META.bus_tour_shift && s.manifest_id === id,
    );
    if (sec?.title) return sec.title;
    const tour = day?.tours.find((t) => t.id === id);
    if (tour?.display_name) return tour.display_name;
    const typed = rows.find((r) => unitOf(r) === unit)?.custom_tour_name;
    return typed?.trim() || (Number.isFinite(id) ? `Tour #${id}` : "Bus Tour");
  }
  const sec = day?.sections.find((s) => s.shift === unit);
  return (
    sec?.title ||
    META.assignment_labels[META.shift_assignment[unit] ?? ""] ||
    unit
  );
}

/** 哪些单元和已存的不一样（rows 已去掉补开的空车，同 unsaved）。 */
export function unsavedUnits(
  base: DispatchRow[],
  rows: DispatchRow[],
  day: Pick<DispatchDay, "sections" | "tours"> | null,
): UnsavedUnit[] {
  const order: string[] = [];
  for (const r of [...base, ...rows]) {
    const u = unitOf(r);
    if (!order.includes(u)) order.push(u);
  }
  const out: UnsavedUnit[] = [];
  for (const unit of order) {
    const was = base.filter((r) => unitOf(r) === unit);
    const now = rows.filter((r) => unitOf(r) === unit);
    if (countChanges(was, now) === 0) continue;
    const name = unitName(unit, day, rows);
    const mid = unit.startsWith("tour:") ? Number(unit.slice(5)) : NaN;
    const manifestId = Number.isFinite(mid) ? mid : null;
    const names = new Set<string>([norm(name)]);
    if (manifestId !== null) {
      const t = day?.tours.find((x) => x.id === manifestId);
      if (t) names.add(norm(t.display_name));
    }
    for (const r of [...was, ...now])
      if (r.custom_tour_name?.trim()) names.add(norm(r.custom_tour_name));
    names.delete("");
    out.push({
      unit,
      name,
      manifestId,
      rowIds: was.map((r) => r.id).filter((x): x is number => x != null),
      names: [...names],
    });
  }
  return out;
}

/** 一个发送入口涉及什么（有什么就对什么，对上一样就算）。 */
export interface SendScope {
  /** 用到 Morning Relay 的车（1st / 2nd Round、开 relay 车的司机）。 */
  relay?: boolean;
  /** 已存的排车行 id（driver / guide notice 的 assignment_id、relay-pull 的 car.id）。 */
  assignmentIds?: (number | null | undefined)[];
  manifestIds?: (number | null | undefined)[];
  /** 团名（旧数据没 id 时对名字）。 */
  tourNames?: (string | null | undefined)[];
  /** 班次（private_tour 等按班次存的单元）。 */
  shifts?: (string | null | undefined)[];
}

/** 这个入口被哪些没存的单元挡住。 */
export function heldBy(units: UnsavedUnit[], s: SendScope): UnsavedUnit[] {
  if (!units.length) return [];
  const ids = new Set((s.assignmentIds ?? []).filter((x) => x != null));
  const mids = new Set((s.manifestIds ?? []).filter((x) => x != null));
  const names = new Set((s.tourNames ?? []).map(norm).filter(Boolean));
  const shifts = new Set((s.shifts ?? []).filter(Boolean));
  return units.filter(
    (u) =>
      (u.unit === "relay" && !!s.relay) ||
      u.rowIds.some((id) => ids.has(id)) ||
      (u.manifestId !== null && mids.has(u.manifestId)) ||
      (u.unit !== "relay" &&
        !u.unit.startsWith("tour:") &&
        shifts.has(u.unit)) ||
      u.names.some((n) => names.has(n)),
  );
}

/** 「A」「A and B」「A, B and C」。 */
export function nameList(units: UnsavedUnit[]): string {
  const n = units.map((u) => u.name);
  return n.length < 2
    ? (n[0] ?? "")
    : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

/** 被挡的发送键旁边的红字。 */
export function holdText(units: UnsavedUnit[]): string {
  const one = units.length === 1;
  return `${nameList(units)} ${one ? "has" : "have"} unsaved changes — save ${one ? "it" : "them"} in Assign before sending this.`;
}

/** 司机 / 导游名单里不能勾的那一行（Can text? 一格）。 */
export function holdPersonText(units: UnsavedUnit[]): string {
  return `Not until ${nameList(units)} is saved in Assign`;
}

/** 一位司机 / 导游的车 → 涉及什么。有 assignment_id 只对行（最准）；旧后端没有就按班次 / 团名。 */
export function personScope(
  cars: {
    assignment_id?: number | null;
    shift?: string;
    tour?: string | null;
  }[],
): SendScope {
  const s: Required<SendScope> = {
    relay: false,
    assignmentIds: [],
    manifestIds: [],
    tourNames: [],
    shifts: [],
  };
  for (const c of cars) {
    if (typeof c.assignment_id === "number") {
      s.assignmentIds.push(c.assignment_id);
      continue;
    }
    if (c.shift && META.relay_shifts.includes(c.shift)) {
      s.relay = true;
      continue;
    }
    if (c.shift && c.shift !== META.bus_tour_shift) s.shifts.push(c.shift);
    s.tourNames.push(c.tour);
  }
  return s;
}
