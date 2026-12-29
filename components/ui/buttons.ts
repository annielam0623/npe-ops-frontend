// deep: = 平时就是深色底的面板（外层有 data-deep），默认生效；night: = 旧的全深色预览（lib/theme.ts），平时不生效。

/**
 * 深色面板上的「胶囊」（Annie 2026-12-26 看 Railway「Serve as a Website」：「尤其是胶囊的设计很美观」「胶囊用在全深色主题上」，
 * 又补「其实不管是不是胶囊，我要的是这个样式。我们现在的这些对比太局促了」）：淡紫半透明底 + 细紫边 + 浅紫字、8px 圆角、宽内边距。
 * 只换颜色，不设边框粗细（Annie 2026-12-28「只是不改变原来的线条的粗细」）：用的地方自己要有 border。
 * 只给次要键（打开 / 导出 / 切换这类本身不存东西的）；蓝色提交键、灰绿 Add、计数 / 状态都不用它。
 * 样子：https://claude.ai/artifact/N3npP7WGpEp3Xv7UuyKur1 v5。Annie 2026-12-28 定成深色面板的默认样子、没有开关：
 * 「全深色是只用改现在在用全深色的面板上的图标，在用浅色面板的页面又不在改动的范围里……不用打开或者关闭，这是一个UI的色设计」。
 */
export const DEEP_PILL =
  "deep:rounded-lg deep:border-violet-400/90 deep:shadow-[0_0_6px_rgba(167,139,250,.5),inset_0_0_6px_rgba(167,139,250,.14)] deep:bg-violet-400/[.06] deep:font-medium deep:text-violet-300 deep:hover:border-violet-400 deep:hover:bg-violet-400/[.12]";

/** 同一套形状的中性版：翻页 ‹ ›、Clear、… 这类小键，不抢紫色。 */
export const DEEP_PILL_NEUTRAL =
  "deep:rounded-lg deep:border-white/[.08] deep:bg-white/[.03] deep:font-medium deep:text-white/70 deep:hover:border-white/15 deep:hover:bg-white/[.06]";

/** 白底上的次要键在旧的全深色预览里的样子（弹窗变深时）；平时不生效。 */
const NIGHT_PILL =
  "night:rounded-lg night:border night:border-violet-400/90 night:shadow-[0_0_6px_rgba(167,139,250,.5),inset_0_0_6px_rgba(167,139,250,.14)] night:bg-violet-400/[.06] night:font-medium night:text-violet-300 night:hover:border-violet-400 night:hover:bg-violet-400/[.12]";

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
  "rounded-md border border-white/10 bg-white/[.04] px-4 py-2 text-sm font-medium text-white hover:bg-white/[.08] disabled:cursor-not-allowed disabled:opacity-60 deep:px-[18px] " +
  DEEP_PILL;
