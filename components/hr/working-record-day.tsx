"use client";

import { useId, type ReactNode } from "react";

import { Modal } from "@/components/ui/modal";

import { dayHeader } from "./working-record-utils";

/** ⚠ PREVIEW：月表点一格，看那天的角色、团名全称、车号和 📷（内容就是周表那张卡）。 */
export function DayDialog({
  name,
  date,
  notCompleted,
  onClose,
  children,
}: {
  name: string;
  date: string;
  notCompleted: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <Modal
      titleId={titleId}
      onDismiss={onClose}
      night
      panelClassName="max-w-[340px] overflow-hidden !rounded-[12px]"
    >
      <div data-wrm-dialog>
        <header className="flex items-start justify-between gap-3 border-b-[0.5px] border-black/10 px-3.5 py-2.5 night:border-white/10">
          <h3
            id={titleId}
            className="text-[14px] font-semibold text-[#1a1a1a] night:text-white/90"
          >
            {name} · {dayHeader(date)}
            {notCompleted ? (
              <span className="block text-[11px] font-bold text-[#b45309] night:text-[#fcd34d]">
                Not completed on Dispatch yet
              </span>
            ) : null}
          </h3>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="cursor-pointer text-[16px] leading-none text-[#555] night:text-white/60"
          >
            ×
          </button>
        </header>
        <div className="px-3.5 py-3 text-[12px]">{children}</div>
      </div>
    </Modal>
  );
}
