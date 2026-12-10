// 12-10 Auto-fill 跳过公司假日（preview https://claude.ai/artifact/AUCKZVMdktVaMTDnqJy3qZ ，Annie「假日跳过动手」）：
// 引擎（lib/schedule-engine.ts）+ 每周三自动往下排（components/hr/schedule-overview/auto-roll.ts planRoll）的检查。
// node checks/schedule-holiday-test.mjs（Node 24 直接跑 .ts；「@/」由下面的 resolve hook 指到仓库根目录）。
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

const {
  findViolations,
  generateWeek,
  holidayWeekdays,
  seedFromBase,
  weeklyTargetDays,
} = await import("../lib/schedule-engine.ts");
const { planRoll } = await import("../components/hr/schedule-overview/auto-roll.ts");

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

const V = 1, L = 2, N = 3, J = 4, A = 5;
const employees = [
  { id: V, name: "Veronica" },
  { id: L, name: "Lizzie" },
  { id: N, name: "Nadia" },
  { id: J, name: "Jing" },
  { id: A, name: "Anita" },
];
const r = (id, type, params, enabled = true) => ({ id, type, enabled, params });
const rules = () => [
  r("t1", "shift_times", { shift_type: "open", start: "08:00", end: "16:30" }),
  r("t2", "shift_times", { shift_type: "mid", start: "10:00", end: "18:30" }),
  r("t3", "shift_times", { shift_type: "close", start: "13:00", end: "21:30" }),
  r("f1", "fixed_shift", { employee_id: V, days: [1, 2, 3, 4, 5], shift_type: "mid" }),
  r("d1", "days_per_week", { mode: "exactly", n: 5 }),
  r("g1", "min_rest", { hours: 12 }),
  r("c1", "coverage", { shift_type: "open", min: 1 }),
  r("c2", "coverage", { shift_type: "close", min: 1 }),
];
const FALLBACK = { start: "08:00", end: "21:30" };
const XMAS_WEEK = "2026-12-20"; // 周日；Fri 12/25 = day 5
const FRI = 5;
const worked = (plan, id) => plan.byEmployee[id].filter(Boolean).length;
const gen = (extra = {}) =>
  generateWeek({ weekStart: XMAS_WEEK, employees, rules: rules(), previous: null, history: [], fallbackTimes: FALLBACK, seed: 7, ...extra });

check("holidayWeekdays：holidays[] 的日期 → 这一周的星期几；挪过的 7/4（周六）⇒ Fri Jul 3 = 5；不在这周的不算", () => {
  assert.deepEqual(holidayWeekdays(XMAS_WEEK, ["2026-12-25"]), [5]);
  assert.deepEqual(holidayWeekdays("2026-06-28", ["2026-07-03"]), [5]);
  assert.deepEqual(holidayWeekdays(XMAS_WEEK, ["2026-11-26", "2027-01-01"]), []);
});

check("照 Rules 排：12/25 谁都没班；固定班 Veronica（Mon–Fri Mid）那天也让路", () => {
  const res = gen({ holidays: [FRI] });
  for (const e of employees) assert.equal(res.plan.byEmployee[e.id][FRI], null, e.name);
  assert.ok(!res.shifts.some((s) => s.date === "2026-12-25"));
  assert.deepEqual(res.plan.byEmployee[V].map((s) => s?.type ?? null), [null, "mid", "mid", "mid", "mid", null, null]);
});

check("假日算这周的一天：exactly 5 ⇒ 每人 4 天 + 假日；预览不报 exactly、不报 12/25 Coverage", () => {
  const res = gen({ holidays: [FRI] });
  for (const e of employees) assert.equal(worked(res.plan, e.id), 4, e.name);
  assert.ok(!res.problems.some((p) => p.date === "2026-12-25" || /2026-12-25|exactly/.test(p.message)), JSON.stringify(res.problems));
  const v = findViolations(rules(), res.plan, null, employees, undefined, [FRI]);
  assert.ok(!v.some((x) => /exactly|day 5|fixed/.test(x)), JSON.stringify(v));
});

