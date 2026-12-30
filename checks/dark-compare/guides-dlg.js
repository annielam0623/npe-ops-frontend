// node guides-dlg.js：7 Days Forecast › Guides（G484）改前 / 改后逐个状态截图 + 逐元素比样式和对比度，存到 out/guides/
// 只连 guides-mock。编译目录用 .next-build，可以和 cmp.js、检查套同时跑。
const { spawn, execSync } = require("child_process"), fs = require("fs"), net = require("net"), path = require("path");
const NEW = path.resolve(__dirname, "../.."), OLD = process.env.OLD_DIR;
if (!OLD) throw new Error("set OLD_DIR = the before worktree");
const HL = NEW + "/checks/headless", pp = require(HL + "/node_modules/puppeteer-core");
const MP = 19400, PO = 3381, PN = 3382, OUT = __dirname + "/out/guides";
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const open = (p) => new Promise((r) => { const s = net.connect(p, "localhost"); s.on("connect", () => { s.destroy(); r(true); }); s.on("error", () => r(false)); });
const kill = (p) => { try { execSync(`taskkill /PID ${p.pid} /T /F`, { stdio: "ignore" }); } catch {} };
const dev = (w, port) => spawn("cmd", ["/c", `npx next dev --turbopack -p ${port}`], { cwd: w, stdio: "ignore", env: { ...process.env, API_PROXY_TARGET: `http://localhost:${MP}`, NEXT_DIST_DIR: ".next-build" } });
const LIB = `
window.$c=v=>{const c=document.createElement('canvas').getContext('2d',{willReadFrequently:true});c.fillStyle=v;c.fillRect(0,0,1,1);return[...c.getImageData(0,0,1,1).data]};
window.$lum=c=>{const f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4};return .2126*f(c[0])+.7152*f(c[1])+.0722*f(c[2])};
window.$bg=e=>{const st=[];for(let x=e;x;x=x.parentElement){const c=$c(getComputedStyle(x).backgroundColor);if(c[3])st.push(c);if(c[3]===255)break}let b=[6,16,28];for(const c of st.reverse()){const a=c[3]/255;b=b.map((v,i)=>v*(1-a)+c[i]*a)}return b};
window.$read=()=>[...document.querySelectorAll('main *, [role=dialog], [role=dialog] *')].filter(e=>{const r=e.getBoundingClientRect();return r.width>2&&r.height>2&&!e.closest('[data-fit-labels]')}).map(e=>{const s=getComputedStyle(e),own=[...e.childNodes].filter(n=>n.nodeType===3).map(n=>n.data.trim()).join('');let k=null;if(own){const b=$bg(e),c=$c(s.color),a=c[3]/255,f=[0,1,2].map(i=>b[i]*(1-a)+c[i]*a),x=$lum(b),y=$lum(f);k=+((Math.max(x,y)+.05)/(Math.min(x,y)+.05)).toFixed(2)}const r=e.getBoundingClientRect();return{t:(own||e.getAttribute('aria-label')||e.tagName).slice(0,40),dlg:!!e.closest('[role=dialog]'),k,size:Math.round(r.width*10)/10+'x'+Math.round(r.height*10)/10,off:e.disabled||false,st:{color:s.color,bg:s.backgroundColor,border:s.borderTopColor,bw:s.borderTopWidth,glow:s.boxShadow,pad:s.padding,font:s.fontSize+'/'+s.fontWeight,radius:s.borderRadius}}})`;
const day = (d, t) => `[data-roster-day="${d}"] [data-roster-row="${t}"]`;

