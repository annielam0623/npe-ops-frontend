const $=s=>document.querySelector(s),FIRST="2027-01-10";
const DN=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"],DAYS=Array.from({length:14},(_,i)=>"2027-01-"+(10+i));
const wd=d=>DN[new Date(d+"T00:00:00Z").getUTCDay()],sd=d=>"Jan "+Number(d.slice(8)),T={available:"Available",off:"OFF"};
const clone=x=>JSON.parse(JSON.stringify(x));
const ROWS=[["2027-01-10","West Rim",46,1],["2027-01-10","South Rim",62,2],["2027-01-11","Lower Antelope",38,1]];
function base(){return{tab:"roster",picked:[],draft:{},msg:"",tone:"",adds:[],ask:null,pick:null,osaved:false,notes:[],
 g:{amy:{n:"ZZ Test Amy",saved:{"2027-01-05":"available","2027-01-12":"available"}},
    ben:{n:"ZZ Test Ben",saved:{"2027-01-10":"available","2027-01-11":"off"}},
    cole:{n:"ZZ Test Cole",saved:{"2027-01-10":"off","2027-01-11":"available"}}},
 on:{"2027-01-10|South Rim":["ben"]}}}
const PICKS={"2027-01-10":"available","2027-01-11":"available","2027-01-13":"off"};
const STEPS=[
 ["导游报日子","点日子，选 Available 或 OFF，按 Save。",s=>{s.draft=clone(PICKS);s.msg="Not saved yet. Tap Save."}],
 ["存了就算数，办公室收到 Notice","不用批。月表马上变，办公室收到一条 Notice。",s=>{s.draft=clone(PICKS);saveDays(s,"9:12 AM");s.tab="month"}],
 ["排团","办公室存好，导游的 My schedule 就有这一班。",s=>{Object.assign(s.g.amy.saved,PICKS);s.on["2027-01-10|West Rim"]=["amy"];s.osaved=true}],
 ["排了团又改 OFF","Notice 写明哪天哪个团，排班表上名字变红。办公室自己换人。",s=>{Object.assign(s.g.amy.saved,PICKS);s.on["2027-01-10|West Rim"]=["amy"];s.draft={"2027-01-10":"off"};saveDays(s,"2:40 PM")}],
 ["选到 OFF 的人","先问一句，按 Assign anyway 照旧能排。",s=>{Object.assign(s.g.amy.saved,PICKS);s.pick="2027-01-10|West Rim";s.ask="cole"}]];
const at=i=>{const s=base();STEPS[i][2](s);return s};
const tourOf=(s,g,d)=>Object.entries(s.on).filter(([k,v])=>k.startsWith(d)&&v.includes(g)).map(([k])=>k.split("|")[1])[0];
// 一次 Save 一条 Notice；值没变的不算。
function saveDays(s,time){const a=s.g.amy,ch=Object.keys(s.draft).sort().filter(d=>a.saved[d]!==s.draft[d]).map(d=>[d,s.draft[d]]);
 ch.forEach(([d,v])=>a.saved[d]=v);s.draft={};s.picked=[];s.msg="Saved.";s.tone="ok";
 if(ch.length)s.notes.unshift({who:a.n,time,ch,hit:ch.filter(([d,v])=>v==="off"&&tourOf(s,"amy",d)).map(([d])=>[d,tourOf(s,"amy",d)])})}

/* ── 手机 ── */
function cal(s){const a=s.g.amy;let g="<span></span>".repeat(5);
 for(let i=1;i<=31;i++){const d="2027-01-"+String(i).padStart(2,"0"),v=s.draft[d]||a.saved[d];
  g+='<button type="button" data-d="'+d+'" class="av-day av-'+(v==="available"?"on":v==="off"?"off":"none")+(s.draft[d]?" av-draft":"")+(s.picked.includes(d)?" av-picked":"")+(d<FIRST?" av-locked":"")+'">'+i+"</button>"}
 const n=Object.keys(s.draft).length,p=s.picked.length;
 return '<section class="hm"><h2>My availability</h2><div class="av-nav"><button type="button" disabled>‹</button><strong>January 2027</strong><button type="button" disabled>›</button></div><div class="av-legend"><span class="av-k av-on">Available</span><span class="av-k av-off">OFF</span><span class="av-k av-none">Not answered</span></div><div class="av-dow">'+DN.map(x=>"<span>"+x+"</span>").join("")+'</div><div class="av-grid">'+g+'</div><div class="av-row" style="margin-top:12px"><button type="button" class="av-b av-on" data-a="on" '+(p?"":"disabled")+'>Available</button><button type="button" class="av-b av-off" data-a="off" '+(p?"":"disabled")+'>OFF</button></div><div class="av-row"><button type="button" class="av-b av-undo" data-a="undo" '+(n?"":"disabled")+'>Undo changes</button><button type="button" class="av-b av-save" data-a="save" '+(n?"":"disabled")+">"+(n?"Save "+n+(n>1?" days":" day"):"Save")+'</button></div><p class="av-msg'+(s.tone?" av-"+s.tone:"")+'" role="status">'+s.msg+"</p></section>"}
