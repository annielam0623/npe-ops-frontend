"use client";

import { Fragment, type ReactNode } from "react";

import { laToday } from "@/lib/la-date";
import { cn } from "@/lib/utils";
import type { OperationReport, ReportCountType } from "@/types";

import {
  STATUS_COLOR_CLASS,
  STATUS_LABEL,
  STATUS_TAG_CLASS,
  TYPE_LABEL,
  TYPE_TAG_CLASS,
  TYPE_TEXT_CLASS,
} from "./config";
import { ResolvedResultInline } from "./resolved-result";
import { COUNT_LABEL, COUNT_TYPES } from "./type-counts";

/**
 * DOR 总表（preview v9 A7DcAPyFZVnabpJri3KCGD，Annie 2026-12-17「动手」）：点顶上计数后，下面换成这一类的
 * 「日期 × 团简写」总表。一行 = 一天 × 一个简写；第一行团简写，第二行代理商在前、再导游 / 司机（D13–D19）；
 * 行里每单一行（订单号 ↗ 新标签页开 Order details · 客人名 · 状态 · Details 原地展开报告卡）。
 * 计数只数未处理（D14）；不画胶囊（Annie 2026-12-17「不要画胶囊了，好难看。」），状态都是彩色字。
 *
 * 全部类型（混合总表，preview BFsCC3hXKgDPk7UajAvzLJ，Annie 2026-12-21「Daily Operation Report 总表 动手」）：
 * 页面一打开就是它，type = null。行的合法不变（一天 × 一个简写，E2）；每单前面多一个彩色类型字（E3）；
 * 一行里先按类型（计数那排的顺序）再按登记时间（E4）；第一列统称 Date（E5）；第二行合起来写（E6）。
 */

export const NO_TOUR = "No tour";
/** 总表的日期用橙色（Annie 2026-12-19「总表的日期换成橙色」；同 lunch-panel / order-story 的 #fb923c）。 */
const DATE_COLOR = "text-[#fb923c]";
/** 没有日期的那几行（排在表末尾，第一列写「No date」）。 */
export const NO_DATE = "";

const UNRESOLVED_SET = new Set(["open", "in_progress", "waiting_reschedule"]);
export function isUnresolved(r: OperationReport): boolean {
  return UNRESOLVED_SET.has(r.status);
}

/** 后端 B4 上线前 Lunch 列表项没有 tour_date ⇒ 没法排总表，先照旧出列表（v9 B4「没补之前」）。 */
export function summaryAvailable(items: OperationReport[]): boolean {
  return items
    .filter((r) => r.report_type === "lunch")
    .every((r) => "tour_date" in r);
}

/** 第一列的日期（D3 / B1）：No show、Lunch = 团期；Accident = 事发日；Complaint / Emergency = 登记日（LA）。 */
export function eventDate(r: OperationReport): string | null {
  // 后端 B1 的 event_date 口径相同（读不到时用登记日兜底），有就直接用。
  if (r.event_date) return r.event_date;
  if (r.report_type === "no_show")
    return r.tour_date || r.details.tour_date || laDate(r.created_at);
  if (r.report_type === "lunch") return r.tour_date || r.run_date || null;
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
/** 混合总表第一列（E5）：每种报告用自己的日期，统称 Date。 */
const MIXED_FIRST_COLUMN = "Date";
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

/**
 * 同一天同一个简写合成一行（D17）；日期新的在上，同一天按简写 A→Z（No tour 最后）；
 * 一行里先按类型（计数那排的顺序，混合总表 E4）、同类型按登记时间新到旧（D1 / D8）。
 */
export function buildSummaryRows(
  items: OperationReport[],
  range: { from: string; to: string },
): SummaryRow[] {
  const map = new Map<string, SummaryRow>();
  for (const r of items) {
    // 拿不到日期的（例如 Lunch 的 tour_date 是 null）不丢，归到表末尾「No date」（b3 非阻断 ⑤）；From / To 管不到它们。
    const date = eventDate(r) ?? NO_DATE;
    // From / To 在总表里指第一列那个日期（v9 第 3 节；后端 B1 之前前端自己筛）。
    if (date !== NO_DATE && range.from && date < range.from) continue;
    if (date !== NO_DATE && range.to && date > range.to) continue;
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
      (a, b) =>
        typeRank(a) - typeRank(b) ||
        b.created_at.localeCompare(a.created_at) ||
        b.id - a.id,
    );
    row.unresolved = row.reports.filter(isUnresolved).length;
    row.differences = row.reports.filter(
      (r) => r.lunch_flags?.differences,
    ).length;
    row.second = secondLine(row.reports);
  }
  rows.sort((a, b) => {
    if (a.date !== b.date) {
      // NO_DATE 是空字符串，本来就排最后（新日期在上 = 字符串大的在上）；写明白。
      if (a.date === NO_DATE) return 1;
      if (b.date === NO_DATE) return -1;
      return a.date < b.date ? 1 : -1;
    }
    if (a.tour === NO_TOUR) return 1;
    if (b.tour === NO_TOUR) return -1;
    return a.tour.localeCompare(b.tour, "en", { sensitivity: "base" });
  });
  return rows;
}

