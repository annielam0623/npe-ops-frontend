// 模拟后端：G408 Bug Reports（Trello「Daily Task」看板），照后端契约 docs/interfaces/g408-trello-bugs-2026-12-03.md。
// 控制：POST /__ctl {fail401, unconfigured, failList, failUpload, failComment, meDelay}；GET /__log。
const http = require("http");
const ctl = { fail401: false, unconfigured: false, failList: false, failUpload: false, failComment: false, meDelay: 0, rejectLink: "" };
const log = [];
const DAY = 86_400_000;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const kevin = { id: "m1", full_name: "Kevin W", username: "kevinw", initials: "KW", avatar_url: null };
const max = { id: "m2", full_name: "Max", username: "max", initials: "MX", avatar_url: "javascript:alert(1)" };
const ID = (n) => `6750a1b2c3d4e5f6a7b8c9${String(n).padStart(2, "0")}`;
const card = (o) => ({ name: `【Bug】${o.title}`, url: `https://trello.com/c/${o.id.slice(-6)}`, list_id: "l", list_name: { to_do: "待办", in_progress: "进行中", done: "完成" }[o.status], labels: [], links: [], expected: "", description: "", reported_by: null, attachment_count: 0, comment_count: 0, members: [], workstreams: [], urgent: false, ...o });
let cards = [
  card({ id: ID(1), title: "ZZ Dispatch skips cars", status: "in_progress", urgent: true, workstreams: ["Transport"], members: [kevin], reported_by: "Lisa C", created_at: iso(now - 2 * DAY), attachment_count: 2, comment_count: 2, description: "ZZ Dispatch skips cars\nCar 2 never got the SMS.", expected: "Kevin gets the SMS.", links: ["https://ops.nationalparkexpress.com/dispatch?date=2026-12-01", "javascript:alert(1)"] }),
  card({ id: ID(2), title: "ZZ Order list twice", status: "to_do", urgent: true, workstreams: ["OA"], reported_by: "Annie", created_at: iso(now - 9 * DAY) }),
  card({ id: ID(3), title: "ZZ Tickets overlap", status: "to_do", workstreams: ["Ticket"], members: [max], reported_by: "Tony H", created_at: iso(now - 1 * DAY) }),
  card({ id: ID(4), title: "ZZ Morning SMS only", status: "done", workstreams: ["Tour"], members: [max], reported_by: "Annie", created_at: iso(now - 30 * DAY) }),
];
const attachments = {
  [ID(1)]: [
    { id: "a1", name: "shot.png", mime_type: "image/png", bytes: 70, is_upload: true, created_at: iso(now - 2 * DAY), url: `/api/bug-reports/cards/${ID(1)}/attachments/a1/download`, external_url: null },
    { id: "a2", name: "Spec", mime_type: null, bytes: null, is_upload: false, created_at: iso(now - 2 * DAY), url: null, external_url: "https://example.test/spec" },
  ],
};
const comments = {
  [ID(1)]: [
    { id: "k2", text: "Kevin W: Fixing the parser.", created_at: iso(now - 3600_000), trello_member: { full_name: "NPE Ops Bot", username: "npeops" } },
    { id: "k1", text: "Lisa C: Screenshot attached.", created_at: iso(now - 2 * DAY), trello_member: { full_name: "NPE Ops Bot", username: "npeops" } },
    // 直接在 Trello 里写的（没有「名字: 」）：一条有 full_name，一条拿不到。
    { id: "k0", text: "Showed up!", created_at: iso(now - 2 * DAY - 60_000), trello_member: { full_name: "ZZ Trello User", username: "zztrello" } },
    { id: "kz", text: "No name on this one", created_at: iso(now - 2 * DAY - 120_000), trello_member: { full_name: "", username: "" } },
  ],
};
// 1×1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
let next = 50;

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}
function raw(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("latin1")));
  });
}
const utf8 = (s) => Buffer.from(s, "latin1").toString("utf8");

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p === "/__log") return send(res, 200, log);
  if (p === "/__ctl") { Object.assign(ctl, JSON.parse((await raw(req)) || "{}")); return send(res, 200, ctl); }
  if (p === "/auth/login") { res.setHeader("Content-Type", "text/html"); return res.end("LOGIN"); }
  const entry = { method: req.method, path: p };
  log.push(entry);
  if (ctl.fail401) return send(res, 401, { detail: "Authentication required" });
  if (p === "/api/me") {
    if (ctl.meDelay) await new Promise((r) => setTimeout(r, ctl.meDelay));
    return send(res, 200, { id: 1, username: "zztest", display_name: "ZZ Tester", initials: "ZT", role: "staff", is_admin: false, is_superadmin: false });
  }
  if (p.startsWith("/api/bug-reports/cards") && ctl.unconfigured) return send(res, 503, { err: "Trello is not configured", missing: ["TRELLO_TOKEN"] });
  if (p === "/api/bug-reports/cards" && req.method === "GET") {
    if (ctl.failList) return send(res, 502, { err: "Trello upstream error", where: "bug cards list", upstream_status: 503 });
    return send(res, 200, { board: { id: "b", name: "Daily Task", url: "https://trello.com/b/x" }, lists: [], cards });
  }
  if (p === "/api/bug-reports/cards" && req.method === "POST") {
    const body = JSON.parse(utf8(await raw(req)));
    entry.body = body;
    if (!String(body.description || "").trim()) return send(res, 400, { err: "Please describe the bug." });
    const bad = String(body.links || "").split("\n").map((l) => l.trim()).filter((l) => l && (!/^https?:\/\//i.test(l) || l === ctl.rejectLink));
    if (bad.length) return send(res, 400, { err: "Each Link line must be a web address starting with http:// or https://", bad });
    if (body.description === "BAD") return send(res, 502, { err: "Trello upstream error", where: "create card", upstream_status: 401, upstream_err: "invalid token" });
    const first = body.description.split("\n").find((l) => l.trim()).trim().slice(0, 80);
    const c = card({ id: ID(next++), title: first, status: "to_do", urgent: !!body.urgent, workstreams: body.workstream ? [body.workstream] : [], reported_by: "ZZ Tester", created_at: iso(Date.now()), description: body.description, expected: body.expected || "", links: String(body.links || "").split("\n").map((l) => l.trim()).filter(Boolean) });
    cards.push(c);
    return send(res, 201, c);
  }
  let m = p.match(/^\/api\/bug-reports\/cards\/([0-9a-f]{24})$/);
  if (m) {
    const c = cards.find((x) => x.id === m[1]);
    return c ? send(res, 200, { ...c, attachments: attachments[c.id] || [] }) : send(res, 404, { detail: "Not found" });
  }
  m = p.match(/^\/api\/bug-reports\/cards\/([0-9a-f]{24})\/comments$/);
  if (m && req.method === "GET") return send(res, 200, { comments: comments[m[1]] || [] });
  if (m && req.method === "POST") {
    const body = JSON.parse(utf8(await raw(req)));
    entry.body = body;
    if (ctl.failComment) return send(res, 502, { err: "Trello upstream error", where: "post comment", upstream_status: 500 });
    const c = { id: `k${Date.now()}`, text: `ZZ Tester: ${body.text}`, created_at: iso(Date.now()) };
    (comments[m[1]] ||= []).unshift(c);
    return send(res, 201, c);
  }
  m = p.match(/^\/api\/bug-reports\/cards\/([0-9a-f]{24})\/attachments$/);
  if (m && req.method === "POST") {
    const body = await raw(req);
    entry.filename = (body.match(/filename="([^"]+)"/) || [])[1];
    if (ctl.failUpload) return send(res, 413, { err: "File is larger than 10 MB." });
    const a = { id: `a${Date.now()}`, name: entry.filename, mime_type: "image/png", bytes: 70, is_upload: true, created_at: iso(Date.now()), url: `/api/bug-reports/cards/${m[1]}/attachments/x/download`, external_url: null };
    (attachments[m[1]] ||= []).push(a);
    const c = cards.find((x) => x.id === m[1]);
    if (c) c.attachment_count++;
    return send(res, 201, a);
  }
  m = p.match(/^\/api\/bug-reports\/cards\/([0-9a-f]{24})\/attachments\/[^/]+\/download$/);
  if (m) { res.setHeader("Content-Type", "image/png"); return res.end(PNG); }
  send(res, 404, { detail: "mock: not found" });
}).listen(Number(process.env.MOCK_PORT) || 8799, () => console.log("bugt mock on", process.env.MOCK_PORT || 8799));
