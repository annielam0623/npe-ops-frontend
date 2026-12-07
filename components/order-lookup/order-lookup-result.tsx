"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

import { FarmOutViewCard } from "@/components/farm-out/farm-out-view-card";
import {
  formatCheckinTime,
  formatGuestViewed,
  formatYmd,
  smsStatusOf,
  emailStatusOf,
} from "@/components/morning-tracking/config";
import {
  emailLabel as ticketsEmail,
  formatSubmitted,
  productLabel,
  smsLabel as ticketsSms,
} from "@/components/tickets-tracking/config";
import {
  displayName,
  emailLabel as tourEmail,
  mtlvCells,
  smsLabel as tourSms,
} from "@/components/tour-tracking/config";
import { HowToUse } from "@/components/ui/how-to-use";
import { PageLink } from "@/components/ui/page-link";
import { usePhoneCollapse } from "@/components/ui/phone";
import { ManifestLinks } from "./manifest-links";
import {
  ChangeLine,
  ChatHistoryBlock,
  sendsOf,
  useOrderLifecycle,
} from "./lifecycle";
import { describeError, isStatus } from "@/lib/api-errors";
import { isInbound } from "@/lib/channels";
import {
  allChanges,
  bookedAt,
  type ChangeEntry,
  CHANGES_SHOWN,
  dayOfTourFor,
  LIFECYCLE_FRAME,
  CHAT_HOW_TO,
  LIFECYCLE_HOW_TO,
  sentFor,
  liveFor,
  LUNCH_NOT_IN_BUS,
  lunchPick,
  markText,
  markTone,
  meaningfulChanges,
  receivedAt,
  type SendModule,
  sentSub,
  tourEndedFor,
  vanAtHotel,
} from "@/lib/order-lifecycle";
import {
  isSameOrder,
  type LaneResult,
  lookupOrder,
  type OrderLookup as LookupResult,
  searchOrders,
} from "@/lib/order-lookup-api";
import { usePermissions } from "@/lib/staff-permissions";
import { cn } from "@/lib/utils";
import type {
  TrackingMark,
  MorningTrackingRow,
  OrderDetail,
  OrderMirror,
  OrderRow,
  TicketsTrackingRow,
  TourTrackingRow,
} from "@/types";
import { MirrorLinks } from "@/components/orders/mirror-links";
import { matchedOtherPhone, visibleOtherPhone } from "@/lib/other-phone";

/** 一次搜出来的几张单（按单号 / 姓名 / 电话）。 */
interface Matches {
  query: string;
  orders: OrderRow[];
  /** 最近 200 条以外还有。 */
  more: boolean;
}

type State =
  | { kind: "idle" }
  | { kind: "loading"; query: string }
  | { kind: "not-found"; query: string }
  | { kind: "error"; message: string }
  | { kind: "list"; matches: Matches }
  /**
   * back：从搜出来的名单点进来的，可以回到名单。agentRef：这单是靠 agent reference 对上的（置顶 75），顶上写一条蓝框。
   */
  | {
      kind: "ready";
      result: LookupResult;
      back?: Matches;
      agentRef?: string;
      /** 搜索那一行带的 Mirror（订单详情没带时用）。 */
      mirror?: OrderMirror[];
      /**
       * tg-pack-full（契约第 3 条）：打开的是配上 Rezdy 单的 TripGuru 单 ⇒ 那几张 Rezdy 单的卡排在前面，TripGuru 卡在后面。
       */
      paired?: LookupResult[];
    };

/** 置顶 75：这一行是靠 agent reference 对上的 ⇒ 号码（后端没给就用输入的）；否则 undefined。 */
function agentRefOf(o: OrderRow, query: string): string | undefined {
  return o.matched_agent_ref === true
    ? o.reseller_reference && o.reseller_reference !== "—"
      ? o.reseller_reference
      : query
    : undefined;
}

/** 深色底上的字色（整站外框是深色，tracking 页的浅底配色在这里看不清）。 */
type Tone = "good" | "warn" | "bad" | "info" | "purple" | "muted" | "plain";
const TONE_CLASS: Record<Tone, string> = {
  good: "text-[#4ade80]",
  warn: "text-[#fbbf24]",
  bad: "text-[#f87171]",
  info: "text-[#60a5fa]",
  purple: "text-[#a78bfa]",
  muted: "text-white/45",
  plain: "text-[#f8fafc]",
};

/**
 * 订单查询（Annie 2026-10-14）：输入单号、客人姓名或电话之一 → 只有一张单（或单号完全对上）直接打开：订单详情 + 这单在三个 Tracking 页上的现状；
 * 好几张单先列出来让 staff 点一张。只读；改状态、回消息都去对应的 Tracking 页（每块右上角的链接，带日期和单号）。输入框在整站顶栏（top-order-search.tsx）。
 */
export type LookupState = State;

