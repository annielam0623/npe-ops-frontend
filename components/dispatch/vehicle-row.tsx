"use client";

import { useEffect, useRef, useState } from "react";

import { useViewOnly } from "@/components/ui/view-only";
import {
  isCclRemoved,
  isKeepPending,
  markKeep,
  undoKeep,
} from "@/lib/ccl-removed";

import { useCclKeep } from "./ccl-keep";
import { cn } from "@/lib/utils";
import {
  BUS_LETTER_MAX,
  busLetterProblem,
  isTypedBusLetter,
  normBusLetter,
} from "@/lib/bus-letter";
import type { DispatchDay, DispatchPrivateOrder, DispatchRow } from "@/types";

import { RowSave, type UnitSaveState } from "./unit-save";
import {
  plural,
  relayFillState,
  relaySeatShortHint,
  relaySeatShortTitle,
  seatShortHint,
  seatShortTitle,
  type RelayFill,
  type RelaySeatShort,
  type SeatShort,
} from "./seat-short";

import {
  alsoDriving as alsoBy,
  alsoOnVans as alsoOn,
  assistantWarnings,
  canRun,
  cclUnmatchedKept,
  isDriverGuide,
  isRelay,
  META,
  hasDriver,
  type Lookup,
  NAME_MAX,
  secOf,
  type ShuttleAsk,
  shuttleStopList,
  TOUR_NAME_MAX,
  applyPickupSuggest,
} from "./config";
import {
  canSeatDown,
  canSeatUp,
  hasSeatUp,
  overCaps,
  effectiveSeats,
  isLargeBus,
} from "./seat-adjust";
import {
  SelectMenu,
  type SelectMenuItem,
  type SelectMenuOption,
} from "@/components/ui/select-menu";

const TYPE_NEW = "__type";
const TYPED_KEEP = "__typed";
const DRIVER_GUIDE = "__dg";
/**
 * 司机 / 导游下拉最后的「手打一个名字」：打字筛选时不被筛掉（pinned）；一个都对不上时紧接在黄底提示下面、默认停在它上面
 * （Annie 2026-12-15 原话「如果没有match的名字，手打的提示就要调上来让staff看到」）。
 */
const TYPE_NEW_OPTION: SelectMenuOption = {
  value: TYPE_NEW,
  label: "Not in the list? Type a name...",
  pinned: true,
};

/**
 * Private Tour 手填接客酒店（后端方案 PrivateTour_手填接客酒店_方案_2026-12-27 第 4 节）：Add hotel 下拉最后一项，
 * 同司机 / 导游「Not in the list? Type a name...」的样子（pinned，打字对不上时紧接在黄底提示下面）。只给这一台车，不进 Pickup Locations。
 */
const TYPE_HOTEL = "__typehotel";
/** 后端 dispatch_assignment.pickup_typed 最长 120 字。 */
const PICKUP_TYPED_MAX = 120;

/** 弹框要一个名字；取消或空 ⇒ null。空格规整、超长说出来让人改短（不悄悄截断）。 */
function askText(
  question: string,
  current: string | null,
  limit: number,
): string | null {
  let v = window.prompt(question, current || "");
  while (v !== null) {
    v = v.split(/\s+/).filter(Boolean).join(" ");
    if (!v) return null;
    if (v.length <= limit) return v;
    v = window.prompt(
      `That is longer than ${limit} characters - please shorten it.\n${question}`,
      v,
    );
  }
  return null;
}

/** G485：手填 bus letter。规整同后端（单个 a–g 变大写）；控制字符说出来让人重打。取消 / 空 ⇒ null。 */
function askBusLetter(current: string | null): string | null {
  const question = "Type the bus letter, e.g. H or VIP.";
  let v = askText(question, current, BUS_LETTER_MAX);
  while (v !== null) {
    const problem = busLetterProblem(v);
    if (!problem) return normBusLetter(v);
    v = askText(`${problem}\n${question}`, v, BUS_LETTER_MAX);
  }
  return null;
}

/** Private Tour 手填酒店；取消 / 空 ⇒ null（不改）。 */
function askHotel(current: string | null): string | null {
  return askText(
    "Type the guest's hotel for this Private Tour vehicle. It is only for this vehicle and is not added to Pickup Locations.",
    current,
    PICKUP_TYPED_MAX,
  );
}

function askName(role: "driver" | "guide", current: string | null) {
  return askText(
    `Type the ${role}'s name. This person is not in Human Resource yet - Annie will get an email to add them.`,
    current,
    NAME_MAX,
  );
}

/**
 * 改一个框之后的新行；取消（手填弹框点了取消）⇒ null。规则同旧页面的 change 处理。
 */
export function applyField(
  r: DispatchRow,
  field: "driver" | "vehicle" | "tour" | "guide" | "bus",
  value: string,
  L: Lookup,
): DispatchRow | null {
  if (value === TYPED_KEEP) return null;
  const n: DispatchRow = { ...r, location_ids: [...r.location_ids] };
  if (field === "driver") {
    // 原来是 Driver Guide ⇒ 导游跟着换：新司机也是 Driver + Guide 就跟过去，不是就清空。
    const wasDG =
      isDriverGuide(r) ||
      (!!r.driver_typed_name && r.guide_typed_name === r.driver_typed_name) ||
      (!!r.ccl &&
        r.ccl.is_driver_guide &&
        !r.guide_hr_id &&
        !r.guide_typed_name &&
        !isRelay(r.shift));
    let typed: string | null = null;
    if (value === TYPE_NEW) {
      typed = askName("driver", r.driver_typed_name);
      if (!typed) return null;
    }
    n.driver_hr_id = typed || !value ? null : Number(value);
    n.driver_typed_name = typed;
    n.driver_name = null;
    if (wasDG) {
      const d = L.driver(n.driver_hr_id);
      n.guide_hr_id =
        !typed &&
        n.driver_hr_id &&
        (d?.position === "both" || (r.ccl && r.ccl.is_driver_guide))
          ? n.driver_hr_id
          : null;
      n.guide_typed_name = typed && !isRelay(r.shift) ? typed : null;
      n.guide_name = null;
    }
  } else if (field === "vehicle") {
    n.vehicle_id = value ? Number(value) : null;
    // 换了车，上一台车的座位调整不跟着走（车型不同，规则也不同）。
    if (r.seat_adjustment) n.seat_adjustment = 0;
  } else if (field === "tour") {
    if (value === TYPE_NEW) {
      const name = askText(
        "Type the tour name for this Private Tour vehicle:",
        r.custom_tour_name,
        TOUR_NAME_MAX,
      );
      if (!name) return null;
      n.custom_tour_name = name;
      n.manifest_id = null;
    } else {
      n.manifest_id = value ? Number(value) : null;
      n.custom_tour_name = null;
    }
  } else if (field === "guide") {
    let gtyped: string | null = null;
    if (value === TYPE_NEW) {
      gtyped = askName("guide", r.guide_typed_name);
      if (!gtyped) return null;
    }
    n.guide_hr_id = gtyped
      ? null
      : value === DRIVER_GUIDE
        ? r.driver_hr_id
        : value
          ? Number(value)
          : null;
    n.guide_typed_name = gtyped;
    n.guide_name = null;
  } else if (field === "bus") {
    // G485（Annie 12-26「再多一个手填的选项，就跟司机和导游的名字一样那种」）：Type a bus letter... ⇒ 弹框；取消 = 不改。
    if (value === TYPE_NEW) {
      const typed = askBusLetter(r.bus_label);
      if (!typed) return null;
      n.bus_label = typed;
    } else n.bus_label = value || null;
  }
  return n;
}

// ── 下拉 ──

function DriverSelect({
  row,
  L,
  onPick,
}: {
  row: DispatchRow;
  L: Lookup;
  onPick: (value: string) => void;
}) {
  const sel = row.driver_hr_id;
  const cands = new Set((row.ccl?.driver_candidates ?? []).map((c) => c.id));
  let shown = 0;
  let ticked = 0;
  let found = false;
  const top: SelectMenuOption[] = [];
  const rest: SelectMenuOption[] = [];
  // 打了字才出的人（Annie 2026-12-15 题 1 A）：不打字时名单照旧只列勾了这一段（或一项都没勾）、执照没过期的；
  // 一打字，执照过期的（灰、不能选）跟在名单里，没勾这一段的另成一组「Not marked for <section> in Human Resource」，
  // 能选，选了照旧：按钮写「名字 (not marked for this section)」，照常存（后端只过滤下拉、保存不拦，dispatch.py `_clean_rows`）。
  // 起因：Nadia 在 Morning Relay 找不到只勾了别的段的 Michael R，就手打新建了一份重复档案。
  // 数据从哪来：Human Resource 档案 → Dispatch 当天接口 day.drivers（Assignment、license_blocked），后端不改；
  // 到哪去：选中的 driver_hr_id 照旧按 Save 存进 dispatch_assignment（先选后存）。
  const unmarked: SelectMenuOption[] = [];
  for (const d of L.day.drivers) {
    const ok = canRun(d, row.shift);
    if (ok) ticked++;
    const label = `${d.name}${d.license_blocked ? " (license expired)" : ""}${ok ? "" : " (not marked for this section)"}`;
    if ((!ok || d.license_blocked) && d.id !== sel) {
      const opt: SelectMenuOption = {
        value: String(d.id),
        label,
        searchOnly: true,
        ...(d.license_blocked ? { disabled: true } : {}),
      };
      (ok ? rest : unmarked).push(opt);
      continue;
    }
    if (d.id === sel) found = true;
    if (ok && !d.license_blocked) shown++;
    const opt: SelectMenuOption = { value: String(d.id), label };
    (cands.has(d.id) ? top : rest).push(opt);
  }
  const section =
    META.assignment_labels[META.shift_assignment[row.shift]] || row.shift;
  const value = row.driver_typed_name ? TYPED_KEEP : sel ? String(sel) : "";
  const driverOptions: SelectMenuItem[] = [
    { value: "", label: "Choose driver..." },
    ...(top.length ? [{ group: "Who CCL meant", options: top }] : []),
    ...rest,
    ...(!shown
      ? [
          {
            value: "",
            label: ticked
              ? `Every driver for ${section} has a license that will have expired by this day`
              : L.day.drivers.length
                ? `No driver for ${section} - every driver has other sections ticked under Assignment in Human Resource`
                : "No drivers yet - set Position to Driver in Human Resource",
            disabled: true,
          },
        ]
      : []),
    ...(sel && !found
      ? [
          {
            value: String(sel),
            label: "No longer on the driver list - pick someone else",
          },
        ]
      : []),
    ...(row.driver_typed_name
      ? [{ value: TYPED_KEEP, label: `${row.driver_typed_name} (typed)` }]
      : []),
    ...(unmarked.length
      ? [
          {
            group: `Not marked for ${section} in Human Resource`,
            options: unmarked,
            showWhileSearching: true,
          },
        ]
      : []),
    TYPE_NEW_OPTION,
  ];
  return (
    <SelectMenu
      data-f="driver"
      aria-label="Driver"
      value={value}
      options={driverOptions}
      searchThreshold={0}
      noMatch={(q) =>
        `No driver named “${q}”. Check the spelling, or check Human Resource before typing a new name.`
      }
      onChange={(next) => onPick(next)}
      className={selCls(
        !hasDriver(row) &&
          (isRelay(row.shift)
            ? // CCL 写了司机、还没选上人：琥珀框（旧 `.vrow select.need`）。
              !!row.ccl?.driver_text && NEED
            : TODO),
      )}
    />
  );
}

