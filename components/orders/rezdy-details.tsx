"use client";

import { useState, type ReactNode } from "react";

import { usePermissions } from "@/lib/staff-permissions";
import { cn } from "@/lib/utils";
import type { RezdyOrderItem } from "@/types";

/**
 * G405「Rezdy details」（Annie 2026-12-07「1-4全部，G405动手」，preview https://claude.ai/artifact/XLENAcptjFdw7U1KPNc1ER）：
 * Rezdy 订单页一块整行宽，取代 Ticket Breakdown；样子照「TripGuru details」（tripguru-details.tsx）。
 * 数据：订单详情 `items[]` / `booking_fields`（后端 d49f66bb，契约 docs/interfaces/g405-order-page-2026-12-04.md）。
 * - 最上面整单 Booking questions（没有回答 ⇒ 这一节不出）；下面每个产品一块「Item N of M」。
 * - 每张票的单价：读 items[].options[].unit_price（后端 g405-item-unit-price，2026-12-07）：有这个键才出 Unit price 列，
 *   null ⇒「—」；没有这个键 = 这个人看不到价格（没勾 money_view）或老后端。全页没有一个 unit_price 键时（老后端 / 没权限）
 *   退回旧做法：照 Ticket Breakdown 从原始 items_detail 的 optionPrice 取（按产品代码 + 日期时间配），只给有 orders.money_view 的人。
 * - Item amount：后端对没勾 money_view 的员工去掉了 amount 键 ⇒ 没有这个键就不出这一行。
 * - 票号 / 条码那类回答只显示后 4 位、点 show 看全部；partner 只看后 4 位（同 Ticket Breakdown）。
 * - 手机：第一个产品展开，其余收起；电脑全部展开。全部外来文字按纯文本渲染。
 */

const DASH = "—";

const has = (v: unknown) =>
  v !== null && v !== undefined && !(typeof v === "string" && !v.trim());

/** 门票条码 / 票号是入场凭证：默认只显示后 4 位，点 show 才显示全部。 */
export function Masked({ value }: { value: string }) {
  const [open, setOpen] = useState(false);
  // partner 不给 show（只看后四位）。
  const partner = usePermissions().partnerView;
  if (partner)
    return (
      <span className="font-mono tracking-[0.5px]">••••{value.slice(-4)}</span>
    );
  return open ? (
    <span className="font-mono tracking-[0.5px]">{value}</span>
  ) : (
    <span>
      <span className="font-mono tracking-[0.5px]">••••{value.slice(-4)}</span>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="ml-1.5 cursor-pointer text-[10px] text-[#378ADD] select-none hover:underline night:text-sky-300"
      >
        show
      </button>
    </span>
  );
}

const isTicketCode = (label: string) => /barcode|ticket\s*number/i.test(label);

/** 一个回答的值：票号 / 条码遮住，其余原样。 */
function AnswerValue({ label, value }: { label: string; value: string }) {
  return isTicketCode(label) && value ? (
    <Masked value={String(value)} />
  ) : (
    <>{value}</>
  );
}

function Row({ k, children }: { k: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 border-b-[0.5px] border-black/[.04] py-[5px] text-[13px] last:border-b-0 night:border-white/10">
      <span className="min-w-[130px] flex-shrink-0 self-start text-[12px] text-[#1a1a1a] max-sm:min-w-[110px] night:text-white/35">
        {k}
      </span>
      <span className="flex-1 [overflow-wrap:anywhere] whitespace-pre-line text-[#1a1a1a] night:text-white/90">
        {children}
      </span>
    </div>
  );
}

/** 一行：值空 ⇒ 灰色「—」。 */
function Val({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <Row k={k}>
      {has(v) ? (
        v
      ) : (
        <span className="text-[#1a1a1a] night:text-white/35">{DASH}</span>
      )}
    </Row>
  );
}

function Sec({ children }: { children: ReactNode }) {
  return (
    <div className="mt-3 mb-0.5 text-[11px] font-semibold tracking-[.5px] text-[#6b7280] uppercase night:text-white/45">
      {children}
    </div>
  );
}

