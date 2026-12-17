"use client";

import { useEffect, useRef } from "react";

/** 哨兵那一条历史记录上的记号。 */
const SENTINEL_KEY = "__npeLeaveGuard";
/** 哨兵底下那一条（这一页本来的记录）上的记号：后退一步落在它上面 = 还在这一页。 */
const BASE_KEY = "__npeLeaveGuardBase";
/** Next App Router 自己放在 history.state 里的字段。 */
const NEXT_KEYS = ["__NA", "__PRIVATE_NEXTJS_INTERNALS_TREE"] as const;

type HistoryState = Record<string, unknown>;

/** 这一页挂着的哨兵（同一时刻最多一个）：留着地址，replaceUrl 改地址时跟着改。 */
let armed: { token: string; state: HistoryState; href: string } | null = null;
/** 撤哨兵的 history.back() 还没落地：新的哨兵要等它落地再挂，不然会挂到错的那一条上。 */
let removing: Promise<void> | null = null;

/**
 * 同一页可以同时有好几个离开提醒（例如 Daily operation report 展开两条记录，各有没存的东西）。
 * 以前每个提醒各压一条哨兵、各挂监听：一个撤掉时 history.back() 的 popstate 会被另一个当成「要离开」弹 confirm。
 * 现在整页只有一个「看门的」：第一个提醒登记时挂上哨兵和监听，最后一个撤掉时才退哨兵；中间登记 / 撤销只改名单，不碰历史记录。
 * 要问的时候：最近登记的那个提醒有自己弹窗（ask）⇒ 用它；没有 ⇒ 先用它的 message 弹 confirm，
 * 答应了再看更早登记的里有没有 ask（有就接着调最近那个 ask，例如 Save / Don't save），没有就直接离开。
 */
interface GuardEntry {
  message: { current: string };
  ask: { current: (() => Promise<boolean>) | undefined };
}
const entries = new Map<number, GuardEntry>();
let nextEntryId = 1;
/** 看门的还在：调它就撤（退哨兵、摘监听）。 */
let stopKeeper: (() => void) | null = null;

/**
 * 现在该怎么问：message = 最近那个提醒的话；ask = 登记过的里最近那个弹窗；
 * confirmFirst = 最近那个没有弹窗、更早的有 ⇒ 先用 message 弹 confirm，答应了才调 ask。
 */
function currentAsk(): {
  message: string;
  ask: (() => Promise<boolean>) | undefined;
  confirmFirst: boolean;
} {
  const list = [...entries.values()];
  const last = list[list.length - 1];
  const withAsk = [...list].reverse().find((e) => e.ask.current);
  return {
    message: last?.message.current ?? "",
    ask: withAsk?.ask.current,
    confirmFirst: !!withAsk && withAsk !== last,
  };
}

function stateCopy(): HistoryState {
  return { ...((window.history.state as HistoryState | null) ?? {}) };
}

/**
 * 只改地址栏（例如 ?date=）：保留离开提醒的记号，Next 的字段交给它自己补
 * （直接传 null 会把哨兵的记号冲掉，撤哨兵时就认不出来，多留一条记录）。
 */
export function replaceUrl(url: string | URL): void {
  // 正在撤哨兵（back() 还没落地）：等它落地再改，不然撤完会把旧地址搬回来。
  if (removing) {
    const href = String(url);
    void removing.then(() => replaceUrl(href));
    return;
  }
  const own = stateCopy();
  for (const k of NEXT_KEYS) delete own[k];
  window.history.replaceState(own, "", url);
  if (armed && own[SENTINEL_KEY] === armed.token)
    armed.href = window.location.href;
}

