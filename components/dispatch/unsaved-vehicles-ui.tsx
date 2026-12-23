"use client";

import { Fragment, createContext, useContext } from "react";

import { cn } from "@/lib/utils";

import type { UnsavedUnit } from "./send-holds";
import {
  type UnsavedVehicle,
  removedLinkText,
  removedNoteText,
  vehicleNoteText,
} from "./unsaved-vehicles";

/** 蓝色下划线链接（同 Need a look 的 View › / Schedule check 的 Fix ›）。 */
export const JUMP_LINK =
  "cursor-pointer border-0 bg-transparent p-0 text-left text-[13px] font-semibold text-[#1d4ed8] underline underline-offset-2 hover:text-[#1e40af]";

/**
 * Send 黄条下面：按团分行逐台列出没存的车，点哪台跳哪台（Annie 2026-12-22 preview v2 ①）。
 * 存不上的车红字「— could not be saved」排在最前（unsavedVehicles 已排好）；删掉的一组写「N vehicle(s) removed ›」。
 * 手机上照旧全文（是要点的东西，不收）。
 */
export function UnsavedVehicleLinks({
  units,
  list,
  onGo,
}: {
  units: UnsavedUnit[];
  list: UnsavedVehicle[];
  onGo: (v: UnsavedVehicle) => void;
}) {
  return (
    <div data-unsaved-vehicles className="flex basis-full flex-col gap-1.5">
      {units.map((u) => {
        const vs = list.filter((v) => v.unit === u.unit);
        if (!vs.length) return null;
        return (
          <div
            key={u.unit}
            data-unsaved-unit={u.unit}
            className="flex flex-wrap items-baseline gap-x-4 gap-y-1"
          >
            <b className="min-w-[150px] max-sm:min-w-0 max-sm:basis-full">
              {u.name}
            </b>
            {vs.map((v) => (
              <button
                key={v.key}
                type="button"
                data-unsaved-vehicle={v.kind}
                data-failed={v.error ? "" : undefined}
                onClick={() => onGo(v)}
                className={cn(
                  JUMP_LINK,
                  v.error && "text-[#b3261e] hover:text-[#8f1d17]",
                )}
              >
                {v.kind === "removed"
                  ? removedLinkText(v)
                  : `${v.labels[0]}${v.error ? " — could not be saved" : ""}`}{" "}
                ›
              </button>
            ))}
          </div>
        );
      })}
    </div>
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
      <span className="min-w-0 flex-1">
        <b className="font-[650]">Not saved yet:</b> {removedNoteText(v)}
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

/** Send 标签红字里的团名点了跳到哪：排车页（dispatch-view）给，Relay 面板里的红字都用它。没给 = 团名是普通字。 */
export const GoUnitContext = createContext<((unit: string) => void) | null>(
  null,
);

/**
 * Send 标签红字里的团名（「A」「A and B」「A, B and C」，同 nameList），每个团名是链接，点了跳到这个团第一台没存的车。
 * 字一个不改（Annie Q1 = A）；红色下划线，跟着红字的颜色。
 */
export function UnitNameLinks({ units }: { units: UnsavedUnit[] }) {
  const onGo = useContext(GoUnitContext);
  return (
    <>
      {units.map((u, i) => (
        <Fragment key={u.unit}>
          {i === 0 ? "" : i === units.length - 1 ? " and " : ", "}
          {onGo ? (
            <button
              type="button"
              data-hold-unit={u.unit}
              onClick={() => onGo(u.unit)}
              className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[inherit] underline underline-offset-2"
            >
              {u.name}
            </button>
          ) : (
            u.name
          )}
        </Fragment>
      ))}
    </>
  );
}
