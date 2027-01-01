const $=s=>document.querySelector(s),TODAY="2027-01-04",FIRST="2027-01-10";
const DN=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"],DAYS=Array.from({length:14},(_,i)=>"2027-01-"+(10+i));
const wd=d=>DN[new Date(d+"T00:00:00Z").getUTCDay()],sd=d=>"Jan "+Number(d.slice(8)),T={available:"Available",off:"OFF"};
const clone=x=>JSON.parse(JSON.stringify(x));
const ROWS=[["2027-01-10","West Rim",46,1],["2027-01-10","South Rim",62,2],["2027-01-11","Lower Antelope",38,1]];
function base(){return{tab:"appr",picked:[],draft:{},msg:"",tone:"",dec:{},why:{},adds:[],ask:null,pick:null,osaved:false,err:"",
 g:{amy:{n:"ZZ Test Amy",at:"Jan 4, 9:12 AM",saved:{"2027-01-05":"available","2027-01-12":"available"},req:{},back:{}},
    ben:{n:"ZZ Test Ben",at:"Jan 4, 8:40 AM",saved:{"2027-01-10":"available","2027-01-11":"off"},req:{"2027-01-14":"off"},back:{}},
    cole:{n:"ZZ Test Cole",at:"",saved:{"2027-01-10":"off","2027-01-11":"available"},req:{},back:{}}},
 on:{"2027-01-10|South Rim":["ben"]}}}
const REQ={"2027-01-10":"available","2027-01-11":"available","2027-01-13":"off"};
const STEPS=[
 ["导游报日子","点日子，选 Available 或 OFF，按 Submit。",s=>{s.draft=clone(REQ);s.msg="Not sent yet. Tap Submit."}],
 ["办公室看到谁在等","Guides 页多一个 Approvals，写着几天在等。",s=>{s.g.amy.req=clone(REQ);s.msg="Sent to the office.";s.tone="ok"}],
 ["批准或退回","Approve 或 Send back，按 Save 才算数。",s=>{s.g.amy.req=clone(REQ);s.dec={"amy|2027-01-10":"ok","amy|2027-01-11":"ok","amy|2027-01-13":"back"};s.why={"amy|2027-01-13":"Too many guides are off that day."}}],
 ["导游看到结果","退回的写红字和原因，可以改了再交。",s=>{const a=s.g.amy;a.saved["2027-01-10"]=a.saved["2027-01-11"]="available";a.back={"2027-01-13":{v:"off",why:"Too many guides are off that day."}};s.osaved=true}],
 ["排团","办公室存好，导游的 My schedule 就有这一班。",s=>{const a=s.g.amy;a.saved["2027-01-10"]=a.saved["2027-01-11"]="available";s.tab="roster";s.on["2027-01-10|West Rim"]=["amy"];s.osaved=true}],
 ["排了团又要 OFF","办公室看到红字。批准后名字变红，办公室自己换人。",s=>{const a=s.g.amy;a.saved["2027-01-10"]=a.saved["2027-01-11"]="available";s.on["2027-01-10|West Rim"]=["amy"];a.req={"2027-01-10":"off"}}]];
const at=i=>{const s=base();STEPS[i][2](s);return s};
const tourOf=(s,g,d)=>Object.entries(s.on).filter(([k,v])=>k.startsWith(d)&&v.includes(g)).map(([k])=>k.split("|")[1])[0];

