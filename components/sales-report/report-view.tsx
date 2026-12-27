"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { HowToUse } from "@/components/ui/how-to-use";
import { PhoneMore, usePhoneInfo } from "@/components/ui/phone";
import { SelectMenu } from "@/components/ui/select-menu";
import { describeError, isStatus } from "@/lib/api-errors";
import { downloadCsv } from "@/lib/csv";
import { laToday } from "@/lib/la-date";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import {
  type CustomBucket,
  fetchSalesTree,
  type PeriodSpec,
  type SalesMetric,
  type SalesTreeResponse,
} from "@/lib/sales-report-api";
import {
  ALL_METRICS,
  buildReportCsv,
  mergeTrees,
  parentPaths,
  type SalesView,
  totalOf,
} from "@/lib/sales-report-tree";
import { cn } from "@/lib/utils";

import { AddOnsBlock } from "./add-ons-block";
import { type Layout, METRIC_LABEL, ReportTable } from "./report-table";

type MetricChoice = SalesMetric | "all";
type Mode = PeriodSpec["mode"];
type AnyTree = SalesTreeResponse;

type Load =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      /** 这份回复是哪个视角的（刚切视角、新请求还没回来时不拿旧视角的表来画）。 */
      view: SalesView;
      responses: Partial<Record<SalesMetric, AnyTree>>;
      /** 失败的指标 → 后端原话（一个失败，其余照常显示）。 */
      errors: Partial<Record<SalesMetric, string>>;
    };

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const FIRST_YEAR = 2024;

const VIEW_OPTIONS: readonly { value: SalesView; label: string }[] = [
  { value: "product", label: "By product" },
  { value: "agent", label: "By agent" },
];
const METRIC_OPTIONS: readonly { value: MetricChoice; label: string }[] = [
  { value: "orders", label: "Orders" },
  { value: "pax", label: "Pax" },
  { value: "amount", label: "$ Amount" },
  { value: "all", label: "All three" },
];
const LAYOUT_OPTIONS: readonly { value: Layout; label: string }[] = [
  { value: "rows", label: "3 rows per line" },
  { value: "cols", label: "3 columns per period" },
  { value: "totals", label: "Totals only" },
];
const MODE_OPTIONS: readonly { value: Mode; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter" },
  { value: "half", label: "Half-year" },
  { value: "year", label: "Year" },
  { value: "custom", label: "Custom" },
];
const BUCKET_OPTIONS: readonly { value: CustomBucket; label: string }[] = [
  { value: "none", label: "One Total column" },
  { value: "day", label: "By day" },
  { value: "week", label: "By week (W1–W5 of each month)" },
  { value: "month", label: "By month" },
  { value: "quarter", label: "By quarter" },
  { value: "half", label: "By half-year" },
  { value: "year", label: "By year" },
];

const SELECT =
  "h-8 cursor-pointer rounded-[7px] border-[0.5px] border-black/15 bg-paper px-2.5 text-[13px] text-[#1a1a1a] focus:outline-none night:border-white/10 night:bg-white/[.04] night:text-white/90";
const SEG =
  "flex flex-wrap overflow-hidden rounded-[7px] border-[0.5px] border-black/15 night:border-white/10";
const LABEL =
  "mb-1 text-[10px] font-bold tracking-[0.07em] text-[#9b8f88] uppercase";
const SMALL_BTN =
  "cursor-pointer rounded-md border-[0.5px] border-black/20 bg-paper px-3 py-1 text-[12px] text-[#1a1a1a] hover:bg-[#f5f5f3] disabled:cursor-not-allowed disabled:opacity-60 night:border-white/10 night:bg-white/[.04] night:text-white/75";
const CHIP = "rounded-lg border border-[#d6d0c6] bg-[#faf8f5] px-2 py-0.5";

