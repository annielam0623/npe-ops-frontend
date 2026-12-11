import { apiFetch } from "@/lib/api-client";
import { ackGapsQuery } from "@/lib/schedule-gap-ack";
import { shareRequest } from "@/lib/shared-request";
import {
  ALL_SECTIONS,
  fetchScheduleSections,
  sectionQuery,
  type ScheduleSectionsInfo,
} from "@/lib/schedule-sections-api";
import { rememberShiftTypeColors } from "@/lib/schedule-shift-colors";
import { ApiError } from "@/types";
import type {
  ScheduleEmployee,
  ScheduleEmployeeInput,
  ScheduleEmployeeUpdate,
  ScheduleEmployeesResponse,
  SchedulePublishResult,
  ScheduleSendChangesResult,
  ScheduleSettings,
  ScheduleShiftType,
  ScheduleSlot,
  ScheduleTimeOff,
  ScheduleWeek,
  ScheduleWeekChangesError,
  ScheduleWeekChangesResult,
  ScheduleWeekOp,
  ScheduleWorkHours,
  ScheduleWorkWindowInput,
} from "@/types";

/** 工作时段 + 班次类型；所有登录用户都能读，写只有 superadmin（后端挡，前端按 403 隐藏改的入口）。 */
// G411：下面带 `section?` 的函数都是 query ?section=<key>（lib/schedule-sections-api.ts）；不传 = 后端默认 Reservation Team。
export async function fetchScheduleSettings(
  signal?: AbortSignal,
  section?: string,
): Promise<ScheduleSettings> {
  const settings = await apiFetch<ScheduleSettings>("/api/settings/schedule", {
    cache: "no-store",
    signal,
    query: sectionQuery(section),
  });
  // 格子按班次类型存的颜色画（置顶 85）：读到就记下，各处画卡片时按 key 查。
  rememberShiftTypeColors(settings.shift_types);
  return settings;
}

export function updateWorkWindow(
  input: ScheduleWorkWindowInput,
  section?: string,
): Promise<ScheduleSettings> {
  return apiFetch<ScheduleSettings>("/api/settings/schedule/work-window", {
    method: "PUT",
    body: input,
    query: sectionQuery(section),
  });
}

/**
 * Working hours 按星期几（后端 v144，权限 settings.schedule）：整份替换，7 天都要带，回存好的整份。
 * same_every_day=true 时 7 天必须一样，否则 400（原话例如「Same every day is on, so all 7 days must have the same hours.」）。
 */
export function updateWorkHours(
  input: ScheduleWorkHours,
  section?: string,
): Promise<ScheduleWorkHours> {
  return apiFetch<ScheduleWorkHours>("/api/settings/schedule/work-hours", {
    method: "PUT",
    body: input,
    query: sectionQuery(section),
  });
}

export async function fetchScheduleEmployees(
  signal?: AbortSignal,
  /** supervisor 及以上才能要已停用的人（后端对别人会忽略这个参数）。 */
  includeInactive = false,
  section?: string,
): Promise<ScheduleEmployee[]> {
  const result = await apiFetch<ScheduleEmployeesResponse>(
    "/api/schedule/employees",
    {
      cache: "no-store",
      signal,
      query: {
        ...(includeInactive ? { include_inactive: 1 } : {}),
        ...sectionQuery(section),
      },
    },
  );
  return result.employees;
}

/**
 * 改名字 / 邮箱 / 停用（supervisor 及以上）；邮箱改了后端会重新按邮箱对登录账号。
 * G411 换组：body 带 `section`（新组的 key）；原组本周起还有班 ⇒ 409 has_future_shifts（futureShiftsErrorOf 读）。
 */
export function updateScheduleEmployee(
  id: number,
  input: ScheduleEmployeeUpdate,
): Promise<ScheduleEmployee> {
  return apiFetch<ScheduleEmployee>(`/api/schedule/employees/${id}`, {
    method: "PUT",
    body: input,
  });
}

/**
 * 存排班表的员工顺序（schedule.edit；后端 schedule-employee-flags）：在用的人整份按新顺序给，缺人 / 多人 / 重复 ⇒ 400 原话。
 * 不改周的 version、不发通知。回来的是在用的人（新顺序，带 sort_order）。
 */
