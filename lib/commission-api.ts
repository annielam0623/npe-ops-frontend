import { apiFetch } from "@/lib/api-client";
import { ApiError } from "@/types";
import type { ActionLogPage } from "@/types";

// ── HR › Guide & Driver Commission（Annie 2026-12-24 起，preview https://claude.ai/artifact/NDTPGHWAgZUjQSCC9LA9vv v2.7；
//    2026-12-26「Q1 选 A，Commission 动手」）。后端 G480 已上线：app/routers/guide_commission.py（e73b4b04）。
// 权限：settings.hr.commission.enter（看行、补漏报、改 / 删还没 Paid 的行；回包没有金额键）；
//       settings.hr.commission.manage（Admin 及以上：金额、每人合计、CSV、Paid / Pending、Supplier Pay、Add-ons 和费率）。
// Q1 A：Paid 的行员工不能改 / 删（后端 403 "This row is paid. Only an admin can change it."），Admin 能改、能改回 Pending。
// v2.7（西峡 / 南峡分开、Paid 锁、Supplier files / check）：后端 4d task/hr-commission-be e3a32a22，
// 合同 docs/interfaces/hr-commission-supplier-2026-12-26.md（等 migrate_v219 上 main）。还没上线时：行没有 tour / locked、
// 没有 groups ⇒ 页面按 add-on 的团自己分、自己算；supplier 接口 404 ⇒ 页面不出那一条。

export interface CommissionPerson {
  hr_id: number | null;
  name: string;
  in_hr: boolean;
}

export type CommissionStatus = "" | "pending" | "paid";
export type CommissionSource = "guide" | "office" | "import";

/** 一行。金额键（rate / commission / due_* / supplier_pay*）只有 manage 才有：前端「有键才出」。 */
export interface CommissionEntry {
  id: number;
  order_number: string;
  supplier_conf: string;
  lead_guest_name: string;
  service_date: string | null;
  week: number | null;
  pax: number | null;
  addon_id: number | null;
  product_name: string;
  guide: CommissionPerson | null;
  driver: CommissionPerson | null;
  status: CommissionStatus;
  status_label: string;
  source: CommissionSource;
  paid_at: string | null;
  paid_by: string;
  no_rate: boolean;
  created_by: string;
  created_at: string | null;
  updated_by: string;
  updated_at: string | null;
  rate?: string | null;
  commission?: string | null;
  due_guide?: string | null;
  due_driver?: string | null;
  supplier_pay?: string;
  supplier_pay_label?: string;
  /** v2.7：行所在的团（add-on 的团；没有 ⇒ tour "No tour"、manifest_id null）。 */
  manifest_id?: number | null;
  tour?: string;
  /** v2.7：Paid 且看的人没有 manage ⇒ 只读（save / delete 回 403）。 */
  locked?: boolean;
}

/** 一个人在一个团里的合计（manage）。 */
export interface CommissionPersonTotal {
  person_key: string;
  hr_id: number | null;
  name: string;
  in_hr: boolean;
  rows: number;
  pax: number;
  due_guide: string;
  due_driver: string;
  due: string;
  paid: string;
  pending: string;
}

/** v2.7：每个团一份，不出两边加在一起的总数。金额键只有 manage 有。 */
export interface CommissionGroup {
  manifest_id: number | null;
  tour: string;
  rows: number;
  pax: number;
  commission?: string;
  paid?: string;
  pending?: string;
  no_rate_rows?: number;
  people?: CommissionPersonTotal[];
}

export interface CommissionEntriesResponse {
  can_manage: boolean;
  from: string | null;
  to: string | null;
  rows: CommissionEntry[];
  /** v2.7。旧后端没有 ⇒ 页面自己按团分。 */
  groups?: CommissionGroup[];
}

export interface CommissionRate {
  id: number;
  addon_id: number;
  from: string;
  rate: string | null;
  created_by: string;
}

export interface CommissionAddon {
  id: number;
  manifest_id: number;
  tour: string;
  label: string;
  product_name: string;
  sort_order: number;
  active: boolean;
  /** manage 才有。 */
  rate_today?: string | null;
  rates?: CommissionRate[];
}

