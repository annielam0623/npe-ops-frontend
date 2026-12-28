import type { ReactNode } from "react";

/**
 * 平时就是深色底的页面包一层：里面的 deep: 样式和 globals.css「深色面板的样子」生效
 * （紫边次要键、彩色小框发光、间距和标题；Annie 2026-12-28「不用打开或者关闭，这是一个UI的色设计」）。
 * 白卡片 / 白弹窗在里面也照旧。display: contents，不影响排版。
 */
export function DeepPanel({ children }: { children: ReactNode }) {
  return (
    <div data-deep className="contents">
      {children}
    </div>
  );
}
