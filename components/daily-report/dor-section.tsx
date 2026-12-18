"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import {
  fetchOperationReports,
  fetchReportAssignees,
  SERVER_EVENT_DATES,
  updateOperationReport,
} from "@/lib/daily-report-api";
import { laToday } from "@/lib/la-date";
import { cn } from "@/lib/utils";
import { setVisibleInterval } from "@/lib/visible-poll";
import { POLL_INTERVAL_MS } from "@/components/dashboard/config";
import { useTwoCardHeight } from "@/components/dashboard/messages-section";
import type {
  CurrentUser,
  OperationReport,
  OperationReportCreateResult,
  OperationReportList,
  OperationReportPatch,
  ReportAssignee,
  ReportCountType,
} from "@/types";

import { DOR_CHANGED_EVENT } from "./config";
import { LogIncidentDialog } from "./log-incident-dialog";
import { ReportItem } from "./report-item";
import { COUNT_LABEL, TypeCounts } from "./type-counts";
import { useDorVisible } from "./use-dor-visible";
import { canEditReport, useReportEditor } from "./use-report-editor";
import { VisibilityControl } from "@/components/ui/visibility-control";

export const LOG_BUTTON_CLASS =
  "rounded-[9px] border border-[#f8fafc] bg-[#f8fafc] px-[13px] py-1.5 text-[12.5px] font-bold text-[#06101c] hover:bg-[#e2e8f0]";

/** 保存后的一句话：通知总开关关着（skipped）就明说没通知，不显示成「已通知」。 */
export function savedMessage(result: OperationReportCreateResult): string {
  // duplicate:true 时 notification 是 null（同一个 client_token 再提交，不重复写库也不重复通知）。
  if (result.duplicate || !result.notification) return "Already saved.";
  const { skipped, sent, failed } = result.notification;
  if (skipped === "error") return "Saved. The notification could not be sent.";
  if (skipped) return "Saved. Notifications are off.";
  // 置顶 109：一个都没通知到（新后端 sent 空、failed 有人）不说「已通知」，红字那行列谁没收到。
  if (sent && sent.length === 0 && failed?.length) return "Saved.";
  // G361 N5：No show 不看总开关，Notice 发给此刻在班的人（没人在班 ⇒ Super Admin），不发邮件。
  if (result.report.report_type === "no_show")
    return result.notification.in_app > 0
      ? "Saved. The people on shift got a Notice."
      : "Saved.";
  return "Saved. People in charge notified.";
}

/**
 * 保存后红字那行（置顶 109，和发送页同一口径：发失败红字、列名字和原因）：
 * 「Could not notify: reservations@nationalparkexpress.com (Email could not be sent).」。没人失败 / 旧后端 = null。
 */
export function savedFailure(
  result: OperationReportCreateResult,
): string | null {
  const failed = result.duplicate ? [] : (result.notification?.failed ?? []);
  if (!failed.length) return null;
  return `Could not notify: ${failed.map((f) => `${f.name} (${f.error})`).join("; ")}.`;
}

/**
 * Dashboard「Daily operation report」块（Annie 2026-10-24 通过设计稿；2026-12-17 改成 DOR 总表 v9 2g / D20–D26）：
 * 列未处理的 + 今天团期的 No show，最新在上，露两张块内滚；当天有 No show 或今天有登记就展开，否则收起；每 60 秒刷新，
 * 新进来的自动展开；今天的团都过了出发 + 30 分钟就停刷新。
 * 右上「+ Log an incident」（白底深字，不是蓝色）。板块默认只 Super Admin 可见（visible_to_me），
 * 不可见时整块不画、也不请求 DOR 接口。
 */
export function DorSection({
  onUnauthorized,
  me,
  isSuperAdmin,
}: {
  onUnauthorized: () => void;
  /** 能不能改按每一条判断（本人改自己的、report.edit 改所有人的，见 use-report-editor.ts）。 */
  me: CurrentUser;
  isSuperAdmin: boolean;
}) {
  const { state, staffSees } = useDorVisible(onUnauthorized);
  if (state !== "visible") return null;
  return (
    <DorBlock
      onUnauthorized={onUnauthorized}
      me={me}
      // 只有 Super Admin 看得到「谁看得到」控件；员工看不到这块时（Super Admin 那边）画虚线框。
      isSuperAdmin={isSuperAdmin}
      hiddenFromStaff={isSuperAdmin && !staffSees}
    />
  );
}

/** 出发 + 30 分钟后 No show 就不用刷新了（Annie 2026-12-17「no show在巴士出发后半个小时就不需要刷新了。」）。 */
const STOP_AFTER_MS = 30 * 60_000;

