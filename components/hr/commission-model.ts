import type {
  CommissionAddon,
  CommissionEntry,
  CommissionEntryInput,
  SupplierCheck,
} from "@/lib/commission-api";

/*
 * HR › Guide & Driver Commission 的纯计算（不碰网络、不碰 React），检查套直接测。
 * 周 = 后端 week_of（Excel WEEKNUM(d, 2)：周一开始，1 月 1 日在第 1 周，首尾两周截在年内）。
 */

const toDate = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const toYmd = (d: Date) => d.toISOString().slice(0, 10);

/** 同后端 week_of。 */
export function weekOf(ymd: string): number {
  const d = toDate(ymd);
  const jan1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const jan1Mon = (jan1.getUTCDay() + 6) % 7; // 周一 = 0
  const days = Math.round((d.getTime() - jan1.getTime()) / 86400000);
  return Math.floor((days + jan1Mon) / 7) + 1;
}

/** ymd 所在那一周 [周一, 周日]，截在同一年里（同后端 week_range）。 */
export function weekRangeOf(ymd: string): { from: string; to: string } {
  const d = toDate(ymd);
  const y = d.getUTCFullYear();
  const mon = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000);
  const sun = new Date(mon.getTime() + 6 * 86400000);
  const jan1 = `${y}-01-01`;
  const dec31 = `${y}-12-31`;
  const from = toYmd(mon) < jan1 ? jan1 : toYmd(mon);
  const to = toYmd(sun) > dec31 ? dec31 : toYmd(sun);
  return { from, to };
}

/** ‹ ›：上一周 / 下一周（跨年时落到新年的第 1 周 / 旧年最后一周）。 */
export function shiftWeek(
  range: { from: string; to: string },
  dir: -1 | 1,
): { from: string; to: string } {
  const pivot = dir < 0 ? range.from : range.to;
  const next = new Date(toDate(pivot).getTime() + dir * 86400000);
  return weekRangeOf(toYmd(next));
}

/** 这段是不是正好一周（标题写 Week N）。 */
export function isWholeWeek(range: { from: string; to: string }): boolean {
  const w = weekRangeOf(range.from);
  return w.from === range.from && w.to === range.to;
}

// ── 按团分开（Annie 2026-12-26「南峡和西峡的统计分开」）：每行归它的 add-on 所在的团（Add-ons 表的 Tour）。──

/** 同后端 v2.7 行上的 tour（add-on 没有团）。 */
export const NO_TOUR = "No tour";

export function tourOf(
  e: { addon_id: number | null; tour?: string },
  addons: CommissionAddon[],
): string {
  // v2.7 后端行上直接有 tour；旧后端没有 ⇒ 按 add-on 的团
  if (e.tour) return e.tour;
  const a = e.addon_id == null ? null : addons.find((x) => x.id === e.addon_id);
  return a ? a.tour : NO_TOUR;
}

/** 团的顺序：Add-ons 表里的顺序（后端按团名排），没有 add-on 的排最后。 */
export function tourOrder(addons: CommissionAddon[]): string[] {
  const out: string[] = [];
  for (const a of addons) if (!out.includes(a.tour)) out.push(a.tour);
  return out;
}

export interface TourGroup<T> {
  tour: string;
  rows: T[];
}

export function groupByTour<T extends { addon_id: number | null; tour?: string }>(
  rows: T[],
  addons: CommissionAddon[],
): TourGroup<T>[] {
  const order = tourOrder(addons);
  const by = new Map<string, T[]>();
  for (const r of rows) {
    const t = tourOf(r, addons);
    by.set(t, [...(by.get(t) ?? []), r]);
  }
  const tours = [...by.keys()].sort((a, b) => {
    const ia = a === NO_TOUR ? 1e9 : order.indexOf(a);
    const ib = b === NO_TOUR ? 1e9 : order.indexOf(b);
    return ia - ib || a.localeCompare(b);
  });
  return tours.map((tour) => ({ tour, rows: by.get(tour) ?? [] }));
}

const cents = (v: string | null | undefined) =>
  v == null || v === "" ? 0 : Math.round(Number(v) * 100);
