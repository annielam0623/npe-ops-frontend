// fg 套：导游手机页 /field/guide（旧后台 /guide 原样搬，Annie 2026-12-31「动手」）。mock 用 fg-mock.js，不连真实后端、不真发。
const { spawn } = require("child_process");
const path = require("path");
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
window.$d = () => document.querySelector('dialog.dlg[open]');
window.$dtxt = () => $d() && [...$d().querySelectorAll('h2, .dlg-hint, .dlg-who, .dlg-sum p, .dlg-err')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim()).join(' | ');
window.$ask = (id) => $d().querySelector('[data-ask="' + id + '"] button');
window.$crew = (root, t) => [...root.querySelectorAll('.crew')].find((e) => e.querySelector('h3').textContent.startsWith(t));
window.$say = (root) => { const e = root.querySelector('[data-lunch]'); return e && e.textContent.replace(/\\s+/g, ' ').trim(); };
window.$staff = (root) => { const e = $crew(root, 'Lunch for staff'); return e && [...e.querySelectorAll('.crew-r')].map((b) => b.textContent.trim() + (b.disabled ? '(off)' : '')).join('|'); };
window.$pick = async (root, who, meal) => { [...root.querySelectorAll('.crew-r')].find((b) => b.textContent.startsWith(who)).click(); await new Promise((r) => setTimeout(r, 80)); [...root.querySelectorAll('.crew-seg button')].find((b) => b.textContent === meal).click(); await new Promise((r) => setTimeout(r, 80)); };
window.$cl = (root) => { const b = root.querySelector('.bt-confirm'); return b.textContent + (b.disabled ? '(off)' : ''); };
window.$g = (id) => document.querySelector('.g[data-guest="' + id + '"]');
window.$run = (id) => document.querySelector('.run[data-run="' + id + '"]');
window.$b = (root, t) => [...root.querySelectorAll('button, a')].find((b) => b.textContent.trim().startsWith(t));
window.$set = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
window.$on = (id) => $run(id).querySelector('[data-on]').textContent + '|' + $run(id).querySelector('[data-ns]').textContent;
window.$txt = (root, sel) => root.querySelector(sel)?.textContent.replace(/\\s+/g, ' ').trim() ?? null;`;
const vw = (w) => cdp("Emulation.setDeviceMetricsOverride", { width: w, height: 844, deviceScaleFactor: 1, mobile: true });
async function open(c = {}, q = "", ready = "document.querySelector('.howto, .card, .retry')") {
  await ctl({ reset: true, ...c });
  await cdp("Page.navigate", { url: `${APP}/field/guide${q}` });
  await sleep(150);
  const ok = await waitFor(ready);
  await sleep(120);
  return ok;
}
const posts = async (p) => (await log()).filter((e) => e.path === `/guide/api/${p}`);
const flat = "document.documentElement.scrollWidth <= innerWidth";

async function run() {
  await vw(390);
  // ── 打开、版面 ──
  await open({}, "?date=2026-12-31");
  check("打开：不套后台外框，NPE + GUIDE + Sign out；Hello、日期、My availability；标题 Guide — NPE", await ev("return !document.querySelector('nav, [data-app-topbar], [data-shortcut-strip]') && $txt(document, '.brand') === 'NPEGuide' && document.querySelector('.signout').getAttribute('href') === '/auth/logout' && $txt(document, 'h1') === 'Hello, ZZ Test Guide' && $txt(document, '.date') === 'Thursday, December 31' && document.querySelector('.avail-link a').getAttribute('href') === '/field/availability' && document.title === 'Guide — NPE';"));
  check("网址的日期原样交给 GET /guide/api/day", (await posts("day")).every((e) => e.query === "?date=2026-12-31") && (await posts("day")).length > 0);
  check("全站的 /api/me 回 401：人还在这一页，没被带去登录", await ev("return location.pathname === '/field/guide';"));
  check("两台车：各有车名；第一台写站数和时间段，第二台只写 N pax", await ev("return $txt($run(1), '.run-name') === 'ZZ Test West Rim' && $txt($run(1), '.run-meta') === 'Bus A · Van 12' && $txt($run(1), '.tc-big') === '12pax · 3 pickup stops5:30 AM – 6:45 AM' && $txt($run(2), '.tc-big') === '8pax';"));
  check("餐合计 Lunch total / Roast Beef / Turkey / Veggie，relay No show 的客人不算；不符写红字", await ev("return $txt($run(1), '.lunch-bar') === '7Lunch total2Roast Beef5Turkey0Veggie' && $txt($run(1), '.mm') === \"Lunch doesn't match pax · 1 guest — marked red below\" && $txt($g(102), '.gx-lunch.bad') === '1 B 2 T1 short';"));
  check("没分车的黄字、酒店没接到的红框", await ev("return $txt($run(1), '.gl-warn') === '2 orders on this tour have no bus yet and are not listed here. Call dispatch.' && $txt($run(1), '.np') === 'Not picked up at the hotel · 1 — look out for them at TIChen / Zara2 pax · Excalibur · +1 702 555 0100' && $txt($g(103), '.g-ns') === 'Not picked up at hotel';"));
  check("Call / WhatsApp：美国号两个都有；英国号 Call 灰、WhatsApp 能点；坏号码只有灰 Call；没号码都没有", await ev("const f = (id) => [...$g(id).querySelectorAll('.b-call, .b-wa')].map((e) => e.textContent + ':' + (e.getAttribute('href') || 'off')).join(' '); return [101, 102, 104, 105].map(f).join(' / ');") === "Call:tel:+17025550100 WhatsApp:https://wa.me/17025550100 / Call:off WhatsApp:https://wa.me/442079460000 / Call:off / ");
  check("自费键：没标 Boarded 的不出；已经填过的照样出，写人数，Paid 灰掉", await ev("const f = (id) => [...$g(id).querySelectorAll('.cm-b')].map((b) => b.textContent + (b.disabled ? '(off)' : '')).join('|'); return [101, 102, 103, 201].map(f).join(' / ');") === " / Helicopter · 2 pax|Air tour / Helicopter|Air tour · 1 pax · Paid(off) / ");
  check("餐馆只剩名字和地图；没有 Send message、餐馆 Call、Add receipt", await ev("return $txt($run(2), '.rest') === 'Lunch · ZZ Test Diner📍 1 Test Road, Tusayan, AZ' && !/Send message|Add receipt/.test(document.querySelector('main').textContent) && !document.querySelector('input[type=file]') && ![...document.querySelectorAll('a[href^=tel]')].some((a) => !a.closest('.g'));"));
  check("How to use 23 条，不再讲 Send message / Add receipt / lunch row", await ev("return document.querySelectorAll('.howto li').length === 23 && !/Send message|Send update|receipt|lunch row/i.test(document.querySelector('.howto').textContent);"));
  // 一排两个键：同一行、不溢出、字都在一行里。
  const ROW = "const a = $run(id).querySelector('.bt-all'), c = $run(id).querySelector('.bt-confirm'), box = a.parentElement.getBoundingClientRect(), ra = a.getBoundingClientRect(), rc = c?.getBoundingClientRect();";
  for (const w of [360, 390]) {
    await vw(w);
    check(`手机 ${w}：All guests boarded 和 Confirm lunch 同一排，字不溢出、不折行`, await ev(`return [1, 2].every((id) => { ${ROW} const fits = (b) => { const t = document.createRange(); t.selectNodeContents(b); const lines = new Set([...t.getClientRects()].map((r) => Math.round(r.top))).size; return b.scrollWidth <= b.clientWidth && lines === 1; }; return a.nextElementSibling === c && Math.abs(ra.top - rc.top) < 1 && Math.abs(ra.height - rc.height) < 1 && ra.left >= box.left - 1 && rc.right <= box.right + 1 && rc.left - ra.right >= 7 && fits(a) && fits(c); });`));
  }
  for (const w of [360, 390]) { await vw(w); await ev("document.querySelector('.howto').open = true;"); check(`手机 ${w}：整页不左右晃`, await ev(`return ${flat};`)); }

  // ── Boarded / No show ──
  await ev("$b($g(101), 'Boarded').click();");
  check("标 Boarded：变绿、On board 3；存的是 guest_id + state", await waitFor("$on(1) === '3|0' && $b($g(101), 'Boarded').getAttribute('aria-pressed') === 'true'") && JSON.stringify((await posts("boarding")).at(-1).body) === '{"guest_id":101,"state":"boarded"}');
  await ev("$b($g(101), 'Boarded').click();");
  check("再按一次 = 取消（state null）", await waitFor("$on(1) === '0|0'") && (await posts("boarding")).at(-1).body.state === null);
  let reads = (await posts("day")).length;
  await ev("$b($g(101), 'No show').click();");
  check("带餐客人标 No show：重读名单，餐合计 7 → 4，改餐键收起，No show 3", await waitFor("$on(1) === '0|3' && $txt($run(1), '.gx-total') === '4Lunch total' && !$b($g(101), '✎')") && (await posts("day")).length === reads + 1);
  await ctl({ writeFail: { boarding: { status: 400, detail: "This guest is not on your bus." } } });
  await ev("$b($g(102), 'Boarded').click();");
  check("标记没存上：红字写后端原话，键不变", await waitFor("$txt($run(1), '.gl-err') === 'This guest is not on your bus.'") && await ev("return $b($g(102), 'Boarded').getAttribute('aria-pressed') === 'false' && !$b($g(102), 'Boarded').disabled;"));
  await ctl({ writeFail: { boarding: { status: 502 } } });
  await ev("$b($g(102), 'Boarded').click();");
  check("后端没给原因（502）：Could not save. Try again.", await waitFor("$txt($run(1), '.gl-err') === 'Could not save. Try again.'"));

  // ── 一键 Boarded ──
  await open();
  check("只有 relay No show ⇒ 键照写 All guests boarded", await ev("return $txt($run(1), '.bt-all') === 'All guests boarded' && $txt($run(2), '.bt-all') === 'All guests boarded';"));
  await ev("$run(2).querySelector('.bt-all').click();");
  check("没有 relay No show：只有最后确认，没有名单", await waitFor("$dtxt() === 'All guests are sitting in the bus now | 8 guests will be marked Boarded.'") && await ev("return [...$d().querySelectorAll('button')].map((b) => b.textContent).join('|') === 'Cancel|Yes, confirm';"), await ev("return $dtxt();"));
  await ev("$b($d(), 'Cancel').click();");
  check("Cancel：关掉，什么都不存", await waitFor("!$d()") && !(await posts("boarding/all")).length && !(await posts("boarding")).length && await ev("return $on(2) === '0|0';"));
  const days = async () => (await posts("day")).length;
  await ev("$run(1).querySelector('.bt-all').click();");
  const LIST1 = "All guests are sitting in the bus now | Not picked up at the hotel. Tap No show only if the guest is not on the bus. | Chen / Zara2 pax · ExcaliburNo show | 12 guests will be marked Boarded.";
  check("有 relay No show：列出名字、人数、酒店，默认当作在车上", await waitFor("$d()") && await ev("return $dtxt();") === LIST1 && await ev("return $ask(103).getAttribute('aria-pressed') === 'false' && !$b($d(), 'Yes, confirm').disabled;"), await ev("return $dtxt();"));
  await ev("$ask(103).click();");
  check("点 No show：标题改成 All other guests，写谁是 No show", await waitFor("$dtxt().startsWith('All other guests are sitting in the bus now') && $dtxt().endsWith('10 guests will be marked Boarded. | No show: Chen / Zara · 2 pax') && $ask(103).getAttribute('aria-pressed') === 'true'"), await ev("return $dtxt();"));
  await ev("$ask(103).click();");
  check("再点一次取消", await waitFor("$ask(103).getAttribute('aria-pressed') === 'false'") && await ev("return $dtxt();") === LIST1);
  for (const w of [320, 360, 390]) { await vw(w); check(`手机 ${w}：弹框不出边、字不切`, await ev("const r = $d().getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && $d().scrollWidth <= $d().clientWidth && [...$d().querySelectorAll('button')].every((b) => b.scrollWidth <= b.clientWidth);")); }
  await vw(390);
  await ev("$b($d(), 'Yes, confirm').click();");
  check("没点 No show：全部标 Boarded，relay 那位放在 relay_no_show_ids；餐合计跟着变；键变灰", await waitFor("!$d() && $on(1) === '12|0' && $run(1).querySelector('.bt-all').disabled && $txt($run(1), '.lunch-bar').startsWith('9Lunch total')") && JSON.stringify((await posts("boarding/all"))[0].body) === '{"guest_ids":[101,102,104,105],"relay_no_show_ids":[103]}' && !(await posts("boarding")).length);

  const all1 = "$run(1).querySelector('.bt-all').click();", yes = "$b($d(), 'Yes, confirm').click();";
  await open();
  await ev(all1); await waitFor("$d()"); await ev("$ask(103).click();"); await ev(yes);
  check("点了 No show 的先单个存 No show，再一键，且不进 relay_no_show_ids", await waitFor("!$d() && $on(1) === '10|2' && $txt($run(1), '.bt-all') === 'Rest of guests boarded' && $run(1).querySelector('.bt-all').disabled") && JSON.stringify((await log()).filter((e) => e.method === "POST").map((e) => [e.path, e.body])) === '[["/guide/api/boarding",{"guest_id":103,"state":"no_show"}],["/guide/api/boarding/all",{"guest_ids":[101,102,104,105],"relay_no_show_ids":[]}]]');

  // No show 没存上 ⇒ 一键不发
  await open({ writeFail: { boarding: { status: 502 } } });
  await ev(all1); await waitFor("$d()"); await ev("$ask(103).click();"); await ev(yes);
  check("No show 没存上：弹框不关、红字，一键没有发", await waitFor("$txt($d(), '.dlg-err') === 'Could not save. Try again.' && !$b($d(), 'Yes, confirm').disabled") && !(await posts("boarding/all")).length);
  // 一键没成 ⇒ 重试不重复写 No show
  await ctl({ writeFail: { all: { status: 400, detail: "Reload the page." } } });
  await ev(yes);
  check("No show 存了、一键没成：红字写后端原话，弹框不关", await waitFor("$txt($d(), '.dlg-err') === 'Reload the page.' && !$b($d(), 'Yes, confirm').disabled"));
  const savedNs = (await posts("boarding")).length;
  await ev(yes); await waitFor("$txt($d(), '.dlg-err') && !$b($d(), 'Yes, confirm').disabled"); await sleep(200);
  check("再按一次：已存好的 No show 不重复写", (await posts("boarding")).length === savedNs && (await posts("boarding/all")).length === 2);
  const readsBefore = await days();
  await ev("$b($d(), 'Cancel').click();");
  check("这时按 Cancel：重读名单，照实显示那位 No show，别人都没标", await waitFor("!$d() && $on(1) === '0|2'") && (await sleep(300), (await days()) > readsBefore) && await ev("return $b($g(103), 'No show').getAttribute('aria-pressed') === 'true';"));
  await ctl({ writeFail: {} });
  await ev(all1);
  check("再打开：标过的不再问；名单里已有 No show ⇒ All other guests", await waitFor("$dtxt() === 'All other guests are sitting in the bus now | 10 guests will be marked Boarded.'"), await ev("return $dtxt();"));
  await ev(yes);
  check("存好：10 位 Boarded，No show 那位不变", await waitFor("!$d() && $on(1) === '10|2'"));

  // 存了 No show、一键没成、又改主意说在车上
  await open({ writeFail: { all: { status: 502 } } });
  await ev(all1); await waitFor("$d()"); await ev("$ask(103).click();"); await ev(yes); await waitFor("$txt($d(), '.dlg-err') && !$ask(103).disabled");
  await ctl({ writeFail: {} });
  await ev("$ask(103).click();"); await ev(yes);
  check("存好的 No show 又取消：单独改回 Boarded", await waitFor("!$d() && $on(1) === '12|0'") && JSON.stringify((await posts("boarding")).map((e) => e.body.state)) === '["no_show","boarded"]');

  // 按下那一刻 relay 司机才标的
  await open({ late: 101 });
  await ev(all1); await waitFor("$d()"); await ev(yes);
  check("relay 司机刚标的：别人照存，再弹一次只列新的那位", await waitFor("$d() && $dtxt().includes('just marked') && $d().textContent.includes('Luxor')") && await ev("return $dtxt();") === "All guests are sitting in the bus now | The relay driver just marked these guests No show. Tap No show only if the guest is not on the bus. | Alvarez / Zoe3 pax · LuxorNo show | 3 guests will be marked Boarded." && await ev("return $on(1) === '9|0';"), await ev("return $dtxt();"));
  await ev("$ask(101).click();"); await ev(yes);
  check("新的那位标 No show：只存这一位", await waitFor("!$d() && $on(1) === '9|3'") && (await posts("boarding/all")).length === 1 && JSON.stringify((await posts("boarding")).map((e) => e.body)) === '[{"guest_id":101,"state":"no_show"}]');

  await open({ skip: 202 });
  await ev("$run(2).querySelector('.bt-all').click();"); await waitFor("$d()"); await ev(yes);
  check("后端跳过一位 ⇒ 重读名单，那位没标上", await waitFor("!$d() && $on(2) === '3|0'"));
  await open();
  await ctl({ patch: { 1: { dg_hidden: ["name"] } } });
  await cdp("Page.reload"); await sleep(300); await waitFor("$run(1)");
  await ev(all1);
  check("这个团关了名字 ⇒ 弹框写单号", await waitFor("$d() && $dtxt().includes('ZZ-10032 pax · Excalibur') && !$dtxt().includes('Chen')"), await ev("return $dtxt();"));
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  check("Esc = Cancel", await waitFor("!$d()") && !(await posts("boarding/all")).length);

  // ── 改餐 ──
  await open();
  await ev("$b($g(101), '✎').click();");
  await waitFor("$g(101).querySelector('.ed')");
  check("改餐编辑器：Change lunch for 3 guests · was 1 B 2 T，Total: 3 / 3", await ev("return $txt($g(101), '.ed-h') === 'Change lunch for 3 guests · was 1 B 2 T' && $txt($g(101), '.tot') === 'Total: 3 / 3';"));
  await ev("$g(101).querySelectorAll('.ctr button')[5].click();");
  await waitFor("$txt($g(101), '.tot') === 'Total: 4 / 3 · 1 extra'");
  await ev("$b($g(101), 'Save').click();");
  check("份数不等于人数：先红框问一句，还没存", await waitFor("$txt($g(101), '.warn') === '4 lunches for 3 guests — 1 extra. Save anyway? It will stay marked red.' && !!$b($g(101), 'Save anyway') && !!$b($g(101), 'Back')") && (await posts("lunch")).length === 0);
  await ev("$b($g(101), 'Back').click();");
  check("Back 回到编辑，没关掉", await waitFor("!$g(101).querySelector('.warn') && !!$b($g(101), 'Cancel')"));
  await ctl({ writeFail: { lunch: { status: 400, detail: "You can only change lunch on the day of the tour." } } });
  await ev("$b($g(101), 'Save').click(); await new Promise((r) => setTimeout(r, 150)); $b($g(101), 'Save anyway').click();");
  check("改餐没存上：红字，填的数还在", await waitFor("$txt($g(101), '.ed-err') === 'You can only change lunch on the day of the tour.'") && await ev("return $txt($g(101), '.tot').startsWith('Total: 4');"));

  // ── 2c 点名：存好重读时，别人正在改的不能丢 ──
  await ctl({ writeFail: {} });
  await ev("$b($g(102), '✎').click(); $b($g(102), 'Air tour').click();");
  await waitFor("$g(102).querySelector('.ed') && $g(102).querySelector('.cm-pax')");
  await ev("$g(102).querySelectorAll('.ctr button')[1].click(); $set($g(102).querySelector('.cm-pax'), '3'); $set($g(102).querySelector('.cm-conf'), 'AIR77');");
  await ev("scrollTo(0, 900);");
  const y = await ev("return scrollY;");
  await ev("$b($g(101), 'Save anyway').click();");
  check("改餐存好：编辑器收起，餐、合计、Changed by 都更新", await waitFor("!$g(101).querySelector('.ed') && $txt($g(101), '.gx-lunch') === '1 B 2 T 1 V1 extra' && $txt($run(1), '.gx-total') === '8Lunch total' && $txt($g(101), '.by').startsWith('Changed by ZZ Test Guide')") && JSON.stringify((await posts("lunch")).at(-1).body) === '{"guest_id":101,"beef":1,"turkey":2,"veggie":1}');
  check("重读后，另一位客人没存的餐和自费格都还在，页面没跳走", await ev("return $txt($g(102), '.tot') === 'Total: 4 / 4' && $g(102).querySelector('.cm-pax').value === '3' && $g(102).querySelector('.cm-conf').value === 'AIR77';") && Math.abs((await ev("return scrollY;")) - y) < 120);
  // 重读还没回来时又标了一位：不能被旧名单盖掉
  await ctl({ dayDelay: 900 });
  await ev("$b($g(104), 'No show').click();");
  await sleep(250);
  await ev("$b($g(105), 'Boarded').click();");
  await waitFor("$b($g(105), 'Boarded').getAttribute('aria-pressed') === 'true'");
  await sleep(1300);
  check("重读还没回来时又标了一位：标记不会被旧名单盖掉", await ev("return $b($g(105), 'Boarded').getAttribute('aria-pressed') === 'true' && $on(1) === '2|1';"), await ev("return $on(1);"));

  // ── 2c 点名：存成功、重读失败，不能写成没存上 ──
  await open();
  await ctl({ dayFail: true });
  await ev("$b($g(101), 'No show').click();");
  check("存成功但重读失败：标记留着，写「Your change was saved, but…」，不出 Could not save", await waitFor("$txt(document, '.stale-note .gl-err') === 'Your change was saved, but the page could not refresh. The totals may be old.'") && await ev("return $b($g(101), 'No show').getAttribute('aria-pressed') === 'true' && $on(1) === '0|3' && !document.body.textContent.includes('Could not save') && !!$g(102);"));
  await ev("$b($g(202), '✎').click();");
  await waitFor("$g(202).querySelector('.ed')");
  await ev("$g(202).scrollIntoView({ block: 'center' }); $g(202).querySelectorAll('.ctr button')[1].click(); await new Promise((r) => setTimeout(r, 80)); $b($g(202), 'Save').click(); await new Promise((r) => setTimeout(r, 80)); $b($g(202), 'Save anyway').click();");
  await waitFor("!$g(202).querySelector('.ed')");
  await sleep(250);
  check("滚到中间改餐、重读又失败：那句贴在屏幕顶上看得到", await ev("const r = document.querySelector('.stale-note').getBoundingClientRect(); return scrollY > 600 && r.top >= 0 && r.bottom < innerHeight / 2;"));
  await ctl({ dayFail: false });
  await ev("$b(document, 'Refresh').click();");
  check("按 Refresh 读到了：那句收起，合计更新", await waitFor("!document.querySelector('.stale-note') && $txt($run(1), '.gx-total') === '4Lunch total'"));

  // ── 自费键 ──
  await open();
  await ev("$b($g(101), 'No show').click();");
  await waitFor("$on(1) === '0|3'");
  check("标 No show：自费键不出", await ev("return !$g(101).querySelector('.cm-b');"));
  await ev("$b($g(101), 'Boarded').click();");
  check("标 Boarded：这位客人出自费键，别的客人不出", await waitFor("$g(101).querySelectorAll('.cm-b').length === 2") && await ev("return !$g(104).querySelector('.cm-b');"));
  await ev("$b($g(101), 'Boarded').click();");
  check("取消 Boarded：自费键收起", await waitFor("!$g(101).querySelector('.cm-b')"));
  await ev("$b($g(102), 'No show').click();");
  check("已经填过自费的客人，标 No show 也照样出", await waitFor("$b($g(102), 'No show').getAttribute('aria-pressed') === 'true'") && await ev("return !!$b($g(102), 'Helicopter · 2 pax');"));
  await ev("$b($g(201), 'Boarded').click();");
  check("South Rim 一样：标 Boarded 才出 Helicopter、Walking Tour", await waitFor("$txt($g(201), '.cm-btns') === 'HelicopterWalking Tour'") && await ev("return !$g(202).querySelector('.cm-b');"));
  await ev("$b($g(101), 'Boarded').click(); $b($g(102), 'Boarded').click();");
  await waitFor("$on(1) === '7|0' && $b($g(101), 'Air tour')");
  await ev("$b($g(101), 'Air tour').click();");
  await waitFor("$txt($g(101), '.cm-t') === 'Air tour'");
  await ev("$b($g(101), 'Save').click();");
  check("自费键没填人数：红字，不存；没登记过 Delete 灰", await waitFor("$txt($g(101), '.cm-err') === 'Enter the number of guests (1 to 999).'") && (await posts("commission")).length === 0 && await ev("return $b($g(101), 'Delete').disabled;"));
  await ev("$set($g(101).querySelector('.cm-pax'), '2'); $set($g(101).querySelector('.cm-conf'), ' PAP9 ');");
  await ctl({ writeFail: { commission: { status: 400, detail: "Already paid. Call the office." } } });
  await ev("$b($g(101), 'Save').click();");
  check("自费键没存上：红字，填的还在", await waitFor("$txt($g(101), '.cm-err') === 'Already paid. Call the office.' && $g(101).querySelector('.cm-pax').value === '2'"));
  await ctl({ writeFail: {} });
  await ev("$b($g(101), 'Save').click();");
  check("存好：键写「Air tour · 2 pax」，表单收起；存的内容对", await waitFor("!!$b($g(101), 'Air tour · 2 pax') && !$g(101).querySelector('.cm-form')") && JSON.stringify((await posts("commission")).at(-1).body) === '{"guest_id":101,"addon_id":12,"pax":2,"supplier_conf":"PAP9"}');
  await ev("$b($g(102), 'Helicopter').click();");
  await waitFor("$g(102).querySelector('.cm-form')");
  check("再点开：带出原来的人数和确认号", await ev("return $g(102).querySelector('.cm-pax').value === '2' && $g(102).querySelector('.cm-conf').value === 'PAP123';"));
  await ev("$b($g(102), 'Delete').click();");
  check("Delete 先问一句再删", await waitFor("!!$b($g(102), 'Helicopter') && !$b($g(102), 'Helicopter ·')") && await ev("return __confirm.at(-1);") === "Delete Helicopter for this guest?" && JSON.stringify((await posts("commission/delete"))[0].body) === '{"guest_id":102,"addon_id":11}');

  // ── 午餐一排 ──
  await open({ one: 2 });
  check("只有一台车：不出上面的车名行", await ev("return !document.querySelector('.run-h');"));
  // ── 司机导游的餐 + Confirm lunch ──
  const r1 = "$run(1)", askC = `${r1}.querySelector('.bt-confirm').click();`, goC = `$b(${r1}, 'Confirm').click();`;
  const go = `[...${r1}.querySelectorAll('.crew-go')][0].click();`;
  await open({ one: 1 });
  check("Lunch for staff：在午餐格子下面、两个键上面；Driver、Guide 各一行", await ev(`return $staff(${r1}) === 'DriverChoose ▾|GuideChoose ▾' && $crew(${r1}, 'Lunch for staff').nextElementSibling.classList.contains('all-on') && !${r1}.querySelector('.crew-warn, [data-lunch]') && $cl(${r1}) === 'Confirm lunch';`), await ev(`return $staff(${r1});`));
  await ev(`${r1}.querySelector('.crew-r').click();`);
  check("点 Driver：出 Beef / Turkey / Veggie", await waitFor(`[...${r1}.querySelectorAll('.crew-seg button')].map((b) => b.textContent).join('|') === 'Beef|Turkey|Veggie'`));
  await ev(`$b(${r1}.querySelector('.crew-seg'), 'Beef').click();`);
  check("选一个就收起、那行写 Beef；还没存，黄字提醒", await waitFor(`$staff(${r1}) === 'DriverBeef ▾|GuideChoose ▾' && !${r1}.querySelector('.crew-seg') && $txt(${r1}, '.crew-warn') === 'Please make sure all lunch counts are correct before clicking the Confirm Lunch button.'`) && !(await posts("lunch/confirm")).length);
  await ev(askC);
  check("确认那一块打开时滚到看得见", await waitFor(`${r1}.querySelector('.crew-go')`) && await ev(`const r = ${r1}.querySelector('[data-lunch]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1;`));
  check("按 Confirm lunch 先给他对一遍：份数、几位没标、口味", await waitFor(`$say(${r1}) === 'Confirm lunchGuests · Turkey 5 · Veggie 0 · Beef 2 · Total 7Staff · Driver Beef · Guide Not picked8 guests are not marked Boarded or No show yet. They are counted.You can still change and confirm again before 5:40 AM.ConfirmGo back'`) && !(await posts("lunch/confirm")).length, await ev(`return $say(${r1});`));
  await ev("$b($g(101), 'Boarded').click(); $b($g(104), 'Boarded').click();");
  check("刚标的马上算进去：8 位没标 → 4 位", await waitFor(`$say(${r1})?.includes('4 guests are not marked')`));
  await ev(`$b(${r1}.querySelector('[data-lunch]'), 'Go back').click();`);
  check("Go back：收起，选的口味还在，什么都没存", await waitFor(`!${r1}.querySelector('[data-lunch]') && $staff(${r1}).startsWith('DriverBeef')`) && !(await posts("lunch/confirm")).length);
  await ctl({ writeFail: { confirm: { status: 400, detail: "Not today." } } });
  await ev(askC); await waitFor(`${r1}.querySelector('.crew-go')`); await ev(go);
  check("Confirm 没存上：红字写后端原话，口味还在，能再按", await waitFor(`$txt(${r1}, '.lc-err') === 'Not today.' && !${r1}.querySelector('.crew-go').disabled && $staff(${r1}).startsWith('DriverBeef')`));
  await ctl({ writeFail: {} });
  await ev(go);
  check("确认好：键变 Confirmed（灰），写谁几点、报了多少、5:40 AM 前能改", await waitFor(`$cl(${r1}) === 'Confirmed(off)' && $say(${r1}) === 'Lunch · ConfirmedConfirmed by ZZ Test Guide at 5:18 AMGuests · Turkey 5 · Veggie 0 · Beef 2 · Total 7Staff · Driver Beef · Guide Not pickedYou can change it until 5:40 AM.' && !${r1}.querySelector('.lc-err, .crew-warn')`), await ev(`return $say(${r1});`));
  check("Confirm 带上 lunch_check.staff 里每个人（没选的 meal = null），只有 name / role / meal", JSON.stringify((await posts("lunch/confirm")).at(-1).body) === '{"assignment_id":1,"staff":[{"name":"ZZ Test Maria Lopez","role":"guide","meal":null},{"name":"ZZ Test Ken Wu","role":"driver","meal":"beef"}]}');
  const AGAIN = "The office does not have this change yet. Tap Confirm again before 5:40 AM.";
  await ev(`await $pick(${r1}, 'Guide', 'Turkey');`);
  check("确认后改口味：键变 Confirm again，黄字说办公室还没收到", await waitFor(`$cl(${r1}) === 'Confirm again' && $txt(${r1}, '[data-lunch] .crew-warn') === '${AGAIN}'`));
  await ev(`await $pick(${r1}, 'Driver', 'Veggie'); await $pick(${r1}, 'Driver', 'Beef');`);
  await ev(askC); await waitFor(`${r1}.querySelector('.crew-go')`); await ev(go);
  check("再确认：两个人的都存", await waitFor(`$cl(${r1}) === 'Confirmed(off)' && $say(${r1}).includes('Staff · Driver Beef · Guide Turkey')`) && JSON.stringify((await posts("lunch/confirm")).at(-1).body.staff.map((p) => p.meal)) === '["turkey","beef"]');
  await ev("$b($g(102), 'No show').click();");
  check("确认后标 No show：Confirm again；上次确认的数不变", await waitFor(`$cl(${r1}) === 'Confirm again' && $say(${r1}).includes('Total 7') && $txt(${r1}, '.gx-total') === '4Lunch total'`));
  await ev(askC);
  check("再确认时写现在的数", await waitFor(`$say(${r1})?.includes('Turkey 3 · Veggie 0 · Beef 1 · Total 4')`), await ev(`return $say(${r1});`));
  await ctl({ cutoff: true });
  await ev(go);
  check("开着页面时过了 5:40（409）：红字写后端原话，重读后变 Locked", await waitFor(`$txt(${r1}, '.lc-err') === 'Lunch is locked. To change it, send a Google message to the office.' && $cl(${r1}) === 'Locked(off)'`));
  check("锁住：摘要卡和说明都写锁住的数；后来的 No show 黄字写明；口味和改餐都灰", await ev(`return $txt(${r1}, '.lunch-bar') === '7Lunch total2Roast Beef5Turkey0Veggie' && $say(${r1}) === 'Lunch · LockedConfirmed by ZZ Test Guide at 5:18 AMGuests · Turkey 5 · Veggie 0 · Beef 2 · Total 7Staff · Driver Beef · Guide Turkey4 no shows after the lunch count was locked. The locked count did not change.Locked at 5:40 AM. To change it, send a Google message to the office.' && $staff(${r1}) === 'DriverBeef(off)|GuideTurkey(off)' && $b($g(101), '✎').disabled;`), await ev(`return $say(${r1}) + ' / ' + $staff(${r1});`));
  await ev("$b($g(104), 'No show').click();");
  check("锁住以后 No show 照样能标，份数不减", await waitFor(`$b($g(104), 'No show').getAttribute('aria-pressed') === 'true' && $say(${r1}).includes('5 no shows after') && $txt(${r1}, '.gx-total') === '7Lunch total'`));

  await open({ one: 1, cutoff: true });
  check("过了 5:40 还没确认：黄字催，键还能按", await ev(`return $cl(${r1}) === 'Confirm lunch' && $txt(${r1}, '.crew-warn') === 'It is after 5:40 AM and lunch is not confirmed. Confirm now.' && !$b($g(101), '✎').disabled;`));
  await ev(askC);
  check("确认前写明只有一次", await waitFor(`$say(${r1})?.includes('It is after 5:40 AM. You can confirm once, then the numbers are locked.')`));
  await ev(go);
  check("晚确认：Late，按完就锁", await waitFor(`$cl(${r1}) === 'Locked(off)' && $say(${r1}).includes('Confirmed by ZZ Test Guide at 5:52 AM · Late') && $say(${r1}).includes('Locked. To change it, send a Google message to the office.')`), await ev(`return $say(${r1});`));

  const OFFICE = { by: "ZZ Test Annie", at: "5:43 AM", guests: { turkey: 9, veggie: 1, beef: 2, total: 12 }, staff: [{ name: "ZZ Test Maria Lopez", role: "guide", meal: "veggie" }, { name: "ZZ Test Ken Wu", role: "driver", meal: null }] };
  await open({ one: 1, cutoff: true });
  await ev("$b($g(101), '✎').click();"); await waitFor("$g(101).querySelector('.ed')");
  await ctl({ patch: { 1: { office: OFFICE } } });
  await ev("$b($g(101), 'Save').click();");
  check("正在改餐时办公室填了（409）：红字留着，页面重读成 Locked", await waitFor(`$txt($g(101), '.ed-err')?.startsWith('The office already entered the lunch numbers.') && $cl(${r1}) === 'Locked(off)'`));
  check("办公室填的：写几点、不用再确认、用办公室的数", await ev(`return $say(${r1}) === 'Lunch · LockedEntered by the office at 5:43 AM. You do not need to confirm.Guests · Turkey 9 · Veggie 1 · Beef 2 · Total 12Staff · Driver Not picked · Guide VeggieTo change it, send a Google message to the office.' && $txt(${r1}, '.lunch-bar') === '12Lunch total2Roast Beef9Turkey1Veggie';`), await ev(`return $say(${r1});`));
  await open({ one: 1, cutoff: true, patch: { 1: { office: OFFICE, confirm: { by: "ZZ Test Guide", at: "5:18 AM", guests: { turkey: 5, veggie: 0, beef: 2, total: 7 }, staff: null, noShow: 2 } } } });
  check("导游确认过、办公室又改的：两行都写，用办公室的数", await ev(`return $say(${r1}).startsWith('Lunch · LockedConfirmed by ZZ Test Guide at 5:18 AMChanged by the office at 5:43 AMGuests · Turkey 9');`), await ev(`return $say(${r1});`));

  await open({ one: 1 });
  await ev(`await $pick(${r1}, 'Driver', 'Beef');`);
  await ctl({ patch: { 1: { crew: [{ name: "ZZ Test Maria Lopez", role: "guide" }, { name: "ZZ Test Leo Park", role: "driver" }] } } });
  await ev(askC); await waitFor(`${r1}.querySelector('.crew-go')`); await ev(go);
  check("司机换人了（409）：红字，重读后新司机还没选", await waitFor(`$txt(${r1}, '.lc-err') === 'The guide or driver on this bus changed. Reload the page and pick the meals again.' && $staff(${r1}) === 'DriverChoose ▾|GuideChoose ▾'`));
  await ev(askC); await waitFor(`${r1}.querySelector('.crew-go')`); await ev(go); await waitFor(`$cl(${r1}) === 'Confirmed(off)'`);
  await ctl({ patch: { 1: { crew: [{ name: "ZZ Test Maria Lopez", role: "guide" }, { name: "ZZ Test Ava Brooks", role: "driver" }] } } });
  await cdp("Page.reload"); await sleep(300);
  check("确认后司机换了人：Confirm again，黄字也说得通；确认过的那份不变", await waitFor(`$cl(${r1}) === 'Confirm again' && $staff(${r1}) === 'DriverChoose ▾|GuideChoose ▾' && $txt(${r1}, '[data-lunch] .crew-warn') === '${AGAIN}'`), await ev(`return $cl(${r1}) + $say(${r1});`));
  await open({ one: 1, patch: { 1: { crew: [] } } });
  check("车上没排人：不出 Lunch for staff", await ev(`return !$crew(${r1}, 'Lunch for staff');`));
  await ev(askC); await waitFor(`${r1}.querySelector('.crew-go')`); await ev(go);
  check("照样带 staff: []", await waitFor(`$cl(${r1}) === 'Confirmed(off)'`) && JSON.stringify((await posts("lunch/confirm")).at(-1).body) === '{"assignment_id":1,"staff":[]}');
  await open({ one: 1, patch: { 1: { crew: [{ name: "ZZ Ann", role: "driver" }, { name: "ZZ Bob", role: "driver" }, { name: "ZZ Cy", role: "other" }] } } });
  check("两个司机、别的员工：带名字", await ev(`return $staff(${r1}) === 'Driver ZZ AnnChoose ▾|Driver ZZ BobChoose ▾|Staff ZZ CyChoose ▾';`), await ev(`return $staff(${r1});`));
  await open({ one: 1, patch: { 1: { old: "Confirmed by ZZ Test Guide at 5:18 AM" } } });
  check("在旧页确认过的：照写那一句，还能在这里确认", await ev(`return $txt(${r1}, '.lc-meta') === 'Confirmed by ZZ Test Guide at 5:18 AM' && $cl(${r1}) === 'Confirm lunch';`));
  await open({ one: 2 });
  await ev("$run(2).querySelector('.crew-r').click();");
  check("South Rim：只有 Turkey / Veggie", await waitFor("[...$run(2).querySelectorAll('.crew-seg button')].map((b) => b.textContent).join('|') === 'Turkey|Veggie'"));
  for (const w of [320, 360, 390]) { await vw(w); await ev("$run(2).querySelector('.bt-confirm').click();"); await waitFor("$run(2).querySelector('.crew-go')"); check(`手机 ${w}：选餐和确认不左右晃、字不切`, await ev(`return ${flat} && [...document.querySelectorAll('.crew button')].every((b) => b.scrollWidth <= b.clientWidth);`)); }
  await vw(390);
  check("整段下来没碰过发餐馆 / 小票的接口", !(await log()).some((e) => /restaurant|receipt/.test(e.path)));

  // ── 明天的链接 / 过去 / 没车 / 没名单 ──
  await open({ day: "tomorrow" }, "?date=2027-01-01");
  check("明天的链接：当天的键都在但灰，写 Opens on Fri Jan 1；Call / WhatsApp 能点", await ev("const off = [...document.querySelectorAll('.bt-all, .bt-confirm, .crew-r, .chg, .cm-b, .g-mark button')]; return off.length > 20 && off.every((b) => b.disabled) && !$g(101).querySelector('.cm-b') && $txt($run(1), '.lock-note') === 'Opens on Fri Jan 1 — the grey buttons work on the day.' && !!$g(101).querySelector('a.b-call') && !!$g(101).querySelector('a.b-wa');"));
  await open({ day: "past" });
  check("过去的日子：没有 Boarded / No show / 一键 / 改餐，只有 Call / WhatsApp", await ev("return !document.querySelector('.g-mark, .bt-all, .chg') && !!$g(101).querySelector('.gx-keys a.b-call');"));
  await open({ day: "none" });
  check("今天没带车：No bus today", await ev("return $txt(document, '.placeholder') === 'No bus todayYou are not on a bus tour today. If that looks wrong, call dispatch.';"));
  await open({ patch: { 1: { noList: true }, 2: { dg_hidden: ["name", "lunch"] } } });
  check("没传名单的车写一句；按团关掉名字 / 午餐 ⇒ 单号当标题，✎ Change 照旧", await ev("return $txt($run(1), '.empty-l') === 'Guest list not uploaded yet. It will appear here once dispatch uploads it.' && $txt($g(202), '.gx-n') === 'ZZ-2002' && !$g(202).querySelector('.gx-lunch, .gx-o') && !!$b($g(202), '✎');"));

  // ── 进不来 / 读不到 ──
  await open({ auth: "expired" }, "?date=2026-12-31");
  check("链接过期（401）：This link has expired，Sign in 带着这一页的网址；人没被带走", await ev("return $txt(document, '.card h1') === 'This link has expired' && getComputedStyle(document.querySelector('.card h1')).fontWeight === '700' && document.querySelector('.card a').getAttribute('href') === '/auth/login?next=' + encodeURIComponent('/field/guide?date=2026-12-31') && location.pathname === '/field/guide' && !document.querySelector('.fld');"));
  check("过期页手机上不左右晃", await ev(`return ${flat};`));
  await open({ auth: "closed" });
  check("开关关着（403）：This page isn't open yet，没有 Sign in", await ev("return $txt(document, '.card') === \"NPEThis page isn't open yetPlease contact the office.\";"));
  await open({ auth: "role" });
  check("别的 403：照后端原话写", await ev("return $txt(document, '.gl-err') === 'This account can\\'t open this page. Please contact the office.';"));
  await open({ dayFail: true });
  check("名单读失败：红字 + Try again，不写 No bus today", await ev("return $txt(document, '.gl-err') === 'Could not load your guest list.' && !!$b(document, 'Try again') && !document.body.textContent.includes('No bus today');"));
  await ctl({ dayFail: false });
  await ev("$b(document, 'Try again').click();");
  check("按 Try again 读到了", await waitFor("!!document.querySelector('.run')"));
  await open({ auth: "nosign" });
  check("没有链接也没登录（not_signed_in）：说明页 + Sign in", await ev("return !!document.querySelector('[data-field-notice=expired] a[href^=\"/auth/login?next=\"]');"));
  await open({ auth: "pw" }, "", "location.pathname === '/auth/change-password'");
  check("密码登录但要先改密码：去改密码页，改完回这一页", await ev("return location.pathname + location.search;") === "/auth/change-password?next=%2Ffield%2Fguide");
  await open({ dayFail: 503 });
  check("后端 503 read_failed：照后端原话写 + Try again，不写 No bus today", await ev("return $txt(document, '.gl-err') === 'Could not load your list. Pull down to try again, or call dispatch.' && !!$b(document, 'Try again') && !document.body.textContent.includes('No bus today');"));
  await open({ dayFail: "html" });
  check("回来的不是 JSON：当没读到，写红字 + Try again", await ev("return $txt(document, '.gl-err') === 'Could not load your guest list.' && !!$b(document, 'Try again') && !document.body.textContent.includes('No bus today');"));
  await open({ noAvail: true });
  check("show_availability = false：不出 My availability", await ev("return !document.querySelector('.avail-link') && !!document.querySelector('.run');"));
  await open({ patch: { 1: { dg_hidden: ["order", "lunch"], entries: { "ZZ-1002": { 11: { pax: 2, supplier_conf: "PAP123", paid: false } } } } } });
  check("团关掉单号和午餐：不写单号和餐；填过的自费键照出、人数还在", await ev("return !$run(1).textContent.includes('ZZ-100') && !$run(1).querySelector('.gx-lunch') && $g(102).querySelector('.cm-b').textContent === 'Helicopter · 2 pax';"));
  await ev("$b($g(101), '✎').click();");
  check("午餐关掉时改餐：was 照份数写", await waitFor("$txt($g(101), '.ed-h') === 'Change lunch for 3 guests · was 1 B 2 T'"));
  await open({ patch: { 1: { noTotal: true, buttons: [], restaurant: { name: "ZZ Test Cafe", address: "", phone: "", text_number: "", email: "", can_send: false } }, 2: { restaurant: null, noCheck: true, not_split: true, unplaced: 3 } } });
  check("没有餐合计 ⇒ 不出黄格；没配自费 ⇒ 不出键；餐馆没电话没地址 ⇒ 写 No phone or email", await ev("return !$run(1).querySelector('.gx-total') && !$run(1).querySelector('.cm-b') && $txt($run(1), '.rest-none') === 'No phone or email for ZZ Test Cafe — ask the office';"));
  check("没有午餐单 ⇒ 没有 Confirm lunch，一键占满一排；没分车 ⇒ 只写没分车那句", await ev("return !$run(2).querySelector('.rest, .bt-confirm') && Math.abs($run(2).querySelector('.bt-all').getBoundingClientRect().width - $run(2).querySelector('.all-on').clientWidth) < 1 && $txt($run(2), '.gl-warn') === 'Dispatch has not split this tour between buses yet. Call dispatch.' && $run(2).querySelectorAll('.gl-warn').length === 1;"));
  await open({ me: "pw" });
  check("手机上留着要改密码的旧后台 cookie（/api/me 403）：不被带去改密码页", await ev("return location.pathname === '/field/guide' && !!document.querySelector('.run');"));
  await open();
  await ctl({ auth: "expired" });
  await ev("$b($g(101), 'No show').click();");
  check("开着页面时链接过期：标记写红字，不跳走", await waitFor("$txt($run(1), '.gl-err') === 'Not authenticated'"));
  // ── 办公室看的只读预览 /field/preview/guide（旧 /guide/preview）──
  const pv = async (c = {}, q = "", ready = "document.querySelector('.pv-h, .run, .gl-err, .placeholder')") => {
    await ctl({ reset: true, me: "staff", ...c });
    await cdp("Page.navigate", { url: `${APP}/field/preview/guide${q}` });
    await sleep(150);
    const ok = await waitFor(ready);
    await sleep(120);
    return ok;
  };
  await pv({}, "?date=2026-12-31");
  check("预览选人页：标题、说明原文、日期、两位导游和台数；NPE 点回 Dashboard；没有后台侧栏", await ev("return $txt(document, '.pv-h') === 'Guide page preview' && $txt(document, '.pv-d') === 'Thursday, December 31 — read-only. You see what the guide sees, with every button greyed out.' && document.querySelector('.pv-date input').value === '2026-12-31' && [...document.querySelectorAll('.pv-list a')].map((a) => [...a.children].map((s) => s.textContent).join(':') + a.getAttribute('href')).join('|') === 'ZZ Test Guide:2 buses/field/preview/guide?hr_id=7&date=2026-12-31|ZZ Test Second Guide:1 bus/field/preview/guide?hr_id=8&date=2026-12-31' && document.querySelector('a.logo').getAttribute('href') === '/dashboard' && document.querySelectorAll('.pv-howto li').length === 5 && !document.querySelector('nav, [data-app-topbar]') && document.title === 'Guide preview — NPE';"));
  await ev("$set(document.querySelector('.pv-date input'), '2027-01-01'); $b(document, 'Show').click();");
  check("换一天按 Show：网址带那天，读那天的名单", await waitFor("location.search === '?date=2027-01-01' && document.querySelector('.pv-list')") && (await posts("preview")).some((e) => e.query === "?date=2027-01-01"));
  await pv();
  await ev("document.querySelector('.pv-list a').click();");
  check("点一位导游：Preview as … — read-only，没有 My availability；Pick another guide 带日期回选人页", await waitFor("location.search === '?hr_id=7&date=2026-12-31' && document.querySelectorAll('.run').length === 2") && await ev("return $txt(document, '.hello') === 'Hello, ZZ Test GuideThursday, December 31Preview as ZZ Test Guide — read-only. Pick another guide' && document.querySelector('.lock-note a').getAttribute('href') === '/field/preview/guide?date=2026-12-31' && !document.querySelector('.avail-link') && document.title === 'Guide — NPE';"));
  const OFF = "[...document.querySelectorAll('main button, main input')].every((b) => b.disabled) && !document.querySelector('main a.b-call, main a.b-wa') && document.querySelectorAll('.b-on').length === 8";
  check("今天：所有键都点不了、Call / WhatsApp 不是链接；一键写 All guests boarded", await ev(`return ${OFF} && [...document.querySelectorAll('.bt-all')].every((b) => b.textContent === 'All guests boarded');`));
  check("今天：Boarded / No show / Call / WhatsApp 用手机上的颜色（不淡），坏号码的 Call 照旧淡", await ev("const o = (e) => getComputedStyle(e).opacity; return o($g(101).querySelector('.b-on')) === '1' && o($g(101).querySelector('.b-call')) === '1' && o($g(101).querySelector('.b-wa')) === '1' && o($g(104).querySelector('.b-call')) === '0.4';"));
  check("预览接口不给号码，键照画：Call / WhatsApp 都在，页面里没有 tel: / wa.me", await ev("const f = (id) => [...$g(id).querySelectorAll('.b-call, .b-wa')].map((e) => e.textContent + (e.classList.contains('b-call-bad') ? '(bad)' : '')).join(' '); return [101, 102, 104, 105].map(f).join(' / ') === 'Call WhatsApp / Call(bad) WhatsApp / Call(bad) / ' && !/tel:|wa\\.me/.test(document.querySelector('main').innerHTML);"));
  await ev("document.querySelectorAll('main button, main label, main .b-call, main .b-wa').forEach((e) => e.click());");
  await sleep(300);
  check("把所有键都按一遍：什么请求都没发出去", (await log()).every((e) => e.method === "GET"));
  for (const w of [360, 390]) { await vw(w); check(`预览 ${w}：整页不左右晃`, await ev(`return ${flat};`)); }
  for (const d of ["tomorrow", "past"]) {
    await pv({ day: d }, "?hr_id=7&date=x");
    check(`预览${d === "past" ? "过去的日子" : "明天"}：键都画出来、全灰，没有「Opens on」那行`, await ev(`return ${OFF} && document.querySelectorAll('.bt-all').length === 2 && getComputedStyle($g(101).querySelector('.b-on')).opacity === '0.45' && ![...document.querySelectorAll('.lock-note')].some((e) => e.textContent.includes('Opens on'));`));
  }
  await pv({ guides: [] });
  check("那天没有导游：No guide has a bus tour on this day.", await ev("return $txt(document, '.pv-empty') === 'No guide has a bus tour on this day.';"));
  await pv({}, "?hr_id=99");
  check("没有这位导游：照后端原话写", await ev("return $txt(document, '.gl-err') === 'No guide with that HR profile.';"));
  await pv({ preview: 500 });
  await ctl({ preview: 0 });
  await ev("$b(document, 'Try again').click();");
  check("读失败：红字 + Try again，再按就读到了", await waitFor("!!document.querySelector('.pv-list')"));
  await pv({ me: "partner" });
  check("partner（有 dispatch.view）能开，同旧页", await ev("return !!document.querySelector('.pv-list');"));
  await pv({ me: "noperm" }, "", "document.querySelector('[data-no-access]')");
  check("没有 dispatch.view：写没有权限，不请求名单", await ev("return !!document.querySelector('[data-no-access]') && !document.querySelector('.pv-h');") && !(await log()).some((e) => e.path.startsWith("/guide/api/")));
  await pv({ me: undefined, preview: 401 }, "?hr_id=7&date=2026-12-31", "location.pathname === '/auth/login'");
  check("没登录（只有短信链接也一样）：去登录页，登录后回到这一页，看不到名单", await ev("return location.pathname + location.search;") === `/auth/login?next=${encodeURIComponent("/field/preview/guide?hr_id=7&date=2026-12-31")}`);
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
