const fs=require("fs"),path=require("path"),D=path.join(__dirname,"page");
const size=f=>{const b=fs.readFileSync(path.join(D,f+".png"));return[b.readUInt32BE(16),b.readUInt32BE(20)]};
const fig=(f,c,cls="")=>{const[w,h]=size(f);return`<figure class="${cls}"><a href="${f}.png"><img src="${f}.png" width="${w}" height="${h}" alt="${c.replace(/<[^>]+>/g,"")}"></a><figcaption>${c}</figcaption></figure>`};
const phones=a=>`<div class="phones">${a.map(([f,c])=>fig(f,c,"phone")).join("")}</div>`;
const tbl=(h,rows)=>`<div class="scroll"><table><thead><tr>${h.map(x=>`<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(x=>`<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const q=(id,t,now,opts,rec)=>`<section class="q" id="${id}"><h3>${t}</h3><p><b>现在：</b>${now}</p><ul>${opts.map(o=>`<li>${o}</li>`).join("")}</ul><p><b>推荐：</b>${rec}</p></section>`;
const css=fs.readFileSync(path.join(__dirname,"base.css.html"),"utf8").match(/<style>([\s\S]*?)<\/style>/)[1];
const html=`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>司机和客人一起发</title>
<meta name="claude:search" content="Preview in Chinese of a tour dispatch send page where drivers are texted together with their guests, a line listing drivers not texted yet, and a daily automatic Hoover Dam send. Mock screens with sample names for desktop and phone, red cards held per vehicle, a feature checklist, data flow and two new questions.">
<style>${css}
.q{border-top:1px solid var(--line);margin-top:22px}.q h3{margin-top:18px}</style></head><body><main>
<h1>Dispatch 发送：司机和客人一起发，Hoover 每天自动发</h1>
<p>照你说的「把司机和他们要接的客人放在一起，这样比较不容易漏发」和「hoover 每天自动发送」画的。</p>
<p><b>12-29 晚照你在表里的答案改了（第 11 题你选「先等等」，所以还没写代码）：</b></p>
<ul><li>Hoover 自动发改成 <b>8:30 AM</b>（第 4 题），最晚 9:00 照旧。</li>
<li>自动发给<b>客人、司机、导游</b>（第 5 题 B），卡上多一个 Guides 勾，Recent runs 多写导游。</li>
<li><b>红卡改成按车挡</b>（第 6 题）：哪台车有红卡，只不发那台车的司机、导游，别的车照发。手动和自动都一样，新画了<a href="#red">第 3½ 节</a>的图。</li>
<li>手动 Step 2 的名单<b>去掉了导游行</b>（第 10 题 A），导游照旧在 Step 1 发。</li>
<li>发过的司机默认不勾（第 8 题 A），图本来就是这样画的。</li>
<li>Relay 照旧手动发、分 1st / 2nd Round（第 9 题，我们的理解写在<a href="#answered">第 11 节</a>）。</li></ul>
<p>结尾有 <a href="#q">2 道新题</a>，都是红卡按车挡以后才出现的。你回「动手」才开始写。</p>
<p><b>12-29 按你说的改（第 3 题 A，已确认在图里）：</b>司机、导游的颜色跟客人分开了。司机是蓝色，导游是紫色，客人不变。<a href="#together">一起发</a>、<a href="#line">司机表</a>、<a href="#auto">Hoover 自动发</a>和<a href="#phone">手机</a>的图都照这样改了。</p>
<p><b>同一天又改：</b>图里的字改成跟现在线上一样（例如「Not sent」是灰字，没存的原因写「Not until … is saved in Assign」）。多了一张<a href="#auto">自动发过以后</a>的图，结尾多了 3 题。功能没有增加。</p>
<p class="mut">人名、电话、单号都是编的。图是照现在页面的样式画的样稿，不是真页面，没有连线上。点图可以看原大。</p>
<nav><a href="#why">为什么会漏</a><a href="#together">一起发</a><a href="#line">谁还没收到</a><a href="#red">红卡按车挡</a><a href="#auto">Hoover 自动发</a><a href="#phone">手机</a><a href="#old">旧功能对照</a><a href="#data">数据从哪来</a><a href="#decided">已定</a><a href="#need">需要后端</a><a href="#howto">How to use</a><a href="#answered">已答</a><a href="#q">新题</a></nav>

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
${fig("01-send-hoover","Tour bus pick up：Hoover 的司机 Dan 还没收到，跟 3 单客人一起勾好。West Rim 已经发过，司机和客人都不会再发，要重发就勾 Send anyway。导游不在这张名单里（第 10 题 A），照旧在 Step 1 发。")}
${fig("02-send-relay","1st Round：框头用红字写还有几位司机没收到。助理也在自己那台车下面。")}
<h3>确认框：会发的、不会发的都写名字</h3>
${fig("03-confirm","平常的样子：司机、客人分开列，颜色跟名单一样。","small2")}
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
<p>有红卡时怎么显示，见<a href="#red">第 3½ 节</a>。</p>
<p class="mut">Step 2 的标题和说明换了字：标题从「Morning Relay — send to guests」改成「send to guests &amp; drivers」，说明多了一句司机会收到链接。</p>

<h2 id="line">3. 一直看得到谁还没收到</h2>
<p><b>已上线（12/28 17:37）：</b>Send 页最上面的红字，写还有几位司机、几位导游没收到，是谁，为什么。发完也还在，直到全部发到才消失。发司机、发导游的确认框也写清楚谁不会收到。</p>
<p>线上现在还有两个限制：别的电脑发了，要点 Refresh 才更新；Morning Relay 或 Private Tour 没存时，会写名字，但写不出「没存」这个原因。第二个等后端这次补上排车编号就能解决。</p>
<p><b>下面图里还没上线的：</b>司机的蓝色；已经发过的司机默认不勾；发完后写清楚谁发到了、谁没发；Step 1 的说明换成现在图上这句。</p>
${fig("07-step1","原来的司机表保留，在 Step 1。这里有当天全部司机，包括没有客人名单的（例如 Private Tour）。图里 Ray 是手动取消勾选的。Joel 已经发过，图里没勾（你第 8 题选 A）；现在线上是照旧勾着。")}
${fig("07b-step1-confirm","从这张表发时，确认框写清楚谁不会收到、为什么。Joel 已经发过、没勾，所以单独写一行（第 8 题 A）。","small2")}
${fig("07c-step1-result","发完：发到的写绿字，没发的写名字和原因。最上面那行只剩还没收到的人。")}
<p><b>短信发出去了，但系统没记上：</b>很少见。这时结果下面多一个黄框：「Texted, but we couldn’t save the record: Dan R. Don’t text them again.」这位司机在页面上算已经发过，不会再默认勾上。导游也一样。</p>

<h2 id="red">3½. 红卡按车挡（12-29 第 6 题）</h2>
<p>你说：「我不是已经改成哪台车有红卡才不发哪台车么，怎么规矩又回滚了」。</p>
<p><b>现在（查过的代码）：</b>你改成按车挡的是 G368「车上缺司机 / Bus # / 导游」那条，已上线（lib/dispatch-incomplete.ts）。红卡是另一条：当天只要有一张红卡，Step 1 的 Send to driver、Send to guide 都整块灰掉，一位都不能发（components/dispatch/relay-panel.tsx 的 CclRemovedBlock、lib/ccl-removed.ts；后端发送时回 400 CCL_REMOVED）。客人不受影响。</p>
<p><b>改后：</b>只挡有红卡那台车上的司机、助理和导游，在名单里写原因、不能勾；别的车照发。手动（Step 1、Step 2）和 Hoover 自动发都照这条。红框的写法照 G368 按车挡那个红框。后端编号 G498。</p>
${fig("06-red-card","手动 Step 2：768 有红卡。车头挂红色「Removed by CCL (red card)」，Marco D. 和助理 Lena P. 灰掉写原因、不能勾；这台车的客人照发（见新题 ②）。1328 照常勾着。")}
${fig("06b-red-confirm","确认框：红框写出因为红卡不发的人。黄框写今天别处还没收到的人，也标出 red card。","small2")}
${fig("06c-red-step1","Step 1：当天两张红卡，红框列出两台车。有红卡那两台车上的司机（Lena、Marco、Sam）和导游（Kai）不能勾，别人照常勾、Send texts now 能点。Marco 当天还开一个 Private Tour（3110，没有红卡），图里照推荐也先不发他，见新题 ①。")}
${fig("09c-auto-red","Hoover 自动发：1852 有红卡。8:30 时 1840 的司机和两台车的客人都发了，Sam W. 没发，写原因；同时给当班的人发 Notice（Recent runs 见第 4 节）。红卡处理完以后，Sam 要在 Step 1 手动发。")}
${phones([["m6-red","手机：Step 2 有红卡的车"]])}
<p class="src">改后的红框文字（英文原文）：「1 vehicle was removed by CCL (red card). The driver and relay assistant on it won’t be texted until you remove it or change it to another vehicle on the Assign tab, Save, then Refresh. Its guests and everyone else are sent as usual.」名单里每人的原因：「Not until vehicle 768 is fixed: CCL removed it (red card)」。</p>

<h2 id="auto">4. Hoover 每天自动发</h2>
<p>Settings › Auto Send 多一张卡，默认关着，只有 Super Admin 能改。你试过、觉得可以了再打开。</p>
<p><b>12-29 晚改：</b>时间默认 8:30 AM；多一个 Guides 勾（导游收导游页的链接），默认勾上。</p>
<p><b>颜色（12-29 改）：</b>卡片和 Recent runs 里的 Drivers 改成蓝色标签、Guides 紫色标签，跟 Send 页名单里的司机同色，客人的字不变。Hoover 名单本身的颜色看<a href="#together">第 2 节第一张图</a>。</p>
${fig("08-auto","新的卡。时间可以改。时间下面写明：到点时关着，那天就不发，之后再打开也不补，从下一次到点开始。","small2")}
${fig("09-runs","每天发了什么，写在同一页的 Recent runs。Jan 8：Bus 1852 有红卡，那台车的司机、导游不发，客人和别的车照发。Jan 7：一台车没司机，那台不发。Jan 5：导游页关着，导游都没发。三种都给当班的人发 Notice。")}
${fig("09b-sent-by-auto","自动发过以后，Send 页名单里的发送人写 Auto send，不写人名。司机和客人都算已经发过，不会再发；要重发就勾 Send anyway。")}
<ul><li>发给客人、司机、导游（第 5 题 B）。导游的链接跟 Step 1 手动发的一样，查重也跟手动一样。</li><li>有红卡的那台车：司机、导游不发，客人和别的车照发，发 Notice（第 6 题）。</li><li>只发还没发过的人。早上已经手动发过的，不会再收到一次（前一晚发的有一个例外，见<a href="#decided">第 8 节</a>）。</li><li>用的是 8:30 那一刻已经存好的排车。之后才换的司机，会出现在第 3 节那行红字里，要手动发。</li><li>到点时开关是关着的，那天就不发；过后再打开也不补，从下一次到点开始。</li><li>当天没有 Hoover 就什么都不做。</li></ul>

<h2 id="phone">5. 手机</h2>
${phones([["m1-send","一起发"],["m2-confirm","确认框"],["m3-fail","司机没发到"],["m5-step1","谁还没收到 + 司机表"],["m4-auto","Hoover 自动发的卡"]])}

<h2 id="old">6. 旧功能对照：都保留</h2>
${tbl(["现在有的","做好以后"],[
["司机表和 Send texts now","保留在 Step 1，当天全部司机都在"],
["导游表、链接后面加一句话","保留，不动。手动发的 Step 2 名单不列导游（第 10 题 A）"],
["已经发过的司机，在 Step 1 照旧勾着","改成不勾（第 8 题 A）"],
["发过的客人不再发，Send anyway 重发，按酒店、整块全选","保留。司机也用同样的 Send anyway"],
["红卡：当天全部司机、导游都不能发","改成只挡有红卡那台车的司机、导游（第 6 题），客人照发"],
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
["导游、导游电话","Assign 上存好的排车、Human Resource","导游短信里的链接（手动在 Step 1；自动发也发）"],
["红卡","Dispatch 上 CCL 去掉、还没删 / 没换车号的车（后端每次现算）","Step 1、Step 2 里那台车的司机、导游行写原因；自动发跳过他们并发 Notice"],
["自动发的时间和开关","Settings › Auto Send（默认 8:30 AM，关）","每天的 Hoover 发送、Recent runs、Notice"]])}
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
<li><b>自动发默认 8:30 AM（你第 4 题定的），最晚能设到 9:00 AM。</b>再晚存不进去。撞上有人正在手动发时最多等到 8:40，仍早于近两周最早一站 9:15。</li>
<li><b>这条 Notice 什么时候能按 Got it：</b>还来得及发的时候不能按，发出去以后自己消失。过了接客时间、发也没用了，才可以按 Got it 关掉。</li>
<li><b>太晚就不补发。</b>到点时系统出了问题，恢复时已经过了最早一站的接客时间，就不发了，改发 Notice。</li>
<li><b>碰上有人正在手动发，</b>自动发等一会儿再试；还是不行就发 Notice。</li>
<li><b>已经收到的司机和客人，自动发会跳过。</b>想重发要手动。</li>
<li><b>只有一个例外：前一晚发的司机链接。</b>链接 12 小时有效，如果到最早一站接客时已经过期，自动发会给这位司机再发一条。最近 22 天没有出现过这种情况。</li></ul>

<h2 id="need">9. 需要后端做的</h2>
<ul><li>下面这些，后端看过，都可以做。</li>
<li>司机、导游名单里每台车加上排车编号和班次代码，页面才能把司机放到对的车下面，也才能挡住没存的 Morning Relay。</li>
<li>手动发司机短信时防重发：带上看名单的时间，那之后别人已经发过的就跳过。每发一位记一次。这只挡得住页面上名单是旧的；重新打开页面再发的挡不住，要靠第 8 题 A 的「默认不勾」。</li>
<li>红卡按车挡（G498）：driver-notice / guide-notice 的 ccl_removed 每台车要带排车编号，只挡那台车上的人，发送时不再整批 400；Hoover 自动发也照这条。</li><li>Hoover 自动发多发导游（send_guides，默认 true）；Recent runs 多 guides、guides_held。</li><li>Hoover 每天自动发：设置（默认 08:30）、开关、只补没发的、没排齐的车不发、撞上手动发时等一会儿再试、发 Notice、写进 Recent runs。</li>
<li>现有的自动发送到点后 60 分钟内都会补发。Hoover 要另外限制，不能补到接客以后。</li></ul>

<h2 id="howto">10. How to use 要跟着改的句子（英文原文）</h2>
<p>前端准备稿里 How to use 的改后句子（docs/handoffs/2026-12-29/G491_How_to_use_英文稿），照你的答案再改这几句。那份稿子没写死 8:00，所以第 4 题不用改字。</p>
${tbl(["哪一条","改成"],[
["Auto Send › Hoover 第 1 条","Hoover Dam morning reminder: every day at the send time (8:30 AM unless you change it), guests on that day’s Hoover Dam tour get the morning pickup reminder (text and email), and their drivers and guides get the link to their page. It uses the schedule saved on Dispatch at that time. If there is no Hoover Dam tour that day, nothing happens."],
["Auto Send › Hoover 第 3 条","Only guests, drivers and guides not sent yet for the day get it. To send again by hand, use Send anyway on Dispatch (guides: Step 1). The only exception: a driver or guide texted the night before gets a new text if their link will have expired by the first pickup. If you change a driver or guide after the send time, text them from Dispatch."],
["Auto Send › Hoover 第 4 条","A bus that isn’t complete is not sent; the other buses still go out. If CCL removed a Hoover Dam bus that is still on Dispatch (red card), the driver and guide on that bus are not texted, but its guests and the other buses still go out."],
["Dispatch › Step 1，新加一条","If CCL removed a vehicle that is still on Dispatch (red card), a red box lists it. Only the drivers and guides on that vehicle can’t be texted until you remove it or change it to another vehicle on the Assign tab, Save, then Refresh. Everyone else can be texted as usual."],
["Dispatch › Step 2，新加一条","A driver on a vehicle removed by CCL (red card) is greyed out with the reason and is not texted. The guests on that vehicle and everyone else are sent as usual."]])}
<h2 id="answered">11. 你 12-29 在表里答过的（照这些改了）</h2>
${tbl(["题","你的答案","样稿里改了什么"],[
["3 颜色","A","司机淡蓝、导游淡紫、客人不变，已在图里"],
["4 几点","8:30 AM","卡上默认 8:30，图和文字里的 8:00 都改了；最晚 9:00 不变"],
["5 自动发给谁","B 客人、司机、导游","卡上多 Guides 勾，Recent runs 多导游"],
["6 红卡","A，备注「我不是已经改成哪台车有红卡才不发哪台车么，怎么规矩又回滚了」","红卡改成按车挡，手动和自动都画了（第 3½ 节）"],
["7 做哪些","A 两样都做","不变"],
["8 发过的司机","A 默认不勾","图本来就是不勾"],
["9 没发过的司机","备注「relay收工发。还保持现在的1st round和2nd round」","<b>我们的理解：</b>「收工」是「手工」。relay 照旧手动发、分 1st / 2nd Round，不自动发；没发过的司机照线上全部勾上。自动发只管 Hoover，不变。理解错了请说。"],
["10 手动名单放导游","A 不放","Step 2 名单和确认框里的导游行去掉了"],
["11 动手","先等等","没写代码"]])}
<h2 id="q">12. 新题（2 道，都是红卡按车挡以后才有的）</h2>
${q("q1","① 同一位司机（或导游）当天既在有红卡的车上、又在没红卡的车上，发不发？","一张红卡就全天司机、导游都不发（relay-panel.tsx CclRemovedBlock、lib/ccl-removed.ts），所以没有这个问题。改成按车挡以后才会碰到：短信里只有一个链接，司机页会列出他当天所有的车，包括有红卡的那台。例子：图里的 Marco D. 开 1st Round 768（红卡）和 Private Tour 3110。",["<b>A. 先不发这个人</b>，等红卡处理完再发（图里画的）","<b>B. 照发</b>，司机页上不显示有红卡的那台车（司机页要改）","<b>C. 照发</b>，司机页照列全部车，包括有红卡的那台"],"A。红卡那台车上的信息可能是错的，先挡住最稳；红框、确认框和最上面那行红字都写着他的名字，不会忘。B 要多改司机页。")}
${q("q2","② 有红卡那台车上的客人，照发吗？","红卡只挡司机和导游，客人照发（前端 relay-panel.tsx 的红框只在 Step 1 司机、导游表；后端准备稿第 2 节引 relay_pull 路由 RT:545-550，那几行我没再逐行核）。你说的「哪台车有红卡才不发哪台车」，可能指那台车的客人也不发。",["<b>A. 客人照发</b>：只挡司机和导游（现在的规矩，图里画的）","<b>B. 那台车的客人也不发</b>，等红卡处理完；手动发要勾 Send anyway 才发，自动发跳过并发 Notice"],"A。客人提醒写的是接客时间和地点，换车一般不影响（提醒里带不带车号，未核）；Hoover 自动发如果挡客人，处理晚了客人就收不到。")}
</main></body></html>`;
fs.writeFileSync(path.join(D,"index.html"),html.replace("</style>",".small2 img{max-width:min(100%,760px)}</style>"));
