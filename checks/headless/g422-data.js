// G422 公共邮箱 + G425 电话 AI 留言（后端 24 接口 docs/interfaces/g422-public-mailbox-2026-12-09.md、8a voice-unmatched-message）：
// mt-mock 里 ctl.g422 打开时多出的卡片 + 新接口。g422 套（g422-mock.js = mt-mock）用它。
// 控制（POST /__ctl）：g422: true 出卡片；dismiss409: true ⇒ dismiss 回 409；role: "staff" ⇒ /api/me 不是 admin（名单页 403 / 侧栏没有）。

const LA = "America/Los_Angeles";
const H = 3600_000;
const ymd = (offsetDays = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: LA, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + offsetDays * 24 * H));
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();

const PUB_MATCHED = "tours@zztest-canyon.example"; // 公共邮箱、自动对上一位客人（两张候选单）
const PUB_UNMATCHED = "reservations@zztest-gl.example"; // 公共邮箱、对不上（两封信两张卡）
const VOICE_MORNING = "+17025550122"; // 电话 AI 早班留言，只有 voice_in ⇒ 有 Dismiss
const VOICE_MIXED = "+17025550188"; // 电话 AI 留言 + 普通短信 ⇒ 不出 Dismiss

const VOICE_BODY = [
  "Phone AI message (Morning pickup): the AI could not tell which booking this is. Call the guest back.",
  "Not verified: the caller gave this number and these details. Check it is the guest before giving any booking details.",
  "Name: ZZ Test Kenji",
  "Tour date: —",
  "Tour: Death Valley",
  "Hotel: Excalibur",
  "Call back on: +17025550122",
  "Called from: +17025550122",
  "Guest said: I am in the lobby and nobody is here yet.",
  "Recording: https://example.test/rec/CA19f2",
  "Call ID: CA19f2c0a7",
].join("\n");

const ALL_ORDERS = [
  { order_number: "ZZG4201", name: "ZZ Test Maria", phone: "+17025550148", lanes: ["bus"], dates: [ymd(2)], tour_types: ["Grand Canyon West Rim"] },
  { order_number: "ZZG4202", name: "ZZ Test Maria", phone: "+17025550148", lanes: ["bus"], dates: [ymd(4)], tour_types: ["Hoover Dam Express"] },
  { order_number: "ZZG4203", name: "ZZ Test Kenji", phone: "+17025550122", lanes: ["bus"], dates: [ymd(0)], tour_types: ["Death Valley"] },
  { order_number: "ZZG4204", name: "ZZ Test Aisha", phone: "+12125550176", lanes: ["tickets"], dates: [ymd(6)], tour_types: ["Antelope Canyon"] },
];

const base = (over) => ({
  kind: "unassigned", order_number: "", name: "", trip: "", trip_fallback: "",
  fallback_channel: "", is_modify: false, tour_date: "", track_url: "", waiting: false,
  ...over,
});

