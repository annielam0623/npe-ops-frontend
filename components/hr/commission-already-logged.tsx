"use client";

import { useId, type ReactNode } from "react";

import { Modal } from "@/components/ui/modal";
import type { CommissionEntry, SupplierLine } from "@/lib/commission-api";
import { cn } from "@/lib/utils";

import { ADD_BTN, money, NUM, ST_DIM, TABLE, TD, TH, WHITE_BTN } from "./payroll-ui";

/*
 * 点红字行的「+ Add as missed sale」时，同一天、同一个产品还有没填 conf # 或号不在单子上的行 ⇒ 先问是不是同一单
 * （后端 CR-10，preview g480-papillon 最上面一节，Annie 2026-12-30「Papillon 单子动手」）：导游报了但号没填 / 填错，再加一行佣金就多付一次。
 * 数据从哪来：这张表的行 + Supplier check 的结果；到哪去：This is the sale 只把单子上的号填进那一行的草稿，按 Save changes 才存。
 */
export function AlreadyLoggedDialog({
  line,
  rows,
  dayText,
  checkCell,
  blocked,
  onPick,
  onAddNew,
  onClose,
}: {
  line: SupplierLine;
  rows: CommissionEntry[];
  dayText: string;
  checkCell: (r: CommissionEntry) => ReactNode;
  /** 这一行现在不能改的原因；null = 能选。 */
  blocked: (r: CommissionEntry) => string | null;
  onPick: (r: CommissionEntry) => void;
  onAddNew: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const action = (r: CommissionEntry) => {
    const why = blocked(r);
    return why ? (
      <span className={ST_DIM}>{why}</span>
    ) : (
      <button type="button" className={WHITE_BTN} onClick={() => onPick(r)}>
        This is the sale
      </button>
    );
  };
  return (
    <Modal
      titleId={titleId}
      onDismiss={onClose}
      panelClassName="flex max-h-[90vh] max-w-[900px] flex-col overflow-hidden bg-[#f5f3ee] text-[#1a1a1a]"
    >
      <b id={titleId} className="border-b border-[#e8e8e8] px-4 py-3 text-[13px]">
        Is this sale already logged?
      </b>
      <div className="min-h-0 overflow-auto px-4 py-3 text-[13px]" data-already-logged>
        <p className="mb-1">
          Papillon statement: conf. # <b>{line.supplier_conf || "—"}</b>
          {dayText ? ` · ${dayText}` : ""} · {line.pax ?? "?"} pax
          {line.amount ? ` · ${money(line.amount)}` : ""}
        </p>
        <p className="mb-2.5">
          These rows have the same date and product, but no conf. # or one that
          isn’t on the statement. One of them may be this sale.
        </p>
        <div className="overflow-x-auto max-sm:hidden">
          <table className={TABLE}>
            <thead>
              <tr>
                {["Order #", "Lead guest", "# of pax", "Conf. # typed", "Supplier check", ""].map((h) => (
                  <th key={h} className={TH}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-maybe-row={r.id}>
                  <td className={TD}>{r.order_number || "—"}</td>
                  <td className={TD}>{r.lead_guest_name}</td>
                  <td className={cn(TD, NUM)}>{r.pax ?? "?"}</td>
                  <td className={TD}>{r.supplier_conf || <span className={ST_DIM}>—</span>}</td>
                  <td className={TD}>{checkCell(r)}</td>
                  <td className={cn(TD, "whitespace-nowrap")}>{action(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* 手机：一行一张卡，键一定看得到（表太宽，键会被挤到屏幕外） */}
        <div className="flex flex-col gap-2 sm:hidden">
          {rows.map((r) => (
            <div key={r.id} data-maybe-card={r.id} className="rounded-md border border-[#cfd4dc] p-2">
              <div>
                <b>{r.order_number || "—"}</b> · {r.lead_guest_name} · {r.pax ?? "?"} pax
              </div>
              <div className="text-[12px] text-[#4b5563]">Conf. # typed: {r.supplier_conf || "—"}</div>
              <div className="mb-1.5">{checkCell(r)}</div>
              {action(r)}
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2.5 border-t border-[#e8e8e8] px-4 py-3">
        <button type="button" className={WHITE_BTN} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className={ADD_BTN} onClick={onAddNew}>
          None of these. Add a new row
        </button>
      </div>
    </Modal>
  );
}
