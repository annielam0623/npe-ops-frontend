// PREVIEW 用：Working Record 月表的模拟数据（全是 ZZ Test）。自己答 field-calendar / field-snapshots，其余转给 hr-mock。
//   MOCK_PORT=18801 BACK_PORT=18802 node wr-month-preview-mock.js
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
// [全名, 简称]。没设简称的（Hoover）后端照规则退回团名。模拟，不是逐个从生产核来的。
const T = {
  S: ["Bus tour South Rim", "South"], W: ["Bus tour West Rim", "West"], B: ["Bus tour Bryce & Zion", "BZ"],
  L: ["Bus tour Lower Antelope", "Lower"], U: ["Bus tour Upper Antelope", "Upper"], X: ["Bus tour Antelope Canyon X", "CanyonX"],
  H: ["HooverDam", "HooverDam"], P: ["Private Tour", "Private Tour"], N: ["Tour not set", "Tour not set"],
};
const VANS = ["2622", "2610", "2356", "2400", "Van 12", "Van 7"];
const tour = (k, as, v) => ({ shift: k === "P" ? "private_tour" : "bus_tour", kind: "tour", title: T[k][0], tour_name: T[k][0], short: T[k][1], manifest_id: 1, van: v, as, start_at: null, end_at: null });
const relay = (n, as, v) => ({ shift: n === 1 ? "relay" : "relay_2", kind: "relay", title: RELAY, tour_name: "", manifest_id: null, van: v, as, start_at: null, end_at: null });
// 一个人的循环，空格分天。. = 休息；大写 = 团；d/g/b = 开 / 带 / 又开又带；1 2 = R1 R2（开车）；a = 当 R1 助理；+ 连接同一天。
const PEOPLE = [
  ["ZZ Test Aaron", "driver", "1+Sd Wd . Bd Sd 1+2 ."], ["ZZ Test Ben", "driver", "Sd . 1+2+Wd Sd . Hd Bd"],
  ["ZZ Test Carlos", "both", "Sb . Sd Lg . Wb 1+Bd"], ["ZZ Test Dan", "driver", ". 1+Wd Sd Sd Xd . 1"],
  ["ZZ Test Eddie", "both", "Wd+Hg Sb . Ug Bd . Sd"], ["ZZ Test Frank", "driver", "Bd Bd . 1 1+Sd Wd ."],
  ["ZZ Test George Longlastname", "driver", "2 . Sd Wd . 2+Sd Pd"], ["ZZ Test Henry", "both", ". Wb Wb . Sd 1+Sg Bb"],
  ["ZZ Test Ivan", "driver", "1+2 Sd . . Wd Hd Sd"], ["ZZ Test Jack", "driver", "Wd . Ld 1+Ud . Sd Nd"],
  ["ZZ Test Amy", "guide", "Sg Wg . Lg Sg . Bg"], ["ZZ Test Bella", "guide", ". Sg Ug . Wg+Hg Bg Sg"],
  ["ZZ Test Cindy", "guide", "a+Sg . Wg Sg . a Lg"], ["ZZ Test Daisy", "guide", "Bg . . Xg Sg Wg ."],
  ["ZZ Test Elena", "guide", "Wg Sg Bg . . Sg Hg"], ["ZZ Test Fiona", "guide", ". Lg Sg Wg . Pg ."],
  ["ZZ Test Nopos", "", ". . Wd . . . ."],
].map(([name, position, plan], i) => ({ hr_id: 101 + i, name, position, plan: plan.split(" "), i }));
function runsOf(code, i, n) {
  const v = VANS[(i + n) % 4];
  return code.split("+").flatMap((c, j) => {
    if (c === ".") return [];
    if (c === "a") return [relay(1, "relay_assistant", "Van 12")];
    if (c === "1" || c === "2") return [relay(Number(c), "driver", VANS[4 + (i % 2)])];
    const van = n % 11 === 5 ? "" : j ? VANS[(i + n + 1) % 4] : v;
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
    const runs = runsOf(p.plan[(n + p.i) % 7], p.i, n);
    if (!runs.length) continue;
    const as = new Set(runs.map((r) => r.as));
    const role = as.has("driver") && as.has("guide") ? "both" : as.has("driver") ? "driver" : as.has("guide") ? "guide" : "relay_assistant";
    const nc = date === TODAY || /-1[89]$/.test(date);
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
  const up = http.request({ port: BACK, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on("error", () => { res.statusCode = 502; res.end(); });
  req.pipe(up);
}).listen(PORT, () => console.log("wr preview mock", PORT));
