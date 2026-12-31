import type { FieldBlock, FieldGuest, FieldManifest } from "@/lib/field-api";
import { cn } from "@/lib/utils";

/** 导游页和司兼导段共用的名单写法（旧 _guide_list.html）。 */

const s = (n: number) => (n === 1 ? "" : "s");

/** 摘要卡大字：只写「N pax」；带 shuttle 客人或被派了 relay 的车才写站数和时间段。 */
export function CardBig({ manifest }: { manifest: FieldManifest }) {
  const { summary } = manifest;
  const stops = manifest.guide_card_stops ?? true;
  return (
    <div className="tc-big">
      <b>{summary.pax}</b>
      <span>
        pax
        {stops ? ` · ${summary.pickups} pickup stop${s(summary.pickups)}` : ""}
      </span>
      {stops && summary.first ? (
        <em>
          {summary.first}
          {summary.last && summary.last !== summary.first
            ? ` – ${summary.last}`
            : ""}
        </em>
      ) : null}
    </div>
  );
}

/** 午餐格子：最前面黄色 Lunch total，后面 Roast Beef / Turkey / Veggie。 */
export function LunchBar({ manifest }: { manifest: FieldManifest }) {
  if (!manifest.guide_lunch_bar.length) return null;
  return (
    <div className="lunch-bar">
      {manifest.lunch_total !== undefined ? (
        <span className="lb gx-total">
          <b>{manifest.lunch_total}</b>Lunch total
        </span>
      ) : null}
      {manifest.guide_lunch_bar.map((x) => (
        <span key={x.label} className="lb">
          <b>{x.n}</b>
          {x.label}
        </span>
      ))}
    </div>
  );
}

/** 块头：按节分的块写节名；shuttle 块写时间 + 接客地点。 */
export function BlockHead({ block }: { block: FieldBlock }) {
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
          <span className={`kind k-${block.kind}`}>{block.label}</span>
        </div>
        {block.product ? <div className="stn-spot">{block.product}</div> : null}
      </div>
      <div className="stn-px">
        <b>{block.pax}</b>
        <small>
          {block.bookings} booking{s(block.bookings)}
        </small>
      </div>
    </div>
  );
}

/**
 * 每位客人的第一行：名字 · N pax · 订单号 · relay 的 ✓ / ✗ · [餐 + Changed + ✎ Change]。
 * hidden = 按团关掉的项：名字关了 ⇒ 单号当标题；都关了 ⇒ Guest；午餐关了 ⇒ 餐和 Changed 不出，✎ Change 照旧。
 */
export function GuestLine1({
  guest,
  block,
  hidden,
  change,
  onChange,
  qty,
}: {
  guest: FieldGuest;
  block: FieldBlock;
  hidden: readonly string[];
  /** live = 能点；locked = 灰掉（明天的链接）；null = 不出。 */
  change: "live" | "locked" | null;
  onChange: () => void;
  /** 票种明细（如「2 Adult」），写在人数后面；只有司兼导那一段传，导游页不出。 */
  qty?: string;
}) {
  const showName = !hidden.includes("name");
  const showOrder = !hidden.includes("order");
  const showLunch = !hidden.includes("lunch");
  const lunch = guest.guide_lunch;
  const order = `${guest.order_number}${guest.short_tag && !block.section ? ` · ${guest.short_tag}` : ""}`;
  return (
    <div className="gx-l1">
      <span className="gx-n">
        {showName ? guest.guide_name : showOrder ? order : "Guest"}
      </span>
      <span className="gx-p">{guest.pax} pax</span>
      {qty ? <span className="gx-q">{qty}</span> : null}
      {showName && showOrder ? <span className="gx-o">{order}</span> : null}
      {guest.relay_status === "picked_up" ? (
        <span className="gx-st on">✓ On board</span>
      ) : guest.relay_status === "no_show" ? (
        <span className="gx-st no">✗ No show</span>
      ) : null}
      <span className="gx-lc">
        {showLunch && lunch?.text ? (
          <span className={cn("gx-lunch", lunch.bad && "bad")}>
            {lunch.text}
            {lunch.bad && lunch.why ? <i>{lunch.why}</i> : null}
          </span>
        ) : null}
        {showLunch && guest.guide_changed ? (
          <span className="chd">Changed</span>
        ) : null}
        {change ? (
          <button
            type="button"
            className="chg"
            disabled={change === "locked"}
            onClick={onChange}
          >
            ✎ Change
          </button>
        ) : null}
      </span>
    </div>
  );
}

/** 客人行的 Call / WhatsApp：号码由后端定（call_url / wa_url）；不能直接拨 ⇒ Call 灰掉。 */
export function GuestPhoneKeys({
  guest,
  preview = false,
}: {
  guest: FieldGuest;
  /** 办公室看的只读预览：两个键照画、点不了。 */
  preview?: boolean;
}) {
  if (!guest.phone) return null;
  return (
    <>
      {guest.call_url && preview ? (
        <span className="b-call" aria-disabled="true">
          Call
        </span>
      ) : guest.call_url ? (
        <a className="b-call" href={guest.call_url}>
          Call
        </a>
      ) : (
        <span className="b-call b-call-bad" aria-disabled="true">
          Call
        </span>
      )}
      {guest.wa_url && preview ? (
        <span className="b-wa" aria-disabled="true">
          WhatsApp
        </span>
      ) : guest.wa_url ? (
        <a
          className="b-wa"
          href={guest.wa_url}
          target="_blank"
          rel="noopener noreferrer"
        >
          WhatsApp
        </a>
      ) : null}
    </>
  );
}