function GuideSelect({
  row,
  L,
  onPick,
}: {
  row: DispatchRow;
  L: Lookup;
  onPick: (v: string) => void;
}) {
  const dg = isDriverGuide(row);
  const sel = dg ? null : row.guide_hr_id;
  const can = L.driver(row.driver_hr_id)?.position === "both";
  const cands = new Set(
    row.ccl && !row.ccl.is_driver_guide
      ? (row.ccl.guide_candidates ?? []).map((c) => c.id)
      : [],
  );
  const top: SelectMenuOption[] = [];
  const rest: SelectMenuOption[] = [];
  let found = false;
  for (const g of L.day.guides) {
    if (g.id === sel) found = true;
    const opt: SelectMenuOption = { value: String(g.id), label: g.name };
    (cands.has(g.id) ? top : rest).push(opt);
  }
  const hasGuide = !!(row.guide_hr_id || row.guide_typed_name);
  const value = dg
    ? DRIVER_GUIDE
    : row.guide_typed_name
      ? TYPED_KEEP
      : sel
        ? String(sel)
        : "";
  return (
    <SelectMenu
      data-f="guide"
      aria-label="Guide"
      value={value}
      options={[
        {
          value: DRIVER_GUIDE,
          label: `Driver Guide${
            can || dg
              ? ""
              : row.driver_hr_id
                ? " (driver is not Driver + Guide)"
                : " (pick the driver first)"
          }`,
          disabled: !can && !dg,
        },
        { value: "", label: "Choose guide..." },
        ...(top.length ? [{ group: "Who CCL meant", options: top }] : []),
        ...rest,
        ...(!L.day.guides.length
          ? [
              {
                value: "",
                label:
                  "No one is marked as Guide under Position in Human Resource",
                disabled: true,
              },
            ]
          : []),
        ...(sel && !found
          ? [{ value: String(sel), label: "Guide no longer on the list" }]
          : []),
        ...(row.guide_typed_name
          ? [{ value: TYPED_KEEP, label: `${row.guide_typed_name} (typed)` }]
          : []),
        TYPE_NEW_OPTION,
      ]}
      // 一律出搜索框（Annie 2026-12-15）；导游名单本来就不按段过滤（day.guides 全部），没有「打字才出」的人。
      searchThreshold={0}
      noMatch={(q) =>
        `No guide named “${q}”. Check the spelling, or check Human Resource before typing a new name.`
      }
      onChange={(next) => onPick(next)}
      className={selCls(!hasGuide && TODO)}
    />
  );
}

/**
 * Relay 助理（Annie 2026-12-15「Relay助理和HR权限都动手」，preview 6825GgxW1Q8WXGdjYg8sib v4）：
 * 司机框下面「Needs assistant」勾选框；勾上出 Assistant 下拉（名单同 Bus Tour 导游框 = day.guides，带搜索，
 * 最后「Not in the list? Type a name...」手打）。先选后存，随这一块的 Save 存；没勾 = 跟以前一样。
 * 提示只提示、不拦（Annie「不要把这些条件规定得太死」）：勾了没选 = 琥珀虚线框；同轮两台车 / 就是本车司机 = 琥珀小条（判据同后端）。
 * 数据从哪来：Human Resource（Position = Guide / Driver + Guide）→ GET /api/dispatch/day 的 guides；
 * 到哪去：Save → dispatch_assignment 的 needs_assistant / assistant_hr_id / assistant_typed_name →
 * Send to drivers 名单、司机页、Live drivers、Relay 单 / Excel、Working Record。
 */
