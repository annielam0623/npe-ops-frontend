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
  addDaysYmd,
  fetchLunchDay,
  fetchLunchRange,
  guideBlockOf,
  LUNCH_RANGE_MAX,
  LUNCH_START_DATE,
  mealTotal,
  openLunchBus,
  staffBlockOf,
  staffLetters,
  type LunchDay,
  type LunchRange,
  type LunchRangeBus,
  type LunchRangeCounts,
  type LunchRangeGroup,
  type LunchRangeQuery,
} from "@/lib/dor-lunch-api";
import { laToday } from "@/lib/la-date";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type { OperationReport } from "@/types";

import { formatYmd, STATUS_COLOR_CLASS, STATUS_LABEL, STATUS_TAG_CLASS } from "./config";
import { LunchConfirmText, RestaurantCounts } from "./lunch-count";
import { guideExtras } from "./lunch-office";
import { Receipts } from "./lunch-panel";
import { CountBlocks, LUNCH_LAB, ReceiptCheckTable, StaffMeals } from "./lunch-staff";
import { SummaryHeading } from "./summary-table";

/**
 * G477 DOR → Lunch 总表（preview v1.3 https://claude.ai/artifact/LBDQUQ7QB9o3qMs8S3qMBM 第 2 节；Annie 12-24
 * 「版面跟no show一样，按每天日期来排列，然后查询的条件和功能也是一样」）。
 * 一行 = Tour date × 团（新日期在上，后端排好），团里每台带餐车一行：车号 · Guests · Final · Staff n（口味）· Receipt ·
 * Matched / Differences / Not confirmed · 状态 · Details（原地展开）。没有报告行的车（只有今天的）状态写灰字 Not confirmed。
 * 数据只从 GET lunch-range 来（后端从 Bus Manifest 实时算）；Unresolved 数照后端 counts（Q3 C：今天没记录的车不算）。
 * G477 v1.4（后端 9d594e93）：每台车两块——Staff count（staff_block）/ Guide count（guide_block）各写各的；
 * 明天的车（staff 可以提前确认，Q1「照建议」）lunch-range 不给，另取 GET lunch-day?date=明天，排在最上面，同样的筛选规则（见 tomorrowGroups）。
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

/**
 * 明天的车（GET lunch-day?date=明天）照 lunch-range 同样的规则筛（后端 _bus_matches / b0307fb7）：
 * 带状态筛选时只出有报告行、状态对得上的；团 / Follow-up / 搜索（团名、车号、导游、司机）同样筛。一个团一组，按团名排。
 */
