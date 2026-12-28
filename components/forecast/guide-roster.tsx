"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { DarkPanel } from "@/components/ui/dark-page";
import { ErrorBanner } from "@/components/ui/panel";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  failedItem,
  fetchGuideRoster,
  saveGuideRoster,
} from "@/lib/guide-roster-api";
import { laToday, shiftYmd, weekStartYmd } from "@/lib/la-date";
import { useIsPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import type { GuideRoster, RosterDay, RosterGuide, RosterRow } from "@/types";

import { describeMeta } from "./config";
import { GuidePicker } from "./guide-picker";
import {
  GUIDES_LEAVE_MESSAGE,
  plural,
  ROW_COLOR,
  shortDate,
  weekdayShort,
} from "./guides-config";
import { PeriodNav, SaveBar, type SaveState } from "./guides-ui";
import { HEADER_BG, HEADER_TODAY_BG, SUB_ROW_BG } from "./styles";

const NOTE_MAX = 500;
const ROW_LEGEND = [
  ["short", "Not enough guides"],
  ["multi_bus", "2 or more buses"],
  ["ok", "All other tours"],
  ["no_guests", "No guests or closed"],
] as const;

interface StagedAdd {
  key: string;
  date: string;
  row: string;
  hrId: number | null;
  name: string;
}
interface Staged {
  adds: StagedAdd[];
  removes: number[];
  /** 日期|行 → 新的 Notes。 */
  notes: Record<string, string>;
}
const EMPTY: Staged = { adds: [], removes: [], notes: {} };

const rowKey = (r: Pick<RosterRow, "manifest_id" | "section">) =>
  `${r.manifest_id}:${r.section}`;
const cellKey = (date: string, row: string) => `${date}|${row}`;
/** cellKey / 行 key 拆回接口要的字段。 */
function splitKey(key: string) {
  const [date, row] = key.split("|");
  const at = row.indexOf(":");
  return {
    date,
    manifest_id: Number(row.slice(0, at)),
    section: row.slice(at + 1),
  };
}

/** 排导游表：按周，每天一段，每条线一行。改动先放在页面上，按 Save 一次存完（全成或全不成）。 */
export function GuideRosterTable({
  readOnly,
  onDirtyChange,
  onSaved,
  onUnauthorized,
}: {
  readOnly: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const phone = useIsPhone();
  const [from, setFrom] = useState(() => weekStartYmd(laToday()));
  const [data, setData] = useState<GuideRoster | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [staged, setStaged] = useState<Staged>(EMPTY);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  /** 存不了的那一格（后端 failed）。 */
  const [failed, setFailed] = useState<string | null>(null);
  const [picking, setPicking] = useState<{ date: string; row: string } | null>(
    null,
  );
  const count =
    staged.adds.length +
    staged.removes.length +
    Object.keys(staged.notes).length;
  const saving = save.kind === "saving";

  useEffect(() => onDirtyChange(count > 0), [count, onDirtyChange]);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    fetchGuideRoster(from, shiftYmd(from, 6), controller.signal).then(
      (r) => {
        if (!controller.signal.aborted) setData(r);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else setLoadError(describeError(error));
      },
    );
    return () => controller.abort();
  }, [from, reload, onUnauthorized]);

  function moveTo(next: string) {
    if (next === from || saving) return;
    if (count > 0 && !window.confirm(GUIDES_LEAVE_MESSAGE)) return;
    setStaged(EMPTY);
    setSave({ kind: "idle" });
    setFailed(null);
    setData(null);
    setFrom(next);
  }

  const change = useCallback((next: (s: Staged) => Staged) => {
    setStaged(next);
    setSave({ kind: "idle" });
    setFailed(null);
  }, []);

  async function handleSave() {
    const noteKeys = Object.keys(staged.notes);
    setSave({ kind: "saving" });
    setFailed(null);
    try {
      await saveGuideRoster({
        add: staged.adds.map((a) => {
          const { date, manifest_id, section } = splitKey(
            cellKey(a.date, a.row),
          );
          return {
            run_date: date,
            manifest_id,
            section,
            ...(a.hrId !== null
              ? { guide_hr_id: a.hrId }
              : { guide_name: a.name }),
          };
        }),
        remove: staged.removes,
        notes: noteKeys.map((k) => ({
          ...splitKey(k),
          value: staged.notes[k].trim(),
        })),
      });
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      const f = failedItem(error);
      setFailed(
        !f
          ? null
          : f.list === "add"
            ? (staged.adds[f.index]?.key ?? null)
            : f.list === "remove"
              ? `plan:${staged.removes[f.index]}`
              : (noteKeys[f.index] ?? null),
      );
      setSave({ kind: "error", message: describeError(error) });
      return;
    }
    // 存成了：先重读这一周再撤掉暂存，不闪回旧的（行颜色、Available 那行都按后端新算的）。
    onSaved();
    try {
      setData(await fetchGuideRoster(from, shiftYmd(from, 6)));
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setLoadError(describeError(error));
    }
    setStaged(EMPTY);
    setSave({ kind: "saved" });
  }

  const pickDay = picking && data?.days.find((d) => d.date === picking.date);
  const pickRow =
    picking && pickDay
      ? pickDay.rows.find((r) => rowKey(r) === picking.row)
      : null;
  const pickInfo = useMemo(() => {
    const ids = new Set<number>();
    const names = new Set<string>();
    const busyOn = new Map<number, string>();
    if (!picking || !pickDay) return { taken: { ids, names }, busyOn };
    const removed = new Set(staged.removes);
    for (const r of pickDay.rows) {
      const here = rowKey(r) === picking.row;
      const people = [
        ...r.guides
          .filter((g) => g.plan_id === null || !removed.has(g.plan_id))
          .map((g) => ({ id: g.hr_id, name: g.name })),
        ...staged.adds
          .filter((a) => a.date === picking.date && a.row === rowKey(r))
          .map((a) => ({ id: a.hrId, name: a.name })),
      ];
      for (const p of people) {
        if (here) {
          names.add(p.name.toLowerCase());
          if (p.id !== null) ids.add(p.id);
        } else if (p.id !== null) busyOn.set(p.id, r.tour);
      }
    }
    return { taken: { ids, names }, busyOn };
  }, [picking, pickDay, staged]);

  const today = data?.today ?? laToday();
  const thisWeek = weekStartYmd(today);
  const rowProps = (day: RosterDay, row: RosterRow): RowProps => {
    const key = rowKey(row);
    const noteKey = cellKey(day.date, key);
    return {
      day,
      row,
      adds: staged.adds.filter((a) => a.date === day.date && a.row === key),
      removes: staged.removes,
      note: staged.notes[noteKey],
      failed,
      noteFailed: failed === noteKey,
      canGuides: !readOnly && day.guides_editable && !saving,
      canNotes: !readOnly && day.notes_editable && !saving,
      onAdd: () => setPicking({ date: day.date, row: key }),
      onUndoAdd: (k) =>
        change((s) => ({ ...s, adds: s.adds.filter((a) => a.key !== k) })),
      onRemove: (id) => change((s) => ({ ...s, removes: [...s.removes, id] })),
      onUndoRemove: (id) =>
        change((s) => ({ ...s, removes: s.removes.filter((x) => x !== id) })),
      onNote: (value) =>
        change((s) => {
          const notes = { ...s.notes };
          if (value === row.notes) delete notes[noteKey];
          else notes[noteKey] = value;
          return { ...s, notes };
        }),
    };
  };

  return (
    <div data-guide-roster className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PeriodNav
          unit="week"
          nowLabel="This week"
          label={`${shortDate(from)} – ${shortDate(shiftYmd(from, 6))}, ${shiftYmd(from, 6).slice(0, 4)}`}
          atNow={from === thisWeek}
          onMove={(by) => moveTo(shiftYmd(from, by * 7))}
          onNow={() => moveTo(thisWeek)}
        />
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-white">
          {ROW_LEGEND.map(([state, label]) => (
            <span key={state} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-3 rounded-sm border border-white/25"
                style={{ backgroundColor: ROW_COLOR[state].bg }}
              />
              {label}
            </span>
          ))}
        </div>
      </div>
      {loadError ? (
        <ErrorBanner
          dark
          actionLabel="Retry"
          onAction={() => setReload((n) => n + 1)}
        >
          {save.kind === "saved" ? "Your changes were saved. " : ""}
          Failed to load the guide roster: {loadError}
        </ErrorBanner>
      ) : !data ? (
        <DarkPanel>Loading...</DarkPanel>
      ) : phone ? (
        data.days.map((day) => (
          <section
            key={day.date}
            data-roster-day={day.date}
            className="overflow-hidden rounded-[10px] border border-white/10"
          >
            <div
              className="px-2.5 py-2"
              style={{
                backgroundColor:
                  day.date === today ? HEADER_TODAY_BG : HEADER_BG,
              }}
            >
              <DayTitle day={day} today={today} inline />
              <DayInfo day={day} data={data} today={today} />
            </div>
            {day.rows.map((row) => (
              <PhoneRow key={rowKey(row)} {...rowProps(day, row)} />
            ))}
          </section>
        ))
      ) : (
        <div className="overflow-x-auto rounded-[14px] border border-white/10">
          <table className="w-full min-w-[1060px] table-fixed border-collapse text-[12.5px]">
            <colgroup>
              <col style={{ width: 104 }} />
              <col style={{ width: 160 }} />
              <col style={{ width: 62 }} />
              <col style={{ width: 62 }} />
              <col style={{ width: 158 }} />
              <col style={{ width: 158 }} />
              <col style={{ width: 158 }} />
              <col />
            </colgroup>
            <thead>
              <tr style={{ backgroundColor: HEADER_BG }}>
                {[
                  "Date",
                  "Route",
                  "Guests",
                  "Buses",
                  "Guide 1",
                  "Guide 2",
                  "Guide 3",
                  "Notes",
                ].map((h) => (
                  <th
                    key={h}
                    className={cn(
                      "px-2 py-2 font-semibold",
                      h === "Guests" || h === "Buses"
                        ? "text-center"
                        : "text-left",
                    )}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            {data.days.map((day) => (
              <tbody
                key={day.date}
                data-roster-day={day.date}
                className="border-t-[3px] border-t-[#06101c]"
              >
                <tr style={{ backgroundColor: SUB_ROW_BG }}>
                  <th
                    rowSpan={day.rows.length + 1}
                    className="px-2 py-2 text-left align-top font-normal"
                    style={{
                      backgroundColor:
                        day.date === today ? HEADER_TODAY_BG : HEADER_BG,
                    }}
                  >
                    <DayTitle day={day} today={today} />
                  </th>
                  <td colSpan={7} className="px-2 py-1.5">
                    <DayInfo day={day} data={data} today={today} />
                  </td>
                </tr>
                {day.rows.map((row) => (
                  <DeskRow key={rowKey(row)} {...rowProps(day, row)} />
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}

      {readOnly || !data ? null : (
        <SaveBar
          count={count}
          state={save}
          colorsNote
          onSave={() => void handleSave()}
        />
      )}

      {picking && pickDay && pickRow && data ? (
        <GuidePicker
          day={pickDay}
          tour={pickRow.tour}
          guides={data.guides}
          taken={pickInfo.taken}
          busyOn={pickInfo.busyOn}
          onClose={() => setPicking(null)}
          onPick={({ hrId, name }) => {
            // 刚划掉的人又选回来 = 撤销划掉，不当成一撤一加。
            const back = pickRow.guides.find(
              (g) =>
                g.plan_id !== null &&
                staged.removes.includes(g.plan_id) &&
                (hrId !== null
                  ? g.hr_id === hrId
                  : g.name.toLowerCase() === name.toLowerCase()),
            );
            change((s) =>
              back
                ? { ...s, removes: s.removes.filter((x) => x !== back.plan_id) }
                : {
                    ...s,
                    adds: [
                      ...s.adds,
                      {
                        key: `${picking.date}|${picking.row}|${hrId ?? name}`,
                        date: picking.date,
                        row: picking.row,
                        hrId,
                        name,
                      },
                    ],
                  },
            );
            setPicking(null);
          }}
        />
      ) : null}
    </div>
  );
}

function DayTitle({
  day,
  today,
  inline,
}: {
  day: RosterDay;
  today: string;
  inline?: boolean;
}) {
  const past = day.date < today;
  return (
    <div
      className={cn(
        inline && "flex flex-wrap items-baseline gap-x-2 gap-y-0.5",
      )}
    >
      <div className="text-[13.5px] font-bold whitespace-nowrap text-white">
        {weekdayShort(day.date)} {shortDate(day.date)}
      </div>
      {day.date === today ? (
        <div className="text-[11px] text-sky-300">Today</div>
      ) : null}
      {past && day.basis === "snapshot" ? (
        <div className="text-[11px] leading-snug text-[#b8c4d3]">
          As saved at 11:55 PM that night. Read only.
        </div>
      ) : null}
      {!past && day.source === "ccl" ? (
        <div className="text-[11px] leading-snug text-[#b8c4d3]">
          CCL list posted. Guides are read only.
        </div>
      ) : null}
    </div>
  );
}

function DayInfo({
  day,
  data,
  today,
}: {
  day: RosterDay;
  data: GuideRoster;
  today: string;
}) {
  if (day.basis === "missing")
    return (
      <p data-no-snapshot className="text-[12.5px] text-[#cbd5e1]">
        No snapshot was saved for this day.
      </p>
    );
  const names = day.available_unassigned
    .map((id) => data.guides.find((g) => g.hr_id === id)?.name)
    .filter(Boolean);
  const unmatched = day.rows.some((r) => r.guides.some((g) => !g.matched));
  return (
    <div className="text-[12px] leading-snug text-white">
      <span className="text-[#b8c4d3]">Available, not assigned: </span>
      <span data-available-unassigned>
        {names.length ? names.join(", ") : "nobody"}
      </span>
      {day.date < today ? (
        <span className="text-[#b8c4d3]"> (calendar as it is now)</span>
      ) : null}
      {unmatched ? (
        <div className="mt-0.5 text-[#fcd34d]">
          A name on this day is not matched to one HR record, so this list may
          include someone who is already working.
        </div>
      ) : null}
      {day.ccl_unread > 0 ? (
        <div data-ccl-unread className="mt-0.5 text-[#fcd34d]">
          {day.ccl_unread === 1
            ? "1 line in CCL's list could not be read"
            : `${day.ccl_unread} lines in CCL's list could not be read`}
          , so the bus counts may be low.
        </div>
      ) : null}
    </div>
  );
}

interface RowProps {
  day: RosterDay;
  row: RosterRow;
  adds: StagedAdd[];
  removes: number[];
  /** 没存的 Notes；undefined = 没改。 */
  note: string | undefined;
  failed: string | null;
  noteFailed: boolean;
  canGuides: boolean;
  canNotes: boolean;
  onAdd: () => void;
  onUndoAdd: (key: string) => void;
  onRemove: (planId: number) => void;
  onUndoRemove: (planId: number) => void;
  onNote: (value: string) => void;
}

/** 改过没存 = 深色虚线框；存不了的那一格 = 红框。 */
const CHANGED = "outline-2 -outline-offset-2 outline-dashed";
const FAILED =
  "outline-[3px] -outline-offset-3 outline-solid !outline-[#dc2626]";

/** 0 人才用文字代替数字；停开却还有客人的照样写人数（同 Bus Tour 的 cellValue，不藏人数）。 */
function emptyText(row: RosterRow): string | null {
  if (row.guests > 0) return null;
  return row.state === "closed" ? "Closed" : "No tour / no guests";
}

/** 停开却还有客人：线名下面写 Closed + 原因。 */
function ClosedNote({ row }: { row: RosterRow }) {
  if (row.state !== "closed" || row.guests === 0) return null;
  return (
    <div data-closed-note className="text-[11px] font-normal opacity-90">
      {["Closed", row.closed_reason].filter(Boolean).join(": ")}
    </div>
  );
}

type Entry =
  | { kind: "guide"; guide: RosterGuide; removed: boolean }
  | { kind: "add"; add: StagedAdd };

function entriesOf({ row, adds, removes }: RowProps): Entry[] {
  return [
    ...row.guides.map((guide) => ({
      kind: "guide" as const,
      guide,
      removed: guide.plan_id !== null && removes.includes(guide.plan_id),
    })),
    ...adds.map((add) => ({ kind: "add" as const, add })),
  ];
}

function GuideEntry({ entry, p }: { entry: Entry; p: RowProps }) {
  const color = ROW_COLOR[p.row.state];
  const btn =
    "shrink-0 cursor-pointer rounded px-1 text-[12px] leading-[18px] underline-offset-2 hover:underline max-sm:min-h-7 max-sm:px-2";
  if (entry.kind === "add") {
    const { add } = entry;
    const off = add.hrId !== null && p.day.availability[add.hrId] === "off";
    return (
      <div
        data-staged-add
        className={cn(
          "flex items-center justify-between gap-1 rounded-[3px] px-1.5 py-0.5",
          CHANGED,
          p.failed === add.key && FAILED,
        )}
        style={{ outlineColor: color.text }}
      >
        <span className="min-w-0 break-words">
          <span
            className={cn(off && "font-bold")}
            style={off ? { color: color.off } : undefined}
          >
            {add.name}
          </span>
          {off ? <OffMark color={color.off} /> : null}
        </span>
        {p.canGuides ? (
          <button
            type="button"
            data-phone-keep
            className={btn}
            onClick={() => p.onUndoAdd(add.key)}
          >
            Undo
          </button>
        ) : null}
      </div>
    );
  }
  const { guide: g, removed } = entry;
  return (
    <div
      data-guide={g.name}
      className={cn(
        "flex items-center justify-between gap-1 rounded-[3px] px-1.5 py-0.5",
        removed && CHANGED,
        p.failed === `plan:${g.plan_id}` && FAILED,
      )}
      style={{ outlineColor: color.text }}
    >
      <span className="min-w-0 break-words">
        <span
          className={cn(
            removed && "line-through opacity-75",
            g.status === "off" && "font-bold",
          )}
          style={g.status === "off" ? { color: color.off } : undefined}
        >
          {g.name}
        </span>
        {g.status === "off" ? <OffMark color={color.off} /> : null}
        {g.driver_guide ? (
          <span className="block text-[11px] opacity-85">Driver + Guide</span>
        ) : null}
        {!g.matched ? (
          <span data-not-matched className="block text-[11px] italic">
            Not matched
          </span>
        ) : null}
      </span>
      {p.canGuides && g.plan_id !== null ? (
        <button
          type="button"
          data-phone-keep
          aria-label={removed ? `Keep ${g.name}` : `Remove ${g.name}`}
          className={btn}
          onClick={() =>
            removed ? p.onUndoRemove(g.plan_id!) : p.onRemove(g.plan_id!)
          }
        >
          {removed ? "Undo" : "✕"}
        </button>
      ) : null}
    </div>
  );
}

function OffMark({ color }: { color: string }) {
  return (
    <b data-off className="ml-1.5 text-[11px]" style={{ color }}>
      OFF
    </b>
  );
}

function AddGuide({ p }: { p: RowProps }) {
  return (
    <button
      type="button"
      data-add-guide
      data-phone-keep
      onClick={p.onAdd}
      aria-label={`Add a guide to ${p.row.tour}`}
      className="cursor-pointer rounded-[3px] px-1.5 py-0.5 text-left text-[12px] font-semibold hover:bg-black/10 max-sm:min-h-8"
      style={{ color: ROW_COLOR[p.row.state].add }}
    >
      + guide
    </button>
  );
}

function NoteCell({ p }: { p: RowProps }) {
  const [editing, setEditing] = useState(false);
  const value = p.note ?? p.row.notes;
  const color = ROW_COLOR[p.row.state];
  const changed = p.note !== undefined;
  if (editing && p.canNotes)
    return (
      <textarea
        autoFocus
        rows={2}
        value={value}
        maxLength={NOTE_MAX}
        aria-label={`Notes for ${p.row.tour}`}
        onChange={(e) => p.onNote(e.target.value)}
        onBlur={() => {
          // 只差头尾空格不算改过（打字中途不能拦，不然空格打不进去）。
          if (changed && value.trim() === p.row.notes.trim())
            p.onNote(p.row.notes);
          setEditing(false);
        }}
        className="block w-full rounded-[3px] border border-black/40 bg-white px-1.5 py-1 text-[12.5px] text-black max-sm:text-[16px]"
      />
    );
  const frame = cn(
    "block min-h-6 w-full rounded-[3px] px-1.5 py-0.5 text-left break-words whitespace-pre-wrap",
    changed && CHANGED,
    p.noteFailed && FAILED,
  );
  const meta = describeMeta(p.row.notes_meta);
  if (!p.canNotes)
    return (
      <div className={frame} title={meta} style={{ outlineColor: color.text }}>
        {value}
      </div>
    );
  return (
    <button
      type="button"
      data-note
      data-phone-keep
      onClick={() => setEditing(true)}
      title={meta}
      aria-label={`Edit notes for ${p.row.tour}`}
      className={cn(frame, "cursor-pointer hover:bg-black/10")}
      style={{ outlineColor: color.text }}
    >
      {value || (
        <span
          className="text-[12px] font-semibold"
          style={{ color: color.add }}
        >
          {changed ? "(cleared)" : "+ note"}
        </span>
      )}
    </button>
  );
}

function DeskRow(p: RowProps) {
  const { row } = p;
  const color = ROW_COLOR[row.state];
  const entries = entriesOf(p);
  const empty = emptyText(row);
  const td = "border-t border-l px-2 py-1 align-middle";
  const line = { borderColor: color.line };
  return (
    <tr
      data-roster-row={row.tour}
      data-state={row.state}
      style={{ backgroundColor: color.bg, color: color.text }}
    >
      <td className={cn(td, "font-semibold")} style={line}>
        {row.tour}
        <ClosedNote row={row} />
      </td>
      {empty ? (
        <td
          colSpan={2}
          className={cn(td, "text-center leading-tight")}
          style={line}
        >
          {empty}
          {row.state === "closed" && row.closed_reason ? (
            <div className="text-[11px] opacity-90">{row.closed_reason}</div>
          ) : null}
        </td>
      ) : (
        <>
          <td
            className={cn(td, "text-center font-semibold tabular-nums")}
            style={line}
          >
            {row.guests}
          </td>
          <td className={cn(td, "text-center tabular-nums")} style={line}>
            {row.buses ?? "—"}
          </td>
        </>
      )}
      {[0, 1, 2].map((slot) => {
        const here =
          slot < 2 ? entries.slice(slot, slot + 1) : entries.slice(2);
        const addHere = p.canGuides && Math.min(entries.length, 2) === slot;
        return (
          <td key={slot} className={cn(td, "!px-1")} style={line}>
            <div className="flex flex-col gap-0.5">
              {here.map((e) => (
                <GuideEntry
                  key={
                    e.kind === "add"
                      ? e.add.key
                      : (e.guide.plan_id ?? e.guide.name)
                  }
                  entry={e}
                  p={p}
                />
              ))}
              {addHere ? <AddGuide p={p} /> : null}
            </div>
          </td>
        );
      })}
      <td className={cn(td, "!px-1")} style={line}>
        <NoteCell p={p} />
      </td>
    </tr>
  );
}

/** 手机：每条线一小块，线名 + 人数 / 车数一行，下面是导游、Notes。 */
function PhoneRow(p: RowProps) {
  const { row } = p;
  const color = ROW_COLOR[row.state];
  const empty = emptyText(row);
  return (
    <div
      data-roster-row={row.tour}
      data-state={row.state}
      className="border-t px-2 py-1.5 text-[13px]"
      style={{
        backgroundColor: color.bg,
        color: color.text,
        borderColor: color.line,
      }}
    >
      <div className="flex items-baseline justify-between gap-2 px-1.5">
        <div className="min-w-0">
          <b>{row.tour}</b>
          <ClosedNote row={row} />
        </div>
        <span className="text-right text-[12px]">
          {empty
            ? [empty, row.state === "closed" ? row.closed_reason : ""]
                .filter(Boolean)
                .join(": ")
            : `${row.guests} guests · ${row.buses === null ? "buses —" : plural(row.buses, "bus", "es")}`}
        </span>
      </div>
      {entriesOf(p).map((e) => (
        <GuideEntry
          key={e.kind === "add" ? e.add.key : (e.guide.plan_id ?? e.guide.name)}
          entry={e}
          p={p}
        />
      ))}
      <div className="flex items-baseline gap-1">
        {p.canGuides ? <AddGuide p={p} /> : null}
        {p.canNotes || row.notes ? (
          <div className="min-w-0 flex-1">
            <NoteCell p={p} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
