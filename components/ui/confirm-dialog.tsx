"use client";

import { useId, useState, type ReactNode } from "react";

import type { ActionResult } from "./action-result";
import {
  DANGER_BUTTON_CLASS,
  DARK_PRIMARY_BUTTON_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from "./buttons";
import { Modal } from "./modal";
import { OtherDayConfirm } from "./other-day-confirm";
import { otherDayOf } from "@/lib/other-day";

interface ConfirmDialogProps {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  /** 进行中按钮上的文字，例如 "Deleting…"。 */
  busyLabel: string;
  /** 不可逆 / 收权限的操作用红色按钮。 */
  danger?: boolean;
  /** 里面有逐单名单表格时用：弹窗放宽、太高就在框里滚动。 */
  wide?: boolean;
  /** 提交类确定键（Save / Send / Text / Turn on…）：蓝色 #3b82f6（Annie 2026-11-19 Save 类一律蓝）。不给 = 深灰，用于 Replace / Discard / Deactivate 这类不是提交的。 */
  submit?: boolean;
  /** 确认键换样式（例如蓝色提交键）；不给照旧。 */
  confirmClassName?: string;
  /** 框里填的东西不对时确认键先灰着（例如给导游加的一句太长）。 */
  confirmDisabled?: boolean;
  onConfirm: () => Promise<ActionResult>;
  onClose: () => void;
  /**
   * 135：发送弹窗传要发的日子（YYYY-MM-DD）和发的是什么。点确认那一刻日子不是洛杉矶今天 ⇒ 先弹「This is not today」，
   * Yes 才调 onConfirm，Cancel 什么都不发。不传 = 不检查（不是发送的弹窗）。
   */
  sendFor?: { date: string; what: string };
}

/** 代替 window.confirm：出错时留在弹窗里显示原因，可重试。 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  busyLabel,
  danger = false,
  submit = false,
  wide = false,
  confirmClassName,
  confirmDisabled = false,
  onConfirm,
  onClose,
  sendFor,
}: ConfirmDialogProps) {
  const titleId = useId();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [askDay, setAskDay] = useState<string | null>(null);

  async function handleConfirm(dayOk = false) {
    if (busy) {
      return;
    }
    const other = sendFor && !dayOk ? otherDayOf(sendFor.date) : null;
    if (other) {
      setAskDay(other);
      return;
    }
    setAskDay(null);
    setError(null);
    setBusy(true);
    const result = await onConfirm();
    // ok 时父组件会卸载本弹窗；redirecting 时保持进行中直到跳走。
    if (result.status === "error") {
      setError(result.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      titleId={titleId}
      onDismiss={busy ? undefined : onClose}
      night
      panelClassName={
        wide ? "max-h-[90vh] max-w-3xl overflow-y-auto p-6" : undefined
      }
    >
      <div className="flex flex-col gap-4">
        <h2
          id={titleId}
          className="text-lg font-semibold text-stone-900 night:text-white/90"
        >
          {title}
        </h2>
        <div className="flex flex-col gap-3 text-sm break-words text-[#1a1a1a] night:text-white/75">
          {children}
        </div>

        {error ? (
          <p role="alert" className="text-sm text-[#A32D2D] night:text-red-300">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={onClose}
            disabled={busy}
            className={SECONDARY_BUTTON_CLASS}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => handleConfirm()}
            disabled={busy || confirmDisabled}
            className={
              confirmClassName ??
              (danger
                ? DANGER_BUTTON_CLASS
                : submit
                  ? DARK_PRIMARY_BUTTON_CLASS
                  : PRIMARY_BUTTON_CLASS)
            }
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
      {askDay && sendFor ? (
        <OtherDayConfirm
          date={askDay}
          what={sendFor.what}
          onYes={() => void handleConfirm(true)}
          onCancel={() => setAskDay(null)}
        />
      ) : null}
    </Modal>
  );
}
