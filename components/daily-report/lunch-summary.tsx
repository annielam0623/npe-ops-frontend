"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { ErrorBanner } from "@/components/ui/panel";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchOperationReport } from "@/lib/daily-report-api";
import {
  fetchLunchRange,
  LUNCH_RANGE_MAX,
  mealTotal,
  openLunchBus,
  staffLetters,
  type LunchRange,
  type LunchRangeBus,
  type LunchRangeCounts,
  type LunchRangeGroup,
  type LunchRangeQuery,
} from "@/lib/dor-lunch-api";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type { OperationReport } from "@/types";

import { formatYmd, STATUS_COLOR_CLASS, STATUS_LABEL, STATUS_TAG_CLASS } from "./config";
import { Receipts } from "./lunch-panel";
import { GuestMealsTable, LUNCH_LAB, StaffMeals } from "./lunch-staff";
import { SummaryHeading } from "./summary-table";

/**
 * G477 DOR → Lunch 总表（preview v1.3 https://claude.ai/artifact/LBDQUQ7QB9o3qMs8S3qMBM 第 2 节；Annie 12-24
 * 「版面跟no show一样，按每天日期来排列，然后查询的条件和功能也是一样」）。
 * 一行 = Tour date × 团（新日期在上，后端排好），团里每台带餐车一行：车号 · Guests · Final · Staff n（口味）· Receipt ·
 * Matched / Differences / Not confirmed · 状态 · Details（原地展开）。没有报告行的车（只有今天的）状态写灰字 Not confirmed。
 * 数据只从 GET lunch-range 来（后端从 Bus Manifest 实时算）；Unresolved 数照后端 counts（Q3 C：今天没记录的车不算）。
 */

const PAGE = 20;
const DATE_COLOR = "text-[#fb923c]";
const UNRESOLVED = new Set(["open", "in_progress", "waiting_reschedule"]);

export type LunchStatusFilter = "unresolved" | "resolved" | "all";
const STATUS_QUERY: Record<LunchStatusFilter, string | undefined> = {
  // 后端 lunch-range 只认 open / in_progress / resolved（Lunch 没有 waiting_reschedule）。
  unresolved: "open,in_progress",
  resolved: "resolved",
  all: undefined,
};

export interface LunchFilters {
  status: LunchStatusFilter;
  followUp: string;
  from: string;
  to: string;
  q: string;
}

function toQuery(f: LunchFilters, tour: string): LunchRangeQuery {
  return {
    status: STATUS_QUERY[f.status],
    tour: tour ? Number(tour) : undefined,
    follow_up_user_id: f.followUp
      ? f.followUp === "none"
        ? "none"
        : Number(f.followUp)
      : undefined,
    from: f.from || undefined,
    to: f.to || undefined,
    q: f.q.trim() || undefined,
  };
}

/** 取到至少 want 组（后端每页最多 100）。 */
async function fetchGroups(
  query: LunchRangeQuery,
  want: number,
  signal?: AbortSignal,
): Promise<LunchRange> {
  const first = await fetchLunchRange(
    { ...query, limit: Math.min(want, LUNCH_RANGE_MAX), offset: 0 },
    signal,
  );
  const groups = [...first.groups];
  for (let i = 0; groups.length < want && groups.length < first.total && i < 50; i++) {
    const next = await fetchLunchRange(
      {
        ...query,
        limit: Math.min(want - groups.length, LUNCH_RANGE_MAX),
        offset: groups.length,
      },
      signal,
    );
    if (!next.groups.length) break;
    groups.push(...next.groups);
  }
  return { ...first, groups };
}

export function busId(g: LunchRangeGroup, b: LunchRangeBus): string {
  return `${g.date}|${b.manifest_id}|${b.bus_key}`;
}

function isUnresolvedBus(b: LunchRangeBus): boolean {
  return !!b.status && UNRESOLVED.has(b.status);
}

/** 第二行：每台车「导游 / 司机」（司兼导只写一个名字，没排写 —），几台车用「 · 」隔开、去重。 */
function crewLine(g: LunchRangeGroup): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of g.buses) {
    const gd = b.guide_name.trim();
    const dr = b.driver_name.trim();
    if (!gd && !dr) continue;
    const text = b.driver_is_guide ? gd || dr : `${gd || "—"} / ${dr || "—"}`;
    if (seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    out.push(text);
  }
  return out.join(" · ");
}

