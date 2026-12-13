"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { usePhoneInfo } from "@/components/ui/phone";
import {
  agencyAttachmentUrl,
  fetchAgencyEmails,
  postAgencyReply,
} from "@/lib/agency-emails-api";
import { describeError, isStatus } from "@/lib/api-errors";
import { backendGuest } from "@/lib/send-outcome";
import { cn } from "@/lib/utils";
import type { AgencyEmail } from "@/types/agency-emails";

/**
 * G444 Agency emails（preview https://claude.ai/artifact/TKhg7Amn5su1Df6HuugVYc，Annie 2026-12-12「动手，今天做完」）：
 * 旅行社 / 公共邮箱来的信挂在每张提到的单上，跟客人对话分开放。
 * - variant "card"：订单页最下面一张卡（没有信也出，写 No agency emails for this order.）；
 * - variant "drawer"：Tracking 对话抽屉里对话上面一块（没有信就不出）。
 * 每封一行（时间 · 发件地址 · 主题 · 📎 附件数），点开看全文、附件、Also on、已回的话、回复框；一次只展开一封。
 * 回复先写好再按 Send（蓝色提交键）；结果绿字 / 红字；发完重读一次，回的话出现在那封信下面。
 *
 * 数据从哪来：GET /booking-notes/agency/by-order/{单号}（TG / Rezdy 两个号都算）；附件 GET /booking-notes/agency/attachments/{id}。
 * 到哪去：回复 POST /booking-notes/agency/reply ⇒ 邮件发到那封信的发件地址、存进它的 replies；不进客人对话，不改「需要处理」。
 */

export const AGENCY_EMAILS_HOW_TO =
  "Agency emails at the bottom of the page are emails from agencies and partners that mention this order. Click one to read it, open its attachments, or reply to the agency right there. Your reply goes by email to the address it came from and is not added to the guest conversation. The same email shows on every order it mentions.";

/** 后端改成只存回复正文、不存附件的那天（12/12 以前收到的信）。 */
const FULL_FROM = "2026-12-12";

type Tone = "light" | "dark";
type Result = { ok: boolean; text: string };

/** "2026-12-12 09:14" ⇒ "12/12 09:14"（同对话的写法，洛杉矶时间原样）。 */
function shortTime(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}:\d{2})/.exec(s);
  return m ? `${Number(m[2])}/${Number(m[3])} ${m[4]}` : s;
}

