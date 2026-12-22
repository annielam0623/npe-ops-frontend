// 模拟后端：Content Studio › White Label（Annie 2026-12-20「White Label 全部同意推荐，动手」）。
// 形状 = 后端正式接口（后端子窗口-72 2026-12-21；app/routers/white_label.py + app/services/white_label.py）：
// 回包 { item } / { items }，合作方六格 null = Use NPE，logo_url 只在有自己 logo 时有值，校验 400 / 409 原话照抄后端。
// 自己只管 /api/white-label/*、/brand/*；其余转给 cs-mock（MOCK_PORT+11，本进程起）。
// 控制：POST /__ctl {reset, unavailable, putFail, attachFail, logoFail, agentsFail, notSuper, liveFail, liveGone}；GET /__log（本模拟管的请求）。
// Live 开关（Annie 12-22，后端 a521fbd6 white_label.set_live）：合作方默认 false、NPE 恒 true；PUT …/live {live: bool}；
//   非 Super Admin 403「Superadmin access required」；非 bool 400；NPE 400；不存在 404「This operator does not exist.」；
//   ctl.liveFail = 文字 ⇒ 400 那句（模拟别的失败）；ctl.liveGone ⇒ 404。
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
const now = () => new Date().toISOString();
function fresh() {
  nextId = 10;
  // 后端存的样子：logo = 自己有没有 logo（字节数），agents 由 links 算。
  ops = [
    { id: 1, slug: "npe", is_default: true, active: true, live: true, label: null, operator_name: "National Park Express", cs_phone: "725-777-1698", cs_email: "reservations@nationalparkexpress.com", website: "www.nationalparkexpress.com", sms_brand: "NPE", email_sender_name: "National Park Express", reply_to: "reservations@nationalparkexpress.com", reply_to_tickets: "antelope@nationalparkexpress.com", logo: 0, updated_by: null, updated_at: null },
    { id: 2, slug: "gray-line", is_default: false, active: true, live: false, label: "Gray Line", operator_name: "Gray Line Las Vegas", cs_phone: "702-555-0142", cs_email: "help@grayline-sample.com", website: null, sms_brand: "Gray Line", email_sender_name: "Gray Line Las Vegas", reply_to: null, reply_to_tickets: null, logo: 0, updated_by: "annie", updated_at: "2026-12-21T04:40:00" },
    { id: 3, slug: "zz-test-partner", is_default: false, active: true, live: true, label: "ZZ Test Partner", operator_name: "ZZ Test Partner", cs_phone: null, cs_email: null, website: null, sms_brand: "ZZ Test", email_sender_name: null, reply_to: null, reply_to_tickets: null, logo: 68, updated_by: "annie", updated_at: "2026-12-19T23:02:00Z" },
  ];
  // reseller_id → operator id
  links = { 257493: 2, 288810: 3 };
}
fresh();
const AGENTS = [["257493", "Gray Line"], ["288810", "Canyontours.com"], ["301455", "Viator"], ["296720", "GetYourGuide"], ["310088", "Expedia Local Expert"]];
const display = (o) => o.label || o.operator_name;
const agentList = () =>
  AGENTS.map(([rid, name]) => {
    const op = ops.find((o) => o.id === links[rid]);
    return { reseller_id: rid, agent_name: name, orders: 12, operator_id: op ? op.id : null, operator_name: op ? display(op) : null };
  });
// 后端 _view：NPE 的 logo_url = 客人现在看到的图；合作方只有自己有 logo 才有值。
const view = (o) => {
  const { logo, ...rest } = o;
  return {
    ...rest,
    reply_to_tickets: o.is_default ? o.reply_to_tickets : null,
    logo_url: logo ? `/brand/${o.id}/logo?v=${logo}` : o.is_default ? "/brand/1/logo" : null,
    has_logo: !!logo,
    logo_bytes: logo,
    agents: AGENTS.filter(([rid]) => links[rid] === o.id).map(([rid, name]) => ({ reseller_id: rid, agent_name: name, created_at: "2026-12-21T05:00:00+00:00", created_by: "annie" })),
  };
};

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

