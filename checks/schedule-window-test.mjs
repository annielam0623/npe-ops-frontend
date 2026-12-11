// G433 规则的起止日期 + 请假不计入最多 / 最少（preview https://claude.ai/artifact/5mPbKoDQBVH76PCBen9hpo v3 + ⑧，Annie「G433动手」）：
// 引擎（lib/schedule-engine.ts）的检查。node checks/schedule-window-test.mjs（Node 24 直接跑 .ts）。
import assert from "node:assert/strict";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

const ROOT = pathToFileURL(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).href;
register(
  "data:text/javascript," +
    encodeURIComponent(`
      export async function resolve(spec, ctx, next) {
        if (spec.startsWith("@/")) {
          const base = ${JSON.stringify(ROOT)} + spec.slice(2);
          for (const ext of [".ts", ".tsx", "/index.ts"]) {
            try { return await next(base + ext, ctx); } catch {}
          }
        }
        return next(spec, ctx);
      }`),
);

const E = await import("../lib/schedule-engine.ts");
const { findViolations, generateWeek, rulesForWeek, ruleOnDate, overCapacity, exceptionsOn, weeklyHoursLimit, weeklyTargetDays, weeklyMaxDays, coverageMinOn, fullDayLeave, creditDays, seedFromBase } = E;

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${e.message}`);
  }
}

const V = 1, L = 2, N = 3, J = 4;
const employees = [
  { id: V, name: "Veronica" },
  { id: L, name: "Lizzie" },
  { id: N, name: "Nadia" },
  { id: J, name: "Jing" },
];
const r = (id, type, params, win = {}) => ({ id, type, enabled: true, params, ...win });
const W = { from: "2026-12-16", to: "2026-12-30" }; // preview 的例子：Wed Dec 16 – Wed Dec 30
const WK1 = "2026-12-13", WK2 = "2026-12-20", WK3 = "2026-12-27";
const TIMES = [
  r("t1", "shift_times", { shift_type: "open", start: "08:00", end: "16:30" }),
  r("t2", "shift_times", { shift_type: "close", start: "13:00", end: "21:30" }),
];
const FALLBACK = { start: "08:00", end: "21:30" };
const O = (s = "08:00", e = "16:30") => ({ type: "open", start: s, end: e });
const C = () => ({ type: "close", start: "13:00", end: "21:30" });
const plan = (weekStart, by) => ({ weekStart, byEmployee: by });
const week = (...days) => { const w = new Array(7).fill(null); days.forEach(([d, s]) => (w[d] = s)); return w; };

check("ruleOnDate：含两头；没 to = 不结束；没 from = 一直", () => {
  assert.ok(!ruleOnDate(W, "2026-12-15"));
  assert.ok(ruleOnDate(W, "2026-12-16") && ruleOnDate(W, "2026-12-30"));
  assert.ok(!ruleOnDate(W, "2026-12-31"));
  assert.ok(ruleOnDate({ from: "2026-12-16" }, "2027-06-01"));
  assert.ok(ruleOnDate({}, "2020-01-01"));
});

check("rulesForWeek：数天数的规则只留整周在日期里的周（Dec 13 / 27 两周不留，Dec 20 留）；单日规则有一天在里面就留", () => {
  const dpw = r("d", "days_per_week", { mode: "exactly", n: 6 }, W);
  const cw = r("c", "cannot_work", { employee_id: L, shift_type: "close" }, W);
  assert.deepEqual([WK1, WK2, WK3].map((w) => rulesForWeek([dpw], w).length), [0, 1, 0]);
  assert.deepEqual([WK1, WK2, WK3, "2027-01-03"].map((w) => rulesForWeek([cw], w).length), [1, 1, 1, 0]);
  const nod = r("d0", "days_per_week", { mode: "exactly", n: 5 });
  assert.equal(rulesForWeek([nod], WK1).length, 1);
});

check("每 4 周：From Sun Dec 20 ⇒ 4 周全在里面的第一周是 Jan 10（Dec 20 – Jan 16）", () => {
  const m = r("m", "min_days_on_shift", { shift_type: "close", n: 4, per: "4weeks" }, { from: "2026-12-20" });
  assert.deepEqual([WK2, WK3, "2027-01-03", "2027-01-10"].map((w) => rulesForWeek([m], w).length), [0, 0, 0, 1]);
});

check("Cannot work（Dec 16 起）：Tue Dec 15 Close 不报，Wed Dec 16 Close 报", () => {
  const rules = [...TIMES, r("c", "cannot_work", { employee_id: L, shift_type: "close" }, W)];
  const a = findViolations(rules, plan(WK1, { [L]: week([2, C()]) }), null, employees);
  const b = findViolations(rules, plan(WK1, { [L]: week([3, C()]) }), null, employees);
  assert.ok(!a.some((x) => /forbids/.test(x)), JSON.stringify(a));
  assert.ok(b.some((x) => /Lizzie works close on day 3/.test(x)), JSON.stringify(b));
});

check("Cannot work 带日期：Auto-fill 在 Dec 16–19 不给 Lizzie 排 Close，Dec 13–15 照常可以", () => {
  const rules = [...TIMES, r("d", "days_per_week", { mode: "exactly", n: 5 }), r("c", "cannot_work", { employee_id: L, shift_type: "close" }, W)];
  for (const seed of [1, 2, 3, 4, 5]) {
    const res = generateWeek({ weekStart: WK1, employees, rules, previous: null, history: [], fallbackTimes: FALLBACK, seed });
    for (const d of [3, 4, 5, 6]) assert.notEqual(res.plan.byEmployee[L][d]?.type, "close", `seed ${seed} day ${d}`);
  }
});

check("Shift times（特别时期 Open 10:00–16:00，Dec 16 – 30）：固定班 Veronica Mon/Tue 照平常 08:00，Wed–Fri 10:00；写在没日期那条前面也一样", () => {
  const holiday = r("t3", "shift_times", { shift_type: "open", start: "10:00", end: "16:00" }, W);
  const fixed = r("f", "fixed_shift", { employee_id: V, days: [1, 2, 3, 4, 5], shift_type: "open" });
  for (const rules of [[...TIMES, holiday, fixed], [holiday, ...TIMES, fixed]]) {
    const res = generateWeek({ weekStart: WK1, employees: [employees[0]], rules, previous: null, history: [], fallbackTimes: FALLBACK, seed: 1 });
    const starts = res.plan.byEmployee[V].map((s) => s?.start ?? null);
    assert.deepEqual(starts, [null, "08:00", "08:00", "10:00", "10:00", "10:00", null]);
  }
});

check("Fixed shift（Dec 16 起）：Dec 13 那周只排 Wed–Fri；Mon / Tue 没排不报 should be fixed", () => {
  const rules = [...TIMES, r("f", "fixed_shift", { employee_id: V, days: [1, 2, 3, 4, 5], shift_type: "open" }, W)];
  const res = generateWeek({ weekStart: WK1, employees: [employees[0]], rules, previous: null, history: [], fallbackTimes: FALLBACK, seed: 1 });
  assert.deepEqual(res.plan.byEmployee[V].map((s) => s?.type ?? null), [null, null, null, "open", "open", "open", null]);
  assert.ok(!findViolations(rules, res.plan, null, [employees[0]]).length);
});

check("Min rest 12 h（Dec 16 – 30）：看后一班——Tue Dec 15 Close → Wed Dec 16 Open 报；Sun Dec 13 Close → Mon Dec 14 Open 不报；Wed Dec 30 → Thu Dec 31 不报", () => {
  const rules = [...TIMES, r("g", "min_rest", { hours: 12 }, W)];
  const a = findViolations(rules, plan(WK1, { [L]: week([2, C()], [3, O()]) }), null, employees);
  const b = findViolations(rules, plan(WK1, { [L]: week([0, C()], [1, O()]) }), null, employees);
  const c = findViolations(rules, plan(WK3, { [L]: week([3, C()], [4, O()]) }), null, employees);
  assert.ok(a.some((x) => /day 3: not enough rest/.test(x)), JSON.stringify(a));
  assert.ok(!b.length && !c.length, JSON.stringify([b, c]));
});

check("After a shift（Close 后第二天不能 Open，Dec 16 起）：后一班 Dec 16 报，Dec 15 不报", () => {
  const rules = [...TIMES, r("a", "after_shift", { if_worked: "close", then_cannot: "open" }, W)];
  const a = findViolations(rules, plan(WK1, { [L]: week([2, C()], [3, { type: "open", start: "23:00", end: "23:30" }]) }), null, employees);
  const b = findViolations(rules, plan(WK1, { [L]: week([1, C()], [2, { type: "open", start: "23:00", end: "23:30" }]) }), null, employees);
  assert.ok(a.some((x) => /day 3/.test(x)) && !b.length, JSON.stringify([a, b]));
});

check("Coverage（Close 至少 2 人，Dec 16 起）：Mon 0 人不报，Wed 0 人报；coverageMinOn 照日期", () => {
  const rules = [...TIMES, r("c", "coverage", { shift_type: "close", min: 2 }, W)];
  const v = findViolations(rules, plan(WK1, {}), null, employees);
  assert.ok(!v.some((x) => /^day [012]:/.test(x)) && v.some((x) => /^day 3: close has 0, needs 2/.test(x)), JSON.stringify(v));
  assert.equal(coverageMinOn(rules, 1, "close", WK1), 0);
  assert.equal(coverageMinOn(rules, 3, "close", WK1), 2);
});

check("Max per shift per day（Close 最多 1，Dec 16 起，连例外）：Mon 2 人不超，Wed 2 人超；日期外的例外不出", () => {
  const rules = [...TIMES, r("m", "max_per_shift_day", { shift_type: "close", max: 1, exceptions: [{ from: "2026-12-14", max: 3 }] }, W)];
  const over = overCapacity(rules, plan(WK1, { [L]: week([1, C()], [3, C()]), [N]: week([1, C()], [3, C()]) }), employees);
  assert.deepEqual(over.map((o) => o.day), [3]);
  assert.deepEqual(exceptionsOn(rules, "2026-12-14"), []);
});

check("Exclude from rotation（Veronica，Sat Dec 19 起）：Dec 13 那周 Sat 轮值不给她，Sun Dec 13 照轮", () => {
  const rules = [...TIMES, r("w", "weekend_rotation", { slots: [{ day: 0, shift_type: "open" }, { day: 6, shift_type: "open" }], employee_ids: [V, L], exclusive: true }), r("x", "exclude_from_rotation", { employee_id: V }, { from: "2026-12-19" })];
  let sunV = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const res = generateWeek({ weekStart: WK1, employees: employees.slice(0, 2), rules, previous: null, history: [], fallbackTimes: FALLBACK, seed });
    assert.equal(res.plan.byEmployee[V][6], null, `seed ${seed}`);
    assert.equal(res.plan.byEmployee[L][6]?.type, "open", `seed ${seed}`);
    if (res.plan.byEmployee[V][0]) sunV++;
  }
  assert.ok(sunV > 0, "Veronica never got Sunday Dec 13");
});

check("Days per week exactly 6（Dec 16 – 30）：只查 Dec 20 那整周；没日期的 exactly 5 照旧每周查", () => {
  const six = r("d", "days_per_week", { mode: "exactly", n: 6 }, W);
  const five = week([1, O()], [2, O()], [3, O()], [4, O()], [5, O()]);
  assert.ok(!findViolations([...TIMES, six], plan(WK1, { [L]: five }), null, employees).some((x) => /exactly/.test(x)));
  assert.ok(findViolations([...TIMES, six], plan(WK2, { [L]: five }), null, employees).some((x) => /Lizzie works 5 days, rule says exactly 6/.test(x)));
  assert.ok(!findViolations([...TIMES, six], plan(WK3, { [L]: five }), null, employees).some((x) => /exactly/.test(x)));
  const dated = r("t3", "shift_times", { shift_type: "open", start: "10:00", end: "16:00" }, W);
  const nod = r("d0", "days_per_week", { mode: "exactly", n: 5 });
  assert.ok(findViolations([...TIMES, dated, nod], plan(WK1, { [L]: week([1, O()], [2, O()], [3, O()], [4, O()]) }), null, employees).some((x) => /works 4 days, rule says exactly 5/.test(x)));
});

check("Weekly hours alert 40 h（Dec 16 – 30）：weeklyHoursLimit 只在 Dec 20 那周有", () => {
  const rules = [r("h", "weekly_hours_alert", { hours: 40 }, W)];
  assert.deepEqual([WK1, WK2, WK3].map((w) => weeklyHoursLimit(rules, w)), [null, 40, null]);
  assert.equal(weeklyHoursLimit(rules), 40);
});

check("没日期的规则：跟以前一样（同一个 seed 排出同一张表，带 / 不带 weekStart 都一样）", () => {
  const rules = [...TIMES, r("d", "days_per_week", { mode: "exactly", n: 5 }), r("c", "coverage", { shift_type: "close", min: 1 }), r("g", "min_rest", { hours: 12 })];
  const a = generateWeek({ weekStart: WK1, employees, rules, previous: null, history: [], fallbackTimes: FALLBACK, seed: 9 });
  const b = generateWeek({ weekStart: WK2, employees, rules, previous: null, history: [], fallbackTimes: FALLBACK, seed: 9 });
  assert.deepEqual(a.plan.byEmployee, b.plan.byEmployee);
});

// ── ⑧ 请假：一律不计入最多和最少的限制 ──
const EX5 = [...TIMES, r("d", "days_per_week", { mode: "exactly", n: 5 })];
const LV = { [L]: [1, 2] }; // Mon、Tue 整天 PTO
check("⑧ exactly 5 + 已批 Mon、Tue 整天假：上 3 天不报；上 2 天报「rule says exactly 3」；上 5 天（Wed–Sun）不报（上限只数班）", () => {
  const three = week([3, O()], [4, O()], [5, O()]);
  const two = week([3, O()], [4, O()]);
  const fiveW = week([0, O()], [3, O()], [4, O()], [5, O()], [6, O()]);
  assert.ok(!findViolations(EX5, plan(WK1, { [L]: three }), null, employees, LV).some((x) => /Lizzie works/.test(x)));
  assert.ok(findViolations(EX5, plan(WK1, { [L]: two }), null, employees, LV).some((x) => /Lizzie works 2 days, rule says exactly 3/.test(x)));
  assert.ok(!findViolations(EX5, plan(WK1, { [L]: fiveW }), null, employees, LV).some((x) => /Lizzie works/.test(x)));
  assert.ok(findViolations(EX5, plan(WK1, { [L]: week([0, O()], [1, O()], [3, O()], [4, O()], [5, O()], [6, O()]) }), null, employees, LV).some((x) => /Lizzie works 6 days, rule says exactly 5/.test(x)));
});

check("⑧ at most 5 + 2 天假：上 5 天不报（以前会报 at most 3）", () => {
  const rules = [...TIMES, r("d", "days_per_week", { mode: "max", n: 5 })];
  const five = week([0, O()], [3, O()], [4, O()], [5, O()], [6, O()]);
  assert.ok(!findViolations(rules, plan(WK1, { [L]: five }), null, employees, LV).some((x) => /Lizzie works/.test(x)));
  assert.equal(weeklyMaxDays(rules, L, WK1), 5);
});

check("⑧ 请假那天也有班：只算一次（4 天班含 Mon + Mon 假 ⇒ 还差 1 天，报 exactly 5）", () => {
  const four = week([1, O()], [3, O()], [4, O()], [5, O()]);
  assert.ok(findViolations(EX5, plan(WK1, { [L]: four }), null, employees, { [L]: [1] }).some((x) => /Lizzie works 4 days, rule says exactly 5/.test(x)));
});

check("⑧ Auto-fill：请假那天不排；exactly 5 + 2 天假 ⇒ 排 3 天，不报", () => {
  for (const seed of [1, 2, 3]) {
    const res = generateWeek({ weekStart: WK1, employees, rules: EX5, previous: null, history: [], fallbackTimes: FALLBACK, seed, leave: LV });
    assert.ok(!res.plan.byEmployee[L][1] && !res.plan.byEmployee[L][2]);
    assert.equal(res.plan.byEmployee[L].filter(Boolean).length, 3);
    assert.ok(!res.problems.some((p) => /Lizzie/.test(p.message)), JSON.stringify(res.problems));
  }
});

check("⑧ Minimum days on a shift（每周至少 2 天 Close）：Sat Close + Mon 整天假 ⇒ 够 2，不报；没有假 ⇒ 报 only 1", () => {
  const rules = [...TIMES, r("m", "min_days_on_shift", { employee_ids: [L], shift_type: "close", n: 2, per: "week" })];
  const locked = plan(WK1, { [L]: week([6, C()]) });
  const base = { weekStart: WK1, employees: [employees[1]], rules, previous: null, history: [], fallbackTimes: FALLBACK, seed: 1, locked };
  assert.ok(!generateWeek({ ...base, leave: { [L]: [1] } }).problems.some((p) => /Lizzie: only/.test(p.message)));
  assert.ok(generateWeek(base).problems.some((p) => /Lizzie: only 1 close day\(s\)/.test(p.message)));
});

check("⑧ 每 4 周至少 4 天 Close：前 3 周的整天假（WeekPlan.credit）也算", () => {
  const rules = [...TIMES, r("m", "min_days_on_shift", { employee_ids: [L], shift_type: "close", n: 4, per: "4weeks" })];
  const locked = plan(WK3, { [L]: week([6, C()]) });
  const h = (ws, credit) => ({ weekStart: ws, byEmployee: { [L]: week([6, C()]) }, ...(credit ? { credit } : {}) });
  const base = { weekStart: WK3, employees: [employees[1]], rules, previous: h(WK2), history: [h("2026-12-06"), h(WK1)], fallbackTimes: FALLBACK, seed: 1, locked };
  assert.ok(!generateWeek(base).problems.some((p) => /Lizzie: only/.test(p.message)));
  const short = { ...base, history: [h("2026-12-06"), { weekStart: WK1, byEmployee: { [L]: week() } }] };
  assert.ok(generateWeek(short).problems.some((p) => /Lizzie: only 3 close/.test(p.message)), JSON.stringify(generateWeek(short).problems));
  const credited = { ...base, history: [h("2026-12-06"), { weekStart: WK1, byEmployee: { [L]: week() }, credit: { [L]: [2] } }] };
  assert.ok(!generateWeek(credited).problems.some((p) => /Lizzie: only/.test(p.message)), JSON.stringify(generateWeek(credited).problems));
});

check("⑧ fullDayLeave：按小时的请假（有 start / end）不算请假天；周外的不算", () => {
  const out = fullDayLeave(WK1, [
    { employee_id: L, date: "2026-12-14", start_time: null, end_time: null },
    { employee_id: L, date: "2026-12-15", start_time: "10:00", end_time: "14:00" },
    { employee_id: N, date: "2026-12-21" },
  ]);
  assert.deepEqual(out, { [L]: [1] });
});

check("⑧ creditDays：整天假 ∪ 没上班的公司假日；假日上了班不算", () => {
  const p = plan(WK2, { [L]: week([5, C()]), [N]: week() });
  assert.deepEqual(creditDays(p, { [N]: [1] }, [5]), { [N]: [1, 5] });
});

check("⑧ weeklyTargetDays（Analysis）照旧扣假；weeklyMaxDays 不扣", () => {
  assert.equal(weeklyTargetDays(EX5, L, 2, 0, WK1), 3);
  assert.equal(weeklyMaxDays(EX5, L, WK1), 5);
});

check("⑧ 按基础周排（seedFromBase）：请假那天不照抄，带日期的 Cannot work 只在日期里去掉", () => {
  const rules = [...TIMES, r("c", "cannot_work", { employee_id: L, shift_type: "close" }, W)];
  const baseP = plan("2026-12-06", { [L]: week([0, C()], [1, C()], [2, C()], [3, C()], [4, C()]) });
  const { seed, dropped } = seedFromBase({ rules, base: baseP, weekStart: WK1, previous: null, employees: [employees[1]], leave: { [L]: [1] } });
  assert.deepEqual(seed.byEmployee[L].map((s) => s?.type ?? null), ["close", null, "close", null, null, null, null]);
  assert.deepEqual(dropped.map((x) => `${x.day}:${x.reason}`), ["1:On leave", "3:Cannot work", "4:Cannot work"]);
});

console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
