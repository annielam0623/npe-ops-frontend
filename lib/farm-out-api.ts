import { apiFetch } from "@/lib/api-client";
import type {
  FarmOutLocation,
  FarmOutNoticePreview,
  FarmOutNoticeSendResponse,
  FarmOutOrderPatched,
  FarmOutPartner,
  FarmOutRate,
  FarmOutRatePut,
  FarmOutReport,
  FarmOutTimetable,
  FarmOutTimetableGrid,
  FarmOutTimetableParse,
  FarmOutTourMeta,
  FarmOutUploadFormat,
} from "@/types/farm-out";

/**
 * Farm out（转单，G40）。后端已上线，形状以代码为准（`app/routers/farm_out.py`、`farm_out_settings.py`，
 * 文档第八节；2026-10-17 对着代码核对过）。
 * 权限：GET partners / GET tour-meta / 订单面（PATCH 订单、通知、报表）= staff；
 * 合作公司的增改、结算价、上车点、时刻表、tour-meta 的保存 = admin（GET 结算价 / 上车点 / 时刻表也是 admin）。
 * 所有保存（POST / PUT / PATCH）返回 `{ok, <键>: ...}`，这里拆出来，调用方拿到的还是里面那份数据。
 */
const API = "/api/farm-out";

// ── 合作公司 + 结算价 ───────────────────────────────────────────────────────────

export function fetchPartners(): Promise<FarmOutPartner[]> {
  return apiFetch<FarmOutPartner[]>(`${API}/partners`, { cache: "no-store" });
}

/** 建号时后端自动从 Default 复制三条模板。 */
export async function createPartner(name: string): Promise<FarmOutPartner> {
  const r = await apiFetch<{ partner: FarmOutPartner }>(`${API}/partners`, {
    method: "POST",
    body: { name },
  });
  return r.partner;
}

/** slug 建后不可改。 */
export async function updatePartner(
  id: number,
  patch: { name?: string; is_active?: boolean },
): Promise<FarmOutPartner> {
  const r = await apiFetch<{ partner: FarmOutPartner }>(
    `${API}/partners/${id}`,
    { method: "PATCH", body: patch },
  );
  return r.partner;
}

export function fetchPartnerRates(id: number): Promise<FarmOutRate[]> {
  return apiFetch<FarmOutRate[]>(`${API}/partners/${id}/rates`, {
    cache: "no-store",
  });
}

/** 整张表保存；G263 v3：带 products 的团整组替换，只带 manifest_id 的团不动。 */
export async function savePartnerRates(
  id: number,
  rates: FarmOutRatePut[],
): Promise<FarmOutRate[]> {
  const r = await apiFetch<{ rates: FarmOutRate[] }>(
    `${API}/partners/${id}/rates`,
    { method: "PUT", body: rates },
  );
  return r.rates;
}

// ── 合作公司的上车点 + 时刻表 ────────────────────────────────────────────────────

export function fetchPartnerLocations(id: number): Promise<FarmOutLocation[]> {
  return apiFetch<FarmOutLocation[]>(`${API}/partners/${id}/locations`, {
    cache: "no-store",
  });
}

/** 整表覆盖式保存（新增 / 改名 / 删除都在这一次里）。 */
export async function savePartnerLocations(
  id: number,
  locations: FarmOutLocation[],
): Promise<FarmOutLocation[]> {
  const r = await apiFetch<{ locations: FarmOutLocation[] }>(
    `${API}/partners/${id}/locations`,
    { method: "PUT", body: locations },
  );
  return r.locations;
}

export function fetchPartnerTimetable(id: number): Promise<FarmOutTimetable> {
  return apiFetch<FarmOutTimetable>(`${API}/partners/${id}/timetable`, {
    cache: "no-store",
  });
}

export async function savePartnerTimetable(
  id: number,
  table: FarmOutTimetable,
): Promise<FarmOutTimetable> {
  const r = await apiFetch<{ timetable: FarmOutTimetable }>(
    `${API}/partners/${id}/timetable`,
    { method: "PUT", body: table },
  );
  return r.timetable;
}

/**
 * 照片 / 扫描 PDF 后端要送去读图，10–60 秒（146 合同 v1：前端至少等 90 秒）。这里等 120 秒。
 */
export const TIMETABLE_PARSE_TIMEOUT_MS = 120_000;

/**
 * 只解析不存库（146 合同 v1）：收 Excel / CSV / 照片 / PDF，按这家记住的格式读。
 * needs_match = true 时先对名字（rematch），否则带 diff + parsed。
 */
export function parsePartnerTimetable(
  id: number,
  file: File,
  signal?: AbortSignal,
): Promise<FarmOutTimetableParse> {
  const form = new FormData();
  form.append("file", file);
  return apiFetch<FarmOutTimetableParse>(
    `${API}/partners/${id}/timetable/parse`,
    {
      method: "POST",
      body: form,
      signal,
    },
  );
}

/** 146：按 staff 选的对照重新换算（不传文件、不收费、不写库）；grid 原样送回 parse 给的那份。 */
export function rematchPartnerTimetable(
  id: number,
  grid: FarmOutTimetableGrid,
  format: FarmOutUploadFormat,
): Promise<FarmOutTimetableParse> {
  return apiFetch<FarmOutTimetableParse>(
    `${API}/partners/${id}/timetable/rematch`,
    {
      method: "POST",
      body: {
        grid,
        format: {
          orientation: format.orientation,
          tours: format.tours.map(({ name, match }) => ({ name, match })),
          hotels: format.hotels.map(({ name, match }) => ({ name, match })),
        },
      },
    },
  );
}

