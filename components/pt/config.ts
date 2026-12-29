import { DEEP_PILL } from "@/components/ui/buttons";
import type {
  PtCity,
  PtPhotoLink,
  PtQuote,
  PtQuoteHotel,
  PtQuoteOption,
  PtQuoteVehicle,
  PtTexts,
} from "@/types/pt";

/*
 * G83 Private Tour 报价的共用小件。preview：https://claude.ai/artifact/D3zQ1CCw3SkcGGYm3Xhcmu
 * （Annie 批的版本 1797146135-4232，「可以，G83 明天照这个做」2026-12-12）。
 */

export const FIELD =
  "w-full rounded-[8px] border border-white/15 bg-[#081624] px-2.5 py-[7px] text-[13px] font-normal text-[#e6edf5] outline-none focus:border-white/35 disabled:opacity-60";
/** Hotels「Fill from screenshot」填过、还没 Save 的格子：浅蓝边（preview ThcgD1wWrdyoJyvRajMZ2Z (d)）。 */
export const FILLED_FIELD = FIELD.replace(
  "border-white/15",
  "border-[#7dd3fc]/60",
);
export const LABEL =
  "flex flex-col gap-[5px] text-[11.5px] font-semibold text-white/72";
export const PLAIN_BUTTON =
  "rounded-[9px] border border-white/15 px-3 py-[7px] text-[13px] font-semibold whitespace-nowrap text-white/85 hover:bg-white/[.07] disabled:cursor-not-allowed disabled:opacity-50 " +
  DEEP_PILL;
export const SMALL_BUTTON =
  "rounded-[8px] border border-white/15 px-2.5 py-1 text-[12px] font-semibold whitespace-nowrap text-white/85 hover:bg-white/[.07] disabled:cursor-not-allowed disabled:opacity-50 " +
  DEEP_PILL;
/** 先加在页面上、还要按 Save 才存的「+ Add …」：灰绿（Annie 2026-10-30）。 */
export const ADD_SMALL_BUTTON =
  "rounded-[8px] border border-[#6b8e74] bg-[#6b8e74] px-2.5 py-1 text-[12px] font-semibold whitespace-nowrap text-white hover:bg-[#5d7d66] disabled:cursor-not-allowed disabled:opacity-50";
/** 提交键（Save draft / Generate quote / Save / New quote）：蓝色（Annie 2026-10-11）。 */
export const BLUE_BUTTON =
  "rounded-[9px] border border-[#3b82f6] bg-[#3b82f6] px-3 py-[7px] text-[13px] font-semibold whitespace-nowrap text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-50";
export const BLUE_SMALL_BUTTON =
  "rounded-[8px] border border-[#3b82f6] bg-[#3b82f6] px-2.5 py-1 text-[12px] font-semibold whitespace-nowrap text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-50";
export const LINK = "font-semibold text-[#7dd3fc] hover:text-white";

/** 报价里的 key：[A-Za-z0-9_-]{1,20}，同一张报价里不重复。 */
export function newKey(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let n = 1; n < 10000; n++) {
    const k = `${prefix}${n}`;
    if (!used.has(k)) return k;
  }
  return `${prefix}${Date.now().toString(36)}`.slice(0, 20);
}

/** 价格格子 key = 方案|酒店|车型；方案没有酒店写 -。 */
export function cellKey(
  o: Pick<PtQuoteOption, "key">,
  h: Pick<PtQuoteHotel, "key"> | null,
  v: Pick<PtQuoteVehicle, "key">,
): string {
  return `${o.key}|${h ? h.key : "-"}|${v.key}`;
}

/** 同后端 option_label：「Option 1B」；数字去前导 0（01 → 1）。 */
export function optionLabel(o: Pick<PtQuoteOption, "code" | "title">): string {
  let code = (o.code || "").trim();
  if (/^\d+$/.test(code)) code = String(Number(code));
  return code ? `Option ${code}` : o.title || "Option";
}

export function vehicleLabel(
  v: Pick<PtQuoteVehicle, "seats" | "name">,
): string {
  return v.seats ? `${v.seats}-seat` : v.name || "Vehicle";
}

export interface PriceRow {
  option: PtQuoteOption;
  hotel: PtQuoteHotel | null;
  label: string;
}

/** 价格表的行：每个方案 × 每家酒店（没有酒店的方案一行）。 */
export function priceRows(options: PtQuoteOption[]): PriceRow[] {
  const rows: PriceRow[] = [];
  for (const o of options) {
    const hotels = o.hotels.length ? o.hotels : [null];
    for (const h of hotels) {
      rows.push({
        option: o,
        hotel: h,
        label: h ? `${optionLabel(o)} – ${h.name || "hotel"}` : optionLabel(o),
      });
    }
  }
  return rows;
}

/** 页面上价格是美元文字（"630"）；存的是整数分。不合法 ⇒ undefined。 */
export function dollarsToCents(s: string): number | null | undefined {
  const t = s.trim().replace(/[$,]/g, "");
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return undefined;
  return Math.round(Number(t) * 100);
}

export function centsToDollars(c: number | null | undefined): string {
  if (c == null) return "";
  return c % 100 ? (c / 100).toFixed(2) : String(c / 100);
}

