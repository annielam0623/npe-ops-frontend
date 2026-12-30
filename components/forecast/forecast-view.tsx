"use client";

import { DEEP_PILL } from "@/components/ui/buttons";
import { useCallback, useEffect, useRef, useState } from "react";

import { SoonTag } from "@/components/nav/app-frame";
import { DarkPanel, plex } from "@/components/ui/dark-page";
import { ErrorBanner } from "@/components/ui/panel";
import { cn } from "@/lib/utils";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  createGuidePlan,
  deleteGuidePlan,
  fetchCanyonSnapshot,
  fetchForecast60Day,
  fetchForecastHistory,
  fetchForecastHistoryDates,
  fetchTicketForecast,
  refreshCanyonSnapshot,
  saveForecastCell,
} from "@/lib/forecast-api";
import { fetchGuideRoster } from "@/lib/guide-roster-api";
import { laToday } from "@/lib/la-date";
import { usePageVisibility } from "@/lib/page-visibility";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { usePermissions } from "@/lib/staff-permissions";
import type {
  CanyonSnapshot,
  Forecast60Day,
  ForecastCellMeta,
  ForecastCellResult,
  ForecastPlanGuide,
} from "@/types";

import { ActionLog } from "./action-log";
import { CclOtherPanel } from "./ccl-other-panel";
import { CellEditor } from "./cell-editor";
import { formatLongDate, formatMetaTime } from "./config";
import { ForecastGrid, type CellTarget } from "./forecast-grid";
import { GuideEditor } from "./guide-editor";
import { GUIDES_LEAVE_MESSAGE } from "./guides-config";
import { GuidesView } from "./guides-view";
import { HistoryArrows } from "./history-bar";
import { daysBefore, MAX_DAYS_BACK, mergePastDays } from "./history-merge";
import { HowToUse } from "./how-to-use";
import { Legend } from "./legend";
import { ForecastReadOnly } from "./read-only";
import { TicketView } from "./ticket-view";
import { UnassignedBanner } from "./unassigned-banner";

// 旧版「30 Days Forecast」（单一总数 + 图表）已推翻重做（Annie 2026-10-09）：照 CCL 自己那张调度表的样子，
// 按巴士团路线分块、60 天、Driver / Guide 行可排导游。旧 GET /api/forecast/30-day 还在，这页不再用。
// 旧后台没有这一页，是全新功能，CLAUDE.md 已定的规则：没有旧页面可比对时照本项目已经定下的深色风格做。

/**
 * 页面两个标签（Annie 2026-12-02「把现有的页面tag做成Bus Tour，Ticket单独做」「7 days 默认打开时Bus页面」）：
 * Bus Tour = 原来这一页；Ticket = 门票按 session（ticket-view.tsx）。每次打开都是 Bus Tour，不记上次的。
 */
type PageTab = "bus" | "ticket" | "guides";
const PAGE_TABS: { key: PageTab; label: string }[] = [
  { key: "bus", label: "Bus Tour" },
  { key: "ticket", label: "Ticket" },
  // G484：排导游表 + 月汇总。合作方看不到（里面有我们导游的名字和休息日，方案 v2 §8 第 5 条）。
  { key: "guides", label: "Guides" },
];

/** 门票行（kind "ticket"）只在 Ticket 标签显示（Annie「2拿掉」）：后端万一在 60-day 里带了，也不画进 Bus Tour。 */
function withoutTicketRows(data: Forecast60Day): Forecast60Day {
  return {
    ...data,
    blocks: data.blocks.map((b) => ({
      ...b,
      rows: b.rows.filter((r) => (r.kind as string) !== "ticket"),
    })),
  };
}

type ViewState =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: Forecast60Day };

interface EditorTarget {
  manifestId: number;
  /** 这个块自己的 section（空串 = 主块），配 manifestId 才是块的唯一身份。 */
  section: string;
  dayIndex: number;
}

/** 存格子的结果 ⇒ 页头 Updated by；清空时后端不给时间（null），返回 null 表示不改。 */
function changedBy(
  result: ForecastCellResult,
): { name: string; at: string } | null {
  return result.updated_at
    ? { name: result.updated_by, at: result.updated_at }
    : null;
}

