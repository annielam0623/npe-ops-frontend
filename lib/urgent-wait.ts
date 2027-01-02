/**
 * 急事弹窗要不要先等页面上开着的框（Annie 2027-01-01 看过的样图：开着确认框时先响一声，等它关了再弹）。
 * 只看标记，不猜里面有什么：
 * - 等：挡住页面的框（aria-modal="true"）、所有 role="alertdialog"、标了 data-urgent-wait 的。发送 / 保存 / 删除确认框、
 *   填写的表单都在这里，有没有输入框都一样；新做的框什么都不标，也是等。
 * - 不等：标了 data-work-window 的（Modal / ModalShell 传 workWindow）= 一直开着用的框：客人对话、订单搜索结果、
 *   整页看 Manifest、看图、看记录。员工会开着不关，等它就弹不出来了。
 * - 不挡页面的小浮层（选列、选时间、★ Note、铃铛列表）没有标记，不等。
 */
const WAIT =
  '[aria-modal="true"], [role="alertdialog"], [data-urgent-wait], dialog[open]';

export function mustWait(): boolean {
  return [...document.querySelectorAll<HTMLElement>(WAIT)].some(
    (d) =>
      !d.hasAttribute("data-work-window") &&
      !d.closest("[data-urgent-popup]") &&
      d.getClientRects().length > 0,
  );
}
