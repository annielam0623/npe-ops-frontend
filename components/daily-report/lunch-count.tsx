"use client";

import { Fragment, useEffect, useRef, useState } from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import {
  fetchLunchCount,
  MEALS,
  mealTotal,
  type LunchCount,
  type LunchCountBus,
  type LunchCountRestaurant,
} from "@/lib/dor-lunch-api";
import { laToday } from "@/lib/la-date";
import { cn } from "@/lib/utils";
import type {
  LunchCounts3,
  LunchGuideConfirm,
  LunchMeal,
  LunchOfficeEdit,
  LunchStaffMeal,
  LunchStaffRole,
} from "@/types";

import { formatWhen } from "./config";
import { LUNCH_LAB } from "./lunch-staff";

/**
 * G512 给餐馆的报数表（样稿 docs/previews/crew-meal，Annie 2026-12-31「我们在lunch里的总的统计表截屏发给餐馆，
 * 这一步由办公室来做」）。白色那一块（data-count-sheet）就是截屏的范围：状态条、日期、客人表、员工表；
 * 黄字提醒和 Guide confirms 在外面，餐馆看不到。
 *
 * 数据从哪来：Bus Manifest 的车和客人、导游手机上的 Confirm lunch、office 5:40 AM 以后改的数，全由
 * GET /api/operation-reports/lunch-count 算好；到哪去：office 截屏发餐馆，系统不发。
 */

/** 名字、身份在报数表和确认信息里的写法（照 Annie 给的图）。 */
export const SHEET_ROLE: Record<LunchStaffRole, string> = {
  guide: "Tour Guide",
  driver: "Driver",
  driver_guide: "Driver Guide",
  other: "Other",
};

export function mealName(m: LunchMeal | null | undefined): string {
  return MEALS.find((x) => x.key === m)?.long ?? "Not picked";
}

export function guestLine(t: LunchCounts3): string {
  return `Guests: ${MEALS.map((m) => `${m.long} ${t[m.key]}`).join(" · ")}`;
}

/** 「Staff: Maria (Tour Guide) Turkey · …」；没人 ⇒ 空。 */
function staffLine(staff: LunchStaffMeal[]): string {
  const people = staff.filter((p) => p.name.trim());
  return people.length
    ? `Staff: ${people.map((p) => `${p.name} (${SHEET_ROLE[p.role]}) ${mealName(p.meal)}`).join(" · ")}`
    : "";
}

/** 谁几点确认 / 改的 + 现在算数的那份（office 改过用改后的）。列表每台车下面和报数表右边共用。 */
export function LunchConfirmText({
  confirm,
  edit,
}: {
  confirm: LunchGuideConfirm | null;
  edit: LunchOfficeEdit | null;
}) {
  const used = edit ?? confirm;
  if (!used)
    return (
      <p data-confirm-text="none" className="m-0 font-bold text-[#fbbf24]">
        Not confirmed
      </p>
    );
  const staff = staffLine(used.staff);
  return (
    <div data-confirm-text={edit ? "office" : "guide"} className="[overflow-wrap:anywhere]">
      {confirm ? (
        <p className="m-0">
          <span className="font-bold text-[#4ade80]">Confirmed</span> by {confirm.by || "the guide"} ·{" "}
          {formatWhen(confirm.at)}
          {confirm.late ? <b className="text-[#fbbf24]"> · Late</b> : null}
        </p>
      ) : (
        <p className="m-0 font-bold text-[#fbbf24]">Not confirmed by the guide</p>
      )}
      {edit ? (
        <p data-confirm-office className="m-0 font-bold text-[#fb923c]">
          {confirm ? "Changed" : "Entered"} by {edit.by || "the office"} · {formatWhen(edit.at)}
        </p>
      ) : null}
      <p className="m-0">
        {guestLine(used.totals)} · <b>Total {mealTotal(used.totals)}</b>
      </p>
      {staff ? <p className="m-0 text-[#5eead4]">{staff}</p> : null}
    </div>
  );
}

const DAY_LABEL = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
function dayLabel(ymd: string): string {
  return DAY_LABEL.format(new Date(`${ymd}T12:00:00Z`)).replace(",", "");
}

