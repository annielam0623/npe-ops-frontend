import type { DispatchRow } from "@/types";

import { isAutoWindow } from "./bus-windows";
import {
  type Lookup,
  META,
  assistantSig,
  isDriverGuide,
  isRelay,
  rowKey,
  secOf,
  unitOf,
} from "./config";
import type { UnsavedUnit } from "./send-holds";

/**
 * 没存的车逐台列出、跳过去（Annie 2026-12-22「你还不如点击back to assign的页面上那台车有问题就直接跳转到哪台车，
 * 然后指导staff如果修改」→「理解完全正确」→ v3「红框用粗一点的，动手」，preview LWA9isS8xyDWjVsj6FEwog）。
 *
 * 数据从哪来：页面上的 rows 对 base（上次读 / 存好的排车），按行 id 一台对一台比——跟 send-holds 的团名单是同一份数据，
 * 只在已经算出没存的单元（unsavedUnits）里比，所以「团没存 ⇔ 至少列出一台」。存不上的原因：saveUnit 存失败时
 * 后端 400 detail 开头的「Row N:」按当次送去的车单对成那台车（RowError）。
 * 到哪去：只用来显示和跳转（Send 黄条的车链接、红字里的团名链接、Assign 车卡的说明行），不存、不发任何东西。
 */

/** 改了哪一项（给 staff 看的英文，按 rowKey 的字段归类；只说改了哪项，不写旧值 → 新值）。 */
export type ChangeItem =
  | "driver"
  | "vehicle"
  | "guide"
  | "bus letter"
  | "seats"
  | "assistant"
  | "farm out"
  | "order number"
  | "tour"
  | "hotels"
  | "note";

/** 每一项改动对应车卡里的哪一格（vehicle-row 的 data-f），跳过去时光标放在改过的第一格。 */
const FIELD_OF: Record<ChangeItem, string | undefined> = {
  driver: "driver",
  vehicle: "vehicle",
  guide: "guide",
  "bus letter": "bus",
  seats: "seats",
  assistant: "assistant",
  "farm out": undefined,
  "order number": "order",
  tour: "tour",
  hotels: "addstop",
  note: "note",
};

/** 存不上的那台车（saveUnit 存失败时按 Row N 对出来，存在单元上）。 */
export interface RowError {
  /** 那台车存过的 id；新车 null。 */
  id: number | null;
  /** 新车（id null）：它是这个单元第几台新车（从 0 数，按当时送去的车单）。存过的车 null。 */
  newOrd: number | null;
  /** 后端原话去掉「Row N:」。 */
  text: string;
}

/** 后端 400 detail「Row 2: Bus B can take at most 56 seats (Caps). Lower it with −.」→ 第几台（从 1 数）+ 后半句。 */
export function parseRowError(
  detail: string,
): { row: number; text: string } | null {
  const m = /^\s*Row (\d+):\s*(.+)$/s.exec(detail);
  if (!m) return null;
  const row = Number(m[1]);
  return row >= 1 ? { row, text: m[2].trim() } : null;
}

/** 存失败时：用当次送去的车单（toSave）把 Row N 对成那台车；对不上 = null（只在团标题下、只跳到团）。 */
export function rowErrorOf(
  detail: string,
  toSave: DispatchRow[],
): RowError | null {
  const p = parseRowError(detail);
  if (!p) return null;
  const r = toSave[p.row - 1];
  if (!r) return null;
  if (r.id != null) return { id: r.id, newOrd: null, text: p.text };
  const newOrd = toSave.slice(0, p.row - 1).filter((x) => x.id == null).length;
  return { id: null, newOrd, text: p.text };
}

/** 后端原话点名的那一格（能对上才放光标，对不上就只闪车）。 */
function fieldOfError(text: string): string | undefined {
  const t = text.toLowerCase();
  if (/\bseat|\bcaps\b/.test(t)) return "seats";
  if (/\bassistant\b/.test(t)) return "assistant";
  if (/\bdriver\b/.test(t)) return "driver";
  if (/\bguide\b/.test(t)) return "guide";
  if (/\bbus letter\b/.test(t)) return "bus";
  if (/\border number\b/.test(t)) return "order";
  if (/\bstops?\b|\bhotel\b/.test(t)) return "addstop";
  if (/\bvehicle is not in the pool\b/.test(t)) return "vehicle";
  if (/\btour\b/.test(t)) return "tour";
  return undefined;
}

/** 改了的一项：旧值 → 新值（空 = 没填）。 */
export interface ItemChange {
  item: ChangeItem;
  from: string;
  to: string;
}

/** 一台车上的司机、导游名字（空 = 没排）。 */
export interface CarCrew {
  driver: string;
  guide: string;
}

