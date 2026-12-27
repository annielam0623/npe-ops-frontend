/**
 * G388 团车的 Bus 字母（Annie 2026-11-30：「把一台巴士的A或B作为option，超过两台车--不含farm out，才需要必须选AB」，
 * 追问后定「2 台起就必选」；preview https://claude.ai/artifact/39ChnzfapqLDP3mygMTw6c ，「1.2动手」）。
 * 后端同一条：npe-confirmation-service app/services/dispatch.py `settle_bus_letters()`。两边规则必须一致，
 * 否则页面没标红、保存却被拒。
 *
 * - 一个团我们自己的车（不含 Farm out）2 台以上：每台都要有字母、不能重复。前端只标不拦（Save 照能按，后端 400 红字原文）。
 * - Farm out 车不算台数；它的字母跟我们的车撞了，后端保存时换成空字母（返回 farm_out_relettered）。
 * - 只有 1 台我们的车、没字母，但有带字母的 Farm out 车：后端给我们的车配一个空字母（不报）。
 *
 * 纯函数、只用 type import：checks/bus-letters-test.mjs 直接用 Node 跑。
 */
import type { DispatchRow } from "@/types";

type LetterRow = Pick<
  DispatchRow,
  "shift" | "manifest_id" | "bus_label" | "farm_out"
>;

export interface LetterProblem {
  /** 后端会拒绝的那句（同 settle_bus_letters 原句），Schedule check 标题用。 */
  sentence: string;
  /** 车卡上那一行。 */
  card: string;
}

export interface LetterCheck {
  /** 行下标 → 这张卡的问题（我们自己的车）。 */
  rows: Map<number, LetterProblem>;
  /** 行下标 → Farm out 卡的说明（字母跟我们的车撞了，存时会换）。 */
  farmNotes: Map<number, string>;
  /** 每个团一条（Schedule check）：第一张有问题的卡。 */
  tours: { manifestId: number; idx: number; sentence: string }[];
}

/**
 * G485：字母不分大小写比（后端 bus_labels.py：手填的「Blue」和「blue」算同一个）。下拉字母都是大写、
 * 单个 a–g 存成大写，所以只有手填的才会碰到。不 import lib/bus-letter（这个文件要能被 Node 直接跑）。
 */
const letterKey = (l: string) => l.toLowerCase();

/** 每个团的团车：manifest_id → 行下标（按页面顺序）。 */
function busTourRows(rows: readonly LetterRow[], busShift: string) {
  const out = new Map<number, number[]>();
  rows.forEach((r, i) => {
    if (r.shift !== busShift || r.manifest_id == null) return;
    const list = out.get(r.manifest_id) ?? [];
    list.push(i);
    out.set(r.manifest_id, list);
  });
  return out;
}

/**
 * 保存前的检查（只标不拦）。tourName(manifest_id) 给后端原句里的团名；没有 ⇒ "This tour"（同后端）。
 * 缺字母优先于重复（后端也是先查缺）。
 */
