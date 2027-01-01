"use client";

import { useState } from "react";

import {
  type Boarding,
  fieldError,
  type FieldGuest,
  type FieldRun,
  GUIDE_API,
  saveBoarding,
} from "@/lib/field-api";
import { cn } from "@/lib/utils";

import { type BoardedAsk, boardedAsk, BoardedDialog } from "./boarded-dialog";
import { CommissionKeys } from "./commission-keys";
import {
  BlockHead,
  CardBig,
  GuestLine1,
  GuestPhoneKeys,
  LunchBar,
} from "./guest-list";
import { LunchBlock, lockedLunch } from "./lunch-block";
import { LunchEditor } from "./lunch-editor";
import { CONFIRM_LUNCH_ON } from "./lunch-switch";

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
  vehicle,
  isToday,
  preview,
  opensNote,
  readAt,
  onChanged,
}: {
  run: FieldRun & { manifest: NonNullable<FieldRun["manifest"]> };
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
  const blocks = m.blocks;
  const guests = blocks.flatMap((b) => b.guests);
  const hidden = run.dg_hidden;

  /** 刚标的和存好的时刻；比这时刻晚开始读的名单以后端为准。 */
  const [marks, setMarks] = useState<
    Record<number, { state: Boarding; at: number }>
  >({});
  const [saving, setSaving] = useState<ReadonlySet<number>>(new Set());
  /** 开着的确认框问的是谁；null = 没开。 */
  const [asking, setAsking] = useState<BoardedAsk | null>(null);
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

  const ask = boardedAsk(guests, boardingOf);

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
    put([g.id], want);
    setError(null);
    // 带餐客人的 No show 变了 ⇒ 午餐合计和 Confirm lunch 的提示要跟着变。
    if (g.lunch.has_lunch && isNoShow(g, want) !== !!g.lunch_no_show) {
      onChanged();
    }
  }

  function put(ids: number[], state: Boarding) {
    const at = performance.now();
    setMarks((prev) => ({
      ...prev,
      ...Object.fromEntries(ids.map((id) => [id, { state, at }])),
    }));
  }

  const r = run.restaurant;
  const check = CONFIRM_LUNCH_ON ? run.lunch_check : null;
  const notMarked = guests
    .filter((g) => {
      const mark = boardingOf(g);
      return g.lunch.has_lunch && !mark && !isNoShow(g, mark);
    })
    .reduce((sum, g) => sum + g.pax, 0);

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
        <LunchBar manifest={lockedLunch(m, check)} />
        {m.lunch_mismatch ? (
          <div className="mm">
            Lunch doesn&apos;t match pax · {m.lunch_mismatch} guest
            {m.lunch_mismatch === 1 ? "" : "s"} <span>— marked red below</span>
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
            {r.no_contact ? (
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
            These guests are marked No show on relay. Please confirm they are at
            TI.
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

      <LunchBlock
        base={GUIDE_API}
        runId={run.id}
        check={check}
        preview={preview}
        readAt={readAt}
        notMarked={notMarked}
        onSaved={onChanged}
      >
        {canMark ? (
          <button
            type="button"
            className="bt-all"
            disabled={locked || !(ask.rest.length || ask.relay.length)}
            onClick={() => setAsking(ask)}
          >
            {noShow && !preview
              ? "Rest of guests boarded"
              : "All guests boarded"}
          </button>
        ) : null}
      </LunchBlock>
      {error ? (
        <p className="gl-err" role="alert">
          {error}
        </p>
      ) : null}
      {asking ? (
        <BoardedDialog
          base={GUIDE_API}
          ask={asking}
          hidden={hidden}
          onMarked={put}
          onChanged={onChanged}
          onClose={() => setAsking(null)}
        />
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
                    ? locked || check?.locked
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
                boarded={boardingOf(g) === "boarded"}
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
              ) : g.has_phone ? (
                <div className="gx-keys">
                  <GuestPhoneKeys guest={g} />
                </div>
              ) : null}
              {editing.has(g.id) ? (
                <LunchEditor
                  base={GUIDE_API}
                  guest={g}
                  onClose={() => toggleEditor(g.id, false)}
                  onRefused={onChanged}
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
