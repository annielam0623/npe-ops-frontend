import type { Metadata } from "next";

import { DriverPreview } from "@/components/field/driver-preview";

type Query = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) =>
  (Array.isArray(v) ? v[0] : v) || null;

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Query;
}): Promise<Metadata> {
  const { hr_id } = await searchParams;
  return {
    title: {
      absolute: one(hr_id) ? "Today — NPE Driver" : "Driver preview — NPE",
    },
    robots: { index: false, follow: false },
  };
}

/** 办公室看的司机页只读预览（旧后台 /driver/preview）：Dispatch 的 Driver page ↗ 进来，要登录、要 dispatch.view。 */
export default async function DriverPreviewPage({
  searchParams,
}: {
  searchParams: Query;
}) {
  const q = await searchParams;
  return <DriverPreview date={one(q.date)} hrId={one(q.hr_id)} />;
}
