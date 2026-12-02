"use client";

import { Fragment } from "react";

import type { SalesMetric, SalesPeriod } from "@/lib/sales-report-api";
import {
  cellOf,
  type ReportNode,
  type ReportTree,
  type SalesView,
  totalOf,
  type Vals,
} from "@/lib/sales-report-tree";
import { cn } from "@/lib/utils";

/** All three 的三种排法：每行三行（默认）/ 每个期间三个子列 / 只看合计。 */
export type Layout = "rows" | "cols" | "totals";

export const METRIC_LABEL: Record<SalesMetric, string> = {
  orders: "Orders",
  pax: "Pax",
  amount: "$ Amount",
};
/** 指标名旁的口径小标记（G401 12-01 起三项都只算 confirmed）。 */
const METRIC_MARK: Record<SalesMetric, string> = {
  orders: "confirmed",
  pax: "confirmed",
  amount: "confirmed",
};
const METRIC_DOT: Record<SalesMetric, string> = {
  orders: "bg-[#6d5bd0]",
  pax: "bg-[#2f8f6b]",
  amount: "bg-[#ba7517]",
};

/** 金额是美元（小数）：$1,003,218.13；其余是整数。 */
export function formatValue(v: number, metric: SalesMetric): string {
  return metric === "amount"
    ? `$${v.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`
    : v.toLocaleString("en-US");
}

function Num({
  v,
  metric,
  failed,
}: {
  v: number;
  metric: SalesMetric;
  failed: boolean;
}) {
  if (failed) return <>—</>;
  return v === 0 ? (
    <span className="font-normal text-[#a29a8f] night:text-white/35">
      {formatValue(v, metric)}
    </span>
  ) : (
    <>{formatValue(v, metric)}</>
  );
}

const TD =
  "border-b-[0.5px] border-black/10 px-2.5 py-[5px] text-right whitespace-nowrap sm:max-xl:px-1.5 max-sm:px-[7px]";
// 半屏（640–1279px）第一列最窄 130px；手机（< 640px）132–150px，名字可以折行，数字列在表框里左右滑（样稿 S7）。
const LBL =
  "sticky left-0 z-[1] min-w-[230px] max-w-[300px] whitespace-normal sm:max-xl:min-w-[130px] max-sm:min-w-[132px] max-sm:max-w-[150px] border-b-[0.5px] border-black/10 px-2.5 py-[5px] text-left align-top shadow-[1px_0_0_rgba(0,0,0,.1)] max-sm:px-[7px]";
const TOT = "border-l-[0.5px] border-black/10 font-semibold";

/** 行底色按深度（同旧版 Group / section / 产品 / agent 四档），合计行黑底。 */
const DEPTH_BG = [
  "bg-[#ece8e1] font-bold",
  "bg-[#f6f4f0] text-[12px] font-semibold",
  "bg-paper",
  "bg-[#f7f4ef] text-[12px]",
];
const GRAND_BG = "bg-[#1a1a1a] font-bold text-white";
/** 名字往里缩：每深一层 18px（手机 6px）。 */
const INDENT = [
  "",
  "pl-[18px] max-sm:pl-[6px]",
  "pl-[36px] max-sm:pl-[12px]",
  "pl-[54px] max-sm:pl-[18px]",
];

interface Ctx {
  metrics: readonly SalesMetric[];
  /** 请求失败的指标：格子显示 —。 */
  failed: ReadonlySet<SalesMetric>;
  layout: Layout;
  periods: SalesPeriod[];
}

/**
 * 一行（部分 / 线 / 节 / 代理商 / 合计）按版式输出几行：
 * 单个指标 = 一行；All three：rows = 每个指标一行（名称格合并），cols = 一行里每期三个子列，totals = 一行三个合计。
 */
