"use client";

import type { ReactNode } from "react";

import type { ActionResult } from "@/components/ui/action-result";
import { DARK_PRIMARY_BUTTON_CLASS } from "@/components/ui/buttons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { Rule } from "@/lib/schedule-engine";
import { gapDayLabel, gapRange } from "@/lib/schedule-gaps";
import type { ScheduleGap } from "@/types";

import { allowedByText, allowRulePhrase } from "./rules";

/**
 * 12-10 Allow gaps：批请假 / 批换班时的黄框（preview ⑥）。提醒、不是报错：列空档 + 蓝色 Got it（按了带 ack_gaps=true 再批一次）。
 * 黄框出来时调用方把 Approve 灰掉；改了日期 / 时间 / 类型就收起黄框。
 */
export function GapAckBox({
  what = "this",
  gaps,
  rules,
  busy,
  onGotIt,
}: {
  /** 「Approving <what> leaves a gap in coverage:」 */
  what?: string;
  gaps: readonly ScheduleGap[];
  rules?: readonly Rule[] | null;
  busy: boolean;
  onGotIt: () => void;
}) {
  return (
    <div
      data-gap-ack-box
      className="rounded-[10px] border border-[#eab308] bg-[#fef9c3] p-3 text-[12.5px] text-[#713f12]"
    >
      <b>Approving {what} leaves a gap in coverage:</b>
      <ul className="my-1 list-disc pl-5">
        {gaps.map((g, i) => (
          <li key={i}>
            {gapDayLabel(g.date)} · nobody {gapRange(g)}
          </li>
        ))}
      </ul>
      These days are covered by{" "}
      {allowRulePhrase(
        rules,
        gaps.map((g) => g.date),
      )}
      . Press Got it to approve anyway.
      <div className="mt-2 text-right">
        <button
          type="button"
          data-gap-ack-got-it
          disabled={busy}
          onClick={onGotIt}
          className={DARK_PRIMARY_BUTTON_CLASS}
        >
          {busy ? "Approving…" : "Got it"}
        </button>
      </div>
    </div>
  );
}

/**
 * 12-10 Allow gaps 的 Got it 框（preview https://claude.ai/artifact/JG8yBeaeVn3BfTowmH5SYr ③⑤⑥）：
 * 后端回 acknowledgeable: true ⇒ 逐段列空档（哪天几点、哪个改动造成的、被哪条规则放行），Got it = 带 ack_gaps=true 再发一次。
 * Got it 是蓝色：按了就是提交保存（「蓝色按钮只用于提交」）。Cancel = 不存，页面上的改动留着。
 * 出错（例如这期间规则被关掉）留在框里显示后端原话（ConfirmDialog）。
 */
export function GapAckDialog({
  title = "This leaves a gap in coverage",
  intro = "Nobody is scheduled on:",
  gaps,
  causeOf,
  rules,
  action = "save it",
  confirmLabel = "Got it",
  busyLabel = "Saving…",
  extra,
  onConfirm,
  onClose,
}: {
  title?: string;
  intro?: string;
  gaps: readonly ScheduleGap[];
  /** 这一段是页面上哪个改动造成的（「caused by your change to …」）；找不到 = null。 */
  causeOf?: (gap: ScheduleGap) => string | null;
  /** 这一组的规则（算规则名用）；没读到 = 只写「Allowed」。 */
  rules: readonly Rule[] | null | undefined;
  /** 最后一句「Press Got it to <action> anyway.」 */
  action?: string;
  confirmLabel?: string;
  busyLabel?: string;
  /** 放在说明下面的别的句子（例如 Publish 的「有没存的改动」「谁会收到通知」）。 */
  extra?: ReactNode;
  onConfirm: () => Promise<ActionResult>;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      title={title}
      confirmLabel={confirmLabel}
      busyLabel={busyLabel}
      confirmClassName={DARK_PRIMARY_BUTTON_CLASS}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <div data-gap-ack>
        <p>{intro}</p>
        <ul className="mt-1 list-disc pl-5 text-[#A32D2D] night:text-red-300">
          {gaps.map((g, i) => {
            const cause = causeOf?.(g) ?? null;
            return (
              <li key={i} data-gap-ack-row={g.date}>
                <b>{gapDayLabel(g.date)}</b> · nobody {gapRange(g)}
                {cause ? ` — caused by your change to ${cause}.` : ""}{" "}
                <span
                  data-gap-ack-allowed
                  className="text-[12px] font-semibold text-[#475569] night:text-white/60"
                >
                  {allowedByText(rules, g.date)}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
      <p data-gap-ack-note>
        These days are covered by{" "}
        {allowRulePhrase(
          rules,
          gaps.map((g) => g.date),
        )}
        . Press Got it to {action} anyway.
      </p>
      {extra}
    </ConfirmDialog>
  );
}
