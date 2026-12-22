import type { DriverFollowed } from "@/lib/driver-follow";

/** GET /api/notifications/morning-pickup/tracking 的一行（一单）。空值是空字符串，不是 null。 */
export interface MorningTrackingRow {
  /** bookings.id，Take action 用。 */
  id: number;
  order_number: string;
  name: string;
  phone: string;
  email: string;
  quantities: number;
  pickup_time: string;
  pickup_location: string;
  driver: string;
  vehicle_no: string;
  /** 这台车的 Samsara 实时位置链接；车号对不上车辆表或没有 GPS 时为 ""（后端 2026-10-04 加）。 */
  samsara_url?: string;
  /**
   * staff 看这台车实时位置的入口（后端 `/tracking/vehicle-live?van=`，绝对地址、要登录旧后台）：
   * 开了 Samsara API 时现建当天有效的临时链接，没开时跳 samsara_url。有没有值的判据同 samsara_url（后端 2026-10-05，规则文档 5c）。
   */
  live_url?: string;
  /**
   * 司机**现在**实际开的车号（Samsara，不是排班的 vehicle_no）；对不上 HR / 没开 Samsara / 车没地图时为 ""
   * （后端 2026-10-08 morning-driver-track-viewed）。有值时 Driver 名做成链到 `/tracking/vehicle-live?van=` 的链接。
   */
  driver_live_van?: string;
  /** 客人打开当前这台车的追踪链接的时间（ISO）；没点过、或没开 Samsara 时为 null（同上）。 */
  guest_viewed_at?: string | null;
  /** 客人看的链接是旧车、司机已经换车：请客人重新打开链接（同上；G234 题 6 改字）。 */
  guest_link_stale?: boolean;
  /**
   * Samsara 到站（置顶 58，后端 samsara-arrivals）：这单那一轮的 relay 车到 / 离他接客酒店的时间（ISO）；
   * 不是 relay 的单、酒店没填坐标、车还没到 = null；旧后端没有这两个键（不出这两列）。
   */
  arrived_at?: string | null;
  left_at?: string | null;
  /**
   * 这单当天团的简写（Annie 2026-12-22「Tour 列动手」）：后端按订单号到 Main manifest 取那天的团，
   * Manifest setup 的 Short name（没设回落团名）；一单多团已拼好（例 "BZ / Hoover"）；Main manifest 没有 = null。
   * 旧后端没有这个键（Tour 列整列不出）。前端只显示，不拼。
   */
  tour_short?: string | null;
  /** G234：发送后在 Dispatch 换了司机，链接已改跟新司机；没换过 = null（旧后端没有这个键）。driver 列已经是新司机。 */
  driver_followed?: DriverFollowed | null;
  /** 原始短信状态（例 "sent:SM…"、"delivered"、"undelivered"），前端按子串归类。 */
  sms_status: string;
  email_state: "" | "clicked" | "opened" | "delivered" | "sent" | "failed";
  checkin_status: "checked_in" | "pending";
  /** 带时区的 ISO；没签到为 null。 */
  checkin_time: string | null;
  /** 谁处理过（显示名）；没处理为空。 */
  action_taken_by: string;
  agent_name: string;

  /** Notes 列：除 WhatsApp 以外的对话（短信 / 邮件 / 网页 / 内部备注）。 */
  notes_count: number;
  latest_note_author: string;
  latest_note_body: string;
  latest_note_direction: string;
  latest_note_channel: string;
  /**
   * Notes 列还要不要显示 ⚠️ Take action（后端 2026-10-10 `7c03bd3`，判据同 dashboard 未处理窗口）：
   * 最新一条客人留言在最后一次 Take action 之后。不能单看 action_taken_by。
   */
  notes_unhandled: boolean;

  /** WhatsApp 列。 */
  wa_count: number;
  latest_wa_author: string;
  latest_wa_body: string;
  latest_wa_direction: string;
  /** 最新一条 WhatsApp（不分方向）的 ISO，排序用。 */
  latest_wa_ts: string;
  /** 最新一条 WhatsApp 是客人发的、且之后没人 Take action。 */
  wa_unhandled: boolean;
  /** WhatsApp 比 Notes 新：Take action 链接放在 WhatsApp 列。 */
  wa_is_newer: boolean;
  /** 客人最近一条**入站** WhatsApp 的 ISO，24 小时窗口从这里算。 */
  wa_in_ts: string;
  /** 窗口关了以后改用的渠道：sms / email / 空。 */
  wa_fallback: string;

  /**
   * 司机 / 导游在手机上标的（司机实时页，Annie 2026-11-02「动手」；后端 fc 定）：团车 / 导游的 boarding 优先，其次 relay_status。
   * 旧后端没有这几个键（Driver mark 列整列不出）。
   */
  live_status?: "picked_up" | "boarded" | "no_show" | null;
  /** 标的时间（ISO）。 */
  live_status_at?: string | null;
  /** relay 标的 = 那台 relay 车的司机 / 车；boarded、导游标的 no_show = 客人坐的大巴；对不上为 ""。 */
  live_driver?: string;
  live_van?: string;
  /** No show 而且标在最后一次 Take action 之后 ⇒ 没处理（置顶、红底，Take action 清）。 */
  ns_unhandled?: boolean;

