// PREVIEW 截图：Working Record「Relay 和开团分开」。先起 wr-relay-preview-mock 和 next dev。
//   APP_URL=… MOCK_URL=… CDP_PORT=… CHROME_PROFILE_DIR=… node wr-relay-preview-shots.js <输出目录> <before|after>
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const APP = process.env.APP_URL, MOCK = process.env.MOCK_URL, PORT = Number(process.env.CDP_PORT), OUT = process.argv[2], TAG = process.argv[3];
const AFTER = TAG === "after";
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0, failed = 0; const pend = new Map(), errors = [], sizes = {};
const cdp = (method, params = {}) => new Promise((ok, no) => { pend.set(++id, { ok, no }); ws.send(JSON.stringify({ id, method, params })); });
async function ev(e) { const r = await cdp("Runtime.evaluate", { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description + " @ " + e.slice(0, 120)); return r.result.value; }
async function until(e) { for (let i = 0; i < 150; i++) { try { if (await ev(`return !!(${e})`)) return; } catch {} await sleep(150); } throw Error("timeout: " + e); }
const check = (n, ok, d = "") => { if (!ok) failed++; console.log(ok ? "PASS" : "FAIL", n, d); };
async function shot(name, sel, pad = 6, maxH = 1e5) {
  let clip;
  if (sel) clip = await ev(`const r=(${sel}).getBoundingClientRect();return{x:Math.max(0,r.x+scrollX-${pad}),y:Math.max(0,r.y+scrollY-${pad}),width:Math.min(r.width+${2 * pad},innerWidth),height:Math.min(r.height+${2 * pad},${maxH}),scale:1}`);
  const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: !!clip, ...(clip ? { clip } : {}) });
  fs.writeFileSync(path.join(OUT, `${name}-${TAG}.png`), Buffer.from(data, "base64"));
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
    for (const mode of ["desk", "phone", "night"]) {
      const phone = mode === "phone";
      const seen = {};
      const read = async (where) => { seen[where] = await ev(`const o={};for(const [k,s] of Object.entries({relay:'[data-wr-cell="101|2026-12-20"] [data-wr-job]',tour:'[data-wr-cell="102|2026-12-23"] [data-wr-job]',assistant:'[data-wr-cell="105|2026-12-21"] [data-wr-job]',nc:'[data-wr-cell="101|2026-12-25"] [data-wr-job]'})){const e=document.querySelector(s);if(e)o[k]=${color("e")}}return o`); };
      const table = async () => { if (phone) await ev(`document.querySelectorAll('[data-wr-section] .overflow-x-auto').forEach(e=>e.scrollLeft=130)`); };
      await open(mode);
      await ev(`${S("[data-wr-prev]")}.click()`); await until(S('[data-wr-cell="101|2026-12-20"] [data-wr-job]')); await table(); await sleep(300);
      sizes[`${mode} week`] = await ev(`return [...document.querySelectorAll('[data-wr-row],[data-wr-section]')].map(e=>e.offsetHeight).join()`);
      check(`${mode} Week 整页不横晃`, await ev(`return document.documentElement.scrollWidth<=innerWidth`));
      await read("week"); await shot(`week-${mode}`, S("[data-working-record]"));
      if (mode !== "phone") { await shot(`both-${mode}`, S('[data-wr-row="102"]'), 0); await shot(`dg-${mode}`, S('[data-wr-row="103"]'), 0); }
      // 当天快照弹窗：Ben 12/22 = Relay + 开团；Cindy 12/21 = 只当助理。
      for (const [n, cam] of [["snap", "102|2026-12-22"], ["snapasst", "105|2026-12-21"]]) {
        await ev(`${S(`[data-wr-cam="${cam}"]`)}.click()`); await until(`document.querySelector('[data-wr-snapshot]')?.textContent.includes('Excalibur')`); await sleep(200);
        await shot(`${n}-${mode}`, S("[role=dialog]")); await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" }); await sleep(200);
      }
      await ev(`${S('[data-wr-span="month"]')}.click()`); await until(S('[data-wr-cell="101|2026-12-01"], [data-wr-cell="102|2026-12-01"] [data-wr-job]')); await sleep(500); await table();
      sizes[`${mode} month`] = await ev(`return [...document.querySelectorAll('[data-wr-row],[data-wr-section]')].map(e=>e.offsetHeight).join()`);
      await read("month"); await shot(`month-${mode}`, S('[data-wr-section="drivers"]'), 6, phone ? 1100 : 1e5);
      await ev(`${S('[data-wr-name="101"]')}.click()`); await until(S("[data-wr-month]")); await sleep(300); await read("person");
      sizes[`${mode} person`] = await ev(`return [...document.querySelectorAll('[data-wr-month] [data-wr-cell]')].map(e=>e.offsetHeight).join()`);
      await ev(`${S("[data-wr-back]")}.click()`); await until(S("[data-wr-row]")); await sleep(300);
      await ev(`${S('[data-wr-name="102"]')}.click()`); await until(S("[data-wr-month]")); await sleep(300);
      await shot(`person-${mode}`, `${S("[data-wr-month]")}.parentElement`);
      if (mode === "desk") { await ev(`${S("[data-wr-back]")}.click()`); await until(S("[data-wr-row]")); await sleep(300); await ev(`${S('[data-wr-name="101"]')}.click()`); await until(S("[data-wr-totals]")); await sleep(300); await shot("totals-a", S("[data-wr-totals]")); }
      if (AFTER) {
        console.log(mode, JSON.stringify(seen.week));
        const w = seen.week, bg = (k) => w[k].split("|")[0];
        check(`${mode} Relay 和开团底色不同、字不同`, bg("relay") !== bg("tour") && w.relay.endsWith("|Relay driver") && w.tour.endsWith("|Driver"));
        check(`${mode} 助理不填底、写 not paid`, bg("assistant") === "rgba(0, 0, 0, 0)" && w.assistant.endsWith("|Relay assistant · not paid"));
        check(`${mode} 没点 Completed 的 Relay：粉底 + 虚线`, bg("nc") === bg("relay") && w.nc.includes("|dashed|"));
        check(`${mode} Week / Month / 个人月历同色`, seen.month.relay === w.relay && seen.month.tour === w.tour && seen.person.relay === w.relay);
      }
    }
    if (AFTER) {
      await open("desk", "&relaytotals=1"); await ev(`${S('[data-wr-name="101"]')}?.click()`); await until(S("[data-wr-totals]")); await sleep(300); await shot("totals-b", S("[data-wr-totals]"));
      console.log("B:", (await ev(`return ${S("[data-wr-totals]")}.innerText`)).replace(/\s+/g, " "));
      const old = JSON.parse(fs.readFileSync(path.join(OUT, "sizes-before.json")));
      for (const k of Object.keys(sizes)) if (k.startsWith("phone")) console.log("INFO", k, sizes[k] === old[k] ? "同高" : `${old[k]} → ${sizes[k]}`); else check(`${k} 行高、格子高跟改前一样`, sizes[k] === old[k], sizes[k] === old[k] ? "" : `${old[k]} → ${sizes[k]}`);
    }
    fs.writeFileSync(path.join(OUT, `sizes-${TAG}.json`), JSON.stringify(sizes));
    check("页面没有报错", !errors.length, errors.join("\n").slice(0, 500));
  } finally { try { await cdp("Browser.close"); } catch {} chrome.kill(); }
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
