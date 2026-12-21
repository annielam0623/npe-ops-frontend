"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";

import {
  DARK_PRIMARY_BUTTON_CLASS,
  DARK_SECONDARY_BUTTON_CLASS,
} from "@/components/ui/buttons";
import { CountBubble } from "@/components/ui/count-bubble";
import { HowToUse } from "@/components/ui/how-to-use";
import { PageLink } from "@/components/ui/page-link";
import { usePhoneInfo } from "@/components/ui/phone";
import { describeError, isStatus } from "@/lib/api-errors";
import { laToday, shiftYmd } from "@/lib/la-date";
import {
  approveLeaveRequest,
  createLeaveRequest,
  fetchLeaveQueue,
  fetchMyLeaveRequests,
  LEAVE_KINDS,
  LEAVE_MAX_DAYS,
  LEAVE_NOTE_MAX,
  leaveDayCount,
  leaveKindLabel,
  leaveRangeLabel,
  leaveTimeLabel,
  rejectLeaveRequest,
  withdrawLeaveRequest,
  type LeaveKind,
  type LeaveQueue,
  type LeaveQueueItem,
  type LeaveRequest,
  type LeaveShift,
  type MyLeave,
} from "@/lib/leave-api";
import { fetchLeaveCategories } from "@/lib/schedule-leave-api";
import {
  COMP_ADVANCE_DAYS,
  compBalanceOf,
  compDays,
  type CompBalance,
  fetchHolidaySettings,
} from "@/lib/holiday-comp-api";
import { cn } from "@/lib/utils";
import { ApiError, type ScheduleGap } from "@/types";
import { ackableGapsOf } from "@/lib/schedule-gap-ack";

import { GapAckBox } from "./gap-ack-dialog";

import { CARD, CARD_HEADER, INPUT, MUTED } from "./config";
import { SelectMenu } from "@/components/ui/select-menu";

/*
 * Staff Schedule › Leave 标签（G282，Annie 2026-11-11「同意全部推荐。动手」，preview v3 Q1–Q10 全 A）。
 *   - 人人都有：Request leave（只给自己；不在排班名单上的只显示一句提示）+ My leave requests（pending 可 Withdraw，Q3 A）。
 *   - 批复人（后端 is_approver，或 Super Admin）多两块：Waiting for approval（Approve 蓝 / Reject 理由可空）+ Handled（最近 30 天）。
 * Send request / Approve / Reject / Withdraw 都是点了就存（直接提交），不走页面 Save。
 * 接口形状照后端 21 的定稿草案（lib/leave-api.ts）。
 */

/**
 * Q7「申请那天已排班」：A = 照样能批、黄框提示；B = 有班的天不让批、红框、Approve 灰。
 * Annie 2026-11-11 在后端 21 窗口定 B（「改成 B (Recommended)」）：后端同样挡（approve ⇒ 400 原话照显示），
 * 队列每条带 blocked（那几天有班 = true）。留着开关，以后要改回 A 只改这一处。
 */
export const SHIFT_BLOCKS_APPROVE = true;

type Load<T> =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "missing" }
  | { kind: "ready"; data: T };

const SMALL_PRIMARY = cn(
  DARK_PRIMARY_BUTTON_CLASS,
  "px-3 py-1 text-[12.5px] max-sm:px-2.5",
);
const SMALL_SECONDARY = cn(
  DARK_SECONDARY_BUTTON_CLASS,
  "px-3 py-1 text-[12.5px] max-sm:px-2.5",
);
const STATUS_CLASS: Record<string, string> = {
  pending: "text-amber-300",
  approved: "text-emerald-400",
  rejected: "text-red-400",
  withdrawn: "text-white/45",
};
const STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

function daysText(r: Pick<LeaveRequest, "date_from" | "date_to" | "days">) {
  const n = r.days ?? leaveDayCount(r.date_from, r.date_to);
  return `${n} day${n === 1 ? "" : "s"}`;
}

/** 409 already_decided（已被批 / 驳回 / 撤回）：后端带原话 + 最新的那条。 */
function isAlreadyDecided(e: unknown): boolean {
  if (!(e instanceof ApiError) || e.status !== 409) return false;
  // 后端 routers/leave_requests.py 套两层 {detail: {detail, code, request}}；leave-mock 是一层：两种都认。
  const body = e.body as { code?: unknown; detail?: unknown } | null;
  const inner = typeof body?.detail === "object" ? (body.detail as { code?: unknown } | null) : null;
  return body?.code === "already_decided" || inner?.code === "already_decided";
}

