// 用 Chrome DevTools 协议驱动 headless Chrome，检查 Settings → Notifications（/settings/notifications，统一自动通知开关页）。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const { SELECT_HELPERS } = require("./select-menu-helper");
const path = require("path");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT) || 9333;
const SKIP_POLL = process.argv.includes("--skip-poll");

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
async function goto(url) {
  await cdp("Page.navigate", { url });
  await sleep(300);
}

// 页面里用的小工具（每次导航后重新注入）。
const HELPERS = `
window.$t = (sel) => [...document.querySelectorAll(sel)].map(e => e.textContent.trim());
window.$rows = () => [...document.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(td => td.textContent.trim()));
window.$heads = () => [...document.querySelectorAll('thead th')].map(th => th.textContent.replace('⠿','').trim());
window.$btn = (text, root=document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text));
window.$setValue = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
`;
async function helpers() {
  await evaluate(HELPERS);
}
async function openPage(url) {
  await goto(url);
  await waitFor("document.querySelector('thead th')");
  await helpers();
}

async function main() {
  const chrome = spawn(CHROME, [
    "--headless=new",
    "--disable-gpu",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, "chrome-profile")}`,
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
// ── Notifications 开关页检查（样稿 https://claude.ai/artifact/HMF3ZUz2M4zYMd23gJTv7t） ──
const CARD = (k) => `document.querySelector('[data-notification="${k}"]')`;
const H2 = `
window.$sw = (k) => document.querySelector('[data-notification="' + k + '"] button[role=switch]');
window.$card = (k) => document.querySelector('[data-notification="' + k + '"]');
window.$keys = () => [...document.querySelectorAll('[data-notification]')].map(e => e.dataset.notification);
window.$btnIn = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === t);
`;
const since = async (from, f) => (await mockLog()).slice(from).filter(f);
const isPut = (e) => e.method === "PUT" && e.path === "/api/settings/notification-switches";
const isScPut = (e) => e.method === "PUT" && e.path === "/api/settings/schedule-confirm";

async function open() {
  await goto(`${APP}/settings/notifications`);
  await waitFor("document.querySelector('[data-notification]') || document.body.textContent.includes('Admin access required')");
  await helpers();
  await evaluate(H2);
  // 全站下拉换成 SelectMenu（2026-11-21）以后，「+ Add person」不是原生 select 了：用共用小工具选值 / 读选项。
  await evaluate(SELECT_HELPERS);
}

async function run() {
  // ── G203 第二批：页面最底的 Action Log（共用读接口 /api/settings/notification-switches/action-log）──
  await goto(`${APP}/settings/notifications`);
  await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.includes('Action Log'))", 60000);
  {
    const alBefore = (await mockLog()).length;
    await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')).click();");
    await waitFor("document.querySelectorAll('[data-action-log] tbody tr').length === 2", 20000);
    const alReqs = (await mockLog()).slice(alBefore).filter((e) => e.path === "/api/settings/notification-switches/action-log");
    check("G203 Action Log：页面最底，展开才请求 /api/settings/notification-switches/action-log、显示 2 行", alReqs.length === 1 && (await evaluate("return document.querySelectorAll('[data-action-log] tbody tr').length;")) === 2, JSON.stringify(alReqs));
    // 字体放进仓库（next/font/local，2026-10-28）：主体用 IBM Plex Sans、字体文件真的加载成功，不用 Google。
    const fontInfo = await evaluate("await document.fonts.ready; const fam = getComputedStyle(document.querySelector('main')).fontFamily; return JSON.stringify({ fam, loaded: [...document.fonts].filter(f => /plex/i.test(f.family) && f.status === 'loaded').map(f => f.weight), google: [...document.querySelectorAll('link[href*=\"fonts.googleapis\"],link[href*=\"fonts.gstatic\"]')].length });");
    const fi = JSON.parse(fontInfo);
    check("字体：主体是本地 IBM Plex Sans（plex）、至少一个字重加载成功、页面没去连 Google Fonts", /plex/i.test(fi.fam) && fi.loaded.length > 0 && fi.google === 0, fontInfo);
  }
  await ctl({ reset: true, role: "superadmin", failPut: "", failScPut: "", extras: false, serverText: false, autoSendOn: false, fail401: false });
  let from = (await mockLog()).length;
  await open();

  // ── Super Admin，全部关 ──
  check("四张卡，顺序：每日任务提醒 → DOR 通知 → 周三排班确认 → 定时自动发送", (await evaluate("return $keys().join(',');")) === "daily_task_reminders,operation_report_notify,schedule_confirm,auto_send");
  check("分组标题（后端的 group）：Daily tasks / Daily Operation Report / Staff schedule；定时自动发送是 Messages to guests", await evaluate("const t = document.querySelector('main').textContent; return ['Daily tasks', 'Daily Operation Report', 'Staff schedule', 'Messages to guests'].every((g) => t.includes(g));"));
  check("全关：顶上黄条 All 4 automatic notifications are OFF", await evaluate("const b = document.querySelector('[data-banner=all-off]'); return !!b && b.textContent.includes('All 4 automatic notifications are OFF.') && b.textContent.includes('None of the messages listed on this page is being sent.') && !b.textContent.includes('Nothing is being sent');"));
  check("三个开关都是关（灰），状态写 Off", await evaluate("return ['daily_task_reminders', 'operation_report_notify', 'schedule_confirm'].every((k) => $sw(k).getAttribute('aria-checked') === 'false' && $card(k).querySelector('[data-state=off]').textContent.trim() === 'Off');"));
  check("关着的开关不是蓝色（蓝色只给提交键）", await evaluate("return !getComputedStyle($sw('daily_task_reminders')).borderColor.includes('59, 130, 246');"));
  check("每张卡有一句说明（写明关着会怎样）", await evaluate("return $card('daily_task_reminders').textContent.includes('While this is off, none of these are sent.');"));
  check("Details 默认收起；展开后有 When / Who gets it / Sample", await (async () => {
    const closed = await evaluate("return !$card('daily_task_reminders').querySelector('details').open;");
    await evaluate("$card('daily_task_reminders').querySelector('summary').click();");
    const t = await evaluate("return $card('daily_task_reminders').querySelector('details').textContent;");
    return closed && t.includes('When') && t.includes('Who gets it') && t.includes('reservations@') && t.includes('Task due in 30 minutes') && t.includes('Send last minute confirmations');
  })());
  check("周三确认卡：说明用后端的 description，Details 里的触发 / 收件人 / 样例是前端兜底文案，发送时间 09:00，Super Admin 能改", await evaluate("const c = $card('schedule_confirm'); c.querySelector('summary').click(); return c.textContent.includes('Sends staff next week') && c.textContent.includes('Wednesdays at the time set below') && c.textContent.includes('Please confirm your schedule for Oct 25') && c.querySelector('input[type=time]').value === '09:00' && !c.querySelector('input[type=time]').disabled && !$sw('schedule_confirm').disabled;"));
  check("定时自动发送卡：没有开关，写 Managed on the Auto Send page + 真实状态 + 链接", await evaluate("const c = $card('auto_send'); const a = c.querySelector('a'); return !c.querySelector('button[role=switch]') && c.textContent.includes('Managed on the Auto Send page') && c.textContent.includes('Tour confirmations: Off') && c.textContent.includes('Ticket reminders: Off') && !!a && a.getAttribute('href') === '/settings/auto-send';"));
  check("先拉 /api/me 再拉 notification-switches、schedule-confirm；定时自动发送的状态来自开关列表，不再单独请求 /api/settings/auto-send", await (async () => {
    const l = (await mockLog()).slice(from);
    const idx = (p) => l.findIndex((e) => e.path === p);
    return idx("/api/me") >= 0 && idx("/api/settings/notification-switches") > idx("/api/me") && idx("/api/settings/schedule-confirm") > 0 && idx("/api/settings/auto-send") === -1;
  })());

  // ── 打开前确认 ──
  from = (await mockLog()).length;
  await evaluate("$sw('daily_task_reminders').click();");
  await waitFor("$card('daily_task_reminders').querySelector('[role=alertdialog]')");
  check("点开关：出现确认框，还没发请求", (await since(from, isPut)).length === 0 && (await evaluate("return $sw('daily_task_reminders').getAttribute('aria-checked') === 'false';")));
  check("确认框写了三点：谁收到、也发 reservations@、不补发", await evaluate("const t = $card('daily_task_reminders').querySelector('[role=alertdialog]').textContent; return t.includes('Who gets reminders') && t.includes('reservations@') && t.includes('No catch-up') && t.includes('30 minutes left');"));
  check("确认键是蓝色提交键（Turn on）", await evaluate("return getComputedStyle($btnIn($card('daily_task_reminders'), 'Turn on')).backgroundColor === 'rgb(59, 130, 246)';"));
  await evaluate("$btnIn($card('daily_task_reminders'), 'Cancel').click();");
  await sleep(150);
  check("Cancel：确认框收起，没发请求，仍是关", (await since(from, isPut)).length === 0 && (await evaluate("return !$card('daily_task_reminders').querySelector('[role=alertdialog]') && $sw('daily_task_reminders').getAttribute('aria-checked') === 'false';")));
  await evaluate("$sw('daily_task_reminders').click();");
  await waitFor("$card('daily_task_reminders').querySelector('[role=alertdialog]')");
  await evaluate("$btnIn($card('daily_task_reminders'), 'Turn on').click();");
  await waitFor("$sw('daily_task_reminders').getAttribute('aria-checked') === 'true'");
  let puts = await since(from, isPut);
  check("Turn on：PUT {switches:{daily_task_reminders:true}}，用返回的整份刷新（不再 GET）", puts.length === 1 && JSON.stringify(puts[0].body) === '{"switches":{"daily_task_reminders":true}}');
  check("打开后：状态 On since Oct 24, 5:42 PM，开关绿，卡片边框变绿", await evaluate("const c = $card('daily_task_reminders'); const st = c.querySelector('[data-state=on]'); return !!st && st.textContent.includes('On since Oct 24, 5:42 PM') && getComputedStyle($sw('daily_task_reminders')).borderColor === 'rgb(74, 222, 128)' && c.hasAttribute('data-on');"));
  check("有开的：黄条变绿条，写 1 of 4 ... ON 和名称", await evaluate("const b = document.querySelector('[data-banner=some-on]'); return !document.querySelector('[data-banner=all-off]') && !!b && b.textContent.includes('1 of 4 automatic notifications are ON.') && b.textContent.includes('Daily tasks: reminders and shift-end alerts');"));
  check("提示 “Daily tasks: reminders and shift-end alerts” is on.", await evaluate("return document.body.textContent.includes('“Daily tasks: reminders and shift-end alerts” is on.');"));

  // ── 关闭不用确认 ──
  from = (await mockLog()).length;
  await evaluate("$sw('daily_task_reminders').click();");
  await waitFor("$sw('daily_task_reminders').getAttribute('aria-checked') === 'false'");
  puts = await since(from, isPut);
  check("关闭：不弹确认，直接 PUT enabled:false，条变回黄", puts.length === 1 && puts[0].body.switches.daily_task_reminders === false && (await evaluate("return !document.querySelector('[role=alertdialog]') && !!document.querySelector('[data-banner=all-off]');")));

  // ── PUT 失败：开关不动 ──
  await ctl({ failPut: "Could not save (mock)." });
  from = (await mockLog()).length;
  await evaluate("$sw('operation_report_notify').click();");
  await waitFor("$card('operation_report_notify').querySelector('[role=alertdialog]')");
  await evaluate("$btnIn($card('operation_report_notify'), 'Turn on').click();");
  await waitFor("$card('operation_report_notify').textContent.includes('Not changed: Could not save (mock).')");
  check("PUT 失败：写出原因，开关仍是关，黄条还在", await evaluate("return $sw('operation_report_notify').getAttribute('aria-checked') === 'false' && !!document.querySelector('[data-banner=all-off]');"));
  await ctl({ failPut: "" });

  // ── 周三排班确认：开关走 notification-switches，发送时刻走 schedule-confirm ──
  from = (await mockLog()).length;
  await evaluate("$sw('schedule_confirm').click();");
  await waitFor("$card('schedule_confirm').querySelector('[role=alertdialog]')");
  await evaluate("$btnIn($card('schedule_confirm'), 'Turn on').click();");
  await waitFor("$sw('schedule_confirm').getAttribute('aria-checked') === 'true'");
  puts = await since(from, isPut);
  check("周三确认打开：PUT notification-switches {switches:{schedule_confirm:true}}，没有单独写 schedule-confirm", puts.length === 1 && JSON.stringify(puts[0].body) === '{"switches":{"schedule_confirm":true}}' && (await since(from, isScPut)).length === 0);
  check("没改时间时没有 Save time 键", await evaluate("return !$btnIn($card('schedule_confirm'), 'Save time');"));
  await evaluate("$setValue($card('schedule_confirm').querySelector('input[type=time]'), '10:30');");
  await waitFor("$btnIn($card('schedule_confirm'), 'Save time')");
  from = (await mockLog()).length;
  await evaluate("$btnIn($card('schedule_confirm'), 'Save time').click();");
  await waitFor("!$btnIn($card('schedule_confirm'), 'Save time')");
  let scPuts = await since(from, isScPut);
  check("改时间：Save time（蓝色提交键）→ PUT schedule-confirm 带新时间并保持开着", scPuts.length === 1 && JSON.stringify(scPuts[0].body) === '{"enabled":true,"weekday":"wed","time":"10:30"}' && (await evaluate("return $sw('schedule_confirm').getAttribute('aria-checked') === 'true' && $card('schedule_confirm').querySelector('input[type=time]').value === '10:30';")));
  await ctl({ failScPut: "time: use a 24-hour time like 09:00." });
  await evaluate("$setValue($card('schedule_confirm').querySelector('input[type=time]'), '11:00');");
  await waitFor("$btnIn($card('schedule_confirm'), 'Save time')");
  await evaluate("$btnIn($card('schedule_confirm'), 'Save time').click();");
  await waitFor("$card('schedule_confirm').textContent.includes('Time not saved: time: use a 24-hour time')");
  check("改时间失败：原因写在卡片里，开关仍开", await evaluate("return $sw('schedule_confirm').getAttribute('aria-checked') === 'true';"));
  await ctl({ failScPut: "" });
  await evaluate("$sw('schedule_confirm').click();");
  await waitFor("$sw('schedule_confirm').getAttribute('aria-checked') === 'false'");
  check("周三确认关闭：不用确认，直接 PUT schedule_confirm:false", (await since(from, isPut)).some((e) => e.body.switches.schedule_confirm === false));

  // ── 定时自动发送开着：绿条里算上 ──
  await ctl({ reset: true, autoSendOn: true });
  await open();
  check("定时自动发送真实状态：Tour confirmations: On，顶上绿条算上它", await evaluate("const c = $card('auto_send'); const b = document.querySelector('[data-banner=some-on]'); return c.textContent.includes('Tour confirmations: On') && !!b && b.textContent.includes('1 of 4') && b.textContent.includes('Scheduled auto-send');"));

  // ── 后端以后返回 trigger / recipients / sample：优先用后端的 ──
  await ctl({ reset: true, serverText: true, autoSendOn: false });
  await open();
  check("后端返回了 trigger / recipients / sample：用后端的，不用前端兜底文案", await evaluate("const c = $card('daily_task_reminders'); c.querySelector('summary').click(); return c.textContent.includes('SERVER TRIGGER') && c.textContent.includes('SERVER RECIPIENTS') && c.textContent.includes('SERVER SAMPLE') && !c.textContent.includes('Task due in 30 minutes');"));

  // ── 开关读不出来（readable:false）──
  await ctl({ reset: true, serverText: false, unreadable: true });
  await open();
  check("readable:false：提示读不出来、全部按关处理", await evaluate("return !!document.querySelector('[data-unreadable]') && !!document.querySelector('[data-banner=all-off]');"));
  await ctl({ unreadable: false });

  // ── 未接线 / 未知项不崩 ──
  await ctl({ reset: true, extras: true });
  await open();
  check("未接线的项：标 Not connected yet，没有可点的开关；页面不崩", await evaluate("const c = $card('future_thing'); return !!c && c.textContent.includes('Not connected yet') && !$sw('future_thing') && !c.querySelector('[data-state=on]');"));
  check("未接线的项即使后端说 enabled:true 也不算开着（黄条还在）", await evaluate("return !!document.querySelector('[data-banner=all-off]');"));
  check("只带最少字段、sample 是纯字符串的未知项：显示名称，Details 里是 sample 文字；can_edit 缺省当不能改（写 Only a Super Admin…）", await evaluate("const c = $card('mystery'); c.querySelector('summary').click(); return !!c && c.textContent.includes('Mystery notification') && c.textContent.includes('Plain string sample') && $sw('mystery').disabled && c.textContent.includes('Only a Super Admin can change this one.');"));
  check("别的卡还正常", await evaluate("return !!$card('daily_task_reminders') && !!$card('auto_send');"));

  // ── Page visibility 列表（Annie 2026-10-25「从 my task 开始的所有新板块都要有这个开关，只有 super admin 可以控制」）──
  await ctl({ reset: true, extras: false });
  await open();
  await waitFor("document.querySelectorAll('[data-visibility-row]').length > 0");
  const vcur = (k) => `document.querySelector('[data-visibility-row="${k}"] [role=radio][aria-checked=true]')?.dataset.visibility`;
  // quotation 这个 key 加进来后变成 16 行（Annie 2026-10-26「仅 super admin 可见」）；员工权限总开关 staff_permissions 加进来后 17 行；G192 dispatch_roster 加进来后 18 行；G215 driver_page / guide_page 加进来后 20 行；（main 上已 21 行，这条原来没跟着改）司机实时页 morning_live_drivers 加进来后 22 行；置顶 86 hr_working_record 加进来后 23 行。
  check("Super Admin：页面最下面有 Page visibility，27 行（12-31 加 New driver page / New guide page；这时后端还没有这两个键，照默认值画、不报错），每行名字 + 位置 + 三档控件（New driver / guide page 只有两档）", await evaluate("const rows = [...document.querySelectorAll('[data-visibility-row]')]; return !!document.querySelector('[data-page-visibility-list]') && document.querySelector('[data-page-visibility-list]').textContent.includes('Page visibility') && rows.length === 27 && rows.every((r) => r.querySelectorAll('[role=radio]').length === (/^new_/.test(r.dataset.visibilityRow) ? 2 : 3));"));
  check("Staff Schedule · Period（schedule_period）：紧跟 Confirm your schedule，没登记时默认 Super Admin only", await evaluate(`const keys = [...document.querySelectorAll('[data-visibility-row]')].map((r) => r.dataset.visibilityRow); return keys[keys.indexOf('schedule_confirm_page') + 1] === 'schedule_period' && document.querySelector('[data-visibility-row=schedule_period]').textContent.includes('Staff Schedule · Period') && ${vcur('schedule_period')} === 'super_admin_only';`));
  check("G215：Driver page / Guide page 两行紧跟在 Dispatch · Farm out 后面，写在哪、只有 Everyone 才开，没登记时默认 Super Admin only", await evaluate(`const keys = [...document.querySelectorAll('[data-visibility-row]')].map((r) => r.dataset.visibilityRow); const i = keys.indexOf('farm_out_dispatch'); const t = (k) => document.querySelector('[data-visibility-row=' + k + ']').textContent; return keys[i + 1] === 'driver_page' && keys[i + 2] === 'guide_page' && t('driver_page').includes('Driver page') && t('driver_page').includes('/driver and Dispatch → Send to driver. Opens only on Everyone') && t('guide_page').includes('Guide page') && t('guide_page').includes('/guide and Send to guide. Opens only on Everyone') && ${vcur('driver_page')} === 'super_admin_only' && ${vcur('guide_page')} === 'super_admin_only';`));
  from = (await mockLog()).length;
  await evaluate("document.querySelector('[data-visibility-row=driver_page] [data-visibility=staff]').click();");
  await waitFor(`${vcur('driver_page')} === 'staff'`);
  check("G215：点 Driver page 的 Everyone：PUT {widgets:{driver_page:'staff'}}，Guide page 不动", (await since(from, (e) => e.method === "PUT" && e.path === "/api/settings/dashboard-widgets")).map((e) => JSON.stringify(e.body)).join() === '{"widgets":{"driver_page":"staff"}}' && (await evaluate(`return ${vcur('guide_page')} === 'super_admin_only';`)));
  from = (await mockLog()).length;
  await evaluate("document.querySelector('[data-visibility-row=driver_page] [data-visibility=super_admin_only]').click();");
  await waitFor(`${vcur('driver_page')} === 'super_admin_only'`);
  check("G215：再点 Super Admin only 关回去：PUT {widgets:{driver_page:'super_admin_only'}}", (await since(from, (e) => e.method === "PUT" && e.path === "/api/settings/dashboard-widgets")).map((e) => JSON.stringify(e.body)).join() === '{"widgets":{"driver_page":"super_admin_only"}}');
  check("没登记时按默认值选中：Staff Schedule = Everyone、Farm out Partners & Timetable = Super Admin only、Content Studio · Shuttle = Admins、Products · Categories = Admins", (await evaluate(`return [${vcur('schedule_page')}, ${vcur('farm_out_settings')}, ${vcur('content_studio_shuttle')}, ${vcur('product_categories')}].join(',');`)) === "staff,super_admin_only,admin,admin");
  from = (await mockLog()).length;
  await evaluate("document.querySelector('[data-visibility-row=product_categories] [data-visibility=staff]').click();");
  await waitFor(`${vcur('product_categories')} === 'staff'`);
  check("点 Products · Categories 的 Everyone：PUT {widgets:{product_categories:'staff'}}，选中跟着变，这行写 Everyone can see this", (await since(from, (e) => e.method === "PUT" && e.path === "/api/settings/dashboard-widgets")).map((e) => JSON.stringify(e.body)).join() === '{"widgets":{"product_categories":"staff"}}' && (await evaluate("return document.querySelector('[data-visibility-row=product_categories]').textContent.includes('Everyone can see this');")));

  // ── Page visibility「Also allowed」（Annie 2026-11-08「要可以assign给几个admin也可以用」；后端 33 allow_list / allowed_users）──
  await ctl({ allowList: true });
  await open();
  await waitFor("document.querySelector('[data-also-allowed=schedule_period]')", 30000);
  const aa = "document.querySelector('[data-also-allowed=schedule_period]')";
  check("Also allowed：只出在 schedule_period 那行（后端带 allow_list），写 Lina Park；Save 灰着；别的行没有", await evaluate(`return ${aa}.closest('[data-visibility-row]').dataset.visibilityRow === 'schedule_period' && document.querySelectorAll('[data-also-allowed]').length === 1 && !!${aa}.querySelector('[data-also-allowed-person="7"]') && ${aa}.querySelector('[data-also-allowed-save]').disabled;`));
  check("+ Add person 下拉：只列能加的（Joy Chen、Ken Ito），没有已加的 Lina、Super Admin、partner", await evaluate(`return (await $selOptions(${aa}.querySelector('[data-also-allowed-add]'))).slice(1).map(o => o.label).join('|') === 'Joy Chen (supervisor)|Ken Ito (staff)';`), await evaluate(`return [...${aa}.querySelectorAll('[data-also-allowed-add] option')].map(o => o.textContent).join('|');`));
  from = (await mockLog()).length;
  await evaluate(`await $sel(${aa}.querySelector('[data-also-allowed-add]'), '8'); return 1;`);
  check("挑 Joy：先放在页面上（没发 PUT），Save 变蓝能点", (await waitFor(`!!${aa}.querySelector('[data-also-allowed-person="8"]') && !${aa}.querySelector('[data-also-allowed-save]').disabled`)) && (await since(from, (e) => e.method === "PUT")).length === 0 && (await evaluate(`return getComputedStyle(${aa}.querySelector('[data-also-allowed-save]')).backgroundColor === 'rgb(59, 130, 246)';`)));
  await evaluate(`${aa}.querySelector('[data-also-allowed-save]').click();`);
  check("Save：PUT {allowed_users:{schedule_period:[7,8]}}（整份），写绿字 Saved", (await waitFor(`!!${aa}.querySelector('[data-also-allowed-saved]')`)) && (await since(from, (e) => e.method === "PUT" && e.path === "/api/settings/dashboard-widgets")).map((e) => JSON.stringify(e.body)).join() === '{"allowed_users":{"schedule_period":[7,8]}}' && (await evaluate(`return getComputedStyle(${aa}.querySelector('[data-also-allowed-saved]')).color === 'rgb(74, 222, 128)';`)));
  from = (await mockLog()).length;
  await evaluate(`${aa}.querySelector('[aria-label="Remove Lina Park"]').click();`);
  await evaluate(`${aa}.querySelector('[data-also-allowed-save]').click();`);
  check("× 移除 Lina 再 Save：PUT [8]", await waitFor(`!${aa}.querySelector('[data-also-allowed-person="7"]') && !!${aa}.querySelector('[data-also-allowed-saved]')`) && (await since(from, (e) => e.method === "PUT")).map((e) => JSON.stringify(e.body)).join() === '{"allowed_users":{"schedule_period":[8]}}');
  await ctl({ allowFail: true });
  await evaluate(`await $sel(${aa}.querySelector('[data-also-allowed-add]'), '9'); return 1;`);
  await evaluate(`${aa}.querySelector('[data-also-allowed-save]').click();`);
  check("后端拒（400）：红字照后端原话，Ken 还留在页面上", await waitFor(`(${aa}.querySelector('[role=alert]')?.textContent || '') === 'Only active staff accounts can be added.' && !!${aa}.querySelector('[data-also-allowed-person="9"]')`));
  await ctl({ allowFail: false, allowList: false });

  // ── G491：总览里的 auto_send_hoover 有名字，并进同一张定时自动发送卡 ──
  await ctl({ reset: true, extras: false, autoHoover: true });
  await open();
  check("G491：定时自动发送卡多一行 Hoover Dam morning reminder: On，没有另出一张卡、没有开关", (await waitFor("$card('auto_send')?.textContent.includes('Hoover Dam morning reminder: On')")) && await evaluate("return !$keys().includes('auto_send_hoover') && !$card('auto_send').querySelector('button[role=switch]') && $card('auto_send').textContent.includes('Tour confirmations: ');"));
  check("G491：合成卡的说明加上 Hoover Dam", await evaluate("return $card('auto_send').textContent.includes('Sends tour confirmations, ticket reminders and the Hoover Dam morning reminder on a schedule');"));
  await ctl({ autoHoover: false });
  await open();
  check("后端没带 auto_send_hoover：说明照原句，不提 Hoover", (await waitFor("$card('auto_send')?.textContent.includes('Sends tour confirmations and ticket reminders on a schedule')")) && await evaluate("return !$card('auto_send').textContent.includes('Hoover');"));

  // ── New driver page / New guide page（后端 field-day-api 第 3 批：短信链接和主页切到 ops 新页；名单也收司机 / 导游账号）──
  await ctl({ reset: true, extras: false });
  await open();
  await waitFor("document.querySelectorAll('[data-visibility-row]').length > 0");
  const row = (k) => `document.querySelector('[data-visibility-row=${k}]')`;
  check("后端没有这两个键：两行紧跟 Guide page，默认 Super Admin only，没有 Also allowed、没有红字；说明写清跟 Driver page / Guide page 不是同一个", await evaluate(`const keys = [...document.querySelectorAll('[data-visibility-row]')].map((r) => r.dataset.visibilityRow); const i = keys.indexOf('guide_page'); return keys[i + 1] === 'new_driver_page' && keys[i + 2] === 'new_guide_page' && ${vcur("new_driver_page")} === 'super_admin_only' && ${vcur("new_guide_page")} === 'super_admin_only' && ${row("new_driver_page")}.textContent.includes('new text links and the home page after sign-in open the new driver page. This is not the Driver page switch: keep that one on Everyone') && ${row("new_guide_page")}.textContent.includes('open the new guide page. This is not the Guide page switch: keep that one on Everyone') && !document.querySelector('[data-also-allowed], [data-page-visibility-list] [role=alert]');`));
  await ctl({ fieldPages: true, allowList: true });
  await open();
  await waitFor("document.querySelectorAll('[data-also-allowed]').length === 3", 30000);
  const nd = "document.querySelector('[data-also-allowed=new_driver_page]')";
  const opts = (box) => evaluate(`return (await $selOptions(${box}.querySelector('[data-also-allowed-add]'))).slice(1).map((o) => o.label).join('|');`);
  await waitFor(`!${nd}.querySelector('[data-also-allowed-add]').disabled`);
  const o1 = await opts(nd);
  check("New driver page 的名单：后台账号 + 在用的司机 / 导游；停用的、partner、Super Admin 不列", o1 === "Joy Chen (supervisor)|Ken Ito (staff)|Lina Park (admin)|ZZ Test Driver (driver)|ZZ Test Guide (guide)", o1);
  const o2 = await opts("document.querySelector('[data-also-allowed=schedule_period]')");
  check("别的行照旧：只有后台账号，说明字不变", o2 === "Joy Chen (supervisor)|Ken Ito (staff)" && await evaluate(`return document.querySelector('[data-also-allowed=schedule_period]').textContent.includes('Super Admins always see it.') && ${nd}.textContent.includes('Driver and guide accounts can be added too.') && !${nd}.textContent.includes('Super Admins always see it');`), o2);
  from = (await mockLog()).length;
  await evaluate(`await $sel(${nd}.querySelector('[data-also-allowed-add]'), '40'); return 1;`);
  check("挑司机：先放在页面上，没发 PUT", (await waitFor(`!!${nd}.querySelector('[data-also-allowed-person="40"]')`)) && (await since(from, (e) => e.method === "PUT")).length === 0);
  await evaluate(`${nd}.querySelector('[data-also-allowed-save]').click();`);
  check("Save：PUT {allowed_users:{new_driver_page:[40]}}，绿字 Saved；New guide page 还是 Nobody", (await waitFor(`!!${nd}.querySelector('[data-also-allowed-saved]')`)) && (await since(from, (e) => e.method === "PUT")).map((e) => JSON.stringify(e.body)).join() === '{"allowed_users":{"new_driver_page":[40]}}' && await evaluate("return document.querySelector('[data-also-allowed=new_guide_page]').textContent.includes('Nobody');"));
  from = (await mockLog()).length;
  await evaluate(`${row("new_guide_page")}.querySelector('[data-visibility=staff]').click();`);
  const ng = "document.querySelector('[data-also-allowed=new_guide_page]')";
  const npPuts = async () => (await since(from, (e) => e.method === "PUT")).map((e) => JSON.stringify(e.body)).join();
  const saveOn = (box) => `!!${box}?.querySelector('[data-also-allowed-save]:not([disabled])')`;
  check("New guide page 点 Everyone：只先选上，没发 PUT，Save 亮起来", (await waitFor(`${vcur("new_guide_page")} === 'staff' && ${saveOn(ng)}`)) && (await sleep(400), await npPuts()) === "" && !(await evaluate(`return ${saveOn(nd)};`)));
  await evaluate("window.__asked = 0; window.confirm = (m) => { window.__asked++; window.__askText = m; return false; }; [...document.querySelectorAll('a[href]')].find((a) => a.getAttribute('href').startsWith('/') && !a.getAttribute('href').startsWith('/settings/notifications') && !a.target).click();");
  await sleep(500);
  check("没存就点别的页：拦下来问，选 Cancel 留在这页，选的还在", await evaluate(`return window.__asked === 1 && window.__askText === 'Your changes on this page are not saved. Leave without saving?' && location.pathname === '/settings/notifications' && ${vcur("new_guide_page")} === 'staff';`), await evaluate("return window.__asked + location.pathname;"));
  await evaluate(`[...${ng}.querySelectorAll('button')].find((b) => b.textContent === 'Cancel').click();`);
  check("Cancel：回到 Super Admin only，Save 灰，没发 PUT", await waitFor(`${vcur("new_guide_page")} === 'super_admin_only' && !${saveOn(ng)}`) && (await npPuts()) === "");
  await ctl({ allowFail: true });
  await evaluate(`${row("new_guide_page")}.querySelector('[data-visibility=staff]').click();`);
  await evaluate(`await $sel(${ng}.querySelector('[data-also-allowed-add]'), '41'); return 1;`);
  await waitFor(saveOn(ng));
  await evaluate(`${ng}.querySelector('[data-also-allowed-save]').click();`);
  check("存不上：红字后端原话，选的档位和人都还在，能再按", await waitFor(`${ng}.querySelector('[role=alert]')?.textContent === 'Only active staff accounts can be added.' && ${vcur("new_guide_page")} === 'staff' && !!${ng}.querySelector('[data-also-allowed-person="41"]') && ${saveOn(ng)}`));
  await ctl({ allowFail: false });
  from = (await mockLog()).length;
  await evaluate(`${ng}.querySelector('[data-also-allowed-save]').click();`);
  check("档位和人一起存：只发一个 PUT，绿字 Saved；Guide page / New driver page 不动", (await waitFor(`!!${ng}.querySelector('[data-also-allowed-saved]')`)) && (await npPuts()) === '{"widgets":{"new_guide_page":"staff"},"allowed_users":{"new_guide_page":[41]}}' && await evaluate(`return ${vcur("new_guide_page")} === 'staff' && !${saveOn(ng)} && ${vcur("guide_page")} === 'super_admin_only' && ${vcur("new_driver_page")} === 'super_admin_only';`), await npPuts());
  const hint = (k) => `${row(k)}.querySelector('[data-visibility-hint]').textContent`;
  const tiers = (k) => `[...${row(k)}.querySelectorAll('[role=radio]')].map((b) => b.textContent).join('|')`;
  check("这两行只有 Everyone / Super Admin only，没有 Admins；说明照开 / 关写，不写 Only Super Admin can see this", await evaluate(`return ${tiers("new_driver_page")} === 'Everyone|Super Admin only' && ${hint("new_driver_page")} === 'Only the people added below get the new page.' && ${hint("new_guide_page")} === 'New text links and the home page open the new page for everyone.' && ${tiers("guide_page")} === 'Everyone|Admins|Super Admin only' && ${hint("guide_page")} === 'Only Super Admin can see this.';`));
  await fetch(`${MOCK}/api/settings/dashboard-widgets`, { method: "PUT", body: JSON.stringify({ widgets: { new_guide_page: "admin" } }) });
  from = (await mockLog()).length;
  await open();
  await waitFor("document.querySelectorAll('[data-also-allowed]').length === 3", 30000);
  check("后端存的是 admin：照 Super Admin only 画，打开页面不改它", await evaluate(`return ${vcur("new_guide_page")} === 'super_admin_only' && ${hint("new_guide_page")} === 'Only the people added below get the new page.';`) && (await since(from, (e) => e.method === "PUT")).length === 0);
  await evaluate(`${row("new_guide_page")}.querySelector('[data-visibility=super_admin_only]').click();`);
  await waitFor(saveOn(ng));
  await evaluate(`${ng}.querySelector('[data-also-allowed-save]').click();`);
  check("点 Super Admin only 再 Save：才把它改掉", (await waitFor(`!!${ng}.querySelector('[data-also-allowed-saved]')`)) && (await npPuts()) === '{"widgets":{"new_guide_page":"super_admin_only"}}', await npPuts());
  await ctl({ usersFail: true });
  await open();
  check("司机 / 导游账号读不到：那一行写红字，不静静地少人", await waitFor(`(${nd}?.querySelector('[role=alert]')?.textContent || '') === 'Could not read the accounts.'`, 30000));
  await ctl({ reset: true, extras: false });

  await g380Checks();
  await shiftChecks();

  // ── 普通 admin ──
  await ctl({ reset: true, role: "admin", extras: false });
  from = (await mockLog()).length;
  await open();
  check("普通 admin：没有定时自动发送卡，只有 3 张卡，黄条写 All 3", (await evaluate("return $keys().join(',');")) === "daily_task_reminders,operation_report_notify,schedule_confirm" && (await evaluate("return document.querySelector('[data-banner=all-off]').textContent.includes('All 3 automatic notifications are OFF.');")));
  check("普通 admin：不请求 auto-send（该接口对他 403）", (await since(from, (e) => e.path === "/api/settings/auto-send")).length === 0);
  check("普通 admin：所有开关都是灰的（只有 Super Admin 能改），每张卡写 Only a Super Admin can change this one.，周三确认的时间框也灰", await evaluate("const ks = ['daily_task_reminders', 'operation_report_notify', 'schedule_confirm']; return ks.every((k) => $sw(k).disabled && $card(k).textContent.includes('Only a Super Admin can change this one.')) && $card('schedule_confirm').querySelector('input[type=time]').disabled;"));
  check("普通 admin：点灰开关什么都不会发生（没有确认框、没有 PUT）", await (async () => { const f = (await mockLog()).length; await evaluate("$sw('daily_task_reminders').click();"); await sleep(200); return !(await evaluate("return !!document.querySelector('[role=alertdialog]');")) && (await since(f, isPut)).length === 0; })());
  check("普通 admin：没有 Page visibility 列表（只有 Super Admin 看得到）", await evaluate("return !document.querySelector('[data-page-visibility-list]') && !document.querySelector('[data-visibility-control]');"));

  // ── 侧栏入口（admin 看得到 Notifications） ──
  const nav = "document.querySelector('nav[aria-label=Main]')";
  await waitFor(`${nav} && ${nav}.querySelector('button[aria-label="Open menu"]')`);
  await evaluate(`${nav}.querySelector('button[aria-label="Open menu"]').click();`);
  await waitFor(`${nav}.dataset.state === 'open' && [...${nav}.querySelectorAll('a')].some(a => a.textContent === 'Notifications')`);
  check("侧栏 Settings 里有 Notifications → /settings/notifications，且是当前页", await evaluate(`const a = [...${nav}.querySelectorAll('a')].find(a => a.textContent === 'Notifications'); return a?.getAttribute('href') === '/settings/notifications' && a.getAttribute('aria-current') === 'page';`));
  check("顶栏页面名 Notifications", await evaluate("return document.querySelector('header').textContent.includes('Notifications');"));

  // ── 员工 ──
  await ctl({ reset: true, role: "staff" });
  from = (await mockLog()).length;
  await open();
  check("员工：Admin access required，不请求开关接口", (await evaluate("return document.body.textContent.includes('Admin access required') && !$keys().length;")) && (await since(from, (e) => e.path.startsWith("/api/settings/") && e.path !== "/api/settings/dashboard-widgets")).length === 0);

  // ── 401 ──
  await ctl({ reset: true, role: "superadmin", fail401: true });
  await goto(`${APP}/settings/notifications`);
  await waitFor("location.pathname === '/auth/login'");
  check("未登录跳旧后台登录页（带 next）", (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=`));
  await ctl({ fail401: false, reset: true });
}

