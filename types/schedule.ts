/** GET /api/settings/schedule 的一项班次类型；key 存进 slot.shift_type，label 显示用。两者都不写死在代码里（后端没有每种班次的默认上下班时间，新加时段先用工作时段起止，再手动改）。 */
export interface ScheduleShiftType {
  key: string;
  label: string;
  sort_order: number;
  is_active: boolean;
  /** 班次默认上下班时间（"HH:MM"）：新建时段时预填；没设 / 后端还没上线 = 没有。superadmin 才能改。 */
  default_start_time?: string | null;
  default_end_time?: string | null;
  /**
   * 格子颜色（置顶 85，后端 schedule_shift_types.color）：open / mid / close / amber / rose / teal / orange / grey。
   * 没有 = 后端还没上这一列，前端按 key 给默认颜色（lib/schedule-shift-colors.ts）。
   */
  color?: string | null;
}

/** 工作时段：这段时间内每天必须有人在岗，判空档用；只有 superadmin 能改。 */
export interface ScheduleWorkWindow {
  /** "HH:MM"，24 小时。 */
  start_time: string;
  end_time: string;
}

/** 按星期几设的 Working hours 的一天（后端 v144，36 定）：weekday 0 = Mon … 6 = Sun；off = 这天不查空档。 */
export interface ScheduleWorkHoursDay {
  weekday: number;
  /** "HH:MM"。GET 回来都有值；前端 PUT 也总是带上（后端允许 off 的那天给 null = 沿用存着的，前端不用）。 */
  start_time: string;
  end_time: string;
  off: boolean;
}

/** Working hours（Annie 2026-11-02「可以选择一周的时间，也可以分别设置几天的时间不同」）。 */
export interface ScheduleWorkHours {
  /** true = 七天一样（7 天必须相同，否则后端 400）。 */
  same_every_day: boolean;
  /** 7 天，按 weekday 排。 */
  days: ScheduleWorkHoursDay[];
}

/** GET /api/settings/schedule 的返回体。 */
export interface ScheduleSettings {
  /** = Monday 那一组（旧接口照旧）；后端没带 work_hours 时就用它（每天一样）。 */
  work_window: ScheduleWorkWindow;
  /**
   * 按星期几设（后端 v144 起；旧后端没有这个键）。weekday 0 = 周一 … 6 = 周日（注意跟排班页的 0 = 周日不同）；
   * off = 这天不开工：不报空档；Auto-fill 按基础周排时这天不排。
   */
  work_hours?: ScheduleWorkHours;
  shift_types: ScheduleShiftType[];
}

/** PUT /api/settings/schedule/work-window 的请求体（superadmin）。 */
export type ScheduleWorkWindowInput = ScheduleWorkWindow;

/** 排班里的员工（这份名单是排班自己的，不等同于后台登录账号）。 */
export interface ScheduleEmployee {
  id: number;
  name: string;
  email: string;
  is_active: boolean;
  /**
   * 测试用的人（Annie 2026-10-30「我加了ZZTest和Leon在staff Schedule里用来做测试，不要把这两个人显示在dashbroad里」，选 A）：
   * 不出现在 Dashboard 的 Today's team 和整周排班里；不算进空档；排班页照常显示、名字旁一个灰色「Test」。通知照发。
   * 后端 schedule_employees.is_test（57 在做，要迁移）；没带 = 不是。
   */
  is_test?: boolean;
  /**
   * 算不算值班人头（Annie 2026-11-02「Anita不算的」「把Anita从统计中拿出来」）：false = 她的班照常排、照常显示、照常通知，
   * 只是检查空档时不算覆盖（同 is_test 那样排除）。后端 schedule_employees.counts_for_coverage（9e 在做）；没带 = true。
   */
  counts_for_coverage?: boolean;
  /**
   * 排班表上的顺序（Annie 2026-11-02 拖员工行，「第7按B，其他都按推荐」）：全公司一份、每周一样；新加 / 重新启用的排最后。
   * 只排班表那一张照这个排，别处（Day timeline、Dashboard、Employees 窗口）照旧按名字（题 ⑦B）。没带 = 按名字。
   */
  sort_order?: number | null;
  /** G411：所属组的 key（reservation_team / admin_office）；旧后端没有 = Reservation Team。 */
  section?: string;
  /**
   * G435：这一行绑上了 ops 登录账号没有（后端 list_employees，schedule.py:743-748）。false = 名单显示「No account linked」；
   * 没带（旧后端）= 什么都不显示。
   */
  account_linked?: boolean;
}

