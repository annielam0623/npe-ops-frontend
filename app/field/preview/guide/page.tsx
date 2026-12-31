import type { Metadata } from "next";

import { GuidePreview } from "@/components/field/guide-preview";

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
    title: { absolute: one(hr_id) ? "Guide — NPE" : "Guide preview — NPE" },
    robots: { index: false, follow: false },
  };
}

/** 办公室看的导游页只读预览（旧后台 /guide/preview）：Dispatch 的 Guide page ↗ 进来，要登录、要 dispatch.view。 */
export default async function GuidePreviewPage({
  searchParams,
}: {
  searchParams: Query;
}) {
  const q = await searchParams;
  return <GuidePreview date={one(q.date)} hrId={one(q.hr_id)} />;
}
