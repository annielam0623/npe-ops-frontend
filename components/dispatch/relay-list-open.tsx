"use client";

import { useState } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";

import {
  notSavedNames,
  vehicleCount,
  type UnsavedVehicle,
} from "./unsaved-vehicles";

/** Relay list 的地址（Annie：「排完relay并保存了以后，应该加一个按键显示这些relay的list」）；car = 只看这一台（车头 Print）。 */
export function relayListUrl(date: string, car: number | null): string {
  return `/dispatch/relay-list?date=${date}${car ? `&car=${car}` : ""}`;
}

/** Relay preview 的地址（Annie 2026-12-04「动手」）：每轮按酒店排的客人，不写司机 / 车号。 */
export function relayPreviewUrl(date: string): string {
  return `/dispatch/relay-preview?date=${date}`;
}

/**
 * 打开 Relay list / Relay preview（新标签）：有没存的改动先问要不要存（两页显示的都是已保存的排车）。
 * Assign 顶上统计条旁的 Relay preview、Relay List 键（置顶 70，Annie 2026-11-03「动手」）和 Send 页车头的 Print 共用。
 * 返回 open(car)、openPreview() 和要放进页面的确认框（没开时是 null）。
 */
export function useRelayListOpener({
  date,
  dirty,
  cars,
  onSave,
}: {
  date: string;
  dirty: boolean;
  /** 没存的车（确认框里写是哪几台）。 */
  cars: UnsavedVehicle[];
  /** 存这一天；存好返回 true。没有 = 只读，不问、直接打开已保存的。 */
  onSave?: () => Promise<boolean>;
}) {
  /** null = 没开；url = 存好后打开哪一页，what = 确认框里写的页名。 */
  const [ask, setAsk] = useState<{ url: string; what: string } | null>(null);

  function go(url: string, what: string) {
    if (dirty && onSave) {
      setAsk({ url, what });
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  const open = (car: number | null) =>
    go(relayListUrl(date, car), "Relay list");
  const openPreview = () => go(relayPreviewUrl(date), "Relay preview");

  const dialog =
    ask && onSave ? (
      <ConfirmDialog
        title={`Save before opening the ${ask.what}?`}
        confirmLabel="Save and open"
        submit
        busyLabel="Saving…"
        onClose={() => setAsk(null)}
        onConfirm={async () => {
          // 先在点击里开好新标签（存完再开会被浏览器当成弹窗拦掉），存好了再把地址填进去。
          const tab = window.open("about:blank", "_blank");
          const ok = await onSave();
          if (!ok) {
            tab?.close();
            return {
              status: "error",
              message:
                "Could not save. Fix the problems shown on Assign, then try again.",
            };
          }
          if (tab) {
            tab.opener = null;
            tab.location.href = ask.url;
          } else window.open(ask.url, "_blank", "noopener,noreferrer");
          setAsk(null);
          return { status: "ok" };
        }}
      >
        <p>
          {notSavedNames(cars)}. Save to show{" "}
          {vehicleCount(cars) === 1 ? "it" : "them"} on the {ask.what}.
        </p>
      </ConfirmDialog>
    ) : null;

  return { open, openPreview, dialog };
}