function busLabel(b: LunchRangeBus): string {
  return b.bus_number.trim() ? `Bus ${b.bus_number.trim()}` : "Bus";
}

const DAY_FMT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const WEEKDAY_FMT = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  timeZone: "UTC",
});
const ymdDate = (ymd: string) => new Date(`${ymd}T12:00:00Z`);

/** 「Staff 2 (V, B)」；有人没选口味 ⇒ 黄字 meal not picked；没人 ⇒ Staff —。 */
function StaffSummary({ bus, short = false }: { bus: LunchRangeBus; short?: boolean }) {
  const t = bus.staff_totals;
  if (!t || !t.count)
    return (
      <span data-bus-staff className="whitespace-nowrap text-[#5eead4]">
        Staff —
      </span>
    );
  if (short)
    return (
      <span data-bus-staff className="whitespace-nowrap text-[#5eead4]">
        Staff {t.count}
      </span>
    );
  const letters = staffLetters(t);
  const amber = (
    <span data-meal-not-picked className="font-normal text-[#fbbf24]">
      meal not picked
    </span>
  );
  return (
    <span data-bus-staff className="whitespace-nowrap text-[#5eead4]">
      Staff {t.count}{" "}
      {letters.length ? (
        <>
          ({letters.join(", ")}
          {t.unpicked ? <>, {amber}</> : null})
        </>
      ) : (
        <span className="font-normal text-[#fbbf24]">
          (<span data-meal-not-picked>meal not picked</span>)
        </span>
      )}
    </span>
  );
}

function CheckLabel({ bus }: { bus: LunchRangeBus }) {
  if (bus.differences)
    return (
      <span data-bus-check="differences" className="font-bold text-[#f87171]">
        Differences
      </span>
    );
  if (!bus.final)
    return (
      <span data-bus-check="not-confirmed" className="font-bold text-[#fbbf24]">
        Not confirmed
      </span>
    );
  if (bus.receipt)
    return (
      <span data-bus-check="matched" className="font-bold text-[#4ade80]">
        Matched
      </span>
    );
  return null;
}

function ReceiptText({ bus }: { bus: LunchRangeBus }) {
  if (!bus.receipt)
    return (
      <span data-bus-receipt className="text-white/40">
        {bus.receipts ? "No counts yet" : "No receipt"}
      </span>
    );
  const n = mealTotal(bus.receipt.totals);
  return (
    <span data-bus-receipt className="whitespace-nowrap tabular-nums">
      Receipt{" "}
      {bus.differences ? (
        <b className="text-[#f87171]">{n}</b>
      ) : (
        n
      )}
    </span>
  );
}

function StatusText({ bus }: { bus: LunchRangeBus }) {
  if (!bus.status)
    return (
      <span data-status-tag className="text-[12px] text-white/40">
        Not confirmed
      </span>
    );
  return (
    <span
      data-status-tag
      className={cn(STATUS_TAG_CLASS, STATUS_COLOR_CLASS[bus.status])}
    >
      {STATUS_LABEL[bus.status]}
    </span>
  );
}

function GuestsText({ bus }: { bus: LunchRangeBus }) {
  const g = bus.bus_manifest ? mealTotal(bus.bus_manifest) : null;
  const f = bus.final?.totals ? mealTotal(bus.final.totals) : null;
  return (
    <span data-bus-guests className="whitespace-nowrap tabular-nums">
      Guests {g ?? "—"}
      {f !== null ? ` · Final ${f}` : ""}
    </span>
  );
}

function DetailsToggle({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      data-tap
      data-bus-details
      aria-expanded={open}
      onClick={onToggle}
      className="text-xs whitespace-nowrap text-white/60 underline underline-offset-2 hover:text-white"
    >
      {open ? "Hide details" : "Details"}
    </button>
  );
}

