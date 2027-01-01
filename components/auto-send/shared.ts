/** Auto Send 页几个文件共用的样式和小工具。 */

/** 白卡片上的提交键（Annie 2026-10-11：蓝色只给提交）。 */
export const SAVE_BTN =
  "h-9 cursor-pointer rounded-[7px] bg-[#3b82f6] px-5 text-[13px] font-semibold whitespace-nowrap text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-60";
export const LABEL =
  "text-[12px] font-semibold text-[#1a1a1a] night:text-white/85";
export const NOTE = "text-[11.5px] text-[#1a1a1a] night:text-white/50";

/** "18:00" → "6:00 PM"。 */
export function clock(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return hhmm;
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

export const num = (v: unknown) => (typeof v === "number" ? v : 0);
