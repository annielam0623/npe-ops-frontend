// PREVIEW 截图：Working Record 的 Work / Tour 筛选。先起 wr-relay-preview-mock 和 next dev。
//   APP_URL=… MOCK_URL=… CDP_PORT=… CHROME_PROFILE_DIR=… node wr-filter-preview-shots.js <输出目录>
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const APP = process.env.APP_URL, MOCK = process.env.MOCK_URL, PORT = Number(process.env.CDP_PORT), OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0, failed = 0; const pend = new Map(), errors = [], downloads = [];
const cdp = (method, params = {}) => new Promise((ok, no) => { pend.set(++id, { ok, no }); ws.send(JSON.stringify({ id, method, params })); });
async function ev(e) { const r = await cdp("Runtime.evaluate", { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description + " @ " + e.slice(0, 120)); return r.result.value; }
async function until(e) { for (let i = 0; i < 150; i++) { try { if (await ev(`return !!(${e})`)) return; } catch {} await sleep(150); } throw Error("timeout: " + e); }
const check = (n, ok, d = "") => { if (!ok) failed++; console.log(ok ? "PASS" : "FAIL", n, d); };
async function shot(name, sel, pad = 6, maxH = 1e5) {
  let clip;
  if (sel) clip = await ev(`const r=(${sel}).getBoundingClientRect();return{x:Math.max(0,r.x+scrollX-${pad}),y:Math.max(0,r.y+scrollY-${pad}),width:Math.min(r.width+${2 * pad},innerWidth),height:Math.min(r.height+${2 * pad},${maxH}),scale:1}`);
  const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: !!clip, ...(clip ? { clip } : {}) });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, "base64"));
}
const S = (s) => `document.querySelector(${JSON.stringify(s)})`;
async function open(mode, q = "") {
  const phone = mode === "phone";
  await cdp("Emulation.setDeviceMetricsOverride", { width: phone ? 390 : 1440, height: phone ? 1700 : 1000, deviceScaleFactor: phone ? 2 : 1.5, mobile: phone });
  await cdp("Page.navigate", { url: `${APP}/settings/hr?theme=${mode === "night" ? "night" : "day"}${q}` });
  await until(S('[data-hr-tab="record"]')); await sleep(400);
  await ev(`${S('[data-hr-tab="record"]')}.click()`);
  await until(S("[data-wr-row]")); await ev(`document.querySelectorAll("nextjs-portal").forEach(e=>e.style.display="none")`); await sleep(300);
}
const color = (el) => `(()=>{const x=${el};const s=getComputedStyle(x),b=getComputedStyle(x.querySelector('b'));return [s.backgroundColor,b.color,s.borderStyle,s.borderColor,x.querySelector('b').textContent.replace('📷','')].join('|')})()`;
(async () => {
  const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${process.env.CHROME_PROFILE_DIR}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
  try {
    let t; for (let i = 0; i < 60 && !t; i++) { try { t = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((x) => x.type === "page"); } catch {} if (!t) await sleep(200); }
    ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description); if (m.id) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.no(Error(m.error.message)) : p.ok(m.result); } };
    await cdp("Page.enable"); await cdp("Runtime.enable");
    await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify({ superadmin: true }) });
    const CARDS = `[...document.querySelectorAll('[data-wr-section] [data-wr-cell]')].flatMap(c=>[...c.querySelectorAll('[data-wr-job]')].map(j=>{const b=j.querySelector('b');const role=b.textContent.replace('📷','');return {cell:c.dataset.wrCell,role,title:j.textContent.slice(b.textContent.length).split(' · ')[0],cam:!!j.querySelector('[data-wr-cam]')}}))`;
    const cards = () => ev(`return ${CARDS}`);
    const pick = async (which, label) => {
      await ev(`${S(`[data-wr-filter-${which}]`)}.click()`); await until(S("[role=option]"));
      const opts = await ev(`return [...document.querySelectorAll("[role=option]")].map(e=>e.textContent.trim())`);
      if (label) await ev(`[...document.querySelectorAll("[role=option]")].find(e=>e.textContent.trim()===${JSON.stringify(label)}).click()`);
      await sleep(200); return opts;
    };
    const KIND = { Relay: (c) => c.role.startsWith("Relay"), "Tour guide": (c) => c.role === "Guide", "Bus driver": (c) => c.role === "Driver", "Driver & Guide": (c) => c.role === "Driver & Guide" };
    const key = (l) => l.map((c) => c.cell + c.role + c.title).join(";");
    const people = (l) => new Set(l.map((c) => c.cell.split("|")[0])).size;
    async function verify(n, all, work, tour) {
      const want = all.filter((c) => (!work || KIND[work](c)) && (!tour || (!KIND.Relay(c) && c.title === tour))), got = await cards();
      const dom = await ev(`return {rows:document.querySelectorAll('[data-wr-section="drivers"] [data-wr-week]:first-of-type [data-wr-row], [data-wr-section="guides"] [data-wr-week]:first-of-type [data-wr-row]').length,heads:[...document.querySelectorAll('[data-wr-section] h3')].reduce((s,e)=>s+Number(e.textContent.split('— ')[1]),0),note:document.querySelector('[data-wr-filter-note]')?.innerText,exp:!!document.querySelector('[data-wr-export-note]')}`);
      check(`${n}：卡片只剩符合的 ${want.length}/${all.length}，人数 ${people(want)}`, key(want) === key(got) && dom.heads === people(want) && dom.rows === people(want), dom.note);
      const cells = new Set(got.map((c) => c.cell)); const shouldCam = [...cells].filter((c) => !c.endsWith(TODAY));
      check(`${n}：每天的 📷 都还在`, got.filter((c) => c.cam).length === shouldCam.length);
      if (work || tour) check(`${n}：写明 exports everyone`, dom.exp);
    }
    const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
    const W = S("[data-working-record]");
    for (const mode of ["desk", "phone", "night"]) {
      await open(mode);
      await ev(`${S("[data-wr-prev]")}.click()`); await until(S('[data-wr-cell="101|2026-12-20"] [data-wr-job]')); await sleep(300);
      const all = await cards();
      const wide = async (n) => check(`${mode} ${n} 整页不横晃`, await ev(`return document.documentElement.scrollWidth<=innerWidth`));
      check(`${mode} 没筛：没有筛选提示`, await ev(`return !${S("[data-wr-filter-note]")}&&!${S("[data-wr-export-note]")}`));
      await wide("没筛"); await shot(`f-none-${mode}`, W);
      const workOpts = await pick("work"); await shot(`f-workmenu-${mode}`, null); await ev(`${S("[data-wr-filter-work]")}.click()`); await sleep(150);
      const tourOpts = await pick("tour"); await shot(`f-tourmenu-${mode}`, null); await ev(`${S("[data-wr-filter-tour]")}.click()`); await sleep(150);
      check(`${mode} Work 选项`, workOpts.join() === "All,Relay,Tour guide,Bus driver,Driver & Guide", workOpts.join());
      const tours = [...new Set(all.filter((c) => !KIND.Relay(c)).map((c) => c.title))].sort((a, b) => a.localeCompare(b));
      check(`${mode} Tour 选项 = 这周实际有的团`, tourOpts.join() === ["All", ...tours].join(), tourOpts.join());
      await pick("work", "Relay"); await verify(`${mode} Relay`, all, "Relay"); await wide("Relay"); await shot(`f-relay-${mode}`, W);
      if (mode === "desk") for (const k of ["Tour guide", "Bus driver", "Driver & Guide"]) { await pick("work", k); await verify(`desk ${k}`, all, k); }
      await pick("work", "All"); await pick("tour", "South Rim"); await verify(`${mode} South Rim`, all, "", "South Rim"); await shot(`f-tour-${mode}`, W);
      await pick("work", "Bus driver"); await verify(`${mode} Bus driver + South Rim`, all, "Bus driver", "South Rim"); await shot(`f-both-${mode}`, W);
      await pick("work", "Relay"); check(`${mode} 没结果：一句空状态、没有空表`, await ev(`return !!${S("[data-wr-filter-empty]")}&&!${S("[data-wr-section]")}`)); await shot(`f-empty-${mode}`, W);
      await ev(`${S("[data-wr-filter-clear]")}.click()`); await sleep(200); check(`${mode} Clear 后跟没筛一样`, key(await cards()) === key(all));
      if (mode === "desk") {
        await pick("work", "Bus driver"); await pick("tour", "South Rim");
        await ev(`${S('[data-wr-span="month"]')}.click()`); await until(S('[data-wr-cell="102|2026-12-01"], [data-wr-cell="102|2026-12-06"]')); await sleep(500);
        check("换到整月，筛选还在", (await cards()).every((c) => c.role === "Driver" && c.title === "South Rim") && (await cards()).length > 0); await shot("f-month-desk", W);
        // Export：整月、全部人。
        await ev(`window.__csv=null;const o=URL.createObjectURL;URL.createObjectURL=(b)=>{b.text().then(t=>window.__csv=t);return o.call(URL,b)}`);
        await ev(`${S("[data-wr-export]")}.click()`); await until("window.__csv");
        const csv = await ev("return window.__csv"); check("筛选开着时 Export 仍是全部人、含 relay", ["Aaron", "Ben", "Carlos", "Amy", "Cindy"].every((n) => csv.includes("ZZ Test " + n)) && csv.includes("Hotel pickups"));
        await ev(`${S('[data-wr-name="101"]')}.click()`); await until(S("[data-wr-totals]")); await sleep(300);
        const text = (await ev(`return ${W}.innerText`)).replace(/\s+/g, " ");
        check("个人月历没有跟着筛、relay only 默认显示", text.includes("Relay driver") && /of these: relay only/.test(text) && !(await ev(`return !!${S("[data-wr-filter]")}`)), text.slice(text.indexOf("totals")));
        await shot("f-person-desk", W); await shot("f-totals-desk", S("[data-wr-totals]"));
        await ev(`${S("[data-wr-back]")}.click()`); await until(S("[data-wr-row]")); check("回到总表，筛选还在", await ev(`return ${S("[data-wr-filter-note]")}.innerText.includes("Bus driver · South Rim")`));
      }
    }
    check("页面没有报错", !errors.length, errors.join("\n").slice(0, 500));
  } finally { try { await cdp("Browser.close"); } catch {} chrome.kill(); }
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
