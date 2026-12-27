"use client";

import { useEffect, useState, type ReactNode } from "react";

import { describeError } from "@/lib/api-errors";
import { addReportUpdate, fetchOperationReport } from "@/lib/daily-report-api";
import { cn } from "@/lib/utils";
import type {
  LunchDetail,
  LunchReceipt,
  NoShowContact,
  NoShowRescheduled,
  OperationReport,
  OperationReportHistoryEntry,
  OperationReportPatch,
  OperationReportUpdate,
  ReportAssignee,
  ReportStatus,
} from "@/types";

import {
  ABOUT_LABEL,
  POLICE_LABEL,
  REASON_LABEL,
  REPORTED_BY_LABEL,
  STATUS_COLOR_CLASS,
  STATUS_TAG_CLASS,
  TYPE_TAG_CLASS,
  STATUS_LABEL,
  TYPE_COLOR_CLASS,
  TYPE_LABEL,
  formatWhen,
  formatWhenFull,
  formatYmd,
  statusOptions,
} from "./config";
import { SelectMenu } from "@/components/ui/select-menu";
import { EarlierRecords } from "./earlier-records";
import { FARM_OUT_TAG_CLASS } from "./log-incident-dialog";
import { LunchPanel } from "./lunch-panel";
import { NoShowLunchDetail, NoShowLunchShort } from "./no-show-lunch";
import { NoShowPanel, followUpDueText } from "./no-show-panel";
import { ResolvedResultLine } from "./resolved-result";

const noop = () => undefined;

const SELECT_CLASS =
  "rounded-md border border-white/25 bg-[#0f2238] px-1.5 py-0.5 text-xs text-[#f8fafc] [color-scheme:dark] disabled:opacity-60";

/**
 * 没选 Guest decision 不能改成 Resolved（Annie 2026-12-18「3个选项必须选一个」，12-22 选 A）。
 * 前端先拦、不发请求；同后端 422 原话（后端 a2 2026-12-22 定），前后端一句。
 */
export const NO_DECISION_RESOLVE =
  "Pick the guest decision (Accepted reschedule, Declined or No reply) before resolving.";

function detailRows(
  report: OperationReport,
  onUnauthorized: () => void,
): [string, ReactNode][] {
  const d = report.details;
  const rows: [string, ReactNode][] = [];
  if (report.report_type === "no_show") {
    if (d.tour_date)
      rows.push([
        "Tour date",
        `${formatYmd(d.tour_date)}${d.product_name ? ` · ${d.product_name}` : ""}`,
      ]);
    if (d.pickup_location) rows.push(["Pickup", d.pickup_location]);
    const crew = [d.driver_name, d.guide_name, d.vehicle].filter(Boolean);
    if (crew.length) rows.push(["Driver / Guide", crew.join(" · ")]);
    // dor-noshow-lunch（Q1 A + Q3 C）：Driver / Guide 下面一格 Lunch 小表；报告自带 lunch 优先，没有再读订单详情那天的 lunch_by_day。
    if (
      report.lunch !== undefined ||
      (report.order_number?.trim() && d.tour_date)
    )
      rows.push([
        "Lunch",
        <NoShowLunchDetail
          key="lunch"
          reportLunch={report.lunch}
          orderNumber={report.order_number?.trim() ?? ""}
          tourDate={d.tour_date ?? ""}
          onUnauthorized={onUnauthorized}
        />,
      ]);
    if (d.reported_by)
      rows.push(["Reported by", REPORTED_BY_LABEL[d.reported_by]]);
    if (d.reason) rows.push(["Reason", REASON_LABEL[d.reason]]);
    if (d.source === "tracking") rows.push(["Logged from", "Morning Tracking"]);
    // G452：司机 / 导游在自己的页面上标 No show 自动建的（Reported by 那行后端也带 Driver / Guide）。
    else if (d.source === "driver") rows.push(["Logged from", "Driver page"]);
    else if (d.source === "guide") rows.push(["Logged from", "Guide page"]);
    // Relay 助理（后端 migrate_v206）：助理用的是同一个司机页。
    else if (d.source === "relay_assistant")
      rows.push(["Logged from", "Driver page (relay assistant)"]);
    return rows;
  }
  if (d.occurred_at) rows.push(["Time", formatWhen(d.occurred_at)]);
  if (d.location) rows.push(["Location", d.location]);
  if (d.vehicle_no) rows.push(["Vehicle #", d.vehicle_no]);
  if (d.driver_name) rows.push(["Driver", d.driver_name]);
  if (d.injuries) rows.push(["Injuries", d.injuries]);
  if (d.police_report)
    rows.push(["Police report", POLICE_LABEL[d.police_report]]);
  return rows;
}

