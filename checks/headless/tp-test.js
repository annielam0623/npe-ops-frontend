// Team 权限 v2：Settings › Team 页 + Users 页的四处小改。配 tp-mock.js。
const puppeteer = require("puppeteer-core");
const { SELECT_HELPERS } = require("./select-menu-helper");
async function pickSel(page, selector, v) {
  await page.evaluate(SELECT_HELPERS);
  await page.evaluate((sel, val) => window.$sel(document.querySelector(sel), val), selector, v);
}

const BASE = process.env.APP_URL || "http://localhost:3198";
const MOCK_PORT = Number(process.env.MOCK_PORT) || 8799;
const PAGE = BASE + "/settings/team";
const ctl = (q) => fetch(`http://127.0.0.1:${MOCK_PORT}/__control?` + q).then((r) => r.json());
let failures = 0;
function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (page, fn, timeout = 10000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(150)) if (await fn()) return;
};
const text = (page) => page.evaluate(() => document.body.innerText);
const waitText = (page, s, timeout = 15000) =>
  page.waitForFunction((s) => document.body.innerText.includes(s), { timeout }, s);
const waitNoText = (page, s, timeout = 8000) =>
  page.waitForFunction((s) => !document.body.innerText.includes(s), { timeout }, s);
const dialogText = (page) => page.evaluate(() => document.querySelector('[role="dialog"]')?.innerText ?? "");
const rowText = (page, s) =>
  page.evaluate((s) => [...document.querySelectorAll("tr")].find((tr) => tr.innerText.includes(s))?.innerText ?? null, s);
async function click(page, label, scope = null) {
  const ok = await page.evaluate(
    (label, scope) => {
      let root = document;
      if (scope === "dialog") root = document.querySelector('[role="dialog"]');
      else if (scope) root = [...document.querySelectorAll("tr")].find((tr) => tr.innerText.includes(scope));
      if (!root) return false;
      const btn = [...root.querySelectorAll("button")].find((b) => b.innerText.replace(/\s+/g, " ").trim() === label);
      if (!btn || btn.disabled) return false;
      btn.click();
      return true;
    },
    label,
    scope,
  );
  if (!ok) throw new Error(`button "${label}" not found / disabled in ${scope}`);
}
/** 勾 / 取消一个 label 文字等于 name 的勾选框（弹窗里）。 */
async function tick(page, name) {
  const ok = await page.evaluate((name) => {
    const d = document.querySelector('[role="dialog"]');
    const lab = [...d.querySelectorAll("label")].find((l) => l.innerText.split("\n")[0].trim() === name);
    const box = lab?.querySelector("input");
    if (!box) return false;
    box.click();
    return true;
  }, name);
  if (!ok) throw new Error(`checkbox "${name}" not found`);
}
/** 一行的档位：可选项、按下的那个、Custom 标签。 */
const access = (page, label) =>
  page.evaluate((label) => {
    const g = document.querySelector(`[role="dialog"] [role="group"][aria-label="${label} access"]`);
    if (!g) return null;
    const btns = [...g.querySelectorAll("button")];
    const custom = [...g.parentElement.querySelectorAll("span")].find((x) => x.innerText.startsWith("Custom"));
    return { options: btns.map((x) => x.innerText.trim()), on: btns.find((x) => x.getAttribute("aria-pressed") === "true")?.innerText.trim() ?? null, custom: custom ? custom.innerText.trim() : null };
  }, label);
async function choose(page, label, option) {
  const ok = await page.evaluate((label, option) => {
    const g = document.querySelector(`[role="dialog"] [role="group"][aria-label="${label} access"]`);
    const btn = g && [...g.querySelectorAll("button")].find((x) => x.innerText.trim() === option);
    if (!btn) return false;
    btn.click();
    return true;
  }, label, option);
  if (!ok) throw new Error(`option ${option} not found for ${label}`);
  await sleep(150);
}
const lastBody = async (needle) => {
  const log = await ctl("log=1");
  const hit = [...log].reverse().find((l) => l.startsWith(needle));
  return hit ? JSON.parse(hit.slice(needle.length).trim() || "null") : undefined;
};
async function fill(page, label, value) {
  await page.evaluate((label) => {
    const d = document.querySelector('[role="dialog"]');
    const lab = [...d.querySelectorAll("label")].find((l) => l.innerText.trim() === label);
    document.getElementById(lab.htmlFor).focus();
  }, label);
  await page.keyboard.down("Control");
  await page.keyboard.press("a");
  await page.keyboard.up("Control");
  await page.keyboard.type(value);
}

