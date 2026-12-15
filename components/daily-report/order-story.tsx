"use client";

import { type ReactNode, useEffect, useState } from "react";

import {
  ChangeLine,
  chatWho,
  useOrderLifecycle,
  sendsOf,
} from "@/components/order-lookup/lifecycle";
import { usePhoneCollapse } from "@/components/ui/phone";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  allChanges,
  bookedAt,
  CHANGES_SHOWN,
  LIFECYCLE_FRAME,
  LUNCH_NOT_IN_BUS,
  liveFor,
  lunchPick,
  markText,
  markTone,
  meaningfulChanges,
  receivedAt,
  replyFor,
  type SendModule,
  sentFor,
  sentSub,
  tourEndedFor,
  vanAtHotel,
} from "@/lib/order-lifecycle";
import { orderDateToYmd } from "@/lib/order-lookup-api";
import { fetchOrder } from "@/lib/orders-api";
import { usePermissions } from "@/lib/staff-permissions";
import { cn } from "@/lib/utils";
import { searchVoiceCalls } from "@/lib/voice-calls-api";
import type { DayOfTourLeg, OrderDetail, TrackingMark } from "@/types";

import { formatYmd } from "./config";

/**
 * No show 登记的「Order story」（Annie 2026-12-15「新块取代旧的 Evidence，动手」，preview 7kdChY67nJ5wxy3CLcQGNa）：
 * 原话「所有no show的订单需要把它的订单完整life circle放到no show的report里头去，包括moring的对话」。
 *
 * 数据从哪来：订单详情 GET /api/operations/orders/{n}（同订单页，每次展开实时读，不存快照）+ send-log 按单号（同订单页
 * Order lifecycle）；对话 = 同一接口的 booking_notes（所有线，含早班；后端给了 line 就标 Tour / Morning / Tickets）；
 * Phone AI calls 按电话查 voice-calls（只 Super Admin，同以前 Evidence）。到哪去：只读显示，不写库；回复客人去订单页。
 *
 * - 生命周期格子、改动、Day of tour、对话的写法同订单页 / Order lookup（同一组 lib/order-lifecycle 函数、ChangeLine、chatWho）。
 * - 不放 Daily report 那一格和 ★ Notes：下面 Earlier records 已经逐条列。
 * - 能看 DOR 不一定能开订单页：订单详情 403 ⇒ 只一句灰字（后端主窗口-4a 定），不挡别的块。
 * - 手机上默认收起成一行（手机版规则）。
 */

const BOX =
  "flex flex-col gap-2 rounded-[10px] border bg-black/15 px-3 py-2.5 text-[#f8fafc]";
const HEAD = "text-[11px] font-bold tracking-[.06em] text-white/45 uppercase";
const SUB_HEAD =
  "text-[11px] font-bold tracking-[.06em] text-[#93c5fd] uppercase";
const MORE =
  "ml-auto cursor-pointer text-[12px] font-semibold text-white/60 hover:text-white";
const CHAT_SHOWN = 3;

const SEND_ROWS: { module: SendModule; label: string }[] = [
  { module: "tour_confirmation", label: "Confirmation sent" },
  { module: "last_minute", label: "Last Minute" },
  { module: "tickets_reminder", label: "Ticket reminder sent" },
  { module: "morning_pickup", label: "Pickup reminder sent" },
];

const LINE_LABEL: Record<string, { text: string; cls: string }> = {
  tour: { text: "Tour", cls: "text-[#93c5fd]" },
  morning: { text: "Morning", cls: "text-[#fbbf24]" },
  tickets: { text: "Tickets", cls: "text-[#c4b5fd]" },
};

type Tone = "good" | "bad" | "warn" | "muted";
const TONE: Record<Tone, string> = {
  good: "font-semibold text-[#4ade80]",
  bad: "font-semibold text-[#f87171]",
  warn: "font-semibold text-[#fbbf24]",
  muted: "text-white/45",
};

function Field({
  label,
  tone,
  sub,
  children,
}: {
  label: string;
  tone?: Tone;
  sub?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0" data-story-field={label}>
      <dt className="text-[10.5px] font-semibold tracking-[.05em] text-white/40 uppercase">
        {label}
      </dt>
      <dd
        className={cn(
          "m-0 text-[12.5px] [overflow-wrap:anywhere] text-white/85",
          tone && TONE[tone],
        )}
      >
        {children}
        {sub ? (
          <span className="block text-[11px] font-normal text-white/45">
            {sub}
          </span>
        ) : null}
      </dd>
    </div>
  );
}

