// G382 总览 How to use（系统文字英文；原文照 preview v3 第 1 节 / 第 1b 节，Annie 2026-11-26 同意）。

/**
 * G411 样稿 ⑦（https://claude.ai/artifact/C7geTZhFNN3WRnE7rW4xaX ，Annie 2026-12-04「G411 确认，动手」）：有两个以上的组时放最前面。
 * 组名照后端 sections（改了名跟着变）；两组时原句是「…two sections: Reservation Team and Admin - Office staff.」。
 */
export function howToSections(sections: readonly { label: string }[]): string {
  const names = sections.map((s) => s.label);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? "");
  const count = names.length === 2 ? "two" : String(names.length);
  return `The schedule has ${count} sections: ${list}. Pick one at the top. Everything on the page (people, rules, shift types, working hours, Publish, Send to confirm and Save) is for that section only. Each person is in one section; to move someone, open Employees, click Edit and change Section (they can’t have shifts from this week on in the old section).`;
}

/** 12-10 Allow gaps 两句（HR › Schedule 和 Staff Schedule 共用，原文照 preview ⑧）。 */
export const HOW_TO_USE_ALLOW_GAPS: readonly string[] = [
  // 后端 887c05 核对：空档只在已发布的周拦（草稿周照旧随便存）⇒ 原文加「On a published week」「in a published week」。
  "Allow gaps: when you are short-staffed, add an Allow gaps rule in Rules with a From date (To is optional; leave it empty to keep it on until you turn it off). On a published week, a change on those days that leaves nobody on shows the gaps and a Got it button; press Got it to save it anyway. Publishing, approving leave and approving shift changes work the same way. Gaps on other days in a published week still can’t be saved. Allowed gaps still show under Gaps, marked (allowed).",
  // G433 preview v3 ② + ⑧（Annie「G433动手」）：原文照样稿，两页同一句。
  "Give a rule a Name so it is easy to find. Every rule can have From / To dates for a special period, such as holiday opening hours: it then only applies on those days (both included; leave To empty to keep it on). A rule about one day or one shift uses that day; rest between two shifts uses the later shift’s day. Rules that count days or hours (Days per week, Minimum / Maximum days on a shift, Weekly hours alert) still count whole Sunday–Saturday weeks; with dates, they count only the weeks fully inside them. A rule with no dates applies every week, as before.",
  "Approved full-day leave is left out of Days per week, Minimum / Maximum days on a shift and Weekly hours alert: each leave day lowers the minimum by one, and a maximum counts only the days worked, so a week with leave does not show “not enough days”. Leave by the hour is not a leave day, and requests still waiting for approval don’t count.",
];

export const HOW_TO_USE: readonly string[] = [
  "This is the live schedule for several weeks in a row, one week under another. Pick 2, 4, 6 or 8 weeks. When the window is narrow, the times get smaller so each week still fits.",
  "Drag a shift to another person or day (also across weeks). Click an empty cell to add a shift or leave. Nothing is saved until you press Save.",
  "Leave requests: click one to approve, reject, or change the date, hours or type first. For all-day leave, give each of that day’s shifts to someone, or choose Not needed if nobody has to work it; the day then shows only the leave, and that shift no longer counts as work. In a published week, Not needed that leaves nobody on works only on Allow gaps days (press Got it); on other days, give the shift to someone. For leave by the hour in a published week, pick who covers those hours before you approve.",
  "Gaps: times with nobody on. Click Fill to pick someone who is free and doesn’t break a rule.",
  // 12-10 Allow gaps（preview https://claude.ai/artifact/JG8yBeaeVn3BfTowmH5SYr 第 ⑧ 节，Annie「排班动手」）：原文照样稿，两页同一句。
  ...HOW_TO_USE_ALLOW_GAPS,
  "Rule problems are checked across weeks (for example Saturday Close then Sunday morning). A change that makes a new problem can’t be saved; fix the shifts and save again.",
  "Publish each week from its title bar. After changing a published week, use Send to confirm.",
  // 整周清空 preview v4 第 5 节（Annie 12-08「1 动手」）：原文照样稿。
  "To redo a whole week, click Delete this week's schedule in its title bar. It removes every shift of that week in this section, all seven days (leave stays). Click Save to keep it, then add the new shifts or use Auto-fill (it works on published weeks too). In a published week nobody is notified when you save; staff see the change only after you click Publish again. If the week has gaps, Publish again stops and lists them; an admin can still publish with Publish again anyway.",
];

/**
 * G429 公司假日 + 调休（preview v1 第 7 节 https://claude.ai/artifact/BTS211dprZF66QcbFtfTHa ，Annie 12-09「G429动手」）：
 * 只在用得上公司假日的组（不是 Reservation Team）显示。
 */
export const HOW_TO_USE_HOLIDAYS: readonly string[] = [
  "Company holidays: Super Admin turns them on in Rules › Company holidays and clicks Save. Holidays show on the week, My schedule and the PDF. A holiday on a Saturday moves to the Friday before; on a Sunday, to the Monday after.",
  "Nobody gets leave on a holiday automatically. Schedule whoever works that day as usual; anyone without a shift is simply off. Holidays don't show gaps.",
  "Comp days: everyone in this section gets 1 comp day for each holiday they work, or that falls on their day off. Upcoming holidays count right away; if someone then doesn't work a holiday that is one of their work days, that comp day is taken back. See who has how many in Rules › Company holidays.",
  "To use a comp day, request leave with the Holiday type. It is for whole days only, and it can't be more than the comp days left. The same limit applies when you add Holiday leave on the schedule yourself. Staff must request comp days at least 7 days ahead.",
  "In the Days per week rule, a holiday off and a comp day count as a day, so that week does not show \"not enough days\".",
  // 12-10 Auto-fill 跳过公司假日（preview https://claude.ai/artifact/AUCKZVMdktVaMTDnqJy3qZ 第 ④ 节，Annie「假日跳过动手」）。
  "Auto-fill leaves company holidays empty: staff are off that day, and the holiday counts as one of their days that week. A shift you add on a holiday by hand stays, and earns a comp day.",
];

/** G398 四周滚动（preview v2 https://claude.ai/artifact/Hy6TuYcTL8WxEJxtr2sSzA 第 8 节，Annie 11-30「G398动手」）：能改排班的人看。 */
export const HOW_TO_USE_ROLL: readonly string[] = [
  "When you open this page, any empty week from this week to 3 weeks ahead is filled for you as a draft (last week as the base, then the Rules). Weeks that already have people, and published weeks, are not touched. Nothing is published and nobody is notified.",
  "Check the new draft and change what you need, then Save.",
  "Every Wednesday at 9:00 AM next week's draft goes to staff to confirm (when it is turned on in Settings › Notifications). Answers close Thursday 12:00 PM. Handle Shift change requests, then Publish next week on Friday.",
  "Staff see four weeks: \"staff see\" in each week's title bar shows what they see (Final, Waiting for confirmation or Plan).",
];

/** K3 A：只给 Super Admin 看（preview v3 第 6 节）。 */
export const HOW_TO_USE_TAKE_OVER: readonly string[] = [
  "Super Admin: if someone else is editing a week, press Take over in the red message to edit it yourself. Their changes that weren’t saved are lost, and they see a message within a minute.",
];

export const HOW_TO_USE_APPROVER: readonly string[] = [
  "If you can only approve leave, you see the whole schedule but can’t change shifts. Click a leave request to approve or reject it.",
];
