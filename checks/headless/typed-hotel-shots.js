// Private Tour 手填接客酒店 preview 截图（2026-12-27，只连本机 da-mock）。
// 用法：MOCK_PORT=8931 MOCK_CTL='{"typedHotel":true}' node da-mock.js；next dev 的 API_PROXY_TARGET 指向它；
//   APP_URL=http://localhost:3331 MOCK_PORT=8931 VARIANT=a node typed-hotel-shots.js <输出目录>
//   VARIANT=a = 下拉里一项「Type a hotel...」+ 弹框；VARIANT=b = Add hotel 右边常驻输入框 + 灰字说明（Annie 选的，默认）；a 用 ?typedHotelUi=menu。每次换 VARIANT 先重启 mock。
const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer-core");
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = `http://127.0.0.1:${Number(process.env.MOCK_PORT) || 8799}`;
const VARIANT = process.env.VARIANT || "a";
const OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const card = (n) => `section[data-order="${n}"]`;

(async () => {
  const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox", "--hide-scrollbars"] });
  const errors = [];
  const p = await browser.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.setViewport({ width: 1440, height: 1000 });
  const url = `${APP}/dispatch?date=2026-10-23${VARIANT === "a" ? "&typedHotelUi=menu" : ""}`;
  async function open() {
    await p.goto(url, { waitUntil: "domcontentloaded", timeout: 180000 });
    await p.waitForSelector(`${card("CHDWNB38F")} .vrow`, { timeout: 120000 });
    await sleep(3000);
    await p.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
  }
  const pre = (f) => `${VARIANT}-${f}`;
  async function shot(sel, file) {
    const el = await p.$(sel);
    await el.evaluate((e) => e.scrollIntoView({ block: "start" }));
    await p.evaluate(() => window.scrollBy(0, -140));
    await sleep(400);
    await el.screenshot({ path: path.join(OUT, pre(file)) });
    console.log("shot", pre(file));
  }
  const rect = (sel) => p.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; });
  async function shotClip(file, rects) {
    const x = Math.max(0, Math.min(...rects.map((r) => r.x)) - 12);
    const y = Math.max(0, Math.min(...rects.map((r) => r.y)) - 12);
    const r2 = Math.max(...rects.map((r) => r.x + r.width)) + 12;
    const b2 = Math.max(...rects.map((r) => r.y + r.height)) + 12;
    await p.screenshot({ path: path.join(OUT, pre(file)), clip: { x, y, width: r2 - x, height: b2 - y } });
    console.log("shot", pre(file));
  }
  const scrollMenuBottom = () => p.evaluate(() => [document.querySelector("[data-select-menu-list]"), ...document.querySelectorAll("[data-select-menu-list] *")].forEach((l) => { if (l.scrollHeight > l.clientHeight + 2) l.scrollTop = l.scrollHeight; }));
  const schedule = () => p.evaluate(() => (document.querySelector('[aria-label="Schedule check"]')?.innerText || "").replace(/\n+/g, " | "));
  const typedOf = (n) => p.evaluate((sel) => { const c = document.querySelector(sel); return c.querySelector("[data-drop-typed]")?.textContent.trim() || c.querySelector("[data-f=pickup-typed]")?.value || ""; }, card(n));

  await open();
  console.log("on load, CHDWNB38F typed:", await typedOf("CHDWNB38F"));
  console.log("schedule on load:", await schedule());
  // ① 打开页面、自动配上订单 ⇒ #612 带出 Rezdy 原文（没存）；#41 订单是存过的 ⇒ 不带、照旧 Needs hotel
  await shot("[data-private-orders]", "1-autofill-load.png");
  await shot('[aria-label="Schedule check"]', "1-schedule.png");

  if (VARIANT === "a") {
    const addSel = `${card("CHDWNB38F")} [data-f="addstop"]`;
    await p.$eval(addSel, (e) => e.scrollIntoView({ block: "center" }));
    await sleep(300);
    await p.click(addSel);
    await p.waitForSelector("[data-select-menu-list]");
    await sleep(400);
    await scrollMenuBottom();
    await sleep(300);
    await shotClip("2-dropdown-bottom.png", [await rect(`${card("CHDWNB38F")} .vrow`), await rect("[data-select-menu-list]")]);
    await (await p.$("[data-select-menu-list] input")).type("Cosmo");
    await sleep(500);
    await shotClip("2b-dropdown-search.png", [await rect(`${card("CHDWNB38F")} .vrow`), await rect("[data-select-menu-list]")]);
    let promptText = "", promptDefault = "";
    p.once("dialog", async (d) => { promptText = d.message(); promptDefault = d.defaultValue(); await d.accept("Cosmopolitan"); });
    await p.evaluate(() => [...document.querySelectorAll('[role="option"]')].find((x) => x.textContent.trim() === "Type a hotel...").click());
    await sleep(800);
    console.log("prompt:", promptText, "| default:", promptDefault);
  } else {
    const box = `${card("CHDWNB38F")} [data-f="pickup-typed"]`;
    await p.$eval(box, (e) => e.scrollIntoView({ block: "center" }));
    await p.click(box, { clickCount: 3 });
    await p.keyboard.press("Backspace");
    await p.type(box, "Cosmopolitan");
    await sleep(500);
  }
  console.log("after edit, CHDWNB38F typed:", await typedOf("CHDWNB38F"));
  await shot(card("CHDWNB38F"), "3-card-edited.png");

  // ④ #41 换订单（选 CHDNOCAR1）⇒ 没酒店 ⇒ 带出名单里的 Venetian
  const orderSel = `${card("CHDK70GRP")} .vrow:first-of-type [data-f="order"]`;
  const firstVrow = await p.evaluateHandle((sel) => document.querySelector(sel).querySelector(".vrow"), card("CHDK70GRP"));
  await firstVrow.evaluate((e) => e.setAttribute("data-shot-41", "1"));
  void orderSel;
  await p.$eval("[data-shot-41] [data-f=order]", (e) => e.scrollIntoView({ block: "center" }));
  await p.click("[data-shot-41] [data-f=order]");
  await p.waitForSelector("[data-select-menu-list]");
  await sleep(300);
  await p.evaluate(() => [...document.querySelectorAll('[role="option"]')].find((x) => x.textContent.trim().startsWith("CHDNOCAR1")).click());
  await sleep(1500);
  await p.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
  const moved = await p.evaluate(() => { const c = document.querySelector('section[data-order="CHDNOCAR1"]'); return c ? c.innerText.replace(/\n+/g, " | ") : ""; });
  console.log("CHDNOCAR1 card after pick:", moved);
  await shot(card("CHDNOCAR1"), "4-order-picked.png");
  console.log("schedule after:", await schedule());
  await shot('[aria-label="Schedule check"]', "4-schedule.png");

  if (VARIANT === "b") {
    // 存 + 重开
    const before = (await (await fetch(`${MOCK}/__log`)).json()).length;
    const clicked = await p.evaluate(() => { let n = document.querySelector("[data-private-orders]"); while (n && ![...n.querySelectorAll("button")].some((b) => b.textContent.trim() === "Save")) n = n.parentElement; const b = n && [...n.querySelectorAll("button")].find((b) => b.textContent.trim() === "Save"); if (b) b.click(); return !!b; });
    await sleep(3000);
    const posts = (await (await fetch(`${MOCK}/__log`)).json()).slice(before).filter((e) => e.body && e.body.rows);
    const last = posts[posts.length - 1];
    console.log("save clicked:", clicked, "posted:", last?.path, JSON.stringify(last?.body.rows.map((r) => ({ vehicle_id: r.vehicle_id, order: r.order_number, location_ids: r.location_ids, pickup_typed: r.pickup_typed }))));
    await open();
    console.log("after reload, typed boxes:", await p.evaluate(() => [...document.querySelectorAll("[data-f=pickup-typed]")].map((e) => e.value).join(" / ")));
    console.log("note:", await p.evaluate(() => [...document.querySelectorAll("[data-pickup-typed-note]")].map((e) => e.textContent.trim() + "@" + getComputedStyle(e).color + "/" + getComputedStyle(e).fontSize).join(" ; ")));

    // Bus Tour 对比
    const busAdd = await p.evaluateHandle(() => { const v = [...document.querySelectorAll(".vrow")].find((r) => !r.closest("[data-private-orders]") && r.querySelector('[data-f="bus"]') && r.querySelector('[data-f="addstop"]')); v.scrollIntoView({ block: "center" }); v.setAttribute("data-shot-bus", "1"); return v.querySelector('[data-f="addstop"]'); });
    await sleep(300);
    await busAdd.asElement().click();
    await p.waitForSelector("[data-select-menu-list]");
    await sleep(300);
    await scrollMenuBottom();
    await sleep(300);
    console.log("bus options:", (await p.evaluate(() => [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent.trim()))).join(" | "));
    await shotClip("5-bus-dropdown.png", [await rect("[data-shot-bus]"), await rect("[data-select-menu-list]")]);
    await p.keyboard.press("Escape");

    await p.evaluate(() => { const li = document.querySelector("[data-howto-private-typed-hotel]"); li.closest("details").open = true; li.style.background = "#fff3bf"; });
    await sleep(300);
    await shot("details:has([data-howto-private-typed-hotel])", "6-howto.png");
    console.log("howto:", await p.$eval("[data-howto-private-typed-hotel]", (e) => e.textContent.replace(/\s+/g, " ").trim()));
  }
  if (VARIANT === "b") {
    // 手机 390：框 + 说明不能撑破、整页不能左右晃
    const m = await browser.newPage();
    m.on("pageerror", (e) => errors.push("phone: " + e.message));
    await m.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await m.goto(url, { waitUntil: "domcontentloaded", timeout: 180000 });
    await m.waitForSelector('[data-f="pickup-typed"]', { timeout: 120000 });
    await sleep(3000);
    await m.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
    // 存过、重开后 mock 的简单配单可能把车换到别的订单卡：找框里有字的那台车。
    const info = await m.evaluate(() => {
      const inp = [...document.querySelectorAll("[data-f=pickup-typed]")].find((e) => e.value) || document.querySelector("[data-f=pickup-typed]");
      const v = inp.closest(".vrow");
      v.setAttribute("data-shot-phone", "1");
      const box = inp.getBoundingClientRect();
      const note = v.querySelector("[data-pickup-typed-note]");
      return { value: inp.value, scrollW: document.documentElement.scrollWidth, innerW: innerWidth, boxLeft: Math.round(box.left), boxRight: Math.round(box.right), noteShown: !!note && getComputedStyle(note).display !== "none" };
    });
    console.log("phone:", JSON.stringify(info));
    await m.$eval("[data-shot-phone]", (e) => e.scrollIntoView({ block: "start" }));
    await m.evaluate(() => window.scrollBy(0, -70));
    await sleep(400);
    await m.screenshot({ path: path.join(OUT, pre("7-phone.png")) });
    console.log("shot", pre("7-phone.png"));
  }
  await browser.close();
  console.log("errors:", JSON.stringify(errors));
})().catch((e) => { console.error(e); process.exit(1); });
