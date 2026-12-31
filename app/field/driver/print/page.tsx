import type { Metadata } from "next";

import { DriverPrint } from "@/components/field/driver-print";

export const metadata: Metadata = {
  title: { absolute: "Bus Manifest — NPE" },
  robots: { index: false, follow: false },
};

const one = (v: string | string[] | undefined) =>
  (Array.isArray(v) ? v[0] : v) || null;

/** 司机页的 Print version（旧后台 /driver/print）：staff 发给司机的 Bus Manifest 定稿，只能看。 */
export default async function FieldDriverPrintPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const q = await searchParams;
  return <DriverPrint run={one(q.run)} date={one(q.date)} />;
}