(async () => {
  await ctl("reset=1");
  const browser = await puppeteer.launch({
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
  });
  await browser.defaultBrowserContext().overridePermissions(BASE, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(SELECT_HELPERS);
  await page.setViewport({ width: 1400, height: 900 });
  const consoleErrors = [];
  page.on("pageerror", (e) => consoleErrors.push(String(e)));

  // ── 列表 ──
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
  await waitText(page, "Grace Liu", 90000);
  let t = await text(page);
  const userRows = await page.$$eval("tbody tr", (rows) => rows.length);
  check("28 accounts + mailbox row", userRows === 29, `got ${userRows}`);
  // 合并后（Annie 2026-10-28「动手」）：Users 的 Role / Status 并进来，Sign-in 并进 Status。
  check("merged columns: Person / Role / Status / Teams / Access / Notification duties / Home page / Actions", await page.evaluate(() => [...document.querySelectorAll("thead th")].map((th) => th.innerText.trim().toLowerCase()).join("|") === "person|role|status|teams|access|notification duties|home page|actions"));
  const annie = await rowText(page, "@annie");
  check("Super Admin row (self): All modules, no Edit", annie.includes("All") && !/\bEdit\b/.test(annie), annie);
  check("staff row: 19 modules, 2 read only, 2 custom", /19 modules[\s\S]*2 read only[\s\S]*2 custom/.test(await rowText(page, "@ben")), await rowText(page, "@ben"));
  check("admin row: 21 modules, no custom; duties by name", (await rowText(page, "@grace")).includes("21 modules") && !(await rowText(page, "@grace")).includes("custom") && (await rowText(page, "@grace")).includes("Complaints, Refunds"));
  check("supervisor row: 21 modules, 1 custom (Logs)", (await rowText(page, "@daniel")).includes("21 modules") && (await rowText(page, "@daniel")).includes("1 custom"));
  check("Super Admin row: All modules", annie.includes("All modules"));
  check("home page label shown", (await rowText(page, "@ben")).includes("Morning Pickup · Tracking") && (await rowText(page, "@kevin")).includes("Dispatch"));
  check("deactivated row says Inactive + Reactivate", (await rowText(page, "@uma")).includes("Inactive") && (await rowText(page, "@uma")).includes("Reactivate"));
  check("email shown under the name (from /api/team)", (await rowText(page, "@grace")).includes("grace@example.com"));
  check("no 🗑 on account rows (Delete is in the Edit box)", !(await rowText(page, "@uma")).includes("🗑") && !(await rowText(page, "@ben")).includes("Delete"));
  const pend = await page.$$eval("tbody tr", (rows) => rows.filter((r) => r.innerText.includes("Pending registration")).length);
  check("two pending invite rows", pend === 2, `got ${pend}`);
  const mail = await rowText(page, "reservations@");
  check("mailbox row: Department mailbox + Edit duties only", mail.includes("Department mailbox") && mail.includes("Edit duties") && mail.includes("Complaints"));
  check("How to use is folded", await page.$eval("details", (d) => !d.open && d.innerText.includes("How to use — Team")));
  check("Add person button is the green one (not blue)", await page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => x.innerText.includes("Add person"));
    return getComputedStyle(b).backgroundImage.includes("linear-gradient");
  }));
  // G203 第二批：页面最底的 Action Log（共用读接口 /api/team/action-log）。
  {
    const alBefore = (await ctl("log=1")).length;
    await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Action Log")).click());
    await page.waitForFunction(() => document.querySelectorAll("[data-action-log] tbody tr").length === 2, { timeout: 20000 }).catch(() => {});
    const alReqs = (await ctl("log=1")).slice(alBefore).filter((l) => l.startsWith("GET /api/team/action-log"));
    const alRows = await page.$$eval("[data-action-log] tbody tr", (rows) => rows.length);
    check("G203 Action Log：页面最底，展开才请求 /api/team/action-log、显示 2 行", alReqs.length === 1 && alRows === 2, `${alReqs.length} req, ${alRows} rows`);
    // 日志开着时做一个动作（恢复 @uma）：新的那条自动出现，不用收起再展开。
    await page.evaluate(() => [...[...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes("@uma")).querySelectorAll("button")]
      .find((b) => b.innerText.includes("Reactivate")).click());
    await page.waitForFunction(() => document.querySelectorAll("[data-action-log] tbody tr").length === 3, { timeout: 20000 }).catch(() => {});
    await page.waitForFunction(() => ![...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes("@uma"))?.innerText.includes("Reactivate"), { timeout: 20000 }).catch(() => {});
    const alTop = await page.$eval("[data-action-log] tbody tr", (r) => r.innerText).catch(() => "");
    const umaRow = await rowText(page, "@uma");
    check("Action Log open → Reactivate → new Status row appears on top by itself",
      (await page.$$eval("[data-action-log] tbody tr", (rows) => rows.length)) === 3 && alTop.includes("Status") && alTop.includes("Inactive → Active") && !umaRow.includes("Reactivate"), `${alTop} | ${umaRow}`);
    await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Action Log")).click());
  }
  // 侧栏默认收起成窄条：先点开。
  await page.click('button[aria-label="Open menu"]');
  const teamLink = await page.waitForSelector('a[href="/settings/team"]', { timeout: 15000 }).catch(() => null);
  await page.click('button[aria-label="Close menu"]').catch(() => {});
  check("sidebar has Team link for Super Admin", teamLink !== null,
    teamLink ? "" : (await page.$$eval("a", (as) => as.map((a) => a.getAttribute("href")).filter((h) => h && h.includes("settings")).join(","))));

  // ── 编辑 Daniel（Supervisor 46 项，v205 起含 HR Schedule / Working Record 两个「看」）：每个模块三选一 / 两档 ──
  await click(page, "Edit", "@daniel");
  await waitText(page, "Copy access from");
  await page.waitForSelector('[role="group"][aria-label="Logs access"]');
  let d = await dialogText(page);
  check("dialog header: 21 modules", d.includes("21 modules"), d.slice(0, 300));
  const notActive = (d.match(/Not active yet/g) || []).length;
  check("20 modules Not active yet (only Daily Operation Report wired)", notActive === 20, `got ${notActive}`);
  check("Supervisor DOR = Read & edit, note about staff", (await access(page, "Daily Operation Report")).on === "Read & edit" && d.includes("Everyone can edit the report entries they logged themselves. Read & edit adds Edit report entries: edit everyone's report entries."));
  check("Supervisor Staff Schedule = Read & edit", (await access(page, "Staff Schedule")).on === "Read & edit");
  check("Supervisor Tasks = Read & edit", (await access(page, "Tasks")).on === "Read & edit");
  let lg = await access(page, "Logs");
  check("Logs: view + export, no delete → Custom: 2 of 3, no option pressed", lg.custom === "Custom: 2 of 3" && lg.on === null, JSON.stringify(lg));
  check("Dashboard / Broadcast only None / Full access", (await access(page, "Dashboard")).options.join() === "None,Full access" && (await access(page, "Broadcast")).options.join() === "None,Full access");
  check("My Workspace = Full access (two options)", JSON.stringify(await access(page, "My Workspace / Quotation")) === JSON.stringify({ options: ["None", "Full access"], on: "Full access", custom: null }));
  check("Settings folded: 3 of 16 pages (HR Profile / Schedule / Working Record)", d.includes("3 of 16 pages"));
  check("selected option is dark grey, not blue", await page.evaluate(() => {
    const b = document.querySelector('[role="group"][aria-label="Forms access"] button[aria-pressed="true"]');
    return getComputedStyle(b).backgroundColor === "rgb(55, 65, 81)";
  }));
  check("home page select shows Manifests", await page.$eval(':is(select,[data-select-menu])[aria-label="Home page"]', (s) => s.value === "/manifests"));
  // what's included（Reports 带 reports.export 的说明）
  await page.evaluate(() => {
    const g = document.querySelector('[role="group"][aria-label="Reports access"]');
    [...g.closest("div.grid").querySelectorAll("button")].find((x) => x.innerText.includes("what's included")).click();
  });
  await waitText(page, "Read & edit adds");
  d = await dialogText(page);
  check("what's included lists items + reports.export note", d.includes("Read only: View Reports") && d.includes("Export Reports") && d.includes("The old pages can still export until export moves to the server."));
  // 改档位
  await choose(page, "Staff Schedule", "Read only");
  check("Staff Schedule → Read only", (await access(page, "Staff Schedule")).on === "Read only");
  await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] button[aria-expanded]')].find((x) => x.innerText.includes("pages")).click());
  await page.waitForSelector('[role="group"][aria-label="Profile access"]');
  check("HR row: Read only now", (await access(page, "Profile")).on === "Read only");
  // HR 四页签分开划权限（2026-12-15 preview 4XLq5tPzccajbdWGLqxiQZ）：Settings 组「Human Resource」小标题下四行。
  check("HR: 「Human Resource」小标题下 Profile / Schedule / Working Record / Payroll 四行，没有旧的 Human Resource (HR profiles) 行", await page.evaluate(() => {
    const s = document.querySelector('[role="dialog"] [data-access-section="Human Resource"]');
    const rows = s ? [...s.querySelectorAll("[data-access-row]")].map((r) => r.dataset.accessRow) : [];
    return !!s && s.firstElementChild.textContent.trim() === "Human Resource" &&
      JSON.stringify(rows) === JSON.stringify(["settings.hr", "settings.hr.schedule.view", "settings.hr.record.view", "settings.payroll"]) &&
      !document.querySelector('[role="dialog"] [role="group"][aria-label="Human Resource (HR profiles) access"]');
  }));
  check("HR Profile: None / Read only / Read & edit", JSON.stringify((await access(page, "Profile")).options) === JSON.stringify(["None", "Read only", "Read & edit"]));
  check("HR Schedule / Working Record: None / Read only（不是 Full access），supervisor 播种后都是 Read only",
    JSON.stringify(await access(page, "Schedule")) === JSON.stringify({ options: ["None", "Read only"], on: "Read only", custom: null }) &&
    JSON.stringify(await access(page, "Working Record")) === JSON.stringify({ options: ["None", "Read only"], on: "Read only", custom: null }),
    JSON.stringify([await access(page, "Schedule"), await access(page, "Working Record")]));
  // SHOT_DIR=… 时把 HR 四行截一张（核对包用）。
  if (process.env.SHOT_DIR) {
    const el = await page.$('[role="dialog"] [data-access-section="Human Resource"]');
    if (el) await el.screenshot({ path: require("path").join(process.env.SHOT_DIR, "tp-hr-four-rows.png") });
  }
  const editFrom = () => page.evaluate(() => document.querySelector('[role="dialog"] [data-access-edit-from="settings.hr.schedule.view"]')?.innerText.replace(/\s+/g, " ").trim() ?? "");
  check("HR Schedule 行下：Edit: No · comes from Staff Schedule › Read & edit ↑ (Edit Staff Schedule)（Staff Schedule 刚改成 Read only）",
    (await editFrom()) === "Edit: No · comes from Staff Schedule › Read & edit ↑ (Edit Staff Schedule)", await editFrom());
  await choose(page, "Staff Schedule", "Read & edit");
  check("Staff Schedule → Read & edit ⇒ HR Schedule 行 Edit: Yes（绿字）", (await editFrom()).startsWith("Edit: Yes") && await page.evaluate(() => getComputedStyle(document.querySelector('[role="dialog"] [data-access-edit-from] [data-edit-from-state]')).color === "rgb(22, 101, 52)"), await editFrom());
  await choose(page, "Staff Schedule", "Read only");
  await page.evaluate(() => document.querySelector('[role="dialog"] [data-edit-from-link]').click());
  check("点「Staff Schedule › Read & edit ↑」：跳到 Staff Schedule 那一行并闪一下", await page.waitForFunction(() => document.querySelector('[role="dialog"] [data-access-row="schedule"]')?.dataset.flash === "1", { timeout: 3000 }).then(() => true, () => false));
  check("HR Working Record 行下：Also needs the Working Record page switch. Now: Super Admin only.",
    await page.evaluate(() => document.querySelector('[role="dialog"] [data-access-switch-note="hr_working_record"]')?.textContent.trim() === "Also needs the Working Record page switch. Now: Super Admin only."));
  await choose(page, "Schedule", "None");
  check("HR Schedule → None（Profile、Working Record 不动）", (await access(page, "Schedule")).on === "None" && (await access(page, "Profile")).on === "Read only" && (await access(page, "Working Record")).on === "Read only");
  await choose(page, "Schedule", "Read only");
  // 138 Payroll（V4 题 2 A）：两项合成一行；supervisor 账号除了 None 都灰掉、Admin only
  check("Payroll row: None / Read only / Read & edit, None now", JSON.stringify((await access(page, "Payroll"))?.options) === JSON.stringify(["None", "Read only", "Read & edit"]) && (await access(page, "Payroll")).on === "None", JSON.stringify(await access(page, "Payroll")));
  check("Settings group: no separate Payroll: View / Payroll: Edit rows", !(await access(page, "Payroll: View")) && !(await access(page, "Payroll: Edit")));
  check("Quotation rates row in Settings: None / Full access, None now", JSON.stringify(await access(page, "Quotation rates (rate card and event calendar)")) === JSON.stringify({ options: ["None", "Full access"], on: "None", custom: null }));
  await choose(page, "Profile", "Read & edit");
  await choose(page, "Quotation rates (rate card and event calendar)", "Full access");
  check("Settings group now 4 of 16 pages", (await dialogText(page)).includes("4 of 16 pages"));
  await tick(page, "Refunds");
  await tick(page, "Tickets");
  await pickSel(page, ':is(select,[data-select-menu])[aria-label="Home page"]', "");
  await click(page, "Save", "dialog");
  await waitNoText(page, "Copy access from");
  let b = await lastBody("PUT /api/team/members/5");
  const want = b?.items || [];
  check("PUT: schedule edit/publish removed, HR edit + rates added, 46 items（HR Schedule / Working Record 两个看还在）", want.length === 46 && want.includes("settings.hr.schedule.view") && want.includes("settings.hr.record.view") && !want.includes("schedule.edit") && !want.includes("schedule.publish") && want.includes("schedule.view") && want.includes("settings.hr.edit") && want.includes("quotation.rates_edit"), String(want.length));
  check("PUT: Custom Logs kept exactly (view + export, no delete)", want.includes("logs.view") && want.includes("logs.export") && !want.includes("logs.delete"));
  check("PUT: items sorted", JSON.stringify(want) === JSON.stringify([...want].sort()));
  check("PUT body: duties + teams + home null", b && JSON.stringify(b.duties) === '["guest_messages","refunds"]' && JSON.stringify(b.team_ids) === "[2,3,4]" && b.home_path === null, JSON.stringify(b && { ...b, items: undefined }));
  await page.waitForFunction(() => [...document.querySelectorAll("tr")].find((r) => r.innerText.includes("@daniel"))?.innerText.includes("1 read only"), { timeout: 15000 });
  check("list refreshed after save", (await rowText(page, "@daniel")).includes("1 read only") && (await rowText(page, "@daniel")).includes("Dashboard"));

  // ── 员工 Ben：迁移后的样子 ──
  await click(page, "Edit", "@ben");
  await page.waitForSelector('[role="group"][aria-label="Logs access"]');
  check("staff Tasks = Read only (own tasks)", (await access(page, "Tasks")).on === "Read only");
  check("staff DOR = Custom 2 of 3 (view + log, cannot change yet)", (await access(page, "Daily Operation Report")).custom === "Custom: 2 of 3");
  check("staff My Workspace = Full access (no Custom)", (await access(page, "My Workspace / Quotation")).on === "Full access");
  check("staff Settings 0 of 16 pages", (await dialogText(page)).includes("0 of 16 pages"));
  // 照某人复制，取消不保存
  await page.evaluate(() => {
    const s = document.querySelector('[role="dialog"] :is(select,[data-select-menu])');
    return window.$sel(s, [...s.options].find((o) => o.text.startsWith("Grace Liu")).value);
  });
  check("copy list shows module counts", await page.evaluate(() => [...document.querySelector('[role="dialog"] :is(select,[data-select-menu])').options].some((o) => o.text === "Grace Liu (21 modules)")));
  await click(page, "Copy", "dialog");
  await waitText(page, "Copied access for 21 modules from Grace Liu");
  check("copy fills Grace's levels, says nothing saved", (await access(page, "Logs")).on === "Read & edit" && (await dialogText(page)).includes("Nothing is saved until you click Save"));
  check("copy did not change duties / teams", (await dialogText(page)).includes("0 duties · 1 teams"));
  const putsBefore = (await ctl("log=1")).filter((l) => l.startsWith("PUT")).length;
  await click(page, "Cancel", "dialog");
  await waitNoText(page, "Copy access from");
  const putsAfter = (await ctl("log=1")).filter((l) => l.startsWith("PUT")).length;
  check("cancel after copy: nothing saved", putsAfter === putsBefore && (await rowText(page, "@ben")).includes("2 custom"));
  // 复制 Super Admin = 全部
  await click(page, "Edit", "@ben");
  await page.waitForSelector('[role="group"][aria-label="Logs access"]');
  await page.evaluate(() => {
    const s = document.querySelector('[role="dialog"] :is(select,[data-select-menu])');
    return window.$sel(s, [...s.options].find((o) => o.text.startsWith("Annie")).value);
  });
  await click(page, "Copy", "dialog");
  await waitText(page, "Copied access for 21 modules from Annie");
  check("copy from Super Admin = everything (list without role: Payroll not blocked, backend 400 backs it up)", (await dialogText(page)).includes("16 of 16 pages"));
  await page.keyboard.press("Escape");
  await waitNoText(page, "Copy access from");

  // ── 保存出错留在弹窗 ──
  await click(page, "Edit", "@chloe");
  await page.waitForSelector('[role="group"][aria-label="Logs access"]');
  await ctl("team500=1");
  await click(page, "Save", "dialog");
  await waitText(page, "Internal Server Error");
  check("save error shown in the dialog, dialog stays", (await dialogText(page)).includes("Internal Server Error"));
  await ctl("team500=0");
  await click(page, "Cancel", "dialog");
  await waitNoText(page, "Copy access from");

  // ── 部门邮箱 ──
  await click(page, "Edit duties", "reservations@");
  await waitText(page, "Reservations mailbox");
  d = await dialogText(page);
  check("mailbox dialog: duties only", d.includes("Notification duties") && !d.includes("Permissions") && !d.includes("Home page"));
  await tick(page, "Accidents & emergencies");
  await click(page, "Save", "dialog");
  await waitNoText(page, "Reservations mailbox");
  b = await lastBody("PUT /api/team/contacts/1/duties");
  check("mailbox PUT duties", b && JSON.stringify(b.duties) === '["complaints","accidents_emergencies"]', JSON.stringify(b));
  await waitText(page, "Complaints, Accidents");

  // ── 新增：发邀请（预填默认组 37）──
  await click(page, "+ Add person");
  await waitText(page, "How will they sign in?");
  check("add: default set prefilled (19 modules, Tasks read only)", (await dialogText(page)).includes("19 modules") && (await access(page, "Tasks")).on === "Read only");
  check("add: submit says Create invite link", (await dialogText(page)).includes("Create invite link"));
  check("backend without account_type: no Account type section (page as before)", !(await dialogText(page)).includes("Account type"));
  await tick(page, "Quotations");
  await click(page, "Create invite link", "dialog");
  await page.waitForSelector('[role="dialog"] input[readonly]');
  const link = await page.$eval('[role="dialog"] input[readonly]', (i) => i.value);
  check("invite link uses this site's own address", link === BASE + "/register/tptok29", link);
  b = await lastBody("POST /api/team/invites");
  check("invite POST carries ticks", b && b.items.length === 37 && JSON.stringify(b.duties) === '["quotations"]' && b.home_path === null);
  check("backend without account_type: invite body has no account_type", b && !("account_type" in b), JSON.stringify(b && Object.keys(b)));
  await click(page, "Done", "dialog");
  await waitNoText(page, "Share this link");
  // 保存后整表重拉（含每个人的详情），等新的待注册行出来。
  await page.waitForFunction(() => [...document.querySelectorAll("tbody tr")].filter((r) => r.innerText.includes("Pending registration")).length === 3, { timeout: 15000 }).catch(() => {});
  const pend2 = await page.$$eval("tbody tr", (rows) => rows.filter((r) => r.innerText.includes("Pending registration")).length);
  check("new pending row in the list", pend2 === 3, `got ${pend2}`);

  // ── 新增：直接建号 ──
  await click(page, "+ Add person");
  await waitText(page, "How will they sign in?");
  await page.evaluate(() => {
    const lab = [...document.querySelectorAll('[role="dialog"] label')].find((l) => l.innerText.includes("Create the account now"));
    lab.querySelector("input").click();
  });
  await waitText(page, "Display name (optional)");
  await fill(page, "Username", "ben");
  await fill(page, "Password", "secret1");
  await click(page, "Create account", "dialog");
  await waitText(page, "That username is already taken");
  check("duplicate username: backend reason shown, dialog stays", (await dialogText(page)).includes("That username is already taken"));
  await fill(page, "Username", "zz.test.new");
  await fill(page, "Display name (optional)", "ZZ Test New");
  await click(page, "Create account", "dialog");
  await waitNoText(page, "How will they sign in?");
  b = await lastBody("POST /api/team/members");
  check("create POST body", b && b.username === "zz.test.new" && b.password === "secret1" && b.display_name === "ZZ Test New" && b.initials === "" && b.email === null && b.phone === null && b.items.length === 37 && !("account_type" in b), JSON.stringify(b && { ...b, items: b.items.length }));
  await waitText(page, "ZZ Test New");

  // ── staff 联络方式（Annie 2026-10-29「4项全部动手」，preview https://claude.ai/artifact/83D67jt2oNb5V1TPkteEt9）──
  {
    await ctl("noemail=4&hrphone=3");
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    await page.waitForFunction(() => document.body.innerText.includes("No email — misses notifications"), { timeout: 15000 }).catch(() => {});
    check("contact: list tags only people with duties but no email", (await rowText(page, "@mia")).includes("No email — misses notifications") && !(await rowText(page, "@grace")).includes("No email") && (await page.$$eval("[data-no-email]", (x) => x.length)) === 1);
    await click(page, "Edit", "@grace");
    await page.waitForSelector('[role="dialog"] [data-contact] input[type="email"]');
    await page.waitForFunction(() => document.querySelector('[role="dialog"] [data-contact] input[type="email"]').value === "grace@example.com", { timeout: 10000 }).catch(() => {});
    const contactVals = () => page.$$eval('[role="dialog"] [data-contact] input', (xs) => xs.map((x) => x.value));
    check("contact: Edit shows Contact first with Email + Mobile; email no longer in the header line", JSON.stringify(await contactVals()) === JSON.stringify(["grace@example.com", ""]) && !(await page.$eval('[role="dialog"] h2 + p', (x) => x.innerText)).includes("grace@example.com") && (await dialogText(page)).indexOf("Contact") < (await dialogText(page)).indexOf("Copy access from"));
    await fill(page, "Email", "grace@example");
    await page.keyboard.press("Tab");
    await fill(page, "Mobile", "555-01");
    await page.keyboard.press("Tab");
    await sleep(200);
    const errs = () => page.$$eval('[role="dialog"] [data-contact-error]', (xs) => xs.map((x) => x.innerText));
    check("contact: wrong format → red text under the box, Save greyed", JSON.stringify(await errs()) === JSON.stringify(["Email address looks wrong.", "Phone number looks wrong. Use 10 digits, or + and the country code."]) && (await page.$eval('[role="dialog"] button[type="submit"]', (b) => b.disabled)));
    await fill(page, "Email", "kevin@example.com");
    await fill(page, "Mobile", "(702) 555-0142");
    await page.keyboard.press("Tab");
    let logStart = (await ctl("log=1")).length;
    await click(page, "Save", "dialog");
    await page.waitForFunction(() => document.querySelector('[role="dialog"] [data-contact-error="email"]'), { timeout: 10000 }).catch(() => {});
    let calls = (await ctl("log=1")).slice(logStart);
    check("contact: email used by someone else → says who, dialog stays, access not saved", (await errs())[0] === "That email address is already used by Kevin Ho (@kevin)." && calls.some((l) => l.startsWith("PUT /api/team/members/2/contact")) && !calls.some((l) => l.startsWith("PUT /api/team/members/2 ")), JSON.stringify(calls));
    await fill(page, "Email", "grace.new@example.com");
    check("contact: typing again clears the backend error", (await errs()).length === 0);
    // 账号已经不在了：后端回 404，detail 也是 {field, message}，照原话写在 Email 下面（不是 Request failed (404)）。
    await ctl("contact404=1");
    await click(page, "Save", "dialog");
    await page.waitForFunction(() => document.querySelector('[role="dialog"] [data-contact-error="email"]'), { timeout: 10000 }).catch(() => {});
    check("contact: 404 {field, message} → backend wording under Email, dialog stays", (await errs())[0] === "That account is not on the Team page any more. Reload the page.", JSON.stringify(await errs()));
    await fill(page, "Email", "grace.new@example.com");
    logStart = (await ctl("log=1")).length;
    await click(page, "Save", "dialog");
    await waitNoText(page, "Copy access from");
    calls = (await ctl("log=1")).slice(logStart);
    b = await lastBody("PUT /api/team/members/2/contact");
    check("contact: Save stores Email + Mobile together with the ticks", JSON.stringify(b) === JSON.stringify({ email: "grace.new@example.com", phone: "(702) 555-0142" }) && calls.some((l) => l.startsWith("PUT /api/team/members/2 ")), JSON.stringify(calls));
    await waitText(page, "grace.new@example.com");
    check("contact: list shows the new email", (await rowText(page, "@grace")).includes("grace.new@example.com"));
    // 没改联络方式：不调 contact 接口
    await click(page, "Edit", "@grace");
    await waitText(page, "Copy access from");
    await page.waitForFunction(() => document.querySelector('[role="dialog"] [data-contact] input[type="email"]').value === "grace.new@example.com", { timeout: 10000 }).catch(() => {});
    logStart = (await ctl("log=1")).length;
    await click(page, "Save", "dialog");
    await waitNoText(page, "Copy access from");
    calls = (await ctl("log=1")).slice(logStart);
    check("contact: unchanged contact → contact API not called", !calls.some((l) => l.includes("/contact")) && calls.some((l) => l.startsWith("PUT /api/team/members/2 ")), JSON.stringify(calls));
    // 有 HR 档案：电话照 HR、改不了、有链接；存的时候不带 phone
    await click(page, "Edit", "@kevin");
    await page.waitForSelector('[role="dialog"] [data-hr-link]');
    check("contact: HR-linked person → Mobile from Human Resource, read only, link to HR", (await page.$eval('[role="dialog"] input[type="tel"]', (x) => x.readOnly && x.value === "(702) 555-0199")) && (await page.$eval('[role="dialog"] [data-hr-link]', (a) => a.getAttribute("href"))) === "/settings/hr" && (await dialogText(page)).includes("From Human Resource."));
    await fill(page, "Email", "kevin.ho@example.com");
    await click(page, "Save", "dialog");
    await waitNoText(page, "Copy access from");
    b = await lastBody("PUT /api/team/members/3/contact");
    check("contact: HR-linked person's Save sends email only (no phone)", JSON.stringify(b) === JSON.stringify({ email: "kevin.ho@example.com" }), JSON.stringify(b));
    // 补上 email：黄签消失
    await click(page, "Edit", "@mia");
    await waitText(page, "Copy access from");
    await fill(page, "Email", "mia@example.com");
    await click(page, "Save", "dialog");
    await waitNoText(page, "Copy access from");
    await page.waitForFunction(() => !document.querySelector("[data-no-email]"), { timeout: 15000 }).catch(() => {});
    check("contact: after adding the email the yellow tag is gone", (await page.$$eval("[data-no-email]", (x) => x.length)) === 0);
    // Add person：两种方式都有 Contact，发邀请时带 email / phone
    await click(page, "+ Add person");
    await waitText(page, "How will they sign in?");
    check("contact: Add person (invite) has Contact (Optional) and no separate Email box", (await page.$$('[role="dialog"] [data-contact]')).length === 1 && (await dialogText(page)).includes("Optional") && !(await dialogText(page)).includes("Email (optional)"));
    await fill(page, "Email", "zz.invite@example.com");
    await fill(page, "Mobile", "+44 20 7946 0958");
    await click(page, "Create invite link", "dialog");
    await page.waitForSelector('[role="dialog"] input[readonly]');
    b = await lastBody("POST /api/team/invites");
    check("contact: invite body carries email + phone", b && b.email === "zz.invite@example.com" && b.phone === "+44 20 7946 0958", JSON.stringify(b && { email: b.email, phone: b.phone }));
    await click(page, "Done", "dialog");
    await waitNoText(page, "Share this link");
    await page.evaluate(() => {
      // 弹窗关了，没别的要做
    });
  }

  // ── 后端没带 default_items / home_path（G184 前的形状）：不崩、不预勾、首页列空 ──
  await ctl("reset=1&nodefault=1&nohome=1");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitText(page, "Grace Liu", 60000);
  // G184 起首页只读列表的 home_path，不再从每人详情补（详情只给 Access 列用）。
  const homeCell = (who) => page.$$eval("tbody tr", (rows, who) => [...rows].find((r) => r.innerText.includes(who)).cells[6].innerText.trim(), who);
  const homes = [await homeCell("@ben"), await homeCell("@kevin"), await homeCell("@annie")];
  check("no home_path in list → Home column empty, not filled from each person's detail", homes.every((h) => h === ""), JSON.stringify(homes));
  await click(page, "+ Add person");
  await waitText(page, "How will they sign in?");
  d = await dialogText(page);
  check("no default_items → nothing prefilled + hint", d.includes("0 modules") && d.includes("The default staff set is not available yet"));
  await page.keyboard.press("Escape");
  await waitNoText(page, "How will they sign in?");
  await click(page, "Edit", "@kevin");
  await page.waitForSelector('[role="group"][aria-label="Logs access"]');
  check("edit still reads home from detail", await page.$eval(':is(select,[data-select-menu])[aria-label="Home page"]', (s) => s.value === "/dispatch"));
  check("backend without account_type: Edit has no Account type line", !(await dialogText(page)).includes("Account type"));
  await page.keyboard.press("Escape");
  await waitNoText(page, "Copy access from");

  // ── 账号类型（Annie 2026-10-26「账号类型按建议，动手」，1–5 题都选 A）：后端列表带 account_type 才出现 ──
  check("backend without account_type: no Partner tag on the list", !(await page.$eval("tbody", (b) => b.innerText)).includes("Partner"));
  await ctl("reset=1&acctype=1&staffonly=1"); // 后端 d7 已上线：catalog 带 staff_only、存外部账号时去掉发送项
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitText(page, "CCL Transportation", 60000);
  const ccl = await rowText(page, "@ccl");
  const tagColor = await page.evaluate(() => { const tag = [...document.querySelectorAll("tbody span")].find((x) => x.innerText.trim() === "Partner"); return tag ? getComputedStyle(tag).color : null; });
  check("partner row: Partner tag next to the name (orange, not blue); staff rows have none",
    ccl.includes("CCL Transportation") && ccl.includes("Partner") && !(await rowText(page, "@ben")).includes("Partner") && tagColor === "rgb(154, 52, 18)", ccl + " / " + tagColor);
  // partner 不选首页（Annie 2026-10-27 Q7 A）：列表里 partner 那一行的 Home page 格子空着。
  const cclHome = await page.evaluate(() => { const tr = [...document.querySelectorAll("tbody tr")].find((t) => t.innerText.includes("@ccl")); return tr ? tr.querySelectorAll("td")[6].innerText.trim() : null; });
  check("partner row: Home page cell is empty", cclHome === "", JSON.stringify(cclHome));
  const pickRadio = (label) => page.evaluate((label) => {
    const lab = [...document.querySelectorAll('[role="dialog"] label')].find((l) => l.innerText.trim() === label);
    lab.querySelector("input").click();
  }, label);
  const homeValue = () => page.$eval('[role="dialog"] :is(select,[data-select-menu])[aria-label="Home page"]', (x) => x.value);
  await click(page, "+ Add person");
  await waitText(page, "How will they sign in?");
  d = await dialogText(page);
  const staffChecked = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] label')].find((l) => l.innerText.trim() === "Staff").querySelector("input").checked);
  check("add: Account type is the first section, Staff by default, staff default set",
    d.indexOf("Account type") >= 0 && d.indexOf("Account type") < d.indexOf("How will they sign in?") && d.includes("A normal back-office account") && d.includes("19 modules") && staffChecked);
  await pickRadio("External partner");
  await waitText(page, "they can open only the pages ticked below");
  d = await dialogText(page);
  check("partner: ticks start empty, orange note, duties and teams say Not for external partners",
    /\b0 modules\b/.test(d) && (d.match(/Not for external partners/g) || []).length === 2 && d.includes("New external partner account"));
  check("partner: duties block greyed out, disabled, nothing ticked", await page.evaluate(() => { const f = document.querySelector('[role="dialog"] fieldset[aria-label="Notification duties"]'); return !!f && f.disabled && [...f.querySelectorAll('input')].every((i) => !i.checked) && Number(getComputedStyle(f).opacity) < 1; }));
  check("partner note: asked to change the password on first sign-in", d.includes("They'll be asked to change the password on first sign-in."));
  check("partner: no Home page section (home is fixed to the partner home)", !(await page.$('[role="dialog"] :is(select,[data-select-menu])[aria-label="Home page"]')) && !d.includes("The page they see after signing in"));
  await pickRadio("Staff");
  await waitText(page, "A normal back-office account");
  check("back to Staff: default set and duties come back", (await dialogText(page)).includes("19 modules") && (await dialogText(page)).includes("Guest messages") && (await homeValue()) === "");
  await pickRadio("External partner");
  await waitText(page, "they can open only the pages ticked below");
  await page.evaluate(() => {
    const sel = document.querySelector('[role="dialog"] :is(select,[data-select-menu])');
    return window.$sel(sel, "29");
  });
  await click(page, "Copy", "dialog");
  await waitText(page, "Copied access");
  check("partner: Copy access from someone fills their ticks (CCL: 30 Days Forecast read only)", (await access(page, "30 Days Forecast")).on === "Read only" && (await dialogText(page)).includes("from CCL Transportation"));
  await click(page, "Create invite link", "dialog");
  await page.waitForSelector('[role="dialog"] input[readonly]');
  b = await lastBody("POST /api/team/invites");
  check("partner invite body: account_type partner, copied ticks, no duties key at all, no teams, home /dashboard (partner home)",
    b && b.account_type === "partner" && JSON.stringify(b.items) === '["forecast.view"]' && !("duties" in b) && b.team_ids.length === 0 && b.home_path === "/dashboard", JSON.stringify(b));
  await click(page, "Done", "dialog");
  await waitNoText(page, "Share this link");
  // ── partner 不能发送（Annie 2026-10-27「要我定的那3个全按推荐，动手吧」）Q2 A：从员工复制来的发送项照实显示 Custom + 黄条，保存时去掉 ──
  await click(page, "+ Add person");
  await waitText(page, "How will they sign in?");
  await pickRadio("External partner");
  await waitText(page, "they can open only the pages ticked below");
  await page.evaluate(() => {
    const sel = document.querySelector('[role="dialog"] :is(select,[data-select-menu])');
    return window.$sel(sel, "7");
  });
  await click(page, "Copy", "dialog");
  await waitText(page, "Copied access");
  d = await dialogText(page);
  const man = await access(page, "Manifests");
  check("no-send Q2: partner copied from staff Ben → Manifests shows Custom (send ticked), yellow line says it is removed when you save",
    man.custom !== null && man.on === null && await page.evaluate(() => { const y = document.querySelector('[role="dialog"] [data-send-ticked="manifests"]'); return !!y && y.innerText.includes("Send from Manifests is ticked, but partners can't send. It will be removed when you save."); }), JSON.stringify(man));
  check("no-send Q2: footer says how many send permissions will be removed", /\d+ send permissions will be removed when you save/.test(d), d.slice(-300));
  check("no-send: partner note says sending is for internal staff only; legend has Send: internal staff only",
    d.includes("Sending is for internal staff only: partners can't send") && d.includes("Send: internal staff only") && d.includes("can also change, publish, export and delete"));
  await click(page, "Create invite link", "dialog");
  await page.waitForSelector('[role="dialog"] input[readonly]');
  b = await lastBody("POST /api/team/invites");
  check("no-send Q2: partner invite body has none of the send items (copied view / edit stay)",
    b && b.account_type === "partner" && !b.items.some((c) => ['dispatch.send','manifests.send','tour.send','morning.send','tickets.send','broadcast.send','messages.reply'].includes(c)) && b.items.includes("manifests.view") && b.items.includes("manifests.edit"), JSON.stringify(b && b.items));
  await click(page, "Done", "dialog");
  await waitNoText(page, "Share this link");
  // 后端支持时，新增 Staff 也带 account_type。
  await click(page, "+ Add person");
  await waitText(page, "How will they sign in?");
  await click(page, "Create invite link", "dialog");
  await page.waitForSelector('[role="dialog"] input[readonly]');
  b = await lastBody("POST /api/team/invites");
  check("staff invite body: account_type staff", b && b.account_type === "staff" && b.items.length === 37, JSON.stringify(b && Object.keys(b)));
  await click(page, "Done", "dialog");
  await waitNoText(page, "Share this link");
  // 已有账号：抬头写类型，Change… 二次确认 → PUT /api/team/members/{id}/account-type（后端 8a）。
  check("Super Admin row: no Partner tag even with account_type on", !(await rowText(page, "@annie")).includes("Partner"));
  const lastDialog = () => page.evaluate(() => {
    const ds = [...document.querySelectorAll('[role="dialog"]')];
    const c = ds[ds.length - 1];
    const btn = [...c.querySelectorAll("button")].find((x) => /^Change to (staff|partner)$/.test(x.innerText.trim()));
    return { n: ds.length, text: c.innerText, disabled: btn ? btn.disabled : null, bg: btn ? getComputedStyle(btn).backgroundColor : null };
  });
  const confirmChange = () => page.evaluate(() => {
    const ds = [...document.querySelectorAll('[role="dialog"]')];
    [...ds[ds.length - 1].querySelectorAll("button")].find((x) => /^Change to (staff|partner)$/.test(x.innerText.trim())).click();
  });
  await click(page, "Edit", "@ccl");
  await page.waitForSelector('[role="group"][aria-label="Logs access"]');
  d = await dialogText(page);
  check("edit partner: header says Account type External partner + Change…; duties / teams hidden", d.includes("Account type:") && d.includes("External partner") && d.includes("Change…") && (d.match(/Not for external partners/g) || []).length === 2);
  check("edit partner: duties greyed out and disabled", await page.evaluate(() => { const f = document.querySelector('[role="dialog"] fieldset[aria-label="Notification duties"]'); return !!f && f.disabled && [...f.querySelectorAll('input')].every((i) => !i.checked) && Number(getComputedStyle(f).opacity) < 1; }));
  // 保存 partner：PUT 不带 duties（后端对 partner 的职责 400）。
  await click(page, "Save", "dialog");
  await waitNoText(page, "Copy access from");
  b = await lastBody("PUT /api/team/members/29");
  check("save partner: PUT body has no duties key, saved fine", b && !("duties" in b) && JSON.stringify(b.items) === '["forecast.view"]', JSON.stringify(b));
  // ── partner 不能发送 Q1 A：Read & edit 自动不含发送，灰字 Internal staff only；只有看 + 发送的模块只能 None / Read only ──
  await click(page, "Edit", "@ccl");
  await page.waitForSelector('[role="group"][aria-label="Logs access"]');
  await sleep(800);
  await choose(page, "Manifests", "Read & edit");
  check("no-send Q1: partner Manifests Read & edit → pressed, no Custom", (await access(page, "Manifests")).on === "Read & edit" && (await access(page, "Manifests")).custom === null, JSON.stringify(await access(page, "Manifests")));
  check("no-send Q1: grey line under Manifests: Internal staff only · Send from Manifests — not included in Read & edit for partners",
    await page.evaluate(() => { const l = document.querySelector('[role="dialog"] [data-staff-only="manifests"]'); return !!l && l.innerText.includes("Internal staff only") && l.innerText.includes("Send from Manifests") && l.innerText.includes("not included in Read & edit for partners"); }));
  const locked = await page.evaluate(() => ["Morning Pickup", "Guest messages", "Broadcast"].map((label) => {
    const g = document.querySelector(`[role="dialog"] [role="group"][aria-label="${label} access"]`);
    const b = g && [...g.querySelectorAll("button")].find((x) => /Read & edit|Full access/.test(x.innerText));
    const line = g && g.parentElement.parentElement.querySelector("[data-staff-only]");
    return !!b && b.disabled && b.title === "Internal staff only" && !!line && line.innerText.includes("partners can only look at this page");
  }));
  check("Team page: the Messages row is labelled Guest messages", !!(await access(page, "Guest messages")) && !(await access(page, "Messages")));
  check("no-send Q1: view + send only modules (Morning Pickup, Guest messages) and send-only Broadcast: Read & edit / Full access greyed out, Internal staff only", locked.every(Boolean), JSON.stringify(locked));
  await choose(page, "Morning Pickup", "Read only");
  check("no-send Q1: Morning Pickup Read only works for partner", (await access(page, "Morning Pickup")).on === "Read only");
  await page.evaluate(() => {
    const g = document.querySelector('[role="dialog"] [role="group"][aria-label="Manifests access"]');
    [...g.parentElement.parentElement.querySelectorAll("button")].find((x) => x.innerText.includes("what's included")).click();
  });
  const struck = () => page.evaluate(() => [...document.querySelectorAll('[role="dialog"] s')].some((x) => x.innerText === "Send from Manifests"));
  await waitFor(page, struck, 3000);
  check("no-send Q1: what's included strikes the send item", await struck());
  await click(page, "Save", "dialog");
  await waitNoText(page, "Copy access from");
  b = await lastBody("PUT /api/team/members/29");
  check("no-send Q1: save partner → Manifests view / edit / export saved, no manifests.send; Morning Pickup view only",
    b && b.items.includes("manifests.view") && b.items.includes("manifests.edit") && b.items.includes("manifests.export") && !b.items.includes("manifests.send") && b.items.includes("morning.view") && !b.items.includes("morning.send"), JSON.stringify(b && b.items));
  await click(page, "Edit", "@ccl");
  await page.waitForSelector('[role="group"][aria-label="Logs access"]');
  await click(page, "Change…", "dialog");
  await waitText(page, "Change CCL Transportation to Staff?");
  let conf = await lastDialog();
  check("Change… opens a confirm on top: says ticks stay and the old Admin / Supervisor role does not come back; amber button enabled",
    conf.n === 2 && !conf.text.includes("Not available yet") && conf.text.includes("not only the ticked pages") && conf.text.includes("Their ticks stay") && conf.text.includes("Send permissions are not added back") &&
    conf.text.includes("An earlier Admin or Supervisor role does not come back") && conf.disabled === false && conf.bg === "rgb(180, 83, 9)", JSON.stringify(conf));
  await page.keyboard.press("Escape");
  await waitNoText(page, "Change CCL Transportation to Staff?");
  check("Escape closes only the confirm; the Edit dialog stays", (await page.$$('[role="dialog"]')).length === 1 && (await dialogText(page)).includes("Edit CCL Transportation"));
  // 后端报错：照原话写在确认框里，框不关。
  await ctl("typefail=1");
  await click(page, "Change…", "dialog");
  await waitText(page, "Change CCL Transportation to Staff?");
  await confirmChange();
  await waitText(page, "Member not found");
  conf = await lastDialog();
  check("switch fails → backend words in the confirm, confirm stays open", conf.n === 2 && conf.text.includes("Member not found") && conf.disabled === false, JSON.stringify(conf));
  await confirmChange();
  await waitNoText(page, "Change CCL Transportation to Staff?");
  b = await lastBody("PUT /api/team/members/29/account-type");
  check("confirm sends PUT account-type {account_type: staff}", b && JSON.stringify(b) === '{"account_type":"staff"}', JSON.stringify(b));
  check("no-send Q3: partner → staff does not add send back: Manifests is Custom (view / edit / export, no send) for staff now", (await access(page, "Manifests")).custom !== null, JSON.stringify(await access(page, "Manifests")));
  d = await dialogText(page);
  check("after switch: Edit dialog stays, header now Staff, duties / teams back, ticks unchanged",
    (await page.$$('[role="dialog"]')).length === 1 && /Account type:\s*Staff/.test(d) && !d.includes("Not for external partners") && (await access(page, "30 Days Forecast")).on === "Read only", d.slice(0, 200));
  await waitFor(page, async () => !(await rowText(page, "@ccl")).includes("Partner"), 10000);
  check("after switch: list row refreshed (no Partner tag)", !(await rowText(page, "@ccl")).includes("Partner"), await rowText(page, "@ccl"));
  await page.keyboard.press("Escape");
  await waitNoText(page, "Copy access from");
  await click(page, "Edit", "@ben");
  await page.waitForSelector('[role="group"][aria-label="Logs access"]');
  d = await dialogText(page);
  check("edit staff: Account type Staff, duties and teams shown as before", /Account type:\s*Staff/.test(d) && d.includes("Guest messages") && !d.includes("Not for external partners"));
  await click(page, "Change…", "dialog");
  await waitText(page, "to External partner?");
  conf = await lastDialog();
  check("edit staff: no Internal staff only lines, Read & edit includes send as before", !(await dialogText(page)).includes("Internal staff only") && (await access(page, "Manifests")).on === "Read & edit");
  check("staff → partner confirm: says even an Admin loses actions not linked to a tick", conf.text.includes("even for an Admin") && conf.text.includes("Their other ticks stay"), conf.text);
  const removing = await page.evaluate(() => [...document.querySelectorAll("[data-removing-send] li")].map((x) => x.innerText));
  check("no-send Q3: staff → partner confirm lists the send items that will be removed", conf.text.includes("Sending is for internal staff only. These will be removed:") && removing.includes("Send from Manifests") && removing.includes("Send from Dispatch") && removing.includes("Reply to Messages"), JSON.stringify(removing));
  await confirmChange();
  await waitNoText(page, "to External partner?");
  check("no-send Q3: the switch uses the items the backend returns (send ticks removed server-side): footer no longer says anything will be removed",
    !(await dialogText(page)).includes("will be removed when you save"), (await dialogText(page)).slice(-200));
  check("no-send Q3: dialog after switch: no yellow send lines, Manifests Read & edit (no send)", await page.evaluate(() => !document.querySelector('[role="dialog"] [data-send-ticked]')) && (await access(page, "Manifests")).on === "Read & edit");
  b = await lastBody("PUT /api/team/members/7/account-type");
  d = await dialogText(page);
  check("staff → partner: PUT partner, header now External partner, duties / teams say Not for external partners",
    b && b.account_type === "partner" && d.includes("External partner") && (d.match(/Not for external partners/g) || []).length === 2, JSON.stringify(b));
  await page.keyboard.press("Escape");
  await waitNoText(page, "Copy access from");
  await waitFor(page, async () => (await rowText(page, "@ben")).includes("Partner"), 10000);
  check("list row for Ben now has the Partner tag", (await rowText(page, "@ben")).includes("Partner"));
  // 后端 d7：catalog 带 staff_only 时按标记走（reports.send_daily 不是 staff_only，partner 的 Reports 照常 Read & edit）。
  await click(page, "Edit", "@ben");
  await page.waitForSelector('[role="group"][aria-label="Logs access"]');
  await sleep(800);
  await choose(page, "Reports", "Read & edit");
  const rep = await access(page, "Reports");
  check("staff_only flag: partner Reports Read & edit includes the nightly Excel send (not staff_only), no Internal staff only line",
    rep.on === "Read & edit" && rep.custom === null && await page.evaluate(() => !document.querySelector('[role="dialog"] [data-staff-only="reports"]')) && await page.evaluate(() => !!document.querySelector('[role="dialog"] [data-staff-only="manifests"]')), JSON.stringify(rep));
  await click(page, "Save", "dialog");
  await waitNoText(page, "Copy access from");
  b = await lastBody("PUT /api/team/members/7 ");
  check("staff_only flag: save keeps reports.send_daily, drops manifests.send", b && b.items.includes("reports.send_daily") && !b.items.includes("manifests.send"), JSON.stringify(b && b.items));
  // catalog 没带 staff_only（d7 之前的后端）：退回 isSendCode（对外发送的 7 项，同后端），reports.send_daily 不算发送。
  await ctl("staffonly=0");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitText(page, "@ben", 60000);
  await click(page, "Edit", "@ben");
  await page.waitForSelector('[role="group"][aria-label="Logs access"]');
  await sleep(800);
  const repOld = await access(page, "Reports");
  check("no staff_only in catalog → isSendCode (7 outward sends): Reports is not internal-only, no Custom / removed-on-save",
    repOld.custom === null && await page.evaluate(() => !document.querySelector('[role="dialog"] [data-staff-only="reports"]') && !document.querySelector('[role="dialog"] [data-send-ticked="reports"]')),
    JSON.stringify(repOld));
  await page.keyboard.press("Escape");
  await waitNoText(page, "Copy access from");
  await ctl("staffonly=1");

  // ── 某个人的详情拿不到：只那一行 Access 写「—」，页面照常 ──
  await ctl("reset=1&detailfail=7");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitText(page, "Grace Liu", 60000);
  const benAccess = await page.$$eval("tbody tr", (rows) => [...rows].find((r) => r.innerText.includes("@ben")).cells[4].innerText.trim());
  check("one detail fails → that row shows —, others fine", benAccess === "—" && (await rowText(page, "@chloe")).includes("19 modules"), benAccess);

  // ── 非 Super Admin ──
  // 合并后 admin 也能进（同原来 Users 页）：不读 /api/team（后端只给 Super Admin），看不到 Super Admin 的行（Annie Qa）。
  await ctl("reset=1&viewer=admin");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitText(page, "Grace Liu", 60000);
  // G212 起 admin 也去读 /api/team（等后端 B6）；旧后端 403 ⇒ 只读了名单那一次，不写、不报错，照以前。
  const teamCalls = (await ctl("log=1")).filter((l) => l.includes("/api/team/"));
  check("admin, old backend: Team API only read (403), no write, no error banner", teamCalls.every((l) => l.startsWith("GET ")) && !(await text(page)).includes("Could not load permissions"), teamCalls.join(" | "));
  t = await text(page);
  check("admin: no Super Admin row, no Access / duties / Home columns, no Edit, no mailbox", !t.includes("@annie") && !t.includes("Notification duties") && !/\bEdit\b/.test(t) && !t.includes("Department mailbox"));
  check("admin: staff row keeps Reset password / ✏️ Name / Deactivate", /Reset password[\s\S]*✏️ Name[\s\S]*Deactivate/.test(await rowText(page, "@ben")));
  await page.click('button[aria-label="Open menu"]');
  const adminTeamLink = await page.waitForSelector('a[href="/settings/team"]', { timeout: 15000 }).catch(() => null);
  check("admin: sidebar shows Team, no Users link", adminTeamLink !== null && (await page.$('a[href="/settings/users"]')) === null);
  await page.click('button[aria-label="Close menu"]').catch(() => {});
  // Super Admin、/api/team 出错：名单和 Users 的操作照常，表上方写一句（不整页报错）。
  await ctl("reset=1&team403=1");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitText(page, "Could not load permissions", 60000);
  check("backend 403 on /api/team → list still shown + message", (await text(page)).includes("Grace Liu"));
  await ctl("reset=1&team500=1");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitText(page, "Could not load permissions", 60000);
  check("backend 500 on /api/team → message + Retry, list still shown", (await text(page)).includes("Retry") && (await text(page)).includes("Grace Liu"));

  // ── 彻底删除（Edit 框最下面，Annie 2026-10-28）──
  await ctl("reset=1");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitText(page, "Grace Liu", 60000);
  await click(page, "Edit", "@zz.test");
  await page.waitForSelector("[data-delete-person]");
  check("Delete is in the Edit box, bottom left, red (not blue)", await page.evaluate(() => {
    const b = document.querySelector("[data-delete-person]");
    const save = [...document.querySelectorAll('[role="dialog"] button')].find((x) => x.innerText.trim() === "Save");
    const c = getComputedStyle(b).color;
    return b.innerText.trim() === "Delete" && c === "rgb(185, 28, 28)" && !!save && b.getBoundingClientRect().left < save.getBoundingClientRect().left;
  }));
  await page.click("[data-delete-person]");
  await page.waitForSelector("[data-delete-person-confirm]");
  check("confirm (G212): Delete ZZ Test Staff permanently? + This can't be undone. + Yes / Cancel, no username to type", await page.evaluate(() => {
    const d = document.querySelector("[data-delete-person-confirm]");
    const labels = [...d.querySelectorAll("button")].map((b) => b.innerText.trim());
    return d.querySelector("h2").innerText.trim() === "Delete ZZ Test Staff permanently?" && !d.innerText.includes("Delete this person?") && d.innerText.includes("This can't be undone.") && labels.includes("Yes") && labels.includes("Cancel") && !d.querySelector("input");
  }));
  await click(page, "Cancel", "dialog");
  await page.waitForSelector("[data-delete-person]");
  check("Cancel goes back to the Edit box, nothing deleted", (await ctl("log=1")).every((l) => !l.startsWith("DELETE")));
  // 删不掉的其他几种（G212 后端原话）：原样显示、Yes 灰掉、不给 Deactivate instead；Cancel 回 Edit 框再试下一种。
  for (const [mode, words] of [
    ["super", "Cannot delete a superadmin account"],
    ["self", "Cannot delete yourself"],
    ["403", "Superadmin access required"],
    ["404", "User not found"],
  ]) {
    await ctl("delfail=" + mode);
    await page.click("[data-delete-person]");
    await page.waitForSelector("[data-delete-person-confirm]");
    await click(page, "Yes", "dialog");
    await waitText(page, words);
    check(`delete ${mode}: "${words}" shown as is, Yes greyed out, no Deactivate instead, box stays`, await page.evaluate(() => {
      const d = document.querySelector("[data-delete-person-confirm]");
      if (!d) return false;
      const yes = [...d.querySelectorAll("button")].find((b) => b.innerText.trim() === "Yes");
      return d.innerText.includes("Could not delete.") && yes.disabled && ![...d.querySelectorAll("button")].some((b) => b.innerText.trim() === "Deactivate instead");
    }));
    await click(page, "Cancel", "dialog");
    await page.waitForSelector("[data-delete-person]");
  }
  // 还连着 Dispatch / 任务记录：后端原话 + Deactivate instead
  await ctl("delfail=linked");
  await page.click("[data-delete-person]");
  await page.waitForSelector("[data-delete-person-confirm]");
  await click(page, "Yes", "dialog");
  await waitText(page, "still linked to dispatch or task records");
  check("delete blocked (still linked): backend words shown as they are, Yes greyed out, Deactivate instead offered", await page.evaluate(() => {
    const d = document.querySelector("[data-delete-person-confirm]");
    const yes = [...d.querySelectorAll("button")].find((b) => b.innerText.trim() === "Yes");
    return d.innerText.includes("Could not delete.") && d.innerText.includes("This account is still linked to dispatch or task records, so it cannot be deleted. Deactivate it instead.") && yes.disabled && [...d.querySelectorAll("button")].some((b) => b.innerText.trim() === "Deactivate instead");
  }));
  await click(page, "Deactivate instead", "dialog");
  // G435：Deactivate instead 打开同一个 Deactivate User 确认框（多一段排班的话），不再一点就停用。
  await waitText(page, "Deactivate User");
  check("G435 Deactivate instead: opens the Deactivate User box with the Staff Schedule paragraph, nothing deactivated yet", await page.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    const p = d?.querySelector("[data-deactivate-schedule-note]")?.textContent.replace(/\s+/g, " ").trim();
    return !!d && !document.querySelector("[data-delete-person-confirm]") && d.innerText.includes("Deactivate ZZ Test Staff? They will be logged out immediately") &&
      p === "If they are on the Staff Schedule, their shifts from today on in weeks that are not published yet are removed. Shifts in published weeks stay and are marked “Deactivated — reassign this shift”; give each one to someone else.";
  }));
  check("G435 Deactivate instead: no deactivate request before confirming", !(await rowText(page, "@zz.test")).includes("Inactive"));
  await click(page, "Deactivate", "dialog");
  await waitText(page, "ZZ Test Staff was deactivated.");
  await page.waitForFunction(() => [...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes("@zz.test"))?.innerText.includes("Inactive"), { timeout: 15000 }).catch(() => {});
  check("Deactivate instead: box closes, row now Inactive", !(await page.$("[data-delete-person-confirm]")) && (await rowText(page, "@zz.test")).includes("Inactive"));
  await ctl("delfail=0");
  await click(page, "Edit", "@zz.test");
  await page.waitForSelector("[data-delete-person]");
  await page.click("[data-delete-person]");
  await page.waitForSelector("[data-delete-person-confirm]");
  await click(page, "Yes", "dialog");
  await waitText(page, "ZZ Test Staff was deleted.");
  await page.waitForFunction(() => ![...document.querySelectorAll("tbody tr")].some((r) => r.innerText.includes("@zz.test")), { timeout: 15000 }).catch(() => {});
  const delReqs = (await ctl("log=1")).filter((l) => l.startsWith("DELETE"));
  check("Yes deletes: DELETE /api/users/{id} with no body, both boxes close, row gone", delReqs.filter((l) => l.startsWith("DELETE /api/users/26")).length === 6 && delReqs.every((l) => l.trim() === l.split(" ").slice(0, 2).join(" ")) && !(await page.$('[role="dialog"]')) && (await rowText(page, "@zz.test")) === null, JSON.stringify(delReqs));
  await click(page, "Edit", "@grace");
  await page.waitForSelector('[role="group"][aria-label="Logs access"]');
  check("Edit on another account has Delete", !!(await page.$("[data-delete-person]")));
  await page.keyboard.press("Escape");
  await waitNoText(page, "Copy access from");

  // ── Users 页 ──
  await ctl("reset=1");
  await page.goto(BASE + "/settings/users", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => location.pathname === "/settings/team", { timeout: 30000 }).catch(() => {});
  check("/settings/users goes to /settings/team", await page.evaluate(() => location.pathname === "/settings/team"));
  await waitText(page, "Grace Liu", 60000);
  check("how-to: role change keeps the ticks", await page.$eval("details", (d) => d.textContent.includes("Changing the role does not change the permissions ticked under Edit")));
  await click(page, "+ Add person");
  await waitText(page, "How will they sign in?");
  check("Super Admin Add person → permission form", (await dialogText(page)).includes("Copy access from") && (await dialogText(page)).includes("19 modules"));
  await page.keyboard.press("Escape");
  await waitNoText(page, "How will they sign in?");
  await ctl("team500=1");
  await click(page, "+ Add person");
  await waitText(page, "Use the basic invite");
  await click(page, "Use the basic invite", "dialog");
  await waitText(page, "Generate Invite Link");
  check("fallback to the basic invite", (await dialogText(page)).includes("New staff get the default staff permissions"));
  await page.keyboard.press("Escape");
  await ctl("team500=0");
  // 改角色确认框
  await page.evaluate(() => {
    const tr = [...document.querySelectorAll("tr")].find((r) => r.innerText.includes("Kevin Ho"));
    const s = tr.querySelector("select, [data-select-menu]");
    return window.$sel(s, "staff");
  });
  await page.waitForSelector('[role="dialog"]');
  check("role confirm says the ticks stay", (await dialogText(page)).includes("Their permissions ticked under Edit stay as they are."));
  const roleOptions = await page.$$eval('tbody :is(select,[data-select-menu])[aria-label^="Role for"] option', (o) => o.map((x) => x.value));
  check("role dropdown never offers Super Admin", !roleOptions.includes("superadmin"));
  await page.keyboard.press("Escape");
  await waitNoText(page, "stay as they are");
  // 改成外勤角色：只有原来的警告，不写「勾选不变」那句。
  await page.evaluate(() => {
    const s = [...document.querySelectorAll("tr")].find((r) => r.innerText.includes("Kevin Ho")).querySelector("select, [data-select-menu]");
    return window.$sel(s, "driver");
  });
  await page.waitForSelector('[role="dialog"]');
  check("field role confirm: warning only", (await dialogText(page)).includes("LOSE access") && !(await dialogText(page)).includes("stay as they are"));
  await page.keyboard.press("Escape");
  // Admin 看 Invite Staff：原来的弹窗 + 说明
  await ctl("viewer=admin");
  const logStart = (await ctl("log=1")).length;
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitText(page, "Grace Liu", 60000);
  await click(page, "+ Add person");
  await waitText(page, "Generate Invite Link");
  check("admin Invite Staff: basic dialog + default note", (await dialogText(page)).includes("New staff get the default staff permissions"));
  // 旧后端（admin 读 /api/team 403）：Add person 照旧开基础邀请，不另读 / 写 Team API（页面加载时那几次 GET 除外）。
  const teamCalls2 = (await ctl("log=1")).slice(logStart).filter((l) => l.includes("/api/team/") && !l.startsWith("GET "));
  check("admin, old backend: Add person opens the basic invite, no Team API write", teamCalls2.length === 0, teamCalls2.join(" | "));

  // ── Columns（10-28 合并 preview v3「动手」那批；后端 92 的 team_list_layout，同 HR 的 hr_list_layout）──
  {
    const heads = () => page.$$eval("th[data-team-col]", (ths) => ths.map((t) => t.dataset.teamCol));
    const savedLayout = async () => {
      const v = (await ctl("teamlayout=get")).value;
      return v ? JSON.parse(v) : null;
    };
    const dragHead = (from, to) =>
      page.evaluate(
        async (from, to) => {
          const src = document.querySelector(`th[data-team-col="${from}"]`);
          const dst = document.querySelector(`th[data-team-col="${to}"]`);
          const dt = new DataTransfer();
          const r = dst.getBoundingClientRect();
          src.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
          await new Promise((res) => setTimeout(res, 50));
          dst.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 2 }));
          await new Promise((res) => setTimeout(res, 50));
          dst.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 2 }));
          src.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
        },
        from,
        to,
      );
    const DEFAULT = ["person", "role", "status", "teams", "access", "duties", "home"];
    await ctl("reset=1");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => localStorage.removeItem("npe.team_list_layout"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    await page.waitForSelector("th[data-team-col]");
    check("Columns: default order Person / Role / Status / Teams / Access / Notification duties / Home page", JSON.stringify(await heads()) === JSON.stringify(DEFAULT), JSON.stringify(await heads()));
    check(
      "Columns: note says saved to your account; Reset columns is a plain button (not blue)",
      await page.evaluate(() => {
        const n = document.querySelector("[data-team-columns-note]");
        const b = document.querySelector("[data-team-columns-reset]");
        return !!n && n.textContent.includes("saved to your account.") && !!b && getComputedStyle(b).backgroundColor !== "rgb(59, 130, 246)";
      }),
    );
    // 拖表头：Status 拖到 Person 前面
    await dragHead("status", "person");
    await waitFor(page, async () => (await savedLayout())?.order?.[0] === "status");
    const afterDrag = await savedLayout();
    check("drag Status onto Person: saved order starts with status (PUT team_list_layout {value: JSON string})", afterDrag?.order?.join(",") === "status,person,role,teams,access,duties,home", JSON.stringify(afterDrag));
    check("drag: headers and cells move together (first cell of Grace's row is her Status)", JSON.stringify((await heads()).slice(0, 2)) === '["status","person"]' && (await page.evaluate(() => [...document.querySelectorAll("tr")].find((r) => r.innerText.includes("Grace Liu")).cells[0].innerText.includes("Active"))));
    // 改宽：拖 Teams 右边 +80px
    const before = await page.$eval('th[data-team-col="teams"]', (t) => t.getBoundingClientRect().width);
    await page.evaluate(async () => {
      const h = document.querySelector('[data-resizer="teams"]');
      const r = h.getBoundingClientRect();
      h.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: r.left, clientY: r.top }));
      document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: r.left + 80, clientY: r.top }));
      await new Promise((res) => setTimeout(res, 50));
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: r.left + 80, clientY: r.top }));
    });
    await waitFor(page, async () => (await savedLayout())?.widths?.teams > 0);
    const afterResize = await savedLayout();
    check("drag the Teams edge: width saved (about 80px wider)", Math.abs((afterResize?.widths?.teams ?? 0) - (before + 80)) <= 12 && afterResize.order[0] === "status", `${before} → ${JSON.stringify(afterResize)}`);
    // 重开还在（清掉本机缓存，确定是从账号读回来的）
    await page.evaluate(() => localStorage.removeItem("npe.team_list_layout"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    await waitFor(page, async () => (await heads())[0] === "status");
    check(
      "reopen: order and width come back from the account",
      (await heads())[0] === "status" && (await page.$eval('col[data-col="teams"]', (c) => parseInt(c.style.width, 10))) === afterResize.widths.teams,
      JSON.stringify(await heads()),
    );
    // Reset columns
    await page.click("[data-team-columns-reset]");
    await waitFor(page, async () => (await savedLayout())?.order?.[0] === "person");
    check("Reset columns: default order, no widths, saved", JSON.stringify(await heads()) === JSON.stringify(DEFAULT) && JSON.stringify((await savedLayout())?.widths) === "{}");
    // admin（不是 Super Admin）：没有那三列，存的顺序照用
    await dragHead("teams", "person");
    await waitFor(page, async () => (await savedLayout())?.order?.[0] === "teams");
    await ctl("viewer=admin");
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    await waitFor(page, async () => (await heads())[0] === "teams");
    check("admin: no Access / duties / Home page columns, saved order still used", JSON.stringify(await heads()) === '["teams","person","role","status"]', JSON.stringify(await heads()));
    // 后端还没认这个键（404）：存在本机，写 saved in this browser.
    await ctl("reset=1&teamlayout404=1");
    await page.evaluate(() => localStorage.removeItem("npe.team_list_layout"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    await waitFor(page, async () => (await page.$eval("[data-team-columns-note]", (n) => n.textContent)).includes("saved in this browser."));
    await dragHead("role", "person");
    await sleep(400);
    check(
      "backend without team_list_layout (404): note says saved in this browser, order kept in this browser",
      (await page.$eval("[data-team-columns-note]", (n) => n.textContent)).includes("saved in this browser.") &&
        (await page.evaluate(() => JSON.parse(localStorage.getItem("npe.team_list_layout") || "{}").order?.[0])) === "role",
    );
    // partner：Team 页打不开，也就没有 Columns
    await ctl("reset=1&viewer=partner");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await sleep(2500);
    check("partner: no Columns (no Reset columns, no draggable titles)", !(await page.$("[data-team-columns-reset]")) && !(await page.$('th[data-team-col][draggable="true"]')));
    await ctl("reset=1");
    await page.evaluate(() => localStorage.removeItem("npe.team_list_layout"));
  }

  // ── ⬆ Import（全站通用导入 preview ③-1，Annie 2026-10-29「批量导游同意推荐。动手」）：后端还没有，mock 照标准形状 ──
  {
    const path = require("path");
    await ctl("reset=1");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    await page.evaluate(() => {
      window.__blob = null;
      window.__download = null;
      const orig = URL.createObjectURL;
      URL.createObjectURL = (b) => {
        window.__blob = b;
        return orig(b);
      };
      HTMLAnchorElement.prototype.click = function () {
        window.__download = this.download;
      };
    });
    check("import: Super Admin has ⬆ Import next to Add person (not blue), block closed", await page.evaluate(() => {
      const b = [...document.querySelectorAll("header button")].find((x) => x.innerText.trim() === "⬆ Import");
      return !!b && getComputedStyle(b).backgroundColor !== "rgb(59, 130, 246)" && !document.querySelector("[data-bulk-import]");
    }));
    await click(page, "⬆ Import");
    await page.waitForSelector("[data-bulk-import]", { timeout: 10000 });
    check("import: title Import contact details, help says Username finds the person", await page.$eval("[data-bulk-import]", (b) => b.innerText.includes("Import contact details") && b.innerText.includes("Username finds the person; only Email and Mobile are changed")));
    await page.evaluate(() => [...document.querySelectorAll("[data-bulk-import] button")].find((b) => b.innerText.includes("Download template")).click());
    await waitFor(page, () => page.evaluate(() => !!window.__download));
    const tpl = await page.evaluate(async () => (await window.__blob.text()).replace(/^﻿/, ""));
    const lines = tpl.split("\r\n").filter(Boolean);
    check(
      "import template: Username,Name,Email,Mobile; everyone with an account (no pending invites, no mailbox); file team_contacts_template_*.csv",
      lines[0] === "Username,Name,Email,Mobile" && lines.length - 1 === 26 && lines.some((l) => l.startsWith("grace,Grace Liu,grace@example.com")) && !tpl.includes("__pending") && !tpl.includes("reservations@") &&
        /^team_contacts_template_\d{4}-\d{2}-\d{2}\.csv$/.test(await page.evaluate(() => window.__download)),
      JSON.stringify(lines.slice(0, 2)) + " " + lines.length,
    );
    let logStart = (await ctl("log=1")).length;
    await (await page.$("[data-bulk-import] input[type=file]")).uploadFile(path.join(__dirname, "team-import.csv"));
    await page.waitForSelector("[data-bulk-counts]", { timeout: 15000 }).catch(() => {});
    let calls = (await ctl("log=1")).slice(logStart).filter((l) => l.includes("/api/team/contacts/import/"));
    check("import preview: uploads the file to /api/team/contacts/import/preview only", calls.length === 1 && calls[0].startsWith("POST /api/team/contacts/import/preview"), JSON.stringify(calls.map((c) => c.slice(0, 50))));
    check("import preview: counts and column names (Username / Name / Email / Mobile)", await page.evaluate(() => {
      const t = document.querySelector("[data-bulk-counts]").textContent;
      const h = [...document.querySelectorAll("[data-bulk-import] thead th")].map((th) => th.textContent);
      return t.includes("Will update: 2") && t.includes("No change: 1") && t.includes("Errors: 7") && !t.includes("New:") && JSON.stringify(h) === JSON.stringify(["Import", "Username", "Name", "Email", "Mobile"]);
    }), await page.evaluate(() => [...document.querySelectorAll("[data-bulk-import] thead th")].map((th) => th.textContent).join("|")));
    // 后端 64（task/team-contacts-import 3953c04b）的原话，逐字。
    check("import preview: backend error wording shown verbatim in red (7 kinds)", await page.evaluate(() => {
      const es = [...document.querySelectorAll("[data-bulk-error]")].map((e) => e.textContent);
      return [
        "That email address is already used by Kevin Ho (@kevin).",
        "No one with username “sofya”. Did you mean sofia (Sofia Ruiz)? Fix it in the file and upload again.",
        "Phone number looks wrong. Use 10 digits, or + and the country code.",
        "Username is required.",
        "That email address is already used by Ben Staff (@ben) in row 3 of this file.",
        "Repeated above — skipped.",
        "Mobile comes from Human Resource — change it there.",
      ].every((m) => es.includes(m));
    }), await page.evaluate(() => JSON.stringify([...document.querySelectorAll("[data-bulk-error]")].map((e) => e.textContent))));
    check("import preview: changed cells old → new, blank cell left as is", await page.evaluate(() => {
      const ch = [...document.querySelectorAll("[data-bulk-changed]")].map((e) => e.textContent);
      return ch.includes("ben@example.com → ben.new@example.com") && ch.some((c) => c.includes("(702) 555-0142")) && document.querySelector("[data-bulk-import] table").textContent.includes("blank in file — left as is");
    }), await page.evaluate(() => JSON.stringify([...document.querySelectorAll("[data-bulk-changed]")].map((e) => e.textContent))));
    await ctl("importfail=1");
    await click(page, "Save 2 rows");
    await page.waitForFunction(() => document.querySelector("[data-bulk-import] [role=alert]")?.textContent.includes("Not saved"), { timeout: 10000 }).catch(() => {});
    check("import save fails: red Not saved — nothing was changed, preview stays", (await page.evaluate(() => {
      const a = document.querySelector("[data-bulk-import] [role=alert]");
      return !!a && a.textContent.startsWith("Not saved — nothing was changed.") && getComputedStyle(a).color === "rgb(179, 38, 30)";
    })) && !!(await page.$("[data-bulk-import] table")));
    await ctl("importfail=0&importconflict=1");
    await click(page, "Save 2 rows");
    await page.waitForFunction(() => document.querySelector("[data-bulk-import] [role=alert]")?.textContent.includes("Someone changed"), { timeout: 10000 }).catch(() => {});
    const conflictText = await page.evaluate(() => document.querySelector("[data-bulk-import] [role=alert]")?.textContent ?? "");
    check("import save 409: backend wording once in red, preview stays", conflictText === "Not saved — Someone changed an email address while this file was being saved. Nothing was saved — check the preview again." && !!(await page.$("[data-bulk-import] table")), conflictText);
    await ctl("importconflict=0");
    logStart = (await ctl("log=1")).length;
    await click(page, "Save 2 rows");
    await page.waitForFunction(() => document.querySelector("[data-bulk-import] [role=status]")?.textContent.includes("Saved"), { timeout: 10000 }).catch(() => {});
    await page.waitForFunction(() => document.body.innerText.includes("ben.new@example.com"), { timeout: 15000 }).catch(() => {});
    calls = (await ctl("log=1")).slice(logStart);
    const savedText = await page.evaluate(() => document.querySelector("[data-bulk-import] [role=status]")?.textContent ?? "");
    check(
      "import save: commit once; green Saved — 2 updated. 7 rows with errors were not saved.; list reloads with the new email",
      calls.filter((l) => l.startsWith("POST /api/team/contacts/import/commit")).length === 1 && savedText.includes("Saved — 2 updated. 7 rows with errors were not saved.") &&
        (await page.$eval("[data-bulk-import] [role=status]", (s) => getComputedStyle(s).color === "rgb(30, 107, 67)")) && ((await rowText(page, "@ben")) ?? "").includes("ben.new@example.com"),
      savedText,
    );
    // 日志：后端每人一条 action "import"，Team 日志面板写 Imported。
    await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Action Log")).click());
    await page.waitForFunction(() => [...document.querySelectorAll("[data-action-log] tbody tr")].some((r) => r.innerText.includes("Imported")), { timeout: 15000 }).catch(() => {});
    const impRow = await page.evaluate(() => [...document.querySelectorAll("[data-action-log] tbody tr")].find((r) => r.innerText.includes("ben"))?.innerText ?? "");
    check("import: Team Action Log shows action import as Imported (ben · Email old → new)", impRow.includes("Imported") && impRow.includes("Email") && impRow.includes("ben.new@example.com") && !impRow.includes("import "), impRow);
    await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Action Log")).click());
    await ctl("importbad=1");
    await (await page.$("[data-bulk-import] input[type=file]")).uploadFile(path.join(__dirname, "team-import.csv"));
    await page.waitForFunction(() => document.querySelector("[data-bulk-import]").textContent.includes("Missing column: Username."), { timeout: 10000 }).catch(() => {});
    check("import preview 400: backend wording in red, no table, no Save", await page.$eval("[data-bulk-import]", (b) => b.textContent.includes("Missing column: Username.") && !b.querySelector("table") && ![...b.querySelectorAll("button")].some((x) => x.innerText.startsWith("Save "))));
    await ctl("importbad=0");
    await page.evaluate(() => [...document.querySelectorAll("[data-bulk-import] button")].find((b) => b.innerText.includes("Close")).click());
    await waitFor(page, async () => !(await page.$("[data-bulk-import]")));
    check("import: Close folds the block", !(await page.$("[data-bulk-import]")));
    // admin：没有 ⬆ Import
    await ctl("reset=1&viewer=admin");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    check("import: admin has no ⬆ Import", !(await page.evaluate(() => [...document.querySelectorAll("button")].some((b) => b.innerText.trim() === "⬆ Import"))));
    await ctl("reset=1");
  }

  // ── G212 B5 / B6 / B7 + SA-2 / SA-6 + B3（后端 f4 没上线，mock g212=1；preview v3「a看不到 b不能 c不能 d不能」）──
  {
    const rowHas = async (who, s) => ((await rowText(page, who)) || "").includes(s);
    const pendingRows = () =>
      page.evaluate(() =>
        [...document.querySelectorAll("tbody tr")]
          .filter((tr) => tr.innerText.includes("Pending registration"))
          .map((tr) => ({ lock: tr.querySelector("[data-edit-block]")?.innerText.trim() || "", copy: tr.innerText.includes("Copy Link"), cancel: tr.innerText.includes("Cancel invite") })),
      );
    await ctl("reset=1&g212=1&viewer=admin");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "Daniel Park", 60000);
    let t = await text(page);
    check("G212 admin: list from /api/team/members — no Super Admin row (Qa), no mailbox row (Q9)", !t.includes("@annie") && !t.includes("Department mailbox"));
    check("G212 admin: driver account added from /api/users, keeps its keys (Reset password / ✏️ Name / Deactivate)", /Reset password[\s\S]*✏️ Name[\s\S]*Deactivate/.test((await rowText(page, "@zz.driver")) || ""), await rowText(page, "@zz.driver"));
    check("G212 admin: Access / Notification duties columns now shown (catalog + details readable)", /notification duties/i.test(t) && /\d+ modules/.test((await rowText(page, "@ben")) || ""), (await rowText(page, "@ben")) || "");
    const kevin = (await rowText(page, "@kevin")) || "";
    check("G212 admin: other admin row — only 🔒 + backend reason, no Edit / Deactivate / role menu",
      kevin.includes("🔒 Only a Super Admin can change another admin.") && !/\bEdit\b|Deactivate|Reset password/.test(kevin) &&
        !(await page.evaluate(() => [...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes("@kevin")).querySelector("select, [data-select-menu]"))), kevin);
    const self = (await rowText(page, "@grace")) || "";
    check("G212 admin: own row — no Edit (Qb), Reset password (greyed) + ✏️ Name (preview v3 ②), no lock text", !/\bEdit\b/.test(self) && self.includes("Reset password") && self.includes("✏️ Name") && !self.includes("🔒"), self);
    const ben = (await rowText(page, "@ben")) || "";
    check("G212 admin: staff row — Edit · Reset password · ✏️ Name · Deactivate", /Edit[\s\S]*Reset password[\s\S]*✏️ Name[\s\S]*Deactivate/.test(ben), ben);
    const opts = await page.evaluate(() => [...[...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes("@ben")).querySelectorAll("select, [data-select-menu]")].flatMap((x) => [...x.options]).map((o) => o.textContent.trim()));
    check("G212 admin: role menu only roles below admin (Qc: no Admin / Super Admin)", opts.length > 0 && !opts.includes("Admin") && !opts.includes("Super Admin") && opts.includes("Supervisor"), opts.join(","));
    const pend = await pendingRows();
    check("G212 admin: pending invites — normal ones keep Copy Link + Cancel invite; SA-6 admin invite and SA-2 out-of-range invite show 🔒 reason, no Copy Link, no Cancel",
      pend.filter((r) => !r.lock && r.copy && r.cancel).length === 2 &&
        pend.some((r) => r.lock === "🔒 Only a Super Admin can change another admin." && !r.copy && !r.cancel) &&
        pend.some((r) => r.lock === "🔒 Only a Super Admin can share this invite." && !r.copy && !r.cancel), JSON.stringify(pend));
    check("G212 admin: Action Log panel shown (Q6: admin can read /api/team/action-log)", (await text(page)).includes("Action Log") || (await page.$("[data-action-log]")) !== null);
    // Edit 框：Qd 灰掉、没有 Delete
    await click(page, "Edit", "@ben");
    await page.waitForSelector("[data-own-items-note]", { timeout: 15000 }).catch(() => {});
    await page.evaluate(() => {
      const d = document.querySelector('[role="dialog"]');
      const g = [...d.querySelectorAll("button[aria-expanded]")].find((b) => /^\s*▸?\s*Settings\b/.test(b.innerText));
      g?.click();
    });
    await sleep(300);
    const qd = await page.evaluate(() => {
      const d = document.querySelector('[role="dialog"]');
      const grp = [...d.querySelectorAll('[role="group"]')].find((g) => /schedule work window/i.test(g.getAttribute('aria-label') || ""));
      const locked = grp ? [...grp.querySelectorAll("button")].filter((b) => b.disabled && b.dataset.beyondOwn).map((b) => b.innerText.trim()) : null;
      const other = [...d.querySelectorAll('[role="group"]')].find((g) => /vehicles/i.test(g.getAttribute('aria-label') || ""));
      return {
        note: d.querySelector("[data-own-items-note]")?.innerText.trim(),
        locked,
        otherFree: other ? [...other.querySelectorAll("button")].every((b) => !b.disabled) : null,
        del: !!d.querySelector("[data-delete-person]"),
        labels: [...d.querySelectorAll('[role="group"]')].map((g) => g.getAttribute('aria-label')).join(" / "),
      };
    });
    check("G212 admin Edit (Qd): note + the item admin doesn't have (Settings: Schedule…) can't be turned on, items admin has stay free; no Delete (B8)",
      qd.note === "Greyed-out choices would give or take away permissions you don't have yourself. Only a Super Admin can change those." && Array.isArray(qd.locked) && qd.locked.length > 0 && qd.otherFree === true && !qd.del, JSON.stringify(qd));
    await click(page, "Cancel", "dialog").catch(() => page.keyboard.press("Escape"));
    await sleep(300);
    // 改角色：Supervisor（下一层）能改
    const roleLog = (await ctl("log=1")).length;
    await page.evaluate(() => {
      const s = [...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes("@ben")).querySelector("select, [data-select-menu]");
      return window.$sel(s, "supervisor");
    });
    await waitText(page, "Change Role");
    await click(page, "Change Role", "dialog");
    await waitFor(page, async () => (await ctl("log=1")).slice(roleLog).some((l) => l.startsWith("POST /api/users/7/role")));
    check("G212 admin: change Ben to Supervisor → POST role supervisor", (await ctl("log=1")).slice(roleLog).some((l) => l.startsWith("POST /api/users/7/role") && l.includes('"supervisor"')));
    // Add person：admin 也开完整的表（B6 以后），默认组里自己没有的项不带
    await waitNoText(page, "Change Role");
    const addLog = (await ctl("log=1")).length;
    await click(page, "+ Add person");
    await page.waitForSelector("[data-own-items-note]", { timeout: 15000 }).catch(() => {});
    check("G212 admin: + Add person opens the full form with the Qd note (not the basic invite)", !!(await page.$("[data-own-items-note]")) && !(await dialogText(page)).includes("Generate Invite Link"));
    await page.keyboard.press("Escape");
    await sleep(300);
    check("G212 admin: nothing written while just opening dialogs", (await ctl("log=1")).slice(addLog).every((l) => l.startsWith("GET ")));

    // Super Admin：Super Admin 行写原因 + ✏️ Name；Delete 409（B3）照显示 + Deactivate instead
    await ctl("reset=1&g212=1");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    t = await text(page);
    check("G212 SA: own row unchanged (Reset password), mailbox row still there, driver row added", await rowHas("@annie", "Reset password") && t.includes("Department mailbox") && t.includes("@zz.driver"));
    const kevinSa = (await rowText(page, "@kevin")) || "";
    check("G212 SA: other admins fully editable (Edit · Deactivate · role menu incl. Admin)", /Edit[\s\S]*Deactivate/.test(kevinSa) &&
      (await page.evaluate(() => [...[...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes("@kevin")).querySelectorAll("select, [data-select-menu]")].flatMap((x) => [...x.options]).map((o) => o.textContent.trim()).includes("Admin"))), kevinSa);
    check("G212 SA: all pending invites have Copy Link + Cancel invite", (await pendingRows()).every((r) => r.copy && r.cancel && !r.lock));
    await click(page, "Edit", "@zz.test");
    await page.waitForSelector("[data-delete-person]");
    check("G212 SA Edit: no Qd note (SA has everything)", !(await page.$("[data-own-items-note]")));
    await ctl("delfail=linked");
    await page.click("[data-delete-person]");
    await page.waitForSelector("[data-delete-person-confirm]");
    await click(page, "Yes", "dialog");
    await waitText(page, "is still linked to 3 task handovers");
    check("G212 B3: 409 sentence shown as is + Deactivate instead",
      (await dialogText(page)).includes("ZZ Test Staff is still linked to 3 task handovers and 12 Dispatch assignments, so the account cannot be deleted. Deactivate it instead, or reassign those first.") &&
        (await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] button')].some((b) => b.innerText.trim() === "Deactivate instead"))));
    await page.keyboard.press("Escape");
    await ctl("reset=1");
  }

  // ── 138 Payroll（V4 题 2 A）：名单带 role（G212）时只有 Admin / Super Admin 能给 ──
  {
    await ctl("reset=1&g212=1");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    const openPages = async () => {
      await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] button[aria-expanded]')].find((x) => x.innerText.includes("pages")).click());
      await page.waitForSelector('[role="group"][aria-label="Payroll access"]');
    };
    await click(page, "Edit", "@daniel");
    await page.waitForSelector('[role="group"][aria-label="Logs access"]');
    await openPages();
    check("Payroll row (supervisor): Read only / Read & edit disabled, Admin only tag + grey line", await page.evaluate(() => {
      const g = document.querySelector('[role="dialog"] [role="group"][aria-label="Payroll access"]');
      const b = [...g.querySelectorAll("button")];
      const d = document.querySelector('[role="dialog"]').innerText;
      return !b[0].disabled && b[1].disabled && b[2].disabled && !!document.querySelector('[role="dialog"] [data-admin-only="settings.payroll"]') && d.includes("Only Admin accounts can be given Payroll.");
    }));
    await page.evaluate(() => {
      const s = document.querySelector('[role="dialog"] :is(select,[data-select-menu])');
      return window.$sel(s, [...s.options].find((o) => o.text.startsWith("Annie")).value);
    });
    await click(page, "Copy", "dialog");
    await waitText(page, "Copied access for");
    check("copy from Super Admin into a supervisor: Payroll left out (15 of 16 pages, Payroll None)", (await dialogText(page)).includes("15 of 16 pages") && (await access(page, "Payroll")).on === "None", JSON.stringify(await access(page, "Payroll")));
    await page.keyboard.press("Escape");
    await waitNoText(page, "Copy access from");
    // 138 Payroll：Admin 账号三档都能选；Read only 只勾 view，Read & edit 两项都勾 ──
    await click(page, "Edit", "@grace");
    await page.waitForSelector('[role="group"][aria-label="Logs access"]');
    await openPages();
    check("Payroll row (admin): all three levels enabled, no Admin only line", await page.evaluate(() => {
      const g = document.querySelector('[role="dialog"] [role="group"][aria-label="Payroll access"]');
      return [...g.querySelectorAll("button")].every((b) => !b.disabled) && !document.querySelector('[role="dialog"] [data-admin-only="settings.payroll"]');
    }));
    await choose(page, "Payroll", "Read only");
    check("Payroll → Read only", (await access(page, "Payroll")).on === "Read only");
    await click(page, "Save", "dialog");
    await waitNoText(page, "Copy access from");
    let pb = await lastBody("PUT /api/team/members/2");
    check("PUT (Read only): settings.payroll.view only", pb?.items?.includes("settings.payroll.view") && !pb.items.includes("settings.payroll.edit"));
    await click(page, "Edit", "@grace");
    await page.waitForSelector('[role="group"][aria-label="Logs access"]');
    await openPages();
    check("Payroll reopens as Read only", (await access(page, "Payroll")).on === "Read only");
    // 刚存完重开：名单刷新会把弹窗的勾重读一次，等它落地再点（不等会被重读冲掉，跟 Payroll 无关）。
    await sleep(1500);
    await choose(page, "Payroll", "Read & edit");
    check("Payroll → Read & edit", (await access(page, "Payroll")).on === "Read & edit");
    await click(page, "Save", "dialog");
    await waitNoText(page, "Copy access from");
    pb = await lastBody("PUT /api/team/members/2");
    check("PUT (Read & edit): settings.payroll.view + settings.payroll.edit", pb?.items?.includes("settings.payroll.view") && pb.items.includes("settings.payroll.edit"), JSON.stringify(pb?.items?.filter((c) => c.startsWith("settings."))));

  }

  // ── 置顶 88（Annie 2026-11-05 选 A「按推荐，动手」）：待注册行也能 Edit；改了权限 / 账号类型 ⇒ 后端换新链接（G212 SA-8），
  //    那一行下面出灰字；点 Copy Link 或刷新页面后消失；How to use 加一句 ──
  {
    await ctl("reset=1&g212=1&acctype=1");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    const firstPending = `[...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes("Pending registration"))`;
    const editPending = () => page.evaluate(`(() => { const b = [...${firstPending}.querySelectorAll("button")].find((x) => x.innerText.trim() === "Edit"); if (!b) return false; b.click(); return true; })()`);
    const renewedRow = () => page.evaluate(`(() => { const r = document.querySelector("[data-invite-renewed]"); if (!r) return null; return { text: r.innerText.trim(), color: getComputedStyle(r.querySelector("td")).color, under: (r.previousElementSibling?.innerText || "").includes("Pending registration"), n: document.querySelectorAll("[data-invite-renewed]").length }; })()`);
    const grey = "The old invite link no longer works. Click Copy Link and send the new one.";
    const pendEdit = await page.evaluate(`[...document.querySelectorAll("tbody tr")].filter((r) => r.innerText.includes("Pending registration")).map((r) => { const bs = [...r.querySelectorAll("button")].map((b) => b.innerText.trim()); return bs.indexOf("Edit") >= 0 && bs.indexOf("Edit") < bs.findIndex((x) => x.includes("Copy Link")); })`);
    check("88: every pending invite row has Edit, left of Copy Link", pendEdit.length >= 2 && pendEdit.every(Boolean), JSON.stringify(pendEdit));
    check("88: How to use has the new sentence", (await page.$eval("details", (d) => d.textContent.replace(/\s+/g, " "))).includes("If you change the access or account type of someone who hasn't accepted their invite yet, their old invite link stops working right away. Click Copy Link and send them the new link."));
    check("88: no grey line before any change", (await renewedRow()) === null);
    // 只改职责（不算权限）：不换链接、不出灰字
    check("88: Edit opens on a pending row", await editPending());
    await page.waitForSelector('[role="group"][aria-label="Logs access"]', { timeout: 15000 });
    check("88: pending Edit has no Delete (row already has Cancel invite)", !(await page.$("[data-delete-person]")));
    const n0 = (await ctl("log=1")).length;
    await tick(page, "Accidents & emergencies");
    await click(page, "Save", "dialog");
    await waitNoText(page, "Copy access from");
    await sleep(800);
    check("88: duties-only change saves (PUT) but no grey line", (await ctl("log=1")).slice(n0).some((l) => /^PUT \/api\/team\/members\/\d+ /.test(l)) && (await renewedRow()) === null);
    // 改权限：出灰字
    await editPending();
    await page.waitForSelector('[role="group"][aria-label="Logs access"]', { timeout: 15000 });
    const logs = await access(page, "Logs");
    await choose(page, "Logs", logs.options.find((o) => o !== logs.on));
    await click(page, "Save", "dialog");
    await waitNoText(page, "Copy access from");
    await waitFor(page, async () => !!(await renewedRow()), 8000);
    const r1 = await renewedRow();
    check("88: access change on a pending invite ⇒ grey line right under that row, exact text, grey (#6b7280)", !!r1 && r1.n === 1 && r1.text === grey && r1.under && r1.color === "rgb(107, 114, 128)", JSON.stringify(r1));
    await page.evaluate(`[...${firstPending}.querySelectorAll("button")].find((x) => x.innerText.includes("Copy Link")).click()`);
    await sleep(500);
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    check("88: Copy Link copies the new link (token renewed) and the grey line goes away", /\/register\/tok-\d+-v1$/.test(clip) && (await renewedRow()) === null, clip);
    // 改账号类型（Change… 确认）：也出灰字；刷新页面后不留
    await editPending();
    await page.waitForSelector('[role="group"][aria-label="Logs access"]', { timeout: 15000 });
    await click(page, "Change…", "dialog");
    await waitText(page, "to External partner?");
    await confirmChange();
    await waitNoText(page, "to External partner?");
    await sleep(300);
    await page.click('[role="dialog"] button[aria-label="Close"]');
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 8000 });
    await waitFor(page, async () => !!(await renewedRow()), 8000);
    check("88: account type change on a pending invite ⇒ grey line", (await renewedRow())?.text === grey, JSON.stringify(await renewedRow()));
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    check("88: after reload the grey line is gone", (await renewedRow()) === null);
    // 已注册的人改权限：不出灰字
    await click(page, "Edit", "@ben");
    await page.waitForSelector('[role="group"][aria-label="Logs access"]');
    const bl = await access(page, "Logs");
    await choose(page, "Logs", bl.options.find((o) => o !== bl.on));
    await click(page, "Save", "dialog");
    await waitNoText(page, "Copy access from");
    await sleep(800);
    check("88: registered account access change ⇒ no grey line", (await renewedRow()) === null);
    await ctl("reset=1");
  }

  // ── G397 多重身份（Annie 2026-11-30「1.2动手」，preview v1；后端 7e 契约 team-field-roles-2026-11-30.md；mock g397=1）──
  {
    const HR_SEL = "[data-also-dialog] button[data-select-menu]";
    const tags = (who) => page.evaluate((who) => {
      const tr = [...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes(who));
      return tr ? [...tr.querySelectorAll("[data-field-tag]")].map((x) => x.innerText.trim()) : null;
    }, who);
    const hasLink = (who) => page.evaluate((who) => !![...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes(who))?.querySelector("[data-also-link]"), who);
    const openAlso = async (who) => {
      await page.evaluate((who) => [...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes(who)).querySelector("[data-also-link]").click(), who);
      await page.waitForSelector("[data-also-dialog]", { timeout: 8000 });
      await page.waitForFunction(() => !document.querySelector("[data-also-dialog]").innerText.includes("Loading HR records"), { timeout: 8000 });
    };
    const boxes = () => page.evaluate(() => [...document.querySelectorAll("[data-also-tick]")].map((b) => ({ k: b.dataset.alsoTick, on: b.checked, dis: b.disabled })));
    const putBodies = async () => (await ctl("log=1")).filter((l) => l.startsWith("PUT ") && l.includes("/field-roles"));

    // 旧后端（没 field_roles）：没有小标、没有链接
    await ctl("reset=1&g212=1");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    check("G397 old backend: no + tags, no Also works as… link", (await page.$$("[data-field-tag], [data-also-link]")).length === 0);

    await ctl("reset=1&g212=1&g397=1");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "David H", 60000);
    check("G397 list: Grace (admin, HR guide) shows + Guide tag", JSON.stringify(await tags("@grace")) === '["+ Guide"]', JSON.stringify(await tags("@grace")));
    check("G397 list: David H (admin, no HR link) has link, no tags", (await hasLink("@David_H")) && (await tags("@David_H")).length === 0);
    check("G397 list: Super Admin row (self) also has the link (not tied to can_edit)", await hasLink("@annie"));
    check("G397 list: driver account / pending invites: no link, no tags",
      !(await hasLink("@zz.driver")) && (await tags("@zz.driver")).length === 0 &&
        (await page.evaluate(() => [...document.querySelectorAll("tbody tr")].filter((r) => r.innerText.includes("Pending registration")).every((r) => !r.querySelector("[data-also-link], [data-field-tag]")))));
    check("G397 How to use (SA) has the Also works as paragraph (English, preview text)", await page.evaluate(() => (document.querySelector("[data-howto-also]")?.textContent || "").replace(/\s+/g, " ").includes("Also works as: some office staff also drive or guide. Click Also works as… under their role, pick their HR record, tick Driver and/or Guide, then click Save.")));

    // David H：没连档案 ⇒ 勾灰 + 提示；下拉 = 没连账号的 + 已连他的（不含连着别人的）
    await openAlso("@David_H");
    let dt = await dialogText(page);
    check("G397 dialog: title + office role line", dt.includes("Also works as — David H") && dt.includes("Admin · keeps this office role"), dt);
    check("G397 dialog: no HR record ⇒ ticks disabled + 'Pick their HR record first.'", (await boxes()).every((b) => b.dis && !b.on) && dt.includes("Pick their HR record first."));
    const opts = await page.evaluate((s) => document.querySelector(s).options.map((o) => o.label), HR_SEL);
    check("G397 dialog: HR options = Choose… + unlinked records only", JSON.stringify(opts) === JSON.stringify(["Choose an HR record…", "David H — Driver + Guide", "Spare Person"]), JSON.stringify(opts));
    check("G397 dialog: Save disabled until something changes", await page.$eval("[data-also-save]", (b) => b.disabled));
    await pickSel(page, HR_SEL, "54");
    await sleep(200);
    check("G397 dialog: after picking a record the ticks are enabled", (await boxes()).every((b) => !b.dis));
    await page.click('[data-also-tick="driver"]');
    // 关框有改动 ⇒ 先问
    await page.click("[data-also-dialog] button[aria-label='Close']");
    await page.waitForSelector("[data-also-ask]", { timeout: 4000 }).catch(() => {});
    check("G397 dialog: close with changes ⇒ 'Discard your changes?' (no PUT yet)", ((await page.$eval("[data-also-ask]", (x) => x.innerText).catch(() => "")) || "").includes("Discard your changes?") && (await putBodies()).length === 0);
    await click(page, "Keep editing", "dialog");
    await click(page, "Save", "dialog");
    await page.waitForSelector("[data-also-saved]", { timeout: 8000 }).catch(() => {});
    const savedColor = await page.$eval("[data-also-saved]", (x) => getComputedStyle(x).color).catch(() => "");
    const pb = await putBodies();
    check("G397 save: PUT /api/team/members/77/field-roles {hr_profile_id:54, driver:true, guide:false}", pb.length === 1 && pb[0] === 'PUT /api/team/members/77/field-roles {"hr_profile_id":54,"driver":true,"guide":false}', JSON.stringify(pb));
    check("G397 save: green Saved, dialog stays open", savedColor === "rgb(21, 128, 61)" && !!(await page.$("[data-also-dialog]")), savedColor);
    check("G397 save: row tag updates to + Driver without reload", JSON.stringify(await tags("@David_H")) === '["+ Driver"]', JSON.stringify(await tags("@David_H")));
    // 两个都取消 ⇒ 黄框；Discard 关框不存
    await page.click('[data-also-tick="driver"]');
    await sleep(150);
    check("G397 dialog: neither ticked ⇒ yellow note about clearing Position", ((await page.$eval("[data-also-clearing]", (x) => x.innerText).catch(() => "")) || "").includes("With neither ticked, saving clears the Position on this HR record and unlinks it."));
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-also-ask]", { timeout: 4000 });
    await page.click("[data-also-discard]");
    await page.waitForFunction(() => !document.querySelector("[data-also-dialog]"), { timeout: 4000 });
    check("G397 dialog: Discard closes without saving", (await putBodies()).length === 1 && JSON.stringify(await tags("@David_H")) === '["+ Driver"]');

    // 400 原句红字
    await openAlso("@grace");
    check("G397 dialog: linked person ⇒ their record preselected, Guide ticked", (await page.$eval(HR_SEL, (b) => b.dataset.value)) === "58" && JSON.stringify(await boxes()) === JSON.stringify([{ k: "driver", on: false, dis: false }, { k: "guide", on: true, dis: false }]));
    await ctl("frfail=1");
    await page.click('[data-also-tick="driver"]');
    await click(page, "Save", "dialog");
    await page.waitForSelector("[data-also-error]", { timeout: 8000 }).catch(() => {});
    const errEl = await page.$eval("[data-also-error]", (x) => ({ t: x.innerText, c: getComputedStyle(x).color })).catch(() => null);
    check("G397 save 400: backend sentence in red, as is", !!errEl && errEl.t === 'That HR record is already linked to another login account ("jlee2"). Unlink it there first.' && errEl.c === "rgb(185, 28, 28)", JSON.stringify(errEl));
    check("G397 save 400: tag unchanged", JSON.stringify(await tags("@grace")) === '["+ Guide"]');
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-also-ask]", { timeout: 4000 }).catch(() => {});
    await page.click("[data-also-discard]").catch(() => {});
    await page.waitForFunction(() => !document.querySelector("[data-also-dialog]"), { timeout: 4000 });

    // 停用的账号勾选 ⇒ 7e 原句（不靠 frfail，走 mock 的真分支）
    await openAlso("@uma");
    await pickSel(page, HR_SEL, "56");
    await page.click('[data-also-tick="driver"]');
    await click(page, "Save", "dialog");
    await page.waitForSelector("[data-also-error]", { timeout: 8000 }).catch(() => {});
    check("G397 save 400 (disabled account): 7e sentence shown as is", (await page.$eval("[data-also-error]", (x) => x.innerText).catch(() => "")) === "This login account is disabled. Re-enable it first.");
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-also-ask]", { timeout: 4000 }).catch(() => {});
    await page.click("[data-also-discard]").catch(() => {});
    await page.waitForFunction(() => !document.querySelector("[data-also-dialog]"), { timeout: 4000 });

    // Super Admin 给自己设 ⇒ 刷新后侧栏底部出 Guide page
    check("G397 sidebar: no field pages yet ⇒ nothing extra", (await page.$$("[data-field-page]")).length === 0);
    await openAlso("@annie");
    await pickSel(page, HR_SEL, "56");
    await page.click('[data-also-tick="guide"]');
    await click(page, "Save", "dialog");
    await page.waitForSelector("[data-also-saved]", { timeout: 8000 }).catch(() => {});
    check("G397 SA row: can open and save (PUT 200), tag + Guide", JSON.stringify(await tags("@annie")) === '["+ Guide"]', JSON.stringify(await tags("@annie")));
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitText(page, "Grace Liu", 60000);
    // 侧栏默认收着：点开（名字卡、Sign out 也只在打开的侧栏里）。
    await sleep(500);
    await page.evaluate(() => document.querySelector('nav[aria-label="Main"] button[aria-label="Open menu"]')?.click());
    await page.waitForSelector("[data-field-page]", { timeout: 8000 }).catch(() => {});
    const fp = await page.$$eval("[data-field-page]", (as) => as.map((a) => ({ k: a.dataset.fieldPage, href: a.getAttribute("href"), t: a.innerText.trim(), target: a.getAttribute("target") })));
    check("G397 sidebar: Guide page › under the name card, same tab, href /guide", fp.length >= 1 && fp.every((x) => x.href === "/guide" && x.t.includes("Guide page ›") && !x.target), JSON.stringify(fp));
    check("G397 sidebar: link sits between the name card and Sign out", await page.evaluate(() => {
      const a = document.querySelector("[data-field-page]");
      const so = a && [...a.parentElement.querySelectorAll("a")].find((x) => x.getAttribute("href") === "/auth/logout");
      return !!so && !!(a.compareDocumentPosition(so) & Node.DOCUMENT_POSITION_FOLLOWING);
    }));

    // admin：只看小标，没有链接；自己连着 guide ⇒ 侧栏 Guide page
    await ctl("viewer=admin");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "David H", 60000);
    await sleep(500);
    await page.evaluate(() => document.querySelector('nav[aria-label="Main"] button[aria-label="Open menu"]')?.click());
    await page.waitForSelector("[data-field-page]", { timeout: 8000 }).catch(() => {});
    check("G397 admin: tags shown, no Also works as… link anywhere", JSON.stringify(await tags("@David_H")) === '["+ Driver"]' && (await page.$$("[data-also-link]")).length === 0);
    check("G397 admin: own field page (Guide) in sidebar", await page.$$eval("[data-field-page]", (as) => as.length >= 1 && as.every((a) => a.getAttribute("href") === "/guide")));
    await ctl("reset=1");
  }

  // ── G435 Edit contact（preview v2 第 1 节，Annie 2026-12-11「动手」；后端 30a67e18；mock g435=1）──
  {
    const OWNER_ONLY = "Only the account owner can change a Super Admin's email or mobile.";
    const rowHas = (who, sel) => page.evaluate((who, sel) => !![...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes(who))?.querySelector(sel), who, sel);
    const openContact = async (who) => {
      await page.evaluate((who) => [...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes(who)).querySelector("[data-edit-contact]").click(), who);
      await page.waitForSelector("[data-edit-contact-dialog] input[type=email]", { timeout: 8000 });
    };
    // type=email 的格子三击选不中原文：用原生 setter + input 事件（React 认得）。
    const setEmail = (v) => page.evaluate((v) => {
      const el = document.querySelector("[data-edit-contact-dialog] input[type=email]");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, v);
    await ctl("reset=1&g212=1&g435=1");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "Leon Chen", 60000);
    check("G435 owner: Edit contact on Leon's and her own Super Admin row", (await rowHas("Leon Chen", "[data-edit-contact]")) && (await rowHas("@annie", "[data-edit-contact]")));
    check("G435 owner: normal rows keep Edit, no Edit contact", (await rowHas("Grace Liu", "button")) && !(await rowHas("Grace Liu", "[data-edit-contact]")) && (await page.evaluate(() => [...[...document.querySelectorAll("tbody tr")].find((r) => r.innerText.includes("Grace Liu")).querySelectorAll("button")].some((b) => b.innerText.trim() === "Edit"))));
    check("G435 How to use (Super Admin): Edit contact line", await page.evaluate(() => document.querySelector("[data-howto-edit-contact]")?.textContent.replace(/\s+/g, " ").trim() === "A Super Admin's email and mobile can be changed only by the account owner: click Edit contact on their row."));
    check("G435 How to use: Deactivate item adds the Staff Schedule sentence", await page.evaluate(() => (document.querySelector("[data-howto-deactivate-schedule]")?.textContent || "").replace(/\s+/g, " ").trim() === "If they are on the Staff Schedule, their shifts from today on in weeks that are not published yet are removed; shifts in published weeks stay, marked “Deactivated — reassign this shift”, for you to give to someone else."));
    await openContact("Leon Chen");
    check("G435 box: title Edit contact — Leon Chen, current email loaded, Save grey until changed", await page.evaluate(() => {
      const d = document.querySelector("[data-edit-contact-dialog]");
      return d.querySelector("h2").innerText === "Edit contact — Leon Chen" && d.querySelector("input[type=email]").value === "leon@zztest.example" && d.querySelector("[data-edit-contact-save]").disabled && !d.innerText.includes("Access");
    }));
    await setEmail("leon.new@zztest.example");
    await page.click("[data-edit-contact-save]");
    await page.waitForFunction(() => !document.querySelector("[data-edit-contact-dialog]"), { timeout: 8000 }).catch(() => {});
    check("G435 Save: box closes, notice, row shows the new email", !(await page.$("[data-edit-contact-dialog]")) && (await waitText(page, "Leon Chen's contact was saved.", 8000).then(() => true, () => false)) && (await waitText(page, "leon.new@zztest.example", 8000).then(() => true, () => false)));
    await ctl("g435stale=1");
    await openContact("Leon Chen");
    await setEmail("leon.again@zztest.example");
    await page.click("[data-edit-contact-save]");
    await page.waitForSelector("[data-edit-contact-error]", { timeout: 8000 }).catch(() => {});
    check("G435 403: backend sentence as-is in red, box stays open", await page.evaluate((s) => {
      const e = document.querySelector("[data-edit-contact-error]");
      return !!e && e.innerText.trim() === s && getComputedStyle(e).color === "rgb(185, 28, 28)" && !!document.querySelector("[data-edit-contact-dialog]");
    }, OWNER_ONLY));
    await page.evaluate(() => [...document.querySelectorAll("[data-edit-contact-dialog] button")].find((b) => b.innerText.trim() === "Cancel").click());
    check("G435 Cancel with changes: asks Discard your changes?", await waitText(page, "Discard your changes?", 5000).then(() => true, () => false));
    await page.click("[data-edit-contact-discard]");
    check("G435 Discard closes the box", await page.waitForFunction(() => !document.querySelector("[data-edit-contact-dialog]"), { timeout: 5000 }).then(() => true, () => false));
    await ctl("g435owner=0&g435stale=0");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "Leon Chen", 60000);
    check("G435 not the owner: no Edit contact on any row", (await page.$$("[data-edit-contact]")).length === 0);
    await ctl("reset=1");
  }

  // ── Stay signed in（Annie 2026-12-22「同意，动手」，preview 79GY1sdGPL5wNXLZzu3FoL；后端 c9 形状，mock stay=1）──
  {
    const STAY_400 = "Stay signed in is only for office accounts (Staff, Supervisor, Admin, Super Admin).";
    const stayPuts = async (id) => (await ctl("log=1")).filter((l) => l.startsWith("PUT /api/team/members/" + id + "/stay-signed-in")).length;
    const rowHasStay = (name) => page.evaluate((name) => !![...document.querySelectorAll("tr")].find((tr) => tr.innerText.includes(name))?.querySelector("[data-stay-signed-in]"), name);
    const dialogGone = () => page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 10000 }).catch(() => {});
    const switchState = () => page.$eval("[data-stay-switch]", (b) => b.getAttribute("aria-checked")).catch(() => null);
    await ctl("reset=1&g212=1&acctype=1&stay=1&stayon=grace");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "Kevin Ho", 60000);
    check("stay: Super Admin list — Grace Liu shows Stays signed in under Status, Kevin Ho does not",
      (await rowHasStay("Grace Liu")) && !(await rowHasStay("Kevin Ho")) && (await rowText(page, "Grace Liu")).includes("Stays signed in"));
    check("stay: How to use has the Stay signed in line (Super Admin)", await page.evaluate(() => (document.querySelector("[data-howto-stay]")?.textContent ?? "").replace(/\s+/g, " ").includes("After they sign in once more, they stay signed in on that browser for up to 400 days")));
    await click(page, "Edit", "Ben Staff");
    await page.waitForSelector("[data-stay-switch]", { timeout: 10000 }).catch(() => {});
    let d = await dialogText(page);
    check("stay: Edit (staff, Super Admin) has the Stay signed in section, off, with the preview text",
      (await switchState()) === "false" && d.includes("Super Admin only") &&
      d.includes("On: after they sign in once more, they stay signed in on that browser for up to 400 days, until they sign out.") &&
      d.includes("Off (default): signed out 9 hours after signing in, like everyone else.") && !d.includes("Not saved yet"), d.slice(0, 500));
    check("stay: section sits right after Contact", d.indexOf("Stay signed in") > d.indexOf("Contact") && d.indexOf("Stay signed in") < d.indexOf("Copy access from"));
    await page.click("[data-stay-switch]");
    d = await dialogText(page);
    check("stay: flipping only marks it — Not saved yet. Press Save., footer says stays signed in, nothing sent",
      d.includes("Not saved yet. Press Save.") && d.includes("· stays signed in") && (await stayPuts(7)) === 0);
    await click(page, "Save", "dialog");
    await dialogGone();
    check("stay: Save sends PUT …/7/stay-signed-in {on: true} once", (await stayPuts(7)) === 1 && (await lastBody("PUT /api/team/members/7/stay-signed-in"))?.on === true);
    const okLine = "Saved. Ben Staff stays signed in after signing in once more.";
    check("stay: green line above the list", (await waitText(page, okLine, 8000).then(() => true, () => false)) &&
      (await page.evaluate((t) => { const e = [...document.querySelectorAll("[role=status]")].find((x) => x.innerText.trim() === t); return !!e && getComputedStyle(e).color === "rgb(74, 222, 128)"; }, okLine)));
    await page.waitForFunction(() => !![...document.querySelectorAll("tr")].find((tr) => tr.innerText.includes("Ben Staff"))?.querySelector("[data-stay-signed-in]"), { timeout: 8000 }).catch(() => {});
    check("stay: Ben Staff row now shows Stays signed in", await rowHasStay("Ben Staff"));
    await click(page, "Edit", "Ben Staff");
    await page.waitForSelector("[data-stay-switch]", { timeout: 10000 }).catch(() => {});
    check("stay: reopened — switch on, title line says Stays signed in",
      (await switchState()) === "true" && (await dialogText(page)).includes("Can sign in · Stays signed in"));
    await click(page, "Save", "dialog");
    await dialogGone();
    check("stay: Save without touching the switch sends no stay PUT", (await stayPuts(7)) === 1);
    // 关掉：绿字另一句
    await click(page, "Edit", "Ben Staff");
    await page.waitForSelector("[data-stay-switch]", { timeout: 10000 }).catch(() => {});
    await page.click("[data-stay-switch]");
    await click(page, "Save", "dialog");
    await dialogGone();
    check("stay: turning off sends {on: false}; green says signed out 9 hours after signing in again",
      (await lastBody("PUT /api/team/members/7/stay-signed-in"))?.on === false &&
      (await waitText(page, "Saved. Ben Staff is signed out 9 hours after signing in again.", 8000).then(() => true, () => false)));
    // 失败：红字原话，框不关
    await click(page, "Edit", "Grace Liu");
    await page.waitForSelector("[data-stay-switch]", { timeout: 10000 }).catch(() => {});
    await page.click("[data-stay-switch]");
    await ctl("stayfail=1");
    await click(page, "Save", "dialog");
    await waitText(page, STAY_400, 8000).catch(() => {});
    check("stay: 400 — backend sentence in red, dialog stays, switch keeps the new position",
      (await dialogText(page)).includes(STAY_400) && (await switchState()) === "false");
    await click(page, "Cancel", "dialog").catch(() => {});
    await dialogGone();
    // 外部账号不出
    await click(page, "Edit", "CCL Transportation");
    await waitText(page, "Account type:", 10000).catch(() => {});
    check("stay: External partner account — no Stay signed in switch", !(await page.$("[data-stay-switch]")) && !(await dialogText(page)).includes("Stay signed in"));
    await click(page, "Cancel", "dialog").catch(() => {});
    await dialogGone();
    // admin：整块不出、列表灰字不出、How to use 那条不出
    await ctl("viewer=admin");
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await waitText(page, "Ben Staff", 60000);
    check("stay: admin — no Stays signed in in the list, no How to use line", (await page.$$("[data-stay-signed-in]")).length === 0 && !(await page.$("[data-howto-stay]")));
    await click(page, "Edit", "Ben Staff").catch(() => {});
    await waitText(page, "Contact", 10000).catch(() => {});
    check("stay: admin Edit — no Stay signed in switch", !!(await page.$('[role="dialog"]')) && !(await page.$("[data-stay-switch]")));
    await click(page, "Cancel", "dialog").catch(() => {});
    await ctl("reset=1");
  }

  // ── Guide 账号（G484，2026-12-28）：HR 里的导游开账号；名单读不到（后端没到）就没有 Guide 这一类 ──
  {
    const openAdd = async () => {
      await page.goto(PAGE, { waitUntil: "domcontentloaded" });
      await waitText(page, "Ben Staff", 60000);
      await click(page, "+ Add person").catch(() => click(page, "Add person"));
      await waitText(page, "Account type", 10000);
      await sleep(600);
    };
    const types = () => page.$$eval('[role="dialog"] label', (ls) => ls.filter((l) => l.querySelector('input[type="radio"]')).map((l) => l.innerText.trim()));
    const pickGuide = () => page.evaluate(() => [...document.querySelectorAll('[role="dialog"] label')].find((l) => l.innerText.trim() === "Guide").click());
    await ctl("reset=1&g212=1&acctype=1");
    await openAdd();
    const old = await types();
    check("guide: server without it (404) — no Guide type, the others as before", !old.includes("Guide") && old.includes("Staff"), old.join());
    await ctl("reset=1&g212=1&acctype=1&guide=1");
    await openAdd();
    check("guide: Guide type is there", (await types()).includes("Guide"));
    await pickGuide();
    await sleep(300);
    const t = await dialogText(page);
    check("guide: no access, duties, contact, home page or invite link", !/Copy access|Duties|Home page|Contact|invite link/i.test(t), t);
    await click(page, "Create account", "dialog");
    await sleep(300);
    check("guide: HR record is required", (await dialogText(page)).includes("Choose the guide's HR record."));
    await page.click('[role="dialog"] [aria-label="HR record"]');
    await sleep(300);
    await page.evaluate(() => [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.includes("Gia Moss")).click());
    const inputs = await page.$$('[role="dialog"] input[type="text"]');
    await inputs[0].type("zz.test.guide");
    await inputs[1].type("abc");
    await click(page, "Create account", "dialog");
    await waitText(page, "Password must be at least 6 characters.", 8000).catch(() => {});
    check("guide: refused by the server — the reason shows, the form stays", (await dialogText(page)).includes("Password must be at least 6 characters.") && !(await page.$("[data-guide-created]")));
    await inputs[1].type("123");
    await click(page, "Create account", "dialog");
    await page.waitForSelector("[data-guide-created]", { timeout: 10000 }).catch(() => {});
    const done = await page.$eval("[data-guide-created]", (e) => e.innerText.replace(/\s+/g, " ")).catch(() => "");
    check("guide: shows the username and temporary password once", done.startsWith("Account created for Gia Moss. Username: zz.test.guide Temporary password: abc123"), done);
    const sent = (await ctl("log=1")).map((e) => (typeof e === "string" ? e : JSON.stringify(e))).filter((e) => e.includes("hr_profile_id")).pop() || "";
    check("guide: request has the HR record, no items / duties / team_ids / home_path", /41/.test(sent) && !/items|duties|team_ids|home_path/.test(sent), sent);
    await click(page, "Done", "dialog");
    await waitText(page, "zz.test.guide", 10000).catch(() => {});
    const inList = await page.evaluate(() => {
      const r = [...document.querySelectorAll("tr")].find((x) => x.innerText.includes("zz.test.guide"));
      return !!r && [...r.querySelectorAll("button")].some((b) => b.innerText.trim() === "Reset password" && !b.disabled);
    });
    check("guide: on the Team list, Reset password can be used", inList);
    await ctl("reset=1");
  }

  check("no page errors", consoleErrors.length === 0, consoleErrors.join(" | "));
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : "\nALL PASS");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