function StatusLines({ r }: { r: LeaveRequest }) {
  return (
    <>
      <span data-leave-status={r.status} className={STATUS_CLASS[r.status]}>
        {STATUS_LABEL[r.status] ?? r.status}
      </span>
      {r.status === "pending" ? (
        <div className={cn("text-[12px]", MUTED)}>
          Sent {leaveTimeLabel(r.created_at)}
        </div>
      ) : r.decided_by_name || r.decided_at ? (
        <div className={cn("text-[12px]", MUTED)}>
          {r.status === "withdrawn" || !r.decided_by_name
            ? ""
            : `by ${r.decided_by_name} · `}
          {leaveTimeLabel(r.decided_at)}
        </div>
      ) : null}
      {r.decision_note ? (
        <div className={cn("text-[12px] break-words", MUTED)}>
          “{r.decision_note}”
        </div>
      ) : null}
    </>
  );
}

function Section({
  title,
  hint,
  children,
  testId,
  extra,
  bodyClassName,
  count,
}: {
  title: string;
  /** 标题旁的红色数字气泡（未处理的条数；leave-prominent L3）。0 / 不给不出。 */
  count?: number;
  hint?: string;
  children: ReactNode;
  testId: string;
  extra?: ReactNode;
  /** 手机上收起时加在内容区上（usePhoneCollapse().hide），免得留一块空框。 */
  bodyClassName?: string;
}) {
  const info = usePhoneInfo();
  return (
    <section data-leave-section={testId} className={CARD}>
      <div className={CARD_HEADER}>
        <div className="min-w-0">
          <h2 className="m-0 flex items-center text-[15px] font-semibold text-white">
            {title}
            {count ? (
              <CountBubble
                count={count}
                label={`${count} waiting`}
                className="ml-2"
                data-leave-section-count=""
              />
            ) : null}
            {hint ? info.button : null}
          </h2>
          {hint ? (
            <p className={cn("m-0 mt-0.5 text-[12.5px]", MUTED, info.hide)}>
              {hint}
            </p>
          ) : null}
        </div>
        {extra}
      </div>
      <div
        className={cn(
          "flex min-w-0 flex-col gap-3 px-4 py-3 max-sm:px-3",
          bodyClassName,
        )}
      >
        {children}
      </div>
    </section>
  );
}

function Th({ children }: { children?: ReactNode }) {
  return (
    <th className="border-b border-white/10 px-2 py-1.5 font-semibold whitespace-nowrap">
      {children}
    </th>
  );
}

function Td({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  return <td className={cn("px-2 py-2", className)}>{children}</td>;
}

/* ───────────── Request leave ───────────── */

/** My schedule › My leave 的 How to use（原 Leave 标签员工那几条）。 */
export const MY_LEAVE_HOW_TO: readonly string[] = [
  "My leave: click + Request leave, pick the first and last day, the type and an optional note, then click Send request. You can only request leave for yourself.",
  "Your request goes to your manager. If you don't have one, it goes to the team lead of each of your teams, and the first one to decide wins. If there is neither, it goes to Super Admin. They get a notice on the Dashboard and an email.",
  "Each request shows Pending, Approved or Rejected, who decided and when. You get an email when it is decided.",
  "While a request is still Pending you can click Withdraw. If it is already approved and plans change, ask your approver to remove the leave.",
  "Approved leave shows on the schedule as Leave.",
];

/** G429：用公司假日的组的人（comp_balance.eligible）多这一句（preview v1 第 7 节）。 */
export const MY_LEAVE_HOW_TO_COMP =
  "Comp days: you get 1 for each company holiday you work, or that falls on your day off. Upcoming holidays count right away; if you then don't work a holiday that is one of your work days, that comp day is taken back. To use one, pick the Holiday type in + Request leave at least 7 days ahead. Your comp days left show next to the type.";

/**
 * My schedule 页的「My leave」（Annie 2026-11-19「全部同意推荐，动手」1A）：原 Leave 标签员工那两块（Request leave + My leave requests）
 * 合成一块；表单默认收起，点「+ Request leave」才出。接口同一套（/api/schedule/leave-requests/mine、POST、withdraw）。
 */
export function MyLeavePanel({
  onUnauthorized,
  onCompEligible,
}: {
  onUnauthorized: () => void;
  /** G429：读到自己的调休额度后告诉外面（My schedule 的 How to use 多一句）。 */
  onCompEligible?: (eligible: boolean) => void;
}) {
  const [mine, setMine] = useState<Load<MyLeave>>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [open, setOpen] = useState(false);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    const ctl = new AbortController();
    fetchMyLeaveRequests(ctl.signal).then(
      (data) => {
        if (!ctl.signal.aborted) setMine({ kind: "ready", data });
      },
      (e: unknown) => {
        if (ctl.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorized();
        else if (isStatus(e, 404) || isStatus(e, 403))
          setMine({ kind: "missing" });
        else setMine({ kind: "error", message: describeError(e) });
      },
    );
    return () => ctl.abort();
  }, [reloadKey, onUnauthorized]);

  const eligible = mine.kind === "ready" && !!mine.data.comp_balance?.eligible;
  useEffect(() => onCompEligible?.(eligible), [eligible, onCompEligible]);
  if (mine.kind === "missing") return null;
  const notOnSchedule = mine.kind === "ready" && mine.data.employee === null;
  return (
    <Section
      testId="my-leave"
      title="My leave"
      hint="Ask for days off. Your approver decides, and you get an email either way."
      extra={
        notOnSchedule ? null : (
          <button
            type="button"
            data-leave-form-toggle
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className={SMALL_SECONDARY}
          >
            {open ? "Hide form" : "+ Request leave"}
          </button>
        )
      }
    >
      {notOnSchedule ? (
        <p data-leave-not-on-schedule className={cn("m-0 text-[13px]", MUTED)}>
          You are not on the staff schedule, so you can&apos;t request leave
          here. Ask whoever makes the schedule to add you.
        </p>
      ) : open ? (
        <RequestForm
          onSent={reload}
          comp={mine.kind === "ready" ? (mine.data.comp_balance ?? null) : null}
        />
      ) : null}
      <MyRequests load={mine} onChanged={reload} />
    </Section>
  );
}

