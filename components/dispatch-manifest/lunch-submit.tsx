"use client";

import { useState } from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import { submitLunch } from "@/lib/dispatch-manifest-api";
import { LA_TIME_ZONE, laToday } from "@/lib/la-date";
import { cn } from "@/lib/utils";
import type { LunchBusStatus, LunchStamp, LunchTotals } from "@/types";

/**
 * DOR Lunch 第一步（Annie 2026-12-16「Lunch 动手」，preview v11 F6w5dCa6nZ7LwWe8B51Mhg 第 2 节）：
 * 每台车午餐单最底下一行，只在屏幕上（print:hidden）。三种状态照导游页发餐厅 Send message 的现成做法：
 * - 这台车不在 lunch/status 的 buses 里 = 没交过 ⇒ 蓝「Submit lunch」；
 * - current_vs_submitted.same === true ⇒ 灰「Submitted」+「Submitted by 谁 on 时间」；
 * - same === false ⇒ 蓝「Submit update」+ 橙字只写变了的合计（Passengers / Turkey / Veggie / Roast Beef）。
 * 只按四个合计判断（Annie「总数多少，分项是多少就可以」）。有没存的改动不让交（后端读的是已存的车）。
 * 能再按，以最后一次为准（后端每次记进展 + action_log）。
 *
 * 2026-12-21 起不再挂在 Bus Manifest 上（Annie「Lunch 订餐快照动手」Q3：去掉 Submit lunch，Ordered 只来自 Daily task 勾 Done）。
 * lunchWhen / lunchDeltaText 还给 DOR Lunch 详情用；LunchSubmit 留着没删，以后要恢复只要在 manifest-view.tsx 重新挂上。
 */

const DELTA_LABEL: [keyof LunchTotals, string][] = [
  ["pax", "Passengers"],
  ["turkey", "Turkey"],
  ["veggie", "Veggie"],
  ["beef", "Roast Beef"],
];

/** 「Passengers +1, Turkey -3」：只写不为 0 的项；全 0 ⇒ ""。 */
export function lunchDeltaText(delta: LunchTotals | null | undefined): string {
  if (!delta) return "";
  return DELTA_LABEL.filter(([k]) => delta[k])
    .map(([k, label]) => `${label} ${delta[k] > 0 ? "+" : ""}${delta[k]}`)
    .join(", ");
}

const CLOCK = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
});
const DAY = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  month: "short",
  day: "numeric",
});

/** 今天「at 5:04 PM」，别的天「on Dec 15, 5:04 PM」（洛杉矶）。 */
export function lunchWhen(iso: string | null | undefined): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return laToday(at) === laToday()
    ? `at ${CLOCK.format(at)}`
    : `on ${DAY.format(at)}, ${CLOCK.format(at)}`;
}

function submittedLine(s: LunchStamp | null | undefined): string {
  if (!s) return "";
  const when = lunchWhen(s.at);
  return `Submitted${s.by ? ` by ${s.by}` : ""}${when ? ` ${when}` : ""}`;
}

const BLUE =
  "rounded-[9px] border border-[#3b82f6] bg-[#3b82f6] px-3.5 py-[5px] text-[13px] font-bold whitespace-nowrap text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-45";

export function LunchSubmit({
  date,
  manifestId,
  busKey,
  busNumber,
  status,
  statusError,
  blocked,
  readOnly = false,
  onSubmitted,
  onUnauthorized,
}: {
  date: string;
  manifestId: number;
  busKey: string;
  busNumber: string;
  /** null = 这台车还没交过；undefined = 状态还在读。 */
  status: LunchBusStatus | null | undefined;
  /** 读状态失败的原话（读不到也能按 Submit）。 */
  statusError: string | null;
  /** 页面上有没存的改动。 */
  blocked: boolean;
  /** 只看的人（preview v11）：不出键，只出状态文字；没交过 / 读不到 ⇒ 整行不出。 */
  readOnly?: boolean;
  /** 交成功了：父层重读 lunch/status。 */
  onSubmitted: () => void;
  onUnauthorized: () => void;
}) {
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "blocked" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });
  /** 刚交的那一份 + 交的时候手上的状态：状态重读回来（换了一份）之前先显示它。 */
  const [justRaw, setJust] = useState<{
    stamp: LunchStamp;
    base: LunchBusStatus | null | undefined;
  } | null>(null);
  const just = justRaw && justRaw.base === status ? justRaw.stamp : null;

  const submitted = just ?? status?.submitted ?? null;
  const diff = status?.current_vs_submitted ?? null;
  // 交过：状态里 same === false 才是「又变了」；刚交完、状态还没回来当作没变。
  const changed = !!submitted && !!diff && diff.same === false && !just;
  const done = !!submitted && !changed;
  const saving = state.kind === "saving";

  async function go() {
    if (saving) return;
    if (blocked) {
      setState({ kind: "blocked" });
      return;
    }
    setState({ kind: "saving" });
    try {
      const r = await submitLunch(date, manifestId, busKey);
      setJust({ stamp: r.submitted, base: status });
      setState({ kind: "idle" });
      onSubmitted();
    } catch (e) {
      if (isStatus(e, 401)) onUnauthorized();
      setState({ kind: "error", message: describeError(e) });
    }
  }

  if (readOnly) {
    if (!submitted) return null;
    return (
      <div
        data-lunch-submit={busKey || "one"}
        data-lunch-state={changed ? "changed" : "submitted"}
        data-lunch-readonly
        className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-dashed border-[#c8ced2] pt-2 text-[13px] print:hidden"
      >
        <span data-lunch-submitted className="text-[#2a6b3f]">
          {submittedLine(submitted)}
        </span>
        {changed ? (
          <span data-lunch-changed className="font-semibold text-[#c2410c]">
            Changed after it was submitted: {lunchDeltaText(diff?.totals_delta)}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div
      data-lunch-submit={busKey || "one"}
      data-lunch-state={changed ? "changed" : done ? "submitted" : "new"}
      className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-dashed border-[#c8ced2] pt-2 text-[13px] print:hidden"
    >
      {status === undefined && !statusError && !just ? (
        <span className="text-[#667]">Loading lunch status…</span>
      ) : (
        <button
          type="button"
          aria-label={`${changed ? "Submit update" : done ? "Submitted" : "Submit lunch"} for Bus ${busNumber}`}
          disabled={saving || (done && state.kind !== "error")}
          onClick={() => void go()}
          className={BLUE}
        >
          {saving
            ? "Submitting…"
            : changed
              ? "Submit update"
              : done
                ? "Submitted"
                : "Submit lunch"}
        </button>
      )}
      {submitted ? (
        <span data-lunch-submitted className="text-[#2a6b3f]">
          {submittedLine(submitted)}
        </span>
      ) : null}
      {changed ? (
        <span data-lunch-changed className="font-semibold text-[#c2410c]">
          Changed after it was submitted: {lunchDeltaText(diff?.totals_delta)}
        </span>
      ) : null}
      {state.kind === "blocked" && blocked ? (
        <span role="alert" className="font-semibold text-[#dc2626]">
          Save your changes first. Submit lunch uses the saved bus.
        </span>
      ) : state.kind === "error" ? (
        <span role="alert" className="font-semibold text-[#dc2626]">
          Not submitted: {state.message}
        </span>
      ) : statusError ? (
        <span role="alert" className={cn("text-[#dc2626]")}>
          Could not load lunch status: {statusError}
        </span>
      ) : null}
    </div>
  );
}
