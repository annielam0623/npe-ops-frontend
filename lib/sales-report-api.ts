import { apiFetch } from "@/lib/api-client";

// ── Sales Report 改版：两个视角（Annie 2026-11-29「同意全部推荐，动手」，样稿 https://claude.ai/artifact/GFF7gqLGo9trSY4XHzhEev）──
// 契约：后端 3d docs/interfaces/sales-report-split-2026-11-29.md（task/sales-split）。路径 / 字段名都集中在这个文件里。
// 口径（G401，后端 454c864e，12-01）：Orders / Pax / $ 都只算 confirmed，同 Main Manifest（以前 Orders / Pax 含 pending）；只有 pending / on hold 单的行不再给。Orders 每个节点是后端各自去重的数，不能把下层相加当上层；Pax / $ 可以相加。
// 数按 Main Manifest 的拆法：shuttle、Private 在 Bus Tour；CHD 在 Admin fee（没团期的按下单日）；Main Manifest 不显示的行在 Not on Main Manifest。
// 没有 orders.money_view 回 403（同其他 Sales 接口）；参数不对回 400 {detail}，原话给 staff 看。

export type SalesMetric = "orders" | "pax" | "amount";

/** 部分的 key：bus / tickets / admin_fee / other（Not on Main Manifest，有单才出现）。 */
export type SalesPart = "bus" | "tickets" | "admin_fee" | "other";

export type SalesLevel = "part" | "block" | "row" | "agent";

export interface SalesPeriod {
  key: string;
  label: string;
  start: string;
  end: string;
}

/** 格子：键是 period.key（每个 key 都有）；total 是这一行的合计。amount 是美元（两位小数），orders / pax 是整数。 */
export interface SalesCells {
  total: number;
  data: Record<string, number>;
}

/**
 * 每层同一个样子。key 只在同一个父节点下唯一（展开状态用从根到它的路径）。
 * label 只有名字，没有产品码。后端已排好序（代理商按 total 从高到低）。
 */
export interface SalesNode extends SalesCells {
  level: SalesLevel;
  key: string;
  label: string;
  children: SalesNode[];
  /** 只有 block：线的 group id（没归组 null）、拆开的 section 名。 */
  group_id?: number | null;
  section?: string | null;
  /** 只有 row：tour / outbound / inbound / roundtrip。 */
  kind?: string;
}

export interface SalesTreeResponse {
  metric: SalesMetric;
  /** USD / orders / guests */
  unit: string;
  /** 英文短句：这个数怎么算的，照原话显示。 */
  basis: string;
  currency: string;
  range: { start: string; end: string };
  periods: SalesPeriod[];
  view: "product" | "agent";
  /**
   * by-product：part › block › row（只有 Bus Tour）› agent；其他部分 part › block › agent。
   * by-agent：agent › part › block › row（只有 Bus Tour）。
   */
  tree: SalesNode[];
  grand_total: SalesCells;
}

/** 周期：日（选年月、一天一列）/ 周 / 月 / 季 / 半年 / 年，或自定义起止日期（bucket：none = 一个 Total 列）。最多 120 列，多了后端回 400。 */
export type CustomBucket =
  "none" | "day" | "week" | "month" | "quarter" | "half" | "year";

export type PeriodSpec =
  | { mode: "day"; year: number; month: number }
  | { mode: "week"; year: number; month: number }
  | { mode: "month"; year: number }
  | { mode: "quarter"; year: number }
  | { mode: "half"; year: number }
  | { mode: "year"; year: number; years: number }
  | { mode: "custom"; start: string; end: string; bucket: CustomBucket };

export function periodQuery(spec: PeriodSpec): Record<string, string | number> {
  switch (spec.mode) {
    case "day":
    case "week":
      return { granularity: spec.mode, year: spec.year, month: spec.month };
    case "month":
    case "quarter":
    case "half":
      return { granularity: spec.mode, year: spec.year };
    case "year":
      return { granularity: "year", year: spec.year, years: spec.years };
    case "custom":
      return {
        start_date: spec.start,
        end_date: spec.end,
        bucket: spec.bucket,
      };
  }
}

const ROUTE: Record<"product" | "agent", string> = {
  product: "/api/sales-report/by-product",
  agent: "/api/sales-report/by-agent",
};

/** 一次一个指标（页面三个指标并行取，按节点路径合并）。 */
export function fetchSalesTree(
  view: "product" | "agent",
  spec: PeriodSpec,
  metric: SalesMetric,
  signal?: AbortSignal,
): Promise<SalesTreeResponse> {
  return apiFetch<SalesTreeResponse>(ROUTE[view], {
    cache: "no-store",
    signal,
    query: { metric, ...periodQuery(spec) },
  });
}
