"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { formatNoticeWhen } from "@/components/dashboard/notice-panel";
import { PageLink } from "@/components/ui/page-link";
import { describeError } from "@/lib/api-errors";
import {
  beepFor,
  type BellState,
  isHandled,
  openIt,
  snoozeUrgent,
  takeIt,
} from "@/lib/bell-store";
import type { UrgentItem } from "@/lib/notice-bell-api";
import { reloadIfSamePage } from "@/lib/same-page-link";
import { cn } from "@/lib/utils";

const KEY =
  "inline-flex h-[38px] cursor-pointer items-center justify-center rounded-[9px] border px-[15px] text-[14px] leading-tight font-bold whitespace-nowrap no-underline max-sm:h-12 max-sm:text-[16px]";
const KEY_OPEN = cn(
  KEY,
  "border-[#fb923c] bg-[#fb923c] text-[#1c1206] hover:brightness-110",
);
const KEY_ON = cn(
  KEY,
  "border-[#fb923c] bg-transparent text-[#f8fafc] hover:bg-[#fb923c]/15 disabled:cursor-default disabled:opacity-60",
);
const KEY_LATER = cn(
  KEY,
  "border-white/30 bg-transparent text-[#dbe4ee] hover:bg-white/10",
);

/** 刚弹出 / 刚加一行的 0.6 秒内点了不算：免得正要点页面的那一下落在弹窗的键上。 */
const GUARD_MS = 600;

function typing(): boolean {
  const a = document.activeElement;
  return (
    a instanceof HTMLElement &&
    (a.isContentEditable ||
      a.matches(
        "input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select",
      ))
  );
}

/** 开着确认框（盖住整页、里面没有要打字的格子）：等它关了再弹，只先响一声、铃铛变橙。 */
function confirmOpen(): boolean {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[role="dialog"], [role="alertdialog"], dialog[open]',
    ),
  ].some((d) => {
    if (d.closest("[data-urgent-popup], [data-bell-panel]")) return false;
    if (!d.getClientRects().length) return false;
    if (
      d.querySelector("textarea, input:not([type=checkbox]):not([type=radio])")
    )
      return false;
    if (d.getAttribute("aria-modal") === "true") return true;
    for (
      let e: HTMLElement | null = d, i = 0;
      e && i < 4;
      e = e.parentElement, i++
    ) {
      const r = e.getBoundingClientRect();
      if (
        getComputedStyle(e).position === "fixed" &&
        r.width >= innerWidth * 0.95 &&
        r.height >= innerHeight * 0.95
      )
        return true;
    }
    return false;
  });
}

/**
 * 该发没发出去的急事弹窗（Annie 2027-01-01「按推荐，动手」，样图 Downloads\notice-bar-bell）。
 * 弹不弹只看后端的 popup；没有 ×，点外面、按 Esc 都不关；正在打字不抢光标。
 * 一件：Open / I'm on it / Remind me in 10 min；几件：每行 Open / I'm on it，底下一个 Remind me in 10 min 管剩下的。
 */
