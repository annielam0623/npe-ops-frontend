"use client";

import { DEEP_PILL } from "@/components/ui/buttons";
import { useEffect, useRef, useState } from "react";

import { lunchWhen } from "@/components/dispatch-manifest/lunch-submit";
import { FileDropZone } from "@/components/ui/file-drop";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  detailHasOrdered,
  lunchOrdered,
  orderedDelta,
  type LunchOrdered,
} from "@/lib/lunch-order-snapshot";
import {
  lunchReceiptUrl,
  receiptFileOk,
  rereadLunchReceipt,
  saveLunchReceiptTotals,
  uploadLunchReceipt,
} from "@/lib/daily-report-api";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type {
  LunchCounts3,
  LunchDetail,
  LunchReceipt,
  LunchReceiptTotal,
  LunchTotals,
  OperationReport,
  OperationReportPatch,
} from "@/types";

import { formatWhen, formatWhenFull, formatYmd } from "./config";
import { GuideConfirmHistory, guideExtras } from "./lunch-office";
import {
  CountBlocks,
  ReceiptCheckTable,
  ReferenceNote,
  ReferenceRow,
  StaffMeals,
} from "./lunch-staff";
import {
  addDaysYmd,
  guideBlockOf,
  LUNCH_START_DATE,
  staffBlockOf,
} from "@/lib/dor-lunch-api";
import { laToday } from "@/lib/la-date";

/**
 * DOR Lunch 详情（Annie 2026-12-16「Lunch 动手」，preview v11 F6w5dCa6nZ7LwWe8B51Mhg）：
 * 资料几行 + 小表（Dispatch submitted / Guide confirmed / Bus Manifest now [/ Receipt] × Pax / Total / Turkey / Veggie / Roast Beef）
 * + Receipts 照片。只比合计（Annie「总数多少，分项是多少就可以…只要数量对就行了」「我需要这几列： pax， total， turkey， veg， beef」）。
 * 跟 Dispatch 不同的格标红；Total = T + V + B（前端算）；Total ≠ Pax 橙色小字「1 short / 1 extra」（同导游页）。
 *
 * 第二步（后端包 dor-lunch-receipt，v208；Annie 12-16「receipt也要对账」「只对份数，系统从照片读」
 * 「不是发notice，是当场标注出不同，然后让staff处理」「如果导游最后报的跟餐馆的收据数字不同，需要sraff写处理结果」）：
 * 详情里有 lunch.receipt 这个键才出——小表第 4 行 Receipt（只读合计，不比 Pax）、每张照片下读到的份数 + 三格 + Save、
 * Read again、Guide ≠ Receipt 黄框 + Outcome。后端没上第二步时这些都不出，页面同第一步。
 *
 * 订餐快照（Annie 2026-12-21「Lunch 订餐快照动手」，preview 1BqVd5viUzZbr7z4jtEeTP「DOR Lunch」Proposed；Q2 / Q6 A）：
 * 详情 lunch 带 ordered 这个键（后端 G462，读法见 lib/lunch-order-snapshot.ts）⇒ 小表换成
 * Guide (confirmed) / Receipt 在上（红色只标 Receipt ≠ 导游；导游没确认时照旧跟 Bus Manifest now 比），
 * 灰色「For reference」区 Ordered（订餐时报给餐馆的数，导游跟它不同用橙字「Guide +1」写在 Total 下，不标红）/ Bus Manifest now；
 * 资料行 Dispatch 换成 Ordered（谁 · 几点 · 哪条任务）；表下小字写整团 Ordered。没这个键（旧后端）⇒ 同上面的老样子。
 * 快照上线前 Dispatch 交过、ordered 为 null 的老记录：资料行和参考区都多一行 Dispatch (submitted)，老数据不丢。
 */

type Col = "pax" | "total" | "turkey" | "veggie" | "beef";
const COLS: { key: Col; long: string; short: string }[] = [
  { key: "pax", long: "Pax", short: "Pax" },
  { key: "total", long: "Total", short: "Total" },
  { key: "turkey", long: "Turkey", short: "T" },
  { key: "veggie", long: "Veggie", short: "V" },
  { key: "beef", long: "Roast Beef", short: "B" },
];
const KINDS: { key: keyof LunchCounts3; long: string; short: string }[] = [
  { key: "turkey", long: "Turkey", short: "T" },
  { key: "veggie", long: "Veggie", short: "V" },
  { key: "beef", long: "Roast Beef", short: "B" },
];

/** 小表一行：Receipt 行没有人数（pax null ⇒ 写 —，不比、不标 short / extra）。 */
type RowTotals = LunchCounts3 & { pax: number | null };

export function lunchTotal(t: LunchCounts3): number {
  return t.turkey + t.veggie + t.beef;
}

function cell(t: RowTotals, key: Col): number | null {
  return key === "total" ? lunchTotal(t) : t[key];
}

/** Total ≠ Pax：「1 short」/「2 extra」；一样 ⇒ ""。 */
export function shortExtra(t: LunchTotals): string {
  const d = lunchTotal(t) - t.pax;
  if (!d) return "";
  return d < 0 ? `${-d} short` : `${d} extra`;
}

