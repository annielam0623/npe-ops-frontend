import type { Metadata } from "next";

import { GuideView } from "@/components/field/guide-view";

export const metadata: Metadata = {
  title: { absolute: "Guide — NPE" },
  robots: { index: false, follow: false },
};

/** 导游手机页（短信链接进来，不用后台账号）。照旧后台 /guide 原样搬（Annie 2026-12-31「动手」）。 */
export default async function FieldGuidePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string | string[] }>;
}) {
  const { date } = await searchParams;
  return <GuideView date={(Array.isArray(date) ? date[0] : date) ?? null} />;
}
