import { createContext, useContext, useEffect, useState } from "react";

import {
  RED_BOX,
  SEND_ANYWAY_LABEL,
  TABLE as SEND_TABLE,
  TABLE_WRAP as SEND_TABLE_WRAP,
  TD as SEND_TD,
  TH as SEND_TH,
  TR as SEND_TR,
} from "@/components/tickets-send/legacy-ui";
import {
  alreadySentLine,
  noContactLine,
  type NoticeSendResult,
} from "@/lib/dispatch-api";
import { blockedLine } from "@/lib/dispatch-incomplete";
import { sendToday } from "@/lib/other-day";
import { cn } from "@/lib/utils";

import {
  hooverCardNote,
  type AutoGo,
  type AutoLine,
  type AutoNow,
  type CardInput,
} from "./hoover-auto";
import {
  nowMinute,
  peopleCount,
  type CrewKind,
  type CrewPerson,
} from "./hoover-crew";
import { MONO, RP_PAD, TD } from "./legacy-styles";
import type { UnsavedVehicle } from "./unsaved-vehicles";
import { JUMP_LINK } from "./unsaved-vehicles-ui";

/** 司机淡蓝、导游淡紫（Annie 12-29 第 3 题 A；同 Working Record 的两个颜色），客人不变。 */
const ROLE = {
  driver: {
    bg: "bg-[#dbeafe]",
    text: "text-[#1d4ed8]",
    bar: "shadow-[inset_5px_0_0_#1d4ed8]",
  },
  guide: {
    bg: "bg-[#ede9fe]",
    text: "text-[#7c3aed]",
    bar: "shadow-[inset_5px_0_0_#7c3aed]",
  },
} as const;
const TAG =
  "inline-block rounded-[4px] px-1.5 text-[11px] leading-[18px] font-bold whitespace-nowrap";

/** 勾选：没发过的默认勾，发过的勾 Send anyway 才再发（同客人）。 */
export interface CrewPick {
  chosen: (p: CrewPerson) => boolean;
  again: (p: CrewPerson) => boolean;
  setChosen: (list: CrewPerson[], on: boolean) => void;
  setAgain: (list: CrewPerson[], on: boolean) => void;
}

const TONE = {
  blue: "font-bold text-[#1d4ed8]",
  green: "font-bold text-[#15803d]",
  red: "font-bold text-[#b3261e]",
  plain: "text-[#1a1a1a]",
} as const;