/** PUT /api/schedule/employees/{id} 的请求体（supervisor 及以上）：没传的字段不动；email 传空字符串 = 清掉。 */
export interface ScheduleEmployeeUpdate {
  name?: string;
  email?: string;
  is_active?: boolean;
  is_test?: boolean;
  counts_for_coverage?: boolean;
  /** G411 换组：新组的 key；原组本周起还有班 ⇒ 409 has_future_shifts（lib/schedule-sections-api.ts futureShiftsErrorOf）。 */
  section?: string;
}

/** GET /api/schedule/employees 的返回体（包了一层）。 */
export interface ScheduleEmployeesResponse {
  employees: ScheduleEmployee[];
}

/** POST /api/schedule/employees 的请求体（admin / supervisor）。 */
export interface ScheduleEmployeeInput {
  name: string;
  email: string;
}

/**
 * 一个「时段」：这一天需要有人覆盖的一段时间，不是某个人的格子——先有时段，再把人拖进去。
 * 同一天可以有不止一个同类型的时段（例如两人一起 closing）。
 */
export interface ScheduleSlot {
  id: number;
  /** "YYYY-MM-DD"，落在这一周里。 */
  date: string;
  /** 对应 ScheduleShiftType.key。 */
  shift_type: string;
  /** "HH:MM"。 */
  start_time: string;
  end_time: string;
  /** null = 这个时段还没排到人。 */
  employee_id: number | null;
  /** 备注（≤120 字，纯文本，没有换行）；没有 / 后端还没上线 = null。 */
  note?: string | null;
  /** 后台用户 id（后端存的是 id，不是名字）。 */
  updated_by: number | null;
  /** ISO 字符串。 */
  updated_at: string | null;
  /**
   * G435：这个班的人已经停用（名单停用或账号停用；后端 get_week，schedule.py:1292）。已发布周里留着、等改派：
   * 卡片红框 + 「Deactivated — reassign this shift」，不算覆盖（检查空档时跳过）。没带 = false。
   */
  employee_inactive?: boolean;
}

/** POST /api/schedule/weeks/{week_start}/slots 的请求体（supervisor 及以上）：新加一个时段。 */
export interface ScheduleSlotCreateInput {
  date: string;
  shift_type: string;
  start_time: string;
  end_time: string;
  note?: string | null;
}

/**
 * 休假类别的 key（后端值）。G382 起类别可以自己建（leave_categories 表，Q7 B），所以放宽成任意字符串；
 * 上线三种 pto / sick / personal（personal 显示成 Leave，Q8 备注）。显示名优先用行上的 `kind_label`。
 */
export type ScheduleTimeOffKind = "pto" | "sick" | "personal" | (string & {});

/** 周视图里的一条休假；类型和备注对所有员工可见（Annie 2026-10-18 定）。一人一天最多一条。 */
export interface ScheduleTimeOff {
  id: number;
  employee_id: number;
  /** "YYYY-MM-DD"。 */
  date: string;
  kind: ScheduleTimeOffKind;
  note: string | null;
  /** G382 显示名（读 leave_categories，例「PTO」「Leave」）；旧后端没有。 */
  kind_label?: string | null;
  /** G382 按小时请假："HH:MM"；两个都 null / 没带 = 整天（后端 interface.md 第 1 节）。 */
  start_time?: string | null;
  end_time?: string | null;
}

/** PUT /api/schedule/time-off 的请求体（supervisor 及以上）：一次最多 31 天，整批要么都成要么都拒。 */
export interface ScheduleTimeOffInput {
  employee_id: number;
  dates: string[];
  kind: ScheduleTimeOffKind;
  note: string | null;
  /** G382 按小时：两个都给时 dates 只能一天；不带 = 整天。 */
  start_time?: string | null;
  end_time?: string | null;
}

/** PUT /api/schedule/weeks/{week_start}/slots/{id} 的请求体：改这个时段的时间（不改派的人）。 */
export interface ScheduleSlotTimeInput {
  start_time: string;
  end_time: string;
}

/** PUT /api/schedule/weeks/{week_start}/slots/{id}/assign 的请求体：把人拖进 / 挪出这个时段。 */
export interface ScheduleSlotAssignInput {
  /** null = 清空这个时段（变回「需要人」）。 */
  employee_id: number | null;
}

/** 工作时段内没人在岗的一段；GET 周数据和 publish 400 都会带。 */
export interface ScheduleGap {
  date: string;
  start_time: string;
  end_time: string;
  /** G382：为什么空出来（后端 interface.md 第 1 节）；旧后端没有。 */
  reason?: ScheduleGapReason | null;
  /**
   * 12-10 Allow gaps（后端 docs/interfaces/schedule-allow-gaps-2026-12-10.md §2 / §4）：这一天在一条开着的 allow_gaps 规则的时段里。
   * 旧后端没有，当 false。
   */
  allowed?: boolean;
}

/** leave =有人按小时请假空出来的；nobody = 这段本来就没人（其余三个键 null）。 */
export interface ScheduleGapReason {
  kind: "leave" | "nobody";
  employee_id: number | null;
  employee_name: string | null;
  leave_kind_label: string | null;
}