function BusLine({
  bus,
  open,
  onToggle,
}: {
  bus: LunchRangeBus;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div
      data-lunch-bus={`${bus.manifest_id}|${bus.bus_key}`}
      className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 py-0.5"
    >
      <b className="min-w-[44px]">{busLabel(bus)}</b>
      <GuestsText bus={bus} />
      <StaffSummary bus={bus} />
      {/* preview 第 2 节：没确认的车先写 Not confirmed 再写 No receipt；其余 Receipt 在前、Matched / Differences 在后。 */}
      {!bus.final && !bus.differences ? (
        <>
          <CheckLabel bus={bus} />
          <ReceiptText bus={bus} />
        </>
      ) : (
        <>
          <ReceiptText bus={bus} />
          <CheckLabel bus={bus} />
        </>
      )}
      <StatusText bus={bus} />
      <span className="ml-auto">
        <DetailsToggle open={open} onToggle={onToggle} />
      </span>
    </div>
  );
}

/** 手机：每车两行（preview 第 5 节）。 */
function BusLinePhone({
  bus,
  open,
  onToggle,
}: {
  bus: LunchRangeBus;
  open: boolean;
  onToggle: () => void;
}) {
  const unpicked = !!bus.staff_totals?.unpicked;
  return (
    <div data-lunch-bus={`${bus.manifest_id}|${bus.bus_key}`} className="mt-1 text-[12.5px]">
      <div className="flex items-baseline justify-between gap-2">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <b>{busLabel(bus)}</b>
          <GuestsText bus={bus} />
          <StaffSummary bus={bus} short />
        </span>
        <CheckLabel bus={bus} />
      </div>
      <div className="flex items-baseline justify-between gap-2 text-[11.5px] text-white/40">
        <span className="min-w-0">
          <ReceiptText bus={bus} /> · <StatusText bus={bus} />
          {unpicked ? (
            <>
              {" "}
              · <span data-meal-not-picked className="text-[#fbbf24]">meal not picked</span>
            </>
          ) : null}
        </span>
        <DetailsToggle open={open} onToggle={onToggle} />
      </div>
    </div>
  );
}

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: LunchRange };

export interface LunchRenderOptions {
  noShowChanged: boolean;
  canConfirm: boolean;
}

