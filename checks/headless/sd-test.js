// G430 Special days（Annie 2026-12-10「430动手」，preview v2 https://claude.ai/artifact/XpB7F4oy24PP4mDJCSwFWz ）。
// Content Studio › Special days（Days / Categories）+ Main manifest 黄框 / 冲突红行。mock = sd-mock.js（cs-mock / man-mock 做上游）。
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
async function mockLog() {
  return (await fetch(`${MOCK}/__log`)).json();
}

let ws;
let msgId = 0;
const pending = new Map();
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
window.$ = (s, r=document) => r.querySelector(s);
window.$$ = (s, r=document) => [...r.querySelectorAll(s)];
window.$btn = (text, root=document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text));
window.$set = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
};
window.$ymd = (n) => { const t = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); const [y,m,d] = t.split('-').map(Number); return new Date(Date.UTC(y, m-1, d+n)).toISOString().slice(0,10); };
window.$rowIds = () => $$('[data-sd-row]').map(r => Number(r.dataset.sdRow));
window.$note = () => { const n = $('[data-sd-note]'); return n ? n.dataset.sdNote + ':' + n.textContent.trim() : ''; };
window.$noScroll = () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;
`;
const h = () => evaluate(HELPERS);
const writes = async (since, pred = () => true) => (await mockLog()).slice(since).filter((e) => e.method !== "GET" && pred(e));

async function openStudio(tab) {
  await ctl({ upstream: "cs" });
  await goto(`${APP}/settings/content-studio`);
  await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.includes('Special days'))", 60000);
  await h();
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Special days') && b.textContent.includes('Tour / Ticket')).click();");
  await waitFor("document.querySelector('[data-sd-days]')");
  if (tab) {
    await evaluate(`[...document.querySelectorAll('[role=tab]')].find(b => b.textContent.trim() === ${JSON.stringify(tab)}).click();`);
    await sleep(200);
  }
  await waitFor(tab === "Categories" ? "document.querySelector('[data-sd-cat]')" : "document.querySelector('[data-sd-row]') || document.querySelector('[data-sd-empty]')");
}

async function run() {
  // ── Content Studio 卡片 ──
  await ctl({ reset: true });
  await openStudio();
  await goto(`${APP}/settings/content-studio`);
  await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.includes('Special days'))", 60000);
  await h();
  check(
    "卡片：第 8 张「Special days」，玫红 #f43f5e，标签 Tour / Ticket，没有开关读取",
    await evaluate("const cards = [...document.querySelectorAll('button')].filter(b => b.textContent.includes('→') && b.style.getPropertyValue('--ac')); const c = cards.find(b => b.textContent.includes('Special days')); return cards.length >= 7 && cards[cards.length - 1] === c && c.style.getPropertyValue('--ac') === '#f43f5e' && c.textContent.includes('Tour / Ticket');"),
  );

  // ── Days 列表 ──
  await ctl({ reset: true });
  await openStudio();
  check("Days 默认：只列今天以后、生效的，近的在前（5、6 今天，1 两周后，7 25 天后，2 一个月后）", JSON.stringify(await evaluate("return $rowIds();")) === "[5,6,1,7,2]", JSON.stringify(await evaluate("return $rowIds();")));
  check("两个标签 Days / Categories", JSON.stringify(await evaluate("return $$('[role=tab]').map(b => b.textContent.trim());")) === '["Days","Categories"]');
  check("列表：Lunch offered 绿字 Turkey, Veggie；分类标签 + Tour / Ticket", await evaluate("const r = $('[data-sd-row=\"5\"]'); return r.textContent.includes('Turkey, Veggie') && r.textContent.includes('Lunch options change') && r.textContent.includes('Tour');"));
  check("右边预览：最近一条的 📢 文字 + 只画 Turkey / Veggie", await evaluate("return $('[data-sd-preview-body]')?.textContent.includes('Turkey or Veggie only today') && JSON.stringify($$('[data-sd-preview-meal]').map(e => e.dataset.sdPreviewMeal)) === '[\"Turkey\",\"Veggie\"]';"));
  const before = (await mockLog()).length;
  await evaluate("$('[data-sd-show-past]').click();");
  await waitFor("$rowIds().includes(3)");
  const q = (await mockLog()).slice(before).filter((e) => e.path === "/api/settings/special-days" && e.method === "GET").pop()?.query ?? "";
  check("Show the last 12 months and switched-off days：GET 带 from = 今天往前 365 天、include_inactive=true；列出过去的 3 和停用的 4（标 off）", (await evaluate(`return $rowIds().includes(3) && $rowIds().includes(4) && $('[data-sd-row="4"]').textContent.includes('(off)');`)) && q.includes(`from=${await evaluate("return $ymd(-365);")}`) && q.includes("include_inactive=true"), q);
  await evaluate("$('[data-sd-show-past]').click();");
  await waitFor("!$rowIds().includes(3)");

  // ── Add 表单：内置类别锁 Tour、至少一样餐、先选后存 ──
  await evaluate("$('[data-sd-open-add]').click();");
  await waitFor("document.querySelector('[data-sd-form=add]')");
  check("+ Add special days 不是蓝键（只打开表单）", await evaluate("return !$('[data-sd-open-add]').className.includes('3b82f6');"));
  check("默认类别 Lunch options change ⇒ Ticket 灰掉不能点、灰字 tours only；三样餐默认全勾", await evaluate("const t = $('[data-sd-group=ticket]'); return t.disabled && t.getAttribute('aria-disabled') === 'true' && !!$('[data-sd-tour-only]') && $$('[data-sd-meal]').every(c => c.checked) && $$('[data-sd-meal]').length === 3;"));
  check("Save 是蓝键（#3b82f6）；+ Add a day 灰绿（#6b8e74）", await evaluate("return $('[data-sd-save]').className.includes('bg-[#3b82f6]') && $('[data-sd-add-day]').className.includes('bg-[#6b8e74]');"));
  check("顶上黄字「1 unsaved change(s)」只在改了以后出", !(await evaluate("return document.body.textContent.includes('unsaved change(s)');")));
  const d1 = await evaluate("return $ymd(40);");
  const d2 = await evaluate("return $ymd(41);");
  await evaluate(`$set($('[data-sd-day-in]'), '${d2}');`);
  await evaluate("$('[data-sd-add-day]').click();");
  await evaluate(`$set($('[data-sd-day-in]'), '${d1}');`);
  await evaluate("$('[data-sd-add-day]').click();");
  await sleep(150);
  check("Pick days：+ Add a day 加两天，按日期排好", JSON.stringify(await evaluate("return $$('[data-sd-chip]').map(e => e.dataset.sdChip);")) === JSON.stringify([d1, d2]));
  check("改了以后顶上黄字「1 unsaved change(s)」", await evaluate("return document.body.textContent.includes('1 unsaved change(s)');"));
  await evaluate(`$set($('[data-sd-day-in]'), '${d1}');`);
  await evaluate("$('[data-sd-add-day]').click();");
  await sleep(100);
  check("同一天再加：红字 already on the list", (await evaluate("return $note();")) === "error:That day is already on the list.");
  let w = (await mockLog()).length;
  await evaluate("$('[data-sd-save]').click();");
  await sleep(300);
  check("没勾产品就 Save：红字 Tick at least one product.，不发请求", (await evaluate("return $note();")) === "error:Tick at least one product." && !(await writes(w)).length);
  await evaluate("$('[data-sd-product=PANTX1]').click();");
  await evaluate("$$('[data-sd-meal]').forEach(c => c.checked && c.click());");
  await sleep(100);
  check("三样都不勾：预览红字", await evaluate("return document.querySelector('[data-sd-preview]').textContent.includes('Tick at least one lunch option.');"));
  await evaluate("$('[data-sd-save]').click();");
  await sleep(300);
  check("Lunch offered 一样都不勾就 Save：红字 Tick at least one lunch option.，不发请求", (await evaluate("return $note();")) === "error:Tick at least one lunch option." && !(await writes(w)).length);
  await evaluate("$('[data-sd-meal=turkey]').click(); $('[data-sd-meal=veggie]').click();");
  await evaluate(`$set($('[data-sd-title]'), 'ZZ Test lunch'); $set($('[data-sd-body]'), 'ZZ Test: Turkey or Veggie only.');`);
  await sleep(150);
  check("预览跟着表单：文字 + 只画勾了的两样", await evaluate("return $('[data-sd-preview-body]').textContent.includes('ZZ Test: Turkey or Veggie only.') && $$('[data-sd-preview-meal]').length === 2;"));
  check("先选后存：到这里一条写请求都没有", !(await writes(w)).length);
  // 范围模式：超过 62 天红字，Save 不发
  await evaluate("$('[data-sd-date-mode=range]').click();");
  await evaluate(`$set($('[data-sd-from]'), $ymd(40)); $set($('[data-sd-to]'), $ymd(110));`);
  await sleep(150);
  check("From – to 超过 62 天：当场红字 Pick 62 days or fewer.", (await evaluate("return $('[data-sd-range-error]')?.textContent.trim();")) === "Pick 62 days or fewer.");
  await evaluate("$('[data-sd-save]').click();");
  await sleep(300);
  check("超过 62 天按 Save：红字、不发请求", (await evaluate("return $note();")) === "error:Pick 62 days or fewer." && !(await writes(w)).length);
  // 回到 Pick days 存
  await evaluate("$('[data-sd-date-mode=days]').click();");
  await sleep(100);
  await evaluate("$('[data-sd-save]').click();");
  await waitFor("$note().startsWith('ok:')");
  let post = (await writes(w, (e) => e.path === "/api/settings/special-days")).pop();
  check(
    "Save：POST {days:[两天], category_key lunch_options_change, product_group tour, product_codes [PANTX1], allowed_lunch [turkey, veggie]}",
    post && JSON.stringify(post.body.days) === JSON.stringify([d1, d2]) && post.body.category_key === "lunch_options_change" && post.body.product_group === "tour" && JSON.stringify(post.body.product_codes) === '["PANTX1"]' && JSON.stringify(post.body.allowed_lunch) === '["turkey","veggie"]' && post.body.title === "ZZ Test lunch" && !("date_from" in post.body),
    JSON.stringify(post?.body),
  );
  check("存好：绿字 ✓ Saved — 2 day(s)", (await evaluate("return $note();")) === "ok:✓ Saved — 2 day(s)" && (await evaluate("return getComputedStyle($('[data-sd-note]')).color;")) === "rgb(22, 163, 74)");
  check("存好：列表重读、两天都在；表单关掉；顶上不再有 unsaved", (await waitFor(`$$('[data-sd-day="${d1}"],[data-sd-day="${d2}"]').length === 2`)) && !(await evaluate("return !!$('[data-sd-form]');")) && !(await evaluate("return document.body.textContent.includes('unsaved change(s)');")));
  check(
    "冲突黄框：两单、写明没改没重发、Notice；单号链接去 Main manifest 那天 Bus 那一单",
    await evaluate(`const b = $('[data-sd-conflicts]'); const a = b?.querySelector('a'); return !!b && b.textContent.includes('2 orders on these days already chose a lunch that is no longer offered.') && b.textContent.includes('not changed') && b.textContent.includes('Notice') && b.textContent.includes('2 Beef') && a.getAttribute('href') === '/manifests?date=${d1}&tab=bus&order=R-9001';`),
  );

  // 契约 4.1 之 4：类别存过（后端当场重算冲突）⇒ Days 重读列表、旧冲突黄框收起
  await evaluate("[...document.querySelectorAll('[role=tab]')].find(b => b.textContent.trim() === 'Categories').click();");
  await waitFor("document.querySelector('[data-sd-cat=road_closure] [data-sd-cat-label]')");
  await evaluate("$set($('[data-sd-cat=road_closure] [data-sd-cat-label]'), 'ZZ Test closure');");
  await evaluate("$('[data-sd-cat-save]').click();");
  await waitFor("$('[data-sd-cat-note]')?.dataset.sdCatNote === 'ok'");
  await evaluate("[...document.querySelectorAll('[role=tab]')].find(b => b.textContent.trim() === 'Days').click();");
  check(
    "类别存过：Days 列表重读（行上是新类别名），上次保存的冲突黄框收起（后端已重算，不显示旧冲突）",
    (await waitFor("$('[data-sd-row=\"2\"]')?.textContent.includes('ZZ Test closure')")) && !(await evaluate("return !!$('[data-sd-conflicts]');")),
    await evaluate("return $('[data-sd-row=\"2\"]')?.textContent;"),
  );

  // 范围存（date_from / date_to）+ 非午餐类别 + Ticket
  await evaluate("$('[data-sd-open-add]').click();");
  await waitFor("document.querySelector('[data-sd-form=add]')");
  await evaluate("$set($('[data-sd-category]'), 'road_closure');");
  await sleep(150);
  check("换成别的类别：Ticket 能点、没有 Lunch offered、tours only 灰字消失", await evaluate("return !$('[data-sd-group=ticket]').disabled && !$('[data-sd-lunch]') && !$('[data-sd-tour-only]');"));
  check("别的类别的预览：Lunch options stay as usual", await evaluate("return $('[data-sd-preview]').textContent.includes('Lunch options stay as usual.');"));
  await evaluate("$('[data-sd-group=ticket]').click();");
  await waitFor("document.querySelector('[data-sd-product=TUPPER]')");
  check("切到 Ticket：产品换成 Ticket 那组", await evaluate("return !!$('[data-sd-product=TUPPER]') && !$('[data-sd-product=PANTX1]');"));
  await evaluate("$('[data-sd-product=TUPPER]').click(); $('[data-sd-date-mode=range]').click();");
  await evaluate(`$set($('[data-sd-from]'), $ymd(50)); $set($('[data-sd-to]'), $ymd(52));`);
  await evaluate("$set($('[data-sd-category]'), 'lunch_options_change');");
  await sleep(150);
  check("Ticket 时换回内置类别：锁回 Tour、产品清空（Ticket 的产品不能用）", await evaluate("return $('[data-sd-group=tour]').getAttribute('aria-pressed') === 'true' && !$$('[data-sd-product]').some(c => c.checked);"));
  await evaluate("$set($('[data-sd-category]'), 'road_closure');");
  await evaluate("$('[data-sd-group=ticket]').click();");
  await waitFor("document.querySelector('[data-sd-product=TUPPER]')");
  await evaluate("$('[data-sd-product=TUPPER]').click();");
  // 后端 400：detail 原样红字
  await ctl({ postFail: "Mock: Upper Antelope ticket is not active." });
  w = (await mockLog()).length;
  await evaluate("$('[data-sd-save]').click();");
  await waitFor("$note().startsWith('error:')");
  check("后端 400：detail 原样红字，表单留着", (await evaluate("return $note();")) === "error:Mock: Upper Antelope ticket is not active." && (await evaluate("return getComputedStyle($('[data-sd-note]')).color;")) === "rgb(220, 38, 38)" && (await evaluate("return !!$('[data-sd-form]');")));
  await ctl({ postFail: "" });
  await evaluate("$('[data-sd-save]').click();");
  await waitFor("$note().startsWith('ok:')");
  post = (await writes(w, (e) => e.path === "/api/settings/special-days")).pop();
  const f50 = await evaluate("return $ymd(50);");
  const t52 = await evaluate("return $ymd(52);");
  check("范围存：POST {date_from, date_to}、不带 days；别的类别 allowed_lunch null、product_group ticket", post && post.body.date_from === f50 && post.body.date_to === t52 && !("days" in post.body) && post.body.allowed_lunch === null && post.body.product_group === "ticket", JSON.stringify(post?.body));
  check("范围存：✓ Saved — 3 day(s)，没有冲突黄框", (await evaluate("return $note();")) === "ok:✓ Saved — 3 day(s)" && !(await evaluate("return !!$('[data-sd-conflicts]');")));

  // 重复提醒
  await evaluate("$('[data-sd-open-add]').click();");
  await waitFor("document.querySelector('[data-sd-form=add]')");
  await evaluate("$set($('[data-sd-day-in]'), $ymd(14)); $('[data-sd-add-day]').click();");
  await waitFor("document.querySelector('[data-sd-product=PANTX1]')");
  await evaluate("$('[data-sd-product=PANTX1]').click();");
  await sleep(150);
  check("同一天同产品已有 Lunch options change：黄字提醒取交集", await evaluate("return $('[data-sd-dupe]')?.textContent.includes('already has a Lunch options change (Turkey, Veggie)') && $('[data-sd-dupe]').textContent.includes('only see options ticked in both');"));
  // 有没存的改动：回模块网格要问（自动点确定）
  const dlg = dialogs;
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('All modules')).click();");
  await sleep(300);
  check("有没存的改动回模块网格：弹确认框", dialogs === dlg + 1);

  // ── 午餐类别只列有午餐选择的团（后端 b9 2026-12-23：products?category=lunch_options_change）──
  const prodGets = async (since) => (await mockLog()).slice(since).filter((e) => e.method === "GET" && e.path === "/api/settings/special-days/products").map((e) => e.query);
  const codes = () => evaluate("return $$('[data-sd-product]').map(c => c.dataset.sdProduct);");
  const ticked = () => evaluate("return $$('[data-sd-product]').filter(c => c.checked).map(c => c.dataset.sdProduct);");
  await ctl({ reset: true, productsDelay: 1200 });
  await openStudio();
  let lg = (await mockLog()).length;
  await evaluate("$('[data-sd-open-add]').click();");
  await waitFor("document.querySelector('[data-sd-form=add]')");
  // 午餐列表还没回来就换成别的类别（午餐那次请求被取消）
  await evaluate("$set($('[data-sd-category]'), 'road_closure');");
  await waitFor("document.querySelector('[data-sd-product=PWRIM4]')");
  let pq = await prodGets(lg);
  check("别的类别（Road closure）：GET products 只带 group=tour、不带 category；Tour 列表完整 4 个（含 West Rim）", JSON.stringify(await codes()) === '["PANTX1","PANTE2","PGCSR3","PWRIM4"]' && pq.some((x) => x === "?group=tour"), JSON.stringify(pq));
  await evaluate("$('[data-sd-product=PANTX1]').click(); $('[data-sd-product=PWRIM4]').click();");
  await sleep(100);
  lg = (await mockLog()).length;
  await evaluate("$set($('[data-sd-category]'), 'lunch_options_change');");
  await sleep(400);
  check("切到 Lunch options change、午餐列表还没回来：已勾的 West Rim 不先清（预览里还在）", await evaluate("return !$('[data-sd-product]') && $('[data-sd-preview]').textContent.includes('PWRIM4');"), await evaluate("return $('[data-sd-preview]').textContent;"));
  await waitFor("document.querySelector('[data-sd-product=PANTX1]')");
  await sleep(150);
  pq = await prodGets(lg);
  check("Lunch options change：GET products 带 group=tour&category=lunch_options_change；列表变短（没有 West Rim）", pq.some((x) => x.includes("group=tour") && x.includes("category=lunch_options_change")) && JSON.stringify(await codes()) === '["PANTX1","PANTE2","PGCSR3"]', JSON.stringify(pq) + " " + JSON.stringify(await codes()));
  check("午餐列表读好后：已勾的 West Rim 从表单清掉（预览也没了），Antelope X 照旧勾着", JSON.stringify(await ticked()) === '["PANTX1"]' && !(await evaluate("return $('[data-sd-preview]').textContent.includes('PWRIM4') || $('[data-sd-preview]').textContent.includes('West Rim');")), JSON.stringify(await ticked()));
  check("清掉只是页面暂存：没有写请求", !(await writes(lg)).length);
  lg = (await mockLog()).length;
  await evaluate("$set($('[data-sd-category]'), 'road_closure');");
  await waitFor("document.querySelector('[data-sd-product=PWRIM4]')");
  check("切回 Road closure：列表完整（用缓存不再请求），West Rim 不恢复勾", JSON.stringify(await codes()) === '["PANTX1","PANTE2","PGCSR3","PWRIM4"]' && JSON.stringify(await ticked()) === '["PANTX1"]' && !(await prodGets(lg)).length);
  await evaluate("$('[data-sd-group=ticket]').click();");
  await waitFor("document.querySelector('[data-sd-product=TUPPER]')");
  pq = await prodGets(lg);
  check("别的类别 Ticket：GET products group=ticket 不带 category，Ticket 两个照旧", JSON.stringify(await codes()) === '["TUPPER","TLOWER"]' && pq.includes("?group=ticket"), JSON.stringify(pq));
  await ctl({ productsDelay: 0 });
  // 后端 400 原话（mock 校验同后端）：直接打 mock 看校验，再看页面原样红字
  const r400 = await fetch(`${MOCK}/api/settings/special-days`, { method: "POST", body: JSON.stringify({ days: [await evaluate("return $ymd(60);")], category_key: "lunch_options_change", product_group: "tour", title: "ZZ Test", body: "", product_codes: ["PANTX1", "PWRIM4"], allowed_lunch: ["turkey"] }) });
  check("mock 校验同后端：Lunch options change 勾不带午餐的团 ⇒ 400 Not a tour with a lunch choice: PWRIM4.", r400.status === 400 && (await r400.json()).detail === "Not a tour with a lunch choice: PWRIM4.");
  await evaluate("$set($('[data-sd-category]'), 'lunch_options_change');");
  await waitFor("document.querySelector('[data-sd-product=PANTX1]')");
  await evaluate("$('[data-sd-product=PANTX1]').click(); $set($('[data-sd-day-in]'), $ymd(61)); $('[data-sd-add-day]').click();");
  await ctl({ postFail: "Not a tour with a lunch choice: PWRIM4." });
  await sleep(100);
  await evaluate("$('[data-sd-save]').click();");
  await waitFor("$note().startsWith('error:')");
  check("保存 400「Not a tour with a lunch choice: …」：原话红字", (await evaluate("return $note();")) === "error:Not a tour with a lunch choice: PWRIM4." && (await evaluate("return getComputedStyle($('[data-sd-note]')).color;")) === "rgb(220, 38, 38)", await evaluate("return $note();"));
  await ctl({ postFail: "" });

  // Edit 旧 lunch 记录（7：Antelope X + West Rim）：后端放行旧记录已有的产品 ⇒ 照旧补进列表、勾着、不清
  await ctl({ reset: true });
  await openStudio();
  lg = (await mockLog()).length;
  await evaluate("$('[data-sd-row=\"7\"]').click();");
  await waitFor("document.querySelector('[data-sd-form=edit]') && document.querySelector('[data-sd-product=PANTX1]')");
  await sleep(200);
  pq = await prodGets(lg);
  check("Edit 旧 lunch 记录：请求带 category；旧记录里的 West Rim 照旧补进列表、勾着（不清）", pq.some((x) => x.includes("category=lunch_options_change")) && JSON.stringify(await codes()) === '["PANTX1","PANTE2","PGCSR3","PWRIM4"]' && JSON.stringify(await ticked()) === '["PANTX1","PWRIM4"]', JSON.stringify(pq) + " " + JSON.stringify(await codes()) + " " + JSON.stringify(await ticked()));
  check("打开旧记录不算改动（没有 unsaved）", !(await evaluate("return document.body.textContent.includes('unsaved change(s)');")));
  await evaluate("$set($('[data-sd-title]'), 'ZZ Test old lunch');");
  await evaluate("$('[data-sd-save]').click();");
  await waitFor("$note().startsWith('ok:') || $note().startsWith('error:')");
  const put7 = (await writes(lg, (e) => e.path === "/api/settings/special-days/7")).pop();
  check("Edit 旧 lunch 记录 Save：PUT 带回 [PANTX1, PWRIM4]，后端放行（绿字）", (await evaluate("return $note();")).startsWith("ok:") && JSON.stringify(put7?.body.product_codes) === '["PANTX1","PWRIM4"]', (await evaluate("return $note();")) + " " + JSON.stringify(put7?.body));

  // ── Edit：改状态 ──
  await openStudio();
  await evaluate("$('[data-sd-row=\"1\"]').click();");
  await waitFor("document.querySelector('[data-sd-form=edit]')");
  check("点行进编辑：只有一天的 Date、有 Status、行标黄", await evaluate("return !!$('[data-sd-edit-day]') && !$('[data-sd-day-in]') && !!$('[data-sd-status]') && $('[data-sd-row=\"1\"]').className.includes('fff3cd');"));
  w = (await mockLog()).length;
  await evaluate("$set($('[data-sd-status]'), 'off');");
  await sleep(150);
  check("改 Status 先不存", !(await writes(w)).length);
  await evaluate("$('[data-sd-save]').click();");
  await waitFor("$note().startsWith('ok:')");
  const put = (await writes(w, (e) => e.path === "/api/settings/special-days/1")).pop();
  check("Status Off + Save：PUT /special-days/1 带 is_active false（停用走 PUT，没有删除）", put && put.body.is_active === false && put.body.day && put.body.category_key === "lunch_options_change", JSON.stringify(put?.body));
  check("停用后：默认列表里不再有这一条", await waitFor("!$rowIds().includes(1)"));
  check("没有任何 DELETE 请求", !(await mockLog()).some((e) => e.method === "DELETE"));

  // ── Categories ──
  await ctl({ reset: true });
  await openStudio("Categories");
  check("内置类别：没有 Status 下拉，写 can't be switched off", await evaluate("const r = $('[data-sd-cat=lunch_options_change]'); return !r.querySelector('[data-sd-cat-status]') && r.textContent.includes(\"can't be switched off\") && r.textContent.includes('Built-in');"));
  check("Categories 标签没有右边预览（整宽）", await evaluate("return !$('[data-sd-preview]') && !document.body.textContent.includes('Add a special day to see what guests get.');"));
  w = (await mockLog()).length;
  await evaluate("$set($('[data-sd-cat=lunch_options_change] [data-sd-cat-label]'), 'Lunch menu change');");
  await evaluate("$set($('[data-sd-cat=road_closure] [data-sd-cat-status]'), 'off');");
  await evaluate("$set($('[data-sd-cat-new]'), 'ZZ Test park hours'); $('[data-sd-cat-add]').click();");
  await sleep(150);
  check("+ Add category 灰绿、只加在页面上（淡黄行 Not saved），没发请求", (await evaluate("return $('[data-sd-cat-add]').className.includes('bg-[#6b8e74]') && $('[data-sd-cat=new]').textContent.includes('Not saved') && $('[data-sd-cat=new]').className.includes('fff3cd');")) && !(await writes(w)).length);
  check("Categories Save 蓝键", await evaluate("return $('[data-sd-cat-save]').className.includes('bg-[#3b82f6]') && !$('[data-sd-cat-save]').disabled;"));
  await evaluate("$('[data-sd-cat-save]').click();");
  await waitFor("$('[data-sd-cat-note]')?.dataset.sdCatNote === 'ok'");
  const cw = await writes(w, (e) => e.path.startsWith("/api/settings/special-day-categories"));
  const builtinPut = cw.find((e) => e.path.endsWith("/lunch_options_change"));
  check(
    "Save：内置的只 PUT label（不带 is_active）；road_closure PUT is_active false；新类别 POST {label}",
    builtinPut && builtinPut.body.label === "Lunch menu change" && !("is_active" in builtinPut.body) && cw.some((e) => e.path.endsWith("/road_closure") && e.body.is_active === false) && cw.some((e) => e.method === "POST" && e.body.label === "ZZ Test park hours"),
    JSON.stringify(cw),
  );
  check("存好绿字 ✓ Saved，重读后没有 Not saved", (await evaluate("return $('[data-sd-cat-note]').textContent.trim() === '✓ Saved' && getComputedStyle($('[data-sd-cat-note]')).color === 'rgb(22, 163, 74)';")) && (await waitFor("!document.querySelector('[data-sd-cats]').textContent.includes('Not saved')")));
  await ctl({ catFail: "Mock: A category with that name already exists." });
  await evaluate("$set($('[data-sd-cat-new]'), 'Dup'); $('[data-sd-cat-add]').click();");
  await evaluate("$('[data-sd-cat-save]').click();");
  await waitFor("$('[data-sd-cat-note]')?.dataset.sdCatNote === 'error'");
  check("类别 400：detail 原样红字", await evaluate("return $('[data-sd-cat-note]').textContent.trim() === 'Mock: A category with that name already exists.';"));
  await ctl({ catFail: "" });
  // 停用的类别：新表单里不能选
  await evaluate("[...document.querySelectorAll('[role=tab]')].find(b => b.textContent.trim() === 'Days').click();");
  await sleep(200);
  await evaluate("$('[data-sd-open-add]').click();");
  await waitFor("document.querySelector('[data-sd-form=add]')");
  check("停用的类别不在新表单的下拉里；内置改名后的名字出来", await evaluate("const o = $$('[data-sd-category] option').map(x => x.textContent); return !o.some(t => t.includes('Road closure')) && o.includes('Lunch menu change');"), JSON.stringify(await evaluate("return $$('[data-sd-category] option').map(x => x.textContent);")));
  check("How to use — Special days（英文，8 条）", await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Special days')); return !!d && d.querySelectorAll('li').length === 8 && d.textContent.includes('up to 62');"));

  // ── 手机 ──
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await ctl({ reset: true });
  await openStudio();
  check("手机 390：Special days 列表整页不左右晃", await evaluate("return $noScroll();"), await evaluate("return document.documentElement.scrollWidth;"));
  await evaluate("$('[data-sd-open-add]').click();");
  await waitFor("document.querySelector('[data-sd-form=add]')");
  await sleep(200);
  check("手机 390：打开表单也不左右晃", await evaluate("return $noScroll();"), await evaluate("return document.documentElement.scrollWidth;"));
  await cdp("Emulation.clearDeviceMetricsOverride");

  // ── Main manifest ──
  await ctl({ reset: true, upstream: "man", man: { g364: true, prefs: { bus: JSON.stringify(["order_number", "guest_name", "pax", "special_requirements", "pickup_time"]), tickets: null } } });
  await goto(`${APP}/manifests`);
  await waitFor("document.querySelector('tbody tr[data-row]')", 60000);
  await h();
  await waitFor("document.querySelector('[data-special-days-alert]')");
  check("Bus 标签：黄框只出 tour 类（Today lunch change），Lunch offered: Turkey, Veggie", await evaluate("const a = $('[data-special-days-alert=tour]'); return !!a && a.textContent.includes('Special day · Lunch options change') && a.textContent.includes('Today lunch change') && a.querySelector('[data-special-day-lunch]').textContent === 'Turkey, Veggie' && !a.textContent.includes('Ticket road note') && $$('[data-special-day]').length === 1;"));
  check("后端不带 updated_by / updated_at（a4 6f5fbc34）：黄框照常出，不写谁改的", await evaluate("const a = $('[data-special-days-alert=tour]'); return !!a && !a.textContent.includes('zztest') && !a.textContent.includes('undefined');"));
  check("黄框是黄色（#fff8e1），客人文字默认收起", await evaluate("return getComputedStyle($('[data-special-day]')).backgroundColor === 'rgb(255, 248, 225)' && !$('[data-special-day-body]');"));
  await evaluate("$('[data-special-day] button').click();");
  await sleep(150);
  check("点开：客人文字出来", await evaluate("return $('[data-special-day-body]')?.textContent.includes('Turkey or Veggie only today');"));
  const conf = await evaluate("return $$('tr[data-special-day-conflict]').map(r => ({ bg: getComputedStyle(r).backgroundColor, why: r.querySelector('[data-special-day-why]')?.textContent, title: r.title }));");
  check(
    "冲突行：那一行整行淡红 + Special requirements 下面红字「Beef is not offered on … (Special days) — check with the guest」",
    conf.length === 1 && conf.every((c) => c.bg === "rgb(253, 236, 235)" && /^Beef is not offered on [A-Z][a-z]{2} \d{1,2} \(Special days\) — check with the guest$/.test(c.why || "") && c.title === c.why),
    JSON.stringify(conf),
  );
  check("红字是红色（#c00000）", await evaluate("return getComputedStyle($('[data-special-day-why]')).color === 'rgb(192, 0, 0)';"));
  check("没冲突的行不标", await evaluate("return $$('tbody tr[data-row]').length >= 2 && $$('tbody tr[data-row]:not([data-special-day-conflict])').length >= 1 && $$('tbody tr[data-row]:not([data-special-day-conflict])').every(r => !r.querySelector('[data-special-day-why]'));"));
  await goto(`${APP}/manifests?tab=tickets`);
  await waitFor("document.querySelector('tbody tr[data-row]')", 30000);
  await h();
  await waitFor("document.querySelector('[data-special-days-alert]')");
  check("Tickets 标签：黄框只出 ticket 类（Ticket road note），没有 Lunch offered，没有冲突行", await evaluate("const a = $('[data-special-days-alert=ticket]'); return !!a && a.textContent.includes('Ticket road note') && !a.textContent.includes('Today lunch change') && !a.querySelector('[data-special-day-lunch]') && !$('tr[data-special-day-conflict]');"));
  await goto(`${APP}/manifests?tab=admin_fee`);
  await sleep(2500);
  check("Admin fee 标签：不出黄框", await evaluate("return !document.querySelector('[data-special-days-alert]');"));
  // partner
  await ctl({ partner: true, man: { partner: true } });
  await goto(`${APP}/manifests`);
  await waitFor("document.querySelector('tbody tr[data-row]')", 30000);
  await h();
  await sleep(500);
  check("partner：行上没有冲突标记、没有红字", await evaluate("return $$('tbody tr[data-row]').length > 0 && !$('tr[data-special-day-conflict]') && !$('[data-special-day-why]');"));
  check("partner：整条 Special day 黄框不出（后端照样给 special_days，前端按 partner 藏）", await evaluate("return !$('[data-special-days-alert]') && !$('[data-special-day]');"));
  await ctl({ partner: false, man: { partner: false } });
  // 手机
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await goto(`${APP}/manifests`);
  await waitFor("document.querySelector('[data-special-days-alert]')", 30000);
  await h();
  await sleep(300);
  check("手机 390：Main manifest 黄框一行（收起时不折行），整页不左右晃", await evaluate("const b = $('[data-special-day] button'); return $noScroll() && b.getBoundingClientRect().height < 26;"), await evaluate("return document.documentElement.scrollWidth + ' ' + $('[data-special-day] button').getBoundingClientRect().height;"));
  await cdp("Emulation.clearDeviceMetricsOverride");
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
    if (msg.method === "Page.javascriptDialogOpening") {
      dialogs++;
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
  await cdp("Runtime.enable");
  try {
    await run();
  } catch (e) {
    check("suite crashed", false, e.stack);
  } finally {
    ws.close();
    chrome.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}
main();