function tomorrowGroups(day: LunchDay | null, f: LunchFilters, tour: string): LunchRangeGroup[] {
  if (!day) return [];
  const st = STATUS_QUERY[f.status]?.split(",") ?? null;
  const q = f.q.trim().toLowerCase();
  const map = new Map<number, LunchRangeGroup>();
  for (const b of day.buses) {
    if (tour && String(b.manifest_id) !== tour) continue;
    if (st && !(b.report_id && b.status && st.includes(b.status))) continue;
    if (f.followUp === "none" ? !!b.follow_up : f.followUp && String(b.follow_up?.id) !== f.followUp) continue;
    if (q && ![b.tour, b.bus_number, b.guide_name, b.driver_name].join(" ").toLowerCase().includes(q)) continue;
    const g = map.get(b.manifest_id) ?? { date: day.date, manifest_id: b.manifest_id, tour: b.tour, buses: [] };
    g.buses.push(b);
    map.set(b.manifest_id, g);
  }
  return [...map.values()].sort((a, b) => a.tour.localeCompare(b.tour));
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

/**
 * 「Staff 2 (V, B)」：括号里只写点了的口味；没点口味的只算人数（Annie 12-26「不需要登记picked」）⇒ 2 人 1 份 Veggie = 「Staff 2 (V)」，
 * 都没点 = 「Staff 2」；没人 ⇒ Staff —。
 */
function StaffSummary({ bus, short = false }: { bus: LunchRangeBus; short?: boolean }) {
  const t = bus.staff_totals;
  if (!t || !t.count)
    return (
      <span data-bus-staff className="whitespace-nowrap text-[#5eead4]">
        Staff —
      </span>
    );
  const letters = short ? [] : staffLetters(t);
  return (
    <span data-bus-staff className="whitespace-nowrap text-[#5eead4]">
      Staff {t.count}
      {letters.length ? ` (${letters.join(", ")})` : ""}
    </span>
  );
}

function CheckLabel({ bus, date }: { bus: LunchRangeBus; date: string }) {
  if (bus.differences)
    return (
      <span data-bus-check="differences" className="font-bold text-[#f87171]">
        Differences
      </span>
    );
  // G477 v1.4：只看导游那一块（staff Confirm 不算，How to use 原文）；团那天过了才写。
  if (!guideBlockOf(bus))
    return date < laToday() ? (
      <span data-bus-check="not-confirmed" className="font-bold text-[#fbbf24]">
        Guide did not confirm
      </span>
    ) : null;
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
  return (
    <span data-bus-guests className="whitespace-nowrap tabular-nums">
      Guests {g ?? "—"}
    </span>
  );
}

/** G477 v1.4：两块各一个数「Staff count 14 · Guide count 13」；没确认的写灰字 —。不同不标红（Q3）。 */
function CountsText({ bus, short = false }: { bus: LunchRangeBus; short?: boolean }) {
  const sb = staffBlockOf(bus)?.totals;
  const gb = guideBlockOf(bus)?.totals;
  const num = (t: typeof sb) =>
    t ? <span className="tabular-nums">{mealTotal(t)}</span> : <span className="text-white/40">—</span>;
  return (
    <span data-bus-counts className="whitespace-nowrap">
      <span data-bus-count="staff">{short ? "S" : "Staff count"} {num(sb)}</span>
      {" · "}
      <span data-bus-count="guide">{short ? "G" : "Guide count"} {num(gb)}</span>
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

/**
 * G512：每台车下面写导游几点确认了什么、office 改过没有（Annie 12-31「导游confirm的内容和时间都需要在系统的界面标出来的」）。
 * 没确认：只有今天的车写黄字（状态已经写着 Not confirmed 的不重复）；明天的、以前的照旧。
 */
function ConfirmLine({ bus, date }: { bus: LunchRangeBus; date: string }) {
  if (bus.crew_confirm === undefined) return null;
  if (!bus.crew_confirm?.final && (date !== laToday() || !bus.status)) return null;
  return (
    <div data-bus-confirm className="basis-full text-[12.5px]">
      <LunchConfirmText crew={bus.crew_confirm} tourDate={date} />
    </div>
  );
}

function BusLine({
  bus,
  date,
  open,
  onToggle,
}: {
  bus: LunchRangeBus;
  date: string;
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
      <CountsText bus={bus} />
      <StaffSummary bus={bus} />
      {/* preview 第 2 节：导游没确认的先写 Guide did not confirm 再写 No receipt；其余 Receipt 在前、Matched / Differences 在后。 */}
      {!guideBlockOf(bus) && !bus.differences ? (
        <>
          <CheckLabel bus={bus} date={date} />
          <ReceiptText bus={bus} />
        </>
      ) : (
        <>
          <ReceiptText bus={bus} />
          <CheckLabel bus={bus} date={date} />
        </>
      )}
      <StatusText bus={bus} />
      <span className="ml-auto">
        <DetailsToggle open={open} onToggle={onToggle} />
      </span>
      <ConfirmLine bus={bus} date={date} />
    </div>
  );
}

/** 手机：每车两行（preview 第 5 节）。 */
function BusLinePhone({
  bus,
  date,
  open,
  onToggle,
}: {
  bus: LunchRangeBus;
  date: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div data-lunch-bus={`${bus.manifest_id}|${bus.bus_key}`} className="mt-1 text-[12.5px]">
      <div className="flex items-baseline justify-between gap-2">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <b>{busLabel(bus)}</b>
          <GuestsText bus={bus} />
          <CountsText bus={bus} short />
          <StaffSummary bus={bus} short />
        </span>
        <CheckLabel bus={bus} date={date} />
      </div>
      <div className="flex items-baseline justify-between gap-2 text-[11.5px] text-white/40">
        <span className="min-w-0">
          <ReceiptText bus={bus} /> · <StatusText bus={bus} />
        </span>
        <DetailsToggle open={open} onToggle={onToggle} />
      </div>
      <ConfirmLine bus={bus} date={date} />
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
  // G477 v1.4：明天的车另取（lunch-range 只到今天）；日期范围包含明天才取。
  const today = laToday();
  const tomorrow = addDaysYmd(today, 1);
  const wantTomorrow =
    (!filters.from || filters.from <= tomorrow) && (!filters.to || filters.to >= tomorrow);
  const [tomorrowDay, setTomorrowDay] = useState<LunchDay | null>(null);
  const [tomorrowError, setTomorrowError] = useState("");
  useEffect(() => {
    if (!wantTomorrow) {
      setTomorrowDay(null);
      setTomorrowError("");
      return;
    }
    const controller = new AbortController();
    fetchLunchDay(tomorrow, controller.signal)
      .then((d) => {
        if (controller.signal.aborted) return;
        setTomorrowDay(d);
        setTomorrowError("");
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else {
          setTomorrowDay(null);
          setTomorrowError(describeError(error));
        }
      });
    return () => controller.abort();
  }, [wantTomorrow, tomorrow, reloadKey, onUnauthorized]);
  const ahead = tomorrowGroups(wantTomorrow ? tomorrowDay : null, filters, tour);
  const aheadKey = JSON.stringify(ahead);
  // Tour 下拉：后端 counts + 已取到的团（含明天的）。
  useEffect(() => {
    if (state.kind !== "ready") return;
    onCountsRef.current(state.data.counts, [
      ...(JSON.parse(aheadKey) as LunchRangeGroup[]),
      ...state.data.groups,
    ]);
  }, [state, aheadKey]);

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
      setState({
        kind: "ready",
        data: { ...state.data, groups, total: next.total, counts: next.counts },
      });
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
  const groups = [...ahead, ...data.groups];
  // G512 报数表：明天的放在明天那几台车下面，今天的放在今天下面；只筛一天时也出那一天的。
  // 一家餐馆一张、整家都算，不跟状态 / 团 / 搜索的筛选走（少一台车的数不能发给餐馆）。
  const oneDay = filters.from && filters.from === filters.to ? filters.from : "";
  const inRange = (d: string) =>
    (!filters.from || filters.from <= d) && (!filters.to || filters.to >= d);
  const countDates = (oneDay ? [oneDay] : [tomorrow, today].filter(inRange)).filter(
    (d) => d >= LUNCH_START_DATE,
  );
  const counts = (d: string) => (
    <RestaurantCounts
      key={d}
      date={d}
      reloadKey={reloadKey}
      onChanged={onChanged}
      onUnauthorized={onUnauthorized}
    />
  );
  /** 第 i 组前面要放哪几天的报数表：日期比这一组新的、上一组还没放过的。 */
  const countsBefore = (i: number) =>
    countDates.filter(
      (d) => d > groups[i].date && (i === 0 || d <= groups[i - 1].date),
    );
  const countsLast = groups.length
    ? countDates.filter((d) => d <= groups[groups.length - 1].date)
    : countDates;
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
      canConfirm={g.date === tomorrow ? !!tomorrowDay?.can_confirm : data.can_confirm}
      canUpload={g.date > today ? false : data.can_upload}
      reloadKey={reloadKey}
      onChanged={onChanged}
      onUnauthorized={onUnauthorized}
      renderReport={renderReport}
    />
  );

  const countRow = (d: string) => (
    <tr key={d} data-lunch-count-row={d}>
      <td colSpan={4} className="p-0 [&>div]:border-t [&>div]:border-white/[.22] [&>div]:px-3 [&>div]:py-3.5 [&>p]:px-3 [&>p]:py-2">
        {counts(d)}
      </td>
    </tr>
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
      {tomorrowError ? (
        <p role="alert" className="m-0 text-[12px] text-[#f87171]">
          Failed to load tomorrow&rsquo;s buses: {tomorrowError}
        </p>
      ) : null}
      {!groups.length ? (
        <>
          <div className="rounded-[18px] border border-white/10 bg-white/[.032] p-[22px] text-sm text-white/60">
            No lunch matches these filters.
          </div>
          {countsLast.map(counts)}
        </>
      ) : phone ? (
        <div data-lunch-summary="phone" className="flex flex-col">
          {groups.map((g, i) => {
            const n = g.buses.filter(isUnresolvedBus).length;
            return (
              <Fragment key={`${g.date}|${g.manifest_id}`}>
              {countsBefore(i).map((d) => (
                <div key={d} className="mt-3 min-w-0">
                  {counts(d)}
                </div>
              ))}
              <div
                data-lunch-group={`${g.date}|${g.manifest_id}`}
                className={cn(
                  "mt-2 rounded-xl border border-white/[.14] bg-white/[.03] px-2.5 py-2",
                  n && "border-l-[3px] border-l-[#fbbf24]",
                )}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <b className={DATE_COLOR}>
                    {g.date === tomorrow ? "Tomorrow, " : ""}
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
                      date={g.date}
                      open={openKeys.has(busId(g, b))}
                      onToggle={() => toggle(busId(g, b))}
                    />
                    {openKeys.has(busId(g, b)) ? (
                      <div className="mt-1 mb-1.5">{detail(g, b)}</div>
                    ) : null}
                  </Fragment>
                ))}
              </div>
              </Fragment>
            );
          })}
          {countsLast.map((d) => (
            <div key={d} className="mt-3 min-w-0">
              {counts(d)}
            </div>
          ))}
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
                    {countsBefore(i).map(countRow)}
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
                              {g.date === tomorrow ? "Tomorrow" : WEEKDAY_FMT.format(ymdDate(g.date))}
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
                            date={g.date}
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
              {countsLast.map(countRow)}
            </tbody>
          </table>
        </div>
      )}
      {data.groups.length < data.total ? (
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
        Guests = the guests&rsquo; lunch count on the Bus Manifest now (No show
        not counted). Staff count = what staff confirmed before the tour; Guide
        count = what the guide confirmed on the bus (— = not confirmed). The two
        can differ. Staff = staff meals, no charge (T Turkey · V Veggie · B
        Roast Beef). Red = the receipt is different from the guide&rsquo;s guest
        lunches plus the staff meals. Tomorrow&rsquo;s buses are at the top so
        the staff count can be confirmed ahead.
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
      <CountBlocks
        busManifest={bus.bus_manifest}
        staffBlock={staffBlockOf(bus)}
        guideBlock={guideBlockOf(bus)}
        guideDidNotConfirm={group.date < laToday()}
        noShowChanged={bus.no_show_changed}
        canConfirm={canConfirm && !bus.crew_confirm?.office}
        officeUsed={!!bus.crew_confirm?.office}
        {...guideExtras({
          bus: ref,
          crew: bus.crew_confirm ?? null,
          edit: bus.office_edit ?? null,
          busManifest: bus.bus_manifest,
          onSaved: onChanged,
          onUnauthorized,
        })}
        staffMeals={
          <StaffMeals
            bus={ref}
            staffDefault={bus.staff_default}
            staffFinal={bus.staff_final}
            confirmed={!!staffBlockOf(bus)}
            canConfirm={canConfirm && !bus.crew_confirm?.office}
            crewChanged={bus.crew_changed}
            onConfirmed={onChanged}
            onUnauthorized={onUnauthorized}
          />
        }
      />
      <div className={cn(LUNCH_LAB, "mt-2")}>Receipt check (charged)</div>
      <ReceiptCheckTable
        crew={bus.crew_confirm ?? null}
        busManifest={bus.bus_manifest}
        guide={guideBlockOf(bus)}
        staffTotals={bus.staff_totals}
        expected={bus.expected ?? null}
        unpicked={bus.unpicked ?? null}
        receipt={bus.receipt}
        receiptSub=""
        mismatch={null}
        totalDelta={null}
        unread={0}
      />
      {group.date > laToday() ? (
        <p data-receipts-later className="m-0 mt-1 text-[12px] text-white/60">
          Receipts can be added on the tour day.
        </p>
      ) : null}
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
