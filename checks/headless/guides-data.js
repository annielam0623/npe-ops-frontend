// G484 导游模块的模拟接口（形状照后端 docs/interfaces/guide-roster-2026-12-28.md）：排导游表、月汇总、Guide 账号候选人。
// 人名全是编的。fc-mock.js 和 tp-mock.js 都用。PUT 先逐项检查，有一项不行就整单不存（400 + failed）。
// 控制（POST /__ctl）：guidesRace = 下一次排导游表 PUT 之前，别人刚把 Nora Finch 排上 12-30 West Rim；
// saveThenFail = 下一次 PUT 存成后读接口开始回 500（存成了、重读失败）；
// guidesError = 这几条接口都回 500；monthFail = 下一次月汇总 PUT 回 400，第 2 项不行。
const TODAY = "2026-12-28";
const short = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const people = [
  [41, "Gia Moss", "guide"], [42, "Lena Park", "guide"], [43, "Max Dunn", "guide"], [44, "Nora Finch", "guide"],
  [45, "Owen Hale", "guide"], [46, "Pam Reed", "guide"], [47, "Ruby Stone", "guide"], [48, "Theo Lang", "guide"],
  [17, "Carl West", "both"], [18, "Dina Fox", "both"], [19, "Eli Shaw", "both"], [20, "Ivan Cole", "both"],
].map(([hr_id, name, position]) => ({ hr_id, name, position })).sort((a, b) => a.name.localeCompare(b.name));
const byName = (n) => people.find((p) => p.name === n);
const TOURS = {
  ANT: [3, "Antelope Canyon", true], BZ: [5, "Bryce & Zion", true], WR: [2, "West Rim", true], SR: [4, "South Rim", true], HD: [6, "Hoover", true],
  VOF: [7, "VOF-H/D", false], PVT: [8, "Private", false], MD: [9, "Multi-day", false],
};
const codeOf = (id) => Object.keys(TOURS).find((k) => TOURS[k][0] === id);
const shift = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const MISSING = ["2026-12-23"];
const PER_BUS = 54;
let avail, plan, notes, closed, guests, ccl, nextId;

