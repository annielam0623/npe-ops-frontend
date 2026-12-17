"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { CenteredPage } from "@/components/ui/centered-page";
import { plex } from "@/components/ui/plex-font";
import { ErrorBanner } from "@/components/ui/panel";
import { HowToUse } from "@/components/ui/how-to-use";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchCurrentUser } from "@/lib/auth-api";
import {
  fetchOperationReport,
  fetchOperationReports,
  fetchReportAssignees,
  updateOperationReport,
} from "@/lib/daily-report-api";
import { usePageVisibility } from "@/lib/page-visibility";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { usePermissions } from "@/lib/staff-permissions";
import { cn } from "@/lib/utils";
import type {
  CurrentUser,
  OperationReport,
  OperationReportList,
  OperationReportPatch,
  OperationReportQuery,
  ReportAssignee,
  ReportCountType,
} from "@/types";

import { REPORT_TYPES, TYPE_LABEL } from "./config";
import { LOG_BUTTON_CLASS, savedFailure, savedMessage } from "./dor-section";
import { LogIncidentDialog } from "./log-incident-dialog";
import { ReportItem } from "./report-item";
import { useDorVisible } from "./use-dor-visible";
import { canEditReport, useReportEditor } from "./use-report-editor";
import { COUNT_LABEL, lunchLive, TypeCounts } from "./type-counts";
import { SelectMenu } from "@/components/ui/select-menu";

const PAGE_SIZE = 50;

type StatusFilter = "unresolved" | "resolved" | "all";
const STATUS_QUERY: Record<StatusFilter, string | undefined> = {
  unresolved: undefined, // 后端默认 open,in_progress
  resolved: "resolved",
  all: "open,in_progress,resolved",
};
const STATUS_TABS: [StatusFilter, string][] = [
  ["unresolved", "Unresolved"],
  ["resolved", "Resolved"],
  ["all", "All"],
];

const INPUT_CLASS =
  "rounded-lg border border-white/20 bg-black/[.28] px-2.5 py-1.5 text-[13px] text-[#f8fafc] placeholder:text-white/35 [color-scheme:dark]";

interface Filters {
  status: StatusFilter;
  type: "" | ReportCountType;
  followUp: string; // "" 任何人 / "none" 未分配 / 用户 id
  from: string;
  to: string;
  q: string;
}
const NO_FILTERS: Filters = {
  status: "unresolved",
  type: "",
  followUp: "",
  from: "",
  to: "",
  q: "",
};

function toQuery(f: Filters, offset: number): OperationReportQuery {
  return {
    status: STATUS_QUERY[f.status],
    type: f.type || undefined,
    follow_up_user_id: f.followUp
      ? f.followUp === "none"
        ? "none"
        : Number(f.followUp)
      : undefined,
    from: f.from || undefined,
    to: f.to || undefined,
    q: f.q.trim() || undefined,
    limit: PAGE_SIZE,
    offset,
  };
}

/** /daily-report：全部记录（含已解决）+ 筛选 + 改状态 / 跟进人。通知链接 ?id=12 会把那条置顶展开。 */
export function ReportsView() {
  const [me, setMe] = useState<CurrentUser | null>(null);
  const [fatal, setFatal] = useState<
    { kind: "forbidden" } | { kind: "error"; message: string } | null
  >(null);
  const redirectingRef = useRef(false);
  const onUnauthorized = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchCurrentUser(controller.signal)
      .then(setMe)
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else if (isStatus(error, 403)) setFatal({ kind: "forbidden" });
        else setFatal({ kind: "error", message: describeError(error) });
      });
    return () => controller.abort();
  }, [onUnauthorized]);

  return (
    <main className={cn(plex.className, "text-[#f8fafc]")}>
      <CenteredPage className="flex flex-col gap-3">
        <h1 className="db-title text-[18px]">Daily Operation Report</h1>
        {fatal?.kind === "forbidden" ? (
          <Notice>Staff access required.</Notice>
        ) : fatal ? (
          <ErrorBanner dark>
            Failed to load your account: {fatal.message}
          </ErrorBanner>
        ) : !me ? (
          <Notice>Loading…</Notice>
        ) : (
          <Gate me={me} onUnauthorized={onUnauthorized} />
        )}
      </CenteredPage>
    </main>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[18px] border border-white/10 bg-white/[.032] p-[22px] text-sm text-white/60">
      {children}
    </div>
  );
}

