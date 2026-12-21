// G382 请假框（components/hr/schedule-leave）在临时检查页 /zz-g382-leave-harness 上的检查。
// 页面内拦 fetch（不连任何后端）。跑法：先在本 worktree 起 next dev（API_PROXY_TARGET 指向空端口），再
//   APP_URL=http://localhost:3288 node checks/headless/g382-leave-test.js
// 等 53 的总览挂上这些框以后，改成对总览页跑（换成 mock 后端），检查页删掉。
const puppeteer = require("puppeteer-core");

const BASE = process.env.APP_URL || "http://localhost:3288";
let failures = 0;
function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const txt = (p) => p.evaluate(() => document.body.innerText);

async function open(page, d) {
  await page.goto(`${BASE}/zz-g382-leave-harness?d=${d}`, { waitUntil: "networkidle0", timeout: 120000 });
  await page.waitForSelector('[role="dialog"]', { timeout: 60000 });
}
const disabled = (p, sel) => p.$eval(sel, (b) => b.disabled);
async function selectVal(p, sel, v) {
  await p.$eval(sel, (el, v) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setter.call(el, v);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, v);
  await sleep(150);
}
const calls = (p) => p.evaluate(() => window.__calls);
const out = (p) => p.evaluate(() => window.__out);

(async () => {
  const browser = await puppeteer.launch({
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // 检查页的班在 2026-11-26 至 12-08；请假框「过去的日子不提醒」按今天算 ⇒ 把页面时钟定在 2026-11-25（LA 白天），空档红框才算得出来。
  await page.evaluateOnNewDocument(() => {
    const R = Date;
    const off = new R("2026-11-25T18:00:00Z").getTime() - R.now();
    window.__fakeNow = true;
    // eslint-disable-next-line no-global-assign
    Date = class extends R {
      constructor(...a) { super(...(a.length ? a : [R.now() + off])); }
      static now() { return R.now() + off; }
    };
  });

  /* 1. 按小时，已发布周（Q2 A） */
  await open(page, "hour");
  let t = await txt(page);
  check("hour: title", t.includes("Leave request · Nadia"));
  check("hour: published label", t.includes("This week is published"));
  check("hour: asked line", t.includes("Asked Nov 23 · You are their manager · “Doctor appointment”"), t.match(/Asked[^\n]*/)?.[0]);
  check("hour: kind shows Leave (Q8)", await page.$eval("select", (s) => s.selectedOptions[0].textContent === "Leave"));
  check("hour: need cover red box", !!(await page.$("[data-need-cover]")), t.match(/Nobody else is on[^\n]*/)?.[0]);
  check("hour: Approve grey until cover picked", await disabled(page, "[data-leave-approve]"));
  const opts = await page.$$eval("[data-cover-select] option", (o) => o.map((x) => ({ t: x.textContent, d: x.disabled })));
  check("hour: Lizzie (Close 4–9:30) greyed with reason", opts.some((o) => o.d && o.t.startsWith("Lizzie — Already on Close")), JSON.stringify(opts));
  check("hour: Jing (off) pickable", opts.some((o) => !o.d && o.t.startsWith("Jing · Off that day")));
  check("hour: test person not listed", !opts.some((o) => o.t.includes("ZZ Test")));
  check("hour: Adds Close … Cover for Nadia (Q12)", t.includes("Close 3:00–5:00 PM") && t.includes("“Cover for Nadia”"));
  await selectVal(page, "[data-cover-select]", "4");
  check("hour: Approve enabled after cover", !(await disabled(page, "[data-leave-approve]")));
  await page.type('input[maxlength="120"]', "Back by 4 please");
  await page.click("[data-leave-approve]");
  await sleep(400);
  let c = (await calls(page)).pop();
  check("hour: POST approve", c && c.url.endsWith("/leave-requests/71/approve") && c.method === "POST");
  check("hour: body cover + note, no adjust", c && c.body.cover?.employee_id === 4 && c.body.note === "Back by 4 please" && !c.body.adjust, JSON.stringify(c?.body));

  /* 1b. 调整（Q11） */
  await open(page, "hour");
  await selectVal(page, 'select[aria-label="To"]', "16:00");
  check("adjust: Approve grey while asking would-gap", await disabled(page, "[data-leave-approve]"));
  await sleep(700);
  {
    const wg = (await calls(page)).filter((x) => x.url.includes("/would-gap"));
    const q = wg.length ? new URL(wg[wg.length - 1].url, BASE).searchParams : null;
    check("adjust: asks GET leave-requests/71/would-gap?date=2026-11-27&start_time=15:00&end_time=16:00 (one call after the pause)", wg.length === 1 && wg[0].method === "GET" && wg[0].url.includes("/leave-requests/71/would-gap?") && q.get("date") === "2026-11-27" && q.get("start_time") === "15:00" && q.get("end_time") === "16:00", JSON.stringify(wg));
    check("adjust: backend gap ⇒ cover picker + Approve grey", !!(await page.$("[data-cover-select]")) && (await disabled(page, "[data-leave-approve]")));
  }
  t = await txt(page);
  check("adjust: yellow changed-from", !!(await page.$("[data-adjusted]")) && t.includes("Changed from Fri 11/27 3:00–5:00 PM (Leave)") && t.includes("approved as Fri 11/27 3:00–4:00 PM (Leave)"));
  await selectVal(page, "[data-cover-select]", "4");
  await page.click("[data-leave-approve]");
  await sleep(400);
  c = (await calls(page)).pop();
  check("adjust: body.adjust", c && c.body.adjust?.end_time === "16:00" && c.body.adjust.start_time === "15:00" && c.body.adjust.kind === "personal", JSON.stringify(c?.body));

  /* 1b2. would-gap：后端说没空档 / 400 / 409（后端 86：前端不另算） */
  await open(page, "hour");
  await page.evaluate(() => (window.__wg = { status: 200, body: { would_gap: [] } }));
  await selectVal(page, 'select[aria-label="From"]', "15:30");
  await sleep(700);
  check("would-gap []: no cover picker, Approve enabled", !(await page.$("[data-cover-select]")) && !(await disabled(page, "[data-leave-approve]")));
  await page.evaluate(() => (window.__wg = { status: 400, body: { detail: "Pick times on the hour or half hour." } }));
  await selectVal(page, 'select[aria-label="To"]', "16:30");
  await sleep(700);
  t = await txt(page);
  check("would-gap 400: backend text in the red box, Approve grey", t.includes("Pick times on the hour or half hour.") && (await disabled(page, "[data-leave-approve]")), t.match(/Pick[^\n]*/)?.[0]);
  await page.evaluate(() => (window.__wg = { status: 409, body: { detail: { detail: "Someone already decided this request.", code: "already_decided" } } }));
  await selectVal(page, 'select[aria-label="To"]', "17:00");
  await selectVal(page, 'select[aria-label="From"]', "16:00");
  await sleep(700);
  t = await txt(page);
  check("would-gap 409: backend text in the red box, Approve grey", t.includes("Someone already decided this request.") && (await disabled(page, "[data-leave-approve]")));
  {
    const n = (await calls(page)).filter((x) => x.url.includes("/would-gap")).length;
    check("would-gap: quick changes ⇒ one call per pause (3)", n === 3, `n=${n}`);
  }

  /* 1c. 后端 409 原话 */
  await open(page, "hour");
  await page.evaluate(() => (window.__fail = "This change breaks a schedule rule, so it wasn't saved."));
  await selectVal(page, "[data-cover-select]", "4");
  await page.click("[data-leave-approve]");
  await sleep(500);
  t = await txt(page);
  check("409: red box with backend text, dialog stays", t.includes("This change breaks a schedule rule") && !!(await page.$('[role="dialog"]')));

  /* 2. 按小时，草稿周：不要顶班 */
  await open(page, "hourdraft");
  t = await txt(page);
  check("hour draft: no cover select", !(await page.$("[data-cover-select]")));
  check("hour draft: yellow gap note", !!(await page.$("[data-draft-gap]")), t.match(/This leaves[^\n]*/)?.[0]);
  check("hour draft: Approve enabled", !(await disabled(page, "[data-leave-approve]")));

  /* 2b. 草稿周 → 挪到页面没读的已发布周（fe 11-26）：只读 GET range?weeks=1 查周状态，不建周；查到以后要选顶班 */
  await open(page, "hourdraft");
  await page.$eval('input[aria-label="Date"]', (el) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, "2026-12-22");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  check("move to unloaded week: Approve grey while checking", await disabled(page, "[data-leave-approve]"));
  await sleep(900);
  {
    const cs = await calls(page);
    const rg = cs.filter((x) => x.url.includes("/api/schedule/range?"));
    const q = rg.length ? new URL(rg[0].url, BASE).searchParams : null;
    check("move to unloaded week: one read-only GET range?from=2026-12-20&weeks=1, no GET weeks/{w}", rg.length === 1 && rg[0].method === "GET" && q.get("from") === "2026-12-20" && q.get("weeks") === "1" && !cs.some((x) => x.url.includes("/api/schedule/weeks/")), JSON.stringify(cs.map((x) => x.method + " " + x.url)));
    t = await txt(page);
    check("move draft → published week: cover picker shows, published label, Approve grey", !!(await page.$("[data-cover-select]")) && t.includes("This week is published") && (await disabled(page, "[data-leave-approve]")), t.match(/This (week|leaves).*/)?.[0]);
  }

  /* 3. 按天，草稿周（Q1 A） */
  await open(page, "day");
  t = await txt(page);
  check("day: 2 shifts listed", (await page.$$("[data-move-slot]")).length === 2);
  check("day: nothing given yet ⇒ button Approve (no Move shifts wording)", (await page.$eval("[data-leave-approve]", (b) => b.textContent)) === "Approve" && !t.includes("Move shifts"));
  check("day: disabled until handled", await disabled(page, "[data-leave-approve]"));
  const s1 = await page.$$eval("[data-move-slot] select", (ss) => ss.map((s) => [...s.options].map((o) => ({ v: o.value, t: o.textContent, d: o.disabled }))));
  check("day draft: first option after Choose… is Not needed", s1.every((os) => os[0].t === "Choose…" && os[1].t === "Not needed" && os[1].v === "delete" && !os[1].d), JSON.stringify(s1[0].slice(0, 3)));
  check("day draft: no Nobody (delete), no option text with delete", !s1.flat().some((o) => /delete|nobody/i.test(o.t)), JSON.stringify(s1[0]));
  check("day: yellow bar shows both choices", t.includes("Jing has 2 shifts on these days. Give each one to someone, or choose Not needed if nobody has to work it, then approve."), t.match(/Jing has[^\n]*/)?.[0]);
  check("day: no delete text in dialog", !/delete/i.test(await page.$eval('[role="dialog"]', (d) => d.innerText)));
  check("day: Anita greyed on Mon (has Close)", s1[0].some((o) => o.d && o.t.startsWith("Anita — Already on Close")), JSON.stringify(s1[0]));
  const sels = await page.$$("[data-move-slot] select");
  const firstSel = await sels[0].evaluate((s) => s.getAttribute("aria-label"));
  const secondSel = await sels[1].evaluate((s) => s.getAttribute("aria-label"));
  // 两个都 Not needed ⇒ 按钮写 Approve
  await selectVal(page, `select[aria-label="${firstSel}"]`, "delete");
  await selectVal(page, `select[aria-label="${secondSel}"]`, "delete");
  check("day: all Not needed ⇒ button Approve", (await page.$eval("[data-leave-approve]", (b) => b.textContent)) === "Approve" && !(await disabled(page, "[data-leave-approve]")));
  await selectVal(page, `select[aria-label="${firstSel}"]`, "3");
  check("day: 1 given + 1 Not needed ⇒ Move 1 shift and approve", (await page.$eval("[data-leave-approve]", (b) => b.textContent)) === "Move 1 shift and approve");
  {
    const red = await page.$eval("[data-delete-gap]", (d) => d.innerText).catch(() => "");
    check("day draft: Not needed gap red note (preview wording)", /^Tue 12\/8: with the Mid shift not needed, .+ has nobody on\. It shows under Gaps after you approve\.$/.test(red) && !/delet/i.test(red), red);
  }
  check("day: enabled when all handled (draft gap doesn't block)", !(await disabled(page, "[data-leave-approve]")));
  await page.click("[data-leave-approve]");
  await sleep(400);
  c = (await calls(page)).pop();
  check("day: body.shifts give + delete (Not needed sends action delete)", c && c.body.shifts?.length === 2 && c.body.shifts[0].action === "give" && c.body.shifts[0].employee_id === 3 && c.body.shifts[1].action === "delete" && !("employee_id" in c.body.shifts[1]), JSON.stringify(c?.body));

  // 都给人 ⇒ Move 2 shifts and approve；没选完 ⇒ 按已给人数显示、灰着、提示照旧
  await open(page, "day");
  {
    const ss = await page.$$("[data-move-slot] select");
    const lab = async (x) => x.evaluate((s) => s.getAttribute("aria-label"));
    await selectVal(page, `select[aria-label="${await lab(ss[0])}"]`, "3");
    check("day: 1 of 2 chosen ⇒ Move 1 shift and approve, grey, tooltip unchanged", (await page.$eval("[data-leave-approve]", (b) => b.textContent)) === "Move 1 shift and approve" && (await disabled(page, "[data-leave-approve]")) && (await page.$eval("[data-leave-approve]", (b) => b.title)) === "Choose what happens to each shift first");
    await selectVal(page, `select[aria-label="${await lab(ss[1])}"]`, "3");
    check("day: all given ⇒ Move 2 shifts and approve", (await page.$eval("[data-leave-approve]", (b) => b.textContent)) === "Move 2 shifts and approve");
  }

  /* 3b. 按天，已发布周：也有 Not needed（12-14）；留空档、不在 Allow gaps ⇒ Approve 灰 */
  await open(page, "daypub");
  const s2 = await page.$$eval("[data-move-slot] select option", (o) => o.map((x) => ({ v: x.value, t: x.textContent })));
  check("day published: Not needed option (value delete) right after Choose…", s2[1]?.t === "Not needed" && s2[1]?.v === "delete" && !s2.some((o) => /delete|nobody/i.test(o.t)), JSON.stringify(s2));
  t = await txt(page);
  check("day published: yellow bar shows both choices", t.includes("Nadia has 1 shift on this day. Give each one to someone, or choose Not needed if nobody has to work it, then approve."), t.match(/Nadia has[^\n]*/)?.[0]);
  check("day published: tooltip choose first while unhandled", (await page.$eval("[data-leave-approve]", (b) => b.title)) === "Choose what happens to each shift first" && (await disabled(page, "[data-leave-approve]")));
  {
    const sel = await page.$eval("[data-move-slot] select", (s) => s.getAttribute("aria-label"));
    await selectVal(page, `select[aria-label="${sel}"]`, "delete");
  }
  {
    const red = await page.$eval("[data-delete-gap]", (d) => d.innerText).catch(() => "");
    check("day published: red note (hint only) says approving will be refused", red === "Fri 11/27: with the Close shift not needed, 12:00–4:00 PM has nobody on. This week is published: if nobody else is on then, approving will be refused — give this shift to someone instead.", red);
  }
  check("day published: Approve enabled (gap only judged by backend), no extra tooltip", (await page.$eval("[data-leave-approve]", (b) => b.textContent)) === "Approve" && !(await disabled(page, "[data-leave-approve]")) && !(await page.$eval("[data-leave-approve]", (b) => b.title)));
  await page.evaluate(() => { window.__gapBlock = [{ date: "2026-11-27", start_time: "12:00", end_time: "16:00" }]; });
  await page.click("[data-leave-approve]");
  await sleep(500);
  c = (await calls(page)).pop();
  check("day published: Approve sends action delete", c && c.url.endsWith("/leave-requests/74/approve") && c.body.shifts?.length === 1 && c.body.shifts[0].action === "delete", JSON.stringify(c));
  t = await txt(page);
  check("day published: backend 409 text + span in bottom red box, no Got it", t.includes("This change would leave a gap in coverage, so it wasn't saved.") && t.includes("• Fri 11/27 12:00–4:00 PM") && !(await page.$("[data-gap-ack-box]")), t.match(/This change[\s\S]{0,160}/)?.[0]);
  {
    const sel = await page.$eval("[data-move-slot] select", (s) => s.getAttribute("aria-label"));
    await selectVal(page, `select[aria-label="${sel}"]`, "4");
    check("day published: give instead ⇒ red note gone, Move 1 shift and approve enabled", !(await page.$("[data-delete-gap]")) && (await page.$eval("[data-leave-approve]", (b) => b.textContent)) === "Move 1 shift and approve" && !(await disabled(page, "[data-leave-approve]")));
  }

  /* 3b2. 按天，已发布周 + Allow gaps：Not needed 留空档 ⇒ 照批 + Got it */
  await open(page, "daypuballow");
  {
    const sel = await page.$eval("[data-move-slot] select", (s) => s.getAttribute("aria-label"));
    await selectVal(page, `select[aria-label="${sel}"]`, "delete");
    const red = await page.$eval("[data-delete-gap]", (d) => d.innerText).catch(() => "");
    check("day allow gaps: red note says approve, then press Got it", /^Fri 11\/27: with the Close shift not needed, 12:00–4:00 PM has nobody on\. This day is in an Allow gaps rule: approve, then press Got it\.$/.test(red), red);
    check("day allow gaps: Approve enabled", !(await disabled(page, "[data-leave-approve]")));
  }
  await page.evaluate(() => { window.__gapAck = [{ date: "2026-11-27", start_time: "12:00", end_time: "16:00" }]; });
  await page.click("[data-leave-approve]");
  await sleep(500);
  c = (await calls(page)).pop();
  check("day allow gaps: body sends action delete", c && c.body.shifts?.length === 1 && c.body.shifts[0].action === "delete", JSON.stringify(c?.body));
  check("day allow gaps: yellow Got it shown, Approve grey", !!(await page.$("[data-gap-ack-got-it]")) && (await disabled(page, "[data-leave-approve]")));
  await page.click("[data-gap-ack-got-it]");
  await sleep(500);
  c = (await calls(page)).pop();
  check("day allow gaps: Got it re-sends with ack_gaps=true, action delete", c && /ack_gaps=true/.test(c.url) && c.body.shifts?.[0]?.action === "delete", JSON.stringify(c));

  /* 3b3. 后端还是拒（例如规则刚关掉）：原话照旧出在底部红框，不加字 */
  await open(page, "daypuballow");
  {
    const sel = await page.$eval("[data-move-slot] select", (s) => s.getAttribute("aria-label"));
    await selectVal(page, `select[aria-label="${sel}"]`, "delete");
  }
  await page.evaluate(() => { window.__gapBlock = [{ date: "2026-11-27", start_time: "12:00", end_time: "16:00" }]; });
  await page.click("[data-leave-approve]");
  await sleep(500);
  t = await txt(page);
  check("day: backend 409 (not acknowledgeable) shown as is + span, no Got it", t.includes("This change would leave a gap in coverage, so it wasn't saved.") && t.includes("• Fri 11/27 12:00–4:00 PM") && !(await page.$("[data-gap-ack-box]")), t.match(/This change[\s\S]{0,160}/)?.[0]);

  /* 3c. Reject */
  await open(page, "daypub");
  await page.click("[data-leave-reject]");
  await sleep(400);
  c = (await calls(page)).pop();
  check("reject: POST reject", c && c.url.endsWith("/leave-requests/74/reject"));

  /* 4. Fill gap */
  await open(page, "fill");
  t = await txt(page);
  check("fill: title", t.includes("Fill gap · Wed 12/2 2:00–4:00 PM"));
  check("fill: why", t.includes("Anita leave 2–4 PM (PTO)") && t.includes("Mid 8:00 AM – 5:00 PM"), t.match(/Why:[^\n]*/)?.[0]);
  const rows = await page.$$eval("[data-candidate]", (r) => r.map((x) => x.innerText.replace(/\s+/g, " ").trim()));
  check("fill: candidates", rows.length === 4, JSON.stringify(rows));
  check("fill: summary", t.includes("Adds Mid 2:00–4:00 PM for") && t.includes("“Cover for Anita”"));
  check("fill: green Add", (await page.$eval("[data-fill-add]", (b) => getComputedStyle(b).backgroundColor)) === "rgb(107, 142, 116)");
  await page.click("[data-fill-add]");
  await sleep(200);
  const o = (await out(page)).pop();
  check("fill: staged create op", o && o.op === "create" && o.shift_type === "mid" && o.start_time === "14:00" && o.end_time === "16:00" && o.note === "Cover for Anita" && o.employee_id, JSON.stringify(o));
  check("fill: no network call", (await calls(page)).length === 0);

  /* 5. Add leave */
  await open(page, "add");
  t = await txt(page);
  check("add: title", t.includes("Add leave · Lizzie · Fri 12/11"));
  const kinds = await page.$$eval("select option", (o) => o.map((x) => x.textContent));
  check("add: types PTO/Sick/Leave", kinds.slice(0, 3).join(",") === "PTO,Sick,Leave", kinds.join(","));
  check("add: hint", t.includes("One leave per person per day. Half-hour steps."));
  await page.evaluate(() => [...document.querySelectorAll("label")].find((l) => l.textContent.trim() === "Hours").querySelector("input").click());
  await sleep(150);
  await selectVal(page, 'select[aria-label="From"]', "09:00");
  await selectVal(page, 'select[aria-label="To"]', "11:00");
  await page.click("[data-add-leave]");
  await sleep(200);
  const e = (await out(page)).pop();
  check("add: staged entry hourly", e && e.start_time === "09:00" && e.end_time === "11:00" && e.kind === "pto" && e.employee_id === 2, JSON.stringify(e));

  await open(page, "addday");
  t = await txt(page);
  check("add all-day on a shift day: blocked", (await disabled(page, "[data-add-leave]")) && t.includes("has a shift on Wed 12/2"));

  /* 6. Leave types */
  await open(page, "types");
  const names = await page.$$eval('[data-type-row] input[aria-label="Name"]', (i) => i.map((x) => x.value));
  check("types: PTO/Sick/Leave", names.join(",") === "PTO,Sick,Leave", names.join(","));
  check("types: Save disabled when nothing changed", await disabled(page, "[data-types-save]"));
  await page.type('input[aria-label="New type"]', "Bereavement");
  await page.click("[data-type-add]");
  await page.click('[aria-label="Sick in use"]');
  await page.click('[aria-label="Move Leave up"]');
  check("types: no call before Save (select then save)", (await calls(page)).length === 0);
  await page.click("[data-types-save]");
  await sleep(500);
  const tc = await calls(page);
  check("types: PUT sick inactive", tc.some((x) => x.method === "PUT" && x.url.endsWith("/sick") && x.body.is_active === false && x.body.sort_order === 3), JSON.stringify(tc.map((x) => [x.method, x.url.split("/").pop(), x.body])));
  check("types: PUT personal sort 2", tc.some((x) => x.method === "PUT" && x.url.endsWith("/personal") && x.body.sort_order === 2));
  check("types: POST Bereavement", tc.some((x) => x.method === "POST" && x.body.label === "Bereavement"));
  check("types: PTO untouched", !tc.some((x) => x.url.endsWith("/pto")));
  t = await txt(page);
  check("types: Saved shown", t.includes("Saved"));

  /* 7. Shift change requests（N1） */
  await open(page, "req");
  t = await txt(page);
  check("req: title", t.includes("Shift change request · Jing"));
  check("req: line", t.includes("Jing asks to swap Mon 12/7 Close with Veronica (Veronica has agreed)."), t.match(/Jing asks[^\n]*/)?.[0]);
  check("req: after line", !!(await page.$("[data-request-after]")));
  check("req: Approve enabled", !(await disabled(page, "[data-request-approve]")));
  await page.click("[data-request-approve]");
  await sleep(400);
  c = (await calls(page)).pop();
  check("req: POST approve", c && c.url.endsWith("/confirmation-requests/81/approve") && c.method === "POST");
  check("req: onDone approved", (await out(page)).pop() === "approved");

  await open(page, "reqrest");
  t = await txt(page);
  check("req rest: red rule + Approve disabled", !!(await page.$("[data-request-rest]")) && (await disabled(page, "[data-request-approve]")), t.match(/can't work[^\n]*/)?.[0]);
  await page.click("[data-request-decline]");
  await sleep(400);
  c = (await calls(page)).pop();
  check("req rest: Decline still works", c && c.url.endsWith("/confirmation-requests/82/decline"));

  await open(page, "reqwait");
  t = await txt(page);
  check("req waiting: no Approve, says waiting", !(await page.$("[data-request-approve]")) && t.includes("Waiting for Veronica to agree"));

  await page.goto(`${BASE}/zz-g382-leave-harness?d=bar`, { waitUntil: "networkidle0" });
  await page.waitForSelector("[data-change-requests-bar]");
  t = await txt(page);
  // leave-prominent L3（Annie 2026-12-20「有未处理的都都挂气泡」）：「· 2」换成红色数字气泡。
  check("bar: count only open ones (red bubble 2)", await page.$eval("[data-change-requests-bar] [data-count-bubble]", (b) => b.textContent === "2" && getComputedStyle(b).backgroundColor === "rgb(220, 53, 69)").catch(() => false) && t.includes("Shift change requests"));
  const items = await page.$$eval("[data-change-request]", (b) => b.map((x) => x.textContent));
  check("bar: newest first", items[0].startsWith("Jing asks to add a Mid shift on Wed 12/9"), JSON.stringify(items));
  await page.click('[data-change-request="81"]');
  check("bar: click opens", (await out(page)).pop() === 81);

  /* 8. phone width */
  await page.setViewport({ width: 390, height: 800 });
  await open(page, "day");
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  check("phone: no horizontal page scroll", sw <= 390, String(sw));

  // 改班栏手机版（e2 2026-11-26）：标题不叠第一条（ab 报）；收起时「+N」整个在栏里、点得到（fe：原来被整行截断截掉）。
  await page.goto(`${BASE}/zz-g382-leave-harness?d=bar`, { waitUntil: "networkidle0" });
  await page.waitForSelector("[data-change-requests-bar]");
  const bar = await page.evaluate(() => {
    const b = document.querySelector("[data-change-requests-bar]");
    const br = b.getBoundingClientRect(), t = b.children[0].getBoundingClientRect();
    const first = b.querySelector("[data-change-request]").getBoundingClientRect();
    const more = b.querySelector("[data-change-requests-more]");
    const m = more ? more.getBoundingClientRect() : null;
    return { titleRight: t.right, firstLeft: first.left, more: more?.textContent, moreIn: !!m && m.width > 0 && m.left >= br.left && m.right <= br.right - 1 && m.left >= first.right - 0.5,
      top: m ? document.elementFromPoint(m.left + m.width / 2, m.top + m.height / 2) === more : false, oneLine: Math.round(first.top) === Math.round(t.top) };
  });
  check("phone bar: title doesn't overlap the first request", bar.titleRight <= bar.firstLeft + 0.5, JSON.stringify(bar));
  check("phone bar: +1 fully inside the bar and on top (tappable)", bar.more === "+1" && bar.moreIn && bar.top, JSON.stringify(bar));
  await page.click("[data-change-requests-more]");
  const shown = await page.$$eval("[data-change-request]", (b) => b.filter((x) => x.getBoundingClientRect().width > 0).length);
  check("phone bar: tapping +1 shows both requests", shown === 2 && !(await page.$("[data-change-requests-more]")), String(shown));

  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : "\nALL PASS");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