function AssistantPicker({
  rows,
  idx,
  L,
  onChange,
}: {
  rows: DispatchRow[];
  idx: number;
  L: Lookup;
  onChange: (next: DispatchRow) => void;
}) {
  const viewOnly = useViewOnly();
  const row = rows[idx];
  const on = row.needs_assistant === true;
  if (viewOnly && !on) return null;
  const sel = row.assistant_typed_name ? null : (row.assistant_hr_id ?? null);
  const found = sel != null && !!L.guide(sel);
  const value = row.assistant_typed_name
    ? TYPED_KEEP
    : sel != null
      ? String(sel)
      : "";
  // 人从 HR 删掉了（只剩存下的名字）也不算「没选」：后端照样留着这个名字。
  const has = !!(row.assistant_typed_name || sel != null || row.assistant_name);
  const warns = on ? assistantWarnings(rows, idx, L) : [];
  const pick = (next: string) => {
    if (next === TYPED_KEEP) return;
    if (next === TYPE_NEW) {
      const typed = askText(
        "Type the assistant's name. This person is not in Human Resource, so they can't get the text from Send to drivers.",
        row.assistant_typed_name ?? null,
        NAME_MAX,
      );
      if (!typed) return;
      onChange({
        ...row,
        assistant_hr_id: null,
        assistant_typed_name: typed,
        assistant_name: null,
      });
      return;
    }
    onChange({
      ...row,
      assistant_hr_id: next ? Number(next) : null,
      assistant_typed_name: null,
      assistant_name: null,
    });
  };
  return (
    <div data-relay-assistant className="flex min-w-0 flex-col gap-1.5">
      <label className="inline-flex w-fit cursor-pointer items-center gap-[7px] text-[12.5px] text-[#1a1a1a]">
        <input
          type="checkbox"
          data-needs-assistant
          checked={on}
          onChange={(e) =>
            onChange({ ...row, needs_assistant: e.target.checked })
          }
          className="m-0 size-[15px] accent-[#3b82f6]"
        />
        Needs assistant
      </label>
      {on ? (
        <div className="flex min-w-0 flex-col gap-1 pl-[22px]">
          <span className="text-[11px] font-[650] tracking-[.04em] text-[#6b7280] uppercase">
            Assistant
          </span>
          <SelectMenu
            data-f="assistant"
            aria-label="Assistant"
            value={value}
            options={[
              { value: "", label: "Choose assistant..." },
              ...L.day.guides.map((g) => ({
                value: String(g.id),
                label: g.name,
              })),
              ...(!L.day.guides.length
                ? [
                    {
                      value: "",
                      label:
                        "No one is marked as Guide under Position in Human Resource",
                      disabled: true,
                    },
                  ]
                : []),
              ...(sel != null && !found
                ? [
                    {
                      value: String(sel),
                      label: "Assistant no longer on the list",
                    },
                  ]
                : []),
              ...(row.assistant_typed_name
                ? [
                    {
                      value: TYPED_KEEP,
                      label: `${row.assistant_typed_name} (typed)`,
                    },
                  ]
                : []),
              TYPE_NEW_OPTION,
            ]}
            searchThreshold={0}
            noMatch={(q) =>
              `No guide named “${q}”. Check the spelling, or check Human Resource before typing a new name.`
            }
            onChange={pick}
            className={selCls(!has && TODO)}
          />
          {!row.assistant_typed_name && sel == null && row.assistant_name ? (
            <span className="text-[12px] leading-[1.35] text-[#8a5a00] [&_b]:text-[#8a5a00]">
              Assistant <b>{row.assistant_name}</b> was removed from Human
              Resource
            </span>
          ) : null}
          {warns.map((w) => (
            <span
              key={w.kind}
              data-assistant-warning={w.kind}
              className="w-fit rounded-[10px] bg-[#fdf1dd] px-2 py-0.5 text-[11px] leading-[1.4] font-semibold text-[#8a5a00]"
            >
              {w.text}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function VehicleSelect({
  row,
  L,
  todo,
  onPick,
}: {
  row: DispatchRow;
  L: Lookup;
  todo: boolean;
  onPick: (v: string) => void;
}) {
  const sel = row.vehicle_id;
  const found = !!sel && L.day.vehicles.some((v) => v.id === sel);
  return (
    <SelectMenu
      data-f="vehicle"
      aria-label="Vehicle"
      value={String(sel ? String(sel) : "")}
      options={[
        { value: "", label: "No vehicle yet" },
        ...L.day.vehicles.map((v) => ({
          value: String(v.id),
          label: String(
            // 没定位的车在下拉里就写出来（Annie 2026-11-03 No tracking 题 2 选 A）。
            v.has_tracking ? v.van_no : `${v.van_no} · No tracking`,
          ),
        })),
        ...(sel && !found
          ? [{ value: String(sel), label: "Vehicle retired from the pool" }]
          : []),
      ]}
      onChange={(next) => onPick(next)}
      className={selCls(todo && !sel && TODO)}
    />
  );
}

function TourSelect({
  row,
  L,
  onPick,
}: {
  row: DispatchRow;
  L: Lookup;
  onPick: (v: string) => void;
}) {
  const sel = row.manifest_id;
  const found = !!sel && L.day.tours.some((t) => t.id === sel);
  return (
    <SelectMenu
      data-f="tour"
      aria-label="Tour"
      value={String(row.custom_tour_name ? TYPED_KEEP : sel ? String(sel) : "")}
      options={[
        { value: "", label: "No tour yet" },
        ...L.day.tours.map((t) => ({
          value: String(t.id),
          label: `${t.display_name}${t.is_active ? "" : " (inactive)"}`,
        })),
        ...(sel && !found
          ? [{ value: String(sel), label: "Tour no longer in the list" }]
          : []),
        ...(row.custom_tour_name
          ? [
              {
                value: String(TYPED_KEEP),
                label: `Custom: ${row.custom_tour_name}`,
              },
            ]
          : []),
        { value: String(TYPE_NEW), label: "Custom - type a tour name..." },
      ]}
      onChange={(next) => onPick(next)}
      className={selCls(!sel && !row.custom_tour_name && TODO)}
    />
  );
}

/** G82：Private 车对哪张 Rezdy 订单。选一张 = staff 指定（Pinned，自动配对不改）；选「No order yet」= 清空。 */
function OrderSelect({
  row,
  orders,
  onPick,
}: {
  row: DispatchRow;
  orders: DispatchPrivateOrder[];
  onPick: (v: string) => void;
}) {
  const sel = row.order_number ?? "";
  const found = !sel || orders.some((o) => o.order_number === sel);
  return (
    <SelectMenu
      data-f="order"
      aria-label="Order"
      value={String(sel)}
      options={[
        { value: "", label: "No order yet" },
        ...orders.map((o) => ({
          value: String(o.order_number),
          label: `${o.order_number} · ${o.guest_name} · ${o.pax} pax`,
        })),
        ...(!found
          ? [
              {
                value: String(sel),
                label: `${sel} (order no longer in the list)`,
              },
            ]
          : []),
      ]}
      onChange={(next) => onPick(next)}
      className={selCls(!sel ? TODO : !found ? NEED : null)}
    />
  );
}

function BusSelect({
  row,
  bad = false,
  onPick,
}: {
  row: DispatchRow;
  /** G388：缺字母 / 字母重复时框标出来（同其他缺项的框）。 */
  bad?: boolean;
  onPick: (v: string) => void;
}) {
  // G485：存着的手填字母（不在 A–G）选中显示「Bus <字母> (typed)」；再选 Type a bus letter... 弹框改。
  const typed = isTypedBusLetter(row.bus_label, META.bus_labels)
    ? row.bus_label
    : null;
  return (
    <SelectMenu
      data-f="bus"
      aria-label="Bus letter"
      value={typed ? TYPED_KEEP : String(row.bus_label ?? "")}
      options={[
        { value: "", label: "No bus letter" },
        ...META.bus_labels.map((b) => ({
          value: String(b),
          label: `Bus ${b}`,
        })),
        ...(typed
          ? [{ value: TYPED_KEEP, label: `Bus ${typed} (typed)` }]
          : []),
        { value: TYPE_NEW, label: "Type a bus letter..." },
      ]}
      onChange={(next) => onPick(next)}
      className={selCls(bad ? NEED : null)}
    />
  );
}

/** 加酒店：停用的不列；Morning Relay 同一轮别人勾走的点不了；同一个团另一台车去了的注明。 */
function StopSelect({
  rows,
  idx,
  L,
  pax,
  shuttlePax,
  onAdd,
  onType,
}: {
  rows: DispatchRow[];
  idx: number;
  L: Lookup;
  /** Relay（Annie 12-24）：这一轮每家酒店的客人数，名字后面写「(4)」，没客人写「(0)」。 */
  pax?: Map<number, number>;
  /** 巴士车（Annie 12-25）：这台车上每个 Shuttle 站的 Shuttle 客人数，有客人的站后面写「(2)」，没客人不写。 */
  shuttlePax?: Map<number, number>;
  onAdd: (id: number) => void;
  /** Private Tour：给了就在下拉最后多一项「Type a hotel...」，选了调它（弹框手填）。 */
  onType?: () => void;
}) {
  const viewOnly = useViewOnly();
  const row = rows[idx];
  if (viewOnly) return null;
  const taken = new Map<number, string>();
  const shared = new Map<number, string>();
  rows.forEach((r, i) => {
    if (i === idx || secOf(r) !== secOf(row)) return;
    for (const l of r.location_ids) {
      const who =
        L.driverName(r.driver_hr_id) ||
        r.driver_typed_name ||
        "another vehicle";
      if (isRelay(row.shift)) taken.set(l, who);
      else if (row.shift === META.bus_tour_shift) shared.set(l, who);
    }
  });
  // Relay 人数（Annie 12-24）：只给 Las Vegas 酒店（没客人如实写 (0)）；Tour bus departure（TI，客人直接上团车、不进 relay）
  // 和 Shuttle / Event 站不写（Morning Relay 不接这些点）。
  const vegasKnown = L.day.locations.some((l) => l.is_tour_bus !== undefined);
  const paxOf = (l: DispatchDay["locations"][number]) =>
    shuttlePax?.get(l.id)
      ? ` (${shuttlePax.get(l.id)})`
      : !pax ||
          l.is_tour_departure === true ||
          (vegasKnown && l.is_tour_bus !== true)
        ? ""
        : ` (${pax.get(l.id) ?? 0})`;
  // 正常的酒店名黑字（Annie 2026-10-31「酒店名字的颜色不要用灰色，换成黑色」「占了的还是发灰」）；被占的灰（disabled）。
  const option = (l: DispatchDay["locations"][number]): SelectMenuOption => ({
    value: String(l.id),
    label: `${l.name}${paxOf(l)}${taken.has(l.id) ? ` - ${taken.get(l.id)}` : ""}${shared.has(l.id) ? ` (also ${shared.get(l.id)})` : ""}`,
    disabled: taken.has(l.id),
    // 菜单挂在 body 上，不在 Dispatch 的 main 里：照旧黑字、500（Annie「你把页面上400的都改成500」）。
    className: "text-black font-medium",
  });
  const { lasVegas, shuttle, event } = groupStops(
    L.day.locations.filter(
      (l) => l.active !== false && !row.location_ids.includes(l.id),
    ),
  );
  return (
    <SelectMenu
      data-f="addstop"
      aria-label="Add hotel"
      value=""
      options={[
        { value: "", label: "Add hotel" },
        ...lasVegas.map(option),
        ...(shuttle
          ? [
              {
                // Annie 2026-10-31：「~~~~~shuttle Pick up ~~~~~~，用save键的那个颜色」，preview TWJUhJcMkrgzpxigBNNAU6 选 H。
                // 分隔行不能选；照旧蓝字加粗（不跟着 disabled 变淡）。
                value: "",
                label: "~~~~~ Shuttle Pick up ~~~~~",
                disabled: true,
                className: "!font-semibold text-[#3b82f6] !opacity-100",
              },
              ...shuttle.map(option),
            ]
          : []),
        ...(event
          ? [
              {
                // G420（Annie 2026-12-10，preview 6fMsRqciSu8AmuEMYJqgMA ③）：Event 组，分隔行同 Shuttle 那行。
                value: "",
                label: "~~~~~ Event Pick up ~~~~~",
                disabled: true,
                className: "!font-semibold text-[#3b82f6] !opacity-100",
              },
              ...event.map(option),
            ]
          : []),
        ...(onType
          ? [
              {
                value: TYPE_HOTEL,
                label: "Type a hotel...",
                pinned: true,
              },
            ]
          : []),
      ]}
      {...(onType
        ? {
            searchThreshold: 0,
            noMatch: (q: string) =>
              `No hotel named “${q}” in Pickup Locations. Check the spelling, or type the guest's hotel below.`,
          }
        : {})}
      onChange={(next) =>
        next === TYPE_HOTEL ? onType?.() : next && onAdd(Number(next))
      }
      caret={false}
      className={ADDSTOP}
      style={{ backgroundImage: ADDSTOP_CARET }}
    />
  );
}

/**
 * 「Add hotel」右边的 Shuttle 上车点提示（Annie 2026-10-31 选样子 1：琥珀字 + 指向下拉的小箭头，无框；
 * preview https://claude.ai/artifact/BewNcepgfaJMDPDMvo2Pdz v3）。
 */
function ShuttleHint({ ask }: { ask: ShuttleAsk }) {
  const pax = ask.pax;
  const list = shuttleStopList(ask);
  return (
    <span
      data-shuttle-hint
      className="inline-flex items-center gap-[7px] text-[12.5px] font-semibold text-[#b45309]"
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#d97706"
        strokeWidth="2.2"
        strokeLinecap="round"
        aria-hidden="true"
        className="flex-none"
      >
        <path d="M15 18l-6-6 6-6" />
      </svg>
      {/* 一段文字连着排（站多了换行时人数跟在后面，不单独成一栏）。 */}
      <span>
        {list
          ? `Select today’s shuttle pick-up here: ${list}`
          : "Select today’s shuttle pick-up here"}{" "}
        <span className="font-medium whitespace-nowrap text-[#6b7280]">
          · {pax} shuttle guest{pax === 1 ? "" : "s"}
        </span>
      </span>
    </span>
  );
}

/**
 * 加酒店的下拉分两组（Annie 2026-10-30「las vegas的放上面，然后用shuttle pick up这行字隔开，shuttle的站点排下面…都是按照A-Z排序」，
 * preview https://claude.ai/artifact/Bud9mmZivp9ddK5cAd5QLV ，(b)「按照las vegas和其他地方来分…其他地方一律算shuttle」）：
 * Pickup Locations 勾了 Tour bus 的 = Las Vegas，放上面；其余（含 null）放「Shuttle pick up」下面；两组各自 A–Z。
 * 后端还没带 is_tour_bus（一个点都没有这个键）时照旧：后端的顺序、不分组（shuttle 为 null）。
 * G420（Annie 2026-12-10，preview 6fMsRqciSu8AmuEMYJqgMA ③）：第三组 Event = 没勾 Tour bus、没勾 Shuttle、勾了 Event 的点；
 * 一个点只出现一次（Las Vegas → Shuttle → Event 取第一个对上的组）；还没归类的（三个都没勾）照旧跟 Shuttle 站一起 A–Z。
 * 后端没带 is_event 时没有 Event 组，跟以前一样。
 */
function groupStops<T extends DispatchDay["locations"][number]>(
  locations: T[],
): { lasVegas: T[]; shuttle: T[] | null; event: T[] | null } {
  if (!locations.some((l) => l.is_tour_bus !== undefined)) {
    return { lasVegas: locations, shuttle: null, event: null };
  }
  const az = (a: T, b: T) =>
    a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  const lasVegas = locations.filter((l) => l.is_tour_bus === true).sort(az);
  const rest = locations.filter((l) => l.is_tour_bus !== true);
  const event = rest
    .filter((l) => l.is_shuttle !== true && l.is_event === true)
    .sort(az);
  const shuttle = rest.filter((l) => !event.includes(l)).sort(az);
  return {
    lasVegas,
    shuttle: shuttle.length ? shuttle : null,
    event: event.length ? event : null,
  };
}

// 照旧页面 `.vrow select` / `.todo` / `.bad` / `.need` / `.addstop`。
const SELECT_BASE =
  "min-h-[34px] w-full min-w-0 rounded-[7px] border px-[9px] py-1.5 text-[13.5px] focus-visible:outline-2 focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-60";
const SELECT_OK =
  "border-[#cbd2dc] bg-paper text-[#111827] focus-visible:outline-[#3b82f6]";
/** cn 不合并类名：状态色（TODO / NEED）和默认色只给一个。 */
function selCls(state: string | false | null | undefined): string {
  return `${SELECT_BASE} ${state || SELECT_OK}`;
}
const TODO =
  "border-dashed border-[#e7b75a] bg-[#fdf6e7] text-[#8a5a00] focus-visible:outline-[#3b82f6]";
const NEED =
  "border-[#d97706] bg-paper text-[#111827] shadow-[inset_0_0_0_1px_#d97706] focus-visible:outline-[#3b82f6]";
const ADDSTOP =
  "h-[34px] w-full max-w-[240px] cursor-pointer appearance-none rounded-[7px] border border-dashed border-[#9ca3af] bg-paper bg-[right_11px_center] bg-no-repeat pr-7 pl-[11px] text-[13.5px] leading-none text-[#111827] hover:bg-[#f4f5f7] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#3b82f6] disabled:cursor-not-allowed disabled:opacity-60";
const ADDSTOP_CARET =
  "url(\"data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='11' height='7'%3E%3Cpath d='M1 1l4.5 4.5L10 1' fill='none' stroke='%23374151' stroke-width='1.6'/%3E%3C/svg%3E\")";

// ── 小部件 ──

/** 旧 `.pill`：ok 绿 / warn = `.soon` 琥珀 / bad = `.expired`、`.nohr` 红；dot 是 GPS 那两个的小圆点。 */
function Pill({
  tone,
  dot = false,
  children,
}: {
  tone: "ok" | "warn" | "bad";
  dot?: boolean;
  children: React.ReactNode;
}) {
  const cls = {
    ok: "bg-[#e6f4ec] text-[#1e6b43]",
    warn: "bg-[#fdf1dd] text-[#8a5a00]",
    bad: "bg-[#fdeceb] text-[#b3261e]",
  }[tone];
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-[5px] rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap",
        cls,
      )}
    >
      {dot ? (
        <span
          aria-hidden
          className={cn(
            "size-1.5 flex-none rounded-full",
            tone === "ok" ? "bg-[#22a35a]" : "bg-[#d13b30]",
          )}
        />
      ) : null}
      {children}
    </span>
  );
}

function GpsPill({ v }: { v: { has_tracking: boolean } | null }) {
  if (!v) return null;
  return v.has_tracking ? (
    <Pill tone="ok" dot>
      GPS
    </Pill>
  ) : (
    <Pill tone="bad" dot>
      No tracking
    </Pill>
  );
}

/** 旧 `.gone`：跟橙色「待填」同一个色系。 */
function Gone({ name, role }: { name: string; role: "driver" | "guide" }) {
  return (
    <span className="text-[#8a5a00] [&_b]:text-[#8a5a00]">
      {role === "guide" ? "Guide " : "Driver "}
      <b>{name}</b> was removed from Human Resource
    </span>
  );
}

/**
 * 框下面：CCL 原文那一行（CclLine），Apply CCL 改版换掉了这一格时再加一行「Changed by CCL: was …」
 * （Annie「CCL更改任何信息只替换并在下面标注改了什么，staff保存后提示就消失」）。琥珀字，同 Gone。存成功就没了。
 */
function CclHint({
  row,
  field,
  L,
}: {
  row: DispatchRow;
  field: "driver" | "guide" | "vehicle";
  L: Lookup;
}) {
  const ch = row.ccl_changed?.find((c) => c.field === field);
  const line = <CclLine row={row} field={field} L={L} />;
  if (!ch) return line;
  return (
    <>
      {line}
      <span
        className="block text-[12.5px] leading-[1.4] font-semibold text-[#8a5a00] [&_b]:font-[650] [&_b]:text-[#8a5a00]"
        data-ccl-changed={field}
      >
        {ch.was ? (
          <>
            Changed by CCL: was <b>{ch.was}</b>
          </>
        ) : (
          "Filled by CCL"
        )}
      </span>
    </>
  );
}

/** 框下面那一行：CCL 原来写的是什么；手填的人标 Not in HR。 */
function CclLine({
  row,
  field,
  L,
}: {
  row: DispatchRow;
  field: "driver" | "guide" | "vehicle";
  L: Lookup;
}) {
  const c = row.ccl;
  const typed =
    field === "driver"
      ? row.driver_typed_name
      : field === "guide"
        ? row.guide_typed_name
        : null;
  const nohr = typed ? <Pill tone="bad">Not in HR</Pill> : null;
  // CCL 改版里这一格空着 / 对不上、存着的留下了（Annie Q3「用A吧」）：橙字，同下面「CCL wrote … - pick …」。
  const um = cclUnmatchedKept(row, field, L);
  if (um) {
    return (
      <span
        className="relative pl-[23px] text-[12.5px] leading-[1.4] font-semibold text-[#c2410c] [&_b]:font-[650] [&_b]:text-[#c2410c]"
        data-ccl={field}
        data-ccl-unmatched={field}
      >
        <WarnIcon />
        {um.ccl_text ? (
          <>
            CCL says <b>{um.ccl_text}</b> — not matched. Kept <b>{um.kept}</b>.
          </>
        ) : (
          <>
            CCL left the {field} empty — kept <b>{um.kept}</b>.
          </>
        )}
        {nohr ? <> · {nohr}</> : null}
      </span>
    );
  }
  // 旧 `.ccltxt`（灰字，b 深色）/ `.ccltxt.miss`（三角警告 + 橙字）。
  const text = !c
    ? null
    : field === "driver"
      ? c.driver_text
      : field === "vehicle"
        ? c.vehicle_text
        : c.is_driver_guide
          ? null
          : c.guide_text;
  if (!text) return nohr ? <span className={CCLTXT}>{nohr}</span> : null;
  const picked =
    field === "driver"
      ? row.driver_hr_id || typed
      : field === "vehicle"
        ? row.vehicle_id
        : row.guide_hr_id || typed;
  if (picked) {
    return (
      <span className={CCLTXT} data-ccl={field}>
        CCL: <b>{text}</b>
        {nohr ? <> · {nohr}</> : null}
      </span>
    );
  }
  const all =
    (field === "driver"
      ? c!.driver_candidates
      : field === "guide"
        ? c!.guide_candidates
        : []) ?? [];
  const cands = all.filter((n) => {
    if (field === "guide") return !!L.guide(n.id);
    const d = L.driver(n.id);
    return !!d && canRun(d, row.shift) && !d.license_blocked;
  });
  // HR 里没有这个人（没有候选人）：框空着等 staff 手打，框下面跟手打了的一样写「CCL: JUAN · Not in HR」，
  // 不写橙字（Annie 2026-10-30 截图：「这个才是正确的样子，框里是staff手工打的」）。存过、重开都在（day 回 ccl）。
  // 重名（BRUCE → Bruce O / Bruce W）、车号不在 Vehicles 的照旧写橙字。
  if (field !== "vehicle" && !all.length) {
    return (
      <span className={CCLTXT} data-ccl={field}>
        CCL: <b>{text}</b> · <Pill tone="bad">Not in HR</Pill>
      </span>
    );
  }
  return (
    <span
      className="relative pl-[23px] text-[12.5px] leading-[1.4] font-semibold text-[#c2410c] [&_b]:font-[650] [&_b]:text-[#c2410c]"
      data-ccl={field}
    >
      <WarnIcon />
      CCL wrote <b>{text}</b> -{" "}
      {cands.length
        ? `pick ${cands.map((n) => n.name).join(" or ")}`
        : field === "vehicle"
          ? "not in Vehicles, pick the vehicle"
          : `no match, pick the ${field}`}
    </span>
  );
}

const CCLTXT =
  "text-[12.5px] leading-[1.4] text-[#1a1a1a] [&_b]:font-[650] [&_b]:text-[#111827]";

/** 旧 `.ccltxt.miss` 的背景图：橙色三角里一个白色感叹号。 */
function WarnIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="absolute top-px left-0 size-[17px]"
    >
      <path d="M12 3 2 20.5h20z" fill="#d97706" />
      <path d="M12 9.5v5" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="17.3" r="1.1" fill="#fff" />
    </svg>
  );
}

/** 旧 `.cclnote`。 */
const CCLNOTE =
  "mt-1 inline-block w-fit max-w-full rounded-md bg-[#fdf6e7] px-2 py-[3px] text-[11.5px] [overflow-wrap:anywhere] text-[#8a5a00]";

function CclExtras({ row }: { row: DispatchRow }) {
  const c = row.ccl;
  if (!c) return null;
  return (
    <>
      {c.route_label ? (
        <span className={CCLNOTE}>CCL: {c.route_label}</span>
      ) : null}
      {c.ccl_note ? <span className={CCLNOTE}>CCL: {c.ccl_note}</span> : null}
    </>
  );
}

export function EditMenu({
  onClear,
  onRemove,
  clearLabel = "Clear hotels",
}: {
  onClear: () => void;
  onRemove: () => void;
  /** Farm out 车的第一项是 Back to our bus（G40）。 */
  clearLabel?: string;
}) {
  const viewOnly = useViewOnly();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent
          ? e.key === "Escape"
          : !ref.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  if (viewOnly) return null;
  return (
    // 旧 `.menuwrap` / `.rowmenu` / `.menu`：带字的 Edit 按钮（不是光秃秃的 ⋯）。
    <div ref={ref} className="relative flex justify-end">
      <button
        type="button"
        aria-label="Edit this vehicle"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-[34px] items-center gap-2.5 rounded-[7px] border border-[#cbd2dc] bg-paper px-3 text-[13px] leading-none font-medium text-[#111827] hover:bg-[#f4f5f7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3b82f6]"
      >
        Edit
        <span aria-hidden className="text-[9px] text-[#1a1a1a]">
          ▼
        </span>
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute top-[38px] right-0 z-20 flex min-w-[152px] flex-col overflow-hidden rounded-[9px] border-[0.5px] border-black/[.14] bg-paper p-1 shadow-[0_8px_24px_rgba(0,0,0,.16)]"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onClear();
            }}
            className="block w-full rounded-md px-2.5 py-[7px] text-left text-[12.5px] text-[#1a1a1a] hover:bg-[#f4f4f2]"
          >
            {clearLabel}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onRemove();
            }}
            className="block w-full rounded-md px-2.5 py-[7px] text-left text-[12.5px] text-[#b3261e] hover:bg-[#fdeceb]"
          >
            Remove vehicle
          </button>
        </div>
      ) : null}
    </div>
  );
}

