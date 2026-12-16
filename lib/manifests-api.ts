import { apiFetch } from "@/lib/api-client";
import type {
  ManifestHidden,
  ManifestBroadcastCheck,
  ManifestBroadcastResult,
  ManifestCfmResult,
  ManifestMatchCandidate,
  ManifestPage,
  ManifestSendTicketsResult,
  ManifestSendTourResult,
  ManifestTabKey,
  PickupTimeChoice,
  PickupTimeChoices,
} from "@/types";

/**
 * Manifests（require_staff：所有 staff 都能进，司机 / 导游 403）。
 * 金额组由后端按角色挡：staff 的 catalog 里没有、请求了会落进 denied，前端不判断角色。
 */
export function fetchManifestPage(
  params: {
    date: string;
    tab: ManifestTabKey;
    /** 空串 = 让后端用本标签 A→Z 第一颗。 */
    pill: string;
    /** null = 用后端的默认列。 */
    fields: readonly string[] | null;
    /** true = 响应多一个 `hidden` 块（平时藏起来、只能看的行，后端 G167）；不传 / false 响应和以前一字不变。 */
    includeHidden?: boolean;
  },
  signal?: AbortSignal,
): Promise<ManifestPage> {
  return apiFetch<ManifestPage>("/api/manifests", {
    cache: "no-store",
    signal,
    query: {
      date: params.date,
      tab: params.tab,
      pill: params.pill || undefined,
      fields: params.fields?.length ? params.fields.join(",") : undefined,
      include_hidden: params.includeHidden ? "true" : undefined,
    },
  });
}

/** 日期段导出（后端契约 docs/interfaces/manifest-range-export-2026-12-07.md）：只有有行的日子，按日期排。 */
export interface ManifestRangeExport {
  from: string;
  to: string;
  tab: ManifestTabKey;
  pill: string;
  fields: string[];
  catalog: ManifestPage["catalog"];
  denied: string[];
  unknown: string[];
  days: {
    date: string;
    sections?: ManifestPage["sections"];
    rows: ManifestPage["rows"];
    hidden?: ManifestHidden;
  }[];
}

/**
 * Main manifest › Export CSV 选了一段日期（Annie 2026-12-07「做法2，动手」）：一次请求取整段，
 * 同一个 tab + pill（pill 必填、不退回第一颗）+ 屏幕上的列；最长 366 天。
 */
export function fetchManifestRangeExport(
  params: {
    from: string;
    to: string;
    tab: ManifestTabKey;
    pill: string;
    fields: readonly string[];
    includeHidden?: boolean;
  },
  signal?: AbortSignal,
): Promise<ManifestRangeExport> {
  return apiFetch<ManifestRangeExport>("/api/manifests/export", {
    cache: "no-store",
    signal,
    query: {
      from: params.from,
      to: params.to,
      tab: params.tab,
      pill: params.pill,
      fields: params.fields.length ? params.fields.join(",") : undefined,
      include_hidden: params.includeHidden ? "true" : undefined,
    },
  });
}

/**
 * 上传 Cfm # 之前的对比（只读、不写库）。每条回 new / same / conflict / not_found，顺序和请求一致；
 * conflict 带 current / incoming，already_sent = 这单这天发过门票提醒。上限 2000 条。
 */
export interface ManifestCfmPreviewItem {
  order_number: string;
  product_code: string;
  status: "new" | "same" | "conflict" | "not_found";
  current: string;
  incoming: string;
  already_sent: boolean;
  /** 存着的号不到 6 位数字（后端 51ffe2ca）⇒ Overwrite 默认勾（Annie 2026-11-06）。旧后端没有 ⇒ 当 false。 */
  current_too_short?: boolean;
}
export function previewManifestCfm(input: {
  tour_date: string;
  items: {
    order_number: string;
    product_code: string;
    confirmation_no: string;
  }[];
}): Promise<{ tour_date: string; items: ManifestCfmPreviewItem[] }> {
  return apiFetch<{ tour_date: string; items: ManifestCfmPreviewItem[] }>(
    "/api/manifests/cfm/preview",
    { method: "POST", body: input, cache: "no-store" },
  );
}