function cards(ctl) {
  if (!ctl.g422) return [];
  return [
    base({
      channel: "email", direction: "email_in", reply_channel: "email",
      body: "Can Maria move her pickup to the Linq?", created_at: iso(H), pending_since: iso(H),
      address: PUB_MATCHED, name: "ZZ Test Maria", note_id: 9001, public_mailbox: true,
      subject: "Re: Your Grand Canyon West Rim booking [ZZG4201]", module: null,
      orders: [
        { order_number: "ZZG4201", trip: "Grand Canyon West Rim", dates: [ymd(2)], lanes: ["bus"], name: "ZZ Test Maria", phone: "+17025550148" },
        { order_number: "ZZG4202", trip: "Hoover Dam Express", dates: [ymd(4)], lanes: ["bus"], name: "ZZ Test Maria", phone: "+17025550148" },
      ],
      thread: [{ author: "", body: "Can Maria move her pickup to the Linq?", direction: "email_in", channel: "email", created_at: iso(H), failed: false, module: null }],
    }),
    base({
      channel: "email", direction: "email_in", reply_channel: "email",
      body: "Ty", created_at: iso(2 * H), pending_since: iso(2 * H),
      address: PUB_UNMATCHED, note_id: 9002, public_mailbox: true, subject: "Pickup time question", module: null,
      orders: [],
      thread: [{ author: "", body: "Ty", direction: "email_in", channel: "email", created_at: iso(2 * H), failed: false, module: null }],
    }),
    base({
      channel: "email", direction: "email_in", reply_channel: "email",
      body: "Thank you", created_at: iso(3 * H), pending_since: iso(3 * H),
      address: PUB_UNMATCHED, note_id: 9003, public_mailbox: true, subject: "", module: null,
      orders: [],
      thread: [{ author: "", body: "Thank you", direction: "email_in", channel: "email", created_at: iso(3 * H), failed: false, module: null }],
    }),
    base({
      channel: "", direction: "voice_in", reply_channel: "sms",
      body: VOICE_BODY, created_at: iso(0.2 * H), pending_since: iso(0.2 * H),
      address: VOICE_MORNING, note_id: null, public_mailbox: false, subject: "", module: "morning_pickup",
      orders: [],
      thread: [{ author: "Phone AI", body: VOICE_BODY, direction: "voice_in", channel: "", created_at: iso(0.2 * H), failed: false, module: "morning_pickup" }],
    }),
    base({
      channel: "sms", direction: "voice_in", reply_channel: "sms",
      body: "Phone AI message: the AI could not tell which booking this is. Call the guest back.\nName: ZZ Test Mixed",
      created_at: iso(0.5 * H), pending_since: iso(0.6 * H),
      address: VOICE_MIXED, note_id: null, public_mailbox: false, subject: "", module: null,
      orders: [],
      thread: [
        { author: "", body: "Hi is my tour tomorrow?", direction: "sms_in", channel: "sms", created_at: iso(0.6 * H), failed: false, module: null },
        { author: "Phone AI", body: "Phone AI message: the AI could not tell which booking this is. Call the guest back.\nName: ZZ Test Mixed\nRecording: http://not-https.example/rec", direction: "voice_in", channel: "", created_at: iso(0.5 * H), failed: false, module: null },
      ],
    }),
  ];
}

let lists = {
  prefixes: ["info", "service", "services", "support", "booking", "bookings", "reservation", "reservations", "tour", "tours"],
  emails: ["yoko@zztest-qsm.example"],
  exceptions: [],
};

// Ignored senders（12-11）：ctl.ignored 打开才有这个接口（默认 404 = 后端没上线，页面不出这块）；
// ctl.ignored400 ⇒ PUT 回 400（detail 原样显示）。
let ignored = ["noreply@rezdy.com", "no-reply@reply.getyourguide.com", "no-reply@ticketure.com"];

// G474 Filter rules（后端子窗口-20 正式形状，docs/interfaces/inbound-filter-rules-2026-12-22.md）：
// ctl.filter 打开才有新接口（默认 404 ⇒ 页面退回 Ignored senders）；ctl.filterReset 重置规则和信；
// ctl.filterPreview500 ⇒ 预检 500；ctl.filter400 ⇒ PUT 回 400；ctl.filterPut500 ⇒ PUT 500（删信出错，弹框不关）；
// ctl.filterPreviewDelay = ms ⇒ 预检慢一点（看 Checking…）；ctl.filterGone = n ⇒ PUT 时预检那批里有 n 封已经不在（skipped）。
const FILTER_SEED = [
  "no-reply@reply.getyourguide.com", "no-reply@ticketure.com", "noreply.bookings.btb@hotelbeds.com",
  "noreply@mail.cooperation.flixbus.com", "noreply@rezdy.com", "bookings@postmark.ventrata.com",
  "reservations@grandcanyonresort.com", "tours@upperantelopetours.com",
].map((sender) => ({ sender, text: "" }));
const HEADOUT = "bookings@headout.com";
const CONFIRM_TEXT = "The following reservation has been confirmed";
function seedLetters() {
  const out = [];
  for (let i = 0; i < 7; i++)
    out.push({ note_id: 5000 + i, from: HEADOUT, subject: `Booking confirmed – ZZ Test tour ${i + 1}`, body: `Hello,\n${CONFIRM_TEXT.toUpperCase()}:  ZZ Test`, received_at: new Date(Date.parse("2026-12-22T03:14:00Z") - i * 6 * H).toISOString(), order_number: i === 3 ? null : `ZZFR00${i}` });
  out.push({ note_id: 5100, from: HEADOUT, subject: "Question about Maria's pickup", body: "Hi, can you move the pickup?", received_at: iso(H), order_number: "ZZFR100" });
  out.push({ note_id: 5101, from: "guest@zztest.example", subject: "Hi", body: "Is my tour tomorrow?", received_at: iso(H), order_number: null });
  return out;
}
let filterRules = FILTER_SEED.slice();
let letters = seedLetters();
const norm = (s) => String(s || "").split(/\s+/).filter(Boolean).join(" ").toLowerCase();
const EMAIL_OK = /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$/;
function cleanRules(items) {
  if (!Array.isArray(items)) throw new Error("Filter rules: send a list.");
  const seen = new Map();
  items.forEach((it, i) => {
    const sender = String(it.sender || "").trim().toLowerCase();
    const text = norm(it.text);
    if (!sender && !text) throw new Error(`Filter rules: rule ${i + 1} needs a sender, a text, or both.`);
    if (sender && !EMAIL_OK.test(sender)) throw new Error(`Filter rules: "${sender}" is not valid (a full email address).`);
    if (text && text.length < 5) throw new Error(`Filter rules: the text "${text}" is too short (at least 5 characters).`);
    seen.set(`${sender}\u0000${text}`, { sender, text });
  });
  return [...seen.values()].sort((a, b) => (a.sender + "\u0000" + a.text).localeCompare(b.sender + "\u0000" + b.text));
}
const hit = (r, l) => (!r.sender || r.sender === l.from) && (!r.text || norm(`${l.subject} ${l.body}`).includes(r.text));
function matching(rules) {
  const rows = letters.filter((l) => rules.some((r) => hit(r, l))).sort((a, b) => b.received_at.localeCompare(a.received_at));
  return {
    total: rows.length,
    note_ids: rows.map((l) => l.note_id),
    by_rule: rules.map((r) => ({ ...r, count: rows.filter((l) => hit(r, l)).length })),
    samples: rows.slice(0, 20).map((l) => ({ note_id: l.note_id, received_at: l.received_at, from: l.from, subject: l.subject, order_number: l.order_number })),
  };
}

