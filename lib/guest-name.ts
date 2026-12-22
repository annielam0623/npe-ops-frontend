/**
 * 客人名字「Last / First」（Annie 2026-12-17 / 12-18「全部last name/frist name」「manifest里所有的客人名字都是last name在前first name在后」）。
 * 同后端 tour_manifest.guide_name()：缺一边只写有的那边；两边都空 ⇒ ""（调用方自己决定写不写 "(no name)"）。
 */
export function lastFirst(
  last: string | null | undefined,
  first: string | null | undefined,
): string {
  return [last, first]
    .map((x) => (x ?? "").trim())
    .filter(Boolean)
    .join(" / ");
}

/**
 * 从一格显示用的名字里取名（first name），算短信长度用。后端 B0 起 Main manifest 的 guest_name 是「Last / First」，
 * 以前是「First Last」：带 " / " 取后面那段，没有就取第一个词（旧格式）。只有 last name 时（「Smith」）也按第一个词。
 */
export function firstNameOf(display: string | null | undefined): string {
  const s = (display ?? "").trim();
  if (!s) return "";
  const slash = s.indexOf(" / ");
  if (slash >= 0) return s.slice(slash + 3).trim();
  return s.split(/\s+/)[0] ?? "";
}

/**
 * 名字搜索：「john smith」「smith john」「smith / john」都能对上「Smith / John」（后端 B0 改格式后 staff 照旧按 First Last 打）。
 * 先比整段包含；不行再把搜索词按空格 / 斜杠拆开，每一段都在名字里就算。needle 已是小写。
 */
export function nameMatches(value: string, needle: string): boolean {
  const v = value.toLowerCase();
  if (v.includes(needle)) return true;
  const parts = needle.split(/[\s/]+/).filter(Boolean);
  return parts.length > 1 && parts.every((p) => v.includes(p));
}

/**
 * Bus Manifest 客人行显示的名字：后端 B6 的 guest_name（「Last / First」），旧后端没有就用 last_name / first_name 自己拼，
 * 都空写「(no name)」（同后端 guide_name）。
 */
export function guestNameOf(g: {
  guest_name?: string | null;
  last_name?: string | null;
  first_name?: string | null;
}): string {
  return (
    (g.guest_name ?? "").trim() ||
    lastFirst(g.last_name, g.first_name) ||
    "(no name)"
  );
}
