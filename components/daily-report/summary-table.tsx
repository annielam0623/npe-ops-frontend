"use client";

import { Fragment, type ReactNode } from "react";

import { laToday } from "@/lib/la-date";
import { cn } from "@/lib/utils";
import type { OperationReport, ReportCountType } from "@/types";

import {
  STATUS_COLOR_CLASS,
  STATUS_LABEL,
  STATUS_TAG_CLASS,
} from "./config";
import { COUNT_LABEL } from "./type-counts";

/**
 * DOR 总表（preview v9 A7DcAPyFZVnabpJri3KCGD，Annie 2026-12-17「动手」）：点顶上计数后，下面换成这一类的
 * 「日期 × 团简写」总表。一行 = 一天 × 一个简写；第一行团简写，第二行代理商在前、再导游 / 司机（D13–D19）；
 * 行里每单一行（订单号 ↗ 新标签页开 Order details · 客人名 · 状态 · Details 原地展开报告卡）。
 * 计数只数未处理（D14）；不画胶囊（Annie 2026-12-17「不要画胶囊了，好难看。」），状态都是彩色字。
 */

export const NO_TOUR = "No tour";

const UNRESOLVED_SET = new Set(["open", "in_progress", "waiting_reschedule"]);
export function isUnresolved(r: OperationReport): boolean {
  return UNRESOLVED_SET.has(r.status);
}

/** 后端 B4 上线前 Lunch 列表项没有 tour_date ⇒ 没法排总表，点 Lunch 先照旧出列表（v9 B4「没补之前」）。 */
export function summaryAvailable(
  type: ReportCountType,
  items: OperationReport[],
): boolean {
  if (type !== "lunch") return true;
  return items.every((r) => "tour_date" in r);
}

/** 第一列的日期（D3 / B1）：No show、Lunch = 团期；Accident = 事发日；Complaint / Emergency = 登记日（LA）。 */
export function eventDate(r: OperationReport): string | null {
  if (r.report_type === "no_show")
    return r.tour_date || r.details.tour_date || laDate(r.created_at);
  if (r.report_type === "lunch") return r.tour_date || null;
  if (r.report_type === "accident")
    return laDate(r.details.occurred_at) || laDate(r.created_at);
  return laDate(r.created_at);
}

function laDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : laToday(at);
}

/** 团名（D9 / D10 / D17）：后端 tour_short（B6）；没上线前 No show 用 product_name / product_code；其余归 No tour。 */
export function tourLabel(r: OperationReport): string {
  const short = r.tour_short?.trim();
  if (short) return short;
  if (r.report_type === "no_show") {
    const name =
      r.details.product_name?.trim() || r.details.product_code?.trim();
    if (name) return name;
  }
  return NO_TOUR;
}

export const FIRST_COLUMN: Record<ReportCountType, string> = {
  no_show: "Tour date",
  lunch: "Tour date",
  accident: "Date it happened",
  complaint: "Date logged",
  emergency: "Date logged",
};
const SUM_TITLE: Record<ReportCountType, string> = {
  no_show: "by tour date",
  lunch: "by tour date",
  accident: "by date it happened",
  complaint: "by date logged",
  emergency: "by date logged",
};

export interface SummaryRow {
  key: string;
  date: string;
  tour: string;
  /** 第二行（代理商 · 导游 / 司机）；没有就空。 */
  second: string;
  reports: OperationReport[];
  unresolved: number;
  differences: number;
}

/** 同一天同一个简写合成一行（D17）；日期新的在上，同一天按简写 A→Z（No tour 最后），一行里按登记时间新到旧（D1 / D8）。 */
export function buildSummaryRows(
  items: OperationReport[],
  range: { from: string; to: string },
): SummaryRow[] {
  const map = new Map<string, SummaryRow>();
  for (const r of items) {
    const date = eventDate(r);
    if (!date) continue;
    // From / To 在总表里指第一列那个日期（v9 第 3 节；后端 B1 之前前端自己筛）。
    if (range.from && date < range.from) continue;
    if (range.to && date > range.to) continue;
    const tour = tourLabel(r);
    const key = `${date}|${tour}`;
    let row = map.get(key);
    if (!row) {
      row = {
        key,
        date,
        tour,
        second: "",
        reports: [],
        unresolved: 0,
        differences: 0,
      };
      map.set(key, row);
    }
    row.reports.push(r);
  }
  const rows = [...map.values()];
  for (const row of rows) {
    row.reports.sort(
      (a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id,
    );
    row.unresolved = row.reports.filter(isUnresolved).length;
    row.differences = row.reports.filter(
      (r) => r.lunch_flags?.differences,
    ).length;
    row.second = secondLine(row.reports);
  }
  rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (a.tour === NO_TOUR) return 1;
    if (b.tour === NO_TOUR) return -1;
    return a.tour.localeCompare(b.tour, "en", { sensitivity: "base" });
  });
  return rows;
}

