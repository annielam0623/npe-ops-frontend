// G388 团车字母（components/dispatch/bus-letters.ts，纯函数）的检查：node checks/bus-letters-test.mjs
// 需要 Node 24（直接跑 .ts）。规则同后端 npe-confirmation-service app/services/dispatch.py settle_bus_letters()，
// 后端原句也照抄在这里：两边不一致就会「页面没标红、保存却被拒」。
import assert from "node:assert/strict";
import {
  checkBusLetters,
  reletteredText,
  settleBusLetters,
} from "../components/dispatch/bus-letters.ts";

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

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
