# G429 假日标记不显示 —— 排查交接（39，2026-12-09 收工）

## 问题
Annie（经 06）：「但是我在排班的时候为什么holiday是空的呢」→「看不到假日标记」。
截图：Rules › Company holidays 已打开（On），Count from 12/09/2026，Comp leave type = Holiday，2026 的 7 个日期都显示，Comp days 表有数。
⇒ 设置接口和 dates 正常；问题在周视图 / 总览 / My schedule 的日期栏不出标记。

## 已核（只读代码，没碰数据）
- 线上前端已部署 G429（Annie 能看到 Rules 里的 Company holidays 面板）。ops main = 7238160a。
- 前端读的位置（都读回包顶层 `holidays`，按 `h.date` 对日期栏）：
  - 总览 `components/hr/schedule-overview/overview-view.tsx:407`：`fetchScheduleRange(from, count, signal, section)`，带当前组 key；`:1667` 传 `holidays={r.holidays}` 给 WeekBlock；`week-block.tsx:150/564` 按日期出红字 `data-ov-holiday`。
  - Rules 里 Save ⇒ `onSaved` 会 `reloadRange()`（`overview-view.tsx:2300-2303`），不用手动刷新。
  - 周页面 `components/schedule/schedule-view.tsx:524`：`fetchScheduleWeek(weekStart, signal, secKey)`，`:2382` 传 `state.week.holidays`。
  - My schedule `lib/schedule-my-weeks-api.ts:35-42`：顶层 holidays 按周切。
  - mock 形状 = 后端文档形状（顶层 `holidays: [{date, name, actual_date, moved}]`）；headless g429 15/15。
- 后端（npe-confirmation-service origin/main，只读）：
  - `app/services/schedule.py:1135`（weeks）、`:1218`（my-weeks）、`:1278`（range）都回顶层 `holidays`，来自 `company_holidays.for_range` ⇒ `enabled_doc` 用 `secs.current()`（请求的 section）在不在 `doc["sections"]` 里决定给不给。
  - `holidays_between` / `dates_for_year` / `holiday_out` 和设置页 dates 用的是同一套算法，12/20 那周应给 Christmas 12/25。
  - ⚠️ 一个后端缺口：`app/routers/schedule.py:371` `_FLAT_KEYS = ("slots","time_off","gaps","violations")`，`_range_all`（range?section=all）**不合并 holidays**，section=all 回包没有 holidays。前端总览只用 section=all 数等人处理的请求，日期栏不读它，所以不是这次的原因，但要补（需要后端）。

## 结论
代码层面前后端对得上，找不到确定的前端 bug，所以**没改代码、没推 main**。要看线上真回包才能定：

下一步（任选其一，都是只读）：
1. 后端窗口在生产上只读核：`GET /api/settings/schedule/holidays` 的 `sections` 是否含 `admin_office`（Admin 组的真实 key）；
   以 Admin 组调 `GET /api/schedule/range?from=2026-12-20&weeks=1&section=<admin key>`，看顶层 `holidays` 是否有 2026-12-25。
2. Annie 下次在 ops 总览切到 Admin - Office staff、翻到 12/20 那周，F12 › Network 看 `range?...section=...` 回包里的 `holidays`。
- 若回包有 holidays 而页面没标 ⇒ 前端问题，回 39 / 前端修。
- 若回包 `holidays: []` ⇒ 后端（section key 对不上 / 部署 / 当前组没设好），后端修。
- 另确认 Annie 说的「排班」是哪一页（总览 / 周页面 / My schedule）；My schedule 按**她本人员工档案所在的组**取，若她的档案在 Reservation Team，就恒为 []（设计如此）。

## fb 只读核（14:2x）+ 39 补查
- 生产设置 sections = ["admin_office"]（admin_office = section id 2），新 PUT 路由存的 ⇒ 新代码已部署。
  用生产设置本地跑 for_range 12-20..12-26 ⇒ Christmas 2026-12-25。单组 range?section=admin_office 按代码应回 12-25（未带登录调 HTTP）。
- section=all 丢 holidays 不只 range：`_get_week_all`（routers/schedule.py:378-397）也只平铺 _FLAT_KEYS。后端修法（新任务，fb 交 2d 派）：all 时把各组 holidays 合到顶层、每条带 section。
- 前端哪里会发 section=all / 别的组（39 查）：
  - 只有 Dashboard 排班卡 `dashboardScheduleWeekAll`（lib/schedule-api.ts:416，weeks/{ws}?section=all）。G429 没做 Dashboard 卡的假日标记（不在 preview 范围）。
  - 周页面 /schedule（schedule-view.tsx:209-212）**只显示本人所在组**（my_section；不是排班员工 ⇒ Reservation）。Annie 若在这页看、本人不在 Admin 组 ⇒ 恒无假日，属设计如此。
  - HR 总览按顶上切换的组 key 读（overview-view.tsx:305 → :407），切到 Admin - Office staff 应有标记。
- ⇒ 最可能：Annie 看的是 /schedule 周页面或 Dashboard 卡，不是总览。明天先问她看的是哪一页；是总览就 F12 看 range 回包。

## 另一个疑点（只报不改）
Comp days 表 Annie / Leon 都是 Earned 7、Left 7：earned_items 把到 2027-11-26 的全年假日都算成 upcoming 预支。
这是**后端算的**（`company_holidays.py` `ADVANCE_DAYS = 365`，注释：「预支（第 7 题 B）：往后多少天内的假日先算进额度（Max 的技术判断：一年 = 每个假日各一次）」），前端只显示 `earned`。
Annie 原意是「假日之前就能先申请（预支）」，一次预支全年 7 天是否符合本意，要后端 / Annie 定。
