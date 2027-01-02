"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { POLL_INTERVAL_MS, WIDGET_NOTICE } from "./config";
import { isStatus } from "@/lib/api-errors";
import { fetchBellCount } from "@/lib/notice-bell-api";
import { onNoticesChanged } from "@/lib/notice-sync";
import { usePageVisibility } from "@/lib/page-visibility";
import { usePermissions } from "@/lib/staff-permissions";
import { cn } from "@/lib/utils";
import { setVisibleInterval } from "@/lib/visible-poll";

import { BellPanel } from "./bell-panel";

/**
 * 铃铛（Annie 2027-01-01「按推荐，动手」；位置「放在问候语的最后」）：每个员工页顶栏的标题后面，三个 Tracking 页在页头标题后面。
 * 谁看得到 = Dashboard 的 Notice：能进 Dashboard + 「谁看得到」开关对我开着。partner / White Label 一律没有。
 */
export function NoticeBell({ tracking = false }: { tracking?: boolean }) {
  const perms = usePermissions();
  const vis = usePageVisibility();
  const show =
    vis.loaded &&
    perms.ready &&
    !perms.partnerView &&
    perms.canOpen("/dashboard") &&
    vis.visible(WIDGET_NOTICE);
  return show ? <Bell tracking={tracking} /> : null;
}

function Bell({ tracking }: { tracking: boolean }) {
  const pathname = usePathname();
  const ref = useRef<HTMLButtonElement>(null);
  const [polled, setPolled] = useState<number | null>(null);
  // 开着的时候数字跟着列表走（点了 Got it 马上少一个）；关上以后用轻接口的数。
  const [listed, setListed] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  // 第一次回包之前不出；后端没上线（404）/ 不给看（403）一直不出。
  const [on, setOn] = useState(false);

  const gone = useRef(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (gone.current) return;
    const mine = ++seq.current;
    try {
      const n = await fetchBellCount();
      // 晚到的旧回包不能盖掉新的数。
      if (mine === seq.current) setPolled(n);
      setOn(true);
    } catch (error) {
      if (isStatus(error, 404) || isStatus(error, 403)) {
        // 不再每分钟问一次。
        gone.current = true;
        setOn(false);
        return;
      }
      // 没登录由页面自己跳。其他错误：保留上一次的数，下一轮再试。
      if (!isStatus(error, 401)) setOn(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const stop = setVisibleInterval(() => void load(), POLL_INTERVAL_MS);
    const off = onNoticesChanged(load, () => void load());
    return () => {
      stop();
      off();
    };
  }, [load]);

  // 换页就关。
  useEffect(() => setOpen(false), [pathname]);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) ref.current?.focus();
  }, []);

  // 列表里数出来的就是最新的：关上后先用它，不等下一轮。
  const onCount = useCallback((n: number) => {
    seq.current++;
    setListed(n);
    setPolled(n);
  }, []);

  if (!on) return null;
  const n = (open ? listed : null) ?? polled ?? 0;
  return (
    <>
      <button
        ref={ref}
        type="button"
        data-notice-bell
        aria-label={n > 0 ? `Notice, ${n} new` : "Notice"}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "relative inline-flex size-10 flex-none cursor-pointer items-center justify-center rounded-[10px] border border-white/[.18] bg-white/[.04] p-0 text-[#f8fafc] hover:bg-white/10 max-sm:size-[26px] max-sm:rounded-[7px] print:hidden",
          tracking && "size-[34px]",
        )}
      >
        <svg
          viewBox="0 0 24 24"
          aria-hidden
          className="size-5 fill-none stroke-current stroke-2 max-sm:size-[15px]"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9" />
          <path d="M10 20a2.2 2.2 0 0 0 4 0" />
        </svg>
        {n > 0 ? (
          <span
            aria-hidden
            data-bell-count
            className="absolute -top-1.5 -right-1.5 box-border h-[19px] min-w-[19px] rounded-[10px] bg-[#dc2626] px-[5px] text-center font-sans text-[11px] leading-[19px] font-bold tracking-normal text-white tabular-nums max-sm:h-4 max-sm:min-w-4 max-sm:px-1 max-sm:text-[10px] max-sm:leading-4"
          >
            {n > 99 ? "99+" : n}
          </span>
        ) : null}
      </button>
      {open ? (
        <BellPanel anchor={ref} onClose={close} onCount={onCount} />
      ) : null}
    </>
  );
}