async function handleFilter({ p, req, res, url, ctl, entry, send, readBody }) {
  if (!p.startsWith("/booking-notes/multi/filter-rules")) return false;
  if (ctl.filterReset) {
    filterRules = FILTER_SEED.slice();
    letters = seedLetters();
    delete ctl.filterReset;
  }
  if (!ctl.filter) return send(res, 404, { detail: "Not Found" }), true;
  if (ctl.role === "staff" || ctl.role === "supervisor") return send(res, 403, { detail: "Admin access required" }), true;
  if (p === "/booking-notes/multi/filter-rules/action-log") {
    return send(res, 200, { next_cursor: null, entries: [
      { id: "3-1", at: "2026-12-23T18:40:00+00:00", by: "Annie", action: "create", label: "Filter rule", what: "Filter rule", from: null, to: `${HEADOUT} + “${CONFIRM_TEXT.toLowerCase()}”` },
      { id: "2-1", at: "2026-12-23T18:40:00+00:00", by: "Annie", action: "delete", label: "Emails", what: "Emails", from: "7 emails (ZZFR000, ZZFR001 …)", to: null },
      { id: "1-1", at: "2026-12-23T05:57:00+00:00", by: "Annie", action: "update", label: "Ignored senders", what: "Ignored senders", from: null, to: "added 5, count 8" },
    ] }), true;
  }
  if (p === "/booking-notes/multi/filter-rules/preview" && req.method === "POST") {
    entry.body = await readBody(req);
    if (ctl.filterPreviewDelay) await new Promise((r) => setTimeout(r, ctl.filterPreviewDelay));
    if (ctl.filterPreview500) return send(res, 500, { detail: "Database is busy. Try again." }), true;
    try {
      return send(res, 200, matching(cleanRules(entry.body && entry.body.rules))), true;
    } catch (e) {
      return send(res, 400, { detail: e.message }), true;
    }
  }
  if (p === "/booking-notes/multi/filter-rules" && req.method === "PUT") {
    entry.body = await readBody(req);
    if (ctl.filter400) return send(res, 400, { detail: "Filter rules: rule 1 is not valid." }), true;
    if (ctl.filterPut500) return send(res, 500, { detail: "Could not delete the emails. Try again." }), true;
    let rules;
    try {
      rules = cleanRules(entry.body && entry.body.rules);
    } catch (e) {
      return send(res, 400, { detail: e.message }), true;
    }
    const ids = (entry.body && entry.body.delete_note_ids) || [];
    let gone = Number(ctl.filterGone) || 0;
    const deleted = [];
    for (const id of ids) {
      const l = letters.find((x) => x.note_id === id);
      if (!l || !rules.some((r) => hit(r, l))) continue;
      if (gone > 0) { gone--; letters = letters.filter((x) => x !== l); continue; }
      deleted.push(id);
      letters = letters.filter((x) => x !== l);
    }
    const changed = JSON.stringify(rules) !== JSON.stringify(filterRules);
    filterRules = rules;
    return send(res, 200, { ok: true, rules, changed, deleted: deleted.length, deleted_note_ids: deleted, skipped: ids.length - deleted.length }), true;
  }
  if (p === "/booking-notes/multi/filter-rules") return send(res, 200, { rules: filterRules }), true;
  return false;
}

