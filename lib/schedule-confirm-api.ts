import { apiFetch } from "@/lib/api-client";
import { ackGapsQuery } from "@/lib/schedule-gap-ack";
import { sectionQuery } from "@/lib/schedule-sections-api";
import { rememberShiftTypeColors } from "@/lib/schedule-shift-colors";
import { ApiError } from "@/types";

/**
 * 周三确认下周排班。第一版：Annie 2026-10-19「现在动手」（后端 `npe-confirmation-service` 4368567）。
 *
 * G138 改版（Annie 2026-10-30「动手」；preview https://claude.ai/artifact/X2bdxVr42yXA6CS8FEEiCc ；
 * 接口照 4e 2026-10-30 晚的「G138 后端最终接口」）：
 *  - 员工看整周排班表（所有人的班），只能拖自己的卡片：拖到别人有班的格子 = 换班（swap，先问对方，
 *    对方 Accept 后交排班的人批）；拖到自己 off 的那天 = 改天（move）；在自己 off 的那天打开 = 加班（add，只能选已有班次）。
 *  - 期限 = 那一周之前的周四 12:00 PM（洛杉矶）。过了只能看，没回的算 Looks good；期限前发出的请求照常走完。
 *  - 通知只发相关员工；排班的人和 Super Admin 不收通知，只在周表 / Responses 卡 / History 里看。
 *
 * 员工这一边有两种进法，响应形状一样：
 *  - 登录后：`/api/schedule/confirmation?week=YYYY-MM-DD`；
 *  - 邮件里的链接（不用登录）：`/api/schedule/confirmation/link/{token}?week=YYYY-MM-DD`（token 模式同样要带 `week`）。
 * 排班的人这一边：`GET /api/schedule/weeks/{week}/confirmations`，Approve / Decline 一条请求。
 */

export type ConfirmAnswer = "accepted" | "wants_changes";

export type RequestStatus =
  /** 等排班的人处理。 */
  | "pending"
  | "approved"
  | "declined"
  /** 换班：等原来那个人回复。 */
  | "awaiting_peer"
  /** 换班：原来那个人不同意，结束。 */
  | "peer_declined"
  /** 关掉了：第一次 Publish 时还没处理完（G138），或发布后换班到期 / 被别的换班占了（G298，看 closed_reason）。 */
  | "closed"
  /** G298：提请求的人在批准前撤回了。 */
  | "withdrawn";

/**
 * G298 请求关掉的原因（只 status = closed 有；8e 合同 2026-11-18）：published = 第一次 Publish（G138）；
 * week_started = 那一周开始了（题 4 A）；other_swap = 里面的班被别的换班换走了（题 3 B）。旧后端没有 ⇒ 当 published。
 * shift_removed = 里面的班被排班的人删掉了（0f 2026-12-11，Annie 12-10 换班 Leon 那件事；后端删班时自动关）。
 * 排班的人手动改过这两个班：不关，Agree / Approve 回 409「This shift changed after the request — look again.」。
 */
export type RequestClosedReason =
  | "published"
  | "week_started"
  | "other_swap"
  | "shift_removed";

export type RequestKind = "swap" | "move" | "add";

export interface ConfirmShiftType {
  key: string;
  label: string;
  default_start_time?: string | null;
  default_end_time?: string | null;
  /** 格子颜色（置顶 85）；没有 = 按 key 给默认颜色。 */
  color?: string | null;
}

/** 这一周的一个时段；employee_id = null 是空班。 */
export interface ConfirmSlot {
  id: number;
  date: string;
  shift_type: string;
  start_time: string;
  end_time: string;
  employee_id: number | null;
  note?: string | null;
  mine: boolean;
}

export interface RequestSlot {
  id: number;
  date: string;
  shift_type: string;
  start_time: string;
  end_time: string;
}

