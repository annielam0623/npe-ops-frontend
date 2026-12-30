"use client";

import { useCallback, useState } from "react";

import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";

import { ActionLog } from "./action-log";
import { GuideMonthTable } from "./guide-month";
import { GuideRosterTable } from "./guide-roster";
import { GUIDES_LEAVE_MESSAGE } from "./guides-config";
import { GuidesHowToUse } from "./guides-how-to-use";

type Screen = "roster" | "month";
const SCREENS: { key: Screen; label: string }[] = [
  { key: "roster", label: "Guide roster" },
  { key: "month", label: "Monthly availability" },
];

/** 7 Days › Guides（G484，方案 v2；Annie 2026-12-28「导游模块方案同意，4题都按推荐」）。 */
export function GuidesView({
  readOnly,
  onDirtyChange,
  onSaved,
  onUnauthorized,
}: {
  readOnly: boolean;
  /** 有没存的改动：外层切标签时要先问。 */
  onDirtyChange: (dirty: boolean) => void;
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const [screen, setScreen] = useState<Screen>("roster");
  const [dirty, setDirty] = useState(false);
  const [logKey, setLogKey] = useState(0);
  const handleDirty = useCallback(
    (d: boolean) => {
      setDirty(d);
      onDirtyChange(d);
    },
    [onDirtyChange],
  );
  const handleSaved = useCallback(() => {
    setLogKey((k) => k + 1);
    onSaved();
  }, [onSaved]);
  useLeaveGuard(dirty, GUIDES_LEAVE_MESSAGE);

  const shared = {
    readOnly,
    onDirtyChange: handleDirty,
    onSaved: handleSaved,
    onUnauthorized,
  };
  return (
    <div data-guides-view className="flex flex-col gap-2.5">
      <div role="tablist" aria-label="Guides" className="flex gap-4">
        {SCREENS.map((s) => (
          <button
            key={s.key}
            type="button"
            role="tab"
            data-guides-screen={s.key}
            aria-selected={s.key === screen}
            onClick={() => {
              if (s.key === screen) return;
              if (dirty && !window.confirm(GUIDES_LEAVE_MESSAGE)) return;
              handleDirty(false);
              setScreen(s.key);
            }}
            className={cn(
              "cursor-pointer border-b-2 pb-0.5 text-[13.5px] font-semibold",
              s.key === screen
                ? "border-[#fbbf24] text-white"
                : "border-transparent text-[#b8c4d3] hover:text-white",
            )}
          >
            {s.label}
          </button>
        ))}
      </div>
      {screen === "roster" ? (
        <GuideRosterTable {...shared} />
      ) : (
        <GuideMonthTable {...shared} />
      )}
      <ActionLog refreshKey={logKey} />
      <GuidesHowToUse />
    </div>
  );
}
