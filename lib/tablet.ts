"use client";

import { type RefObject, useEffect, useLayoutEffect, useState } from "react";

/**
 * 平板（iPad 平板 5 处改进，Annie 2026-12-22 填表「①②③④⑤」全 A / ⑤ C，样稿 S9K3no6h3SwwSJoEdNjgh9）：
 * 「主要是手指点（触屏）」+ 屏宽 ≥ 640 + 屏高 ≥ 600，只对屏幕生效。
 * 电脑（鼠标 / 触控板）不算；手机竖屏宽不到 640、横拿高不到 500，也不算。
 * 样式用 globals.css 里同一条 media query（`tablet:` 变体）写；只有要改行为的地方（平板自己的列顺序）才用这个 hook。
 */
export const TABLET_QUERY =
  "screen and (pointer: coarse) and (min-width: 640px) and (min-height: 600px)";

export function isTabletNow(): boolean {
  return (
    typeof window !== "undefined" && window.matchMedia(TABLET_QUERY).matches
  );
}

export function useIsTablet(): boolean {
  const [tablet, setTablet] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(TABLET_QUERY);
    const sync = () => setTablet(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return tablet;
}

/** 平板上冻结在左边的列（①② Q3 A：Order # + 名字）：只认排在最前面、连着的这几列，最多两列。 */
export function frozenIndex(
  keys: readonly string[],
  freezable: ReadonlySet<string>,
  index: number,
): number | undefined {
  if (index > 1) return undefined;
  for (let i = 0; i <= index; i++)
    if (!freezable.has(keys[i])) return undefined;
  return index;
}

/**
 * 冻结的第二列要贴在第一列右边：量第一列的宽写进表格的 `--fz-left1`（globals.css 平板段读它）。
 * 只在平板上量；拖宽表头、自动列宽、换行后都会再量。电脑上什么都不做。
 */
export function useFrozenColumns(tableRef: RefObject<HTMLTableElement | null>) {
  // 故意不写依赖：每次画完都量一次（只读一个宽度、值没变不写）。
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table || !isTabletNow()) return;
    const first = table.querySelector<HTMLElement>('thead th[data-freeze="0"]');
    if (!first) return;
    const set = () => {
      const w = `${first.getBoundingClientRect().width}px`;
      if (table.style.getPropertyValue("--fz-left1") !== w)
        table.style.setProperty("--fz-left1", w);
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(first);
    return () => ro.disconnect();
  });
}
