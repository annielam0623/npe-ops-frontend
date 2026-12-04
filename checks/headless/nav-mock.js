// 模拟后端：Dispatch 单子页只需要 /api/me。控制：POST /__ctl {fail401, role}。
const http = require("http");
const { permsBody } = require("./role-standard");
const ctl = { fail401: false, forbid: false, admin: false, supervisor: false };
const log = [];
function send(res, status, body) { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(body)); }
function readBody(req) { return new Promise((r) => { let d = ""; req.setEncoding("utf8"); req.on("data", (c) => (d += c)); req.on("end", () => r(d ? JSON.parse(d) : null)); }); }
http.createServer(async (req, res) => {
  const p = new URL(req.url, "http://x").pathname;
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") { Object.assign(ctl, await readBody(req)); return send(res, 200, ctl); }
  if (p === "/auth/login") { res.setHeader("Content-Type", "text/html"); return res.end("LOGIN"); }
  log.push({ method: req.method, path: p, cookie: req.headers.cookie || "" });
  // 旧后台的页面 / 样式 / 表单提交（分批切换：ops 自己没有的路径原样转过来）。
  // 对照表里没有的旧后台页面（测「旧页面经 ops 打开」）；Bug Reports 2026-12-03 切换后不再拿它测。
  if (p === "/admin/system/legacy-only") { res.setHeader("Content-Type", "text/html"); return res.end('<link rel="stylesheet" href="/static/admin.css"><h1>LEGACY PAGE</h1>'); }
  if (p === "/admin/settings/hr") { res.setHeader("Content-Type", "text/html"); return res.end('<link rel="stylesheet" href="/static/admin.css"><h1>LEGACY HR</h1>'); }
  if (p === "/static/admin.css") { res.setHeader("Content-Type", "text/css"); return res.end("h1{color:red}"); }
  if (p === "/admin/settings/hr/save" && req.method === "POST") { res.setHeader("Set-Cookie", "flash=saved; Path=/; HttpOnly"); res.statusCode = 303; res.setHeader("Location", "/admin/settings/hr"); return res.end(); }
  if (ctl.fail401) return send(res, 401, { detail: "Authentication required" });
  if (ctl.forbid) return send(res, 403, { detail: "Staff access required" });
  // 只看勾（2026-11-01）：按角色标准回。
  if (p === "/api/me/permissions") return send(res, 200, permsBody(ctl.admin ? "admin" : ctl.supervisor ? "supervisor" : "staff"));
  if (p === "/api/me") return send(res, 200, { id: 1, username: "zztest", display_name: "ZZ Test", initials: "ZT", role: ctl.admin ? "admin" : ctl.supervisor ? "supervisor" : "staff", is_admin: ctl.admin, is_superadmin: false, is_supervisor: ctl.admin || ctl.supervisor });
  if (p === "/api/dispatch/manifest") return send(res, 500, { detail: "mock" });
  send(res, 404, { detail: "mock: not found" });
}).listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("sheet mock on 8799"));
