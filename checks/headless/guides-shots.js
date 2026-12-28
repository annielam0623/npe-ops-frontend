// G484 preview 截图 + 检查：7 Days › Guides（fc-mock）和 Team 页 Guide 账号（tp-mock）。
// 用法（自己起 next dev，API_PROXY_TARGET 指向 MOCK_PORT）：
//   APP_URL=http://localhost:3598 MOCK_PORT=8959 CHROME_PROFILE_DIR=<目录> SHOT_DIR=<目录> node guides-shots.js
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer-core");

const APP = process.env.APP_URL || "http://localhost:3198";
const PORT = Number(process.env.MOCK_PORT) || 8799;
const MOCK = `http://localhost:${PORT}`;
const OUT = process.env.SHOT_DIR || path.join(__dirname, "logs", "guides-shots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
  results.push(!!ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  → ${detail}`}`);
};

async function startMock(file) {
  const child = spawn(process.execPath, [path.join(__dirname, file)], { cwd: __dirname, stdio: "ignore", env: { ...process.env, MOCK_PORT: String(PORT) } });
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(`${MOCK}/__log`);
      return child;
    } catch {
      await sleep(100);
    }
  }
  throw new Error(`${file} did not start`);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
    userDataDir: process.env.CHROME_PROFILE_DIR || path.join(__dirname, "chrome-profile"),
    args: ["--hide-scrollbars"],
  });
  let mock;
  let page;
  const errors = [];
  let dialogs = [];
  let accept = true;
  const open = async (width, url, phone = false) => {
    if (page) {
      accept = true;
      await page.close();
    }
    page = await browser.newPage();
    // 模拟数据的「今天」是 2026-12-28（洛杉矶）：浏览器的时钟也定在那天。
    await page.evaluateOnNewDocument(() => {
      const base = Date.parse("2026-12-28T20:00:00Z") - Date.now();
      const Real = Date;
      // eslint-disable-next-line no-global-assign
      Date = class extends Real {
        constructor(...a) {
          if (a.length) super(...a);
          else super(Real.now() + base);
        }
        static now() {
          return Real.now() + base;
        }
      };
    });
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("dialog", (d) => {
      dialogs.push(d.message());
      void (accept ? d.accept() : d.dismiss());
    });
    await page.setViewport({ width, height: 900, deviceScaleFactor: phone ? 2 : 1.5, isMobile: phone, hasTouch: phone });
    await page.goto(APP + url, { waitUntil: "networkidle2", timeout: 120000 });
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  };
  const click = async (sel, text) => {
    const h = await page.evaluateHandle(
      (s, t) => [...document.querySelectorAll(s)].find((e) => e.offsetParent !== null && (!t || e.textContent.trim().startsWith(t))),
      sel,
      text ?? null,
    );
    const el = h.asElement();
    if (!el) throw new Error(`nothing to click: ${sel} ${text ?? ""}`);
    await el.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await el.click();
    await sleep(250);
  };
  /** 截一块；不给选择器 = 整页。 */
  const shot = async (name, sel, pad = 0) => {
    await page.mouse.move(2, 2);
    await sleep(350);
    const file = path.join(OUT, `${name}.png`);
    if (!sel) {
      // 视窗拉到整页高再拍：Save 条贴在底，不会盖在表中间。
      const v = page.viewport();
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewport({ ...v, height });
      await sleep(400);
      await page.screenshot({ path: file });
      await page.setViewport(v);
      await sleep(200);
    }
    else {
      const el = await page.$(sel);
      if (!pad) await el.screenshot({ path: file });
      else {
        const b = await el.evaluate((e) => {
          const r = e.getBoundingClientRect();
          return { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height };
        });
        await page.screenshot({ path: file, captureBeyondViewport: true, clip: { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), width: b.w + pad * 2, height: b.h + pad * 2 } });
      }
    }
    console.log(`shot  ${file}`);
  };
  const openGuides = async (width, phone) => {
    await open(width, "/forecast", phone);
    await page.waitForSelector('[data-forecast-tab="guides"]');
    await click('[data-forecast-tab="guides"]');
    await page.waitForSelector("[data-roster-day]");
  };
  const row = (date, tour) => `[data-roster-day="${date}"] [data-roster-row="${tour}"]`;
  const stateOf = (date, tour) => page.$eval(row(date, tour), (e) => e.dataset.state).catch(() => null);
  const text = (sel) => page.$eval(sel, (e) => e.innerText.replace(/\s+/g, " ").trim()).catch(() => "");
  const noSideScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const log = async () => (await fetch(`${MOCK}/__log`)).json();

  try {
    mock = await startMock("fc-mock.js");

    // ── 电脑：排导游表 ──
    await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify({ tickets: true }) });
    await openGuides(1440);
    check("7 days in the week", (await page.$$("[data-roster-day]")).length === 7);
    check("Antelope 61 guests, 1 of 2 guides = pink", (await stateOf("2026-12-29", "Antelope Canyon")) === "short");
    check("West Rim 2 buses, 2 guides = orange", (await stateOf("2026-12-29", "West Rim")) === "multi_bus");
    check("Private: — and not pink", (await stateOf("2026-12-30", "Private")) === "ok" && (await text(row("2026-12-30", "Private"))).includes("8 —"));
    check("Closed with the reason", (await text(row("2026-12-30", "Hoover"))).includes("Closed Dam road closed"));
    check("no guests: text", (await text(row("2026-12-29", "South Rim"))).includes("No tour / no guests"));
    check("Multi-day without guests but with a guide is grey", (await stateOf("2026-12-30", "Multi-day")) === "no_guests");
    check("OFF mark on a planned guide", (await text(`${row("2026-12-30", "Antelope Canyon")} [data-off]`)) === "OFF");
    check("CCL day: no + guide, notes can be edited", (await page.$$('[data-roster-day="2026-12-28"] [data-add-guide]')).length === 0 && (await page.$$('[data-roster-day="2026-12-28"] [data-note]')).length > 0);
    check("past day: nothing to click", (await page.$$('[data-roster-day="2026-12-27"] button')).length === 0);
    check("not matched name", (await text(`${row("2026-12-28", "South Rim")} [data-not-matched]`)) === "Not matched");
    check("1440: page does not scroll sideways", await noSideScroll());
    await shot("01-roster-1440");
    for (const d of ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]) await shot(`day-${d}`, `[data-roster-day="${d}"]`);
    await shot("row-private", row("2026-12-30", "Private"));
    await shot("row-multiday", row("2026-12-30", "Multi-day"));
    await shot("row-four-guides", row("2026-12-31", "Antelope Canyon"));
    await shot("row-pink", row("2026-12-29", "Antelope Canyon"));
    await shot("row-orange", row("2026-12-29", "West Rim"));

    // 选导游
    await click(`${row("2026-12-30", "West Rim")} [data-add-guide]`);
    const groups = await page.$$eval("[data-guide-option]", (a) => a.map((e) => e.dataset.guideOption));
    check("picker order: available, not answered, OFF", groups.join() === [...groups].sort((a, b) => ["available", "none", "off"].indexOf(a) - ["available", "none", "off"].indexOf(b)).join() && new Set(groups).size === 3, groups.join());
    await shot("02-picker", '[role="dialog"]', 16);
    await click('[data-guide-option="off"]', "Lena Park");
    check("OFF asks first", (await text("[data-off-ask]")) === "Lena Park is OFF on Dec 30. Assign anyway?", await text("[data-off-ask]"));
    await shot("03-off-ask", '[role="dialog"]', 16);
    await click('[role="dialog"] button', "Assign anyway");
    await click(`${row("2026-12-30", "West Rim")} [data-add-guide]`);
    await click('[data-guide-option="available"]', "Nora Finch");
    check("picked guides are only on the page", (await page.$$("[data-staged-add]")).length === 2 && !(await log()).some((e) => e.method === "PUT"));
    await click(`${row("2026-12-30", "Bryce & Zion")} button[aria-label="Remove Dina Fox"]`);
    await click(`${row("2026-12-30", "South Rim")} [data-note]`);
    await page.keyboard.type("Pick up at 6:15 AM");
    await page.evaluate(() => document.activeElement.blur());
    await sleep(200);
    check("4 unsaved changes", (await text("[data-unsaved]")) === "4 unsaved changes · row colors update after you save", await text("[data-unsaved]"));
    await shot("04-unsaved-bar", "[data-guides-save]");
    check("Save stays on screen while the table scrolls", await page.$eval("[data-guides-save]", (e) => { const r = e.getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top > 0; }));
    await page.screenshot({ path: path.join(OUT, "04b-screen.png") });
    await shot("05-unsaved-day", '[data-roster-day="2026-12-30"]');
    // 没存就离开
    accept = false;
    dialogs = [];
    await click('[data-forecast-tab="bus"]');
    await click('[data-guides-screen="month"]');
    await click('[aria-label="Next week"]');
    check("leaving asks (tab, screen, week) and stays", dialogs.length === 3 && dialogs.every((d) => d === "You have changes that are not saved yet. Leave without saving them?") && !!(await page.$("[data-staged-add]")), JSON.stringify(dialogs));
    accept = true;
    // 存不了 → 红
    await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify({ guidesFail: true }) });
    await click("[data-guides-save] button", "Save");
    await page.waitForSelector('[data-guides-save] [role="alert"]');
    check("error: changes stay on the page", (await page.$$("[data-staged-add]")).length === 2);
    await shot("06-error", "[data-guides-save]");
    await shot("07-error-day", '[data-roster-day="2026-12-30"]');
    await click("[data-guides-save] button", "Save");
    await page.waitForSelector('[data-guides-save] [role="status"]');
    await page.waitForFunction(() => !document.querySelector("[data-staged-add]"));
    await sleep(500);
    const put = (await log()).filter((e) => e.method === "PUT").pop();
    check("one PUT with adds, remove and note", put.path === "/api/guide-roster" && put.body.add.length === 2 && put.body.remove.length === 1 && put.body.notes[0].value === "Pick up at 6:15 AM", JSON.stringify(put));
    check("row turns orange after save", (await stateOf("2026-12-30", "West Rim")) === "multi_bus");
    await shot("08-saved-bar", "[data-guides-save]");
    await shot("09-saved-day", '[data-roster-day="2026-12-30"]');
    // 上一周：没存到快照的一天
    await click('[aria-label="Previous week"]');
    await page.waitForSelector("[data-no-snapshot]");
    check("missing snapshot sentence", (await text("[data-no-snapshot]")) === "No snapshot was saved for this day.");
    await shot("10-past-week");
    await shot("day-2026-12-23", '[data-roster-day="2026-12-23"]');

    // ── 月汇总 ──
    await click('[data-guides-screen="month"]');
    await page.waitForSelector("[data-month-cell]");
    await click('[aria-label="Next month"]');
    await page.waitForFunction(() => document.querySelector("[data-period-label]").textContent === "January 2027" && document.querySelector("[data-month-cell]"));
    check("31 days, 12 guides", (await page.$$("[data-month-cell]")).length === 31 * 12);
    await click('[data-month-cell="43|2027-01-05"]');
    await shot("11-month-dialog", '[role="dialog"]', 16);
    await click('[data-set-status="off"]');
    await click('[data-month-cell="43|2027-01-06"]');
    await click('[data-set-status="available"]');
    check("month: 2 unsaved changes", (await text("[data-unsaved]")) === "2 unsaved changes", await text("[data-unsaved]"));
    check("1440: month does not scroll the page", await noSideScroll());
    await shot("12-month-jan-1440", "[data-guide-month]");
    await click("[data-guides-save] button", "Save");
    await page.waitForSelector('[data-guides-save] [role="status"]');
    const put2 = (await log()).filter((e) => e.method === "PUT").pop();
    check("month PUT", put2.path === "/api/guide-availability" && put2.body.changes.length === 2, JSON.stringify(put2));
    await sleep(500);
    await click('[data-month-cell="43|2027-01-05"]');
    check("office change is written as such, no way back to Not answered", (await text('[role="dialog"]')).includes("changed by office: ZZ Test Staff") && !(await text('[role="dialog"]')).includes("Not answered"), await text('[role="dialog"]'));
    await shot("13-month-dialog-office", '[role="dialog"]', 16);
    await click('[role="dialog"] button', "Close");
    await click('[aria-label="Previous month"]');
    await page.waitForSelector("[data-month-missing]");
    check("month: not matched names and missing days are listed", (await text("[data-month-unmatched]")).includes("Dec 28 J. Marsh (SR)") && (await text("[data-month-missing]")).includes("Dec 23"));
    await shot("14-month-dec-1440", "[data-guide-month]");
    // How to use
    await page.$eval("[data-guides-howto]", (e) => (e.open = true));
    await shot("15-howto", "[data-guides-howto]");
    const howto = await page.$eval("[data-guides-howto]", (e) => e.innerText);
    fs.writeFileSync(path.join(OUT, "howto.txt"), howto);

    await openGuides(1280);
    check("1280: page does not scroll sideways", await noSideScroll());
    await shot("16-roster-1280");
    await click('[data-guides-screen="month"]');
    await page.waitForSelector("[data-month-cell]");
    check("1280: the whole month fits", await page.$eval("[data-guide-month] table", (t) => t.scrollWidth <= t.parentElement.clientWidth), await page.$eval("[data-guide-month] table", (t) => `${t.scrollWidth} > ${t.parentElement.clientWidth}`));
    await shot("17-month-1280");

    // ── 手机 390 ──
    await openGuides(390, true);
    check("390: page does not scroll sideways", await noSideScroll());
    await shot("20-phone-roster");
    await page.screenshot({ path: path.join(OUT, "21-phone-roster-top.png") });
    await shot("22-phone-day", '[data-roster-day="2026-12-30"]');
    await click(`${row("2026-12-31", "West Rim")} [data-add-guide]`);
    await page.screenshot({ path: path.join(OUT, "23-phone-picker.png") });
    await click('[role="dialog"] button', "Close");
    await click('[data-guides-screen="month"]');
    await page.waitForSelector("[data-month-cell]");
    check("390 month: page does not scroll sideways", await noSideScroll());
    await page.screenshot({ path: path.join(OUT, "24-phone-month.png") });

    // 合作方：没有 Guides 标签
    await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify({ partner: true, tickets: true, perms: ["forecast.view", "forecast.edit"] }) });
    await open(1440, "/forecast");
    await page.waitForSelector("table");
    check("partner: no Guides tab", !(await page.$('[data-forecast-tab="guides"]')));
    await shot("25-partner", "main header");
    mock.kill();
    await sleep(500);

    // ── Team：Guide 账号 ──
    mock = await startMock("tp-mock.js");
    for (const [width, phone] of [[1440, false], [390, true]]) {
      await fetch(`${MOCK}/__control?reset=1`);
      await fetch(`${MOCK}/__control?acctype=1&guide=1&g212=1`);
      await open(width, "/settings/team", phone);
      await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent.includes("Add person") && b.offsetParent));
      await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Add person") && b.offsetParent).click());
      await page.waitForSelector('[role="dialog"] input[type="radio"]');
      await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] label')].some((l) => l.textContent.trim() === "Guide"));
      if (!phone) await page.screenshot({ path: path.join(OUT, "30-team-staff.png") });
      await click('[role="dialog"] label', "Guide");
      const t = await text('[role="dialog"]');
      check(`${width} team: no access, duties, contact, home page or invite link`, !/Copy access|Duties|Home page|Contact|invite link/i.test(t), t);
      await page.screenshot({ path: path.join(OUT, `31-team-guide-${width}.png`) });
      if (phone) break;
      await click('[role="dialog"] button', "Create account");
      check("team: HR record is required", (await text('[role="dialog"] [role="alert"]')) === "Choose the guide's HR record.");
      await click('[role="dialog"] [data-guide-hr], [role="dialog"] [aria-label="HR record"]');
      await sleep(300);
      await page.screenshot({ path: path.join(OUT, "32-team-guide-list.png") });
      await page.evaluate(() => [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.includes("Gia Moss")).click());
      const inputs = await page.$$('[role="dialog"] input[type="text"]');
      await inputs[0].type("zz.test.guide");
      await inputs[1].type("temp123");
      await page.screenshot({ path: path.join(OUT, "33-team-guide-filled.png") });
      await click('[role="dialog"] button', "Create account");
      await page.waitForSelector("[data-guide-created]");
      check("team: says the account was created", (await text("[data-guide-created]")).startsWith("Account created for Gia Moss. Username: zz.test.guide"));
      await page.screenshot({ path: path.join(OUT, "34-team-guide-created.png") });
      const line = (await (await fetch(`${MOCK}/__control?log=1`)).json()).map((e) => (typeof e === "string" ? e : JSON.stringify(e))).filter((e) => e.includes("hr_profile_id")).pop() || "";
      check("team: POST has account_type guide + hr_profile_id, no ticks", /guide/.test(line) && /41/.test(line) && !/items|duties|team_ids|home_path/.test(line), line);
      // 建好的导游在 Team 名单里（rosterOf 从 /api/users 补），看得到用户名、能按 Reset password。
      await click('[role="dialog"] button', "Done");
      await sleep(800);
      const guideRow = await page.evaluateHandle(() => [...document.querySelectorAll("tr")].find((r) => r.textContent.includes("zz.test.guide")) ?? null);
      const rowEl = guideRow.asElement();
      check("team: the new guide is on the Team list with Reset password on", !!rowEl && (await rowEl.evaluate((r) => [...r.querySelectorAll("button")].some((b) => b.textContent.trim() === "Reset password" && !b.disabled))));
      // Driver + Guide：后端给的 role 是 driver，名单上写 Driver。
      await fetch(`${APP}/api/team/members`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account_type: "guide", hr_profile_id: await page.evaluate(async () => (await (await fetch("/api/team/guide-candidates")).json()).items.find((c) => c.position === "both").hr_profile_id), username: "zz.test.both", password: "temp123" }) });
      await page.reload({ waitUntil: "networkidle2" });
      await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
      await page.type('main input[type="search"]', "zz.test.");
      await sleep(500);
      const rowText = (u) => page.evaluate((n) => [...document.querySelectorAll("tr")].find((r) => r.textContent.includes(n))?.innerText ?? "", u);
      check("team: Guide shows as Guide, Driver + Guide shows as Driver", /Guide/.test(await rowText("zz.test.guide")) && /Driver/.test(await rowText("zz.test.both")));
      const list = await page.$("table");
      await list.evaluate((t) => t.scrollIntoView({ block: "center" }));
      check("team: search leaves only the two new guides", (await page.$$eval("table tbody tr", (rs) => rs.filter((r) => /@/.test(r.innerText)).length)) === 2);
      await page.screenshot({ path: path.join(OUT, "35-team-guide-row.png") });
      await page.evaluate(() => { for (let e = document.querySelector("table").parentElement; e; e = e.parentElement) e.scrollLeft = 9999; });
      await sleep(300);
      await page.screenshot({ path: path.join(OUT, "36-team-guide-reset.png") });
    }
  } catch (e) {
    check("ran to the end", false, e.stack);
    if (page) await page.screenshot({ path: path.join(OUT, "zz-failed.png") }).catch(() => {});
  } finally {
    await browser.close();
    if (mock) mock.kill();
  }
  check("no page errors", errors.length === 0, errors.join("\n"));
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} passed`);
  process.exit(ok === results.length ? 0 : 1);
})();