const AVBG = [
  "#2f6f4f",
  "#334e68",
  "#7a3b46",
  "#4a3b6b",
  "#1f5f6b",
  "#5b4636",
  "#8a5a00",
  "#3f5d8a",
  "#6b3f5b",
  "#2f5f3f",
  "#7a4a2f",
  "#3d4a6b",
];

function Avatar({
  d,
  ring,
}: {
  d: { id: number; name: string; initials: string } | null;
  ring: string;
}) {
  const label = d
    ? (
        String(d.initials || "").trim() ||
        String(d.name || "?")
          .trim()
          .charAt(0)
      ).slice(0, 4)
    : "?";
  // 旧 `.av`：44px 圆，字号按长度给（FLEE / LYON 是四个字符）。
  const size =
    label.length >= 4 ? "11px" : label.length === 3 ? "13px" : "15px";
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-11 flex-none items-center justify-center rounded-full leading-none font-bold tracking-[.02em]",
        d ? "text-white" : "text-[#1a1a1a]",
      )}
      style={{
        background: d ? AVBG[Math.abs(d.id) % AVBG.length] : "#e4e8ec",
        fontSize: size,
        boxShadow: `0 0 0 2px #fff, 0 0 0 3.5px ${ring}`,
      }}
    >
      {label}
    </span>
  );
}

