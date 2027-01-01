import { apiFetch } from "@/lib/api-client";
import { describeError } from "@/lib/api-errors";
import { ApiError, type ApiFetchOptions } from "@/types";

/**
 * 外勤手机页（/field/guide，以后还有司机页）的接口。后端 `app/routers/field.py`：
 *  - 读：`GET /guide/api/day?date=YYYY-MM-DD`（形状见后端 docs/interfaces/field-day-api-2026-12-31.md）；
 *  - 写：照旧页的 `/guide/api/*`，经 next.config.ts 的 fallback 转给后端。
 * 认人靠短信链接种的 `npe_field` cookie，或者导游自己的密码登录；没有后台账号也能用。
 * `base` 传 "/guide/api" 或 "/driver/api"：两页的写接口同一套，只有前缀不同。
 */
export const GUIDE_API = "/guide/api";

export type Boarding = "boarded" | "no_show" | null;

/** 这位客人的一个自费键；pax = null 表示还没登记。 */
export interface FieldAddOn {
  addon_id: number;
  label: string;
  pax: number | null;
  supplier_conf: string | null;
  /** 已 Paid ⇒ 键灰掉。 */
  paid: boolean;
}

export interface FieldGuest {
  id: number;
  /** 按团关掉的项由后端清空：名字、单号可能是 ""。 */
  guide_name: string;
  order_number: string;
  short_tag: string;
  pax: number;
  /** 这一行占几个人头（往返的回程行 = 0）。On board / no show 按它算。 */
  seat_pax: number;
  /** false ⇒ Call / WhatsApp 都不出。 */
  has_phone: boolean;
  /** false ⇒ 号码不能直接拨，Call 灰掉。 */
  has_call: boolean;
  /** false ⇒ 不出 WhatsApp 键。 */
  has_wa: boolean;
  /** `tel:…` / `https://wa.me/…`。预览里一律是空的：出不出键只看上面三个。 */
  call_url: string;
  wa_url: string;
  boarding: Boarding;
  relay_status: "picked_up" | "no_show" | null;
  /** 酒店只给 relay 没接到的（一键 Boarded 的确认框用），别的客人是空的；普通司机页照旧都给。 */
  pickup_location?: string | null;
  lunch: { has_lunch: boolean; beef: number; turkey: number; veggie: number };
  guide_lunch: { text: string; bad: boolean; why: string } | null;
  /** 「Changed by Maria at 9:44 AM · was 1 B 2 T」；没改过 = ""。 */
  guide_changed: string;
  can_change_lunch: boolean;
  lunch_no_show: boolean;
  /** 出哪些自费键、什么顺序，都照这个；空 = 不出。 */
  add_ons: FieldAddOn[];
}

export interface FieldBlock {
  kind: string;
  label: string;
  section: string;
  time: string;
  hotel: string;
  product: string;
  pax: number;
  bookings: number;
  guests: FieldGuest[];
}

export interface FieldManifest {
  summary: {
    pax: number;
    pickups: number;
    first: string | null;
    last: string | null;
    picked_up: number;
    no_show: number;
  };
  /** 摘要卡写不写站数和时间段。 */
  show_stops: boolean;
  lunch_total: number | null;
  /** 空 = 一个餐格子都不出。 */
  lunch_bar: { label: string; n: number }[];
  lunch_mismatch: number;
  not_split: boolean;
  unplaced: number;
  blocks: FieldBlock[];
}

export interface FieldRestaurant {
  name: string;
  address: string;
  /** 预览里一律是空的：出不出 Call 看 has_phone。 */
  phone: string;
  has_phone: boolean;
  can_send: boolean;
  /** 没电话、不能发、也没有地址。 */
  no_contact: boolean;
  send: { state: "send" | "sent" | "update"; label: string };
}

export type MealKey = "turkey" | "veggie" | "beef";
export type LunchCount = Record<MealKey | "total", number>;

/** 车上要算餐的司机导游；meal null = 没选。 */
export interface CrewPerson {
  name: string;
  role: "guide" | "driver" | "driver_guide" | "other";
  role_label: string;
  meal: MealKey | null;
}

interface CrewSaved {
  by: string;
  /** 直接能写：「5:18 AM」。 */
  at_label: string;
  guests: LunchCount;
  /** null = 在旧页上确认的，那时不报司机导游的餐。 */
  staff: CrewPerson[] | null;
}

/**
 * 一台车的午餐确认，形状见后端 docs/interfaces/crew-meal-2026-12-31.md。
 * state：open 还没确认 / confirmed / changed 确认后餐、No show 或者车上的司机导游变了 / locked 过了 5:40 AM / office 办公室改过或填过。
 * 锁没锁、晚没晚都由后端按拉斯维加斯时间判。
 */
export interface FieldLunchCheck {
  can_confirm: boolean;
  /** 「Confirmed by Maria at 5:18 AM」；没确认 = ""。 */
  confirmed_label: string;
  state: "open" | "confirmed" | "changed" | "locked" | "office";
  locked: boolean;
  after_cutoff: boolean;
  /** 「5:40 AM」。 */
  cutoff_label: string;
  crew_confirm: {
    guide: (CrewSaved & { late: boolean }) | null;
    office: CrewSaved | null;
    /** 该用的那份：办公室的优先。锁住以后页面只写它。 */
    final: Pick<CrewSaved, "guests" | "staff"> | null;
  };
  guests_now: LunchCount;
  /** 锁了以后才标 No show 的人数；锁住的份数不变。 */
  no_shows_after_lock: number;
  staff: CrewPerson[];
  /** 这个团能选的餐，照这个先后出键。 */
  meal_options: { key: MealKey; label: string }[];
}

