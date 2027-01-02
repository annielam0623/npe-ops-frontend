"use client";

import {
  type CSSProperties,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { isStatus } from "@/lib/api-errors";
import { fetchUnhandledMessages } from "@/lib/dashboard-api";
import { cn } from "@/lib/utils";
import type { MessageLane, UnhandledMessage, UnhandledMessages } from "@/types";

import {
  CLOCK_TICK_MS,
  formatLocalClock,
  LANE_ACCENT,
  LANE_EMPTY_TEXT,
  LANE_LABEL,
  LANES,
  POLL_INTERVAL_MS,
  STALE_AFTER_FAILURES,
} from "./config";
import { MessageCard } from "./message-card";
import { ReplyDialog, replyLaneOf } from "./reply-dialog";
import { MultiOrderCard } from "./multi-order-card";
import { setVisibleInterval } from "@/lib/visible-poll";

export interface PollState {
  data: UnhandledMessages | null;
  /** 连续失败的轮数，成功一次清零。 */
  failures: number;
  lastSuccessAt: number | null;
  /**
   * 后端回 403（没有 messages.view，后端 d7 53a1a39d）：停止轮询，面板整个不出、不报错。
   * 例如总开关关着、前端照旧显示面板，但这个人在 Team 页没勾 messages.view。
   */
  forbidden: boolean;
}

/**
 * 每 60 秒拉一次 /api/notifications/unhandled。
 * 拉不到数据绝不能长得像「没有未处理消息」：保留上一轮的数据，同时由调用方显示故障提示。
 */
export function useUnhandledMessages(
  onUnauthorized: () => void,
  /** false = 不拉（没有 messages.view，后端 d7 53a1a39d 会 403）。 */
  enabled = true,
): PollState & { refresh: () => void } {
  const [state, setState] = useState<PollState>({
    data: null,
    failures: 0,
    lastSuccessAt: null,
    forbidden: false,
  });
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;
  // Multi Orders 卡片 Reply / Assign / Take action 成功后要立即重拉，不用等下一轮 60 秒。
  const loadRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let inFlight = false;
    // 401 后置为 true：之后每轮直接返回，不再请求（页面正在跳登录）。
    let stopped = false;

    async function load() {
      // 上一轮还没回来就跳过，不叠请求。
      if (inFlight || stopped) {
        return;
      }
      inFlight = true;
      try {
        const data = await fetchUnhandledMessages(controller.signal);
        setState({
          data,
          failures: 0,
          lastSuccessAt: Date.now(),
          forbidden: false,
        });
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        if (isStatus(error, 401)) {
          stopped = true;
          onUnauthorizedRef.current();
          return;
        }
        if (isStatus(error, 403)) {
          stopped = true;
          setState((prev) => ({ ...prev, data: null, forbidden: true }));
          return;
        }
        setState((prev) => ({ ...prev, failures: prev.failures + 1 }));
      } finally {
        inFlight = false;
      }
    }

    loadRef.current = () => void load();
    void load();
    const stopPoll = setVisibleInterval(() => void load(), POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      stopPoll();
      controller.abort();
    };
  }, [enabled]);

  const refresh = useCallback(() => loadRef.current(), []);
  return { ...state, refresh };
}

/** WhatsApp 倒计时 / 等待时长自己走，不等 60 秒一轮的拉取；纯前端计时，不发请求。 */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function statusLine(state: PollState): string {
  const { data, failures, lastSuccessAt } = state;
  if (failures >= STALE_AFTER_FAILURES && lastSuccessAt !== null) {
    return `Not updating — last updated ${formatLocalClock(lastSuccessAt)}. Retrying every minute.`;
  }
  if (!data) {
    return failures > 0 ? "Could not load messages. Retrying…" : "Loading…";
  }
  // 成功时不写（旧页面 2026-10-02 Annie 定：日期和口径都拿掉，口径已在 How to use 里）。
  return "";
}