function RequestForm({
  onSent,
  comp,
}: {
  onSent: () => void;
  /** G429：自己的调休额度（eligible=false / 老后端 ⇒ 不显示，Holiday 类别也不列）。 */
  comp: CompBalance | null;
}) {
  const today = laToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [kind, setKind] = useState<LeaveKind>("pto");
  // G382 Q7 B / Q8：类别读后端类别表（只要在用的，同总览 LeaveTypesDialog 同一个接口）；读不到就用兜底 PTO / Sick / Leave。
  const [kinds, setKinds] = useState(LEAVE_KINDS);
  // G429：调休类别只给用公司假日的组（comp_balance.eligible）；别的组（Res team）不列（第 11 题 A）。
  const compKind = comp?.eligible ? comp.comp_leave_kind : null;
  const [hiddenKind, setHiddenKind] = useState<string | null>(null);
  useEffect(() => {
    if (comp?.eligible) return;
    const ctl = new AbortController();
    fetchHolidaySettings(ctl.signal).then(
      (h) => {
        if (!ctl.signal.aborted)
          setHiddenKind(h?.comp_leave_kind ?? h?.effective_comp_leave_kind ?? null);
      },
      () => undefined,
    );
    return () => ctl.abort();
  }, [comp?.eligible]);
  useEffect(() => {
    const ctl = new AbortController();
    fetchLeaveCategories({ activeOnly: true, signal: ctl.signal }).then(
      (cats) => {
        if (ctl.signal.aborted || !cats.length) return;
        const next = cats.map((c) => ({ value: c.key, label: c.label }));
        setKinds(next);
        setKind((k) => (next.some((c) => c.value === k) ? k : next[0].value));
      },
      () => undefined,
    );
    return () => ctl.abort();
  }, []);
  const shownKinds = kinds.filter(
    (k) => comp?.eligible || !hiddenKind || k.value !== hiddenKind,
  );
  const isComp = !!compKind && kind === compKind;
  const earliest = shiftYmd(today, COMP_ADVANCE_DAYS);
  const [note, setNote] = useState("");
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "sending" }
    | { kind: "sent" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  const days = leaveDayCount(from, to);
  const compLeft = isComp && comp ? comp.available : 0;
  const problem =
    !from || !to
      ? "Pick the first and last day."
      : days === 0
        ? "The last day is before the first day."
        : days > LEAVE_MAX_DAYS
          ? `A request can cover up to ${LEAVE_MAX_DAYS} days. Send two requests for longer leave.`
          : isComp && from < earliest
            ? `Request comp days at least ${COMP_ADVANCE_DAYS} days ahead. The earliest first day is ${leaveRangeLabel(earliest, earliest)}.`
            : isComp && days > compLeft
              ? `You have ${compDays(compLeft)} left, and this request is ${days} day${days === 1 ? "" : "s"}. Change the dates, or pick another type.`
              : null;

  async function submit() {
    if (problem || state.kind === "sending") return;
    setState({ kind: "sending" });
    try {
      await createLeaveRequest({
        date_from: from,
        date_to: to,
        kind,
        note: note.trim() || null,
      });
      setNote("");
      setState({ kind: "sent" });
      onSent();
    } catch (e) {
      setState({ kind: "error", message: describeError(e) });
    }
  }

  const touch = () => {
    if (state.kind !== "sending") setState({ kind: "idle" });
  };

  return (
    <form
      data-leave-form
      className={cn(
        "grid grid-cols-[repeat(3,minmax(0,max-content))_1fr] items-end gap-3 max-sm:grid-cols-2",
      )}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className="flex min-w-0 flex-col gap-1 text-[12px] text-white/60">
        First day
        <input
          id="leave-from"
          type="date"
          value={from}
          onChange={(e) => {
            setFrom(e.target.value);
            if (e.target.value && (!to || to < e.target.value))
              setTo(e.target.value);
            touch();
          }}
          className={INPUT}
        />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-[12px] text-white/60">
        Last day
        <input
          id="leave-to"
          type="date"
          value={to}
          min={from || undefined}
          onChange={(e) => {
            setTo(e.target.value);
            touch();
          }}
          className={INPUT}
        />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-[12px] text-white/60">
        Type
        <SelectMenu
          id="leave-kind"
          value={String(kind)}
          options={[
            ...shownKinds.map((k) => ({
              value: String(k.value),
              label: String(k.label),
            })),
          ]}
          onChange={(next) => {
            setKind(next as LeaveKind);
            touch();
          }}
          className={INPUT}
        />
      </label>
      <span
        data-leave-days
        className={cn("self-center pb-1 text-[12.5px]", MUTED)}
      >
        {days > 0 ? `${days} day${days === 1 ? "" : "s"}` : ""}
      </span>
      {isComp && comp ? (
        <span
          data-leave-comp-balance
          className="col-span-full text-[12.5px] text-white/80"
        >
          Comp days left: <b className={cn(comp.available < 0 && "text-red-400")}>{comp.available}</b>
          {days > 0 ? ` · after this request: ${comp.available - days}` : ""}. Request comp days at least{" "}
          {COMP_ADVANCE_DAYS} days ahead.
        </span>
      ) : null}
      <label className="col-span-full flex min-w-0 flex-col gap-1 text-[12px] text-white/60">
        Note (optional, up to {LEAVE_NOTE_MAX} characters)
        <input
          id="leave-note"
          value={note}
          maxLength={LEAVE_NOTE_MAX}
          placeholder="e.g. Doctor appointment"
          onChange={(e) => {
            setNote(e.target.value);
            touch();
          }}
          className={cn(INPUT, "w-full")}
        />
      </label>
      <div className="col-span-full flex flex-wrap items-center gap-3">
        <button
          type="submit"
          data-leave-send
          disabled={!!problem || state.kind === "sending"}
          className={DARK_PRIMARY_BUTTON_CLASS}
        >
          {state.kind === "sending" ? "Sending…" : "Send request"}
        </button>
        {problem ? (
          <span data-leave-form-msg className="text-[13px] text-red-400">
            {problem}
          </span>
        ) : state.kind === "sent" ? (
          <span data-leave-form-msg className="text-[13px] text-emerald-400">
            Sent. Your approver has been told.
          </span>
        ) : state.kind === "error" ? (
          <span
            data-leave-form-msg
            role="alert"
            className="text-[13px] text-red-400"
          >
            {state.message}
          </span>
        ) : null}
      </div>
    </form>
  );
}

