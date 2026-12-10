// G398 ② 员工 Staff Schedule 一次四周（preview v2 https://claude.ai/artifact/Hy6TuYcTL8WxEJxtr2sSzA 第 3 / 5 / 8 节）。
// 后端 GET /api/schedule/my-weeks（f085f208）由 sch-mock 的 ctl.myWeeks 给；没设 = 404 ⇒ 页面照旧一周一周看。
// 跑法：node run-all.js g398-staff（自动起 g398-staff-mock = sch-mock 和 next dev）。
const puppeteer = require("puppeteer-core");

const BASE = process.env.APP_URL || "http://localhost:3198";
const MOCK = `http://127.0.0.1:${Number(process.env.MOCK_PORT) || 8799}`;
let failures = 0;
function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra && !cond ? "  → " + extra : ""}`);
  if (!cond) failures++;
}
const ctl = (body) =>
  fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const addDays = (ymd, n) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const mdy = (ymd) => `${MON[Number(ymd.slice(5, 7)) - 1]} ${Number(ymd.slice(8, 10))}`;

// 固定的「现在」：2026-11-29 那周（W1 = 11-29 周日）。周一 10:00 AM PST = 还没到周四截止；周四 1:00 PM PST = 过了截止。
const W1 = "2026-11-29";
const W2 = addDays(W1, 7);
const W3 = addDays(W1, 14);
const W4 = addDays(W1, 21);
const MONDAY_10AM = Date.parse(`${addDays(W1, 1)}T18:00:00Z`);
const THURSDAY_1PM = Date.parse(`${addDays(W1, 4)}T21:00:00Z`);

let sid = 9000;
const slot = (date, shift_type, start_time, end_time, employee_id) => ({
  id: sid++, date, shift_type, start_time, end_time, employee_id, note: null, updated_by: null, updated_at: null,
});
const MY_WEEKS = [
  { week_start: W1, position: 1, stage: "final", status: "published", slots: [slot(addDays(W1, 1), "mid", "08:00", "17:00", 5)], time_off: [] },
  {
    week_start: W2, position: 2, stage: "to_confirm", status: "draft",
    slots: [slot(addDays(W2, 2), "open", "02:00", "10:00", 5)],
    // 没发布的周里别人的假：kind / kind_label / note 是 null（后端契约）。
    time_off: [{ id: 801, employee_id: 2, date: addDays(W2, 3), kind: null, kind_label: null, start_time: null, end_time: null, note: null }],
  },
  { week_start: W3, position: 3, stage: "plan", status: "draft", slots: [slot(addDays(W3, 4), "close", "13:00", "21:30", 5)], time_off: [] },
  { week_start: W4, position: 4, stage: "plan", status: null, slots: [], time_off: [] },
];

function fakeNow(page, at) {
  return page.evaluateOnNewDocument(`(() => { const R = Date; const delta = ${at} - R.now();
    class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + delta); } static now() { return R.now() + delta; } }
    globalThis.Date = D; })();`);
}

(async () => {
  await ctl({ role: "staff", phase2: true, myWeeks: MY_WEEKS });
  const browser = await puppeteer.launch({
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
    args: ["--no-sandbox"],
  });
  const errors = [];
  const open = async (url, at, viewport = { width: 1280, height: 900 }) => {
    const page = await browser.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewport(viewport);
    await fakeNow(page, at);
    await page.goto(url, { waitUntil: "networkidle0", timeout: 120000 });
    return page;
  };

  // ── 电脑，周一（还没截止）──
  let page = await open(`${BASE}/schedule`, MONDAY_10AM);
  await page.waitForSelector("[data-my-week]", { timeout: 60000 });
  const weeks = await page.$$eval("[data-my-week]", (els) =>
    els.map((e) => ({
      w: e.dataset.myWeek,
      tag: e.querySelector("[data-my-week-tag]")?.textContent.trim(),
      st: e.querySelector("[data-my-week-status]")?.textContent.trim(),
      color: e.querySelector("[data-my-week-status]") ? getComputedStyle(e.querySelector("[data-my-week-status]")).color : null,
      grid: !!e.querySelector("[data-my-week-grid]"),
      grey: e.querySelector("[data-my-week-grid]") ? getComputedStyle(e.querySelector("[data-my-week-grid]")).filter : null,
      empty: e.querySelector("[data-my-week-empty]")?.textContent.trim() ?? null,
      confirm: e.querySelector("[data-my-week-confirm]")?.getAttribute("href") ?? null,
      confirmText: e.querySelector("[data-my-week-confirm]")?.innerText.trim() ?? null,
      deadline: e.querySelector("[data-my-week-deadline]")?.innerText.trim() ?? null,
    })),
  );
  check(
    "四周竖排、顺序对、标签「Week 1 · This week / Week 2 · Next week / Week 3 / Week 4」",
    weeks.map((x) => x.w).join(",") === [W1, W2, W3, W4].join(",") &&
      weeks.map((x) => x.tag).join("|") === "Week 1 · This week|Week 2 · Next week|Week 3|Week 4",
    JSON.stringify(weeks.map((x) => [x.w, x.tag])),
  );
  check(
    "状态字：Final 绿 / Waiting for confirmation 琥珀 / Plan · may change 灰",
    weeks[0].st === "Final" && weeks[0].color === "rgb(110, 231, 183)" &&
      weeks[1].st === "Waiting for confirmation" && weeks[1].color === "rgb(252, 211, 77)" &&
      weeks[2].st === "Plan · may change" && weeks[3].st === "Plan · may change",
    JSON.stringify(weeks.map((x) => [x.st, x.color])),
  );
  check("没建的第 4 周只写「Not planned yet.」、没有表", weeks[3].empty === "Not planned yet." && !weeks[3].grid, JSON.stringify(weeks[3]));
  check(
    "计划周整张表灰色，定稿 / 待确认的不灰",
    /grayscale/.test(weeks[2].grey || "") && !/grayscale/.test(weeks[0].grey || "") && !/grayscale/.test(weeks[1].grey || ""),
    JSON.stringify(weeks.map((x) => x.grey)),
  );
  check(
    "第 2 周：「Confirm or change →」去 My schedule 那一周 + 截止那一行原文",
    weeks[1].confirm === `/my-schedule?week=${W2}` && weeks[1].confirmText === "Confirm or change →" &&
      weeks[1].deadline === `Draft. Please confirm by Thu ${mdy(addDays(W2, -3))}, 12:00 PM. Not answered by then counts as Looks good.` &&
      weeks.filter((x) => x.confirm || x.deadline).length === 1,
    JSON.stringify(weeks[1]),
  );
  const head = await page.evaluate(() => ({
    nav: [...document.querySelectorAll("[data-schedule-head] button")].map((b) => b.getAttribute("aria-label") || b.textContent.trim()),
    intro: document.querySelector("[data-my-weeks-intro]")?.textContent.replace(/\s+/g, " ").trim(),
  }));
  check(
    "不再翻周：没有 ‹ › / This week / Next week；页头那句说明原文",
    !head.nav.some((t) => ["Previous week", "Next week", "This week"].includes(t)) &&
      head.intro === "Your next 4 weeks. Week 1 is final, week 2 is waiting for your confirmation, weeks 3 and 4 are a plan and may still change.",
    JSON.stringify(head),
  );
  const leave = await page.$$eval(`[data-my-week="${W2}"] [data-time-off]`, (e) => e.map((x) => x.textContent.trim()));
  const body = await page.evaluate(() => document.querySelector("[data-my-weeks]").innerText);
  check("别人的假 kind / kind_label / note 是 null：照样显示 Leave，页面上没有 \"null\"", leave.some((x) => x.startsWith("Leave")) && !/\bnull\b/.test(body), JSON.stringify(leave));
  check("自己的班在第 1 周照旧显示（Anita 周一 Mid）", body.includes("Anita"), body.slice(0, 200));
  const how = await page.evaluate(() => {
    const d = [...document.querySelectorAll("details")].find((x) => x.textContent.includes("How to use — Staff Schedule"));
    return d ? d.textContent : null;
  });
  check(
    "How to use — Staff Schedule 五条原文（第一条 / 最后一条）",
    !!how && how.includes("You always see four weeks: this week, next week and the two after.") && how.includes("On Sunday everything moves up one week."),
    String(how).slice(0, 200),
  );
  await page.close();

  // ── 通知链接 ?week=W3：滚到第 3 周 ──
  page = await open(`${BASE}/schedule?week=${addDays(W3, 2)}`, MONDAY_10AM, { width: 1280, height: 600 });
  await page.waitForSelector("[data-my-week]", { timeout: 60000 });
  await sleep(500);
  const sc = await page.evaluate((w) => ({ y: window.scrollY, top: Math.round(document.querySelector(`[data-my-week="${w}"]`).getBoundingClientRect().top) }), W3);
  check("通知链接 /schedule?week=（那周任意一天）滚到那一周", sc.y > 0 && sc.top >= -2 && sc.top <= 40, JSON.stringify(sc));
  await page.close();

  // ── 周四 1:00 PM 过了截止：不出截止那行和按钮 ──
  page = await open(`${BASE}/schedule`, THURSDAY_1PM);
  await page.waitForSelector("[data-my-week]", { timeout: 60000 });
  const late = await page.evaluate(() => ({ c: document.querySelectorAll("[data-my-week-confirm]").length, d: document.querySelectorAll("[data-my-week-deadline]").length, st: document.querySelectorAll("[data-my-week-status]")[1]?.textContent.trim() }));
  check("截止（周四 12:00 PM）过了：第 2 周没有按钮和截止那一行，状态字照旧", late.c === 0 && late.d === 0 && late.st === "Waiting for confirmation", JSON.stringify(late));
  await page.close();

  // ── 手机 390 ──
  page = await open(`${BASE}/schedule`, MONDAY_10AM, { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await page.waitForSelector("[data-my-week]", { timeout: 60000 });
  await sleep(500);
  const ph = await page.evaluate(() => {
    const intro = document.querySelector("[data-my-weeks-intro]");
    const c = document.querySelector("[data-my-week-confirm]");
    const range = document.querySelector("[data-my-week] b");
    return {
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
      introHidden: intro ? getComputedStyle(intro).display === "none" : null,
      info: !!document.querySelector("[data-phone-info]"),
      confirm: c?.innerText.trim(),
      rangeHidden: range ? getComputedStyle(range).display === "none" : null,
    };
  });
  check(
    "手机 390：整页不左右晃；说明收进「i」；日期不写；按钮写短「Confirm →」",
    ph.sw <= ph.cw && ph.introHidden === true && ph.info && ph.confirm === "Confirm →" && ph.rangeHidden === true,
    JSON.stringify(ph),
  );
  await page.close();

  // ── 12-10 Auto-fill 跳过公司假日（preview AUCKZVMdktVaMTDnqJy3qZ）：My schedule（WeekGrid，同 Staff schedule 周视图）
  //    公司假日那天没班、没请假的格子写假日名（淡红底玫瑰红字），不写 Off；那天有班照显示班；有请假照显示请假卡。
  {
    const H = (date, name) => ({ date, name, actual_date: date });
    await ctl({ myWeeks: MY_WEEKS, myHolidays: [H(addDays(W1, 4), "ZZ Test Holiday"), H(addDays(W1, 1), "ZZ Test Workday Holiday"), H(addDays(W2, 3), "ZZ Test Leave Holiday")] });
    page = await open(`${BASE}/schedule`, MONDAY_10AM);
    await page.waitForSelector("[data-my-week]", { timeout: 60000 });
    const hol = await page.evaluate(({ thu, mon, w2wed }) => {
      const cells = (date) => [...document.querySelectorAll(`[data-cell$="|${date}"]`)].filter((c) => !c.dataset.cell.startsWith("needs|"));
      const ref = document.createElement("div");
      ref.className = "text-rose-300";
      document.body.append(ref);
      const rose = getComputedStyle(ref).color;
      ref.remove();
      const thuCells = cells(thu);
      const card = document.querySelector(`[data-holiday-cell="${thu}"]`);
      const monFive = document.querySelector(`[data-cell="5|${mon}"]`);
      const leaveCell = document.querySelector(`[data-cell="2|${w2wed}"]`);
      return {
        thuRows: thuCells.length,
        thuHoliday: thuCells.filter((c) => c.querySelector("[data-holiday-cell]")).length,
        thuOff: thuCells.filter((c) => c.querySelector("[data-off]")).length,
        text: card?.textContent.trim(),
        rose: card ? getComputedStyle(card).color === rose : null,
        monShift: !!monFive && !monFive.querySelector("[data-holiday-cell]") && !monFive.querySelector("[data-off]") && monFive.textContent.trim().length > 0,
        leave: leaveCell ? { tOff: !!leaveCell.querySelector("[data-time-off]"), hol: !!leaveCell.querySelector("[data-holiday-cell]") } : null,
      };
    }, { thu: addDays(W1, 4), mon: addDays(W1, 1), w2wed: addDays(W2, 3) });
    check(
      "12-10 My schedule：公司假日那天没班的格子写假日名（玫瑰红），不写 Off",
      hol.thuRows > 0 && hol.thuHoliday === hol.thuRows && hol.thuOff === 0 && hol.text === "ZZ Test Holiday" && hol.rose === true,
      JSON.stringify(hol),
    );
    check("12-10 My schedule：假日那天有班的人照显示班卡（不盖成假日名）", hol.monShift, JSON.stringify(hol));
    check("12-10 My schedule：假日那天有请假记录 ⇒ 照显示请假卡，不写假日名", hol.leave?.tOff === true && hol.leave?.hol === false, JSON.stringify(hol.leave));
    await page.close();
    await ctl({ myHolidays: null });
  }

  // ── 后端还没有 my-weeks（404）：照旧一周一周看 ──
  await ctl({ myWeeks: null });
  page = await open(`${BASE}/schedule`, MONDAY_10AM);
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "This week"), { timeout: 60000 }).catch(() => {});
  const fb = await page.evaluate(() => ({ four: !!document.querySelector("[data-my-weeks]"), thisWeek: [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "This week") }));
  check("my-weeks 404：照旧一周一周看（‹ › This week），没有四周", !fb.four && fb.thisWeek, JSON.stringify(fb));
  await page.close();

  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : "\nALL PASS");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
