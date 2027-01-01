import type {
  DailyTask,
  LunchDetail,
  LunchTotals,
  TaskTemplate,
} from "@/types";

/**
 * DOR Lunch 订餐快照（Annie 2026-12-21「Lunch 订餐快照动手」，preview https://claude.ai/artifact/1BqVd5viUzZbr7z4jtEeTP；
 * Q1 A 第二天的团 / Q2 Ordered 存整团合计、每台车详情照显示那台车的数 / Q3 去掉 Submit lunch / Q4 A / Q5 A / Q6 A）。
 *
 * 键名照后端 G462 正式接口形状（后端子窗口-c8 12-21 发，字段名不会再改；后端代码还没上线）。后端的键都只在这个文件里读，
 * 页面组件不直接碰；后端没带这些键（旧后端）⇒ 各处照现在的样子，不出新东西。
 *
 * 数据从哪来、到哪去：
 * - 模板 `lunch_restaurant_id` / `lunch_restaurant_name`：Daily task list 的「Lunch order for」下拉选 Supplier › Restaurant 的店
 *   （/api/supplier/restaurants），按 Save 存进 task_templates；后端把今天及以后没 Done 的任务一起改。
 * - 任务 `lunch_ordered`：勾 Done 时后端存这家店负责的团第二天的午餐数（Bus Manifest 的午餐单，订单流 Order List → Main manifest →
 *   Bus Manifest），回在 PUT …/done 的任务里（GET today 只回 saved / none），Today's tasks 那条任务下面照 `line` 原文写一行字。
 * - DOR 详情 `lunch.ordered` + `lunch.ordered_vs_guide`：DOR Lunch 详情的 Ordered 行（参考区）、整团小字、橙字差。
 */

// ── 后端键名（G462）──────────────────────────────────────────────────────────
const TEMPLATE_ID = "lunch_restaurant_id";
const TEMPLATE_NAME = "lunch_restaurant_name";
const TASK_ORDERED = "lunch_ordered";
const DETAIL_ORDERED = "ordered";
const DETAIL_VS_GUIDE = "ordered_vs_guide";

/** 任务下面那行字：后端拼好的英文原文 + 状态（failed 红字，其余灰字；none 不出）。 */
export interface TaskLunchOrdered {
  state: "saved" | "kept" | "nothing" | "failed";
  line: string;
}

/** DOR 详情里的 Ordered（订餐时报给餐馆的数）。 */
export interface LunchOrdered {
  /** 这台车订餐那一刻的数（后端 bus_totals）；订餐时这台车还没排 ⇒ null。 */
  totals: LunchTotals | null;
  /** 整团合计（后端 totals；Q2：订餐按整团报给餐馆）。 */
  tour_totals: LunchTotals | null;
  /** G512：订餐时司机导游一共几份（另记一格，不加进上面）；旧记录 ⇒ null，不显示。 */
  staff: number | null;
  by: string | null;
  /** 哪条任务（例「South Lunch」）。 */
  task_name: string | null;
  at: string | null;
}

function rec(x: unknown): Record<string, unknown> {
  return (x ?? {}) as Record<string, unknown>;
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v ? v : null;
}

function totalsOf(v: unknown): LunchTotals | null {
  if (!v || typeof v !== "object") return null;
  const r = rec(v);
  return {
    pax: num(r.pax),
    turkey: num(r.turkey),
    veggie: num(r.veggie),
    beef: num(r.beef),
  };
}

// ── 模板（Daily task list）────────────────────────────────────────────────────

/** 后端上了 G462：模板里有 lunch_restaurant_id 这个键（哪怕是 null）。一条模板都没有时当作没上（不出新格）。 */
export function templatesHaveLunch(templates: TaskTemplate[]): boolean {
  return templates.some((t) => TEMPLATE_ID in rec(t));
}

export function templateLunchId(t: TaskTemplate): number | null {
  const v = rec(t)[TEMPLATE_ID];
  return typeof v === "number" ? v : null;
}

/** 后端回的店名（店名单读不到时用）。 */
export function templateLunchName(t: TaskTemplate): string | null {
  return str(rec(t)[TEMPLATE_NAME]);
}

/** POST / PATCH 里带的那一格（null = 不订餐）。 */
export function templateLunchInput(
  id: number | null,
): Record<string, number | null> {
  return { [TEMPLATE_ID]: id };
}

// ── 任务（Today's tasks）──────────────────────────────────────────────────────

const SHOWN_STATES = ["saved", "kept", "nothing", "failed"] as const;

/** 有字可写才回；没挂店（null）、state none、没有 line ⇒ null。 */
export function taskLunchOrdered(task: DailyTask): TaskLunchOrdered | null {
  const v = rec(task)[TASK_ORDERED];
  if (!v || typeof v !== "object") return null;
  const r = rec(v);
  const state = SHOWN_STATES.find((s) => s === r.state);
  const line = str(r.line);
  if (!state || !line) return null;
  return { state, line };
}

// ── DOR Lunch 详情 ──────────────────────────────────────────────────────────

/** 后端上了 G462：详情 lunch 里有 ordered 这个键（哪怕是 null = 这台车没有订餐记录）。 */
export function detailHasOrdered(l: LunchDetail): boolean {
  return DETAIL_ORDERED in rec(l);
}

export function lunchOrdered(l: LunchDetail): LunchOrdered | null {
  const v = rec(l)[DETAIL_ORDERED];
  if (!v || typeof v !== "object") return null;
  const r = rec(v);
  return {
    totals: totalsOf(r.bus_totals),
    tour_totals: totalsOf(r.totals),
    staff: typeof r.staff === "number" ? r.staff : null,
    by: str(r.by),
    task_name: str(r.task_name),
    at: str(r.at),
  };
}

/** 导游确认 − Ordered（这台车，后端 ordered_vs_guide.totals_delta）；导游没确认 / 当时没排车 ⇒ null。 */
export function orderedDelta(l: LunchDetail): LunchTotals | null {
  const v = rec(l)[DETAIL_VS_GUIDE];
  if (!v || typeof v !== "object") return null;
  return totalsOf(rec(v).totals_delta);
}
