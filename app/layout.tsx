import type { Metadata } from "next";
import Script from "next/script";
import type { ReactNode } from "react";

import { AppFrame } from "@/components/nav/app-frame";
import { InAppHistory } from "@/components/nav/in-app-history";
import { PickerOnClick } from "@/components/ui/picker-on-click";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";

import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "NPE Ops",
    template: "%s · NPE Ops",
  },
  description: "NPE staff operations system",
  // 员工后台不应被搜索引擎收录，这里全局设置，覆盖所有页面。
  robots: {
    index: false,
    follow: false,
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // data-theme 由下面的脚本在浏览器里设（全深色预览），和服务端渲染的不一样是预期的。
    // lang 写 en：页面文字全是英文；原来写 zh-CN，英文 Chrome 会把整页当中文自动翻译，翻译改过的文字一变就 removeChild 整页崩（2026-12-21 Tour 发送页现场）。
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">
        <PickerOnClick />
        <InAppHistory />
        <AppFrame>{children}</AppFrame>
        {/* 窗口底部的横向滚动条，全站共用（照抄旧后台 base.html 挂的 window-hscroll.js，Annie 2026-10-14）。 */}
        <Script src="/window-hscroll.js" strategy="afterInteractive" />
      </body>
    </html>
  );
}
