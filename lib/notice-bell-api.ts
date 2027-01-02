import { apiFetch } from "@/lib/api-client";

/**
 * 顶栏铃铛 + 急事弹窗的接口（后端 G528，docs/G528_urgent_popup_plan_2027-01-01.md 第 3 节）。
 * GET /api/notices/bell 铃铛数和急事一次给，只读、很轻，每 60 秒拉一次；完整列表点开铃铛才拉（GET /api/notices?view=bell，同一份条件）。
 * 404 = 后端还没上线，403 = 不给看：铃铛和弹窗都不出，不报错。
 */
export interface UrgentItem {
  /** 急事编号（接手用）；一件事一条，不管几个人收到。 */
  id: number;
  /** 我自己那条 Notice 的编号，跟铃铛列表去重。 */
  notice_id: number | null;
  kind: string;
  title: string;
  what: string;
  how_to: string;
  link: string;
  link_label: string;
  /** 要不要给我弹：只看这个，不自己判断在不在班。 */
  popup: boolean;
  /** 谁在处理；expired = 满 10 分钟还没处理完，又开始弹，名字照给。 */
  taken: { name: string; at: string; mine: boolean; expired: boolean } | null;
}

export interface BellData {
  bell_count: number;
  urgent: UrgentItem[];
}

export function fetchBell(signal?: AbortSignal): Promise<BellData> {
  return apiFetch<BellData>("/api/notices/bell", { cache: "no-store", signal });
}

/** I'm on it / Open。别人已经接手 ⇒ 200、名字不换，照回包显示；已经处理完 ⇒ 404，拿掉即可。 */
export function takeUrgent(id: number): Promise<UrgentItem> {
  return apiFetch<UrgentItem>(`/api/notices/urgent/${id}/take`, {
    method: "POST",
    // Open 可能整页换走：请求照样送到。
    keepalive: true,
  });
}
