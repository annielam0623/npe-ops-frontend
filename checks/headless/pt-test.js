// 用 Chrome DevTools 协议驱动 headless Chrome，检查 G83 Private Tour 报价（preview D3zQ1CCw3SkcGGYm3Xhcmu 版本 1797146135-4232）：
// /quotation 列表、/quotation/private-tour/{id} 编辑页 / 生成后、/quotation/private-tour/library 素材库、My Workspace 任务页入口、手机 390。
// 前提：mock（pt-mock.js）在 MOCK_PORT（默认 8799），next dev 在 APP_URL（默认 3198，API_PROXY_TARGET 指向 mock）。
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { SELECT_HELPERS } = require("./select-menu-helper");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = `http://localhost:${process.env.MOCK_PORT || 8799}`;
const PORT = Number(process.env.CHROME_PORT) || 9347;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  → ${detail}` : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ctl(body) {
  await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(body) });
}
async function mockLog() {
  return (await fetch(`${MOCK}/__log`)).json();
}
const reqs = async (method, re) => (await mockLog()).filter((l) => l.method === method && re.test(l.path));

let ws;
let msgId = 0;
const pending = new Map();
let dialogAccept = true;
let dialogs = 0;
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
window.$q = (s, r = document) => r.querySelector(s);
window.$qa = (s, r = document) => [...r.querySelectorAll(s)];
window.$txt = () => document.querySelector('main')?.textContent ?? '';
window.$btn = (text, root = document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === text);
window.$set = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
};
window.$bg = (el) => getComputedStyle(el).backgroundColor;
window.$color = (el) => getComputedStyle(el).color;
`;
async function open(url, ready) {
  await goto(url);
  const ok = await waitFor(ready, 60000);
  await evaluate(HELPERS);
  return ok;
}
const BLUE = "rgb(59, 130, 246)";
const GREEN_ADD = "rgb(107, 142, 116)";
const OK_GREEN = "rgb(74, 222, 128)";
const RED = "rgb(248, 113, 113)";