function replyTone(status: string): Tone {
  return status === "yes"
    ? "good"
    : status === "cancel"
      ? "bad"
      : status === "pending"
        ? "muted"
        : "warn";
}

type Load =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "missing" }
  | { kind: "error"; message: string }
  | { kind: "ready"; order: OrderDetail };

export function OrderStory({
  orderNumber,
  tourDate,
  isSuperAdmin,
  onUnauthorized,
}: {
  orderNumber: string;
  /** 登记的团期（YYYY-MM-DD）；没有 ⇒ 用订单的团期。 */
  tourDate: string | null;
  isSuperAdmin: boolean;
  onUnauthorized: () => void;
}) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [calls, setCalls] = useState<number | null>(null);
  const collapse = usePhoneCollapse();
  const { sends } = useOrderLifecycle(orderNumber);
  const perms = usePermissions();
  const canChat = !perms.partnerView && perms.canMessages("messages.view");

  useEffect(() => {
    if (!orderNumber) {
      setLoad({ kind: "missing" });
      return;
    }
    const controller = new AbortController();
    setLoad({ kind: "loading" });
    fetchOrder(orderNumber, controller.signal)
      .then((order) => setLoad({ kind: "ready", order }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(err, 401)) onUnauthorized();
        else if (isStatus(err, 403)) setLoad({ kind: "forbidden" });
        else if (isStatus(err, 404)) setLoad({ kind: "missing" });
        else setLoad({ kind: "error", message: describeError(err) });
      });
    return () => controller.abort();
  }, [orderNumber, onUnauthorized]);

  const phone = load.kind === "ready" ? load.order.guest.phone : "";
  useEffect(() => {
    setCalls(null);
    if (!isSuperAdmin || !phone || phone.replace(/\D/g, "").length < 3) return;
    const controller = new AbortController();
    searchVoiceCalls({ phone, endpoint: "" }, controller.signal)
      .then((log) => setCalls(log.count))
      .catch(() => undefined);
    return () => controller.abort();
  }, [isSuperAdmin, phone]);

  let body: ReactNode;
  if (load.kind === "loading") body = <p className="m-0">Loading…</p>;
  else if (load.kind === "forbidden")
    body = (
      <p data-story-forbidden className="m-0 text-white/60">
        You don&rsquo;t have access to the order page, so the order story is not
        shown.
      </p>
    );
  else if (load.kind === "missing")
    body = <p className="m-0">This order was not found.</p>;
  else if (load.kind === "error")
    body = <p className="m-0">Could not load the order: {load.message}</p>;
  else
    body = (
      <StoryBody
        order={load.order}
        date={tourDate || orderDateToYmd(load.order.product.tour_date)}
        sends={sends}
        canChat={canChat}
      />
    );

  return (
    <div data-order-story className={cn(BOX, LIFECYCLE_FRAME)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          onClick={collapse.toggle}
          className={cn(HEAD, "text-left")}
        >
          Order story (live from the order page)
        </button>
        {collapse.caret}
        {orderNumber && load.kind !== "missing" && load.kind !== "forbidden" ? (
          <a
            href={`/orders/${encodeURIComponent(orderNumber)}`}
            data-story-open-order
            className="ml-auto text-[12.5px] text-[#38bdf8] hover:underline"
          >
            Open order page →
          </a>
        ) : null}
      </div>
      <div className={cn("flex flex-col gap-3", collapse.hide)}>
        {body}
        {isSuperAdmin && load.kind === "ready" ? (
          <p
            data-story-voice
            className="m-0 border-t border-white/10 pt-2 text-[12.5px] text-white/60"
          >
            Phone AI calls · {calls ?? "…"}{" "}
            <span className="text-[11px] text-white/40">
              (Super Admin only)
            </span>
          </p>
        ) : null}
      </div>
    </div>
  );
}

