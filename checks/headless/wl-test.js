// Content Studio › White Label（Annie 2026-12-20「White Label 全部同意推荐，动手」+ Q6 A「Use NPE」逐格勾；
// preview v3 https://claude.ai/artifact/EJmpehWK7Z8ezSb5vXtJgH ）。mock = wl-mock.js（cs-mock 做上游）。
// 接口 = 后端正式形状（后端子窗口-72 2026-12-21，lib/white-label-api.ts），mock 的校验原话照抄后端。
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { dropChecks } = require("./drop-helper");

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

// 测试用图：1×1 PNG、GIF、超过 1 MB 的 PNG。
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "wl-"));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const F_PNG = path.join(TMP, "zz-logo.png");
const F_GIF = path.join(TMP, "zz-logo.gif");
const F_BIG = path.join(TMP, "zz-big.png");
fs.writeFileSync(F_PNG, PNG);
fs.writeFileSync(F_GIF, Buffer.from("GIF89a"));
fs.writeFileSync(F_BIG, Buffer.concat([PNG, Buffer.alloc(1024 * 1024 + 10)]));

let ws;
let msgId = 0;
const pending = new Map();
let dialogs = 0;
let acceptDialog = true;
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
async function setFile(file) {
  const r = await cdp("Runtime.evaluate", { expression: "document.querySelector('[data-wl-logo-input]')" });
  await cdp("DOM.setFileInputFiles", { files: [file], objectId: r.result.objectId });
  await sleep(250);
}
const HELPERS = `
window.$ = (s, r=document) => r.querySelector(s);
window.$$ = (s, r=document) => [...r.querySelectorAll(s)];
window.$btn = (text, root=document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text));
window.$set = (el, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
window.$f = (k) => $('[data-wl-field="' + k + '"]');
window.$tick = (k) => $('[data-wl-use-npe="' + k + '"]');
window.$sel = () => $('[data-wl-pill][aria-pressed=true]')?.dataset.wlPill;
window.$err = () => $('[data-wl-error]')?.textContent ?? '';
window.$save = () => $('[data-wl-card] [data-save-btn]');
window.$noScroll = () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;
`;
const h = () => evaluate(HELPERS);
const writes = async (since) => (await mockLog()).slice(since).filter((e) => e.method !== "GET");

async function openHome() {
  await goto(`${APP}/settings/content-studio`);
  await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.includes('Special days'))", 60000);
  await h();
}
async function openWl() {
  await openHome();
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('White Label') && b.textContent.includes('Partners')).click();");
  await waitFor("document.querySelector('[data-wl-card]')");
  await h();
}

