"use client";

import { Fragment, useEffect, useMemo, useState } from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import { apiFetch } from "@/lib/api-client";
import {
  fetchCommissionOptions,
  type CommissionAddon,
} from "@/lib/commission-api";
import {
  periodQuery,
  type PeriodSpec,
  type SalesPeriod,
} from "@/lib/sales-report-api";
import { buildQueryString, cn } from "@/lib/utils";

/*
 * 销售报表 › Add-ons sold by guides（Annie 2026-12-24 3A；preview v2.7 第 6 节）。现有的主表一个字不动，这块加在最下面。
 * 数据：后端 GET /api/sales-report/add-ons（跟主表同一组期间参数、同一组列，按 Service Date 归列；没有售价）。
 * commission 只有 HR › Commission: Manage 的人回包里才有（后端 SA-1）：没有这个键就不出 Commission 那一行。
 * 西峡 / 南峡分开（Annie 2026-12-26）：每个项目归 Add-ons 表里它的团，每个团一行合计，不出两边加在一起的总数。
 * 后端（4d 合同 2026-12-26 第 4 节）：每个项目带 manifest_id / tour，回包有 tours:[{manifest_id, tour, cells, total}]
 * 每团合计、没有两边加在一起的总数 ⇒ 有 tours 就照它分组、合计照它出。
 * 老回包（没有 tours）：团从 /api/commission/options 来（员工都有 Commission: Enter），合计页面自己加；拿不到就不分团、也不出合计。
 */

interface Cell {
  orders: number;
  rows: number;
  pax: number;
  commission?: string | null;
  no_rate_rows: number;
}
interface Item {
  product_name: string;
  manifest_id?: number | null;
  tour?: string | null;
  cells: Record<string, Cell>;
  total: Cell;
}
interface TourTotal {
  manifest_id: number | null;
  tour: string;
  cells: Record<string, Cell>;
  total: Cell;
}
interface AddOnsView {
  range: { start: string; end: string };
  periods: SalesPeriod[];
  items: Item[];
  tours?: TourTotal[];
  /** 老回包才有。 */
  total?: { cells: Record<string, Cell>; total: Cell };
}
interface Group {
  tour: string | null;
  items: Item[];
  /** 后端给的这团合计；没有 ⇒ 页面自己加。 */
  sums?: TourTotal;
}

const TH =
  "border border-[#cfd4dc] bg-[#f1f3f6] px-2.5 py-1.5 text-left text-[11px] font-semibold whitespace-nowrap text-[#374151]";
const TD = "border border-[#e1e5ea] px-2.5 py-1.5 text-[12.5px] align-middle";
const NUM = "text-right tabular-nums whitespace-nowrap";

