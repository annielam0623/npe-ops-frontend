import type { MorningTrackingRow } from "./morning-tracking";

/**
 * White Label 合作方的 Morning Pickup 页（Annie 2026-12-22「Gray Line 页动手」，preview A1Fq2p3oHwqVPLjmZBNgU8 v2）。
 * 形状 = 后端子窗口-c9 app/routers/partner.py + app/services/partner_tracking.py（WIP f70e636e）。
 */

/** 页面顶上的公司：名字拼标题「Morning Pickup — {name}」。 */
export interface PartnerOperator {
  id: number;
  name: string;
  logo_url: string | null;
}

/** GET /api/partner/context：只有开着的、绑了公司的 White Label 账号是 true；其余 null / false。 */
export interface PartnerContext {
  operator: PartnerOperator | null;
  morning_tracking: boolean;
}

/**
 * GET /api/partner/morning-tracking?date=（Super Admin 预览加 &operator_id=）。
 * rows 同 staff tracking 的行，只留这家的单；live_url 换成合作方的 live-map 地址（绝对地址，没地图 ""）。
 */
export interface PartnerMorningTracking {
  date: string;
  operator: PartnerOperator;
  /** 能看的日子：今天往前 7 天到明天（Q2 B）。 */
  date_range: { min: string; max: string; today: string };
  tracking_window: { end_minute: number; end_label: string };
  rows: MorningTrackingRow[];
}

/** GET /api/team/partner-operators（只 Super Admin）：不含 NPE、不含停用的。label 空时后端退回 name。 */
export interface PartnerOperatorOption {
  id: number;
  label: string;
  name: string;
  live: boolean;
}