// G380 未发新单提醒：开关 unsent_order_notice（默认关）+ Super Admin 的「Send to team」下拉（先选后存）。
async function g380Checks() {
  const isTeamPut = (e) => e.method === "PUT" && e.path === "/api/settings/unsent-order-notice";
  const box = "document.querySelector('[data-unsent-team]')";
  const sel = "document.querySelector('[data-unsent-team] button[data-select-menu]')";
  await ctl({ reset: true, role: "superadmin", g380: true, g380Put400: "", g380TeamMissing: false });
  let from = (await mockLog()).length;
  await open();
  await evaluate(SELECT_HELPERS);
  await waitFor(`${box} && ${sel}`, 8000);
  const card = await evaluate(`const c = $card('unsent_order_notice'); return { label: c?.querySelector('h3')?.textContent, state: c?.querySelector('[data-state]')?.dataset.state, group: [...document.querySelectorAll('div')].some(d => d.textContent === 'Main manifest' && d.className.includes('uppercase')) };`);
  check("G380 开关列表自动多一张「Main manifest: notice for new orders not sent」，默认 Off，在 Main manifest 组", card.label === "Main manifest: notice for new orders not sent" && card.state === "off" && card.group, JSON.stringify(card));
  check("G380 Details 有 When / Who gets it / Sample（Sample 照后端合同的标题）", await evaluate("return $card('unsent_order_notice').textContent.includes('New order not sent: CHD123456 · Tue Nov 25 · South Rim') && $card('unsent_order_notice').textContent.includes('on shift now');"));
  const opts = await evaluate(`return (await $selOptions(${sel})).map(o => o.label);`);
  check("G380 Super Admin：卡里有 Send to team 下拉：No team + Team 页的 team（按名字排）", JSON.stringify(opts) === JSON.stringify(["No team (Super Admin gets them)", "Night Desk", "Reservations"]), JSON.stringify(opts));
  check("G380 没设 team：下拉停在 No team，没有 Save 键", await evaluate(`return ${sel}.dataset.value === '' && !document.querySelector('[data-unsent-team-save]');`));
  check("G380 读了 GET /api/settings/unsent-order-notice 和 /api/admin/teams", (await since(from, (e) => e.path === "/api/settings/unsent-order-notice" && e.method === "GET")).length >= 1 && (await since(from, (e) => e.path === "/api/admin/teams")).length >= 1);

  // 先选后存：选了不发 PUT，出蓝色 Save；离开要拦。
  from = (await mockLog()).length;
  await evaluate(`await $sel(${sel}, '5'); return 1;`);
  await sleep(400);
  const save = await evaluate("const b = document.querySelector('[data-unsent-team-save]'); return b ? { text: b.textContent.trim(), bg: getComputedStyle(b).backgroundColor } : null;");
  check("G380 选 Reservations：先暂存（没发 PUT），出蓝色 Save", (await since(from, isTeamPut)).length === 0 && save?.text === "Save" && /59, 130, 246/.test(save?.bg ?? ""), JSON.stringify(save));
  await evaluate("window.__asked = 0; window.confirm = (m) => { window.__asked++; window.__askText = m; return false; }; return 1;");
  await evaluate("const a = [...document.querySelectorAll('a[href]')].find(a => a.getAttribute('href') === '/dashboard'); a?.click(); return 1;");
  await sleep(600);
  check("G380 没存就点站内链接：先问 Leave without saving?，答不走就还在本页", (await evaluate("return window.__asked;")) === 1 && (await evaluate("return location.pathname;")) === "/settings/notifications" && (await evaluate("return window.__askText;")).includes("Leave without saving?"));
  await evaluate("document.querySelector('[data-unsent-team-save]').click();");
  await waitFor("document.querySelector('[data-unsent-team-result=ok]')", 5000);
  const puts = await since(from, isTeamPut);
  const ok = await evaluate("const r = document.querySelector('[data-unsent-team-result=ok]'); return { text: r?.textContent, color: r && getComputedStyle(r).color, save: !!document.querySelector('[data-unsent-team-save]') };");
  check("G380 Save：PUT {team_id: 5}，绿字 Saved，Save 键收起", puts.length === 1 && puts[0].body?.team_id === 5 && ok.text === "Saved" && /74, 222, 128/.test(ok.color) && !ok.save, JSON.stringify({ puts, ok }));
  await open();
  await evaluate(SELECT_HELPERS);
  await waitFor(`${sel}`, 8000);
  check("G380 重开页面：下拉停在 Reservations", await evaluate(`return ${sel}.dataset.value === '5';`));

  // 400：后端原话红字，下拉留着选的值、Save 还在。
  await ctl({ g380Put400: "Team 6 does not exist." });
  await evaluate(`await $sel(${sel}, '6'); return 1;`);
  await waitFor("document.querySelector('[data-unsent-team-save]')", 3000);
  await evaluate("document.querySelector('[data-unsent-team-save]').click();");
  await waitFor("document.querySelector('[data-unsent-team-result=error]')", 5000);
  const bad = await evaluate(`const r = document.querySelector('[data-unsent-team-result=error]'); return { text: r?.textContent, color: r && getComputedStyle(r).color, value: ${sel}.dataset.value, save: !!document.querySelector('[data-unsent-team-save]') };`);
  check("G380 400：红字照后端原话「Not saved: Team 6 does not exist.」，选的值和 Save 都还在", bad.text === "Not saved: Team 6 does not exist." && /248, 113, 113/.test(bad.color) && bad.value === "6" && bad.save, JSON.stringify(bad));
  await ctl({ g380Put400: "" });
  // 改回 No team（team_id null）。
  from = (await mockLog()).length;
  await evaluate(`await $sel(${sel}, ''); return 1;`);
  await waitFor("document.querySelector('[data-unsent-team-save]')", 3000);
  await evaluate("document.querySelector('[data-unsent-team-save]').click();");
  await waitFor("document.querySelector('[data-unsent-team-result=ok]')", 5000);
  const nullPut = await since(from, isTeamPut);
  check("G380 改回 No team：PUT {team_id: null}", nullPut.length === 1 && nullPut[0].body && nullPut[0].body.team_id === null, JSON.stringify(nullPut));

  // 存着的 team 被删了：红字提醒，下拉停在 No team。
  await ctl({ reset: true, g380: true, g380TeamMissing: true });
  await open();
  await evaluate(SELECT_HELPERS);
  await waitFor(`${sel}`, 8000);
  check("G380 team 被删了（team_missing）：红字说明，下拉停在 No team", await evaluate(`return !!document.querySelector('[data-unsent-team-missing]') && ${sel}.dataset.value === '';`));

  // 开关照别的开关：打开先确认，PUT {switches:{unsent_order_notice:true}}。
  from = (await mockLog()).length;
  await evaluate("$sw('unsent_order_notice').click();");
  await waitFor("$card('unsent_order_notice').querySelector('[role=alertdialog]')", 3000);
  check("G380 打开开关先确认（说明发给谁、红框不受影响）", await evaluate("return $card('unsent_order_notice').querySelector('[role=alertdialog]').textContent.includes('red box on Main manifest');"));
  await evaluate("$btnIn($card('unsent_order_notice'), 'Turn on').click();");
  await waitFor("$card('unsent_order_notice').querySelector('[data-state=on]')", 5000);
  const swPut = await since(from, isPut);
  check("G380 Turn on：PUT {switches:{unsent_order_notice:true}}", swPut.length === 1 && swPut[0].body?.switches?.unsent_order_notice === true, JSON.stringify(swPut));

  // 普通 admin：看得到开关卡（灰），没有 team 下拉、不请求 unsent-order-notice（后端 403）。
  await ctl({ reset: true, role: "admin", g380: true });
  from = (await mockLog()).length;
  await open();
  await sleep(500);
  check("G380 普通 admin：有开关卡、没有 Send to team，不请求 /api/settings/unsent-order-notice", (await evaluate("return !!$card('unsent_order_notice') && !document.querySelector('[data-unsent-team]');")) && (await since(from, (e) => e.path === "/api/settings/unsent-order-notice")).length === 0);

  // 手机 390：下拉和 Save 不出屏、整页不晃。
  await ctl({ reset: true, role: "superadmin", g380: true });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await open();
  await evaluate(SELECT_HELPERS);
  await waitFor(`${sel}`, 8000);
  await evaluate(`await $sel(${sel}, '5'); return 1;`);
  await waitFor("document.querySelector('[data-unsent-team-save]')", 3000);
  const ph = await evaluate(`const s = ${sel}.getBoundingClientRect(); const b = document.querySelector('[data-unsent-team-save]').getBoundingClientRect(); return { s: s.right, b: b.right, wide: document.documentElement.scrollWidth <= window.innerWidth + 1 };`);
  check("G380 手机 390：下拉、Save 在屏幕里，整页不左右晃", ph.s <= 390 && ph.b <= 390 && ph.wide, JSON.stringify(ph));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ reset: true, g380: false });
}

