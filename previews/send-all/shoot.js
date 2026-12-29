const REPO=(process.env.REPO||require("path").resolve(__dirname,"../..")).replace(/\\/g,"/");
if(!process.env.SMALL){const m=require("./mock.js");Object.defineProperty(m,"small",{enumerable:false,value:m.small})}else{}
const RR=1,R=REPO+"/node_modules/",fs=require("fs");const postcss=require(R+"postcss"),tw0=require(REPO+"/node_modules/@tailwindcss/postcss/dist/index.js"),tw=tw0.default||tw0,pp=require(R+"puppeteer-core");
(async()=>{const scenes=require("./mock.js");fs.writeFileSync("all.html",[...Object.values(scenes),...Object.values(scenes.small)].map(s=>s[0]||"").join("\n"));
const src=`@import "${REPO}/node_modules/tailwindcss/index.css" source(none);\n@source "${__dirname.replace(/\\/g,"/")}/all.html";\n`+fs.readFileSync(REPO+"/app/globals.css","utf8").replace('@import "tailwindcss";',"");
const css=(await postcss([tw({base:__dirname})]).process(src,{from:REPO+"/app/x.css"})).css;
const b=await pp.launch({executablePath:"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true,userDataDir:__dirname+"/prof",args:["--hide-scrollbars"]});const g=await b.newPage();
for(const[k,[h,w]]of Object.entries(process.env.SMALL?scenes.small:scenes)){const m=w===390;await g.setViewport({width:w,height:700,deviceScaleFactor:m?2:1.5});await g.setContent(`<!DOCTYPE html><html lang="en"><head><meta name=viewport content="width=device-width"><style>${css}</style></head><body style="padding:${m?10:16}px">${h}</body></html>`);
const o=await g.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);if(o[0]>o[1])console.log("OVERFLOW",k,o);const el=await g.$("body");await el.screenshot({path:`${process.env.OUT||"page"}/${k}.png`})}
await b.close();console.log("ok",css.length)})().catch(e=>{console.error(e);process.exit(1)})
