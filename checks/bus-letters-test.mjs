// G388 团车字母（components/dispatch/bus-letters.ts，纯函数）的检查：node checks/bus-letters-test.mjs
// 需要 Node 24（直接跑 .ts）。规则同后端 npe-confirmation-service app/services/dispatch.py settle_bus_letters()，
// 后端原句也照抄在这里：两边不一致就会「页面没标红、保存却被拒」。
import assert from "node:assert/strict";
import {
  checkBusLetters,
  reletteredText,
  settleBusLetters,
} from "../components/dispatch/bus-letters.ts";
import {
  busLetterProblem,
  byBusLetter,
  compareBusLetters,
  normBusLetter,
} from "../lib/bus-letter.ts";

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

const SHIFT = "bus_tour";
const LABELS = ["A", "B", "C", "D"];
const names = { 7: "West Rim", 8: "Antelope" };
const name = (mid) => names[mid];
const bus = (mid, label, farm_out = false) => ({
  shift: SHIFT,
  manifest_id: mid,
  bus_label: label,
  farm_out,
});

check("1 台我们的车：不用字母，不标", () => {
  const r = checkBusLetters([bus(7, null)], SHIFT, LABELS, name);
  assert.equal(r.rows.size, 0);
  assert.equal(r.tours.length, 0);
});

check("1 台我们的车 + 1 台 Farm out（都没字母）：Farm out 不算台数，不标", () => {
  const r = checkBusLetters(
    [bus(7, null), bus(7, null, true)],
    SHIFT,
    LABELS,
    name,
  );
  assert.equal(r.rows.size, 0);
});

check("2 台我们的车、一台没字母：只标没字母那台，后端原句", () => {
  const r = checkBusLetters(
    [bus(7, "A"), bus(7, null), bus(7, "A", true)],
    SHIFT,
    LABELS,
    name,
  );
  assert.deepEqual([...r.rows.keys()], [1]);
  assert.equal(
    r.tours[0].sentence,
    "West Rim has 2 buses: give each one a bus letter (A, B) before saving.",
  );
  assert.equal(
    r.rows.get(1).card,
    "Pick a bus letter. This tour has 2 of our buses, so each needs its own letter.",
  );
  assert.equal(r.tours[0].idx, 1);
});

check("3 台我们的车：括号里列 A, B, C", () => {
  const r = checkBusLetters(
    [bus(7, null), bus(7, null), bus(7, null)],
    SHIFT,
    LABELS,
    name,
  );
  assert.equal(r.rows.size, 3);
  assert.match(r.tours[0].sentence, /has 3 buses: .*\(A, B, C\)/);
});

check("字母重复：两台都标，后端原句", () => {
  const r = checkBusLetters(
    [bus(8, "A"), bus(8, "A")],
    SHIFT,
    LABELS,
    name,
  );
  assert.deepEqual([...r.rows.keys()].sort(), [0, 1]);
  assert.equal(
    r.tours[0].sentence,
    "Antelope: two buses both have letter A. Give each bus a different letter.",
  );
  assert.equal(r.rows.get(0).card, "Another bus also has letter A.");
});

check("Farm out 字母跟我们的车撞了：不标我们的车，Farm out 卡出说明", () => {
  const r = checkBusLetters(
    [bus(7, "A"), bus(7, "A", true)],
    SHIFT,
    LABELS,
    name,
  );
  assert.equal(r.rows.size, 0);
  assert.ok(r.farmNotes.has(1));
});

check("没团名：同后端写 This tour；别的班次不管", () => {
  const r = checkBusLetters(
    [bus(99, null), bus(99, null), { ...bus(99, null), shift: "relay" }],
    SHIFT,
    LABELS,
    name,
  );
  assert.match(r.tours[0].sentence, /^This tour has 2 buses/);
  assert.equal(r.rows.size, 2);
});

check("settle：Farm out 撞 A ⇒ 换最小空字母 B（同后端）", () => {
  const rows = [bus(7, "A"), bus(7, "A", true)];
  const out = settleBusLetters(rows, SHIFT, LABELS);
  assert.equal(out[0].bus_label, "A");
  assert.equal(out[1].bus_label, "B");
});

check("settle：1 台我们的车没字母 + Farm out 是 A ⇒ 我们的车拿 B", () => {
  const out = settleBusLetters(
    [bus(7, null), bus(7, "A", true)],
    SHIFT,
    LABELS,
  );
  assert.equal(out[0].bus_label, "B");
  assert.equal(out[1].bus_label, "A");
});