/**
 * 今天的团是不是都过了「出发 + 30 分钟」（70 定的规则，B9）：today_departures 没有这个键（后端没上）或为 null（后端读不到）⇒ false，照刷；
 * 空对象（今天没有团）⇒ true；有一个团拿不到出发时间（null）⇒ false（算没出发）。
 */
export function allDeparted(
  departures: Record<string, string | null> | null | undefined,
  now: number,
): boolean {
  if (!departures) return false;
  return Object.values(departures).every((iso) => {
    if (!iso) return false;
    const at = Date.parse(iso);
    return !Number.isNaN(at) && now >= at + STOP_AFTER_MS;
  });
}

/**
 * 停刷新的原因（null = 照刷）。today_departures 是带时区偏移的 ISO，Date.parse 直接读。
 * 今天没有团（空对象）和都过点分开写那行字（b3 非阻断 ④）。
 */
export function stopReason(
  departures: Record<string, string | null> | null | undefined,
  now: number,
): "departed" | "no_tours" | null {
  if (!departures) return null;
  if (Object.keys(departures).length === 0) return "no_tours";
  return allDeparted(departures, now) ? "departed" : null;
}

function laDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : laToday(at);
}

type ListState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      data: OperationReportList;
      /** 块里列的：未处理的 + 今天（团期，LA）的 No show（任何状态），最新在上（D22）。 */
      items: OperationReport[];
      todayNoShows: number;
    };

/**
 * 一次拉取（D20–D23）：① 不带 status = 后端默认未处理，counts 也是未处理；② 今天团期的 No show（status=all，B1 date_by=event；
 * 后端没上 B1 时 from / to 按登记日，前端再按团期留今天的）。
 */
