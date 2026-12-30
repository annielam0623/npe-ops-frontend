// node af.js  Auto-fill 三步，改前 / 改后各拍
const {spawn,execSync}=require("child_process"),fs=require("fs"),net=require("net");const NEW=require("path").resolve(__dirname,"../.."),OLD=process.env.OLD_DIR||(()=>{throw new Error("set OLD_DIR = the before worktree")})(),HL=NEW+"/checks/headless";const pp=require(HL+"/node_modules/puppeteer-core");
const MP=17200,sleep=ms=>new Promise(r=>setTimeout(r,ms)),open=p=>new Promise(r=>{const s=net.connect(p,"127.0.0.1");s.on("connect",()=>{s.destroy();r(1)});s.on("error",()=>r(0))}),kill=p=>{try{execSync(`taskkill /PID ${p.pid} /T /F`,{stdio:"ignore"})}catch{}};
const OUT=__dirname+"/out/af";fs.mkdirSync(OUT,{recursive:true});
(async()=>{const m=spawn(process.execPath,[HL+"/g429-mock.js"],{cwd:HL,stdio:"ignore",env:{...process.env,MOCK_PORT:MP}});const ds=[["old",OLD,3395],["new",NEW,3396]].map(([k,w,p])=>[k,p,spawn("cmd",["/c",`npx next dev --turbopack -p ${p}`],{cwd:w,stdio:"ignore",env:{...process.env,API_PROXY_TARGET:`http://localhost:${MP}`,NEXT_DIST_DIR:".next-sch"}})]);
while(!(await open(MP)&&await open(3395)&&await open(3396)))await sleep(200);
const G={on:true,sectionOf:{3:"admin_office",5:"admin_office"}};
await fetch(`http://127.0.0.1:${MP}/__ctl`,{method:"POST",body:JSON.stringify({reset:true,viewer:"editor",canPublish:true,canManageLeaveTypes:true,g411:G})});
const b=await pp.launch({executablePath:process.env.CHROME||"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true});
const AF="[...document.querySelectorAll('.fixed.inset-0')].find((d) => /Auto-fill|Preview/.test(d.textContent))";
for(const[k,p]of ds)for(const[v,vp]of[["pc",{width:1440,height:1000}],["ph",{width:390,height:844,isMobile:true,hasTouch:true}]]){const g=await b.newPage();await g.setViewport(vp);try{await g.goto(`http://localhost:${p}/settings/hr?tab=schedule`,{waitUntil:"domcontentloaded",timeout:120000});await g.waitForFunction("document.querySelector('[data-ov-autofill]')",{timeout:60000});await sleep(1500);
await g.evaluate("document.querySelector('[data-ov-autofill]').click()");await sleep(2500);await g.screenshot({path:`${OUT}/1-${v}-${k}.png`});
const press=()=>g.evaluate(`(()=>{const bs=[...(${AF}?.querySelectorAll('button')??[])].filter(b=>!b.disabled);const t=bs.find(b=>/^Continue/.test(b.textContent.trim()))||bs.find(b=>b.textContent.trim()==='Preview');t?.click();return t?.textContent})()`);
for(let i=2;i<5;i++){const t=await press();await sleep(3000);await g.screenshot({path:`${OUT}/${i}-${v}-${k}.png`});console.log(k,v,i,t);if(await g.evaluate(`!!${AF}?.querySelector('[data-autofill-week]')`))break}}catch(e){console.log(k,v,e.message.slice(0,150))}await g.close()}
await b.close();kill(m);ds.forEach(d=>kill(d[2]))})();
