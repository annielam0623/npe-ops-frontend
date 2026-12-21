// 模拟后端：Content Studio › White Label（Annie 2026-12-20「White Label 全部同意推荐，动手」）。
// ⚠️ 路径照后端 AWS2-2f 暂定给的（2026-12-20），字段名是前端暂定的（types/white-label.ts）；真接口定了跟着改。
// 自己只管 /api/white-label/*、/brand/*；其余转给 cs-mock（MOCK_PORT+11，本进程起）。
// 控制：POST /__ctl {reset, unavailable, putFail, attachFail, logoFail, agentsFail, notSuper}；GET /__log（本模拟管的请求）。
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const PORT = Number(process.env.MOCK_PORT) || 8799;
const CS_PORT = PORT + 11;
const kid = spawn(process.execPath, [path.join(__dirname, "cs-mock.js")], { env: { ...process.env, MOCK_PORT: String(CS_PORT) }, stdio: "ignore" });
const stopKid = () => { try { kid.kill(); } catch {} };
process.on("exit", stopKid);
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

// 1×1 PNG。
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const ctl = {};
const log = [];
let ops, links, nextId;
function fresh() {
  nextId = 10;
  ops = [
    { id: 1, is_default: true, label: null, operator_name: "National Park Express", cs_phone: "725-777-1698", cs_email: "reservations@nationalparkexpress.com", sms_brand: "NPE", email_sender_name: "National Park Express", reply_to: "reservations@nationalparkexpress.com", reply_to_tickets: "antelope@nationalparkexpress.com", has_logo: true, active: true, updated_by: null, updated_at: null },
    { id: 2, is_default: false, label: "Gray Line", operator_name: "Gray Line Las Vegas", cs_phone: "702-555-0142", cs_email: "help@grayline-sample.com", sms_brand: "Gray Line", email_sender_name: "Gray Line Las Vegas", reply_to: null, reply_to_tickets: null, has_logo: false, active: true, updated_by: "annie", updated_at: "2026-12-21T04:40:00" },
    { id: 3, is_default: false, label: "ZZ Test Partner", operator_name: "ZZ Test Partner", cs_phone: null, cs_email: null, sms_brand: "ZZ Test", email_sender_name: null, reply_to: null, reply_to_tickets: null, has_logo: true, active: true, updated_by: "annie", updated_at: "2026-12-19T23:02:00Z" },
  ];
  // reseller_id → operator id
  links = { 257493: 2, 288810: 3 };
}
fresh();
const AGENTS = [["257493", "Gray Line"], ["288810", "Canyontours.com"], ["301455", "Viator"], ["296720", "GetYourGuide"], ["310088", "Expedia Local Expert"]];
const agentList = () =>
  AGENTS.map(([rid, name]) => {
    const op = ops.find((o) => o.id === links[rid]);
    return { reseller_id: rid, agent_name: name, orders: 12, operator_id: op ? op.id : null, operator_name: op ? op.operator_name : null };
  });