export function money(c: number): string {
  const whole = Math.floor(c / 100).toLocaleString("en-US");
  return c % 100
    ? `$${whole}.${String(c % 100).padStart(2, "0")}`
    : `$${whole}`;
}

/** 照片按勾的顺序：4 张 = 1 大 3 小，5 张 = 2 大 3 小（PDF 的两种版式）。 */
export function splitPhotos(picked: number[]): {
  hero: number[];
  small: number[];
} {
  if (picked.length >= 5)
    return { hero: picked.slice(0, 2), small: picked.slice(2, 5) };
  return { hero: picked.slice(0, 1), small: picked.slice(1) };
}

export function joinPhotos(
  o: Pick<PtQuoteOption, "hero_photo_ids" | "small_photo_ids">,
): number[] {
  return [...o.hero_photo_ids, ...o.small_photo_ids];
}

/** 素材的照片：封面在前。 */
export function photoIdsOf(photos: PtPhotoLink[] | undefined): number[] {
  if (!photos?.length) return [];
  const cover = photos.filter((p) => p.is_cover);
  const rest = photos.filter((p) => !p.is_cover);
  return [...cover, ...rest].map((p) => p.photo_id);
}

export function cityName(
  cities: PtCity[],
  id: number | null | undefined,
): string {
  if (id == null) return "—";
  const c = cities.find((x) => x.id === id);
  if (!c) return "—";
  return c.state ? `${c.name}, ${c.state}` : c.name;
}

/** 「Dec 12, 9:41 PM」（洛杉矶时间）。 */
export function shortStamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Los_Angeles",
  });
}

export function shortDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "America/Los_Angeles",
  });
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function parseDay(
  s: string | null | undefined,
): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** 「Jan 8–9, 2027」。 */
export function tripDates(start: string | null, end: string | null): string {
  const a = parseDay(start);
  const b = parseDay(end);
  if (!a) return "—";
  if (!b || (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]))
    return `${MONTHS[a[1] - 1]} ${a[2]}, ${a[0]}`;
  if (a[0] === b[0] && a[1] === b[1])
    return `${MONTHS[a[1] - 1]} ${a[2]}–${b[2]}, ${a[0]}`;
  if (a[0] === b[0])
    return `${MONTHS[a[1] - 1]} ${a[2]} – ${MONTHS[b[1] - 1]} ${b[2]}, ${a[0]}`;
  return `${MONTHS[a[1] - 1]} ${a[2]}, ${a[0]} – ${MONTHS[b[1] - 1]} ${b[2]}, ${b[0]}`;
}

const FULL_MONTHS = [
  "JANUARY",
  "FEBRUARY",
  "MARCH",
  "APRIL",
  "MAY",
  "JUNE",
  "JULY",
  "AUGUST",
  "SEPTEMBER",
  "OCTOBER",
  "NOVEMBER",
  "DECEMBER",
];

/** 「Prints as: JANUARY 8–9, 2027 | 2 DAYS · 1 NIGHT | 15 GUESTS」（同后端 build_snapshot 的写法）。 */
export function printsAs(trip: PtQuote["trip"]): string | null {
  const a = parseDay(trip.start_date);
  const b = parseDay(trip.end_date);
  if (!a || !b || !trip.guests) return null;
  const da = Date.UTC(a[0], a[1] - 1, a[2]);
  const db = Date.UTC(b[0], b[1] - 1, b[2]);
  if (db < da) return null;
  const days = Math.round((db - da) / 86400000) + 1;
  const nights = days - 1;
  let dates: string;
  if (da === db) dates = `${FULL_MONTHS[a[1] - 1]} ${a[2]}, ${a[0]}`;
  else if (a[0] === b[0] && a[1] === b[1])
    dates = `${FULL_MONTHS[a[1] - 1]} ${a[2]}–${b[2]}, ${a[0]}`;
  else if (a[0] === b[0])
    dates = `${FULL_MONTHS[a[1] - 1]} ${a[2]} – ${FULL_MONTHS[b[1] - 1]} ${b[2]}, ${a[0]}`;
  else
    dates = `${FULL_MONTHS[a[1] - 1]} ${a[2]}, ${a[0]} – ${FULL_MONTHS[b[1] - 1]} ${b[2]}, ${b[0]}`;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "S"}`;
  const len =
    plural(days, "DAY") + (nights ? ` · ${plural(nights, "NIGHT")}` : "");
  const basis = trip.room_basis?.trim();
  return `${dates} | ${len} | ${plural(trip.guests, "GUEST")}${
    basis
      ? ` · Based on ${trip.guests} guests with ${basis.charAt(0).toLowerCase()}${basis.slice(1)}.`
      : ""
  }`;
}

export const TEXT_FIELDS: { key: keyof PtTexts & string; label: string }[] = [
  { key: "inclusions", label: "Package inclusions" },
  { key: "not_included", label: "Not included" },
  { key: "pricing_notes", label: "Pricing notes" },
  { key: "terms", label: "Terms" },
];

export const PT_HOME = "/quotation";
export const PT_LIBRARY = "/quotation/private-tour/library";
export const ptQuoteHref = (id: number) => `/quotation/private-tour/${id}`;
