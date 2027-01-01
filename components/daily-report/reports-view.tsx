"use client";

import { DEEP_PILL } from "@/components/ui/buttons";
import { useCallback, useEffect, useRef, useState } from "react";

import { CenteredPage } from "@/components/ui/centered-page";
import { plex } from "@/components/ui/plex-font";
import { ErrorBanner } from "@/components/ui/panel";
import { HowToUse } from "@/components/ui/how-to-use";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchCurrentUser } from "@/lib/auth-api";
import {
  fetchAllOperationReports,
  fetchOperationReport,
  fetchOperationReports,
  fetchReportAssignees,
  SERVER_EVENT_DATES,
  updateOperationReport,
} from "@/lib/daily-report-api";
import { usePageVisibility } from "@/lib/page-visibility";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { usePermissions } from "@/lib/staff-permissions";
import { useIsPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import type {
  CurrentUser,
  OperationReport,
  OperationReportCounts,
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
import { PhoneMore } from "@/components/ui/phone";
import {
  buildSummaryRows,
  SummaryHeading,
  SummaryTable,
  summaryAvailable,
  tourOptions,
} from "./summary-table";
import { LunchSummary, type LunchRenderOptions } from "./lunch-summary";
import type { LunchRangeCounts, LunchRangeGroup } from "@/lib/dor-lunch-api";

const PAGE_SIZE = 50;

type StatusFilter = "unresolved" | "resolved" | "all";
const STATUS_QUERY: Record<StatusFilter, string | undefined> = {
  unresolved: undefined, // 后端默认 open,in_progress
  resolved: "resolved",
  // 带上 waiting_reschedule（以前漏了：All 看不到「Waiting for rescheduled tour」的 No show）。
  all: "open,in_progress,waiting_reschedule,resolved",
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
// 一打开就是全部类型的总表（Annie 2026-12-21「Daily Operation Report 总表 动手」，preview BFsCC3hXKgDPk7UajAvzLJ E1）：状态默认 All。
const NO_FILTERS: Filters = {
  status: "all",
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
          // preview BFsCC3hXKgDPk7UajAvzLJ 第 6 节原文（Annie 2026-12-21「Daily Operation Report 总表 动手」）。
          <>
            The page opens on a summary table of all reports by date and tour.
            Each line starts with its type. The date is the tour date for a No
            show or Lunch, the day it happened for an Accident, and the day it
            was logged for a Complaint or Emergency. The counts at the top show
            unresolved reports only; the table shows all reports — use
            Unresolved / Resolved to narrow it. Click a count (Complaint,
            Accident, Emergency, No show, Lunch) to see only that type, and
            click it again to see all types. Click an order # to open Order
            details in a new tab, or Details to open the report here. Click{" "}
            <b>List view</b> to see one card per report, newest first.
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
            {/* dor-noshow-lunch：三选一必选（Annie 2026-12-22 选 A）。 */}
            Choose the <b>Guest decision</b> and click Save. A No show
            can&rsquo;t be set to Resolved until one is saved. Declined or No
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
          // G477 DOR Lunch v1.3（preview LBDQUQ7QB9o3qMs8S3qMBM 第 9 节「改成」原文，Annie 12-24 Q1 A / Q2 A / Q3 C / Q4 A）；
          // G477 v1.4 两块单独（Annie 12-25；后端 9d594e93）：五句照前端主窗口转来的原文（Each bus has two lunch counts… /
          // Guide count… / Each count keeps… / The receipt is checked… / Guide did not confirm…）。
          <>
            Click <b>Lunch</b> at the top to see lunch by tour date, like No
            show. Every bus with lunch has a line, from Dec 17, 2026 to today,
            made from the Bus Manifest. Tomorrow&rsquo;s buses are listed at the
            top. Use the status, tour, date and search filters as for other
            reports. <b>Guests</b> is the guests&rsquo; lunch count on the Bus
            Manifest now (No show not counted). <b>Staff meals</b> are free
            meals for the bus driver and guide, one line per person: two lines
            for a driver and a guide, one for a driver/guide, from Dispatch.
            Pick each person&rsquo;s meal; remove a person who doesn&rsquo;t
            eat, or click <b>+ Add staff meal</b>.
          </>,
          <>
            Each bus has two lunch counts, kept apart. Staff count: before the
            tour leaves, check the guest lunches and pick each driver&rsquo;s and
            guide&rsquo;s meal in the bus&rsquo;s details, then click Confirm.
            You can confirm today&rsquo;s and tomorrow&rsquo;s buses, and fix a
            past day. Guide count: the guide (or the driver who is also the
            guide) clicks Confirm lunch on the guide page once guests are on the
            bus. It saves the guest lunches and the meals the guide picked for
            the guide and the driver. It never changes the staff count. The
            guide&rsquo;s numbers are locked from 5:40 AM. If a guide sends a
            Google message with a change after that, open the bus&rsquo;s
            details, click Change under Guide count, and click Save. If the
            guide has not confirmed by 5:40 AM, you can enter the numbers there
            too. Each count keeps its last confirm and
            shows who confirmed it and when. The two counts can differ. That is
            not marked red.
          </>,
          <>
            Add receipt photos in the bus&rsquo;s details. Receipts guides
            added before this change show here too. The Turkey, Veggie and Roast Beef counts are
            read from each photo. If a count is wrong, change it and click Save.
            If it can&rsquo;t be read, click <b>Read again</b> or type the
            counts in. Don&rsquo;t add the same receipt twice; if one was added
            twice, set it to 0 0 0 and click Save. The receipt is checked
            against the guide&rsquo;s guest lunches (or the Bus Manifest if the
            guide has not confirmed) plus the staff meals from the staff count.
            Red means the receipt does not match. Write an Outcome before
            setting Resolved. Picking a staff meal is optional. A staff meal
            with no pick counts toward the receipt total only. Guide did not confirm means the guide never confirmed. A
            staff Confirm does not count. Receipts can be added for today and
            past days only. Ordered (guests only), when shown, is for reference
            only.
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
  // DOR 总表（preview v9，Annie 2026-12-17「动手」）；12-21 起一打开就是全部类型的总表（preview BFsCC3hXKgDPk7UajAvzLJ）：
  // 点顶上计数 = 只看这一类，再点回全部类型（E8）；逐条列表从「List view」进（E9）。
  const [summary, setSummary] = useState(true);
  // 总表和列表各记各的状态：列表默认 Unresolved（同以前），总表默认 All（E1 / E9）。
  const otherStatusRef = useRef<StatusFilter>("unresolved");
  const [tour, setTour] = useState("");
  const [openIds, setOpenIds] = useState<ReadonlySet<number>>(new Set());
  const [sumState, setSumState] = useState<ListState>({ kind: "loading" });
  // G477 Lunch 总表（lunch-range）：Tour 下拉用后端 counts（Q3 C）+ 已取到的团。
  const [lunchTours, setLunchTours] = useState<{
    counts: LunchRangeCounts;
    groups: LunchRangeGroup[];
  } | null>(null);
  const onLunchCounts = useCallback(
    (counts: LunchRangeCounts, groups: LunchRangeGroup[]) =>
      setLunchTours({ counts, groups }),
    [],
  );
  // 顶上计数只数未处理（D14）：后端没回 counts_unresolved（B7）时，状态不是 Unresolved 就多取一次不带 status 的 counts。
  const [unresolvedCounts, setUnresolvedCounts] =
    useState<OperationReportCounts | null>(null);
  const phone = useIsPhone();

  useEffect(() => {
    const timer = setTimeout(
      () => setFilters((f) => (f.q === search ? f : { ...f, q: search })),
      300,
    );
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (summary) return;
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
  }, [summary, filters, reloadKey, onUnauthorized]);

  // 总表：这一类、这些筛选下的全部报告（后端每页 200，翻页取完，B2）；From / To 在前端按第一列日期筛（B1 之前）。
  // 只有查询条件变了才换成 Loading；同样条件重拉（展开卡片里保存后的 reload）保留旧表，不闪、滚动不跳（b3 非阻断 ②）。
  const sumKeyRef = useRef("");
  useEffect(() => {
    if (!summary) return;
    const controller = new AbortController();
    const q = toQuery(filters, 0);
    const query: OperationReportQuery = {
      status: q.status,
      type: q.type,
      follow_up_user_id: q.follow_up_user_id,
      q: q.q,
      // B1 开关（lib/daily-report-api.ts SERVER_EVENT_DATES，B1 已上 main，开着）：开着时 from / to 交给后端按事件日期筛；
      // 关着时不带 from / to，全量取、前端按第一列日期筛（buildSummaryRows 里那道筛两种情况都留着，不会多出行）。
      ...(SERVER_EVENT_DATES
        ? { date_by: "event" as const, from: q.from, to: q.to }
        : {}),
    };
    const key = JSON.stringify(query);
    if (key !== sumKeyRef.current) {
      sumKeyRef.current = key;
      setSumState({ kind: "loading" });
    }
    // G477：Lunch 总表的行从 lunch-range 来（LunchSummary）；这里只取一条拿顶上的计数。
    (filters.type === "lunch"
      ? fetchOperationReports({ ...query, limit: 1 }, controller.signal)
      : fetchAllOperationReports(query, controller.signal)
    )
      .then((data) => {
        if (!controller.signal.aborted) setSumState({ kind: "ready", data });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else setSumState({ kind: "error", message: describeError(error) });
      });
    return () => controller.abort();
  }, [summary, filters, reloadKey, onUnauthorized]);

  useEffect(() => {
    setUnresolvedCounts(null);
    if (filters.status === "unresolved") return;
    const controller = new AbortController();
    const q = toQuery({ ...filters, status: "unresolved", type: "" }, 0);
    fetchOperationReports(
      {
        follow_up_user_id: q.follow_up_user_id,
        q: q.q,
        // 总表里 From / To 指团期，不能拿登记日去数。
        ...(summary ? {} : { from: q.from, to: q.to }),
        limit: 1,
      },
      controller.signal,
    )
      .then((d) => {
        if (!controller.signal.aborted) setUnresolvedCounts(d.counts);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [summary, filters, reloadKey]);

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

  /** 换类型（计数、Type 下拉都走这里）：总表里 "" = 全部类型；换类型时回到 All tours（v9 2f）。 */
  function selectType(type: "" | ReportCountType) {
    setFilter("type", type);
    setTour("");
    setOpenIds(new Set());
  }
  /** List view ↔ Summary table（E9）：类型、跟进人、日期、搜索保留，状态各记各的。 */
  function switchView() {
    const prev = filters.status;
    // 先取出来再改 ref：setFilters 的更新函数要到渲染时才跑，那时 ref 已经换成 prev 了。
    const next = otherStatusRef.current;
    otherStatusRef.current = prev;
    // 再进总表算新的一次：先 Loading，不拿上一次的旧表顶着。
    sumKeyRef.current = "";
    setFilters((f) => ({ ...f, status: next }));
    setSummary((s) => !s);
    setTour("");
    setOpenIds(new Set());
  }
  function toggleOpen(id: number) {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const data = state.kind === "ready" ? state.data : null;
  const items = data ? [...data.items, ...extra] : [];
  const linkedId = linked?.id;
  const sumData = sumState.kind === "ready" ? sumState.data : null;
  const countSource = summary ? sumData : data;
  const shownCounts: OperationReportCounts | null =
    countSource?.counts_unresolved ??
    (filters.status === "unresolved"
      ? (countSource?.counts ?? null)
      : unresolvedCounts);
  // 换模式 / 换状态时新数据还没回来：先留着上一次的计数，不闪掉。
  const [stickyCounts, setStickyCounts] =
    useState<OperationReportCounts | null>(null);
  useEffect(() => {
    if (shownCounts) setStickyCounts(shownCounts);
  }, [shownCounts]);
  const counts = shownCounts ?? stickyCounts;
  // 总表的类型：null = 全部类型（混合总表）。
  const sumType = filters.type || null;
  const sumReady = summary && sumData ? summaryAvailable(sumData.items) : false;
  const allRows =
    sumData && sumReady
      ? buildSummaryRows(sumData.items, { from: filters.from, to: filters.to })
      : [];
  const tours = tourOptions(allRows);
  const rows = tour ? allRows.filter((r) => r.tour === tour) : allRows;
  const allUnresolved = allRows.reduce((n, r) => n + r.unresolved, 0);
  const lunchMode = summary && filters.type === "lunch";
  // Lunch 的 Tour 下拉：后端 counts.tours（manifest_id、未处理数），加上已取到、counts 里还没有的团（今天还没有行的）。
  const lunchTourOptions = (() => {
    if (!lunchTours) return [];
    const map = new Map<string, { tour: string; unresolved: number }>();
    for (const t of lunchTours.counts.tours)
      map.set(String(t.manifest_id), { tour: t.tour, unresolved: t.unresolved });
    for (const g of lunchTours.groups)
      if (!map.has(String(g.manifest_id)))
        map.set(String(g.manifest_id), { tour: g.tour, unresolved: 0 });
    return [...map.entries()]
      .map(([value, t]) => ({ value, ...t }))
      .sort((a, b) =>
        a.tour.localeCompare(b.tour, "en", { sensitivity: "base" }),
      );
  })();
  const lunchTourName = tour
    ? (lunchTourOptions.find((t) => t.value === tour)?.tour ?? "")
    : "";
  const renderLunchReport = (
    report: OperationReport,
    opts: LunchRenderOptions,
  ) => (
    <ReportItem
      key={report.id}
      report={report}
      canEdit={canEditReport(report, editor)}
      canAddUpdate={!editor.partner}
      assignees={assignees}
      defaultExpanded
      compact
      onPatch={handlePatch}
      isSuperAdmin={!!me.is_superadmin}
      onUnauthorized={onUnauthorized}
      canConfirmLunch={opts.canConfirm}
      lunchNoShowChanged={opts.noShowChanged}
      onLunchChanged={reload}
    />
  );
  const renderReport = (report: OperationReport) => (
    <ReportItem
      key={report.id}
      report={report}
      canEdit={canEditReport(report, editor)}
      canAddUpdate={!editor.partner}
      assignees={assignees}
      defaultExpanded
      compact
      onPatch={handlePatch}
      isSuperAdmin={!!me.is_superadmin}
      onUnauthorized={onUnauthorized}
      canConfirmLunch={!editor.partner && editor.all}
    />
  );

  const moreFilters = (
    <>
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
              ...(lunchLive(countSource?.counts) || filters.type === "lunch"
                ? [{ value: "lunch", label: COUNT_LABEL.lunch }]
                : []),
            ]}
            // 总表里选一类 = 那一类的总表，All types = 全部类型总表（E8）；列表里照旧按类型筛。
            onChange={(next) => selectType(next as "" | ReportCountType)}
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
            className={cn(INPUT_CLASS, "sm:order-2")}
          />
          <input
            type="date"
            aria-label="To date"
            value={filters.to}
            min={filters.from || undefined}
            onChange={(e) => setFilter("to", e.target.value)}
            className={cn(INPUT_CLASS, "sm:order-2")}
          />
          <input
            type="search"
            aria-label="Search reports"
            placeholder={
              lunchMode ? "Search bus, guide or driver" : "Search text or CHD#"
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={cn(INPUT_CLASS, "min-w-[180px] flex-1 sm:order-2")}
          />
    </>
  );

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {counts ? (
          // 点计数 = 只看这一类，再点同一个 = 回到全部类型（总表 E8；列表里同样是按类型筛，E9）；Type 下拉同步。
          <TypeCounts
            counts={counts}
            selected={filters.type}
            onSelect={selectType}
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
        {lunchMode ? (
          // G477 Lunch：Tour 下拉照 No show（A→Z，后面是未处理数，0 不写）；值 = manifest_id，数照后端 counts（Q3 C）。
          <SelectMenu
            aria-label="Tour filter"
            value={tour}
            options={[
              {
                value: "",
                label: lunchTours?.counts.unresolved
                  ? `All tours · ${lunchTours.counts.unresolved}`
                  : "All tours",
              },
              ...lunchTourOptions.map((t) => ({
                value: t.value,
                label: t.unresolved ? `${t.tour} · ${t.unresolved}` : t.tour,
              })),
              ...(tour && !lunchTourOptions.some((t) => t.value === tour)
                ? [{ value: tour, label: lunchTourName || tour }]
                : []),
            ]}
            onChange={(next) => setTour(next)}
            className={cn(INPUT_CLASS, "border-white/45 sm:order-1")}
          />
        ) : summary ? (
          // Tour 下拉（v9 2f / D9–D12）：只在总表里；团简写 A→Z，后面是未处理数（0 不写）；不记住、不蓝。
          <SelectMenu
            aria-label="Tour filter"
            value={tour}
            options={[
              {
                value: "",
                label: allUnresolved ? `All tours · ${allUnresolved}` : "All tours",
              },
              ...tours.map((t) => ({
                value: t.tour,
                label: t.unresolved ? `${t.tour} · ${t.unresolved}` : t.tour,
              })),
              ...(tour && !tours.some((t) => t.tour === tour)
                ? [{ value: tour, label: tour }]
                : []),
            ]}
            onChange={(next) => {
              setTour(next);
              setOpenIds(new Set());
            }}
            className={cn(INPUT_CLASS, "border-white/45 sm:order-1")}
          />
        ) : null}
        {summary ? <PhoneMore label="More filters">{moreFilters}</PhoneMore> : moreFilters}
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

      {lunchMode ? (
        <LunchSummary
          filters={filters}
          tour={tour}
          tourName={lunchTourName}
          reloadKey={reloadKey}
          phone={phone}
          viewToggle={<ViewToggle summary onClick={switchView} />}
          onCounts={onLunchCounts}
          onChanged={reload}
          onUnauthorized={onUnauthorized}
          renderReport={renderLunchReport}
        />
      ) : summary ? (
        sumState.kind === "loading" ? (
          <Notice>Loading…</Notice>
        ) : sumState.kind === "error" ? (
          <ErrorBanner dark actionLabel="Retry" onAction={reload}>
            Failed to load reports: {sumState.message}
          </ErrorBanner>
        ) : !sumReady ? (
          // 后端 B4 之前 Lunch 没有团期：先照旧出列表（v9 B4）。
          sumData?.items.length ? (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {sumData.items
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
          ) : (
            <Notice>No reports match these filters.</Notice>
          )
        ) : (
          <>
            <SummaryHeading
              type={sumType}
              tour={tour}
              unresolved={rows.reduce((n, r) => n + r.unresolved, 0)}
              differences={rows.reduce((n, r) => n + r.differences, 0)}
              viewToggle={<ViewToggle summary onClick={switchView} />}
            />
            {rows.length ? (
              <SummaryTable
                type={sumType}
                rows={rows}
                phone={phone}
                openIds={openIds}
                onToggle={toggleOpen}
                renderReport={renderReport}
              />
            ) : (
              <Notice>No reports match these filters.</Notice>
            )}
          </>
        )
      ) : (
        <>
          <p className="-mt-1 flex text-[12.5px]">
            <ViewToggle summary={false} onClick={switchView} />
          </p>
          {listBody()}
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

  function listBody() {
    return state.kind === "loading" ? (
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
                className={`rounded-md border border-white/25 px-3 py-1 text-[12.5px] text-[#f8fafc] hover:bg-white/[.08] disabled:opacity-60 ${DEEP_PILL}`}
              >
                {loadingMore ? "Loading…" : "Show more"}
              </button>
            ) : null}
          </div>
        </>
      );
  }
}

/** 「List view」/「Summary table」（preview BFsCC3hXKgDPk7UajAvzLJ E9）：灰色下划线字，不用蓝（蓝色只给提交键）。 */
function ViewToggle({
  summary,
  onClick,
}: {
  summary: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-dor-view-toggle={summary ? "list" : "summary"}
      onClick={onClick}
      className="ml-auto text-white/60 underline underline-offset-2 hover:text-white"
    >
      {summary ? "List view" : "Summary table"}
    </button>
  );
}
