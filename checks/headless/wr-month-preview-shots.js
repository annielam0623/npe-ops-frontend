// PREVIEW 截图 + 尺寸核对。先起 wr-month-preview-mock 和 next dev。
//   APP_URL=… MOCK_URL=… CDP_PORT=… CHROME_PROFILE_DIR=… node wr-month-preview-shots.js <输出目录>
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const APP = process.env.APP_URL, MOCK = process.env.MOCK_URL, PORT = Number(process.env.CDP_PORT), OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map(); const errors = []; let failed = 0;
const cdp = (method, params = {}) => new Promise((ok, no) => { pend.set(++id, { ok, no }); ws.send(JSON.stringify({ id, method, params })); });
async function ev(e) { const r = await cdp("Runtime.evaluate", { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description); return r.result.value; }
async function until(e) { for (let i = 0; i < 200; i++) { try { if (await ev(`return !!(${e})`)) return; } catch {} await sleep(200); } throw Error("timeout: " + e); }
const check = (n, ok, d = "") => { if (!ok) failed++; console.log(ok ? "PASS" : "FAIL", n, d); };
async function shot(name, clip) { const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: !!clip, ...(clip ? { clip: { scale: 1, ...clip } } : {}) }); fs.writeFileSync(path.join(OUT, name + ".png"), Buffer.from(data, "base64")); console.log("saved", name); }
async function open(w, h, q = "", mobile = false) {
  await cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1.5, mobile });
  await cdp("Page.navigate", { url: `${APP}/settings/hr${q}` });
  await until(`document.querySelector('[data-hr-tab="record"]')`); await sleep(500);
  await ev(`document.querySelector('[data-hr-tab="record"]').click()`);
  await until(`document.querySelector('[data-wr-month-table] tbody tr[data-wr-row]')`);
  await ev(`await document.fonts.ready`); await sleep(500);
}
const size = () => ev(`const t=document.querySelector('[data-wr-month-table] .overflow-x-auto');const c=[...document.querySelectorAll('[data-wrm-chip]')];const day=[...document.querySelectorAll('thead th')].slice(1,32).map(x=>x.offsetWidth);
 return {box:t.clientWidth,table:t.scrollWidth,left:t.scrollLeft,page:document.documentElement.scrollWidth-innerWidth,dayMin:Math.min(...day),dayMax:Math.max(...day),clipped:[...new Set(c.filter(x=>x.scrollWidth>x.clientWidth+1).map(x=>x.textContent))],rowMax:Math.max(...[...document.querySelectorAll('[data-wr-row]')].map(r=>r.offsetHeight)),nameLeft:document.querySelector('[data-wrm-name-head]').getBoundingClientRect().left-t.getBoundingClientRect().left}`);
