"use client";

import { useCallback, useEffect, useId, useState } from "react";

import { Modal } from "@/components/ui/modal";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchCommissionEntryHistory } from "@/lib/commission-api";
import type { ActionLogRow } from "@/types";

import { ST_RED, TABLE, TD, TH, WHITE_BTN } from "./payroll-ui";

/*
 * 一行的 History（preview 第 3 节）：谁、几点、改了什么、前后。导游在导游页的新加 / 改 / 删也在里面。
 * 后端 GET /api/commission/entries/{id}/history（G203 共用形状）；员工看时后端藏掉费率和 Supplier Pay。
 */

const ACTION: Record<string, string> = {
  create: "Added",
  update: "Changed",
  delete: "Deleted",
};

function when(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function CommissionHistory({
  entryId,
  title,
  onClose,
  onUnauthorized,
}: {
  entryId: number;
  title: string;
  onClose: () => void;
  onUnauthorized: () => void;
}) {
  const titleId = useId();
  const [rows, setRows] = useState<ActionLogRow[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    (before: string | null, signal?: AbortSignal) =>
      fetchCommissionEntryHistory(entryId, before, signal)
        .then((p) => {
          setRows((cur) => (before ? [...(cur ?? []), ...p.entries] : p.entries));
          setCursor(p.next_cursor);
          setError(null);
        })
        .catch((e) => {
          if (signal?.aborted) return;
          if (isStatus(e, 401)) onUnauthorized();
          else setError(describeError(e));
        }),
    [entryId, onUnauthorized],
  );

  useEffect(() => {
    const c = new AbortController();
    void load(null, c.signal);
    return () => c.abort();
  }, [load]);

  return (
    <Modal
      workWindow
      titleId={titleId}
      onDismiss={onClose}
      panelClassName="max-h-[85vh] w-full max-w-2xl overflow-auto rounded-xl bg-white p-4 text-[#1a1a1a]"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <b id={titleId} className="text-[13.5px]">
          History · {title}
        </b>
        <button type="button" className={WHITE_BTN} onClick={onClose}>
          Close
        </button>
      </div>
      {error ? <p className={ST_RED}>{error}</p> : null}
      {rows === null && !error ? (
        <p className="text-[12.5px] text-[#4b5563]">Loading…</p>
      ) : null}
      {rows && rows.length === 0 ? (
        <p className="text-[12.5px] text-[#4b5563]">No changes recorded yet.</p>
      ) : null}
      {rows && rows.length ? (
        <div className="overflow-x-auto">
          <table className={TABLE}>
            <thead>
              <tr>
                <th className={TH}>When</th>
                <th className={TH}>Who</th>
                <th className={TH}>What</th>
                <th className={TH}>From → To</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id ?? i}>
                  <td className={`${TD} whitespace-nowrap`}>{when(r.at)}</td>
                  <td className={TD}>{r.by}</td>
                  <td className={TD}>
                    {ACTION[r.action] ?? r.action}
                    {r.what ? ` · ${r.what}` : ""}
                  </td>
                  <td className={TD}>
                    {r.from === null && r.to === null
                      ? r.label
                      : `${r.from ?? "—"} → ${r.to ?? "—"}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {cursor ? (
        <button
          type="button"
          className={`${WHITE_BTN} mt-2`}
          disabled={loadingMore}
          onClick={() => {
            setLoadingMore(true);
            void load(cursor).finally(() => setLoadingMore(false));
          }}
        >
          {loadingMore ? "Loading…" : "Show more"}
        </button>
      ) : null}
    </Modal>
  );
}
