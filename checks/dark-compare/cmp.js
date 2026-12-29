// node cmp.js <line> [names]  改前（team-message-hint = main）和改后（dark-ui）接同一个模拟接口，逐像素比
const {spawn,execSync}=require("child_process"),fs=require("fs"),net=require("net"),path=require("path");
const NEW=require("path").resolve(__dirname,"../.."),OLD=process.env.OLD_DIR||(()=>{throw new Error("set OLD_DIR = the before worktree")})(),HL=NEW+"/checks/headless";
const pp=require(HL+"/node_modules/puppeteer-core"),sharp=require(NEW+"/node_modules/sharp");
const N=+process.argv[2],only=process.argv[3]?.split(",");const MP=10200+N*400,OUT=__dirname+"/out/cmp";fs.mkdirSync(OUT,{recursive:true});
const R=require("./pages.json").filter(r=>r[0]!=="partner-tracking").concat([["partner-tracking","/partner/morning-tracking","gl"]]);
const JIA=["dashboard","schedule","my-schedule","confirm-link","manifests"];
const mine=R.filter((r,i)=>only?only.includes(r[0]):i%3===N);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const open=p=>new Promise(r=>{const s=net.connect(p,"127.0.0.1");s.on("connect",()=>{s.destroy();r(true)});s.on("error",()=>r(false))});
const kill=p=>{try{execSync(`taskkill /PID ${p.pid} /T /F`,{stdio:"ignore"})}catch{}};
const dev=(w,port)=>spawn("cmd",["/c",`npx next dev --turbopack -p ${port}`],{cwd:w,stdio:"ignore",env:{...process.env,API_PROXY_TARGET:`http://localhost:${MP}`,NEXT_DIST_DIR:[".next-checks",".next-sch",".next"][N]}});
const NOW=Date.now();
async function cmp(a,b,mask,out){const A=await sharp(a).ensureAlpha().raw().toBuffer({resolveWithObject:true}),B=await sharp(b).ensureAlpha().raw().toBuffer({resolveWithObject:true});if(A.info.width!==B.info.width||A.info.height!==B.info.height)return{size:`${A.info.width}x${A.info.height} vs ${B.info.width}x${B.info.height}`,n:-1};let n=0,x0=1e9,y0=1e9,x1=-1,y1=-1;const w=A.info.width,h=A.info.height;for(let y=0;y<h;y++)for(let x=0;x<w;x++){if(mask.some(m=>x>=m.x&&x<m.x+m.w&&y>=m.y&&y<m.y+m.h))continue;const i=(y*w+x)*4;if(Math.abs(A.data[i]-B.data[i])>2||Math.abs(A.data[i+1]-B.data[i+1])>2||Math.abs(A.data[i+2]-B.data[i+2])>2){n++;if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}}return{n,box:n?[x0,y0,x1,y1]:null};}
(async()=>{const PO=3361+N*2,PN=3362+N*2;const d1=dev(OLD,PO);await sleep(1500);const d2=dev(NEW,PN);while(!(await open(PO)&&await open(PN)))await sleep(300);
const b=await pp.launch({executablePath:process.env.CHROME||"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true,args:["--no-sandbox","--hide-scrollbars"]});const res=[];
async function shot(port,url,th,vp,file){const c=await b.createBrowserContext();const p=await c.newPage();const errs=[];p.on("pageerror",e=>errs.push(e.message.slice(0,120)));await p.setViewport(vp);
await p.evaluateOnNewDocument(`(()=>{const R=Date,t=${NOW};class D extends R{constructor(...a){a.length?super(...a):super(t)}static now(){return t}}globalThis.Date=D;})()`);
await p.goto(`http://localhost:${port}${url}${url.includes("?")?"&":"?"}theme=${th}`,{waitUntil:"domcontentloaded",timeout:180000});await sleep(1200);await p.waitForNetworkIdle({idleTime:800,timeout:12000}).catch(()=>{});
await p.addStyleTag({content:"*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}nextjs-portal{display:none!important}"});await sleep(700);
await p.screenshot({path:file});const strip=await p.evaluate(()=>[...document.querySelectorAll("[data-fit-labels]")].map(e=>{const r=e.getBoundingClientRect();return{x:Math.floor(r.x)-1,y:Math.floor(r.y)-1,w:Math.ceil(r.width)+2,h:Math.ceil(r.height)+2}}));const over=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);await c.close();return{strip,over,errs};}
for(const[n,url,m]of mine){let mock;try{mock=spawn(process.execPath,[`${HL}/${m}-mock.js`],{cwd:HL,stdio:"ignore",env:{...process.env,MOCK_PORT:String(MP)}});for(let i=0;i<60&&!await open(MP);i++)await sleep(100);await sleep(500);
const j=JIA.includes(n);
for(const[v,vp]of[["pc",{width:1440,height:1800}],["ph",{width:390,height:1800,isMobile:true,hasTouch:true}]]){const f=k=>`${OUT}/${n}-${v}-${k}.png`;
await shot(PO,url,"day",vp,f("warm"));await shot(PN,url,"day",vp,f("warm"));
const o=await shot(PO,url,"day",vp,f("old"));const w=await shot(PN,url,"day",vp,f("new"));const mask=[...o.strip,...w.strip];
const r=await cmp(f("old"),f("new"),mask,"");let line=`${j?"甲":"  "} ${n} ${v} old/new diff=${r.n}${r.box?" box="+r.box:""}${r.size||""} strip ${o.strip.map(s=>s.h)}→${w.strip.map(s=>s.h)} over ${w.over}${w.errs.length?" ERR "+w.errs[0]:""}`;
if(r.n&&!j){const o2=await shot(PO,url,"day",vp,f("old2"));const z=await cmp(f("old"),f("old2"),mask);line+=` | 同一版两次 diff=${z.n}${z.box?" box="+z.box:""}`;}
if(j){await shot(PO,url,"night",vp,f("v5"));const q=await cmp(f("v5"),f("new"),[]);line+=` | 对 v5 night diff=${q.n}${q.box?" box="+q.box:""}`;await shot(PN,url,"night",vp,f("newnight"));const q2=await cmp(f("v5"),f("newnight"),[]);line+=` | night 前后 diff=${q2.n}${q2.box?" box="+q2.box:""}`;}
fs.rmSync(f("warm"));console.log(line);}
}catch(e){console.log(n,"ERROR",e.message.slice(0,200))}finally{kill(mock);while(await open(MP))await sleep(100);}}
await b.close();kill(d1);kill(d2);})();
