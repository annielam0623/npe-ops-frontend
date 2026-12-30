"use client";

import { useCallback, useEffect, useId, useState } from "react";

import { Modal } from "@/components/ui/modal";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  fetchSheetLines,
  saveSheetLines,
  SHEET_FIELDS,
  supplierFileUrl,
  type CommissionAddon,
  type SheetField,
  type SheetLine,
  type SheetLineChange,
  type SheetLines,
  type SupplierFile,
} from "@/lib/commission-api";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import { ApiError } from "@/types";

import { fmtUs } from "./commission-addons";
import { isPapillon, paxError, sheetAmount } from "./commission-model";
import {
  CHG,
  LINK,
  money,
  NUM,
  SAVE_BTN,
  ST_DIM,
  ST_GREEN,
  ST_RED,
  TABLE,
  TD,
  TH,
  WHITE_BTN,
  YELLOW_BOX,
} from "./payroll-ui";

/*
 * 点文件条上的「4 lines」⇒ 看系统从 Papillon 单子上读出的行，读错了可以改（G480，preview g480-papillon，Annie 2026-12-30「动手」）。
 * 数据从哪来：后端看图读出（GET …/supplier-files/{id}/lines）；到哪去：只到 Supplier check、Supplier paid、Not logged by guide，
 * 不动佣金、不动 Supplier Pay NPE?。
 * 先选后存：看不清的格子黄色；改了的、点了 Correct as read 的行淡黄，按 Save 才存（全存或全不存）；关掉前先问。
 * 要不要核对只看后端的 to_check（跟文件条上那句同一个判断），不自己拿 unsure / problems 猜。
 */

type Draft = Record<SheetField, string>;

const ASK = "You have changes that are not saved. Leave without saving?";
const INPUT =
  "rounded-md border px-2 py-[4px] text-[12.5px] text-[#1a1a1a]";
const PLAIN = "border-[#cbd2dc] bg-white";
/** 看不清、还没核对的格子（preview .un）。 */
const UNSURE = "border-[#d97706] bg-[#fde68a]";

const draftOf = (l: SheetLine): Draft => ({
  supplier_conf: l.supplier_conf ?? "",
  service_date: l.service_date ?? "",
  pax: l.pax == null ? "" : String(l.pax),
  addon_id: l.addon_id == null ? "" : String(l.addon_id),
  amount: l.amount ?? "",
});

/** 页面先挡一下（后端 400 的原句）。 */
function fieldError(k: SheetField, v: string): string | null {
  const t = v.trim();
  if (k === "supplier_conf") return t ? null : "Enter the Order number.";
  if (k === "service_date") return t ? null : "Enter the date.";
  if (k === "pax") return t ? paxError(t) : "Enter the number of guests.";
  if (k === "amount") return sheetAmount(t) ? null : "Enter the amount like 120.00.";
  return t ? null : "Pick a Papillon add-on.";
}

function changeOf(line_id: string, d: Draft, keys: SheetField[]): SheetLineChange {
  const out: SheetLineChange = { line_id };
  for (const k of keys) {
    const v = d[k].trim();
    if (k === "pax" || k === "addon_id") out[k] = Number(v);
    else out[k] = k === "amount" ? (sheetAmount(v) ?? v) : v;
  }
  return out;
}

/** "4 lines · 27 pax · $1,620.00"；有格子没读出来 ⇒ 说明合计不全。 */
export function totalsText(f: SupplierFile): string {
  const n = `${f.lines} ${f.lines === 1 ? "line" : "lines"}`;
  const t = f.totals;
  if (!t) return n;
  const partial = t.pax_unread > 0 || t.amount_unread > 0;
  return `${n} · ${t.pax} pax · ${money(t.amount)}${partial ? " (some cells not read)" : ""}`;
}

