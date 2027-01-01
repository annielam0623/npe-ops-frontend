/**
 * CCL 去掉的车留着、整张卡标红（Annie 2026-11-27「Q1选B，Q2选A，动手」；preview docs/previews/ccl-removed）。
 * 后端 32 的字段名都只在这里和 types 里出现，改名只改这一处：
 * - 改版 changes 里 removed 带 `kept: true`（+ `reason`）⇒ Apply 不删、标红；旧后端不带 ⇒ 照旧删（G300 有备注的照旧留）。
 * - 车行 `ccl_removed: true`：GET 每次现算（后端不存，POST 忽略，送回也无害），重开照样红。
 * - removed 的 reason：ccl_removed = CCL 以前有、现在去掉了（红）；not_in_ccl = staff 自己加的、CCL 从没有过（留着、不红、条上不列）。
 * - driver-notice / guide-notice 带 `ccl_removed[]`：有 ⇒ Send texts now 灰掉；send 时后端回 400 `CCL_REMOVED`。
 */
import type { DispatchChange, DispatchRow } from "@/types";

export const CCL_REMOVED_CODE = "CCL_REMOVED";

/** driver-notice / guide-notice 里一台还没处理的车。 */
export interface CclRemovedCar {
  shift: string;
  /** 团名（Morning Relay 等没有团 = null）。 */
  tour: string | null;
  bus_label: string | null;
  /** 司机名（没有 = null）。 */
  driver?: string | null;
  van: string | null;
  /** 排车行 id（G491 第二批，带 tour 读时才有）。 */
  assignment_id?: number | null;
}

type Removed = Extract<DispatchChange, { kind: "removed" }>;

/** 后端 32：reason = not_in_ccl ⇒ staff 自己加的车、CCL 从来没有过，留着、不红。 */
export const NOT_IN_CCL = "not_in_ccl";

/** 这条 removed 按新规矩留着标红（后端 32 才带 kept）。not_in_ccl 留着但不红。 */
export function keepsRemovedRed(c: Removed): boolean {
  return c.kept === true && c.reason !== NOT_IN_CCL;
}

/** Apply 不删这台车：后端 32 的 kept（红或不红），或旧后端 G300 有备注的。 */
export function keepsRemoved(c: Removed): boolean {
  return c.kept === true || c.kept_for_note === true;
}

/** 改版条上不列、不计数：staff 自己加的、CCL 从没有过的车（Apply 什么都不做）。 */
export function hiddenChange(c: DispatchChange): boolean {
  return c.kind === "removed" && c.kept === true && c.reason === NOT_IN_CCL;
}

export function isCclRemoved(r: DispatchRow): boolean {
  return r.ccl_removed === true;
}

/** 保存时送回的键：undefined 不带（旧后端），有了原样送回。 */
export function cclRemovedPayload(r: DispatchRow): { ccl_removed?: boolean } {
  return r.ccl_removed === undefined ? {} : { ccl_removed: r.ccl_removed };
}

/**
 * staff 换了车号的红卡：红消失（Annie「把车删掉或改其它车」）。只改司机 / 导游 / 酒店 / Bus 字母照旧红。
 * 删车不用管（行没了）。
 */
export function clearOnVehicleChange(
  prev: DispatchRow[],
  next: DispatchRow[],
): DispatchRow[] {
  const old = new Map(
    prev
      .filter((r) => r.id != null && (isCclRemoved(r) || isKeepPending(r)))
      .map((r) => [r.id, r]),
  );
  if (!old.size) return next;
  return next.map((r) => {
    if (r.id == null || !(isCclRemoved(r) || isKeepPending(r))) return r;
    const o = old.get(r.id);
    if (!o || o.vehicle_id === r.vehicle_id) return r;
    // 换了车号：不红；按过 Keep 还没存的也不用 Keep 了（这台车已经不是 CCL 去掉的那台）。
    const out = { ...r, ccl_removed: false };
    delete out.ccl_keep_pending;
    return out;
  });
}

