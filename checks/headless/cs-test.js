// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /tickets-reminder/tracking。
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
const HELPERS = SELECT_HELPERS + `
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
  // 记下页面里的 console.error（检查「不再静默」）。
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "window.__csErrors = []; const e = console.error.bind(console); console.error = (...a) => { window.__csErrors.push(a.map(String).join(' ')); e(...a); };" });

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


// ── Content Studio 检查（拼在 harness-head.js 后面运行） ──
const dialog = "document.querySelector('[role=dialog]')";
async function since(before, filter) {
  return (await mockLog()).slice(before).filter(filter);
}
const H2 = `
window.$card = (label) => [...document.querySelectorAll('section')].find(s => s.getAttribute('aria-label') === label);
window.$open = (title) => [...document.querySelectorAll('button')].find(b => b.textContent.includes(title)).click();
window.$tab = (t) => [...document.querySelectorAll('[role=tab]')].find(b => b.textContent === t).click();
// 受控 <select>：直接改 DOM 的 .value 不会触发 React 的 onChange（和原生 input 不一样），要走原型 setter + 派发 change。
window.$setSelect = (el, optionText) => {
  const opt = [...el.options].find(o => o.textContent === optionText);
  return $sel(el, opt.value);
};
`;
async function h() {
  await helpers();
  await evaluate(H2);
}
async function waitSaves(before, n) {
  for (let i = 0; i < 40; i++) {
    const s = await since(before, (e) => e.path === "/api/template-settings/save" && e.body);
    if (s.length >= n) return s;
    await sleep(150);
  }
  return since(before, (e) => e.path === "/api/template-settings/save" && e.body);
}

async function run() {
  // ── G203 第二批：页面最底的 Action Log（共用读接口 /api/template-settings/action-log）──
  await goto(`${APP}/settings/content-studio`);
  await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.includes('Action Log'))", 60000);
  {
    const alBefore = (await mockLog()).length;
    await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')).click();");
    await waitFor("document.querySelectorAll('[data-action-log] tbody tr').length === 3", 20000);
    const alReqs = (await mockLog()).slice(alBefore).filter((e) => e.path === "/api/template-settings/action-log");
    check("G203 Action Log：页面最底，展开才请求 /api/template-settings/action-log、显示 3 行（12-01 加一条 Driver & Guide pages）", alReqs.length === 1 && (await evaluate("return document.querySelectorAll('[data-action-log] tbody tr').length;")) === 3, JSON.stringify(alReqs));
  }
  // 有没存的改动时离开页面会弹原生确认框：测试里自动点「离开」。
  const origOnMessage = ws.onmessage;
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === "Page.javascriptDialogOpening") {
      void cdp("Page.handleJavaScriptDialog", { accept: true });
      return;
    }
    origOnMessage(ev);
  };
  await goto(`${APP}/settings/content-studio`);
  await waitFor("document.body.textContent.includes('Tour Confirmation') && document.body.textContent.includes('Broadcasting')");
  await h();
  check("首页三个模块和线上生效的警告", await evaluate("return document.body.textContent.includes('Every Save changes the live text right away');"));
  check(
    "Tickets Reminder 卡片：强调色（边框 / 标签）是统一的紫（#6d5bd0），图标是浅灰线条（不是红色表情符号）",
    await evaluate(`const card = [...document.querySelectorAll('button')].find((e) => e.textContent.includes('Tickets Reminder') && e.textContent.includes('Self-Drive')); if (!card) return false; const svg = card.querySelector('svg'); const tag = [...card.querySelectorAll('span')].find((e) => e.textContent === 'Self-Drive'); return card.style.getPropertyValue('--ac') === '#6d5bd0' && getComputedStyle(tag).color === 'rgb(109, 91, 208)' && !!svg && svg.getAttribute('stroke') === '#cbd5e1' && !card.textContent.includes(String.fromCodePoint(0x1F39F));`),
  );

  // ── TC SMS ──
  await evaluate("$open('Tour Confirmation');");
  await sleep(200);
  await evaluate("$tab('SMS');");
  await sleep(200);
  const smsCard = "SMS body — tours WITH lunch";
  check("短信：变量提醒、字数按示例展开、Last edited by", await evaluate(`return $card('${smsCard}').textContent.includes('Do not remove or modify') && /≈ \\d+ \\/ 300 chars \\(with the variables filled in\\)/.test($card('${smsCard}').textContent) && $card('${smsCard}').textContent.includes('Last edited by annie');`));
  check("没改过的显示 Original", await evaluate("return $card('SMS body — tours WITHOUT lunch').textContent.includes('Original');"));
  // 蓝色 Save（Annie 2026-10-30「Content Studio 同意全部推荐。动手」）：没改动灰的、点不了；改了变蓝
  const saveBtn = (card) => `$card(${JSON.stringify(card)}).querySelector('[data-save-btn]')`;
  check("没改动：Save 灰的、点不了", await evaluate(`const b = ${saveBtn(smsCard)}; return !!b && b.disabled && b.textContent === 'Save' && b.className.includes('bg-[#3b82f6]') && b.className.includes('disabled:bg-[#e9e9e6]');`));
  const ta = `$card('${smsCard}').querySelector('textarea')`;
  await evaluate(`${ta}.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); $setValue(${ta}, 'Hi {name}\\nline2 {label} {date}');`);
  await sleep(100);
  check("短信不能换行（换行变空格）", (await evaluate(`return ${ta}.value;`)) === "Hi {name} line2 {label} {date}");
  check("去掉变量会提醒", await evaluate(`return $card('${smsCard}').textContent.includes('Removed variable(s): {url}');`));
  check("预览：短信气泡、变量换成示例", (await evaluate("return document.querySelector('aside').textContent;")).includes("Hi Sarah line2 Grand Canyon South Rim Bus Tour January 10, 2026"));
  check("有未保存的改动：页头提示", await evaluate("return document.body.textContent.includes('1 unsaved change(s)');"));
  await evaluate(`$btn('+ url', $card('${smsCard}')).click();`);
  await sleep(100);
  check("Insert 按钮插入变量", (await evaluate(`return ${ta}.value;`)).includes("{url}"));
  check("有改动：Save 蓝的、能点", await evaluate(`return !${saveBtn(smsCard)}.disabled;`));
  check("Insert、Cancel 不是蓝的", await evaluate(`return ![...$card('${smsCard}').querySelectorAll('button')].some(b => b.textContent !== 'Save' && b.className.includes('3b82f6'));`));
  let before = (await mockLog()).length;
  await evaluate(`$btn('Save', $card('${smsCard}')).click();`);
  let saves = await waitSaves(before, 1);
  check("保存：POST key + value", saves.length === 1 && saves[0].body.key === "tmpl__global__tc_sms_with_lunch" && saves[0].body.value.includes("{url}"), JSON.stringify(saves));
  check("存好：键旁边绿字「✓ Saved · 时间」", await waitFor(`(() => { const o = $card('${smsCard}').querySelector('[data-save-ok]'); return !!o && /^✓ Saved · \\d{1,2}:\\d\\d [AP]M$/.test(o.textContent) && o.className.includes('1e6b43'); })()`));
  check("存好后没改动：Save 回到灰的", await evaluate(`return ${saveBtn(smsCard)}.disabled && ${saveBtn(smsCard)}.textContent === 'Save';`));
  check("改为本人编辑", await evaluate(`return $card('${smsCard}').textContent.includes('Last edited by zztest');`));
  // 短信模板最多 300 个字符（示例展开后）、只能普通字符（Annie 2026-10-15）。{url} 的示例 49 字。
  const smsCounter = (card) => evaluate(`const p = [...$card(${JSON.stringify(card)}).querySelectorAll('p')].find(p => p.textContent.startsWith('≈ ')); return p ? { text: p.textContent.trim(), red: p.className.includes('c0392b') } : null;`);
  const cardErr = (card) => evaluate(`const t = $card(${JSON.stringify(card)}).textContent; return t.includes('before saving') ? t : '';`);
  const trySave = async (card) => {
    const b = (await mockLog()).length;
    await evaluate(`$btn('Save', $card(${JSON.stringify(card)})).click();`);
    await sleep(300);
    return (await since(b, (e) => e.path.endsWith("/save"))).length;
  };
  await evaluate(`$setValue(${ta}, 'x'.repeat(250) + ' {url}');`);
  await sleep(100);
  let sc = await smsCounter(smsCard);
  check("短信模板：正好 300 字（示例展开后）：≈ 300 / 300 chars (with the variables filled in)、不红", sc && sc.text === "≈ 300 / 300 chars (with the variables filled in)" && !sc.red, JSON.stringify(sc));
  await evaluate(`$setValue(${ta}, 'x'.repeat(251) + ' {url}');`);
  await sleep(100);
  sc = await smsCounter(smsCard);
  check("短信模板：301 字：写 over the 300-character limit、变红", sc && sc.text === "≈ 301 / 300 chars (with the variables filled in) - over the 300-character limit" && sc.red, JSON.stringify(sc));
  let saved = await trySave(smsCard);
  let txt = await evaluate(`return $card('${smsCard}').textContent;`);
  check("超长短信不让存：This SMS template is too long (301 / 300 characters once the variables are filled in). Shorten it before saving.",
    txt.includes("This SMS template is too long (301 / 300 characters once the variables are filled in). Shorten it before saving.") && saved === 0, txt.slice(0, 400));
  await evaluate(`$setValue(${ta}, 'x'.repeat(249) + '€ {url}');`);
  await sleep(100);
  sc = await smsCounter(smsCard);
  check("短信模板：扩展字符 € 算 2 个（249 + € + {url} = 301）、变红", sc && sc.text === "≈ 301 / 300 chars (with the variables filled in) - over the 300-character limit" && sc.red, JSON.stringify(sc));
  await evaluate(`$setValue(${ta}, 'Hola {name}, café señor über Ç {url}');`);
  await sleep(100);
  sc = await smsCounter(smsCard);
  check("短信模板：é ñ ü Ç 不算特殊字符、不红", sc && /^≈ \d+ \/ 300 chars \(with the variables filled in\)$/.test(sc.text) && !sc.red, JSON.stringify(sc));
  for (const ch of ["“", "–", "😀", "中", "á", "ç"]) {
    await evaluate(`$setValue(${ta}, ${JSON.stringify(`Hi {name} ${ch} {url}`)});`);
    await sleep(100);
    sc = await smsCounter(smsCard);
    check(`短信模板特殊字符 ${ch}：计数点名、变红`, sc && sc.text.endsWith(` - SMS can't use these characters: ${ch}`) && sc.red, JSON.stringify(sc));
  }
  await evaluate(`$setValue(${ta}, 'Hi {name} “ok” – {url}');`);
  await sleep(100);
  saved = await trySave(smsCard);
  txt = await evaluate(`return $card('${smsCard}').textContent;`);
  check("特殊字符的短信模板不让存：This SMS template has characters SMS can't use: “ ” –. Remove them before saving.",
    txt.includes("This SMS template has characters SMS can't use: “ ” –. Remove them before saving.") && saved === 0, txt.slice(0, 400));
  await evaluate(`$btn('Cancel', $card('${smsCard}')).click();`);
  await waitFor(dialog);
  await evaluate(`$btn('Discard', ${dialog}).click();`);
  await sleep(200);
  check("Cancel：确认后回到上次保存的", (await evaluate(`return ${ta}.value;`)).includes("{url}") && !(await evaluate(`return ${ta}.value;`)).includes("xxxx"));

  // ── Global + 接客顺序 + 保存失败 ──（同旧页面：Global 是第一个标签页，里面一条可展开的红条）
  await evaluate("$tab('Global');");
  await sleep(100);
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('⚠ Global — applies to ALL')).click();");
  await sleep(200);
  const pu = "Pick-up steps — order on the guest page";
  check("接客顺序：存的顺序在前，缺的补在后", (await evaluate(`return [...$card('${pu}').querySelectorAll('.flex-1')].map(e => e.textContent).join('|');`)) === "⏰ Head to your pickup location|📱 Morning of your tour — SMS reminder|✅ Check in when you arrive|🗺️ Not sure where to go?");
  await evaluate(`[...$card('${pu}').querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Move up').click();`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', $card('${pu}')).click();`);
  saves = await waitSaves(before, 1);
  check("接客顺序保存为逗号分隔", saves[0]?.body.value === "sms,location,checkin,notsure", JSON.stringify(saves[0]?.body));
  const thanks = "Thank you page body text (after submit)";
  await evaluate(`$setValue($card('${thanks}').querySelector('textarea'), 'ZZ');`);
  await evaluate(`$btn('Save', $card('${thanks}')).click();`);
  await waitFor(`$card('${thanks}').querySelector('[role=alert]')`);
  check("没种的键：Error 和原因", (await evaluate(`return $card('${thanks}').textContent;`)).includes("Settings key not seeded"));

  // ── G369 7b Guest text / WhatsApp number（Annie Excel 11-20「A」「动手」；后端 92 契约，mock）──
  {
    const WA = "Guest text / WhatsApp number";
    const inp = `$card('${WA}').querySelector('input[data-phone-field]')`;
    const err = `$card('${WA}').querySelector('[data-phone-error]')`;
    check("G369 Tour Confirmation › Global 第一格：单行输入框，种子 725-777-1698，键名 tmpl__global__guest_text_number", await evaluate(`const c = $card('${WA}'); const first = [...c.parentElement.querySelectorAll(':scope > section')][0]; return first === c && ${inp}.value === '725-777-1698' && c.textContent.includes('tmpl__global__guest_text_number') && !c.querySelector('textarea');`));
    check("G369 输入框下面的提示原话", await evaluate(`const c = $card('${WA}'); const h = [...c.querySelectorAll('span')].find(x => x.textContent === 'Guests text or WhatsApp this number for help. Leave empty to hide the help line.'); return !!h && h.getBoundingClientRect().top > ${inp}.getBoundingClientRect().bottom - 1;`));
    check("G369 没改：Save 灰的", await evaluate(`return $btn('Save', $card('${WA}')).disabled;`));
    // 先改后存：改了不发请求
    before = (await mockLog()).length;
    await evaluate(`$setValue(${inp}, '725 777 1699');`);
    await sleep(600);
    check("G369 改了不马上存（没有 save 请求），Save 变蓝能点", (await since(before, (e) => e.path === "/api/template-settings/save")).length === 0 && (await evaluate(`const b = $btn('Save', $card('${WA}')); return !b.disabled && getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)';`)));
    // 400：后端原话红字
    await evaluate(`$setValue(${inp}, '725-777');`);
    before = (await mockLog()).length;
    await evaluate(`$btn('Save', $card('${WA}')).click();`);
    check("G369 位数不对：红字只写后端原话（this isn't a phone number WhatsApp can open…）", await waitFor(`${err}?.textContent === "Guest text / WhatsApp number: this isn't a phone number WhatsApp can open. Check the digits."`) && (await evaluate(`return getComputedStyle(${err}).color === 'rgb(220, 38, 38)' || getComputedStyle(${err}).color.startsWith('rgb(252, 165, 165');`)), await evaluate(`return ${err}?.textContent + ' / ' + getComputedStyle(${err}).color;`));
    await evaluate(`$setValue(${inp}, '725-777-ABCD');`);
    check("G369 有字母：前端先挡，红字 use digits only（同后端原话），不发请求", await waitFor("true") && (await evaluate(`$btn('Save', $card('${WA}')).click(); await new Promise(r => setTimeout(r, 300)); return ${err}?.textContent === 'Guest text / WhatsApp number: use digits only, like 725-777-1698.';`)) && (await since(before, (e) => e.path === "/api/template-settings/save" && e.body?.value === "725-777-ABCD")).length === 0);
    // 存空：允许（= 隐藏那句话）
    await evaluate(`$setValue(${inp}, '');`);
    before = (await mockLog()).length;
    await evaluate(`$btn('Save', $card('${WA}')).click();`);
    saves = await waitSaves(before, 1);
    check("G369 存空可以：POST save {key, value \"\"}，绿字 ✓ Saved，红字消失", saves[0]?.body.key === "tmpl__global__guest_text_number" && saves[0]?.body.value === "" && (await waitFor(`!!$card('${WA}').querySelector('[data-save-ok]') && !${err}`)), JSON.stringify(saves[0]?.body));
    await evaluate(`$setValue(${inp}, ' 725-777-1698 ');`);
    before = (await mockLog()).length;
    await evaluate(`$btn('Save', $card('${WA}')).click();`);
    saves = await waitSaves(before, 1);
    check("G369 存回 725-777-1698（前后空格去掉）", saves[0]?.body.value === "725-777-1698" && (await waitFor(`${inp}.value === '725-777-1698' && !!$card('${WA}').querySelector('[data-save-ok]')`)), JSON.stringify(saves[0]?.body));
    check("G369 How to use 那句", await evaluate("return document.body.textContent.includes('Tour Confirmation → Global → Guest text / WhatsApp number: the number guests text or WhatsApp for help. It appears in the morning pickup SMS, the morning email footer and the guest Bus Tracker. Leave it empty to hide that line. Click Save on the card.');"));
  }

  // ── TIX：每行一条 + 准备步骤 + 真实预览 ──
  await evaluate("[...document.querySelectorAll('main button')].find(b => b.textContent.startsWith('← All modules')).click();");
  await sleep(200);
  await evaluate("$open('Tickets Reminder');");
  await sleep(200);
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('⚠ Global — applies to ALL')).click();");
  await sleep(200);
  const kb = "Know Before You Go — General Reminder (one item per line; 3–4 lines recommended)";
  check("每行一条：读出两行", (await evaluate(`return [...$card('${kb}').querySelectorAll('input')].map(i => i.value).join('|');`)) === "Bring ID|Arrive early");
  await evaluate(`$btn('+ Add line', $card('${kb}')).click();`);
  await sleep(100);
  await evaluate(`$setValue([...$card('${kb}').querySelectorAll('input')][2], 'ZZ new line');`);
  await evaluate(`[...$card('${kb}').querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Remove line').click();`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', $card('${kb}')).click();`);
  saves = await waitSaves(before, 1);
  check("每行一条：删一行加一行，换行拼接", saves[0]?.body.value === "Arrive early\nZZ new line", JSON.stringify(saves[0]?.body));
  await evaluate("$tab('Guest Page');");
  await waitFor("$card('Prepare for Your Tour')");
  check("Guest Page 有 Check-in minutes before tour time（不是客人文案，写明 50 的例子）", await evaluate("const c = $card('Check-in minutes before tour time'); return !!c && c.textContent.includes('Not shown to guests') && c.textContent.includes('50 means a 9:40 AM tour checks in at 8:50 AM');"));
  check("How to use 说明 Check-in minutes 不是客人文案", await evaluate("return document.body.textContent.includes('Check-in minutes before tour time (Tickets, Guest Page tab) is not guest text.');"));
  check("门票团接口 403（开关没放给我）：照旧 15 个团，没有 + New tour / ✎ Edit tour", await evaluate("const b = [...document.querySelectorAll('[aria-label=Tour] button')]; return b.length === 15 && b[0].textContent === 'U-Antelope (Tsosie)' && !$btn('+ New tour') && !$btn('✎ Edit tour');"));
  check("准备步骤：有内容的第 2 步也显示（没标签）", (await evaluate("return [...$card('Prepare for Your Tour').querySelectorAll('input')].map(i => i.value).join('|');")).includes("https://keep-me"));
  await waitFor("document.querySelector('iframe[title=\"Prepare preview\"]')", 10000);
  check("真实预览（后端渲染）", (await evaluate("return document.querySelector('iframe[title=\"Prepare preview\"]').srcdoc;")).includes("Buy permit"));
  await evaluate("$btn('+ Add step', $card('Prepare for Your Tour')).click();");
  await sleep(100);
  check("+ Add step 能加出第 3 步（旧页面有时没反应）", (await evaluate("return $card('Prepare for Your Tour').textContent.includes('Step 3');")));
  await evaluate("$setValue($card('Prepare for Your Tour').querySelector('[aria-label=\"Step 1 label\"]'), 'ZZ permit');");
  before = (await mockLog()).length;
  await evaluate("$btn('Save', $card('Prepare for Your Tour')).click();");
  saves = await waitSaves(before, 1);
  await sleep(500);
  const all = await since(before, (e) => e.path.endsWith("/save"));
  check("准备步骤只存改了的键，没标签的第 2 步不被清空", all.length === 1 && all[0].body.key === "tmpl__tix__upper_antelope_tsosie__prep_1_label", JSON.stringify(all.map((e) => e.body)));

  // ── 群发模板 ──
  await evaluate("[...document.querySelectorAll('main button')].find(b => b.textContent.startsWith('← All modules')).click();");
  await sleep(200);
  await evaluate("$open('Broadcasting');");
  await waitFor("$card('Tour template 5')");
  check("显示到最后一个有内容的槽位（5 号）", !(await evaluate("return !!$card('Tour template 6');")));
  check("内置的有 🔒、5 号能删", (await evaluate("return $card('Tour template 1').textContent.includes('🔒') && !!$card('Tour template 5').querySelector('[aria-label=\"Delete template\"]');")));
  await evaluate("$btn('+ Add template').click();");
  await sleep(100);
  check("+ Add template 多出 6 号", await evaluate("return !!$card('Tour template 6');"));
  await evaluate("$setValue($card('Tour template 1').querySelector('[aria-label=\"Template 1 name\"]'), '');");
  before = (await mockLog()).length;
  await evaluate("$btn('Save', $card('Tour template 1')).click();");
  await sleep(300);
  check("内置模板名字不能清空", (await evaluate("return $card('Tour template 1').textContent;")).includes("Built-in templates must keep a name") && (await since(before, (e) => e.path.endsWith("/save"))).length === 0);
  await evaluate("$setValue($card('Tour template 6').querySelector('[aria-label=\"Template 6 SMS text\"]'), 'body only');");
  await evaluate("$btn('Save', $card('Tour template 6')).click();");
  await sleep(300);
  check("有正文没名字不让存", (await evaluate("return $card('Tour template 6').textContent;")).includes("Give this template a name"));
  before = (await mockLog()).length;
  await evaluate("$card('Tour template 5').querySelector('[aria-label=\"Delete template\"]').click();");
  await waitFor(dialog);
  await evaluate(`$btn('Delete', ${dialog}).click();`);
  saves = await waitSaves(before, 2);
  check("删除 5 号：标题、SMS 正文、Email 正文都存成空（12-10 群发分开写）", saves.length === 3 && saves.every((x) => x.body.value === "") && saves.map((x) => x.body.key).join(",") === "tmpl__bcast__tour__t5__title,tmpl__bcast__tour__t5__body,tmpl__bcast__tour__t5__email_body", JSON.stringify(saves.map((x) => x.body)));
  check("签名卡：SMS 和 Email 两段都加（12-10）", await evaluate("return !!$card('✍ Signature') && $card('✍ Signature').textContent.includes('Added under the SMS text and under the Email text of every Tour broadcast.');"), await evaluate("return $card('✍ Signature')?.textContent.slice(0, 200);"));


  // 群发模板：最多 300 字（示例展开后）、只能普通字符；已存的有特殊字符照常显示，只在存的时候拦（Annie 2026-10-15）
  const t3 = "Tour template 3";
  sc = await smsCounter(t3);
  check("已存的模板有特殊字符：照常显示原文、计数点名变红、还没报错", (await evaluate(`return $card('${t3}').querySelector('[aria-label="Template 3 SMS text"]').value;`)) === "Hi {first_name} – “3”" &&
    sc && sc.text.endsWith(" - SMS can't use these characters: – “ ”") && sc.red && !(await cardErr(t3)), JSON.stringify(sc));
  await evaluate(`$setValue($card('${t3}').querySelector('[aria-label="Template 3 name"]'), 'ZZ Test renamed');`);
  saved = await trySave(t3);
  txt = await cardErr(t3);
  check("只改名字也拦：This broadcast template has characters SMS can't use: – “ ”. Remove them before saving.", txt.includes("This broadcast template has characters SMS can't use: – “ ”. Remove them before saving.") && saved === 0, txt);
  const t3body = `$card('${t3}').querySelector('[aria-label="Template 3 SMS text"]')`;
  // {first_name} 示例 Sarah（5）："Hi Sarah " 9 + 291 = 300
  await evaluate(`$setValue(${t3body}, 'Hi {first_name} ' + 'x'.repeat(291));`);
  await sleep(100);
  sc = await smsCounter(t3);
  check("群发模板：300 字不红", sc && sc.text === "≈ 300 / 300 chars (with the variables filled in)" && !sc.red, JSON.stringify(sc));
  await evaluate(`$setValue(${t3body}, 'Hi {first_name} ' + 'x'.repeat(292));`);
  await sleep(100);
  sc = await smsCounter(t3);
  check("群发模板：301 字 over the 300-character limit、变红", sc && sc.text === "≈ 301 / 300 chars (with the variables filled in) - over the 300-character limit" && sc.red, JSON.stringify(sc));
  saved = await trySave(t3);
  txt = await cardErr(t3);
  check("群发模板超长不让存：This broadcast template is too long (301 / 300 characters once the variables are filled in). Shorten it before saving.", txt.includes("This broadcast template is too long (301 / 300 characters once the variables are filled in). Shorten it before saving.") && saved === 0, txt);
  await evaluate(`$setValue(${t3body}, 'Hi {first_name}, café señor - "3"');`);
  await sleep(100);
  sc = await smsCounter(t3);
  saved = await trySave(t3);
  await sleep(300);
  const t3saved = (await mockLog()).filter((e) => e.path === "/api/template-settings/save" && e.body?.key === "tmpl__bcast__tour__t3__body").at(-1)?.body.value;
  check("群发模板改成普通字符：不红、能存", sc && !sc.red && saved >= 1 && t3saved === 'Hi {first_name}, café señor - "3"' && !(await cardErr(t3)), JSON.stringify({ sc, saved, t3saved }));

  // ── G489 邮件用全名、短信用名 ──
  {
    const ins = (which) => evaluate(`const t = $card('${t3}').querySelector('[data-bc-${which}]'); let b = t.nextElementSibling; while (!b.querySelector('[data-insert]')) b = b.nextElementSibling; return [...b.querySelectorAll('[data-insert]')].map((x) => x.dataset.insert).join(); `);
    const aside = () => evaluate("return document.querySelector('aside').textContent;");
    check("群发模板 Insert：SMS 是 first_name，Email 是 full_name", (await ins("sms")) === "{first_name},{tour_date},{confirm_link}" && (await ins("email")) === "{full_name},{tour_date},{confirm_link}", `${await ins("sms")} | ${await ins("email")}`);
    const mail = `$card('${t3}').querySelector('[data-bc-email]')`;
    await evaluate(`${mail}.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); $setValue(${mail}, 'Dear {full_name}, or {first_name}'); return 1;`);
    await sleep(200);
    check("Email 预览：{full_name} 有姓；以前写的 {first_name} 照旧是名、不报错", (await aside()).includes("Dear Sarah Johnson, or Sarah") && !(await cardErr(t3)), `${await cardErr(t3)} | ${(await aside()).slice(0, 300)}`);
    const n = (await mockLog()).length;
    await evaluate(`$setValue($card('${t3}').querySelector('[data-bc-sms]'), 'Hi {full_name}'); return 1;`);
    await sleep(100);
    await evaluate(`$btn('Save', $card('${t3}')).click(); return 1;`);
    await sleep(300);
    const c = await evaluate(`return $card('${t3}').textContent;`);
    check("短信写 {full_name}：写后端那句、存不了", c.split("{full_name} only works in the email text. Use {first_name} in the SMS text.").length >= 3 && (await since(n, (e) => e.path.endsWith("/save"))).length === 0, c.slice(0, 600));
    await evaluate(`$btn('Cancel', $card('${t3}')).click(); return 1;`);
    await sleep(150);
  }

  // ── G489 签名也接在短信后面：写 {full_name} 不让存，红字只写后端原话 ──
  {
    const SIG = "✍ Signature";
    const FN = "{full_name} only works in the email text. Use {first_name} in the SMS text.";
    const sigTa = `$card('${SIG}').querySelector('textarea')`;
    const alertOf = () => evaluate(`const a = $card('${SIG}').querySelector('[role=alert]'); return a ? { t: a.textContent, c: getComputedStyle(a).color } : null;`);
    const before = await evaluate(`return ${sigTa}.value;`);
    let n = (await mockLog()).length;
    await evaluate(`$setValue(${sigTa}, 'Thanks, {full_name}'); return 1;`);
    await sleep(100);
    await evaluate(`$btn('Save', $card('${SIG}')).click(); return 1;`);
    await sleep(300);
    let a = await alertOf();
    check("签名写 {full_name}：按 Save 红字只写后端原话、不发请求", !!a && a.t === FN && a.c === "rgb(220, 38, 38)" && (await since(n, (e) => e.path.endsWith("/save"))).length === 0, JSON.stringify(a));
    // 页面没挡住、后端回 400 的那条路（mock ctl.bcSigSaveFail）：红字同样只写原话
    await ctl({ bcSigSaveFail: true });
    n = (await mockLog()).length;
    await evaluate(`$setValue(${sigTa}, 'Thanks, NPE team'); return 1;`);
    await sleep(100);
    await evaluate(`$btn('Save', $card('${SIG}')).click(); return 1;`);
    await sleep(600);
    a = await alertOf();
    check("签名存时后端回 400（{full_name} 那句）：红字原话，不加 Nothing was saved / Click Save again", !!a && a.t === FN && a.c === "rgb(220, 38, 38)" && (await since(n, (e) => e.path.endsWith("/save"))).length === 1 && !(await evaluate(`return $card('${SIG}').querySelector('[data-save-ok]');`)), JSON.stringify(a));
    await ctl({ bcSigSaveFail: false });
    await evaluate(`$setValue(${sigTa}, ${JSON.stringify(before)}); return 1;`);
    await sleep(150);
  }

  // ── G228 Team Messages（Annie 2026-10-30「23 全按推荐 动手」、置顶 24「要」；后端 4e 设计，mock）──
  {
    const P = "tmpl__global__";
    const card = (id) => `document.querySelector('[data-team-card="${id}"]')`;
    const ta = (id) => `${card(id)}.querySelector('textarea')`;
    const issues = (id) => evaluate(`return ${card(id)}.querySelector('[data-team-issues]')?.textContent ?? '';`);
    const saveBtn = (id) => `${card(id)}.querySelector('[data-save-btn]')`;
    const setText = (id, v) => evaluate(`$setValue(${ta(id)}, ${JSON.stringify(v)}); return 1;`);
    const clickSave = (id) => evaluate(`${saveBtn(id)}.click(); return 1;`);
    const saves = async (before) => since(before, (e) => e.path === "/api/template-settings/save" && e.body);

    await goto(`${APP}/settings/content-studio`);
    await waitFor("document.body.textContent.includes('Team Messages')", 60000);
    await h();
    // 12-01（Annie 11-26 Q1 B / Q4 A）：司机 / 导游短信、快捷回复搬到新卡 Driver & Guide；Team Messages 只留餐厅和排班邮件。
    const homeCards = await evaluate("return [...document.querySelectorAll('button')].filter(b => b.textContent.includes('→')).map(b => b.textContent);");
    check(
      "首页 Team Messages 卡（🧑‍✈️、SMS / Email）说明改成只管餐厅和排班邮件",
      await evaluate("const b = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Team Messages')); return !!b && b.textContent.includes('🧑‍✈️') && b.textContent.includes('SMS / Email') && b.textContent.includes('Manage the texts we send to restaurants and the schedule emails.');"),
    );
    check(
      "首页第 7 张卡 Driver & Guide（📱、SMS / Phone pages、preview v3 原文），排在 Team Messages 后面；G430 第 8 张 Special days 排在它后面",
      homeCards.length >= 8 && homeCards.at(-2).includes("Driver & Guide") && homeCards.at(-2).includes("📱") && homeCards.at(-2).includes("SMS / Phone pages") && homeCards.at(-2).includes("Manage what drivers and guides get from Dispatch: the text with their link, what their phone page shows, and the drivers' quick replies to guests.") && homeCards.at(-3).includes("Team Messages") && homeCards.at(-1).includes("Special days"),
      JSON.stringify(homeCards),
    );
    /** 回模块网格、打开某张卡的某个标签。 */
    const goModule = async (title, tab) => {
      await evaluate("const b = [...document.querySelectorAll('button')].find(b => b.textContent.includes('All modules')); if (b) b.click(); return 1;");
      await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.includes(${JSON.stringify(title)}) && b.textContent.includes('→'))`);
      await evaluate(`$open(${JSON.stringify(title)}); return 1;`);
      await waitFor("document.querySelector('[role=tab]')");
      if (tab) await evaluate(`$tab(${JSON.stringify(tab)}); return 1;`);
      await sleep(250);
    };
    await evaluate("$open('Team Messages');");
    await waitFor(`!!${card("rest_title")}`);
    check("Team Messages 两个标签页：Restaurant / Schedule Email", JSON.stringify(await evaluate("return [...document.querySelectorAll('[role=tab]')].map(t => t.textContent);")) === JSON.stringify(["Restaurant", "Schedule Email"]));

    // 键都列出来（Driver & Guide › Texts + Team Messages 两个标签页加起来），每张卡写键名、种子原文
    const ids = [];
    await goModule("Driver & Guide");
    check("Driver & Guide 三个标签页：Texts / Phone Pages / Quick Replies（Q4 A），先开 Texts", JSON.stringify(await evaluate("return [...document.querySelectorAll('[role=tab]')].map(t => t.textContent + (t.getAttribute('aria-selected') === 'true' ? '*' : ''));")) === JSON.stringify(["Texts*", "Phone Pages", "Quick Replies"]));
    ids.push(...(await evaluate("return [...document.querySelectorAll('[data-team-card]')].map(c => c.dataset.teamCard + '|' + c.textContent.includes('tmpl__global__' + c.dataset.teamCard));")));
    await goModule("Team Messages");
    for (const t of ["Restaurant", "Schedule Email"]) {
      await evaluate(`$tab(${JSON.stringify(t)}); return 1;`);
      await sleep(250);
      ids.push(...(await evaluate("return [...document.querySelectorAll('[data-team-card]')].map(c => c.dataset.teamCard + '|' + c.textContent.includes('tmpl__global__' + c.dataset.teamCard));")));
    }
    const WANT = ["field_driver_sms", "field_guide_sms", "rest_title", "rest_total_label", "rest_changed_label", "rest_questions", "rest_email_subject", "sched_greeting", "sched_week_subject", "sched_week_intro", "sched_week_empty", "sched_week_link_text", "sched_changed_subject", "sched_edited_subject", "sched_changed_intro", "sched_edited_intro", "sched_changed_footer", "sched_pdf_attached_note", "sched_confirm_changes_subject", "sched_confirm_changes_intro", "sched_confirm_changes_ask", "sched_confirm_link_text", "sched_weekly_confirm_subject", "sched_weekly_confirm_intro", "sched_period_subject", "sched_period_intro", "sched_period_link_text"];
    check("列出 27 个键（含周三确认两个、PDF 附件那句、11-08 Period 三个），每张卡写键名 tmpl__global__…", ids.length === 27 && JSON.stringify(ids.map((x) => x.split("|")[0])) === JSON.stringify(WANT) && ids.every((x) => x.endsWith("|true")), JSON.stringify(ids));
    check(
      "Schedule Email 分七组（11-08 加 Share several weeks (Period)），Publish again 那组写 Notice 标题不在这里改（第 3 题 A）；预览里 {week} 是 Sun, Nov 1",
      await evaluate("const g = [...document.querySelectorAll('[data-team-group]')].map(s => s.dataset.teamGroup); const p = document.querySelector('[data-team-preview=week]'); return g.length === 7 && g[5] === 'Wednesday: confirm the week' && g[6] === 'Share several weeks (Period)' && document.querySelector('[data-team-group=\"Publish again (changes)\"]').textContent.includes('The Dashboard Notice keeps its own title') && !!p && p.textContent.includes('Subject: Your schedule — week of Sun, Nov 1') && p.textContent.includes('Hi Maria,');"),
    );

    check("Period 邮件预览：Subject 写 Your schedule — Sun, Nov 8 to Sat, Dec 5，Intro 带 4 weeks，链接字 Confirm my schedule", await evaluate("const p = document.querySelector('[data-team-preview=period]'); return !!p && p.textContent.includes('Subject: Your schedule — Sun, Nov 8 to Sat, Dec 5') && p.textContent.includes('next 4 weeks (Sun, Nov 8 – Sat, Dec 5)') && p.textContent.includes('Confirm my schedule');"), await evaluate("return document.querySelector('[data-team-preview=period]')?.textContent;"));

    // 第 24 个键：PDF 附件那句（首次发布、Publish again 邮件最后，在 Open my schedule 链接后面）；只允许 {week}
    {
      const pdf = await evaluate("const c = document.querySelector('[data-team-card=sched_pdf_attached_note]'); const w = document.querySelector('[data-team-preview=week]').innerText.trim().split('\\n').filter(Boolean); const ch = document.querySelector('[data-team-preview=changed]').innerText.trim().split('\\n').filter(Boolean); return { card: !!c && c.textContent.includes('PDF attachment note') && c.textContent.includes('not sent until the PDF goes live') && c.querySelector('textarea').value === 'The full team schedule is attached.', weekLast: w[w.length - 2], weekLink: w[w.length - 3], changedLast: ch[ch.length - 1] };");
      check("PDF 附件那句：一张卡（写明 PDF 上线前不会发出去），预览里排在 Open my schedule 后面、Publish again 邮件最后", pdf.card && pdf.weekLink === "Open my schedule" && pdf.weekLast === "The full team schedule is attached." && pdf.changedLast === "The full team schedule is attached.", JSON.stringify(pdf));
      const r = await fetch(`${MOCK}/api/template-settings/save`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "tmpl__global__sched_pdf_attached_note", value: "Hi {name}, attached." }) });
      const r2 = await fetch(`${MOCK}/api/template-settings/save`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "tmpl__global__sched_pdf_attached_note", value: "" }) });
      check("PDF 附件那句：只允许 {week}（{name} 回 400），留空能存", r.status === 400 && (await r.json()).detail === "Unknown placeholder {name}. You can use: {week}." && r2.status === 200);
      await fetch(`${MOCK}/api/template-settings/save`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "tmpl__global__sched_pdf_attached_note", value: "The full team schedule is attached." }) });
    }

    // 司机 / 导游短信：字数按真实链接量；导游写还剩几个字给 staff 的那句（Driver & Guide › Texts，原样搬过来）
    await goModule("Driver & Guide", "Texts");
    await waitFor(`!!${card("field_driver_sms")}`);
    check(
      "司机短信：种子原文、字数 ≈ 139 / 160（日期 + 95 字的链接）；导游：还剩 42 个字给 staff 的那句",
      await evaluate(`return ${ta("field_driver_sms")}.value === 'NPE: Manifest for {date}, tap to open: {link}' && ${card("field_driver_sms")}.querySelector('[data-team-sms-len]').textContent.startsWith('≈ 139 / 160') && ${card("field_guide_sms")}.querySelector('[data-team-note-left]').textContent === 'Characters left for the staff note: 42';`),
      await evaluate(`return ${card("field_driver_sms")}.querySelector('[data-team-sms-len]')?.textContent + ' | ' + ${card("field_guide_sms")}.querySelector('[data-team-note-left]')?.textContent;`),
    );

    // 改了存：只存这一张卡，蓝色 Save 旁边绿字「✓ Saved · 时间」（Content Studio 蓝色 Save，8437c0b），右边预览跟着变
    let before = (await mockLog()).length;
    await setText("field_driver_sms", "NPE: Your manifest {date}: {link}");
    check("改了：预览马上变（没存也看得到）", await waitFor("(document.querySelector('[data-team-preview=driver]')?.textContent || '').includes('NPE: Your manifest Sat, Oct 31: https://')"));
    await clickSave("field_driver_sms");
    const s1 = await waitSaves(before, 1);
    check("Save：只存这一张卡 POST {key, value}，键旁边绿字 ✓ Saved · 时间、Save 回到灰的", s1.length === 1 && s1[0].body.key === P + "field_driver_sms" && s1[0].body.value === "NPE: Your manifest {date}: {link}" && (await waitFor(`/^✓ Saved · \\d{1,2}:\\d\\d [AP]M$/.test(${card("field_driver_sms")}.querySelector('[data-save-ok]')?.textContent ?? '') && ${saveBtn("field_driver_sms")}.disabled`)), JSON.stringify(s1.map((e) => e.body)));

    // 页面先挡住的：必填留空、不认识的变量、短信超长、特殊字符、{link} 没有（都不发请求）
    for (const [label, value, want] of [
      ["必填留空", "", "Can't be empty."],
      ["不认识的变量", "Go {foo}: {link}", "Not a variable we know: {foo}. You can use: {date}, {link}."],
      ["短信超长", "x".repeat(80) + " {link}", "Too long for one text (176 / 160 with the link filled in)."],
      ["特殊字符", "Hi 😀 {link}", "SMS can't use these characters: 😀."],
      ["{link} 没有", "NPE {date}", "{link} is missing."],
    ]) {
      before = (await mockLog()).length;
      await setText("field_driver_sms", value);
      const shown = await issues("field_driver_sms");
      await clickSave("field_driver_sms");
      await sleep(300);
      check(`页面先挡：${label} ⇒ 红字「${want}」、按 Save 不发请求`, shown.includes(want) && (await saves(before)).length === 0, shown);
    }

    // 后端 400：detail 原样标红（页面没挡住的那种由 mock 的 teamSaveFail 模拟）
    await setText("field_driver_sms", "NPE manifest {date}: {link}");
    await ctl({ teamSaveFail: "Driver text can't be blank." });
    before = (await mockLog()).length;
    await clickSave("field_driver_sms");
    check(
      "后端 400：红字原样写后端的 detail，Save 还是蓝的能再点，改的字留着",
      (await waitFor(`(${card("field_driver_sms")}.querySelector('[role=alert]')?.textContent || '') === "Driver text can't be blank."`)) && (await evaluate(`return !${saveBtn("field_driver_sms")}.disabled && ${ta("field_driver_sms")}.value === 'NPE manifest {date}: {link}';`)),
      await evaluate(`return ${card("field_driver_sms")}.querySelector('[role=alert]')?.textContent;`),
    );
    await ctl({ teamSaveFail: "" });

    // mock 照后端 4e 的 400 原话（直接打接口核对）：必填留空、不认识的变量、短信超长、GSM
    const post = async (key, value) => {
      const r = await fetch(`${MOCK}/api/template-settings/save`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: P + key, value }) });
      return [r.status, (await r.json()).detail];
    };
    const got = [
      await post("sched_week_subject", " "),
      await post("field_driver_sms", "Go {foo} {link}"),
      await post("field_driver_sms", "x".repeat(80) + " {link}"),
      await post("rest_title", "Lunch 😀 {date}"),
      await post("sched_week_subject", "Hi {name} {week}"),
    ];
    check(
      "模拟后端 400 原话：<Label> can't be blank. / Unknown placeholder {foo}. You can use: {date}, {link}. / Too long for one text by N characters. / This has a character texts can't send (…). / 主题只允许 {week}",
      JSON.stringify(got) === JSON.stringify([
        [400, "Schedule email subject can't be blank."],
        [400, "Unknown placeholder {foo}. You can use: {date}, {link}."],
        [400, "Too long for one text by 16 characters."],
        [400, "This has a character texts can't send (😀)."],
        [400, "Unknown placeholder {name}. You can use: {week}."],
      ]),
      JSON.stringify(got),
    );

    // 可空的键：留空能存（餐厅 total 那个字）
    await goModule("Team Messages", "Restaurant");
    await waitFor(`!!${card("rest_total_label")}`);
    before = (await mockLog()).length;
    await setText("rest_total_label", "");
    check("餐厅预览：total 那个字留空就只显示数字", await waitFor("(document.querySelector('[data-team-preview=restaurant]')?.textContent || '').includes('Veggie 2 - 16')"));
    await clickSave("rest_total_label");
    const s2 = await waitSaves(before, 1);
    check("可空的键留空能存（POST value \"\"）", s2.length === 1 && s2[0].body.key === P + "rest_total_label" && s2[0].body.value === "", JSON.stringify(s2.map((e) => e.body)));

    // 离开页面拦截：有没存的改动时点站内链接，先问（这里答「不走」，还在本页）
    await goModule("Driver & Guide", "Texts");
    await waitFor(`!!${card("field_guide_sms")}`);
    await setText("field_guide_sms", "NPE guide {date} (changed): {link}");
    await evaluate("window.__asked = 0; window.confirm = (m) => { window.__asked++; window.__askText = m; return false; }; return 1;");
    await evaluate("const a = [...document.querySelectorAll('a[href]')].find(a => a.getAttribute('href') === '/dashboard'); a.click(); return 1;");
    await sleep(600);
    check(
      "有没存的改动时点站内链接：先问 Leave without saving?，答不走就还在 Content Studio、改的字还在",
      (await evaluate("return window.__asked;")) === 1 && (await evaluate("return location.pathname;")) === "/settings/content-studio" && (await evaluate(`return ${ta("field_guide_sms")}.value;`)) === "NPE guide {date} (changed): {link}" && (await evaluate("return window.__askText;")).includes("Leave without saving?"),
      String(await evaluate("return window.__askText;")),
    );
    // 放回原样，后面的检查照旧
    await setText("field_guide_sms", "NPE guide {date}: {link}");
    await sleep(200);
  }

  // ── Driver & Guide › Phone Pages（Annie 11-26 Q1 B / Q2 B / Q3 A / Q4 A，12-01 动手；preview v3；接口 d9 草案，mock）──
  {
    const DG = "/api/settings/driver-guide-pages";
    const dgPuts = async (before) => since(before, (e) => e.method === "PUT" && e.path.startsWith(DG + "/"));
    const items = () => evaluate("return [...document.querySelectorAll('[data-phone-pages-items] label')].map(l => (l.querySelector('input').disabled ? '#' : l.querySelector('input').checked ? '+' : '-') + l.textContent.replace('always shown', '').trim());");
    const pressed = () => evaluate("return [...document.querySelectorAll('[data-phone-page]')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.phonePage).join();");
    const tick = (key, on) => evaluate(`const i = document.querySelector('[data-phone-item="${key}"] input'); if (i.checked !== ${on}) i.click(); return 1;`);
    const pageBtn = (k) => evaluate(`document.querySelector('[data-phone-page="${k}"]').click(); return 1;`);
    const names = () => evaluate("return [...document.querySelectorAll('[data-phone-sample-guest] [data-sample-name]')].map(e => e.textContent);");
    const setTour = (name) => evaluate(`const el = document.querySelector("[data-phone-pages-tour]"); const o = [...el.options].find(o => o.textContent.startsWith(${JSON.stringify(name)})); await $sel(el, o.value); return 1;`);

    let before = (await mockLog()).length;
    await goto(`${APP}/settings/content-studio`);
    await waitFor("document.body.textContent.includes('Driver & Guide')", 60000);
    await h();
    check("没打开 Driver & Guide 不读 Phone Pages 接口", !(await since(before, (e) => e.path === DG)).length);
    await evaluate("$open('Driver & Guide'); return 1;");
    await waitFor("document.querySelector('[role=tab]')");
    await evaluate("$tab('Phone Pages'); return 1;");
    await waitFor("document.querySelector('[data-phone-pages-items]')");
    await h();
    check("打开 Driver & Guide 才 GET 一次 /api/settings/driver-guide-pages", (await since(before, (e) => e.path === DG && e.method === "GET")).length === 1);
    check(
      "Phone Pages：说明原文（preview v3）、Tour 下拉列后端给的 3 个团、三个按钮、默认 Guide page",
      (await evaluate("return document.querySelector('[data-phone-pages]').textContent.includes(\"Choose a tour and a page, untick what you don't want on it, then press Save. It applies to that tour every day. Buttons always stay. Relay pickups always show everything.\");")) &&
        JSON.stringify(await evaluate("return [...document.querySelector('[data-phone-pages-tour]').options].map(o => o.textContent);")) === JSON.stringify(["Grand Canyon West Rim", "Antelope Canyon & Horseshoe Bend", "Bryce & Zion"]) &&
        JSON.stringify(await evaluate("return [...document.querySelectorAll('[data-phone-page]')].map(b => b.textContent);")) === JSON.stringify(["Guide page", "Driver & Guide", "Driver with a guide on board"]) &&
        (await pressed()) === "guide",
    );
    check(
      "Guide page 的勾：照后端 items 顺序（label 照后端 87 原文）（= 手机卡顺序）Name / Pax / Relay / Lunch / Order；locked 的 Pax、Relay ✓/✗ 灰的写 always shown（Q3 A）",
      JSON.stringify(await items()) === JSON.stringify(["+Name", "#Pax", "#Relay ✓ / ✗", "+Lunch", "+Order number + tag"]),
      JSON.stringify(await items()),
    );
    check(
      "右边手机样稿：Guide page · sample，客人名字、餐、单号、Boarded / No show 键都在，没有 Text 键",
      await evaluate("const p = document.querySelector('[data-phone-pages-preview]'); return p.textContent.includes('Guide page · sample') && p.textContent.includes('Maria Lopez') && !!p.querySelector('[data-sample-lunch]') && !!p.querySelector('[data-sample-order]') && p.textContent.includes('Boarded') && p.textContent.includes('No show') && !p.textContent.includes('Text');"),
    );

    // 勾掉先暂存（全站先选后存），样稿跟着变，不发请求
    before = (await mockLog()).length;
    await tick("name", false);
    check("勾掉 Name：样稿按单号列客人、写 Not saved yet（橙字），不发请求", (await waitFor("document.querySelector('[data-phone-pages-dirty]')")) && JSON.stringify(await names()) === JSON.stringify(["R-48213", "R-48227"]) && (await evaluate("return document.querySelector('[data-phone-pages-dirty]').textContent;")) === "Not saved yet" && !(await dgPuts(before)).length, JSON.stringify(await names()));
    await tick("order", false);
    check("Name、单号都关了：样稿写 Guest；单号那行没了", JSON.stringify(await names()) === JSON.stringify(["Guest", "Guest"]) && !(await evaluate("return !!document.querySelector('[data-phone-pages-preview] [data-sample-order]');")));
    await tick("order", true);

    await pageBtn("driver_guide");
    check(
      "Driver & Guide 页：Name / Order / Ticket type / Lunch 能关，Pax、Unread guest text 一直在；样稿有 Text 键和票型",
      JSON.stringify(await items()) === JSON.stringify(["+Name", "#Pax", "+Order number + tag", "+Ticket type", "+Lunch", "#Unread guest text"]) && (await evaluate("const p = document.querySelector('[data-phone-pages-preview]'); return p.textContent.includes('Driver & Guide (driver link) · sample') && p.textContent.includes('Text') && !!p.querySelector('[data-sample-ticket]') && p.textContent.includes('Maria Lopez');")),
      JSON.stringify(await items()),
    );
    await tick("ticket", false);
    check("Driver & Guide 关票型：样稿没票型；两种页分开记（Guide page 关的 Name 不影响这里）", !(await evaluate("return !!document.querySelector('[data-phone-pages-preview] [data-sample-ticket]');")) && JSON.stringify(await names()) === JSON.stringify(["Maria Lopez", "Ken Tanaka"]));

    // 按团（Q2 B）：换团看那个团自己的；改过没存的团在下拉里标 • not saved
    await setTour("Bryce & Zion");
    await sleep(200);
    check(
      "换到 Bryce & Zion：读它存过的（Driver & Guide 关了票型），Grand Canyon West Rim 在下拉里标 • not saved",
      JSON.stringify(await items()) === JSON.stringify(["+Name", "#Pax", "+Order number + tag", "-Ticket type", "+Lunch", "#Unread guest text"]) && (await evaluate("return [...document.querySelector('[data-phone-pages-tour]').options][0].textContent;")) === "Grand Canyon West Rim • not saved",
      JSON.stringify(await items()),
    );
    await setTour("Grand Canyon West Rim");
    await pageBtn("driver_only");
    check(
      "Driver with a guide on board：没有勾，只一句说明（只看数字）；样稿是四个数字",
      (await evaluate("return document.querySelector('[data-phone-pages-fixed]')?.textContent.replace(/\\s+/g, ' ').trim();")) === "Drivers with a separate guide on board see numbers only (no guest list). Nothing to set here." && !(await evaluate("return !!document.querySelector('[data-phone-pages-items]');")) && (await evaluate("return document.querySelectorAll('[data-phone-sample-numbers] > div').length;")) === 4,
    );
    await pageBtn("guide");

    // 离开要问（站内链接、切标签）
    await evaluate("window.__asked = 0; window.confirm = (m) => { window.__asked++; window.__askText = m; return false; }; return 1;");
    await evaluate("[...document.querySelectorAll('a[href]')].find(a => a.getAttribute('href') === '/dashboard').click(); return 1;");
    await sleep(600);
    check("没存的勾：点站内链接先问 Leave without saving?，答不走还在本页、勾还在", (await evaluate("return window.__asked;")) === 1 && (await evaluate("return location.pathname;")) === "/settings/content-studio" && (await evaluate("return window.__askText;")).includes("Leave without saving?") && (await items())[0] === "-Name");
    await evaluate("window.__asked = 0; $tab('Texts'); return 1;");
    await sleep(200);
    check("没存的勾：切到 Texts 标签先问（Phone Pages 原话），答不走就留在 Phone Pages", (await evaluate("return window.__asked;")) === 1 && (await evaluate("return window.__askText;")) === "You have Phone Pages changes you haven't saved. Leave without saving them?" && !!(await evaluate("return !!document.querySelector('[data-phone-pages]');")));

    // Save：改过的团一个 PUT（整组替换），绿字 ✓ Saved
    before = (await mockLog()).length;
    await evaluate("document.querySelector('[data-phone-pages] [data-save-btn]').click(); return 1;");
    await waitFor("document.querySelector('[data-phone-pages] [data-save-ok]')");
    const puts = await dgPuts(before);
    check(
      "Save：只 PUT 改过的那个团 /api/settings/driver-guide-pages/1 {guide:[name], driver_guide:[ticket]}；绿字 ✓ Saved · 时间、Not saved yet 没了",
      puts.length === 1 && puts[0].path === DG + "/1" && JSON.stringify(puts[0].body) === JSON.stringify({ guide: ["name"], driver_guide: ["ticket"] }) && /^✓ Saved · \d{1,2}:\d\d [AP]M$/.test(await evaluate("return document.querySelector('[data-phone-pages] [data-save-ok]').textContent;")) && !(await evaluate("return !!document.querySelector('[data-phone-pages-dirty]');")),
      JSON.stringify(puts.map((e) => [e.path, e.body])),
    );

    // 后端 400：红字写哪个团 + 原话，勾留着
    await ctl({ dgSaveFail: "lunch is not an item that can be hidden on this page." });
    await tick("lunch", false);
    before = (await mockLog()).length;
    await evaluate("document.querySelector('[data-phone-pages] [data-save-btn]').click(); return 1;");
    check(
      "后端 400：红字「Not saved — Grand Canyon West Rim: <原话>」，勾和 Not saved yet 留着",
      (await waitFor("(document.querySelector('[data-phone-pages] [role=alert]')?.textContent || '') === \"Not saved — Grand Canyon West Rim: lunch is not an item that can be hidden on this page.\"")) && (await items())[3].startsWith("-Lunch") && !!(await evaluate("return !!document.querySelector('[data-phone-pages-dirty]');")),
      await evaluate("return document.querySelector('[data-phone-pages] [role=alert]')?.textContent;"),
    );
    await ctl({ dgSaveFail: "" });

    // Cancel：先问 Discard，确认后回到已存的
    await evaluate("$btn('Cancel', document.querySelector('[data-phone-pages]')).click(); return 1;");
    await waitFor(dialog);
    await evaluate(`$btn('Discard', ${dialog}).click(); return 1;`);
    await sleep(200);
    check("Cancel → Discard：回到已存的（Name 关、Lunch 开），不发请求", (await items())[0] === "-Name" && (await items())[3].startsWith("+Lunch") && !(await evaluate("return !!document.querySelector('[data-phone-pages-dirty]');")) && (await dgPuts(before)).length === 1);

    check(
      "How to use — Content Studio：Texts / Phone Pages / Quick Replies 三句，Team Messages 那句只写餐厅和排班",
      await evaluate("const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Content Studio')); const li = [...d.querySelectorAll('li')].map(l => l.textContent); return li.some(t => t.startsWith('Driver & Guide › Texts:')) && li.some(t => t.startsWith('Driver & Guide › Phone Pages:') && t.includes('relay pickups always show everything') && t.includes('does not change the Bus manifest')) && li.some(t => t.startsWith('Driver & Guide › Quick Replies:') && t.includes('the old links open this tab')) && li.some(t => t.startsWith('Team Messages: the lunch update to restaurants and the schedule emails.'));"),
    );

    // locked 的键不会被 PUT（mock 照 87：PUT 带 locked 键 400）：上面 Save 的 body 只有可关的键已核；直接打接口核 400 原话
    {
      const r = await fetch(`${MOCK}${DG}/1`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guide: ["pax"], driver_guide: [] }) });
      check("mock：PUT 带 locked 键（pax）⇒ 400 Pax is always shown and can't be hidden.", r.status === 400 && (await r.json()).detail === "Pax is always shown and can't be hidden.");
    }

    // 后端 87 的其他 400 原话（mock 照后端）
    {
      const r1 = await fetch(`${MOCK}${DG}/99`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guide: [], driver_guide: [] }) });
      const r2 = await fetch(`${MOCK}${DG}/1`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guide: ["ticket"], driver_guide: [] }) });
      check("mock：不是团车团 ⇒ That tour is not in the bus tour list.；页面上没有的项 ⇒ ticket is not an item that can be hidden on this page.", r1.status === 400 && (await r1.json()).detail === "That tour is not in the bus tour list." && r2.status === 400 && (await r2.json()).detail === "ticket is not an item that can be hidden on this page.");
      await fetch(`${MOCK}${DG}/1`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guide: ["name"], driver_guide: ["ticket"] }) });
    }
    // Action Log（共用 /api/template-settings/action-log，后端把 driver_guide_pages 也并进来；列表值后端已格式化成字）
    await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')).click(); return 1;");
    check("页面底 Action Log 显示 Driver & Guide pages 那条（Guide page hidden: — → name, order）", await waitFor("[...document.querySelectorAll('[data-action-log] tbody tr')].some(tr => tr.textContent.includes('Driver & Guide pages · Grand Canyon West Rim') && tr.textContent.includes('Guide page hidden') && tr.textContent.includes('name, order'))", 20000));

    // 后端没给 locked 项（旧形状）⇒ 退回：可关的项照后端顺序，一直在的灰行接在后面
    await ctl({ dgNoLocked: true });
    await goto(`${APP}/settings/content-studio`);
    await waitFor("document.body.textContent.includes('Driver & Guide')", 60000);
    await h();
    await evaluate("$open('Driver & Guide'); return 1;");
    await waitFor("document.querySelector('[role=tab]')");
    await evaluate("$tab('Phone Pages'); return 1;");
    await waitFor("document.querySelector('[data-phone-pages-items]')");
    check("后端没给 locked 项：退回旧做法，Pax、Relay ✓/✗ 灰行接在可关项后面", JSON.stringify(await items()) === JSON.stringify(["-Name", "+Lunch", "+Order number + tag", "#Pax", "#Relay ✓ / ✗"]), JSON.stringify(await items()));
    await ctl({ dgNoLocked: false });

    // 读失败：红字 + Retry
    await ctl({ dgGetFail: true });
    await goto(`${APP}/settings/content-studio`);
    await waitFor("document.body.textContent.includes('Driver & Guide')", 60000);
    await h();
    await evaluate("$open('Driver & Guide'); return 1;");
    await waitFor("document.querySelector('[role=tab]')");
    await evaluate("$tab('Phone Pages'); return 1;");
    const failShown = await waitFor("document.querySelector('[data-phone-pages-error]')");
    await ctl({ dgGetFail: false });
    await evaluate("const e = document.querySelector('[data-phone-pages-error]'); if (e) $btn('Retry', e).click(); return 1;");
    check("读失败：Could not load the phone page settings + Retry；修好后 Retry 出勾", failShown && (await waitFor("document.querySelector('[data-phone-pages-items]')")));

    // 网址：新的 ?module=dg&tab=quick-replies 和旧的 ?module=team&tab=driver-quick-replies 都打开 Driver & Guide › Quick Replies
    for (const q of ["module=dg&tab=quick-replies", "module=team&tab=driver-quick-replies"]) {
      await goto(`${APP}/settings/content-studio?${q}`);
      const ok = await waitFor("[...document.querySelectorAll('[role=tab]')].map(t => t.textContent + (t.getAttribute('aria-selected') === 'true' ? '*' : '')).join() === 'Texts,Phone Pages,Quick Replies*'", 60000);
      check(`网址 ?${q} 打开 Driver & Guide › Quick Replies`, ok);
    }
  }

  // ── Farm out Notice（每家合作公司一份）──
  await goto(`${APP}/settings/content-studio`);
  await waitFor("document.body.textContent.includes('Farm out Notice')");
  await h();
  check("首页第四张卡片 Farm out Notice（⇄、Partners）", await evaluate("const b = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Farm out Notice')); return !!b && b.textContent.includes('⇄') && b.textContent.includes('Partners') && b.textContent.includes('never names the partner');"));
  await evaluate("$open('Farm out Notice');");
  await waitFor("document.body.textContent.includes('Farm out Notice — Email')");
  const foPills = () => evaluate("return [...document.querySelectorAll('[aria-label=Version] button')].map(b => b.textContent.trim());");
  check("两个标签 Email | SMS", JSON.stringify(await evaluate("return [...document.querySelectorAll('[role=tab]')].map(t => t.textContent);")) === JSON.stringify(["Email", "SMS"]));
  check("药丸：Default + 启用的合作公司（Partner B 标 same as Default、停用的不出现）", JSON.stringify(await foPills()) === JSON.stringify(["Default", "Partner A · own wording", "Partner B · same as Default"]), JSON.stringify(await foPills()));
  // G302：标题由后端代码生成，Email subject 框藏掉、原位置一行说明（Annie 2026-11-22「A 动手」）
  check("Email 标签：没有 Email subject 框，原位置一行说明；只剩正文一张卡片", await evaluate("const n = document.querySelector('[data-fo-subject-note]'); return !$card('Email subject') && !!$card('Email body') && !!n && n.textContent === 'Subject is set automatically: tour name, date, order number.' && !!(n.compareDocumentPosition($card('Email body')) & Node.DOCUMENT_POSITION_FOLLOWING) && !document.body.textContent.includes('tmpl__farmout__default__email_subject');"));
  check("11 个变量按钮齐全", await evaluate("return [...$card('Email body').querySelectorAll('button')].filter(b => b.textContent.startsWith('+ ')).length === 11;"));
  await evaluate("$card('Email body').querySelector('textarea').dispatchEvent(new FocusEvent('focusin', { bubbles: true }));");
  await sleep(200);
  check("预览：Subject 一行写自动生成的说明（不显示旧标题），变量换成样例（West Rim / Bellagio）", await evaluate("const t = document.querySelector('aside').textContent; return t.includes('Subject: set automatically: tour name, date, order number') && !t.includes('pick-up on') && t.includes('Grand Canyon West Rim on Thursday, October 16') && t.includes('https://goo.gl/maps/SpW2EnpwM55Hvr637') && !t.includes('{tour_name}');"));
  check("Variables 说明表：11 行、含含义和样例", await evaluate("const t = document.querySelector('[data-fo-variables]'); return !!t && t.querySelectorAll('tbody tr').length === 11 && t.textContent.includes('Per-tour notice') && t.textContent.includes('Bellagio South Tour Lobby');"));
  // Annie 2026-11-22「修一下 Farm out 那两处看不清的字」：白天 Variables 表是白卡片（原来透明，深字压在深色外框上）；夜间 Insert 键浅色字（原来深蓝 #1a3a5c 压在深底上）。
  {
    const day = await evaluate("const t = document.querySelector('[data-fo-variables]'); return { bg: getComputedStyle(t).backgroundColor, td: getComputedStyle(t.querySelector('tbody td:nth-child(2)')).color };");
    check("白天：Variables 表是白卡片底（paper #f4f3ee），正文深字 #1a1a1a", day.bg === "rgb(244, 243, 238)" && day.td === "rgb(26, 26, 26)", JSON.stringify(day));
    const night = await evaluate("const h = document.documentElement; const old = h.getAttribute('data-theme'); h.setAttribute('data-theme', 'night'); const b = [...$card('Email body').querySelectorAll('button')].find(x => x.textContent.startsWith('+ ')); const s = getComputedStyle(b); const r = { color: s.color, border: s.borderTopColor, bg: s.backgroundColor, varBg: getComputedStyle(document.querySelector('[data-fo-variables]')).backgroundColor }; if (old == null) h.removeAttribute('data-theme'); else h.setAttribute('data-theme', old); return r;");
    check("夜间：Insert 键浅色字（sky-300，不是深蓝 #1a3a5c）、边不是浅蓝 #cfe1f6、不是蓝色实心；Variables 表淡白底", night.color !== "rgb(26, 58, 92)" && night.color.startsWith("lab(80") && night.border !== "rgb(207, 225, 246)" && !night.bg.includes("59, 130, 246") && night.varBg !== "rgba(0, 0, 0, 0)", JSON.stringify(night));
  }
  check("预览：该团有 PLEASE NOTE 时写出注意事项", await evaluate("return document.querySelector('aside').textContent.includes('PLEASE NOTE:') && document.querySelector('aside').textContent.includes('backpacks');"));
  await evaluate("document.querySelector('aside input[type=checkbox]').click();");
  await sleep(150);
  check("取消勾选 Tour has a PLEASE NOTE：预览里整行消失", await evaluate("const t = document.querySelector('aside').textContent; return !t.includes('PLEASE NOTE:') && !t.includes('backpacks');"));
  await evaluate("document.querySelector('aside input[type=checkbox]').click();");
  // 点 Partner A：自己的标题
  const pill = (name) => evaluate(`[...document.querySelectorAll('[aria-label=Version] button')].find(b => b.textContent.startsWith(${JSON.stringify(name)})).click();`);
  await pill("Partner A");
  await sleep(200);
  check("Partner A：正文是它自己的，键名 partner_a；没有标题框", await evaluate("return $card('Email body').querySelector('textarea').value.startsWith('A: Thank you for choosing') && $card('Email body').textContent.includes('tmpl__farmout__partner_a__email_body') && !$card('Email subject');"));
  before = (await mockLog()).length;
  await evaluate(`$setValue($card('Email body').querySelector('textarea'), 'A2 {tour_name}'); $btn('Save', $card('Email body')).click();`);
  let fsaves = await waitSaves(before, 1);
  check("保存 Partner A 正文：只写 partner_a 的正文键，不碰标题（旧标题原样留着）", fsaves.length === 1 && fsaves[0].body.key === "tmpl__farmout__partner_a__email_body" && fsaves[0].body.value === 'A2 {tour_name}' && !fsaves.some((e) => /email_subject/.test(e.body.key)), JSON.stringify(fsaves.map((e) => e.body)));
  // Copy from Default
  await evaluate(`$btn('Copy from Default').click();`);
  // 存完那一下 Copy from Default 偶尔还没就绪（第一次跑 150ms 后读到旧字）：等到换好为止
  check("Copy from Default：正文换回 Default 的文字（还没存）", await waitFor("$card('Email body').querySelector('textarea').value.startsWith('Thank you for choosing')") || (await evaluate("$btn('Copy from Default').click(); return 1;"), await waitFor("$card('Email body').querySelector('textarea').value.startsWith('Thank you for choosing')")));
  // 打错的变量：标红、不让存
  await evaluate(`$setValue($card('Email body').querySelector('textarea'), 'Hi {pickup_spt} at {tour_name}');`);
  await sleep(120);
  const foSavesBefore = (await mockLog()).filter((e) => e.path === "/api/template-settings/save").length;
  await evaluate(`$btn('Save', $card('Email body')).click();`);
  await sleep(300);
  check("未知变量 {pickup_spt}：红色提示、不让存", await evaluate("const c = $card('Email body'); return !!c.querySelector('[data-unknown-vars]') && c.querySelector('[data-unknown-vars]').textContent.includes('{pickup_spt}') && c.textContent.includes('Unknown variable(s): {pickup_spt}');") && (await mockLog()).filter((e) => e.path === "/api/template-settings/save").length === foSavesBefore);
  // Copy from Default 时有没存的改动：先问
  await evaluate(`$btn('Copy from Default').click();`);
  await sleep(150);
  check("有没存的改动：Copy from Default 先确认", await evaluate("return !!document.querySelector('[role=dialog]') && document.querySelector('[role=dialog]').textContent.includes('Replace your unsaved changes?');"));
  await evaluate("$btn('Replace', document.querySelector('[role=dialog]')).click();");
  await sleep(200);
  check("确认后：正文换回 Default 的文字", await evaluate("return $card('Email body').querySelector('textarea').value.startsWith('Thank you for choosing') && !$card('Email body').querySelector('[data-unknown-vars]');"));
  // Reset to Default（单张卡片）
  await evaluate(`$setValue($card('Email body').querySelector('textarea'), 'zzz');`);
  await sleep(100);
  await evaluate(`$btn('Reset to Default', $card('Email body')).click();`);
  await sleep(120);
  check("Reset to Default：这张卡片换回 Default 的文字", await evaluate("return $card('Email body').querySelector('textarea').value.startsWith('Thank you for choosing') && $btn('Reset to Default', $card('Email body')).disabled === true;"));
  await evaluate("$tab('SMS');");
  await sleep(200);
  check("SMS 标签：一张 SMS text 卡片，药丸还在", await evaluate("return !!$card('SMS text') && document.querySelectorAll('[aria-label=Version] button').length === 3;"));
  await pill("Default");
  await sleep(200);
  sc = await smsCounter("SMS text");
  check("SMS 字数按示例展开、{please_note} 按空算", sc && /^≈ \d+ \/ 300 chars \(with the variables filled in\)$/.test(sc.text) && !sc.red, JSON.stringify(sc));
  await evaluate("$card('SMS text').querySelector('textarea').dispatchEvent(new FocusEvent('focusin', { bubbles: true }));");
  await sleep(150);
  check("SMS 预览是手机气泡，Dear 开头可见变量已替换", await evaluate("const t = document.querySelector('aside').textContent; return t.includes('National Park Express') && t.includes('Dear Wei,') && !t.includes('{first_name}');"));
  check("SMS 字数条：有进度条、1 条短信不提示拆分", await evaluate("const c = $card('SMS text'); return !!c.querySelector('[data-sms-meter]') && !c.textContent.includes('text segments');"));
  await evaluate(`$setValue($card('SMS text').querySelector('textarea'), 'Dear {first_name}, ' + 'x'.repeat(200));`);
  await sleep(100);
  check("SMS 超过 160 字：提示拆成 2 条短信", await evaluate("return $card('SMS text').textContent.includes('Sends as 2 text segments.');"));
  await evaluate(`$setValue($card('SMS text').querySelector('textarea'), 'Dear {first_name}, ' + 'x'.repeat(300));`);
  await sleep(100);
  sc = await smsCounter("SMS text");
  saved = await trySave("SMS text");
  txt = await cardErr("SMS text");
  check("SMS 超 300 字：红字、不让存", sc && sc.red && saved === 0 && txt.includes("too long"), JSON.stringify({ sc, saved, txt }));
  await evaluate(`$setValue($card('SMS text').querySelector('textarea'), 'Dear {first_name}, café “quoted”');`);
  await sleep(100);
  saved = await trySave("SMS text");
  txt = await cardErr("SMS text");
  check("SMS 有特殊字符：不让存", saved === 0 && txt.includes("characters SMS can't use"), txt);
  await evaluate("$tab('Email');");
  await sleep(150);

  // ── Shuttle（G128：路线 = shuttle group × 方向，没有 Global、没有 Preview）──
  await evaluate("$btn('← All modules').click();");
  await sleep(150);
  check(
    "首页第五张卡片 Shuttle（🚐、天蓝色、NEW 不需要——只看文案和 tag）",
    await evaluate(
      "const b = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Shuttle')); return !!b && b.textContent.includes('🚐') && b.textContent.includes('SMS / Email / Guest Page') && b.textContent.includes('one shared SMS, email and guest page for all routes');",
    ),
  );
  await evaluate("$open('Shuttle');");
  await waitFor("document.body.textContent.includes('Routes') && document.body.textContent.includes('Templates')");
  await h();
  check("Shuttle 没有子标签页（没有 Global，不分 tab）", (await evaluate("return document.querySelectorAll('[role=tab]').length;")) === 0);
  check(
    "Routes 区块：2 行（Boulder City 的 outbound / inbound），都写着 group · 方向、Active 勾着",
    await evaluate(
      "const t = document.body.textContent; return t.includes('Boulder City Shuttle — Outbound') && t.includes('Boulder City Shuttle — Inbound') && t.includes('Boulder City Shuttle · outbound') && t.includes('Boulder City Shuttle · inbound');",
    ),
  );
  check("Add route 表单：group 下拉里有 2 个 shuttle group", await evaluate("return [...document.querySelectorAll(':is(select,[data-select-menu])[aria-label=\"Shuttle group\"]')].flatMap((s) => [...s.options]).map(o => o.textContent);").then((v) => JSON.stringify(v) === JSON.stringify(["Boulder City Shuttle", "Page Shuttle"])));
  check(
    "Templates 区块：路线药丸 2 个，outbound 默认选中",
    await evaluate(
      "const pills = [...document.querySelectorAll('[aria-label=Route] button')]; return pills.length === 2 && pills[0].getAttribute('aria-pressed') === 'true' && pills[0].textContent.trim() === 'Boulder City Shuttle — Outbound';",
    ),
  );
  check(
    "outbound：SMS / Email body / Guest page 三张可填卡片（键名对、已存的显示内容，没填的是空）；Email subject 是只读说明（Annie 2026-10-26，晚上改回保留 guest page）",
    await evaluate(
      "const f=(l)=>$card(l); return !!f('SMS body') && f('SMS body').textContent.includes('tmpl__shuttle__boulder_city__outbound__sms_body') && f('SMS body').querySelector('textarea').value.includes('departs soon') && !f('Email subject').querySelector('textarea') && f('Email subject').textContent.includes('Shuttle Confirmation — product name — date [order #]') && f('Email body').querySelector('textarea').value === '' && f('Guest confirmation page text').querySelector('textarea').value === '' && f('Guest confirmation page text').textContent.includes('Shuttle has no send feature today');",
    ),
  );
  // 切到 inbound：字段换成那条路线的键，值都是空
  await evaluate("[...document.querySelectorAll('[aria-label=Route] button')][1].click();");
  await sleep(150);
  check(
    "点 inbound 药丸：字段卡片换成 inbound 的键，值都是空",
    await evaluate(
      "return $card('SMS body').textContent.includes('tmpl__shuttle__boulder_city__inbound__sms_body') && $card('SMS body').querySelector('textarea').value === '';",
    ),
  );
  // 编辑 + 保存 inbound 的 Email body
  before = (await mockLog()).length;
  await evaluate("$setValue($card('Email body').querySelector('textarea'), 'Hi, your inbound shuttle is confirmed.'); $btn('Save', $card('Email body')).click();");
  saves = await waitSaves(before, 1);
  check(
    "保存 inbound Email body：请求带正确的 key/value，卡片显示 Saved ✓",
    saves.length === 1 && saves[0].body.key === "tmpl__shuttle__boulder_city__inbound__email_body" && saves[0].body.value === "Hi, your inbound shuttle is confirmed.",
    JSON.stringify(saves.map((e) => e.body)),
  );
  await waitFor("$card('Email body').textContent.includes('Saved')");
  check("卡片显示 Saved ✓", await evaluate("return $card('Email body').textContent.includes('Saved');"));

  // 改名（自动保存盘点 A7，Annie「4项全部动手」）：离开框不存，改了出蓝色 Save，按 Save / Enter 才存；PATCH 只带 label
  const renameEl = "document.querySelector('input[aria-label=\"Rename Boulder City Shuttle — Inbound\"]')";
  const routeSave = `${renameEl}.parentElement.querySelector('[data-route-save]')`;
  check("没改：名字旁没有 Save", await evaluate(`return !${routeSave};`));
  before = (await mockLog()).length;
  await evaluate(`const el = ${renameEl}; window.$setValue(el, 'Boulder City — Return'); el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));`);
  await sleep(300);
  check(
    "改名后离开框：不存（A7），名字旁出蓝色 Save",
    (await since(before, (e) => e.method === "PATCH" && e.path === "/api/settings/shuttle-routes/2")).length === 0 &&
      (await evaluate(`const b = ${routeSave}; return !!b && b.textContent === 'Save' && getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)';`)),
  );
  await evaluate(`const el = ${renameEl}; el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);
  await sleep(150);
  check("Esc：放回原名、Save 收起", await evaluate(`return ${renameEl}.value === 'Boulder City Shuttle — Inbound' && !${routeSave};`));
  await evaluate(`window.$setValue(${renameEl}, 'Boulder City — Return');`);
  await sleep(100);
  await evaluate(`${routeSave}.click();`);
  let patches = [];
  for (let i = 0; i < 30 && !patches.length; i++) {
    patches = await since(before, (e) => e.method === "PATCH" && e.path === "/api/settings/shuttle-routes/2");
    if (!patches.length) await sleep(100);
  }
  check("按 Save：PATCH 只带 {label}，药丸文字跟着变", patches.length === 1 && JSON.stringify(patches[0].body) === JSON.stringify({ label: "Boulder City — Return" }) && (await evaluate("return document.body.textContent.includes('Boulder City — Return');")), JSON.stringify(patches));
  check("存好：名字旁绿字 Saved", await waitFor("[...document.querySelectorAll('[data-route-saved]')].some(s => s.textContent === 'Saved' && getComputedStyle(s).color === 'rgb(4, 120, 87)')"));
  await evaluate(`const el = document.querySelector('input[aria-label=\"Rename Boulder City — Return\"]'); window.$setValue(el, '   '); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));`);
  await sleep(200);
  check("名字清空按 Enter：红字 Type a name for this route.、不发请求", (await since(before, (e) => e.method === "PATCH" && e.path === "/api/settings/shuttle-routes/2")).length === 1 && (await evaluate("return document.body.textContent.includes('Type a name for this route.');")));
  await evaluate(`const el = document.querySelector('input[aria-label=\"Rename Boulder City — Return\"]'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);
  await sleep(150);

  // 停用：Active 取消勾选，行还在、不是删除
  before = (await mockLog()).length;
  await evaluate("[...document.querySelectorAll('input[type=checkbox]')].find(cb => cb.closest('div').parentElement.textContent.includes('Boulder City Shuttle · inbound')).click();");
  patches = [];
  for (let i = 0; i < 30 && !patches.length; i++) {
    patches = await since(before, (e) => e.method === "PATCH" && e.path === "/api/settings/shuttle-routes/2");
    if (!patches.length) await sleep(100);
  }
  check(
    "停用：PATCH {is_active:false}，路线还在列表里（没被删掉），药丸标 · Off",
    patches.length === 1 && patches[0].body.is_active === false && (await evaluate("return document.body.textContent.includes('Boulder City — Return') && document.body.textContent.includes('· Off');")),
    JSON.stringify(patches),
  );

  // 加一条新路线：选第二个 shuttle group（Page），方向 Outbound
  before = (await mockLog()).length;
  check("Add route 是蓝色提交键", await evaluate("return $btn('Add').className.includes('bg-[#3b82f6]');"));
  await evaluate(
    "await window.$setSelect(document.querySelector(':is(select,[data-select-menu])[aria-label=\"Shuttle group\"]'), 'Page Shuttle'); window.$setValue(document.querySelector('input[aria-label=\"Route label\"]'), 'Page Shuttle — Outbound'); $btn('Add').click();",
  );
  let posts = [];
  for (let i = 0; i < 30 && !posts.length; i++) {
    posts = await since(before, (e) => e.method === "POST" && e.path === "/api/settings/shuttle-routes");
    if (!posts.length) await sleep(100);
  }
  check(
    "加路线：POST 带 group/方向/label，成功后新路线的药丸出现、自动选中",
    posts.length === 1 && posts[0].body.label === "Page Shuttle — Outbound" && posts[0].body.direction === "outbound" && (await evaluate("return [...document.querySelectorAll('[aria-label=Route] button')].some(b => b.textContent.includes('Page Shuttle — Outbound') && b.getAttribute('aria-pressed') === 'true');")),
    JSON.stringify(posts),
  );
  check("新路线的字段卡片是空的、键名用新 group", await evaluate("return $card('SMS body').textContent.includes('tmpl__shuttle__page__outbound__sms_body') && $card('SMS body').querySelector('textarea').value === '';"));

  // 重复的 group+方向：后端拒绝，错误原话显示在 Add 表单下面
  before = (await mockLog()).length;
  await evaluate(
    "await window.$setSelect(document.querySelector(':is(select,[data-select-menu])[aria-label=\"Shuttle group\"]'), 'Boulder City Shuttle'); await window.$setSelect(document.querySelector(':is(select,[data-select-menu])[aria-label=\"Direction\"]'), 'Outbound'); window.$setValue(document.querySelector('input[aria-label=\"Route label\"]'), 'dup'); $btn('Add').click();",
  );
  await sleep(300);
  check("重复 group+方向：Add 表单下面显示后端原话，没有多出一条路线", await evaluate("return document.body.textContent.includes('A route for this group and direction already exists.') && [...document.querySelectorAll('[aria-label=Route] button')].length === 3;"));

  // 没填 label：前端先拦，不发请求
  before = (await mockLog()).length;
  await evaluate("window.$setValue(document.querySelector('input[aria-label=\"Route label\"]'), ''); $btn('Add').click();");
  await sleep(200);
  check("Add route 不填 label：前端拦住、不发请求", (await mockLog()).length === before && (await evaluate("return document.body.textContent.includes('Pick a group and type a label.');")));

  check("右边 Preview 面板写明 Shuttle 还没有 Preview", await evaluate("return document.querySelector('aside').textContent.includes('No preview for Shuttle yet');"));
  check("How to use（整页）的 Shuttle 提醒改成：三个标签所有线共用，Manifests 发送时用", await evaluate("const t = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Content Studio')).textContent; return t.includes('the Email, SMS and Guest Page tabs are shared by every shuttle route') && !t.includes('no automatic or manual send feature');"));

  // ── Shuttle 两层（Annie 2026-10-27「动手」，preview 第 4 版；接口 = 后端 8a task/g189-shuttle-shared）──
  // 上面整段旧路线面板的检查，就是「新接口 404 时回到旧面板」的检查（mock 默认没有新接口）。
  await ctl({ shuttleProducts: true });
  await openPage(`${APP}/settings/content-studio`);
  await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.includes('Shuttle'))");
  await h();
  await evaluate("$open('Shuttle');");
  await waitFor("document.querySelectorAll('[role=tab]').length === 4");
  await h();
  const tabsOf = "return [...document.querySelectorAll('[role=tab]')].map(b => b.textContent).join('|');";
  check("两层：标签 Email | SMS | Guest Page | Routes，默认 Email；没有旧的 Add route", (await evaluate(tabsOf)) === "Email|SMS|Guest Page|Routes" && (await evaluate("return document.querySelector('[role=tab][aria-selected=true]').textContent === 'Email' && !document.body.textContent.includes('+ Add route');")), await evaluate(tabsOf));
  check("公共部分没填齐：标签栏上面红框写 Guest Page 空着、Manifests 进 Not sent、追加可以空", await evaluate("const b = document.querySelector('[data-shuttle-hold]'); const tl = document.querySelector('[role=tablist]'); return !!b && b.textContent.includes('Shuttle confirmations are on hold') && b.textContent.includes('Guest Page') && !b.textContent.includes('Email,') && b.textContent.includes('Route extras can stay empty') && !!(b.compareDocumentPosition(tl) & Node.DOCUMENT_POSITION_FOLLOWING);"));
  check("Email 标签：Global — all 8 shuttle routes；主题只读说明；Email body 红框 Global、键 = tmpl__global__shuttle_email_body、值来自接口", await evaluate("const t = document.body.textContent; const c = $card('Email body'); return t.includes('Global — all 8 shuttle routes') && !!$card('Email subject') && !$card('Email subject').querySelector('textarea') && $card('Email subject').textContent.includes('Shuttle Confirmation — product name — date [order #]') && c.textContent.includes('⚠ Global') && c.textContent.includes('tmpl__global__shuttle_email_body') && c.querySelector('textarea').value.startsWith('Thank you for booking your shuttle');"));
  const insertsOf = (l) => `return [...$card('${l}').querySelectorAll('button')].filter(x => x.textContent.startsWith('+ ')).map(x => x.textContent).join('|');`;
  const want7 = "+ name|+ date|+ pickup_time|+ pickup_spot|+ map_link|+ url|+ qty";
  check("Email body 有 7 个 Insert（接口给的 vars）", (await evaluate(insertsOf("Email body"))) === want7, await evaluate(insertsOf("Email body")));
  check("右边 Preview（Q2）：邮件样子，主题带示例线路名，正文变量换成示例数据（Excalibur Tour Lobby）", await evaluate("const m = document.querySelector('aside [data-preview=email]'); return !!m && m.textContent.includes('Shuttle Confirmation — One-way Shuttle: Las Vegas to Page — October 28, 2026') && m.textContent.includes('Be at Excalibur Tour Lobby before 5:30 AM') && !document.body.textContent.includes('No preview for Shuttle yet');"));
  await evaluate("$setValue($card('Email body').querySelector('textarea'), 'Hello {name}, see you soon.');");
  await sleep(150);
  check("打字时 Preview 跟着变", await evaluate("return document.querySelector('aside [data-preview=email]').textContent.includes('Hello Dev Carter, see you soon.') && document.querySelector('aside [data-preview=email]').textContent.includes('Hi Dev Carter,');"));
  await evaluate("$btn('Cancel', $card('Email body')).click();");
  await sleep(150);
  await evaluate("$btn('Discard', document.querySelector('[role=dialog]')).click();");
  await sleep(150);

  await evaluate("$tab('SMS');");
  await sleep(150);
  check("SMS 标签：SMS body 红框 Global、7 个 Insert、有短信字数；说明短信不带追加；Preview 是短信气泡", (await evaluate(insertsOf("SMS body"))) === want7 && (await evaluate("const c = $card('SMS body'); const a = document.querySelector('aside [data-preview=sms]'); return c.textContent.includes('⚠ Global') && c.textContent.includes('tmpl__global__shuttle_sms_body') && c.textContent.includes('≈') && document.body.textContent.includes('Route extras are not added to the SMS') && !!a && a.textContent.includes('Hi Dev, your shuttle on October 28, 2026');")));

  await evaluate("$tab('Guest Page');");
  await sleep(150);
  check("Guest Page 标签：客人页文字红框 Global、没有 Insert；Preview 是客人页", (await evaluate(insertsOf("Guest page text"))) === "" && (await evaluate("return $card('Guest page text').textContent.includes('tmpl__global__shuttle_guest_page_body') && !!document.querySelector('aside [data-preview=guest]');")));
  const labelsOf = "return [...$card('Route section labels').querySelectorAll('label')].map(l => l.textContent + '=' + l.querySelector('input').value + '/' + l.querySelector('input').placeholder).join('|');";
  check("Route section labels（Q4 可以自定义）：4 格 Section title / Google Maps link / Apple Maps link / Location photo link，值和 placeholder = 默认文字，红框 Global", (await evaluate(labelsOf)) === "Section title=Route Information/Route Information|Google Maps link=Google Maps/Google Maps|Apple Maps link=Apple Maps/Apple Maps|Location photo link=Location photo/Location photo" && (await evaluate("return $card('Route section labels').textContent.includes('⚠ Global');")), await evaluate(labelsOf));
  before = (await mockLog()).length;
  await evaluate("$setValue($card('Guest page text').querySelector('textarea'), 'Be there 10 minutes early.'); $btn('Save', $card('Guest page text')).click();");
  let shSaves = await waitSaves(before, 1);
  check("存客人页文字：键 = tmpl__global__shuttle_guest_page_body", shSaves.length === 1 && shSaves[0].body.key === "tmpl__global__shuttle_guest_page_body" && shSaves[0].body.value === "Be there 10 minutes early.", JSON.stringify(shSaves.map((x) => x.body)));
  await sleep(150);
  check("公共三格都有了：红框消失", await evaluate("return !document.querySelector('[data-shuttle-hold]');"));
  before = (await mockLog()).length;
  await evaluate("const c = $card('Route section labels'); $setValue(c.querySelector('input[data-key=\"tmpl__global__shuttle_route_heading\"]'), 'Good to know'); $setValue(c.querySelector('input[data-key=\"tmpl__global__shuttle_maps_label\"]'), ''); $btn('Save', c).click();");
  shSaves = await waitSaves(before, 4);
  const lbl = Object.fromEntries(shSaves.map((x) => [x.body.key, x.body.value]));
  check("Route section labels 一个 Save 存 4 格（键用接口给的）：标题 Good to know，Google Maps 清空 = 空字符串", shSaves.length === 4 && lbl.tmpl__global__shuttle_route_heading === "Good to know" && lbl.tmpl__global__shuttle_maps_label === "" && lbl.tmpl__global__shuttle_apple_maps_label === "Apple Maps", JSON.stringify(lbl));

  await evaluate("$tab('Routes');");
  await waitFor("document.querySelectorAll('button[aria-pressed][title]').length > 0");
  const pillsOf = "[...document.querySelectorAll('button[aria-pressed][title]')]";
  const pillTexts = `return ${pillsOf}.map(b => b.textContent.trim().replace(/^[→←⇄?]\\s*/, ''));`;
  check("Routes：默认只展开第一条线所在的 Group（Page）", await evaluate(`const gs = [...document.querySelectorAll('button[aria-expanded]')].filter(b => /routes?,/.test(b.getAttribute('aria-label') || '')); return gs.length === 3 && gs[0].getAttribute('aria-expanded') === 'true' && gs[1].getAttribute('aria-expanded') === 'false' && ${pillsOf}.length === 4;`));
  check("Page 里药丸顺序：先所有 out（按线路名字母序），再 in", (await evaluate(pillTexts)).join("|").replace(/\s+/g, " ") === "Page to Bryce Canyon|Page to Vegas|Bryce Canyon to Page|Vegas to Page", JSON.stringify(await evaluate(pillTexts)));
  check("Group 行写 “4 routes · 0 with extras”；没有橙点、没有 Only unfilled（Q3）", await evaluate("const b = [...document.querySelectorAll('button[aria-expanded]')].find(b => (b.getAttribute('aria-label') || '').startsWith('Page:')); return !!b && b.textContent.includes('4 routes · 0 with extras') && !document.body.textContent.includes('Only unfilled') && !document.body.textContent.includes('text not filled');"));
  const style = (code, prop) => evaluate(`const b = [...document.querySelectorAll('button[aria-pressed][title]')].find(b => b.title.includes('(${code})')); const c = b.firstElementChild; return getComputedStyle(c).${prop};`);
  check("inbound 药丸实心：底色 = Products 里 Page 的颜色 #4e617e、字白色", (await style("PGLV", "backgroundColor")) === "rgb(78, 97, 126)" && (await style("PGLV", "color")) === "rgb(255, 255, 255)");
  check("outbound 药丸空心：白底、边框 #4e617e", (await style("PGVG", "backgroundColor")) === "rgb(255, 255, 255)" && (await style("PGVG", "borderTopColor")) === "rgb(78, 97, 126)");
  check("选中第一条线 PGLV：4 张追加卡片（键 = 接口给的 tmpl__shuttle__pglv__…），0 of 4 filled；没有旧的 SMS body / Email body 卡片", await evaluate("const sel = [...document.querySelectorAll('button[aria-pressed=true][title]')]; return sel.length === 1 && sel[0].title.includes('(PGLV)') && ['Route-Specific Information','Google Maps URL','Apple Maps URL (leave blank to hide)','Location photo URL'].every(l => $card(l) && $card(l).textContent.includes('tmpl__shuttle__pglv__')) && document.querySelector('[data-route-filled]').textContent.includes('0 of 4 filled') && !$card('SMS body') && !$card('Email body');"));
  check("全空的线：Preview 写 guests get the shared text only、没有追加块；邮件和客人页都在", await evaluate("const a = document.querySelector('aside'); return a.textContent.includes('guests get the shared text only') && !a.querySelector('[data-preview-extras]') && !!a.querySelector('[data-preview=email]') && !!a.querySelector('[data-preview=guest]');"));
  // Route-Specific Information 不限行数（Annie：「Route-Specific Information 不设上限吧」）
  for (let i = 0; i < 4; i++) {
    await evaluate("$btn('+ Add line', $card('Route-Specific Information')).click();");
    await sleep(80);
  }
  check("Route-Specific Information 加到 5 行仍能 + Add line，没有 Max 提示", await evaluate("const c = $card('Route-Specific Information'); return c.querySelectorAll('input').length === 5 && !!$btn('+ Add line', c) && !c.textContent.includes('Max');"));
  await evaluate("const ins = $card('Route-Specific Information').querySelectorAll('input'); ['Line one','Line two','Line three','Line four','Line five'].forEach((v, i) => $setValue(ins[i], v));");
  await sleep(150);
  check("Preview 追加块：标题用改过的 Good to know、5 行都在（邮件 + 客人页）", await evaluate("const x = [...document.querySelectorAll('aside [data-preview-extras]')]; return x.length === 2 && x.every(e => e.textContent.includes('Good to know') && e.querySelectorAll('li').length === 5);"));
  before = (await mockLog()).length;
  await evaluate("$btn('Save', $card('Route-Specific Information')).click();");
  shSaves = await waitSaves(before, 1);
  check("存 Route-Specific Information：键 = tmpl__shuttle__pglv__route_info，5 行一行一条", shSaves.length === 1 && shSaves[0].body.key === "tmpl__shuttle__pglv__route_info" && shSaves[0].body.value === "Line one\nLine two\nLine three\nLine four\nLine five", JSON.stringify(shSaves.map((x) => x.body)));
  await evaluate("$setValue($card('Google Maps URL').querySelector('textarea'), 'maps.google.com/page');");
  await sleep(150);
  check("链接不是 http(s)：卡片提示客人看不到（不拦）；Preview 不出这个链接", await evaluate("return !!$card('Google Maps URL').querySelector('[data-url-warn]') && !document.querySelector('aside [data-preview=email] [data-preview-extras]').textContent.includes('Google Maps');"));
  await evaluate("$setValue($card('Google Maps URL').querySelector('textarea'), 'https:\\\\x');");
  await sleep(150);
  check("没有主机名的链接（https:\\x）也提示 Must start with https://", await evaluate("const w = $card('Google Maps URL').querySelector('[data-url-warn]'); return !!w && w.textContent.includes('Must start with https://');"));
  await evaluate("$setValue($card('Google Maps URL').querySelector('textarea'), 'https://maps.app.goo.gl/page');");
  await sleep(150);
  check("改成 https：提示消失；Preview 出链接，文字用默认 Google Maps（标签清空了）", await evaluate("return !$card('Google Maps URL').querySelector('[data-url-warn]') && document.querySelector('aside [data-preview=email] [data-preview-extras]').textContent.includes('Google Maps');"));
  before = (await mockLog()).length;
  await evaluate("$btn('Save', $card('Google Maps URL')).click();");
  shSaves = await waitSaves(before, 1);
  await sleep(150);
  check("存 Google Maps URL：键 = tmpl__shuttle__pglv__maps_url；药丸出灰点、Group 行 1 with extras、2 of 4 filled", shSaves.length === 1 && shSaves[0].body.key === "tmpl__shuttle__pglv__maps_url" && (await evaluate("const b = [...document.querySelectorAll('button[aria-pressed][title]')].find(b => b.title.includes('(PGLV)')); const g = [...document.querySelectorAll('button[aria-expanded]')].find(b => (b.getAttribute('aria-label') || '').startsWith('Page:')); return !!b.querySelector('[data-has-extras]') && g.textContent.includes('1 with extras') && document.querySelector('[data-route-filled]').textContent.includes('2 of 4 filled');")), JSON.stringify(shSaves.map((x) => x.body)));
  await evaluate("$btn('Expand all').click();");
  await sleep(150);
  check("Expand all：8 颗药丸；BCRT 4 格都填了有灰点；Boulder City 用接口自带的 color #9d98ae", (await evaluate(`return ${pillsOf}.length;`)) === 8 && (await evaluate("const b = [...document.querySelectorAll('button[aria-pressed][title]')].find(b => b.title.includes('(BCRT)')); return !!b.querySelector('[data-has-extras]');")) && (await style("BCRT", "borderTopColor")) === "rgb(157, 152, 174)");
  check("Products 没设颜色的 Group 用灰 #c8cdd3；没设方向的药丸是虚线空心", (await style("BZSO", "borderTopColor")) === "rgb(200, 205, 211)" && (await style("BZND", "borderTopStyle")) === "dashed");
  await evaluate("[...document.querySelectorAll('button[aria-pressed][title]')].find(b => b.title.includes('(BZSO)')).click();");
  await sleep(200);
  check("BZ Summer：GET 时才建的 key，用接口给的值当初始值", await evaluate("return $card('Route-Specific Information').querySelector('input').value === 'BZ summer line (value only from the products API)' && $card('Route-Specific Information').textContent.includes('tmpl__shuttle__bzso__route_info');"));
  await evaluate("[...document.querySelectorAll('button[aria-pressed][title]')].find(b => b.title.includes('(BZND)')).click();");
  await sleep(200);
  check("接口给的产品 error 照原话红字显示", await evaluate("return document.body.textContent.includes('This product code is not set up for sending.');"));
  await evaluate("$btn('Collapse all').click();");
  await sleep(150);
  check("Collapse all：一颗药丸都不显示", (await evaluate(`return ${pillsOf}.length;`)) === 0);
  await evaluate("window.$setValue(document.querySelector('input[aria-label=\"Search routes\"]'), 'bryce');");
  await sleep(200);
  check("搜索 bryce：只剩名字里有 Bryce 的药丸，有结果的 Group 自动展开", (await evaluate(pillTexts)).join("|") === "Page to Bryce Canyon|Bryce Canyon to Page|Bryce Canyon Area to Zion National Park · Summer|Bryce Canyon Area to Zion National Park · Winter", JSON.stringify(await evaluate(pillTexts)));
  await evaluate("window.$setValue(document.querySelector('input[aria-label=\"Search routes\"]'), 'zzz-no-such');");
  await sleep(200);
  check("没有匹配：写 No route matches.", await evaluate("return document.body.textContent.includes('No route matches.');"));
  check("Shuttle 的 How to use（6 条）：三个公共标签、不限行数、Route section labels、只有公共三格空着才拦", await evaluate("const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Shuttle')); return !!d && d.querySelectorAll('li').length === 6 && d.textContent.includes('shared by all shuttle routes') && d.textContent.includes('as many lines as you need') && d.textContent.includes('Route section labels') && d.textContent.includes('Empty route extras never stop a send');"));
  check("没有 Clone 入口", await evaluate("return ![...document.querySelectorAll('button, select, [aria-label]')].some(e => /clone/i.test(e.textContent + (e.getAttribute('aria-label') || '')));"));
  // 新接口不是 404 的错误：红字 + Retry，不回退到旧面板、不出标签
  await ctl({ shuttleProductsFail: 500 });
  await openPage(`${APP}/settings/content-studio`);
  await h();
  await evaluate("$open('Shuttle');");
  await waitFor("document.body.textContent.includes('Could not load Shuttle text')");
  check("新接口 500：写 Could not load Shuttle text + Retry，不退回旧面板、没有标签", await evaluate("return !!$btn('Retry') && !document.body.textContent.includes('+ Add route') && document.querySelectorAll('[role=tab]').length === 0;"));
  await ctl({ shuttleProducts: false, shuttleProductsFail: 0 });

  // ── 门票新建团（G190）：+ New tour（Name + Code）、✎ Edit tour（Name / SMS name / Short name / Active）──
  const tixPills = "[...document.querySelectorAll('[aria-label=Tour] button')].map(b => b.textContent)";
  const openTixGuest = async () => {
    await openPage(`${APP}/settings/content-studio`);
    await h();
    await evaluate("$open('Tickets Reminder');");
    await sleep(200);
    await evaluate("$tab('Guest Page');");
    await waitFor("$card('Prepare for Your Tour')");
  };
  await ctl({ tixTypes: 403 });
  await openTixGuest();
  await sleep(500);
  check("开关没放给我（403）：照旧 15 个团，没有新建 / 编辑入口", await evaluate(`return ${tixPills}.length === 15 && !$btn('+ New tour') && !$btn('✎ Edit tour');`));
  // 其他错误（含 404）：不再静默退回写死名单——照后端原话报错 + Retry，console.error。
  await ctl({ tixTypes: 0 });
  await openTixGuest();
  await waitFor("document.body.textContent.includes('Could not load the tours')");
  check("门票团接口 404：报错写后端原话 + Retry，不退回写死的 15 个团", await evaluate(`return document.body.textContent.includes('Could not load the tours: Not Found') && ${tixPills}.length === 0 && !!$btn('Retry');`), JSON.stringify(await evaluate(`return ${tixPills};`)));
  check("门票团接口 404：console.error 记了一条", await evaluate("return (window.__csErrors || []).some((m) => m.includes('Could not load the ticket tours'));"));
  await ctl({ tixTypes: 500 });
  await evaluate("$btn('Retry').click();");
  await sleep(500);
  check("门票团接口 500：Retry 后仍报错、不退回写死名单", await evaluate(`return document.body.textContent.includes('Could not load the tours:') && ${tixPills}.length === 0;`));
  await ctl({ tixTypes: 200 });
  await evaluate("$btn('Retry').click();");
  await waitFor("$btn('+ New tour')");
  check("接口恢复后 Retry：团列表和 + New tour 出来", await evaluate(`return ${tixPills}.length > 15;`));
  await openTixGuest();
  await waitFor("$btn('+ New tour')");
  check("接口通：现有团照旧用短名、停用的团写 · Off，最后有 + New tour 和 ✎ Edit tour", await evaluate(`const p = ${tixPills}; return p[0] === 'U-Antelope (Tsosie)' && p.includes('Rattlesnake (AACT) · Off') && p.includes('+ New tour') && p.includes('✎ Edit tour');`), JSON.stringify(await evaluate(`return ${tixPills};`)));
  check("现有团的内容卡片不变", await evaluate("return !!$card('Check-in location') && !!$card('Check-in minutes before tour time') && !!$card('Google Maps URL') && !!$card('Prepare for Your Tour');"));
  await evaluate("$btn('+ New tour').click();");
  await waitFor("document.querySelector('form[aria-label=\"New tour\"]')");
  const newForm = "document.querySelector('form[aria-label=\"New tour\"]')";
  check("新建表单只有 Name、Code 两格，写明 Code 建好不能改", await evaluate(`const f = ${newForm}; return f.querySelectorAll('input').length === 2 && f.textContent.includes("The code can't be changed after the tour is created");`));
  await evaluate(`$setValue(${newForm}.querySelectorAll('input')[0], 'ZZ Test Horseshoe Bend');`);
  check("Code 按 Name 自动填（小写、空格变 _）", (await evaluate(`return ${newForm}.querySelectorAll('input')[1].value;`)) === "zz_test_horseshoe_bend");
  await evaluate(`$setValue(${newForm}.querySelectorAll('input')[1], 'canyon_x');`);
  check("Create 是蓝色提交键", await evaluate(`return $btn('Create', ${newForm}).className.includes('bg-[#3b82f6]');`));
  before = (await mockLog()).length;
  await evaluate(`$btn('Create', ${newForm}).click();`);
  await waitFor(`${newForm}.querySelector('[role=alert]')`);
  check("Code 重复：表单下写后端的原因，填的内容不清空", await evaluate(`const f = ${newForm}; return f.querySelector('[role=alert]').textContent.includes('already used') && f.querySelectorAll('input')[0].value === 'ZZ Test Horseshoe Bend';`));
  await evaluate(`$setValue(${newForm}.querySelectorAll('input')[1], 'zz_test_horseshoe_bend');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Create', ${newForm}).click();`);
  await waitFor(`!${newForm}`);
  const tixPosts = await since(before, (e) => e.method === "POST" && e.path === "/api/settings/tix-tour-types");
  check("Create：POST {key, label}，只有这两项", tixPosts.length === 1 && JSON.stringify(tixPosts[0].body) === JSON.stringify({ key: "zz_test_horseshoe_bend", label: "ZZ Test Horseshoe Bend" }), JSON.stringify(tixPosts.map((e) => e.body)));
  check("新团按钮接在最后、直接选中，内容卡片和现有团一样（键名是新团的）", await evaluate("const sel = document.querySelector('[aria-label=Tour] button[aria-pressed=true]'); return sel.textContent === 'ZZ Test Horseshoe Bend' && $card('Check-in location').textContent.includes('tmpl__tix__zz_test_horseshoe_bend__checkin_location') && !!$card('Check-in minutes before tour time') && !!$card('Prepare for Your Tour');"));
  await evaluate("$setValue($card('Check-in location').querySelector('textarea'), 'ZZ lobby');");
  before = (await mockLog()).length;
  await evaluate("$btn('Save', $card('Check-in location')).click();");
  saves = await waitSaves(before, 1);
  check("新团的内容卡片能保存（后端已种 key）", saves[0]?.body.key === "tmpl__tix__zz_test_horseshoe_bend__checkin_location" && (await evaluate("return $card('Check-in location').textContent.includes('Saved');")), JSON.stringify(saves.map((x) => x.body)));
  await evaluate("$setValue($card('Check-in minutes before tour time').querySelector('textarea'), '45');");
  before = (await mockLog()).length;
  await evaluate("$btn('Save', $card('Check-in minutes before tour time')).click();");
  saves = await waitSaves(before, 1);
  check("新团的 Check-in minutes 也能保存（不 404）", await evaluate("return $card('Check-in minutes before tour time').textContent.includes('Saved');"));
  await evaluate("$btn('✎ Edit tour').click();");
  await waitFor("document.querySelector('form[aria-label=\"Edit tour\"]')");
  const editForm = "document.querySelector('form[aria-label=\"Edit tour\"]')";
  check("Edit tour：Code 只显示，Name / SMS name / Short name / Active 四项", await evaluate(`const f = ${editForm}; return f.textContent.includes('zz_test_horseshoe_bend') && f.textContent.includes("(code can't be changed)") && f.querySelectorAll('input[type=text]').length === 3 && !!f.querySelector('input[type=checkbox]');`));
  check("SMS name：灰字真实例子 + 说明客人看到的名字、不写供应商", await evaluate(`const f = ${editForm}; const i = f.querySelectorAll('input[type=text]'); return i[1].placeholder === 'e.g. Upper Antelope Canyon Tour' && f.textContent.includes("The tour name guests see on their ticket (SMS and confirmation page). Don't include the supplier name.") && f.textContent.includes('Name: Upper Antelope Canyon – Chief Tsosie Tours → guests see: Upper Antelope Canyon Tour');`));
  check("Short name 灰字 e.g. U-TC；写明填齐哪几项才进发送页", await evaluate(`const f = ${editForm}; return f.querySelectorAll('input[type=text]')[2].placeholder === 'e.g. U-TC' && f.textContent.includes('The tour shows in the Tour list on Tickets Reminder — Send once SMS name, Short name, Check-in location and Google Maps URL are filled in.');`));
  await evaluate(`const i = ${editForm}.querySelectorAll('input[type=text]'); $setValue(i[1], 'ZZ Horseshoe Bend Tour'); $setValue(i[2], 'ZZ-HB');`);
  await evaluate(`${editForm}.querySelector('input[type=checkbox]').click();`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${editForm}).click();`);
  await waitFor(`!${editForm}`);
  const tixPatches = await since(before, (e) => e.method === "PATCH");
  check("Edit Save：只 PATCH 改了的项（不带 key / label）", tixPatches.length === 1 && JSON.stringify(tixPatches[0].body) === JSON.stringify({ sms_label: "ZZ Horseshoe Bend Tour", abbr: "ZZ-HB", is_active: false }), JSON.stringify(tixPatches.map((e) => e.body)));
  // 置顶 100「No Cfm # needed」（Annie 2026-11-07「同意全部推荐-动手」，小字 B）：Active 旁同样式，跟 Save 一起存，点一下不存
  await evaluate("$btn('✎ Edit tour').click();");
  await waitFor(`!!${editForm}`);
  const noCfmBox = `[...${editForm}.querySelectorAll('label')].find(l => l.textContent.trim() === 'No Cfm # needed')`;
  check("Edit tour：有 No Cfm # needed 勾选（默认没勾），小字 B 原句", await evaluate(`const l = ${noCfmBox}; return !!l && !l.querySelector('input').checked && ${editForm}.textContent.includes('Orders for this tour are sent without a Cfm #. The reminder email shows the check-in instructions instead of a Confirmation #.');`));
  check("No Cfm # needed 和 Active 同样式", await evaluate(`const a = [...${editForm}.querySelectorAll('label')].find(l => l.textContent.trim() === 'Active'); const b = ${noCfmBox}; const sa = getComputedStyle(a), sb = getComputedStyle(b); return sa.fontSize === sb.fontSize && sa.color === sb.color;`));
  before = (await mockLog()).length;
  await evaluate(`${noCfmBox}.querySelector('input').click();`);
  await sleep(400);
  check("勾上不马上存（等 Save）", (await since(before, (e) => e.method === "PATCH")).length === 0);
  await evaluate(`$btn('Save', ${editForm}).click();`);
  await waitFor(`!${editForm}`);
  const noCfmPatches = await since(before, (e) => e.method === "PATCH");
  check("Save：PATCH 只带 {skip_confirmation_no:true}", noCfmPatches.length === 1 && JSON.stringify(noCfmPatches[0].body) === JSON.stringify({ skip_confirmation_no: true }), JSON.stringify(noCfmPatches.map((e) => e.body)));
  await evaluate("$btn('✎ Edit tour').click();");
  await waitFor(`!!${editForm}`);
  check("再打开：No Cfm # needed 已勾", await evaluate(`return ${noCfmBox}.querySelector('input').checked;`));
  if (process.env.CS_SHOT) {
    const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    require("fs").writeFileSync(process.env.CS_SHOT, Buffer.from(shot.data, "base64"));
  }
  await evaluate(`$btn('Cancel', ${editForm}).click();`);
  await waitFor(`!${editForm}`);
  check("How to use 有 Edit tour 的 No Cfm # needed 句（B 版原句），排在 Cancel only undoes … 后面", await evaluate(`const t = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Content Studio')); const li = [...t.querySelectorAll('li')].map(l => l.textContent); const i = li.indexOf('Cancel only undoes changes you have not saved.'); return i >= 0 && li[i + 1] === "Tickets Reminder → ✎ Edit tour: tick No Cfm # needed for a tour whose guests don't get a confirmation number (for example the two Hogan Upper Antelope tours). Its orders are sent without a Cfm #, and the reminder email shows the check-in instructions instead. Click Save.";`));
  check("停用后按钮写 · Off，没有删除按钮", await evaluate(`return ${tixPills}.includes('ZZ Test Horseshoe Bend · Off') && ![...document.querySelectorAll('button')].some(b => /delete/i.test(b.textContent));`));
  await ctl({ tixTypes: 403 });

  // ── 128 / G299 Guest Page 整页就地编辑（Annie 2026-11-13「动手」；后端 d2 task/g299-guest-page-edit，mock）──
  {
    const GD = "document.querySelector('iframe[title=\"Guest page\"]').contentDocument";
    const G3 = `
window.$gd = () => ${GD};
window.$gk = (k) => $gd().querySelector('[data-tmpl-key="' + k + '"]');
window.$gp = () => document.querySelector('[data-guest-popup]');
window.$gpBtn = (t) => [...$gp().querySelectorAll('button')].find(b => b.textContent.trim() === t);
window.$gstatus = () => document.querySelector('[data-guest-status]').textContent.trim();
window.$gbtn = (t) => [...document.querySelectorAll('[data-guest-toolbar] button')].find(b => b.textContent.trim() === t);
window.$gtype = (v) => { const ta = $gp().querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, v); ta.dispatchEvent(new Event('input', { bubbles: true })); };
`;
    const previews = async (before) => since(before, (e) => e.path === "/api/template-settings/preview" && e.body?.module === "tc");
    const lastPreview = async (before) => { const p = await previews(before); return p[p.length - 1]?.body; };
    const frameReady = (extra = "true") => waitFor(`(() => { const d = ${GD}; return !!d && !!d.querySelector('[data-tmpl-key]') && d.documentElement.hasAttribute('data-cs-mode') && (${extra}); })()`, 20000);
    const G = (k) => `tmpl__global__tc_guest_${k}`;
    const UA = "upper_antelope";

    await goto(`${APP}/settings/content-studio`);
    await waitFor("document.body.textContent.includes('Tour Confirmation') && document.body.textContent.includes('Broadcasting')", 30000);
    await h();
    await evaluate(G3);
    await evaluate("$open('Tour Confirmation');");
    await sleep(200);
    let b4 = (await mockLog()).length;
    await evaluate("$tab('Guest Page');");
    check("128 打开 Guest Page：整页画出来", await frameReady());
    let pv = await lastPreview(b4);
    check("128 拉整页：POST preview {module tc, tab guest_page, tour_type upper_antelope, overrides {}}", pv && pv.tab === "guest_page" && pv.tour_type === UA && JSON.stringify(pv.overrides) === "{}", JSON.stringify(pv));
    check("128 SA-1：iframe 只用 srcdoc + sandbox=\"allow-same-origin\"（没有 allow-scripts / popups / forms）", await evaluate("const f = document.querySelector('iframe[title=\"Guest page\"]'); return f.getAttribute('sandbox') === 'allow-same-origin' && !f.getAttribute('src') && f.srcdoc.length > 100;"));
    check("128 SA-1：父页面里没有客人页的 HTML（没把 iframe 内容抄出来）", await evaluate("return !document.querySelector('main .gf-card, main [data-tmpl-key]');"));
    check("128 整页编辑不分栏：右边的 Preview 面板不出", await evaluate("return ![...document.querySelectorAll('span')].some(s => s.textContent.trim() === 'Preview only — not actual rendering' && s.getBoundingClientRect().height > 0);"));
    check("128 看的状态：Viewing — this is what guests see、只有 Edit（没有 Save / Discard）", await evaluate("return document.querySelector('[data-guest-mode]').textContent === 'Viewing — this is what guests see' && !!$gbtn('Edit') && !$gbtn('Save') && !$gbtn('Discard');"));
    check("128 看的状态：没有虚线框、没有 + Add line / ↑↓", await evaluate("const d = $gd(); return d.documentElement.getAttribute('data-cs-mode') === 'view' && getComputedStyle($gk('" + G("pu_sms_head") + "')).outlineStyle === 'none' && !d.querySelector('.cs-add, .cs-mv');"));
    check("128 看的状态：已回复提示 / 改期弹窗 / 上次留言不出；选餐区和 Lunch 弹窗出、带小标签", await evaluate("const d = $gd(); const vis = (n) => getComputedStyle(d.querySelector('[data-preview-state=' + n + ']')).display !== 'none'; const tag = (n) => getComputedStyle(d.querySelector('[data-preview-state=' + n + ']'), '::before').content; return !vis('already_submitted') && !vis('date_modal') && !vis('last_update') && vis('lunch') && vis('lunch_warn') && tag('lunch').includes('shown after the guest clicks YES') && tag('lunch_warn').includes('Popup — shown on Submit');"));
    check("128 看的状态：点字没反应（不弹框）", await evaluate("$gk('" + G("pu_sms_head") + "').click(); await new Promise(r => setTimeout(r, 200)); return !$gp();"));
    check("128 SA-1：存的字里的 <img onerror> 在沙箱里不跑（Bryce & Zion 稍后再查一次）", await evaluate("return window.__pwned === undefined;"));

    // ── 149 / G320 Sample pickup（后端 a8f0ce4a；Annie 11-20 9-1 A / 9-2 A，11-23「同意，动手」）──
    {
      const SP = "document.querySelector('[data-sample-pickup-select]')";
      const frameHas = (js) => waitFor(`(() => { const d = ${GD}; return !!d && (${js}); })()`, 20000);
      check("G320 Sample pickup 下拉：在团按钮那一行、不在 Tour 按钮组里，用全站下拉（不是原生 select）", await waitFor(`!!${SP}`) && (await evaluate(`const b = ${SP}; return $isSelectMenu(b) && !b.closest('[aria-label=Tour]') && document.querySelector('[data-sample-pickup]').textContent.includes('Sample pickup');`)));
      check("G320 下拉旁边灰字原话（Annie 选 B，同 preview 87）：From Settings › Pickup locations. Only changes this sample.", await evaluate("const h = document.querySelector('[data-sample-pickup] [data-sample-pickup-hint]'); return !!h && h.textContent.trim() === 'From Settings › Pickup locations. Only changes this sample.' && h.getBoundingClientRect().height > 0;"));
      check("G320 选项顺序：Default (出发站) / — Show as variable — / 各地点", JSON.stringify(await evaluate(`return (await $selOptions(${SP})).map(o => o.value + '=' + o.label);`)) === JSON.stringify(["=Default (Treasure Island)", "variable=— Show as variable —", "14=Treasure Island", "3=Aria", "23=Park MGM Hotel"]), JSON.stringify(await evaluate(`return (await $selOptions(${SP})).map(o => o.value + '=' + o.label);`)));
      check("G320 默认：显示 Default (Treasure Island)；请求带 pickup_location \"\"；客人页是 TI + 真时间 6:14 AM、订单值是紫色虚线标签", (await evaluate(`return ${SP}.dataset.value === '' && ${SP}.textContent.includes('Default (Treasure Island)');`)) && pv && pv.pickup_location === "" && (await frameHas("d.querySelector('[data-sample-loc]')?.textContent === 'Treasure Island' && d.body.textContent.includes('6:14 AM') && !!d.querySelector('.gf-var[data-sample-var=order_number]') && getComputedStyle(d.querySelector('.gf-var')).borderStyle === 'dashed'")));
      b4 = (await mockLog()).length;
      await evaluate(`return $sel(${SP}, '23');`);
      check("G320 选 Park MGM：重拉一次（pickup_location \"23\"），客人页换成 Park MGM 的 Where to meet + 地图，时间变成标签", await frameHas("d.querySelector('[data-sample-loc]')?.textContent === 'Park MGM Hotel' && d.body.textContent.includes('Park MGM main lobby') && !!d.querySelector('[data-sample-map]') && !!d.querySelector('[data-sample-var=pickup_time]')") && (await lastPreview(b4))?.pickup_location === "23", JSON.stringify(await lastPreview(b4)));
      check("G320 换示例不算改动：没有 Not saved yet、没有 Save", await evaluate("return !$gstatus().includes('Not saved') && !$gbtn('Save');"));
      b4 = (await mockLog()).length;
      await evaluate(`return $sel(${SP}, 'variable');`);
      check("G320 — Show as variable —：接客地点 / 时间 / Where to meet 都是标签，地图是虚线框", await frameHas("!d.querySelector('[data-sample-loc]') && ['pickup_location','pickup_time','where_to_meet'].every(n => !!d.querySelector('.gf-var[data-sample-var=' + n + ']')) && !!d.querySelector('div.gf-var-box[data-sample-var=map]')") && (await lastPreview(b4))?.pickup_location === "variable");
      // Edit 状态点紫色标签：不弹编辑框（G299 只认 data-tmpl-key）
      await evaluate("$gbtn('Edit').click();");
      await frameReady(`${GD}.documentElement.getAttribute('data-cs-mode') === 'edit'`);
      check("G320 Edit 状态点紫色标签：不弹编辑框；标签不带 data-tmpl-key", await evaluate("const d = $gd(); const v = d.querySelector('[data-sample-var=pickup_location]'); v.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise(r => setTimeout(r, 250)); return !$gp() && ![...d.querySelectorAll('[data-sample-var]')].some(n => n.hasAttribute('data-tmpl-key'));"));
      await evaluate("$gbtn('Discard').click();");
      // 400 原话红字
      await ctl({ pickupGone: [3] });
      await evaluate(`return $sel(${SP}, '3');`);
      check("G320 选的地点已停用：400 原话红字写在下拉旁边（That pickup location is no longer in the list. Reload the page.）", await waitFor("document.querySelector('[data-sample-pickup-error]')?.textContent === 'That pickup location is no longer in the list. Reload the page.'") && (await evaluate("return getComputedStyle(document.querySelector('[data-sample-pickup-error]')).color === 'rgb(248, 113, 113)';")));
      await ctl({ pickupGone: [] });
      await evaluate(`return $sel(${SP}, '');`);
      check("G320 改回 Default：红字消失、回到 TI", await frameHas("d.querySelector('[data-sample-loc]')?.textContent === 'Treasure Island'") && (await waitFor("!document.querySelector('[data-sample-pickup-error]')")));
      check("G320 List view：不出 Sample pickup", await evaluate("$gbtn('List view').click(); await new Promise(r => setTimeout(r, 200)); const none = !document.querySelector('[data-sample-pickup]'); $gbtn('Page view').click(); return none;"));
      check("G320 How to use：Sample pickup 那句原话", await evaluate(`const d = [...document.querySelectorAll('details')].find(d => d.textContent.includes('How to use — Content Studio')); return [...d.querySelectorAll('li')].some(l => l.textContent === "The sample uses the tour bus departure stop with this tour's real pickup time. Pick another place in Sample pickup to see its directions and map, or Show as variable to see which parts change for each guest (purple tags). The choice is not saved.");`));
      await frameReady();
    }

    // ── Edit ──
    await evaluate("$gbtn('Edit').click();");
    await frameReady(`${GD}.documentElement.getAttribute('data-cs-mode') === 'edit'`);
    check("128 Edit：Editing + Discard + 蓝 Save（没改动时点不了）；Edit 键不是蓝的", await evaluate("const s = $gbtn('Save'); return document.querySelector('[data-guest-mode]').textContent === 'Editing' && !!$gbtn('Discard') && s.disabled && getComputedStyle(s).backgroundColor === 'rgb(59, 130, 246)';"));
    check("128 Edit：图例（Editable / Shared by all tours / Changed）", await evaluate("const l = document.querySelector('[data-guest-legend]').textContent; return l.includes('Editable (this tour)') && l.includes('Shared by all tours') && l.includes('Changed, not saved yet');"));
    check("128 Edit：共用字琥珀虚线、这个团的字蓝虚线", await evaluate("const gs = getComputedStyle($gk('" + G("pu_sms_head") + "')); const ts = getComputedStyle($gk('tmpl__tc__" + UA + "__reminders')); return gs.outlineStyle === 'dashed' && ts.outlineStyle === 'dashed' && gs.outlineColor.startsWith('rgba(245, 158, 11') && ts.outlineColor.startsWith('rgba(96, 165, 250');"), await evaluate("return getComputedStyle($gk('" + G("pu_sms_head") + "')).outlineColor + ' / ' + getComputedStyle($gk('tmpl__tc__" + UA + "__reminders')).outlineColor;"));
    check("128 Edit：平时看不到的块画出来，标 Shown …", await evaluate("const d = $gd(); return ['already_submitted', 'date_modal', 'last_update'].every(n => getComputedStyle(d.querySelector('[data-preview-state=' + n + ']')).display !== 'none') && getComputedStyle(d.querySelector('[data-preview-state=date_modal]'), '::before').content.includes('Shown when the guest clicks Modify');"));
    check("128 Edit：接客四步各有 ↑↓（第一步 ↑、最后一步 ↓ 灰的）", await evaluate("const m = [...$gd().querySelectorAll('[data-pickup-step] .cs-mv')]; return m.length === 4 && m[0].children[0].getAttribute('aria-disabled') === 'true' && m[3].children[1].getAttribute('aria-disabled') === 'true';"));
    check("128 Edit：+ Add line 灰绿 #6b8e74 实心白字；含餐团有 pickup / lunch / notes / submit 四处，没有门票框", await evaluate("const a = [...$gd().querySelectorAll('.cs-add')]; const cs = getComputedStyle(a[0]); return a.map(x => x.getAttribute('data-cs-add-slot')).join(',') === 'pickup,lunch,notes,submit' && cs.backgroundColor === 'rgb(107, 142, 116)' && cs.color === 'rgb(255, 255, 255)' && a[0].textContent === '+ Add line';"), await evaluate("return [...$gd().querySelectorAll('.cs-add')].map(x => x.getAttribute('data-cs-add-slot')).join(',');"));

    // 共用字：小框顶上有提醒
    await evaluate("$gk('" + G("pu_sms_head") + "').click();");
    await waitFor("$gp()");
    check("128 点共用字：小框顶上 Shared by all tours — changing it here changes every tour's page.、框里是原文、Apply / Cancel", await evaluate("const p = $gp(); return p.querySelector('[data-shared-warn]').textContent === \"Shared by all tours — changing it here changes every tour's page.\" && p.querySelector('textarea').value === 'Morning of your tour — SMS reminder' && !!$gpBtn('Apply') && !!$gpBtn('Cancel') && !$gpBtn('Remove line') && p.textContent.includes('Nothing is saved until you click Save.');"));
    check("128 SA-1：小框里的字是 textarea 的值（不是 HTML）", await evaluate("return $gp().querySelectorAll('strong, b').length === 0;"));
    await evaluate("$gpBtn('Cancel').click();");
    await sleep(100);
    // 这个团的字（一行一条的 <ul>）：没有提醒，标 one per line
    await evaluate("$gk('tmpl__tc__" + UA + "__reminders').querySelector('li').click();");
    await waitFor("$gp()");
    check("128 点只管这个团的字：没有共用提醒，标 — one per line", await evaluate("const p = $gp(); return !p.querySelector('[data-shared-warn]') && p.textContent.includes('— one per line') && p.querySelector('textarea').value === 'Bring a photo ID.\\nWear good shoes.';"));
    await evaluate("$gtype('Bring a photo ID.\\nWear good shoes.\\nZZ Test no pets');");
    b4 = (await mockLog()).length;
    await evaluate("$gpBtn('Apply').click();");
    check("128 Apply：小框关掉、红字 Not saved yet · 1 change", await waitFor("!$gp() && $gstatus() === 'Not saved yet · 1 change'"));
    check("128 Apply：红字是红色、Save 能点", await evaluate("return getComputedStyle(document.querySelector('[data-guest-status] span')).color === 'rgb(248, 113, 113)' && !$gbtn('Save').disabled;"));
    await frameReady(`(${GD}.body.textContent.includes('ZZ Test no pets'))`);
    pv = await lastPreview(b4);
    check("128 Apply 后带草稿重拉整页（overrides 只有改过的键）", pv && JSON.stringify(Object.keys(pv.overrides)) === JSON.stringify([`tmpl__tc__${UA}__reminders`]) && pv.overrides[`tmpl__tc__${UA}__reminders`].endsWith("ZZ Test no pets"), JSON.stringify(pv));
    check("128 改过的地方淡黄底", await evaluate("return getComputedStyle($gk('tmpl__tc__" + UA + "__reminders')).backgroundColor === 'rgb(254, 243, 199)';"));

    // ↑↓ 调接客顺序（mock 里存的是 sms,location,checkin,notsure —— 前面 Global 那段存过）
    await evaluate("$gd().querySelectorAll('[data-pickup-step] .cs-mv')[1].children[0].click();");
    check("128 ↑：第二步换到第一，2 changes", await waitFor("$gstatus() === 'Not saved yet · 2 changes'"));
    await frameReady(`[...${GD}.querySelectorAll('[data-pickup-step]')][0].getAttribute('data-pickup-step') === 'location'`);
    check("128 ↑ 之后整页按新顺序画（location 在前）", await evaluate("return [...$gd().querySelectorAll('[data-pickup-step]')].map(e => e.getAttribute('data-pickup-step')).join(',') === 'location,sms,checkin,notsure';"));

    // + Add line：This tour only（默认）
    await evaluate("$gd().querySelector('[data-cs-add-slot=pickup]').click();");
    await waitFor("$gp()");
    check("128 + Add line 小框：Add a line — Pickup box、默认 This tour only、没有共用提醒", await evaluate("const p = $gp(); return p.textContent.includes('Add a line — Pickup box') && p.querySelector('input[value=tour]').checked && !p.querySelector('[data-shared-warn]') && p.textContent.includes('Looks the same as the text around it.');"));
    await evaluate("$gtype('ZZ Test tour line');");
    await evaluate("$gpBtn('Apply').click();");
    await frameReady(`!!${GD}.querySelector('[data-tmpl-key="tmpl__tc__${UA}__add_pickup_1"]:not([data-empty])')`);
    check("128 加一句（只这个团）：存进 tmpl__tc__upper_antelope__add_pickup_1、蓝框、3 changes", await evaluate("const e = $gk('tmpl__tc__" + UA + "__add_pickup_1'); return e.textContent === 'ZZ Test tour line' && getComputedStyle(e).outlineColor.startsWith('rgba(96, 165, 250') && $gstatus() === 'Not saved yet · 3 changes';"));
    // 第二句：All tours（出共用提醒）
    await evaluate("$gd().querySelector('[data-cs-add-slot=pickup]').click();");
    await waitFor("$gp()");
    await evaluate("$gp().querySelector('input[value=global]').click();");
    await sleep(100);
    check("128 + Add line 选 All tours：出 Shared by all tours — this line shows on every tour's page.", await evaluate("return $gp().querySelector('[data-shared-warn]')?.textContent === \"Shared by all tours — this line shows on every tour's page.\";"));
    await evaluate("$gtype('ZZ Test shared line');");
    await evaluate("$gpBtn('Apply').click();");
    await frameReady(`!!${GD}.querySelector('[data-tmpl-key="${G("add_pickup_1")}"]:not([data-empty])')`);
    check("128 满 2 句：+ Add line 换成 2 lines added — the most for this part.；共用那句琥珀框", await evaluate("const a = $gd().querySelector('[data-add-slot=pickup]'); return !a.querySelector('.cs-add') && a.textContent.includes('2 lines added — the most for this part.') && getComputedStyle($gk('" + G("add_pickup_1") + "')).outlineColor.startsWith('rgba(245, 158, 11');"));
    // 点加出来的句子：Remove line
    await evaluate("$gk('" + G("add_pickup_1") + "').click();");
    await waitFor("$gp()");
    check("128 点加出来的句子：有 Remove line、有共用提醒", await evaluate("return !!$gpBtn('Remove line') && !!$gp().querySelector('[data-shared-warn]');"));
    await evaluate("$gpBtn('Remove line').click();");
    check("128 Remove line：回到 3 changes、又出 + Add line", await waitFor(`$gstatus() === 'Not saved yet · 3 changes' && !!${GD}.querySelector('[data-cs-add-slot=pickup]')`));

    // 选餐区 / Lunch 弹窗的字能改
    await evaluate("$gk('" + G("lunch_warn_title") + "').click();");
    await waitFor("$gp()");
    check("128 Lunch Selection Incomplete 弹窗标题能点开改（共用提醒、Can't be blank.）", await evaluate("const p = $gp(); return p.querySelector('textarea').value === '⚠ Lunch Selection Incomplete' && !!p.querySelector('[data-shared-warn]') && p.textContent.includes(\"Can't be blank.\");"));
    await evaluate("$gpBtn('Cancel').click();");
    await evaluate("$gk('" + G("lunch_hint") + "').click();");
    await waitFor("$gp()");
    check("128 选餐提示：框里是原文（{qty} 没被换掉）+ 说明", await evaluate("const p = $gp(); return p.querySelector('textarea').value.includes('<strong>{qty}</strong>') && p.textContent.includes('{qty} is replaced with the party size.');"));
    await evaluate("$gpBtn('Cancel').click();");

    // Save：只存改过的、逐个 POST，绿字 Saved，回到看的状态
    b4 = (await mockLog()).length;
    await evaluate("$gbtn('Save').click();");
    let sv = await waitSaves(b4, 3);
    const keys = sv.map((e) => e.body.key).sort();
    check("128 Save：只 POST 改过的 3 个键（reminders、pickup_order、add_pickup_1）", JSON.stringify(keys) === JSON.stringify([G("pickup_order"), `tmpl__tc__${UA}__add_pickup_1`, `tmpl__tc__${UA}__reminders`].sort()), JSON.stringify(sv.map((e) => e.body)));
    check("128 Save 成功：绿字 Saved、回到看的状态", await waitFor("$gstatus() === 'Saved' && document.querySelector('[data-guest-mode]').textContent === 'Viewing — this is what guests see'") && (await evaluate("return getComputedStyle(document.querySelector('[data-guest-status] span')).color === 'rgb(34, 197, 94)';")));
    await frameReady(`${GD}.documentElement.getAttribute('data-cs-mode') === 'view'`);
    check("128 存好后看的状态：加的那句客人能看到、没有框", await evaluate("const e = $gk('tmpl__tc__" + UA + "__add_pickup_1'); return e.textContent === 'ZZ Test tour line' && getComputedStyle(e).outlineStyle === 'none' && !$gd().querySelector('.cs-add');"));

    // 存失败：Lunch 弹窗正文去掉 {count}、标题存空 ⇒ 后端 400，红字照原话
    await evaluate("$gbtn('Edit').click();");
    await frameReady(`${GD}.documentElement.getAttribute('data-cs-mode') === 'edit'`);
    await evaluate("$gk('" + G("lunch_warn_body") + "').click();");
    await waitFor("$gp()");
    check("128 Lunch 弹窗正文：说明要留 {count}", await evaluate("return $gp().textContent.includes('Keep {count} in the text');"));
    await evaluate("$gtype('Some guests have no lunch.');");
    await evaluate("$gpBtn('Apply').click();");
    await frameReady(`$gstatus() === 'Not saved yet · 1 change'`);
    await evaluate("$gk('" + G("lunch_warn_title") + "').click();");
    await waitFor("$gp()");
    await evaluate("$gtype('');");
    await evaluate("$gpBtn('Apply').click();");
    await waitFor("$gstatus() === 'Not saved yet · 2 changes'");
    await evaluate("$gbtn('Save').click();");
    check("128 存失败：红框 Not saved: + 后端原话（{count}、不能空），留在编辑状态", await waitFor("!!document.querySelector('[data-guest-error]')") && (await evaluate("const t = document.querySelector('[data-guest-error]').textContent; return t.includes('Not saved:') && t.includes('Keep {count} in the text — it is replaced with the number of guests.') && t.includes(\"This text can't be blank — guests need it in the Lunch Selection Incomplete dialog.\") && document.querySelector('[data-guest-mode]').textContent === 'Editing' && $gstatus() === 'Not saved yet · 2 changes';")), await evaluate("return document.querySelector('[data-guest-error]')?.textContent;"));

    // 换团被拦：Stay / Discard
    const pill = (t) => `[...document.querySelectorAll('[data-tc-guest-editor] [aria-label=Tour] button')].find(b => b.textContent === ${JSON.stringify(t)})`;
    await evaluate(`${pill("Hoover Dam")}.click();`);
    check("128 有没存的改动时换团：拦下来（Save / Discard / Stay），还在 Upper Antelope", await waitFor("!!document.querySelector('[data-guest-guard]')") && (await evaluate(`const g = document.querySelector('[data-guest-guard]'); return g.textContent.includes('You have unsaved changes on this page.') && ['Save', 'Discard', 'Stay'].every(t => [...g.querySelectorAll('button')].some(b => b.textContent === t)) && ${pill("Upper Antelope")}.getAttribute('aria-pressed') === 'true';`)));
    await evaluate("[...document.querySelectorAll('[data-guest-guard] button')].find(b => b.textContent === 'Stay').click();");
    check("128 Stay：留下、改动还在", await waitFor("!document.querySelector('[data-guest-guard]') && $gstatus() === 'Not saved yet · 2 changes'"));
    await evaluate(`${pill("Hoover Dam")}.click();`);
    await waitFor("!!document.querySelector('[data-guest-guard]')");
    b4 = (await mockLog()).length;
    await evaluate("[...document.querySelectorAll('[data-guest-guard] button')].find(b => b.textContent === 'Discard').click();");
    check("128 Discard：换到 Hoover Dam、改动丢掉、回到看的状态", await waitFor(`${pill("Hoover Dam")}.getAttribute('aria-pressed') === 'true' && $gstatus() === '' && document.querySelector('[data-guest-mode]').textContent === 'Viewing — this is what guests see'`));
    await frameReady(`(${GD}.querySelector('[data-tour-badge]')?.textContent === 'hoover_dam')`);
    pv = await lastPreview(b4);
    check("128 Hoover Dam：重拉整页（tour_type hoover_dam、overrides 空）；没选餐区、没 Lunch 弹窗", pv?.tour_type === "hoover_dam" && JSON.stringify(pv.overrides) === "{}" && (await evaluate("return !$gd().querySelector('[data-preview-state=lunch], [data-preview-state=lunch_warn]');")), JSON.stringify(pv));

    // GC South：门票框有 + Add line；Bryce & Zion：存的 <img onerror> 不跑
    await evaluate(`${pill("GC South Rim")}.click();`);
    await frameReady(`(${GD}.querySelector('[data-tour-badge]')?.textContent === 'grand_canyon_south')`);
    await evaluate("$gbtn('Edit').click();");
    await frameReady(`${GD}.documentElement.getAttribute('data-cs-mode') === 'edit'`);
    check("128 GC South：门票框也有 + Add line（pickup,fee,lunch,notes,submit）", await evaluate("return [...$gd().querySelectorAll('.cs-add')].map(x => x.getAttribute('data-cs-add-slot')).join(',') === 'pickup,fee,lunch,notes,submit';"));
    await evaluate("$gbtn('Discard').click();");
    await evaluate(`${pill("Bryce & Zion")}.click();`);
    await frameReady(`(${GD}.querySelector('[data-tour-badge]')?.textContent === 'bryce_zion')`);
    await sleep(500);
    check("128 SA-1：Bryce & Zion 存的提醒里有 <img onerror>，沙箱里没跑", await evaluate("return !!$gd().querySelector('[data-tmpl-key=\"tmpl__tc__bryce_zion__reminders\"] img') && window.__pwned === undefined;"));
    await evaluate("$gbtn('Edit').click();");
    await frameReady(`${GD}.documentElement.getAttribute('data-cs-mode') === 'edit'`);
    check("128 空的按团字（Bryce 的 US residents 门票句）编辑状态出占位、能点开", await evaluate("const e = $gk('tmpl__tc__bryce_zion__park_fee_resident'); if (!e || getComputedStyle(e).display === 'none' || !getComputedStyle(e, '::before').content.includes('Empty — click to add text')) return false; e.click(); await new Promise(r => setTimeout(r, 200)); return !!$gp() && $gp().querySelector('textarea').value === '';"));
    await evaluate("$gpBtn('Cancel').click();");
    await evaluate("$gbtn('Discard').click();");

    // List view（Q4 A）：同一份草稿、同一个 Edit / Save；不在编辑状态只读；只列有字的；邮件的键不列
    await evaluate("$gbtn('List view').click();");
    await waitFor("!!document.querySelector('[data-guest-list]')");
    check("128 List view：只读、列这个团和共用的字，共用的标 Shared by all tours；空的、邮件的、接客顺序不列", await evaluate("const l = document.querySelector('[data-guest-list]'); const r = l.querySelector('[data-list-key=\"tmpl__tc__bryce_zion__reminders\"] textarea'); const s = l.querySelector('[data-list-key=\"" + G("submit_btn") + "\"]'); return !!r && r.readOnly && !!s && s.textContent.includes('Shared by all tours') && !l.querySelector('[data-list-key=\"tmpl__tc__bryce_zion__park_fee_resident\"]') && !l.querySelector('[data-list-key*=\"email_\"]') && !l.querySelector('[data-list-key=\"" + G("pickup_order") + "\"]') && !l.querySelector('[data-list-key*=\"upper_antelope\"]');"));
    await evaluate("$gbtn('Edit').click();");
    await sleep(100);
    await evaluate("const t = document.querySelector('[data-list-key=\"" + G("submit_btn") + "\"] textarea'); $setValue(t, 'Confirm my tour');");
    check("128 List view 编辑状态能打字，算进 Not saved yet、淡黄", await waitFor("$gstatus() === 'Not saved yet · 1 change'") && (await evaluate("const t = document.querySelector('[data-list-key=\"" + G("submit_btn") + "\"] textarea'); return !t.readOnly && getComputedStyle(t).backgroundColor === 'rgb(254, 243, 199)';")));
    await evaluate("$gbtn('Page view').click();");
    check("128 切回 Page view：同一份草稿（整页上 Submit 键已是新字、淡黄）", await frameReady(`(${GD}.querySelector('[data-tmpl-key="${G("submit_btn")}"]')?.textContent === 'Confirm my tour' && !!${GD}.querySelector('[data-tmpl-key="${G("submit_btn")}"][data-cs-chg]'))`));
    await evaluate("$gbtn('Discard').click();");
    await waitFor("$gstatus() === ''");

    // 整页拉不到（例如后端还没上）：红字原话 + Retry
    await ctl({ guestPreviewFail: "Unknown preview tab" });
    await evaluate(`${pill("Antelope X")}.click();`);
    check("128 整页拉不到：红字 Could not draw the guest page: + 原话、Retry", await waitFor("[...document.querySelectorAll('[data-guest-stage] [role=alert]')].some(a => a.textContent.includes('Could not draw the guest page: Unknown preview tab') && a.textContent.includes('Retry'))"));
    await ctl({ guestPreviewFail: "" });
    await evaluate("[...document.querySelectorAll('[data-guest-stage] [role=alert] button')].find(b => b.textContent === 'Retry').click();");
    check("128 Retry：画出来", await frameReady(`(${GD}.querySelector('[data-tour-badge]')?.textContent === 'antelope_x')`));

    // 手机宽度：整页不左右晃，Edit 照样能用
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await sleep(800);
    await evaluate("$gbtn('Edit').click();");
    await frameReady(`${GD}.documentElement.getAttribute('data-cs-mode') === 'edit'`);
    await evaluate("$gk('" + G("submit_btn") + "').click();");
    await waitFor("$gp()");
    check("128 手机：整页不左右晃、小框在屏幕里", await evaluate("const r = $gp().getBoundingClientRect(); return document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 && r.left >= 0 && r.right <= innerWidth + 1;"), await evaluate("const r = $gp().getBoundingClientRect(); return document.documentElement.scrollWidth + ' ' + r.left + ' ' + r.right;"));
    await evaluate("$gpBtn('Cancel').click();");
    check("G320 手机：Sample pickup 换到团按钮下面一行、不超出屏幕", await evaluate("const r = document.querySelector('[data-sample-pickup]').getBoundingClientRect(); const g = document.querySelector('[data-tc-guest-editor] [aria-label=Tour]').getBoundingClientRect(); return r.top >= g.bottom - 1 && r.left >= 0 && r.right <= innerWidth + 1 && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;"), await evaluate("return JSON.stringify(document.querySelector('[data-sample-pickup]')?.getBoundingClientRect());"));
    await evaluate("$gbtn('Discard').click();");
    await cdp("Emulation.clearDeviceMetricsOverride");
    await sleep(300);
    check("128 How to use 写了 Guest Page 的用法", await evaluate("return document.body.textContent.includes('Tour Confirmation → Guest Page: the page is drawn exactly as guests see it.');"));
  }

  // ── 权限 / 未登录 ──
  await ctl({ staff: true });
  await goto(`${APP}/settings/content-studio`);
  await waitFor("document.body.textContent.includes('Admin access required')");
  check("staff：Admin access required", true);

  // 手机版（Annie 2026-11-01 手机版规则）：不再左右晃；没选模块不放空预览框；选了模块预览排在编辑内容下面、How to use 上面
  await ctl({ staff: false });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await goto(`${APP}/settings/content-studio`);
  await waitFor("[...document.querySelectorAll('main button')].some(b => /Tour Confirmation/.test(b.textContent))", 30000);
  await sleep(300);
  check("手机：首页整页不左右晃", await evaluate("return document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;"));
  check("手机：首页没有空的预览框", await evaluate("return ![...document.querySelectorAll('span')].some(s => s.textContent.trim() === 'Preview' && s.getBoundingClientRect().height > 0);"));
  await evaluate("[...document.querySelectorAll('main button')].find(b => /Tour Confirmation/.test(b.textContent)).click();");
  await sleep(1500);
  check("手机：选了模块也不左右晃", await evaluate("return document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;"));
  check("手机：预览在 How to use 上面、宽度占满", await evaluate("const p = [...document.querySelectorAll('span')].find(s => s.textContent.trim() === 'Preview' && s.getBoundingClientRect().height > 0); const h = [...document.querySelectorAll('details')].find(d => /How to use/.test(d.textContent) && d.getBoundingClientRect().height > 0); return !!p && !!h && p.getBoundingClientRect().top < h.getBoundingClientRect().top && p.parentElement.parentElement.getBoundingClientRect().width > 340;"));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(300);
  check("电脑：照旧左右分栏", await evaluate("const p = [...document.querySelectorAll('span')].find(s => s.textContent.trim() === 'Preview' && s.getBoundingClientRect().height > 0); return !!p && p.getBoundingClientRect().left > innerWidth / 3;"));

  await ctl({ staff: false, fail401: true });
  await goto(`${APP}/settings/content-studio`);
  await waitFor("location.pathname === '/auth/login'");
  check("未登录跳旧后台登录页", (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=`));
  await ctl({ fail401: false });
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