function EntityRows({
  ctx,
  bg,
  label,
  vals,
  grand = false,
  attrs,
}: {
  ctx: Ctx;
  bg: string;
  label: React.ReactNode;
  vals: Vals;
  grand?: boolean;
  attrs?: Record<string, string>;
}) {
  const { metrics, failed, layout, periods } = ctx;
  const lbl = (span?: number) => (
    <td className={cn(LBL, bg)} rowSpan={span} data-lbl>
      {label}
    </td>
  );
  const cellFor = (m: SalesMetric, key: string) => (
    <Num v={cellOf(vals[m], key)} metric={m} failed={failed.has(m)} />
  );
  const totalFor = (m: SalesMetric) => (
    <Num v={totalOf(vals[m])} metric={m} failed={failed.has(m)} />
  );

  if (metrics.length === 1 || layout === "cols") {
    const single = metrics.length === 1;
    return (
      <tr className={bg} {...attrs}>
        {lbl()}
        {periods.map((p) =>
          metrics.map((m, k) => (
            <td
              key={`${p.key}-${m}`}
              className={cn(TD, bg, !single && k === 0 && "border-l-[0.5px]")}
              data-metric={m}
            >
              {cellFor(m, p.key)}
            </td>
          )),
        )}
        {metrics.map((m, k) => (
          <td
            key={`tot-${m}`}
            className={cn(TD, bg, TOT, !single && k > 0 && "border-l-0")}
            data-total={m}
          >
            {totalFor(m)}
          </td>
        ))}
      </tr>
    );
  }
  if (layout === "totals") {
    return (
      <tr className={bg} {...attrs}>
        {lbl()}
        {metrics.map((m) => (
          <td key={m} className={cn(TD, bg, TOT)} data-total={m}>
            {totalFor(m)}
          </td>
        ))}
      </tr>
    );
  }
  // rows
  return (
    <>
      {metrics.map((m, k) => (
        <tr key={m} className={bg} {...attrs} data-metric-row={m}>
          {k === 0 ? lbl(metrics.length) : null}
          <td
            className={cn(
              TD,
              bg,
              "min-w-[118px] text-left! text-[11px] text-[#6b5e57] sm:max-xl:min-w-[90px] sm:max-xl:whitespace-normal",
              grand && "text-white/70",
            )}
          >
            <span
              className={cn(
                "mr-1.5 inline-block size-[7px] rounded-full",
                METRIC_DOT[m],
              )}
            />
            {METRIC_LABEL[m]}
            <span className="ml-1 text-[10px] opacity-70">
              {METRIC_MARK[m]}
            </span>
          </td>
          {periods.map((p) => (
            <td key={p.key} className={cn(TD, bg)} data-metric={m}>
              {cellFor(m, p.key)}
            </td>
          ))}
          <td className={cn(TD, bg, TOT)} data-total={m}>
            {totalFor(m)}
          </td>
        </tr>
      ))}
    </>
  );
}

// 名称列表头：手机上可以折行，不把第一列撑宽（第一列 132–150px）。
// text-left!：TH / TD 底子是 text-right，cn 不合并 class，要强制靠左（样稿里名称列表头、Count 列靠左）。
const HEAD_TH =
  "left-0 z-[3] text-left! max-sm:max-w-[150px] max-sm:min-w-[132px] max-sm:whitespace-normal";

export const HEAD_LABEL: Record<SalesView, string> = {
  product: "Part › Line / Supplier › Section › Agent",
  agent: "Agent › Part › Line / Supplier › Section",
};

