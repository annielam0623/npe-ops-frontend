import type { Metadata } from "next";

import { BugReportsView } from "@/components/bug-reports/bug-reports-view";

export const metadata: Metadata = {
  title: "Bug History",
};

// G408：ClickUp 旧 bug（不搬到 Trello），只读，每次打开实时读 ClickUp（Annie Q2 选 A）。
export default function BugHistoryPage() {
  return <BugReportsView history />;
}