function sched(s){const L=[["2027-01-05","South Rim"]];DAYS.slice(0,2).forEach(d=>{const t=tourOf(s,"amy",d);if(t)L.push([d,t])});
 return '<section class="hm"><h2>My schedule</h2><ul class="hs">'+L.map(([d,t],i)=>'<li><div class="hs-r"><span class="hs-d">'+wd(d)+", "+sd(d)+'</span><span class="hs-t">'+t+'</span><span class="rl">Guide</span><span class="hs-a">'+(i?"":"›")+"</span>"+(i?"":'<span class="hs-v">Sprinter · Van 12</span>')+"</div></li>").join("")+"</ul></section>"}
const phone=s=>'<div class="fld"><div class="topbar"><div class="brand"><span class="logo">NPE</span><span class="tag">Guide</span></div><span class="signout">Sign out</span></div><main><section class="hello"><h1>Good morning, ZZ Test Amy</h1><p class="date">Monday, January 4</p></section>'+sched(s)+'<section class="hm"><h2>Today’s task</h2><p class="hm-e">No tour today</p></section>'+cal(s)+"</main></div>";

/* ── 办公室 ── */
function notice(n){const l=v=>n.ch.filter(c=>c[1]===v).map(([d])=>wd(d)+", "+sd(d)).join("; "),k=n.ch.length,h=n.hit.length;
 return '<div class="nt'+(h?" hot":"")+'"><div class="nt-t"><span'+(h?' class="red"':"")+">"+(h?"OFF on a tour day":"Guide availability")+"</span><small>"+n.time+"</small></div><b>"+n.who+" changed "+k+" day"+(k>1?"s":"")+"</b>"+n.hit.map(([d,t])=>'<p class="nt-h">'+wd(d)+", "+sd(d)+": now OFF, but on "+t+" that day.</p>").join("")+(l("available")?"<p>Available: "+l("available")+"</p>":"")+(l("off")&&!(h&&h===n.ch.filter(c=>c[1]==="off").length)?"<p>OFF: "+l("off")+"</p>":"")+'<div class="nt-f"><a>Open Guides →</a><span class="o-b">Got it</span></div></div>'}
const board=s=>'<div class="of nb"><p class="cr">Dashboard › Notice</p>'+(s.notes.length?'<div class="nl">'+s.notes.map(notice).join("")+"</div>":'<p class="none">No new notices today.</p>')+"</div>";
function clr(b){const R=[["Amy","aaofanaaaoaafa"],["Ben","ffaaannaaaffaa"],["Cole","nnnaaoffaaannn"],["Eli","aaaaffaaofaaaa"]],C={a:"available",o:"off",f:"off",n:"na"},T={"Amy4":"WR","Ben3":"AN","Cole3":"WR","Eli0":"SR","Eli1":"WR"},W="SMTWTFS";
 return '<div class="of"><p class="cr">7 Days Forecast › Guides › Monthly availability</p><div class="sc"><table class="mo cl'+(b?" cb":"")+'" style="min-width:520px"><tr><th>Guide</th>'+[...R[0][1]].map((_,i)=>"<th>"+W[i%7]+"<br><b>"+(i+10)+"</b></th>").join("")+"</tr>"+R.map(([n,d])=>"<tr><th>ZZ Test "+n+"</th>"+[...d].map((c,i)=>'<td class="'+C[c]+'">'+(b?'<i class="c"></i>':"")+(T[n+i]||"")+"</td>").join("")+"</tr>").join("")+'</table></div><div class="lg'+(b?" cb":"")+'"><i class="sw available"></i>Available<i class="sw off" style="margin-left:14px"></i>OFF<i class="sw na" style="margin-left:14px"></i>Not answered</div><p class="cap">Guide roster，排了团又 OFF 的人</p><div class="rw">'+[["#e6ebf0"],["#eec5cf"],["#e9bd8c"]].map(([g])=>'<span style="background:'+g+'"><b class="'+(b?"y":"r")+'">ZZ Test Cole OFF</b></span>').join("")+'</div><p class="cap">Dispatch › Guide</p><div class="op"><span>ZZ Test Amy</span><span>ZZ Test Ben</span><span class="'+(b?"amb":"red")+'">ZZ Test Cole · OFF</span></div></div>'}
