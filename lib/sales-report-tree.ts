import type {
  SalesCells,
  SalesLevel,
  SalesMetric,
  SalesNode,
  SalesPeriod,
  SalesTreeResponse,
} from "@/lib/sales-report-api";

/** 三个指标的固定顺序（All three 的行 / 列顺序）。 */
export const ALL_METRICS: readonly SalesMetric[] = ["orders", "pax", "amount"];

export type SalesView = "product" | "agent";

/** 每个指标一份；没取到（请求失败）或这个指标里没有这一行 = undefined（显示 0）。 */
export type Vals = Partial<Record<SalesMetric, SalesCells>>;

export interface ReportNode {
  /** 从根到这一行的路径（后端 key 用 / 连），展开 / 收起靠它，换周期后仍认得出。 */
  path: string;
  level: SalesLevel;
  label: string;
  vals: Vals;
  kids: ReportNode[];
}

export interface ReportTree {
  periods: SalesPeriod[];
  nodes: ReportNode[];
  grand: Vals;
}

const total = (n: SalesCells | undefined) => n?.total ?? 0;

/**
 * 一到三个指标的回复按路径合并成一棵树。
 * 顺序照后端（部分 bus / tickets / admin_fee / other；线同 7 Days；代理商按 total 高到低）：
 * 先拿 $ 那次的顺序（S3 A：代理商按 $ 排），只在 Orders / Pax 里有的行接在后面。
 * 三项都是 0 的行（连同下面）不画（后端本来就只给有单的行，这里再保险一次）。
 */
export function mergeTrees(
  responses: Partial<Record<SalesMetric, SalesTreeResponse>>,
): ReportTree | null {
  const order: SalesMetric[] = ["amount", "orders", "pax"];
  const metrics = order.filter((m) => responses[m]);
  if (!metrics.length) return null;
  const periods = responses[metrics[0]]!.periods;

  const byPath = new Map<string, ReportNode>();
  const roots: ReportNode[] = [];
  const grand: Vals = {};

  const add = (
    raw: SalesNode,
    parent: string,
    metric: SalesMetric,
    siblings: ReportNode[],
  ) => {
    const path = parent ? `${parent}/${raw.key}` : raw.key;
    let node = byPath.get(path);
    if (!node) {
      node = { path, level: raw.level, label: raw.label, vals: {}, kids: [] };
      byPath.set(path, node);
      siblings.push(node);
    }
    node.vals[metric] = { total: raw.total, data: raw.data };
    for (const k of raw.children ?? []) add(k, path, metric, node.kids);
  };

  for (const metric of metrics) {
    const res = responses[metric]!;
    grand[metric] = res.grand_total;
    for (const n of res.tree) add(n, "", metric, roots);
  }

  const tidy = (list: ReportNode[]): ReportNode[] =>
    list
      .filter((n) => ALL_METRICS.some((m) => total(n.vals[m]) !== 0))
      .map((n) => ({ ...n, kids: tidy(n.kids) }));

  return { periods, nodes: tidy(roots), grand };
}

/** 一个格子：没有这一行 = 0。 */
export function cellOf(node: SalesCells | undefined, key: string): number {
  return node?.data?.[key] ?? 0;
}
export function totalOf(node: SalesCells | undefined): number {
  return node?.total ?? 0;
}

/** 所有有下层的行的路径（Expand all 用）。 */
export function parentPaths(nodes: ReportNode[]): string[] {
  const out: string[] = [];
  const walk = (list: ReportNode[]) => {
    for (const n of list) {
      if (n.kids.length) {
        out.push(n.path);
        walk(n.kids);
      }
    }
  };
  walk(nodes);
  return out;
}

// ── 导出 CSV：每行一层，按层分列（同一张表能在 Excel 里筛） ──

const CSV_HEAD: Record<SalesMetric, string> = {
  orders: "Orders (incl. pending)",
  pax: "Pax (incl. pending)",
  amount: "$ Amount (USD, confirmed)",
};
const LEVEL_NAME: Record<SalesLevel, string> = {
  part: "Part",
  block: "Line / Supplier",
  row: "Section",
  agent: "Agent",
};
const COLS: Record<SalesView, SalesLevel[]> = {
  product: ["part", "block", "row", "agent"],
  agent: ["agent", "part", "block", "row"],
};

function csvNum(v: number, metric: SalesMetric): number {
  return metric === "amount" ? Number(v.toFixed(2)) : v;
}

export function buildReportCsv(
  view: SalesView,
  tree: ReportTree,
  metrics: readonly SalesMetric[],
  failed: ReadonlySet<SalesMetric>,
) {
  const cols = COLS[view];
  const headers: string[] = ["Row type", ...cols.map((c) => LEVEL_NAME[c])];
  for (const p of tree.periods) {
    for (const m of metrics) headers.push(`${p.label} ${CSV_HEAD[m]}`);
  }
  for (const m of metrics) headers.push(`Total ${CSV_HEAD[m]}`);

  const numbers = (vals: Vals) => {
    const out: (string | number)[] = [];
    for (const p of tree.periods) {
      for (const m of metrics) {
        out.push(failed.has(m) ? "" : csvNum(cellOf(vals[m], p.key), m));
      }
    }
    for (const m of metrics) {
      out.push(failed.has(m) ? "" : csvNum(totalOf(vals[m]), m));
    }
    return out;
  };

  const rows: (string | number)[][] = [];
  const walk = (
    list: ReportNode[],
    names: Partial<Record<SalesLevel, string>>,
  ) => {
    for (const n of list) {
      const here = { ...names, [n.level]: n.label };
      rows.push([
        LEVEL_NAME[n.level],
        ...cols.map((c) => here[c] ?? ""),
        ...numbers(n.vals),
      ]);
      walk(n.kids, here);
    }
  };
  walk(tree.nodes, {});
  rows.push(["Grand total", ...cols.map(() => ""), ...numbers(tree.grand)]);
  return { headers, rows };
}