/** G382 规则违规的一行（后端 interface.md 第 1 节）；message 是后端拼好的英文，原样显示。 */
export interface ScheduleViolation {
  rule: string;
  employee_id: number | null;
  employee_name: string | null;
  dates: string[];
  slot_ids: number[];
  message: string;
  /** 后端 schedule_rule_check._v（c336d008）：规则文档里那条的 id。 */
  rule_id?: number | null;
  /** 只有 blocking 的「新」违规会让保存 409 rule_violation；其余只列在 Rule problems。 */
  blocking?: boolean;
  /** 按周算的规则（days_per_week 等、weekly_hours_alert）：那一周的周日（CR-5，同一人同一周算一条）。 */
  week?: string;
}

export type ScheduleWeekStatus = "draft" | "published";

/** GET /api/schedule/weeks/{week_start} 的返回体。 */
export interface ScheduleWeek {
  /** 这一周周日的日期，"YYYY-MM-DD"。 */
  week_start: string;
  status: ScheduleWeekStatus;
  published_at: string | null;
  published_by: number | null;
  /**
   * 这一周第一次打开（之前没存过任何时段）时，服务端直接照上一周的时段 + 人原样复制过来当起点，
   * 不需要另外点「复制上一周」；copied_from 非空就是这种情况，只在刚打开、一次都没改过时有意义。
   */
  copied_from: string | null;
  slots: ScheduleSlot[];
  /** 这一周 7 天内所有人的休假（只显示，不影响空档 / 发布）；后端还没上线时没有。 */
  time_off?: ScheduleTimeOff[];
  /** 服务端按 work_window 算好的空档，草稿周也给，方便页面随时显示（不用等 publish 才知道）。 */
  gaps: ScheduleGap[];
  /** G429：这一周的公司假日（用公司假日的组才有，Res team []；老后端没有）。 */
  holidays?: { date: string; name: string; actual_date?: string | null }[];
  /** 已发布、而且现在还有空档（后端 d2bc2cf）。gaps 照旧给所有能打开的人，staff 不显示由前端按角色藏。 */
  published_with_gaps?: boolean;
  /**
   * 已发布的周改过、还没按 Publish again（Annie 10-29「改完再发」：改动不逐项通知，Publish again 时一次发给班有变化的人和主管）。
   * 后端 G217（ef，10-30 定稿）：只给有 schedule.edit 的人，staff 永远 false；草稿周 false；v128 之前发布的周只看时段。
   * 没带（后端没上线）时前端只记这一次打开页面以后的改动。
   */
  has_unsent_changes?: boolean;
  /**
   * 这一周的版本（= schedule_weeks.updated_at，后端 G218）。整周 Save 时作 base_version 送回去：
   * 打开以后别人改过 ⇒ 409 stale。
   */
  version?: string | null;
  /**
   * 已发布的周，每个人和上次发布比改了什么（Annie 10-29「员工确认，同意推荐，动手」：发布前可以单独发给本人确认）。
   * 只列有改动的人；Publish again 后清空。没带 = 后端没上线（不出 Send to confirm）。
   * 后端 G217（ef，10-30 定稿）：只给有 schedule.edit 的人，staff 永远 []；草稿周 []；v128 之前发布的周永远 []。
   */
  pending_changes?: SchedulePendingChange[];
}

/** 一个人这周和上次发布不一样的地方。 */
export interface SchedulePendingChange {
  employee_id: number;
  name: string;
  /**
   * 后端拼好的字，原样显示：例「Open 2:00 AM – 12:00 PM」「Open 2:00 AM – 12:00 PM (Pre close)」，一天两段用逗号连；
   * 休假「Time off (PTO)」「Time off (Sick)」「Time off (Personal)」。原来没班 before = null，现在没班 after = null。
   */
  items: { date: string; before: string | null; after: string | null }[];
  /** 最近一次单独发给本人确认的时间 / 谁发的（名字）；没发过 = null。 */
  sent_at: string | null;
  sent_by: string | null;
  /**
   * 这个人有没有登录账号（后端 G217 ef，10-30）：true 才会收到站内通知，发送框写「📧 邮箱 + 🔔 in-app notice」；
   * false 只写「📧 邮箱」。没带 = 后端没上线，当 true。邮箱有没有照旧看员工名单。
   */
  has_login?: boolean;
}

/** POST …/employees/{id}/send-changes 成功的返回体。 */
export interface ScheduleSendChangesResult {
  sent_at: string;
  sent_by: string;
  /** 后端 G217：["email"] 或 ["email", "in_app"]。 */
  channels: ("email" | "in_app")[];
}