const NONE: LunchCounts3 = { turkey: 0, veggie: 0, beef: 0 };
const CELL = "border border-[#bdbdbd] px-[9px] py-[5px] text-center text-[13.5px]";
const TOT = cn(CELL, "border-t-2 border-t-[#111] font-bold");
const TITLE = "mt-3.5 mb-[5px] font-bold";
const TOUR_ROW = "border border-[#bdbdbd] bg-[#f1f1f1] px-[9px] py-[5px] text-left text-[13.5px] font-bold";
const ROLE_BG: Record<LunchStaffRole, string> = {
  guide: "bg-[#c3e6b5]",
  driver: "bg-[#bcd7f5]",
  driver_guide: "bg-[#d9c6f0]",
  other: "bg-[#eaf7f0]",
};
const MEAL_BG: Record<LunchMeal, string> = {
  turkey: "bg-[#ffd9a0]",
  veggie: "bg-[#cdeab0]",
  beef: "bg-[#f8c4cc]",
};
const WAIT = "bg-[#fde68a] font-bold text-[#7c2d12]";

/** 一张表里有几个团时，车前面带团名（字母每个团各排各的，两个团都可以有 A）。 */
function rowName(b: LunchCountBus, manyTours: boolean): string {
  if (!b.letter) return b.tour;
  return manyTours ? `${b.tour} Bus ${b.letter}` : `Bus ${b.letter}`;
}

function StateStrip({ table, manyTours }: { table: LunchCountRestaurant; manyTours: boolean }) {
  const n = table.buses.length;
  const missing = table.buses.filter((b) => !b.confirmed).map((b) => rowName(b, manyTours));
  const [cls, text] = {
    preliminary: ["bg-[#e2e8f0] text-[#111]", "PRELIMINARY COUNT · day before the tour"],
    not_final: [
      "bg-[#b91c1c] text-white",
      `NOT FINAL${missing.length ? ` · ${missing.join(", ")} not confirmed` : ""}`,
    ],
    may_change: ["bg-[#fde68a] text-[#5b3a00]", "MAY STILL CHANGE · until 5:40 AM"],
    final: [
      "bg-[#15803d] text-white",
      n === 1 ? "FINAL COUNT · bus confirmed" : `FINAL COUNT · all ${n} buses confirmed`,
    ],
  }[table.state];
  return (
    <div
      data-count-state={table.state}
      className={cn("mb-2.5 rounded-[5px] px-2.5 py-1.5 font-bold", cls)}
    >
      {text}
    </div>
  );
}

