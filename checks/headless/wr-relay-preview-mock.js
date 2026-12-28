// PREVIEW 用：Working Record「Relay 和开团分开」的模拟数据（全是 ZZ Test）。自己答 field-calendar / field-snapshots，其余转给 hr-mock。
//   MOCK_PORT=18801 BACK_PORT=18802 node wr-relay-preview-mock.js
const http = require("http");
const { spawn } = require("child_process");
const path = require("path");
const PORT = Number(process.env.MOCK_PORT) || 18801;
const BACK = Number(process.env.BACK_PORT) || PORT + 1;
const child = spawn(process.execPath, [path.join(__dirname, "hr-mock.js")], { env: { ...process.env, MOCK_PORT: String(BACK) }, stdio: "inherit" });
process.on("exit", () => child.kill());
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit());

const laToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const TODAY = laToday();
const RELAY = "Hotel pickups to Treasure Island";
const T = {
  S: ["South Rim", "South"], W: ["West Rim", "West"], B: ["Bryce&Zion", "BZ"],
  L: ["Lower Antelope", "Lower"], U: ["Upper Antelope", "Upper"], X: ["Antelope Canyon X", "CanyonX"],
  H: ["HooverDam", "HooverDam"], P: ["Private Tour", "Private Tour"], N: ["Tour not set", "Tour not set"],
};
const VANS = ["9022", "9010", "9056", "9040", "9912", "9907"];
const tour = (k, as, v) => ({ shift: k === "P" ? "private_tour" : "bus_tour", kind: "tour", title: T[k][0], tour_name: T[k][0], manifest_id: 1, van: v, as, start_at: null, end_at: null });
const relay = (n, as, v) => ({ shift: n === 1 ? "relay" : "relay_2", kind: "relay", title: RELAY, tour_name: "", manifest_id: null, van: v, as, start_at: null, end_at: null });
// 一个人的循环，空格分天。. = 休息；大写 = 团；d/g/b = 开 / 带 / 又开又带；1 2 = R1 R2（开车）；a = 当 R1 助理；+ 连接同一天。
// 每人 7 段 = 周日到周六。
const PEOPLE = [
  ["ZZ Test Aaron", "driver", "1+2 1+2 . 1+2 Sd 1+2 Wd"], // 多数日子只跑 Relay，周四、周六开团
  ["ZZ Test Ben", "driver", "Sd+1 . Wd+1 Bd . Sd+1 Wd"], // 开团 + 一轮 Relay
  ["ZZ Test Carlos", "both", ". Sb+1 Sg . Wb+1 Sb+1 Bd"], // Driver & Guide 带团 + 一轮 Relay
  ["ZZ Test Amy", "guide", "Sg . Wg Bg . Sg Lg"], // 只当导游
  ["ZZ Test Cindy", "guide", ". a . Sg Wg+a a ."], // Relay 助理
].map(([name, position, plan], i) => ({ hr_id: 101 + i, name, position, plan: plan.split(" "), i }));
function runsOf(code, i, n) {
  const v = VANS[(i + n) % 4];
  return code.split("+").flatMap((c, j) => {
    if (c === ".") return [];
    if (c === "a") return [relay(1, "relay_assistant", "9912")];
    if (c === "1" || c === "2") return [relay(Number(c), "driver", VANS[4 + (i % 2)])];
    const van = j ? VANS[(i + n + 1) % 4] : v;
    if (c[1] === "b") return [tour(c[0], "driver", van), tour(c[0], "guide", van)];
    return [tour(c[0], c[1] === "g" ? "guide" : "driver", van)];
  });
}
function person(p, from, to) {
  const days = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 864e5) {
    const date = new Date(t).toISOString().slice(0, 10);
    if (date > TODAY) break;
    const n = Math.round(t / 864e5);
    const runs = runsOf(p.plan[new Date(t).getUTCDay()], p.i, n);
    if (!runs.length) continue;
    const as = new Set(runs.map((r) => r.as));
    const role = as.has("driver") && as.has("guide") ? "both" : as.has("driver") ? "driver" : as.has("guide") ? "guide" : "relay_assistant";
    const nc = date === TODAY || date.endsWith("-25");
    days.push({ date, role, source: nc ? "live" : "completed", status: nc ? "not_completed" : "completed", snapshot: date !== TODAY, runs });
  }
  return { hr_id: p.hr_id, name: p.name, position: p.position, days };
}
http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api/field-calendar") {
    const from = url.searchParams.get("from"), to = url.searchParams.get("to"), id = Number(url.searchParams.get("hr_id"));
    const through = to < TODAY ? to : TODAY;
    const body = id
      ? { ...person(PEOPLE.find((x) => x.hr_id === id), from, to), from, to, through }
      : { from, to, through, people: PEOPLE.map((p) => person(p, from, to)).filter((p) => p.days.length) };
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify(body));
  }
  const sm = /^\/api\/field-snapshots\/(\d+)$/.exec(url.pathname);
  if (sm) {
    const date = url.searchParams.get("date"), kind = url.searchParams.get("kind");
    const one = person(PEOPLE.find((x) => x.hr_id === Number(sm[1])), date, date);
    const day = one.days[0];
    const shifts = day.runs.filter((r) => (kind === "guide") === (r.as === "guide")).map((r) => ({ shift: r.shift, title: r.title, van: r.van, ...(r.as === "relay_assistant" ? { as: r.as, driver_name: "ZZ Test Aaron" } : {}) }));
    const at = `${date}T13:42:00Z`, left = `${date}T13:51:00Z`;
    const v = { version: 1, trigger: "checked_out", created_at: `${date}T23:05:00Z` };
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify({ hr_id: one.hr_id, name: one.name, kind, run_date: date, ...v, versions: [v], data: {
      ...(day.role === "relay_assistant" ? { role: "relay_assistant" } : {}), shifts,
      stops: [{ van: shifts[0].van, location_id: 1, hotel: "Excalibur", arrived_at: at, left_at: left, dwell_minutes: 9 }],
      sms: { sent: 3, by: [] }, guests: { pax: 23, picked_up: 21, boarded: 0, no_show: 2, not_marked: 0 }, roster: [], generated_at: v.created_at } }));
  }
  const up = http.request({ port: BACK, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on("error", () => { res.statusCode = 502; res.end(); });
  req.pipe(up);
}).listen(PORT, () => console.log("wr preview mock", PORT));
