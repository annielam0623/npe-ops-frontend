// 全深色（?theme=night）版式检查用的模拟接口：自己不造数据，按 ctl.upstream 原样转给现成的模拟
//   dr（Dashboard）/ man（Main manifest）/ sch（Staff Schedule）/ sc（My schedule 换班）/ db（Dashboard 排班）/ g422（Multi Orders 卡）；
//   深色乙类：fc / dor / mt / cp / pt / ws / flt / ns / da / mf / cs（用到时才起）。
// 控制：POST /__ctl {upstream, up: {...转给那个模拟的 __ctl}}。上游在 MOCK_PORT+21 起的几个端口上由本进程起，退出时一起关。
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const PORT = Number(process.env.MOCK_PORT) || 8799;
const FILES = { dr: "dr-mock.js", man: "man-mock.js", sch: "sch-mock.js", sc: "sc-mock.js", db: "dbsec-mock.js", g422: "g422-mock.js" };
// 深色乙类 16 页用到的模拟：用到时才起（ctl 切到它的时候），省内存。
const LAZY = { fc: "fc-mock.js", dor: "dor-mock.js", mt: "mt-mock.js", cp: "cp-mock.js", pt: "pt-mock.js", ws: "ws-mock.js", flt: "flt-mock.js", ns: "ns-mock.js", da: "da-mock.js", mf: "mf-mock.js", cs: "cs-mock.js" };
const PORTS = {};
const start = (k, f, i) => {
  // dbsec-mock 自己还会在 +1x 上起上游，几个之间隔开 20。
  PORTS[k] = PORT + 100 + i * 20;
  return spawn(process.execPath, [path.join(__dirname, f)], { env: { ...process.env, MOCK_PORT: String(PORTS[k]) }, stdio: "ignore" });
};
const kids = Object.entries(FILES).map(([k, f], i) => start(k, f, i));
const lazyIndex = Object.fromEntries(Object.keys(LAZY).map((k, i) => [k, Object.keys(FILES).length + i]));
const wake = (k) => { if (LAZY[k] && !PORTS[k]) kids.push(start(k, LAZY[k], lazyIndex[k])); };
const stop = () => kids.forEach((k) => { try { k.kill(); } catch {} });
process.on("exit", stop);
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

let upstream = "dr";
const raw = (req) => new Promise((resolve) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => resolve(Buffer.concat(chunks)));
});
function pass(method, url, headers, body, done, fail) {
  const up = http.request({ host: "127.0.0.1", port: PORTS[upstream], path: url, method, headers: { ...headers, host: `127.0.0.1:${PORTS[upstream]}` } }, done);
  up.on("error", fail);
  up.end(body);
}
http.createServer(async (req, res) => {
  let body = await raw(req);
  const headers = { ...req.headers };
  if (req.url === "/__ctl") {
    const b = JSON.parse(body.toString("utf8") || "{}");
    if (b.upstream) { upstream = b.upstream; wake(upstream); }
    body = Buffer.from(JSON.stringify(b.up ?? {}));
    headers["content-length"] = String(body.length);
  }
  pass(req.method, req.url, headers, body,
    (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); },
    () => { res.statusCode = 502; res.end('{"detail":"upstream mock down"}'); });
}).listen(PORT);