// ── 后端 app/services/white_label.py 的校验，原话照抄 ──
const FIELDS = {
  label: [120, "Partner label"],
  operator_name: [120, "Operator name"],
  cs_phone: [40, "Customer service phone"],
  cs_email: [200, "Customer service email"],
  website: [200, "Website"],
  sms_brand: [60, "SMS opening brand"],
  email_sender_name: [120, "Email sender name"],
  reply_to: [200, "Reply-To"],
  reply_to_tickets: [200, "Tickets Reply-To"],
};
const EMAIL_FIELDS = ["cs_email", "reply_to", "reply_to_tickets"];
// 12-21 Website（Annie「网址显示和链接都换成partner的」）：照转给后端的做法——可以 Use NPE、NPE 必填、以 www. / http(s):// 开头、不收空格。
const SWAPPABLE = ["operator_name", "cs_phone", "cs_email", "website", "sms_brand", "email_sender_name", "reply_to"];
const NPE_REQUIRED = ["operator_name", "cs_phone", "cs_email", "website", "sms_brand"];
class Bad extends Error { constructor(m, status = 400) { super(m); this.status = status; } }
function cleanText(key, v) {
  const [width, label] = FIELDS[key];
  if (typeof v !== "string") throw new Bad(`${label} must be text.`);
  v = v.trim();
  if ([...v].length > width) throw new Bad(`${label} is too long (at most ${width} characters).`);
  if (key === "website" && /[<>"\s]/.test(v)) throw new Bad(`${label} can't contain spaces, < > " or line breaks.`, 422);
  if (/[<>"\r\n\t]/.test(v)) throw new Bad(`${label} can't contain < > " or line breaks.`);
  if (key === "website" && v && !/^(www\.|https?:\/\/)\S+$/.test(v)) throw new Bad(`${label} must start with www. or https:// (for example www.glvegas.com).`, 422);
  if (EMAIL_FIELDS.includes(key) && v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) throw new Bad(`${label}: this email address does not look right.`);
  return v;
}
function cleanPartner(b, partial) {
  const out = {};
  if ("label" in b || !partial) {
    const v = cleanText("label", b.label ?? "");
    if (!v) throw new Bad("Partner label can't be empty.");
    out.label = v;
  }
  for (const k of SWAPPABLE) {
    if (!(k in b) && partial) continue;
    if (b[k] === null || b[k] === undefined) { out[k] = null; continue; }
    const v = cleanText(k, b[k]);
    // 12-21 后端子窗口-72：Website 空一律 422 "Nothing was saved: fill in Website."
    if (!v && k === "website") throw new Bad("Nothing was saved: fill in Website.", 422);
    if (!v) throw new Bad(`${FIELDS[k][1]} can't be empty. Tick Use NPE to use National Park Express's.`);
    out[k] = v;
  }
  const rt = b.reply_to_tickets;
  if (rt !== null && rt !== undefined && (typeof rt !== "string" || rt.trim())) throw new Bad("A partner has one Reply-To for all emails; leave Tickets Reply-To empty.");
  return out;
}
function cleanNpe(b) {
  const out = {};
  if (b.label !== null && b.label !== undefined) { const v = cleanText("label", b.label); if (v) out.label = v; }
  for (const k of NPE_REQUIRED) {
    if (!(k in b)) continue;
    const v = cleanText(k, b[k] ?? "");
    if (!v && k === "website") throw new Bad("Nothing was saved: fill in Website.", 422);
    if (!v) throw new Bad(`${FIELDS[k][1]} can't be empty for National Park Express.`);
    out[k] = v;
  }
  for (const k of ["email_sender_name", "reply_to", "reply_to_tickets"]) if (k in b) out[k] = cleanText(k, b[k] ?? "") || ops[0][k];
  return out;
}
const labelTaken = (label, id) => ops.some((o) => !o.is_default && o.id !== id && (o.label || "").toLowerCase() === label.toLowerCase());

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

  const multipart = (req.headers["content-type"] || "").startsWith("multipart/");
  const entry = { method: req.method, path: p };
  if (req.method !== "GET" && !multipart) entry.body = buf.length ? json() : null;
  if (multipart) entry.multipart = buf.toString("latin1").match(/filename="([^"]+)"/)?.[1] ?? "?";
  log.push(entry);
  if (ctl.unavailable) return send(res, 404, { detail: "Not Found" });

  try {
    if (p === "/api/white-label/action-log") return send(res, 200, { next_cursor: null, entries: [{ id: "9-1", at: "2026-12-21T05:12:00+00:00", by: "annie", action: "update", label: "White Label · Gray Line", what: "SMS opening brand", from: "GL", to: "Gray Line" }] });
    if (p === "/api/white-label/operators" && req.method === "GET") return send(res, 200, { items: ops.map(view) });
    if (p === "/api/white-label/rezdy-agents") {
      if (ctl.agentsFail) return send(res, 500, { detail: "Agents unavailable" });
      return send(res, 200, { items: agentList() });
    }
    if (p === "/api/white-label/operators" && req.method === "POST") {
      if (ctl.putFail) return send(res, 400, { detail: ctl.putFail });
      const c = cleanPartner(json(), false);
      if (labelTaken(c.label, null)) throw new Bad("A partner with this label already exists. Use a different label.", 409);
      const o = { id: nextId++, slug: c.label.toLowerCase().replace(/\W+/g, "-"), is_default: false, active: true, live: false, reply_to_tickets: null, logo: 0, ...c, updated_by: "zztest", updated_at: now() };
      ops.push(o);
      return send(res, 200, { item: view(o) });
    }
    const om = p.match(/^\/api\/white-label\/operators\/(\d+)(\/.*)?$/);
    if (om) {
      const id = Number(om[1]);
      const o = ops.find((x) => x.id === id);
      if (!o) throw new Bad("This operator does not exist.", 404);
      const rest = om[2] || "";
      if (!rest && req.method === "GET") return send(res, 200, { item: view(o) });
      if (!rest && req.method === "PUT") {
        if (ctl.putFail) return send(res, 400, { detail: ctl.putFail });
        const b = json();
        const c = o.is_default ? cleanNpe(b) : cleanPartner(b, true);
        if ("active" in b) {
          if (typeof b.active !== "boolean") throw new Bad("Active must be true or false.");
          if (o.is_default && !b.active) throw new Bad("National Park Express can't be switched off.");
          c.active = b.active;
        }
        if (!o.is_default && c.label && labelTaken(c.label, id)) throw new Bad("A partner with this label already exists. Use a different label.", 409);
        Object.assign(o, c, { updated_by: "zztest", updated_at: now() });
        return send(res, 200, { item: view(o) });
      }
      if (rest === "/live" && req.method === "PUT") {
        if (ctl.notSuper) return send(res, 403, { detail: "Superadmin access required" });
        if (ctl.liveGone) throw new Bad("This operator does not exist.", 404);
        if (ctl.liveFail) throw new Bad(ctl.liveFail);
        const live = json().live;
        if (typeof live !== "boolean") throw new Bad("Live must be true or false.");
        if (o.is_default) throw new Bad("National Park Express has no switch: it is always live.");
        o.live = live;
        return send(res, 200, { item: view(o) });
      }
      if (rest === "/agents" && req.method === "POST") {
        if (o.is_default) throw new Bad("Orders whose agent is not ticked anywhere are National Park Express already.");
        const rid = String(json().reseller_id ?? "").trim();
        if (!rid) throw new Bad("Pick a Rezdy agent.");
        if (ctl.attachFail) return send(res, 409, { detail: ctl.attachFail });
        if (!AGENTS.some(([r]) => r === rid)) throw new Bad("This Rezdy agent is not in the Order List.", 404);
        if (links[rid] && links[rid] !== id) throw new Bad(`This agent is already ticked for ${display(ops.find((x) => x.id === links[rid]))}. Untick it there first.`, 409);
        links[rid] = id;
        return send(res, 200, { item: view(o) });
      }
      const am = rest.match(/^\/agents\/(\w+)$/);
      if (am && req.method === "DELETE") {
        if (links[am[1]] === id) delete links[am[1]];
        return send(res, 200, { item: view(o) });
      }
      if (rest === "/logo" && req.method === "POST") {
        if (ctl.logoFail) return send(res, 400, { detail: ctl.logoFail });
        // 按文件头查：PNG 89 50 4E 47 / JPG FF D8 FF。
        const body = buf.toString("latin1");
        const start = body.indexOf("\r\n\r\n") + 4;
        const head = buf.subarray(start, start + 4);
        const png = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
        const jpg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
        if (!png && !jpg) throw new Bad("The logo must be a PNG or JPG file.");
        o.logo = 68;
        return send(res, 200, { item: view(o) });
      }
      if (rest === "/logo" && req.method === "DELETE") {
        o.logo = 0;
        return send(res, 200, { item: view(o) });
      }
    }
    return send(res, 404, { detail: "Not Found" });
  } catch (e) {
    if (e instanceof Bad) return send(res, e.status, { detail: e.message });
    throw e;
  }
}).listen(PORT, () => console.log("wl mock up on " + PORT));
