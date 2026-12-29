import type { Metadata } from "next";

import { PtLibraryView } from "@/components/pt/library-view";
import { PageVisibilityGate } from "@/components/ui/page-visibility-gate";
import { DeepPanel } from "@/components/ui/deep-panel";

export const metadata: Metadata = {
  title: "Private tour library",
};

// Quotation › Private Tour › Library（G83）：看 = quotation.create，改 = quotation.rates_edit（页面里按勾）。
export default function PtLibraryPage() {
  return (
    <DeepPanel>
      <PageVisibilityGate pageKey="quotation">
        <PtLibraryView />
      </PageVisibilityGate>
    </DeepPanel>
  );
}
