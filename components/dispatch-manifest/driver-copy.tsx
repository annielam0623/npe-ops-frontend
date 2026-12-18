"use client";

import { useState } from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import { sendDriverCopy } from "@/lib/dispatch-manifest-api";
import { LA_TIME_ZONE, laToday } from "@/lib/la-date";
import type { DriverCopyBusStatus } from "@/types";

/**
 * B8 Send to driver（Annie 2026-12-18：司机看的 Print version = staff 按「Send to driver」那一刻的打印版定稿，
 * 「用send to driver以后的」）。每台车色条上 Print 旁边，只在屏幕上（print:hidden）。三种状态照 Submit lunch（lunch-submit.tsx）：
 * - 没发过（sent_at null / 状态里没有这台车）⇒ 蓝「Send to driver」（提交类）；
 * - 发过、没变 ⇒ 绿字「Sent to driver 7:05 AM by Annie」（不出键）；
 * - 发过之后又变了（changed_since_sent）⇒ 蓝「Send to driver」+ 橙字「Changed after sending — send again」。
 * 有没存的改动不让发（后端定稿的是已存的车）；失败红字照后端原话。
 * 只看的人（没有 dispatch.edit / manifests.edit）：不出键，只出状态字；没发过就整块不出。
 */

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

/** 今天「7:05 AM」，别的天「Dec 15, 7:05 AM」（洛杉矶）。 */
export function driverCopyWhen(iso: string | null | undefined): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return laToday(at) === laToday()
    ? CLOCK.format(at)
    : `${DAY.format(at)}, ${CLOCK.format(at)}`;
}

/** 「Sent to driver 7:05 AM by Annie」。 */
export function sentToDriverLine(s: DriverCopyBusStatus): string {
  const when = driverCopyWhen(s.sent_at);
  return `Sent to driver${when ? ` ${when}` : ""}${s.sent_by ? ` by ${s.sent_by}` : ""}`;
}

export const CHANGED_AFTER_SENDING = "Changed after sending — send again";

const BLUE =
  "inline-flex h-[30px] cursor-pointer items-center rounded-[8px] border border-[#3b82f6] bg-[#3b82f6] px-3 text-[13px] font-bold whitespace-nowrap text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-45";

export function DriverCopy({
  date,
  manifestId,
  busKey,
  busNumber,
  layout,
  status,
  statusError,
  blocked,
  readOnly,
  onSent,
  onUnauthorized,
}: {
  date: string;
  manifestId: number;
  busKey: string;
  busNumber: string;
  /** staff 拖过的 Canyon order（同打印页 ?layout=）；没拖过 / 超长 = undefined。GET 状态要带同一串。 */
  layout?: string;
  /** null = 这台车没发过；undefined = 状态还在读。 */
  status: DriverCopyBusStatus | null | undefined;
  /** 读状态失败的原话（读不到也能按 Send）。 */
  statusError: string | null;
  /** 页面上有没存的改动。 */
  blocked: boolean;
  readOnly: boolean;
  /** 发成功了：父层把这台车的状态换成后端回的这一份。 */
  onSent: (s: DriverCopyBusStatus) => void;
  onUnauthorized: () => void;
}) {
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "sending" }
    | { kind: "blocked" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });
  const sent = status?.sent_at ? status : null;
  const changed = !!sent && sent.changed_since_sent;
  const done = !!sent && !changed;
  const sending = state.kind === "sending";

  async function go() {
    if (sending) return;
    if (blocked) {
      setState({ kind: "blocked" });
      return;
    }
    setState({ kind: "sending" });
    try {
      const r = await sendDriverCopy(date, manifestId, busKey, layout);
      setState({ kind: "idle" });
      onSent({ ...r, bus_key: r.bus_key ?? busKey });
    } catch (e) {
      if (isStatus(e, 401)) onUnauthorized();
      setState({ kind: "error", message: describeError(e) });
    }
  }

  const stateName = changed ? "changed" : done ? "sent" : "new";
  const statusText = sent ? (
    <span data-driver-copy-sent className="font-bold text-[#14532d]">
      {sentToDriverLine(sent)}
    </span>
  ) : null;
  const changedText = changed ? (
    <span data-driver-copy-changed className="font-bold text-[#9a3412]">
      {CHANGED_AFTER_SENDING}
    </span>
  ) : null;

  if (readOnly) {
    if (!sent) return null;
    return (
      <span
        data-driver-copy={busKey || "one"}
        data-driver-copy-state={stateName}
        data-driver-copy-readonly
        className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] print:hidden"
      >
        {statusText}
        {changedText}
      </span>
    );
  }

  return (
    <span
      data-driver-copy={busKey || "one"}
      data-driver-copy-state={stateName}
      className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] print:hidden"
    >
      {status === undefined && !statusError ? null : done &&
        state.kind !== "error" ? null : (
        <button
          type="button"
          data-driver-copy-button
          aria-label={`Send to driver for Bus ${busNumber}`}
          disabled={sending}
          onClick={() => void go()}
          className={BLUE}
        >
          {sending ? "Sending…" : "Send to driver"}
        </button>
      )}
      {statusText}
      {changedText}
      {state.kind === "blocked" && blocked ? (
        <span role="alert" className="font-bold text-[#b91c1c]">
          Save your changes first. The driver gets the saved manifest.
        </span>
      ) : state.kind === "error" ? (
        <span role="alert" className="font-bold text-[#b91c1c]">
          Not sent: {state.message}
        </span>
      ) : statusError ? (
        <span role="alert" className="font-bold text-[#b91c1c]">
          Could not load driver status: {statusError}
        </span>
      ) : null}
    </span>
  );
}
