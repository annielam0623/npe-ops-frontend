"use client";

import { useState, type ReactNode } from "react";

import { LA_TIME_ZONE } from "@/lib/la-date";
import { cn } from "@/lib/utils";
import type { TripGuruBlock, TripGuruItem } from "@/types";

/**
 * G405「TripGuru details」（Annie 2026-12-03「TripGuru 样稿动手」，样稿 https://claude.ai/artifact/9DBQ1Mzh6dzmYkeii9VRbs）：
 * TG 订单页一块整行宽，列出 TripGuru 发来的全部信息；取代原来的 Items 卡和 Internal note (TripGuru) 卡。
 * 数据：订单详情顶层 `tripguru`（后端 79a871b2，tg_fields.order_view），后端已按 partner / money_view 去过键。
 *
 * 已定（样稿第 4 节）：
 * - null = TG 没给 ⇒「—」，不当 0；但这个人身份本来就看不到的行不画（同订单页现在：没 money_view 不出 Price 卡、partner 不出 Agent）。
 *   后端口径（orders.py PARTNER_HIDDEN / MONEY_HIDDEN）：partner 和没勾 money_view 的员工都没有 Reseller reference /
 *   Payment collection / TripGuru pricing；没勾 money_view 另外没有 Channel、项目金额、单价；Internal note 只对 partner 藏。
 * - 已经在别的卡里的不再显示：reseller_name（= Operations › Agent）、order_sale_amount（= Price › Sale price）、
 *   各项 commission_amount（Commission 只留在 Price 卡）。reseller_margin_amount 叫「Reseller margin (TripGuru)」，不叫 Commission。
 * - 全部外来文字按纯文本渲染（{text}），代码值（FULL_AGENT、netRate…）照原样。
 * - 手机：第一个项目展开，其余收起（点项目标题行展开）；电脑全部展开。
 */

const DASH = "—";

const has = (v: unknown) =>
  v !== null && v !== undefined && !(typeof v === "string" && !v.trim());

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

/** "2026-12-24" → "Dec 24, 2026"；对不上原样。 */
function ymdLong(ymd: string | null): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd ?? "");
  if (!m) return ymd;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
}

/** ISO UTC（TG 带微秒）→ 洛杉矶时间「Dec 3, 2026, 10:20 AM」；读不出原样。 */
function laTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso.replace(/(\.\d{3})\d+/, "$1"));
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: LA_TIME_ZONE,
  }).format(d);
}

/** starts_local「2026-12-24 2:00 PM」→「2:00 PM (America/Phoenix)」；格式不对原样。 */
function startsText(it: TripGuruItem): string | null {
  if (!it.starts_local) return null;
  const m = /^\d{4}-\d{2}-\d{2} (.+)$/.exec(it.starts_local);
  const time = m ? m[1] : it.starts_local;
  return it.timezone ? `${time} (${it.timezone})` : time;
}

/** 名字 + 代码：「Ken's Tours (KEN_S_TOURS)」；只有一个就那一个。 */
function nameCode(name: string | null, code: string | null): string | null {
  if (name && code) return `${name} (${code})`;
  return name || code;
}

const cap = (s: string | null) =>
  s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

function answers(fields: { label: string; value: string | null }[]): string {
  return fields
    .filter((f) => has(f.value))
    .map((f) => `${f.label}: ${f.value}`)
    .join("; ");
}

export function TripGuruDetails({
  block,
  partner,
  seeMoney,
  money,
}: {
  block: TripGuruBlock;
  partner: boolean;
  /** 看得到价格（orders.money_view）。 */
  seeMoney: boolean;
  /** 金额写法，同 Price 卡（null ⇒「—」）。 */
  money: (v: number | null) => string;
}) {
  const showAgentSide = !partner && seeMoney; // Reseller reference / Payment collection / TripGuru pricing
  const items = block.items ?? [];
  return (
    <div data-tripguru-details>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-x-6">
        <div className="min-w-0">
          <Val k="TripGuru order ID" v={block.order_id} />
          {showAgentSide ? (
            <Val k="Reseller reference" v={block.reseller_reference} />
          ) : null}
          <Val k="Origin" v={block.origin} />
          {seeMoney ? <Val k="Channel" v={block.channel} /> : null}
        </div>
        <div className="min-w-0">
          {showAgentSide ? (
            <Val k="Payment collection" v={block.collection_policy} />
          ) : null}
          <Val k="Created in TripGuru" v={laTime(block.created_at)} />
          <Val k="Updated in TripGuru" v={laTime(block.updated_at)} />
          {partner ? null : (
            <Val k="Internal note" v={block.internal_note} />
          )}
        </div>
      </div>
      {items.length ? (
        items.map((it, i) => (
          <TripGuruItemBlock
            key={it.item_id ?? i}
            item={it}
            index={i}
            count={items.length}
            showAgentSide={showAgentSide}
            seeMoney={seeMoney}
            money={money}
          />
        ))
      ) : (
        <div className="mt-3 border-t border-[#e5e7eb] pt-2.5 night:border-white/10">
          <Val k="Items" v={null} />
        </div>
      )}
    </div>
  );
}

