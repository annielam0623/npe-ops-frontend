// 周三确认下周排班（员工这一边；G138 改版 Annie 2026-10-30「动手」：整张周表、拖自己的卡片换班 / 改天、打开 off 那天加班、周四 12 点期限）：/schedule/confirm 和邮件链接 /schedule/confirm/link/<token>。
// 前提：mock（sc-mock.js）和 app 的端口用 APP_URL / MOCK_URL / CDP_PORT / MOCK_PORT / CHROME_PROFILE 指定。只连 mock，不发任何真实通知 / 邮件。
const { spawn } = require("child_process");
const path = require("path");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9333;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  → ${detail}` : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ctl(body) {
  await fetch(`${MOCK}/__ctl`, { method: "POST", body: JSON.stringify(body) });
}
async function mockLog() {
  return (await fetch(`${MOCK}/__log`)).json();
}
const since = async (n, f) => (await mockLog()).slice(n).filter(f);

let ws;
let msgId = 0;
const pending = new Map();
function cdp(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expr) {
  const r = await cdp("Runtime.evaluate", {
    expression: `(async () => { ${expr} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
  }
  return r.result.value;
}
async function waitFor(expr, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      if (await evaluate(`return !!(${expr});`)) return true;
    } catch {}
    await sleep(150);
  }
  return false;
}
// 真鼠标拖（不是合成 DragEvent）：CDP 拦下 Chrome 自己起的拖拽，再在目标上 dragEnter → dragOver → drop。
// 合成事件会跳过 dragstart / 浏览器自己的判断，线上「拖不动」那种问题测不出来（G298 2026-11-19）。
const cdpEvents = [];
async function realDrag(fromSel, toSel) {
  const box = (sel) => evaluate(`const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);
  const a = await box(fromSel);
  const b = await box(toSel);
  await cdp("Input.setInterceptDrags", { enabled: true });
  cdpEvents.length = 0;
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x, y: a.y });
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: a.x, y: a.y, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 10; i++)
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x + ((b.x - a.x) * i) / 10, y: a.y + ((b.y - a.y) * i) / 10, button: "left", buttons: 1 });
  let drag = null;
  for (let i = 0; i < 20 && !drag; i++) { drag = cdpEvents.find((e) => e.method === "Input.dragIntercepted"); if (!drag) await sleep(50); }
  if (!drag) {
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: b.x, y: b.y, button: "left", buttons: 0, clickCount: 1 });
    await cdp("Input.setInterceptDrags", { enabled: false });
    return false;
  }
  const data = drag.params.data;
  for (const type of ["dragEnter", "dragOver", "drop"]) await cdp("Input.dispatchDragEvent", { type, x: b.x, y: b.y, data });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: b.x, y: b.y, button: "left", buttons: 0, clickCount: 1 });
  await cdp("Input.setInterceptDrags", { enabled: false });
  return true;
}

async function goto(url) {
  await cdp("Page.navigate", { url });
  await sleep(300);
}

// 合成一次「把自己的卡片拖到格子上」：同一个 DataTransfer 走 dragover → drop（拖的是 slot id）。
const DROP = `
window.$drop = (slotId, target) => {
  if (!target) return false;
  const dt = new DataTransfer();
  dt.setData('text/x-slot', String(slotId));
  target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
  target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  return true;
};
window.$cell = (k) => document.querySelector('[data-cell="' + k + '"]');
window.$slot = (id) => document.querySelector('[data-slot="' + id + '"]');
window.$btn = (text, root=document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text));
`;

async function main() {
  const chrome = spawn(CHROME, [
    "--headless=new",
    "--disable-gpu",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, process.env.CHROME_PROFILE || "chrome-profile")}`,
    "--window-size=1600,1000",
    "about:blank",
  ]);
  let targets;
  for (let i = 0; i < 50; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      if (targets.find((t) => t.type === "page")) break;
    } catch {}
    await sleep(200);
  }
  const page = targets.find((t) => t.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method) cdpEvents.push(msg);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    }
  };
  await cdp("Page.enable");
  await cdp("Runtime.enable");

  try {
    await run();
  } finally {
    ws.close();
    chrome.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

const CONFIRM = `${APP}/schedule/confirm?week=2026-11-01`;
const reqCards = (k) => `[...$cell('${k}').querySelectorAll('[data-req-card]')]`;
const status = () => evaluate("return document.querySelector('[data-confirm-status]').textContent;");

async function open(url = CONFIRM) {
  await goto(url);
  await waitFor("document.querySelector('[data-confirm-grid]')");
  await evaluate(DROP);
}

async function run() {
  // ── 员工（Jing）打开确认页：就是那张周表 ──
  await ctl({ reset: true, unavail: false, fail401: false, past: false, published: false, peerAsk: false });
  await open();
  // My schedule 4A（Annie 2026-11-19）：旧网址 /schedule/confirm?week=… 跳到 /my-schedule?week=…；标题 My schedule；换周键。
  check("My schedule 4A · /schedule/confirm?week=2026-11-01 ⇒ /my-schedule?week=2026-11-01，标题 My schedule", await evaluate("return location.pathname === '/my-schedule' && location.search === '?week=2026-11-01' && document.querySelector('main h1').textContent === 'My schedule';"), await evaluate("return location.href + ' | ' + (document.querySelector('main h1')?.textContent ?? '');"));
  check("My schedule · 换周：‹ 10/25 那周、› 11/8 那周、This week / Next week 都链到 /my-schedule?week=…", await evaluate("const n = document.querySelector('[data-my-week-nav]'); const h = (l) => n.querySelector('[aria-label=\"' + l + '\"]').getAttribute('href'); const all = [...n.querySelectorAll('a')].map((a) => a.getAttribute('href')); return h('Previous week') === '/my-schedule?week=2026-10-25' && h('Next week') === '/my-schedule?week=2026-11-08' && n.textContent.includes('11/1 – 11/7') && all.length === 4 && all.every((x) => x.startsWith('/my-schedule?week=') && x.length === '/my-schedule?week=2026-11-01'.length);"), await evaluate("return document.querySelector('[data-my-week-nav]')?.outerHTML ?? 'none';"));
  const q = (await since(0, (e) => e.path === "/api/schedule/confirmation"))[0]?.q;
  check("登录进来：GET /api/schedule/confirmation?week=2026-11-01", q?.week === "2026-11-01", JSON.stringify(q));
  check(
    "标题 Your schedule · 11/1 – 11/7 (draft)；期限 Please confirm by Thu, Oct 29, 12:00 PM；状态 Waiting for your answer",
    await evaluate("const h = document.querySelector('[data-confirm] h2').textContent.replace(/\\s+/g, ' '); return h.includes('Your schedule · 11/1 – 11/7 (draft)') && document.querySelector('[data-confirm-deadline]').textContent === 'Please confirm by Thu, Oct 29, 12:00 PM' && document.querySelector('[data-confirm-status]').textContent === 'Waiting for your answer';"),
    await evaluate("return document.querySelector('[data-confirm]').innerText.slice(0, 300);"),
  );
  check(
    "同线上周表：一人一行（Jing (you) / Lizzie / Nadia / Veronica）× 7 天，班次卡带时间",
    await evaluate("const names = [...document.querySelectorAll('[data-row-name]')].map(e => e.dataset.rowName); return JSON.stringify(names) === JSON.stringify(['Jing','Lizzie','Nadia','Veronica']) && document.querySelectorAll('[data-cell]').length === 28 && document.querySelector('[data-row-name=Jing]').textContent.includes('(you)') && $cell('Lizzie|2026-11-02').textContent.includes('Open') && $cell('Lizzie|2026-11-02').textContent.includes('2:00 AM – 12:00 PM');"),
  );
  check("别人的休假只写 Off（Veronica Sat）；空班不出现在任何人的行里", await evaluate("return $cell('Veronica|2026-11-07').textContent.trim() === 'Off' && !document.querySelector('[data-slot=\"119\"]');"));
  check(
    "只有自己的卡片能拖（⠿）：Jing 4 张 draggable，别人的都不能拖",
    await evaluate("const all = [...document.querySelectorAll('[data-slot]')]; const drag = all.filter(e => e.draggable).map(e => e.dataset.slot); return JSON.stringify(drag) === JSON.stringify(['100','101','102','103']) && all.filter(e => e.draggable).every(e => e.textContent.includes('⠿'));"),
  );
  check(
    "Looks good 不是蓝的；Send my changes 是蓝色提交键、没改动时点不了",
    await evaluate("const a = document.querySelector('[data-confirm-accept]'); const s = document.querySelector('[data-confirm-send]'); return a.textContent === 'Looks good' && !a.className.includes('3b82f6') && s.className.includes('bg-[#3b82f6]') && s.disabled;"),
  );

  // ── 拖到别人有班的格子 = 换班 ──
  await evaluate("window.$drop(103, $slot(105));");
  await waitFor("document.querySelector('[data-split=\"105\"]')");
  check(
    "Jing 的 Sat Close 拖到 Lizzie 的 Mon Open：那格一分为二「Jing request / Lizzie original」",
    await evaluate("const t = document.querySelector('[data-split=\"105\"]').textContent; return t.includes('Jing request') && t.includes('Lizzie original');"),
  );
  check(
    "Jing 原来的 Sat 变淡「↔ to Lizzie if they agree」；Jing 的 Mon、Lizzie 的 Sat 出亮黄卡片；状态 1 change, not sent yet",
    (await evaluate("return $slot(103).className.includes('opacity-40') && $slot(103).textContent.includes('↔ to Lizzie if they agree');")) &&
      (await evaluate(`return ${reqCards("Jing|2026-11-02")}.some(c => c.textContent.includes('↔ from Lizzie · not sent')) && ${reqCards("Lizzie|2026-11-07")}.some(c => c.textContent.includes('↔ from Jing · not sent'));`)) &&
      (await status()) === "1 change, not sent yet",
    await evaluate("return document.querySelector('[data-confirm-grid]').innerText.slice(0, 600);"),
  );
  check("有没发的改动时 Looks good 点不了、Send 能点", await evaluate("return document.querySelector('[data-confirm-accept]').disabled && !document.querySelector('[data-confirm-send]').disabled;"));

  // ── 拖到自己没班的那天 = 改天上 ──
  await evaluate("window.$drop(102, $cell('Jing|2026-11-06'));");
  await waitFor(`${reqCards("Jing|2026-11-06")}.length === 1`);
  check(
    "Jing 的 Thu Close 拖到她自己的 Fri：Fri 出亮黄「moved here · not sent」，Thu 变淡「moving to Fri」",
    await evaluate(`return ${reqCards("Jing|2026-11-06")}[0].textContent.includes('moved here · not sent') && $slot(102).textContent.includes('moving to Fri');`),
  );

  // ── 别人的卡片不能拖、空班不能当换班目标 ──
  await evaluate("window.$drop(105, $cell('Jing|2026-11-04')); window.$drop(104, $slot(109));");
  await sleep(200);
  check("拿别人的班（Lizzie）去拖：什么都不变", (await status()) === "2 changes, not sent yet");

  // ── 把自己 off 的那天打开 = 加班 ──
  await evaluate("document.querySelector('[data-add-day=\"2026-11-04\"]').click();");
  await waitFor("document.querySelector('[data-add-picker]')");
  check(
    "Wed 点 + Work this day：只能从已有班次选（Open / Mid / Close，带默认时间）",
    await evaluate("const t = [...document.querySelectorAll('[data-add-shift]')].map(b => b.textContent); return JSON.stringify(t) === JSON.stringify(['Open · 2:00 AM – 12:00 PM','Mid · 10:00 AM – 6:00 PM','Close · 11:30 AM – 9:30 PM']);"),
  );
  await evaluate("document.querySelector('[data-add-shift=open]').click();");
  await waitFor(`${reqCards("Jing|2026-11-04")}.length === 1`);
  check("选 Open：Wed 出亮黄「+ extra shift · not sent」；3 changes", (await evaluate(`return ${reqCards("Jing|2026-11-04")}[0].textContent.includes('+ extra shift · not sent');`)) && (await status()) === "3 changes, not sent yet");
  check(
    "Your changes 列出三条（都写 Not sent yet，带 ✕）",
    await evaluate("const t = [...document.querySelectorAll('[data-draft]')].map(d => d.textContent); return t.length === 3 && t[0].includes('⇄ Sat Close ↔ Lizzie\\'s Mon Open — Lizzie is asked first') && t[1].includes('→ Move Thu Close to Fri') && t[2].includes('+ Work Wed 11/4 · Open (extra shift)') && t.every(x => x.includes('Not sent yet'));"),
    await evaluate("return [...document.querySelectorAll('[data-draft]')].map(d => d.textContent).join(' | ');"),
  );
  await evaluate("document.querySelectorAll('[data-draft] button')[2].click();");
  await waitFor("document.querySelectorAll('[data-draft]').length === 2");
  check("✕ 撤回一条：Wed 的亮黄卡片也没了", await evaluate(`return ${reqCards("Jing|2026-11-04")}.length === 0;`));
  await evaluate("document.querySelector('[data-add-day=\"2026-11-04\"]').click();");
  await waitFor("document.querySelector('[data-add-picker]')");
  await evaluate("document.querySelector('[data-add-shift=open]').click();");
  await waitFor("document.querySelectorAll('[data-draft]').length === 3");

  // ── 手机上拖不动：点自己的卡片，再点目标 ──
  await evaluate("$slot(100).click();");
  await sleep(150);
  check("点自己的卡片：高亮一圈，别人的班出虚线框可点", await evaluate("return $slot(100).className.includes('ring-2') && $slot(108).className.includes('outline-dashed');"));
  await evaluate("$slot(100).click();");
  await sleep(150);
  check("再点一次取消高亮", await evaluate("return !$slot(100).className.includes('ring-2');"));

  let from = (await mockLog()).length;
  await evaluate("document.querySelector('[data-confirm-send]').click();");
  await waitFor("document.querySelector('[data-confirm-status]').textContent === 'Your changes were sent.'");
  const ch = (await since(from, (e) => e.path === "/api/schedule/confirmation/changes"))[0]?.body;
  check(
    "Send my changes：POST …/changes {week_start, requests: swap / move / add}",
    ch?.week_start === "2026-11-01" &&
      JSON.stringify(ch.requests) ===
        JSON.stringify([
          { kind: "swap", my_slot_id: 103, their_slot_id: 105 },
          { kind: "move", my_slot_id: 102, date: "2026-11-06" },
          { kind: "add", date: "2026-11-04", shift_type: "open" },
        ]),
    JSON.stringify(ch),
  );
  check(
    "发出后：绿字 ✓ Sent · 时间；Your changes 写状态 Waiting for Lizzie / Waiting for approval；格子里写 asked / waiting for approval",
    (await evaluate("const s = document.querySelector('[data-confirm-sent]'); return !!s && /^✓ Sent · \\d{1,2}:\\d\\d [AP]M$/.test(s.textContent) && s.className.includes('emerald');")) &&
      (await evaluate("const t = [...document.querySelectorAll('[data-sent-request]')].map(d => d.textContent); return t.length === 3 && t[0].includes('Waiting for Lizzie') && t[1].includes('Waiting for approval') && t[2].includes('Waiting for approval') && document.querySelectorAll('[data-draft]').length === 0;")) &&
      (await evaluate(`return ${reqCards("Lizzie|2026-11-07")}.some(c => c.textContent.includes('↔ from Jing · asked')) && ${reqCards("Jing|2026-11-06")}[0].textContent.includes('moved here · waiting for approval');`)),
    await evaluate("return document.querySelector('[data-confirm]').innerText.slice(-400);"),
  );
  check("发出后 Looks good 收起（已经回过了）", await evaluate("return !document.querySelector('[data-confirm-accept]');"));

  // ── Looks good ──
  await ctl({ reset: true });
  await open();
  from = (await mockLog()).length;
  await evaluate("document.querySelector('[data-confirm-accept]').click();");
  await waitFor("document.querySelector('[data-confirm-status]').textContent === 'You said it looks good.'");
  const ac = (await since(from, (e) => e.path === "/api/schedule/confirmation/accept"))[0]?.body;
  check("Looks good：POST …/accept {week_start}；状态 You said it looks good.", ac?.week_start === "2026-11-01", JSON.stringify(ac));

  // ── 别人找我换班：Accept 在前、Decline 在后 ──
  await ctl({ reset: true, peerAsk: true });
  await open();
  check(
    "Nadia 找我换班：黄色提示写清谁上谁的班；我的 Tue Mid 一分为二「Nadia request / Jing original」",
    await evaluate("const b = document.querySelector('[data-peer-ask]').textContent; return b.includes('Nadia asked to swap with you: you take Nadia\\'s Wed Close 11:30 AM – 9:30 PM, Nadia takes your Tue Mid 10:00 AM – 6:00 PM.') && document.querySelector('[data-split=\"101\"]').textContent.includes('Nadia request');"),
    await evaluate("return document.querySelector('[data-peer-ask]')?.textContent;"),
  );
  check(
    "成对的键 Accept 在前（蓝）、Decline 在后",
    await evaluate("const bs = [...document.querySelector('[data-peer-ask]').querySelectorAll('button')]; return bs.map(b => b.textContent).join('/') === 'Accept/Decline' && bs[0].className.includes('3b82f6') && !bs[1].className.includes('3b82f6');"),
  );
  from = (await mockLog()).length;
  await evaluate("document.querySelector('[data-peer-ask] [data-peer-accept]').click();");
  await waitFor("!document.querySelector('[data-peer-ask]')");
  const ans = (await since(from, (e) => e.path === "/api/schedule/confirmation/requests/900/answer"))[0]?.body;
  check("Accept：POST …/requests/900/answer {answer: accept}；提示和一分为二都没了", ans?.answer === "accept" && (await evaluate("return !document.querySelector('[data-split]');")), JSON.stringify(ans));

  // ── 过了周四 12 点 / 已发布：只能看 ──
  await ctl({ reset: true, peerAsk: false, past: true });
  await open();
  check(
    "过了期限：写 The deadline (Thu, Oct 29, 12:00 PM) has passed…counts as confirmed；没有期限行、按钮、⠿、+ Work this day",
    await evaluate("const t = document.querySelector('[data-confirm-closed]').textContent; return t.includes('The deadline (Thu, Oct 29, 12:00 PM) has passed. If you didn\\'t reply, this schedule counts as confirmed.') && !document.querySelector('[data-confirm-deadline]') && !document.querySelector('[data-confirm-accept]') && !document.querySelector('[data-confirm-send]') && ![...document.querySelectorAll('[data-slot]')].some(e => e.draggable) && !document.querySelector('[data-add-day]');"),
  );
  await evaluate("window.$drop(103, $slot(105));");
  await sleep(200);
  check("过了期限拖也没用", await evaluate("return !document.querySelector('[data-split]');"));
  await ctl({ past: false, published: true });
  await open();
  check("已发布：This week is published, so requests are closed. Ask your supervisor.；标题没有 (draft)", await evaluate("return document.querySelector('[data-confirm-closed]').textContent === 'This week is published, so requests are closed. Ask your supervisor.' && !document.querySelector('[data-confirm] h2').textContent.includes('draft');"));
  await ctl({ published: false });

  // ── G298 / 142 发布后换班（已发布、还没开始的周）：只能换班，拖完确认框按 Send request 就发；晚接早挡下来 ──
  await ctl({ reset: true, published: false, past: false, peerAsk: false, swapWeek: true, swapAsks: false, swapSamples: false });
  await open();
  check(
    "发布后换班周：蓝条写 This week is published. You can still swap…，Tessa approves it；标题没有 (draft)",
    await evaluate("return document.querySelector('[data-swap-week]')?.textContent.replace(/\\s+/g, ' ').trim() === 'This week is published. You can still swap a shift with a coworker: drag your shift onto theirs. Your coworker agrees first, then Tessa approves it.' && !document.querySelector('[data-confirm] h2').textContent.includes('draft') && !document.querySelector('[data-confirm-closed]');"),
    await evaluate("return document.querySelector('[data-swap-week]')?.textContent ?? 'none';"),
  );
  check(
    "只能换班：没有 Looks good / Send my changes / 期限，没有 + Work this day；自己的卡片能拖",
    await evaluate("const vis = (s) => { const e = document.querySelector(s); return !!e && e.offsetParent !== null; }; return !vis('[data-confirm-accept]') && !vis('[data-confirm-send]') && !vis('[data-confirm-deadline]') && !document.querySelector('[data-add-day]') && $slot(101).draggable;"),
  );
  // 真鼠标拖一次（线上 Annie 用 Veronica 的电脑「完全拖不了」）：拖得动 ⇒ 出 Ask Lizzie to swap?，Cancel 掉再走下面的合成拖。
  const dragged = await realDrag('[data-slot="101"]', '[data-slot="105"]');
  check("真鼠标拖 Tue Mid 到 Lizzie 的 Mon Open：浏览器起得了拖拽、松手出 Ask Lizzie to swap?", dragged && (await waitFor("document.querySelector('[data-ask-swap]')", 3000)), "dragged=" + dragged);
  await evaluate("const b = [...document.querySelectorAll('[data-ask-swap] button')].find((b) => b.textContent === 'Cancel'); if (b) b.click(); return 1;");
  await waitFor("!document.querySelector('[data-ask-swap]')", 3000);
  let sfrom = (await mockLog()).length;
  await evaluate("window.$drop(101, $slot(105));");
  await waitFor("document.querySelector('[data-ask-swap]')");
  check(
    "拖 Tue Mid 到 Lizzie 的 Mon Open：弹 Ask Lizzie to swap?，写清谁上哪个班；Send request 蓝色；还没发请求",
    (await evaluate("const d = document.querySelector('[data-ask-swap]'); const t = d.textContent.replace(/\\s+/g, ' '); return d.querySelector('h3').textContent === 'Ask Lizzie to swap?' && t.includes('You give') && t.includes('You take') && t.includes(\"Lizzie will work your Tue 11/3 Mid. You will work Lizzie's Mon 11/2 Open. Lizzie gets a notice and an email to agree or decline. Nothing changes until Tessa approves it.\") && getComputedStyle(d.querySelector('[data-ask-send]')).backgroundColor === 'rgb(59, 130, 246)';"))
      && (await since(sfrom, (e) => e.method === "POST")).length === 0,
    await evaluate("return document.querySelector('[data-ask-swap]')?.textContent ?? 'none';"),
  );
  await evaluate("document.querySelector('[data-ask-send]').click();");
  await waitFor("!document.querySelector('[data-ask-swap]') && document.querySelector('[data-swap-mine]')");
  const sw = (await since(sfrom, (e) => e.path === "/api/schedule/confirmation/changes" && e.method === "POST"))[0];
  check(
    "Send request：POST …/changes 一条 swap {my_slot_id 101, their_slot_id 105}；Your swaps 写 Waiting for Lizzie + Withdraw",
    JSON.stringify(sw?.body?.requests) === JSON.stringify([{ kind: "swap", my_slot_id: 101, their_slot_id: 105 }]) &&
      (await evaluate("const r = document.querySelector('[data-swap-mine=awaiting_peer]'); return !!r && r.textContent.includes(\"⇄ Your Tue 11/3 Mid ↔ Lizzie's Mon 11/2 Open\") && r.textContent.includes('Waiting for Lizzie') && !!r.querySelector('[data-withdraw]');")),
    JSON.stringify(sw?.body) + " | " + (await evaluate("return document.querySelector('[data-swap-list]')?.textContent ?? 'none';")),
  );
  await evaluate("document.querySelector('[data-withdraw]').click();");
  await waitFor("document.querySelector('[data-withdraw-confirm]')");
  check("Withdraw 先问一次：Withdraw this swap request? Lizzie and Tessa will be told.", await evaluate("return document.querySelector('[data-withdraw-confirm]').textContent.replace(/\\s+/g, ' ').includes('Withdraw this swap request? Lizzie and Tessa will be told.');"));
  sfrom = (await mockLog()).length;
  await evaluate("document.querySelector('[data-withdraw-yes]').click();");
  await waitFor("document.querySelector('[data-swap-mine=withdrawn]')");
  check(
    "确认撤回：POST …/requests/{id}/withdraw；那条写灰字 Withdrawn、没有 Withdraw 键",
    (await since(sfrom, (e) => /^\/api\/schedule\/confirmation\/requests\/\d+\/withdraw$/.test(e.path) && e.method === "POST")).length === 1 &&
      (await evaluate("const r = document.querySelector('[data-swap-mine=withdrawn]'); return r.textContent.includes('Withdrawn') && !r.querySelector('[data-withdraw]');")),
  );
  sfrom = (await mockLog()).length;
  await evaluate("window.$drop(103, $slot(118));");
  await waitFor("document.querySelector('[data-drop-error]')");
  check(
    "晚接早：Sat Close 换 Veronica 的 Fri Open ⇒ 我 Thu Close、Fri Open，红字写规则、让换一天，不弹框、不发请求",
    (await evaluate("return document.querySelector('[data-drop-error]').textContent === \"You can't work Open on Fri 11/6 after a Close on Thu 11/5. A Close shift can't be followed by an Open or Morning shift the next day. Pick another day.\" && !document.querySelector('[data-ask-swap]');")) &&
      (await since(sfrom, (e) => e.method === "POST")).length === 0,
    await evaluate("return document.querySelector('[data-drop-error]')?.textContent ?? 'none';"),
  );
  await evaluate("window.$drop(103, $slot(120));");
  await sleep(200);
  check(
    "晚接早 Close → Morning：Sat Close 换 Lizzie 的 Fri Morning ⇒ 红字 You can't work Morning on Fri 11/6 after a Close on Thu 11/5. …（同后端原话）",
    await evaluate("return document.querySelector('[data-drop-error]')?.textContent === \"You can't work Morning on Fri 11/6 after a Close on Thu 11/5. A Close shift can't be followed by an Open or Morning shift the next day. Pick another day.\" && !document.querySelector('[data-ask-swap]');"),
    await evaluate("return document.querySelector('[data-drop-error]')?.textContent ?? 'none';"),
  );
  await evaluate("window.$drop(101, $cell('Jing|2026-11-02'));");
  await sleep(200);
  check("拖到自己没班的那天：红字 You can only swap with a coworker's shift.（发布后不能改天）", await evaluate("return document.querySelector('[data-drop-error]')?.textContent === \"You can only swap with a coworker's shift.\" && !document.querySelector('[data-ask-swap]');"));
  await evaluate("window.$drop(100, $slot(105));");
  await waitFor("document.querySelector('[data-ask-swap]')");
  await evaluate("document.querySelector('[data-ask-send]').click();");
  await waitFor("document.querySelector('[data-ask-error]')");
  check(
    "后端挡（同一天已有班）：确认框里红字照后端原话，框不关",
    await evaluate("return document.querySelector('[data-ask-error]').textContent === \"Lizzie already works Sun 11/1 and can't take your shift that day.\" && !!document.querySelector('[data-ask-swap]');"),
    await evaluate("return document.querySelector('[data-ask-error]')?.textContent ?? 'none';"),
  );
  await evaluate("[...document.querySelectorAll('[data-ask-swap] button')].find((b) => b.textContent === 'Cancel').click();");
  await sleep(200);
  // 手机：点自己的班 → 黄框提示 → 点同事的班 → 同一个确认框
  await evaluate("$slot(101).click();");
  await waitFor("document.querySelector('[data-swap-pick]')");
  check("手机做法：点自己的班出黄框 Now tap the coworker's shift you want. + Cancel", await evaluate("const p = document.querySelector('[data-swap-pick]'); return p.textContent.includes(\"Now tap the coworker's shift you want.\") && !!$btn('Cancel', p);"));
  await evaluate("$slot(109).click();");
  await waitFor("document.querySelector('[data-ask-swap]')");
  check("再点 Nadia 的 Mon Mid：弹 Ask Nadia to swap?", await evaluate("return document.querySelector('[data-ask-swap] h3').textContent === 'Ask Nadia to swap?';"));
  await evaluate("[...document.querySelectorAll('[data-ask-swap] button')].find((b) => b.textContent === 'Cancel').click();");

  // 同事找我换：Agree（蓝）在前；会晚接早的那条 Agree 灰掉、红字
  await ctl({ reset: true, swapAsks: true });
  await open();
  await waitFor("document.querySelectorAll('[data-peer-ask]').length === 2");
  check(
    "Veronica 那条（我会 Thu Close、Fri Open）：红字规则 + You can still decline.，Agree 灰掉，Decline 能点",
    await evaluate("const a = document.querySelectorAll('[data-peer-ask]')[0]; return a.querySelector('[data-rest-blocked]')?.textContent === \"You can't work Open on Fri 11/6 after a Close on Thu 11/5. A Close shift can't be followed by an Open or Morning shift the next day. Pick another day. You can still decline.\" && a.querySelector('[data-peer-accept]').disabled && a.querySelector('[data-peer-accept]').textContent === 'Agree' && !a.querySelector('[data-peer-decline]').disabled;"),
    await evaluate("return document.querySelectorAll('[data-peer-ask]')[0]?.textContent ?? 'none';"),
  );
  await ctl({ acceptRest409: true });
  await evaluate("document.querySelectorAll('[data-peer-ask]')[1].querySelector('[data-peer-accept]').click();");
  await waitFor("[...document.querySelectorAll('[role=alert]')].some((e) => e.textContent.includes('Pick another day.') && !e.closest('[data-peer-ask]'))");
  check(
    "Agree 时后端再挡（409，中间排班变了）：红字照后端原话，黄框还在",
    await evaluate("return [...document.querySelectorAll('[role=alert]')].some((e) => e.textContent === \"You can't work Morning on Fri 11/6 after a Close on Thu 11/5. A Close shift can't be followed by an Open or Morning shift the next day. Pick another day.\") && document.querySelectorAll('[data-peer-ask]').length === 2;"),
  );
  await ctl({ acceptRest409: false });
  sfrom = (await mockLog()).length;
  await evaluate("const a = document.querySelectorAll('[data-peer-ask]')[1]; [...a.querySelectorAll('button')].map((b) => b.textContent).join('/') === 'Agree/Decline' && a.querySelector('[data-peer-accept]').click();");
  await waitFor("document.querySelector('[data-swap-for-me=pending]')");
  check(
    "Nadia 那条 Agree：POST …/requests/961/answer {accept}；Your swaps 写 Sent to Tessa, waiting for approval",
    (await since(sfrom, (e) => e.path === "/api/schedule/confirmation/requests/961/answer"))[0]?.body?.answer === "accept" &&
      (await evaluate("const r = document.querySelector('[data-swap-for-me=pending]'); return r.textContent.includes(\"⇄ Your Tue 11/3 Mid ↔ Nadia's Mon 11/2 Mid\") && r.textContent.includes('Sent to Tessa, waiting for approval');")),
    await evaluate("return document.querySelector('[data-swap-list]')?.textContent ?? 'none';"),
  );

  // 各种状态的字（照 8e 合同）
  await ctl({ reset: true, swapAsks: false, swapSamples: true });
  await open();
  await waitFor("document.querySelector('[data-swap-list]')");
  const stx = (s) => `(document.querySelector('[data-swap-mine=${s}]')?.textContent ?? '')`;
  check(
    "状态：等批写 Lizzie agreed. Sent to Tessa…（能 Withdraw）；Approved 绿；Not approved / Nadia declined 红；到期 / 被换走灰字",
    await evaluate(`const g = (s) => document.querySelectorAll('[data-swap-mine=' + s + ']'); return ${stx("pending")}.includes('Lizzie agreed. Sent to Tessa, waiting for approval') && !!document.querySelector('[data-swap-mine=pending] [data-withdraw]') && ${stx("approved")}.includes('Approved') && !document.querySelector('[data-swap-mine=approved] [data-withdraw]') && document.querySelector('[data-swap-mine=approved] span + span').className.includes('text-emerald-300') && ${stx("declined")}.includes('Not approved') && ${stx("peer_declined")}.includes('Nadia declined') && g('closed')[0].textContent.includes('Closed: the week started') && g('closed')[1].textContent.includes('Closed: one of the shifts was swapped with someone else') && g('closed')[2].textContent.includes('Closed: a shift in this swap was removed from the schedule');`),
    await evaluate("return document.querySelector('[data-swap-list]')?.innerText ?? 'none';"),
  );
  check(
    "How to use — My schedule：有换班做法、Withdraw、晚接早规则",
    await evaluate("const t = [...document.querySelectorAll('details')].find((d) => d.textContent.includes('How to use — My schedule'))?.textContent ?? ''; return t.includes(\"drag your shift onto a coworker's shift\") && t.includes('Press Withdraw') && t.includes(\"A Close shift can't be followed by an Open or Morning shift the next day.\") && t.includes('Requests that aren\\'t finished when the week starts are closed');"),
  );
  await ctl({ reset: true, swapWeek: false, swapSamples: false });

  // ── 接口没上线 / 没登录 / 邮件链接 ──
  await ctl({ unavail: true });
  await goto(CONFIRM);
  await waitFor("document.body.innerText.includes('Nothing to confirm right now.')");
  check("接口没上线（404）：只写 Nothing to confirm right now.，不报错", await evaluate("return !document.body.innerText.includes('Could not load') && !document.body.innerText.includes('Request failed');"));
  await ctl({ unavail: false, reset: true });
  const L = `${APP}/schedule/confirm/link/tok-abc?week=2026-11-01`;
  await open(L);
  const linkGets = await since(0, (e) => e.path === "/api/schedule/confirmation/link/tok-abc");
  check("邮件链接：走 /api/schedule/confirmation/link/tok-abc，没有侧栏 / 顶栏（不套外框）", linkGets.length >= 1 && (await evaluate("return !document.querySelector('nav[aria-label=Main]') && !document.querySelector('header') && !!document.querySelector('[data-confirm-accept]');")));
  check("邮件链接也带 ?week=（后端要求，不带会 422）", linkGets[0]?.q?.week === "2026-11-01", JSON.stringify(linkGets[0]?.q));
  from = (await mockLog()).length;
  await evaluate("window.$drop(100, $cell('Jing|2026-11-02'));");
  await waitFor("document.querySelectorAll('[data-draft]').length === 1");
  await evaluate("document.querySelector('[data-confirm-send]').click();");
  await waitFor("document.querySelector('[data-confirm-status]').textContent === 'Your changes were sent.'");
  check("邮件链接里发改动：POST /api/schedule/confirmation/link/tok-abc/changes", (await since(from, (e) => e.path === "/api/schedule/confirmation/link/tok-abc/changes" && e.method === "POST")).length === 1);
  // ── 整段确认（Period › Share with staff 邮件链接，Annie 2026-11-08 preview ③ 全 A；后端 33：逐周调现有接口）──
  await ctl({ reset: true, published: false, past: false });
  const PL = `${APP}/schedule/confirm/period/tok-abc?start=2026-11-01&weeks=3`;
  from = (await mockLog()).length;
  await goto(PL);
  await waitFor("document.querySelectorAll('[data-period-confirm-week]').length === 3", 30000);
  const pg = await since(from, (e) => e.path === "/api/schedule/confirmation/link/tok-abc" && e.method === "GET");
  check("整段链接：逐周读 /confirmation/link/tok-abc?week=（11/1、11/8、11/15），没有侧栏 / 顶栏", pg.map((e) => e.q.week).join() === "2026-11-01,2026-11-08,2026-11-15" && (await evaluate("return !document.querySelector('nav[aria-label=Main]') && !document.querySelector('header');")), JSON.stringify(pg.map((e) => e.q)));
  check("整段链接：标题 Hi Jing, your schedule、写 Nov 1 – Nov 21 · 3 weeks · 12 shifts", await evaluate("const t = document.body.innerText; return t.includes('Hi Jing, your schedule') && t.includes('Nov 1 – Nov 21 · 3 weeks · 12 shifts');"), await evaluate("return document.body.innerText.slice(0, 200);"));
  check("每周一块、只有自己的班（Sun Open、Tue Mid、Thu Close、Sat Close），没班的天写 Off；每周写 Not confirmed（红）", await evaluate("const w = document.querySelector('[data-period-confirm-week=\"2026-11-08\"]'); const d = (x) => w.querySelector('[data-period-day=\"' + x + '\"]').textContent; return w.dataset.weekStatus === 'not_yet' && d('2026-11-08').includes('Open') && d('2026-11-10').includes('Mid') && d('2026-11-12').includes('Close') && d('2026-11-14').includes('Close') && d('2026-11-09').includes('Off') && !w.textContent.includes('Lizzie');"));
  check("班次块（Annie 12-29 题 2 B）：透明底 + 同色发光边（sched-glow，同 Dashboard 排班格），高约 32px（shortcut 键的比例），一行不折", await evaluate("const s = [...document.querySelectorAll('[data-period-confirm-shift]')]; return s.length === 12 && s.every(e => { const c = getComputedStyle(e), r = e.getBoundingClientRect(); return e.classList.contains('sched-glow') && c.backgroundColor === 'rgba(0, 0, 0, 0)' && c.borderTopWidth === '1px' && c.boxShadow.includes('rgb') && r.height >= 29 && r.height <= 34 && c.whiteSpace === 'nowrap'; }) && document.documentElement.scrollWidth <= innerWidth;"), await evaluate("const e = document.querySelector('[data-period-confirm-shift]'); const c = getComputedStyle(e); return e.getBoundingClientRect().height + ' ' + c.backgroundColor + ' ' + c.boxShadow.slice(0, 60);"));
  check("Request change：打开那一周的确认页（同一个 token）", await evaluate("return document.querySelector('[data-period-confirm-week=\"2026-11-15\"] [data-period-request-change]').getAttribute('href') === '/schedule/confirm/link/tok-abc?week=2026-11-15';"));
  check("蓝键写 Confirm all 3 weeks", await evaluate("const b = document.querySelector('[data-period-confirm-all]'); return b.textContent.trim() === 'Confirm all 3 weeks' && getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)';"));
  from = (await mockLog()).length;
  await evaluate("document.querySelector('[data-period-confirm-all]').click();");
  check("Confirm all：逐周 POST …/link/tok-abc/accept 三次，写绿字 Confirmed. Thank you!，三周都 Confirmed、键收起", await waitFor("document.querySelector('[data-period-confirmed]')?.textContent === 'Confirmed. Thank you!' && [...document.querySelectorAll('[data-period-confirm-week]')].every(w => w.dataset.weekStatus === 'confirmed') && !document.querySelector('[data-period-confirm-all]')", 30000) && (await since(from, (e) => e.path === "/api/schedule/confirmation/link/tok-abc/accept")).map((e) => e.body.week_start).join() === "2026-11-01,2026-11-08,2026-11-15");
  check("Confirmed. Thank you! 是绿字", await evaluate("return getComputedStyle(document.querySelector('[data-period-confirmed]')).color === 'rgb(74, 222, 128)';"));
  // 中途一周失败：红字写哪一周、后端原话；前面的照样确认了
  await ctl({ reset: true, periodAcceptFail: "2026-11-08" });
  await goto(PL);
  await waitFor("!!document.querySelector('[data-period-confirm-all]')", 30000);
  await evaluate("document.querySelector('[data-period-confirm-all]').click();");
  check("中途失败：红字写 Week of Nov 8: This week has started…；11/1 已确认，键改成 Confirm the other 2 weeks", await waitFor("(document.querySelector('[role=alert]')?.textContent || '').includes('Week of Nov 8: This week has started') && document.querySelector('[data-period-confirm-week=\"2026-11-01\"]').dataset.weekStatus === 'confirmed' && document.querySelector('[data-period-confirm-all]')?.textContent.trim() === 'Confirm the other 2 weeks'", 30000), await evaluate("return document.body.innerText.slice(0, 400);"));
  await ctl({ reset: true, periodAcceptFail: null });
  await goto(`${APP}/schedule/confirm/period/tok-abc?start=bad`);
  check("链接不完整（没有 start / weeks）：This link is not complete. Ask the office to send it again.", await waitFor("document.body.innerText.includes('This link is not complete. Ask the office to send it again.')"));
  await goto(`${APP}/schedule/confirm/period/expired?start=2026-11-01&weeks=2`);
  check("整段链接过期：This link has expired.", await waitFor("document.body.innerText.includes('This link has expired. Ask the office to send you a new one.')"));

  await goto(`${APP}/schedule/confirm/link/expired`);
  await waitFor("document.body.innerText.includes('This link has expired.')");
  check("过期的链接：This link has expired. Ask the office to send you a new one.", await evaluate("return document.body.innerText.includes('Ask the office to send you a new one.');"));
  check("员工这页整个过程没有任何 edit-lock 请求（不占共用的表）", (await since(0, (e) => e.path.includes("edit-lock"))).length === 0);
  await ctl({ fail401: true });
  await goto(CONFIRM);
  check("没登录：跳旧后台登录页，带 next", await waitFor("location.pathname === '/auth/login' && location.search.includes('next=')"));
}

main();
