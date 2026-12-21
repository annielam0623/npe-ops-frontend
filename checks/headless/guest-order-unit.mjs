// 单元检查：Bus Manifest 没存换车时节内的临时排序（components/dispatch-manifest/guest-order.ts）。
// 12-21 起团的节和 shuttle 节同一个顺序：接客时间 → 酒店 → first name（没有的排后）→ last name → 行序
// （Annie「恢复以前的按照pick up time和酒店名字排列，然后颜色区分酒店」，取代 12-18 团的节按 last name）。
// node checks/headless/guest-order-unit.mjs
import { sortGuests } from "../../components/dispatch-manifest/guest-order.ts";

let bad = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`);
};
const g = (order_number, last_name, first_name, pickup_time, pickup_location, row_no) => ({ order_number, last_name, first_name, pickup_time, pickup_location, row_no });
const ids = (gs) => gs.map((x) => `${x.order_number}#${x.row_no}`);

// 团的节
const tour = [
  g("CHD7", "Zhou", "Eva", "6:20 AM", "Luxor", 1),
  g("CHD4", "wong", "Amy", "6:45 AM", "Bellagio", 2),
  g("CHD5", "Adams", "Ben", "6:45 AM", "Caesars", 3),
  g("CHD8", "", "Carl", "6:00 AM", "Aria", 4),
  g("CHD6", "Adams", "Al", "7:00 AM", "Luxor", 5),
  g("CHD5", "Adams", "Ben", "4:00 PM", "Page", 9),
];
eq("团的节：接客时间 → 酒店（同 6:45 Bellagio 在 Caesars 前）；不按姓；同一单的回程（4:00 PM）按自己的时间排", ids(sortGuests(tour)), ["CHD8#4", "CHD7#1", "CHD4#2", "CHD5#3", "CHD6#5", "CHD5#9"]);
eq("团的节：同时间同酒店 ⇒ 没 first name 的排后、first → last 不分大小写、再按行序", ids(sortGuests([g("CHD1", "Zed", "", "6:30 AM", "Aria", 1), g("CHD2", "b", "Bob", "6:30 AM", "aria", 2), g("CHD3", "A", "bob", "6:30 AM", "Aria", 3), g("CHD4", "A", "Bob", "6:30 AM", "Aria", 4)])), ["CHD3#3", "CHD4#4", "CHD2#2", "CHD1#1"]);

// shuttle 节
const sh = [
  g("CHD1", "Zed", "Amy", "7:00 AM", "Luxor", 1),
  g("CHD2", "Abe", "", "6:30 AM", "Excalibur", 2),
  g("CHD3", "Cole", "Bob", "6:30 AM", "Excalibur", 3),
  g("CHD4", "Ames", "Bob", "6:30 AM", "excalibur", 4),
  g("CHD5", "Ann", "Ann", "6:30 AM", "Aria", 5),
  g("CHD6", "Zz", "Zz", "12:15 PM", "Aria", 6),
];
eq("shuttle 节（outbound）：接客时间 → 酒店 → 没 first name 的排后 → first → last → 行序；不按姓", ids(sortGuests(sh)), ["CHD5#5", "CHD4#4", "CHD3#3", "CHD2#2", "CHD1#1", "CHD6#6"]);
eq("没有 row_no 的按原来位置稳定", sortGuests([{ order_number: "B", last_name: "X", first_name: "Y" }, { order_number: "A", last_name: "X", first_name: "Y" }]).map((x) => x.order_number), ["B", "A"]);

console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
