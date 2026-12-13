import type { NextConfig } from "next";

import { resolveApiProxyTarget } from "./lib/api-proxy";
import { redirects } from "./lib/page-switch";

const apiProxyTarget = resolveApiProxyTarget();

/** 页面（HTML）的 Cache-Control，见下面 headers()。checks/headless/html-cache-check.js 对着它查。 */
const PAGE_CACHE_CONTROL =
  "private, no-cache, no-store, max-age=0, must-revalidate";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // 检查脚本（checks/headless/run-all.js）起的 dev 用单独的目录。和本地 dev 共用 .next 时，
  // Turbopack 缓存里会混进另一套 NEXT_PUBLIC_* 的值（旧后台链接变成模拟接口地址、报水合不一致）。
  distDir: process.env.NEXT_DIST_DIR || ".next",
  experimental: {
    // /api/* 转发的超时（默认 30 秒）。发送类接口一批要几十秒，超时后浏览器报错、后端却还在发，
    // staff 以为失败再点一次就会重复发给客人。前端已经分小批发送，这里再放宽作为保险。
    proxyTimeout: 5 * 60 * 1000,
  },
  // 分批切换（lib/page-switch.ts）：已切换的页面，旧后台路径跳到 ops 新页面；没切换的不跳，下面的 fallback 转给后端显示旧页面。
  // 全部用 307（非永久）：以后切换清单变了，浏览器不会记住旧的跳转。
  async redirects() {
    return redirects();
  },
  // 页面（HTML）每次都要问服务器（2026-11-09，第 7305 批只发了短信）：预渲染页默认只带 `s-maxage`，没有校验值，
  // Chrome 点「返回 / 前进」、恢复标签页时会直接用硬盘里的旧页面、跑旧版代码（修过的 bug 又回来）。
  // 必须带 no-store：Chrome 返回 / 前进时连 no-cache 都不管，照样用硬盘里的（headless 实测）；不存就只能重新问服务器。
  // 值同 Next 给动态页的默认值。只改浏览器这一头：服务器端的预渲染缓存（x-nextjs-cache HIT）照旧。
  // 只管浏览器要页面的请求（Accept 带 text/html）；/_next/static（带 hash、immutable）、/api/*、站内跳转的 RSC 请求不碰；
  // 转给后端的旧后台页用后端自己的响应头（转发会盖掉这里的）。
  async headers() {
    return [
      {
        source: "/((?!_next/|api/).*)",
        has: [{ type: "header", key: "accept", value: ".*text/html.*" }],
        headers: [{ key: "Cache-Control", value: PAGE_CACHE_CONTROL }],
      },
    ];
  },
  async rewrites() {
    // fallback：ops 自己没有的路径（页面、上面的转发都没对上）一律原样转给后端——旧后台的页面、样式（/static）、
    // 它调的接口（/admin/*、/send/*、/booking-notes/*、/tracking/* …）都在 ops 的网址下打开，带的是在 ops 登录拿到的
    // cookie，staff 不用再登录 confirm（Annie 2026-10-10）。ops 的页面先匹配，所以同名路径永远是 ops 的。
    const fallback = [
      { source: "/:path*", destination: `${apiProxyTarget}/:path*` },
    ];
    const afterFiles = [
      {
        source: "/api/:path*",
        destination: `${apiProxyTarget}/api/:path*`,
      },
      // 登录页三件套（后端渲染，不在 /api 下）：代理这几条而不是把 cookie 放宽到整个域名
      // （后端待办 G32，Annie 2026-10-06 晚定）。登录发生在 ops 自己的网址上，后端回的
      // Set-Cookie 没带 domain，cookie 因此只属于 ops；登录后端的 safe_next 回跳也落在 ops 上。
      ...["/auth/login", "/auth/change-password", "/auth/logout"].map((p) => ({
        source: p,
        destination: `${apiProxyTarget}${p}`,
      })),
      // 早班发送接口不在 /api 下（后端 send.py）。只放这一条，不整个转发 /send/*。
      {
        source: "/send/morning-pickup",
        destination: `${apiProxyTarget}/send/morning-pickup`,
      },
      // Tour Confirmation 发送页（后端 send.py，不在 /api 下）：建批次、两块的批量发送（⚠️ 真实发送）、重新上传的 Apply。
      ...[
        "/send/tour-batches",
        "/send/tour-confirmation-bulk",
        "/send/last-minute-confirmation-bulk",
        "/send/tour-confirmation-apply",
        // Tour tracking 的 ⬆ Upload（补录，不发消息）。
        "/send/tour-tracking-import-preview",
        "/send/tour-tracking-import-commit",
      ].map((p) => ({ source: p, destination: `${apiProxyTarget}${p}` })),
      // tracking 页的对话弹窗（后端 booking_notes.py，不在 /api 下）。同样只放用到的这一条。
      {
        source: "/booking-notes/by-order/:order",
        destination: `${apiProxyTarget}/booking-notes/by-order/:order`,
      },
      // tracking 页的群发（⚠️ 真实发送）和发之前的查重（只读）。
      {
        source: "/booking-notes/broadcast/send",
        destination: `${apiProxyTarget}/booking-notes/broadcast/send`,
      },
      {
        source: "/booking-notes/broadcast/check",
        destination: `${apiProxyTarget}/booking-notes/broadcast/check`,
      },
      // dashboard Multi Orders 卡片的 Reply / Assign / Take action（⚠️ Reply 真实发送）。
      {
        source: "/booking-notes/multi/:action",
        destination: `${apiProxyTarget}/booking-notes/multi/:action`,
      },
      // G444 旅行社邮件：一单的信、附件下载、回复（⚠️ 回复真实发送）。
      {
        source: "/booking-notes/agency/:path*",
        destination: `${apiProxyTarget}/booking-notes/agency/:path*`,
      },
      // Tour manifest 的打印页（后端渲染的 A4 HTML，每打开一次写一条打印日志）和 Excel 下载（表单 POST）。
      // 都不在 /api 下；后端还没有 JSON 版（见 PROGRESS「需要后端」）。只放这两条。
      {
        source: "/admin/dispatch/manifest/print",
        destination: `${apiProxyTarget}/admin/dispatch/manifest/print`,
      },
      // 导游页预览（后端渲染，按车）。
      {
        source: "/admin/dispatch/manifest/guide",
        destination: `${apiProxyTarget}/admin/dispatch/manifest/guide`,
      },
      {
        source: "/admin/dispatch/manifest/download",
        destination: `${apiProxyTarget}/admin/dispatch/manifest/download`,
      },
      // 门票 tracking 页按行 id 取 / 写对话（?source=tickets）。:id 只匹配一段，碰不到 by-order。
      {
        // 注意 JS 字符串里要写 \\d，单个 \d 会变成字母 d。
        source: "/booking-notes/:id(\\d+)",
        destination: `${apiProxyTarget}/booking-notes/:id`,
      },
    ];
    return { beforeFiles: [], afterFiles, fallback };
  },
};

export default nextConfig;
