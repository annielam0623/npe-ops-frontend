"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { HowToUse } from "@/components/ui/how-to-use";
import { SelectMenu } from "@/components/ui/select-menu";
import { ErrorBanner } from "@/components/ui/panel";
import { describeError, isStatus } from "@/lib/api-errors";
import { isYmd, laToday, shiftYmd } from "@/lib/la-date";
import { downloadOrdersExport, fetchOrders } from "@/lib/orders-api";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { usePermissions } from "@/lib/staff-permissions";
import { cn } from "@/lib/utils";
import { matchedOtherPhone } from "@/lib/other-phone";
import type {
  OrderListPage,
  OrderListQuery,
  OrderRow,
  OrderSource,
} from "@/types";

import { MirrorLinks } from "./mirror-links";

type Range = "upcoming" | "today" | "next7" | "month" | "all" | "custom";

const RANGES: readonly { value: Range; label: string }[] = [
  { value: "upcoming", label: "Upcoming" },
  { value: "today", label: "Today" },
  { value: "next7", label: "Next 7 days" },
  { value: "month", label: "This month" },
  { value: "all", label: "All dates" },
  { value: "custom", label: "Custom" },
];

/** 团期范围（洛杉矶日期）。 */
function rangeDates(range: Exclude<Range, "custom">): {
  from: string;
  to: string;
} {
  const today = laToday();
  switch (range) {
    case "upcoming":
      return { from: today, to: "" };
    case "today":
      return { from: today, to: today };
    case "next7":
      return { from: today, to: shiftYmd(today, 6) };
    case "month": {
      const [y, m] = today.split("-").map(Number);
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return {
        from: `${today.slice(0, 8)}01`,
        to: `${today.slice(0, 8)}${String(last).padStart(2, "0")}`,
      };
    }
    default:
      return { from: "", to: "" };
  }
}

// 样子照旧后台 admin/orders.html / base.html（Annie 2026-10-07：和旧版一模一样）。
/** base.html 的 .btn（旧页这里写了 height:32px）。 */
const LEGACY_BTN_CLASS =
  "inline-flex h-8 items-center justify-center gap-2 rounded-[10px] border border-white/10 bg-white/[.04] px-3.5 text-[13px] font-[650] whitespace-nowrap text-white transition hover:bg-white/[.08]";
/** 旧页 .dr-date-wrap input[type=date]。 */
const DR_DATE_CLASS =
  "h-7 cursor-pointer rounded-md border-[0.5px] border-black/15 night:border-white/10 bg-paper night:bg-white/[.04] px-2 text-[12px] text-[#1a1a1a] night:text-white/90 focus:border-[#1a1a1a] night:focus:border-white/40 focus:outline-none";
/** 旧页 .dr-trigger：Tour date / Source 两个筛选下拉合起来的样子（SelectMenu 的按钮）。 */
const FILTER_BTN_CLASS =
  "h-8 rounded-[7px] border-[0.5px] border-black/[.18] bg-paper px-3 whitespace-nowrap text-[#1a1a1a] select-none hover:border-black/35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3b82f6] night:border-white/10 night:bg-white/[.04] night:text-white/90";
/** 旧页 .ord-pagination button。 */
const PAGE_BTN_CLASS =
  "h-7 cursor-pointer rounded-md border-[0.5px] border-black/15 night:border-white/10 bg-paper night:bg-white/[.04] px-2.5 text-[12px] text-[#1a1a1a] night:text-white/90 disabled:cursor-default disabled:opacity-40";

const TYPE_TAG: Record<string, { label: string; className: string }> = {
  bus_tour: {
    label: "Bus Tour",
    className:
      "bg-[#EAF3DE] night:bg-emerald-400/10 text-[#3B6D11] night:text-emerald-300",
  },
  ticket: {
    label: "Tickets",
    className:
      "bg-[#E6F1FB] night:bg-sky-400/[.08] text-[#185FA5] night:text-sky-300",
  },
};