check("findViolations：4 天 + 假日不报 exactly；同一张表不传假日 ⇒ 照报 works 4 days（说明是假日在起作用）", () => {
  const res = gen({ holidays: [FRI] });
  const without = findViolations(rules(), res.plan, null, employees);
  assert.ok(without.some((x) => /works 4 days, rule says exactly 5/.test(x)), JSON.stringify(without));
  assert.ok(without.some((x) => /day 5: open has 0/.test(x)));
  const withHol = findViolations(rules(), res.plan, null, employees, undefined, [FRI]);
  assert.ok(!withHol.some((x) => /exactly|day 5/.test(x)), JSON.stringify(withHol));
});

check("weeklyTargetDays（Analysis 表的每周天数）：假日没班 −1，Leave 照旧另扣", () => {
  assert.equal(weeklyTargetDays(rules(), L), 5);
  assert.equal(weeklyTargetDays(rules(), L, 0, 1), 4);
  assert.equal(weeklyTargetDays(rules(), L, 1, 1), 3);
});

check("Add to them：已经排在假日的班照留（Lizzie 12/25 Close）；她那周算上假日的班共 5 天（上了假日就不再扣一天），别人 4 天", () => {
  const locked = { weekStart: XMAS_WEEK, byEmployee: { [L]: [null, null, null, null, null, { type: "close", start: "13:00", end: "21:30" }, null] } };
  const res = gen({ holidays: [FRI], locked });
  assert.equal(res.plan.byEmployee[L][FRI]?.type, "close");
  assert.equal(worked(res.plan, L), 5);
  for (const e of employees.filter((x) => x.id !== L)) {
    assert.equal(res.plan.byEmployee[e.id][FRI], null, e.name);
    assert.equal(worked(res.plan, e.id), 4, e.name);
  }
});

check("Replace（locked = null）：假日那天空着（同上一条不带 locked）", () => {
  const res = gen({ holidays: [FRI], locked: null });
  assert.ok(employees.every((e) => !res.plan.byEmployee[e.id][FRI]));
});

check("假日那天有 Leave：不算两次（Leave 只算别的日子）⇒ 照样 4 天", () => {
  const res = gen({ holidays: [FRI], leave: { [N]: [FRI] } });
  assert.equal(worked(res.plan, N), 4);
  assert.equal(res.plan.byEmployee[N][FRI], null);
});

check("Reservation（holidays [] / 不传）：跟改之前一模一样（同一个 seed 排出同一张表），12/25 照排", () => {
  const a = gen();
  const b = gen({ holidays: [] });
  assert.deepEqual(a.plan, b.plan);
  assert.deepEqual(a.problems, b.problems);
  assert.ok(employees.some((e) => a.plan.byEmployee[e.id][FRI]));
  assert.equal(worked(a.plan, L), 5);
});

check("周末轮值的位置落在假日：不排、不报 nobody can take", () => {
  const rs = [...rules(), r("w1", "weekend_rotation", { slots: [{ day: 6, shift_type: "open" }, { day: 0, shift_type: "open" }], employee_ids: [L, N, J, A] })];
  const res = generateWeek({ weekStart: XMAS_WEEK, employees, rules: rs, previous: null, history: [], fallbackTimes: FALLBACK, seed: 3, holidays: [6] });
  assert.ok(employees.every((e) => !res.plan.byEmployee[e.id][6]));
  assert.ok(!res.problems.some((p) => /Weekend rotation/.test(p.message)), JSON.stringify(res.problems));
});

const base = () => ({
  weekStart: "2026-12-13",
  byEmployee: Object.fromEntries(
    employees.map((e) => [e.id, [null, ...Array(5).fill({ type: e.id === V ? "mid" : "open", start: "08:00", end: "16:30" }), null]]),
  ),
});

