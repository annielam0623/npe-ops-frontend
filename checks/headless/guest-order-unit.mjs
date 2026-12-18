// 单元检查：Bus Manifest 没存换车时节内的临时排序（components/dispatch-manifest/guest-order.ts）。
// 团的节按 last name（Annie 12-17）；shuttle 节照旧按接客时间 → 酒店 → first name（Annie「shuttle 还是按照原来的规则」）。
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
eq("团的节：last → first → 单号，不分大小写；没有 last 的按 first（Carl）排进去；同一单两行挨着按行序", ids(sortGuests(tour, "tour")), ["CHD6#5", "CHD5#3", "CHD5#9", "CHD8#4", "CHD4#2", "CHD7#1"]);
eq("团的节：同名同姓按单号", ids(sortGuests([g("CHD2", "Lee", "A", "", "", 2), g("CHD1", "Lee", "A", "", "", 1)], "tour")), ["CHD1#1", "CHD2#2"]);

// shuttle 节
const sh = [
  g("CHD1", "Zed", "Amy", "7:00 AM", "Luxor", 1),
  g("CHD2", "Abe", "", "6:30 AM", "Excalibur", 2),
  g("CHD3", "Cole", "Bob", "6:30 AM", "Excalibur", 3),
  g("CHD4", "Ames", "Bob", "6:30 AM", "excalibur", 4),
  g("CHD5", "Ann", "Ann", "6:30 AM", "Aria", 5),
  g("CHD6", "Zz", "Zz", "12:15 PM", "Aria", 6),
];
eq("shuttle 节（outbound）：接客时间 → 酒店 → 没 first name 的排后 → first → last → 行序；不按姓", ids(sortGuests(sh, "outbound")), ["CHD5#5", "CHD4#4", "CHD3#3", "CHD2#2", "CHD1#1", "CHD6#6"]);
eq("shuttle 节（inbound）同 outbound", ids(sortGuests(sh, "inbound")), ["CHD5#5", "CHD4#4", "CHD3#3", "CHD2#2", "CHD1#1", "CHD6#6"]);
eq("没有 row_no 的按原来位置稳定", sortGuests([{ order_number: "B", last_name: "X", first_name: "Y" }, { order_number: "A", last_name: "X", first_name: "Y" }], "outbound").map((x) => x.order_number), ["B", "A"]);

console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
