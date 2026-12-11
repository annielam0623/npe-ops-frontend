"use client";

import { ResponsesCard } from "@/components/schedule/responses-card";
import { weekStartYmd } from "@/lib/la-date";
import type { Rule } from "@/lib/schedule-engine";
import type { ScheduleEmployee, ScheduleShiftType } from "@/types";
import type { ScheduleRange } from "@/types/schedule-overview";

/**
 * 总览里的 Responses 卡（旧 Staff Schedule schedule-view.tsx:1407-1427 搬过来，Annie 2026-12-03「以前的所有功能都必须保留」，对照表 56）：
 * 每一周一张（那周没发过确认、也没有发布后的换班，卡片自己不显示），做法全照旧卡——每人的回应、往来记录、请求画在卡片自己的周表里、
 * 发布后的换班 Approve / Decline 先暂存按 Save（G298），草稿周的请求点了就存（旧做法，05 2026-12-03 定不改）。
 * 数据：GET /api/schedule/weeks/{w}/confirmations（卡片自己读）；班用总览读到的 range.slots（已存的，同旧页 readyWeek.slots）。
 * 批了 / 拒了 ⇒ 后端改班、记 History、通知员工 ⇒ 这里重读 range（周表、提醒栏跟着变）。
 */
export function ResponsesCards({
  range,
  weeks,
  shiftTypes,
  beforeEdit,
  onChanged,
  onUnauthorized,
  section,
  rules,
}: {
  /** 12-10 Allow gaps：这一组的规则（Got it 框写规则名用）。 */
  rules?: readonly Rule[] | null;
  /** G411：当前组（不带 = Reservation Team）。 */
  section?: string;
  range: ScheduleRange;
  weeks: string[];
  shiftTypes: ScheduleShiftType[];
  /** 动手前：有没存的排班改动就拦下（批了会重读整段，草稿会丢）、再占住这一周的锁。 */
  beforeEdit: (week: string) => Promise<boolean>;
  onChanged: () => void;
  onUnauthorized: () => void;
}) {
  const employees: ScheduleEmployee[] = range.employees
    .filter((e) => e.is_active)
    .map((e) => ({ ...e, email: "" }));
  return (
    <>
      {weeks.map((w) => (
        <ResponsesCard
          key={w}
          tone="light"
          section={section}
          rules={rules}
          weekStart={w}
          canEdit
          employees={employees}
          slots={range.slots.filter((s) => weekStartYmd(s.date) === w)}
          shiftTypes={shiftTypes}
          published={range.weeks_info.find((x) => x.week_start === w)?.status === "published"}
          onChanged={onChanged}
          onUnauthorized={onUnauthorized}
          beforeEdit={() => beforeEdit(w)}
        />
      ))}
    </>
  );
}
