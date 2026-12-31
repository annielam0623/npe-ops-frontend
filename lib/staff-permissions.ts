"use client";

import { useEffect, useState } from "react";

import { apiFetch } from "@/lib/api-client";
import { usePageVisibility } from "@/lib/page-visibility";

/**
 * 员工权限（Team 权限 v2 第三步，Annie 2026-10-26 对 preview 第 2 版
 * https://claude.ai/artifact/AmaVXWDo7joP2RfRPfhAQr 说「动手」，Q1–Q8 按建议）。
 *
 * - 数据：后端 `GET /api/me/permissions` → 我在 Settings › Team 被勾了哪些项（Super Admin 返回全部）。
 * - 只看勾（Annie 2026-10-31「只看勾，不兜底」，2026-11-01「动手」；后端 64 a987105a）：除 Super Admin 外一律按这份列表藏，
 *   不叠角色、不读总开关 staff_permissions——后端回的已经是生效的那份（角色标准内的勾 + 开关对他开着时的特批勾）。
 *   读不到 / 出错：员工照旧不藏（后端照样挡），partner 什么都不给看。
 * - 一律按勾藏，不看 `wired`（Q4 A）：批次之间入口不会忽隐忽现。
 * - 外部账号（`/api/me` 的 role = "partner"，例如 CCL，Annie 2026-10-26 选方案 B）：不管总开关，一律按勾；
 *   权限读不到就什么都不给看。
 * - partner 首页（Annie 2026-10-27「动手」，preview https://claude.ai/artifact/A3ia5c3Lw9aQv7Fo9UYTJC）：
 *   首页固定是 /dashboard 上的 partner 版（整张 7 Days Forecast），不看 dashboard.view、不看 Team 页设的首页（Q5 A、Q7 A）；
 *   只能看（「合作方只能看manifest和订单，不能改或者选任何功能」）：除了 .view 以外的项一律当没勾；
 *   Farm out Report 不给（「关」）。
 * - `messages.*` 后端这次不接（含义没定，后端 17 2026-10-26），前端不按它们藏任何东西。
 * - partner 只能开表里有、勾了的页面：不在表里的路径（旧后台链接、Notifications 之类）一律不给，
 *   它们请求的接口后端对 partner 都是 403（后端 8a 2026-10-26）。
 */

interface MyPermissionsResponse {
  is_superadmin: boolean;
  permissions: { code: string; module: string; wired: boolean }[];
  default_home: string | null;
}

export function fetchMyPermissions(
  signal?: AbortSignal,
): Promise<MyPermissionsResponse> {
  return apiFetch<MyPermissionsResponse>("/api/me/permissions", {
    cache: "no-store",
    signal,
  });
}

/**
 * Human Resource 四个页签各自的「看」（Profile / Schedule / Working Record / Payroll，后端 v205）。
 * Schedule 的改 = schedule.edit（Staff Schedule › Read & edit），Working Record 没有改，Payroll 只给 Admin 以上。
 */
export const HR_TAB_VIEW_CODES = [
  "settings.hr.view",
  "settings.hr.schedule.view",
  "settings.hr.record.view",
  "settings.payroll.view",
  // Guide & Driver Commission（后端 G480，v217）：员工都有 enter；manage 只给 Admin 以上。
  "settings.hr.commission.enter",
  "settings.hr.commission.manage",
] as const;

/**
 * 每个页面要哪一项（任一项有就能打开）。按前缀匹配，最长的前缀优先；`null` = 谁都能开（不拦）。
 * 不在表里的路径：员工不拦，partner 不给。对照 preview 第 7 节。
 */
/**
 * White Label 账号（Annie 2026-12-22「把gray line这种划为另一类就好了」「叫white label」「他们只需要看到moring tracking」）：
 * `/api/me` 的 role = "white_label"（后端 c9）。只有这一页：登录落这页，别的页面一律送回这页，不按勾。
 */
export const WHITE_LABEL_HOME = "/partner/morning-tracking";