// 使用说明，Annie 2026-10-01 定稿：子弹列表、不加粗。
// ⚠️ 第 2、3 条是后端排序规则的书面版本，后端改排序就必须改它们。
const HELP_ITEMS = [
  "Clear pending replies and date-change requests by the end of the day.",
  "Priority: WhatsApp and date-change requests appear first, newest first. Reply to WhatsApp within 24 hours of the guest’s message.",
  "Other messages are sorted by departure, soonest first.",
  "Today’s Pickup: This morning’s send list. Tour & Tickets: Today onward.",
  "Scroll within each panel to see more. Click a message to reply to the guest right here.",
  "Replied to the guest and it went out (SMS or email sent)? It counts as handled and leaves the list. No reply needed? Select Take action to remove it. It reappears if the guest messages again.",
  // G444（preview TKhg7Amn5su1Df6HuugVYc 第 5 节原文）：公共邮箱的信不再出卡（后端过滤），挂在每张提到的单上；取代 G422 那句。
  "Emails from agencies and partners no longer get cards here. They show on each order they mention, under Agency emails at the bottom of the order page and in the Tracking chat window.",
  'Phone AI message cards are calls the phone AI could not match to a booking. Find the booking, click Assign, then call the guest back on the "Call back on" number.',
  // 顶栏铃铛（2027-01-02 加在这份清单最后，不另出键）。铃铛里放什么由后端判（/api/notices/bell），规则改了这里跟着改。
  "The bell at the top of every page lists notices that still need you: messages from staff, things not sent, today’s notices, and tasks passed to you.",
  "The number on the bell is how many are in the list. New orders that haven’t been sent are not in the bell. They stay in Notice on the Dashboard.",
  // 急事弹窗（G528）。催邮件是后端后一批，上线后再补进最后一句。
  "A popup means something needs to be fixed now. For today or tomorrow: Hoover Dam messages not sent, a missing pickup location, or a pickup time to choose. For any tour date: something the phone AI told a guest would be sent shortly. It shows to the Reservation Team on shift, or to their manager if no one is on shift.",
  "Open takes you to the page to fix it and shows your name as the person on it. I’m on it shows your name and keeps you on this page. Remind me in 10 min closes the popup for you only.",
  "If it still isn’t fixed 10 minutes after someone takes it, the popup comes back.",
];

