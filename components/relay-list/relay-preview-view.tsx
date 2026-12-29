"use client";

import "./relay-list.css";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";

import { HowToUse } from "@/components/ui/how-to-use";
import { ErrorBanner } from "@/components/ui/panel";
import { PageLink } from "@/components/ui/page-link";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  fetchRelayPreview,
  type RelayPreview,
  type RelayPreviewRound,
} from "@/lib/dispatch-api";
import { isYmd } from "@/lib/la-date";
import { hotelText, relayDates, tourText } from "@/lib/relay-list";
import { relaySummary, shortRoundName } from "@/lib/relay-preview-summary";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";

/**
 * Relay preview（Annie 2026-12-04「动手」，preview https://claude.ai/artifact/TxMM36Ja9bXDhVBHH9dCoU）：
 * Dispatch › Assign「Relay preview」新标签打开，地址 `?date=YYYY-MM-DD`。
 * 每一轮一张单，样子照正式 Relay list 的车单（relay-list.css：字体、7 列、换酒店空一行、Total Pax、底部色条），
 * 但不写司机、不写车号，抬头灰色（后端 round.color），写「PREVIEW · 轮名」免得被当成司机单。
 * 数据：Main manifest → relay-pull → GET /api/dispatch/relay-preview（后端排好酒店顺序）→ 只显示在这页；不存、不发。
 */

type ViewState =
  | { kind: "loading" }
  | { kind: "bad-link" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: RelayPreview };

/** 同 Relay list 页头的返回键。 */
const NAV_LINK =
  "inline-flex h-[28px] items-center gap-1.5 rounded-[8px] border border-[rgba(147,197,253,.35)] px-2.5 text-[12.5px] font-semibold text-[#93c5fd] no-underline hover:bg-white/[.07] max-sm:h-[26px] max-sm:rounded-[7px] max-sm:px-[9px] max-sm:text-[12.5px]";

/** 后端没给颜色时的灰（同 lib/relay-list 的 NO_TOUR_COLOR）。 */
const GREY = "#c8cdd3";

const HEAD = [
  "Time",
  "Hotel",
  "Qty",
  "Full Name",
  "Phone #",
  "Product",
  "Order #",
];

/** How to use（preview 原文）。 */
const HOW_TO = [
  "Relay preview shows the guests of each Morning Relay round grouped by hotel, before drivers and vans are set. Guests at a hotel that has no relay car yet are included. It is read-only: nothing here is sent or saved.",
  "It uses the saved Dispatch schedule. If you changed something on Assign, you will be asked to save first.",
  "Summary on top shows how many guests each hotel has in the 1st round and the 2nd round. It counts guests, not orders. A dash means no guests from that hotel in that round. Guests in Need a look are not counted. Summary is not printed.",
  "Hotels are listed from the earliest pickup. Inside a hotel, guests are sorted by pickup time, then by name.",
  "The bars at the bottom show which tour bus the guests go to, with the number of guests. Drivers and vans are not shown here; use the Relay List for the final sheets.",
  "Need a look lists guests that cannot be put under a hotel because their pickup time or hotel could not be read. Fix them, then reload this page.",
];

