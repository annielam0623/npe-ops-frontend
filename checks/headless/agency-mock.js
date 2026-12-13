// G444 旅行社邮件的模拟接口（后端 docs/interfaces/agency-emails-2026-12-12.md），orders-mock / tt-mock 共用。
// ctl.agency：true ⇒ AGENCY 里的单有信；ctl.agencyFail ⇒ by-order 500；ctl.agencyReply："sent"（默认）| "failed" | "400" | "500"。
// ctl.agencySolo：T02 多一封只挂这一张单的信（8072）。G444 补修（G283「回复了就算处理过」）：回复发成功、这封信只挂一张单
// ⇒ 后端把那张单标已处理（同 by-order 回复客人）；这里调 onHandled(单号)，由各 mock 自己改行。
// 只连 localhost，不真发。
const AGENCY = () => [
  {
    id: 8061, received_at: "2026-12-12 09:14", from_address: "info@zztest-agency.com", subject: "12-12 SR list",
    body: "Hi team,\n\nPlease find attached the SR list for 12/12.\n\nThanks,\nZZ Test Agency",
    orders: ["CHDTESTORDER1", "CHDZZ3", "T02"],
    attachments: [{ id: 12, filename: "SR list.xlsx", content_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 18344 }],
    replies: [{ id: 9001, author: "ZZ Test Staff", body: "Thanks, noted.", created_at: "2026-12-12 09:30", email_status: "sent" }],
  },
  // 后端判据（12-12 补）：附件名单里的单号全挂 ⇒ 一封挂 21 张（回复点名 CHDTESTORDER1 + 名单 20 张）。
  {
    id: 8050, received_at: "2026-12-12 07:05", from_address: "list@zztest-agency.com", subject: "Roster 12/13",
    body: "Please see the attached roster. CHDTESTORDER1 needs a wheelchair.",
    orders: ["CHDTESTORDER1", ...Array.from({ length: 20 }, (_, i) => `CHDZZL${String(i + 1).padStart(2, "0")}`)],
    attachments: [{ id: 13, filename: "Roster 12-13.xlsx", content_type: "application/vnd.ms-excel", size: 9300 }], replies: [],
  },
  {
    id: 8044, received_at: "2026-12-11 16:02", from_address: "ops@zztest-partner.net", subject: "Re: pickup change",
    body: "OK, the guest will be at the new pickup point at 6:40.", orders: ["CHDTESTORDER1"], attachments: [], replies: [],
  },
  {
    id: 8072, received_at: "2026-12-12 20:10", from_address: "solo@zztest-agency.com", subject: "T02 pickup time",
    body: "Can the guest on T02 be picked up at 7am?", orders: ["T02"], attachments: [], replies: [],
  },
];
const SOLO = 8072;
let store = null;
const emailsOf = (order, solo) => (store ||= AGENCY()).filter((e) => e.orders.includes(order) && (solo || e.id !== SOLO));
const HAS = new Set(["CHDTESTORDER1", "CHDZZ3", "CHDZZ1"]);

async function agencyMock(ctl, req, url, res, send, readBody, log, onHandled) {
  const p = url.pathname;
  if (!p.startsWith("/booking-notes/agency/")) return false;
  const entry = log[log.length - 1];
  let m = p.match(/^\/booking-notes\/agency\/by-order\/([^/]+)$/);
  if (m && req.method === "GET") {
    if (ctl.agencyFail) { send(res, 500, { detail: "mock: boom" }); return true; }
    send(res, 200, { emails: ctl.agency ? emailsOf(decodeURIComponent(m[1]), ctl.agencySolo) : [] });
    return true;
  }
  m = p.match(/^\/booking-notes\/agency\/attachments\/(\d+)$/);
  if (m) {
    res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="SR list.xlsx"' });
    res.end("XLSX");
    return true;
  }
  if (p === "/booking-notes/agency/reply" && req.method === "POST") {
    const body = await readBody(req);
    if (entry) entry.body = body;
    const kind = ctl.agencyReply || "sent";
    if (kind === "400") { send(res, 400, { detail: "Replies to agencies cannot mention colleagues. Remove the @mention." }); return true; }
    if (kind === "500") { send(res, 500, { detail: "mock: boom" }); return true; }
    const e = (store ||= AGENCY()).find((x) => x.id === body.note_id);
    if (!e) { send(res, 404, { detail: "Not an agency email." }); return true; }
    const status = kind === "failed" ? "failed" : "sent";
    e.replies.push({ id: 9100 + e.replies.length, author: "ZZ Test Staff", body: String(body.body).trim(), created_at: "2026-12-12 21:45", email_status: status });
    if (status === "sent" && e.orders.length === 1) onHandled?.(e.orders[0]);
    send(res, 200, { ok: true, channel: "email", status, outcome: status === "sent" ? "sent" : "failed", email_outcome: status, sms_outcome: "not_used" });
    return true;
  }
  send(res, 404, { detail: "mock: not found" });
  return true;
}
agencyMock.reset = () => { store = null; };
agencyMock.has = (order) => HAS.has(order);
module.exports = agencyMock;