function typeRank(r: OperationReport): number {
  const i = COUNT_TYPES.indexOf(r.report_type as ReportCountType);
  return i < 0 ? COUNT_TYPES.length : i;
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
 * 一行里有几种类型（混合总表，E6）：代理商整行去重；导游 / 司机从 No show、Accident 取，用「/」隔开；
 * Complaint / Emergency 的团期不写这里，写在那一单自己后面（OrderLine）。
 */
function secondLine(reports: OperationReport[]): string {
  const types = new Set(reports.map((r) => r.report_type));
  const agents = uniq(reports.map((r) => r.agent_name)).join(", ");
  if (types.size > 1) {
    const parts: string[] = [];
    const ns = reports.filter((r) => r.report_type === "no_show");
    if (ns.length) {
      const groups = uniq(
        ns.map((r) =>
          crewText(
            r.details.guide_name?.trim() ?? "",
            r.details.driver_name?.trim() ?? "",
          ),
        ),
      );
      parts.push(
        groups.length ? groups.join(" / ") : "Guide / Driver: not on the report",
      );
    }
    const drivers = uniq(
      reports
        .filter((r) => r.report_type === "accident")
        .map((r) => r.details.driver_name),
    );
    if (drivers.length) parts.push(`Driver: ${drivers.join(" / ")}`);
    return [agents, parts.join(" / ")].filter(Boolean).join(" · ");
  }
  const type = reports[0]?.report_type;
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
      crew = NOT_IN_MANIFEST;
  }
  return [agents, crew].filter(Boolean).join(" · ");
}

const NOT_IN_MANIFEST = "Order not found in Main manifest";

