// 深色面板的 Railway 版式，默认就是、没有开关（Annie 2026-12-28「全深色动手」「不用打开或者关闭，这是一个UI的色设计」，
// preview https://claude.ai/artifact/N3npP7WGpEp3Xv7UuyKur1 v5）。每页都开 day（平时）/ night（?theme=night 旧预览）两遍，读算出来的样式：
// ① 两遍都是新样子：次要键紫边、彩色小框发光、红气泡 #dc3545 白字、Messages 右边灰数隐藏；白底弹窗、白底小键不紫不发光；没标 data-deep 的页面平时不变；主题不记在浏览器里；
// ② 两种主题：8 种班次色 / Off / Holiday / Leave 没有底色、字色一样；停用（红）、时间不对（琥珀）、换班黄卡的底色还在；
// ③ Dashboard 排班表撑满大框、How to use 跟上面的框同宽、手机 390 不横晃。
// 空档 / 没存的改动这两种警告卡现在线上走不到（Staff Schedule 只读，改排班在 HR 总览），这里不查。
// 跑法：node run-all.js night。SHOT_DIR=目录 时两种主题各截图。只连本机模拟接口。
const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer-core");

const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = `http://127.0.0.1:${Number(process.env.MOCK_PORT) || 8799}`;
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let failures = 0, ran = 0;
function check(name, cond, extra = "") {
  ran++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra && !cond ? `  → ${extra}` : ""}`);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ctl(upstream, up = {}) {
  for (let i = 0; ; i++) {
    const r = await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify({ upstream, up }) });
    if (r.status !== 502) return r;
    if (i > 60) throw new Error(`${upstream} mock down`);
    await sleep(200);
  }
}
const api = (p, method, b) => fetch(MOCK + p, { method, headers: { "Content-Type": "application/json" }, body: b && JSON.stringify(b) });
const addDays = (ymd, n) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const PC = { width: 1440, height: 1000 };
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

// 页面里用的小工具：颜色统一画到 canvas 上读 rgba（Tailwind 的 oklch / color-mix 也认）。
const HELP = `
window.$rgba = (v) => { const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); c.clearRect(0,0,1,1); c.fillStyle = v; c.fillRect(0,0,1,1); return [...c.getImageData(0,0,1,1).data]; };
window.$glow = (e) => { const parts = getComputedStyle(e).boxShadow.split(/,(?![^(]*\\))/); return parts.some((s) => { const c = s.match(/[a-z]+\\([^)]*\\)/)?.[0]; const blur = Number(s.replace(/[a-z]+\\([^)]*\\)/, '').match(/-?[\\d.]+px/g)?.[2]?.replace('px', '') ?? 0); return blur >= 5 && !!c && $rgba(c)[3] > 40; }); };
window.$look = (e) => { if (!e) return null; const s = getComputedStyle(e); return { t: e.textContent.trim().replace(/\\s+/g, ' ').slice(0, 40), bg: $rgba(s.backgroundColor), color: $rgba(s.color), line: $rgba(s.borderTopColor), w: ['Top','Right','Bottom','Left'].map((k) => s['border' + k + 'Width']).join(' '), glow: $glow(e), shown: !!e.getClientRects().length }; };
window.$btnT = (t, root = document) => [...root.querySelectorAll('button, a')].find((b) => b.textContent.trim().startsWith(t) && b.getClientRects().length);
`;
const J = JSON.stringify;
const near = (a, b, d = 3) => !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= d);
const violet = (c) => !!c && c[3] > 150 && c[2] > 200 && c[2] > c[1] + 50 && c[0] > c[1];

(async () => {
  const browser = await puppeteer.launch({
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox"],
    ...(process.env.CHROME_PROFILE_DIR ? { userDataDir: process.env.CHROME_PROFILE_DIR } : {}),
  });
  const errors = [];
  async function open(url, theme, ready, vp = PC) {
    const page = await browser.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.evaluateOnNewDocument(HELP);
    await page.setViewport(vp);
    await page.goto(`${APP}${url}${url.includes("?") ? "&" : "?"}theme=${theme}`, { waitUntil: "domcontentloaded" });
    try { await page.waitForFunction(ready, { timeout: 60000 }); } catch { check(`${url} ${theme}：页面画出来`, false, ready); }
    await sleep(700);
    return page;
  }
  const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };
  /** 同一页 day / night 各开一遍，跑同一段读取。 */
  async function both(name, url, ready, read, act) {
    const out = {};
    for (const theme of ["day", "night"]) {
      const page = await open(url, theme, ready);
      await shot(page, `${name}-${theme}`);
      if (act) await act(page);
      out[theme] = await page.evaluate(read);
      if (act) await shot(page, `${name}-dialog-${theme}`);
      await page.close();
    }
    return out;
  }
  const phoneOk = async (name, url, ready) => {
    for (const theme of ["day", "night"]) {
      const page = await open(url, theme, ready, PHONE);
      const w = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      check(`手机 390 · ${name} · ${theme}：整页不横晃`, w[0] <= w[1], J(w));
      await shot(page, `${name}-phone-${theme}`);
      await page.close();
    }
  };
  /** 每个小框：平时就发光，和旧预览里一模一样。 */
  const glowPair = (name, day, night) => {
    const n = Object.keys(night).filter((k) => night[k]);
    check(`${name}：两种主题都找到（${n.length} 个）`, n.length > 0 && n.every((k) => day[k]) && Object.keys(day).every((k) => night[k]), J({ day: Object.keys(day).filter((k) => !day[k]), night: Object.keys(night).filter((k) => !night[k]) }));
    check(`${name}：平时就发光`, n.every((k) => day[k]?.glow), J(n.filter((k) => !day[k]?.glow)));
    check(`${name}：两遍的样子一模一样`, n.every((k) => J(night[k]) === J(day[k])), J(n.filter((k) => J(night[k]) !== J(day[k])).map((k) => [k, day[k], night[k]])).slice(0, 600));
  };

  // ── ① Dashboard：Messages 栏头、红气泡、shortcut 条 ──
  await ctl("dr", { role: "superadmin", shortcuts: J(["tracking_widget", "dispatch", "forecast", "manifests", "schedule"]) });
  const LANES = "document.querySelector('[data-lane-list]')";
  const d = await both("dashboard", "/dashboard", LANES, () => {
    const heads = [...document.querySelectorAll("[data-lane-list]")].map((l) => l.parentElement.firstElementChild);
    const tags = {}, bubbles = [], greys = [], chips = {};
    for (const h of heads) {
      const k = [...h.children];
      tags[k[0].textContent] = $look(k[0]);
      const b = k.find((e, i) => i && /^\d+$/.test(e.textContent.trim()) && !e.className.includes("ml-auto"));
      if (b) bubbles.push($look(b));
      greys.push($look(k.find((e) => e.className.includes("ml-auto"))));
    }
    const title = [...document.querySelectorAll(".db-title")].find((e) => e.textContent.startsWith("Messages"));
    const tb = [...title.parentElement.querySelectorAll("span")].find((e) => /^\d+$/.test(e.textContent.trim()) && !e.children.length);
    if (tb) bubbles.push($look(tb));
    const strip = document.querySelector(".db-section[data-shortcut-strip]");
    for (const t of ["Dispatch", "7 Days Forecast", "Manifests", "Staff Schedule"]) { let e = [...strip.querySelectorAll("a")].find((a) => a.textContent.trim().startsWith(t)); while (e && getComputedStyle(e).borderTopWidth === "0px") e = e.parentElement; chips[t] = e ? $look(e) : null; }
    [...strip.querySelectorAll("a")].filter((a) => a.querySelector("svg") && !a.textContent.trim()).forEach((a, i) => { chips[`tracking ${i + 1}`] = $look(a); });
    const how = [...title.closest(".db-section").querySelectorAll("a, button")].find((e) => e.textContent.trim() === "How to use");
    return { tags, bubbles, greys, chips, how: { how: $look(how) }, vis: { everyone: $look($btnT("Everyone")) } };
  });
  glowPair("Messages 栏头标签", d.day.tags, d.night.tags);
  glowPair("Shortcut chip 和 Tracking 小方块", d.day.chips, d.night.chips);
  glowPair("Messages 的 How to use", d.day.how, d.night.how);
  glowPair("Visible to 选中的 Everyone", d.day.vis, d.night.vis);
  for (const t of ["day", "night"])
    check(`红气泡（栏头 + Messages 标题旁）· ${t}：#dc3545 实心、白字、不发光`, d[t].bubbles.length >= 4 && d[t].bubbles.every((b) => near(b.bg, [220, 53, 69, 255], 1) && near(b.color, [255, 255, 255, 255], 1) && !b.glow), J(d[t].bubbles));
  check("Messages 右边的灰数：两遍都隐藏", d.day.greys.length >= 3 && [...d.day.greys, ...d.night.greys].every((g) => g && !g.shown), J([d.day.greys, d.night.greys].map((x) => x.map((g) => g?.shown))));
  await phoneOk("dashboard", "/dashboard", LANES);

  // Multi Orders 卡上的小标签
  await ctl("g422", { multi: true, g422: true, dismiss409: false, role: "admin", multi404: false, ignored: false, ignored400: false });
  const m = await both("multi", "/dashboard", "[...document.querySelectorAll('[data-lane-list] span')].some((e) => e.textContent.trim() === 'Phone AI message')", () => {
    const out = {};
    for (const t of ["2 orders", "1 order · 2 dates", "Booking not found", "Phone AI message", "Morning"]) out[t] = $look([...document.querySelectorAll("[data-lane-list] span")].find((e) => e.textContent.trim() === t));
    return out;
  });
  glowPair("Multi Orders 卡的粉 / 蓝标签", m.day, m.night);

  // ── ① Manifests：紫色次要键、提交键不变、白底弹窗；③ How to use 同宽 ──
  await ctl("man", { role: "staff", fail401: false, fail: false, prefsFail: false, cfm404: false, prefs: { bus: null, tickets: null } });
  const MAN = "document.querySelector('table tbody tr')";
  const readMan = () => {
    const out = { sec: {}, same: {} };
    for (const t of ["Today", "☰ Columns", "↓ Export CSV", "↑ Upload confirmation"]) out.sec[t] = $look($btnT(t));
    for (const t of ["Send tour confirmation", "Last Minute Order", "Send message"]) out.same[t] = $look($btnT(t));
    out.clear = $look($btnT("Clear"));
    const how = [...document.querySelectorAll("details")].find((e) => e.textContent.includes("How to use"));
    let card = document.querySelector("table"); while (card.parentElement && card.parentElement.tagName !== "MAIN" && Math.round(parseFloat(getComputedStyle(card).borderTopWidth)) === 0) card = card.parentElement;
    out.paper = $look([...document.querySelectorAll('table')].map((t) => { let e = t; while (e && $rgba(getComputedStyle(e).backgroundColor)[3] < 255) e = e.parentElement; return e; })[0]);
    out.pills = [...document.querySelectorAll('button')].filter((b) => b.getClientRects().length && / pax$/.test(b.textContent.trim()) && !/^(Bus Tour|Tickets)/.test(b.textContent.trim())).map($look);
    out.how = Math.round(how.getBoundingClientRect().width); out.card = Math.round(card.getBoundingClientRect().width);
    return out;
  };
  const man = await both("manifests", "/manifests", MAN, readMan);
  glowPair("Manifests 次要键", man.day.sec, man.night.sec);
  check("Manifests 次要键：平时就是紫边、浅紫字", Object.values(man.day.sec).every((b) => violet(b?.line) && violet(b?.color)), J(man.day.sec));
  check("提交键和 Last Minute Order：两种主题底色、字色、粗细一样，不发光", Object.keys(man.day.same).every((k) => { const a = man.day.same[k], b = man.night.same[k]; return a && b && near(a.bg, b.bg) && near(a.color, b.color) && a.w === b.w && !b.glow; }), J([man.day.same, man.night.same]));
  check("Clear：中性灰，不紫、不发光", man.day.clear && !violet(man.day.clear.line) && !violet(man.day.clear.color) && !man.day.clear.glow, J(man.day.clear));
  check("白卡片和团名键：平时照旧是浅底、深字", man.day.paper && Math.min(...man.day.paper.bg.slice(0, 3)) > 200 && man.day.pills.length > 0 && man.day.pills.every((b) => Math.min(...b.bg.slice(0, 3)) > 100 && Math.max(...b.color.slice(0, 3)) < 130), J([man.day.paper, man.day.pills]));
  for (const t of ["day", "night"]) check(`Manifests How to use 跟上面的框同宽 · ${t}`, man[t].card > 1000 && Math.abs(man[t].how - man[t].card) <= 1, J([man[t].how, man[t].card]));
  await phoneOk("manifests", "/manifests", MAN);
  {
    const page = await open("/manifests", "day", MAN, PHONE);
    await page.evaluate(() => [...document.querySelectorAll("main button")].find((b) => b.getAttribute("aria-label") === "More actions").click());
    await sleep(200);
    const r = await page.evaluate(() => { const b = $btnT("☰ Columns"), menu = b.parentElement.getBoundingClientRect(); const row = (t) => $btnT(t).getBoundingClientRect(); const more = [...document.querySelectorAll("main button")].find((x) => x.getAttribute("aria-label") === "More actions").getBoundingClientRect(); return { left: menu.left, right: menu.right, w: innerWidth, sameRow: Math.abs((row("Today").top + row("Today").bottom) / 2 - (more.top + more.bottom) / 2) < 6 }; });
    check("手机 390 · Manifests：日期行不换行，⋯ 菜单整个在屏幕里", r.sameRow && r.left >= 0 && r.right <= r.w, J(r));
    await page.close();
  }
  const dlg = await both("manifests-message", "/manifests", MAN, () => {
    const box = [...document.querySelectorAll("[role=dialog]")].pop();
    const paper = [...box.querySelectorAll("*"), box].find((e) => { const c = $rgba(getComputedStyle(e).backgroundColor); return e.getBoundingClientRect().width > 300 && c[3] === 255; });
    return { paper: $look(paper)?.bg, fields: [...box.querySelectorAll('textarea')].map((e) => ({ ...$look(e), scheme: getComputedStyle(e).colorScheme })), btns: [...box.querySelectorAll("button")].filter((b) => b.getClientRects().length && b.textContent.trim()).map($look) };
  }, async (page) => {
    await page.evaluate(() => { document.querySelector("tbody input[type=checkbox]").click(); });
    await sleep(200);
    await page.evaluate(() => $btnT("Send message").click());
    await page.waitForFunction("document.querySelector('[role=dialog] textarea')", { timeout: 20000 });
    await sleep(300);
  });
  check("白底弹窗（Send message）：两种主题都是白底", [dlg.day, dlg.night].every((x) => x.paper && Math.min(...x.paper.slice(0, 3)) > 230), J([dlg.day.paper, dlg.night.paper]));
  check("白底弹窗的 SMS / Email 两个输入框：深字、两种主题一模一样", dlg.day.fields.length === 2 && J(dlg.day.fields) === J(dlg.night.fields) && dlg.night.fields.every((f) => Math.max(...f.color.slice(0, 3)) < 60), J([dlg.day.fields, dlg.night.fields]));
  check("白底弹窗里的按钮：两种主题一模一样，没有紫的、没有发光", dlg.day.btns.length > 1 && J(dlg.day.btns) === J(dlg.night.btns) && !dlg.night.btns.some((b) => violet(b.color) || b.glow), J([dlg.day.btns, dlg.night.btns]).slice(0, 900));

  // ── ② Staff Schedule：8 种颜色 / Off / Leave / 按小时请假没有底色；停用、时间不对的底色还在 ──
  await ctl("sch", { role: "supervisor", tick: null, phase2: true, shiftColors: true, g435: true, g435Inactive: [] });
  const COLORS = ["amber", "rose", "teal", "orange", "grey"];
  for (const c of COLORS) await api("/api/settings/schedule/shift-types", "POST", { key: `n_${c}`, label: `ZZ ${c}`, color: c, sort_order: 50, default_start_time: "08:00", default_end_time: "16:00" });
  const W = "2027-06-06";
  const put = (emp, i, type, s = "08:00", e = "16:00") => ({ date: addDays(W, i), shift_type: type, start_time: s, end_time: e, employee_id: emp });
  const slots = [
    put(1, 0, "open"), put(1, 1, "mid"), put(1, 2, "close"), ...COLORS.slice(0, 4).map((c, i) => put(1, 3 + i, `n_${c}`)),
    put(2, 0, "n_grey"), put(2, 1, "mid", "14:00", "10:00"), put(5, 0, "close"),
  ];
  await api(`/api/schedule/weeks/${W}`, "GET");
  const made = await api(`/api/schedule/weeks/${W}/slots/bulk`, "POST", { replace: true, slots });
  const sick = await api("/api/schedule/time-off", "PUT", { employee_id: 2, dates: [addDays(W, 3)], kind: "sick", note: null });
  await ctl("sch", { publishAs: W });
  await ctl("sch", { g435Inactive: [5] });
  check("（准备）6/6/2027 那周：8 种颜色、一张时间不对、一个停用的人、一天 Sick", made.ok && sick.ok, `${made.status} ${sick.status}`);
  const SCH = `document.querySelector('[data-cell="1|${W}"] [data-slot-id]')`;
  const sch = await both("schedule", `/schedule?week=${W}`, SCH, () => {
    const W0 = "2027-06-06"; const day = (i) => new Date(Date.UTC(2027, 5, 6 + i)).toISOString().slice(0, 10);
    const cell = (e, i, sel = "[data-slot-id]") => $look(document.querySelector(`[data-cell="${e}|${day(i)}"] ${sel}`));
    return {
      plain: { open: cell(1, 0), mid: cell(1, 1), close: cell(1, 2), amber: cell(1, 3), rose: cell(1, 4), teal: cell(1, 5), orange: cell(1, 6), grey: cell(2, 0), Off: cell(2, 2, "[data-off]"), Sick: cell(2, 3, "[data-time-off]") },
      bad: cell(2, 1), dead: cell(5, 0), week: W0,
    };
  });
  const noFill = (name, s) => {
    for (const t of ["day", "night"]) {
      const bad = Object.keys(s[t]).filter((k) => !s[t][k] || s[t][k].bg[3] !== 0 || s[t][k].line[3] < 60);
      check(`${name} · ${t}：底色透明、边框还在`, !bad.length, J(bad.map((k) => [k, s[t][k]])));
    }
    check(`${name}：字色两种主题一样`, Object.keys(s.day).every((k) => near(s.day[k]?.color, s.night[k]?.color, 1)), J([s.day, s.night]).slice(0, 600));
  };
  noFill("8 种班次色 + Off + Sick", { day: sch.day.plain, night: sch.night.plain });
  glowPair("8 种班次色 + Off + Sick", sch.day.plain, sch.night.plain);
  check("8 种班次色的边框颜色各不相同", new Set(["open", "mid", "close", "amber", "rose", "teal", "orange", "grey"].map((k) => J(sch.night.plain[k]?.line))).size === 8, J(sch.night.plain));
  for (const t of ["day", "night"]) {
    const { bad, dead } = sch[t];
    check(`时间不对（2:00 PM – 10:00 AM）的卡 · ${t}：琥珀底还在`, !!bad && bad.bg[3] > 15 && bad.bg[0] > 200 && bad.bg[2] < 90, J(bad));
    check(`停用的人的班 · ${t}：红底、红边还在`, !!dead && dead.bg[3] > 20 && dead.bg[0] > 200 && dead.bg[1] < 110 && dead.line[0] > 200 && dead.line[1] < 110, J(dead));
  }
  check("警告卡：平时就发光，粗细两遍一样", sch.day.dead?.w === sch.night.dead?.w && sch.day.bad?.w === sch.night.bad?.w && sch.night.dead?.glow && sch.night.bad?.glow && sch.day.dead?.glow && sch.day.bad?.glow, J([sch.day.dead, sch.night.dead, sch.day.bad, sch.night.bad]));
  await phoneOk("schedule", `/schedule?week=${W}`, SCH);

  // 按小时请假那条小字
  const HW = "2027-07-04";
  await ctl("sch", { g382Seed: HW });
  const h = await both("schedule-leave", `/schedule?week=${HW}`, "document.querySelector('[data-hourly-leave]')", () => ({ hourly: $look(document.querySelector("[data-hourly-leave]")), leave: $look(document.querySelector("[data-time-off]")) }));
  noFill("按小时请假 + 整天假", h);
  glowPair("按小时请假 + 整天假", h.day, h.night);

  // My schedule 四周：Holiday；How to use 同宽
  const now = new Date(Date.now()); const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now);
  const [yy, mm, dd] = ymd.split("-").map(Number); const W1 = addDays(ymd, -new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay());
  const weeks = [0, 1, 2, 3].map((i) => ({ week_start: addDays(W1, 7 * i), position: i + 1, stage: ["final", "to_confirm", "plan", "plan"][i], status: i ? "draft" : "published", slots: [{ id: 900 + i, date: addDays(W1, 7 * i + 1), shift_type: "mid", start_time: "08:00", end_time: "17:00", employee_id: 5, note: null, updated_by: null, updated_at: null }], time_off: [] }));
  await ctl("sch", { role: "staff", meName: "Anita", myWeeks: weeks, myHolidays: [{ date: addDays(W1, 4), name: "ZZ Test Holiday", actual_date: addDays(W1, 4) }] });
  const HOL = "document.querySelector('[data-holiday-cell]')";
  const my = await both("schedule-staff", "/schedule", HOL, () => {
    const how = [...document.querySelectorAll("details")].find((e) => e.textContent.trim().startsWith("How to use") || e.textContent.includes("How to use"));
    const box = document.querySelector("[data-centered-page]") ?? how?.parentElement;
    const cs = box ? getComputedStyle(box) : null;
    return { cards: { holiday: $look(document.querySelector("[data-holiday-cell]")) }, how: how ? Math.round(how.getBoundingClientRect().width) : 0, box: box ? Math.round(box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) : 0 };
  });
  noFill("Holiday", { day: my.day.cards, night: my.night.cards });
  glowPair("Holiday", my.day.cards, my.night.cards);
  for (const t of ["day", "night"]) check(`排班页 How to use 撑满内容区 · ${t}`, my[t].how > 900 && Math.abs(my[t].how - my[t].box) <= 1, J([my[t].how, my[t].box]));

  // 换班 / 加班申请的黄卡：提醒，底色保留
  await ctl("sc", { reset: true, unavail: false, fail401: false, past: false, published: false, peerAsk: false });
  const req = await both("my-schedule-request", "/my-schedule?week=2026-11-01", "document.querySelector('[data-add-day=\"2026-11-04\"]')", () => ({ card: $look(document.querySelector("[data-req-card]")), slot: $look(document.querySelector("[data-slot]")) }), async (page) => {
    await page.evaluate(() => document.querySelector('[data-add-day="2026-11-04"]').click());
    await page.waitForFunction("document.querySelector('[data-add-shift=open]')");
    await page.evaluate(() => document.querySelector("[data-add-shift=open]").click());
    await page.waitForFunction("document.querySelector('[data-req-card]')");
  });
  for (const t of ["day", "night"]) check(`My schedule 申请中的黄卡 · ${t}：黄底保留；普通班次卡没有底色`, req[t].card?.bg[3] > 50 && req[t].card.bg[0] > 240 && req[t].slot?.bg[3] === 0, J(req[t]));
  await phoneOk("my-schedule", "/my-schedule?week=2026-11-01", "document.querySelector('[data-slot]')");

  // ── ②③ Dashboard 排班块 / Today's team ──
  await ctl("db", { reset: true, fail401: false, failGet: false, notReady: false, now: null, perms: null, me: "lizzie", supervisor: false, admin: false, superadmin: false, notices: true, teamOnline: false, directMsg: false, gates: "open", gateVis: {}, testPerson: true, sections: false, mySection: null, adminEmpty: false, adminWeek: "published" });
  const DB = "document.querySelector('[data-dashboard-schedule] .w-max') && document.querySelector('[data-today-team] [data-team-row]')";
  const readDb = () => {
    const sec = document.querySelector("[data-dashboard-schedule]"), grid = sec.querySelector(".w-max"), cs = getComputedStyle(sec);
    const cards = {}; for (const e of grid.querySelectorAll(".sched-glow")) cards[e.querySelector("b")?.textContent ?? e.textContent.trim()] ??= $look(e);
    const team = {}; for (const e of document.querySelectorAll("[data-today-team] .sched-glow")) team[e.textContent.trim().slice(0, 5)] ??= $look(e);
    const pills = {}; for (const e of document.querySelectorAll("[data-tasks-row] .tag-glow, .db-section .tag-glow")) { const t = e.textContent.trim(); if (/^(Overdue|Due in)/.test(t)) pills[t.slice(0, 7)] ??= $look(e); }
    const nb = document.querySelector('aside[aria-label="Notice"]'), row = nb.querySelector('[data-notice-row]'), rr = row.getBoundingClientRect();
    const notice = { frame: $look(nb), n: row.children.length, fits: [...row.children].slice(0, 3).map((c) => Math.round((rr.right - c.getBoundingClientRect().right) * 10) / 10) };
    return { notice, cards, team, pills, inner: Math.round(sec.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)), grid: Math.round(grid.getBoundingClientRect().width) };
  };
  const db = await both("dashboard-schedule", "/dashboard", DB, readDb);
  check("Notice 有没读的：大框黄边两种主题一样（颜色、粗细）", [db.day, db.night].every((x) => near(x.notice.frame.line, [251, 191, 36, 128], 3)) && db.day.notice.frame.w === db.night.notice.frame.w, J([db.day.notice.frame, db.night.notice.frame]));
  for (const t of ["day", "night"]) check(`Notice 前三张卡在 1440 宽正好放下、不被切 · ${t}`, db[t].notice.n >= 3 && db[t].notice.fits.length === 3 && db[t].notice.fits.every((r) => r >= 0), J(db[t].notice));
  noFill("Dashboard Schedule 格子", { day: db.day.cards, night: db.night.cards });
  glowPair("Dashboard Schedule 格子", db.day.cards, db.night.cards);
  noFill("Today's team 标签", { day: db.day.team, night: db.night.team });
  glowPair("Today's team 标签", db.day.team, db.night.team);
  for (const t of ["day", "night"]) check(`Dashboard Schedule 表撑满大框（1440 宽）· ${t}`, db[t].grid > 900 && Math.abs(db[t].grid - db[t].inner) <= 1, J([db[t].grid, db[t].inner]));
  for (const t of ["day", "night"]) {
    const page = await open("/dashboard", t, DB, { width: 1920, height: 1000 });
    const w = await page.evaluate(readDb);
    check(`Dashboard Schedule 表撑满大框（1920 宽）· ${t}`, w.grid > 1200 && Math.abs(w.grid - w.inner) <= 1, J([w.grid, w.inner]));
    await page.close();
  }
  await phoneOk("dashboard-schedule", "/dashboard", DB);

  // 同一格几种状态叠在一起（现在线上走不到，直接拿 class 组合量）：红的优先，其次删掉的（不发光），再次琥珀。
  {
    const page = await open("/dashboard", "day", "!!document.querySelector('[data-deep] .db-section')");
    const mix = await page.evaluate(() => Object.fromEntries(["off", "off red", "off amber", "red", "amber", "amber red"].map((k) => {
      const e = document.createElement("div");
      e.className = "sched-glow border " + k.split(" ").map((x) => "sched-glow-" + x).join(" ");
      document.querySelector("[data-deep] .db-section").append(e);
      const l = $look(e);
      e.remove();
      return [k, { line: l.line, glow: l.glow }];
    })));
    await page.close();
    const red = (x) => near(x.line, [255, 59, 59, 255]) && x.glow;
    check("叠在一起的警告格：红压过删掉的和琥珀；删掉的压过琥珀、不发光", red(mix["off red"]) && red(mix.red) && red(mix["amber red"]) && !mix.off.glow && !mix["off amber"].glow && J(mix.off) === J(mix["off amber"]) && mix.amber.glow && near(mix.amber.line, [245, 158, 11, 255]), J(mix));
  }
  // 没标 data-deep 的地方平时不变：同样的 class 放在面板外面，不发光、不变紫。
  {
    const page = await open("/dashboard", "day", "!!document.querySelector('[data-deep] .db-section')");
    const out = await page.evaluate(() => ["tag-glow", "sched-glow", "night-tag-glow"].map((c) => { const e = document.createElement("div"); e.className = c + " border"; document.body.append(e); const l = $look(e); e.remove(); return [c, l.glow]; }));
    check("面板外面的小框平时不发光", out.every(([, g]) => !g), J(out));
    // 以前开过预览的浏览器：记着 night 也照平时打开，并且清掉
    await page.evaluate(() => localStorage.setItem("npe_ops_theme", "night"));
    await page.goto(`${APP}/dashboard`, { waitUntil: "domcontentloaded" });
    const old = await page.evaluate(() => [document.documentElement.getAttribute("data-theme"), localStorage.getItem("npe_ops_theme")]);
    check("浏览器里以前记的全深色不再生效，并且清掉", old[0] === null && old[1] === null, J(old));
    await page.goto(`${APP}/dashboard?theme=night`, { waitUntil: "domcontentloaded" });
    const now2 = await page.evaluate(() => [document.documentElement.getAttribute("data-theme"), localStorage.getItem("npe_ops_theme")]);
    await page.goto(`${APP}/dashboard`, { waitUntil: "domcontentloaded" });
    const next = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    check("?theme=night 只管这一次打开，不记住", now2[0] === "night" && now2[1] === null && next === null, J([now2, next]));
    await page.close();
  }
  // ── ④ 边框粗细和改版以前一样（Annie 2026-12-28「只是不改变原来的线条的粗细」）──
  // 下面的数是改版以前（main 466251dc）量的。0.5px 在 1 倍屏上算出来也是 1px，所以另开一个真 2 倍缩放的 Chrome 量。
  {
    const b2 = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox", "--force-device-scale-factor=2"] });
    const all = (n) => [n, n, n, n].join(" ");
    const lines = async (name, url, ready, want, act) => {
      for (const [vn, vp] of [["电脑", PC], ["手机 390", { ...PHONE, deviceScaleFactor: 2 }]]) {
        const page = await b2.newPage();
        page.on("pageerror", (e) => errors.push(e.message));
        await page.evaluateOnNewDocument(HELP);
        await page.setViewport(vp);
        await page.goto(`${APP}${url}`, { waitUntil: "domcontentloaded" });
        try { await page.waitForFunction(ready, { timeout: 60000 }); } catch { check(`${name} · ${vn}：页面画出来`, false, ready); }
        await sleep(700);
        if (act) await act(page);
        const got = await page.evaluate((keys) => Object.fromEntries(keys.map((k) => {
          const find = (s) => s.startsWith("=") ? [...document.querySelectorAll("button, a, input")].filter((e) => e.getClientRects().length && (e.getAttribute("aria-label") || e.textContent).trim().startsWith(s.slice(1))) : [...document.querySelectorAll(s)];
          return [k, [...new Set(find(k).map((e) => ["Top", "Right", "Bottom", "Left"].map((x) => getComputedStyle(e)["border" + x + "Width"]).join(" ")))]];
        })), Object.keys(want));
        const bad = Object.keys(want).filter((k) => J(got[k]) !== J([].concat(want[k])) && !(vn !== "电脑" && !got[k].length));
        check(`边框粗细 · ${name} · ${vn}：跟改版以前一样（${Object.values(got).filter((v) => v.length).length} 处）`, !bad.length, J(bad.map((k) => [k, want[k], got[k]])));
        await page.close();
      }
    };
    await ctl("man", { role: "staff", fail401: false, fail: false, prefsFail: false, cfm404: false, prefs: { bus: null, tickets: null } });
    await lines("Manifests", "/manifests", MAN, {
      "[aria-label='Previous day']": all("0.5px"), "[aria-label='Manifest date']": all("0.5px"), "[aria-label='Next day']": all("0.5px"),
      "=Today": all("1px"), "=☰ Columns": all("1px"), "=↓ Export CSV": all("1px"), "=↑ Upload confirmation": all("1px"), "=Clear": all("1px"),
      "[role=tab]": all("1px"), "input[placeholder^='Search order']": all("1px"),
      "[data-shortcut-strip] .tag-glow": all("1px"),
    });
    await ctl("dr", { role: "superadmin", shortcuts: J(["tracking_widget", "dispatch", "forecast", "manifests", "schedule"]) });
    await lines("Dashboard", "/dashboard", LANES, { ".db-section": all("1px"), ".db-section[data-shortcut-strip] .tag-glow": all("1px"), "main .tag-glow": all("1px") });
    await ctl("sch", { role: "supervisor", meName: null, myWeeks: null, myHolidays: null, g435Inactive: [5] });
    await lines("Staff Schedule", `/schedule?week=${W}`, SCH, { ".sched-glow:not(.sched-glow-red)": all("1px"), ".sched-glow-red": all("2px"), "=This week": all("1px"), "=Next week": all("1px"), "=My schedule": all("1px") });
    await ctl("sc", { reset: true, unavail: false, fail401: false, past: false, published: false, peerAsk: false });
    await lines("My schedule", "/my-schedule?week=2026-11-01", "document.querySelector('[data-slot]')", { "=This week": all("1px"), "=Next week": all("1px"), "[data-slot]": all("1px") });
    await lines("一周确认页", "/schedule/confirm/link/tok-abc", "document.querySelector('.sched-glow')", { ".sched-glow": all("1px"), "=Looks good": all("1px"), "=Send my changes": all("1px") });
    await b2.close();
  }

  // ── ⑤ 深色乙类 16 页（Annie 2026-12-28「今晚做完深色乙类16页」）──
  // 每页平时（day）打开：① 次要键（DEEP_PILL）紫边、浅紫字、发光，day / night 一模一样；
  // ② 边框粗细不变：同一个 DOM 先量一遍，再把 data-deep 拿掉（= 改版以前的样子）量一遍，每个元素逐个比，电脑 + 手机都是真 2 倍缩放。
  {
    const b2 = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox", "--force-device-scale-factor=2"] });
    const PILL = "deep:border-violet-400/90";
    const B2 = [
      // [名字, 网址, 模拟, ctl, 最少几个紫边键]
      ["7 Days Forecast", "/forecast", "fc", {}, 1],
      ["Daily Operation Report", "/daily-report", "dor", {}, 0],
      ["Morning Pickup Tracking", "/morning-pickup/tracking", "mt", {}, 1],
      ["几周确认页", "/schedule/confirm/period/tok-abc?start=2026-11-01&weeks=3", "sc", { reset: true, unavail: false, fail401: false, past: false, published: false, peerAsk: false }, 1],
      ["Forms", "/forms", "cp", {}, 0],
      ["Quotation", "/quotation", "pt", {}, 1],
      ["单张报价", "/quotation/private-tour/15", "pt", {}, 1],
      ["Quotation Library", "/quotation/private-tour/library", "pt", {}, 1],
      ["My Workspace", "/workspace", "ws", {}, 1],
      ["Workspace 单张", "/workspace/1042", "ws", {}, 1],
      ["Public Mailboxes", "/settings/public-mailboxes", "flt", {}, 1],
      ["Notifications", "/settings/notifications", "ns", {}, 0], // 自己的紫边键只在编辑时出现；看得见的变化是 Visible to 选中的小框发光，下面单独查
      ["Navigation", "/settings/navigation", "dr", { role: "superadmin" }, 1],
      ["Dispatch", "/dispatch", "da", {}, 1],
      ["单团 Bus Manifest", "/dispatch/manifest?date=2026-10-05&tour=3", "mf", {}, 1],
      ["Content Studio", "/settings/content-studio", "cs", {}, 0],
    ];
    const openB2 = async (url, vp, theme) => {
      const page = await b2.newPage();
      page.on("pageerror", (e) => errors.push(e.message));
      await page.evaluateOnNewDocument(HELP);
      await page.setViewport(vp);
      await page.goto(`${APP}${url}${theme ? `${url.includes("?") ? "&" : "?"}theme=${theme}` : ""}`, { waitUntil: "domcontentloaded" });
      try { await page.waitForFunction("!!document.querySelector('[data-deep]') && !!document.querySelector('main')", { timeout: 60000 }); } catch { check(`${url}：页面画出来`, false); }
      await page.waitForNetworkIdle({ idleTime: 600, timeout: 15000 }).catch(() => {});
      await page.addStyleTag({ content: "*,*::before,*::after{transition:none!important;animation:none!important}" });
      await sleep(500);
      return page;
    };
    const readPills = (pill) => [...document.querySelectorAll("[data-deep] *")].filter((e) => typeof e.className === "string" && e.className.includes(pill) && e.getClientRects().length).map($look);
    for (const [name, url, mock, up, min] of B2) {
      await ctl(mock, up);
      const seen = [];
      for (const [vn, vp] of [["电脑", { ...PC, deviceScaleFactor: 2 }], ["手机 390", { ...PHONE, deviceScaleFactor: 2 }]]) {
        const page = await openB2(url, vp);
        const pills = await page.evaluate(readPills, PILL);
        seen.push(...pills);
        if (vn !== "电脑") {
          // 有的页面紫边键只在手机上出现（Public Mailboxes 的 sm:hidden 键），电脑 + 手机合起来数
          check(`乙类 · ${name}：平时就有紫边次要键（电脑 + 手机 ${seen.length} 个，至少 ${min}）`, seen.length >= min, J(seen.length));
          check(`乙类 · ${name}：紫边键都是紫边、浅紫字、发光`, seen.every((b) => violet(b.line) && violet(b.color) && b.glow), J(seen.filter((b) => !(violet(b.line) && violet(b.color) && b.glow))).slice(0, 600));
        }
        const r = await page.evaluate(() => {
          const els = () => [...document.body.querySelectorAll("*")].filter((e) => !["SCRIPT", "STYLE", "NEXTJS-PORTAL"].includes(e.tagName) && !e.closest("svg *"));
          const w = () => els().map((e) => { const s = getComputedStyle(e); return { t: (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().replace(/\s+/g, " ").slice(0, 30), w: ["Top", "Right", "Bottom", "Left"].map((k) => s["border" + k + "Width"]).join(" ") + (s.outlineStyle === "none" ? "" : " ol " + s.outlineWidth) }; });
          const now = w();
          const wraps = [...document.querySelectorAll("[data-deep]")];
          wraps.forEach((e) => e.removeAttribute("data-deep"));
          document.body.offsetHeight;
          const before = w();
          wraps.forEach((e) => e.setAttribute("data-deep", ""));
          const diff = now.length !== before.length ? [`个数 ${before.length}→${now.length}`] : now.map((x, i) => x.w !== before[i].w ? `${x.t}: ${before[i].w} → ${x.w}` : null).filter(Boolean);
          return { n: now.length, bordered: now.filter((x) => x.w !== "0px 0px 0px 0px").length, diff };
        });
        check(`乙类边框粗细 · ${name} · ${vn}：拿掉深色前后逐个一样（${r.bordered} 个有边框）`, r.n > 20 && r.diff.length === 0, J(r.diff.slice(0, 8)));
        await page.close();
      }
      // day / night 两遍紫边键一模一样（night 是旧的全深色预览，两边都该是 v5 的样子）
      const dn = {};
      for (const th of ["day", "night"]) { const page = await openB2(url, { ...PC, deviceScaleFactor: 2 }, th); dn[th] = await page.evaluate(readPills, PILL); await page.close(); }
      check(`乙类 · ${name}：紫边键 day / night 一模一样`, dn.day.length === dn.night.length && dn.day.every((b, i) => J(b) === J(dn.night[i])), J([dn.day.length, dn.night.length, dn.day.find((b, i) => J(b) !== J(dn.night[i]))]).slice(0, 600));
    }
    {
      await ctl("ns", {});
      const page = await openB2("/settings/notifications", { ...PC, deviceScaleFactor: 2 });
      const on = await page.evaluate(() => ["Everyone", "Admins"].map((t) => [...document.querySelectorAll("[data-deep] button")].filter((b) => b.textContent.trim() === t && b.getClientRects().length).map($look).filter((b) => b.color[1] > 150 && b.color[2] < 160)).flat());
      check(`乙类 · Notifications Visible to 选中的 Everyone / Admins：平时发光（${on.length} 个）`, on.length > 0 && on.every((b) => b.glow), J(on).slice(0, 400));
      await page.close();
    }
    // Content Studio 首页的小标签发光；Staff Schedule 的 This week / Next week 紫边、‹ › 中性（乙类出图时请 Annie 看）
    {
      await ctl("cs", {});
      const page = await openB2("/settings/content-studio", { ...PC, deviceScaleFactor: 2 });
      const tags = await page.evaluate(() => [...document.querySelectorAll("[data-deep] .tag-glow")].filter((e) => e.getClientRects().length).map($look));
      check(`乙类 · Content Studio 小标签：平时发光（${tags.length} 个）`, tags.length > 0 && tags.every((t) => t.glow), J(tags).slice(0, 400));
      await page.close();
    }
    {
      await ctl("sch", { role: "supervisor", meName: null, myWeeks: null, myHolidays: null, g435Inactive: [5] });
      const page = await openB2(`/schedule?week=${W}`, { ...PC, deviceScaleFactor: 2 });
      const s = await page.evaluate(() => ({ week: ["This week", "Next week"].map((t) => $look($btnT(t))), nav: [...document.querySelectorAll("main button, main a")].filter((e) => /^[‹›]$/.test(e.textContent.trim()) && e.getClientRects().length).map($look) }));
      check("乙类 · Staff Schedule This week / Next week：紫边、浅紫字、发光", s.week.every((b) => b && violet(b.line) && violet(b.color) && b.glow), J(s.week));
      check("乙类 · Staff Schedule ‹ ›：中性，不紫、不发光", s.nav.length >= 2 && s.nav.every((b) => !violet(b.line) && !violet(b.color) && !b.glow), J(s.nav));
      await page.close();
    }
    await b2.close();
  }
  await browser.close();
  check("没有页面报错", errors.length === 0, J(errors.slice(0, 3)));
  console.log(failures ? `${failures} FAILED` : `${ran}/${ran} passed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
