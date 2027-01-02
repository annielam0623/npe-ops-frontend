// 急事弹窗（Annie 2027-01-01「按推荐，动手」，后端 G528 方案第 3 节）：弹不弹只看 popup、接手、10 分钟后再弹、
// 打字 / 确认框 / Esc、几个标签页只一个拉一个响、铃铛橙色。前提：urgent-mock.js。截图：SHOT_DIR=目录。
const { cdp, evaluate, waitFor, start, stop, device, goto, shot, sleep } = require("./tab-cdp");
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const CDP = Number(process.env.CDP_PORT) || 9333;
const DIR = process.env.SHOT_DIR;
const results = [];
const check = (name, ok, detail = "") => { results.push(!!ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== "" ? `  → ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`); };
const ctl = (b) => fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(b) });
const log = async () => (await fetch(`${MOCK}/__log`)).json();
const pic = async (n) => { if (DIR) { await sleep(2300); await shot(`${DIR}/${n}.png`); } };
const POP = "document.querySelector('[data-urgent-popup]')";
const BELL = "document.querySelector('[data-notice-bell]')";
const PANEL = "document.querySelector('[data-bell-panel]')";
const H = { id: 12, kind: "hoover_not_sent" }, L = { id: 13, kind: "pickup_missing" }, T = { id: 14, kind: "pickup_time_choice" };
const phone = async (w, h) => { await device("phone", w, h); await cdp("Emulation.setEmitTouchEventsForMouse", { enabled: false }); };
async function click(expr) {
  const { x, y } = typeof expr === "string" ? await evaluate(`const e = (${expr}); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`) : expr;
  for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  await sleep(150);
}
const KEYS = { Escape: 27, Enter: 13, " ": 32 };
const key = async (k) => { await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k === " " ? "Space" : k, windowsVirtualKeyCode: KEYS[k], text: k === "Escape" ? undefined : k === "Enter" ? "\r" : k }); await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k === " " ? "Space" : k, windowsVirtualKeyCode: KEYS[k] }); await sleep(120); };
const inRow = (id, text, root = POP) => `[...${root}.querySelectorAll('${root === POP ? `[data-urgent="${id}"]` : `[data-urgent-row="${id}"]`} button, ${root === POP ? `[data-urgent="${id}"]` : `[data-urgent-row="${id}"]`} a')].find(b => b.textContent.trim().startsWith("${text}"))`;
const later = `[...${POP}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Remind me in 10 min')`;
const text = (e = POP) => evaluate(`return ${e}?.innerText.replace(/\\s+/g, ' ') ?? '';`);
const takes = async () => (await log()).filter((e) => /urgent\/\d+\/take/.test(e.path)).map((e) => e.path);
/** 开一页：清掉上一次的「10 分钟后」和响过的记录；响声、确认都记数不真响。 */
async function open(path, set = {}, { keep = false } = {}) {
  await ctl({ reset: true, clearLog: true, ...set });
  await goto(APP + path);
  if (!keep) { await evaluate("localStorage.clear();"); await goto(APP + path); }
  await waitFor(BELL);
}
const ready = async () => { await waitFor(POP); await sleep(700); };
/** 马上补拉一次（等于 60 秒到了）。 */
const again = () => evaluate(`window.dispatchEvent(new CustomEvent('npe:notices-changed', { detail: 'test' })); await new Promise(r => setTimeout(r, 500));`);
const hot = () => evaluate(`return ${BELL}.dataset.bellHot === 'true';`);

