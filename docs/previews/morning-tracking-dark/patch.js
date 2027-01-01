// 「改后」的颜色：只用来出样稿，不提交正式代码。node patch.js（在仓库根目录跑），git checkout 还原。
const fs = require("fs");
const D = "components/morning-tracking/", P = "components/partner-tracking/";
// 底：#06101c = Dashboard 页底（nav/app-frame.tsx:133）；#0e1823 = Dashboard 卡片 white/.032 叠在页底上的实色（dashboard-view.tsx:140）。
const BG = { "#0d1b2e": "#06101c", "#0a1628": "#050d17", "#1a2f4a": "#0e1823", "#0f2035": "#152231", "#13263d": "#152231", "#1e3a5f": "#1b2c3f" };
const FG = { "text-[#5a7a9a]": "text-[#a3b8cd]", "text-[#4a6a8a]": "text-[#a3b8cd]", "text-[#7a9bbe]": "text-[#b3c7db]", "text-[#aaa]": "text-[#b3c7db]", "text-[#7a93ad]": "text-[#a3b8cd]", "text-[#6f8fae]": "text-[#a3b8cd]", "text-[#e74c3c]": "text-[#f87171]", "text-[#c47a12]": "text-[#f59e0b]" };
const LINE = [["border-white/[.08]", "border-white/10"], ["border-b border-white/5 last:border-b-0 hover:bg-white/[.03]", "border-b border-white/10 last:border-b-0 hover:bg-white/[.07]"]];
const sub = (s, l) => l.reduce((t, [a, b]) => t.split(a).join(b), s);
const edit = (f, l) => fs.writeFileSync(f, sub(fs.readFileSync(f, "utf8"), l));
const all = [...Object.entries(BG), ...Object.entries(FG), ...LINE];
for (const f of ["tracking-table", "mark-cell", "phone-tracking-list"]) edit(D + f + ".tsx", all);
// 两个页签共用的页底、顶栏、搜索框、统计、司机键、说明框：颜色走变量，只在 Tracking 页签给新值；Live drivers 页签是原来的值（Annie：Live drivers 不改）。
const V = { "#0d1b2e": "--mt-page", "#0a1628": "--mt-bar", "#1a2f4a": "--mt-card", "#0f2035": "--mt-head", "#13263d": "--mt-pill", "#1e3a5f": "--mt-hover" }, T = { "#5a7a9a": "--mt-faint", "#4a6a8a": "--mt-faint2", "#aaa": "--mt-tip" };
const old = [...Object.entries(V), ...Object.entries(T)], cls = (g) => old.map(([h, v]) => `[${v}:${g(h)}]`).join(" ");
const neu = (h) => BG[h] || FG[`text-[${h}]`].slice(6, -1);
{ const f = D + "morning-tracking-view.tsx"; let s = fs.readFileSync(f, "utf8").replace("深色底 #0d1b2e", "深色底");
  s = sub(s, [...Object.entries(T).map(([h, v]) => [`text-[${h}]`, `text-[color:var(${v})]`]), ...Object.entries(V).map(([h, v]) => [h, `var(${v})`])]);
  s = s.replace(/"min-h-screen bg-/, `tab === "live" && canLive\n          ? "${cls((h) => h)}"\n          : "${cls(neu)} [--how-bg:#0e1823] [--take:#f59e0b] [--take-sub:#a3b8cd]",\n        "min-h-screen bg-`); // 变量类在 CSS 里排在后面，会盖掉 Refresh 的绿、Today 的橙：这两个键的颜色写死优先。
  s = sub(s, [["border-[#1a6b3a] bg-[#1a6b3a] text-white hover:bg-[#145530] disabled:hover:bg-[#1a6b3a]", "border-[#1a6b3a] bg-[#1a6b3a]! text-white! hover:bg-[#145530]! disabled:hover:bg-[#1a6b3a]!"], ["bg-[#c47a12] font-semibold text-white hover:bg-[#a86510] hover:text-white disabled:cursor-default disabled:hover:bg-[#c47a12]", "bg-[#c47a12]! font-semibold text-white! hover:bg-[#a86510]! disabled:cursor-default disabled:hover:bg-[#c47a12]!"]]);
  fs.writeFileSync(f, s); }
edit(P + "partner-table.tsx", all); edit(P + "partner-tracking-view.tsx", [...all, ['data-partner-page className="', 'data-partner-page className="[--how-bg:#0e1823] [--take:#f59e0b] [--take-sub:#a3b8cd] ']]);
// iPad 冻结的两列要同一个底。
edit("app/globals.css", [["--fz-bg: #1a2f4a", "--fz-bg: #0e1823"], ["--fz-tint: rgba(255, 255, 255, 0.03)", "--fz-tint: rgba(255, 255, 255, 0.07)"]]);
// 说明框是三个 Tracking 页共用的：只让这两页用变量换底，Tour / Tickets 照旧。
edit("components/ui/how-to-use.tsx", [["bg-[#1a2f4a]", "bg-[var(--how-bg,#1a2f4a)]"]]);
// Notes / WhatsApp 格里的 Take action 是三个 Tracking 页共用的：同样走变量。
edit("components/ui/conversation-preview.tsx", [["\"text-[#c47a12]\"", "\"text-[color:var(--take,#c47a12)]\""], ["\"text-[#6f8fae]\"", "\"text-[color:var(--take-sub,#6f8fae)]\""]]);
