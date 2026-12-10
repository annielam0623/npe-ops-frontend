"use client";

import { useEffect, useState } from "react";

import { DarkPanel } from "@/components/ui/dark-page";
import { ErrorBanner } from "@/components/ui/panel";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchTicketForecast, refreshCanyonSnapshot } from "@/lib/forecast-api";
import type { TicketForecast, TicketForecastLine } from "@/types";

import { formatHeaderDay } from "./config";
import { useIsPhone } from "./forecast-grid";
import {
  colLine,
  DAY_COL_WIDTH,
  FIRST_COL_WIDTH,
  FIRST_COL_WIDTH_PHONE,
  HEADER_BG,
  HEADER_TODAY_BG,
  SEATS_LEFT_COLOR,
  SUB_ROW_BG,
  TOTAL_ROW_BG,
} from "./styles";

/**
 * 7 Days Forecast › Ticket 标签（Annie 2026-12-02，preview WSFv56h1DPR46mwDpL3mDx 选 A：「1A 2拿掉 3沿用… 动手」）。
 * 跟 Bus Tour 一样 60 天、日期横排；每个门票产品一块：粗体第一行是当天全部场次合计，下面每个 session 一行。
 * 格子照原 Lower TKT 行「卖出 / 剩余」：剩余 ≤0 红（负数 = 超卖）、1..low_max 黄、其余浅蓝；没数据「—」。
 * 不算进 Bus Tour 的 Total；页面打开只读，不打 Rezdy（Refresh 才重拉，同 Bus Tour 那个 Refresh）。
 */

type State =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: TicketForecast };

const DEFAULT_LOW_MAX = 5;
// 「卖出 / 剩余」两个数，比 Bus Tour 的数字格宽一点。
const TICKET_DAY_COL_WIDTH = Math.max(DAY_COL_WIDTH, 84);