export function LunchSummary({
  filters,
  tour,
  tourName,
  reloadKey,
  phone,
  viewToggle,
  onCounts,
  onChanged,
  onUnauthorized,
  renderReport,
}: {
  filters: LunchFilters;
  /** manifest_id（字符串）；"" = All tours。 */
  tour: string;
  tourName: string;
  reloadKey: number;
  phone: boolean;
  viewToggle: ReactNode;
  /** Tour 下拉 / 顶上用：后端 counts + 已取到的团（今天还没有行的团 counts 里没有）。 */
  onCounts: (counts: LunchRangeCounts, groups: LunchRangeGroup[]) => void;
  /** 确认 / 传小票后：整页重读（同 reports-view 的 reload）。 */
  onChanged: () => void;
  onUnauthorized: () => void;
  renderReport: (report: OperationReport, opts: LunchRenderOptions) => ReactNode;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(new Set());
  const queryKey = JSON.stringify(toQuery(filters, tour));
  const keyRef = useRef("");
  const loadedRef = useRef(PAGE);
  const onCountsRef = useRef(onCounts);
  useEffect(() => {
    onCountsRef.current = onCounts;
  });

  useEffect(() => {
    const controller = new AbortController();
    const query = JSON.parse(queryKey) as LunchRangeQuery;
    // 只有查询条件变了才换成 Loading；同样条件重拉（确认 / 改状态后的 reload）保留旧表，不闪、滚动不跳。
    if (keyRef.current !== queryKey) {
      keyRef.current = queryKey;
      loadedRef.current = PAGE;
      setState({ kind: "loading" });
      setOpenKeys(new Set());
    }
    fetchGroups(query, loadedRef.current, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setState({ kind: "ready", data });
        onCountsRef.current(data.counts, data.groups);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else setState({ kind: "error", message: describeError(error) });
      });
    return () => controller.abort();
  }, [queryKey, reloadKey, onUnauthorized]);

  async function loadMore() {
    if (state.kind !== "ready" || loadingMore) return;
    setLoadingMore(true);
    setMoreError("");
    try {
      const next = await fetchLunchRange({
        ...(JSON.parse(queryKey) as LunchRangeQuery),
        limit: PAGE,
        offset: state.data.groups.length,
      });
      const groups = [...state.data.groups, ...next.groups];
      loadedRef.current = groups.length;
      setState({ kind: "ready", data: { ...state.data, groups, total: next.total } });
      onCountsRef.current(next.counts, groups);
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setMoreError(describeError(error));
    } finally {
      setLoadingMore(false);
    }
  }

  const toggle = useCallback((key: string) => {
    setOpenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  if (state.kind === "loading")
    return (
      <div className="rounded-[18px] border border-white/10 bg-white/[.032] p-[22px] text-sm text-white/60">
        Loading…
      </div>
    );
  if (state.kind === "error")
    return (
      <ErrorBanner dark actionLabel="Retry" onAction={onChanged}>
        Failed to load lunch: {state.message}
      </ErrorBanner>
    );

  const data = state.data;
  const groups = data.groups;
  const unresolved = tour
    ? (data.counts.tours.find((t) => String(t.manifest_id) === tour)?.unresolved ?? 0)
    : data.counts.unresolved;
  const differences = groups.reduce(
    (n, g) => n + g.buses.filter((b) => b.differences).length,
    0,
  );
  const beforeStart = !!filters.from && filters.from < data.start_date;
  const detail = (g: LunchRangeGroup, b: LunchRangeBus) => (
    <LunchBusDetail
      key={busId(g, b)}
      group={g}
      bus={b}
      canConfirm={data.can_confirm}
      canUpload={data.can_upload}
      reloadKey={reloadKey}
      onChanged={onChanged}
      onUnauthorized={onUnauthorized}
      renderReport={renderReport}
    />
  );

  return (
    <>
      <SummaryHeading
        type="lunch"
        tour={tourName}
        unresolved={unresolved}
        differences={differences}
        viewToggle={viewToggle}
      />
      {!groups.length ? (
        <div className="rounded-[18px] border border-white/10 bg-white/[.032] p-[22px] text-sm text-white/60">
          No lunch matches these filters.
        </div>
      ) : phone ? (
        <div data-lunch-summary="phone" className="flex flex-col">
          {groups.map((g) => {
            const n = g.buses.filter(isUnresolvedBus).length;
            return (
              <div
                key={`${g.date}|${g.manifest_id}`}
                data-lunch-group={`${g.date}|${g.manifest_id}`}
                className={cn(
                  "mt-2 rounded-xl border border-white/[.14] bg-white/[.03] px-2.5 py-2",
                  n && "border-l-[3px] border-l-[#fbbf24]",
                )}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <b className={DATE_COLOR}>
                    {DAY_FMT.format(ymdDate(g.date))} · {g.tour}
                  </b>
                  <span data-group-unresolved className="text-[12px] whitespace-nowrap text-white/40">
                    {n} unresolved
                  </span>
                </div>
                {g.buses.map((b) => (
                  <Fragment key={busId(g, b)}>
                    <BusLinePhone
                      bus={b}
                      open={openKeys.has(busId(g, b))}
                      onToggle={() => toggle(busId(g, b))}
                    />
                    {openKeys.has(busId(g, b)) ? (
                      <div className="mt-1 mb-1.5">{detail(g, b)}</div>
                    ) : null}
                  </Fragment>
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table
            data-lunch-summary="desktop"
            className="w-full border-separate border-spacing-0 overflow-hidden rounded-xl border border-white/[.14] text-[13px]"
          >
            <thead>
              <tr className="text-left text-[11.5px] text-white/40">
                {["Tour date", "Tour", "Unresolved", "Lunch check"].map((h) => (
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
              {groups.map((g, i) => {
                const newDay = i === 0 || groups[i - 1].date !== g.date;
                const n = g.buses.filter(isUnresolvedBus).length;
                const diffs = g.buses.filter((b) => b.differences).length;
                const crew = crewLine(g);
                const cell = cn(
                  "px-2.5 py-2 align-top",
                  i > 0 &&
                    (newDay
                      ? "border-t border-white/[.22]"
                      : "border-t border-white/[.08]"),
                );
                const opened = g.buses.filter((b) => openKeys.has(busId(g, b)));
                return (
                  <Fragment key={`${g.date}|${g.manifest_id}`}>
                    <tr data-lunch-group={`${g.date}|${g.manifest_id}`}>
                      <td
                        data-lunch-date={newDay ? g.date : undefined}
                        className={cn(
                          cell,
                          "font-bold whitespace-nowrap",
                          DATE_COLOR,
                          n && "shadow-[inset_3px_0_0_#fbbf24]",
                        )}
                      >
                        {newDay ? (
                          <>
                            {DAY_FMT.format(ymdDate(g.date))}
                            <small className="block text-[11.5px] font-normal text-white/40">
                              {WEEKDAY_FMT.format(ymdDate(g.date))}
                            </small>
                          </>
                        ) : null}
                      </td>
                      <td className={cell}>
                        <b className="block">{g.tour}</b>
                        {crew ? (
                          <small className="text-[11.5px] text-white/40">{crew}</small>
                        ) : null}
                      </td>
                      <td className={cn(cell, "whitespace-nowrap")}>
                        <span
                          data-group-unresolved
                          className={n ? "font-bold text-[#fbbf24]" : "text-white/60"}
                        >
                          {n}
                        </span>
                        {diffs ? (
                          <span className="block text-[11.5px] font-bold text-[#f87171]">
                            {diffs} with differences
                          </span>
                        ) : null}
                      </td>
                      <td className={cn(cell, "w-[62%]")}>
                        {g.buses.map((b) => (
                          <BusLine
                            key={busId(g, b)}
                            bus={b}
                            open={openKeys.has(busId(g, b))}
                            onToggle={() => toggle(busId(g, b))}
                          />
                        ))}
                      </td>
                    </tr>
                    {opened.length ? (
                      <tr data-lunch-expand={`${g.date}|${g.manifest_id}`}>
                        <td />
                        <td colSpan={3} className="bg-white/[.02] px-3 pt-2.5 pb-3">
                          <div className="flex flex-col gap-2">
                            {opened.map((b) => detail(g, b))}
                          </div>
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
      {groups.length < data.total ? (
        <button
          type="button"
          data-lunch-more
          onClick={() => void loadMore()}
          disabled={loadingMore}
          className="mx-auto mt-1 block text-[12.5px] text-white/60 underline underline-offset-2 hover:text-white disabled:opacity-60"
        >
          {loadingMore ? "Loading…" : "Show more"}
        </button>
      ) : null}
      {moreError ? (
        <p role="alert" className="m-0 text-center text-[12px] text-[#f87171]">
          {moreError}
        </p>
      ) : null}
      {beforeStart ? (
        <p data-lunch-start className="m-0 text-[12px] text-white/60">
          Lunch records start on {formatYmd(data.start_date)}.
        </p>
      ) : null}
      <p className="m-0 text-[11.5px] text-white/45">
        Guests = the guests&rsquo; lunch count on the Bus Manifest (No show not
        counted). Final = the last confirm. Staff = staff meals, no charge (T
        Turkey · V Veggie · B Roast Beef). Red = the receipt is different from
        the guests&rsquo; final count plus the staff meals.
      </p>
    </>
  );
}

/**
 * 一台车的详情（原地展开）：有报告行 ⇒ 就是列表里那张报告卡（状态、跟进人、Updates、Lunch 详情）；
 * 没有（今天、还没人确认 / 传小票）⇒ 只有 Lunch 那几块，第一次 Confirm 或 Upload 时后端建行。
 */
function LunchBusDetail({
  group,
  bus,
  canConfirm,
  canUpload,
  reloadKey,
  onChanged,
  onUnauthorized,
  renderReport,
}: {
  group: LunchRangeGroup;
  bus: LunchRangeBus;
  canConfirm: boolean;
  canUpload: boolean;
  reloadKey: number;
  onChanged: () => void;
  onUnauthorized: () => void;
  renderReport: (report: OperationReport, opts: LunchRenderOptions) => ReactNode;
}) {
  const [report, setReport] = useState<OperationReport | null>(null);
  const [error, setError] = useState("");
  const reportId = bus.report_id;
  useEffect(() => {
    if (reportId === null) return;
    const controller = new AbortController();
    setError("");
    fetchOperationReport(reportId, controller.signal)
      .then((d) => {
        if (!controller.signal.aborted) setReport(d.report);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorized();
        else setError(describeError(e));
      });
    return () => controller.abort();
  }, [reportId, reloadKey, onUnauthorized]);

  if (reportId === null)
    return (
      <NoRecordPanel
        group={group}
        bus={bus}
        canConfirm={canConfirm}
        canUpload={canUpload}
        onChanged={onChanged}
        onUnauthorized={onUnauthorized}
      />
    );
  if (error)
    return (
      <p role="alert" className="m-0 text-[12.5px] text-[#f87171]">
        Failed to load this bus: {error}
      </p>
    );
  if (!report || report.id !== reportId)
    return <p className="m-0 text-[12.5px] text-white/60">Loading…</p>;
  return (
    <ul data-lunch-detail={busId(group, bus)} className="m-0 list-none p-0">
      {renderReport(report, {
        noShowChanged: bus.no_show_changed,
        canConfirm,
      })}
    </ul>
  );
}

function NoRecordPanel({
  group,
  bus,
  canConfirm,
  canUpload,
  onChanged,
  onUnauthorized,
}: {
  group: LunchRangeGroup;
  bus: LunchRangeBus;
  canConfirm: boolean;
  canUpload: boolean;
  onChanged: () => void;
  onUnauthorized: () => void;
}) {
  const [pending, setPending] = useState<"" | "files" | "counts">("");
  useLeaveGuard(
    pending === "files",
    "The photos you chose are not uploaded yet. Leave without uploading them?",
  );
  const ref = { date: group.date, manifest_id: bus.manifest_id, bus_key: bus.bus_key };
  const rows: [string, string][] = [
    ["Tour date", formatYmd(group.date)],
    ["Bus", `${bus.tour || group.tour} · ${busLabel(bus)}`],
  ];
  if (bus.driver_is_guide && (bus.guide_name || bus.driver_name))
    rows.push(["Guide", `${bus.guide_name || bus.driver_name} (driver/guide)`]);
  else {
    if (bus.guide_name) rows.push(["Guide", bus.guide_name]);
    if (bus.driver_name) rows.push(["Driver", bus.driver_name]);
  }
  if (bus.restaurant) rows.push(["Lunch at", bus.restaurant]);
  return (
    <div
      data-lunch-detail={busId(group, bus)}
      data-lunch-panel="no-record"
      className="flex flex-col gap-1 rounded-[10px] border border-white/10 bg-white/[.02] px-3 pt-2.5 pb-3 text-[13px]"
    >
      <dl className="mb-1.5 grid grid-cols-[max-content_1fr] gap-x-2.5 gap-y-0.5">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-white/40">{k}</dt>
            <dd className="m-0 [overflow-wrap:anywhere] text-[#f8fafc]">{v}</dd>
          </div>
        ))}
      </dl>
      <div className={LUNCH_LAB}>Guest meals (charged)</div>
      <GuestMealsTable
        busManifest={bus.bus_manifest}
        final={bus.final}
        staffTotals={bus.staff_totals}
        expected={null}
        receipt={bus.receipt}
        receiptSub=""
        mismatch={null}
        totalDelta={null}
        unread={0}
        canConfirm={canConfirm}
      />
      <StaffMeals
        bus={ref}
        staffDefault={bus.staff_default}
        staffFinal={bus.staff_final}
        confirmed={!!bus.final}
        canConfirm={canConfirm}
        crewChanged={bus.crew_changed}
        noShowChanged={bus.no_show_changed}
        onConfirmed={onChanged}
        onUnauthorized={onUnauthorized}
      />
      {canUpload ? (
        <Receipts
          reportId={null}
          getReportId={async () => (await openLunchBus(ref)).report_id}
          receipts={[]}
          step2
          onAdded={() => undefined}
          onChanged={() => undefined}
          onPending={setPending}
          onUploaded={onChanged}
          onUnauthorized={onUnauthorized}
        />
      ) : null}
    </div>
  );
}
