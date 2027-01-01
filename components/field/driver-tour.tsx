"use client";

import { useState } from "react";

import { saveBoarding } from "@/lib/field-api";
import {
  DRIVER_API,
  type DriverGuest,
  type DriverLunch,
  type DriverManifest,
  type DriverSegment,
  type DriverTourCompact,
} from "@/lib/field-driver-api";
import { cn } from "@/lib/utils";

import { type BoardedAsk, boardedAsk, BoardedDialog } from "./boarded-dialog";
import { CommissionKeys } from "./commission-keys";
import type { RowMessages } from "./driver-messages";
import {
  type DriverMode,
  GuestKeys,
  guestsOf,
  GuestText,
  MarkKeys,
  PrintKey,
  SplitWarning,
  TourBlockHead,
} from "./driver-parts";
import { CardBig, GuestLine1, LunchBar } from "./guest-list";
import { LunchBlock, lockedLunch, MEALS } from "./lunch-block";
import { LunchEditor } from "./lunch-editor";
import { CONFIRM_LUNCH_ON } from "./lunch-switch";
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
      {CONFIRM_LUNCH_ON && seg.driver_lunch ? (
        <YourLunch lunch={seg.driver_lunch} />
      ) : null}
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

/** 导游替司机选的餐：司机只能看。 */
function YourLunch({ lunch }: { lunch: DriverLunch }) {
  return (
    <section className="crew" aria-label="Your lunch">
      <h3>Your lunch</h3>
      <p>
        {lunch.state === "waiting" ? (
          "Your guide has not confirmed lunch yet."
        ) : lunch.state === "picked" && lunch.meal ? (
          <>
            <b>{MEALS[lunch.meal]}</b>{" "}
            {lunch.by === "office"
              ? "· entered by the office"
              : `· picked by ${lunch.by_name}`}
          </>
        ) : (
          "No meal picked. Ask your guide."
        )}
      </p>
    </section>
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
  const hidden = dg ? seg.dg_hidden : [];
  const ahead = !!mode.opensNote;
  /** 照画、灰掉：明天的链接、预览。 */
  const locked = ahead || preview;
  const live = isToday && !locked;

  const { stateOf, save, put, isSaving, error } = useMarks<Mark>(readAt);
  /** 开着的确认框问的是谁；null = 没开。 */
  const [asking, setAsking] = useState<BoardedAsk | null>(null);
  const [editing, setEditing] = useState<ReadonlySet<number>>(new Set());

  const { blocks } = m;
  const guests = guestsOf(blocks);
  const markOf = (g: DriverGuest) => stateOf(g.id, g.boarding);
  const seats = (list: DriverGuest[]) =>
    list.reduce((n, g) => n + (g.seat_pax || 0), 0);
  const boarded = seats(guests.filter((g) => markOf(g) === "boarded"));
  const noShow = seats(guests.filter((g) => markOf(g) === "no_show"));
  /** 餐算不算 No show（同后端 tour_manifest.is_no_show）：车上标了，或 relay 标了而车上还没标上车。 */
  const isNoShow = (g: DriverGuest, mark: Mark | null) =>
    mark === "no_show" || (g.relay_status === "no_show" && mark !== "boarded");

  const ask = boardedAsk(guests, markOf);
  const check = CONFIRM_LUNCH_ON && dg ? seg.lunch_check : null;
  const notMarked = guests
    .filter((g) => g.lunch.has_lunch && !markOf(g) && !isNoShow(g, markOf(g)))
    .reduce((n, g) => n + g.pax, 0);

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

  function toggleEditor(id: number, open: boolean) {
    setEditing((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const card = m.blocks.length > 0;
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
            <LunchBlock
              base={DRIVER_API}
              runId={seg.id}
              check={check}
              preview={preview}
              readAt={readAt}
              notMarked={notMarked}
              onSaved={onChanged}
            >
              <button
                type="button"
                className="bt-all"
                disabled={!live || !(ask.rest.length || ask.relay.length)}
                onClick={() => setAsking(ask)}
              >
                {live && noShow
                  ? "Rest of guests boarded"
                  : "All guests boarded"}
              </button>
            </LunchBlock>
          ) : null}
        </>
      ) : (
        <DriverLunchBar manifest={m} total={false} />
      )}
      {m.not_picked_up ? (
        <p className="np-bar" role="status">
          {`${m.not_picked_up} guest${m.not_picked_up === 1 ? " is" : "s are"} marked No show on relay. Please confirm they are at TI.`}
        </p>
      ) : null}
      {blocks.map((block, i) => (
        <section
          key={`${block.kind}|${block.section}|${block.time}|${block.hotel}|${block.product}`}
          className={cn("stn", i % 2 ? "stn-b" : "stn-a")}
        >
          <TourBlockHead block={block} />
          <ul className="gl-list">
            {block.guests.map((g) => {
              const msg = rowMessages.of(g.message_order);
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
                          ? locked || check?.locked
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
                      boarded={markOf(g) === "boarded"}
                      locked={locked}
                      onSaved={onChanged}
                    />
                  ) : null}
                  <GuestKeys
                    guest={g}
                    dot={!!msg}
                    preview={preview}
                    onText={() => rowMessages.open(g.message_order)}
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
                      onRefused={onChanged}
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
      {asking ? (
        <BoardedDialog
          base={DRIVER_API}
          ask={asking}
          hidden={hidden}
          onMarked={put}
          onChanged={onChanged}
          onClose={() => setAsking(null)}
        />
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
  return (
    <div className="tcard">
      {dg ? (
        <CardBig manifest={m} />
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
        <LunchBar
          manifest={lockedLunch(m, CONFIRM_LUNCH_ON ? seg.lunch_check : null)}
        />
      )}
      {dg && m.lunch_mismatch ? (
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
  if (!m.lunch_bar.length) return null;
  return (
    <div className="lunch-bar">
      {total && m.lunch_total !== null ? (
        <span className="lb lb-total">
          <b>{m.lunch_total}</b> Lunch total
        </span>
      ) : null}
      {m.lunch_bar.map(({ label, n }) => (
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
