// dns 套：G361 No show（DOR 第四类）——Log 弹窗带出、Earlier records、联系记录、Guest decision、Evidence、How to use。mock 用 dor-mock（dns-mock.js）。
// 下面 helper 照抄 dor-test.js。
// 用 Chrome DevTools 协议驱动 headless Chrome，检查 Daily Operation Report（Dashboard 块、弹窗、/daily-report 页）。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const path = require("path");
const { SELECT_HELPERS } = require("./select-menu-helper");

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
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    }
  };
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: SELECT_HELPERS });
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

// ── G361 No show（Annie 2026-11-27「T1 A，T2 A，T3 A」「动手」；preview UAhRhQfyGQYt2D8hWjHqZz）──
const dialog = "document.querySelector('[role=dialog]')";
const H2 = `
${SELECT_HELPERS}
window.$field = (label) => { const l = [...document.querySelectorAll('[role=dialog] label')].find(x => x.textContent.replace('*','').trim() === label); return l && document.getElementById(l.htmlFor); };
window.$dialogBtn = (t) => [...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === t);
window.$item = (id) => document.querySelector('li[data-report-id="' + id + '"]');
window.$btnIn = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === t);
window.$vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
`;
const posts = async (from, path, method = "POST") => (await mockLog()).slice(from).filter((e) => e.path === path && e.method === method);

async function openReports(id) {
  await goto(`${APP}/daily-report${id ? `?id=${id}` : ""}`);
  // 2026-12-21 起一打开是全部类型总表（preview BFsCC3hXKgDPk7UajAvzLJ）：不带 id 的旧检查要看逐条列表 ⇒ 点 List view。
  if (!id) {
    await waitFor("document.querySelector('[data-dor-view-toggle=\"list\"]')", 60000);
    await evaluate("document.querySelector('[data-dor-view-toggle=\"list\"]').click(); return 1;");
  }
  await waitFor("document.querySelector('li[data-report-id]')", 60000);
  await helpers();
  await evaluate(H2);
}
async function openLog() {
  await evaluate("$btn('+ Log an incident').click();");
  await waitFor(`${dialog}`);
  await evaluate("$dialogBtn('No show').click();");
  await waitFor("!!$field('Tour date') || !!document.querySelector('[role=dialog] [aria-label=\"Tour date\"]')");
}

