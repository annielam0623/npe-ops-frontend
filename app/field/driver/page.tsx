import type { Metadata } from "next";

import { DriverView } from "@/components/field/driver-view";

export const metadata: Metadata = {
  title: { absolute: "Today — NPE Driver" },
  robots: { index: false, follow: false },
};

/** 司机手机页（短信链接进来，不用后台账号）。照旧后台 /driver 原样搬（Annie 2026-12-31「动手」）。 */
export default async function FieldDriverPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string | string[] }>;
}) {
  const { date } = await searchParams;
  return <DriverView date={(Array.isArray(date) ? date[0] : date) || null} />;
}
