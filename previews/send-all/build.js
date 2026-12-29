const fs=require("fs"),path=require("path"),D=path.join(__dirname,"page");
const size=f=>{const b=fs.readFileSync(path.join(D,f+".png"));return[b.readUInt32BE(16),b.readUInt32BE(20)]};
const fig=(f,c,cls="")=>{const[w,h]=size(f);return`<figure class="${cls}"><a href="${f}.png"><img src="${f}.png" width="${w}" height="${h}" alt="${c.replace(/<[^>]+>/g,"")}"></a><figcaption>${c}</figcaption></figure>`};
const phones=a=>`<div class="phones">${a.map(([f,c])=>fig(f,c,"phone")).join("")}</div>`;
const tbl=(h,rows)=>`<div class="scroll"><table><thead><tr>${h.map(x=>`<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(x=>`<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const q=(id,t,now,opts,rec)=>`<section class="q" id="${id}"><h3>${t}</h3><p><b>现在：</b>${now}</p><ul>${opts.map(o=>`<li>${o}</li>`).join("")}</ul><p><b>推荐：</b>${rec}</p></section>`;
const css=fs.readFileSync(path.join(__dirname,"base.css.html"),"utf8").match(/<style>([\s\S]*?)<\/style>/)[1];
const html=`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>司机和客人一起发</title>
<meta name="claude:search" content="Preview in Chinese of a tour dispatch send page where drivers are texted together with their guests, a line listing drivers not texted yet, and a daily automatic Hoover Dam send. Mock screens with sample names for desktop and phone, a feature checklist, data flow and four questions.">
<style>${css}
.q{border-top:1px solid var(--line);margin-top:22px}.q h3{margin-top:18px}</style></head><body><main>
<h1>Dispatch 发送：司机和客人一起发，Hoover 每天自动发</h1>
<p>照你说的「把司机和他们要接的客人放在一起，这样比较不容易漏发」和「hoover 每天自动发送」画的。请看图，然后答<a href="#q">最后 4 题</a>。你回「动手」才开始写。</p>
<p><b>12-29 按你说的改：</b>司机、导游的颜色跟客人分开了。司机是蓝色，导游是紫色，客人不变。<a href="#together">一起发</a>、<a href="#line">司机表</a>、<a href="#auto">Hoover 自动发</a>和<a href="#phone">手机</a>的图都照这样改了，功能和 4 道题没动。</p>
<p class="mut">人名、电话、单号都是编的。图是照现在页面的样式画的样稿，不是真页面，没有连线上。点图可以看原大。</p>
<nav><a href="#why">为什么会漏</a><a href="#together">一起发</a><a href="#line">谁还没收到</a><a href="#auto">Hoover 自动发</a><a href="#phone">手机</a><a href="#old">旧功能对照</a><a href="#data">数据从哪来</a><a href="#decided">已定</a><a href="#need">需要后端</a><a href="#q">4 题</a></nav>

<h2 id="why">1. 为什么会漏</h2>
<p>12/28 有四位司机没收到链接。原因<b>还是推断，没有证实</b>：发的人先挑了 1st Round 的司机发，后面几批忘了。</p>
<ul><li>12/28 4:25 发到的 14 位，是 1st Round 的 9 位司机、4 位助理，加 1 位 Private。12/26、12/22 第一次发的也正好是当天 1st Round 的人。</li>
<li>漏掉的基本都没有 1st Round 的车：开 2nd Round 加大巴，或者只开 Hoover。</li>
<li>12/27 有一位例外，这个推断解释不了。</li></ul>
<p>页面上现在也没有东西提醒：司机一张表、客人在下面另外发；确认框只写「N selected driver(s) will NOT receive」，不写名字。因为没存或车没排齐而不能发的人，连这个数字都不算在内。</p>
<p class="src">现状看的文件：components/dispatch/relay-panel.tsx、send-holds.ts。发送记录是后端查的。</p>

<h2 id="together">2. 司机放进客人那一块，一起发</h2>
<p>每台车下面先列司机（有 relay 助理也列），写明发没发过，再往下是这台车的客人。没收到的司机默认勾上，点 Preview &amp; send 就跟客人一起发。</p>
<p><b>颜色（12-29 改）：</b>司机行淡蓝底、蓝色条、蓝色标签；导游行淡紫底、紫色条、紫色标签；客人行不变。已经发过的照旧是淡黄底，但色条和标签还在。蓝和紫跟 Working Record 里司机、导游的颜色一样；Relay 助理跟司机同色。</p>
${fig("01-send-hoover","Tour bus pick up：Hoover 的司机 Dan 还没收到，跟 3 单客人一起勾好。West Rim 已经发过，司机和客人都不会再发，要重发就勾 Send anyway。导游行只是示范颜色，发不发给导游看第 ② 题。")}
${fig("02-send-relay","1st Round：框头用红字写还有几位司机没收到。助理也在自己那台车下面。")}
<h3>确认框：会发的、不会发的都写名字</h3>
${fig("03-confirm","平常的样子：司机、导游、客人分开列，颜色跟名单一样。导游行只是示范颜色，发不发给导游看第 ② 题。","small2")}
${fig("04-confirm-unticked","有人不会收到时：红框写出名字和原因（没勾，或者他开的另一个团没存）。黄框写今天别的地方还有谁没收到，先发 1st Round 也不会忘了后面的人。","small2")}
<h3>可以先发司机，客人晚点发</h3>
<p>一起发不是只能一起发。现在很多天是司机先收到、客人后收到，这样做照旧可以：</p>
<ul><li><b>一次发掉当天全部司机：</b>用 Step 1 的司机表，跟现在一样，没收到的默认全勾。</li>
<li><b>之后发客人：</b>只带上还没收到的司机，已经发过的不会再收一条。</li>
<li><b>只发这一轮或这个团的司机：</b>点一下表头（或团名旁边）的全选框取消全部客人，司机还勾着，再点 Preview &amp; send。客人以后用同一个键发。</li></ul>
${fig("04b-drivers-only","只勾司机、不勾客人：照样能发，黄框写还有几位客人没发。","small2")}
<p class="mut">12/13 到 12/28 的发送记录（后端查的）：1st Round 16 天里有 14 天司机先发，多数只早 1–2 分钟，有 5 天早 13–71 分钟。2nd Round 的客人多在 5:00 前后发，只开 2nd Round 的司机有 8 天早 26–87 分钟收到；如果只能一起发，他们要等到 5:00 左右。Hoover 的客人和司机基本同时发，没有影响。</p>
<h3>发完：两个结果分开写</h3>
${fig("05-partial-fail","司机没发到，客人照样发到。司机这边写原因，Retry drivers 只重发司机，不会再发客人。最下面写今天还有谁没收到。")}
${fig("06-red-card","有红卡（CCL 去掉的车还没处理）时，后端会让所有司机都不发，客人不受影响。后端给的原因原样写出来。")}

<h2 id="line">3. 一直看得到谁还没收到</h2>
<p>Send 页最上面留一行红字，写还有几位司机没收到、是谁。发完也还在，直到全部发到才消失。</p>
${fig("07-step1","原来的司机表保留，在 Step 1。这里有当天全部司机，包括没有客人名单的（例如 Private Tour）。图里 Ray 是手动取消勾选的。")}
${fig("07b-step1-confirm","从这张表发时，确认框也一样写清楚谁不会收到、为什么。","small2")}
${fig("07c-step1-result","发完：发到的写绿字，没发的写名字和原因。最上面那行只剩还没收到的人。")}
<p><b>这一节可以先上。</b>红字那一行（我们建议导游也加一行）和司机表、导游表的确认框，都不用等后端。先上的话，勾选规则不变，别的电脑发了要点 Refresh 才更新，Morning Relay 或 Private Tour 没存时还认不出来。想先上这两样，回「第 3 节先动手」就行，其余等你答完题再做。</p>

<h2 id="auto">4. Hoover 每天自动发</h2>
<p>Settings › Auto Send 多一张卡，默认关着，只有 Super Admin 能改。你试过、觉得可以了再打开。</p>
<p><b>颜色（12-29 改）：</b>卡片和 Recent runs 里的 Drivers 改成蓝色标签，跟 Send 页名单里的司机同色，客人的字不变。Hoover 名单本身的颜色看<a href="#together">第 2 节第一张图</a>。</p>
${fig("08-auto","新的卡。时间可以改。","small2")}
${fig("09-runs","每天发了什么，写在同一页的 Recent runs。最上面一行是有一台车没司机的例子：那台不发，另一台照发，同时给当班的人发 Notice。")}
<ul><li>只发还没发过的人。早上已经手动发过的，不会再收到一次。</li><li>用的是 8:00 那一刻已经存好的排车。之后才换的司机，会出现在第 3 节那行红字里，要手动发。</li><li>当天没有 Hoover 就什么都不做。</li></ul>

<h2 id="phone">5. 手机</h2>
${phones([["m1-send","一起发（导游行只是示范颜色，发不发给导游看第 ② 题）"],["m2-confirm","确认框（导游行只是示范颜色，发不发给导游看第 ② 题）"],["m3-fail","司机没发到"],["m5-step1","谁还没收到 + 司机表"],["m4-auto","Hoover 自动发的卡"]])}

<h2 id="old">6. 旧功能对照：都保留</h2>
${tbl(["现在有的","做好以后"],[
["司机表和 Send texts now","保留在 Step 1，当天全部司机都在"],
["导游表、链接后面加一句话","保留，不动。导游不并进来（原因见第 8 节）"],
["发过的客人不再发，Send anyway 重发，按酒店、整块全选","保留。司机也用同样的 Send anyway"],
["红卡：司机、导游都不能发","保留。客人照发，司机写明原因"],
["车没排齐：这台车的客人要勾 Send anyway 才发，司机不能发","保留"],
["团没存：这个团不能发，红字点团名跳过去","保留。另外修好一个漏洞：Morning Relay 或 Private Tour 没存时，现在挡不住它们的司机"],
["没号码、不在 HR 的司机","保留，写原因、不能勾，也算在「还没收到」里"],
["Relay 助理没选人的黄色提醒","保留"],
["不是今天要再确认一次的大红字","保留，司机和客人只问一次"],
["Need a look、没车停的酒店红框和 Fix it、Copy 1st Round、Print、No tracking","保留，不动"],
["换司机后客人链接自动跟着换","保留，不动"],
["司机页开关关着时不能发","保留，写原因"]])}

<h2 id="data">7. 数据从哪来、到哪去</h2>
${tbl(["数据","从哪来","到哪去"],[
["客人名单","Order List → Main manifest → Dispatch","客人短信和邮件、Send Log"],
["司机、助理、车","Assign 上已经存好的排车","司机短信里的链接、司机页"],
["司机电话","Human Resource","只用来发短信"],
["司机发没发过","司机发送的操作日志","每台车的司机行、最上面那行红字、自动发时跳过谁"],
["客人发没发过","Send Log","客人行、自动发时跳过谁"],
["自动发的时间和开关","Settings › Auto Send","每天的 Hoover 发送、Recent runs、Notice"]])}
<p>不用 staff 多填任何东西。</p>

<h2 id="decided">8. 我们定的，不对就说</h2>
<ul>
<li><b>没收到的司机全部默认勾上。</b>你 10-18 说过早班自动只勾 relay 的司机。按代码看，那条规则一直没有生效，现在就是全勾。我们建议就这样保留，因为只勾 relay 会更容易漏掉 Hoover。</li>
<li><b>可以先发司机，客人晚点发。</b>依据是 12/13 到 12/28 的发送记录：只开 2nd Round 的司机有 8 天比客人早 26–87 分钟收到，不能因为一起发就推迟。全选框只管客人，司机要单独取消，这样不会一不小心把司机一起去掉。</li>
<li><b>一位司机当天只发一条。</b>他的链接里有当天所有的车，所以跟 1st Round 发过以后，在别的团下面也会显示已发。</li>
<li><b>司机和客人各发各的。</b>先发司机，几秒就完；一边失败，另一边照发。</li>
<li><b>客人都发过、司机没发到时，</b>Preview &amp; send 还能点，只发司机。</li>
<li><b>导游不并进来。</b>导游的链接是另一种，短信后面还能加一句话；放进来同一个人会在一个确认框里出现两次。</li>
<li><b>链接 12 小时有效</b>，跟现在一样，从发的那一刻算。</li></ul>

<h2 id="need">9. 需要后端做的</h2>
<ul><li>司机、导游名单里每台车加上排车编号和班次代码，页面才能把司机放到对的车下面，也才能挡住没存的 Morning Relay。</li>
<li>司机短信防重发：带上看名单的时间，那之后别人已经发过的就跳过。12/23 有 13 位、12/28 有 14 位司机收了两条。</li>
<li>Hoover 每天自动发：设置、开关、只补没发的、没排齐的车不发、发 Notice、写进 Recent runs。</li>
<li>现有的自动发送到点后 60 分钟内都会补发。Hoover 要另外限制，不能补到接客以后。</li></ul>

<h2 id="q">10. 要你答的 4 题</h2>
${q("q1","① Hoover 每天几点自动发？","没有自动发，靠人手动点。近两周里，最早一站告诉客人的时间是 9:15；12/14 和 12/19 发出去时已经过了 9:15。",["<b>A. 8:00</b>：比最早一站早 1 小时 15 分","<b>B. 7:30</b>：更早，但之后临时换的司机更可能要手动补发","<b>C. 9:00</b>：你原来说的时间，离最早一站只剩 15 分钟，客人和司机都来不及准备"],"A。时间以后可以在卡上自己改。")}
${q("q2","② 自动发给谁？","客人提醒和司机链接是分开手动发的。近两周有 5 天 Hoover 司机的链接没发。",["<b>A. 客人和司机</b>","<b>B. 客人、司机，再加导游的链接</b>：Hoover 常常是司机兼导游，同一个人会收到两条"],"A。")}
${q("q3","③ 当天有红卡时，自动发怎么办？","只要有一张红卡，不管是哪个团的，手动发司机时全部司机都不发。客人不受影响。",["<b>A. 只看 Hoover 的车</b>：别的团有红卡，Hoover 司机照发；Hoover 自己有红卡，司机才不发，并发 Notice","<b>B. 任何红卡都不发司机</b>：跟手动一样，但别的团的问题会让 Hoover 司机收不到"],"A。手动发的规则不变。")}
${q("q4","④ 做哪些？","两样都没有。",["<b>A. 两样都做</b>：一起发，加 Hoover 自动发","<b>B. 只做一起发</b>：Hoover 还是要人记得点","<b>C. 只做 Hoover 自动发</b>：1st Round、2nd Round 和别的团还是可能漏"],"A。漏的人里有开 2nd Round 的，只做自动发管不到他们。")}
</main></body></html>`;
fs.writeFileSync(path.join(D,"index.html"),html.replace("</style>",".small2 img{max-width:min(100%,760px)}</style>"));
