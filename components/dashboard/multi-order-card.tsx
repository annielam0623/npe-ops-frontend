"use client";

import { useState } from "react";

import { ChannelIcon, WhatsAppWindowPill } from "@/components/ui/channel-icon";
import { PhoneMore } from "@/components/ui/phone";
import { describeError, isStatus } from "@/lib/api-errors";
import { channelKey, isInbound, whatsappWindow } from "@/lib/channels";
import { backendGuest } from "@/lib/send-outcome";
import {
  postMultiAssign,
  postMultiDismiss,
  postMultiReply,
  postMultiTakeAction,
} from "@/lib/dashboard-api";
import { usePermissions } from "@/lib/staff-permissions";
import { cn } from "@/lib/utils";
import type { MultiOrderOption, UnhandledMessage } from "@/types";

import { describeWaiting, formatOrderDates } from "./config";
import { OrderSearch } from "./multi-order-search";

const CHANNEL_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp",
  sms: "SMS",
  email: "email",
};

/** 电话 AI 替客人留的言（G425）。lib/channels 的 isInbound 不认它（那边各 tracking 页另有标签），卡上自己判。 */
const VOICE_IN = "voice_in";
const isGuestMessage = (direction: string) =>
  direction === VOICE_IN || isInbound(direction);

/** 不挂单的对话 / 不是一张卡该走的字段都在时才渲染；缺任何一样说明数据不对，不画半张卡。 */
type UnassignedItem = UnhandledMessage & {
  kind: "unassigned";
  address: string;
  orders: MultiOrderOption[];
  thread: {
    author: string;
    body: string;
    direction: string;
    failed: boolean;
  }[];
};

type Mode = "reply" | "assign" | "take" | "dismiss" | null;

/**
 * dashboard「Multi Orders」窗口里不挂单的那种卡（号码 / 邮箱名下 ≥2 张没出发的单，
 * 来信不挂单）。先 Reply 问清楚是哪张单，再 Assign；不用回的 Take action。
 * ⚠️ Send → 会真实发短信 / 邮件给客人。
 *
 * G422（preview https://claude.ai/artifact/Dfi5xZLZnpcRmM7QrNaVrj v3，Annie 2026-12-09「两个都动手」）：
 * - 公共邮箱（public_mailbox）：一封信一张卡，标题 = 邮箱（+ 对上的客人名），下一行 Subject；单子列表 = 自动对单的候选，
 *   每行带名字和电话；没候选的卡用搜索框在所有订单里挑；每个动作都带 note_id。
 * - 电话 AI 留言（G425，最后一条客人消息 direction voice_in）：「Phone AI message」+ 早班「Morning」；
 *   整段留言保留换行；卡上不列任何订单；按号码走、不带 note_id；挑单用搜索框。
 * - 「Not a guest — dismiss」：公共邮箱没对上的卡，和来信全是电话 AI 留言的号码才有（混了短信后端会 409，不给这个键）。
 * - 旧后端没有这几个键 ⇒ 照以前的普通卡画，一个字不变。
 *
 * 本地状态（展开的面板、草稿、选中的单）就放组件自己身上：父组件每 60 秒轮询一次新数据，
 * 只要这张卡的 key（note_id 或 address）还在列表里、React 复用这个组件实例，草稿和展开状态
 * 天然不会被下一轮数据覆盖——不用像旧版手工在整块重画前后搬运 DOM 状态。
 */
