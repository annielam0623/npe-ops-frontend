import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PtQuoteEditor } from "@/components/pt/quote-editor";
import { PageVisibilityGate } from "@/components/ui/page-visibility-gate";
import { DeepPanel } from "@/components/ui/deep-panel";

export const metadata: Metadata = {
  title: "Private tour quote",
};

// 一张私人团报价：从 Quotation 列表、从 My Workspace 任务进的是同一页（G83）。
export default async function PtQuotePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  return (
    <DeepPanel>
      <PageVisibilityGate pageKey="quotation">
        <PtQuoteEditor id={Number(id)} />
      </PageVisibilityGate>
    </DeepPanel>
  );
}