/* ── 手机 ── */
function cal(s,short){const a=s.g.amy;let g="<span></span>".repeat(5);
 for(let i=1;i<=31;i++){const d="2027-01-"+String(i).padStart(2,"0"),v=s.draft[d]||a.req[d]||a.saved[d],w=!s.draft[d]&&a.req[d],b=!s.draft[d]&&a.back[d];
  g+='<button type="button" data-d="'+d+'" class="av-day av-'+(v==="available"?"on":v==="off"?"off":"none")+(s.draft[d]?" av-draft":"")+(s.picked.includes(d)?" av-picked":"")+(d<FIRST?" av-locked":"")+'">'+i+(w?"<small>Waiting</small>":b?'<small class="bk">Sent back</small>':"")+"</button>"}
 const n=Object.keys(s.draft).length,p=s.picked.length,notes=Object.entries(a.back).map(([d,b])=>'<p class="rs bk"><b>'+wd(d)+", "+sd(d)+" "+T[b.v]+": sent back.</b> "+(b.why||"")+"</p>").concat(Object.keys(a.req).filter(d=>a.saved[d]&&a.saved[d]!==a.req[d]).map(d=>'<p class="rs"><b>'+wd(d)+", "+sd(d)+"</b> stays "+T[a.saved[d]]+" until the office approves "+T[a.req[d]]+".</p>")).join("");
 return '<section class="hm"><h2>My availability</h2><div class="av-nav"><button type="button" disabled>‹</button><strong>January 2027</strong><button type="button" disabled>›</button></div><div class="av-legend"><span class="av-k av-on">Available</span><span class="av-k av-off">OFF</span><span class="av-k av-none">Not answered</span></div><div class="av-dow">'+DN.map(x=>"<span>"+x+"</span>").join("")+'</div><div class="av-grid">'+g+"</div>"+notes+(short?"":'<div class="av-row" style="margin-top:12px"><button type="button" class="av-b av-on" data-a="on" '+(p?"":"disabled")+'>Available</button><button type="button" class="av-b av-off" data-a="off" '+(p?"":"disabled")+'>OFF</button></div><div class="av-row"><button type="button" class="av-b av-undo" data-a="undo" '+(n?"":"disabled")+'>Undo changes</button><button type="button" class="av-b av-save" data-a="submit" '+(n?"":"disabled")+">"+(n?"Submit "+n+(n>1?" days":" day"):"Submit")+'</button></div><p class="av-msg'+(s.tone?" av-"+s.tone:"")+'" role="status">'+s.msg+"</p>")+"</section>"}
function sched(s){const L=[["2027-01-05","South Rim"]];DAYS.slice(0,2).forEach(d=>{const t=tourOf(s,"amy",d);if(t)L.push([d,t])});
 return '<section class="hm"><h2>My schedule</h2><ul class="hs">'+L.map(([d,t],i)=>'<li><div class="hs-r"><span class="hs-d">'+wd(d)+", "+sd(d)+'</span><span class="hs-t">'+t+'</span><span class="rl">Guide</span><span class="hs-a">'+(i?"":"›")+"</span></div></li>").join("")+"</ul></section>"}
const phone=s=>'<div class="fld"><div class="topbar"><div class="brand"><span class="logo">NPE</span><span class="tag">Guide</span></div><span class="signout">Sign out</span></div><main><section class="hello"><h1>Good morning, ZZ Test Amy</h1><p class="date">Monday, January 4</p></section>'+sched(s)+'<section class="hm"><h2>Today’s task</h2><p class="hm-e">No tour today</p></section>'+cal(s)+"</main></div>";

/* ── 办公室 ── */
const waiting=s=>Object.entries(s.g).flatMap(([k,g])=>Object.keys(g.req).sort().map(d=>[k,d]));
function appr(s,only){const w=waiting(s).filter(([k,d])=>!only||s.g[k].req[d]==="off");if(!w.length)return'<p class="none">Nothing is waiting.</p>';
 return [...new Set(w.map(x=>x[0]))].map(k=>{const g=s.g[k],ds=w.filter(x=>x[0]===k).map(x=>x[1]);
  return '<div class="ap"><div class="ap-h"><b>'+g.n+"</b><span>Sent "+g.at+'</span><button type="button" class="o-b" data-a="all" data-g="'+k+'">Approve all '+ds.length+'</button></div><table><tr><th>Day</th><th>Asks for</th><th>Now</th><th>That day</th><th>Decision</th></tr>'+ds.map(d=>{const id=k+"|"+d,c=s.dec[id],t=tourOf(s,k,d);
   return "<tr><td>"+wd(d)+", "+sd(d)+'</td><td><i class="sw '+g.req[d]+'"></i>'+T[g.req[d]]+"</td><td>"+(T[g.saved[d]]||"Not answered")+"</td><td>"+(t?'<b class="red">On '+t+" that day</b>":"Not on a tour")+'</td><td class="dc"><button type="button" class="o-b'+(c==="ok"?" on":"")+'" data-a="ok" data-id="'+id+'" aria-pressed="'+(c==="ok")+'">Approve</button><button type="button" class="o-b'+(c==="back"?" on":"")+'" data-a="back" data-id="'+id+'" aria-pressed="'+(c==="back")+'">Send back</button>'+(c==="back"?'<input data-why="'+id+'" aria-label="Reason" placeholder="Reason (the guide sees this)" value="'+(s.why[id]||"")+'">':"")+"</td></tr>"}).join("")+"</table></div>"}).join("")}