// d(日期, {线: [客人数, [导游…], notes, {buses, closed}]})
function day(date, rows, isCcl) {
  if (isCcl) ccl[date] = { unread: rows.unread || 0, rows: {} };
  for (const [code, v] of Object.entries(rows)) {
    if (code === "unread") continue;
    const [n, names = [], note = "", more = {}] = v;
    const k = `${date}:${code}`;
    guests[k] = n;
    if (note) notes[k] = { value: note, by: "ZZ Test Staff", at: "2026-12-28T17:04:00Z" };
    if (more.closed) closed[k] = more.closed;
    if (isCcl) ccl[date].rows[code] = { buses: more.buses ?? null, names };
    else plan[k] = names.map((name) => ({ id: nextId++, hr_id: byName(name)?.hr_id ?? null, name }));
  }
}
function reset() {
  avail = {}; plan = {}; notes = {}; closed = {}; guests = {}; ccl = {}; nextId = 900;
  // 填没填：按人 + 日期算出来的固定花样。Max Dunn、Ivan Cole 一月起没填。
  people.forEach((p, i) => {
    for (let d = "2026-12-01"; d <= "2027-01-31"; d = shift(d, 1)) {
      const n = Date.parse(d + "T00:00:00Z") / 864e5;
      if ((p.hr_id === 43 || p.hr_id === 20) && d >= "2026-12-30") continue;
      if (d > "2027-01-23") continue;
      if ((n * 5 + i * 3) % 17 === 0) continue;
      set(p.hr_id, d, (n + i * 2) % 7 < 2 ? "off" : "available", false);
    }
  });
  // 普通日子（样例以外的）：每天几条线，排当天有空的人。
  for (let d = "2026-12-01"; d <= "2027-01-20"; d = shift(d, 1)) {
    const n = Date.parse(d + "T00:00:00Z") / 864e5;
    const free = people.filter((p) => avail[`${p.hr_id}:${d}`]?.status === "available").map((p) => p.name);
    const rows = { ANT: [38 + (n % 14), free.slice(0, 1), "", { buses: 1 }], BZ: [n % 3 ? 16 + (n % 5) : 0, n % 3 ? free.slice(1, 2) : [], "", { buses: 1 }], WR: [44 + (n % 9), free.slice(2, 3), "", { buses: 1 }], SR: [n % 4 ? 21 : 0, n % 4 ? free.slice(3, 4) : [], "", { buses: 1 }], HD: [12 + (n % 6), free.slice(4, 5), "", { buses: 1 }] };
    day(d, rows, d < TODAY);
  }
  const put = (d, rows, isCcl) => { for (const c of Object.keys(TOURS)) { delete plan[`${d}:${c}`]; delete guests[`${d}:${c}`]; } delete ccl[d]; day(d, rows, isCcl); };
  const st = (name, d, s) => (s ? set(byName(name).hr_id, d, s, false) : delete avail[`${byName(name).hr_id}:${d}`]);
  put("2026-12-27", { ANT: [52, ["Lena Park"], "", { buses: 1 }], BZ: [17, ["Dina Fox"], "", { buses: 1 }], WR: [71, ["Nora Finch", "Theo Lang"], "", { buses: 2 }], SR: [0], HD: [15, ["Eli Shaw"], "", { buses: 1 }] }, true);
  put(TODAY, {
    unread: 1,
    ANT: [47, ["Lena Park"], "Meet at 5:30 AM", { buses: 1 }], BZ: [22, ["Dina Fox"], "", { buses: 1 }], WR: [88, ["Nora Finch", "Theo Lang"], "", { buses: 2 }],
    SR: [31, ["J. Marsh"], "", { buses: 1 }], HD: [14, ["Eli Shaw"], "", { buses: 1 }], VOF: [12], PVT: [8, ["Pam Reed"], "Two parties of 4"],
  }, true);
  put("2026-12-29", { ANT: [61, ["Gia Moss"]], BZ: [18, ["Dina Fox"]], WR: [96, ["Nora Finch", "Theo Lang"]], SR: [0], HD: [20, ["Sam T"]], VOF: [9, ["Carl West"]] });
  put("2026-12-30", { ANT: [49, ["Gia Moss"], "Upper only"], BZ: [21, ["Dina Fox"]], WR: [104, []], SR: [26, ["Owen Hale"]], HD: [0, [], "", { closed: "Dam road closed" }], PVT: [8, ["Pam Reed"], "Two parties of 4, two SUVs"], MD: [0, ["Ruby Stone"], "Group canceled Dec 27"] });
  put("2026-12-31", { ANT: [170, ["Gia Moss", "Lena Park", "Nora Finch", "Theo Lang"]], BZ: [24, ["Dina Fox"]], WR: [51, ["Owen Hale"]], SR: [33, ["Ruby Stone"]], HD: [18, ["Eli Shaw"]] });
  put("2027-01-01", { ANT: [44, ["Lena Park"]], BZ: [6, [], "", { closed: "Snow on the road" }], WR: [58, ["Nora Finch"]], SR: [0, [], "", { closed: "New Year's Day" }], HD: [16, ["Carl West"]] });
  put("2027-01-02", { ANT: [53, ["Lena Park"]], BZ: [19, ["Dina Fox"]], WR: [47, ["Theo Lang"]], SR: [28, ["Pam Reed"]], HD: [22, ["Eli Shaw"]], VOF: [11, ["Carl West"]] });
  const A = "available";
  for (const n of ["Gia Moss", "Lena Park", "Nora Finch", "Theo Lang", "Dina Fox", "Eli Shaw", "Pam Reed", "Owen Hale", "Ruby Stone", "Carl West"]) for (const d of [TODAY, "2026-12-29", "2026-12-30", "2026-12-31"]) st(n, d, A);
  st("Gia Moss", "2026-12-30", "off"); st("Lena Park", "2026-12-30", "off"); st("Ruby Stone", "2026-12-29", "off"); st("Carl West", "2026-12-31", "off");
  for (const n of ["Lena Park", "Nora Finch", "Theo Lang", "Dina Fox", "Eli Shaw", "Pam Reed", "Carl West"]) for (const d of ["2027-01-01", "2027-01-02"]) st(n, d, A);
  set(byName("Ruby Stone").hr_id, "2026-12-29", "off", true);
}
function set(hr, d, status, office) {
  avail[`${hr}:${d}`] = { status, office, by: office ? "ZZ Test Staff" : people.find((p) => p.hr_id === hr).name, at: office ? "2026-12-28T19:04:00Z" : "2026-12-20T18:10:00Z" };
}
const st = (hr, d) => avail[`${hr}:${d}`]?.status ?? null;

