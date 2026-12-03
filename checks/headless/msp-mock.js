// My schedule 整页 preview 截图用的模拟后端（12-02，71 派工 ⑤；只截图，不是检查套）。
// 自己管 GET /api/schedule/confirmation（照后端 schedule.py get_confirmation / confirmation_state 的形状和规则），
// 其余原样转给 leave-mock（它再转 sch-mock：/api/me、权限、Staff Schedule、my-weeks 等）。
// 员工 = Nadia（schedule employee 3）。「现在」由截图脚本在浏览器里假定（周一 11-30 或周五 12-04），本 mock 用 ctl.now 判断开关。
// ctl：{ now: "mon" | "fri", leave: {...转 leave-mock 的 __ctl} }
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const PORT = Number(process.env.MOCK_PORT) || 8799;
const UP = PORT + 1;
const kid = spawn(process.execPath, [path.join(__dirname, "leave-mock.js")], { env: { ...process.env, MOCK_PORT: String(UP) }, stdio: "ignore" });
const stop = () => { try { kid.kill(); } catch {} };
process.on("exit", stop);
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

const ctl = { now: "mon" };
const addDays = (ymd, n) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const W1 = "2026-11-29";
const W2 = addDays(W1, 7);
const W3 = addDays(W1, 14);
const W4 = addDays(W1, 21);
const ME = 3;
const EMPLOYEES = [
  { employee_id: 1, name: "Veronica" }, { employee_id: 2, name: "Lizzie" }, { employee_id: 3, name: "Nadia" },
  { employee_id: 4, name: "Jing" }, { employee_id: 5, name: "Anita" },
];
const TYPES = [
  { key: "open", label: "Open", default_start_time: "02:00", default_end_time: "10:00", color: null },
  { key: "mid", label: "Mid", default_start_time: "08:00", default_end_time: "17:00", color: null },
  { key: "close", label: "Close", default_start_time: "13:00", default_end_time: "21:30", color: null },
];
const T = Object.fromEntries(TYPES.map((t) => [t.key, [t.default_start_time, t.default_end_time]]));
// [员工, 周几, 班次]
const PLAN = [
  [3, 1, "mid"], [3, 2, "mid"], [3, 3, "close"], [3, 5, "open"], [3, 6, "open"],
  [1, 0, "open"], [1, 1, "open"], [1, 2, "open"], [1, 4, "mid"], [1, 5, "close"],
  [2, 0, "mid"], [2, 2, "close"], [2, 3, "open"], [2, 4, "open"], [2, 6, "close"],
  [4, 0, "close"], [4, 1, "close"], [4, 3, "mid"], [4, 4, "close"], [4, 6, "mid"],
  [5, 1, "open"], [5, 2, "close"], [5, 4, "close"], [5, 5, "mid"], [5, 0, "mid"],
];
const slotsFor = (wk, base) => PLAN.map(([e, i, k], n) => ({
  id: base + n, date: addDays(wk, i), shift_type: k, start_time: T[k][0], end_time: T[k][1], employee_id: e, note: null, updated_by: null, updated_at: null, mine: e === ME,
}));
const deadline = (wk) => `${addDays(wk, -3)}T12:00:00-08:00`;

function week(wk) {
  const fri = ctl.now === "fri";
  // 哪些周有 schedule_weeks 行、什么状态（周一：本周已发布、下周 / 第 3 周草稿、第 4 周还没建；周五：下周也发布了）
  const status = wk === W1 ? "published" : wk === W2 ? (fri ? "published" : "draft") : wk === W3 ? "draft" : null;
  if (!status) return null;
  const today = fri ? addDays(W1, 5) : addDays(W1, 1);
  // confirmation_state：已发布 ⇒ 没开始就开着（只能换班），开始了 ⇒ started；草稿 ⇒ 开始了 started、过周四中午 past_deadline。
  let open = true, reason = null;
  if (status === "published") { if (today >= wk) { open = false; reason = "started"; } }
  else if (today >= wk) { open = false; reason = "started"; }
  else if (fri && today > addDays(wk, -3)) { open = false; reason = "past_deadline"; }
  // G398（后端 2c 2026-12-02）：没发布、排第 3 周及以后 = 计划周，只读。
  else if (wk >= W3) { open = false; reason = "plan_week"; }
  const base = wk === W1 ? 100 : wk === W2 ? 200 : 300;
  return {
    week_start: wk, week_status: status, person: { employee_id: ME, name: "Nadia" }, deadline: deadline(wk), open, closed_reason: reason,
    shift_types: TYPES, employees: EMPLOYEES, slots: slotsFor(wk, base),
    time_off: wk === W2 ? [{ employee_id: 4, date: addDays(W2, 2), kind: null }] : [],
    my_response: null, my_requests: [], requests_for_me: [],
  };
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}
const raw = (req) => new Promise((r) => { const c = []; req.on("data", (x) => c.push(x)); req.on("end", () => r(Buffer.concat(c))); });

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const buf = await raw(req);
  if (p === "/__ctl") {
    const b = JSON.parse(buf.toString() || "{}");
    if (b.now) ctl.now = b.now;
    if (b.leave) await fetch(`http://127.0.0.1:${UP}/__ctl`, { method: "POST", body: JSON.stringify(b.leave) });
    return send(res, 200, ctl);
  }
  if (p === "/api/schedule/confirmation" && req.method === "GET") {
    const wk = url.searchParams.get("week");
    // 后端 week: str = Query(...)：不带 ⇒ FastAPI 422。
    if (!wk) return send(res, 422, { detail: [{ type: "missing", loc: ["query", "week"], msg: "Field required", input: null }] });
    const w = week(wk);
    return w ? send(res, 200, w) : send(res, 404, { detail: "This week's schedule isn't ready yet." });
  }
  // 计划周写入一律 409（撤回不挡）。
  const wm = /^\/api\/schedule\/confirmation\/(accept|changes)$/.exec(p);
  if (wm && req.method === "POST") {
    const b = JSON.parse(buf.toString() || "{}");
    if ((b.week_start || url.searchParams.get("week")) >= W3) return send(res, 409, { detail: "This week is still a plan and may change, so it can't be confirmed yet." });
  }
  const up = http.request({ host: "127.0.0.1", port: UP, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${UP}` } }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on("error", () => send(res, 502, { detail: "upstream mock down" }));
  up.end(buf);
}).listen(PORT, () => console.log("msp mock on " + PORT));