function month(s){return '<div class="sc"><table class="mo"><tr><th>Guide</th>'+DAYS.map(d=>"<th>"+wd(d)[0]+"<br><b>"+Number(d.slice(8))+"</b></th>").join("")+"</tr>"+Object.entries(s.g).map(([k,g])=>"<tr><th>"+g.n+"</th>"+DAYS.map(d=>{const t=tourOf(s,k,d);return'<td class="'+(g.saved[d]||"na")+'">'+(t?t.split(" ").map(x=>x[0]).join(""):"")+"</td>"}).join("")+"</tr>").join("")+'</table></div><p class="lg"><i class="sw available"></i>Available<i class="sw off"></i>OFF<i class="sw na"></i>Not answered</p>'}
function roster(s){return '<div class="sc"><table class="ro"><tr><th>Date</th><th>Route</th><th>Guests</th><th>Buses</th><th>Guides</th></tr>'+ROWS.map(([d,t,n,b])=>{const key=d+"|"+t,ids=s.on[key]||[],ad=s.adds.filter(a=>a.key===key),short=ids.length<b;
 return '<tr class="'+(short?"sh":b>1?"mb":"")+'"><th>'+wd(d)+" "+sd(d)+"</th><td><b>"+t+"</b></td><td>"+n+"</td><td>"+b+"</td><td>"+ids.map(k=>{const off=s.g[k].saved[d]==="off";return'<span class="gd'+(off?" isoff":"")+'">'+s.g[k].n+(off?" <b>OFF</b>":"")+"</span>"}).join("")+ad.map(a=>'<span class="gd ns">'+s.g[a.g].n+"</span>").join("")+'<button type="button" class="ag" data-a="pick" data-k="'+key+'">+ guide</button></td></tr>'}).join("")+"</table></div>"}
function picker(s,key,ask){const [d,t]=key.split("|"),h='<div class="dl"><b>'+t+"</b><small>"+wd(d)+", "+sd(d)+"</small>";
 if(ask)return h+"<p>"+s.g[ask].n+' is <b class="red">OFF</b> on '+sd(d)+'. Assign anyway?</p><div class="dk"><button type="button" class="o-b" data-a="x">Back</button><button type="button" class="o-b gr" data-a="put" data-g="'+ask+'">Assign anyway</button></div></div>';
 const gr={available:[],na:[],off:[]};Object.entries(s.g).forEach(([k,g])=>gr[g.saved[d]||"na"].push(k));
 return h+[["Available","available"],["Not answered","na"],["OFF","off"]].map(([l,c])=>gr[c].length?'<div class="gl"><i class="sw '+c+'"></i>'+l+"</div>"+gr[c].map(i=>'<button type="button" class="pk '+c+'" data-a="sel" data-g="'+i+'">'+s.g[i].n+(tourOf(s,i,d)?"<small>on "+tourOf(s,i,d)+"</small>":"")+"</button>").join(""):"").join("")+'<div class="dk"><button type="button" class="o-b" data-a="x">Close</button></div></div>'}
function office(s){const n=s.adds.length;
 return board(s)+'<div class="of"><p class="cr">7 Days Forecast › Guides</p><div class="tabs">'+[["roster","Guide roster"],["month","Monthly availability"]].map(([k,l])=>'<button type="button" data-a="tab" data-t="'+k+'" aria-pressed="'+(s.tab===k)+'">'+l+"</button>").join("")+"</div>"+(s.tab==="month"?month(s):roster(s))+(s.pick?picker(s,s.pick,s.ask):"")+'<div class="sb">'+(n?"<span>"+n+" unsaved change"+(n>1?"s":"")+"</span>":s.osaved?'<b class="ok">Saved</b>':"")+'<button type="button" class="o-s" data-a="osave" '+(n?"":"disabled")+">Save</button></div></div>"}

