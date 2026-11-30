"use client";

import { ReportView } from "./report-view";

/**
 * Sales Report：两个视角 By product / By agent（Annie 2026-11-29「同意全部推荐，动手」，
 * 样稿 https://claude.ai/artifact/GFF7gqLGo9trSY4XHzhEev）。
 * 取代 2026-10-23 的「Group → section → 产品」版（breakdown-*，已删）；更早的按 agent 月表周表 Annie 说「旧的报表不留」。
 */
export function SalesReportView() {
  return (
    <main className="text-stone-800 night:text-white/90">
      <ReportView />
    </main>
  );
}