/** staff 填确认号；空串 = 清空。这一单这一天这个产品在 Rezdy 不存在时 404。 */
export function saveManifestCfm(input: {
  order_number: string;
  product_code: string;
  tour_date: string;
  confirmation_no: string;
}): Promise<ManifestCfmResult> {
  return apiFetch<ManifestCfmResult>("/api/manifests/cfm", {
    method: "PUT",
    body: input,
  });
}

/** 150 Notes（G321 v171）存好后的值。值没变 ⇒ changed:false（后端不写、不记）。 */
export interface ManifestNoteResult {
  order_number: string;
  product_code: string;
  tour_date: string;
  note: string;
  updated_by: string | null;
  updated_at: string | null;
  changed: boolean;
}

/**
 * 150 Notes：一行一条给 staff 的备注（manifests.edit，同 Cfm #）。`note` 送 "" = 清空，最长 1000 字。
 * 键 = 订单号 + 产品码 + 团期 ⇒ 往返 shuttle 两段是同一条。400 / 404 的 detail 是英文整句，原样显示。
 */
export function saveManifestNote(input: {
  order_number: string;
  product_code: string;
  tour_date: string;
  note: string;
}): Promise<ManifestNoteResult> {
  return apiFetch<ManifestNoteResult>("/api/manifests/notes", {
    method: "PUT",
    body: input,
  });
}

/** 一格 waiver link 存好后的值（后端 brenda-waiver-link）。值没变时 updated_by / updated_at 是 null。 */
export interface ManifestWaiverResult {
  order_number: string;
  product_code: string;
  tour_date: string;
  waiver_link: string;
  updated_by: string | null;
  updated_at: string | null;
}

/**
 * 置顶 74：Brenda 门票每单一条 waiver link（manifests.edit）。`waiver_link` 送 "" = 清空。
 * 只收 http(s) 完整网址，其余 400 + 英文原因；这张门票不要 waiver ⇒ 400；这天没有这单 ⇒ 404。
 */
export function saveManifestWaiverLink(input: {
  order_number: string;
  product_code: string;
  tour_date: string;
  waiver_link: string;
}): Promise<ManifestWaiverResult> {
  return apiFetch<ManifestWaiverResult>("/api/manifests/waiver-link", {
    method: "PUT",
    body: input,
  });
}

/** 上传每一行的结果：new / changed / same 能写；其余不写，逐行报出来。 */
export type WaiverUploadStatus =
  | "new"
  | "changed"
  | "same"
  | "not_found"
  | "not_waiver"
  | "bad_link"
  | "empty"
  | "duplicate";

export interface WaiverUploadRow {
  order_number: string;
  waiver_link: string;
  /** 这单现在存着的链接（没有 = ""）。 */
  current: string;
  status: WaiverUploadStatus;
  /** bad_link 的原因（英文整句）。 */
  error: string | null;
  /** apply=true 时这一行真的写进去了。 */
  saved: boolean;
}

/**
 * 置顶 74：上传两列表格批量填 waiver link。apply=false 只对比、不写；apply=true 写 new / changed 的行（Annie 题 2 A：按 Save 一起写）。
 * 只对这一天。
 */
export function uploadWaiverLinks(input: {
  tour_date: string;
  items: { order_number: string; waiver_link: string }[];
  apply: boolean;
}): Promise<{ tour_date: string; applied: boolean; items: WaiverUploadRow[] }> {
  return apiFetch("/api/manifests/waiver-links/upload", {
    method: "POST",
    body: input,
  });
}

/**
 * Bus tour 一节的 Cfm #（G198，后端 8a）：按「日期 + 团 + 节」存一个号，Bus Manifest 每辆车那一节的标题都带它。
 * `cfm_no` 送 "" = 清空。所有 staff 都能存；没开格的节 400 + 英文原因。只记录，不发送。
 */