check("settle：没字母的 Farm out（草稿）不动；没变时原样返回同一个数组", () => {
  const rows = [bus(7, "A"), bus(7, "B"), bus(7, null, true)];
  assert.equal(settleBusLetters(rows, SHIFT, LABELS), rows);
});

check("settle：两台 Farm out 都撞 ⇒ 依次拿 B、C", () => {
  const out = settleBusLetters(
    [bus(7, "A"), bus(7, "A", true), bus(7, "A", true)],
    SHIFT,
    LABELS,
  );
  assert.deepEqual(
    out.map((r) => r.bus_label),
    ["A", "B", "C"],
  );
});

check("Saved 旁那句：一个团照 preview 原句；几个团前面加团名", () => {
  assert.equal(
    reletteredText([{ tour: "West Rim", from: "A", to: "C" }]),
    "Farm out car moved to Bus C (Bus A is taken by our bus).",
  );
  assert.equal(
    reletteredText([
      { tour: "West Rim", from: "A", to: "B" },
      { tour: "Antelope", from: "B", to: "C" },
    ]),
    "West Rim: farm out car moved to Bus B (Bus A is taken by our bus). Antelope: farm out car moved to Bus C (Bus B is taken by our bus).",
  );
  assert.equal(reletteredText(undefined), "");
});

// G485（Annie 2026-12-26）：手填的 bus letter；后端 bus_labels.py 不分大小写比重复、Farm out 只换成下拉字母。
check('G485 手填重复（大小写不同）：「Blue Coach」和「blue coach」算同一个，后端原句用第一台的写法', () => {
  const r = checkBusLetters([bus(7, 'Blue Coach'), bus(7, 'blue coach')], SHIFT, LABELS, name);
  assert.deepEqual([...r.rows.keys()], [0, 1]);
  assert.equal(r.tours[0].sentence, 'West Rim: two buses both have letter Blue Coach. Give each bus a different letter.');
});
check('G485 手填不同的字母：不标', () => {
  const r = checkBusLetters([bus(7, 'Blue Coach'), bus(7, 'VIP'), bus(7, 'A')], SHIFT, LABELS, name);
  assert.equal(r.rows.size, 0);
});
check('G485 Farm out 撞手填字母（不分大小写）：说明照出；存后换成第一个空的下拉字母，不会换成手填的', () => {
  const rows = [bus(7, 'VIP'), bus(7, 'A'), bus(7, 'vip', true)];
  const r = checkBusLetters(rows, SHIFT, LABELS, name);
  assert.ok(r.farmNotes.has(2));
  const next = settleBusLetters(rows, SHIFT, LABELS);
  assert.equal(next[2].bus_label, 'B');
});

check('G485 规整同后端：去头尾空格、连续空白变一个、不改大小写；单个 a–g 变大写；空 = null', () => {
  assert.equal(normBusLetter('  Blue \t  Coach\n'), 'Blue Coach');
  assert.equal(normBusLetter('f'), 'F');
  assert.equal(normBusLetter('h'), 'h');
  assert.equal(normBusLetter('vip'), 'vip');
  assert.equal(normBusLetter('   '), null);
});
check('G485 能不能存：40 字可以、41 字不行、控制字符不行', () => {
  assert.equal(busLetterProblem('x'.repeat(40)), null);
  assert.equal(busLetterProblem('x'.repeat(41)), 'Bus letter is too long (40 characters max).');
  assert.equal(busLetterProblem('A\u0007'), 'The bus letter has a character that cannot be shown. Type it again.');
});
check('G485 排序：A–G 按顺序 → 手填 A–Z 不分大小写 → 没字母（Blue 不在 B、C 中间）', () => {
  const l = ['vip', null, 'C', 'Blue', 'G', 'A', 'alpha', 'B'];
  assert.deepEqual([...l].sort((a, b) => compareBusLetters(a, b)), ['A', 'B', 'C', 'G', 'alpha', 'Blue', 'vip', null]);
});
check('G485 设置里的字母键不分大小写取（后端存成大写）', () => {
  assert.equal(byBusLetter({ 'BLUE COACH': '#fff' }, 'Blue Coach'), '#fff');
  assert.equal(byBusLetter({ A: 'x' }, 'A'), 'x');
  assert.equal(byBusLetter({ A: 'x' }, 'B'), undefined);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
