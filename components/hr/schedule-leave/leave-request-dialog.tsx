"use client";

import { useEffect, useId, useMemo, useState } from "react";

import { cleanNote } from "@/components/schedule/add-shift-dialog";
import { leaveTimeLabel, rejectLeaveRequest } from "@/lib/leave-api";
import {
  clock,
  clockRange,
  coverCandidates,
  coverNote,
  coverShiftType,
  datesBetween,
  dayLabel,
  deleteSlotGaps,
  hhmm,
  hourlyError,
  isHourly,
  mins,
  type Span,
} from "@/lib/schedule-leave";
import {
  approveLeaveWithChanges,
  fetchLeaveWouldGap,
  leaveCategoryLabel,
  leaveErrorText,
  type ApproveBody,
  type OverviewLeaveRequest,
} from "@/lib/schedule-leave-api";
import { laToday, weekStartYmd } from "@/lib/la-date";
import { fetchScheduleRange } from "@/lib/schedule-overview-api";
import { cn } from "@/lib/utils";
import { describeError, isStatus } from "@/lib/api-errors";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { ackableGapsOf } from "@/lib/schedule-gap-ack";
import { GapAckBox } from "@/components/schedule/gap-ack-dialog";
import { allowGapRulesOn } from "@/components/schedule/rules";
import { ApiError, type ScheduleGap } from "@/types";

import { compBalanceOf } from "@/lib/holiday-comp-api";

import { COMP_WHOLE_DAYS, compCheck, CompLine, useCompBalance } from "./comp-balance";
import {
  BTN_BLUE,
  BTN_PLAIN,
  ErrorBox,
  HalfHourSelect,
  HINT,
  INP,
  LABEL,
  LeaveDialogShell,
  MINI_TABLE,
  MINI_TD,
  MINI_TH,
  RED,
  shiftLabelOf,
  YELLOW,
  type LeaveDialogData,
} from "./ui";

/** 下拉里「Not needed」的值：照后端原有的 {slot_id, action:"delete"} 发（界面上不出 delete 字样）。 */
const NOT_NEEDED = "delete";

const ROUTE_TEXT: Record<string, string> = {
  manager: "You are their manager",
  team_lead: "You are their team lead",
  super_admin: "You are Super Admin",
};

/** 黄框对哪一份批法有效：不算给员工的备注（改备注不影响空档）。 */
function ackKey(body: ApproveBody): string {
  return JSON.stringify({ ...body, note: undefined });
}

/** 409 already_decided：后端套两层 {detail: {detail, code, request}}；老 mock 是一层。 */
function isAlreadyDecided(e: unknown): boolean {
  if (!(e instanceof ApiError) || e.status !== 409) return false;
  const body = e.body as { code?: unknown; detail?: { code?: unknown } } | null;
  return (
    body?.code === "already_decided" ||
    (typeof body?.detail === "object" && body.detail?.code === "already_decided")
  );
}

function spansText(spans: Span[]): string {
  return spans.map((s) => clockRange(hhmm(s.start), hhmm(s.end))).join(", ");
}

function describe(
  kindLabel: string,
  from: string,
  to: string,
  start: string | null,
  end: string | null,
): string {
  const days =
    from === to ? dayLabel(from) : `${dayLabel(from)} – ${dayLabel(to)}`;
  return start && end
    ? `${days} ${clockRange(start, end)} (${kindLabel})`
    : `${days} (${kindLabel})`;
}

interface LeaveRequestDialogProps {
  data: LeaveDialogData;
  request: OverviewLeaveRequest;
  /** 批 / 驳回成功：总览重新读 range。 */
  onDone: (result: "approved" | "rejected") => void;
  /**
   * Approve / Reject 失败（2026-12-20 Veronica 那条：页面开着没刷新，员工已撤回 ⇒ 409）：红框照后端原话，同时让总览重读，
   * 过时的那条从列表里消失 / 显示真实状态。不关框。
   */
  onStale?: () => void;
  onClose: () => void;
}