function StoryBody({
  order,
  date,
  sends,
  canChat,
}: {
  order: OrderDetail;
  date: string | null;
  sends: ReturnType<typeof useOrderLifecycle>["sends"];
  canChat: boolean;
}) {
  const rows = sendsOf(sends);
  const changes = meaningfulChanges(order);
  const reply = replyFor(order, date);
  const ticketReply = replyFor(order, date, "tickets_reminder");
  const pick = lunchPick(order, date);
  const live = liveFor(order, date);
  const van = live ? vanAtHotel(live.arrived_at, live.left_at) : null;
  const ended = tourEndedFor(order);
  return (
    <>
      <dl className="m-0 grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-x-5 gap-y-2 max-sm:grid-cols-2">
        <Field label="Booked" sub={bookedAt(order) ? "In Rezdy" : undefined}>
          {bookedAt(order) ?? "—"}
        </Field>
        <Field
          label="Received"
          sub={receivedAt(order) ? "In Order List" : undefined}
        >
          {receivedAt(order) ?? "—"}
        </Field>
        <Field label="Changes" tone={changes.length ? "warn" : "muted"}>
          {changes.length ? String(changes.length) : "None"}
        </Field>
        {SEND_ROWS.map(({ module, label }) => {
          const s = sentFor(order, rows, module, date);
          return (
            <Field
              key={module}
              label={label}
              tone={s ? undefined : "muted"}
              sub={s ? sentSub(s) || undefined : undefined}
            >
              {s ? s.at : sends === null ? "…" : "Not sent"}
            </Field>
          );
        })}
        <Field
          label="Guest reply"
          tone={reply ? replyTone(reply.status) : "muted"}
          sub={reply?.submitted ?? undefined}
        >
          {reply ? reply.label : "—"}
        </Field>
        {ticketReply ? (
          <Field
            label="Ticket reply"
            tone={replyTone(ticketReply.status)}
            sub={ticketReply.submitted ?? undefined}
          >
            {ticketReply.label}
          </Field>
        ) : null}
        <Field
          label="Guest's lunch pick"
          tone={pick.guest ? undefined : "muted"}
          sub={
            pick.guest?.at || pick.mismatch ? (
              <>
                {pick.guest?.at}
                {pick.mismatch ? (
                  <span className="block font-semibold text-[#fb923c]">
                    {LUNCH_NOT_IN_BUS}
                  </span>
                ) : null}
              </>
            ) : undefined
          }
        >
          {pick.guest?.text ?? "—"}
        </Field>
        <Field
          label="Bus manifest lunch"
          tone={pick.bus?.has_lunch ? undefined : "muted"}
          sub={
            pick.bus?.restaurant
              ? `Restaurant: ${pick.bus.restaurant}`
              : undefined
          }
        >
          {pick.bus?.text ?? "—"}
        </Field>
        <Field label="Van at hotel" tone={van ? undefined : "muted"}>
          {van ?? "—"}
        </Field>
        <Field label="Tour ended" tone={ended ? undefined : "muted"}>
          {ended ?? "—"}
        </Field>
      </dl>
      <StoryChanges order={order} />
      <StoryDayOfTour legs={order.day_of_tour ?? []} />
      {canChat ? <StoryChat order={order} /> : null}
    </>
  );
}

function StoryChanges({ order }: { order: OrderDetail }) {
  const [all, setAll] = useState(false);
  const changes = meaningfulChanges(order);
  const everything = allChanges(order);
  if (!everything.length) return null;
  const shown = all ? everything : changes.slice(0, CHANGES_SHOWN);
  const canMore = !all && everything.length > shown.length;
  const canLess =
    all && everything.length > Math.min(changes.length, CHANGES_SHOWN);
  return (
    <div
      data-story-changes
      className="flex flex-col gap-1.5 border-t border-white/10 pt-2"
    >
      <div className="flex items-baseline">
        <span className={SUB_HEAD}>Changes</span>
        {canMore ? (
          <button
            type="button"
            data-story-changes-all
            onClick={() => setAll(true)}
            className={MORE}
          >
            Show all {everything.length} ▾
          </button>
        ) : canLess ? (
          <button
            type="button"
            data-story-changes-less
            onClick={() => setAll(false)}
            className={MORE}
          >
            Show less ▴
          </button>
        ) : null}
      </div>
      {shown.length ? (
        <ul className="m-0 grid list-none gap-1.5 p-0">
          {shown.map((c) => (
            <ChangeLine key={c.id} c={c} />
          ))}
        </ul>
      ) : (
        <p className="m-0 text-[12px] text-white/45">No changes.</p>
      )}
    </div>
  );
}

const MARK_TONE = {
  good: "font-semibold text-[#4ade80]",
  bad: "font-semibold text-[#f87171]",
  plain: "text-white/85",
} as const;