function month(s){return '<div class="sc"><table class="mo"><tr><th>Guide</th>'+DAYS.map(d=>"<th>"+wd(d)[0]+"<br><b>"+Number(d.slice(8))+"</b></th>").join("")+"</tr>"+Object.entries(s.g).map(([k,g])=>"<tr><th>"+g.n+"</th>"+DAYS.map(d=>{const t=tourOf(s,k,d);return'<td class="'+(g.saved[d]||"na")+'">'+(t?t.split(" ").map(x=>x[0]).join(""):"")+(g.req[d]?'<span class="q '+g.req[d]+'">?</span>':"")+"</td>"}).join("")+"</tr>").join("")+'</table></div><p class="lg"><i class="sw available"></i>Available<i class="sw off"></i>OFF<i class="sw na"></i>Not answered<span class="q">?</span>Waiting for approval</p>'}
function roster(s){return '<div class="sc"><table class="ro"><tr><th>Date</th><th>Route</th><th>Guests</th><th>Buses</th><th>Guides</th></tr>'+ROWS.map(([d,t,n,b])=>{const key=d+"|"+t,ids=s.on[key]||[],ad=s.adds.filter(a=>a.key===key),short=ids.length<b;
 return '<tr class="'+(short?"sh":b>1?"mb":"")+'"><th>'+wd(d)+" "+sd(d)+"</th><td><b>"+t+"</b></td><td>"+n+"</td><td>"+b+"</td><td>"+ids.map(k=>{const off=s.g[k].saved[d]==="off";return'<span class="gd'+(off?" of":"")+'">'+s.g[k].n+(off?" <b>OFF</b>":"")+"</span>"}).join("")+ad.map(a=>'<span class="gd ns">'+s.g[a.g].n+"</span>").join("")+'<button type="button" class="ag" data-a="pick" data-k="'+key+'">+ guide</button></td></tr>'}).join("")+"</table></div>"}
function picker(s,key,ask,ban){const [d,t]=key.split("|"),h='<div class="dl"><b>'+t+"</b><small>"+wd(d)+", "+sd(d)+"</small>";
 const gr={a:[],w:[],n:[],o:[]};Object.entries(s.g).forEach(([k,g])=>{const v=g.saved[d];(v==="available"?gr.a:g.req[d]?gr.w:v==="off"?gr.o:gr.n).push(k)});
 if(ask){const g=s.g[ask],off=g.saved[d]==="off";return h+"<p>"+g.n+(off?' is <b class="red">OFF</b> on '+sd(d)+".":"’s "+T[g.req[d]]+" on "+sd(d)+" is not approved yet.")+' Assign anyway?</p><div class="dk"><button type="button" class="o-b" data-a="x">Back</button><button type="button" class="o-b gr" data-a="put" data-g="'+ask+'">Assign anyway</button></div></div>'}
 return h+[["a","Available","available"],["w",ban?"Waiting for approval (approve first)":"Waiting for approval","wt"],["n","Not answered","na"],["o","OFF","off"]].map(([k,l,c])=>gr[k].length?'<div class="gl"><i class="sw '+c+'"></i>'+l+"</div>"+gr[k].map(i=>'<button type="button" class="pk '+c+'" '+(ban&&k==="w"?"disabled":"")+' data-a="sel" data-g="'+i+'">'+s.g[i].n+'<span class="w">'+(k==="a"&&s.g[i].req[d]==="off"?'<small class="red">Asked for OFF</small>':"")+(tourOf(s,i,d)?"<small>on "+tourOf(s,i,d)+"</small>":"")+"</span></button>").join(""):"").join("")+'<div class="dk"><button type="button" class="o-b" data-a="x">Close</button></div></div>'}
