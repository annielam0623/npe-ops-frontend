const fs=require("fs"),path=require("path"),D=path.join(__dirname,"page");
const size=f=>{const b=fs.readFileSync(path.join(D,f+".png"));return[b.readUInt32BE(16),b.readUInt32BE(20)]};
const fig=(f,c,cls="")=>{const[w,h]=size(f);return`<figure class="${cls}"><a href="${f}.png"><img src="${f}.png" width="${w}" height="${h}" alt="${c.replace(/<[^>]+>/g,"")}"></a><figcaption>${c}</figcaption></figure>`};
const phones=a=>`<div class="phones">${a.map(([f,c])=>fig(f,c,"phone")).join("")}</div>`;
const tbl=(h,rows)=>`<div class="scroll"><table><thead><tr>${h.map(x=>`<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(x=>`<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const q=(id,t,now,opts,rec)=>`<section class="q" id="${id}"><h3>${t}</h3><p><b>现在：</b>${now}</p><ul>${opts.map(o=>`<li>${o}</li>`).join("")}</ul><p><b>推荐：</b>${rec}</p></section>`;
const css=fs.readFileSync(path.join(__dirname,"base.css.html"),"utf8").match(/<style>([\s\S]*?)<\/style>/)[1];
const html=`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>司机和客人一起发</title>
<meta name="claude:search" content="Preview in Chinese of a tour dispatch send page where drivers are texted together with their guests, a line listing drivers not texted yet, and a daily automatic Hoover Dam send. Mock screens with sample names for desktop and phone, a feature checklist, data flow and seven questions.">
<style>${css}
.q{border-top:1px solid var(--line);margin-top:22px}.q h3{margin-top:18px}</style></head><body><main>
<h1>Dispatch 发送：司机和客人一起发，Hoover 每天自动发</h1>
<p>照你说的「把司机和他们要接的客人放在一起，这样比较不容易漏发」和「hoover 每天自动发送」画的。请看图，然后答<a href="#q">最后 7 题</a>。这 7 题跟下载文件夹里那张表（Annie_待答题_2026-12-29_前端表.xlsx）的第 4–10 题一样，答一处就行。你回「动手」才开始写。</p>
<p><b>12-29 按你说的改：</b>司机、导游的颜色跟客人分开了。司机是蓝色，导游是紫色，客人不变。<a href="#together">一起发</a>、<a href="#line">司机表</a>、<a href="#auto">Hoover 自动发</a>和<a href="#phone">手机</a>的图都照这样改了。</p>
<p><b>同一天又改：</b>图里的字改成跟现在线上一样（例如「Not sent」是灰字，没存的原因写「Not until … is saved in Assign」）。多了一张<a href="#auto">自动发过以后</a>的图，结尾多了 3 题。功能没有增加。</p>
<p class="mut">人名、电话、单号都是编的。图是照现在页面的样式画的样稿，不是真页面，没有连线上。点图可以看原大。</p>
<nav><a href="#why">为什么会漏</a><a href="#together">一起发</a><a href="#line">谁还没收到</a><a href="#auto">Hoover 自动发</a><a href="#phone">手机</a><a href="#old">旧功能对照</a><a href="#data">数据从哪来</a><a href="#decided">已定</a><a href="#need">需要后端</a><a href="#q">7 题</a></nav>

<h2 id="why">1. 为什么会漏</h2>
<p>12/28 有四位司机没收到链接。原因<b>还是推断，没有证实</b>：发的人先挑了 1st Round 的司机发，后面几批忘了。</p>
<ul><li>12/28 4:25 发到的 14 位，是 1st Round 的 9 位司机、4 位助理，加 1 位 Private。12/26、12/22 第一次发的也正好是当天 1st Round 的人。</li>
<li>漏掉的基本都没有 1st Round 的车：开 2nd Round 加大巴，或者只开 Hoover。</li>
<li>12/27 有一位例外，这个推断解释不了。</li></ul>
<p>12/28 早上那时候，页面上没有东西提醒，确认框也不写谁不会收到。当天 17:37 已经补上：Send 页一直写着谁还没收到，确认框写出名字和原因（<a href="#line">第 3 节</a>）。</p>
<p>还没改的是：司机在一张表里发，客人在下面另外发，还是两件要分别记得做的事。这次改的就是这个。</p>
<p class="src">现状看的文件：components/dispatch/relay-panel.tsx、send-holds.ts。发送记录是后端查的。</p>

<h2 id="together">2. 司机放进客人那一块，一起发</h2>
<p>每台车下面先列司机（有 relay 助理也列），写明发没发过，再往下是这台车的客人。没收到的司机默认勾上，点 Preview &amp; send 就跟客人一起发。</p>
<p><b>颜色（12-29 改）：</b>司机行淡蓝底、蓝色条、蓝色标签；导游行淡紫底、紫色条、紫色标签；客人行不变。已经发过的照旧是淡黄底，但色条和标签还在。蓝和紫跟 Working Record 里开团的司机、导游一样。Working Record 还把开 relay 车的标成粉色、助理标成粉边框、司机兼导游标成青色；这里不再细分，收司机链接的都用蓝色。</p>
${fig("01-send-hoover","Tour bus pick up：Hoover 的司机 Dan 还没收到，跟 3 单客人一起勾好。West Rim 已经发过，司机和客人都不会再发，要重发就勾 Send anyway。导游行只是示范颜色，手动名单列不列导游看第 ⑦ 题。")}
${fig("02-send-relay","1st Round：框头用红字写还有几位司机没收到。助理也在自己那台车下面。")}
<h3>确认框：会发的、不会发的都写名字</h3>
${fig("03-confirm","平常的样子：司机、导游、客人分开列，颜色跟名单一样。导游行只是示范颜色，手动名单列不列导游看第 ⑦ 题。","small2")}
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
<p class="mut">Step 2 的标题和说明换了字：标题从「Morning Relay — send to guests」改成「send to guests &amp; drivers」，说明多了一句司机会收到链接。</p>

<h2 id="line">3. 一直看得到谁还没收到</h2>
<p><b>已上线（12/28 17:37）：</b>Send 页最上面的红字，写还有几位司机、几位导游没收到，是谁，为什么。发完也还在，直到全部发到才消失。发司机、发导游的确认框也写清楚谁不会收到。</p>
<p>线上现在还有两个限制：别的电脑发了，要点 Refresh 才更新；Morning Relay 或 Private Tour 没存时，会写名字，但写不出「没存」这个原因。第二个等后端这次补上排车编号就能解决。</p>
<p><b>下面图里还没上线的：</b>司机的蓝色；已经发过的司机默认不勾；发完后写清楚谁发到了、谁没发；Step 1 的说明换成现在图上这句。</p>
${fig("07-step1","原来的司机表保留，在 Step 1。这里有当天全部司机，包括没有客人名单的（例如 Private Tour）。图里 Ray 是手动取消勾选的。Joel 已经发过，图里没勾；<b>现在线上是照旧勾着</b>，要不要改看第 ⑤ 题。")}
${fig("07b-step1-confirm","从这张表发时，确认框写清楚谁不会收到、为什么。Joel 已经发过、没勾，所以单独写一行；现在线上是照旧勾着，会再收一条（第 ⑤ 题）。","small2")}
${fig("07c-step1-result","发完：发到的写绿字，没发的写名字和原因。最上面那行只剩还没收到的人。")}
<p><b>短信发出去了，但系统没记上：</b>很少见。这时结果下面多一个黄框：「Texted, but we couldn’t save the record: Dan R. Don’t text them again.」这位司机在页面上算已经发过，不会再默认勾上。导游也一样。</p>

<h2 id="auto">4. Hoover 每天自动发</h2>
<p>Settings › Auto Send 多一张卡，默认关着，只有 Super Admin 能改。你试过、觉得可以了再打开。</p>
<p><b>颜色（12-29 改）：</b>卡片和 Recent runs 里的 Drivers 改成蓝色标签，跟 Send 页名单里的司机同色，客人的字不变。Hoover 名单本身的颜色看<a href="#together">第 2 节第一张图</a>。</p>
${fig("08-auto","新的卡。时间可以改。时间下面写明：到点时关着，那天就不发，之后再打开也不补，从下一次到点开始。","small2")}
${fig("09-runs","每天发了什么，写在同一页的 Recent runs。最上面一行是有一台车没司机的例子：那台不发，另一台照发，同时给当班的人发 Notice。")}
${fig("09b-sent-by-auto","自动发过以后，Send 页名单里的发送人写 Auto send，不写人名。司机和客人都算已经发过，不会再发；要重发就勾 Send anyway。")}
<ul><li>只发还没发过的人。早上已经手动发过的，不会再收到一次（前一晚发的有一个例外，见<a href="#decided">第 8 节</a>）。</li><li>用的是 8:00 那一刻已经存好的排车。之后才换的司机，会出现在第 3 节那行红字里，要手动发。</li><li>到点时开关是关着的，那天就不发；过后再打开也不补，从下一次到点开始。</li><li>当天没有 Hoover 就什么都不做。</li></ul>

<h2 id="phone">5. 手机</h2>
${phones([["m1-send","一起发（导游行只是示范颜色，手动名单列不列导游看第 ⑦ 题）"],["m2-confirm","确认框（导游行只是示范颜色，手动名单列不列导游看第 ⑦ 题）"],["m3-fail","司机没发到"],["m5-step1","谁还没收到 + 司机表"],["m4-auto","Hoover 自动发的卡"]])}

<h2 id="old">6. 旧功能对照：都保留</h2>
${tbl(["现在有的","做好以后"],[
["司机表和 Send texts now","保留在 Step 1，当天全部司机都在"],
["导游表、链接后面加一句话","保留，不动。手动发的名单里要不要也列导游，看第 ⑦ 题"],
["已经发过的司机，在 Step 1 照旧勾着","图里改成不勾，这是改动，等你答第 ⑤ 题"],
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
<p>这一节都是我们自己定的规则，<b>不是你说过的话</b>。哪条不对，直接说。</p>
<h3>手动发</h3>
<ul>
<li><b>可以先发司机，客人晚点发。</b>依据是 12/13 到 12/28 的发送记录：只开 2nd Round 的司机有 8 天比客人早 26–87 分钟收到，不能因为一起发就推迟。</li>
<li><b>全选框只管客人，司机要单独取消。</b>这样不会一不小心把司机一起去掉。</li>
<li><b>你手动取消的司机，一直是取消的。</b>发完一轮以后，别的轮里取消过的司机不会自己又勾上。客人现在是发完会重新勾上，司机不照这个做。没发的人照旧写在确认框和红字里，不会忘。</li>
<li><b>一位司机当天只发一条。</b>他的链接里有当天所有的车，所以跟 1st Round 发过以后，在别的团下面也会显示已发。</li>
<li><b>司机和客人各发各的。</b>先发司机，几秒就完；一边失败，另一边照发。司机没发到时有 Retry drivers，只重发没发到的司机。</li>
<li><b>客人都发过、司机没发到时，</b>Preview &amp; send 还能点，只发司机。</li>
<li><b>链接 12 小时有效</b>，跟现在一样，从发的那一刻算。</li></ul>
<h3>Hoover 自动发</h3>
<p>有没发出去的就发 Notice 给当班的人，这条不是我们定的，是照你 2026-11-12 说的「同时发给当班的人」做；没人当班时发给 Super Admin，也跟现有的规矩一样。下面几条是我们定的：</p>
<ul><li><b>没排齐的车不发，别的车照发。</b>手动发时「没排齐不发」是你定的；自动发也照用，是我们定的。</li>
<li><b>自动发的时间最晚能设到 9:00 AM。</b>再晚存不进去。</li>
<li><b>这条 Notice 什么时候能按 Got it：</b>还来得及发的时候不能按，发出去以后自己消失。过了接客时间、发也没用了，才可以按 Got it 关掉。</li>
<li><b>太晚就不补发。</b>到点时系统出了问题，恢复时已经过了最早一站的接客时间，就不发了，改发 Notice。</li>
<li><b>碰上有人正在手动发，</b>自动发等一会儿再试；还是不行就发 Notice。</li>
<li><b>已经收到的司机和客人，自动发会跳过。</b>想重发要手动。</li>
<li><b>只有一个例外：前一晚发的司机链接。</b>链接 12 小时有效，如果到最早一站接客时已经过期，自动发会给这位司机再发一条。最近 22 天没有出现过这种情况。</li></ul>

<h2 id="need">9. 需要后端做的</h2>
<ul><li>下面这些，后端看过，都可以做。</li>
<li>司机、导游名单里每台车加上排车编号和班次代码，页面才能把司机放到对的车下面，也才能挡住没存的 Morning Relay。</li>
<li>手动发司机短信时防重发：带上看名单的时间，那之后别人已经发过的就跳过。每发一位记一次。这只挡得住页面上名单是旧的；重新打开页面再发的挡不住，要靠第 ⑤ 题的「默认不勾」。</li>
<li>Hoover 每天自动发：设置、开关、只补没发的、没排齐的车不发、撞上手动发时等一会儿再试、发 Notice、写进 Recent runs。</li>
<li>现有的自动发送到点后 60 分钟内都会补发。Hoover 要另外限制，不能补到接客以后。</li></ul>

<h2 id="q">10. 要你答的 7 题</h2>
<p>跟表里第 4–10 题是同样的题。表里填过的，这里不用再答。</p>
${q("q1","① Hoover 每天几点自动发？（表里第 4 题）","没有自动发，靠人手动点。近两周里，最早一站告诉客人的时间是 9:15；12/14 和 12/19 发出去时已经过了 9:15。",["<b>A. 8:00</b>：比最早一站早 1 小时 15 分","<b>B. 7:30</b>：更早，但之后临时换的司机更可能要手动补发","<b>C. 9:00</b>：你原来说的时间，离最早一站只剩 15 分钟，客人和司机都来不及准备"],"A。时间以后可以在卡上自己改。")}
${q("q2","② 自动发给谁？只管自动发，手动发看第 ⑦ 题（表里第 5 题）","客人提醒和司机链接是分开手动发的。近两周有 5 天 Hoover 司机的链接没发。",["<b>A. 客人和司机</b>","<b>B. 客人、司机，再加导游的链接</b>：Hoover 常常是司机兼导游，同一个人会收到两条"],"A。")}
${q("q3","③ 当天有红卡时，自动发怎么办？（表里第 6 题）","只要有一张红卡，不管是哪个团的，手动发司机时全部司机都不发。客人不受影响。",["<b>A. 只看 Hoover 的车</b>：别的团有红卡，Hoover 司机照发；Hoover 自己有红卡，司机才不发，并发 Notice","<b>B. 任何红卡都不发司机</b>：跟手动一样，但别的团的问题会让 Hoover 司机收不到"],"A。手动发的规则不变。")}
${q("q4","④ 做哪些？（表里第 7 题）","两样都没有。",["<b>A. 两样都做</b>：一起发，加 Hoover 自动发","<b>B. 只做一起发</b>：Hoover 还是要人记得点","<b>C. 只做 Hoover 自动发</b>：1st Round、2nd Round 和别的团还是可能漏"],"A。漏的人里有开 2nd Round 的，只做自动发管不到他们。")}
${q("q5","⑤ 已经发过的司机，Step 1 还要不要默认勾着？（表里第 8 题）","照旧勾着，再点 Send texts now 他会再收到一条。这是你以前选的「照现在」。12/23 有 13 位、12/28 有 14 位司机收到两条。",["<b>A. 默认不勾</b>：要重发就自己勾上（图里画的是这种）","<b>B. 照旧勾着</b>"],"A。")}
${q("q6","⑥ 没发过的司机，默认勾哪些？（表里第 9 题）","当天所有司机都勾上。你 10-18 说过「早班自动勾选 relay」，查代码发现那条一直没有生效。",["<b>A. 没收到的全部勾上</b>：跟现在线上一样","<b>B. 只勾开 relay 的司机</b>：只开 Hoover 或大巴的司机更容易漏"],"A。")}
${q("q7","⑦ 手动发的 Step 2 名单，要不要也列导游？（表里第 10 题）","导游在 Step 1 自己的表里发。图里 Step 2 的导游行只是示范颜色。",["<b>A. 不列</b>：导游照旧在 Step 1 发","<b>B. 也列</b>：跟司机、客人一起发"],"A。导游的链接是另一种，短信后面还能加一句话；放进来，司机兼导游的人会在同一个确认框里出现两次。")}
</main></body></html>`;
fs.writeFileSync(path.join(D,"index.html"),html.replace("</style>",".small2 img{max-width:min(100%,760px)}</style>"));