const usd = (v: number) =>
  `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function AddOnsBlock({
  spec,
  reloadKey,
  onUnauthorized,
}: {
  spec: PeriodSpec;
  reloadKey: number;
  onUnauthorized: () => void;
}) {
  const [view, setView] = useState<AddOnsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [addons, setAddons] = useState<CommissionAddon[] | null>(null);
  const specKey = JSON.stringify(spec);

  useEffect(() => {
    const c = new AbortController();
    setView(null);
    setError(null);
    apiFetch<AddOnsView>("/api/sales-report/add-ons", {
      cache: "no-store",
      signal: c.signal,
      query: periodQuery(spec),
    })
      .then(setView)
      .catch((e) => {
        if (c.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorized();
        else setError(describeError(e));
      });
    return () => c.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- spec 按值比（specKey）
  }, [specKey, reloadKey, onUnauthorized]);

  useEffect(() => {
    const c = new AbortController();
    fetchCommissionOptions(c.signal)
      .then((o) => setAddons(o.addons))
      .catch(() => {
        if (!c.signal.aborted) setAddons([]);
      });
    return () => c.abort();
  }, []);

  const money = view
    ? view.items.some((i) => i.total.commission !== undefined) ||
      view.tours?.some((t) => t.total.commission !== undefined) ||
      view.total?.total.commission !== undefined
    : false;

  /** 项目按团分开：[{tour, items}]；拿不到团 ⇒ 一组、tour = null。 */
  const groups = useMemo((): Group[] => {
    if (!view) return [];
    if (view.tours) {
      const key = (id: number | null | undefined, name: string | null | undefined) =>
        id != null ? `id:${id}` : `name:${name ?? ""}`;
      return view.tours.map((t) => ({
        tour: t.tour,
        sums: t,
        items: view.items.filter(
          (it) => key(it.manifest_id, it.tour) === key(t.manifest_id, t.tour),
        ),
      }));
    }
    const byName = new Map<string, CommissionAddon>();
    for (const a of addons ?? []) byName.set(a.product_name.toLowerCase(), a);
    if (!addons?.length)
      return [{ tour: null as string | null, items: view.items }];
    const order: string[] = [];
    for (const a of addons) if (!order.includes(a.tour)) order.push(a.tour);
    const by = new Map<string, Item[]>();
    for (const it of view.items) {
      const t = byName.get(it.product_name.toLowerCase())?.tour ?? "Other";
      by.set(t, [...(by.get(t) ?? []), it]);
    }
    return [...by.keys()]
      .sort((a, b) => {
        const ia = order.includes(a) ? order.indexOf(a) : 1e9;
        const ib = order.includes(b) ? order.indexOf(b) : 1e9;
        return ia - ib || a.localeCompare(b);
      })
      .map((tour) => ({ tour: tour as string | null, items: by.get(tour) ?? [] }));
  }, [view, addons]);

  const labelOf = (name: string) =>
    (addons ?? []).find((a) => a.product_name.toLowerCase() === name.toLowerCase());

  const periods = view?.periods ?? [];
  const sumCells = (g: Group, key: string | null) => {
    if (g.sums) {
      const c = key === null ? g.sums.total : g.sums.cells[key];
      return { pax: c?.pax ?? 0, commission: Number(c?.commission ?? 0) };
    }
    const items = g.items;
    let pax = 0;
    let cents = 0;
    for (const it of items) {
      const c = key === null ? it.total : it.cells[key];
      if (!c) continue;
      pax += c.pax;
      cents += Math.round(Number(c.commission ?? 0) * 100);
    }
    return { pax, commission: cents / 100 };
  };

  const csvHref = `/api/sales-report/add-ons?${buildQueryString({
    ...periodQuery(spec),
    format: "csv",
  })}`;

  const empty = view && view.items.length === 0;

  return (
    <section
      data-sales-add-ons
      className="mt-4 rounded-[12px] border-[0.5px] border-black/10 bg-paper text-[#1a1a1a]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-[0.5px] border-black/[.08] px-4 py-3">
        <span className="text-[13px] font-semibold">Add-ons sold by guides</span>
        <span className="flex flex-wrap items-center gap-2 text-[12px] text-[#4b5563]">
          Same period as above · {money ? "commission only, no sale price" : "orders and pax"}
          {view && !empty ? (
            <a
              href={csvHref}
              className="rounded-md border border-[#cbd2dc] bg-white px-2.5 py-1 text-[12px] font-semibold text-[#374151] no-underline"
            >
              ⬇ Add-ons CSV
            </a>
          ) : null}
        </span>
      </div>
      <div className="px-4 py-3">
        {error ? (
          <p className="text-[12.5px] font-semibold text-[#b3261e]">{error}</p>
        ) : !view ? (
          <p className="py-3 text-center text-[12.5px] text-[#4b5563]">Loading…</p>
        ) : empty ? (
          <p className="py-3 text-center text-[12.5px] text-[#4b5563]">
            No add-ons in this period.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse border border-[#cfd4dc]">
              <thead>
                <tr>
                  <th className={TH}>Item</th>
                  <th className={TH} />
                  {periods.length > 1
                    ? periods.map((p) => (
                        <th key={p.key} className={cn(TH, "max-sm:hidden")}>
                          {p.label}
                        </th>
                      ))
                    : null}
                  <th className={TH}>Total</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => {
                  const lines: { k: "orders" | "pax" | "commission"; label: string }[] = [
                    { k: "orders", label: "Orders" },
                    { k: "pax", label: "Pax" },
                    ...(money ? [{ k: "commission" as const, label: "Commission" }] : []),
                  ];
                  const fmt = (c: Cell | undefined, k: (typeof lines)[number]["k"]) => {
                    if (!c) return "—";
                    if (k === "commission") return usd(Number(c.commission ?? 0));
                    return c[k] ? String(c[k]) : "—";
                  };
                  return (
                    <Fragment key={g.tour ?? "all"}>
                      {g.items.map((it) => {
                        const a = labelOf(it.product_name);
                        return lines.map((ln, i) => (
                          <tr key={`${it.product_name}-${ln.k}`} data-add-on-item={it.product_name}>
                            {i === 0 ? (
                              <td className={TD} rowSpan={lines.length}>
                                <b>
                                  {a
                                    ? `${it.tour ?? a.tour} · ${a.label}`
                                    : it.tour
                                      ? `${it.tour} · ${it.product_name}`
                                      : it.product_name}
                                </b>
                                {a ? (
                                  <span className="block text-[10.5px] text-[#6b7280]">
                                    {a.product_name}
                                  </span>
                                ) : null}
                              </td>
                            ) : null}
                            <td className={cn(TD, "text-[#4b5563]")}>{ln.label}</td>
                            {periods.length > 1
                              ? periods.map((p) => (
                                  <td key={p.key} className={cn(TD, NUM, "max-sm:hidden")}>
                                    {fmt(it.cells[p.key], ln.k)}
                                  </td>
                                ))
                              : null}
                            <td className={cn(TD, NUM, "font-bold")}>{fmt(it.total, ln.k)}</td>
                          </tr>
                        ));
                      })}
                      {g.tour !== null ? (
                        <tr data-add-on-tour-total={g.tour}>
                          <td className={cn(TD, "bg-[#f3f6fa] font-bold")}>{g.tour} total</td>
                          <td className={cn(TD, "bg-[#f3f6fa] text-[#4b5563]")}>
                            {money ? "Commission" : "Pax"}
                          </td>
                          {periods.length > 1
                            ? periods.map((p) => {
                                const s = sumCells(g, p.key);
                                return (
                                  <td key={p.key} className={cn(TD, NUM, "bg-[#f3f6fa] max-sm:hidden")}>
                                    {money ? usd(s.commission) : s.pax || "—"}
                                  </td>
                                );
                              })
                            : null}
                          <td className={cn(TD, NUM, "bg-[#f3f6fa] font-bold")}>
                            {(() => {
                              const s = sumCells(g, null);
                              return money ? usd(s.commission) : s.pax || "—";
                            })()}
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-[11.5px] text-[#4b5563]">
          Counted by service date. Each tour has its own total.
        </p>
      </div>
    </section>
  );
}