export interface CommissionOptions {
  can_manage: boolean;
  addons: CommissionAddon[];
  guides: { hr_id: number; name: string }[];
  drivers: { hr_id: number; name: string }[];
  supplier_pay: { value: string; label: string }[];
  /** manage 才有（加 add-on 选团）。 */
  tours?: { id: number; name: string; active: boolean }[];
}

export interface CommissionRange {
  from: string;
  to: string;
}

/** tour = 团的 manifest id 或 "none"（没有团的行）；空 = 全部。 */
export interface CommissionFilters {
  person?: string;
  status?: string;
  tour?: string;
}

function filterQuery(f: CommissionFilters): Record<string, string> {
  return {
    ...(f.person ? { person: f.person } : {}),
    ...(f.status ? { status: f.status } : {}),
    ...(f.tour ? { tour: f.tour } : {}),
  };
}

export function fetchCommissionEntries(
  range: CommissionRange,
  filters: CommissionFilters,
  signal?: AbortSignal,
): Promise<CommissionEntriesResponse> {
  return apiFetch<CommissionEntriesResponse>("/api/commission/entries", {
    cache: "no-store",
    signal,
    query: { from: range.from, to: range.to, ...filterQuery(filters) },
  });
}

export function commissionCsvUrl(
  range: CommissionRange,
  filters: CommissionFilters,
): string {
  const q = new URLSearchParams({
    from: range.from,
    to: range.to,
    ...filterQuery(filters),
  });
  return `/api/commission/entries.csv?${q.toString()}`;
}

export function fetchCommissionOptions(
  signal?: AbortSignal,
): Promise<CommissionOptions> {
  return apiFetch<CommissionOptions>("/api/commission/options", {
    cache: "no-store",
    signal,
  });
}

/** 存一行要带的键（新加不带 id；改只带改了的键）。supplier_pay 只有 manage 能带。 */
export interface CommissionEntryInput {
  id?: number;
  order_number?: string;
  supplier_conf?: string;
  lead_guest_name?: string;
  service_date?: string | null;
  pax?: number | string | null;
  addon_id?: number | null;
  guide?: { hr_id: number } | { name: string } | null;
  driver?: { hr_id: number } | { name: string } | null;
  supplier_pay?: string;
}

export interface CommissionSaveResult {
  index: number;
  ok: boolean;
  changed?: boolean;
  entry?: CommissionEntry;
  warnings?: string[];
  error?: string;
  status?: number;
}

export function saveCommissionEntries(
  rows: CommissionEntryInput[],
): Promise<{ results: CommissionSaveResult[] }> {
  return apiFetch("/api/commission/entries/save", {
    method: "POST",
    body: { rows },
  });
}

export function deleteCommissionEntry(id: number): Promise<{ deleted: number }> {
  return apiFetch(`/api/commission/entries/${id}`, { method: "DELETE" });
}

export function setCommissionPaid(
  ids: number[],
  paid: boolean,
): Promise<{ changed: CommissionEntry[] }> {
  return apiFetch("/api/commission/entries/paid", {
    method: "POST",
    body: { ids, paid },
  });
}

export interface CommissionLookupDay {
  service_date: string;
  week: number | null;
  order_number: string;
  lead_guest_name: string;
  tour: string;
  guide: { hr_id: number | null; name: string } | null;
  driver: { hr_id: number | null; name: string } | null;
}

export function lookupCommissionOrder(
  order: string,
  signal?: AbortSignal,
): Promise<{ found: boolean; days: CommissionLookupDay[] }> {
  return apiFetch("/api/commission/lookup", {
    cache: "no-store",
    signal,
    query: { order },
  });
}

export function fetchCommissionEntryHistory(
  id: number,
  before: string | null,
  signal?: AbortSignal,
): Promise<ActionLogPage> {
  return apiFetch<ActionLogPage>(`/api/commission/entries/${id}/history`, {
    cache: "no-store",
    signal,
    query: { limit: 50, ...(before ? { before } : {}) },
  });
}

export function fetchCommissionActionLog(
  before: string | null,
  signal?: AbortSignal,
): Promise<ActionLogPage> {
  return apiFetch<ActionLogPage>("/api/commission/action-log", {
    cache: "no-store",
    signal,
    query: { limit: 50, ...(before ? { before } : {}) },
  });
}

// ── Add-ons 设置和费率（manage）──

