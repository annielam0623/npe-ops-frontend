import type { ManifestAffiliate, ManifestView as ManifestData } from "@/types";

import { hotelMarks, sectionColor } from "./hotel-marks";

const TH =
  "border-b border-[#d1d5db] px-1.5 py-px text-left text-[10px] font-semibold text-[#9ca3af]";
const TD =
  "border-b border-[#e5e7eb] px-1.5 py-px align-middle text-[11px] text-[#6b7280]";

/**
 * Affiliate：被转单（Farm out）的客人，整个团一栏，放在所有车和 Not on a bus 之后（Annie 2026-10-18）。
 * 样子照 preview 第 6 版：只占整页一半、靠左，比主表小一号、灰色、行距紧；五列（订单号、接客时间、酒店、姓名、人数）；
 * 有 Affiliate 自己的小计行，没有任何总和（不和我们车上的人相加）；没有小字。
 * ⛔ 不出现合作公司名：栏标题只写 Affiliate，接口本来就不带 partner_name，这里也不渲染产品分节标题。
 * Hotel 格隔组标色同车上的表（每节各自数、只给 tour 节、颜色 = 节颜色）：打印页这一栏也标（Annie 2026-11-05
 * 「要打印，所有设置了的颜色都要打印，不要替staff做主」），屏幕上跟着标，两边一样。
 * 12-18 去掉过一次；12-21 Annie「恢复以前的按照pick up time和酒店名字排列，然后颜色区分酒店」恢复。
 * 12-18 藏列同后端打印的 Affiliate（affiliate_columns，Annie「隐藏了pick up time的话，打印版也要保持一致」）：
 * 车上的表藏了 order_number / pickup_time / pickup_location / pax 的，这里也不出（含没存的暂存值）；Name 一格总是出。
 */
/** 能藏的列（键同 bus_hidden_columns）；Name 不在这里，总是出。 */
const HIDEABLE = ["order_number", "pickup_time", "pickup_location", "pax"];

export function AffiliateCard({
  affiliate,
  data,
  hidden = [],
}: {
  affiliate: ManifestAffiliate;
  data: ManifestData;
  /** 屏幕上这个团藏的列（同车上的表：没存的暂存值优先）。 */
  hidden?: readonly string[];
}) {
  const rows = affiliate.sections.flatMap((s) => {
    const marks = s.kind === "tour" ? hotelMarks(s.guests) : [];
    const color = sectionColor(data, s);
    return s.guests.map((g, i) => ({ g, mark: marks[i] ? color : null }));
  });
  const guests = rows.map((r) => r.g);
  if (guests.length === 0) return null;
  const show = (key: string) =>
    !HIDEABLE.includes(key) || !hidden.includes(key);
  const cols = [
    "order_number",
    "pickup_time",
    "pickup_location",
    "name",
    "pax",
  ].filter(show);
  const pax = show("pax");
  return (
    <section
      aria-label="Affiliate"
      data-affiliate
      className="mb-[22px] w-1/2 min-w-[440px] overflow-hidden rounded-[10px] bg-[#f3f4f6] px-2.5 pt-1.5 pb-2 font-[Arial,'Helvetica_Neue',Helvetica,sans-serif] text-[#6b7280] max-[900px]:w-full"
    >
      <div className="flex items-baseline gap-2.5 border-b border-[#d1d5db] px-1 py-0.5">
        <b className="text-[13px] font-bold text-[#6b7280]">Affiliate</b>
        <span
          data-affiliate-pax
          className="ml-auto text-[12px] font-semibold text-[#6b7280]"
        >
          {affiliate.totals.pax} pax
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="mt-0.5 w-full border-collapse">
          <thead>
            <tr>
              {show("order_number") ? (
                <th className={TH}>Order Number</th>
              ) : null}
              {show("pickup_time") ? (
                <th className={TH}>Pick-up Time</th>
              ) : null}
              {show("pickup_location") ? (
                <th className={TH}>Pick-up Location</th>
              ) : null}
              <th className={TH}>Name</th>
              {pax ? <th className={`${TH} text-center`}>#</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ g, mark }) => (
              <tr key={g.id} data-affiliate-guest={g.order_number}>
                {show("order_number") ? (
                  <td
                    className={`${TD} font-['Courier_New',monospace] whitespace-nowrap`}
                  >
                    {g.order_number}
                  </td>
                ) : null}
                {show("pickup_time") ? (
                  <td className={`${TD} whitespace-nowrap`}>{g.pickup_time}</td>
                ) : null}
                {show("pickup_location") ? (
                  <td
                    className={TD}
                    data-hotel-mark={mark ? true : undefined}
                    style={mark ? { background: mark } : undefined}
                  >
                    {g.pickup_location}
                  </td>
                ) : null}
                <td className={TD}>
                  {[g.first_name, g.last_name].filter(Boolean).join(" ") ||
                    g.name}
                </td>
                {pax ? (
                  <td className={`${TD} text-center font-semibold`}>{g.pax}</td>
                ) : null}
              </tr>
            ))}
            <tr data-affiliate-total>
              <td
                colSpan={pax ? cols.length - 1 : cols.length}
                className={`${TD} border-b-0 font-semibold`}
              >
                Affiliate total
                {pax ? null : <> {affiliate.totals.pax}</>}
              </td>
              {pax ? (
                <td className={`${TD} border-b-0 text-center font-semibold`}>
                  {affiliate.totals.pax}
                </td>
              ) : null}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
