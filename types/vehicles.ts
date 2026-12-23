/** Settings → Vehicles（后端 app/routers/vehicles.py）。全部 require_admin。 */
export interface Vehicle {
  id: number;
  van_no: string;
  /** 空 = 没有 GPS（客人页不显示实时地图）。 */
  samsara_url: string;
  is_active: boolean;
  notes: string;
  seats: number | null;
  /**
   * Caps：这台车最多能坐几位（Annie 2026-12-22「在vehicle那里加一列，显示caps，就是这台车最大的容量，然后现在的seats就是我们默认的」）。
   * Dispatch 的 Bus 车卡可以当天加座位到这个数。空 = 没设（Dispatch 照旧规则）。旧后端没有这个键 = 没设。
   */
  caps?: number | null;
  /** 排车里用过这台车的天数。 */
  scheduled_days: number;
  /** staff 自加列的值：{列 id（字符串）: 文字}。隐藏列的值也在。 */
  custom: Record<string, string>;
}

/** staff 自加的列（只收文字；不删，只隐藏）。 */
export interface VehicleColumn {
  id: number;
  label: string;
  is_hidden: boolean;
  /**
   * G363：这一列是车型（Payroll 按跑团那天的车型给司机导游加钱）。按这个标记找，不看列名；最多一列。
   * 后端没上时没有这个键（当 false）。
   */
  is_model?: boolean;
}

/** 新增 / 修改送的整行（服务端整行存：seats 漏了会被清空）。 */
export interface VehicleInput {
  van_no: string;
  samsara_url: string;
  seats: string;
  /** 同 seats 整行存：一直送（空串 = 没设）。 */
  caps: string;
  notes: string;
  /** 改车号时必须带 true。 */
  confirm_rename?: boolean;
  /** 自加列：只动送来的列；空串 = 清空那一格。不送 = 一格都不动。 */
  custom?: Record<string, string>;
}

export interface VehicleLogEntry {
  id: number;
  entity_id: string | null;
  label: string;
  action: "create" | "update" | "rename" | "deactivate" | "reactivate" | string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  actor: string;
  actor_name: string;
  created_at: string | null;
}