function CountSheet({ date, before, table }: { date: string; before: boolean; table: LunchCountRestaurant }) {
  const { buses } = table;
  const manyTours = new Set(buses.map((b) => b.manifest_id)).size > 1;
  const all = before || table.confirmed_count === buses.length;
  const none = !before && table.confirmed_count === 0;
  const tourRow = (i: number, span: number) =>
    manyTours && (i === 0 || buses[i - 1].manifest_id !== buses[i].manifest_id) ? (
      <tr data-count-tour>
        <td colSpan={span} className={TOUR_ROW}>
          {buses[i].tour}
        </td>
      </tr>
    ) : null;
  // 超过 6 台车：客人表、员工表左右并排，一屏截得下（样稿「我们补的」）。
  const wide = buses.length > 6;
  return (
    <div
      data-count-sheet={table.restaurant}
      className={cn(
        "w-full rounded-lg bg-white px-[18px] py-4 font-[Arial,sans-serif] text-[14px] leading-[1.45] text-[#111] max-sm:px-2.5",
        wide ? "max-w-[1240px]" : "max-w-[660px]",
      )}
    >
      <StateStrip table={table} manyTours={manyTours} />
      <div className="mb-2.5 font-bold">Service Date: {date.replaceAll("-", "/")}</div>
      <div
        data-count-wide={wide ? "" : undefined}
        className={cn("overflow-x-auto", wide && "grid grid-cols-[minmax(500px,1.2fr)_minmax(440px,1fr)] items-start gap-5")}
      >
        <div>
          <div className={TITLE}>Guest Meals (charged)</div>
          <table data-count-guests className="w-full min-w-[500px] border-collapse">
            <thead>
              <tr>
                {["NPE Bus", "Tour Guide", ...MEALS.map((m) => m.long), "Total"].map((h) => (
                  <th key={h} className={cn(CELL, "bg-[#d9d9d9]")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {buses.map((b, i) => (
                <Fragment key={`${b.manifest_id}|${b.bus_key}|${b.letter}`}>
                  {tourRow(i, 6)}
                  <tr data-count-bus={`${b.manifest_id}|${b.letter}`}>
                    <td className={CELL}>
                      {b.letter}
                      {b.late ? <b> (Late)</b> : null}
                    </td>
                    <td className={cn(CELL, "text-left")}>{b.letter ? b.guide_name : ""}</td>
                    {b.totals ? (
                      <>
                        {MEALS.map((m) => (
                          <td key={m.key} className={CELL}>
                            {b.totals![m.key]}
                          </td>
                        ))}
                        <td className={cn(CELL, "font-bold")}>{mealTotal(b.totals)}</td>
                      </>
                    ) : (
                      <td colSpan={4} className={cn(CELL, WAIT)}>
                        Not confirmed
                      </td>
                    )}
                  </tr>
                </Fragment>
              ))}
              <tr data-count-total>
                <td colSpan={2} className={TOT}>
                  {all
                    ? "Total"
                    : buses.some((b) => !b.letter)
                      ? "Not confirmed"
                      : `${table.confirmed_count} of ${buses.length} buses only`}
                </td>
                {MEALS.map((m) => (
                  <td key={m.key} className={TOT}>
                    {none ? "—" : table.totals[m.key]}
                  </td>
                ))}
                <td className={TOT}>{none ? "—" : mealTotal(table.totals)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div>
          <div className={TITLE}>Staff Meals (complimentary – no charge)</div>
          <table data-count-staff className="w-full min-w-[440px] border-collapse">
            <thead>
              <tr>
                {["NPE Bus", "Name", "Role", "Meal"].map((h) => (
                  <th key={h} className={cn(CELL, "bg-[#a9dcc3]")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {buses.map((b, i) => (
                <Fragment key={`${b.manifest_id}|${b.bus_key}|${b.letter}`}>
                  {tourRow(i, 4)}
                  {b.staff.map((p, j) => (
                    <tr key={`${j}|${p.name}`} data-count-person={`${b.manifest_id}|${b.letter}`}>
                      {/* 一台车两个人：车字母合成一格（Annie 12-31「一台bus两个人就把这个bus 的letter合并了」）。 */}
                      {j === 0 ? (
                        <td rowSpan={b.staff.length} className={cn(CELL, "bg-[#eaf7f0] align-middle")}>
                          {b.letter}
                        </td>
                      ) : null}
                      <td className={cn(CELL, "bg-[#eaf7f0] text-left [overflow-wrap:anywhere]")}>
                        {p.name.trim() || "Not assigned yet"}
                      </td>
                      <td className={cn(CELL, ROLE_BG[p.role])}>{SHEET_ROLE[p.role]}</td>
                      <StaffMealCell before={before} bus={b} person={p} />
                    </tr>
                  ))}
                </Fragment>
              ))}
              <tr data-count-staff-total>
                <td colSpan={3} className={TOT}>
                  Total staff meals
                </td>
                <td className={TOT}>{table.staff_total}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function StaffMealCell({ before, bus, person }: { before: boolean; bus: LunchCountBus; person: LunchStaffMeal }) {
  if (before || !person.name.trim()) return <td className={cn(CELL, "bg-[#eaf7f0]")} />;
  if (!bus.confirmed) return <td className={cn(CELL, WAIT)}>Not confirmed</td>;
  return (
    <td className={cn(CELL, person.meal ? MEAL_BG[person.meal] : "bg-[#eaf7f0]")}>{mealName(person.meal)}</td>
  );
}

/** 白表下面的黄字（不在截屏范围里）。 */
function countNotes(table: LunchCountRestaurant, before: boolean): string[] {
  const manyTours = new Set(table.buses.map((b) => b.manifest_id)).size > 1;
  const out: string[] = [];
  for (const b of table.buses) {
    if (b.unassigned)
      out.push(
        `${b.tour}, Bus ${b.letter}: ${b.guests} guest${b.guests === 1 ? " is" : "s are"} not on a bus yet.${before ? "" : " Put them on a bus in Dispatch first."}`,
      );
    else if (!b.letter) out.push(`${b.tour}: Buses need letters in Dispatch.`);
    if (b.changed_since_confirm)
      out.push(`${rowName(b, manyTours)}: changed after it was confirmed. The guide has not confirmed again.`);
  }
  return out;
}

function NoRestaurant({ date, table }: { date: string; table: LunchCountRestaurant }) {
  const head = ["Tour", "NPE Bus", ...MEALS.map((m) => m.long), "Total", "Staff meals"];
  const cell = "border border-white/[.16] px-[13px] py-1 text-center max-sm:px-1.5";
  return (
    <section data-count-none={date} className="mt-4">
      <p className={cn(LUNCH_LAB, "m-0")}>No restaurant set · {dayLabel(date)}</p>
      <p className="m-0 mb-1.5 text-[12px] text-white/60">
        These tours have lunch but no restaurant. Set one on Supplier › Restaurant.
      </p>
      <div className="overflow-x-auto">
        <table className="border-collapse text-[13px]">
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} className={cn(cell, "text-[11.5px] text-white/60")}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.buses.map((b) => (
              <tr key={`${b.manifest_id}|${b.bus_key}|${b.letter}`}>
                <td className={cn(cell, "text-left font-bold")}>{b.tour}</td>
                <td className={cell}>{b.letter}</td>
                {b.totals ? (
                  <>
                    {MEALS.map((m) => (
                      <td key={m.key} className={cell}>
                        {b.totals![m.key]}
                      </td>
                    ))}
                    <td className={cn(cell, "font-bold")}>{mealTotal(b.totals ?? NONE)}</td>
                  </>
                ) : (
                  <td colSpan={4} className={cn(cell, "text-[#fbbf24]")}>
                    Not confirmed
                  </td>
                )}
                <td className={cell}>{b.staff.filter((p) => p.name.trim()).length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** 当天的表每分钟自己重读一次（5:40 AM 前后导游还在确认）；读到变化就叫列表一起重读，两边的数一致。 */
const REFRESH_MS = 60_000;

/** 一天的报数表：一家餐馆一张，没设餐馆的团单独一组。后端还没有这个接口（404）⇒ 什么都不出。 */
export function RestaurantCounts({
  date,
  reloadKey,
  onChanged,
  onUnauthorized,
}: {
  date: string;
  reloadKey: number;
  onChanged: () => void;
  onUnauthorized: () => void;
}) {
  const [data, setData] = useState<LunchCount | null>(null);
  const [error, setError] = useState("");
  const last = useRef("");
  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    onChangedRef.current = onChanged;
  });

  useEffect(() => {
    const controller = new AbortController();
    const load = (auto: boolean) =>
      fetchLunchCount(date, controller.signal)
        .then((d) => {
          if (controller.signal.aborted) return;
          const text = JSON.stringify(d);
          const changed = last.current !== "" && last.current !== text;
          last.current = text;
          setData(d);
          setError("");
          if (auto && changed) onChangedRef.current();
        })
        .catch((e) => {
          if (controller.signal.aborted) return;
          if (isStatus(e, 401)) onUnauthorized();
          else if (isStatus(e, 404) || isStatus(e, 403)) setData(null);
          else {
            // 读不到就不留旧表：旧的数不能被当成新的截屏发出去。
            setData(null);
            setError(describeError(e));
          }
        });
    void load(false);
    if (date !== laToday()) return () => controller.abort();
    const refresh = () => {
      if (document.visibilityState === "visible") void load(true);
    };
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [date, reloadKey, onUnauthorized]);

  if (error)
    return (
      <p role="alert" data-count-error className="m-0 text-[12px] text-[#f87171]">
        Failed to load the restaurant count: {error}
      </p>
    );
  if (!data || data.date !== date || !data.restaurants.length) return null;
  const before = data.day === "before";
  const named = data.restaurants.filter((r) => r.restaurant.trim());
  const unset = data.restaurants.filter((r) => !r.restaurant.trim());
  return (
    <div data-restaurant-counts={date} className="flex flex-col gap-4">
      {named.map((t) => {
        const notes = countNotes(t, before);
        const manyTours = new Set(t.buses.map((b) => b.manifest_id)).size > 1;
        return (
          <section key={t.restaurant} data-count-restaurant={t.restaurant}>
            <p className={cn(LUNCH_LAB, "m-0 mb-1.5")}>
              Restaurant count · {dayLabel(date)} · {t.restaurant}
            </p>
            <div className="flex flex-wrap items-start gap-4">
              <CountSheet date={date} before={before} table={t} />
              {before ? null : (
                <div data-count-confirms className="min-w-0 flex-[1_1_280px] text-[13px]">
                  <p className={cn(LUNCH_LAB, "m-0 mb-1")}>Guide confirms</p>
                  {t.buses
                    .filter((b) => b.letter && !b.unassigned)
                    .map((b) => (
                      <div
                        key={`${b.manifest_id}|${b.bus_key}`}
                        data-count-confirm={`${b.manifest_id}|${b.letter}`}
                        className="border-t border-white/[.14] py-2"
                      >
                        <b>{rowName(b, manyTours)}</b>
                        <LunchConfirmText confirm={b.guide_confirm ?? null} edit={b.office_edit ?? null} />
                      </div>
                    ))}
                </div>
              )}
            </div>
            {notes.length ? (
              <div data-count-notes className="mt-2 text-[13px] text-[#fbbf24]">
                {notes.map((n) => (
                  <p key={n} className="m-0">
                    {n}
                  </p>
                ))}
              </div>
            ) : null}
          </section>
        );
      })}
      {unset.map((t) => (
        <NoRestaurant key="none" date={date} table={t} />
      ))}
    </div>
  );
}