function send(res, status, body, type = "application/json") {
  res.statusCode = status;
  res.setHeader("Content-Type", type);
  res.end(Buffer.isBuffer(body) ? body : body === undefined ? "" : JSON.stringify(body));
}
function raw(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}
function proxy(req, res, body) {
  const up = http.request({ host: "127.0.0.1", port: CS_PORT, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${CS_PORT}` } }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on("error", () => send(res, 502, { detail: "upstream mock down" }));
  up.end(body);
}
const FIELDS = ["operator_name", "cs_phone", "cs_email", "sms_brand", "email_sender_name", "reply_to"];
// null = Use NPE；字符串必须非空（后端 2f 暂定）。
const badField = (b) => FIELDS.some((f) => b[f] !== null && !String(b[f] ?? "").trim()) || !String(b.label ?? "").trim();

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const buf = await raw(req);
  const json = () => (buf.length ? JSON.parse(buf.toString("utf8")) : {});
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") {
    const b = json();
    if (b.reset) { fresh(); log.length = 0; for (const k of Object.keys(ctl)) delete ctl[k]; delete b.reset; }
    Object.assign(ctl, b);
    return send(res, 200, ctl);
  }
  const bm = p.match(/^\/brand\/(\d+)\/logo$/);
  if (bm) return send(res, 200, PNG, "image/png");
  // Super Admin（White Label 现在只 Super Admin 看得到）；ctl.notSuper ⇒ 普通 admin。
  if (p === "/api/me") return send(res, 200, { id: 1, username: "zztest", display_name: "ZZ Test", initials: "ZT", role: "admin", is_admin: true, is_superadmin: !ctl.notSuper });
  if (!p.startsWith("/api/white-label")) return proxy(req, res, buf);

  const entry = { method: req.method, path: p };
  if (req.method !== "GET" && !(req.headers["content-type"] || "").startsWith("multipart/")) entry.body = buf.length ? json() : null;
  if ((req.headers["content-type"] || "").startsWith("multipart/")) entry.multipart = buf.toString("latin1").match(/filename="([^"]+)"/)?.[1] ?? "?";
  log.push(entry);
  if (ctl.unavailable) return send(res, 404, { detail: "Not Found" });

  if (p === "/api/white-label/action-log") return send(res, 200, { next_cursor: null, entries: [{ id: "9-1", at: "2026-12-21T05:12:00+00:00", by: "annie", action: "update", label: "White Label · Gray Line Las Vegas", what: "SMS opening brand", from: "GL", to: "Gray Line" }] });
  if (p === "/api/white-label/operators" && req.method === "GET") return send(res, 200, { items: ops });
  if (p === "/api/white-label/rezdy-agents") {
    if (ctl.agentsFail) return send(res, 500, { detail: "Agents unavailable" });
    return send(res, 200, { items: agentList() });
  }
  if (p === "/api/white-label/operators" && req.method === "POST") {
    const b = json();
    if (ctl.putFail) return send(res, 400, { detail: ctl.putFail });
    if (badField(b)) return send(res, 400, { detail: "Fill in every operator detail." });
    const o = { id: nextId++, is_default: false, ...b, reply_to_tickets: null, has_logo: false, active: true, updated_by: "zztest", updated_at: new Date().toISOString() };
    ops.push(o);
    return send(res, 201, { item: o });
  }
  const om = p.match(/^\/api\/white-label\/operators\/(\d+)(\/.*)?$/);
  if (om) {
    const id = Number(om[1]);
    const o = ops.find((x) => x.id === id);
    if (!o) return send(res, 404, { detail: "Not found." });
    const rest = om[2] || "";
    if (!rest && req.method === "PUT") {
      if (ctl.putFail) return send(res, 400, { detail: ctl.putFail });
      const b = json();
      Object.assign(o, b, { reply_to_tickets: o.is_default ? b.reply_to_tickets : null, updated_by: "zztest", updated_at: new Date().toISOString() });
      return send(res, 200, { item: o });
    }
    if (rest === "/agents" && req.method === "POST") {
      const rid = String(json().reseller_id);
      if (ctl.attachFail) return send(res, 409, { detail: ctl.attachFail });
      if (links[rid] && links[rid] !== id) return send(res, 409, { detail: `Already used by ${ops.find((x) => x.id === links[rid]).operator_name}.` });
      links[rid] = id;
      return send(res, 200, { ok: true });
    }
    const am = rest.match(/^\/agents\/(\w+)$/);
    if (am && req.method === "DELETE") {
      if (links[am[1]] === id) delete links[am[1]];
      return send(res, 204);
    }
    if (rest === "/logo" && req.method === "POST") {
      if (ctl.logoFail) return send(res, 400, { detail: ctl.logoFail });
      o.has_logo = true;
      return send(res, 200, { ok: true });
    }
    if (rest === "/logo" && req.method === "DELETE") {
      o.has_logo = false;
      return send(res, 204);
    }
  }
  return send(res, 404, { detail: "Not Found" });
}).listen(PORT, () => console.log("wl mock up on " + PORT));
