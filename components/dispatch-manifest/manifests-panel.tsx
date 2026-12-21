"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";

import {
  BTN_BLUE,
  DARK_ERR,
  HOWTO_OL,
  MUTED,
  TM_BTN,
  TM_BTN_BLUE,
} from "@/components/dispatch/legacy-styles";
import { StepBox } from "@/components/dispatch/step-box";
import { BusIcon } from "@/components/dispatch/icons";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  fetchManifestCards,
  fetchPending,
  isEmptyTourCard,
  markGuestListsDone,
  markPendingHandled,
} from "@/lib/dispatch-manifest-api";
import { PendingChanges } from "@/components/dispatch-manifest/pending-changes";
import { LA_TIME_ZONE } from "@/lib/la-date";
import { usePageVisibility } from "@/lib/page-visibility";
import { resolveTourColor } from "@/lib/tour-colors";
import { cn } from "@/lib/utils";
import { PageLink } from "@/components/ui/page-link";
import { useViewOnly } from "@/components/ui/view-only";
import type {
  DispatchPendingItem,
  DispatchSyncResult,
  GuestListsDone,
  ManifestCard,
} from "@/types";

/** 排车页最近一次名单同步（G35）：成功的结果，或失败原因。 */
export type SyncInfo =
  | { date: string; result: DispatchSyncResult; error?: undefined }
  | { date: string; error: string; result?: undefined };

type CardsState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      cards: ManifestCard[];
      guestListsDone: GuestListsDone | null;
      canComplete: boolean | null;
    };

const DONE_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  dateStyle: "short",
  timeStyle: "medium",
});

/**
 * 显示顺序（Annie 2026-10-12，名单改成同步以后；取代旧页面「没传的在前、传完的排最后」）：
 * 有客人、还要处理（团名下有橙字，例如要排车）的在最前；有客人、没问题的其次；没客人的（多半这天没单）排最后。
 * 同一组里维持原顺序（排车页的块顺序）。只排一份副本，不改原数组。
 */
function displayOrder(
  cards: ManifestCard[],
  pendingByTour: ReadonlyMap<number, number>,
  closedTours?: Readonly<Record<number, string | null>>,
): ManifestCard[] {
  // Completed 之后有变化的团（G56）也算「还要处理」。
  // CCL 关掉的团（Annie 2026-11-18 关团题 3 A）：不用处理 ⇒ 排最后（跟没客人的一组）；还有客人（题 4 A）照「要处理」排前。
  const rank = (c: ManifestCard) => {
    const closed = closedOf(c, closedTours);
    return pendingByTour.get(c.manifest_id)
      ? 0
      : closed
        ? warnState(c, closed)
          ? 0
          : 2
        : !c.uploaded
          ? 2
          : warnState(c)
            ? 0
            : 1;
  };
  return cards.slice().sort((a, b) => rank(a) - rank(b));
}

/** CCL 当天关掉的团：note = CCL 的说明（没有 = null）。没关 = undefined。 */
type Closed = { note: string | null } | undefined;

function closedOf(
  c: ManifestCard,
  closedTours?: Readonly<Record<number, string | null>>,
): Closed {
  return closedTours && c.manifest_id in closedTours
    ? { note: closedTours[c.manifest_id] }
    : undefined;
}

// 卡上只放车数和人数，照旧版 _tour_manifests_panel.html（Annie 2026-10-08 再确认：「不需要放餐之类的详情」）：
// 午餐、订单数、谁传的都不放；要留意的事只进右上角小标签。
function busText(n: number) {
  return n === 0
    ? "No bus assigned"
    : `${n} bus${n === 1 ? "" : "es"} assigned`;
}

