// G477 DOR → Lunch（preview v1.3，Annie 12-24 Q1 A / Q2 A / Q3 C / Q4 A）：总表、每车一行、详情 Guest meals + Staff meals、
// Confirm（body 只有 name / role / meal、400 原话红字）、加 / 减人 / 选口味、离开要问、红格照后端 mismatch、Unresolved 数、Show more、只读、手机。
// 前提：mock（dorlunch-mock.js）在 8799，next dev 在 3198。SHOT_DIR=目录 ⇒ 存截图。
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const { SELECT_HELPERS } = require("./select-menu-helper");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9333;
const SHOT_DIR = process.env.SHOT_DIR || "";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  → ${detail}` : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ctl(body) { await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(body) }); }
async function mockLog() { return (await fetch(`${MOCK}/__log`)).json(); }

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
    try { if (await evaluate(`return !!(${expr});`)) return true; } catch {}
    await sleep(150);
  }
  return false;
}
async function shot(name, desktop = false) {
  if (!SHOT_DIR) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  // 桌面版外框是固定高的滚动区：截图前把窗口拉高，截完复原。
  if (desktop) { await cdp("Emulation.setDeviceMetricsOverride", { width: 1500, height: 2000, deviceScaleFactor: 1, mobile: false }); await sleep(600); }
  const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: !desktop });
  if (desktop) await cdp("Emulation.clearDeviceMetricsOverride");
  fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(data, "base64"));
}

const HELPERS = `
window.$q = (s, r=document) => r.querySelector(s);
window.$qa = (s, r=document) => [...r.querySelectorAll(s)];
window.$vis = (el) => !!el && el.offsetParent !== null;
window.$bus = (k) => document.querySelector('[data-lunch-bus="' + k + '"]');
window.$det = (k) => document.querySelector('[data-lunch-detail$="|' + k + '"]');
window.$setValue = (el, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
window.$confirms = []; window.confirm = (m) => { window.$confirms.push(m); return false; };
`;
async function openLunch() {
  await cdp("Page.navigate", { url: `${APP}/daily-report` });
  await waitFor("document.querySelector('[data-count-type=lunch]')", 30000);
  await evaluate(HELPERS);
  await evaluate("document.querySelector('[data-count-type=lunch]').click();");
  return waitFor("document.querySelector('[data-lunch-summary]')");
}
async function toggle(k) { await evaluate(`$bus(${JSON.stringify(k)}).querySelector('[data-bus-details]').click();`); }
const text = (sel) => evaluate(`const e = ${sel}; return e ? e.textContent.replace(/\\s+/g,' ').trim() : null;`);

async function run() {
  // ── 总表 ──
  await ctl({ reset: true });
  check("Lunch count opens the Lunch summary table", await openLunch());
  const heads = await evaluate("return $qa('[data-lunch-summary=desktop] thead th').map(t=>t.textContent.trim());");
  check("columns: Tour date / Tour / Unresolved / Lunch check", JSON.stringify(heads) === JSON.stringify(["Tour date", "Tour", "Unresolved", "Lunch check"]), JSON.stringify(heads));
  const groups = await evaluate("return $qa('[data-lunch-group]').map(e=>e.dataset.lunchGroup);");
  const dates = groups.map((g) => g.split("|")[0]);
  check("one row per tour date × tour, newest date first", groups.length === 4 && dates.every((d, i) => i === 0 || dates[i - 1] >= d), JSON.stringify(groups));
  const log0 = await mockLog();
  check("data comes from GET lunch-range", log0.some((e) => e.path === "/api/operation-reports/lunch-range"));
  const b1 = await text("$bus('42|A')");
  check("Bus 1 line: Guests · Final · Staff 2 (V, B) · Receipt · Matched · Open", /Bus 1/.test(b1) && /Guests 14 · Final 14/.test(b1) && /Staff 2 \(V, B\)/.test(b1) && /Receipt 16/.test(b1) && /Matched/.test(b1) && /Open/.test(b1), b1);
  const b2 = await text("$bus('42|B')");
  check("Bus 2 line: Differences, receipt number red", /Differences/.test(b2) && await evaluate("const b=$bus('42|B').querySelector('[data-bus-receipt] b'); return !!b && getComputedStyle(b).color==='rgb(248, 113, 113)';"), b2);
  const pa = await text("$bus('43|A')");
  check("no-record bus: Staff 2 (meal not picked) in amber, Not confirmed, grey status Not confirmed", /Staff 2 \(meal not picked\)/.test(pa) && /Not confirmed.*No receipt.*Not confirmed/.test(pa)
    && await evaluate("return getComputedStyle($bus('43|A').querySelector('[data-meal-not-picked]')).color==='rgb(251, 191, 36)' && getComputedStyle($bus('43|A').querySelector('[data-status-tag]')).color===getComputedStyle($bus('43|A').querySelector('[data-bus-receipt]')).color;"), pa);
  check("bus with nobody on Dispatch: Staff —", /Staff —/.test(await text("$bus('43|B')")));
  check("past bus not confirmed: Staff 1 (meal not picked)", /Staff 1 \(meal not picked\)/.test(await text("$bus('44|')")));
  check("names shown as text (markup escaped)", await evaluate("const g=$q('[data-lunch-group]'); return g.textContent.includes('ZZ Test Maria <b>Lopez</b>') && !$qa('b', g).some(b=>b.textContent==='Lopez');"));
  // ── Unresolved 数（Q3 C：今天没记录的车不算）──
  const un = await evaluate("return $qa('[data-group-unresolved]').map(e=>e.textContent.trim());");
  check("row unresolved: GCSouth 2, Page today 0 (no record), BZ 1, resolved Page 0", JSON.stringify(un) === JSON.stringify(["2", "0", "1", "0"]), JSON.stringify(un));
  check("heading uses backend counts: 3 unresolved · 1 with differences", /Lunch by tour date · 3 unresolved · 1 with differences/.test(await text("$q('[data-summary-heading]')")), await text("$q('[data-summary-heading]')"));
  const tourOpts = await evaluate("return (await $selOptions($q('[aria-label=\"Tour filter\"]'))).map(o=>o.label);");
  check("Tour dropdown: All tours · 3, GCSouth · 2, BZ · 1", tourOpts[0] === "All tours · 3" && tourOpts.includes("ZZ Test GCSouth · 2") && tourOpts.includes("ZZ Test BZ · 1"), JSON.stringify(tourOpts));
  check("search placeholder: Search bus, guide or driver", await evaluate("return !!$q('input[placeholder=\"Search bus, guide or driver\"]');"));
  await evaluate("[...document.querySelectorAll('[aria-label=\"Status filter\"] button')].find(b=>b.textContent==='Unresolved').click();");
  await sleep(800);
  const log1 = await mockLog();
  check("Unresolved filter asks status=open,in_progress", log1.some((e) => e.path.endsWith("lunch-range") && /status=open%2Cin_progress/.test(e.query)), JSON.stringify(log1.filter((e) => e.path.endsWith("lunch-range")).map((e) => e.query)));
  // 后端 b0307fb7：带 status 筛选时没有报告行的车（今天 Page A / B）不出；Resolved 的那组也不见了。
  check("Unresolved: resolved bus and today's no-record buses left out (backend b0307fb7)", await waitFor("$qa('[data-lunch-group]').length===2 && !$bus('43|B') && !$bus('43|A') && $bus('42|A') && $bus('44|')"));
  await evaluate("[...document.querySelectorAll('[aria-label=\"Status filter\"] button')].find(b=>b.textContent==='All').click();");
  await waitFor("$bus('43|B')");
  await evaluate(HELPERS);

  // ── 详情：红格照后端 mismatch ──
  await toggle("42|B");
  check("Bus 2 details expand in place (report card with v1.3 lunch panel)", await waitFor("$q('[data-lunch-panel=v13] [data-lunch-row=receipt]')"));
  const rowIds = await evaluate("return $qa('[data-lunch-panel=v13] [data-lunch-table] tr[data-lunch-row]').map(r=>r.dataset.lunchRow);");
  check("guest table rows: Bus Manifest / Final / + Staff meals / Should be on receipt / Receipt / Ordered", JSON.stringify(rowIds) === JSON.stringify(["bus-manifest", "final", "staff", "expected", "receipt", "ordered"]), JSON.stringify(rowIds));
  const cells = (row) => evaluate(`return $qa('[data-lunch-panel=v13] tr[data-lunch-row=${row}] td[data-col]').map(t=>t.textContent.trim()+(t.hasAttribute('data-bad')?'!':''));`);
  check("+ Staff meals = 1 / 1 / 0 1 0", JSON.stringify(await cells("staff")) === JSON.stringify(["1", "1", "0", "1", "0"]), JSON.stringify(await cells("staff")));
  check("Should be on receipt = backend expected 12 / 12 / 5 3 4", JSON.stringify(await cells("expected")) === JSON.stringify(["12", "12", "5", "3", "4"]), JSON.stringify(await cells("expected")));
  check("Receipt red only where backend mismatch / total_delta (Veggie, Total)", JSON.stringify(await cells("receipt")) === JSON.stringify(["—", "13!", "5", "4!", "4"]), JSON.stringify(await cells("receipt")));
  check("Final confirmed stamp: Staff · by · time", /Staff · ZZ Test Annie/.test(await text("$q('[data-lunch-panel=v13] tr[data-lunch-row=final]')")));
  check("Ordered (For reference) says guests only (Q4 A)", /guests only/.test(await text("$q('[data-lunch-panel=v13] tr[data-lunch-row=ordered]')")));
  check("Outcome box: Veggie should be 3, receipt 4; total should be 12, receipt 13", /Veggie: should be 3, receipt 4; total: should be 12, receipt 13/.test(await text("$q('[data-outcome-warn]')")), await text("$q('[data-outcome-warn]')"));
  check("Confirm again on a confirmed bus; staff row Driver/guide · Veggie", await text("$q('[data-lunch-panel=v13] [data-lunch-confirm]')") === "Confirm again" && /ZZ Test Tom Reed\s*Driver\/guide/.test(await text("$q('[data-lunch-panel=v13] [data-staff-table]')")));
  await toggle("42|B");

  // 后端 b0307fb7：详情 lunch.no_show_changed ⇒ 从报告卡打开也出「No show changed…Confirm again」提示（lunch-range 那边是 false）
  const NS_HINT = "No show changed after this was confirmed. Check the counts and click Confirm again.";
  const nsHint = (k) => evaluate(`const d = $det(${JSON.stringify(k)}); return d ? $qa('[data-lunch-hint]', d).some(h => h.textContent.trim() === ${JSON.stringify(NS_HINT)}) : null;`);
  for (const [flag, want, label] of [[true, true, "detail no_show_changed true: confirm-again hint shows on the report card"], [false, false, "detail no_show_changed false: no hint"], [undefined, false, "detail without no_show_changed: no hint"]]) {
    await ctl(flag === undefined ? { detailNs: null } : { detailNs: flag });
    await openLunch();
    await evaluate(HELPERS);
    await toggle("42|A");
    const ready = await waitFor("$det('42|A') && $det('42|A').querySelector('[data-staff-meals]')");
    const got = await nsHint("42|A");
    check(label, ready && got === want, String(got));
  }
  await ctl({ detailNs: null });
  await openLunch();
  await evaluate(HELPERS);
  await evaluate("[...document.querySelectorAll('[aria-label=\"Status filter\"] button')].find(b=>b.textContent==='All').click();");
  await waitFor("$bus('43|B')");

  // Resolved 的车：展开的报告卡带 Result 行（原 dor 套 #128，Lunch 总表改从 lunch-range 取后搬来）
  await evaluate("$q('[data-lunch-bus=\"43|A\"]', $qa('[data-lunch-group]').find(g => g.dataset.lunchGroup.endsWith('|43') && !g.textContent.includes('Not confirmed'))).querySelector('[data-bus-details]').click();");
  check("resolved bus card: Result: <Outcome> · ZZ Test Staff, <date>", await waitFor("$qa('[data-report-result]').some(r => r.textContent.startsWith('Result: ZZ Restaurant charged 2 extra turkey, refund asked · ZZ Test Staff, '))"), await text("$q('[data-report-result]')"));
  await evaluate("$qa('[data-bus-details]').filter(b => b.textContent === 'Hide details').forEach(b => b.click());");

  // ── 没记录的车：默认人、选口味、加 / 减人、离开要问、Confirm body ──
  await toggle("43|A");
  check("no-record bus details: 2 default staff, meal 'Pick a meal'", await waitFor("$det('43|A') && $qa('[data-staff-row]', $det('43|A')).length===2")
    && await evaluate("return $qa('[data-staff-meal]', $det('43|A')).every(b=>b.textContent.includes('Pick a meal'));"));
  check("roles from Dispatch: Tour guide, Driver", /Tour guide.*Driver/.test(await text("$det('43|A').querySelector('[data-staff-table]')")));
  check("Final row says not confirmed yet, or click Confirm below", /Not confirmed yet\. The guide can confirm on the guide page, or click Confirm below\./.test(await text("$det('43|A').querySelector('[data-lunch-row=final]')")));
  const colors = await evaluate("const d=$det('43|A'); return [getComputedStyle(d.querySelector('[data-lunch-confirm]')).backgroundColor, getComputedStyle(d.querySelector('[data-staff-add]')).backgroundColor, d.querySelector('[data-lunch-confirm]').textContent.trim()];");
  check("Confirm is blue #3b82f6, + Add staff meal grey-green #6b8e74", colors[0] === "rgb(59, 130, 246)" && colors[1] === "rgb(107, 142, 116)" && colors[2] === "Confirm", JSON.stringify(colors));
  await shot("desktop-detail-no-record.png", true);
  await evaluate("const s=$qa('[data-staff-meal]', $det('43|A'))[0]; await $sel(s, 'turkey');");
  check("picking a meal is staged: Not saved yet, nothing POSTed", await waitFor("$det('43|A').querySelector('[data-staff-unsaved]')") && !(await mockLog()).some((e) => e.path.endsWith("/confirm")));
  await evaluate("const a=document.createElement('a'); a.href='/dashboard'; a.textContent='x'; document.body.appendChild(a); a.click();");
  check("unsaved staff meals: leaving the page asks first", await waitFor("window.$confirms.some(m=>/staff meals you changed are not saved/.test(m))") && await evaluate("return location.pathname==='/daily-report';"), await evaluate("return JSON.stringify(window.$confirms)"));
  await evaluate("$qa('[data-staff-remove]', $det('43|A'))[1].click();");
  check("Remove takes the person off the page", await waitFor("$qa('[data-staff-row]', $det('43|A')).length===1"));
  await evaluate("$det('43|A').querySelector('[data-staff-add]').click();");
  await waitFor("$det('43|A').querySelector('[data-staff-name]')");
  await evaluate("$setValue($det('43|A').querySelector('[data-staff-name]'), '  ZZ Test Helper '); const s=$qa('[data-staff-meal]', $det('43|A'))[1]; await $sel(s, 'beef');");
  check("+ Add staff meal adds a typed-name row with role Other", /Other/.test(await text("$det('43|A').querySelector('[data-staff-table]')")));
  await evaluate("$det('43|A').querySelector('[data-lunch-confirm]').click();");
  await sleep(1200);
  const posts = (await mockLog()).filter((e) => e.path.endsWith("/lunch-day/confirm"));
  const body = posts[0]?.body;
  check("Confirm POSTs {date, manifest_id, bus_key, staff}", posts.length === 1 && body && Object.keys(body).sort().join() === "bus_key,date,manifest_id,staff" && body.manifest_id === 43 && body.bus_key === "A", JSON.stringify(body));
  check("staff = [{name, role, meal}] with the picked meals, trimmed names", body && JSON.stringify(body.staff) === JSON.stringify([{ name: "ZZ Test Sara Kim", role: "guide", meal: "turkey" }, { name: "ZZ Test Helper", role: "other", meal: "beef" }]), JSON.stringify(body?.staff));
  check("each staff entry has exactly name, role, meal (no hr_id)", body && body.staff.every((q) => Object.keys(q).sort().join() === "meal,name,role"));
  check("after Confirm: green Confirmed stays, list line shows Final and Staff 2 (T, B)", await waitFor("$det('43|A') && $det('43|A').querySelector('[data-lunch-confirmed]')")
    && await evaluate("return getComputedStyle($det('43|A').querySelector('[data-lunch-confirmed]')).color==='rgb(74, 222, 128)';")
    && await waitFor("/Final 22/.test($bus('43|A').textContent) && /Staff 2 \\(T, B\\)/.test($bus('43|A').textContent)"), await text("$bus('43|A')"));
  check("after Confirm the bus opens its report card (record made by the backend)", await waitFor("$det('43|A') && $det('43|A').querySelector('[data-lunch-panel=v13]')"));
  await toggle("43|A");

  // ── 400 原话红字 + 没人提示 ──
  await ctl({ confirmFail: "Nobody on this bus has lunch." });
  await toggle("43|B");
  check("nobody on Dispatch: yellow hint", await waitFor("$det('43|B') && /No driver or guide on Dispatch for this bus\\. Add a staff meal if someone eats\\./.test($det('43|B').textContent)"));
  await evaluate("$det('43|B').querySelector('[data-lunch-confirm]').click();");
  check("400 detail shown exactly, in red", await waitFor("$det('43|B').querySelector('[data-lunch-confirm-error]')")
    && (await text("$det('43|B').querySelector('[data-lunch-confirm-error]')")) === "Not confirmed: Nobody on this bus has lunch."
    && await evaluate("return getComputedStyle($det('43|B').querySelector('[data-lunch-confirm-error]')).color==='rgb(248, 113, 113)';"));
  await ctl({ confirmFail: false });
  await toggle("43|B");
  await toggle("42|A");
  check("Bus 1 details load (matched: no red cells)", await waitFor("$det('42|A') && $det('42|A').querySelector('[data-lunch-row=receipt]')") && await evaluate("return !$det('42|A').querySelector('[data-bad]');"), await evaluate("return (document.querySelector('[data-lunch-expand]')||{}).textContent"));
  await sleep(500);
  await shot("desktop-summary.png", true);
  await toggle("42|A");

  // ── Show more ──
  await ctl({ reset: true, many: true });
  await openLunch();
  check("20 groups first, Show more below", await waitFor("$qa('[data-lunch-group]').length===20 && $q('[data-lunch-more]')"));
  await evaluate("$q('[data-lunch-more]').click();");
  check("Show more loads the rest (29)", await waitFor("$qa('[data-lunch-group]').length===29 && !$q('[data-lunch-more]')"));

  // ── 只读（没有 report.edit）──
  await ctl({ reset: true, staff: true });
  await openLunch();
  await toggle("43|A");
  check("without report.edit: no Confirm, no meal dropdown, no Remove / Add", await waitFor("$det('43|A') && $det('43|A').querySelector('[data-staff-meals]')")
    && await evaluate("const d=$det('43|A'); return !d.querySelector('[data-lunch-confirm]') && !d.querySelector('[data-staff-meal]') && !d.querySelector('[data-staff-remove]') && !d.querySelector('[data-staff-add]') && /Not picked/.test(d.textContent);"));

  // ── 手机 ──
  await ctl({ reset: true });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await openLunch();
  check("phone: one card per tour date × tour", await waitFor("$q('[data-lunch-summary=phone]') && $qa('[data-lunch-group]').length===4"));
  check("phone card head: date · tour + N unresolved", /· ZZ Test GCSouth\s*2 unresolved/.test(await text("$q('[data-lunch-group]')")), await text("$q('[data-lunch-group]')"));
  check("phone: no horizontal page scroll", await evaluate("return document.documentElement.scrollWidth <= 390;"), String(await evaluate("return document.documentElement.scrollWidth")));
  await shot("phone-summary.png");
  await toggle("43|A");
  check("phone detail: staff one per line with 'Pick', Total column hidden", await waitFor("$det('43|A') && $qa('li[data-staff-row]', $det('43|A')).length===2")
    && await evaluate("const d=$det('43|A'); return $qa('[data-staff-meal]', d).every(b=>b.textContent.includes('Pick')) && !$vis(d.querySelector('th:nth-child(3)'));"));
  check("phone detail: Remove sits behind ⋯, Confirm and + Add on one line", await evaluate("const d=$det('43|A'); const r=$qa('[data-staff-remove]', d).filter($vis); const c=d.querySelector('[data-lunch-confirm]').getBoundingClientRect(); const a=d.querySelector('[data-staff-add]').getBoundingClientRect(); return r.length===0 && $qa('[data-phone-more]', d).length===2 && Math.abs(c.top-a.top)<6 && a.textContent!=='' ;"));
  check("phone detail: still no horizontal page scroll", await evaluate("return document.documentElement.scrollWidth <= 390;"));
  check("phone detail: guest table fits (Pax T V B all visible, note wraps)", await evaluate("const t=$det('43|A').querySelector('[data-lunch-table]'); return t.scrollWidth <= t.parentElement.clientWidth + 1;"),
    String(await evaluate("const t=$det('43|A').querySelector('[data-lunch-table]'); return t.scrollWidth + '/' + t.parentElement.clientWidth;")));
  await shot("phone-detail.png");
}

async function main() {
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(__dirname, process.env.CHROME_PROFILE || "chrome-profile-dorlunch")}`, "--window-size=1500,1000", "about:blank"]);
  let targets;
  for (let i = 0; i < 50; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (targets.find((t) => t.type === "page")) break; } catch {}
    await sleep(200);
  }
  const page = targets.find((t) => t.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
  };
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: SELECT_HELPERS });
  await cdp("Runtime.enable");
  try { await run(); } catch (e) { check("suite ran to the end", false, e.message); } finally { ws.close(); chrome.kill(); }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}
main();
