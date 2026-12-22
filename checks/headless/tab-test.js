// iPad 平板 5 处改进（Annie 2026-12-22 填表：①② Q1–Q3 A、③ A、④ A、⑤ C；样稿 https://claude.ai/artifact/S9K3no6h3SwwSJoEdNjgh9）。
// 平板 = 触屏（pointer: coarse）+ 屏宽 ≥ 640 + 屏高 ≥ 600；模拟：setDeviceMetricsOverride + setTouchEmulationEnabled
// + setEmitTouchEventsForMouse + setEmulatedMedia(pointer: coarse)。iPad 10.2 竖 810×1080、横 1080×810。
// 同一页面在电脑（鼠标 1600 / 半屏 760 / 810）、手机 390、横拿手机 844×390、打印上要和以前一样。
// mock：tab-mock.js（按 /__tab 切 mt / tt / mf / rl / dor 几套现成模拟）。只连本机 mock。
const T = require("./tab-cdp");

const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const { cdp, evaluate, waitFor, device, goto, sleep } = T;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  → ${detail}` : ""}`);
}
const post = (p, body) => fetch(`${MOCK}${p}`, { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());
const upstream = (u) => post("/__tab", { upstream: u });
const ctl = (body) => post("/__ctl", body);
const mockLog = async () => (await fetch(`${MOCK}/__log`)).json();

const TABLET_P = ["tablet", 810, 1080];
const TABLET_L = ["tablet", 1080, 810];

// 表头文字 → 去掉 Notes 后面的数字、拖动把手。
const HEADS = `[...document.querySelector('table[data-freeze-table]').tHead.rows[0].cells].map((c) => c.textContent.replace('⠿', '').replace(/\\d+$/, '').trim())`;
const MT_TABLET = ["Order #", "Name", "Check-in", "Bus #", "Driver", "Pickup Time", "Pickup Location", "Relay", "Bus", "Notes", "WhatsApp", "Phone", "PAX", "Check-in Time", "Guest Viewed", "Arrived at", "Left at", "SMS Status", "Email Status", "Agent", "Tour", "Driver mark"]; // 表里没列的（Tour 12-22 新加、Driver mark）放最后
const TT_TABLET = ["order_number", "guest_name", "status", "notes", "whatsapp", "tour", "party", "phone", "tour_date", "order_status", "email", "sms", "turkey", "veggie", "beef", "mtlv", "tickets", "submitted"];
/** 冻结列：往右滑 400px 前后，第 1、2 格离表格框左边的距离不变，第 3 格跟着走。 */
const FREEZE = `
  const t = document.querySelector('table[data-freeze-table]'); const box = t.parentElement; box.scrollLeft = 0;
  const pos = () => { const l = box.getBoundingClientRect().left; return [...t.tBodies[0].rows[0].cells].slice(0, 3).map((c) => Math.round(c.getBoundingClientRect().left - l)); };
  const before = pos(); box.scrollLeft = 400; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const after = pos(); const td = t.tBodies[0].rows[0].cells[1]; const cs = getComputedStyle(td);
  const out = { before, after, scrolled: box.scrollLeft, sticky: [...t.querySelectorAll('[data-freeze]')].every((c) => getComputedStyle(c).position === 'sticky'), bg: cs.backgroundImage, line: cs.boxShadow };
  box.scrollLeft = 0; return out;`;
/** 第 i 列的右边（相对表格框左边）和框宽。 */
const COLEDGE = (label) => `const t = document.querySelector('table[data-freeze-table]'); const box = t.parentElement; const l = box.getBoundingClientRect().left;
  const th = [...t.tHead.rows[0].cells].find((c) => c.textContent.replace('⠿', '').replace(/\\d+$/, '').trim() === ${JSON.stringify(label)}) || t.querySelector('th[data-col=${label}]');
  return th ? { right: Math.round(th.getBoundingClientRect().right - l), box: box.clientWidth } : null;`;
/** ::after 的大小（看不见的点击区）。 */
const AFTER = (sel) => `const e = ${sel}; if (!e) return null; const a = getComputedStyle(e, '::after'); const r = e.getBoundingClientRect(); return { content: a.content, w: parseFloat(a.width) || 0, h: parseFloat(a.height) || 0, ew: Math.round(r.width), eh: Math.round(r.height) };`;
/** 在 (dx, dy) 偏移处点到的是不是这个元素（相对元素中心）。 */
const HIT = (sel, dx, dy) => `const e = ${sel}; const r = e.getBoundingClientRect(); const x = r.left + r.width / 2 + ${dx}, y = r.top + r.height / 2 + ${dy}; const h = document.elementFromPoint(x, y); return !!h && (h === e || e.contains(h));`;

async function open(url, ready, timeout = 30000) {
  await goto(url);
  const ok = await waitFor(ready, timeout);
  await sleep(900);
  return ok;
}

/** DragEvent 拖表头（React 的 dragging 状态要一拍一拍来）。 */
async function dragHead(fromSel, toSel) {
  await evaluate(`window.__dt = new DataTransfer(); ${fromSel}.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: window.__dt }));`);
  await sleep(150);
  await evaluate(`${toSel}.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__dt }));`);
  await sleep(150);
  await evaluate(`${toSel}.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dt }));`);
  await sleep(150);
  await evaluate(`(${fromSel} || document.body).dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.__dt }));`);
  await sleep(400);
}
const thByLabel = (label) => `[...document.querySelector('table[data-freeze-table]').tHead.rows[0].cells].find((c) => c.textContent.replace('⠿', '').replace(/\\d+$/, '').trim() === ${JSON.stringify(label)})`;

async function run() {
  // ── 认平板 ──
  await upstream("mt");
  for (const [kind, w, h, want] of [["tablet", 810, 1080, true], ["tablet", 1080, 810, true], ["desktop", 1600, 1000, false], ["desktop", 760, 1000, false], ["phone", 390, 844, false], ["phone", 844, 390, false]]) {
    await device(kind, w, h);
    await goto(`${APP}/morning-pickup/tracking`);
    await waitFor("document.body");
    const m = await evaluate("return matchMedia('screen and (pointer: coarse) and (min-width: 640px) and (min-height: 600px)').matches;");
    check(`认平板：${kind} ${w}×${h} ⇒ ${want ? "是平板" : "不是平板"}`, m === want, String(m));
  }

  // ══ ① Morning Pickup Tracking ══
  const MT = `${APP}/morning-pickup/tracking`;
  const MT_READY = "document.querySelectorAll('table[data-freeze-table] tbody tr td').length > 5";
  const ACCOUNT = ["name", "order_number", "phone", "notes", "whatsapp", "checkin_status", "checkin_time", "relay_mark", "bus_mark", "driver_mark", "quantities", "vehicle_no", "driver", "guest_viewed", "pickup_time", "pickup_location", "arrived_at", "left_at", "sms_status", "email_status", "agent_name"];
  await ctl({ pref: JSON.stringify(ACCOUNT), endMinute: 1439, fail401: false, split: true });

  // 电脑上照旧：账号里的顺序、不冻结、Take action 小字。
  await device("desktop", 1600, 1000);
  await evaluate("localStorage.clear(); return 1;");
  await open(MT, MT_READY);
  const deskHeads = await evaluate(`return ${HEADS};`);
  check("① 电脑 1600：列顺序照账号里的 morning_col_order（Name 第一）", deskHeads[0] === "Name" && deskHeads[1] === "Order #" && deskHeads[2] === "Phone", JSON.stringify(deskHeads));
  check("① 电脑 1600：没有冻结列（格子不是 sticky）", await evaluate("return [...document.querySelectorAll('table[data-freeze-table] [data-freeze]')].every((c) => getComputedStyle(c).position !== 'sticky');"));
  const deskTake = await evaluate("const b = document.querySelector('[data-tablet-action]'); const r = b.getBoundingClientRect(); return { h: Math.round(r.height), border: getComputedStyle(b).borderTopWidth, color: getComputedStyle(b).color };");
  check("⑤ 电脑 1600：Take action 照旧一行小字（高 < 20px、没边框）", deskTake.h < 20 && deskTake.border === "0px", JSON.stringify(deskTake));
  const deskChat = await evaluate("return Math.round(document.querySelector('[data-tablet-chat]').getBoundingClientRect().height);");
  check("⑤ 电脑 1600：💬 Chat 照旧（高 < 30px）", deskChat < 30, String(deskChat));
  check("⑤ 电脑 1600：看不见的点击区不出（Bus # 链接、司机筛选、‹ ›、shortcut × 都没有 ::after）", await evaluate(`return ['[data-tap]', 'button[aria-label="Previous day"]', 'button[aria-label^="Remove "][data-tap]'].every((s) => [...document.querySelectorAll(s)].every((e) => getComputedStyle(e, '::after').content === 'none'));`));
  check("① 电脑 1600：Driver 那句「Driver changed after send」照旧不折行（一行）", await evaluate("const s = document.querySelector('[data-driver-followed]'); return !!s && getComputedStyle(s).whiteSpace !== 'normal' || (s && s.getClientRects().length === 1 && s.getBoundingClientRect().height < 20);"));
  const deskDriverW = await evaluate(`const th = ${thByLabel("Driver")}; return Math.round(th.getBoundingClientRect().width);`);

  // 平板竖屏：平板默认顺序（不读账号）、冻结、Driver 折行。
  await device(...TABLET_P);
  const before = (await mockLog()).length;
  await open(MT, MT_READY);
  const tabHeads = await evaluate(`return ${HEADS};`);
  const want = MT_TABLET.filter((l) => deskHeads.includes(l));
  check("① 平板竖屏：列顺序 = 平板默认（Order # · Name · Check-in · Bus # · Driver · Pickup Time · Pickup Location · Relay · Bus · Notes · WhatsApp …），不用账号里的", JSON.stringify(tabHeads) === JSON.stringify(want), `${JSON.stringify(tabHeads)} vs ${JSON.stringify(want)}`);
  check("① 平板：同一组列（没多没少）", tabHeads.length === deskHeads.length && tabHeads.every((h) => deskHeads.includes(h)));
  const fz = await evaluate(FREEZE);
  check("① 平板竖屏：Order # + Name 冻结（往右滑 400px，前两格不动、第三格跟着走）", fz.sticky && fz.scrolled >= 300 && fz.after[0] === fz.before[0] && fz.after[1] === fz.before[1] && fz.after[2] < fz.before[2] - 300, JSON.stringify(fz));
  check("① 平板：冻结的格子不透明（底色盖住滑过去的格子）、右边一道分隔线", fz.bg.includes("gradient") && fz.line.includes("inset"), JSON.stringify(fz));
  const pt = await evaluate(COLEDGE("Pickup Time"));
  check("① 平板竖屏：一屏看到 Order # … Pickup Time（不用滑）", pt && pt.right <= pt.box, JSON.stringify(pt));
  const drv = await evaluate(`const s = document.querySelector('[data-driver-followed]'); const th = ${thByLabel("Driver")}; return { span: Math.round(s.getBoundingClientRect().width), lines: Math.round(s.getBoundingClientRect().height / parseFloat(getComputedStyle(s).lineHeight || 14)), col: Math.round(th.getBoundingClientRect().width) };`);
  check(`① 平板：Driver 那句折行，Driver 列 ≤ 180px（电脑 ${deskDriverW}px）`, drv.span <= 150 && drv.col <= 180 && drv.col < deskDriverW, JSON.stringify(drv));
  const pl = await evaluate(COLEDGE("Pickup Location"));
  check("① 量：平板竖屏 Pickup Location 右边 / 框宽", !!pl, JSON.stringify(pl));
  console.log("   MEASURE mt portrait", JSON.stringify({ pt, pl, drv, deskDriverW }));
  await T.shot(require("path").join(__dirname, "logs", "tab-mt-p.png"));
  const noPref = (await mockLog()).slice(before).filter((e) => e.method === "PUT" && e.path.includes("user-prefs"));
  check("① 平板：打开页面不写账号偏好（没有 PUT user-prefs）", noPref.length === 0, JSON.stringify(noPref));

  // 平板上拖列：只存在这台 iPad（localStorage 平板键），不写账号、不动电脑那份。
  const deskLocal = await evaluate("return localStorage.getItem('npe_morning_col_order');");
  const b2 = (await mockLog()).length;
  await dragHead(thByLabel("Phone"), thByLabel("Check-in"));
  const dragged = await evaluate(`return ${HEADS};`);
  check("① 平板：拖 Phone 到 Check-in ⇒ Phone 排到 Check-in 前面", dragged.indexOf("Phone") === dragged.indexOf("Check-in") - 1, JSON.stringify(dragged));
  const stored = await evaluate("return JSON.parse(localStorage.getItem('npe_morning_col_order_tablet') || 'null');");
  check("① 平板：拖过的顺序只存在这台 iPad（npe_morning_col_order_tablet）", Array.isArray(stored) && stored[2] === "phone", JSON.stringify(stored));
  check("① 平板：拖列不写账号（没有 PUT morning_col_order）、电脑那份本机缓存不变", (await mockLog()).slice(b2).every((e) => !(e.method === "PUT" && e.path.includes("user-prefs"))) && (await evaluate("return localStorage.getItem('npe_morning_col_order');")) === deskLocal);
  await open(MT, MT_READY);
  check("① 平板：刷新后照这台 iPad 拖过的顺序", JSON.stringify(await evaluate(`return ${HEADS};`)) === JSON.stringify(dragged));
  await evaluate("localStorage.removeItem('npe_morning_col_order_tablet'); return 1;");

  // ⑤ 看得见地变大（平板）
  await open(MT, MT_READY);
  const take = await evaluate("const b = document.querySelector('[data-tablet-action]'); const r = b.getBoundingClientRect(); const cs = getComputedStyle(b); return { h: Math.round(r.height), border: cs.borderTopWidth, bc: cs.borderTopColor, color: cs.color, text: b.textContent.trim() };");
  check("⑤ 平板：Take action 变成约 40px 高的边框键，颜色照旧（橙 #c47a12，不是蓝）", take.h >= 40 && take.h <= 46 && take.border === "1px" && take.bc === take.color && take.color === deskTake.color && !/59, 130, 246/.test(take.color), JSON.stringify({ take, deskTake }));
  const undo = await evaluate("const b = [...document.querySelectorAll('[data-tablet-action]')].find((x) => x.textContent.includes('click to undo')); if (!b) return null; const r = b.getBoundingClientRect(); return { h: Math.round(r.height), color: getComputedStyle(b).color };");
  check("⑤ 平板：✓ 谁 (click to undo) 也是约 40px 的键，绿色照旧", undo && undo.h >= 40 && /46, 204, 113/.test(undo.color), JSON.stringify(undo));
  const chat = await evaluate("return Math.round(document.querySelector('[data-tablet-chat]').getBoundingClientRect().height);");
  check(`⑤ 平板：💬 Chat 40px 高（电脑 ${deskChat}px）`, chat >= 40 && chat <= 44, String(chat));

  // ⑤ 看不见地加大（平板）
  const busA = await evaluate(AFTER("document.querySelector('td a[data-tap][href]')"));
  check("⑤ 平板：Bus # 链接看不见地扩到 ≥ 44×44（外观大小不变）", busA && busA.w >= 44 && busA.h >= 44 && busA.eh < 30, JSON.stringify(busA));
  check("⑤ 平板：点 Bus # 链接上方 18px 也算点到它", await evaluate(HIT("document.querySelector('td a[data-tap][href]')", 0, -18)));
  const pill = await evaluate(AFTER("document.querySelector('[aria-label=\"Filter by driver\"] button')"));
  check("⑤ 平板：司机筛选按钮看不见地扩到 44px 高（不被裁：overflow 可见）", pill && pill.h >= 44 && pill.eh < 30 && (await evaluate("return getComputedStyle(document.querySelector('[aria-label=\"Filter by driver\"] button')).overflow === 'visible';")), JSON.stringify(pill));
  check("⑤ 平板：点筛选按钮下方 9px 也算点到它", await evaluate(HIT("document.querySelector('[aria-label=\"Filter by driver\"] button')", 0, 9)));
  const prev = await evaluate(AFTER("document.querySelector('button[aria-label=\"Previous day\"]')"));
  check("⑤ 平板：日期 ‹ › 看不见地扩到 44×44（键还是 32px）", prev && prev.w >= 44 && prev.h >= 44 && prev.ew === 32, JSON.stringify(prev));
  const x = await evaluate(AFTER("document.querySelector('button[aria-label^=\"Remove \"][data-tap]')"));
  check("⑤ 平板：shortcut × 只往上下扩到 44px，宽度不变（不抢旁边的名字）", x && x.h >= 44 && Math.round(x.w) === x.ew, JSON.stringify(x));
  check("⑤ 平板：点 × 上方 12px 算点到 ×（没被条裁掉）", await evaluate(HIT("document.querySelector('button[aria-label^=\"Remove \"][data-tap]')", 0, -12)));
  check("⑤ 平板：点 × 左边 3px 外照旧是它旁边的页面名字", await evaluate(`const e = document.querySelector('button[aria-label^="Remove "][data-tap]'); const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.left - 3, r.top + r.height / 2); return !!h && !e.contains(h) && !!h.closest('li');`));
  check("⑤ 平板：shortcut 条的位置、高度不变（让出的上下空间被外边距抵掉）", await evaluate("const u = document.querySelector('ul[data-tap-room]'); const cs = getComputedStyle(u); return cs.paddingTop === '8px' && cs.marginTop === '-8px';"));
  for (const [label, sel] of [["Today", "[...document.querySelectorAll('button[data-tap]')].find((b) => b.textContent.trim() === 'Today')"], ["↻ Refresh", "[...document.querySelectorAll('button[data-tap]')].find((b) => b.textContent.includes('Refresh'))"]]) {
    const a = await evaluate(AFTER(sel));
    check(`⑤ 平板：${label} 看不见地扩到 ≥ 44px 高`, a && a.h >= 44, JSON.stringify(a));
  }

  // 横屏
  await device(...TABLET_L);
  await open(MT, MT_READY);
  const plL = await evaluate(COLEDGE("Pickup Location"));
  check("① 平板横屏：一屏看到 Pickup Location（到它为止不用滑）", plL && plL.right <= plL.box, JSON.stringify(plL));
  const fzL = await evaluate(FREEZE);
  check("① 平板横屏：冻结照样", fzL.sticky && fzL.after[0] === fzL.before[0] && fzL.after[1] === fzL.before[1], JSON.stringify(fzL));
  console.log("   MEASURE mt landscape", JSON.stringify({ plL }));
  await T.shot(require("path").join(__dirname, "logs", "tab-mt-l.png"));

  // 手机 390（照旧一人一行的列表，没表格、没平板样式）
  await device("phone", 390, 844);
  await open(MT, "document.querySelector('main') && document.body.textContent.includes('ZZ Test')");
  check("① 手机 390：照旧一人一行的列表（没有那张表）", await evaluate("return !document.querySelector('table[data-freeze-table]');"));
  check("⑤ 手机 390：看不见的点击区不出", await evaluate("return [...document.querySelectorAll('[data-tap]')].every((e) => getComputedStyle(e, '::after').content === 'none');"));

  // ══ ② Tour Tracking ══
  await upstream("tt");
  await ctl({ pref: null });
  const TT = `${APP}/tour-confirmation/tracking?date=2026-10-10`;
  const TT_READY = "document.querySelectorAll('table[data-freeze-table] tr[data-id] td').length > 5";
  const TT_HEADS = "return [...document.querySelector('table[data-freeze-table]').tHead.rows[0].cells].map((c) => c.dataset.col || 'file');";
  await device("desktop", 1600, 1000);
  await evaluate("localStorage.clear(); return 1;");
  await open(TT, TT_READY);
  const ttDesk = await evaluate(TT_HEADS);
  check("② 电脑 1600：列顺序照旧（Order # · (Order Status) · Status · Tour · Tour Date · Guest Name …）", ttDesk[0] === "order_number" && ttDesk.indexOf("status") < ttDesk.indexOf("tour") && ttDesk.indexOf("tour_date") < ttDesk.indexOf("guest_name"), JSON.stringify(ttDesk));
  check("② 电脑 1600：没有冻结列", await evaluate("return [...document.querySelectorAll('table[data-freeze-table] [data-freeze]')].every((c) => getComputedStyle(c).position !== 'sticky');"));
  const ttDeskTake = await evaluate("const b = document.querySelector('[data-tablet-action]'); return { h: Math.round(b.getBoundingClientRect().height), color: getComputedStyle(b).color };");

  await device(...TABLET_P);
  const tb = (await mockLog()).length;
  await open(TT, TT_READY);
  const ttTab = await evaluate(TT_HEADS);
  const ttWant = TT_TABLET.filter((k) => ttDesk.includes(k));
  check("② 平板竖屏：列顺序 = 平板默认（Order # · Guest Name · Status · Notes · WhatsApp · Tour · Party · Phone …）", JSON.stringify(ttTab) === JSON.stringify(ttWant), `${JSON.stringify(ttTab)} vs ${JSON.stringify(ttWant)}`);
  const wa = await evaluate(COLEDGE("whatsapp"));
  check("② 平板竖屏：一屏看到 Notes、WhatsApp（Take action 在里面，不用滑）", wa && wa.right <= wa.box, JSON.stringify(wa));
  console.log("   MEASURE tt portrait", JSON.stringify({ wa }));
  const ttFz = await evaluate(FREEZE);
  check("② 平板竖屏：Order # + Guest Name 冻结", ttFz.sticky && ttFz.after[0] === ttFz.before[0] && ttFz.after[1] === ttFz.before[1] && ttFz.after[2] < ttFz.before[2] - 300, JSON.stringify(ttFz));
  const ttTake = await evaluate("const b = [...document.querySelectorAll('[data-tablet-action]')].find((x) => x.textContent.includes('Take action')); const r = b.getBoundingClientRect(); const cs = getComputedStyle(b); return { h: Math.round(r.height), color: cs.color, bc: cs.borderTopColor };");
  check(`② 平板：Take action 约 40px 的边框键，颜色照旧（电脑 ${ttDeskTake.h}px）`, ttTake.h >= 40 && ttTake.color === ttTake.bc && ttTake.color === ttDeskTake.color, JSON.stringify({ ttTake, ttDeskTake }));
  check("② 平板：打开页面不写 tour_col_order", (await mockLog()).slice(tb).every((e) => !(e.method === "PUT" && e.path.includes("user-prefs"))));
  await T.shot(require("path").join(__dirname, "logs", "tab-tt-p.png"));
  const tb2 = (await mockLog()).length;
  await dragHead("document.querySelector('th[data-col=party]')", "document.querySelector('th[data-col=status]')");
  const ttDragged = await evaluate(TT_HEADS);
  check("② 平板：拖 Party 到 Status ⇒ Party 排到 Status 前面", ttDragged.indexOf("party") === ttDragged.indexOf("status") - 1, JSON.stringify(ttDragged));
  check("② 平板：拖过的顺序只存在这台 iPad（npe_ops_tour_col_order_tablet），不写账号、不动电脑缓存", (await evaluate("const v = JSON.parse(localStorage.getItem('npe_ops_tour_col_order_tablet') || 'null'); return Array.isArray(v) && v[2] === 'party' && !localStorage.getItem('npe_ops_tour_col_order');")) && (await mockLog()).slice(tb2).every((e) => !(e.method === "PUT" && e.path.includes("user-prefs"))));
  await evaluate("localStorage.removeItem('npe_ops_tour_col_order_tablet'); return 1;");

  // ⑤ 勾选框 22px（☰ Columns 里的勾）
  await evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Columns')).click(); return 1;");
  await sleep(400);
  const cbT = await evaluate("const c = [...document.querySelectorAll('input[type=checkbox]')].find((x) => x.offsetParent); return c ? Math.round(c.getBoundingClientRect().width) : null;");
  await device(...TABLET_L);
  await open(TT, TT_READY);
  const waL = await evaluate(COLEDGE("whatsapp"));
  check("② 平板横屏：一屏看到 Notes、WhatsApp", waL && waL.right <= waL.box, JSON.stringify(waL));
  await device("desktop", 1600, 1000);
  await open(TT, TT_READY);
  await evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Columns')).click(); return 1;");
  await sleep(400);
  const cbD = await evaluate("const c = [...document.querySelectorAll('input[type=checkbox]')].find((x) => x.offsetParent); return c ? Math.round(c.getBoundingClientRect().width) : null;");
  check(`⑤ 勾选框：平板 22px、电脑照旧（${cbD}px）`, cbT === 22 && cbD < 22, JSON.stringify({ cbT, cbD }));

  // ══ ③ Bus Manifest ══
  await upstream("mf");
  const MF = `${APP}/dispatch/manifest?date=2026-10-05&tour=3`;
  const MF_READY = "document.querySelector('main [role=group] input')";
  const MF_MEAS = `const g = document.querySelector('main [role=group]'); const t = g.closest('table'); const box = t.closest('.overflow-x-auto');
    const exc = [...t.querySelectorAll('td')].find((td) => td.textContent.trim() === 'Excalibur'); const rg = document.createRange(); if (exc) rg.selectNodeContents(exc);
    return { table: t.offsetWidth, box: box.clientWidth, scroll: box.scrollWidth, cols: getComputedStyle(g).gridTemplateColumns.split(' ').length, colW: getComputedStyle(g).gridTemplateColumns, excLines: exc ? rg.getClientRects().length : null, page: document.documentElement.scrollWidth > innerWidth + 1 };`;
  const STRIP = `document.querySelectorAll('main [class*="tablet:"]').forEach((e) => { e.className = e.className.split(' ').filter((c) => !c.startsWith('tablet:')).join(' '); }); return 1;`;
  await device(...TABLET_P);
  await open(MF, MF_READY, 40000);
  const mfP = await evaluate(MF_MEAS);
  await T.shot(require("path").join(__dirname, "logs", "tab-mf-p.png"));
  await evaluate(STRIP);
  await sleep(400);
  const mfP0 = await evaluate(MF_MEAS);
  console.log("   MEASURE mf portrait after", JSON.stringify(mfP), "before(去掉平板样式)", JSON.stringify(mfP0));
  check(`③ 平板竖屏：确认信息框不再把表撑宽（没改前 表 ${mfP0.table} / 框 ${mfP0.box}），现在不用左右滑`, mfP.scroll <= mfP.box + 1 && mfP.table <= mfP.box + 1 && mfP0.scroll > mfP0.box + 1 && !mfP.page, JSON.stringify({ mfP, mfP0 }));
  check("③ 平板：确认信息框固定 4 格", mfP.cols === 4, mfP.colW);
  check("③ 平板竖屏：「Excalibur」不拆字（一行）", mfP.excLines === 1, String(mfP.excLines));
  await device(...TABLET_L);
  await open(MF, MF_READY, 40000);
  const mfL = await evaluate(MF_MEAS);
  check("③ 平板横屏：放得下、4 格", mfL.scroll <= mfL.box + 1 && mfL.cols === 4, JSON.stringify(mfL));
  for (const w of [760, 1600]) {
    await device("desktop", w, 1000);
    await open(MF, MF_READY, 40000);
    const d = await evaluate(MF_MEAS);
    await evaluate(STRIP);
    await sleep(300);
    const d0 = await evaluate(MF_MEAS);
    check(`③ 电脑 ${w}：Bus Manifest 跟没改一样（表宽 ${d.table}、确认框 ${d.cols} 格 auto-fit）`, d.table === d0.table && d.scroll === d0.scroll && d.colW === d0.colW && d.cols !== 4, JSON.stringify({ d, d0 }));
  }

  // ④ ↑↓（在 Bus Manifest 页的外框里）
  for (const [kind, w, h, size] of [["tablet", 810, 1080, 44], ["desktop", 1600, 1000, 34], ["phone", 390, 844, 30]]) {
    await device(kind, w, h);
    await open(MF, "document.querySelector('button[aria-label=\"Scroll to top\"]')", 40000);
    const s = await evaluate("const r = document.querySelector('button[aria-label=\"Scroll to top\"]').getBoundingClientRect(); return { w: Math.round(r.width), right: Math.round(document.documentElement.clientWidth - r.right) };");
    check(`⑤ ↑↓：${kind} ${w} ⇒ ${size}px（位置照旧离右 18px）`, s.w === size && s.right === 18, JSON.stringify(s));
  }

  // ⑤ Dispatch 勾选框（只靠全站 CSS，不动 Dispatch 组件）
  await upstream("da");
  for (const [kind, w, h] of [TABLET_P, ["desktop", 1600, 1000]]) {
    await device(kind, w, h);
    await open(`${APP}/dispatch?date=2026-10-05`, "document.querySelector('main input[type=checkbox][data-needs-assistant]')", 40000);
    const sizes = await evaluate("return [...document.querySelectorAll('main input[type=checkbox]')].filter((c) => c.offsetParent && !c.classList.contains('sr-only')).map((c) => Math.round(c.getBoundingClientRect().width));");
    check(`⑤ Dispatch 勾选框：${kind} ⇒ ${kind === "tablet" ? "全部 22px" : "照旧（< 22px）"}`, sizes.length > 0 && (kind === "tablet" ? sizes.every((s) => s === 22) : sizes.every((s) => s < 22)), JSON.stringify(sizes));
  }

  // ══ ④ Relay list ══
  await upstream("rl");
  const RL = `${APP}/dispatch/relay-list?date=2026-11-03`;
  const RL_READY = "document.querySelector('.rl-sheet')";
  const RL_MEAS = `const s = document.querySelector('[data-rl-scale]'); const o = s.parentElement; const sh = [...document.querySelectorAll('.rl-sheet')];
    return { box: o.clientWidth, overflowX: getComputedStyle(o).overflowX, canScroll: getComputedStyle(o).overflowX !== 'hidden' && o.scrollWidth > o.clientWidth + 1, transform: s.style.transform, sheet: sh[0].offsetWidth, drawn: Math.round(sh[0].getBoundingClientRect().width),
      fit: sh.map((x) => [x.style.getPropertyValue('--rl-gap'), x.style.getPropertyValue('--rl-py'), x.style.getPropertyValue('--rl-px'), x.style.paddingLeft, x.hasAttribute('data-squeezed')].join('|')),
      warn: [...document.querySelectorAll('[data-relay-fit-warn]')].map((w) => w.dataset.pages + '/' + w.dataset.wide), breaks: [...document.querySelectorAll('[data-relay-page-break]')].map((m) => m.offsetTop), page: document.documentElement.scrollWidth > innerWidth + 1 };`;
  await ctl({ many: false });
  await device(...TABLET_P);
  await open(RL, RL_READY, 40000);
  await sleep(800);
  const rlP = await evaluate(RL_MEAS);
  console.log("   MEASURE rl portrait", JSON.stringify({ box: rlP.box, sheet: rlP.sheet, drawn: rlP.drawn, transform: rlP.transform }));
  check(`④ 平板竖屏：整张纸按比例缩到屏宽（纸 ${rlP.sheet}px → 画 ${rlP.drawn}px，框 ${rlP.box}px），不用左右滑、整页不晃`, /^scale\(0\.\d+\)$/.test(rlP.transform) && Math.abs(rlP.drawn - rlP.box) <= 1 && !rlP.canScroll && !rlP.page, JSON.stringify(rlP));
  await T.shot(require("path").join(__dirname, "logs", "tab-rl-p.png"));
  check("④ 平板竖屏：↑↓ 照旧（不动）", await evaluate("const r = document.querySelector('button[aria-label=\"Scroll to top\"]').getBoundingClientRect(); return Math.round(document.documentElement.clientWidth - r.right) === 18;"));
  await device(...TABLET_L);
  await open(RL, RL_READY, 40000);
  const rlL = await evaluate(RL_MEAS);
  check("④ 平板横屏：纸放得下，不缩", !rlL.transform && rlL.drawn === rlL.sheet, JSON.stringify(rlL));
  await device("desktop", 810, 1080);
  await open(RL, RL_READY, 40000);
  const rlD = await evaluate(RL_MEAS);
  check("④ 电脑 810：照旧（不缩、纸里左右滑）", !rlD.transform && rlD.canScroll && rlD.drawn === rlD.sheet, JSON.stringify(rlD));
  // 自动压 / 换页线：平板缩了以后算出来的跟电脑一模一样（屏幕 = 打印）
  for (const many of [22, 40]) {
    await ctl({ many });
    await device("desktop", 810, 1080);
    await open(RL, RL_READY, 40000);
    await sleep(800);
    const d = await evaluate(RL_MEAS);
    await device(...TABLET_P);
    await open(RL, RL_READY, 40000);
    await sleep(800);
    const t = await evaluate(RL_MEAS);
    check(`④ 平板缩了以后，${many} 站的自动压、黄框页数、换页线位置跟电脑一样`, JSON.stringify(t.fit) === JSON.stringify(d.fit) && JSON.stringify(t.warn) === JSON.stringify(d.warn) && JSON.stringify(t.breaks) === JSON.stringify(d.breaks) && /^scale/.test(t.transform), JSON.stringify({ t: [t.fit, t.warn, t.breaks], d: [d.fit, d.warn, d.breaks] }));
    if (many === 40) {
      const pdf = async () => { const r = await cdp("Page.printToPDF", { printBackground: true, preferCSSPageSize: true }); return (Buffer.from(r.data, "base64").toString("latin1").match(/\/Type\s*\/Page(?!s)/g) || []).length; };
      const tabPages = await pdf();
      await cdp("Emulation.setEmulatedMedia", { media: "print" });
      const pr = await evaluate("const s = document.querySelector('[data-rl-scale]'); return { t: getComputedStyle(s).transform, w: getComputedStyle(s).width, mb: getComputedStyle(s).marginBottom, ox: getComputedStyle(s.parentElement).overflowX };");
      await cdp("Emulation.setEmulatedMedia", { media: "", features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] });
      await device("desktop", 810, 1080);
      await open(RL, RL_READY, 40000);
      await sleep(800);
      const deskPages = await pdf();
      check(`④ 打印不变：平板上打印出的页数 = 电脑（${deskPages} 页）；打印时不缩、不裁`, tabPages === deskPages && pr.t === "none" && pr.mb === "0px" && pr.ox === "visible", JSON.stringify({ tabPages, deskPages, pr }));
    }
  }
  await ctl({ many: false });

  // ══ ⑤ Daily report 的 Details ══
  await upstream("dor");
  await ctl({ reset: true, superadmin: true, supervisor: true, visible: true });
  for (const [kind, w, h] of [TABLET_P, ["desktop", 1600, 1000]]) {
    await device(kind, w, h);
    await open(`${APP}/daily-report`, "[...document.querySelectorAll('button[data-tap]')].some((b) => /Details/.test(b.textContent))", 40000);
    const d = await evaluate(AFTER("[...document.querySelectorAll('button[data-tap]')].find((b) => /Details/.test(b.textContent))"));
    check(`⑤ Daily report「Details」：${kind} ⇒ ${kind === "tablet" ? "看不见地扩到 44px" : "照旧（没有 ::after）"}`, d && (kind === "tablet" ? d.h >= 44 && d.w >= 44 && d.eh < 24 : d.content === "none"), JSON.stringify(d));
  }
}

(async () => {
  await T.start();
  try {
    await run();
  } catch (e) {
    check("跑完没出错", false, e.stack || String(e));
  } finally {
    T.stop();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