/** 处理了返回 true。entry = 这次请求的日志条目（带上 body）。 */
async function handle(args) {
  if (await handleFilter(args)) return true;
  return handleOld(args);
}

async function handleOld({ p, req, res, url, ctl, entry, send, readBody }) {
  if (p === "/booking-notes/multi/search-orders") {
    const q = (url.searchParams.get("q") || "").trim();
    const digits = q.replace(/\D/g, "");
    const lower = q.toLowerCase();
    const orders = ALL_ORDERS.filter((o) =>
      o.order_number.toLowerCase() === lower ||
      (digits.length >= 7 && o.phone.replace(/\D/g, "").slice(-10).includes(digits.slice(-10))) ||
      (q.replace(/[^a-z]/gi, "").length >= 3 && o.name.toLowerCase().includes(lower)),
    );
    return send(res, 200, { orders }), true;
  }
  if (p === "/booking-notes/multi/dismiss" && req.method === "POST") {
    entry.body = await readBody(req);
    if (ctl.dismiss409) return send(res, 409, { detail: "Only Phone AI messages can be dismissed for this number." }), true;
    return send(res, 200, { ok: true, dismissed: entry.body.note_id ? [entry.body.note_id] : [7001] }), true;
  }
  if (ctl.g422 && (p === "/booking-notes/multi/assign" || p === "/booking-notes/multi/take-action") && req.method === "POST") {
    entry.body = await readBody(req);
    const pub = [PUB_MATCHED, PUB_UNMATCHED].includes(entry.body.address);
    if (pub && entry.body.note_id == null)
      return send(res, 409, { detail: "This is a shared mailbox. Assign each email on its own card." }), true;
    if (pub && entry.body.order_number === "ZZG4204")
      return send(res, 409, { detail: "This order cannot take this email." }), true;
    return send(res, 200, { ok: true, order_number: entry.body.order_number, module: null, moved: 1, lane: "tour", note_id: entry.body.note_id ?? null }), true;
  }
  if (p === "/booking-notes/multi/ignored-senders") {
    if (!ctl.ignored) return send(res, 404, { detail: "Not Found" }), true;
    if (ctl.role === "staff" || ctl.role === "supervisor") return send(res, 403, { detail: "Admin access required" }), true;
    if (req.method === "PUT") {
      entry.body = await readBody(req);
      if (ctl.ignored400) return send(res, 400, { detail: "This address cannot be ignored." }), true;
      const emails = (entry.body && entry.body.emails) || [];
      const changed = JSON.stringify(emails) !== JSON.stringify(ignored);
      ignored = emails;
      return send(res, 200, { ok: true, changed, emails: ignored }), true;
    }
    return send(res, 200, { emails: ignored }), true;
  }
  if (p === "/booking-notes/multi/public-mailboxes") {
    if (ctl.role === "staff" || ctl.role === "supervisor") return send(res, 403, { detail: "Admin access required" }), true;
    if (req.method === "PUT") {
      entry.body = await readBody(req);
      const b = entry.body || {};
      const both = (b.emails || []).find((e) => (b.exceptions || []).includes(e));
      if (both) return send(res, 400, { detail: `“${both}” is in both Public addresses and Not public.` }), true;
      const changed = ["prefixes", "emails", "exceptions"].filter((k) => JSON.stringify(b[k]) !== JSON.stringify(lists[k]));
      lists = { prefixes: b.prefixes, emails: b.emails, exceptions: b.exceptions };
      return send(res, 200, { ok: true, changed, ...lists }), true;
    }
    return send(res, 200, lists), true;
  }
  return false;
}

module.exports = { cards, handle, PUB_MATCHED, PUB_UNMATCHED, VOICE_MORNING, VOICE_MIXED };