export function UrgentPopup({ bell }: { bell: BellState }) {
  const { urgent, snooze, opening } = bell;
  /** 正开着的这个窗里有哪几件（后来的加进来；有人接手的那行留着写名字，处理完的拿掉）。 */
  const [shown, setShown] = useState<number[]>([]);
  const [, tick] = useState(0);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number[]>([]);
  const guard = useRef(0);

  const now = Date.now();
  const due = urgent.filter(
    (u) =>
      u.popup &&
      !isHandled(u) &&
      !opening.includes(u.id) &&
      !((snooze[u.id] ?? 0) > now),
  );
  const dueKey = due.map((u) => u.id).join(",");
  const rows = shown
    .map((id) => urgent.find((u) => u.id === id))
    .filter((u): u is UrgentItem => !!u);
  const open = rows.some((u) => due.includes(u));

  // 最早一件「10 分钟后再说」到点时重算一次。
  const wakeAt = Math.min(
    ...urgent.map((u) => snooze[u.id] ?? 0).filter((t) => t > now),
  );
  useEffect(() => {
    if (!Number.isFinite(wakeAt)) return;
    const t = setTimeout(() => tick((n) => n + 1), wakeAt - Date.now() + 50);
    return () => clearTimeout(t);
  }, [wakeAt]);

  useEffect(() => {
    if (!dueKey) {
      setShown([]);
      return;
    }
    const ids = dueKey.split(",").map(Number);
    void beepFor(ids);
    let timer: ReturnType<typeof setTimeout>;
    const tryOpen = () => {
      if (confirmOpen()) {
        timer = setTimeout(tryOpen, 300);
        return;
      }
      setShown((prev) => {
        const add = ids.filter((id) => !prev.includes(id));
        if (!add.length) return prev;
        guard.current = performance.now() + GUARD_MS;
        return [...prev, ...add];
      });
    };
    tryOpen();
    return () => clearTimeout(timer);
  }, [dueKey]);

  // 开着时 Esc 什么都不做：不关弹窗，也不让浏览器清空搜索框、不关底下的东西。
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || typing()) return;
    const before = document.activeElement;
    const el = box.current;
    // 焦点放在窗上、不放在键上：正好按下的 Enter / 空格不会点到键。
    el?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement && before.isConnected)
        before.focus({ preventScroll: true });
    };
  }, [open]);

  const take = useCallback(async (id: number, save = takeIt) => {
    setBusy((b) => [...b, id]);
    setErrors((e) =>
      Object.fromEntries(Object.entries(e).filter(([k]) => k !== String(id))),
    );
    try {
      await save(id);
    } catch (error) {
      setErrors((e) => ({ ...e, [id]: describeError(error) }));
    } finally {
      setBusy((b) => b.filter((x) => x !== id));
    }
  }, []);

  if (!open) return null;
  const many = rows.length > 1;
  const early = () => performance.now() < guard.current;
  const waiting = rows.filter((u) => due.includes(u)).map((u) => u.id);
  const later = (
    <button
      type="button"
      onClick={() => {
        if (early()) return;
        snoozeUrgent(waiting);
      }}
      className={KEY_LATER}
    >
      Remind me in 10 min
    </button>
  );

  return createPortal(
    <div
      data-urgent-popup
      className="fixed inset-0 z-[1200] flex items-center justify-center bg-[rgba(2,6,12,.5)] p-4 font-sans max-sm:items-end max-sm:p-0 print:hidden"
    >
      <div
        ref={box}
        role="alertdialog"
        aria-label="Not sent"
        tabIndex={-1}
        className={cn(
          "urgent-box box-border max-h-[calc(100dvh-32px)] w-[500px] max-w-full overflow-y-auto rounded-[14px] border border-l-[6px] border-[#fb923c]/45 border-l-[#f97316] bg-[#152234] text-left text-[15px] leading-[1.45] font-medium text-[#f8fafc] outline-none max-sm:max-h-[82dvh] max-sm:w-full max-sm:rounded-t-[18px] max-sm:rounded-b-none max-sm:border-b-0",
          many && "w-[680px]",
        )}
      >
        {many ? (
          <p className="px-5 pt-4 text-[19px] font-extrabold text-[#fdba74]">
            {rows.length} things not sent
          </p>
        ) : null}
        {rows.map((u) => (
          <div
            key={u.id}
            data-urgent={u.id}
            className={cn(
              "px-5 py-3.5",
              many &&
                "flex items-center gap-4 border-b border-white/[.12] max-sm:block",
            )}
          >
            <div
              className={cn(
                "[overflow-wrap:anywhere]",
                many && "min-w-0 flex-1",
              )}
            >
              <p
                className={cn(
                  "font-extrabold",
                  isHandled(u) ? "text-[#cbd5e1]" : "text-[#fdba74]",
                  many ? "text-[16px]" : "text-[19px]",
                )}
              >
                {u.title}
              </p>
              <p className="mt-[3px] font-bold">{u.what}</p>
              <p className="text-[#dbe4ee]">{u.how_to}</p>
              {u.taken?.expired ? <p>{takenLine(u)}</p> : null}
              {errors[u.id] ? (
                <p role="alert" className="text-[13.5px] text-[#f87171]">
                  Not saved. {errors[u.id]} Click again.
                </p>
              ) : null}
            </div>
            <div
              className={cn(
                "flex flex-wrap items-center gap-2.5",
                many
                  ? "flex-none max-sm:mt-2.5 max-sm:[&>a]:h-11 max-sm:[&>a]:flex-1 max-sm:[&>button]:h-11 max-sm:[&>button]:flex-1"
                  : "mt-4 max-sm:flex-col max-sm:items-stretch",
              )}
            >
              {isHandled(u) ? (
                <span className="font-bold">{takenLine(u)}</span>
              ) : (
                <>
                  <PageLink
                    href={u.link}
                    onClick={(e) => {
                      if (early()) {
                        e.preventDefault();
                        return;
                      }
                      reloadIfSamePage(e);
                      // Open 算接手；窗关上，剩下没人接手的 10 分钟后再弹。
                      const rest = waiting.filter((id) => id !== u.id);
                      if (rest.length) snoozeUrgent(rest);
                      setShown([]);
                      void take(u.id, openIt);
                    }}
                    className={KEY_OPEN}
                  >
                    {u.link_label} →
                  </PageLink>
                  <button
                    type="button"
                    disabled={busy.includes(u.id)}
                    onClick={() => {
                      if (!early()) void take(u.id);
                    }}
                    className={KEY_ON}
                  >
                    I&apos;m on it
                  </button>
                </>
              )}
              {many ? null : later}
            </div>
          </div>
        ))}
        {many ? (
          <div className="flex justify-end px-5 pt-3 pb-4 max-sm:flex-col max-sm:pb-5">
            {later}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/** 「Ben is on it · 8:39 AM」「You're on it · 8:41 AM」；过了 10 分钟还没处理完：「Ben took this at 8:39 AM.」 */
export function takenLine(u: UrgentItem): string {
  if (!u.taken) return "Nobody is on it";
  const at = formatNoticeWhen(u.taken.at);
  if (u.taken.expired)
    return `${u.taken.mine ? "You" : u.taken.name} took this at ${at}.`;
  return `${u.taken.mine ? "You're" : `${u.taken.name} is`} on it · ${at}`;
}
