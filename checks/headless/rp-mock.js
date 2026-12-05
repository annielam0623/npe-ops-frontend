// 模拟后端：Relay preview（/dispatch/relay-preview，Annie 2026-12-04「动手」）。
// GET /api/dispatch/relay-preview 的形状照后端 a2 e13d7736（app/services/relay_preview.py）。
// 控制：POST /__ctl {fail401, fail403, fail500, empty}；GET /__log。
const http = require("http");

const ctl = { fail401: false, fail403: false, fail500: false, empty: false };
const log = [];

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

// 客人行同 relay-pull（_guest()）；bus 里有司机 / 车号，页面不能写出来。
const BZ_B = { id: 71, label: "B", tour: "Bryce&Zion", tour_short: "BZ", driver: "ZZ Driverjim", guide: null, van: "2415", color: "#9dc3e6", sections: [] };
const SOUTH = { id: 72, label: null, tour: "South Rim", tour_short: "GC South", driver: "ZZ Driverlee", guide: "ZZ Guideann", van: "1855", color: "#c5e8b7", sections: [] };
let gid = 0;
const guest = (order, name, pax, time, hotel, short, lid, bus, product) => ({
  id: ++gid, order_number: order, name, pax, pickup_time: time, pickup_location: hotel, location_id: lid, hotel, tour: bus ? bus.tour : "", sent: false,
  sent_at: null, sent_by: "", relay_status: "", changed: [], driver_followed: null, phone: "(702) 555-01" + String(gid).padStart(2, "0"),
  manifest_id: bus ? bus.id : null, product_short: product, hotel_short: short, bus,
});

function preview(date) {
  gid = 0;
  const bel = [guest("ZZRP01", "ZZ Hannah", 2, "4:20 AM", "Bellagio", "BEL", 4, BZ_B, "BZ"), guest("ZZRP02", "ZZ Luis", 1, "4:20 AM", "Bellagio", "BEL", 4, SOUTH, "GC South")];
  const cp = [guest("ZZRP03", "ZZ Amelia", 2, "4:35 AM", "Caesars Palace", "CP", 5, SOUTH, "GC South"), guest("ZZRP04", "ZZ Wei", 2, "4:35 AM", "Caesars Palace", "CP", 5, BZ_B, "BZ")];
  const exc = [guest("ZZRP05", "ZZ Sofia", 2, "4:50 AM", "Excalibur", "EXC", 6, BZ_B, "BZ")];
  const lux = [guest("ZZRP06", "ZZ Daniel", 3, "5:45 AM", "Luxor", "LUX", 7, SOUTH, "GC South")];
  const hotel = (gs) => ({ location_id: gs[0].location_id, hotel: gs[0].hotel, hotel_short: gs[0].hotel_short, first_pickup: gs[0].pickup_time, pax: gs.reduce((s, g) => s + g.pax, 0), guests: gs });
  const look1 = [{ ...guest("ZZRP07", "ZZ Olivia", 2, "", "MGM", "MGM", 8, BZ_B, "BZ"), reason: "No pickup time", round: "relay" }];
  const round = (code, name, when, hotels, bars, look) => ({
    round: code, name, when, color: "#c8cdd3",
    guest_count: hotels.reduce((s, h) => s + h.guests.length, 0), pax: hotels.reduce((s, h) => s + h.pax, 0),
    hotels, bus_bars: bars, need_a_look: look,
  });
  if (ctl.empty)
    return { run_date: date, checked_at: "2026-12-05T02:00:00+00:00", rounds: [round("relay", "Morning Relay · 1st Round", "4:30–5:30 AM", [], [], []), round("relay_2", "Morning Relay · 2nd Round", "5:30–6:30 AM", [], [], [])] };
  return {
    run_date: date,
    checked_at: "2026-12-05T02:00:00+00:00",
    rounds: [
      round("relay", "Morning Relay · 1st Round", "4:30–5:30 AM", [hotel(bel), hotel(cp), hotel(exc)], [{ text: "BZ B", color: "#9dc3e6", pax: 6 }, { text: "GC South", color: "#c5e8b7", pax: 3 }], look1),
      round("relay_2", "Morning Relay · 2nd Round", "5:30–6:30 AM", [hotel(lux)], [{ text: "GC South", color: "#c5e8b7", pax: 3 }], []),
    ],
  };
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    if (p === "/__log") return send(res, 200, log);
    if (p === "/__ctl") {
      let d = "";
      req.on("data", (c) => (d += c));
      await new Promise((r) => req.on("end", r));
      Object.assign(ctl, JSON.parse(d || "{}"));
      return send(res, 200, ctl);
    }
    if (p === "/auth/login") {
      res.setHeader("Content-Type", "text/html");
      return res.end("LOGIN");
    }
    log.push({ path: p, query: Object.fromEntries(url.searchParams), method: req.method });
    if (ctl.fail401) return send(res, 401, { detail: "Authentication required" });
    if (p === "/api/me") return send(res, 200, { id: 1, username: "zztest", display_name: "ZZ Test", initials: "ZT", role: "staff", is_admin: false, is_superadmin: false });
    if (p === "/api/me/permissions") return send(res, 200, { is_superadmin: false, permissions: [{ code: "dispatch.view", module: "dispatch", wired: true }], default_home: null });
    if (p === "/api/dispatch/relay-preview") {
      if (ctl.fail403) return send(res, 403, { detail: "You do not have permission to view Dispatch." });
      if (ctl.fail500) return send(res, 500, { detail: "Internal Server Error" });
      return send(res, 200, preview(url.searchParams.get("date")));
    }
    return send(res, 404, { detail: "Not Found" });
  })
  .listen(Number(process.env.MOCK_PORT) || 8799);