/** 混合总表里 Complaint / Emergency 那一单后面的灰字（E6）：团期，或查不到。 */
function tourDateNote(r: OperationReport): string {
  if (r.report_type !== "complaint" && r.report_type !== "emergency") return "";
  if (r.tour_date) return `Tour date ${shortDate(r.tour_date)}`;
  if ("tour_date" in r && r.order_number) return NOT_IN_MANIFEST;
  return "";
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

/**
 * 团注释（v9 2f）：只看后端每条报告的 tour_note，前端不判断哪个团（b3 BLOCKING-2）。
 * 行里有一条带注释，团简写后就加「*」；表下把这些注释原文列出（去重）。后端没这个字段 ⇒ 不打星、不列。
 */
function rowNotes(row: SummaryRow): string[] {
  return uniq(row.reports.map((r) => r.tour_note));
}

function TourName({ row }: { row: SummaryRow }) {
  return (
    <b className={cn("block", row.tour === NO_TOUR && "text-white/60")}>
      {row.tour}
      {rowNotes(row).length ? " *" : ""}
    </b>
  );
}

/**
 * 表上面那行字。type = null（全部类型）：「All reports by date · 8 unresolved · 1 lunch with differences · Click a count to see one type.」；
 * 一类：「No show by tour date · 3 unresolved · Click No show again to see all types.」（preview BFsCC3hXKgDPk7UajAvzLJ 第 7 节）。
 * 右边是 List view（E9）。
 */
export function SummaryHeading({
  type,
  tour,
  unresolved,
  differences,
  viewToggle,
}: {
  type: ReportCountType | null;
  tour: string;
  unresolved: number;
  differences: number;
  viewToggle?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[12.5px]">
      <p data-summary-heading className="text-white/60">
        <b className="text-[#f8fafc]">
          {type ? `${COUNT_LABEL[type]} ${SUM_TITLE[type]}` : "All reports by date"}
        </b>
        {tour ? ` · ${tour}` : ""} · {unresolved} unresolved
        {differences && type === "lunch"
          ? ` · ${differences} with differences`
          : differences && !type
            ? ` · ${differences} lunch with differences`
            : ""}
        <span className="max-sm:hidden">
          {" "}
          ·{" "}
          {type
            ? `Click ${COUNT_LABEL[type]} again to see all types.`
            : "Click a count to see one type."}
        </span>
      </p>
      {viewToggle}
    </div>
  );
}

/** 一单一行：订单号 ↗（新标签页开 Order details）· 客人名 · 状态 · Details。Lunch 没有订单号，写车号。 */
function OrderLine({
  report,
  busLabel,
  open,
  onToggle,
  mixed,
}: {
  report: OperationReport;
  busLabel: string;
  open: boolean;
  onToggle: () => void;
  /** 混合总表：前面写彩色类型字（E3），Complaint / Emergency 后面写团期（E6）。 */
  mixed: boolean;
}) {
  const isLunch = report.report_type === "lunch";
  const order = report.order_number;
  const who = [report.headline, report.subject_name]
    .map((s) => s?.trim())
    .find((s) => s && s !== order);
  const note = mixed ? tourDateNote(report) : "";
  return (
    <div
      data-summary-order={report.id}
      className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-0.5"
    >
      {mixed ? (
        <span
          data-summary-type={report.report_type}
          className={cn(
            TYPE_TAG_CLASS,
            TYPE_TEXT_CLASS[report.report_type],
            "shrink-0 sm:w-[76px]",
          )}
        >
          {TYPE_LABEL[report.report_type]}
        </span>
      ) : null}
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
      {note ? (
        <span data-summary-tour-date className="text-[11.5px] text-white/40">
          {note}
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
      {/* Resolved 后面跟结果字（dor-resolved-result Q4 A），一行截断。 */}
      <ResolvedResultInline report={report} />
      <button
        type="button"
        data-tap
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
  /** null = 全部类型（混合总表）。 */
  type: ReportCountType | null;
  rows: SummaryRow[];
  phone: boolean;
  openIds: ReadonlySet<number>;
  onToggle: (id: number) => void;
  /** 展开的报告卡（就是列表里那张 ReportItem，内容不改，D4）。 */
  renderReport: (report: OperationReport) => ReactNode;
}) {
  const notes = uniq(rows.flatMap(rowNotes));
  const footnote = notes.length ? (
    <div data-summary-footnote className="mt-1.5 text-[11.5px] text-white/45">
      {notes.map((n) => (
        <p key={n} data-summary-note>
          * {n}
        </p>
      ))}
    </div>
  ) : null;

  if (phone) {
    // 手机（v9 2b）：表头不要，日期小标题 + 每个团一张卡；卡片右上角只写未处理数。
    let lastDate: string | null = null;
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
                  data-summary-day={row.date || "none"}
                  className={cn(
                    "mt-3.5 mb-0.5 text-[12px] font-bold",
                    DATE_COLOR,
                  )}
                >
                  {row.date === NO_DATE
                    ? "No date"
                    : `${WEEKDAY_FMT.format(ymdDate(row.date))}, ${shortDate(row.date)}`}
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
                  <TourName row={row} />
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
                      mixed={!type}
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

  let lastDate: string | null = null;
  return (
    <div className="overflow-x-auto">
      <table
        data-summary-table="desktop"
        className="w-full border-separate border-spacing-0 overflow-hidden rounded-xl border border-white/[.14] text-[13px]"
      >
        <thead>
          <tr className="text-left text-[11.5px] text-white/40">
            {[
              type ? FIRST_COLUMN[type] : MIXED_FIRST_COLUMN,
              "Tour",
              "Unresolved",
              !type ? "Reports" : type === "lunch" ? "Lunch check" : "Orders",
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
                    data-summary-date={newDay ? row.date || "none" : undefined}
                    className={cn(
                      cell,
                      "font-bold whitespace-nowrap",
                      DATE_COLOR,
                      row.unresolved && "shadow-[inset_3px_0_0_#fbbf24]",
                    )}
                  >
                    {newDay && row.date === NO_DATE ? (
                      "No date"
                    ) : newDay ? (
                      <>
                        {shortDate(row.date)}
                        <small className="block text-[11.5px] font-normal text-white/40">
                          {WEEKDAY_FMT.format(ymdDate(row.date))}
                        </small>
                      </>
                    ) : null}
                  </td>
                  <td className={cell}>
                    <TourName row={row} />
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
                    {/* 只有 Lunch 会有 differences，混合总表里也照写（E7）。 */}
                    {(!type || type === "lunch") && row.differences ? (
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
                        mixed={!type}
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
