/**
 * Content Studio › White Label（Annie 2026-12-20「White Label 全部同意推荐，动手」，
 * preview https://claude.ai/artifact/EJmpehWK7Z8ezSb5vXtJgH ）。
 *
 * 字段 = 后端正式形状（后端子窗口-72 2026-12-21，app/services/white_label.py _view）。
 */

/** 一家运营方（后端 operator_profiles）：NPE（默认，is_default）或一家合作方。内容和 NPE 一套，只换这些运营方信息。 */
export interface WhiteLabelPartner {
  id: number;
  /** 后端内部名（页面不显示）。 */
  slug?: string;
  is_default: boolean;
  /** 合作方在本页的名字（切换按钮上的字），只在这一页用；NPE 可以没有。 */
  label: string | null;
  /**
   * 下面 7 项（含 website）：合作方的值 null = 「Use NPE」（发送时按格退回 NPE 当前的值，后端 2f 确认）；字符串 = 自己的值。
   * NPE 自己一律是字符串。
   */
  operator_name: string | null;
  cs_phone: string | null;
  cs_email: string | null;
  /**
   * 网址（{operator_website}、邮件页脚的网址和它的链接；Annie 2026-12-21「网址显示和链接都换成partner的」）。
   * 以 www. / http:// / https:// 开头；合作方 null = Use NPE。后端 operator_profiles.website。
   */
  website?: string | null;
  /** 每条给客人的短信开头的品牌词（例「Gray Line」）。 */
  sms_brand: string | null;
  /** 邮件 From 显示名；发件地址不变。 */
  email_sender_name: string | null;
  /** 邮件 Reply-To。NPE：Tour 邮件的 Reply-To；合作方：Tour 和门票都用这一个（W2）。 */
  reply_to: string | null;
  /** 只有 NPE 有：门票邮件的 Reply-To（W1）。合作方一律 null。 */
  reply_to_tickets: string | null;
  /**
   * logo 图片地址。合作方：只有自己有 logo 时才有值（没有 = null = Use NPE）；NPE：客人现在看到的图。
   * 后端若只给 has_logo，前端用公开的 /brand/{id}/logo。
   */
  logo_url?: string | null;
  has_logo?: boolean;
  /** 自己 logo 的大小（字节，没有 = 0）。页面没用。 */
  logo_bytes?: number;
  /** 后端有，页面不出（下面的 live 才是开关）；NPE 不能关。 */
  active?: boolean;
  /**
   * 上线开关（Annie 2026-12-22「White Label 开关动手」，样稿 https://claude.ai/artifact/R31j4F4j3Z9iWBbVXudJUs）：
   * 合作方默认 false = 真实发送和客人页一律按 NPE，只有 Settings › Test send 按它出；true 且勾了 agent 才换成它。
   * NPE 恒 true（不出开关）。旧后端没有这个键 = 当作关。改走 PUT …/live（只有 Super Admin）。
   */
  live?: boolean;
  updated_by: string | null;
  updated_at: string | null;
  /** 挂在这家的 Rezdy agent（页面按 rezdy-agents 列表的 operator_id 算，这里只做参考）。 */
  agents?: WhiteLabelAgentLink[];
}

export interface WhiteLabelAgentLink {
  reseller_id: string;
  agent_name: string;
  created_at: string | null;
  created_by: string;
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
  | "website"
  | "sms_brand"
  | "email_sender_name"
  | "reply_to"
  | "reply_to_tickets"
>;
