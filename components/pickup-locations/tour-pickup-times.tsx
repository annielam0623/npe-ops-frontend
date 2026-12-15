"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { TimePicker } from "@/components/schedule/time-picker";
import { usePhoneInfo } from "@/components/ui/phone";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  fetchTourPickupTimes,
  saveTourPickupTimes,
} from "@/lib/pickup-locations-api";
import { formatClock } from "@/lib/schedule-time";
import { cn } from "@/lib/utils";
import type {
  PickupLocation,
  TourPickupChange,
  TourPickupTimes,
} from "@/types";

import {
  BTN_SUBMIT_CLASS,
  CARD_CLASS,
  CARD_HEADER_CLASS,
  CARD_TITLE_CLASS,
  HEADER_SEARCH_CLASS,
  resultClass,
  TBODY_CLASS,
  TH_CLASS,
  TR_CLASS,
} from "./legacy-ui";

/**
 * Tour pickup times（Annie 2026-12-14「Q1 Q2 都按推荐，动手」，preview
 * https://claude.ai/artifact/NvWQxUpeqUGRJA5Yt3DgLs 版本 1797273322-71bb）：
 * Tour bus 块下面另一张卡片。每家 tour bus 酒店一行（停用的不出）、每个团型一列（照后端 tour_types 顺序），
 * 每格是大巴到酒店的时间，下面灰字「Guest h:mm」（减 15 分钟，只显示）。空 = 不比对。
 * 全站规矩：改过的格先暂存（橙色 + Not saved yet），按蓝色 Save 一次批量 PUT；成功绿字、失败红字（后端 detail 原文）。
 * 后端还没上线（GET 404）时整张卡片不出。
 */

/** 客人拿到的时间：大巴到酒店前 15 分钟（跨午夜照样往前推）。 */
export const GUEST_LEAD_MINUTES = 15;

export function guestTime(stop: string): string {
  const [h, m] = stop.split(":").map(Number);
  const x = (h * 60 + m - GUEST_LEAD_MINUTES + 1440) % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
}

const cellKey = (locationId: number, tourType: string) =>
  `${locationId}|${tourType}`;

type LoadState =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: TourPickupTimes };

type SaveResult = { tone: "ok" | "error"; text: string } | null;

