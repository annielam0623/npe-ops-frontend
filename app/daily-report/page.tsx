import type { Metadata } from "next";

import { ReportsView } from "@/components/daily-report/reports-view";
import { DeepPanel } from "@/components/ui/deep-panel";

export const metadata: Metadata = {
  title: "Daily Operation Report",
};

export default function DailyReportPage() {
  return (
    <DeepPanel>
      <ReportsView />
    </DeepPanel>
  );
}