/**
 * 排车页的 Step 1 Guest lists：每个 bus tour 一张卡。名单从主 Manifest 同步（G35，Annie 2026-10-12：
 * 排车页打开 / 换天时由排车页先调同步，这里只读卡片）。同步失败时的后备：每张卡上的 Upload Rezdy CSV
 * （Annie 2026-10-15 晚，经后端 4f 转：「直接把它做了吧」；照旧页面上传 → 比对弹窗 → Apply，只收 CSV）。
 * 车数来自排车页**已保存**的排车（同旧页面 _tour_manifests_panel.html）。
 */
export function ManifestsPanel({
  date,
  version = 0,
  sync,
  colorByManifestId,
  closedTours,
  onUnauthorized,
  onAssignBus,
  onSeatGuests,
  onCards,
  onCompletedState,
  showEmpty,
  onToggleEmpty,
}: {
  date: string;
  /** 变了就重读卡片（排车页每次保存 / 重读之后、点过 Completed：车数读的是已保存的排车）。 */
  version?: number;
  /** 这一天的名单同步结果（排车页传进来）；null = 还没同步 / 不是这一天的。 */
  sync: SyncInfo | null;
  /**
   * 这个团的颜色（G142，认 Settings → Products → Manifest setup；排车页从 `day.sections`
   * 按 manifest_id 拼出来传进来，这个接口本身没有 color 字段）。没有这个团 / 没配颜色 = 不在表里，
   * 卡片回落到按团名猜色（同 Main manifest 没配颜色时的兜底）。
   */
  colorByManifestId?: Record<number, string | null>;
  /**
   * CCL 当天关掉的巴士团（manifest_id → CCL 的说明或 null，排车页从 prefill.closures 取；只看的人也有）。
   * 这张卡写 Closed，不要求保存（Annie 2026-11-18「south bus的那个close同意推荐，动手」）。
   */
  closedTours?: Record<number, string | null>;
  onUnauthorized: () => void;
  /** 卡片上的 Check the bus（原 Assign Bus）：滚到 Step 2 里这个团的车（卡片是排车页画的，由它滚）。 */
  onAssignBus: (manifestId: number) => void;
  /** 卡片上的 Seat guests：滚到 Step 2 里这个团的车并展开车下面的名单（ops 没有单独的 Step 3）。 */
  onSeatGuests?: (manifestId: number) => void;
  /**
   * 每次读到这一天的卡片（换天、同步、保存后）：排车页据此按人数补开车窗（G29 第 3 条）、
   * Step 2 收起没客人的团、写人数，Step 2 底下的 Completed 显示点没点过。
   */
  onCards?: (
    date: string,
    cards: ManifestCard[],
    done: GuestListsDone | null,
    /** G290：后端 can_complete；旧后端没有 ⇒ null。 */
    canComplete: boolean | null,
  ) => void;
  /**
   * 这一天点没点过 Completed、Completed 之后新进来的单（G56）：排车页据此在车下面的名单里关掉 Auto、
   * 给新单标「New after Completed」（Completed 之后后端不再自动分车）。
   */
  onCompletedState?: (
    date: string,
    state: { completed: boolean; newOrders: string[] },
  ) => void;
  /** 没客人的团（No guests yet）展开没有；Step 2 跟着同一个开关（Annie 2026-10-15）。 */
  showEmpty: boolean;
  onToggleEmpty: () => void;
}) {
  // 只看（partner，排车页给的）：不上传、不出 Completed 之后的变化（那是 staff 标「已处理」用的，也不去读）。
  const viewOnly = useViewOnly();
  const [state, setState] = useState<CardsState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;
  const onCardsRef = useRef(onCards);
  onCardsRef.current = onCards;
  const onCompletedRef = useRef(onCompletedState);
  onCompletedRef.current = onCompletedState;
  const [pending, setPending] = useState<DispatchPendingItem[]>([]);
  // 待处理接口读到过（不是 404）= 后端 G56 已上线：那以后 Completed 的日子后端才不自动分车，车下面的名单才关掉 Auto。
  const [pendingLive, setPendingLive] = useState(false);
  const [pendingError, setPendingError] = useState<string | null>(null);
  const [pendingKey, setPendingKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState((s) => (s.kind === "ready" ? s : { kind: "loading" }));
    fetchManifestCards(date, controller.signal)
      .then((r) => {
        setState({ kind: "ready", ...r });
        onCardsRef.current?.(date, r.cards, r.guestListsDone, r.canComplete);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorizedRef.current();
        else setState({ kind: "error", message: describeError(e) });
      });
    return () => controller.abort();
  }, [date, reloadKey, version]);

  // Completed 之后的变化（G56）：和卡片一起重读；标过已处理再读一次。接口还没上线（404）时当没有，不报错。
  useEffect(() => {
    if (viewOnly) return;
    const controller = new AbortController();
    fetchPending(date, controller.signal)
      .then((items) => {
        setPending(items);
        setPendingLive(true);
        setPendingError(null);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorizedRef.current();
        else if (isStatus(e, 404)) {
          setPending([]);
          setPendingLive(false);
        } else setPendingError(describeError(e));
      });
    return () => controller.abort();
  }, [date, reloadKey, version, pendingKey, viewOnly]);

  const completed =
    pendingLive && state.kind === "ready" && !!state.guestListsDone;
  const newOrders = pending
    .filter((p) => p.kind === "added")
    .map((p) => p.order_number)
    .join("|");
  useEffect(() => {
    if (state.kind !== "ready") return;
    onCompletedRef.current?.(date, {
      completed,
      newOrders: newOrders ? newOrders.split("|") : [],
    });
  }, [date, state.kind, completed, newOrders]);

  async function handled(which: { ids: number[] } | { all: true }) {
    try {
      await markPendingHandled(date, which);
    } catch (e) {
      if (isStatus(e, 401)) {
        onUnauthorized();
        return;
      }
      throw new Error(describeError(e));
    }
    setPendingKey((k) => k + 1);
  }

  const pendingByTour = new Map<number, number>();
  for (const p of pending)
    pendingByTour.set(
      p.manifest_id,
      (pendingByTour.get(p.manifest_id) ?? 0) + 1,
    );

  // 一位客人都没有、也没排车的团（isEmptyTourCard）不出卡，也不算进下面的提醒（Annie 2026-12-20）。
  const shownCards =
    state.kind === "ready"
      ? state.cards.filter(
          (c) => !isEmptyTourCard(c, !!closedOf(c, closedTours)),
        )
      : [];

  // 置顶 115 P4 B：手机上 Step 1 默认收成一行；下面这些要处理的提醒有一条就自动展开——
  // 同步失败 / 有单读不进来、Completed 之后的变化、读不出来的红字、卡上有橙字（Needs saving、要多开车、要排座…）。
  // 没客人的团（「N tours with no guests yet」，即还没传名单的团）也算——问 Annie 的 P4 原文拿它当例子（d8 11-10 核）。
  const stepAlert =
    (!!sync &&
      (sync.error !== undefined ||
        sync.result.tours.some((t) => t.skipped_orders.length > 0))) ||
    !!pendingError ||
    (!viewOnly && pending.length > 0) ||
    state.kind === "error" ||
    (state.kind === "ready" &&
      shownCards.some(
        (c) =>
          (!c.uploaded && !closedOf(c, closedTours)) ||
          !!warnState(c, closedOf(c, closedTours)),
      ));

  return (
    // 样子照旧页面 _tour_manifests_panel.html：How to use 在标题行右边（`.tm-howto`），
    // 上传后的一句话跟在说明后面（`.tm-msg`），卡片两列（`.tm-grid`）。
    <StepBox
      n={1}
      title="Guest lists"
      phoneFold
      phoneAlert={stepAlert}
      headExtra={
        // Annie 2026-10-17 夜：Dispatch 上拿掉手动 Sync Rezdy 键（打开 / 换天时照旧自动同步；Main Manifest 上的键不动）。
        viewOnly ? null : (
          <HowToUse
            canComplete={state.kind === "ready" ? state.canComplete : null}
          />
        )
      }
      desc={
        <p className="m-0">
          Click Assign Bus (Check the bus once buses are assigned) on a tour to
          check its buses, drivers and hotels.
        </p>
      }
    >
      <SyncNotes
        sync={sync}
        cards={state.kind === "ready" ? state.cards : []}
      />
      {pendingError ? (
        <p role="alert" className={cn(DARK_ERR, "m-0")}>
          Could not load the changes after Completed: {pendingError}
        </p>
      ) : null}
      {viewOnly ? null : <PendingChanges items={pending} onHandled={handled} />}

      {state.kind === "loading" ? (
        <p className={cn(MUTED, "m-0 text-[13px]")}>Loading…</p>
      ) : state.kind === "error" ? (
        <p role="alert" className={cn(DARK_ERR, "m-0")}>
          Could not load the tour manifests: {state.message}{" "}
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="underline"
          >
            Retry
          </button>
        </p>
      ) : state.cards.length === 0 ? (
        <p className={cn(MUTED, "m-0 text-[13px]")}>
          No bus tour sections on this day.
        </p>
      ) : shownCards.length === 0 ? (
        <p data-no-guest-tours className={cn(MUTED, "m-0 text-[13px]")}>
          No guests on any bus tour this day.
        </p>
      ) : (
        (() => {
          const ordered = displayOrder(shownCards, pendingByTour, closedTours);
          // 没客人的团（No guests yet，多半这天没单）收进最下面一行，点开才显示（Annie 2026-10-15）。
          // 收起时卡片照样画（hidden），Step 1 的 Check the bus 照常能用。
          const card = (c: ManifestCard) => (
            <Card
              key={c.manifest_id}
              card={c}
              color={colorByManifestId?.[c.manifest_id]}
              closed={closedOf(c, closedTours)}
              pendingCount={pendingByTour.get(c.manifest_id) ?? 0}
              date={date}
              onAssignBus={() => onAssignBus(c.manifest_id)}
              onSeatGuests={() => onSeatGuests?.(c.manifest_id)}
              viewOnly={viewOnly}
            />
          );
          const empty = ordered.filter((c) => !c.uploaded);
          return (
            <>
              {empty.length < ordered.length ? (
                <div className="grid grid-cols-2 gap-3 max-[900px]:grid-cols-1">
                  {ordered.filter((c) => c.uploaded).map(card)}
                </div>
              ) : null}
              {empty.length ? (
                <>
                  <EmptyToursToggle
                    names={empty.map((c) => c.title)}
                    open={showEmpty}
                    onToggle={onToggleEmpty}
                  />
                  <div
                    data-empty-tours
                    hidden={!showEmpty}
                    className="grid grid-cols-2 gap-3 max-[900px]:grid-cols-1"
                  >
                    {empty.map(card)}
                  </div>
                </>
              ) : null}
            </>
          );
        })()
      )}
    </StepBox>
  );
}

