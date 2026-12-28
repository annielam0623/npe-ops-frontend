// night: = 全深色主题（lib/theme.ts），平时不生效。

/**
 * 全深色主题的「胶囊」（Annie 2026-12-26 看 Railway「Serve as a Website」：「尤其是胶囊的设计很美观」「胶囊用在全深色主题上」，
 * 又补「其实不管是不是胶囊，我要的是这个样式。我们现在的这些对比太局促了」）：淡紫半透明底 + 细紫边 + 浅紫字、8px 圆角、宽内边距。
 * 只给次要键（打开 / 导出 / 切换这类本身不存东西的）；蓝色提交键、灰绿 Add、计数 / 状态都不用它。没开全深色时不生效。
 * https://claude.ai/artifact/N3npP7WGpEp3Xv7UuyKur1 v5，Annie 2026-12-28「全深色动手」。
 */
export const NIGHT_PILL =
  "night:rounded-lg night:border night:border-violet-400/90 night:shadow-[0_0_6px_rgba(167,139,250,.5),inset_0_0_6px_rgba(167,139,250,.14)] night:bg-violet-400/[.06] night:font-medium night:text-violet-300 night:hover:border-violet-400 night:hover:bg-violet-400/[.12]";

/** 同一套形状的中性版：翻页 ‹ ›、Clear、… 这类小键，不抢紫色。 */
export const NIGHT_PILL_NEUTRAL =
  "night:rounded-lg night:border night:border-white/[.08] night:bg-white/[.03] night:font-medium night:text-white/70 night:hover:border-white/15 night:hover:bg-white/[.06]";

export const PRIMARY_BUTTON_CLASS =
  "rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-60 night:border night:border-white/20 night:bg-white/[.12] night:hover:bg-white/[.18]";

export const SECONDARY_BUTTON_CLASS =
  "rounded-md border border-stone-300 bg-paper px-4 py-2 text-sm font-medium text-[#1a1a1a] hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-60 night:px-[18px] " +
  NIGHT_PILL;

export const DANGER_BUTTON_CLASS =
  "rounded-md bg-[#A32D2D] px-4 py-2 text-sm font-medium text-white hover:bg-[#8A2424] disabled:cursor-not-allowed disabled:opacity-60";

// 深色页面用（照旧后台 base.html 的 .btn / .btn-blue）。DANGER_BUTTON_CLASS 是纯色实心按钮，
// 深浅底都一样显眼，深色页面不用另开一份。

export const DARK_PRIMARY_BUTTON_CLASS =
  "rounded-md border border-[#3b82f6] bg-[#3b82f6] px-4 py-2 text-sm font-medium text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-60";

/**
 * 添加键：点了只是先加在页面上、还要再按 Save 才存的 Add，一律灰绿 #6b8e74、白字
 * （Annie 2026-10-30「把add 弄成A 灰绿」；直接存的 Add / Create 照旧蓝色，见 CLAUDE.md）。
 */
export const DARK_ADD_BUTTON_CLASS =
  "rounded-md border border-[#6b8e74] bg-[#6b8e74] px-4 py-2 text-sm font-medium text-white hover:bg-[#5d7d66] disabled:cursor-not-allowed disabled:opacity-60";

export const DARK_SECONDARY_BUTTON_CLASS =
  "rounded-md border border-white/10 bg-white/[.04] px-4 py-2 text-sm font-medium text-white hover:bg-white/[.08] disabled:cursor-not-allowed disabled:opacity-60 night:px-[18px] " +
  NIGHT_PILL;