/**
 * 批 / 驳回 / 调整请假（总览页顶「Leave requests」点开；只能批假的人看到的也是这个框，N3 A）。点了就存（同现在 leave-view）。
 * - Q11 A：批之前可以改类别、日期、时段，改了出黄框，员工收到的通知写改过的内容（approve.adjust）。
 * - 按天（Q1 A）：那几天的班逐个「Give to」别人或选「Not needed」（approve.shifts，Not needed = action delete），每个都处理了才能批。
 *   Not needed 已发布 / 没发布的周都给（Annie 2026-12-14「你在选项里加一个，不需要填班的选项」「可以，删掉就行」，「动手」）：
 *   留在名下的班会算上班，所以照旧发 delete；留空档出红框：草稿周进 Gaps；已发布周 Allow gaps 的日子照批、走 Got it；
 *   已发布周其余日子只提示（空档只听后端，后端 12-14 定 A）：Approve 照能按，后端拦就 409 原话出底部红框。
 *   文字照 preview https://claude.ai/artifact/4cFMY8PbqJZS7tsf6itoQi 。
 * - 按小时（Q2 A）：已发布的周里会空出时段 ⇒ 必须选谁顶上（approve.cover），没选 Approve 是灰的；草稿周不用选，空档进 Gaps。
 * 后端是同一个事务，任一不成整条不批；400 / 409 原话放红框。
 */
