// 单元检查：客人名字 Last / First（lib/guest-name.ts，Annie 2026-12-18「last name在前first name在后」）。node checks/headless/guest-name-unit.mjs
import { firstNameOf, guestNameOf, lastFirst, nameMatches } from "../../lib/guest-name.ts";

let bad = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`);
};

eq("lastFirst 两边都有", lastFirst("Smith", "John"), "Smith / John");
eq("lastFirst 只有 last", lastFirst("Smith", ""), "Smith");
eq("lastFirst 只有 first（去空格）", lastFirst(null, "  John "), "John");
eq("lastFirst 都空", lastFirst("", undefined), "");
eq("guestNameOf 用后端 guest_name", guestNameOf({ guest_name: "Smith / John", last_name: "X", first_name: "Y" }), "Smith / John");
eq("guestNameOf 旧后端自己拼", guestNameOf({ last_name: "Smith", first_name: "John" }), "Smith / John");
eq("guestNameOf 都空", guestNameOf({ guest_name: "", last_name: "", first_name: "" }), "(no name)");
eq("firstNameOf 新格式取 / 后面", firstNameOf("Smith / Mary Ann"), "Mary Ann");
eq("firstNameOf 旧格式取第一个词", firstNameOf("John Smith"), "John");
eq("firstNameOf 只有一边", firstNameOf("Smith"), "Smith");
eq("firstNameOf 空", firstNameOf(""), "");
eq("nameMatches john smith ⇒ Smith / John", nameMatches("Smith / John", "john smith"), true);
eq("nameMatches smith / john", nameMatches("Smith / John", "smith / john"), true);
eq("nameMatches 单词包含", nameMatches("Smith / John", "smi"), true);
eq("nameMatches 一段对不上", nameMatches("Smith / John", "john doe"), false);

console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