export interface UnsavedVehicle {
  /** 唯一键（列表 / 下一台用）。 */
  key: string;
  /** 存过的排车行 id；新车、删掉的一组 null。 */
  id: number | null;
  /** 后端存着的排车行：改过的一个、删掉的一组几个、新车没有。 */
  savedIds: number[];
  /** 怎么称呼这台车：「Bus B」「768」。 */
  name: string;
  /** 每一项旧值 → 新值（新车 / 删掉的空）。 */
  changes: ItemChange[];
  /** 存着的那份（后端到点就照它发）；新车 null。 */
  saved: CarCrew | null;
  /** 页面上现在的；删掉的 null。 */
  now: CarCrew | null;
  unit: string;
  /** 单元给 staff 看的名字（同黄条团名）。 */
  unitName: string;
  /** 这台车所在的块（secOf：团 / Relay 轮次），删掉的车跳到这一块。 */
  sec: string;
  kind: "changed" | "new" | "removed";
  /** 页面上 rows 的下标（data-idx）；删掉的车 null。 */
  idx: number | null;
  /** 「Bus B · Mike T.」；删掉的一组：每台一个。 */
  labels: string[];
  items: ChangeItem[];
  /** 跳过去时光标放的格子（data-f）。 */
  field?: string;
  /** 改了什么（一行）：「driver Dan → Ray」「new, driver Ray」「removed」「save failed」。 */
  what: string;
  /** 后端退回的原话（去掉 Row N:）。 */
  error?: string;
}

/** 车名 + 司机：巴士团有字母写「Bus B」，否则车号；后面跟司机（Farm out 写合作公司）。 */
export function vehicleLabel(r: DispatchRow, L: Lookup): string {
  const veh = L.vehicle(r.vehicle_id);
  const name =
    !isRelay(r.shift) && r.bus_label
      ? `Bus ${r.bus_label}`
      : r.farm_out
        ? "Farm out"
        : (veh?.van_no ?? (r.vehicle_id ? "Retired vehicle" : "No vehicle"));
  const who = r.farm_out
    ? r.partner_name
    : r.driver_typed_name || L.driverName(r.driver_hr_id) || r.driver_name;
  return who ? `${name} · ${who}` : name;
}

/** 车名：巴士团有字母写「Bus B」，没字母「Bus 1840」；别的写车号。 */
export function vehicleName(r: DispatchRow, L: Lookup): string {
  if (!isRelay(r.shift) && r.bus_label) return `Bus ${r.bus_label}`;
  if (r.farm_out) return "Farm out";
  const van = vanText(r, L);
  if (!van) return r.id === null ? "new vehicle" : "vehicle with no number";
  return r.shift === META.bus_tour_shift ? `Bus ${van}` : van;
}

const vanText = (r: DispatchRow, L: Lookup) =>
  L.vehicle(r.vehicle_id)?.van_no ?? (r.vehicle_id ? "retired vehicle" : "");
const driverText = (r: DispatchRow, L: Lookup) =>
  (
    r.driver_typed_name ||
    L.driverName(r.driver_hr_id) ||
    r.driver_name ||
    ""
  ).trim();
const guideText = (r: DispatchRow, L: Lookup) =>
  isDriverGuide(r)
    ? driverText(r, L)
    : (
        r.guide_typed_name ||
        L.guide(r.guide_hr_id)?.name ||
        r.guide_name ||
        ""
      ).trim();
export const crewOfRow = (r: DispatchRow, L: Lookup): CarCrew => ({
  driver: driverText(r, L),
  guide: guideText(r, L),
});

/** 一项的值（给人看的英文）；没填 = ""。 */
function itemValue(item: ChangeItem, r: DispatchRow, L: Lookup): string {
  switch (item) {
    case "driver":
      return driverText(r, L);
    case "vehicle":
      return vanText(r, L);
    case "guide":
      return guideText(r, L);
    case "bus letter":
      return r.bus_label ?? "";
    case "seats": {
      const n = r.seat_adjustment ?? 0;
      return n > 0 ? `+${n}` : String(n).replace("-", "−");
    }
    case "assistant":
      return (
        r.assistant_typed_name ||
        L.driverName(r.assistant_hr_id ?? null) ||
        L.guide(r.assistant_hr_id ?? null)?.name ||
        r.assistant_name ||
        ""
      ).trim();
    case "farm out":
      return r.farm_out ? r.partner_name || "yes" : "";
    case "order number":
      return r.order_number ?? "";
    case "tour":
      return (
        r.custom_tour_name ||
        L.day.sections.find((s) => secOf(s) === secOf(r))?.title ||
        ""
      );
    case "hotels":
      return [
        ...r.location_ids.map((id) => L.locName(id)),
        ...(r.pickup_typed?.trim() ? [r.pickup_typed.trim()] : []),
      ].join(", ");
    case "note":
      return r.note.trim();
  }
}