/**
 * Apply：用 parse / rematch 返回的 `parsed`（页面上改过的格子直接改在 cells 里）整表替换。
 * 146：remember = true 带 format ⇒ 后端跟时刻表同一个事务记住这家的格式（Apply 失败 / Discard 不记）。
 * source 一律带最初 parse 回的那个（rematch 回 null，不能用）：后端只在 image / pdf_text 时记格式，
 * table 或不带 source ⇒ 忽略 remember（7d 契约补充 2026-12-02）。
 */
export async function applyPartnerTimetable(
  id: number,
  parsed: FarmOutTimetable,
  source: FarmOutTimetableParse["source"],
  remember?: { format: FarmOutUploadFormat; remember: boolean },
): Promise<FarmOutTimetable> {
  const r = await apiFetch<{ timetable: FarmOutTimetable }>(
    `${API}/partners/${id}/timetable/apply`,
    {
      method: "POST",
      body: remember
        ? {
            parsed,
            source,
            format: {
              orientation: remember.format.orientation,
              tours: remember.format.tours.map(({ name, match }) => ({
                name,
                match,
              })),
              hotels: remember.format.hotels.map(({ name, match }) => ({
                name,
                match,
              })),
            },
            remember: remember.remember,
          }
        : { parsed, source },
    },
  );
  return r.timetable;
}

export function partnerTimetableCsvUrl(id: number): string {
  return `${API}/partners/${id}/timetable/export.csv`;
}

// ── 按团共用的预计返回时间 / PLEASE NOTE ─────────────────────────────────────────

export function fetchTourMeta(): Promise<FarmOutTourMeta[]> {
  return apiFetch<FarmOutTourMeta[]>(`${API}/tour-meta`, {
    cache: "no-store",
  });
}

/** 整表覆盖式保存；空串 = 不显示。 */
export async function saveTourMeta(
  rows: FarmOutTourMeta[],
): Promise<FarmOutTourMeta[]> {
  const r = await apiFetch<{ items: FarmOutTourMeta[] }>(`${API}/tour-meta`, {
    method: "PUT",
    body: rows,
  });
  return r.items;
}

// ── Dispatch：逐单改酒店 / 时间 / 应付，发通知 ───────────────────────────────────

/**
 * 改一张订单（任意子集）。改时间会标「staff 改过」，以后时刻表变了不再跟着变。
 * 传 null = 交回自动（时间按时刻表重算，应付按结算价重算）。
 * 后端返回 `{ok, farm_out: {..., missing}}`，这里拆出 farm_out（带 missing）。
 */
export async function patchFarmOutOrder(
  orderNumber: string,
  date: string,
  manifestId: number,
  patch: {
    partner_location_id?: number | null;
    checkin_time?: string | null;
    depart_time?: string | null;
    payable_amount?: number | null;
    /** G263 v3：选产品（null = 不选）。应付没手改过就按这个产品重算。 */
    rate_item_id?: number | null;
  },
): Promise<FarmOutOrderPatched> {
  const r = await apiFetch<{ farm_out: FarmOutOrderPatched }>(
    `${API}/orders/${encodeURIComponent(orderNumber)}`,
    {
      method: "PATCH",
      query: { date, manifest_id: manifestId },
      body: patch,
    },
  );
  return r.farm_out;
}

/** 这家公司的上车点（Dispatch 每单选酒店用）。 */
export const fetchLocationsForPartner = fetchPartnerLocations;

/** 一张转单订单的唯一键是 (订单号, 日期, 团)：body 带 date + orders[{manifest_id, order_number}]（上限 300 单）。 */
export interface FarmOutOrderRef {
  manifest_id: number;
  order_number: string;
}

export function previewFarmOutNotice(
  date: string,
  orders: FarmOutOrderRef[],
): Promise<FarmOutNoticePreview[]> {
  return apiFetch<FarmOutNoticePreview[]>(`${API}/notices/preview`, {
    method: "POST",
    body: { date, orders },
    cache: "no-store",
  });
}

/**
 * ⚠️ 真实发送：给转单客人发短信 / 邮件。已发过的单要再发放进 `send_anyway`。
 * 按小批发（同 Tickets / Morning 的做法），由调用方分批。
 */
export function sendFarmOutNotice(
  date: string,
  orders: FarmOutOrderRef[],
  channel: "sms" | "email" | "both",
  sendAnyway: string[],
  /** 135：日子不是洛杉矶今天时带（lib/other-day.ts confirmDateField）；后端要不要也查由 74 问 25。 */
  confirm?: { confirm_date?: string },
): Promise<FarmOutNoticeSendResponse> {
  return apiFetch<FarmOutNoticeSendResponse>(`${API}/notices/send`, {
    method: "POST",
    body: {
      date,
      orders,
      channel,
      send_anyway: sendAnyway,
      ...confirm,
    },
    cache: "no-store",
  });
}

// ── 报表 ────────────────────────────────────────────────────────────────────────

export function fetchFarmOutReport(
  from: string,
  to: string,
  partnerId: number | null,
): Promise<FarmOutReport> {
  return apiFetch<FarmOutReport>(`${API}/report`, {
    cache: "no-store",
    query: { from, to, partner_id: partnerId ?? undefined, format: "json" },
  });
}

export function farmOutReportCsvUrl(
  from: string,
  to: string,
  partnerId: number | null,
): string {
  const qs = new URLSearchParams({ from, to, format: "csv" });
  if (partnerId != null) qs.set("partner_id", String(partnerId));
  return `${API}/report?${qs}`;
}
