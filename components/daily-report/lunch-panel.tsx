"use client";

import { useRef, useState } from "react";

import { lunchWhen } from "@/components/dispatch-manifest/lunch-submit";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  lunchReceiptUrl,
  receiptFileOk,
  uploadLunchReceipt,
} from "@/lib/daily-report-api";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type { LunchDetail, LunchReceipt, LunchTotals } from "@/types";

import { formatWhen, formatYmd } from "./config";

/**
 * DOR Lunch 详情（Annie 2026-12-16「Lunch 动手」，preview v11 F6w5dCa6nZ7LwWe8B51Mhg 第 1 节，第一步）：
 * 资料几行 + 3 行 × 5 列小表（Dispatch submitted / Guide confirmed / Bus Manifest now × Pax / Total / Turkey / Veggie / Roast Beef）
 * + Receipts 照片。只比合计（Annie「总数多少，分项是多少就可以…只要数量对就行了」「我需要这几列： pax， total， turkey， veg， beef」）。
 * 跟 Dispatch 不同的格标红；Total = T + V + B（前端算）；Total ≠ Pax 橙色小字「1 short / 1 extra」（同导游页）。
 * 第二步（Receipt 行读份数、Outcome）等后端 dor-lunch-receipt（v208），这里不做。
 */

type Col = "pax" | "total" | "turkey" | "veggie" | "beef";
const COLS: { key: Col; long: string; short: string }[] = [
  { key: "pax", long: "Pax", short: "Pax" },
  { key: "total", long: "Total", short: "Total" },
  { key: "turkey", long: "Turkey", short: "T" },
  { key: "veggie", long: "Veggie", short: "V" },
  { key: "beef", long: "Roast Beef", short: "B" },
];

export function lunchTotal(t: LunchTotals): number {
  return t.turkey + t.veggie + t.beef;
}

function cell(t: LunchTotals, key: Col): number {
  return key === "total" ? lunchTotal(t) : t[key];
}

/** Total ≠ Pax：「1 short」/「2 extra」；一样 ⇒ ""。 */
export function shortExtra(t: LunchTotals): string {
  const d = lunchTotal(t) - t.pax;
  if (!d) return "";
  return d < 0 ? `${-d} short` : `${d} extra`;
}

function busTitle(l: LunchDetail): string {
  return l.bus_key ? `${l.tour} · Bus ${l.bus_number}` : l.tour;
}

function dispatchLine(l: LunchDetail): string {
  const n = l.submits.length;
  const last = l.submits[n - 1] ?? l.dispatch;
  if (!last) return "Not submitted yet";
  const who = last.by ? ` by ${last.by}` : "";
  const when = lunchWhen(last.at);
  if (n <= 1) return `Submitted 1 time${who}${when ? ` ${when}` : ""}`;
  return `Submitted ${n} times, last${who}${when ? ` ${when}` : ""}`;
}

/** 小表里一行的名字下面那行小字：谁 · 什么时候。 */
function stampLine(by: string | null, at: string | null): string {
  return [by, formatWhen(at)].filter(Boolean).join(" · ");
}

const TD =
  "border border-white/[.14] px-3 py-1 text-center whitespace-nowrap max-sm:px-1.5";
const TD_NAME = cn(TD, "text-left font-bold");
const BAD = "bg-[#f87171]/25 font-extrabold text-[#fecaca]";

function TotalsRow({
  label,
  shortLabel,
  sub,
  totals,
  against,
  testId,
}: {
  label: string;
  shortLabel: string;
  sub?: string;
  totals: LunchTotals;
  /** 跟谁比（Dispatch 那份）；没有 ⇒ 不标红。 */
  against: LunchTotals | null;
  testId: string;
}) {
  const se = shortExtra(totals);
  return (
    <tr data-lunch-row={testId}>
      <td className={TD_NAME}>
        <span className="max-sm:hidden">{label}</span>
        <span className="sm:hidden">{shortLabel}</span>
        {sub ? (
          <span className="block text-[10.5px] font-normal text-white/50 max-sm:hidden">
            {sub}
          </span>
        ) : null}
      </td>
      {COLS.map((c) => {
        const v = cell(totals, c.key);
        const bad = !!against && v !== cell(against, c.key);
        return (
          <td
            key={c.key}
            data-col={c.key}
            data-bad={bad ? "" : undefined}
            className={cn(TD, bad && BAD)}
          >
            {v}
            {c.key === "total" && se ? (
              <span
                data-short-extra
                className="block text-[10.5px] font-bold text-[#fb923c]"
              >
                {se}
              </span>
            ) : null}
          </td>
        );
      })}
    </tr>
  );
}