/**
 * Keep（Annie 2026-11-29「干脆在remove的旁边放个keep 键好了」；后端 task/ccl-keep 契约第 5 节）。
 * 先选后存：按 Keep 只在页面上把这张卡标成「留着」（不红、Schedule check 不列、这一块有没存的改动），
 * 按 Save 时先逐张 POST /api/dispatch/ccl-keep（用 GET day 的 id，存之前；存会重写 id），再照常存。
 * `ccl_keep_pending` 只在页面上，不送回；存成功就清掉（重开时后端回 ccl_removed: false）。
 */
export function isKeepPending(r: DispatchRow): boolean {
  return r.ccl_keep_pending === true;
}
export function markKeep(r: DispatchRow): DispatchRow {
  return { ...r, ccl_removed: false, ccl_keep_pending: true };
}
export function undoKeep(r: DispatchRow): DispatchRow {
  const out = { ...r, ccl_removed: true };
  delete out.ccl_keep_pending;
  return out;
}
/** 存之前要 POST ccl-keep 的车：按过 Keep、还没存、有库里的 id。 */
export function keepRowIds(rows: DispatchRow[]): number[] {
  return rows.filter((r) => isKeepPending(r) && r.id != null).map((r) => r.id!);
}

function fieldValue(r: DispatchRow, f: string): string {
  if (f === "driver")
    return `${r.driver_hr_id ?? ""}|${r.driver_typed_name ?? ""}`;
  if (f === "guide")
    return `${r.guide_hr_id ?? ""}|${r.guide_typed_name ?? ""}`;
  if (f === "vehicle") return String(r.vehicle_id ?? "");
  return "";
}

/**
 * Apply 以后框下面那两种临时说明（Changed by CCL / CCL says … not matched）：staff 自己改了那一格 ⇒ 那一格的说明去掉
 * （不然会写「Kept」一个 staff 刚换掉的人）。别的格不动。
 */
export function clearCclNotesOnEdit(
  prev: DispatchRow[],
  next: DispatchRow[],
): DispatchRow[] {
  const old = new Map(
    prev
      .filter(
        (r) =>
          r.id != null && (r.ccl_unmatched?.length || r.ccl_changed?.length),
      )
      .map((r) => [r.id, r]),
  );
  if (!old.size) return next;
  return next.map((r) => {
    const o = r.id == null ? undefined : old.get(r.id);
    if (!o) return r;
    const keep = (f: string) => fieldValue(o, f) === fieldValue(r, f);
    const um = r.ccl_unmatched?.filter((u) => keep(u.field));
    const ch = r.ccl_changed?.filter((u) => keep(u.field));
    if (
      (um?.length ?? 0) === (r.ccl_unmatched?.length ?? 0) &&
      (ch?.length ?? 0) === (r.ccl_changed?.length ?? 0)
    )
      return r;
    const out = { ...r };
    if (um?.length) out.ccl_unmatched = um;
    else delete out.ccl_unmatched;
    if (ch?.length) out.ccl_changed = ch;
    else delete out.ccl_changed;
    return out;
  });
}

/** 存成功了：Apply 留下的临时说明都去掉（Annie「staff保存后提示就消失」）。 */
export function clearCclNotes(rows: DispatchRow[]): DispatchRow[] {
  const has = (r: DispatchRow) =>
    !!(r.ccl_unmatched || r.ccl_changed || r.ccl_keep_pending);
  if (!rows.some(has)) return rows;
  return rows.map((r) => {
    if (!has(r)) return r;
    const out = { ...r };
    delete out.ccl_unmatched;
    delete out.ccl_changed;
    delete out.ccl_keep_pending;
    return out;
  });
}

/** Send 红框里一台车的写法：「Bus B (West Rim) · GIA · 2056」。 */
export function cclRemovedCarText(c: CclRemovedCar): string {
  const who = c.bus_label ? `Bus ${c.bus_label}` : `vehicle ${c.van ?? "-"}`;
  return [
    `${who} (${c.tour || c.shift})`,
    c.driver || null,
    c.bus_label ? c.van : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function cclRemovedSendText(n: number): string {
  return `Can’t send yet: CCL removed ${n} vehicle${n === 1 ? "" : "s"}. Remove ${n === 1 ? "it" : "them"} or change ${n === 1 ? "it" : "them"} to another vehicle on the Assign tab, Save, then Refresh.`;
}
