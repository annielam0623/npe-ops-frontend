// 模拟后端：导游填可工作日 /field/availability（形状照后端 1d59a3a1 routers/guide_availability.py、services/guide_availability.py my_month）。
// 只连本机，不连真实后端。今天固定是 2026-12-31（周四），能改的第一天 = 下一个周日 2027-01-03。
// 控制：POST /__ctl {reset, auth: "ok"|"out"|"pw"|"notLinked", home: bool, monthFail: {status, detail}, saveFail: {status, detail}, slow: {"2027-02": ms}, saveDelay}；GET /__log。
const http = require("http");
const PORT = Number(process.env.MOCK_PORT) || 8799;
const NAME = "ZZ Test Guide";
let ctl, log, db;
function reset() {
  ctl = { auth: "ok", home: false, monthFail: null, saveFail: null, slow: {}, saveDelay: 0 };
  log = [];
  db = { "2026-12-28": "available", "2027-01-05": "available", "2027-01-06": "off", "2027-02-01": "available" };
}
reset();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
const page = (res, body) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end(`<!doctype html><title>mock</title>${body}`); };
function month(m) {
  const n = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate();
  const days = Array.from({ length: n }, (_, i) => {
    const day = `${m}-${String(i + 1).padStart(2, "0")}`;
    return { day, status: db[day] || null, by_office: false, editable: day >= "2027-01-03" && day <= "2027-12-31" };
  });
  const home = ctl.home ? { home: "/driver", home_label: "Back to my day" } : {};
  return { month: m, today: "2026-12-31", name: NAME, editable_from: "2027-01-03", editable_to: "2027-12-31", days, ...home };
}
http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  let raw = "";
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  if (u.pathname === "/__ctl") { if (body.reset) reset(); delete body.reset; Object.assign(ctl, body); return json(res, 200, {}); }
  if (u.pathname === "/__log") return json(res, 200, log);
  log.push({ method: req.method, path: u.pathname, query: u.search, body });
  if (u.pathname === "/auth/login") return page(res, "login");
  if (u.pathname === "/auth/change-password") return page(res, "change password");
  if (u.pathname === "/guide" || u.pathname === "/driver") return page(res, "my day");
  if (u.pathname.startsWith("/my-availability/api/")) {
    if (ctl.auth === "out") return json(res, 401, { detail: "Authentication required" });
    if (ctl.auth === "pw") return json(res, 403, { detail: "Password change required" });
    if (ctl.auth === "notLinked") return json(res, 403, { detail: "Your login is not linked to a guide record. Ask the office." });
    if (u.pathname.endsWith("/month")) {
      const m = u.searchParams.get("month");
      const out = month(m);
      await sleep(ctl.slow[m] || 0);
      return ctl.monthFail ? json(res, ctl.monthFail.status, { detail: ctl.monthFail.detail }) : json(res, 200, out);
    }
    if (u.pathname.endsWith("/days") && req.method === "PUT") {
      await sleep(ctl.saveDelay);
      if (ctl.saveFail === "drop") return req.socket.destroy();
      if (ctl.saveFail) return json(res, ctl.saveFail.status, { detail: ctl.saveFail.detail, failed: null });
      for (const c of body.changes) db[c.day] = c.status;
      return json(res, 200, { ok: true, changed: body.changes.length });
    }
  }
  // 司机 / 导游账号读不到全站外框的接口（auth.py require_frame_user / require_staff_or_partner）。
  if (u.pathname.startsWith("/api/")) return json(res, 403, { detail: "Access denied" });
  json(res, 404, { detail: "Not Found" });
}).listen(PORT, () => console.log(`fa mock on ${PORT}`));
