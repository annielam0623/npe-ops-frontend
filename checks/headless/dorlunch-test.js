// G477 DOR → Lunch（preview v1.3，Annie 12-24 Q1 A / Q2 A / Q3 C / Q4 A；v1.4 两块单独，后端 9d594e93）：总表（明天的车在最上）、每车一行（Staff count · Guide count）、
// 详情 Staff count / Guide count 两块并排 + Receipt check、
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
async function shot(name, desktop = false, height = 2000) {
  if (!SHOT_DIR) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  // 桌面版外框是固定高的滚动区：截图前把窗口拉高，截完复原。
  if (desktop) { await cdp("Emulation.setDeviceMetricsOverride", { width: 1500, height, deviceScaleFactor: 1, mobile: false }); await sleep(600); }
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

const LAD = (d) => d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const TODAY = LAD(new Date());
const dayOff = (n) => { const d = new Date(`${TODAY}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const TOMORROW = dayOff(1);
const RED = "rgb(248, 113, 113)";
const allFilter = async () => { await evaluate("[...document.querySelectorAll('[aria-label=\"Status filter\"] button')].find(b=>b.textContent==='All').click();"); };
/** 某一天那组里的车（同一个 manifest|bus_key 在几天都有时用）。 */
const busOn = (date, k) => `$q('[data-lunch-bus="${k}"]', $qa('[data-lunch-group]').find(g => g.dataset.lunchGroup.startsWith('${date}|') && g.querySelector('[data-lunch-bus="${k}"]')))`;
async function toggleOn(date, k) { await evaluate(`${busOn(date, k)}.querySelector('[data-bus-details]').click();`); }
const detOn = (date, k) => `document.querySelector('[data-lunch-detail="${date}|${k}"]')`;
const cellsIn = (scope, sel) => evaluate(`const s = ${scope}; return s ? $qa('${sel} td[data-col]', s).map(t=>t.textContent.trim()+(t.hasAttribute('data-bad')?'!':'')) : null;`);
const redIn = (scope) => evaluate(`const s = ${scope}; return s ? $qa('*', s).filter(e => e.children.length === 0 && e.textContent.trim() && getComputedStyle(e).color === '${RED}').map(e => e.textContent.trim()) : null;`);

async function run() {
  // ── 总表 ──
  await ctl({ reset: true });
  check("Lunch count opens the Lunch summary table", await openLunch());
  const heads = await evaluate("return $qa('[data-lunch-summary=desktop] thead th').map(t=>t.textContent.trim());");
  check("columns: Tour date / Tour / Unresolved / Lunch check", JSON.stringify(heads) === JSON.stringify(["Tour date", "Tour", "Unresolved", "Lunch check"]), JSON.stringify(heads));
  await waitFor("$qa('[data-lunch-group]').length===6");
  const groups = await evaluate("return $qa('[data-lunch-group]').map(e=>e.dataset.lunchGroup);");
  const dates = groups.map((g) => g.split("|")[0]);
  check("one row per tour date × tour, tomorrow on top, then newest date first", groups.length === 6 && groups[0] === `${TOMORROW}|46` && dates.every((d, i) => i === 0 || dates[i - 1] >= d), JSON.stringify(groups));
  check("tomorrow's row says Tomorrow under the date", /Tomorrow/.test(await text("$q('[data-lunch-date]')")), await text("$q('[data-lunch-date]')"));
  const log0 = await mockLog();
  check("rows from GET lunch-range; tomorrow from GET lunch-day?date=tomorrow", log0.some((e) => e.path === "/api/operation-reports/lunch-range") && log0.some((e) => e.path === "/api/operation-reports/lunch-day" && e.query.includes(`date=${TOMORROW}`)));
  const b1 = await text("$bus('42|A')");
  check("Bus 1 line: Guests 14 · Staff count 14 · Guide count 13 · Staff 2 (V, B) · Receipt 15 · Matched · Open", /Bus 1/.test(b1) && /Guests 14/.test(b1) && /Staff count 14 · Guide count 13/.test(b1) && /Staff 2 \(V, B\)/.test(b1) && /Receipt 15/.test(b1) && /Matched/.test(b1) && /Open/.test(b1), b1);
  check("Bus 1: the two counts differ (14 vs 13) and nothing on the line is red (Q3)", JSON.stringify(await redIn("$bus('42|A')")) === "[]", JSON.stringify(await redIn("$bus('42|A')")));
  const b2 = await text("$bus('42|B')");
  check("Bus 2 (staff count only): Guide count —, Differences, receipt number red", /Staff count 11 · Guide count —/.test(b2) && /Differences/.test(b2) && await evaluate(`const b=$bus('42|B').querySelector('[data-bus-receipt] b'); return !!b && getComputedStyle(b).color==='${RED}';`), b2);
  const pa = await text("$bus('43|A')");
  check("no-record bus today: Staff count — · Guide count —, plain Staff 2 (no 'meal not picked'), grey Not confirmed, no 'Guide did not confirm'", /Staff count — · Guide count —/.test(pa) && /Staff 2(?! \()/.test(pa) && !/not picked/i.test(pa) && /No receipt.*Not confirmed/.test(pa) && !/Guide did not confirm/.test(pa)
    && await evaluate("return !$bus('43|A').querySelector('[data-meal-not-picked]') && getComputedStyle($bus('43|A').querySelector('[data-status-tag]')).color===getComputedStyle($bus('43|A').querySelector('[data-bus-receipt]')).color;"), pa);
  check("bus with nobody on Dispatch: Staff —", /Staff —/.test(await text("$bus('43|B')")));
  const bz = await text("$bus('44|')");
  check("staff meal with no pick (yesterday): Staff 1, receipt 13 with the extra meal as Veggie ⇒ Matched, not red", /Staff count — · Guide count 12/.test(bz) && /Staff 1(?! \()/.test(bz) && !/not picked/i.test(bz) && /Receipt 13/.test(bz) && /Matched/.test(bz) && !/Differences/.test(bz) && !/Guide did not confirm/.test(bz), bz);
  const west = await text("$bus('45|A')");
  check("past bus with a staff count but no guide count: amber 'Guide did not confirm' (a staff Confirm does not count)", /Staff count 9 · Guide count —/.test(west) && /Guide did not confirm/.test(west)
    && await evaluate("return getComputedStyle($bus('45|A').querySelector('[data-bus-check]')).color==='rgb(251, 191, 36)';"), west);
  check("tomorrow's bus: Staff count — · Guide count —, no 'Guide did not confirm'", /Staff count — · Guide count —/.test(await text("$bus('46|A')")) && !/Guide did not confirm/.test(await text("$bus('46|A')")), await text("$bus('46|A')"));
  check("names shown as text (markup escaped)", await evaluate("const g=$qa('[data-lunch-group]')[1]; return g.textContent.includes('ZZ Test Maria <b>Lopez</b>') && !$qa('b', g).some(b=>b.textContent==='Lopez');"));
  // ── Unresolved 数（Q3 C）──
  const un = await evaluate("return $qa('[data-group-unresolved]').map(e=>e.textContent.trim());");
  check("row unresolved: Hoover tomorrow 0, GCSouth 2, Page today 0, BZ 1, Page past 0, West 1", JSON.stringify(un) === JSON.stringify(["0", "2", "0", "1", "0", "1"]), JSON.stringify(un));
  check("heading uses backend counts: 4 unresolved · 1 with differences", /Lunch by tour date · 4 unresolved · 1 with differences/.test(await text("$q('[data-summary-heading]')")), await text("$q('[data-summary-heading]')"));
  const tourOpts = await evaluate("return (await $selOptions($q('[aria-label=\"Tour filter\"]'))).map(o=>o.label);");
  check("Tour dropdown: All tours · 4 and tomorrow's tour (Hoover) is in the list", tourOpts[0] === "All tours · 4" && tourOpts.some((l) => l.startsWith("ZZ Test Hoover")) && tourOpts.includes("ZZ Test GCSouth · 2"), JSON.stringify(tourOpts));
  check("search placeholder: Search bus, guide or driver", await evaluate("return !!$q('input[placeholder=\"Search bus, guide or driver\"]');"));
  await shot("v14-summary.png", true);
  await evaluate("[...document.querySelectorAll('[aria-label=\"Status filter\"] button')].find(b=>b.textContent==='Unresolved').click();");
  await sleep(800);
  const log1 = await mockLog();
  check("Unresolved filter asks status=open,in_progress", log1.some((e) => e.path.endsWith("lunch-range") && /status=open%2Cin_progress/.test(e.query)));
  check("Unresolved: resolved bus, no-record buses today and tomorrow left out (backend b0307fb7 rule, same for tomorrow)", await waitFor("$qa('[data-lunch-group]').length===3 && !$bus('43|B') && !$bus('46|A') && $bus('42|A') && $bus('44|') && $bus('45|A')"), JSON.stringify(await evaluate("return $qa('[data-lunch-group]').map(e=>e.dataset.lunchGroup);")));
  await allFilter();
  await waitFor("$bus('46|A')");
  await evaluate(HELPERS);

  // ── 详情：两块都有（42|A）──
  const D1 = detOn(TODAY, "42|A");
  await toggle("42|A");
  check("Bus 1 details: report card with Staff count and Guide count blocks side by side", await waitFor(`${D1} && ${D1}.querySelector('[data-count-block=guide] [data-block-table]')`)
    && await evaluate(`const d=${D1}; const s=d.querySelector('[data-count-block=staff]').getBoundingClientRect(); const g=d.querySelector('[data-count-block=guide]').getBoundingClientRect(); return Math.abs(s.top-g.top)<4 && g.left>s.right-1;`));
  check("staff block: Staff · ZZ Test Annie · time, guests 14 / 14 / 5 4 5, staff meals table and Confirm again inside", /^Staff · ZZ Test Annie · /.test(await text(`${D1}.querySelector('[data-count-block=staff] [data-block-stamp]')`))
    && JSON.stringify(await cellsIn(`${D1}.querySelector('[data-count-block=staff]')`, "[data-block-table]")) === JSON.stringify(["14", "14", "5", "4", "5"])
    && await evaluate(`const s=${D1}.querySelector('[data-count-block=staff]'); return !!s.querySelector('[data-staff-table]') && s.querySelector('[data-lunch-confirm]').textContent.trim()==='Confirm again';`), JSON.stringify(await cellsIn(`${D1}.querySelector('[data-count-block=staff]')`, "[data-block-table]")));
  check("guide block: Guide · ZZ Test Maria <b>Lopez</b> · time, guests 13 / 13 / 5 3 5, no staff meals", /^Guide · ZZ Test Maria <b>Lopez<\/b> · /.test(await text(`${D1}.querySelector('[data-count-block=guide] [data-block-stamp]')`))
    && JSON.stringify(await cellsIn(`${D1}.querySelector('[data-count-block=guide]')`, "[data-block-table]")) === JSON.stringify(["13", "13", "5", "3", "5"])
    && await evaluate(`return !${D1}.querySelector('[data-count-block=guide] [data-staff-table]');`));
  check("blocks differ (14 vs 13) but nothing in either block is red or marked bad", JSON.stringify(await redIn(`${D1}.querySelector('[data-count-blocks]')`)) === "[]" && await evaluate(`return !${D1}.querySelector('[data-count-blocks] [data-bad]');`));
  const rows1 = await evaluate(`return $qa('[data-lunch-table=v14] tr[data-lunch-row]', ${D1}).map(r=>r.dataset.lunchRow);`);
  check("receipt check rows: Guest lunches / + Staff meals / Should be on receipt / Receipt", JSON.stringify(rows1.slice(0, 4)) === JSON.stringify(["guests", "staff", "expected", "receipt"]), JSON.stringify(rows1));
  check("Guest lunches = guide count 13 / 13 / 5 3 5 (sub: Guide count)", JSON.stringify(await cellsIn(D1, "[data-lunch-table=v14] tr[data-lunch-row=guests]")) === JSON.stringify(["13", "13", "5", "3", "5"]) && /Guide count/.test(await text(`${D1}.querySelector('tr[data-lunch-row=guests]')`)));
  check("Should be on receipt = guide + staff (V, B) = 15 / 15 / 5 4 6; receipt matches, no red", JSON.stringify(await cellsIn(D1, "tr[data-lunch-row=expected]")) === JSON.stringify(["15", "15", "5", "4", "6"]) && JSON.stringify(await cellsIn(D1, "tr[data-lunch-row=receipt]")) === JSON.stringify(["—", "15", "5", "4", "6"]), JSON.stringify([await cellsIn(D1, "tr[data-lunch-row=expected]"), await cellsIn(D1, "tr[data-lunch-row=receipt]")]));
  await shot("v14-detail-both.png", true);
  await toggle("42|A");

  // ── 只有 staff 那一块 + 小票红（42|B）──
  const D2 = detOn(TODAY, "42|B");
  await toggle("42|B");
  check("Bus 2 details load", await waitFor(`${D2} && ${D2}.querySelector('[data-lunch-table=v14] tr[data-lunch-row=receipt]')`));
  check("staff-only: guide block amber 'Not confirmed yet. The guide confirms on the guide page once guests are on the bus.'", (await text(`${D2}.querySelector('[data-count-block=guide] [data-block-empty]')`)) === "Not confirmed yet. The guide confirms on the guide page once guests are on the bus."
    && await evaluate(`return getComputedStyle(${D2}.querySelector('[data-count-block=guide] [data-block-empty]')).color==='rgb(251, 191, 36)';`));
  check("guide not confirmed ⇒ Guest lunches = Bus Manifest now (sub says so)", /Bus Manifest now · the guide has not confirmed/.test(await text(`${D2}.querySelector('tr[data-lunch-row=guests]')`)) && JSON.stringify(await cellsIn(D2, "tr[data-lunch-row=guests]")) === JSON.stringify(["11", "11", "5", "2", "4"]));
  check("+ Staff meals = 1 / 1 / 0 1 0 (from the staff count)", JSON.stringify(await cellsIn(D2, "tr[data-lunch-row=staff]")) === JSON.stringify(["1", "1", "0", "1", "0"]));
  check("Should be on receipt = backend expected 12 / 12 / 5 3 4", JSON.stringify(await cellsIn(D2, "tr[data-lunch-row=expected]")) === JSON.stringify(["12", "12", "5", "3", "4"]));
  check("Receipt red only where backend mismatch / total_delta: an extra Veggie is not below the minimum, so only Total is red", JSON.stringify(await cellsIn(D2, "tr[data-lunch-row=receipt]")) === JSON.stringify(["—", "13!", "5", "4", "4"]), JSON.stringify(await cellsIn(D2, "tr[data-lunch-row=receipt]")));
  check("Ordered (For reference) says guests only (Q4 A)", /guests only/.test(await text(`${D2}.querySelector('tr[data-lunch-row=ordered]')`)));
  check("Outcome box: (total: should be 12, receipt 13), no Veggie line", /\(total: should be 12, receipt 13\)/.test(await text(`${D2}.querySelector('[data-outcome-warn]')`)));
  check("staff row Driver/guide in the staff block", /ZZ Test Tom Reed\s*Driver\/guide/.test(await text(`${D2}.querySelector('[data-count-block=staff] [data-staff-table]')`)));
  await shot("v14-detail-staff-only-red.png", true);
  await toggle("42|B");

  // ── 只有导游那一块（44，司兼导司机按的）──
  const D3 = detOn(dayOff(-1), "44|");
  await toggle("44|");
  check("guide-only: staff block 'Not confirmed yet. Click Confirm.'; guide stamp Driver · ZZ Test Ray Ortiz", await waitFor(`${D3} && ${D3}.querySelector('[data-count-block=guide] [data-block-stamp]')`)
    && (await text(`${D3}.querySelector('[data-count-block=staff] [data-block-empty]')`)) === "Not confirmed yet. Click Confirm."
    && /^Driver · ZZ Test Ray Ortiz · /.test(await text(`${D3}.querySelector('[data-count-block=guide] [data-block-stamp]')`)));
  check("guide-only: staff block still has the staff meals editor with Confirm (not Confirm again)", await evaluate(`const s=${D3}.querySelector('[data-count-block=staff]'); return !!s.querySelector('[data-staff-meal]') && s.querySelector('[data-lunch-confirm]').textContent.trim()==='Confirm';`));
  // 员工餐口味可选（Annie 12-26「不需要登记picked」「可以选口味」）：没点口味的员工只算进合计
  check("no pick: Should be on receipt = at least 4 / 4 / 4 each, total 13, then '+1 staff meal, any flavor'", JSON.stringify(await cellsIn(D3, "tr[data-lunch-row=expected]")) === JSON.stringify(["13", "13", "4", "4", "4"])
    && (await text(`${D3}.querySelector('[data-lunch-note=any-flavor]')`)) === "+1 staff meal, any flavor", JSON.stringify(await cellsIn(D3, "tr[data-lunch-row=expected]")));
  check("no pick: receipt 4 / 5 / 4 (extra meal is Veggie) has no red cell and no Outcome warning", JSON.stringify(await cellsIn(D3, "tr[data-lunch-row=receipt]")) === JSON.stringify(["—", "13", "4", "5", "4"]) && await evaluate(`return !${D3}.querySelector('[data-bad]') && !${D3}.querySelector('[data-outcome-warn]');`));
  check("no pick: the staff meal dropdown shows a neutral — and no 'Pick' / 'not picked' anywhere", await evaluate(`const d=${D3}; return d.querySelector('[data-staff-meal]').textContent.trim().startsWith('—') && !/Pick|not picked/i.test(d.textContent);`));
  await shot("v14-detail-guide-only.png", true);
  await toggle("44|");

  // ── 以前的日子导游没按（45）──
  const D4 = detOn(dayOff(-2), "45|A");
  await toggle("45|A");
  check("past day, staff confirmed, guide never did: guide block says 'Guide did not confirm.'", await waitFor(`${D4} && ${D4}.querySelector('[data-count-block=guide] [data-block-empty]')`) && (await text(`${D4}.querySelector('[data-count-block=guide] [data-block-empty]')`)) === "Guide did not confirm.");
  await toggle("45|A");

  // ── 修改记录：lunch_staff_confirm 的字 ──
  await ctl({ history: true });
  await toggle("42|A");
  check("change history: 'Staff lunch count confirmed by …' and 'Lunch confirmed on the bus by …'", await waitFor(`${D1} && /Staff lunch count confirmed by ZZ Test Annie/.test(${D1}.textContent) && /Lunch confirmed on the bus by ZZ Test Maria/.test(${D1}.textContent)`), await text(D1));
  await toggle("42|A");
  await ctl({ history: false });

  // 后端 b0307fb7：详情 lunch.no_show_changed（跟导游那一块比）⇒ 导游那一块出提示
  const NS_HINT = "No show changed after the guide confirmed.";
  for (const [flag, want, label] of [[true, true, "detail no_show_changed true: hint shows in the guide block"], [false, false, "detail no_show_changed false: no hint"], [undefined, false, "detail without no_show_changed: no hint"]]) {
    await ctl(flag === undefined ? { detailNs: null } : { detailNs: flag });
    await openLunch();
    await evaluate(HELPERS);
    await toggle("42|A");
    const ready = await waitFor(`${D1} && ${D1}.querySelector('[data-count-block=guide]')`);
    const got = await evaluate(`return $qa('[data-count-block=guide] [data-lunch-hint]', ${D1}).some(h => h.textContent.trim() === ${JSON.stringify(NS_HINT)});`);
    check(label, ready && got === want, String(got));
  }
  await ctl({ detailNs: null });
  await openLunch();
  await evaluate(HELPERS);
  await allFilter();
  await waitFor("$bus('46|A')");

  // Resolved 的车：展开的报告卡带 Result 行
  await toggleOn(dayOff(-2), "43|A");
  check("resolved bus card: Result: <Outcome> · ZZ Test Staff, <date>", await waitFor("$qa('[data-report-result]').some(r => r.textContent.startsWith('Result: ZZ Restaurant charged 2 extra turkey, refund asked · ZZ Test Staff, '))"), await text("$q('[data-report-result]')"));
  await evaluate("$qa('[data-bus-details]').filter(b => b.textContent === 'Hide details').forEach(b => b.click());");

  // ── 两块都没有（43|A 今天，没记录）：默认人、选口味、加 / 减人、离开要问、Confirm body ──
  const D5 = detOn(TODAY, "43|A");
  await toggleOn(TODAY, "43|A");
  check("neither: 2 default staff, meal shows a neutral — (white, not amber); both blocks say not confirmed yet", await waitFor(`${D5} && $qa('[data-staff-row]', ${D5}).length===2`)
    && await evaluate(`return $qa('[data-staff-meal]', ${D5}).every(b=>b.textContent.trim().startsWith('—') && getComputedStyle(b).color==='rgb(248, 250, 252)') && !/Pick/.test(${D5}.textContent);`)
    && (await text(`${D5}.querySelector('[data-count-block=staff] [data-block-empty]')`)) === "Not confirmed yet. Click Confirm."
    && /^Not confirmed yet\. The guide confirms/.test(await text(`${D5}.querySelector('[data-count-block=guide] [data-block-empty]')`)));
  check("roles from Dispatch: Tour guide, Driver", /Tour guide.*Driver/.test(await text(`${D5}.querySelector('[data-staff-table]')`)));
  check("no receipt yet (backend bus.expected from lunch-range): Should be on receipt 24 / 24 / 9 6 7 and '+2 staff meals, any flavor'", JSON.stringify(await cellsIn(D5, "tr[data-lunch-row=expected]")) === JSON.stringify(["24", "24", "9", "6", "7"]) && (await text(`${D5}.querySelector('[data-lunch-note=any-flavor]')`)) === "+2 staff meals, any flavor", JSON.stringify(await cellsIn(D5, "tr[data-lunch-row=expected]")));
  check("Bus Manifest now line above the blocks", /Bus Manifest now: 22 guests · Turkey 9 · Veggie 6 · Roast Beef 7/.test(await text(`${D5}.querySelector('[data-bus-manifest-now]')`)), await text(`${D5}.querySelector('[data-bus-manifest-now]')`));
  const colors = await evaluate(`const d=${D5}; return [getComputedStyle(d.querySelector('[data-lunch-confirm]')).backgroundColor, getComputedStyle(d.querySelector('[data-staff-add]')).backgroundColor, d.querySelector('[data-lunch-confirm]').textContent.trim()];`);
  check("Confirm is blue #3b82f6, + Add staff meal grey-green #6b8e74", colors[0] === "rgb(59, 130, 246)" && colors[1] === "rgb(107, 142, 116)" && colors[2] === "Confirm", JSON.stringify(colors));
  await shot("v14-detail-neither.png", true);
  await evaluate(`const s=$qa('[data-staff-meal]', ${D5})[0]; await $sel(s, 'turkey');`);
  check("picking a meal is staged: Not saved yet, nothing POSTed", await waitFor(`${D5}.querySelector('[data-staff-unsaved]')`) && !(await mockLog()).some((e) => e.path.endsWith("/confirm")));
  await evaluate("const a=document.createElement('a'); a.href='/dashboard'; a.textContent='x'; document.body.appendChild(a); a.click();");
  check("unsaved staff meals: leaving the page asks first", await waitFor("window.$confirms.some(m=>/staff meals you changed are not saved/.test(m))") && await evaluate("return location.pathname==='/daily-report';"));
  await evaluate(`$qa('[data-staff-remove]', ${D5})[1].click();`);
  check("Remove takes the person off the page", await waitFor(`$qa('[data-staff-row]', ${D5}).length===1`));
  await evaluate(`${D5}.querySelector('[data-staff-add]').click();`);
  await waitFor(`${D5}.querySelector('[data-staff-name]')`);
  await evaluate(`$setValue(${D5}.querySelector('[data-staff-name]'), '  ZZ Test Helper '); const s=$qa('[data-staff-meal]', ${D5})[1]; await $sel(s, 'beef');`);
  check("+ Add staff meal adds a typed-name row with role Other", /Other/.test(await text(`${D5}.querySelector('[data-staff-table]')`)));
  await evaluate(`${D5}.querySelector('[data-lunch-confirm]').click();`);
  await sleep(1200);
  const posts = (await mockLog()).filter((e) => e.path.endsWith("/lunch-day/confirm"));
  const body = posts[0]?.body;
  check("Confirm POSTs {date, manifest_id, bus_key, staff}", posts.length === 1 && body && Object.keys(body).sort().join() === "bus_key,date,manifest_id,staff" && body.manifest_id === 43 && body.bus_key === "A" && body.date === TODAY, JSON.stringify(body));
  check("staff = [{name, role, meal}] with the picked meals, trimmed names", body && JSON.stringify(body.staff) === JSON.stringify([{ name: "ZZ Test Sara Kim", role: "guide", meal: "turkey" }, { name: "ZZ Test Helper", role: "other", meal: "beef" }]), JSON.stringify(body?.staff));
  check("each staff entry has exactly name, role, meal (no hr_id)", body && body.staff.every((q) => Object.keys(q).sort().join() === "meal,name,role"));
  check("after Confirm: green Confirmed (from staff_block), line shows Staff count 22, Guide count still —, Staff 2 (T, B)", await waitFor(`${D5} && ${D5}.querySelector('[data-lunch-confirmed]')`)
    && await evaluate(`return getComputedStyle(${D5}.querySelector('[data-lunch-confirmed]')).color==='rgb(74, 222, 128)';`)
    && await waitFor(`/Staff count 22 · Guide count —/.test(${busOn(TODAY, "43|A")}.textContent) && /Staff 2 \\(T, B\\)/.test(${busOn(TODAY, "43|A")}.textContent)`), await text(busOn(TODAY, "43|A")));
  check("after Confirm the bus opens its report card; guide block still not confirmed", await waitFor(`${D5} && ${D5}.querySelector('[data-lunch-panel=v13] [data-count-block=guide] [data-block-empty]')`));
  await toggleOn(TODAY, "43|A");

  // ── 400 原话红字 + 没人提示 ──
  await ctl({ confirmFail: "Nobody on this bus has lunch." });
  const D6 = detOn(TODAY, "43|B");
  await toggle("43|B");
  check("nobody on Dispatch: yellow hint", await waitFor(`${D6} && /No driver or guide on Dispatch for this bus\\. Add a staff meal if someone eats\\./.test(${D6}.textContent)`));
  await evaluate(`${D6}.querySelector('[data-lunch-confirm]').click();`);
  check("400 detail shown exactly, in red", await waitFor(`${D6}.querySelector('[data-lunch-confirm-error]')`)
    && (await text(`${D6}.querySelector('[data-lunch-confirm-error]')`)) === "Not confirmed: Nobody on this bus has lunch."
    && await evaluate(`return getComputedStyle(${D6}.querySelector('[data-lunch-confirm-error]')).color==='${RED}';`));
  await ctl({ confirmFail: false });
  await toggle("43|B");

  // ── 明天的车：能 Confirm，不能传小票 ──
  const D7 = detOn(TOMORROW, "46|A");
  await toggle("46|A");
  check("tomorrow's bus: Confirm shown, no receipt upload, 'Receipts can be added on the tour day.'", await waitFor(`${D7} && ${D7}.querySelector('[data-lunch-confirm]')`)
    && await evaluate(`const d=${D7}; return !$qa('button', d).some(b=>b.textContent.trim()==='Choose photos') && /Receipts can be added on the tour day\\./.test(d.querySelector('[data-receipts-later]')?.textContent || '');`));
  await shot("v14-detail-tomorrow.png", true);
  await evaluate(`const s=$qa('[data-staff-meal]', ${D7}); await $sel(s[0], 'veggie'); await $sel(s[1], 'turkey');`);
  await evaluate(`${D7}.querySelector('[data-lunch-confirm]').click();`);
  await sleep(1200);
  const tPost = (await mockLog()).filter((e) => e.path.endsWith("/lunch-day/confirm")).pop()?.body;
  check("tomorrow Confirm POSTs date = tomorrow", tPost && tPost.date === TOMORROW && tPost.manifest_id === 46, JSON.stringify(tPost));
  check("after tomorrow Confirm: line shows Staff count 10, report card has no receipt upload", await waitFor(`/Staff count 10/.test($bus('46|A').textContent)`)
    && await waitFor(`${D7} && ${D7}.querySelector('[data-lunch-panel=v13] [data-receipts-later]') && !$qa('button', ${D7}).some(b=>b.textContent.trim()==='Choose photos')`), await text("$bus('46|A')"));
  await toggle("46|A");

  // ── Show more ──
  await ctl({ reset: true, many: true });
  await openLunch();
  check("20 range groups + tomorrow first, Show more below", await waitFor("$qa('[data-lunch-group]').length===21 && $q('[data-lunch-more]')"), String(await evaluate("return $qa('[data-lunch-group]').length")));
  await evaluate("$q('[data-lunch-more]').click();");
  check("Show more loads the rest (31 with tomorrow)", await waitFor("$qa('[data-lunch-group]').length===31 && !$q('[data-lunch-more]')"), String(await evaluate("return $qa('[data-lunch-group]').length")));

  // ── 明天那一天读不出来：红字，不影响下面的表 ──
  await ctl({ reset: true, dayFail: true });
  await openLunch();
  check("tomorrow fails to load: red line, today's rows still shown", await waitFor("/Failed to load tomorrow/.test(document.body.textContent) && $bus('42|A')"));
  await ctl({ dayFail: false });

  // ── 只读（没有 report.edit）──
  await ctl({ reset: true, staff: true });
  await openLunch();
  await toggleOn(TODAY, "43|A");
  check("without report.edit: no Confirm, no meal dropdown, no Remove / Add", await waitFor(`${detOn(TODAY, "43|A")} && ${detOn(TODAY, "43|A")}.querySelector('[data-staff-meals]')`)
    && await evaluate(`const d=${detOn(TODAY, "43|A")}; return !d.querySelector('[data-lunch-confirm]') && !d.querySelector('[data-staff-meal]') && !d.querySelector('[data-staff-remove]') && !d.querySelector('[data-staff-add]') && !/Not picked|Pick/.test(d.textContent) && d.querySelector('[data-count-block=staff] [data-block-empty]').textContent.trim()==='Not confirmed yet.';`));

  // ── 后端 ae352201：Should be on receipt 只读后端 expected / unpicked（没小票也给），前端不再自己算 ──
  await ctl({ reset: true, fakeExp: true });
  await openLunch();
  await evaluate(HELPERS);
  await allFilter();
  await waitFor("$bus('46|A')");
  const exLog = (await mockLog()).filter((e) => e.path === "/api/operation-reports/lunch-range" || e.path === "/api/operation-reports/lunch-day");
  check("backend expected: lunch-range / lunch-day asked (buses carry expected + unpicked)", exLog.length >= 2);
  // (c) day / range 表（没有报告行的车，lunch-range）读 bus.expected / bus.unpicked
  await toggleOn(TODAY, "43|A");
  const X1 = detOn(TODAY, "43|A");
  check("(a)(c) no receipt, range bus: Should be on receipt = backend bus.expected 91 / 31 32 28 (pax still guests + staff = 24), '+3 staff meals, any flavor'", await waitFor(`${X1} && ${X1}.querySelector('tr[data-lunch-row=expected]')`)
    && JSON.stringify(await cellsIn(X1, "tr[data-lunch-row=expected]")) === JSON.stringify(["24", "91", "31", "32", "28"]) && (await text(`${X1}.querySelector('[data-lunch-note=any-flavor]')`)) === "+3 staff meals, any flavor", JSON.stringify(await cellsIn(X1, "tr[data-lunch-row=expected]")));
  await toggleOn(TODAY, "43|A");
  // (c) 明天的车（lunch-day?date=明天）也读 bus.expected
  await toggleOn(TOMORROW, "46|A");
  const X2 = detOn(TOMORROW, "46|A");
  check("(a)(c) no receipt, tomorrow's bus from lunch-day: Should be on receipt = backend bus.expected 91 / 31 32 28", await waitFor(`${X2} && ${X2}.querySelector('tr[data-lunch-row=expected]')`)
    && JSON.stringify((await cellsIn(X2, "tr[data-lunch-row=expected]")).slice(1)) === JSON.stringify(["91", "31", "32", "28"]), JSON.stringify(await cellsIn(X2, "tr[data-lunch-row=expected]")));
  await toggleOn(TOMORROW, "46|A");
  // (a) 有报告行、没小票（45|A，详情 compare.expected / compare.unpicked）
  await toggleOn(dayOff(-2), "45|A");
  const X3 = detOn(dayOff(-2), "45|A");
  check("(a) no receipt, report detail: Should be on receipt = backend compare.expected 91 / 31 32 28, '+3 staff meals, any flavor'", await waitFor(`${X3} && ${X3}.querySelector('tr[data-lunch-row=expected]')`)
    && JSON.stringify((await cellsIn(X3, "tr[data-lunch-row=expected]")).slice(1)) === JSON.stringify(["91", "31", "32", "28"]) && (await text(`${X3}.querySelector('[data-lunch-note=any-flavor]')`)) === "+3 staff meals, any flavor", JSON.stringify(await cellsIn(X3, "tr[data-lunch-row=expected]")));
  await toggleOn(dayOff(-2), "45|A");
  // 有小票的车照旧（fakeExp 只改没小票的）：42|A 仍 15 / 5 4 6
  await toggleOn(TODAY, "42|A");
  check("bus with a receipt unchanged: Should be on receipt 15 / 15 / 5 4 6", await waitFor(`${D1} && ${D1}.querySelector('tr[data-lunch-row=expected]')`) && JSON.stringify(await cellsIn(D1, "tr[data-lunch-row=expected]")) === JSON.stringify(["15", "15", "5", "4", "6"]), JSON.stringify(await cellsIn(D1, "tr[data-lunch-row=expected]")));
  await toggleOn(TODAY, "42|A");
  // (b) 后端 expected = null（43|B 不在 Bus Manifest、导游没确认）⇒ 跟以前一样：只有 'no longer on the Bus Manifest' 一行，没有员工 / 该有的数两行
  await ctl({ reset: true, gone: true });
  await openLunch();
  await evaluate(HELPERS);
  await allFilter();
  await waitFor("$bus('43|B')");
  await toggleOn(TODAY, "43|B");
  const X4 = detOn(TODAY, "43|B");
  check("(b) backend expected null: 'This bus is no longer on the Bus Manifest.', no + Staff meals / Should be on receipt / any-flavor rows", await waitFor(`${X4} && ${X4}.querySelector('[data-lunch-table=v14]')`)
    && /This bus is no longer on the Bus Manifest\./.test(await text(`${X4}.querySelector('[data-lunch-table=v14]')`))
    && await evaluate(`const d=${X4}; return !d.querySelector('tr[data-lunch-row=staff]') && !d.querySelector('tr[data-lunch-row=expected]') && !d.querySelector('[data-lunch-note=any-flavor]');`), await text(`${X4}.querySelector('[data-lunch-table=v14]')`));
  await toggleOn(TODAY, "43|B");

  // ── 手机 ──
  await ctl({ reset: true });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await openLunch();
  check("phone: one card per tour date × tour (tomorrow first)", await waitFor("$q('[data-lunch-summary=phone]') && $qa('[data-lunch-group]').length===6") && /^Tomorrow, /.test(await text("$q('[data-lunch-group] b')")), await text("$q('[data-lunch-group] b')"));
  check("phone bus line: S 14 · G 13", /S 14 · G 13/.test(await text("$bus('42|A')")), await text("$bus('42|A')"));
  check("phone: no horizontal page scroll", await evaluate("return document.documentElement.scrollWidth <= 390;"), String(await evaluate("return document.documentElement.scrollWidth")));
  await shot("v14-phone-summary.png");
  const P1 = detOn(TODAY, "42|A");
  await toggle("42|A");
  check("phone detail: the two blocks stack (guide below staff)", await waitFor(`${P1} && ${P1}.querySelector('[data-count-block=guide] [data-block-table]')`)
    && await evaluate(`const d=${P1}; const s=d.querySelector('[data-count-block=staff]').getBoundingClientRect(); const g=d.querySelector('[data-count-block=guide]').getBoundingClientRect(); return g.top >= s.bottom - 1;`));
  check("phone detail: no horizontal page scroll, tables fit", await evaluate("return document.documentElement.scrollWidth <= 390;")
    && await evaluate(`return $qa('table', ${P1}).every(t => t.scrollWidth <= t.parentElement.clientWidth + 1);`), String(await evaluate(`return $qa('table', ${P1}).map(t => t.scrollWidth + '/' + t.parentElement.clientWidth).join(',')`)));
  await shot("v14-phone-detail.png");
  await toggle("42|A");
  const P2 = detOn(TODAY, "43|A");
  await toggleOn(TODAY, "43|A");
  check("phone detail (no record): staff one per line with a neutral —, Remove behind ⋯, Confirm and + Add on one line", await waitFor(`${P2} && $qa('li[data-staff-row]', ${P2}).length===2`)
    && await evaluate(`const d=${P2}; const r=$qa('[data-staff-remove]', d).filter($vis); const c=d.querySelector('[data-lunch-confirm]').getBoundingClientRect(); const a=d.querySelector('[data-staff-add]').getBoundingClientRect(); return $qa('[data-staff-meal]', d).every(b=>b.textContent.trim().startsWith('—')) && r.length===0 && $qa('[data-phone-more]', d).length===2 && Math.abs(c.top-a.top)<6;`));
  check("phone detail (no record): still no horizontal page scroll", await evaluate("return document.documentElement.scrollWidth <= 390;"));
  await shot("v14-phone-detail-no-record.png");
  await runG512();
}

// ── G512 给餐馆的报数表 + 导游确认信息 + office 5:40 AM 以后改数（样稿 docs/previews/crew-meal；后端 crew-meal-2026-12-31.md）──
async function runG512() {
  await cdp("Emulation.clearDeviceMetricsOverride");
  const reopen = async (body, all = true) => {
    await ctl({ reset: true, g512: true, ...body });
    await openLunch();
    await evaluate(HELPERS);
    if (all) { await allFilter(); await waitFor("$bus('46|A')"); }
  };
  const C = (d) => `document.querySelector('[data-restaurant-counts="${d}"]')`;
  const strip = (d) => text(`${C(d)}?.querySelector('[data-count-state]')`);
  const sheetText = (d) => text(`${C(d)}?.querySelector('[data-count-sheet]')`);
  const rowsOf = (d, t) => evaluate(`const c=${C(d)}; return c ? $qa('${t} tbody tr', c).map(r => [...r.cells].map(x => x.textContent.trim() + (x.rowSpan > 1 ? '^' + x.rowSpan : '')).join('|')) : null;`);

  // 旧后端（没有 lunch-sheet、没有 crew_confirm）⇒ 什么都不多出
  await ctl({ reset: true });
  await openLunch();
  await sleep(600);
  check("G512 old backend (404): no restaurant count, no confirm lines, no red error", await evaluate("return !document.querySelector('[data-restaurant-counts]') && !document.querySelector('[data-bus-confirm]') && !document.querySelector('[data-count-error]');"));

  // ── 头一天 + 当天没确认完 ──
  await reopen({});
  check("G512 tomorrow's and today's counts load", await waitFor(`${C(TOMORROW)} && ${C(TODAY)}`));
  const order = await evaluate("return $qa('[data-lunch-group],[data-lunch-count-row]').map(r => r.dataset.lunchCountRow ? 'C' + r.dataset.lunchCountRow : r.dataset.lunchGroup.slice(0,10));");
  check("tomorrow's count sits right under tomorrow's buses, today's right under today's", order.join() === [TOMORROW, "C" + TOMORROW, TODAY, TODAY, "C" + TODAY, dayOff(-1), dayOff(-2), dayOff(-2)].join(), order.join());
  check("day before: grey PRELIMINARY COUNT strip, Service Date inside the sheet", (await strip(TOMORROW)) === "PRELIMINARY COUNT · day before the tour" && (await sheetText(TOMORROW)).includes("Service Date: " + TOMORROW.replaceAll("-", "/")));
  const g1 = await rowsOf(TOMORROW, "[data-count-guests]");
  check("day before guests: tours in groups, D for guests without a bus (no guide), one row without a letter, total adds all", JSON.stringify(g1) === JSON.stringify(["ZZ Lower Antelope", "A|ZZ Test Tom Reed|4|11|2|17", "B|ZZ Test Maria Lopez|14|5|6|25", "C|ZZ Test Emma Hall|20|6|12|38", "D||2|1|0|3", "ZZ Upper Antelope", "||5|2|3|10", "Total|45|25|23|93"]), JSON.stringify(g1));
  const st1 = await rowsOf(TOMORROW, "[data-count-staff]");
  check("day before staff: one merged letter cell for two people, Meal blank, Not assigned yet not counted (total 5)", JSON.stringify(st1) === JSON.stringify(["ZZ Lower Antelope", "A|ZZ Test Tom Reed|Driver Guide|", "B^2|ZZ Test Maria Lopez|Tour Guide|", "ZZ Test Ken Wu|Driver|", "C^2|ZZ Test Emma Hall|Tour Guide|", "Not assigned yet|Driver|", "ZZ Upper Antelope", "|ZZ Test Ava Brooks|Driver Guide|", "Total staff meals|5"]), JSON.stringify(st1));
  check("day before: no Not confirmed anywhere, no Guide confirms block", !/Not confirmed/i.test(await text(C(TOMORROW))) && await evaluate(`return !${C(TOMORROW)}.querySelector('[data-count-confirms]');`));
  check("yellow notes are outside the white sheet", await evaluate(`const c=${C(TOMORROW)}; const n=c.querySelector('[data-count-notes]'); return !c.querySelector('[data-count-sheet]').contains(n) && n.textContent.includes('3 guests are not on a bus yet.') && n.textContent.includes('Buses need letters in Dispatch.');`));
  check("tours without a restaurant: separate group, no white sheet", /^No restaurant set · /.test(await text(`${C(TOMORROW)}.querySelector('[data-count-none]')`)) && /ZZ South Rim17501 ?22|ZZ South Rim1750122/.test((await text(`${C(TOMORROW)}.querySelector('[data-count-none] tbody')`)).replace(/\s/g, "").replace("ZZSouthRim", "ZZ South Rim")) && await evaluate(`return $qa('[data-count-sheet]', ${C(TOMORROW)}).length === 1;`), await text(`${C(TOMORROW)}.querySelector('[data-count-none] tbody')`));
  check("restaurant name shown as text (markup escaped)", (await text(`${C(TODAY)}.querySelector('[data-count-restaurant] > p')`)).includes("ZZ Test Cafe <i>"));
  await shot("g512-count-before.png", true);

  check("today, one bus missing: red NOT FINAL · Bus C not confirmed", (await strip(TODAY)) === "NOT FINAL · Bus C not confirmed" && await evaluate(`return getComputedStyle(${C(TODAY)}.querySelector('[data-count-state]')).backgroundColor === 'rgb(185, 28, 28)';`), await strip(TODAY));
  const g2 = await rowsOf(TODAY, "[data-count-guests]");
  check("today guests: unconfirmed bus has no numbers, total says 2 of 3 buses only", JSON.stringify(g2) === JSON.stringify(["A|ZZ Test Tom Reed|3|9|2|14", "B|ZZ Test Maria Lopez|10|5|7|22", "C|ZZ Test Emma Hall|Not confirmed", "2 of 3 buses only|13|14|9|36"]), JSON.stringify(g2));
  const st2 = await rowsOf(TODAY, "[data-count-staff]");
  check("today staff: meals, Not picked, Not confirmed on the missing bus", JSON.stringify(st2) === JSON.stringify(["A|ZZ Test Tom Reed|Driver Guide|Roast Beef", "B^2|ZZ Test Maria Lopez|Tour Guide|Turkey", "ZZ Test Ken Wu|Driver|Not picked", "C^2|ZZ Test Emma Hall|Tour Guide|Not confirmed", "ZZ Test Leo Park|Driver|Not confirmed", "Total staff meals|5"]), JSON.stringify(st2));
  const side = await text(`${C(TODAY)}.querySelector('[data-count-confirms]')`);
  check("right side: who confirmed and when, the office change, Not confirmed for Bus C; none of it in the white sheet", /Bus A ?Confirmed by Tom · 5:10 AM/.test(side) && /Confirmed by Maria · 5:18 AM ?Changed by Annie · 5:43 AM ?Guests: Turkey 10 · Veggie 5 · Roast Beef 7 · Total 22/.test(side) && /Bus C ?Not confirmed/.test(side) && !/Confirmed by|Changed by|Annie/.test(await sheetText(TODAY)), side);
  check("changed after confirm: backend note under the sheet", /Bus A: changed after it was confirmed\. The guide has not confirmed again\./.test(await text(`${C(TODAY)}.querySelector('[data-count-notes]')`)));

  // ── 列表每台车下面 ──
  const l1 = await text("$q('[data-bus-confirm]', $bus('42|A'))");
  check("list line: Confirmed by … · 5:18 AM, guests, staff with Not picked", /^Confirmed by Maria <b> · 5:18 AM ?Guests: Turkey 12 · Veggie 5 · Roast Beef 7 · Total 24 ?Staff: .*\(Tour Guide\) Turkey · ZZ Test Ken Wu \(Driver\) Not picked$/.test(l1), l1);
  check("list line: open bus without a confirm says Not confirmed; tomorrow's and past buses add nothing", (await text("$q('[data-bus-confirm]', $bus('42|B'))")) === "Not confirmed" && await evaluate("return !$q('[data-bus-confirm]', $bus('46|A')) && !$q('[data-bus-confirm]', $bus('45|A')) && !$q('[data-bus-confirm]', $bus('43|B'));"));

  // ── 详情，5:40 AM 以前 ──
  const G = detOn(TODAY, "42|A");
  await toggle("42|A");
  check("details before 5:40 AM: can change until 5:40 AM, guide's meals table, no office key", await waitFor(`${G} && ${G}.querySelector('[data-guide-meals]')`)
    && /· can change until 5:40 AM$/.test(await text(`${G}.querySelector('[data-count-block=guide] [data-block-stamp]')`)) && /Tour Guide ?Turkey/.test(await text(`${G}.querySelector('[data-guide-meals]')`)) && /Driver ?Not picked/.test(await text(`${G}.querySelector('[data-guide-meals]')`))
    && await evaluate(`return !${G}.querySelector('[data-office-count]');`), await text(`${G}.querySelector('[data-count-block=guide]')`));
  const hist = await text(`${G}.querySelector('[data-confirm-history]')`);
  check("confirm history: both confirms, oldest first, last one marked Latest", /5:05 AM · .*Turkey 13.*5:18 AM · .*Turkey 12.*Latest$/.test(hist) && hist.split("Latest").length === 2, hist);
  check("receipt check per person: guide's Turkey + Ken's Beef from Staff meals ⇒ 26 / 13 5 8, Matched", JSON.stringify((await cellsIn(G, "tr[data-lunch-row=expected]")).slice(1)) === JSON.stringify(["26", "13", "5", "8"]) && /Guide picks, then staff count · no charge/.test(await text(`${G}.querySelector('tr[data-lunch-row=staff]')`)) && /Matched/.test(await text("$bus('42|A')")), JSON.stringify(await cellsIn(G, "tr[data-lunch-row=expected]")));
  await shot("g512-detail-before-cutoff.png", true, 4600);

  // ── 5:40 AM 以后：改 ──
  await reopen({ after: true, sheet: "may" });
  await toggle("42|A");
  const key = (d) => text(`${d}?.querySelector('[data-office-edit]')`);
  check("after 5:40 AM: Locked + Change", await waitFor(`${G} && ${G}.querySelector('[data-office-edit]')`) && (await key(G)) === "Change" && /· Locked$/.test(await text(`${G}.querySelector('[data-block-stamp] [data-guide-lock]')`)));
  await evaluate(`${G}.querySelector('[data-office-edit]').click();`);
  await waitFor(`${G}.querySelector('[data-office-save]')`);
  check("Change opens boxes with the guide's numbers; guide's row stays above; Save is blue", JSON.stringify(await evaluate(`return $qa('[data-office-num]', ${G}).map(i => i.value);`)) === JSON.stringify(["12", "5", "7"]) && /Guide confirmed ?Maria <b> · 5:18 AM/.test(await text(`${G}.querySelector('[data-office-row=guide]')`)) && await evaluate(`return getComputedStyle(${G}.querySelector('[data-office-save]')).backgroundColor === 'rgb(59, 130, 246)';`));
  await evaluate(`$setValue(${G}.querySelector('[data-office-num=turkey]'), '10'); await $sel($qa('[data-office-meal]', ${G})[1], 'veggie');`);
  check("typing stays on the page: total updates, Not saved yet, nothing sent", await waitFor(`${G}.querySelector('[data-office-total]').textContent === '22'`) && /Not saved yet/.test(await text(`${G}.querySelector('[data-office-count]')`)) && !(await mockLog()).some((e) => e.path.endsWith("/lunch-day/office")));
  await shot("g512-office-editing.png", true, 4600);
  await evaluate("window.$confirms.length=0; const a=document.createElement('a'); a.href='/dashboard'; a.textContent='x'; document.body.appendChild(a); a.click();");
  check("unsaved office numbers: leaving asks first", await waitFor("window.$confirms.some(m=>/lunch numbers you changed are not saved/.test(m))") && await evaluate("return location.pathname==='/daily-report';"));
  await evaluate(`$setValue(${G}.querySelector('[data-office-num=veggie]'), ''); ${G}.querySelector('[data-office-save]').click();`);
  check("empty count: red message, nothing sent", await waitFor(`${G}.querySelector('[data-office-error]')`) && (await text(`${G}.querySelector('[data-office-error]')`)) === "Not saved: Veggie must be a whole number from 0 to 999." && !(await mockLog()).some((e) => e.path.endsWith("/lunch-day/office")));
  await evaluate(`$setValue(${G}.querySelector('[data-office-num=veggie]'), '5');`);
  await ctl({ officeFail: "That meal is not on this tour. Reload the page." });
  await evaluate(`${G}.querySelector('[data-office-save]').click();`);
  check("400: backend words in red, numbers kept", await waitFor(`/Not saved: That meal is not on this tour\. Reload the page\./.test(${G}.querySelector('[data-office-error]')?.textContent || '')`) && (await evaluate(`return ${G}.querySelector('[data-office-num=turkey]').value;`)) === "10");
  await ctl({ officeFail: "" });
  await evaluate(`${G}.querySelector('[data-office-save]').click();`);
  check("Save: green Saved, Changed by Lizzie next to the guide's own numbers", await waitFor(`${G}?.querySelector('[data-office-saved]') && ${G}.querySelector('[data-office-row=saved]')`) && /Changed by Lizzie ?5:50 AM ?10 ?5 ?7 ?22 ?Turkey ?Veggie/.test(await text(`${G}.querySelector('[data-office-row=saved]')`)) && /12 ?5 ?7 ?24/.test(await text(`${G}.querySelector('[data-office-row=guide]')`))
    && await evaluate(`return getComputedStyle(${G}.querySelector('[data-office-saved]')).color === 'rgb(74, 222, 128)';`), await text(`${G}?.querySelector('[data-office-count]')`));
  const ob = (await mockLog()).filter((e) => e.path.endsWith("/lunch-day/office")).pop().body;
  check("body: {date, manifest_id, bus_key, guide_at, guests, staff[{name, role, meal}]}", Object.keys(ob).sort().join() === "bus_key,date,guests,guide_at,manifest_id,staff" && ob.guide_at === TODAY + "T05:18:00-08:00" && JSON.stringify(ob.guests) === JSON.stringify({ turkey: 10, veggie: 5, beef: 7 }) && ob.staff.every((p) => Object.keys(p).sort().join() === "meal,name,role") && ob.staff[1].meal === "veggie", JSON.stringify(ob));
  check("list line and receipt check use the office numbers; Guide count stays 24", await waitFor("/Changed by Lizzie · 5:50 AM/.test($bus('42|A').textContent)") && /Guide count 24/.test(await text("$bus('42|A')")) && /Changed by the office/.test(await text(`${G}.querySelector('tr[data-lunch-row=guests]')`)) && JSON.stringify((await cellsIn(G, "tr[data-lunch-row=expected]")).slice(1)) === JSON.stringify(["24", "11", "6", "7"]), JSON.stringify(await cellsIn(G, "tr[data-lunch-row=expected]")));
  check("office numbers in use: Staff count still shown, no Confirm / dropdown / Remove / Add, one line says why", await evaluate(`const s=${G}.querySelector('[data-count-block=staff]'); return !!s.querySelector('[data-block-table]') && !!s.querySelector('[data-staff-table]') && !s.querySelector('[data-lunch-confirm],[data-staff-meal],[data-staff-remove],[data-staff-add]') && s.querySelector('[data-office-used]').textContent === 'The office numbers are used for this bus.';`));
  await shot("g512-office-saved.png", true, 4600);
  await evaluate(`${G}.querySelector('[data-office-edit]').click();`);
  await waitFor(`${G}.querySelector('[data-office-save]')`);
  const before = (await mockLog()).filter((e) => e.path.endsWith("/lunch-day/office")).length;
  await evaluate(`${G}.querySelector('[data-office-save]').click();`);
  check("Save with nothing changed closes the boxes without sending", await waitFor(`!${G}.querySelector('[data-office-save]')`) && (await mockLog()).filter((e) => e.path.endsWith("/lunch-day/office")).length === before);
  check("Ordered staff total kept apart: Staff meals ordered: 5 · no flavor", await (async () => { await toggle("42|B"); const d = detOn(TODAY, "42|B"); return waitFor(`${d} && ${d}.querySelector('[data-ordered-staff]')?.textContent.trim() === 'Staff meals ordered: 5 · no flavor'`); })());

  // ── 没确认、还没有报告行的车：Enter numbers；正在填时导游补了确认 ──
  const N = detOn(TODAY, "43|A");
  await toggleOn(TODAY, "43|A");
  check("no report yet: Enter numbers, Bus Manifest now row", await waitFor(`${N} && ${N}.querySelector('[data-office-edit]')`) && (await key(N)) === "Enter numbers" && /^Bus Manifest now ?Guide has not confirmed ?9 ?6 ?7 ?22/.test(await text(`${N}.querySelector('[data-office-row=manifest]')`)));
  await ctl({ late: "43|A" });
  await evaluate(`${N}.querySelector('[data-office-edit]').click();`);
  await waitFor(`${N}.querySelector('[data-office-save]')`);
  await evaluate(`$setValue(${N}.querySelector('[data-office-num=turkey]'), '1'); ${N}.querySelector('[data-office-save]').click();`);
  check("guide confirmed meanwhile: not saved, notice with the real time, boxes now hold the guide's numbers", await waitFor(`${N}?.querySelector('[data-lunch-panel=v13] [data-office-notice]')`) && (await text(`${N}.querySelector('[data-office-notice]')`)) === "The guide confirmed at 5:42 AM. Check the numbers."
    && JSON.stringify(await evaluate(`return $qa('[data-office-num]', ${N}).map(i => i.value);`)) === JSON.stringify(["8", "6", "7"]) && /Guide confirmed ?Sara · 5:42 AM · Late/.test(await text(`${N}.querySelector('[data-office-row=guide]')`)), await text(`${N}?.querySelector('[data-office-count]')`));
  await shot("g512-office-conflict.png", true, 4600);
  await evaluate(`$setValue(${N}.querySelector('[data-office-num=turkey]'), '9'); ${N}.querySelector('[data-office-save]').click();`);
  check("second Save sends the new guide_at and is saved", await waitFor(`${N}?.querySelector('[data-office-row=saved]')`) && (await mockLog()).filter((e) => e.path.endsWith("/lunch-day/office")).pop().body.guide_at === TODAY + "T05:42:00-08:00");

  // ── 没人能改：只读 ──
  await reopen({ after: true, staff: true });
  await toggle("42|A");
  check("without report.edit: no Change key", await waitFor(`${G} && ${G}.querySelector('[data-guide-meals]')`) && await evaluate(`return !${G}.querySelector('[data-office-edit]');`));

  // ── 状态条 ──
  for (const [body, want, bg] of [
    [{ sheet: "may" }, "MAY STILL CHANGE · until 5:40 AM", "rgb(253, 230, 138)"],
    [{ sheet: "may", after: true }, "MAY STILL CHANGE", "rgb(253, 230, 138)"],
    [{ sheet: "final", after: true }, "FINAL COUNT · all 3 buses confirmed", "rgb(21, 128, 61)"],
  ]) {
    await reopen(body, false);
    check("strip: " + want + (body.after ? " (after 5:40 AM)" : ""), await waitFor(`${C(TODAY)}?.querySelector('[data-count-state]')`) && (await strip(TODAY)) === want && (await evaluate(`return getComputedStyle(${C(TODAY)}.querySelector('[data-count-state]')).backgroundColor;`)) === bg, await strip(TODAY));
  }
  check("final: Late on Bus C, total of all three", JSON.stringify((await rowsOf(TODAY, "[data-count-guests]")).slice(2)) === JSON.stringify(["C (Late)|ZZ Test Emma Hall|20|6|11|37", "Total|33|20|20|73"]), JSON.stringify(await rowsOf(TODAY, "[data-count-guests]")));
  await shot("g512-count-final.png", true);
  await reopen({ sheet: "wide", after: true }, false);
  check("7 buses: guest and staff tables side by side", await waitFor(`${C(TODAY)}?.querySelector('[data-count-wide]')`) && await evaluate(`const c=${C(TODAY)}; const g=c.querySelector('[data-count-guests]').getBoundingClientRect(), s=c.querySelector('[data-count-staff]').getBoundingClientRect(); return s.left >= g.right && Math.abs(s.top-g.top) < 4;`));
  await shot("g512-count-wide.png", true);
  await reopen({ sheet: "failed", after: true }, false);
  check("a tour could not be read: red line above, strip stays NOT FINAL", await waitFor(`${C(TODAY)}?.querySelector('[data-count-failed]')`) && /^Could not read ZZ Test West on /.test(await text(`${C(TODAY)}.querySelector('[data-count-failed]')`)) && /^NOT FINAL/.test(await strip(TODAY)));
  await ctl({ sheetFail: true });
  await openLunch();
  check("count cannot load: red line, no old table left, list still shown", await waitFor("document.querySelector('[data-count-error]') && $bus('42|A')") && await evaluate("return !document.querySelector('[data-count-sheet]');"));
  await ctl({ sheetFail: false });
  check("How to use: the two new sentences, the old ones gone", await evaluate("const t=document.body.textContent.replace(/\\s+/g,' '); return t.includes('are locked from 5:40 AM. If a guide sends a Google message with a change after that, open the bus’s details, click Change under Guide count, and click Save. If the guide has not confirmed by 5:40 AM, you can enter the numbers there too.') && t.includes('Receipts guides added before this change show here too.') && !t.includes('It saves the guest lunches only and never') && !t.includes('Receipts the guide added show here too.');"));

  // ── 手机 ──
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await reopen({ after: true }, false);
  check("phone: counts shown, page does not scroll sideways (the sheet scrolls inside itself)", await waitFor(C(TODAY)) && await evaluate("return document.documentElement.scrollWidth <= 390;"), String(await evaluate("return document.documentElement.scrollWidth")));
  await toggle("42|A");
  await waitFor(`${G}?.querySelector('[data-office-edit]')`);
  await evaluate(`${G}.querySelector('[data-office-edit]').click();`);
  check("phone: office boxes open, page still does not scroll sideways", await waitFor(`${G}.querySelector('[data-office-save]')`) && await evaluate("return document.documentElement.scrollWidth <= 390;"));
  await shot("g512-phone.png");
}

async function main() {
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, process.env.CHROME_PROFILE || "chrome-profile-dorlunch")}`, "--window-size=1500,1000", "about:blank"]);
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
