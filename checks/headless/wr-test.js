// 检查 Settings › Human Resource › Working Record：Relay 和开团分色、合计 relay only、Role / Tour 筛选（Annie 2026-12-28「动手」，
// preview https://claude.ai/artifact/CZ1kw4dZMdUSPzFYNs5wEf 第 6 版）。只连本机 mock。SHOTS_DIR=… 时顺手存截图。
const { spawn } = require("child_process");
const path = require("path");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9333;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  → ${detail}` : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ctl(body) {
  await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(body) });
}

let ws;
let msgId = 0;
const pending = new Map();
function cdp(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expr) {
  const r = await cdp("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function waitFor(expr, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      if (await evaluate(`return !!(${expr});`)) return true;
    } catch {}
    await sleep(150);
  }
  return false;
}
async function goto(url) {
  await cdp("Page.navigate", { url });
  await sleep(300);
}
const laToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const add = (ymd, n) => new Date(Date.parse(ymd) + n * 864e5).toISOString().slice(0, 10);
const TODAY = laToday();
/** 上一周的周日到周六（整周都过了，数据齐）。 */
const W = Array.from({ length: 7 }, (_, i) => add(TODAY, i - 7 - new Date(TODAY).getUTCDay()));
const q = (s) => `document.querySelector(${JSON.stringify(s)})`;
const click = (s) => evaluate(`${q(s)}.click();`);
const cards = () => evaluate(`return [...document.querySelectorAll('[data-wr-section] [data-wr-cell], [data-wr-month] [data-wr-cell]')].flatMap((c) => [...c.querySelectorAll('[data-wr-job]')].map((j) => { const b = j.querySelector('b'), s = getComputedStyle(j); return { cell: c.dataset.wrCell, role: b.textContent.replace('📷', ''), title: j.textContent.slice(b.textContent.length).split(' · ')[0], cam: !!j.querySelector('[data-wr-cam]'), bg: s.backgroundColor, bd: s.borderTopStyle + ' ' + s.borderTopColor, fg: getComputedStyle(b).color }; }));`);
const isRelay = (c) => c.role.startsWith("Relay");
const KIND = { Relay: isRelay, "Tour guide": (c) => c.role === "Guide", "Bus driver": (c) => c.role === "Driver", "Driver & Guide": (c) => c.role === "Driver & Guide" };
const key = (list) => list.map((c) => `${c.cell} ${c.role} ${c.title}`).join(";");
const people = (list) => new Set(list.map((c) => c.cell.split("|")[0])).size;
async function pick(which, label) {
  await click(`[data-wr-filter-${which}]`);
  await waitFor(q("[role=option]"));
  const options = await evaluate("return [...document.querySelectorAll('[role=option]')].map((o) => o.textContent.trim());");
  if (label) await evaluate(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.trim() === ${JSON.stringify(label)}).click();`);
  else await click(`[data-wr-filter-${which}]`);
  await sleep(200);
  return options;
}
/** 筛选后：卡片正好是没筛时符合的那些、标题人数和行数对、每天的 📷 还在、提示写对。 */
async function filtered(all, role, tour) {
  const want = all.filter((c) => (!role || KIND[role](c)) && (!tour || (!isRelay(c) && c.title === tour)));
  const got = await cards();
  const dom = await evaluate("return { heads: [...document.querySelectorAll('[data-wr-section] h3')].reduce((n, h) => n + Number(h.textContent.split('— ')[1]), 0), rows: document.querySelectorAll('[data-wr-row]').length, note: document.querySelector('[data-wr-filter-note]')?.textContent, exp: document.querySelector('[data-wr-export-note]')?.textContent };");
  const camDays = new Set(got.map((c) => c.cell)).size;
  const label = [role, tour].filter(Boolean).join(" · ");
  const ok = want.length > 0 && want.length < all.length && key(got) === key(want) && dom.heads === people(want) && dom.rows === people(want)
    && got.filter((c) => c.cam).length === camDays && dom.note === `Filtered: ${label}. Everything else is hidden. Clear` && dom.exp === "exports everyone";
  return [ok, JSON.stringify({ want: want.length, got: got.length, dom })];
}
async function openWeek(theme = "day") {
  await goto(`${APP}/settings/hr?theme=${theme}`);
  await waitFor(q('[data-hr-tab="record"]'), 90000);
  await sleep(500);
  await click('[data-hr-tab="record"]');
  await waitFor(q("[data-wr-row]"));
  await click("[data-wr-prev]");
  await waitFor(q(`[data-wr-cell="101|${W[0]}"] [data-wr-job]`));
  await sleep(300);
}
const narrow = () => evaluate("return document.documentElement.scrollWidth <= innerWidth;");
const SHOTS = process.env.SHOTS_DIR;
async function shot(name) {
  if (!SHOTS) return;
  const { data } = await cdp("Page.captureScreenshot", { format: "png" });
  require("fs").mkdirSync(SHOTS, { recursive: true });
  require("fs").writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

async function run() {
  await ctl({ superadmin: true });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1.5, mobile: false });
  await openWeek();
  const all = await cards();
  const at = (id, day, role) => all.find((c) => c.cell === `${id}|${W[day]}` && c.role === role);

  // ── Relay 和开团分色 ──
  const relay = at(101, 0, "Relay driver"), tour = at(102, 3, "Driver"), asst = at(105, 1, "Relay assistant · not paid");
  check("开 Relay：粉底 #fbcfe8、深粉字 #9d174d、写 Relay driver", relay?.bg === "rgb(251, 207, 232)" && relay.fg === "rgb(157, 23, 77)", JSON.stringify(relay));
  check("开团照旧：蓝底 #dbeafe、写 Driver", tour?.bg === "rgb(219, 234, 254)" && tour.fg === "rgb(29, 78, 216)", JSON.stringify(tour));
  check("Relay assistant：不填底、粉边框 #db2777、写 not paid", asst?.bg === "rgba(0, 0, 0, 0)" && asst.bd === "solid rgb(219, 39, 119)", JSON.stringify(asst));
  const both = all.filter((c) => c.cell === `102|${W[0]}`);
  check("一天又开团又跑 Relay：两张卡各用各的颜色", both.length === 2 && both[0].role === "Driver" && both[1].role === "Relay driver" && both[0].bg !== both[1].bg, JSON.stringify(both));
  const nc = at(101, 5, "Relay driver");
  check("没点 Completed 的 Relay：粉底 + 橙虚线", nc?.bg === relay?.bg && nc?.bd === "dashed rgb(180, 83, 9)", JSON.stringify(nc));

  // ── 筛选 ──
  check("没筛：没有 Filtered 提示、没有 exports everyone", await evaluate(`return !${q("[data-wr-filter-note]")} && !${q("[data-wr-export-note]")} && ${q("[data-wr-filter-work]")}.textContent.includes('Role: All') && ${q("[data-wr-filter-tour]")}.textContent.includes('Tour: All');`));
  await shot("week-desk");
  const roles = await pick("work");
  check("Role 选项：All / Relay / Tour guide / Bus driver / Driver & Guide", roles.join("|") === "All|Relay|Tour guide|Bus driver|Driver & Guide", roles.join("|"));
  const tours = await pick("tour");
  const wantTours = [...new Set(all.filter((c) => !isRelay(c)).map((c) => c.title))].sort((a, b) => a.localeCompare(b));
  check("Tour 选项 = 这周实际有的团，没有 Hotel pickups", tours.join("|") === ["All", ...wantTours].join("|") && !tours.some((t) => t.includes("Hotel pickups")), tours.join("|"));
  for (const role of Object.keys(KIND)) {
    await pick("work", role);
    check(`只选 Role = ${role}`, ...(await filtered(all, role, "")));
    if (role === "Relay") await shot("role-relay-desk");
  }
  check("四类 Role 加起来 = 全部卡片，没有重复", Object.values(KIND).reduce((n, f) => n + all.filter(f).length, 0) === all.length);
  await pick("work", "All");
  await pick("tour", "South Rim");
  check("只选 Tour = South Rim", ...(await filtered(all, "", "South Rim")));
  await pick("work", "Bus driver");
  check("Bus driver + South Rim：两个都要符合", ...(await filtered(all, "Bus driver", "South Rim")));
  await shot("both-desk");
  await click("[data-wr-prev]");
  await waitFor(q(`[data-wr-cell="102|${add(W[0], -7)}"] [data-wr-job]`));
  check("换到前一周，筛选还在", await evaluate(`return ${q("[data-wr-filter-note]")}.textContent.includes('Bus driver · South Rim');`) && (await cards()).every((c) => c.role === "Driver" && c.title === "South Rim"));
  await click("[data-wr-next]");
  await waitFor(q(`[data-wr-cell="102|${W[0]}"] [data-wr-job]`));
  await click('[data-wr-span="month"]');
  await waitFor("document.querySelectorAll('[data-wr-section] tbody[data-wr-week]').length >= 4");
  const month = await cards();
  check("换到整月，筛选还在", month.length > 0 && month.every((c) => c.role === "Driver" && c.title === "South Rim"), key(month));

  // Export：筛选开着也导全部人。
  await evaluate("window.__csv = null; const o = URL.createObjectURL; URL.createObjectURL = (b) => { b.text().then((t) => (window.__csv = t)); return o.call(URL, b); };");
  await click("[data-wr-export]");
  await waitFor("window.__csv");
  const csv = await evaluate("return window.__csv;");
  check("筛选开着时 Export 仍是全部人、含 Relay", ["Aaron", "Ben", "Carlos", "Amy", "Cindy"].every((n) => csv.includes(`ZZ Test ${n}`)) && csv.includes("Hotel pickups"), csv.slice(0, 300));

  // 个人月历：不筛，合计有 relay only。
  await click('[data-wr-name="101"]');
  await waitFor(q("[data-wr-totals]"));
  await sleep(300);
  const mf = `${W[0].slice(0, 8)}01`, [y, mo] = mf.split("-").map(Number);
  const mt = `${W[0].slice(0, 8)}${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, "0")}`;
  const person = async (id) => (await (await fetch(`${MOCK}/api/field-calendar?hr_id=${id}&from=${mf}&to=${mt}`)).json()).days;
  const p101 = await person(101);
  const driver = p101.filter((d) => d.role === "driver").length, relayOnly = p101.filter((d) => d.role === "driver" && d.runs.every((r) => r.shift.startsWith("relay"))).length;
  const totals = () => evaluate(`return [...${q("[data-wr-totals]")}.querySelectorAll('tr')].map((r) => r.textContent);`);
  const t101 = await totals();
  check("合计：Days as Driver 总数照旧，下面小字写几天 relay only", relayOnly > 0 && relayOnly < driver && t101.includes(`Days as Driver${relayOnly} of these: relay only${driver}`), t101.join(" / "));
  const mine = await cards();
  check("个人月历不跟着筛，写明 full month and totals", mine.some(isRelay) && mine.length === p101.flatMap((d) => d.runs).length && await evaluate(`return !${q("[data-wr-filter]")} && ${q("[data-wr-filter-note]")}.textContent === 'This is the full month and totals. The filter is not used here.';`));
  await shot("person-desk");
  await click("[data-wr-back]");
  await waitFor(q('[data-wr-name="102"]'));
  check("回到总表，筛选还在", await evaluate(`return ${q("[data-wr-filter-note]")}.textContent.includes('Bus driver · South Rim');`));
  await click('[data-wr-name="102"]');
  await waitFor(q("[data-wr-totals]"));
  await sleep(300);
  check("没有只跑 Relay 的日子 ⇒ 不出 relay only 小字（同一天又开团又跑 Relay 不算）", (await person(102)).some((d) => d.runs.some((r) => r.shift === "relay")) && !(await totals()).join("").includes("relay only"), (await totals()).join(" / "));

  // 没有结果、Clear。
  await openWeek();
  await pick("work", "Relay");
  await pick("tour", "South Rim");
  check("Relay + 某个团：一句说明、没有空表", await evaluate(`return ${q("[data-wr-filter-empty]")}?.textContent === 'No matches. Relay is not part of a tour: set Tour to All to see relay.' && !${q("[data-wr-section]")};`));
  await pick("work", "Driver & Guide");
  await pick("tour", "Lower Antelope");
  check("别的没有结果：No matches in this period.", await evaluate(`return ${q("[data-wr-filter-empty]")}?.textContent === 'No matches in this period.';`));
  await click("[data-wr-filter-clear]");
  await sleep(200);
  check("Clear：回到没筛时一模一样，两个下拉都回 All", key(await cards()) === key(all) && await evaluate(`return !${q("[data-wr-filter-note]")} && ${q("[data-wr-filter-work]")}.textContent.includes('Role: All') && ${q("[data-wr-filter-tour]")}.textContent.includes('Tour: All');`));

  // 快照弹窗：Relay 那趟有标签；只跑 Relay 的日子卡头写 Relay driver。
  await click(`[data-wr-cam="102|${W[0]}"]`);
  await waitFor("document.querySelector('[data-wr-snapshot]')?.textContent.includes('Excalibur')");
  const snap = await evaluate(`return ${q("[data-wr-snapshot]")}.textContent;`);
  check("快照：又开团又跑 Relay ⇒ 卡头 Driver，Relay 那行带 Relay driver", / Driver ·|^Driver ·|[a-z]Driver ·/.test(snap) && !snap.includes("Relay driver ·") && snap.includes("1st round · Relay driver"), snap.slice(0, 300));
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));");
  await waitFor(`!${q("[data-wr-snapshot]")}`);
  await click(`[data-wr-cam="101|${W[0]}"]`);
  await waitFor("document.querySelector('[data-wr-snapshot]')?.textContent.includes('Excalibur')");
  check("快照：只跑 Relay ⇒ 卡头 Relay driver", await evaluate(`return ${q("[data-wr-snapshot]")}.textContent.includes('Relay driver ·');`));
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));");
  check("How to use 写了颜色和 Role / Tour", await evaluate("return document.body.textContent.includes('Use Role and Tour to show only one role or one tour;') && document.body.textContent.includes('Pink with Relay driver means driving a Morning Relay;');"));

  // 全深色：relay 和开团仍分得开。
  await openWeek("night");
  const night = await cards();
  const nr = night.find((c) => c.role === "Relay driver"), nt = night.find((c) => c.role === "Driver");
  check("全深色：Relay 和开团底色不同、字是浅色", nr.bg !== nt.bg && nr.fg === "rgb(251, 207, 232)" && nr.bg !== "rgb(251, 207, 232)", JSON.stringify([nr, nt]));

  // 手机 390。
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await openWeek();
  const wide = [await narrow()];
  await shot("week-phone");
  await pick("work", "Bus driver");
  await pick("tour", "South Rim");
  wide.push(await narrow());
  await shot("both-phone");
  check("手机 390：筛选跟电脑一样", ...(await filtered(all, "Bus driver", "South Rim")));
  check("手机 390：两个下拉并排、都在屏幕里", await evaluate(`const a = ${q("[data-wr-filter-work]")}.getBoundingClientRect(), b = ${q("[data-wr-filter-tour]")}.getBoundingClientRect(); return Math.abs(a.top - b.top) < 2 && a.right <= b.left && b.right <= innerWidth;`));
  await click('[data-wr-name="102"]');
  await waitFor(q("[data-wr-totals]"));
  await sleep(300);
  wide.push(await narrow());
  check("手机 390：没筛、筛了、个人月历整页都不横晃", wide.every(Boolean), wide.join());
  await cdp("Emulation.clearDeviceMetricsOverride");
}

async function main() {
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, process.env.CHROME_PROFILE || "chrome-profile")}`, "--window-size=1600,1000", "about:blank"]);
  let targets;
  for (let i = 0; i < 50; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      if (targets.find((t) => t.type === "page")) break;
    } catch {}
    await sleep(200);
  }
  const page = targets.find((t) => t.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    }
  };
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  try {
    await run();
  } finally {
    ws.close();
    chrome.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