export interface CommissionAddonInput {
  id?: number;
  manifest_id: number;
  label: string;
  product_name: string;
  sort_order?: number;
  active?: boolean;
  /** 后端 409 confirm "papillon" 问过、答了 Save anyway 才带。 */
  confirm_papillon?: true;
  /** 新加一行要带第一条价。 */
  rate?: string;
  from?: string;
}

export function saveCommissionAddon(
  body: CommissionAddonInput,
): Promise<{ changed: boolean; addon: unknown; rate: unknown }> {
  return apiFetch("/api/commission/addons", { method: "PUT", body });
}

export function saveCommissionRate(body: {
  id?: number;
  addon_id: number;
  from: string;
  rate: string;
}): Promise<{ changed: boolean; rate: CommissionRate }> {
  return apiFetch("/api/commission/rates", { method: "PUT", body });
}

export function deleteCommissionRate(id: number): Promise<{ deleted: number }> {
  return apiFetch(`/api/commission/rates/${id}`, { method: "DELETE" });
}

// ── Supplier files + Supplier check（v2.7，后端 4d 合同第 2、3 节）──

/** waiting = 存好了、还没读（G480：Excel / CSV 只存不读；上传断线时也停在这）。 */
export type SupplierReadStatus = "waiting" | "read" | "error";

export interface SupplierFile {
  id: number;
  file_name: string;
  size: number;
  content_type: string;
  /** true = 照片 / PDF，能在页面里看。 */
  inline?: boolean;
  note: string;
  week?: number | null;
  uploaded_by: string;
  uploaded_at: string;
  read_status: SupplierReadStatus;
  /** error / waiting 时要显示的那句（后端原话）。 */
  read_error: string | null;
  lines: number;
  // ── 下面是 G480 加的；旧后端没有 ⇒ 页面照旧，不出行数的链接、不出 Read again（waiting 时）──
  /** true = 这种文件会读（PDF / 照片）；Excel、CSV = false。 */
  readable?: boolean;
  /** 有人改过行 ⇒ 不能再 Read again。 */
  edited?: boolean;
  /** 读出来了、但有话要说（几行要核对、日期不在这一周…），后端原话。 */
  notice?: string | null;
  totals?: SupplierTotals | null;
}

/** pax_unread / amount_unread > 0 ⇒ 有格子没读出来，合计不全。 */
export interface SupplierTotals {
  lines: number;
  pax: number;
  amount: string;
  invoice_total: string | null;
  pax_unread: number;
  amount_unread: number;
}

/** staff 能改的 5 格。 */
export const SHEET_FIELDS = [
  "supplier_conf",
  "service_date",
  "pax",
  "addon_id",
  "amount",
] as const;
export type SheetField = (typeof SHEET_FIELDS)[number];

/** 从 Papillon 单子上读出的一行（supplier_conf = Order 那一列 = 导游填的 conf #）。 */
export interface SheetLine {
  line_id: string;
  service_date: string | null;
  supplier_conf: string;
  reference: string;
  invoice: string;
  sheet_product: string;
  product_name: string;
  addon_id: number | null;
  pax: number | null;
  amount: string | null;
  /** 没看清、还没人核对的格子名（可能有页面不改的格子，例如 invoice_total：不管它）。 */
  unsure: string[];
  /** 要显示的句子。 */
  problems: string[];
  /** 还要不要人核对（后端跟 file.notice 用同一个判断）。 */
  to_check: boolean;
}

export interface SheetLines {
  file: SupplierFile;
  lines: SheetLine[];
  version: string | number;
}

/** 只发改了的、或点了 Correct as read 的格子；发了就算核对过。 */
export type SheetLineChange = { line_id: string } & Partial<{
  supplier_conf: string;
  service_date: string;
  pax: number;
  addon_id: number;
  amount: string;
}>;

export type SupplierCheckResult =
  | "matched"
  | "pax_differs"
  | "check_pax"
  | "check_conf"
  | "check_date"
  | "check_item"
  | "no_conf"
  | "not_on_sheet"
  | "none";

export interface SupplierEntryCheck {
  /** 可能有页面还不认识的新值 ⇒ 按「不认识」显示，不当成 not_on_sheet。 */
  result: SupplierCheckResult | (string & {});
  supplier_pax?: number | null;
  /** 对上了哪个 conf #（confs 里的 key）。 */
  conf_key?: string | null;
  sheet_conf?: string | null;
  sheet_date?: string | null;
}