export interface ConfirmRequest {
  id: number;
  kind: RequestKind;
  status: RequestStatus;
  from: { employee_id: number; name: string };
  /** swap / move：提请求的人拖的那张卡。 */
  my_slot: RequestSlot | null;
  /** 只有 swap：对方的那张卡。 */
  their_slot: RequestSlot | null;
  peer: { employee_id: number; name: string } | null;
  /** move 的目标日、add 的那天。 */
  date: string | null;
  /** 只有 add。 */
  shift_type: string | null;
  /** 到期限对方没回、按开关交给排班的人了。 */
  peer_timed_out?: boolean;
  created_at: string;
  decided_at: string | null;
  closed_reason?: RequestClosedReason | null;
  /** G298：发布后提的换班（Approve / Decline 要先记、按 Save 才生效）；旧后端没有。 */
  after_publish?: boolean;
}

/**
 * plan_week（G398 后端 2c，2026-12-02）：没发布、在四周页上排第 3 周及以后的周（同 my-weeks 的 stage "plan"），只读；
 * 员工写入一律 409「This week is still a plan and may change, so it can't be confirmed yet.」（撤回自己的请求不挡）。
 */
export type ClosedReason = "past_deadline" | "published" | "started" | "plan_week";

export interface MyConfirmation {
  /** 这一周周日，YYYY-MM-DD。 */
  week_start: string;
  week_status: "draft" | "published";
  person: { employee_id: number; name: string };
  /** 带时区的 ISO 时间（周四 12:00 PM 洛杉矶）。 */
  deadline: string;
  open: boolean;
  closed_reason: ClosedReason | null;
  /** 只列在用的；加班只能从这里选。 */
  shift_types: ConfirmShiftType[];
  /** 周表的行：只有名字。 */
  employees: { employee_id: number; name: string }[];
  slots: ConfirmSlot[];
  /** 自己的带 kind（pto / sick / personal）；别人的 kind = null，只写 Off。 */
  time_off: { employee_id: number; date: string; kind: string | null }[];
  my_response: { answer: ConfirmAnswer; answered_at: string | null } | null;
  my_requests: ConfirmRequest[];
  /** 别人要跟我换班、还在 awaiting_peer 的。 */
  requests_for_me: ConfirmRequest[];
}

export type ChangeRequestBody =
  | { kind: "swap"; my_slot_id: number; their_slot_id: number }
  | { kind: "move"; my_slot_id: number; date: string }
  | { kind: "add"; date: string; shift_type: string };

/** 排班的人这一边（Responses 卡）：每人的回应。counted_accepted = 过了期限没回，算 Looks good。 */
export interface ConfirmationPerson {
  employee_id: number;
  name: string;
  answer: ConfirmAnswer | "no_answer" | "counted_accepted";
  answered_at: string | null;
  sent_at?: string | null;
  changed_since_sent?: boolean;
  /** 这个人这一周有几条往来记录（后端 schedule-history，History (N) 直接用，不用逐人读）；旧后端没有。 */
  history_count?: number;
}

export interface WeekConfirmations {
  /** 周三通知发出的时间；还没发 = null。 */
  sent_at: string | null;
  deadline?: string | null;
  past_deadline?: boolean;
  /** 周三那次因为草稿是空的没发。 */
  empty_draft?: boolean;
  people: ConfirmationPerson[];
  /** 这一周全部的请求，平铺一份。 */
  requests: ConfirmRequest[];
}

/** 接口还没上线：404 / 405 / 501 都当没有这个功能。 */
export function isUnavailable(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 404 || error.status === 405 || error.status === 501)
  );
}

function base(token?: string): string {
  return token
    ? `/api/schedule/confirmation/link/${encodeURIComponent(token)}`
    : "/api/schedule/confirmation";
}

/** 员工确认页的格子也按班次类型存的颜色画（置顶 85）：读到就记下。 */
async function withColors(p: Promise<MyConfirmation>): Promise<MyConfirmation> {
  const data = await p;
  rememberShiftTypeColors(data.shift_types);
  return data;
}

