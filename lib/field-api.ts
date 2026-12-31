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

export interface FieldLunchCheck {
  can_confirm: boolean;
  confirmed_label: string;
  receipts: number;
  no_show_changed: boolean;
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

export function saveAllBoarded(base: string, guestIds: number[]) {
  return apiFetch<{ marked?: number[]; skipped?: number[] }>(
    `${base}/boarding/all`,
    { method: "POST", body: { guest_ids: guestIds } },
  );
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

export function confirmLunch(base: string, runId: number) {
  return apiFetch<unknown>(`${base}/lunch/confirm`, {
    method: "POST",
    body: { assignment_id: runId },
  });
}

export function addReceipt(base: string, runId: number, file: File) {
  const body = new FormData();
  body.append("assignment_id", String(runId));
  body.append("file", file);
  return apiFetch<unknown>(`${base}/lunch/receipt`, { method: "POST", body });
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

export interface RestaurantMessage {
  text: string;
  restaurant: string;
  to: { sms?: string; email?: string };
}

export function previewRestaurantMessage(base: string, runId: number) {
  return apiFetch<RestaurantMessage>(`${base}/restaurant/preview`, {
    query: { assignment_id: runId },
    cache: "no-store",
  });
}

/** ⚠️ 真发给餐厅。一个渠道成功 = 200 + ok，没成功的那个写在 failed；全失败 = 503，原因也在 failed。 */
export function sendRestaurantMessage(base: string, runId: number) {
  return apiFetch<{ ok?: boolean; failed?: string[] }>(
    `${base}/restaurant/send`,
    { method: "POST", body: { assignment_id: runId } },
  );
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