export function SupplierLines({
  file,
  addons,
  onClose,
  onSaved,
  onUnauthorized,
}: {
  file: SupplierFile;
  addons: CommissionAddon[];
  onClose: () => void;
  /** 存好了（或发现文件变了）⇒ 文件条和对比跟着重拉。 */
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const titleId = useId();
  const [data, setData] = useState<SheetLines | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadKey, setLoadKey] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [save, setSave] = useState<
    null | "saving" | "saved" | { error: string; reload?: boolean }
  >(null);

  useEffect(() => {
    const c = new AbortController();
    setLoadError(null);
    fetchSheetLines(file.id, c.signal)
      .then(setData)
      .catch((e) => {
        if (c.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorized();
        else setLoadError(describeError(e));
      });
    return () => c.abort();
  }, [file.id, loadKey, onUnauthorized]);

  const papillon = addons.filter((a) => a.active && isPapillon(a.product_name));
  const lines = data?.lines ?? [];
  const changedKeys = (l: SheetLine): SheetField[] => {
    const d = drafts[l.line_id];
    if (!d) return [];
    const base = draftOf(l);
    return SHEET_FIELDS.filter((k) => d[k].trim() !== base[k]);
  };
  // 要存的行：点了 Correct as read ⇒ 5 格都发；不然只发改了的
  const pending = lines
    .map((l) => ({
      l,
      keys: confirmed.has(l.line_id) ? [...SHEET_FIELDS] : changedKeys(l),
    }))
    .filter((x) => x.keys.length > 0);
  const dirty = pending.length > 0;
  const saving = save === "saving";
  useLeaveGuard(dirty, ASK);

  const close = useCallback(() => {
    if (dirty && !window.confirm(ASK)) return;
    onClose();
  }, [dirty, onClose]);

  function edit(l: SheetLine, k: SheetField, v: string) {
    setDrafts((cur) => ({
      ...cur,
      [l.line_id]: { ...(cur[l.line_id] ?? draftOf(l)), [k]: v },
    }));
    setRowErrors((cur) => ({ ...cur, [l.line_id]: "" }));
    setSave(null);
  }
  function setConfirm(id: string, on: boolean) {
    setConfirmed((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    setSave(null);
  }
  function clear() {
    setDrafts({});
    setConfirmed(new Set());
    setRowErrors({});
  }

  async function doSave() {
    if (!data || !dirty || saving) return;
    const bad: Record<string, string> = {};
    for (const { l, keys } of pending) {
      const d = drafts[l.line_id] ?? draftOf(l);
      const m = keys.map((k) => fieldError(k, d[k])).find(Boolean);
      if (m) bad[l.line_id] = m;
    }
    setRowErrors(bad);
    if (Object.keys(bad).length)
      return setSave({ error: "Fix the rows in red, then click Save." });
    setSave("saving");
    try {
      const next = await saveSheetLines(file.id, {
        version: data.version,
        lines: pending.map(({ l, keys }) =>
          changeOf(l.line_id, drafts[l.line_id] ?? draftOf(l), keys),
        ),
      });
      setData(next);
      clear();
      setSave("saved");
      onSaved();
    } catch (e) {
      if (isStatus(e, 401)) return onUnauthorized();
      const id = e instanceof ApiError ? (e.body as { line_id?: unknown } | null)?.line_id : null;
      if (typeof id === "string" && lines.some((l) => l.line_id === id)) {
        setRowErrors({ [id]: describeError(e) });
        setSave({ error: "Not saved. See the red text on the row." });
      } else setSave({ error: describeError(e), reload: isStatus(e, 409) });
    }
  }

  /** 409：文件变过了 ⇒ 拿最新的行，没存的改动作废（先问）。 */
  function reload() {
    if (dirty && !window.confirm(ASK)) return;
    clear();
    setSave(null);
    setData(null);
    setLoadKey((k) => k + 1);
    onSaved();
  }

  function row(l: SheetLine) {
    const d = drafts[l.line_id] ?? draftOf(l);
    const base = draftOf(l);
    const changed = changedKeys(l);
    const ok = confirmed.has(l.line_id);
    const full = SHEET_FIELDS.every((k) => d[k].trim());
    // 看不清、还没核对的，和没认出来的 add-on ⇒ 黄
    const yellow = (k: SheetField) =>
      (l.unsure.includes(k) && !ok && !changed.includes(k)) || (k === "addon_id" && !d.addon_id);
    const cls = (k: SheetField, extra: string) => cn(INPUT, yellow(k) ? UNSURE : PLAIN, extra);
    const input = (k: SheetField, label: string, extra: string, type = "text") => (
      <input
        type={type}
        className={cls(k, extra)}
        value={d[k]}
        disabled={saving}
        aria-label={label}
        inputMode={k === "pax" ? "numeric" : k === "amount" ? "decimal" : undefined}
        onChange={(e) => edit(l, k, e.target.value)}
      />
    );
    const was = (k: SheetField, text: string) =>
      changed.includes(k) ? (
        <span className="block text-[11px] whitespace-nowrap text-[#4b5563]">
          was {text || "empty"} · changed, not saved
        </span>
      ) : null;
    const addonName = (v: string) =>
      addons.find((a) => String(a.id) === v)?.product_name ?? (v ? l.product_name : "");
    return (
      <tr key={l.line_id} data-sheet-line={l.line_id} className={cn((ok || changed.length > 0) && CHG)}>
        <td className={TD}>
          {input("service_date", "Travel date", "w-[132px]", "date")}
          {was("service_date", base.service_date && fmtUs(base.service_date))}
        </td>
        <td className={TD}>
          {input("supplier_conf", "Order", "w-[118px]")}
          {was("supplier_conf", base.supplier_conf)}
        </td>
        <td className={TD}>{l.reference}</td>
        <td className={TD}>{l.sheet_product}</td>
        <td className={TD}>
          <select
            className={cls("addon_id", "max-w-[260px]")}
            value={d.addon_id}
            disabled={saving}
            aria-label="Add-on"
            onChange={(e) => edit(l, "addon_id", e.target.value)}
          >
            {base.addon_id ? null : <option value="">Pick an add-on</option>}
            {base.addon_id && !papillon.some((a) => String(a.id) === base.addon_id) ? (
              <option value={base.addon_id}>{l.product_name}</option>
            ) : null}
            {papillon.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} · {a.product_name}
              </option>
            ))}
          </select>
          {was("addon_id", addonName(base.addon_id))}
        </td>
        <td className={cn(TD, NUM)}>
          {input("pax", "# of pax", "w-[56px] text-right")}
          {was("pax", base.pax)}
        </td>
        <td className={cn(TD, NUM)}>
          {input("amount", "Amount", "w-[92px] text-right")}
          {was("amount", base.amount && money(base.amount))}
        </td>
        <td className={TD}>{l.invoice}</td>
        <td className={cn(TD, "min-w-[190px]")}>
          {l.problems.map((p) => (
            <span key={p} className="block text-[12px] text-[#78350f]">
              {p}
            </span>
          ))}
          {ok ? (
            <span className="block text-[12px] text-[#4b5563]">
              Checked, not saved ·{" "}
              <button type="button" className={LINK} disabled={saving} onClick={() => setConfirm(l.line_id, false)}>
                Undo
              </button>
            </span>
          ) : l.to_check ? (
            full ? (
              <button type="button" className={LINK} disabled={saving} onClick={() => setConfirm(l.line_id, true)}>
                Correct as read
              </button>
            ) : (
              <span className="block text-[12px] text-[#4b5563]">Fill in the empty cells.</span>
            )
          ) : null}
          {rowErrors[l.line_id] ? (
            <span className={cn(ST_RED, "block")}>{rowErrors[l.line_id]}</span>
          ) : null}
        </td>
      </tr>
    );
  }

  const toCheck = lines.filter((l) => l.to_check).length;
  const shown = data?.file ?? file;

  return (
    <Modal
      titleId={titleId}
      onDismiss={saving ? undefined : close}
      panelClassName="flex max-h-[92vh] max-w-[1320px] flex-col overflow-hidden bg-[#f5f3ee] text-[#1a1a1a]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e8e8e8] px-4 py-3">
        <b id={titleId} className="min-w-0 text-[13px] break-words">
          {shown.file_name}{" "}
          <span className="font-normal text-[#4b5563]">· {totalsText(shown)}</span>
        </b>
        <a className={LINK} href={supplierFileUrl(file.id)} target="_blank" rel="noreferrer">
          Open the original
        </a>
      </div>
      <div className="min-h-0 overflow-auto px-4 py-3" data-sheet-lines>
        {loadError ? (
          <p className={ST_RED}>
            {loadError}{" "}
            <button type="button" className={LINK} onClick={() => setLoadKey((k) => k + 1)}>
              Retry
            </button>
          </p>
        ) : !data ? (
          <p className={ST_DIM}>Loading…</p>
        ) : (
          <>
            {toCheck ? (
              <p className={cn(YELLOW_BOX, "mb-2.5 block")}>
                {toCheck} {toCheck === 1 ? "line" : "lines"} to check. Compare the
                yellow cells with the original. Fix them, or click Correct as
                read, then click Save.
              </p>
            ) : null}
            <div className="overflow-x-auto">
              <table className={cn(TABLE, "bg-white")}>
                <thead>
                  <tr>
                    {["Travel Date", "Order", "Reference", "Product on the statement", "Add-on", "# of pax", "Amount", "Invoice", ""].map((h) => (
                      <th key={h} className={TH}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>{lines.map(row)}</tbody>
              </table>
            </div>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#e8e8e8] px-4 py-3">
        {save && typeof save === "object" ? (
          <span className={ST_RED}>
            {save.error}{" "}
            {save.reload ? (
              <button type="button" className={LINK} onClick={reload}>
                Reload
              </button>
            ) : null}
          </span>
        ) : save === "saved" && !dirty ? (
          <span className={ST_GREEN}>Saved</span>
        ) : dirty ? (
          <span className={ST_DIM}>
            {pending.length} {pending.length === 1 ? "change" : "changes"} not saved
          </span>
        ) : null}
        <button type="button" className={WHITE_BTN} disabled={saving} onClick={close}>
          Close
        </button>
        <button type="button" className={SAVE_BTN} disabled={!dirty || saving} onClick={() => void doSave()}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </Modal>
  );
}