export function useOrderLookup(onUnauthorized: () => void) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const controllerRef = useRef<AbortController | null>(null);
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;

  useEffect(() => () => controllerRef.current?.abort(), []);

  /** 起一次请求：前一次没回来的作废；401 跳登录，其余写原因。 */
  async function run(
    query: string,
    work: (signal: AbortSignal) => Promise<State>,
  ) {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ kind: "loading", query });
    try {
      const next = await work(controller.signal);
      if (!controller.signal.aborted) setState(next);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isStatus(error, 401)) {
        onUnauthorizedRef.current();
        return;
      }
      setState({ kind: "error", message: describeError(error) });
    }
  }

  async function open(
    orderNumber: string,
    signal: AbortSignal,
    back?: Matches,
    agentRef?: string,
    mirror?: OrderMirror[],
  ): Promise<State> {
    const result = await lookupOrder(orderNumber, signal);
    if (!result) return { kind: "not-found", query: orderNumber };
    const counted =
      result.order.source === "tripguru" ? (result.order.counted_as ?? []) : [];
    // 配上的 Rezdy 单一张张查（查不到的跳过，不挡 TripGuru 卡）。
    const paired = (
      await Promise.all(
        counted.map((n) => lookupOrder(n, signal).catch(() => null)),
      )
    ).filter((r): r is LookupResult => r !== null);
    return { kind: "ready", result, back, agentRef, mirror, paired };
  }

  function search(input: string) {
    const query = input.trim();
    if (!query) return;
    void run(query, async (signal) => {
      const { orders, more } = await searchOrders(query, signal);
      const exact = orders.find((o) => isSameOrder(o.order_number, query));
      if (exact)
        return open(
          exact.order_number,
          signal,
          undefined,
          undefined,
          exact.mirror,
        );
      // tg-both-numbers：带出来的同一单另一个号不算「几张对得上」；直接对上的只有一张 ⇒ 照旧直接打开
      // （TripGuru 单的卡会带上配对的 Rezdy 卡，Rezdy 单的卡有 Mirror 格）。
      const direct = orders.filter((o) => o.matched_by_mirror !== true);
      if (direct.length === 1)
        return open(
          direct[0].order_number,
          signal,
          undefined,
          agentRefOf(direct[0], query),
          direct[0].mirror,
        );
      // 列表里没有的单号（极少）：照旧按单号直接查一次。
      if (orders.length === 0) return open(query, signal);
      return { kind: "list", matches: { query, orders, more } };
    });
  }

  /** 从名单里点一张。 */
  function pick(orderNumber: string, back: Matches) {
    const row = back.orders.find((o) => o.order_number === orderNumber);
    const ref = row ? agentRefOf(row, back.query) : undefined;
    void run(orderNumber, (signal) =>
      open(orderNumber, signal, back, ref, row?.mirror),
    );
  }

  function backTo(matches: Matches) {
    controllerRef.current?.abort();
    setState({ kind: "list", matches });
  }

  function clear() {
    controllerRef.current?.abort();
    setState({ kind: "idle" });
  }

  return { state, search, pick, backTo, clear };
}

export function LookupBody({
  state,
  onPick,
  onBack,
}: {
  state: State;
  onPick: (orderNumber: string, back: Matches) => void;
  onBack: (matches: Matches) => void;
}) {
  // 置顶 75（定 B）：能看 agent 的人才能按 agent reference 搜，提示句才提。
  const seeAgent = usePermissions().canSeeMoney;
  switch (state.kind) {
    case "idle":
      return null;
    case "loading":
      return <Note>Looking up {state.query}…</Note>;
    case "not-found":
      return (
        <Note tone="warn">
          No order matches “{state.query}”. Try the order # (Rezdy or CHD), the
          guest’s name
          {seeAgent ? ", phone number or agent reference" : " or phone number"}.
        </Note>
      );
    case "error":
      return <Note tone="bad">Lookup failed: {state.message}</Note>;
    case "list":
      return <MatchList matches={state.matches} onPick={onPick} />;
    case "ready":
      return (
        <>
          {state.back ? (
            <button
              type="button"
              data-back-to-list
              onClick={() => onBack(state.back!)}
              className="mb-3 text-[12.5px] font-semibold text-white/65 hover:text-white"
            >
              ← Back to {state.back.orders.length} matches for “
              {state.back.query}”
            </button>
          ) : null}
          {state.agentRef ? (
            <p
              data-found-by-agent-ref
              className="mb-2.5 rounded-[8px] border border-[rgba(147,197,253,.25)] bg-[rgba(147,197,253,.08)] px-2.5 py-1.5 text-[12.5px] text-[#93c5fd]"
            >
              Found by agent reference: {state.agentRef}
            </p>
          ) : null}
          {state.paired?.map((r) => (
            <div
              key={r.order.order_number}
              data-lookup-paired={r.order.order_number}
              className="mb-4 border-b border-white/10 pb-4"
            >
              <LookupResultView result={r} />
            </div>
          ))}
          <LookupResultView result={state.result} rowMirror={state.mirror} />
        </>
      );
  }
}

