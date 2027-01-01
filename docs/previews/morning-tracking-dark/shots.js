// 截「现在 / 改后」、量每个字的对比度、逐像素核 Live drivers。先照 patch.js 出两份 build（.next-now / .next-new）。node shots.js <输出目录>
const p = require("puppeteer-core"), { spawn } = require("child_process"), fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "../../.."), OUT = process.argv[2], z = (ms) => new Promise((r) => setTimeout(r, ms));
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const at = (t) => `${today}T${t}:00-08:00`;
const HOT = ["ZZ Test Excalibur", "ZZ Test Luxor", "ZZ Test Treasure Island", "ZZ Test Flamingo", "ZZ Test Westin"], TOUR = ["West", "South Rim", "Antelope", "Zion", "BZ / Hoover"];
const DRV = [["1725", "Bruce O"], ["1731", "Mike T"], ["771", "Ana R"], ["1740", "Sam K"]];
const rows = (base) => Array.from({ length: 20 }, (_, i) => {
  const [van, d] = DRV[i % 4], inn = i % 3 !== 2, ti = i % 5 === 2, ns = i === 0, old = i === 9, mk = (v, by, role, vehicle, t) => ({ value: v, label: "", by, role, vehicle, at: at(t) });
  const relay = ti ? null : ns || old ? mk("no_show", d, "relay", van, "06:03") : inn ? mk("picked_up", d, "relay", van, "05:4" + (i % 10)) : null, bus = !ns && !old && i % 4 < 2 && inn ? mk("boarded", "Amy L", "guide", "Bus A", "07:1" + (i % 10)) : null;
  return { ...base, id: 100 + i, order_number: "ZZ" + (40210 + i * 7), name: "ZZ Test Guest " + (i + 1), tour_short: TOUR[i % 5], phone: "+1702555" + String(100 + i).padStart(4, "0"), email: "guest" + i + "@example.com", quantities: "Adult: " + (1 + (i % 4)), driver: d, vehicle_no: van, samsara_url: i % 4 === 3 ? "" : "https://example.com/m", live_url: "", driver_live_van: "",
    pickup_time: "5:" + (30 + i) + " AM", pickup_location: HOT[i % 5], arrived_at: inn && !ti ? at("05:3" + (i % 10)) : null, left_at: i % 2 && inn && !ti ? at("05:4" + (i % 10)) : null, guest_viewed_at: i % 4 === 1 ? null : at("05:1" + (i % 10)), guest_link_stale: i === 6, driver_followed: null,
    checkin_status: inn ? "checked_in" : "pending", checkin_time: inn ? at("05:2" + (i % 10)) : null, sms_status: i === 7 ? "undelivered" : i === 11 ? "skipped - no phone" : i % 2 ? "delivered" : "sent:SM1", email_state: i === 8 ? "failed" : ["opened", "delivered", "clicked", "sent", null][i % 5], agent_name: ["Viator", "GetYourGuide", "Website"][i % 3],
    notes_count: i % 4 === 1 ? 2 : 0, notes_unhandled: i === 5, latest_note_body: i % 4 === 1 ? "Running 10 minutes late, please wait" : "", latest_note_direction: "sms_in", latest_note_channel: "sms", action_taken_by: old || i === 13 ? "ZZ Test Staff" : null, wa_count: i === 3 ? 1 : 0, wa_unhandled: i === 3, latest_wa_body: i === 3 ? "Where is the bus?" : "", latest_wa_direction: "sms_in", latest_wa_ts: i === 3 ? at("05:50") : null, wa_in_ts: i === 3 ? at("05:50") : null, wa_is_newer: i === 3,
    live_status: null, relay_mark: relay, relay_original: relay, bus_mark: bus, bus_original: bus, relay_applicable: !ti, ns_unhandled: ns };
});
// 每个可见文字：把各层底色叠起来算对比度。
const probe = () => {
  const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true }), rgba = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (f, b) => f.slice(0, 3).map((v, i) => v * f[3] + b[i] * (1 - f[3])), lum = (c) => { const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const out = {}, w = document.createTreeWalker(document.querySelector("[data-partner-page]") || document.querySelector("main") || document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const t = w.currentNode.textContent.trim(), e = w.currentNode.parentElement; if (!t || !e.getClientRects().length || e.closest(".sr-only,details,option,style")) continue;
    const ch = []; for (let x = e; x; x = x.parentElement) ch.unshift(x); let bg = [6, 16, 28], op = 1;
    for (const x of ch) { const s = getComputedStyle(x), b = rgba(s.backgroundColor); op *= +s.opacity; bg = over([b[0], b[1], b[2], b[3] * op], bg); }
    const s = getComputedStyle(e), f = rgba(s.color); f[3] *= op; const a = lum(over(f, bg)), b = lum(bg), r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), k = s.color + " on " + bg.map(Math.round).join(",");
    (out[k] ||= { r: +r.toFixed(2), n: 0, eg: t.slice(0, 34) }).n++; }
  return Object.entries(out).sort((a, b) => a[1].r - b[1].r).map(([k, v]) => [v.r, k, v.n, v.eg]);
};
(async () => {
  const kids = [], run = (c, a, env) => kids.push(spawn(c, a, { cwd: ROOT, env: { ...process.env, ...env }, stdio: "ignore" }));
  run(process.execPath, ["checks/headless/mt-mock.js"], { MOCK_PORT: "8871" });
  const next = path.join(ROOT, "node_modules/next/dist/bin/next"); for (const [d, q] of [[".next-now", "3171"], [".next-new", "3172"]]) run(process.execPath, [next, "start", "-p", q], { NEXT_DIST_DIR: d, API_PROXY_TARGET: "http://127.0.0.1:8871" });
  const b = await p.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true }), rep = {}, live = {};
  try {
    for (let i = 0; i < 60; i++) { try { await Promise.all([8871, 3171, 3172].map((q) => fetch(`http://127.0.0.1:${q}/__log`))); break; } catch { await z(500); } }
    await fetch("http://127.0.0.1:8871/__ctl", { method: "POST", body: JSON.stringify({ live: true, split: true, tour: true, arrivals: true, wa: true, staffPerms: null, superAdmin: true, extraWidgets: [{ key: "morning_live_drivers", label: "Live drivers", visibility: "staff", default: "super_admin_only", visible_to_me: true }] }) });
    const base = (await (await fetch("http://127.0.0.1:8871/api/notifications/morning-pickup/tracking?date=" + today)).json()).rows[0];
    for (const [ver, port] of [["now", 3171], ["new", 3172]]) for (const [name, w, h, url] of [["d1920", 1920, 1000, "/morning-pickup/tracking"], ["d1440", 1440, 900, "/morning-pickup/tracking"], ["m390", 390, 844, "/morning-pickup/tracking"], ["live1440", 1440, 900, "/morning-pickup/tracking"], ["live390", 390, 844, "/morning-pickup/tracking"], ["partner", 1440, 900, "/partner/morning-tracking?operator_id=2"]]) {
      const g = await b.newPage(), m = w === 390; await g.setViewport({ width: w, height: h, deviceScaleFactor: m ? 2 : 1, isMobile: m, hasTouch: m });
      g.on("pageerror", (e) => console.log("ERR", ver, name, e.message)); await g.setRequestInterception(true);
      const ok = (r, o) => r.respond({ status: 200, contentType: "application/json", body: JSON.stringify(o) }), win = { end_minute: 1439, end_label: "10:30 AM" }, op = { id: 2, name: "ZZ Test Partner", logo_url: null };
      g.on("request", (r) => { const u = new URL(r.url()); if (u.hostname !== "127.0.0.1" && !r.url().startsWith("data:")) return r.abort();
        if (u.pathname.startsWith("/api") && u.pathname.endsWith("/morning-pickup/tracking")) return ok(r, { date: today, tracking_window: win, rows: rows(base) });
        if (u.pathname === "/api/partner/context") return ok(r, { operator: op, morning_tracking: true }); if (u.pathname === "/api/team/partner-operators") return ok(r, { items: [{ id: 2, label: op.name, name: op.name, live: true }], operators: [{ id: 2, label: op.name, name: op.name, live: true }] });
        if (u.pathname === "/api/partner/morning-tracking") return ok(r, { date: today, operator: op, date_range: { min: today, max: today, today }, tracking_window: win, rows: rows(base).slice(0, 10) }); r.continue(); });
      await g.goto(`http://127.0.0.1:${port}${url}`, { waitUntil: "networkidle2" }); await z(900); await g.addStyleTag({ content: "*{animation:none!important;transition:none!important;caret-color:transparent!important}" });
      if (name.startsWith("live")) { await g.evaluate(() => document.querySelector('[data-mt-tab="live"]').click()); await z(1500); (live[name] ||= []).push(await g.screenshot({ fullPage: true })); await g.evaluate(() => { document.activeElement.blur(); }); await g.close(); continue; }
      rep[ver + "-" + name] = await g.evaluate(probe); const shot = (n) => g.screenshot({ path: path.join(OUT, `${ver}-${n}.png`) });
      await shot(name);
      if (name === "d1440") { const sc = (x) => g.evaluate((x) => { document.querySelector("table").parentElement.scrollLeft = x; }, x); await sc(99999); await shot("d1440r"); await sc(0); const t = (await g.$$("tbody tr"))[6]; await t.hover(); await z(300); console.log(ver, "hover", await t.evaluate((e) => getComputedStyle(e).backgroundColor)); }
      if (m) { await g.evaluate(() => { const l = [...document.querySelectorAll("main button[aria-expanded]")].filter((x) => /ZZ Test/.test(x.textContent)); (l[1] || l[0])?.click(); }); await z(300); rep[ver + "-m390o"] = await g.evaluate(probe); await shot("m390o"); }
      console.log(ver, name, "overflow", await g.evaluate(() => document.documentElement.scrollWidth - innerWidth), "min", rep[ver + "-" + name][0]); await g.close();
    }
    const c = await b.newPage(); for (const [n, l] of Object.entries(live)) { fs.writeFileSync(path.join(OUT, n + "-check.png"), l[1]), fs.writeFileSync(path.join(OUT, n + "-check0.png"), l[0]); console.log(n, "different pixels", await c.evaluate(async (a, b) => { const d = async (s) => { const i = await createImageBitmap(await (await fetch("data:image/png;base64," + s)).blob()), x = new OffscreenCanvas(i.width, i.height).getContext("2d"); x.drawImage(i, 0, 0); return [i.width, i.height, x.getImageData(0, 0, i.width, i.height).data]; }; const A = await d(a), B = await d(b); if (A[0] !== B[0] || A[1] !== B[1]) return "size"; let k = 0, X = [1e9, 0], Y = [1e9, 0]; for (let i = 0; i < A[2].length; i += 4) if (A[2][i] !== B[2][i] || A[2][i + 1] !== B[2][i + 1] || A[2][i + 2] !== B[2][i + 2]) { k++; const x = (i / 4) % A[0], y = Math.floor(i / 4 / A[0]); X = [Math.min(X[0], x), Math.max(X[1], x)]; Y = [Math.min(Y[0], y), Math.max(Y[1], y)]; } return k + " of " + A[0] * A[1] + (k ? " x " + X + " y " + Y : ""); }, ...l.map((x) => Buffer.from(x).toString("base64")))); }
    fs.writeFileSync(path.join(OUT, "contrast.json"), JSON.stringify(rep));
  } finally { await b.close(); kids.forEach((k) => k.kill()); }
})();