/** 板块没放给我（或开关接口读不到）：不请求 DOR 接口，只说还没开放。 */
function Gate({
  me,
  onUnauthorized,
}: {
  me: CurrentUser;
  onUnauthorized: () => void;
}) {
  const { state: visibility } = useDorVisible(onUnauthorized);
  if (visibility === "loading") return <Notice>Loading…</Notice>;
  if (visibility === "hidden") {
    return <Notice>This section is not available yet.</Notice>;
  }
  return (
    <>
      <Reports me={me} onUnauthorized={onUnauthorized} />
      <DorHowToUse />
    </>
  );
}

/**
 * G361 Q6 A：/daily-report 页最底的 How to use（默认折叠；No show 那几句是 preview UAhRhQfyGQYt2D8hWjHqZz ⑧ 的原文）。
 */
function DorHowToUse() {
  // Order story（Annie 2026-12-15「新块取代旧的 Evidence，动手」）：跟订单生命周期同一个开关，看得到这块的人才多这一句。
  const vis = usePageVisibility();
  const story = vis.loaded && vis.visible("order_lifecycle");
  return (
    <div className="mt-2">
      <HowToUse
        dark
        title="How to use — Daily Operation Report"
        items={[
          <>
            Click <b>+ Log an incident</b> to record a complaint, an accident,
            an emergency or a no show.
          </>,
          <>
            Click a count at the top (Complaint, Accident, Emergency, No show,
            Lunch) to see only that type. Click it again to see all.
          </>,
          <>
            For a <b>No show</b>, type the order # and pick the tour date. The
            product, pickup, driver, guide and vehicle fill in from Main
            manifest and Dispatch; you can change them.
          </>,
          <>
            Once you type an order #, <b>Earlier records</b> lists this
            order&rsquo;s past reports, ★ Notes and No show marks. Click one to
            see it.
          </>,
          <>
            Add every call, text, WhatsApp or email to the guest in the{" "}
            <b>Contact log</b>. Records can&rsquo;t be edited or deleted.
          </>,
          ...(story
            ? [
                <>
                  <b>Order story</b> shows the order&rsquo;s whole history, read
                  live from the order page: when it was booked and changed, what
                  was sent, the guest&rsquo;s reply, Day of tour marks and every
                  message, including the morning pickup chat. To reply to the
                  guest, open the order page.
                </>,
              ]
            : []),
          <>
            Choose the <b>Guest decision</b> and click Save. Declined or No
            reply needs a follow-up person and a date: that person gets a task
            in My tasks on that day. Accepted reschedule needs the new order #.
          </>,
          <>
            When the guest boards the rescheduled tour, the report shows{" "}
            <b>ready to close</b>. It never closes by itself: set Status to
            Resolved.
          </>,
          <>
            <b>Farm out</b> orders follow the same steps.
          </>,
          <>
            Marking No show in Morning Tracking logs a No show report for you.
          </>,
          // DOR Lunch（preview v11 第 5 节，含第二步：小票读份数、Outcome；要点照后端 b3 12-17）。
          <>
            A <b>Lunch</b> record compares the lunch totals Dispatch submitted
            on the Bus Manifest with what the guide confirmed. Red means
            different. When you add a receipt photo, the Turkey, Veggie and
            Roast Beef counts are read from it. If a count is wrong, change it
            and click Save. If it can&rsquo;t be read, click <b>Read again</b>{" "}
            or type the counts in. Don&rsquo;t add the same receipt twice; if
            one was added twice, set it to 0 0 0 and click Save. If the
            guide&rsquo;s count and the receipt are different, the record is
            marked red: write what was done in <b>Outcome</b> first, then set
            Status to Resolved. Lunch records can&rsquo;t be logged by hand.
          </>,
          <>
            Use <b>Updates</b> for anything else you do. Updates cannot be
            edited or deleted.
          </>,
        ]}
      />
    </div>
  );
}

