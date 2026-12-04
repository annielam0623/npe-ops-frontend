/*
 * 对照表 23 / 26（Annie 2026-12-03「以前的所有功能都必须保留」）：照旧 /schedule 的 rule-checks.ts，用页面草稿算，
 * - 26：超了 Max people on a shift 的那天列头琥珀一行「Close 2 (max 1)」，那几张卡琥珀框（旧 WG:421-434、980）。
 *   后端 range/changes 对这种新违规回 409 rule_violation 拦下（后端 b4 核过，Annie 11-25 G382 Q4 A，故意的），
 *   提示照样标（12-03 定）：改的时候就看得到，不用等 Save 被拒。
 * - 23：超了每周工时提醒的人，名字下「N h this week」（旧 WG:686-694；后端只提醒，不拦）。
 * 算法、口径全在 components/schedule/rule-checks.ts（过去的日子不标、只算派了人的班），这里只把草稿的形状换过去。
 */
import { ruleChecks } from "@/components/schedule/rule-checks";
import type { Rule } from "@/lib/schedule-engine";
import type { ScheduleEmployee, ScheduleShiftType, ScheduleSlot } from "@/types";
import type { OverviewEmployee } from "@/types/schedule-overview";

import type { DraftSlot, Key } from "./draft";

export interface WeekChecks {
  overByDate: Map<string, { type: string; label: string; count: number; max: number }[]>;
  overKeys: Set<Key>;
  overHours: Map<number, number>;
}

export function weekChecks(
  rules: Rule[] | null,
  week: string,
  slots: readonly DraftSlot[],
  employees: readonly OverviewEmployee[],
  shiftTypes: ScheduleShiftType[],
): WeekChecks {
  const keys: Key[] = [];
  const asSlots: ScheduleSlot[] = slots.map((s, i) => {
    keys.push(s.key);
    return {
      id: i,
      date: s.date,
      shift_type: s.shift_type,
      start_time: s.start_time,
      end_time: s.end_time,
      employee_id: s.employee_id,
      note: s.note,
      updated_by: null,
      updated_at: null,
    };
  });
  const people = employees.map((e) => ({ ...e, email: e.email ?? "" }) as ScheduleEmployee);
  const c = ruleChecks(rules ?? undefined, week, asSlots, people, undefined, shiftTypes);
  return {
    overByDate: c.overByDate,
    overKeys: new Set([...c.overSlot].map((i) => keys[i])),
    overHours: c.overHours,
  };
}
