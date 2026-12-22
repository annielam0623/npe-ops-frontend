import { apiFetch } from "@/lib/api-client";
import type {
  DispatchPendingItem,
  DispatchSyncResult,
  DriverCopyBusStatus,
  DriverCopyStatus,
  GuestListsDone,
  LunchStatus,
  LunchSubmitResult,
  ManifestCard,
  ManifestTextSize,
  ManifestVersion,
  ManifestView,
} from "@/types";

/**
 * Dispatch → Tour manifest。全部 require_staff。
 * 车来自排车页**已保存**的排车；客人从主 Manifest 同步（G35）。
 */
const API = "/api/dispatch";

export async function fetchManifestCards(
  date: string,
  signal?: AbortSignal,
): Promise<{
  cards: ManifestCard[];
  guestListsDone: GuestListsDone | null;
  canComplete: boolean | null;
}> {
  const result = await apiFetch<{
    run_date: string;
    cards: ManifestCard[];
    guest_lists_done?: GuestListsDone | null;
    /** G290：这个人能不能点 Completed（Super Admin，或 Staff Schedule 里这天上 Open shift 的人）。旧后端没有。 */
    can_complete?: boolean;
  }>(`${API}/manifests`, { cache: "no-store", signal, query: { date } });
  return {
    cards: result.cards,
    guestListsDone: result.guest_lists_done ?? null,
    canComplete:
      typeof result.can_complete === "boolean" ? result.can_complete : null,
  };
}

/**
 * 名单上一位客人都没有（只剩取消 / 改期留在名单上的 0 人单）、也没排车（自己的车、Farm out 车都没有）的团：
 * Step 1 不出这张卡，跟当天没名单的团一样，不要求保存、不算进 Step 1 的提醒（Annie 2026-12-20「没有客人的multi day怎么会出现在这里」「客人已经取消了」）。
 * 排了车的照出（staff 要看到车才能拿掉）；CCL 关掉的团照旧出 Closed 卡（closed = true 时不藏）。
 */
export function isEmptyTourCard(c: ManifestCard, closed = false): boolean {
  return (
    !closed &&
    c.uploaded &&
    (c.pax ?? 0) === 0 &&
    (c.buses ?? 0) === 0 &&
    (c.farm_out_buses ?? 0) === 0
  );
}

/** Step 1 全部团的名单都齐了：点 Completed（G33）。共享、持久化；任何一团名单变了后端自动清掉。 */
export async function markGuestListsDone(date: string): Promise<void> {
  const form = new FormData();
  form.append("date", date);
  await apiFetch(`${API}/manifests/complete`, { method: "POST", body: form });
}

export function fetchManifest(
  date: string,
  tour: number,
  signal?: AbortSignal,
): Promise<ManifestView> {
  return apiFetch<ManifestView>(`${API}/manifest`, {
    cache: "no-store",
    signal,
    query: { date, tour },
  });
}

/**
 * Step 1 的名单从主 Manifest 同步（后端 G35，Annie 2026-10-12）：打开 / 重读排车页、换天时先调它，再读卡片。
 * 名单没变后端什么都不写；过去的日子不动（`synced: false`）。同步失败时的后备是 Step 1 每个团的 Upload Rezdy CSV（`previewUpload` / `applyUpload`）。
 */
export function syncManifests(date: string): Promise<DispatchSyncResult> {
  const form = new FormData();
  form.append("date", date);
  return apiFetch<DispatchSyncResult>(`${API}/manifests/sync`, {
    method: "POST",
    body: form,
  });
}

/** 一位客人在上传比对里的样子（后端 `diff_guests` 的 brief）。接客时间已经减过 15，同 manifest 页。 */
export interface UploadDiffGuest {
  order_number: string;
  name: string;
  pax: number;
  product: string;
  pickup_time: string;
  pickup_location: string;
  /** Removed：原来坐哪台车、司机标过上车 / 没来。 */
  bus_label?: string | null;
  boarding?: string | null;
  /** Removed（G65 同步留下的「已离开」）：原因。 */
  note?: string;
  /** Changed：改了什么（几句短话）。 */
  changes?: string[];
}

export interface UploadDiff {
  added: UploadDiffGuest[];
  removed: UploadDiffGuest[];
  changed: UploadDiffGuest[];
  unchanged: number;
  rows: number;
  pax: number;
  first_upload: boolean;
}

function uploadForm(date: string, manifestId: number, file: File): FormData {
  const form = new FormData();
  form.append("date", date);
  form.append("manifest_id", String(manifestId));
  form.append("file", file);
  return form;
}

/**
 * 同步失败时的后备：上传这个团从 Rezdy 下载的 CSV（后端 dbd0b12 起只收 CSV，Excel 400）。
 * 只解析、列出 Added / Removed / Changed，**不写库**。出错 400 {detail}，原样显示。
 */
export function previewUpload(
  date: string,
  manifestId: number,
  file: File,
): Promise<UploadDiff> {
  return apiFetch<UploadDiff>(`${API}/manifests/preview`, {
    method: "POST",
    body: uploadForm(date, manifestId, file),
  });
}

