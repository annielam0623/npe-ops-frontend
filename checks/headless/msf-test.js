// My schedule 修 bug（12-02 前端主窗口-71 派工，preview https://claude.ai/artifact/MjjUAfXsDArzkwYRU6kfJM 第 1 / 2 / 5 / 8 节）：
// ① 不带 ?week= 进来默认本周，不出 422（侧栏、Staff Schedule 四周页头两个入口）；
// ② 电脑 1280 宽班表七天完整（SAT 不被切，卡片里不用横滑）；
// ⑤ 这周库里没有（Nothing to confirm right now.）时换周键照样在；
// ⑧ 手机 390 宽四周页 / My schedule 的班格文字不溢出到隔壁格（字号照设计 10.5px）。
// 跑法：node run-all.js msf（自动起 msf-mock = msp-mock 和 next dev）。只连本机模拟接口。
const puppeteer = require("puppeteer-core");

const BASE = process.env.APP_URL || "http://localhost:3198";
const MOCK = `http://127.0.0.1:${Number(process.env.MOCK_PORT) || 8799}`;
let failures = 0;
function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra && !cond ? "  → " + extra : ""}`);
  if (!cond) failures++;
}
const ctl = (b) => fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(b) });
const addDays = (ymd, n) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const W1 = "2026-11-29", W2 = addDays(W1, 7), W3 = addDays(W1, 14), W4 = addDays(W1, 21);
const MON = Date.parse(`${addDays(W1, 1)}T18:00:00Z`); // 周一 11/30 10:00 AM PST

const PLAN = [
  [3, 1, "mid"], [3, 2, "mid"], [3, 3, "close"], [3, 5, "open"], [3, 6, "open"],
  [1, 0, "open"], [1, 1, "open"], [1, 2, "open"], [1, 4, "mid"], [1, 5, "close"],
  [2, 0, "mid"], [2, 2, "close"], [2, 3, "open"], [2, 4, "open"], [2, 6, "close"],
  [4, 0, "close"], [4, 1, "close"], [4, 3, "mid"], [4, 4, "close"], [4, 6, "mid"],
  [5, 1, "open"], [5, 2, "close"], [5, 4, "close"], [5, 5, "mid"], [5, 0, "mid"],
];
const TT = { open: ["02:00", "10:00"], mid: ["08:00", "17:00"], close: ["13:00", "21:30"] };
let sid = 9000;
const slotsOf = (wk) => PLAN.map(([e, i, k]) => ({ id: sid++, date: addDays(wk, i), shift_type: k, start_time: TT[k][0], end_time: TT[k][1], employee_id: e, note: null, updated_by: null, updated_at: null }));
const MY_WEEKS = [
  { week_start: W1, position: 1, stage: "final", status: "published", slots: slotsOf(W1), time_off: [] },
  { week_start: W2, position: 2, stage: "to_confirm", status: "draft", slots: slotsOf(W2), time_off: [] },
  { week_start: W3, position: 3, stage: "plan", status: "draft", slots: slotsOf(W3), time_off: [] },
  { week_start: W4, position: 4, stage: "plan", status: null, slots: [], time_off: [] },
];
const fakeNow = (page, at) => page.evaluateOnNewDocument(`(() => { const R = Date; const delta = ${at} - R.now();
  class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + delta); } static now() { return R.now() + delta; } }
  globalThis.Date = D; })();`);

// 每个班表（My schedule 的 [data-confirm-grid]、四周页的 [data-sch-grid]）：格子里的字不能超出自己那格。
const OVERFLOW = `(() => {
  const bad = [];
  for (const box of document.querySelectorAll("[data-confirm-grid], [data-sch-grid]")) {
    const grid = box.querySelector(":scope > div");
    if (!grid) continue;
    for (const cell of grid.children) {
      const c = cell.getBoundingClientRect();
      for (const el of cell.querySelectorAll("*")) {
        if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
        const r = el.getBoundingClientRect();
        if (r.width && (r.right > c.right + 1 || r.left < c.left - 1)) bad.push(el.textContent.trim().slice(0, 30));
      }
    }
  }
  return bad;
})()`;

(async () => {
  await ctl({ now: "mon", leave: { reset: true, upstream: "sch", viewer: "staff", sch: { role: "staff", meName: "Nadia", phase2: true, myWeeks: MY_WEEKS } } });
  const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox"] });
  const errors = [];
  const PC = { width: 1280, height: 900 };
  const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const open = async (url, viewport = PC) => {
    const page = await browser.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewport(viewport);
    await fakeNow(page, MON);
    await page.goto(`${BASE}${url}`, { waitUntil: "domcontentloaded", timeout: 180000 });
    return page;
  };
  const settled = (page) =>
    page.waitForFunction("document.querySelector('main h1') && (document.querySelector('[data-confirm]') || /Nothing to confirm|Could not load/.test(document.querySelector('main').innerText))", { timeout: 60000 }).catch(() => {});
  const navWeek = (page) => page.evaluate(() => document.querySelector("[data-my-week-nav]")?.textContent.replace(/\s+/g, " ").trim() ?? null);

  // ① 侧栏：/my-schedule 不带周
  let page = await open("/my-schedule");
  await settled(page);
  let t = await page.evaluate(() => document.querySelector("main").innerText);
  check("① /my-schedule 不带 ?week=：不出 422 / Could not load，显示本周 11/29 – 12/5", !t.includes("Could not load") && !t.includes("422") && t.includes("Your schedule · 11/29 – 12/5"), t.slice(0, 200));
  check("① 不带周时换周键也在，写本周 11/29 – 12/5", (await navWeek(page))?.includes("11/29 – 12/5"), String(await navWeek(page)));
  await page.close();

  // ① Staff Schedule 四周页头「My schedule →」（不带周）点进去
  page = await open(`/schedule?week=${W1}`);
  await page.waitForSelector("[data-my-week]", { timeout: 60000 });
  const href = await page.$eval("[data-my-schedule-key]", (a) => a.getAttribute("href"));
  check("① 四周页头 My schedule → 链到 /my-schedule", href === "/my-schedule", href);
  await Promise.all([page.waitForNavigation({ timeout: 60000 }).catch(() => {}), page.click("[data-my-schedule-key]")]);
  await settled(page);
  t = await page.evaluate(() => document.querySelector("main").innerText);
  check("① 从四周页头点进来：本周班表正常显示，不出 422", !t.includes("Could not load") && t.includes("Your schedule · 11/29 – 12/5"), t.slice(0, 200));
  await page.close();

  // ⑤ 四周每周都能换周：第 4 周库里没有（404）时换周键还在，‹ 回第 3 周
  for (const [wk, label] of [[W1, "11/29 – 12/5"], [W2, "12/6 – 12/12"], [W3, "12/13 – 12/19"], [W4, "12/20 – 12/26"]]) {
    page = await open(`/my-schedule?week=${wk}`);
    await settled(page);
    const nav = await navWeek(page);
    check(`⑤ ${wk} 那周：换周键在，写 ${label}`, !!nav && nav.includes(label), String(nav));
    if (wk === W3) {
      t = await page.evaluate(() => document.querySelector("main").innerText);
      const btns = await page.evaluate(() => !!document.querySelector("[data-confirm-accept]") || !!document.querySelector("[data-confirm-send]"));
      check("G398 第 3 周（计划周，plan_week）：蓝框写后端原句，只读，没有 Looks good / Send my changes", t.includes("This week is still a plan and may change, so it can't be confirmed yet.") && !t.includes("This week has started") && !btns, t.slice(0, 300));
    }
    if (wk === W4) {
      t = await page.evaluate(() => document.querySelector("main").innerText);
      check("⑤ 第 4 周内容区照旧「Nothing to confirm right now.」", t.includes("Nothing to confirm right now."));
      const prev = await page.$eval("[data-my-week-nav] [aria-label='Previous week']", (a) => a.getAttribute("href"));
      check("⑤ 第 4 周 ‹ 链到第 3 周", prev === `/my-schedule?week=${W3}`, prev);
    }
    await page.close();
  }

  // ② 电脑 1280：七天完整，卡片里不用横滑
  page = await open(`/my-schedule?week=${W2}`);
  await settled(page);
  const fit = await page.evaluate(() => {
    const box = document.querySelector("[data-confirm-grid]");
    const sat = [...box.querySelectorAll("div")].find((d) => d.textContent.startsWith("Sat") || d.textContent.startsWith("SAT"));
    const b = box.getBoundingClientRect();
    const s = sat?.getBoundingClientRect();
    return { scroll: box.scrollWidth, client: box.clientWidth, satRight: s?.right, boxRight: b.right };
  });
  check("② 1280 宽：班表不横滑（scrollWidth ≤ clientWidth），SAT 整列在卡片里", fit.scroll <= fit.client && fit.satRight != null && fit.satRight <= fit.boxRight, JSON.stringify(fit));
  let bad = await page.evaluate(OVERFLOW);
  check("② 1280 宽 My schedule：格子里的字不出格", bad.length === 0, JSON.stringify(bad.slice(0, 5)));
  await page.close();

  // ⑧ 手机 390：四周页和 My schedule 的班格字不溢出、时间字号 10.5px
  page = await open(`/schedule?week=${W1}`, PHONE);
  await page.waitForSelector("[data-my-week] [data-slot-time]", { timeout: 60000 });
  bad = await page.evaluate(OVERFLOW);
  check("⑧ 手机四周页：班格字不压到隔壁格", bad.length === 0, JSON.stringify(bad.slice(0, 5)));
  const fs = await page.$eval("[data-my-week] [data-slot-time]", (e) => getComputedStyle(e).fontSize);
  check("⑧ 手机四周页：时间字号照设计 10.5px（不被手机自动放大）", fs === "10.5px", fs);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  check("⑧ 手机四周页：整页不左右晃", wide);
  await page.close();

  page = await open(`/my-schedule?week=${W2}`, PHONE);
  await settled(page);
  bad = await page.evaluate(OVERFLOW);
  check("⑧ 手机 My schedule：班格字不出格", bad.length === 0, JSON.stringify(bad.slice(0, 5)));
  await page.close();

  await browser.close();
  check("没有页面报错", errors.length === 0, JSON.stringify(errors.slice(0, 3)));
  console.log(failures ? `${failures} FAILED` : "ALL PASS");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
