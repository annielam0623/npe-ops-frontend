import { cn } from "@/lib/utils";
import type { OperationReport } from "@/types";

import { DECISION_LABEL, formatWhenFull } from "./config";

/**
 * Resolved 卡片的第三行 / 总表行的结果字（preview Cv9AAc5kjDyVEynaUBSUoC，Annie 2026-12-19
 * 「全部同意推荐，总表的日期换成橙色动手」：Q1 A、Q2 B 先按 A、Q3 B、Q4 A）。
 * 只读列表项里已有的数据，不另取：
 * - No show：details.decision（+ new_order_number）；Declined 且后端带 last_contact.guest_said ⇒「Declined: 原话」；
 *   No show sheet 补建的（resolved_by = "No show sheet"、没选 decision）⇒ what_happened 第一行（= 表上 End Result）；
 *   司机 / 导游撤掉后自动关的（后端 closed_by_field）⇒「No show cleared by the driver / guide」；
 *   Morning Tracking 自动关的（details.tracking_cleared_at）⇒「No show cleared in Morning Tracking」。
 * - Lunch：details.outcome（partner 后端去掉）；没有 Differences ⇒「No differences」。
 * - Complaint / Accident / Emergency：后端带 last_update ⇒ 它的 text，谁 / 时间用它的 by / at。
 * last_contact / closed_by_field / last_update 是后端 dor-resolved-result 加的可选键，旧后端没有 ⇒ 照上面兜底。
 * 拿不到结果 ⇒ text = null，卡片写「Resolved by 谁，时间」，总表行不加字。
 */

/** 后端 no_show_reports.SHEET_USER。 */
const SHEET_USER = "No show sheet";

export interface ResolvedResult {
  /** 结果字（一行）；null = 没有结果，只能写谁、什么时候关的。 */
  text: string | null;
  /** 「谁, 时间」；可能是空串。 */
  by: string;
}

function oneLine(s: string | null | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

function firstLine(s: string | null | undefined): string {
  return oneLine((s ?? "").split(/\r?\n/).find((line) => line.trim()) ?? "");
}

function resultText(r: OperationReport): string | null {
  const d = r.details ?? {};
  if (r.report_type === "no_show") {
    if (d.decision === "accepted") {
      const n = oneLine(d.new_order_number);
      return n ? `${DECISION_LABEL.accepted} → ${n}` : DECISION_LABEL.accepted;
    }
    if (d.decision === "declined") {
      const said = oneLine(r.last_contact?.guest_said);
      return said
        ? `${DECISION_LABEL.declined}: ${said}`
        : DECISION_LABEL.declined;
    }
    if (d.decision === "no_reply") return DECISION_LABEL.no_reply;
    if (r.resolved_by === SHEET_USER) return firstLine(r.what_happened) || null;
    if (r.closed_by_field) return "No show cleared by the driver / guide";
    if (d.tracking_cleared_at) return "No show cleared in Morning Tracking";
    return null;
  }
  if (r.report_type === "lunch") {
    const outcome = oneLine(d.outcome);
    if (outcome) return outcome;
    if (r.lunch_flags && !r.lunch_flags.differences) return "No differences";
    return null;
  }
  return oneLine(r.last_update?.text) || null;
}

/** 不是 Resolved ⇒ null；Resolved 但什么都拿不到（没结果、也没 resolved_by / resolved_at）⇒ null。 */
export function resolvedResult(r: OperationReport): ResolvedResult | null {
  if (r.status !== "resolved") return null;
  // Complaint 等用最后一条 Update 当结果时，谁 / 时间也用那条的；其余用关单的人和时间。
  const upd =
    r.report_type !== "no_show" && r.report_type !== "lunch"
      ? r.last_update
      : null;
  const by = (
    upd?.text?.trim()
      ? [oneLine(upd.by), formatWhenFull(upd.at)]
      : [oneLine(r.resolved_by), formatWhenFull(r.resolved_at)]
  )
    .filter(Boolean)
    .join(", ");
  const text = resultText(r);
  if (!text && !by) return null;
  return { text, by };
}

/** 一行截断；全文放 title（全文也在 Details 里）。contain:inline-size 让长字不把外面的表格撑宽。 */
const ONE_LINE =
  "overflow-hidden text-ellipsis whitespace-nowrap [contain:inline-size]";

/** 收起卡片的第三行（report-item.tsx compact，只 Resolved 有）。 */
export function ResolvedResultLine({ report }: { report: OperationReport }) {
  const res = resolvedResult(report);
  if (!res) return null;
  const full = res.text
    ? `Result: ${res.text}${res.by ? ` · ${res.by}` : ""}`
    : `Resolved by ${res.by}`;
  return (
    <div
      data-report-result={res.text ? "result" : "by"}
      title={full}
      className={cn("mt-[3px] text-xs text-[#4ade80]", ONE_LINE)}
    >
      {res.text ? (
        <>
          <b className="font-bold">Result:</b> {res.text}
          {res.by ? <span className="text-white/50"> · {res.by}</span> : null}
        </>
      ) : (
        <span className="text-white/50">Resolved by {res.by}</span>
      )}
    </div>
  );
}

/** 总表行「Resolved」后面的结果字（summary-table.tsx OrderLine）；没有结果字 ⇒ 不出。 */
export function ResolvedResultInline({ report }: { report: OperationReport }) {
  const text = resolvedResult(report)?.text;
  if (!text) return null;
  return (
    <span
      data-summary-result
      title={text}
      className={cn(
        "min-w-24 flex-[1_1_0] text-[12px] text-[#4ade80]",
        ONE_LINE,
      )}
    >
      {text}
    </span>
  );
}