/** "08:00" / "13:30" → "8:00 AM" / "1:30 PM"；null（订单没有开始时间）→ "No start time"；读不懂原样返回。 */
export function formatSessionTime(hhmm: string | null): string {
  if (hhmm === null) return "No start time";
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return hhmm;
  const h = Number(m[1]);
  if (h > 23) return hhmm;
  const suffix = h < 12 ? "AM" : "PM";
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${suffix}`;
}

/** 剩余的颜色级别：≤0 full（红），1..lowMax low（黄），其余 normal（浅蓝）。 */
export function leftLevel(
  left: number,
  lowMax: number,
): "full" | "low" | "normal" {
  return left <= 0 ? "full" : left <= lowMax ? "low" : "normal";
}

const LEVEL_COLOR = {
  full: "#f87171",
  low: "#fcd34d",
  normal: SEATS_LEFT_COLOR,
} as const;

function TicketCell({
  line,
  index,
  lowMax,
}: {
  line: TicketForecastLine;
  index: number;
  lowMax: number;
}) {
  const sold = line.sold[index] ?? 0;
  const left = line.left[index] ?? null;
  const level = left === null ? null : leftLevel(left, lowMax);
  return (
    <span data-sold-avail data-state={level ?? "nodata"}>
      {sold === 0 ? (
        <span data-zero className="text-[10px] font-normal text-white/60">
          0
        </span>
      ) : (
        sold
      )}
      <span className="font-normal text-white"> / </span>
      {left === null || level === null ? (
        <span
          data-avail
          className="font-normal text-white/70"
          title="No seat data from Rezdy for that day"
        >
          —
        </span>
      ) : (
        <span
          data-avail
          className="font-semibold"
          style={{ color: LEVEL_COLOR[level] }}
        >
          {left}
        </span>
      )}
    </span>
  );
}

function formatAsOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

export function TicketView({
  readOnly,
  onUnauthorized,
}: {
  readOnly: boolean;
  onUnauthorized: () => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  // 手机上首列收窄（同 Bus Tour，Annie 2026-10-13）。
  const firstColWidth = useIsPhone() ? FIRST_COL_WIDTH_PHONE : FIRST_COL_WIDTH;

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });
    fetchTicketForecast(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ kind: "ready", data });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else if (isStatus(error, 404)) setState({ kind: "missing" });
        else setState({ kind: "error", message: describeError(error) });
      },
    );
    return () => controller.abort();
  }, [reloadKey, onUnauthorized]);

  /** Refresh：向 Rezdy 重拉（同 Bus Tour 的 Refresh，后端 5 秒内重复点合并），再重读这页。 */
  async function handleRefresh() {
    if (busy) return;
    setBusy(true);
    setRefreshError(null);
    try {
      await refreshCanyonSnapshot();
      const data = await fetchTicketForecast();
      setState({ kind: "ready", data });
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setRefreshError(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  if (state.kind === "loading") return <DarkPanel>Loading...</DarkPanel>;
  if (state.kind === "missing")
    return (
      <DarkPanel>
        <p data-ticket-missing>Ticket numbers are not available yet.</p>
      </DarkPanel>
    );
  if (state.kind === "error")
    return (
      <ErrorBanner
        dark
        actionLabel="Retry"
        onAction={() => setReloadKey((k) => k + 1)}
      >
        Failed to load the ticket forecast: {state.message}
      </ErrorBanner>
    );

  const { data } = state;
  const lowMax = data.low_max ?? DEFAULT_LOW_MAX;
  const tableWidth = firstColWidth + data.days.length * TICKET_DAY_COL_WIDTH;

  return (
    <div className="flex flex-col gap-2.5" data-ticket-view>
      {/* 页头压紧（样稿 A，Annie 2026-12-03「动手」）：seats 时间 + Refresh 靠右一行，小长方形 Refresh 照旧蓝色。 */}
      <div className="flex flex-wrap items-center justify-end gap-x-2.5 gap-y-2 text-[12.5px] text-white">
        <span data-ticket-updated className="text-[#cbd5e1] max-sm:hidden">
          Ticket seats:{" "}
          {data.never_synced || !data.as_of
            ? "not synced yet"
            : `updated ${formatAsOf(data.as_of)}`}{" "}
          · estimate
        </span>
        {readOnly ? null : (
          <button
            type="button"
            data-ticket-refresh
            onClick={handleRefresh}
            disabled={busy}
            className="cursor-pointer rounded-[5px] border border-[#3b82f6] bg-[#3b82f6] px-2.5 py-[3px] text-[12px] font-semibold text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? "Refreshing…" : "Refresh"}
          </button>
        )}
        {refreshError ? (
          <span role="alert" className="text-[#fca5a5]">
            {refreshError}
          </span>
        ) : null}
      </div>

      {data.products.length === 0 ? (
        <DarkPanel>No ticket products set up yet.</DarkPanel>
      ) : (
        <div
          data-ticket-grid
          className="[scrollbar-color:rgba(255,255,255,.85)_rgba(255,255,255,.2)] overflow-x-auto rounded-[14px] border border-white/10"
        >
          <table
            className="border-collapse text-[12.5px]"
            style={{ tableLayout: "fixed", width: tableWidth }}
          >
            <colgroup>
              <col style={{ width: firstColWidth }} />
              {data.days.map((d) => (
                <col key={d} style={{ width: TICKET_DAY_COL_WIDTH }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th
                  scope="col"
                  className="sticky top-0 left-0 z-30 border-b border-white/10 px-2 py-2 text-left text-[11px] font-normal text-white"
                  style={{ backgroundColor: HEADER_BG }}
                >
                  Sold / <b className="font-semibold text-[#7dd3fc]">Avail</b>
                </th>
                {data.days.map((day) => {
                  const isToday = day === data.today;
                  return (
                    <th
                      key={day}
                      scope="col"
                      data-day={day}
                      data-today={isToday || undefined}
                      className={`sticky top-0 z-20 border-b border-white/10 px-1 py-2 text-center font-semibold whitespace-nowrap ${colLine(isToday)} ${isToday ? "text-sky-200" : "text-white"}`}
                      style={{
                        backgroundColor: isToday ? HEADER_TODAY_BG : HEADER_BG,
                      }}
                    >
                      {formatHeaderDay(day)}
                      {isToday ? (
                        <div className="text-[9px] font-normal text-sky-300/80">
                          Today
                        </div>
                      ) : null}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {data.products.map((product) => (
                <ProductBlock
                  key={product.product_code}
                  name={product.name}
                  code={product.product_code}
                  total={product.total}
                  sessions={product.sessions}
                  days={data.days}
                  today={data.today}
                  lowMax={lowMax}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <TicketHowToUse />
    </div>
  );
}

function ProductBlock({
  name,
  code,
  total,
  sessions,
  days,
  today,
  lowMax,
}: {
  name: string;
  code: string;
  total: TicketForecastLine;
  sessions: TicketForecast["products"][number]["sessions"];
  days: string[];
  today: string;
  lowMax: number;
}) {
  return (
    <>
      <tr data-ticket-product={code} data-kind="total">
        <td
          className="sticky left-0 z-10 border-t-[3px] border-white/25 px-2 py-1.5 leading-tight font-bold text-[#facc15] sm:text-[15px]"
          style={{ backgroundColor: TOTAL_ROW_BG }}
        >
          {name}
        </td>
        {days.map((day, i) => (
          <td
            key={day}
            data-day={day}
            className={`border-t-[3px] border-white/25 px-1 py-1.5 text-center font-bold text-white tabular-nums ${colLine(day === today)}`}
            style={{ backgroundColor: TOTAL_ROW_BG }}
          >
            <TicketCell line={total} index={i} lowMax={lowMax} />
          </td>
        ))}
      </tr>
      {[...sessions]
        // 后端已按时间排；没开始时间的那行保证在最后（2c 契约）。
        .sort((a, b) => Number(a.time === null) - Number(b.time === null))
        .map((s) => (
          <tr
            key={s.time ?? "none"}
            data-ticket-product={code}
            data-kind="session"
            data-session={s.time ?? "none"}
          >
            <td
              className="sticky left-0 z-10 border-t border-white/10 py-1 pr-2 pl-3 leading-tight text-white sm:pl-6 sm:text-[15px] sm:font-semibold"
              style={{ backgroundColor: SUB_ROW_BG }}
            >
              {formatSessionTime(s.time)}
            </td>
            {days.map((day, i) => (
              <td
                key={day}
                data-day={day}
                className={`border-t border-white/10 py-1 text-center text-white tabular-nums ${colLine(day === today)}`}
                style={{ backgroundColor: SUB_ROW_BG }}
              >
                <TicketCell line={s} index={i} lowMax={lowMax} />
              </td>
            ))}
          </tr>
        ))}
    </>
  );
}

function TicketHowToUse() {
  return (
    <details className="max-w-3xl rounded-[18px] border border-sky-400/20 bg-sky-400/[.06] px-5 py-4 text-sm leading-relaxed text-white">
      <summary className="cursor-pointer font-semibold text-sky-300">
        📖 How to use — Ticket
      </summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>
          One block per ticket product (for now, Lower Antelope), showing the
          next 60 days starting today (Los Angeles time).
        </li>
        <li>
          The bold first row is the whole day (all sessions together); each row
          underneath is one session by start time. Orders with no start time are
          in the last row, <b>No start time</b>.
        </li>
        <li>
          Each cell is <b>sold / seats left</b>. Sold counts confirmed ticket
          orders in Main manifest. Seats left comes from Rezdy: red for 0 or a
          minus number (oversold), yellow when only a few are left. A <b>—</b>{" "}
          means Rezdy had no seat data for that day.
        </li>
        <li>
          Seats left is an estimate between Rezdy syncs. Click <b>Refresh</b> to
          pull the latest seats from Rezdy.
        </li>
        <li>These numbers are not counted in the Bus Tour totals.</li>
      </ol>
    </details>
  );
}
