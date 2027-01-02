"use client";

import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import {
  useApiNotices,
  useHandovers,
} from "@/components/dashboard/notice-block";
import {
  noticeCanGotIt,
  NoticeItemBody,
  noticeItems,
  noticeUrgent,
} from "@/components/dashboard/notice-panel";
import { PageLink } from "@/components/ui/page-link";
import { useTasksToday } from "@/components/tasks/tasks-section";
import { describeError } from "@/lib/api-errors";
import { isHandled, takeIt } from "@/lib/bell-store";
import type { UrgentItem } from "@/lib/notice-bell-api";
import { reloadIfSamePage } from "@/lib/same-page-link";
import { usePermissions } from "@/lib/staff-permissions";
import { cn } from "@/lib/utils";

import { takenLine } from "./urgent-popup";

const WIDTH = 390;
/** 手机（同全站手机版规则 < 640px）：左右各留 8px，占满。 */
const PHONE = "(max-width: 639.98px)";

interface Place {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
}

/** 从铃铛往右下展开；右边放不下就往左挪。键盘开着时按看得见的那一截算高度。 */
function placeUnder(anchor: HTMLElement): Place {
  const r = anchor.getBoundingClientRect();
  const w = document.documentElement.clientWidth;
  const phone = window.matchMedia(PHONE).matches;
  const width = phone ? w - 16 : Math.min(WIDTH, w - 24);
  const vv = window.visualViewport;
  const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const top = Math.max(r.bottom + 10, (vv?.offsetTop ?? 0) + 8);
  return {
    top,
    left: phone ? 8 : Math.max(12, Math.min(r.left, w - 12 - width)),
    width,
    maxHeight: Math.max(140, bottom - top - 12),
  };
}

/**
 * 点开铃铛的列表：内容和键跟 Dashboard 的 Notice 同一套（交接 Accept、Got it、Open、Reply、Mark all as read，发送类没有 Got it）。
 * 点开才拉数据。不放「新单还没发」（照旧只在 Dashboard）。
 */