/** 好几张单对得上：列出来，点一行打开那一张。新的在前（同 Orders 页的排序）。 */
function MatchList({
  matches,
  onPick,
}: {
  matches: Matches;
  onPick: (orderNumber: string, back: Matches) => void;
}) {
  const { query, orders, more } = matches;
  const withMirror = orders.some((o) => o.mirror !== undefined);
  return (
    <div data-match-list>
      <p className="mb-2 text-[13px] text-white/70">
        {orders.length} orders match “{query}”. Click one to see it.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-white/10 text-[11px] tracking-[.05em] text-white/45 uppercase">
              {[
                "Order #",
                "Guest",
                "Phone",
                "Product",
                "Tour date",
                "Status",
                // Mirror：另一个渠道的孪生单（后端有这个键才出）。
                ...(withMirror ? ["Mirror"] : []),
              ].map((h) => (
                <th key={h} className="px-2 py-1.5 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr
                key={o.order_number}
                data-match={o.order_number}
                tabIndex={0}
                onClick={() => onPick(o.order_number, matches)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") onPick(o.order_number, matches);
                }}
                className="cursor-pointer border-b border-white/[.06] hover:bg-white/[.05] focus-visible:bg-white/[.05] focus-visible:outline-none"
              >
                <td className="px-2 py-2 font-semibold whitespace-nowrap">
                  {o.order_number}
                  {o.matched_agent_ref ? (
                    <span
                      data-matched-agent-ref
                      className="mt-0.5 block text-[11.5px] font-medium text-[#93c5fd]"
                    >
                      Matched by agent reference: {agentRefOf(o, query)}
                    </span>
                  ) : null}
                  {/* G405：靠第二个号码对上的（主号码没对上）；只差 +1 的不算（G421）。 */}
                  {matchedOtherPhone(o, query) ? (
                    <span
                      data-matched-other-phone
                      className="mt-0.5 block text-[11.5px] font-medium text-[#93c5fd]"
                    >
                      Matched by other phone: {matchedOtherPhone(o, query)}
                    </span>
                  ) : null}
                </td>
                <td className="px-2 py-2">{o.name}</td>
                <td className="px-2 py-2 whitespace-nowrap text-white/75">
                  {o.phone}
                </td>
                <td className="px-2 py-2 text-white/75">{o.product_name}</td>
                <td className="px-2 py-2 whitespace-nowrap text-white/75">
                  {o.tour_date}
                </td>
                <td
                  className={cn(
                    "px-2 py-2 font-semibold whitespace-nowrap",
                    orderStatusTone(o.status),
                  )}
                >
                  {o.status}
                </td>
                {withMirror ? (
                  <td className="px-2 py-2" data-mirror-cell>
                    <MirrorLinks mirror={o.mirror} dark />
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more ? (
        <p className="mt-2 text-[12px] text-[#fbbf24]">
          Showing the most recent matches only. Type more of the name or number
          to narrow it down.
        </p>
      ) : null}
    </div>
  );
}

function Note({
  children,
  tone = "muted",
}: {
  children: ReactNode;
  tone?: Tone;
}) {
  return (
    <p className={cn("text-[13px]", TONE_CLASS[tone])} data-lookup-note>
      {children}
    </p>
  );
}

// ── 结果 ────────────────────────────────────────────────────────────────────

function LookupResultView({
  result,
  rowMirror,
}: {
  result: LookupResult;
  /** 搜索那一行带的 Mirror（订单详情没带时用）。 */
  rowMirror?: OrderMirror[];
}) {
  const { order, date } = result;
  const mirror = order.mirror ?? rowMirror;
  // partner：不看代理商、不碰 Farm out（Annie 2026-10-27）。
  const perms = usePermissions();
  const partner = perms.partnerView;
  const on = order.order_number;
  // 订单生命周期（Annie 2026-11-18 排法 A + 框 1）：开关 order_lifecycle 看得到才有新格子和蓝框；partner 一律不出。
  const lifecycle = useOrderLifecycle(on);
  const life = lifecycle.on && !partner;
  const canChat = life && perms.canMessages("messages.view");
  const sends = sendsOf(lifecycle.sends);
  const sendsLoading = lifecycle.sends === null;
  const changes = life ? meaningfulChanges(order) : [];
  const frame = life ? LIFECYCLE_FRAME : "border-white/10";
  const day = life ? dayOfTourFor(order, date) : null;
  const sentFact = (module: SendModule, label: string) => {
    const s = sentFor(order, sends, module, date);
    return (
      <Fact
        label={label}
        tone={s ? "plain" : "muted"}
        sub={s ? sentSub(s) || undefined : undefined}
      >
        {s ? s.at : sendsLoading ? "…" : "Not sent"}
      </Fact>
    );
  };
  const markFact = (label: string, mark: TrackingMark | null) => {
    if (!mark)
      return (
        <Fact label={label} tone="muted">
          —
        </Fact>
      );
    const t = markText(mark);
    const tone = markTone(mark);
    return (
      <Fact label={label} tone={tone} sub={t.sub || undefined}>
        {t.main}
      </Fact>
    );
  };
  const driver = [
    order.ops.driver,
    order.ops.vehicle_no && `Bus ${order.ops.vehicle_no}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const pickup = [order.product.pickup_time, order.product.pickup_location]
    .filter(Boolean)
    .join(" · ");

  const lanes = [result.tour, result.tickets, result.morning];
  const found = lanes.some((l) => l?.kind === "ok" && l.rows.length > 0);
  const anyError = lanes.some((l) => l?.kind === "error");

  return (
    <div className="grid gap-3.5" data-lookup-result>
      {/* 订单 */}
      <div
        className={cn("rounded-[12px] border bg-white/[.025] px-4 py-3", frame)}
        data-lookup-block="order"
      >
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span
            className="text-[16px] font-bold tracking-[.01em]"
            data-lookup-order
          >
            {on}
          </span>
          <span
            className={cn(
              "text-[13px] font-semibold",
              orderStatusTone(order.status),
            )}
          >
            {order.status}
          </span>
          <span className="text-[13px] text-white/70">
            {order.product.name || order.product.code || "—"}
          </span>
          <PageLink
            href={`/orders/${encodeURIComponent(on)}`}
            className="ml-auto text-[12.5px] font-semibold text-white/60 hover:text-white"
          >
            Order details →
          </PageLink>
        </div>
        <dl className="mt-2.5 grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-5 gap-y-2 text-[13px]">
          <Field label="Tour date">
            {[
              date ? usDate(date) : order.product.tour_date,
              order.product.tour_time,
            ]
              .filter((v) => v && v !== "—")
              .join(" · ") || "—"}
          </Field>
          <Field label="Guest">{order.guest.name || "—"}</Field>
          <Field label="Pax">{order.guest.pax ?? "—"}</Field>
          <Field label="Phone">{order.guest.phone || "—"}</Field>
          {/* G405：这单有第二个号码才出；只差 +1 的不出（G421）。 */}
          {visibleOtherPhone(order.guest.phone, order.guest.other_phone) ? (
            <Field label="Other phone">
              <span data-lookup-other-phone>
                {visibleOtherPhone(order.guest.phone, order.guest.other_phone)}
              </span>
            </Field>
          ) : null}
          <Field label="Email">{order.guest.email || "—"}</Field>
          <Field label="Pickup">{pickup || "—"}</Field>
          <Field label="Driver / bus">{driver || "—"}</Field>
          <Field label="Confirmation #">
            {order.ops.confirmation_no || "—"}
          </Field>
          {/* Mirror：另一个渠道的孪生单（后端有这个键才出）。 */}
          {mirror !== undefined ? (
            <Field label="Mirror">
              <MirrorLinks mirror={mirror} dark />
            </Field>
          ) : null}
          {/* partner 不看代理商（Agent & Commission 对 partner 不出，Annie 2026-10-27 N2 B）；没勾 orders.money_view 也不看（题 8）。 */}
          {partner || !perms.canSeeMoney ? null : (
            <Field label="Agent">{order.ops.agent_name || "—"}</Field>
          )}
          {life ? (
            <>
              <Field
                label="Booked"
                sub={bookedAt(order) ? "In Rezdy" : undefined}
              >
                {bookedAt(order) ?? "—"}
              </Field>
              <Field
                label="Received"
                sub={receivedAt(order) ? "In Order List" : undefined}
              >
                {receivedAt(order) ?? "—"}
              </Field>
              <Field label="Changes" tone={changes.length ? "warn" : "muted"}>
                {changes.length ? `${changes.length} — see below` : "None"}
              </Field>
            </>
          ) : null}
        </dl>
        <ManifestLinks
          order={order}
          className="mt-3 border-t border-white/[.08] pt-2.5"
        />
        {order.farm_out_view && !partner ? (
          <div className="mt-3">
            <FarmOutViewCard
              farmOutView={order.farm_out_view}
              ourPickup={pickup || "—"}
            />
          </div>
        ) : null}
        {order.product.item_count > 1 && (
          <p className="mt-2 text-[12px] text-[#fbbf24]">
            This order has {order.product.item_count} products; the date above
            is the first one, and tracking below is for that date only.
          </p>
        )}
      </div>

      {life && changes.length ? (
        <ChangesBlock order={order} changes={changes} frame={frame} />
      ) : null}

      {/* 运营状态 */}
      {!date ? (
        <Note tone="warn">
          This order has no tour date, so it can’t be matched to a tracking
          list.
        </Note>
      ) : (
        <>
          {result.tour && (
            <LaneBlock
              title="Tour Confirmation"
              href={trackHref("/tour-confirmation/tracking", date, on)}
              chatHref={
                canChat
                  ? chatHref("/tour-confirmation/tracking", date, on)
                  : undefined
              }
              lane={result.tour}
              frame={frame}
              render={(r) => (
                <TourStatus
                  row={r}
                  lead={life ? sentFact("tour_confirmation", "Sent") : null}
                  lunch={
                    life ? <LunchPickFacts order={order} date={date} /> : null
                  }
                  tail={life ? sentFact("last_minute", "Last Minute") : null}
                />
              )}
            />
          )}
          {result.tickets && (
            <LaneBlock
              title="Ticket Reminder"
              href={trackHref("/tickets-reminder/tracking", date, on)}
              chatHref={
                canChat
                  ? chatHref("/tickets-reminder/tracking", date, on)
                  : undefined
              }
              lane={result.tickets}
              frame={frame}
              render={(r) => (
                <TicketsStatus
                  row={r}
                  lead={life ? sentFact("tickets_reminder", "Sent") : null}
                  tail={
                    life && r.contact_changed ? (
                      <Fact
                        label="Contact changed"
                        tone="warn"
                        sub="After the reminder was sent. Send it again from Main manifest."
                      >
                        Yes
                      </Fact>
                    ) : null
                  }
                />
              )}
            />
          )}
          {result.morning && (
            <LaneBlock
              title="Morning Pickup"
              href={trackHref("/morning-pickup/tracking", date, on)}
              chatHref={
                canChat
                  ? chatHref("/morning-pickup/tracking", date, on)
                  : undefined
              }
              lane={result.morning}
              frame={frame}
              render={(r) => (
                <MorningStatus
                  row={r}
                  lead={
                    life ? sentFact("morning_pickup", "Reminder sent") : null
                  }
                  tail={
                    life ? (
                      <>
                        {/* 按单的 live_by_day 优先（bf 合同草稿），没有就用当天 Morning Tracking 行（Annie b 同意）。 */}
                        {(() => {
                          const live = liveFor(order, date);
                          const van = live
                            ? vanAtHotel(live.arrived_at, live.left_at)
                            : vanAtHotel(r.arrived_at, r.left_at);
                          return (
                            <Fact
                              label="Van at hotel"
                              tone={van ? "plain" : "muted"}
                            >
                              {van ?? "—"}
                            </Fact>
                          );
                        })()}
                        {markFact("Relay", day?.relay_mark ?? null)}
                        {markFact("Bus", day?.bus_mark ?? null)}
                        {/* ⑦ G360：按单 live_by_day 的回程到站；没有 / 旧后端 ⇒「—」。 */}
                        {(() => {
                          const ended = tourEndedFor(order);
                          return (
                            <Fact
                              label="Tour ended"
                              tone={ended ? "plain" : "muted"}
                            >
                              {ended ?? "—"}
                            </Fact>
                          );
                        })()}
                      </>
                    ) : null
                  }
                />
              )}
            />
          )}
          {!found && !anyError && (
            <Note>
              Not on any tracking list for {formatYmd(date)} yet — nothing has
              been sent or uploaded for this order.
            </Note>
          )}
        </>
      )}
      {/* Chat history（C1 C / C4 A）：最下面、How to use 上面；跟生命周期开关走 + 要有 messages.view。 */}
      {canChat ? (
        <ChatHistoryBlock notes={order.booking_notes ?? []} frame={frame} />
      ) : null}
      {/* 题 6 A：How to use 6 条原文，放最底（手机版规则同）。 */}
      {life ? (
        <HowToUse
          dark
          title="How to use — Order lookup"
          items={[...LIFECYCLE_HOW_TO, ...(canChat ? [CHAT_HOW_TO] : [])]}
        />
      ) : null}
    </div>
  );
}

/** "2026-10-21" → "10/21/2026"（同订单详情接口的写法；老单库里存的是 YYYY-MM-DD 字符串）。 */
function usDate(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  return `${m}/${d}/${y}`;
}

function trackHref(path: string, date: string, orderNumber: string): string {
  return `${path}?date=${date}&q=${encodeURIComponent(orderNumber)}`;
}

/** 「Open chat →」：同一个 Tracking 页，多带 chat=单号 ⇒ 页面直接打开这单的对话框（lib/open-chat-param）。 */
function chatHref(path: string, date: string, orderNumber: string): string {
  return `${trackHref(path, date, orderNumber)}&chat=${encodeURIComponent(orderNumber)}`;
}

function orderStatusTone(status: string): string {
  const s = status.toLowerCase();
  if (s.startsWith("cancel")) return TONE_CLASS.bad;
  if (s.startsWith("confirm")) return TONE_CLASS.good;
  return TONE_CLASS.warn;
}

function Field({
  label,
  tone,
  sub,
  children,
}: {
  label: string;
  tone?: Tone;
  /** 第二行灰字（生命周期：In Rezdy / by veronica 等）。 */
  sub?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0" data-field={label}>
      <dt className="text-[10.5px] font-semibold tracking-[.05em] text-white/40 uppercase">
        {label}
      </dt>
      <dd
        className={cn(
          "[overflow-wrap:anywhere] text-white/85",
          tone && TONE_CLASS[tone],
        )}
      >
        {children}
        {sub ? <SubLine>{sub}</SubLine> : null}
      </dd>
    </div>
  );
}

/**
 * 第 4 件（Annie 2026-11-19「全部动手」，B1 A + B2 B）：客人选的餐 + Bus Manifest 的餐两格并排，取代原来那格 Lunch 和 Restaurant；
 * 两份不一样（不算没午餐 / 导游改过 / 客人那份空）⇒ 客人那格下面橙字。
 */
function LunchPickFacts({
  order,
  date,
}: {
  order: OrderDetail;
  date: string | null;
}) {
  const pick = lunchPick(order, date);
  return (
    <>
      <Fact
        label="Guest's lunch pick"
        tone={pick.guest ? "plain" : "muted"}
        sub={
          pick.guest?.at || pick.mismatch ? (
            <>
              {pick.guest?.at}
              {pick.mismatch ? (
                <span
                  data-lunch-mismatch
                  className="block font-semibold text-[#fb923c]"
                >
                  {LUNCH_NOT_IN_BUS}
                </span>
              ) : null}
            </>
          ) : undefined
        }
      >
        {pick.guest?.text ?? "—"}
      </Fact>
      <Fact
        label="Bus manifest lunch"
        tone={pick.bus?.has_lunch ? "plain" : "muted"}
        sub={
          pick.bus?.restaurant
            ? `Restaurant: ${pick.bus.restaurant}`
            : undefined
        }
      >
        {pick.bus?.text ?? "—"}
      </Fact>
    </>
  );
}

function SubLine({ children }: { children: ReactNode }) {
  return (
    <span className="block text-[11.5px] font-normal text-white/45">
      {children}
    </span>
  );
}

/** 生命周期的 Changes 块（题 2 A）：有意义的改动列 3 条，右上 Show all N（全部记录，含系统记录）。 */
function ChangesBlock({
  order,
  changes,
  frame,
}: {
  order: OrderDetail;
  changes: ChangeEntry[];
  frame: string;
}) {
  const [all, setAll] = useState(false);
  const collapse = usePhoneCollapse();
  const everything = allChanges(order);
  const shown = all ? everything : changes.slice(0, CHANGES_SHOWN);
  const canMore = !all && everything.length > shown.length;
  // Annie 2026-11-18「但凡可以展开的页面一定要能折叠」：展开后键变 Show less，点了回到最近 3 条。
  const canLess =
    all && everything.length > Math.min(changes.length, CHANGES_SHOWN);
  return (
    <div
      className={cn("rounded-[12px] border bg-white/[.025] px-4 py-3", frame)}
      data-lookup-block="changes"
    >
      <div className="flex items-baseline gap-3">
        <button
          type="button"
          onClick={collapse.toggle}
          className="flex items-baseline gap-2 text-left text-[13.5px] font-semibold"
        >
          Changes
          <span className="text-[12.5px] font-semibold text-[#fbbf24] sm:hidden">
            {changes.length}
          </span>
        </button>
        {canMore ? (
          <button
            type="button"
            data-changes-all
            onClick={() => {
              setAll(true);
              collapse.setOpen(true);
            }}
            className="ml-auto cursor-pointer text-[12.5px] font-semibold text-white/60 hover:text-white"
          >
            Show all {everything.length} ▾
          </button>
        ) : canLess ? (
          <button
            type="button"
            data-changes-less
            onClick={() => setAll(false)}
            className="ml-auto cursor-pointer text-[12.5px] font-semibold text-white/60 hover:text-white"
          >
            Show less ▴
          </button>
        ) : (
          <span className="ml-auto" />
        )}
        {collapse.caret}
      </div>
      <ul className={cn("mt-2 grid gap-1.5", collapse.hide)}>
        {shown.map((c) => (
          <ChangeLine key={c.id} c={c} />
        ))}
      </ul>
    </div>
  );
}

/** 一条线（Tour / Tickets / Morning）：这天表里没有这单就只写一行灰字，不占大块。 */
function LaneBlock<Row extends { id: number }>({
  title,
  href,
  lane,
  frame,
  chatHref: chatLink,
  render,
}: {
  title: string;
  href: string;
  lane: LaneResult<Row>;
  /** 外框颜色（框 1：生命周期开着时蓝框）。 */
  frame: string;
  /** Chat history 的「Open chat →」（C1 C）；没有 = 不出。 */
  chatHref?: string;
  render: (row: Row) => ReactNode;
}) {
  if (lane.kind === "ok" && lane.rows.length === 0) {
    return (
      <p className="text-[12.5px] text-white/40" data-lane={title}>
        {title}: not on this day’s list.
      </p>
    );
  }
  return (
    <div
      className={cn("rounded-[12px] border bg-white/[.025] px-4 py-3", frame)}
      data-lane={title}
    >
      <div className="mb-2 flex items-baseline gap-3">
        <h3 className="text-[13.5px] font-semibold">{title}</h3>
        {chatLink && lane.kind === "ok" ? (
          <PageLink
            href={chatLink}
            data-open-chat
            className="ml-auto text-[12.5px] font-semibold text-white/60 hover:text-white"
          >
            Open chat →
          </PageLink>
        ) : null}
        <PageLink
          href={href}
          className={cn(
            "text-[12.5px] font-semibold text-white/60 hover:text-white",
            !(chatLink && lane.kind === "ok") && "ml-auto",
          )}
        >
          Open tracking →
        </PageLink>
      </div>
      {lane.kind === "error" ? (
        <p className="text-[13px] text-[#f87171]">
          Couldn’t load this tracking list: {lane.message}
        </p>
      ) : (
        <div className="grid gap-3">
          {lane.rows.map((row) => (
            <div key={row.id}>{render(row)}</div>
          ))}
        </div>
      )}
    </div>
  );
}

function Facts({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-x-5 gap-y-2 text-[13px]">
      {children}
    </dl>
  );
}

function Fact({
  label,
  tone = "plain",
  wide = false,
  sub,
  children,
}: {
  label: string;
  tone?: Tone;
  /** 占满一整行（长地址）。 */
  wide?: boolean;
  /** 第二行灰字（生命周期：by veronica / Jane D. · Bus 3001 等）。 */
  sub?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0", wide && "col-span-full")} data-fact={label}>
      <dt className="text-[10.5px] font-semibold tracking-[.05em] text-white/40 uppercase">
        {label}
      </dt>
      <dd
        className={cn("font-medium [overflow-wrap:anywhere]", TONE_CLASS[tone])}
      >
        {children}
        {sub ? <SubLine>{sub}</SubLine> : null}
      </dd>
    </div>
  );
}

const deliveryTone = (tone: string): Tone =>
  tone === "good"
    ? "good"
    : tone === "bad"
      ? "bad"
      : tone === "none"
        ? "muted"
        : "plain";

// ── Tour Confirmation ──

const TOUR_STATUS: Record<string, { label: string; tone: Tone }> = {
  yes: { label: "YES", tone: "good" },
  modify_req: { label: "Modify requested", tone: "warn" },
  modified: { label: "Modified", tone: "purple" },
  pending: { label: "Pending (no reply yet)", tone: "info" },
  cancel: { label: "Cancel", tone: "bad" },
};

function TourStatus({
  row,
  lead = null,
  lunch: lunchCells = null,
  tail = null,
}: {
  row: TourTrackingRow;
  /** 生命周期加在最前面的格子（Sent / Reminder sent）。 */
  lead?: ReactNode;
  /** 生命周期开着时取代原来那格 Lunch（第 4 件：Guest's lunch pick + Bus manifest lunch）。 */
  lunch?: ReactNode;
  /** 生命周期加在最后的格子。 */
  tail?: ReactNode;
}) {
  const status = row.confirmation_status || "pending";
  const s = TOUR_STATUS[status] ?? { label: status, tone: "plain" as Tone };
  const sms = tourSms(row.sms_status);
  const email = tourEmail(row);
  const lunch = row.lunch_turkey + row.lunch_veggie + row.lunch_beef;
  const mtlv = mtlvCells(row);
  return (
    <>
      <Facts>
        {lead}
        <Fact label="Guest reply" tone={s.tone}>
          {s.label}
        </Fact>
        <Fact label="Guest">{displayName(row)}</Fact>
        <Fact label="SMS" tone={deliveryTone(sms.tone)}>
          {sms.label}
        </Fact>
        <Fact label="Email" tone={deliveryTone(email.tone)}>
          {email.label}
        </Fact>
        <Fact label="Submitted" tone={row.submitted_at ? "plain" : "muted"}>
          {row.submitted_at || "—"}
          {row.submission_count > 1 ? ` (${row.submission_count}×)` : ""}
        </Fact>
        {lunchCells ??
          (lunch > 0 && (
            <Fact label="Lunch">
              🦃 {row.lunch_turkey} 🥗 {row.lunch_veggie} 🥩 {row.lunch_beef}
            </Fact>
          ))}
        {mtlv.kind !== "none" && (
          <Fact
            label="MTLV tickets"
            tone={
              mtlv.kind === "cancel"
                ? "bad"
                : mtlv.kind === "waiting"
                  ? "warn"
                  : mtlv.sent
                    ? "good"
                    : "warn"
            }
          >
            {mtlv.kind === "cancel"
              ? "Cancelled"
              : mtlv.kind === "waiting"
                ? "Waiting for guest"
                : `${mtlv.qty} · ${mtlv.sent ? "sent" : "not sent yet"}`}
          </Fact>
        )}
        <MessagesFact
          noteCount={row.notes_count + row.wa_count}
          needsAction={row.notes_unhandled || row.wa_unhandled}
          handledBy={row.action_taken_by}
        />
        {tail}
      </Facts>
      <LatestMessage row={row} guestNote={row.notes} />
    </>
  );
}

// ── Ticket Reminder ──

const TICKET_STATUS: Record<string, { label: string; tone: Tone }> = {
  yes: { label: "YES", tone: "good" },
  pending: { label: "Pending (no reply yet)", tone: "warn" },
  reschedule_req: { label: "Reschedule requested", tone: "warn" },
  cancel: { label: "Cancel", tone: "bad" },
};

function TicketsStatus({
  row,
  lead = null,
  tail = null,
}: {
  row: TicketsTrackingRow;
  /** 生命周期加在最前面的格子（Sent / Reminder sent）。 */
  lead?: ReactNode;
  /** 生命周期加在最后的格子。 */
  tail?: ReactNode;
}) {
  const status = row.confirmation_status || "pending";
  const s = TICKET_STATUS[status] ?? { label: status, tone: "plain" as Tone };
  const sms = ticketsSms(row.sms_status);
  const email = ticketsEmail(row);
  const time = [
    row.checkin_time && `Check-in ${row.checkin_time}`,
    row.tour_time && `Tour ${row.tour_time}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const hasNotes = row.notes_count + row.wa_count > 0 || !!row.guest_notes;
  return (
    <>
      <Facts>
        {lead}
        <Fact label="Guest reply" tone={s.tone}>
          {s.label}
        </Fact>
        <Fact label="Ticket">{productLabel(row.tour_type) || "—"}</Fact>
        <Fact label="Cfm #" tone={row.confirmation_no ? "plain" : "muted"}>
          {row.confirmation_no || "—"}
        </Fact>
        <Fact label="Time">{time || "—"}</Fact>
        <Fact label="SMS" tone={deliveryTone(sms.tone)}>
          {sms.label}
        </Fact>
        <Fact label="Email" tone={deliveryTone(email.tone)}>
          {email.label}
        </Fact>
        <Fact label="Submitted" tone={row.submitted_at ? "plain" : "muted"}>
          {formatSubmitted(row.submitted_at)}
          {row.resubmitted ? " (resubmitted)" : ""}
        </Fact>
        {/* 门票页口径：有对话的单，没人 Take action 就算没处理（同 tickets-tracking notesHeaderCount）。 */}
        <MessagesFact
          noteCount={row.notes_count + row.wa_count}
          needsAction={hasNotes && !row.action_taken_by}
          handledBy={row.action_taken_by}
        />
        {/* 后端还没给（「需要后端」）：给了才显示，口径同门票短信里的地点。 */}
        {row.checkin_location ? (
          <Fact label="Check-in location" wide>
            {row.checkin_location}
          </Fact>
        ) : null}
        {tail}
      </Facts>
      <LatestMessage row={row} guestNote={row.guest_notes} />
    </>
  );
}

// ── Morning Pickup ──

function MorningStatus({
  row,
  lead = null,
  tail = null,
}: {
  row: MorningTrackingRow;
  /** 生命周期加在最前面的格子（Sent / Reminder sent）。 */
  lead?: ReactNode;
  /** 生命周期加在最后的格子。 */
  tail?: ReactNode;
}) {
  const sms = smsStatusOf(row.sms_status);
  const email = emailStatusOf(row.email_state);
  const checkedIn = row.checkin_status === "checked_in";
  return (
    <>
      <Facts>
        {lead}
        <Fact label="Check-in" tone={checkedIn ? "good" : "warn"}>
          {checkedIn
            ? `Checked in ${formatCheckinTime(row.checkin_time)}`
            : "Not checked in"}
        </Fact>
        <Fact label="Pickup">
          {[row.pickup_time, row.pickup_location].filter(Boolean).join(" · ") ||
            "—"}
        </Fact>
        <Fact label="Driver / bus">
          {[row.driver, row.vehicle_no && `Bus ${row.vehicle_no}`]
            .filter(Boolean)
            .join(" · ") || "—"}
        </Fact>
        <Fact label="SMS" tone={deliveryTone(sms.tone)}>
          {sms.label}
        </Fact>
        <Fact label="Email" tone={deliveryTone(email.tone)}>
          {email.label}
        </Fact>
        <Fact
          label="Bus link viewed"
          tone={row.guest_viewed_at ? "plain" : "muted"}
        >
          {formatGuestViewed(row.guest_viewed_at)}
        </Fact>
        <MessagesFact
          noteCount={row.notes_count + row.wa_count}
          needsAction={row.notes_unhandled || row.wa_unhandled}
          handledBy={row.action_taken_by}
        />
        {tail}
      </Facts>
      <LatestMessage row={row} guestNote="" />
    </>
  );
}

// ── 对话 ──

function MessagesFact({
  noteCount,
  needsAction,
  handledBy,
}: {
  noteCount: number;
  needsAction: boolean;
  handledBy: string;
}) {
  if (needsAction) {
    return (
      <Fact label="Messages" tone="warn">
        ⚠️ Needs action{noteCount ? ` · ${noteCount}` : ""}
      </Fact>
    );
  }
  if (!noteCount)
    return (
      <Fact label="Messages" tone="muted">
        None
      </Fact>
    );
  return (
    <Fact label="Messages">
      {noteCount}
      {handledBy ? ` · handled by ${handledBy}` : ""}
    </Fact>
  );
}

type ConversationRow = Pick<
  TourTrackingRow,
  | "notes_count"
  | "latest_note_author"
  | "latest_note_body"
  | "latest_note_direction"
  | "wa_count"
  | "latest_wa_author"
  | "latest_wa_body"
  | "latest_wa_direction"
  | "wa_is_newer"
>;

/** 最新一条对话（WhatsApp 比 Notes 新就用 WhatsApp；谁说的判据同 components/ui/conversation-preview）；没有对话时写客人在确认页的留言。 */
function LatestMessage({
  row,
  guestNote,
}: {
  row: ConversationRow;
  guestNote: string;
}) {
  const useWa = row.wa_count > 0 && (row.wa_is_newer || !row.notes_count);
  const latest = useWa
    ? {
        author: row.latest_wa_author,
        body: row.latest_wa_body,
        direction: row.latest_wa_direction,
        via: "WhatsApp",
      }
    : row.notes_count
      ? {
          author: row.latest_note_author,
          body: row.latest_note_body,
          direction: row.latest_note_direction,
          via: "",
        }
      : null;
  const text = latest?.body || guestNote;
  if (!text) return null;
  const who = latest
    ? isInbound(latest.direction)
      ? "Guest"
      : latest.author || "Staff"
    : "Guest (confirmation page)";
  return (
    <p
      className="mt-2.5 line-clamp-2 rounded-[8px] bg-white/[.04] px-3 py-2 text-[12.5px] text-white/75"
      data-latest-message
    >
      <span className="font-semibold text-white/55">
        {who}
        {latest?.via ? ` · ${latest.via}` : ""}:
      </span>{" "}
      {text}
    </p>
  );
}