/** Apply：文件再传一次、服务端重新解析后替换这个团这一天的名单（同一位客人保留 Bus 和上车标记）。 */
export function applyUpload(
  date: string,
  manifestId: number,
  file: File,
): Promise<{
  ok: true;
  rows: number;
  pax: number;
  added: number;
  removed: number;
  changed: number;
}> {
  return apiFetch(`${API}/manifests/apply`, {
    method: "POST",
    body: uploadForm(date, manifestId, file),
  });
}

/**
 * Completed 之后名单又变了的单（后端 G56，Annie 2026-10-12）：只返回还没处理的。
 * Completed 之后后端不再自动分车、不清 Completed，新单留在 Not on a bus，由 staff 选车。
 */
export async function fetchPending(
  date: string,
  signal?: AbortSignal,
): Promise<DispatchPendingItem[]> {
  const r = await apiFetch<{ run_date: string; items: DispatchPendingItem[] }>(
    `${API}/pending`,
    { cache: "no-store", signal, query: { date } },
  );
  return r.items;
}

/** 标「已处理」：给 ids 就是这几条，`all` 就是这一天全部。后端记谁、几点；点过的再点不算（handled 为 0）。 */
export async function markPendingHandled(
  date: string,
  which: { ids: number[] } | { all: true },
): Promise<number> {
  const r = await apiFetch<{ ok: true; handled: number }>(
    `${API}/pending/handled`,
    { method: "POST", body: { date, ...which } },
  );
  return r.handled;
}

export async function setGuestBus(
  guestId: number,
  busLabel: string | null,
): Promise<void> {
  await apiFetch(`${API}/manifests/guest-bus`, {
    method: "POST",
    body: { guest_id: guestId, bus_label: busLabel },
  });
}

/** 黄框（景点确认信息）。按 manifest + 车 + 节存。 */
/**
 * 改某位客人的 Special Requirements（Bus Manifest 那一格）。`notes: ""` = 删空；`null` = 恢复成 Rezdy 原文；≤2000 字。
 * 后端把改动存在单独的覆盖字段里，Rezdy 同步不会覆盖；打印 / Excel / 司机 / 导游页都用改后的值。
 * 形状按主窗口发给后端的建议写（PUT guest-notes {guest_id, notes}），后端定稿后核对。
 */
export async function saveGuestNotes(
  guestId: number,
  notes: string | null,
): Promise<void> {
  await apiFetch(`${API}/manifests/guest-notes`, {
    method: "PUT",
    body: { guest_id: guestId, notes },
  });
}

export async function saveAttraction(input: {
  tourManifestId: number;
  busKey: string;
  section: string;
  checkin_time: string;
  pax_text: string;
  tour_time: string;
  confirmation_no: string;
}): Promise<void> {
  await apiFetch(`${API}/manifests/attraction`, {
    method: "POST",
    body: {
      tour_manifest_id: input.tourManifestId,
      bus_label: input.busKey,
      section: input.section,
      checkin_time: input.checkin_time,
      pax_text: input.pax_text,
      tour_time: input.tour_time,
      confirmation_no: input.confirmation_no,
    },
  });
}

/**
 * Bus Manifest 版式（Annie 10-28 定 22）：下拉选了马上存成这个团的，谁打开都一样。dispatch.edit；partner 403。
 * 形状照后端 task/bus-manifest-versions（WIP f494b5b5）：PUT {tour, version} → {ok, version}。
 */
/**
 * 置顶 113：这个团 Bus Manifest 藏哪些列（整组替换，[] = 都显示；按团存、对所有人一样）。
 * 后端 3e 形状：PUT /api/dispatch/manifest/hidden-columns {tour, hidden_columns} ⇒ {ok, hidden_columns}，
 * 权限同这页其他写入（dispatch.edit 或 manifests.edit）。
 */
export async function saveBusHiddenColumns(
  tour: number,
  hiddenColumns: string[],
): Promise<string[]> {
  const r = await apiFetch<{ ok: true; hidden_columns: string[] }>(
    `${API}/manifest/hidden-columns`,
    { method: "PUT", body: { tour, hidden_columns: hiddenColumns } },
  );
  return r.hidden_columns;
}

export async function saveManifestVersion(
  tour: number,
  version: ManifestVersion,
): Promise<ManifestVersion> {
  const r = await apiFetch<{ ok: true; version: ManifestVersion }>(
    `${API}/manifest/version`,
    { method: "PUT", body: { tour, version } },
  );
  return r.version;
}

/**
 * G197：存一台车那张表的字号。只存这一天、这个团、这台车（Annie 10-28「general的是不用存上次」），不跨天。
 * tour_manifest_id 是这一天这个团的名单 id，由它定哪天哪个团；bus_label 是车键（一台车时 ""）。
 * 形状照后端 task/bus-manifest-versions（WIP f494b5b5）；GET 不带 `text_size` 时页面不出 Text size 键。
 */
export async function saveTextSize(input: {
  tourManifestId: number;
  busKey: string;
  textSize: ManifestTextSize;
}): Promise<void> {
  await apiFetch(`${API}/manifests/text-size`, {
    method: "PUT",
    body: {
      tour_manifest_id: input.tourManifestId,
      bus_label: input.busKey,
      text_size: input.textSize,
    },
  });
}