/**
 * 没客人的团收起来的那一行（Annie 2026-10-15）：「▸ 3 tours with no guests yet — 团名…」，点了展开 / 收起。
 * Step 1 和 Step 2 各一行、同一个开关。
 * Private Tour 没有 Step 1 卡片，看有没有排车，用 `extra` 带上「Private Tour (no vehicles)」
 * （Annie 2026-10-15 看预览选的写法：合并时用 `·` 接在后面，只有 Private Tour 时单独一句）。
 */
export function EmptyToursToggle({
  names,
  open,
  onToggle,
  extra,
}: {
  names: string[];
  open: boolean;
  onToggle: () => void;
  extra?: string;
}) {
  const className =
    "w-full rounded-[10px] border border-dashed border-white/[.22] bg-white/[.03] px-3.5 py-2.5 text-left text-[13.5px] text-[#cbd5e1] hover:bg-white/[.06]";
  if (names.length === 0) {
    return (
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={className}
      >
        <span aria-hidden>{open ? "▾" : "▸"} </span>
        <b className="text-white">{extra}</b>
        <span className="text-[#94a3b8]">
          {" "}
          ({open ? "click to hide" : "click to show"})
        </span>
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className={className}
    >
      <span aria-hidden>{open ? "▾" : "▸"} </span>
      <b className="text-white">{names.length}</b>{" "}
      {names.length === 1 ? "tour" : "tours"} with no guests yet
      {extra ? (
        <>
          <span className="text-[#94a3b8]"> · </span>
          <b className="text-white">{extra}</b>
        </>
      ) : null}
      <span className="text-[#94a3b8]">
        {" "}
        — {names.join(", ")} ({open ? "click to hide" : "click to show"})
      </span>
    </button>
  );
}

/**
 * Completed（旧 `.tm-done`，G33）= staff 标「这一天的 Dispatch 做完了」（Annie 2026-10-12），跟名单齐不齐无关：
 * 这一天有团就一直显示。没点过是按钮，点过显示谁、几点 + 下一步去 ② Send；没有取消键。
 * 之后名单再变的单列在 Step 1 顶上的「changes after Completed」里（G56，PendingChanges）。
 * Annie 2026-10-15：从 Step 1 底下挪到 Step 2 底下，用 Save schedule 的蓝（原来的深蓝在深底上看不见）；
 * 点了先存好还没存的排车（Annie 2026-10-15 去掉了 Save schedule 键），再标完成、滚到步骤条的 ② Send（不切过去、不发东西）。
 * Annie 2026-11-08「把completed today' assignment这个键隐藏起来」「对，把这个键，同意推荐。动手」（选 A）：
 * 按钮只给 Super Admin（`canComplete`）；点过之后那句状态字照旧人人看得到。
 */
export function CompletedBar({
  date,
  done,
  onDone,
  onUnauthorized,
  beforeComplete,
  disabled = false,
  canComplete,
}: {
  date: string;
  done: GuestListsDone | null;
  /**
   * 能不能点 Completed：G290 起看后端 can_complete（Super Admin，或 Staff Schedule 里这天上 Open shift 的人）。
   * false 且没点过 ⇒ 整条不出。
   */
  canComplete: boolean;
  /** 标好了：排车页重读卡片、滚到 ② Send。 */
  onDone: () => void;
  onUnauthorized: () => void;
  /** 标之前先存好还没存的排车；返回 false = 存不上（原因排车页自己写），这次不标。 */
  beforeComplete?: () => Promise<boolean>;
  /** 别人在改 / 正在读：不能点。 */
  disabled?: boolean;
}) {
  const [completing, setCompleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 换天：丢掉上次的提示。
  useEffect(() => {
    setError(null);
  }, [date]);

  async function complete() {
    setCompleting(true);
    setError(null);
    try {
      if (beforeComplete && !(await beforeComplete())) return;
      await markGuestListsDone(date);
      onDone();
    } catch (e) {
      if (isStatus(e, 401)) onUnauthorized();
      // G290：不是这天的 Open shift / Super Admin（例如开着页面时排班改了）⇒ 原样红字后端原话。
      else if (isStatus(e, 403)) setError(describeError(e));
      else setError(`Could not mark this complete: ${describeError(e)}`);
    } finally {
      setCompleting(false);
    }
  }

  if (!done && !canComplete) return null;

  return (
    <div
      id="dispatch-completed"
      data-guest-lists-done
      className="flex scroll-mt-24 flex-col items-center gap-2 pt-1.5 text-center"
    >
      {error ? (
        <p role="alert" className={cn(DARK_ERR, "m-0")}>
          {error}
        </p>
      ) : null}
      {done ? (
        // 状态用普通文字，不用蓝色（蓝色只给提交键）。
        <span className="text-[13px] leading-relaxed text-[#cbd5e1]">
          Dispatch completed
          {done.completed_by ? ` by ${done.completed_by}` : ""}
          {done.completed_at
            ? ` · ${DONE_FORMAT.format(new Date(done.completed_at))}`
            : ""}
          . Next: go to ② Send to send the links to drivers, tour guides and
          guests.
        </span>
      ) : (
        <>
          {/* G290（Annie「1. B 2 选推荐。动手」）：键上方一行提醒；按过以后不出。普通浅灰字，不用蓝。 */}
          <p
            data-completed-reminder
            className="m-0 text-[12px] leading-relaxed text-[#cbd5e1]"
          >
            Before you click Completed, please double-check that every driver
            and guide is correct for this day&rsquo;s dispatch.
          </p>
          <button
            type="button"
            disabled={completing || disabled}
            onClick={() => void complete()}
            className={BTN_BLUE}
          >
            Completed — this day&rsquo;s dispatch is done
          </button>
        </>
      )}
    </div>
  );
}

/**
 * 卡上的问题（同旧页面 `warnState`，Annie 2026-10-06 晚定、10-09 晚细化）：顺序即优先级；没传名单时不算。
 * solve = 哪个按钮能解决（那个按钮实心）。
 */
function warnState(
  c: ManifestCard,
  closed?: Closed,
): { text: string; solve: "check" | "seat" | "none" } | null {
  // CCL 关掉的团：不要保存、不要排车；名单上还有客人才提醒（题 4 A），订单状态照规矩查 Order List。
  if (closed)
    return c.uploaded && (c.pax ?? 0) > 0
      ? {
          text: `Closed by CCL, but ${c.pax} guest${c.pax === 1 ? " is" : "s are"} still on the list. Check them in Order List.`,
          solve: "none",
        }
      : null;
  if (!c.uploaded) return null;
  if (!c.buses) return { text: "Needs saving", solve: "check" };
  if (c.mode === "unlettered")
    return { text: "Buses need letters", solve: "check" };
  if (typeof c.buses_needed === "number" && c.buses_needed > c.buses)
    return {
      text: `${c.not_on_bus ?? 0} guests need an extra bus`,
      solve: "check",
    };
  if (c.not_on_bus)
    return {
      text: `${c.not_on_bus} guests awaiting seat assignment`,
      solve: "seat",
    };
  return null;
}

/** 旧 `.tm-card`：上 = 图标块 + 团名 + 一行小字 + 右上角小标签；下 = 按钮平分整排。 */
function Card({
  card: c,
  color,
  closed,
  pendingCount,
  date,
  onAssignBus,
  onSeatGuests,
  viewOnly = false,
}: {
  card: ManifestCard;
  /** 这个团的颜色（G142，从排车页 `day.sections` 按 manifest_id 拼出来；没有就按团名猜）。 */
  color?: string | null;
  /** CCL 当天关掉了这个团（Annie 2026-11-18「动手」）。 */
  closed?: Closed;
  /** Completed 之后这个团有几条没处理的变化（G56）。 */
  pendingCount: number;
  date: string;
  onAssignBus: () => void;
  onSeatGuests: () => void;
  /** 只看：Assign Bus 一律写 Check the bus（只是跳到 Step 2 看），没有 Arrange seats。 */
  viewOnly?: boolean;
}) {
  const warn = warnState(c, closed);
  // 右上角小标签只在没问题时用：有问题时团名下面的橙字已经说了（同旧页面 cb3887d，Annie 否掉了重复的标签）。
  // 关掉的团：一律灰色胶囊 Closed（有 CCL 说明写说明，同 Step 2 卡头）。
  const pill = closed
    ? {
        text: closed.note || "Closed",
        cls: "rounded-full bg-[#e9e9e6] font-bold text-[#1a1a1a] whitespace-normal",
      }
    : !c.uploaded
    ? { text: "No guests yet", cls: "bg-[#eef0f3] text-[#1a1a1a]" }
    : warn || pendingCount
      ? null
      : { text: "Guests loaded", cls: "bg-[#e6f4ec] text-[#1e6b43]" };
  return (
    <div
      data-card={c.manifest_id}
      data-card-closed={closed ? "" : undefined}
      // 团色条（同 Main manifest / Bus manifest，Annie 2026-10-14；G142 起认接口给的颜色，没配时按团名猜）。
      style={
        {
          "--c": resolveTourColor(color, c.name || c.title),
        } as CSSProperties
      }
      className={cn(
        "grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3.5 rounded-[10px] border-l-[5px] border-l-[var(--c)] px-[18px] py-4 text-[#111827] max-[620px]:grid-cols-[auto_minmax(0,1fr)]",
        closed ? "bg-[#f3f3f1]" : "bg-paper",
      )}
    >
      {/* 图标块颜色跟着团的名字走（lib/tour-colors.ts，和 Manifests 的组按钮同一套；Annie 2026-10-14）。原来按卡片序号轮流（旧 `.tm-tile.c0`–`c3`）。 */}
      <span
        aria-hidden
        className="flex size-[46px] items-center justify-center rounded-[10px] bg-[color-mix(in_srgb,var(--c)_16%,var(--paper))] text-[var(--c)]"
      >
        <BusIcon className="size-6" />
      </span>
      <div className="min-w-0">
        <div className="text-[17px] font-[650] tracking-[-.005em]">
          {c.title}
        </div>
        {pendingCount ? (
          <div
            data-card-pending
            className="mt-[3px] text-[12.5px] font-[650] text-[#c2410c]"
          >
            {pendingCount} change{pendingCount === 1 ? "" : "s"} after Completed
          </div>
        ) : null}
        {warn ? (
          <div className="mt-[3px] text-[12.5px] font-[650] text-[#c2410c]">
            {warn.text}
          </div>
        ) : null}
        <div className="mt-[3px] text-[13.5px] leading-[1.45] text-[#1a1a1a]">
          {closed ? "Closed by CCL" : busText(c.buses)} ·{" "}
          {c.uploaded ? `${c.pax} guests loaded` : "No guests loaded"}
        </div>
        {/* G65：取消 / 改期留在名单上的单灰字（0 人）。主 Manifest 里找不到的单不再另提醒「check Rezdy」
            （Annie 2026-10-30「4 全按推荐 动手」；订单流固定：Main manifest 里没有就是没有，状态查 Order List）。 */}
        {c.gone_orders ? (
          <div data-card-gone className="mt-[3px] text-[12.5px] text-[#57534e]">
            {c.gone_orders} cancelled / moved — 0 pax, listed on the manifest
          </div>
        ) : null}
      </div>
      {pill ? (
        <span
          className={cn(
            "self-start justify-self-end rounded-[5px] px-[7px] py-0.5 text-[11.5px] font-semibold whitespace-nowrap max-[620px]:col-span-full max-[620px]:justify-self-start",
            pill.cls,
          )}
        >
          {pill.text}
        </span>
      ) : (
        <span aria-hidden />
      )}
      <div className="col-span-full flex flex-wrap justify-center gap-2.5 border-t border-[#e5e7eb] pt-3.5 [&>*]:min-w-max [&>*]:flex-[1_1_0] [&>*]:justify-center">
        {c.uploaded ? (
          <PageLink
            href={`/dispatch/manifest?date=${date}&tour=${c.manifest_id}`}
            className={TM_BTN}
          >
            <DocIcon />
            Open manifest
          </PageLink>
        ) : null}
        {/* 还没排车：Assign Bus、实心；排了车以后沉下去（描边）、改叫 Check the bus（Annie 2026-10-13）。
            排了车但还要多开一台（warn.solve === "check"）时照旧实心（同旧页面 cb3887d）。有没有名单都有。 */}
        <button
          type="button"
          onClick={onAssignBus}
          className={
            !viewOnly && !closed && (c.buses === 0 || warn?.solve === "check")
              ? TM_BTN_BLUE
              : TM_BTN
          }
        >
          {/* 关掉的团（题 1 A）：白色 Check the bus，跳到 Step 2 看 CCL 的关团说明。 */}
          {c.buses === 0 && !viewOnly && !closed ? "Assign Bus" : "Check the bus"}
        </button>
        {/* Seat guests：车位够、还有客人没分到车时才有；跳到 Step 2 这个团的车、展开名单。 */}
        {warn?.solve === "seat" && !viewOnly ? (
          <button type="button" onClick={onSeatGuests} className={TM_BTN_BLUE}>
            Arrange seats
          </button>
        ) : null}
      </div>
    </div>
  );
}

function DocIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11.5a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5zM9 12h6M9 16h6" />
    </svg>
  );
}

