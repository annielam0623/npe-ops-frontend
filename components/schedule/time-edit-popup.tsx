"use client";

import { useLayoutEffect, useRef, useState } from "react";

import { BTN_GREEN, BTN_PLAIN, YELLOW } from "@/components/hr/schedule-leave/ui";
import { DARK_SECONDARY_BUTTON_CLASS } from "@/components/ui/buttons";
import { cn } from "@/lib/utils";

import { TimePicker } from "./time-picker";

/** Done 只把时间放到页面上（不是提交，所以不用蓝色；Annie 2026-10-11 蓝色只给提交键）。 */
const DONE_BUTTON_CLASS =
  "rounded-md border border-white bg-white px-4 py-2 text-sm font-semibold text-[#0b1727] hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-60";

/**
 * 两种配色（12-03 交接「9 的小窗放在浅色总览上颜色不对」，同 Day timeline / Responses 卡的 tone="light"）：
 * dark = 旧 /schedule 深色周表（不变）；light = HR › Schedule 总览的白卡片，键照总览改班弹窗（Done 灰绿 = 只放到页面上，Cancel 白）。
 */
const TONES = {
  dark: {
    box: "border-white/25 bg-[#0b1727] text-white shadow-[0_10px_30px_rgba(0,0,0,.55)]",
    title: "text-white",
    label: "text-white/70",
    unsaved:
      "rounded-[8px] border border-[rgba(250,204,21,.5)] bg-[rgba(253,224,71,.14)] px-3 py-2 text-[12.5px] text-[#fde68a]",
    hint: "text-white/55",
    done: cn(DONE_BUTTON_CLASS, "flex-1"),
    cancel: cn(DARK_SECONDARY_BUTTON_CLASS, "flex-1"),
    saveWhere: "Click Save at the top to save the week.",
  },
  light: {
    box: "border-black/15 bg-white text-[#1a1a1a] shadow-[0_10px_30px_rgba(0,0,0,.25)]",
    title: "text-[#1a1a1a]",
    label: "text-[#475569] font-bold",
    unsaved: YELLOW,
    hint: "text-[#475569]",
    done: cn(BTN_GREEN, "flex-1 justify-center"),
    cancel: cn(BTN_PLAIN, "flex-1 justify-center"),
    saveWhere: "Click Save at the bottom of the schedule to save it.",
  },
} as const;

/**
 * 改一个班的时间（Annie 2026-10-29 A8「需要在改时间的小页面上设置save，不要再点其他地方，根本点不了」；
 * 后来整周一个 Save（B9 Q1）：小窗的键改叫 Done，只把新时间放到页面上，等整周 Save 一起存）。
 * preview https://claude.ai/artifact/5jHSPfjGt9eD187iP8i2ut Q1–Q4 照推荐：
 * - 在卡片上方弹独立小窗（上面放不下就放下面），写着谁、哪天、什么班；Start / End 并排，时间列表开在小窗里面，不盖键。
 * - 后面一层透明遮罩接住「点外面」：没改过直接关；改过出黄框「Unsaved changes」，键换成 Done / Discard。Esc 同点外面。
 * - 小窗开着时周表上别的格子点不了（被遮罩挡住）。
 */
export function TimeEditPopup({
  anchor,
  title,
  start: initialStart,
  end: initialEnd,
  onDone,
  onClose,
  tone = "dark",
}: {
  /** 被点的那张卡片（量位置用）。 */
  anchor: HTMLElement | null;
  /** 「Jing · Mon 11/2 · Open」。 */
  title: string;
  start: string;
  end: string;
  onDone: (start: string, end: string) => void;
  onClose: () => void;
  tone?: "dark" | "light";
}) {
  const t = TONES[tone];
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(initialEnd);
  const [asking, setAsking] = useState(false);
  const [place, setPlace] = useState<{
    left: number;
    top?: number;
    bottom?: number;
  } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const changed = start !== initialStart || end !== initialEnd;
  const ready = Boolean(start && end);

  // 量卡片的位置：上面有 300px 就从卡片顶上往上长，不然从卡片底下往下长。
  useLayoutEffect(() => {
    const r = anchor?.getBoundingClientRect();
    if (!r) {
      setPlace({ left: 16, top: 80 });
      return;
    }
    const W = 300;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - W - 8));
    setPlace(
      r.top > 300
        ? { left, bottom: window.innerHeight - r.top + 6 }
        : { left, top: r.bottom + 6 },
    );
  }, [anchor]);

  function outside() {
    if (!changed) onClose();
    else setAsking(true);
  }

  function done() {
    if (!ready) return;
    onDone(start, end);
  }

  return (
    <>
      <div
        data-time-popup-backdrop
        className="fixed inset-0 z-[60]"
        onClick={outside}
        aria-hidden
      />
      <div
        ref={boxRef}
        role="dialog"
        data-urgent-wait
        aria-label="Change the time"
        data-time-popup
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            outside();
          }
        }}
        style={place ?? { left: 16, top: 80 }}
        className={cn("fixed z-[61] flex w-[300px] flex-col gap-2.5 rounded-[10px] border p-3", t.box)}
      >
        <div className={cn("text-[13px] font-semibold", t.title)}>{title}</div>
        <div className="flex gap-3">
          <div className={cn("flex flex-col gap-1 text-[11.5px]", t.label)}>
            Start
            <span className="flex flex-col">
              <TimePicker
                ariaLabel="Start time"
                value={start}
                onChange={(v) => {
                  setStart(v);
                  setAsking(false);
                }}
                inline
                tone={tone}
              />
            </span>
          </div>
          <div className={cn("flex flex-col gap-1 text-[11.5px]", t.label)}>
            End
            <span className="flex flex-col">
              <TimePicker
                ariaLabel="End time"
                value={end}
                onChange={(v) => {
                  setEnd(v);
                  setAsking(false);
                }}
                inline
                tone={tone}
              />
            </span>
          </div>
        </div>
        {asking ? (
          <div
            data-time-popup-unsaved
            className={t.unsaved}
          >
            Unsaved changes. Click Done to put the new time on the schedule, or
            Discard to keep the old one.
          </div>
        ) : null}
        <p className={cn("text-[11px]", t.hint)}>
          Done puts the new time on the schedule. {t.saveWhere}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            data-time-popup-done
            disabled={!ready}
            onClick={done}
            className={t.done}
          >
            Done
          </button>
          <button
            type="button"
            data-time-popup-cancel
            onClick={onClose}
            className={t.cancel}
          >
            {asking ? "Discard" : "Cancel"}
          </button>
        </div>
      </div>
    </>
  );
}
