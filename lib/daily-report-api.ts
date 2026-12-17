import { apiFetch } from "@/lib/api-client";
import type {
  DashboardWidgets,
  LunchCounts3,
  LunchReceipt,
  DashboardWidgetVisibility,
  OperationReportCreateResult,
  OperationReportDetail,
  OperationReportInput,
  OperationReportList,
  OperationReportPatch,
  OperationReportQuery,
  OperationReportUpdate,
  OperationReport,
  NoShowContact,
  NoShowContactInput,
  NoShowPrefill,
  OrderContext,
  ReportAssignee,
} from "@/types";

/** 板块 id：后端 dashboard_widgets_visibility 里登记的 key。 */
export const DOR_WIDGET_ID = "daily_operation_report";

/**
 * 板块可见性（所有登录员工可读）。读不到（404 / 403 / 出错）一律当不可见：调用方不要再去请求 DOR 接口——
 * 非 Super Admin 在开关关着时调 DOR 接口会 403。
 */
export function fetchDashboardWidgets(
  signal?: AbortSignal,
): Promise<DashboardWidgets> {
  return apiFetch<DashboardWidgets>("/api/settings/dashboard-widgets", {
    cache: "no-store",
    signal,
  });
}

/** 开关只有 Super Admin 能改（其他人 403）。位置和样子待 Annie 看 preview，这里先备好接口。 */
export function updateDashboardWidgets(
  widgets: Record<string, DashboardWidgetVisibility>,
): Promise<DashboardWidgets> {
  return apiFetch<DashboardWidgets>("/api/settings/dashboard-widgets", {
    method: "PUT",
    body: { widgets },
  });
}

/**
 * 「Also allowed」整份替换（只有 Super Admin；后端 33，2026-11-08）：[] = 清空。
 * 名单只收在用的后台账号，别的 ⇒ 400（后端原话），什么都不写。
 */
export function updateAllowedUsers(
  key: string,
  userIds: number[],
): Promise<DashboardWidgets> {
  return apiFetch<DashboardWidgets>("/api/settings/dashboard-widgets", {
    method: "PUT",
    body: { allowed_users: { [key]: userIds } },
  });
}

/** 不带 status = 后端默认 open,in_progress（Dashboard 块直接用）。 */
export function fetchOperationReports(
  query: OperationReportQuery = {},
  signal?: AbortSignal,
): Promise<OperationReportList> {
  return apiFetch<OperationReportList>("/api/operation-reports", {
    cache: "no-store",
    signal,
    query: { ...query },
  });
}

export function fetchOperationReport(
  id: number,
  signal?: AbortSignal,
): Promise<OperationReportDetail> {
  return apiFetch<OperationReportDetail>(`/api/operation-reports/${id}`, {
    cache: "no-store",
    signal,
  });
}

/** 同一个 client_token 再提交返回第一次那条（duplicate: true），不会重复写库。 */
export function createOperationReport(
  input: OperationReportInput,
): Promise<OperationReportCreateResult> {
  return apiFetch<OperationReportCreateResult>("/api/operation-reports", {
    method: "POST",
    body: input,
  });
}

/** 只带要改的键；null 的 follow_up_user_id = 取消指派。需要 report.edit（主管及以上），否则 403。 */
export async function updateOperationReport(
  id: number,
  patch: OperationReportPatch,
): Promise<OperationReport> {
  const result = await apiFetch<{ report: OperationReport }>(
    `/api/operation-reports/${id}`,
    { method: "PATCH", body: patch },
  );
  return result.report;
}

/** 加一条 Updates（G224）。text 最多 2000 字；partner 后端回 403。 */
export async function addReportUpdate(
  id: number,
  text: string,
): Promise<OperationReportUpdate> {
  const result = await apiFetch<{ update: OperationReportUpdate }>(
    `/api/operation-reports/${id}/updates`,
    { method: "POST", body: { text } },
  );
  return result.update;
}

export async function fetchReportAssignees(
  signal?: AbortSignal,
): Promise<ReportAssignee[]> {
  const result = await apiFetch<{ users: ReportAssignee[] }>(
    "/api/operation-reports/assignees",
    { cache: "no-store", signal },
  );
  return result.users;
}

