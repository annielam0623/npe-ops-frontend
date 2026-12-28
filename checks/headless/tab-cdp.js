// tab 套用的 CDP 小工具（headless Chrome + 平板模拟）。只连本机 mock。
const { spawn } = require("child_process");
const path = require("path");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = Number(process.env.CDP_PORT) || 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, msgId = 0, chrome;
const pending = new Map();
function cdp(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expr) {
  const r = await cdp("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function waitFor(expr, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (await evaluate(`return !!(${expr});`)) return true; } catch {}
    await sleep(150);
  }
  return false;
}
async function start() {
  chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, "chrome-profile")}`, "--window-size=1600,1000", "about:blank"]);
  let targets;
  for (let i = 0; i < 50; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (targets.find((t) => t.type === "page")) break; } catch {}
    await sleep(200);
  }
  const page = targets.find((t) => t.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
  };
  await cdp("Page.enable");
  await cdp("Runtime.enable");
}
function stop() { try { ws.close(); } catch {} try { chrome.kill(); } catch {} }
/** 设备：tablet（触屏、mobile:false 同 iPad 桌面版 Safari）/ desktop（鼠标）/ phone。 */
async function device(kind, width, height) {
  const touch = kind !== "desktop";
  await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: kind === "phone" });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
  await cdp("Emulation.setEmitTouchEventsForMouse", { enabled: touch, configuration: touch ? "mobile" : "desktop" });
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: touch ? "coarse" : "fine" }, { name: "hover", value: touch ? "none" : "hover" }] }).catch(() => {});
}
async function goto(url) { await cdp("Page.navigate", { url }); await sleep(400); }
async function shot(file) {
  const r = await cdp("Page.captureScreenshot", { format: "png" });
  require("fs").writeFileSync(file, Buffer.from(r.data, "base64"));
}
module.exports = { cdp, evaluate, waitFor, start, stop, device, goto, shot, sleep };
