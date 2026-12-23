"use client";

import { useState } from "react";

import {
  type ProductGroup,
  shortDayLabel,
  type SpecialDay,
  type SpecialDayRowConflict,
} from "@/lib/special-days-api";
import { cn } from "@/lib/utils";

/**
 * G430 Main manifest 当天的 Special days 黄框（Annie 2026-12-10「430动手」，preview v2 第 4 节
 * https://claude.ai/artifact/XpB7F4oy24PP4mDJCSwFWz ）。后端每个标签都给当天全部的 special_days[]（启用的、类别也启用），
 * 前端按 product_group 分：Bus Tour 标签只出 tour 类、Tickets 标签只出 ticket 类、Admin fee 不出。
 * 一天几条就几行；Guest message 默认收起，点「Guest text」展开。手机上一行，点开看全（同 PhoneOneLine 的意思）。
 */
export function SpecialDaysAlert({
  items,
  tab,
  className,
}: {
  items: SpecialDay[] | undefined;
  tab: string;
  className?: string;
}) {
  const group: ProductGroup | null =
    tab === "bus" ? "tour" : tab === "tickets" ? "ticket" : null;
  const mine = group
    ? (items ?? []).filter(
        (d) => d.product_group === group && d.is_active !== false,
      )
    : [];
  if (!mine.length) return null;
  return (
    <div
      className={cn("flex flex-col gap-1.5", className)}
      data-special-days-alert={group}
    >
      {mine.map((d) => (
        <SpecialDayLine key={d.id} item={d} />
      ))}
    </div>
  );
}

function SpecialDayLine({ item }: { item: SpecialDay }) {
  const [open, setOpen] = useState(false);
  const body = item.body.trim();
  // 按车组存的写车组名（Page › LOWER）；旧的按产品存的照旧写产品名（Special days 按车组，Annie 2026-12-23）。
  const products = item.bus_groups?.length
    ? item.bus_groups.map((g) => g.label).join(", ")
    : item.products.map((p) => p.name || p.product_code).join(", ");
  return (
    <div
      role="status"
      data-special-day={item.id}
      className="flex items-start gap-2 rounded-[8px] border border-[#f1d58a] bg-[#fff8e1] px-2.5 py-1.5 text-[12.5px] leading-[1.5] text-[#5c4400] night:border-amber-400/30 night:bg-amber-400/10 night:text-amber-100"
    >
      <span aria-hidden>📆</span>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "min-w-0 flex-1 cursor-pointer text-left",
          !open && "max-sm:truncate max-sm:whitespace-nowrap",
        )}
      >
        <b>Special day · {item.category_label}</b>
        {item.title ? ` — ${item.title}` : ""}
        {products ? ` · ${products}` : ""}
        {item.allowed_lunch?.length ? (
          <>
            {" · Lunch offered: "}
            <b data-special-day-lunch>
              {item.allowed_lunch.map(mealName).join(", ")}
            </b>
          </>
        ) : null}
        {body ? (
          <span className="ml-1.5 whitespace-nowrap underline underline-offset-2 max-sm:hidden">
            Guest text {open ? "▴" : "▾"}
          </span>
        ) : null}
        {open && body ? (
          <span
            data-special-day-body
            className="mt-0.5 block whitespace-pre-line text-[#6b5200] night:text-amber-100/80"
          >
            “{body}”
          </span>
        ) : null}
      </button>
    </div>
  );
}

/** 餐的 key → 名字（Main manifest 接口不带 lunch_kinds：首字母大写，同后端 turkey / veggie / beef 的 label）。 */
export function mealName(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** 冲突行 Special requirements 下面的红字：「Beef is not offered on Dec 24 (Special days) — check with the guest」。 */
export function specialDayConflictNote(
  conflict: SpecialDayRowConflict,
  day: string,
): string {
  const names = conflict.not_offered.map(mealName);
  const what =
    names.length > 1
      ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} are`
      : `${names[0] ?? "This lunch"} is`;
  return `${what} not offered on ${shortDayLabel(day)} (Special days) — check with the guest`;
}
