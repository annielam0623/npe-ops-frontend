"use client";

import { useEffect, useState } from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import { fetchOrder } from "@/lib/orders-api";
import { cn } from "@/lib/utils";
import type { NoShowLunch } from "@/types";

/**
 * DOR No show 卡片上的餐（preview To6tTWcpgDAj4ALrz6Jn3a，Annie 2026-12-22 填表：Q1 A、Q2 按推荐 A、Q3 C）。
 * 数字全是 Bus Manifest 午餐单的那一套（后端 lunch_for + 导游改过的优先），前端不另算。
 * - 卡片第二行（NoShowLunchShort）：读报告自带的 report.lunch（后端 B1）；没有这个键 / null / 不带餐 ⇒ 不写。
 * - Details 里 Driver / Guide 下面（NoShowLunchDetail）：报告自带 lunch 的键 ⇒ 直接用（后端已处理改期、同日两团合计）；
 *   旧后端没有这个键 ⇒ 读订单详情 lunch_by_day（按 details.tour_date 那天）。
 *   Turkey / Veggie / Roast Beef 三格小表 + 来源一句 + 餐厅（照 lunch-panel 小表的格子，小一号）。
 */

/** 默认 Turkey：黄字（同 Bus Manifest 午餐单的黄底）。 */
const DEFAULT_TONE = "text-[#fde047]";
/** 合计 ≠ 人数：红字（同 Bus Manifest 红格）。 */
const CHECK_TONE = "text-[#f87171]";

/** 「1 B 2 T 2 V」：照午餐单 TOTAL SANDWICH 的 B → T → V，0 份不写。 */
export function lunchShortText(l: {
  turkey: number;
  veggie: number;
  beef: number;
}): string {
  return (
    [
      [l.beef, "B"],
      [l.turkey, "T"],
      [l.veggie, "V"],
    ] as const
  )
    .filter(([n]) => Number(n) > 0)
    .map(([n, k]) => `${n} ${k}`)
    .join(" ");
}

/** 卡片第二行 Follow-up 后面那段「Lunch 1 T 1 V」。 */
export function NoShowLunchShort({
  lunch,
}: {
  lunch: NoShowLunch | null | undefined;
}) {
  if (!lunch || !lunch.has_lunch) return null;
  const counts = lunchShortText(lunch);
  if (!counts && !lunch.check) return null;
  const tone = lunch.check ? CHECK_TONE : lunch.defaulted ? DEFAULT_TONE : "";
  return (
    <span data-ns-lunch className="font-semibold text-[#f8fafc]">
      <span className="font-normal text-white/60">Lunch</span>{" "}
      <span
        data-ns-lunch-counts
        data-tone={lunch.check ? "check" : lunch.defaulted ? "default" : ""}
        className={tone}
      >
        {counts || "0"}
        {lunch.defaulted && !lunch.check ? " (default)" : ""}
      </span>
    </span>
  );
}

type Load =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  /** lunch = null ⇒ 那天 Bus Manifest 上读不到这单。text = 旧后端 lunch_by_day 没给三个数时的文字。 */
  | { kind: "ready"; lunch: NoShowLunch | null; text?: string };

const TD =
  "border border-white/[.14] px-2.5 py-0.5 text-center whitespace-nowrap max-sm:px-1.5";
const MUTED = "text-white/60";