export function ReportTable({
  view,
  tree,
  metrics,
  failed,
  layout,
  open,
  onToggle,
}: {
  view: SalesView;
  tree: ReportTree;
  metrics: readonly SalesMetric[];
  failed: ReadonlySet<SalesMetric>;
  layout: Layout;
  open: ReadonlySet<string>;
  onToggle: (key: string) => void;
}) {
  const all = metrics.length > 1;
  const L: Layout = all ? layout : "rows";
  const ctx: Ctx = { metrics, failed, layout: L, periods: tree.periods };
  const { periods } = tree;

  const TH =
    "sticky top-0 z-[2] border-b border-black/[.08] bg-[#faf8f5] px-2.5 py-[7px] text-right font-semibold whitespace-nowrap text-[#1a1a1a] sm:whitespace-normal sm:max-xl:px-1.5 max-sm:px-[7px]";
  const head = HEAD_LABEL[view];

  const renderNodes = (list: ReportNode[], depth: number): React.ReactNode =>
    list.map((n) => {
      const isOpen = open.has(n.path);
      const hasKids = n.kids.length > 0;
      const bg = DEPTH_BG[Math.min(depth, DEPTH_BG.length - 1)];
      const label = (
        <span
          className={cn("block", INDENT[Math.min(depth, INDENT.length - 1)])}
        >
          {hasKids ? (
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => onToggle(n.path)}
              className="flex cursor-pointer items-baseline gap-1.5 text-left"
            >
              <span className="w-3 shrink-0">{isOpen ? "▾" : "▸"}</span>
              <span>{n.label}</span>
            </button>
          ) : (
            <span className="flex items-baseline gap-1.5">
              <span className="w-3 shrink-0" />
              <span>{n.label}</span>
            </span>
          )}
        </span>
      );
      return (
        <Fragment key={n.path}>
          <EntityRows
            ctx={ctx}
            bg={bg}
            label={label}
            vals={n.vals}
            attrs={{
              "data-node": n.path,
              "data-level": n.level,
              "data-depth": String(depth),
            }}
          />
          {hasKids && isOpen ? renderNodes(n.kids, depth + 1) : null}
        </Fragment>
      );
    });

  return (
    <div className="overflow-x-auto rounded-[10px] border-[0.5px] border-black/10">
      <table className="w-full border-separate border-spacing-0 text-[12.5px] text-[#1a1a1a] tabular-nums">
        <thead>
          {L === "totals" ? (
            <tr>
              <th className={cn(TH, HEAD_TH)}>{head}</th>
              {metrics.map((m) => (
                <th key={m} className={cn(TH, TOT)}>
                  {METRIC_LABEL[m]}
                  <div className="text-[10px] font-normal text-[#8a847c]">
                    {METRIC_MARK[m]}
                  </div>
                </th>
              ))}
            </tr>
          ) : all && L === "cols" ? (
            <>
              <tr>
                <th rowSpan={2} className={cn(TH, HEAD_TH)}>
                  {head}
                </th>
                {periods.map((p) => (
                  <th
                    key={p.key}
                    colSpan={metrics.length}
                    className={cn(
                      TH,
                      "border-l-[0.5px] border-black/10 text-center",
                    )}
                  >
                    {p.label}
                  </th>
                ))}
                <th
                  colSpan={metrics.length}
                  className={cn(TH, TOT, "text-center")}
                >
                  Total
                </th>
              </tr>
              <tr>
                {[...periods, null].flatMap((p) =>
                  metrics.map((m, k) => (
                    <th
                      key={`${p?.key ?? "t"}-${m}`}
                      className={cn(
                        TH,
                        "top-[28px] text-[11px] font-medium text-[#6b5e57]",
                        k === 0 && "border-l-[0.5px] border-black/10",
                      )}
                    >
                      {m === "amount" ? "$" : METRIC_LABEL[m]}
                    </th>
                  )),
                )}
              </tr>
            </>
          ) : (
            <tr>
              <th className={cn(TH, HEAD_TH)}>{head}</th>
              {all ? <th className={cn(TH, "text-left!")}>Count</th> : null}
              {periods.map((p) => (
                <th key={p.key} className={TH}>
                  {p.label}
                </th>
              ))}
              <th className={cn(TH, TOT)}>Total</th>
            </tr>
          )}
        </thead>
        <tbody>
          {renderNodes(tree.nodes, 0)}
          <EntityRows
            ctx={ctx}
            bg={GRAND_BG}
            grand
            label="Grand total"
            vals={tree.grand}
            attrs={{ "data-grand": "" }}
          />
        </tbody>
      </table>
    </div>
  );
}