export function fetchMyConfirmation(
  opts: { week?: string; token?: string },
  signal?: AbortSignal,
): Promise<MyConfirmation> {
  return withColors(
    apiFetch<MyConfirmation>(base(opts.token), {
      cache: "no-store",
      signal,
      query: { week: opts.week },
    }),
  );
}

/** Looks good。返回同 GET。 */
export function acceptMyConfirmation(opts: {
  week: string;
  token?: string;
}): Promise<MyConfirmation> {
  return withColors(
    apiFetch<MyConfirmation>(`${base(opts.token)}/accept`, {
      method: "POST",
      body: { week_start: opts.week },
    }),
  );
}

/** Send my changes：一次发出这一页上攒的改动。返回同 GET。 */
export function submitMyChanges(opts: {
  week: string;
  token?: string;
  requests: ChangeRequestBody[];
}): Promise<MyConfirmation> {
  return withColors(
    apiFetch<MyConfirmation>(`${base(opts.token)}/changes`, {
      method: "POST",
      body: { week_start: opts.week, requests: opts.requests },
    }),
  );
}

/** 别人找我换班：Accept 交给排班的人；Decline 结束、恢复原样。返回同 GET。 */
export function answerPeerRequest(opts: {
  id: number;
  answer: "accept" | "decline";
  token?: string;
}): Promise<MyConfirmation> {
  return withColors(
    apiFetch<MyConfirmation>(`${base(opts.token)}/requests/${opts.id}/answer`, {
      method: "POST",
      body: { answer: opts.answer },
    }),
  );
}

/**
 * G298 发布后换班：提请求的人在批准前撤回（题 5 A；awaiting_peer / pending 才能撤）。返回同 GET。
 * 后端会通知对方和 Annie、Tessa。
 */
export function withdrawRequest(opts: {
  id: number;
  token?: string;
}): Promise<MyConfirmation> {
  return withColors(
    apiFetch<MyConfirmation>(
      `${base(opts.token)}/requests/${opts.id}/withdraw`,
      { method: "POST" },
    ),
  );
}

/**
 * G298：已发布、还没开始的周 = 只能换班（open = true 且 week_status = published）。
 * 旧后端已发布周一律 open = false ⇒ 照旧只读。
 */
export function isSwapWeek(
  d: Pick<MyConfirmation, "week_status" | "open">,
): boolean {
  return d.week_status === "published" && d.open;
}

/**
 * 发布后换班批准的人（Annie 原话「Sent to Tessa, waiting for approval」：员工那边只写 Tessa，Annie 也能批）。
 */
export const SWAP_APPROVER = "Tessa";

/** G411：后端按 ?section= 读那一组那一周的回应（不带 = Reservation Team）。 */
export function fetchWeekConfirmations(
  weekStart: string,
  signal?: AbortSignal,
  section?: string,
): Promise<WeekConfirmations> {
  return apiFetch<WeekConfirmations>(
    `/api/schedule/weeks/${weekStart}/confirmations`,
    { cache: "no-store", signal, query: sectionQuery(section) },
  );
}

/** Approve：swap 两个班的人对调；move 挪到目标日；add 按默认时间新建一个他的班。 */
export function approveRequest(
  id: number,
  /** 12-10 Allow gaps：按了 Got it 再批一次时带 ack_gaps=true。 */
  ack?: boolean,
): Promise<unknown> {
  return apiFetch<unknown>(
    `/api/schedule/confirmation-requests/${id}/approve`,
    {
      method: "POST",
      query: ackGapsQuery(ack),
    },
  );
}

/** Decline：恢复原样，通知本人（换班两个人都通知）。 */
export function declineRequest(id: number): Promise<unknown> {
  return apiFetch<unknown>(
    `/api/schedule/confirmation-requests/${id}/decline`,
    {
      method: "POST",
    },
  );
}
