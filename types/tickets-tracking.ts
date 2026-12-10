/** 门票确认状态。后端改状态接口只认 yes / pending / reschedule_req（cancel 待后端支持）。 */
export type TicketConfirmation =
  "yes" | "pending" | "reschedule_req" | "cancel";

/** GET /api/notifications/tickets-reminder/tracking 的一行（一张门票单）。空值多为空字符串。 */
export interface TicketsTrackingRow {
  /**
   * G281（Main manifest 同步，开关让这个人看得到时才有这三个键；看不到 / 旧后端没有 ⇒ 当发过、Confirmed、没变）：
   * send_state "unsent" = 灰行（还没发门票提醒）；order_state = Order List 的订单状态；contact_changed = 发过以后电话 / 邮箱改了。
   */
  send_state?: "sent" | "unsent";
  order_state?: "confirmed" | "on_hold" | "cancelled";
  contact_changed?: boolean;
  /** tickets_reminders.id：对话、Take action 都用它（不是 bookings.id）。 */
  id: number;
  /** CHD 号。 */
  order_number: string;
  confirmation_no: string;
  guest_name: string;
  phone: string;
  email: string;
  quantities: number | null;
  /** 服务日期 YYYY-MM-DD。 */
  tour_date: string;
  /** 产品代码（upper_antelope_tsosie 等）。 */
  tour_type: string;
  checkin_time: string;
  tour_time: string;
  /** 表里的原始邮件状态（Response Rate 用它，同旧页面）。 */
  email_status: string;
  /** send_log 推出来的邮件状态（Email 列用它）。 */
  email_state: "" | "clicked" | "opened" | "delivered" | "sent" | "failed";
  sms_status: string;
  /** 后端默认 pending；也可能是库里的其他旧值。 */
  confirmation_status: string;
  /** 客人提交确认页的时刻（ISO）；没提交为 null。 */
  submitted_at: string | null;
  /** 提交过不止一次。 */
  resubmitted: boolean;
  action_taken_by: string;
  /** 客人在确认页填的留言。 */
  guest_notes: string;
  /** 上传名单那一行的原始列：[[表头, 值], …]；不是上传进来的为 null。 */
  upload_row: [string, string][] | null;
  /**
   * 这个产品的 Check-in 地点（同门票短信 / 邮件里的：Content Studio 的 checkin_location，空着用后端默认）。
   * ⏳ 后端还没给（PROGRESS「需要后端」）；没有时 dashboard 订单查询不显示这一格。
   */
  checkin_location?: string;

  notes_count: number;
  latest_note_author: string;
  latest_note_body: string;
  latest_note_direction: string;
  latest_note_channel: string;

  wa_count: number;
  latest_wa_author: string;
  latest_wa_body: string;
  latest_wa_direction: string;
  latest_wa_ts: string;
  wa_unhandled: boolean;
  wa_is_newer: boolean;
  wa_in_ts: string;
  wa_fallback: string;
}

export interface TicketsTracking {
  date: string;
  rows: TicketsTrackingRow[];
}

/** GET /api/broadcasting-log 的一条（一次群发）。 */
export interface BroadcastLogEntry {
  id: number;
  sent_by: string;
  /** tour / morning / tickets。 */
  module: string;
  /** general / mtlv（Tour）；门票线发的是 all / pending / sent。 */
  group_filter: string;
  status_filter: string;
  /** 团期 YYYY-MM-DD。 */
  tour_date: string | null;
  /** 当时屏幕上的产品短名（BZ、AC-X, AC-L、All）；很早的记录为 null。 */
  product_label: string | null;
  template_name: string | null;
  /** 短信那段（12-10 起；以前只有这一段，短信 / 邮件同一段）。 */
  message_body: string;
  /** 12-10 群发分开写（后端 b9）：邮件那段；老记录 / 旧后端 null 或没有 ⇒ 显示 message_body。 */
  email_body?: string | null;
  recipient_count: number;
  sms_sent: number;
  sms_failed: number;
  email_sent: number;
  email_failed: number;
  /** "YYYY-MM-DD HH:MM"（洛杉矶）。 */
  created_at: string;
}

/**
 * POST /api/tickets-reminder/tracking-import-preview 的一行：后端解析好的名单行。
 * 提交时**原样**传回（含 upload_row 等本页不显示的字段），所以留着索引签名。
 */
export interface TicketsImportRow {
  order_number: string;
  confirmation_no?: string;
  first_name?: string;
  last_name?: string;
  phone?: string;
  email?: string;
  customer_email?: string;
  quantities?: string | number;
  no_of_pax?: string | number;
  /** Rezdy CSV 才有：从 Quantities 算出来的人数、算没算出来、原文。.xlsx 的行没有这三项。 */
  pax?: number;
  pax_ok?: boolean;
  qty_label?: string;
  checkin_time?: string;
  tour_time?: string;
  /** 这天这个产品的总表里已经有这张单。 */
  duplicate: boolean;
  [key: string]: unknown;
}

export interface TicketsImportPreview {
  rows: TicketsImportRow[];
  /** CSV 编码是猜的时候的提示。 */
  warning?: string;
  /** 解析失败等（后端用 200 + error 回）。 */
  error?: string;
}

export interface TicketsImportResult {
  inserted: number;
  failed: number;
  errors: { order_number: string; error: string }[];
  error?: string;
}

/** GET /api/broadcasting-log/{id}/recipients 的一行。状态为 null = 那次没选这个渠道。 */
export interface BroadcastRecipientRow {
  order_number: string | null;
  customer_name: string | null;
  phone: string | null;
  email: string | null;
  /** sent / failed / skipped。 */
  sms_status: string | null;
  /** sent / failed / skipped，之后可能被邮件回调改成 delivered / bounce / spam。 */
  email_status: string | null;
}

/** Broadcasting Log 按订单号查：一个匹配的收件人一行，带上那次群发的信息（`GET /api/broadcasting-log/by-order`）。 */
export interface BroadcastOrderHit extends BroadcastRecipientRow {
  broadcast_id: number;
  /** 洛杉矶 "YYYY-MM-DD HH:MM"。 */
  created_at: string;
  sent_by: string;
  module: string;
  group_filter: string;
  tour_date: string | null;
  product_label: string | null;
  template_name: string | null;
  message_body: string;
  /** 12-10：邮件那段（老记录 null）。 */
  email_body?: string | null;
}