export const fromCents = (c: number) => (c / 100).toFixed(2);

export interface GroupTotals {
  rows: number;
  pax: number;
  /** 下面三个只有 manage（有金额键）才有意义。 */
  commission: number;
  paid: number;
  pending: number;
}

/** 一组行的合计（金额按分算，跟后端一样不丢分）。 */
export function groupTotals(rows: CommissionEntry[]): GroupTotals {
  const t: GroupTotals = { rows: 0, pax: 0, commission: 0, paid: 0, pending: 0 };
  for (const r of rows) {
    t.rows += 1;
    t.pax += r.pax ?? 0;
    const c = cents(r.commission);
    t.commission += c;
    if (r.status === "paid") t.paid += c;
    else if (r.status === "pending") t.pending += c;
  }
  return t;
}

export interface PersonTotal {
  key: string;
  name: string;
  in_hr: boolean;
  /** Guide / Driver / Guide & Driver（同一团里两种都当过）。 */
  as: string;
  rows: number;
  pax: number;
  due: number;
  paid: number;
  pending: number;
}

/** 每人合计（同后端 summary 的算法：hr_id 认人，手打的按名字；一行里又是导游又是司机 ⇒ 两份都算）。 */
export function personTotals(rows: CommissionEntry[]): PersonTotal[] {
  const by = new Map<string, PersonTotal & { ids: Set<number>; roles: Set<string> }>();
  const add = (
    p: CommissionEntry["guide"],
    role: "Guide" | "Driver",
    amount: string | null | undefined,
    r: CommissionEntry,
  ) => {
    if (!p) return;
    const key =
      p.hr_id != null
        ? `hr:${p.hr_id}`
        : `name:${p.name.split(/\s+/).join(" ").toLowerCase()}`;
    let s = by.get(key);
    if (!s) {
      s = {
        key,
        name: p.name,
        in_hr: p.in_hr,
        as: "",
        rows: 0,
        pax: 0,
        due: 0,
        paid: 0,
        pending: 0,
        ids: new Set(),
        roles: new Set(),
      };
      by.set(key, s);
    }
    s.roles.add(role);
    if (!s.ids.has(r.id)) {
      s.ids.add(r.id);
      s.rows += 1;
      s.pax += r.pax ?? 0;
    }
    const c = cents(amount);
    s.due += c;
    if (r.status === "paid") s.paid += c;
    else if (r.status === "pending") s.pending += c;
  };
  for (const r of rows) {
    add(r.guide, "Guide", r.due_guide, r);
    add(r.driver, "Driver", r.due_driver, r);
  }
  return [...by.values()]
    .map((s) => ({
      key: s.key,
      name: s.name,
      in_hr: s.in_hr,
      as: s.roles.size > 1 ? "Guide & Driver" : [...s.roles][0],
      rows: s.rows,
      pax: s.pax,
      due: s.due,
      paid: s.paid,
      pending: s.pending,
    }))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}

// ── 先选后存：草稿 ──

/** 一行页面上的草稿（全是字符串，存的时候才转）。 */
export interface RowDraft {
  order_number: string;
  supplier_conf: string;
  lead_guest_name: string;
  service_date: string;
  pax: string;
  addon_id: string;
  /** "hr:<id>" / "name:<名字>" / ""。 */
  guide: string;
  driver: string;
}

export function personValue(p: CommissionEntry["guide"]): string {
  if (!p) return "";
  return p.hr_id != null ? `hr:${p.hr_id}` : `name:${p.name}`;
}

export function draftOf(e: CommissionEntry): RowDraft {
  return {
    order_number: e.order_number,
    supplier_conf: e.supplier_conf,
    lead_guest_name: e.lead_guest_name,
    service_date: e.service_date ?? "",
    pax: e.pax == null ? "" : String(e.pax),
    addon_id: e.addon_id == null ? "" : String(e.addon_id),
    guide: personValue(e.guide),
    driver: personValue(e.driver),
  };
}

export const EMPTY_DRAFT: RowDraft = {
  order_number: "",
  supplier_conf: "",
  lead_guest_name: "",
  service_date: "",
  pax: "",
  addon_id: "",
  guide: "",
  driver: "",
};