function isOutcomeDetails(v: unknown): v is { outcome: string } {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as { outcome?: unknown }).outcome === "string"
  );
}

function describeChange(
  change: OperationReportHistoryEntry["changes"][number],
) {
  if (change.field === "status") {
    const label = (v: unknown) => STATUS_LABEL[v as ReportStatus] ?? String(v);
    return `Status ${label(change.from)} → ${label(change.to)}`;
  }
  if (change.field === "follow_up_user_id") return "Follow-up changed";
  // DOR Lunch 第二步：Outcome。后端 history 记成 field "details"，from / to 是整份 details（operation_reports._apply_lunch_rules）。
  if (change.field === "outcome" || change.field === "details.outcome")
    return change.from ? "Outcome changed" : "Outcome added";
  if (change.field === "details" && isOutcomeDetails(change.to)) {
    const from = isOutcomeDetails(change.from) ? change.from.outcome : "";
    if (!change.to.outcome) return "Outcome cleared";
    return from ? "Outcome changed" : "Outcome added";
  }
  return `${change.field} changed`;
}

/** Updates 一条最多多少字（后端 G224 同一个上限）。 */
const UPDATE_MAX = 2000;

/** 后端自动做的几步（changes 为空），以前会显示成「Edited」。 */
const HISTORY_ACTION_LABEL: Partial<
  Record<OperationReportHistoryEntry["action"], string>
> = {
  tracking_cleared: "Closed (No show cleared in Morning Tracking)",
  field_cleared: "Closed (No show withdrawn by driver or guide)",
  field_reopened: "Reopened (marked No show again)",
  // DOR Lunch（lunch_reports.py 的 action_log）。
  lunch_submit: "Lunch submitted",
  // 司兼导的司机也能 Confirm（后端 field.py:514-518），不写「by the guide」。
  lunch_confirm: "Lunch confirmed on the bus",
  // G477 v1.4：staff 统计那一块（DOR 详情的 Confirm）。
  lunch_staff_confirm: "Staff lunch count confirmed",
  add_receipt: "Receipt added",
  // 第二步（后端 6f675005 lunch_reports.py 的 action_log 名）。上传后自动读一次也记 receipt_read，所以不写「again」。
  receipt_totals: "Receipt counts changed",
  receipt_read: "Receipt counts read",
};

function historyLine(entry: OperationReportHistoryEntry): string {
  const what =
    entry.action === "create"
      ? "Registered"
      : HISTORY_ACTION_LABEL[entry.action]
        ? HISTORY_ACTION_LABEL[entry.action]
        : entry.changes.length
          ? entry.changes.map(describeChange).join(", ")
          : "Edited";
  return `${what} by ${entry.by} · ${formatWhen(entry.at)}`;
}

/**
 * 一条记录（Dashboard 块和 View reports 页共用）：类型 · 对谁 · 订单号 · 一句话 · 状态 · 跟进人。
 * 能改的人（canEdit：本人登记的、或有 report.edit，见 use-report-editor.ts）可改状态和跟进人，其他人只看。展开才去取详情里的修改记录。
 * 展开后下面列 Updates（G224，从旧到新），能看的人都能加一条（canAddUpdate；partner 不能），只能加不能改、删。
 */