export function saveManifestSectionCfm(input: {
  tour_date: string;
  manifest_id: number;
  section: string;
  cfm_no: string;
}): Promise<{
  ok: boolean;
  tour_date: string;
  manifest_id: number;
  section: string;
  cfm_no: string;
}> {
  return apiFetch("/api/manifests/section-cfm", { method: "PUT", body: input });
}

// ── 按名单发送（后端 main-manifest-sections ②③，2026-10-09）──────────────────────────────
// 收件人的姓名 / 电话 / 邮箱都由后端按 row_key 从当天的 Rezdy 行取，前端只传 row_key。
// 有一个 row_key 不在当天名单里（取消了 / 日期不对）、没有 Cfm # 等 ⇒ 400，整批不发。

/** 发之前看勾的客人里谁这个团期已经收过一模一样的消息（只读，G62）。 */
export function checkManifestBroadcast(input: {
  date: string;
  row_keys: string[];
  /** SMS text（12-10 起；只发 Email 时可以空）。 */
  message: string;
  /** 12-10 群发分开写（后端 b9）：Email text；勾了 Email 才带。 */
  email_body?: string;
  /** 12-10：只查勾了的渠道。 */
  send_sms?: boolean;
  send_email?: boolean;
}): Promise<ManifestBroadcastCheck> {
  return apiFetch<ManifestBroadcastCheck>("/api/manifests/broadcast/check", {
    method: "POST",
    body: input,
    cache: "no-store",
  });
}

/**
 * ⚠️ 真实发送：勾选的客人发自定义消息（同一订单只发一条），记进 Broadcasting Log。
 * 收过一模一样消息的默认跳过；要再发带 `send_anyway`（订单号）+ `preview_at`（check 的 checked_at）。
 * 同一团期同时只能一个群发（409，什么都没发）。
 */
export function broadcastManifest(input: {
  date: string;
  row_keys: string[];
  /** SMS text。 */
  message: string;
  /** 12-10：Email text（勾了 Email 才带；没给 ⇒ 后端邮件照旧用 message）。 */
  email_body?: string;
  send_sms: boolean;
  send_email: boolean;
  send_anyway?: string[];
  preview_at?: string;
}): Promise<ManifestBroadcastResult> {
  return apiFetch<ManifestBroadcastResult>("/api/manifests/broadcast", {
    method: "POST",
    body: input,
  });
}

/**
 * ⚠️ 真实发送：巴士团确认（同团确认发送页，查重 / 锁 / 建行 / 告警都是同一份）。每组一个 tour type。
 * 已发过的服务端跳过；要再发就带 `send_anyway`（订单号）+ `preview_at`（上一次返回的 checked_at）。
 */
export function sendManifestTour(input: {
  date: string;
  groups: { tour_type: string; row_keys: string[] }[];
  /** 缺省 = 团确认；"last_minute" = Last Minute（其它值后端整批 400、什么都不发）。 */
  lane?: "last_minute";
  /** 渠道（后端 G154）：两个都缺省 = SMS + Email；传了就都必须是 bool 且不能都 false（否则 400）。 */
  send_sms?: boolean;
  send_email?: boolean;
  send_anyway?: string[];
  preview_at?: string;
}): Promise<ManifestSendTourResult> {
  return apiFetch<ManifestSendTourResult>("/api/manifests/send-tour", {
    method: "POST",
    body: input,
  });
}

/**
 * ⚠️ 真实发送：Order 详情页「Send tour confirmation」（G297，Annie「同意A，动手」）——只发这一单这一天的团确认。
 * 权限 manifests.send；回包同 send-tour（groups[].results / skipped / blocked）。酒店还空着的回在 skipped 里（no_pickup_location）。
 */
export function sendTourOrder(input: {
  date: string;
  order_number: string;
}): Promise<ManifestSendTourResult> {
  return apiFetch<ManifestSendTourResult>("/api/manifests/send-tour-order", {
    method: "POST",
    body: input,
  });
}

/**
 * G446 三选一（后端 370f8aba manifests_api.py get_pickup_time_choice，权限 manifests.view）：这张单这一天
 * 在 Main Manifest 上要比对接客时间的产品。items 空 = 不用比对。
 */