function fileSize(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** 「Also on」先列几个：名单信会挂 20+ 张单（后端判据：附件 / 引用里的单号全算），多的收成「+N more」。 */
const ALSO_SHOWN = 8;

const reSubject = (s: string) => `Re: ${s.replace(/^\s*re:\s*/i, "")}`;

export function AgencyEmails({
  orderNumber,
  variant,
  tone = "light",
  canReply,
  onUnauthorized,
  onReplied,
}: {
  orderNumber: string;
  variant: "card" | "drawer";
  tone?: Tone;
  /** messages.reply：没有就只看不回。 */
  canReply: boolean;
  onUnauthorized?: () => void;
  /**
   * 回复后（后端回了结果，发成功或没发出都给）：外面重读处理状态。G444 补修（Annie 指出 G283「回复了就算处理过」）：
   * 发成功、这封信只挂一张单时，后端把那张单标已处理，同 by-order 回复客人 ⇒ Tracking 抽屉照回复客人后的刷新方式重读。
   */
  onReplied?: () => void;
}) {
  const [emails, setEmails] = useState<AgencyEmail[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [texts, setTexts] = useState<Record<number, string>>({});
  const [results, setResults] = useState<Record<number, Result>>({});
  const [sending, setSending] = useState<number | null>(null);
  /** 手机：回复框默认收起，点 Reply 才展开（新增表单默认收起）。 */
  const [phoneReply, setPhoneReply] = useState<Record<number, boolean>>({});
  const [alsoAll, setAlsoAll] = useState<Record<number, boolean>>({});
  const info = usePhoneInfo("About agency emails", { onPaper: tone === "light" });
  // 抽屉那边传进来的 onUnauthorized 每次渲染都是新的：放 ref 里，不让它触发重读。
  const unauthRef = useRef(onUnauthorized);
  const repliedRef = useRef(onReplied);
  useEffect(() => {
    unauthRef.current = onUnauthorized;
    repliedRef.current = onReplied;
  });

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const data = await fetchAgencyEmails(orderNumber, signal);
        if (signal?.aborted) return;
        setEmails(Array.isArray(data?.emails) ? data.emails : []);
        setLoadError(null);
      } catch (error) {
        if (signal?.aborted) return;
        if (isStatus(error, 401)) {
          unauthRef.current?.();
          return;
        }
        // 404 = 后端还没有这个接口（旧后端）：当成没有信，抽屉不出这块、卡片写 No agency emails。
        if (isStatus(error, 404)) {
          setEmails([]);
          setLoadError(null);
          return;
        }
        setLoadError(describeError(error));
      }
    },
    [orderNumber],
  );

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load]);

  async function send(e: AgencyEmail) {
    const body = (texts[e.id] ?? "").trim();
    if (!body || sending !== null) return;
    setSending(e.id);
    setResults((r) => {
      const next = { ...r };
      delete next[e.id];
      return next;
    });
    try {
      const res = await postAgencyReply(e.id, body);
      const outcome =
        backendGuest(res.outcome) ?? (res.status === "sent" ? "sent" : "failed");
      if (outcome === "sent") {
        setResults((r) => ({ ...r, [e.id]: { ok: true, text: `Sent to ${e.from_address}` } }));
        setTexts((t) => ({ ...t, [e.id]: "" }));
        await load();
      } else {
        setResults((r) => ({
          ...r,
          [e.id]: {
            ok: false,
            text: `Not sent${res.status && res.status !== "failed" ? ` (${res.status})` : ""}. The email did not go out; try again.`,
          },
        }));
        await load();
      }
      repliedRef.current?.();
    } catch (error) {
      if (isStatus(error, 401)) {
        unauthRef.current?.();
      } else {
        setResults((r) => ({ ...r, [e.id]: { ok: false, text: `Not sent: ${describeError(error)}` } }));
      }
    } finally {
      setSending(null);
    }
  }

  const dark = tone === "dark";
  const drawer = variant === "drawer";
  const list = emails ?? [];

  // 抽屉：没有信 / 还在读 ⇒ 不出这块（抽屉跟以前一样）；读不到写一行红字。
  if (drawer && !loadError && list.length === 0) return null;

  const c = {
    title: dark ? "text-[#93c5fd]" : "text-[#1d4ed8] night:text-[#93c5fd]",
    muted: dark ? "text-white/55" : "text-[#475569] night:text-white/55",
    ink: dark ? "text-[#e0eaf6]" : "text-[#1a1a1a] night:text-white/90",
    line: dark ? "border-white/10" : "border-black/[.08] night:border-white/10",
    hover: dark ? "hover:bg-white/[.05]" : "hover:bg-[#f8fafc] night:hover:bg-white/[.04]",
    box: dark
      ? "border-white/10 bg-white/[.04]"
      : "border-black/[.08] bg-[#f8fafc] night:border-white/10 night:bg-white/[.04]",
    chip: dark
      ? "border-white/20 text-sky-300"
      : "border-[#cbd5e1] text-[#378ADD] night:border-white/20 night:text-sky-300",
    input: dark
      ? "border-white/15 bg-[#0f2035] text-[#e0eaf6] placeholder:text-white/35"
      : "border-[#cbd5e1] bg-white text-[#1a1a1a] night:border-white/15 night:bg-white/[.06] night:text-white/90",
    ok: "font-semibold text-[#16a34a]",
    bad: "font-semibold text-[#dc2626]",
  };

  const rows = list.map((e) => {
    const open = openId === e.id;
    const also = e.orders.filter((o) => o !== orderNumber);
    const result = results[e.id];
    const old = e.received_at.slice(0, 10) < FULL_FROM;
    const showReply = !!phoneReply[e.id];
    const alsoShown = alsoAll[e.id] ? also : also.slice(0, ALSO_SHOWN);
    return (
      <div
        key={e.id}
        data-agency-email={e.id}
        className={cn("border-t first:border-t-0", c.line)}
      >
        <button
          type="button"
          aria-expanded={open}
          data-agency-row={e.id}
          onClick={() => setOpenId(open ? null : e.id)}
          className={cn(
            "grid w-full cursor-pointer items-center gap-x-2.5 px-0.5 text-left text-[12px]",
            drawer
              ? "grid-cols-[minmax(0,auto)_minmax(0,1fr)_auto] py-1.5"
              : "grid-cols-[110px_minmax(0,190px)_minmax(0,1fr)_auto] py-2 max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-y-0.5",
            c.hover,
          )}
        >
          <span className={cn("whitespace-nowrap", c.muted, !drawer && "max-sm:order-2 max-sm:text-[11px]")}>
            {shortTime(e.received_at)}
          </span>
          <span
            className={cn(
              "truncate",
              c.muted,
              drawer ? "hidden" : "max-sm:order-3 max-sm:col-span-2 max-sm:text-[11px]",
            )}
            title={e.from_address}
          >
            {e.from_address}
          </span>
          <span
            className={cn("truncate font-semibold", c.ink, !drawer && "max-sm:order-1 max-sm:col-span-2")}
            title={drawer ? `${e.from_address} · ${e.subject}` : e.subject}
          >
            {e.subject || "(no subject)"}
          </span>
          <span className={cn("whitespace-nowrap", c.muted, !drawer && "max-sm:order-2")}>
            {e.attachments.length ? `📎 ${e.attachments.length} ` : ""}
            {open ? "▾" : "▸"}
          </span>
        </button>
        {open ? (
          <div data-agency-open className="px-0.5 pt-1 pb-3.5 text-[12px]">
            {drawer ? (
              <div className={cn("mb-1 text-[11px]", c.muted)}>From {e.from_address}</div>
            ) : null}
            <div
              data-agency-body
              className={cn(
                "max-h-[240px] overflow-auto rounded-lg border px-3 py-2.5 text-[12.5px] leading-[1.55] [overflow-wrap:anywhere] whitespace-pre-wrap",
                c.box,
                c.ink,
              )}
            >
              {e.body}
            </div>
            {old && e.attachments.length === 0 ? (
              <p data-agency-old className={cn("mt-1.5 text-[11.5px]", c.muted)}>
                Received before 12/12/2026: only the reply text was kept, no attachments.
              </p>
            ) : null}
            {e.attachments.length ? (
              <>
                <div className={cn("mt-2.5 mb-1 text-[11px]", c.muted)}>Attachments</div>
                <div className="flex flex-wrap gap-1.5">
                  {e.attachments.map((a) => (
                    <a
                      key={a.id}
                      data-agency-attachment={a.id}
                      href={agencyAttachmentUrl(a.id)}
                      target="_blank"
                      rel="noreferrer"
                      className={cn(
                        "inline-flex max-w-full items-center gap-1.5 rounded-[7px] border px-2 py-0.5 text-[12px] hover:underline",
                        c.chip,
                      )}
                    >
                      <span aria-hidden>📎</span>
                      <span className="truncate">{a.filename}</span>
                      <small className={c.muted}>{fileSize(a.size)}</small>
                    </a>
                  ))}
                </div>
              </>
            ) : null}
            {also.length ? (
              <div data-agency-also className={cn("mt-2.5 flex flex-wrap items-center gap-1 text-[11px]", c.muted)}>
                <span className="mr-0.5">Also on ({also.length}):</span>
                {alsoShown.map((o) => (
                  <a
                    key={o}
                    href={`/orders/${encodeURIComponent(o)}`}
                    target={drawer ? "_blank" : undefined}
                    rel="noreferrer"
                    className={cn("inline-block rounded-md border px-1.5 text-[11.5px] hover:underline", c.chip)}
                  >
                    {o}
                  </a>
                ))}
                {also.length > ALSO_SHOWN ? (
                  <button
                    type="button"
                    data-agency-also-more
                    onClick={() => setAlsoAll((a) => ({ ...a, [e.id]: !a[e.id] }))}
                    className={cn("cursor-pointer px-1 text-[11.5px] underline", c.muted)}
                  >
                    {alsoAll[e.id] ? "Show less" : `+${also.length - ALSO_SHOWN} more`}
                  </button>
                ) : null}
              </div>
            ) : null}
            {e.replies.length ? (
              <>
                <div className={cn("mt-2.5 mb-1 text-[11px]", c.muted)}>Replies</div>
                {e.replies.map((r) => (
                  <div
                    key={r.id}
                    data-agency-reply={r.id}
                    className="my-1.5 border-l-2 border-[#93c5fd] py-0.5 pl-2.5"
                  >
                    <div className={cn("text-[11px]", c.muted)}>
                      {r.author || "—"} · {shortTime(r.created_at)} ·{" "}
                      {r.email_status === "sent" ? (
                        <span className={c.ok}>Sent</span>
                      ) : (
                        <span className={c.bad}>Not sent</span>
                      )}
                    </div>
                    <div className={cn("[overflow-wrap:anywhere] whitespace-pre-wrap", c.ink)}>{r.body}</div>
                  </div>
                ))}
              </>
            ) : null}
            {canReply ? (
              <>
                {showReply ? null : (
                  <button
                    type="button"
                    data-agency-phone-reply
                    onClick={() => setPhoneReply((p) => ({ ...p, [e.id]: true }))}
                    className={cn(
                      "mt-2.5 cursor-pointer rounded-md border px-2.5 py-1 text-[12px] sm:hidden",
                      dark ? "border-white/20 text-white/80" : "border-[#cbd5e1] text-[#334155]",
                    )}
                  >
                    Reply
                  </button>
                )}
                <div data-agency-reply-form className={showReply ? "" : "max-sm:hidden"}>
                  <div className={cn("mt-2.5 mb-1 text-[11px]", c.muted)}>Reply</div>
                  <textarea
                    data-agency-reply-text
                    aria-label={`Reply to ${e.from_address}`}
                    placeholder="Reply to the agency…"
                    rows={3}
                    value={texts[e.id] ?? ""}
                    disabled={sending === e.id}
                    onChange={(ev) => setTexts((t) => ({ ...t, [e.id]: ev.target.value }))}
                    className={cn(
                      "block min-h-[64px] w-full resize-y rounded-[7px] border px-2.5 py-2 font-[inherit] text-[13px] outline-none",
                      c.input,
                    )}
                  />
                  <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
                    <span className={cn("min-w-0 text-[11.5px] [overflow-wrap:anywhere]", c.muted)}>
                      Sends to {e.from_address} · Subject: {reSubject(e.subject)}
                    </span>
                    <button
                      type="button"
                      data-agency-send={e.id}
                      onClick={() => void send(e)}
                      disabled={sending !== null || !(texts[e.id] ?? "").trim()}
                      className="ml-auto cursor-pointer rounded-md bg-[#3b82f6] px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-[#2563eb] disabled:cursor-default disabled:opacity-50"
                    >
                      {sending === e.id ? "Sending…" : "Send"}
                    </button>
                  </div>
                </div>
              </>
            ) : null}
            {result ? (
              <p
                data-agency-result={result.ok ? "ok" : "bad"}
                role={result.ok ? "status" : "alert"}
                className={cn("mt-1.5", result.ok ? c.ok : c.bad)}
              >
                {result.text}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  });

  const body = loadError ? (
    <p data-agency-error role="alert" className={cn("py-1 text-[12px]", c.bad)}>
      Could not load agency emails.
    </p>
  ) : emails === null ? (
    <p className={cn("p-3.5 text-center text-[13px]", c.muted)}>Loading…</p>
  ) : list.length === 0 ? (
    <p data-agency-empty className={cn("p-3.5 text-center text-[13px]", c.muted)}>
      No agency emails for this order.
    </p>
  ) : (
    rows
  );

  if (drawer) {
    return (
      <section
        aria-label="Agency emails"
        data-agency-emails="drawer"
        className={cn(
          "border-b px-3.5 py-2",
          dark ? "border-white/10 bg-white/[.03]" : "border-[#e2e8f0] bg-[#f8fafc]",
        )}
      >
        <h3 className={cn("mb-1 flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.6px] uppercase", c.title)}>
          Agency emails
          <span className={cn("font-medium tracking-normal normal-case", c.muted)}>{list.length || ""}</span>
        </h3>
        <div className="max-h-[230px] overflow-y-auto">{body}</div>
      </section>
    );
  }

  return (
    <section
      aria-label="Agency emails"
      data-agency-emails="card"
      className="mt-4 min-w-0 rounded-[10px] border-[0.5px] border-black/10 bg-paper px-4 py-3.5 night:border-white/10 night:bg-white/[.04]"
    >
      <h3 className={cn("mb-2.5 flex items-center gap-2 text-[11px] font-semibold tracking-[0.6px] uppercase", c.title)}>
        Agency emails
        {list.length ? (
          <span className={cn("font-medium tracking-normal normal-case", c.muted)}>{list.length}</span>
        ) : null}
        {info.button}
      </h3>
      <p className={cn("mb-2 text-[11.5px] sm:hidden", info.hide, c.muted)}>
        Emails from agencies and partners that mention this order. Click one to read it, open its attachments or reply.
      </p>
      {body}
    </section>
  );
}
