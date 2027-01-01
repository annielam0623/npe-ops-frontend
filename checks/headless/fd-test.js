// fd 套：司机手机页 /field/driver、Print version、只读预览（旧后台 /driver 原样搬，Annie 2026-12-31「动手」）。mock 用 fd-mock.js，不连真实后端、不真发。
const { spawn } = require("child_process");
const path = require("path");
// 选餐总开关现在的值：开 / 关各有一套检查。
const LUNCH_ON = /CONFIRM_LUNCH_ON: boolean = true/.test(require("fs").readFileSync(path.join(__dirname, "../../components/field/lunch-switch.ts"), "utf8"));
const HOWTO = LUNCH_ON ? 28 : 26;
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9333;
const results = [];
const check = (name, ok, detail = "") => { results.push(!!ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  → ${detail}` : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ctl = (b) => fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(b) });
const log = async () => (await fetch(`${MOCK}/__log`)).json();
let ws, seq = 0;
const pending = new Map();
const errors = [];
const cdp = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++seq, { resolve, reject }); ws.send(JSON.stringify({ id: seq, method, params })); });
async function ev(expr) {
  const r = await cdp("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function waitFor(expr, ms = 12000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await ev(`return !!(${expr});`)) return true; } catch {} await sleep(80); }
  return false;
}
const HELP = `
window.__confirm = []; window.__answer = true; window.confirm = (q) => { window.__confirm.push(q); return window.__answer; };
window.__msgs = []; addEventListener('message', (e) => window.__msgs.push(e.data));
window.$d = () => document.querySelector('dialog.dlg[open]');
window.$dtxt = () => $d() && [...$d().querySelectorAll('h2, .dlg-sub, .dlg-who, .dlg-err')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim()).join(' | ');
window.$ask = (id) => $d().querySelector('[data-ask="' + id + '"] button');
window.$crew = (root, t) => [...root.querySelectorAll('.crew')].find((e) => e.querySelector('h3').textContent.startsWith(t));
window.$say = (root) => { const e = root.querySelector('[data-lunch]'); return e && e.textContent.replace(/\\s+/g, ' ').trim(); };
window.$staff = (root) => { const e = $crew(root, 'Lunch for staff'); return e && [...e.querySelectorAll('.crew-r')].map((b) => b.textContent.trim() + (b.disabled ? '(off)' : '')).join('|'); };
window.$pick = async (root, who, meal) => { [...root.querySelectorAll('.crew-r')].find((b) => b.textContent.startsWith(who)).click(); await new Promise((r) => setTimeout(r, 80)); [...root.querySelectorAll('.crew-seg button')].find((b) => b.textContent === meal).click(); await new Promise((r) => setTimeout(r, 80)); };
window.$cl = (root) => { const b = root.querySelector('.bt-confirm'); return b.textContent + (b.disabled ? '(off)' : ''); };
window.$g = (id) => document.querySelector('.g[data-guest="' + id + '"]');
window.$s = (id) => document.querySelector('[data-segment="' + id + '"]');
window.$b = (root, t) => root && [...root.querySelectorAll('button, a')].find((b) => b.textContent.trim().startsWith(t));
window.$txt = (root, sel) => root?.querySelector(sel)?.textContent.replace(/\\s+/g, ' ').trim() ?? null;
window.$prog = (id) => $s(id).querySelector('[data-prog-pu]').textContent + '|' + $s(id).querySelector('[data-prog-ns]').textContent;
window.$on = (id, t) => $b($g(id), t).getAttribute('aria-pressed') === 'true';`;
const vw = (w) => cdp("Emulation.setDeviceMetricsOverride", { width: w, height: 844, deviceScaleFactor: 1, mobile: true });
async function open(c = {}, q = "", ready = "document.querySelector('.howto, .card, .retry')", page = "driver") {
  await ctl({ reset: true, ...c });
  await cdp("Page.navigate", { url: `${APP}/field/${page}${q}` });
  await sleep(150);
  const ok = await waitFor(ready);
  await sleep(150);
  return ok;
}
const posts = async (p) => (await log()).filter((e) => e.path === `/driver/api/${p}`);
const last = async (p) => JSON.stringify((await posts(p)).at(-1)?.body);
const flat = "document.documentElement.scrollWidth <= innerWidth";

async function run() {
  await vw(390);
  // ── Morning Relay ──
  await open({ segs: [10], availability: true, others: true }, "?date=2026-12-31");
  check("打开：不套后台外框，NPE + Driver + Sign out；Good morning、日期；没有 My availability（后端说有也不出）；标题", await ev("return !document.querySelector('[data-app-topbar], [data-shortcut-strip]') && $txt(document, '.brand') === 'NPEDriver' && $txt(document, 'h1') === 'Good morning, ZZ Test Driver' && $txt(document, '.date') === 'Thursday, December 31' && !document.body.textContent.includes('My availability') && !document.querySelector('.date-note') && document.title === 'Today — NPE Driver';"));
  check("网址的日期原样交给 GET /driver/api/day；全站 /api/me 回 401 也不被带走", (await posts("day")).every((e) => e.query === "?date=2026-12-31") && await ev("return location.pathname === '/field/driver';"));
  check("relay 摘要卡：人数、站数、时间段、车号、进度；助理一行；一段时不出标题行", await ev("return $txt($s(10), '.sum-row') === '15 pax2 pickups3:55 AM – 4:10 AM2415' && $txt($s(10), '.sum-prog') === 'Picked up 5/15 · 1 no show' && $txt($s(10), '.seg-crew') === 'Relay assistant: ZZ Test Helper' && !$s(10).querySelector('.seg-title');"));
  check("分站：时间、酒店、上车点、人数、bookings；客人行 = 名字、人数、order_line、签到", await ev("return $txt($s(10), '.stn-h') === '3:55 AMExcaliburTour lobby, lower level93 bookings' && $txt($g(101), '.g-row') === 'Zoe Alvarez3 paxZZ-101 - WR - 2457=AChecked in3:41 AM' && $txt($g(102), '.g-ci') === 'Not checked in–' && document.querySelectorAll('.stn-a, .stn-b').length === 2;"));
  check("Call / WhatsApp：美国号都能点；英国号 Call 灰、WhatsApp 能点；坏号码只有灰 Call；没号码只有 Text", await ev("const f = (id) => [...$g(id).querySelectorAll('.b-call, .b-wa, .b-text')].map((e) => e.textContent + ':' + (e.getAttribute('href') || (e.tagName === 'BUTTON' ? 'on' : 'off'))).join(' '); return [101, 102, 103, 105].map(f).join(' / ');") === "Call:tel:+17025550100 WhatsApp:https://wa.me/17025550100 Text:on / Call:off WhatsApp:https://wa.me/442079460000 Text:on / Call:off Text:on / Text:on");
  check("大巴色条：自己的带人数，空一行，其他大巴不带人数", await ev("return [...document.querySelectorAll('.bus-bar, .bus-gap')].map((e) => e.textContent).join('|') === 'Antelope: Yan + Lankun - 2457 10 pax|BZ: Jimmy - 2415=B 5 pax||West Rim: Sam - 2656';"));
  check("Farm out 单独一栏：没有电话、没有键", await ev("const f = document.querySelector('.gl-farm'); return $txt(f, '.gl-head') === 'Farm out — hand off, not our bus2 to pick up' && $txt(f, '.g.farm') === '4:20 AMZeno Ito2LuxorZZ Partner TourZZ-190' && !f.querySelector('button, a');"));
  check("Other vehicles", await ev("return $txt(document, '.others') === '2900ZZ Test Otherview1 stopZZ Test Thirdview3 stops';"));
  check("How to use 条数对，不再讲 Send message / Add receipt / lunch row", await ev(`return document.querySelectorAll('.howto li').length === ${HOWTO} && !/Send message|Send update|receipt|lunch row/i.test(document.querySelector('.howto').textContent);`));
  for (const w of [360, 390]) { await vw(w); check(`手机 ${w}：整页不左右晃`, await ev(`return ${flat};`)); }
  await ev("$b($g(101), 'Picked up').click();");
  check("标 Picked up：进度马上变；存 guest_id + state + 正在看的日期", await waitFor("$prog(10) === '8|1' && $on(101, 'Picked up')") && await last("relay-status") === '{"guest_id":101,"state":"picked_up","date":"2026-12-31"}');
  await ev("$b($g(101), 'No show').click();");
  check("改成 No show", await waitFor("$prog(10) === '5|4' && !$on(101, 'Picked up') && $on(101, 'No show')"));
  await ev("$b($g(101), 'No show').click();");
  check("再按一次 = 取消", await waitFor("$prog(10) === '5|1'") && await last("relay-status") === '{"guest_id":101,"state":null,"date":"2026-12-31"}');
  await ctl({ fail: { relay: { status: 400, detail: "You can only mark guests on the day." } } });
  await ev("$b($g(101), 'Picked up').click();");
  check("没存上：红字写后端原话，键不变", await waitFor("$txt($s(10), '.gl-err') === 'You can only mark guests on the day.'") && await ev("return !$on(101, 'Picked up') && !$b($g(101), 'Picked up').disabled;"));
  await ctl({ fail: { relay: { status: 502 } } });
  await ev("$b($g(101), 'Picked up').click();");
  check("后端没给原因：Could not save. Check your signal and try again.", await waitFor("$txt($s(10), '.gl-err') === 'Could not save. Check your signal and try again.'"));
  await open({ segs: [70], role: "Relay assistant" });
  check("relay 没客人：No guests for this vehicle yet.，标题行带车号；只当助理 = Relay assistant", await ev(`return $txt($s(70), '.seg-empty') === 'No guests for this vehicle yet.' && $txt($s(70), '.seg-title') === 'Morning RelayMorning Relay7:00 AM2415' && $txt(document, '.tag') === 'Relay assistant' && !document.body.textContent.includes('My availability') && document.querySelectorAll('.howto li').length === ${HOWTO};`));

  await open({ segs: [10], checkinsFailed: true });
  check("签到时间读不出来：写没读到，不写 Not checked in；名单照给", await ev("return $txt($s(10), '.gl-warn') === 'Check-in times could not be loaded. Refresh the page, or call dispatch.' && $txt($g(101), '.g-ci') === 'Check-in not loaded–' && !document.querySelector('.day').textContent.includes('Not checked in') && !!$b($g(101), 'Picked up');"));

  // ── 普通司机 ──
  await open({ segs: [20] });
  check("普通司机的卡片：不写时间段；餐格 Lunch total + 各口味；进度；红条、黄字", await ev("return $txt($s(20), '.tc-big') === '12pax · 4 pickup stops' && $txt($s(20), '.lunch-bar') === '7 Lunch total5 Turkey0 Veggie2 Roast Beef2 No lunch' && $txt($s(20), '.tprog') === 'GuestsBoarded 0 / 12 · 0 no show' && $txt($s(20), '.np-bar') === '2 guests are marked No show on relay. Please confirm they are at TI.' && $txt($s(20), '.gl-warn') === '2 orders on this tour have no bus yet and are not listed here. Call dispatch.';"));
  check("按节的块写节名，客人行写酒店；shuttle 块写时间地点、客人行不写酒店；没有一键 / 改餐 / 自费键", await ev("return $txt($g(201), '.g-sub') === 'ZZ-201 · WRExcalibur3 Adult1 B 2 T' && $txt($g(203), '.g-hotel') === 'Pickup not set' && !$g(205).querySelector('.g-hotel') && $txt($s(20), '.stn-b .stn-line') === '6:45 AMTreasure IslandShuttle out' && !!$g(204).querySelector('.lunch-def') && $txt($g(203), '.g-relay-ns') === 'Not picked up at hotel' && !document.querySelector('.bt-all, .chg, .cm, .lunch-keys');"));
  await ev("$b($g(205), 'Boarded').click(); $b($g(206), 'Boarded').click();");
  check("往返的返程行不重复算人", await waitFor("$on(205, 'Boarded') && $on(206, 'Boarded') && $prog(20) === '2|0'"));
  let reads = (await posts("day")).length;
  await ev("$b($g(202), 'No show').click();");
  check("带餐客人标 No show：重读名单，餐 7 → 4；存 guest_id + state", await waitFor("$txt($s(20), '.lb-total') === '4 Lunch total' && $prog(20) === '2|4'") && (await posts("day")).length === reads + 1 && await last("boarding") === '{"guest_id":202,"state":"no_show"}');
  await ctl({ dayFail: true });
  await ev("$b($g(201), 'No show').click();");
  check("存好但名单没重读成功：名单留着，写数字可能是旧的 + Refresh", await waitFor("$txt(document, '.stale-note p') === 'Your change was saved, but the page could not refresh. The totals may be old.'") && await ev("return $on(201, 'No show') && !!$s(20);"));
  await ctl({ dayFail: false });
  await ev("$b(document, 'Refresh').click();");
  check("按 Refresh 好了", await waitFor("!document.querySelector('.stale-note') && $txt($s(20), '.lb-total') === '1 Lunch total'"));
  await open({ segs: [20], patch: { 20: { blocks: [], unplaced: 0 } } });
  check("名单是空的：No guests on this vehicle.", await ev("return $txt($s(20), '.gl .seg-empty') === 'No guests on this vehicle.' && $txt($s(20), '.gl-count') === '0 / 0 on board';"));

  // ── 有单独导游：只看数字 ──
  await open({ segs: [30] });
  check("有单独导游：四格数字、说明、shuttle 块；没有名单、没有 Messages；也不去读消息", await ev("return $txt($s(30), '.tc-big') === '41pax on this bus' && $txt($s(30), '.tc-veh') === '2656ZZ Test AntelopeGuide: ZZ Test GuidePrint version' && $txt($s(30), '.tc-stats') === '9Already on board from your relay12Board at Treasure Island18From other relay cars2No show (from guide)' && $txt($s(30), '.tc-note') === 'Your guide ZZ Test Guide has the guest list and contacts the guests.' && $txt($s(30), '.gl-warn') === '1 order on this tour has no bus yet and is not counted here. Call dispatch.' && document.querySelectorAll('.stn').length === 1 && !document.querySelector('.g, .b-text') && document.querySelectorAll('.tab').length === 1;") && (await posts("messages/inbox")).length === 0);

  check("后端没给 driver_lunch ⇒ 不出 Your lunch", await ev("return !$crew($s(30), 'Your lunch');"));
  const mine = { waiting: [{ state: "waiting", meal: null, by: "guide", by_name: "ZZ Test Maria Lopez" }, "Your guide has not confirmed lunch yet."], picked: [{ state: "picked", meal: "beef", by: "guide", by_name: "ZZ Test Maria Lopez" }, "Beef · picked by ZZ Test Maria Lopez"],
    office: [{ state: "picked", meal: "veggie", by: "office", by_name: "" }, "Veggie · entered by the office"], none: [{ state: "not_picked", meal: null, by: "guide", by_name: "ZZ Test Maria Lopez" }, "No meal picked. Ask your guide."] };
  for (const [k, [driverLunch, text]] of Object.entries(mine)) {
    await open({ segs: [30], patch: { 30: { driverLunch } } });
    if (!LUNCH_ON) check(`Your lunch（${k}）：总开关关着，不出`, await ev("return !$crew($s(30), 'Your lunch');"));
    else check(`Your lunch（${k}）：${text}，只能看`, await ev(`return $crew($s(30), 'Your lunch').textContent === ${JSON.stringify("Your lunch" + text)} && !$crew($s(30), 'Your lunch').querySelector('button');`), await ev("return $crew($s(30), 'Your lunch')?.textContent;"));
  }

  // ── 司兼导 ──
  await open({ segs: [40] });
  check("司兼导：卡片同导游页（时间段、餐格、对不上的红字、餐馆），客人第一行带票种", await ev("return $txt($s(40), '.tc-big') === '12pax · 4 pickup stops5:30 AM – 6:45 AM' && $txt($s(40), '.lunch-bar') === '7Lunch total2Roast Beef5Turkey0Veggie' && $txt($s(40), '.mm') === \"Lunch doesn't match pax · 1 guest — marked red below\" && $txt($s(40), '.rest') === 'Lunch · ZZ Test Diner📍 1 Test Road, Tusayan, AZ' && $txt($g(402), '.gx-l1') === 'Brown / Zed4 pax2 Adult 2 ChildZZ-4021 B 2 T1 short✎ Change';"));
  if (LUNCH_ON) check("两个键一排：All guests boarded + Confirm lunch；没有 Send message、餐馆 Call、Add receipt；Changed 一行", await ev("return [...$s(40).querySelector('.all-on').children].map((e) => e.textContent.trim()).join('|') === 'All guests boarded|Confirm lunch' && !/Send message|Add receipt/.test($s(40).textContent) && ![...$s(40).querySelectorAll('a[href^=tel]')].some((a) => !a.closest('.g')) && $txt($g(404), '.by') === 'Changed by Maria at 9:44 AM · was 1 B';"));
  else check("只有 All guests boarded，没有 Confirm lunch（先不做）；没有 Send message、餐馆 Call、Add receipt；Changed 一行", await ev("return [...$s(40).querySelector('.all-on').children].map((e) => e.textContent.trim()).join('|') === 'All guests boarded' && !/confirm lunch|Confirmed by|confirm again/i.test(document.body.textContent) && !document.querySelector('.bt-confirm, .lc-meta, .lc-err') && !/Send message|Add receipt/.test($s(40).textContent) && ![...$s(40).querySelectorAll('a[href^=tel]')].some((a) => !a.closest('.g')) && $txt($g(404), '.by') === 'Changed by Maria at 9:44 AM · was 1 B';"));
  for (const w of [360, 390]) {
    await vw(w);
    if (!LUNCH_ON) check(`手机 ${w}：一键占满一排，字不溢出、不折行`, await ev("const a = $s(40).querySelector('.bt-all'), box = a.parentElement; return Math.abs(a.getBoundingClientRect().width - (box.clientWidth)) < 1 && box.children.length === 1 && a.scrollWidth <= a.clientWidth && new Set([...(() => { const t = document.createRange(); t.selectNodeContents(a); return t; })().getClientRects()].map((r) => Math.round(r.top))).size === 1 && document.documentElement.scrollWidth <= innerWidth;"));
  }
  check("没有 optional 键：没标的、已经填过的、Paid 的都不出，How to use 也不讲", await ev("return !document.querySelector('.cm, .cm-b, .cm-form') && !/Helicopter|Air tour|Walking Tour|add-on/i.test(document.body.textContent);"));
  await ev("$b($g(401), 'No show').click();");
  check("标 No show：没有 optional 键", await waitFor("$on(401, 'No show')") && await ev("return !$g(401).querySelector('.cm-b');"));
  await ev("$b($g(401), 'Boarded').click();");
  check("标 Boarded：也没有 optional 键", await waitFor("$on(401, 'Boarded')") && await ev("return !document.querySelector('.cm, .cm-b, .cm-form') && !/Helicopter|Air tour|Walking Tour|add-on/i.test(document.body.textContent);"));
  await open({ segs: [40] });
  // 客人那排五个键：每个键的字都在键里、一行、不被卡片切掉（标了 ✓ / ✗ 更宽，也要放得下）。
  const KEYS = "[...document.querySelectorAll('.g-btns')].flatMap((row) => { const box = row.getBoundingClientRect(); return [...row.children].filter((k) => { const t = document.createRange(); t.selectNodeContents(k); const r = t.getBoundingClientRect(), b = k.getBoundingClientRect(); return b.right > box.right + 0.5 || b.left < box.left - 0.5 || k.scrollWidth > k.clientWidth || r.left < b.left || r.right > b.right || new Set([...t.getClientRects()].map((x) => Math.round(x.top))).size > 1; }).map((k) => k.closest('.g').dataset.guest + k.textContent); })";
  await open({ segs: [10, 20, 40] });
  await ev("$b($g(401), 'Boarded').click(); $b($g(402), 'No show').click();");
  await waitFor("$on(401, 'Boarded') && $on(402, 'No show')");
  for (const w of [320, 360, 375]) {
    await vw(w);
    check(`手机 ${w}：Call / WhatsApp / Text / Boarded / No show 五个键的字都完整，在一排里`, await ev(`return $g(401).querySelectorAll('.g-btns > *').length === 5 && ${KEYS}.length === 0;`), await ev(`return ${KEYS}.join(' ');`));
  }
  await vw(390);
  await open({ segs: [40] });
  await ev("$s(40).querySelector('.bt-all').click();");
  check("司兼导一键：同一个弹框，列出 relay 没接到的", await waitFor("$dtxt() === 'Is everyone on the bus now? | No show by relay: | Chen / Zara · 2 paxNo show'"), await ev("return $dtxt();"));
  await ev("$b($d(), 'Not yet').click();");
  check("Not yet 不存", await waitFor("!$d()") && !(await posts("boarding/all")).length);
  await ev("$s(40).querySelector('.bt-all').click();"); await waitFor("$d()");
  await ev("$ask(403).click();"); await ev("$b($d(), 'Yes, confirm').click();");
  check("点了 No show 的存 No show，其余 Boarded，键变灰", await waitFor("!$d() && $prog(40) === '10|2' && $s(40).querySelector('.bt-all').disabled && $on(403, 'No show')") && await last("boarding") === '{"guest_id":403,"state":"no_show"}' && await last("boarding/all") === '{"guest_ids":[401,402,404,405,406],"relay_no_show_ids":[]}');
  await ev("$b($g(401), '✎').click();");
  await waitFor("$g(401).querySelector('.ed')");
  await ev("$g(401).querySelectorAll('.ctr button')[1].click();");
  await waitFor("$txt($g(401), '.tot').startsWith('Total: 4')");
  await ev("$g(401).querySelectorAll('.ctr button')[2].click();");
  await waitFor("$txt($g(401), '.tot') === 'Total: 3 / 3'");
  await ev("$b($g(401), 'Save').click();");
  check("改餐存到 /driver/api/lunch", await waitFor("$txt($g(401), '.gx-lunch') === '2 B 1 T' && !$g(401).querySelector('.ed')") && await last("lunch") === '{"guest_id":401,"beef":2,"turkey":1,"veggie":0}' && !(await log()).some((e) => /commission/.test(e.path)));
  if (LUNCH_ON) {
  check("司兼导：只有一行 Driver Guide", await ev("return $staff($s(40)) === 'Driver GuideChoose ▾';"), await ev("return $staff($s(40));"));
  await ev("await $pick($s(40), 'Driver Guide', 'Turkey'); $s(40).querySelector('.bt-confirm').click();"); await waitFor("$s(40).querySelector('.crew-go')"); await ev("$s(40).querySelector('.crew-go').click();");
  check("Confirm lunch 存到 /driver/api/lunch/confirm，带 staff", await waitFor("$say($s(40))?.startsWith('Lunch · ConfirmedConfirmed by ZZ Test Driver at 5:18 AM') && $cl($s(40)) === 'Confirmed(off)'") && await last("lunch/confirm") === '{"assignment_id":40,"staff":[{"name":"ZZ Test Tom Reed","role":"driver_guide","meal":"turkey"}]}', await last("lunch/confirm"));
  await ctl({ cutoff: true });
  await ev("$b($g(404), 'No show').click();");
  check("司兼导过了 5:40：Locked，改餐灰，No show 照样能标", await waitFor("$cl($s(40)) === 'Locked(off)' && $b($g(401), '✎').disabled && $on(404, 'No show')"));
  } else {
  await ctl({ cutoff: true, patch: { 40: { confirm: { by: "ZZ Test Guide", at: "5:18 AM", guests: { turkey: 5, veggie: 0, beef: 2, total: 7 }, staff: null, noShow: 2 } } } });
  await cdp("Page.reload"); await sleep(300); await waitFor("$s(40)");
  check("后端说已经确认过：也不出 Confirmed by …；没碰过 lunch/confirm", await ev("return !/confirm lunch|Confirmed by|confirm again/i.test(document.body.textContent) && !document.querySelector('.bt-confirm, .lc-meta, .lc-err, .crew') && !$b($g(401), '✎').disabled;") && !(await log()).some((e) => e.path.endsWith("lunch/confirm")));
  }
  check("没碰过发餐馆 / 小票的接口", !(await log()).some((e) => /restaurant|receipt/.test(e.path)));
  await open({ segs: [40], patch: { 40: { dg_hidden: ["name", "ticket", "lunch"] } } });
  check("按团关掉名字 / 票种 / 餐：单号当标题，✎ Change 照旧", await ev("return $txt($g(402), '.gx-l1') === 'ZZ-4024 pax✎ Change' && !$g(404).querySelector('.by');"));

  await open({ segs: [40], patch: { 40: { dg_hidden: ["name", "order"] } } });
  await waitFor("document.querySelector('.tab b')");
  check("名字和单号都关掉：写 Guest，没读的短信照样在行里", await ev("return $txt($g(401), '.gx-n') === 'Guest' && !$g(401).querySelector('.gx-o') && !$g(401).textContent.includes('ZZ-401') && $txt($g(401), '.g-msg') === 'GUESTIs lunch at noon?';"));
  await ev("$g(401).querySelector('.b-text').click();");
  check("单号关掉时 Text 照样打开这位客人的对话", await waitFor("$txt(document, '.m.in')?.startsWith('Is lunch at noon?')") && await ev("return document.querySelector('.thd-call').getAttribute('href') === 'tel:+17025550100';") && await last("messages/read") === '{"order_number":"ZZ-401","date":"2026-12-31"}');

  // ── 一天多段 / 没名单 / 没排班 ──
  await open({ segs: [10, 30, 50, 60, 20] });
  check("一天多段：每段一行标题；没摘要卡的带车号；卡片里不再写团名", await ev("return [...document.querySelectorAll('.seg-title')].map((e) => e.textContent).join('|') === 'Morning RelayMorning Relay3:45 AM – 5:00 AM|Bus TourZZ Test Antelope7:00 AM|Bus TourZZ Test Zion7:00 AM2801|Tour not set2802|Bus TourZZ Test West Rim7:00 AM' && !!$s(60).querySelector('.pending') && !$txt($s(20), '.tc-veh').includes('West Rim');"));
  check("名单没传：站点清单 + 一句说明；没有站点也写清楚", await ev("return $txt($s(50), '.stops') === '1ExcaliburTour lobby2Luxor' && $txt($s(50), '.seg-pending') === 'Guest list not uploaded yet. It will appear here once dispatch uploads it.' && $txt($s(60), '.seg-empty') === 'No stops assigned to this run yet.' && $txt($s(60), '.seg-pending') === 'Guest list is not connected yet — it will appear here.';"));
  check("多段时有 Messages，手机上不左右晃", await ev(`return document.querySelectorAll('.tab').length === 2 && ${flat};`));
  await open({ segs: [10, 50, 20], loadFailed: 20 });
  check("一段名单读失败：写读不出来 + Try again，不写还没上传；别的段照常", await ev("return $txt($s(20), '.gl-err') === 'Could not load the guest list for this run. Try again, or call dispatch.' && !$s(20).textContent.includes('not uploaded') && !!$g(101) && $txt($s(50), '.seg-pending').startsWith('Guest list not uploaded yet.');"));
  await ctl({ loadFailed: 0 });
  await ev("$b($s(20), 'Try again').click();");
  check("按 Try again：名单出来了", await waitFor("!!$g(201)"));
  await open({ segs: [10], loadFailed: 10 });
  check("relay 名单读失败：站点照给，不写 not connected yet", await ev("return $txt($s(10), '.stops') === '1ExcaliburTour lobby' && $txt($s(10), '.gl-err').startsWith('Could not load the guest list') && !$s(10).querySelector('.seg-pending');"));
  await open({ segs: [] });
  check("没排班：Nothing scheduled today", await ev("return $txt(document, '.empty') === 'Nothing scheduled todayYou have no runs assigned for Thursday, December 31.If that looks wrong, call dispatch.';"));

  // ── 明天 / 过去 ──
  await open({ segs: [10, 20, 40], day: "tomorrow" }, "?date=2027-01-01");
  check("明天的链接：说明、Opens on …；当天的键都灰；Call / WhatsApp / Text 能用", await ev("const off = [...document.querySelectorAll('.b-on, .b-no, .bt-all, .bt-confirm, .crew-r, .chg, .cm-b')]; return $txt(document, '.date-note') === 'This is your plan for Friday, January 1. You can mark guests on the day.' && document.querySelectorAll('.lock-note').length === 3 && $txt(document, '.lock-note') === 'Opens on Fri Jan 1 — the grey buttons work on the day.' && off.length > 30 && off.every((b) => b.disabled) && !!$g(101).querySelector('a.b-call') && !$g(101).querySelector('.b-text').disabled;"));
  await ev("$g(102).querySelector('.b-text').click();");
  check("明天打开对话：能看，不能发，写明原因", await waitFor("$txt(document, '.m-hint') === 'You can send messages on the day of the run.'") && await ev("return !document.querySelector('.qb');"));
  await open({ segs: [10, 20, 40], day: "past" });
  check("过去的日子：没有 Picked up / Boarded / No show / 改餐，只有 Call / WhatsApp / Text", await ev("return !document.querySelector('.b-on, .b-no, .chg') && !!$g(101).querySelector('a.b-call') && !!$g(101).querySelector('.b-text');"));

  // ── Messages ──
  await open({ segs: [10] });
  await waitFor("document.querySelector('.tab b')");
  check("没读的短信：标签红数字、行内白底短信（字原样写、不当 HTML）、Text 红点；读过的没有", await ev("return $txt(document, '.tab b') === '1' && $txt($g(102), '.g-msg') === 'GUESTWe are at the wrong door <b>help</b>' && !!$g(102).querySelector('.b-text.dot') && !$g(104).querySelector('.g-msg, .dot');"));
  await ev("$b(document, 'Messages').click();");
  check("收件箱：名字、时间、地点、最后一句；底色同 Routes 那一块；名单藏起来", await waitFor("document.querySelectorAll('.th').length === 2") && await ev("const t = [...document.querySelectorAll('.th')]; return t[0].textContent === 'Zed Brown3:58 AMExcalibur · 3:55 AM · 4 paxWe are at the wrong door <b>help</b>' && t[1].textContent.includes('You: I have arrived') && t[0].className === 'th gr un' && t[1].className === 'th' && $s(10).offsetParent === null;"));
  await ev("document.querySelector('.th').click();");
  check("对话：办公室灰底带名字、客人白底 via web；顶上有名字地点；英国号没有 Call", await waitFor("document.querySelectorAll('.m').length === 2") && await ev("const m = [...document.querySelectorAll('.m')]; return m[0].className === 'm office' && $txt(m[0], 'small') === 'Maria · 3:20 AM' && m[1].className === 'm in' && $txt(m[1], 'small') === '3:58 AM · via web' && $txt(document, '.thd-who') === 'Zed BrownExcalibur · 3:55 AM' && !document.querySelector('.thd-call');"));
  check("点开就算已读：标签数字没了，行内短信和红点也没了", await waitFor("!document.querySelector('.tab b')") && await ev("return !$g(102).querySelector('.g-msg, .dot');") && await last("messages/read") === '{"order_number":"ZZ-102","date":"2026-12-31"}');
  check("快捷回复两条，换行照样分行；打开时什么都没发", await ev("return document.querySelectorAll('.qb button').length === 2 && getComputedStyle(document.querySelector('.qb button')).whiteSpace === 'pre-line';") && (await posts("messages/send")).length === 0);
  await ctl({ sendDelay: 400 });
  await ev("const b = $b(document.querySelector('.qb'), 'I have arrived'); b.click(); b.click(); $b(document.querySelector('.qb'), \"I can't\").click();");
  check("连点三下只发一次；发的时候键灰掉；发完出蓝底一条", await waitFor("document.querySelectorAll('.m.out').length === 1 && !document.querySelector('.qb button').disabled") && (await posts("messages/send")).length === 1 && await last("messages/send") === '{"order_number":"ZZ-102","reply_id":1,"date":"2026-12-31"}');
  check("快捷回复发出后还停在这个对话里：最后一条就是刚发的那句 + You · 时间，来信都还在，没跳回收件箱", await ev("const m = [...document.querySelectorAll('.msgs .m')], l = m.at(-1); return m.length === 3 && l.className === 'm out' && l.firstChild.textContent === 'I have arrived at your pickup point.' && $txt(l, 'small') === 'You · 4:05 AM' && $txt(document, '.thd-who b') === 'Zed Brown' && !document.querySelector('.th');"));
  await ctl({ sendDelay: 0, sendMode: "nomap" });
  await ev("$b(document.querySelector('.qb'), \"I can't\").click();");
  check("拿不到车的位置：Sent without bus map", await waitFor("$txt(document, '.mnote') === 'Sent without bus map: bus location not available.'"));
  await ctl({ sendMode: "failed" });
  await ev("$b(document.querySelector('.qb'), 'I have').click();");
  check("没发出去：那条写 not delivered，红字叫他打电话", await waitFor("$txt(document, '.gl-err') === 'The text did not go through. Call the guest or the office.'") && await ev("return $txt(document, '.m.out.failed small') === 'You · 4:05 AM · not delivered';"));
  await ctl({ sendMode: 500 });
  await ev("$b(document.querySelector('.qb'), 'I have').click();");
  check("发送报错：写后端原话，键还能按", await waitFor("document.querySelector('.gl-err')?.textContent === 'Could not save the message. Call the office.' && !document.querySelector('.qb button').disabled"));
  await ev("document.querySelector('.thd-back').click();");
  await waitFor("document.querySelectorAll('.th').length === 2");
  await ev("$b(document, 'Routes').click(); $g(101).querySelector('.b-text').click();");
  check("没有对话的客人：No messages from this guest yet.；Call 用行里的号码", await waitFor("$txt(document, '.mnote') === 'No messages from this guest yet.'") && await ev("return document.querySelector('.thd-call').getAttribute('href') === 'tel:+17025550100';"));
  await open({ segs: [10], noMessages: true });
  await ev("$b(document, 'Messages').click();");
  check("没有消息：No messages from your guests yet.", await waitFor("$txt(document, '.m-empty') === 'No messages from your guests yet.'"));
  await open({ segs: [10], inboxDelay: 2500 });
  check("Messages 晚到：名单先出来，能标", await ev("return !!$g(101) && !document.querySelector('.tab b') && !$b($g(101), 'Picked up').disabled;") && await waitFor("$txt(document, '.tab b') === '1'"));
  await open({ segs: [10], inbox: 500, templates: 500 });
  check("Messages 读失败：名单照常、不出红字", await ev("return !!$g(101) && !document.querySelector('.gl-err, .tab b');"));
  await ev("$b(document, 'Messages').click();");
  check("点进 Messages 才写红字", await waitFor("$txt(document, '.gl-err') === 'Could not load messages. Check your signal and try again.'"));
  await ctl({ inbox: 0, templates: 0 });
  await ev("$b(document, 'Routes').click(); $b(document, 'Messages').click();");
  await waitFor("document.querySelector('.th')");
  await ev("document.querySelector('.th').click();");
  check("快捷回复第一次没读到：打开对话时再读一次", await waitFor("document.querySelectorAll('.qb button').length === 2"));
  await open({ segs: [10], thread: 502 });
  await ev("$g(102).querySelector('.b-text').click();");
  check("对话读失败：红字，不算已读", await waitFor("$txt(document, '.gl-err') === 'Could not load. Check your signal and try again.'") && (await posts("messages/read")).length === 0);

  // ── 进不来 / 读不到 ──
  await open({ auth: "expired" }, "?date=2026-12-31");
  check("链接过期：This link has expired，Sign in 带着这一页的网址", await ev("return $txt(document, '.card h1') === 'This link has expired' && document.querySelector('.card a').getAttribute('href') === '/auth/login?next=' + encodeURIComponent('/field/driver?date=2026-12-31');"));
  await open({ auth: "closed" });
  check("开关关着：This page isn't open yet", await ev("return $txt(document, '.card') === \"NPEThis page isn't open yetPlease contact the office.\";"));
  await open({ auth: "password" }, "?date=2026-12-31", "location.pathname === '/auth/change-password'");
  check("密码登录但要先改密码：去改密码页，改完回这一页", await ev("return location.search;") === "?next=" + encodeURIComponent("/field/driver?date=2026-12-31"));
  await open({ dayFail: true });
  check("名单读失败：红字 + Try again，不写 Nothing scheduled", await ev("return $txt(document, '.gl-err') === 'Could not load your guest list.' && !document.body.textContent.includes('Nothing scheduled');"));
  await ctl({ dayFail: false });
  await ev("$b(document, 'Try again').click();");
  check("按 Try again 读到了", await waitFor("!!$s(10)"));

  await open({ dayFail: "html" });
  check("名单回来的不是 JSON：也写没读到，不写 Nothing scheduled", await ev("return $txt(document, '.gl-err') === 'Could not load your guest list.' && !document.body.textContent.includes('Nothing scheduled');"));
  await open({ segs: [10], inbox: "html" });
  await ev("$b(document, 'Messages').click();");
  check("收件箱回来的不是 JSON：红字，不写 No messages", await waitFor("$txt(document, '.gl-err') === 'Could not load. Check your signal and try again.'") && await ev("return !document.querySelector('.m-empty');"));

  // ── Print version ──
  await open({ segs: [20] });
  check("Print version 键带着车和日期；没发过定稿的不出", await ev("return document.querySelector('a.tc-print').getAttribute('href') === '/field/driver/print?run=20&date=2026-12-31';"));
  const PR = "?run=20&date=2026-12-31";
  await open({}, PR, "window.__msgs.some((m) => m.box)", "driver/print");
  check("竖着拿：先叫他横过来；View anyway 能看", await ev("return $txt(document, '.turn') === 'Turn the iPad sidewaysView anyway' && getComputedStyle(document.querySelector('.turn')).display === 'flex';"));
  await ev("$b(document, 'View anyway').click();");
  check("定稿原样（它自己的脚本照跑）；放在 sandbox 里，碰不到外面这一页", await waitFor("!document.querySelector('.turn') && window.__msgs.some((m) => m.ran)") && await ev("return __msgs.find((m) => m.ran).ran === 'closed' && document.querySelector('iframe').getAttribute('sandbox') === 'allow-scripts';"));
  await sleep(300);
  check("窄屏整张纸都滚得到；返回栏固定在顶上，‹ Back 回那一天", await ev("const f = document.querySelector('iframe'), [l, r, b, w, h] = __msgs.filter((m) => m.box).at(-1).box; return l > -1 && r < w + 1 && r - l > 1000 && f.clientWidth === w && f.clientHeight >= b - 1 && document.documentElement.scrollWidth > r - 1 && document.querySelector('.bar a').getAttribute('href') === '/field/driver?date=2026-12-31' && getComputedStyle(document.querySelector('.bar')).position === 'fixed';"), await ev("const f = document.querySelector('iframe'); return JSON.stringify([__msgs, f.clientWidth, f.clientHeight, document.documentElement.scrollWidth]);"));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1180, height: 820, deviceScaleFactor: 1, mobile: true });
  await open({}, PR, "window.__msgs.some((m) => m.box)", "driver/print");
  check("横着拿 iPad：不出提示，不左右晃", await ev(`return getComputedStyle(document.querySelector('.turn')).display === 'none' && ${flat};`));
  await vw(390);
  await open({ print: "none" }, PR, "document.querySelector('.drv-none a')", "driver/print");
  check("还没发定稿：写一句 + Back", await waitFor("$txt(document, '.drv-none') === 'NPEThe Bus Manifest has not been sent to you yet.‹ Back'"));
  await open({ print: "notyours" }, PR, "document.querySelector('.drv-none a')", "driver/print");
  check("不是自己的车：This bus is not on your schedule for this day.，不出 Try again", await waitFor("$txt(document, '.drv-none') === 'NPEThis bus is not on your schedule for this day.‹ Back'"));
  await open({ print: "html" }, PR, "document.querySelector('.drv-none button')", "driver/print");
  check("定稿回来的不是 JSON：写没读到，不写没发过", await ev("return $txt(document, '.drv-none h1') === 'Could not load the Bus Manifest.';"));
  await open({ print: 500 }, PR, "document.querySelector('.drv-none button')", "driver/print");
  await ctl({ print: "ok" });
  await ev("$b(document, 'Try again').click();");
  check("定稿读失败：Try again 能再读", await waitFor("!!document.querySelector('iframe')"));
  await open({ auth: "expired" }, PR, "document.querySelector('.card a')", "driver/print");
  check("打印页链接过期：同一页说明，登录后回司机页那一天", await ev("return document.querySelector('.card a').getAttribute('href') === '/auth/login?next=' + encodeURIComponent('/field/driver?date=2026-12-31');"));

  // ── 办公室看的只读预览 ──
  const pv = (c = {}, q = "", ready = "document.querySelector('.pv-h, .hello, .gl-err')") => open({ me: "staff", segs: [10, 20, 40], ...c }, q, ready, "preview/driver");
  await pv({}, "?date=2026-12-31");
  check("预览选人页：说明、日期、司机和段数；NPE 点回 Dashboard", await ev("return $txt(document, '.pv-h') === 'Driver page preview' && document.querySelector('.pv-date input').value === '2026-12-31' && [...document.querySelectorAll('.pv-list a')].map((a) => a.textContent + a.getAttribute('href')).join('|') === 'ZZ Test Driver1 run/field/preview/driver?hr_id=7&date=2026-12-31|ZZ Test Second Driver2 runs/field/preview/driver?hr_id=8&date=2026-12-31' && document.querySelector('a.logo').getAttribute('href') === '/dashboard' && document.title === 'Driver preview — NPE';"));
  await pv({}, "?hr_id=7&date=2026-12-31");
  check("看某位司机：顶上写只读和 Pick another driver；没有 My availability", await ev("return $txt(document, '.date-note') === 'Preview as ZZ Test Driver — read-only. Pick another driver' && document.querySelector('.date-note a').getAttribute('href') === '/field/preview/driver?date=2026-12-31' && !document.body.textContent.includes('My availability') && document.querySelectorAll('.b-on').length === 17;"));
  check("所有键点不了，Call / WhatsApp / Text / Print version 都不是链接；今天用真颜色", await ev("const run = $s(10).parentElement; return [...run.querySelectorAll('button, input')].every((b) => b.disabled) && !run.querySelector('a.b-call, a.b-wa, a.tc-print') && getComputedStyle($g(101).querySelector('.g-btns')).opacity === '1' && getComputedStyle($b($g(104), 'Picked up')).backgroundColor === 'rgb(34, 197, 94)';"));
  check("预览里没有可拨的号码：接口给的网址是空的，Call / WhatsApp 照画；页面上没有 tel: / wa.me 链接", await ev("return !document.querySelector('a[href^=tel], a[href*=wa]') && $g(101).querySelectorAll('.b-call, .b-wa').length === 2 && !$g(103).querySelector('.b-wa') && $g(401).querySelectorAll('.b-call, .b-wa').length === 2;"));
  await ev("document.querySelectorAll('.day button, .day label, .day .b-call, .day .b-wa, .day .b-text, .day .tc-print').forEach((e) => e.click()); $b(document, 'Messages').click();");
  await waitFor("document.querySelector('.th')");
  await ev("document.querySelector('.th').click();");
  check("Messages 能看；快捷回复灰的、点不了", await waitFor("document.querySelectorAll('.m').length === 2") && await ev("return document.querySelectorAll('.qb button').length === 2 && [...document.querySelectorAll('.qb button')].every((b) => b.disabled) && !document.querySelector('.thd-call') && $txt(document, '.tab b') === '2';"));
  await ev("document.querySelectorAll('.qb button').forEach((b) => b.click());");
  await sleep(300);
  check("全按一遍：没发、没标、没算已读", (await log()).every((e) => e.method === "GET"));
  await pv({ day: "tomorrow" }, "?hr_id=7&date=2027-01-01");
  check("看别的日子：键淡掉", await ev("return getComputedStyle($g(101).querySelector('.g-btns')).opacity === '0.45' && !document.querySelector('.lock-note');"));
  await pv({ noPreviewMessages: true }, "?hr_id=7");
  await ev("$b(document, 'Messages').click();");
  check("预览里 Messages 读不出来：写红字，不空着", await waitFor("$txt(document, '.gl-err') === 'Could not load the messages.'"));
  await pv({ drivers: [] });
  check("那天没人：No driver has a run on this day.", await ev("return $txt(document, '.pv-empty') === 'No driver has a run on this day.';"));
  await pv({}, "?hr_id=99");
  check("没有这位司机：写后端原话", await ev("return $txt(document, '.gl-err') === 'No driver with that HR profile.';"));
  await pv({ me: "noperm" }, "", "document.querySelector('[data-no-access]')");
  check("没有 dispatch.view：没权限页，不请求名单", await ev("return !!document.querySelector('[data-no-access]');") && !(await log()).some((e) => e.path.startsWith("/driver/")));
  await pv({ me: undefined, preview: 401 }, "?hr_id=7", "location.pathname === '/auth/login'");
  check("没登录：去登录页，登录后回来", await ev("return location.pathname + location.search;") === `/auth/login?next=${encodeURIComponent("/field/preview/driver?hr_id=7")}`);
  check("没有页面报错", errors.length === 0, errors.slice(0, 3).join(" | "));
}

(async () => {
  const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(__dirname, "chrome-profile")}`, "about:blank"]);
  let page;
  for (let i = 0; i < 50 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === "page"); } catch {} if (!page) await sleep(200); }
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    const p = pending.get(m.id);
    if (p) { pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
  };
  await cdp("Page.enable"); await cdp("Runtime.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: HELP });
  let code = 0;
  try { await run(); } catch (e) { console.log(`FAIL  中途出错  → ${e.stack}`); code = 1; }
  ws.close(); chrome.kill();
  const ok = results.filter(Boolean).length;
  console.log(`${ok}/${results.length} passed`);
  process.exit(code || (ok === results.length ? 0 : 1));
})();