type RawItem = {
  productCode?: string;
  startTimeLocal?: string;
  quantities?: { optionLabel?: string; optionPrice?: number; value?: number }[];
};

/** 原始 startTimeLocal「2027-03-17 05:15:00」→「03/17/2027 5:15 AM」，跟 items[] 的 tour_date + tour_time 比。 */
function rawWhen(s: string | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s ?? "");
  if (!m) return "";
  const h = +m[4];
  const hh = h % 12 || 12;
  return `${m[2]}/${m[3]}/${m[1]} ${hh}:${m[5]} ${h < 12 ? "AM" : "PM"}`;
}

/**
 * items[] 每一项配回原始 items_detail 里的那一项（只为取单价）：先按产品代码 + 日期时间，
 * 配不上再按「同一产品代码的第 k 个」。新表一单多行时原始只有卡片那一项 ⇒ 其余项配不上，单价写「—」。
 */
function rawFor(items: RezdyOrderItem[], raw: unknown): (RawItem | null)[] {
  const list = (
    Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : []
  ) as RawItem[];
  const used = new Set<number>();
  return items.map((it) => {
    const when = `${it.tour_date} ${it.tour_time}`;
    let idx = list.findIndex(
      (r, j) =>
        !used.has(j) &&
        r?.productCode === it.code &&
        it.tour_date !== "" &&
        rawWhen(r.startTimeLocal) === when,
    );
    if (idx < 0)
      idx = list.findIndex(
        (r, j) => !used.has(j) && r?.productCode === it.code,
      );
    if (idx < 0) return null;
    used.add(idx);
    return list[idx];
  });
}

export function RezdyDetails({
  items,
  bookingFields,
  itemsDetail,
  prices,
  money,
}: {
  items: RezdyOrderItem[];
  bookingFields: { label: string; value: string }[];
  /** 原始 items_detail，只用来取每张票的单价。 */
  itemsDetail: unknown;
  /** 出每张票的单价（orders.money_view）。 */
  prices: boolean;
  /** 金额写法，同 Price 卡。 */
  money: (v: number | null) => string;
}) {
  // 新后端：items[].options[] 带 unit_price 键 ⇒ 直接读，不再对原始 items_detail。
  const newPrices = items.some((it) =>
    it.options.some((o) => "unit_price" in o),
  );
  const raws = prices && !newPrices ? rawFor(items, itemsDetail) : [];
  const questions = bookingFields.filter((f) => has(f.value));
  return (
    <div data-rezdy-details>
      {questions.length ? (
        <div data-rezdy-booking-questions>
          <Sec>Booking questions</Sec>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-x-6">
            <div className="min-w-0">
              {questions.map((f, j) => (
                <Val
                  key={`${f.label}-${j}`}
                  k={f.label}
                  v={<AnswerValue label={f.label} value={f.value} />}
                />
              ))}
            </div>
          </div>
        </div>
      ) : null}
      {items.map((it, i) => (
        <RezdyItemBlock
          key={i}
          item={it}
          raw={raws[i] ?? null}
          index={i}
          count={items.length}
          prices={
            newPrices ? it.options.some((o) => "unit_price" in o) : prices
          }
          newPrices={newPrices}
          money={money}
        />
      ))}
    </div>
  );
}

