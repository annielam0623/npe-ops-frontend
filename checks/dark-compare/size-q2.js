// node size-q2.js  量 shortcut 条的键、Dashboard 排班格、几周确认页班次块的实际尺寸（电脑 + 手机），只连模拟接口
const {spawn,execSync}=require("child_process"),net=require("net"),path=require("path");
const NEW=path.resolve(__dirname,"../.."),HL=NEW+"/checks/headless",pp=require(HL+"/node_modules/puppeteer-core");
const MP=10600,PN=3364;const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const open=p=>new Promise(r=>{const s=net.connect(p,"127.0.0.1");s.on("connect",()=>{s.destroy();r(true)});s.on("error",()=>r(false))});
const kill=p=>{try{execSync(`taskkill /PID ${p.pid} /T /F`,{stdio:"ignore"})}catch{}};
const JOBS=[["dr","/dashboard",{"shortcut key":"[data-shortcut]","dashboard shift card":".sched-glow"}],
 ["sc","/schedule/confirm/period/tok-abc?start=2026-11-01&weeks=3",{"period shift chip":"[data-period-confirm-shift]","row":"[data-period-day]","overflow":"html"}]];
(async()=>{const d=spawn("cmd",["/c",`npx next dev --turbopack -p ${PN}`],{cwd:NEW,stdio:"ignore",env:{...process.env,API_PROXY_TARGET:`http://localhost:${MP}`,NEXT_DIST_DIR:".next-sch"}});
while(!await open(PN))await sleep(300);
const b=await pp.launch({executablePath:process.env.CHROME||"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true,args:["--no-sandbox"]});
for(const[m,url,sel]of JOBS){const mock=spawn(process.execPath,[`${HL}/${m}-mock.js`],{cwd:HL,stdio:"ignore",env:{...process.env,MOCK_PORT:String(MP)}});
 for(let i=0;i<60&&!await open(MP);i++)await sleep(100);await sleep(400);
 for(const[v,vp]of[["pc",{width:1440,height:1000}],["ph",{width:390,height:1000,isMobile:true,hasTouch:true}]]){
  const c=await b.createBrowserContext(),p=await c.newPage();await p.setViewport(vp);
  await p.goto(`http://localhost:${PN}${url}`,{waitUntil:"domcontentloaded",timeout:180000});await sleep(1500);await p.waitForNetworkIdle({idleTime:800,timeout:15000}).catch(()=>{});await sleep(800);
  for(const[k,s]of Object.entries(sel)){const r=await p.evaluate(s=>[...document.querySelectorAll(s)].slice(0,4).map(e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return s==="html"?`scrollWidth-innerWidth=${document.documentElement.scrollWidth-innerWidth}`:`${r.width.toFixed(1)}x${r.height.toFixed(1)} font ${cs.fontSize} radius ${cs.borderRadius} border ${cs.borderTopWidth} pad ${cs.paddingTop}/${cs.paddingLeft} "${e.textContent.trim().slice(0,28)}"`}),s);
   console.log(`${v} ${k}:\n  ${r.join("\n  ")||"(none)"}`);}
  await c.close();}
 kill(mock);while(await open(MP))await sleep(100);}
await b.close();kill(d);})();
