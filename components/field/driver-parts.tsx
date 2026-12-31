import type { ReactNode } from "react";

import type { DriverBlock, DriverSegment } from "@/lib/field-driver-api";
import type { FieldBlock } from "@/lib/field-api";

/** 司机页几种段共用的小块（旧 driver_home.html）。 */

const s = (n: number) => (n === 1 ? "" : "s");

/** 当前页的只读 / 日期状态，每一段都要。 */
export interface DriverMode {
  viewDate: string;
  isToday: boolean;
  /** relay 的 Picked up / No show 今天能不能标（后端判，测试日例外）。 */
  canMarkRelay: boolean;
  /** 明天的链接才有：当天的按钮照画、灰掉。预览没有。 */
  opensNote: string | null;
  /** 办公室看的只读预览。 */
  preview: boolean;
}

/** 有没有摘要卡（卡上有车号）；没有时标题行要出、带车号。 */
export function hasCard(seg: DriverSegment): boolean {
  return !!(
    (seg.relay?.blocks.length && seg.relay.summary) ||
    seg.manifest?.blocks.length ||
    seg.tour_compact
  );
}

export const guestsOf = (blocks: readonly DriverBlock[]) =>
  blocks.flatMap((b) => b.guests);

/** 这一段画哪一份分块：司兼导 = 导游页那份；普通司机 = Vegas 上车的按节，其余按时间地点。 */
export function shownBlocks(seg: DriverSegment): DriverBlock[] {
  const m = seg.manifest;
  if (!m) return [];
  if (seg.driver_guide && m.guide_blocks?.length) return m.guide_blocks;
  return m.driver_blocks?.length ? m.driver_blocks : m.blocks;
}

/** 右边带框的人数方块。 */
export function BlockCount({
  pax,
  bookings,
}: {
  pax: number;
  bookings: number;
}) {
  return (
    <div className="stn-count stn-px">
      <div className="stn-pax">
        <b>{pax}</b>
      </div>
      <div className="stn-bk">
        {bookings} booking{s(bookings)}
      </div>
    </div>
  );
}

/** tour 段的块头：按节分的写节名，其余写时间 + 接客地点，后面是类型小标签。 */
export function TourBlockHead({
  block,
}: {
  block: Omit<FieldBlock, "guests">;
}) {
  return (
    <div className="stn-h">
      <div className="stn-where">
        <div className="stn-line">
          {block.section ? (
            <span className="stn-hotel">{block.section}</span>
          ) : (
            <>
              {block.time ? (
                <span className="stn-time">{block.time}</span>
              ) : null}
              <span className="stn-hotel">
                {block.hotel || "Pickup not set"}
              </span>
            </>
          )}
          <span className={`stn-label k-${block.kind}`}>{block.label}</span>
        </div>
        {block.product ? <div className="stn-spot">{block.product}</div> : null}
      </div>
      <BlockCount pax={block.pax} bookings={block.bookings} />
    </div>
  );
}

/** 黄字：团还没分车，或者有单还没上车。`verb` = listed / counted。 */
export function SplitWarning({
  notSplit,
  unplaced,
  verb,
}: {
  notSplit: boolean;
  unplaced: number;
  verb: "listed" | "counted";
}) {
  if (notSplit) {
    return (
      <p className="gl-warn">
        Dispatch has not split this tour between buses yet. Call dispatch.
      </p>
    );
  }
  if (!unplaced) return null;
  const one = unplaced === 1;
  return (
    <p className="gl-warn">
      {`${unplaced} order${s(unplaced)} on this tour ${one ? "has" : "have"} no bus yet and ${one ? "is" : "are"} not ${verb} here. Call dispatch.`}
    </p>
  );
}

/** 车号那一行里的「Print version」小键：staff 按过 Send to driver 才出；预览里灰的。 */
export function PrintKey({
  seg,
  mode,
}: {
  seg: DriverSegment;
  mode: DriverMode;
}) {
  if (!seg.print_copy) return null;
  if (mode.preview) {
    return (
      <span className="tc-print off" aria-disabled="true">
        Print version
      </span>
    );
  }
  return (
    <a
      className="tc-print"
      href={`/field/driver/print?run=${seg.id}&date=${encodeURIComponent(mode.viewDate)}`}
    >
      Print version
    </a>
  );
}

/** 客人行里的键：Call · WhatsApp · Text，后面接两个标记键。 */
export function GuestKeys({
  guest,
  dot,
  preview,
  onText,
  children,
}: {
  guest: { phone?: string | null; call_url: string; wa_url: string };
  /** 有没读的客人短信。 */
  dot: boolean;
  preview: boolean;
  onText: () => void;
  children?: ReactNode;
}) {
  const text = dot ? "b-text dot" : "b-text";
  if (preview) {
    return (
      <div className="g-btns g-btns-preview">
        <span className="b-call" aria-disabled="true">
          Call
        </span>
        {guest.wa_url ? (
          <span className="b-wa" aria-disabled="true">
            WhatsApp
          </span>
        ) : null}
        <span className={text} aria-disabled="true">
          Text
        </span>
        {children}
      </div>
    );
  }
  return (
    <div className="g-btns">
      {!guest.phone ? null : guest.call_url ? (
        <a className="b-call" href={guest.call_url}>
          Call
        </a>
      ) : (
        <span className="b-call b-call-bad" aria-disabled="true">
          Call
        </span>
      )}
      {guest.wa_url ? (
        <a
          className="b-wa"
          href={guest.wa_url}
          target="_blank"
          rel="noopener noreferrer"
        >
          WhatsApp
        </a>
      ) : null}
      <button type="button" className={text} onClick={onText}>
        Text
      </button>
      {children}
    </div>
  );
}

/** Boarded / Picked up 和 No show。onMark 没给 = 照画、灰掉（明天的链接、预览）。 */
export function MarkKeys<S extends string>({
  on,
  label,
  state,
  busy = false,
  onMark,
}: {
  on: S;
  label: string;
  state: S | "no_show" | null | undefined;
  busy?: boolean;
  onMark?: (state: S | "no_show") => void;
}) {
  return (
    <>
      <button
        type="button"
        className="b-on"
        aria-pressed={state === on}
        disabled={!onMark || busy}
        onClick={() => onMark?.(on)}
      >
        {label}
      </button>
      <button
        type="button"
        className="b-no"
        aria-pressed={state === "no_show"}
        disabled={!onMark || busy}
        onClick={() => onMark?.("no_show")}
      >
        No show
      </button>
    </>
  );
}

/** 没读的客人短信，白底写在客人行里。 */
export function GuestText({ text }: { text: string | undefined }) {
  if (!text) return null;
  return (
    <div className="g-msg">
      <i>GUEST</i>
      {text}
    </div>
  );
}
