// node dlg.js <line> <case,..> : 每个键点一遍，凡是新冒出来的弹窗 / 浮层：改前改后逐元素比样式 + 对比度
const {spawn,execSync}=require("child_process"),fs=require("fs"),net=require("net");
const NEW=require("path").resolve(__dirname,"../.."),OLD=process.env.OLD_DIR||(()=>{throw new Error("set OLD_DIR = the before worktree")})(),HL=NEW+"/checks/headless";
const pp=require(HL+"/node_modules/puppeteer-core");
const N=+process.argv[2],only=process.argv[3].split(",");const MP=12200+N*400,OUT=__dirname+"/out/dlg";fs.mkdirSync(OUT,{recursive:true});
const J=JSON.stringify,sleep=ms=>new Promise(r=>setTimeout(r,ms));const open=p=>new Promise(r=>{const s=net.connect(p,"127.0.0.1");s.on("connect",()=>{s.destroy();r(true)});s.on("error",()=>r(false))});
const kill=p=>{try{execSync(`taskkill /PID ${p.pid} /T /F`,{stdio:"ignore"})}catch{}};
const dev=(w,port)=>spawn("cmd",["/c",`npx next dev --turbopack -p ${port}`],{cwd:w,stdio:"ignore",env:{...process.env,API_PROXY_TARGET:`http://localhost:${MP}`,NEXT_DIST_DIR:[".next-checks",".next-sch",".next"][N]}});
const ctl=async(u,up)=>{for(let i=0;i<100;i++){try{const r=await fetch(`http://127.0.0.1:${MP}/__ctl`,{method:"POST",body:J({upstream:u,up})});if(r.status!==502)return}catch{}await sleep(200)}throw Error("ctl "+u)};
const DBS={reset:true,fail401:false,failGet:false,notReady:false,now:null,perms:null,me:"lizzie",supervisor:false,admin:false,superadmin:true,notices:true,teamOnline:true,directMsg:true,gates:"open",gateVis:{},testPerson:true,sections:true,mySection:null,adminEmpty:false,adminWeek:"published"};
const CASES={
 dashdr:["/dashboard",()=>ctl("dr",{role:"superadmin",shortcuts:J(["tracking_widget","dispatch","forecast","manifests","schedule"])})],
 dashdb:["/dashboard",()=>ctl("db",DBS)],
 manbus:["/manifests",()=>ctl("man",{role:"admin",fail401:false,fail:false,prefsFail:false,cfm404:false,prefs:{bus:null,tickets:null}}),async p=>{await p.evaluate(()=>document.querySelector("tbody input[type=checkbox]")?.click())}],
 mantix:["/manifests",()=>ctl("man",{role:"admin",fail401:false,fail:false,prefsFail:false,cfm404:false,prefs:{bus:null,tickets:null}}),async p=>{await p.evaluate(()=>[...document.querySelectorAll("button")].find(b=>/^Tickets/.test(b.textContent.trim()))?.click());await sleep(1500);await p.evaluate(()=>document.querySelector("tbody input[type=checkbox]")?.click())}],
 schsup:["/schedule",()=>ctl("sch",{role:"supervisor",tick:null,phase2:true,shiftColors:true,g435:true,g435Inactive:[]})],
 schstaff:["/schedule",()=>ctl("sch",{role:"staff",meName:"Anita"})],
 my:["/my-schedule?week=2026-11-01",()=>ctl("sc",{reset:true,unavail:false,fail401:false,past:false,published:false,peerAsk:false})],
};
const NOW=Date.now();
const LIB=`
window.$c=v=>{const c=document.createElement('canvas').getContext('2d',{willReadFrequently:true});c.clearRect(0,0,1,1);c.fillStyle=v;c.fillRect(0,0,1,1);return[...c.getImageData(0,0,1,1).data]};
window.$vis=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>2&&r.height>2&&s.visibility!=='hidden'};
window.$keys=root=>[...root.querySelectorAll('button,summary,[role=button],td[onclick],[data-cell],[data-order-link]')].filter(e=>$vis(e)&&!e.disabled&&!e.closest('aside nav,header'));
window.$pop=()=>{const all=[...document.querySelectorAll('[role=dialog],[role=menu],[role=listbox],[data-popover],.fixed,.absolute')].filter(e=>$vis(e)&&!window.$had.has(e)&&e.getBoundingClientRect().width>90&&e.getBoundingClientRect().height>40&&e.textContent.trim());return all.filter(e=>!all.some(o=>o!==e&&o.contains(e)))};
window.$lum=c=>{const f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4};return .2126*f(c[0])+.7152*f(c[1])+.0722*f(c[2])};
window.$bg=e=>{const st=[];for(let x=e;x;x=x.parentElement){const s=getComputedStyle(x);const c=$c(s.backgroundColor);if(c[3])st.push(c);if(c[3]===255)break;}let b=[6,16,28];for(const c of st.reverse()){const a=c[3]/255;b=b.map((v,i)=>v*(1-a)+c[i]*a)}return b};
window.$read=root=>[...root.querySelectorAll('*')].filter($vis).map(e=>{const s=getComputedStyle(e);const own=[...e.childNodes].filter(n=>n.nodeType===3).map(n=>n.data.trim()).join('');let k=null;if(own){const b=$bg(e),c=$c(s.color),a=c[3]/255,f=[0,1,2].map(i=>b[i]*(1-a)+c[i]*a);const x=$lum(b),y=$lum(f);k=+((Math.max(x,y)+.05)/(Math.min(x,y)+.05)).toFixed(2)}let op=1;for(let x=e;x;x=x.parentElement)op*=+getComputedStyle(x).opacity;return{t:(own||e.textContent.trim()||e.tagName).slice(0,40),own:!!own,k,op,bgl:Math.round($lum($bg(e))*100),st:[s.color,s.backgroundColor,s.borderTopColor,s.borderTopWidth,s.boxShadow,s.padding,s.fontSize,s.borderRadius,s.minHeight].join('|')}});
`;
(async()=>{const PO=3371+N*2,PN=3372+N*2;const d1=dev(OLD,PO);await sleep(1500);const d2=dev(NEW,PN);while(!(await open(PO)&&await open(PN)))await sleep(300);
const mock=spawn(process.execPath,[HL+"/night-mock.js"],{cwd:HL,stdio:"ignore",env:{...process.env,MOCK_PORT:String(MP)}});while(!await open(MP))await sleep(200);
const b=await pp.launch({executablePath:process.env.CHROME||"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true,args:["--no-sandbox"]});
const VP={pc:{width:1440,height:1000},ph:{width:390,height:844,isMobile:true,hasTouch:true}};
async function load(port,cs,vp){const[url,set,act]=CASES[cs];await set();const c=await b.createBrowserContext();const p=await c.newPage();p.on("dialog",d=>d.dismiss().catch(()=>{}));await p.setViewport(VP[vp]);await p.evaluateOnNewDocument(LIB+`;(()=>{const R=Date,t=${NOW};class D extends R{constructor(...a){a.length?super(...a):super(t)}static now(){return t}}globalThis.Date=D;})()`);await p.goto(`http://localhost:${port}${url}`,{waitUntil:"domcontentloaded",timeout:180000});await sleep(700);await p.waitForNetworkIdle({idleTime:500,timeout:8000}).catch(()=>{});await p.addStyleTag({content:"*,*::before,*::after{animation:none!important;transition:none!important}nextjs-portal{display:none!important}"});if(act)await act(p);await sleep(300);return{p,c}}
const names=p=>p.evaluate(()=>$keys(document.querySelector('main')||document.body).map(e=>(e.getAttribute('aria-label')||e.textContent).trim().replace(/\s+/g,' ').slice(0,40)));
async function run(port,cs,vp,idx,label,file){const{p,c}=await load(port,cs,vp);try{const start=p.url();const ok=await p.evaluate((i,l)=>{window.$had=new Set(document.querySelectorAll('*'));const k=$keys(document.querySelector('main')||document.body).filter(e=>(e.getAttribute('aria-label')||e.textContent).trim().replace(/\s+/g,' ').slice(0,40)===l)[0];if(!k)return false;k.scrollIntoView({block:'center'});k.click();return true},idx,label);if(!ok)return{miss:true};await sleep(900);if(p.url()!==start)return{nav:p.url()};const r=await p.evaluate(()=>$pop().map(e=>({head:e.textContent.trim().replace(/\s+/g,' ').slice(0,60),els:$read(e)})));if(r.length&&file)await p.screenshot({path:file});return{r}}catch(e){return{err:e.message.slice(0,100)}}finally{await c.close()}}
for(const cs of only)for(const vp of["pc","ph"]){let w=await load(PO,cs,vp);await w.c.close();w=await load(PN,cs,vp);const ks=[...new Set(await names(w.p))].filter(Boolean);await w.c.close();console.log(`## ${cs} ${vp}: ${ks.length} 个键`);let n=0;
for(const[i,l]of ks.entries()){const f=`${OUT}/${cs}-${vp}-${String(i).padStart(2,"0")}`;const nw=await run(PN,cs,vp,i,l,f+"-new.png");if(!nw.r?.length){if(nw.err||nw.miss)console.log(`  ? ${l} ${J(nw)}`);continue}n++;const od=await run(PO,cs,vp,i,l,f+"-old.png");
for(const[q,x]of nw.r.entries()){const o=od.r?.[q];const bad=x.els.filter((e,i)=>e.own&&e.k<3&&e.op>.95&&e.k!==o?.els[i]?.k);const bad0=x.els.filter((e,i)=>e.own&&e.k<3&&e.op>.95&&e.k===o?.els[i]?.k);const ch=o&&o.els.length===x.els.length?x.els.filter((e,i)=>e.st!==o.els[i].st):null;
console.log(`  [${i}] ${l} → ${x.head.slice(0,34)} | 底 ${x.els[0]?.bgl} | 样式变了 ${ch?ch.length:`个数 ${o?.els.length}→${x.els.length}`}${ch?.length?" "+J([...new Set(ch.map(e=>`${e.t}(底${e.bgl})`))].slice(0,8)):""}${bad.length?" !!新的低对比 "+J(bad.map(e=>[e.t,e.k])):""}${bad0.length?" 原来就低 "+J(bad0.slice(0,4).map(e=>[e.t,e.k])):""}`)}}
console.log(`  弹出 ${n} 个`)}
await b.close();kill(mock);kill(d1);kill(d2)})();
