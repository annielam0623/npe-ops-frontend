/*
 * Dashboard 排班分两组（G411 补 Dashboard；Annie 2026-12-07「Dashboard排班Q1选A，动手」，
 * preview https://claude.ai/artifact/Tr2nZXoKp5rBPEZjSGu5Vv）。整周 Schedule 和 Today's team 共用这里的读法：
 * - 组列表 + 本人所在组：GET /api/schedule/sections（组的顺序一律按 sort_order = Reservation Team 在上，Annie 2026-12-07「reservation team放上面」；my_section 只标 Your team）；
 * - 每组的名单、班次类型：各取一次（?section=<key>）；名单滤掉不在职 / is_test，按名字排（同以前）；
 * - 这一周：GET weeks/{ws}?section=all 一次拿所有组，每组只给看已发布的（草稿 / visible:false 当「还没发布」）。
 * 一个在职的人都没有的组整段不出（已定 3）；只剩一组时不出组名，样子同以前。
 * 旧后端没有 sections 接口（null）⇒ 不带 section 读，同以前（已定 8）。
 */
import { isStatus } from "@/lib/api-errors";
import {
  dashboardScheduleEmployees,
  dashboardScheduleSections,
  dashboardScheduleSettings,
  dashboardScheduleWeek,
  dashboardScheduleWeekAll,
} from "@/lib/schedule-api";
import { sortByName } from "@/lib/schedule-timeline";
import type { ScheduleEmployee, ScheduleSettings, ScheduleWeek } from "@/types";

export interface ScheduleGroup {
  /** 组 key；旧后端（读不到组）= null，读的时候不带 section。 */
  key: string | null;
  label: string;
  /** 看的人自己在这组（my_section）。 */
  mine: boolean;
  settings: ScheduleSettings;
  /** 在职、不是 is_test，按名字排。 */
  employees: ScheduleEmployee[];
}

export interface ScheduleGroups {
  groups: ScheduleGroup[];
  /** 出不出组名：读到组、而且要显示的组不止一个。 */
  showHeadings: boolean;
}

/** 每组这一周：已发布的周（只含这组的班 / 休假），或 null = 还没发布。 */
export type GroupWeeks = Map<string | null, ScheduleWeek | null>;

function visibleEmployees(list: ScheduleEmployee[]): ScheduleEmployee[] {
  // 测试用的人（is_test，Annie 2026-10-30「不要把这两个人显示在dashbroad里」）：后端没滤也不出。
  // 按名字排：接口按排班表的 sort_order 排，Dashboard 照旧按名字（Annie 11-02 拖行题 ⑦B）。
  return sortByName(list.filter((e) => e.is_active && !e.is_test));
}

/** 组 + 每组设置和名单（和哪一周无关）。403 / 404 照旧往外抛（调用的那块自己决定整块不画）。 */
export async function loadScheduleGroups(
  signal?: AbortSignal,
): Promise<ScheduleGroups> {
  const info = await dashboardScheduleSections(signal);
  if (!info || info.sections.length === 0) {
    const [settings, employees] = await Promise.all([
      dashboardScheduleSettings(signal),
      dashboardScheduleEmployees(signal),
    ]);
    return {
      groups: [
        {
          key: null,
          label: "",
          mine: false,
          settings,
          employees: visibleEmployees(employees),
        },
      ],
      showHeadings: false,
    };
  }
  // 组的顺序固定按后端 sections 的顺序（sort_order，fetchScheduleSections 已排好）：
  // Reservation Team 在上、Admin - Office staff 在下（Annie 2026-12-07「reservation team放上面」）。
  // 自己那组只标「Your team」，不再挪到最前。
  const ordered = info.sections;
  const all = await Promise.all(
    ordered.map(async (s) => {
      const [settings, employees] = await Promise.all([
        dashboardScheduleSettings(signal, s.key),
        dashboardScheduleEmployees(signal, s.key),
      ]);
      return {
        key: s.key,
        label: s.label,
        mine: s.key === info.mine,
        settings,
        employees: visibleEmployees(employees),
      };
    }),
  );
  // 一个在职的人都没有的组整段不出（已定 3）；都没人时留第一组（同以前：空表）。
  const groups = all.filter((g) => g.employees.length > 0);
  const shown = groups.length > 0 ? groups : all.slice(0, 1);
  return { groups: shown, showHeadings: shown.length > 1 };
}

/** 这一周每组的排班；没发布 / 员工看不到的组 = null。 */
export async function loadGroupWeeks(
  groups: ScheduleGroups,
  weekStart: string,
  signal?: AbortSignal,
  /**
   * 读周 403 怎么办（只有旧单组接口会 403：员工读没发布的周）：整周 Schedule 当「还没发布」（以前就这样），
   * Today's team 以前整块不画 ⇒ "throw" 往外抛。
   */
  forbidden: "unpublished" | "throw" = "unpublished",
): Promise<GroupWeeks> {
  const out: GroupWeeks = new Map();
  try {
    if (groups.groups.length === 1 && groups.groups[0].key === null) {
      const data = await dashboardScheduleWeek(weekStart, signal);
      // 主管读一个没人排过的周后端会顺手建草稿：Dashboard 只给看已发布的，草稿一律当「还没发布」。
      out.set(null, data.status === "published" ? data : null);
      return out;
    }
    const data = await dashboardScheduleWeekAll(weekStart, signal);
    for (const g of groups.groups) {
      const sec = data.sections.find((s) => s.section === g.key);
      if (!sec || !sec.visible || sec.status !== "published") {
        out.set(g.key, null);
        continue;
      }
      out.set(g.key, {
        ...sec,
        slots: (data.slots ?? []).filter((s) => s.section === g.key),
        time_off: (data.time_off ?? []).filter((t) => t.section === g.key),
      });
    }
    return out;
  } catch (error) {
    // 员工读没发布的周：旧单组接口 403 ⇒ 当「还没发布」（同以前）。
    if (forbidden === "unpublished" && isStatus(error, 403)) {
      for (const g of groups.groups) out.set(g.key, null);
      return out;
    }
    throw error;
  }
}

/** 没发布那一行：分组时前面加组名（已定 3），不分组时同以前。which = "this week" / "next week" / "today"。 */
export function notPublishedLine(
  group: ScheduleGroup,
  showHeadings: boolean,
  which: string,
): string {
  const sentence = `${which}'s schedule hasn't been published yet.`;
  return showHeadings
    ? `${group.label}: ${sentence}`
    : sentence.charAt(0).toUpperCase() + sentence.slice(1);
}
