"use client";

import { Fragment, createContext, useContext } from "react";

import { cn } from "@/lib/utils";

import { nameList, type UnsavedUnit } from "./send-holds";
import {
  type UnsavedVehicle,
  fullName,
  notSavedCount,
  removedNoteText,
  vehicleNoteText,
} from "./unsaved-vehicles";

/** 蓝色下划线链接（同 Need a look 的 View › / Schedule check 的 Fix ›）。 */
export const JUMP_LINK =
  "cursor-pointer border-0 bg-transparent p-0 text-left text-[13px] font-semibold text-[#1d4ed8] underline underline-offset-2 hover:text-[#1e40af]";

/** 一串没存的车的链接：「West Rim Bus Tour Bus B ›」，点哪台跳哪台；存不上的红字、排最前。 */
export function UnsavedVehicleLinks({
  list,
  onGo,
}: {
  list: UnsavedVehicle[];
  onGo: (v: UnsavedVehicle) => void;
}) {
  return [...list.filter((v) => v.error), ...list.filter((v) => !v.error)].map(
    (v) => (
      <Fragment key={v.key}>
        {" "}
        <button
          type="button"
          data-unsaved-vehicle={v.kind}
          data-unit={v.unit}
          data-failed={v.error ? "" : undefined}
          onClick={() => onGo(v)}
          className={cn(
            JUMP_LINK,
            v.error && "text-[#b3261e] hover:text-[#8f1d17]",
          )}
        >
          {fullName(v)}
          {v.kind === "removed" ? " removed" : ""}
          {v.error ? " save failed" : ""} ›
        </button>
      </Fragment>
    ),
  );
}

/**
 * 车卡里的说明行（只在没存的车上出，存好或改回原样就没了）：黄 = 改了没存，红 = 后端退回（原话去掉 Row N:）。
 * 样子同车卡上已有的座位黄框；红框用 Send 标签红框的颜色。还有下一台没存的车时出「Next unsaved vehicle ›」。
 */
export function VehicleNote({
  v,
  next,
  onGo,
  flush = false,
}: {
  v: UnsavedVehicle;
  next: UnsavedVehicle | null;
  onGo: (v: UnsavedVehicle) => void;
  /** Morning Relay 行：外面一层已经管了上边距。 */
  flush?: boolean;
}) {
  const t = vehicleNoteText(v);
  return (
    <div
      role={t.tone === "error" ? "alert" : undefined}
      data-vehicle-note={t.tone}
      className={cn(
        !flush && "mt-2",
        "flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-[8px] border px-2.5 py-1.5 text-[12.5px] leading-[1.45]",
        t.tone === "error"
          ? "border-[#e9b3b3] bg-[#fdecec] text-[#A32D2D]"
          : "border-[#e7b75a] bg-[#fdf6e7] text-[#8a5a00]",
      )}
    >
      <span data-vehicle-note-text className="min-w-0 flex-1">
        <b className="font-[650]">{t.lead}</b> {t.text}
      </span>
      {next ? (
        <button
          type="button"
          data-next-unsaved
          onClick={() => onGo(next)}
          className={cn(JUMP_LINK, "text-[12.5px] max-sm:basis-full")}
        >
          Next unsaved vehicle ›
        </button>
      ) : null}
    </div>
  );
}

/** 团标题下：这一块删掉的车（页面上已经没有，跳到团时看这一句）。 */
export function RemovedNote({
  v,
  next,
  onGo,
}: {
  v: UnsavedVehicle;
  next: UnsavedVehicle | null;
  onGo: (v: UnsavedVehicle) => void;
}) {
  return (
    <div
      data-removed-note={v.sec}
      className="mx-5 mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-[8px] border border-[#e7b75a] bg-[#fdf6e7] px-2.5 py-1.5 text-[12.5px] leading-[1.45] text-[#8a5a00]"
    >
      <span className="min-w-0 flex-1">{removedNoteText(v)}</span>
      {next ? (
        <button
          type="button"
          data-next-unsaved
          onClick={() => onGo(next)}
          className={cn(JUMP_LINK, "text-[12.5px] max-sm:basis-full")}
        >
          Next unsaved vehicle ›
        </button>
      ) : null}
    </div>
  );
}

/** 没存的车 + 跳过去（排车页给），Send 标签里的红字都用它；没给 = 只有字。 */
export const UnsavedCarsContext = createContext<{
  list: UnsavedVehicle[];
  go: (v: UnsavedVehicle) => void;
} | null>(null);

/** 这几个单元里没存的车（存不上的最前）。 */
export function useUnsavedOf(units: UnsavedUnit[]) {
  const ctx = useContext(UnsavedCarsContext);
  const ids = units.map((u) => u.unit);
  const list = (ctx?.list ?? []).filter((v) => ids.includes(v.unit));
  return {
    list: [...list.filter((v) => v.error), ...list.filter((v) => !v.error)],
    go: ctx?.go ?? (() => {}),
  };
}

/** 「Go to Bus B ›」；几台 = 每台一个链接。红字里用，跟着红字的颜色。 */
function HoldLinks({
  list,
  go,
}: {
  list: UnsavedVehicle[];
  go: (v: UnsavedVehicle) => void;
}) {
  return list.map((v) => (
    <Fragment key={v.key}>
      {" "}
      <button
        type="button"
        data-hold-unit={v.unit}
        onClick={() => go(v)}
        className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[inherit] underline underline-offset-2"
      >
        {list.length === 1
          ? `Go to ${v.kind === "removed" ? v.unitName : v.name}`
          : fullName(v)}{" "}
        ›
      </button>
    </Fragment>
  ));
}

/**
 * 被挡的发送键旁边：「West Rim Bus B not saved. Go to Bus B ›」；几台：「2 vehicles not saved: … ›」。
 * then = 接在后面的半句（名单上方：那个团的司机发不了）。
 */
export function HoldLine({
  units,
  then = "",
}: {
  units: UnsavedUnit[];
  then?: string;
}) {
  const { list, go } = useUnsavedOf(units);
  return (
    <>
      {list.length === 1
        ? `${fullName(list[0])} not saved`
        : list.length
          ? notSavedCount(list)
          : `${nameList(units)} not saved`}
      {then ? `: ${then}.` : list.length > 1 ? ":" : "."}
      <HoldLinks list={list} go={go} />
    </>
  );
}

/** 名单里不能勾的那一行：「Bus B not saved. Go to Bus B ›」；几台先跳第一台。 */
export function HoldCell({ units }: { units: UnsavedUnit[] }) {
  const { list, go } = useUnsavedOf(units);
  return (
    <>
      {list.length === 1
        ? `${list[0].name} not saved`
        : list.length
          ? notSavedCount(list)
          : `${nameList(units)} not saved`}
      .
      <HoldLinks list={list.slice(0, 1)} go={go} />
    </>
  );
}