export function checkBusLetters(
  rows: readonly LetterRow[],
  busShift: string,
  labels: readonly string[],
  tourName: (manifestId: number) => string | null | undefined,
): LetterCheck {
  const result: LetterCheck = {
    rows: new Map(),
    farmNotes: new Map(),
    tours: [],
  };
  for (const [mid, idxs] of busTourRows(rows, busShift)) {
    const name = tourName(mid) || "This tour";
    const own = idxs.filter((i) => !rows[i].farm_out);
    const farm = idxs.filter((i) => rows[i].farm_out);
    if (own.length >= 2) {
      const missing = own.filter((i) => !rows[i].bus_label);
      if (missing.length) {
        const sentence = `${name} has ${own.length} buses: give each one a bus letter (${labels.slice(0, own.length).join(", ")}) before saving.`;
        const card = `Pick a bus letter. This tour has ${own.length} of our buses, so each needs its own letter.`;
        for (const i of missing) result.rows.set(i, { sentence, card });
        result.tours.push({ manifestId: mid, idx: missing[0], sentence });
      } else {
        const seen = new Map<string, number>();
        for (const i of own) {
          const l = rows[i].bus_label as string;
          const k = letterKey(l);
          if (!seen.has(k)) {
            seen.set(k, i);
            continue;
          }
          const first = seen.get(k) as number;
          const sentence = `${name}: two buses both have letter ${rows[first].bus_label}. Give each bus a different letter.`;
          const card = `Another bus also has letter ${rows[first].bus_label}.`;
          for (const j of [first, i])
            if (!result.rows.has(j)) result.rows.set(j, { sentence, card });
          if (!result.tours.some((t) => t.manifestId === mid))
            result.tours.push({
              manifestId: mid,
              idx: first,
              sentence,
            });
        }
      }
    }
    const ownLetters = new Set(
      own.flatMap((i) =>
        rows[i].bus_label ? [letterKey(rows[i].bus_label as string)] : [],
      ),
    );
    for (const i of farm) {
      const l = rows[i].bus_label;
      if (l && ownLetters.has(letterKey(l)))
        result.farmNotes.set(
          i,
          "Not counted. If its letter clashes, the system gives it a free letter when you save.",
        );
    }
  }
  return result;
}

/**
 * 保存成功后，照后端 `settle_bus_letters()` 把存下去的字母在页面上也改好（按块保存不重读整天）：
 * Farm out 撞字母换最小的空字母；1 台我们的车没字母 + 有带字母的 Farm out ⇒ 我们的车拿最小的空字母。
 * 没变 ⇒ 原样返回同一个数组。只在后端接受了保存之后调用（2 台起缺字母 / 重复的情况后端已经拒了）。
 */
export function settleBusLetters<T extends LetterRow>(
  rows: readonly T[],
  busShift: string,
  labels: readonly string[],
): T[] {
  let next: T[] | null = null;
  const set = (i: number, label: string) => {
    next ??= [...rows];
    next[i] = { ...next[i], bus_label: label };
  };
  for (const idxs of busTourRows(rows, busShift).values()) {
    const own = idxs.filter((i) => !rows[i].farm_out);
    const farm = idxs.filter((i) => rows[i].farm_out);
    // 换字母只用下拉字母（后端：手填的字母不会被自动选上）。
    const used = new Set(
      own.flatMap((i) =>
        rows[i].bus_label ? [letterKey(rows[i].bus_label as string)] : [],
      ),
    );
    const clashing: number[] = [];
    for (const i of farm) {
      const l = rows[i].bus_label;
      if (!l) continue;
      if (used.has(letterKey(l))) clashing.push(i);
      else used.add(letterKey(l));
    }
    for (const i of clashing) {
      const free = labels.find((l) => !used.has(letterKey(l)));
      if (!free) continue;
      set(i, free);
      used.add(letterKey(free));
    }
    if (
      own.length === 1 &&
      !rows[own[0]].bus_label &&
      farm.some((i) => rows[i].bus_label)
    ) {
      const free = labels.find((l) => !used.has(letterKey(l)));
      if (free) set(own[0], free);
    }
  }
  return next ?? (rows as T[]);
}

/**
 * 保存返回的 farm_out_relettered → Saved 旁边那句（每台一句，preview 原句）。
 * 只牵涉一个团时照原句；牵涉几个团（整天保存）时前面加团名分清。
 */
export function reletteredText(
  list: readonly { tour: string; from: string; to: string }[] | undefined,
): string {
  const manyTours = new Set((list ?? []).map((x) => x.tour)).size > 1;
  return (list ?? [])
    .map(
      (x) =>
        `${manyTours && x.tour ? `${x.tour}: f` : "F"}arm out car moved to Bus ${x.to} (Bus ${x.from} is taken by our bus).`,
    )
    .join(" ");
}