/* ── 点一遍 ── */
let S,cur=0;
function draw(){$("#ph").innerHTML=phone(S);$("#of").innerHTML=office(S);document.querySelectorAll("[data-step]").forEach((b,i)=>b.setAttribute("aria-pressed",i===cur));$("#say").textContent=STEPS[cur][1]}
function go(i){cur=i;S=at(i);draw();$("#ph").scrollTop=i===2||i===4?0:$("#ph").scrollHeight}
$("#steps").innerHTML=STEPS.map((s,i)=>'<button type="button" data-step="'+i+'">'+(i+1)+". "+s[0]+"</button>").join("");
$("#steps").onclick=e=>{const b=e.target.closest("button");if(b)go(+b.dataset.step)};
$("#ph").onclick=e=>{const b=e.target.closest("button");if(!b||b.disabled)return;const d=b.dataset.d,a=b.dataset.a,y=$("#ph").scrollTop,A=S.g.amy;
 if(d){if(d<FIRST){S.msg="This week is locked. Call the office to change it.";S.tone="err"}else{S.picked=S.picked.includes(d)?S.picked.filter(x=>x!==d):[...S.picked,d];S.msg=S.tone=""}}
 else if(a==="on"||a==="off"){const v=a==="on"?"available":"off";S.picked.forEach(x=>{if(A.saved[x]===v)delete S.draft[x];else S.draft[x]=v});S.picked=[];S.tone="";S.msg=Object.keys(S.draft).length?"Not saved yet. Tap Save.":""}
 else if(a==="undo"){S.draft={};S.picked=[];S.msg=S.tone=""}
 else if(a==="save")saveDays(S,"3:05 PM");
 draw();$("#ph").scrollTop=y};
$("#of").onclick=e=>{const b=e.target.closest("button");if(!b||b.disabled)return;const a=b.dataset.a,y=$("#ph").scrollTop;S.osaved=false;
 if(a==="tab"){S.tab=b.dataset.t;S.pick=S.ask=null}
 else if(a==="pick"){S.pick=b.dataset.k;S.ask=null}
 else if(a==="x"){if(S.ask)S.ask=null;else S.pick=null}
 else if(a==="sel"||a==="put"){const g=b.dataset.g,d=S.pick.split("|")[0];if(a==="sel"&&S.g[g].saved[d]==="off")S.ask=g;else{if(!(S.on[S.pick]||[]).includes(g)&&!S.adds.some(x=>x.key===S.pick&&x.g===g))S.adds.push({key:S.pick,g});S.pick=S.ask=null}}
 else if(a==="osave"){S.adds.forEach(x=>(S.on[x.key]=S.on[x.key]||[]).push(x.g));S.adds=[];S.osaved=true}
 draw();$("#ph").scrollTop=y};

/* ── 图 ── */
const PIC={n1:()=>'<div class="of">'+notice(at(1).notes[0])+"</div>",n2:()=>'<div class="of">'+notice(at(3).notes[0])+"</div>",
 disp:()=>{const m=(l,c,o)=>'<div><small>'+l+'</small><div class="se">'+c+' <span>▾</span></div><div class="op">'+o.map(x=>"<span"+(x.endsWith("OFF")?' class="red"':"")+">ZZ Test "+x+"</span>").join("")+"</div></div>";return'<div class="of"><p class="cr">Dispatch › Assign</p><div class="d3">'+m("DRIVER","Choose driver…",["Dan","Eli · OFF"])+m("GUIDE","Choose guide…",["Amy","Ben","Cole · OFF"])+m("ASSISTANT","Choose assistant…",["Amy","Ben","Cole · OFF"])+"</div></div>"},
 ca:()=>clr(0),cb:()=>clr(1),
 dask:()=>'<div class="of"><p class="cr">Dispatch › Assign › Driver</p><div class="dl"><b>Dispatch</b><small>Sun, Jan 10</small><p>ZZ Test Eli is <b class="red">OFF</b> on Jan 10. Assign anyway?</p><div class="dk"><button type="button" class="o-b">Back</button><button type="button" class="o-b gr">Assign anyway</button></div></div></div>',
 bus:()=>'<div class="of"><p class="cr">7 Days Forecast › Bus Tour › + guide</p>'+picker(at(2),"2027-01-10|West Rim","cole")+"</div>"};
document.querySelectorAll("[data-pic]").forEach(e=>{e.innerHTML=PIC[e.dataset.pic]();e.inert=true});