/** G429：调休申请（队列项带 comp_balance）⇒ 类别下面小字「N comp days left」（批这一张之前还剩几天）。 */
function CompLeftNote({ r }: { r: LeaveQueueItem }) {
  const b = compBalanceOf(r.comp_balance);
  if (!b?.eligible) return null;
  const before = b.available + leaveDayCount(r.date_from, r.date_to);
  return (
    <div data-queue-comp-left className="text-[12px] text-white/70">
      {compDays(before)} left
    </div>
  );
}

/* ───────────── My leave requests ───────────── */

function MyRequests({
  load,
  onChanged,
}: {
  load: Load<MyLeave>;
  onChanged: () => void;
}) {
  const [asking, setAsking] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<{
    id: number;
    ok: boolean;
    text: string;
  } | null>(null);

  async function withdraw(id: number) {
    setBusy(id);
    try {
      await withdrawLeaveRequest(id);
      setMsg({ id, ok: true, text: "Withdrawn." });
      setAsking(null);
      onChanged();
    } catch (e) {
      setMsg({ id, ok: false, text: describeError(e) });
      // 已经被批 / 驳回了 ⇒ 重拉，状态跟着变，原话留着。
      if (isAlreadyDecided(e)) {
        setAsking(null);
        onChanged();
      }
    } finally {
      setBusy(null);
    }
  }

  function action(r: LeaveRequest) {
    const m =
      msg?.id === r.id ? (
        <div
          data-leave-mine-msg={r.id}
          className={cn(
            "text-[12.5px] whitespace-normal",
            msg.ok ? "text-emerald-400" : "text-red-400",
          )}
        >
          {msg.text}
        </div>
      ) : null;
    if (r.status !== "pending") return m;
    if (asking === r.id)
      return (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12.5px]">Withdraw this request?</span>
          <button
            type="button"
            data-leave-withdraw-yes={r.id}
            disabled={busy === r.id}
            onClick={() => void withdraw(r.id)}
            className={SMALL_SECONDARY}
          >
            {busy === r.id ? "Withdrawing…" : "Withdraw"}
          </button>
          <button
            type="button"
            onClick={() => setAsking(null)}
            className={cn(SMALL_SECONDARY, "border-transparent bg-transparent")}
          >
            Keep
          </button>
          {m}
        </div>
      );
    return (
      <div>
        <button
          type="button"
          data-leave-withdraw={r.id}
          onClick={() => {
            setMsg(null);
            setAsking(r.id);
          }}
          className={SMALL_SECONDARY}
        >
          Withdraw
        </button>
        {m}
      </div>
    );
  }

  const list = load.kind === "ready" ? load.data.requests : [];
  return (
    <div data-leave-section="mine" className="flex min-w-0 flex-col gap-2">
      {load.kind === "loading" ? (
        <p className={cn("m-0 text-[13px]", MUTED)}>Loading…</p>
      ) : load.kind === "error" ? (
        <p role="alert" className="m-0 text-[13px] text-red-400">
          {load.message}
        </p>
      ) : list.length === 0 ? (
        <p className={cn("m-0 text-[13px] italic", MUTED)}>
          No leave requests yet.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto max-sm:hidden">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="text-left text-[12px] text-white/55">
                  <Th>Days</Th>
                  <Th>Type</Th>
                  <Th>Note</Th>
                  <Th>Status</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr
                    key={r.id}
                    data-leave-mine={r.id}
                    className={cn(
                      "border-t border-white/[.06] align-top",
                      r.status === "withdrawn" && "opacity-55",
                    )}
                  >
                    <Td className="whitespace-nowrap">
                      {leaveRangeLabel(r.date_from, r.date_to)}
                      <div className={cn("text-[12px]", MUTED)}>
                        {daysText(r)}
                      </div>
                    </Td>
                    <Td className="text-amber-200">
                      {leaveKindLabel(r.kind, r.kind_label)}
                    </Td>
                    <Td className="break-words">
                      {r.note || <span className={MUTED}>—</span>}
                    </Td>
                    <Td>
                      <StatusLines r={r} />
                    </Td>
                    <Td className="max-w-[260px]">{action(r)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col gap-2 sm:hidden">
            {list.map((r) => (
              <div
                key={r.id}
                data-leave-mine-card={r.id}
                className={cn(
                  "flex flex-col gap-1 rounded-[9px] border border-white/10 px-3 py-2 text-[13px]",
                  r.status === "withdrawn" && "opacity-55",
                )}
              >
                <div className="flex justify-between gap-2">
                  <b>{leaveRangeLabel(r.date_from, r.date_to)}</b>
                  <span className="text-amber-200">
                    {leaveKindLabel(r.kind, r.kind_label)}
                  </span>
                </div>
                {r.note ? (
                  <div className={cn("text-[12px] break-words", MUTED)}>
                    {r.note}
                  </div>
                ) : null}
                <div>
                  <StatusLines r={r} />
                </div>
                {action(r)}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* ───────────── Approver ───────────── */

function routeText(r: LeaveQueueItem): string | null {
  if (r.route === "manager") return "You are their manager";
  if (r.route === "team_lead")
    return r.team_names?.length
      ? `Team lead: ${r.team_names.join(", ")}`
      : "You are their team lead";
  if (r.route === "super_admin") return "No manager or team lead";
  return null;
}

function shiftsIn(r: LeaveQueueItem): LeaveShift[] {
  return (r.shifts ?? []).filter(
    (s) => s.date >= r.date_from && s.date <= r.date_to,
  );
}

/** 有班不让批：以后端的 blocked 为准，没带就看那几天有没有班。 */
function isBlocked(r: LeaveQueueItem): boolean {
  if (!SHIFT_BLOCKS_APPROVE) return false;
  return r.blocked ?? shiftsIn(r).length > 0;
}

/** 「Sat, Nov 15 (Day 10:00–18:00)」。 */
function shiftText(s: LeaveShift): string {
  const time =
    s.start_time && s.end_time
      ? `${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}`
      : "";
  const what = [s.label ?? s.shift_type ?? "", time].filter(Boolean).join(" ");
  return `${leaveRangeLabel(s.date, s.date)}${what ? ` (${what})` : ""}`;
}

function ShiftWarning({ r }: { r: LeaveQueueItem }) {
  const shifts = shiftsIn(r);
  if (!shifts.length && !isBlocked(r)) return null;
  const txt = shifts.length
    ? shifts.map(shiftText).join(", ")
    : leaveRangeLabel(r.date_from, r.date_to);
  return isBlocked(r) ? (
    <div
      data-leave-shift-warn="block"
      className="mt-1.5 rounded-[7px] border border-red-400/35 bg-red-400/10 px-2.5 py-1.5 text-[12.5px] text-red-100"
    >
      {r.employee_name} has a shift on {txt}. Move the shift on the Schedule tab
      before approving.
    </div>
  ) : (
    <div
      data-leave-shift-warn="warn"
      className="mt-1.5 rounded-[7px] border border-amber-400/35 bg-amber-400/10 px-2.5 py-1.5 text-[12.5px] text-amber-100"
    >
      {r.employee_name} has a shift on {txt}. Approving won&apos;t change the
      schedule. Move the shift on the Schedule tab.
    </div>
  );
}

function Decide({
  r,
  onDone,
}: {
  r: LeaveQueueItem;
  /** ok = 自己批成了（绿字）；否则是已被别人处理（红字原话）。 */
  onDone: (result: { ok: boolean; text: string }) => void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ackGaps, setAckGaps] = useState<ScheduleGap[] | null>(null);
  const blocked = isBlocked(r);

  async function run(which: "approve" | "reject", ack = false) {
    setBusy(which);
    setError(null);
    try {
      if (which === "approve") await approveLeaveRequest(r.id, ack);
      else await rejectLeaveRequest(r.id, reason.trim() || null);
      onDone({
        ok: true,
        text: `${which === "approve" ? "Approved" : "Rejected"}. ${r.employee_name} has been emailed.`,
      });
    } catch (e) {
      // 别人先批了 / 员工撤了（谁先批算谁）⇒ 原话放到 Handled 那一行，列表重拉。
      if (isAlreadyDecided(e)) {
        onDone({ ok: false, text: describeError(e) });
        return;
      }
      // 12-10 Allow gaps（preview ⑥）：批了会留下空档、但全在 Allow gaps 的日子里 ⇒ 黄框 + Got it（不是红字）。
      const a = which === "approve" && !ack ? ackableGapsOf(e) : null;
      if (a) setAckGaps(a.gaps);
      else {
        setAckGaps(null);
        setError(describeError(e));
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex min-w-[150px] flex-col gap-1.5">
      {rejecting ? (
        <>
          <input
            id={`leave-reason-${r.id}`}
            data-leave-reason={r.id}
            value={reason}
            maxLength={LEAVE_NOTE_MAX}
            placeholder={`Reason (optional, sent to ${r.employee_name})`}
            onChange={(e) => setReason(e.target.value)}
            className={cn(INPUT, "w-full")}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-leave-reject-send={r.id}
              disabled={busy !== null}
              onClick={() => void run("reject")}
              className={SMALL_SECONDARY}
            >
              {busy === "reject" ? "Rejecting…" : "Reject"}
            </button>
            <button
              type="button"
              onClick={() => {
                setRejecting(false);
                setError(null);
              }}
              className={cn(
                SMALL_SECONDARY,
                "border-transparent bg-transparent",
              )}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-leave-approve={r.id}
            disabled={busy !== null || blocked || !!ackGaps}
            title={
              blocked
                ? "Move the shift on the Schedule tab before approving."
                : undefined
            }
            onClick={() => void run("approve")}
            // Q7 B：有班 ⇒ 灰键（照 preview v3 B），不是半透明的蓝。
            className={
              blocked
                ? cn(
                    SMALL_SECONDARY,
                    "cursor-not-allowed text-slate-500 opacity-70",
                  )
                : SMALL_PRIMARY
            }
          >
            {busy === "approve" ? "Approving…" : "Approve"}
          </button>
          <button
            type="button"
            data-leave-reject={r.id}
            disabled={busy !== null}
            onClick={() => setRejecting(true)}
            className={SMALL_SECONDARY}
          >
            Reject
          </button>
        </div>
      )}
      {ackGaps ? (
        <GapAckBox
          gaps={ackGaps}
          busy={busy === "approve"}
          onGotIt={() => void run("approve", true)}
        />
      ) : null}
      {error ? (
        <div
          role="alert"
          data-leave-decide-error={r.id}
          className="text-[12.5px] text-red-400"
        >
          {error}
        </div>
      ) : null}
    </div>
  );
}

type DoneMsg = Record<number, { ok: boolean; text: string }>;

function QueueRows({
  items,
  decided,
  done,
  onDone,
}: {
  items: LeaveQueueItem[];
  decided: boolean;
  done: DoneMsg;
  onDone: (id: number, result: { ok: boolean; text: string }) => void;
}) {
  const result = (r: LeaveQueueItem) =>
    decided ? (
      <>
        <StatusLines r={r} />
        {done[r.id] ? (
          <div
            data-leave-done={r.id}
            className={cn(
              "text-[12.5px]",
              done[r.id].ok ? "text-emerald-400" : "text-red-400",
            )}
          >
            {done[r.id].text}
          </div>
        ) : null}
      </>
    ) : r.can_decide === false ? (
      <span className={cn("text-[12.5px]", MUTED)}>View only</span>
    ) : (
      <Decide r={r} onDone={(res) => onDone(r.id, res)} />
    );
  return (
    <>
      <div className="overflow-x-auto max-sm:hidden">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="text-left text-[12px] text-white/55">
              <Th>Who</Th>
              <Th>Days</Th>
              <Th>Type</Th>
              <Th>Note</Th>
              <Th>{decided ? "Result" : ""}</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr
                key={r.id}
                data-leave-queue={r.id}
                className={cn(
                  "border-t border-white/[.06] align-top",
                  decided && "opacity-60",
                )}
              >
                <Td>
                  <b className="text-white">{r.employee_name}</b>
                  {routeText(r) ? (
                    <div className={cn("text-[12px]", MUTED)}>
                      {routeText(r)}
                    </div>
                  ) : null}
                </Td>
                <Td className="whitespace-nowrap">
                  {leaveRangeLabel(r.date_from, r.date_to)}
                  <div className={cn("text-[12px]", MUTED)}>
                    {daysText(r)} · sent {leaveTimeLabel(r.created_at)}
                  </div>
                </Td>
                <Td className="text-amber-200">
                  {leaveKindLabel(r.kind, r.kind_label)}
                  <CompLeftNote r={r} />
                </Td>
                <Td className="min-w-[160px] break-words">
                  {r.note || <span className={MUTED}>—</span>}
                  {decided ? null : <ShiftWarning r={r} />}
                </Td>
                <Td>{result(r)}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-col gap-2 sm:hidden">
        {items.map((r) => (
          <div
            key={r.id}
            data-leave-queue-card={r.id}
            className={cn(
              "flex flex-col gap-1 rounded-[9px] border border-white/10 px-3 py-2 text-[13px]",
              decided && "opacity-60",
            )}
          >
            <div className="flex justify-between gap-2">
              <b className="text-white">{r.employee_name}</b>
              <span className="text-amber-200">
                {leaveKindLabel(r.kind, r.kind_label)}
                <CompLeftNote r={r} />
              </span>
            </div>
            <div>
              {leaveRangeLabel(r.date_from, r.date_to)}{" "}
              <span className={cn("text-[12px]", MUTED)}>· {daysText(r)}</span>
            </div>
            {r.note ? (
              <div className={cn("text-[12px] break-words", MUTED)}>
                {r.note}
              </div>
            ) : null}
            {decided ? null : <ShiftWarning r={r} />}
            {result(r)}
          </div>
        ))}
      </div>
    </>
  );
}

/* ───────────── 整块 ───────────── */

export function LeaveView({
  superAdmin,
  onUnauthorized,
  onPendingCount,
}: {
  superAdmin: boolean;
  onUnauthorized: () => void;
  /** 待我批的条数变了（标签上的红色数字气泡）。 */
  onPendingCount?: (n: number) => void;
}) {
  const [pending, setPending] = useState<Load<LeaveQueue>>({
    kind: "loading",
  });
  const [decided, setDecided] = useState<Load<LeaveQueue>>({
    kind: "loading",
  });
  const [reloadKey, setReloadKey] = useState(0);
  const [doneMsg, setDoneMsg] = useState<DoneMsg>({});
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    const ctl = new AbortController();
    function wrap<T>(p: Promise<T>, set: (l: Load<T>) => void) {
      p.then(
        (data) => {
          if (!ctl.signal.aborted) set({ kind: "ready", data });
        },
        (e: unknown) => {
          if (ctl.signal.aborted) return;
          if (isStatus(e, 401)) {
            onUnauthorized();
            return;
          }
          if (isStatus(e, 404) || isStatus(e, 403)) set({ kind: "missing" });
          else set({ kind: "error", message: describeError(e) });
        },
      );
    }
    wrap(fetchLeaveQueue("pending", ctl.signal), setPending);
    wrap(fetchLeaveQueue("decided", ctl.signal), setDecided);
    return () => ctl.abort();
  }, [reloadKey, onUnauthorized]);

  useEffect(() => {
    if (pending.kind === "ready") onPendingCount?.(pending.data.pending_count);
  }, [pending, onPendingCount]);

  // 批复人：后端 is_approver（有人报给我）或者是 Super Admin。不是就只显示员工那两块。
  const isApprover =
    superAdmin ||
    (pending.kind === "ready" && pending.data.is_approver) ||
    (decided.kind === "ready" && decided.data.is_approver);
  const pendingList = pending.kind === "ready" ? pending.data.requests : [];
  const decidedList = decided.kind === "ready" ? decided.data.requests : [];

  return (
    <div data-leave-view className="flex flex-col gap-4 max-sm:gap-3">
      {isApprover ? (
        <>
          <Section
            testId="waiting"
            title="Waiting for approval"
            count={pending.kind === "ready" ? pending.data.pending_count : 0}
            hint={
              superAdmin
                ? "Every leave request that hasn't been decided. As Super Admin you can approve any of them."
                : "Leave requests sent to you as their manager or team lead."
            }
          >
            {pending.kind === "loading" ? (
              <p className={cn("m-0 text-[13px]", MUTED)}>Loading…</p>
            ) : pending.kind === "error" ? (
              <p role="alert" className="m-0 text-[13px] text-red-400">
                {pending.message}
              </p>
            ) : pendingList.length === 0 ? (
              <p className={cn("m-0 text-[13px] italic", MUTED)}>
                Nothing waiting.
              </p>
            ) : (
              <QueueRows
                items={pendingList}
                decided={false}
                done={doneMsg}
                onDone={(id, res) => {
                  setDoneMsg((m) => ({ ...m, [id]: res }));
                  reload();
                }}
              />
            )}
          </Section>
          <Section testId="handled" title="Handled" hint="Last 30 days.">
            {decided.kind === "error" ? (
              <p role="alert" className="m-0 text-[13px] text-red-400">
                {decided.message}
              </p>
            ) : decidedList.length > 0 ? (
              <QueueRows
                items={decidedList}
                decided
                done={doneMsg}
                onDone={() => {}}
              />
            ) : (
              <p className={cn("m-0 text-[13px] italic", MUTED)}>
                {decided.kind === "loading" ? "Loading…" : "Nothing yet."}
              </p>
            )}
          </Section>
        </>
      ) : null}

      {/* My schedule 2A（Annie 2026-11-19）：自己的请假只在 My schedule；这个标签只给批假的人。 */}
      <p data-leave-own className={cn("m-0 px-1 text-[13px]", MUTED)}>
        Your own leave requests are on{" "}
        <PageLink
          href="/my-schedule"
          className="font-semibold text-sky-300 underline underline-offset-2"
        >
          My schedule
        </PageLink>
        .
      </p>

      <div className="px-1">
        <HowToUse
          dark
          title="How to use — Leave"
          items={[
            "This tab is for people who approve leave. To ask for your own leave, go to My schedule.",
            ...(isApprover
              ? [
                  "Waiting for approval lists the requests sent to you. Click Approve, or click Reject, type a reason if you want, and click Reject again. The person gets an email either way.",
                  SHIFT_BLOCKS_APPROVE
                    ? "A red line means the person already has a shift that day. Move the shift on the Schedule tab first, then approve."
                    : "A yellow line means the person already has a shift that day. You can still approve. The schedule does not change by itself, so move the shift on the Schedule tab.",
                  "If someone else decided first, the request moves to Handled with who decided.",
                ]
              : []),
          ]}
        />
      </div>
    </div>
  );
}