function MarkLine({
  col,
  mark,
  original,
}: {
  col: "Relay" | "Bus";
  mark: TrackingMark | null;
  original: TrackingMark | null;
}) {
  if (!mark)
    return (
      <div data-story-mark={col}>
        {col} · <span className="text-white/45">No mark</span>
      </div>
    );
  const t = markText(mark);
  // staff 改过（原始标记跟现在不一样）⇒ 灰字写原来的（同订单页 Day of tour）。
  const changed =
    original &&
    (original.value !== mark.value || original.by !== mark.by) &&
    markText(original);
  return (
    <div data-story-mark={col}>
      {col} · <span className={MARK_TONE[markTone(mark)]}>{t.main}</span>
      {t.sub ? <span className="text-white/60"> · {t.sub}</span> : null}
      {changed ? (
        <span className="block text-[11px] text-white/45">
          Originally: {changed.main}
          {changed.sub ? ` · ${changed.sub}` : ""}
        </span>
      ) : null}
    </div>
  );
}

function StoryDayOfTour({ legs }: { legs: DayOfTourLeg[] }) {
  if (!legs.length) return null;
  const sorted = [...legs].sort(
    (a, b) =>
      b.tour_date.localeCompare(a.tour_date) ||
      (a.leg === "return" ? 1 : 0) - (b.leg === "return" ? 1 : 0),
  );
  return (
    <div
      data-story-day-of-tour
      className="flex flex-col gap-1.5 border-t border-white/10 pt-2 text-[12.5px]"
    >
      <span className={SUB_HEAD}>Day of tour</span>
      {sorted.map((l) => (
        <div
          key={`${l.tour_date}|${l.product_code || l.product_name || ""}|${l.leg}`}
          className="flex flex-col gap-0.5"
        >
          <div className="font-semibold text-white/75">
            {formatYmd(l.tour_date)}
            {l.leg === "return" ? " · Return" : ""}
          </div>
          <MarkLine
            col="Relay"
            mark={l.relay_mark}
            original={l.relay_original}
          />
          <MarkLine col="Bus" mark={l.bus_mark} original={l.bus_original} />
        </div>
      ))}
    </div>
  );
}

function StoryChat({ order }: { order: OrderDetail }) {
  const [all, setAll] = useState(false);
  // ★ Notes 另在 Earlier records 列（后端给了 staff_notes 时 booking_notes 里的 staff_note 不放这里，同订单页 Q5 B）。
  const newest = [...(order.booking_notes ?? [])]
    .filter((n) => !order.staff_notes || n.direction !== "staff_note")
    .reverse();
  const shown = all ? newest : newest.slice(0, CHAT_SHOWN);
  return (
    <div
      data-story-chat
      className="flex flex-col gap-1.5 border-t border-white/10 pt-2"
    >
      <div className="flex items-baseline">
        <span className={SUB_HEAD}>Chat history</span>
        {newest.length > CHAT_SHOWN ? (
          <button
            type="button"
            data-story-chat-toggle
            onClick={() => setAll((v) => !v)}
            className={MORE}
          >
            {all ? "Show less ▴" : `Show all ${newest.length} ▾`}
          </button>
        ) : null}
      </div>
      {shown.length ? (
        <ul className="m-0 grid list-none gap-1.5 p-0">
          {shown.map((n) => {
            const { who, guest } = chatWho(n);
            const line = n.line ? LINE_LABEL[n.line] : undefined;
            return (
              <li
                key={n.id}
                data-story-chat-line={n.line ?? ""}
                className="grid grid-cols-[minmax(0,130px)_minmax(0,64px)_minmax(0,170px)_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[12.5px] text-white/85 max-sm:grid-cols-1"
              >
                <span className="text-white/40 tabular-nums">
                  {n.created_at}
                </span>
                <span
                  className={cn(
                    "text-[11px] font-bold uppercase",
                    line?.cls,
                    !line && "max-sm:hidden",
                  )}
                >
                  {line?.text ?? ""}
                </span>
                <span
                  className={cn(
                    "font-semibold",
                    guest ? "text-[#4ade80]" : "text-[#a78bfa]",
                  )}
                >
                  {who}
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap">
                  {n.body}
                  {n.direction === "voice_in" ? (
                    <span className="text-white/45"> (transcript)</span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="m-0 text-[12px] text-white/45">No messages yet.</p>
      )}
    </div>
  );
}