function uniq(list: (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const v = raw?.trim();
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  return out;
}

/** 一组导游 / 司机：同一个人写「Guide / Driver: X」，否则「Guide: G · Driver: D」。 */
function crewText(guide: string, driver: string): string {
  if (guide && driver && guide.toLowerCase() === driver.toLowerCase())
    return `Guide / Driver: ${guide}`;
  return [guide && `Guide: ${guide}`, driver && `Driver: ${driver}`]
    .filter(Boolean)
    .join(" · ");
}

/**
 * 第二行（D13–D19）：代理商放最前（去重，后端对没 money_view 的人给 null，这里就不写），然后导游 / 司机；
 * 同一行几组不同的导游司机用「/」隔开（D18）。
 */
function secondLine(reports: OperationReport[]): string {
  const type = reports[0]?.report_type;
  const agents = uniq(reports.map((r) => r.agent_name)).join(", ");
  let crew = "";
  if (type === "no_show") {
    const groups = uniq(
      reports.map((r) =>
        crewText(
          r.details.guide_name?.trim() ?? "",
          r.details.driver_name?.trim() ?? "",
        ),
      ),
    );
    crew = groups.length
      ? groups.join(" / ")
      : "Guide / Driver: not on the report";
  } else if (type === "accident") {
    const drivers = uniq(reports.map((r) => r.details.driver_name));
    crew = drivers.length ? `Driver: ${drivers.join(" / ")}` : "";
  } else if (type === "complaint" || type === "emergency") {
    // B3：后端按订单号从 Main manifest 带团期；带了键但是 null = 查不到。
    const dates = uniq(reports.map((r) => r.tour_date));
    if (dates.length) crew = `Tour date ${dates.map(shortDate).join(", ")}`;
    else if (reports.some((r) => "tour_date" in r && r.order_number))
      crew = "Order not found in Main manifest";
  }
  return [agents, crew].filter(Boolean).join(" · ");
}

const DAY_FMT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const WEEKDAY_FMT = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  timeZone: "UTC",
});
function ymdDate(ymd: string): Date {
  return new Date(`${ymd}T12:00:00Z`);
}
function shortDate(ymd: string): string {
  return DAY_FMT.format(ymdDate(ymd));
}

/** Tour 下拉的选项（D11 / D15）：当前总表里出现过的团，A→Z，后面是未处理数（0 不写）。 */
export function tourOptions(
  rows: SummaryRow[],
): { tour: string; unresolved: number }[] {
  const map = new Map<string, number>();
  for (const row of rows)
    map.set(row.tour, (map.get(row.tour) ?? 0) + row.unresolved);
  return [...map.entries()]
    .map(([tour, unresolved]) => ({ tour, unresolved }))
    .sort((a, b) => {
      if (a.tour === NO_TOUR) return 1;
      if (b.tour === NO_TOUR) return -1;
      return a.tour.localeCompare(b.tour, "en", { sensitivity: "base" });
    });
}

/** CHD 那几行（PFYF01 Admin fee 行）后面带「*」，原因写在表下注释（v9 2f / D17）。 */
const STAR_TOURS = new Set(["CHD"]);

function TourName({ tour }: { tour: string }) {
  return (
    <b className={cn("block", tour === NO_TOUR && "text-white/60")}>
      {tour}
      {STAR_TOURS.has(tour) ? " *" : ""}
    </b>
  );
}

export function SummaryHeading({
  type,
  tour,
  unresolved,
  differences,
}: {
  type: ReportCountType;
  tour: string;
  unresolved: number;
  differences: number;
}) {
  return (
    <p data-summary-heading className="text-[12.5px] text-white/60">
      <b className="text-[#f8fafc]">
        {COUNT_LABEL[type]} {SUM_TITLE[type]}
      </b>
      {tour ? ` · ${tour}` : ""} · {unresolved} unresolved
      {type === "lunch" && differences
        ? ` · ${differences} with differences`
        : ""}
      <span className="max-sm:hidden">
        {" "}
        · Click {COUNT_LABEL[type]} again to see the list.
      </span>
    </p>
  );
}

