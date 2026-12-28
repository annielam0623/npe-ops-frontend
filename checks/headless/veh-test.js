// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /tickets-reminder/tracking。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const path = require("path");
const { dropChecks, dropJs } = require("./drop-helper");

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


// ── Settings → Vehicles 检查（拼在 harness-head.js 后面运行） ──
const dialog = "document.querySelector('[role=dialog]')";
const row = (id) => `document.querySelector('tr[data-id="${id}"]')`;
async function setFile(selector, file) {
  const { root } = await cdp("DOM.getDocument", { depth: -1, pierce: true });
  const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector });
  await cdp("DOM.setFileInputFiles", { nodeId, files: [`${__dirname.replace(/\\/g, "/")}/${file}`] });
}
async function since(before, filter) { return (await mockLog()).slice(before).filter(filter); }
async function waitReq(before, filter) {
  for (let i = 0; i < 40; i++) { const s = await since(before, filter); if (s.length) return s; await sleep(150); }
  return since(before, filter);
}
const addInput = (label) => `[...document.querySelectorAll('form label')].find(l => l.textContent.startsWith(${JSON.stringify(label)})).querySelector('input')`;
const searchBox = `document.querySelector('input[aria-label="Search vehicles"]')`;

async function run() {
  await goto(`${APP}/settings/vehicles`);
  await waitFor("document.body.textContent.includes('Sienna Van')");
  await helpers();
  check("车辆数和启用数", await evaluate("return document.body.textContent.includes('3 vehicles · 2 active');"));
  check("GPS / Open map（同一个网址下的当天临时链接入口）/ 座位 / 排车天数 / 状态", await evaluate(`return ${row(1)}.textContent.includes('Live GPS') && !!${row(1)}.querySelector('a[href="/tracking/vehicle-live?van=768"][target="_blank"]') && !${row(1)}.querySelector('a[href^="https://cloud.samsara.com"]') && ${row(1)}.textContent.includes('54') && ${row(1)}.textContent.includes('12 days') && ${row(2)}.textContent.includes('No GPS') && ${row(2)}.textContent.includes('1 day') && ${row(3)}.textContent.includes('Inactive') && !!$btn('Reactivate', ${row(3)});`));
  await evaluate(`$setValue(${searchBox}, 'sienna');`);
  await sleep(150);
  check("搜索车号和备注", await evaluate(`return document.querySelectorAll('tbody tr[data-id]').length === 1 && !!${row(3)};`));
  await evaluate(`$setValue(${searchBox}, '');`);

  // 新增
  await evaluate(`$setValue(${addInput("Vehicle number")}, 'ZZ 1');`);
  await evaluate(`$setValue(${addInput("Samsara")}, 'https://evil.example/x');`);
  let before = (await mockLog()).length;
  await evaluate("$btn('Add').click();");
  await waitFor("document.querySelector('[role=alert]')");
  check("新增：链接不对，显示后端原因、表单保留", (await evaluate("return document.querySelector('[role=alert]').textContent;")).includes("not a Samsara live-location link") && (await evaluate(`return ${addInput("Vehicle number")}.value;`)) === "ZZ 1");
  await evaluate(`$setValue(${addInput("Samsara")}, '');`);
  await evaluate(`$setValue(${addInput("Seats")}, '12');`);
  check("新增表单：Seats 后面一格 Caps，说明「Most seats it can take. Dispatch can add seats up to this.」", await evaluate(`const labs = [...document.querySelectorAll('form label')].map(l => l.textContent); const i = labs.findIndex(t => t.startsWith('Seats')); return labs[i + 1]?.startsWith('Caps') && labs[i + 1].includes('Most seats it can take. Dispatch can add seats up to this.');`));
  await evaluate(`$setValue(${addInput("Caps")}, '10');`);
  before = (await mockLog()).length;
  await evaluate("$btn('Add').click();");
  await waitFor("document.querySelector('[role=alert]')?.textContent.includes('Caps')");
  check("新增：Caps 比 Seats 少 ⇒ 红字照后端原文「Caps must be at least Seats (12).」，表单保留", (await evaluate("return document.querySelector('[role=alert]').textContent;")).includes("Caps must be at least Seats (12).") && (await evaluate(`return ${addInput("Caps")}.value;`)) === "10");
  await evaluate(`$setValue(${addInput("Caps")}, '14');`);
  before = (await mockLog()).length;
  await evaluate("$btn('Add').click();");
  const reqs = await waitReq(before, (e) => e.method === "POST");
  check("新增：送车号 / 链接 / 座位 / Caps / 备注", JSON.stringify(reqs[0]?.body) === '{"van_no":"ZZ 1","samsara_url":"","seats":"12","caps":"14","notes":""}', JSON.stringify(reqs[0]?.body));
  await waitFor("document.body.textContent.includes('✓ Added vehicle ZZ 1') && document.body.textContent.includes('4 vehicles · 3 active')");
  check("新增成功：提示、清空表单、列表刷新", await evaluate(`return ${addInput("Vehicle number")}.value === '' && document.body.textContent.includes('4 vehicles · 3 active');`));

  // 编辑（不改号）
  await evaluate(`$btn('Edit', ${row(2)}).click();`);
  await sleep(150);
  await evaluate(`$setValue(${row(2)}.querySelector('[aria-label=Note]'), 'ZZ note');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${row(2)}).click();`);
  let put = await waitReq(before, (e) => e.method === "PUT");
  check("编辑：整行送（座位、Caps 不漏）、不带 confirm_rename", JSON.stringify(put[0]?.body) === '{"van_no":"2657","samsara_url":"","seats":"","caps":"","notes":"ZZ note","custom":{"1":""}}', JSON.stringify(put[0]?.body));
  await waitFor(`!${row(2)}.querySelector('input') && ${row(2)}.textContent.includes('ZZ note')`);
  check("保存后回到显示状态", true);

  // 编辑：保存失败留在行里
  await evaluate(`$btn('Edit', ${row(2)}).click();`);
  await sleep(150);
  await evaluate(`$setValue(${row(2)}.querySelector('[aria-label="Samsara link"]'), 'http://x');`);
  await evaluate(`$btn('Save', ${row(2)}).click();`);
  await waitFor(`${row(2)}.querySelector('[role=alert]')`);
  check("保存失败：原因写在那一行、输入保留", (await evaluate(`return ${row(2)}.querySelector('[aria-label="Samsara link"]').value;`)) === "http://x");
  await evaluate(`$setValue(${searchBox}, 'zzz-no-match');`);
  await sleep(150);
  check("正在编辑的行不被搜索藏掉", await evaluate(`return !!${row(2)};`));
  await evaluate(`$setValue(${searchBox}, '');`);
  await evaluate(`$btn('Cancel', ${row(2)}).click();`);
  await sleep(150);
  check("Cancel 回到原值", await evaluate(`return !${row(2)}.querySelector('input') && ${row(2)}.textContent.includes('No GPS');`));

  // 改车号：先确认
  await evaluate(`$btn('Edit', ${row(1)}).click();`);
  await sleep(150);
  await evaluate(`$setValue(${row(1)}.querySelector('[aria-label="Vehicle number"]'), '  769 ');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${row(1)}).click();`);
  await waitFor(dialog);
  check("改车号先弹确认（说明旧追踪链接失效），还没发请求", (await evaluate(`return ${dialog}.textContent;`)).includes("Change vehicle 768 to 769?") && (await since(before, (e) => e.method === "PUT")).length === 0);
  await evaluate(`$btn('Change number', ${dialog}).click();`);
  put = await waitReq(before, (e) => e.method === "PUT");
  check("确认后带 confirm_rename: true（Caps 56 照送）", put[0]?.body.confirm_rename === true && put[0]?.body.seats === "54" && put[0]?.body.caps === "56", JSON.stringify(put[0]?.body));
  await waitFor(`!${dialog} && ${row(1)}.textContent.includes('769')`);
  check("改号成功：弹窗关、列表刷新", true);

  // ── Caps（Annie 2026-12-22「在vehicle那里加一列，显示caps」，样稿 TbAEXEeUz3mV69ayEQ82Xd v1797965448-9a4b ②）──
  check(
    "Caps 列紧跟 Seats，表头停留说明照样稿；Seats 表头说明改成 Default seats…",
    await evaluate("const th = [...document.querySelectorAll('thead th')].filter(t => !t.closest('[data-bulk-import]') && !t.closest('[data-action-log]')); const i = th.findIndex(t => t.textContent.trim() === 'Seats'); return th[i + 1]?.textContent.trim() === 'Caps' && th[i + 1].title === 'Most seats this vehicle can take. Dispatch can add seats for a day up to this number' && th[i].title === 'Default seats. Printed at the bottom of the bus manifest';"),
  );
  check("Caps 显示：769 = 56；2657 没设 = -；ZZ 1 = 14", await evaluate(`return ${row(1)}.querySelector('[data-veh-caps]').textContent.trim() === '56' && ${row(2)}.querySelector('[data-veh-caps]').textContent.trim() === '-' && [...document.querySelectorAll('tbody tr[data-id]')].find(tr => tr.textContent.includes('ZZ 1')).querySelector('[data-veh-caps]').textContent.trim() === '14';`));
  check("旧后端（这台车没有 caps 键）：Caps 显示 -", await evaluate(`return ${row(3)}.querySelector('[data-veh-caps]').textContent.trim() === '-';`));
  await evaluate(`$btn('Edit', ${row(1)}).click();`);
  await sleep(150);
  check("Edit：Seats 后面一格 Caps（值 56）", await evaluate(`const ins = [...${row(1)}.querySelectorAll('input')].map(i => i.getAttribute('aria-label')); return ins.indexOf('Caps') === ins.indexOf('Seats') + 1 && ${row(1)}.querySelector('[aria-label=Caps]').value === '56';`));
  await evaluate(`$setValue(${row(1)}.querySelector('[aria-label=Caps]'), '50');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${row(1)}).click();`);
  await waitFor(`${row(1)}.querySelector('[role=alert]')`);
  check("Edit：Caps 50 < Seats 54 ⇒ 那一行红字「Caps must be at least Seats (54).」，输入保留", (await evaluate(`return ${row(1)}.querySelector('[role=alert]').textContent;`)).includes("Caps must be at least Seats (54).") && (await evaluate(`return ${row(1)}.querySelector('[aria-label=Caps]').value;`)) === "50");
  // 后端已知行为（主窗口 12-22）：车有 Caps 时清空 Seats / Seats 调到高于 Caps ⇒ 400；红字照原文，staff 同一次 Save 一起改 Caps 就能存
  const seatsErr = async (seats, caps, msg) => {
    await evaluate(`$setValue(${row(1)}.querySelector('[aria-label=Seats]'), '${seats}'); $setValue(${row(1)}.querySelector('[aria-label=Caps]'), '${caps}');`);
    await evaluate(`$btn('Save', ${row(1)}).click();`);
    await waitFor(`${row(1)}.querySelector('[role=alert]')?.textContent.includes(${JSON.stringify(msg)})`, 5000);
    return (await evaluate(`return ${row(1)}.querySelector('[role=alert]')?.textContent || '';`)).includes(msg) && (await evaluate(`return ${row(1)}.querySelector('[aria-label=Seats]').value;`)) === String(seats);
  };
  check("Edit：有 Caps 56 时清空 Seats ⇒ 红字「Fill in Seats before Caps.」，输入保留", await seatsErr("", "56", "Fill in Seats before Caps."));
  check("Edit：Seats 调到 60 > Caps 56 ⇒ 红字「Caps must be at least Seats (60).」，输入保留", await seatsErr("60", "56", "Caps must be at least Seats (60)."));
  await evaluate(`$setValue(${row(1)}.querySelector('[aria-label=Seats]'), '50');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${row(1)}).click();`);
  put = await waitReq(before, (e) => e.method === "PUT");
  check("Edit：Seats 调低到 50（Caps 56）⇒ 存得了，不卡", put[0]?.body.seats === "50" && put[0]?.body.caps === "56" && (await waitFor(`!${row(1)}.querySelector('input')`, 5000)), JSON.stringify(put[0]?.body));
  await evaluate(`$btn('Edit', ${row(1)}).click();`);
  await sleep(150);
  await evaluate(`$setValue(${row(1)}.querySelector('[aria-label=Seats]'), '60'); $setValue(${row(1)}.querySelector('[aria-label=Caps]'), '60');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${row(1)}).click();`);
  put = await waitReq(before, (e) => e.method === "PUT");
  check("Edit：Seats 60 + Caps 60 同一次 Save ⇒ 存好，Caps 显示 60（加大 Seats 不卡）", put[0]?.body.seats === "60" && (await waitFor(`${row(1)}.querySelector('[data-veh-caps]')?.textContent.trim() === '60'`, 5000)), JSON.stringify(put[0]?.body));
  await evaluate(`$btn('Edit', ${row(1)}).click();`);
  await sleep(150);
  await evaluate(`$setValue(${row(1)}.querySelector('[aria-label=Seats]'), '54');`);
  await evaluate(`$setValue(${row(1)}.querySelector('[aria-label=Caps]'), '');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${row(1)}).click();`);
  put = await waitReq(before, (e) => e.method === "PUT");
  await waitFor(`!${row(1)}.querySelector('input')`);
  check("Edit：Caps 清空 ⇒ 送 caps \"\"，存好显示 -", put[0]?.body.caps === "" && (await waitFor(`${row(1)}.querySelector('[data-veh-caps]')?.textContent.trim() === '-'`, 5000)), JSON.stringify(put[0]?.body));
  // Edit all：一行 Caps 有错 ⇒ 整批不存、那行红
  await evaluate("$btn('Edit all').click();");
  await sleep(200);
  await evaluate(`$setValue(${row(1)}.querySelector('[aria-label=Caps]'), '56'); $setValue(${row(2)}.querySelector('[aria-label=Caps]'), '20');`);
  before = (await mockLog()).length;
  await evaluate("$btn('Save all').click();");
  await waitFor(`${row(2)}.querySelector('[role=alert]')`);
  check("Edit all：2657 没 Seats 填了 Caps ⇒ 整批不存、那行红字「Fill in Seats before Caps.」", (await evaluate(`return ${row(2)}.querySelector('[role=alert]').textContent;`)).includes("Fill in Seats before Caps.") && (await evaluate(`return ${row(1)}.querySelector('[data-veh-caps]') === null;`)));
  await evaluate(`$setValue(${row(2)}.querySelector('[aria-label=Caps]'), '');`);
  before = (await mockLog()).length;
  await evaluate("$btn('Save all').click();");
  put = await waitReq(before, (e) => e.method === "PUT" && e.path === "/api/settings/vehicles");
  await waitFor(`!${row(1)}.querySelector('input')`);
  check("Edit all：改好再存 ⇒ 769 送 caps 56，显示 56", put[0]?.body.vehicles?.find((v) => v.id === 1)?.caps === "56" && (await waitFor(`${row(1)}.querySelector('[data-veh-caps]')?.textContent.trim() === '56'`, 5000)), JSON.stringify(put[0]?.body));
  check(
    "How to use：Seats 条改成 default、加一条 Caps（原文）",
    await evaluate("const t = document.body.textContent.replace(/\\s+/g, ' '); return t.includes('Seats: the default number of seats. It is printed as TOTAL # OF PAX at the bottom of the bus manifest, and the manifest works out the seats left from it. Leave it empty and those boxes show a dash.') && t.includes('Caps: the most seats this vehicle can take. In Dispatch, staff can add seats to this vehicle for one day, up to Caps. Caps can’t be less than Seats. Leave it empty if the vehicle can’t take more than its seats.');"),
  );

  // 停用 / 恢复
  before = (await mockLog()).length;
  await evaluate(`$btn('Deactivate', ${row(2)}).click();`);
  let patch = await waitReq(before, (e) => e.method === "PATCH");
  check("停用：PATCH active=false", patch[0]?.path === "/api/settings/vehicles/2/active" && patch[0]?.body.active === false);
  await waitFor(`${row(2)}.textContent.includes('Inactive')`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Reactivate', ${row(3)}).click();`);
  patch = await waitReq(before, (e) => e.method === "PATCH");
  await waitFor(`!${row(3)}.textContent.includes('Inactive')`);
  check("恢复：PATCH active=true", patch[0]?.body.active === true);
  await ctl({ failActive: true });
  await evaluate(`$btn('Deactivate', ${row(3)}).click();`);
  await waitFor("document.body.textContent.includes('Could not deactivate Sienna Van')");
  check("停用失败：写原因", await evaluate("return document.body.textContent.includes('not in the list any more');"));
  await ctl({ failActive: false });

  // 日志
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')).click();");
  await waitFor("document.body.textContent.includes('Renumbered')");
  const vehLogRows = () => evaluate("return [...document.querySelectorAll('[data-action-log] tbody tr')].map(r => [...r.children].map(c => c.textContent.trim().replace(/\\s+/g, ' ')));");
  let vrows = await vehLogRows();
  check("日志（G203 共用读接口）：改号显示 旧 → 新、停用显示 Status Active → Inactive", vrows.some((r) => r[2] === "Renumbered769 · Number" && r[3] === "768 → 769") && vrows.some((r) => r[2] === "DeactivatedSienna Van · Status" && r[3] === "Active → Inactive"), JSON.stringify(vrows));

  // ── 自加列 ──
  const extra = `document.querySelector('[aria-label="Extra columns"]')`;
  const colEl = (id) => `document.querySelector('[data-col="${id}"]')`;
  const heads = () => evaluate("return [...document.querySelectorAll('thead th')].map(t => t.textContent);");
  await goto(`${APP}/settings/vehicles`);
  await waitFor("document.body.textContent.includes('Sienna Van')");
  await helpers();
  let h = await heads();
  check("自加列：显示的进表头和每行，隐藏的不显示；Extra columns 列出全部（隐藏的标 hidden）", h.includes("Plate") && !h.includes("Old Code") && (await evaluate(`return ${row(1)}.textContent.includes('ABC123') && !${row(1)}.textContent.includes('old secret') && ${extra}.textContent.includes('Old Code (hidden)');`)), h.join("|"));
  await evaluate(`$setValue(${searchBox}, 'abc123');`);
  await sleep(150);
  check("搜索也搜自加列的内容", await evaluate(`return document.querySelectorAll('tbody tr[data-id]').length === 1 && !!${row(1)};`));
  await evaluate(`$setValue(${searchBox}, '');`);
  await evaluate(`$btn('Edit', ${row(2)}).click();`);
  await sleep(150);
  await evaluate(`$setValue(${row(2)}.querySelector('[aria-label=Plate]'), 'ZZ-PLATE');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${row(2)}).click();`);
  put = await waitReq(before, (e) => e.method === "PUT" && e.path.endsWith("/2"));
  check("单台保存：带 custom（只有显示着的列）", JSON.stringify(put[0]?.body.custom) === '{"1":"ZZ-PLATE"}', JSON.stringify(put[0]?.body));
  await waitFor(`!${row(2)}.querySelector('input') && ${row(2)}.textContent.includes('ZZ-PLATE')`);

  await evaluate(`$setValue(document.querySelector('[aria-label="New column name"]'), 'plate');`);
  await evaluate("$btn('Add column').click();");
  await waitFor(`${extra}.querySelector('[role=alert]')`);
  check("加列：重名（不分大小写）说出原因", (await evaluate(`return ${extra}.querySelector('[role=alert]').textContent;`)).includes("There is already a column called plate"));
  await evaluate(`$setValue(document.querySelector('[aria-label="New column name"]'), 'ZZ Color');`);
  await evaluate("$btn('Add column').click();");
  await waitFor("[...document.querySelectorAll('thead th')].some(t => t.textContent === 'ZZ Color')");
  check("加列成功：提示、表头多一列", await evaluate("return document.body.textContent.includes('✓ Added column ZZ Color. Fill it in with Edit or Edit all.');"));

  before = (await mockLog()).length;
  await evaluate(`$btn('Rename', ${colEl(3)}).click();`);
  await sleep(100);
  await evaluate(`$setValue(${colEl(3)}.querySelector('input'), 'ZZ Colour');`);
  await evaluate(`$btn('Save', ${colEl(3)}).click();`);
  await waitFor("[...document.querySelectorAll('thead th')].some(t => t.textContent === 'ZZ Colour')");
  check("改列名：PUT label", (await since(before, (e) => e.path === "/api/settings/vehicles/columns/3"))[0]?.body.label === "ZZ Colour");
  await evaluate(`$btn('Hide', ${colEl(3)}).click();`);
  await waitFor("![...document.querySelectorAll('thead th')].some(t => t.textContent === 'ZZ Colour')");
  check("隐藏：从表里拿掉、标 hidden、可 Show", await evaluate(`return ${colEl(3)}.textContent.includes('(hidden)') && !!$btn('Show', ${colEl(3)});`));

  await evaluate("$btn('Edit all').click();");
  await sleep(150);
  check("Edit all：每行都打开、行里写 Save all above", await evaluate("return document.querySelectorAll('tbody tr[data-id] input[aria-label=\"Vehicle number\"]').length === 4 && document.body.textContent.includes('Save all above');"));
  await evaluate(`$setValue(${row(2)}.querySelector('[aria-label="Samsara link"]'), 'http://bad');`);
  await evaluate(`$setValue(${row(3)}.querySelector('[aria-label=Note]'), 'ZZ bulk note');`);
  before = (await mockLog()).length;
  await evaluate("$btn('Save all').click();");
  await waitFor(`${row(2)}.querySelector('[role=alert]')`);
  let bulkReq = (await since(before, (e) => e.method === "PUT" && e.path === "/api/settings/vehicles"))[0]?.body;
  check("Save all：只送改过的两台；一台错 → 整批不存、那行标红写原因、上面写总的", bulkReq?.vehicles.length === 2 && (await evaluate(`return ${row(2)}.className.includes('fdecec') && ${row(2)}.textContent.includes('not a Samsara live-location link') && document.body.textContent.includes('Nothing was saved. Fix the 1 row(s) marked in red');`)), JSON.stringify(bulkReq));
  await evaluate(`$setValue(${row(2)}.querySelector('[aria-label="Samsara link"]'), '');`);
  await evaluate(`$setValue(${row(1)}.querySelector('[aria-label="Vehicle number"]'), '770');`);
  before = (await mockLog()).length;
  await evaluate("$btn('Save all').click();");
  await waitFor(dialog);
  check("Save all 里有改号：先确认", (await evaluate(`return ${dialog}.textContent;`)).includes("Change vehicle 769 to 770?"));
  await evaluate(`$btn('Save all', ${dialog}).click();`);
  await waitFor("document.body.textContent.includes('✓ Saved 2 vehicles.')");
  bulkReq = (await since(before, (e) => e.method === "PUT" && e.path === "/api/settings/vehicles"))[0]?.body;
  check("Save all 成功：改号那台带 confirm_rename、全部关上", bulkReq?.vehicles.find((v) => v.id === 1)?.confirm_rename === true && (await evaluate("return !document.querySelector('tbody input') && !!$btn('Edit all');")), JSON.stringify(bulkReq));
  await evaluate("$btn('Edit all').click();");
  await sleep(100);
  before = (await mockLog()).length;
  await evaluate("$btn('Save all').click();");
  await sleep(300);
  check("Save all 什么都没改：Nothing was changed.、不发请求", (await evaluate("return document.body.textContent.includes('Nothing was changed.') && !!$btn('Edit all');")) && (await since(before, (e) => e.method === "PUT")).length === 0);

  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')).click();");
  await waitFor("document.body.textContent.includes('Added column')");
  vrows = await vehLogRows();
  check("日志：自加列写后端给的列名、加列动作只有新值", vrows.some((r) => r[2] === "Edited768 · Plate" && r[3] === "(empty) → ABC123") && vrows.some((r) => r[2] === "Added columnPlate · Column" && r[3] === "Plate"), JSON.stringify(vrows));

  // ── ⬆ Import（全站通用导入，Annie 2026-10-29「批量导入同意全部推荐。动手」；后端 G220 76de8f3 的形状）──
  await openPage(`${APP}/settings/vehicles`);
  await evaluate(`
    window.__blob = null; window.__download = null;
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { window.__blob = b; return orig(b); };
    HTMLAnchorElement.prototype.click = function () { window.__download = this.download; };
  `);
  check("Import：卡头有 ⬆ Import（灰白，不是蓝的），收着时没有 Import 块", await evaluate("const b = $btn('⬆ Import'); return !!b && getComputedStyle(b).backgroundColor !== 'rgb(59, 130, 246)' && !document.querySelector('[data-bulk-import]');"));
  await evaluate("$btn('⬆ Import').click();");
  await waitFor("document.querySelector('[data-bulk-import]')");
  await evaluate("$btn('⬇ Download template').click();");
  await waitFor("window.__download");
  {
    const tpl = await evaluate("return (await window.__blob.text()).replace(/^\\uFEFF/, '');");
    const lines = tpl.split("\r\n");
    check("模板：列名同页面栏名、带上现有的全部记录、文件名", lines[0] === "Vehicle,Live GPS,Seats,Caps,Plate,Note,Status" && lines.some((l) => l.includes(",54,56,")) && lines.length - 1 === ((await (await fetch(`${MOCK}/api/settings/vehicles`)).json()).vehicles.length) && /^vehicles_template_\d{4}-\d{2}-\d{2}\.csv$/.test(await evaluate("return window.__download;")), JSON.stringify(lines.slice(0, 2)));
  }
  let ib = (await mockLog()).length;
  // 拖放（Annie 2026-12-21「上传拖放按钮照旧整行能拖，动手」）：拖错类型 / 一次拖两个出红字；下面用拖进来的 veh-import.csv 跑原来的预览检查（同点选进同一流程）。
  await dropChecks({ evaluate, waitFor, check, sleep }, {
    tag: "veh Import",
    target: "[data-bulk-import] input[type=file]",
    good: { name: "veh-import.csv", type: "text/csv" },
    bad: { name: "zz-drop.pdf", type: "application/pdf" },
    badText: "This box takes .csv or .xlsx files only.",
    single: true,
    outside: true,
  });
  check("veh Import 拖放：那一行有 Or drag the file here.", await evaluate("return document.querySelector('[data-bulk-import] input[type=file]').closest('[data-file-drop]').textContent.includes('Or drag the file here.');"));
  await evaluate(dropJs("[data-bulk-import] input[type=file]", [{ name: "veh-import.csv", type: "text/csv", text: require("fs").readFileSync(path.join(__dirname, "veh-import.csv"), "utf8") }]));
  check("veh Import 拖放：原生框里就是拖进来的 veh-import.csv", await waitFor("document.querySelector('[data-bulk-import] input[type=file]').files[0]?.name === 'veh-import.csv'", 3000));
  await waitFor("document.querySelector('[data-bulk-counts]')");
  let ireqs = await since(ib, (e) => e.path.startsWith("/api/settings/vehicles/import/"));
  check("预览：上传文件、只调 preview（不写）", ireqs.length === 1 && ireqs[0].path === "/api/settings/vehicles/import/preview" && ireqs[0].hasFile, JSON.stringify(ireqs));
  check("预览：New 1 / Will update 1 / No change 1 / Errors 2，栏名用页面上的", await evaluate("const t = document.querySelector('[data-bulk-counts]').textContent; const h = [...document.querySelectorAll('[data-bulk-import] thead th')].map(th => th.textContent); return t.includes('New: 1') && t.includes('Will update: 1') && t.includes('No change: 1') && t.includes('Errors: 2') && JSON.stringify(h) === \"[\\\"Import\\\",\\\"Vehicle\\\",\\\"Seats\\\",\\\"Caps\\\",\\\"Plate\\\",\\\"Note\\\",\\\"Status\\\"]\";"));
  check("预览：改了的格子写 旧 → 新", await evaluate("const ch = [...document.querySelectorAll('[data-bulk-changed]')].map(e => e.textContent); return ch.includes(\"ABC123 → ABC124\");"));
  check("预览：有错的红字写原因", await evaluate("const es = [...document.querySelectorAll('[data-bulk-error]')].map(e => e.textContent); return es.includes(\"Seats must be a whole number.\") && es.includes(\"Fill in Seats before Caps.\") && es.includes(\"Repeated above — skipped.\");"));
  check("Save 键：蓝色 Save 2 rows", await evaluate("const b = $btn('Save 2 rows'); return !!b && getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)';"));
  await ctl({ importFail: true });
  await evaluate("$btn('Save 2 rows').click();");
  await waitFor("document.querySelector('[data-bulk-import] [role=alert]')?.textContent.includes('Not saved')");
  check("存不上：红字 Not saved — nothing was changed（一个事务），预览留着", await evaluate("const a = document.querySelector('[data-bulk-import] [role=alert]'); return a.textContent.startsWith('Not saved — nothing was changed.') && getComputedStyle(a).color === 'rgb(179, 38, 30)' && !!$btn('Save 2 rows');"));
  await ctl({ importFail: false, importConflict: true });
  await evaluate("$btn('Save 2 rows').click();");
  await waitFor("document.querySelector('[data-bulk-import] [role=alert]')?.textContent.includes('Someone changed')");
  check("存的时候撞上别人改（409）：红字照后端原话，不在前面再加 nothing was changed，预览留着", await evaluate("const a = document.querySelector('[data-bulk-import] [role=alert]'); return a.textContent === 'Not saved — Someone changed the vehicle list while this file was being saved. Nothing was saved — check the preview again.' && !!$btn('Save 2 rows');"), await evaluate("return document.querySelector('[data-bulk-import] [role=alert]')?.textContent;"));
  await ctl({ importConflict: false });
  // 先展开 Action Log（收着不请求），存好后应重读
  await evaluate("if (!document.querySelector('[data-action-log] tbody tr')) [...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')).click();");
  await waitFor("document.querySelector('[data-action-log] tbody tr')");
  ib = (await mockLog()).length;
  await evaluate("$btn('Save 2 rows').click();");
  await waitFor("document.querySelector('[data-bulk-import] [role=status]')?.textContent.includes('Saved')");
  await waitFor("[...document.querySelectorAll('tbody tr')].some(tr => !tr.closest('[data-bulk-import]') && !tr.closest('[data-action-log]') && tr.textContent.includes(\"ZZ Test Van\"))");
  ireqs = await since(ib, (e) => e.path === "/api/settings/vehicles/import/commit");
  check("Save：传同一个文件；绿字 Saved — 1 new, 1 updated. 2 rows with errors were not saved.；预览收起、列表出新记录", ireqs.length === 1 && ireqs[0].hasFile && (await evaluate("const s = document.querySelector('[data-bulk-import] [role=status]'); return s.textContent.includes(\"Saved — 1 new, 1 updated. 2 rows with errors were not saved.\") && getComputedStyle(s).color === 'rgb(30, 107, 67)' && !document.querySelector('[data-bulk-import] table');")));
  check("Save 后 Action Log 重读", (await since(ib, (e) => e.path.endsWith("/action-log"))).length >= 1);
  check("How to use 说明 ⬆ Import", await evaluate("return document.body.textContent.includes(\"Change or add many vehicles at once: click \\u2b06 Import\");"));
  await evaluate("$btn('Close', document.querySelector('[data-bulk-import]')).click();");
  check("Close：Import 块收起", await waitFor("!document.querySelector('[data-bulk-import]')"));
  // 文件本身有问题：后端 400 一句英文（例 Missing column: Vehicle），预览那里红字照原话，没有表、没有 Save
  await ctl({ importFileError: "Missing column: Vehicle" });
  await evaluate("$btn('⬆ Import').click();");
  await waitFor("document.querySelector('[data-bulk-import]')");
  await setFile("[data-bulk-import] input[type=file]", "veh-import.csv");
  check("文件读不了（400）：红字照后端原话，没有预览表、没有 Save", await waitFor("document.querySelector('[data-bulk-import] [role=alert]')?.textContent === 'Missing column: Vehicle' && !document.querySelector('[data-bulk-import] table') && ![...document.querySelectorAll('[data-bulk-import] button')].some(b => b.textContent.startsWith('Save'))"), await evaluate("return document.querySelector('[data-bulk-import]')?.textContent;"));
  await ctl({ importFileError: "" });
  await evaluate("$btn('Close', document.querySelector('[data-bulk-import]')).click();");
  await waitFor("!document.querySelector('[data-bulk-import]')");

  // 手机版（Annie 2026-11-01 手机版规则）：+ Add Vehicle、Extra columns 默认收起，先给列表；How to use 在最底
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await goto(`${APP}/settings/vehicles`);
  await waitFor("document.querySelectorAll('tbody tr').length > 0", 30000);
  await sleep(300);
  const shownBox = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && e.getBoundingClientRect().height > 0; })()`;
  check("手机：Add Vehicle 表单默认收起", !(await evaluate(`return ${shownBox("input[placeholder='e.g. 2657']")};`)));
  check("手机：Extra columns 默认收起", !(await evaluate(`return ${shownBox("[aria-label='Extra columns'] form")};`)));
  check("手机：车辆列表在第一屏（表格顶 < 450px）", (await evaluate("return document.querySelector('table').getBoundingClientRect().top;")) < 450);
  check("手机：How to use 在列表下面", await evaluate("const d = [...document.querySelectorAll('details')].find(x => /How to use/.test(x.textContent) && x.getBoundingClientRect().height > 0); return !!d && d.getBoundingClientRect().top > document.querySelector('table').getBoundingClientRect().bottom;"));
  await evaluate("document.querySelector('[data-phone-fold=\"add-vehicle\"]').click();");
  await sleep(200);
  check("手机：点 + Add Vehicle 展开表单", await evaluate(`return ${shownBox("input[placeholder='e.g. 2657']")};`));
  await cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(300);
  check("电脑：表单照旧展开、How to use 照旧在最上面", (await evaluate(`return ${shownBox("[aria-label='Extra columns'] form")};`)) && (await evaluate("const d = [...document.querySelectorAll('details')].find(x => /How to use/.test(x.textContent) && x.getBoundingClientRect().height > 0); return !!d && d.getBoundingClientRect().top < document.querySelector('table').getBoundingClientRect().top;")));

  // ── G363（Annie 11-23「2 同意推荐，动手」；同日「车型是不会变的…这个日期没有必要」）：Model 列按 is_model 找，
  //    编辑时打字给已用过的车型提示（Q3 B），没有 Model from 日期、没有 History；How to use 新句 ──
  await ctl({ g363: true });
  await openPage(`${APP}/settings/vehicles`);
  await waitFor("$heads().includes('Model')");
  check("G363：有 Model 列（后端 is_model 列），显示今天的车型（车 1 = Sprinter）；没有 History 链接", await evaluate(`const i = $heads().indexOf('Model'); return i > 0 && ${row(1)}.children[i].textContent.trim() === 'Sprinter' && !document.querySelector('[data-model-history-link]');`), await evaluate(`const i = $heads().indexOf('Model'); return i + '|' + ${row(1)}.children[i]?.textContent;`));
  await evaluate(`$btn('Edit', ${row(2)}).click();`);
  await waitFor(`${row(2)}.querySelector('input[aria-label="Model"]')`);
  check("G363 Q3 B：编辑时 Model 框是文字框、接已用过的车型提示（Mini Van、Sprinter，排好序）；没有 Model from 日期框", await evaluate(`const inp = ${row(2)}.querySelector('input[aria-label="Model"]'); const dl = document.getElementById(inp.getAttribute('list')); return inp.type === 'text' && inp.getAttribute('list') === 'vehicle-model-options' && JSON.stringify([...dl.options].map(o => o.value)) === JSON.stringify(['Mini Van', 'Sprinter']) && !document.querySelector('input[type=date]') && !document.body.textContent.includes('Model from');`));
  check("G363：别的自加列（Plate）没有车型提示", await evaluate(`return !${row(2)}.querySelector('input[aria-label="Plate"]').getAttribute('list');`));
  if (process.env.SHOT_DIR) {
    const fs = require("fs");
    fs.mkdirSync(process.env.SHOT_DIR, { recursive: true });
    await evaluate(`${row(2)}.querySelector('input[aria-label="Model"]').focus();`);
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(process.env.SHOT_DIR, "vehicles-edit-model.png"), Buffer.from(r.data, "base64"));
  }
  let g363b = (await mockLog()).length;
  await evaluate(`$setValue(${row(2)}.querySelector('input[aria-label="Model"]'), 'SUV'); $btn('Save', ${row(2)}).click();`);
  await waitFor(`!${row(2)}.querySelector('input')`);
  let g363put = await since(g363b, (e) => e.method === "PUT");
  check("G363：Save 送 custom 里的车型，不带 model_from（Annie：不要日期，后端按今天）", g363put.length === 1 && g363put[0].body.custom["9"] === "SUV" && !("model_from" in g363put[0].body), JSON.stringify(g363put[0]?.body));
  check("G363：How to use 写 Model 给工资用、打字有提示、锁住的日子不存；不提日期 / History", await evaluate("const t = document.body.textContent; return t.includes('These columns are only for reading on this page, except Model, which guide pay uses (see below).') && t.includes('Model: Payroll uses this column to pay the vehicle extra to driver-guides') && t.includes('the models already used are listed under the box to pick from') && t.includes('If a change would change guide pay on locked days, it is not saved') && !t.includes('Model from') && !t.includes('Click History');"));
  await evaluate("$btn('⬆ Import').click();");
  await waitFor("document.querySelector('[data-bulk-import]')");
  await evaluate(`
    window.__blob = null;
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { window.__blob = b; return orig(b); };
    HTMLAnchorElement.prototype.click = function () {};
    $btn('⬇ Download template').click();`);
  await waitFor("window.__blob");
  const g363tpl = (await evaluate("return (await window.__blob.text()).replace(/^\\uFEFF/, '');")).split("\r\n");
  check("G363：导入模板里 Model 跟别的自加列一样一列，没有 Model from 列", g363tpl[0] === "Vehicle,Live GPS,Seats,Caps,Plate,Model,Note,Status" && g363tpl.some((l) => l.includes(",Sprinter,")), JSON.stringify(g363tpl.slice(0, 2)));
  await evaluate("$btn('Close', document.querySelector('[data-bulk-import]')).click();");
  await ctl({ g363: false });

  // 权限 / 未登录
  await ctl({ staff: true });
  await goto(`${APP}/settings/vehicles`);
  await waitFor("document.body.textContent.includes('Admin access required')");
  check("staff：Admin access required", true);
  await ctl({ staff: false, fail401: true });
  await goto(`${APP}/settings/vehicles`);
  await waitFor("location.pathname === '/auth/login'");
  check("未登录跳旧后台登录页", (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=`));
  await ctl({ fail401: false });
}

main().catch((e) => { console.error(e); process.exit(2); });
