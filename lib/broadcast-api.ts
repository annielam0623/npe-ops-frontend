import { apiFetch } from "@/lib/api-client";
import type { OutcomeFields } from "@/lib/send-outcome";
import type { BroadcastChannel, NoConfirmLink } from "@/types";

export type { BroadcastChannel, NoConfirmLink } from "@/types";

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

/**
 * 两个群发对话框（Main manifest Send message、Tracking Broadcast）SMS / Email 框下面「Insert:」的占位符
 * （Annie 2026-12-23「confirm_link 选A，动手」：照 Content Studio 群发模板的 InsertBar，多一个 + confirm_link）。
 * G489（Annie 2026-12-28「邮件统一改成全名，短信不动，动手」）：短信用 {first_name}，邮件用 {full_name}（名 + 姓）；
 * 短信里写 {full_name} 后端回 400。以前存的邮件模板里的 {first_name} 照旧能用，只是不再给这个键。
 */
export const BROADCAST_SMS_VARS = [
  "{first_name}",
  "{tour_date}",
  "{confirm_link}",
];
export const BROADCAST_EMAIL_VARS = [
  "{full_name}",
  "{tour_date}",
  "{confirm_link}",
];

const CH_NAME = (c: BroadcastChannel) => (c === "sms" ? "SMS" : "Email");

/** 「SMS, Email」：Review 表 Not sent 一列（照后端 channels）。 */
export function channelList(channels: readonly BroadcastChannel[]): string {
  return (["sms", "email"] as const)
    .filter((c) => channels.includes(c))
    .map(CH_NAME)
    .join(", ");
}

/** 只留这次勾了的渠道（旧回包 / 防御）；一个都不剩的单不列。 */
export function tickedNoLink(
  list: readonly NoConfirmLink[] | undefined,
  sendSms: boolean,
  sendEmail: boolean,
): NoConfirmLink[] {
  return (list ?? [])
    .map((x) => ({
      ...x,
      channels: (x.channels ?? []).filter((c) =>
        c === "sms" ? sendSms : sendEmail,
      ),
    }))
    .filter((x) => x.channels.length);
}

/**
 * Review 黄框（preview 3EogD6auWQUz6y9VS3GWp8 v3 第 2 节原文）：第一句粗体、第二句按哪份正文用到 {confirm_link} 三选一。
 * smsUses / emailUses = 勾了这个渠道而且正文用到 {confirm_link}。
 */
export function noLinkNote(
  count: number,
  {
    smsUses,
    emailUses,
    sendSms,
    sendEmail,
  }: { smsUses: boolean; emailUses: boolean; sendSms: boolean; sendEmail: boolean },
): { head: string; body: string } {
  const head = `${count} ${count === 1 ? "order has" : "orders have"} no confirmation link for this tour date.`;
  const which =
    smsUses && emailUses
      ? "They will not get the SMS or the email, because both texts use {confirm_link}."
      : smsUses
        ? `They will not get the SMS, because the SMS text uses {confirm_link}.${sendEmail ? " They still get the email." : ""}`
        : `They will not get the email, because the email text uses {confirm_link}.${sendSms ? " They still get the SMS." : ""}`;
  return {
    head,
    body: `${which} Send them a tour confirmation first, or write to them without {confirm_link}.`,
  };
}

/**
 * 发完结果另起的一句（preview 第 3 节原文）：「No confirmation link 3 (not sent by SMS or email): R0123460 Lee / Amy, …」。
 * 不跟「Skipped N (already got this message)」混。每单渠道一样时写在括号里；不一样时写在每单后面。
 */
export function noLinkResultLine(
  list: readonly NoConfirmLink[],
  nameOf: (order: string) => string,
): string {
  const key = (x: NoConfirmLink) => channelList(x.channels);
  const same = list.every((x) => key(x) === key(list[0]));
  const words = (x: NoConfirmLink) =>
    x.channels.length > 1 ? "SMS or email" : x.channels[0] === "sms" ? "SMS" : "email";
  const who = list
    .map((x) => {
      const name = nameOf(x.order_number) || x.customer_name || "";
      return `${x.order_number}${name ? ` ${name}` : ""}${same ? "" : ` (${words(x)})`}`;
    })
    .join(", ");
  return `No confirmation link ${list.length}${same && list.length ? ` (not sent by ${words(list[0])})` : ""}: ${who}.`;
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
  /** {confirm_link}（后端 fd3877f9）：没有确认链接的单；这里只有单号，channels = 勾了、用到它的渠道全算。 */
  no_confirm_link?: NoConfirmLink[];
  /** 找到的确认链接里最长几个字：估短信长度时代替 {confirm_link}。 */
  confirm_link_max_chars?: number;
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
  /** {confirm_link}：没有确认链接、那个渠道没发的单（不混进 skipped）。 */
  no_confirm_link?: NoConfirmLink[];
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
