"use client";

import { useState } from "react";

import {
  type Boarding,
  fieldError,
  type FieldGuest,
  type FieldRun,
  GUIDE_API,
  saveAllBoarded,
  saveBoarding,
} from "@/lib/field-api";
import { cn } from "@/lib/utils";

import { CommissionKeys } from "./commission-keys";
import {
  BlockHead,
  CardBig,
  GuestLine1,
  GuestPhoneKeys,
  LunchBar,
} from "./guest-list";
import { LunchEditor } from "./lunch-editor";
import { hasLunchRow, LunchRow } from "./lunch-row";

const SAVE_FAILED = "Could not save. Try again.";

/** 这位客人的餐算不算 No show（同后端 tour_manifest.is_no_show）：车上标了，或 relay 标了而车上还没标上车。 */
function isNoShow(guest: FieldGuest, boarding: Boarding): boolean {
  return (
    boarding === "no_show" ||
    (guest.relay_status === "no_show" && boarding !== "boarded")
  );
}

/** 一台车（旧 guide_home.html 的 section.run）。 */
export function GuideRun({
  run,
  showTitle,
  isToday,
  preview,
  opensNote,
  readAt,
  onChanged,
}: {
  run: FieldRun;
  showTitle: boolean;
  isToday: boolean;
  /** 办公室看的只读预览：键照画、全灰，哪天都一样。 */
  preview: boolean;
  /** 明天的链接才有：当天的按钮照画、灰掉。 */
  opensNote: string | null;
  /** 这份名单是什么时候开始读的（performance.now）：之后才标的，不能被它盖掉。 */
  readAt: number;
  /** 存好了、合计要跟着变 ⇒ 重读名单。 */
  onChanged: () => void;
}) {
  const vehicle = [run.bus_label ? `Bus ${run.bus_label}` : "", run.van]
    .filter(Boolean)
    .join(" · ");
  const m = run.manifest;
  return (
    <section className="run" data-run={run.id}>
      {showTitle || !m ? (
        <div className="run-h">
          <span className="run-name">{run.tour}</span>
          <span className="run-meta">{vehicle}</span>
        </div>
      ) : null}
      {m ? (
        <RunBody
          run={{ ...run, manifest: m }}
          source={run}
          vehicle={vehicle}
          isToday={isToday}
          preview={preview}
          opensNote={opensNote}
          readAt={readAt}
          onChanged={onChanged}
        />
      ) : (
        <p className="empty-l">
          Guest list not uploaded yet. It will appear here once dispatch uploads
          it.
        </p>
      )}
    </section>
  );
}

