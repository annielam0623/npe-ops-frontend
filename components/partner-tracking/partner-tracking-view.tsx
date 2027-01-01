"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SelectMenu } from "@/components/ui/select-menu";

import {
  computeStats,
  matchesSearch,
} from "@/components/morning-tracking/config";
import { TrackingBanner } from "@/components/tracking-ui/banners";
import { HowToUse } from "@/components/ui/how-to-use";
import { usePhoneInfo } from "@/components/ui/phone";
import { describeError, isStatus } from "@/lib/api-errors";
import { isYmd, laMinuteOfDay, shiftYmd } from "@/lib/la-date";
import { usePageVisibility } from "@/lib/page-visibility";
import {
  fetchPartnerMorningTracking,
  fetchPartnerOperators,
} from "@/lib/partner-tracking-api";
import { useIsPhone } from "@/lib/phone";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { cn } from "@/lib/utils";
import { setVisibleInterval } from "@/lib/visible-poll";
import type { MorningTrackingRow } from "@/types";
import type {
  PartnerMorningTracking,
  PartnerOperatorOption,
} from "@/types/partner-tracking";

import { PartnerNotesDialog } from "./partner-notes-dialog";
import {
  PartnerPhoneList,
  PartnerTable,
  partnerColumns,
} from "./partner-table";

/**
 * White Label 合作方的 Morning Pickup 页（Annie 2026-12-22「司机电话和金额都不加--我们的页面本来就没有Gray Line 页动手」，
 * preview https://claude.ai/artifact/A1Fq2p3oHwqVPLjmZBNgU8 v2；Q-1 选 B）。
 *
 * 数据从哪来：Order List → Main manifest → Dispatch → 早班提醒发送（send_log）→ Tracking 记录（签到、Relay / Bus、Samsara、对话），
 * 后端按账号绑的公司（partner_operator_links）→ White Label 勾给它的 Rezdy agent 只留这家的单（别家的单不进浏览器）。
 * 到哪去：只读，不写回任何地方。
 *
 * - White Label 账号：看自己公司；开关关着 / 没绑公司后端 403，整页只有那一句原话。
 * - Super Admin：不管开关，用 ?operator_id= 预览（没带就选第一家），顶上黄字说明。
 * - 日期：今天往前 7 天到明天（后端 date_range）；看今天、没过 tracking_window 时 60 秒刷新一次（同 staff 页）。
 */
const POLL_MS = 60_000;

type LoadState =
  | { kind: "loading" }
  | { kind: "blocked"; message: string }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: PartnerMorningTracking };