check("按基础周排（seedFromBase）：基础周 12/25 那天的班不照抄、也不进 dropped（预览不加琥珀框）；目标天数扣掉假日", () => {
  const { seed, dropped } = seedFromBase({ rules: rules(), base: base(), weekStart: XMAS_WEEK, previous: null, employees, holidays: [FRI] });
  assert.ok(employees.every((e) => !seed.byEmployee[e.id][FRI]));
  assert.ok(!dropped.some((d) => d.day === FRI), JSON.stringify(dropped));
  assert.ok(!dropped.some((d) => d.reason === "Days per week"), JSON.stringify(dropped));
  for (const e of employees) assert.equal(worked(seed, e.id), 4, e.name);
});

check("按基础周排：这一周已有的假日班（existing）照留，那人不扣假日天", () => {
  const existing = { weekStart: XMAS_WEEK, byEmployee: { [J]: [null, null, null, null, null, { type: "close", start: "13:00", end: "21:30" }, null] } };
  const { seed } = seedFromBase({ rules: rules(), base: base(), weekStart: XMAS_WEEK, previous: null, employees, existing, holidays: [FRI] });
  assert.equal(seed.byEmployee[J][FRI]?.type, "close");
  assert.equal(worked(seed, J), 5);
});

check("按基础周排：不传假日 ⇒ 照旧整周照抄（12/25 有班）", () => {
  const { seed } = seedFromBase({ rules: rules(), base: base(), weekStart: XMAS_WEEK, previous: null, employees });
  assert.ok(employees.every((e) => seed.byEmployee[e.id][FRI]));
});

// ── 每周三自动往下排（planRoll）：空草稿周按上一周 + Rules 排，假日那天不排。
const settings = {
  work_window: { start_time: "08:00", end_time: "21:30" },
  shift_types: [
    { key: "open", label: "Open", default_start_time: "08:00", default_end_time: "16:30" },
    { key: "mid", label: "Mid", default_start_time: "10:00", default_end_time: "18:30" },
    { key: "close", label: "Close", default_start_time: "13:00", default_end_time: "21:30" },
  ],
};
const emps = employees.map((e) => ({ ...e, is_active: true }));
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const prevWeek = {
  week_start: "2026-12-13", status: "published", version: "v1", time_off: [], holidays: [],
  slots: employees.flatMap((e) => [1, 2, 3, 4, 5].map((d, k) => ({
    id: e.id * 10 + k, employee_id: e.id, date: addDays("2026-12-13", d),
    shift_type: e.id === V ? "mid" : d % 2 ? "open" : "close",
    start_time: e.id === V ? "10:00" : d % 2 ? "08:00" : "13:00", end_time: e.id === V ? "18:30" : d % 2 ? "16:30" : "21:30",
  }))),
};
const emptyWeek = (ws, holidays) => ({ week_start: ws, status: "draft", version: null, slots: [], time_off: [], holidays });
const roll = (hol) =>
  planRoll({
    history: [prevWeek],
    targets: [emptyWeek(XMAS_WEEK, hol), emptyWeek("2026-12-27", []), emptyWeek("2027-01-03", []), emptyWeek("2027-01-10", [])],
    employees: emps, rules: rules(), settings, seed: 1,
  });

check("每周三自动往下排（planRoll）：Admin（holidays 有 12/25）⇒ 12/25 不建班，每人 4 天；Veronica 固定班那天也不排", () => {
  const w = roll([{ date: "2026-12-25", name: "Christmas", actual_date: "2026-12-25" }])[0];
  assert.ok(w.todo);
  assert.ok(!w.create.some((s) => s.date === "2026-12-25"), JSON.stringify(w.create.filter((s) => s.date === "2026-12-25")));
  for (const e of employees) assert.equal(w.create.filter((s) => s.employeeId === e.id).length, 4, e.name);
});

check("planRoll：Reservation（holidays []）⇒ 照旧，12/25 有班、每人 5 天", () => {
  const w = roll([])[0];
  assert.ok(w.create.some((s) => s.date === "2026-12-25"));
  for (const e of employees) assert.equal(w.create.filter((s) => s.employeeId === e.id).length, 5, e.name);
});

console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