/** Details 里 Lunch 那一格：三格小表 + 来源 + 餐厅；读不到 / 不带餐写一句。 */
export function NoShowLunchDetail({
  reportLunch,
  orderNumber,
  tourDate,
  onUnauthorized,
}: {
  /** 报告自带的 lunch（后端 B1）：undefined = 后端还没这个键 ⇒ 改读订单详情。 */
  reportLunch: NoShowLunch | null | undefined;
  orderNumber: string;
  tourDate: string;
  onUnauthorized: () => void;
}) {
  const own = reportLunch !== undefined;
  const [load, setLoad] = useState<Load>({ kind: "loading" });

  useEffect(() => {
    if (own) return;
    const controller = new AbortController();
    setLoad({ kind: "loading" });
    fetchOrder(orderNumber, controller.signal)
      .then((o) => {
        const days = (o.lunch_by_day ?? []).filter(
          (d) => d.tour_date === tourDate,
        );
        if (!days.length) return setLoad({ kind: "ready", lunch: null });
        // 同一天两个 manifest（lunch_by_day 按 run_date + manifest_id 分组）⇒ 合起来，同 lib/order-lifecycle.ts lunchPick。
        const ld = days.filter((d) => d.has_lunch);
        const sum = (k: "turkey" | "veggie" | "beef") =>
          ld.reduce((s, d) => s + Number(d[k] || 0), 0);
        const numbers = ld.every((d) => typeof d.turkey === "number");
        setLoad({
          kind: "ready",
          lunch: {
            has_lunch: ld.length > 0,
            turkey: sum("turkey"),
            veggie: sum("veggie"),
            beef: sum("beef"),
            defaulted: ld.some((d) => d.defaulted),
            changed: ld.some((d) => d.changed),
            check: ld.some((d) => d.check),
            restaurant: ld.find((d) => d.restaurant?.trim())?.restaurant ?? null,
          },
          ...(numbers
            ? {}
            : {
                text: ld
                  .map((d) => d.text)
                  .filter(Boolean)
                  .join("; "),
              }),
        });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(err, 401)) onUnauthorized();
        else if (isStatus(err, 404)) setLoad({ kind: "ready", lunch: null });
        else setLoad({ kind: "error", message: describeError(err) });
      });
    return () => controller.abort();
  }, [own, orderNumber, tourDate, onUnauthorized]);

  const state: Load = own
    ? { kind: "ready", lunch: reportLunch ?? null }
    : load;

  if (state.kind === "loading")
    return (
      <span data-ns-lunch-detail="loading" className={MUTED}>
        Loading…
      </span>
    );
  if (state.kind === "error")
    return (
      <span data-ns-lunch-detail="error" className={MUTED}>
        Could not load the lunch: {state.message}
      </span>
    );
  const l = state.lunch;
  if (!l)
    return (
      <span data-ns-lunch-detail="missing" className={MUTED}>
        Not on the bus manifest for this date
      </span>
    );
  if (!l.has_lunch)
    return (
      <span data-ns-lunch-detail="none" className={MUTED}>
        No lunch on this tour
      </span>
    );

  const source = [
    l.defaulted
      ? "Default Turkey (no sandwich written in Rezdy)"
      : l.changed
        ? "Changed by the guide"
        : "From Rezdy special requirements",
    ...(l.restaurant?.trim() ? [l.restaurant.trim()] : []),
  ].join(" · ");

  return (
    <div data-ns-lunch-detail="ready" className="flex flex-col gap-1">
      {state.text !== undefined ? (
        // 旧后端 lunch_by_day 没给三个数：照它的文字（例「2 Turkey, 1 Veggie」）。
        <span data-ns-lunch-text>{state.text || "—"}</span>
      ) : (
        <div className="max-w-full overflow-x-auto">
          <table
            data-ns-lunch-table
            className="w-max border-collapse text-[12px] text-[#f8fafc]"
          >
            <thead>
              <tr>
                {(
                  [
                    ["Turkey", "T"],
                    ["Veggie", "V"],
                    ["Roast Beef", "B"],
                  ] as const
                ).map(([long, short]) => (
                  <th
                    key={long}
                    className={cn(TD, "text-[11px] font-normal text-white/60")}
                  >
                    <span className="max-sm:hidden">{long}</span>
                    <span className="sm:hidden">{short}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {(["turkey", "veggie", "beef"] as const).map((k) => (
                  <td
                    key={k}
                    data-col={k}
                    data-default={
                      l.defaulted && k === "turkey" && !l.check ? "" : undefined
                    }
                    data-bad={l.check ? "" : undefined}
                    className={cn(
                      TD,
                      "font-semibold",
                      l.check
                        ? "bg-[#f87171]/25 font-extrabold text-[#fecaca]"
                        : l.defaulted && k === "turkey"
                          ? DEFAULT_TONE
                          : "",
                    )}
                  >
                    {l[k]}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <span data-ns-lunch-source className="text-[11.5px] text-white/50">
        {source}
      </span>
      {l.check ? (
        <span data-ns-lunch-check className={cn("text-[11.5px]", CHECK_TONE)}>
          Does not match the number of guests
        </span>
      ) : null}
    </div>
  );
}