/**
 * 整周一个 Save（Annie 2026-10-29「4项全部动手」第 3 项，B9 Q1–Q7 照推荐；后端 G218）：
 * POST /api/schedule/weeks/{week_start}/changes 的一条改动。`slot` 是已有的 id，或同一批里 create 的 ref（"n1"…）。
 */
export type ScheduleWeekOp =
  | {
      op: "create";
      ref: string;
      date: string;
      shift_type: string;
      start_time: string;
      end_time: string;
      employee_id: number | null;
      note: string | null;
    }
  | { op: "assign"; slot: number | string; employee_id: number | null }
  | { op: "time"; slot: number | string; start_time: string; end_time: string }
  | { op: "note"; slot: number | string; note: string | null }
  | { op: "delete"; slot: number | string };

/** POST …/changes 成功的返回体。 */
export interface ScheduleWeekChangesResult {
  /** 存完以后的整周（含新的 version），直接换掉页面数据。 */
  week: ScheduleWeek;
  /** ref → 新建的 slot id。 */
  created: Record<string, number>;
  applied: number;
  /** G217 以后改动不马上通知：永远 []。 */
  notified: ScheduleNotified[];
  /** 锁过期后被后端重新占住时是新 token（之后心跳 / release 用它）；没变就是原来的。 */
  lock_token?: string | null;
}

/**
 * POST …/changes 的出错回包（后端 G218）：409 code locked / stale / coverage_gap，400 带 op_index / slot。
 * 409 stale 和 400 也带 lock_token（同成功回包）。
 */
export interface ScheduleWeekChangesError {
  detail: string;
  code?: string;
  /** stale：库里最新的 version。 */
  version?: string | null;
  gaps?: ScheduleGap[];
  /** 12-10 Allow gaps：coverage_gap 时 true = 空档全在 Allow gaps 的日子里，按 Got it 带 ack_gaps=true 重发就能存。 */
  acknowledgeable?: boolean;
  op_index?: number;
  slot?: number | string | null;
  lock_token?: string | null;
}

/** POST /api/schedule/weeks/{week_start}/publish 发布成功的返回体。 */
export interface SchedulePublishResult {
  week_start?: string;
  status: "published";
  published_at: string;
  published_by: number;
  /** 这一周之前已经发布过（Publish again）。后端 d2bc2cf：重新发布不发通知，notified 永远是 []。 */
  republished?: boolean;
  /**
   * Publish again 时整周一点没变（后端 82：有上次发布的快照，之后谁的班 / 休息都没改、也没有排了班却没通知过的人）⇒ 谁都不通知。
   * 后端上线前没有这个字段，当 false。
   */
  nothing_changed?: boolean;
  /** 发布那一刻的空档（Publish anyway 时非空）。 */
  gaps?: ScheduleGap[];
  /** Publish again 时只有班有变化的员工（后端 G217）；首次发布是这周排了班的人。 */
  notified: ScheduleNotified[];
  /**
   * 收到通知的主管层（后端 G217 ef，10-30；审查 SA-1 收窄）：在用的 supervisor / admin 里勾了 schedule.edit 的，superadmin 不看勾；去掉按的人自己；有人变了才有。
   * 首次发布或没人变化时 []；本人的班也变了的只算在 notified 里。没带 = 后端没上线。
   */
  notified_supervisors?: {
    user_id: number;
    name: string;
    channels: string[];
  }[];
  /**
   * 没收到的人（后端 ef task/republish-recipients-by-perm 8a77c4e，还没上 main；Annie 置顶 15）：
   * notified 只列真发出去的，这里是该通知却没通知到的。没带 = 后端没上线。
   */
  not_reached?: {
    employee_id: number;
    name: string;
    reason: string;
  }[];
  /**
   * 置顶 109 W4 第二段（后端 d9 f30d895a，docs/interfaces/send-outcome-2026-11-09.md 第 5 节）：not_reached 拆成两份。
   * no_contact = 没邮箱也没登录、一个渠道都没得发（不算失败，灰字）；failed = 有地址、这次没发成（红字）。
   * 没带 = 旧后端，按 not_reached 的 reason 自己拆。
   */
  no_contact?: { employee_id: number; name: string; why: string }[];
  failed?: { employee_id: number; name: string; reason: string }[];
}

export interface ScheduleNotified {
  employee_id: number;
  name: string;
  channels: ("in_app" | "email")[];
}

/**
 * 发布遇到空档时，400 的 detail 体（有空档就拒绝，不只是警告——任务包第 12 条）。
 * 后端是 `HTTPException(400, {detail, gaps})`，所以整个响应是 `{detail: {detail, gaps}}`。
 */
export interface SchedulePublishBlockedError {
  detail: string;
  gaps: ScheduleGap[];
}

/** 删除时段的返回体。 */
export interface ScheduleOk {
  ok: true;
}
