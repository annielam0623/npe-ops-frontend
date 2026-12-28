// 12-10 Allow gaps（preview https://claude.ai/artifact/JG8yBeaeVn3BfTowmH5SYr ，Annie「排班动手」；后端契约
// docs/interfaces/schedule-allow-gaps-2026-12-10.md）：规则 Name / From / To、Allow gaps 模板、Got it 放行。
// 页面 = Settings › HR › Schedule 总览（排班 / 发布 / 批假 / 批换班都在这里；Staff Schedule 周页 MANAGE_IN_OVERVIEW 只读）。
// 另用 /zz-g382-leave-harness（页面里拦 fetch）测请假框、换班框的黄框。
// 前提：ag-mock（= g382ov-mock）在 MOCK_PORT，next dev 在 APP_PORT（run-all.js 自动起）。
const { spawn } = require("child_process");
const path = require("path");
const { SELECT_HELPERS } = require("./select-menu-helper");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9333;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  → ${detail}` : ""}`);
}
/** 绿字：G 明显大于 R、B。 */
const green = (c) => { const m = /rgba?\((\d+), (\d+), (\d+)/.exec(c || ""); return !!m && +m[2] > +m[1] + 40 && +m[2] > +m[3] + 20; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ctl(body) {
  await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(body) });
}
const mockLog = async () => (await fetch(`${MOCK}/__log`)).json();
const ackSeen = async () => (await fetch(`${MOCK}/__ack`)).json();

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
const HELPERS = `
window.$btn = (text, root=document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text));
window.$dlg = () => [...document.querySelectorAll('[role=dialog]')].pop();
window.$setValue = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
};
`;
const helpers = () => evaluate(HELPERS);

async function maybe(name, fn) {
  try {
    await fn();
  } catch (e) {
    check(name, false, String(e && e.message ? e.message : e));
  }
}

const PAGE = `${APP}/settings/hr?tab=schedule`;
const PUB = "2026-11-22"; // mock：本周、已发布
const FAKE_NOW = Date.UTC(2026, 10, 25, 19, 0, 0); // LA 2026-11-25 11:00（同 g382ov）
const CANNOT = { id: "r2", type: "cannot_work", enabled: true, params: { employee_id: 3, shift_type: "close", days: [1, 2] } };
const allowRule = (from, to, name = "ZZ Test short-staffed") => ({ id: "ag1", type: "allow_gaps", enabled: true, name, from, ...(to ? { to } : {}), params: {} });

async function openOverview() {
  await goto(PAGE);
  const ok = await waitFor("document.querySelector('[data-schedule-overview]') && document.querySelectorAll('[data-ov-week]').length > 0", 60000);
  if (ok) await helpers();
  return ok;
}
async function openRules() {
  await evaluate("[...document.querySelectorAll('button[data-ov-edit]')].find((b) => b.textContent.trim() === 'Rules')?.click(); return 1;");
  if (!(await waitFor("document.querySelector('[data-rules-view] [data-rule-row]')", 10000))) throw new Error("Rules dialog did not open");
  await sleep(300);
}
/** 已发布周 11/22 那周里，某天（不是 Unassigned）的一张 Open。 */
const openOn = (date) =>
  evaluate(`const wk = document.querySelector('[data-ov-week="${PUB}"]');
    const s = [...wk.querySelectorAll('[data-ov-cell$="|${date}"]:not([data-ov-cell^="null"]) [data-ov-shift]')].find((x) => /^Open/.test(x.textContent.trim()));
    return s ? s.dataset.ovShift : null;`);
async function removeShift(key) {
  await evaluate(`document.querySelector('[data-ov-remove="${key}"]').click(); return 1;`);
  return waitFor(`document.querySelector('[data-ov-removed="${key}"]')`, 5000);
}