export function fetchPickupTimeChoices(
  date: string,
  orderNumber: string,
  signal?: AbortSignal,
): Promise<PickupTimeChoices> {
  const q = new URLSearchParams({ date, order_number: orderNumber });
  return apiFetch<PickupTimeChoices>(`/api/manifests/pickup-time?${q}`, {
    cache: "no-store",
    signal,
  });
}

/**
 * G446 三选一：存一个产品的选择（权限 manifests.edit）。choice = manual 时 manual_time "HH:MM" 必填。
 * 存好后端写 action_log、同步 Dispatch 名单；回包同 GET。400 detail 是英文原话（直接显示）。
 */
export function savePickupTimeChoice(input: {
  date: string;
  order_number: string;
  product_code: string;
  choice: PickupTimeChoice;
  manual_time?: string;
}): Promise<PickupTimeChoices> {
  return apiFetch<PickupTimeChoices>("/api/manifests/pickup-time", {
    method: "PUT",
    body: input,
  });
}

/** ⚠️ 真实发送：门票提醒（同门票发送页），确认号用 staff 填的 Cfm #，没填的整批 400。 */
export function sendManifestTickets(input: {
  date: string;
  row_keys: string[];
  send_sms?: boolean;
  send_email?: boolean;
  send_anyway?: string[];
  preview_at?: string;
}): Promise<ManifestSendTicketsResult> {
  return apiFetch<ManifestSendTicketsResult>("/api/manifests/send-tickets", {
    method: "POST",
    body: input,
  });
}

const ALL_TABS: readonly ManifestTabKey[] = ["bus", "tickets"];

function collectCandidates(
  page: ManifestPage,
  out: ManifestMatchCandidate[],
): void {
  for (const row of page.rows) {
    const pax = row.values.pax;
    out.push({
      order_number: row.order_number,
      product_code: row.product_code,
      tour_date: row.tour_date,
      pax: typeof pax === "number" ? pax : null,
    });
  }
}

/**
 * 这一天两个标签、全部胶囊的页（只要 `fields` 这几列，保持请求小）。
 * 接口一次只返回一个胶囊，所以要先各拿一次标签默认胶囊、再按返回的 `pills` 补拉其余胶囊——
 * 全部并发，一天通常十来个胶囊，不会很慢。
 */
async function fetchAllPagesForDate(
  date: string,
  fields: readonly string[],
  signal?: AbortSignal,
): Promise<ManifestPage[]> {
  const seeds = await Promise.all(
    ALL_TABS.map((tab) =>
      fetchManifestPage({ date, tab, pill: "", fields }, signal),
    ),
  );
  const rest = seeds.flatMap((page) =>
    page.pills
      .filter((p) => p.key !== page.pill)
      .map((p) => ({ tab: page.tab, pill: p.key })),
  );
  const pages = await Promise.all(
    rest.map((r) =>
      fetchManifestPage({ date, tab: r.tab, pill: r.pill, fields }, signal),
    ),
  );
  return [...seeds, ...pages];
}

/** Cfm # 批量上传配套：这一天全部订单的定位 + pax。 */
export async function fetchAllManifestRowsForDate(
  date: string,
  signal?: AbortSignal,
): Promise<ManifestMatchCandidate[]> {
  const out: ManifestMatchCandidate[] = [];
  for (const page of await fetchAllPagesForDate(date, ["pax"], signal))
    collectCandidates(page, out);
  return out;
}

/** 置顶 74 上传 waiver links 配套：这一天门票单的客人名、门票提醒发过没有（预览表、黄框用）。 */
export async function fetchTicketOrderInfo(
  date: string,
  signal?: AbortSignal,
): Promise<Map<string, { name: string; sent: boolean }>> {
  const out = new Map<string, { name: string; sent: boolean }>();
  for (const page of await fetchAllPagesForDate(
    date,
    ["guest_name", "sent_tickets_at"],
    signal,
  )) {
    if (page.tab !== "tickets") continue;
    for (const row of page.rows) {
      const cur = out.get(row.order_number);
      const sent = !!row.values.sent_tickets_at;
      out.set(row.order_number, {
        name: cur?.name || String(row.values.guest_name ?? ""),
        sent: !!cur?.sent || sent,
      });
    }
  }
  return out;
}