function NoteRow({
  label,
  shortLabel,
  text,
  testId,
  amber = false,
}: {
  label: string;
  shortLabel: string;
  text: string;
  testId: string;
  amber?: boolean;
}) {
  return (
    <tr data-lunch-row={testId}>
      <td className={TD_NAME}>
        <span className="max-sm:hidden">{label}</span>
        <span className="sm:hidden">{shortLabel}</span>
      </td>
      <td
        colSpan={5}
        data-lunch-note={testId}
        className={cn(
          TD,
          "text-left whitespace-normal",
          amber ? "text-[#fbbf24]" : "text-white/45",
        )}
      >
        {text}
      </td>
    </tr>
  );
}

export function LunchPanel({
  reportId,
  lunch,
  receipts,
  canUpload,
  onReceiptAdded,
  onUnauthorized,
}: {
  reportId: number;
  /** undefined = 详情还在读；null = 后端没找到这台车的 Lunch 行。 */
  lunch: LunchDetail | null | undefined;
  /** null = 还在读。partner 拿到空列表、也不出 Receipts 这一块（canUpload = false）。 */
  receipts: LunchReceipt[] | null;
  /** 能传 receipt（能看报告的员工；partner 不能，后端也 403）。 */
  canUpload: boolean;
  onReceiptAdded: (r: LunchReceipt) => void;
  onUnauthorized: () => void;
}) {
  if (lunch === undefined)
    return <p className="m-0 mb-2">Loading lunch counts…</p>;
  const rows: [string, string][] = [];
  if (lunch) {
    rows.push(["Tour date", formatYmd(lunch.run_date)]);
    rows.push(["Bus", busTitle(lunch)]);
    if (lunch.guide_name) rows.push(["Guide", lunch.guide_name]);
    if (lunch.driver_name) rows.push(["Driver", lunch.driver_name]);
    if (lunch.restaurant) rows.push(["Lunch at", lunch.restaurant]);
    rows.push(["Dispatch", dispatchLine(lunch)]);
  }
  const against = lunch?.dispatch?.totals ?? null;
  return (
    <div data-lunch-panel className="mb-2 flex flex-col gap-1">
      {lunch ? (
        <>
          <dl className="mb-1.5 grid grid-cols-[max-content_1fr] gap-x-2.5 gap-y-0.5">
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-white/40">{k}</dt>
                <dd className="m-0 text-[#f8fafc]">{v}</dd>
              </div>
            ))}
          </dl>
          {/* 小表可以左右滑（手机上列头缩成 T / V / B，一般放得下）；整页不晃。 */}
          <div className="max-w-full overflow-x-auto">
            <table
              data-lunch-table
              className="w-max min-w-[min(100%,460px)] border-collapse text-[13px] text-[#f8fafc] max-sm:w-full max-sm:min-w-0 max-sm:text-[12px]"
            >
              <thead>
                <tr>
                  <th className={cn(TD, "text-[11.5px] text-white/60")} />
                  {COLS.map((c) => (
                    <th
                      key={c.key}
                      className={cn(TD, "text-[11.5px] text-white/60")}
                    >
                      <span className="max-sm:hidden">{c.long}</span>
                      <span className="sm:hidden">{c.short}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lunch.dispatch ? (
                  <TotalsRow
                    testId="dispatch"
                    label="Dispatch (submitted)"
                    shortLabel="Dispatch"
                    sub={stampLine(lunch.dispatch.by, lunch.dispatch.at)}
                    totals={lunch.dispatch.totals}
                    against={null}
                  />
                ) : (
                  <NoteRow
                    testId="dispatch"
                    label="Dispatch (submitted)"
                    shortLabel="Dispatch"
                    text="Dispatch has not submitted lunch."
                    amber
                  />
                )}
                {lunch.guide ? (
                  <TotalsRow
                    testId="guide"
                    label="Guide (confirmed)"
                    shortLabel="Guide"
                    sub={stampLine(lunch.guide.by, lunch.guide.at)}
                    totals={lunch.guide.totals}
                    against={against}
                  />
                ) : (
                  <NoteRow
                    testId="guide"
                    label="Guide (confirmed)"
                    shortLabel="Guide"
                    text={
                      lunch.guide_not_confirmed
                        ? "The guide did not confirm."
                        : "The guide has not confirmed yet."
                    }
                    amber
                  />
                )}
                {lunch.current ? (
                  <TotalsRow
                    testId="current"
                    label="Bus Manifest now"
                    shortLabel="Now"
                    totals={lunch.current.totals}
                    against={against}
                  />
                ) : (
                  <NoteRow
                    testId="current"
                    label="Bus Manifest now"
                    shortLabel="Now"
                    text="—"
                  />
                )}
              </tbody>
            </table>
          </div>
          <p className="m-0 mt-1 text-[11.5px]">
            Red = different from what Dispatch submitted. Total = Turkey +
            Veggie + Roast Beef.
          </p>
        </>
      ) : (
        <p className="m-0">Lunch counts are not available for this report.</p>
      )}
      {canUpload ? (
        <Receipts
          reportId={reportId}
          receipts={receipts}
          onAdded={onReceiptAdded}
          onUnauthorized={onUnauthorized}
        />
      ) : null}
    </div>
  );
}

