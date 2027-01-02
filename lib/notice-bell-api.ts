import { apiFetch } from "@/lib/api-client";

/**
 * 顶栏铃铛的轻接口（后端 G528，docs/G528_urgent_popup_plan_2027-01-01.md 第 3 节）：铃铛数和急事一次给，只读、很轻，
 * 每个页面每 60 秒拉一次。完整列表点开铃铛才拉（GET /api/notices?view=bell，同一份条件，所以数字和条数对得上）。
 * 急事（urgent）由弹窗那一期接。404 = 后端还没上线，403 = 不给看：铃铛不出，不报错。
 */
export async function fetchBellCount(signal?: AbortSignal): Promise<number> {
  const res = await apiFetch<{ bell_count: number }>("/api/notices/bell", {
    cache: "no-store",
    signal,
  });
  return res.bell_count;
}
