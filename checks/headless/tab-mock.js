// iPad 平板 5 处改进（tab 套）的模拟后端：自己不造数据，起现成的几套模拟，按 ctl.upstream 原样转发。
//   mt（mt-mock：Morning Pickup Tracking、shortcut 条）、tt（Tour Tracking）、mf（Bus Manifest / Dispatch）、
//   rl（Relay list）、dor（Daily Operation Report）、da（Dispatch）。各在 MOCK_PORT+21 … +26 上由本进程起。
// 控制：POST /__tab {upstream}（本模拟自己的）；其余（含 /__ctl、/__log）全转给当前那一套。
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const PORT = Number(process.env.MOCK_PORT) || 8799;
const UP = { mt: PORT + 21, tt: PORT + 22, mf: PORT + 23, rl: PORT + 24, dor: PORT + 25, da: PORT + 26 };
const kids = [];
for (const [name, port] of Object.entries(UP))
  kids.push(spawn(process.execPath, [path.join(__dirname, `${name}-mock.js`)], { env: { ...process.env, MOCK_PORT: String(port) }, stdio: "ignore" }));
const stopKids = () => kids.forEach((k) => { try { k.kill(); } catch {} });
process.on("exit", stopKids);
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

let upstream = "mt";
function body(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}
http
  .createServer(async (req, res) => {
    const buf = await body(req);
    if (req.url === "/__tab") {
      try {
        const b = JSON.parse(buf.toString() || "{}");
        if (UP[b.upstream]) upstream = b.upstream;
      } catch {}
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ upstream }));
    }
    const port = UP[upstream];
    const up = http.request({ host: "127.0.0.1", port, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on("error", () => {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ detail: "upstream mock down" }));
    });
    up.end(buf);
  })
  .listen(PORT, () => console.log("tab mock on", PORT));