const rect = (s, pad = 0) => ev(`const r=(${s}).getBoundingClientRect();return{x:Math.max(0,r.x+scrollX-${pad}),y:Math.max(0,r.y+scrollY-${pad}),width:r.width+${2 * pad},height:r.height+${2 * pad}}`);
// Relay 填底一种颜色、团不用它；助理同色字但不填底。
async function colors(tag) {
  const c = await ev(`const o={};for(const e of document.querySelectorAll('[data-wrm-chip]')){const k=/^R[12]$/.test(e.textContent)?(e.dataset.wrmChip==='relay_assistant'?'assistant':'relay'):e.dataset.wrmChip;const s=getComputedStyle(e);(o[k]??=new Set()).add(s.backgroundColor+' / '+s.color)}return Object.fromEntries(Object.entries(o).map(([k,v])=>[k,[...v]]))`);
  console.log(tag, JSON.stringify(c));
  const bg = (k) => c[k][0].split(" / ")[0];
  check(`${tag} Relay 只有一种颜色、团都不用`, c.relay.length === 1 && ["driver", "guide", "both"].every((k) => c[k].length === 1 && bg(k) !== bg("relay")));
  check(`${tag} 助理不填底`, c.assistant.length === 1 && bg("assistant") === "rgba(0, 0, 0, 0)");
}
// 16～20 号：18 号 Ben = R1 + R2 + 团 + NC；19 号 Cindy = 助理 + 团 + NC。
async function ncShots(name) {
  for (const [k, a, b] of [["relay", 101, 103], ["assistant", 112, 114]]) {
    const p = await rect(`document.querySelector('[data-wr-cell="${a}|2026-12-16"]')`), q = await rect(`document.querySelector('[data-wr-cell="${b}|2026-12-20"]')`);
    await shot(`${name}-${k}`, { x: p.x, y: p.y, width: q.x + q.width - p.x, height: q.y + q.height - p.y, scale: 3 });
  }
}
const btn = (t) => `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(t)})`;
(async () => {
  const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${process.env.CHROME_PROFILE_DIR}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
  try {
    let t; for (let i = 0; i < 60 && !t; i++) { try { t = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((x) => x.type === "page"); } catch {} if (!t) await sleep(200); }
    ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description); if (m.id) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.no(Error(m.error.message)) : p.ok(m.result); } };
    await cdp("Page.enable"); await cdp("Runtime.enable");
    await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify({ superadmin: true }) });
    for (const w of [1280, 1440]) for (const [n, q] of [["a", ""], ["b", "?vans=1"]]) {
      await open(w, 1000, q); const s = await size(); console.log(w, n, JSON.stringify(s));
      check(`${w}${n} 整页不横晃`, s.page <= 0); if (w === 1440) check(`${w}${n} 整月一屏`, s.table <= s.box + 1, `${s.table}/${s.box}`); if (w === 1280) check(`${w}${n} 31 天都在屏里`, await ev(`const b=document.querySelector('[data-wr-month-table] .overflow-x-auto').getBoundingClientRect();return document.querySelectorAll('thead th')[31].getBoundingClientRect().right<=b.right`)); check(`${w}${n} 字没被截`, !s.clipped.length, s.clipped.join());
      await shot(`m-${w}-${n}`); if (n === "a") { await colors(w); await ncShots(`nc-${w}`); }
      if (w === 1440 && n === "a") {
        await shot("m-1440-card", await rect(`document.querySelector('[data-wr-month-table]')`, 4));
        const c = await rect(`document.querySelector('[data-wr-month-table]')`); await shot("m-zoom", { x: c.x, y: c.y, width: 620, height: 330, scale: 2 });
        await ev(`document.querySelector('[data-wr-cell="101|2026-12-24"] button').click()`); await sleep(500); await shot("day-dialog", await rect(`document.querySelector('[role=dialog]')`, 12));
        const two = await ev(`return document.querySelector('[role=dialog]').innerText`); console.log("dialog:", two.replace(/\n/g, " | "));
        await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" }); await sleep(300);
        check("Esc 关弹窗", !(await ev(`return !!document.querySelector('[role=dialog]')`)));
        await ev(`document.querySelector('[data-wr-name="103"]').click()`); await sleep(1500); await shot("person"); await open(1440, 1000); await ev(`document.querySelector('[data-wr-name="113"]').click()`); await sleep(1200); await shot("person-assistant"); 
        await open(1440, 1000); await ev(`${btn("Week")}.click()`); await sleep(1200); await ev(`(${btn("‹")}||document.querySelector('[aria-label^="Previous"]')).click()`); await sleep(1200); await shot("week"); await shot("week-assistant", await rect(`document.querySelector('[data-wr-name="113"]').closest('tr')`, 2));
        await open(1440, 1000, "?theme=night"); await shot("night"); await colors("深色"); await ncShots("nc-night"); await ev(`localStorage.clear()`); await open(1440, 1000, "?theme=day");
      }
    }
    await open(390, 844, "", true); let s = await size(); console.log("390", JSON.stringify(s));
    check("390 整页不横晃", s.page <= 0); check("390 名字列固定", Math.abs(s.nameLeft) < 1); check("390 滚到今天", s.left > 0);
    await shot("phone-top"); await ev(`document.querySelector('[data-wr-month-table]').scrollIntoView()`); await sleep(400); await ev(`scrollBy(0,-60)`); await sleep(400); await shot("phone-table");
    await ev(`document.querySelector('[data-wr-cell="105|2026-12-27"] button').click()`); await sleep(500); await shot("phone-dialog");
    check("页面没有报错", !errors.length, errors.join("\n").slice(0, 600));
  } finally { try { await cdp("Browser.close"); } catch {} chrome.kill(); }
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
