/**
 * 三个上传发送入口（Tour confirmation、Morning Pickup › Send、Tickets）只收 Rezdy 的 CSV，
 * 不收 Excel（Annie 2026-12-03：「你帮我把三个上传发送的端口都禁止excel表格上传，只能上传csv」）。
 * 前端先挡；后端三个接口收到 .xlsx 也回 400，用同一句话。
 * 不用于 Cfm # 上传、waiver 上传、批量导入、Farm out 时刻表（那些不是发送入口）。
 */
export const CSV_ONLY_ACCEPT = ".csv";

export const CSV_ONLY_MESSAGE =
  "Only CSV files can be uploaded. Download the manifest from Rezdy as a CSV and upload it as is, without opening it in Excel.";

/** 没选文件时的提示，三个入口同一句（「改一种发送的要求，所有页面改成一样」）。 */
export const CSV_NO_FILE_MESSAGE = "Please select a .csv file.";

/** 按扩展名判断（大小写都算）。 */
export function isCsvFile(file: File | null | undefined): boolean {
  return !!file && /\.csv$/i.test(file.name);
}