/** 一个 conf # + 日期：同号的订单人数加起来再比，金额也只有一份。 */
export interface SupplierConf {
  key: string;
  supplier_conf: string;
  service_date: string;
  entry_ids: number[];
  orders: number;
  logged_pax: number;
  supplier_pax: number | null;
  amount: string | null;
}

/** supplier 表里有、没对上任何一行（导游没报）。 */
export interface SupplierLine {
  line_id: number | string;
  file_id: number;
  file_name: string;
  supplier_conf: string;
  service_date: string | null;
  lead_guest_name: string;
  product_name: string;
  addon_id: number | null;
  pax: number | null;
  amount?: string | null;
  manifest_id?: number | null;
  tour?: string;
}

export interface SupplierCheck {
  /** 每行的对比结果（键 = entry id）。 */
  by_entry: Record<string, SupplierEntryCheck>;
  not_logged: SupplierLine[];
  /** G480 才有；没有 ⇒ 不出 Supplier paid 一列。 */
  confs?: SupplierConf[];
  /** 整个对比做不了的原因（例如没有带 (Papillon) 的 add-on），后端原话。 */
  notice?: string | null;
  files_read?: number;
  files_waiting?: number;
}

export function fetchSupplierFiles(
  range: CommissionRange,
  signal?: AbortSignal,
): Promise<{ files: SupplierFile[] }> {
  return apiFetch("/api/commission/supplier-files", {
    cache: "no-store",
    signal,
    query: { from: range.from, to: range.to },
  });
}

export function fetchSupplierCheck(
  range: CommissionRange,
  signal?: AbortSignal,
): Promise<SupplierCheck> {
  return apiFetch("/api/commission/supplier-check", {
    cache: "no-store",
    signal,
    query: { from: range.from, to: range.to },
  });
}

/** 上传 / Read again 最多等多久：后端读表上限 65 秒。 */
const READ_TIMEOUT_MS = 90_000;

/**
 * 没等到后端的回音（断线、等太久、网关错误）：文件可能已经存上了，要重拉列表才知道。
 * 后端自己回的错都有 detail；5xx 没有 detail = 中间的转发断了。
 */
export function noAnswer(e: unknown): boolean {
  if (!(e instanceof ApiError)) return true;
  const detail = (e.body as { detail?: unknown } | null)?.detail;
  return e.status >= 500 && detail === undefined;
}

/** 一个一个传（每个各自成败）。from = 当时看的那段的第一天（文件记在那一周）。 */
export async function uploadSupplierFile(
  file: File,
  from: string,
  note: string,
): Promise<SupplierFile> {
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("from", from);
  if (note.trim()) form.append("note", note.trim());
  const r = await apiFetch<{ file: SupplierFile }>(
    "/api/commission/supplier-files",
    { method: "POST", body: form, signal: AbortSignal.timeout(READ_TIMEOUT_MS) },
  );
  return r.file;
}

export async function rereadSupplierFile(id: number): Promise<SupplierFile> {
  const r = await apiFetch<{ file: SupplierFile }>(
    `/api/commission/supplier-files/${id}/read`,
    { method: "POST", signal: AbortSignal.timeout(READ_TIMEOUT_MS) },
  );
  return r.file;
}

export function fetchSheetLines(
  id: number,
  signal?: AbortSignal,
): Promise<SheetLines> {
  return apiFetch(`/api/commission/supplier-files/${id}/lines`, {
    cache: "no-store",
    signal,
  });
}

/** 全存或全不存。400 {detail, line_id}；409 = 打开之后被别人改过 / 重读过。 */
export function saveSheetLines(
  id: number,
  body: { version: string | number; lines: SheetLineChange[] },
): Promise<SheetLines> {
  return apiFetch(`/api/commission/supplier-files/${id}/lines`, {
    method: "PUT",
    body,
  });
}

export function deleteSupplierFile(id: number): Promise<unknown> {
  return apiFetch(`/api/commission/supplier-files/${id}`, { method: "DELETE" });
}

export function supplierFileUrl(id: number): string {
  return `/api/commission/supplier-files/${id}/file`;
}