function HowToUse({ canComplete }: { canComplete: boolean | null }) {
  // 「click Completed」那句只给能点 Completed 的人（同按钮）：G290 起看后端 can_complete；旧后端没有时照旧只给 Super Admin。
  const { isSuperAdmin } = usePageVisibility();
  const showComplete = canComplete ?? isSuperAdmin;
  return (
    // 旧 `.tm-howto`：标题行最右边（Sync Rezdy 键在标题旁边），书本图标 + 浅蓝字链接；展开后占满一行，深底上浅色字。Annie 2026-10-15：精简成 5 条。
    <details className="ml-auto max-w-full text-[12.5px] leading-[1.85] text-[#cbd5e1] open:order-last open:ml-0 open:basis-full">
      <summary className="inline-flex cursor-pointer list-none items-center gap-2 font-medium text-[#93c5fd] hover:text-[#bfdbfe] hover:underline hover:underline-offset-[3px] [&::-webkit-details-marker]:hidden">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
          aria-hidden="true"
          className="size-5 flex-none"
        >
          <path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13" />
        </svg>
        How to use — Guest lists
      </summary>
      <ol className={cn(HOWTO_OL, "mt-2 mb-1 max-w-[760px] pl-5")}>
        <li>
          Orange text under a tour says what still needs doing; click the
          filled-in button on that tour.
        </li>
        <li>
          Click Open manifest to check the guests, print, or fill in the
          Antelope confirmation #.
        </li>
        <li>
          A tour that CCL closed for the day shows Closed. It does not need
          saving and has no bus.
        </li>
        {showComplete ? (
          <li>
            When the day is done, click Completed at the bottom of Step 2.
          </li>
        ) : null}
      </ol>
    </details>
  );
}