export function MultiOrderCard({
  item,
  today,
  now,
  highlight = false,
  onChanged,
  onUnauthorized,
}: {
  item: UnassignedItem;
  /** 洛杉矶的今天，YYYY-MM-DD——判「这张单最近的团期是不是今天」用它，不用浏览器本地日期。 */
  today: string;
  now: number;
  /** Notice 链接 ?multi_orders=<号码> 打开时，这张卡粉色描边亮几秒。 */
  highlight?: boolean;
  /** 发送 / 转单 / Take action 成功：触发父组件立即重新拉取（不用等下一轮 60 秒）。 */
  onChanged: () => void;
  onUnauthorized: () => void;
}) {
  // Reply / Assign / Take action 都按 messages.reply（后端 d7 53a1a39d）；没有就只看。
  const canReply = usePermissions().canMessages("messages.reply");
  const [mode, setMode] = useState<Mode>(null);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const isPublic = item.public_mailbox === true;
  const noteId = isPublic ? (item.note_id ?? null) : null;
  // 卡上最后一条客人消息：有对话取对话里最后一条客人的，没有就看卡片本身的 direction。
  const guestDirections = item.thread
    .map((m) => m.direction)
    .filter(isGuestMessage);
  const lastGuestDirection =
    guestDirections[guestDirections.length - 1] ?? item.direction;
  const isVoice = !isPublic && lastGuestDirection === VOICE_IN;
  const isMorning = isVoice && item.module === "morning_pickup";
  // 对不上的卡挑单用搜索框：公共邮箱没候选、电话 AI 留言（卡上不列订单）。
  const searchMode = (isPublic && item.orders.length === 0) || isVoice;
  const canDismiss =
    (isPublic && noteId != null && item.orders.length === 0) ||
    (isVoice &&
      (guestDirections.length
        ? guestDirections.every((d) => d === VOICE_IN)
        : item.direction === VOICE_IN));
  const orders = isVoice ? [] : item.orders;
  const keyId = noteId != null ? `n${noteId}` : item.address;

  function openMode(next: Mode) {
    setMode(next);
    setText("");
    setPicked(null);
    setError("");
  }

  /** 字符串原样显示（例如「Not sent」那句固定文案）；接口错误走 describeError 取 detail。 */
  function fail(err: unknown) {
    setSending(false);
    setError(typeof err === "string" ? err : describeError(err));
  }

  async function guard<T>(run: () => Promise<T>): Promise<T | undefined> {
    setSending(true);
    setError("");
    try {
      const result = await run();
      setSending(false);
      return result;
    } catch (err) {
      if (isStatus(err, 401)) {
        onUnauthorized();
        return undefined;
      }
      fail(err);
      return undefined;
    }
  }

  async function handleTakeTop() {
    if (item.orders.length > 0 || searchMode) {
      openMode("take");
      return;
    }
    const result = await guard(() => postMultiTakeAction(item.address));
    if (result) {
      openMode(null);
      onChanged();
    }
  }

  async function handleSend() {
    const body = text.trim();
    if (!body) {
      setError("Type a message first.");
      return;
    }
    const result = await guard(() =>
      postMultiReply(item.address, body, noteId),
    );
    if (!result) return;
    // 置顶 109 W3：后端带 outcome 就照它；旧后端看 status。来信的地址就是收件地址，没地址的情况基本不会有；
    // 没有可用渠道（skipped）这种不是「发失败」，写原因，不叫 staff 重试。
    const outcome =
      backendGuest(result.outcome) ??
      (result.status === "sent" ? "sent" : "failed");
    if (outcome === "sent") {
      openMode(null);
      onChanged();
      return;
    }
    fail(
      outcome === "failed"
        ? "Not sent. The message did not go out; try again or call the guest."
        : `Not sent${result.status ? ` (${result.status})` : ""}. The message did not go out; call the guest.`,
    );
  }

  async function handleMove() {
    if (!picked) {
      setError("Pick an order first.");
      return;
    }
    const result = await guard(() =>
      postMultiAssign(item.address, picked, noteId),
    );
    if (result) {
      openMode(null);
      onChanged();
    }
  }

  async function handleClose() {
    if (!picked) {
      setError("Pick an order first.");
      return;
    }
    const result = await guard(() =>
      postMultiTakeAction(item.address, picked, noteId),
    );
    if (result) {
      openMode(null);
      onChanged();
    }
  }

  async function handleDismiss() {
    const result = await guard(() => postMultiDismiss(item.address, noteId));
    if (result) {
      openMode(null);
      onChanged();
    }
  }

  const channel = channelKey(item.channel, item.direction);
  const win =
    item.channel === "whatsapp"
      ? whatsappWindow(item.created_at, item.fallback_channel, now)
      : null;
  const replyChannelLabel =
    CHANNEL_LABEL[item.reply_channel ?? ""] ?? item.reply_channel ?? "";
  const channelIcon = isVoice ? (
    <PhoneAiIcon />
  ) : channel ? (
    <ChannelIcon channel={channel} dark />
  ) : null;

  const secondary = (
    <>
      <MoButton link onClick={() => void handleTakeTop()} disabled={sending}>
        Take action
      </MoButton>
      {canDismiss ? (
        <MoButton
          link
          onClick={() => openMode("dismiss")}
          disabled={sending}
          data-dismiss
        >
          Not a guest — dismiss
        </MoButton>
      ) : null}
    </>
  );

  return (
    <div
      data-address={item.address}
      data-note-id={noteId ?? undefined}
      data-card-kind={isPublic ? "public" : isVoice ? "voice" : "normal"}
      data-highlight={highlight || undefined}
      className={cn(
        "rounded-xl border border-white/[.09] bg-white/[.022] px-3.5 pt-3 pb-[13px] transition-shadow",
        item.channel === "whatsapp" && "shadow-[inset_3px_0_0_#25d366]",
        highlight && "shadow-[inset_0_0_0_2px_#ec4899]",
      )}
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        {/* 红点 = 还欠着回应；绿点 = 我们已经回过、在等客人（Annie 2026-10-24 全站规则）。 */}
        <span
          aria-hidden
          data-status-dot={item.waiting ? "handled" : "unhandled"}
          className={cn(
            "size-2 shrink-0 self-center rounded-full",
            item.waiting ? "bg-[#28a745]" : "bg-[#dc3545]",
          )}
        />
        {isPublic ? (
          <>
            <span
              data-card-title
              className="font-mono text-[12.5px] font-semibold [overflow-wrap:anywhere]"
            >
              {item.address}
            </span>
            {item.name ? (
              <span className="text-[12.5px] font-semibold">· {item.name}</span>
            ) : null}
          </>
        ) : isVoice ? (
          <span data-card-title className="text-[12.5px] font-semibold">
            {item.address}
          </span>
        ) : (
          <>
            <span className="text-[12.5px] font-semibold">
              {item.name || item.address}
            </span>
            {item.name ? (
              <span className="font-mono text-xs text-white/60">
                {item.address}
              </span>
            ) : null}
          </>
        )}
      </div>
      {isPublic && item.subject ? (
        <p
          data-subject
          className="mt-0.5 text-xs [overflow-wrap:anywhere] text-white/60"
        >
          Subject:{" "}
          <span className="font-semibold text-[#e2e8f0]">{item.subject}</span>
        </p>
      ) : null}

      <div className="mt-1.5 mb-[9px] flex flex-wrap items-center gap-[7px]">
        <span
          data-card-pill
          className="tag-glow [--g:#ec4899] rounded-full border border-[#ec4899]/[.34] bg-[#ec4899]/[.13] px-[7px] py-0.5 text-[10.5px] font-bold"
        >
          {isVoice
            ? "Phone AI message"
            : isPublic && item.orders.length === 0
              ? "Booking not found"
              : `${item.orders.length} ${item.orders.length === 1 ? "order" : "orders"}`}
        </span>
        {isMorning ? (
          // 同 Today's Pickup 窗口标题的蓝（LANE_ACCENT.morning），方角小标签，不是按钮。
          <span
            data-morning-tag
            className="tag-glow [--g:#3b82f6] rounded-[5px] border border-[#3b82f6]/[.38] bg-[#3b82f6]/[.12] px-1.5 py-px text-[10px] font-bold tracking-[.06em] text-[#3b82f6] uppercase"
          >
            Morning
          </span>
        ) : null}
        <span aria-hidden className="text-[10px] text-white/40">
          ·
        </span>
        {win ? (
          <>
            <WhatsAppWindowPill win={win} dark />
            <span aria-hidden className="text-[10px] text-white/40">
              ·
            </span>
          </>
        ) : null}
        {item.waiting ? (
          <span className="inline-flex items-center gap-[7px]">
            {channelIcon}
            <span className="text-[11.5px] font-semibold text-white/60">
              Replied · waiting for guest
            </span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-[7px]">
            {channelIcon}
            <span className="text-[11.5px] font-semibold text-[#fbbf24] tabular-nums">
              {describeWaiting(item, now)}
            </span>
          </span>
        )}
      </div>

      {/* 只有一句时显示截断正文；staff 已经回过（thread 有来回）就显示整段，Assign 前要看全。 */}
      {item.thread.length > 1 ? (
        <div className="mt-0.5 flex flex-col gap-1.5">
          {item.thread.map((m, i) => {
            const voice = m.direction === VOICE_IN;
            const staff = !isGuestMessage(m.direction);
            return (
              <div
                key={i}
                className={cn(
                  "rounded-lg px-[9px] py-1.5 text-[13px] leading-[1.5] [overflow-wrap:anywhere]",
                  staff ? "bg-[#38bdf8]/10" : "bg-white/[.04]",
                )}
              >
                <span className="block text-[10.5px] font-bold tracking-[.05em] text-white/40 uppercase">
                  {staff ? m.author || "Staff" : voice ? "Phone AI" : "Guest"}
                  {m.failed ? (
                    <>
                      {" "}
                      · <span className="text-[#f87171]">Not sent</span>
                    </>
                  ) : null}
                </span>
                {voice ? <VoiceBody body={m.body} /> : m.body}
              </div>
            );
          })}
        </div>
      ) : isVoice ? (
        <div
          data-voice-body
          className="rounded-lg bg-white/[.04] px-[9px] py-1.5 text-[13px] leading-[1.5] [overflow-wrap:anywhere]"
        >
          <VoiceBody body={item.body} />
        </div>
      ) : (
        <p className="line-clamp-3 text-[13.5px] leading-[1.55] [overflow-wrap:anywhere] text-[#f8fafc]">
          {item.body}
        </p>
      )}

      {mode === "assign" || mode === "take" ? (
        <OrderPicker
          orders={orders}
          search={
            searchMode ? (
              <OrderSearch
                idPrefix={`mo-${keyId}`}
                today={today}
                picked={picked}
                onPick={setPicked}
                disabled={sending}
                onUnauthorized={onUnauthorized}
              />
            ) : null
          }
          withContact={isPublic}
          today={today}
          picked={picked}
          onPick={setPicked}
          sending={sending}
          error={error}
          legend={
            mode === "take"
              ? "Which order should this be filed under?"
              : "Which order is this about?"
          }
          primaryLabel={mode === "take" ? "Close under this order" : "Move"}
          onPrimary={mode === "take" ? handleClose : handleMove}
          onCancel={() => openMode(null)}
        />
      ) : mode === "dismiss" ? (
        <div
          role="alertdialog"
          aria-label="Dismiss this message"
          data-dismiss-confirm
          className="mt-2.5 flex flex-col gap-1.5 rounded-lg border border-[#f87171]/45 bg-[#f87171]/[.07] px-[11px] py-[9px] text-[12.5px]"
        >
          <p className="font-semibold">
            Dismiss this {isVoice ? "phone message" : "email"}?
          </p>
          <p className="text-white/70">
            Use this only if it is not about any booking (ads, spam, wrong
            number). It leaves Multi Orders and is kept in the log only.
          </p>
          {error ? (
            <p role="alert" className="text-xs text-[#f87171]">
              {error}
            </p>
          ) : null}
          <div className="mt-1 flex flex-wrap gap-2">
            <MoButton
              primary
              onClick={() => void handleDismiss()}
              disabled={sending}
            >
              Dismiss
            </MoButton>
            <MoButton link onClick={() => openMode(null)} disabled={sending}>
              Cancel
            </MoButton>
          </div>
        </div>
      ) : (
        <>
          {/* 普通卡照旧总有这条分隔线（没单也画）；公共邮箱没候选、电话 AI 卡不列单。 */}
          {orders.length || (!isPublic && !isVoice) ? (
            <ul className="mt-2.5 list-none border-t border-white/[.08] pl-0">
              {orders.map((o) => (
                <OrderRow
                  key={o.order_number}
                  order={o}
                  today={today}
                  withContact={isPublic}
                />
              ))}
            </ul>
          ) : null}
          {mode === "reply" ? (
            <div className="mt-2.5 flex flex-col gap-[7px]">
              <label
                htmlFor={`mo-text-${keyId}`}
                className="text-[11.5px] text-white/60"
              >
                Reply via {replyChannelLabel} to {item.address}
                {isPublic && item.subject
                  ? ` · Subject: Re: ${item.subject}`
                  : ""}
              </label>
              <textarea
                id={`mo-text-${keyId}`}
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={sending}
                autoFocus
                className="min-h-16 w-full resize-y rounded-lg border border-white/[.18] bg-black/25 px-2.5 py-2 text-[13px] text-[#f8fafc] outline-none disabled:opacity-60"
              />
              {error ? (
                <p role="alert" className="text-xs text-[#f87171]">
                  {error}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <MoButton primary onClick={handleSend} disabled={sending}>
                  Send
                </MoButton>
                <MoButton
                  link
                  onClick={() => openMode(null)}
                  disabled={sending}
                >
                  Cancel
                </MoButton>
              </div>
            </div>
          ) : canReply ? (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <MoButton onClick={() => openMode("reply")} disabled={sending}>
                Reply
              </MoButton>
              <MoButton onClick={() => openMode("assign")} disabled={sending}>
                Assign to order
              </MoButton>
              {/* 手机上：对不上的卡两个次要键（Take action、Dismiss）收进 ⋯；普通卡照旧。 */}
              {canDismiss ? <PhoneMore>{secondary}</PhoneMore> : secondary}
              {error ? (
                <p role="alert" className="w-full text-xs text-[#f87171]">
                  {error}
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

/** 电话 AI 留言的正文：多行纯文本、保留换行；「Recording: https://…」那一行只认 https 才做成链接。 */
function VoiceBody({ body }: { body: string }) {
  return (
    <span className="block whitespace-pre-wrap">
      {body.split("\n").map((line, i) => {
        const m = /^(Recording:\s*)(https:\/\/\S+)\s*$/.exec(line);
        return (
          <span key={i} className="block">
            {m ? (
              <>
                {m[1]}
                <a
                  href={m[2]}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-recording-link
                  className="[overflow-wrap:anywhere] text-[#f9a8d4] underline underline-offset-2 hover:text-[#fbcfe8]"
                >
                  {m[2]}
                </a>
              </>
            ) : (
              line || " "
            )}
          </span>
        );
      })}
    </span>
  );
}

/** 电话图标：同 ChannelIcon 的线条、大小和颜色（那边没有电话这个渠道）。 */
function PhoneAiIcon() {
  return (
    <span title="Phone AI" className="inline-flex items-center text-white/70">
      <svg
        viewBox="0 0 24 24"
        role="img"
        aria-label="Phone AI"
        className="size-[15px]"
      >
        <path
          d="M5.2 3.4h3.6l1.8 4.6-2.3 1.4a11 11 0 0 0 5.3 5.3l1.4-2.3 4.6 1.8v3.6a2 2 0 0 1-2.1 2A16.6 16.6 0 0 1 3.2 5.5a2 2 0 0 1 2-2.1Z"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

function OrderRow({
  order,
  today,
  withContact,
}: {
  order: MultiOrderOption;
  today: string;
  withContact: boolean;
}) {
  const soon = order.dates[0] === today;
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-white/[.06] py-[7px] text-[12.5px] last:border-b-0">
      <span className="font-mono text-xs">{order.order_number}</span>
      {withContact ? <Contact order={order} /> : null}
      <span className="min-w-0 flex-1 text-white/60">{order.trip}</span>
      <span
        className={cn(
          "tabular-nums",
          soon ? "font-semibold text-[#fbbf24]" : "text-white/60",
        )}
      >
        {formatOrderDates(order.dates, today)}
      </span>
    </li>
  );
}

/** 公共邮箱卡：每张单的客人名字 · 电话（Multi Orders 只算同一位客人：名字 + 电话）。 */
function Contact({ order }: { order: MultiOrderOption }) {
  if (!order.name && !order.phone) return null;
  return (
    <span data-order-contact>
      {order.name || "—"}
      {order.phone ? (
        <>
          {" · "}
          <span className="font-mono text-xs">{order.phone}</span>
        </>
      ) : null}
    </span>
  );
}

function OrderPicker({
  orders,
  search,
  withContact,
  today,
  picked,
  onPick,
  sending,
  error,
  legend,
  primaryLabel,
  onPrimary,
  onCancel,
}: {
  orders: MultiOrderOption[];
  /** 对不上的卡：在所有订单里搜（取代下面的单选列表）。 */
  search: React.ReactNode;
  withContact: boolean;
  today: string;
  picked: string | null;
  onPick: (value: string) => void;
  sending: boolean;
  error: string;
  legend: string;
  primaryLabel: string;
  onPrimary: () => void;
  onCancel: () => void;
}) {
  return (
    <fieldset className="mt-2.5 flex flex-col gap-1.5 rounded-lg border border-[#ec4899]/40 bg-[#ec4899]/[.08] px-[11px] py-[9px]">
      <legend className="px-1 text-xs font-semibold">{legend}</legend>
      {search ??
        orders.map((o, i) => {
          const id = `mo-pick-${i}-${o.order_number}`;
          const soon = o.dates[0] === today;
          return (
            <label
              key={o.order_number}
              htmlFor={id}
              className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]"
            >
              <input
                id={id}
                type="radio"
                name={`mo-pick-${orders.map((x) => x.order_number).join("-")}`}
                value={o.order_number}
                checked={picked === o.order_number}
                onChange={() => onPick(o.order_number)}
                className="accent-[#ec4899]"
                disabled={sending}
              />{" "}
              <span className="font-mono text-xs">{o.order_number}</span>
              {withContact ? <Contact order={o} /> : null}
              <span className="text-white/60">{o.trip}</span>
              <span
                className={cn(
                  "tabular-nums",
                  soon ? "font-semibold text-[#fbbf24]" : "text-white/60",
                )}
              >
                {formatOrderDates(o.dates, today)}
              </span>
            </label>
          );
        })}
      {error ? (
        <p role="alert" className="text-xs text-[#f87171]">
          {error}
        </p>
      ) : null}
      <div className="mt-1 flex flex-wrap gap-2">
        <MoButton primary onClick={onPrimary} disabled={sending}>
          {primaryLabel}
        </MoButton>
        <MoButton link onClick={onCancel} disabled={sending}>
          Cancel
        </MoButton>
      </div>
    </fieldset>
  );
}

function MoButton({
  primary,
  link,
  disabled,
  onClick,
  children,
  ...rest
}: {
  primary?: boolean;
  link?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  "data-dismiss"?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      {...rest}
      className={cn(
        "cursor-pointer rounded-md text-[11.5px] font-semibold disabled:cursor-default disabled:opacity-50",
        link
          ? "border-0 bg-transparent px-0.5 py-1 text-[#f9a8d4] hover:text-[#fbcfe8]"
          : primary
            ? "border border-[#ec4899]/60 bg-[#ec4899]/[.18] px-2.5 py-1 text-[#fbcfe8] hover:bg-[#ec4899]/[.28]"
            : "border border-white/[.18] bg-white/[.05] px-2.5 py-1 text-[#f8fafc] hover:bg-white/[.1]",
      )}
    >
      {children}
    </button>
  );
}
