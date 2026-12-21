/**
 * Content Studio › White Label（Annie 2026-12-20「White Label 全部同意推荐，动手」，
 * preview https://claude.ai/artifact/EJmpehWK7Z8ezSb5vXtJgH ）。
 *
 * ⚠️ TODO(white-label-api)：后端（AWS2-2f）给的路径已对上，字段名明天定；下面的字段名是前端暂定的，定了以后照实改。
 */

/** 一家运营方（后端 operator_profiles）：NPE（默认，is_default）或一家合作方。内容和 NPE 一套，只换这些运营方信息。 */
export interface WhiteLabelPartner {
  id: number;
  is_default: boolean;
  /** 合作方在本页的名字（切换按钮上的字），只在这一页用；NPE 可以没有。 */
  label: string | null;
  /**
   * 下面 6 项：合作方的值 null = 「Use NPE」（发送时按格退回 NPE 当前的值，后端 2f 确认）；字符串 = 自己的值。
   * NPE 自己一律是字符串。
   */
  operator_name: string | null;
  cs_phone: string | null;
  cs_email: string | null;
  /** 每条给客人的短信开头的品牌词（例「Gray Line」）。 */
  sms_brand: string | null;
  /** 邮件 From 显示名；发件地址不变。 */
  email_sender_name: string | null;
  /** 邮件 Reply-To。NPE：Tour 邮件的 Reply-To；合作方：Tour 和门票都用这一个（W2）。 */
  reply_to: string | null;
  /** 只有 NPE 有：门票邮件的 Reply-To（W1）。合作方一律 null。 */
  reply_to_tickets: string | null;
  /** logo 图片地址（后端若只给 has_logo，前端用公开的 /brand/{id}/logo）。合作方没有自己的 logo = 用 NPE 的 logo。 */
  logo_url?: string | null;
  has_logo?: boolean;
  /** 后端有，页面不出开关（Annie：不加开关，勾了 agent 才算在用）。 */
  active?: boolean;
  updated_by: string | null;
  updated_at: string | null;
}

/** 打勾用的 Rezdy agent（后端从 Order List 已有订单里汇总），带现在挂在哪一家（一个 agent 只能属于一家，W3）。 */
export interface RezdyAgent {
  reseller_id: string;
  agent_name: string;
  orders?: number;
  operator_id: number | null;
  operator_name: string | null;
}

/** PUT / POST 写进去的字段（agent、logo 走各自的接口）。 */
export type WhiteLabelOperatorInput = Pick<
  WhiteLabelPartner,
  | "label"
  | "operator_name"
  | "cs_phone"
  | "cs_email"
  | "sms_brand"
  | "email_sender_name"
  | "reply_to"
  | "reply_to_tickets"
>;
