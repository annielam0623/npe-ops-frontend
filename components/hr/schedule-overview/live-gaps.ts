/*
 * 对照表 16 / 17（Annie 2026-12-03「以前的所有功能都必须保留」）：总览上改班时当场重算空档，照旧 /schedule：
 * - 16（旧 SV:940-1000）：有没存的改动的那一周照页面上的班算空档（week-draft.ts localGaps），存的时候以后端为准；
 *   没改的周照旧用后端 range 的 gaps。测试的人 / 不算人头的人的班不算覆盖（同旧 coversGaps）。
 * - 17（旧 week-draft.ts:344-380 newGapsByCard + gapCauseIds）：这次改动**新造成**的空档（库里原来没有的），
 *   记到造成它的那张卡上 —— 库里原来有人、覆盖着这段时间，现在被挪走 / 删掉 / 改了时间的那张。补上以后自然就没了。
 * 跟旧页多做的两点，都是为了跟后端 _week_gaps（app/services/schedule.py，后端 main e275e030）算得一样：
 * 总览的草稿里还有请假——按小时请假那段从他的班里扣掉（minus_hourly_leave）、整天假那天他的班不算；
 * 跟后端某一段一模一样的空档带回后端的 reason（Fill gap 弹窗、提示条要用「谁请假」）。
 * 纯函数，每次重算。
 */
import { futureGaps, type LaNow, localGaps } from "@/components/schedule/week-draft";
import { weekStartYmd } from "@/lib/la-date";
import type { HoursOf } from "@/lib/schedule-work-hours";
import type { ScheduleGap, ScheduleSlot } from "@/types";
import type { OverviewEmployee } from "@/types/schedule-overview";

import type { DraftOff, DraftSlot, Key } from "./draft";

/** 算不算值班人头（同 lib/schedule-timeline.ts coversGaps，range 的员工形状）。 */
export function countsForCoverage(e: Pick<OverviewEmployee, "is_test" | "counts_for_coverage">): boolean {
  return !e.is_test && e.counts_for_coverage !== false;
}

/** localGaps 只看日期 / 人 / 起止时间。 */
const asSlot = (s: Pick<DraftSlot, "date" | "start_time" | "end_time" | "employee_id">, id: number): ScheduleSlot => ({
  id,
  date: s.date,
  shift_type: "",
  start_time: s.start_time,
  end_time: s.end_time,
  employee_id: s.employee_id,
  note: null,
  updated_by: null,
  updated_at: null,
});

/** 同后端 minus_hourly_leave：按小时请假那段从他当天的班里扣掉（跨夜班不切）；另外整天假那天他的班不算覆盖。 */
function coverageSlots(slots: readonly DraftSlot[], off: readonly DraftOff[]): ScheduleSlot[] {
  const out: ScheduleSlot[] = [];
  slots.forEach((s, i) => {
    const t = s.employee_id == null ? undefined : off.find((o) => o.employee_id === s.employee_id && o.date === s.date);
    if (!t) return void out.push(asSlot(s, i));
    if (!t.start_time || !t.end_time) return; // 整天假
    const st = s.start_time;
    const en = s.end_time;
    if (en <= st || t.end_time <= st || t.start_time >= en) return void out.push(asSlot(s, i));
    if (t.start_time > st) out.push(asSlot({ ...s, end_time: t.start_time }, i));
    if (t.end_time < en) out.push(asSlot({ ...s, start_time: t.end_time }, i));
  });
  return out;
}

const sig = (slots: readonly DraftSlot[], off: readonly DraftOff[]) =>
  [
    ...slots.map((s) => `s${s.key}|${s.date}|${s.employee_id}|${s.start_time}|${s.end_time}`),
    ...off.map((t) => `t${t.key}|${t.date}|${t.employee_id}|${t.start_time}|${t.end_time}`),
  ]
    .sort()
    .join(";");

export interface LiveGaps {
  /** 每周：改过的周照页面算，没改的周用后端的。 */
  gaps: ScheduleGap[];
  /** 这次改动新造成的空档，按造成它的卡（库里的那张班的 key）。 */
  byCard: Map<Key, ScheduleGap[]>;
  /** 照页面重算过的周。 */
  recomputed: Set<string>;
}

export function liveGaps(
  weeks: readonly string[],
  base: { slots: readonly DraftSlot[]; timeOff: readonly DraftOff[] },
  draft: { slots: readonly DraftSlot[]; timeOff: readonly DraftOff[] },
  serverGaps: readonly ScheduleGap[],
  hoursOf: HoursOf,
  skip: ReadonlySet<number>,
  now: LaNow,
): LiveGaps {
  const gaps: ScheduleGap[] = [];
  const byCard = new Map<Key, ScheduleGap[]>();
  const recomputed = new Set<string>();
  const cur = new Map(draft.slots.map((s) => [s.key, s]));
  const calc = (w: string, slots: readonly DraftSlot[], off: readonly DraftOff[]) =>
    futureGaps(localGaps(w, coverageSlots(slots, off), hoursOf, skip), now);
  for (const w of weeks) {
    const inW = (s: { date: string }) => weekStartYmd(s.date) === w;
    const bS = base.slots.filter(inW);
    const bT = base.timeOff.filter(inW);
    const dS = draft.slots.filter(inW);
    const dT = draft.timeOff.filter(inW);
    if (sig(bS, bT) === sig(dS, dT)) {
      gaps.push(...serverGaps.filter(inW));
      continue;
    }
    recomputed.add(w);
    const before = calc(w, bS, bT);
    const after = calc(w, dS, dT).map((g) => {
      const same = serverGaps.find((x) => x.date === g.date && x.start_time === g.start_time && x.end_time === g.end_time);
      return same?.reason ? { ...g, reason: same.reason } : g;
    });
    gaps.push(...after);
    const fresh = after.filter(
      (g) => !before.some((x) => x.date === g.date && x.start_time <= g.start_time && g.end_time <= x.end_time),
    );
    for (const g of fresh) {
      for (const o of bS) {
        // 库里原来有人、跟这段有交集；现在被删 / 挪走 / 改了时间（只改备注的不算）。
        if (o.employee_id == null || o.date !== g.date) continue;
        if (!(o.start_time < g.end_time && g.start_time < o.end_time)) continue;
        const n = cur.get(o.key);
        const changed =
          !n || n.employee_id !== o.employee_id || n.date !== o.date || n.start_time !== o.start_time || n.end_time !== o.end_time;
        if (changed) byCard.set(o.key, [...(byCard.get(o.key) ?? []), g]);
      }
    }
  }
  return { gaps, byCard, recomputed };
}
