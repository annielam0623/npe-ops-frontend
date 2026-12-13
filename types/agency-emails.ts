import type { OutcomeFields } from "@/lib/send-outcome";

/**
 * G444（后端 docs/interfaces/agency-emails-2026-12-12.md，Annie 2026-12-12「动手，今天做完」）：
 * 旅行社 / 公共邮箱来的信，按信里提到的单号挂到每一张单上。
 */
export interface AgencyEmailAttachment {
  id: number;
  filename: string;
  content_type: string;
  /** 字节数。 */
  size: number;
}

export interface AgencyEmailReply {
  id: number;
  author: string;
  body: string;
  /** "YYYY-MM-DD HH:MM"（洛杉矶）。 */
  created_at: string;
  /** "sent" | "failed" | 其他原值；null = 没记。 */
  email_status: string | null;
}

export interface AgencyEmail {
  /** 那封信的 id（booking_notes.id），回复时带回去。 */
  id: number;
  /** "YYYY-MM-DD HH:MM"（洛杉矶）。 */
  received_at: string;
  from_address: string;
  subject: string;
  /** 纯文本全文（12/12 以前的老信只有回复正文）。 */
  body: string;
  /** 这封信挂到的所有单号。 */
  orders: string[];
  /** 12/12 以前的老信 = []。 */
  attachments: AgencyEmailAttachment[];
  /** 从这块回给旅行社的话，旧的在前。 */
  replies: AgencyEmailReply[];
}

export interface AgencyEmails {
  /** 新的在前；没有 = []。 */
  emails: AgencyEmail[];
}

/** POST /booking-notes/agency/reply 的回包：同 POST /booking-notes/multi/reply。 */
export interface AgencyReplyResult extends OutcomeFields {
  ok: boolean;
  channel: string;
  /** "sent" | "failed"。 */
  status: string | null;
}
