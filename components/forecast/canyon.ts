import type {
  CanyonProduct,
  CanyonSnapshot,
  Forecast60Day,
  ForecastBlock,
} from "@/types";

/**
 * Antelope 剩余座位（后端快照，Annie 2026-10-16）：
 * 估算 = min(A0 −（现在销售数 − S0）, 总容量)，不夹 0：负数 = 超卖，原样显示（Annie 2026-12-24「超卖就显示负数」）；
 * 例外：Rezdy 这一场容量被人调成 0（整场 overbooked，staff 在 Notes 写明，如 BZ 12/26）⇒ 后端 days[].cap = true
 *（数字都是 null）⇒ 显示「Cap」（Annie 2026-12-24「把no data改成Cap」）。旧后端没有 cap 字段 ⇒ 当 false。
 * 顺序：还没拉过 ⇒ Not synced；cap ⇒ Cap；数字 null ⇒ No data（Rezdy 那天没场次）；否则估算。
 * 现在销售数取 60-day 里同一行同一天的值，不缓存。公式同后端 app/services/canyon_estimate.py estimate()。
 */
export type CanyonCell =
  | { kind: "seats"; value: number; level: "normal" | "low" | "full" }
  | { kind: "cap" } // Rezdy 这一场容量被人调成 0（days[].cap）：显示「Cap」
  | { kind: "nodata" } // 拉过了但 Rezdy 没有 05:15 场次：不是 0，不是满团
  | { kind: "unsynced" }; // 这天还没拉过

/** 这个块里、这一档（allotments[].label）对应的快照产品。 */
export function canyonProductFor(
  snapshot: CanyonSnapshot | null,
  block: ForecastBlock,
  label: string,
): CanyonProduct | null {
  if (!snapshot) return null;
  return (
    snapshot.products.find(
      (p) =>
        p.forecast_row !== null &&
        p.forecast_row.manifest_id === block.manifest_id &&
        p.forecast_row.section === block.section &&
        p.forecast_row.row_label === label,
    ) ?? null
  );
}

/** 这个块有没有任何一档接了快照；有 ⇒ 整行改成「Seats left」。 */
export function blockHasCanyon(
  snapshot: CanyonSnapshot | null,
  block: ForecastBlock,
): boolean {
  return (block.allotments ?? []).some(
    (a) => canyonProductFor(snapshot, block, a.label) !== null,
  );
}

export function canyonCell(
  snapshot: CanyonSnapshot,
  product: CanyonProduct,
  block: ForecastBlock,
  data: Forecast60Day,
  dayIndex: number,
): CanyonCell {
  const date = data.days[dayIndex];
  const day = product.days.find((d) => d.date === date);
  if (!day || day.pulled_at === null) return { kind: "unsynced" };
  if (day.cap === true) return { kind: "cap" };
  if (
    day.seats_available_at_pull === null ||
    day.sold_at_pull === null ||
    snapshot.never_synced
  ) {
    return { kind: "nodata" };
  }
  const row = block.rows.find(
    (r) => r.label === product.forecast_row?.row_label,
  );
  const soldNow = row?.values[dayIndex] ?? day.sold_at_pull;
  const raw = day.seats_available_at_pull - (soldNow - day.sold_at_pull);
  const value = day.seats === null ? raw : Math.min(raw, day.seats);
  const level =
    value <= 0 ? "full" : value <= snapshot.low_max ? "low" : "normal";
  return { kind: "seats", value, level };
}