export async function saveScheduleEmployeeOrder(
  employeeIds: number[],
  section?: string,
): Promise<ScheduleEmployee[]> {
  const result = await apiFetch<ScheduleEmployeesResponse>(
    "/api/schedule/employees/order",
    {
      method: "PUT",
      body: { employee_ids: employeeIds },
      query: sectionQuery(section),
    },
  );
  return result.employees;
}

/** admin / supervisor 加人；重名不挡（同名同姓现实里会有），后端只按 id 认人。 */
export function addScheduleEmployee(
  input: ScheduleEmployeeInput,
  section?: string,
): Promise<ScheduleEmployee> {
  return apiFetch<ScheduleEmployee>("/api/schedule/employees", {
    method: "POST",
    body: input,
    query: sectionQuery(section),
  });
}

/**
 * 查一周的排班。staff 查还没发布的周会 403（D5：员工只看已发布的整周）；
 * supervisor 及以上任何时候都能查（草稿也能看自己正在排的）。
 * 这一周第一次打开、之前没存过任何时段时，服务端直接照上一周复制一份当起点（`copied_from` 会非空），
 * 不需要前端另外调「复制上一周」。
 */
export function fetchScheduleWeek(
  weekStart: string,
  signal?: AbortSignal,
  section?: string,
): Promise<ScheduleWeek> {
  return apiFetch<ScheduleWeek>(`/api/schedule/weeks/${weekStart}`, {
    cache: "no-store",
    signal,
    query: sectionQuery(section),
  });
}

/** 新增 / 改班次类型要送的字段（置顶 85）；默认时间两个都给 = 设置，两个都 null = 不设。 */
export interface ShiftTypeInput {
  label: string;
  sort_order: number;
  default_start_time: string | null;
  default_end_time: string | null;
  /** 旧后端不认这个字段会忽略（payload.get），新后端不认得的颜色名 400。 */
  color?: string;
}

/**
 * 新增班次类型（settings.schedule = Super Admin，后端 POST …/shift-types）。key 前端从名字生成
 * （`shiftTypeKeyFor`）；后端照旧查重，重了 400「Shift type "x" already exists.」。
 */
export function createShiftType(
  input: ShiftTypeInput & { key: string },
  section?: string,
): Promise<ScheduleShiftType> {
  return apiFetch<ScheduleShiftType>("/api/settings/schedule/shift-types", {
    method: "POST",
    body: input,
    query: sectionQuery(section),
  });
}

/**
 * G427（Annie 2026-12-08「全改，只改今天起，不直接通知」）：默认时间改成一组新的时间时，后端同一个事务把这个班次、
 * 本组、今天（LA）起的排班都改成新时间，响应多带 carried。没改到 = {slots_updated: 0, weeks: []}；旧后端不带。
 * 拒绝整批不存：409 locked（别人正在编辑其中一周）/ rule_violation（violations 同其它保存接口）。
 * 契约：后端 docs/interfaces/schedule-shift-time-carry-2026-12-09.md。
 */
export interface ShiftTimeCarried {
  slots_updated: number;
  weeks: {
    week_start: string;
    status: "draft" | "published";
    slots_updated: number;
  }[];
}

/** 改名 / 排序 / 停用 / 默认时间 / 颜色，整行一起送（同 updateShiftTypeDefaults：缺的字段不让后端猜）。key 不变。 */
export function updateShiftType(
  key: string,
  input: ShiftTypeInput & { is_active: boolean },
  section?: string,
): Promise<ScheduleShiftType & { carried?: ShiftTimeCarried }> {
  return apiFetch<ScheduleShiftType & { carried?: ShiftTimeCarried }>(
    `/api/settings/schedule/shift-types/${encodeURIComponent(key)}`,
    { method: "PUT", body: input, query: sectionQuery(section) },
  );
}

/**
 * 从名字生成 key（preview Q3：小写、空格换 _、最多 20 字，重了加 _2、_3…）。
 * 只留 a–z / 0–9 / _；名字里一个字母数字都没有时用 shift。`taken` = 已有的 key（含停用的、这次新加的）。
 */
export function shiftTypeKeyFor(
  label: string,
  taken: Iterable<string>,
): string {
  const used = new Set(taken);
  const base =
    label
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "_")
      .replace(/[^a-z0-9_]/g, "")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 20)
      .replace(/_$/, "") || "shift";
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const tail = `_${n}`;
    const key = `${base.slice(0, 20 - tail.length)}${tail}`;
    if (!used.has(key)) return key;
  }
}