/** 「2103 → 2214」「Ray S.」「Ray S. → none」；两边一样（例如只改了别的细节）= ""。 */
export function changeText(c: ItemChange): string {
  if (c.from === c.to) return "";
  return c.from ? `${c.from} → ${c.to || "none"}` : c.to;
}

/** 「driver Dan A. → Ray S., guide Ana G.」。 */
export function changesText(v: Pick<UnsavedVehicle, "changes">): string {
  return v.changes
    .map((c) =>
      // 酒店、备注可能很长：只说改了。
      c.item === "hotels" || c.item === "note"
        ? `${c.item} changed`
        : changeText(c)
          ? `${c.item} ${changeText(c)}`
          : `${c.item} changed`,
    )
    .join(", ");
}

/** 「new, driver Ray, guide Ana」。 */
function newText(c: CarCrew): string {
  return [
    "new",
    c.driver && `driver ${c.driver}`,
    c.guide && c.guide !== c.driver && `guide ${c.guide}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** 几台车（删掉的一组按台数算）。 */
export const vehicleCount = (list: UnsavedVehicle[]) =>
  list.reduce((n, v) => n + (v.kind === "removed" ? v.labels.length : 1), 0);

/** 「West Rim Bus Tour Bus B」「Morning Relay 768」。 */
export const fullName = (v: UnsavedVehicle) => `${v.unitName} ${v.name}`;

/** 「2 vehicles not saved」。 */
export const notSavedCount = (list: UnsavedVehicle[]) => {
  const n = vehicleCount(list);
  return `${n} vehicle${n === 1 ? "" : "s"} not saved`;
};

/** 「2 vehicles not saved: West Rim Bus Tour Bus B, Hoover Dam Bus A」。 */
export const notSavedNames = (list: UnsavedVehicle[]) =>
  list.length
    ? `${notSavedCount(list)}: ${list.map(fullName).join(", ")}`
    : "Changes not saved";

/** 句子收尾：名字本来就带句点的（Dan A.）不再加一个。 */
export const endDot = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

/** 两台同 id 的车改了哪几项（顺序 = 说明行里的顺序）。 */
export function changedItems(was: DispatchRow, now: DispatchRow): ChangeItem[] {
  const out: ChangeItem[] = [];
  const diff = (a: unknown[], b: unknown[]) =>
    a.some((x, i) => (x ?? null) !== (b[i] ?? null));
  const f = (r: DispatchRow) => ({
    driver: [r.driver_hr_id, r.driver_typed_name],
    vehicle: [r.vehicle_id],
    guide: [r.guide_hr_id, r.guide_typed_name],
    bus: [r.bus_label],
    seats: [r.seat_adjustment ?? 0],
    assistant: [assistantSig(r)],
    farm: [r.farm_out ? `fo${r.partner_id ?? ""}` : ""],
    order: [r.order_number ?? "", r.order_number_set_by_staff ? 1 : 0],
    tour: [r.shift, r.manifest_id, r.custom_tour_name],
    hotels: [
      [...r.location_ids].sort((a, b) => a - b).join(","),
      r.pickup_typed ?? "",
    ],
    note: [r.note],
  });
  const a = f(was);
  const b = f(now);
  if (diff(a.driver, b.driver)) out.push("driver");
  if (diff(a.vehicle, b.vehicle)) out.push("vehicle");
  if (diff(a.guide, b.guide)) out.push("guide");
  if (diff(a.bus, b.bus)) out.push("bus letter");
  if (diff(a.seats, b.seats)) out.push("seats");
  if (diff(a.assistant, b.assistant)) out.push("assistant");
  if (diff(a.farm, b.farm)) out.push("farm out");
  if (diff(a.order, b.order)) out.push("order number");
  if (diff(a.tour, b.tour)) out.push("tour");
  if (diff(a.hotels, b.hotels)) out.push("hotels");
  if (diff(a.note, b.note)) out.push("note");
  return out;
}

/**
 * 逐台列出没存的车。顺序：单元按 units（同黄条团顺序）；单元里存不上的车最前，再按页面上的顺序，删掉的最后（按块一组）。
 * rows 是页面上的全部行（含补开的空车，下标 = data-idx；补开的空车不存、不列）。
 */
export function unsavedVehicles(
  base: DispatchRow[],
  rows: DispatchRow[],
  units: UnsavedUnit[],
  L: Lookup,
  rowErrors: Record<string, RowError> = {},
): UnsavedVehicle[] {
  const out: UnsavedVehicle[] = [];
  for (const u of units) {
    const was = base.filter((r) => unitOf(r) === u.unit);
    const byId = new Map(
      was.flatMap((r) => (r.id != null ? [[r.id, r] as const] : [])),
    );
    const err = rowErrors[u.unit];
    const failed: UnsavedVehicle[] = [];
    const rest: UnsavedVehicle[] = [];
    const seen = new Set<number>();
    let newOrd = 0;
    rows.forEach((r, idx) => {
      if (unitOf(r) !== u.unit || isAutoWindow(r)) return;
      const old = r.id != null ? byId.get(r.id) : undefined;
      if (r.id != null && old) seen.add(r.id);
      const isErr =
        !!err &&
        (r.id != null
          ? err.id === r.id
          : err.id == null && err.newOrd === newOrd);
      if (r.id == null) newOrd++;
      const items = old ? changedItems(old, r) : [];
      const changed = !old || rowKey(old) !== rowKey(r);
      if (!changed && !isErr) return;
      const changes = items.map((item) => ({
        item,
        from: itemValue(item, old!, L),
        to: itemValue(item, r, L),
      }));
      const v: UnsavedVehicle = {
        key: `${u.unit}#${idx}`,
        what: isErr
          ? "save failed"
          : old
            ? changesText({ changes })
            : newText(crewOfRow(r, L)),
        id: old ? r.id : null,
        savedIds: old && r.id != null ? [r.id] : [],
        name: vehicleName(r, L),
        changes,
        saved: old ? crewOfRow(old, L) : null,
        now: crewOfRow(r, L),
        unit: u.unit,
        unitName: u.name,
        sec: secOf(r),
        kind: old ? "changed" : "new",
        idx,
        labels: [vehicleLabel(r, L)],
        items,
        // 新车：光标放在司机（第一格）；改过的：改过的第一格；退回的：后端点名的那格。
        field: isErr
          ? fieldOfError(err!.text)
          : old
            ? items.map((i) => FIELD_OF[i]).find(Boolean)
            : r.farm_out
              ? undefined
              : "driver",
        ...(isErr ? { error: err!.text } : {}),
      };
      (isErr ? failed : rest).push(v);
    });
    // 删掉的车：页面上已经没有，跳到它的块；车名、司机取已存的那份。
    const gone = new Map<string, DispatchRow[]>();
    for (const r of was) {
      if (r.id == null || seen.has(r.id)) continue;
      const s = secOf(r);
      gone.set(s, [...(gone.get(s) ?? []), r]);
    }
    const removed: UnsavedVehicle[] = [...gone].map(([sec, list]) => ({
      key: `${u.unit}#removed:${sec}`,
      what: "removed",
      id: null,
      savedIds: list.flatMap((r) => (r.id != null ? [r.id] : [])),
      name: list.map((r) => vehicleName(r, L)).join(", "),
      changes: [],
      saved: {
        driver: list
          .map((r) => driverText(r, L))
          .filter(Boolean)
          .join(", "),
        guide: list
          .map((r) => guideText(r, L))
          .filter(Boolean)
          .join(", "),
      },
      now: null,
      unit: u.unit,
      unitName: u.name,
      sec,
      kind: "removed",
      idx: null,
      labels: list.map((r) => vehicleLabel(r, L)),
      items: [],
    }));
    out.push(...failed, ...rest, ...removed);
  }
  return out;
}