/** 一单一行：订单号 ↗（新标签页开 Order details）· 客人名 · 状态 · Details。Lunch 没有订单号，写车号。 */
function OrderLine({
  report,
  busLabel,
  open,
  onToggle,
}: {
  report: OperationReport;
  busLabel: string;
  open: boolean;
  onToggle: () => void;
}) {
  const isLunch = report.report_type === "lunch";
  const order = report.order_number;
  const who = [report.headline, report.subject_name]
    .map((s) => s?.trim())
    .find((s) => s && s !== order);
  return (
    <div
      data-summary-order={report.id}
      className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-0.5"
    >
      {isLunch ? (
        <button
          type="button"
          onClick={onToggle}
          className="font-semibold underline-offset-2 hover:underline"
        >
          {busLabel}
        </button>
      ) : order ? (
        <a
          href={`/orders/${encodeURIComponent(order)}`}
          target="_blank"
          rel="noopener noreferrer"
          title={`Opens Order details (/orders/${order}) in a new tab`}
          data-summary-order-link
          className="font-mono text-[12.5px] text-[#93c5fd] underline underline-offset-[3px]"
        >
          {order} ↗
        </a>
      ) : (
        <span className="font-mono text-[12px] text-white/45">no order #</span>
      )}
      {!isLunch && who ? (
        <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">
          {who}
        </span>
      ) : null}
      {isLunch ? (
        report.lunch_flags?.differences ? (
          <span className="text-[11.5px] font-bold text-[#f87171]">
            Differences
          </span>
        ) : report.lunch_flags?.guide_not_confirmed ? (
          <span className="text-[11.5px] font-bold text-[#fbbf24]">
            Guide did not confirm
          </span>
        ) : (
          <span className="text-[11.5px] font-bold text-[#4ade80]">
            Matched
          </span>
        )
      ) : null}
      <span
        data-status-tag
        className={cn(STATUS_TAG_CLASS, STATUS_COLOR_CLASS[report.status])}
      >
        {STATUS_LABEL[report.status]}
      </span>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="ml-auto text-xs text-white/60 underline underline-offset-2 hover:text-white"
      >
        {open ? "Hide details" : "Details"}
      </button>
    </div>
  );
}

function busLabels(row: SummaryRow): Map<number, string> {
  const out = new Map<number, string>();
  const single = row.reports.length === 1;
  for (const r of row.reports) {
    const n = r.bus_number?.trim();
    out.set(r.id, n ? `Bus ${n}` : single ? "Bus" : `Bus · #${r.id}`);
  }
  return out;
}