function office(s){const w=waiting(s).length,n=Object.keys(s.dec).length+s.adds.length;
 return '<div class="of"><p class="cr">7 Days Forecast › Guides</p><div class="tabs">'+[["roster","Guide roster"],["month","Monthly availability"],["appr","Approvals"+(w?" · "+w:"")]].map(([k,l])=>'<button type="button" data-a="tab" data-t="'+k+'" aria-pressed="'+(s.tab===k)+'">'+l+"</button>").join("")+"</div>"+(s.tab==="appr"?appr(s):s.tab==="month"?month(s):roster(s))+(s.pick?picker(s,s.pick,s.ask):"")+'<div class="sb">'+(n?"<span>"+n+" unsaved change"+(n>1?"s":"")+"</span>":s.osaved?'<b class="ok">Saved</b>':"")+'<button type="button" class="o-s" data-a="osave" '+(n?"":"disabled")+">Save</button></div></div>"}

/* ── 点一遍 ── */
let S,cur=0;
function draw(){$("#ph").innerHTML=phone(S);$("#of").innerHTML=office(S);document.querySelectorAll("[data-step]").forEach((b,i)=>b.setAttribute("aria-pressed",i===cur));$("#say").textContent=STEPS[cur][1]}
function go(i){cur=i;S=at(i);draw();$("#ph").scrollTop=i===4?0:$("#ph").scrollHeight}
$("#steps").innerHTML=STEPS.map((s,i)=>'<button type="button" data-step="'+i+'">'+(i+1)+". "+s[0]+"</button>").join("");
$("#steps").onclick=e=>{const b=e.target.closest("button");if(b)go(+b.dataset.step)};
$("#ph").onclick=e=>{const b=e.target.closest("button");if(!b||b.disabled)return;const d=b.dataset.d,a=b.dataset.a,y=$("#ph").scrollTop,A=S.g.amy;
 if(d){if(d<FIRST){S.msg="This week is locked. Call the office to change it.";S.tone="err"}else{S.picked=S.picked.includes(d)?S.picked.filter(x=>x!==d):[...S.picked,d];S.msg=S.tone=""}}
 else if(a==="on"||a==="off"){const v=a==="on"?"available":"off";S.picked.forEach(x=>{if((A.req[x]||A.saved[x])===v&&!A.back[x])delete S.draft[x];else S.draft[x]=v});S.picked=[];S.tone="";S.msg=Object.keys(S.draft).length?"Not sent yet. Tap Submit.":""}
 else if(a==="undo"){S.draft={};S.picked=[];S.msg=S.tone=""}
 else if(a==="submit"){Object.entries(S.draft).forEach(([x,v])=>{delete A.back[x];delete S.dec["amy|"+x];if(A.saved[x]===v)delete A.req[x];else A.req[x]=v});S.draft={};S.picked=[];S.msg="Sent to the office.";S.tone="ok";S.tab="appr"}
 draw();$("#ph").scrollTop=y};