function TripGuruItemBlock({
  item: it,
  index,
  count,
  showAgentSide,
  seeMoney,
  money,
}: {
  item: TripGuruItem;
  index: number;
  count: number;
  showAgentSide: boolean;
  seeMoney: boolean;
  money: (v: number | null) => string;
}) {
  // 手机：第一个项目展开，其余收起；电脑一直展开（sm 以上不看 open）。
  const [open, setOpen] = useState(index === 0);
  const units = it.units
    .filter((u) => has(u.label) || u.quantity !== null)
    .map((u) => `${u.label ?? "Quantity"} × ${u.quantity ?? DASH}`)
    .join(", ");
  const extras = it.extras
    .filter((e) => has(e.name))
    .map((e) => (has(e.quantity) ? `${e.name} × ${e.quantity}` : e.name))
    .join(", ");
  const c = it.commercial;
  const showPriceCol = seeMoney;
  return (
    <div
      data-tripguru-item={index + 1}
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
          {it.product_name ?? DASH}
        </span>
        {it.status ? (
          <span className="inline-block rounded-[10px] bg-[#EAF3DE] px-2 py-0.5 text-[11px] font-normal text-[#3B6D11] night:bg-emerald-400/10 night:text-emerald-300">
            {cap(it.status)}
          </span>
        ) : null}
      </button>
      <div className={cn(!open && "max-sm:hidden")}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-x-6">
          <div className="min-w-0">
            <Sec>Booking</Sec>
            <Val k="Product code" v={it.product_code} />
            <Val k="Option" v={nameCode(it.option_name, it.option_code)} />
            <Val k="Date" v={ymdLong(it.service_date)} />
            <Val k="Starts" v={startsText(it)} />
            <Val k="Quantities" v={units} />
            <Val k="Extras" v={extras} />
            <Val k="Ticket status" v={it.ticket_status} />
          </div>
          <div className="min-w-0">
            <Sec>Pickup</Sec>
            {it.pickup ? (
              <>
                <Val k="Pickup" v={it.pickup.name} />
                <Val k="Address" v={it.pickup.address} />
                <Val k="Instructions" v={it.pickup.instructions} />
                <Val
                  k="Pickup instructions"
                  v={it.pickup.pickup_instructions}
                />
              </>
            ) : (
              <Val k="Pickup" v={null} />
            )}
            <Sec>Booking questions</Sec>
            {it.booking_fields.length ? (
              it.booking_fields.map((f, j) => (
                <Val key={`${f.label}-${j}`} k={f.label} v={f.value} />
              ))
            ) : (
              <Val k="Questions" v={null} />
            )}
          </div>
          {showPriceCol ? (
            <div className="min-w-0" data-tripguru-item-price>
              <Sec>Price (TripGuru)</Sec>
              <Val
                k="Item sale amount"
                v={it.sale_amount === null ? null : money(it.sale_amount)}
              />
              {it.unit_items.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-[12.5px] tabular-nums">
                    <thead>
                      <tr className="text-left text-[11.5px] text-[#6b7280] night:text-white/45">
                        <th className="px-1.5 py-1 font-semibold">Unit</th>
                        <th className="px-1.5 py-1 font-semibold">Code</th>
                        <th className="px-1.5 py-1 font-semibold">
                          Unit price
                        </th>
                        <th className="px-1.5 py-1 font-semibold">Sale</th>
                      </tr>
                    </thead>
                    <tbody>
                      {it.unit_items.map((u, j) => (
                        <tr
                          key={j}
                          className="border-t-[0.5px] border-black/[.08] text-[#1a1a1a] night:border-white/10 night:text-white/90"
                        >
                          <td className="px-1.5 py-1">{u.name ?? DASH}</td>
                          <td className="px-1.5 py-1">{u.code ?? DASH}</td>
                          <td className="px-1.5 py-1">
                            {money(u.unit_amount)}
                          </td>
                          <td className="px-1.5 py-1">
                            {money(u.sale_amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {showAgentSide ? (
                c ? (
                  <>
                    <Val k="Pricing model" v={c.pricing_model} />
                    <Val
                      k="Contract sale"
                      v={
                        c.contract_sale_amount === null
                          ? null
                          : money(c.contract_sale_amount)
                      }
                    />
                    <Val
                      k="Supplier net"
                      v={
                        c.supplier_net_amount === null
                          ? null
                          : money(c.supplier_net_amount)
                      }
                    />
                    <Val
                      k="Reseller margin (TripGuru)"
                      v={
                        c.reseller_margin_amount === null
                          ? null
                          : money(c.reseller_margin_amount)
                      }
                    />
                    <Val
                      k="Catalog retail"
                      v={
                        c.catalog_retail_amount === null
                          ? null
                          : money(c.catalog_retail_amount)
                      }
                    />
                  </>
                ) : (
                  <Val k="TripGuru pricing" v={null} />
                )
              ) : null}
            </div>
          ) : null}
        </div>
        <Sec>Guests</Sec>
        {it.participants.length ? (
          <div className="overflow-x-auto" data-tripguru-guests>
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="text-left text-[11.5px] text-[#6b7280] night:text-white/45">
                  <th className="px-1.5 py-1 font-semibold">#</th>
                  <th className="px-1.5 py-1 font-semibold">First name</th>
                  <th className="px-1.5 py-1 font-semibold">Last name</th>
                  <th className="px-1.5 py-1 font-semibold">Email</th>
                  <th className="px-1.5 py-1 font-semibold">Phone</th>
                  <th className="px-1.5 py-1 font-semibold">Answers</th>
                </tr>
              </thead>
              <tbody>
                {it.participants.map((p, j) => (
                  <tr
                    key={j}
                    className="border-t-[0.5px] border-black/[.08] align-top text-[#1a1a1a] night:border-white/10 night:text-white/90"
                  >
                    <td className="px-1.5 py-1">{j + 1}</td>
                    <td className="px-1.5 py-1">{p.first_name ?? DASH}</td>
                    <td className="px-1.5 py-1">{p.last_name ?? DASH}</td>
                    <td className="px-1.5 py-1 [overflow-wrap:anywhere]">
                      {p.email ?? DASH}
                    </td>
                    <td className="px-1.5 py-1 whitespace-nowrap">
                      {p.phone ?? DASH}
                    </td>
                    <td className="px-1.5 py-1">
                      {answers(p.booking_fields) || DASH}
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