(async () => {
  await start();
  try {
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `window.__beeps = 0; window.AudioContext = class { createOscillator() { window.__beeps++; return { frequency: {}, connect: (g) => g, start() {}, stop() {} }; } createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (d) => d }; } };` });
    await device("desktop", 1440, 900);

    // 一件
    await open("/orders", { urgent: [H] }); await ready();
    check("一件：标题、哪样没发、怎么做、三个键，没有 ×", (await text()) === "Hoover Dam not sent 2 orders, 2 drivers, 1 guide Tick Send manually, then click Preview & send. Open Dispatch → I'm on it Remind me in 10 min", await text());
    check("铃铛变橙", await hot());
    const c = await evaluate(`const r = ${POP}.firstElementChild.getBoundingClientRect(); return { w: r.width, cx: r.left + r.width / 2, cy: r.top + r.height / 2, iw: document.documentElement.clientWidth };`);
    check("电脑：500 宽、在正中", c.w === 500 && Math.abs(c.cx - c.iw / 2) < 2 && Math.abs(c.cy - 450) < 2, c);
    await pic("popup-one");
    await click({ x: 30, y: 600 }); await key("Escape"); await key("Enter"); await key(" ");
    check("点外面、Esc、Enter、空格都不关、不接手", (await evaluate(`return !!${POP};`)) && (await takes()).length === 0);
    await click(inRow(12, "I'm on it"));
    check("I'm on it：关上、铃铛变回白的、后端记了", await waitFor(`!${POP}`) && !(await hot()) && (await takes()).length === 1);
    await click(BELL); await waitFor(`${PANEL}?.querySelectorAll('[data-bell-item]').length >= 5`);
    check("铃铛里写 You're on it，没有 I'm on it 键，只有 Open", /You're on it · \d+:\d\d [AP]M/.test(await text(`${PANEL}.querySelector('[data-urgent-row]')`)) && !(await evaluate(`return !!(${inRow(12, "I'm on it", PANEL)});`)), await text(PANEL));
    check("列表跟急事去重（Hoover 只出一次），条数 = 数字", await evaluate(`const k = [...${PANEL}.querySelectorAll('[data-bell-item]')].map(e => e.dataset.bellItem); return k[0] === 'urgent' && !k.includes('hoover_not_sent') && String(k.length) === document.querySelector('[data-bell-count]').textContent;`), await text(PANEL));

    // 0.6 秒内点了不算
    await open("/orders", { urgent: [H] }); await waitFor(POP);
    await evaluate(`[...${POP}.querySelectorAll('button')].forEach(b => b.click()); ${POP}.querySelector('a').click();`);
    check("刚弹出 0.6 秒内点了不算", (await evaluate(`return !!${POP} && location.pathname === '/orders';`)) && (await takes()).length === 0);

    // 不该弹的
    await open("/orders", { urgent: [{ ...H, duty: false }] }); await sleep(900);
    check("不在班（popup = false）：不弹，铃铛里有、橙色", !(await evaluate(`return !!${POP};`)) && (await hot()));
    await open("/orders", { urgent: [{ ...H, taken: { name: "Ben", minsAgo: 2 } }] }); await sleep(900);
    check("别人已经在处理：不弹、铃铛不橙", !(await evaluate(`return !!${POP};`)) && !(await hot()));
    await open("/orders", { urgent: [{ ...H, taken: { name: "Ben", minsAgo: 12 } }] }); await ready();
    check("接手满 10 分钟没处理完：又弹，写明谁几点接的", /Ben took this at \d+:\d\d [AP]M\./.test(await text()) && /I'm on it/.test(await text()), await text());
    await open("/orders", { urgent: [] }); await sleep(700);
    check("没有急事：不弹、白铃铛", !(await evaluate(`return !!${POP};`)) && !(await hot()));
    await ctl({ bell404: true, urgent: [H] }); await goto(APP + "/orders"); await sleep(2000);
    check("后端还没上线：什么都不出", await evaluate(`return !${POP} && !${BELL};`));

    // 三件
    await open("/orders", { urgent: [H, L, T] }); await ready();
    check("三件：3 things not sent，每行 Open / I'm on it，底下一个 Remind me", await evaluate(`const p = ${POP}; return /^3 things not sent/.test(p.innerText) && p.querySelectorAll('[data-urgent]').length === 3 && p.querySelectorAll('[data-urgent] a').length === 3 && [...p.querySelectorAll('button')].filter(b => /Remind me/.test(b.textContent)).length === 1 && p.scrollWidth <= innerWidth;`), await text());
    await pic("popup-three");
    await click(inRow(12, "I'm on it"));
    await waitFor(`/You're on it/.test(${POP}?.innerText)`);
    check("接手一件：那行写 You're on it，窗还开着", /You're on it/.test(await text()) && (await evaluate(`return ${POP}.querySelectorAll('[data-urgent]').length === 3;`)));
    await ctl({ urgent: [{ ...H, taken: { name: "ZZ Test", mine: true } }, { ...L, taken: { name: "Ben" } }, T] }); await again();
    check("别人接手一件：那行写 Ben is on it，没有键", /Ben is on it/.test(await text()) && !(await evaluate(`return !!(${inRow(13, "Open")});`)));
    await ctl({ urgent: [{ ...H, taken: { name: "ZZ Test", mine: true } }, { ...L, taken: { name: "Ben" } }, { ...T, taken: { name: "Ben" } }] }); await again();
    check("全都有人接手：窗自己关", await evaluate(`return !${POP};`));
    await open("/orders", { urgent: [H, L] }); await ready();
    await ctl({ urgent: [L] }); await again();
    check("一件已经处理完：那行拿掉，窗变成一件的样子", await evaluate(`return ${POP}.querySelectorAll('[data-urgent]').length === 1 && !/things not sent/.test(${POP}.innerText);`), await text());
    await ctl({ urgent: [L, T] }); await again();
    check("窗开着又来一件：加进同一个窗", await evaluate(`return ${POP}.querySelectorAll('[data-urgent]').length === 2;`));

    // Remind me / 到点再弹 / 重新打开页面
    await sleep(700); await click(later);
    check("Remind me in 10 min：关上，不算接手，铃铛还是橙的", (await evaluate(`return !${POP};`)) && (await hot()) && (await takes()).length === 0);
    await goto(APP + "/dashboard"); await waitFor(BELL); await sleep(1000);
    check("重新打开页面：10 分钟内不弹", await evaluate(`return !${POP};`));
    await evaluate(`const m = JSON.parse(localStorage.getItem('npe:urgent-snooze:1')); for (const k in m) m[k] = Date.now() + 2500; localStorage.setItem('npe:urgent-snooze:1', JSON.stringify(m));`);
    await goto(APP + "/orders"); await waitFor(BELL);
    check("到点自己再弹，不用等下一次拉", await waitFor(POP, 6000));

    // 同一台电脑换人登录：前一个人的 Remind 和响过的记录都不管后一个人
    const beepRec = "JSON.parse(localStorage.getItem('npe:urgent-beep:' + id) ?? '{}')[12]";
    await open("/orders", { urgent: [H], userId: 1 }); await ready(); await click(later);
    check("A 按了 Remind：A 这边关上", await evaluate(`return !${POP};`));
    await ctl({ userId: 2 }); await goto(APP + "/orders"); await waitFor(BELL);
    check("换 B 登录：照弹", await waitFor(POP, 5000));
    await sleep(700); await click({ x: 30, y: 600 }); await ctl({ urgent: [] }); await again(); await evaluate(`const r = JSON.parse(localStorage.getItem('npe:urgent-beep:2') ?? '{}'); delete r[12]; localStorage.setItem('npe:urgent-beep:2', JSON.stringify(r)); localStorage.setItem('npe:urgent-beep:1', JSON.stringify({ 12: Date.now() })); window.__beeps = 0;`);
    await ctl({ urgent: [H] }); await again(); await ready();
    check("A 刚响过，B 照响一声，记在 B 名下", await evaluate("const id = 2; return window.__beeps === 1 && " + beepRec + " > 0;"), await evaluate("return [window.__beeps, {...localStorage}];"));
    await ctl({ userId: 1 }); await goto(APP + "/orders"); await waitFor(BELL); await sleep(1000);
    check("换回 A：A 自己的 10 分钟还在，不弹", await evaluate(`return !${POP};`));

    // Open
    await open("/orders", { urgent: [L, H, T] }); await ready();
    await click(inRow(13, "Open order"));
    check("几件里点 Open：去那一页、算接手、窗关上", await waitFor("location.pathname === '/orders/R0002'", 15000) && JSON.stringify(await takes()) === '["/api/notices/urgent/13/take"]', await takes());
    await sleep(1200);
    check("剩下的不马上弹，铃铛还是橙的", (await evaluate(`return !${POP};`)) && (await hot()));
    const left = await evaluate(`const m = JSON.parse(localStorage.getItem('npe:urgent-snooze:1')); return Object.entries(m).map(([k, v]) => [k, Math.round((v - Date.now()) / 60000)]);`);
    check("剩下两件记的是 10 分钟后", JSON.stringify(left) === '[["12",10],["14",10]]', left);
    await open("/orders", { urgent: [H], takeDelay: 1200 }); await ready();
    await click(inRow(12, "Open Dispatch"));
    await sleep(700);
    check("接手还没存完：窗不闪回来", await evaluate(`return !${POP};`));
    // 人就在那一页
    await open("/orders/R0002?tour_date=2027-01-05", { urgent: [L] }); await ready();
    await evaluate("window.__same = 1;"); await click(inRow(13, "Open order"));
    check("人就在那一页、只是日期不同：整页重开，接手也送到", await waitFor("!window.__same && location.search === '?tour_date=2027-01-02'", 10000) && (await takes()).length === 1);

    // 存不上
    await open("/orders", { urgent: [H], takeFail: true }); await ready(); await click(inRow(12, "I'm on it")); await sleep(500);
    check("接手没存上：红字，窗不关", /Not saved\. .*Click again\./.test(await text()), await text());
    await open("/orders", { urgent: [H] }); await ready(); await ctl({ urgent: [] }); await click(inRow(12, "I'm on it"));
    check("点的时候已经处理完（404）：直接关，不报错", await waitFor(`!${POP}`, 3000));

    // 打字
    await open("/orders", {}); const INP = "document.querySelector('input[type=search], main input[type=text], main input:not([type])')";
    await waitFor(INP); await evaluate(`${INP}.focus();`); await cdp("Input.insertText", { text: "R10" });
    await ctl({ urgent: [H] }); await again(); await ready();
    await cdp("Input.insertText", { text: "42" }); await key("Escape");
    check("正在打字：不抢光标，字不丢，Esc 不清空", await evaluate(`return !!${POP} && document.activeElement === ${INP} && ${INP}.value === 'R1042';`), await evaluate(`return [document.activeElement.tagName, ${INP}.value];`));
    await open("/orders", { urgent: [H] }); await ready();
    check("没在打字：焦点在窗上，不在键上", await evaluate(`return document.activeElement === ${POP}.firstElementChild;`));

    // 确认框
    await open("/orders", {}); await click({ x: 700, y: 700 }); await evaluate("window.__beeps = 0;");
    await evaluate(`const d = document.createElement('div'); d.id = 'cf'; d.style.cssText = 'position:fixed;inset:0;z-index:50'; d.innerHTML = '<div role="dialog" aria-modal="true">Send?<button>Send</button></div>'; document.body.append(d);`);
    await ctl({ urgent: [H] }); await again(); await sleep(800);
    check("开着确认框：先不弹，只响一声、铃铛变橙", (await evaluate(`return !${POP} && window.__beeps === 1;`)) && (await hot()), await evaluate("return window.__beeps;"));
    await evaluate("document.getElementById('cf').remove();");
    check("确认框关了马上弹，不再响第二声", await waitFor(POP, 2000) && (await evaluate("return window.__beeps === 1;")));

    // Hoover 的 Preview & send 确认框（里面有要打字的格子）
    const DLG = "document.querySelector('[role=dialog][aria-modal=true]')", EX = DLG + "?.querySelector('[data-guide-extra] input')";
    await open("/dispatch?date=2026-10-05&tab=send", { upstream: "da", role: "superadmin", da: { hoover: { auto: null }, noticeIds: true, mockToday: "2026-10-05", resetDay: "2026-10-05" } });
    const HV = "document.querySelector('[data-hoover-section]')";
    await waitFor(`${HV}?.querySelector('[data-tour-send]') && !${HV}.querySelector('[data-tour-send]').disabled`, 40000); await sleep(800);
    await click(`${HV}.querySelector('[data-tour-send]')`);
    check("Hoover 的 Preview & send 确认框打开了，里面有 Add a line 那一格", await waitFor(EX, 8000));
    await click(EX); await cdp("Input.insertText", { text: "Meet at the" }); await evaluate("window.__beeps = 0;");
    await ctl({ urgent: [L] }); await again(); await sleep(900);
    await cdp("Input.insertText", { text: " front door" });
    check("在那一格打字时来急事：不弹、字不丢、光标还在，只响一声，铃铛变橙", (await evaluate(`return !${POP} && ${EX}.value === 'Meet at the front door' && document.activeElement === ${EX} && window.__beeps === 1;`)) && (await hot()), await evaluate(`return [!!${POP}, ${EX}?.value, window.__beeps];`));
    await pic("hoover-confirm-waits");
    await click(`[...${DLG}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel')`);
    check("确认框关掉后马上弹", await waitFor(`${POP} && !${DLG}`, 3000));

    // 一直开着的框（data-work-window）照样弹
    await open("/tour-confirmation/tracking", { upstream: "tt" });
    await evaluate(`const d = document.createElement('div'); d.id = 'cf'; d.style.cssText = 'position:fixed;inset:0;z-index:50'; d.innerHTML = '<div role="dialog" aria-modal="true" data-work-window><textarea></textarea></div>'; document.body.append(d); d.querySelector('textarea').focus();`);
    await cdp("Input.insertText", { text: "Hi " }); await ctl({ urgent: [H] }); await again(); await ready(); await cdp("Input.insertText", { text: "there" });
    check("一直开着的框（标了 data-work-window）：照样弹，不抢光标、字不丢", await evaluate(`const t = document.querySelector('#cf textarea'); return !!${POP} && t.value === 'Hi there' && document.activeElement === t;`));

    // 铃铛里
    await open("/orders", { urgent: [{ ...H, duty: false }, { ...L, duty: false, taken: { name: "Ben", minsAgo: 1 } }] });
    await click(BELL); await waitFor(`${PANEL}?.querySelectorAll('[data-urgent-row]').length === 2`);
    check("铃铛里：没人处理写 Nobody is on it + I'm on it；Ben 在处理只有 Open", /Nobody is on it/.test(await text(`${PANEL}.querySelector('[data-urgent-row="12"]')`)) && /Ben is on it/.test(await text(`${PANEL}.querySelector('[data-urgent-row="13"]')`)) && !(await evaluate(`return !!(${inRow(13, "I'm on it", PANEL)});`)));
    await pic("bell-urgent");
    await click(`[...${PANEL}.querySelectorAll('button')].find(b => b.textContent === 'Mark all as read')`); await sleep(500);
    check("Mark all as read 不碰急事", await evaluate(`return ${PANEL}.querySelectorAll('[data-urgent-row]').length === 2;`));
    await click(inRow(13, "Open order", PANEL)); await sleep(800);
    check("Ben 在处理的点 Open：只打开，不换名字", (await takes()).length === 0 && (await evaluate("return location.pathname === '/orders/R0002';")));
    await click(BELL); await waitFor(`!!(${inRow(12, "I'm on it", PANEL)})`); await click(inRow(12, "I'm on it", PANEL));
    check("铃铛里点 I'm on it：变 You're on it、铃铛变白", await waitFor(`/You're on it/.test(${PANEL}?.innerText)`, 3000) && !(await hot()));

    // 两个标签页：只一个拉、只一个响、一边接手另一边跟着关
    await open("/orders", {}); await click({ x: 700, y: 700 });
    const other = await (await fetch(`http://127.0.0.1:${CDP}/json/new?${encodeURIComponent(APP + "/orders")}`, { method: "PUT" })).json();
    const ws2 = new WebSocket(other.webSocketDebuggerUrl); await new Promise((r) => (ws2.onopen = r));
    let n2 = 0; const wait2 = new Map(); ws2.onmessage = (e) => { const m = JSON.parse(e.data); wait2.get(m.id)?.(m.result); };
    const ev2 = (x) => new Promise((r) => { wait2.set(++n2, r); ws2.send(JSON.stringify({ id: n2, method: "Runtime.evaluate", params: { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true, userGesture: true } })); }).then((r) => r?.result?.value);
    for (let i = 0; i < 40 && !(await ev2(`return !!${BELL};`)); i++) await sleep(250);
    const locks = await ev2("const q = await navigator.locks.query(); return [q.held.filter(l => l.name === 'npe-bell-poll').length, q.pending.filter(l => l.name === 'npe-bell-poll').length];");
    check("两个标签页：只有一个在拉，另一个排着", JSON.stringify(locks) === "[1,1]", locks);
    for (const f of [evaluate, ev2]) await f("const C = window.AudioContext; window.__beeps = 0; if (!/__beeps/.test(String(C))) window.AudioContext = class { createOscillator() { window.__beeps++; return { frequency: {}, connect: (g) => g, start() {}, stop() {} }; } createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (d) => d }; } };");
    await ctl({ urgent: [H], clearLog: true }); await again(); await sleep(900);
    check("一个拉到，两边都弹", (await evaluate(`return !!${POP};`)) && (await ev2(`return !!${POP};`)) && (await log()).filter((e) => e.path === "/api/notices/bell").length === 1);
    const beeps = [await evaluate("return window.__beeps;"), await ev2("return window.__beeps;")];
    check("只有一个标签页响、只响一声", beeps[0] + beeps[1] === 1, beeps);
    await ev2(`[...${POP}.querySelectorAll('button')].find(b => b.textContent === "I'm on it").click();`); await sleep(900);
    check("一边 I'm on it，另一边马上跟着关", await evaluate(`return !${POP};`));
    await ctl({ urgent: [{ ...L }] }); await again(); await sleep(700);
    await ev2(`[...${POP}.querySelectorAll('button')].find(b => /Remind me/.test(b.textContent)).click();`); await sleep(500);
    check("一边 Remind me，另一边也不再弹", await evaluate(`return !${POP};`));
    ws2.close(); await fetch(`http://127.0.0.1:${CDP}/json/close/${other.id}`); await sleep(500);
    check("拉的那个标签页关掉，另一个接着拉", await evaluate("return (await navigator.locks.query()).held.some(l => l.name === 'npe-bell-poll');"));

    // 三个 Tracking 页和 Dashboard 也弹
    for (const [path, upstream] of [["/dashboard", "mt"], ["/morning-pickup/tracking", "mt"], ["/tour-confirmation/tracking", "tt"], ["/tickets-reminder/tracking", "tk"]]) {
      await open(path, { upstream, urgent: [H] });
      check(`${path} 也弹，没被页面盖住`, await waitFor(POP) && await evaluate(`const r = ${POP}.firstElementChild.getBoundingClientRect(); return ${POP}.contains(document.elementFromPoint(r.left + 30, r.top + 30)) && ${POP}.contains(document.elementFromPoint(5, 5));`));
    }
    await ctl({ reset: true, role: "partner", urgent: [H] }); await goto(APP + "/dashboard"); await sleep(2000);
    check("partner：不弹", await evaluate(`return !${POP};`));

    // 手机
    for (const w of [390, 320]) {
      await phone(w, w === 390 ? 844 : 568);
      await open("/orders", { urgent: [H] }); await ready();
      const p = await evaluate(`const b = ${POP}.firstElementChild, r = b.getBoundingClientRect(), k = [...b.querySelectorAll('a,button')].map(e => e.getBoundingClientRect()); return { l: r.left, w: r.width, gap: innerHeight - r.bottom, h: k.map(x => Math.round(x.height)), kw: k.map(x => Math.round(x.width)), over: b.scrollWidth - b.clientWidth };`);
      check(`手机 ${w} 一件：贴底、占满宽、三个键 48px 高、整行`, p.l === 0 && p.w === w && Math.abs(p.gap) < 1 && p.h.every((x) => x === 48) && p.kw.every((x) => x > w - 60) && p.over <= 0, p);
      await pic(`phone${w}-popup-one`);
      await open("/orders", { urgent: [H, L, T] }); await ready();
      const m = await evaluate(`const b = ${POP}.firstElementChild, r = b.getBoundingClientRect(); const l = ${later}; l.scrollIntoView(); const q = l.getBoundingClientRect(); return { h: r.height / innerHeight, over: b.scrollWidth - b.clientWidth, seen: q.bottom <= innerHeight, keys: [...b.querySelectorAll('[data-urgent] a, [data-urgent] button')].map(e => Math.round(e.getBoundingClientRect().height)) };`);
      check(`手机 ${w} 三件：不超过屏高 82%、能滚到 Remind me、不左右晃`, m.h <= 0.83 && m.over <= 0 && m.seen && m.keys.every((x) => x === 44), m);
      await pic(`phone${w}-popup-three`);
    }
  } catch (e) {
    check("跑到底", false, e.stack || String(e));
  } finally {
    stop();
  }
  const bad = results.filter((r) => !r).length;
  console.log(`${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})();
