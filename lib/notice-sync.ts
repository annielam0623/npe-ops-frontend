/**
 * 同一页上有两处显示提醒（Dashboard 的 Notice 和顶栏铃铛）：一处 Got it / Accept 存好后喊一声，另一处马上重拉。
 * source 是喊的那一处自己的标识，自己听到自己喊的就跳过。
 */
const EVENT = "npe:notices-changed";

export function emitNoticesChanged(source: unknown): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: source }));
}

export function onNoticesChanged(source: unknown, fn: () => void): () => void {
  const listener = (e: Event) => {
    if ((e as CustomEvent).detail !== source) fn();
  };
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
