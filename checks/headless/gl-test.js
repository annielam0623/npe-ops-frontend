// White Label 合作方的 Morning Pickup 页 + White Label 账号外框 + Team 页 White Label 第三类
// （Annie 2026-12-22「司机电话和金额都不加--我们的页面本来就没有Gray Line 页动手」，preview A1Fq2p3oHwqVPLjmZBNgU8 v2）。
// mock = gl-mock.js（Team 接口转给 tp-mock，wl=1）。只连本机模拟接口。
const puppeteer = require("puppeteer-core");
const { SELECT_HELPERS } = require("./select-menu-helper");
async function pickSel(page, selector, v) {
  await page.evaluate(SELECT_HELPERS);
  await page.evaluate((sel, val) => window.$sel(document.querySelector(sel), val), selector, v);
}

const BASE = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PAGE = BASE + "/partner/morning-tracking";
const ctl = (body) => fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());
const tp = (q) => fetch(`${MOCK}/__control?` + q).then((r) => r.json());
const mockLog = () => fetch(`${MOCK}/__log`).then((r) => r.json());
let failures = 0;
function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra && !cond ? " — " + extra : ""}`);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (page) => page.evaluate(() => document.body.innerText);
const waitText = (page, s, timeout = 15000) =>
  page.waitForFunction((s) => document.body.innerText.includes(s), { timeout }, s).then(() => true, () => false);
const dialogText = (page) => page.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].map((d) => d.innerText).join("\n"));
async function clickBtn(page, label, scope = "body") {
  const ok = await page.evaluate((label, scope) => {
    const roots = scope === "dialog" ? [...document.querySelectorAll('[role="dialog"]')].reverse() : [document];
    for (const root of roots) {
      const b = [...root.querySelectorAll("button")].find((x) => x.innerText.replace(/\s+/g, " ").trim() === label);
      if (b && !b.disabled) { b.click(); return true; }
    }
    return false;
  }, label, scope);
  if (!ok) throw new Error(`button "${label}" not found / disabled`);
}
const laToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const shift = (ymd, n) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

(async () => {
  await ctl({ reset: true });
  const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
  const page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 950 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const today = laToday();

  // ── White Label 账号：落地 / 外框 / 只读表 ──
  await page.goto(BASE + "/dashboard", { waitUntil: "domcontentloaded" });
  const landed = await page.waitForFunction(() => location.pathname === "/partner/morning-tracking", { timeout: 90000 }).then(() => true, () => false);
  check("White Label: opening /dashboard sends them to /partner/morning-tracking", landed, await page.evaluate(() => location.pathname));
  check("title: Morning Pickup — Gray Line Las Vegas (from operator.name)", await waitText(page, "Morning Pickup — Gray Line Las Vegas", 30000));
  await page.waitForSelector("[data-partner-table]", { timeout: 20000 }).catch(() => {});
  const top = await page.evaluate(() => {
    const bar = document.querySelector("[data-partner-topbar]");
    return { frame: !!document.querySelector("[data-white-label-frame]"), links: [...(bar?.querySelectorAll("nav a") ?? [])].map((a) => a.innerText.trim()), text: bar?.innerText ?? "", sidebar: !!document.querySelector("aside") };
  });
  check("White Label frame: top bar has only Morning Pickup, name + White Label tag, Sign out; no Home / search / sidebar",
    top.frame && top.links.join("|") === "Morning Pickup" && top.text.includes("ZZ Test Gray Line") && top.text.includes("White Label") && top.text.includes("Sign out") && !top.text.includes("Home") && !top.sidebar && !(await page.$('input[placeholder*="order" i][data-top-search]')), JSON.stringify(top));
  // 登录后落在 /dashboard 的那一下还没读完 /api/me，外框先按员工画（同 External partner 现状，那几个请求后端 403、不影响）；
  // 读完以后在这页上不再请求员工接口：清掉记录、重开这页再看。
  await ctl({ clearLog: true });
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-partner-table]", { timeout: 30000 }).catch(() => {});
  await sleep(1500);
  let log = await mockLog();
  const forbidden = log.filter((l) => /nav-config|user-prefs|ui[-_]switches|\/api\/notifications\/morning-pickup\/tracking|\/api\/dashboard/.test(l));
  check("White Label frame does not call nav-config / user-prefs / ui_switches / staff tracking", forbidden.length === 0, forbidden.join(", "));
  check("no partner-home card / Forecast for White Label", !(await text(page)).includes("7 Days Forecast"));

  const heads = await page.$$eval("[data-partner-table] thead th", (ths) => ths.map((t) => t.innerText.trim().toLowerCase()));
  check("columns = staff default order (Tour after Name), no Driver mark, Email after Phone; no Driver Phone / Amount",
    heads.join("|") === "order #|name|tour|check-in|check-in time|relay|bus|notes|whatsapp|phone|email|pax|bus #|driver|guest viewed|pickup time|pickup location|arrived at|left at|sms status|email status|agent", heads.join("|"));
  const rows = await page.$$eval("[data-partner-table] tbody tr", (trs) => trs.map((tr) => tr.getAttribute("data-partner-row")));
  check("rows in backend order (no No show floated to the top)", rows.join(",") === "RZ-ZZ1001,RZ-ZZ1002,RZ-ZZ1003,RZ-ZZ1004", rows.join(","));
  const ro = await page.evaluate(() => {
    const t = document.querySelector("[data-partner-table]");
    const btns = [...t.querySelectorAll("button")].map((b) => b.innerText.trim());
    return { btns, th: [...t.querySelectorAll("th")].some((th) => th.draggable), red: [...t.querySelectorAll("tr")].some((tr) => /239, 68, 68/.test(getComputedStyle(tr).backgroundColor)) };
  });
  check("read only: the only buttons in the table are View N (no Take action / No show / Save / Chat)", ro.btns.length > 0 && ro.btns.every((b) => /^View \d+$/.test(b)), ro.btns.join(","));
  check("columns cannot be dragged; no red No show row background", !ro.th && !ro.red);
  const charlie = await page.evaluate(() => document.querySelector('[data-partner-row="RZ-ZZ1003"]').innerText);
  check("No show shown in the Relay column; email + agent shown", charlie.includes("No show") && charlie.includes("zz.charlie@example.com") && charlie.includes("Gray Line Las Vegas"), charlie);
  check("no Export / Refresh / Take action anywhere on the page", !/Export|Take action|↻ Refresh|Live drivers/.test(await text(page)));
  const bus = await page.evaluate(() => ({
    alpha: document.querySelector('[data-partner-row="RZ-ZZ1001"] [data-live-map]')?.getAttribute("href"),
    target: document.querySelector('[data-partner-row="RZ-ZZ1001"] [data-live-map]')?.getAttribute("target"),
    delta: !!document.querySelector('[data-partner-row="RZ-ZZ1004"] [data-live-map]'),
    driverLink: !!document.querySelector('[data-partner-row="RZ-ZZ1001"] a[href*="vehicle-live"]'),
  }));
  check("Bus # links to the same-site partner live-map (new tab); no map = plain text; Driver not a link",
    bus.alpha === `/api/partner/morning-tracking/live-map?order=RZ-ZZ1001&date=${today}` && bus.target === "_blank" && !bus.delta && !bus.driverLink, JSON.stringify(bus));
  const lm = await fetch(BASE + bus.alpha, { redirect: "manual" });
  check("live-map goes through ops to the backend (302 to the map)", lm.status === 302 || lm.status === 307 || lm.status === 308 || lm.status === 200, String(lm.status));
  check("summary: 4 guests · 2 checked in · 1 no show", (await page.$eval("[data-partner-stats]", (e) => e.innerText)).includes("4 guests · 2 checked in · 1 no show"));
  check("refresh light: live (today)", (await page.$eval("[data-partner-refresh]", (e) => e.getAttribute("data-partner-refresh"))) === "live");

  // Notes 只读对话框
  await page.evaluate(() => document.querySelector('[data-partner-row="RZ-ZZ1001"] [data-partner-view="notes"]').click());
  await page.waitForSelector("[data-partner-notes] [data-partner-note]", { timeout: 10000 }).catch(() => {});
  const nd = await page.evaluate(() => {
    const d = document.querySelector("[data-partner-notes]");
    return { text: d?.innerText ?? "", inputs: d ? d.querySelectorAll("textarea,input").length : -1, btns: d ? [...d.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") || b.innerText.trim()) : [] };
  });
  check("notes dialog: whole conversation, read only (no box, no Send / Take action)", nd.text.includes("Your pickup is at 6:05 AM.") && nd.text.includes("Guest via SMS") && nd.text.includes("★ Note") && nd.inputs === 0 && nd.btns.join("|") === "Close", JSON.stringify(nd));
  log = await mockLog();
  check("notes read from /api/partner/morning-tracking/notes with order + date", log.some((l) => l === `GET /api/partner/morning-tracking/notes?order=RZ-ZZ1001&date=${today}`), log.filter((l) => l.includes("notes")).join(","));
  await page.keyboard.press("Escape");
  await ctl({ notesFail: true });
  await page.evaluate(() => document.querySelector('[data-partner-row="RZ-ZZ1003"] [data-partner-view="notes"]').click());
  await page.waitForSelector("[data-partner-notes-error]", { timeout: 8000 }).catch(() => {});
  check("notes 404: backend sentence in red", (await page.evaluate(() => document.querySelector("[data-partner-notes-error]")?.innerText)) === "Order not found.");
  await page.keyboard.press("Escape");
  await ctl({ notesFail: false });

  // 日期：‹ 到昨天；范围两头灰
  const dates = await page.$eval('input[type="date"]', (i) => [i.value, i.min, i.max]);
  check("date box: today, min = 7 days back, max = tomorrow", dates.join(",") === [today, shift(today, -7), shift(today, 1)].join(","), dates.join(","));
  await page.click('button[aria-label="Previous day"]');
  check("‹ loads yesterday", await waitText(page, "ZZ Test Yesterday"));
  check("other day: refresh light off; date in the URL", (await page.$eval("[data-partner-refresh]", (e) => e.getAttribute("data-partner-refresh"))) === "off" && (await page.evaluate(() => location.search)).includes(`date=${shift(today, -1)}`));
  await page.goto(`${PAGE}?date=${shift(today, 1)}`, { waitUntil: "domcontentloaded" });
  check("tomorrow, nothing sent yet: Tomorrow's list is not ready yet", await waitText(page, "Tomorrow's list is not ready yet", 30000) && (await text(page)).includes("Guests appear here once their pickup reminders are sent."));
  check("› greyed on the last day", await page.$eval('button[aria-label="Next day"]', (b) => b.disabled));
  await page.goto(`${PAGE}?date=${shift(today, -3)}`, { waitUntil: "domcontentloaded" });
  check("a past day with no reminders: No guests on this date + the sentence", await waitText(page, "No guests on this date", 30000) && (await text(page)).includes("No pickup reminders were sent to your guests for"));
  await page.goto(`${PAGE}?date=${shift(today, -30)}`, { waitUntil: "domcontentloaded" });
  check("date out of range: backend 400 sentence as is", await waitText(page, `Date must be between ${shift(today, -7)} and ${shift(today, 1)}.`, 30000));

  // 其他页面一律回这页
  await page.goto(BASE + "/manifests", { waitUntil: "domcontentloaded" });
  check("White Label opening /manifests is sent back to Morning Pickup", await page.waitForFunction(() => location.pathname === "/partner/morning-tracking", { timeout: 30000 }).then(() => true, () => false));
  await page.goto(BASE + "/morning-pickup/tracking", { waitUntil: "domcontentloaded" });
  check("White Label opening the staff tracking page is sent back too", await page.waitForFunction(() => location.pathname === "/partner/morning-tracking", { timeout: 30000 }).then(() => true, () => false));

  // 开关关 / 没绑公司
  await ctl({ live: false });
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-partner-blocked]", { timeout: 30000 }).catch(() => {});
  check("switch off: the whole page is the backend sentence, no table", (await page.evaluate(() => document.querySelector("[data-partner-blocked]")?.innerText)) === "This page is not available yet." && !(await page.$("[data-partner-table]")));
  await ctl({ live: true, linked: false });
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-partner-blocked]", { timeout: 30000 }).catch(() => {});
  check("not linked: backend sentence", (await page.evaluate(() => document.querySelector("[data-partner-blocked]")?.innerText)) === "This account is not linked to a partner company. Please contact National Park Express.");
  await ctl({ linked: true });

  // 手机 390
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-partner-phone-list]", { timeout: 30000 }).catch(() => {});
  const ph = await page.evaluate(() => ({ list: !!document.querySelector("[data-partner-phone-list]"), table: !!document.querySelector("[data-partner-table]"), wide: document.documentElement.scrollWidth > window.innerWidth + 1, dots: [...document.querySelectorAll("[data-checkin-dot]")].map((d) => d.getAttribute("data-checkin-dot")) }));
  check("phone: one line per guest, no table, no side-scroll", ph.list && !ph.table && !ph.wide && ph.dots.length === 4, JSON.stringify(ph));
  await page.evaluate(() => document.querySelector('[data-partner-phone-row="RZ-ZZ1001"] button').click());
  const det = await page.evaluate(() => document.querySelector("[data-partner-phone-detail]")?.innerText ?? "");
  check("phone: tap opens all details (order, email, agent, View)", det.includes("RZ-ZZ1001") && det.includes("zz.alpha@example.com") && det.includes("Gray Line Las Vegas") && /View 1/.test(det), det);
  check("phone: How to use is at the bottom", await page.evaluate(() => { const h = [...document.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent.includes("How to use — Morning Pickup")); return !!h && h.getBoundingClientRect().top > document.querySelector("[data-partner-phone-list]").getBoundingClientRect().bottom; }));
  await page.setViewport({ width: 1500, height: 950 });

  // ── 别的身份 ──
  await ctl({ role: "superadmin" });
  await tp("reset=1&acctype=1&wl=1");
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
  check("Super Admin: preview with the first partner (yellow line), table shown", await waitText(page, "Preview as Gray Line Las Vegas. The partner sees this page only when the White Label switch is on.", 60000) && !!(await page.waitForSelector("[data-partner-table]", { timeout: 20000 }).catch(() => null)));
  log = await mockLog();
  check("Super Admin preview sends operator_id=2", log.some((l) => l.startsWith("GET /api/partner/morning-tracking?operator_id=2")), log.filter((l) => l.includes("partner/morning")).join(","));
  const saHref = await page.evaluate(() => document.querySelector('[data-partner-row="RZ-ZZ1001"] [data-live-map]')?.getAttribute("href"));
  check("Super Admin: live-map link carries operator_id", (saHref || "").includes("operator_id=2"), saHref);
  check("Super Admin sees the normal staff frame (sidebar), not the White Label frame", !(await page.$("[data-white-label-frame]")));

  await ctl({ role: "staff" });
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-partner-blocked]", { timeout: 60000 }).catch(() => {});
  check("staff opening the page: backend sentence", (await page.evaluate(() => document.querySelector("[data-partner-blocked]")?.innerText)) === "This page is for White Label accounts only.");
  await ctl({ role: "partner" });
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-partner-blocked]", { timeout: 60000 }).catch(() => {});
  check("External partner (CCL) opening the page: backend sentence; still the partner frame", (await page.evaluate(() => document.querySelector("[data-partner-blocked]")?.innerText)) === "This page is for White Label accounts only." && !(await page.$("[data-white-label-frame]")));
  await page.goto(BASE + "/dashboard", { waitUntil: "domcontentloaded" });
  await sleep(2500);
  check("External partner still lands on /dashboard (unchanged)", (await page.evaluate(() => location.pathname)) === "/dashboard");

  // ── Team 页：White Label 第三类 ──
  await ctl({ role: "superadmin" });
  await tp("reset=1&acctype=1&g212=1&wl=1");
  await page.goto(BASE + "/settings/team", { waitUntil: "domcontentloaded" });
  check("Team list: White Label row says White Label · Gray Line Las Vegas", await waitText(page, "Gray Line Las Vegas", 90000) &&
    (await page.evaluate(() => [...document.querySelectorAll("tr")].find((tr) => tr.innerText.includes("@zz.grayline"))?.innerText ?? "")).includes("White Label"));
  await clickBtn(page, "+ Add person");
  await waitText(page, "How will they sign in?");
  const types = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] input[type="radio"]')].map((r) => r.closest("label").innerText.trim()));
  check("Add person: Account type has Staff / External partner / White Label", ["Staff", "External partner", "White Label"].every((t) => types.includes(t)), types.join("|"));
  await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] label')].find((l) => l.innerText.trim() === "White Label").querySelector("input").click());
  await page.waitForSelector("[data-partner-company]", { timeout: 8000 }).catch(() => {});
  let d = await dialogText(page);
  check("White Label: blue note, Partner company dropdown; no ticks / Copy access / duties / teams / Home page",
    !!(await page.$("[data-white-label-note]")) && d.includes("Partner company") && !d.includes("Copy access from") && !d.includes("Notification duties") && !d.includes("Teams") && !d.includes("Home page") && !(await page.$('[role="dialog"] [role="group"][aria-label$=" access"]')), d.slice(0, 400));
  await page.evaluate(SELECT_HELPERS);
  const opts = await page.evaluate(async () => (await window.$selOptions(document.querySelector("[data-partner-company]"))).map((o) => o.label));
  check("Partner company options: Choose… + Gray Line Las Vegas (switch off)", opts.join("|") === "Choose…|Gray Line Las Vegas (switch off)", opts.join("|"));
  // Set username & password
  await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] label')].find((l) => l.innerText.includes("Create the account now")).querySelector("input").click());
  const typeInto = async (label, v) => {
    await page.evaluate((label) => { const lab = [...document.querySelectorAll('[role="dialog"] label')].find((l) => l.innerText.trim() === label); const el = lab?.htmlFor ? document.getElementById(lab.htmlFor) : lab?.querySelector("input"); el.focus(); }, label);
    await page.keyboard.type(v);
  };
  await typeInto("Username", "zz.test.gl2");
  await typeInto("Password", "zzpass99");
  await typeInto("Display name (optional)", "ZZ Test GL Two");
  await clickBtn(page, "Create account", "dialog");
  check("Create without a partner company: red Choose a partner company.", await waitText(page, "Choose a partner company.", 5000));
  await pickSel(page, "[data-partner-company]", "2");
  await tp("opfail=1");
  await clickBtn(page, "Create account", "dialog");
  await page.waitForSelector("[data-after-create-error]", { timeout: 10000 }).catch(() => {});
  check("step 2 fails: red Account created, but the partner company was not saved: Unknown partner company.",
    (await page.evaluate(() => document.querySelector("[data-after-create-error]")?.innerText)) === "Account created, but the partner company was not saved: Unknown partner company.");
  const tpLog = await tp("log=1");
  const created = [...tpLog].reverse().find((l) => l.startsWith("POST /api/team/members "));
  const cb = created ? JSON.parse(created.slice("POST /api/team/members ".length)) : null;
  check("create body: account_type white_label, no items / duties / teams", cb && cb.account_type === "white_label" && cb.items.length === 0 && !("duties" in cb) && cb.team_ids.length === 0, JSON.stringify(cb));
  await clickBtn(page, "Done", "dialog");
  // Edit 那个账号，选公司，Save
  await page.waitForFunction(() => [...document.querySelectorAll("tr")].some((tr) => tr.innerText.includes("@zz.test.gl2")), { timeout: 15000 }).catch(() => {});
  check("new White Label row: no partner company yet", (await page.evaluate(() => [...document.querySelectorAll("tr")].find((tr) => tr.innerText.includes("@zz.test.gl2"))?.innerText ?? "")).includes("no partner company"));
  await page.evaluate(() => [...[...document.querySelectorAll("tr")].find((tr) => tr.innerText.includes("@zz.test.gl2")).querySelectorAll("button")].find((b) => b.innerText.trim() === "Edit").click());
  await page.waitForSelector("[data-partner-company]", { timeout: 10000 }).catch(() => {});
  d = await dialogText(page);
  check("Edit White Label: header Account type White Label · Change…; Partner company dropdown", /Account type:\s*White Label/.test(d) && d.includes("Change…") && !!(await page.$("[data-partner-company]")));
  await pickSel(page, "[data-partner-company]", "2");
  await clickBtn(page, "Save", "dialog");
  await sleep(1200);
  const tpLog2 = await tp("log=1");
  const put = [...tpLog2].reverse().find((l) => /^PUT \/api\/team\/members\/\d+\/operator /.test(l));
  check("Save: PUT …/operator {operator_id: 2}; no PUT of ticks for White Label", put && JSON.parse(put.replace(/^PUT \S+ /, "")).operator_id === 2 && !tpLog2.slice(tpLog2.indexOf(put) - 3).some((l) => /^PUT \/api\/team\/members\/\d+ /.test(l)), put);
  check("row now says Gray Line Las Vegas", await page.waitForFunction(() => ([...document.querySelectorAll("tr")].find((tr) => tr.innerText.includes("@zz.test.gl2"))?.innerText ?? "").includes("Gray Line Las Vegas"), { timeout: 10000 }).then(() => true, () => false));
  // Change… staff → White Label
  await page.evaluate(() => [...[...document.querySelectorAll("tr")].find((tr) => tr.innerText.includes("@ben"))?.querySelectorAll("button") ?? []].find((b) => b.innerText.trim() === "Edit")?.click());
  await waitText(page, "Account type:");
  await clickBtn(page, "Change…", "dialog");
  await page.waitForSelector('[data-change-to="white_label"]', { timeout: 8000 }).catch(() => {});
  check("Change…: can pick External partner or White Label (Super Admin)", !!(await page.$('[data-change-to="white_label"]')) && !!(await page.$('[data-change-to="partner"]')));
  await page.click('[data-change-to="white_label"]');
  d = await dialogText(page);
  check("to White Label: says ticks and duties are removed, choose the company after", /Change .+ to White Label\?/.test(d) && d.includes("All their ticks and notification duties are removed."), d.slice(-600));
  await clickBtn(page, "Change to White Label", "dialog");
  await page.waitForSelector("[data-partner-company]", { timeout: 8000 }).catch(() => {});
  const tpLog3 = await tp("log=1");
  check("PUT account-type white_label; Edit box now shows Partner company, no ticks",
    tpLog3.some((l) => /^PUT \/api\/team\/members\/\d+\/account-type \{"account_type":"white_label"\}/.test(l)) && !!(await page.$("[data-partner-company]")) && !(await dialogText(page)).includes("Copy access from"));
  await clickBtn(page, "Cancel", "dialog");

  // admin（不是 Super Admin）：White Label 只有 Super Admin 能建 / 切（后端 c9 wl-role-superadmin，非 SA 403）。
  await ctl({ role: "admin" });
  await tp("viewer=admin");
  await page.goto(BASE + "/settings/team", { waitUntil: "domcontentloaded" });
  await waitText(page, "@zz.grayline", 60000);
  await page.evaluate(() => [...[...document.querySelectorAll("tr")].find((tr) => tr.innerText.includes("@zz.grayline")).querySelectorAll("button")].find((b) => b.innerText.trim() === "Edit")?.click());
  await waitText(page, "Account type:");
  d = await dialogText(page);
  check("admin opening a White Label account: Account type White Label, read only (no Change…)", /Account type:\s*White Label/.test(d) && !d.includes("Change…"), d.slice(0, 300));
  await clickBtn(page, "Cancel", "dialog").catch(() => page.keyboard.press("Escape"));
  await sleep(300);
  await clickBtn(page, "+ Add person").catch(() => {});
  if (await waitText(page, "How will they sign in?", 8000)) {
    const at = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] input[type="radio"]')].map((r) => r.closest("label").innerText.trim()));
    check("admin Add person: no White Label choice", !at.includes("White Label") && at.includes("Staff"), at.join("|"));
  }

  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : "\nALL PASS");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  console.log("FAIL crashed: " + e.message);
  process.exit(1);
});