// ── 一台车 ──

export interface RowProps {
  rows: DispatchRow[];
  idx: number;
  L: Lookup;
  ring: string;
  isDup: boolean;
  /** 这台车的座位调整还没存（Seats 小块旁写 Saving…）。 */
  seatPending?: boolean;
  /**
   * 存 / 换天 / 重读失败时整行关掉（同页头按钮的 disabled）：这时改的东西会被重读盖掉，等于白改。
   * 用 <fieldset disabled> 包住，下拉、酒店小块、备注、Edit 菜单一起关。
   */
  disabled?: boolean;
  onChange: (next: DispatchRow) => void;
  onRemove: () => void;
  /**
   * 这个团的人数用不着这台车（按人数开车窗多出来的，G29 第 3 条）：值是这台车现在坐了几位；undefined = 用得着。
   * 整块标黄 + Remove，**不自动删**（同旧页面 `.vblock.nn`）。只有巴士团的车块用。
   */
  notNeeded?: number;
  /** 给了就在 Edit 左边显示 ⇄ Farm out 键（只有同一个团的第二台车给，G40）。 */
  onFarmOut?: () => void;
  /** 给了 = 键灰着点不了，值是说明（还没有合作公司）。 */
  farmOutOff?: string;
  /** G82：当天的 Rezdy Private 订单；有 = Private 行显示 Order 下拉（后端没上线时没有，照旧只有 Tour 下拉）。 */
  orders?: DispatchPrivateOrder[];
  /** 这台车所在单元的保存状态：给了就在 Edit 旁边出 Save（Annie 2026-10-29，存整个单元）。 */
  save?: UnitSaveState;
  /** 这台车还有 Shuttle 站没选（Annie 12-25 按站列）：「Add hotel」右边出提示。 */
  shuttleAsk?: ShuttleAsk;
  /** 这台车每个 Shuttle 站的 Shuttle 客人数（Annie 12-25）：Add hotel 下拉里站名后面写「(N)」。 */
  shuttleStopPax?: Map<number, number>;
  /** ⑦ 座位不够（Annie 2026-11-27 QS1 A）：卡上琥珀色一条，只提示。只有 Bus 车块用。 */
  seatShort?: SeatShort;
  /** Morning Relay 座位提醒（Annie 12-11「A 动手」）：这台 relay 车这一轮的客人比座位多。 */
  relaySeatShort?: RelaySeatShort;
  /** Morning Relay 填位（Annie 12-13「动手」）：这台 relay 车这一轮的客人 / 座位，车下面一行 + 酒店 chip 人数。 */
  relayFill?: RelayFill;
  /** Relay Add hotel 下拉（Annie 12-24）：这一轮每家酒店的客人数；没给 = 读不到，下拉不写人数。 */
  stopPax?: Map<number, number>;
  /** G388：这个团我们自己的车 2 台起，这台缺字母 / 字母重复：卡上红字一行、字母下拉框标出来。只标不拦。 */
  letterIssue?: string;
  /**
   * 这台车没存（Annie 2026-12-22「动手」，preview LWA9isS8xyDWjVsj6FEwog）：黄 = 改了什么、按这台车的 Save；
   * 红 = 后端退回的原话。只在没存的车上给（unsaved-vehicles-ui VehicleNote）。
   */
  unsavedNote?: React.ReactNode;
}

/** fieldset 去掉浏览器默认的边框、内边距和 min-width（不然窄屏会撑破格子）。 */
const ROW_RESET = "m-0 min-w-0 p-0";

