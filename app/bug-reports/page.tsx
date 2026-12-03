import type { Metadata } from "next";

import { TrelloBugReportsView } from "@/components/bug-reports/trello-bug-reports-view";

export const metadata: Metadata = {
  title: "Bug Reports",
};

// G408：主页读写 Trello「Daily Task」看板；ClickUp 旧单在 /bug-reports/history（只读）。
// 数据只在客户端组件里请求：session cookie 只有浏览器发起的同源请求才会带上。
export default function BugReportsPage() {
  return <TrelloBugReportsView />;
}