/** 搜索用的一行：在哪个标签 / 胶囊，加上能搜的几项。 */
export interface ManifestSearchEntry {
  tab: ManifestTabKey;
  tabLabel: string;
  pill: string;
  pillLabel: string;
  row_key: string;
  order_number: string;
  guest_name: string;
  phone: string;
  email: string;
  /** Manifest 搜索（Annie 2026-12-15「动手」）：Agent、Agent reference、两个 Cfm #。partner / 没有 money_view 的人后端不给 Agent 两列（denied）⇒ ""，搜不到。 */
  agent_name: string;
  reseller_reference: string;
  rezdy_cfm: string;
  staff_cfm: string;
  pax: number | null;
}

const SEARCH_FIELDS = [
  "guest_name",
  "phone",
  "email",
  "agent_name",
  "reseller_reference",
  "rezdy_cfm",
  "staff_cfm",
  "pax",
] as const;

/** 页面上的搜索：这一天 Tours + Tickets 全部胶囊的订单（单号、姓名、电话、邮箱、Agent、Agent reference、Cfm #）。 */
export async function fetchManifestSearchIndex(
  date: string,
  signal?: AbortSignal,
): Promise<ManifestSearchEntry[]> {
  const text = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  const out: ManifestSearchEntry[] = [];
  for (const page of await fetchAllPagesForDate(date, SEARCH_FIELDS, signal)) {
    const tabLabel = page.tabs.find((t) => t.key === page.tab)?.label ?? "";
    const pillLabel = page.pills.find((p) => p.key === page.pill)?.label ?? "";
    for (const row of page.rows) {
      const pax = row.values.pax;
      out.push({
        tab: page.tab,
        tabLabel,
        pill: page.pill ?? "",
        pillLabel,
        row_key: row.row_key,
        order_number: row.order_number,
        guest_name: text(row.values.guest_name),
        phone: text(row.values.phone),
        email: text(row.values.email),
        agent_name: text(row.values.agent_name),
        reseller_reference: text(row.values.reseller_reference),
        rezdy_cfm: text(row.values.rezdy_cfm),
        staff_cfm: text(row.values.staff_cfm),
        pax: typeof pax === "number" ? pax : null,
      });
    }
  }
  return out;
}

/**
 * G380 未发新单提醒（后端 1e 03e9a574，合同 docs/interfaces/manifests-unsent-2026-11-24.md）。
 * 判据全在后端（明天 / 后天 / 大后天；这一颗胶囊最近一次整批发送之后进来、还没发的单），前端不另算。
 */
export interface UnsentOrder {
  order_number: string;
  tour_date: string;
  tab: "bus" | "tickets";
  /** 同 GET /api/manifests?pill= 的胶囊键。 */
  pill: string;
  pill_label: string;
  product: string;
  pax: number;
  booked_at: string;
  /** 这一单在那颗胶囊里的行（往返两段都在），点了就勾这些。 */
  row_keys: string[];
}
export interface UnsentOrders {
  dates: string[];
  count: number;
  orders: UnsentOrder[];
  /** 要变红的胶囊。 */
  pills: { date: string; tab: "bus" | "tickets"; pill: string }[];
}

/** 权限 manifests.send（partner 403），没有参数。打开页面、换日期 / 团、发完一批各调一次，不轮询。 */
export async function fetchUnsentOrders(
  signal?: AbortSignal,
): Promise<UnsentOrders> {
  const res = await apiFetch<Partial<UnsentOrders>>("/api/manifests/unsent", {
    cache: "no-store",
    signal,
  });
  const orders = Array.isArray(res.orders) ? res.orders : [];
  return {
    dates: Array.isArray(res.dates) ? res.dates : [],
    count: typeof res.count === "number" ? res.count : orders.length,
    orders,
    pills: Array.isArray(res.pills) ? res.pills : [],
  };
}