export function RelayPreviewView() {
  const [date, setDate] = useState<string | null>(null);
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const redirectingRef = useRef(false);

  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  useEffect(() => {
    const d = new URLSearchParams(window.location.search).get("date");
    if (!isYmd(d)) setView({ kind: "bad-link" });
    else setDate(d);
  }, []);

  useEffect(() => {
    if (!date) return;
    let alive = true;
    setView({ kind: "loading" });
    fetchRelayPreview(date)
      .then((data) => {
        if (alive) setView({ kind: "ready", data });
      })
      .catch((error: unknown) => {
        if (!alive) return;
        if (isStatus(error, 401)) redirectToLogin();
        else if (isStatus(error, 403)) setView({ kind: "forbidden" });
        else setView({ kind: "error", message: describeError(error) });
      });
    return () => {
      alive = false;
    };
  }, [date, reloadKey, redirectToLogin]);

  const backHref = date ? `/dispatch?date=${date}` : "/dispatch";

  return (
    <main className="mx-auto w-full max-w-[1180px] px-4 py-5 sm:px-6 print:max-w-none print:p-0">
      <div
        data-relay-preview-header
        className="rl-screen-only mb-4 flex flex-wrap items-center gap-3 max-sm:gap-x-2 max-sm:gap-y-2"
      >
        <PageLink href={backHref} className={NAV_LINK}>
          ‹ Dispatch
        </PageLink>
        <h1 className="m-0 text-[19px] font-bold text-white max-sm:text-[16px]">
          Relay preview
        </h1>
        {/* 同 Relay list 页头：说明一行摊开，手机上也不收进「i」。 */}
        <span
          data-relay-preview-about
          className="basis-full text-[11.5px] text-[#cbd5e1]"
        >
          Read-only. Shows which hotels each relay round picks up from, before
          drivers and vans are set. Nothing here is sent or saved.
        </span>
      </div>
      {view.kind === "loading" ? (
        <p className="text-[13px] text-[#94a3b8]">Loading…</p>
      ) : view.kind === "bad-link" ? (
        <p className="text-[13px] text-[#cbd5e1]">
          This link is missing the date. Open the Relay preview from Dispatch.
        </p>
      ) : view.kind === "forbidden" ? (
        <p className="text-[13px] text-[#cbd5e1]">
          You don&apos;t have access to Dispatch.
        </p>
      ) : view.kind === "error" ? (
        <ErrorBanner
          actionLabel="Retry"
          onAction={() => setReloadKey((k) => k + 1)}
        >
          Could not load the relay preview: {view.message}
        </ErrorBanner>
      ) : (
        <>
          <Summary
            rounds={view.data.rounds}
            dateShort={relayDates(view.data.run_date).short}
          />
          {/* A4 宽 210mm：手机上这一块自己左右滑，整页不晃（同 Relay list）。 */}
          <div className="overflow-x-auto print:overflow-visible">
            {view.data.rounds.map((r) => (
              <RoundSheet
                key={r.round}
                round={r}
                dateShort={relayDates(view.data.run_date).short}
              />
            ))}
            <NeedALook rounds={view.data.rounds} />
          </div>
          <div className="rl-screen-only">
            <HowToUse dark title="How to use — Relay preview" items={HOW_TO} />
          </div>
        </>
      )}
    </main>
  );
}

/**
 * 两轮各酒店几位客人（Annie 2026-12-28，算法见 lib/relay-preview-summary.ts）。样子照下面的单子（.rl-sheet），高度随内容；
 * 只在屏幕上，不印。放在可左右滑的框外面：手机上四列直接放得下。
 */
function Summary({
  rounds,
  dateShort,
}: {
  rounds: RelayPreviewRound[];
  dateShort: string;
}) {
  const { columns, rows, roundTotals, total, notCounted } =
    relaySummary(rounds);
  const color = rounds[0]?.color || GREY;
  const big = { fontSize: "var(--rl-car-total, 20px)" };
  return (
    <section
      data-relay-preview-summary
      className="rl-sheet rl-screen-only max-w-[210mm] [--rl-ph:0px] [--rl-pw:100%] max-sm:[--rl-car-head:18px] max-sm:[--rl-pad:12px]"
    >
      <div className="rl-head" style={{ background: color }}>
        <span>Summary</span>
        <span className="whitespace-nowrap">
          Service Date: &nbsp;{dateShort}
        </span>
      </div>
      <table className="mt-1.5 table-fixed">
        <thead>
          <tr>
            {["Hotel", ...columns, "Total"].map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length + 2}
                className="!font-normal !whitespace-normal text-[#555]"
              >
                No guests in these rounds.
              </td>
            </tr>
          ) : (
            <>
              {rows.map((r) => (
                <tr key={r.key} data-relay-summary-row={r.hotel}>
                  <td
                    className="[overflow-wrap:anywhere] !whitespace-normal"
                    style={{ background: color }}
                  >
                    {r.hotel}
                  </td>
                  {r.pax.map((n, i) => (
                    <td key={columns[i]}>{n ?? "—"}</td>
                  ))}
                  <td>{r.total}</td>
                </tr>
              ))}
              <tr data-relay-summary-total>
                <td style={big}>Total</td>
                {roundTotals.map((n, i) => (
                  <td key={columns[i]} style={big}>
                    {n}
                  </td>
                ))}
                <td style={big}>{total}</td>
              </tr>
            </>
          )}
        </tbody>
      </table>
      {notCounted.orders ? (
        <p
          data-relay-summary-look
          className="mt-2 text-[14px] font-bold text-[#8a5a00]"
        >
          Not counted:{" "}
          {notCounted.pax
            ? `${notCounted.pax} ${notCounted.pax === 1 ? "guest" : "guests"}`
            : `${notCounted.orders} ${notCounted.orders === 1 ? "order" : "orders"}`}{" "}
          in Need a look
        </p>
      ) : null}
    </section>
  );
}

