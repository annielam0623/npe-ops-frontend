"use client";

import { useState } from "react";

import {
  type FieldManifest,
  type FieldRun,
  saveAllBoarded,
  saveBoarding,
} from "@/lib/field-api";
import {
  DRIVER_API,
  type DriverGuest,
  type DriverManifest,
  type DriverSegment,
  type DriverTourCompact,
} from "@/lib/field-driver-api";
import { cn } from "@/lib/utils";

import { CommissionKeys } from "./commission-keys";
import type { RowMessages } from "./driver-messages";
import {
  type DriverMode,
  GuestKeys,
  guestsOf,
  GuestText,
  MarkKeys,
  PrintKey,
  shownBlocks,
  SplitWarning,
  TourBlockHead,
} from "./driver-parts";
import { CardBig, GuestLine1, LunchBar } from "./guest-list";
import { LunchEditor } from "./lunch-editor";
import { hasLunchRow, LunchRow } from "./lunch-row";
import { useMarks } from "./use-marks";

type Mark = "boarded" | "no_show";

/** 有单独导游的车：司机只看数字，没有名单、没有 Text。 */
export function DriverTourNumbers({
  seg,
  numbers: tc,
  titled,
  mode,
}: {
  seg: DriverSegment;
  numbers: DriverTourCompact;
  /** 段顶上已经有标题行，卡片里不再写团名。 */
  titled: boolean;
  mode: DriverMode;
}) {
  return (
    <div className="gl gl-tour">
      <SplitWarning
        notSplit={tc.not_split}
        unplaced={tc.unplaced}
        verb="counted"
      />
      <div className="tcard">
        <div className="tc-big">
          <b>{tc.total}</b>
          <span>pax on this bus</span>
        </div>
        <div className="tc-veh">
          {seg.van ? <span className="van">{seg.van}</span> : null}
          {titled ? null : <span className="tc-tour">{seg.title}</span>}
          {tc.guide ? <span className="tc-tour">Guide: {tc.guide}</span> : null}
          <PrintKey seg={seg} mode={mode} />
        </div>
        <div className="tc-stats">
          {tc.my_relay ? (
            <div className="tc-stat">
              <b>{tc.my_relay}</b>
              <small>Already on board from your relay</small>
            </div>
          ) : null}
          <div className="tc-stat">
            <b>{tc.ti}</b>
            <small>Board at Treasure Island</small>
          </div>
          <div className="tc-stat">
            <b>{tc.other_relay}</b>
            <small>
              {tc.my_relay ? "From other relay cars" : "Brought to TI by relay"}
            </small>
          </div>
          <div className="tc-stat ns">
            <b>{tc.no_show}</b>
            <small>No show (from guide)</small>
          </div>
        </div>
      </div>
      <p className="tc-note">
        Your guide{tc.guide ? ` ${tc.guide}` : ""} has the guest list and
        contacts the guests.
      </p>
      {tc.shuttles.map((block, i) => (
        <section
          key={`${block.kind}|${block.time}|${block.hotel}|${block.product}`}
          className={cn("stn", i % 2 ? "stn-b" : "stn-a")}
        >
          <TourBlockHead block={block} />
        </section>
      ))}
    </div>
  );
}

