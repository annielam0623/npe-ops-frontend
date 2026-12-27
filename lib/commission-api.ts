import { apiFetch } from "@/lib/api-client";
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

/** waiting = 存好了、还没读（读 supplier 表要等 Annie 的样本；read_error 是要显示的那句）。 */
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
}

export type SupplierCheckResult =
  | "matched"
  | "pax_differs"
  | "not_on_sheet"
  | "none";

/** supplier 表里有、没对上任何一行（导游没报）。 */
export interface SupplierLine {
  line_id: number;
  file_id: number;
  file_name: string;
  supplier_conf: string;
  service_date: string | null;
  lead_guest_name: string;
  product_name: string;
  addon_id: number | null;
  pax: number | null;
  manifest_id?: number | null;
  tour?: string;
}

export interface SupplierCheckGroup {
  manifest_id: number | null;
  tour: string;
  matched: number;
  pax_differs: number;
  not_on_sheet: number;
  none: number;
  not_logged: number;
}

export interface SupplierCheck {
  /** 每行的对比结果（键 = entry id）。 */
  by_entry: Record<
    string,
    { result: SupplierCheckResult; supplier_pax?: number | null }
  >;
  not_logged: SupplierLine[];
  groups?: SupplierCheckGroup[];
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
    { method: "POST", body: form },
  );
  return r.file;
}

export async function rereadSupplierFile(id: number): Promise<SupplierFile> {
  const r = await apiFetch<{ file: SupplierFile }>(
    `/api/commission/supplier-files/${id}/read`,
    { method: "POST" },
  );
  return r.file;
}

export function deleteSupplierFile(id: number): Promise<unknown> {
  return apiFetch(`/api/commission/supplier-files/${id}`, { method: "DELETE" });
}

export function supplierFileUrl(id: number): string {
  return `/api/commission/supplier-files/${id}/file`;
}