/** 快照时间显示成洛杉矶时间，例 "5:00 AM"（不是今天就带日期）。 */
function formatCanyonTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const la = (opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      ...opts,
    }).format(d);
  const time = la({ hour: "numeric", minute: "2-digit" });
  const sameDay =
    la({ year: "numeric", month: "numeric", day: "numeric" }) ===
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      year: "numeric",
      month: "numeric",
      day: "numeric",
    }).format(new Date());
  return sameDay ? time : `${la({ month: "short", day: "numeric" })}, ${time}`;
}

export function ForecastView() {
  // 员工权限：没有 forecast.edit 只能看（后端 17 2026-10-26）——Refresh 不显示，表上的编辑框都打不开。
  // partner 一律只能看，勾了也一样（Annie 2026-10-27「合作方只能看…不能改或者选任何功能」）。
  const perms = usePermissions();
  // 回看过去的日子（Annie 2026-11-01，preview v4 后「动手」）：back = 今天左边接上几天（0 = 从今天开始，最多 7 天）；
  // 每个过去的日子取那天自己的快照（当晚 23:55 PT 存的）的第一列。没有快照的那天照日历留一列「—」。
  const [historyDates, setHistoryDates] = useState<string[]>([]);
  const [back, setBack] = useState(0);
  // 读过的快照：null = 那天没有（404）或读失败。
  const [snaps, setSnaps] = useState<Record<string, Forecast60Day | null>>({});
  useEffect(() => {
    const controller = new AbortController();
    fetchForecastHistoryDates(controller.signal).then(
      (r) => {
        if (!controller.signal.aborted) setHistoryDates(r.dates);
      },
      () => {
        // 后端没上线 / 读失败：不出箭头，页面照旧。
      },
    );
    return () => controller.abort();
  }, []);
  const readOnly =
    !perms.can("forecast.edit") || perms.partnerLacks("forecast.edit");
  const [pageTab, setPageTab] = useState<PageTab>("bus");
  // 没做好的模块只给 Super Admin、挂 SOON（Annie 2026-10-26）：后端 tickets-60-day 没上线（读不到）时 Ticket 标签
  // 只有 Super Admin 看得到、带 SOON；后端上线（读到了）就所有能进这页的人都看得到，不用前端再改。
  const { isSuperAdmin } = usePageVisibility();
  const [ticketLive, setTicketLive] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetchTicketForecast(controller.signal).then(
      () => {
        if (!controller.signal.aborted) setTicketLive(true);
      },
      () => {
        // 404 / 读失败：当没上线。
      },
    );
    return () => controller.abort();
  }, []);
  // Guides 标签（G484）：后端没到（404）或没权限（403）就不出；别的读失败照样出，标签里会写原因和 Retry。
  const [guidesLive, setGuidesLive] = useState(false);
  const { partnerView, ready: permsReady } = perms;
  useEffect(() => {
    if (!permsReady || partnerView) return;
    const controller = new AbortController();
    const today = laToday();
    fetchGuideRoster(today, today, controller.signal).then(
      () => {
        if (!controller.signal.aborted) setGuidesLive(true);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setGuidesLive(
          ![401, 403, 404].some((status) => isStatus(error, status)),
        );
      },
    );
    return () => controller.abort();
  }, [permsReady, partnerView]);
  const pageTabs = PAGE_TABS.filter(
    (t) =>
      (t.key !== "ticket" || ticketLive || isSuperAdmin) &&
      (t.key !== "guides" || (guidesLive && !perms.partnerView)),
  );
  const [guidesDirty, setGuidesDirty] = useState(false);
  /** Guides 里存过：回 Bus Tour 时重拉（两边读同一份导游和 Notes）。 */
  const guidesSaved = useRef(false);
  const handleGuidesSaved = useCallback(() => {
    guidesSaved.current = true;
  }, []);
  function openTab(next: PageTab) {
    if (next === pageTab) return;
    if (guidesDirty && !window.confirm(GUIDES_LEAVE_MESSAGE)) return;
    setGuidesDirty(false);
    setPageTab(next);
    if (next === "bus" && guidesSaved.current) {
      guidesSaved.current = false;
      void refreshQuietly();
    }
  }
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [colorByVehicle, setColorByVehicle] = useState(true);
  const [hideZero, setHideZero] = useState(false);
  // 页头说明收进 i（样稿 A）：点开才出。
  const [infoOpen, setInfoOpen] = useState(false);
  const [editorTarget, setEditorTarget] = useState<EditorTarget | null>(null);
  const [cellTarget, setCellTarget] = useState<CellTarget | null>(null);
  // 表上存了一处就 +1：Action Log 展开着就重拉。
  const [logKey, setLogKey] = useState(0);
  // Antelope 剩余座位快照（后端 bbff78d）：null = 后端没上线 / 读失败 ⇒ 那一行照旧。页面打开只读快照，不触发 Rezdy。
  const [canyon, setCanyon] = useState<CanyonSnapshot | null>(null);
  const [canyonBusy, setCanyonBusy] = useState(false);
  const [canyonError, setCanyonError] = useState<string | null>(null);
  // 全屏（Annie 2026-10-13）：整页（含编辑框）进浏览器全屏；浏览器不支持（例如 iPhone Safari）就不显示这个键。
  const mainRef = useRef<HTMLElement>(null);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    setCanFullscreen(Boolean(document.fullscreenEnabled));
    const onChange = () =>
      setIsFullscreen(document.fullscreenElement === mainRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  function toggleFullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void mainRef.current?.requestFullscreen().catch(() => {});
    }
  }
  const redirectingRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchCanyonSnapshot(controller.signal).then(
      (snapshot) => {
        if (!controller.signal.aborted) setCanyon(snapshot);
      },
      () => {
        // 404（后端没上线）或其它读失败：不影响整页，那一行照旧显示 Max allotments。
      },
    );
    return () => controller.abort();
  }, [reloadKey]);

  /** Refresh：向 Rezdy 重拉（后端 5 秒内重复点合并），再把 60-day 也重拉，销售数跟着最新。失败原话显示在页头，旧数字保留。 */
  async function handleRefreshCanyon() {
    if (canyonBusy) return;
    setCanyonBusy(true);
    setCanyonError(null);
    try {
      const snapshot = await refreshCanyonSnapshot();
      setCanyon(snapshot);
      await refreshQuietly();
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
      } else {
        setCanyonError(describeError(error));
      }
    } finally {
      setCanyonBusy(false);
    }
  }

  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setView({ kind: "loading" });

    fetchForecast60Day(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) {
          setView({ kind: "ready", data: withoutTicketRows(data) });
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) {
          redirectToLogin();
        } else if (isStatus(error, 403)) {
          setView({ kind: "forbidden" });
        } else {
          setView({ kind: "error", message: describeError(error) });
        }
      },
    );

    return () => controller.abort();
  }, [reloadKey, redirectToLogin]);

  /** 表上改了开关团 / 上限后重拉整张表（总数、剩几位、小黄点都会变），不闪 Loading。 */
  async function refreshQuietly() {
    try {
      const data = await fetchForecast60Day();
      setView((prev) =>
        prev.kind === "ready"
          ? { kind: "ready", data: withoutTicketRows(data) }
          : prev,
      );
    } catch {
      // 存已经成功了；重拉失败就保留现在的表，staff 刷新页面即可。
    }
    setLogKey((k) => k + 1);
  }

  function updateCrewGuides(
    manifestId: number,
    section: string,
    dayIndex: number,
    updater: (guides: ForecastPlanGuide[]) => ForecastPlanGuide[],
  ) {
    setView((prev) => {
      if (prev.kind !== "ready") return prev;
      const blocks = prev.data.blocks.map((block) => {
        if (block.manifest_id !== manifestId || block.section !== section)
          return block;
        const crew = block.crew.slice();
        const day = crew[dayIndex];
        if (day.source !== "plan") return block;
        crew[dayIndex] = { source: "plan", guides: updater(day.guides) };
        return { ...block, crew };
      });
      return { ...prev, data: { ...prev.data, blocks } };
    });
  }

  async function handleAdd(
    manifestId: number,
    section: string,
    dayIndex: number,
    runDate: string,
    candidate: { hrId?: number; name?: string },
  ) {
    const result = await createGuidePlan({
      run_date: runDate,
      manifest_id: manifestId,
      section,
      ...(candidate.hrId !== undefined
        ? { guide_hr_id: candidate.hrId }
        : { guide_name: candidate.name! }),
    });
    updateCrewGuides(manifestId, section, dayIndex, (guides) => [
      ...guides,
      {
        id: result.guide.id,
        name: result.guide.name,
        hr_id: result.guide.hr_id,
      },
    ]);
  }

  async function handleRemove(
    manifestId: number,
    section: string,
    dayIndex: number,
    guideId: number,
  ) {
    await deleteGuidePlan(guideId);
    updateCrewGuides(manifestId, section, dayIndex, (guides) =>
      guides.filter((g) => g.id !== guideId),
    );
  }

  /**
   * 存成功后把格子、谁改的、页头 Updated by 就地改掉（不整页重拉）。
   * 清空（删掉）时后端回的 updated_at 是 null：格子的「谁写的」去掉，页头 Updated by 不动。
   */
  function applyCellResult(target: CellTarget, result: ForecastCellResult) {
    const meta: ForecastCellMeta | null =
      result.value && result.updated_at
        ? { updated_by: result.updated_by, updated_at: result.updated_at }
        : null;
    const put = <T,>(values: T[] | undefined, value: T, length: number) => {
      const next = values ? values.slice() : Array<T | undefined>(length);
      next[target.dayIndex] = value;
      return next as T[];
    };
    setView((prev) => {
      if (prev.kind !== "ready") return prev;
      const length = prev.data.days.length;
      const updatedBy = changedBy(result) ?? prev.data.updated_by;
      if (target.rowKey === "major_events") {
        return {
          ...prev,
          data: {
            ...prev.data,
            updated_by: updatedBy,
            page_cells: {
              ...prev.data.page_cells,
              major_events: put(
                prev.data.page_cells?.major_events,
                result.value,
                length,
              ),
            },
            page_cells_meta: {
              ...prev.data.page_cells_meta,
              major_events: put(
                prev.data.page_cells_meta?.major_events,
                meta,
                length,
              ),
            },
          },
        };
      }
      const key = target.rowKey;
      const blocks = prev.data.blocks.map((block) =>
        block.manifest_id === target.manifestId &&
        block.section === target.section
          ? {
              ...block,
              cells: {
                ...block.cells,
                [key]: put(block.cells?.[key], result.value, length),
              },
              cells_meta: {
                ...block.cells_meta,
                [key]: put(block.cells_meta?.[key], meta, length),
              },
            }
          : block,
      );
      return {
        ...prev,
        data: { ...prev.data, updated_by: updatedBy, blocks },
      };
    });
  }

  async function handleSaveCell(
    target: CellTarget,
    date: string,
    value: string,
  ) {
    const result = await saveForecastCell({
      row_key: target.rowKey,
      date,
      ...(target.manifestId !== undefined
        ? { manifest_id: target.manifestId, section: target.section }
        : {}),
      value,
    });
    applyCellResult(target, result);
  }

  const liveData = view.kind === "ready" ? view.data : null;
  // 比今天早、存过快照的日子（新的在前）；最早那张决定 ‹ 还能不能点。
  const savedPast = liveData
    ? historyDates.filter((d) => d < liveData.today)
    : [];
  const oldestSaved = savedPast.length
    ? savedPast.reduce((a, b) => (a < b ? a : b))
    : null;
  const savedSet = new Set(savedPast);
  // 今天左边要接的日子（照日历，早的在前）。
  const shown = liveData ? daysBefore(liveData.today, back) : [];
  const toFetch = shown
    .filter((d) => savedSet.has(d) && !(d in snaps))
    .join(",");
  useEffect(() => {
    if (!toFetch) return;
    const controller = new AbortController();
    for (const d of toFetch.split(",")) {
      fetchForecastHistory(d, controller.signal).then(
        (s) => setSnaps((m) => ({ ...m, [d]: s.forecast })),
        () => {
          if (!controller.signal.aborted)
            setSnaps((m) => ({ ...m, [d]: null }));
        },
      );
    }
    return () => controller.abort();
  }, [toFetch]);
  // 还在读的时候先不接（免得一列列跳出来）。
  const pastReady = !toFetch;
  // 没往回接（或还在读）时就是实时数据本身，不动它。
  const data =
    liveData && pastReady && shown.length
      ? mergePastDays(
          liveData,
          shown.map((d) => ({ date: d, forecast: snaps[d] ?? null })),
        )
      : liveData;
  const pastDays = new Set(pastReady ? shown : []);
  const noSnapshotDays = new Set(
    pastReady ? shown.filter((d) => !snaps[d]) : [],
  );
  const corner =
    liveData && oldestSaved ? (
      <HistoryArrows
        today={liveData.today}
        canBack={
          back < MAX_DAYS_BACK &&
          oldestSaved <= daysBefore(liveData.today, back + 1)[0]
        }
        canForward={back > 0}
        onBack={() => setBack((b) => Math.min(MAX_DAYS_BACK, b + 1))}
        onForward={() => setBack((b) => Math.max(0, b - 1))}
        onToday={() => setBack(0)}
        atToday={back === 0}
      />
    ) : null;
  const cellValueNow =
    data && cellTarget
      ? cellTarget.rowKey === "major_events"
        ? (data.page_cells?.major_events?.[cellTarget.dayIndex] ?? "")
        : (data.blocks.find(
            (b) =>
              b.manifest_id === cellTarget.manifestId &&
              b.section === cellTarget.section,
          )?.cells?.[cellTarget.rowKey]?.[cellTarget.dayIndex] ?? "")
      : "";
  const editorBlock =
    data && editorTarget
      ? data.blocks.find(
          (b) =>
            b.manifest_id === editorTarget.manifestId &&
            b.section === editorTarget.section,
        )
      : null;
  const editorCrewDay =
    editorBlock && editorTarget
      ? editorBlock.crew[editorTarget.dayIndex]
      : null;

  return (
    // 深色底、四周留白由整站外框给（同 dashboard，链尾 06e636a 的做法），这里只要字体。
    // 全屏时外框不在了：自己给深色底、留白和上下滚动。
    <main
      ref={mainRef}
      className={cn(
        plex.className,
        "text-[#f8fafc] [&:fullscreen]:overflow-y-auto [&:fullscreen]:bg-[#06101c] [&:fullscreen]:p-6",
      )}
    >
      {/* 页头压紧（Annie 2026-12-03 看样稿 https://claude.ai/artifact/7RNy6ZBfiGhksE2P9WJof9 选 A：「我同意推荐，但是可以想推荐的这样的行距么，
          现在是各行之前行距太大了」「动手」）：第 1 行 标题 + 标签 + i（说明收进 i）；第 2 行 图例在左，Updated by / seats 时间 / Refresh /
          两个开关 / Full screen 在右，窄屏自动折行。OPERATIONS 小字拿掉；行距统一 10px，不再用 gap-6 + 负 margin。
          手机：标签 + i + Refresh 一行（大标题不出，顶栏有页名）。 */}
      <div className="relative flex flex-col gap-2.5">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="text-[22px] leading-[1.15] font-bold tracking-[-.02em] max-sm:hidden">
            7 Days Forecast
          </h1>
          {/* 照 Main manifest 的黄框标签（选中的黄框 + 浅黄底 + 底边黄条）。只剩 Bus Tour 一个时不出标签。 */}
          {pageTabs.length < 2 ? null : (
            <div
              role="tablist"
              aria-label="Forecast type"
              className="flex flex-wrap"
            >
              {pageTabs.map((t, n) => {
                const on = t.key === pageTab;
                return (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    data-forecast-tab={t.key}
                    aria-selected={on}
                    onClick={() => openTab(t.key)}
                    className={cn(
                      "-ml-px border px-[11px] py-1 text-[12.5px] font-semibold transition-colors first:ml-0",
                      n === 0 && "rounded-l-[5px]",
                      n === pageTabs.length - 1 && "rounded-r-[5px]",
                      on
                        ? "relative z-[1] border-[rgba(251,191,36,.6)] bg-[rgba(251,191,36,.10)] text-white shadow-[inset_0_-2px_0_#fbbf24]"
                        : "border-white/10 bg-white/[.04] text-[#cbd5e1] hover:bg-white/[.07]",
                    )}
                  >
                    {t.label}
                    {t.key === "ticket" && !ticketLive ? (
                      <span className="ml-2 align-middle">
                        <SoonTag />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
          <button
            type="button"
            aria-label="About this page"
            aria-expanded={infoOpen}
            data-forecast-info
            onClick={() => setInfoOpen((o) => !o)}
            className={cn(
              "inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-[#7ab3e0] font-serif text-[12px] leading-none font-bold italic",
              infoOpen ? "bg-[#7ab3e0] text-[#0b1626]" : "text-[#7ab3e0]",
            )}
          >
            i
          </button>
          <p
            className={cn(
              "basis-full text-[13px] leading-[1.6] text-white/85",
              !infoOpen && "hidden",
            )}
          >
            {pageTab === "ticket" ? (
              <>
                One block per ticket product, next 60 days starting today (Los
                Angeles time), one row per session.
              </>
            ) : pageTab === "guides" ? (
              <>
                Which guide is on which tour, one week at a time, and who is
                available each month. Same guide plan and notes as the Bus Tour
                tab.
              </>
            ) : (
              <>
                One block per bus tour route, next 60 days starting today (Los
                Angeles time) — same shape as Canyon Coach Lines&rsquo; own
                dispatch sheet.
              </>
            )}
          </p>
        </header>

        {pageTab === "ticket" ? (
          <TicketView readOnly={readOnly} onUnauthorized={redirectToLogin} />
        ) : null}

        {pageTab === "guides" ? (
          <GuidesView
            readOnly={readOnly}
            onDirtyChange={setGuidesDirty}
            onSaved={handleGuidesSaved}
            onUnauthorized={redirectToLogin}
          />
        ) : null}

        {pageTab !== "bus" ? null : view.kind === "loading" ? (
          <DarkPanel>Loading...</DarkPanel>
        ) : null}
        {pageTab === "bus" && view.kind === "forbidden" ? (
          <DarkPanel>
            <p className="font-semibold">Staff access required</p>
            <p className="mt-1 text-white">
              This page is for back-office staff only.
            </p>
          </DarkPanel>
        ) : null}
        {pageTab === "bus" && view.kind === "error" ? (
          <ErrorBanner
            dark
            actionLabel="Retry"
            onAction={() => setReloadKey((k) => k + 1)}
          >
            Failed to load the forecast: {view.message}
          </ErrorBanner>
        ) : null}

        {pageTab === "bus" && data ? (
          <>
            <div
              data-forecast-toolbar
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
            >
              {colorByVehicle && data.vehicle_tiers.length ? (
                <Legend tiers={data.vehicle_tiers} />
              ) : null}
              {/* 颜色说明在左、其余在右（Annie 2026-10-13）；ml-auto：颜色说明不显示时也靠右。 */}
              <div className="ml-auto flex flex-wrap items-center gap-x-2.5 gap-y-2 text-[12.5px]">
                {data.updated_by ? (
                  // CCL 表顶上的 Updated by（G63）：最后一个改手写格子的人。
                  <span
                    data-updated-by
                    className="text-[#cbd5e1] max-sm:hidden"
                  >
                    Updated by {data.updated_by.name} ·{" "}
                    {formatMetaTime(data.updated_by.at)}
                  </span>
                ) : null}
                {canyon ? (
                  <span
                    data-canyon-bar
                    className="inline-flex flex-wrap items-center gap-2.5 text-white max-sm:contents"
                  >
                    {data.updated_by ? <Sep /> : null}
                    <span
                      data-canyon-updated
                      className="text-[#cbd5e1] max-sm:hidden"
                    >
                      Seats:{" "}
                      {canyon.never_synced || !canyon.as_of
                        ? "not synced yet"
                        : `updated ${formatCanyonTime(canyon.as_of)}`}{" "}
                      · estimate
                    </span>
                    {readOnly ? null : (
                      <button
                        type="button"
                        data-canyon-refresh
                        onClick={handleRefreshCanyon}
                        disabled={canyonBusy}
                        className="cursor-pointer rounded-[5px] border border-[#3b82f6] bg-[#3b82f6] px-2.5 py-[3px] text-[12px] font-semibold text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-60 max-sm:absolute max-sm:top-0 max-sm:right-0"
                      >
                        {canyonBusy ? "Refreshing…" : "Refresh"}
                      </button>
                    )}
                    {canyonError ? (
                      <span
                        role="alert"
                        data-canyon-error
                        className="text-[#fca5a5]"
                      >
                        {canyonError}
                      </span>
                    ) : null}
                  </span>
                ) : null}
                {/* 两个开关：小长方形（照 Tour Tracking 已定的压法），亮着 = 勾上；不用蓝。里面仍是 checkbox。手机上照旧不显示。 */}
                <Sep />
                {data.vehicle_tiers.length ? (
                  <label className={cn(TOGGLE, colorByVehicle && TOGGLE_ON)}>
                    <input
                      type="checkbox"
                      checked={colorByVehicle}
                      onChange={(e) => setColorByVehicle(e.target.checked)}
                      className="sr-only"
                    />
                    {colorByVehicle ? "✓ " : ""}Color totals by vehicle
                  </label>
                ) : null}
                <label className={cn(TOGGLE, hideZero && TOGGLE_ON)}>
                  <input
                    type="checkbox"
                    checked={hideZero}
                    onChange={(e) => setHideZero(e.target.checked)}
                    className="sr-only"
                  />
                  {hideZero ? "✓ " : ""}Hide rows that are all 0
                </label>
                {canFullscreen ? (
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    className={cn(TOGGLE, "cursor-pointer")}
                  >
                    <span aria-hidden>{isFullscreen ? "✕" : "⛶"}</span>
                    {isFullscreen ? "Exit full screen" : "Full screen"}
                  </button>
                ) : null}
              </div>
            </div>

            <ForecastReadOnly.Provider value={readOnly}>
              <ForecastGrid
                data={data}
                colorByVehicle={colorByVehicle}
                hideZero={hideZero}
                canyon={canyon}
                corner={corner}
                pastDays={pastDays}
                noSnapshotDays={noSnapshotDays}
                onOpenEditor={(manifestId, section, dayIndex) =>
                  setEditorTarget({ manifestId, section, dayIndex })
                }
                onOpenCell={setCellTarget}
              />
            </ForecastReadOnly.Provider>

            {/* 接口没带 running_meta（后端 G81 没上线）时不显示，免得展开只得到 Not Found。
                partner 后端 403（G208），同 Manifests 干脆不出。 */}
            {!perms.partnerView &&
            data.blocks.some((b) => b.running_meta !== undefined) ? (
              <ActionLog refreshKey={logKey} />
            ) : null}

            <CclOtherPanel cclOther={data.ccl_other} />

            <HowToUse />

            {/* 没归组的产品放最下面（Annie 2026-10-13）：看 Forecast 的人不用管；后端 G51 已每 15 分钟发邮件给 azhou@ / lxu@。 */}
            {/* 内部待办、链接去 Settings › Products：partner 不出（G208）。 */}
            {perms.partnerView ? null : (
              <UnassignedBanner products={data.unassigned} />
            )}
          </>
        ) : null}
      </div>

      {!readOnly &&
      editorTarget &&
      editorBlock &&
      editorCrewDay?.source === "plan" ? (
        <GuideEditor
          blockName={editorBlock.name}
          date={data!.days[editorTarget.dayIndex]}
          guides={editorCrewDay.guides}
          guideOptions={data!.guides}
          onAdd={(candidate) =>
            handleAdd(
              editorTarget.manifestId,
              editorTarget.section,
              editorTarget.dayIndex,
              data!.days[editorTarget.dayIndex],
              candidate,
            )
          }
          onRemove={(guideId) =>
            handleRemove(
              editorTarget.manifestId,
              editorTarget.section,
              editorTarget.dayIndex,
              guideId,
            )
          }
          onClose={() => setEditorTarget(null)}
        />
      ) : null}

      {!readOnly && data && cellTarget ? (
        <CellEditor
          key={`${cellTarget.rowKey}:${cellTarget.manifestId ?? ""}:${cellTarget.section}:${cellTarget.dayIndex}`}
          title={`${cellTarget.label} · ${cellTarget.title}`}
          subtitle={formatLongDate(data.days[cellTarget.dayIndex])}
          initialValue={cellValueNow}
          multiline
          hint="Up to 500 characters. Clear it and Save to remove the note."
          onSave={(value) =>
            handleSaveCell(cellTarget, data.days[cellTarget.dayIndex], value)
          }
          onClose={() => setCellTarget(null)}
        />
      ) : null}
    </main>
  );
}

/** 页头第 2 行的小长方形开关（Annie 2026-11-17 Tour Tracking「你把胶囊改成小长方形替代椭圆吧」）。 */
const TOGGLE =
  "inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border border-white/20 px-2 py-[3px] text-[12.5px] text-white select-none hover:bg-white/10 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-sky-400 max-sm:hidden " +
  DEEP_PILL;
const TOGGLE_ON = "border-white/45 bg-white/10 deep:bg-violet-400/25!";

function Sep() {
  return <span aria-hidden className="h-4 w-px bg-white/15 max-sm:hidden" />;
}
