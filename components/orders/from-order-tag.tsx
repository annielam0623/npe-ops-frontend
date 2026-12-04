/**
 * tg-pack-full（Annie 2026-12-03「TG这里应该标注mirror Rzdy的哪个订单号」「所有的查询和修改都走rezdy的张单的路径」；
 * 样稿 9DBQ1Mzh6dzmYkeii9VRbs 2.5）：TripGuru 订单页上只有一张 counted_as 时，Activity / Chat history / ★ Notes /
 * Order lifecycle / Day of tour 读的是那张 Rezdy 单（后端改读），卡标题右边灰色小字「from CHDxxx」。只是说明，点不了。
 */
export function FromOrderTag({ orderNumber }: { orderNumber: string }) {
  return (
    <span
      data-from-order={orderNumber}
      className="ml-2 text-[10.5px] font-medium tracking-normal text-[#6b7280] normal-case night:text-white/45"
    >
      from {orderNumber}
    </span>
  );
}

/** 只有一张 counted_as 的 TripGuru 单 ⇒ 那张 Rezdy 单号；否则 null（几张时后端不改读，不标）。 */
export function routedFrom(order: {
  source: string;
  counted_as?: string[];
}): string | null {
  return order.source === "tripguru" && order.counted_as?.length === 1
    ? order.counted_as[0]
    : null;
}
