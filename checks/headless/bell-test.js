// 顶栏铃铛（Annie 2027-01-01「按推荐，动手」）：位置、谁看得到、点开才拉完整列表、键跟 Dashboard 同一套、手机和键盘。
// 前提：bell-mock.js。截图：SHOT_DIR=目录。
const { cdp, evaluate, waitFor, start, stop, device, goto, shot, sleep } = require("./tab-cdp");
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const DIR = process.env.SHOT_DIR;
const results = [];
const check = (name, ok, detail = "") => { results.push(!!ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== "" ? `  → ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`); };
const ctl = (b) => fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(b) });
const log = async () => (await fetch(`${MOCK}/__log`)).json();
const pic = async (n) => { if (DIR) { await sleep(250); await shot(`${DIR}/${n}.png`); } };
const BELL = "document.querySelector('[data-notice-bell]')";
const PANEL = "document.querySelector('[data-bell-panel]')";
const count = () => evaluate(`return document.querySelector('[data-bell-count]')?.textContent ?? '';`);
const kinds = () => evaluate(`return [...document.querySelectorAll('[data-bell-item]')].map(e => e.dataset.bellItem);`);
const center = (expr) => evaluate(`const r = (${expr}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
async function click(expr) {
  const { x, y } = typeof expr === "string" ? await center(expr) : expr;
  for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  await sleep(150);
}
// tab-cdp 的手机模拟会把鼠标事件转成触摸，dispatchMouseEvent 就不回来了；关掉它，点击照样算。
const phone = async (w, h) => { await device("phone", w, h); await cdp("Emulation.setEmitTouchEventsForMouse", { enabled: false }); };
const key = async (k) => { for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: k === "Escape" ? 27 : 13 }); await sleep(150); };
const btn = (text, root = PANEL) => `[...${root}.querySelectorAll('button')].find(b => b.textContent.trim() === '${text}')`;
const inItem = (kind, text) => `[...document.querySelector('[data-bell-item="${kind}"]').querySelectorAll('button,a')].find(b => b.textContent.trim().startsWith('${text}'))`;
async function open(path, set = {}) {
  await ctl({ reset: true, clearLog: true, ...set });
  await goto(APP + path);
  return waitFor(BELL);
}
const paths = async (p) => (await log()).filter((e) => e.path === p).length;

const PAGES = [
  ["dashboard", "/dashboard", "mt"],
  ["orders", "/orders", "mt"],
  ["morning", "/morning-pickup/tracking", "mt"],
  ["tour", "/tour-confirmation/tracking", "tt"],
  ["tickets", "/tickets-reminder/tracking", "tk"],
];
/** 铃铛在标题右边、同一行、没盖住别的键、页面不左右晃。 */
const LAYOUT = `
  const b = ${BELL}, r = b.getBoundingClientRect();
  const title = b.previousElementSibling, t = title.getBoundingClientRect();
  const inside = (e) => e === b || b.contains(e);
  const pts = [[r.left + 3, r.top + 3], [r.right - 3, r.bottom - 3], [r.left + r.width / 2, r.top + r.height / 2]];
  const next = [...document.querySelectorAll('button,a,input')].filter(e => !inside(e) && e.getClientRects().length).map(e => e.getBoundingClientRect())
    .filter(q => q.left < r.right - .5 && q.right > r.left + .5 && q.top < r.bottom - .5 && q.bottom > r.top + .5).length;
  return { gap: Math.round(r.left - t.right), dy: Math.round(Math.abs((r.top + r.bottom) / 2 - (t.top + t.bottom) / 2)), w: Math.round(r.width), h: Math.round(r.height),
    hit: pts.every(([x, y]) => inside(document.elementFromPoint(x, y))), overlap: next, right: Math.round(innerWidth - r.right), title: title.textContent.trim(), titleW: Math.round(t.width),
    // 只算铃铛带来的（320 宽的 Tickets 本来就宽 27px，跟铃铛无关）。
    sway: (() => { const w = () => document.documentElement.scrollWidth, on = w(); b.style.display = 'none'; const off = w(); b.style.display = ''; return on - off; })() };`;

(async () => {
  await start();
  try {
    await device("desktop", 1440, 900);
    for (const [name, path, upstream] of PAGES) {
      const there = await open(path, { upstream });
      await waitFor("document.querySelector('[data-bell-count]')");
      await sleep(500);
      const l = await evaluate(LAYOUT);
      const size = ["dashboard", "orders"].includes(name) ? 40 : 34;
      check(`电脑 ${name}：铃铛紧跟标题后面、不重叠、能点`, there && l.gap >= 6 && l.gap <= 20 && l.dy <= 3 && l.hit && l.overlap === 0 && l.w === size && l.h === size, l);
      check(`电脑 ${name}：数字 = 点开后的条数（5，不算新单、不算以前的）`, (await count()) === "5", await count());
      check(`电脑 ${name}：没点开不拉完整列表`, name === "dashboard" || (await paths("/api/notices")) === 0);
      await click(BELL);
      await waitFor("document.querySelectorAll('[data-bell-item]').length >= 5");
      check(`电脑 ${name}：列表 = 交接在前，其余最新在前，没有「新单还没发」`, JSON.stringify(await kinds()) === JSON.stringify(["handover", "hoover_not_sent", "message", "operation_report", "pickup_missing"]), await kinds());
      const box = await evaluate(`const r = ${PANEL}.getBoundingClientRect(), b = ${BELL}.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top - b.bottom, b: r.bottom, w: r.width, iw: document.documentElement.clientWidth, ih: innerHeight, bl: b.left };`);
      check(`电脑 ${name}：列表从铃铛往右下展开、整块在屏内`, Math.abs(box.l - box.bl) <= 1 && box.t > 0 && box.t < 16 && box.r <= box.iw - 11 && box.b <= box.ih && box.w === 390, box);
      await pic(`pc-${name}`);
    }

    // 键
    await open("/orders");
    await waitFor("document.querySelector('[data-bell-count]')");
    await click(BELL);
    await waitFor("document.querySelectorAll('[data-bell-item]').length === 5");
    const keys = await evaluate(`return Object.fromEntries([...document.querySelectorAll('[data-bell-item]')].map(li => [li.dataset.bellItem, [...li.querySelectorAll('button,a')].map(b => b.textContent.trim())]));`);
    check("键跟 Dashboard 一样：交接 Accept；消息 Reply + Got it；事故 Open + Got it；发送类只有 Open", JSON.stringify(keys) === JSON.stringify({ handover: ["Accept"], hoover_not_sent: ["Open Dispatch →"], message: ["Reply", "Got it"], operation_report: ["Open report →", "Got it"], pickup_missing: ["Open order →"] }), keys);
    check("弹窗没上线：没有 I'm on it / Nobody is on it", await evaluate(`return !/on it/i.test(${PANEL}.textContent);`));
    await click(inItem("operation_report", "Got it"));
    await sleep(500);
    check("Got it：那条消失、数字减一、后端存了", (await count()) === "4" && !(await kinds()).includes("operation_report") && (await paths("/api/notices/3/read")) === 1, await count());
    await click(inItem("handover", "Accept"));
    await waitFor("!document.querySelector('[data-bell-item=handover]')");
    check("Accept：交接消失、数字减一", (await count()) === "3" && (await paths("/api/tasks/today/501/accept")) === 1, await count());
    await click(btn("Mark all as read"));
    await sleep(700);
    check("Mark all as read：只剩发送类，键也没了", JSON.stringify(await kinds()) === JSON.stringify(["hoover_not_sent", "pickup_missing"]) && (await evaluate(`return !(${btn("Mark all as read")});`)) && (await count()) === "2", await kinds());
    check("Mark all as read 没碰发送类和新单", (await log()).every((e) => !/\/notices\/(1|4|5)\/read|read-all/.test(e.path)));
    await click({ x: 900, y: 700 });
    check("点外面关上，数字留着", (await evaluate(`return !${PANEL};`)) && (await count()) === "2");
    await click(BELL); await waitFor(PANEL); await key("Escape");
    check("Esc 关上，焦点回铃铛", await evaluate(`return !${PANEL} && document.activeElement === ${BELL};`));
    await click(BELL); await waitFor("document.querySelector('[data-bell-item]')"); await click(BELL);
    check("再点铃铛关上", await evaluate(`return !${PANEL};`));

    // 回复写一半
    await open("/orders");
    await waitFor("document.querySelector('[data-bell-count]')");
    await click(BELL);
    await waitFor("document.querySelector('[data-bell-item=message]')");
    await click(inItem("message", "Reply"));
    await click(`${PANEL}.querySelector('textarea')`);
    await cdp("Input.insertText", { text: "On my way" });
    await evaluate(`window.__asked = []; window.confirm = (m) => { window.__asked.push(m); return window.__yes === true; };`);
    await click({ x: 900, y: 700 }); await key("Escape"); await click(BELL); await click(inItem("hoover_not_sent", "Open"));
    check("回复写一半：点外面 / Esc / 铃铛 / 链接都先问，不丢字、不跳页", await evaluate(`return window.__asked.length === 4 && ${PANEL}?.querySelector('textarea')?.value === 'On my way' && location.pathname === '/orders';`), await evaluate("return window.__asked;"));
    await click(btn("Send")); await waitFor(`/Reply sent/.test(${PANEL}?.textContent)`);
    check("回复发出去", (await log()).some((e) => e.path === "/api/team/messages/77/reply" && /On my way/.test(e.body)));

    // Dashboard：两处一起动，Notice 本身不变
    await open("/dashboard");
    await waitFor("document.querySelector('[data-notice-row]') && document.querySelector('[data-bell-count]')");
    const row = () => evaluate(`return [...document.querySelectorAll('[data-notice-row] [data-notice-kind]')].map(e => e.textContent).join('|');`);
    const how = await evaluate("return [...document.querySelectorAll('#messages-howto li')].map(li => li.textContent);");
    check("Dashboard 的 How to use 最后五句讲铃铛和弹窗", JSON.stringify(how.slice(-5)) === "[\"The bell at the top of every page lists notices that still need you: messages from staff, things not sent, today’s notices, and tasks passed to you.\",\"The number on the bell is how many are in the list. New orders that haven’t been sent are not in the bell. They stay in Notice on the Dashboard.\",\"A popup means something needs to be fixed now. For today or tomorrow: Hoover Dam messages not sent, a missing pickup location, or a pickup time to choose. For any tour date: something the phone AI told a guest would be sent shortly. It shows to the Reservation Team on shift, or to their manager if no one is on shift.\",\"Open takes you to the page to fix it and shows your name as the person on it. I’m on it shows your name and keeps you on this page. Remind me in 10 min closes the popup for you only.\",\"If it still isn’t fixed 10 minutes after someone takes it, the popup comes back.\"]", how.slice(-5));
    check("Dashboard 的 Notice 照旧：新单还在那里", /New order · not sent/.test(await row()));
    await click(BELL); await waitFor("document.querySelectorAll('[data-bell-item]').length === 5");
    await click(inItem("operation_report", "Got it"));
    check("铃铛里 Got it，Dashboard 的 Notice 马上跟着消", await waitFor(`!/ZZ Bus 3/.test(document.querySelector('[data-notice-row]').textContent)`, 4000));
    await click(inItem("handover", "Accept"));
    check("铃铛里 Accept，Dashboard 的交接马上跟着消", await waitFor(`!document.querySelector('[data-notice-row] [data-notice-kind=handover]')`, 4000));
    await key("Escape");
    await evaluate(`[...document.querySelectorAll('[data-notice-row] button')].find(b => b.textContent.trim() === 'Got it').click();`);
    check("Dashboard 里 Got it，铃铛的数字马上跟着减", await waitFor("document.querySelector('[data-bell-count]')?.textContent === '2'", 4000), await count());
    await evaluate(`const a = [...document.querySelectorAll('a')].find(a => a.getAttribute('href') === '/orders') ; history.pushState({}, '', '/dashboard'); return 1;`);

    // 换页关上
    await click(BELL); await waitFor("document.querySelector('[data-bell-item=pickup_missing]')");
    await click(inItem("pickup_missing", "Open order"));
    check("点 Open：去那一页，列表关上", await waitFor("location.pathname === '/orders/R0002'", 8000) && (await evaluate(`return !${PANEL};`)));

    // 人就在那一页、只是参数不同：整页重开（Dispatch 只在打开时读网址）
    await open("/orders/R0002?tour_date=2027-01-05"); await click(BELL); await waitFor("document.querySelector('[data-bell-item=pickup_missing]')");
    await evaluate("window.__same = 1;"); await click(inItem("pickup_missing", "Open order"));
    check("点 Open，人就在那一页、日期不同：整页重开到对的日期", await waitFor("!window.__same && location.search === '?tour_date=2027-01-02'", 10000));

    // 没有 / 慢 / 坏 / 没接口 / 没登录
    await open("/orders", { empty: true }); await sleep(1200);
    check("一条都没有：不写数字", (await count()) === "");
    await click(BELL); await waitFor(`/No new notices today/.test(${PANEL}?.textContent)`);
    check("空列表写 No new notices today.，没有 Mark all", await evaluate(`return /No new notices today\\./.test(${PANEL}.textContent) && !/Mark all/.test(${PANEL}.textContent);`));
    await open("/orders", { slow: 1500 }); await waitFor("document.querySelector('[data-bell-count]')"); await click(BELL);
    await sleep(500);
    check("列表没拉回来前：数字不闪成别的", (await count()) === "5", await count());
    await open("/orders", { empty: true, slow: 1500 }); await sleep(600); await click(BELL); await sleep(200);
    check("还没拉回来写 Loading…，不说没有", await evaluate(`return /Loading…/.test(${PANEL}.textContent) && !/No new/.test(${PANEL}.textContent);`));
    await open("/orders", { noticesFail: true }); await waitFor("document.querySelector('[data-bell-count]')"); await click(BELL);
    check("拉不到：说明怎么办，数字不变", await waitFor(`/could not be loaded\\. Close this list and click the bell again\\./.test(${PANEL}?.textContent)`) && (await count()) === "5", await evaluate(`return ${PANEL}?.textContent;`));
    await ctl({ reset: true, clearLog: true, bell404: true }); await goto(APP + "/orders"); await sleep(2500);
    check("后端还没上线（404）：铃铛不出，页面照常", await evaluate(`return !${BELL} && /Orders/.test(document.body.innerText) && !/not found/i.test(document.querySelector('[data-app-topbar]').innerText);`));
    await open("/orders", { bellFail: true });
    check("数字一时拉不到：铃铛在、没数字，照样能点开", (await count()) === "");
    await click(BELL); await waitFor("document.querySelectorAll('[data-bell-item]').length === 5");
    check("点开拉的是 view=bell，数字跟着出来", (await log()).some((e) => e.path === "/api/notices" && /view=bell/.test(e.search)) && (await count()) === "5", await count());
    await open("/orders"); await waitFor("document.querySelector('[data-bell-count]')"); await ctl({ fail401: true }); await click(BELL);
    check("登录过期：说明怎么办", await waitFor(`/You are signed out\\. Reload the page and sign in again\\./.test(${PANEL}?.textContent)`));

    // 谁看得到
    const none = async (name, path, set) => {
      await ctl({ reset: true, clearLog: true, ...set }); await goto(APP + path); await waitFor("document.body.innerText.length > 5"); await sleep(2000);
      check(`${name}：没有铃铛，也不拉`, (await evaluate(`return !${BELL};`)) && (await paths("/api/notices/bell")) === 0);
    };
    await none("partner 首页", "/dashboard", { role: "partner" });
    await none("partner 开 Tour Tracking", "/tour-confirmation/tracking", { role: "partner", upstream: "tt" });
    await none("White Label", "/partner/morning-tracking", { role: "white_label" });
    await none("员工没勾 Dashboard", "/orders", { codes: ["orders.view"] });
    await none("开关只给 Super Admin，员工", "/orders", { noticeVis: "super_admin_only" });
    await none("司机导游手机页", "/field/availability", {});
    check("开关只给 Super Admin，Super Admin 照样有", await open("/orders", { noticeVis: "super_admin_only", role: "superadmin" }));
    await open("/orders", { codes: ["dashboard.view", "orders.view"] }); await click(BELL); await waitFor("document.querySelectorAll('[data-bell-item]').length === 4");
    check("没有任务权限：列表没有交接，也不去拉任务", (await kinds()).length === 4 && (await paths("/api/tasks/today")) === 0, await kinds());
    await open("/orders", { supervisor: true }); await click(BELL); await waitFor("document.querySelectorAll('[data-bell-item]').length === 4");
    check("主管视角：不列交接（同 Dashboard）", !(await kinds()).includes("handover"));

    // 手机
    for (const [w, h] of [[390, 844], [320, 640]]) {
      await phone(w, h);
      for (const [name, path, upstream] of PAGES) {
        await open(path, { upstream }); await waitFor("document.querySelector('[data-bell-count]')"); await sleep(600);
        const l = await evaluate(LAYOUT);
        check(`手机 ${w} ${name}：铃铛 26px、在标题后面、不重叠、整页不晃`, l.w === 26 && l.h === 26 && l.hit && l.overlap === 0 && l.gap >= 4 && l.gap <= 14 && l.right >= 0 && l.sway <= 0, l);
        await click(BELL); await waitFor("document.querySelectorAll('[data-bell-item]').length === 5");
        const b = await evaluate(`const r = ${PANEL}.getBoundingClientRect(); return { l: r.left, r: document.documentElement.clientWidth - r.right, b: innerHeight - r.bottom, over: ${PANEL}.scrollWidth - ${PANEL}.clientWidth };`);
        check(`手机 ${w} ${name}：列表左右各 8px、不出屏`, b.l === 8 && Math.round(b.r) === 8 && b.b >= 0 && b.over <= 0, b);
        await pic(`phone${w}-${name}`);
      }
    }
    // 键盘开着：看得见的只剩上半截
    await phone(390, 844);
    await open("/orders", { many: 20 }); await waitFor("document.querySelector('[data-bell-count]')"); await click(BELL);
    await waitFor("document.querySelectorAll('[data-bell-item]').length > 20");
    await evaluate(`Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => 430 }); window.visualViewport.dispatchEvent(new Event('resize'));`);
    await sleep(200);
    const kb = await evaluate(`const r = ${PANEL}.getBoundingClientRect(), s = ${PANEL}.lastElementChild; s.scrollTop = 1e6; return { bottom: r.bottom, scroll: s.scrollTop > 0, last: s.querySelector('li:last-child').getBoundingClientRect().bottom };`);
    check("键盘开着：列表缩到键盘上面，能滚到最后一条", kb.bottom <= 430 && kb.scroll && kb.last <= kb.bottom, kb);
    await pic("phone390-keyboard");

    // 窄的电脑窗口：列表不出右边
    await device("desktop", 700, 800);
    await open("/tickets-reminder/tracking", { upstream: "tk" }); await click(BELL); await waitFor("document.querySelectorAll('[data-bell-item]').length === 5");
    const nb = await evaluate(`const r = ${PANEL}.getBoundingClientRect(); return [r.left, document.documentElement.clientWidth - r.right];`);
    check("窄窗口 700：列表整块在屏内", nb[0] >= 11 && nb[1] >= 11, nb);
  } catch (e) {
    check("跑到底", false, e.stack || String(e));
  } finally {
    stop();
  }
  const bad = results.filter((r) => !r).length;
  console.log(`${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})();