type ListState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: OperationReportList };

function Reports({
  me,
  onUnauthorized,
}: {
  me: CurrentUser;
  onUnauthorized: () => void;
}) {
  // partner 只能看（Annie 2026-10-27「合作方只能看…不能改或者选任何功能」）：不改状态 / 跟进人，不 Log an incident。
  const partner = usePermissions().partnerView;
  // 能不能改按每一条判断（本人改自己的、report.edit 改所有人的，见 use-report-editor.ts）。
  const editor = useReportEditor(me);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  // 搜索框输入防抖：停一下再查，不是每个字符一次请求。
  const [search, setSearch] = useState("");
  const [state, setState] = useState<ListState>({ kind: "loading" });
  const [extra, setExtra] = useState<OperationReport[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [assignees, setAssignees] = useState<ReportAssignee[]>([]);
  const [linked, setLinked] = useState<OperationReport | null>(null);
  const [logging, setLogging] = useState(false);
  const [toast, setToast] = useState("");
  const [toastFailed, setToastFailed] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    const timer = setTimeout(
      () => setFilters((f) => (f.q === search ? f : { ...f, q: search })),
      300,
    );
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    setExtra([]);
    (async () => {
      try {
        const data = await fetchOperationReports(
          toQuery(filters, 0),
          controller.signal,
        );
        if (!controller.signal.aborted) setState({ kind: "ready", data });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else setState({ kind: "error", message: describeError(error) });
      }
    })();
    return () => controller.abort();
  }, [filters, reloadKey, onUnauthorized]);

  // 跟进人下拉：筛选和改跟进人都要用；拿不到就只有「任何人 / 未分配」。
  useEffect(() => {
    const controller = new AbortController();
    fetchReportAssignees(controller.signal)
      .then(setAssignees)
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  // 通知点进来的 ?id=12：单独取这条置顶展开（不一定在当前筛选结果里）。
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get("id");
    const id = raw ? Number(raw) : NaN;
    if (!Number.isInteger(id) || id <= 0) return;
    const controller = new AbortController();
    fetchOperationReport(id, controller.signal)
      .then((d) => setLinked(d.report))
      .catch(() => undefined);
    return () => controller.abort();
  }, [reloadKey]);

  async function loadMore() {
    if (state.kind !== "ready" || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await fetchOperationReports(
        toQuery(filters, state.data.items.length + extra.length),
      );
      setExtra((prev) => [...prev, ...next.items]);
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setToast(describeError(error));
    } finally {
      setLoadingMore(false);
    }
  }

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

  function setFilter<K extends keyof Filters>(key: K, value: Filters[K]) {
    setFilters((f) => ({ ...f, [key]: value }));
  }

  const data = state.kind === "ready" ? state.data : null;
  const items = data ? [...data.items, ...extra] : [];
  const linkedId = linked?.id;

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {data ? (
          // 点计数 = Type 下拉选这一类，两边同步（preview HHyFVSwTmWL2kREuXzFPnn 第 5 节 ④）。
          <TypeCounts
            counts={data.counts}
            selected={filters.type}
            onSelect={(next) => setFilter("type", next)}
            isSuperAdmin={!!me.is_superadmin}
            className="text-[12px]"
          />
        ) : null}
        <button
          type="button"
          hidden={partner}
          onClick={() => {
            setToast("");
            setToastFailed(null);
            setLogging(true);
          }}
          className={cn(LOG_BUTTON_CLASS, "ml-auto")}
        >
          + Log an incident
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Status filter" className="flex gap-1">
          {STATUS_TABS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={filters.status === key}
              onClick={() => setFilter("status", key)}
              className={cn(
                "rounded-md border px-3 py-1 text-[12.5px]",
                filters.status === key
                  ? "border-[#f8fafc] bg-[#f8fafc] font-semibold text-[#06101c]"
                  : "border-white/25 hover:bg-white/[.08]",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <SelectMenu
          aria-label="Type filter"
          value={String(filters.type)}
          options={[
            { value: "", label: "All types" },
            ...REPORT_TYPES.map((t) => ({
              value: String(t),
              label: String(TYPE_LABEL[t]),
            })),
            // Lunch：后端上线（counts 有 lunch 键）才出现，或正选着 Lunch 时留着。
            ...(lunchLive(data?.counts) || filters.type === "lunch"
              ? [{ value: "lunch", label: COUNT_LABEL.lunch }]
              : []),
          ]}
          onChange={(next) => setFilter("type", next as "" | ReportCountType)}
          className={INPUT_CLASS}
        />
        <SelectMenu
          aria-label="Follow-up filter"
          value={String(filters.followUp)}
          options={[
            { value: "", label: "Anyone" },
            { value: "none", label: "Not assigned" },
            ...assignees.map((u) => ({
              value: String(String(u.id)),
              label: String(u.display_name),
            })),
          ]}
          onChange={(next) => setFilter("followUp", next)}
          className={INPUT_CLASS}
        />
        <input
          type="date"
          aria-label="From date"
          value={filters.from}
          max={filters.to || undefined}
          onChange={(e) => setFilter("from", e.target.value)}
          className={INPUT_CLASS}
        />
        <input
          type="date"
          aria-label="To date"
          value={filters.to}
          min={filters.from || undefined}
          onChange={(e) => setFilter("to", e.target.value)}
          className={INPUT_CLASS}
        />
        <input
          type="search"
          aria-label="Search reports"
          placeholder="Search text or CHD#"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={cn(INPUT_CLASS, "min-w-[180px] flex-1")}
        />
      </div>

      <p role="status" className="min-h-[18px] text-[12.5px] text-[#86efac]">
        {toast}
        {toastFailed ? (
          <>
            {" "}
            <span data-dor-notify-failed className="text-[#f87171]">
              {toastFailed}
            </span>
          </>
        ) : null}
      </p>

      {linked ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          <ReportItem
            key={`${linked.id}-${linked.updated_at}`}
            report={linked}
            canEdit={canEditReport(linked, editor)}
            canAddUpdate={!editor.partner}
            assignees={assignees}
            defaultExpanded
            onPatch={handlePatch}
            isSuperAdmin={!!me.is_superadmin}
            onUnauthorized={onUnauthorized}
          />
        </ul>
      ) : null}

      {state.kind === "loading" ? (
        <Notice>Loading…</Notice>
      ) : state.kind === "error" ? (
        <ErrorBanner dark actionLabel="Retry" onAction={reload}>
          Failed to load reports: {state.message}
        </ErrorBanner>
      ) : items.length === 0 ? (
        <Notice>
          {filters.status === "unresolved" && !filters.q && !filters.type
            ? "No unresolved incidents."
            : "No reports match these filters."}
        </Notice>
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {items
              .filter((r) => r.id !== linkedId)
              .map((report) => (
                <ReportItem
                  key={report.id}
                  report={report}
                  canEdit={canEditReport(report, editor)}
                  canAddUpdate={!editor.partner}
                  assignees={assignees}
                  onPatch={handlePatch}
                  isSuperAdmin={!!me.is_superadmin}
                  onUnauthorized={onUnauthorized}
                />
              ))}
          </ul>
          <div className="flex items-center justify-between text-[12.5px] text-white/60">
            <span>
              Showing {items.length} of {data?.total}
            </span>
            {data && items.length < data.total ? (
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="rounded-md border border-white/25 px-3 py-1 text-[12.5px] text-[#f8fafc] hover:bg-white/[.08] disabled:opacity-60"
              >
                {loadingMore ? "Loading…" : "Show more"}
              </button>
            ) : null}
          </div>
        </>
      )}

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
    </>
  );
}
