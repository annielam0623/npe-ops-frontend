"use client";

import { useState } from "react";

import {
  DARK_ADD_BUTTON_CLASS,
  DARK_SECONDARY_BUTTON_CLASS,
} from "@/components/ui/buttons";
import { cn } from "@/lib/utils";
import type { RosterDay, RosterGuideOption } from "@/types";

import { formatLongDate } from "./config";
import { shortDate, STATUS_BG, STATUS_LABEL } from "./guides-config";
import { DarkDialog } from "./guides-ui";

/** 手打的名字最长（后端 GUIDE_NAME_MAX）。 */
const NAME_MAX = 60;

type Group = "available" | "none" | "off";
const GROUPS: Group[] = ["available", "none", "off"];

/**
 * 选导游：Available 在前、没填的在中间（灰）、OFF 在最后。选 OFF 的人先问一句（只有 OFF 问，方案 §8 第 3 条）。
 * 名单里没有的可以照打的名字加（同 Bus Tour 标签的 + guide）。选了只放在页面上，按 Save 才存。
 */
export function GuidePicker({
  day,
  tour,
  guides,
  taken,
  busyOn,
  onPick,
  onClose,
}: {
  day: RosterDay;
  tour: string;
  guides: RosterGuideOption[];
  /** 已经在这条线上的人：不再列。 */
  taken: { ids: Set<number>; names: Set<string> };
  /** 这天已经排在别的线上：名字后面写线名。 */
  busyOn: Map<number, string>;
  onPick: (pick: { hrId: number | null; name: string }) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [offAsk, setOffAsk] = useState<RosterGuideOption | null>(null);
  const typed = query.trim();
  const q = typed.toLowerCase();
  const left = guides.filter((g) => !taken.ids.has(g.hr_id));
  const shown = left.filter((g) => g.name.toLowerCase().includes(q));
  const exact = guides.some((g) => g.name.toLowerCase() === q);
  const groupOf = (g: RosterGuideOption): Group =>
    day.availability[g.hr_id] ?? "none";

  if (offAsk) {
    return (
      <DarkDialog
        title={tour}
        subtitle={formatLongDate(day.date)}
        onClose={onClose}
      >
        <p data-off-ask className="mt-4 text-[14px]">
          {offAsk.name} is <b className="text-[#fca5a5]">OFF</b> on{" "}
          {shortDate(day.date)}. Assign anyway?
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setOffAsk(null)}
            className={DARK_SECONDARY_BUTTON_CLASS}
          >
            Back
          </button>
          <button
            type="button"
            onClick={() => onPick({ hrId: offAsk.hr_id, name: offAsk.name })}
            className={DARK_ADD_BUTTON_CLASS}
          >
            Assign anyway
          </button>
        </div>
      </DarkDialog>
    );
  }

  return (
    <DarkDialog
      title={tour}
      subtitle={formatLongDate(day.date)}
      onClose={onClose}
    >
      <input
        value={query}
        maxLength={NAME_MAX}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Find or type a name"
        aria-label="Guide name"
        className="mt-3 h-8 w-full rounded-md border border-white/20 bg-white/[.06] px-2 text-sm text-white placeholder:text-white/60 focus:border-white/50 focus:outline-none"
      />
      <div
        data-guide-list
        className="mt-2 max-h-[min(440px,55vh)] overflow-y-auto"
      >
        {GROUPS.map((group) => {
          const people = shown.filter((g) => groupOf(g) === group);
          if (!people.length) return null;
          return (
            <div key={group} className="mt-1.5">
              <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-semibold text-white/75">
                <span
                  aria-hidden
                  className="size-2.5 rounded-[2px] border border-white/25"
                  style={{ backgroundColor: STATUS_BG[group] }}
                />
                {STATUS_LABEL[group]}
              </div>
              {people.map((g) => (
                <button
                  key={g.hr_id}
                  type="button"
                  data-phone-keep
                  data-guide-option={group}
                  onClick={() =>
                    group === "off"
                      ? setOffAsk(g)
                      : onPick({ hrId: g.hr_id, name: g.name })
                  }
                  className={cn(
                    "flex w-full cursor-pointer items-baseline justify-between gap-3 rounded px-2 py-1 text-left text-[13px] hover:bg-white/10",
                    group === "none" && "text-[#a8b4c4]",
                    group === "off" && "text-[#fca5a5]",
                  )}
                >
                  <span>{g.name}</span>
                  {busyOn.has(g.hr_id) ? (
                    <span className="text-[11px] text-white/70">
                      on {busyOn.get(g.hr_id)}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          );
        })}
        {typed && !exact && !taken.names.has(q) ? (
          <button
            type="button"
            data-guide-typed
            onClick={() => onPick({ hrId: null, name: typed })}
            className="mt-1.5 w-full cursor-pointer rounded border border-dashed border-white/25 px-2 py-1.5 text-left text-[13px] hover:bg-white/10"
          >
            Add &ldquo;{typed}&rdquo; as typed
          </button>
        ) : null}
        {!shown.length && !typed ? (
          <p className="px-2 py-2 text-[12.5px] text-white/75">
            Everyone on the guide list is already on this tour.
          </p>
        ) : null}
      </div>
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className={DARK_SECONDARY_BUTTON_CLASS}
        >
          Close
        </button>
      </div>
    </DarkDialog>
  );
}