  /**
   * No show 改方向（Annie 2026-11-17「动手」，N2 A / N7 A / N9 A；后端 G321 返工）：Relay、Bus 两种标记分开，
   * 各两份——*_mark 显示用的（staff 改过就是 staff 的）、*_original 司机 / 导游原来标的。没标为 null。
   * 旧后端没有这几个键（Relay / Bus 两列不出，照旧出 Driver mark）。⚠️ 字段名以后端合同为准。
   */
  relay_mark?: TrackingMark | null;
  relay_original?: TrackingMark | null;
  bus_mark?: TrackingMark | null;
  bus_original?: TrackingMark | null;
  /** false = TI 上车 / 不在任何 relay round：Relay 格「—」、不能改（不靠 null 猜）。 */
  relay_applicable?: boolean;
}

export type TrackingMarkValue = "picked_up" | "boarded" | "no_show";
export type TrackingMarkCol = "relay" | "bus";

/** 一个标记：结果、谁、身份（relay / guide / staff）、车号、时间（ISO）。by 为空 = 短信链接进来、没连账号。 */
export interface TrackingMark {
  /** G321 合同：Relay picked_up | no_show；Bus boarded | no_show，外加导游页已有的其他 boarding 状态。 */
  value: TrackingMarkValue | (string & {});
  /** 显示用的字，后端一定给，照写（合同 g321-relay-bus-tracking-2026-11-17）。 */
  label?: string;
  by?: string | null;
  role?: string | null;
  vehicle?: string | null;
  at?: string | null;
}

export interface MorningTracking {
  date: string;
  /** 早班追踪窗口结束（洛杉矶，一天里的第几分钟 / 显示文字）。过了就停止自动刷新。 */
  tracking_window: { end_minute: number; end_label: string };
  rows: MorningTrackingRow[];
}

/** GET /booking-notes/by-order/{order}?line=… 的一条。 */
export interface BookingNote {
  id: number;
  booking_id: number;
  /** 显示名，没有时是用户名；客人发来的为空。 */
  author_username: string;
  direction: string;
  body: string;
  sms_status: string | null;
  email_status: string | null;
  /** "YYYY-MM-DD HH:MM"，洛杉矶时间，只用来显示和排序。 */
  created_at: string;
}

export interface BookingNotes {
  notes: BookingNote[];
  guest_note: string;
  action_taken_by: string;
}

/** 对话所属的线；决定读写哪些 module 的备注。 */
export type NoteLine = "morning" | "tour" | "tickets";

export interface NoteCreate {
  body: string;
  direction: "staff_note" | "sms_out";
  send_sms: boolean;
  send_email: boolean;
  /** 不传 = 老行为（module 留空）；早班页传 morning。 */
  line?: NoteLine;
}

export interface TakeActionResult {
  ok: boolean;
  action_taken_by: string;
  action_taken_at: string | null;
}

// ── 司机实时页（Morning Pickup Tracking › Live drivers）──────────────────────
// GET /api/notifications/morning-pickup/live-drivers?date= （权限 morning.view + 开关 morning_live_drivers）。
// 每人一项，就是他手机上司机页 / 导游页的同一份数据（后端复用 /driver、/guide 的取数）。只列前端用到的键。

/** relay 车上的一位客人（driver_home.html 的 relay_blocks[].guests[]）。 */
export interface LiveRelayGuest {
  id: number;
  first_name: string | null;
  last_name: string | null;
  pax: number;
  order_number: string;
  /** 团简写（同司机手机页 `{{ order_number }} · {{ short_tag }}`，置顶 78）；空 / 没有这个键 = 不显示。 */
  short_tag?: string | null;
  /**
   * G443：这位客人坐的大巴「车号=字母」（后端 relay_excel.guest_bus_tag()，例 "2415=A"；只有车号 "2415"；
   * 车号没排只有字母 "A"；没大巴 ""）。旧后端没有这个键。
   */
  bus_tag?: string | null;
  /**
   * G443（Annie 2026-12-13「格式是CHD# - Sout - 1956 - A」）：后端拼好的订单行
   * 「订单号 - 团简称 - 车号 - 字母」（relay_excel.driver_order_line()，同司机页 driver_home），空的段省掉。
   * 没有 / 空 ⇒ 前端用 order_number、short_tag、bus_tag 照同一格式拼（live-drivers.tsx relayOrderLine）。
   */
  order_line?: string | null;
  phone?: string | null;
  /**
   * G357：WhatsApp 链接（后端 whatsapp_link.wa_me_url()，"https://wa.me/<digits>"，同司机页 driver_home 的 WhatsApp 键）。
   * "" = 不出键（号码不可信 / Farm out）；没有这个键 = 旧后端，也不出。
   */
  wa_url?: string;
  relay_status: "picked_up" | "no_show" | null;
  relay_status_at?: string | null;
  checked_in_at?: string;
}