$("#of").oninput=e=>{if(e.target.dataset.why)S.why[e.target.dataset.why]=e.target.value};
$("#of").onclick=e=>{const b=e.target.closest("button");if(!b||b.disabled)return;const a=b.dataset.a,id=b.dataset.id,y=$("#ph").scrollTop;S.osaved=false;
 if(a==="tab"){S.tab=b.dataset.t;S.pick=S.ask=null}
 else if(a==="ok"||a==="back"){if(S.dec[id]===a)delete S.dec[id];else S.dec[id]=a}
 else if(a==="all")Object.keys(S.g[b.dataset.g].req).forEach(d=>S.dec[b.dataset.g+"|"+d]="ok");
 else if(a==="pick"){S.pick=b.dataset.k;S.ask=null}
 else if(a==="x"){if(S.ask)S.ask=null;else S.pick=null}
 else if(a==="sel"||a==="put"){const g=b.dataset.g,d=S.pick.split("|")[0],G=S.g[g];if(a==="sel"&&(G.saved[d]==="off"||(G.req[d]&&G.saved[d]!=="available")))S.ask=g;else{if(!(S.on[S.pick]||[]).includes(g)&&!S.adds.some(x=>x.key===S.pick&&x.g===g))S.adds.push({key:S.pick,g});S.pick=S.ask=null}}
 else if(a==="osave"){Object.entries(S.dec).forEach(([k,v])=>{const[g,d]=k.split("|"),G=S.g[g];if(v==="ok")G.saved[d]=G.req[d];else G.back[d]={v:G.req[d],why:(S.why[k]||"").replace(/[<>&"]/g,"")};delete G.req[d]});S.adds.forEach(x=>(S.on[x.key]=S.on[x.key]||[]).push(x.g));S.dec={};S.why={};S.adds=[];S.osaved=true;S.msg=S.tone=""}
 draw();$("#ph").scrollTop=y};

/* ── 题目的图 ── */
const PIC={q1a:()=>{const s=at(1);delete s.g.ben.req["2027-01-14"];return'<div class="of">'+appr(s)+"</div>"},q1b:()=>{const s=at(1);delete s.g.ben.req["2027-01-14"];return'<div class="of">'+appr(s,1)+"</div>"},
 q2a:()=>'<div class="of">'+picker(at(1),"2027-01-10|West Rim","amy")+"</div>",q2b:()=>'<div class="of">'+picker(at(1),"2027-01-10|West Rim",null,1)+"</div>",
 q3a:()=>'<div class="fld"><main><section class="hm"><p class="rs"><b>Sun, Jan 10</b> stays Available until the office approves OFF.</p></section></main></div>',
 q3b:()=>'<div class="fld"><main><section class="hm"><p class="rs"><b>Sun, Jan 10</b> is now OFF.</p></section></main></div>',
 ask:()=>{const s=at(5);return'<div class="of">'+picker(s,"2027-01-10|South Rim")+"</div>"},
 disp:()=>'<div class="of"><p class="cr">Dispatch › West Rim › Guide</p><div class="se">Choose guide… <span>▾</span></div><div class="op"><span>ZZ Test Amy</span><span class="red">ZZ Test Cole <b>OFF</b></span><span>ZZ Test Dana <small>Waiting for approval</small></span></div></div>',
 mon:()=>'<div class="of"><div class="tabs"><button type="button">Guide roster</button><button type="button" aria-pressed="true">Monthly availability</button><button type="button">Approvals · 4</button></div>'+month(at(1))+"</div>"};
document.querySelectorAll("[data-pic]").forEach(e=>{e.innerHTML=PIC[e.dataset.pic]();e.inert=true});

/* ── 总流程：导游手机 | 系统 | 办公室 | 外面 ── */
// [状态, 手机, 箭头1, 系统, 箭头2, 办公室, 箭头3, 外面]；箭头 ["→"|"←"|"✕", 传什么]
const FLOW=[
 ["mon","My availability",["→","哪天，Available 还是 OFF"],"等批的日子",["→","谁在等，几天"],"Guides › Approvals"],
 ["mon","My availability",["←","批了没有，退回的原因"],"批准的日子",["←","Approve / Send back"],"Guides › Approvals"],
 ["mon","My schedule",["←","明天起七天：日期、团"],"排班（来源见上面）",["←","谁带哪个团"],"Guides、CCL 名单、Dispatch"],
 ["mon","",null,"批准的日子",["→","OFF 和没批的标出来"],"Dispatch 导游下拉"],
 ["live","今天、明天的客人名单",["←","哪台车、哪些客人"],"排车",["←","Save 存好的车，发短信链接"],"Dispatch",["→","车和名单"],"司机手机"],
 ["live","Boarded / No show",["→","客人上没上车、几点"],"上车记录",["→","同一份标记"],"Bus Manifest、Main manifest、Morning Tracking、Live drivers",["→","No show 人数"],"司机手机"],
 ["live","No show",["→","哪位客人"],"No show 登记",["→","通知在班的人"],"Daily Operation Report"],
 ["bad","Boarded / No show",["✕","手机上仍是导游自己标的"],"办公室改的标记",["←","staff 改 Boarded / No show"],"Main manifest、Morning Tracking"],
 ["live","✎ Change",["→","三种三明治各几份"],"午餐份数",["→","新的合计"],"Bus Manifest 午餐单",["→","改过的餐"],"司机手机、客人确认页"],
 ["live","Confirm lunch",["→","导游确认的份数、几点"],"Lunch 报告",["→","跟小票对"],"Daily Operation Report › Lunch"],
 ["later","",null,"Lunch 报告",["→","头一天和当天的报数表"],"Daily Operation Report › Lunch",["→","staff 报给餐馆"],"餐馆"],
 ["live","自费两个键",["→","几位、航空公司确认号"],"Commission",["→","同一张表"],"HR › Commission、Sales report"],
 ["live","Call / WhatsApp",["→","直接打给客人，系统不记"],"",null,"",null,"客人"]];
const ST={live:"已上线",mon:"周一上",later:"以后",bad:"现在没有",done:"做好没上"};
const ar=(a,c)=>a?'<td class="ar '+(a[0]==="✕"?"bad":c)+'"><span>'+a[1]+"</span><b>"+({"→":"⟶","←":"⟵","✕":"✕"})[a[0]]+"</b></td>":"<td></td>",bx=(t,c)=>t?'<td><div class="bx '+c+'">'+t+"</div></td>":"<td></td>";
$("#flow").innerHTML="<tr><th></th><th>导游手机</th><th></th><th>系统</th><th></th><th>办公室</th><th></th><th>司机 / 餐馆 / 客人</th></tr>"+FLOW.map(r=>{const c=r[0];
 const last=c==="live"&&r[1]==="Call / WhatsApp";
 if(last)return'<tr><td><span class="tg live">已上线</span></td>'+bx(r[1],c)+'<td class="ar live" colspan="5"><span>'+r[2][1]+"</span><b>⟶</b></td>"+bx(r[7],c)+"</tr>";
 return'<tr><td><span class="tg '+c+'">'+ST[c]+"</span></td>"+bx(r[1],c)+ar(r[2],c)+bx(r[3],c)+ar(r[4],c)+bx(r[5],c)+ar(r[6],c)+bx(r[7],c)+"</tr>"}).join("");

/* ── 功能键 ── */
// 键 | 谁、什么时候能按 | 存什么 | 哪几页看得到 | 谁收到通知 | 按错怎么改 | 没存上 | 状态 | 哪天上
const B1="Bus Manifest、Main manifest、Morning Tracking（60 秒自己刷新）、Live drivers、司机手机",NB="红字，键不变，再按一次",D="新导游页，等你说上";
const KEYS=[
 ["登录","导游，任何时候。用现在的账号密码，管 9 小时","登录时间","登录记录","没有","—","红字 Invalid username or password",["on"],"已上线；手机验证码以后再做"],
 ["My availability › Submit","导游，只能交下周日以后的日子","哪天、Available 或 OFF、几点交的","Guides › Approvals、月表","在班的人 *（现在只写操作日志）","没批以前改了再交一次","红字，选的日子还在，再按一次",["mon"],"1/4"],
 ["Approve","办公室，能改 Guides 页的人，哪天都行","批准、谁批的、几点","月表、Guide roster、Dispatch 下拉、导游手机","没有，导游在主页看","在月表直接改那一天","红字，整批都没存，再按 Save",["mon"],"1/4"],
 ["Send back","同上","退回、原因","导游手机","没有，导游在主页看","在月表直接改那一天","同上",["mon"],"1/4"],
 ["月表直接改","办公室，哪天都行，不用批","改成什么、谁改的","跟 Approve 一样","没有，只写操作日志。周一起这位导游在主页看到","再改一次","红字，存不了的那格红框",["on","mon"],"已上线；主页 1/4"],
 ["My schedule","导游只看，明天起七天","不存","导游手机","没有，打开就看到","找办公室","打不开时红字",["mon"],"1/4"],
 ["Boarded","导游，当天、自己的车","上车、几点。短信链接进来又没账号的，不记是谁",B1,"没有","再按一次取消",NB,["live","done"],D],
 ["No show","同上","没来、几点",B1+"；不算餐；自动建 No show 登记","在班的人，没人就给 Super Admin","再按一次取消。登记没人动过就自动关",NB,["live","done"],D],
 ["All guests boarded","同上","没标过的客人一次标成 Boarded。relay 没接到、确认在车上的，操作日志写名字",B1,"没有","一位一位点 Boarded 取消","红字，一位都不标",["live","done"],D+"，后端要先上"],
 ["✎ Change（改餐）","导游，当天、带餐的客人","三种各几份、谁改的、改前几份","Bus Manifest 午餐单、司机手机、客人确认页","没有","再改一次","红字，再按 Save",["live","done"],D],
 ["Confirm lunch","导游，当天、带餐的车","那一刻的份数、谁、几点","Daily Operation Report › Lunch","没有（你 12-21 定不发）","再按一次，最后一次算数","红字，再按一次",["live","done"],"1/3"],
 ["自费两个键","导游，当天、自己的车。办公室标了 Paid 就不能改","几位、航空公司确认号","HR › Commission、Sales report","没有","再点开改，或按 Delete","红字，填的字还在",["live","done"],D],
 ["Call / WhatsApp","导游，当天和前一天","不存","都没有","没有","—","—",["live","done"],D]];
const DK=[
 ["Picked up / No show（接客）","司兼导，当天、自己的 relay 车","接到没有、几点","Morning Tracking、Live drivers、导游手机","No show 给在班的人","再按一次取消",NB,["live","done"],"新司机页，等你说上"],
 ["Text（快捷回复）","司兼导，当天、自己车上的客人","发了什么、几点","办公室的对话","客人收到短信","收不回，再发一条","红字 not delivered，打电话",["live","done"],"同上"],
 ["Print version","司兼导，办公室发了 Bus Manifest 以后","不存","只在手机上看","没有","—","打不开时红字",["live","done"],"同上"]];
const tr=r=>"<tr>"+r.map((c,i)=>i===7?"<td>"+c.map(x=>'<span class="tg '+(x==="on"?"live":x)+'">'+(x==="live"?"旧页已上线":x==="on"?"已上线":ST[x])+"</span>").join("<br>")+"</td>":(i?"<td>":'<th scope="row">')+c+(i?"</td>":"</th>")).join("")+"</tr>";
$("#keys").innerHTML="<tr><th>功能键</th><th>谁、什么时候能按</th><th>存什么</th><th>哪几页看得到</th><th>谁收到通知</th><th>按错怎么改</th><th>没存上</th><th>现在</th><th>哪天上</th></tr>"+KEYS.map(tr).join("")+'<tr><th colspan="9" class="sep">司兼导多出来的（自己带团时，上面的键也都有）</th></tr>'+DK.map(tr).join("");
$("#chain").innerHTML=[["live","管导游的人","7 Days Forecast 里排导游"],["live","CCL","登录看 Forecast"],["live","CCL","在 Discord 发名单，有司机也有导游"],["live","Dispatch","名单自动进排车卡"],["live","staff","在 Dispatch 里改，按 Save"],["live","存好的车","导游手机、司机手机、Morning Tracking"]].map(x=>'<div class="bx '+x[0]+'">'+x[1]+"<small>"+x[2]+"</small></div>").join("<b>⟶</b>");
go(0);
