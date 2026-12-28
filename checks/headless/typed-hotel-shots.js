// 用法：MOCK_PORT=8931 MOCK_CTL={"typedHotel":true} node da-mock.js；next dev 指向它；APP_URL=http://localhost:3331 MOCK_PORT=8931 node typed-hotel-shots.js <输出目录>
// Private Tour typed hotel preview shots. Only talks to the local da-mock (ctl.typedHotel).
const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer-core");
const APP = process.env.APP_URL || "http://localhost:3331";
const OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox", "--hide-scrollbars"] });
  const errors = [];
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.setViewport({ width: 1440, height: 1000 });
  await p.goto(`${APP}/dispatch?date=2026-10-23`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await p.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
  await p.waitForSelector('section[data-order="CHDWNB38F"] .vrow', { timeout: 120000 });
  await sleep(2500);
  await p.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
  const card = (n) => `section[data-order="${n}"]`;
  async function shot(sel, file, pad = 0) {
    const el = await p.$(sel);
    await el.evaluate((e) => e.scrollIntoView({ block: "start" }));
    await p.evaluate(() => window.scrollBy(0, -20));
    await sleep(400);
    await el.screenshot({ path: path.join(OUT, file) });
    console.log("shot", file);
  }
  async function shotClip(file, rects) {
    // union of rects in viewport coords
    const x = Math.max(0, Math.min(...rects.map((r) => r.x)) - 12);
    const y = Math.max(0, Math.min(...rects.map((r) => r.y)) - 12);
    const r2 = Math.max(...rects.map((r) => r.x + r.width)) + 12;
    const b2 = Math.max(...rects.map((r) => r.y + r.height)) + 12;
    await p.screenshot({ path: path.join(OUT, file), clip: { x, y, width: r2 - x, height: b2 - y } });
    console.log("shot", file);
  }
  const rect = (sel) => p.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; });

  // 0. Before: the Private Tour order cards + Schedule check
  await shot("[data-private-orders]", "0-private-before.png");
  const sc = await p.evaluate(() => document.querySelector('[aria-label="Schedule check"]')?.innerText || "");
  console.log("schedule before:", sc.replace(/\n+/g, " | "));
  await shot('[aria-label="Schedule check"]', "0-schedule-before.png");

  // 1. Dropdown open on the Private car of CHDWNB38F
  const addSel = `${card("CHDWNB38F")} [data-f="addstop"]`;
  await p.$eval(addSel, (e) => e.scrollIntoView({ block: "center" }));
  await sleep(300);
  await p.click(addSel);
  await p.waitForSelector("[data-select-menu-list]", { timeout: 10000 });
  await sleep(400);
  // scroll the option list to the bottom so "Type a hotel..." shows
  await p.evaluate(() => { [document.querySelector("[data-select-menu-list]"), ...document.querySelectorAll("[data-select-menu-list] *")].forEach((l) => { if (l.scrollHeight > l.clientHeight + 2) l.scrollTop = l.scrollHeight; }); });
  await sleep(300);
  await shotClip("1-dropdown-bottom.png", [await rect(`${card("CHDWNB38F")} .vrow`), await rect("[data-select-menu-list]")]);
  // 1b. Type "Cosmo" in search: no match → yellow note + Type a hotel...
  const search = await p.$('[data-select-menu-list] input');
  if (search) {
    await search.type("Cosmo");
    await sleep(500);
    await shotClip("1b-dropdown-search.png", [await rect(`${card("CHDWNB38F")} .vrow`), await rect("[data-select-menu-list]")]);
  } else console.log("no search box");
  // 2. Choose Type a hotel... → prompt → Cosmopolitan
  let promptText = "";
  p.once("dialog", async (d) => { promptText = d.message(); await d.accept("Cosmopolitan"); });
  await p.evaluate(() => { const o = [...document.querySelectorAll('[role="option"]')].find((x) => x.textContent.trim() === "Type a hotel..."); o.click(); });
  await sleep(800);
  console.log("prompt:", promptText);
  await shot("[data-private-orders]", "2-private-after.png");
  await shot(`${card("CHDWNB38F")}`, "2b-card-typed.png");
  const sc2 = await p.evaluate(() => document.querySelector('[aria-label="Schedule check"]')?.innerText || "");
  console.log("schedule after:", sc2.replace(/\n+/g, " | "));
  await shot('[aria-label="Schedule check"]', "3-schedule-after.png");
  fs.writeFileSync(path.join(OUT, "texts.json"), JSON.stringify({ before: sc, after: sc2, prompt: promptText }, null, 1));

  // 3b. Save the Private Tour block, then read what was posted
  const saved = await p.evaluate(() => { let n = document.querySelector("[data-private-orders]"); while (n && ![...n.querySelectorAll("button")].some((b) => b.textContent.trim() === "Save")) n = n.parentElement; const b = n && [...n.querySelectorAll("button")].find((b) => b.textContent.trim() === "Save"); if (b) b.click(); return !!b; });
  await sleep(3000);
  const log = await (await fetch(`http://127.0.0.1:${Number(process.env.MOCK_PORT) || 8799}/__log`)).json();
  const posts = log.filter((e) => (e.path === "/api/dispatch/section" || e.path === "/api/dispatch/day") && e.body && e.body.rows);
  const last = posts[posts.length - 1];
  console.log("save clicked:", saved, "posted:", last?.path, JSON.stringify(last?.body.rows.map((r) => ({ shift: r.shift, vehicle_id: r.vehicle_id, location_ids: r.location_ids, pickup_typed: r.pickup_typed }))));
  await p.reload({ waitUntil: "domcontentloaded" });
  await p.waitForSelector('section[data-order="CHDWNB38F"] [data-drop-typed]', { timeout: 60000 }).then(() => console.log("after reload: typed chip still there")).catch(() => console.log("after reload: typed chip MISSING"));
  await sleep(1500);
  await p.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});

  // 4. Bus Tour block: its Add hotel menu has no Type a hotel...
  const busSel = '.vrow:has([data-f="bus"])';
  const busAdd = await p.evaluateHandle(() => { const v = [...document.querySelectorAll(".vrow")].find((r) => !r.closest("[data-private-orders]") && r.querySelector('[data-f="bus"]') && r.querySelector('[data-f="addstop"]')); v.scrollIntoView({ block: "center" }); v.setAttribute("data-shot-bus", "1"); return v.querySelector('[data-f="addstop"]'); });
  await sleep(300);
  await busAdd.asElement().click();
  await p.waitForSelector("[data-select-menu-list]", { timeout: 10000 });
  await sleep(300);
  await p.evaluate(() => { [document.querySelector("[data-select-menu-list]"), ...document.querySelectorAll("[data-select-menu-list] *")].forEach((l) => { if (l.scrollHeight > l.clientHeight + 2) l.scrollTop = l.scrollHeight; }); });
  await sleep(300);
  const busOpts = await p.evaluate(() => [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent.trim()));
  console.log("bus options:", busOpts.join(" | "));
  await shotClip("4-bus-dropdown.png", [await rect("[data-shot-bus]"), await rect("[data-select-menu-list]")]);
  await p.keyboard.press("Escape");
  void busSel;

  // 5. How to use
  await p.evaluate(() => { const li = document.querySelector("[data-howto-private-typed-hotel]"); li.closest("details").open = true; li.style.background = "#fff3bf"; });
  await sleep(300);
  await shot("details:has([data-howto-private-typed-hotel])", "5-howto.png");
  const howto = await p.$eval("[data-howto-private-typed-hotel]", (e) => e.textContent.replace(/\s+/g, " ").trim());
  console.log("howto:", howto);

  // 6. Save → what is posted
  await browser.close();
  console.log("errors:", JSON.stringify(errors));
})().catch((e) => { console.error(e); process.exit(1); });
