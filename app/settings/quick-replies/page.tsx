import { redirect } from "next/navigation";

/**
 * 7c A（Annie 2026-11-20「7c「A」…| 动手」）：Driver Quick Replies 搬进 Content Studio 当一个标签，
 * 旧页去掉、侧栏不再有这一项；收藏的旧网址照样能用，直接跳到那个标签。
 * 12-01（Annie 11-26 Q1 B / Q4 A）：标签从 Team Messages 搬到 Driver & Guide › Quick Replies。
 */
export default function QuickRepliesPage() {
  redirect("/settings/content-studio?module=dg&tab=quick-replies");
}