function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className={SEG}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-8 cursor-pointer px-3.5 text-[13px] transition-colors duration-100",
            value === o.value
              ? "bg-[#1a1a1a] text-white"
              : "bg-paper text-[#1a1a1a] night:bg-white/[.04] night:text-white/75",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 手机（< 640px）：默认只看 $ Amount（Annie 2026-11-29 S7 A）。 */
function isPhone(): boolean {
  try {
    return window.matchMedia("(max-width: 639px)").matches;
  } catch {
    return false;
  }
}

export function ReportView() {
  const [today] = useState(() => laToday());
  const [ty, tm] = useMemo(() => today.split("-").map(Number), [today]);
  const [view, setView] = useState<SalesView>("product");
  const [metric, setMetric] = useState<MetricChoice>("all");
  const [layout, setLayout] = useState<Layout>("rows");
  const [mode, setMode] = useState<Mode>("week");
  const [year, setYear] = useState(ty);
  const [month, setMonth] = useState(tm);
  const [years, setYears] = useState(3);
  const firstOfMonth = `${ty}-${String(tm).padStart(2, "0")}-01`;
  const [start, setStart] = useState(firstOfMonth);
  const [end, setEnd] = useState(today);
  const [bucket, setBucket] = useState<CustomBucket>("none");
  const [applied, setApplied] = useState({
    start: firstOfMonth,
    end: today,
    bucket: "none" as CustomBucket,
  });
  const [formError, setFormError] = useState("");
  // 展开状态按视角各存一份。By product 默认三部分打开、线 / 供应商收起（S2 A）；By agent 默认全收起（S3 A）。
  const [openByView, setOpenByView] = useState<
    Record<SalesView, ReadonlySet<string>>
  >({
    product: new Set(["bus", "tickets", "admin_fee", "other"]),
    agent: new Set(),
  });
  const [reloadKey, setReloadKey] = useState(0);
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const redirectingRef = useRef(false);
  const info = usePhoneInfo("About these numbers", { onPaper: true });

  useEffect(() => {
    if (isPhone()) setMetric("amount");
  }, []);

  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  const spec: PeriodSpec = useMemo(() => {
    switch (mode) {
      case "day":
      case "week":
        return { mode, year, month };
      case "month":
      case "quarter":
      case "half":
        return { mode, year };
      case "year":
        return { mode, year, years };
      case "custom":
        return { mode, ...applied };
    }
  }, [mode, year, month, years, applied]);
  const metrics: readonly SalesMetric[] =
    metric === "all" ? ALL_METRICS : [metric];
  const key = `${view}|${JSON.stringify(spec)}`;

  // 三个指标每次都取（切 Count 不重取）：要三项都看过，才知道一行是不是三项全 0。
  useEffect(() => {
    const controller = new AbortController();
    setLoad({ kind: "loading" });
    const fetchOne = (m: SalesMetric): Promise<AnyTree> =>
      fetchSalesTree(view, spec, m, controller.signal);
    Promise.allSettled(ALL_METRICS.map(fetchOne)).then((settled) => {
      if (controller.signal.aborted) return;
      const responses: Partial<Record<SalesMetric, AnyTree>> = {};
      const errors: Partial<Record<SalesMetric, string>> = {};
      let unauthorized = false;
      settled.forEach((r, i) => {
        if (r.status === "fulfilled") responses[ALL_METRICS[i]] = r.value;
        else if (isStatus(r.reason, 401)) unauthorized = true;
        else errors[ALL_METRICS[i]] = describeError(r.reason);
      });
      if (unauthorized) {
        redirectToLogin();
        return;
      }
      if (!Object.keys(responses).length) {
        setLoad({
          kind: "error",
          message: Object.values(errors)[0] ?? "Could not load.",
        });
        return;
      }
      setLoad({ kind: "ready", view, responses, errors });
    });
    return () => controller.abort();
    // key 按值比较视角 + 周期；reloadKey 是 Retry。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reloadKey]);

  const tree = useMemo(
    () =>
      load.kind === "ready" && load.view === view
        ? mergeTrees(load.responses)
        : null,
    [load, view],
  );
  const failed = useMemo(
    () =>
      new Set<SalesMetric>(
        load.kind === "ready"
          ? (Object.keys(load.errors) as SalesMetric[])
          : [],
      ),
    [load],
  );
  const shownFailed = metrics.filter((m) => failed.has(m));

  function show() {
    if (!start || !end) {
      setFormError("Pick both a start date and an end date.");
      return;
    }
    if (start > end) {
      setFormError("The start date is after the end date.");
      return;
    }
    setFormError("");
    setApplied({ start, end, bucket });
  }

  const open = openByView[view];
  const setOpen = (next: ReadonlySet<string>) =>
    setOpenByView((s) => ({ ...s, [view]: next }));
  // 函数式更新：同一刻连点两行也不会互相盖掉。
  const toggle = (k: string) =>
    setOpenByView((s) => {
      const next = new Set(s[view]);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return { ...s, [view]: next };
    });

  const anyRows = tree?.nodes.length ?? 0;
  const allZero =
    !!tree && Object.values(tree.grand).every((n) => !n || totalOf(n) === 0);

  const responses = load.kind === "ready" ? load.responses : {};
  const range = Object.values(responses)[0]?.range;

  function exportCsv() {
    if (!tree) return;
    const csv = buildReportCsv(view, tree, metrics, failed);
    const name = `sales-report_${view === "product" ? "by-product" : "by-agent"}_${range ? `${range.start}_${range.end}` : today}_${metric === "all" ? "all-three" : metric}.csv`;
    downloadCsv(name, csv.headers, csv.rows);
  }

  const yearOptions: number[] = [];
  for (let y = ty + 1; y >= FIRST_YEAR; y--) yearOptions.push(y);

  const tools = (
    <>
      <button
        type="button"
        className={SMALL_BTN}
        disabled={!anyRows}
        onClick={() => setOpen(new Set())}
      >
        Collapse all
      </button>
      <button
        type="button"
        className={SMALL_BTN}
        disabled={!anyRows}
        onClick={() => tree && setOpen(new Set(parentPaths(tree.nodes)))}
      >
        Expand all
      </button>
      <button
        type="button"
        className={SMALL_BTN}
        disabled={!anyRows}
        onClick={exportCsv}
      >
        ⬇ Export CSV{metric === "all" ? " (one table)" : ""}
      </button>
    </>
  );

  return (
    <>
      <section
        aria-label="Sales report"
        className="mb-4 rounded-[10px] border-[0.5px] border-black/10 bg-paper px-5 py-[18px] max-sm:px-3 max-sm:py-3 night:border-white/10 night:bg-white/[.04]"
      >
        <div className={LABEL}>View</div>
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          <Seg
            label="View"
            value={view}
            options={VIEW_OPTIONS}
            onChange={setView}
          />
          {info.button}
        </div>

        <div className={LABEL}>Count</div>
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          <Seg
            label="Count"
            value={metric}
            options={METRIC_OPTIONS}
            onChange={setMetric}
          />
          {metric === "all" ? (
            <Seg
              label="Table layout"
              value={layout}
              options={LAYOUT_OPTIONS}
              onChange={setLayout}
            />
          ) : null}
        </div>

        <div className={LABEL}>Period</div>
        <div className="mb-3 flex flex-wrap items-end gap-x-3 gap-y-2">
          <Seg
            label="Period type"
            value={mode}
            options={MODE_OPTIONS}
            onChange={(m) => {
              setMode(m);
              setFormError("");
            }}
          />
          {mode !== "custom" ? (
            <label className="flex flex-col gap-0.5 text-[11px] text-[#6b5e57]">
              {mode === "year" ? "Last year" : "Year"}
              <SelectMenu
                aria-label="Year"
                value={String(year)}
                options={yearOptions.map((y) => ({
                  value: String(y),
                  label: String(y),
                }))}
                onChange={(next) => setYear(Number(next))}
                className={SELECT}
              />
            </label>
          ) : null}
          {mode === "day" || mode === "week" ? (
            <label className="flex flex-col gap-0.5 text-[11px] text-[#6b5e57]">
              Month
              <SelectMenu
                aria-label="Month"
                value={String(month)}
                options={MONTHS.map((m, i) => ({
                  value: String(i + 1),
                  label: m,
                }))}
                onChange={(next) => setMonth(Number(next))}
                className={SELECT}
              />
            </label>
          ) : null}
          {mode === "year" ? (
            <label className="flex flex-col gap-0.5 text-[11px] text-[#6b5e57]">
              Years shown
              <SelectMenu
                aria-label="Years shown"
                value={String(years)}
                options={[1, 3, 5, 10].map((n) => ({
                  value: String(n),
                  label: String(n),
                }))}
                onChange={(next) => setYears(Number(next))}
                className={SELECT}
              />
            </label>
          ) : null}
          {mode === "custom" ? (
            <>
              <label className="flex flex-col gap-0.5 text-[11px] text-[#6b5e57]">
                Start date
                <input
                  type="date"
                  aria-label="Start date"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                  className={SELECT}
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[11px] text-[#6b5e57]">
                End date
                <input
                  type="date"
                  aria-label="End date"
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                  className={SELECT}
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[11px] text-[#6b5e57]">
                Columns
                <SelectMenu
                  aria-label="Columns"
                  value={bucket}
                  options={BUCKET_OPTIONS.map((o) => ({ ...o }))}
                  onChange={(next) => setBucket(next as CustomBucket)}
                  className={SELECT}
                />
              </label>
              <button
                type="button"
                onClick={show}
                className="h-8 cursor-pointer rounded-[7px] bg-[#3b82f6] px-4 text-[13px] font-medium text-white hover:brightness-95"
              >
                Show
              </button>
            </>
          ) : null}
        </div>
        {formError ? (
          <p
            role="alert"
            className="mb-2 text-[12px] text-[#A32D2D] night:text-red-300"
          >
            {formError}
          </p>
        ) : null}
        {mode === "week" ? (
          <p className={cn("mb-2 text-[11px] text-[#6b5e57]", info.hide)}>
            W1 = 1–7, W2 = 8–14, W3 = 15–21, W4 = 22–28, W5 = 29 to month end.
          </p>
        ) : null}

        {load.kind === "loading" ||
        (load.kind === "ready" && load.view !== view) ? (
          <p className="py-5 text-[13px] text-[#1a1a1a] night:text-white/35">
            Loading...
          </p>
        ) : load.kind === "error" ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 py-4 text-[13px] text-[#A32D2D] night:text-red-300"
          >
            <span>Failed to load: {load.message}</span>
            <button
              type="button"
              className={SMALL_BTN}
              onClick={() => setReloadKey((k) => k + 1)}
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            <div
              className={cn(
                "mb-2.5 flex flex-wrap gap-x-3.5 gap-y-1.5 text-[12px] text-[#4a4540]",
                info.hide,
              )}
              data-basis
            >
              {responses.orders ? (
                <span className={CHIP}>
                  <b>Orders / Pax:</b> {responses.orders.basis}
                </span>
              ) : null}
              {responses.amount ? (
                <span className={CHIP}>
                  <b>$ Amount:</b> {responses.amount.basis} (
                  {responses.amount.currency})
                </span>
              ) : null}
              {range ? (
                <span className={CHIP}>
                  <b>Range:</b> {range.start} → {range.end}
                </span>
              ) : null}
            </div>

            {shownFailed.length ? (
              <div
                role="alert"
                className="mb-2.5 flex flex-wrap items-center gap-2 text-[12px] text-[#A32D2D] night:text-red-300"
              >
                <span>
                  {shownFailed.map((m) => METRIC_LABEL[m]).join(", ")} could not
                  load:{" "}
                  {
                    (load as Extract<Load, { kind: "ready" }>).errors[
                      shownFailed[0]
                    ]
                  }
                  .{metrics.length > 1 ? " The other counts are shown." : ""}
                </span>
                <button
                  type="button"
                  className={SMALL_BTN}
                  onClick={() => setReloadKey((k) => k + 1)}
                >
                  Retry
                </button>
              </div>
            ) : null}

            {allZero ? (
              <p className="mb-2.5 rounded-lg bg-[#fff4dc] px-3 py-2 text-[12px] text-[#7a4b00]">
                Nothing booked in this range.
              </p>
            ) : null}

            <div className="mb-2 flex flex-wrap items-center gap-2">
              <PhoneMore label="Table actions" className="ml-auto">
                {tools}
              </PhoneMore>
              <span className="ml-auto text-[11px] text-[#6b5e57] max-sm:hidden">
                {view === "product"
                  ? "Click ▸ to open a part, a line or supplier, then a section to see its agents."
                  : "Click ▸ on an agent to see what it sold."}
              </span>
            </div>

            {tree && anyRows ? (
              <ReportTable
                view={view}
                tree={tree}
                metrics={metrics}
                failed={failed}
                layout={layout}
                open={open}
                onToggle={toggle}
              />
            ) : (
              <p className="py-4 text-center text-[13px] text-[#1a1a1a] night:text-white/35">
                No data
              </p>
            )}
          </>
        )}
      </section>
      {/* Guide & Driver Commission 的 Add-ons（Annie 2026-12-24 3A，12-26 西峡 / 南峡分开）：主表不动，加在最下面。 */}
      <AddOnsBlock
        spec={spec}
        reloadKey={reloadKey}
        onUnauthorized={redirectToLogin}
      />
      <HowToUse
        title="How to use — Sales Report"
        items={[
          "Pick a view. By product: Bus Tour by line (the same lines as 7 Days Forecast), then each section and the shuttle rows, then the agents. Tickets by supplier, then agents. CHD, then agents. By agent: each agent, then what it sold, split the same way.",
          // G401（后端 454c864e，12-01）：三项都只算 confirmed，同 Main Manifest。
          "Count: pick Orders, Pax, $ Amount, or All three. All three count confirmed bookings only, the same as Main Manifest. Pending, on hold and cancelled bookings are not counted.",
          "All three: choose 3 rows per line, 3 columns per period, or Totals only. On a phone the page opens on $ Amount; switch to All three any time.",
          "Period: Day (one column per day of the month), Week (W1–W5), Month, Quarter, Half-year (H1 and H2), Year (the last 1–10 years), or Custom. For Custom, pick a Start date and End date, choose Columns (One Total column, By day, By week, By month, By quarter, By half-year or By year), then click Show. At most 120 columns.",
          "Numbers follow the Main Manifest split: shuttles count under their Bus Tour line, and Roundtrip shuttles have their own row. CHD is the admin fee part (Main Manifest's Admin fee tab); fees with no tour date count on the order date.",
          "Not on Main Manifest: bookings for products that Main Manifest does not show (for example a group with a custom category). They still count in the totals. This part only appears when it has bookings.",
          "Orders are counted once per row, so the rows under a line do not add up to the line (an order with two items counts once). Do not add them up by hand. Pax and $ do add up.",
          "A row is hidden only when its Orders, Pax and $ are all 0. Agents are sorted by $, highest first. A Rezdy booking with no agent shows as Direct; a TripGuru booking with no agent shows as Not recorded (TripGuru).",
          "An agent that sells through both Rezdy and TripGuru (for example Wannar) shows as one row under its Rezdy name.",
          "Click ⬇ Export CSV to download every row of the current view as one file (opens in Excel). Collapsed rows are included.",
          "Add-ons sold by guides (Helicopter, Air tour and so on, logged on the guide page) shows orders, pax and commission for each item, in the same columns as the period above. Each tour has its own total. It is counted by service date. There is no sale price. ⬇ Add-ons CSV downloads this part.",
        ]}
      />
    </>
  );
}