/** 黄条 / Back to Assign 先跳的那一台：有存不上的先跳它，否则第一台。 */
export function firstToFix(list: UnsavedVehicle[]): UnsavedVehicle | null {
  return list.find((v) => v.error) ?? list[0] ?? null;
}

/** 「Next unsaved vehicle ›」：同黄条顺序的下一台（先本团、再下一个团），没有了 = null（不绕回去）。 */
export function nextAfter(
  list: UnsavedVehicle[],
  v: UnsavedVehicle,
): UnsavedVehicle | null {
  const i = list.findIndex((x) => x.key === v.key);
  return i >= 0 ? (list[i + 1] ?? null) : null;
}

/** 车卡里的说明行（黄：改了没存；红：后端退回）。 */
export function vehicleNoteText(v: UnsavedVehicle): {
  tone: "warn" | "error";
  lead: string;
  text: string;
} {
  if (v.error)
    return {
      tone: "error",
      lead: "Could not save this vehicle:",
      text: `${v.error} Then press Save on this vehicle.`,
    };
  return {
    tone: "warn",
    lead: "Not saved:",
    text: `${endDot(v.kind === "new" ? "new vehicle" : v.what || "this vehicle changed")} Press Save.`,
  };
}

/** 团标题下删掉的车那一句。 */
export const removedNoteText = (v: UnsavedVehicle) =>
  `${v.labels.join(", ")} removed, not saved. Press Save on any ${v.unitName} vehicle.`;
