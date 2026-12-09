/*
 * G382 排班总览（Settings › Human Resource › Schedule）的接口形状。
 * 契约：后端 npe-confirmation-service task/g382-hr-schedule @ 77404fa0 docs/g382-hr-schedule/interface.md（2.1 / 2.2）。
 * 字段只加不删；version 是字符串（schedule_weeks.updated_at 的 ISO 文本），存的时候原样当 base_version 带回。
 */
import type { HolidayDay } from "@/lib/holiday-comp-api";
import type { LeaveCategory, OverviewLeaveRequest, TimeOffOp } from "@/lib/schedule-leave-api";
import type { WeekConfirmations } from "@/lib/schedule-confirm-api";

import type {
  ScheduleGap,
  ScheduleSlot,
  ScheduleTimeOff,
  ScheduleViolation,
  ScheduleWeekChangesResult,
  ScheduleWeekOp,
  ScheduleWeekStatus,
} from "./schedule";

export type { LeaveCategory };

/** 2.1 weeks_info 一行。 */
export interface OverviewWeekInfo {
  week_start: string;
  /** 还没建的周 = null（interface.md §2.1，后端 86 bf80cd51）。 */
  status: ScheduleWeekStatus | null;
  /** 还没建的周 = null；要改这一周先 GET weeks/{w} 建出来。 */
  version: string | null;
  published_with_gaps: boolean;
  /** 后端 hr-schedule-range-fields（2026-12-03，后端 main 51f92354）：没发布 / 没建的周 null；旧后端没有。 */
  published_at?: string | null;
  /** 发布以后又改过、还没重新发布（没有 schedule.edit 的人恒 false）；旧后端没有。 */
  has_unsent_changes?: boolean;
  /** G411：range 用 section=all 时每组各一行、带组 key；只问一组时可能没有。 */
  section?: string;
}

/** 2.1 employees 一行（已按 sort_order、名字排好，含停用的人）。 */
export interface OverviewEmployee {
  id: number;
  name: string;
  is_active: boolean;
  /** 后端 hr-schedule-range-fields（2026-12-03）：空 / null ⇒ 发布框列为「排了班但没邮箱」；旧后端没有。 */
  email?: string | null;
  /** 测试用的人 ⇒ 名字下标「Test」，不算空档覆盖。 */
  is_test?: boolean;
  /** false ⇒ 标「Not counted」、卡片变淡，不算空档覆盖（键名照旧接口，不是 counts_toward_coverage）。 */
  counts_for_coverage?: boolean;
  /** G411：所属组的 key；旧后端没有 = Reservation Team。 */
  section?: string;
}

/**
 * 2.1 change_requests 每周一项 = GET weeks/{w}/confirmations 那一份 + week_start。
 * G411：section=all 时每组每周一项，带 section。
 */
export type OverviewChangeRequests = WeekConfirmations & {
  week_start: string;
  section?: string;
};

/** GET /api/schedule/range?from=&weeks= 的回包。 */
export interface ScheduleRange {
  from: string;
  weeks: number;
  can_edit: boolean;
  can_publish: boolean;
  can_manage_leave_types: boolean;
  weeks_info: OverviewWeekInfo[];
  employees: OverviewEmployee[];
  slots: ScheduleSlot[];
  time_off: ScheduleTimeOff[];
  gaps: ScheduleGap[];
  violations: ScheduleViolation[];
  leave_requests: OverviewLeaveRequest[];
  /** G429：这几周里的公司假日（用公司假日的组才有，Res team []；老后端没有）。 */
  holidays?: HolidayDay[];
  /** can_edit=false 时 []。 */
  change_requests: OverviewChangeRequests[];
}

/** range/changes 的 op = 班的 op + 录 / 删假。 */
export type RangeOp = ScheduleWeekOp | TimeOffOp;

/** POST /api/schedule/range/changes 的请求体。只录 / 删假的周也要列（不查锁和版本）。 */
export interface RangeChangesBody {
  weeks: {
    week_start: string;
    lock_token: string | null;
    base_version: string | null;
  }[];
  ops: RangeOp[];
}

/** 2.2 成功回包；weeks 只含有班 op 的周。 */
export interface RangeChangesResult {
  weeks: Record<string, ScheduleWeekChangesResult>;
  /** 周锁加固（week-lock-hardening 2026-11-27）：列出的每一周现在的 token（锁过期被当场重占时是新的）；旧后端没有。 */
  lock_tokens?: Record<string, string>;
  time_off: ScheduleTimeOff[];
  /** 还存在的旧违规。 */
  violations: ScheduleViolation[];
}
