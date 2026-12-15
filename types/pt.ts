/**
 * G83 Private Tour 报价（后端 W1 [a14943]，接口文档 confirm 仓库 docs/interfaces/g83-private-tour-api.md）。
 * 金额：报价里的每人价是整数「分」；酒店房价 rate_per_night 读回来是文字 "189.50"。
 */

export type PtKind = "cities" | "attractions" | "hotels" | "days" | "vehicles";

export interface PtPhotoLink {
  photo_id: number;
  is_cover: boolean;
  width?: number;
  height?: number;
  caption?: string;
  is_active?: boolean;
}

interface PtLibraryBase {
  id: number;
  sort_order: number;
  is_active: boolean;
  updated_at: string | null;
}

export interface PtCity extends PtLibraryBase {
  name: string;
  state: string;
}

export interface PtAttraction extends PtLibraryBase {
  name: string;
  heading: string;
  description: string;
  city_id: number | null;
  product_code: string | null;
  photos: PtPhotoLink[];
}

export interface PtHotel extends PtLibraryBase {
  name: string;
  address: string;
  city_id: number | null;
  heading: string;
  description: string;
  breakfast_included: boolean;
  rate_per_night: string | null;
  rate_note: string;
  photos: PtPhotoLink[];
}

/**
 * POST /api/pt/library/hotels/extract 的回答（后端 pt_hotel_extract.to_form）。
 * 读不出的：文字 ""，city_id / breakfast_included null ⇒ 前端不填、不清掉已有的。
 * 房价不读（Annie 2026-12-14）：rate_per_night / rate_note 可有可无，回了前端也不用。
 */
export interface PtHotelExtract {
  fields: {
    name: string;
    address: string;
    city_id: number | null;
    heading: string;
    description: string;
    breakfast_included: boolean | null;
    /** 旧后端还会回；前端一律不用。 */
    rate_per_night?: string | null;
    rate_note?: string;
  };
  /** 「Kanab, UT」：城市、州（读到的才有），都没读到 = ""。 */
  city_read: string;
  city_matched: boolean;
}

export interface PtDay extends PtLibraryBase {
  title: string;
  body: string;
  attraction_ids: number[];
  overnight_city_id: number | null;
  product_code: string | null;
}

export interface PtVehicle extends PtLibraryBase {
  name: string;
  seats: number;
  intro: string;
  /** 一行一条的文字（报价里抄成数组）。 */
  tech_lines: string;
  amenity_lines: string;
  photos: PtPhotoLink[];
}

export interface PtLibraryMap {
  cities: PtCity;
  attractions: PtAttraction;
  hotels: PtHotel;
  days: PtDay;
  vehicles: PtVehicle;
}

export interface PtPhoto {
  id: number;
  sha256: string;
  mime: string;
  width: number;
  height: number;
  size_bytes: number;
  caption: string;
  is_active: boolean;
  created_at: string;
  existing?: boolean;
}

export interface PtProduct {
  product_code: string;
  product_name: string;
  internal_name: string;
}

export interface PtTexts {
  vehicles_intro: string;
  budget_summary: string;
  inclusions: string;
  not_included: string;
  pricing_notes: string;
  terms: string;
  /** null = 用默认（14）。 */
  valid_days: number | null;
}

export interface PtMeta {
  layouts: { key: string; name: string }[];
  default_layout: string;
  option_inclusions: string[];
  default_texts: PtTexts;
}

export interface PtTerm {
  key: string;
  kind: "number" | "text";
  label: string;
  value: string;
  sort_order: number;
}

export interface PtQuoteDay {
  library_id: number | null;
  title: string;
  body: string;
  overnight_city_id: number | null;
}

export interface PtQuoteBlock {
  library_id: number | null;
  heading: string;
  body: string;
  after_day: number | null;
}

export interface PtQuoteHotel {
  key: string;
  library_id: number | null;
  name: string;
  heading: string;
  description: string;
  breakfast_included: boolean;
  photo_ids: number[];
}

export interface PtQuoteOption {
  key: string;
  code: string;
  title: string;
  days: PtQuoteDay[];
  blocks: PtQuoteBlock[];
  hotels: PtQuoteHotel[];
  hero_photo_ids: number[];
  small_photo_ids: number[];
  hotel_note: string;
  budget_option: string;
  inclusions: string[];
}

export interface PtQuoteVehicle {
  key: string;
  library_id: number | null;
  name: string;
  seats: number | null;
  intro: string;
  tech_lines: string[];
  amenity_lines: string[];
  photo_ids: number[];
}

export interface PtClient {
  name: string;
  phone: string;
  email: string;
}

export interface PtTrip {
  start_date: string | null;
  end_date: string | null;
  guests: number | null;
  room_basis: string;
}

export interface PtHistoryEntry {
  action: string;
  entity_label: string;
  actor: string;
  actor_name: string;
  created_at: string | null;
}

export interface PtQuote {
  id: number;
  status: "draft" | "generated";
  quote_no: string | null;
  item_id: number;
  item_no: string;
  item_status: string;
  revised_from: number | null;
  layout: string;
  client: PtClient;
  trip: PtTrip;
  options: PtQuoteOption[];
  vehicles: PtQuoteVehicle[];
  /** 「方案key|酒店key|车型key」→ 每人价（分）；方案没有酒店时酒店 key 写 "-"。 */
  prices: Record<string, number | null>;
  texts: PtTexts;
  internal_note: string;
  created_at: string;
  updated_at: string;
  generated_at: string | null;
  created_by_name: string;
  generated_by_name: string;
  history?: PtHistoryEntry[];
}

/** PUT 只发要改的几块。 */
export type PtQuotePatch = Partial<
  Pick<
    PtQuote,
    | "client"
    | "trip"
    | "options"
    | "vehicles"
    | "prices"
    | "texts"
    | "layout"
    | "internal_note"
  >
>;

export interface PtQuoteSummary {
  id: number;
  quote_no: string | null;
  status: "draft" | "generated";
  item_id: number;
  item_no: string;
  item_status: string;
  revised_from: number | null;
  client_name: string | null;
  start_date: string | null;
  end_date: string | null;
  options_n: number;
  /** [a14943] 12-14 答应加（v203 主包之后单独推）；旧后端没有时不显示。 */
  guests?: number | null;
  /** 方案 code 原样（"01"），显示时去前导 0 同 PDF。 */
  option_codes?: string[];
  created_at: string;
  updated_at: string;
  generated_at: string | null;
  created_by_name: string;
}
