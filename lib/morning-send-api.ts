import { apiFetch } from "@/lib/api-client";
import type {
  MorningMessagePreview,
  MorningPreview,
  MorningSendResponse,
  MorningSendType,
} from "@/types";

/**
 * 早班接客提醒一律 SMS + Email（置顶 106，Annie 2026-11-09「前后端都写死，mornning发送就是sms+email」「动手」）。
 * 两个入口一起：这里（Morning Pickup › Send，上传文件发）和 Dispatch 的 relay-send（lib/dispatch-api.ts RELAY_SEND_TYPE）。
 */
export const MORNING_SEND_TYPE: MorningSendType = "combined";

/** 早班只有一个模板，用示例客人渲染短信和客人追踪页。纯读。 */
export function fetchMorningMessagePreview(
  signal?: AbortSignal,
): Promise<MorningMessagePreview> {
  return apiFetch<MorningMessagePreview>(
    "/api/notifications/morning-pickup/message-preview",
    { cache: "no-store", signal },
  );
}

/** 上传 manifest（只收 .csv，2026-12-03 起；页面先挡 .xlsx，后端也回 400）：解析文件，并标出今天（洛杉矶）已经发过的订单。不发送任何东西。 */
export function previewMorningManifest(file: File): Promise<MorningPreview> {
  const form = new FormData();
  form.append("file", file);
  return apiFetch<MorningPreview>("/api/notifications/morning-pickup/preview", {
    method: "POST",
    body: form,
    cache: "no-store",
  });
}

/**
 * ⚠️ 真实发送：后端重新解析同一个文件，只给 orders 里的订单发，其余行返回 skipped。
 * 团期 = 文件日期（140 / 后端 G311，Annie 2026-11-14）：预览给 file_date；不是今天要带 confirm_date，否则后端 400 不发。
 *
 * 🔴 orders 不能为空，而且必须是合法 JSON 数组：后端 `selected_orders` 缺失或解析失败时
 *    会**发给文件里的所有人**（send.py 的向后兼容分支）。
 *
 * 服务端查重（后端 2026-10-06，E141）：今天早班线发过的单一律跳过（reason "already_sent"），
 * 除非它在 sendAnyway 里、而且最近一次发出去早于 previewAt（预览接口给的时间）——所以 Send anyway 只多发一次。
 * 文件里同一单两行只发第一行（reason "listed_twice"）。
 *
 * 渠道固定 SMS + Email（置顶 106）：send_type 一律 MORNING_SEND_TYPE，调用处传不了别的值。
 */
export function sendMorningBatch(
  file: File,
  orders: string[],
  guard: {
    sendAnyway: string[];
    vanAnyway: string[];
    previewAt: string;
    /** 140（G311）：文件日期不是洛杉矶今天时带（lib/other-day.ts confirmDateField），staff 在红日期框点了 Yes 才有。 */
    confirmDate?: string;
  },
): Promise<MorningSendResponse> {
  if (orders.length === 0) {
    throw new Error("No orders selected.");
  }
  const form = new FormData();
  form.append("file", file);
  form.append("send_type", MORNING_SEND_TYPE);
  form.append("selected_orders", JSON.stringify(orders));
  form.append("send_anyway", JSON.stringify(guard.sendAnyway));
  // 车号无效的单：不在这个数组里就被后端跳过（invalid_van），重复单的 send_anyway 代替不了它。旧后端会忽略这个字段。
  form.append("van_anyway", JSON.stringify(guard.vanAnyway));
  form.append("preview_at", guard.previewAt);
  if (guard.confirmDate) form.append("confirm_date", guard.confirmDate);
  return apiFetch<MorningSendResponse>("/send/morning-pickup", {
    method: "POST",
    body: form,
    cache: "no-store",
  });
}
