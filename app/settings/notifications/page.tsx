import type { Metadata } from "next";

import { NotificationsView } from "@/components/notifications/notifications-view";
import { DeepPanel } from "@/components/ui/deep-panel";

export const metadata: Metadata = {
  title: "Notifications",
};

// 数据只在客户端组件里请求：session cookie 只有浏览器发起的同源请求才会带上。
export default function NotificationsPage() {
  return (
    <DeepPanel>
      <NotificationsView />
    </DeepPanel>
  );
}