/** 同步出的问题（G35）：同步失败（名单可能是旧的），或有订单人数读不出来、没放进名单。 */
function SyncNotes({
  sync,
  cards,
}: {
  sync: SyncInfo | null;
  cards: ManifestCard[];
}) {
  if (!sync) return null;
  if (sync.error !== undefined)
    return (
      <p role="alert" className={cn(DARK_ERR, "m-0")}>
        Could not update the guest lists from the Manifests page: {sync.error}{" "}
        The lists below may be out of date. Reload the page to try again. If it
        keeps failing, check the Manifests page.
      </p>
    );
  const title = new Map(cards.map((c) => [c.manifest_id, c.title]));
  const skipped = sync.result.tours.filter((t) => t.skipped_orders.length);
  if (!skipped.length) return null;
  return (
    <div role="alert" data-sync-skipped className={cn(DARK_ERR, "m-0")}>
      {skipped.map((t) => (
        <p key={t.manifest_id} className="m-0">
          {title.get(t.manifest_id) ?? `Tour #${t.manifest_id}`}:{" "}
          {t.skipped_orders.length} order
          {t.skipped_orders.length === 1 ? "" : "s"} could not be loaded (no
          guest count): {t.skipped_orders.join(", ")}
        </p>
      ))}
    </div>
  );
}
