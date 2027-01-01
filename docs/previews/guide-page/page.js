// 把 app.html 和截图拼成一个文件。node page.js <app.html> <图目录> <输出 index.html>
const fs = require("fs"), path = require("path"); const [, , APP, DIR, OUT] = process.argv;
const app = fs.readFileSync(APP, "utf8"), img = (n) => "data:image/jpeg;base64," + fs.readFileSync(path.join(DIR, fs.readdirSync(DIR).find((f) => f.startsWith(n + "-")))).toString("base64");
const G = (t, l) => `<h2>${t}</h2><div class="gal">${l.map(([n, c]) => `<figure><img src="${img(n)}" alt=""><figcaption>${c}</figcaption></figure>`).join("")}</div>`;
const B = [
  ["今天 · West Rim", ["guide", { one: 1 }]], ["今天 · South Rim", ["guide", { one: 2 }]], ["明天的链接（键是灰的）", ["guide", { day: "tomorrow", one: 1 }]], ["一天两个团", ["guide", {}]], ["当天没排班", ["guide", { day: "none" }]],
  ["My availability", ["avail", {}]], ["My availability · 账号没连 HR 档案", ["avail", {}, { auth: "notLinked" }]]];
const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>导游页 preview</title><style>
body{margin:0;background:#eef1f5;color:#1b2430;font:16px/1.65 "Microsoft YaHei",sans-serif}main{max-width:1240px;margin:0 auto;padding:28px 20px 60px}h1{font-size:26px;margin:0 0 10px}h2{font-size:20px;margin:44px 0 14px}p{margin:0 0 10px;max-width:820px}
.warn{background:#fff6d6;border-left:4px solid #d9a400;padding:10px 14px;max-width:820px}.try{display:flex;gap:34px;flex-wrap:wrap;margin-top:22px;align-items:flex-start}.ph{width:390px;max-width:100%;height:800px;border:10px solid #111;border-radius:34px;overflow:hidden;background:#06101c;flex:none;box-sizing:content-box}.ph iframe{width:100%;height:100%;border:0}
@media(max-width:460px){.ph{border-width:0;border-radius:0;box-sizing:border-box}}
.side{flex:1 1 320px}.side button{display:block;width:100%;max-width:340px;text-align:left;font:inherit;padding:9px 14px;margin:0 0 8px;border:1px solid #b9c3d0;border-radius:8px;background:#fff;cursor:pointer}.side button[aria-pressed=true]{border-color:#1b2430;box-shadow:inset 0 0 0 1px #1b2430;font-weight:700}
.side ul{padding-left:20px;margin:14px 0}.gal{display:flex;flex-wrap:wrap;gap:24px;align-items:flex-start}figure{margin:0;width:280px;max-width:100%}figure img{width:100%;display:block;border-radius:8px}figcaption{font-size:14.5px;margin-top:8px}li{margin-bottom:6px;max-width:820px}</style></head><body><main>
<h1>导游手机页，和点进去的 My availability</h1>
<p class="warn">选餐和 All guests boarded 的确认框是现在的做法，新流程在另外两份样稿里，还没算进来。</p>
<h2>这次照你说的改了四处</h2><ul><li><b>拿掉三个键：</b>餐馆的 Send message 和 Call，还有 Add receipt。客人那一行的 Call 和 WhatsApp 还在。</li><li><b>两个键放一排：</b>All guests boarded 和 Confirm lunch。没有午餐的团只有一个键，占满一排。</li><li><b>自费键后出现：</b>客人标了 Boarded，他那一行才出 Helicopter 这些键。没标、或标了 No show，都不出。</li><li><b>My availability 日历换颜色：</b>照你说的「把格子全部透明，没有选择的日子就是发光的灰色边，可以工作的日子就是发光的红色边，黄色就off」。发光的样子同员工 Schedule，上面的图例和下面的 Available、OFF 两个键也一样。</li></ul>
<div class="gal"><figure><img src="${img("09b")}" alt=""><figcaption>两个键在同一排。</figcaption></figure><figure><img src="${img("05b")}" alt=""><figcaption>还没标 Boarded：没有自费键。</figcaption></figure><figure><img src="${img("05c")}" alt=""><figcaption>点了 Boarded：自费键出来。</figcaption></figure></div>
<p>有两点你没说过，是我们推的，不对就直接改：</p><ul><li>South Rim 和 West Rim 一样做。</li><li>已经填过自费的客人，就算改回没上车，键也照样出现，不然填过的看不到，也改不了。</li></ul>
<h2>点着看</h2>
<p>左边的手机可以直接点。名字、单号、电话都是编的，点什么都不会真的发出去或存进系统。日期固定在 12 月 31 日。</p>
<div class="try"><div class="ph"><iframe id="f" title="手机"></iframe></div><div class="side"><b>换一种情况看</b><div id="bs" style="margin-top:8px">${B.map(([t], i) => `<button type="button" data-i="${i}" aria-pressed="${!i}">${t}</button>`).join("")}</div>
<ul><li>点名字下面的 My availability，进日历页；点 Back to my day 回来。</li><li>日历里点几天，再点 Available 或 OFF，最后点 Save。1 月 1、2 日是锁住的。</li><li>选了还没存就点 Back to my day，会先问一句。</li><li>想重新开始，再点一次上面的按钮。</li></ul>
<p>从短信链接打开的导游，第一次点 My availability 要先用自己的账号密码登录，这份样稿跳过了登录。</p></div></div>
${G("导游页 · 今天", [["01", "West Rim，刚打开的样子，从上到下整页：日期、车、On board、午餐合计、提醒、客人名单。"], ["02", "在客人那一行点 Boarded 或 No show 以后，键变色，上面的 On board 和 no show 人数跟着变。"], ["03", "点上面的绿色长键后先问一句。这一车有人标了 No show，所以键上写 Rest of guests boarded；没有人 No show 时写 All guests boarded。弹窗由手机自己画，实际样子会有点不同。"], ["04", "点 OK 以后，其余客人都标成 Boarded，No show 的不动。"], ["09", "South Rim，刚打开的样子。这个团排了餐馆，所以多了餐馆的名字和地址，点地址开地图。"]])}
${G("导游页 · 点开的样子", [["05", "点客人那一行的 ✎ Change，改这位客人的餐。"], ["06", "West Rim 的自费键：先标 Boarded，再点 Helicopter，填人数和航空公司确认号。"], ["07", "点 Save 以后，键上写着卖了几位。"], ["08", "再点已经填过的键，可以改，也可以 Delete。"], ["10", "South Rim 的自费键：先标 Boarded，再点 Walking Tour。"], ["11", "点 Confirm lunch 以后，下面写谁几点确认的。"], ["15", "点页面最下面的 How to use，展开全部说明。"]])}
${G("导游页 · 明天、两个团、没排班", [["16", "打开明天的链接：键都在，但是灰的，上面写 Opens on Fri Jan 1；Call 和 WhatsApp 能用。"], ["17", "一天带两个团：两个团上下排在同一页。"], ["18", "当天没排班。"]])}
${G("My availability", [["20", "在导游页点 My availability 进来，先打开能改的第一天所在的月份。格子都是透明的：红边是能上班，黄边是 OFF，灰边是还没填。1 月 1、2 日锁住了，淡下去、不发光。"], ["21", "点锁住的日子（本周和过去的）：不能改，出红字请打电话给办公室。"], ["22", "点选两天，还没决定。正点选的日子外面多一圈蓝框，好跟没填的灰边分开；这圈蓝框原来就有，是我们建议留着的。"], ["23", "点 OFF 以后，两天变成黄色虚线边，表示还没存。"], ["24", "没存就点 Back to my day，先问要不要离开。弹窗由手机自己画，实际样子会有点不同。"], ["25", "点 Save 以后，虚线没了，下面写绿色的 Saved。"], ["26", "点 ‹ 看上个月：都锁住了。"], ["27", "点页面最下面的 How to use。"], ["28", "账号没连 HR 档案的人进来，只看到这一句。"]])}
<h2>这版里还在、以后会改</h2><ul><li><b>选餐新流程：</b>Lunch for staff、5:40 AM 锁住这些，不在这版里。</li><li><b>上车确认框：</b>All guests boarded 新的确认框不在这版里，现在还是手机自带的弹窗。</li></ul>
<script>const A=${JSON.stringify(app).replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\u0021--")},B=${JSON.stringify(B.map((x) => x[1]))},f=document.getElementById("f"),bs=[...document.querySelectorAll("#bs button")];
const go=i=>{bs.forEach((b,j)=>b.setAttribute("aria-pressed",i===j));f.contentWindow.postMessage({open:B[i]},"*")};bs.forEach((b,i)=>b.onclick=()=>go(i));addEventListener("message",e=>{if(e.data&&e.data.ready)go(0)});f.srcdoc=A;</script></main></body></html>`;
fs.writeFileSync(OUT, html); console.log(html.length);