function RezdyItemBlock({
  item: it,
  raw,
  index,
  count,
  prices,
  newPrices,
  money,
}: {
  item: RezdyOrderItem;
  raw: RawItem | null;
  index: number;
  count: number;
  /** 出 Unit price 列。 */
  prices: boolean;
  /** 新后端：单价读 options[].unit_price。 */
  newPrices: boolean;
  money: (v: number | null) => string;
}) {
  // 手机：第一个产品展开，其余收起；电脑一直展开（sm 以上不看 open）。
  const [open, setOpen] = useState(index === 0);
  const unitPrice = (label: string, own?: number | null): string => {
    if (newPrices)
      return typeof own === "number" ? money(own) : own === null ? DASH : "";
    const q = (raw?.quantities ?? []).find((x) => x.optionLabel === label);
    return typeof q?.optionPrice === "number" ? money(q.optionPrice) : DASH;
  };
  const showAmount = "amount" in it;
  return (
    <div
      data-rezdy-item={index + 1}
      className="mt-3 border-t border-[#e5e7eb] pt-2.5 night:border-white/10"
    >
      <button
        type="button"
        data-phone-keep
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full flex-wrap items-baseline gap-2 text-left text-[13.5px] font-semibold text-[#1a1a1a] sm:pointer-events-none night:text-white/90"
      >
        <span className="text-[#185FA5] night:text-sky-300">
          Item {index + 1} of {count}
          <span aria-hidden className="ml-1 sm:hidden">
            {open ? "▾" : "▸"}
          </span>
        </span>
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {it.name || DASH}
        </span>
      </button>
      <div className={cn(!open && "max-sm:hidden")} data-rezdy-item-body>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(250px,1fr))] gap-x-6">
          <div className="min-w-0">
            <Sec>Booking</Sec>
            <Val k="Product code" v={it.code} />
            <Val k="Date" v={it.tour_date} />
            <Val k="Tour time" v={it.tour_time} />
            <Val k="Pax" v={it.pax} />
          </div>
          <div className="min-w-0">
            <Sec>Pickup</Sec>
            <Val k="Pickup time" v={it.pickup_time} />
            <Val k="Pickup location" v={it.pickup_location} />
            <Val k="Pickup address" v={it.pickup_address} />
            <Val k="Pickup instructions" v={it.pickup_instructions} />
          </div>
          <div className="min-w-0" data-rezdy-item-tickets>
            <Sec>Tickets</Sec>
            {it.options.length ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[12.5px] tabular-nums">
                  <thead>
                    <tr className="text-left text-[11.5px] text-[#6b7280] night:text-white/45">
                      <th className="px-1.5 py-1 font-semibold">Ticket</th>
                      {prices ? (
                        <th className="px-1.5 py-1 text-right font-semibold">
                          Unit price
                        </th>
                      ) : null}
                      <th className="px-1.5 py-1 text-right font-semibold">
                        Qty
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {it.options.map((o, j) => (
                      <tr
                        key={j}
                        className="border-t-[0.5px] border-black/[.08] text-[#1a1a1a] night:border-white/10 night:text-white/90"
                      >
                        <td className="px-1.5 py-1">{o.label || DASH}</td>
                        {prices ? (
                          <td
                            className="px-1.5 py-1 text-right whitespace-nowrap"
                            data-rezdy-unit-price
                          >
                            {unitPrice(o.label, o.unit_price)}
                          </td>
                        ) : null}
                        <td className="px-1.5 py-1 text-right whitespace-nowrap">
                          × {o.value}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Val k="Tickets" v={null} />
            )}
            {showAmount ? (
              <div data-rezdy-item-amount>
                <Val
                  k="Item amount"
                  v={
                    it.amount === null || it.amount === undefined
                      ? null
                      : money(it.amount)
                  }
                />
              </div>
            ) : null}
          </div>
        </div>
        <Sec>Guests</Sec>
        {it.guest_answers.length ? (
          <div className="overflow-x-auto" data-rezdy-guests>
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="text-left text-[11.5px] text-[#6b7280] night:text-white/45">
                  <th className="w-8 px-1.5 py-1 font-semibold">#</th>
                  <th className="px-1.5 py-1 font-semibold">Answers</th>
                </tr>
              </thead>
              <tbody>
                {it.guest_answers.map((fields, j) => (
                  <tr
                    key={j}
                    className="border-t-[0.5px] border-black/[.08] align-top text-[#1a1a1a] night:border-white/10 night:text-white/90"
                  >
                    <td className="px-1.5 py-1">{j + 1}</td>
                    <td className="px-1.5 py-1 [overflow-wrap:anywhere]">
                      {fields.map((f, fi) => (
                        <span key={fi}>
                          {fi ? " · " : ""}
                          {f.label}:{" "}
                          <AnswerValue label={f.label} value={f.value} />
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Val k="Guests" v={null} />
        )}
      </div>
    </div>
  );
}
