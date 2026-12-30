"use client";

import { useEffect, useState } from "react";

import {
  DARK_ADD_BUTTON_CLASS,
  DARK_SECONDARY_BUTTON_CLASS,
} from "@/components/ui/buttons";
import { DarkPanel } from "@/components/ui/dark-page";
import { ErrorBanner } from "@/components/ui/panel";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  failedItem,
  fetchGuideMonth,
  saveGuideAvailability,
} from "@/lib/guide-roster-api";
import { laToday } from "@/lib/la-date";
import { cn } from "@/lib/utils";
import type { GuideMonth, GuideMonthPerson } from "@/types";

import { formatLongDate, formatMetaTime } from "./config";
import {
  GUIDES_LEAVE_MESSAGE,
  monthTitle,
  shiftMonth,
  shortDate,
  STATUS_BG,
  STATUS_LABEL,
  statusLabel,
  weekdayLetter,
} from "./guides-config";
import { DarkDialog, PeriodNav, SaveBar, type SaveState } from "./guides-ui";
import { HEADER_BG, HEADER_TODAY_BG, SUB_ROW_BG, TOTAL_ROW_BG } from "./styles";

const TOTALS = [
  ["available", "Available", "Avail."],
  ["off", "OFF", "OFF"],
  ["not_answered", "Not answered", "No ans."],
  ["assigned", "Assigned", "Assign."],
] as const;
const DAY_TOTALS = [
  ["available", "Available"],
  ["assigned", "Assigned"],
  ["needed", "Needed"],
] as const;

const weekday = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();

