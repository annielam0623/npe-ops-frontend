import type { OrderRow } from "@/types";

/**
 * G405 第二个电话（后端契约 docs/interfaces/g405-order-page-2026-12-04.md；preview XLENAcptjFdw7U1KPNc1ER「重复号码（G421）」）：
 * 后端按纯数字比，「+1 702…」和「702…」算两个号 ⇒ 前端先去掉非数字、11 位且以 1 开头的去掉开头的 1，一样的就当没有第二个号码。
 */
export function phoneKey(v: string | null | undefined): string {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
}

/** 要显示的第二个号码：没有 / 跟主号码只差 +1 ⇒ ""。 */
export function visibleOtherPhone(
  main: string | null | undefined,
  other: string | null | undefined,
): string {
  const o = String(other ?? "").trim();
  if (!o || o === "—") return "";
  const k = phoneKey(o);
  if (!k || k === phoneKey(main)) return "";
  return o;
}

const isPhoneLike = (q: string) =>
  /^[+\d\s().-]+$/.test(q) && q.replace(/\D/g, "").length >= 4;

/**
 * 这一行是靠第二个号码对上搜索的（主号码没对上）⇒ 返回第二个号码，用来写「Matched by other phone: …」；否则 ""。
 * 主号码也对上（含只差 +1 的情况）不写，免得重复。
 */
export function matchedOtherPhone(
  row: Pick<OrderRow, "phone" | "other_phone">,
  query: string,
): string {
  const q = query.trim();
  if (!isPhoneLike(q)) return "";
  const other = visibleOtherPhone(row.phone, row.other_phone);
  if (!other) return "";
  const qd = q.replace(/\D/g, "");
  const main =
    row.phone && row.phone !== "—" ? row.phone.replace(/\D/g, "") : "";
  if (main && main.includes(qd)) return "";
  return other.replace(/\D/g, "").includes(qd) ? other : "";
}
