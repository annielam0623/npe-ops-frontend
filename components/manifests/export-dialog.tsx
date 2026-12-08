"use client";

import { useEffect, useRef, useState } from "react";

import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from "@/components/ui/buttons";
import { Modal } from "@/components/ui/modal";
import { PhoneOneLine } from "@/components/ui/phone";
import { isYmd } from "@/lib/la-date";

/** 最长一年（Annie 2026-12-07「最长时间为一年」；366 天闰年也够）。 */
export const EXPORT_MAX_DAYS = 366;

/**
 * 后端 / Cloudflare 超时（502 / 503 / 504 / 524）或网络断：长日期段一年要 70 秒上下，线上约 100 秒会被切断。
 * 英文经 48 审过（2026-12-08，第一句）；400 / 403 / 其他照旧写后端原句。
 */
export const EXPORT_TIMEOUT_MESSAGE =
  "Could not export: the server took too long to answer or the connection dropped. Nothing was downloaded. Try a shorter date range.";

/** onDownloadRange 抛这个 ⇒ 框里写 EXPORT_TIMEOUT_MESSAGE。 */
export class ExportTimeoutError extends Error {}

const TIMEOUT_STATUSES = new Set([502, 503, 504, 524]);

/** 这次失败算不算超时 / 网络断。 */
export function isExportTimeout(e: unknown, status: number | null): boolean {
  return (
    (status !== null && TIMEOUT_STATUSES.has(status)) || e instanceof TypeError
  );
}

/** From 到 To 一共几天（含两头）；不合法时 0。 */
export function exportDayCount(from: string, to: string): number {
  if (!isYmd(from) || !isYmd(to)) return 0;
  const ms = (ymd: string) => {
    const [y, m, d] = ymd.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(to) - ms(from)) / 86_400_000) + 1;
}

/** 框里的红字（不能下载的原因）；能下载时 ""。 */
export function exportRangeProblem(from: string, to: string): string {
  if (!isYmd(from) || !isYmd(to)) return "Pick both dates.";
  const days = exportDayCount(from, to);
  if (days < 1) return "To must be on or after From.";
  if (days > EXPORT_MAX_DAYS)
    return `Pick one year or less (${EXPORT_MAX_DAYS} days).`;
  return "";
}

/**
 * Main manifest › ↓ Export CSV 的起止日期框（Annie 2026-12-07「做法2，动手」，preview QtpbzRwcC9owZTpZESH7y7）。
 * 默认 From = To = 页面上的日期：不改就走 onDownloadDay（照旧在浏览器里拼当前这页，一字不差）；
 * 别的日期段走 onDownloadRange（后端日期段导出接口），等待时「Loading…」+ Cancel。
 * 框里改日期不改页面日期；导出只读，关框 = Cancel，不拦离开。
 */
export function ManifestExportDialog({
  pageDate,
  scopeLabel,
  onDownloadDay,
  onDownloadRange,
  onClose,
}: {
  pageDate: string;
  /** 说明那一行，例如「Bus Tour · Bryce & Zion · the columns on screen.」 */
  scopeLabel: string;
  /** 只导页面上这一天：同步、不请求后端。 */
  onDownloadDay: () => void;
  /** 导一段日期（或别的单天）：下载完成后 resolve；没有行时 resolve false。 */
  onDownloadRange: (
    from: string,
    to: string,
    signal: AbortSignal,
  ) => Promise<boolean>;
  onClose: () => void;
}) {
  const [from, setFrom] = useState(pageDate);
  const [to, setTo] = useState(pageDate);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  // 关框 / 离开页面 = Cancel：停掉还在等的请求。
  useEffect(() => () => abortRef.current?.abort(), []);

  const problem = exportRangeProblem(from, to);

  function cancel() {
    abortRef.current?.abort();
    onClose();
  }

  async function download() {
    if (problem || loading) return;
    setError("");
    if (from === pageDate && to === pageDate) {
      onDownloadDay();
      onClose();
      return;
    }
    const ctl = new AbortController();
    abortRef.current = ctl;
    setLoading(true);
    try {
      const any = await onDownloadRange(from, to, ctl.signal);
      if (ctl.signal.aborted) return;
      if (!any) {
        setError("No rows on these dates.");
        return;
      }
      onClose();
    } catch (e) {
      if (ctl.signal.aborted) return;
      if (e instanceof ExportTimeoutError) {
        setError(EXPORT_TIMEOUT_MESSAGE);
        return;
      }
      setError(
        `Could not export: ${e instanceof Error ? e.message : String(e)}${/[.!?]$/.test(e instanceof Error ? e.message : "") ? "" : "."} Nothing was downloaded.`,
      );
    } finally {
      if (!ctl.signal.aborted) setLoading(false);
    }
  }

  const inputClass =
    "h-8 w-full rounded-md border border-stone-300 bg-paper px-2 text-[13px] text-[#1a1a1a] disabled:opacity-60 night:border-white/15 night:bg-white/[.06] night:text-white night:[color-scheme:dark]";

  return (
    <Modal
      titleId="manifest-export-title"
      onDismiss={cancel}
      night
      panelClassName="max-w-[420px] p-5"
    >
      <div data-export-dialog>
        <h3
          id="manifest-export-title"
          className="text-[15px] font-semibold text-[#1a1a1a] night:text-white"
        >
          Export CSV
        </h3>
        <p className="mt-1 text-[12.5px] text-stone-500 night:text-white/55">
          <PhoneOneLine>{scopeLabel}</PhoneOneLine>
        </p>
        <div className="mt-3 grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <label className="block text-[12px] font-medium text-stone-600 night:text-white/65">
            From
            <input
              type="date"
              data-export-from
              value={from}
              disabled={loading}
              onChange={(e) => {
                setFrom(e.target.value);
                setError("");
              }}
              className={`mt-1 ${inputClass}`}
            />
          </label>
          <label className="block text-[12px] font-medium text-stone-600 night:text-white/65">
            To
            <input
              type="date"
              data-export-to
              value={to}
              disabled={loading}
              onChange={(e) => {
                setTo(e.target.value);
                setError("");
              }}
              className={`mt-1 ${inputClass}`}
            />
          </label>
        </div>
        {loading ? (
          <p
            data-export-loading
            role="status"
            className="mt-3 flex items-center gap-2 text-[12.5px] text-stone-600 night:text-white/65"
          >
            <span
              aria-hidden
              className="size-3.5 animate-spin rounded-full border-2 border-stone-300 border-t-stone-700 night:border-white/20 night:border-t-white/80"
            />
            Loading… This can take a moment for a long range.
          </p>
        ) : null}
        {problem && (from || to) ? (
          <p
            data-export-problem
            className="mt-3 text-[12.5px] text-[#b91c1c] night:text-red-300"
          >
            {problem}
          </p>
        ) : null}
        {error ? (
          <p
            data-export-error
            role="alert"
            className="mt-3 text-[12.5px] text-[#b91c1c] night:text-red-300"
          >
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            data-export-cancel
            onClick={cancel}
            className={SECONDARY_BUTTON_CLASS}
          >
            Cancel
          </button>
          <button
            type="button"
            data-export-download
            onClick={download}
            disabled={!!problem || loading}
            className={PRIMARY_BUTTON_CLASS}
          >
            ↓ Download
          </button>
        </div>
      </div>
    </Modal>
  );
}