export interface FieldCommission {
  buttons: { addon_id: number; label: string }[];
  can_edit: boolean;
}

export interface FieldRelayNoShow {
  id: number;
  guide_name: string;
  pax: number;
  pickup_location: string;
  phone: string;
}

export interface FieldRun {
  id: number;
  tour: string;
  van: string;
  bus_label: string;
  /** null = 名单还没传。 */
  manifest: FieldManifest | null;
  relay_no_show: FieldRelayNoShow[];
  restaurant: FieldRestaurant | null;
  lunch_check: FieldLunchCheck | null;
  commission: FieldCommission | null;
  /** Content Studio「Driver & Guide」按团关掉的项：name / order / lunch。 */
  dg_hidden: string[];
}

export interface GuideDay {
  name: string;
  role_label: string;
  view_date: string;
  today_label: string;
  is_today: boolean;
  /** 明天的链接：「Opens on Sat Oct 31」；当天 = null。 */
  opens_note: string | null;
  show_availability: boolean;
  runs: FieldRun[];
}

/** 读名单：回来的不是 JSON（网关的报错页之类）也算没读到，不能当成空名单。 */
async function read<T extends object>(
  path: string,
  query: ApiFetchOptions["query"],
  signal?: AbortSignal,
): Promise<T> {
  const data = await apiFetch<T>(`${GUIDE_API}${path}`, {
    query,
    cache: "no-store",
    signal,
  });
  if (!data || typeof data !== "object") throw new Error("Not JSON");
  return data;
}

/** 网址里的日期原样交给后端：读不懂、不能看的日子由后端退回今天（同旧页）。 */
export function fetchGuideDay(date: string | null, signal?: AbortSignal) {
  return read<GuideDay>("/day", { date: date || undefined }, signal);
}

/** 办公室只读预览的选人页：这一天有 bus tour 车、有 HR 档案的导游。 */
export interface GuidePreviewList {
  view_date: string;
  today_label: string;
  guides: { hr_id: number; name: string; runs: number }[];
}

/** 看某位导游：同 GuideDay；live_preview = 看的是今天，Boarded / No show / Call 用手机上的颜色。 */
export type GuidePreviewDay = GuideDay & { live_preview: boolean };

/** 只读、要后台登录 + dispatch.view；不认短信链接的 cookie。 */
export function fetchGuidePreviewList(
  date: string | null,
  signal?: AbortSignal,
) {
  return read<GuidePreviewList>(
    "/preview",
    { date: date || undefined },
    signal,
  );
}

export function fetchGuidePreviewDay(
  hrId: string,
  date: string | null,
  signal?: AbortSignal,
) {
  return read<GuidePreviewDay>(
    "/preview/day",
    { hr_id: hrId, date: date || undefined },
    signal,
  );
}

export function saveBoarding(base: string, guestId: number, state: Boarding) {
  return apiFetch<unknown>(`${base}/boarding`, {
    method: "POST",
    body: { guest_id: guestId, state },
  });
}

/**
 * 一键 Boarded。onBoard = relay 司机标了 No show、确认框里答了在车上的；
 * 回来的 relay_no_show = 按下那一刻 relay 司机才标的，还没确认、没标上。
 */
export function saveAllBoarded(
  base: string,
  guestIds: number[],
  onBoard: number[],
) {
  return apiFetch<{
    marked?: number[];
    skipped?: number[];
    relay_no_show?: number[];
  }>(`${base}/boarding/all`, {
    method: "POST",
    body: { guest_ids: guestIds, relay_no_show_ids: onBoard },
  });
}

export interface LunchCounts {
  beef: number;
  turkey: number;
  veggie: number;
}

export function saveLunch(base: string, guestId: number, n: LunchCounts) {
  return apiFetch<unknown>(`${base}/lunch`, {
    method: "POST",
    body: {
      guest_id: guestId,
      beef: n.beef,
      turkey: n.turkey,
      veggie: n.veggie,
    },
  });
}

export function confirmLunch(
  base: string,
  runId: number,
  staff: Pick<CrewPerson, "name" | "role" | "meal">[],
) {
  return apiFetch<{ lunch_check: FieldLunchCheck | null }>(
    `${base}/lunch/confirm`,
    { method: "POST", body: { assignment_id: runId, staff } },
  );
}

/** 409：锁了、办公室填了、车上换人了 ⇒ 手机上的已经是旧的，要重读。 */
export function isLunchRefused(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409;
}

export function saveCommission(
  base: string,
  body: {
    guest_id: number;
    addon_id: number;
    pax: number;
    supplier_conf: string;
  },
) {
  return apiFetch<unknown>(`${base}/commission`, { method: "POST", body });
}

export function deleteCommission(
  base: string,
  body: { guest_id: number; addon_id: number },
) {
  return apiFetch<unknown>(`${base}/commission/delete`, {
    method: "POST",
    body,
  });
}

/** 红字写后端给的原话；没有原话（网断了、回的不是 JSON）⇒ fallback（同旧页的那句）。 */
export function fieldError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  const detail = (error.body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  return Array.isArray(detail) ? describeError(error) : fallback;
}

/**
 * 读名单的接口（…/api/day）报错时带的 code：link_expired / not_signed_in（401），
 * page_closed / no_access / password_change（403），read_failed（503）。写接口没有 code ⇒ null。
 */
export function fieldErrorCode(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const code = (error.body as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
}