/** bus tour 段的名单：普通司机一份，司兼导（seg.driver_guide）照导游页那份、再加 Text。 */
export function DriverTourList({
  seg,
  manifest: m,
  titled,
  mode,
  readAt,
  rowMessages,
  onChanged,
}: {
  seg: DriverSegment;
  manifest: DriverManifest;
  titled: boolean;
  mode: DriverMode;
  readAt: number;
  rowMessages: RowMessages;
  /** 存好了、合计要跟着变 ⇒ 重读这一天。 */
  onChanged: () => void;
}) {
  const { preview, isToday } = mode;
  const dg = seg.driver_guide;
  const hidden = dg ? (seg.dg_hidden ?? []) : [];
  const ahead = !!mode.opensNote;
  /** 照画、灰掉：明天的链接、预览。 */
  const locked = ahead || preview;
  const live = isToday && !locked;

  const { stateOf, save, put, isSaving, error, clearError, fail } =
    useMarks<Mark>(readAt);
  const [allBusy, setAllBusy] = useState(false);
  const [editing, setEditing] = useState<ReadonlySet<number>>(new Set());

  const blocks = shownBlocks(seg);
  const guests = guestsOf(blocks);
  const markOf = (g: DriverGuest) => stateOf(g.id, g.boarding);
  const seats = (list: DriverGuest[]) =>
    list.reduce((n, g) => n + (g.seat_pax || 0), 0);
  const boarded = seats(guests.filter((g) => markOf(g) === "boarded"));
  const noShow = seats(guests.filter((g) => markOf(g) === "no_show"));
  /** 餐算不算 No show（同后端 tour_manifest.is_no_show）：车上标了，或 relay 标了而车上还没标上车。 */
  const isNoShow = (g: DriverGuest, mark: Mark | null) =>
    mark === "no_show" || (g.relay_status === "no_show" && mark !== "boarded");

  const noShowSeats = live
    ? seats(guests.filter((g) => isNoShow(g, markOf(g))))
    : 0;
  const unmarked = guests.filter(
    (g) => markOf(g) !== "boarded" && !isNoShow(g, markOf(g)),
  );

  async function mark(g: DriverGuest, next: Mark) {
    const want = markOf(g) === next ? null : next;
    const ok = await save(g.id, want, () =>
      saveBoarding(DRIVER_API, g.id, want),
    );
    // 带餐客人的 No show 变了 ⇒ 午餐合计和 Confirm lunch 的提示要跟着变。
    if (ok && g.lunch.has_lunch && isNoShow(g, want) !== !!g.lunch_no_show) {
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
    clearError();
    try {
      const r = await saveAllBoarded(
        DRIVER_API,
        unmarked.map((g) => g.id),
      );
      const done = new Set(r.marked ?? []);
      const marked = unmarked.filter((g) => done.has(g.id));
      put(
        marked.map((g) => g.id),
        "boarded",
      );
      if (
        r.skipped?.length ||
        marked.some((g) => g.lunch.has_lunch && g.lunch_no_show)
      ) {
        onChanged();
      }
    } catch (e) {
      fail(e);
    } finally {
      setAllBusy(false);
    }
  }

  function toggleEditor(id: number, open: boolean) {
    setEditing((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const card = m.blocks.length > 0;
  /** 午餐一排只读这几样；共用组件要的是导游页的 run。 */
  const lunchRun: FieldRun = {
    id: seg.id,
    tour: seg.title,
    van: seg.van,
    bus_label: "",
    manifest: null,
    relay_no_show: [],
    restaurant: seg.restaurant ?? null,
    lunch_check: seg.lunch_check,
  };
  const sendable = isToday || locked;

  return (
    <div className={cn("gl", card && "gl-tour")} data-seg={seg.id}>
      {ahead ? (
        <p className="lock-note">
          {mode.opensNote} — the grey buttons work on the day.
        </p>
      ) : null}
      {card ? null : (
        <div className="gl-head">
          <span>Guests</span>
          <span className="gl-count">
            {m.totals.boarded} / {m.totals.pax} on board
          </span>
        </div>
      )}
      <SplitWarning
        notSplit={m.not_split}
        unplaced={m.unplaced}
        verb="listed"
      />
      {card ? (
        <>
          <TourCard seg={seg} manifest={m} titled={titled} mode={mode} />
          <div className="tprog">
            <span>Guests</span>
            <span>
              Boarded <span data-prog-pu>{boarded}</span> / {m.summary.pax} ·{" "}
              <span data-prog-ns>{noShow}</span> no show
            </span>
          </div>
          {dg ? (
            <div className="all-on">
              <button
                type="button"
                className="bt-all"
                disabled={!live || allBusy || !unmarked.length}
                onClick={() => void markAll()}
              >
                {noShowSeats ? "Rest of guests boarded" : "All guests boarded"}
              </button>
              {hasLunchRow(lunchRun, sendable) ? (
                <LunchRow
                  base={DRIVER_API}
                  run={lunchRun}
                  sendable={sendable}
                  locked={locked}
                  preview={preview}
                  onSaved={onChanged}
                />
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <DriverLunchBar manifest={m} total={false} />
      )}
      {m.not_picked_up ? (
        <p className="np-bar" role="status">
          {`${m.not_picked_up} guest${m.not_picked_up === 1 ? " was" : "s were"} not picked up at their hotel`}
        </p>
      ) : null}
      {blocks.map((block, i) => (
        <section
          key={`${block.kind}|${block.section ?? ""}|${block.time}|${block.hotel}|${block.product}`}
          className={cn("stn", i % 2 ? "stn-b" : "stn-a")}
        >
          <TourBlockHead block={block} />
          <ul className="gl-list">
            {block.guests.map((g) => {
              const msg = rowMessages.of(g.order_number);
              return (
                <li key={g.id} className="g" data-guest={g.id}>
                  {dg ? (
                    <GuestLine1
                      guest={g}
                      block={block}
                      hidden={hidden}
                      qty={
                        hidden.includes("ticket")
                          ? undefined
                          : (g.ticket ?? undefined)
                      }
                      change={
                        g.can_change_lunch && sendable
                          ? locked
                            ? "locked"
                            : "live"
                          : null
                      }
                      onChange={() => toggleEditor(g.id, true)}
                    />
                  ) : (
                    <DriverGuestLine guest={g} section={block.section} />
                  )}
                  {dg && g.guide_changed && !hidden.includes("lunch") ? (
                    <div className="by">{g.guide_changed}</div>
                  ) : null}
                  {g.relay_status === "no_show" ? (
                    <div className="g-relay-ns">Not picked up at hotel</div>
                  ) : null}
                  <GuestText text={msg?.text} />
                  {dg ? (
                    <CommissionKeys
                      base={DRIVER_API}
                      commission={seg.commission}
                      guest={g}
                      locked={locked}
                      onSaved={onChanged}
                    />
                  ) : null}
                  <GuestKeys
                    guest={g}
                    dot={!!msg}
                    preview={preview}
                    onText={() => rowMessages.open(g.order_number)}
                  >
                    {live || locked ? (
                      <MarkKeys
                        on="boarded"
                        label="Boarded"
                        state={markOf(g)}
                        busy={isSaving(g.id)}
                        onMark={live ? (next) => void mark(g, next) : undefined}
                      />
                    ) : null}
                  </GuestKeys>
                  {editing.has(g.id) ? (
                    <LunchEditor
                      base={DRIVER_API}
                      guest={g}
                      onClose={() => toggleEditor(g.id, false)}
                      onSaved={() => {
                        toggleEditor(g.id, false);
                        onChanged();
                      }}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {blocks.length ? null : (
        <p className="seg-empty">
          {m.not_split || m.unplaced
            ? "No guests on this vehicle yet."
            : "No guests on this vehicle."}
        </p>
      )}
      {error ? (
        <p className="gl-err" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** 摘要卡：人数、车号 + 团名、午餐格子；司兼导再加餐对不上的红字和餐馆。 */
function TourCard({
  seg,
  manifest: m,
  titled,
  mode,
}: {
  seg: DriverSegment;
  manifest: DriverManifest;
  titled: boolean;
  mode: DriverMode;
}) {
  const dg = seg.driver_guide;
  const r = dg ? seg.restaurant : null;
  /** 司兼导的卡片跟导游页共用。 */
  const asGuide: FieldManifest = {
    ...m,
    guide_lunch_bar: m.guide_lunch_bar ?? [],
    guide_mismatch: m.guide_mismatch ?? 0,
    guide_blocks: undefined,
  };
  return (
    <div className="tcard">
      {dg ? (
        <CardBig manifest={asGuide} />
      ) : (
        <div className="tc-big">
          <b>{m.summary.pax}</b>
          <span>
            pax · {m.summary.pickups} pickup stop
            {m.summary.pickups === 1 ? "" : "s"}
          </span>
        </div>
      )}
      <div className="tc-veh">
        {seg.van ? <span className="van">{seg.van}</span> : null}
        {titled ? null : <span className="tc-tour">{seg.title}</span>}
        <PrintKey seg={seg} mode={mode} />
      </div>
      {!dg ? (
        <DriverLunchBar manifest={m} total />
      ) : (
        <LunchBar manifest={asGuide} />
      )}
      {dg && m.guide_mismatch ? (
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
          {!(r.phone || r.can_send || r.address || r.text_number || r.email) ? (
            <p className="rest-none">
              No phone or email for {r.name} — ask the office
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function DriverLunchBar({
  manifest: m,
  total,
}: {
  manifest: DriverManifest;
  /** 最前面的 Lunch total 只放在摘要卡里。 */
  total: boolean;
}) {
  const cells = Object.entries(m.lunch_bar ?? {});
  if (!cells.length) return null;
  return (
    <div className="lunch-bar">
      {total && m.lunch_total !== undefined ? (
        <span className="lb lb-total">
          <b>{m.lunch_total}</b> Lunch total
        </span>
      ) : null}
      {cells.map(([label, n]) => (
        <span key={label} className="lb">
          <b>{n}</b> {label}
        </span>
      ))}
    </div>
  );
}

/** 普通司机的客人行：名字 + 人数，下面单号 · 酒店 · 票种 · 餐。 */
function DriverGuestLine({
  guest: g,
  section,
}: {
  guest: DriverGuest;
  /** 按节分的块头没有酒店 ⇒ 酒店写在这一行。 */
  section?: string;
}) {
  return (
    <>
      <div className="g-top">
        <span className="g-name">{g.name}</span>
        <span className="g-pax">{g.pax} pax</span>
      </div>
      <div className="g-sub">
        <span className="g-order">
          {g.order_number}
          {g.short_tag ? ` · ${g.short_tag}` : ""}
        </span>
        {section ? (
          <span className="g-hotel">
            {g.pickup_location || "Pickup not set"}
          </span>
        ) : null}
        {g.ticket ? <span>{g.ticket}</span> : null}
        {g.lunch_text ? (
          <span className={cn("g-lunch", g.lunch.default && "lunch-def")}>
            {g.lunch_text}
          </span>
        ) : null}
      </div>
    </>
  );
}
