// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /tickets-reminder/tracking。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const path = require("path");
const { dropChecks, dropJs } = require("./drop-helper");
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


// ── Pickup Locations 检查（拼在 harness-head.js 后面运行） ──
const dialog = "document.querySelector('[role=dialog]')";
const rowOf = (name) => `[...document.querySelectorAll('tbody tr')].find(tr => tr.children[0].textContent.startsWith(${JSON.stringify(name)}))`;
async function setFile(selector, file) {
  const { root } = await cdp("DOM.getDocument", { depth: -1, pierce: true });
  const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector });
  await cdp("DOM.setFileInputFiles", { nodeId, files: [`${__dirname.replace(/\\/g, "/")}/${file}`] });
}
async function since(before, filter) {
  return (await mockLog()).slice(before).filter(filter);
}
async function waitRows(n) {
  return waitFor(`document.querySelectorAll('tbody tr').length === ${n} && !document.body.textContent.includes('Loading…')`);
}

async function run() {
  await openPage(`${APP}/settings/pickup-locations`);
  await waitRows(3);
  await helpers();

  // ── 列表 ──
  check("计数 3 locations", await evaluate("return document.body.textContent.includes('3 locations');"));
  check("Aliases 栏头小字：First one is printed on the Bus Manifest（Bus Manifest 三版式，定 7）", await evaluate("const th = [...document.querySelectorAll('thead th')].find(t => t.textContent.startsWith('Aliases')); return !!th && th.querySelector('[data-aliases-hint]').textContent === 'First one is printed on the Bus Manifest';"));
  const names = (await evaluate("return $rows().map(r => r[0]);")).map((n) => n.replace(/Tour bus departure$/, ""));
  check("按名字排序、停用的带 Inactive", names[0] === "Aria" && names[1] === "Resorts World" && names[2].endsWith("Inactive"), names.join(" | "));
  check("酒店名里的引号和尖括号照原样显示（不当 HTML）", names[2].startsWith('ZZ Test Qzx "Quote" <b>Inn</b>') && !(await evaluate("return !!document.querySelector('tbody b');")));
  const photo = await evaluate(`return ${rowOf("Aria")}.children[1].querySelector('a').getAttribute('href') + '|' + ${rowOf("Aria")}.children[1].textContent;`);
  check("Photo URL 链接、站内地址缩短显示", photo === "https://nationalparkexpress.com/pickup/aria|…/pickup/aria", photo);
  check("javascript: 地址不做成链接", await evaluate(`return !${rowOf("ZZ Test")}.children[1].querySelector('a') && ${rowOf("ZZ Test")}.children[1].textContent === 'javascript:alert(1)';`));
  check("空值显示 —", (await evaluate(`return ${rowOf("Resorts World")}.children[1].textContent;`)) === "—");
  await waitFor(`${rowOf("Aria")}.children[2].textContent.includes('cannot load')`, 10000);
  const map = await evaluate(`return [${rowOf("Aria")}.children[2].querySelectorAll('img').length, ${rowOf("Aria")}.children[2].textContent];`);
  check("两张地图图片；加载失败的写 ⚠ cannot load", map[1].includes("⚠ cannot load"), JSON.stringify(map));
  check("停用的按钮是 Reactivate", await evaluate(`return !!$btn('Reactivate', ${rowOf("ZZ Test")}) && !!$btn('Deactivate', ${rowOf("Aria")});`));

  // ── 导出（Annie 2026-10-22：全部字段，只导出 active 的酒店）──
  await evaluate(`
    window.__blob = null;
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { window.__blob = b; return orig(b); };
    HTMLAnchorElement.prototype.click = function () { window.__download = this.download; };
  `);
  await evaluate("$btn('⬇ Export').click();");
  await sleep(200);
  const csv = await evaluate("return window.__blob ? await window.__blob.text() : '';");
  const firstBytes = await evaluate("return window.__blob ? [...new Uint8Array(await window.__blob.slice(0, 3).arrayBuffer())] : [];");
  const name = await evaluate("return window.__download;");
  check("导出文件名带日期", /^pickup_locations_\d{4}-\d{2}-\d{2}\.csv$/.test(name), name);
  check("导出带 BOM、表头是全部 8 个字段", firstBytes.join(",") === "239,187,191" && csv.includes("Hotel Name,Photo URL,Map image,Short (for SMS),Details (email & guest page & AI Agent),Aliases,Active,Tour bus departure"), csv.slice(0, 260));
  check("只有 2 行数据（Aria、Resorts World），停用的 ZZ Test 不在里面", csv.includes("Aria,") && csv.includes("Resorts World,") && !csv.includes("ZZ Test") && csv.trim().split("\r\n").length === 3, csv);

  // ── 搜索 ──
  await evaluate("$setValue(document.querySelector('main input[type=search],main input[inputmode=search]'), 'rwlv');");
  await sleep(150);
  check("搜索 Aliases", (await evaluate("return $rows().length;")) === 1 && (await evaluate("return document.body.textContent.includes('1 of 3');")));
  await evaluate("$setValue(document.querySelector('main input[type=search],main input[inputmode=search]'), 'nationalparkexpress.com/pickup');");
  await sleep(150);
  check("Photo URL 不在搜索范围（同旧页面）", (await evaluate("return $rows()[0][0];")) === "No locations found.");
  await evaluate("$setValue(document.querySelector('main input[type=search],main input[inputmode=search]'), '');");
  await sleep(150);

  // ── 新增 ──
  let before = (await mockLog()).length;
  await evaluate("$btn('Add').click();");
  await sleep(150);
  check("没填酒店名：提示、不发请求", (await evaluate("return document.body.textContent.includes('Hotel name is required.');")) && (await since(before, (e) => e.method === "POST")).length === 0);
  check("Short 输入框限 120 字", (await evaluate("return document.getElementById('new-short').maxLength;")) === 120);
  await evaluate("$setValue(document.getElementById('new-name'), '  ZZ Test Qzx Lodge  ');");
  await evaluate("$setValue(document.getElementById('new-short'), 'Front door');");
  await evaluate("$setValue(document.getElementById('new-aliases'), 'rwlv');");
  await evaluate("$setValue(document.getElementById('new-map'), 'https://example.test/a.png');");
  await evaluate("$btn('＋').click();");
  await sleep(100);
  check("＋ 加第二张后变灰", await evaluate("return document.querySelectorAll('[aria-label=\"Second map image\"]').length === 1 && $btn('＋').disabled;"));
  await evaluate("$setValue(document.querySelector('[aria-label=\"Second map image\"]'), ' https://example.test/b.png ');");
  before = (await mockLog()).length;
  await evaluate("$btn('Add').click();");
  await waitFor("document.querySelector('form [role=alert]')");
  let post = (await since(before, (e) => e.method === "POST"))[0];
  check("Alias 冲突：显示后端原因、草稿保留", (await evaluate("return document.querySelector('form [role=alert]').textContent;")).includes('"rwlv" already points to "Resorts World"') && (await evaluate("return document.getElementById('new-name').value;")) === "  ZZ Test Qzx Lodge  ");
  check("请求体：去空格、两张图换行拼接、6 项都传", post && post.body.hotel_name === "ZZ Test Qzx Lodge" && post.body.map_image_url === "https://example.test/a.png\nhttps://example.test/b.png" && post.body.photo_url === "" && post.body.instruction === "" && Object.keys(post.body).length === 6, JSON.stringify(post?.body));
  await evaluate("$setValue(document.getElementById('new-aliases'), 'ZZQ');");
  before = (await mockLog()).length;
  await evaluate("$btn('Add').click();");
  await waitFor("document.body.textContent.includes('✓ Added')");
  await waitRows(4);
  check("新增成功：✓ Added、表单清空、地图回到一行、列表重拉", (await evaluate("return document.getElementById('new-name').value === '' && document.querySelectorAll('[aria-label=\"Second map image\"]').length === 0;")) && (await evaluate("return $rows().some(r => r[0].replace(/Tour bus departure$/, '') === 'ZZ Test Qzx Lodge');")));
  check("计数 4 locations", await evaluate("return document.body.textContent.includes('4 locations');"));

  // ── 编辑（多行同时开、搜索时草稿保留） ──
  await evaluate(`$btn('✏ Edit', ${rowOf("ZZ Test Qzx Lodge")}).click();`);
  await evaluate(`$btn('✏ Edit', ${rowOf("Aria")}).click();`);
  await sleep(150);
  check("可以同时打开两行编辑", (await evaluate("return document.querySelectorAll('tbody input[aria-label=\"Hotel name\"]').length;")) === 2);
  const lodgeInput = "[...document.querySelectorAll('tbody input[aria-label=\"Hotel name\"]')].find(i => i.value.startsWith('ZZ Test Qzx Lodge'))";
  await evaluate(`$setValue(${lodgeInput}, 'ZZ Test Qzx Lodge 2');`);
  await evaluate("$setValue(document.querySelector('main input[type=search],main input[inputmode=search]'), 'resorts');");
  await sleep(150);
  await evaluate("$setValue(document.querySelector('main input[type=search],main input[inputmode=search]'), '');");
  await sleep(150);
  check("搜索后草稿还在", (await evaluate("return [...document.querySelectorAll('tbody input[aria-label=\"Hotel name\"]')].map(i => i.value).join('|');")).includes("ZZ Test Qzx Lodge 2"));
  await evaluate(`$btn('✏ Edit', ${rowOf('ZZ Test Qzx "Quote"')}).click();`);
  await sleep(100);
  check("编辑框里引号和尖括号原样（旧页面会截断）", await evaluate(`return [...document.querySelectorAll('tbody input[aria-label="Hotel name"]')].some(i => i.value === 'ZZ Test Qzx "Quote" <b>Inn</b>');`));
  await evaluate(`$btn('Cancel', [...document.querySelectorAll('tbody tr')].find(tr => tr.querySelector('input[aria-label="Hotel name"]')?.value.includes('Quote'))).click();`);
  await sleep(100);
  // Aria 的 Short 太长
  const ariaShort = "[...document.querySelectorAll('tbody tr')].find(tr => tr.querySelector('input[aria-label=\"Hotel name\"]')?.value === 'Aria').querySelector('input[aria-label=\"Short (for SMS)\"]')";
  await evaluate(`${ariaShort}.removeAttribute('maxlength'); $setValue(${ariaShort}, 'x'.repeat(121));`);
  before = (await mockLog()).length;
  await evaluate("$btn('Save', [...document.querySelectorAll('tbody tr')].find(tr => tr.querySelector('input[aria-label=\"Hotel name\"]')?.value === 'Aria')).click();");
  await waitFor("document.querySelector('tbody [role=alert]')");
  check("保存失败：原因写在那一行，行保持打开", (await evaluate("return document.querySelector('tbody [role=alert]').textContent;")).includes("the limit is 120"));
  await evaluate("$btn('Cancel', [...document.querySelectorAll('tbody tr')].find(tr => tr.querySelector('input[aria-label=\"Hotel name\"]')?.value === 'Aria')).click();");
  await sleep(100);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', [...document.querySelectorAll('tbody tr')].find(tr => tr.querySelector('input[aria-label=\"Hotel name\"]')?.value === 'ZZ Test Qzx Lodge 2')).click();`);
  await waitFor("$rows().some(r => r[0].replace(/Tour bus departure$/, '') === 'ZZ Test Qzx Lodge 2')");
  const put = (await since(before, (e) => e.method === "PUT"))[0];
  check("保存：PUT 全部 6 项", put && put.path === "/api/pickup-locations/50" && put.body.hotel_name === "ZZ Test Qzx Lodge 2" && put.body.aliases === "ZZQ" && put.body.map_image_url.includes("\n") && Object.keys(put.body).length === 6, JSON.stringify(put));
  check("Cancel 只关那一行，没有 PUT", (await since(before, (e) => e.method === "PUT" && e.path === "/api/pickup-locations/1")).length === 0 && (await evaluate("return document.querySelectorAll('tbody input[aria-label=\"Hotel name\"]').length;")) === 0);

  // ── 停用 / 恢复 ──
  await evaluate(`$btn('Deactivate', ${rowOf("ZZ Test Qzx Lodge 2")}).click();`);
  await waitFor(dialog);
  check("停用先确认，写明影响", (await evaluate(`return ${dialog}.textContent;`)).includes("It stops appearing when you add hotels in Dispatch."));
  before = (await mockLog()).length;
  await evaluate(`$btn('Deactivate', ${dialog}).click();`);
  await waitFor(`!${dialog} && ${rowOf("ZZ Test Qzx Lodge 2")}.textContent.includes('Inactive')`);
  let patch = (await since(before, (e) => e.method === "PATCH"))[0];
  check("停用：PATCH active=false", patch && patch.path === "/api/pickup-locations/50/active" && patch.body.active === false);
  before = (await mockLog()).length;
  await evaluate(`$btn('Reactivate', ${rowOf("ZZ Test Qzx Lodge 2")}).click();`);
  await waitFor(`!${rowOf("ZZ Test Qzx Lodge 2")}.textContent.includes('Inactive')`);
  patch = (await since(before, (e) => e.method === "PATCH"))[0];
  check("恢复不用确认：PATCH active=true", patch && patch.body.active === true);

  // ── 删除 ──
  await evaluate(`$btn('Delete', ${rowOf("Aria")}).click();`);
  await waitFor(dialog);
  check("删除确认里劝改用 Deactivate", (await evaluate(`return ${dialog}.textContent;`)).includes("click Deactivate instead"));
  await evaluate(`$btn('Delete', ${dialog}).click();`);
  await waitFor(`${dialog}.querySelector('[role=alert]') || ${dialog}.textContent.includes('Dispatch schedule (Oct 3)')`);
  check("在排班里：409 原因留在确认框里", (await evaluate(`return ${dialog}.textContent;`)).includes("Aria is in the Dispatch schedule (Oct 3)"));
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await sleep(100);
  before = (await mockLog()).length;
  await evaluate(`$btn('Delete', ${rowOf("ZZ Test Qzx Lodge 2")}).click();`);
  await waitFor(dialog);
  await evaluate(`$btn('Delete', ${dialog}).click();`);
  await waitRows(3);
  check("删除成功：DELETE、列表少一行", (await since(before, (e) => e.method === "DELETE" && e.path === "/api/pickup-locations/50")).length === 1 && !(await evaluate("return $rows().some(r => r[0].startsWith('ZZ Test Qzx Lodge'));")));

  // ── Action Log ──
  before = (await mockLog()).length;
  await evaluate("$btn('▸').click();");
  await waitFor("document.body.textContent.includes('Annie Z')");
  const logRows = await evaluate("return [...document.querySelectorAll('[data-action-log] tbody tr')].map(r => [...r.children].map(c => c.textContent.trim().replace(/\\s+/g, ' ')));");
  check("Action Log 展开才拉：G203 共用读接口 /action-log?limit=50", (await since(before, (e) => e.path === "/api/pickup-locations/action-log")).length === 1 && (await since(before, (e) => e.path === "/api/pickup-locations/log")).length === 0);
  check("G203 共用面板：列 When / Who / What / From → To", (await evaluate("return [...document.querySelectorAll('[data-action-log] thead th')].map(t => t.textContent).join('|');")) === "When|Who|What|From → To");
  check("改动：旧值 → 新值（What 写 名字 · 字段，带 Changed 标签）", logRows.some((r) => r[2] === "ChangedAria · Short (for SMS)" && r[3] === "Lobby → Tour lobby"), JSON.stringify(logRows.slice(0, 3)));
  const inn = logRows.filter((r) => r[2].includes("Old Inn"));
  check("删除：全部字段各一行、只有旧值，空的写 (empty)", inn.length === 7 && inn.some((r) => r[2].endsWith("Details (email & guest page & AI Agent)") && r[3] === "Gone") && inn.some((r) => r[3] === "(empty)"), JSON.stringify(inn));
  check("同一次的几行：后几行标 data-cont（When / Who 淡灰）", (await evaluate("return document.querySelectorAll('[data-action-log] tbody tr[data-cont]').length;")) === 6);
  check("停用：Status Active → Inactive；没有显示名用用户名", logRows.some((r) => r[2] === "DeactivatedZZ Test · Status" && r[3] === "Active → Inactive") && inn[0][1] === "annie");
  check("时间按洛杉矶", /Oct 1, 2026, 9:00 AM PDT/.test(logRows[0][0]), logRows[0][0]);
  before = (await mockLog()).length;
  await evaluate("$btn('Show more').click();");
  await waitFor("document.querySelector('[data-action-log]').textContent.includes(\"That's everything.\")");
  const moreRows = await evaluate("return [...document.querySelectorAll('[data-action-log] tbody tr')].map(r => [...r.children].map(c => c.textContent.trim().replace(/\\s+/g, ' ')));");
  check("Show more：带 before=next_cursor 往前翻一页，接在后面；一句话的记录只写那句话、From → To 写灰字；翻到底写 That's everything.", (await since(before, (e) => e.path === "/api/pickup-locations/action-log" && e.query.includes("before=older"))).length === 1 && moreRows.length === logRows.length + 1 && moreRows.at(-1)[2] === "ChangedImported 12 hotels from the old list" && moreRows.at(-1)[3] === "No before / after recorded" && (await evaluate("return !$btn('Show more');")), JSON.stringify(moreRows.at(-1)));

  // ── 权限 / 出错 / 未登录 ──
  await ctl({ failList: true });
  await goto(`${APP}/settings/pickup-locations`);
  await waitFor("document.body.textContent.includes('Could not load pickup locations')");
  check("列表拉不到：显示原因和 Retry（旧页面显示 0 locations）", !(await evaluate("return document.body.textContent.includes('0 locations');")));

  // ── Tour bus departure（后端 migrate_v71）──
  await ctl({ failList: false });
  await goto(`${APP}/settings/pickup-locations`);
  // 等真的行出来（Loading… 那一行也是 tbody tr）。
  await waitFor("[...document.querySelectorAll('tbody tr')].some(tr => tr.textContent.includes('Resorts World'))");
  const depBox = (name) => `[...document.querySelectorAll('tbody tr')].find(tr => tr.textContent.includes('${name}')).querySelector('label[title*="Morning Relay"] input')`;
  check("每行有 Tour bus departure 勾选，照库里的值", await evaluate(`return ${depBox("Resorts World")}.checked === false;`));
  let b1 = (await mockLog()).length;
  await evaluate(`${depBox("Resorts World")}.click();`);
  await sleep(600);
  const dep = (await mockLog()).slice(b1).find((e) => e.path === "/api/pickup-locations/2/tour-departure");
  check("勾上：PATCH tour_departure=true，重拉后还勾着", dep?.body.tour_departure === true && (await evaluate(`return ${depBox("Resorts World")}.checked;`)));
  await ctl({ depFail: true });
  await evaluate(`${depBox("Resorts World")}.click();`);
  await sleep(600);
  check("存不了：写原因、勾还原", await evaluate(`return document.body.textContent.includes('Could not change Tour bus departure for Resorts World: Admin access required') && ${depBox("Resorts World")}.checked === true;`));
  await ctl({ depFail: false });
  check("How to use 说明 Tour bus departure（2026-11-12 TI：进 Tour bus pick up，不再是不发）", await evaluate("const t = document.body.textContent.replace(/\\s+/g, ' '); return t.includes('Guests picked up there are listed in Tour bus pick up on Dispatch → Send, under their tour’s bus, and get the text with that bus’s driver and tracking.') && !t.includes('left out of Morning Relay');"));
  // ── ⬆ Import（全站通用导入，Annie 2026-10-29「批量导游同意推荐。动手」；后端 G220 76de8f3，模拟接口照后端形状）──
  await ctl({ failList: false });
  await openPage(`${APP}/settings/pickup-locations`);
  await evaluate(`
    window.__blob = null; window.__download = null;
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { window.__blob = b; return orig(b); };
    HTMLAnchorElement.prototype.click = function () { window.__download = this.download; };
  `);
  check("Import：All Locations 标题这排有 ⬆ Import（灰白，不是蓝的），收着时没有 Import 块", await evaluate("const b = $btn('⬆ Import'); return !!b && getComputedStyle(b).backgroundColor !== 'rgb(59, 130, 246)' && !document.querySelector('[data-bulk-import]');"));
  await evaluate("$btn('⬆ Import').click();");
  await waitFor("document.querySelector('[data-bulk-import]')");
  await evaluate("$btn('⬇ Download template').click();");
  await waitFor("window.__download");
  const tpl = await evaluate("return (await window.__blob.text()).replace(/^\\uFEFF/, '');");
  const tplLines = tpl.split("\r\n");
  check("模板：列名同页面栏名、含停用的酒店（行数 = 页面上的 N locations）、文件名 pickup_locations_template_*.csv", tplLines[0] === "Hotel Name,Photo URL,Map image,Short (for SMS),Details (email & guest page & AI Agent),Aliases,Active,Tour bus departure" && tplLines.length - 1 === (await (await fetch(`${MOCK}/api/pickup-locations`)).json()).locations.length && tpl.includes("ZZ Test Qzx") && /^pickup_locations_template_\d{4}-\d{2}-\d{2}\.csv$/.test(await evaluate("return window.__download;")), JSON.stringify(tplLines.slice(0, 2)));
  let ib = (await mockLog()).length;
  // 拖放（Annie 2026-12-21「上传拖放按钮照旧整行能拖，动手」）：拖错类型 / 一次拖两个出红字；下面用拖进来的 pl-import.csv 跑原来的预览检查（同点选进同一流程）。
  await dropChecks({ evaluate, waitFor, check, sleep }, {
    tag: "pl Import",
    target: "[data-bulk-import] input[type=file]",
    good: { name: "pl-import.csv", type: "text/csv" },
    bad: { name: "zz-drop.pdf", type: "application/pdf" },
    badText: "This box takes .csv or .xlsx files only.",
    single: true,
    outside: true,
  });
  check("pl Import 拖放：那一行有 Or drag the file here.", await evaluate("return document.querySelector('[data-bulk-import] input[type=file]').closest('[data-file-drop]').textContent.includes('Or drag the file here.');"));
  await evaluate(dropJs("[data-bulk-import] input[type=file]", [{ name: "pl-import.csv", type: "text/csv", text: require("fs").readFileSync(path.join(__dirname, "pl-import.csv"), "utf8") }]));
  check("pl Import 拖放：原生框里就是拖进来的 pl-import.csv", await waitFor("document.querySelector('[data-bulk-import] input[type=file]').files[0]?.name === 'pl-import.csv'", 3000));
  await waitFor("document.querySelector('[data-bulk-counts]')");
  let ireqs = await since(ib, (e) => e.path.startsWith("/api/pickup-locations/import/"));
  check("预览：上传文件、只调 preview（不写）", ireqs.length === 1 && ireqs[0].path === "/api/pickup-locations/import/preview" && ireqs[0].hasFile, JSON.stringify(ireqs));
  check("预览：New 1 / Will update 2 / No change 0 / Errors 2，栏名用页面上的", await evaluate("const t = document.querySelector('[data-bulk-counts]').textContent; const h = [...document.querySelectorAll('[data-bulk-import] thead th')].map(th => th.textContent); return t.includes('New: 1') && t.includes('Will update: 2') && t.includes('No change: 0') && t.includes('Errors: 2') && JSON.stringify(h) === JSON.stringify(['Import','Hotel Name','Short (for SMS)','Aliases','Tour bus departure']);"));
  check("预览：改了的格子写 旧 → 新、alias 对上写 Matched by alias、空格 left as is", await evaluate("const ch = [...document.querySelectorAll('[data-bulk-changed]')].map(e => e.textContent); const t = document.querySelector('[data-bulk-import] table').textContent; return ch.includes('Tour lobby → Tour lobby east') && ch.includes('No → Yes') && t.includes('Matched by alias “RWLV”.') && t.includes('blank in file — left as is');"));
  check("预览：Short 太长红字写原因、文件里重复写 Repeated above", await evaluate("const es = [...document.querySelectorAll('[data-bulk-error]')].map(e => e.textContent); return es.includes('Short (for SMS) is 130 characters — the limit is 120.') && es.includes('Repeated above — skipped.');"));
  check("后端回来的原文当纯文本显示（后端安全审查 SA-4）：<b>Long</b> 照字面写出，表里没有 b 元素", await evaluate("const t = document.querySelector('[data-bulk-import] table'); return t.textContent.includes('ZZ Test <b>Long</b>') && !t.querySelector('b');"));
  check("Save 键：蓝色 Save 3 rows", await evaluate("const b = $btn('Save 3 rows'); return !!b && getComputedStyle(b).backgroundColor === 'rgb(59, 130, 246)';"));
  await ctl({ importFail: true });
  await evaluate("$btn('Save 3 rows').click();");
  await waitFor("document.querySelector('[data-bulk-import] [role=alert]')?.textContent.includes('Not saved')");
  check("存不上：红字 Not saved — nothing was changed（一个事务），预览留着", await evaluate("const a = document.querySelector('[data-bulk-import] [role=alert]'); return a.textContent.startsWith('Not saved — nothing was changed.') && getComputedStyle(a).color === 'rgb(179, 38, 30)' && !!$btn('Save 3 rows');"));
  await ctl({ importFail: false, importConflict: true });
  await evaluate("$btn('Save 3 rows').click();");
  await waitFor("document.querySelector('[data-bulk-import] [role=alert]')?.textContent.includes('Someone changed')");
  check("409（后端 G220 原话）：红字只写一遍 Nothing was saved — check the preview again.，不再在前面加 nothing was changed", await evaluate("const a = document.querySelector('[data-bulk-import] [role=alert]').textContent; return a === 'Not saved — Someone changed the hotel list while this file was being saved. Nothing was saved — check the preview again.';"), await evaluate("return document.querySelector('[data-bulk-import] [role=alert]').textContent;"));
  await ctl({ importConflict: false });
  // 先展开 Action Log（收着不请求），存好后应重读
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Action Log')).click();");
  await waitFor("document.querySelector('[data-action-log] tbody tr')");
  ib = (await mockLog()).length;
  await evaluate("$btn('Save 3 rows').click();");
  await waitFor("document.querySelector('[data-bulk-import] [role=status]')?.textContent.includes('Saved')");
  await waitFor(`${rowOf("ZZ Test Import Inn")}`);
  ireqs = await since(ib, (e) => e.path === "/api/pickup-locations/import/commit");
  check("Save：传同一个文件；绿字 Saved — 1 new, 2 updated. 2 rows with errors were not saved.；列表重拉出新酒店、Aria 的 Short 改了", ireqs.length === 1 && ireqs[0].hasFile && (await evaluate(`const s = document.querySelector('[data-bulk-import] [role=status]'); return s.textContent.includes('Saved — 1 new, 2 updated. 2 rows with errors were not saved.') && getComputedStyle(s).color === 'rgb(30, 107, 67)' && !document.querySelector('[data-bulk-import] table') && ${rowOf("Aria")}.textContent.includes('Tour lobby east');`)));
  check("Save 后 Action Log 重读", (await since(ib, (e) => e.path === "/api/pickup-locations/action-log")).length >= 1);
  check("How to use 说明 ⬆ Import", await evaluate("return document.body.textContent.includes('Change or add many hotels at once: click ⬆ Import');"));
  // 400（后端原话，例如缺 Hotel Name 这一栏）：读不了的文件红字写后端那句，不出预览。
  await ctl({ previewBad: true });
  await setFile("[data-bulk-import] input[type=file]", "pl-import.csv");
  await waitFor("document.querySelector('[data-bulk-import]').textContent.includes('Missing column: Hotel Name')");
  check("预览 400：红字写后端原话 Missing column: Hotel Name，没有预览表、没有 Save", await evaluate("const b = document.querySelector('[data-bulk-import]'); return b.textContent.includes('Missing column: Hotel Name') && !b.querySelector('table') && !$btn('Save ');"));
  await ctl({ previewBad: false });
  await evaluate("$btn('Close', document.querySelector('[data-bulk-import]')).click();");
  check("Close：Import 块收起", await waitFor("!document.querySelector('[data-bulk-import]')"));

  await ctl({ failList: false, staff: true });
  await goto(`${APP}/settings/pickup-locations`);
  await waitFor("document.body.textContent.includes('Admin access required')");
  check("staff 看到 Admin access required", true);
  await ctl({ staff: false, fail401: true });
  await goto(`${APP}/settings/pickup-locations`);
  await waitFor("location.pathname === '/auth/login'");
  check("未登录跳旧后台登录页", (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=`));
  await ctl({ fail401: false });
  // ── 分开 Tour bus / Shuttle + Shuttle 站时间（preview v3，Annie「shuttle改完Q8」「就可以动手了」）──
  await openPage(`${APP}/settings/pickup-locations`);
  await waitRows(3);
  check("后端没有类别时：照旧一张 All Locations，没有季节键", await evaluate("return document.body.textContent.includes('All Locations') && !document.querySelector('[data-block]') && !document.querySelector('[data-season-tabs]');"));
  await ctl({ split: true });
  const SEASONS = (await (await fetch(`${MOCK}/api/pickup-locations/seasons`)).json()).seasons;
  const SUMMER = SEASONS[0].name;
  const WINTER = SEASONS[1].name;
  await openPage(`${APP}/settings/pickup-locations`);
  await waitFor("document.querySelector('[data-block=shuttle] [data-times-cell]')");
  await helpers();
  const blockNames = (b) => `[...document.querySelectorAll('[data-block=${b}] tbody tr')].map(tr => tr.children[0].textContent)`;
  check("Needs a type 黄条：只有还没归类的 The Strat", await evaluate(`const n = ${blockNames("needs-type")}; return n.length === 1 && n[0].startsWith('The Strat');`));
  check(
    "Tour bus 块：Bellagio、Treasure Island（标 also Shuttle），没有 Shuttle 站",
    await evaluate(`const n = ${blockNames("tour")}; return n.length === 2 && n[0].startsWith('Bellagio') && n[1].includes('Treasure Island') && n[1].includes('also Shuttle');`),
    await evaluate(`return JSON.stringify(${blockNames("tour")});`),
  );
  check(
    "Shuttle 块：St George、Kanab、Treasure Island（标 also Tour bus）；按字段分，不按名字",
    await evaluate(`const n = ${blockNames("shuttle")}; return n.length === 3 && n.some(x => x.startsWith('St George')) && n.some(x => x.startsWith('Kanab')) && n.some(x => x.includes('Treasure Island') && x.includes('also Tour bus'));`),
    await evaluate(`return JSON.stringify(${blockNames("shuttle")});`),
  );
  check("「Tour bus departure」勾只在 Tour bus 块（v2 Q3）", await evaluate("return document.querySelector('[data-block=tour]').textContent.includes('Tour bus departure') && !document.querySelector('[data-block=shuttle]').textContent.includes('Tour bus departure');"));
  check("Shuttle 块第一列叫 Stop，多一列 Times", await evaluate(`const h = [...document.querySelectorAll('[data-block=shuttle] thead th')].map(t => t.textContent); return h[0] === 'Stop' && h[1] === 'Times — ${SUMMER}';`));
  check(
    "季节键：默认选今天所在的季节（标 today），后面还有一季",
    await evaluate(`const t = [...document.querySelectorAll('[data-season-tab]')]; return t.length === 2 && t[0].getAttribute('aria-pressed') === 'true' && t[0].textContent.includes('${SUMMER}') && t[0].textContent.includes('today') && t[1].textContent.includes('${WINTER}');`),
  );
  const sgRow = `[...document.querySelectorAll('[data-block=shuttle] tbody tr')].find(tr => tr.children[0].textContent.startsWith('St George'))`;
  check(
    "St George 的 Times（这一季）：Las Vegas → St George 9:45 AM、St George → Las Vegas 3:30 PM，另一季缺一个挂黄签",
    await evaluate(`const t = ${sgRow}.children[1].textContent; return t.includes('Las Vegas → St George9:45 AM') && t.includes('St George → Las Vegas3:30 PM') && t.includes('${WINTER}: 1 time missing');`),
    await evaluate(`return ${sgRow}.children[1].textContent;`),
  );
  check("Kanab 还没有任何时间：写 No times yet", await evaluate("return [...document.querySelectorAll('[data-block=shuttle] tbody tr')].find(tr => tr.children[0].textContent.startsWith('Kanab')).children[1].textContent === 'No times yet';"));
  check("How to use 补了 G211（b0 要求）：两个勾、两块 + also、Needs a type、季节键 / Times、+ Add time 先暂存、Edit seasons、离开先问；Tour bus departure 注明只在 Tour bus 块", await evaluate("const t = document.body.textContent.replace(/\\s+/g, ' '); return ['tick Tour bus pick-up, Shuttle stop, or both, then click Add.', 'The list has two blocks: Tour bus and Shuttle.', 'marked “also Shuttle” or “also Tour bus”', 'Needs a type: a yellow bar lists places with neither box ticked.', 'today’s season is picked first and marked today', 'Click + Add time for another route or run.', 'until you click Save on that row.', 'Seasons can’t overlap.', 'Copy to next year adds next year’s seasons with the same dates.', 'A season that a stop still uses can’t be deleted.', 'you are asked first.', 'Tour bus departure (only in the Tour bus block)'].every((s) => t.includes(s));"));
  check("季节表后面没接上：Shuttle 卡头黄字提醒", await evaluate("return !!document.querySelector('[data-season-gap]') && document.querySelector('[data-season-gap]').textContent.includes('No season after ' ) && document.querySelector('[data-season-gap]').textContent.includes(' yet');"));
  await evaluate("document.querySelectorAll('[data-season-tab]')[1].click();");
  await sleep(200);
  check(
    `切到 ${WINTER}：St George 10:15 AM、另一条写 no time yet；Treasure Island 的 Zion 线写 no service`,
    await evaluate(`const t = ${sgRow}.children[1].textContent; const ti = [...document.querySelectorAll('[data-block=shuttle] tbody tr')].find(tr => tr.children[0].textContent.includes('Treasure Island')).children[1].textContent; return t.includes('10:15 AM') && t.includes('no time yet') && ti.includes('Las Vegas → Zionno service') && document.querySelector('[data-block=shuttle] thead th:nth-child(2)').textContent === 'Times — ${WINTER}';`),
  );
  await evaluate("document.querySelectorAll('[data-season-tab]')[0].click();");

  // Needs a type：勾好按 Save
  const strat = "document.querySelector('[data-block=needs-type] tbody tr')";
  check("Needs a type：一个都没勾时 Save 灰着", await evaluate(`return $btn('Save', ${strat}).disabled;`));
  before = (await mockLog()).length;
  await evaluate(`${strat}.querySelectorAll('input[type=checkbox]')[1].click();`);
  await evaluate(`$btn('Save', ${strat}).click();`);
  await waitFor("!document.querySelector('[data-block=needs-type]')");
  const classifyPut = (await since(before, (e) => e.method === "PUT"))[0];
  check("勾 Shuttle stop 按 Save：PUT 带 is_shuttle true / is_tour_bus false，其余字段照原样", classifyPut?.body?.is_shuttle === true && classifyPut.body.is_tour_bus === false && classifyPut.body.hotel_name === "The Strat" && classifyPut.body.instruction_short === "Strat", JSON.stringify(classifyPut?.body));
  check("全部归好：黄条不见，The Strat 到了 Shuttle 块，绿字 ✓ Saved The Strat", await waitFor(`${blockNames("shuttle")}.some(x => x.startsWith('The Strat')) && document.querySelector('[data-block=shuttle] [data-saved-note]')?.textContent === '✓ Saved The Strat' && getComputedStyle(document.querySelector('[data-saved-note]')).color === 'rgb(21, 128, 61)'`));

  // Edit 下的时刻表
  await evaluate(`$btn('✏ Edit', ${sgRow}).click();`);
  await waitFor("document.querySelector('[data-times-editor]')");
  const ed = "document.querySelector('[data-times-editor]')";
  check("Edit St George：名字下面两个勾（Shuttle 勾着），下面展开时刻表：2 行、每季一列", await evaluate(`const r = document.querySelector('[data-edit-row]'); const c = r.querySelectorAll('[data-type-checks] input'); return c.length === 2 && !c[0].checked && c[1].checked && ${ed}.querySelectorAll('[data-time-row]').length === 2 && ${ed}.querySelectorAll('thead th').length === 4 && ${ed}.textContent.includes('${SUMMER}') && ${ed}.textContent.includes('${WINTER}');`));
  check("缺的那一格：淡黄底 + 黄字「St George → Las Vegas has no Winter … time」，仍然可以存", await evaluate(`return ${ed}.querySelectorAll('[data-empty]').length === 1 && ${ed}.querySelector('[data-times-missing]').textContent.includes('St George → Las Vegas has no ${WINTER} time');`));
  check("还没改：不写 Not saved yet", await evaluate(`return !${ed}.querySelector('[data-times-unsaved]');`));
  await evaluate(`$btn('+ Add time', ${ed}).click();`);
  await sleep(100);
  const newRow = `[...${ed}.querySelectorAll('[data-time-row]')][2]`;
  check("+ Add time：多一行标 new，写「Not saved yet: 1 time added」（先暂存）", await evaluate(`return ${newRow}.textContent.includes('new') && ${ed}.querySelector('[data-times-unsaved]').textContent.startsWith('Not saved yet: 1 time added');`));
  await evaluate(`const s = ${newRow}.querySelector('select, [data-select-menu]'); return $sel(s, '14');`);
  await evaluate(`$setValue(${newRow}.querySelectorAll('input[data-time-input]')[0], '10:00');`);
  await evaluate(`${newRow}.querySelectorAll('[data-time-cell]')[1].querySelector('input[type=checkbox]').click();`);
  await sleep(150);
  check("No service 勾上：那一格变成 No service", await evaluate(`return ${newRow}.querySelectorAll('[data-time-cell]')[1].textContent.startsWith('No service');`));
  check("还没按 Save：一个请求都没发（暂存）", (await since(before, (e) => e.method === "PUT")).length === 1);
  before = (await mockLog()).length;
  await evaluate("$btn('Save', document.querySelector('[data-edit-row]')).click();");
  await waitFor("!document.querySelector('[data-times-editor]')");
  const timesPut = (await since(before, (e) => e.method === "PUT"))[0];
  const tms = timesPut?.body?.times || [];
  check(
    "按 Save：一个 PUT 连名字一起送整份 times（3 + 新的 2 格），新的 Page 线 Summer 10:00、Winter No service",
    tms.length === 5 && tms.some((t) => t.product_id === 14 && t.season_id === SEASONS[0].id && t.stop_time === "10:00" && !t.no_service) && tms.some((t) => t.product_id === 14 && t.season_id === SEASONS[1].id && t.no_service && t.stop_time === null) && timesPut.body.hotel_name === "St George – Main St" && timesPut.body.is_shuttle === true,
    JSON.stringify(timesPut?.body),
  );
  check("存好：绿字「✓ Saved St George – Main St · 5 times」，Times 列出现 Las Vegas → Page 10:00 AM", await waitFor(`document.querySelector('[data-block=shuttle] [data-saved-note]')?.textContent === '✓ Saved St George – Main St · 5 times' && ${sgRow}.children[1].textContent.includes('Las Vegas → Page10:00 AM')`));

  // 页面上就看得出来的错：不发请求，红字
  await evaluate(`$btn('✏ Edit', ${sgRow}).click();`);
  await waitFor("document.querySelector('[data-times-editor]')");
  await evaluate(`$btn('+ Add time', ${ed}).click();`);
  await sleep(100);
  const dupRow = `[...${ed}.querySelectorAll('[data-time-row]')].pop()`;
  await evaluate(`const s = ${dupRow}.querySelector('select, [data-select-menu]'); return $sel(s, '11');`);
  await evaluate(`$setValue(${dupRow}.querySelectorAll('input[data-time-input]')[0], '09:45');`);
  await sleep(150);
  check("同一条线路同一季同一个时间写两次：时刻表里马上红字", await evaluate(`return ${ed}.querySelector('[data-times-error]')?.textContent === 'Las Vegas → St George 9:45 AM is listed twice in ${SUMMER}.';`));
  before = (await mockLog()).length;
  await evaluate("$btn('Save', document.querySelector('[data-edit-row]')).click();");
  await sleep(300);
  check("这时按 Save：不发请求、红字「Could not save: …」、改动留着", (await since(before, (e) => e.method === "PUT")).length === 0 && (await evaluate(`return document.querySelector('[data-edit-row] [role=alert]')?.textContent.startsWith('Could not save: Las Vegas → St George 9:45 AM is listed twice') && !!${ed};`)));
  await evaluate("$btn('Cancel', document.querySelector('[data-edit-row]')).click();");
  await sleep(150);

  // 后端拒绝：一样都不存，红字，改动留着
  await ctl({ timesFail: true });
  const kanab = "[...document.querySelectorAll('[data-block=shuttle] tbody tr')].find(tr => tr.children[0].textContent.startsWith('Kanab'))";
  await evaluate(`$btn('✏ Edit', ${kanab}).click();`);
  await waitFor("document.querySelector('[data-times-editor]')");
  await evaluate("$btn('Save', document.querySelector('[data-edit-row]')).click();");
  check("后端回 400：红字后端原话 + Nothing was saved，编辑行和时刻表还在", await waitFor("document.querySelector('[data-edit-row] [role=alert]')?.textContent === 'Could not save: Las Vegas → St George is listed twice for one season. Nothing was saved.' && !!document.querySelector('[data-times-editor]')"));
  await ctl({ timesFail: false });
  await evaluate("$btn('Cancel', document.querySelector('[data-edit-row]')).click();");
  await sleep(150);

  // Edit seasons
  await evaluate("$btn('Edit seasons').click();");
  await waitFor("document.querySelector('[data-seasons-editor]')");
  const se = "document.querySelector('[data-seasons-editor]')";
  check("Edit seasons：两季，后面没接上写黄字（可以存）", await evaluate(`return ${se}.querySelectorAll('[data-season-row]').length === 2 && ${se}.querySelector('[data-seasons-gap]').textContent.includes('You can still save');`));
  await evaluate(`$setValue(${se}.querySelectorAll('[data-season-row]')[1].querySelectorAll('input[type=date]')[0], '${SEASONS[0].starts_on}');`);
  await sleep(150);
  check("改成重叠：红字写哪两季、哪几天重叠，两个日期框标红", await evaluate(`return ${se}.querySelector('[data-seasons-overlap]')?.textContent.includes('${SUMMER} and ${WINTER} overlap') && [...${se}.querySelectorAll('input[type=date]')].filter(i => getComputedStyle(i).borderTopColor === 'rgb(220, 38, 38)').length === 4;`));
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${se}).click();`);
  await sleep(300);
  check("重叠时按 Save：不发请求，红字 Could not save … Nothing was saved", (await since(before, (e) => e.method === "PUT")).length === 0 && (await evaluate(`return ${se}.querySelector('[data-seasons-error]').textContent.startsWith('Could not save: ${SUMMER} and ${WINTER} overlap');`)));
  await evaluate(`$btn('Cancel', ${se}).click();`);
  await sleep(150);
  // 删掉还在用的季节：后端 409（b0 定稿），红字照原话 + Nothing was saved，编辑框不关、改动留着
  await evaluate("$btn('Edit seasons').click();");
  await waitFor("document.querySelector('[data-seasons-editor]')");
  await evaluate(`${se}.querySelectorAll('[data-season-row]')[0].querySelector('[aria-label="Remove this season"]').click();`);
  await sleep(100);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${se}).click();`);
  await waitFor(`${se}?.querySelector('[data-seasons-error]')`);
  check("删掉还在用的季节：409 红字写后端原话 + Nothing was saved，编辑框还开着、只剩一季", (await since(before, (e) => e.method === "PUT" && e.path.endsWith("/seasons"))).length === 1 && (await evaluate(`const t = ${se}.querySelector('[data-seasons-error]').textContent; return t.includes('${SUMMER} still has stop times. Remove them first.') && t.includes('Nothing was saved') && ${se}.querySelectorAll('[data-season-row]').length === 1;`)));
  await evaluate(`$btn('Cancel', ${se}).click();`);
  await sleep(150);
  await evaluate("$btn('Edit seasons').click();");
  await waitFor("document.querySelector('[data-seasons-editor]')");
  await evaluate(`$btn('Copy to next year', ${se}).click();`);
  await sleep(100);
  const copied = await evaluate(`return [...${se}.querySelectorAll('[data-season-row]')].map(r => [...r.querySelectorAll('input')].map(i => i.value).join('|'));`);
  check(
    "Copy to next year：最后一年开始的季节都加一年（名字的年份、起止日期都加一）",
    copied.length === 4 && copied[2] === `Summer ${Number(SUMMER.slice(-4)) + 1}|${Number(SEASONS[0].starts_on.slice(0, 4)) + 1}${SEASONS[0].starts_on.slice(4)}|${Number(SEASONS[0].ends_on.slice(0, 4)) + 1}${SEASONS[0].ends_on.slice(4)}` && copied[3].startsWith(`Winter ${Number(WINTER.slice(-4)) + 1}|`),
    JSON.stringify(copied),
  );
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${se}).click();`);
  await waitFor("!document.querySelector('[data-seasons-editor]')");
  const seasonPut = (await since(before, (e) => e.method === "PUT" && e.path.endsWith("/seasons")))[0];
  check("Save：PUT 整份季节（旧的带 id，新的不带）", seasonPut?.body?.seasons?.length === 4 && seasonPut.body.seasons.filter((x) => x.id).length === 2, JSON.stringify(seasonPut?.body));

  // 新加：先勾类别
  await evaluate("$setValue(document.querySelector('#new-name'), 'ZZ Test Shuttle Stop');");
  await evaluate("$btn('Add').click();");
  check("Add 不勾类别：红字 Tick Tour bus pick-up, Shuttle stop, or both.", await waitFor("document.body.textContent.includes('Tick Tour bus pick-up, Shuttle stop, or both.')"));
  await evaluate("document.querySelector('[data-add-type] #new-shuttle').click();");
  before = (await mockLog()).length;
  await evaluate("$btn('Add').click();");
  await waitFor("document.body.textContent.includes('✓ Added')");
  const addPost = (await since(before, (e) => e.method === "POST"))[0];
  check("勾 Shuttle stop 再 Add：POST 带 is_shuttle true", addPost?.body?.is_shuttle === true && addPost.body.is_tour_bus === false, JSON.stringify(addPost?.body));

  // ── 置顶 72 Direction（Annie 2026-11-04「动手」；后端 57 形状：GET 每行 direction，PATCH /{id}/direction）──
  check("72：GET 没有 direction 键 ⇒ 不出 Direction 列", !(await evaluate("return [...document.querySelectorAll('th')].some(th => th.textContent.trim() === 'Direction');")));
  await ctl({ direction: true });
  await openPage(APP + "/settings/pickup-locations");
  await waitFor("document.querySelector('[data-block=tour] [data-direction]')");
  await helpers();
  await evaluate("window.$pickDir = (v) => { const s = document.querySelector('[data-block=tour] [data-direction-select]'); return $sel(s, v); };");
  const dirRow = (name) => "[...document.querySelectorAll('[data-block=tour] tbody tr')].find(tr => tr.children[0].textContent.startsWith(" + JSON.stringify(name) + "))";
  const dirText = (name) => evaluate("return " + dirRow(name) + "?.children[1].textContent.trim();");
  check("72：Tour bus 块第 2 列是 Direction；Shuttle 块不出", await evaluate("const h = [...document.querySelectorAll('[data-block=tour] thead th')].map(th => th.textContent.trim()); return h[1] === 'Direction' && ![...document.querySelectorAll('[data-block=shuttle] thead th')].some(th => th.textContent.trim() === 'Direction');"));
  const four = [await dirText("Wynn"), await dirText("Aria"), await dirText("Bellagio"), await dirText("ZZ Test Direction Inn")].join("|");
  check("72：显示 North / South / Flexible / Not set", four === "North|South|Flexible|Not set", four);
  await evaluate(dirRow("ZZ Test Direction Inn") + ".querySelector('button').click();");
  await waitFor("document.querySelector('[data-block=tour] [data-direction-select]')");
  check("72：✏ Edit 出下拉 Not set / North / South / Flexible，照现在的值", await evaluate("const s = document.querySelector('[data-block=tour] [data-direction-select]'); return s.value === '' && [...s.options].map(o => o.textContent).join('|') === 'Not set|North|South|Flexible';"));
  let before72 = (await mockLog()).length;
  await evaluate("await $pickDir('north');");
  await sleep(300);
  check("72：改了下拉先不存（没发请求）", (await since(before72, (e) => e.method !== "GET")).length === 0);
  await evaluate("$btn('Save', document.querySelector('[data-block=tour] [data-edit-row]')).click();");
  await waitFor("!document.querySelector('[data-block=tour] [data-edit-row]')");
  const sent72 = await since(before72, (e) => e.method !== "GET");
  const dirPatch = sent72.find((e) => /\/direction$/.test(e.path));
  check("72：按 Save ⇒ PUT 这一行 + PATCH /direction {direction:'north'}", sent72.some((e) => e.method === "PUT") && dirPatch && dirPatch.method === "PATCH" && JSON.stringify(dirPatch.body) === '{"direction":"north"}', JSON.stringify(sent72.map((e) => e.method + " " + e.path + " " + JSON.stringify(e.body))));
  check("72：存好重拉显示 North", await waitFor(dirRow("ZZ Test Direction Inn") + "?.children[1].textContent.trim() === 'North'"));
  await evaluate(dirRow("Wynn") + ".querySelector('button').click();");
  await waitFor("document.querySelector('[data-block=tour] [data-edit-row]')");
  before72 = (await mockLog()).length;
  await evaluate("$btn('Save', document.querySelector('[data-block=tour] [data-edit-row]')).click();");
  await waitFor("!document.querySelector('[data-block=tour] [data-edit-row]')");
  check("72：Direction 没改 ⇒ 不发 PATCH /direction", !(await since(before72, (e) => /\/direction$/.test(e.path))).length);
  await ctl({ dirFail: true });
  await evaluate(dirRow("Aria") + ".querySelector('button').click();");
  await waitFor("document.querySelector('[data-block=tour] [data-direction-select]')");
  await evaluate("await $pickDir('flexible');");
  await evaluate("$btn('Save', document.querySelector('[data-block=tour] [data-edit-row]')).click();");
  check("72：PATCH 被拒 ⇒ 行留着、红字写原因 + 其他已存", await waitFor("document.querySelector('[data-block=tour] [data-edit-row]')?.textContent.includes('Could not save Direction: Direction must be North, South, Flexible, or Not set. The other boxes were saved.')"));
  await ctl({ dirFail: false });
  before72 = (await mockLog()).length;
  await evaluate("$btn('Save', document.querySelector('[data-block=tour] [data-edit-row]')).click();");
  await waitFor("!document.querySelector('[data-block=tour] [data-edit-row]')");
  check("72：再按 Save 存上 Flexible", (await since(before72, (e) => /\/direction$/.test(e.path)))[0]?.body?.direction === "flexible" && (await waitFor(dirRow("Aria") + "?.children[1].textContent.trim() === 'Flexible'")));
  check("72：How to use 写了 Direction 怎么用", await evaluate("const t = document.body.textContent.replace(/\\s+/g, ' '); return t.includes('Direction (only in the Tour bus block): click ✏ Edit and pick North, South, or Flexible, then Save.') && t.includes('Bus A takes the side with more guests (North or South), the last bus takes the other side') && t.includes('Not set counts as Flexible.') && t.includes('If both sides have the same number of guests, Bus A takes South.') && t.includes('Auto never splits an order: guests who still do not fit stay in Not on a bus for you to place.');"));
  await ctl({ direction: false });
  await ctl({ split: false });

  // ── Tour pickup times（Annie 2026-12-14「Q1 Q2 都按推荐，动手」，preview NvWQxUpeqUGRJA5Yt3DgLs 版本 1797273322-71bb；后端 [68d67b] 草案）──
  {
    const TT = "document.querySelector('[data-block=tour-times]')";
    const cellSel = (id, k) => `${TT}.querySelector('[data-tour-time-cell="${id}|${k}"]')`;
    const inp = (id, k) => `${cellSel(id, k)}.querySelector('input[data-time-input]')`;
    // 输入框离开时才整理（清空要靠这一下）：headless 里 focus / blur 不一定真发生，直接派 focusout（React onBlur 听这个）。
    const type = (id, k, v) => evaluate(`const el = ${inp(id, k)}; el.focus(); $setValue(el, ${JSON.stringify(v)}); el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));`);
    const openTT = async () => {
      await openPage(`${APP}/settings/pickup-locations`);
      await waitFor("document.querySelector('[data-block=shuttle]')");
      await helpers();
    };
    await ctl({ split: true });
    await openTT();
    await sleep(400);
    check("TT：后端还没有 tour-times（404）⇒ 不出卡片，How to use 不写这几条", await evaluate(`return !${TT} && !document.querySelector('[data-howto-tour-times]') && !document.body.textContent.includes('or tour pickup times');`));

    await ctl({ tourTimes: true });
    await openTT();
    await waitFor(`${TT} && ${TT}.querySelector('tbody tr [data-tour-time-cell]')`);
    check("TT：卡片在 Tour bus 块正下面（Shuttle 块之前）", await evaluate(`return document.querySelector('[data-block=tour]').nextElementSibling === ${TT} && ${TT}.nextElementSibling === document.querySelector('[data-block=shuttle]');`));
    check("TT：列照 tour_types 数组顺序（Hotel | Upper Antelope | Hoover Dam | GC West Rim），不按字母排", await evaluate(`return [...${TT}.querySelectorAll('thead th')].map(th => th.textContent.trim()).join('|') === 'Hotel|Upper Antelope|Hoover Dam|GC West Rim';`));
    check("TT：每家 tour bus 酒店一行（Bellagio、Treasure Island），按名字排", await evaluate(`return [...${TT}.querySelectorAll('tbody tr')].map(tr => tr.children[0].textContent).join('|') === 'Bellagio|Treasure Island';`));
    check("TT：卡头写「5 times · 2 hotels」", await evaluate(`return ${TT}.querySelector('[data-tour-times-count]').textContent.replace(/\\s+/g,' ').trim() === '5 times · 2 hotels';`));
    check("TT：Treasure Island · Hoover Dam 9:59 AM，下面灰字「Guest 9:44 AM」（减 15 分钟）", await evaluate(`const c = ${cellSel(2, "hoover_dam")}; return ${inp(2, "hoover_dam")}.dataset.value === '09:59' && c.querySelector('[data-guest-time]').textContent === 'Guest 9:44 AM';`));
    check("TT：跨午夜照样往前推（00:10 ⇒ Guest 11:55 PM）", await evaluate(`return ${cellSel(2, "grand_canyon_west")}.querySelector('[data-guest-time]').textContent === 'Guest 11:55 PM';`));
    check("TT：空格子 = 不比对：虚线框、没有 Guest 字", await evaluate(`const c = ${cellSel(1, "hoover_dam")}; return ${inp(1, "hoover_dam")}.dataset.value === '' && ${inp(1, "hoover_dam")}.className.includes('border-dashed') && c.querySelector('[data-guest-time]').textContent.trim() === '';`));
    check("TT：说明文字（英文）在卡头下面", await evaluate(`return ${TT}.textContent.includes('Time the bus arrives at the hotel. Guests are told 15 minutes earlier. An empty cell means no check for that hotel and tour.');`));
    check("TT：还没改 ⇒ Save 灰着、没有 Not saved yet", await evaluate(`return ${TT}.querySelector('[data-tour-times-save]').disabled && !${TT}.querySelector('[data-cell-unsaved]') && !${TT}.querySelector('[data-tour-times-pending]');`));
    check("TT：How to use 补了 Tour pickup times 几条（英文）", await evaluate("const t = document.body.textContent.replace(/\\s+/g, ' '); return ['Tour pickup times: each row is a tour bus hotel, each column a tour.', 'Guests are told 15 minutes earlier, shown under the time as Guest.', 'The box turns orange and says Not saved yet.', 'then click Save under the table.', 'a red message says why and nothing is saved.', 'Add a time: type into an empty (dashed) box. Remove a time: clear the box. Both need Save.', 'Every change to a tour pickup time is listed in the Action Log', '(a row, the seasons, or tour pickup times), you are asked first.'].every((s) => t.includes(s));"));

    let before = (await mockLog()).length;
    await type(2, "hoover_dam", "10:05");
    await type(1, "hoover_dam", "09:30");
    await type(2, "grand_canyon_west", "");
    await sleep(200);
    check("TT：改三格 ⇒ 三格都标橙 + Not saved yet，下面写「3 changes not saved yet」，Save 能按", await evaluate(`return ${TT}.querySelectorAll('[data-dirty]').length === 3 && ${TT}.querySelectorAll('[data-cell-unsaved]').length === 3 && ${TT}.querySelector('[data-tour-times-pending]').textContent.replace(/\\s+/g,' ').trim() === '3 changes not saved yet' && !${TT}.querySelector('[data-tour-times-save]').disabled;`));
    check("TT：改了的格 Guest 字跟着变（10:05 ⇒ Guest 9:50 AM；新填 9:30 ⇒ Guest 9:15 AM；清空 ⇒ 没有 Guest）", await evaluate(`return ${cellSel(2, "hoover_dam")}.querySelector('[data-guest-time]').textContent === 'Guest 9:50 AM' && ${cellSel(1, "hoover_dam")}.querySelector('[data-guest-time]').textContent === 'Guest 9:15 AM' && ${cellSel(2, "grand_canyon_west")}.querySelector('[data-guest-time]').textContent.trim() === '';`));
    check("TT：还没按 Save ⇒ 一个 PUT 都没发（先暂存）", (await since(before, (e) => e.method === "PUT")).length === 0);
    await evaluate("window.__asked = ''; window.confirm = (m) => { window.__asked = m; return false; };");
    check("TT：有没存的格子 ⇒ 离开页面会拦（beforeunload 挂上）", await evaluate("const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented;"));
    await evaluate("const a = document.createElement('a'); a.href = '/settings/vehicles'; a.textContent = 'zz-leave'; document.body.appendChild(a); a.click();");
    await sleep(300);
    check("TT：点站内链接 ⇒ 问「Leave without saving?」，选不离开就留在本页、改动还在", (await evaluate("return window.__asked;")).includes("Leave without saving?") && (await evaluate(`return location.pathname === '/settings/pickup-locations' && ${TT}.querySelectorAll('[data-dirty]').length === 3;`)));
    await evaluate(`document.querySelectorAll('a').forEach(a => a.textContent === 'zz-leave' && a.remove());`);

    // 搜索：没存的格子留着
    await evaluate(`$setValue(${TT}.querySelector('[data-tour-times-search]'), 'treas');`);
    await sleep(150);
    check("TT：搜「treas」只剩 Treasure Island 一行", await evaluate(`return [...${TT}.querySelectorAll('tbody tr')].map(tr => tr.children[0].textContent).join('|') === 'Treasure Island';`));
    await evaluate(`$setValue(${TT}.querySelector('[data-tour-times-search]'), '');`);
    await sleep(150);
    check("TT：清掉搜索 ⇒ 被藏起来那行的改动还在（3 格）", await evaluate(`return ${TT}.querySelectorAll('[data-dirty]').length === 3;`));

    // 改回原值 ⇒ 不算改动
    await type(1, "hoover_dam", "");
    await sleep(150);
    check("TT：改回原值（清空本来就空的格）⇒ 那格不再标橙，剩 2 changes", await evaluate(`return !${cellSel(1, "hoover_dam")}.hasAttribute('data-dirty') && ${TT}.querySelector('[data-tour-times-pending]').textContent.includes('2 changes not saved yet');`));
    await type(1, "hoover_dam", "09:30");
    await sleep(150);

    // 整批 400
    await ctl({ tourFail: true });
    before = (await mockLog()).length;
    await evaluate(`${TT}.querySelector('[data-tour-times-save]').click();`);
    await waitFor(`${TT}.querySelector('[data-tour-times-result=error]')`);
    const failPut = (await since(before, (e) => e.method === "PUT" && e.path === "/api/pickup-locations/tour-times"))[0];
    check("TT：Save 发一个批量 PUT /api/pickup-locations/tour-times {changes:[3 格]}，清空的格 stop_time null", failPut && failPut.body.changes.length === 3 && failPut.body.changes.some((c) => c.location_id === 2 && c.tour_type === "hoover_dam" && c.stop_time === "10:05") && failPut.body.changes.some((c) => c.location_id === 1 && c.tour_type === "hoover_dam" && c.stop_time === "09:30") && failPut.body.changes.some((c) => c.location_id === 2 && c.tour_type === "grand_canyon_west" && c.stop_time === null), JSON.stringify(failPut?.body));
    check("TT：整批 400 ⇒ 红字照后端 detail 原文，三格改动都还在（一格都没存）", await evaluate(`const r = ${TT}.querySelector('[data-tour-times-result=error]'); return r.textContent === 'A hotel is no longer an active Tour bus pick-up. Reload the page and try again.' && r.className.includes('A32D2D') && ${TT}.querySelectorAll('[data-dirty]').length === 3;`));
    await ctl({ tourFail: false });

    // 409（跟别人同时存撞上）：同 400，红字照 detail 原文、改动保留
    await ctl({ tourConflict: true });
    await evaluate(`${TT}.querySelector('[data-tour-times-save]').click();`);
    await waitFor(`${TT}.querySelector('[data-tour-times-result=error]')?.textContent.startsWith('Someone else')`);
    check("TT：409 撞上别人同时存 ⇒ 红字照 detail 原文，三格改动都还在、Save 还能按", await evaluate(`const r = ${TT}.querySelector('[data-tour-times-result=error]'); return r.textContent === 'Someone else changed these times just now. Reload the page and try again.' && r.className.includes('A32D2D') && ${TT}.querySelectorAll('[data-dirty]').length === 3 && !${TT}.querySelector('[data-tour-times-save]').disabled;`));
    await ctl({ tourConflict: false });

    // 存成功（先展开 Action Log：收起着时面板等下次展开才拉）
    await evaluate("$btn('▸').click();");
    await waitFor("document.body.textContent.includes('Annie Z')");
    before = (await mockLog()).length;
    await evaluate(`${TT}.querySelector('[data-tour-times-save]').click();`);
    await waitFor(`${TT}.querySelector('[data-tour-times-result=ok]')`);
    await sleep(300);
    check("TT：存成功 ⇒ 绿字「✓ Saved」，不再有橙格 / Not saved yet，Save 灰回去", await evaluate(`const r = ${TT}.querySelector('[data-tour-times-result=ok]'); return r.textContent === '✓ Saved' && r.className.includes('3B6D11') && !${TT}.querySelector('[data-dirty]') && !${TT}.querySelector('[data-tour-times-pending]') && ${TT}.querySelector('[data-tour-times-save]').disabled;`));
    check("TT：用后端回来的整份替换（Bellagio · Hoover Dam = 09:30，Treasure Island · GC West 空了，卡头 5 times）", await evaluate(`return ${inp(1, "hoover_dam")}.dataset.value === '09:30' && ${inp(2, "grand_canyon_west")}.dataset.value === '' && ${TT}.querySelector('[data-tour-times-count]').textContent.replace(/\\s+/g,' ').trim() === '5 times · 2 hotels';`));
    check("TT：存完 Action Log 重拉（logVersion+1）", (await since(before, (e) => e.method === "GET" && e.path === "/api/pickup-locations/action-log")).length >= 1);
    check("TT：存完没有没存的改动 ⇒ 离开不再拦", await evaluate("const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented;"));

    // 停用的酒店不出
    await fetch(`${MOCK}/api/pickup-locations/1/active`, { method: "PATCH", body: JSON.stringify({ active: false }) });
    await openTT();
    await waitFor(`${TT} && ${TT}.querySelector('tbody tr [data-tour-time-cell]')`);
    check("TT：停用的酒店（Bellagio）不出行，卡头 1 hotel", await evaluate(`return [...${TT}.querySelectorAll('tbody tr')].map(tr => tr.children[0].textContent).join('|') === 'Treasure Island' && /· 1 hotel$/.test(${TT}.querySelector('[data-tour-times-count]').textContent.replace(/\\s+/g,' ').trim());`));
    await fetch(`${MOCK}/api/pickup-locations/1/active`, { method: "PATCH", body: JSON.stringify({ active: true }) });

    // 后端 F1：改了 Bellagio 一格没存，同页把 Bellagio 停用 ⇒ 卡片重拉后丢掉那格 + 红字，Save 不会整批 400
    await openTT();
    await waitFor(`${TT} && ${TT}.querySelector('tbody tr [data-tour-time-cell]')`);
    await type(1, "upper_antelope", "05:20");
    await sleep(200);
    check("TT F1：改 Bellagio 一格 ⇒ 1 change not saved yet", await evaluate(`return ${TT}.querySelectorAll('[data-dirty]').length === 1 && ${TT}.querySelector('[data-tour-times-pending]')?.textContent.includes('1 change not saved yet');`));
    await evaluate(`$btn('Deactivate', ${rowOf("Bellagio")}).click();`);
    await waitFor(dialog);
    await evaluate(`$btn('Deactivate', ${dialog}).click();`);
    await waitFor(`${TT}.querySelector('[data-tour-times-dropped]')`);
    check("TT F1：停用后重拉 ⇒ 那格丢掉：没有橙格 / not saved yet，Save 灰着", await evaluate(`return !${TT}.querySelector('[data-dirty]') && !${TT}.querySelector('[data-tour-times-pending]') && ${TT}.querySelector('[data-tour-times-save]').disabled && ![...${TT}.querySelectorAll('tbody tr')].some(tr => tr.children[0].textContent === 'Bellagio');`));
    check("TT F1：红字「Unsaved changes for hotels or tours no longer on the Tour bus list were dropped.」", await evaluate(`const r = ${TT}.querySelector('[data-tour-times-dropped]'); return r.textContent.replace(/\\s+/g,' ').trim() === 'Unsaved changes for hotels or tours no longer on the Tour bus list were dropped.' && r.className.includes('A32D2D');`));
    await type(2, "hoover_dam", "10:10");
    await sleep(200);
    check("TT F1：再改一格 ⇒ 红字收起，新改动照常暂存", await evaluate(`return !${TT}.querySelector('[data-tour-times-dropped]') && ${TT}.querySelectorAll('[data-dirty]').length === 1;`));
    before = (await mockLog()).length;
    await evaluate(`${TT}.querySelector('[data-tour-times-save]').click();`);
    await waitFor(`${TT}.querySelector('[data-tour-times-result=ok]')`);
    const f1Put = (await since(before, (e) => e.method === "PUT" && e.path === "/api/pickup-locations/tour-times"))[0];
    check("TT F1：Save 只带还在名单上的格（Treasure Island），存成功", f1Put && f1Put.body.changes.length === 1 && f1Put.body.changes[0].location_id === 2, JSON.stringify(f1Put?.body));
    await fetch(`${MOCK}/api/pickup-locations/1/active`, { method: "PATCH", body: JSON.stringify({ active: true }) });

    // 手机：表格在卡片里左右滑，整页不晃；说明收进 i
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await openTT();
    await waitFor(`${TT} && ${TT}.querySelector('tbody tr [data-tour-time-cell]')`);
    await sleep(300);
    check("TT 手机：整页不左右晃、说明文字收进「i」", await evaluate(`return document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 && !!${TT}.querySelector('[data-phone-info]') && ${TT}.querySelector('p').getBoundingClientRect().height === 0;`));
    await cdp("Emulation.clearDeviceMetricsOverride");
    await ctl({ tourTimes: false });
    await ctl({ split: false });
  }

  // ── G420 第三个类别 Event（Annie 2026-12-10「G420 Q1选A动手」，preview 6fMsRqciSu8AmuEMYJqgMA）──
  {
    await ctl({ split: true });
    await openPage(`${APP}/settings/pickup-locations`);
    await waitFor("document.querySelector('[data-block=shuttle]')");
    await helpers();
    check("G420：后端没带 is_event ⇒ 照旧两个勾、没有 Event 块", await evaluate("return !document.querySelector('#new-event') && !document.querySelector('[data-block=event]') && document.querySelectorAll('[data-add-type] input[type=checkbox]').length === 2;"));
    await ctl({ event: true });
    await openPage(`${APP}/settings/pickup-locations`);
    await waitFor("document.querySelector('[data-block=event] tbody tr')");
    await helpers();
    const bn = (b) => `[...document.querySelectorAll('[data-block=${b}] tbody tr')].map(tr => tr.children[0].textContent)`;
    const names = async (b) => evaluate(`return JSON.stringify(${bn(b)});`);
    check("G420：Type 三个勾，第三个叫 Event pick-up", await evaluate("return [...document.querySelectorAll('[data-add-type] label')].map(l => l.textContent.trim()).join('|') === 'Tour bus pick-up|Shuttle stop|Event pick-up';"));
    check("G420：块的顺序 Needs a type → Tour bus → Shuttle → Event", await evaluate("return [...document.querySelectorAll('[data-block]')].map(b => b.dataset.block).join(',') === 'needs-type,tour,shuttle,event';"));
    check(
      "G420：Event 块 = ZZ Test Stadium、Bellagio（also Tour bus）、ZZ Test Airport（also Shuttle）；标题 Event 3 locations",
      await evaluate(`const n = ${bn("event")}; return n.length === 3 && n.some(x => x.startsWith('ZZ Test Stadium') && !x.includes('also')) && n.some(x => x.startsWith('Bellagio') && x.includes('also Tour bus') && !x.includes('also Event')) && n.some(x => x.startsWith('ZZ Test Airport') && x.includes('also Shuttle')) && /^Event\\s*3 locations$/.test(document.querySelector('[data-block=event] h2').textContent.trim());`),
      await names("event"),
    );
    check("G420：只勾 Event 的点不在 Needs a type（只剩 The Strat）", await evaluate(`const n = ${bn("needs-type")}; return n.length === 1 && n[0].startsWith('The Strat');`), await names("needs-type"));
    check("G420：Tour bus 块的 Bellagio 标 also Event；Shuttle 块的 ZZ Test Airport 标 also Event；Stadium 不在这两块", await evaluate(`const t = ${bn("tour")}, s = ${bn("shuttle")}; return t.some(x => x.startsWith('Bellagio') && x.includes('also Event')) && s.some(x => x.startsWith('ZZ Test Airport') && x.includes('also Event')) && ![...t, ...s].some(x => x.startsWith('ZZ Test Stadium'));`), (await names("tour")) + (await names("shuttle")));
    check("G420：Event 块没有 Times / Direction 列、没有 Tour bus departure 勾", await evaluate("const h = [...document.querySelectorAll('[data-block=event] thead th')].map(t => t.textContent.trim()); return h[0] === 'Hotel Name' && !h.some(x => x.startsWith('Times') || x === 'Direction') && !document.querySelector('[data-block=event]').textContent.includes('Tour bus departure');"));
    check("G420：Needs a type 黄条写 tick Tour bus, Shuttle, Event, or more than one，三个勾", await evaluate("const b = document.querySelector('[data-block=needs-type]'); return b.textContent.includes('tick Tour bus, Shuttle, Event, or more than one, then Save') && b.querySelectorAll('tbody input[type=checkbox]').length === 3;"));
    check(
      "G420：How to use 换成三块的说法（preview ④ 原文）",
      await evaluate("const t = document.body.textContent.replace(/\\s+/g, ' '); return ['tick at least one type (Tour bus pick-up, Shuttle stop, Event pick-up), then click Add.', 'The list has three blocks: Tour bus, Shuttle and Event.', 'marked “also Tour bus”, “also Shuttle” or “also Event”. One search box covers all three.', 'Needs a type: a yellow bar lists places with no type ticked. Tick at least one type on each one, then Save.', 'Event block: places for Special Event trips, such as game-day buses, airport transfers and concerts. They have no Times; the pick-up time comes from the order. Ticking Event does not change which orders match the place.'].every((x) => t.includes(x)) && !t.includes('tick Tour bus pick-up, Shuttle stop, or both');"),
    );
    // 搜索：一个搜索框三块一起搜
    await evaluate("$setValue(document.querySelector('[aria-label=Search]'), 'stadium');");
    await sleep(200);
    check("G420：搜 stadium ⇒ Event 块只剩 ZZ Test Stadium", await evaluate(`const n = ${bn("event")}; return n.length === 1 && n[0].startsWith('ZZ Test Stadium');`), await names("event"));
    await evaluate("$setValue(document.querySelector('[aria-label=Search]'), '');");
    await sleep(200);

    // Add：三个都不勾 ⇒ 红字后端原话、不发请求；只勾 Event ⇒ POST is_event true，出现在 Event 块
    await evaluate("$setValue(document.querySelector('#new-name'), 'ZZ Test Event Arena');");
    let b0 = (await mockLog()).length;
    await evaluate("$btn('Add').click();");
    check("G420：三个都不勾按 Add ⇒ 红字 Pick at least one type: Tour bus pick-up, Shuttle stop or Event pick-up.，不发请求", (await waitFor("document.body.textContent.includes('Pick at least one type: Tour bus pick-up, Shuttle stop or Event pick-up.')")) && (await since(b0, (e) => e.method === "POST")).length === 0);
    await evaluate("document.querySelector('[data-add-type] #new-event').click();");
    b0 = (await mockLog()).length;
    await evaluate("$btn('Add').click();");
    await waitFor("document.body.textContent.includes('✓ Added')");
    const evPost = (await since(b0, (e) => e.method === "POST"))[0];
    check("G420：只勾 Event pick-up 再 Add ⇒ POST is_event true / is_tour_bus false / is_shuttle false / times []", evPost?.body?.is_event === true && evPost.body.is_tour_bus === false && evPost.body.is_shuttle === false && Array.isArray(evPost.body.times) && evPost.body.times.length === 0, JSON.stringify(evPost?.body));
    check("G420：新点出现在 Event 块、不在 Needs a type / Tour bus / Shuttle", await waitFor(`${bn("event")}.some(x => x.startsWith('ZZ Test Event Arena')) && !${bn("needs-type")}.some(x => x.startsWith('ZZ Test Event Arena')) && !${bn("tour")}.some(x => x.startsWith('ZZ Test Event Arena')) && !${bn("shuttle")}.some(x => x.startsWith('ZZ Test Event Arena'))`), await names("event"));

    // Needs a type：勾 Shuttle + Event 按 Save ⇒ PUT 两个都 true（后面手机那组要 The Strat 回 Shuttle 块，所以不只勾 Event）
    const nt = "document.querySelector('[data-block=needs-type] tbody tr')";
    b0 = (await mockLog()).length;
    await evaluate(`${nt}.querySelectorAll('input[type=checkbox]')[1].click(); ${nt}.querySelectorAll('input[type=checkbox]')[2].click();`);
    await evaluate(`$btn('Save', ${nt}).click();`);
    await waitFor("!document.querySelector('[data-block=needs-type]')");
    const ntPut = (await since(b0, (e) => e.method === "PUT"))[0];
    check("G420：Needs a type 勾 Shuttle + Event 按 Save ⇒ PUT is_event true / is_shuttle true，The Strat 进 Event 块（标 also Shuttle）", ntPut?.body?.is_event === true && ntPut.body.is_tour_bus === false && ntPut.body.is_shuttle === true && (await waitFor(`${bn("event")}.some(x => x.startsWith('The Strat') && x.includes('also Shuttle'))`)), JSON.stringify(ntPut?.body));

    // Event 块 ✏ Edit：三个勾；全不勾 Save ⇒ 红字、不发请求；Cancel
    const stad = `[...document.querySelectorAll('[data-block=event] tbody tr')].find(tr => tr.children[0].textContent.startsWith('ZZ Test Stadium'))`;
    await evaluate(`[...${stad}.querySelectorAll('button')].find(b => b.textContent.includes('Edit')).click();`);
    const evEdit = "document.querySelector('[data-block=event] [data-edit-row]')";
    await waitFor(evEdit);
    check("G420：Event 块 ✏ Edit 有三个勾、Event pick-up 勾着，没有时刻表", await evaluate(`const c = ${evEdit}.querySelectorAll('[data-type-checks] input'); return c.length === 3 && !c[0].checked && !c[1].checked && c[2].checked && !document.querySelector('[data-block=event] [data-times-editor]');`));
    await evaluate(`${evEdit}.querySelectorAll('[data-type-checks] input')[2].click();`);
    b0 = (await mockLog()).length;
    await evaluate(`$btn('Save', ${evEdit}).click();`);
    check("G420：Edit 全不勾按 Save ⇒ 红字后端原话、不发请求、编辑行还开着", (await waitFor(`${evEdit}?.textContent.includes('Pick at least one type: Tour bus pick-up, Shuttle stop or Event pick-up.')`)) && (await since(b0, (e) => e.method === "PUT")).length === 0);
    await evaluate(`${evEdit}.querySelectorAll('[data-type-checks] input')[0].click();`);
    b0 = (await mockLog()).length;
    await evaluate(`$btn('Save', ${evEdit}).click();`);
    await waitFor(`!${evEdit}`);
    const evPut = (await since(b0, (e) => e.method === "PUT"))[0];
    check("G420：改成只勾 Tour bus 按 Save ⇒ PUT is_event false / is_tour_bus true，搬到 Tour bus 块", evPut?.body?.is_event === false && evPut.body.is_tour_bus === true && (await waitFor(`${bn("tour")}.some(x => x.startsWith('ZZ Test Stadium')) && !${bn("event")}.some(x => x.startsWith('ZZ Test Stadium'))`)), JSON.stringify(evPut?.body));

    // 手机：三个勾折行、整页不左右晃
    await cdp("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    await openPage(`${APP}/settings/pickup-locations`);
    await waitFor("document.querySelector('[data-block=event] tbody tr')");
    await evaluate("document.querySelector('[data-phone-fold=\"add-location\"]').click();");
    await sleep(200);
    check("G420 手机：Event 块在、三个勾都看得见、整页不左右晃", await evaluate("const r = [...document.querySelectorAll('[data-add-type] label')].map(l => l.getBoundingClientRect()); return !!document.querySelector('[data-block=event]') && r.length === 3 && r.every(x => x.width > 0 && x.right <= document.documentElement.clientWidth) && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;"));
    await cdp("Emulation.clearDeviceMetricsOverride");
    await ctl({ event: false });
    await ctl({ split: false });
  }

  // Samsara 到站（后端 samsara-arrivals）：编辑行里填接客门口的坐标 + 半径，先暂存、按 Save 才存（PUT 之后另发 PATCH …/arrival-point）。
  {
    const er = "document.querySelector('[data-edit-row]')";
    const inp = (label) => `${er}.querySelector('[data-arrival-point] input[aria-label="${label}"]')`;
    const openBellagio = async () => {
      await evaluate(`$btn('✏ Edit', ${rowOf("Bellagio")}).click();`);
      await waitFor(er);
    };
    await goto(`${APP}/settings/pickup-locations`);
    await waitFor(rowOf("Bellagio"), 30000);
    await helpers();
    await openBellagio();
    check("旧后端（GET 没有 latitude）：编辑行没有坐标格", await evaluate(`return !${er}.querySelector('[data-arrival-point]');`));
    await evaluate(`$btn('Cancel', ${er}).click();`);
    await ctl({ arrival: true });
    await goto(`${APP}/settings/pickup-locations`);
    await waitFor(rowOf("Bellagio"), 30000);
    await helpers();
    check("新后端、还没填坐标：看的行不写 Pickup point", await evaluate(`return !${rowOf("Bellagio")}.querySelector('[data-arrival-point-view]');`));
    await openBellagio();
    check("编辑行：酒店名下面 Pickup point (live tracking)，一格 Coordinates 空着（提示 e.g. 36.106711, -115.176612），半径默认 10；没有 Latitude / Longitude 两格", await evaluate(`return ${er}.querySelector('[data-arrival-point]').textContent.includes('Pickup point (live tracking)') && ${inp("Coordinates")}.value === '' && ${inp("Coordinates")}.placeholder === 'e.g. 36.106711, -115.176612' && ${inp("Radius in meters")}.value === '10' && !${inp("Latitude")} && !${inp("Longitude")};`));
    // 只贴一个数：不发请求、红字，改动留着
    await evaluate(`$setValue(${inp("Coordinates")}, '36.1126');`);
    let before = (await mockLog()).length;
    await evaluate(`$btn('Save', ${er}).click();`);
    await sleep(300);
    check("只贴一个数按 Save：不发请求、红字 Paste the coordinates as latitude, longitude…、改动留着", (await since(before, (e) => e.method === "PUT" || e.method === "PATCH")).length === 0 && (await evaluate(`return ${er}.textContent.includes('Could not save: Paste the coordinates as latitude, longitude — for example 36.106711, -115.176612.') && ${inp("Coordinates")}.value === '36.1126';`)));
    // 贴反了（经度在前）：纬度超出 -90..90
    await evaluate(`$setValue(${inp("Coordinates")}, '-115.1767, 36.1126');`);
    await evaluate(`$btn('Save', ${er}).click();`);
    await sleep(300);
    check("贴反了：不发请求、红字 Those coordinates are not on the map. Latitude comes first…", (await since(before, (e) => e.method === "PUT" || e.method === "PATCH")).length === 0 && (await evaluate(`return ${er}.textContent.includes('Those coordinates are not on the map. Latitude comes first (between -90 and 90), then longitude (between -180 and 180).');`)));
    await evaluate(`$setValue(${inp("Coordinates")}, '36.1126, -115.1767'); $setValue(${inp("Radius in meters")}, '0');`);
    await evaluate(`$btn('Save', ${er}).click();`);
    await sleep(300);
    check("半径 0：不发请求、红字 Radius must be a whole number of meters from 1 to 500.", (await since(before, (e) => e.method === "PUT" || e.method === "PATCH")).length === 0 && (await evaluate(`return ${er}.textContent.includes('Radius must be a whole number of meters from 1 to 500.');`)));
    await evaluate(`$setValue(${inp("Radius in meters")}, '15');`);
    before = (await mockLog()).length;
    await evaluate(`$btn('Save', ${er}).click();`);
    await waitFor(`!${er} && ${rowOf("Bellagio")}?.querySelector('[data-arrival-point-view]')`);
    const sent = await since(before, (e) => e.method === "PUT" || e.method === "PATCH");
    check("Save：先 PUT 酒店，再 PATCH arrival-point，一格拆成 {latitude, longitude, radius_m}（数字）", sent.length === 2 && sent[0].method === "PUT" && sent[1].method === "PATCH" && sent[1].path.endsWith("/arrival-point") && JSON.stringify(sent[1].body) === JSON.stringify({ latitude: 36.1126, longitude: -115.1767, radius_m: 15 }), JSON.stringify(sent));
    check("存好：绿字 ✓ Saved Bellagio，看的行写 Pickup point: 36.1126, -115.1767 (15 m)", await evaluate(`return document.body.textContent.includes('✓ Saved Bellagio') && ${rowOf("Bellagio")}.querySelector('[data-arrival-point-view]').textContent.replace(/\s+/g, ' ').trim() === 'Pickup point: 36.1126, -115.1767 (15 m)';`), await evaluate(`return ${rowOf("Bellagio")}?.querySelector('[data-arrival-point-view]')?.textContent;`));
    // 再点 Edit：存好的坐标照 Google Maps 的写法回到一格里
    await openBellagio();
    check("再点 Edit：Coordinates 一格写 36.1126, -115.1767", await evaluate(`return ${inp("Coordinates")}.value === '36.1126, -115.1767';`), await evaluate(`return ${inp("Coordinates")}?.value;`));
    // 空格分开也认
    await evaluate(`$setValue(${inp("Coordinates")}, '36.2  -115.2');`);
    before = (await mockLog()).length;
    await evaluate(`$btn('Save', ${er}).click();`);
    await waitFor(`!${er}`);
    const spaced = (await since(before, (e) => e.method === "PATCH"))[0];
    check("空格分开（36.2  -115.2）也认：PATCH {36.2, -115.2}", JSON.stringify(spaced?.body) === JSON.stringify({ latitude: 36.2, longitude: -115.2, radius_m: 15 }), JSON.stringify(spaced?.body));
    // 只改了别的格：不发 PATCH
    await openBellagio();
    await evaluate(`$setValue(${er}.querySelector('input[aria-label="Short (for SMS)"]'), 'Bell lobby');`);
    before = (await mockLog()).length;
    await evaluate(`$btn('Save', ${er}).click();`);
    await waitFor(`!${er}`);
    check("坐标没改、只改 Short：只 PUT，不发 PATCH", (await since(before, (e) => e.method === "PATCH")).length === 0 && (await since(before, (e) => e.method === "PUT")).length === 1);
    // 坐标存不上：酒店已存、红字写清楚只有坐标没存，编辑行留着
    await ctl({ arrivalFail: true });
    await openBellagio();
    await evaluate(`$setValue(${inp("Coordinates")}, '');`);
    await evaluate(`$btn('Save', ${er}).click();`);
    check("PATCH 失败：红字 The hotel was saved, but not the pickup point…，编辑行留着、改动还在", await waitFor(`${er}?.textContent.includes('The hotel was saved, but not the pickup point:') && ${inp("Coordinates")}.value === ''`));
    await ctl({ arrivalFail: false });
    before = (await mockLog()).length;
    await evaluate(`$btn('Save', ${er}).click();`);
    await waitFor(`!${er}`);
    const clear = (await since(before, (e) => e.method === "PATCH"))[0];
    check("Coordinates 清空再 Save：PATCH 送 latitude / longitude null（不再记这家），看的行不写 Pickup point", JSON.stringify(clear?.body) === JSON.stringify({ latitude: null, longitude: null, radius_m: 15 }) && (await waitFor(`!${rowOf("Bellagio")}.querySelector('[data-arrival-point-view]')`)), JSON.stringify(clear?.body));
    await ctl({ arrival: false });
  }

  // 手机版（Annie 2026-11-01 手机版规则）：+ Add New Location 默认收起、Export / Import 进 ⋯、How to use 在最底、表格左右滑不挤
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await goto(`${APP}/settings/pickup-locations`);
  await waitFor("document.querySelectorAll('tbody tr').length > 0", 30000);
  await sleep(300);
  const shown = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && e.getBoundingClientRect().height > 0; })()`;
  const howTop = "(() => { const d = [...document.querySelectorAll('details')].find(x => /How to use/.test(x.querySelector('summary')?.textContent || '') && x.getBoundingClientRect().height > 0); return d ? d.getBoundingClientRect().top + scrollY : -1; })()";
  const noSideScroll = "document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1";
  check("手机：+ Add New Location 默认收起", !(await evaluate(`return ${shown("#new-name")};`)));
  check("手机：地点列表在第一屏（表格顶 < 450px）", (await evaluate("return document.querySelector('table').getBoundingClientRect().top;")) < 450);
  check("手机：How to use 在列表下面", await evaluate(`const t = document.querySelector('table').getBoundingClientRect().bottom + scrollY; return ${howTop} > t;`));
  check("手机：Export 收进 ⋯（不直接显示）", !(await evaluate("return [...document.querySelectorAll('button')].some(b => /Export/.test(b.textContent) && b.getBoundingClientRect().height > 0);")) && (await evaluate(`return ${shown("[data-phone-more]")};`)));
  await evaluate("document.querySelector('[data-phone-more]').click();");
  await sleep(200);
  check("手机：点 ⋯ 出 Export", await evaluate("return [...document.querySelectorAll('[data-phone-more-menu] button')].some(b => /Export/.test(b.textContent));"));
  check("手机：表格不挤（最小 760px，在卡片里左右滑）、整页不左右晃", (await evaluate("return document.querySelector('table').getBoundingClientRect().width;")) >= 760 && (await evaluate(`return ${noSideScroll};`)));
  await evaluate("document.querySelector('[data-phone-fold=\"add-location\"]').click();");
  await sleep(200);
  check("手机：点 + Add New Location 展开、一列排（Hotel Name 框宽 > 250px）", (await evaluate(`return ${shown("#new-name")};`)) && (await evaluate("return document.querySelector('#new-name').getBoundingClientRect().width;")) > 250);
  await cdp("Emulation.clearDeviceMetricsOverride");
  await goto(`${APP}/settings/pickup-locations`);
  await waitFor("document.querySelectorAll('tbody tr').length > 0", 30000);
  await sleep(300);
  check("电脑：Add 表单照旧展开、How to use 照旧在最上面、Export 照旧直接显示", (await evaluate(`return ${shown("#new-name")};`)) && (await evaluate(`return ${howTop} < document.querySelector('table').getBoundingClientRect().top + scrollY;`)) && (await evaluate("return [...document.querySelectorAll('button')].some(b => /Export/.test(b.textContent) && b.getBoundingClientRect().height > 0);")));
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
