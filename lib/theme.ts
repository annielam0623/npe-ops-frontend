/**
 * 旧的全深色预览（Annie 2026-10-11 起做，2026-12-28 定）：白卡片页面也变深色的写法（`night:` 变体）。
 *
 * - 正式的样子没有开关：深色面板默认用 globals.css「深色面板的样子」和 `deep:` 变体，浅色面板的页面保持原样
 *   （Annie 2026-12-28「不用打开或者关闭，这是一个UI的色设计」）。
 * - `night:` 的写法先留着，只给我们自己看：网址带 `?theme=night` 时，这一次打开的页面用 <html data-theme="night">，
 *   刷新掉参数或重新打开就回到平时的样子，不记在浏览器里。
 * - 以前会记在浏览器里（npe_ops_theme）：每次打开页面都清掉，开过预览的浏览器不会一直停在全深色。
 * - 不用 `dark:`——那个跟着电脑系统的深色模式走，error / not-found 页在用。
 */
export const THEME_STORAGE_KEY = "npe_ops_theme";

/**
 * 页面画出来之前就设好 data-theme（放在 <head> 里同步执行），不然打开预览时会先闪一下白卡片。
 * 内容是写死的字符串，不拼任何外部输入。
 */
export const THEME_BOOT_SCRIPT = `(function(){try{localStorage.removeItem(${JSON.stringify(THEME_STORAGE_KEY)});}catch(e){}if(new URLSearchParams(location.search).get("theme")==="night")document.documentElement.setAttribute("data-theme","night");})();`;