const ROUTE_PERMISSIONS: readonly (readonly [
  string,
  readonly string[] | null,
])[] = [
  ["/dashboard", ["dashboard.view"]],
  ["/forecast", ["forecast.view"]],
  ["/manifests", ["manifests.view"]],
  ["/orders", ["orders.view"]],
  ["/dispatch", ["dispatch.view"]],
  // 151 题 ⑧：Bus Manifests 入口页，同 Dispatch 的 View。
  ["/bus-manifests", ["dispatch.view"]],
  ["/forms", ["forms.view"]],
  ["/schedule", ["schedule.view"]],
  // My schedule（Annie 2026-11-19）：员工自己的班 + 请假。
  ["/my-schedule", ["schedule.view"]],
  // 周三确认排班的邮件链接页：不用登录，不拦。
  ["/schedule/confirm/link", null],
  ["/schedule/confirm/period", null],
  // 外勤手机页：靠短信链接的 cookie 认人，后端自己判，这里不拦。
  ["/field", null],
  // 办公室看的只读预览（Dispatch 的 Guide page ↗）：同旧 /guide/preview，能开 Dispatch 的人（含 partner）。
  ["/field/preview", ["dispatch.view"]],
  ["/daily-report", ["report.view"]],
  ["/morning-pickup", ["morning.view"]],
  ["/tour-confirmation", ["tour.view"]],
  ["/tickets-reminder", ["tickets.view"]],
  // 后端：logs.view / tour.view / tickets.view 任一项。
  ["/broadcasting-log", ["logs.view", "tour.view", "tickets.view"]],
  ["/order-log", ["logs.view"]],
  ["/send-log", ["logs.view"]],
  ["/sales-report", ["reports.view"]],
  ["/ops-summary", ["reports.view"]],
  ["/promotion-stats", ["reports.view"]],
  // Q7 A：Farm out Report 跟 reports.view（开关 farm_out_report 照旧，两道都要过）。
  ["/farm-out-report", ["reports.view"]],
  ["/workspace", ["workspace.use"]],
  ["/quotation", ["quotation.create"]],
  ["/task-board", ["taskboard.use"]],
  ["/bug-reports", ["bugs.use"]],
  ["/settings/content-studio", ["settings.content"]],
  ["/settings/pickup-locations", ["settings.pickup"]],
  ["/settings/products", ["settings.products"]],
  ["/settings/farm-out-partners", ["settings.farm_out"]],
  ["/settings/farm-out-timetable", ["settings.farm_out"]],
  ["/settings/vehicles", ["settings.vehicles"]],
  ["/settings/auto-send", ["settings.auto_send"]],
  // 合并后的 Team 页（原来的 Users）：后端 /api/users/* 照角色 require_admin、/api/team/* 只有 Super Admin（64 2026-11-01），
  // 不按勾拦，页面自己按 is_admin 挡。
  ["/settings/users", null],
  ["/settings/team", null],
  ["/settings/teams", ["settings.users"]],
  // HR 四页签分开划权限（Annie 2026-12-15「HR权限都动手」，preview 4XLq5tPzccajbdWGLqxiQZ）：任一页签能看就出侧栏。
  // 批假人一个勾都没有也能从请假链接进 Schedule 总览：permission-gate 的 SELF_GATED 放行，页面自己判。
  ["/settings/hr", [...HR_TAB_VIEW_CODES]],
  ["/settings/transfer-charter", ["quotation.rates_edit"]],
  // Q8 A：新项 settings.workspace 要等后端迁移；没加之前谁都没有这一项 ⇒ 只有 Super Admin 能开。
  ["/settings/workspace", ["settings.workspace"]],
  // Gray Line 合作方页（Annie 2026-12-22「Gray Line 页动手」，preview A1Fq2p3oHwqVPLjmZBNgU8 v2）：不按勾，
  // 能不能看由后端 /api/partner/* 判（只给 White Label 账号 + Super Admin 带 operator_id 预览），页面照后端原话显示。
  [WHITE_LABEL_HOME, null],
];