function personInput(v: string): CommissionEntryInput["guide"] {
  if (!v) return null;
  if (v.startsWith("hr:")) return { hr_id: Number(v.slice(3)) };
  return { name: v.replace(/^name:/, "") };
}

/** 草稿 → 存的键。base 给了 ⇒ 只带改了的键（改一行）；没给 ⇒ 全带（新加）。 */
export function inputOf(
  d: RowDraft,
  base?: RowDraft,
): CommissionEntryInput {
  const out: CommissionEntryInput = {};
  const ch = (k: keyof RowDraft) => !base || base[k].trim() !== d[k].trim();
  if (ch("order_number")) out.order_number = d.order_number.trim();
  if (ch("supplier_conf")) out.supplier_conf = d.supplier_conf.trim();
  if (ch("lead_guest_name")) out.lead_guest_name = d.lead_guest_name.trim();
  if (ch("service_date")) out.service_date = d.service_date || null;
  if (ch("pax")) out.pax = d.pax.trim() === "" ? null : d.pax.trim();
  if (ch("addon_id")) out.addon_id = d.addon_id ? Number(d.addon_id) : null;
  if (ch("guide")) out.guide = personInput(d.guide);
  if (ch("driver")) out.driver = personInput(d.driver);
  return out;
}

export function draftChanged(d: RowDraft, base: RowDraft): boolean {
  return Object.keys(inputOf(d, base)).length > 0;
}

/** 页面先挡一下人数（后端原句："# of pax must be a whole number from 1 to 999."）。 */
export function paxError(v: string): string | null {
  const t = v.trim();
  if (t === "") return null;
  if (!/^\d{1,4}$/.test(t) || Number(t) < 1 || Number(t) > 999)
    return "# of pax must be a whole number from 1 to 999.";
  return null;
}

// ── Supplier check（v2.5–v2.7）──

/** 团标题里数的几种结果，按这个顺序写。 */
export const CHECK_BITS = [
  { key: "matched", text: "matched" },
  { key: "pax_differs", text: "pax differ" },
  { key: "check_conf", text: "check conf. #" },
  { key: "check_date", text: "check date" },
  { key: "check_pax", text: "check pax" },
  { key: "check_item", text: "check product" },
  { key: "no_conf", text: "no conf. #" },
  { key: "not_on_sheet", text: "not on supplier sheet" },
] as const;

/** 一组里每种结果各几行。按显示的行现算（按人筛选时跟前面的行数对得上）。 */
export function checkCounts(
  rows: CommissionEntry[],
  check: SupplierCheck | null,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const res = check?.by_entry[String(r.id)]?.result;
    if (res) out.set(res, (out.get(res) ?? 0) + 1);
  }
  return out;
}

/** 对上同一个 conf # 的行挨在一起（跟着第一行走），别的行顺序不变。 */
export function keepConfsTogether<T extends { id: number }>(
  rows: T[],
  check: SupplierCheck | null,
): T[] {
  const keyOf = (r: T) => check?.by_entry[String(r.id)]?.conf_key ?? null;
  const by = new Map<string, T[]>();
  for (const r of rows) {
    const k = keyOf(r);
    if (k) by.set(k, [...(by.get(k) ?? []), r]);
  }
  const done = new Set<string>();
  return rows.flatMap((r) => {
    const k = keyOf(r);
    if (!k) return [r];
    if (done.has(k)) return [];
    done.add(k);
    return by.get(k) ?? [];
  });
}

/** add-on 是不是 Papillon 的（同后端 is_papillon：产品名带 "(Papillon)"）。 */
export const isPapillon = (productName: string) =>
  productName.toLowerCase().includes("(papillon)");

/** 单子上的金额："1,080.00" / "$120" ⇒ "1080.00" / "120.00"；不像金额 ⇒ null。 */
export function sheetAmount(v: string): string | null {
  // "(60.00)" = 退款，存成 -60.00（同后端）
  const t = v.replace(/[$,\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  return /^-?\d{1,7}(\.\d{1,2})?$/.test(t) ? Number(t).toFixed(2) : null;
}