export function ReportItem({
  report,
  canEdit,
  canAddUpdate,
  assignees,
  defaultExpanded = false,
  onPatch,
  isSuperAdmin = false,
  onUnauthorized = noop,
  compact = false,
  canConfirmLunch,
  lunchNoShowChanged = false,
  onLunchChanged,
}: {
  /** G477 v1.3 Lunch：能按 Confirm / 改 Staff meals（report.edit）；不给 = 同 canEdit。 */
  canConfirmLunch?: boolean;
  /** G477：lunch-range 的 no_show_changed（详情有 lunch.no_show_changed 时以详情为准）。 */
  lunchNoShowChanged?: boolean;
  /** G477：Lunch 在这张卡里确认过（列表要重读）。 */
  onLunchChanged?: () => void;
  /**
   * preview v9（2g Dashboard 块、2a 总表里展开的卡）：卡片两行——① 类型 · 客人名 · 订单号 · 时间；② 状态 · Follow-up · Details。
   * 一句话（what_happened）、登记人、Status / Follow-up 下拉都收进 Details 里（旧功能不删）。列表模式照旧（compact=false）。
   */
  compact?: boolean;
  report: OperationReport;
  canEdit: boolean;
  /** 能不能加 Updates：能看就能加，partner 不能（G224）。No show 的联系记录同一个口径。 */
  canAddUpdate: boolean;
  assignees: ReportAssignee[];
  defaultExpanded?: boolean;
  /** 返回错误文字；成功返回 null。 */
  onPatch: (id: number, patch: OperationReportPatch) => Promise<string | null>;
  /** No show Evidence 里 Phone AI 那一行只给 Super Admin（G361）。 */
  isSuperAdmin?: boolean;
  onUnauthorized?: () => void;
}) {
  const isNoShow = report.report_type === "no_show";
  const isLunch = report.report_type === "lunch";
  const [lunch, setLunch] = useState<LunchDetail | null | undefined>(undefined);
  const [receipts, setReceipts] = useState<LunchReceipt[] | null>(null);
  /** 传完 receipt 重读详情（后端在 Updates 自动加了一行「Receipt added by …」）。 */
  const [detailKey, setDetailKey] = useState(0);
  const [contacts, setContacts] = useState<NoShowContact[] | null>(null);
  const [rescheduled, setRescheduled] = useState<NoShowRescheduled | null>(
    null,
  );
  const [readyToClose, setReadyToClose] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [history, setHistory] = useState<OperationReportHistoryEntry[] | null>(
    null,
  );
  const [historyError, setHistoryError] = useState("");
  const [updates, setUpdates] = useState<OperationReportUpdate[] | null>(null);
  const [draft, setDraft] = useState("");
  const [updateState, setUpdateState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [updateError, setUpdateError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** 红字是前端「先选决定」拦下的（不是后端回的原话）：决定存好后就不再挂着。 */
  const [guarded, setGuarded] = useState(false);

  // 记录被改过（updated_at 变）后，已经展开的历史要重新取。
  const updatedAt = report.updated_at;
  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    setHistoryError("");
    fetchOperationReport(report.id, controller.signal)
      .then((detail) => {
        setHistory(detail.history);
        setUpdates(detail.updates ?? []);
        setContacts(detail.contacts ?? []);
        setRescheduled(detail.rescheduled ?? null);
        setReadyToClose(!!detail.ready_to_close);
        setLunch(detail.lunch ?? null);
        setReceipts(detail.receipts ?? []);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setHistoryError(describeError(err));
      });
    return () => controller.abort();
  }, [expanded, report.id, updatedAt, detailKey]);

  async function patch(change: OperationReportPatch) {
    if (busy) return;
    if (
      isNoShow &&
      change.status === "resolved" &&
      report.status !== "resolved" &&
      !report.details.decision
    ) {
      setError(NO_DECISION_RESOLVE);
      setGuarded(true);
      return;
    }
    setBusy(true);
    setError("");
    setGuarded(false);
    const message = await onPatch(report.id, change);
    if (message) setError(message);
    setBusy(false);
  }

  async function saveUpdate() {
    if (updateState === "saving") return;
    setUpdateState("saving");
    setUpdateError("");
    try {
      const added = await addReportUpdate(report.id, draft.trim());
      setUpdates((list) => [...(list ?? []), added]);
      setDraft("");
      setUpdateState("saved");
    } catch (err) {
      setUpdateError(describeError(err));
      setUpdateState("error");
    }
  }

  const rows = detailRows(report, onUnauthorized);
  // 选好、存了 Guest decision 后，前面那句「先选决定」不再挂着。
  const shownError =
    guarded && report.details.decision ? "" : error;
  // 加 Updates 在修改记录里是 add_update、没有 changes，不显示（Updates 下面已经列了）。
  const historyShown = history?.filter((h) => h.action !== "add_update");
  const followUpId = report.follow_up?.id;
  // 对谁：先用 subject_name（No show 的客人名，后端 date_by=event 时从订单补），再用后端的 headline。
  // 后端 No show 的 headline = 存的 subject_name，空的就是订单号（operation_reports.headline），
  // 和订单号一样的不当名字用，免得「CHDxxx CHDxxx」重复（Annie 12-17 线上截图）。
  const order = report.order_number?.trim() || "";
  const subject =
    [report.subject_name, report.headline]
      .map((s) => s?.trim() || "")
      .find((s) => s && s !== order) ?? "";

  const editControls = (
    <>
      <label className="flex items-center gap-1">
        Status
        <SelectMenu
          aria-label={`Status of report ${report.id}`}
          value={String(report.status)}
          options={[
            ...statusOptions(report.status).map((s) => ({
              value: String(s),
              label: String(STATUS_LABEL[s]),
            })),
          ]}
          disabled={busy}
          onChange={(next) =>
            void patch({ status: next as ReportStatus })
          }
          className={SELECT_CLASS}
        />
      </label>
      {/* T2 A：No show 的跟进人放在 Guest decision 里、跟决定一起存；这里只写文字（compact 的卡片第二行已经写了）。 */}
      {isNoShow && !compact ? (
        <span data-follow-up-text>
          Follow-up:{" "}
          {report.follow_up?.display_name ?? "not assigned yet"}
          {followUpDueText(report)}
        </span>
      ) : null}
      <label
        className={cn("flex items-center gap-1", isNoShow && "hidden")}
      >
        Follow-up
        <SelectMenu
          aria-label={`Follow-up of report ${report.id}`}
          value={String(followUpId ? String(followUpId) : "")}
          options={[
            { value: "", label: "Not assigned" },
            // 跟进人已停用 / 不在下拉里时，也要有这一项，否则看起来像没指定。
            ...(followUpId && !assignees.some((u) => u.id === followUpId)
              ? [
                  {
                    value: String(String(followUpId)),
                    label: String(report.follow_up?.display_name),
                  },
                ]
              : []),
            ...assignees.map((u) => ({
              value: String(String(u.id)),
              label: String(u.display_name),
            })),
          ]}
          disabled={busy}
          onChange={(next) =>
            void patch({
              follow_up_user_id: next ? Number(next) : null,
            })
          }
          className={SELECT_CLASS}
        />
      </label>
    </>
  );

  // No show 标记时写的备注（后端 mark_note；没有这个键 / null = 没有，这块不变）。
  const note = isNoShow ? report.mark_note : null;
  const whatFull = (
    (isNoShow && note?.text?.trim()) ||
    report.what_happened ||
    ""
  ).trim();
  const whatLine = whatFull.replace(/\s+/g, " ");
  const markNote = note?.text?.trim() ? (
    <div data-report-mark-note>
      <p className="m-0 text-[13px] break-words whitespace-pre-wrap text-[#f8fafc]">
        {note.text}
      </p>
      <div className="text-[11.5px] text-white/50">
        Note by {note.by}
        {note.at ? ` · ${formatWhenFull(note.at)}` : ""}
      </div>
    </div>
  ) : null;

  return (
    <li
      data-report-id={report.id}
      className="rounded-xl border border-white/[.14] bg-white/[.03] px-3 py-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          data-type-tag
          className={cn(
            TYPE_TAG_CLASS,
            // 后端以后加的新类型没有颜色：灰字，不留空。
            TYPE_COLOR_CLASS[report.report_type] ?? "text-white/75",
          )}
        >
          {TYPE_LABEL[report.report_type] ?? report.report_type}
          {report.complaint_about
            ? ` · ${ABOUT_LABEL[report.complaint_about]}`
            : ""}
        </span>
        {report.details.farm_out ? (
          <span data-farm-out className={FARM_OUT_TAG_CLASS}>
            Farm out
          </span>
        ) : null}
        {subject ? (
          <span data-report-subject className="text-[13.5px] font-bold">
            {subject}
          </span>
        ) : null}
        {/* Lunch 一台车一天一条，没有订单号，不写「no order #」（日期在下面 What happened 里）。
            没有客人名时订单号就是这一行的「对谁」，只写一次（v9 2g：拿不到名字退回订单号，不重复）。 */}
        {isLunch ? null : (
          <span
            data-report-order
            className={cn(
              "font-mono",
              !subject && order
                ? "text-[12.5px] font-bold text-[#f8fafc]"
                : "text-[11.5px] text-white/60",
            )}
          >
            {order || "no order #"}
          </span>
        )}
        {/* Lunch 列表标记（后端 lunch_flags，只按四个合计算；preview v11 第 1 节）。 */}
        {isLunch && report.lunch_flags?.differences ? (
          <span
            data-lunch-flag="differences"
            className="text-[11px] font-bold whitespace-nowrap text-[#f87171]"
          >
            Differences
          </span>
        ) : null}
        {isLunch && report.lunch_flags?.guide_not_confirmed ? (
          <span
            data-lunch-flag="guide-not-confirmed"
            className="text-[11px] font-bold whitespace-nowrap text-[#fbbf24]"
          >
            Guide did not confirm
          </span>
        ) : null}
        <span
          data-report-when
          className="ml-auto text-[11.5px] text-white/60"
        >
          {compact
            ? formatWhenFull(report.created_at)
            : `${formatWhen(report.created_at)} · by ${report.created_by.display_name}`}
        </span>
      </div>

      {/* 收起卡片第二行「发生了什么」（Annie 2026-12-19 preview v2 选 A「动手」）：No show 有 mark_note 用它，没有用 what_happened；
          一行截断，全文在 title；两样都空 ⇒ 不出这一行。 */}
      {compact && whatLine ? (
        <div
          data-report-what
          title={whatFull}
          className="mt-[3px] overflow-hidden text-[13px] text-ellipsis whitespace-nowrap text-[#f8fafc] [contain:inline-size]"
        >
          {whatLine}
        </div>
      ) : null}
      {/* 不是 compact 的卡（?id= 打开的那张，数据来自单条 GET 的 report）展开时：备注同样放在那一句上面；收起时不多行。 */}
      {!compact && expanded && markNote ? (
        <div className="mt-1">{markNote}</div>
      ) : null}
      {report.what_happened && !compact ? (
        <p className="mt-1 text-[13.5px] break-words whitespace-pre-wrap">
          {report.what_happened}
        </p>
      ) : null}

      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/60">
        <span
          data-status-tag
          className={cn(STATUS_TAG_CLASS, STATUS_COLOR_CLASS[report.status])}
        >
          {STATUS_LABEL[report.status]}
        </span>
        {compact ? (
          <span data-follow-up-text>
            Follow-up: {report.follow_up?.display_name ?? "not assigned yet"}
            {isNoShow ? followUpDueText(report) : ""}
          </span>
        ) : canEdit ? (
          editControls
        ) : (
          <span>
            Follow-up: {report.follow_up?.display_name ?? "not assigned yet"}
            {isNoShow ? followUpDueText(report) : ""}
          </span>
        )}
        {/* dor-noshow-lunch Q1 A：Follow-up 后面「Lunch 1 T 1 V」（后端 B1 的 report.lunch；没有 / 不带餐不写）。 */}
        {isNoShow ? <NoShowLunchShort lunch={report.lunch} /> : null}
        <button
          type="button"
          data-tap
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="ml-auto text-xs underline underline-offset-2 hover:text-white"
        >
          {expanded ? "Hide details" : "Details"}
        </button>
      </div>

      {/* Resolved 的收起卡片多一行绿字结果（dor-resolved-result Q1 A）；没处理的卡不变。 */}
      {compact ? <ResolvedResultLine report={report} /> : null}

      {shownError ? (
        <p role="alert" className="mt-1 text-xs text-[#f87171]">
          {shownError}
        </p>
      ) : null}

      {expanded ? (
        <div className="mt-2 border-t border-white/10 pt-2 text-[12.5px] text-white/60">
          {compact ? (
            // v9：卡片上只留两行；一句话、登记人、改状态 / 跟进人的下拉在 Details 里（旧功能照旧能用）。
            <div data-report-compact-extra className="mb-2 flex flex-col gap-1.5">
              {/* 标 No show 时写的备注放这块第一行（Annie 2026-12-19「你就把notes放到红框的第一行就好了，然后再是后面这两行」）。 */}
              {markNote}
              {report.what_happened ? (
                <p className="m-0 text-[13px] break-words whitespace-pre-wrap text-[#f8fafc]">
                  {report.what_happened}
                </p>
              ) : null}
              <div className="text-[11.5px] text-white/50">
                Logged by {report.created_by.display_name} ·{" "}
                {formatWhenFull(report.created_at)}
              </div>
              {canEdit ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  {editControls}
                </div>
              ) : null}
            </div>
          ) : null}
          {rows.length ? (
            <dl className="mb-1.5 grid grid-cols-[max-content_1fr] gap-x-2.5 gap-y-0.5">
              {rows.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-white/40">{k}</dt>
                  <dd className="m-0 text-[#f8fafc]">{v}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {isNoShow ? (
            <div className="mb-2 flex flex-col gap-2.5">
              <NoShowPanel
                report={report}
                contacts={historyError ? [] : contacts}
                rescheduled={rescheduled}
                readyToClose={readyToClose}
                canEdit={canEdit}
                canAddContact={canAddUpdate}
                isSuperAdmin={isSuperAdmin}
                assignees={assignees}
                onContactAdded={(c) =>
                  setContacts((list) => [...(list ?? []), c])
                }
                onPatch={onPatch}
                onUnauthorized={onUnauthorized}
              />
              {report.order_number ? (
                <EarlierRecords
                  orderNumber={report.order_number}
                  excludeId={report.id}
                  onUnauthorized={onUnauthorized}
                />
              ) : null}
            </div>
          ) : null}
          {isLunch ? (
            <LunchPanel
              report={report}
              lunch={historyError ? null : lunch}
              receipts={historyError ? [] : receipts}
              canUpload={canAddUpdate}
              canEdit={canEdit}
              onPatch={onPatch}
              onReceiptAdded={(r) => {
                setReceipts((list) => [...(list ?? []), r]);
                setDetailKey((k) => k + 1);
              }}
              onReceiptChanged={(r) => {
                setReceipts((list) =>
                  (list ?? []).map((x) => (x.id === r.id ? r : x)),
                );
                setDetailKey((k) => k + 1);
              }}
              onUnauthorized={onUnauthorized}
              canConfirm={canConfirmLunch ?? canEdit}
              noShowChanged={lunchNoShowChanged}
              onConfirmed={() => {
                setDetailKey((k) => k + 1);
                onLunchChanged?.();
              }}
            />
          ) : null}
          <div>
            {historyError
              ? `History unavailable: ${historyError}`
              : historyShown
                ? `History: ${historyShown.map(historyLine).join(" → ")}`
                : "Loading history…"}
          </div>
          <div data-report-updates className="mt-2">
            <div className="mb-1 text-[11px] font-bold tracking-[.06em] text-white/45 uppercase">
              Updates
            </div>
            {updates === null ? (
              historyError ? null : (
                <p className="m-0">Loading updates…</p>
              )
            ) : updates.length ? (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {updates.map((u) => (
                  <li key={u.id} data-update-id={u.id}>
                    <div className="text-[11.5px] text-white/50">
                      {u.created_by.display_name} · {formatWhen(u.created_at)}
                    </div>
                    <p className="m-0 text-[13px] break-words whitespace-pre-wrap text-[#f8fafc]">
                      {u.text}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0">No updates yet.</p>
            )}
            {canAddUpdate && updates !== null ? (
              <div className="mt-2">
                <textarea
                  aria-label={`Add an update to report ${report.id}`}
                  value={draft}
                  maxLength={UPDATE_MAX}
                  rows={2}
                  placeholder="Add an update…"
                  disabled={updateState === "saving"}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    if (updateState !== "saving") setUpdateState("idle");
                  }}
                  className="w-full resize-y rounded-md border border-white/25 bg-[#0f2238] px-2 py-1.5 text-[13px] text-[#f8fafc] [color-scheme:dark] placeholder:text-white/35 disabled:opacity-60"
                />
                <div className="mt-1 flex items-center gap-2.5">
                  <button
                    type="button"
                    data-update-save
                    onClick={() => void saveUpdate()}
                    disabled={updateState === "saving"}
                    className="rounded-[9px] border border-[#3b82f6] bg-[#3b82f6] px-3.5 py-[5px] text-[12.5px] font-bold text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Save
                  </button>
                  {updateState === "saving" ? (
                    <span className="text-xs text-white/60">Saving…</span>
                  ) : updateState === "saved" ? (
                    <span data-update-saved className="text-xs text-[#4ade80]">
                      Saved
                    </span>
                  ) : updateState === "error" ? (
                    <span role="alert" className="text-xs text-[#f87171]">
                      {updateError}
                    </span>
                  ) : null}
                  <span className="ml-auto text-[11px] text-white/40">
                    {draft.length} / {UPDATE_MAX}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}
