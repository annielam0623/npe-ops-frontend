import type { Metadata } from "next";

import { FormsView } from "@/components/forms/forms-view";
import { DeepPanel } from "@/components/ui/deep-panel";

export const metadata: Metadata = {
  title: "Forms",
};

export default function FormsPage() {
  return (
    <DeepPanel>
      <FormsView />
    </DeepPanel>
  );
}