const STATUS_TAG: Record<string, { label: string; className: string }> = {
  confirmed: {
    label: "Confirmed",
    className:
      "bg-[#EAF3DE] night:bg-emerald-400/10 text-[#2F7851] night:text-emerald-300",
  },
  pending: {
    label: "Pending",
    className:
      "bg-[#FEF9EC] night:bg-amber-400/10 text-[#BA7517] night:text-amber-200",
  },
  on_hold: {
    label: "On Hold",
    className:
      "bg-[#FFF0E6] night:bg-amber-400/10 text-[#C4511A] night:text-amber-200",
  },
  onhold: {
    label: "On Hold",
    className:
      "bg-[#FFF0E6] night:bg-amber-400/10 text-[#C4511A] night:text-amber-200",
  },
  cancelled: {
    label: "Cancelled",
    className:
      "bg-[#FEEEEE] night:bg-red-500/10 text-[#A32D2D] night:text-red-300",
  },
};

/** Source 列（G280，Annie 2026-11-10「同一个 Order List，加一列 Source，哪家来的显示哪家」）：Rezdy / TripGuru。 */
const SOURCE_TAG: Record<string, { label: string; className: string }> = {
  rezdy: {
    label: "Rezdy",
    className:
      "bg-[#f1efe8] night:bg-white/[.04] text-[#1a1a1a] night:text-white/65",
  },
  excel: {
    label: "Excel",
    className:
      "bg-[#EEEDFE] night:bg-violet-400/15 text-[#534AB7] night:text-violet-300",
  },
  // 颜色用本页已有的 Tickets 蓝标签（不加新色）。
  tripguru: {
    label: "TripGuru",
    className:
      "bg-[#E6F1FB] night:bg-sky-400/[.08] text-[#185FA5] night:text-sky-300",
  },
};

/**
 * Source 筛选（Annie 2026-11-21「全部同意推荐，动手」，preview Pg75scdcQoVKohB775PpXe 题 1 A / 题 2 A）：
 * 放 Tour date 后面、样子同它；选了马上查、回第 1 页；Clear 回到 All；不记（每次打开都是 All）。
 * Rezdy 含旧表的单（后端 orders.py _LANE_SOURCE）。列表、条数、⬇ Export 都跟着。
 */
const SOURCES: readonly { value: "" | OrderSource; label: string }[] = [
  { value: "", label: "All" },
  { value: "rezdy", label: "Rezdy" },
  { value: "tripguru", label: "TripGuru" },
];

const EXPORT_CONFIRM_OVER = 5000;

