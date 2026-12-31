"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { fieldError } from "@/lib/field-api";
import {
  type DriverConversation,
  type DriverInbox,
  type DriverMessage,
  fetchDriverConversation,
  markConversationRead,
  type QuickReply,
  sendQuickReply,
} from "@/lib/field-driver-api";
import { cn } from "@/lib/utils";

/** 客人行要知道的：有没有没读的短信、点 Text 打开对话。 */
export interface RowMessages {
  /** 有没读的来信才有；text 可能是空的（只出红点）。 */
  of: (order: string) => { text: string } | undefined;
  open: (order: string) => void;
}

const LOAD_FAILED = "Could not load. Check your signal and try again.";
const dots = (parts: (string | null | undefined | false)[]) =>
  parts.filter(Boolean).join(" · ");

/** 收件箱：这位司机当天自己车上、有对话的客人，新的在上。 */
export function DriverInboxList({
  inbox,
  error,
  isGreen,
  onOpen,
}: {
  /** null = 还没读到。 */
  inbox: DriverInbox | null;
  error: string | null;
  /** 底色跟这位客人在 Routes 上那一块相同。 */
  isGreen: (order: string) => boolean;
  onOpen: (order: string) => void;
}) {
  return (
    <>
      <div className="mprog">
        <span>Newest first · your run only</span>
      </div>
      <div>
        {inbox?.threads.map((t) => (
          <button
            key={t.order_number}
            type="button"
            className={cn(
              "th",
              isGreen(t.order_number) && "gr",
              t.unread && "un",
            )}
            onClick={() => onOpen(t.order_number)}
          >
            <div className="t1">
              <b>{t.guest_name}</b>
              <span className="time">{t.last.time}</span>
            </div>
            <div className="t2">
              {dots([
                t.pickup_location,
                t.pickup_time,
                t.pax ? `${t.pax} pax` : "",
              ])}
            </div>
            <div className="t3">
              {t.unread ? <span className="rd" /> : null}
              {t.last.from === "you"
                ? "You: "
                : t.last.from === "guest"
                  ? ""
                  : "Office: "}
              {t.last.text}
            </div>
          </button>
        ))}
      </div>
      {inbox && !inbox.threads.length ? (
        <p className="m-empty">No messages from your guests yet.</p>
      ) : null}
      {error ? (
        <p className="gl-err" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

/** 对话里的一条；notes = 只写在这一次打开的页面上的灰字（没带地图链接）。 */
type Line = { message: DriverMessage; noMap?: boolean };

/**
 * 一位客人的对话，下面是快捷回复。
 * ⚠️ 快捷回复点一下就真发给客人（旧页就这样，Annie 定的）。打开对话 = 已读；预览不算已读、不能发。
 */
export function DriverThreadView({
  order,
  date,
  hrId,
  callUrl,
  replies,
  onRead,
  onBack,
}: {
  order: string;
  date: string;
  /** 办公室看的只读预览：看的是哪位司机。 */
  hrId: string | null;
  callUrl: string | null;
  replies: readonly QuickReply[];
  /** 记了已读：标签上的数字、行上的红点跟着变。 */
  onRead: (order: string, unreadTotal: number) => void;
  onBack: () => void;
}) {
  const preview = hrId !== null;
  const [talk, setTalk] = useState<DriverConversation | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  /** 连点两下只发一次：disabled 要等重画才生效。 */
  const sendingRef = useRef(false);
  const alive = useRef(true);
  const readCallback = useRef(onRead);
  useEffect(() => {
    readCallback.current = onRead;
  });

  useEffect(() => {
    alive.current = true;
    let current = true;
    void (async () => {
      try {
        const next = await fetchDriverConversation(order, date, hrId);
        if (!current) return;
        setTalk(next);
        setLines(next.messages.map((message) => ({ message })));
        if (hrId !== null) return;
        const r = await markConversationRead(order, date);
        // 已经记成已读了：就算人已经退回去，红点和数字也要跟着变。
        readCallback.current(order, r.unread_total || 0);
      } catch (e) {
        if (current) setError(fieldError(e, LOAD_FAILED));
      }
    })();
    return () => {
      current = false;
      alive.current = false;
    };
  }, [order, date, hrId]);

  const send = useCallback(
    async (reply: QuickReply) => {
      if (sendingRef.current) return;
      sendingRef.current = true;
      setSending(true);
      setError(null);
      try {
        const r = await sendQuickReply(order, reply.id, date);
        if (!alive.current) return;
        setLines((prev) => [
          ...prev,
          { message: r.message, noMap: r.message.bus_map === "unavailable" },
        ]);
        if (!r.ok) {
          setError(
            "The text did not go through. Call the guest or the office.",
          );
        }
      } catch (e) {
        if (alive.current) setError(fieldError(e, LOAD_FAILED));
      } finally {
        sendingRef.current = false;
        if (alive.current) setSending(false);
      }
    },
    [order, date],
  );

  const canReply = !!talk?.can_reply;
  return (
    <>
      <div className="thd">
        <button
          type="button"
          className="thd-back"
          aria-label="Back to messages"
          onClick={onBack}
        >
          ‹
        </button>
        <span className="thd-who">
          <b>{talk?.guest_name}</b>
          <small>{dots([talk?.pickup_location, talk?.pickup_time])}</small>
        </span>
        {talk && callUrl ? (
          <a className="thd-call" href={callUrl}>
            Call
          </a>
        ) : null}
      </div>
      <div className="msgs">
        {lines.map(({ message, noMap }, i) => (
          <MessageBubble key={i} message={message} noMap={noMap} />
        ))}
        {talk && !lines.length ? (
          <div className="mnote">No messages from this guest yet.</div>
        ) : null}
      </div>
      {error ? (
        <p className="gl-err" role="alert">
          {error}
        </p>
      ) : null}
      {talk && (canReply || preview) ? (
        <div>
          <div className="qh">Tap to send</div>
          <div className={preview ? "qb g-btns-preview" : "qb"}>
            {replies.map((r) => (
              <button
                key={r.id}
                type="button"
                disabled={preview || sending}
                onClick={() => void send(r)}
              >
                {r.body}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {talk && !canReply && !preview ? (
        <p className="m-hint">You can send messages on the day of the run.</p>
      ) : null}
    </>
  );
}

function MessageBubble({
  message: m,
  noMap,
}: {
  message: DriverMessage;
  noMap?: boolean;
}) {
  const failed = m.status === "failed";
  return (
    <>
      <div
        className={cn(
          "m",
          m.from === "guest" ? "in" : m.from === "you" ? "out" : "office",
          failed && "failed",
        )}
      >
        {m.text}
        <small>
          {dots([
            m.from === "guest"
              ? ""
              : m.from === "you"
                ? "You"
                : m.name || "Office",
            m.time,
            m.from === "guest" && m.channel === "web" ? "via web" : "",
            failed ? "not delivered" : "",
          ])}
        </small>
      </div>
      {noMap ? (
        <div className="mnote">
          Sent without bus map: bus location not available.
        </div>
      ) : null}
    </>
  );
}