/**
 * G361 No show：填了订单号后带出团期、产品、接客点、司机、导游、车号、Farm out（后端从 Order List + Main manifest + Dispatch 取）。
 * found: false = 不在 Order List，照样能登记、格子手填；一单几天 ⇒ days 几项，让 staff 选一天。
 */
export function fetchNoShowPrefill(
  orderNumber: string,
  signal?: AbortSignal,
): Promise<NoShowPrefill> {
  return apiFetch<NoShowPrefill>("/api/operation-reports/no-show/prefill", {
    cache: "no-store",
    signal,
    query: { order_number: orderNumber },
  });
}

/**
 * G361 N6：这单以前的记录（四类登记 + ★ Notes + No show 标记）。没有 orders.view 的人后两样的键不在。
 */
export function fetchOrderContext(
  orderNumber: string,
  signal?: AbortSignal,
): Promise<OrderContext> {
  return apiFetch<OrderContext>("/api/operation-reports/order-context", {
    cache: "no-store",
    signal,
    query: { order_number: orderNumber },
  });
}

/** G361 No show 联系记录：只加，不能改 / 删；partner 后端 403。 */
export async function addNoShowContact(
  id: number,
  input: NoShowContactInput,
): Promise<NoShowContact> {
  const result = await apiFetch<{ contact: NoShowContact }>(
    `/api/operation-reports/${id}/contacts`,
    { method: "POST", body: input },
  );
  return result.contact;
}

/** DOR Lunch receipt：只收 JPG / PNG / WebP，每张 ≤10 MB（后端 lunch_reports.MAX_UPLOAD_BYTES，按文件内容认格式）。 */
export const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;

/** 前端先拦：类型不对 / 太大 ⇒ 不传。浏览器认不出类型（空串）时看扩展名。 */
export function receiptFileOk(file: File): boolean {
  const typeOk = file.type
    ? RECEIPT_TYPES.includes(file.type)
    : /\.(jpe?g|png|webp)$/i.test(file.name);
  return typeOk && file.size > 0 && file.size <= RECEIPT_MAX_BYTES;
}

/** 给 Lunch 报告传一张餐馆小票（multipart file）⇒ 201 {receipt}。只加不删；partner 后端 403；不是 Lunch 400。 */
export async function uploadLunchReceipt(
  reportId: number,
  file: File,
): Promise<LunchReceipt> {
  const form = new FormData();
  form.append("file", file, file.name);
  const result = await apiFetch<{ receipt: LunchReceipt }>(
    `/api/operation-reports/${reportId}/receipts`,
    { method: "POST", body: form },
  );
  return result.receipt;
}

/**
 * DOR Lunch 第二步（后端包 dor-lunch-receipt）：重读一张小票的份数 ⇒ 200 {receipt}。读完才回（最长约 30 秒）；
 * 读不出照样 200，receipt.read_error 是后端原话。
 */
export async function rereadLunchReceipt(
  reportId: number,
  receiptId: number,
): Promise<LunchReceipt> {
  const result = await apiFetch<{ receipt: LunchReceipt }>(
    `/api/operation-reports/${reportId}/receipts/${receiptId}/read`,
    { method: "POST" },
  );
  return result.receipt;
}

/** 第二步：staff 改一张小票的三种份数（0–999 整数；全 0 = 这张不算）⇒ 200 {receipt}；400 detail 红字照写。 */
export async function saveLunchReceiptTotals(
  reportId: number,
  receiptId: number,
  totals: LunchCounts3,
): Promise<LunchReceipt> {
  const result = await apiFetch<{ receipt: LunchReceipt }>(
    `/api/operation-reports/${reportId}/receipts/${receiptId}/totals`,
    { method: "PUT", body: totals },
  );
  return result.receipt;
}

/** 一张小票的图片地址（同源 GET，带 cookie；partner 403）。<img src> / 新标签页直接用。 */
export function lunchReceiptUrl(reportId: number, receiptId: number): string {
  return `/api/operation-reports/${reportId}/receipts/${receiptId}`;
}
