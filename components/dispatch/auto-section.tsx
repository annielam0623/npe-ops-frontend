/**
 * Send 页最下面那一节「Sent automatically」（Annie 2027-01-01 看过样图「动手，检查和核对都通过后直接上线」）：
 * 会自动发的团（现在只有 Hoover Dam）从 Tour bus pick up 挪到这里，一个团一行，名单默认收起。
 *
 * 数据从哪来：relay-pull 的 hoover_auto（开关、时间、哪个团）和 rounds.tour_car，提示那几句是 hoover-auto.ts 算的。
 * 到哪去：只显示；发送照旧走 relay-panel.tsx 的 askRound → 确认框，这里不另发。
 *
 * ⛔ Send manually 只管这一页的键能不能按：不存、不关自动发。重读名单（刷新、发完）就回到没勾。
 */
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import type { AutoLine } from "./hoover-auto";
import { AutoLines } from "./hoover-crew-rows";
import { JUMP_LINK } from "./unsaved-vehicles-ui";

const RED_ALERT =
  "rounded-[10px] border-2 border-[#dc2626] bg-[#fdecec] px-4 py-2.5 text-[14px] leading-normal font-semibold text-[#b91c1c]";

/** 勾了才变绿的发送键：灰的时候是实心灰，不是淡绿（样图）。 */
const SEND_KEY =
  "h-8 rounded-[7px] border px-3 text-[13px] font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3b82f6]";

/** 这一节的外框（跟上面两步同一种框，没有 Step 号：平时不用做什么）。 */
export function AutoSection({ children }: { children: ReactNode }) {
  return (
    <section
      aria-label="Sent automatically"
      data-auto-section
      className="max-w-full min-w-0 scroll-mt-20 rounded-[14px] border border-white/10 bg-white/[.025] p-4 max-sm:p-3"
    >
      <h2 className="m-0 mb-3 text-[18px] font-[650] text-white max-sm:text-[16px]">
        Sent automatically
      </h2>
      <div className="flex min-w-0 flex-col gap-3">{children}</div>
    </section>
  );
}

/** 有红字时 Send 页最上面那一条，点团名跳到那一行并展开。 */
export function AutoAlert({
  name,
  lines,
  onGo,
}: {
  name: string;
  lines: AutoLine[];
  onGo: () => void;
}) {
  const red = lines.filter((l) => l.tone === "red");
  if (!red.length) return null;
  return (
    <div role="alert" data-auto-alert className={RED_ALERT}>
      <button
        type="button"
        data-phone-keep
        onClick={onGo}
        className={cn(JUMP_LINK, "text-[14px] font-bold")}
      >
        {name}
      </button>
      : {red.map((l) => l.text).join(" ")}
    </div>
  );
}

/** 一个团一行：名字 + 几点自动发 / 红字原因，右边 Send manually + Preview & send；名单点开才看。 */
export function AutoTourCard({
  name,
  tour,
  color,
  lines,
  empty,
  open,
  onOpen,
  manual,
  onManual,
  showManual,
  held,
  busy,
  canSend,
  checking,
  onSend,
  below,
  children,
}: {
  name: string;
  tour: number | null;
  /** 团色（左边那一条）。 */
  color: string;
  lines: AutoLine[];
  /** 一句提示都没有时写的（几单几人）。 */
  empty: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  manual: boolean;
  onManual: (on: boolean) => void;
  /** 有人可以发才出 Send manually。 */
  showManual: boolean;
  /** 这个团有没存的：勾和键都灰。 */
  held: boolean;
  /** 正在核对 / 换天 / 保存：先按不了，勾留着。 */
  busy: boolean;
  /** 名单里有勾着的人。 */
  canSend: boolean;
  checking: boolean;
  onSend: () => void;
  /** 收起时也要看得到的：没存的红框、名单没读到、发送结果。 */
  below: ReactNode;
  /** 名单。 */
  children: ReactNode;
}) {
  const red = lines.filter((l) => l.tone === "red");
  // 收起时只留要处理的（样图）；点开全写。
  const shown = open || !red.length ? lines : red;
  const on = showManual && manual && !held;
  return (
    <div
      data-hoover-section
      data-auto-tour={name}
      className="scroll-mt-20 overflow-hidden rounded-xl bg-paper text-[#1a1a1a]"
    >
      <div
        data-auto-row
        style={{ boxShadow: `inset 6px 0 ${color}` }}
        className="flex items-center gap-x-3 gap-y-2 py-[9px] pr-3.5 pl-5 max-sm:flex-wrap"
      >
        <div className="flex min-w-0 flex-1 items-start gap-2 text-[14px] leading-[1.45] max-sm:basis-full">
          <button
            type="button"
            data-auto-toggle
            data-phone-keep
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} the ${name} list`}
            onClick={() => onOpen(!open)}
            className="flex cursor-pointer gap-2 border-0 bg-transparent p-0 text-left font-bold whitespace-nowrap text-[#1a1a1a]"
          >
            <span aria-hidden className="w-3 text-[#4b5563]">
              {open ? "▾" : "▸"}
            </span>
            {name}
          </button>
          <span aria-hidden>·</span>
          <div data-hoover-auto className="min-w-0 flex-1">
            {shown.length ? <AutoLines lines={shown} tour={tour} /> : empty}
          </div>
        </div>
        <div className="ml-auto flex flex-none items-center gap-3 max-sm:ml-0 max-sm:pl-5">
          {showManual ? (
            <label
              className={cn(
                "flex items-center gap-1.5 text-[13px] font-semibold whitespace-nowrap",
                held ? "cursor-not-allowed text-[#9ca3af]" : "cursor-pointer",
              )}
            >
              <input
                type="checkbox"
                data-send-manually
                checked={on}
                disabled={held || busy}
                onChange={(e) => onManual(e.target.checked)}
                className="size-[17px] accent-[#16a34a]"
              />
              Send manually
            </label>
          ) : null}
          <button
            type="button"
            data-tour-send
            disabled={!on || !canSend || busy}
            onClick={onSend}
            className={cn(
              SEND_KEY,
              on && canSend
                ? "border-[#16a34a] bg-[#16a34a] text-white"
                : "cursor-not-allowed border-[#d1d5db] bg-[#d1d5db] text-[#6b7280]",
            )}
          >
            {checking ? "Checking…" : "Preview & send"}
          </button>
        </div>
      </div>
      {below}
      {open ? (
        <div data-auto-list className="border-t border-[#e5e7eb]">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** 这一天没有自动发的团。 */
export function NoAutoTours() {
  return (
    <p
      data-no-auto-tours
      className="m-0 rounded-xl bg-paper px-[18px] py-3 text-[14px] text-[#374151]"
    >
      No tours are sent automatically on this day.
    </p>
  );
}
