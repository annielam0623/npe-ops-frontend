"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { fieldError } from "@/lib/field-api";
import {
  type DriverDay,
  type DriverInbox,
  type DriverPreviewDay,
  fetchDriverInbox,
  fetchQuickReplies,
  type QuickReply,
} from "@/lib/field-driver-api";

import { DRIVER_HOWTO, DRIVER_HOWTO_AVAILABILITY } from "./driver-howto";
import {
  DriverInboxList,
  DriverThreadView,
  type RowMessages,
} from "./driver-messages";
import { type DriverMode, hasCard } from "./driver-parts";
import { DriverRelayList } from "./driver-relay";
import { DriverTourList, DriverTourNumbers } from "./driver-tour";

import "./driver.css";

type View =
  { kind: "run" } | { kind: "inbox" } | { kind: "thread"; order: string };

/** 每张单在 Routes 上那一块是不是深绿底、能拨的号码（同一单几行时底色取第一行，号码取第一个能拨的）。 */
function rowsByOrder(day: DriverDay) {
  const rows = new Map<string, { green: boolean; callUrl: string | null }>();
  const add = (order: string, green: boolean, callUrl: string | null) => {
    const row = rows.get(order);
    if (!row) rows.set(order, { green, callUrl });
    else row.callUrl ??= callUrl;
  };
  for (const seg of day.segments) {
    if (seg.tour_compact) continue;
    if (seg.manifest) {
      seg.manifest.blocks.forEach((block, i) =>
        block.guests.forEach((g) =>
          add(g.message_order, i % 2 === 0, g.call_url || null),
        ),
      );
    } else {
      seg.relay?.blocks.forEach((block, i) =>
        block.guests.forEach((g) =>
          add(g.order_number, i % 2 === 0, g.call_url || null),
        ),
      );
    }
  }
  return rows;
}