const BAD_FILE = "Only JPG, PNG or WebP photos up to 10 MB can be uploaded.";

function Receipts({
  reportId,
  receipts,
  onAdded,
  onUnauthorized,
}: {
  reportId: number;
  receipts: LunchReceipt[] | null;
  onAdded: (r: LunchReceipt) => void;
  onUnauthorized: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "uploading" }
    | { kind: "done"; n: number }
    | { kind: "error"; lines: string[] }
  >({ kind: "idle" });
  const uploading = state.kind === "uploading";
  useLeaveGuard(
    files.length > 0 && !uploading,
    "The photos you chose are not uploaded yet. Leave without uploading them?",
  );

  function choose(list: FileList | null) {
    const picked = Array.from(list ?? []);
    const ok = picked.filter(receiptFileOk);
    setRejected(
      picked
        .filter((f) => !receiptFileOk(f))
        .map((f) => `${f.name}: ${BAD_FILE}`),
    );
    setFiles((cur) => [...cur, ...ok]);
    if (state.kind !== "uploading") setState({ kind: "idle" });
    if (inputRef.current) inputRef.current.value = "";
  }

  async function upload() {
    if (uploading || !files.length) return;
    setState({ kind: "uploading" });
    setRejected([]);
    const failed: File[] = [];
    const lines: string[] = [];
    let n = 0;
    for (const f of files) {
      try {
        onAdded(await uploadLunchReceipt(reportId, f));
        n += 1;
      } catch (e) {
        if (isStatus(e, 401)) {
          onUnauthorized();
          return;
        }
        failed.push(f);
        lines.push(`${f.name}: ${describeError(e)}`);
      }
    }
    setFiles(failed);
    setState(lines.length ? { kind: "error", lines } : { kind: "done", n });
  }

  return (
    <div data-lunch-receipts className="mt-2">
      <div className="mb-1 text-[11px] font-bold tracking-[.06em] text-white/45 uppercase">
        Receipts
      </div>
      {receipts === null ? (
        <p className="m-0">Loading receipts…</p>
      ) : receipts.length ? (
        <ul className="m-0 flex list-none flex-wrap items-start gap-2.5 p-0">
          {receipts.map((r) => (
            <li
              key={r.id}
              data-receipt-id={r.id}
              className="w-[150px] text-[11px] text-white/55"
            >
              <a
                href={lunchReceiptUrl(reportId, r.id)}
                target="_blank"
                rel="noopener noreferrer"
                title={`Open ${r.file_name || "receipt"}`}
                className="block h-[120px] overflow-hidden rounded-lg border border-white/20 bg-white/5"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- 后端给的原图（带 cookie 的同源接口），不走 next/image */}
                <img
                  src={lunchReceiptUrl(reportId, r.id)}
                  alt={r.file_name || "Receipt"}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              </a>
              <div className="mt-1 break-words">
                {r.by_guide ? (
                  <span data-from-guide className="text-[#f8fafc]">
                    From guide ·{" "}
                  </span>
                ) : null}
                {[r.uploaded_by, formatWhen(r.uploaded_at)]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0">No receipts yet.</p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          aria-label={`Choose receipt photos for report ${reportId}`}
          className="hidden"
          onChange={(e) => choose(e.target.files)}
        />
        <button
          type="button"
          data-receipt-choose
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="rounded-lg border border-white/35 px-2.5 py-1 text-[12.5px] text-[#f8fafc] hover:bg-white/[.08] disabled:opacity-60"
        >
          Choose photos
        </button>
        {files.length ? (
          <span data-receipt-chosen className="break-all">
            {files.map((f) => f.name).join(", ")}
          </span>
        ) : null}
        <button
          type="button"
          data-receipt-upload
          disabled={uploading || !files.length}
          onClick={() => void upload()}
          className="rounded-[9px] border border-[#3b82f6] bg-[#3b82f6] px-3.5 py-[5px] text-[12.5px] font-bold text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {uploading ? "Uploading…" : "Upload"}
        </button>
        {state.kind === "done" ? (
          <span data-receipt-uploaded className="text-xs text-[#4ade80]">
            Uploaded
          </span>
        ) : null}
      </div>
      <p className="m-0 mt-1 text-[11.5px]">
        JPG, PNG or WebP, up to 10 MB each. Photos can be added, not deleted.
      </p>
      {[...rejected, ...(state.kind === "error" ? state.lines : [])].map(
        (line, i) => (
          <p
            key={`${i}-${line}`}
            role="alert"
            data-receipt-error
            className="m-0 mt-0.5 text-[11.5px] break-words text-[#f87171]"
          >
            {line}
          </p>
        ),
      )}
    </div>
  );
}