/** 打开这个路径要哪些项（任一）；null = 谁都不拦；undefined = 不在表里（员工不拦，partner 不给）。 */
export function requiredForPath(
  path: string,
): readonly string[] | null | undefined {
  const pathname = path.split(/[?#]/)[0];
  let best: (typeof ROUTE_PERMISSIONS)[number] | null = null;
  for (const entry of ROUTE_PERMISSIONS) {
    const [prefix] = entry;
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      if (!best || prefix.length > best[0].length) best = entry;
    }
  }
  return best ? best[1] : undefined;
}

/**
 * partner 永远不给的对外发送（Annie 2026-10-27，后端 17 转，原话「发送只能是我们内部员工发送」，只管对外的这 7 项，同后端 d7）。
 * reports.send_daily 不算：那是手动补发晚上那份内部 Excel，收件人都是内部。
 * Team 页以 catalog 的 staff_only 为准，catalog 没带时也用这张表（components/team-permissions/access.ts）。
 */
const PARTNER_NEVER = new Set([
  "dispatch.send",
  "manifests.send",
  "tour.send",
  "morning.send",
  "tickets.send",
  "broadcast.send",
  "messages.reply",
]);

export function isSendCode(code: string): boolean {
  return PARTNER_NEVER.has(code);
}

/** 整页只为发送的页面：partner 一律打不开（侧栏 / shortcut 也不出），不看勾。 */
const PARTNER_SEND_PAGES = [
  "/tour-confirmation/send",
  "/morning-pickup/send",
  "/tickets-reminder/send",
];

/** partner 怎么勾都打不开的页面：整页只为发送的、Farm out Report（Annie 2026-10-27「关」）。 */
const PARTNER_CLOSED_PAGES = [...PARTNER_SEND_PAGES, "/farm-out-report"];

/**
 * 整页都是钱的页面（Farm out Report、Sales Report）：除了页面本身要的项，还要勾 orders.money_view（题 8）；
 * 没勾就侧栏 / shortcut 不出、打不开（后端这时这几个接口 403）。
 */
const MONEY_PAGES = ["/farm-out-report", "/sales-report"];

function isMoneyPage(path: string): boolean {
  const pathname = path.split(/[?#]/)[0];
  return MONEY_PAGES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
}

function isPartnerClosedPage(path: string): boolean {
  const pathname = path.split(/[?#]/)[0];
  return PARTNER_CLOSED_PAGES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
}

interface PermSnapshot {
  loaded: boolean;
  /** 读成功了；失败 = 照旧（不藏）。 */
  ok: boolean;
  isSuperAdmin: boolean;
  codes: ReadonlySet<string>;
  defaultHome: string | null;
}

let snapshot: PermSnapshot = {
  loaded: false,
  ok: false,
  isSuperAdmin: false,
  codes: new Set(),
  defaultHome: null,
};
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** 整站只读一次（换页不重读），同 page-visibility。 */
function ensureLoaded(): Promise<void> {
  if (snapshot.loaded) return Promise.resolve();
  if (inflight) return inflight;
  inflight = fetchMyPermissions()
    .then(
      (r): PermSnapshot => ({
        loaded: true,
        ok: true,
        isSuperAdmin: !!r.is_superadmin,
        codes: new Set(r.permissions.map((p) => p.code)),
        defaultHome: r.default_home || null,
      }),
      (): PermSnapshot => ({ ...snapshot, loaded: true, ok: false }),
    )
    .then((next) => {
      snapshot = next;
      for (const l of listeners) l();
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export interface Permissions {
  /** 结果定了：总开关读完；对我开着的话，权限也读完。没定之前页面先不画（不请求它的接口）。 */
  ready: boolean;
  /** 正在按勾藏（总开关对我开着、权限读到了、我不是 Super Admin）。 */
  active: boolean;
  /** 有这一项吗（没在按勾藏时一律 true）。 */
  can: (code: string) => boolean;
  /** 任一项有就行。 */
  canAny: (codes: readonly string[]) => boolean;
  /** 能打开这个路径吗（按 ROUTE_PERMISSIONS）。 */
  canOpen: (path: string) => boolean;
  /** Settings › Team 里给这个人设的首页（没有 dashboard.view 的人登录后去这里）。 */
  defaultHome: string | null;
  /** 外部账号（External partner 或 White Label）。 */
  isPartner: boolean;
  /** White Label 账号（role = white_label）：只有 /partner/morning-tracking，不按勾。 */
  isWhiteLabel: boolean;
  /** 用 partner 的版面：partner、而且不是 Super Admin（没有侧栏，顶栏只有 Home + 勾了的页，首页是整张 Forecast）。 */
  partnerView: boolean;
  /**
   * 我是 partner、没被勾这一项（方案 B：partner 一律按勾显示按钮）。读失败 / 没读完也算没勾。
   * partner 只能看（Annie 2026-10-27）：不是 .view 的项（.edit / .export / 发送……）永远 true，勾了也不给。
   * 员工、Super Admin 一律 false（员工的按钮级权限以后另做）。
   */
  partnerLacks: (code: string) => boolean;
  /**
   * 客人对话（后端 d7 53a1a39d）：messages.view = 看对话（Dashboard Messages、tracking 页对话格 / 弹窗），
   * messages.reply = 写（回复、内部备注、指派、Take action）。partner 按勾（reply 永远没有，见 isSendCode）；
   * 员工等 STAFF_MESSAGES_BY_TICK 打开才按勾，之前一律 true。
   */
  canMessages: (code: "messages.view" | "messages.reply") => boolean;
  /**
   * tracking 页单行的 Take action / Mark as actioned（PUT /api/bookings/{id}/take-action，后端 d7 2026-10-27）：
   * 门票页看 tickets.send，Tour / 早班看 tour.send 或 morning.send；partner 永远没有。
   * Dashboard 的 Multi Orders Take action（/booking-notes/multi/take-action）不走这里，照旧按 messages.reply。
   */
  canRowTakeAction: (page: "tickets" | "tour" | "morning") => boolean;
  /**
   * 能看价格 / 代理商 / 佣金（勾 `orders.money_view`「See prices, agent & commission」，Annie 2026-11-02 题 8「动手」：
   * 「除了客人的基本信息，CCL看不到任何有价格的信息」）。没勾 ⇒ 价格栏、价格块整栏不出，Columns 里也加不上。
   * Super Admin 恒有；规则同 `can()`（读失败员工照旧、partner 一律没有）。后端没勾时也去掉这些字段，前端只管不出空栏。
   */
  canSeeMoney: boolean;
}

/** 价格 / 代理商 / 佣金这一勾（后端 v142 迁移加，Team 页 Orders 组）。 */
export const MONEY_VIEW = "orders.money_view";

/** partner 的首页：/dashboard 上的 partner 版（Q1 A），不读后端给的 default_home（Q7 A）。 */
const PARTNER_HOME = "/dashboard";

/**
 * 员工的客人对话也按 messages.view / reply 的勾（主窗口 ad 2026-10-27：先确认 37 个员工都勾了再开）。
 * true = 员工也按勾（只看勾以后一律按勾）。false = 员工照旧，只有 partner 按勾。
 */
const STAFF_MESSAGES_BY_TICK = true;

export function usePermissions(): Permissions {
  const vis = usePageVisibility();
  const isWhiteLabel = vis.me?.role === "white_label";
  // White Label 也算外部账号：只读、不收通知、不能发送这些规矩照旧（!isPartner 的守卫都管到它）。
  const isPartner = vis.me?.role === "partner" || isWhiteLabel;
  // 只看勾：除 Super Admin 外都读（不再看总开关）。
  const loadTicks = vis.loaded && !vis.isSuperAdmin;
  const [snap, setSnap] = useState(snapshot);
  // 和 /api/me、dashboard-widgets 同时发（页面提速，Annie 2026-11-05「改变速度的三步，动手」）：
  // 不再等 /api/me 回来、知道是不是 Super Admin 才发；Super Admin 读回来的结果不用（loadTicks 为 false）。
  useEffect(() => {
    const listener = () => setSnap(snapshot);
    listeners.add(listener);
    void ensureLoaded().then(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const ready = vis.loaded && (!loadTicks || snap.loaded);
  // 读失败：员工照旧（不藏）；partner 什么都不给看（codes 是空的）。
  const active =
    loadTicks && snap.loaded && (snap.ok ? !snap.isSuperAdmin : isPartner);
  const can = (code: string) => !active || snap.codes.has(code);
  const canAny = (codes: readonly string[]) => codes.some(can);
  const partnerView = isPartner && !vis.isSuperAdmin;
  const partnerLacks = (code: string) =>
    partnerView &&
    (isSendCode(code) ||
      !code.endsWith(".view") ||
      !(active && snap.codes.has(code)));
  return {
    ready,
    active,
    can,
    canAny,
    canOpen: (path) => {
      // White Label 只有这一页（不看勾）。
      if (isWhiteLabel && !vis.isSuperAdmin)
        return path.split(/[?#]/)[0] === WHITE_LABEL_HOME;
      if (partnerView && isPartnerClosedPage(path)) return false;
      if (isMoneyPage(path) && !can(MONEY_VIEW)) return false;
      const need = requiredForPath(path);
      // partner 首页不看 dashboard.view（Q5 A）。
      if (partnerView && need?.includes("dashboard.view")) return true;
      if (need === null) return true;
      if (need === undefined) return !(active && isPartner);
      return canAny(need);
    },
    defaultHome: partnerView
      ? isWhiteLabel
        ? WHITE_LABEL_HOME
        : PARTNER_HOME
      : active
        ? snap.defaultHome
        : null,
    isPartner,
    isWhiteLabel,
    partnerView,
    partnerLacks,
    canMessages: (code) =>
      // White Label：这一页的对话只读（Annie Q1「全部都给」；回复永远没有）。
      isWhiteLabel
        ? code === "messages.view"
        : isPartner
          ? !partnerLacks(code)
          : !STAFF_MESSAGES_BY_TICK || can(code),
    canRowTakeAction: (page) =>
      !isPartner &&
      (page === "tickets"
        ? can("tickets.send")
        : canAny(["tour.send", "morning.send"])),
    canSeeMoney: can(MONEY_VIEW),
  };
}