export function SummaryTable({
  type,
  rows,
  phone,
  openIds,
  onToggle,
  renderReport,
}: {
  type: ReportCountType;
  rows: SummaryRow[];
  phone: boolean;
  openIds: ReadonlySet<number>;
  onToggle: (id: number) => void;
  /** 展开的报告卡（就是列表里那张 ReportItem，内容不改，D4）。 */
  renderReport: (report: OperationReport) => ReactNode;
}) {
  const star = rows.some((r) => STAR_TOURS.has(r.tour));
  const footnote = star ? (
    <p data-summary-footnote className="mt-1.5 text-[11.5px] text-white/45">
      * CHD: on that day the booking in Rezdy only had an Admin fee line; the
      real tour was 2–3 days later and is not given, so it is not guessed.
    </p>
  ) : null;

  if (phone) {
    // 手机（v9 2b）：表头不要，日期小标题 + 每个团一张卡；卡片右上角只写未处理数。
    let lastDate = "";
    return (
      <div data-summary-table="phone" className="flex flex-col">
        {rows.map((row) => {
          const showDay = row.date !== lastDate;
          lastDate = row.date;
          const buses = busLabels(row);
          return (
            <Fragment key={row.key}>
              {showDay ? (
                <p
                  data-summary-day={row.date}
                  className="mt-3.5 mb-0.5 text-[12px] font-bold text-white/40"
                >
                  {WEEKDAY_FMT.format(ymdDate(row.date))},{" "}
                  {shortDate(row.date)}
                </p>
              ) : null}
              <div
                data-summary-row={row.key}
                className={cn(
                  "mt-2 rounded-xl border border-white/[.14] bg-white/[.03] px-2.5 py-2",
                  row.unresolved && "border-l-[3px] border-l-[#fbbf24]",
                )}
              >
                <div className="flex justify-between gap-2">
                  <TourName tour={row.tour} />
                  {row.unresolved ? (
                    <span
                      data-summary-unresolved
                      className="text-[12px] font-bold whitespace-nowrap text-[#fbbf24]"
                    >
                      {row.unresolved} unresolved
                    </span>
                  ) : null}
                </div>
                {row.second ? (
                  <p className="mb-1 text-[12px] text-white/60">{row.second}</p>
                ) : null}
                {row.reports.map((r) => (
                  <Fragment key={r.id}>
                    <OrderLine
                      report={r}
                      busLabel={buses.get(r.id) ?? "Bus"}
                      open={openIds.has(r.id)}
                      onToggle={() => onToggle(r.id)}
                    />
                    {openIds.has(r.id) ? (
                      <ul className="m-0 mt-1 mb-1.5 list-none p-0">
                        {renderReport(r)}
                      </ul>
                    ) : null}
                  </Fragment>
                ))}
              </div>
            </Fragment>
          );
        })}
        {footnote}
      </div>
    );
  }

  let lastDate = "";
  return (
    <div className="overflow-x-auto">
      <table
        data-summary-table="desktop"
        className="w-full border-separate border-spacing-0 overflow-hidden rounded-xl border border-white/[.14] text-[13px]"
      >
        <thead>
          <tr className="text-left text-[11.5px] text-white/40">
            {[
              FIRST_COLUMN[type],
              "Tour",
              "Unresolved",
              type === "lunch" ? "Lunch check" : "Orders",
            ].map((h) => (
              <th
                key={h}
                className="border-b border-white/[.14] bg-white/[.04] px-2.5 py-[7px] font-bold whitespace-nowrap"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const newDay = row.date !== lastDate;
            lastDate = row.date;
            const buses = busLabels(row);
            const cell = cn(
              "px-2.5 py-2 align-top",
              i > 0 &&
                (newDay
                  ? "border-t border-white/[.22]"
                  : "border-t border-white/[.08]"),
            );
            const opened = row.reports.filter((r) => openIds.has(r.id));
            return (
              <Fragment key={row.key}>
                <tr data-summary-row={row.key}>
                  <td
                    className={cn(
                      cell,
                      "font-bold whitespace-nowrap",
                      row.unresolved && "shadow-[inset_3px_0_0_#fbbf24]",
                    )}
                  >
                    {newDay ? (
                      <>
                        {shortDate(row.date)}
                        <small className="block text-[11.5px] font-normal text-white/40">
                          {WEEKDAY_FMT.format(ymdDate(row.date))}
                        </small>
                      </>
                    ) : null}
                  </td>
                  <td className={cell}>
                    <TourName tour={row.tour} />
                    {row.second ? (
                      <small className="text-[11.5px] text-white/40">
                        {row.second}
                      </small>
                    ) : null}
                  </td>
                  <td className={cn(cell, "whitespace-nowrap")}>
                    {row.unresolved ? (
                      <span
                        data-summary-unresolved
                        className="font-bold text-[#fbbf24]"
                      >
                        {row.unresolved}
                      </span>
                    ) : null}
                    {type === "lunch" && row.differences ? (
                      <span className="block text-[11.5px] font-bold text-[#f87171]">
                        {row.differences} with differences
                      </span>
                    ) : null}
                  </td>
                  <td className={cn(cell, "w-[55%]")}>
                    {row.reports.map((r) => (
                      <OrderLine
                        key={r.id}
                        report={r}
                        busLabel={buses.get(r.id) ?? "Bus"}
                        open={openIds.has(r.id)}
                        onToggle={() => onToggle(r.id)}
                      />
                    ))}
                  </td>
                </tr>
                {opened.length ? (
                  <tr data-summary-expand={row.key}>
                    <td colSpan={4} className="bg-white/[.02] px-3 pt-2.5 pb-3">
                      <ul className="m-0 flex list-none flex-col gap-2 p-0">
                        {opened.map((r) => (
                          <Fragment key={r.id}>{renderReport(r)}</Fragment>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {footnote}
    </div>
  );
}