async function loadBlock(
  typeFilter: "" | ReportCountType,
  signal: AbortSignal,
): Promise<Extract<ListState, { kind: "ready" }>> {
  const today = laToday();
  const wantToday = !typeFilter || typeFilter === "no_show";
  const [data, todays] = await Promise.all([
    // date_by=event 只为让后端补客人名（subject_name 只在 date_by=event 时从订单补，接口文档 dor-summary-2026-12-17.md）；
    // 没带 from / to，过滤不变；顺序下面自己按登记时间排（D22），不靠后端。
    fetchOperationReports(
      {
        ...(typeFilter ? { type: typeFilter } : {}),
        ...(SERVER_EVENT_DATES ? { date_by: "event" as const } : {}),
      },
      signal,
    ),
    wantToday
      ? fetchOperationReports(
          {
            type: "no_show",
            status: "all",
            // B1 上 main 之前开关关着：不带 date_by，from / to 就是登记日今天（No show 是团当天或之后才登记的，
            // 今天团期的基本都在里面），下面再按团期留今天的；开了以后按团期取。
            ...(SERVER_EVENT_DATES ? { date_by: "event" as const } : {}),
            from: today,
            to: today,
            limit: 200,
          },
          signal,
        )
      : Promise.resolve(null),
  ]);
  const todayNs = (todays?.items ?? []).filter(
    (r) => (r.tour_date || r.details.tour_date) === today,
  );
  const byId = new Map<number, OperationReport>();
  for (const r of [...data.items, ...todayNs]) byId.set(r.id, r);
  const items = [...byId.values()].sort(
    (a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id,
  );
  return { kind: "ready", data, items, todayNoShows: todayNs.length };
}

function DorBlock({
  onUnauthorized,
  me,
  isSuperAdmin,
  hiddenFromStaff,
}: {
  onUnauthorized: () => void;
  me: CurrentUser;
  isSuperAdmin: boolean;
  /** 员工看不到（不是 Everyone）：黄色虚线边框，和别的实线板块区分开。 */
  hiddenFromStaff: boolean;
}) {
  const [state, setState] = useState<ListState>({ kind: "loading" });
  const editor = useReportEditor(me);
  const [assignees, setAssignees] = useState<ReportAssignee[]>([]);
  const [logging, setLogging] = useState(false);
  const [toast, setToast] = useState("");
  const [toastFailed, setToastFailed] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // 点顶上的计数筛选（只放页面里，不记住；存了某条重拉时保持）。
  const [typeFilter, setTypeFilter] = useState<"" | ReportCountType>("");
  // D20 / D24 / D25：进页面时今天有 No show（团期）或今天有登记的就展开，否则收起；不记住。
  const [collapsed, setCollapsed] = useState(true);
  // 这一页里见过的报告：刷新拿到之前没有的 = 新进来的 ⇒ 自动展开（D24，不做已读）。
  const seenRef = useRef<Set<number> | null>(null);
  // 刷新停了（D23 + Annie 12-17）：departed = 今天的团都过了出发 + 30 分钟；no_tours = 今天（LA）没有团。
  // 停着时每分钟只看一次 LA 日期（不发请求），换天就恢复 60 秒刷新（b3 BLOCKING-1）。
  const [stopped, setStopped] = useState<"departed" | "no_tours" | null>(
    null,
  );
  const departuresRef = useRef<
    Record<string, string | null> | null | undefined
  >(undefined);
  const dayRef = useRef(laToday());
  const listRef = useRef<HTMLUListElement>(null);

  const reload = useCallback(() => {
    setReloadKey((k) => k + 1);
    // 统计块的 Open reports 数跟着刷新。
    window.dispatchEvent(new Event(DOR_CHANGED_EVENT));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const next = await loadBlock(typeFilter, controller.signal);
        if (controller.signal.aborted) return;
        setState(next);
        departuresRef.current = next.data.today_departures;
        const why = stopReason(next.data.today_departures, Date.now());
        if (why) setStopped((s) => s ?? why);
        const today = laToday();
        if (seenRef.current === null) {
          seenRef.current = new Set(next.items.map((r) => r.id));
          setCollapsed(
            !(
              next.todayNoShows > 0 ||
              next.items.some((r) => laDay(r.created_at) === today)
            ),
          );
        } else {
          const seen = seenRef.current;
          const fresh = next.items.filter((r) => !seen.has(r.id));
          fresh.forEach((r) => seen.add(r.id));
          // 新进来的自动展开，就算有人刚点了 Collapse（D24）；最新的在最上面，滚回顶上让它露出来。
          if (fresh.length) {
            setCollapsed(false);
            listRef.current?.scrollTo?.({ top: 0 });
          }
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else setState({ kind: "error", message: describeError(error) });
      }
    })();
    return () => controller.abort();
  }, [reloadKey, typeFilter, onUnauthorized]);

  // D23：每 60 秒刷新（同 Messages / Notice，标签页在后台就停、回来马上刷一次）。
  // 停着时（都过了出发 + 30 分钟 / 今天没有团）：每分钟只看一次 LA 日期、不发请求；过了午夜（LA）就换 dayRef、
  // 清掉停止态，回到 60 秒刷新，并马上刷一次拿新一天的 today_departures（b3 BLOCKING-1）。
  useEffect(() => {
    if (stopped) {
      return setVisibleInterval(() => {
        const today = laToday();
        if (today === dayRef.current) return;
        dayRef.current = today;
        departuresRef.current = undefined;
        setStopped(null);
        setReloadKey((k) => k + 1);
      }, POLL_INTERVAL_MS);
    }
    return setVisibleInterval(() => {
      const today = laToday();
      if (today !== dayRef.current) {
        // 换天：昨天的出发时间不能拿来判断今天，先刷一次拿新的。
        dayRef.current = today;
        departuresRef.current = undefined;
        setReloadKey((k) => k + 1);
        return;
      }
      const why = stopReason(departuresRef.current, Date.now());
      if (why) {
        setStopped(why);
        return;
      }
      setReloadKey((k) => k + 1);
    }, POLL_INTERVAL_MS);
  }, [stopped]);

  // 跟进人下拉：能改哪一条（哪怕只是自己登记的）都要用；partner 不能改，不读。
  const editAny = !editor.partner;
  useEffect(() => {
    if (!editAny) return;
    const controller = new AbortController();
    fetchReportAssignees(controller.signal)
      .then(setAssignees)
      .catch(() => undefined);
    return () => controller.abort();
  }, [editAny]);

  async function handlePatch(
    id: number,
    patch: OperationReportPatch,
  ): Promise<string | null> {
    try {
      await updateOperationReport(id, patch);
      reload();
      return null;
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      return describeError(error);
    }
  }

  const ready = state.kind === "ready" ? state : null;
  const data = ready?.data ?? null;
  const items = ready?.items ?? [];
  const maxHeight = useTwoCardHeight(listRef, collapsed);

  return (
    <section
      aria-label="Daily Operation Report"
      data-staff-hidden={hiddenFromStaff || undefined}
      data-dor-collapsed={collapsed || undefined}
      className={cn(
        "db-section mb-[18px] rounded-[16px] border px-[18px] py-4",
        hiddenFromStaff
          ? "border-dashed border-[#fbbf24]/50"
          : "border-white/[.14]",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="db-title text-[18px]">Daily operation report</h2>
        {data ? (
          <TypeCounts
            counts={data.counts}
            selected={typeFilter}
            onSelect={setTypeFilter}
            isSuperAdmin={isSuperAdmin}
            // 手机上这排换到标题、按钮下面单独一行（preview 第 3 节）。
            className="text-[11.5px] max-sm:order-3 max-sm:basis-full"
          />
        ) : null}
        <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-2">
          {isSuperAdmin ? (
            <VisibilityControl
              pageKey="daily_operation_report"
              onUnauthorized={onUnauthorized}
            />
          ) : null}
          {/* D25：同 Messages 的「⌄ Collapse / › Show」，收起时标题行留着。 */}
          <button
            type="button"
            data-dor-toggle
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((c) => !c)}
            className="inline-flex items-center gap-1.5 rounded px-0.5 py-1 text-[13px] font-semibold text-[#38bdf8] hover:text-[#7dd3fc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38bdf8]"
          >
            <span
              aria-hidden
              className={cn("transition-transform", collapsed && "-rotate-90")}
            >
              ⌄
            </span>
            {collapsed ? "Show" : "Collapse"}
          </button>
          <button
            type="button"
            onClick={() => {
              setToast("");
              setToastFailed(null);
              setLogging(true);
            }}
            className={LOG_BUTTON_CLASS}
          >
            + Log an incident
          </button>
        </div>
      </div>

      {state.kind === "loading" ? (
        <p className="mt-2 text-[12.5px] text-white/60">Loading…</p>
      ) : state.kind === "error" ? (
        <p role="alert" className="mt-2 text-[12.5px] text-[#f87171]">
          Failed to load reports: {state.message}{" "}
          <button type="button" onClick={reload} className="underline">
            Retry
          </button>
        </p>
      ) : collapsed ? null : items.length === 0 ? (
        <p className="mt-2 text-[12.5px] text-white/60">
          {typeFilter
            ? `No unresolved ${COUNT_LABEL[typeFilter]} records.`
            : "No unresolved incidents."}
        </p>
      ) : (
        <>
          <p
            data-dor-line
            className="mt-0.5 mb-3 text-[12.5px] text-white/60"
          >
            {typeFilter ? (
              <>
                <b className="text-[#f8fafc]">{COUNT_LABEL[typeFilter]} only</b>{" "}
                ·{" "}
              </>
            ) : null}
            Newest first
            {ready?.todayNoShows
              ? " · today’s No shows (any status) and all unresolved reports"
              : ""}{" "}
            · {data?.total} unresolved
            {items.length > 2 ? " · 2 shown, scroll for the rest" : ""}
          </p>
          {/* D21：一次露两张，其余在块里上下滚（同 Messages）。 */}
          <ul
            ref={listRef}
            data-dor-list
            style={maxHeight ? { maxHeight } : undefined}
            className={cn(
              "m-0 flex list-none flex-col gap-2 p-0",
              maxHeight && "overflow-y-auto overscroll-contain pr-1",
            )}
          >
            {items.map((report) => (
              <ReportItem
                key={report.id}
                report={report}
                canEdit={canEditReport(report, editor)}
                canAddUpdate={!editor.partner}
                assignees={assignees}
                onPatch={handlePatch}
                isSuperAdmin={isSuperAdmin}
                onUnauthorized={onUnauthorized}
                compact
              />
            ))}
          </ul>
        </>
      )}

      {stopped ? (
        <p data-dor-refresh-stopped className="mt-2 text-[12px] text-white/45">
          {stopped === "no_tours"
            ? "Auto-refresh stopped · no tours today"
            : "Auto-refresh stopped · all buses departed over 30 min ago"}
        </p>
      ) : null}

      <div
        className={cn(
          "mt-2.5 flex flex-wrap justify-between gap-x-3 gap-y-1.5 text-[12.5px] text-white/60",
          collapsed && !toast && "hidden",
        )}
      >
        <span role="status" className="min-h-[18px] text-[#86efac]">
          {toast}
          {toastFailed ? (
            <>
              {" "}
              <span data-dor-notify-failed className="text-[#f87171]">
                {toastFailed}
              </span>
            </>
          ) : null}
        </span>
        <Link
          href="/daily-report"
          className={cn(
            "text-[#f8fafc] underline underline-offset-[3px]",
            collapsed && "hidden",
          )}
        >
          View reports →
        </Link>
      </div>

      {logging ? (
        <LogIncidentDialog
          onClose={() => setLogging(false)}
          onUnauthorized={onUnauthorized}
          onCreated={(result) => {
            setLogging(false);
            setToast(savedMessage(result));
            setToastFailed(savedFailure(result));
            reload();
          }}
        />
      ) : null}
    </section>
  );
}
