// G368 preview 截图（12-02，后端 2c 契约；前端窗口 11）：Send to drivers & guides 红框 + 灰键、确认框里被挡的团车（缺导游）、
// 两份 How to use 新加的那条。只连本机 da-mock。
// 用法：先起 da-mock（MOCK_PORT）和 next dev（API_PROXY_TARGET 指向它），然后
//   APP_URL=http://localhost:3311 MOCK_PORT=8911 node g368-shots.js <输出目录>
const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer-core");

const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = `http://127.0.0.1:${Number(process.env.MOCK_PORT) || 8799}`;
const OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });
const ctl = (b) => fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(b) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BUS_B = { assignment_id: 901, shift: "bus_tour", shift_name: "Bus Tour", tour: "West Rim Bus Tour", bus_label: "B", van: "2056", driver: "GIA", missing: ["guide"], labels: ["No guide (pick a guide or Driver & Guide)"] };
const BUS_A = { assignment_id: 902, shift: "bus_tour", shift_name: "Bus Tour", tour: "Antelope Canyon", bus_label: "A", van: null, driver: "BOB", missing: ["bus_no"], labels: ["No bus number"] };
const INCOMPLETE = [BUS_B, BUS_A];
// 2c 更正：按车挡人。GIA 开 Bus B（缺导游）、导游 KEVIN 跟 Bus A（缺车号）⇒ 这两位不能勾，其余照发。
const PEOPLE = { "hr:2": [BUS_B], "hr:21": [BUS_A] };

(async () => {
  const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-sandbox"] });
  const VIEW = { pc: { width: 1280, height: 900 }, phone: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };
  const errors = [];
  async function page(dev, url) {
    const p = await browser.newPage();
    p.on("pageerror", (e) => errors.push(e.message));
    await p.setViewport(VIEW[dev]);
    await p.goto(`${APP}${url}`, { waitUntil: "domcontentloaded", timeout: 180000 });
    await p.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
    return p;
  }
  async function shotEl(p, sel, file) {
    const el = await p.waitForSelector(sel, { timeout: 60000 });
    await el.evaluate((e) => e.scrollIntoView({ block: "start" }));
    await sleep(400);
    await el.screenshot({ path: path.join(OUT, file) });
    console.log("shot", file);
  }
  for (const dev of ["pc", "phone"]) {
    // ① Send to drivers & guides：两台车不齐 ⇒ 两张表顶上红框、Send texts now 灰
    await ctl({ incomplete: INCOMPLETE, incompletePeople: PEOPLE, driverAllOk: true, tourCar: false, tourCarBlocked: false, g368Guide: false });
    let p = await page(dev, "/dispatch?date=2026-10-05&tab=send");
    await p.waitForSelector("[data-incomplete-block]", { timeout: 90000 });
    await sleep(500);
    await p.evaluate(() => { const d = [...document.querySelectorAll("details")].find((x) => x.textContent.includes("How to use — Send to drivers")); if (d) d.open = true; });
    await shotEl(p, 'section[aria-label="Send to drivers & guides"]', `a-send-drivers-guides-${dev}.png`);
    const st = await p.evaluate(() => [...document.querySelectorAll('section[aria-label="Send to drivers & guides"] button')].filter((b) => b.textContent.includes("Send texts now")).map((b) => b.disabled));
    console.log("send keys disabled:", JSON.stringify(st));
    // 发送结果：发送那一刻后端说 KEVIN 那台车不齐（别人刚改过）⇒ 200 + blocked[]，MARIA 照发。
    try {
      await ctl({ incompletePeople: { "hr:2": [BUS_B] }, sendBlocked: [{ key: "hr:21", name: "KEVIN", why: "Vehicle not complete: Bus A — No bus number", vehicles: [BUS_A] }] });
      await p.click("[data-guide-send]");
      const dlg = await p.waitForSelector('[role="dialog"]', { timeout: 30000 });
      await sleep(500);
      void dlg;
      // 两层框：Text N guides，再「Yes, I need to send for Mon, Oct 5」（不是今天）。
      for (let i = 0; i < 4; i++) {
        const open = await p.evaluate(() => { const d = [...document.querySelectorAll('[role="dialog"]')].pop(); if (!d) return false; const bs = [...d.querySelectorAll("button")].filter((b) => !b.disabled && !/cancel/i.test(b.textContent)); bs[bs.length - 1]?.click(); return true; });
        if (!open) break;
        await sleep(1500);
      }
      await sleep(1200);
      const txt = await p.evaluate(() => [...document.querySelectorAll('section[aria-label="Send to drivers & guides"] [role=alert], section[aria-label="Send to drivers & guides"] [role=status]')].map((e) => e.textContent.trim()).join(" || "));
      console.log("result lines:", txt);
      const el = await p.$('[aria-label="Send to guide"]');
      const box = await el.evaluate((e) => { const r = e.getBoundingClientRect(); return { y: r.top + scrollY }; });
      void box;
      await shotEl(p, 'section[aria-label="Send to drivers & guides"]', `f-guide-result-${dev}.png`);
    } catch (e) { errors.push("result: " + e.message); }
    await ctl({ sendBlocked: null });
    await p.close();

    // ② 客人早班短信：Tour bus pick up 的团车缺导游 ⇒ 车头写后端原话；确认框里「Will NOT be sent」
    await ctl({ incomplete: null, incompletePeople: null, driverAllOk: false, tourCar: true, tourCarBlocked: true, g368Guide: true });
    p = await page(dev, "/dispatch?date=2026-10-05&tab=send");
    await p.waitForSelector("[data-tour-send]", { timeout: 90000 });
    await sleep(800);
    await p.evaluate(() => {
      const d = [...document.querySelectorAll("details")].find((x) => x.textContent.includes("How to use — Morning Relay"));
      if (d) d.open = true;
    });
    const box = await p.evaluateHandle(() => document.querySelector("[data-tour-send]").closest('[role="region"], section'));
    await box.evaluate((e) => e.scrollIntoView({ block: "start" }));
    await sleep(300);
    await box.asElement().screenshot({ path: path.join(OUT, `b-tour-car-${dev}.png`) });
    console.log("shot", `b-tour-car-${dev}.png`);
    await p.click("[data-tour-send]");
    const dlg = await p.waitForSelector('[role="dialog"]', { timeout: 30000 }).catch(() => null);
    if (dlg) {
      await sleep(600);
      await dlg.screenshot({ path: path.join(OUT, `c-tour-car-dialog-${dev}.png`) });
      console.log("shot", `c-tour-car-dialog-${dev}.png`);
    }
    await p.close();

    // ③ Assign › Buses & drivers 的 How to use（手机收在「i」里，只截电脑）
    if (dev === "phone") continue;
    p = await page(dev, "/dispatch?date=2026-10-05");
    await p.waitForSelector("[data-howto-required]", { timeout: 90000 });
    await p.evaluate(() => { const li = document.querySelector("[data-howto-required]"); li.closest("details").open = true; });
    await shotEl(p, "details:has([data-howto-required])", `e-howto-buses-${dev}.png`);
    await p.close();
  }
  await ctl({ incomplete: null, incompletePeople: null, driverAllOk: false, tourCar: false, tourCarBlocked: false, g368Guide: false });
  await browser.close();
  console.log("errors:", JSON.stringify(errors));
})().catch((e) => { console.error(e); process.exit(1); });
