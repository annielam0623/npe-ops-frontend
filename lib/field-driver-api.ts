import { apiFetch } from "@/lib/api-client";
import type {
  FieldBlock,
  FieldCommission,
  FieldGuest,
  FieldLunchCheck,
  FieldManifest,
  FieldRestaurant,
  MealKey,
} from "@/lib/field-api";
import type { ApiFetchOptions } from "@/types";

/**
 * 司机手机页 /field/driver 的接口。后端 `app/routers/field.py`：
 *  - 读：`GET /driver/api/day?date=`（跟导游页同名的字段照后端 docs/interfaces/field-day-api-2026-12-31.md）；
 *  - 写：照旧页的 `/driver/api/*`。改餐、午餐一排、自费键和 Boarded 跟导游页同一套（lib/field-api.ts，base 传 DRIVER_API）；
 *  - Messages 单独读（inbox / templates）：晚到或失败都不挡名单。
 */
export const DRIVER_API = "/driver/api";

/** 读接口：不走缓存；回来的不是 JSON（网关的报错页之类）也算没读到，不能当成没排班、没消息、没发过定稿。 */
async function read<T extends object>(
  path: string,
  options: Pick<ApiFetchOptions, "query" | "signal"> = {},
): Promise<T> {
  const data = await apiFetch<T>(path, { ...options, cache: "no-store" });
  if (!data || typeof data !== "object") throw new Error("Not JSON");
  return data;
}

export interface DriverStop {
  hotel: string;
  spot?: string | null;
}

/** 团车名单上的一位客人：导游页那些字段，再加司机页自己写的几样。 */
export interface DriverGuest extends FieldGuest {
  name: string;
  /** Text 键、对话、收件箱按它认单；order_number 按团关掉时是空的，这个照给。 */
  message_order: string;
  /** 票种明细，如「2 Adult」。 */
  ticket?: string | null;
  lunch_text?: string | null;
  lunch: FieldGuest["lunch"] & { default?: boolean };
}

export type DriverBlock = Omit<FieldBlock, "guests"> & {
  guests: DriverGuest[];
};

/** blocks、lunch_bar 照后端给的先后写：普通司机和司兼导各是各的分法、各的口味，后端挑好只给一份。 */
export interface DriverManifest extends Omit<FieldManifest, "blocks"> {
  totals: { pax: number; boarded: number };
  not_picked_up: number;
  blocks: DriverBlock[];
}

/** 有单独导游、由 relay 送人的车：司机只看数字。 */
export interface DriverTourCompact {
  total: number;
  guide: string;
  ti: number;
  my_relay: number;
  other_relay: number;
  no_show: number;
  not_split: boolean;
  unplaced: number;
  shuttles: Omit<FieldBlock, "guests" | "section">[];
}

export interface RelayGuest {
  id: number;
  order_number: string;
  /** 「订单号 - 团简称 - 车号 - 字母」，后端拼好。 */
  order_line?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  pax: number;
  /** 出哪几个键只看这三个（同导游页）；预览里两个网址是空的。 */
  has_phone: boolean;
  has_call: boolean;
  has_wa: boolean;
  call_url: string;
  wa_url: string;
  relay_status?: RelayStatus;
  /** 早班 tracking 页签到的时间；没签到 = ""。 */
  checked_in_at?: string | null;
}

export type RelayStatus = "picked_up" | "no_show" | null;

/** 转给合作公司的客人：照接，不上我们的车。没有电话。 */
export interface RelayFarmOutGuest {
  pickup_time?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  pax: number;
  pickup_location?: string | null;
  tour?: string | null;
  order_number: string;
}

export interface DriverRelay {
  summary: FieldManifest["summary"] | null;
  blocks: {
    time: string;
    hotel: string;
    spot: string;
    pax: number;
    bookings: number;
    guests: RelayGuest[];
  }[];
  /** 自己车上的客人去哪几辆大巴。 */
  bus_bars: { text: string; color: string; pax: number }[];
  /** 这一轮其他大巴，不写人数。 */
  other_bus_bars: { text: string; color: string }[];
  farm_out_guests: RelayFarmOutGuest[];
  /** 签到时间读不出来：不能写成 Not checked in。 */
  checkins_failed: boolean;
}

export interface DriverLunch {
  /** waiting = 导游还没确认午餐。 */
  state: "waiting" | "picked" | "not_picked";
  meal: MealKey | null;
  by: "guide" | "office";
  /** 导游的名字；办公室填的 = ""。 */
  by_name: string;
}

export interface DriverSegment {
  id: number;
  /** 是不是 bus tour 班次：名单还没传时写哪一句。 */
  bus_tour: boolean;
  kind: string;
  title: string;
  tour_unset: boolean;
  when: string;
  van: string;
  crew_line: string;
  stops: DriverStop[];
  /** staff 按过 Send to driver ⇒ 出 Print version 键。 */
  print_copy: boolean;
  /** 这一段的名单读不出来：写读不出来，不写还没上传。站点和别的段照给。 */
  load_failed: boolean;
  /** null = 不是 relay 段，或者这一段的名单读不出来。 */
  relay: DriverRelay | null;
  tour_compact: DriverTourCompact | null;
  /** 有单独导游的车：导游替司机选的餐，只能看；null = 不出。 */
  driver_lunch: DriverLunch | null;
  manifest: DriverManifest | null;
  /** 司机自己兼导游。 */
  driver_guide: boolean;
  /** Content Studio「Driver & Guide」按团关掉的项：name / order / ticket / lunch。 */
  dg_hidden: string[];
  /** 下面三样只有司兼导段才有。 */
  restaurant: FieldRestaurant | null;
  lunch_check: FieldLunchCheck | null;
  commission: FieldCommission | null;
}

