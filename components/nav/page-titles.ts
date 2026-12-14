/**
 * 顶栏左边的页面名，照旧后台各模板的 `{% block page_title %}`（Annie 2026-10-07：和旧版一模一样）。
 * 旧模板没写 page_title 的（dashboard、Teams、Users）顶栏是空的，这里也不写。
 * 按路径前缀找，长的先认（/dispatch/work-sheet 不会被 /dispatch 抢走）。
 */
const PAGE_TITLES: readonly [prefix: string, title: string][] = [
  ["/manifests", "Manifests"],
  ["/orders", "Orders"],
  ["/bus-manifests", "Bus Manifests"],
  ["/dispatch/imports", "Dispatch Imports"],
  ["/dispatch/work-sheet", "Dispatch — Work Sheet"],
  ["/dispatch/guide-sheet", "Dispatch — Guide Sheet"],
  ["/dispatch/manifest", "Dispatch — Tour manifest"],
  ["/dispatch/relay-list", "Dispatch — Relay list"],
  ["/dispatch", "Dispatch — Assignments"],
  ["/morning-pickup/send", "Morning Pickup — Send"],
  ["/tour-confirmation/send", "Tour Confirmation — Send"],
  ["/tickets-reminder/send", "Tickets Reminder — Send"],
  ["/order-log", "Order Log"],
  ["/send-log", "Send Log"],
  ["/broadcasting-log", "Broadcasting Log"],
  ["/sales-report", "Sales Report"],
  ["/ops-summary", "Operations Summary"],
  ["/promotion-stats", "Promotion Stats — MTLV"],
  ["/bug-reports/history", "Bug History"],
  ["/bug-reports", "Bug Reports"],
  ["/task-board", "Task Board"],
  ["/settings/products", "Products"],
  ["/settings/content-studio", "Content Studio"],
  ["/settings/test-send", "Test send"],
  ["/settings/pickup-locations", "Pickup Locations"],
  ["/settings/vehicles", "Vehicles"],
  ["/settings/hr", "Human Resource"],
  // dashboard 改版（Annie 2026-10-11）新加的页面，旧后台没有。
  ["/forms", "Forms"],
  // G83 私人团报价（Annie 2026-12-12）。
  ["/quotation/private-tour/library", "Private tour library"],
  ["/quotation/private-tour", "Private tour quote"],
  ["/quotation", "Quotation"],
  ["/schedule", "Staff Schedule"],
  ["/my-schedule", "My schedule"],
  ["/daily-report", "Daily Operation Report"],
  ["/settings/navigation", "Navigation"],
  // My Workspace（G66，Annie 2026-10-14），旧后台没有。
  ["/workspace", "My Workspace"],
  ["/settings/workspace", "My Workspace settings"],
  // Transfer & Charter Quotation（G66 阶段二，Annie 2026-10-15）。
  ["/settings/transfer-charter", "Transfer & Charter settings"],
  // 定时自动发送（后端 auto-send G76，Annie 2026-10-15）。
  ["/settings/auto-send", "Auto Send"],
  // 145 电话 AI 调用记录（Annie 2026-11-15）。
  ["/settings/phone-ai-calls", "Phone AI Calls"],
  // G373 Quick Stats（Annie 2026-11-23）。
  ["/settings/quick-stats", "Quick Stats"],
  // 自动通知统一开关页（Annie 2026-10-24）。
  ["/settings/notifications", "Notifications"],
  // G422 公共邮箱名单（Annie 2026-12-09）。
  ["/settings/public-mailboxes", "Public Mailboxes"],
  // Team 权限 v2（Annie 2026-10-25）。
  ["/settings/team", "Team"],
  // Farm out 转单（Annie 2026-10-15 看预览同意）。
  ["/settings/farm-out-partners", "Farm out Partners"],
  ["/settings/farm-out-timetable", "Farm out Timetable"],
  ["/farm-out-report", "Farm out Report"],
];

const BY_LENGTH = [...PAGE_TITLES].sort((a, b) => b[0].length - a[0].length);

export function pageTitleFor(pathname: string): string {
  // 订单详情：旧模板是 Order Detail。
  if (/^\/orders\/[^/]+/.test(pathname)) return "Order Detail";
  // 每家 Partner 自己的时刻表（G199）。
  if (/^\/settings\/farm-out-partners\/[^/]+\/timetable/.test(pathname))
    return "Farm out Timetable";
  const hit = BY_LENGTH.find(
    ([p]) => pathname === p || pathname.startsWith(`${p}/`),
  );
  return hit ? hit[1] : "";
}
