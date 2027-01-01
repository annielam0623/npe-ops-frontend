"use client";

import { useState } from "react";

import { confirmLunch, fieldError, type FieldRun } from "@/lib/field-api";

import { CONFIRM_LUNCH_ON } from "./lunch-switch";

/** 出不出 Confirm lunch：这一车有午餐单就出，排没排餐馆都一样。总开关见 lunch-switch.ts。 */
export function hasLunchRow(run: Pick<FieldRun, "lunch_check">): boolean {
  return CONFIRM_LUNCH_ON && !!run.lunch_check;
}

/**
 * Confirm lunch，跟 All guests boarded 同一排（.all-on）；谁几点确认的、红字在下面单独占一行。
 * 餐馆的 Send message / Call 和 Add receipt 拿掉了（Annie 2026-12-31「把send message和call 都拿掉，
 * 然后把guest on board键和confirm lunch键放一排」「餐的小票和send message的按钮都拿掉」）。
 */
export function LunchRow({
  base,
  run,
  preview = false,
  onSaved,
}: {
  base: string;
  run: Pick<FieldRun, "id" | "lunch_check">;
  /** 办公室看的只读预览：点不了。 */
  preview?: boolean;
  onSaved: () => void;
}) {
  const check = run.lunch_check;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!check) return null;

  async function confirm() {
    setError(null);
    setBusy(true);
    try {
      await confirmLunch(base, run.id);
    } catch (e) {
      setError(fieldError(e, "Could not save. Try again."));
      return;
    } finally {
      setBusy(false);
    }
    onSaved();
  }

  return (
    <>
      <button
        type="button"
        className="bt-confirm"
        disabled={preview || !check.can_confirm || busy}
        onClick={() => void confirm()}
      >
        Confirm lunch
      </button>
      {check.confirmed_label || check.no_show_changed ? (
        <div className="lc-meta">
          {check.confirmed_label ? (
            <span className="sent">{check.confirmed_label}</span>
          ) : null}
          {check.no_show_changed ? (
            <span className="lc-ns">
              No show changed after confirm — confirm again
            </span>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <div className="rest-err lc-err" role="alert">
          {error}
        </div>
      ) : null}
    </>
  );
}
