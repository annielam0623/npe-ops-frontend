// 单元检查：群发 {confirm_link}（Annie 2026-12-23「confirm_link 选A，动手」；后端 fd3877f9）。
// node --experimental-strip-types checks/headless/confirm-link-unit.mjs
import { badCharCount, broadcastSmsText, confirmLinkFor, smsBadChars, usesConfirmLink } from "../../lib/sms-limit.ts";
import { channelCell, legacyChannel, noAddressLabel, skipReason } from "../../lib/send-outcome.ts";

let bad = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`);
};

eq("{confirm_link} 一模一样不算坏字（同后端 SMS_PLACEHOLDERS）", smsBadChars("Pick here: {confirm_link}", true), []);
eq("拼错的 {confirm link} 照算坏字（花括号）", badCharCount("Pick here: {confirm link}", true), 2);
eq("对话框回复（placeholders=false）不放行", smsBadChars("{confirm_link}", false), ["{", "}"]);
eq("链接 = 前缀 + 单号 + -TC（后端 short_url）", confirmLinkFor(" CHD0H0CR0 "), "https://confirm.nationalparkexpress.com/c/CHD0H0CR0-TC");
eq("usesConfirmLink 只认一模一样的", [usesConfirmLink("a {confirm_link}"), usesConfirmLink("a {confirm link}")], [true, false]);
eq(
  "broadcastSmsText 先填链接再填名字和团期（同后端 personalise）",
  broadcastSmsText("{tour_date}: {confirm_link} {first_name}", "Jane", "2026-12-25", "https://x/c/R1-TC"),
  "Hi Jane, December 25, 2026: https://x/c/R1-TC Jane",
);
eq("不给链接 ⇒ 换成空（同后端没链接时的空串；那个渠道本来不发）", broadcastSmsText("Go {confirm_link}", "A", "2026-12-25"), "Hi A, Go ");
eq("渠道状态 skipped - confirmation link missing ⇒ skipped（不当没地址）", legacyChannel("skipped - confirmation link missing", true), "skipped");
eq("Broadcasting Log 收件人行 skipped - link n/a ⇒ skipped", legacyChannel("skipped - link n/a", true), "skipped");
eq("没链接不显示成 No number / No email", [noAddressLabel("skipped - confirmation link missing", "sms"), noAddressLabel("skipped - link n/a", "email")], [null, null]);
eq("表格写 Skipped: no confirmation link（灰）", channelCell("sms", "skipped", skipReason("skipped - confirmation link missing")).label, "Skipped: no confirmation link");
eq("别的 skipped 没原因", [skipReason("skipped - already sent"), skipReason("sent"), skipReason(null)], ["", "", ""]);

console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