function RunBody({
  run,
  source,
  vehicle,
  isToday,
  preview,
  opensNote,
  readAt,
  onChanged,
}: {
  run: FieldRun & { manifest: NonNullable<FieldRun["manifest"]> };
  source: FieldRun;
  vehicle: string;
  isToday: boolean;
  /** 办公室看的只读预览：键照画、全灰，哪天都一样。 */
  preview: boolean;
  opensNote: string | null;
  readAt: number;
  onChanged: () => void;
}) {
  const m = run.manifest;
  const ahead = !!opensNote && !preview;
  const locked = ahead || preview;
  const canMark = isToday || locked;
  const blocks = m.guide_blocks?.length ? m.guide_blocks : (m.blocks ?? []);
  const guests = blocks.flatMap((b) => b.guests);
  const hidden = run.dg_hidden ?? [];

  /** 刚标的和存好的时刻；比这时刻晚开始读的名单以后端为准。 */
  const [marks, setMarks] = useState<
    Record<number, { state: Boarding; at: number }>
  >({});
  const [saving, setSaving] = useState<ReadonlySet<number>>(new Set());
  const [allBusy, setAllBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ReadonlySet<number>>(new Set());

  const boardingOf = (g: FieldGuest): Boarding =>
    marks[g.id]?.at > readAt ? marks[g.id].state : g.boarding;
  const seats = (list: FieldGuest[]) =>
    list.reduce((sum, g) => sum + (g.seat_pax || 0), 0);
  const live = canMark && !preview;
  const onBoard = live
    ? seats(guests.filter((g) => boardingOf(g) === "boarded"))
    : m.summary.picked_up;
  const noShow = live
    ? seats(guests.filter((g) => boardingOf(g) === "no_show"))
    : m.summary.no_show;

  // 一键 Boarded：还没标、也不算 No show 的客人。
  const unmarked = guests.filter(
    (g) => boardingOf(g) !== "boarded" && !isNoShow(g, boardingOf(g)),
  );
  const noShowSeats = seats(guests.filter((g) => isNoShow(g, boardingOf(g))));

  function toggleEditor(id: number, open: boolean) {
    setEditing((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function mark(g: FieldGuest, state: "boarded" | "no_show") {
    const want = boardingOf(g) === state ? null : state;
    setSaving((prev) => new Set(prev).add(g.id));
    try {
      await saveBoarding(GUIDE_API, g.id, want);
    } catch (e) {
      setError(fieldError(e, SAVE_FAILED));
      return;
    } finally {
      setSaving((prev) => {
        const next = new Set(prev);
        next.delete(g.id);
        return next;
      });
    }
    setMarks((prev) => ({
      ...prev,
      [g.id]: { state: want, at: performance.now() },
    }));
    setError(null);
    // 带餐客人的 No show 变了 ⇒ 午餐合计和 Confirm lunch 的提示要跟着变。
    if (g.lunch.has_lunch && isNoShow(g, want) !== !!g.lunch_no_show) {
      onChanged();
    }
  }

  async function markAll() {
    if (!unmarked.length) return;
    const n = seats(unmarked);
    const question = noShowSeats
      ? `Mark the other ${n} guests as Boarded? ${noShowSeats} No show stay as they are.`
      : `No one is marked No show. Mark all ${n} guests as Boarded?`;
    if (!window.confirm(question)) return;
    setAllBusy(true);
    try {
      const r = await saveAllBoarded(
        GUIDE_API,
        unmarked.map((g) => g.id),
      );
      const done = new Set(r.marked ?? []);
      const marked = unmarked.filter((g) => done.has(g.id));
      const at = performance.now();
      setMarks((prev) => ({
        ...prev,
        ...Object.fromEntries(
          marked.map((g) => [g.id, { state: "boarded" as const, at }]),
        ),
      }));
      setError(null);
      if (
        r.skipped?.length ||
        marked.some((g) => g.lunch.has_lunch && g.lunch_no_show)
      ) {
        onChanged();
      }
    } catch (e) {
      setError(fieldError(e, SAVE_FAILED));
    } finally {
      setAllBusy(false);
    }
  }

  const r = run.restaurant;
  const lunchRow = hasLunchRow(run, canMark);

  return (
    <>
      <div className="tcard">
        <CardBig manifest={m} />
        <div className="tc-veh">
          {vehicle ? <span className="van">{vehicle}</span> : null}
          <span>{run.tour}</span>
        </div>
        <div className="big-on">
          <b>
            On board <span data-on>{onBoard}</span> / {m.summary.pax}
          </b>
          <span>
            · <span data-ns>{noShow}</span> no show
          </span>
        </div>
        <LunchBar manifest={m} />
        {m.guide_mismatch ? (
          <div className="mm">
            Lunch doesn&apos;t match pax · {m.guide_mismatch} guest
            {m.guide_mismatch === 1 ? "" : "s"} <span>— marked red below</span>
          </div>
        ) : null}
        {r ? (
          <div className="rest">
            <div className="rest-name">Lunch · {r.name}</div>
            {r.address ? (
              <a
                className="rest-addr"
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.address)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                📍 {r.address}
              </a>
            ) : null}
            {!(r.phone || r.can_send) &&
            !(r.address || r.text_number || r.email) ? (
              <p className="rest-none">
                No phone or email for {r.name} — ask the office
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      {ahead ? (
        <p className="lock-note">
          {opensNote} — the grey buttons work on the day.
        </p>
      ) : null}

      {m.not_split ? (
        <p className="gl-warn">
          Dispatch has not split this tour between buses yet. Call dispatch.
        </p>
      ) : m.unplaced ? (
        <p className="gl-warn">
          {m.unplaced === 1
            ? "1 order on this tour has no bus yet and is not listed here. Call dispatch."
            : `${m.unplaced} orders on this tour have no bus yet and are not listed here. Call dispatch.`}
        </p>
      ) : null}

      {run.relay_no_show.length ? (
        <div className="np">
          <div className="np-h">
            Not picked up at the hotel · {run.relay_no_show.length} — look out
            for them at TI
          </div>
          <ul>
            {run.relay_no_show.map((g, i) => (
              <li key={g.id ?? i}>
                <b>{g.guide_name}</b>
                <span className="w">
                  {[`${g.pax} pax`, g.pickup_location, g.phone]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {canMark || lunchRow ? (
        <div className="all-on">
          {canMark ? (
            <button
              type="button"
              className="bt-all"
              disabled={locked || allBusy || !unmarked.length}
              onClick={() => void markAll()}
            >
              {noShowSeats && !preview
                ? "Rest of guests boarded"
                : "All guests boarded"}
            </button>
          ) : null}
          {lunchRow ? (
            <LunchRow
              base={GUIDE_API}
              run={source}
              sendable={canMark}
              locked={locked}
              preview={preview}
              onSaved={onChanged}
            />
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p className="gl-err" role="alert">
          {error}
        </p>
      ) : null}

      {blocks.map((block, i) => (
        <section
          key={`${block.kind}|${block.section ?? ""}|${block.time}|${block.hotel}|${block.product}`}
          className={cn("stn", i % 2 ? "stn-b" : "stn-a")}
        >
          <BlockHead block={block} />
          {block.guests.map((g) => (
            <div key={g.id} className="g" data-guest={g.id}>
              <GuestLine1
                guest={g}
                block={block}
                hidden={hidden}
                change={
                  g.can_change_lunch && canMark
                    ? locked
                      ? "locked"
                      : "live"
                    : null
                }
                onChange={() => toggleEditor(g.id, true)}
              />
              {g.guide_changed && !hidden.includes("lunch") ? (
                <div className="by">{g.guide_changed}</div>
              ) : null}
              {g.relay_status === "no_show" ? (
                <div className="g-ns">Not picked up at hotel</div>
              ) : null}
              <CommissionKeys
                base={GUIDE_API}
                commission={run.commission}
                guest={g}
                locked={locked}
                onSaved={onChanged}
              />
              {canMark ? (
                <div className="g-mark gx-keys">
                  <GuestPhoneKeys guest={g} preview={preview} />
                  {(["boarded", "no_show"] as const).map((state) => (
                    <button
                      key={state}
                      type="button"
                      className={state === "boarded" ? "b-on" : "b-no"}
                      aria-pressed={boardingOf(g) === state}
                      disabled={locked || saving.has(g.id)}
                      onClick={() => void mark(g, state)}
                    >
                      {state === "boarded" ? "Boarded" : "No show"}
                    </button>
                  ))}
                </div>
              ) : g.phone ? (
                <div className="gx-keys">
                  <GuestPhoneKeys guest={g} />
                </div>
              ) : null}
              {editing.has(g.id) ? (
                <LunchEditor
                  base={GUIDE_API}
                  guest={g}
                  onClose={() => toggleEditor(g.id, false)}
                  onSaved={() => {
                    toggleEditor(g.id, false);
                    onChanged();
                  }}
                />
              ) : null}
            </div>
          ))}
        </section>
      ))}
      {blocks.length ? null : <p className="empty-l">No guests on this bus.</p>}
    </>
  );
}
