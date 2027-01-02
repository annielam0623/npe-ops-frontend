import { useSyncExternalStore } from "react";

import { isStatus } from "@/lib/api-errors";
import { fetchCurrentUser } from "@/lib/auth-api";
import { beep } from "@/lib/beep";
import {
  type BellData,
  fetchBell,
  takeUrgent,
  type UrgentItem,
} from "@/lib/notice-bell-api";

/**
 * 铃铛和急事弹窗共用的一份数据（整个标签页一份，换页不重来）。
 * - 每 60 秒拉一次，后台标签页也拉（急事要响）；同时开几个 ops 标签页时只由一个拉（Web Locks），拉到的广播给其他标签页。
 * - 自己刚点了 I'm on it / Open / Accept / Got it，马上补拉一次。
 * - 「Remind me in 10 min」只管自己：记在这台电脑的 localStorage，几个标签页、重新打开页面都认；
 *   按登录的人分开记，同一台电脑换人登录不受前一个人影响（响过的记录也一样）。
 */
const POLL_MS = 60_000;
export const SNOOZE_MS = 10 * 60_000;
const POLL_LOCK = "npe-bell-poll";
const BEEP_LOCK = "npe-urgent-beep";
const SNOOZE_KEY = "npe:urgent-snooze";
const BEEP_KEY = "npe:urgent-beep";

export interface BellState {
  /** wait = 第一次回包之前；off = 后端没有 / 不给看；on = 出铃铛。 */
  status: "wait" | "on" | "off";
  count: number | null;
  urgent: UrgentItem[];
  /** 急事编号 → 到几点之前不再给我弹。 */
  snooze: Record<string, number>;
  /** 点了 Open、接手还没存完的：先不弹（页面正在换），没存上再弹回来。 */
  opening: number[];
}

const INITIAL: BellState = {
  status: "wait",
  count: null,
  urgent: [],
  snooze: {},
  opening: [],
};
let state = INITIAL;
const listeners = new Set<() => void>();
let started = false;
let seq = 0;
let lastAt = 0;
let channel: BroadcastChannel | null = null;
/** 登录的人（/api/me 的 id）。还没问到 ⇒ 什么都不读不写，只在这一页有效。 */
let who: number | null = null;

function set(patch: Partial<BellState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

function readMap(key: string): Record<string, number> {
  if (who === null) return {};
  try {
    const raw: unknown = JSON.parse(
      localStorage.getItem(`${key}:${who}`) ?? "{}",
    );
    return raw && typeof raw === "object"
      ? (raw as Record<string, number>)
      : {};
  } catch {
    return {};
  }
}
/** 存的时候顺手丢掉过期的。读写不了（隐私模式）就只在这一页有效。 */
function writeMap(key: string, map: Record<string, number>, keepAfter: number) {
  const live = Object.fromEntries(
    Object.entries(map).filter(([, at]) => at > keepAfter),
  );
  if (who === null) return live;
  try {
    localStorage.setItem(`${key}:${who}`, JSON.stringify(live));
  } catch {}
  return live;
}

/** 先知道是谁、读出自己按过的 Remind，再显示急事（不然会闪一下）。没问到下一轮再问。 */
async function loadWho(): Promise<void> {
  if (who !== null) return;
  try {
    const me = await fetchCurrentUser();
    if (who !== null) return;
    who = me.id;
    set({ snooze: { ...readMap(SNOOZE_KEY), ...state.snooze } });
  } catch {}
}

function apply(data: BellData) {
  lastAt = Date.now();
  set({ status: "on", count: data.bell_count, urgent: data.urgent ?? [] });
}

export async function refreshBell(): Promise<void> {
  if (state.status === "off") return;
  await loadWho();
  const mine = ++seq;
  try {
    const data = await fetchBell();
    // 晚到的旧回包不能盖掉新的。
    if (mine !== seq) return;
    apply(data);
    channel?.postMessage(data);
  } catch (error) {
    if (isStatus(error, 404) || isStatus(error, 403)) {
      set({ ...INITIAL, status: "off" });
      return;
    }
    // 没登录由页面自己跳；其他错误保留上一次的，下一轮再试。
    if (!isStatus(error, 401) && state.status === "wait") set({ status: "on" });
  }
}

/** 轮到这个标签页拉：一直拉到标签页关掉（锁自动放开，别的标签页接着拉）。 */
function poll(): Promise<never> {
  return new Promise(() => {
    setInterval(() => void refreshBell(), POLL_MS);
  });
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel("npe-bell");
    channel.onmessage = (e: MessageEvent<BellData>) => {
      void loadWho().then(() => {
        seq++;
        apply(e.data);
      });
    };
  }
  window.addEventListener("storage", (e) => {
    if (who !== null && e.key === `${SNOOZE_KEY}:${who}`)
      set({ snooze: readMap(SNOOZE_KEY) });
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - lastAt > POLL_MS) void refreshBell();
  });
  void refreshBell();
  if (navigator.locks)
    void navigator.locks.request(POLL_LOCK, poll).catch(() => {});
  else void poll();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  start();
  return () => {
    listeners.delete(fn);
  };
}

export function useBell(): BellState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => INITIAL,
  );
}

/** 铃铛列表里数出来的就是最新的：关上后先用它，不等下一轮。 */
export function setBellCount(count: number): void {
  if (state.count !== count) set({ count });
}

/** 有人在处理（接手没过 10 分钟）。 */
export function isHandled(item: UrgentItem): boolean {
  return !!item.taken && !item.taken.expired;
}

/** 接手。照回包显示（可能已经是别人的）；已经处理完的拿掉。没存上就抛给调用方写红字。 */
export async function takeIt(id: number): Promise<void> {
  try {
    const item = await takeUrgent(id);
    seq++; // 点之前发出去的那次还不知道有人接手了。
    set({ urgent: state.urgent.map((u) => (u.id === id ? item : u)) });
  } catch (error) {
    if (!isStatus(error, 404)) throw error;
    seq++;
    set({ urgent: state.urgent.filter((u) => u.id !== id) });
  }
  void refreshBell();
}

/** Open：接手，存完之前不弹。 */
export async function openIt(id: number): Promise<void> {
  set({ opening: [...state.opening, id] });
  try {
    await takeIt(id);
  } finally {
    set({ opening: state.opening.filter((x) => x !== id) });
  }
}

export function snoozeUrgent(ids: number[]): void {
  const now = Date.now();
  const next = { ...readMap(SNOOZE_KEY), ...state.snooze };
  for (const id of ids) next[id] = now + SNOOZE_MS;
  set({ snooze: writeMap(SNOOZE_KEY, next, now) });
}

/**
 * 这几件响一声。同一件 9 分半之内只响一次、几个标签页只有一个响；浏览器只让点过的标签页出声，所以没点过的不来抢。
 */
export async function beepFor(ids: number[]): Promise<void> {
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive)
    return;
  const ring = () => {
    const now = Date.now();
    const rung = readMap(BEEP_KEY);
    const due = ids.filter((id) => !(rung[id] > now - 9.5 * 60_000));
    if (!due.length) return;
    for (const id of due) rung[id] = now;
    writeMap(BEEP_KEY, rung, now - SNOOZE_MS);
    beep();
    navigator.vibrate?.([100, 50, 100]);
  };
  if (navigator.locks) await navigator.locks.request(BEEP_LOCK, ring);
  else ring();
}
