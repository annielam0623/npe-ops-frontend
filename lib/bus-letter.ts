/**
 * G485 Bus letter（Annie 2026-12-26「你帮我把bus 编号的ABC增加到FG，然后再多一个手填的选项，就跟司机和导游的名字一样那种」
 * 「对车号不应该有限制」「我要改的是bus letter哦」）：下拉 A–G + 手填。后端唯一来源 app/services/bus_labels.py
 * （接口 docs/interfaces/g485-bus-labels-2026-12-26.md）；这里只照着做，给页面提示和排序用，保存时以后端为准。
 *
 * 纯函数、不 import 运行时代码：checks 里的 .mjs 可以直接用 Node 跑。
 */

/** 下拉里的字母（后端 meta.bus_labels 没带时的默认）。 */
export const DEFAULT_BUS_LETTERS: readonly string[] = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
];

/** 手填最长（后端 VARCHAR(40)，超了 400「Row N: Bus letter is too long (40 characters max).」）。 */
export const BUS_LETTER_MAX = 40;

/**
 * 同后端规整：去头尾空格、连续空白（含 tab / 换行）变一个空格；不改大小写；单个 a–g 变成下拉的大写字母。
 * 空 ⇒ null（= 没有 bus letter）。
 */
export function normBusLetter(raw: string | null | undefined): string | null {
  const v = (raw ?? "").split(/\s+/).filter(Boolean).join(" ");
  if (!v) return null;
  return /^[a-g]$/i.test(v) ? v.toUpperCase() : v;
}

/** 控制字符（后端 400「Row N: The bus letter has a character that cannot be shown. Type it again.」）。 */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** 手填的字母能不能存（规整之后）：能 ⇒ null；不能 ⇒ 给 staff 的英文一句。 */
export function busLetterProblem(v: string): string | null {
  if (v.length > BUS_LETTER_MAX)
    return `Bus letter is too long (${BUS_LETTER_MAX} characters max).`;
  if (CONTROL.test(v))
    return "The bus letter has a character that cannot be shown. Type it again.";
  return null;
}

/** 两个字母算不算同一个（后端不分大小写比）。 */
export function sameBusLetter(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

/** 不是下拉里的字母 = 手填的。 */
export function isTypedBusLetter(
  label: string | null | undefined,
  letters: readonly string[] = DEFAULT_BUS_LETTERS,
): boolean {
  return !!label && !letters.includes(label);
}

/**
 * 车的先后（同后端，每个页面 / Excel / 打印一样）：下拉字母 A–G 按顺序 → 手填的按字母不分大小写 → 没字母的最后。
 * 不能直接 localeCompare（会把「Blue」排在 B 和 C 中间）。
 */
export function compareBusLetters(
  a: string | null | undefined,
  b: string | null | undefined,
  letters: readonly string[] = DEFAULT_BUS_LETTERS,
): number {
  const rank = (l: string | null | undefined) =>
    !l ? 2 : letters.includes(l) ? 0 : 1;
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return letters.indexOf(a!) - letters.indexOf(b!);
  if (ra === 1)
    return a!.localeCompare(b!, "en", { sensitivity: "base" }) || (a! < b! ? -1 : a! > b! ? 1 : 0);
  return 0;
}

/** 按键（大小写不同算同一个）取值：后端设置里的字母键是大写的。 */
export function byBusLetter<T>(
  rec: Record<string, T> | null | undefined,
  label: string,
): T | undefined {
  if (!rec) return undefined;
  if (label in rec) return rec[label];
  const k = Object.keys(rec).find((x) => sameBusLetter(x, label));
  return k === undefined ? undefined : rec[k];
}