function dayOut(d) {
  if (d < TODAY && MISSING.includes(d)) return { date: d, basis: "missing", source: "plan", guides_editable: false, notes_editable: false, availability: {}, available_unassigned: [], ccl_unread: 0, rows: [] };
  const isCcl = !!ccl[d];
  const rows = [];
  for (const [code, [manifest_id, tour, fixed]] of Object.entries(TOURS)) {
    const k = `${d}:${code}`;
    const n = guests[k] ?? 0, note = notes[k];
    const c = ccl[d]?.rows[code];
    const names = isCcl ? (c?.names ?? []).map((name) => ({ id: null, name, hr_id: byName(name)?.hr_id ?? null })) : (plan[k] ?? []);
    if (!fixed && !n && !names.length && !note) continue;
    const src = code === "PVT" ? "none" : isCcl ? (c?.buses ? "ccl" : n ? "none" : "ccl") : "estimate";
    const buses = src === "none" ? null : isCcl ? (c?.buses ?? 0) : Math.ceil(n / PER_BUS);
    const state = closed[k] ? "closed" : !n ? "no_guests" : buses !== null && names.length < buses ? "short" : buses >= 2 ? "multi_bus" : "ok";
    rows.push({
      manifest_id, section: "", tour, fixed, guests: n, guests_per_bus: PER_BUS, buses, buses_source: src, guides_needed: closed[k] ? 0 : buses,
      guides: names.map((g) => ({ plan_id: g.id, hr_id: g.hr_id, name: g.name, status: g.hr_id ? st(g.hr_id, d) : null, driver_guide: isCcl && ["BZ", "HD"].includes(code) && byName(g.name)?.position === "both", matched: g.hr_id !== null })),
      notes: note?.value ?? "", notes_meta: note ? { updated_by: note.by, updated_at: note.at } : null, running: !closed[k], closed_reason: closed[k] ?? "", state,
    });
  }
  const busy = new Set(rows.flatMap((r) => r.guides.map((g) => g.hr_id)));
  return {
    date: d, basis: d < TODAY ? "snapshot" : "live", source: isCcl ? "ccl" : "plan", guides_editable: d >= TODAY && !isCcl, notes_editable: d >= TODAY,
    availability: Object.fromEntries(people.filter((p) => st(p.hr_id, d)).map((p) => [p.hr_id, st(p.hr_id, d)])),
    available_unassigned: people.filter((p) => st(p.hr_id, d) === "available" && !busy.has(p.hr_id)).map((p) => p.hr_id),
    ccl_unread: ccl[d]?.unread ?? 0, rows,
  };
}
function monthOut(month) {
  const days = [];
  for (let d = `${month}-01`; d.startsWith(month); d = shift(d, 1)) days.push(d);
  const cells = Object.fromEntries(people.map((p) => [p.hr_id, {}]));
  const day_unmatched = {}, day_totals = {};
  for (const d of days) {
    const o = dayOut(d);
    let assigned = 0, needed = 0;
    for (const p of people) if (avail[`${p.hr_id}:${d}`]) { const a = avail[`${p.hr_id}:${d}`]; cells[p.hr_id][d] = { status: a.status, tours: [], by_office: a.office, updated_by: a.by, updated_at: a.at }; }
    for (const r of o.rows) {
      needed += r.guides_needed ?? 0;
      for (const g of r.guides) {
        assigned++;
        const t = { manifest_id: r.manifest_id, label: codeOf(r.manifest_id), source: o.source };
        if (g.hr_id) (cells[g.hr_id][d] ??= { status: null, tours: [], by_office: false, updated_by: null, updated_at: null }).tours.push(t);
        else (day_unmatched[d] ??= []).push({ name: g.name, manifest_id: r.manifest_id, label: t.label });
      }
    }
    day_totals[d] = { available: people.filter((p) => st(p.hr_id, d) === "available").length, assigned, needed };
  }
  return {
    month, today: TODAY, days, days_missing: MISSING.filter((d) => d.startsWith(month)), day_unmatched, day_totals,
    guides: people.map((p) => {
      const c = Object.values(cells[p.hr_id]);
      const available = c.filter((x) => x.status === "available").length, off = c.filter((x) => x.status === "off").length;
      return { ...p, cells: cells[p.hr_id], totals: { available, off, not_answered: days.length - available - off, assigned: c.filter((x) => x.tours.length).length } };
    }),
  };
}
reset();

