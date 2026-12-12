import { apiFetch } from "@/lib/api-client";
import type { OutcomeFields } from "@/lib/send-outcome";
import type { BroadcastChannel } from "@/types";

export type { BroadcastChannel } from "@/types";

export interface BroadcastTemplate {
  /** 槽位号（t1..t8），staff 看不到。 */
  name: string;
  label: string;
  /** SMS text（12-10 起只是短信那段；键 tmpl__bcast__{set}__t{i}__body）。 */
  body: string;
  /**
   * 12-10 群发 SMS / Email 分开写（Annie「要不还是sms跟email分开吧」「群发分开写动手」，后端 b9）：Email text，
   * 键 tmpl__bcast__{set}__t{i}__email_body（上线时后端从 body 复制）。旧后端没有 ⇒ 当成跟 body 一样。
   */
  email_body?: string;
}

/** 模板的 Email text（旧后端没有 email_body ⇒ 同 SMS text）。 */
export function templateEmailBody(t: BroadcastTemplate): string {
  return typeof t.email_body === "string" ? t.email_body : t.body;
}

/** 这一单已经收过的渠道（旧后端没带 channels ⇒ 两样都算收过，同原来整单跳过）。 */
export function alreadyGot(a: { channels?: BroadcastChannel[] }): BroadcastChannel[] {
  return a.channels && a.channels.length ? a.channels : ["sms", "email"];
}

/** 「Already got: SMS + Email」/「Already got: SMS · Email still goes out」（只看这次勾了的渠道）。 */
export function alreadyGotLine(
  a: { channels?: BroadcastChannel[] },
  sendSms: boolean,
  sendEmail: boolean,
): string {
  const got = alreadyGot(a).filter((c) => (c === "sms" ? sendSms : sendEmail));
  const name = (c: BroadcastChannel) => (c === "sms" ? "SMS" : "Email");
  const rest = (["sms", "email"] as const).filter(
    (c) => (c === "sms" ? sendSms : sendEmail) && !got.includes(c),
  );
  return (
    `Already got: ${got.map(name).join(" + ")}` +
    (rest.length ? ` · ${rest.map(name).join(" + ")} still goes out` : "")
  );
}

/** 结果那句跳过的写法：CHD0H0CR0 (SMS + Email)。 */
export function skippedLabel(a: {
  order_number: string;
  channels?: BroadcastChannel[];
}): string {
  // 旧后端没回 channels：只写单号（不猜是哪个渠道）。
  if (!a.channels?.length) return a.order_number;
  const name = (c: BroadcastChannel) => (c === "sms" ? "SMS" : "Email");
  return `${a.order_number} (${a.channels.map(name).join(" + ")})`;

}

/** 前端和后端 400 同一句（preview 已定第 6 条）。 */
export const EMPTY_SMS_TEXT = "Write the SMS text first.";
export const EMPTY_EMAIL_TEXT = "Write the email text first.";

export interface BroadcastTemplateSet {
  templates: BroadcastTemplate[];
  /** 自动追加在正文后面的签名；空串 = 不追加。 */
  signature: string;
}

/** Content Studio 里的群发模板：tour = 巴士线，tix = 门票线。 */
export async function fetchBroadcastTemplates(
  set: "tour" | "tix",
): Promise<BroadcastTemplateSet> {
  const data = await apiFetch<Record<string, BroadcastTemplateSet | undefined>>(
    "/api/broadcast-templates",
    { cache: "no-store" },
  );
  const value = data[set];
  if (
    !value ||
    !Array.isArray(value.templates) ||
    typeof value.signature !== "string"
  ) {
    throw new Error("Unexpected template payload");
  }
  return value;
}

export interface BroadcastRecipient {
  order_number: string;
  customer_name: string;
  first_name: string;
  phone: string;
  email: string;
}

export interface BroadcastSendInput {
  module: "tickets" | "tour";
  /** 门票页 all / pending / sent；Tour 页 general / mtlv，按接站点选人时是 pickup。 */
  group_filter: "all" | "pending" | "sent" | "general" | "mtlv" | "pickup";
  status_filter: "all";
  tour_date: string;
  /** 存进群发记录的产品名（当时屏幕上的短名）。 */
  product_label: string;
  /** 模板标题；直接打字为 null（记录里显示 Custom message）。 */
  template_name: string | null;
  /** SMS text + 签名。{first_name} / {tour_date} 由后端逐人展开。 */
  message_body: string;
  /** 12-10：Email text + 签名（勾了 Email 才带）。后端没给 ⇒ 邮件照旧用 message_body。 */
  email_body?: string;
  recipients: BroadcastRecipient[];
  send_sms: boolean;
  send_email: boolean;
  /** 收过一模一样消息、这次照发的订单号（G62）；要和 preview_at 一起带。 */
  send_anyway?: string[];
  /** /broadcast/check 回的 checked_at。 */
  preview_at?: string;
}

/** 这一单这个团期已经收过一模一样的消息（G62）；12-10 起带 channels（收过哪样）。 */
export interface BroadcastAlreadySent {
  order_number: string;
  sent_at: string;
  sent_by: string;
  channels?: BroadcastChannel[];
}

export interface BroadcastCheckResult {
  checked_at: string;
  already_sent: BroadcastAlreadySent[];
}

/** 发之前看谁这个团期已经收过一模一样的消息（只读，G62；和 Manifests 的群发互认）。 */
export function checkBroadcast(input: {
  tour_date: string;
  message_body: string;
  /** 12-10：Email text + 签名；勾了 Email 才带。 */
  email_body?: string;
  order_numbers: string[];
  /** 12-10：只查勾了的渠道（没勾的不查）。 */
  send_sms?: boolean;
  send_email?: boolean;
}): Promise<BroadcastCheckResult> {
  return apiFetch<BroadcastCheckResult>("/booking-notes/broadcast/check", {
    method: "POST",
    body: input,
    cache: "no-store",
  });
}

export interface BroadcastSendResult {
  /** 全部被跳过时 null（不记群发记录）。 */
  broadcast_id: number | null;
  recipient_count: number;
  sms_sent: number;
  sms_failed: number;
  email_sent: number;
  email_failed: number;
  /** 收过一模一样消息、这次跳过的（G62）。 */
  skipped?: BroadcastAlreadySent[];
  checked_at?: string;
  /** 置顶 109 W3（后端 ceba9aaa）：按客人的四个数 + 逐单结果。旧后端没有；没人可发时都是 0 / []。 */
  sent?: number;
  failed?: number;
  no_contact?: number;
  not_sent?: number;
  results?: BroadcastOrderResult[];
}

/** 群发逐单结果（置顶 109 W3）：Tracking 群发和 Manifests 群发同一种。 */
export interface BroadcastOrderResult extends OutcomeFields {
  order_number: string;
  sms_status: string | null;
  email_status: string | null;
}

/**
 * ⚠️ 群发：**真实**给每位收件人发短信 / 邮件，并写群发记录。
 * 收过一模一样消息的默认跳过；同一团期同时只能一个群发（409，什么都没发）。
 * /booking-notes/broadcast/send 不在 /api 下，next.config.ts 单独加了这一条转发。
 */
export function sendBroadcast(
  input: BroadcastSendInput,
): Promise<BroadcastSendResult> {
  return apiFetch<BroadcastSendResult>("/booking-notes/broadcast/send", {
    method: "POST",
    body: input,
  });
}
