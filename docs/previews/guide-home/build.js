// 出导游首页样稿。node build.js <有 components/field/*.css 的仓库> <输出 index.html>
const fs = require("fs"), path = require("path"); const [, , SRC, OUT] = process.argv;
const css = ["field.css", "availability.css"].map((f) => fs.readFileSync(path.join(SRC, "components/field", f), "utf8").replace(/\r/g, "")).join("\n");
const T = (s) => `<span class="tb">${s}</span>`, tu = T("我们推的，不对请说");
// 客人邮件 / 客人页现在用的那张 NPE logo（后端 operator_profile.py 的 logo_url），原样不改。
const logo = "data:image/png;base64," + fs.readFileSync(path.join(__dirname, "npe-logo.png")).toString("base64");
// 手机里的页面：同一份代码画能点的那台和下面每张图。
const app = `
const DAY=864e5,iso=t=>new Date(t).toISOString().slice(0,10),ms=d=>Date.parse(d+"T00:00:00Z"),TODAY="2026-12-31",TMR="2027-01-01",FIRST="2027-01-03";
const MN=["January","February","March","April","May","June","July","August","September","October","November","December"],DN=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const DG="Driver + Guide",NS="Role not set";
const PLAN={"2027-01-01":["South Rim",DG,"Sprinter · Van 7"],"2027-01-02":["Lower Antelope Canyon & Horseshoe Bend",NS],"2027-01-04":["South Rim","Guide"],"2027-01-05":["West Rim",DG],"2027-01-07":["Zion","Guide"]};
const fresh=o=>({screen:"home",tour:true,greet:"morning",month:"2027-01",saved:{"2026-12-28":"available","2027-01-05":"available","2027-01-06":"off"},draft:{},picked:[],msg:"",tone:"",num:"",code:"",err:"",note:"",...o});
const shift=(m,n)=>{const d=new Date(m+"-01T00:00:00Z");d.setUTCMonth(d.getUTCMonth()+n);return iso(d).slice(0,7)};
const brand=()=>'<div class="bl"><img alt="" src="'+LOGO+'"><p>National Park Express</p></div>';
const bar=out=>'<div class="topbar"><div class="brand"><span class="logo">NPE</span><span class="tag">Guide</span></div>'+(out?'<button type="button" class="signout" data-a="out">Sign out</button>':"")+"</div>";
function cal(s){const [y,m]=s.month.split("-").map(Number),n=new Date(Date.UTC(y,m,0)).getUTCDate(),lead=new Date(Date.UTC(y,m-1,1)).getUTCDay(),c=Object.keys(s.draft).length,p=s.picked.length;let g="<span></span>".repeat(lead);
 for(let i=1;i<=n;i++){const d=s.month+"-"+String(i).padStart(2,"0"),v=s.draft[d]||s.saved[d];g+='<button type="button" data-d="'+d+'" class="av-day av-'+(v==="available"?"on":v==="off"?"off":"none")+(s.draft[d]?" av-draft":"")+(s.picked.includes(d)?" av-picked":"")+(d<FIRST?" av-locked":"")+'">'+i+"</button>"}
 return '<section class="hm"><h2>My availability</h2><div class="av-nav"><button type="button" data-a="m-" aria-label="Previous month">‹</button><strong>'+MN[m-1]+" "+y+'</strong><button type="button" data-a="m+" aria-label="Next month">›</button></div><div class="av-legend"><span class="av-k av-on">Available</span><span class="av-k av-off">OFF</span><span class="av-k av-none">Not answered</span></div><div class="av-dow">'+DN.map(x=>"<span>"+x+"</span>").join("")+'</div><div class="av-grid">'+g+'</div><p class="av-msg">Tap one or more days, then pick Available or OFF.</p><div class="av-row"><button type="button" class="av-b av-on" data-a="on" '+(p?"":"disabled")+'>Available</button><button type="button" class="av-b av-off" data-a="off" '+(p?"":"disabled")+'>OFF</button></div><div class="av-row"><button type="button" class="av-b av-undo" data-a="undo" '+(c?"":"disabled")+'>Undo changes</button><button type="button" class="av-b av-save" data-a="save" '+(c?"":"disabled")+">"+(c?"Save "+c+(c>1?" days":" day"):"Save")+'</button></div><p class="av-msg'+(s.tone?" av-"+s.tone:"")+'" role="status">'+s.msg+"</p></section>"}
function sched(s){let r="";for(let i=1;i<=7;i++){const t=ms(TODAY)+i*DAY,d=iso(t),x=new Date(t);let p=s.plan==="none"?null:PLAN[d];if(d===TMR&&s.plan==="wait")p=["South Rim",DG];if(d===TMR&&s.plan==="relay")p=["Morning relay","Relay driver","Sprinter · Van 3"];if(!p)continue;
  const go=d===TMR&&p[2]&&p[1]!=="Relay driver",cells='<span class="hs-d">'+DN[x.getUTCDay()]+", "+MN[x.getUTCMonth()].slice(0,3)+" "+x.getUTCDate()+'</span><span class="hs-t">'+p[0]+'</span><span class="'+(p[1]===NS?"ns":"rl")+'">'+p[1]+'</span><span class="hs-a">'+(go?"›":"")+"</span>"+(d===TMR&&p[2]?'<span class="hs-v">'+p[2]+"</span>":"");
  r+="<li>"+(go?'<button type="button" class="hs-r" data-a="list">'+cells+"</button>":'<div class="hs-r">'+cells+"</div>")+"</li>"}
 return '<section class="hm"><h2>My schedule</h2>'+(r?'<ul class="hs">'+r+"</ul>":'<p class="hm-e">No tours in the next 7 days</p>')+"</section>"}
function task(s){return '<section class="hm'+(s.tour?" hm-t":"")+'"><h2>Today\\u2019s task</h2><p class="hm-s">Thursday, December 31</p>'+(s.tour?'<button type="button" class="tt" data-a="list"><span class="hk-t">West Rim<small class="rl">Guide</small><small>Bus A · Sprinter · Van 12</small></span><span class="hs-a">›</span></button><div class="av-row tr"><button type="button" class="tk" data-a="list">All guests boarded</button><button type="button" class="tk" data-a="list">Confirm lunch</button></div><p class="hm-s">Add-on buttons show on the guest list after you tap Boarded.</p>':'<p class="hm-e">No tour today</p>')+"</section>"}
function view(s){
 if(s.screen==="login")return '<div class="fld"><main>'+brand()+'<section class="hm sgn"><h1>Sign in</h1><label>Mobile number<input data-i="num" type="tel" inputmode="tel" autocomplete="tel" placeholder="(702) 555-0100" value="'+s.num+'"></label>'+(s.err?'<p class="gl-err" role="alert">'+s.err+"</p>":"")+'<button type="button" class="av-b av-save" data-a="code">Text me a code</button><p class="hm-s">Use the number the office has for you.</p></section></main></div>';
 if(s.screen==="code")return '<div class="fld"><main>'+brand()+'<section class="hm sgn"><h1>Enter the code</h1><p class="hm-s" role="status">'+(s.note||"If this number is on file, we texted a code.")+'</p><label>Code<input data-i="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" value="'+s.code+'"></label>'+(s.err?'<p class="gl-err" role="alert">'+s.err+"</p>":"")+'<button type="button" class="av-b av-save" data-a="in">Sign in</button><div class="av-row"><button type="button" class="av-b av-undo" data-a="resend">Send a new code</button><button type="button" class="av-b av-undo" data-a="back">Use another number</button></div><p class="hm-s">No text? Call the office.</p></section></main></div>';
 if(s.only)return '<div class="fld"><main>'+(s.only==="cal"?cal(s):sched(s))+"</main></div>";
 const a=cal(s),b=sched(s),c=task(s);return '<div class="fld">'+bar(1)+'<main><section class="hello"><h1>Good '+s.greet+', ZZ Test Guide</h1><p class="date">Thursday, December 31</p></section>'+(s.tour?c+b+a:b+c+a)+"</main></div>"}
`;
const live = `
const P=document.getElementById("live"),$=i=>document.getElementById(i);let S=fresh({screen:"login"}),signed=false;
document.querySelectorAll("[data-pic]").forEach(e=>{e.innerHTML=view(fresh(JSON.parse(e.dataset.pic)));e.inert=true});
const say=t=>{$("say").textContent=t};
const draw=()=>{const y=P.scrollTop;P.innerHTML=view(S);P.scrollTop=y;document.querySelectorAll("[data-set]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.set==="tour"+ +S.tour||b.dataset.set===S.greet))};
const leave=()=>!Object.keys(S.draft).length||confirm("The days you changed are not saved yet. Leave without saving them?");
P.addEventListener("input",e=>{S[e.target.dataset.i]=e.target.value});
P.addEventListener("click",e=>{const b=e.target.closest("button");if(!b||b.disabled)return;const d=b.dataset.d,a=b.dataset.a;say("");
 if(d){if(d<FIRST){S.msg="This week is locked. Call the office to change it.";S.tone="err"}else{S.picked=S.picked.includes(d)?S.picked.filter(x=>x!==d):[...S.picked,d];S.msg=S.tone=""}}
 else if(a==="m-"||a==="m+"){S.month=shift(S.month,a==="m+"?1:-1);S.picked=[];S.msg=S.tone=""}
 else if(a==="on"||a==="off"){const v=a==="on"?"available":"off";S.picked.forEach(x=>{if(S.saved[x]===v)delete S.draft[x];else S.draft[x]=v});S.picked=[];S.tone="";S.msg=Object.keys(S.draft).length?"Not saved yet. Tap Save.":""}
 else if(a==="undo"){S.draft={};S.picked=[];S.msg=S.tone=""}
 else if(a==="save"){Object.assign(S.saved,S.draft);S.draft={};S.picked=[];S.msg="Saved.";S.tone="ok"}
 else if(a==="code"){const n=S.num.replace(/\\D/g,"").replace(/^1(?=\\d{10}$)/,"");if(n.length<10)S.err="Enter your 10-digit mobile number.";else{S.known=n==="7025550100";S.screen="code";S.err=S.code=S.note="";P.scrollTop=0}}
 else if(a==="in"){S.note="";if(S.known&&S.code==="123456"){signed=true;S.screen="home";S.err="";P.scrollTop=0}else S.err="That code is wrong or expired. Try again, or send a new code."}
 else if(a==="resend"){S.code=S.err="";S.note="If this number is on file, we texted a new code."}
 else if(a==="back"){S.screen="login";S.code=S.err=S.note=""}
 else if(a==="out"){if(leave()){signed=false;S=fresh({screen:"login",tour:S.tour,greet:S.greet})}}
 else if(a==="list"){if(leave()){S.draft={};S.picked=[];S.msg=S.tone="";say("这里进客人名单那一页，就是另一份样稿里的导游页。样稿停在主页。")}}
 draw()});
document.querySelectorAll("[data-set]").forEach(b=>b.onclick=()=>{say("");const v=b.dataset.set;if(v.startsWith("tour"))S.tour=v==="tour1";else S.greet=v;if(S.screen!=="home"){S.screen="home";signed=true}P.scrollTop=0;draw()});
$("re").onclick=()=>{if(!leave())return;S=fresh({screen:signed?"home":"login",tour:S.tour,greet:S.greet});P.scrollTop=0;say(signed?"已经登录过，直接进主页。":"还没登录过，先到登录页。");draw()};
$("other").onclick=()=>{S=fresh({screen:"login",tour:S.tour,greet:S.greet});signed=false;P.scrollTop=0;say("别人的手机没登录过，只看到登录页。");draw()};draw();`;
const pic = (t, c, o) => `<div><h3>${t}</h3><p>${c}</p><div class="ph" data-pic='${JSON.stringify(o)}'></div></div>`;
const gal = (...l) => `<div class="gal">${l.join("")}</div>`;
const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>导游页面新架构样稿</title><style>
*{box-sizing:border-box}h1,h2,h3,p,ul,ol{margin:0;padding:0}button,input{font:inherit;cursor:pointer}input{cursor:text}
${css}
.fld{min-height:100%!important}.fld .topbar{position:static}.fld .signout{background:none}
.fld .hm{border:1px solid var(--line);border-radius:14px;background:var(--panel);padding:14px;margin-bottom:12px}.fld .hm-t{background:#10243b;border-color:rgba(59,130,246,.45)}.fld .hm h2{font-size:17px;font-weight:700;color:#fff}.fld .hm-s{font-size:13px;color:#cbd5e1;margin-top:2px}.fld .hm .av-msg{margin:10px 0 8px}.fld .hm .av-grid{min-height:0}
.fld .hm ul{list-style:none}.fld .hm li{border-top:1px solid var(--line)}.fld .hs-r{display:grid;grid-template-columns:72px minmax(0,1fr) auto 10px;column-gap:8px;align-items:center;width:100%;min-height:48px;padding:6px 0;border:0;background:none;color:#fff;font-size:14px;text-align:left}.fld .hs-r .rl{color:#7ab3e0}.fld .hs-r .ns{color:#fca5a5}.fld .hs-a{font-size:20px;line-height:1;color:#fff;text-align:right}.fld .hs-v{grid-column:2/-1;font-size:12.5px}.fld .tt{display:flex;justify-content:space-between;align-items:center;width:100%;margin:10px 0;padding:10px 14px;border-radius:10px;border:1px solid rgba(34,197,94,.55);background:rgba(34,197,94,.14);color:#fff;text-align:left}.fld .tt .hk-t{display:block;margin:0}.fld .hs-d{color:var(--amber);font-weight:600;white-space:nowrap}.fld .hs-t{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fld small.rl{color:#7ab3e0;font-weight:600}.fld small.ns{color:#fca5a5}.fld .hs{margin-top:10px}
.fld .hk-t{font-size:22px;font-weight:700;color:#fff;margin:8px 0 4px}.fld .hk-t small{display:block;font-size:13px;font-weight:400}.fld .tk{display:flex;justify-content:space-between;align-items:center;width:100%;min-height:52px;margin-top:8px;padding:0 14px;border-radius:10px;border:1px solid rgba(34,197,94,.55);background:rgba(34,197,94,.14);color:#fff;font-size:15.5px;font-weight:600}.fld .tr{gap:8px;margin:0}.fld .tr .tk{flex:1;justify-content:center;padding:4px 6px;font-size:14px;line-height:1.3}.fld .hm-t>.hm-s:last-child{margin-top:10px}.fld .sgn .av-row{margin:0}.fld .hm-e{font-size:15px;color:#fff;margin-top:10px;padding-top:12px;border-top:1px solid var(--line)}
/* 日历：照员工 Schedule 的发光边（components/schedule/config.ts SHIFT_CARDS 的 grey / rose / amber + globals.css .sched-glow） */
.fld .hm .av-none{--g:#e5e7eb;color:#fff}.fld .hm .av-on{--g:#fb7185;color:#fda4af}.fld .hm .av-off{--g:#fbbf24;color:#fcd34d}.fld .hm .av-legend .av-k{color:#fff}
.fld .hm .av-day,.fld .hm .av-b.av-on,.fld .hm .av-b.av-off,.fld .hm .av-k::before{background:transparent;border:1px solid var(--g);box-shadow:0 0 7px color-mix(in srgb,var(--g) 50%,transparent),inset 0 0 10px color-mix(in srgb,var(--g) 16%,transparent)}
.fld .hm .av-day.av-draft{border-style:dashed;border-width:2px}.fld .hm .av-day.av-locked{box-shadow:none;border-color:color-mix(in srgb,var(--g) 45%,transparent)}
.fld .bl{text-align:center;padding:26px 0 2px}.fld .bl img{width:112px;height:auto;display:inline-block}.fld .bl p{font-size:20px;font-weight:700;color:#fff;margin-top:8px}.fld .sgn{margin-top:18px;display:grid;gap:14px;padding:20px 16px}.fld .sgn h1{font-size:23px;color:#fff}.fld .sgn label{display:grid;gap:6px;font-size:14px;color:#fff}.fld .sgn input{min-height:50px;border-radius:10px;border:1px solid var(--line-2);background:#06101c;color:#fff;padding:0 14px;font-size:18px;width:100%}.fld .sgn .gl-err{margin:0}
body{margin:0;background:#eef1f5;color:#1b2430;font:16px/1.7 "Microsoft YaHei",sans-serif}.pg{max-width:1260px;margin:0 auto;padding:28px 20px 60px}.pg>h1{font-size:26px;margin-bottom:8px}.pg>h2{font-size:20px;margin:42px 0 12px}.pg>p{max-width:840px;margin-bottom:10px}.q{border-left:4px solid #1b2430;padding:4px 14px}
.ph{border:8px solid #111;border-radius:28px;overflow:hidden;background:#06101c;font-family:"Segoe UI",sans-serif;line-height:1.5;width:100%;max-width:406px}#live{height:800px;overflow:auto;flex:none}.try{display:flex;flex-wrap:wrap;gap:32px;align-items:flex-start;margin-top:18px}.side{flex:1 1 300px;max-width:520px}.side p{margin:0 0 8px}.side .bt{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 18px}.side button{border:1px solid #b9c3d0;border-radius:8px;background:#fff;padding:8px 14px;color:#1b2430}.side button[aria-pressed=true]{border-color:#1b2430;box-shadow:inset 0 0 0 1px #1b2430;font-weight:700}#say{min-height:54px;font-weight:700}
.gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),406px));gap:28px;align-items:start;margin-top:16px}.gal h3{font-size:17px}.gal>div>p{font-size:14.5px;margin:2px 0 10px}
.tb{display:inline-block;background:#fff0b8;border-radius:4px;padding:0 7px;font-size:13px;white-space:nowrap}table.d{border-collapse:collapse;width:100%;max-width:1060px;background:#fff}table.d td,table.d th{border:1px solid #c9d1dc;padding:8px 11px;text-align:left;vertical-align:top;font-size:15px}table.d th{background:#e2e7ee}.sc{overflow-x:auto}.pg ul.l,.pg ol.l{padding-left:22px;max-width:840px}.pg .l li{margin-bottom:6px}
.sms{background:#fff;border-radius:16px;padding:12px 16px;max-width:460px;font:15px/1.5 "Segoe UI",sans-serif;word-break:break-word}.hr{background:#fff;border:1px solid #d5dae1;border-radius:12px;padding:18px;max-width:560px;font:14px/1.5 "Segoe UI",sans-serif;color:#1a1a1a;margin-top:10px}.hr h4{font-size:12px;color:#667;margin:0 0 8px;text-transform:uppercase}.hr .g2{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-bottom:16px}.hr .f b{display:block;font-size:12px;font-weight:600;margin-bottom:3px}.hr .f span{display:block;border:1px solid #cfd5dd;border-radius:7px;padding:7px 10px}.hr .hi span{border-color:#c98a00;background:#fffaeb}.hr .rd{display:inline-block;border:1px solid #b3261e;color:#b3261e;border-radius:7px;padding:6px 13px;margin-top:8px}.hr small{color:#556}.two{display:flex;gap:22px;flex-wrap:wrap}.two>div{flex:1 1 340px;max-width:560px}.ros{border-collapse:collapse;min-width:760px;font:13.5px/1.45 "Segoe UI",sans-serif;color:#1c1917}.ros th,.ros td{border:1px solid rgba(0,0,0,.2);padding:8px 10px;text-align:left;vertical-align:top}.ros th{background:#0d1b2e;color:#fff}.ros td{background:#e6ebf0}.ros small{display:block;font-size:12px;opacity:.85}.ros .sl{display:block;width:max-content;margin-top:4px;border:1px solid #64748b;border-radius:5px;background:#fff;padding:2px 8px;font-size:12.5px}.ros .no{border-color:#a01414;color:#a01414}.ros .mn{display:block;width:150px;margin-top:2px;background:#fff;border:1px solid #64748b;border-radius:5px}.ros .mn i{display:block;font-style:normal;padding:4px 8px;font-size:12.5px}.ros .ad{color:#2c6239;font-weight:600}code{font-size:13px;word-break:break-all}
</style></head><body><div class="pg">
<h1>导游页面的新架构</h1>
<p class="q">你的原话：「我们来设计一下整个导游页面的架构吧，第一页是登录页，第一次用需要登录，我来给他们设置好，就用电话就好了。第一次登录以后每次就点链接或者刷新就可以了。登录进去以后看到的是他的主页面，第一是my availability -- 一个月的日历。第二是my schedule - 一周的排班， 第三是today‘s task」</p>
<p style="margin-top:12px">这是样稿，还没写代码，名字、号码和日期都是编的。标 ${tu} 的是我们加的。</p>
<p class="q">还有：「登录页加上NPE的logo和公司名」「也要问候该导游」</p>
<p class="q">「导游的schedule里头要加一个role，因为很多人可以做driver guide」</p>
<p class="q">「导游的schedule明天排第一个，然后往下排一周的时间，通常车型车号只有头一天晚上才知道，所以明天之后的不用放上去，格式就是Date tour name，role就好了」</p>
<p class="q">「我说了把这3个字段排一行，然后不需要单独弄一个guest list，点击这一行就可以进入这个团了。然后把my schedule放在日历前面，日历放最下」</p>
<p class="q">「把格子全部透明，没有选择的日子就是发光的灰色边，可以工作的日子就是发光的红色边，黄色就off」</p>
<p class="q">你后来定的：「用短信验证码，当天有团就排最上面，其他先不加」</p>
<h2>先点一遍</h2>
<div class="try"><div class="ph" id="live"></div><div class="side"><p id="say" role="status"></p>
<p>登录：填 702 555 0100，验证码填 123456。填别的验证码，看填错的样子；填别的号码，就是号码不在 HR 里，收不到验证码。</p>
<p><b>今天有没有团</b></p><div class="bt"><button type="button" data-set="tour1">有团</button><button type="button" data-set="tour0">没团</button></div>
<p><b>问候</b> ${tu}</p><div class="bt"><button type="button" data-set="morning">中午以前</button><button type="button" data-set="afternoon">中午到下午 5 点</button><button type="button" data-set="evening">下午 5 点以后</button></div>
<p><b>再打开一次</b></p><div class="bt"><button type="button" id="re">点链接或刷新</button><button type="button" id="other">把链接转给别人</button></div>
<p>日历里点几天，再点 Available 或 OFF，按 Save 才存。没存就去点团名或 Sign out，会先问一句。1 月 2 日以前是锁住的。</p></div></div>
<h2>第一次用：登录</h2>
${gal(pic("1. 填手机号", "第一次打开看到这一页。上面是 NPE 的 logo 和公司名，只填手机号，不用用户名和密码。", { screen: "login" }), pic("2. 填短信里的验证码", "系统往这个号码发验证码，填对就进主页。没收到可以按 Send a new code 重发。", { screen: "code" }), pic("3. 验证码错了或过期", "出红字。可以再填一次，或者重发。", { screen: "code", code: "482913", err: "That code is wrong or expired. Try again, or send a new code." }), pic("4. 号码不在 HR 里", "看到的字跟第 2 张一样，但收不到短信。页面不说这个号码有没有登记，免得外人拿来试谁是导游。真的导游没收到，就照下面那句打电话给办公室。", { screen: "code" }))}
<h2>登录以后：主页</h2>
<p>最上面先问候这位导游，下面是日期。早上写 Good morning，中午起写 Good afternoon，下午 5 点起写 Good evening，按拉斯维加斯时间 ${tu}。</p>
<p>日历一直在最下面。带团当天：Today’s task、My schedule、My availability。没团的日子：My schedule、Today’s task（写 No tour today）、My availability。</p>
<p><b>日历的颜色：</b>格子全部透明，用员工 Schedule 的发光边。没选是灰边，Available 是红边，OFF 是黄边，图例和两个键同样。锁住的日子淡下去、不发光；改了没存的用虚线边；正点选的外面加一圈蓝框 ${tu}。</p>
${gal(pic("带团当天", "Today’s task 在最上，早上打开就看到今天的团。下面是从明天起七天的排班，日历在最下。", {}), pic("今天没团", "排班在最上，然后是 No tour today，日历在最下。", { tour: false }), pic("选了两天，还没存", "虚线边的是没存的。按 Save 才存，没存就离开会先问。", { tour: false, draft: { "2027-01-12": "off", "2027-01-13": "off" }, msg: "Not saved yet. Tap Save." }), pic("正在点选", "点中的日子外面多一圈蓝框，再按 Available 或 OFF。", { only: "cal", picked: ["2027-01-19", "2027-01-20"] }), pic("明天的车还没排", "Dispatch 还没排好车时，明天那一行不写车型车号，也不放别的字；客人还没分到车，所以这一行右边没有 ›，点了没反应。排好了自动出现。", { only: 1, plan: "wait" }), pic("明天只开 relay", "只开车、只开 relay 的班也列出来，Role 写清楚。", { only: 1, plan: "relay" }), pic("七天都没有班", "只写一句 No tours in the next 7 days。这句字是我们推的，不对请说。", { only: 1, plan: "none" }))}
<p style="margin-top:16px"><b>Today’s task：</b>点团名那一块，进今天的客人名单和上车，右边有 ›。下面一排是 All guests boarded 和 Confirm lunch ${tu}，有人标了 No show 时写 Rest of guests boarded，跟导游页一样。自费键要先把客人标成 Boarded 才出现，所以这里只写一句提示。</p>
<p><b>Role：</b>My schedule 每一行、Today’s task 的团名下面，都写他当天做什么：Guide、Driver + Guide、Driver 或 Relay driver。</p>
<p><b>My schedule：</b>明天排第一个，往下到第七天。每天一行，日期、团名、Role 三栏并排；团名太长就用省略号，Role 一定写全。明天那一行下面加一行小字写车型车号，Dispatch 排好车才出现。没班的日子不列，今天的只在 Today’s task。</p>
<p>只开车、只开 relay 的那天也列进来 ${tu}，不然司兼导会以为那天没班。</p>
<p><b>点一行就进这个团。</b>能点的只有明天那一行，而且要 Dispatch 排好车以后，右边有 ›。后天起的行还没分车，没有名单可看，所以没有 ›，点了没反应 ${tu}。只开 relay 的那一行也不能点 ${tu}。</p>
<h2>办公室怎么设置</h2>
<div class="two"><div><p><b>你要做的：把手机号填对。</b>Settings › Human Resource › Profile 里，这位导游的 Position 是 Guide 或 Driver + Guide，Mobile 填他自己的手机号，就能登录，不用另外开账号和密码 ${tu}。</p>
<div class="hr"><h4>Identity</h4><div class="g2"><div class="f"><b>Legal Name</b><span>ZZ Test Guide</span></div><div class="f hi"><b>Mobile</b><span>+1 702 555 0100</span></div></div><h4>Employment</h4><div class="g2"><div class="f hi"><b>Position</b><span>Driver + Guide</span></div><div class="f"><b>Separated On</b><span>&nbsp;</span></div></div></div></div>
<div><p><b>手机丢了或者换人用：</b>在同一页加一个键，把他登录过的手机全部登出 ${tu}。他要再用手机号登录一次。</p>
<div class="hr"><h4>Guide phone sign-in</h4>Signed in on 2 phones<br><small>Last sign-in Dec 31, 5:02 AM</small><br><span class="rd">Sign out this guide’s phones</span></div></div></div>
<ul class="l" style="margin-top:14px"><li><b>离职：</b>到了 Separated On 那天，自动登出，也不能再登录 ${tu}。</li><li><b>换了手机号：</b>办公室改 Mobile，他用新号码登录。旧号码马上不能登录，已经登录的手机也登出 ${tu}。</li><li><b>两个人登记了同一个号码：</b>系统分不清是谁，不发验证码，要他打电话给办公室 ${tu}。</li></ul>
<h2>排导游时选 Role ${T("我们推的，正在问你")}</h2>
<p>后天起的班，在 CCL 名单到之前，只有办公室排的 Guides 表。那张表现在没有存 Role，所以要在排人的时候选。位置在 7 Days Forecast › Guides › Guide roster，名字下面多一行。</p>
<div class="sc"><table class="ros"><tr><th>Date</th><th>Route</th><th>Guests</th><th>Buses</th><th>Guide 1</th><th>Guide 2</th></tr>
<tr><th rowspan="3">Mon Jan 4</th><td>South Rim</td><td>46</td><td>1</td><td>ZZ Test Amy<small>Guide</small></td><td class="ad">+ guide</td></tr>
<tr><td>West Rim</td><td>11</td><td>1</td><td>ZZ Test Ben<span class="sl">Driver + Guide ▾</span></td><td class="ad">+ guide</td></tr>
<tr><td>Lower Antelope</td><td>12</td><td>1</td><td>ZZ Test Cole<span class="sl no">Role not set ▾</span><span class="mn"><i>Guide</i><i>Driver + Guide</i></span></td><td class="ad">+ guide</td></tr></table></div>
<ul class="l" style="margin-top:12px"><li><b>HR 的 Position 是 Guide：</b>自动写 Guide，不用选（Amy）。</li><li><b>Position 是 Driver + Guide：</b>办公室选他当天只带团，还是又开车又带团（Ben）。</li><li><b>没选：</b>这里和导游手机上都写 Role not set，不猜（Cole）。</li><li><b>怎么存：</b>跟排人一样先暂存，按这一页的 Save 才存。</li><li><b>CCL 名单到了以后：</b>照名单上写的为准，这里不能再改。现在名单到了，导游也是只读的。</li></ul>
<h2>链接和短信</h2>
<ul class="l"><li><b>链接所有导游都一样，里面没有身份。</b>谁登录过，是手机自己记着。转给别人，别人只看到登录页。</li><li><b>带团的短信照旧从 Dispatch 发，</b>里面换成这条链接。</li><li><b>「以后都不用登录」有一个限制：</b>浏览器最多记 400 天，每次打开都会重新算，所以常用的人不会被登出。换手机、换浏览器或清掉浏览器资料，要再登录一次。</li><li><b>司兼导也用这个主页，</b>开车那天的客人名单进司机页 ${tu}。纯司机先不动。</li></ul>
<div class="sms">NPE guide Thu Dec 31: https://ops.nationalparkexpress.com/…</div>
<h2>现在是什么样</h2>
<div class="sc"><table class="d"><tr><th>现在</th><th>看的文件</th></tr>
<tr><td>导游有两种进法：点短信链接，12 小时有效，不用登录；或者用用户名和密码登录。代码里没有手机号登录，也没有短信验证码。</td><td><code>后端 services/field_link.py、routers/auth.py</code></td></tr>
<tr><td>短信链接是每人一条，谁拿到谁就能打开他的名单。</td><td><code>后端 services/field_link.py、routers/field.py</code></td></tr>
<tr><td>密码登录 9 小时后失效。账号开了 Stay signed in 的，最多 400 天。</td><td><code>后端 app/auth.py</code></td></tr>
<tr><td>HR 的 Profile 本来就有 Mobile 一格。Team 页上，账号连了 HR 的导游显示的也是这个号，在 Team 页改不了。</td><td><code>前端 components/hr/fields.ts、components/team-permissions/contact-section.tsx</code></td></tr>
<tr><td>My availability 是单独一页，只认账号登录；本周和过去的日子锁住。</td><td><code>后端 routers/guide_availability.py；前端 components/field/availability-view.tsx（还没上线）</code></td></tr>
<tr><td>登录页用的 logo 是客人邮件和客人页现在用的同一张。</td><td><code>后端 services/operator_profile.py</code></td></tr>
<tr><td>Guides 排班表每个人只存日期、团和名字，没有 Role。CCL 名单到了，又开车又带团的人名字下面会写 Driver + Guide，导游变成只读。</td><td><code>后端 services/guide_roster.py、migrations/migrate_v79.sql；前端 components/forecast/guide-roster.tsx</code></td></tr>
<tr><td>导游手机上看不到自己以后的排班。</td><td><code>前端 components/field/guide-view.tsx（还没上线）</code></td></tr></table></div>
<h2>数据从哪来、到哪去</h2>
<div class="sc"><table class="d"><tr><th>数据</th><th>从哪来</th><th>到哪去</th></tr>
<tr><td>是哪位导游</td><td>登录的手机号，对 HR 的 Mobile 和 Position</td><td>主页、客人名单、操作记录、登录记录</td></tr>
<tr><td>问候里的名字</td><td>HR 资料里这位导游的名字；早上、下午、晚上按拉斯维加斯时间</td><td>只在主页最上面显示</td></tr>
<tr><td>My availability</td><td>导游自己填，按 Save 才存</td><td>7 Days Forecast › Guides 的排班和月表，跟现在一样</td></tr>
<tr><td>My schedule，明天</td><td>Dispatch 实际排的车和导游。车型读 Settings › Vehicles 里标成车型的那一栏，没填就只写车号。Dispatch 还没排的，先用 Guides 排班表的团和 Role</td><td>只给导游自己看</td></tr>
<tr><td>My schedule，后天起</td><td>7 Days Forecast › Guides 排班表，办公室一填就算数。只有日期、团名和 Role，到第七天为止</td><td>只给导游自己看</td></tr>
<tr><td>Role，今天和明天</td><td>Dispatch：司机格和导游格是同一个人，就是 Driver + Guide；只在司机格是 Driver；排在 relay 是 Relay driver</td><td>My schedule、Today’s task</td></tr>
<tr><td>Role，后天起</td><td>CCL 名单到了照名单；没到之前，照办公室在 Guides 表选的。只开车的班要等名单到了才知道</td><td>My schedule</td></tr>
<tr><td>Today’s task</td><td>Dispatch 派的车和名单，跟导游页同一份</td><td>上车、午餐、自费照导游页现在的去处</td></tr></table></div>
<p style="margin-top:10px">排班表里的名字对不上 HR 的，那一班不会出现在他的日程里。办公室把名字改对，他才看得到。</p>
<p>导游要填的只有手机号和可工作日。</p>
<h2>需要后端</h2>
<ul class="l"><li>手机号登录：号码对 HR 的 Mobile，只认 Position 是 Guide 或 Driver + Guide 的人。29 位都有号码，其中 1 位跟别人重复，要先在 HR 改。</li><li>短信验证码：几分钟内有效、只能用一次，限制发送和试错次数。号码在不在 HR 里，接口回的内容都一样，只有在的才真发短信。</li><li>每位导游存一份登录记录，能一次登出他所有的手机。需要改数据库（migration），SQL 先给 Annie 看。</li><li>停不停用看 HR 档案，不看登录账号，因为 HR 里 29 位导游和司兼导，有 12 位没有账号。</li><li>主页接口：可工作日、从明天起七天的排班（每班带「能不能进」，明天排好车才给）、今天的团，不带客人资料。可工作日和客人名单都认这个登录。</li><li>Guides 排班表加一栏存 Role，要改数据库，SQL 先给 Annie 看；存的时候核对 HR 的 Position。以前排好的班没有 Role，会写 Role not set。</li><li>主页接口的每一班带 Role；只开车、只开 relay 的班也要给。</li><li>客人名单只在带团当天和前一天打得开，由服务端按拉斯维加斯时间判断。</li><li>Dispatch 发给导游的短信换成统一的 ops 链接。已经发出去的旧链接到时间自己失效。</li></ul>
</div><script>const LOGO="${logo}";${app}${live}</script></body></html>`;
fs.writeFileSync(OUT, html);
