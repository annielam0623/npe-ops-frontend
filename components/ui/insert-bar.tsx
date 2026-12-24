"use client";

import type { RefObject } from "react";

import { cn } from "@/lib/utils";

/**
 * 文本框旁边的「Insert:」按钮：在光标处插入变量（Content Studio 原有的那一行，2026-12-23 起两个群发对话框也用）。
 * tone：auto = 跟着全深色主题（Content Studio 卡片）；light = 永远浅色（Main manifest 白底弹窗、Tour Tracking 奶油色弹窗）；
 * dark = 永远深色（Tickets Tracking 深色弹窗）。
 */
export function InsertBar({
  vars,
  onInsert,
  tone = "auto",
}: {
  vars: string[];
  onInsert: (v: string) => void;
  tone?: "auto" | "light" | "dark";
}) {
  return (
    <div data-insert-bar className="mt-1.5 flex flex-wrap items-center gap-[5px]">
      <span
        className={cn(
          "text-[10px]",
          tone === "dark"
            ? "text-white/50"
            : cn("text-[#1a1a1a]", tone === "auto" && "night:text-white/50"),
        )}
      >
        Insert:
      </span>
      {vars.map((v) => (
        <button
          key={v}
          type="button"
          data-insert={v}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onInsert(v)}
          className={cn(
            "cursor-pointer rounded-[5px] border px-[7px] py-0.5 font-mono text-[10px]",
            tone === "dark"
              ? "border-white/15 bg-white/[.04] text-sky-300 hover:border-sky-300/60 hover:bg-white/[.08]"
              : cn(
                  "border-[#cfe1f6] bg-paper text-[#1a3a5c] hover:border-[#1a3a5c] hover:bg-[#eef6ff]",
                  tone === "auto" &&
                    "night:border-white/15 night:bg-white/[.04] night:text-sky-300 night:hover:border-sky-300/60 night:hover:bg-white/[.08]",
                ),
          )}
        >
          + {v.slice(1, -1)}
        </button>
      ))}
    </div>
  );
}

/**
 * 在受控 textarea 的光标处插入 v（没聚焦过 ⇒ 接在最后），插完光标放在插入的字后面。
 * set = 这个框的 setState；value = 现在的值。
 */
export function insertAtCursor(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  set: (next: string) => void,
  v: string,
) {
  const el = ref.current;
  const start = el?.selectionStart ?? value.length;
  const end = el?.selectionEnd ?? value.length;
  set(value.slice(0, start) + v + value.slice(end));
  requestAnimationFrame(() => {
    el?.focus();
    el?.setSelectionRange(start + v.length, start + v.length);
  });
}
