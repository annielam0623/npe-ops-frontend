// 7 Days › Guides（G484）：排导游表 + 月汇总。配 guides-mock.js。Team 页的 Guide 账号在 tp-test.js。
const path = require("path");
const puppeteer = require("puppeteer-core");

const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = `http://127.0.0.1:${Number(process.env.MOCK_PORT) || 8799}`;
const LEAVE = "You have changes that are not saved yet. Leave without saving them?";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
};
const ctl = (b) => fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(b) });
const puts = async () => (await (await fetch(`${MOCK}/__log`)).json()).filter((e) => e.method === "PUT");

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
    userDataDir: process.env.CHROME_PROFILE_DIR || path.join(__dirname, "chrome-profile"),
  });
  let page;
  const errors = [];
  let dialogs = [];
  let accept = true;
  const open = async (width = 1440, url = "/forecast") => {
    accept = true;
    if (page) await page.close();
    page = await browser.newPage();
    // 模拟数据的「今天」是 2026-12-28（洛杉矶）：浏览器的时钟也定在那天。
    await page.evaluateOnNewDocument(() => {
      const Real = Date;
      const base = Real.parse("2026-12-28T20:00:00Z") - Real.now();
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
      dialogs.push(d.type() === "beforeunload" ? "beforeunload" : d.message());
      void (accept ? d.accept() : d.dismiss());
    });
    const phone = width < 640;
    await page.setViewport({ width, height: 900, isMobile: phone, hasTouch: phone });
    await page.goto(APP + url, { waitUntil: "networkidle2", timeout: 120000 });
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  };
  const click = async (sel, label) => {
    const h = await page.evaluateHandle(
      (s, t) => [...document.querySelectorAll(s)].find((e) => e.offsetParent !== null && (!t || e.textContent.trim().startsWith(t))) ?? null,
      sel,
      label ?? null,
    );
    const el = h.asElement();
    if (!el) throw new Error(`nothing to click: ${sel} ${label ?? ""}`);
    await el.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await el.click();
    await sleep(250);
  };
  const $ = (sel) => page.$(sel);
  const count = async (sel) => (await page.$$(sel)).length;
  const text = (sel) => page.$eval(sel, (e) => e.innerText.replace(/\s+/g, " ").trim()).catch(() => "");
  const save = () => click("[data-guides-save] button", "Save");
  const saved = () => page.waitForSelector('[data-guides-save] [role="status"]', { timeout: 15000 });
  const day = (d) => `[data-roster-day="${d}"]`;
  const row = (d, tour) => `${day(d)} [data-roster-row="${tour}"]`;
  const stateOf = (d, tour) => page.$eval(row(d, tour), (e) => e.dataset.state).catch(() => null);
  const sideScroll = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const roster = async (width) => {
    await open(width);
    await page.waitForSelector('[data-forecast-tab="guides"]');
    await click('[data-forecast-tab="guides"]');
    await page.waitForSelector("[data-roster-day]");
  };
  const month = async () => {
    await click('[data-guides-screen="month"]');
    await page.waitForSelector("[data-month-cell]");
  };
  const type = async (sel, value) => {
    await click(sel);
    await page.keyboard.press("End");
    await page.keyboard.type(value);
  };
  const blur = async () => {
    await page.evaluate(() => document.activeElement.blur());
    await sleep(150);
  };

  try {
    // ── 排导游表：照后端给的画 ──
    await roster();
    check("7 days in the week", (await count("[data-roster-day]")) === 7);
    check("one of two guides is pink, two buses with two guides orange", (await stateOf("2026-12-29", "Antelope Canyon")) === "short" && (await stateOf("2026-12-29", "West Rim")) === "multi_bus");
    check("Private: bus number is — and the row is not pink", (await stateOf("2026-12-30", "Private")) === "ok" && (await text(row("2026-12-30", "Private"))).includes("8 —"));
    check("closed tour: Closed + the reason", (await text(row("2026-12-30", "Hoover"))).includes("Closed Dam road closed"));
    const closedRow = row("2027-01-01", "Bryce & Zion");
    const cells = await page.$$eval(`${closedRow} td`, (t) => t.slice(0, 3).map((c) => c.innerText.replace(/\s+/g, " ").trim()));
    check("closed tour that still has guests: the number shows, with Closed + the reason, grey", cells.join("|") === "Bryce & Zion Closed: Snow on the road|6|1" && (await stateOf("2027-01-01", "Bryce & Zion")) === "closed", cells.join("|"));
    if (process.env.SHOT_DIR) await (await $(closedRow)).screenshot({ path: path.join(process.env.SHOT_DIR, "closed-with-guests-1440.png") });
    check("no guests: words, and grey even with a guide", (await text(row("2026-12-29", "South Rim"))).includes("No tour / no guests") && (await stateOf("2026-12-30", "Multi-day")) === "no_guests");
    check("OFF mark on a planned guide", (await text(`${row("2026-12-30", "Antelope Canyon")} [data-off]`)) === "OFF");
    check("not matched name", (await text(`${row("2026-12-28", "South Rim")} [data-not-matched]`)) === "Not matched");
    check("fourth guide goes in the Guide 3 cell", (await page.$$eval(`${row("2026-12-31", "Antelope Canyon")} td`, (t) => t.map((c) => c.querySelectorAll("[data-guide]").length))).join().endsWith("1,1,2,0"));
    check("CCL day: guides read only, notes can be edited", (await count(`${day("2026-12-28")} [data-add-guide], ${day("2026-12-28")} button[aria-label^="Remove"]`)) === 0 && (await count(`${day("2026-12-28")} [data-note]`)) > 0 && (await text(day("2026-12-28"))).includes("CCL list posted. Guides are read only."));
    check("CCL day: lines that could not be read are mentioned", (await text("[data-ccl-unread]")).includes("1 line in CCL's list could not be read"));
    check("past day: nothing to click, says when it was saved", (await count(`${day("2026-12-27")} button`)) === 0 && (await text(day("2026-12-27"))).includes("As saved at 11:55 PM that night. Read only."));

    // ── 选导游：先放在页面上 ──
    await click(`${row("2026-12-30", "West Rim")} [data-add-guide]`);
    const groups = await page.$$eval("[data-guide-option]", (a) => a.map((e) => e.dataset.guideOption));
    const order = ["available", "none", "off"];
    check("picker order: Available, Not answered, OFF", new Set(groups).size === 3 && groups.join() === [...groups].sort((a, b) => order.indexOf(a) - order.indexOf(b)).join(), groups.join());
    await click('[data-guide-option="off"]', "Lena Park");
    check("OFF guide: asks first", (await text("[data-off-ask]")) === "Lena Park is OFF on Dec 30. Assign anyway?");
    await click('[role="dialog"] button', "Back");
    check("OFF guide: Back does not add anyone", !!(await $("[data-guide-option]")) && !(await $("[data-staged-add]")));
    await click('[data-guide-option="off"]', "Lena Park");
    await click('[role="dialog"] button', "Assign anyway");
    check("OFF guide added: OFF mark on the name", (await text("[data-staged-add] [data-off]")) === "OFF");
    await click(`${row("2026-12-30", "South Rim")} [data-add-guide]`);
    await click('[data-guide-option="none"]');
    check("Not answered guide: added without asking", (await count("[data-staged-add]")) === 2 && !(await $('[role="dialog"]')));
    await click(`${row("2026-12-30", "South Rim")} [data-staged-add] button`, "Undo");
    await click(`${row("2026-12-30", "West Rim")} [data-add-guide]`);
    await click('[data-guide-option="available"]', "Nora Finch");
    await click(`${row("2026-12-30", "Bryce & Zion")} button[aria-label="Remove Dina Fox"]`);
    // 备注：打字中途的空格要留得住。
    await type(`${row("2026-12-30", "Antelope Canyon")} [data-note]`, " at 5 AM");
    await blur();
    check("note: a space typed after the old text is kept", (await text(`${row("2026-12-30", "Antelope Canyon")} [data-note]`)) === "Upper only at 5 AM", await text(`${row("2026-12-30", "Antelope Canyon")} [data-note]`));
    await type(`${row("2026-12-30", "Private")} [data-note]`, "  ");
    await blur();
    check("4 unsaved changes (spaces only do not count), nothing sent yet", (await text("[data-unsaved]")) === "4 unsaved changes · row colors update after you save" && (await puts()).length === 0, await text("[data-unsaved]"));
    check("Save bar stays on screen", await page.$eval("[data-guides-save]", (e) => { const r = e.getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top > 0; }));

    // ── 没存就离开 ──
    accept = false;
    dialogs = [];
    await click('[data-forecast-tab="bus"]');
    await click('[data-guides-screen="month"]');
    await click('[aria-label="Next week"]');
    check("leaving asks (tab, screen, week); Cancel stays with the changes", dialogs.length === 3 && dialogs.every((d) => d === LEAVE) && (await count("[data-staged-add]")) === 2, JSON.stringify(dialogs));
    dialogs = [];
    await page.evaluate(() => [...document.querySelectorAll("a[href]")].find((a) => a.offsetParent && new URL(a.href).pathname !== location.pathname && !a.target).click());
    await sleep(600);
    check("a link to another page asks too", dialogs.length === 1 && page.url().includes("/forecast"), JSON.stringify(dialogs));

    // ── 全成或全不成 ──
    await ctl({ guidesRace: true });
    await save();
    await page.waitForSelector('[data-guides-save] [role="alert"]');
    check("refused: the sentence from the server in red", (await text('[data-guides-save] [role="alert"]')) === "Not saved. Nora Finch is already on West Rim on Dec 30. Nothing was saved. Take it off your list and save again.", await text('[data-guides-save] [role="alert"]'));
    check("refused: all changes stay on the page, only the refused one has the red frame", (await text("[data-unsaved]")).startsWith("4 unsaved") && (await page.$$eval("[data-staged-add]", (a) => a.filter((e) => e.className.includes("#dc2626")).map((e) => e.innerText.split("\n")[0]).join())) === "Nora Finch");
    const db = await (await fetch(`${MOCK}/api/guide-roster?from=2026-12-30&to=2026-12-30`)).json();
    const find = (tour) => db.days[0].rows.find((r) => r.tour === tour);
    check("refused: the server kept none of the others", find("Bryce & Zion").guides.length === 1 && find("Antelope Canyon").notes === "Upper only" && !find("West Rim").guides.some((g) => g.name === "Lena Park"));
    await page.evaluate(() => [...document.querySelectorAll("[data-staged-add]")].find((e) => e.innerText.includes("Nora Finch")).querySelector("button").click());
    await sleep(200);
    check("changing something clears the error", !(await $('[data-guides-save] [role="alert"]')));
    await save();
    await saved();
    const put = (await puts()).pop();
    check("one PUT with the add, the remove and the note", put.path === "/api/guide-roster" && put.body.add.length === 1 && put.body.add[0].guide_hr_id === 42 && put.body.remove.length === 1 && put.body.notes.length === 1 && put.body.notes[0].value === "Upper only at 5 AM", JSON.stringify(put.body));
    check("saved: green, nothing left unsaved, row colour from the server", (await text('[data-guides-save] [role="status"]')) === "Saved" && !(await $("[data-staged-add], [data-unsaved]")) && (await stateOf("2026-12-30", "West Rim")) === "multi_bus" && (await stateOf("2026-12-30", "Bryce & Zion")) === "short");

    // 手打的名字；撤掉再选回来 = 没改。
    await click(`${row("2026-12-31", "West Rim")} [data-add-guide]`);
    await page.type('[aria-label="Guide name"]', "ZZ Test Typed");
    await click("[data-guide-typed]");
    await save();
    await saved();
    check("typed name: sent as guide_name, shown as Not matched", (await puts()).pop().body.add[0].guide_name === "ZZ Test Typed" && (await text(row("2026-12-31", "West Rim"))).includes("ZZ Test Typed Not matched"));
    await click(`${row("2026-12-31", "Hoover")} button[aria-label="Remove Eli Shaw"]`);
    await click(`${row("2026-12-31", "Hoover")} [data-add-guide]`);
    await click("[data-guide-option]", "Eli Shaw").catch(() => {});
    check("removed and picked again = no change", !(await $("[data-unsaved]")), await text("[data-unsaved]"));

    // ── 存过以后回 Bus Tour：重拉 ──
    const loads = async () => (await (await fetch(`${MOCK}/__log`)).json()).filter((e) => (e.path || e.url || "").includes("/api/forecast/60-day")).length;
    const before = await loads();
    await click('[data-forecast-tab="bus"]');
    await sleep(1200);
    check("back to Bus Tour after a save: the table is loaded again", (await loads()) === before + 1, `${before} → ${await loads()}`);
    await click('[data-forecast-tab="guides"]');
    await page.waitForSelector("[data-roster-day]");
    await click('[data-forecast-tab="bus"]');
    await sleep(800);
    check("nothing saved: Bus Tour is not loaded again", (await loads()) === before + 1);
    await click('[data-forecast-tab="guides"]');
    await page.waitForSelector("[data-roster-day]");

    // 深色第二批：This week 紫边发光（在本周时变淡），‹ › 中性，同 Staff Schedule
    const navLook = () => page.$$eval("[data-period-nav] button", (bs) => bs.map((b) => {
      const s = getComputedStyle(b);
      const rgb = (v) => { const x = document.createElement("canvas").getContext("2d"); x.fillStyle = v; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
      const violet = (v) => { const [r, g, bl, a] = rgb(v); return a > 60 && bl > g + 40 && r > g; };
      return { t: b.textContent.trim(), violet: violet(s.borderTopColor) && violet(s.color), glow: /rgba\(167, 139, 250/.test(s.boxShadow), op: Number(s.opacity) };
    }));
    const navOk = (l, label, op) => l.length === 3 && [l[0], l[1]].every((b) => !b.violet && !b.glow) && l[2].t === label && l[2].violet && l[2].glow && l[2].op === op;
    let look = await navLook();
    check("This week: purple, dimmed on the current week; arrows neutral", navOk(look, "This week", 0.5), JSON.stringify(look));

    // 过去的一周
    await click('[aria-label="Previous week"]');
    await page.waitForSelector("[data-no-snapshot]");
    look = await navLook();
    check("This week: full purple on another week", navOk(look, "This week", 1), JSON.stringify(look));
    check("past week: no snapshot sentence, nothing to edit", (await text("[data-no-snapshot]")) === "No snapshot was saved for this day." && (await count("[data-roster-day] button")) === 0);

    // ── 月汇总 ──
    await month();
    await click('[aria-label="Next month"]');
    await page.waitForFunction(() => document.querySelector("[data-period-label]").textContent === "January 2027" && document.querySelector("[data-month-cell]"));
    look = await navLook();
    check("This month: full purple on another month", navOk(look, "This month", 1), JSON.stringify(look));
    check("month: 31 days x 12 guides", (await count("[data-month-cell]")) === 31 * 12);
    await click('[data-month-cell="43|2027-01-05"]');
    await click('[data-set-status="off"]');
    await click('[data-month-cell="43|2027-01-06"]');
    await click('[data-set-status="available"]');
    accept = false;
    dialogs = [];
    await click('[aria-label="Next month"]');
    check("month: 2 unsaved changes, changing month asks", (await text("[data-unsaved]")) === "2 unsaved changes" && dialogs.join() === LEAVE, `${await text("[data-unsaved]")} ${dialogs}`);
    accept = true;
    await ctl({ monthFail: true });
    await save();
    await page.waitForSelector('[data-guides-save] [role="alert"]');
    check("month refused: both stay, the refused day has the red frame", (await text("[data-unsaved]")) === "2 unsaved changes" && (await page.$eval('[data-month-cell="43|2027-01-06"]', (e) => e.className.includes("#ff4d4d"))) && !(await page.$eval('[data-month-cell="43|2027-01-05"]', (e) => e.className.includes("#ff4d4d"))));
    await save();
    await saved();
    const put2 = (await puts()).pop();
    check("month PUT: both changes in one request", put2.path === "/api/guide-availability" && JSON.stringify(put2.body.changes) === JSON.stringify([{ hr_id: 43, day: "2027-01-05", status: "off" }, { hr_id: 43, day: "2027-01-06", status: "available" }]), JSON.stringify(put2.body));
    await click('[data-month-cell="43|2027-01-05"]');
    const dlg = await text('[role="dialog"]');
    check("month: office change is written as such, no way back to Not answered", dlg.includes("changed by office: ZZ Test Staff") && !dlg.includes("Not answered") && (await count("[data-set-status]")) === 1, dlg);
    await click('[role="dialog"] button', "Close");
    await click('[aria-label="Previous month"]');
    await page.waitForSelector("[data-month-missing]");
    check("month: names not matched and days without a snapshot are listed", (await text("[data-month-unmatched]")).includes("Dec 28 J. Marsh (SR)") && (await text("[data-month-missing]")).includes("Dec 23"));
    check("1440: the page does not scroll sideways", (await sideScroll()) <= 0);

    await roster(1280);
    check("1280 roster: the page does not scroll sideways", (await sideScroll()) <= 0);
    await month();
    check("1280: the whole month fits", await page.$eval("[data-guide-month] table", (t) => t.scrollWidth <= t.parentElement.clientWidth));

    // ── 手机 ──
    await roster(390);
    check("390 roster: the page does not scroll sideways", (await sideScroll()) <= 0);
    const phoneClosed = await text(row("2027-01-01", "Bryce & Zion"));
    check("390: closed tour that still has guests shows the number and Closed + the reason", phoneClosed.startsWith("Bryce & Zion Closed: Snow on the road 6 guests · 1 bus"), phoneClosed);
    check("390: closed tour without guests as before", (await text(row("2027-01-01", "South Rim"))).startsWith("South Rim Closed: New Year's Day"));
    if (process.env.SHOT_DIR) await (await $(row("2027-01-01", "Bryce & Zion"))).screenshot({ path: path.join(process.env.SHOT_DIR, "closed-with-guests-390.png") });
    await click(`${row("2026-12-31", "South Rim")} [data-add-guide]`);
    await click('[data-guide-option="available"]');
    check("390: a guide can be added", (await count("[data-staged-add]")) === 1 && (await sideScroll()) <= 0);
    await month();
    check("390 month: the page does not scroll sideways", (await sideScroll()) <= 0);

    // ── 只能看 ──
    await ctl({ perms: ["forecast.view"] });
    await roster();
    check("no edit permission: roster can be read, nothing to change, no Save", (await count("[data-roster-row]")) > 30 && (await count("[data-roster-day] button")) === 0 && !(await $("[data-guides-save]")));
    await month();
    await click('[data-month-cell="43|2027-01-05"], [data-month-cell^="43|"]');
    check("no edit permission: a day opens but cannot be set", !!(await $('[role="dialog"]')) && (await count("[data-set-status]")) === 0 && !(await $("[data-guides-save]")));

    // ── 合作方 / 后端没到 / 读失败 ──
    await ctl({ partner: true, perms: ["forecast.view", "forecast.edit"] });
    const asked = async () => (await (await fetch(`${MOCK}/__log`)).json()).filter((e) => JSON.stringify(e).includes("/api/guide-")).length;
    const askedBefore = await asked();
    await open();
    await page.waitForSelector("[data-forecast-grid]");
    await sleep(500);
    check("partner: no Guides tab, and the page never asks for guide data", !(await $('[data-forecast-tab="guides"]')) && (await asked()) === askedBefore, `${askedBefore} → ${await asked()}`);
    await ctl({ partner: false, perms: null, guides: false, tickets: true });
    await open();
    await page.waitForSelector("[data-forecast-grid]");
    await page.waitForSelector('[data-forecast-tab="ticket"]');
    check("server without the guide pages (404): no Guides tab, Bus Tour as before", !(await $('[data-forecast-tab="guides"]')) && !!(await $('[data-forecast-tab="bus"]')));
    await click('[data-forecast-tab="ticket"]');
    await sleep(800);
    check("server without the guide pages: Ticket still opens", !(await $("[data-forecast-grid]")) && (await page.$eval('[data-forecast-tab="ticket"]', (e) => e.getAttribute("aria-selected"))) === "true");
    await ctl({ guides: true, guidesError: true });
    await open();
    await page.waitForSelector('[data-forecast-tab="guides"]');
    await click('[data-forecast-tab="guides"]');
    await page.waitForFunction(() => document.body.innerText.includes("Failed to load the guide roster"));
    await ctl({ guidesError: false });
    await click("button", "Retry");
    await page.waitForSelector("[data-roster-day]", { timeout: 10000 }).catch(() => {});
    check("load failed: reason + Retry works", (await count("[data-roster-day]")) === 7);

    // ── 存成了、重读失败 ──
    const body = () => page.evaluate(() => document.body.innerText.replace(/\s+/g, " "));
    const failed = (what) => page.waitForFunction((w) => document.body.innerText.includes(w), {}, `Failed to load the ${what}`);
    await ctl({ guidesError: true });
    await click('[aria-label="Next week"]');
    await failed("guide roster");
    check("load failed without a save: does not say it was saved", !(await body()).includes("Your changes were saved"));
    await ctl({ guidesError: false });
    await click('[aria-label="Previous week"]');
    await page.waitForSelector("[data-roster-day]");
    await click(`${row("2026-12-31", "Hoover")} [data-add-guide]`);
    await click('[data-guide-option="available"]');
    await ctl({ saveThenFail: true });
    await save();
    await failed("guide roster");
    check("roster saved but not loaded again: says the changes were saved", (await body()).includes("Your changes were saved. Failed to load the guide roster: ") && (await text('[data-guides-save] [role="status"]')) === "Saved");
    await ctl({ guidesError: false });
    await click("button", "Retry");
    await page.waitForSelector("[data-roster-day]");
    check("roster: Retry clears the sentence and shows the saved guide", !(await body()).includes("Your changes were saved") && (await count(`${row("2026-12-31", "Hoover")} [data-guide]`)) === 2);
    await month();
    await click('[data-month-cell^="43|"][data-status="none"]');
    await click('[data-set-status="off"]');
    await ctl({ saveThenFail: true });
    await save();
    await failed("month");
    check("month saved but not loaded again: says the changes were saved", (await body()).includes("Your changes were saved. Failed to load the month: "));
    await ctl({ guidesError: false });
  } catch (e) {
    check("ran to the end", false, e.stack);
    if (page) await page.screenshot({ path: path.join(__dirname, "logs", "guides-failed.png") }).catch(() => {});
  } finally {
    await browser.close();
  }
  check("no page errors", errors.length === 0, errors.join(" | "));
  console.log(failures ? `\n${failures} FAILED` : "\nALL PASS");
  process.exit(failures ? 1 : 0);
})();