/** 月汇总：一行一个导游、一列一天。点格子选 Available / OFF，先放在页面上，按 Save 才存；合计存完重读才变。 */
export function GuideMonthTable({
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
  const [month, setMonth] = useState(() => laToday().slice(0, 7));
  const [data, setData] = useState<GuideMonth | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  /** "hr_id|日期" → 新状态。 */
  const [staged, setStaged] = useState<Record<string, "available" | "off">>({});
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState<{ person: number; day: string } | null>(
    null,
  );
  const count = Object.keys(staged).length;

  useEffect(() => onDirtyChange(count > 0), [count, onDirtyChange]);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    fetchGuideMonth(month, controller.signal).then(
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
  }, [month, reload, onUnauthorized]);

  function moveTo(next: string) {
    if (next === month || save.kind === "saving") return;
    if (count > 0 && !window.confirm(GUIDES_LEAVE_MESSAGE)) return;
    setStaged({});
    setSave({ kind: "idle" });
    setFailed(null);
    setData(null);
    setMonth(next);
  }

  function pick(key: string, status: "available" | "off" | null) {
    setStaged((s) => {
      const next = { ...s };
      if (status === null) delete next[key];
      else next[key] = status;
      return next;
    });
    setSave({ kind: "idle" });
    setFailed(null);
    setOpen(null);
  }

  async function handleSave() {
    const keys = Object.keys(staged);
    setSave({ kind: "saving" });
    setFailed(null);
    try {
      await saveGuideAvailability(
        keys.map((k) => {
          const [hr, day] = k.split("|");
          return { hr_id: Number(hr), day, status: staged[k] };
        }),
      );
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      const f = failedItem(error);
      setFailed(f ? (keys[f.index] ?? null) : null);
      setSave({ kind: "error", message: describeError(error) });
      return;
    }
    // 先重读再撤掉暂存，不闪回旧的。
    onSaved();
    try {
      setData(await fetchGuideMonth(month));
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setLoadError(describeError(error));
    }
    setStaged({});
    setSave({ kind: "saved" });
  }

  const today = data?.today ?? laToday();
  const person = open && data?.guides.find((g) => g.hr_id === open.person);

  return (
    <div data-guide-month className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PeriodNav
          unit="month"
          nowLabel="This month"
          label={monthTitle(`${month}-01`)}
          atNow={month === today.slice(0, 7)}
          onMove={(by) => moveTo(shiftMonth(month, by))}
          onNow={() => moveTo(today.slice(0, 7))}
        />
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-white">
          {(["available", "off", "none"] as const).map((s) => (
            <span key={s} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-3 rounded-sm border border-white/25"
                style={{ backgroundColor: STATUS_BG[s] }}
              />
              {STATUS_LABEL[s]}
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
          Failed to load the month: {loadError}
        </ErrorBanner>
      ) : !data ? (
        <DarkPanel>Loading...</DarkPanel>
      ) : (
        <>
          <MonthGrid
            data={data}
            today={today}
            staged={staged}
            failed={failed}
            onOpen={(p, day) => setOpen({ person: p, day })}
          />
          <MonthNotes data={data} />
        </>
      )}
      {readOnly || !data ? null : (
        <SaveBar count={count} state={save} onSave={() => void handleSave()} />
      )}
      {open && person ? (
        <DayDialog
          person={person}
          day={open.day}
          staged={staged[`${open.person}|${open.day}`]}
          readOnly={readOnly || save.kind === "saving"}
          onPick={(s) => pick(`${open.person}|${open.day}`, s)}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}

function MonthGrid({
  data,
  today,
  staged,
  failed,
  onOpen,
}: {
  data: GuideMonth;
  today: string;
  staged: Record<string, "available" | "off">;
  failed: string | null;
  onOpen: (person: number, day: string) => void;
}) {
  /** 每个周日左边线加粗；今天那列左右蓝线。 */
  const line = (d: string) =>
    cn(
      "border-l",
      d === today
        ? "border-x border-x-sky-400"
        : weekday(d) === 0
          ? "border-l-white/45"
          : "border-l-white/10",
    );
  const head = (d: string) =>
    d === today
      ? HEADER_TODAY_BG
      : weekday(d) === 0 || weekday(d) === 6
        ? "#182a43"
        : HEADER_BG;
  const nameCell =
    "sticky left-0 z-10 w-[150px] max-w-[150px] min-w-[126px] border-r border-r-white/30 px-2 text-left text-[12.5px] max-sm:w-24 max-sm:max-w-24 max-sm:min-w-24 max-sm:px-1.5 max-sm:text-[11.5px]";
  return (
    <div className="overflow-x-auto rounded-[14px] border border-white/10">
      <table className="w-full border-separate border-spacing-0 text-center text-[11px] tabular-nums">
        <thead>
          <tr>
            <th
              className={cn(nameCell, "font-semibold")}
              style={{ backgroundColor: HEADER_BG }}
            >
              Guide
            </th>
            {data.days.map((d) => (
              <th
                key={d}
                className={cn(
                  line(d),
                  "min-w-[28px] py-1 leading-tight max-sm:min-w-[34px]",
                )}
                style={{ backgroundColor: head(d) }}
              >
                <div className="text-[10px] font-normal text-[#cbd5e1]">
                  {weekdayLetter(d)}
                </div>
                <div className="text-[12px] font-semibold">
                  {Number(d.slice(8))}
                </div>
              </th>
            ))}
            {TOTALS.map(([k, full, short], i) => (
              <th
                key={k}
                title={full}
                className={cn(
                  "w-[46px] min-w-10 px-0.5 text-[10px] font-semibold",
                  i === 0 && "border-l-2 border-l-white/45",
                )}
                style={{ backgroundColor: TOTAL_ROW_BG }}
              >
                {short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.guides.map((g) => (
            <tr key={g.hr_id} data-month-guide={g.name}>
              <th
                className={cn(
                  nameCell,
                  "h-[30px] border-t border-t-white/10 leading-tight font-medium",
                )}
                style={{ backgroundColor: HEADER_BG }}
              >
                {g.name}
              </th>
              {data.days.map((d) => {
                const key = `${g.hr_id}|${d}`;
                const cell = g.cells[d];
                const next = staged[key];
                const status = next ?? cell?.status ?? null;
                const tours = cell?.tours ?? [];
                const label = [
                  `${g.name}, ${shortDate(d)}: ${statusLabel(status)}`,
                  next ? "not saved yet" : "",
                  ...tours.map((t) => t.label),
                ]
                  .filter(Boolean)
                  .join(", ");
                return (
                  <td
                    key={d}
                    className={cn(
                      line(d),
                      "h-[30px] border-t border-t-white/15 p-0",
                    )}
                    style={{ backgroundColor: STATUS_BG[status ?? "none"] }}
                  >
                    <button
                      type="button"
                      data-month-cell={key}
                      data-phone-keep
                      data-status={status ?? "none"}
                      aria-label={label}
                      title={label}
                      onClick={() => onOpen(g.hr_id, d)}
                      className={cn(
                        "flex h-full min-h-[29px] w-full cursor-pointer flex-col items-center justify-center text-[10px] leading-[12px] font-bold text-white hover:brightness-125",
                        next &&
                          "outline-2 -outline-offset-2 outline-white outline-dashed",
                        failed === key &&
                          "outline-[3px] -outline-offset-3 !outline-[#ff4d4d] outline-solid",
                      )}
                    >
                      {tours.map((t, i) => (
                        <span key={i}>{t.label}</span>
                      ))}
                    </button>
                  </td>
                );
              })}
              {TOTALS.map(([k], i) => (
                <td
                  key={k}
                  className={cn(
                    "border-t border-t-white/10 text-[12px]",
                    i === 0 && "border-l-2 border-l-white/45",
                  )}
                  style={{ backgroundColor: TOTAL_ROW_BG }}
                >
                  {g.totals[k]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          {DAY_TOTALS.map(([k, label], i) => (
            <tr key={k} data-month-total={k}>
              <th
                className={cn(
                  nameCell,
                  "h-[26px] font-semibold",
                  i === 0 && "border-t-2 border-t-white/45",
                )}
                style={{ backgroundColor: TOTAL_ROW_BG }}
              >
                {label}
              </th>
              {data.days.map((d) => (
                <td
                  key={d}
                  className={cn(
                    line(d),
                    "text-[12px]",
                    i === 0 && "border-t-2 border-t-white/45",
                  )}
                  style={{ backgroundColor: SUB_ROW_BG }}
                >
                  {k !== "available" && data.days_missing.includes(d)
                    ? "—"
                    : (data.day_totals[d]?.[k] ?? 0)}
                </td>
              ))}
              <td
                colSpan={4}
                className={cn(
                  "border-l-2 border-l-white/45",
                  i === 0 && "border-t-2 border-t-white/45",
                )}
                style={{ backgroundColor: TOTAL_ROW_BG }}
              />
            </tr>
          ))}
        </tfoot>
      </table>
    </div>
  );
}

function MonthNotes({ data }: { data: GuideMonth }) {
  const unmatched = Object.entries(data.day_unmatched).filter(
    ([, list]) => list.length,
  );
  if (!unmatched.length && !data.days_missing.length) return null;
  return (
    <div className="flex flex-col gap-1 text-[12.5px] text-white">
      {unmatched.length ? (
        <p data-month-unmatched>
          <b>Not matched to a guide in HR</b> (counted in the Assigned row at
          the bottom, not in any guide&rsquo;s row):{" "}
          {unmatched
            .flatMap(([d, list]) =>
              list.map((u) => `${shortDate(d)} ${u.name} (${u.label})`),
            )
            .join(", ")}
        </p>
      ) : null}
      {data.days_missing.length ? (
        <p data-month-missing>
          <b>No snapshot was saved for:</b>{" "}
          {data.days_missing.map(shortDate).join(", ")}. Tours are not shown on{" "}
          {data.days_missing.length === 1 ? "that day" : "those days"}.
        </p>
      ) : null}
    </div>
  );
}

/** 点一格：看谁改的、哪条线；能改的选 Available / OFF（只放在页面上）。 */
function DayDialog({
  person,
  day,
  staged,
  readOnly,
  onPick,
  onClose,
}: {
  person: GuideMonthPerson;
  day: string;
  staged: "available" | "off" | undefined;
  readOnly: boolean;
  onPick: (status: "available" | "off" | null) => void;
  onClose: () => void;
}) {
  const cell = person.cells[day];
  const saved = cell?.status ?? null;
  return (
    <DarkDialog
      title={person.name}
      subtitle={formatLongDate(day)}
      onClose={onClose}
    >
      <div className="mt-3 space-y-1 text-[13px]">
        <p>
          Saved: <b>{statusLabel(saved)}</b>
          {saved && cell?.updated_by && cell.updated_at
            ? `, ${cell.by_office ? "changed by office: " : ""}${cell.updated_by}, ${formatMetaTime(cell.updated_at)}`
            : ""}
        </p>
        {cell?.tours.length ? (
          <p>
            Assigned:{" "}
            {cell.tours
              .map(
                (t) => `${t.label}${t.source === "ccl" ? " (CCL list)" : ""}`,
              )
              .join(", ")}
          </p>
        ) : null}
        {staged ? (
          <p>
            Not saved yet: <b>{STATUS_LABEL[staged]}</b>
          </p>
        ) : null}
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className={cn(DARK_SECONDARY_BUTTON_CLASS, "mr-auto")}
        >
          Close
        </button>
        {readOnly ? null : (
          <>
            {staged ? (
              <button
                type="button"
                onClick={() => onPick(null)}
                className={DARK_SECONDARY_BUTTON_CLASS}
              >
                Undo
              </button>
            ) : null}
            {(["available", "off"] as const)
              .filter((s) => s !== (staged ?? saved))
              .map((s) => (
                <button
                  key={s}
                  type="button"
                  data-set-status={s}
                  onClick={() => onPick(s === saved ? null : s)}
                  className={cn(DARK_ADD_BUTTON_CLASS)}
                  style={{
                    backgroundColor: STATUS_BG[s],
                    borderColor: STATUS_BG[s],
                  }}
                >
                  {s === "off" ? "Set OFF" : "Set Available"}
                </button>
              ))}
          </>
        )}
      </div>
    </DarkDialog>
  );
}