function allZero(t: LunchCounts3): boolean {
  return !t.turkey && !t.veggie && !t.beef;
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

/**
 * Receipt 行名字下的小字：From 2 receipts · edited by 谁 at 时间 / read from receipts。
 * 后端 receipt_summary（lunch_reports.py）的 count 把 0 / 0 / 0 的那张也算进去、by / at 是「最后一次变化」（可能是上传的人），
 * 所以 staff 拿得到各张小票时：张数只数有份数且不全 0 的（同卡片上的「Not counted (all 0)」），
 * 「edited by」取最后一张 staff 改过的那张的 edited_by / edited_at；拿不到（partner 空列表）时照后端的 count / by / at。
 */
function receiptSub(
  r: LunchReceiptTotal,
  receipts: LunchReceipt[] | null,
): string {
  const list = receipts && receipts.length ? receipts : null;
  const n = list
    ? list.filter((x) => x.totals && !allZero(x.totals)).length
    : r.count;
  const from = `From ${n} receipt${n === 1 ? "" : "s"}`;
  if (r.source === "edited") {
    const last = list
      ?.filter((x) => x.edited)
      .sort((a, b) =>
        String(a.edited_at ?? "").localeCompare(String(b.edited_at ?? "")),
      )
      .at(-1);
    const by = last ? last.edited_by : r.by;
    const when = formatWhen(last ? (last.edited_at ?? null) : r.at);
    if (by) return `${from} · edited by ${by}${when ? ` at ${when}` : ""}`;
  }
  return `${from} · read from receipts`;
}

/**
 * 小票合计跟谁比（后端 compare.receipt_against）：导游确认了 = guide，导游没确认 = current（现在的 Bus Manifest）。
 * 后端没给时照同样的规则自己定。
 */
function receiptAgainst(
  l: LunchDetail,
): { who: "office" | "guide" | "current"; totals: LunchCounts3 } | null {
  const who = l.compare.receipt_against ?? (l.guide ? "guide" : "current");
  const totals =
    who === "office"
      ? l.crew_confirm?.office?.guests
      : who === "guide"
        ? l.guide?.totals
        : l.current?.totals;
  return totals ? { who, totals } : null;
}

/** 小票合计 ≠ 上面那份：后端给 guide_receipt_differ 就照它，没给前端自己比三种份数。 */
function guideReceiptDiffer(l: LunchDetail): boolean {
  if (typeof l.guide_receipt_differ === "boolean")
    return l.guide_receipt_differ;
  const a = receiptAgainst(l);
  if (!a || !l.receipt) return false;
  const r = l.receipt.totals;
  return KINDS.some((k) => a.totals[k.key] !== r[k.key]);
}

const TD =
  "border border-white/[.14] px-3 py-1 text-center whitespace-nowrap max-sm:px-1.5";
const TD_NAME = cn(TD, "text-left font-bold");
const BAD = "bg-[#f87171]/25 font-extrabold text-[#fecaca]";
const SAVE =
  "rounded-[9px] border border-[#3b82f6] bg-[#3b82f6] px-3.5 py-[5px] text-[12.5px] font-bold text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-45";
const LAB = "text-[11px] font-bold tracking-[.06em] text-white/45 uppercase";

function Spinner() {
  return (
    <span
      aria-hidden
      className="mr-1.5 inline-block h-2.5 w-2.5 animate-spin rounded-full border-2 border-white/25 border-t-white align-[-1px]"
    />
  );
}

function TotalsRow({
  label,
  shortLabel,
  sub,
  totals,
  against,
  testId,
  reference = false,
  notes,
}: {
  label: string;
  shortLabel: string;
  sub?: string;
  totals: RowTotals;
  /** 跟谁比（Dispatch 那份）；没有 ⇒ 不标红。 */
  against: LunchTotals | null;
  testId: string;
  /** 订餐快照的「For reference」区：灰字。 */
  reference?: boolean;
  /** 格子下面的橙色小字（Ordered 行的「Guide +1」）。 */
  notes?: Partial<Record<Col, string>>;
}) {
  const se = totals.pax === null ? "" : shortExtra(totals as LunchTotals);
  return (
    <tr
      data-lunch-row={testId}
      data-lunch-ref={reference ? "" : undefined}
      className={
        reference ? "text-white/55 [&>td:first-child]:text-white/70" : undefined
      }
    >
      <td className={TD_NAME}>
        <span className="max-sm:hidden">{label}</span>
        <span className="sm:hidden">{shortLabel}</span>
        {sub ? (
          <span className="block max-w-[260px] text-[10.5px] font-normal whitespace-normal text-white/50 max-sm:hidden">
            {sub}
          </span>
        ) : null}
      </td>
      {COLS.map((c) => {
        const v = cell(totals, c.key);
        if (v === null)
          return (
            <td
              key={c.key}
              data-col={c.key}
              className={cn(TD, "text-white/45")}
            >
              —
            </td>
          );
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
            {notes?.[c.key] ? (
              <span
                data-ordered-delta
                className="block text-[10.5px] font-bold text-[#fb923c]"
              >
                {notes[c.key]}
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
  reference = false,
}: {
  label: string;
  shortLabel: string;
  text: string;
  testId: string;
  amber?: boolean;
  reference?: boolean;
}) {
  return (
    <tr
      data-lunch-row={testId}
      data-lunch-ref={reference ? "" : undefined}
      className={reference ? "[&>td:first-child]:text-white/70" : undefined}
    >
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

/**
 * 资料行「Ordered」：By 谁 on Dec 19, 1:05 PM (South Lunch task)；没订过 ⇒ Not ordered yet。
 * partner 拿到的 by / task_name 是空串（G462）⇒ 只写时间「Dec 19, 1:05 PM」，不出「By  on … ( task)」。
 */
function orderedLine(o: LunchOrdered | null): string {
  if (!o) return "Not ordered yet";
  const tail = o.task_name ? ` (${o.task_name} task)` : "";
  if (o.by) {
    const when = lunchWhen(o.at);
    return `By ${o.by}${when ? ` ${when}` : ""}${tail}`;
  }
  return `${formatWhenFull(o.at)}${tail}` || "Ordered";
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

/**
 * Ordered 行的橙字（导游确认 − Ordered）：总数不同 ⇒ Total 下「Guide +1」；总数一样但口味换了 ⇒ 写在换了的那几格；
 * 只差人数 ⇒ 写在 Pax 下。全一样 ⇒ 不写。
 */
function orderedNotes(d: LunchTotals | null): Partial<Record<Col, string>> {
  if (!d) return {};
  const total = d.turkey + d.veggie + d.beef;
  if (total) return { total: `Guide ${signed(total)}` };
  const out: Partial<Record<Col, string>> = {};
  for (const k of KINDS) if (d[k.key]) out[k.key] = `Guide ${signed(d[k.key])}`;
  if (!Object.keys(out).length && d.pax) out.pax = `Guide ${signed(d.pax)}`;
  return out;
}

/** 表下小字：整团的 Ordered（Q2：订餐按整团报给餐馆）。 */
function tourTotalsLine(t: LunchTotals): string {
  return `Ordered for the whole tour: Pax ${t.pax} · Turkey ${t.turkey} · Veggie ${t.veggie} · Roast Beef ${t.beef}`;
}

export function LunchPanel({
  report,
  lunch,
  receipts,
  canUpload,
  canEdit,
  onPatch,
  onReceiptAdded,
  onReceiptChanged,
  onUnauthorized,
  canConfirm = false,
  noShowChanged = false,
  onConfirmed,
}: {
  report: OperationReport;
  /** undefined = 详情还在读；null = 后端没找到这台车的 Lunch 行。 */
  lunch: LunchDetail | null | undefined;
  /** null = 还在读。partner 拿到空列表、也不出 Receipts 这一块（canUpload = false）。 */
  receipts: LunchReceipt[] | null;
  /** 能传 receipt、改份数、Read again（能看报告的员工；partner 不能，后端也 403）。 */
  canUpload: boolean;
  /** 能改 Status 的人才能写 Outcome（同一个 PATCH，后端要同样的权限）。 */
  canEdit: boolean;
  onPatch: (id: number, patch: OperationReportPatch) => Promise<string | null>;
  onReceiptAdded: (r: LunchReceipt) => void;
  /** 一张小票改了份数 / 重读过：换掉这一张，并重读详情（Receipt 行合计后端算）。 */
  onReceiptChanged: (r: LunchReceipt) => void;
  onUnauthorized: () => void;
  /** G477 v1.3：能按 Confirm、改 Staff meals（DOR 编辑权限 report.edit，后端也判）。 */
  canConfirm?: boolean;
  /** G477：确认后 No show 变了（lunch-range 带来的；详情有 lunch.no_show_changed 时以详情为准）。 */
  noShowChanged?: boolean;
  /** staff Confirm 存好了：重读详情 / 列表。 */
  onConfirmed?: () => void;
}) {
  // 整块只挂一个离开提醒（use-leave-guard 同一时刻只认一个哨兵：两个各自挂，一个撤掉时会把另一个触发成「要离开」）。
  const [outcomeDirty, setOutcomeDirty] = useState(false);
  const [receiptsPending, setReceiptsPending] = useState<
    "" | "files" | "counts"
  >("");
  useLeaveGuard(
    outcomeDirty || !!receiptsPending,
    outcomeDirty
      ? "The outcome you wrote is not saved yet. Leave without saving it?"
      : receiptsPending === "counts"
        ? "The receipt counts you changed are not saved yet. Leave without saving them?"
        : "The photos you chose are not uploaded yet. Leave without uploading them?",
  );
  if (lunch === undefined)
    return <p className="m-0 mb-2">Loading lunch counts…</p>;
  const reportId = report.id;
  const rows: [string, string][] = [];
  if (lunch) {
    rows.push(["Tour date", formatYmd(lunch.run_date)]);
    rows.push(["Bus", busTitle(lunch)]);
    if (lunch.guide_name) rows.push(["Guide", lunch.guide_name]);
    if (lunch.driver_name) rows.push(["Driver", lunch.driver_name]);
    if (lunch.restaurant) rows.push(["Lunch at", lunch.restaurant]);
    if (!detailHasOrdered(lunch)) rows.push(["Dispatch", dispatchLine(lunch)]);
    else {
      const o = lunchOrdered(lunch);
      rows.push(["Ordered", orderedLine(o)]);
      // 快照上线前 Dispatch 交过的老记录：Dispatch 那行照留着。
      if (!o && lunch.dispatch) rows.push(["Dispatch", dispatchLine(lunch)]);
    }
  }
  const against = lunch?.dispatch?.totals ?? null;
  /** 没有份数的小票张数（读不出、也没人填）：后端 lunch.receipt.unread；合计为 null 时自己数（partner 拿到空列表 = 0）。 */
  const unread =
    lunch?.receipt?.unread ??
    (receipts ?? []).filter((r) => "totals" in r && !r.totals).length;
  const unreadText = unread
    ? `${unread} receipt${unread === 1 ? " has" : "s have"} no counts yet.${canUpload ? " Type them in or click Read again." : ""}`
    : "";
  /** 后端上了第二步（详情里有 receipt 这个键，哪怕是 null）。 */
  const step2 = !!lunch && "receipt" in lunch;
  /** 后端上了订餐快照（详情里有 ordered 这个键）。 */
  const snapshot = !!lunch && detailHasOrdered(lunch);
  const ordered = lunch && snapshot ? lunchOrdered(lunch) : null;
  /** 订餐快照：Receipt 跟谁比（导游确认了 = 导游，没确认 = Bus Manifest now）。 */
  const receiptBase =
    lunch && snapshot
      ? (lunch.compare.receipt_against ??
          (lunch.guide ? "guide" : "current")) === "guide"
        ? (lunch.guide?.totals ?? null)
        : (lunch.current?.totals ?? null)
      : null;
  if (lunch && "staff_default" in lunch) {
    return (
      <LunchPanelV13
        report={report}
        lunch={lunch}
        receipts={receipts}
        canUpload={canUpload}
        canEdit={canEdit}
        canConfirm={canConfirm}
        noShowChanged={lunch.no_show_changed ?? noShowChanged}
        unread={unread}
        unreadText={unreadText}
        onPatch={onPatch}
        onOutcomeDirty={setOutcomeDirty}
        onReceiptsPending={setReceiptsPending}
        onReceiptAdded={onReceiptAdded}
        onReceiptChanged={onReceiptChanged}
        onConfirmed={onConfirmed}
        onUnauthorized={onUnauthorized}
      />
    );
  }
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
              {snapshot ? (
                <SnapshotRows
                  lunch={lunch}
                  ordered={ordered}
                  step2={step2}
                  receiptBase={receiptBase}
                  receiptSubText={
                    lunch.receipt ? receiptSub(lunch.receipt, receipts) : ""
                  }
                  unread={unread}
                />
              ) : (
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
                  {step2 ? (
                    lunch.receipt ? (
                      <TotalsRow
                        testId="receipt"
                        label="Receipt"
                        shortLabel="Receipt"
                        sub={receiptSub(lunch.receipt, receipts)}
                        totals={{ ...lunch.receipt.totals, pax: null }}
                        against={against}
                      />
                    ) : (
                      <NoteRow
                        testId="receipt"
                        label="Receipt"
                        shortLabel="Receipt"
                        text={unread ? "No counts yet." : "No receipt yet."}
                      />
                    )
                  ) : null}
                </tbody>
              )}
            </table>
          </div>
          {snapshot && ordered?.tour_totals ? (
            <p
              data-ordered-tour
              className="m-0 mt-1 text-[11.5px] text-white/60"
            >
              {tourTotalsLine(ordered.tour_totals)}
            </p>
          ) : null}
          <p className="m-0 mt-1 text-[11.5px]">
            {snapshot
              ? `${
                  lunch.guide || !lunch.current
                    ? "Red = the receipt is different from what the guide confirmed."
                    : "Red = the receipt is different from Bus Manifest now (the guide did not confirm)."
                } Ordered = the counts given to the restaurant when the order was placed. Total = Turkey + Veggie + Roast Beef.`
              : "Red = different from what Dispatch submitted. Total = Turkey + Veggie + Roast Beef."}
            {step2
              ? " Receipt = all receipts below added up. A receipt has no passenger count."
              : ""}
          </p>
          {step2 && unreadText ? (
            <p
              data-receipt-unread
              className="m-0 text-[11.5px] font-semibold text-[#fbbf24]"
            >
              {unreadText}
            </p>
          ) : null}
          {step2 ? (
            <LunchOutcome
              report={report}
              lunch={lunch}
              canEdit={canEdit}
              canSee={canUpload}
              onPatch={onPatch}
              onDirty={setOutcomeDirty}
            />
          ) : null}
        </>
      ) : (
        <p className="m-0">Lunch counts are not available for this report.</p>
      )}
      {canUpload ? (
        <Receipts
          reportId={reportId}
          receipts={receipts}
          step2={step2}
          onAdded={onReceiptAdded}
          onChanged={onReceiptChanged}
          onPending={setReceiptsPending}
          onUnauthorized={onUnauthorized}
        />
      ) : null}
    </div>
  );
}

/** 这台车这一天能不能按 Confirm（后端 clean_bus(ahead_days=1)：DOR Lunch 上线那天到明天，G477 v1.4 Q1）。 */
function inConfirmWindow(runDate: string): boolean {
  return runDate >= LUNCH_START_DATE && runDate <= addDaysYmd(laToday(), 1);
}

/**
 * G477 v1.3 详情（preview LBDQUQ7QB9o3qMs8S3qMBM 第 3 节）：资料几行 · Guest meals (charged) 小表 · Staff meals (no charge)
 * + Confirm · Outcome 黄框 · Receipts。详情带 staff_default 这个键（后端 v1.3）才走这里，没有照下面的老样子。
 */
function LunchPanelV13({
  report,
  lunch,
  receipts,
  canUpload,
  canEdit,
  canConfirm,
  noShowChanged,
  unread,
  unreadText,
  onPatch,
  onOutcomeDirty,
  onReceiptsPending,
  onReceiptAdded,
  onReceiptChanged,
  onConfirmed,
  onUnauthorized,
}: {
  report: OperationReport;
  lunch: LunchDetail;
  receipts: LunchReceipt[] | null;
  canUpload: boolean;
  canEdit: boolean;
  canConfirm: boolean;
  noShowChanged: boolean;
  unread: number;
  unreadText: string;
  onPatch: (id: number, patch: OperationReportPatch) => Promise<string | null>;
  onOutcomeDirty: (dirty: boolean) => void;
  onReceiptsPending: (what: "" | "files" | "counts") => void;
  onReceiptAdded: (r: LunchReceipt) => void;
  onReceiptChanged: (r: LunchReceipt) => void;
  onConfirmed?: () => void;
  onUnauthorized: () => void;
}) {
  const snapshot = detailHasOrdered(lunch);
  const ordered = snapshot ? lunchOrdered(lunch) : null;
  const rows: [string, string][] = [
    ["Tour date", formatYmd(lunch.run_date)],
    ["Bus", busTitle(lunch)],
  ];
  if (lunch.driver_is_guide && (lunch.guide_name || lunch.driver_name))
    rows.push([
      "Guide",
      `${lunch.guide_name || lunch.driver_name} (driver/guide)`,
    ]);
  else {
    if (lunch.guide_name) rows.push(["Guide", lunch.guide_name]);
    if (lunch.driver_name) rows.push(["Driver", lunch.driver_name]);
  }
  if (lunch.restaurant) rows.push(["Lunch at", lunch.restaurant]);
  if (snapshot) rows.push(["Ordered", orderedLine(ordered)]);
  const gvr = lunch.guide_vs_receipt ?? null;
  const busManifest = lunch.bus_manifest ?? lunch.current?.totals ?? null;
  const officeUsed = !!lunch.crew_confirm?.office;
  const confirmAllowed =
    canConfirm && !officeUsed && inConfirmWindow(lunch.run_date);
  /** 小票只到今天（明天的车能先做 staff count，小票团那天才收；后端照旧 400）。 */
  const future = lunch.run_date > laToday();
  const staffBlock = staffBlockOf(lunch);
  const guideBlock = guideBlockOf(lunch);
  const reference = snapshot ? (
    <>
      {ordered?.totals ? (
        <ReferenceRow
          id="ordered"
          label="Ordered"
          sub={[
            ordered.task_name ? `${ordered.task_name} task` : "",
            formatWhen(ordered.at),
            "guests only",
          ]
            .filter(Boolean)
            .join(" · ")}
          nums={ordered.totals}
        />
      ) : (
        <ReferenceNote
          id="ordered"
          label="Ordered"
          text={
            ordered
              ? "Not on a bus when lunch was ordered. See the whole-tour count below."
              : "Not ordered yet."
          }
        />
      )}
      {/* v1.4：dispatch 就是 staff 那一块（上面 Staff count 已经有），不再当参考行重复出。 */}
      {!ordered && lunch.dispatch && !("staff_block" in lunch) ? (
        <ReferenceRow
          id="dispatch"
          label="Dispatch (submitted)"
          sub={stampLine(lunch.dispatch.by, lunch.dispatch.at)}
          nums={lunch.dispatch.totals}
        />
      ) : null}
    </>
  ) : undefined;
  return (
    <div data-lunch-panel="v13" className="mb-2 flex flex-col gap-1">
      <dl className="mb-1.5 grid grid-cols-[max-content_1fr] gap-x-2.5 gap-y-0.5">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-white/40">{k}</dt>
            <dd className="m-0 [overflow-wrap:anywhere] text-[#f8fafc]">{v}</dd>
          </div>
        ))}
      </dl>
      <CountBlocks
        busManifest={busManifest}
        staffBlock={staffBlock}
        guideBlock={guideBlock}
        guideDidNotConfirm={!!lunch.guide_not_confirmed}
        noShowChanged={noShowChanged}
        canConfirm={confirmAllowed}
        officeUsed={officeUsed}
        {...guideExtras({
          bus: {
            date: lunch.run_date,
            manifest_id: lunch.manifest_id,
            bus_key: lunch.bus_key,
          },
          crew: lunch.crew_confirm ?? null,
          edit: lunch.office_edit ?? null,
          busManifest,
          onSaved: () => onConfirmed?.(),
          onUnauthorized,
        })}
        staffMeals={
          <StaffMeals
            bus={{
              date: lunch.run_date,
              manifest_id: lunch.manifest_id,
              bus_key: lunch.bus_key,
            }}
            staffDefault={lunch.staff_default ?? []}
            staffFinal={lunch.staff_final ?? null}
            confirmed={!!staffBlock}
            canConfirm={confirmAllowed}
            crewChanged={!!lunch.crew_changed}
            onConfirmed={() => onConfirmed?.()}
            onUnauthorized={onUnauthorized}
          />
        }
      />
      {lunch.confirm_history ? (
        <GuideConfirmHistory
          history={lunch.confirm_history}
          tourDate={lunch.run_date}
        />
      ) : null}
      <div className={cn(LAB, "mt-2")}>Receipt check (charged)</div>
      <ReceiptCheckTable
        crew={lunch.crew_confirm ?? null}
        busManifest={busManifest}
        guide={guideBlock}
        staffTotals={lunch.staff_totals ?? null}
        expected={lunch.compare.expected ?? null}
        unpicked={lunch.compare.unpicked ?? null}
        receipt={lunch.receipt ?? null}
        receiptSub={lunch.receipt ? receiptSub(lunch.receipt, receipts) : ""}
        mismatch={gvr?.mismatch ?? null}
        totalDelta={gvr?.total_delta ?? null}
        unread={unread}
        reference={reference}
      />
      {snapshot && ordered?.tour_totals ? (
        <p data-ordered-tour className="m-0 mt-1 text-[11.5px] text-white/60">
          {tourTotalsLine(ordered.tour_totals)} (guests only)
        </p>
      ) : null}
      {snapshot && ordered?.staff != null ? (
        <p data-ordered-staff className="m-0 mt-1 text-[11.5px] text-[#5eead4]">
          Staff meals ordered: {ordered.staff} · no flavor
        </p>
      ) : null}
      <p className="m-0 mt-1 text-[11.5px]">
        Red = the receipt is different from what should be on it: the
        guide&rsquo;s guest lunches (or Bus Manifest now if the guide has not
        confirmed) plus the staff meals from the staff count. The staff count
        and the guide count can differ; that is not red. Total = Turkey +
        Veggie + Roast Beef. Receipt = all receipts below added up.
      </p>
      {unreadText ? (
        <p
          data-receipt-unread
          className="m-0 text-[11.5px] font-semibold text-[#fbbf24]"
        >
          {unreadText}
        </p>
      ) : null}
      <LunchOutcome
        report={report}
        lunch={lunch}
        canEdit={canEdit}
        canSee={canUpload}
        onPatch={onPatch}
        onDirty={onOutcomeDirty}
      />
      {canUpload && future ? (
        <p data-receipts-later className="m-0 mt-1 text-[12px] text-white/60">
          Receipts can be added on the tour day.
        </p>
      ) : null}
      {canUpload && !future ? (
        <Receipts
          reportId={report.id}
          receipts={receipts}
          step2
          onAdded={onReceiptAdded}
          onChanged={onReceiptChanged}
          onPending={onReceiptsPending}
          onUnauthorized={onUnauthorized}
        />
      ) : null}
    </div>
  );
}

/**
 * 订餐快照的小表身（preview「DOR Lunch」Proposed）：Guide (confirmed) / Receipt 在上，红色只标 Receipt ≠ receiptBase；
 * 「For reference」灰字：Ordered（橙字写导游跟它差多少）/ Bus Manifest now。
 */
function SnapshotRows({
  lunch,
  ordered,
  step2,
  receiptBase,
  receiptSubText,
  unread,
}: {
  lunch: LunchDetail;
  ordered: LunchOrdered | null;
  step2: boolean;
  receiptBase: LunchTotals | null;
  receiptSubText: string;
  unread: number;
}) {
  return (
    <tbody>
      {lunch.guide ? (
        <TotalsRow
          testId="guide"
          label="Guide (confirmed)"
          shortLabel="Guide"
          sub={stampLine(lunch.guide.by, lunch.guide.at)}
          totals={lunch.guide.totals}
          against={null}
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
      {step2 ? (
        lunch.receipt ? (
          <TotalsRow
            testId="receipt"
            label="Receipt"
            shortLabel="Receipt"
            sub={receiptSubText}
            totals={{ ...lunch.receipt.totals, pax: null }}
            against={receiptBase}
          />
        ) : (
          <NoteRow
            testId="receipt"
            label="Receipt"
            shortLabel="Receipt"
            text={unread ? "No counts yet." : "No receipt yet."}
          />
        )
      ) : null}
      <tr data-lunch-sep>
        <td
          colSpan={6}
          className="px-0 pt-1.5 pb-0.5 text-left text-[11px] font-bold text-white/45"
        >
          For reference
        </td>
      </tr>
      {ordered?.totals ? (
        <TotalsRow
          testId="ordered"
          label="Ordered"
          shortLabel="Ordered"
          sub={[
            ordered.task_name ? `${ordered.task_name} task` : "",
            formatWhen(ordered.at),
          ]
            .filter(Boolean)
            .join(" · ")}
          totals={ordered.totals}
          against={null}
          reference
          notes={orderedNotes(orderedDelta(lunch))}
        />
      ) : (
        <NoteRow
          testId="ordered"
          label="Ordered"
          shortLabel="Ordered"
          text={
            ordered
              ? "Not on a bus when lunch was ordered. See the whole-tour count below."
              : "Not ordered yet."
          }
          reference
        />
      )}
      {/* 快照上线前 Dispatch 交过、又没有 Ordered 的老记录：Dispatch 那份也放在参考区。 */}
      {!ordered && lunch.dispatch ? (
        <TotalsRow
          testId="dispatch"
          label="Dispatch (submitted)"
          shortLabel="Dispatch"
          sub={stampLine(lunch.dispatch.by, lunch.dispatch.at)}
          totals={lunch.dispatch.totals}
          against={null}
          reference
        />
      ) : null}
      {lunch.current ? (
        <TotalsRow
          testId="current"
          label="Bus Manifest now"
          shortLabel="Now"
          totals={lunch.current.totals}
          against={null}
          reference
        />
      ) : (
        <NoteRow
          testId="current"
          label="Bus Manifest now"
          shortLabel="Now"
          text="—"
          reference
        />
      )}
    </tbody>
  );
}

const OUTCOME_MAX = 2000;

/**
 * 第二步 v10：导游确认的三种份数 ≠ 小票合计 ⇒ 黄框 + Outcome + 蓝 Save（先选后存），照 No show「Guest decision」的写法
 * （no-show-panel.tsx GuestDecision）。存 details.outcome，走现有 PATCH；没写 Outcome 选 Resolved 后端 400，
 * 红字在 Status 下面（report-item 现有的报错位置）。写过的 Outcome 两边后来一样了也照样显示。partner 不出。
 */
function LunchOutcome({
  report,
  lunch,
  canEdit,
  canSee,
  onPatch,
  onDirty,
}: {
  report: OperationReport;
  lunch: LunchDetail;
  canEdit: boolean;
  canSee: boolean;
  onPatch: (id: number, patch: OperationReportPatch) => Promise<string | null>;
  /** 有没存的 Outcome（离开提醒挂在 LunchPanel 上）。 */
  onDirty: (dirty: boolean) => void;
}) {
  const stored = lunch.outcome ?? "";
  const [draft, setDraft] = useState(stored);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">(
    "idle",
  );
  const [error, setError] = useState("");
  /** 刚存好、详情还没重读回来那一会儿：当作已存（不闪「Not saved yet」）。 */
  const [justSaved, setJustSaved] = useState<string | null>(null);
  // 存好的 Outcome 变了（自己刚存的重读回来，或别人改了）⇒ 从存好的重来。别的重读（改小票份数）不动正在写的。
  useEffect(() => {
    setDraft(lunch.outcome ?? "");
    setJustSaved(null);
  }, [lunch.outcome, lunch.outcome_at]);
  const dirty = canEdit && canSee && draft.trim() !== (justSaved ?? stored);
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  const differ = guideReceiptDiffer(lunch);
  if (!canSee || (!differ && !stored)) return null;

  const a = receiptAgainst(lunch);
  const rc = lunch.receipt?.totals;
  /** 导游没确认 ⇒ 跟现在的 Bus Manifest 比，字也跟着换。 */
  const whoLong =
    a?.who === "current" ? "Bus Manifest" : a?.who === "office" ? "office" : "guide";
  // 后端 compare.receipt_delta = receipt − 比的那份（导游没确认 ⇒ Bus Manifest 现在的数，已扣 No show，G455；
  // 跟 Dispatch 比较的基准不是同一个数，所以字写「Bus Manifest」）。有 delta 就照它倒推那份，没有才用小表上的数。
  const delta = lunch.compare.receipt_delta ?? null;
  const baseOf = (k: (typeof KINDS)[number]["key"]): number | null =>
    rc && delta ? rc[k] - delta[k] : a ? a.totals[k] : null;
  const diffs = rc
    ? KINDS.filter((k) => {
        const b = baseOf(k.key);
        return b !== null && b !== rc[k.key];
      }).map(
        (k) => `${k.long}: ${whoLong} ${baseOf(k.key)}, receipt ${rc[k.key]}`,
      )
    : [];
  const stamp = [lunch.outcome_by, formatWhen(lunch.outcome_at)].filter(
    Boolean,
  );
  // G477 v1.3（Q2 A）：后端给了 expected / mismatch ⇒ 跟「该有的数」（客人 + 员工）比，逐种 + 合计写出来。
  const gvr = lunch.guide_vs_receipt;
  const exp = gvr?.expected;
  // 有没点口味的员工 ⇒ 三种是最少要有的数（后端 mismatch = 小票少于它）。
  const atLeast = (gvr?.unpicked ?? 0) > 0 ? "at least " : "";
  const v13Diffs =
    rc && exp && gvr?.mismatch
      ? [
          ...KINDS.filter((k) => gvr.mismatch?.[k.key]).map(
            (k) => `${k.long}: should be ${atLeast}${exp[k.key]}, receipt ${rc[k.key]}`,
          ),
          ...(gvr.total_delta
            ? [`total: should be ${exp.total}, receipt ${lunchTotal(rc)}`]
            : []),
        ]
      : null;

  async function save() {
    if (state === "saving") return;
    const text = draft.trim();
    if (!text) {
      setError("Please fill in: Outcome.");
      setState("error");
      return;
    }
    setState("saving");
    setError("");
    const message = await onPatch(report.id, { details: { outcome: text } });
    if (message) {
      setError(message);
      setState("error");
    } else {
      setJustSaved(text);
      setState("saved");
    }
  }

  return (
    <div
      data-lunch-outcome
      className="mt-2.5 rounded-[10px] border border-[#fbbf24]/45 bg-[#fbbf24]/[.06] px-3 py-2.5"
    >
      {differ ? (
        <div
          data-outcome-warn
          className="text-[12.5px] font-bold text-[#fbbf24]"
        >
          {v13Diffs ? (
            <>
              The receipt is different from what should be on it
              {v13Diffs.length ? ` (${v13Diffs.join("; ")})` : ""}. Write what
              was done before closing.
            </>
          ) : (
            <>
              {a?.who === "current"
                ? "The Bus Manifest count and the receipt are different"
                : a?.who === "office"
                  ? "The office count and the receipt are different"
                : "The guide’s count and the receipt are different"}
              {diffs.length ? ` (${diffs.join("; ")})` : ""}. Write what was
              done before closing.
            </>
          )}
        </div>
      ) : null}
      <div className={cn(LAB, "mt-2 mb-1")}>Outcome</div>
      {canEdit ? (
        <>
          <textarea
            aria-label={`Outcome of report ${report.id}`}
            value={draft}
            maxLength={OUTCOME_MAX}
            rows={2}
            placeholder="What was done…"
            disabled={state === "saving"}
            onChange={(e) => {
              setDraft(e.target.value);
              if (state !== "saving") setState("idle");
            }}
            className="w-full resize-y rounded-md border border-white/25 bg-[#0f2238] px-2 py-1.5 text-[13px] text-[#f8fafc] [color-scheme:dark] placeholder:text-white/35 disabled:opacity-60"
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <button
              type="button"
              data-outcome-save
              onClick={() => void save()}
              disabled={state === "saving" || !dirty}
              className={SAVE}
            >
              {state === "saving" ? "Saving…" : "Save"}
            </button>
            {state === "error" ? (
              <span role="alert" className="text-xs text-[#f87171]">
                {error}
              </span>
            ) : dirty ? (
              <span className="text-xs text-white/60">Not saved yet</span>
            ) : (
              <>
                {state === "saved" ? (
                  <span data-outcome-saved className="text-xs text-[#4ade80]">
                    Saved
                  </span>
                ) : null}
                {stored && stamp.length ? (
                  <span data-outcome-stamp className="text-xs text-white/60">
                    {state === "saved" ? "· " : ""}Outcome · {stamp.join(" · ")}
                  </span>
                ) : null}
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <p
            data-outcome-text
            className="m-0 text-[13px] break-words whitespace-pre-wrap text-[#f8fafc]"
          >
            {stored || "No outcome yet."}
          </p>
          {stored && stamp.length ? (
            <div className="mt-0.5 text-[11.5px] text-white/50">
              {stamp.join(" · ")}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

const BAD_FILE = "Only JPG, PNG or WebP photos up to 10 MB can be uploaded.";

export function Receipts({
  reportId,
  getReportId,
  receipts,
  step2,
  onAdded,
  onChanged,
  onPending,
  onUploaded,
  onUnauthorized,
}: {
  /** null = 这台车还没有报告行（G477 今天的车）：上传前先调 getReportId 建行。 */
  reportId: number | null;
  getReportId?: () => Promise<number>;
  receipts: LunchReceipt[] | null;
  step2: boolean;
  onAdded: (r: LunchReceipt) => void;
  onChanged: (r: LunchReceipt) => void;
  /** 有没存的份数 / 选了没传的照片（离开提醒挂在 LunchPanel 上）。 */
  onPending: (what: "" | "files" | "counts") => void;
  /** 这一批传完（不管成败）。 */
  onUploaded?: () => void;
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
  /** 改了份数还没存的那几张（一个离开提醒管全部）。 */
  const [dirtyIds, setDirtyIds] = useState<number[]>([]);
  const uploading = state.kind === "uploading";
  const pendingFiles = files.length > 0 && !uploading;
  const pending = dirtyIds.length ? "counts" : pendingFiles ? "files" : "";
  useEffect(() => {
    onPending(pending);
  }, [pending, onPending]);
  useEffect(() => () => onPending(""), [onPending]);

  const markDirty = useCallbackStable((id: number, dirty: boolean) => {
    setDirtyIds((cur) =>
      dirty
        ? cur.includes(id)
          ? cur
          : [...cur, id]
        : cur.filter((x) => x !== id),
    );
  });

  function choose(list: FileList | File[] | null) {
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
    let id = reportId;
    if (id === null) {
      try {
        if (!getReportId) throw new Error("This bus has no lunch record yet.");
        id = await getReportId();
      } catch (e) {
        if (isStatus(e, 401)) {
          onUnauthorized();
          return;
        }
        setState({ kind: "error", lines: [describeError(e)] });
        return;
      }
    }
    for (const f of files) {
      try {
        onAdded(await uploadLunchReceipt(id, f));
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
    onUploaded?.();
  }

  return (
    <div data-lunch-receipts className="mt-2">
      <div className={cn(LAB, "mb-1")}>Receipts</div>
      {receipts === null ? (
        <p className="m-0">Loading receipts…</p>
      ) : receipts.length && reportId !== null ? (
        <ul className="m-0 flex list-none flex-wrap items-start gap-2.5 p-0">
          {receipts.map((r) =>
            step2 ? (
              <ReceiptCard
                key={r.id}
                reportId={reportId}
                receipt={r}
                onChanged={onChanged}
                onDirty={markDirty}
                onUnauthorized={onUnauthorized}
              />
            ) : (
              <li
                key={r.id}
                data-receipt-id={r.id}
                className="w-[150px] text-[11px] text-white/55"
              >
                <ReceiptPhoto reportId={reportId} receipt={r} height={120} />
                <UploadedLine receipt={r} />
              </li>
            ),
          )}
        </ul>
      ) : (
        <p className="m-0">No receipts yet.</p>
      )}
      <FileDropZone
        multiple
        dark
        disabled={uploading}
        onFiles={choose}
        onReject={(message) => setRejected([message])}
        className="-mx-1 mt-2 px-1 pb-0.5"
      >
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            aria-label={
              reportId === null
                ? "Choose receipt photos"
                : `Choose receipt photos for report ${reportId}`
            }
            className="hidden"
            onChange={(e) => choose(e.target.files)}
          />
          <button
            type="button"
            data-receipt-choose
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className={`rounded-lg border border-white/35 px-2.5 py-1 text-[12.5px] text-[#f8fafc] hover:bg-white/[.08] disabled:opacity-60 ${DEEP_PILL}`}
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
            className={SAVE}
          >
            {uploading ? (
              step2 ? (
                <>
                  <Spinner />
                  Reading…
                </>
              ) : (
                "Uploading…"
              )
            ) : (
              "Upload"
            )}
          </button>
          {uploading && step2 ? (
            <span data-receipt-reading className="text-xs text-white/45">
              This can take up to 30 seconds. Keep this page open.
            </span>
          ) : null}
          {state.kind === "done" ? (
            <span data-receipt-uploaded className="text-xs text-[#4ade80]">
              Uploaded
            </span>
          ) : null}
        </div>
        <p className="m-0 mt-1 text-[11.5px]">
          JPG, PNG or WebP, up to 10 MB each. Photos can be added, not deleted.
          {step2 ? " Each photo is read when it is uploaded." : ""}
          <span className="max-sm:hidden"> Or drag the photos here.</span>
        </p>
      </FileDropZone>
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

/** 每次渲染都拿到最新的 fn，但返回的函数引用不变（给子组件 effect 的依赖用）。 */
function useCallbackStable<A extends unknown[]>(
  fn: (...args: A) => void,
): (...args: A) => void {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  const [stable] = useState(
    () =>
      (...args: A) =>
        ref.current(...args),
  );
  return stable;
}

function ReceiptPhoto({
  reportId,
  receipt,
  height,
}: {
  reportId: number;
  receipt: LunchReceipt;
  height: number;
}) {
  return (
    <a
      href={lunchReceiptUrl(reportId, receipt.id)}
      target="_blank"
      rel="noopener noreferrer"
      title={`Open ${receipt.file_name || "receipt"}`}
      style={{ height }}
      className="block overflow-hidden rounded-lg border border-white/20 bg-white/5"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- 后端给的原图（带 cookie 的同源接口），不走 next/image */}
      <img
        src={lunchReceiptUrl(reportId, receipt.id)}
        alt={receipt.file_name || "Receipt"}
        loading="lazy"
        className="h-full w-full object-cover"
      />
    </a>
  );
}

function UploadedLine({ receipt: r }: { receipt: LunchReceipt }) {
  return (
    <div className="mt-1 break-words">
      {r.by_guide ? (
        <span data-from-guide className="text-[#f8fafc]">
          From guide ·{" "}
        </span>
      ) : null}
      {[r.uploaded_by, formatWhen(r.uploaded_at)].filter(Boolean).join(" · ")}
    </div>
  );
}

type Draft = Record<keyof LunchCounts3, string>;

function draftOf(r: LunchReceipt): Draft {
  const t = r.totals ?? r.read_totals ?? null;
  return {
    turkey: t ? String(t.turkey) : "",
    veggie: t ? String(t.veggie) : "",
    beef: t ? String(t.beef) : "",
  };
}

/**
 * 第二步 v9：一张小票——照片、谁传的、读到的份数（或读不出的后端原话）、三格 + 蓝 Save（改了才亮）、
 * 来源小字（Read from receipt / Edited by 谁 at 时间 / Not counted (all 0)）、Read again。
 */
function ReceiptCard({
  reportId,
  receipt: r,
  onChanged,
  onDirty,
  onUnauthorized,
}: {
  reportId: number;
  receipt: LunchReceipt;
  onChanged: (r: LunchReceipt) => void;
  onDirty: (id: number, dirty: boolean) => void;
  onUnauthorized: () => void;
}) {
  const stored = draftOf(r);
  const [draft, setDraft] = useState<Draft>(stored);
  const [state, setState] = useState<
    "idle" | "saving" | "saved" | "reading" | "error"
  >("idle");
  const [error, setError] = useState("");
  // 这一张存过 / 重读过（后端回来的份数、来源变了）⇒ 三格从存好的重来；别的张变了不动这一张。
  const storedKey = `${stored.turkey}|${stored.veggie}|${stored.beef}|${r.edited ? "e" : ""}|${r.edited_at ?? ""}`;
  useEffect(() => {
    setDraft(draftOf(r));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedKey]);
  const dirty = KINDS.some((k) => draft[k.key] !== stored[k.key]);
  useEffect(() => {
    onDirty(r.id, dirty);
  }, [dirty, r.id, onDirty]);
  useEffect(() => () => onDirty(r.id, false), [r.id, onDirty]);

  const busy = state === "saving" || state === "reading";
  const counted = r.totals ?? null;
  const read = r.read_totals ?? null;

  async function save() {
    if (busy) return;
    const empty = KINDS.filter((k) => !draft[k.key].trim()).map((k) => k.long);
    if (empty.length) {
      setError(`Please fill in: ${empty.join(", ")}.`);
      setState("error");
      return;
    }
    if (KINDS.some((k) => !/^\d{1,3}$/.test(draft[k.key].trim()))) {
      setError("Use whole numbers from 0 to 999.");
      setState("error");
      return;
    }
    setState("saving");
    setError("");
    try {
      const saved = await saveLunchReceiptTotals(reportId, r.id, {
        turkey: Number(draft.turkey),
        veggie: Number(draft.veggie),
        beef: Number(draft.beef),
      });
      setState("saved");
      onChanged(saved);
    } catch (e) {
      if (isStatus(e, 401)) {
        onUnauthorized();
        return;
      }
      setError(`Not saved: ${describeError(e)}`);
      setState("error");
    }
  }

  async function readAgain() {
    if (busy) return;
    // 三格打了数没按 Save：重读会冲掉，先问（同 use-leave-guard 的 window.confirm）；取消就不读。
    if (
      dirty &&
      !window.confirm(
        "You have unsaved counts on this receipt. Read again will replace them. Continue?",
      )
    )
      return;
    setState("reading");
    setError("");
    try {
      const again = await rereadLunchReceipt(reportId, r.id);
      setState("idle");
      // 答应了替换：三格回到后端存好的（staff 改过的那张 storedKey 不变，effect 不会重置）。
      setDraft(draftOf(again));
      onChanged(again);
    } catch (e) {
      if (isStatus(e, 401)) {
        onUnauthorized();
        return;
      }
      setError(`Not read: ${describeError(e)}`);
      setState("error");
    }
  }

  const source =
    counted && allZero(counted)
      ? "Not counted (all 0)"
      : r.edited
        ? `Edited by ${r.edited_by || "someone"}${r.edited_at ? ` at ${formatWhen(r.edited_at)}` : ""}`
        : read
          ? "Read from receipt"
          : "";

  return (
    <li
      data-receipt-id={r.id}
      className="w-[230px] rounded-[10px] border border-white/12 p-2 text-[11.5px] text-white/55 max-sm:w-full"
    >
      <ReceiptPhoto reportId={reportId} receipt={r} height={110} />
      <UploadedLine receipt={r} />
      {r.read_error ? (
        <div data-read-error className="mt-1 break-words text-[#f87171]">
          {r.read_error}
        </div>
      ) : read ? (
        <div data-read-totals className="mt-1 text-[#f8fafc]">
          <span className="max-sm:hidden">
            Read: {KINDS.map((k) => `${k.long} ${read[k.key]}`).join(" · ")}
          </span>
          <span className="sm:hidden">
            Read: {KINDS.map((k) => `${k.short} ${read[k.key]}`).join(" · ")}
          </span>
        </div>
      ) : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {KINDS.map((k) => (
          <label
            key={k.key}
            className="flex items-center gap-[3px] text-white/60"
            title={k.long}
          >
            {k.short}
            <input
              type="text"
              inputMode="numeric"
              data-receipt-count={k.key}
              aria-label={`${k.long} on receipt ${r.file_name || r.id}`}
              value={draft[k.key]}
              maxLength={3}
              disabled={busy}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, "");
                setDraft((cur) => ({ ...cur, [k.key]: v }));
                if (!busy) setState("idle");
              }}
              className="w-[38px] rounded-md border border-white/30 bg-[#0f2238] px-1.5 py-px text-center text-[#f8fafc] [color-scheme:dark] disabled:opacity-50"
            />
          </label>
        ))}
        <button
          type="button"
          data-receipt-save
          onClick={() => void save()}
          disabled={busy || !dirty}
          className={cn(SAVE, "px-3 py-[3px]")}
        >
          {state === "saving" ? "Saving…" : "Save"}
        </button>
        {state === "saved" && !dirty ? (
          <span data-receipt-saved className="text-[#4ade80]">
            Saved
          </span>
        ) : null}
      </div>
      {state === "error" ? (
        <div
          role="alert"
          data-receipt-card-error
          className="mt-1 break-words text-[#f87171]"
        >
          {error}
        </div>
      ) : null}
      <div className="mt-1">
        {state === "reading" ? (
          <span data-receipt-rereading>
            <Spinner />
            Reading…
          </span>
        ) : (
          <>
            {source ? <span data-receipt-source>{source} · </span> : null}
            <button
              type="button"
              data-receipt-reread
              disabled={busy}
              onClick={() => void readAgain()}
              className="underline underline-offset-2 hover:text-white disabled:opacity-50"
            >
              Read again
            </button>
          </>
        )}
      </div>
    </li>
  );
}