async function walk(b, port, tag, vp) {
  const page = await b.newPage(), got = {}, errs = [];
  page.on("pageerror", (e) => errs.push(String(e).slice(0, 150)));
  page.on("dialog", (d) => void d.accept());
  await page.setViewport(vp);
  await page.evaluateOnNewDocument(LIB + `;(()=>{const R=Date,t=R.parse("2026-12-28T20:00:00Z");class D extends R{constructor(...a){a.length?super(...a):super(t)}static now(){return t}}globalThis.Date=D})()`);
  await page.goto(`http://localhost:${port}/forecast`, { waitUntil: "networkidle2", timeout: 180000 });
  await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}nextjs-portal{display:none!important}" });
  const click = async (sel, label) => {
    await page.waitForFunction((s, t) => [...document.querySelectorAll(s)].some((e) => e.getClientRects().length && (!t || e.textContent.trim().startsWith(t))), { timeout: 30000 }, sel, label ?? null);
    const h = await page.evaluateHandle((s, t) => [...document.querySelectorAll(s)].find((e) => e.getClientRects().length && (!t || e.textContent.trim().startsWith(t))), sel, label ?? null);
    await h.evaluate((e) => { e.scrollIntoView({ block: "center" }); e.click(); });
    await sleep(350);
  };
  const snap = async (n) => {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement?.blur());
    await sleep(150);
    await page.screenshot({ path: `${OUT}/${n}-${vp.width < 640 ? "ph" : "pc"}-${tag}.png` });
    got[n] = await page.evaluate(() => $read());
    got[n].over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  };
  await snap("0-bus");
  await click('[data-forecast-tab="guides"]');
  await page.waitForSelector("[data-roster-day]");
  await page.evaluate(() => scrollTo(0, 0));
  await snap("1-roster");
  await click('[aria-label="Next week"]');
  await page.waitForFunction(() => document.querySelector("[data-period-label]").textContent.startsWith("Jan 3") && document.querySelector("[data-roster-day]"));
  await page.evaluate(() => scrollTo(0, 0));
  await snap("1b-next-week");
  await click("[data-period-nav] button", "This week");
  await page.waitForSelector('[data-roster-day="2026-12-30"]');
  await click(`${day("2026-12-30", "West Rim")} [data-add-guide]`);
  await snap("2-picker-close");
  await click('[data-guide-option="off"]', "Lena Park");
  await snap("3-off-back");
  await click('[role="dialog"] button', "Assign anyway");
  await snap("4-roster-undo");
  await click('[data-guides-screen="month"]');
  await page.waitForSelector("[data-month-cell]");
  await page.evaluate(() => scrollTo(0, 0));
  await snap("5-month");
  await click('[aria-label="Next month"]');
  await page.waitForFunction(() => document.querySelector("[data-period-label]").textContent === "January 2027" && document.querySelector("[data-month-cell]"));
  await page.evaluate(() => scrollTo(0, 0));
  await snap("5b-next-month");
  await click('[data-month-cell="43|2027-01-05"]');
  await snap("6-day-close");
  await click('[data-set-status="off"]');
  await click('[data-month-cell="43|2027-01-05"]');
  await snap("7-day-undo");
  await page.close();
  return { got, errs };
}

(async () => {
  const mock = spawn(process.execPath, [HL + "/guides-mock.js"], { cwd: HL, stdio: "ignore", env: { ...process.env, MOCK_PORT: String(MP) } });
  const d1 = dev(OLD, PO), d2 = dev(NEW, PN);
  let b, bad = 0;
  try {
    while (!((await open(PO)) && (await open(PN)) && (await open(MP)))) await sleep(300);
    b = await pp.launch({ executablePath: process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox", "--hide-scrollbars"] });
    for (const [v, vp] of [["pc", { width: 1440, height: 1000 }], ["ph", { width: 390, height: 844, isMobile: true, hasTouch: true }]]) {
      const o = await walk(b, PO, "old", vp), w = await walk(b, PN, "new", vp);
      if (o.errs.length || w.errs.length) { bad++; console.log("page errors", o.errs, w.errs); }
      for (const n of Object.keys(w.got)) {
        const A = o.got[n], B = w.got[n];
        console.log(`## ${n} ${v}: ${A.length} → ${B.length} elements, sideways ${A.over} → ${B.over}`);
        if (A.length !== B.length) { bad++; continue; }
        const seen = new Set();
        B.forEach((e, i) => {
          const a = A[i], ch = Object.keys(e.st).filter((k) => e.st[k] !== a.st[k]).map((k) => `${k}: ${a.st[k]} → ${e.st[k]}`);
          if (a.size !== e.size) ch.push(`size: ${a.size} → ${e.size}`);
          const low = e.k !== null && e.k < 4.5 && !e.off && e.k < (a.k ?? 99);
          if (low) bad++;
          const line = `${e.dlg ? "[dialog] " : ""}${e.t}${e.off ? " (disabled)" : ""} contrast ${a.k} → ${e.k}${low ? " !!LOW" : ""} | ${ch.join("; ")}`;
          if (ch.length && !seen.has(line)) { seen.add(line); console.log("  " + line); }
        });
        const lowNow = B.filter((e) => e.dlg && e.k !== null && e.k < 4.5 && !e.off).map((e) => `${e.t} ${e.k}`);
        if (lowNow.length) console.log("  dialog text under 4.5 (new):", [...new Set(lowNow)].join(", "));
      }
    }
    console.log(bad ? `${bad} PROBLEMS` : "ALL PASS");
  } finally { await b?.close(); kill(mock); kill(d1); kill(d2); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
