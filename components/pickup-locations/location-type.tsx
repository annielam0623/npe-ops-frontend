"use client";

import { cn } from "@/lib/utils";

/** 三个类别勾的值（G420 加 is_event）。 */
export interface LocationTypes {
  is_tour_bus: boolean;
  is_shuttle: boolean;
  is_event: boolean;
}

/** 三个都没勾（后端没带 is_event 时 is_event 恒为 false，就是原来的两个都没勾）。 */
export function noType(t: {
  is_tour_bus?: boolean | null;
  is_shuttle?: boolean | null;
  is_event?: boolean | null;
}): boolean {
  return !t.is_tour_bus && !t.is_shuttle && !t.is_event;
}

/** 三个都不勾按 Add / Save 的红字：后端带 is_event 了用后端 400 原话（G420），没带照旧。 */
export function typeRequiredMessage(eventSupported: boolean): string {
  return eventSupported
    ? "Pick at least one type: Tour bus pick-up, Shuttle stop or Event pick-up."
    : "Tick Tour bus pick-up, Shuttle stop, or both.";
}

/**
 * 类别勾（preview v3 Q5 A：可以都勾，同一条记录在几块都出现）。只看勾分块，不按名字猜。
 * G420（Annie 2026-12-10「G420 Q1选A动手」）：第三个勾「Event pick-up」；event 没传（后端还没带 is_event）时照旧两个勾。
 */
export function TypeChecks({
  tourBus,
  shuttle,
  event,
  disabled,
  onChange,
  idPrefix,
  compact = false,
}: {
  tourBus: boolean;
  shuttle: boolean;
  /** undefined = 后端还没带 is_event，不出第三个勾。 */
  event?: boolean;
  disabled?: boolean;
  onChange: (next: LocationTypes) => void;
  idPrefix: string;
  /** 表格行里：小字、一行。 */
  compact?: boolean;
}) {
  const label = cn(
    "inline-flex items-center gap-1.5 whitespace-nowrap text-[#1a1a1a] night:text-white/80",
    compact ? "text-[11px]" : "text-[13px]",
  );
  const now: LocationTypes = {
    is_tour_bus: tourBus,
    is_shuttle: shuttle,
    is_event: !!event,
  };
  return (
    <span
      data-type-checks
      className={cn(
        "flex flex-wrap items-center",
        compact ? "gap-x-3 gap-y-0.5" : "gap-x-[18px] gap-y-1",
      )}
    >
      <label className={label} htmlFor={`${idPrefix}-tour-bus`}>
        <input
          id={`${idPrefix}-tour-bus`}
          type="checkbox"
          checked={tourBus}
          disabled={disabled}
          onChange={(e) => onChange({ ...now, is_tour_bus: e.target.checked })}
        />
        Tour bus pick-up
      </label>
      <label className={label} htmlFor={`${idPrefix}-shuttle`}>
        <input
          id={`${idPrefix}-shuttle`}
          type="checkbox"
          checked={shuttle}
          disabled={disabled}
          onChange={(e) => onChange({ ...now, is_shuttle: e.target.checked })}
        />
        Shuttle stop
      </label>
      {event !== undefined ? (
        <label className={label} htmlFor={`${idPrefix}-event`}>
          <input
            id={`${idPrefix}-event`}
            type="checkbox"
            checked={event}
            disabled={disabled}
            onChange={(e) => onChange({ ...now, is_event: e.target.checked })}
          />
          Event pick-up
        </label>
      ) : null}
    </span>
  );
}

/** 「also Shuttle」/「also Tour bus」/「also Event」小标签：勾了几种的点，几块都出现，互相标。 */
export function AlsoTag({ children }: { children: string }) {
  return (
    <span className="ml-1.5 inline-block rounded-[6px] bg-[#e0e7ff] px-1.5 align-[1px] text-[10.5px] font-semibold text-[#3730a3] night:bg-indigo-400/15 night:text-indigo-200">
      {children}
    </span>
  );
}