export function LeaveRequestDialog({
  data,
  request: req,
  onDone,
  onStale,
  onClose,
}: LeaveRequestDialogProps) {
  const titleId = useId();
  const name = req.employee_name;
  const emp = req.employee_id ?? -1;
  const origHourly = isHourly(req);
  const [kind, setKind] = useState(req.kind);
  const [hours, setHours] = useState(origHourly);
  const [from, setFrom] = useState(req.date_from);
  const [to, setTo] = useState(req.date_to);
  const [start, setStart] = useState(req.start_time ?? "09:00");
  const [end, setEnd] = useState(req.end_time ?? "11:00");
  const [give, setGive] = useState<Record<number, string>>({});
  const [cover, setCover] = useState<string>("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 后端 409 already_decided（别人批了 / 员工撤回了）⇒ 这条已经不能批，底部只留 Close。 */
  const [decided, setDecided] = useState(false);
  /**
   * 能不能批：后端 can_decide（decided 列表里不是 pending 的为 false）；没这个字段 ⇒ 照旧，只要还是 pending（或没 status）就能批。
   */
  const canDecide =
    !decided && (req.can_decide ?? (!req.status || req.status === "pending"));
  // 红框在可滚动的框体最下面：班多的时候（按天、好几天）不滚就看不见，像「按了没反应」⇒ 出错时滚到它。
  useEffect(() => {
    if (error)
      document
        .getElementById(`${titleId}-error`)
        ?.scrollIntoView({ block: "nearest" });
  }, [error, titleId]);
  /** 12-10 Allow gaps：批的时候后端说空档全在 Allow gaps 的日子里（acknowledgeable）⇒ 黄框 + Got it（preview ⑥）。 */
  const [ackState, setAckGaps] = useState<{ key: string; gaps: ScheduleGap[] } | null>(null);
  const label = (k: string) => shiftLabelOf(data.shiftTypes, k);
  const kindLabel = (k: string) =>
    k === req.kind && req.kind_label
      ? req.kind_label
      : leaveCategoryLabel(data.categories, k);

  const effTo = hours ? from : to;
  const adjusted =
    kind !== req.kind ||
    from !== req.date_from ||
    effTo !== req.date_to ||
    hours !== origHourly ||
    (hours && (start !== req.start_time || end !== req.end_time));
  const dates = datesBetween(from, effTo);
  /*
   * 日期挪到页面没读的周（fe 11-26）：那周发布没有，用 GET range?from=<周日>&weeks=1 只读查（range 不建周，
   * 只能批假的人也能读）；查到之前 Approve 灰、不加字。查不到就把后端原话放红框。
   */
  const [weekSt, setWeekSt] = useState<Record<string, "draft" | "published">>({});
  const [weekErr, setWeekErr] = useState<{ key: string; text: string } | null>(null);
  const statusOf = (d: string) => data.weekStatusOf(d) ?? weekSt[weekStartYmd(d)] ?? null;
  const unknownWeeks = [
    ...new Set(dates.filter((d) => statusOf(d) === null).map((d) => weekStartYmd(d))),
  ].sort();
  const unknownKey = unknownWeeks.join(",");
  useEffect(() => {
    if (!unknownKey) return;
    const ac = new AbortController();
    (async () => {
      try {
        for (const w of unknownKey.split(",")) {
          const r = await fetchScheduleRange(w, 1, ac.signal, data.section);
          if (ac.signal.aborted) return;
          const st = r.weeks_info[0]?.status === "published" ? "published" : "draft";
          setWeekSt((m) => ({ ...m, [w]: st }));
        }
      } catch (e) {
        if (ac.signal.aborted) return;
        if (isStatus(e, 401)) {
          window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
          return;
        }
        setWeekErr({ key: unknownKey, text: leaveErrorText(e, describeError(e)) });
      }
    })();
    return () => ac.abort();
  }, [unknownKey, data.section]);
  const weekErrText = unknownKey && weekErr?.key === unknownKey ? weekErr.text : null;
  const statusPending = unknownWeeks.length > 0 && !weekErrText;
  const published = dates.some((d) => statusOf(d) === "published");
  // 这条假自己还没批，不在 timeOff 里；算空档时把这个人这几天别的假也排除（一人一天一条）。
  const otherOff = data.timeOff;

  /* ── 按天：那几天的班 ── */
  const daySlots = useMemo(
    () =>
      hours
        ? []
        : data.slots
            .filter((s) => s.employee_id === emp && dates.includes(s.date))
            .sort(
              (a, b) =>
                a.date.localeCompare(b.date) ||
                a.start_time.localeCompare(b.start_time),
            ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hours, data.slots, emp, from, effTo],
  );

  /* ── 按小时：会空出来的时段 ── */
  const hourErr = hours ? hourlyError(start, end) : null;
  /*
   * 空档只听后端（后端 86，同发布周空档一套算法 _new_gaps；前端不另算）：
   * 时间没改 ⇒ 请求行上的 would_gap；改了日期 / 时段 ⇒ GET leave-requests/{id}/would-gap（停手 300ms 再问，只认最后一次）。
   * 没问到之前 Approve 是灰的（不加新字）；400 / 409 原话放原来的红框。
   */
  const timeChanged =
    hours &&
    (!origHourly ||
      from !== req.date_from ||
      start !== req.start_time ||
      end !== req.end_time);
  const askKey = hours && !hourErr && timeChanged ? `${from}|${start}|${end}` : null;
  const [asked, setAsked] = useState<{ key: string; gaps: ScheduleGap[] } | null>(null);
  const [gapErr, setGapErr] = useState<{ key: string; text: string } | null>(null);
  useEffect(() => {
    if (!askKey) return;
    const ac = new AbortController();
    const t = setTimeout(() => {
      fetchLeaveWouldGap(req.id, { date: from, start_time: start, end_time: end }, ac.signal)
        .then((g) => {
          if (ac.signal.aborted) return;
          setGapErr(null);
          setAsked({ key: askKey, gaps: g });
        })
        .catch((e: unknown) => {
          if (ac.signal.aborted) return;
          if (isStatus(e, 401)) {
            window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
            return;
          }
          setGapErr({ key: askKey, text: leaveErrorText(e, describeError(e)) });
        });
    }, 300);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askKey, req.id]);
  const gapRows: ScheduleGap[] | null =
    !hours || hourErr
      ? []
      : !timeChanged
        ? (req.would_gap ?? [])
        : asked?.key === askKey
          ? asked.gaps
          : null;
  const gapPending = gapRows === null;
  const gapError = askKey && gapErr?.key === askKey ? gapErr.text : null;
  const gaps: Span[] = (gapRows ?? [])
    .map((g) => ({
      start: mins(g.start_time) ?? 0,
      end: mins(g.end_time) ?? 0,
    }))
    .filter((g) => g.end > g.start);
  const needCover = hours && published && gaps.length > 0;
  const coverList = useMemo(
    () =>
      needCover
        ? coverCandidates(
            from,
            start,
            end,
            emp,
            data.employees,
            data.slots,
            otherOff,
            label,
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [needCover, from, start, end, emp, data],
  );
  const coverType = coverShiftType(emp, from, start, end, data.slots, "mid");
  const hourShifts = hours
    ? data.slots.filter((s) => s.employee_id === emp && s.date === from)
    : [];

  /* ── 能不能批 ── */
  const multiDayHours = hours && to !== from && to !== req.date_to;
  const unhandled = daySlots.filter((s) => !give[s.id]);
  /*
   * Not needed 留空档（前端 deleteSlotGaps 估，过去的日子不算，同 11-27）：
   * draft = 草稿周进 Gaps；allow = 已发布周、那天在 Allow gaps 规则里（照批，后端回 acknowledgeable ⇒ Got it）；
   * blocked = 已发布周其余日子 ⇒ 只是提示（前端估的不算数：Working hours、假日、当天已过的时段前端不知道），
   *   Approve 照能按；后端真拦 ⇒ 409 原话出底部红框（后端 12-14 选 A：空档只听后端）。
   */
  const notNeededGaps = daySlots
    .filter((s) => give[s.id] === NOT_NEEDED && s.date >= laToday())
    .map((s) => ({
      slot: s,
      left: deleteSlotGaps(s, data.employees, data.slots, otherOff),
      mode:
        statusOf(s.date) !== "published"
          ? ("draft" as const)
          : allowGapRulesOn(data.rules, s.date).length
            ? ("allow" as const)
            : ("blocked" as const),
    }))
    .filter((g) => g.left.length > 0);
  // 12-10 Allow gaps：那天在 Allow gaps 规则里 ⇒ 顶班可选可不选；不选就照批，后端回 acknowledgeable ⇒ 黄框 Got it。
  const coverOptional = needCover && allowGapRulesOn(data.rules, from).length > 0;
  const coverOk =
    !needCover ||
    (coverOptional && !cover) ||
    coverList.some((c) => String(c.id) === cover && !c.blocked);
  const rangeErr =
    !hours && (to < from || dates.length === 0)
      ? "Pick an end date on or after the start date (at most 31 days)."
      : null;
  // G429：调休类别 ⇒ 只按整天、查额度。队列里调休申请带 comp_balance（available 已扣了这一张）；改成调休的就读一次。
  const isComp = !!data.compKind && kind === data.compKind;
  const fetched = useCompBalance(emp, isComp && !req.comp_balance ? data.compKind : null);
  const balance = compBalanceOf(req.comp_balance) ?? fetched;
  const origDays = data.compKind && req.kind === data.compKind ? datesBetween(req.date_from, req.date_to).length : 0;
  const comp =
    isComp && balance?.eligible
      ? compCheck(balance, name, balance.available + origDays, hours ? 0 : dates.length)
      : null;
  const blockText = (isComp && hours ? COMP_WHOLE_DAYS : null) ?? hourErr ?? rangeErr ?? comp?.over ?? null;
  // 12-10 Allow gaps：黄框只对出它的那一份 body 有效（改了日期 / 时间 / 类型 / 班怎么处理就收起，回到 Approve）。
  const ackGaps =
    ackState && ackState.key === ackKey(bodyOf()) ? ackState.gaps : null;
  const canApprove =
    canDecide &&
    !ackGaps &&
    !busy &&
    !blockText &&
    !multiDayHours &&
    !gapPending &&
    !gapError &&
    !statusPending &&
    !weekErrText &&
    unhandled.length === 0 &&
    coverOk;

  function bodyOf(): ApproveBody {
    const body: ApproveBody = {};
    if (adjusted)
      body.adjust = {
        date_from: from,
        date_to: effTo,
        kind,
        start_time: hours ? start : null,
        end_time: hours ? end : null,
      };
    if (daySlots.length)
      body.shifts = daySlots.map((s) =>
        give[s.id] === NOT_NEEDED
          ? { slot_id: s.id, action: "delete" as const }
          : {
              slot_id: s.id,
              action: "give" as const,
              employee_id: Number(give[s.id]),
            },
      );
    if (needCover && cover) body.cover = { employee_id: Number(cover) };
    if (note.trim()) body.note = note.trim();
    return body;
  }

  /**
   * ack = 按的是黄框里的 Got it（12-10 Allow gaps，preview ⑥）：同一个 body 加 ack_gaps=true 再批一次。
   * 后端回 409 coverage_gap + acknowledgeable: true ⇒ 出黄框（不是红框），Approve 灰掉；改了别的（body 变了）黄框收起。
   */
  async function approve(ack = false) {
    if (ack ? !ackGaps || busy : !canApprove) return;
    const body = bodyOf();
    setBusy("approve");
    setError(null);
    try {
      await approveLeaveWithChanges(req.id, body, ack);
      onDone("approved");
    } catch (e) {
      const a = ack ? null : ackableGapsOf(e);
      if (a) {
        setAckGaps({ key: ackKey(body), gaps: a.gaps });
      } else {
        setAckGaps(null);
        failed(e, "Couldn't approve. Nothing was changed.");
      }
    } finally {
      setBusy(null);
    }
  }

  /** 批 / 驳回失败：后端原话进红框（滚到看得见），409 已处理 ⇒ 不能再批；都让总览重读列表。 */
  function failed(e: unknown, fallback: string) {
    if (isStatus(e, 401)) {
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
      return;
    }
    setError(leaveErrorText(e, fallback));
    if (isAlreadyDecided(e)) setDecided(true);
    onStale?.();
  }

  async function reject() {
    if (busy || !canDecide) return;
    setBusy("reject");
    setError(null);
    try {
      await rejectLeaveRequest(req.id, note.trim() || null);
      onDone("rejected");
    } catch (e) {
      failed(e, "Couldn't reject. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const activeCats = data.categories.filter(
    (c) => c.key === req.kind || (c.is_active && !data.hiddenKinds?.includes(c.key)),
  );
  // 按钮字跟着选法（preview）：只数给了人的班——0 个 ⇒ Approve；1 个 ⇒ Move 1 shift and approve；N 个 ⇒ Move N shifts and approve。
  const given = daySlots.filter((s) => give[s.id] && give[s.id] !== NOT_NEEDED).length;
  const approveText = given
    ? `Move ${given} shift${given === 1 ? "" : "s"} and approve`
    : "Approve";
  const askedBits = [
    `Asked ${leaveTimeLabel(req.created_at).replace(/,? \d+:\d+ [AP]M$/, "")}`,
    req.route ? ROUTE_TEXT[req.route] : null,
    req.note ? `“${req.note}”` : null,
  ].filter(Boolean);

  return (
    <LeaveDialogShell
      titleId={titleId}
      title={`Leave request · ${name}`}
      onClose={onClose}
      busy={!!busy}
      footer={
        !canDecide ? (
          <button
            type="button"
            data-leave-close
            className={BTN_PLAIN}
            onClick={onClose}
          >
            Close
          </button>
        ) : (
          <>
            <button
              type="button"
              data-leave-reject
              className={BTN_PLAIN}
              disabled={!!busy}
              onClick={reject}
            >
              {busy === "reject" ? "Rejecting…" : "Reject"}
            </button>
            <button
              type="button"
              data-leave-approve
              className={BTN_BLUE}
              disabled={!canApprove}
              title={
                needCover && !coverOk
                  ? `Pick who covers ${spansText(gaps)} first`
                  : unhandled.length
                    ? "Choose what happens to each shift first"
                    : undefined
              }
              onClick={() => void approve()}
            >
              {busy === "approve" && !ackGaps ? "Approving…" : approveText}
            </button>
          </>
        )
      }
    >
      <div className="text-[12.5px] text-[#475569]">
        {askedBits.join(" · ")}
        {published ? (
          <>
            {" · "}
            <b>This week is published</b>
          </>
        ) : null}
      </div>
      {req.can_decide === false ? (
        <div className={HINT}>
          You can see this request but can&apos;t decide it
          {req.approver_names?.length
            ? ` — it went to ${req.approver_names.join(", ")}`
            : ""}
          .
        </div>
      ) : null}

      <div className="grid gap-[3px]">
        <label className={LABEL} htmlFor={`${titleId}-type`}>
          Type
        </label>
        <select
          id={`${titleId}-type`}
          className={INP}
          value={kind}
          disabled={!canDecide}
          onChange={(e) => {
            setKind(e.target.value);
            if (data.compKind && e.target.value === data.compKind && hours) {
              setHours(false);
            }
          }}
        >
          {activeCats.map((c) => (
            <option key={c.key} value={c.key}>
              {kindLabel(c.key)}
            </option>
          ))}
        </select>
      </div>
      {comp ? <CompLine text={comp.line} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-[12.5px]">
          <input
            type="radio"
            name={`${titleId}-dur`}
            checked={!hours}
            disabled={!canDecide}
            onChange={() => setHours(false)}
          />{" "}
          All day
        </label>
        <label
          className="flex items-center gap-1 text-[12.5px]"
          title={isComp ? COMP_WHOLE_DAYS : undefined}
          data-leave-hours-label
        >
          <input
            type="radio"
            name={`${titleId}-dur`}
            checked={hours}
            disabled={!canDecide || isComp}
            onChange={() => {
              setHours(true);
              setTo(from);
            }}
          />{" "}
          Hours
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="date"
          aria-label={hours ? "Date" : "From"}
          className={cn(INP, "w-[150px]")}
          value={from}
          disabled={!canDecide}
          onChange={(e) => {
            const v = e.target.value;
            if (!v) return;
            setFrom(v);
            if (hours || to < v) setTo(v);
          }}
        />
        {hours ? (
          <>
            <HalfHourSelect
              value={start}
              onChange={setStart}
              ariaLabel="From"
            />
            –
            <HalfHourSelect
              value={end}
              onChange={setEnd}
              ariaLabel="To"
              min={start}
            />
          </>
        ) : (
          <>
            –
            <input
              type="date"
              aria-label="To"
              className={cn(INP, "w-[150px]")}
              value={to}
              min={from}
              disabled={!canDecide}
              onChange={(e) => e.target.value && setTo(e.target.value)}
            />
          </>
        )}
      </div>
      {adjusted ? (
        <div className={YELLOW} data-adjusted>
          Changed from{" "}
          {describe(
            kindLabel(req.kind),
            req.date_from,
            req.date_to,
            req.start_time ?? null,
            req.end_time ?? null,
          )}
          . {name} will be told the leave was approved as{" "}
          <b>
            {describe(
              kindLabel(kind),
              from,
              effTo,
              hours ? start : null,
              hours ? end : null,
            )}
          </b>
          .
        </div>
      ) : null}

      {/* ── 按天：逐个班处理（Q1 A） ── */}
      {!hours && daySlots.length ? (
        <>
          <div className={YELLOW}>
            {name} has {daySlots.length} shift{daySlots.length === 1 ? "" : "s"}{" "}
            on {daySlots.length === 1 ? "this day" : "these days"}. Give
            each one to someone, or choose Not needed if nobody has to work
            it, then approve.
          </div>
          <table className={MINI_TABLE}>
            <thead>
              <tr>
                <th className={MINI_TH}>Day</th>
                <th className={MINI_TH}>Shift</th>
                <th className={MINI_TH}>Give to</th>
              </tr>
            </thead>
            <tbody>
              {daySlots.map((s) => {
                const opts = coverCandidates(
                  s.date,
                  s.start_time,
                  s.end_time,
                  emp,
                  data.employees,
                  data.slots,
                  otherOff,
                  label,
                );
                return (
                  <tr key={s.id} data-move-slot={s.id}>
                    <td className={MINI_TD}>{dayLabel(s.date)}</td>
                    <td className={MINI_TD}>
                      {label(s.shift_type)} {clock(s.start_time)} –{" "}
                      {clock(s.end_time)}
                    </td>
                    <td className={MINI_TD}>
                      <select
                        aria-label={`Give ${dayLabel(s.date)} ${label(s.shift_type)} to`}
                        className={cn(INP, "w-full")}
                        value={give[s.id] ?? ""}
                        disabled={!canDecide}
                        onChange={(e) =>
                          setGive((g) => ({ ...g, [s.id]: e.target.value }))
                        }
                      >
                        <option value="">Choose…</option>
                        <option value={NOT_NEEDED}>Not needed</option>
                        {opts.map((c) => (
                          <option
                            key={c.id}
                            value={String(c.id)}
                            disabled={!!c.blocked}
                          >
                            {c.blocked ? `${c.name} — ${c.blocked}` : c.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {notNeededGaps.map(({ slot: s, left, mode }) => (
            <div key={s.id} className={RED} data-delete-gap={s.id}>
              {dayLabel(s.date)}: with the {label(s.shift_type)} shift not
              needed, {spansText(left)} has nobody on.{" "}
              {mode === "draft"
                ? "It shows under Gaps after you approve."
                : mode === "allow"
                  ? "This day is in an Allow gaps rule: approve, then press Got it."
                  : "This week is published: if nobody else is on then, approving will be refused — give this shift to someone instead."}
            </div>
          ))}
        </>
      ) : null}

      {/* ── 按小时：那天的班 + 顶班（Q2 A） ── */}
      {hours && !hourErr ? (
        <>
          {hourShifts.length ? (
            <div className="text-[12.5px]">
              That day:{" "}
              <b>
                {hourShifts
                  .map(
                    (s) =>
                      `${label(s.shift_type)} ${clock(s.start_time)} – ${clock(s.end_time)}`,
                  )
                  .join(", ")}
              </b>
              . The shift stays; {clockRange(start, end)} shows as leave under
              it.
            </div>
          ) : (
            <div className="text-[12.5px]">
              No shift that day. Nobody needs to cover.
            </div>
          )}
          {gaps.length && needCover ? (
            <>
              {coverOptional ? (
                <div className={YELLOW} data-need-cover data-cover-optional>
                  This week is published. Nobody else is on {spansText(gaps)}.
                  This day is in an Allow gaps rule: pick who covers it, or
                  approve without cover and press Got it.
                </div>
              ) : (
                <div className={RED} data-need-cover>
                  This week is published. Nobody else is on {spansText(gaps)},
                  so pick who covers it before you approve.
                </div>
              )}
              <div className="grid gap-[3px]">
                <label className={LABEL} htmlFor={`${titleId}-cover`}>
                  Who covers {clockRange(start, end)}
                </label>
                <select
                  id={`${titleId}-cover`}
                  data-cover-select
                  className={INP}
                  value={cover}
                  disabled={!canDecide}
                  onChange={(e) => setCover(e.target.value)}
                >
                  <option value="">
                    {coverOptional ? "No cover" : "Pick someone"}
                  </option>
                  {coverList.map((c) => (
                    <option
                      key={c.id}
                      value={String(c.id)}
                      disabled={!!c.blocked}
                    >
                      {c.blocked
                        ? `${c.name} — ${c.blocked}`
                        : `${c.name} · ${c.thatDay}`}
                    </option>
                  ))}
                </select>
              </div>
              <div className={HINT}>
                Adds{" "}
                <b>
                  {label(coverType)} {clockRange(start, end)}
                </b>{" "}
                for the person you pick, note <b>“{coverNote(name)}”</b>, in the
                same step. Then use Send to confirm on the week bar so they get
                the change.
              </div>
            </>
          ) : gaps.length ? (
            <div className={YELLOW} data-draft-gap>
              This leaves {spansText(gaps)} with nobody on. The week is a draft,
              so you can approve now; the gap shows under Gaps until someone
              fills it.
            </div>
          ) : null}
        </>
      ) : null}

      {!canDecide ? null : (
        <div className="grid gap-[3px]">
          <label className={LABEL} htmlFor={`${titleId}-note`}>
            Note to {name} (optional)
          </label>
          <input
            id={`${titleId}-note`}
            className={INP}
            maxLength={120}
            value={note}
            onChange={(e) => setNote(cleanNote(e.target.value))}
          />
        </div>
      )}
      {ackGaps ? (
        <GapAckBox
          gaps={ackGaps}
          rules={data.rules}
          busy={busy === "approve"}
          onGotIt={() => void approve(true)}
        />
      ) : null}
      <ErrorBox
        id={`${titleId}-error`}
        text={
          error ??
          blockText ??
          (multiDayHours ? "Leave by the hour is for one day only." : null) ??
          gapError ??
          weekErrText
        }
      />
    </LeaveDialogShell>
  );
}