export function BellPanel({
  anchor,
  urgent,
  onClose,
  onCount,
}: {
  anchor: RefObject<HTMLButtonElement | null>;
  /** 急事排最前，单独的样子；列表里同一条（notice_id）不再出。 */
  urgent: UrgentItem[];
  onClose: (refocus: boolean) => void;
  onCount: (n: number) => void;
}) {
  const perms = usePermissions();
  const [expired, setExpired] = useState(false);
  const onUnauthorized = useCallback(() => setExpired(true), []);
  const canTasks = perms.can("tasks.view_own");
  const tasks = useTasksToday(onUnauthorized, canTasks);
  const { handovers, acceptingId, acceptError, accept } = useHandovers(
    tasks,
    onUnauthorized,
  );
  const { schedule, status, markRead, markAllRead } = useApiNotices(
    onUnauthorized,
    "bell",
  );
  const urgentNotices = new Set(urgent.map((u) => u.notice_id));
  const items = noticeItems(
    handovers,
    schedule.filter((n) => !urgentNotices.has(n.id)),
  );
  const total = items.length + urgent.length;
  const tasksLoading =
    canTasks && tasks.state.kind === "loading" && !tasks.notReady;
  const loading = status === "loading" || tasksLoading;
  const failed = status === "failed" || tasks.state.kind === "error";

  const settled = !loading && !failed && !expired;
  useEffect(() => {
    if (settled) onCount(total);
  }, [settled, total, onCount]);

  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  useLayoutEffect(() => {
    const update = () => {
      if (anchor.current) setPlace(placeUnder(anchor.current));
    };
    update();
    const vv = window.visualViewport;
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, { passive: true });
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update);
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
    };
  }, [anchor]);

  useEffect(() => {
    /** 回复写了一半：先问，不悄悄丢掉。 */
    const mayClose = () =>
      ![...(box.current?.querySelectorAll("textarea") ?? [])].some((t) =>
        t.value.trim(),
      ) || window.confirm("Your reply isn't sent yet. Close and discard it?");
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || anchor.current?.contains(t)) return;
      if (mayClose()) onClose(false);
    };
    const onKey = (e: KeyboardEvent) => {
      // 上面还盖着别的弹窗时，Esc 归它。
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (mayClose()) onClose(true);
    };
    // 铃铛自己那一下、列表里的链接：要丢掉没发的回复就拦下来。
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element;
      const leaving =
        anchor.current?.contains(t) ||
        (box.current?.contains(t) && t.closest("a[href]"));
      if (leaving && !mayClose()) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick, true);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-label="Notice list"
      data-bell-panel
      onClickCapture={reloadIfSamePage}
      // 点列表里的链接（同一页换参数时路径不变，不会自己关）。
      onClick={(e) => {
        const a = (e.target as Element).closest("a[href]");
        if (a && !e.ctrlKey && !e.metaKey && !e.shiftKey) onClose(false);
      }}
      style={place ?? { visibility: "hidden" }}
      className="fixed z-[110] flex flex-col overflow-hidden rounded-[14px] border border-white/[.18] bg-[#0b1726] text-left text-[#f8fafc] shadow-[0_18px_50px_rgba(0,0,0,.55)] print:hidden"
    >
      <div className="flex flex-none items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5">
        <span className="text-[15px] font-semibold">Notice</span>
        {items.some(
          (i) => i.type === "schedule" && noticeCanGotIt(i.notice),
        ) ? (
          <button
            type="button"
            onClick={markAllRead}
            className="cursor-pointer text-[12.5px] font-semibold text-[#38bdf8] hover:text-[#7dd3fc]"
          >
            Mark all as read
          </button>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2.5">
        {acceptError ? (
          <p role="alert" className="mb-2 text-[12.5px] text-[#f87171]">
            {acceptError}
          </p>
        ) : null}
        {expired || failed ? (
          <p role="alert" className="mb-2 px-1 text-[12.5px] text-[#f87171]">
            {expired
              ? "You are signed out. Reload the page and sign in again."
              : "Some notices could not be loaded. Close this list and click the bell again."}
          </p>
        ) : null}
        {urgent.length ? (
          <ul
            className={cn(
              "flex list-none flex-col gap-2",
              items.length && "mb-2",
            )}
          >
            {urgent.map((u) => (
              <UrgentRow key={u.id} item={u} />
            ))}
          </ul>
        ) : null}
        {total === 0 || (items.length === 0 && loading) ? (
          expired || failed ? null : (
            <p className="px-1 py-1.5 text-[12.5px] text-white/80">
              {loading ? "Loading…" : "No new notices today."}
            </p>
          )
        ) : items.length === 0 ? null : (
          <ul className="flex list-none flex-col gap-2">
            {items.map((item) => (
              <li
                key={item.key}
                data-bell-item={
                  item.type === "handover" ? "handover" : item.notice.type
                }
                className={cn(
                  "grid grid-cols-[minmax(0,1fr)_auto] content-start gap-x-3 gap-y-[3px] rounded-xl border border-white/[.14] bg-white/[.03] px-3.5 py-3 [overflow-wrap:anywhere]",
                  item.type !== "handover" &&
                    noticeUrgent(item.notice) &&
                    "border-l-[3px] border-l-[#f87171]",
                )}
              >
                <NoticeItemBody
                  item={item}
                  acceptingId={acceptingId}
                  onAccept={(t) => void accept(t)}
                  onGotIt={markRead}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** 列表最上面的急事：谁在处理；没人处理时 I'm on it。Open 也算接手，已经有人在处理的只是打开，不换名字。 */
function UrgentRow({ item }: { item: UrgentItem }) {
  const [state, setState] = useState<{ busy: boolean; error: string }>({
    busy: false,
    error: "",
  });
  const handled = isHandled(item);
  async function take() {
    setState({ busy: true, error: "" });
    try {
      await takeIt(item.id);
      setState({ busy: false, error: "" });
    } catch (error) {
      setState({ busy: false, error: describeError(error) });
    }
  }
  return (
    <li
      data-bell-item="urgent"
      data-urgent-row={item.id}
      className="rounded-xl border border-l-[5px] border-white/[.14] border-l-[#f97316] bg-[#152234] px-3.5 py-3 text-[13.5px] leading-[1.45] [overflow-wrap:anywhere]"
    >
      <p className="text-[14.5px] font-extrabold text-[#fdba74]">
        {item.title}
      </p>
      <p>
        {item.what}. {item.how_to}
      </p>
      <p className="font-bold">{takenLine(item)}</p>
      {state.error ? (
        <p role="alert" className="text-[12.5px] text-[#f87171]">
          Not saved. {state.error} Click again.
        </p>
      ) : null}
      <div className="mt-1.5 flex items-center gap-3.5">
        <PageLink
          href={item.link}
          onClick={() => {
            if (!handled) void take();
          }}
          className="text-[12.5px] font-semibold text-[#fdba74] underline hover:text-[#fed7aa]"
        >
          {item.link_label} →
        </PageLink>
        {handled ? null : (
          <button
            type="button"
            disabled={state.busy}
            onClick={() => void take()}
            className="cursor-pointer rounded-md border border-[#fb923c] px-2.5 py-[3px] text-[12px] font-semibold hover:bg-[#fb923c]/15 disabled:cursor-default disabled:opacity-60"
          >
            I&apos;m on it
          </button>
        )}
      </div>
    </li>
  );
}