function Chips({
  row,
  L,
  numbered,
  onDrop,
  counts,
  onDropTyped,
}: {
  row: DispatchRow;
  L: Lookup;
  numbered: boolean;
  onDrop: (id: number) => void;
  /** Private Tour 手填的酒店：小标签「<名字> (typed)」排在名单酒店后面，点 ✕ 去掉（同名单酒店）。 */
  onDropTyped?: () => void;
  /** Morning Relay 填位：每家酒店这一轮的客人数（没有这家 = 0）；null / 不给 = 不显示数字。 */
  counts?: Map<number, number> | null;
}) {
  const viewOnly = useViewOnly();
  // 手填的酒店：A 样子（给了 onDropTyped）显示成小标签；B 样子在输入框里，不另出标签。
  const typed = onDropTyped ? row.pickup_typed?.trim() : null;
  if (!row.location_ids.length && !typed) return null;
  // 旧 `.chips`：Add hotel 在上、已选的酒店在下。
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {row.location_ids.map((l, n) => (
        <button
          key={l}
          type="button"
          data-drop={l}
          onClick={() => onDrop(l)}
          title={viewOnly ? undefined : "Remove this hotel"}
          className="inline-flex items-center gap-[7px] rounded-[7px] border-[0.5px] border-black/[.09] bg-[#eef2f7] px-[9px] py-[5px] text-[12.5px] text-[#1a1a1a] hover:bg-[#e2e8f0]"
        >
          {numbered ? (
            <span className="text-[10.5px] font-bold text-[#1a1a1a]">
              {n + 1}
            </span>
          ) : null}
          {L.locName(l)}
          {counts ? (
            <span
              data-chip-count
              className="text-[11.5px] font-[650] text-[#475569] tabular-nums"
            >
              {counts.get(l) ?? 0}
            </span>
          ) : null}
          {viewOnly ? null : (
            <>
              {" "}
              <span aria-hidden className="text-[11px] text-[#1a1a1a]">
                ✕
              </span>
            </>
          )}
        </button>
      ))}
      {typed ? (
        <button
          type="button"
          data-drop-typed
          onClick={() => onDropTyped?.()}
          title={viewOnly ? undefined : "Remove this typed hotel"}
          className="inline-flex items-center gap-[7px] rounded-[7px] border-[0.5px] border-black/[.09] bg-[#eef2f7] px-[9px] py-[5px] text-[12.5px] text-[#1a1a1a] hover:bg-[#e2e8f0]"
        >
          {typed} (typed)
          {viewOnly ? null : (
            <>
              {" "}
              <span aria-hidden className="text-[11px] text-[#1a1a1a]">
                ✕
              </span>
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}

/**
 * 车卡 / Morning Relay 行最下面的 Note（Annie 2026-11-11「全部推荐，动手」）：写给自己或别的 staff，不发给司机导游；
 * 输入的字深红 #b91c1c 让别人注意，placeholder 照旧（globals.css 的浅灰斜体）；只读时有字照样红、没字不出现。
 */
function NoteInput({
  row,
  onChange,
}: {
  row: DispatchRow;
  onChange: (r: DispatchRow) => void;
}) {
  const viewOnly = useViewOnly();
  if (viewOnly && !row.note) return null;
  return (
    <input
      type="text"
      data-f="note"
      aria-label="Note"
      maxLength={200}
      value={row.note}
      placeholder="Note to yourself or others (not sent to drivers or guides)"
      onChange={(e) => onChange({ ...row, note: e.target.value })}
      className="h-8 w-full rounded-[7px] border border-[#cbd2dc] bg-paper px-[11px] text-[13px] text-[#b91c1c]"
    />
  );
}

/**
 * Morning Relay：一排一行（司机 | 车 | 酒店 | 菜单）。不带团、导游、Bus 字母。
 * 照旧页面 `.vrow`（2026-10-06 晚样稿）：头像在左；右边一竖排 = 司机框、CCL / 提示。Note 在这一排最下面整行宽（133）。
 */
export function RelayRow({
  rows,
  idx,
  L,
  ring,
  isDup,
  disabled = false,
  onChange,
  onRemove,
  save,
  relaySeatShort,
  relayFill,
  stopPax,
  unsavedNote,
}: RowProps) {
  const viewOnly = useViewOnly();
  const row = rows[idx];
  const drv = L.driver(row.driver_hr_id);
  const veh = L.vehicle(row.vehicle_id);
  const also = alsoOn(rows, idx, L);
  const alsoDrv = alsoBy(rows, idx, L);
  const pick = (f: "driver" | "vehicle") => (v: string) => {
    const n = applyField(row, f, v, L);
    if (n) onChange(n);
  };
  const removed = isCclRemoved(row);
  return (
    <fieldset
      data-idx={idx}
      data-ccl-removed={removed || undefined}
      disabled={disabled}
      className={cn(
        ROW_RESET,
        "vrow grid grid-cols-[minmax(0,1.3fr)_minmax(0,0.85fr)_minmax(0,1.35fr)_150px] items-start gap-[18px] border-b border-[#e5e7eb] py-3.5 last-of-type:border-b-0 max-[860px]:grid-cols-1 max-[860px]:items-stretch max-[860px]:gap-[9px]",
        removed &&
          "-mx-[18px] bg-[#fdeceb] px-[18px] shadow-[inset_3px_0_0_#b3261e]",
      )}
    >
      {removed ? (
        <CclRemovedStrip
          onRemove={onRemove}
          onKeep={() => onChange(markKeep(row))}
          viewOnly={viewOnly}
          row
        />
      ) : isKeepPending(row) ? (
        <CclKeptStrip
          onUndo={() => onChange(undoKeep(row))}
          viewOnly={viewOnly}
          row
        />
      ) : null}
      <div className={CELL}>
        <div className="flex min-w-0 items-start gap-3.5">
          <Avatar d={drv} ring={ring} />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <DriverSelect row={row} L={L} onPick={pick("driver")} />
            <CclHint row={row} field="driver" L={L} />
            {!hasDriver(row) && row.driver_name ? (
              <div className="text-[12px] leading-[1.35]">
                <Gone name={row.driver_name} role="driver" />
              </div>
            ) : null}
            {isDup ? <Pill tone="warn">Duplicate row</Pill> : null}
            {also.length ? (
              <Pill tone="warn">Also on vehicle {also.join(", ")}</Pill>
            ) : null}
            <AssistantPicker rows={rows} idx={idx} L={L} onChange={onChange} />
          </div>
        </div>
      </div>
      <div className={CELL}>
        <VehicleSelect row={row} L={L} todo={false} onPick={pick("vehicle")} />
        <CclHint row={row} field="vehicle" L={L} />
        <CclExtras row={row} />
        <GpsPill v={veh} />
        {relayFill ? <RelayFillLine f={relayFill} /> : null}
        {alsoDrv.length ? (
          <Pill tone="warn">Also driven by {alsoDrv.join(", ")}</Pill>
        ) : null}
      </div>
      <div className={CELL}>
        <StopSelect
          rows={rows}
          idx={idx}
          L={L}
          pax={stopPax}
          onAdd={(id) =>
            onChange({ ...row, location_ids: [...row.location_ids, id] })
          }
        />
        <Chips
          row={row}
          L={L}
          numbered={false}
          counts={relayFill?.hotels}
          onDrop={(id) =>
            onChange({
              ...row,
              location_ids: row.location_ids.filter((l) => l !== id),
            })
          }
        />
      </div>
      <div className="flex items-start justify-end gap-2 max-[860px]:justify-start">
        <EditMenu
          onClear={() => onChange({ ...row, location_ids: [] })}
          onRemove={onRemove}
        />
        {save ? <RowSave s={save} stack /> : null}
      </div>
      {/* Morning Relay 座位提醒（Annie 12-11「A 动手」，preview Ltn97mLqT8NYqnBqtBCY2s v1）：样子同 Bus 的 Not enough seats，整行宽。 */}
      {relaySeatShort ? (
        <div
          data-seat-short
          data-relay-seat-short
          className="col-span-full -mt-2 rounded-[8px] border border-[#e7b75a] bg-[#fdf6e7] px-2.5 py-1.5 text-[12.5px] leading-[1.45] text-[#8a5a00] max-[860px]:mt-0"
        >
          <b className="font-[650]">{relaySeatShortTitle(relaySeatShort)}</b>
          <br />
          {relaySeatShortHint(relaySeatShort)}
        </div>
      ) : null}
      {unsavedNote ? (
        <div
          data-unsaved-note-row
          className="col-span-full -mt-2 max-[860px]:mt-0"
        >
          {unsavedNote}
        </div>
      ) : null}
      {/* 133（Annie「notes那个选择A，动手」）：Note 不再挤在司机那一栏，整行宽放在这一排最下面（同 Bus Tour 车卡）。 */}
      {viewOnly && !row.note ? null : (
        <div data-relay-note className="col-span-full -mt-2 max-[860px]:mt-0">
          <NoteInput row={row} onChange={onChange} />
        </div>
      )}
    </fieldset>
  );
}

/**
 * Morning Relay 填位那一行（Annie 12-13「动手」，preview NUv3d4u5xznXjesDSYQrkt）：选车框下面。
 * 没满：普通字 + 灰「N free」；刚好：黑粗「Full」；超了：整行琥珀 + 粗「N short」（琥珀框照旧）；
 * 不知道人数 / 座位的：只显示知道的，灰字（宁可不出也不出错数）。普通文字，不做胶囊、不用蓝。
 */
function RelayFillLine({ f }: { f: RelayFill }) {
  const st = relayFillState(f);
  const seatTxt =
    typeof f.seats === "number"
      ? plural(f.seats, "seat")
      : f.seats === "unset"
        ? "seats not set in Vehicles"
        : "no vehicle";
  const cls = "text-[12.5px] leading-[1.35] tabular-nums [&_b]:font-[650]";
  if (f.guests == null)
    return (
      <div data-relay-fill="unknown" className={cn(cls, "text-[#9ca3af]")}>
        {seatTxt}
        {f.stale ? " · Save to update guests" : ""}
      </div>
    );
  const g = <b>{plural(f.guests, "guest")}</b>;
  if (typeof f.seats !== "number")
    return (
      <div data-relay-fill="info" className={cn(cls, "text-[#1a1a1a]")}>
        {g} · <span className="text-[#6b7280]">{seatTxt}</span>
      </div>
    );
  const free = f.seats - f.guests;
  return (
    <div
      data-relay-fill={st}
      className={cn(cls, st === "short" ? "text-[#8a5a00]" : "text-[#1a1a1a]")}
    >
      {g} · {seatTxt} ·{" "}
      {st === "room" ? (
        <span className="text-[#6b7280]">{free} free</span>
      ) : st === "full" ? (
        <b>Full</b>
      ) : (
        <b>{-free} short</b>
      )}
    </div>
  );
}

/** CCL 去掉的车（后端 32）：卡 / 行顶上的红条「CCL removed this car」+ Remove。颜色同 ERRBAR（legacy-styles.ts）。 */
function CclRemovedStrip({
  onRemove,
  onKeep,
  viewOnly,
  row = false,
}: {
  onRemove: () => void;
  /** 后端有 Keep（CclKeepContext）才给；按了只在页面上标（先选后存）。 */
  onKeep?: () => void;
  viewOnly: boolean;
  /** Relay 一行（没有卡框）：不要圆角和底线。 */
  row?: boolean;
}) {
  const canKeep = useCclKeep();
  return (
    <div
      data-ccl-removed-strip
      className={cn(
        "col-span-full flex flex-wrap items-center gap-2.5 text-[12.5px] font-[650] text-[#b3261e]",
        row
          ? "-mb-1.5"
          : "rounded-t-[10px] border-b border-[rgba(179,38,30,.25)] bg-[#fbdcd9] px-3 py-[7px]",
      )}
    >
      CCL removed this car
      <button
        hidden={viewOnly}
        type="button"
        data-ccl-removed-remove
        onClick={onRemove}
        className="h-[26px] rounded-[7px] border border-[rgba(179,38,30,.35)] bg-paper px-2.5 text-[12px] text-[#b3261e] hover:bg-[#fff5f5]"
      >
        Remove
      </button>
      {canKeep && onKeep ? (
        <button
          hidden={viewOnly}
          type="button"
          data-ccl-removed-keep
          onClick={onKeep}
          className={KEEP_BTN}
        >
          Keep
        </button>
      ) : null}
    </div>
  );
}

/** Keep 键 / Undo：白底灰边的次要键（不是蓝色提交键，也不是红色）。 */
const KEEP_BTN =
  "h-[26px] rounded-[7px] border border-black/20 bg-paper px-2.5 text-[12px] font-[650] text-[#1a1a1a] hover:bg-[#f5f5f3]";

/** 红卡按了 Keep、还没存：不红，顶上一行琥珀字（同 Gone 的色系）+ Undo。按 Save 才真的记下。 */
function CclKeptStrip({
  onUndo,
  viewOnly,
  row = false,
}: {
  onUndo: () => void;
  viewOnly: boolean;
  row?: boolean;
}) {
  return (
    <div
      data-ccl-kept-strip
      className={cn(
        "col-span-full flex flex-wrap items-center gap-2.5 text-[12.5px] font-[650] text-[#8a5a00]",
        row
          ? "-mb-1.5"
          : "rounded-t-[10px] border-b border-black/10 px-3 py-[7px]",
      )}
    >
      Kept: CCL removed this car, but it stays. Press Save to keep it.
      <button
        hidden={viewOnly}
        type="button"
        data-ccl-kept-undo
        onClick={onUndo}
        className={KEEP_BTN}
      >
        Undo
      </button>
    </div>
  );
}

const SEAT_BTN =
  "flex size-[18px] items-center justify-center rounded-[5px] border border-[#cbd2dc] bg-white p-0 text-[11px] leading-none font-bold text-[#1a1a1a] hover:bg-[#f4f5f7] disabled:cursor-not-allowed disabled:opacity-35";

/**
 * 车左栏的「Seats」小块（临时调座位数，Annie 2026-10-17）：今天这次派车专用，不改 Vehicles 里的座位数。
 * 只有 full size（≥54 座）有 +（0 / +1）；其他车只有 −；车上没填座位数的不给调。调过的数字变琥珀色。
 * Caps（Annie 2026-12-22，样稿 TbAEXEeUz3mV69ayEQ82Xd）：填了 Caps 的车都有 +，加到 Caps 为止；下面一行灰字「Caps 50」，
 * 加到顶变黑粗、+ 灰；今天座位比 Caps 多（Caps 后来改小）变红「Over Caps 48」。出「Add seats」提醒时 + 加琥珀边。
 */
function SeatBox({
  seats,
  caps,
  adj,
  pending,
  hint,
  onChange,
}: {
  seats: number | null;
  caps: number | null;
  adj: number;
  pending: boolean;
  /** 车卡出了「Add seats」提醒：+ 加一圈琥珀边。 */
  hint: boolean;
  onChange: (adj: number) => void;
}) {
  const viewOnly = useViewOnly();
  if (seats == null)
    return (
      <div
        data-seat-box
        data-f="seats"
        tabIndex={-1}
        className="mt-[3px] flex w-full flex-col items-center gap-0.5 border-t border-dashed border-black/10 pt-[5px] max-[860px]:w-auto max-[860px]:items-start max-[860px]:border-t-0 max-[860px]:pt-0"
      >
        <span className="text-[8.5px] font-bold tracking-[.04em] text-[#6b7280] uppercase">
          Seats
        </span>
        <span className="max-w-[68px] text-[9.5px] leading-[1.35] text-[#9ca3af]">
          Not set in Vehicles
        </span>
      </div>
    );
  const up = canSeatUp(seats, adj, caps);
  const down = canSeatDown(seats, adj);
  const large = isLargeBus(seats);
  const showUp = hasSeatUp(seats, caps);
  const over = overCaps(seats, adj, caps);
  const atCaps = caps != null && !over && effectiveSeats(seats, adj) >= caps;
  const upTitle =
    caps != null
      ? up
        ? `Add a seat for today (up to Caps ${caps})`
        : `Caps is ${caps} — this vehicle can’t take more.`
      : !up
        ? "Large buses (54+ seats) can only add 1 seat."
        : undefined;
  return (
    <div
      data-seat-box
      // 没存的车跳过来、后端说 Caps / 座位不对时光标放在这里（unsaved-vehicles fieldOfError）。
      data-f="seats"
      tabIndex={-1}
      title="Today’s dispatch only — doesn’t change this vehicle’s seat count in Settings"
      className="mt-[3px] flex w-full flex-col items-center gap-0.5 border-t border-dashed border-black/10 pt-[5px] max-[860px]:w-auto max-[860px]:items-start max-[860px]:border-t-0 max-[860px]:pt-0"
    >
      <span className="flex items-center gap-[3px] text-[8.5px] font-bold tracking-[.04em] text-[#6b7280] uppercase">
        {adj ? (
          <span aria-hidden className="size-[5px] rounded-full bg-[#e7b75a]" />
        ) : null}
        Seats
      </span>
      <span
        data-seat-num
        className={cn(
          "text-[14px] leading-none font-bold tabular-nums",
          adj ? "text-[#8a5a00]" : "text-[#1a1a1a]",
        )}
      >
        {effectiveSeats(seats, adj)}
      </span>
      {adj ? (
        <span className="text-[9px] text-[#9ca3af]">
          {seats} {adj > 0 ? "+" : "−"}
          {Math.abs(adj)}
        </span>
      ) : null}
      {caps != null ? (
        <span
          data-seat-caps={over ? "over" : atCaps ? "at" : "below"}
          className={cn(
            "text-[9.5px] tabular-nums",
            over
              ? "font-semibold text-[#b91c1c]"
              : atCaps
                ? "font-[650] text-[#1a1a1a]"
                : "text-[#6b7280]",
          )}
        >
          {over ? `Over Caps ${caps}` : `Caps ${caps}`}
        </span>
      ) : null}
      <div hidden={viewOnly} className="mt-px flex items-center gap-1">
        <button
          type="button"
          aria-label="Decrease seats"
          data-seat-down
          disabled={!down}
          title={
            !down && large && adj === 0 && caps == null
              ? "Large buses (54+ seats) can only add 1 seat."
              : undefined
          }
          onClick={() => onChange(adj - 1)}
          className={SEAT_BTN}
        >
          −
        </button>
        {showUp ? (
          <button
            type="button"
            aria-label="Increase seats"
            data-seat-up
            data-seat-hint={hint && up ? "" : undefined}
            disabled={!up}
            title={upTitle}
            onClick={() => onChange(adj + 1)}
            className={cn(
              SEAT_BTN,
              hint && up && "border-[#e7b75a] shadow-[0_0_0_2px_#fdf0d2]",
            )}
          >
            +
          </button>
        ) : null}
      </div>
      {pending ? (
        <span data-seat-pending className="text-[9px] text-[#8a5a00]">
          Unsaved
        </span>
      ) : null}
      {adj && !viewOnly ? (
        <button
          type="button"
          data-seat-reset
          onClick={() => onChange(0)}
          className="mt-px cursor-pointer border-0 bg-transparent p-0 text-[9px] text-[#185fa5] underline"
        >
          Reset
        </button>
      ) : null}
    </div>
  );
}

/** 旧 `.cell`。 */
const CELL = "flex min-w-0 flex-col gap-1";

/**
 * 团块 / Private Tour：一台车一块（旧 `.vrow.vblock`，Scope Version 4）。
 * 左边一条：大字 Bus 字母、车号、GPS；右边：一句大白话 + Ready / Needs，第一排四个框，第二排酒店。
 */
export function VanBlock({
  rows,
  idx,
  L,
  isDup,
  seatPending = false,
  disabled = false,
  onChange,
  onRemove,
  notNeeded,
  onFarmOut,
  farmOutOff,
  orders,
  save,
  shuttleAsk,
  shuttleStopPax,
  seatShort,
  letterIssue,
  unsavedNote,
}: RowProps) {
  const viewOnly = useViewOnly();
  const row = rows[idx];
  const veh = L.vehicle(row.vehicle_id);
  const dg = isDriverGuide(row);
  const guide = dg ? null : L.guide(row.guide_hr_id);
  // Private Tour 手填的酒店也算一家（「· N hotels」和「Needs hotel」）。
  const nHotels = row.location_ids.length + (row.pickup_typed?.trim() ? 1 : 0);
  // Annie 2026-12-27 选 B（Add hotel 右边常驻输入框）+「在框后面做个说明可以手动编辑」。
  // PREVIEW ONLY：?typedHotelUi=menu ⇒ 没选的 A 样子（下拉里一项 + 弹框），上线前删掉 A。
  const boxUi = !(
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("typedHotelUi") === "menu"
  );
  const typedBox =
    row.shift === "private_tour" && boxUi && !viewOnly ? (
      <input
        type="text"
        data-f="pickup-typed"
        aria-label="Type a hotel"
        maxLength={PICKUP_TYPED_MAX}
        value={row.pickup_typed ?? ""}
        placeholder="Type a hotel"
        onChange={(e) =>
          onChange({ ...row, pickup_typed: e.target.value || null })
        }
        className="h-8 w-[260px] max-w-full rounded-[7px] border border-[#cbd2dc] bg-paper px-[11px] text-[13px] text-[#1a1a1a] max-[860px]:w-full"
      />
    ) : null;
  // 框后面的说明：灰色小字、不是按钮；手机上收掉（CLAUDE.md 手机版：纯操作提示 max-sm:hidden）。
  const typedNote = typedBox ? (
    <span
      data-pickup-typed-note
      className="text-[12px] text-[#6b7280] max-sm:hidden"
    >
      Type the hotel name if it&rsquo;s not in the list.
    </span>
  ) : null;
  const typeHotel =
    row.shift === "private_tour" && !boxUi
      ? () => {
          const t = askHotel(row.pickup_typed ?? null);
          if (t) onChange({ ...row, pickup_typed: t });
        }
      : undefined;
  const hasDefaults = L.defaultStops(row.shift, row.manifest_id).length > 0;
  const hasDrv = hasDriver(row);
  const hasGuide = !!(row.guide_hr_id || row.guide_typed_name);
  const also = alsoOn(rows, idx, L);
  const alsoDrv = alsoBy(rows, idx, L);
  const missing = [
    !hasDrv && "driver",
    !hasGuide && "guide",
    !row.vehicle_id && "vehicle",
    // 大巴团不提醒酒店（92，Annie 选 A）：Shuttle 站按车另有提示。
    !nHotels && row.shift !== META.bus_tour_shift && "hotel",
  ].filter(Boolean) as string[];
  const pick =
    (f: "driver" | "vehicle" | "tour" | "guide" | "bus") => (v: string) => {
      const n = applyField(row, f, v, L);
      if (n) onChange(n);
    };
  const removed = isCclRemoved(row);
  return (
    <fieldset
      data-idx={idx}
      data-ccl-removed={removed || undefined}
      disabled={disabled}
      className={cn(
        ROW_RESET,
        // ⚠️ 不能 overflow:hidden：Edit 菜单是绝对定位的弹层（同旧页面）。
        "vrow mt-3 grid grid-cols-[92px_minmax(0,1fr)] items-stretch rounded-[10px] border border-[#dfe3e8] max-[860px]:grid-cols-1",
        removed
          ? "bg-[#fdeceb] shadow-[0_0_0_2px_#b3261e]"
          : notNeeded !== undefined &&
              "bg-[#fff8db] shadow-[0_0_0_2px_#f5c518]",
      )}
    >
      {removed ? (
        <CclRemovedStrip
          onRemove={onRemove}
          onKeep={() => onChange(markKeep(row))}
          viewOnly={viewOnly}
        />
      ) : isKeepPending(row) ? (
        <CclKeptStrip
          onUndo={() => onChange(undoKeep(row))}
          viewOnly={viewOnly}
        />
      ) : notNeeded !== undefined ? (
        <div
          data-not-needed
          className="col-span-full flex flex-wrap items-center gap-2.5 rounded-t-[10px] border-b border-[#f5c518] bg-[#fdf1c4] px-3 py-[7px] text-[12.5px] font-[650] text-[#8a5a00]"
        >
          Not needed for {notNeeded} guests
          <button
            hidden={viewOnly}
            type="button"
            onClick={onRemove}
            className="h-[26px] rounded-[7px] border border-[rgba(138,90,0,.35)] bg-paper px-2.5 text-[12px] text-[#8a5a00] hover:bg-[#fffbeb]"
          >
            Remove
          </button>
        </div>
      ) : null}
      <div className="flex flex-col items-center gap-1.5 rounded-l-[10px] border-r border-[#dfe3e8] bg-paper px-2 py-3 text-center max-[860px]:flex-row max-[860px]:justify-start max-[860px]:rounded-t-[10px] max-[860px]:rounded-bl-none max-[860px]:border-r-0 max-[860px]:border-b">
        <span className="text-[11px] font-bold tracking-[.06em] text-[#1a1a1a] uppercase">
          Bus
        </span>
        <span
          data-bus-letter
          // G485：手填的字母可能很长（最多 40）：一两个字照旧大字，长的小一号、一行放不下就省略号，完整的在 title。
          title={row.bus_label || undefined}
          className={cn(
            "max-w-full truncate leading-none tracking-[-.02em]",
            row.bus_label && row.bus_label.length <= 2
              ? "text-[30px] font-[750] text-[#1a1a1a]"
              : row.bus_label
                ? "text-[15px] leading-[1.2] font-[750] text-[#1a1a1a]"
                : "text-[15px] font-semibold text-[#1a1a1a]",
          )}
        >
          {row.bus_label || "-"}
        </span>
        <span
          className={cn(
            "[overflow-wrap:anywhere] tabular-nums",
            veh
              ? "text-[13px] font-[650] text-[#1a1a1a]"
              : "text-[12px] font-semibold text-[#8a5a00]",
          )}
        >
          {veh
            ? `#${veh.van_no}`
            : row.vehicle_id
              ? "Retired vehicle"
              : "No vehicle"}
        </span>
        <GpsPill v={veh} />
        {row.shift === META.bus_tour_shift ? (
          <SeatBox
            seats={veh?.seats ?? null}
            caps={veh?.caps ?? null}
            adj={row.seat_adjustment ?? 0}
            pending={seatPending}
            hint={seatShort?.kind === "add"}
            onChange={(a) => onChange({ ...row, seat_adjustment: a })}
          />
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col px-3.5 pt-2.5 pb-3">
        <div className="mb-1 flex flex-wrap items-center gap-x-2.5 gap-y-2 border-b-[0.5px] border-black/[.07] pb-[9px]">
          <span className="min-w-0 text-[13px] text-[#1a1a1a] [&_b]:font-[650] [&_b]:text-[#1a1a1a]">
            {!hasDrv ? (
              row.driver_name ? (
                <Gone name={row.driver_name} role="driver" />
              ) : (
                "No driver yet"
              )
            ) : (
              <>
                <b>
                  {row.driver_typed_name ||
                    L.driverName(row.driver_hr_id) ||
                    "A driver no longer on the list"}
                </b>
                {dg ? " drives and guides" : " drives"}
                {!dg && hasGuide ? (
                  <>
                    {" "}
                    ·{" "}
                    <b>
                      {row.guide_typed_name ||
                        guide?.name ||
                        "a guide no longer on the list"}
                    </b>{" "}
                    guides
                  </>
                ) : null}
              </>
            )}
            {!hasGuide && row.guide_name ? (
              <>
                {" "}
                · <Gone name={row.guide_name} role="guide" />
              </>
            ) : null}
            {` · ${nHotels} hotel${nHotels === 1 ? "" : "s"}`}
          </span>
          {missing.length ? (
            <span className="rounded-full border border-[#e7b75a] bg-[#fdf6e7] px-[9px] py-[3px] text-[11px] font-bold whitespace-nowrap text-[#8a5a00]">
              Needs {missing.join(", ")}
            </span>
          ) : (
            <span className="rounded-full bg-[#e6f4ec] px-[9px] py-[3px] text-[11px] font-bold whitespace-nowrap text-[#1e6b43]">
              Ready
            </span>
          )}
          {isDup ? <Pill tone="warn">Duplicate row</Pill> : null}
          {also.length ? (
            <Pill tone="warn">Also on vehicle {also.join(", ")}</Pill>
          ) : null}
          {alsoDrv.length ? (
            <Pill tone="warn">Also driven by {alsoDrv.join(", ")}</Pill>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            {onFarmOut ? (
              <button
                type="button"
                data-farm-out-on
                onClick={farmOutOff ? undefined : onFarmOut}
                disabled={!!farmOutOff}
                title={farmOutOff}
                className="inline-flex h-[34px] items-center gap-1.5 rounded-[7px] border border-[#cbd2dc] bg-paper px-3 text-[13px] leading-none font-medium text-[#111827] hover:bg-[#f4f5f7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3b82f6] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span aria-hidden>⇄</span> Farm out
              </button>
            ) : null}
            <EditMenu
              onClear={() => onChange({ ...row, location_ids: [] })}
              onRemove={onRemove}
            />
            {save ? <RowSave s={save} /> : null}
          </div>
        </div>
        {seatShort ? (
          <div
            data-seat-short={seatShort.kind}
            className="mt-2 rounded-[8px] border border-[#e7b75a] bg-[#fdf6e7] px-2.5 py-1.5 text-[12.5px] leading-[1.45] text-[#8a5a00]"
          >
            <b className="font-[650]">{seatShortTitle(seatShort)}</b>
            <br />
            {seatShortHint(seatShort)}
          </div>
        ) : null}
        {letterIssue ? (
          <p
            data-letter-issue
            className="m-0 mt-2 text-[12.5px] leading-[1.45] font-semibold text-[#b91c1c]"
          >
            {letterIssue}
          </p>
        ) : null}
        {unsavedNote}
        {row.shift !== META.bus_tour_shift ? (
          <div className="flex flex-wrap items-center gap-2 pt-[9px]">
            {orders ? (
              <>
                <span className="text-[12px] font-bold whitespace-nowrap text-[#1a1a1a]">
                  Order
                </span>
                <div className="w-auto max-w-full min-w-[260px] max-[860px]:w-full max-[860px]:min-w-0">
                  <OrderSelect
                    row={row}
                    orders={orders}
                    onPick={(v) =>
                      onChange(
                        applyPickupSuggest(
                          {
                            ...row,
                            order_number: v || null,
                            order_number_set_by_staff: !!v,
                          },
                          orders,
                        ),
                      )
                    }
                  />
                </div>
                {row.order_number_set_by_staff ? (
                  <span
                    data-pinned
                    className="rounded-full border border-[#b5d4f4] bg-[#e8f3fc] px-[9px] py-[3px] text-[11px] font-bold whitespace-nowrap text-[#185FA5]"
                  >
                    Pinned by staff
                  </span>
                ) : null}
              </>
            ) : null}
            {/* 对上订单的车，团名就是订单的产品名，不再选；没订单（或后端没上线）照旧选团 / 手填。 */}
            {!orders || !row.order_number ? (
              <>
                <span className="text-[12px] font-bold whitespace-nowrap text-[#1a1a1a]">
                  Private Tour
                </span>
                <div className="w-auto max-w-full min-w-[220px] max-[860px]:w-full max-[860px]:min-w-0">
                  <TourSelect row={row} L={L} onPick={pick("tour")} />
                </div>
              </>
            ) : null}
          </div>
        ) : null}
        <div className="grid grid-cols-4 items-start gap-2.5 pt-[9px] pb-[7px] max-[860px]:grid-cols-1">
          <div className={VF}>
            <DriverSelect row={row} L={L} onPick={pick("driver")} />
            <CclHint row={row} field="driver" L={L} />
          </div>
          <div className={VF}>
            <GuideSelect row={row} L={L} onPick={pick("guide")} />
            <CclHint row={row} field="guide" L={L} />
          </div>
          <div className={VF}>
            <VehicleSelect row={row} L={L} todo onPick={pick("vehicle")} />
            <CclHint row={row} field="vehicle" L={L} />
          </div>
          <div className={VF}>
            <BusSelect row={row} bad={!!letterIssue} onPick={pick("bus")} />
          </div>
        </div>
        <div className="border-t-[0.5px] border-dashed border-black/[.08] pt-[7px] pb-0.5">
          <div className={VF}>
            {hasDefaults ? (
              <span className="text-[11px] font-medium text-[#1d4ed8]">
                Usual stops filled in
              </span>
            ) : null}
            {shuttleAsk && !viewOnly ? (
              // 提示放在下拉右边同一行（Annie「这么宽的地方，难道不可以放在选择框的右边么」）。
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
                <StopSelect
                  rows={rows}
                  idx={idx}
                  L={L}
                  shuttlePax={shuttleStopPax}
                  onType={typeHotel}
                  onAdd={(id) =>
                    onChange({
                      ...row,
                      location_ids: [...row.location_ids, id],
                    })
                  }
                />
                <ShuttleHint ask={shuttleAsk} />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <StopSelect
                  rows={rows}
                  idx={idx}
                  L={L}
                  shuttlePax={shuttleStopPax}
                  onType={typeHotel}
                  onAdd={(id) =>
                    onChange({
                      ...row,
                      location_ids: [...row.location_ids, id],
                    })
                  }
                />
                {typedBox}
                {typedNote}
              </div>
            )}
            <Chips
              row={row}
              L={L}
              numbered={hasDefaults}
              onDropTyped={
                boxUi
                  ? undefined
                  : () => onChange({ ...row, pickup_typed: null })
              }
              onDrop={(id) =>
                onChange({
                  ...row,
                  location_ids: row.location_ids.filter((l) => l !== id),
                })
              }
            />
            <CclExtras row={row} />
          </div>
        </div>
        <div className="mt-1.5">
          <NoteInput row={row} onChange={onChange} />
        </div>
      </div>
    </fieldset>
  );
}

/** 旧 `.vf`。 */
const VF = "flex min-w-0 flex-col gap-[3px]";
