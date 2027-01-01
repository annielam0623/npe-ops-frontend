// 把截图拼成一个能双击打开的文件。node page.js <图目录>
const fs = require("fs"), path = require("path"), DIR = process.argv[2], img = (n) => "data:image/png;base64," + fs.readFileSync(path.join(DIR, n + ".png")).toString("base64");
const tu = '<span class="tb">我们推的，不对请说</span>', pair = (n, a) => `<div class="pr${a || ""}"><figure><figcaption>现在</figcaption><img src="${img("now-" + n)}" alt="现在"></figure><figure><figcaption>改后</figcaption><img src="${img("new-" + n)}" alt="改后"></figure></div>`;
const sw = (c) => `<i style="background:${c}"></i>${c}`;
const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Morning Pickup Tracking 调深样稿</title><style>
*{box-sizing:border-box}body{margin:0;background:#eef1f5;color:#1b2430;font:16px/1.7 "Microsoft YaHei",sans-serif}main{max-width:1760px;margin:0 auto;padding:28px 20px 60px}h1{font-size:26px;margin:0 0 10px}h2{font-size:20px;margin:42px 0 8px}p,ul{margin:0 0 10px;max-width:860px}ul{padding-left:22px}.q{border-left:4px solid #1b2430;padding:4px 14px}
.pr{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,620px),1fr));gap:18px;margin:14px 0}.pr.m{grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),390px))}figure{margin:0}figcaption{font-weight:700;margin-bottom:4px}img{display:block;width:100%;border-radius:6px}.tb{background:#fff0b8;border-radius:4px;padding:0 7px;font-size:13px;white-space:nowrap}
.sc{overflow-x:auto}table{border-collapse:collapse;background:#fff;width:100%;max-width:980px}td,th{border:1px solid #c9d1dc;padding:7px 11px;text-align:left;font-size:15px}th{background:#e2e7ee}td i{display:inline-block;width:16px;height:16px;border:1px solid #889;border-radius:3px;margin-right:6px;vertical-align:-2px}
</style></head><body><main><h1>Morning Pickup Tracking：底色调成 Dashboard 的深蓝</h1>
<p class="q">「现在morning tracking页面的颜色对比太弱了，感觉怎么画面太白很难辨认。把主页面的颜色从浅蓝调成dashboard的深蓝」</p><p class="q">「Live drivers不用，因为导游的页面已经是深蓝」</p>
<p>样稿，还没写代码。用真页面加假客人截的图。只换颜色，功能、版式、列都不变。点图可以放大。</p>
<h2>电脑，宽 1920</h2>${pair("d1920")}<h2>电脑，宽 1440</h2>${pair("d1440")}<p>同一张表，往右滑到底：</p>${pair("d1440r")}
<h2>手机，宽 390</h2>${pair("m390", " m")}<p>点开一位客人：</p>${pair("m390o", " m")}
<h2>换了哪些底色</h2><div class="sc"><table><tr><th>哪里</th><th>现在</th><th>改后</th><th>来源</th></tr>
<tr><td>整页底</td><td>${sw("#0d1b2e")}</td><td>${sw("#06101c")}</td><td>Dashboard 的页底</td></tr><tr><td>表格、手机列表、日期框</td><td>${sw("#1a2f4a")}</td><td>${sw("#0e1823")}</td><td>Dashboard 的卡片</td></tr>
<tr><td>表头、司机键、手机点开的详情</td><td>${sw("#0f2035")} ${sw("#13263d")}</td><td>${sw("#152231")}</td><td>比卡片亮一点 ${tu}</td></tr><tr><td>顶栏</td><td>${sw("#0a1628")}</td><td>${sw("#050d17")}</td><td>比页底深一点 ${tu}</td></tr>
<tr><td>行线</td><td>白 5%</td><td>白 10%</td><td>深底上看得清 ${tu}</td></tr><tr><td>鼠标停在一行上</td><td>白 3%</td><td>白 7%</td><td>同上 ${tu}</td></tr></table></div>
<h2>换了哪些字的颜色</h2><p>数字是字和底的对比度，4.5 以上算看得清。</p><div class="sc"><table><tr><th>哪些字</th><th>现在</th><th>改后</th></tr>__ROWS__</table></div>
<p style="margin-top:12px">绿、橙标签，No show 红行，琥珀色的 Notes 格，绿色的 WhatsApp 格，蓝色的 Bus # 链接，颜色都没动，底深了以后更显眼。蓝色和橙色键、红色数字圈上的白字也没动，全站都是这个样子。</p>
<h2>别的页面会不会跟着变</h2><ul><li><b>Live drivers 页签：</b>不变。两个页签共用的页底、顶栏、搜索框和统计，只在 Tracking 页签换颜色。电脑和手机两种宽度，改前改后逐个像素比过，完全一样。</li><li><b>Tour Tracking、Tickets Tracking、Export：</b>不变。</li><li><b>合作公司看的 Morning Pickup 页：</b>页底本来就是深蓝，但表格是浅蓝。表格底色是它自己的，不会自动变；格子里的字跟这一页共用，会一起变亮。我们推荐表格也一起换，免得两页两个样子 ${tu}</li></ul>${pair("partner")}
<h2>还有一处没动</h2><p>表格比窗口宽时，窗口最底下有一条浅色的横向滚动条。它是全站共用的，改了每一页都会变，所以这次没动。</p>
<h2>数据从哪来、到哪去</h2><p>只换颜色，不读也不写新的数据。</p></main><script>document.querySelectorAll("img").forEach((i)=>{i.style.cursor="zoom-in";i.onclick=()=>{const w=open("");w&&(w.document.body.style.margin=0,w.document.body.append(Object.assign(new Image(),{src:i.src})))}})</script></body></html>`;
const rep = JSON.parse(fs.readFileSync(path.join(DIR, "contrast.json"))), by = (k, c, bg) => { const l = rep[k].filter((x) => x[1].startsWith(c) && (!bg || x[1].endsWith(bg))); if (!l.length) throw Error(k + c); return Math.min(...l.map((x) => x[0])).toFixed(1); };
const R = [["「—」、没标时的 No show、统计小标题、records", "d1440", "rgb(90, 122, 154)", "rgb(163, 184, 205)"], ["表头、relay 的「1725 Bruce O」", "d1440", "rgb(122, 155, 190)", "rgb(179, 199, 219)"], ["Take action", "d1440", "rgb(196, 122, 18)", "rgb(245, 158, 11)"], ["Bus changed 提示、Undelivered、Failed", "d1440", "rgb(231, 76, 60)", "rgb(248, 113, 113)"], ["(click to undo)", "d1440", "rgb(111, 143, 174)", "rgb(163, 184, 205)"], ["手机上的人数和接客时间", "m390", "rgb(122, 147, 173)", "rgb(163, 184, 205)"]];
fs.writeFileSync(path.join(__dirname, "index.html"), html.replace("__ROWS__", R.map(([t, k, a, b]) => `<tr><td>${t}</td><td>${sw(a)}　${by("now-" + k, a)}</td><td>${sw(b)}　${by("new-" + k, b)}</td></tr>`).join("")));
