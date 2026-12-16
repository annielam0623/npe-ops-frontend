import { apiFetch } from "@/lib/api-client";

/**
 * G192 Dispatch 司机 / 导游名单（后端 2e `app/routers/dispatch_roster.py`，Annie 2026-10-26「ok」按 preview 全 A）。
 * 名单就是 HR profiles 里 position 是 driver / guide / both 的人（和排车下拉同一份）；Driver + Guide 的人两边都出现。
 * 看要 dispatch.view、加要 dispatch.edit，都在开关 `dispatch_roster` 后面（partner 勾了也能用）。
 */
export type RosterType = "driver" | "guide" | "both";

export interface RosterPerson {
  id: number;
  /** nickname，没有就 legal_name（同下拉）。 */
  name: string;
  phone: string | null;
  type: RosterType;
}

export interface Roster {
  drivers: RosterPerson[];
  guides: RosterPerson[];
  /**
   * 名单能改（后端有 PUT 且当前账号有 dispatch.edit）。没有这个键 = 后端还没上线，不出 Edit 键。
   */
  can_edit?: boolean;
}

/** 改名单上一个人的结果。 */
export interface RosterEditResult extends RosterPerson {
  /** 改了名字时加进这个人 HR「Other spellings」的旧名字；没加（没改名 / 已经有 / 是别人的写法）为 null。 */
  old_name_added: string | null;
}

export function fetchRoster(signal?: AbortSignal): Promise<Roster> {
  return apiFetch<Roster>("/api/dispatch/roster", {
    cache: "no-store",
    signal,
  });
}

/**
 * 加一个人（只填名字 + 电话）。400 = 名字空 / 电话太短太长；409 = 电话已经在名单上（后端原话带着那个人的名字）。
 * 每次添加后端都记进 Settings › Human Resource 的日志。
 */
export function addRosterPerson(body: {
  name: string;
  phone: string;
  type: "driver" | "guide";
}): Promise<RosterPerson> {
  return apiFetch<RosterPerson>("/api/dispatch/roster", {
    method: "POST",
    body,
  });
}

/**
 * 改一个人的名字和电话（Annie 2026-11-03「Dispatch名单编辑-动手」，题 1–4 按推荐 A）。
 * 名字写进 HR 的 Nickname；改了名字后端把旧名字加进 Other spellings。409 = 电话已经是别人的（后端原话）。
 * 每次改动后端记进 Settings › Human Resource 的日志（电话只记「改了电话」）。
 */
export function updateRosterPerson(
  id: number,
  body: { name: string; phone: string },
): Promise<RosterEditResult> {
  return apiFetch<RosterEditResult>(`/api/dispatch/roster/${id}`, {
    method: "PUT",
    body,
  });
}

/** 只留数字。 */
export function phoneDigits(phone: string | null | undefined): string {
  return (phone ?? "").replace(/\D/g, "");
}

/**
 * 判重用的号码写法，跟后端 app/services/dispatch_roster.py 的 phone_key()（409 判定）一字不差：
 * 只留数字；正好 10 位 = 美国号码，前面补 1；其余位数照完整数字（国际号码不截、不补）。
 * 原因：后端 2026-12-15 起名单电话一律存成 +1XXXXXXXXXX，staff 输入 702-555-1234 只有 10 位数字，
 * 直接比数字对不上已有那一行。不按「后几位」比（Annie 2026-12-03「电话就是完整电话，不要用后多少位来定」）。
 * 后端改规则时这里一起改。
 */
export function phoneKey(phone: string | null | undefined): string {
  const d = phoneDigits(phone);
  return d.length === 10 ? "1" + d : d;
}