async function run() {
  await ctl({ reset: true, role: "superadmin" });

  // ── ① 列表 ──
  check("列表页打开", await open(`${APP}/quotation`, "document.querySelector('[data-pt-quotes] tbody tr')"));
  check("面包屑 Quotation › Private Tour、标题、Newest first", await evaluate("return $txt().includes('Quotation › Private Tour') && $txt().includes('Private tour quotes') && $txt().includes('Newest first');"));
  check("表头 7 栏（同 preview）", await evaluate("return $qa('[data-pt-quotes] thead th').map(t => t.textContent).join('|') === 'Quote|Client|Travel dates|Guests|Options|Status|Updated';"));
  check("新的在前：Draft 第一行、Jan 8–9, 2027、15、Draft", await evaluate("const r = $qa('[data-pt-quotes] tbody tr')[0].textContent; return r.startsWith('Draft') && r.includes('ZZ Test Lin Family') && r.includes('Jan 8–9, 2027') && r.includes('15') && r.includes('Annie');"));
  check("已发的写 Quote sent；被 Revise 的写 (revised as 0014)", await evaluate("const t = $q('[data-pt-quote=\"11\"]').textContent; return t.includes('NPE-2026-0011') && t.includes('(revised as 0014)') && t.includes('Quote sent');"));
  check("Options 列写方案编号 01 · 02", await evaluate("return $q('[data-pt-quote=\"14\"]').textContent.includes('01 · 02');"));
  check("+ New quote 蓝色、Library 不是蓝色", await evaluate("return $bg($q('[data-pt-new]')) === '" + BLUE + "' && $bg($q('[data-pt-library]')) !== '" + BLUE + "';"));
  check("How to use 4 条（电脑版放顶上）", await evaluate("const d = $qa('details').filter(x => x.offsetParent !== null); return d.length === 1 && d[0].querySelectorAll('li').length === 4 && d[0].getBoundingClientRect().top < $q('[data-pt-quotes]').getBoundingClientRect().top;"));
  check("底下写同一批报价也在 My Workspace", await evaluate("return $txt().includes('The same quotes also show in My Workspace as tasks');"));

  await ctl({ noListExtras: true });
  await open(`${APP}/quotation`, "document.querySelector('[data-pt-quotes] tbody tr')");
  check("旧后端（列表没有 guests / option_codes）：不出 Guests 列，Options 写个数", await evaluate("return !$qa('[data-pt-quotes] thead th').some(t => t.textContent === 'Guests') && $q('[data-pt-quote=\"14\"]').children[3].textContent === '2';"));
  await ctl({ noListExtras: false });

  await open(`${APP}/quotation`, "document.querySelector('[data-pt-new]:not(:disabled)')");
  await evaluate("$q('[data-pt-new]').click(); return 1;");
  check("New quote：POST /api/pt/quotes body {}，跳到新草稿", await waitFor("location.pathname === '/quotation/private-tour/16'", 30000));
  const created = await reqs("POST", /^\/api\/pt\/quotes$/);
  check("New quote 的 body 是 {}（后端同时建 Workspace 任务）", created.length === 1 && JSON.stringify(created[0].body) === "{}", JSON.stringify(created));

  // ── ② 编辑页 ──
  const ED = `${APP}/quotation/private-tour/15`;
  const READY = "document.querySelector('[data-pt-foot]')";
  check("编辑页打开", await open(ED, READY));
  check("面包屑：Draft · ZZ Test Lin Family + My Workspace task WS-482 链接", await evaluate("return $txt().includes('Draft · ZZ Test Lin Family') && $q('[data-pt-task]').getAttribute('href') === '/workspace/482' && $q('[data-pt-task]').textContent.includes('WS-482');"));
  check("6 块卡片顺序同 preview", await evaluate("return $qa('main section h2').map(h => h.firstChild.textContent.trim()).join('|') === '1 Client & trip|2 Options|3 Vehicles|4 Prices|5 Pricing page texts|6 Layout';"));
  check("How to use 9 条", await evaluate("return $qa('details')[0].querySelectorAll('li').length === 9;"));
  check("Prints as 一行（同后端 build_snapshot 写法）", await evaluate("return $q('[data-pt-prints]').textContent === 'Prints as: JANUARY 8–9, 2027 | 2 DAYS · 1 NIGHT | 15 GUESTS · Based on 15 guests with individual hotel rooms.';"));
  check("Layout：Southwest Dark 默认选中 + More layouts 灰掉", await evaluate("return $q('[data-pt-layout=\"southwest_dark\"]').checked && $txt().includes('Southwest Dark · default') && $txt().includes('From Annie’s samples (coming).');"));
  check("底部三键：Save draft / Generate quote 蓝色、Preview PDF 不是", await evaluate("return $bg($q('[data-pt-save]')) === '" + BLUE + "' && $bg($q('[data-pt-generate]')) === '" + BLUE + "' && $bg($q('[data-pt-preview]')) !== '" + BLUE + "';"));
  check("+ Add option 灰绿", await evaluate("return $bg($q('[data-pt-add-option]')) === '" + GREEN_ADD + "';"));
  check("还没改：没有 Not saved yet", await evaluate("return !$q('[data-pt-msg]').textContent.includes('Not saved');"));
  check("第 5 块：四段文字从默认带出 + Reset to default", await evaluate("return $q('[data-pt-text=\"inclusions\"]').value === 'Van, driver tips, tours, park fees and hotel.' && $qa('[data-pt-reset]').length === 4;"));

  // 改字 ⇒ 红字 Not saved yet；Save draft 只发 client
  await evaluate("$set($q('[data-pt=\"client-name\"]'), 'ZZ Test Lin Family 2'); return 1;");
  await sleep(150);
  check("改了客人名：红字 Not saved yet: 1 change", await evaluate("const s = $q('[data-pt-msg] span'); return s.textContent === 'Not saved yet: 1 change' && $color(s) === '" + RED + "';"));
  await evaluate("$q('[data-pt-save]').click(); return 1;");
  await waitFor("$q('[data-pt-msg]').textContent === 'Saved'");
  let put = (await reqs("PUT", /^\/api\/pt\/quotes\/15$/)).pop();
  check("Save draft：PUT 只发 client 一块", put && JSON.stringify(Object.keys(put.body)) === '["client"]' && put.body.client.name === "ZZ Test Lin Family 2", JSON.stringify(put?.body));
  check("Saved 绿字", await evaluate("return $color($q('[data-pt-msg] span')) === '" + OK_GREEN + "';"));

  // 加方案、加天
  await evaluate("$q('[data-pt-add-option]').click(); return 1;");
  await waitFor("$q('[data-pt-option]')");
  check("+ Add option：新方案 01、展开", await evaluate("return $q('[data-pt-opt-code]').value === '01' && !!$q('[data-pt-add-day]');"));
  await evaluate("$set($q('[data-pt-opt-title]'), 'Wonders of the American Southwest'); return 1;");
  await evaluate("return $sel($q('[data-pt-pick-day]'), '1');");
  await evaluate("$q('[data-pt-add-day]').click(); return 1;");
  await evaluate("return $sel($q('[data-pt-pick-day]'), '2');");
  await evaluate("$q('[data-pt-add-day]').click(); return 1;");
  await waitFor("$qa('[data-pt-day]').length === 2");
  check("加两天：From: Itinerary day · 标题、文字带出", await evaluate("return $q('[data-pt-day=\"0\"]').textContent.includes('From: Itinerary day · DAY 01 | Valley of Fire & Page') && $q('[data-pt-day=\"0\"] textarea').value === 'Depart Las Vegas at 7:30 AM PT.';"));
  check("Overnight in 跟着行程日带出：Day 1 Page, AZ、Day 2 —", await evaluate("return $q('[data-pt-overnight=\"0\"]').dataset.value === '2' && $q('[data-pt-overnight=\"1\"]').dataset.value === '';"));
  await evaluate("$set($q('[data-pt-day=\"0\"] textarea'), 'Depart Las Vegas at 8 AM PT.'); return 1;");
  await sleep(100);
  check("改了天的文字：写 (edited)", await evaluate("return $q('[data-pt-day=\"0\"]').textContent.includes('(edited)');"));

  // 照片候选 = 这个方案的景点照片
  check("照片候选：Valley of Fire / Upper Antelope / Horseshoe Bend 的 5 张", await evaluate("return $qa('[data-pt-photo]').map(e => e.dataset.ptPhoto).sort().join(',') === '11,12,13,14,15';"));
  for (const id of [14, 11, 12, 13]) await evaluate(`$q('[data-pt-photo="${id}"]').click(); return 1;`);
  await sleep(100);
  check("勾 4 张：按勾的顺序编号、写 1 large + 3 small", await evaluate("return $q('[data-pt-photo=\"14\"]').textContent.includes('1') && $q('[data-pt-photo-count]').textContent === '4 picked → 1 large + 3 small';"));
  await evaluate("$q('[data-pt-photo=\"15\"]').click(); return 1;");
  await sleep(100);
  check("勾第 5 张：2 large + 3 small", await evaluate("return $q('[data-pt-photo-count]').textContent === '5 picked → 2 large + 3 small';"));
  await evaluate("$q('[data-pt-all-photos]').click(); return 1;");
  await sleep(100);
  check("Show all photos：全部 10 张", await evaluate("return $qa('[data-pt-photo]').length === 10;"));

  // 酒店：只列过夜城市
  check("Hotels：Night 1 · Page, AZ，只列 Page 的两家（停用的不列）", await evaluate("const h = $q('[data-pt-hotels]'); return h.textContent.includes('Night 1 · Page, AZ (where Day 01 ends)') && $qa('[data-pt-hotel]', h).map(e => e.dataset.ptHotel).join(',') === '1,2';"));
  await evaluate("$q('[data-pt-all-hotels]').click(); return 1;");
  await sleep(100);
  check("Show all hotels：4 家、带城市", await evaluate("return $qa('[data-pt-hotel]').length === 4 && $q('[data-pt-hotel=\"3\"]').textContent.includes('Grand Canyon Village, AZ');"));
  await evaluate("$q('[data-pt-all-hotels]').click(); return 1;");
  await evaluate("$q('[data-pt-hotel=\"1\"]').click(); $q('[data-pt-hotel=\"2\"]').click(); return 1;");
  await sleep(100);
  check("挑两家：✓", await evaluate("return $q('[data-pt-hotel=\"1\"]').textContent.startsWith('✓') && $q('[data-pt-hotel=\"2\"]').textContent.startsWith('✓');"));
  await evaluate("$q('[data-pt-all-hotels]').click(); return 1;");
  await evaluate("$q('[data-pt-hotel=\"3\"]').click(); return 1;");
  await sleep(100);
  check("第三家：红字 Pick at most 2 hotels", await evaluate("return $q('[data-pt-hotels]').textContent.includes('Pick at most 2 hotels for one option.') && !$q('[data-pt-hotel=\"3\"]').textContent.startsWith('✓');"));
  await evaluate("$q('[data-pt-all-hotels]').click(); return 1;");

  // 描述块、inclusions
  await evaluate("return $sel($q('[data-pt-pick-block]'), '4');");
  await evaluate("$q('[data-pt-add-block]').click(); return 1;");
  await waitFor("$q('[data-pt-block=\"0\"]')");
  check("+ Add description：标题 / 文字从景点带出", await evaluate("return $q('[data-pt-block=\"0\"] input').value === 'El Tovar Dining Room | Over a Century of History';"));
  check("Inclusions：meta 的 3 项可勾", await evaluate("return $qa('[data-pt-inclusions] input').length === 3;"));
  await evaluate("$set($q('[data-pt-new-incl]'), 'ZZ Test sandwiches'); return 1;");
  await evaluate("$q('[data-pt-add-incl]').click(); return 1;");
  await sleep(100);
  check("另加一项 inclusion：多一个、已勾", await evaluate("return $qa('[data-pt-inclusions] input').length === 4 && $qa('[data-pt-inclusions] input')[3].checked;"));

  // 车型 ⇒ 价格表
  check("还没挑车：价格表不出", await evaluate("return !$q('[data-pt-prices]');"));
  await evaluate("$q('[data-pt-vehicle=\"1\"]').click(); $q('[data-pt-vehicle=\"2\"]').click(); return 1;");
  await waitFor("$q('[data-pt-prices]')");
  check("价格表：方案 × 酒店两行、两种车两列", await evaluate("return $qa('[data-pt-prices] tbody tr').length === 2 && $qa('[data-pt-prices] thead th').map(t => t.textContent).join('|') === 'Option & hotel|17-seat|19-seat' && $qa('[data-pt-prices] tbody tr')[0].textContent.startsWith('Option 1 – Hampton Inn Page');"));
  check("空格：红框 + 红字列出、Generate 灰掉", await evaluate("return $qa('[data-pt-cell]').every(i => getComputedStyle(i).borderColor === '" + RED + "') && $q('[data-pt-empty-cells]').textContent.includes('Option 1 – Hyatt Place Page × 19-seat') && $q('[data-pt-generate]').disabled;"));
  const cells = await evaluate("return $qa('[data-pt-cell]').map(i => i.dataset.ptCell);");
  check("格子 key = 方案|酒店|车型", cells.length === 4 && cells.every((k) => /^o1\|h[12]\|v[12]$/.test(k)), cells.join(","));
  for (const [i, v] of ["630", "663", "630", "abc"].entries()) await evaluate(`$set($qa('[data-pt-cell]')[${i}], '${v}'); return 1;`);
  await sleep(100);
  check("填满：Generate 可以按", await evaluate("return !$q('[data-pt-generate]').disabled && !$q('[data-pt-empty-cells]');"));
  const putsBefore = (await reqs("PUT", /^\/api\/pt\/quotes\/15$/)).length;
  await evaluate("$q('[data-pt-save]').click(); return 1;");
  await sleep(500);
  check("价格写错（abc）：Save 红字指出哪一格、不发请求", await evaluate("const s = $q('[data-pt-msg] span'); return s.textContent === 'Price table, Option 1 – Hyatt Place Page × 19-seat: type a price like 630 or 630.50.' && $color(s) === '" + RED + "';") && (await reqs("PUT", /^\/api\/pt\/quotes\/15$/)).length === putsBefore);
  await evaluate("$set($qa('[data-pt-cell]')[3], '663.50'); return 1;");
  await evaluate("$set($q('[data-pt=\"note\"]'), 'Van 17-seat $1,850/day.'); return 1;");
  await evaluate("$set($q('[data-pt=\"valid-days\"]'), '21'); return 1;");
  await evaluate("$q('[data-pt-save]').click(); return 1;");
  await waitFor("$q('[data-pt-msg]').textContent === 'Saved'");
  put = (await reqs("PUT", /^\/api\/pt\/quotes\/15$/)).pop();
  check("Save draft：发 options / vehicles / prices / texts / internal_note", put && ["options", "vehicles", "prices", "texts", "internal_note"].every((k) => k in put.body) && !("client" in put.body), JSON.stringify(Object.keys(put?.body || {})));
  const o1 = put.body.options[0];
  check("方案：照片按勾的顺序拆成 2 大 3 小", JSON.stringify(o1.hero_photo_ids) === "[14,11]" && JSON.stringify(o1.small_photo_ids) === "[12,13,15]", JSON.stringify(o1));
  check("方案：酒店抄进副本（key、library_id、照片）", o1.hotels.length === 2 && o1.hotels[0].key === "h1" && o1.hotels[0].library_id === 1 && JSON.stringify(o1.hotels[0].photo_ids) === "[21]" && o1.hotels[0].breakfast_included === true);
  check("方案：天带 library_id、改过的文字、overnight_city_id", o1.days[0].library_id === 1 && o1.days[0].body === "Depart Las Vegas at 8 AM PT." && o1.days[0].overnight_city_id === 2 && o1.days[1].overnight_city_id === null);
  check("车型：抄进副本（tech_lines 拆成数组）", put.body.vehicles[0].key === "v1" && put.body.vehicles[0].library_id === 1 && JSON.stringify(put.body.vehicles[0].tech_lines) === '["Automatic","ABS, ESP"]');
  check("价格：整数分（630 ⇒ 63000，663.50 ⇒ 66350）", put.body.prices["o1|h1|v1"] === 63000 && put.body.prices["o1|h2|v2"] === 66350, JSON.stringify(put.body.prices));
  check("有效期 21 天：texts.valid_days = 21（数字）", put.body.texts.valid_days === 21);

  // Reset to default
  await evaluate("$set($q('[data-pt-text=\"terms\"]'), 'ZZ Test terms'); return 1;");
  await evaluate("$q('[data-pt-reset=\"terms\"]').click(); return 1;");
  await sleep(100);
  check("Reset to default：换回默认文字", await evaluate("return $q('[data-pt-text=\"terms\"]').value === 'This quote is valid for {valid_days} days.';"));

  // Preview：有没存的改动先 Save；400 原文红字
  await ctl({ failPreview: "Not ready yet: Option 1: pick 3 to 5 small photos." });
  await evaluate("$set($q('[data-pt=\"client-name\"]'), 'ZZ Test Lin Family'); return 1;");
  await evaluate("$q('[data-pt-preview]').click(); return 1;");
  await waitFor("$q('[data-pt-msg]').textContent.includes('Not ready yet')");
  let log = await mockLog();
  const iPut = log.findIndex((l) => l.method === "PUT" && l.path === "/api/pt/quotes/15");
  const iPrev = log.findIndex((l) => l.method === "POST" && l.path === "/api/pt/quotes/15/preview");
  check("Preview PDF：有没存的改动 ⇒ 先 PUT 再 POST preview", iPut >= 0 && iPrev > iPut, JSON.stringify(log.map((l) => l.method + " " + l.path)));
  check("Preview 400：detail 原文红字", await evaluate("const s = $q('[data-pt-msg] span'); return s.textContent === 'Not ready yet: Option 1: pick 3 to 5 small photos.' && $color(s) === '" + RED + "';"));
  await ctl({ failPreview: "" });
  await evaluate("$set($q('[data-pt=\"client-name\"]'), 'ZZ Test Lin Family '); return 1;");
  await evaluate("$set($q('[data-pt-new-incl]'), ''); return 1;");
  // 先存一个会让后端 400 的改动：Preview 不该再请求
  await evaluate("$set($q('[data-pt=\"guests\"]'), '1.5'); return 1;");
  await evaluate("$q('[data-pt-preview]').click(); return 1;");
  await sleep(500);
  log = await mockLog();
  check("Save 挡住（Guests 不是整数）：红字、不请求 preview", await evaluate("return $q('[data-pt-msg]').textContent === 'Guests: type a whole number, like 15.';") && !log.some((l) => l.path === "/api/pt/quotes/15/preview"));
  await evaluate("$set($q('[data-pt=\"guests\"]'), '15'); return 1;");
  await evaluate("$q('[data-pt-preview]').click(); return 1;");
  await waitFor("$q('[data-pt-msg]').textContent.includes('Saved · preview')");
  // 测试里的点击不算用户手势，浏览器拦了弹窗：不离开编辑页，提示里给 Open the preview 链接。
  check("Preview 成功（弹窗被拦）：先存、绿字 Saved · preview ready + Open the preview 链接、不离开编辑页", await evaluate("const s = $q('[data-pt-msg] span'); return s.textContent === 'Saved · preview ready: Open the preview' && $color(s) === '" + OK_GREEN + "' && $q('[data-pt-preview-link]').href.startsWith('blob:') && location.pathname === '/quotation/private-tour/15';"));

  // 离开提醒：改了没存，点站内链接要问
  await evaluate("$set($q('[data-pt=\"client-name\"]'), 'ZZ Test Lin Family X'); return 1;");
  await sleep(200);
  dialogAccept = false;
  dialogs = 0;
  await evaluate("[...document.querySelectorAll('a')].find(a => a.getAttribute('href') === '/quotation').click(); return 1;");
  await sleep(800);
  check("没存就点面包屑 Quotation › Private Tour：问一句，选留下就不跳", dialogs >= 1 && (await evaluate("return location.pathname === '/quotation/private-tour/15';")), `dialogs=${dialogs}`);
  dialogAccept = true;
  await evaluate("$set($q('[data-pt=\"client-name\"]'), 'ZZ Test Lin Family'); return 1;");

  // Generate 400 ⇒ 红字；Generate 成功 ⇒ 只读
  await ctl({ failGenerate: "Not ready yet: Vehicles: two vehicles have the same name." });
  await evaluate("$q('[data-pt-generate]').click(); return 1;");
  await waitFor("$q('[data-pt-msg]').textContent.includes('two vehicles')");
  check("Generate 400：detail 原文红字、还在编辑页", await evaluate("return $q('[data-pt-msg]').textContent === 'Not ready yet: Vehicles: two vehicles have the same name.' && !!$q('[data-pt-save]');"));
  await ctl({ failGenerate: "" });
  await evaluate("$q('[data-pt-generate]').click(); return 1;");
  check("Generate 成功：出单号、整页只读", await waitFor("$q('[data-pt-banner]')", 20000));
  check("绿字：NPE-2026-0017 is ready. Download the PDF and email it to the client.", await evaluate("return $q('[data-pt-banner]').textContent.includes('NPE-2026-0017 is ready. Download the PDF and email it to the client.') && $q('[data-pt-banner]').textContent.includes('read-only');"));
  check("Quote sent · valid 21 days、Download PDF 蓝色、链接 /api/pt/quotes/15/pdf", await evaluate("return $txt().includes('Quote sent · valid 21 days') && $q('[data-pt-download]').getAttribute('href') === '/api/pt/quotes/15/pdf' && $bg($q('[data-pt-download]')) === '" + BLUE + "';"));
  check("只读价格表：$630 / $663.50", await evaluate("const t = $q('[data-pt-ro-prices]').textContent; return t.includes('$630') && t.includes('$663.50') && !$q('[data-pt-ro-prices] input');"));
  check("没有 Save draft / 输入框", await evaluate("return !$q('[data-pt-save]') && !$q('main input');"));
  await evaluate("$q('[data-pt-revise]').click(); return 1;");
  check("Revise：POST revise、跳到新草稿", await waitFor("location.pathname === '/quotation/private-tour/18'", 30000));
  check("新草稿内容带过来（客人、价格）", await waitFor("document.querySelector('[data-pt=\"client-name\"]')?.value === 'ZZ Test Lin Family'", 30000));

  // 打开已发的旧报价：没有 is ready 那句
  await open(`${APP}/quotation/private-tour/11`, "document.querySelector('[data-pt-banner]')");
  check("打开旧的已发报价：只写 Generated … by Lily · read-only", await evaluate("const t = $q('[data-pt-banner]').textContent; return !t.includes('is ready') && t.includes('by Lily') && t.includes('read-only');"));
  check("旧报价面包屑：NPE-2026-0011 · ZZ Test Hiking Club", await evaluate("return $txt().includes('NPE-2026-0011 · ZZ Test Hiking Club');"));

  await open(`${APP}/quotation/private-tour/999`, "document.querySelector('main section')");
  check("不存在的报价：写 This quote does not exist", await waitFor("$txt().includes('This quote does not exist')"));

  // ── My Workspace 任务页 ──
  check("任务页（去向 private_tour）：Private tour quotes 卡片", await open(`${APP}/workspace/482`, "document.querySelector('[data-pt-item-quotes] li')"));
  check("列出这条任务的报价、点开去编辑页", await evaluate("return $qa('[data-pt-item-quote]').length >= 3 && $q('[data-pt-item-quote=\"15\"] a').getAttribute('href') === '/quotation/private-tour/15';"));
  check("没有 TCQ 的 Review 占位", await evaluate("return !$q('[data-review-placeholder]');"));
  await evaluate("$q('[data-pt-item-new]').click(); return 1;");
  await waitFor("location.pathname.startsWith('/quotation/private-tour/') && location.pathname !== '/quotation/private-tour/15'", 30000);
  const fromItem = (await reqs("POST", /^\/api\/pt\/quotes$/)).pop();
  check("任务页 + New quote：POST {item_id: 482}", fromItem && fromItem.body.item_id === 482, JSON.stringify(fromItem?.body));

  // ── ④ 素材库 ──
  await ctl({ reset: true, role: "admin" });
  const LIB = `${APP}/quotation/private-tour/library`;
  check("素材库打开（默认 Hotels）", await open(LIB, "document.querySelector('[data-pt-items=\"hotels\"] tbody tr')"));
  check("6 个标签（同 preview 顺序）+ 在用的个数", await evaluate("return $qa('[data-pt-ltab]').map(b => b.textContent).join('|') === 'Itinerary days 3|Attractions 4|Hotels 4|Vehicles 2|Layouts|Default texts';"));
  check("Hotels 表头（Rate / night (internal) 灰字）", await evaluate("return $qa('[data-pt-items] thead th').map(t => t.textContent).join('|') === 'Name|City|Breakfast|Rate / night (internal)|Photos|Updated|' && $qa('[data-pt-row=\"1\"] td')[3].textContent === '$189 · group rate';"));
  check("停用的默认不列；勾 Show inactive 才列、写 (inactive)", await evaluate("return !$q('[data-pt-row=\"5\"]');") && (await evaluate("$q('[data-pt-show-inactive]').click(); await new Promise(r => setTimeout(r, 100)); return $q('[data-pt-row=\"5\"]').textContent.includes('(inactive)');")));
  await evaluate("$q('[data-pt-edit=\"3\"]').click(); return 1;");
  await waitFor("$q('[data-pt-form=\"3\"]')");
  check("编辑酒店：Rate 虚线框写 Price · Internal, not printed on the quote", await evaluate("return $q('[data-pt-rate-box]').textContent.includes('Price · Internal, not printed on the quote') && $q('[data-pt-f=\"rate_per_night\"]').value === '289.00';"));
  check("编辑框：City = Grand Canyon Village, AZ；照片 2 张、★ 封面", await evaluate("return $q('[data-pt-form=\"3\"] [data-pt-f=\"city_id\"]').dataset.value === '3' && $qa('[data-pt-photo-link]').length === 2 && $bg($q('[data-pt-cover=\"22\"]')) === '" + BLUE + "';"));
  check("没改：Save 灰掉", await evaluate("return $q('[data-pt-form-save]').disabled;"));
  await evaluate("$set($q('[data-pt-f=\"rate_per_night\"]'), '299'); return 1;");
  await evaluate("$q('[data-pt-cover=\"23\"]').click(); return 1;");
  await sleep(100);
  check("改了：红字 Not saved yet", await evaluate("return $q('[data-pt-form=\"3\"]').textContent.includes('Not saved yet');"));
  await evaluate("$q('[data-pt-form-save]').click(); return 1;");
  await waitFor("$q('[data-pt-saved]')");
  put = (await reqs("PUT", /^\/api\/pt\/library\/hotels\/3$/)).pop();
  check("Save：PUT 只发改了的字段（rate_per_night、photos）", put && JSON.stringify(Object.keys(put.body).sort()) === '["photos","rate_per_night"]' && put.body.rate_per_night === "299" && put.body.photos[1].is_cover === true && put.body.photos[0].is_cover === false, JSON.stringify(put?.body));
  check("Saved 绿字、表格 $299", await evaluate("return $color($q('[data-pt-saved]')) === '" + OK_GREEN + "' && $qa('[data-pt-row=\"3\"] td')[3].textContent.startsWith('$299');"));

  // 停用 = 取消 Active 再 Save
  await evaluate("$q('[data-pt-edit=\"4\"]').click(); return 1;");
  await waitFor("$q('[data-pt-form=\"4\"]')");
  await evaluate("$q('[data-pt-form=\"4\"] [data-pt-f=\"is_active\"]').click(); return 1;");
  check("取消 Active：还没请求（先选后存）", (await reqs("PUT", /^\/api\/pt\/library\/hotels\/4$/)).length === 0);
  await evaluate("$q('[data-pt-form-save]').click(); return 1;");
  await waitFor("$q('[data-pt-saved]')");
  put = (await reqs("PUT", /^\/api\/pt\/library\/hotels\/4$/)).pop();
  check("Save：PUT {is_active: false}", put && JSON.stringify(put.body) === '{"is_active":false}', JSON.stringify(put?.body));

  // + New：当场加城市、400 原文
  await evaluate("$q('[data-pt-new-item]').click(); return 1;");
  await waitFor("$q('[data-pt-form=\"new\"]')");
  await evaluate("return $sel($q('[data-pt-form=\"new\"] [data-pt-f=\"city_id\"]'), '__new');");
  await waitFor("$q('[data-pt-new-city]')");
  check("+ New city…：当场填城市名 / 州、Add city 蓝色（直接存）", await evaluate("return $bg($q('[data-pt-city-add]')) === '" + BLUE + "';"));
  await evaluate("$set($q('[data-pt-city-name]'), 'Kanab'); $set($q('[data-pt-city-state]'), 'UT'); return 1;");
  await evaluate("$q('[data-pt-city-add]').click(); return 1;");
  await waitFor("$q('[data-pt-form=\"new\"] [data-pt-f=\"city_id\"]').dataset.value === '101'");
  const cityPost = (await reqs("POST", /^\/api\/pt\/library\/cities$/)).pop();
  check("Add city：POST cities {name, state}，新城市选上", cityPost && cityPost.body.name === "Kanab" && cityPost.body.state === "UT");
  await evaluate("$set($q('[data-pt-form=\"new\"] [data-pt-f=\"name\"]'), 'ZZ Test bad'); return 1;");
  await evaluate("$q('[data-pt-form=\"new\"] [data-pt-form-save]').click(); return 1;");
  await waitFor("$q('[data-pt-form-err]')");
  check("新建 400：detail 原文红字", await evaluate("return $q('[data-pt-form-err]').textContent === 'Name must be text of at most 120 characters.' && $color($q('[data-pt-form-err]')) === '" + RED + "';"));
  await evaluate("$set($q('[data-pt-form=\"new\"] [data-pt-f=\"name\"]'), 'ZZ Test Kanab Inn'); return 1;");
  await evaluate("$set($q('[data-pt-form=\"new\"] [data-pt-f=\"rate_per_night\"]'), '$1,89x'); return 1;");
  await evaluate("$q('[data-pt-form=\"new\"] [data-pt-form-save]').click(); return 1;");
  await sleep(200);
  check("房价写错：前端先挡（红字）", await evaluate("return $q('[data-pt-form-err]').textContent === 'Rate per night: type a price like 189 or 189.50.';"));
  await evaluate("$set($q('[data-pt-form=\"new\"] [data-pt-f=\"rate_per_night\"]'), '159'); return 1;");

  // 照片上传：类型、大小
  await ctl({ maxBytes: 1000 });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pt-"));
  const big = path.join(tmp, "big.png");
  const txt = path.join(tmp, "note.txt");
  const small = path.join(tmp, "small.png");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  fs.writeFileSync(big, Buffer.concat([png, Buffer.alloc(3000)]));
  fs.writeFileSync(txt, "hello");
  fs.writeFileSync(small, png);
  await open(LIB + "?tab=attractions", "document.querySelector('[data-pt-items=\"attractions\"] tbody tr')");
  check("?tab=attractions：打开 Attractions 标签", await evaluate("return $q('[data-pt-ltab=\"attractions\"]').getAttribute('aria-selected') === 'true';"));
  await evaluate("$q('[data-pt-edit=\"4\"]').click(); return 1;");
  await waitFor("$q('[data-pt-upload]')");
  check("照片说明：上限按后端 max_bytes 写（不写死 5 MB）", await evaluate("return $q('[data-pt-photos-field]').textContent.includes('up to 1 KB each');"));
  const setFile = async (file) => {
    const doc = await cdp("DOM.getDocument", { depth: -1 });
    const { nodeId } = await cdp("DOM.querySelector", { nodeId: doc.root.nodeId, selector: "[data-pt-upload]" });
    await cdp("DOM.setFileInputFiles", { nodeId, files: [file] });
  };
  await setFile(txt);
  await waitFor("$q('[data-pt-photo-err]')");
  check("传 .txt：红字 Only JPG, PNG or WebP photos can be uploaded.", await evaluate("return $q('[data-pt-photo-err]').textContent === 'Only JPG, PNG or WebP photos can be uploaded.';"));
  await setFile(big);
  await waitFor("$q('[data-pt-photo-err]')?.textContent.includes('too large')");
  check("太大：红字 This photo is too large (…). The limit is …（不发请求）", await evaluate("return $q('[data-pt-photo-err]').textContent === 'This photo is too large (3 KB). The limit is 1 KB.';") && (await reqs("POST", /^\/api\/pt\/photos$/)).length === 0);
  await setFile(small);
  await waitFor("$qa('[data-pt-photo-link]').length === 1");
  check("传一张：POST /api/pt/photos（multipart）、挂上当封面（还要 Save）", (await reqs("POST", /^\/api\/pt\/photos$/)).length === 1 && (await evaluate("return $bg($q('[data-pt-photo-link] [data-pt-cover]')) === '" + BLUE + "' && $q('[data-pt-form=\"4\"]').textContent.includes('Not saved yet');")));
  await evaluate("$q('[data-pt-form-save]').click(); return 1;");
  await waitFor("$q('[data-pt-saved]')");
  put = (await reqs("PUT", /^\/api\/pt\/library\/attractions\/4$/)).pop();
  check("Save：photos 整份 [{photo_id, is_cover:true}]", put && put.body.photos.length === 1 && put.body.photos[0].is_cover === true, JSON.stringify(put?.body));
  await ctl({ maxBytes: 15728640 });

  // Linked product
  await evaluate("$q('[data-pt-edit=\"1\"]').click(); return 1;");
  await waitFor("$q('[data-pt-form=\"1\"] [data-pt-f=\"product_code\"]')");
  check("景点 Linked product：显示 UAC01、可搜", await evaluate("return $q('[data-pt-form=\"1\"] [data-pt-f=\"product_code\"]').dataset.value === 'UAC01' && !!$q('[data-pt-product-search]');"));
  await evaluate("$set($q('[data-pt-product-search]'), 'grand'); return 1;");
  await waitFor("(await $selOptions($q('[data-pt-form=\"1\"] [data-pt-f=\"product_code\"]'))).some(o => o.value === 'GCS01')", 8000).catch(() => false);
  const prodQ = (await mockLog()).filter((l) => l.path === "/api/pt/products").pop();
  check("搜产品：GET /api/pt/products?q=grand", prodQ && prodQ.query.includes("q=grand"), JSON.stringify(prodQ));
  await evaluate("$q('[data-pt-form-cancel]').click(); return 1;");

  // 行程日
  await evaluate("$q('[data-pt-ltab=\"days\"]').click(); return 1;");
  await waitFor("$q('[data-pt-items=\"days\"]')");
  check("Itinerary days 表头 + Linked attractions / Overnight in", await evaluate("return $qa('[data-pt-items] thead th').map(t => t.textContent).join('|') === 'Title|Linked attractions|Overnight in|Updated|' && $q('[data-pt-row=\"2\"]').textContent.includes('Upper Antelope Canyon, Horseshoe Bend') && $q('[data-pt-row=\"1\"]').textContent.includes('Page, AZ');"));
  await evaluate("$q('[data-pt-edit=\"1\"]').click(); return 1;");
  await waitFor("$q('[data-pt-form=\"1\"]')");
  await evaluate("$q('[data-pt-attr=\"2\"]').click(); return 1;");
  await evaluate("$q('[data-pt-form-save]').click(); return 1;");
  await waitFor("$q('[data-pt-saved]')");
  put = (await reqs("PUT", /^\/api\/pt\/library\/days\/1$/)).pop();
  check("行程日：勾景点 ⇒ PUT {attraction_ids:[3,2]}", put && JSON.stringify(put.body) === '{"attraction_ids":[3,2]}', JSON.stringify(put?.body));

  // Vehicles / Layouts / Default texts
  await evaluate("$q('[data-pt-ltab=\"vehicles\"]').click(); return 1;");
  await waitFor("$q('[data-pt-items=\"vehicles\"]')");
  check("Vehicles 表头", await evaluate("return $qa('[data-pt-items] thead th').map(t => t.textContent).join('|') === 'Name|Seats|Photos|Updated|';"));
  await evaluate("$q('[data-pt-ltab=\"layouts\"]').click(); return 1;");
  check("Layouts：Southwest Dark 三页（方案页 / 价格页 / 车型页）", await waitFor("$q('[data-pt-layouts-tab]')?.textContent.includes('Page per option') && $q('[data-pt-layouts-tab]').textContent.includes('Pricing page') && $q('[data-pt-layouts-tab]').textContent.includes('Vehicle page')"));
  await evaluate("$q('[data-pt-ltab=\"texts\"]').click(); return 1;");
  await waitFor("$q('[data-pt-texts] textarea')");
  check("Default texts：6 项（有效期数字 + 5 段文字）、去掉 Private tour: 前缀", await evaluate("return $qa('[data-pt-term]').length === 6 && $q('[data-pt-texts]').textContent.includes('Quote valid for (days)') && !$q('[data-pt-texts]').textContent.includes('Private tour:');"));
  await evaluate("$set($q('[data-pt-term=\"pt_terms_text\"]'), 'ZZ Test terms {valid_days}'); return 1;");
  await evaluate("$q('[data-pt-texts-save]').click(); return 1;");
  await waitFor("$q('[data-pt-texts]').textContent.includes('Saved')");
  put = (await reqs("PUT", /^\/api\/pt\/settings\/terms$/)).pop();
  check("Default texts Save：只发改了的那一项、绿字 Saved", put && JSON.stringify(put.body) === '{"pt_terms_text":"ZZ Test terms {valid_days}"}' && (await evaluate("return [...$qa('[data-pt-texts] [role=status]')].some(s => s.textContent === 'Saved' && $color(s) === '" + OK_GREEN + "');")), JSON.stringify(put?.body));

  // 没有 quotation.rates_edit 的员工：只读
  await ctl({ role: "staff" });
  await open(LIB, "document.querySelector('[data-pt-items=\"hotels\"] tbody tr')");
  check("员工（没 rates_edit）：没有 + New、按钮写 View", await evaluate("return !$q('[data-pt-new-item]') && $q('[data-pt-edit=\"1\"]').textContent === 'View';"));
  await evaluate("$q('[data-pt-edit=\"1\"]').click(); return 1;");
  await waitFor("$q('[data-pt-form=\"1\"]')");
  check("员工打开：输入框灰掉、没有 Save、没有 Upload", await evaluate("return $q('[data-pt-form=\"1\"] [data-pt-f=\"name\"]').disabled && !$q('[data-pt-form-save]') && !$q('[data-pt-upload]');"));
  await evaluate("$q('[data-pt-ltab=\"texts\"]').click(); return 1;");
  check("员工 Default texts：写只有能改价目的人能看（不请求 settings）", await waitFor("$q('[data-pt-texts-locked]')") && (await mockLog()).every((l) => l.path !== "/api/pt/settings"));

  // ── ⑤ 手机 390 ──
  await ctl({ role: "superadmin" });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await open(ED, READY);
  await sleep(500);
  check("手机：整页不左右晃", await evaluate("return document.documentElement.scrollWidth <= window.innerWidth + 1;"), String(await evaluate("return document.documentElement.scrollWidth + '/' + window.innerWidth;")));
  check("手机：卡片说明收进「i」", await evaluate("return $qa('[data-phone-info]').length >= 5 && $qa('main section h2 + span').every(s => getComputedStyle(s).display === 'none');"));
  check("手机：Preview PDF 收进 ⋯", await evaluate("return !!$q('[data-pt-foot] [data-phone-more]') && $q('[data-pt-foot] [data-pt-preview]').offsetParent === null;"));
  check("手机：How to use 在页面最底", await evaluate("const d = $qa('details').filter(x => x.offsetParent !== null); return d.length === 1 && d[0].getBoundingClientRect().top > $q('[data-pt-foot]').getBoundingClientRect().top - 5;"));
  await open(`${APP}/quotation/private-tour/library`, "document.querySelector('[data-pt-items] tbody tr')");
  check("手机：素材库表格在卡片里滑、整页不晃", await evaluate("return document.documentElement.scrollWidth <= window.innerWidth + 1;"));
  await cdp("Emulation.clearDeviceMetricsOverride");

  // ── 401 ──
  await ctl({ unauth: true });
  await goto(`${APP}/quotation`);
  check("401：跳旧后台登录页", await waitFor("location.pathname === '/auth/login'", 20000));
  await ctl({ unauth: false, reset: true });
}

async function main() {
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(__dirname, "chrome-profile")}`, "--window-size=1600,1000", "about:blank"]);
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
    if (msg.method === "Page.javascriptDialogOpening") {
      dialogs++;
      cdp("Page.handleJavaScriptDialog", { accept: dialogAccept });
    }
  };
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: SELECT_HELPERS });
  await cdp("Runtime.enable");
  await cdp("DOM.enable");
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
