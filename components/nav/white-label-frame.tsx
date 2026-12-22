"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";

import { usePageVisibility } from "@/lib/page-visibility";
import { WHITE_LABEL_HOME } from "@/lib/staff-permissions";
import { cn } from "@/lib/utils";

/**
 * White Label 账号的外框（Annie 2026-12-22「他们只需要看到moring tracking」，preview A1Fq2p3oHwqVPLjmZBNgU8 v2）：
 * 顶栏只有「Morning Pickup」一项（NPE PARTNER 标志点了也回这页），名字后标签「White Label」，Sign out；
 * 没有 Home / Dashboard / Forecast、没有订单搜索、没有侧栏和 My shortcuts。打别的网址一律送回这页。
 * 不调 nav-config / ui_switches / user-prefs（后端对 White Label 403）：名字用 /api/me（page-visibility 已经读过的那份）。
 * 窄屏：☰ + NPE PARTNER（同 partner 顶栏），菜单里是 Morning Pickup 和 Sign out。
 */
export function WhiteLabelFrame({
  pathname,
  floatButtons,
  children,
}: {
  pathname: string;
  floatButtons: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const vis = usePageVisibility();
  const [menuOpen, setMenuOpen] = useState(false);
  const onHome = pathname === WHITE_LABEL_HOME;

  useEffect(() => {
    if (!onHome) router.replace(WHITE_LABEL_HOME);
  }, [onHome, router]);
  useEffect(() => setMenuOpen(false), [pathname]);

  const me = vis.me;
  const name = me ? me.display_name || me.username : "";

  return (
    <div
      data-white-label-frame
      className="flex min-h-screen flex-col bg-[#06101c] bg-[radial-gradient(circle_at_78%_8%,rgba(14,165,233,.13),transparent_34%),radial-gradient(circle_at_18%_0%,rgba(59,130,246,.08),transparent_28%)] bg-fixed text-[#f8fafc] print:bg-white print:bg-none print:text-black"
    >
      <div
        data-app-topbar
        data-partner-topbar
        className="sticky top-0 z-30 shrink-0 backdrop-blur-[18px] print:hidden"
      >
        <header className="flex h-16 items-center gap-3 border-b border-white/[.06] bg-[rgba(5,11,19,.56)] px-4 max-sm:h-12 sm:gap-4 sm:px-7">
          <button
            type="button"
            aria-label="Open menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
            className="rounded-[10px] border border-white/10 bg-white/[.04] px-2.5 py-1 text-sm text-white max-sm:inline-flex max-sm:size-[26px] max-sm:items-center max-sm:justify-center max-sm:rounded-[7px] max-sm:p-0 max-sm:text-[13px] lg:hidden"
          >
            ☰
          </button>
          <Link
            href={WHITE_LABEL_HOME}
            className="flex shrink-0 items-baseline gap-2 text-white no-underline"
          >
            <span className="text-[22px] leading-none font-black tracking-[-.05em]">
              NPE
            </span>
            <span className="text-[10.5px] font-bold tracking-[.08em] text-[#38bdf8] uppercase">
              Partner
            </span>
          </Link>
          <nav
            aria-label="Partner pages"
            className="flex min-w-0 flex-1 gap-1 max-lg:hidden"
          >
            <PageLink on={onHome} />
          </nav>
          <span className="ml-auto flex shrink-0 items-center gap-3">
            {name ? (
              <span className="flex items-center gap-2 text-[13px] max-sm:hidden">
                <span className="max-w-[160px] truncate">{name}</span>
                <span
                  data-white-label-tag
                  className="rounded-[6px] border border-[#fdba74] bg-[rgba(251,146,60,.12)] px-1.5 text-[11px] font-semibold text-[#fdba74]"
                >
                  White Label
                </span>
              </span>
            ) : null}
            <a
              href="/auth/logout"
              className="rounded-[8px] border border-white/10 px-2 py-[5px] text-[12.5px] whitespace-nowrap text-[#94a3b8] no-underline hover:text-white max-lg:hidden"
            >
              Sign out
            </a>
          </span>
        </header>
        {menuOpen ? (
          <nav
            aria-label="Partner pages menu"
            className="flex flex-col gap-0.5 border-b border-white/[.06] bg-[#081221] px-3 py-2.5 lg:hidden"
          >
            <PageLink on={onHome} />
            <a
              href="/auth/logout"
              className="rounded-[8px] px-2.5 py-2 text-[14px] text-[#cbd5e1] no-underline"
            >
              Sign out
            </a>
          </nav>
        ) : null}
      </div>
      <div className="min-w-0 flex-1 p-4 max-sm:p-3 sm:p-7 print:p-0">
        {onHome ? children : null}
      </div>
      {floatButtons}
    </div>
  );
}

function PageLink({ on }: { on: boolean }) {
  return (
    <Link
      href={WHITE_LABEL_HOME}
      aria-current={on ? "page" : undefined}
      className={cn(
        "rounded-[9px] px-2.5 py-[7px] text-[13.5px] whitespace-nowrap text-[#cbd5e1] no-underline hover:bg-white/[.06] hover:text-white max-lg:text-[14px]",
        on && "bg-white/[.10] font-semibold text-white",
      )}
    >
      Morning Pickup
    </Link>
  );
}