/* ── 总流程：导游手机 | 系统 | 办公室 | 外面 ── */
// [状态, 手机, 箭头1, 系统, 箭头2, 办公室, 箭头3, 外面]；箭头 ["→"|"←"|"✕", 传什么]
const FLOW=[
 ["live","My availability",["→","哪天，Available 还是 OFF"],"导游的日子",["→","存了马上看到"],"Guides：Monthly availability、Guide roster"],
 ["mon","My availability",["→","真的改了才发"],"Notice（开关默认关）",["→","谁、哪几天、撞到哪个团"],"Dashboard › Notice"],
 ["live","My availability",["←","改好的日子"],"导游的日子",["←","办公室直接改，不发 Notice"],"Guides › Monthly availability"],
 ["mon","My schedule",["←","明天起七天：日期、团、Role，明天那行有车"],"排班（来源见上面）",["←","谁带哪个团"],"Guides、CCL 名单、Dispatch"],
 ["mon","",null,"导游的日子",["→","OFF 标出来"],"Dispatch 司机、导游、Assistant 下拉，Bus Tour 表"],
 ["live","今天、明天的客人名单",["←","哪台车、哪些客人"],"排车",["←","Save 存好的车，发短信链接"],"Dispatch",["→","车和名单"],"司机手机"],
 ["live","Boarded / No show",["→","客人上没上车、几点"],"上车记录",["→","同一份标记"],"Bus Manifest、Main manifest、Morning Tracking、Live drivers",["→","No show 人数"],"司机手机"],
 ["live","No show",["→","哪位客人"],"No show 登记",["→","通知在班的人"],"Daily Operation Report"],
 ["bad","Boarded / No show",["✕","手机上仍是导游自己标的"],"办公室改的标记",["←","staff 改 Boarded / No show"],"Main manifest、Morning Tracking"],
 ["live","✎ Change",["→","三种三明治各几份"],"午餐份数",["→","新的合计"],"Bus Manifest 午餐单",["→","改过的餐"],"司机手机、客人确认页"],
 ["sun","Confirm lunch",["→","导游确认的份数、几点"],"Lunch 报告",["→","跟小票对"],"Daily Operation Report › Lunch"],
 ["later","",null,"Lunch 报告",["→","头一天和当天的报数表"],"Daily Operation Report › Lunch",["→","staff 报给餐馆"],"餐馆"],
 ["today","自费两个键",["→","几位、航空公司确认号"],"Commission",["→","同一张表"],"HR › Commission、Sales report"],
 ["live","Call / WhatsApp",["→","直接打给客人，系统不记"],"",null,"",null,"客人"]];
const ST={live:"已上线",mon:"周一上",later:"以后",bad:"现在没有",today:"今天在做",sun:"周日上"};
const ar=(a,c)=>a?'<td class="ar '+(a[0]==="✕"?"bad":c)+'"><span>'+a[1]+"</span><b>"+({"→":"⟶","←":"⟵","✕":"✕"})[a[0]]+"</b></td>":"<td></td>",bx=(t,c)=>t?'<td><div class="bx '+c+'">'+t+"</div></td>":"<td></td>";
$("#flow").innerHTML="<tr><th></th><th>导游手机</th><th></th><th>系统</th><th></th><th>办公室</th><th></th><th>司机 / 餐馆 / 客人</th></tr>"+FLOW.map(r=>{const c=r[0];
 const last=c==="live"&&r[1]==="Call / WhatsApp";
 if(last)return'<tr><td><span class="tg live">已上线</span></td>'+bx(r[1],c)+'<td class="ar live" colspan="5"><span>'+r[2][1]+"</span><b>⟶</b></td>"+bx(r[7],c)+"</tr>";
 return'<tr><td><span class="tg '+c+'">'+ST[c]+"</span></td>"+bx(r[1],c)+ar(r[2],c)+bx(r[3],c)+ar(r[4],c)+bx(r[5],c)+ar(r[6],c)+bx(r[7],c)+"</tr>"}).join("");

