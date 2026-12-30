"use client";

import { useEffect, useRef, type ReactNode } from "react";

import {
  DARK_PRIMARY_BUTTON_CLASS,
  DEEP_PILL,
  DEEP_PILL_NEUTRAL,
} from "@/components/ui/buttons";
import { cn } from "@/lib/utils";

import { plural } from "./guides-config";

const NAV_BTN =
  "flex h-7 min-w-7 cursor-pointer items-center justify-center rounded-[5px] border border-white/30 px-2 text-[12.5px] font-semibold text-white hover:bg-white/10 disabled:cursor-default disabled:opacity-50 ";
/** ‹ › 中性，This week / This month 紫边，同 Staff Schedule；已经在这一期时整个键变淡。 */
const ARROW_BTN = NAV_BTN + DEEP_PILL_NEUTRAL;
const NOW_BTN = NAV_BTN + DEEP_PILL;

/** ‹ 期间 › + 回到现在。 */
export function PeriodNav({
  label,
  unit,
  nowLabel,
  atNow,
  onMove,
  onNow,
}: {
  label: string;
  unit: "week" | "month";
  nowLabel: string;
  atNow: boolean;
  onMove: (by: -1 | 1) => void;
  onNow: () => void;
}) {
  return (
    <div className="flex items-center gap-1.5" data-period-nav>
      <button
        type="button"
        className={ARROW_BTN}
        aria-label={`Previous ${unit}`}
        onClick={() => onMove(-1)}
      >
        ‹
      </button>
      <span
        data-period-label
        className="min-w-[172px] text-center text-[13.5px] font-semibold max-sm:min-w-[128px] max-sm:text-[12.5px]"
      >
        {label}
      </span>
      <button
        type="button"
        className={ARROW_BTN}
        aria-label={`Next ${unit}`}
        onClick={() => onMove(1)}
      >
        ›
      </button>
      <button
        type="button"
        className={NOW_BTN}
        disabled={atNow}
        onClick={onNow}
      >
        {nowLabel}
      </button>
    </div>
  );
}

export type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "error"; message: string };

/** Save + 结果：没存的条数是普通文字，Saved 绿，失败红。贴在屏幕底部，表再长也一直看得到（右边让开 ↑↓ 键）。 */
export function SaveBar({
  count,
  state,
  colorsNote,
  onSave,
}: {
  count: number;
  state: SaveState;
  /** 排导游表：行颜色要存完才变，写明。 */
  colorsNote?: boolean;
  onSave: () => void;
}) {
  return (
    <div
      data-guides-save
      className="sticky bottom-0 z-20 flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5 rounded-t-[10px] border border-white/15 bg-[#0d1b2e] py-2 pr-16 pl-3 text-[12.5px]"
    >
      <SaveError state={state} />
      {count > 0 && state.kind !== "saving" ? (
        <span data-unsaved className="text-white">
          {plural(count, "unsaved change")}
          {colorsNote ? " · row colors update after you save" : ""}
        </span>
      ) : null}
      {state.kind === "saved" && count === 0 ? (
        <span role="status" className="font-semibold text-[#4ade80]">
          Saved
        </span>
      ) : null}
      <button
        type="button"
        disabled={count === 0 || state.kind === "saving"}
        onClick={onSave}
        className={cn(DARK_PRIMARY_BUTTON_CLASS, "!px-4 !py-1 !text-[12.5px]")}
      >
        {state.kind === "saving" ? "Saving…" : "Save"}
      </button>
    </div>
  );
}

/** 存不了的原话，红字单独一行。 */
function SaveError({ state }: { state: SaveState }) {
  return state.kind === "error" ? (
    <p role="alert" className="mr-auto text-[#fca5a5]">
      <b>Not saved.</b> {state.message}
    </p>
  ) : null;
}

/** 深色居中小弹框（交互同 guide-editor.tsx：Esc / 点背景关）。 */
export function DarkDialog({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const pressed = useRef(false);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onMouseDown={(e) => {
        pressed.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressed.current && e.target === e.currentTarget) onClose();
        pressed.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-sm rounded-xl border border-white/10 bg-[#0d1b2e] p-5 text-sm text-white shadow-[0_8px_40px_rgba(0,0,0,.45)]"
      >
        <h2 className="text-sm font-semibold">{title}</h2>
        {subtitle ? (
          <p className="mt-0.5 text-xs text-white/70">{subtitle}</p>
        ) : null}
        {children}
      </div>
    </div>
  );
}