/**
 * 发布这一周（supervisor 及以上）。有空档时后端照样拒（400，body 里带 gaps），
 * 不是只靠前端挡——绕过页面直接调也一样被挡（任务包验收第 5 条）。
 * 已发布的周也能再点一次：等同于重新发布 + 重发通知（后端 -84 2026-10-16 定，编辑已发布的周不自动重发）。
 */
export function publishScheduleWeek(
  weekStart: string,
  opts: { allowGaps?: boolean; section?: string; ackGaps?: boolean } = {},
): Promise<SchedulePublishResult> {
  // Publish anyway（Annie 2026-10-29 Q1：admin 及以上）：带 allow_gaps，有空档也发布；权限后端再判一次。
  // 形状照 preview https://claude.ai/artifact/CJaXdFkBS5S4g97gjtxuD8 「需要后端」B1，后端定稿后核对。
  // 12-10 Allow gaps（契约 §3）：空档全在 Allow gaps 的日子里 ⇒ 能发布的人按 Got it，带 ?ack_gaps=true（不要 admin）。
  const query = { ...sectionQuery(opts.section), ...ackGapsQuery(opts.ackGaps) };
  return apiFetch<SchedulePublishResult>(
    `/api/schedule/weeks/${weekStart}/publish`,
    opts.allowGaps
      ? { method: "POST", body: { allow_gaps: true }, query }
      : { method: "POST", query },
  );
}

/** POST weeks/{ws}/slots/bulk 里一个班（后端只认这六个键）。 */
export interface ScheduleBulkSlot {
  date: string;
  shift_type: string;
  start_time: string;
  end_time: string;
  employee_id: number | null;
  note: string | null;
}

export interface ScheduleBulkResult {
  week_start: string;
  status: "draft" | "published";
  deleted: number;
  slots: ScheduleSlot[];
  lock_token?: string | null;
}

/**
 * 整周批量（后端 schedule-published-bulk 9a41d099，docs/interfaces/schedule-rules-bulk-2026-10-18.md §2）：
 * `replace: true` 先删这一组这一周的全部班（七天，含过去的天；请假不动），再建 `slots`；`slots: []` = 清空这一周。
 * 已发布的周也可以：不通知、不查新空档（Publish again 再拦），算未发送的改动。一个事务；带这一周的 lock_token。
 */
export function bulkReplaceScheduleWeek(
  weekStart: string,
  body: { slots: ScheduleBulkSlot[]; lock_token: string | null },
  section?: string,
): Promise<ScheduleBulkResult> {
  return apiFetch<ScheduleBulkResult>(`/api/schedule/weeks/${weekStart}/slots/bulk`, {
    method: "POST",
    body: { slots: body.slots, replace: true, lock_token: body.lock_token },
    query: sectionQuery(section),
  });
}

/**
 * 整周一个 Save（Annie 2026-10-29「你不会用缓存么」「4项全部动手」第 3 项；B9 preview
 * https://claude.ai/artifact/AY3vC6WaeLmTQgTx3BZi79 ，后端 G218）：页面上暂存的拖班 / 加删 / 改时间 / 备注，一次存完。
 * 整批一个事务：一条不过就一样都不存。出错回包见 `ScheduleWeekChangesError`（`changesErrorOf` 读）：
 * 409 locked / stale / coverage_gap、400 带 op_index。
 */
export function saveScheduleWeekChanges(
  weekStart: string,
  body: {
    lock_token: string | null;
    base_version: string | null;
    ops: ScheduleWeekOp[];
  },
  section?: string,
  /** 12-10 Allow gaps：按了 Got it 再存一次时带 ack_gaps=true。 */
  ack?: boolean,
): Promise<ScheduleWeekChangesResult> {
  return apiFetch<ScheduleWeekChangesResult>(
    `/api/schedule/weeks/${weekStart}/changes`,
    {
      method: "POST",
      body,
      query: { ...sectionQuery(section), ...ackGapsQuery(ack) },
    },
  );
}

/**
 * 读 …/changes 的出错回包。FastAPI 的 HTTPException(409, {...}) 回的是 {detail: {...}}，
 * 也兼容直接平铺 {detail: "…", code, …}。读不出来 = null（照普通错误处理）。
 */