/* ── 功能键 ── */
// 键 | 谁、什么时候能按 | 存什么 | 哪几页看得到 | 谁收到通知 | 按错怎么改 | 没存上 | 状态 | 哪天上
const B1="Bus Manifest、Main manifest、Morning Tracking（60 秒自己刷新）、Live drivers、司机手机",NB="红字，键不变，再按一次",D="已上线";
const KEYS=[
 ["登录","导游，任何时候。用现在的账号密码，管 9 小时","登录时间","登录记录","没有","—","红字 Invalid username or password",["on"],"已上线；手机验证码以后再做"],
 ["My availability › Save","导游，只能改下周日以后的日子。存了马上算数","哪天、Available 或 OFF、谁、几点","月表、Guide roster；周一起 Dispatch 三个下拉和 Bus Tour 表","在班的人，没人就给 Super Admin *（现在只写操作日志）","再改一次、再 Save","红字，选的日子还在，再按一次",["on","mon"],"已上线；主页、Notice 1/4"],
 ["月表直接改","办公室，哪天都行","改成什么、谁改的","跟导游自己存的一样","没有，只写操作日志","再改一次","红字，存不了的那格红框",["on","mon"],"已上线；主页 1/4"],
 ["My schedule","导游只看，明天起七天：日期、团、Role","不存","导游手机","没有，打开就看到","找办公室","打不开时红字",["mon"],"1/4"],
 ["Boarded","导游，当天、自己的车","上车、几点。短信链接进来又没账号的，不记是谁",B1,"没有","再按一次取消",NB,["on"],D],
 ["No show","同上","没来、几点",B1+"；不算餐；自动建 No show 登记","在班的人，没人就给 Super Admin","再按一次取消。登记没人动过就自动关",NB,["on"],D],
 ["All guests boarded","同上","没标过的客人一次标成 Boarded。relay 没接到、确认在车上的，操作日志写是谁确认的",B1,"没有","一位一位点 Boarded 取消","红字，Boarded 一位都不标；点了 No show 的可能已经存上，再按一次就行",["on"],D],
 ["✎ Change（改餐）","导游，当天、带餐的客人","三种各几份、谁改的、改前几份","Bus Manifest 午餐单、司机手机、客人确认页","没有","再改一次","红字，再按 Save",["on"],D],
 ["Confirm lunch","导游，当天、带餐的车","那一刻的份数、谁、几点","Daily Operation Report › Lunch","没有（你 12-21 定不发）","再按一次，最后一次算数","红字，再按一次",["sun"],"1/3，现在藏着"],
 ["自费两个键","导游，当天、自己的车。办公室标了 Paid 就不能改","几位、航空公司确认号","HR › Commission、Sales report","没有","再点开改，或按 Delete","红字，填的字还在",["today"],"1/1 在做，现在藏着"],
 ["Call / WhatsApp","导游，当天和前一天","不存","都没有","没有","—","—",["on"],D]];
const DK=[
 ["Picked up / No show（接客）","司兼导，当天、自己的 relay 车","接到没有、几点","Morning Tracking、Live drivers、导游手机","No show 给在班的人","再按一次取消",NB,["on"],"已上线"],
 ["Text（快捷回复）","司兼导，当天、自己车上的客人","发了什么、几点","办公室的对话","客人收到短信","收不回，再发一条","红字 not delivered，打电话",["on"],"已上线"],
 ["Print version","司兼导，办公室发了 Bus Manifest 以后","不存","只在手机上看","没有","—","打不开时红字",["on"],"已上线"]];
const tr=r=>"<tr>"+r.map((c,i)=>i===7?"<td>"+c.map(x=>'<span class="tg '+(x==="on"?"live":x)+'">'+(x==="on"?"已上线":ST[x])+"</span>").join("<br>")+"</td>":(i?"<td>":'<th scope="row">')+c+(i?"</td>":"</th>")).join("")+"</tr>";
$("#keys").innerHTML="<tr><th>功能键</th><th>谁、什么时候能按</th><th>存什么</th><th>哪几页看得到</th><th>谁收到通知</th><th>按错怎么改</th><th>没存上</th><th>现在</th><th>哪天上</th></tr>"+KEYS.map(tr).join("")+'<tr><th colspan="9" class="sep">司兼导多出来的（自己带团时，上面的键也都有）</th></tr>'+DK.map(tr).join("");
$("#chain").innerHTML=[["live","管导游的人","7 Days Forecast 里排导游"],["live","CCL","登录看 Forecast"],["live","CCL","在 Discord 发名单，有司机也有导游"],["live","Dispatch","名单自动进排车卡"],["live","staff","在 Dispatch 里改，按 Save"],["live","存好的车","导游手机、司机手机、Morning Tracking"]].map(x=>'<div class="bx '+x[0]+'">'+x[1]+"<small>"+x[2]+"</small></div>").join("<b>⟶</b>");
go(0);