async function run() {
  await cdp("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => { const R = Date; const delta = ${FAKE_NOW} - R.now();
      class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + delta); } static now() { return R.now() + delta; } }
      globalThis.Date = D; })();`,
  });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `window.__scheduleNoAutoRoll = true;` });

  // ── ① Rules：Allow gaps 模板、Name、From / To ──
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [CANNOT] });
  if (!(await openOverview())) {
    check("总览打开", false, "overview did not load");
    return;
  }
  await maybe("① Rules 页头多一句「Allow gaps rules don't change Auto-fill: …」", async () => {
    await openRules();
    const t = await evaluate("return document.querySelector('[data-rules-allow-gaps-note]')?.textContent.trim() ?? '';");
    check("① Rules 页头多一句「Allow gaps rules don't change Auto-fill: …」", t === "Allow gaps rules don't change Auto-fill: on their dates, a change that leaves a gap can still be saved after you press Got it.", t);
  });
  await maybe("① + Add rule：Type 第一项 Allow gaps；选了 ⇒ From 必填（默认明天 11/26）、To 空、没有 Dates are saved… 小字、没有别的参数格", async () => {
    await evaluate("$btn('+ Add rule').click(); return 1;");
    await waitFor("document.querySelector('[data-rule-name-input]')", 5000);
    const m = await evaluate(`const sel = document.querySelector('button[aria-label="Rule type"]');
      const first = (await $selOptions(sel))[0]?.label;
      const hintBefore = !!document.querySelector('[data-rule-dates-hint]');
      // G433：日期下面的灰字（数天数的规则多一句整周）。
      const hintOf = async (t) => { await $sel(sel, t); await new Promise((r) => setTimeout(r, 150)); return document.querySelector('[data-rule-dates-hint]')?.textContent.replace(/\\s+/g, ' ').trim() ?? ''; };
      const hintCount = await hintOf('days_per_week');
      const hintDay = await hintOf('cannot_work');
      await $sel(sel, 'allow_gaps');
      await new Promise((r) => setTimeout(r, 200));
      const lab = (el) => el.closest('label')?.textContent.replace(el.value, '').trim() ?? el.parentElement?.parentElement?.textContent.trim();
      const from = document.querySelector('[data-rule-from]'), to = document.querySelector('[data-rule-to]');
      const dlg = from.closest('[role=dialog]');
      return { first, hintBefore, hintCount, hintDay, hintAfter: !!document.querySelector('[data-rule-dates-hint]'), from: from.value, to: to.value,
        fromLabel: dlg.textContent.includes('From (optional)'), selects: dlg.querySelectorAll('button[data-select-menu]').length, preview: document.querySelector('[data-rule-preview]')?.textContent ?? '' };`);
    check("G433 日期灰字：Days per week「…both days included). Leave To empty to keep it on. It counts whole Sunday–Saturday weeks inside these dates. Leave both empty…」；Cannot work 没有整周那句",
      m.hintCount === "This rule only applies from the From date to the To date (both days included). Leave To empty to keep it on. It counts whole Sunday–Saturday weeks inside these dates. Leave both empty to use it every week." &&
        m.hintDay === "This rule only applies from the From date to the To date (both days included). Leave To empty to keep it on. Leave both empty to use it every week.", JSON.stringify({ c: m.hintCount, d: m.hintDay }));
    check("① + Add rule：Type 第一项 Allow gaps；选了 ⇒ From 必填（默认明天 11/26）、To 空、没有 Dates are saved… 小字、没有别的参数格",
      m.first === "Allow gaps — Gaps on these dates only warn; press Got it to save" && m.hintBefore && !m.hintAfter && m.from === "2026-11-26" && m.to === "" && !m.fromLabel && m.selects === 1 &&
        m.preview === "Gaps are allowed: press Got it to save a change that leaves nobody on · Nov 26, 2026 – no end date", JSON.stringify(m));
  });
  await maybe("① To 早于 From ⇒ 红字「To must be on or after From.」，不调 PUT rules；From 清空 ⇒「From is required for Allow gaps.」", async () => {
    const before = (await mockLog()).length;
    await evaluate("$setValue(document.querySelector('[data-rule-to]'), '2026-11-20'); return 1;");
    await evaluate("document.querySelector('[data-rule-from]').closest('form').requestSubmit(); return 1;");
    await sleep(300);
    const a = await evaluate("return document.querySelector('[data-rule-from]').closest('form').querySelector('[role=alert]')?.textContent ?? '';");
    await evaluate("$setValue(document.querySelector('[data-rule-to]'), ''); $setValue(document.querySelector('[data-rule-from]'), ''); return 1;");
    await evaluate("document.querySelector('[data-rule-from]').closest('form').requestSubmit(); return 1;");
    await sleep(300);
    const b = await evaluate("return document.querySelector('[data-rule-from]').closest('form').querySelector('[role=alert]')?.textContent ?? '';");
    const puts = (await mockLog()).slice(before).filter((l) => l.op === "rules");
    check("① To 早于 From ⇒ 红字「To must be on or after From.」，不调 PUT rules；From 清空 ⇒「From is required for Allow gaps.」", a === "To must be on or after From." && b === "From is required for Allow gaps." && puts.length === 0, JSON.stringify({ a, b, puts: puts.length }));
  });
  await maybe("① 填 Name + From 11/25、To 空 ⇒ PUT rules 带 {type allow_gaps, name, from, params {}}、没有 to；清单这行写名字 · Allow gaps 和 Nov 25, 2026 – no end date", async () => {
    const before = (await mockLog()).length;
    await evaluate("$setValue(document.querySelector('[data-rule-name-input]'), 'ZZ Test short-staffed'); $setValue(document.querySelector('[data-rule-from]'), '2026-11-25'); return 1;");
    await evaluate("document.querySelector('[data-rule-from]').closest('form').requestSubmit(); return 1;");
    await waitFor("!document.querySelector('[data-rule-name-input]')", 8000);
    const put = (await mockLog()).slice(before).find((l) => l.op === "rules");
    const r = put?.body?.rules?.find((x) => x.type === "allow_gaps");
    const row = await evaluate(`const rows = [...document.querySelectorAll('[data-rules-view] [data-rule-row]')];
      const row = rows.find((x) => x.querySelector('[data-rule-name]'));
      return row ? { name: row.querySelector('[data-rule-name]').parentElement.textContent.replace(/\\s+/g, ' ').trim(), win: row.querySelector('[data-rule-window]')?.textContent.trim(), state: row.querySelector('[data-rule-window]')?.dataset.ruleWindowState } : null;`);
    check("① 填 Name + From 11/25、To 空 ⇒ PUT rules 带 {type allow_gaps, name, from, params {}}、没有 to；清单这行写名字 · Allow gaps 和 Nov 25, 2026 – no end date",
      !!r && r.name === "ZZ Test short-staffed" && r.from === "2026-11-25" && !("to" in r) && JSON.stringify(r.params) === "{}" && r.enabled === true && put.body.rules.some((x) => x.id === "r2" && !("name" in x)) &&
        !!row && /^ZZ Test short-staffed\s*· Allow gaps/.test(row.name) && row.win === "Nov 25, 2026 – no end date" && row.state === "on",
      JSON.stringify({ r, row }));
  });
  await maybe("① 手机 390：加规则框不左右晃（From / To 一行一个）", async () => {
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await sleep(300);
    await evaluate("$btn('+ Add rule').click(); return 1;");
    await waitFor("document.querySelector('[data-rule-from]')", 5000);
    const m = await evaluate(`const f = document.querySelector('[data-rule-from]').getBoundingClientRect(), t = document.querySelector('[data-rule-to]').getBoundingClientRect();
      return { wide: document.documentElement.scrollWidth - window.innerWidth, stacked: t.top >= f.bottom - 1 };`);
    check("① 手机 390：加规则框不左右晃（From / To 一行一个）", m.wide <= 0 && m.stacked, JSON.stringify(m));
    await cdp("Emulation.clearDeviceMetricsOverride");
    await sleep(300);
  });

  // ── ② 已发布周 Save：空档在规则日子里 ⇒ Got it 框 ⇒ 带 ack_gaps=true 再存 ──
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [CANNOT, allowRule("2026-11-25")] });
  await openOverview();
  const fri = await openOn("2026-11-27");
  await maybe("② 已发布周删 Fri 11/27 Open、Save ⇒ 出 Got it 框（逐段 Fri 11/27 · nobody … — caused by your change to … Allowed by “ZZ Test short-staffed”），不出红字、还没存", async () => {
    if (!fri) throw new Error("no Fri 11/27 Open in the published week");
    await removeShift(fri);
    await evaluate("document.querySelector('[data-ov-save]').click(); return 1;");
    const ok = await waitFor("document.querySelector('[data-gap-ack]')", 8000);
    const m = await evaluate(`const d = document.querySelector('[data-gap-ack]').closest('[role=dialog]');
      return { title: d.querySelector('h2')?.textContent.trim(), rows: [...d.querySelectorAll('[data-gap-ack-row]')].map((r) => r.textContent.replace(/\\s+/g, ' ').trim()),
        note: d.querySelector('[data-gap-ack-note]')?.textContent.replace(/\\s+/g, ' ').trim(), btn: $btn('Got it', d)?.textContent.trim(), bg: getComputedStyle($btn('Got it', d)).backgroundColor,
        red: !!document.querySelector('[data-ov-save-error]'), unsaved: !!document.querySelector('[data-ov-unsaved]') };`);
    const ack = await ackSeen();
    check("② 已发布周删 Fri 11/27 Open、Save ⇒ 出 Got it 框（逐段 Fri 11/27 · nobody … — caused by your change to … Allowed by “ZZ Test short-staffed”），不出红字、还没存",
      ok && m.title === "This leaves a gap in coverage" && m.rows.length >= 1 && m.rows.every((r) => /^Fri 11\/27 · nobody .+ — caused by your change to .+'s Open shift\. Allowed by “ZZ Test short-staffed”$/.test(r)) &&
        m.note === "These days are covered by the Allow gaps rule “ZZ Test short-staffed”. Press Got it to save it anyway." && m.btn === "Got it" && m.bg === "rgb(59, 130, 246)" && !m.red && m.unsaved && ack.length === 0,
      JSON.stringify({ m, ack }));
  });
  await maybe("② 按 Got it ⇒ 同一个 range/changes 带 ack_gaps=true（保留 section）再发一次，绿字 Saved，框关掉", async () => {
    await evaluate("$btn('Got it', document.querySelector('[data-gap-ack]').closest('[role=dialog]')).click(); return 1;");
    const ok = await waitFor("document.querySelector('[data-ov-saved]') && !document.querySelector('[data-gap-ack]')", 10000);
    const ack = await ackSeen();
    const color = await evaluate("const s = document.querySelector('[data-ov-saved]'); return s ? getComputedStyle(s).color : null;");
    check("② 按 Got it ⇒ 同一个 range/changes 带 ack_gaps=true（保留 section）再发一次，绿字 Saved，框关掉",
      ok && ack.length === 1 && ack[0].path === "/api/schedule/range/changes" && green(color),
      JSON.stringify({ ack, color }));
  });
  await maybe("② 存好以后 Gaps 照样列：页顶 Gaps 栏、周标题栏 Gaps、Day timeline 那天都带「(allowed)」", async () => {
    await waitFor(`document.querySelector('[data-ov-week="${PUB}"] [data-gap-allowed]')`, 8000);
    const m = await evaluate(`const bar = document.querySelector('[data-ov-gaps]')?.textContent ?? '';
      const week = document.querySelector('[data-ov-week="${PUB}"] [data-gap-allowed]')?.textContent.trim();
      const c = document.querySelector('[data-ov-day-timeline]');
      c.querySelector('[data-ov-tl-week="${PUB}"]')?.click(); await new Promise((r) => setTimeout(r, 300));
      c.querySelector('[data-day-tab="2026-11-27"]')?.click(); await new Promise((r) => setTimeout(r, 300));
      return { bar: /Fri 11\\/27 .+ \\(allowed\\)/.test(bar), barText: bar, week, tl: c.querySelector('[data-gap-allowed]')?.textContent.trim() ?? null };`);
    check("② 存好以后 Gaps 照样列：页顶 Gaps 栏、周标题栏 Gaps、Day timeline 那天都带「(allowed)」", m.bar && m.week === "(allowed)" && m.tl === "(allowed)", JSON.stringify(m));
  });
  await maybe("③ 这周有空档、全在规则日子里：Publish again ⇒ 确认框键「Got it — Publish again」+ 说明句，按了 publish 带 ack_gaps=true（不带 allow_gaps）", async () => {
    const before = (await mockLog()).length;
    await evaluate(`document.querySelector('[data-ov-publish="${PUB}"]').click(); return 1;`);
    const ok = await waitFor("document.querySelector('[data-publish-gap-ack]')", 8000);
    const m = await evaluate(`const d = document.querySelector('[data-publish-gap-ack]').closest('[role=dialog]');
      return { note: document.querySelector('[data-publish-gap-ack]').textContent.replace(/\\s+/g, ' ').trim(), btn: !!$btn('Got it — Publish again', d), anyway: !!$btn('Publish again anyway', d) };`);
    await evaluate("$btn('Got it — Publish again', document.querySelector('[data-publish-gap-ack]').closest('[role=dialog]')).click(); return 1;");
    await waitFor("!document.querySelector('[data-publish-gap-ack]')", 10000);
    await sleep(500);
    const ack = await ackSeen();
    const pub = (await mockLog()).slice(before).filter((l) => /\/publish$/.test(l.path));
    check("③ 这周有空档、全在规则日子里：Publish again ⇒ 确认框键「Got it — Publish again」+ 说明句，按了 publish 带 ack_gaps=true（不带 allow_gaps）",
      ok && m.btn && !m.anyway && /Press Got it to publish anyway\.$/.test(m.note) && m.note.includes("“ZZ Test short-staffed”") &&
        ack.some((a) => a.path === `/api/schedule/weeks/${PUB}/publish`) && pub.every((l) => !(l.body && l.body.allow_gaps === true)),
      JSON.stringify({ m, ack, pub: pub.map((l) => l.body) }));
  });

  // ── ④ 不在规则日子里：照旧红字、不出 Got it ──
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [CANNOT, allowRule("2026-11-28", null, "ZZ Test weekend")] });
  await openOverview();
  await maybe("④ 规则从 11/28 起、删 Fri 11/27 Open ⇒ 不出 Got it 框，红字照旧（后端原话 + 逐段），没有 ack", async () => {
    const k = await openOn("2026-11-27");
    if (!k) throw new Error("no Fri 11/27 Open");
    await removeShift(k);
    await evaluate("document.querySelector('[data-ov-save]').click(); return 1;");
    const ok = await waitFor("document.querySelector('[data-ov-save-error] [data-rejected-gaps]')", 8000);
    const m = await evaluate(`const e = document.querySelector('[data-ov-save-error]'); return { ack: !!document.querySelector('[data-gap-ack]'), head: e?.textContent ?? '', lines: [...(e?.querySelectorAll('[data-rejected-gaps] li') ?? [])].map((l) => l.textContent.trim()) };`);
    const ack = await ackSeen();
    check("④ 规则从 11/28 起、删 Fri 11/27 Open ⇒ 不出 Got it 框，红字照旧（后端原话 + 逐段），没有 ack",
      ok && !m.ack && m.head.includes("This change would leave a gap in coverage, so it wasn't saved.") && m.lines.length >= 1 && m.lines.every((l) => /^Fri 11\/27, .+ is not covered — caused by your change to .+'s Open shift\.$/.test(l)) && ack.length === 0,
      JSON.stringify({ m, ack }));
  });
  await maybe("④ 一次改了两天（11/27 不在、11/28 在规则里）⇒ 红字逐段标：11/28 那段「(allowed)」，11/27 那段「Not in an Allow gaps rule — fill this one first.」", async () => {
    const k = await openOn("2026-11-28");
    if (!k) throw new Error("no Sat 11/28 Open");
    await removeShift(k);
    await evaluate("document.querySelector('[data-ov-save]').click(); return 1;");
    await sleep(400);
    await waitFor("[...document.querySelectorAll('[data-ov-save-error] [data-rejected-gaps] li')].some((l) => l.textContent.includes('11/28'))", 8000);
    const lines = await evaluate("return [...document.querySelectorAll('[data-ov-save-error] [data-rejected-gaps] li')].map((l) => l.textContent.trim());");
    const ack = await ackSeen();
    check("④ 一次改了两天（11/27 不在、11/28 在规则里）⇒ 红字逐段标：11/28 那段「(allowed)」，11/27 那段「Not in an Allow gaps rule — fill this one first.」",
      lines.some((l) => /^Sat 11\/28, .+ \(allowed\)$/.test(l)) && lines.some((l) => /^Fri 11\/27, .+ Not in an Allow gaps rule — fill this one first\.$/.test(l)) && !(await evaluate("return !!document.querySelector('[data-gap-ack]');")) && ack.length === 0,
      JSON.stringify({ lines, ack }));
  });

  // ── ⑤ 批假（总览的请假框）：按小时请假、已发布周、那天在规则里 ⇒ 顶班可不选；批 ⇒ 黄框 Got it ──
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [CANNOT, allowRule("2026-11-25")], approveGaps: [{ date: "2026-11-27", start_time: "15:00", end_time: "17:00" }] });
  await openOverview();
  await maybe("⑤ 请假框（Nadia Fri 11/27 3–5 PM，已发布周）打开，Approve 能按", async () => {
    await waitFor("document.querySelector('[data-ov-leave-block] [data-ov-leave-card]')", 8000);
    await evaluate("[...document.querySelectorAll('[data-ov-leave-block] [data-ov-leave-card]')].find((c) => c.textContent.includes('Nadia'))?.querySelector('[data-ov-leave-open]').click(); return 1;");
    const ok = await waitFor("document.querySelector('[data-leave-approve]') && !document.querySelector('[data-leave-approve]').disabled", 10000);
    check("⑤ 请假框（Nadia Fri 11/27 3–5 PM，已发布周）打开，Approve 能按", ok);
  });
  await maybe("⑤ 按 Approve ⇒ 后端 acknowledgeable ⇒ 黄框「Approving this leaves a gap in coverage: … Press Got it to approve anyway.」（不是红框），Approve 灰掉", async () => {
    await evaluate("document.querySelector('[data-leave-approve]').click(); return 1;");
    const ok = await waitFor("document.querySelector('[data-gap-ack-box]')", 8000);
    const m = await evaluate(`const b = document.querySelector('[data-gap-ack-box]'); return { t: b.innerText.replace(/\\s+/g, ' ').trim(), dis: document.querySelector('[data-leave-approve]').disabled, bg: getComputedStyle(b.querySelector('[data-gap-ack-got-it]')).backgroundColor };`);
    check("⑤ 按 Approve ⇒ 后端 acknowledgeable ⇒ 黄框「Approving this leaves a gap in coverage: … Press Got it to approve anyway.」（不是红框），Approve 灰掉",
      ok && /^Approving this leaves a gap in coverage: Fri 11\/27 · nobody .+ These days are covered by the Allow gaps rule “ZZ Test short-staffed”\. Press Got it to approve anyway\. Got it$/.test(m.t) && m.dis && m.bg === "rgb(59, 130, 246)" && (await ackSeen()).length === 0,
      JSON.stringify(m));
  });
  await maybe("⑤ 按 Got it ⇒ 同一个 approve（没有 cover）带 ack_gaps=true，框关掉", async () => {
    await evaluate("document.querySelector('[data-gap-ack-got-it]').click(); return 1;");
    const ok = await waitFor("!document.querySelector('[data-gap-ack-box]') && !document.querySelector('[data-leave-approve]')", 10000);
    const ack = await ackSeen();
    const a = ack.find((x) => x.path === "/api/schedule/leave-requests/71/approve");
    const dlg = await evaluate("return $dlg()?.innerText.slice(0, 600) ?? null;");
    check("⑤ 按 Got it ⇒ 同一个 approve（没有 cover）带 ack_gaps=true，框关掉", ok && !!a && !(a.body && a.body.cover), JSON.stringify({ ack, dlg }));
  });

  // ── ⑥ 批换班：Shift change requests 栏的框、Responses 卡 ──
  const SEED_MOVE = [{ week_start: "2026-11-29", id: 85, kind: "move", status: "pending", from: { employee_id: 4, name: "ZZ Test Jing" }, my_slot: { id: 99901, date: "2026-12-04", shift_type: "close", start_time: "13:00", end_time: "21:30" }, their_slot: null, peer: null, date: "2026-12-05", shift_type: "close", peer_timed_out: false, created_at: "2026-11-24T18:00:00+00:00", decided_at: null }];
  await ctl({ reset: true, viewer: "editor", canPublish: true, rules: [CANNOT, allowRule("2026-11-25")], approveGaps: [{ date: "2026-12-04", start_time: "13:00", end_time: "17:00" }],
    people: { "2026-11-29": [{ employee_id: 4, answer: "wants_changes" }] }, seedChange: SEED_MOVE });
  await openOverview();
  await maybe("⑥ Shift change requests 栏点一条 ⇒ Approve ⇒ 黄框「Approving this change leaves a gap in coverage: …」⇒ Got it ⇒ approve 带 ack_gaps=true", async () => {
    await evaluate("document.querySelector('[data-change-request=\"81\"]')?.click(); return 1;");
    if (!(await waitFor("document.querySelector('[data-request-approve]') && !document.querySelector('[data-request-approve]').disabled", 10000))) throw new Error("request dialog did not open");
    await evaluate("document.querySelector('[data-request-approve]').click(); return 1;");
    const ok = await waitFor("document.querySelector('[data-gap-ack-box]')", 8000);
    const m = await evaluate(`return { t: document.querySelector('[data-gap-ack-box]')?.innerText.replace(/\\s+/g, ' ').trim(), dis: document.querySelector('[data-request-approve]').disabled };`);
    await evaluate("document.querySelector('[data-gap-ack-got-it]').click(); return 1;");
    await waitFor("!document.querySelector('[data-gap-ack-box]')", 10000);
    await sleep(300);
    const ack = await ackSeen();
    check("⑥ Shift change requests 栏点一条 ⇒ Approve ⇒ 黄框「Approving this change leaves a gap in coverage: …」⇒ Got it ⇒ approve 带 ack_gaps=true",
      ok && /^Approving this change leaves a gap in coverage: Fri 12\/0?4 · nobody .+ Press Got it to approve anyway\. Got it$/.test(m.t || "") && m.dis && ack.some((a) => a.path === "/api/schedule/confirmation-requests/81/approve"),
      JSON.stringify({ m, ack }));
  });
  await maybe("⑥ Responses 卡 Approve ⇒ Got it 框「Approving this change leaves a gap in coverage」⇒ Got it ⇒ approve 带 ack_gaps=true、这条没了", async () => {
    await waitFor("document.querySelector('[data-responses] [data-approve=\"85\"]')", 8000);
    await evaluate("document.querySelector('[data-responses] [data-approve=\"85\"]').click(); return 1;");
    const ok = await waitFor("document.querySelector('[data-gap-ack]')", 8000);
    const m = await evaluate(`const d = document.querySelector('[data-gap-ack]').closest('[role=dialog]'); return { title: d.querySelector('h2')?.textContent.trim(), note: d.querySelector('[data-gap-ack-note]')?.textContent.replace(/\\s+/g, ' ').trim() };`);
    await evaluate("$btn('Got it', document.querySelector('[data-gap-ack]').closest('[role=dialog]')).click(); return 1;");
    const gone = await waitFor("!document.querySelector('[data-gap-ack]') && !document.querySelector('[data-approve=\"85\"]')", 10000);
    const ack = await ackSeen();
    check("⑥ Responses 卡 Approve ⇒ Got it 框「Approving this change leaves a gap in coverage」⇒ Got it ⇒ approve 带 ack_gaps=true、这条没了",
      ok && gone && m.title === "Approving this change leaves a gap in coverage" && m.note === "These days are covered by the Allow gaps rule “ZZ Test short-staffed”. Press Got it to approve it anyway." && ack.some((a) => a.path === "/api/schedule/confirmation-requests/85/approve"),
      JSON.stringify({ m, ack }));
  });

  // ── ⑦ How to use ──
  await maybe("⑦ How to use 多两句（原文，含 On a published week）", async () => {
    const t = await evaluate("return [...document.querySelectorAll('[data-how-to-use]')].map((x) => x.textContent).join(' ');");
    check("⑦ How to use 多两句（原文，含 On a published week）",
      t.includes("Allow gaps: when you are short-staffed, add an Allow gaps rule in Rules with a From date (To is optional; leave it empty to keep it on until you turn it off). On a published week, a change on those days that leaves nobody on shows the gaps and a Got it button; press Got it to save it anyway. Publishing, approving leave and approving shift changes work the same way. Gaps on other days in a published week still can’t be saved. Allowed gaps still show under Gaps, marked (allowed).") &&
        // G433（Annie「G433动手」）：换成 v3 ② 的原文 + ⑧ 请假那句。
        t.includes("Give a rule a Name so it is easy to find. Every rule can have From / To dates for a special period, such as holiday opening hours: it then only applies on those days (both included; leave To empty to keep it on). A rule about one day or one shift uses that day; rest between two shifts uses the later shift’s day. Rules that count days or hours (Days per week, Minimum / Maximum days on a shift, Weekly hours alert) still count whole Sunday–Saturday weeks; with dates, they count only the weeks fully inside them. A rule with no dates applies every week, as before.") &&
        t.includes("Approved full-day leave is left out of Days per week, Minimum / Maximum days on a shift and Weekly hours alert: each leave day lowers the minimum by one, and a maximum counts only the days worked, so a week with leave does not show “not enough days”. Leave by the hour is not a leave day, and requests still waiting for approval don’t count."));
  });

  // ── ⑧ 检查页：请假框 / 换班框（页面里拦 fetch） ──
  const harness = async (d) => {
    await goto(`${APP}/zz-g382-leave-harness?d=${d}`);
    const ok = await waitFor("document.querySelector('[role=dialog]')", 60000);
    await helpers();
    return ok;
  };
  await maybe("⑧ 检查页 · 没有 Allow gaps 规则的按小时请假：照旧要先选顶班人（红框、Approve 灰）", async () => {
    await harness("hour");
    await sleep(500);
    const m = await evaluate("return { red: !!document.querySelector('[data-need-cover]') && !document.querySelector('[data-cover-optional]'), dis: document.querySelector('[data-leave-approve]').disabled };");
    check("⑧ 检查页 · 没有 Allow gaps 规则的按小时请假：照旧要先选顶班人（红框、Approve 灰）", m.red && m.dis, JSON.stringify(m));
  });
  await maybe("⑧ 检查页 · 按小时请假、已发布周、那天在 Allow gaps 规则里 ⇒ 黄字「…pick who covers it, or approve without cover and press Got it.」、顶班默认 No cover、Approve 能按；按了 ⇒ 黄框 ⇒ Got it ⇒ 带 ack_gaps=true、没有 cover", async () => {
    await harness("hourallow");
    await sleep(500);
    const m = await evaluate(`return { t: document.querySelector('[data-cover-optional]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null, opt: document.querySelector('[data-cover-select]')?.selectedOptions[0]?.textContent.trim() ?? null,
      red: !!document.querySelector('[data-need-cover]:not([data-cover-optional])'), dis: document.querySelector('[data-leave-approve]').disabled };`);
    await evaluate("window.__gapAck = [{ date: '2026-11-27', start_time: '15:00', end_time: '17:00' }]; document.querySelector('[data-leave-approve]').click(); return 1;");
    const shown = await waitFor("document.querySelector('[data-gap-ack-box]')", 5000);
    const box = await evaluate("return document.querySelector('[data-gap-ack-box]')?.innerText.replace(/\\s+/g, ' ').trim() ?? '';");
    await evaluate("document.querySelector('[data-gap-ack-got-it]').click(); return 1;");
    await waitFor("document.querySelector('[data-closed]')", 5000);
    const calls = await evaluate("return window.__calls.filter((x) => /\\/approve/.test(x.url)).map((x) => ({ url: x.url, cover: x.body?.cover ?? null }));");
    check("⑧ 检查页 · 按小时请假、已发布周、那天在 Allow gaps 规则里 ⇒ 黄字「…pick who covers it, or approve without cover and press Got it.」、顶班默认 No cover、Approve 能按；按了 ⇒ 黄框 ⇒ Got it ⇒ 带 ack_gaps=true、没有 cover",
      /^This week is published\. Nobody else is on .+\. This day is in an Allow gaps rule: pick who covers it, or approve without cover and press Got it\.$/.test(m.t || "") && m.opt === "No cover" && !m.red && m.dis === false &&
        shown && /Allow gaps rule “Short-staffed”/.test(box) && calls.length === 2 && /ack_gaps=true/.test(calls[1].url) && calls[1].cover === null,
      JSON.stringify({ m, box, calls }));
  });
  await maybe("⑧ 检查页 · 规则日子里选了顶班人 ⇒ 照旧带 cover、不出黄框", async () => {
    await harness("hourallow");
    await sleep(500);
    await evaluate("window.__gapAck = null; $setValue(document.querySelector('[data-cover-select]'), '4'); return 1;");
    await sleep(200);
    await evaluate("document.querySelector('[data-leave-approve]').click(); return 1;");
    await sleep(500);
    const c = await evaluate("return window.__calls.filter((x) => /\\/approve/.test(x.url)).pop() ?? null;");
    check("⑧ 检查页 · 规则日子里选了顶班人 ⇒ 照旧带 cover、不出黄框", !!c && c.body?.cover?.employee_id === 4 && !/ack_gaps/.test(c.url), JSON.stringify(c));
  });
  await maybe("⑧ 检查页 · 黄框出来后改了时间 ⇒ 黄框收起、Approve 回来", async () => {
    await harness("hourallow");
    await sleep(500);
    await evaluate("window.__gapAck = [{ date: '2026-11-27', start_time: '15:00', end_time: '17:00' }]; document.querySelector('[data-leave-approve]').click(); return 1;");
    const shown = await waitFor("document.querySelector('[data-gap-ack-box]')", 5000);
    await evaluate(`const el = document.querySelector('[role=dialog] [aria-label="To"]'); await $sel(el, '16:30'); return 1;`);
    await sleep(400);
    const m = await evaluate("return { box: !!document.querySelector('[data-gap-ack-box]') };");
    check("⑧ 检查页 · 黄框出来后改了时间 ⇒ 黄框收起、Approve 回来", shown && !m.box, JSON.stringify({ shown, m }));
  });
  await maybe("⑧ 检查页 · 换班框（规则日子里）：Approve ⇒ 黄框 ⇒ Got it ⇒ 带 ack_gaps=true", async () => {
    await harness("reqallow");
    await sleep(500);
    await evaluate("window.__gapAck = [{ date: '2026-12-07', start_time: '11:30', end_time: '21:30' }]; document.querySelector('[data-request-approve]').click(); return 1;");
    const shown = await waitFor("document.querySelector('[data-gap-ack-box]')", 5000);
    const t = await evaluate("return document.querySelector('[data-gap-ack-box]')?.innerText.replace(/\\s+/g, ' ').trim() ?? '';");
    await evaluate("document.querySelector('[data-gap-ack-got-it]').click(); return 1;");
    await sleep(600);
    const calls = await evaluate("return window.__calls.filter((x) => /\\/approve/.test(x.url)).map((x) => x.url);");
    check("⑧ 检查页 · 换班框（规则日子里）：Approve ⇒ 黄框 ⇒ Got it ⇒ 带 ack_gaps=true",
      shown && /Allow gaps rule “Short-staffed”/.test(t) && calls.length === 2 && !/ack_gaps/.test(calls[0]) && /ack_gaps=true/.test(calls[1]), JSON.stringify({ t, calls }));
  });
}

async function main() {
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, "chrome-profile-ag")}`, "--window-size=1600,1000", "about:blank"]);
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
    if (msg.method === "Page.javascriptDialogOpening") {
      void cdp("Page.handleJavaScriptDialog", { accept: true });
      return;
    }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    }
  };
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: SELECT_HELPERS });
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
  process.exit(1);
});
