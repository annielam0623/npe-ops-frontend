// 单元检查：Forecast 剩余座位估算（components/forecast/canyon.ts 的 canyonCell）。
// node checks/headless/fc-canyon-unit.mjs
// Annie 2026-12-24「超卖就显示负数，我们需要如实反映才能让staff在一个地方能看到各种状况」：
// 估算 = min(A0 −（现在销售 − S0）, 总容量)，不夹 0；≤ 0 红（full）。同后端 app/services/canyon_estimate.py estimate()。
// 同日「把no data改成Cap」：days[].cap true ⇒ Cap；顺序 Not synced → Cap → No data → 估算；没有 cap 字段当 false。
import { canyonCell } from "../../components/forecast/canyon.ts";

const DATE = "2026-12-26";
const LOW_MAX = 5;

function cell({ a0, s0, soldNow, seats, cap, pulledAt = "2026-12-24T13:00:00+00:00" }) {
  const snapshot = { window_days: 60, as_of: "2026-12-24T13:00:00+00:00", never_synced: false, low_max: LOW_MAX, products: [] };
  const product = {
    product_code: "PUJ6G5",
    name: "ZZ Test BZ",
    session_time: "05:15",
    forecast_row: { manifest_id: 1, section: "", row_label: "BZ" },
    // cap 不传 ⇒ 没有这个字段（旧后端）。
    days: [{ date: DATE, seats_available_at_pull: a0, seats, sold_at_pull: s0, pulled_at: pulledAt, ...(cap === undefined ? {} : { cap }) }],
  };
  const block = { manifest_id: 1, section: "", rows: [{ label: "BZ", kind: "tour", values: [soldNow] }] };
  const data = { days: [DATE] };
  return canyonCell(snapshot, product, block, data, 0);
}

const cases = [
  ["A0 -17、S0 37、现在 37、容量 20 ⇒ -17 红", { a0: -17, s0: 37, soldNow: 37, seats: 20 }, { kind: "seats", value: -17, level: "full" }],
  ["A0 -3、S0 23、现在 23、容量 20 ⇒ -3 红", { a0: -3, s0: 23, soldNow: 23, seats: 20 }, { kind: "seats", value: -3, level: "full" }],
  ["A0 3、S0 40、现在 45 ⇒ -2 红（不夹 0）", { a0: 3, s0: 40, soldNow: 45, seats: null }, { kind: "seats", value: -2, level: "full" }],
  ["估算正好 0 ⇒ 0 红", { a0: 2, s0: 10, soldNow: 12, seats: 30 }, { kind: "seats", value: 0, level: "full" }],
  ["1–low_max ⇒ 黄", { a0: 6, s0: 10, soldNow: 12, seats: 30 }, { kind: "seats", value: 4, level: "low" }],
  ["取消让估算大过容量 ⇒ 封顶在容量", { a0: 10, s0: 20, soldNow: 14, seats: 14 }, { kind: "seats", value: 14, level: "normal" }],
  ["cap true（Rezdy 容量被人调成 0，数字都是 null）⇒ Cap", { a0: null, s0: null, soldNow: 37, seats: null, cap: true }, { kind: "cap" }],
  ["cap false + 数字 null（Rezdy 那天没场次）⇒ No data", { a0: null, s0: null, soldNow: 23, seats: null, cap: false }, { kind: "nodata" }],
  ["还没拉过 ⇒ Not synced（cap true 也是 Not synced 优先）", { a0: null, s0: null, soldNow: 23, seats: null, cap: true, pulledAt: null }, { kind: "unsynced" }],
  ["没有 cap 字段（旧后端）+ 数字 null ⇒ No data", { a0: null, s0: 23, soldNow: 23, seats: 20 }, { kind: "nodata" }],
  ["cap false + 有数字 ⇒ 照常估算", { a0: -3, s0: 23, soldNow: 23, seats: 20, cap: false }, { kind: "seats", value: -3, level: "full" }],
];
let bad = 0;
for (const [name, input, want] of cases) {
  const got = cell(input);
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  → ${JSON.stringify(got)}`}`);
}
console.log(`\n${cases.length - bad}/${cases.length} passed`);
process.exit(bad ? 1 : 0);