export function MessagesSection({
  onUnauthorized,
  poll: state,
  inlineReply,
  replySwitch,
}: {
  onUnauthorized: () => void;
  /** 点卡片直接弹对话框（本批新功能，默认只 Super Admin 可用，Annie 2026-10-25）；false = 照旧跳 tracking 页。 */
  inlineReply: boolean;
  /** Super Admin 的「员工能不能用 Reply 弹框」开关；其他人不传。 */
  replySwitch?: React.ReactNode;
  /** 轮询状态由 Dashboard 取一次传进来（上面的统计块要同一份数据，不各拉各的）。 */
  poll: PollState & { refresh: () => void };
}) {
  // 新数据到了立刻按当前时刻算，不等下一次 30 秒的 tick。
  const now = Math.max(useNow(), state.lastSuccessAt ?? 0);
  // 刻意不记忆折叠状态：每次进来都展开（Annie 2026-09-12 定）。轮询不受折叠影响。
  const [collapsed, setCollapsed] = useState(false);
  // 📖 How to use 默认收起、不记忆（同旧页面 2026-10-02）。
  const [howtoOpen, setHowtoOpen] = useState(false);
  const status = statusLine(state);
  // 点 Reply 直接弹对话框（同 tracking 页那个），不用跳去 tracking 页。
  const [replying, setReplying] = useState<{
    lane: MessageLane;
    item: UnhandledMessage;
  } | null>(null);

  const { data, refresh } = state;
  const stale = state.failures >= STALE_AFTER_FAILURES;
  // Multi Orders：已回复、在等客人的卡（waiting）不显示，客人再来信（waiting 变回 false）才重新出现，
  // 和另外三条车道「回了就不在」一致（Annie 2026-10-30 答置顶 18：「我们已经回复了就要消失啊，客人再发回来才需要在这里显示」，
  // 取代 10-01 的「回过也留着、标 Replied · waiting for guest」）。后端 waiting = 处理时刻 ≥ 最后一条客人来信。
  const multiItems = (data?.lanes.multi ?? []).filter((it) => !it.waiting);
  // Multi Orders 窗口只在有卡片时出现（Annie 2026-10-01：平时还是原来的三个窗口）。
  const hasMulti = multiItems.length > 0;
  const totalCards = data
    ? LANES.reduce((n, lane) => n + (data.lanes[lane]?.length ?? 0), 0) +
      multiItems.length
    : 0;

  // G425：Notice「Phone AI message」的链接 /dashboard?multi_orders=<号码>：第一次拿到数据时滚到 Multi Orders 那张卡，
  // 粉色描边亮 3 秒（preview v3）。只做一次；那张卡已经处理掉（不在列表里）就什么都不做。
  const [highlightAddress, setHighlightAddress] = useState<string | null>(null);
  const highlightDoneRef = useRef(false);
  useEffect(() => {
    if (highlightDoneRef.current || !data) return;
    highlightDoneRef.current = true;
    const raw = new URLSearchParams(window.location.search).get("multi_orders");
    if (!raw) return;
    const cards = (data.lanes.multi ?? []).filter((it) => !it.waiting);
    // 没编码的「+1702…」会被读成空格开头：两种都认。
    const want = [raw, raw.replace(/^ /, "+")].find((a) =>
      cards.some((it) => it.address === a),
    );
    if (!want) return;
    setHighlightAddress(want);
    requestAnimationFrame(() => {
      document
        .querySelector(`[data-address="${CSS.escape(want)}"]`)
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }, [data]);
  useEffect(() => {
    if (!highlightAddress) return;
    const timer = setTimeout(() => setHighlightAddress(null), 3000);
    return () => clearTimeout(timer);
  }, [highlightAddress]);

  return (
    <section
      aria-labelledby="messages-title"
      className="db-section mb-[18px] flex flex-col rounded-[16px] border border-white/[.14] p-[14px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="inline-flex items-center gap-[9px]">
          <h2
            id="messages-title"
            className="db-title inline-flex items-center gap-[8px] text-[18px] tracking-[-.01em]"
          >
            Messages
            {/* 红胶囊永远是「未处理的数量」；0 时不挂（下面是绿色的全部处理完）。 */}
            {data && data.count > 0 ? <CountPill count={data.count} /> : null}
          </h2>
          <button
            type="button"
            aria-expanded={howtoOpen}
            aria-controls="messages-howto"
            title="How to use Messages"
            onClick={() => setHowtoOpen((o) => !o)}
            className={cn(
              "tag-glow inline-flex items-center gap-[5px] rounded-full border border-[#38bdf8]/45 py-0.5 pr-[9px] pl-[7px] text-xs font-semibold text-[#38bdf8] [--g:#38bdf8] hover:border-[#7dd3fc] hover:text-[#7dd3fc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38bdf8]",
              howtoOpen && "bg-[#38bdf8]/[.14]",
            )}
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden
              className="size-3.5 fill-none stroke-current stroke-2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z" />
              <path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z" />
            </svg>
            How to use
          </button>
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1">
          {replySwitch}
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-controls="messages-windows"
            onClick={() => setCollapsed((c) => !c)}
            className="inline-flex items-center gap-1.5 rounded px-0.5 py-1 text-[13px] font-semibold text-[#38bdf8] hover:text-[#7dd3fc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38bdf8]"
          >
            <span
              aria-hidden
              className={cn("transition-transform", collapsed && "-rotate-90")}
            >
              ⌄
            </span>
            {collapsed ? "Show" : "Collapse"}
          </button>
        </span>
      </div>

      {/* 两行分工不同：第一行是状态（成功时为空不占地方，故障时变黄），
          第二行是使用说明，点标题旁的 How to use 才展开（不跟着 Collapse 收）。 */}
      <div className="mt-[4px] mb-3 flex flex-col gap-[6px] text-[12px] text-white">
        {/* dashboard 改版（任务包阶段一）：每个窗口只露两张卡片。 */}
        <p className="text-white/60">
          Each window shows two messages — scroll inside a window for the rest.{" "}
          {inlineReply
            ? "Click a message to reply right here."
            : "Click a message to reply on its tracking page."}
        </p>
        <p
          role="status"
          className={cn(!status && "hidden", stale && "text-[#fbbf24]")}
        >
          {status}
        </p>
        <ul
          id="messages-howto"
          hidden={!howtoOpen}
          className="flex list-disc flex-col gap-[7px] rounded-[10px] border border-white/10 bg-white/[.03] py-3 pr-4 pl-[34px] leading-[1.6] font-light tracking-[.01em]"
        >
          {HELP_ITEMS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>

      <div id="messages-windows">
        {data ? (
          totalCards > 0 ? (
            <div
              className={cn(
                "grid grid-cols-1 items-start gap-3",
                hasMulti
                  ? "min-[981px]:grid-cols-2 min-[1281px]:grid-cols-4"
                  : "min-[981px]:grid-cols-3",
              )}
            >
              {LANES.map((lane) => (
                <LaneWindow
                  key={lane}
                  lane={lane}
                  items={data.lanes[lane] ?? []}
                  today={data.today}
                  windowEnd={data.window_end}
                  collapsed={collapsed}
                  now={now}
                  onChanged={refresh}
                  onUnauthorized={onUnauthorized}
                  inlineReply={inlineReply}
                  onReply={(item) => setReplying({ lane, item })}
                />
              ))}
              {/* 第四个窗口放 Tickets 后面（Annie 2026-10-01 接受的建议）。 */}
              {hasMulti ? (
                <LaneWindow
                  key="multi"
                  lane="multi"
                  items={multiItems}
                  today={data.today}
                  windowEnd={data.window_end}
                  collapsed={collapsed}
                  highlightAddress={highlightAddress}
                  now={now}
                  onChanged={refresh}
                  onUnauthorized={onUnauthorized}
                  inlineReply={inlineReply}
                  onReply={(item) =>
                    setReplying({ lane: replyLaneOf(item), item })
                  }
                />
              ) : null}
            </div>
          ) : collapsed ? null : (
            <AllClear />
          )
        ) : null}
      </div>
      {replying ? (
        <ReplyDialog
          lane={replying.lane}
          item={replying.item}
          onClose={() => setReplying(null)}
          onChanged={refresh}
          onUnauthorized={onUnauthorized}
        />
      ) : null}
    </section>
  );
}

function CountPill({ count }: { count: number }) {
  return (
    <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#dc3545] px-1.5 text-[10px] leading-none font-bold whitespace-nowrap text-white tabular-nums">
      {count}
    </span>
  );
}

function LaneWindow({
  lane,
  items,
  today,
  windowEnd,
  collapsed,
  now,
  onChanged,
  onUnauthorized,
  inlineReply,
  onReply,
  highlightAddress = null,
}: {
  lane: MessageLane;
  items: UnhandledMessage[];
  today: string;
  windowEnd: string;
  collapsed: boolean;
  now: number;
  onChanged: () => void;
  onUnauthorized: () => void;
  inlineReply: boolean;
  onReply: (item: UnhandledMessage) => void;
  /** Notice 链接 ?multi_orders= 指着的那张卡（只 Multi Orders 窗口用）。 */
  highlightAddress?: string | null;
}) {
  const accent = LANE_ACCENT[lane];
  const showDeparture = lane !== "morning";
  // 红胶囊 = 未处理的数量（全系统同一个逻辑）⇒ Multi Orders 里在等客人的卡不算。
  const owed = items.filter((it) => !it.waiting).length;
  const listRef = useRef<HTMLDivElement>(null);
  const maxHeight = useTwoCardHeight(listRef, collapsed);
  return (
    <div
      style={{ "--ac": accent } as CSSProperties}
      className="db-emboss flex min-w-0 flex-col rounded-[16px] border border-[color-mix(in_srgb,var(--ac)_30%,rgba(255,255,255,.12))] p-3 hover:border-[color-mix(in_srgb,var(--ac)_45%,rgba(255,255,255,.18))]"
    >
      {/* 折叠只收起卡片列表，栏头留着：折起来仍看得见每栏还欠几条。 */}
      <div
        className={cn(
          "flex flex-wrap items-center gap-[9px] deep:gap-3",
          !collapsed && "mb-[10px] deep:mb-3.5",
        )}
      >
        <span className="tag-glow rounded-md border border-[color-mix(in_srgb,var(--ac)_38%,transparent)] bg-[color-mix(in_srgb,var(--ac)_12%,transparent)] px-[9px] py-[3px] text-[10.5px] font-bold tracking-[.07em] whitespace-nowrap text-[var(--ac)] uppercase [--g:var(--ac)] deep:rounded-[7px] deep:border-[color-mix(in_srgb,var(--ac)_28%,transparent)] deep:bg-[color-mix(in_srgb,var(--ac)_7%,transparent)] deep:px-3 deep:py-1 deep:text-[12.5px] deep:font-medium deep:tracking-normal deep:text-[color-mix(in_srgb,var(--ac)_65%,#f4f4f5)] deep:normal-case">
          {LANE_LABEL[lane]}
        </span>
        {owed > 0 ? <CountPill count={owed} /> : null}
        {lane === "morning" && windowEnd ? (
          <span className="text-[11.5px] font-semibold text-white/40 tabular-nums deep:text-[12px] deep:font-normal deep:text-white/45">
            before {windowEnd}
          </span>
        ) : null}
        {/* 深色面板的新样子（Annie 2026-12-26「这里也要改」）：右边这个数 = items.length，传进来的 items 已经去掉了 waiting 的卡（:188、:205），
            所以和左边红胶囊 owed 永远相等，新样子里不再重复显示（2026-12-28 起默认就是新样子）。 */}
        <span className="ml-auto text-[12.5px] font-bold text-white/40 tabular-nums deep:hidden">
          {items.length}
        </span>
      </div>
      {collapsed ? null : (
        <div
          ref={listRef}
          data-lane-list={lane}
          style={maxHeight ? { maxHeight } : undefined}
          className="-mr-1.5 flex [scrollbar-width:thin] [scrollbar-color:color-mix(in_srgb,var(--ac)_55%,transparent)_transparent] flex-col gap-[7px] overflow-y-auto overscroll-contain pr-1.5"
        >
          {items.length > 0 ? (
            items.map((item, i) =>
              item.kind === "unassigned" && item.address ? (
                // G422：公共邮箱一封信一张卡，同一个邮箱会有几张 ⇒ 有 note_id 用它当 key；普通卡照旧按地址。
                <MultiOrderCard
                  key={item.note_id != null ? `n${item.note_id}` : item.address}
                  item={{
                    ...item,
                    kind: "unassigned",
                    address: item.address,
                    orders: item.orders ?? [],
                    thread: item.thread ?? [],
                  }}
                  today={today}
                  now={now}
                  highlight={
                    !!highlightAddress && item.address === highlightAddress
                  }
                  onChanged={onChanged}
                  onUnauthorized={onUnauthorized}
                />
              ) : (
                // 同一单的改期卡可能出现两张（两趟不同的行程），订单号不唯一，拼上团期和序号。
                <MessageCard
                  key={`${item.order_number}-${item.tour_date}-${i}`}
                  item={item}
                  today={today}
                  showDeparture={showDeparture}
                  now={now}
                  inlineReply={inlineReply}
                  onReply={onReply}
                />
              ),
            )
          ) : (
            <div className="rounded-xl border border-dashed border-white/10 px-[15px] py-5 text-center text-[12.5px] text-white/40">
              {LANE_EMPTY_TEXT[lane]}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 窗口只露出前两张卡片的高度（dashboard 改版，任务包阶段一），其余在窗口里滚动。卡片高度不固定（Multi Orders 卡、
 * 展开的回复框都更高），所以按前两张的实际高度算，卡片变高变矮跟着重算。不到三张不限高。
 */
export function useTwoCardHeight(
  ref: RefObject<HTMLElement | null>,
  collapsed: boolean,
): number | null {
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || collapsed) return;
    const measure = () => {
      const cards = [...el.children] as HTMLElement[];
      if (cards.length < 3) {
        setHeight(null);
        return;
      }
      const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
      setHeight(cards[0].offsetHeight + gap + cards[1].offsetHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    const watch = () => {
      ro.disconnect();
      [...el.children].slice(0, 2).forEach((c) => ro.observe(c));
    };
    watch();
    // 卡片换了（新消息、处理掉一张）：换一批来量。
    const mo = new MutationObserver(() => {
      watch();
      measure();
    });
    mo.observe(el, { childList: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [ref, collapsed]);
  return height;
}

function AllClear() {
  return (
    <div className="flex items-center justify-center gap-[11px] rounded-[18px] border border-[#4ade80]/30 bg-[#4ade80]/[.06] px-[18px] py-[30px] text-center text-sm font-semibold text-[#4ade80]">
      <svg
        viewBox="0 0 24 24"
        aria-hidden
        className="size-[19px] shrink-0 fill-none stroke-current stroke-[2.2]"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M20 6 9 17l-5-5" />
      </svg>
      No unhandled messages
    </div>
  );
}
