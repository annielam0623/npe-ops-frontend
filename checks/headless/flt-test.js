// 用 Chrome DevTools 协议驱动 headless Chrome，检查 G474 Filter rules（Settings › Public Mailboxes 第 4 块）。
// 样稿 https://claude.ai/artifact/PeyTL3NysMPuFwD9xHorPM（Annie「Filter rules 动手」）；接口照后端子窗口-20 正式形状。
// 前提：flt-mock（= mt-mock + g422-data 的 ctl.filter）在 8799，next dev 在 3198。只连模拟接口。
const { spawn } = require("child_process");
const path = require("path");
const { SELECT_HELPERS } = require("./select-menu-helper");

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

let ws;
let msgId = 0;
const pending = new Map();
function cdp(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expr) {
  const r = await cdp("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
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

const HELPERS = `
window.$btn = (text, root=document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text) && b.getClientRects().length);
window.$setValue = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
window.$txt = (el) => el ? el.textContent.replace(/\\s+/g, ' ').trim() : '';
`;
const PAGE = `${APP}/settings/public-mailboxes`;
const fb = `document.querySelector('[data-pm-block=filter]')`;
const row = (key) => `document.querySelector('[data-rule-row=${JSON.stringify(key).replace(/'/g, "\\'")}]')`;
const rk = (s, t) => `${s}|${t.toLowerCase()}`;
const HEAD = "bookings@headout.com";
const CONF = "The following reservation has been confirmed";
const dialog = `document.querySelector('[role=dialog]')`;
const $res = `$txt(document.querySelector('[data-pm-result]'))`;
const resColor = `getComputedStyle(document.querySelector('[data-pm-result] span')).color`;
async function open() {
  await goto(PAGE);
  await waitFor(`document.querySelector('[data-pm-block=prefixes]') && document.querySelectorAll('[data-pm-block]').length >= 3`, 60000);
  await sleep(300);
  await evaluate(HELPERS);
}
async function addRule(s, t) {
  await evaluate(`$setValue(${fb}.querySelector('[data-rule-sender]'), ${JSON.stringify(s)}); $setValue(${fb}.querySelector('[data-rule-text]'), ${JSON.stringify(t)}); ${fb}.querySelector('[data-pm-add]').click();`);
  await sleep(150);
}
const errText = `$txt(${fb}.querySelector('[data-rule-error]'))`;
async function since(n, method, p) {
  return (await mockLog()).slice(n).filter((e) => e.method === method && e.path === p);
}
const FR = "/booking-notes/multi/filter-rules";

async function run() {
  await ctl({ multi: false, g422: false, role: "admin", ignored: true, ignored400: false, filter: true, filterReset: true, filter400: false, filterPut500: false, filterPreview500: false, filterGone: 0, filterPreviewDelay: 0 });
  await open();
  check("新接口在：第 4 块是 Filter rules，旧 Ignored senders 不出", await waitFor(`${fb}`) && (await evaluate(`return [...document.querySelectorAll('[data-pm-block] h2')].map(h => h.textContent).join('|');`)) === "Start of address|Public addresses|Not public|Filter rules");
  check("块：8 rules、说明原文", (await evaluate(`return $txt(${fb}.querySelector('[data-pm-count]'));`)) === "8 rules" && (await evaluate(`return $txt(${fb}).includes('Emails that match a rule are dropped when they come in: no Multi Orders card, nothing added to an order. Fill in a sender address, some text, or both.');`)));
  check("表头两列 Sender address / Subject or body contains", (await evaluate(`return [...${fb}.querySelectorAll('thead th')].slice(0,2).map($txt).join('|');`)) === "Sender address|Subject or body contains");
  check("空的一项灰斜体 Any text", await evaluate(`const s = ${row(rk("noreply@rezdy.com", ""))}.children[1].querySelector('span'); return s.textContent === 'Any text' && getComputedStyle(s).fontStyle === 'italic';`));
  check("页头说明换成样稿原句，不出旧那句", (await evaluate(`return $txt(document.querySelector('[data-pm-rules-intro]'));`)) === "Add a filter rule to stop emails coming in, for example a booking platform’s automatic confirmations." && !(await evaluate(`return !!document.querySelector('[data-pm-ignored-intro]');`)));
  check("输入框提示原文", (await evaluate(`return ${fb}.querySelector('[data-rule-sender]').placeholder + '|' + ${fb}.querySelector('[data-rule-text]').placeholder;`)) === "name@example.com (empty = any sender)|Text, e.g. has been confirmed (empty = every email)");

  // 校验
  await addRule("", "");
  check("两项都空 ⇒ 红字 + 两个框红边", (await evaluate(`return ${errText};`)) === "Fill in a sender address, some text, or both." && (await evaluate(`return getComputedStyle(${fb}.querySelector('[data-rule-sender]')).borderTopColor === 'rgb(248, 113, 113)' && getComputedStyle(${fb}.querySelector('[data-rule-text]')).borderTopColor === 'rgb(248, 113, 113)';`)));
  await addRule("headout.com", "has been confirmed");
  check("只填域名 ⇒ Enter a full email address, e.g. bookings@headout.com.", (await evaluate(`return ${errText};`)) === "Enter a full email address, e.g. bookings@headout.com.");
  await addRule("NoReply@Rezdy.com", "  ");
  check("同一条已在表里（不分大小写）⇒ This rule is already on the list.", (await evaluate(`return ${errText};`)) === "This rule is already on the list.");
  await addRule(HEAD, "abc");
  check("一句话太短 ⇒ 后端原文（至少 5）", (await evaluate(`return ${errText};`)) === 'Filter rules: the text "abc" is too short (at least 5 characters).');
  await addRule("", "confirmed");
  check("地址空 + 一句话 < 10 ⇒ 后端原文", (await evaluate(`return ${errText};`)) === 'Filter rules: the text "confirmed" is too short for a rule with no sender (at least 10 characters; it would apply to every sender).');

  // Add
  const n0 = (await mockLog()).length;
  await addRule("  " + HEAD.toUpperCase(), "The following   reservation has been confirmed ");
  check("Add：新行（地址存小写、空白合并）、New 标、灰绿 Add、Save 亮 + Unsaved changes、没发请求", await waitFor(`${row(rk(HEAD, CONF))}?.hasAttribute('data-added')`) && (await evaluate(`const r = ${row(rk(HEAD, CONF))}; return r.textContent.includes('New') && r.textContent.includes('“${CONF}”') && getComputedStyle(${fb}.querySelector('[data-pm-add]')).backgroundColor === 'rgb(107, 142, 116)' && !document.querySelector('[data-pm-save]').disabled && document.body.textContent.includes('Unsaved changes') && $txt(${fb}.querySelector('[data-pm-count]')) === '9 rules';`)) && (await mockLog()).slice(n0).filter((e) => e.path.startsWith(FR) && e.method !== "GET").length === 0);
  check("Add 后输入框清空、红字没了", await evaluate(`return ${fb}.querySelector('[data-rule-sender]').value === '' && !${fb}.querySelector('[data-rule-error]');`));

  // Edit
  await evaluate(`${row(rk("no-reply@ticketure.com", ""))}.querySelector('[data-rule-edit]').click();`);
  check("Edit：那一行变两个输入框 + 灰绿 Done", await waitFor(`${fb}.querySelector('[data-rule-done]')`) && (await evaluate(`const d = ${fb}.querySelector('[data-rule-done]'); return getComputedStyle(d).backgroundColor === 'rgb(107, 142, 116)' && d.closest('tr').querySelectorAll('input').length === 2;`)));
  await evaluate(`const tr = ${fb}.querySelector('[data-rule-done]').closest('tr'); $setValue(tr.querySelectorAll('input')[1], 'abc'); tr.querySelector('[data-rule-done]').click();`);
  check("Edit 同样校验红字", await waitFor(`$txt(${fb}.querySelector('[data-rule-done]')?.closest('tr').querySelector('[data-rule-error]')) === 'Filter rules: the text "abc" is too short (at least 5 characters).'`));
  await evaluate(`const tr = ${fb}.querySelector('[data-rule-done]').closest('tr'); $setValue(tr.querySelectorAll('input')[1], 'Your order has been placed'); tr.querySelector('[data-rule-done]').click();`);
  check("Done：回普通行，标 Edited", await waitFor(`${row(rk("no-reply@ticketure.com", "Your order has been placed"))}?.hasAttribute('data-edited')`) && (await evaluate(`return ${row(rk("no-reply@ticketure.com", "Your order has been placed"))}.textContent.includes('Edited');`)));

  // × / Undo
  const gc = rk("reservations@grandcanyonresort.com", "");
  await evaluate(`${row(gc)}.querySelector('[data-rule-remove]').click();`);
  check("× 划线、出 Undo、计数减 1", await waitFor(`${row(gc)}?.hasAttribute('data-removed')`) && (await evaluate(`return getComputedStyle(${row(gc)}.children[0]).textDecorationLine.includes('line-through') && $txt(${row(gc)}.querySelector('[data-rule-undo]')) === 'Undo' && $txt(${fb}.querySelector('[data-pm-count]')) === '8 rules';`)));
  await evaluate(`${row(gc)}.querySelector('[data-rule-undo]').click();`);
  check("Undo 回来", await waitFor(`!${row(gc)}.hasAttribute('data-removed')`));
  await evaluate(`${row(gc)}.querySelector('[data-rule-remove]').click();`);
  check("离开拦截：有没存的规则改动 ⇒ beforeunload 被拦", await evaluate(`const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented;`));

  // Save ⇒ Checking… ⇒ 弹框 N>0
  await ctl({ filterPreviewDelay: 1200 });
  let n1 = (await mockLog()).length;
  await evaluate(`document.querySelector('[data-pm-save]').click();`);
  check("Save：键上先变 Checking…（灰掉）", await waitFor(`document.querySelector('[data-pm-save]').textContent === 'Checking…' && document.querySelector('[data-pm-save]').disabled`, 3000));
  check("N>0：弹框标题 Delete 7 emails and save the rules?", await waitFor(`${dialog} && $txt(${dialog}.querySelector('h2')) === 'Delete 7 emails and save the rules?'`, 8000));
  await ctl({ filterPreviewDelay: 0 });
  const pv = (await since(n1, "POST", `${FR}/preview`)).pop();
  check("预检 POST 整份规则（8 条：去掉划掉的、加上新的、改过的）", pv && pv.body.rules.length === 8 && pv.body.rules.some((r) => r.sender === HEAD && r.text === CONF) && pv.body.rules.some((r) => r.sender === "no-reply@ticketure.com" && r.text === "Your order has been placed") && !pv.body.rules.some((r) => r.sender === "reservations@grandcanyonresort.com"), JSON.stringify(pv && pv.body));
  check("弹框正文原文", (await evaluate(`return $txt(${dialog}.querySelector('[data-filter-preview] p'));`)) === "7 emails already in the system match your new rules. Saving deletes them for good. Staff replies are never deleted.");
  check("每条规则封数（只列有封数的）", (await evaluate(`return [...${dialog}.querySelectorAll('[data-preview-rule]')].map($txt).join('|');`)) === `${HEAD} + “${CONF.toLowerCase()}” — 7 emails`, await evaluate(`return [...${dialog}.querySelectorAll('[data-preview-rule]')].map($txt).join('|');`));
  check("列 5 封例子（Received / From / Subject / Order，单号空写 —）+ Showing 5 of 7.", (await evaluate(`return ${dialog}.querySelectorAll('[data-preview-email]').length;`)) === 5 && (await evaluate(`return [...${dialog}.querySelectorAll('thead th')].map($txt).join('|');`)) === "Received|From|Subject|Order" && (await evaluate(`return $txt(${dialog}.querySelectorAll('[data-preview-email]')[3].children[3]);`)) === "—" && (await evaluate(`return $txt(${dialog}.querySelector('[data-preview-showing]'));`)) === "Showing 5 of 7." && (await evaluate(`return $txt(${dialog}.querySelector('[data-preview-email]').children[0]);`)) === "Dec 21, 7:14 PM");
  check("红色确认键 Delete 7 emails and save", await evaluate(`const b = $btn('Delete 7 emails and save', ${dialog}); return !!b && getComputedStyle(b).backgroundColor === 'rgb(163, 45, 45)';`));
  // Cancel
  n1 = (await mockLog()).length;
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  check("Cancel：弹框关、什么都不存、改动还在、Save 还亮", await waitFor(`!${dialog}`) && (await since(n1, "PUT", FR)).length === 0 && (await evaluate(`return !!${row(rk(HEAD, CONF))}?.hasAttribute('data-added') && !document.querySelector('[data-pm-save]').disabled && document.querySelector('[data-pm-save]').textContent === 'Save';`)));

  // 删除出错 ⇒ 弹框不关、红字后端原话
  await ctl({ filterPut500: true });
  await evaluate(`document.querySelector('[data-pm-save]').click();`);
  await waitFor(`${dialog} && $btn('Delete 7 emails and save', ${dialog})`, 8000);
  await evaluate(`$btn('Delete 7 emails and save', ${dialog}).click();`);
  check("删信出错：弹框不关、红字 Not saved. + 后端原话", await waitFor(`$txt(${dialog}?.querySelector('[role=alert]')) === 'Not saved. Could not delete the emails. Try again.'`, 8000));
  await ctl({ filterPut500: false, filterGone: 2 });
  n1 = (await mockLog()).length;
  await evaluate(`$btn('Delete 7 emails and save', ${dialog}).click();`);
  check("再按一次成功：弹框关", await waitFor(`!${dialog}`, 8000));
  check("结果绿字 Saved. 5 emails deleted. + skipped 一句", await waitFor(`${$res} === 'Saved. 5 emails deleted. 2 were already gone or no longer match.' && ${resColor} === 'rgb(74, 222, 128)'`, 8000), await evaluate(`return ${$res};`));
  const put = (await since(n1, "PUT", FR)).pop();
  check("PUT 整份规则 + delete_note_ids = 预检的 7 个", put && put.body.rules.length === 8 && Array.isArray(put.body.delete_note_ids) && put.body.delete_note_ids.length === 7, JSON.stringify(put && put.body));
  check("三张名单没改 ⇒ 不 PUT public-mailboxes", (await since(n1, "PUT", "/booking-notes/multi/public-mailboxes")).length === 0);
  check("存完：没有 New / Edited / 划线，8 rules，Save 又灰", await evaluate(`return !${fb}.querySelector('[data-added],[data-edited],[data-removed]') && $txt(${fb}.querySelector('[data-pm-count]')) === '8 rules' && document.querySelector('[data-pm-save]').disabled;`));
  await ctl({ filterGone: 0 });

  // N=0 ⇒ 蓝 Save；不带 delete_note_ids；同时存三张名单
  await evaluate(`${row(rk("noreply@rezdy.com", ""))}.querySelector('[data-rule-remove]').click();`);
  await evaluate(`$setValue(document.querySelector('[data-pm-block=prefixes] input'), 'agency'); document.querySelector('[data-pm-block=prefixes] [data-pm-add]').click();`);
  await sleep(150);
  n1 = (await mockLog()).length;
  await evaluate(`document.querySelector('[data-pm-save]').click();`);
  check("N=0：弹框 Save the rules? + 原文", await waitFor(`${dialog} && $txt(${dialog}.querySelector('h2')) === 'Save the rules?'`, 8000) && (await evaluate(`return $txt(${dialog}).includes('No emails already in the system match your new rules. Nothing will be deleted. New emails are checked from now on.');`)));
  check("N=0：蓝色 Save 键", await evaluate(`const b = [...${dialog}.querySelectorAll('button')].find(x => x.textContent === 'Save'); return !!b && getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)';`));
  check("弹框开着时还没 PUT 名单", (await since(n1, "PUT", "/booking-notes/multi/public-mailboxes")).length === 0);
  await evaluate(`[...${dialog}.querySelectorAll('button')].find(x => x.textContent === 'Save').click();`);
  check("确认后：Saved 绿字", await waitFor(`${$res} === 'Saved' && ${resColor} === 'rgb(74, 222, 128)'`, 8000), await evaluate(`return ${$res};`));
  const put2 = (await since(n1, "PUT", FR)).pop();
  check("N=0 的 PUT 不带 delete_note_ids；名单也 PUT 了一次", put2 && !("delete_note_ids" in put2.body) && put2.body.rules.length === 7 && (await since(n1, "PUT", "/booking-notes/multi/public-mailboxes")).length === 1, JSON.stringify(put2 && put2.body));

  // 400 ⇒ 关弹框、页底红字、改动留着
  await addRule("alerts@zztest.example", "");
  await ctl({ filter400: true });
  await evaluate(`document.querySelector('[data-pm-save]').click();`);
  await waitFor(`${dialog} && [...${dialog}.querySelectorAll('button')].find(x => x.textContent === 'Save')`, 8000);
  await evaluate(`[...${dialog}.querySelectorAll('button')].find(x => x.textContent === 'Save').click();`);
  check("400：弹框关，红字 Filter rules not saved. + 后端原话，改动留着", await waitFor(`!${dialog} && ${$res} === 'Filter rules not saved. Filter rules: rule 1 is not valid.'`, 8000) && (await evaluate(`return getComputedStyle(document.querySelector('[data-pm-result] [role=alert]')).color === 'rgb(248, 113, 113)' && !!${row(rk("alerts@zztest.example", ""))}?.hasAttribute('data-added') && !document.querySelector('[data-pm-save]').disabled;`)), await evaluate(`return ${$res};`));
  await ctl({ filter400: false, filterPreview500: true });
  n1 = (await mockLog()).length;
  await evaluate(`document.querySelector('[data-pm-save]').click();`);
  check("预检失败：不弹框，红字 Could not check existing emails. Nothing was saved. + 原话，不 PUT", await waitFor(`${$res} === 'Could not check existing emails. Nothing was saved. Database is busy. Try again.'`, 8000) && !(await evaluate(`return !!${dialog};`)) && (await since(n1, "PUT", FR)).length === 0 && (await evaluate(`return getComputedStyle(document.querySelector('[data-pm-result] [role=alert]')).color === 'rgb(248, 113, 113)';`)), await evaluate(`return ${$res};`));
  await ctl({ filterPreview500: false });

  // How to use
  check("How to use：深色款、默认收起、标题", await evaluate(`const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Filter rules')); return !!d && !d.open && getComputedStyle(d).backgroundColor === 'rgb(26, 47, 74)' && $txt(d.querySelector('summary')) === '📖 How to use — Filter rules';`));
  const how = await evaluate(`const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Filter rules')); return { items: [...d.querySelectorAll('li')].map(l => l.textContent), warn: $txt(d.querySelector('ol').nextElementSibling) };`);
  const HOW = [
    "Each rule has a sender address, some text, or both. Emails that match a rule are dropped when they come in: no Multi Orders card, nothing added to an order.",
    "Sender address: the full address, e.g. bookings@headout.com (not headout.com). Leave it empty to check emails from every sender.",
    "Text: looked for in the subject and the body of the email. Capital letters and extra spaces don’t matter. Leave it empty to drop every email from that address.",
    "With both filled in, an email must match both. Example: bookings@headout.com + “The following reservation has been confirmed” drops Headout’s automatic confirmations but keeps the emails Headout staff write.",
    "Add, Edit and × only change this page. Press Save to keep the changes.",
    "When you press Save, the page first counts the emails already in the system that match. If there are any, it asks before deleting them. Staff replies are never deleted.",
    "Every change to the rules and every deletion is recorded in the Action Log at the bottom.",
  ];
  check("How to use：7 条原文", JSON.stringify(how.items) === JSON.stringify(HOW), JSON.stringify(how.items));
  check("How to use：警告句原文", how.warn === "⚠️ Deleted emails cannot be brought back. Check the count before you confirm, and avoid short, common text with no sender address: it can drop real guest emails.", how.warn);

  // Action Log
  n1 = (await mockLog()).length;
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')).click();`);
  check("Action Log：页底、展开才拉 filter-rules/action-log、显示新旧记录", await waitFor(`document.querySelector('[data-action-log]') && document.querySelector('[data-action-log]').textContent.includes('added 5, count 8')`, 8000) && (await since(n1, "GET", `${FR}/action-log`)).length >= 1 && (await evaluate(`return document.querySelector('[data-action-log]').textContent.includes('7 emails (ZZFR000');`)));

  // 404 ⇒ 退回旧 Ignored senders
  await ctl({ filter: false });
  await open();
  check("新接口 404：退回旧 Ignored senders 块 + 旧说明句，没有 Filter rules / How to use / Action Log", await waitFor(`document.querySelector('[data-pm-block=ignored]')`, 30000) && (await evaluate(`return !document.querySelector('[data-pm-block=filter]') && !!document.querySelector('[data-pm-ignored-intro]') && !document.querySelector('[data-pm-rules-intro]') && !document.body.textContent.includes('How to use — Filter rules') && ![...document.querySelectorAll('button')].some(b => b.textContent.includes('Action Log'));`)));
  await ctl({ ignored: false });
  await open();
  check("两个都 404：只有三块", await waitFor(`document.querySelectorAll('[data-pm-block]').length === 3`, 30000) && !(await evaluate(`return !!document.querySelector('[data-pm-block=filter],[data-pm-block=ignored]');`)));

  // 手机
  await ctl({ filter: true, filterReset: true, ignored: true });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await open();
  await waitFor(`${fb}`, 30000);
  check("手机：说明收进 i、Add 默认收起（+ Add）、表头藏起", await evaluate(`const b = ${fb}; return !!b.querySelector('[data-phone-info]') && b.querySelector('[data-rule-add-form]').getClientRects().length === 0 && [...b.querySelectorAll('button')].some(x => x.textContent === '+ Add' && x.getClientRects().length) && b.querySelector('thead').getClientRects().length === 0;`));
  check("手机：每条两行（地址 / 那句话），Edit × 在右边", await evaluate(`const r = ${row(rk("noreply@rezdy.com", ""))}; const [a, t, act] = r.children; const ra = a.getBoundingClientRect(), rt = t.getBoundingClientRect(), rc = act.getBoundingClientRect(); return rt.top >= ra.bottom - 1 && rc.left >= ra.right - 1 && Math.abs(ra.left - rt.left) < 2;`));
  await evaluate(`[...${fb}.querySelectorAll('button')].find(x => x.textContent === '+ Add').click();`);
  await sleep(200);
  await addRule(HEAD, CONF);
  check("手机：加到 9 条 ⇒ 先露 8 条 + Show all 9", await waitFor(`$txt(${fb}.querySelector('[data-pm-count]')) === '9 rules'`) && (await evaluate(`return [...${fb}.querySelectorAll('[data-rule-row]')].filter(r => r.getClientRects().length).length === 8 && [...${fb}.querySelectorAll('button')].some(x => x.textContent === 'Show all 9' && x.getClientRects().length);`)));
  check("手机：整页不左右晃", await evaluate(`return document.documentElement.scrollWidth <= window.innerWidth;`));
  await evaluate(`document.querySelector('[data-pm-save]').click();`);
  check("手机：确认框里例子一封一块（表格藏起）", await waitFor(`${dialog} && ${dialog}.querySelector('table').getClientRects().length === 0 && ${dialog}.textContent.includes('ZZFR000')`, 8000) && (await evaluate(`return document.documentElement.scrollWidth <= window.innerWidth;`)));
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await cdp("Emulation.clearDeviceMetricsOverride");

  // 权限：staff 只见 Admin access required
  await ctl({ role: "staff" });
  await goto(PAGE);
  check("staff：只见 Admin access required，不请求 filter-rules", await waitFor(`document.body.textContent.includes('Admin access required')`, 30000) && !(await evaluate(`return !!document.querySelector('[data-pm-block=filter]');`)));
  await ctl({ role: "admin", filterReset: true });
}

async function main() {
  const chrome = spawn(CHROME, [
    "--headless=new",
    "--disable-gpu",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, "chrome-profile-flt")}`,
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
    // 离开名单页时有没存的改动会弹 beforeunload / confirm：headless 里直接答应。
    if (msg.method === "Page.javascriptDialogOpening") {
      ws.send(JSON.stringify({ id: ++msgId, method: "Page.handleJavaScriptDialog", params: { accept: true } }));
      return;
    }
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

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
