// My schedule 整页 preview 截图（12-02，71 派工 ⑤）：电脑 1280 / 手机 390。只连本机 msp-mock。
// 用法：先起 msp-mock（MOCK_PORT）和 next dev（API_PROXY_TARGET 指向它），然后
//   APP_URL=http://localhost:3311 MOCK_PORT=8911 node msp-shots.js <输出目录>
const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer-core");

const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = `http://127.0.0.1:${Number(process.env.MOCK_PORT) || 8799}`;
const OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });
const ctl = (b) => fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(b) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const addDays = (ymd, n) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const W1 = "2026-11-29", W2 = addDays(W1, 7), W3 = addDays(W1, 14), W4 = addDays(W1, 21);
const MON = Date.parse(`${addDays(W1, 1)}T18:00:00Z`); // 周一 10:00 AM PST
const FRI = Date.parse(`${addDays(W1, 5)}T18:00:00Z`); // 周五 10:00 AM PST（下周已发布）

// 四周页用的班：跟 msp-mock 的 PLAN 同一份（所有人），第 4 周还没排（status null、空）。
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
  { week_start: W2, position: 2, stage: "to_confirm", status: "draft", slots: slotsOf(W2),
    time_off: [{ id: 801, employee_id: 4, date: addDays(W2, 2), kind: null, kind_label: null, start_time: null, end_time: null, note: null }] },
  { week_start: W3, position: 3, stage: "plan", status: "draft", slots: slotsOf(W3), time_off: [] },
  { week_start: W4, position: 4, stage: "plan", status: null, slots: [], time_off: [] },
];

const fakeNow = (page, at) => page.evaluateOnNewDocument(`(() => { const R = Date; const delta = ${at} - R.now();
  class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + delta); } static now() { return R.now() + delta; } }
  globalThis.Date = D; })();`);

(async () => {
  await ctl({ now: "mon", leave: { reset: true, upstream: "sch", viewer: "staff", sch: { role: "staff", meName: "Nadia", phase2: true, myWeeks: MY_WEEKS } } });
  const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox"] });
  const errors = [];
  const VIEW = { pc: { width: 1280, height: 900 }, phone: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };
  async function shot(name, url, at, dev, ready, prep) {
    const page = await browser.newPage();
    page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    await page.setViewport(VIEW[dev]);
    await fakeNow(page, at);
    await page.goto(`${APP}${url}`, { waitUntil: "domcontentloaded", timeout: 180000 });
    await page.waitForFunction(ready, { timeout: 60000 }).catch(() => errors.push(`${name}: not ready`));
    await page.waitForFunction("!document.body.innerText.includes('Loading…')", { timeout: 20000 }).catch(() => {});
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    if (prep) await prep(page);
    await sleep(500);
    const file = path.join(OUT, `${name}-${dev}.png`);
    // 页面是内部滚动（外框固定）：fullPage 会拼歪。量出最高的滚动区，把窗口拉到那么高再截（不出框滚动条）。
    const extra = await page.evaluate(() => {
      let h = 0;
      for (const el of document.querySelectorAll("*")) {
        const cs = getComputedStyle(el);
        if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 2) h = Math.max(h, el.scrollHeight - el.clientHeight);
      }
      return Math.max(h, document.documentElement.scrollHeight - innerHeight);
    });
    if (extra > 0) {
      await page.setViewport({ ...VIEW[dev], height: VIEW[dev].height + extra });
      await sleep(600);
    }
    await page.screenshot({ path: file, fullPage: false });
    const info = await page.evaluate(() => ({ href: location.pathname + location.search, h1: document.querySelector("main h1")?.textContent, text: document.querySelector("main")?.innerText.slice(0, 600) }));
    console.log(`${name}-${dev}`, JSON.stringify(info));
    await page.close();
  }
  const mainReady = "document.querySelector('main h1') && (document.querySelector('[data-confirm]') || document.querySelector('main').innerText.match(/Nothing to confirm|Could not load/))";
  const ONLY = process.env.ONLY;
  for (const dev of ["pc", "phone"]) {
    if (ONLY) { await shot("i-staff-schedule-4weeks", `/schedule?week=${W1}`, MON, dev, "document.querySelector('[data-my-week]')"); continue; }
    await shot("a-sidebar", "/my-schedule", MON, dev, mainReady);
    await shot("b-this-week", `/my-schedule?week=${W1}`, MON, dev, mainReady);
    await shot("c-next-week", `/my-schedule?week=${W2}`, MON, dev, mainReady);
    await shot("d-week3", `/my-schedule?week=${W3}`, MON, dev, mainReady);
    await shot("e-week4", `/my-schedule?week=${W4}`, MON, dev, mainReady);
    await ctl({ now: "fri" });
    await shot("f-next-week-fri", `/my-schedule?week=${W2}`, FRI, dev, mainReady);
    await ctl({ now: "mon" });
    // 请假：点 + Request leave 打开表单
    await shot("g-leave-form", `/my-schedule?week=${W2}`, MON, dev, mainReady + " && document.querySelector('[data-leave-form-toggle]')", async (page) => {
      await page.click("[data-leave-form-toggle]");
      await page.waitForSelector("[data-leave-form]");
    });
    // Notice「Review my schedule →」= /schedule/confirm?week=（后端 confirm_page_path）⇒ 跳 /my-schedule?week=
    await shot("h-notice-confirm", `/schedule/confirm?week=${W2}`, MON, dev, mainReady);
    // Notice「See my schedule →」（发布 / 改了）= /schedule?week=（后端 schedule_notices.py）⇒ Staff Schedule 员工四周
    await shot("i-staff-schedule-4weeks", `/schedule?week=${W1}`, MON, dev, "document.querySelector('[data-my-week]')");
  }
  await browser.close();
  console.log("errors:", JSON.stringify(errors));
})().catch((e) => { console.error(e); process.exit(1); });