/** 现在几点；每半分钟看一次，到点不用刷新页面就换字。 */
export function useAutoNow(): AutoNow {
  const read = () => ({ today: sendToday(), minute: nowMinute() });
  const [now, setNow] = useState(read);
  useEffect(() => {
    const t = setInterval(() => setNow(read()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** 跳到 Assign 的那台车（排车页给）；没给 = 不出链接。 */
export const GoCarContext = createContext<
  ((go: AutoGo, tour: number | null) => void) | null
>(null);

/** 色条正下方那一行（Annie 2027-01-01 看过图）：白底、左边一条团色，几点自动发 / 谁没发 / 去哪里改。 */
export function HooverAutoRow({
  lines,
  tour,
  color,
  pin,
}: {
  lines: AutoLine[];
  tour: number | null;
  /** 团色（左边那一条）。 */
  color: string;
  /** 手机上钉在左边的样式（表格左右滑）。 */
  pin: string;
}) {
  const onGo = useContext(GoCarContext);
  if (!lines.length) return null;
  return (
    <tr data-hoover-auto>
      <td
        colSpan={9}
        style={{ boxShadow: `inset 5px 0 ${color}` }}
        className={cn(
          TD,
          "bg-paper px-3.5 py-[7px] text-[14px] leading-normal",
        )}
      >
        <div className={pin}>
          {lines.map((l) => {
            const go = l.go;
            return (
              <div
                key={l.text}
                data-auto-line={l.tone}
                className={TONE[l.tone]}
              >
                {l.text}
                {go && onGo ? (
                  <>
                    {" "}
                    <button
                      type="button"
                      data-auto-go
                      onClick={() => onGo(go, tour)}
                      className={cn(JUMP_LINK, "text-[14px] font-bold")}
                    >
                      {go.label}
                    </button>
                  </>
                ) : null}
              </div>
            );
          })}
        </div>
      </td>
    </tr>
  );
}

/** 一台 Hoover 车下面、客人上面的司机 / 导游行。 */
export function CrewRows({
  crew,
  carId,
  pick,
  sentMark,
}: {
  crew: CrewPerson[];
  carId: number | null;
  pick: CrewPick;
  sentMark: (p: CrewPerson) => React.ReactNode;
}) {
  return crew.flatMap((p) => {
    const car = p.cars.find((c) => c.id === carId);
    if (!car) return [];
    const role = ROLE[p.kind];
    const sent = !!p.sent_at;
    return [
      <tr
        key={`${p.id}-${carId}`}
        data-crew={p.id}
        className={sent ? "bg-[#fff8e1]" : role.bg}
      >
        <td className={cn(TD, RP_PAD, "w-7 text-center", role.bar)}>
          <input
            type="checkbox"
            aria-label={`Text ${p.name}`}
            checked={pick.chosen(p)}
            disabled={sent || !!p.why}
            onChange={(e) => pick.setChosen([p], e.target.checked)}
          />
        </td>
        <td colSpan={6} className={cn(TD, RP_PAD)}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 max-sm:sticky max-sm:left-9 max-sm:w-[264px]">
            <span className={cn(TAG, "bg-white", role.text)}>{car.role}</span>
            <b className="font-semibold">{p.name}</b>
            <span className={MONO}>{p.phone || "—"}</span>
            {p.why ? (
              <span
                data-crew-why
                className="text-[12px] font-semibold text-[#b3261e]"
              >
                {p.why}
              </span>
            ) : null}
            <span className="sm:hidden">{sentMark(p)}</span>
          </div>
        </td>
        <td className={cn(TD, RP_PAD)}>
          <span className="max-sm:hidden">{sentMark(p)}</span>
        </td>
        <td className={cn(TD, RP_PAD)}>
          {sent && !p.why ? (
            <label className={SEND_ANYWAY_LABEL}>
              <input
                type="checkbox"
                data-crew-again={p.id}
                checked={pick.again(p)}
                onChange={(e) => pick.setAgain([p], e.target.checked)}
              />
              Send anyway
            </label>
          ) : null}
        </td>
      </tr>,
    ];
  });
}

/** 全深色时确认框是深底：共用表格的深色字看不见，这里换成浅色。 */
const CELL = cn(SEND_TD, "night:text-[#e6edf5]");

const vans = (p: CrewPerson) =>
  p.cars
    .map((c) => c.van)
    .filter(Boolean)
    .join(" + ");

/** 确认框里会收到的司机 / 导游一段；没有这种人就不出。 */
export function CrewConfirm({
  kind,
  crew,
  children,
}: {
  kind: CrewKind;
  crew: CrewPerson[];
  children?: React.ReactNode;
}) {
  const list = crew.filter((p) => p.kind === kind);
  if (!list.length) return null;
  const role = ROLE[kind];
  const label = kind === "driver" ? "Driver" : "Guide";
  return (
    <div data-crew-will={kind} className="flex flex-col gap-2">
      <b>
        <span className={cn(TAG, role.bg, role.text)}>{label}s</span> ·{" "}
        {list.length} will be texted the link to their page
      </b>
      <div className={SEND_TABLE_WRAP}>
        <table className={SEND_TABLE}>
          <thead>
            <tr>
              {[label, "Mobile", "Bus"].map((h) => (
                <th key={h} className={SEND_TH}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} className={SEND_TR}>
                <td className={CELL}>
                  {p.name}
                  {p.both ? " (Driver & Guide)" : ""}
                </td>
                <td className={CELL}>{p.phone}</td>
                <td className={CELL}>{vans(p)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {children}
    </div>
  );
}

/** 确认框的红框：这一天还没收到、这次也不会收到的司机 / 导游，写原因。 */
export function CrewWont({ crew }: { crew: CrewPerson[] }) {
  if (!crew.length) return null;
  return (
    <div data-crew-wont className={cn(RED_BOX, "mb-0 max-w-none")}>
      <b className="block">Will NOT be texted · {peopleCount(crew)}</b>
      {crew.map((p) => (
        <div key={p.id}>
          {p.name} ({p.both ? "Driver & Guide" : p.cars[0]?.role}):{" "}
          {(p.why || "not ticked. Not texted yet for this day").replace(
            /\.$/,
            "",
          )}
          .
        </div>
      ))}
    </div>
  );
}

/** 司机、导游各自的发送结果；error = 这一份没发成 / 不知道发没发（整句）。 */
export type CrewResult = Partial<
  Record<CrewKind, { res?: NoticeSendResult; error?: string }>
>;

export function CrewResultView({
  result,
  onClose,
}: {
  result: CrewResult;
  onClose: () => void;
}) {
  const line = (kind: CrewKind) => {
    const r = result[kind];
    if (!r) return null;
    const res = r.res;
    const bad = [
      r.error,
      res?.failed.length
        ? `Not delivered to: ${res.failed.map((f) => `${f.name} (${f.error})`).join(", ")}.`
        : null,
      blockedLine(res?.blocked),
    ].filter(Boolean);
    const info = [
      res ? alreadySentLine(res) : null,
      res?.driver_guide?.length
        ? `Driver & Guide, gets the driver text only: ${res.driver_guide.map((p) => p.name).join(", ")}.`
        : null,
      res ? noContactLine(res) : null,
    ].filter(Boolean);
    return (
      <div key={kind} data-crew-result={kind}>
        {res?.sent.length ? (
          <div className="font-semibold text-[#15803d]">
            ✓ Texted {res.sent.length} {kind}
            {res.sent.length === 1 ? "" : "s"}: {res.sent.join(", ")}.
          </div>
        ) : null}
        {bad.length ? (
          <div role="alert" className="font-semibold text-[#b3261e]">
            {bad.join(" ")}
          </div>
        ) : null}
        {info.length ? (
          <div className="text-[#4b5563]">{info.join(" ")}</div>
        ) : null}
      </div>
    );
  };
  return (
    <div className="border-b-[0.5px] border-black/[.08] px-4 py-2.5 text-[12.5px] leading-relaxed">
      <div className="break-words max-sm:sticky max-sm:left-4 max-sm:w-[290px]">
        {line("driver")}
        {line("guide")}
        <button
          type="button"
          onClick={onClose}
          className="mt-1 text-[12px] underline"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}

/** Assign 上 Hoover 车卡里的一句（Annie 2027-01-01 看过图）；没有要说的 ⇒ 照旧出「没存」那一条。 */
export function HooverCardNote({
  input,
  next,
  onGo,
  children,
}: {
  input: Omit<CardInput, "now">;
  next: UnsavedVehicle | null;
  onGo: (v: UnsavedVehicle) => void;
  /** 平时的说明行（VehicleNote）。 */
  children?: React.ReactNode;
}) {
  const now = useAutoNow();
  const line = hooverCardNote({ ...input, now });
  if (!line) return children;
  return (
    <div
      data-hoover-card={line.tone}
      className={cn(
        "mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-[8px] border px-2.5 py-1.5 text-[12.5px] leading-[1.45] font-bold",
        line.tone === "red"
          ? "border-[#e3a29c] bg-[#fdeceb] text-[#b3261e]"
          : "border-[#bcd0f5] bg-[#f5f8ff] text-[#1d4ed8]",
      )}
    >
      <span className="min-w-0 flex-1">{line.text}</span>
      {input.unsaved && next ? (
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