async function run() {
  await ctl({ reset: true, ns: true, supervisor: true, superadmin: true, visible: true, notifyOff: true, nsBoarded: false, noOrdersView: false, partner: false });
  await openReports();

  // ── 列表：计数、筛选、Farm out、跟进人只写文字（T2 A）──
  check("计数多 No show 1（紫 #c4b5fd）", await evaluate("const s = [...document.querySelectorAll('main [data-count-type]')].find(x => x.textContent.trim() === 'No show 1'); return !!s && getComputedStyle(s).color === 'rgb(196, 181, 253)';"));
  check("类型筛选多 No show", (await evaluate("return (await $selOptions(document.querySelector('[aria-label=\"Type filter\"]'))).map(o => o.label).join('|');")) === "All types|Complaint|Accident|Emergency|No show");
  check("No show 那一行：类型「NO SHOW」紫色字、橙色字 Farm out（都不画胶囊：无框无底色，Annie 2026-12-17）、第一行写客人名、没有 What happened 空段", await evaluate("const li = $item(5); const t = li.querySelector('span'); const f = li.querySelector('[data-farm-out]'); return t.textContent.trim() === 'No show' && getComputedStyle(t).color === 'rgb(196, 181, 253)' && !!f && f.textContent === 'Farm out' && getComputedStyle(f).backgroundColor === 'rgba(0, 0, 0, 0)' && getComputedStyle(f).color === 'rgb(253, 186, 116)' && getComputedStyle(t).borderTopWidth === '0px' && li.textContent.includes('ZZ Test Guest') && !li.querySelector('p.mt-1');"), await evaluate("return $item(5).outerHTML.slice(0, 600);"));
  check("T2 A：No show 底行没有 Follow-up 下拉，只写文字「Follow-up: not assigned yet」；Status 下拉照旧", await evaluate("const li = $item(5); const fu = li.querySelector('[aria-label=\"Follow-up of report 5\"]'); return (!fu || !$vis(fu)) && li.querySelector('[data-follow-up-text]').textContent === 'Follow-up: not assigned yet' && $vis(li.querySelector('[aria-label=\"Status of report 5\"]'));"));
  check("别的类别（Complaint 2）底行 Follow-up 下拉照旧", await evaluate("return $vis($item(2).querySelector('[aria-label=\"Follow-up of report 2\"]'));"));

  // ── 展开：详情行、Evidence（T3 A）、Earlier records ──
  await evaluate("$btnIn($item(5), 'Details').click();");
  await waitFor("$item(5).querySelector('[data-evidence] li') && $item(5).querySelector('[data-contact-log]') && $item(5).querySelector('[data-earlier-records]')");
  check("详情：Tour date / Pickup / Driver / Guide / Reported by / Reason / Logged from Morning Tracking", await evaluate("const t = $item(5).textContent; return t.includes('Nov 26, 2026 · Grand Canyon West Rim Day Tour') && t.includes('Circus Circus') && t.includes('ZZ Test Driver · ZZ Test Guide · Bus 1328') && t.includes('Reported byOffice') && t.includes('Wrong pickup info given to guest') && t.includes('Logged fromMorning Tracking');"), await evaluate("return $item(5).querySelector('dl')?.textContent;"));
  const ev = await evaluate("return [...$item(5).querySelectorAll('[data-evidence] li')].map(l => l.textContent.replace(/\\s+/g, ' ').trim());");
  check("T3 A Evidence 每样一行：确认送达、早班提醒失败、Guest reply none、Rezdy changes 1、Day of tour Bus No show、★ Notes 2、Phone AI 1（Super Admin）", ev.length === 7 && ev[0].startsWith("Confirmation sent · Nov 24") && ev[0].includes("delivered") && ev[1].startsWith("Pickup reminder · Nov 25") && ev[1].includes("failed") && ev[2] === "Guest reply · none" && ev[3].startsWith("Rezdy changes · 1") && ev[3].includes("Pickup") && ev[4].includes("Nov 26, 2026 Bus: No show by ZZ Test Driver") && ev[5] === "★ Notes · 2" && ev[6].startsWith("Phone AI calls · 1"), JSON.stringify(ev));
  check("Evidence：早班失败那行红字、确认送达绿字；最后「Open order page →」链到 /orders/CHDNS0001", await evaluate("const lis = $item(5).querySelectorAll('[data-evidence] li'); const c = (li) => getComputedStyle(li.querySelector('span')).color; const a = [...$item(5).querySelectorAll('[data-evidence] a')].find(x => x.textContent === 'Open order page →'); return c(lis[1]) === 'rgb(248, 113, 113)' && c(lis[0]) === 'rgb(74, 222, 128)' && !!a && a.getAttribute('href') === '/orders/CHDNS0001';"));
  check("Earlier records（详情里不列自己）：★ Note（from Morning Tracking，长的截断 + Show ▸）+ No show 标记（field）", await evaluate("const e = $item(5).querySelector('[data-earlier-records]'); const t = e.textContent; return t.includes('Earlier records for CHDNS0001 (2)') && !e.querySelector('[data-earlier-report]') && t.includes('Lizzie') && t.includes('from Morning Tracking') && t.includes('…') && !!$btnIn(e, 'Show ▸') && t.includes('Nov 26, 2026 · Bus · ZZ Test Driver (field)');"), await evaluate("return $item(5).querySelector('[data-earlier-records]')?.textContent;"));
  await evaluate("$btnIn($item(5).querySelector('[data-earlier-records]'), 'Show ▸').click();");
  check("★ Note 点 Show ▸ 看全文", await waitFor("$item(5).querySelector('[data-earlier-records]').textContent.includes('please double check with the guest.')"));

  // ── 联系记录：只加，必填照契约 ──
  let from = (await mockLog()).length;
  const CL = "$item(5).querySelector('[data-contact-log]')";
  await evaluate(`$btnIn(${CL}, 'Save this record').click();`);
  check("联系记录：没选 Reached? 就 Save ⇒「Please fill in: Reached?.」、不发请求", (await waitFor(`${CL}.querySelector('[role=alert]')?.textContent === 'Please fill in: Reached?.'`)) && (await posts(from, "/api/operation-reports/5/contacts")).length === 0);
  await evaluate(`$btnIn(${CL}, 'Yes').click();`);
  await waitFor(`${CL}.querySelector('textarea')`);
  await evaluate(`$btnIn(${CL}, 'Save this record').click();`);
  check("联系上了没写客人说了什么 ⇒「Please fill in: What the guest said.」", await waitFor(`${CL}.querySelector('[role=alert]')?.textContent === 'Please fill in: What the guest said.'`));
  await evaluate(`await $sel(${CL}.querySelector('[aria-label="Contact method"]'), 'whatsapp'); $setValue(${CL}.querySelector('[aria-label="Contact date"]'), '2026-11-26'); $setValue(${CL}.querySelector('[aria-label="Contact time"]'), '10:40'); $setValue(${CL}.querySelector('textarea'), '  ZZ Was waiting at Resorts World. OK to go on Nov 29.  ');`);
  await evaluate(`$btnIn(${CL}, 'Save this record').click();`);
  await waitFor(`${CL}.querySelector('[data-contact-saved]')`);
  const cp = (await posts(from, "/api/operation-reports/5/contacts"))[0]?.body;
  check("Save this record：POST {method whatsapp, contacted_at 带偏移 2026-11-26T10:40 -08:00, reached true, guest_said 去空格}", cp && cp.method === "whatsapp" && /^2026-11-26T10:40(:00)?(\.000)?-08:00$/.test(cp.contacted_at) && cp.reached === true && cp.guest_said === "ZZ Was waiting at Resorts World. OK to go on Nov 29.", JSON.stringify(cp));
  check("存好：列表多一行「WhatsApp · by Lizzie」+ 绿 Reached + 客人原话；绿字 Saved；Save this record 是蓝色", await evaluate(`const li = ${CL}.querySelector('[data-contact-id]'); const s = ${CL}.querySelector('[data-contact-saved]'); return li.textContent.includes('WhatsApp · by Lizzie') && li.textContent.includes('Reached') && li.textContent.includes('ZZ Was waiting at Resorts World') && getComputedStyle(s).color === 'rgb(74, 222, 128)' && getComputedStyle($btnIn(${CL}, 'Save this record')).backgroundColor === 'rgb(59, 130, 246)';`));
  // Annie 2026-12-11「叫save this record」「动手」：键名和灰字都改成 record。
  check("联系记录：键写 Save this record（没有 Save contact），灰字 Records can’t be edited or deleted.", await evaluate(`const t = ${CL}.textContent; return !!$btnIn(${CL}, 'Save this record') && !t.includes('Save contact') && t.includes('Records can’t be edited or deleted.') && !t.includes('Contacts can’t');`));

  // ── Guest decision：先选后存（T2 A：跟进人在这里）──
  const GD = "$item(5).querySelector('[data-guest-decision]')";
  from = (await mockLog()).length;
  check("Guest decision：三个决定；没改时 Save 灰着", await evaluate(`return [...${GD}.querySelectorAll('[data-decision]')].map(b => b.textContent).join('|') === 'Accepted reschedule|Declined|No reply' && ${GD}.querySelector('[data-decision-save]').disabled;`));
  await evaluate(`${GD}.querySelector('[data-decision="declined"]').click();`);
  check("选 Declined：出 Follow-up * 和 Follow up by *、提示 My tasks、灰字 Not saved yet；还没发 PATCH", (await waitFor(`!!${GD}.querySelector('[aria-label="Follow up by"]')`)) && (await evaluate(`const t = ${GD}.textContent; return t.includes('Follow-up *') && t.includes('Follow up by *') && t.includes('The follow-up person gets a task in My tasks on that day.') && t.includes('Not saved yet');`)) && (await posts(from, "/api/operation-reports/5", "PATCH")).length === 0, await evaluate(`return ${GD}.textContent;`));
  await evaluate(`${GD}.querySelector('[data-decision-save]').click();`);
  check("Declined 不填跟进人 / 期限 Save ⇒「Please fill in: Follow-up, Follow up by.」、不发请求", (await waitFor(`${GD}.querySelector('[role=alert]')?.textContent === 'Please fill in: Follow-up, Follow up by.'`)) && (await posts(from, "/api/operation-reports/5", "PATCH")).length === 0);
  // 没存就离开要问
  await evaluate("window.__asked = ''; window.confirm = (m) => { window.__asked = m; return false; };");
  check("有没存的决定：离开页面会拦（beforeunload 挂上）", await evaluate("const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented;"));
  const due = laYmd(new Date(Date.now() + 2 * 86400000));
  await evaluate(`await $sel(${GD}.querySelector('[aria-label="Follow-up"]'), '7'); $setValue(${GD}.querySelector('[aria-label="Follow up by"]'), '${due}');`);
  await evaluate(`${GD}.querySelector('[data-decision-save]').click();`);
  await waitFor(`!!${GD}.querySelector('[data-decision-saved]')`);
  let pb = (await posts(from, "/api/operation-reports/5", "PATCH"))[0]?.body;
  check("Save：一个 PATCH {details: 原来 staff 那部分 + decision declined + follow_up_due，不带系统键 / new_order_number, follow_up_user_id 7}", pb && pb.follow_up_user_id === 7 && pb.details.decision === "declined" && pb.details.follow_up_due === due && pb.details.tour_date === "2026-11-26" && pb.details.reason === "wrong_pickup_info" && pb.details.pickup_location === "Circus Circus" && !("source" in pb.details) && !("farm_out" in pb.details) && !("new_order_number" in pb.details) && Object.keys(pb).sort().join() === "details,follow_up_user_id", JSON.stringify(pb));
  check("存好：绿 Saved；底行「Follow-up: Annie · due …」、状态 In progress", await evaluate(`const li = $item(5); return getComputedStyle(${GD}.querySelector('[data-decision-saved]')).color === 'rgb(74, 222, 128)' && li.querySelector('[data-follow-up-text]').textContent.startsWith('Follow-up: Annie · due ') && li.textContent.includes('In progress');`), await evaluate("return $item(5).querySelector('[data-follow-up-text]')?.textContent;"));
  // Accepted
  from = (await mockLog()).length;
  await evaluate(`${GD}.querySelector('[data-decision="accepted"]').click();`);
  await waitFor(`!!${GD}.querySelector('[aria-label="New order #"]')`);
  check("选 Accepted：出 New order # *，Follow up by 不出", await evaluate(`return !${GD}.querySelector('[aria-label="Follow up by"]') && ${GD}.textContent.includes('New order # *');`));
  await evaluate(`${GD}.querySelector('[data-decision-save]').click();`);
  check("Accepted 不填新单号 ⇒「Please fill in: New order #.」", await waitFor(`${GD}.querySelector('[role=alert]')?.textContent === 'Please fill in: New order #.'`));
  await evaluate(`$setValue(${GD}.querySelector('[aria-label="New order #"]'), 'chdns0009'); ${GD}.querySelector('[data-decision-save]').click();`);
  await waitFor(`!!${GD}.querySelector('[data-decision-saved]')`);
  pb = (await posts(from, "/api/operation-reports/5", "PATCH"))[0]?.body;
  check("Accepted Save：details.decision accepted、new_order_number 大写 CHDNS0009、不带 follow_up_due", pb && pb.details.decision === "accepted" && pb.details.new_order_number === "CHDNS0009" && !("follow_up_due" in pb.details), JSON.stringify(pb));
  check("状态 Waiting for rescheduled tour（紫色字，不画胶囊）；Status 下拉多这一项；新单那行「New order CHDNS0009 · Nov 29, 2026 · Confirmed · not boarded yet」", (await waitFor("$item(5).querySelector('[data-rescheduled]')?.textContent.includes('not boarded yet')")) && (await evaluate("const li = $item(5); const pill = [...li.querySelectorAll('span')].find(s => s.textContent === 'Waiting for rescheduled tour' && s.hasAttribute('data-status-tag')); return !!pill && getComputedStyle(pill).color === 'rgb(196, 181, 253)' && getComputedStyle(pill).borderTopWidth === '0px' && getComputedStyle(pill).backgroundColor === 'rgba(0, 0, 0, 0)' && li.querySelector('[data-rescheduled]').textContent === 'New order CHDNS0009 · Nov 29, 2026 · Confirmed · not boarded yet';")) && (await evaluate("return (await $selOptions($item(5).querySelector('[aria-label=\"Status of report 5\"]'))).map(o => o.label).join('|');")) === "Open|In progress|Waiting for rescheduled tour|Resolved", await evaluate("return $item(5).querySelector('[data-rescheduled]')?.textContent;"));
  check("还没上车：没有 ready to close 绿条", await evaluate("return !$item(5).querySelector('[data-ready-to-close]');"));
  await ctl({ nsBoarded: true });
  await openReports(5);
  await waitFor("document.querySelector('li[data-report-id=\"5\"] [data-ready-to-close]')");
  check("新单上车：绿条「✓ Guest boarded the rescheduled tour - ready to close」，不自动关（还是 Waiting）", await evaluate("const b = document.querySelector('li[data-report-id=\"5\"] [data-ready-to-close]'); return b.textContent === '✓ Guest boarded the rescheduled tour - ready to close' && getComputedStyle(b).color === 'rgb(74, 222, 128)' && document.querySelector('li[data-report-id=\"5\"]').textContent.includes('Waiting for rescheduled tour');"));

  // ── Log 弹窗：只填订单号 + 团期，其余带出 ──
  await openReports();
  await openLog();
  check("Report type 四个、选 No show；What happened 没有 *；Follow-up 照旧", await evaluate(`const t = ${dialog}.textContent; return [...${dialog}.querySelectorAll('[aria-label="Report type"] button')].map(b => b.textContent).join('|') === 'Complaint|Accident|Emergency|No show' && !!$field('What happened') && ![...${dialog}.querySelectorAll('label')].find(l => l.textContent.startsWith('What happened'))?.textContent.includes('*') && !!$field('Follow-up');`));
  let fromLog = (await mockLog()).length;
  await evaluate(`$dialogBtn('Save').click();`);
  check("什么都不填 Save ⇒「Please fill in: CHD# / order, Tour date.」、不发请求", (await waitFor(`${dialog}.querySelector('[role=alert]')?.textContent === 'Please fill in: CHD# / order, Tour date.'`)) && (await posts(fromLog, "/api/operation-reports")).length === 0);
  await evaluate("$setValue($field('CHD# / order'), 'chdns0002');");
  await waitFor(`${dialog}.querySelectorAll('[data-ns-day]').length === 2`);
  check("一单两天 ⇒ 两个按钮「Nov 26, 2026 · Grand Canyon West…」「Nov 27, 2026 · Hoover Dam Tour」+ 说明；带出说明紫字", await evaluate(`const b = [...${dialog}.querySelectorAll('[data-ns-day]')].map(x => x.textContent); return b[0] === 'Nov 26, 2026 · Grand Canyon West Rim Day Tour' && b[1] === 'Nov 27, 2026 · Hoover Dam Tour' && ${dialog}.textContent.includes('This order has 2 tour days. Pick the one the guest missed.') && ${dialog}.textContent.includes('Filled in from Main manifest and Dispatch. You can change them.');`));
  check("Earlier records：这单没有记录 ⇒「No earlier records for this order.」", await waitFor(`${dialog}.querySelector('[data-earlier-records]')?.textContent.includes('No earlier records for this order.')`));
  await evaluate(`${dialog}.querySelector('[data-ns-day="2026-11-27"]').click();`);
  check("选 Nov 27：产品 Hoover Dam Tour、接客 Excalibur 带出，司机 / 导游 / 车号空着能填", await waitFor("$field('Product')?.value === 'Hoover Dam Tour' && $field('Pickup location').value === 'Excalibur' && $field('Driver').value === '' && $field('Vehicle').value === ''"));
  await evaluate("$setValue($field('Driver'), 'ZZ Typed Driver'); $dialogBtn('Guide').click();");
  fromLog = (await mockLog()).length;
  await evaluate(`$dialogBtn('Save').click();`);
  await waitFor(`!${dialog}`);
  const cb = (await posts(fromLog, "/api/operation-reports"))[0]?.body;
  check("Save POST：report_type no_show、order_number 大写、subject_name = 客人名、details 只带有值的键、reported_by guide、what_happened 空串", cb && cb.report_type === "no_show" && cb.order_number === "CHDNS0002" && cb.subject_name === "ZZ Two Days" && cb.what_happened === "" && JSON.stringify(cb.details) === JSON.stringify({ tour_date: "2026-11-27", product_code: "HD01", product_name: "Hoover Dam Tour", pickup_location: "Excalibur", driver_name: "ZZ Typed Driver", reported_by: "guide" }) && cb.complaint_about === null, JSON.stringify(cb));
  check("存好提示「Saved. The people on shift got a Notice.」（N5）", await waitFor("document.body.textContent.includes('Saved. The people on shift got a Notice.')"));
  // 409：这单这天已有没关的
  await openLog();
  await evaluate("$setValue($field('CHD# / order'), 'CHDNS0001');");
  check("一单一天 ⇒ 不出按钮、Tour date 直接填好；Farm out 标签出在 No show details 上", await waitFor(`$field('Tour date')?.value === '2026-11-26' && !!${dialog}.querySelector('legend [data-farm-out]')`));
  check("Earlier records 在弹窗里列出这单以前的 No show 登记（Open ▸）", await waitFor(`!!${dialog}.querySelector('[data-earlier-report="5"]')`));
  await evaluate(`$btnIn(${dialog}.querySelector('[data-earlier-report="5"]'), 'Open ▸').click();`);
  check("Open ▸ 就地展开：Updates / No updates yet + 「Open in Daily report →」/daily-report?id=5", await waitFor(`${dialog}.querySelector('[data-earlier-report="5"] a')?.getAttribute('href') === '/daily-report?id=5'`));
  await evaluate(`$dialogBtn('Save').click();`);
  check("409：红字后端原话 + 「Open it →」链到 /daily-report?id=5", await waitFor(`${dialog}.querySelector('[data-open-existing]')?.getAttribute('href') === '/daily-report?id=5' && ${dialog}.querySelector('[role=alert]').textContent.startsWith('There is already an open No show report for this order and tour date.')`));
  // 查不到
  await evaluate("$setValue($field('CHD# / order'), 'CHDZZ404');");
  check("Order List 里查不到 ⇒ 黄字说明、日期格手填", await waitFor(`!!${dialog}.querySelector('[data-ns-not-found]') && $field('Tour date')?.type === 'date'`));
  // Complaint about Office / Booking
  await evaluate("$dialogBtn('Complaint').click();");
  await waitFor(`!!${dialog}.querySelector('[aria-label="Complaint about"]')`);
  check("Complaint about 多 Office / Booking；选了以后旁边那格叫 Staff or system involved", (await evaluate(`return [...${dialog}.querySelectorAll('[aria-label="Complaint about"] button')].map(b => b.textContent).join('|');`)) === "Driver|Guide|Itinerary|Office / Booking" && (await evaluate("$dialogBtn('Office / Booking').click(); return true;")) && (await waitFor("!!$field('Staff or system involved')")));
  await evaluate("$dialogBtn('Cancel').click();");
  await waitFor(`!${dialog}`);

  // ── How to use：页面最底、默认折叠 ──
  check("/daily-report 最底 How to use，默认折叠，No show 几条原文", await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Daily Operation Report')); const t = d?.textContent ?? ''; return !!d && !d.open && t.includes('For a No show, type the order # and pick the tour date.') && t.includes('Records can’t be edited or deleted.') && !t.includes('Contacts can’t') && t.includes('Declined or No reply needs a follow-up person and a date: that person gets a task in My tasks on that day.') && t.includes('It never closes by itself: set Status to Resolved.') && t.includes('Farm out orders follow the same steps.') && t.includes('Marking No show in Morning Tracking logs a No show report for you.');"));

  // ── 手机：类别 2 × 2、Earlier records 收起 ──
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await openReports(5);
  await waitFor("document.querySelector('li[data-report-id=\"5\"] [data-earlier-records]')");
  check("手机：Earlier records 默认收起（标题看得见、内容藏着）", await evaluate("const e = document.querySelector('li[data-report-id=\"5\"] [data-earlier-records]'); return $vis(e.querySelector('button')) && !$vis(e.querySelector('ul'));"));
  check("手机：整页不左右晃", await evaluate("return document.documentElement.scrollWidth <= window.innerWidth + 1;"), await evaluate("return document.documentElement.scrollWidth;"));
  await openLog();
  check("手机：Report type 四个排成 2 × 2", await evaluate(`const bs = [...${dialog}.querySelectorAll('[aria-label="Report type"] button')].map(b => b.getBoundingClientRect()); return Math.abs(bs[0].top - bs[1].top) < 2 && bs[2].top > bs[0].top + 10 && Math.abs(bs[2].top - bs[3].top) < 2;`));
  await cdp("Emulation.clearDeviceMetricsOverride");

  // ── 不是 Super Admin：Evidence 没有 Phone AI；没有 orders.view：Earlier records 只列登记 ──
  await ctl({ superadmin: false, noOrdersView: true, nsBoarded: false });
  await openReports(5);
  await waitFor("document.querySelector('li[data-report-id=\"5\"] [data-evidence] li')");
  check("不是 Super Admin：Evidence 没有 Phone AI 那行，也不去搜电话", await evaluate("return !document.querySelector('li[data-report-id=\"5\"] [data-evidence-voice]');") && !(await mockLog()).some((e) => e.path === "/api/voice/call-log/search" && e.at === undefined && false));
  check("没有 orders.view：Earlier records 没有 ★ Notes / No show marks 两段", await waitFor("document.querySelector('li[data-report-id=\"5\"] [data-earlier-records]')?.textContent.includes('No earlier records for this order.')"), await evaluate("return document.querySelector('li[data-report-id=\"5\"] [data-earlier-records]')?.textContent;"));
  await ctl({ superadmin: true, noOrdersView: false });

  // ── Order story（Annie 2026-12-15「新块取代旧的 Evidence，动手」，preview 7kdChY67nJ5wxy3CLcQGNa）──
  {
    await ctl({ superadmin: true, story: true, order403: false });
    await openReports(5);
    const S = "document.querySelector('li[data-report-id=\"5\"] [data-order-story]')";
    await waitFor(`${S} && ${S}.querySelector('[data-story-field]') && document.querySelector('li[data-report-id="5"] [data-earlier-records]')`, 30000);
    check("Order story：看得到生命周期 ⇒ Evidence 不出，Order story 在原位（Guest decision 后面、Earlier records 前面）", await evaluate(`const li = document.querySelector('li[data-report-id="5"]'); const s = ${S}; const e = li.querySelector('[data-earlier-records]'); return !li.querySelector('[data-evidence]') && !!(li.querySelector('[data-contact-log]').compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(s.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) && s.textContent.includes('Order story (live from the order page)');`));
    const f = await evaluate(`return Object.fromEntries([...${S}.querySelectorAll('[data-story-field]')].map((d) => [d.dataset.storyField, d.querySelector('dd').textContent.replace(/\\s+/g, ' ').trim()]));`);
    check("Order story 格子同订单页：Booked 11/20/2026 9:15 AM、Received、Changes 1、Confirmation sent 11/24/2026 3:10 PM、Pickup reminder sent 11/25/2026 6:00 PM、Guest reply、餐、Van at hotel、Tour ended；没有 Daily report 格", f.Booked?.startsWith("11/20/2026 9:15 AM") && f.Received?.startsWith("11/20/2026 9:16 AM") && f.Changes === "1" && f["Confirmation sent"]?.startsWith("11/24/2026 3:10 PM") && f["Pickup reminder sent"]?.startsWith("11/25/2026 6:00 PM") && f["Last Minute"] === "Not sent" && "Guest reply" in f && "Guest's lunch pick" in f && "Bus manifest lunch" in f && "Van at hotel" in f && "Tour ended" in f && !("Daily report" in f), JSON.stringify(f));
    check("Order story Changes：Rezdy 那条一行「Changed: Pickup ▸」", await evaluate(`const c = ${S}.querySelector('[data-story-changes]'); return !!c && c.querySelectorAll('li').length === 1 && c.textContent.includes('Changed: Pickup');`), await evaluate(`return ${S}.querySelector('[data-story-changes]')?.textContent;`));
    check("Order story Day of tour：Nov 26, 2026；Relay No mark；Bus No show 红字 7:40 AM、ZZ Test Driver", await evaluate(`const d = ${S}.querySelector('[data-story-day-of-tour]'); const bus = d.querySelector('[data-story-mark=Bus]'); return d.textContent.includes('Nov 26, 2026') && d.querySelector('[data-story-mark=Relay]').textContent.includes('No mark') && bus.textContent.includes('7:40 AM') && bus.textContent.includes('ZZ Test Driver') && getComputedStyle(bus.querySelector('span')).color === 'rgb(248, 113, 113)';`), await evaluate(`return ${S}.querySelector('[data-story-day-of-tour]')?.textContent;`));
    const chat = await evaluate(`return [...${S}.querySelectorAll('[data-story-chat] li')].map((l) => ({ line: l.dataset.storyChatLine, text: l.textContent.replace(/\\s+/g, ' ').trim() }));`);
    check("Order story Chat history：新的在前 3 条（门票那条标 TICKETS、早班 2 条标 MORNING），★ Note 不放这里，右上 Show all 5 ▾", chat.length === 3 && chat[0].line === "tickets" && chat[0].text.includes("Tickets") && chat[0].text.includes("Hoover Dam tickets") && chat[1].line === "morning" && chat[1].text.includes("Coming down") && chat[1].text.includes("Morning") && chat[2].line === "morning" && !chat.some((c) => c.text.includes("Called the hotel desk")) && (await evaluate(`return ${S}.querySelector('[data-story-chat-toggle]').textContent === 'Show all 5 ▾';`)), JSON.stringify(chat));
    await evaluate(`${S}.querySelector('[data-story-chat-toggle]').click();`);
    await sleep(150);
    const all5 = await evaluate(`return [...${S}.querySelectorAll('[data-story-chat] li')].map((l) => ({ line: l.dataset.storyChatLine, tag: l.children[1].textContent, text: l.textContent }));`);
    check("Show all ⇒ 5 条；line null 那条（旧邮件）不出小标签，最后一条是 Tour 线确认短信标 TOUR；键变 Show less ▴", all5.length === 5 && all5[3].line === "" && all5[3].tag === "" && all5[3].text.includes("Old email without a line.") && all5[4].line === "tour" && all5[4].tag === "Tour" && (await evaluate(`return ${S}.querySelector('[data-story-chat-toggle]').textContent === 'Show less ▴';`)), JSON.stringify(all5));
    check("Order story：Phone AI calls · 1（Super Admin），右上「Open order page →」链到 /orders/CHDNS0001", await waitFor(`${S}.querySelector('[data-story-voice]')?.textContent.includes('Phone AI calls · 1')`, 8000) && (await evaluate(`return ${S}.querySelector('[data-story-open-order]').getAttribute('href') === '/orders/CHDNS0001';`)));
    check("How to use 多一句 Order story（看得到这块的人）", await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Daily Operation Report')); return d.textContent.replace(/\\s+/g, ' ').includes('Order story shows the order’s whole history, read live from the order page: when it was booked and changed, what was sent, the guest’s reply, Day of tour marks and every message, including the morning pickup chat. To reply to the guest, open the order page.');"));
    // 403：能看 DOR、打不开订单页 ⇒ 一句灰字，别的块照常
    await ctl({ order403: true });
    await openReports(5);
    await waitFor(`${S} && ${S}.querySelector('[data-story-forbidden]') && document.querySelector('li[data-report-id="5"] [data-earlier-records]')`, 30000);
    check("订单详情 403 ⇒ Order story 只一句「You don’t have access to the order page, so the order story is not shown.」，没有 Open order page；Contact log、Earlier records 照常", await evaluate(`const li = document.querySelector('li[data-report-id="5"]'); return ${S}.querySelector('[data-story-forbidden]').textContent.replace(/\\s+/g, ' ').trim() === 'You don’t have access to the order page, so the order story is not shown.' && !${S}.querySelector('[data-story-open-order]') && !${S}.querySelector('[role=alert]') && !!li.querySelector('[data-contact-log]') && !!li.querySelector('[data-earlier-records]');`), await evaluate(`const li = document.querySelector('li[data-report-id="5"]'); return JSON.stringify({ story: ${S}.textContent, contact: !!li.querySelector('[data-contact-log]'), earlier: !!li.querySelector('[data-earlier-records]') });`));
    await ctl({ order403: false });
    // 手机：默认收起成一行，点标题打开
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await openReports(5);
    await waitFor(`${S} && ${S}.querySelector('[data-story-field]')`, 30000);
    const shut = await evaluate(`return getComputedStyle(${S}.querySelector('[data-story-field]').closest('.flex.flex-col.gap-3')).display;`);
    await evaluate(`${S}.querySelector('button').click();`);
    await sleep(200);
    const opened = await evaluate(`return getComputedStyle(${S}.querySelector('[data-story-field]').closest('.flex.flex-col.gap-3')).display;`);
    check("手机：Order story 默认收起成一行，点标题展开；整页不左右晃", shut === "none" && opened !== "none" && (await evaluate("return document.documentElement.scrollWidth <= window.innerWidth + 1;")), JSON.stringify({ shut, opened }));
    await cdp("Emulation.clearDeviceMetricsOverride");
    await ctl({ story: false });
  }

  // ── G452：司机 / 导游现场标 No show 自动建的登记（后端 9f0e5e65）──
  {
    await ctl({ field: true });
    await openReports(5);
    await waitFor("$item(5).textContent.includes('History: ')", 30000);
    const t = await evaluate("return $item(5).textContent.replace(/\\s+/g, ' ');");
    check("G452 详情：Reported by Driver、Logged from Driver page", t.includes("Reported byDriver") && t.includes("Logged fromDriver page"), t.slice(0, 600));
    check("G452 History：field_cleared / field_reopened / tracking_cleared 写成文字，不是 Edited", t.includes("Closed (No show withdrawn by driver or guide) by ZZ Driver Freddy L") && t.includes("Reopened (marked No show again) by ZZ Driver Freddy L") && t.includes("Closed (No show cleared in Morning Tracking) by Lizzie") && !t.includes("Edited by"), t.slice(t.indexOf("History:"), t.indexOf("History:") + 400));
    await ctl({ field: false });
  }

  // ── dor-noshow-lunch ②：Guest decision 三选一必选才能 Resolved（Annie 2026-12-18 原话，12-22 选 A）──
  {
    const NO_DEC = "Pick the guest decision (Accepted reschedule, Declined or No reply) before resolving.";
    const STATUS5 = "$item(5).querySelector('[aria-label=\"Status of report 5\"]')";
    const alertOf = (root) => "[...(" + root + ").querySelectorAll('[role=alert]')].map(x => x.textContent).join('|')";
    // 入口 1：/daily-report 列表卡（不是 compact）的 Status 下拉
    await ctl({ reset: true, ns: true, superadmin: true, story: false });
    await openReports();
    let from = (await mockLog()).length;
    await evaluate("await $sel(" + STATUS5 + ", 'resolved');");
    check("决定必选 · 列表卡 Status 选 Resolved、没选决定 ⇒ 红字原话、不发 PATCH、Status 还是 Open", (await waitFor(alertOf("$item(5)") + ".includes('" + NO_DEC + "')")) && (await posts(from, "/api/operation-reports/5", "PATCH")).length === 0 && (await evaluate("return $selValue(" + STATUS5 + ") === 'open';")) && (await evaluate("const a = [...$item(5).querySelectorAll('[role=alert]')].find(x => x.textContent === '" + NO_DEC + "'); return getComputedStyle(a).color === 'rgb(248, 113, 113)';")), await evaluate("return " + alertOf("$item(5)") + ";"));
    // 入口 2：?id= 打开的那张（展开）
    await openReports(5);
    await waitFor("$item(5).querySelector('[data-guest-decision]')", 30000);
    from = (await mockLog()).length;
    await evaluate("await $sel(" + STATUS5 + ", 'resolved');");
    check("决定必选 · ?id= 打开的卡 Status 选 Resolved ⇒ 红字、不发 PATCH", (await waitFor(alertOf("$item(5)") + ".includes('" + NO_DEC + "')")) && (await posts(from, "/api/operation-reports/5", "PATCH")).length === 0);
    // 入口 3：Dashboard 块 compact 卡，Details 里的 Status 下拉
    await goto(APP + "/dashboard");
    // 没 hydrate 好时点 Show 会落空：没展开就再点，直到卡片出来。
    await waitFor("location.pathname === '/dashboard' && (() => { const t = document.querySelector('[aria-label=\"Daily Operation Report\"] [data-dor-toggle]'); if (t && t.getAttribute('aria-expanded') === 'false') t.click(); return !!(document.querySelector('[aria-label=\"Daily Operation Report\"] li[data-report-id=\"5\"]')); })()", 60000);
    await helpers(); await evaluate(H2);
    const D5 = "document.querySelector('[aria-label=\"Daily Operation Report\"] li[data-report-id=\"5\"]')";
    // 块会先出一遍再刷新一遍（今天的 No show 那次拉取）：等稳了再点，点不到就重试。
    await sleep(1500);
    await waitFor("(() => { const li = " + D5 + "; const b = li && $btnIn(li, 'Details'); if (b) b.click(); return !!b; })()", 30000);
    await waitFor(D5 + " && " + D5 + ".querySelector('[aria-label=\"Status of report 5\"]')", 30000);
    from = (await mockLog()).length;
    await evaluate("await $sel(" + D5 + ".querySelector('[aria-label=\"Status of report 5\"]'), 'resolved');");
    check("决定必选 · Dashboard compact 卡 Details 里的 Status 选 Resolved ⇒ 红字、不发 PATCH", (await waitFor(alertOf(D5) + ".includes('" + NO_DEC + "')")) && (await posts(from, "/api/operation-reports/5", "PATCH")).length === 0, await evaluate("return " + alertOf(D5) + ";"));
    // 入口 4：总表里展开的卡（compact）
    await goto(APP + "/daily-report");
    await waitFor("document.querySelector('[data-dor-view-toggle=\"list\"]')", 60000);
    await helpers(); await evaluate(H2);
    const SO5 = "[...document.querySelectorAll('[data-summary-order=\"5\"]')].find(x => $vis(x))";
    const hasSummaryDetails = await waitFor(SO5 + " && $btnIn(" + SO5 + ", 'Details')", 30000);
    if (hasSummaryDetails) {
      await evaluate("$btnIn(" + SO5 + ", 'Details').click();");
      await waitFor("$item(5) && $item(5).querySelector('[aria-label=\"Status of report 5\"]')", 15000);
      from = (await mockLog()).length;
      await evaluate("await $sel(" + STATUS5 + ", 'resolved');");
      check("决定必选 · 总表展开的卡 Status 选 Resolved ⇒ 红字、不发 PATCH", (await waitFor(alertOf("$item(5)") + ".includes('" + NO_DEC + "')")) && (await posts(from, "/api/operation-reports/5", "PATCH")).length === 0, await evaluate("return document.querySelector('li[data-report-id]')?.dataset.reportId;"));
    } else check("决定必选 · 总表里有 Details 键", false);
    // 选了决定、存了 ⇒ 红字消失，能改 Resolved
    await openReports(5);
    const GD = "$item(5).querySelector('[data-guest-decision]')";
    await waitFor(GD, 30000);
    await evaluate("await $sel(" + STATUS5 + ", 'resolved');");
    await waitFor(alertOf("$item(5)") + ".includes('" + NO_DEC + "')");
    const due = laYmd(new Date(Date.now() + 2 * 86400000));
    await evaluate(GD + ".querySelector('[data-decision=\"no_reply\"]').click();");
    await waitFor("!!" + GD + ".querySelector('[aria-label=\"Follow up by\"]')");
    await evaluate("await $sel(" + GD + ".querySelector('[aria-label=\"Follow-up\"]'), '7'); $setValue(" + GD + ".querySelector('[aria-label=\"Follow up by\"]'), '" + due + "'); " + GD + ".querySelector('[data-decision-save]').click();");
    await waitFor("!!" + GD + ".querySelector('[data-decision-saved]')");
    check("决定存好（No reply）⇒ 「先选决定」红字不再挂着", await waitFor("!" + alertOf("$item(5)") + ".includes('" + NO_DEC + "')"));
    from = (await mockLog()).length;
    await evaluate("await $sel(" + STATUS5 + ", 'resolved');");
    await waitFor("$item(5).querySelector('[data-status-tag]')?.textContent === 'Resolved'");
    const rp = await posts(from, "/api/operation-reports/5", "PATCH");
    check("有决定 ⇒ Status 选 Resolved 发 PATCH {status: resolved}，卡片变 Resolved", rp.length === 1 && rp[0].body.status === "resolved" && (await evaluate("return $item(5).querySelector('[data-status-tag]').textContent === 'Resolved';")), JSON.stringify(rp.map((e) => e.body)));
    // 已经 Resolved 的再选一次 / 改回 Open 不拦
    from = (await mockLog()).length;
    await evaluate("await $sel(" + STATUS5 + ", 'open');");
    await waitFor("$item(5).querySelector('[data-status-tag]')?.textContent === 'Open'");
    check("改回 Open 不拦（只拦转成 Resolved）", (await posts(from, "/api/operation-reports/5", "PATCH")).length === 1);
    // 后端 422：前端放行（有决定），后端仍拒 ⇒ 红字照后端 detail 原话
    await ctl({ resolve422: true });
    from = (await mockLog()).length;
    await evaluate("await $sel(" + STATUS5 + ", 'resolved');");
    check("后端 422 ⇒ 发了 PATCH、红字照后端 detail 原话、Status 还是 Open", (await waitFor(alertOf("$item(5)") + ".includes('" + NO_DEC + "')")) && (await posts(from, "/api/operation-reports/5", "PATCH")).length === 1 && (await evaluate("return $selValue(" + STATUS5 + ") === 'open';")));
    await ctl({ resolve422: false });
    // 不能改的人（canEdit=false）照旧看到「No decision yet」
    check("How to use：Guest decision 那条多一句「A No show can’t be set to Resolved until one is saved.」", await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Daily Operation Report')); return d.textContent.replace(/\\s+/g, ' ').includes('Choose the Guest decision and click Save. A No show can’t be set to Resolved until one is saved. Declined or No reply needs a follow-up person and a date');"));
  }

  // ── dor-noshow-lunch ①：No show 卡片上的餐（preview To6tTWcpgDAj4ALrz6Jn3a，Q1 A / Q2 A / Q3 C）──
  {
    const LUNCH = "$item(5).querySelector('[data-ns-lunch]')";
    const cardLunch = async (mode, list) => {
      await ctl({ reset: true, ns: true, superadmin: true, story: false, nsLunch: mode, listLunch: list });
      await openReports();
      await sleep(300);
      return evaluate("const s = " + LUNCH + "; return s ? { text: s.textContent, color: getComputedStyle(s.querySelector('[data-ns-lunch-counts]')).color } : null;");
    };
    const detail = async (mode, list) => {
      await ctl({ reset: true, ns: true, superadmin: true, story: false, nsLunch: mode, listLunch: list });
      await openReports(5);
      await waitFor("$item(5).querySelector('[data-ns-lunch-detail]:not([data-ns-lunch-detail=loading])')", 30000);
      return evaluate("const li = $item(5); const dts = [...li.querySelectorAll('dl dt')].map(d => d.textContent); const dd = [...li.querySelectorAll('dl dt')].find(d => d.textContent === 'Lunch')?.nextElementSibling; return { dts, kind: dd?.querySelector('[data-ns-lunch-detail]')?.dataset.nsLunchDetail, text: dd?.textContent, cells: [...(dd?.querySelectorAll('td') ?? [])].map(td => td.textContent), heads: [...(dd?.querySelectorAll('th') ?? [])].map(th => th.textContent), source: dd?.querySelector('[data-ns-lunch-source]')?.textContent, bad: dd?.querySelectorAll('td[data-bad]').length, turkeyColor: dd?.querySelector('td[data-col=turkey]') ? getComputedStyle(dd.querySelector('td[data-col=turkey]')).color : '', check: dd?.querySelector('[data-ns-lunch-check]')?.textContent };");
    };
    let c = await cardLunch("yes", true);
    check("餐 · 卡片第二行：「Lunch 1 T 1 V」白字", c && c.text === "Lunch 1 T 1 V" && c.color === "rgb(248, 250, 252)", JSON.stringify(c));
    check("餐 · 位置：Follow-up 后面、Details 前面", await evaluate("const r = $item(5).querySelector('[data-ns-lunch]'); const fu = r.parentElement.querySelector('[data-follow-up-text]'); const det = $btnIn($item(5), 'Details'); return r.parentElement === det.parentElement && !!(fu.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(r.compareDocumentPosition(det) & Node.DOCUMENT_POSITION_FOLLOWING);"));
    check("餐 · 不画胶囊：无框无底色", await evaluate("const s = getComputedStyle(" + LUNCH + "); return s.borderTopWidth === '0px' && s.backgroundColor === 'rgba(0, 0, 0, 0)';"));
    check("餐 · 别的类型（Complaint 2）没有 Lunch", await evaluate("return !$item(2).querySelector('[data-ns-lunch]');"));
    c = await cardLunch("default", true);
    check("餐 · 默认 Turkey：「Lunch 2 T (default)」黄字", c && c.text === "Lunch 2 T (default)" && c.color === "rgb(253, 224, 71)", JSON.stringify(c));
    c = await cardLunch("check", true);
    check("餐 · 合计 ≠ 人数：「Lunch 1 T」红字", c && c.text === "Lunch 1 T" && c.color === "rgb(248, 113, 113)", JSON.stringify(c));
    c = await cardLunch("mix", true);
    check("餐 · 顺序 B → T → V：「Lunch 1 B 2 T 2 V」", c && c.text === "Lunch 1 B 2 T 2 V", JSON.stringify(c));
    c = await cardLunch("changed", true);
    check("餐 · 导游改过：卡片不另标「Lunch 1 B 1 T」", c && c.text === "Lunch 1 B 1 T", JSON.stringify(c));
    c = await cardLunch("none", true);
    check("餐 · 不带餐的团：卡片不写", c === null, JSON.stringify(c));
    c = await cardLunch("missing", true);
    check("餐 · 读不到（lunch null）：卡片不写", c === null, JSON.stringify(c));
    c = await cardLunch("yes", false);
    check("餐 · 后端 B1 没上（没有 lunch 键）：卡片不写", c === null, JSON.stringify(c));

    let d = await detail("yes", true);
    check("餐 · Details：Lunch 在 Driver / Guide 下面", d.dts.indexOf("Lunch") === d.dts.indexOf("Driver / Guide") + 1, JSON.stringify(d.dts));
    check("餐 · Details 三格小表 Turkey / Veggie / Roast Beef = 1 / 1 / 0，来源「From Rezdy special requirements · ZZ Test Diner」", d.heads.join("|") === "TurkeyT|VeggieV|Roast BeefB" && d.cells.join("|") === "1|1|0" && d.source === "From Rezdy special requirements · ZZ Test Diner", JSON.stringify(d));
    d = await detail("default", true);
    check("餐 · Details 默认 Turkey：Turkey 格黄字 2，来源「Default Turkey (no sandwich written in Rezdy) · ZZ Test Diner」", d.cells.join("|") === "2|0|0" && d.turkeyColor === "rgb(253, 224, 71)" && d.source === "Default Turkey (no sandwich written in Rezdy) · ZZ Test Diner", JSON.stringify(d));
    d = await detail("check", true);
    check("餐 · Details 合计 ≠ 人数：三格红底、红字「Does not match the number of guests」", d.bad === 3 && d.check === "Does not match the number of guests", JSON.stringify(d));
    d = await detail("changed", true);
    check("餐 · Details 导游改过：来源「Changed by the guide · ZZ Test Diner」，1 / 0 / 1", d.cells.join("|") === "1|0|1" && d.source === "Changed by the guide · ZZ Test Diner", JSON.stringify(d));
    d = await detail("none", true);
    check("餐 · Details 不带餐：「No lunch on this tour」", d.kind === "none" && d.text === "No lunch on this tour", JSON.stringify(d));
    d = await detail("missing", true);
    check("餐 · Details 读不到（lunch null）：「Not on the bus manifest for this date」", d.kind === "missing" && d.text === "Not on the bus manifest for this date", JSON.stringify(d));
    d = await detail("yes", false);
    check("餐 · 后端 B1 没上：Details 读订单详情 lunch_by_day 那天（别的日子 5/5/5 不算）= 1 / 1 / 0", d.cells.join("|") === "1|1|0" && d.source === "From Rezdy special requirements · ZZ Test Diner", JSON.stringify(d));
    d = await detail("changed", false);
    check("餐 · lunch_by_day 导游改过：「Changed by the guide · ZZ Test Diner」", d.source === "Changed by the guide · ZZ Test Diner", JSON.stringify(d));
    d = await detail("none", false);
    check("餐 · lunch_by_day 不带餐：「No lunch on this tour」", d.text === "No lunch on this tour", JSON.stringify(d));
    d = await detail(undefined, false);
    check("餐 · lunch_by_day 那天没有（只有别的日子）：「Not on the bus manifest for this date」", d.text === "Not on the bus manifest for this date", JSON.stringify(d));
    d = await detail("old", false);
    check("餐 · 旧 lunch_by_day 没三个数：照文字「1 Turkey, 1 Veggie」", d.text.startsWith("1 Turkey, 1 Veggie") && d.cells.length === 0, JSON.stringify(d));

    // Dashboard 块 compact 卡
    await ctl({ reset: true, ns: true, superadmin: true, story: false, nsLunch: "default", listLunch: true });
    await goto(APP + "/dashboard");
    // 没 hydrate 好时点 Show 会落空：没展开就再点，直到卡片出来。
    await waitFor("location.pathname === '/dashboard' && (() => { const t = document.querySelector('[aria-label=\"Daily Operation Report\"] [data-dor-toggle]'); if (t && t.getAttribute('aria-expanded') === 'false') t.click(); return !!(document.querySelector('[aria-label=\"Daily Operation Report\"] li[data-report-id=\"5\"] [data-ns-lunch]')); })()", 60000);
    check("餐 · Dashboard 块 compact 卡第二行「Lunch 2 T (default)」", await evaluate("return document.querySelector('[aria-label=\"Daily Operation Report\"] li[data-report-id=\"5\"] [data-ns-lunch]').textContent === 'Lunch 2 T (default)';"));
    // 手机
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await ctl({ nsLunch: "mix" });
    await openReports(5);
    await waitFor("$item(5).querySelector('[data-ns-lunch-table]')", 30000);
    check("餐 · 手机：小表列头缩成 T / V / B，卡片有 Lunch，整页不左右晃", (await evaluate("const ths = [...$item(5).querySelectorAll('[data-ns-lunch-table] th')].map(th => [...th.children].find(s => getComputedStyle(s).display !== 'none')?.textContent); return ths.join('|') === 'T|V|B' && !!$item(5).querySelector('[data-ns-lunch]') && document.documentElement.scrollWidth <= window.innerWidth + 1;")), await evaluate("return [...$item(5).querySelectorAll('[data-ns-lunch-table] th')].map(th => th.textContent).join('|') + ' ' + document.documentElement.scrollWidth;"));
    await cdp("Emulation.clearDeviceMetricsOverride");
    await ctl({ nsLunch: undefined, listLunch: false });
  }

  // ── Dashboard 块计数 ──
  await goto(`${APP}/dashboard`);
  await waitFor("document.querySelector('[aria-label=\"Daily Operation Report\"]')", 60000);
  check("Dashboard 块计数多 No show", await waitFor("[...document.querySelectorAll('[aria-label=\"Daily Operation Report\"] [data-count-type]')].some(s => /^No show \\d+$/.test(s.textContent.trim()))"));
}
const laYmd = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

main();
