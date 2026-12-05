import type { Metadata } from "next";

import { RelayPreviewView } from "@/components/relay-list/relay-preview-view";

export const metadata: Metadata = {
  title: "Relay preview",
};

// Dispatch › Assign「Relay preview」（Annie 2026-12-04「动手」）：每轮按酒店排的客人，不写司机 / 车号，只看。
export default function RelayPreviewPage() {
  return <RelayPreviewView />;
}
