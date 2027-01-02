import type { MouseEvent } from "react";

/**
 * 铃铛 / 急事弹窗里的链接指向正开着的这一页、只是参数不同（例如人在 Dispatch，点 Open Dispatch 去今天的 Send）：
 * 有的页只在打开时读一次网址参数，站内跳转它不会动，所以整页重开。放在外层的 onClickCapture 上，先于 Link 自己的跳转。
 * 没存的改动照样由 useLeaveGuard 先拦下来问。
 */
export function reloadIfSamePage(e: MouseEvent): void {
  const a = (e.target as Element).closest?.<HTMLAnchorElement>("a[href]");
  if (!a || e.button !== 0) return;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const url = new URL(a.href);
  if (
    url.origin !== window.location.origin ||
    url.pathname !== window.location.pathname
  )
    return;
  e.preventDefault();
  window.location.assign(url.href);
}