export function changesErrorOf(
  error: unknown,
): ScheduleWeekChangesError | null {
  if (!(error instanceof ApiError)) return null;
  const body = error.body as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return null;
  const inner = body.detail;
  if (inner && typeof inner === "object") {
    const e = inner as Partial<ScheduleWeekChangesError>;
    return typeof e.detail === "string"
      ? (e as ScheduleWeekChangesError)
      : null;
  }
  return typeof inner === "string"
    ? ({ ...body, detail: inner } as ScheduleWeekChangesError)
    : null;
}

/**
 * 发布前把这个人改动的班单独发给本人确认（Annie 2026-10-29「员工确认，同意推荐，动手」）。只发本人，不发主管；
 * 正式 Publish again 时照样再发。没有邮箱回 400 原话。形状照 preview https://claude.ai/artifact/NfWdfaxPUSS6SR8PGmxNrv 暂定。
 */
export function sendScheduleChanges(
  weekStart: string,
  employeeId: number,
  section?: string,
): Promise<ScheduleSendChangesResult> {
  return apiFetch<ScheduleSendChangesResult>(
    `/api/schedule/weeks/${weekStart}/employees/${employeeId}/send-changes`,
    { method: "POST", query: sectionQuery(section) },
  );
}

/**
 * Dashboard 用的共用读法（页面提速，Annie 2026-11-05「改变速度的三步，动手」）：Today's team 和 Schedule 两块
 * 都要设置、名单、这一周，原来各发一遍；现在 15 秒内共用一份（失败不留）。
 * Staff Schedule 页本身要改完马上看到新数据，照旧用上面不共用的那几个。
 */
const DASHBOARD_SHARE_MS = 15_000;

/** G411：带 section 时读那一组（每组一份缓存）；不带 = 后端默认 Reservation Team（旧后端 / 读不到组时）。 */
export function dashboardScheduleSettings(
  signal?: AbortSignal,
  section?: string,
): Promise<ScheduleSettings> {
  return shareRequest(
    `dashboard:schedule-settings:${section ?? ""}`,
    () => fetchScheduleSettings(undefined, section),
    DASHBOARD_SHARE_MS,
    signal,
  );
}

export function dashboardScheduleEmployees(
  signal?: AbortSignal,
  section?: string,
): Promise<ScheduleEmployee[]> {
  return shareRequest(
    `dashboard:schedule-employees:${section ?? ""}`,
    () => fetchScheduleEmployees(undefined, false, section),
    DASHBOARD_SHARE_MS,
    signal,
  );
}

/** 组列表 + 本人所在组（Dashboard 两块共用）；旧后端 ⇒ null。 */
export function dashboardScheduleSections(
  signal?: AbortSignal,
): Promise<ScheduleSectionsInfo | null> {
  return shareRequest(
    "dashboard:schedule-sections",
    () => fetchScheduleSections(),
    DASHBOARD_SHARE_MS,
    signal,
  );
}

/** GET weeks/{ws}?section=all 的回包（契约 §4）：每组状态在 sections[]，slots / time_off 平铺、每项带 section。 */
export interface ScheduleWeekAll {
  section: "all";
  week_start: string;
  sections: (
    | (ScheduleWeek & { section: string; visible: true })
    | { section: string; visible: false }
  )[];
  slots: (ScheduleSlot & { section?: string })[];
  time_off?: (ScheduleTimeOff & { section?: string })[];
}

/**
 * G411 Dashboard 分两组（Annie 2026-12-07「Dashboard排班Q1选A，动手」）：一次读这一周所有组。
 * 员工看不到的草稿周那组是 {section, visible: false}，不会整个 403。
 */
export function dashboardScheduleWeekAll(
  weekStart: string,
  signal?: AbortSignal,
): Promise<ScheduleWeekAll> {
  return shareRequest(
    `dashboard:schedule-week-all:${weekStart}`,
    () =>
      apiFetch<ScheduleWeekAll>(`/api/schedule/weeks/${weekStart}`, {
        cache: "no-store",
        query: { section: ALL_SECTIONS },
      }),
    DASHBOARD_SHARE_MS,
    signal,
  );
}

export function dashboardScheduleWeek(
  weekStart: string,
  signal?: AbortSignal,
): Promise<ScheduleWeek> {
  return shareRequest(
    `dashboard:schedule-week:${weekStart}`,
    () => fetchScheduleWeek(weekStart),
    DASHBOARD_SHARE_MS,
    signal,
  );
}