// 员工下班汇总邮件（Annie 2026-12-20「两件都动手」，preview 4XThxQtEAWRhmggYFhqowu）：开关 daily_task_shift_summary（默认关）
// + Super Admin 的分钟 / 抄送人设置（先选后存）+ Details 两封样例。
async function shiftChecks() {
  const isCfgPut = (e) => e.method === "PUT" && e.path === "/api/settings/task-shift-summary";
  const box = "document.querySelector('[data-shift-summary]')";
  const add = "document.querySelector('[data-shift-summary] button[data-select-menu]')";
  const minIn = (f) => `document.querySelector('[data-shift-summary-minutes=${f}]')`;
  const SAVE = "document.querySelector('[data-shift-summary-save]')";
  const CANCEL = "document.querySelector('[data-shift-summary-cancel]')";
  const openShift = async () => {
    await open();
    await evaluate(SELECT_HELPERS);
    await waitFor(`${box} && ${add} && !${add}.disabled`, 10000);
  };
  await ctl({ reset: true, role: "superadmin", shift: true, shiftPut400: "", shiftWarn: false, shiftTen: false });
  let from = (await mockLog()).length;
  await openShift();
  const card = await evaluate(`const c = $card('daily_task_shift_summary'); const keys = $keys(); return { label: c?.querySelector('h3')?.textContent, state: c?.querySelector('[data-state]')?.dataset.state, after: keys[keys.indexOf('daily_task_reminders') + 1] };`);
  check("下班汇总：开关列表自动多一张「Daily tasks: shift summary emails」，默认 Off，紧跟在 Daily task reminders 后面", card.label === "Daily tasks: shift summary emails" && card.state === "off" && card.after === "daily_task_shift_summary", JSON.stringify(card));
  await evaluate("$card('daily_task_shift_summary').querySelector('summary').click(); $card('daily_task_reminders').querySelector('summary').click(); return 1;");
  const det = await evaluate("const c = $card('daily_task_shift_summary'); const boxes = [...c.querySelectorAll('[data-sample]')].map(b => b.textContent); return { n: boxes.length, b0: boxes[0] || '', b1: boxes[1] || '', text: c.textContent, other: $card('daily_task_reminders').querySelectorAll('[data-sample]').length };");
  check("下班汇总 Details：When / Who gets it 照 preview，Sample 两封（下班前 / 下班后，各带一行小字和标题）", det.n === 2 && det.b0.startsWith("Before the shift ends · to Anita") && det.b0.includes("Your tasks before your shift ends at 2:30 PM") && det.b1.startsWith("After the shift ends · to Anita, and one copy each to Annie and Cindy") && det.b1.includes("Shift summary — Anita · Fri Dec 19 · 8:30 AM–2:30 PM") && det.b1.includes("Done late: Send last minute confirmations — 1:05 PM, 12 min late") && det.text.includes("last shift of the day ends (published Staff Schedule, Los Angeles time)") && det.text.includes("one separate copy to each person chosen"), JSON.stringify({ n: det.n, b0: det.b0.slice(0, 80), b1: det.b1.slice(0, 90) }));
  check("别的卡不变：Daily task reminders 还是一封样例", det.other === 1, String(det.other));
  const init = await evaluate(`return { b: ${minIn("before")}.value, a: ${minIn("after")}.value, chips: [...${box}.querySelectorAll('[data-shift-summary-cc]')].map(e => e.textContent.replace('×','').trim()), save: !!${SAVE}, cancel: !!${CANCEL} };`);
  check("设置：Minutes before 20 / after 30，Copy the summary to ZZ Test，没改时没有 Save / Cancel", init.b === "20" && init.a === "30" && init.chips.join("|") === "ZZ Test" && !init.save && !init.cancel, JSON.stringify(init));
  check("读了 GET /api/settings/task-shift-summary 和 /api/team/members", (await since(from, (e) => e.path === "/api/settings/task-shift-summary" && e.method === "GET")).length >= 1 && (await since(from, (e) => e.path === "/api/team/members")).length >= 1);
  const opts = await evaluate(`return (await $selOptions(${add})).map(o => o.label);`);
  check("+ Add person：候选按名字排，没邮箱的写 (no email)，没有已加的 ZZ Test、partner", JSON.stringify(opts) === JSON.stringify(["+ Add person", "Joy Chen", "Ken Ito (no email)", "Lina Park"]), JSON.stringify(opts));

  // 先选后存：改分钟 → 出蓝 Save + Cancel，不发 PUT；Cancel 回到已存的。
  from = (await mockLog()).length;
  await evaluate(`$setValue(${minIn("after")}, '45'); return 1;`);
  await waitFor(SAVE, 3000);
  const dirty = await evaluate(`return { bg: getComputedStyle(${SAVE}).backgroundColor, cancel: !!${CANCEL} };`);
  check("改 Minutes after 成 45：先暂存（没发 PUT），出蓝色 Save 和 Cancel", (await since(from, isCfgPut)).length === 0 && /59, 130, 246/.test(dirty.bg) && dirty.cancel, JSON.stringify(dirty));
  await evaluate(`${CANCEL}.click(); return 1;`);
  await sleep(200);
  check("Cancel：回到 30，Save / Cancel 收起", await evaluate(`return ${minIn("after")}.value === '30' && !${SAVE} && !${CANCEL};`));

  // 改分钟 + 加 Ken（没邮箱）：黄字提醒；离开要问；Save 只带改了的字段。
  await evaluate(`$setValue(${minIn("after")}, '45'); return 1;`);
  await evaluate(`await $sel(${add}, '9'); return 1;`);
  await waitFor(`${box}.querySelector('[data-shift-summary-cc="9"]')`, 3000);
  const warn = await evaluate(`const w = ${box}.querySelector('[data-shift-summary-warnings]'); return { chip: ${box}.querySelector('[data-shift-summary-cc="9"]').dataset.warn === 'true' && ${box}.querySelector('[data-shift-summary-cc="9"]').textContent.includes('⚠'), text: w?.textContent || '', color: w && getComputedStyle(w.querySelector('p')).color };`);
  check("加 Ken Ito（没邮箱）：标签带 ⚠，黄字「Ken Ito has no email address. Ken Ito will not get a copy until one is added in Users.」", warn.chip && warn.text === "Ken Ito has no email address. Ken Ito will not get a copy until one is added in Users." && /253, 230, 138/.test(warn.color), JSON.stringify(warn));
  await evaluate("window.__asked = 0; window.confirm = (m) => { window.__asked++; window.__askText = m; return false; }; return 1;");
  await evaluate("const a = [...document.querySelectorAll('a[href]')].find(a => a.getAttribute('href') === '/dashboard'); a?.click(); return 1;");
  await sleep(600);
  check("没存就点站内链接：先问 Leave without saving?，答不走就还在本页", (await evaluate("return window.__asked;")) === 1 && (await evaluate("return location.pathname;")) === "/settings/notifications" && (await evaluate("return window.__askText;")).includes("shift summary settings are not saved yet"));
  await evaluate(`${SAVE}.click(); return 1;`);
  await waitFor("document.querySelector('[data-shift-summary-result=ok]')", 5000);
  const puts = await since(from, isCfgPut);
  const ok = await evaluate(`const r = document.querySelector('[data-shift-summary-result=ok]'); return { text: r?.textContent, color: r && getComputedStyle(r).color, save: !!${SAVE} };`);
  check("Save：PUT 只带改了的 {after_end_minutes:45, cc_user_ids:[1,9]}，绿字 Saved，Save 收起", puts.length === 1 && JSON.stringify(puts[0].body) === '{"after_end_minutes":45,"cc_user_ids":[1,9]}' && ok.text === "Saved" && /74, 222, 128/.test(ok.color) && !ok.save, JSON.stringify({ puts, ok }));
  await openShift();
  check("重开页面：after 45，抄送 ZZ Test、Ken Ito", await evaluate(`return ${minIn("after")}.value === '45' && [...${box}.querySelectorAll('[data-shift-summary-cc]')].map(e => e.dataset.shiftSummaryCc).join() === '1,9';`));

  // 超出 0–240：页面上就拦，红字，不发 PUT。
  from = (await mockLog()).length;
  await evaluate(`$setValue(${minIn("before")}, '300'); return 1;`);
  await waitFor(SAVE, 3000);
  await evaluate(`${SAVE}.click(); return 1;`);
  await waitFor("document.querySelector('[data-shift-summary-result=error]')", 3000);
  const bad = await evaluate(`const r = document.querySelector('[data-shift-summary-result=error]'); return { text: r?.textContent, color: r && getComputedStyle(r).color, save: !!${SAVE} };`);
  check("Minutes before 300：红字「Not saved: Minutes must be between 0 and 240.」，不发 PUT，Save 还在", bad.text === "Not saved: Minutes must be between 0 and 240." && /248, 113, 113/.test(bad.color) && bad.save && (await since(from, isCfgPut)).length === 0, JSON.stringify(bad));
  // 后端 400：原话红字。
  await ctl({ shiftPut400: "No such user: 99" });
  await evaluate(`$setValue(${minIn("before")}, '10'); return 1;`);
  await sleep(150);
  await evaluate(`${SAVE}.click(); return 1;`);
  await waitFor("(document.querySelector('[data-shift-summary-result=error]')?.textContent || '').includes('No such user')", 5000);
  const bad2 = await evaluate(`return { text: document.querySelector('[data-shift-summary-result=error]')?.textContent, v: ${minIn("before")}.value, save: !!${SAVE} };`);
  check("后端 400：红字「Not saved: No such user: 99」，填的值和 Save 都还在", bad2.text === "Not saved: No such user: 99" && bad2.v === "10" && bad2.save, JSON.stringify(bad2));
  await ctl({ shiftPut400: "" });

  // 存着的抄送人：停用 / 不存在 / 没邮箱都黄字。
  await ctl({ reset: true, shift: true, shiftWarn: true });
  await openShift();
  const ws = await evaluate(`return { warn: [...${box}.querySelectorAll('[data-shift-summary-cc][data-warn]')].map(e => e.dataset.shiftSummaryCc).join(), text: ${box}.querySelector('[data-shift-summary-warnings]')?.textContent || '' };`);
  check("存着的抄送人：没邮箱（Ken）、停用（Old Staff）、不存在（User #44）都带 ⚠ 和黄字说明", ws.warn === "9,30,44" && ws.text.includes("Old Staff’s account is inactive. Old Staff will not get a copy.") && ws.text.includes("User #44 no longer exists."), JSON.stringify(ws));
  // 满 10 人：+ Add person 灰掉。
  await ctl({ reset: true, shift: true, shiftTen: true });
  await open();
  await evaluate(SELECT_HELPERS);
  await waitFor(`${box} && ${add}`, 10000);
  await sleep(500);
  check("已抄送 10 人：+ Add person 灰掉", await evaluate(`return ${box}.querySelectorAll('[data-shift-summary-cc]').length === 10 && ${add}.disabled;`));

  // 开关：打开先确认（三句照 preview），PUT {switches:{daily_task_shift_summary:true}}。
  await ctl({ reset: true, shift: true });
  await openShift();
  from = (await mockLog()).length;
  await evaluate("$sw('daily_task_shift_summary').click();");
  await waitFor("$card('daily_task_shift_summary').querySelector('[role=alertdialog]')", 3000);
  check("打开开关先确认：每个有任务的员工下班前 / 后各一封、抄送、No catch-up", await evaluate("const t = $card('daily_task_shift_summary').querySelector('[role=alertdialog]').textContent; return t.includes('Turn on “Daily tasks: shift summary emails”?') && t.includes('Every employee with tasks today will get an email before their last shift ends') && t.includes('Each summary is also sent to the people in “Copy the summary to”.') && t.includes('No catch-up: shifts that already ended before you turn this on get nothing.');"));
  await evaluate("$btnIn($card('daily_task_shift_summary'), 'Turn on').click();");
  await waitFor("$card('daily_task_shift_summary').querySelector('[data-state=on]')", 5000);
  const swPut = await since(from, isPut);
  check("Turn on：PUT {switches:{daily_task_shift_summary:true}}", swPut.length === 1 && swPut[0].body?.switches?.daily_task_shift_summary === true, JSON.stringify(swPut));

  // 普通 admin：看得到卡（灰），没有设置、不请求 task-shift-summary（后端 403）。
  await ctl({ reset: true, role: "admin", shift: true });
  from = (await mockLog()).length;
  await open();
  await sleep(500);
  check("普通 admin：有下班汇总卡、没有设置，不请求 /api/settings/task-shift-summary", (await evaluate("return !!$card('daily_task_shift_summary') && !document.querySelector('[data-shift-summary]');")) && (await since(from, (e) => e.path === "/api/settings/task-shift-summary")).length === 0);

  // 手机 390：设置、Save 不出屏、整页不晃。
  await ctl({ reset: true, role: "superadmin", shift: true });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await openShift();
  await evaluate(`$setValue(${minIn("after")}, '40'); return 1;`);
  await waitFor(SAVE, 3000);
  const ph = await evaluate(`const r = (el) => el.getBoundingClientRect().right; return { box: r(${box}), add: r(${add}), save: r(${SAVE}), cancel: r(${CANCEL}), wide: document.documentElement.scrollWidth <= window.innerWidth + 1 };`);
  check("手机 390：设置、+ Add person、Save / Cancel 在屏幕里，整页不左右晃", ph.box <= 390 && ph.add <= 390 && ph.save <= 390 && ph.cancel <= 390 && ph.wide, JSON.stringify(ph));
  await evaluate(`${CANCEL}.click(); return 1;`);
  await cdp("Emulation.clearDeviceMetricsOverride");
  await ctl({ reset: true, shift: false });
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
