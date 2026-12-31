import type { Metadata } from "next";

import { AvailabilityView } from "@/components/field/availability-view";

export const metadata: Metadata = {
  title: { absolute: "My availability — NPE" },
  robots: { index: false, follow: false },
};

/** 导游填可工作日（要账号登录，不认短信链接）。照旧后台 /my-availability 原样搬（Annie 2026-12-31「动手」）。 */
export default function FieldAvailabilityPage() {
  return <AvailabilityView />;
}