export function TourPickupTimesCard({
  locations,
  refreshKey,
  onDirty,
  onSaved,
  onAvailable,
  onUnauthorized,
}: {
  /** 页面上的全部接客点（含停用）：停用的酒店不出行。 */
  locations: PickupLocation[];
  /** 页面上别处改了接客点（加酒店、勾 Tour bus、停用…）就 +1：重拉一次，没存的格子保留。 */
  refreshKey: number;
  onDirty: (dirty: boolean) => void;
  /** 存好了：Action Log 重拉（logVersion+1）。 */
  onSaved: () => void;
  /** 后端有没有这组接口（GET 成功 = true、404 = false）：How to use 据此出不出这几条。 */
  onAvailable?: (ok: boolean) => void;
  onUnauthorized: () => void;
}) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  /** 没存的改动：key → 新值（"" = 清掉）。 */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<SaveResult>(null);
  /** 重拉后丢掉了已不在名单上的酒店 / 团型的没存格（后端 F1）：出一行红字，下次改格或存好收起。 */
  const [dropped, setDropped] = useState(false);
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const locationsRef = useRef(locations);
  locationsRef.current = locations;
  const info = usePhoneInfo("About tour pickup times", { onPaper: true });
  const unauthorizedRef = useRef(onUnauthorized);
  unauthorizedRef.current = onUnauthorized;
  const availableRef = useRef(onAvailable);
  availableRef.current = onAvailable;

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const data = await fetchTourPickupTimes(controller.signal);
        if (controller.signal.aborted) return;
        setState({ kind: "ready", data });
        availableRef.current?.(true);
        // 没存的格子里，酒店已不在 tour bus 名单（停用 / 取消 Tour bus）或团型已不在 tour_types 的，
        // 存的时候后端整批 400、之后怎么改都存不进 ⇒ 重拉成功就丢掉，并告诉 staff。
        const inactiveNow = new Set(
          locationsRef.current
            .filter((l) => l.is_active === false)
            .map((l) => l.id),
        );
        const locIds = new Set(
          data.locations
            .map((l) => l.location_id)
            .filter((id) => !inactiveNow.has(id)),
        );
        const types = new Set(data.tour_types.map((t) => t.key));
        const keep: Record<string, string> = {};
        let lost = 0;
        for (const [k, v] of Object.entries(draftsRef.current)) {
          const i = k.indexOf("|");
          if (locIds.has(Number(k.slice(0, i))) && types.has(k.slice(i + 1)))
            keep[k] = v;
          else lost += 1;
        }
        if (lost) {
          setDrafts(keep);
          setDropped(true);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) unauthorizedRef.current();
        else if (isStatus(error, 404)) {
          setState({ kind: "missing" });
          availableRef.current?.(false);
        } else setState({ kind: "error", message: describeError(error) });
      }
    })();
    return () => controller.abort();
  }, [reloadKey, refreshKey]);

  const saved = useMemo(() => {
    const m = new Map<string, string>();
    if (state.kind === "ready")
      for (const t of state.data.times)
        if (t.stop_time)
          m.set(cellKey(t.location_id, t.tour_type), t.stop_time);
    return m;
  }, [state]);

  const dirtyCount = Object.keys(drafts).length;
  useEffect(() => {
    onDirty(dirtyCount > 0);
  }, [dirtyCount, onDirty]);

  if (state.kind === "missing") return null;

  const inactive = new Set(
    locations.filter((l) => l.is_active === false).map((l) => l.id),
  );
  const tourTypes = state.kind === "ready" ? state.data.tour_types : [];
  const hotels =
    state.kind === "ready"
      ? state.data.locations
          .filter((l) => !inactive.has(l.location_id))
          .sort((a, b) => a.hotel_name.localeCompare(b.hotel_name))
      : [];
  const q = search.trim().toLowerCase();
  const shown = q
    ? hotels.filter((h) => h.hotel_name.toLowerCase().includes(q))
    : hotels;
  const timeCount = hotels.reduce(
    (n, h) =>
      n +
      tourTypes.filter((t) => saved.has(cellKey(h.location_id, t.key))).length,
    0,
  );

  function setCell(locationId: number, tourType: string, value: string) {
    const k = cellKey(locationId, tourType);
    const old = saved.get(k) ?? "";
    setDrafts((d) => {
      const next = { ...d };
      if (value === old) delete next[k];
      else next[k] = value;
      return next;
    });
    setResult(null);
    setDropped(false);
  }

  async function save() {
    if (!dirtyCount || saving) return;
    const changes: TourPickupChange[] = Object.entries(drafts).map(([k, v]) => {
      const i = k.indexOf("|");
      return {
        location_id: Number(k.slice(0, i)),
        tour_type: k.slice(i + 1),
        stop_time: v || null,
      };
    });
    setSaving(true);
    setResult(null);
    try {
      const data = await saveTourPickupTimes(changes);
      setState({ kind: "ready", data });
      setDrafts({});
      setDropped(false);
      setResult({ tone: "ok", text: "✓ Saved" });
      onSaved();
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setResult({ tone: "error", text: describeError(error) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={CARD_CLASS} data-block="tour-times">
      <div className={CARD_HEADER_CLASS}>
        <h2 className={CARD_TITLE_CLASS}>
          Tour pickup times
          {info.button}
          {state.kind === "ready" ? (
            <span
              className="ml-2 text-[12px] font-normal text-[#6b7280] night:text-white/45"
              data-tour-times-count
            >
              {timeCount} {timeCount === 1 ? "time" : "times"} · {hotels.length}{" "}
              {hotels.length === 1 ? "hotel" : "hotels"}
            </span>
          ) : null}
        </h2>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search hotel…"
          aria-label="Search hotel"
          data-tour-times-search
          className={HEADER_SEARCH_CLASS}
        />
      </div>
      <p
        className={cn(
          "border-b-[0.5px] border-black/[.08] bg-[#f7f7f5] px-4 py-2 text-[12px] text-[#1a1a1a] night:border-white/10 night:bg-white/[.03] night:text-white/75",
          info.hide,
        )}
      >
        Time the bus arrives at the hotel. Guests are told 15 minutes earlier.
        An empty cell means no check for that hotel and tour.
      </p>

      {state.kind === "loading" ? (
        <p className="px-4 py-3 text-[12px] text-[#6b7280] night:text-white/45">
          Loading…
        </p>
      ) : state.kind === "error" ? (
        <p className="px-4 py-3 text-[12px]" role="alert">
          <span className={resultClass("error")}>
            Could not load tour pickup times: {state.message}
          </span>{" "}
          <button
            type="button"
            onClick={() => {
              setState({ kind: "loading" });
              setReloadKey((k) => k + 1);
            }}
            className="cursor-pointer text-[12px] underline"
          >
            Retry
          </button>
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12px]">
              <thead>
                <tr>
                  <th
                    className={cn(
                      TH_CLASS,
                      "sticky left-0 z-[1] min-w-[170px] whitespace-nowrap",
                    )}
                  >
                    Hotel
                  </th>
                  {tourTypes.map((t) => (
                    <th
                      key={t.key}
                      data-tour-type={t.key}
                      className={cn(TH_CLASS, "whitespace-nowrap")}
                    >
                      {t.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={TBODY_CLASS}>
                {shown.length === 0 ? (
                  <tr>
                    <td
                      colSpan={tourTypes.length + 1}
                      className="px-3 py-[9px] text-[#6b7280] night:text-white/45"
                    >
                      {hotels.length === 0
                        ? "No tour bus hotels yet."
                        : "No hotel matches your search."}
                    </td>
                  </tr>
                ) : (
                  shown.map((h) => (
                    <tr
                      key={h.location_id}
                      className={TR_CLASS}
                      data-tour-times-row={h.location_id}
                    >
                      <td className="sticky left-0 z-[1] min-w-[170px] bg-paper px-3 py-[7px] align-top font-semibold night:bg-[#14161a]">
                        {h.hotel_name}
                      </td>
                      {tourTypes.map((t) => {
                        const k = cellKey(h.location_id, t.key);
                        const dirty = k in drafts;
                        const value = dirty ? drafts[k] : (saved.get(k) ?? "");
                        return (
                          <td
                            key={t.key}
                            data-tour-time-cell={k}
                            data-dirty={dirty ? "" : undefined}
                            className={cn(
                              "min-w-[110px] px-2.5 py-[7px] align-top",
                              dirty && "bg-[#fff7e6] night:bg-amber-400/10",
                            )}
                          >
                            <span
                              className={cn(
                                "inline-block rounded-[6px]",
                                dirty && "ring-1 ring-[#d97706]",
                              )}
                            >
                              <TimePicker
                                tone="light"
                                allowEmpty
                                ariaLabel={`${h.hotel_name} · ${t.label}`}
                                value={value}
                                className={cn(
                                  "w-[96px]",
                                  !value && "border-dashed",
                                )}
                                onChange={(v) =>
                                  setCell(h.location_id, t.key, v)
                                }
                              />
                            </span>
                            <span
                              className="mt-0.5 block text-[11px] text-[#6b7280] night:text-white/45"
                              data-guest-time
                            >
                              {value
                                ? `Guest ${formatClock(guestTime(value))}`
                                : " "}
                            </span>
                            {dirty ? (
                              <span
                                className="block text-[11px] text-[#b45309] night:text-amber-300"
                                data-cell-unsaved
                              >
                                Not saved yet
                              </span>
                            ) : null}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t-[0.5px] border-black/[.08] px-4 py-2.5 night:border-white/10">
            <button
              type="button"
              disabled={!dirtyCount || saving}
              onClick={() => void save()}
              data-tour-times-save
              className={BTN_SUBMIT_CLASS}
            >
              {saving ? "Saving…" : "Save"}
            </button>
            {dropped ? (
              <span
                role="alert"
                data-tour-times-dropped
                className={resultClass("error")}
              >
                Unsaved changes for hotels or tours no longer on the Tour bus
                list were dropped.
              </span>
            ) : null}
            {result ? (
              <span
                role={result.tone === "error" ? "alert" : "status"}
                data-tour-times-result={result.tone}
                className={resultClass(result.tone)}
              >
                {result.text}
              </span>
            ) : null}
            {dirtyCount ? (
              <span
                className="text-[12px] text-[#b45309] night:text-amber-300"
                data-tour-times-pending
              >
                {dirtyCount} {dirtyCount === 1 ? "change" : "changes"} not saved
                yet
              </span>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
