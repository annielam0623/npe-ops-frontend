"use client";

import {
  type DriverRelay,
  type RelayStatus,
  saveRelayStatus,
} from "@/lib/field-driver-api";
import { cn } from "@/lib/utils";

import {
  BlockCount,
  type DriverMode,
  GuestKeys,
  GuestText,
  MarkKeys,
} from "./driver-parts";
import type { RowMessages } from "./driver-messages";
import { useMarks } from "./use-marks";

const fullName = (g: {
  first_name?: string | null;
  last_name?: string | null;
}) => `${g.first_name ?? ""} ${g.last_name ?? ""}`;

/** Morning Relay 段：按接客站点分块的名单、底部大巴色条、Farm out 单独一栏。 */
export function DriverRelayList({
  relay,
  van,
  mode,
  readAt,
  rowMessages,
}: {
  relay: DriverRelay;
  van: string;
  mode: DriverMode;
  readAt: number;
  rowMessages: RowMessages;
}) {
  const { stateOf, save, isSaving, error } =
    useMarks<NonNullable<RelayStatus>>(readAt);
  const guests = relay.blocks.flatMap((b) => b.guests);
  const seats = (state: RelayStatus) =>
    guests
      .filter((g) => stateOf(g.id, g.relay_status) === state)
      .reduce((n, g) => n + (g.pax || 0), 0);
  const card = relay.summary;
  // 后端说今天能标就能标（测试日也算）；不能标时，预览和明天的链接照画、灰掉，别的日子不出。
  const live = mode.canMarkRelay && !mode.preview;
  const locked = !live && (mode.preview || !!mode.opensNote);

  return (
    <>
      <div className="gl" data-endpoint="relay-status">
        {mode.opensNote ? (
          <p className="lock-note">
            {mode.opensNote} — the grey buttons work on the day.
          </p>
        ) : null}
        {guests.length && card ? (
          <div className="sumcard">
            <div className="sum-row">
              <span>
                <b>{card.pax}</b> pax
              </span>
              <span>
                <b>{card.pickups}</b> pickup{card.pickups === 1 ? "" : "s"}
              </span>
              {card.first ? (
                <span>
                  {card.first}
                  {card.last && card.last !== card.first
                    ? ` – ${card.last}`
                    : ""}
                </span>
              ) : null}
              {van ? <span className="van">{van}</span> : null}
            </div>
            <div className="sum-prog">
              Picked up <span data-prog-pu>{seats("picked_up")}</span>/
              {card.pax} · <span data-prog-ns>{seats("no_show")}</span> no show
            </div>
          </div>
        ) : null}
        {guests.length && relay.checkins_failed ? (
          <p className="gl-warn">
            Check-in times could not be loaded. Refresh the page, or call
            dispatch.
          </p>
        ) : null}
        {guests.length ? (
          relay.blocks.map((block, i) => (
            <section
              key={`${block.time}|${block.hotel}|${block.spot}|${block.guests[0]?.id}`}
              className={cn("stn", i % 2 ? "stn-b" : "stn-a")}
            >
              <div className="stn-h">
                <div className="stn-where">
                  <div className="stn-line">
                    {block.time ? (
                      <span className="stn-time">{block.time}</span>
                    ) : null}
                    <span className="stn-hotel">{block.hotel}</span>
                  </div>
                  {block.spot ? (
                    <div className="stn-spot">{block.spot}</div>
                  ) : null}
                </div>
                <BlockCount pax={block.pax} bookings={block.bookings} />
              </div>
              <ul className="gl-list">
                {block.guests.map((g) => {
                  const state = stateOf(g.id, g.relay_status);
                  const msg = rowMessages.of(g.order_number);
                  return (
                    <li key={g.id} className="g" data-guest={g.id}>
                      <div className="g-row">
                        <div className="g-main">
                          <div className="g-top">
                            <span className="g-name">{fullName(g)}</span>
                            <span className="g-pax">{g.pax} pax</span>
                          </div>
                          <div className="g-sub">
                            <span className="g-order">
                              {g.order_line || g.order_number}
                            </span>
                          </div>
                        </div>
                        <div className={cn("g-ci", g.checked_in_at && "done")}>
                          <span className="g-ci-l">
                            {g.checked_in_at
                              ? "Checked in"
                              : relay.checkins_failed
                                ? "Check-in not loaded"
                                : "Not checked in"}
                          </span>
                          <span className="g-ci-t">
                            {g.checked_in_at || "–"}
                          </span>
                        </div>
                      </div>
                      <GuestText text={msg?.text} />
                      <GuestKeys
                        guest={g}
                        dot={!!msg}
                        preview={mode.preview}
                        onText={() => rowMessages.open(g.order_number)}
                      >
                        {live || locked ? (
                          <MarkKeys
                            on="picked_up"
                            label="Picked up"
                            state={state}
                            busy={isSaving(g.id)}
                            onMark={
                              live
                                ? (next) => {
                                    const want = state === next ? null : next;
                                    void save(g.id, want, () =>
                                      saveRelayStatus(
                                        g.id,
                                        want,
                                        mode.viewDate,
                                      ),
                                    );
                                  }
                                : undefined
                            }
                          />
                        ) : null}
                      </GuestKeys>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        ) : (
          <p className="seg-empty">No guests for this vehicle yet.</p>
        )}
        {relay.bus_bars.map((bar) => (
          <div
            key={bar.text}
            className="bus-bar"
            style={{ background: bar.color }}
          >
            {bar.text} <b>{bar.pax} pax</b>
          </div>
        ))}
        {relay.other_bus_bars.length ? <div className="bus-gap" /> : null}
        {relay.other_bus_bars.map((bar) => (
          <div
            key={bar.text}
            className="bus-bar"
            style={{ background: bar.color }}
          >
            {bar.text}
          </div>
        ))}
        {error ? (
          <p className="gl-err" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      {relay.farm_out_guests.length ? (
        <div className="gl gl-farm">
          <div className="gl-head">
            <span>Farm out — hand off, not our bus</span>
            <span className="gl-count">
              {relay.farm_out_guests.reduce((n, g) => n + g.pax, 0)} to pick up
            </span>
          </div>
          <p className="gl-note">
            These guests go to a partner company. Pick them up the same way, but
            do not put them on your tour bus — hand them off to the partner.
          </p>
          <ul className="gl-list">
            {relay.farm_out_guests.map((g, i) => (
              <li key={`${g.order_number}|${i}`} className="g farm">
                <div className="g-top">
                  <span className="g-time">{g.pickup_time}</span>
                  <span className="g-name">{fullName(g)}</span>
                  <span className="g-pax">{g.pax}</span>
                </div>
                <div className="g-sub">
                  {g.pickup_location ? <span>{g.pickup_location}</span> : null}
                  {g.tour ? <span>{g.tour}</span> : null}
                  <span className="g-order">{g.order_number}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}