export function OrdersListView() {
  const [range, setRange] = useState<Range>("upcoming");
  const [rangeLabel, setRangeLabel] = useState("Upcoming");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [customError, setCustomError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState<OrderListQuery | null>(null);
  const [state, setState] = useState<
    | { kind: "loading"; previous: OrderListPage | null }
    | { kind: "forbidden" }
    | { kind: "error"; message: string }
    | { kind: "ready"; data: OrderListPage }
  >({ kind: "loading", previous: null });
  const [reloadKey, setReloadKey] = useState(0);
  // partner 只能看，不给 Export（Annie 2026-10-27「不能改或者选任何功能」）；也不出 Agent 列（G204）。
  const perms = usePermissions();
  const partner = perms.partnerView;
  // 没勾 See prices, agent & commission（orders.money_view）也不出 Agent 列（题 8，后端给的是「—」）。
  const showAgent = !partner && perms.canSeeMoney;
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [confirmExport, setConfirmExport] = useState(false);
  const redirectingRef = useRef(false);

  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  // 带 ?q= 进来（例如 Promotion Stats 点订单号）：直接搜这个、查全部日期（旧页面不读 ?q=）。
  useEffect(() => {
    const q =
      new URLSearchParams(window.location.search).get("q")?.trim() ?? "";
    if (q) {
      setSearch(q);
      setRange("all");
      setRangeLabel("All dates");
      setQuery({ q, dateFrom: "", dateTo: "", page: 1 });
    } else {
      const { from, to } = rangeDates("upcoming");
      setQuery({ q: "", dateFrom: from, dateTo: to, page: 1 });
    }
  }, []);

  // 搜索 400ms 防抖，回到第 1 页。
  useEffect(() => {
    if (!query || search.trim() === query.q) return;
    const timer = setTimeout(
      () => setQuery((q) => (q ? { ...q, q: search.trim(), page: 1 } : q)),
      400,
    );
    return () => clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    setState((prev) => ({
      kind: "loading",
      previous:
        prev.kind === "ready"
          ? prev.data
          : prev.kind === "loading"
            ? prev.previous
            : null,
    }));
    fetchOrders(query, controller.signal)
      .then((data) => setState({ kind: "ready", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) redirectToLogin();
        else if (isStatus(error, 403)) setState({ kind: "forbidden" });
        else setState({ kind: "error", message: describeError(error) });
      });
    return () => controller.abort();
  }, [query, reloadKey, redirectToLogin]);

  function chooseRange(next: Range) {
    setRange(next);
    setCustomError(null);
    if (next === "custom") return;
    const { from, to } = rangeDates(next);
    setRangeLabel(RANGES.find((r) => r.value === next)?.label ?? next);
    setQuery((q) => (q ? { ...q, dateFrom: from, dateTo: to, page: 1 } : q));
  }

  function chooseSource(next: "" | OrderSource) {
    setQuery((q) =>
      q ? { ...q, source: next || undefined, page: 1 } : q,
    );
  }

  function applyCustom(): boolean {
    if (!isYmd(custom.from) || !isYmd(custom.to)) {
      setCustomError("Please select both dates.");
      return false;
    }
    if (custom.from > custom.to) {
      setCustomError("The start date is after the end date.");
      return false;
    }
    setCustomError(null);
    setRangeLabel(`${custom.from} – ${custom.to}`);
    setQuery((q) =>
      q ? { ...q, dateFrom: custom.from, dateTo: custom.to, page: 1 } : q,
    );
    return true;
  }

  async function runExport() {
    if (!query) return { status: "ok" } as const;
    setExporting(true);
    setExportError(null);
    try {
      const { blob, filename } = await downloadOrdersExport(query);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
      } else {
        setExportError(
          `Export failed (${describeError(error)}). Your filters are unchanged and nothing was downloaded. Try again, or narrow the date range first.`,
        );
      }
    } finally {
      setExporting(false);
      setConfirmExport(false);
    }
    return { status: "ok" } as const;
  }

  const data =
    state.kind === "ready"
      ? state.data
      : state.kind === "loading"
        ? state.previous
        : null;
  const total = state.kind === "ready" ? state.data.total : null;
  // Mirror 列：后端给了 mirror 这个键才出（旧后端没有 ⇒ 不出这一列）。
  const showMirror = !!data?.records.some((r) => r.mirror !== undefined);

  return (
    <main className="text-stone-800 night:text-white/90">
      {state.kind === "forbidden" ? (
        <div className="p-6 text-center text-[13px] text-[#aaa] night:text-white/35">
          <p className="font-medium">Staff access required</p>
        </div>
      ) : (
        <>
          {/* 照旧页 .ord-controls */}
          <div className="mb-4 flex flex-wrap items-center gap-2.5">
            {/* 保留原生 type="search"（读屏是 searchbox）。 */}
            <input
              type="search"
              aria-label="Search"
              value={search}
              placeholder={
                // 置顶 75（定 B）：能看 agent 的人才能按 agent reference 搜，才提。
                // 后端 95 28922a46：q 也搜产品码（Rezdy / 旧单 / TripGuru，不分大小写、部分也行）。
                perms.canSeeMoney
                  ? "Search order#, name, email, phone, product, product code, agent ref..."
                  : "Search order#, name, email, phone, product, product code..."
              }
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-72 min-w-[200px] rounded-[7px] border-[0.5px] border-black/15 bg-paper px-2.5 text-[13px] text-[#1a1a1a] focus:outline-none night:border-white/10 night:bg-white/[.04] night:text-white/90 night:placeholder:text-white/35"
            />
            {/* 旧页 .dr-trigger「📅 Tour date · Upcoming ▾」。全站下拉（Annie 2026-11-21）：换成 SelectMenu，
                合起来的样子照旧；Custom 的两个日期 + Apply 放在菜单下面（preview NBeBrZJELNg1Y8vJcb5pxa ①）。 */}
            <SelectMenu
              aria-label="Tour date"
              value={range}
              options={RANGES}
              onChange={(next) => chooseRange(next)}
              stayOpenOn={(v) => v === "custom"}
              renderValue={(o) => (
                <>
                  <span aria-hidden>📅</span>{" "}
                  <span className="text-[#1a1a1a] night:text-white/55">
                    Tour date ·
                  </span>{" "}
                  {o?.label}
                </>
              )}
              footer={
                range === "custom"
                  ? (close) => (
                      <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[#94a3b8] night:text-white/45">
                        <input
                          type="date"
                          aria-label="From"
                          value={custom.from}
                          onChange={(e) =>
                            setCustom((c) => ({ ...c, from: e.target.value }))
                          }
                          className={DR_DATE_CLASS}
                        />
                        –
                        <input
                          type="date"
                          aria-label="To"
                          value={custom.to}
                          onChange={(e) =>
                            setCustom((c) => ({ ...c, to: e.target.value }))
                          }
                          className={DR_DATE_CLASS}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (applyCustom()) close();
                          }}
                          className="h-7 rounded-md bg-[#3b82f6] px-3 text-[12px] text-white hover:bg-[#2f76e8]"
                        >
                          Apply
                        </button>
                        {customError ? (
                          <span
                            role="alert"
                            className="basis-full text-[12px] text-[#f87171]"
                          >
                            {customError}
                          </span>
                        ) : null}
                      </div>
                    )
                  : undefined
              }
              className={FILTER_BTN_CLASS}
            />
            <SelectMenu
              aria-label="Source"
              value={query?.source ?? ""}
              options={SOURCES}
              onChange={(next) => chooseSource(next)}
              renderValue={(o) => (
                <>
                  <span className="text-[#1a1a1a] night:text-white/55">
                    Source ·
                  </span>{" "}
                  {o?.label}
                </>
              )}
              className={FILTER_BTN_CLASS}
            />
            {range === "custom" ? (
              <span className="text-[12px] text-[#94a3b8] night:text-white/45">
                Showing: {rangeLabel}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setRange("upcoming");
                setRangeLabel("Upcoming");
                const { from, to } = rangeDates("upcoming");
                setQuery({ q: "", dateFrom: from, dateTo: to, page: 1 });
              }}
              className={LEGACY_BTN_CLASS}
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className={LEGACY_BTN_CLASS}
            >
              ↻ Refresh
            </button>
            <button
              type="button"
              hidden={partner}
              disabled={exporting || !total}
              onClick={() =>
                total && total > EXPORT_CONFIRM_OVER
                  ? setConfirmExport(true)
                  : void runExport()
              }
              className="h-8 cursor-pointer rounded-[7px] border-[0.5px] border-black/20 bg-paper px-3.5 text-[12px] whitespace-nowrap text-[#1a1a1a] hover:bg-[#f5f5f3] disabled:cursor-default disabled:opacity-60 night:border-white/10 night:bg-white/[.04] night:text-white/75 night:hover:bg-white/[.03]"
            >
              {exporting
                ? "Preparing..."
                : `⬇ Export${total ? ` (${total.toLocaleString("en-US")})` : ""}`}
            </button>
            <span className="ml-auto text-[13px] text-[#888] night:text-white/55">
              {total !== null ? `${total.toLocaleString("en-US")} records` : ""}
            </span>
          </div>

          {state.kind === "error" ? (
            <div className="mb-4">
              <ErrorBanner
                actionLabel="Retry"
                onAction={() => setReloadKey((k) => k + 1)}
              >
                Could not load orders ({state.message}). Nothing is filtered out
                - the request itself failed.
              </ErrorBanner>
            </div>
          ) : null}
          {exportError ? (
            <div className="mb-4">
              <ErrorBanner
                actionLabel="Dismiss"
                onAction={() => setExportError(null)}
              >
                {exportError}
              </ErrorBanner>
            </div>
          ) : null}

          {/* 旧页 .ord-wrap */}
          <section className="overflow-hidden rounded-[10px] border-[0.5px] border-black/10 bg-paper night:border-white/10 night:bg-white/[.04]">
            <div className="overflow-x-auto">
              <table
                className={cn(
                  // 半屏适配（Annie 2026-11-23）：640–1279px 宽时最窄 650px、格子边距收一点、时间可以换行；全屏和手机照旧。
                  "w-full min-w-[900px] border-collapse text-[12px] sm:min-w-[650px] sm:max-xl:[&_td]:px-1.5 sm:max-xl:[&_th]:px-1.5",
                  state.kind === "loading" && data && "opacity-60",
                )}
              >
                <thead>
                  <tr className="border-b-[0.5px] border-black/[.08] text-left night:border-white/10">
                    {[
                      "Order #",
                      "Guest",
                      "Product",
                      "Type",
                      // G280：TripGuru 的单也在这一列，表头不再写 Rezdy。
                      "Status",
                      "Tour Date",
                      "Pickup",
                      "Pax",
                      // partner / 没勾 orders.money_view 不看代理商（后端给的 agent_name 是「—」）。
                      ...(showAgent ? ["Agent"] : []),
                      "Source",
                      // Mirror：另一个渠道的孪生单（后端有这个键才出）。
                      ...(showMirror ? ["Mirror"] : []),
                      "Created",
                      "Updated",
                    ].map((h) => (
                      <th
                        key={h}
                        className="bg-paper px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap text-[#1a1a1a] sm:whitespace-normal night:bg-white/[.03] night:text-white/35"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {!data || data.records.length === 0 ? (
                    <tr>
                      <td
                        colSpan={(showAgent ? 12 : 11) + (showMirror ? 1 : 0)}
                        className={cn(
                          "p-6 text-center text-[13px]",
                          state.kind === "error"
                            ? "text-[#c0392b] night:text-red-300"
                            : "text-[#1a1a1a] night:text-white/35",
                        )}
                      >
                        {state.kind === "loading" ? (
                          "Loading..."
                        ) : state.kind === "error" ? (
                          "Failed to load."
                        ) : query && (query.dateFrom || query.dateTo) ? (
                          <>
                            No orders with a tour date in <b>{rangeLabel}</b>.
                            <br />
                            <button
                              type="button"
                              onClick={() => chooseRange("all")}
                              className="mt-2 inline-flex h-7 items-center rounded-[10px] border border-black/15 bg-paper px-3.5 text-[13px] font-[650] text-[#1a1a1a] hover:bg-[#f5f5f3] night:border-white/10 night:bg-white/[.04] night:text-white/75 night:hover:bg-white/[.03]"
                            >
                              Search all dates
                            </button>
                          </>
                        ) : (
                          "No orders found."
                        )}
                      </td>
                    </tr>
                  ) : (
                    data.records.map((r, i) => (
                      <OrderTableRow
                        key={`${r.order_number}-${i}`}
                        row={r}
                        showAgent={showAgent}
                        showMirror={showMirror}
                        q={query?.q ?? ""}
                      />
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {data && data.pages > 1 && query ? (
              <div className="flex items-center justify-center gap-2 border-t-[0.5px] border-black/[.06] p-3 night:border-white/10">
                <button
                  type="button"
                  disabled={query.page <= 1}
                  onClick={() => setQuery({ ...query, page: query.page - 1 })}
                  className={PAGE_BTN_CLASS}
                >
                  ← Prev
                </button>
                <span className="text-[12px] text-[#1a1a1a] night:text-white/55">
                  Page {query.page} of {data.pages}
                </span>
                <button
                  type="button"
                  disabled={query.page >= data.pages}
                  onClick={() => setQuery({ ...query, page: query.page + 1 })}
                  className={PAGE_BTN_CLASS}
                >
                  Next →
                </button>
              </div>
            ) : null}
          </section>

          <HowToUse
            title="How to use — Orders"
            items={[
              "The list shows upcoming tours. Search by order #, name, email, phone, product or product code (part of a code is enough, like PHSU5Q).",
              "Click 📅 Tour date to change the range (Custom: pick both dates, then Apply).",
              "Use Source to show only Rezdy orders or only TripGuru orders; All shows both. The list, the record count and ⬇ Export all follow it. Clear sets it back to All.",
              "Click an Order # to open the order.",
              // G444（preview TKhg7Amn5su1Df6HuugVYc 第 5 节原文）。
              "An envelope next to an order number means the order has agency emails. Open the order to read them at the bottom of the page.",
              "The Source column shows where an order came from: Rezdy or TripGuru. TripGuru orders open read-only. Pickup time, pickup location and agent are blank for TripGuru orders for now.",
              ...(showMirror
                ? [
                    "Mirror shows the same booking in the other channel: on a Rezdy order, its TripGuru order number; on a TripGuru order, its Rezdy order number. Click one to open that order. A dash means none was found. Orders are paired when the Rezdy agent reference has the TripGuru order number, or when the date, start time, guest name, phone and product are the same.",
                  ]
                : []),
              ...(perms.canSeeMoney
                ? [
                    "If you can see prices, agent & commission, you can also search by the agent reference — here and in the order search box at the top of every page.",
                  ]
                : []),
              ...(partner
                ? []
                : [
                    "Click ⬇ Export to download everything that matches as Excel.",
                  ]),
              "Clear resets the search. ↻ Refresh reloads the list.",
            ]}
            warning={
              <>
                Order not found? It may be outside the date range: click Search
                all dates.
                <br />
                ⚠️ &quot;Could not load orders&quot;: click ↻ Refresh.
              </>
            }
          />
        </>
      )}

      {confirmExport && total ? (
        <ConfirmDialog
          title="Download all records?"
          confirmLabel="Download"
          busyLabel="Preparing..."
          onConfirm={runExport}
          onClose={() => setConfirmExport(false)}
        >
          <p>This will download all {total.toLocaleString("en-US")} records.</p>
        </ConfirmDialog>
      ) : null}
    </main>
  );
}

function Tag({
  tag,
  raw,
}: {
  tag?: { label: string; className: string };
  raw: string;
}) {
  if (raw === "—" || !raw)
    return <span className="text-[#1a1a1a] night:text-white/35">—</span>;
  return (
    <span
      className={cn(
        "inline-block rounded-[10px] px-[7px] py-0.5 text-[11px] whitespace-nowrap",
        tag?.className ??
          "bg-[#f1efe8] text-[#1a1a1a] night:bg-white/[.04] night:text-white/65",
      )}
    >
      {tag?.label ?? raw}
    </span>
  );
}

/** G444：有旅行社邮件的单号旁边一个灰蓝色小信封（preview 第 3 节）；鼠标移上去 Has agency emails。 */
function AgencyEnvelope() {
  return (
    <span data-agency-envelope title="Has agency emails" className="ml-1.5 inline-block align-[-2px]">
      <svg width="14" height="11" viewBox="0 0 14 11" role="img" aria-label="Has agency emails">
        <rect x=".75" y=".75" width="12.5" height="9.5" rx="1.5" fill="none" stroke="#5b7fa8" strokeWidth="1.3" />
        <path d="M1.2 1.4 7 6l5.8-4.6" fill="none" stroke="#5b7fa8" strokeWidth="1.3" />
      </svg>
    </span>
  );
}

function OrderTableRow({
  row: r,
  showAgent,
  showMirror,
  q,
}: {
  row: OrderRow;
  showAgent: boolean;
  showMirror: boolean;
  /** 当前的搜索字（G405：靠第二个号码对上时 Guest 格写一行）。 */
  q: string;
}) {
  const otherHit = matchedOtherPhone(r, q);
  return (
    <tr className="border-b-[0.5px] border-black/5 text-[#1a1a1a] last:border-b-0 hover:bg-[#fafaf8] night:border-white/10 night:text-white/75 night:hover:bg-white/[.03]">
      <td className="px-2.5 py-[7px] whitespace-nowrap">
        <Link
          href={`/orders/${encodeURIComponent(r.order_number)}`}
          className="text-[12px] font-medium text-[#378ADD] hover:underline night:text-sky-300"
        >
          {r.order_number}
        </Link>
        {r.has_agency_email ? <AgencyEnvelope /> : null}
        {r.matched_agent_ref ? (
          <span
            data-matched-agent-ref
            className="block text-[11px] text-[#378ADD] night:text-sky-300"
          >
            Matched by agent reference
            {r.reseller_reference && r.reseller_reference !== "—"
              ? `: ${r.reseller_reference}`
              : ""}
          </span>
        ) : null}
      </td>
      <td className="px-2.5 py-[7px]">
        {r.name}
        <br />
        <span className="text-[11px] text-[#1a1a1a] night:text-white/35">
          {r.phone !== "—" ? r.phone : r.email}
        </span>
        {/* G405：搜索是靠第二个号码对上的（主号码没对上）才写；只差 +1 的不算（G421）。 */}
        {otherHit ? (
          <span
            data-matched-other-phone
            className="block text-[11px] text-[#378ADD] night:text-sky-300"
          >
            Matched by other phone: {otherHit}
          </span>
        ) : null}
      </td>
      <td
        className="max-w-[180px] truncate px-2.5 py-[7px] sm:max-xl:max-w-[90px]"
        title={r.product_name}
      >
        {r.product_name}
      </td>
      <td className="px-2.5 py-[7px]">
        <Tag tag={TYPE_TAG[r.product_type]} raw={r.product_type} />
      </td>
      <td className="px-2.5 py-[7px]">
        <Tag tag={STATUS_TAG[r.status.toLowerCase()]} raw={r.status} />
      </td>
      <td className="px-2.5 py-[7px] whitespace-nowrap">{r.tour_date}</td>
      <td className="px-2.5 py-[7px] text-[11px] text-[#1a1a1a] night:text-white/55">
        {r.pickup_time}
        <br />
        {r.pickup_location}
      </td>
      <td className="px-2.5 py-[7px]">{r.quantities}</td>
      {showAgent ? (
        <td className="px-2.5 py-[7px] text-[11px]">{r.agent_name}</td>
      ) : null}
      <td className="px-2.5 py-[7px]">
        <Tag
          tag={
            SOURCE_TAG[r.source] ?? {
              label: r.source,
              className: "bg-transparent",
            }
          }
          raw={r.source}
        />
      </td>
      {showMirror ? (
        <td className="px-2.5 py-[7px]" data-mirror-cell>
          <MirrorLinks mirror={r.mirror} countedAs={r.counted_as} />
        </td>
      ) : null}
      <td className="px-2.5 py-[7px] text-[11px] whitespace-nowrap sm:max-xl:whitespace-normal">
        {r.created_at}
      </td>
      <td className="px-2.5 py-[7px] text-[11px] whitespace-nowrap sm:max-xl:whitespace-normal">
        {r.updated_at}
      </td>
    </tr>
  );
}