export interface DriverDay {
  name: string;
  /** Driver；当天只当 Relay 助理 = Relay assistant。 */
  role_label: string;
  view_date: string;
  today_label: string;
  is_today: boolean;
  can_mark_relay: boolean;
  /** 明天的链接：「Opens on Sat Oct 31」；当天 = null。 */
  opens_note: string | null;
  show_availability: boolean;
  /** 这一天全是有单独导游的车 ⇒ 没有 Messages。 */
  show_messages: boolean;
  segments: DriverSegment[];
  other_vans: { van: string; driver: string; stop_count: number }[];
}

export function fetchDriverDay(date: string | null) {
  return read<DriverDay>(`${DRIVER_API}/day`, {
    query: { date: date || undefined },
  });
}

/** `date` = 正在看的那一天；能不能标由后端判。 */
export function saveRelayStatus(
  guestId: number,
  state: RelayStatus,
  date: string,
) {
  return apiFetch<unknown>(`${DRIVER_API}/relay-status`, {
    method: "POST",
    body: { guest_id: guestId, state, date },
  });
}

// ── Messages ────────────────────────────────────────────────────────────────

export interface DriverThread {
  order_number: string;
  guest_name: string;
  pax: number;
  pickup_location?: string | null;
  pickup_time?: string | null;
  last: { text: string; time: string; from: MessageFrom };
  last_guest_text: string;
  unread: boolean;
}

export interface DriverInbox {
  unread_total: number;
  threads: DriverThread[];
}

export type MessageFrom = "guest" | "you" | "office";

export interface DriverMessage {
  from: MessageFrom;
  text: string;
  time: string;
  channel?: string | null;
  status?: string | null;
  name?: string | null;
  /** 该带「走到大巴」链接却拿不到车的位置 = "unavailable"。 */
  bus_map?: string | null;
}

export interface DriverConversation {
  order_number: string;
  guest_name: string;
  pickup_location?: string | null;
  pickup_time?: string | null;
  can_reply: boolean;
  messages: DriverMessage[];
}

export interface QuickReply {
  id: number;
  body: string;
}

export function fetchDriverInbox(date: string) {
  return read<DriverInbox>(`${DRIVER_API}/messages/inbox`, {
    query: { date },
  });
}

export async function fetchQuickReplies(): Promise<QuickReply[]> {
  const r = await read<{ templates: QuickReply[] }>(
    `${DRIVER_API}/messages/templates`,
  );
  return r.templates;
}

/** hrId = 办公室看的只读预览（按那位司机的视角，不算已读）。 */
export function fetchDriverConversation(
  order: string,
  date: string,
  hrId: string | null,
) {
  return read<DriverConversation>(
    hrId
      ? "/driver/preview/api/messages/thread"
      : `${DRIVER_API}/messages/thread`,
    {
      query: { hr_id: hrId ?? undefined, order_number: order, date },
    },
  );
}

export function markConversationRead(order: string, date: string) {
  return apiFetch<{ unread_total: number }>(`${DRIVER_API}/messages/read`, {
    method: "POST",
    body: { order_number: order, date },
  });
}

/** ⚠️ 真发给客人。ok = false 时那条也存下了，状态是 failed。 */
export function sendQuickReply(order: string, replyId: number, date: string) {
  return apiFetch<{ ok: boolean; message: DriverMessage }>(
    `${DRIVER_API}/messages/send`,
    { method: "POST", body: { order_number: order, reply_id: replyId, date } },
  );
}

// ── Print version / 预览 ────────────────────────────────────────────────────

/** html = staff 按 Send to driver 那一刻存下的打印页；还没发 = 只有 message。不是自己的车回 404。 */
export function fetchDriverPrint(run: string | null, date: string | null) {
  return read<{ html?: string | null; message?: string | null }>(
    `${DRIVER_API}/print`,
    {
      query: { run: run || undefined, date: date || undefined },
    },
  );
}

/** 办公室只读预览的选人页：这一天有排车、有 HR 档案的司机。 */
export interface DriverPreviewList {
  view_date: string;
  today_label: string;
  drivers: { hr_id: number; name: string; runs: number }[];
}

/** 看某位司机：同 DriverDay；live_preview = 看的是今天，键用手机上的颜色。 */
export type DriverPreviewDay = DriverDay & {
  live_preview: boolean;
  /** 按那位司机的已读记录算；读不出来 = null。 */
  messages: { inbox: DriverInbox | null; templates: QuickReply[] } | null;
};

/** 只读、要后台登录 + dispatch.view；不认短信链接的 cookie。 */
export function fetchDriverPreviewList(
  date: string | null,
  signal?: AbortSignal,
) {
  return read<DriverPreviewList>(`${DRIVER_API}/preview`, {
    query: { date: date || undefined },

    signal,
  });
}

export function fetchDriverPreviewDay(
  hrId: string,
  date: string | null,
  signal?: AbortSignal,
) {
  return read<DriverPreviewDay>(`${DRIVER_API}/preview/day`, {
    query: { hr_id: hrId, date: date || undefined },

    signal,
  });
}