async function run() {
  // ── 首页卡片：只 Super Admin；接上正式接口后不挂 SOON ──
  await ctl({ reset: true });
  await openHome();
  check(
    "首页：Super Admin 看到第 9 张卡「White Label」，标签 Partners，不再挂 SOON",
    await evaluate("const c = [...document.querySelectorAll('button')].find(b => b.textContent.includes('White Label') && b.textContent.includes('Partners')); return !!c && !/soon/i.test(c.textContent) && c.style.getPropertyValue('--ac') === '#a78bfa';"),
  );
  await ctl({ notSuper: true });
  await openHome();
  await sleep(500);
  check("首页：普通 admin（非 Super Admin）看不到 White Label 卡", await evaluate("return ![...document.querySelectorAll('button')].some(b => b.textContent.includes('White Label'));"));
  await ctl({ notSuper: false });

  // ── 打开：默认第一家合作方 ──
  await openWl();
  check("打开：按钮顺序 NPE (Default) / Gray Line / ZZ Test Partner，默认选 Gray Line", JSON.stringify(await evaluate("return $$('[data-wl-pill]').map(b => b.textContent.trim());")) === '["NPE (Default)","Gray Line","ZZ Test Partner"]' && (await evaluate("return $sel();")) === "2");
  check("+ New partner 灰绿 #6b8e74、白字（不是蓝色）", await evaluate("const b = $('[data-wl-add]'); const cs = getComputedStyle(b); return cs.backgroundColor === 'rgb(107, 142, 116)' && cs.color === 'rgb(255, 255, 255)';"));
  check("Partner label 一格（只在本页用），值 Gray Line；卡片标题 = label", await evaluate("return $f('label').value === 'Gray Line' && $('[data-wl-card] h3').textContent === 'Gray Line';"));
  check(
    "Gray Line：Reply-To 后端是 null ⇒ Use NPE 勾着、灰的只读、显示 NPE 的值；其余自己的值可改",
    await evaluate("const r = $f('reply_to'); return $tick('reply_to').checked && r.disabled && r.value === 'reservations@nationalparkexpress.com' && getComputedStyle(r).backgroundColor === 'rgb(233, 232, 227)' && !$tick('sms_brand').checked && !$f('sms_brand').disabled && $f('sms_brand').value === 'Gray Line';"),
  );
  check("Gray Line 没有自己的 logo ⇒ Logo 的 Use NPE 勾着、框里 NPE logo（灰底）、没有 Upload 键", await evaluate("return $tick('logo').checked && !!$('[data-wl-logo] img') && !$('[data-wl-upload]') && getComputedStyle($('[data-wl-logo]')).backgroundColor === 'rgb(233, 232, 227)';"));
  check("每行一个 Use NPE（7 格文字 + Logo = 8 个，含 Website）", (await evaluate("return $$('[data-wl-use-npe]').length;")) === 8);
  check("状态是普通文字：Gray Line 开关关着 ⇒「Off — guests still see NPE. Test send uses this partner.」灰字", await evaluate("const l = $('[data-wl-live]'); return l.textContent === 'Off — guests still see NPE. Test send uses this partner.' && getComputedStyle(l).color === 'rgb(107, 94, 87)' && l.tagName !== 'BUTTON';"));
  check(
    "Rezdy agents：Canyontours.com · 288810 已挂 ZZ Test Partner ⇒ 灰掉点不了、写「Already used by ZZ Test Partner」；257493 勾着",
    await evaluate("const r = $('[data-wl-agent=\"288810\"]'); return r.querySelector('input').disabled && r.textContent.includes('Already used by ZZ Test Partner') && getComputedStyle(r).color === 'rgb(154, 149, 140)' && $('[data-wl-agent=\"257493\"] input').checked && !$('[data-wl-agent=\"301455\"] input').disabled;"),
  );
  check(
    "右边预览：短信「Gray Line:」黄底（自己的），Reply-To 是 NPE 的值、不标黄",
    await evaluate("const b = $('[data-wl-preview-sms] [data-own]'); const r = $('[data-wl-preview-reply] span'); return b?.textContent === 'Gray Line' && getComputedStyle(b).backgroundColor === 'rgb(255, 251, 204)' && r.textContent === 'reservations@nationalparkexpress.com' && !r.hasAttribute('data-own');"),
  );
  check("没改时 Save 灰的点不了；顶上没有 unsaved", await evaluate("return $save().disabled && !document.body.textContent.includes('unsaved change(s)');"));

  // ── 改了以后：预览跟着变、未保存计数、切合作方要问 ──
  await evaluate("$set($f('sms_brand'), 'GL Test');");
  await sleep(150);
  check("改 SMS opening brand：预览当场变成「GL Test:」，Save 变蓝 #3b82f6，顶上「1 unsaved change(s)」", await evaluate("return $('[data-wl-preview-sms] [data-own]').textContent === 'GL Test' && $save().className.includes('bg-[#3b82f6]') && !$save().disabled && document.body.textContent.includes('1 unsaved change(s)');"));
  await evaluate("$tick('reply_to').click();");
  await sleep(100);
  check("取消 Reply-To 的 Use NPE：格子变可改、预览 Reply-To 变黄（[empty]）", await evaluate("return !$f('reply_to').disabled && $f('reply_to').value === '' && $('[data-wl-preview-reply] [data-own]')?.textContent === '[empty]';"));
  acceptDialog = false;
  let d0 = dialogs;
  await evaluate("$('[data-wl-pill=\"3\"]').click();");
  await sleep(200);
  check("有没存的改动切合作方：弹确认；选「取消」⇒ 留在 Gray Line，改动还在", dialogs === d0 + 1 && (await evaluate("return $sel() === '2' && $f('sms_brand').value === 'GL Test';")));
  d0 = dialogs;
  await evaluate("$btn('← All modules').click();");
  await sleep(200);
  check("有没存的改动点「← All modules」：也要问；取消 ⇒ 还在 White Label", dialogs === d0 + 1 && (await evaluate("return !!$('[data-wl-card]');")));
  acceptDialog = true;
  d0 = dialogs;
  await evaluate("$('[data-wl-pill=\"3\"]').click();");
  await sleep(200);
  check("确认离开 ⇒ 切到 ZZ Test Partner，Gray Line 的改动丢掉", dialogs === d0 + 1 && (await evaluate("return $sel() === '3' && !document.body.textContent.includes('unsaved change(s)');")));
  check("ZZ Test Partner 有自己的 logo ⇒ Logo 的 Use NPE 没勾、有 Upload logo…", await evaluate("return !$tick('logo').checked && !!$('[data-wl-upload]') && !!$('[data-wl-logo] img');"));

  // ── Logo 改回 Use NPE：Save 时删掉自己的 logo ──
  let w = (await mockLog()).length;
  await evaluate("$tick('logo').click();");
  await sleep(100);
  await evaluate("$save().click();");
  await waitFor("document.querySelector('[data-save-ok]')");
  const wl1 = await writes(w);
  check("ZZ：Logo 勾回 Use NPE + Save ⇒ PUT 文字后 DELETE 自己的 logo；绿字 ✓ Saved", wl1.map((e) => `${e.method} ${e.path}`).join(" | ") === "PUT /api/white-label/operators/3 | DELETE /api/white-label/operators/3/logo" && (await evaluate("return getComputedStyle($('[data-save-ok]')).color === 'rgb(30, 107, 67)';")), JSON.stringify(wl1));
  check("PUT 里 Use NPE 的格发 null、自己的发字", wl1[0]?.body?.cs_phone === null && wl1[0]?.body?.sms_brand === "ZZ Test" && wl1[0]?.body?.label === "ZZ Test Partner", JSON.stringify(wl1[0]?.body));

  // ── NPE (Default) ──
  await evaluate("$('[data-wl-pill=\"npe\"]').click();");
  await sleep(200);
  check(
    "NPE：红框 1.5px #dc2626、⚠ Global 标、红色提醒一行、标题「NPE — default operator details」",
    await evaluate("const c = $('[data-wl-card]'); const cs = getComputedStyle(c); return cs.borderTopColor === 'rgb(220, 38, 38)' && parseFloat(cs.borderTopWidth) >= 1 && $('[data-wl-card]').className.includes('border-[1.5px]') && $('[data-wl-global]').textContent.includes('⚠ Global') && $('[data-wl-global-note]').textContent.includes('Edit carefully') && c.querySelector('h3').textContent === 'NPE — default operator details';"),
    await evaluate("const cs = getComputedStyle($('[data-wl-card]')); return cs.borderTopColor + ' ' + cs.borderTopWidth + ' ' + $('[data-wl-card] h3').textContent;"),
  );
  check("NPE：8 格（含 Website；两个 Reply-To：tours / tickets），没有 Use NPE 勾、没有 Partner label，格子淡红框", await evaluate("return $$('[data-wl-field]').length === 8 && $f('website').value === 'www.nationalparkexpress.com' && !!$f('reply_to_tickets') && $$('[data-wl-use-npe]').length === 0 && !$f('label') && getComputedStyle($f('cs_phone')).borderTopColor === 'rgb(252, 165, 165)';"));
  check("NPE：没有 Rezdy agents 列表，写「Not needed for NPE…」", await evaluate("return !!$('[data-wl-npe-agents]') && !$('[data-wl-agent]');"));
  await evaluate("$set($f('cs_phone'), '');");
  w = (await mockLog()).length;
  await evaluate("$save().click();");
  await sleep(300);
  check("NPE 空格子 Save：红字「Nothing was saved: fill in Customer service phone.」，不发请求", (await evaluate("return $err();")) === "Nothing was saved: fill in Customer service phone." && !(await writes(w)).length && (await evaluate("return getComputedStyle($('[data-wl-error] p')).color === 'rgb(220, 38, 38)';")));
  await evaluate("$set($f('cs_phone'), '725-777-1698'); $set($f('website'), '');");
  await sleep(100);
  w = (await mockLog()).length;
  await evaluate("$save().click();");
  await sleep(300);
  check("NPE Website 空着 Save：红字「Nothing was saved: fill in Website.」，不发请求", (await evaluate("return $err();")) === "Nothing was saved: fill in Website." && !(await writes(w)).length, await evaluate("return $err();"));
  await evaluate("$set($f('website'), 'www.nationalparkexpress.com');");
  await sleep(100);

  // ── 新合作方：默认全部 Use NPE、必填 ──
  await evaluate("$('[data-wl-add]').click();");
  await sleep(200);
  check("+ New partner：页面上多一个「New partner」按钮并选中，+ New partner 键藏起来", (await evaluate("return $sel();")) === "new" && (await evaluate("return !$('[data-wl-add]') && $('[data-wl-card] h3').textContent === 'New partner';")));
  check("新合作方：8 个 Use NPE 全勾（含 Website）、7 格灰的显示 NPE 的值；状态「Off — guests still see NPE. Test send uses this partner.」灰字、Live 开关默认关", await evaluate("return $$('[data-wl-use-npe]').every(c => c.checked) && ['operator_name','cs_phone','cs_email','website','sms_brand','email_sender_name','reply_to'].every(k => $f(k).disabled && $f(k).value) && $('[data-wl-live-switch]')?.getAttribute('aria-checked') === 'false' && $('[data-wl-live]').textContent === 'Off — guests still see NPE. Test send uses this partner.' && getComputedStyle($('[data-wl-live]')).color === 'rgb(107, 94, 87)';"));
  check("新合作方还没存也算没存的改动（顶上 unsaved）", await evaluate("return document.body.textContent.includes('unsaved change(s)') && !$save().disabled;"));
  w = (await mockLog()).length;
  await evaluate("$save().click();");
  await sleep(250);
  check("什么都不填就 Save：红字只要 Partner label（其余都 Use NPE）", (await evaluate("return $err();")) === "Nothing was saved: fill in Partner label." && !(await writes(w)).length);
  await evaluate("$tick('cs_phone').click(); $tick('logo').click();");
  await sleep(150);
  await evaluate("$save().click();");
  await sleep(250);
  check(
    "取消电话和 Logo 的 Use NPE 再 Save：红字「Nothing was saved: fill in Partner label, Customer service phone, Logo (upload one, or tick Use NPE).」，不发请求",
    (await evaluate("return $err();")) === "Nothing was saved: fill in Partner label, Customer service phone, Logo (upload one, or tick Use NPE)." && !(await writes(w)).length,
    await evaluate("return $err();"),
  );
  check("Logo 取消勾：框里写「No logo uploaded」，出 Upload logo…", await evaluate("return $('[data-wl-logo]').textContent === 'No logo uploaded' && !!$('[data-wl-upload]');"));
  {
    const w0 = (await mockLog()).length;
    await dropChecks({ evaluate, waitFor, check, sleep }, {
      tag: "wl Logo",
      target: "[data-wl-logo]",
      good: { name: "zz-drop.png", type: "image/png" },
      bad: { name: "zz-drop.gif", type: "image/gif" },
      badText: "The logo must be a PNG or JPG file.",
      single: true,
      after: "document.querySelector('[data-wl-logo-picked]')?.textContent.includes('zz-drop.png') && !document.querySelector('[data-wl-logo-error]')",
      afterName: "红字消失、灰字 New logo picked: zz-drop.png，按 Save 才上传",
      outside: true,
    });
    check("wl Logo 拖放：放下后不发请求（先选后存）", !(await writes(w0)).length);
    check("wl Logo 拖放：提示里有 Or drag the file here.", await evaluate("return document.querySelector('[data-wl-logo]').closest('[data-file-drop]').textContent.includes('Or drag the file here.');"));
  }
  await setFile(F_GIF);
  check("上传 GIF：红字「The logo must be a PNG or JPG file.」", (await evaluate("return $('[data-wl-logo-error]')?.textContent;")) === "The logo must be a PNG or JPG file.");
  await setFile(F_BIG);
  check("上传超过 1 MB 的 PNG：红字「The logo must be 1 MB or smaller.」", (await evaluate("return $('[data-wl-logo-error]')?.textContent;")) === "The logo must be 1 MB or smaller.");
  await setFile(F_PNG);
  check("上传 1×1 PNG：页面上先显示、灰字说按 Save 才上传；预览 logo 黄底", await evaluate("return !$('[data-wl-logo-error]') && !!$('[data-wl-logo] img') && $('[data-wl-logo-picked]').textContent.includes('zz-logo.png') && $('[data-wl-preview-logo]').hasAttribute('data-own');"));
  check("还没 Save 不发任何请求（先选后存）", !(await writes(w)).length);
  await evaluate("$set($f('label'), 'ZZ Test New'); $set($f('cs_phone'), '702-555-0100'); $('[data-wl-agent=\"301455\"] input').click();");
  await sleep(150);
  w = (await mockLog()).length;
  await evaluate("$save().click();");
  await waitFor("document.querySelector('[data-save-ok]')");
  const wl2 = await writes(w);
  check(
    "新合作方 Save：依次 POST operators → POST agents {301455} → POST logo（multipart zz-logo.png）；绿字 ✓ Saved",
    wl2.map((e) => `${e.method} ${e.path}`).join(" | ") === "POST /api/white-label/operators | POST /api/white-label/operators/10/agents | POST /api/white-label/operators/10/logo" && wl2[1]?.body?.reseller_id === "301455" && wl2[2]?.multipart === "zz-logo.png",
    JSON.stringify(wl2),
  );
  check("POST 的字段：label、电话是字，其余 Use NPE 的发 null（Website 也带、发 null）", wl2[0]?.body?.label === "ZZ Test New" && wl2[0]?.body?.cs_phone === "702-555-0100" && wl2[0]?.body?.operator_name === null && wl2[0]?.body?.website === null && "website" in (wl2[0]?.body ?? {}) && wl2[0]?.body?.reply_to_tickets === null, JSON.stringify(wl2[0]?.body));
  check("存好后：按钮叫「ZZ Test New」并选中，状态「Off — …」（新合作方默认关、没发 /live），没有 unsaved", await evaluate("return $('[data-wl-pill][aria-pressed=true]').textContent === 'ZZ Test New' && $('[data-wl-live]').textContent === 'Off — guests still see NPE. Test send uses this partner.' && !document.body.textContent.includes('unsaved change(s)') && !!$('[data-wl-add]');"));

  // ── 存不上：红字 ──
  await evaluate("$('[data-wl-pill=\"2\"]').click();");
  await sleep(200);
  await ctl({ putFail: "Server says no." });
  await evaluate("$set($f('sms_brand'), 'GL Test');");
  await sleep(100);
  await evaluate("$save().click();");
  await waitFor("document.querySelector('[data-wl-error]')");
  check("PUT 400：红字「Nothing was saved: Server says no. Click Save again.」，改动留着", (await evaluate("return $err();")) === "Nothing was saved: Server says no. Click Save again." && (await evaluate("return !$('[data-save-ok]') && document.body.textContent.includes('unsaved change(s)');")));
  await ctl({ putFail: null, attachFail: "Already used by Somebody Else." });
  await evaluate("$('[data-wl-agent=\"296720\"] input').click();");
  await sleep(100);
  await evaluate("$save().click();");
  await waitFor("document.querySelector('[data-wl-error]')");
  const e2 = await evaluate("return $err();");
  check("agent 409：文字存了，红字逐条写哪个 agent 没勾上（后端原话），那个勾留在页面上算没存", e2.includes("The operator details were saved") && e2.includes("Rezdy agent GetYourGuide · 296720 was not ticked: Already used by Somebody Else.") && (await evaluate("return $('[data-wl-agent=\"296720\"] input').checked && document.body.textContent.includes('unsaved change(s)') && $f('sms_brand').value === 'GL Test';")), e2);
  await ctl({ attachFail: null });
  await evaluate("$save().click();");
  await waitFor("document.querySelector('[data-save-ok]')");
  check("再按 Save：只补 agent，绿字 ✓ Saved", await evaluate("return !$('[data-wl-error]') && $('[data-wl-agent=\"296720\"] input').checked && !document.body.textContent.includes('unsaved change(s)');"));

  // ── 存之前前端先拦（原话同后端 _clean_text）──
  await evaluate("$set($f('cs_email'), 'not-an-email');");
  await sleep(100);
  w = (await mockLog()).length;
  await evaluate("$save().click();");
  await sleep(250);
  check(
    "邮箱格式不对：红字「Nothing was saved: Customer service email: this email address does not look right.」，不发请求",
    (await evaluate("return $err();")) === "Nothing was saved: Customer service email: this email address does not look right." && !(await writes(w)).length,
    await evaluate("return $err();"),
  );
  await evaluate("$set($f('sms_brand'), 'Gray <Line>'); $set($f('label'), 'L'.repeat(121));");
  await sleep(100);
  await evaluate("$save().click();");
  await sleep(250);
  check(
    "几处都不对：头一句 + 逐条原话（太长 120、< > \"、邮箱），不发请求",
    (await evaluate("return [...document.querySelectorAll('[data-wl-error] p')].map(p => p.textContent).join(' | ');")) ===
      "Nothing was saved. Fix these, then click Save again: | Partner label is too long (at most 120 characters). | Customer service email: this email address does not look right. | SMS opening brand can't contain < > \" or line breaks." && !(await writes(w)).length,
    await evaluate("return [...document.querySelectorAll('[data-wl-error] p')].map(p => p.textContent).join(' | ');"),
  );
  await evaluate("$tick('cs_email').click(); $set($f('sms_brand'), 'Gray Line'); $set($f('label'), 'Gray Line');");
  await sleep(100);
  check("勾回 Use NPE 的格不查（cs_email 里还是坏字，但发 null）", await evaluate("return $tick('cs_email').checked;"));
  w = (await mockLog()).length;
  await evaluate("$save().click();");
  await waitFor("document.querySelector('[data-save-ok]')");
  const wl3 = await writes(w);
  check("改好再存：PUT 一次，cs_email 发 null，绿字 ✓ Saved", wl3.length === 1 && wl3[0].method === "PUT" && wl3[0].body?.cs_email === null, JSON.stringify(wl3));

  // ── Website（Annie 12-21；后端 ae3aaa12 white_label._WEBSITE_RE：小写 www. / http:// / https:// 开头、不收空格，原句同后端）──
  check(
    "Website 一行紧跟 Customer service email，带 Use NPE；Gray Line 是 null ⇒ 勾着、灰的只读、显示 NPE 的 www.nationalparkexpress.com",
    await evaluate("const all = $$('[data-wl-field]').map(e => e.dataset.wlField); return all.indexOf('website') === all.indexOf('cs_email') + 1 && $tick('website').checked && $f('website').disabled && $f('website').value === 'www.nationalparkexpress.com';"),
    await evaluate("return $$('[data-wl-field]').map(e => e.dataset.wlField).join(',');"),
  );
  check("右边 Preview 页脚：邮箱下面一行网址 = NPE 的值、不标黄", await evaluate("const s = $('[data-wl-preview-website]'); return s?.textContent === 'www.nationalparkexpress.com' && !s.querySelector('[data-own]');"));
  await evaluate("$tick('website').click();");
  await sleep(100);
  check("取消 Website 的 Use NPE：格子变可改、空的、占位 e.g. www.partner.com", await evaluate("return !$f('website').disabled && $f('website').value === '' && $f('website').placeholder === 'e.g. www.partner.com';"));
  w = (await mockLog()).length;
  await evaluate("$save().click();");
  await sleep(250);
  check("Website 空着（没勾 Use NPE）Save：红字「Nothing was saved: fill in Website.」，不发请求", (await evaluate("return $err();")) === "Nothing was saved: fill in Website." && !(await writes(w)).length, await evaluate("return $err();"));
  for (const [val, msg, name] of [
    ["glvegas.com", "Website must start with www. or https:// (for example www.glvegas.com).", "没有 www. / https:// 开头"],
    ["WWW.glvegas.com", "Website must start with www. or https:// (for example www.glvegas.com).", "大写 WWW.（页脚认链接分大小写，同后端）"],
    ["www.gl vegas.com", "Website can't contain spaces, < > \" or line breaks.", "中间有空格"],
    ["www." + "a".repeat(197), "Website is too long (at most 200 characters).", "201 个字"],
  ]) {
    await evaluate(`$set($f('website'), ${JSON.stringify(val)});`);
    await sleep(100);
    w = (await mockLog()).length;
    await evaluate("$save().click();");
    await sleep(250);
    const e = await evaluate("return $err();");
    check(`Website ${name}：红字「Nothing was saved: ${msg}」，不发请求`, e === "Nothing was saved: " + msg && !(await writes(w)).length, e);
  }
  await evaluate("$set($f('website'), 'www.glvegas.com');");
  await sleep(100);
  check("Website 填 www.glvegas.com：Preview 页脚当场变成它、黄底（自己的）", await evaluate("const o = $('[data-wl-preview-website] [data-own]'); return o?.textContent === 'www.glvegas.com' && getComputedStyle(o).backgroundColor === 'rgb(255, 251, 204)';"));
  w = (await mockLog()).length;
  await evaluate("$save().click();");
  await waitFor("document.querySelector('[data-save-ok]')");
  const wl4 = await writes(w);
  check("Website Save：PUT 一次、body.website = www.glvegas.com，绿字 ✓ Saved", wl4.length === 1 && wl4[0].method === "PUT" && wl4[0].body?.website === "www.glvegas.com", JSON.stringify(wl4));
  await evaluate("$tick('website').click();");
  await sleep(100);
  check("勾回 Website 的 Use NPE：格子灰、显示 NPE 的值，Preview 回到 NPE 的（不标黄）", await evaluate("return $f('website').disabled && $f('website').value === 'www.nationalparkexpress.com' && $('[data-wl-preview-website]').textContent === 'www.nationalparkexpress.com' && !$('[data-wl-preview-website] [data-own]');"));
  w = (await mockLog()).length;
  await evaluate("$save().click();");
  await waitFor("document.querySelector('[data-save-ok]')");
  const wl5 = await writes(w);
  check("勾回 Use NPE 再 Save：PUT 里 website 发 null", wl5.length === 1 && wl5[0].body?.website === null && "website" in wl5[0].body, JSON.stringify(wl5));

  // ── 后端 409 原话 ──
  await evaluate("$('[data-wl-add]').click();");
  await sleep(200);
  await evaluate("$set($f('label'), 'gray line');");
  await sleep(100);
  await evaluate("$save().click();");
  await waitFor("document.querySelector('[data-wl-error]')");
  check(
    "新合作方 label 跟别家重名（不分大小写）：后端 409 原话红字「Nothing was saved: A partner with this label already exists. Use a different label. Click Save again.」",
    (await evaluate("return $err();")) === "Nothing was saved: A partner with this label already exists. Use a different label. Click Save again." && (await evaluate("return $sel() === 'new';")),
    await evaluate("return $err();"),
  );
  acceptDialog = true;
  await evaluate("$('[data-wl-pill=\"2\"]').click();");
  await sleep(200);
  // 后端 agent 409 原话（别家已勾）：直接打 mock 核对形状。
  const r409 = await fetch(`${MOCK}/api/white-label/operators/2/agents`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reseller_id: "288810" }) });
  check("mock：agent 已挂别家 ⇒ 409「This agent is already ticked for ZZ Test Partner. Untick it there first.」", r409.status === 409 && (await r409.json()).detail === "This agent is already ticked for ZZ Test Partner. Untick it there first.");
  const rOps = await (await fetch(`${MOCK}/api/white-label/operators`)).json();
  check("mock 形状：NPE 第一个、合作方没自己 logo 时 logo_url null、带 slug / agents", rOps.items[0].is_default && rOps.items[1].logo_url === null && typeof rOps.items[1].slug === "string" && Array.isArray(rOps.items[1].agents));

  // ── Live 开关（Annie 12-22「White Label 开关动手」，样稿 R31j4F4j3Z9iWBbVXudJUs v1797964566-ae37；后端 a521fbd6）──
  {
    const GL_N = (await (await fetch(`${MOCK}/api/white-label/operators`)).json()).items.find((o) => o.id === 2).agents.length;
    const glAgents = `${GL_N} Rezdy agent${GL_N === 1 ? "" : "s"}`;
    const liveW = async (from) => (await writes(from)).filter((e) => e.path.endsWith("/live"));
    check(
      "Live：Gray Line（后端 live=false）卡片标题行右边有 Live 开关、关着（灰 #c7ccd1）；状态灰字「Off — guests still see NPE. Test send uses this partner.」",
      await evaluate("const s = $('[data-wl-live-switch]'); const l = $('[data-wl-live]'); return $sel() === '2' && s?.getAttribute('role') === 'switch' && s.getAttribute('aria-checked') === 'false' && getComputedStyle(s).backgroundColor === 'rgb(199, 204, 209)' && !!s.closest('[data-wl-card] > div:first-child') && l.textContent === 'Off — guests still see NPE. Test send uses this partner.' && getComputedStyle(l).color === 'rgb(107, 94, 87)';"),
      await evaluate("return ($('[data-wl-live-switch]')?.outerHTML ?? 'none') + ' | ' + $('[data-wl-live]').textContent;"),
    );
    w = (await mockLog()).length;
    await evaluate("$('[data-wl-live-switch]').click();");
    await sleep(400); // 开关颜色有 transition
    check(
      `拨开（先选后存）：不发请求；开关变绿 #22c55e；状态绿字「Live — guests of ${glAgents} see this partner.」；Save 变能点、顶上 unsaved`,
      !(await writes(w)).length && (await evaluate(`const s = $('[data-wl-live-switch]'); const l = $('[data-wl-live]'); return s.getAttribute('aria-checked') === 'true' && getComputedStyle(s).backgroundColor === 'rgb(34, 197, 94)' && l.textContent === 'Live — guests of ${glAgents} see this partner.' && getComputedStyle(l).color === 'rgb(30, 107, 67)' && !$save().disabled && document.body.textContent.includes('unsaved change(s)');`)),
      JSON.stringify(await writes(w)) + " " + (await evaluate("const s = $('[data-wl-live-switch]'); return [s.getAttribute('aria-checked'), getComputedStyle(s).backgroundColor, getComputedStyle($('[data-wl-live]')).color, $save().disabled, document.body.textContent.includes('unsaved change(s)')].join(',');")),
    );
    check(
      `Save 旁琥珀字：「Saving turns Gray Line on: within 30 seconds, guests of ${glAgents} see this partner.」`,
      await evaluate(`const n = $('[data-wl-live-note]'); return n?.textContent === 'Saving turns Gray Line on: within 30 seconds, guests of ${glAgents} see this partner.' && getComputedStyle(n).color === 'rgb(146, 64, 14)';`),
      await evaluate("return $('[data-wl-live-note]')?.textContent;"),
    );
    // 离页拦
    acceptDialog = false;
    let dd = dialogs;
    await evaluate("$('[data-wl-pill=\"3\"]').click();");
    await sleep(200);
    check("只拨了开关就切合作方：也弹确认；取消 ⇒ 留在 Gray Line、开关还是开", dialogs === dd + 1 && (await evaluate("return $sel() === '2' && $('[data-wl-live-switch]').getAttribute('aria-checked') === 'true';")));
    acceptDialog = true;
    // Cancel ⇒ Discard
    await evaluate("$btn('Cancel', $('[data-wl-card]')).click();");
    await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Discard')", 3000);
    await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Discard').click();");
    check("Cancel → Discard ⇒ 开关拨回关、琥珀字消失、没有 unsaved", await waitFor("$('[data-wl-live-switch]').getAttribute('aria-checked') === 'false' && !$('[data-wl-live-note]') && !document.body.textContent.includes('unsaved change(s)')", 3000));

    // 开 + 改字：开放在最后一步
    await evaluate("$('[data-wl-live-switch]').click(); $set($f('sms_brand'), 'Gray Line!');");
    await sleep(150);
    w = (await mockLog()).length;
    await evaluate("$save().click();");
    await waitFor("document.querySelector('[data-save-ok]')");
    {
      const ws1 = await writes(w);
      check("开 + 改字 Save：先 PUT 详情，最后 PUT …/live {live: true}；绿字 ✓ Saved", ws1.map((e) => `${e.method} ${e.path}`).join(" | ") === "PUT /api/white-label/operators/2 | PUT /api/white-label/operators/2/live" && ws1[1].body?.live === true, JSON.stringify(ws1));
    }
    check("存好：开关开、状态绿、没有琥珀字、没有 unsaved", await evaluate(`return $('[data-wl-live-switch]').getAttribute('aria-checked') === 'true' && $('[data-wl-live]').textContent === 'Live — guests of ${glAgents} see this partner.' && !$('[data-wl-live-note]') && !document.body.textContent.includes('unsaved change(s)');`));

    // 关 + 改字：关放在第一步
    await evaluate("$('[data-wl-live-switch]').click(); $set($f('sms_brand'), 'Gray Line');");
    await sleep(150);
    check("拨关：琥珀字「Saving turns Gray Line off: within 30 seconds, its guests see NPE again.」", (await evaluate("return $('[data-wl-live-note]')?.textContent;")) === "Saving turns Gray Line off: within 30 seconds, its guests see NPE again.");
    w = (await mockLog()).length;
    await evaluate("$save().click();");
    await waitFor("document.querySelector('[data-save-ok]')");
    {
      const ws2 = await writes(w);
      check("关 + 改字 Save：先 PUT …/live {live: false}，再 PUT 详情", ws2.map((e) => `${e.method} ${e.path}`).join(" | ") === "PUT /api/white-label/operators/2/live | PUT /api/white-label/operators/2" && ws2[0].body?.live === false, JSON.stringify(ws2));
    }

    // 只改字：不碰 /live
    await evaluate("$set($f('sms_brand'), 'Gray Line2');");
    await sleep(100);
    w = (await mockLog()).length;
    await evaluate("$save().click();");
    await waitFor("document.querySelector('[data-save-ok]')");
    check("开关没动只改字：不发 /live", !(await liveW(w)).length && (await writes(w)).length === 1);

    // 开着没勾 agent：琥珀状态字、照样能存
    await evaluate("$set($f('sms_brand'), 'Gray Line'); $$('[data-wl-agent] input').filter(i => i.checked && !i.disabled).forEach(i => i.click()); $('[data-wl-live-switch]').click();");
    await sleep(150);
    check(
      "开着但一个 agent 都没勾：状态琥珀字「Live, but no Rezdy agent ticked — guests still see NPE.」；琥珀提示「Saving turns Gray Line on. No Rezdy agent is ticked yet, so guests still see NPE.」",
      await evaluate("const l = $('[data-wl-live]'); return l.textContent === 'Live, but no Rezdy agent ticked — guests still see NPE.' && getComputedStyle(l).color === 'rgb(146, 64, 14)' && $('[data-wl-live-note]')?.textContent === 'Saving turns Gray Line on. No Rezdy agent is ticked yet, so guests still see NPE.';"),
      await evaluate("return $('[data-wl-live]').textContent + ' | ' + $('[data-wl-live-note]')?.textContent;"),
    );
    w = (await mockLog()).length;
    await evaluate("$save().click();");
    await waitFor("document.querySelector('[data-save-ok]')");
    {
      const ws3 = await writes(w);
      check("没勾 agent 也能存：PUT 详情 → DELETE agents → 最后 PUT …/live true", ws3.at(-1)?.path === "/api/white-label/operators/2/live" && ws3.at(-1)?.body?.live === true && ws3[0].path === "/api/white-label/operators/2" && ws3.some((e) => e.method === "DELETE"), JSON.stringify(ws3.map((e) => `${e.method} ${e.path}`)));
    }

    // 失败：开那步 400 / 403 / 404 ⇒ 红字原文，开关留着算没存
    await evaluate("$('[data-wl-live-switch]').click();");
    await sleep(100);
    await evaluate("$save().click();");
    await waitFor("document.querySelector('[data-save-ok]')");
    for (const [c, detail, name] of [
      [{ notSuper: true }, "Superadmin access required", "403"],
      [{ liveFail: "Live must be true or false." }, "Live must be true or false.", "400"],
      [{ liveGone: true }, "This operator does not exist.", "404"],
    ]) {
      await evaluate("$('[data-wl-live-switch]').click();");
      await sleep(100);
      await ctl(c);
      await evaluate("$save().click();");
      await waitFor("document.querySelector('[data-wl-error]')");
      const e = await evaluate("return [...document.querySelectorAll('[data-wl-error] p')].map(p => p.textContent).join(' | ');");
      check(
        `开那步 ${name}：红字「The operator details were saved, but not everything else was. Click Save again: | The Live switch was not turned on: ${detail}」；开关留着开、算没存`,
        e === `The operator details were saved, but not everything else was. Click Save again: | The Live switch was not turned on: ${detail}` && (await evaluate("return $('[data-wl-live-switch]').getAttribute('aria-checked') === 'true' && document.body.textContent.includes('unsaved change(s)');")),
        e,
      );
      await ctl({ notSuper: false, liveFail: null, liveGone: false });
      await evaluate("$btn('Cancel', $('[data-wl-card]')).click();");
      await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Discard')", 3000);
      await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Discard').click();");
      await waitFor("!document.body.textContent.includes('unsaved change(s)')", 3000);
    }
    // 关那步失败：什么都不存
    await evaluate("$('[data-wl-pill=\"3\"]').click();");
    await sleep(200);
    check("ZZ Test Partner（后端 live=true）：开关开着", (await evaluate("return $('[data-wl-live-switch]').getAttribute('aria-checked');")) === "true");
    await evaluate("$('[data-wl-live-switch]').click(); $set($f('sms_brand'), 'ZZ Test 2');");
    await sleep(100);
    await ctl({ liveFail: "Live must be true or false." });
    w = (await mockLog()).length;
    await evaluate("$save().click();");
    await waitFor("document.querySelector('[data-wl-error]')");
    {
      const ws4 = await writes(w);
      check(
        "关那步 400：红字「Nothing was saved: the Live switch was not turned off: Live must be true or false. Click Save again.」，后面的 PUT 详情不发",
        (await evaluate("return $err();")) === "Nothing was saved: the Live switch was not turned off: Live must be true or false. Click Save again." && ws4.length === 1 && ws4[0].path.endsWith("/live"),
        (await evaluate("return $err();")) + " " + JSON.stringify(ws4),
      );
    }
    await ctl({ liveFail: null, putFail: "Server says no." });
    await evaluate("$save().click();");
    await waitFor("document.querySelector('[data-wl-error]') && $err().includes('Server says no')");
    check(
      "关成了、PUT 详情失败：红字「The Live switch was turned off, but nothing else was saved: Server says no. Click Save again.」；开关算已存（关），改的字还算没存",
      (await evaluate("return $err();")) === "The Live switch was turned off, but nothing else was saved: Server says no. Click Save again." && (await evaluate("return $('[data-wl-live-switch]').getAttribute('aria-checked') === 'false' && !$('[data-wl-live-note]') && document.body.textContent.includes('unsaved change(s)');")),
      await evaluate("return $err();"),
    );
    await ctl({ putFail: null });
    await evaluate("$save().click();");
    await waitFor("document.querySelector('[data-save-ok]')");

    // NPE：不出开关
    await evaluate("$('[data-wl-pill=\"npe\"]').click();");
    await sleep(200);
    check(
      "NPE：没有 Live 开关；状态绿字「In use for every order no live partner claims」；红色提醒写「not ticked under a live partner」",
      await evaluate("return !$('[data-wl-live-switch]') && $('[data-wl-live]').textContent === 'In use for every order no live partner claims' && getComputedStyle($('[data-wl-live]')).color === 'rgb(30, 107, 67)' && $('[data-wl-global-note]').textContent.includes('not ticked under a live partner');"),
    );
    const npe400 = await fetch(`${MOCK}/api/white-label/operators/1/live`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ live: false }) });
    check("mock：NPE PUT …/live ⇒ 400「National Park Express has no switch: it is always live.」", npe400.status === 400 && (await npe400.json()).detail === "National Park Express has no switch: it is always live.");
    await evaluate("$('[data-wl-pill=\"2\"]').click();");
    await sleep(200);
  }

  // ── Action Log ──
  w = (await mockLog()).length;
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')).click();");
  await waitFor("document.querySelector('[data-action-log]')");
  await sleep(500);
  check("Action Log 读 White Label 自己的接口（/api/white-label/action-log）", (await mockLog()).slice(w).some((e) => e.method === "GET" && e.path === "/api/white-label/action-log") && (await evaluate("return $('[data-action-log]').textContent.includes('SMS opening brand');")));
  {
    const HOW = [
      [0, "Pick a partner at the top. NPE is the default for every order no live partner claims, and the source of every Use NPE value."],
      [4, "Each partner has a Live switch, off by default. While it is off, real messages and guest pages stay NPE; only Settings › Test send shows this partner, so you can check it there first. A change takes effect within 30 seconds. Only a Super Admin can turn it on or off."],
      [5, "Click Save. A green ✓ Saved means it is stored. Once the partner is Live (within 30 seconds), from the next send guests of those agents see this partner's details in SMS, emails and guest pages."],
      [6, "To stop a partner, turn its Live switch off and click Save. Its guests get NPE's details again."],
    ];
    const li = await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — White Label')); return d && !d.open ? [...d.querySelectorAll('li')].map(l => l.textContent.replace(/\\s+/g, ' ').trim()) : [];");
    check("How to use — White Label 默认收起，9 条；第 1、5、6、7 条原文（Live）", li.length === 9 && HOW.every(([i, t]) => li[i] === t), JSON.stringify(li));
  }

  // ── 后端 404：照样画出来，Save 不能点 ──
  await ctl({ reset: true, unavailable: true });
  await openWl();
  check("接口 404：照样画出 NPE（示例值），没有报错", await evaluate("return $sel() === 'npe' && $f('operator_name').value === 'National Park Express' && !$('[data-wl-load-error]');"));
  await evaluate("$set($f('sms_brand'), 'NPE2');");
  await sleep(100);
  check("接口 404：改了 Save 也点不了，灰字「Saving works once the server side is ready.」", await evaluate("return $save().disabled && $('[data-wl-offline]').textContent === 'Saving works once the server side is ready.' && getComputedStyle($('[data-wl-offline]')).color === 'rgb(107, 114, 128)';"));
  await evaluate("$('[data-wl-add]').click();");
  await sleep(150);
  check("接口 404：+ New partner 照样能看（Use NPE 全勾、显示示例的 NPE 值）", await evaluate("return $sel() === 'new' && $$('[data-wl-use-npe]').every(c => c.checked) && $f('cs_phone').value === '702-948-4190';"));
  await ctl({ unavailable: false });

  // ── 手机 390 ──
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await ctl({ reset: true });
  await openWl();
  await sleep(300);
  check("手机：说明收进「i」（点开才出），整页不左右晃", await evaluate("const i = $('[data-phone-info]'); return !!i && i.getBoundingClientRect().width > 0 && $noScroll();"));
  check("手机：Live 开关在卡片标题行、看得见，整页不左右晃", await evaluate("const s = $('[data-wl-live-switch]').getBoundingClientRect(); const c = $('[data-wl-card]').getBoundingClientRect(); return s.width > 0 && s.right <= c.right && s.top - c.top < 40 && $noScroll();"));
  check("手机：+ New partner 收进 ⋯", await evaluate("return $('[data-wl-add]').getBoundingClientRect().width === 0 && !!$('[data-phone-more]') && $('[data-phone-more]').getBoundingClientRect().width > 0;"));
  check("手机：每格标签和 Use NPE 一行、格子在下一行（不挤三列）", await evaluate("const lab = $('label[for=wl-cs_phone]').getBoundingClientRect(); const inp = $f('cs_phone').getBoundingClientRect(); const t = $tick('cs_phone').getBoundingClientRect(); return inp.top > lab.bottom - 1 && Math.abs(t.top - lab.top) < 14 && inp.width > 300;"));
  check("手机：Preview 排在卡片下面，How to use — White Label 在 Preview 下面", await evaluate("const card = $('[data-wl-card]').getBoundingClientRect(); const pv = $('[data-wl-preview]').getBoundingClientRect(); const how = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — White Label')).getBoundingClientRect(); return pv.top > card.bottom && how.top > pv.bottom;"));
  await cdp("Emulation.clearDeviceMetricsOverride");
}

async function main() {
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${process.env.CHROME_PROFILE_DIR || path.join(__dirname, "chrome-profile")}`, "--window-size=1600,1000", "about:blank"]);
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
    if (msg.method === "Page.javascriptDialogOpening") {
      dialogs++;
      void cdp("Page.handleJavaScriptDialog", { accept: acceptDialog });
      return;
    }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    }
  };
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("DOM.enable");
  try {
    await run();
  } catch (e) {
    check("suite crashed", false, e.stack);
  } finally {
    ws.close();
    chrome.kill();
    fs.rmSync(TMP, { recursive: true, force: true });
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}
main();
