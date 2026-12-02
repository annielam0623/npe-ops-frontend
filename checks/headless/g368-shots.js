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

const INCOMPLETE = [
  { assignment_id: 901, shift: "bus_tour", shift_name: "Bus Tour", tour: "West Rim Bus Tour", bus_label: "B", van: "2056", driver: "GIA", missing: ["guide"], labels: ["No guide (pick a guide or Driver & Guide)"] },
  { assignment_id: 902, shift: "relay", shift_name: "Morning Relay 1st Round", tour: null, bus_label: null, van: null, driver: "FREDDY", missing: ["bus_no"], labels: ["No bus number"] },
];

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
    await ctl({ incomplete: INCOMPLETE, tourCar: false, tourCarBlocked: false, g368Guide: false });
    let p = await page(dev, "/dispatch?date=2026-10-05&tab=send");
    await p.waitForSelector("[data-incomplete-block]", { timeout: 90000 });
    await p.evaluate(() => { const d = [...document.querySelectorAll("details")].find((x) => x.textContent.includes("How to use — Send to drivers")); if (d) d.open = true; });
    await shotEl(p, 'section[aria-label="Send to drivers & guides"]', `a-send-drivers-guides-${dev}.png`);
    const st = await p.evaluate(() => [...document.querySelectorAll('section[aria-label="Send to drivers & guides"] button')].filter((b) => b.textContent.includes("Send texts now")).map((b) => b.disabled));
    console.log("send keys disabled:", JSON.stringify(st));
    await p.close();

    // ② 客人早班短信：Tour bus pick up 的团车缺导游 ⇒ 车头写后端原话；确认框里「Will NOT be sent」
    await ctl({ incomplete: null, tourCar: true, tourCarBlocked: true, g368Guide: true });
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
    await shotEl(p, "details[open]", `d-howto-relay-${dev}.png`).catch((e) => errors.push(String(e)));
    await p.close();

    // ③ Assign › Buses & drivers 的 How to use
    p = await page(dev, "/dispatch?date=2026-10-05");
    await p.waitForSelector("[data-howto-required]", { timeout: 90000 });
    await p.evaluate(() => { const li = document.querySelector("[data-howto-required]"); li.closest("details").open = true; });
    await shotEl(p, "details:has([data-howto-required])", `e-howto-buses-${dev}.png`);
    await p.close();
  }
  await ctl({ incomplete: null, tourCar: false, tourCarBlocked: false, g368Guide: false });
  await browser.close();
  console.log("errors:", JSON.stringify(errors));
})().catch((e) => { console.error(e); process.exit(1); });