/** 一轮一张：照正式车单（.rl-sheet / .rl-head / .rl-bar），抬头灰色、不写司机和车号。 */
function RoundSheet({
  round,
  dateShort,
}: {
  round: RelayPreviewRound;
  dateShort: string;
}) {
  const color = round.color || GREY;
  return (
    <section data-relay-preview-round={round.round} className="rl-sheet">
      <div className="rl-head" style={{ background: color }}>
        <span>
          PREVIEW · {round.name}
          {round.when ? (
            <span className="ml-2.5 text-[15px]">{round.when}</span>
          ) : null}
        </span>
        <span className="whitespace-nowrap">
          Service Date: &nbsp;{dateShort}
        </span>
      </div>
      <table className="mt-1.5">
        <thead>
          <tr>
            {HEAD.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {round.hotels.length === 0 ? (
            <tr>
              <td colSpan={7} className="!font-normal text-[#555]">
                No guests in this round.
              </td>
            </tr>
          ) : (
            round.hotels.map((h, i) => (
              <Fragment key={`${h.location_id ?? h.hotel}-${i}`}>
                {i > 0 ? (
                  <tr>
                    <td className="rl-gap" colSpan={7} />
                  </tr>
                ) : null}
                {h.guests.map((g) => (
                  <tr
                    key={g.id}
                    data-relay-row={g.order_number}
                    data-relay-hotel={h.hotel_short || h.hotel}
                  >
                    <td>{g.pickup_time}</td>
                    <td style={{ background: color }}>{hotelText(g)}</td>
                    <td>{g.pax ?? ""}</td>
                    <td>{g.name}</td>
                    <td>{g.phone ?? ""}</td>
                    <td>{tourText(g)}</td>
                    <td>{g.order_number}</td>
                  </tr>
                ))}
              </Fragment>
            ))
          )}
          {round.hotels.length ? (
            <>
              <tr>
                <td className="rl-gap" colSpan={7} />
              </tr>
              <tr>
                <td
                  colSpan={2}
                  className="!text-right"
                  style={{ fontSize: "var(--rl-car-total, 20px)" }}
                >
                  Total Pax
                </td>
                <td
                  data-relay-total-pax
                  style={{ fontSize: "var(--rl-car-total, 20px)" }}
                >
                  {round.pax}
                </td>
                <td colSpan={4} className="!border-0" />
              </tr>
            </>
          ) : null}
        </tbody>
      </table>
      {round.bus_bars.length ? (
        <div className="mt-5">
          {round.bus_bars.map((b, i) => (
            <div
              key={`${b.text}-${i}`}
              data-relay-bus
              className="rl-bar"
              style={b.color ? { background: b.color } : undefined}
            >
              {b.text} · {b.pax} pax
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** 两轮的 Need a look 合成一块（带轮名）：只在屏幕上，不印（同 Relay list 的 Not on any relay car yet）。 */
function NeedALook({ rounds }: { rounds: RelayPreviewRound[] }) {
  const rows = rounds.flatMap((r) =>
    r.need_a_look.map((g) => ({
      g,
      round: shortRoundName(r.name),
      key: `${r.round}-${g.id}`,
    })),
  );
  if (!rows.length) return null;
  const pax = rows.reduce((s, { g }) => s + (g.pax ?? 0), 0);
  return (
    <section
      data-relay-preview-look
      className="rl-screen-only mx-auto mb-6 w-full max-w-[210mm] overflow-hidden rounded-[10px] bg-paper text-[#111]"
    >
      <div className="border-b border-black/10 px-4 py-2.5 text-[14px] font-bold text-[#8a5a00]">
        Need a look — {rows.length} {rows.length === 1 ? "order" : "orders"},{" "}
        {pax} pax
        <span className="ml-2 text-[12px] font-normal text-[#1a1a1a]">
          Not on the sheets above. Fix the pickup time or hotel, then reload
          this page.
        </span>
      </div>
      <div className="rl-scroll">
        <table className="w-full border-collapse text-[12.5px]">
          <thead>
            <tr className="bg-[#f1f5f9] text-left">
              {[
                "Round",
                "Time",
                "Hotel",
                "Qty",
                "Name",
                "Tour",
                "Order #",
                "Why",
              ].map((h) => (
                <th
                  key={h}
                  className="border-b border-black/10 px-2.5 py-1.5 font-semibold"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ g, round, key }) => (
              <tr
                key={key}
                data-relay-look-row={g.order_number}
                className="border-b border-black/[.06]"
              >
                <td className="px-2.5 py-1.5">{round}</td>
                <td className="px-2.5 py-1.5">{g.pickup_time}</td>
                <td className="px-2.5 py-1.5">{hotelText(g)}</td>
                <td className="px-2.5 py-1.5">{g.pax ?? ""}</td>
                <td className="px-2.5 py-1.5">{g.name}</td>
                <td className="px-2.5 py-1.5">{tourText(g)}</td>
                <td className="px-2.5 py-1.5">{g.order_number}</td>
                <td className="px-2.5 py-1.5 text-[#8a5a00]">{g.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
