"use client";

import { useId } from "react";

import { Modal } from "@/components/ui/modal";
import type { RelayPull } from "@/lib/dispatch-api";
import { tourColorFor } from "@/lib/tour-colors";
import { cn } from "@/lib/utils";

import { hooverPopupNote } from "./hoover-auto";
import { useAutoNow } from "./hoover-crew-rows";
import { endDot, vehicleCount, type UnsavedVehicle } from "./unsaved-vehicles";

/** 蓝色实心、白字（同「Open in Main manifest →」那类跳转键，Annie 2026-11-13 选 D）。 */
const GO =
  "min-w-[140px] cursor-pointer rounded-[8px] border-0 bg-[#3b82f6] px-3 py-2 text-[14px] font-semibold whitespace-nowrap text-white hover:bg-[#2563eb] max-sm:min-w-0";

interface Row {
  key: string;
  /** 「Hoover Dam · Bus A」；CCL 那种只写团名。 */
  who: string;
  color: string;
  text: string;
  /** 红字：存不上的原因 / Hoover 到点会怎样。 */
  bad: string | null;
  go: UnsavedVehicle | null;
}

const upper = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * 点 Send 时还有没存的车 ⇒ 弹窗，一台车一行写改了什么、跳过去存（Annie 2027-01-01「你要直接告诉他哪些东西没有save，
 * 你需要去这里完成了save才能继续发送」，看过短版图「可以，检查和核对都通过后直接上线」）。
 * 点外面、按 Esc 不关；「Send other tours first」关掉、留在 Send，别的团照发。
 *
 * 数据从哪来：页面上没存的车（unsaved-vehicles.ts）、relay-pull 的 hoover_auto。到哪去：只显示和跳转，不存、不发。
 */
export function SendUnsavedDialog({
  list,
  ccl,
  pull,
  date,
  colors,
  onGo,
  onClose,
}: {
  list: UnsavedVehicle[];
  /** CCL 预填的一天：按一次 Save 整天都存，所以按团写、只有一个键。 */
  ccl: boolean;
  pull: RelayPull | null;
  date: string;
  /** 团色（manifest_id → 颜色），同 Assign 团卡片。 */
  colors: Record<number, string | null>;
  onGo: (v: UnsavedVehicle) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const now = useAutoNow();
  const colorOf = (v: UnsavedVehicle) =>
    v.unit === "relay"
      ? "#0f766e"
      : ((v.unit.startsWith("tour:")
          ? colors[Number(v.unit.slice(5))]
          : null) ?? tourColorFor(v.unitName));
  const auto = (v: UnsavedVehicle) =>
    pull ? hooverPopupNote(v, pull, date, now) : null;
  const sorted = [
    ...list.filter((v) => v.error),
    ...list.filter((v) => !v.error),
  ];
  const n = vehicleCount(list);
  const rows: Row[] = ccl
    ? [...new Set(list.map((v) => v.unit))].map((unit) => {
        const mine = list.filter((v) => v.unit === unit);
        const k = vehicleCount(mine);
        return {
          key: unit,
          who: mine[0].unitName,
          color: colorOf(mine[0]),
          text: `${k} vehicle${k === 1 ? "" : "s"}`,
          bad: [...new Set(mine.map(auto).filter(Boolean))].join(" ") || null,
          go: null,
        };
      })
    : sorted.map((v) => ({
        key: v.key,
        who: `${v.unitName} · ${upper(v.name)}`,
        color: colorOf(v),
        text: v.what,
        bad: v.error ? endDot(v.error) : auto(v),
        go: v,
      }));
  const s = n === 1 ? "" : "s";
  return (
    <Modal
      titleId={titleId}
      panelClassName="flex max-h-[90%] max-w-[620px] flex-col overflow-hidden"
    >
      <h2
        id={titleId}
        className="m-0 px-[22px] pt-[18px] pb-3.5 text-[18px] leading-snug font-semibold max-sm:px-3.5 max-sm:pt-4 max-sm:pb-3 max-sm:text-[17px]"
      >
        {ccl
          ? `CCL’s ${n} vehicle${s} not saved. Save once to send.`
          : `${n} vehicle${s} not saved. Save to send.`}
      </h2>
      <ul
        data-send-unsaved
        className="m-0 min-h-0 flex-1 list-none overflow-y-auto border-y border-[#e5e7eb] p-0 text-[14px] leading-[1.45]"
      >
        {rows.map((r, i) => (
          <li
            key={r.key}
            className={cn(
              "flex items-center gap-2.5 px-[22px] py-2.5 max-sm:px-3.5",
              i > 0 && "border-t border-[#eef0f3]",
            )}
          >
            <div
              className="min-w-0 flex-1 border-l-[5px] pl-2.5 break-words"
              style={{ borderColor: r.color }}
            >
              <b>{r.who}</b>
              {r.text ? `: ${r.text}` : ""}
              {r.bad ? (
                <>
                  {" "}
                  <span data-row-bad className="font-semibold text-[#b3261e]">
                    {r.bad}
                  </span>
                </>
              ) : null}
            </div>
            {r.go ? (
              <button type="button" onClick={() => onGo(r.go!)} className={GO}>
                Go to {r.go.kind === "removed" ? r.go.unitName : r.go.name} ›
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between gap-3 px-[22px] pt-3 pb-3.5 max-sm:px-3.5">
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer border-0 bg-transparent p-0 text-[13px] text-[#57534e] underline"
        >
          Send other tours first
        </button>
        {ccl ? (
          <button type="button" onClick={() => onGo(sorted[0])} className={GO}>
            Go to Assign ›
          </button>
        ) : null}
      </div>
    </Modal>
  );
}
