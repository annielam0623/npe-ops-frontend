// 单元检查：群发短信里 White Label 的 7 个 {operator_*} 占位符放行（lib/sms-limit.ts；后端 sms.SMS_PLACEHOLDERS / operator_profile.PLACEHOLDERS）。
// node checks/headless/operator-placeholders-unit.mjs
import {
  OPERATOR_SAMPLE,
  badCharCount,
  broadcastSmsText,
  fillOperatorSample,
  smsBadChars,
  smsVerdict,
} from "../../lib/sms-limit.ts";

let bad = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`);
};

const SEVEN = ["{operator_name}", "{operator_brand}", "{operator_short}", "{operator_phone}", "{operator_phone_intl}", "{operator_email}", "{operator_website}"];
eq("7 个占位符，名字同后端", Object.keys(OPERATOR_SAMPLE), SEVEN);
const all = `Hi from ${SEVEN.join(" ")} on {tour_date}, {first_name}.`;
eq("群发（placeholders=true）：7 个都不算坏字", smsBadChars(all, true), []);
eq("群发：坏字数 0", badCharCount(all, true), 0);
eq("对话框回复（placeholders=false）：照旧算坏字 { }", smsBadChars("{operator_name}", false), ["{", "}"]);
eq("只认一模一样的：{operator_nam} 的 { } 照算坏字", smsBadChars("{operator_nam}", true), ["{", "}"]);
eq("大小写不同不算：{Operator_name} 照算坏字", smsBadChars("{Operator_name}", true), ["{", "}"]);
eq("占位符旁边的真坏字照样挡", smsBadChars("{operator_name} 😀", true), ["😀"]);
eq(
  "按 NPE 的值估：fillOperatorSample",
  fillOperatorSample("Call {operator_phone} / {operator_phone_intl}, {operator_short}"),
  "Call 702-948-4190 / +1 (702) 948-4190, NPE",
);
eq(
  "broadcastSmsText：先填 operator 再填名字 / 团期，开头 Hi 名字,",
  broadcastSmsText("{operator_name}: see you {tour_date}. {operator_website}", "Wei", "2026-12-21"),
  "Hi Wei, National Park Express: see you December 21, 2026. www.nationalparkexpress.com",
);
const v = smsVerdict({
  typed: "Questions? {operator_email}",
  finals: [broadcastSmsText("Questions? {operator_email}", "Wei", "2026-12-21")],
  placeholders: true,
});
eq("字数按展开后的长度（Hi Wei, Questions? reservations@nationalparkexpress.com = 55）", [v.length, v.over, v.bad], [55, false, []]);
const long = "x".repeat(270) + " {operator_email}";
const v2 = smsVerdict({ typed: long, finals: [broadcastSmsText(long, "Wei", "2026-12-21")], placeholders: true });
eq("展开后超两段（306）照样算超", [v2.long, v2.over], [true, true]);

console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