/** 挂上看门的（第一个提醒登记时）。返回撤掉它的函数（最后一个提醒撤销时调）。 */
function startKeeper(): () => void {
  const warn = (e: BeforeUnloadEvent) => {
    e.preventDefault();
    e.returnValue = "";
  };
  /** 页面弹窗答应离开后，再点一次原来的链接：这一次放行。 */
  let bypass = false;
  let asking = false;
  const guard = (e: MouseEvent) => {
    if (bypass) return;
    const a = (e.target as Element | null)?.closest?.(
      "a[href]",
    ) as HTMLAnchorElement | null;
    if (!a || a.target === "_blank" || e.defaultPrevented) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
      return;
    const { ask, message, confirmFirst } = currentAsk();
    if (ask) {
      e.preventDefault();
      e.stopPropagation();
      if (asking) return;
      // 最近那个提醒没有弹窗：先问它那句，不答应就留下。
      if (confirmFirst && !window.confirm(message)) return;
      asking = true;
      void ask().then(async (leave) => {
        asking = false;
        if (!leave) return;
        // 存好了 ⇒ 页面已经撤了提醒、正在退掉哨兵：等它落地再跳，不然会跳错地方。
        if (removing) await removing;
        bypass = true;
        a.click();
        bypass = false;
      });
      return;
    }
    if (!window.confirm(message)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const token = Math.random().toString(36).slice(2);
  let disposed = false;
  let pushed = false;
  // 已经答应离开：后面的 popstate 交给 Next 照常处理。
  let leaving = false;
  // 自己调的 forward() 引起的那一次 popstate，不再问、也不让 Next 处理。
  let ignoreNext = false;
  let fallback: ReturnType<typeof setTimeout> | null = null;

  const pushSentinel = () => {
    const base = stateCopy();
    // 带着 Next 的字段压进去：它的 pushState 补丁见到 __NA 就原样放行，不会当成一次跳转。
    window.history.replaceState(
      { ...base, [BASE_KEY]: token },
      "",
      window.location.href,
    );
    const sentinel: HistoryState = { ...base, [SENTINEL_KEY]: token };
    delete sentinel[BASE_KEY];
    window.history.pushState(sentinel, "", window.location.href);
    armed = { token, state: sentinel, href: window.location.href };
    pushed = true;
  };

  const onPop = (e: PopStateEvent) => {
    if (ignoreNext) {
      ignoreNext = false;
      e.stopImmediatePropagation();
      return;
    }
    if (leaving || !pushed) return;
    const st = e.state as HistoryState | null;
    const onBase = st?.[BASE_KEY] === token;
    const { ask, message, confirmFirst } = currentAsk();
    if (ask && onBase) {
      // 先回到哨兵上（还在这一页），再问；答应离开就一次退两步（跳过本页那一条）。
      e.stopImmediatePropagation();
      ignoreNext = true;
      window.history.forward();
      if (asking) return;
      // 最近那个提醒没有弹窗：先问它那句，不答应就留在哨兵上（上面已经前进回去了）。
      if (confirmFirst && !window.confirm(message)) return;
      asking = true;
      void ask().then(async (leave) => {
        asking = false;
        if (!leave) return;
        if (disposed) {
          // 存好后提醒已撤、哨兵已退：落在本页那一条上，再退一步就是离开。
          if (removing) await removing;
          window.history.back();
          return;
        }
        leaving = true;
        window.history.go(-2);
        // 前面没有记录：go(-2) 什么也不做 ⇒ 还在这一页。
        fallback = setTimeout(() => {
          const now = window.history.state as HistoryState | null;
          if (!disposed && now?.[SENTINEL_KEY] === token) leaving = false;
        }, 500);
      });
      return;
    }
    if (window.confirm(message)) {
      leaving = true;
      // 长按后退选了更早的页：已经落在那一页了，交给 Next 照常处理。
      if (!onBase) return;
      // 落在本页那一条：再后退一步才是真离开。
      e.stopImmediatePropagation();
      window.history.back();
      // 前面没有记录（直接打开的这一页）：back() 什么也不做 ⇒ 还在这一页，重新挂上。
      fallback = setTimeout(() => {
        const now = window.history.state as HistoryState | null;
        if (!disposed && now?.[BASE_KEY] === token) {
          leaving = false;
          pushSentinel();
        }
      }, 500);
      return;
    }
    // 留下：不让 Next 换页面，回到哨兵上。
    e.stopImmediatePropagation();
    if (onBase) {
      ignoreNext = true;
      window.history.forward();
    } else if (armed?.token === token) {
      window.history.pushState(armed.state, "", armed.href);
    }
  };

  const arm = () => {
    if (disposed) return;
    pushSentinel();
  };

  window.addEventListener("beforeunload", warn);
  document.addEventListener("click", guard, true);
  // 捕获阶段注册：在目标上先于 Next 自己的 popstate 监听执行，才拦得住。
  window.addEventListener("popstate", onPop, true);
  if (removing) void removing.then(arm);
  else arm();

  return () => {
    disposed = true;
    window.removeEventListener("beforeunload", warn);
    document.removeEventListener("click", guard, true);
    window.removeEventListener("popstate", onPop, true);
    if (fallback) clearTimeout(fallback);
    if (armed?.token === token) armed = null;
    const st = window.history.state as HistoryState | null;
    if (leaving || !pushed || st?.[SENTINEL_KEY] !== token) return;
    // 还停在哨兵上（发完了 / 存好了）：退回本页那一条，把地址和 Next 的状态原样搬过去，不多留一条。
    const keep = stateCopy();
    delete keep[SENTINEL_KEY];
    const href = window.location.href;
    removing = new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const done = (e?: Event) => {
        e?.stopImmediatePropagation();
        window.removeEventListener("popstate", done, true);
        if (timer) clearTimeout(timer);
        window.history.replaceState(keep, "", href);
        removing = null;
        resolve();
      };
      window.addEventListener("popstate", done, true);
      timer = setTimeout(done, 1000);
      window.history.back();
    });
  };
}

/**
 * active 时离开页面先问：
 * - 关标签 / 刷新走浏览器的 beforeunload；
 * - 站内链接（侧栏等）是前端跳转，不触发 beforeunload ⇒ 在捕获阶段拦点击，confirm 不通过就不跳；
 * - 浏览器后退 / 前进是 popstate，地址已经变了才通知 ⇒ 先压一条同地址的哨兵记录，
 *   后退时落回本页那一条，问过再决定：留下就再前进回哨兵，离开就再后退一步。
 * 发送页用它：发送中跳走，剩下的批次没人看得到结果；排车页用它：没存的改动会丢。
 * 同一页好几个提醒同时开着也可以（见上面 entries）：按最近登记的那个问（它没有弹窗、更早的有 ⇒ 先 confirm 再弹窗）。
 *
 * ask（可选）：站内链接 / 浏览器后退时不用 window.confirm，改调页面自己的弹窗（例如 Save / Don't save / Cancel），
 * resolve(true) = 离开（页面已经存好或选了不存），false = 留下。关标签 / 刷新仍是浏览器自己的提示（字改不了）。
 */
export function useLeaveGuard(
  active: boolean,
  message: string,
  ask?: () => Promise<boolean>,
): void {
  // 最新的 message / ask（变了不重新登记，问的时候现读）。
  const messageRef = useRef(message);
  const askRef = useRef(ask);
  useEffect(() => {
    messageRef.current = message;
    askRef.current = ask;
  });
  useEffect(() => {
    if (!active) return;
    const id = nextEntryId++;
    entries.set(id, { message: messageRef, ask: askRef });
    if (!stopKeeper) stopKeeper = startKeeper();
    return () => {
      entries.delete(id);
      if (entries.size || !stopKeeper) return;
      const stop = stopKeeper;
      stopKeeper = null;
      stop();
    };
  }, [active]);
}
