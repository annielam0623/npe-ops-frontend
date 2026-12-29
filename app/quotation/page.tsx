import type { Metadata } from "next";

import { PtQuoteList } from "@/components/pt/quote-list";
import { PageVisibilityGate } from "@/components/ui/page-visibility-gate";
import { DeepPanel } from "@/components/ui/deep-panel";

export const metadata: Metadata = {
  title: "Quotation",
};

// G83 私人团报价（Annie 2026-12-12「可以，G83 明天照这个做」，preview D3zQ1CCw3SkcGGYm3Xhcmu 版本 1797146135-4232）：
// 原来的 Coming soon 占位换成 Private Tour 报价列表。可见性沿用 quotation 开关（默认只有 Super Admin），不另加开关；
// 侧栏的 Soon 标签等 Annie 验收后再去掉。数据只在客户端组件里请求（session cookie 只随浏览器的同源请求）。
export default function QuotationPage() {
  return (
    <DeepPanel>
      <PageVisibilityGate pageKey="quotation">
        <PtQuoteList />
      </PageVisibilityGate>
    </DeepPanel>
  );
}
