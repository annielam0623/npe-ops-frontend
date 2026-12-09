"use client";

import { useEffect, useState } from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import { searchMultiOrders } from "@/lib/dashboard-api";
import { cn } from "@/lib/utils";
import type { MultiSearchOrder } from "@/types";

import { formatOrderDates } from "./config";

/** 搜索结果里的车道名（后端 lanes：bus / tickets / morning）；认不出的原样显示。 */
const LANE_NAME: Record<string, string> = {
  bus: "Tour",
  tour: "Tour",
  tickets: "Tickets",
  morning: "Today’s Pickup",
};

const HINT =
  "Full order number, phone (7+ digits) or guest name (3+ letters). Searches all orders, not only this mailbox.";

/** 跟后端规则同口径：电话 ≥7 位数字、名字 ≥3 个字母；单号整号由后端判，这里只要求不少于 3 个字。 */
export function searchable(q: string): boolean {
  const t = q.trim();
  if (t.length < 3) return false;
  const digits = t.replace(/\D/g, "").length;
  const letters = t.replace(/[^a-z]/gi, "").length;
  return digits >= 7 || letters >= 3;
}

/**
 * G422 / G425：对不上的卡（公共邮箱没找到单、电话 AI 留言）挑单用的搜索框。
 * 在所有订单里按单号 / 电话 / 名字搜（GET /booking-notes/multi/search-orders），点中一张再 Move / Close。
 * 先选后提交：选中只记在卡上，按下面的粉色键才真的挂单。
 */
export function OrderSearch({
  idPrefix,
  today,
  picked,
  onPick,
  disabled,
  onUnauthorized,
}: {
  idPrefix: string;
  today: string;
  picked: string | null;
  onPick: (value: string | null) => void;
  disabled: boolean;
  onUnauthorized: () => void;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<MultiSearchOrder[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!searchable(q)) {
      setResults(null);
      setLoading(false);
      setError("");
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    // 停手 300ms 再搜，不每敲一个字发一次。
    const timer = setTimeout(() => {
      searchMultiOrders(q.trim(), controller.signal)
        .then((res) => {
          setResults(res.orders ?? []);
          setError("");
          setLoading(false);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setLoading(false);
          if (isStatus(err, 401)) onUnauthorized();
          else setError(`Search failed: ${describeError(err)}`);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, onUnauthorized]);

  const status = !searchable(q)
    ? HINT
    : loading
      ? "Searching…"
      : error
        ? ""
        : results && results.length
          ? `${results.length} found · latest tour first${results.length >= 20 ? " · showing the first 20, type more to narrow it down" : ""}`
          : "No orders found. Check the spelling, or try the phone number.";

  return (
    <div data-order-search className="flex flex-col gap-1.5">
      <input
        type="search"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          onPick(null);
        }}
        disabled={disabled}
        placeholder="Order number, guest name or phone"
        aria-label="Search all orders"
        autoFocus
        className="min-h-8 w-full rounded-lg border border-white/[.18] bg-black/25 px-2.5 py-1.5 text-[13px] text-[#f8fafc] outline-none focus-visible:outline-2 focus-visible:outline-[#38bdf8] disabled:opacity-60"
      />
      <span data-search-status className="text-[11.5px] text-white/60">
        {status}
      </span>
      {error ? (
        <p role="alert" className="text-xs text-[#f87171]">
          {error}
        </p>
      ) : null}
      {!loading && results
        ? results.map((o, i) => {
            const id = `${idPrefix}-s-${i}-${o.order_number}`;
            const soon = o.dates[0] === today;
            const lanes = (o.lanes ?? [])
              .map((l) => LANE_NAME[l] ?? l)
              .filter((l, j, a) => l && a.indexOf(l) === j)
              .join(", ");
            return (
              <label
                key={o.order_number}
                htmlFor={id}
                data-search-row={o.order_number}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-white/[.06] py-1 text-[12.5px] last:border-b-0"
              >
                <input
                  id={id}
                  type="radio"
                  name={`${idPrefix}-search`}
                  value={o.order_number}
                  checked={picked === o.order_number}
                  onChange={() => onPick(o.order_number)}
                  className="accent-[#ec4899]"
                  disabled={disabled}
                />{" "}
                <span className="font-mono text-xs">{o.order_number}</span>
                <span>
                  {o.name || "—"}
                  {o.phone ? (
                    <>
                      {" · "}
                      <span className="font-mono text-xs">{o.phone}</span>
                    </>
                  ) : null}
                </span>
                <span className="text-white/60">
                  {(o.tour_types ?? []).join(", ")}
                </span>
                <span
                  className={cn(
                    "tabular-nums",
                    soon ? "font-semibold text-[#fbbf24]" : "text-white/60",
                  )}
                >
                  {formatOrderDates((o.dates ?? []).slice(0, 3), today)}
                </span>
                {lanes ? (
                  <span className="text-[11px] text-white/40">{lanes}</span>
                ) : null}
              </label>
            );
          })
        : null}
    </div>
  );
}