/** 与后端 ATTR_LEN 一致（超长会被截断）。 */
export const ATTR_LEN = {
  checkin_time: 30,
  pax_text: 10,
  tour_time: 30,
  confirmation_no: 60,
} as const;

/** 后端渲染的打印页（新标签打开；每打开一次后端记一条打印日志）。bus 是 dispatch_assignment.id。 */
/**
 * Canyon order（置顶 41，Annie 2026-11-01 在 57 窗口改定「只管这一次」）：staff 拖出来的顺序和分页不存，
 * 打印（GET 参数）、Excel 下载（表单字段）时作为 `layout` 带给后端（JSON string[][]，每页一串节名；不带 = 默认）。
 * 后端 64 定的形状（task/canyon-order）。
 */
export const CANYON_PARAM = "layout";

export function manifestPrintUrl(
  date: string,
  tour: number,
  bus?: number,
  canyonPages?: string[][],
) {
  const q = new URLSearchParams({ date, tour: String(tour) });
  if (bus !== undefined) q.set("bus", String(bus));
  if (canyonPages?.length) q.set(CANYON_PARAM, JSON.stringify(canyonPages));
  return `/admin/dispatch/manifest/print?${q.toString()}`;
}

export const MANIFEST_DOWNLOAD_URL = "/admin/dispatch/manifest/download";

/**
 * 导游页的预览（后端 field/guide_home.html，按车；只读，不写库）。
 * 不在 /api 下，next.config.ts 单独转发了这一条。
 */
export function manifestGuideUrl(bus: number): string {
  return `/admin/dispatch/manifest/guide?bus=${encodeURIComponent(String(bus))}`;
}

/**
 * DOR Lunch：Bus Manifest 每台车午餐单底下的 Submit lunch（后端 lunch_reports.submit）。
 * 存这台车（已存的）午餐单四个合计、建 / 更新当天的 DOR Lunch；能再按，以最后一次为准。没午餐单的车 400（detail 原文）。
 * busKey：团当天一台车 = ""，否则车字母（同 manifest 的 bus_key）。
 */
export function submitLunch(
  date: string,
  manifestId: number,
  busKey: string,
): Promise<LunchSubmitResult> {
  return apiFetch<LunchSubmitResult>(`${API}/manifest/lunch/submit`, {
    method: "POST",
    body: { date, manifest_id: manifestId, bus_key: busKey },
  });
}

/** 这一天这个团每台车的 Submit 状态（只列已交过的车；不在里面 = 没交过）。 */
export function fetchLunchStatus(
  date: string,
  tour: number,
  signal?: AbortSignal,
): Promise<LunchStatus> {
  return apiFetch<LunchStatus>(`${API}/manifest/lunch/status`, {
    cache: "no-store",
    signal,
    query: { date, tour },
  });
}

/**
 * B8 Send to driver（Annie 2026-12-18「用send to driver以后的」：司机看的 Print version 是 staff 按这个键那一刻的打印版）。
 * 后端命名 driver-copy（跟 Dispatch Step 5 发短信的「Send to drivers」分开），不发短信，只把这台车已存的打印版定下来。
 * 权限 dispatch.edit 或 manifests.edit；400 detail 原话。busKey 同 submitLunch。
 */
export function sendDriverCopy(
  date: string,
  manifestId: number,
  busKey: string,
  layout?: string,
): Promise<DriverCopyBusStatus> {
  return apiFetch<DriverCopyBusStatus>(`${API}/manifest/driver-copy`, {
    method: "POST",
    body: {
      date,
      manifest_id: manifestId,
      bus_key: busKey,
      ...(layout ? { layout } : {}),
    },
  });
}

/** 这一天这个团每台车的 Send to driver 状态（权限 dispatch.view）。 */
export function fetchDriverCopyStatus(
  date: string,
  manifestId: number,
  signal?: AbortSignal,
  layout?: string,
): Promise<DriverCopyStatus> {
  return apiFetch<DriverCopyStatus>(`${API}/manifest/driver-copy`, {
    cache: "no-store",
    signal,
    query: {
      date,
      manifest_id: manifestId,
      ...(layout ? { [CANYON_PARAM]: layout } : {}),
    },
  });
}

/**
 * Send to driver 带的 Canyon order（后端 a6 task/manifest-driver-print a6f8c2da）：同打印页 `?layout=` 的那串 JSON，
 * 只在 staff 拖过（和后端默认不同）时带；POST 和 GET 必须带同一串，否则拖过以后 GET 一直报 changed。
 * 后端上限 2000 字，超了不带（按默认顺序发 / 比）。
 */
export const DRIVER_LAYOUT_MAX = 2000;

export function driverCopyLayout(
  pages: string[][] | null | undefined,
  defaultPages: string[][] | null | undefined,
): string | undefined {
  if (!pages?.length) return undefined;
  const s = JSON.stringify(pages);
  if (defaultPages?.length && s === JSON.stringify(defaultPages))
    return undefined;
  return s.length > DRIVER_LAYOUT_MAX ? undefined : s;
}