export interface LiveStationBlock<G> {
  time: string;
  hotel: string | null;
  spot?: string | null;
  /** 团车块：tour / outbound / inbound 和显示的标签。 */
  kind?: string;
  label?: string;
  product?: string | null;
  pax: number;
  bookings: number;
  guests: G[];
  /**
   * Samsara 到站（后端 samsara-arrivals，只有 relay_blocks 有）：relay 车到 / 离这一站的时间（ISO）；
   * 没记到 / 这家没填坐标为 null，旧后端没有这两个键。
   */
  arrived_at?: string | null;
  left_at?: string | null;
}

/** 团车名单上的一位客人（manifest.blocks[].guests[]，导游页同）。 */
export interface LiveTourGuest {
  id: number;
  name?: string;
  guide_name?: string;
  pax: number;
  order_number: string;
  /** 团简写（同司机手机页 `{{ order_number }} · {{ short_tag }}`，置顶 78）；空 / 没有这个键 = 不显示。 */
  short_tag?: string | null;
  phone?: string | null;
  /** G357：同 LiveRelayGuest.wa_url。 */
  wa_url?: string;
  lunch_text?: string;
  guide_lunch?: { text: string; bad?: boolean } | null;
  boarding: "boarded" | "no_show" | null;
  boarding_at?: string | null;
  relay_status?: "picked_up" | "no_show" | null;
}

export interface LiveSummary {
  pax: number;
  pickups: number;
  first?: string;
  last?: string;
  picked_up: number;
  no_show: number;
}

export interface LiveManifest {
  summary?: LiveSummary | null;
  blocks: LiveStationBlock<LiveTourGuest>[];
  lunch_bar?: Record<string, number> | null;
  guide_lunch_bar?: { n: number; label: string }[] | null;
  not_split?: boolean;
  unplaced?: number;
  not_picked_up?: number;
}

/** 有单独导游的团车：司机页只有数字（driver_tour_view）。 */
export interface LiveTourCompact {
  total: number;
  first?: string;
  guide?: string;
  my_relay?: number;
  ti: number;
  other_relay: number;
  no_show: number;
  not_split?: boolean;
  unplaced?: number;
  /** shuttle 去程 / 回程块（不带客人；driver_tour_view.compact_view）。 */
  shuttles?: {
    label: string;
    kind: string;
    time: string;
    hotel: string | null;
    product: string | null;
    pax: number;
    bookings: number;
  }[];
}

export interface LiveSegment {
  id: number;
  shift: string;
  kind: string;
  when: string;
  title: string;
  tour_unset?: boolean;
  van: string;
  manifest?: LiveManifest | null;
  tour_compact?: LiveTourCompact | null;
  relay_guests?: LiveRelayGuest[] | null;
  relay_blocks?: LiveStationBlock<LiveRelayGuest>[];
  relay_summary?: LiveSummary | null;
  relay_farm_out_guests?: LiveRelayGuest[] | null;
  /**
   * Relay 助理（后端 migrate_v206）：这个人在这台车上是 driver 还是 relay_assistant；司机 / 助理名字；
   * crew_line = 司机页段上那一行（现成英文：助理「Relay assistant · Driver: John」，有助理的司机「Assistant: Sam」，没有 = ""）。
   * 旧后端没有这几个键。
   */
  my_role?: "driver" | "relay_assistant";
  driver_name?: string;
  assistant_name?: string;
  crew_line?: string;
}

export interface LiveGuideRun {
  id: number;
  tour: string;
  bus_label?: string | null;
  van?: string | null;
  manifest: LiveManifest | null;
  relay_no_show?: {
    guide_name: string;
    pax: number;
    pickup_location?: string | null;
  }[];
}

export interface LiveInboxThread {
  order_number: string;
  guest_name: string;
  pax: number;
  pickup_location?: string;
  pickup_time?: string;
  van?: string;
  last: { text: string; at: string; time: string; from: string } | null;
  last_guest_text?: string;
  unread: boolean;
}

export interface LivePerson {
  /** relay_assistant：只当 Relay 助理、不开车的人（同一份司机页，后端 migrate_v206）；既开车又当助理 = driver。 */
  kind: "driver" | "guide" | "relay_assistant";
  /** kind = relay_assistant 时：本车司机名（第一台车的）。 */
  driver?: string;
  hr_id: number;
  name: string;
  first_shift?: string | null;
  segments?: LiveSegment[];
  runs?: LiveGuideRun[];
  inbox?: { unread_total: number; threads: LiveInboxThread[] } | null;
  /** 这一位读失败（后端 true，只空这一位，整页照出）。 */
  error?: boolean;
}

export interface LiveDrivers {
  date: string;
  people: LivePerson[];
}