/** 是这几条接口就处理并返回 true。body = 已解析的 JSON。 */
function handle({ method, url, body, ctl, send }) {
  const p = url.pathname, q = url.searchParams;
  if (p === "/api/guide-roster" && method === "GET") {
    const days = [];
    for (let d = q.get("from"); d <= q.get("to"); d = shift(d, 1)) days.push(dayOut(d));
    send(200, { today: TODAY, from: q.get("from"), to: q.get("to"), guides: people, days });
  } else if (p === "/api/guide-roster" && method === "PUT") {
    if (ctl.guidesRace) { ctl.guidesRace = false; plan["2026-12-30:WR"].push({ id: nextId++, hr_id: 44, name: "Nora Finch" }); }
    const no = (list, index, detail) => (send(400, { detail, failed: { list, index } }), true);
    if (!body.add.length && !body.remove.length && !body.notes.length) { send(400, { detail: "Nothing to save.", failed: null }); return true; }
    for (const [i, a] of body.add.entries()) {
      if (a.run_date < TODAY || ccl[a.run_date]) return no("add", i, `Guides on ${short(a.run_date)} are read only. Nothing was saved.`);
      const name = a.guide_name ?? people.find((x) => x.hr_id === a.guide_hr_id).name;
      const there = (plan[`${a.run_date}:${codeOf(a.manifest_id)}`] ?? []).filter((g) => !body.remove.includes(g.id));
      if (there.some((g) => g.name === name)) return no("add", i, `${name} is already on ${TOURS[codeOf(a.manifest_id)][1]} on ${short(a.run_date)}. Nothing was saved. Take it off your list and save again.`);
    }
    for (const [i, n] of body.notes.entries()) if (n.date < TODAY) return no("notes", i, `Notes on ${short(n.date)} are read only. Nothing was saved.`);
    for (const id of body.remove) for (const k of Object.keys(plan)) plan[k] = plan[k].filter((g) => g.id !== id);
    for (const a of body.add) (plan[`${a.run_date}:${codeOf(a.manifest_id)}`] ??= []).push({ id: nextId++, hr_id: a.guide_hr_id ?? null, name: a.guide_name ?? people.find((x) => x.hr_id === a.guide_hr_id).name });
    for (const n of body.notes) { const k = `${n.date}:${codeOf(n.manifest_id)}`; if (n.value) notes[k] = { value: n.value, by: "ZZ Test Staff", at: "2026-12-28T19:04:00Z" }; else delete notes[k]; }
    if (ctl.saveThenFail) { ctl.saveThenFail = false; ctl.guidesError = true; }
    send(200, { ok: true, added: body.add.length, removed: body.remove.length, notes: body.notes.length });
  } else if (p === "/api/guide-availability/month" && method === "GET") send(200, monthOut(q.get("month")));
  else if (p === "/api/guide-availability" && method === "PUT") {
    if (ctl.monthFail) { ctl.monthFail = false; send(400, { detail: "Max Dunn is no longer in HR. Nothing was saved.", failed: { list: "changes", index: 1 } }); return true; }
    for (const c of body.changes) set(c.hr_id, c.day, c.status, true);
    if (ctl.saveThenFail) { ctl.saveThenFail = false; ctl.guidesError = true; }
    send(200, { ok: true, changed: body.changes.length });
  } else return false;
  return true;
}
module.exports = {
  handle, reset, TODAY,
  candidates: [
    ...people.filter((p) => p.position === "guide").map((p) => ({ hr_profile_id: p.hr_id, name: p.name, position: "guide" })),
    { hr_profile_id: 71, name: "Bea Lowe", position: "both" }, { hr_profile_id: 72, name: "Hugo Pratt", position: "both" },
  ].sort((a, b) => a.name.localeCompare(b.name)),
};