function longDay(ymd: string): string {
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function PartnerTrackingView() {
  const vis = usePageVisibility();
  const isSuperAdmin = vis.isSuperAdmin;
  const isPhone = useIsPhone();
  const info = usePhoneInfo("About this page");

  /** 地址栏的 ?date= / ?operator_id=（第一次画时读）。 */
  const [urlRead, setUrlRead] = useState(false);
  const [date, setDate] = useState<string | null>(null);
  const [operatorId, setOperatorId] = useState<number | null>(null);
  const [operators, setOperators] = useState<PartnerOperatorOption[] | null>(
    null,
  );
  const [operatorsError, setOperatorsError] = useState<string | null>(null);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [notesRow, setNotesRow] = useState<MorningTrackingRow | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const seqRef = useRef(0);
  const redirectingRef = useRef(false);

  const redirectToLogin = useCallback(() => {
    if (redirectingRef.current) return;
    redirectingRef.current = true;
    window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const d = params.get("date");
    if (isYmd(d)) setDate(d);
    const op = Number(params.get("operator_id"));
    if (Number.isInteger(op) && op > 0) setOperatorId(op);
    setUrlRead(true);
  }, []);

  // Super Admin 预览：没带 operator_id 就读公司名单，默认第一家（下拉可换）。White Label 账号不读（后端对它 403）。
  useEffect(() => {
    if (!vis.loaded || !isSuperAdmin) return;
    const ac = new AbortController();
    fetchPartnerOperators(ac.signal).then(
      (items) => {
        if (ac.signal.aborted) return;
        setOperators(items);
        setOperatorId((cur) => cur ?? items[0]?.id ?? null);
      },
      (e) => {
        if (ac.signal.aborted) return;
        if (isStatus(e, 401)) redirectToLogin();
        else setOperatorsError(describeError(e));
      },
    );
    return () => ac.abort();
  }, [vis.loaded, isSuperAdmin, redirectToLogin]);

  /** 这次请求带不带 operator_id：只有 Super Admin 带。 */
  const askOperator = isSuperAdmin ? operatorId : null;
  const ready = urlRead && vis.loaded && (!isSuperAdmin || operatorId !== null);

  const load = useCallback(
    async (silent: boolean) => {
      const seq = ++seqRef.current;
      if (!silent) setState({ kind: "loading" });
      try {
        const data = await fetchPartnerMorningTracking(date, askOperator);
        if (seq !== seqRef.current) return;
        setState({ kind: "ready", data });
        setRefreshError(null);
        setNow(Date.now());
      } catch (e) {
        if (seq !== seqRef.current) return;
        if (isStatus(e, 401)) redirectToLogin();
        else if (isStatus(e, 403) || isStatus(e, 400))
          setState({ kind: "blocked", message: describeError(e) });
        else if (silent) setRefreshError(describeError(e));
        else setState({ kind: "error", message: describeError(e) });
      }
    },
    [date, askOperator, redirectToLogin],
  );

  useEffect(() => {
    if (ready) void load(false);
  }, [ready, load]);

  const data = state.kind === "ready" ? state.data : null;
  const shownDate = data?.date ?? date ?? "";
  const range = data?.date_range ?? null;
  const today = range?.today ?? "";
  const endMinute = data?.tracking_window.end_minute ?? null;
  const live =
    !!data &&
    shownDate === today &&
    endMinute !== null &&
    laMinuteOfDay(new Date(now)) < endMinute;

  useEffect(() => {
    if (!live) return;
    return setVisibleInterval(() => void load(true), POLL_MS);
  }, [live, load]);

  function changeDate(next: string) {
    if (!isYmd(next) || next === shownDate) return;
    if (range && (next < range.min || next > range.max)) return;
    setDate(next);
    setRefreshError(null);
    const url = new URL(window.location.href);
    url.searchParams.set("date", next);
    window.history.replaceState(window.history.state, "", url);
  }

  function changeOperator(next: number) {
    setOperatorId(next);
    const url = new URL(window.location.href);
    url.searchParams.set("operator_id", String(next));
    window.history.replaceState(window.history.state, "", url);
  }

  const rows = useMemo(
    () => (data?.rows ?? []).filter((r) => matchesSearch(r, search)),
    [data, search],
  );
  const columns = useMemo(() => partnerColumns(data?.rows ?? []), [data]);
  const stats = data ? computeStats(rows) : null;
  const noShows = rows.filter(
    (r) => r.relay_mark?.value === "no_show" || r.bus_mark?.value === "no_show",
  ).length;
  const operatorName = data?.operator.name ?? "";
  const previewName =
    operators?.find((o) => o.id === operatorId)?.name || operatorName;

  return (
    <div data-partner-page className="mx-auto max-w-[1800px] text-[#e0eaf6] [--how-bg:#0e1823] [--take-sub:#a3b8cd] [--take:#f59e0b]">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="text-[20px] font-bold text-white max-sm:text-[17px]">
          {operatorName ? `Morning Pickup — ${operatorName}` : "Morning Pickup"}
        </h1>
        {info.button}
        <span
          data-partner-refresh={live ? "live" : "off"}
          className={cn(
            "inline-flex items-center gap-1.5 text-[12px] text-[#8aa9c8]",
            info.hide,
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-[7px] rounded-full",
              live
                ? "bg-[#2ecc71] motion-safe:animate-[mt-pulse_1.8s_infinite]"
                : "bg-[#64748b]",
            )}
          />
          {live ? "Read only · refreshes every 60 seconds" : "Read only"}
        </span>
      </div>

      {isSuperAdmin ? (
        <div
          data-partner-preview
          className="mb-3 flex flex-wrap items-center gap-2 rounded-[8px] border border-[#fcd34d]/40 bg-[#fcd34d]/[.08] px-3 py-2 text-[13px] text-[#fcd34d]"
        >
          <span>
            Preview as {previewName || "a partner"}. The partner sees this page
            only when the White Label switch is on.
          </span>
          {operators && operators.length > 1 ? (
            <SelectMenu
              aria-label="Partner company"
              data-partner-operator
              tone="dark"
              value={operatorId === null ? "" : String(operatorId)}
              onChange={(next) => changeOperator(Number(next))}
              options={operators.map((o) => ({
                value: String(o.id),
                label: (o.label || o.name) + (o.live ? "" : " (switch off)"),
              }))}
              className="rounded-[6px] border border-white/15 bg-[#0e1823] px-2 py-1 text-[13px] text-white"
            />
          ) : null}
          {operatorsError ? (
            <span className="text-[#ff6b6b]">{operatorsError}</span>
          ) : operators && operators.length === 0 ? (
            <span className="text-[#ff6b6b]">
              There is no partner company to preview.
            </span>
          ) : null}
        </div>
      ) : null}

      {state.kind === "blocked" ? (
        <p
          data-partner-blocked
          className="rounded-[10px] border border-white/10 bg-[#0e1823] px-4 py-6 text-center text-[14px] text-[#ff6b6b]"
        >
          {state.message}
        </p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Previous day"
                disabled={!range || shownDate <= range.min}
                onClick={() => changeDate(shiftYmd(shownDate, -1))}
                className={NAV_BTN}
              >
                ‹
              </button>
              <input
                type="date"
                aria-label="Date"
                value={shownDate}
                min={range?.min}
                max={range?.max}
                onChange={(e) => changeDate(e.target.value)}
                className="min-w-[140px] cursor-pointer rounded-[7px] border border-white/15 bg-[#0e1823] px-2.5 py-1.5 text-center font-[inherit] text-[14px] font-semibold text-white [color-scheme:dark] outline-none focus:border-[#185FA5]"
              />
              <button
                type="button"
                aria-label="Next day"
                disabled={!range || shownDate >= range.max}
                onClick={() => changeDate(shiftYmd(shownDate, 1))}
                className={NAV_BTN}
              >
                ›
              </button>
              <button
                type="button"
                disabled={!today || shownDate === today}
                onClick={() => changeDate(today)}
                className="cursor-pointer rounded-[7px] border border-white/15 bg-[#0e1823] px-3 py-1.5 text-[12px] text-[#a0c0e0] hover:bg-[#1b2c3f] hover:text-white disabled:cursor-default disabled:opacity-50"
              >
                Today
              </button>
            </div>
            <p
              data-partner-stats
              className="flex flex-wrap items-center gap-x-2 text-[13px] text-[#a0c0e0] tabular-nums"
            >
              {stats ? (
                <>
                  <span>
                    {stats.total} {stats.total === 1 ? "guest" : "guests"} ·{" "}
                    {stats.checkedIn} checked in · {noShows} no show
                  </span>
                  <span
                    aria-hidden
                    className="h-[5px] w-[120px] overflow-hidden rounded-[3px] bg-white/[.08]"
                  >
                    <span
                      className="block h-full bg-[#22c55e]"
                      style={{ width: `${stats.rate ?? 0}%` }}
                    />
                  </span>
                  <span>{stats.rate === null ? "—" : `${stats.rate}%`}</span>
                </>
              ) : (
                "—"
              )}
            </p>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order #, name, phone…"
              aria-label="Search"
              className="w-[220px] rounded-[7px] border border-white/15 bg-[#0e1823] px-3 py-[5px] text-[13px] text-[#e0eaf6] outline-none placeholder:text-[#a3b8cd] focus:border-[#185FA5] max-sm:w-full sm:ml-auto"
            />
          </div>

          {state.kind === "error" ? (
            <TrackingBanner
              dark
              actionLabel="Retry"
              onAction={() => void load(false)}
            >
              Could not load: {state.message}
            </TrackingBanner>
          ) : null}
          {refreshError ? (
            <TrackingBanner
              dark
              actionLabel="Retry"
              onAction={() => void load(true)}
            >
              Not updating — {refreshError}
            </TrackingBanner>
          ) : null}

          {state.kind === "loading" ? (
            <p className="rounded-[10px] border border-white/10 bg-[#0e1823] p-6 text-center text-[#a3b8cd]">
              Loading…
            </p>
          ) : data && data.rows.length === 0 ? (
            <div
              data-partner-empty
              className="rounded-[10px] border border-white/10 bg-[#0e1823] px-4 py-6 text-center text-[13.5px] text-[#a0c0e0]"
            >
              {shownDate > today ? (
                <>
                  <p className="font-semibold text-white">
                    Tomorrow&apos;s list is not ready yet
                  </p>
                  <p className="mt-1">
                    Guests appear here once their pickup reminders are sent.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-semibold text-white">
                    No guests on this date
                  </p>
                  <p className="mt-1">
                    No pickup reminders were sent to your guests for{" "}
                    {longDay(shownDate)}.
                  </p>
                </>
              )}
            </div>
          ) : data && rows.length === 0 ? (
            <p className="rounded-[10px] border border-white/10 bg-[#0e1823] p-6 text-center text-[#a3b8cd]">
              No records found.
            </p>
          ) : data ? (
            isPhone ? (
              <PartnerPhoneList
                rows={rows}
                columns={columns}
                operatorId={askOperator}
                onOpenNotes={setNotesRow}
              />
            ) : (
              <section className="overflow-hidden rounded-[12px] border border-white/10 bg-[#0e1823]">
                <div className="overflow-x-auto">
                  <PartnerTable
                    rows={rows}
                    columns={columns}
                    operatorId={askOperator}
                    onOpenNotes={setNotesRow}
                  />
                </div>
              </section>
            )
          ) : null}
        </>
      )}

      <HowToUse
        dark
        title="How to use — Morning Pickup"
        items={[
          "This page shows your guests' morning pickups. It is read only and refreshes every 60 seconds while you are looking at today.",
          "Pick the date with ‹ › or the date box. You can see the last 7 days, today and tomorrow. Tomorrow's guests appear once their pickup reminders are sent.",
          "Only guests who were sent a pickup reminder are listed.",
          "Check-in shows ✓ Checked In or ⏳ Pending. Relay shows Picked up or No show from the van driver; Bus shows Boarded or No show from the guide. The small line under it is the time and the vehicle.",
          "Click a number in Bus # to see where that bus is now (opens in a new tab). A number you cannot click has no live map.",
          "Notes and WhatsApp show the latest message; click View to read the whole conversation.",
          "On a phone, each guest is one line: a green dot means checked in, a red dot means not checked in yet. Tap the line to see all details; tap it again to close.",
        ]}
      />

      {notesRow && shownDate ? (
        <PartnerNotesDialog
          key={notesRow.order_number}
          row={notesRow}
          date={shownDate}
          operatorId={askOperator}
          onClose={() => setNotesRow(null)}
          onUnauthorized={redirectToLogin}
        />
      ) : null}
    </div>
  );
}

const NAV_BTN =
  "flex size-8 cursor-pointer items-center justify-center rounded-[7px] border border-white/15 bg-[#0e1823] text-[16px] text-[#a0c0e0] hover:bg-[#1b2c3f] hover:text-white disabled:cursor-default disabled:opacity-40";