/** 司机页正文：Routes / Messages 两个标签 + How to use。司机本人的页和办公室的只读预览共用。 */
export function DriverBody({
  day,
  preview = null,
  readAt,
  onChanged,
}: {
  day: DriverDay;
  /** 办公室看的只读预览：看的是谁，和按他的视角算好的 Messages。 */
  preview?: { hrId: string; messages: DriverPreviewDay["messages"] } | null;
  /** 这份名单什么时候开始读的（performance.now）。 */
  readAt: number;
  onChanged: () => void;
}) {
  const date = day.view_date;
  const live = !preview && day.show_messages;
  const [view, setView] = useState<View>({ kind: "run" });
  const [inbox, setInbox] = useState<DriverInbox | null>(
    preview?.messages?.inbox ?? null,
  );
  const [inboxError, setInboxError] = useState<string | null>(
    // 预览的 Messages 跟名单一起来；null = 读不出来，不能空着像没有消息。
    preview && !preview.messages ? "Could not load the messages." : null,
  );
  const [replies, setReplies] = useState<QuickReply[] | null>(
    preview ? (preview.messages?.templates ?? []) : null,
  );
  const latest = useRef(0);
  const loading = useRef(false);

  /** quiet = 打开页面时读的那一次：读不到就当没有消息，不出红字（同旧页）。 */
  const loadInbox = useCallback(
    async (quiet: boolean) => {
      const mine = ++latest.current;
      loading.current = true;
      setInboxError(null);
      try {
        const next = await fetchDriverInbox(date);
        if (mine === latest.current) setInbox(next);
      } catch (e) {
        if (mine === latest.current && !quiet) {
          setInboxError(
            fieldError(e, "Could not load. Check your signal and try again."),
          );
        }
      } finally {
        if (mine === latest.current) loading.current = false;
      }
    },
    [date],
  );

  const loadReplies = useCallback(async () => {
    try {
      setReplies(await fetchQuickReplies());
    } catch {
      // 读不到就先没有快捷回复；下次打开对话再读。
    }
  }, []);

  // 名单每重读一次，Messages 也跟着重读一次（旧页存好后是整页重新载入）。
  useEffect(() => {
    if (live) void loadInbox(true);
  }, [live, loadInbox, readAt]);
  useEffect(() => {
    if (live) void loadReplies();
  }, [live, loadReplies]);

  const rows = useMemo(() => rowsByOrder(day), [day]);
  const threads = useMemo(
    () => new Map(inbox?.threads.map((t) => [t.order_number, t])),
    [inbox],
  );

  function show(next: View) {
    setView(next);
    window.scrollTo(0, 0);
  }
  function openInbox() {
    show({ kind: "inbox" });
    if (live) void loadInbox(false);
  }
  function openThread(order: string) {
    show({ kind: "thread", order });
    if (live && !replies) void loadReplies();
  }

  const onRead = useCallback(
    (order: string, unreadTotal: number) => {
      // 还在路上的那次收件箱是记已读之前读的 ⇒ 作废、重读，免得红点又回来。
      if (loading.current) void loadInbox(true);
      setInbox((prev) => ({
        unread_total: unreadTotal,
        threads: (prev?.threads ?? []).map((t) =>
          t.order_number === order ? { ...t, unread: false } : t,
        ),
      }));
    },
    [loadInbox],
  );

  const rowMessages: RowMessages = {
    of: (order) => {
      const t = threads.get(order);
      return t?.unread ? { text: t.last_guest_text } : undefined;
    },
    open: openThread,
  };
  const mode: DriverMode = {
    viewDate: date,
    isToday: day.is_today,
    canMarkRelay: day.can_mark_relay && !preview,
    opensNote: preview ? null : day.opens_note,
    preview: !!preview,
  };
  const onRun = view.kind === "run";
  const unread = inbox?.unread_total ?? 0;

  return (
    <>
      <nav className="tabs" aria-label="Driver sections">
        <button
          type="button"
          className={onRun ? "tab on" : "tab"}
          aria-current={onRun ? "page" : undefined}
          onClick={() => show({ kind: "run" })}
        >
          Routes
        </button>
        {day.show_messages ? (
          <button
            type="button"
            className={onRun ? "tab" : "tab on"}
            aria-current={onRun ? undefined : "page"}
            onClick={openInbox}
          >
            Messages{unread ? <b>{unread}</b> : null}
          </button>
        ) : null}
      </nav>

      {/* 藏起来、不拆掉：看完对话回来，正在改的餐还在。 */}
      <div hidden={!onRun}>
        <Routes
          day={day}
          mode={mode}
          readAt={readAt}
          rowMessages={rowMessages}
          onChanged={onChanged}
        />
      </div>
      {view.kind === "inbox" ? (
        <DriverInboxList
          inbox={inbox}
          error={inboxError}
          isGreen={(order) => !!rows.get(order)?.green}
          onOpen={openThread}
        />
      ) : null}
      {view.kind === "thread" ? (
        <DriverThreadView
          key={view.order}
          order={view.order}
          date={date}
          hrId={preview?.hrId ?? null}
          callUrl={preview ? null : (rows.get(view.order)?.callUrl ?? null)}
          replies={replies ?? []}
          onRead={onRead}
          onBack={openInbox}
        />
      ) : null}

      <details className="howto">
        <summary>📖 How to use — Today</summary>
        <ol>
          {day.show_availability && !preview ? (
            <li>{DRIVER_HOWTO_AVAILABILITY}</li>
          ) : null}
          {DRIVER_HOWTO.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </details>
    </>
  );
}

/** 这一段的名单读不出来；别的段照常。预览里没有重读，刷新页面就行。 */
function ListNotRead({ onRetry }: { onRetry: (() => void) | null }) {
  return (
    <div role="alert">
      <p className="gl-err">
        Could not load the guest list for this run. Try again, or call dispatch.
      </p>
      {onRetry ? (
        <button type="button" className="retry" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

function Routes({
  day,
  mode,
  readAt,
  rowMessages,
  onChanged,
}: {
  day: DriverDay;
  mode: DriverMode;
  readAt: number;
  rowMessages: RowMessages;
  onChanged: () => void;
}) {
  if (!day.segments.length) {
    return (
      <section className="empty">
        <p className="big">Nothing scheduled today</p>
        <p className="sm">You have no runs assigned for {day.today_label}.</p>
        <p className="sm quiet">If that looks wrong, call dispatch.</p>
      </section>
    );
  }
  return (
    <>
      <div className="day">
        {day.segments.map((seg) => {
          const card = hasCard(seg);
          /** 一天多段、没选团时，段名写在顶上，卡片里不再写。 */
          const titled = day.segments.length > 1 || seg.tour_unset;
          const tour = !!seg.tour_compact || !!seg.manifest?.blocks.length;
          return (
            <section
              key={seg.id}
              className={tour ? "seg seg-tour" : "seg"}
              data-segment={seg.id}
            >
              {titled || !card ? (
                <div className="seg-title">
                  {seg.kind ? (
                    <span className="seg-kind">{seg.kind}</span>
                  ) : null}
                  <span
                    className={seg.tour_unset ? "seg-name pending" : "seg-name"}
                  >
                    {seg.title}
                  </span>
                  {seg.when ? (
                    <span className="seg-when">{seg.when}</span>
                  ) : null}
                  {seg.van && !card ? (
                    <span className="van">{seg.van}</span>
                  ) : null}
                </div>
              ) : null}
              {seg.crew_line ? (
                <div className="seg-crew">{seg.crew_line}</div>
              ) : null}
              {seg.relay || tour ? null : seg.stops.length ? (
                <ol className="stops">
                  {seg.stops.map((stop, i) => (
                    <li key={i} className="stop">
                      <span className="stop-n">{i + 1}</span>
                      <span className="stop-body">
                        <span className="stop-hotel">{stop.hotel}</span>
                        {stop.spot ? (
                          <span className="stop-spot">{stop.spot}</span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="seg-empty">No stops assigned to this run yet.</p>
              )}
              {seg.tour_compact ? (
                <DriverTourNumbers
                  seg={seg}
                  numbers={seg.tour_compact}
                  titled={titled}
                  mode={mode}
                />
              ) : seg.manifest ? (
                <DriverTourList
                  seg={seg}
                  manifest={seg.manifest}
                  titled={titled}
                  mode={mode}
                  readAt={readAt}
                  rowMessages={rowMessages}
                  onChanged={onChanged}
                />
              ) : seg.load_failed ? (
                <ListNotRead onRetry={mode.preview ? null : onChanged} />
              ) : seg.bus_tour ? (
                <p className="seg-pending">
                  Guest list not uploaded yet. It will appear here once dispatch
                  uploads it.
                </p>
              ) : seg.relay ? (
                <DriverRelayList
                  relay={seg.relay}
                  van={seg.van}
                  mode={mode}
                  readAt={readAt}
                  rowMessages={rowMessages}
                />
              ) : (
                <p className="seg-pending">
                  Guest list is not connected yet — it will appear here.
                </p>
              )}
            </section>
          );
        })}
      </div>
      {day.other_vans.length ? (
        <>
          <div className="sect-h">
            <span className="n">Other vehicles</span>
            <span className="c">{day.other_vans.length}</span>
          </div>
          <ul className="others">
            {day.other_vans.map((v, i) => (
              <li key={`${v.van}|${v.driver}|${i}`} className="other">
                {v.van ? <span className="v">{v.van}</span> : null}
                <span className="d">{v.driver}</span>
                <span className="ro">view</span>
                <span className="s">
                  {v.stop_count} stop{v.stop_count === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}
