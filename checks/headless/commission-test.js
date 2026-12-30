// 用 Chrome DevTools 协议驱动 headless Chrome，检查 Settings › Human Resource › Guide & Driver Commission + 销售报表 Add-ons。
// 前提：mock 在 8799，next dev 在 3198（API_PROXY_TARGET 和 LEGACY 都指向 mock）。
const { spawn } = require("child_process");
const path = require("path");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP_URL || "http://localhost:3198";
const MOCK = process.env.MOCK_URL || "http://localhost:8799";
const PORT = Number(process.env.CDP_PORT || 9333);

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
window.$setValue = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  if (el.tagName === 'SELECT') el.dispatchEvent(new Event('input', { bubbles: true }));
};
window.$btn = (text, root=document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text));
window.$txt = (el) => el ? el.textContent.replace(/\\s+/g, ' ').trim() : null;
`;
async function helpers() {
  await evaluate(HELPERS);
}

// ── HR › Guide & Driver Commission（preview v2.7；mock = commission-mock.js） ──
// 截图（给检查包用）：SHOTS_DIR=<目录> 时整页存 PNG，不设就不截。
async function shot(name) {
  if (!process.env.SHOTS_DIR) return;
  const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  require("fs").writeFileSync(require("path").join(process.env.SHOTS_DIR, `${name}.png`), Buffer.from(data, "base64"));
}
async function since(before, filter = () => true) {
  return (await mockLog()).slice(before).filter(filter);
}
const TAB = `document.querySelector('[data-hr-tab="commission"]')`;
const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const row = (id) => `document.querySelector('[data-entry-row="${id}"]')`;
const text = async (expr) => evaluate(`return $txt(${expr});`);
const FAKE_NOW = `(() => {
  const Real = Date;
  const off = Real.parse("2026-12-26T20:00:00Z") - Real.now();
  class FakeDate extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); }
    static now() { return Real.now() + off; }
  }
  globalThis.Date = FakeDate;
})();`;

async function openCommission() {
  await goto(`${APP}/settings/hr`);
  if (!(await waitFor(TAB, 20000))) return false;
  await helpers();
  await evaluate(`window.__confirms = []; window.confirm = (m) => { window.__confirms.push(m); return false; };`);
  await evaluate(`${TAB}.click();`);
  return waitFor(`${q("[data-commission-table]")} || document.body.textContent.includes('No commission rows')`, 15000);
}

async function run() {
  // ① Super Admin
  await ctl({ reset: true, role: "superadmin", supplier: false, saveFailIndex: null, paidFail: false, salesNoMoney: false });
  check("Super Admin：HR 有 Guide & Driver Commission 页签，打开出表", await openCommission());
  check("页签粗体、不上色（同 Working Record）", await evaluate(`const s = getComputedStyle(${TAB}); return s.fontWeight === '700' && s.backgroundColor === 'rgb(26, 26, 26)';`), await evaluate(`const s = getComputedStyle(${TAB}); return s.backgroundColor + ' ' + s.fontWeight;`));
  const range = await text(q("[data-commission-range]"));
  check("默认这一周：Week 52 · Dec 21–27, 2026（周一开始）", range === "Week 52 · Dec 21–27, 2026", range);
  const heads = await evaluate(`return [...document.querySelectorAll('[data-commission-table] thead th')].map(t => t.textContent.trim());`);
  check("Admin 表头：Supplier Pay NPE? / Due Guide / Due Driver / Commission 都有；没有 Supplier check（后端没有 supplier 接口）",
    heads.join("|") === "Supplier Pay NPE?|From|Order # (CHD#)|Supplier Conf.|Lead Guest Name|Service Date|# of Pax|Product Name|Week #|Tour Guide|Due Guide|Bus Driver|Due Driver|Commission|Status|", heads.join("|"));
  check("supplier 接口 404 ⇒ 不出 Supplier files 一条", !(await evaluate(`return !!${q("[data-supplier-files]")};`)));
  const groups = await evaluate(`return [...document.querySelectorAll('[data-tour-group]')].map(r => r.dataset.tourGroup);`);
  check("按团分两段：Grand Canyon West 在前、Grand Canyon South 在后", groups.join("|") === "Grand Canyon West|Grand Canyon South", groups.join("|"));
  const gw = await text(`document.querySelector('[data-tour-group="Grand Canyon West"]')`);
  check("West 段小标题：2 rows · 7 pax · $182.00 commission · $32.00 paid · $150.00 pending", gw === "Grand Canyon West · 2 rows · 7 pax · $182.00 commission · $32.00 paid · $150.00 pending", gw);
  const gs = await text(`document.querySelector('[data-tour-group="Grand Canyon South"]')`);
  check("South 段小标题：3 rows · 13 pax · $210.00 · $120.00 paid · $90.00 pending", gs === "Grand Canyon South · 3 rows · 13 pax · $210.00 commission · $120.00 paid · $90.00 pending", gs);
  check("不出两边加在一起的总数（没有 $392.00）", !(await evaluate(`return document.querySelector('[data-commission]').textContent.includes('$392.00');`)));
  const r11 = await text(row(11));
  check("行 CHD4TT10A：From Guide + edited by、$30.00 / pax、导游司机各 $75.00、$150.00", r11.includes("Guide") && r11.includes("edited by ZZ Test Lisa") && r11.includes("$30.00 / pax") && r11.includes("$75.00") && r11.includes("$150.00"), r11);
  check("Week # 由日期算（52）", r11.includes("52"));

  // Totals by person
  const tw = await text(`document.querySelector('[data-totals-tour="Grand Canyon West"]')`);
  check("Totals by person：West 一张（Ben $75.00 pending）", tw.includes("Grand Canyon West · 2 rows · $182.00 · $32.00 paid · $150.00 pending") && tw.includes("ZZ Test Ben"), tw);
  const ts = await text(`document.querySelector('[data-totals-tour="Grand Canyon South"]')`);
  check("Totals by person：South 一张（Al 两行算 $30.00 pending）", ts.includes("Grand Canyon South · 3 rows · $210.00 · $120.00 paid · $90.00 pending"), ts);

  // 团筛选：发 tour=<manifest id> 给后端（4d 合同），CSV 也带
  let bt = (await mockLog()).length;
  await evaluate(`$setValue(document.querySelector('select[aria-label="Tour"]'), '11');`);
  await waitFor(`!document.querySelector('[data-tour-group="Grand Canyon South"]') && !!document.querySelector('[data-tour-group="Grand Canyon West"]')`, 5000);
  const tq = await since(bt, (e) => e.path === "/api/commission/entries");
  check("Tour 选 Grand Canyon West ⇒ GET entries 带 tour=11，只剩 West 段", tq.some((e) => e.query.includes("tour=11")) && (await evaluate(`return !!document.querySelector('[data-tour-group="Grand Canyon West"]');`)), tq.map((e) => e.query).join(" "));
  check("Export CSV 也带 tour=11", (await evaluate(`return [...document.querySelectorAll('a')].find(a => a.textContent.includes('Export CSV'))?.getAttribute('href') || '';`)).includes("tour=11"));
  await evaluate(`$setValue(document.querySelector('select[aria-label="Tour"]'), '');`);
  await waitFor(`!!document.querySelector('[data-tour-group="Grand Canyon South"]')`, 5000);

  // CSV
  const csv = await evaluate(`return [...document.querySelectorAll('a')].find(a => a.textContent.includes('Export CSV'))?.getAttribute('href');`);
  check("Export CSV 链到 entries.csv?from=2026-12-21&to=2026-12-27", csv === "/api/commission/entries.csv?from=2026-12-21&to=2026-12-27", csv);

  // 改一行（先选后存）
  await evaluate(`$btn('Edit', ${row(11)}).click();`);
  await waitFor(`${row(11)}.querySelector('input[aria-label="# of pax"]')`, 3000);
  await evaluate(`$setValue(${row(11)}.querySelector('input[aria-label="# of pax"]'), '4');`);
  await sleep(200);
  check("改人数：行变淡黄、写 was 5、「1 change not saved」", await evaluate(`return ${row(11)}.className.includes('fef3c7') && ${row(11)}.textContent.includes('was 5') && document.body.textContent.includes('1 change not saved');`));
  // 换页签要问
  await evaluate(`document.querySelector('[data-hr-tab="people"]')?.click();`);
  await sleep(200);
  check("有没存的改动换页签先问（Leave without saving?）", (await evaluate(`return window.__confirms.length;`)) >= 1 && (await evaluate(`return !!${TAB} && ${TAB}.getAttribute('aria-selected') === 'true';`)));
  // 换周也问
  const nConf = await evaluate(`return window.__confirms.length;`);
  await evaluate(`document.querySelector('[aria-label="Next week"]').click();`);
  await sleep(200);
  check("有没存的改动换周先问，答 No 留在 Week 52", (await evaluate(`return window.__confirms.length;`)) === nConf + 1 && (await text(q("[data-commission-range]"))).startsWith("Week 52"));

  let before = (await mockLog()).length;
  await evaluate(`${q("[data-commission-save]")}.click();`);
  await waitFor(`document.body.textContent.includes('Saved')`, 5000);
  let saves = await since(before, (e) => e.path === "/api/commission/entries/save");
  check("Save changes：只发改了的键 {id:11, pax:'4'}", saves.length === 1 && JSON.stringify(saves[0].body) === JSON.stringify({ rows: [{ id: 11, pax: "4" }] }), JSON.stringify(saves[0]?.body));
  check("存好绿字 Saved", await evaluate(`const s = [...document.querySelectorAll('span')].find(e => e.textContent.trim() === 'Saved'); return !!s && getComputedStyle(s).color === 'rgb(30, 107, 67)';`));

  // 页面先挡人数
  await evaluate(`$btn('Edit', ${row(15)}).click();`);
  await waitFor(`${row(15)}.querySelector('input[aria-label="# of pax"]')`, 3000);
  await evaluate(`$setValue(${row(15)}.querySelector('input[aria-label="# of pax"]'), '0');`);
  before = (await mockLog()).length;
  await evaluate(`${q("[data-commission-save]")}.click();`);
  await sleep(400);
  check("人数 0：不发请求、行下红字原句", (await since(before, (e) => e.path === "/api/commission/entries/save")).length === 0 && (await evaluate(`return ${row(15)}.textContent.includes('# of pax must be a whole number from 1 to 999.');`)));
  await evaluate(`$setValue(${row(15)}.querySelector('input[aria-label="# of pax"]'), '7');`);
  // 后端回失败（第 0 行）
  await ctl({ saveFailIndex: 0 });
  before = (await mockLog()).length;
  await evaluate(`${q("[data-commission-save]")}.click();`);
  await sleep(800);
  check("后端某行失败：那一行红字后端原句，草稿留着（淡黄）", await evaluate(`return ${row(15)}.textContent.includes('# of pax must be a whole number from 1 to 999.') && ${row(15)}.className.includes('fef3c7');`));
  check("上面红字：Some rows were not saved.", await evaluate(`return document.body.textContent.includes('Some rows were not saved. See the red text on those rows.');`));
  await ctl({ saveFailIndex: null });
  await evaluate(`$btn('Cancel', ${row(15)}).click();`);
  await sleep(200);

  // 补漏报：输单号带出
  await evaluate(`$btn('+ Add a missed sale').click();`);
  await waitFor(q("[data-new-row]"), 8000);
  check("+ Add a missed sale 是灰绿 #6b8e74", await evaluate(`return getComputedStyle($btn('+ Add a missed sale')).backgroundColor === 'rgb(107, 142, 116)';`));
  await evaluate(`const i = ${q("[data-new-row]")}.querySelector('input[aria-label="Order #"]'); $setValue(i, 'CHD7KQ2XA'); i.dispatchEvent(new FocusEvent('blur')); i.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));`);
  await waitFor(`${q("[data-new-row]")}.querySelector('input[aria-label="Lead guest name"]').value === 'ZZ Test Olivia'`, 5000);
  const nr = await evaluate(`const r = ${q("[data-new-row]")}; return [r.querySelector('input[aria-label="Lead guest name"]').value, r.querySelector('input[aria-label="Service date"]').value, r.querySelector('select[aria-label="Tour guide"]').value, r.querySelector('select[aria-label="Bus driver"]').value];`);
  check("输单号按 Tab：客人、日期、导游、司机带出（Main manifest + Dispatch）", nr.join("|") === "ZZ Test Olivia|2026-12-22|hr:201|hr:301", nr.join("|"));
  await evaluate(`$setValue(${q("[data-new-row]")}.querySelector('select[aria-label="Product name"]'), '1'); $setValue(${q("[data-new-row]")}.querySelector('input[aria-label="# of pax"]'), '4'); $setValue(${q("[data-new-row]")}.querySelector('input[aria-label="Supplier Conf."]'), 'P-88213');`);
  await sleep(200);
  check("新行选了 West 的 add-on ⇒ 落在 Grand Canyon West 段", await evaluate(`const g = document.querySelector('[data-tour-group="Grand Canyon West"]'); const n = ${q("[data-new-row]")}; return !!(g.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) && !(document.querySelector('[data-tour-group="Grand Canyon South"]').compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING);`));
  before = (await mockLog()).length;
  await evaluate(`${q("[data-commission-save]")}.click();`);
  await waitFor(`!document.querySelector('[data-new-row]')`, 5000);
  saves = await since(before, (e) => e.path === "/api/commission/entries/save");
  const nb = saves[0]?.body?.rows?.[0];
  check("新行存的键：order / conf / guest / date / pax / addon / guide / driver", nb && nb.order_number === "CHD7KQ2XA" && nb.supplier_conf === "P-88213" && nb.lead_guest_name === "ZZ Test Olivia" && nb.service_date === "2026-12-22" && nb.pax === "4" && nb.addon_id === 1 && nb.guide?.hr_id === 201 && nb.driver?.hr_id === 301 && !("id" in nb), JSON.stringify(nb));

  // 多个团期 ⇒ 选一天；找不到 ⇒ 黄框
  await evaluate(`$btn('+ Add a missed sale').click();`);
  await waitFor(q("[data-new-row]"), 8000);
  await evaluate(`const i = ${q("[data-new-row]")}.querySelector('input[aria-label="Order #"]'); $setValue(i, 'CHDMULTI'); i.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));`);
  check("单号有两个团期：黄框让人选", await waitFor(`document.body.textContent.includes('This order has more than one tour date. Pick one:')`, 5000));
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('12/24/2026')).click();`);
  await sleep(200);
  check("选了 12/24 ⇒ 日期、导游带出", await evaluate(`const r = ${q("[data-new-row]")}; return r.querySelector('input[aria-label="Service date"]').value === '2026-12-24' && r.querySelector('select[aria-label="Tour guide"]').value === 'hr:202';`));
  await evaluate(`const i = ${q("[data-new-row]")}.querySelector('input[aria-label="Order #"]'); $setValue(i, 'CHD9ZZ000'); i.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));`);
  check("找不到的单号：黄框 not on Main Manifest", await waitFor(`document.body.textContent.includes('CHD9ZZ000 is not on Main Manifest. Fill in the other cells by hand.')`, 5000));
  await evaluate(`$btn('Remove', ${q("[data-new-row]")}).click();`);
  await sleep(200);

  // Admin：改 Paid、Supplier Pay、删
  await evaluate(`$setValue(${row(11)}.querySelector('select[aria-label="Status"]'), 'paid'); $setValue(${row(14)}.querySelector('select[aria-label="Supplier Pay NPE?"]'), 'yes');`);
  await evaluate(`$btn('Delete', ${row(15)}).click();`);
  await sleep(200);
  check("删先暂存：划线 + Undo delete", await evaluate(`return ${row(15)}.className.includes('line-through') && !!$btn('Undo delete', ${row(15)});`));
  before = (await mockLog()).length;
  await evaluate(`${q("[data-commission-save]")}.click();`);
  await sleep(1200);
  const after = await since(before);
  const sv = after.find((e) => e.path === "/api/commission/entries/save");
  check("Supplier Pay：save 带 {id:14, supplier_pay:'yes'}", sv && JSON.stringify(sv.body.rows) === JSON.stringify([{ id: 14, supplier_pay: "yes" }]), JSON.stringify(sv?.body));
  check("删：DELETE /api/commission/entries/15", after.some((e) => e.method === "DELETE" && e.path === "/api/commission/entries/15"));
  const pd = after.find((e) => e.path === "/api/commission/entries/paid");
  check("改 Paid：POST paid {ids:[11], paid:true}", pd && JSON.stringify(pd.body) === JSON.stringify({ ids: [11], paid: true }), JSON.stringify(pd?.body));

  // History
  await evaluate(`$btn('History', ${row(11)}).click();`);
  check("History 弹窗：谁、几点、# of Pax 4 → 5", await waitFor(`document.body.textContent.includes('History · CHD4TT10A') && document.body.textContent.includes('4 → 5') && document.body.textContent.includes('ZZ Test Lisa')`, 5000));
  await evaluate(`$btn('Close').click();`);
  await sleep(200);

  // Add-ons 设置
  check("Admin：有 Add-ons 卡（4 行）", await evaluate(`return document.querySelectorAll('[data-addon-row]').length === 4;`));
  await evaluate(`$btn('New rate', document.querySelector('[data-addon-row="2"]')).click();`);
  await sleep(150);
  await evaluate(`const r = document.querySelector('[data-addon-row="2"]'); $setValue(r.querySelector('input[aria-label^="New rate for"]'), '18.00'); $setValue(r.querySelector('input[aria-label$="starts"]'), '2027-01-01');`);
  await evaluate(`$btn('+ Add an add-on').click();`);
  await sleep(150);
  await evaluate(`const r = document.querySelector('[data-addon-new]'); $setValue(r.querySelector('select'), '11'); $setValue(r.querySelector('input[aria-label="Button text for the new add-on"]'), 'Skywalk'); $setValue(r.querySelector('input[aria-label="Product name for the new add-on"]'), 'GCW - Skywalk'); $setValue(r.querySelector('input[aria-label="Commission per pax for the new add-on"]'), '5.00'); $setValue(r.querySelector('input[aria-label="New add-on starts"]'), '2026-12-26');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save add-ons').click();`);
  await sleep(1200);
  const ad = await since(before);
  const putA = ad.find((e) => e.path === "/api/commission/addons");
  const putR = ad.find((e) => e.path === "/api/commission/rates");
  check("+ Add an add-on ⇒ PUT addons {manifest_id 11, Skywalk, GCW - Skywalk, rate 5.00, from 2026-12-26}", putA && JSON.stringify(putA.body) === JSON.stringify({ manifest_id: 11, label: "Skywalk", product_name: "GCW - Skywalk", rate: "5.00", from: "2026-12-26" }), JSON.stringify(putA?.body));
  check("New rate ⇒ PUT rates {addon_id 2, from 2027-01-01, rate 18.00}", putR && JSON.stringify(putR.body) === JSON.stringify({ addon_id: 2, from: "2027-01-01", rate: "18.00" }), JSON.stringify(putR?.body));

  // ② Supplier files + check（v2.7）
  await ctl({ reset: true, supplier: true });
  check("supplier 接口有：重开页签", await openCommission());
  check("表上面出 Supplier files (3)，蓝色上传键", await waitFor(`document.querySelector('[data-supplier-files]')?.textContent.includes('Supplier files (3)')`, 5000) && (await evaluate(`return getComputedStyle($btn('↑ Upload supplier files')).backgroundColor === 'rgb(59, 130, 246)';`)));
  check("文件读出几行绿字、读不出红字 + Read again", await evaluate(`const s = document.querySelector('[data-supplier-files]'); return s.textContent.includes('9 lines') && s.textContent.includes('Could not read this file.') && !!$btn('Read again', s);`));
  await waitFor(`[...document.querySelectorAll('[data-commission-table] thead th')].some(t => t.textContent.trim() === 'Supplier check')`, 5000);
  check("表多一列 Supplier check：Matched / Supplier: 3 pax / Not on supplier sheet / No supplier file yet",
    (await text(row(11))).includes("✓ Matched") && (await text(row(13))).includes("Supplier: 3 pax") && (await text(row(12))).includes("Not on supplier sheet") && (await text(row(14))).includes("No supplier file yet"));
  check("导游没报的：West 段多一行红字 Supplier sheet + 灰绿 + Add as missed sale", await evaluate(`const r = document.querySelector('[data-not-logged="501"]'); return !!r && r.textContent.includes('Not logged by guide') && r.textContent.includes('659EAB') && getComputedStyle($btn('+ Add as missed sale', r)).backgroundColor === 'rgb(107, 142, 116)';`));
  await shot("1-admin-commission-supplier");
  const gw2 = await text(`document.querySelector('[data-tour-group="Grand Canyon West"]')`);
  check("West 小标题带对比数：1 matched · 1 not on supplier sheet · 1 not logged by guide", gw2.includes("Supplier check: 1 matched · 1 not on supplier sheet · 1 not logged by guide"), gw2);
  await evaluate(`$btn('+ Add as missed sale', document.querySelector('[data-not-logged="501"]')).click();`);
  await sleep(200);
  check("+ Add as missed sale ⇒ 新行带 conf / 客人 / 人数 / add-on，红字行收起", await evaluate(`const r = document.querySelector('[data-new-row]'); return !!r && r.querySelector('input[aria-label="Supplier Conf."]').value === '659EAB' && r.querySelector('input[aria-label="Lead guest name"]').value === 'ZZ Test Carl' && r.querySelector('input[aria-label="# of pax"]').value === '2' && r.querySelector('select[aria-label="Product name"]').value === '1' && !document.querySelector('[data-not-logged="501"]');`));
  await evaluate(`$btn('Remove', document.querySelector('[data-new-row]')).click();`);
  await sleep(150);
  await evaluate(`$setValue([...document.querySelectorAll('select')].find(s => s.getAttribute('aria-label') === 'Show rows'), 'diff');`);
  await sleep(200);
  check("Show: Differences only ⇒ Matched 的行藏起来", await evaluate(`return !document.querySelector('[data-entry-row="11"]') && !!document.querySelector('[data-entry-row="13"]');`));
  await evaluate(`$setValue([...document.querySelectorAll('select')].find(s => s.getAttribute('aria-label') === 'Show rows'), 'all');`);
  // Read again
  before = (await mockLog()).length;
  await evaluate(`$btn('Read again', document.querySelector('[data-supplier-files]')).click();`);
  await sleep(600);
  check("Read again ⇒ POST …/supplier-files/3/read，变绿 4 lines", (await since(before, (e) => e.path === "/api/commission/supplier-files/3/read")).length === 1 && (await evaluate(`return document.querySelector('[data-supplier-files]').textContent.includes('4 lines');`)));
  // 上传
  await cdp("DOM.enable");
  const doc = await cdp("DOM.getDocument", { depth: -1 });
  const node = await cdp("DOM.querySelector", { nodeId: doc.root.nodeId, selector: "[data-supplier-files] input[type=file]" });
  await evaluate(`$setValue(document.querySelector('[data-supplier-files] input[aria-label="Note for the files you upload"]'), 'Papillon Dec');`);
  before = (await mockLog()).length;
  await cdp("DOM.setFileInputFiles", { nodeId: node.nodeId, files: [require("path").join(__dirname, "hr.csv")] });
  await waitFor(`document.querySelector('[data-supplier-files]').textContent.includes('1 file uploaded.')`, 6000);
  const up = (await since(before, (e) => e.path === "/api/commission/supplier-files" && e.method === "POST"))[0];
  check("上传：POST supplier-files 带文件、from、note；绿字 1 file uploaded.", up && up.body.name === "hr.csv" && up.body.hasFrom && up.body.note === "Papillon Dec" && (await evaluate(`const s = [...document.querySelectorAll('[data-supplier-files] span')].find(e => e.textContent.trim() === '1 file uploaded.'); return !!s && getComputedStyle(s).color === 'rgb(30, 107, 67)';`)), JSON.stringify(up?.body));
  check("新传的文件还没读（waiting）：灰字照后端原话，不是红字", await evaluate(`const s = [...document.querySelectorAll('[data-supplier-files] span')].find(e => e.textContent.trim() === 'Reading supplier sheets is not set up yet. The file is saved.'); return !!s && getComputedStyle(s).color === 'rgb(75, 85, 99)';`));
  check("xlsx（inline false）的 ⋯ 里只有 Download，没有 View / Open", await evaluate(`document.querySelector('[data-supplier-file="1"] [aria-label^="More for"]').click(); await new Promise(r => setTimeout(r, 100)); const f = document.querySelector('[data-supplier-file="1"]'); const ok = !!$btn('Download', f) || [...f.querySelectorAll('a')].some(x => x.textContent.includes('Download')); const bad = !!$btn('View', f) || [...f.querySelectorAll('a,button')].some(x => x.textContent.trim() === 'Open'); document.querySelector('[data-supplier-file="1"] [aria-label^="More for"]').click(); return ok && !bad;`));
  // 删除先问
  await evaluate(`document.querySelector('[data-supplier-file="1"] [aria-label^="More for"]').click();`);
  await sleep(100);
  await evaluate(`$btn('Remove', document.querySelector('[data-supplier-file="1"]')).click();`);
  check("Remove 先弹框：will be removed for everyone", await waitFor(`document.body.textContent.includes('Papillon_Statement.xlsx will be removed for everyone.')`, 3000));
  before = (await mockLog()).length;
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button, .fixed button')].find(b => b.textContent.trim() === 'Remove').click();`);
  await sleep(800);
  check("确认 ⇒ DELETE supplier-files/1", (await since(before, (e) => e.method === "DELETE" && e.path === "/api/commission/supplier-files/1")).length === 1);

  // ③ 员工（只有 Enter）
  await ctl({ reset: true, role: "staff", supplier: true });
  check("员工：有 Commission 页签", await openCommission());
  const sh = await evaluate(`return [...document.querySelectorAll('[data-commission-table] thead th')].map(t => t.textContent.trim()).join('|');`);
  check("员工表头没有金额列", !sh.includes("Supplier Pay") && !sh.includes("Due Guide") && !sh.includes("Commission") && sh.includes("Supplier check"), sh);
  check("员工：没有 Totals by person、Add-ons、Export CSV", !(await evaluate(`return !!document.querySelector('[data-commission-totals]') || !!document.querySelector('[data-commission-addons]') || [...document.querySelectorAll('a')].some(a => a.textContent.includes('Export CSV'));`)));
  check("员工：小标题只有行数、人数（没有 $）", !(await text(`document.querySelector('[data-tour-group="Grand Canyon West"]')`)).includes("$"));
  check("Q1 A：Paid 的行员工看到 Locked、没有 Edit / Delete", await evaluate(`return ${row(12)}.textContent.includes('Locked') && !$btn('Edit', ${row(12)}) && !$btn('Delete', ${row(12)});`));
  check("员工也能上传 supplier 文件（有上传键）", await evaluate(`return !!$btn('↑ Upload supplier files');`));
  await shot("2-staff-commission");

  // ④ 手机 390
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await ctl({ role: "superadmin" });
  await openCommission();
  await sleep(800);
  check("手机：整页不左右晃", await evaluate(`return document.documentElement.scrollWidth <= window.innerWidth + 1;`), await evaluate(`return document.documentElement.scrollWidth + ' > ' + window.innerWidth;`));
  check("手机：表收起、一单一张卡（看得到 CHD4TT10A）", await evaluate(`return getComputedStyle(document.querySelector('[data-commission-table]').parentElement).display === 'none' && [...document.querySelectorAll('b')].some(b => b.textContent === 'CHD4TT10A' && b.offsetParent);`));
  await shot("3-phone-commission");
  await cdp("Emulation.clearDeviceMetricsOverride");

  // ⑤ 销售报表 Add-ons
  await ctl({ reset: true, role: "superadmin" });
  await goto(`${APP}/sales-report`);
  await waitFor(q("[data-sales-add-ons] table"), 20000);
  await helpers();
  const items = await evaluate(`return [...new Set([...document.querySelectorAll('[data-add-on-item]')].map(r => r.dataset.addOnItem))];`);
  check("销售报表 Add-ons：按团排（West 两项在前，South 在后）", items.join("|") === "GCW - Flight of the Condor (Scenic)|GCW - Over The Edge (Papillon)|GCS - Walking Tour Gray Line", items.join("|"));
  const tot = await evaluate(`return [...document.querySelectorAll('[data-add-on-tour-total]')].map(r => [...r.children].map(td => td.textContent.trim()).join(' '));`);
  check("每个团一行合计：Grand Canyon West total $782.00 / South $90.00，没有 All add-ons", tot.length === 2 && tot[0].startsWith("Grand Canyon West total Commission") && tot[0].endsWith("$782.00") && tot[1].startsWith("Grand Canyon South total") && tot[1].endsWith("$90.00") && !(await evaluate(`return document.body.textContent.includes('All add-ons');`)), JSON.stringify(tot));
  check("项目名写成 团 · 键名，下面小字产品", await evaluate(`return document.querySelector('[data-sales-add-ons]').textContent.includes('Grand Canyon West · Helicopter');`));
  await shot("4-sales-add-ons");
  check("Add-ons CSV 链接带 format=csv", await evaluate(`return [...document.querySelectorAll('[data-sales-add-ons] a')].some(a => a.getAttribute('href').includes('/api/sales-report/add-ons?') && a.getAttribute('href').includes('format=csv'));`));
  await ctl({ salesNoMoney: true });
  await goto(`${APP}/sales-report`);
  await waitFor(q("[data-sales-add-ons] table"), 20000);
  await helpers();
  check("没有 Manage（回包没有 commission）：不出 Commission 行，合计按 Pax", await evaluate(`const s = document.querySelector('[data-sales-add-ons]'); return ![...s.querySelectorAll('td')].some(td => td.textContent.trim() === 'Commission') && s.textContent.includes('Grand Canyon West total');`));
}

// ── ⑥ G480：Papillon 单子自动对比（docs/previews/g480-papillon/checks.md 的 28 条，名字前的 #n 就是那里的编号） ──
const cellOf = (id, k) => `(() => { const h = [...document.querySelectorAll('[data-commission-table] thead th')].map(t => t.textContent.trim()).indexOf(${JSON.stringify(k)}); const r = ${row(id)}; return r ? r.children[h] : null; })()`;
const FILES = q("[data-supplier-files]");
const DLG = `document.querySelector('[role="dialog"]')`;
const line = (n) => `document.querySelector('[data-sheet-line="1-${n}"]')`;
const visibleIds = `[...document.querySelectorAll('[data-entry-row]')].map(r => r.dataset.entryRow).join(',')`;
const near = async (el) => evaluate(`const e = ${el}; return e ? getComputedStyle(e).color + '|' + getComputedStyle(e).backgroundColor : '';`);

async function openPap(opts = {}, role = "superadmin") {
  await ctl({ reset: true, role, supplier: true, pap: true, ...opts });
  const ok = await openCommission();
  await waitFor(`${FILES} && !document.body.textContent.includes('Loading…')`, 8000);
  return ok;
}
const TMP = require("fs").mkdtempSync(path.join(require("os").tmpdir(), "commission-zz-"));
async function uploadFile(name, wait = true) {
  const f = path.join(TMP, name);
  require("fs").writeFileSync(f, "%PDF-1.4 ZZ Test");
  await cdp("DOM.enable");
  const doc = await cdp("DOM.getDocument", { depth: -1 });
  const node = await cdp("DOM.querySelector", { nodeId: doc.root.nodeId, selector: "[data-supplier-files] input[type=file]" });
  await cdp("DOM.setFileInputFiles", { nodeId: node.nodeId, files: [f] });
  if (wait) {
    await sleep(200);
    await waitFor(`!!$btn('↑ Upload supplier files')`, 10000);
    await sleep(500);
  }
}
const chip = (name) => `[...document.querySelectorAll('[data-supplier-file]')].find(f => f.textContent.includes(${JSON.stringify(name)}))`;
async function openLines() {
  await evaluate(`[...document.querySelectorAll('[data-supplier-file="1"] button')].find(b => b.textContent.includes('lines ·')).click();`);
  return waitFor(line(1), 6000);
}
const setLine = (n, label, v) => evaluate(`$setValue(${line(n)}.querySelector('[aria-label="${label}"]'), ${JSON.stringify(v)});`);
const dlgSave = async () => {
  await evaluate(`[...${DLG}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click();`);
  await sleep(700);
};

async function papillon() {
  // ── 对比表 ──
  check("⑥ Papillon 数据：打开出表", await openPap());
  const c21 = await text(cellOf(21, "Supplier paid"));
  check("#1 6 张同号共 18 人 ⇒ 都 ✓ Matched", await evaluate(`return [21,22,23,24,25,26].every(id => document.querySelector('[data-entry-row="'+id+'"]').textContent.includes('✓ Matched'));`));
  check("#1 Supplier paid 一格 $1,080.00 for 6 orders，rowspan 6", c21 === "$1,080.00for 6 orders" && (await evaluate(`return ${cellOf(21, "Supplier paid")}.rowSpan === 6 && [22,23,24,25,26].every(id => !document.querySelector('[data-entry-row="'+id+'"] [data-supplier-paid]'));`)), c21);
  const ids = await evaluate(`return ${visibleIds};`);
  check("#2 后端把 26 号排在 29 号后面 ⇒ 页面排回同号的一起，别的行顺序不变", ids === "21,22,23,24,25,26,27,28,29,30,31,32,33", ids);
  const c27 = await text(cellOf(27, "Supplier check"));
  const c28 = await text(cellOf(28, "Supplier check"));
  check("#3 Pax differs：两行都写两边总数和差 2 个", c27 === c28 && c27 === "Pax differsGuides: 3 pax · Supplier: 5 pax2 more on the supplier sheet. An order may be missing.", c27);
  check("#3 $300.00 for 2 orders", (await text(cellOf(27, "Supplier paid"))) === "$300.00for 2 orders");
  const others = [];
  for (const id of [29, 30, 31, 32, 33]) others.push(`${await text(cellOf(id, "Supplier check"))}=${await text(cellOf(id, "Supplier paid"))}`);
  check("#4 Check conf. # / Check date / Check pax / No conf. # / Not on supplier sheet 各一行，金额格 —",
    others.join("|") === "Check conf. #Supplier sheet: B0R61KTD=—|Check dateSupplier sheet: 12/25/2026=—|Check paxThe # of pax on the supplier sheet can’t be read.=—|No conf. #=—|Not on supplier sheet=—", others.join("|"));
  const head = await text(`document.querySelector('[data-tour-group="Grand Canyon West"]')`);
  const counts = [...head.split("Supplier check: ")[1].matchAll(/(\d+) /g)].map((m) => Number(m[1]));
  check("#7 团标题每种结果的数都在", head.includes("Supplier check: 6 matched · 2 pax differ · 1 check conf. # · 1 check date · 1 check pax · 1 no conf. # · 1 not on supplier sheet · 1 not logged by guide"), head);
  check("#7 加起来 = 13 行 + 1 行没报的", counts.reduce((a, b) => a + b, 0) === 14 && head.includes("13 rows"), counts.join("+"));
  await shot("5-papillon-table");

  const nl = q("[data-not-logged]");
  check("#6 Not logged 行带金额 $180.00", (await text(nl)).includes("$180.00") && (await text(nl)).includes("9XC5VJ2P"), await text(nl));
  await evaluate(`$btn('+ Add as missed sale', ${nl}).click();`);
  await sleep(250);
  check("#6 + Add as missed sale 带 conf / 日期 / 人数 / add-on，那一行收起", await evaluate(`const r = document.querySelector('[data-new-row]'); const v = (l) => r.querySelector('[aria-label="' + l + '"]').value; return v('Supplier Conf.') === '9XC5VJ2P' && v('Service date') === '2026-12-25' && v('# of pax') === '3' && v('Product name') === '1' && !${nl};`));
  const aligned = `(() => { const n = document.querySelectorAll('[data-commission-table] thead th').length; let left = 0; for (const tr of document.querySelectorAll('[data-commission-table] tbody tr')) { let w = [...tr.children].reduce((a, c) => a + c.colSpan, 0); if (left > 0) { w += 1; left -= 1; } const s = [...tr.children].find(c => c.rowSpan > 1); if (s) left = s.rowSpan - 1; if (w !== n) return 'row ' + tr.textContent.slice(0, 40) + ' ' + w + '/' + n; } return 'ok'; })()`;
  check("#10 有新加的行时每行格子数都对（金额格不错位）", (await evaluate(`return ${aligned};`)) === "ok", await evaluate(`return ${aligned};`));
  await evaluate(`$btn('Edit', ${row(23)}).click(); $btn('Delete', ${row(24)}).click();`);
  await sleep(250);
  check("#10 改一行、删一行时也不错位", (await evaluate(`return ${aligned};`)) === "ok", await evaluate(`return ${aligned};`));
  await evaluate(`$btn('Cancel', ${row(23)}).click(); $btn('Undo delete', ${row(24)}).click(); $btn('Remove', document.querySelector('[data-new-row]')).click();`);
  await sleep(200);

  await evaluate(`$setValue(document.querySelector('select[aria-label="Guide or driver"]'), 'hr:201');`);
  await waitFor(`${visibleIds} === '21,23,25,27,29,31,33'`, 6000);
  await sleep(400);
  check("#8 按人筛选：剩一部分同号的行，格子不错位，张数还是 6", (await evaluate(`return ${aligned};`)) === "ok" && (await text(cellOf(21, "Supplier paid"))) === "$1,080.00for 6 orders" && (await evaluate(`return ${cellOf(21, "Supplier paid")}.rowSpan;`)) === 3, await evaluate(`return ${visibleIds} + ' ' + ${aligned};`));
  const fh = await text(`document.querySelector('[data-tour-group="Grand Canyon West"]')`);
  check("#7 按人筛选时标题的数按显示的行算（3 matched）", fh.includes("7 rows") && fh.includes("3 matched · 1 pax differ"), fh);
  await evaluate(`$setValue(document.querySelector('select[aria-label="Guide or driver"]'), '');`);
  await waitFor(`${visibleIds}.startsWith('21,22')`, 6000);
  await evaluate(`$setValue(document.querySelector('select[aria-label="Show rows"]'), 'diff');`);
  await sleep(250);
  check("#9 Differences only：只藏 Matched，金额格跟着变", (await evaluate(`return ${visibleIds};`)) === "27,28,29,30,31,32,33" && (await evaluate(`return ${aligned};`)) === "ok");
  await evaluate(`$setValue(document.querySelector('select[aria-label="Show rows"]'), 'all');`);

  // ── 颜色 ──
  check("#28 蓝只有 Upload / Save，灰绿只有 Add", await evaluate(`const bad = [...document.querySelectorAll('[data-commission] button')].filter(b => { const c = getComputedStyle(b).backgroundColor; const t = b.textContent.trim(); return (c === 'rgb(59, 130, 246)' && !/^(↑ Upload|Save)/.test(t)) || (c === 'rgb(107, 142, 116)' && !t.startsWith("+ Add")); }).map(b => b.textContent); return bad.length === 0;`));

  // ── 读出的行 ──
  const c1 = await text(chip("Papillon_ZZ.pdf"));
  check("文件条：6 lines · 29 pax · $1,740.00（有格子没读出来）+ 后端 notice 原句", c1.includes("6 lines · 29 pax · $1,740.00 (some cells not read)") && c1.includes("2 rows need checking against the file."), c1);
  check("#18 点行数打开", await openLines());
  await shot("6-papillon-lines");
  check("#18 看不清的格子标黄（B0R61KTD；人数、金额空着）", await evaluate(`const y = (n, l) => getComputedStyle(document.querySelector('[data-sheet-line="1-' + n + '"] [aria-label="' + l + '"]')).backgroundColor === 'rgb(253, 230, 138)'; return y(3, 'Order') && y(5, '# of pax') && y(5, 'Amount') && !y(1, 'Order') && !y(3, '# of pax');`));
  check("#18 Open the original 新标签打开原件", await evaluate(`const a = ${DLG}.querySelector('a'); return a.textContent.trim() === 'Open the original' && a.target === '_blank' && a.getAttribute('href') === '/api/commission/supplier-files/1/file';`));
  check("黄框：2 lines to check.", (await text(DLG)).includes("2 lines to check. Compare the yellow cells with the original. Fix them, or click Correct as read, then click Save."));
  check("#18b Add-on 下拉只有带 (Papillon) 的两个", (await evaluate(`return [...${line(1)}.querySelector('select').options].map(o => o.value).join(',');`)) === "1,3");
  check("#20c 有空格子的行：没有 Correct as read，写 Fill in the empty cells.", await evaluate(`return !$btn('Correct as read', ${line(5)}) && ${line(5)}.textContent.includes('Fill in the empty cells.') && !!$btn('Correct as read', ${line(3)});`));

  await setLine(3, "Order", "BOR6IKTD");
  await sleep(150);
  check("#19 改了 ⇒ 淡黄、was … changed, not saved、1 change not saved", await evaluate(`return ${line(3)}.className.includes('fef3c7') && ${line(3)}.textContent.includes('was B0R61KTD · changed, not saved') && ${DLG}.textContent.includes('1 change not saved');`));
  await evaluate(`window.__confirms = []; [...${DLG}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Close').click();`);
  await sleep(150);
  check("#23 没存时关弹窗先问，答 No 留着", (await evaluate(`return window.__confirms.length === 1 && !!${DLG};`)));
  check("#23 离开页面（关标签）也拦", await evaluate(`const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented;`));
  await setLine(5, "Amount", "abc");
  let before = (await mockLog()).length;
  await dlgSave();
  check("#18b 金额格式不对：页面先挡，红字，不发请求", (await since(before, (e) => e.method === "PUT")).length === 0 && (await text(line(5))).includes("Enter the amount like 120.00."));
  await setLine(5, "Amount", "$240");
  await setLine(5, "# of pax", "4");
  before = (await mockLog()).length;
  await dlgSave();
  let put = (await since(before, (e) => e.method === "PUT"))[0];
  check("#19 Save 只发改过的格子，金额是字符串 \"240.00\"", JSON.stringify(put?.body) === JSON.stringify({ version: 1, lines: [{ line_id: "1-3", supplier_conf: "BOR6IKTD" }, { line_id: "1-5", pax: 4, amount: "240.00" }] }), JSON.stringify(put?.body));
  check("#21 Save 成功 ⇒ 绿 Saved，黄框没了", await evaluate(`const s = [...${DLG}.querySelectorAll('span')].find(e => e.textContent.trim() === 'Saved'); return !!s && getComputedStyle(s).color === 'rgb(30, 107, 67)' && !${DLG}.textContent.includes('to check.');`));
  await evaluate(`[...${DLG}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Close').click();`);
  await sleep(500);
  check("#21 对比重拉：29、31 号变 ✓ Matched，出金额", !(await evaluate(`return !!${DLG};`)) && (await text(cellOf(29, "Supplier check"))) === "✓ Matched" && (await text(cellOf(29, "Supplier paid"))) === "$60.00" && (await text(cellOf(31, "Supplier check"))) === "✓ Matched");
  await evaluate(`document.querySelector('[data-supplier-file="1"] [aria-label^="More for"]').click();`);
  await sleep(150);
  check("#17 有人改过 ⇒ ⋯ 里没有 Read again", !(await text(chip("Papillon_ZZ.pdf"))).includes("Read again"));

  // Correct as read
  await openPap({ papTwice: true, papInvoice: true });
  await openLines();
  check("#20b 出现两次 / 发票合计对不上的行：写后端的句子，有 Correct as read", await evaluate(`return ${line(2)}.textContent.includes('this row is in the file twice') && !!$btn('Correct as read', ${line(2)}) && !!$btn('Correct as read', ${line(1)}) && !$btn('Correct as read', ${line(4)});`));
  check("#20b 4 lines to check", (await text(DLG)).includes("4 lines to check."));
  await evaluate(`$btn('Correct as read', ${line(3)}).click();`);
  await sleep(150);
  check("#20 点了 ⇒ 黄色去掉，写 Checked, not saved · Undo", await evaluate(`return ${line(3)}.textContent.includes('Checked, not saved') && getComputedStyle(${line(3)}.querySelector('[aria-label="Order"]')).backgroundColor === 'rgb(255, 255, 255)';`));
  await evaluate(`$btn('Undo', ${line(3)}).click();`);
  await sleep(100);
  check("#20 Undo ⇒ 黄色回来，没有没存的", await evaluate(`return getComputedStyle(${line(3)}.querySelector('[aria-label="Order"]')).backgroundColor === 'rgb(253, 230, 138)' && !${DLG}.textContent.includes('not saved');`));
  await evaluate(`[1, 2, 3].forEach(n => $btn('Correct as read', document.querySelector('[data-sheet-line="1-' + n + '"]')).click());`);
  before = (await mockLog()).length;
  await dlgSave();
  put = (await since(before, (e) => e.method === "PUT"))[0];
  check("#20 Save 带 5 个字段的原值", JSON.stringify(put?.body?.lines?.[2]) === JSON.stringify({ line_id: "1-3", supplier_conf: "B0R61KTD", service_date: "2026-12-23", pax: 1, addon_id: 1, amount: "60.00" }) && put.body.lines.length === 3, JSON.stringify(put?.body));
  check("#20b 存完三行都不用再核对，只剩空着的那行", (await text(DLG)).includes("1 line to check.") && (await evaluate(`return !$btn('Correct as read', ${DLG});`)));

  // 400 / 409 / 读不到行
  await openPap({ papSaveFail: "400" });
  await openLines();
  await setLine(1, "# of pax", "17");
  await dlgSave();
  check("#22 400 ⇒ 那一行红字后端原句，改动留着", await evaluate(`return ${line(1)}.textContent.includes('# of pax must be a whole number from 1 to 999.') && ${line(1)}.querySelector('[aria-label="# of pax"]').value === '17' && ${DLG}.textContent.includes('Not saved. See the red text on the row.');`));
  await ctl({ papSaveFail: "409" });
  await dlgSave();
  check("#22 409 ⇒ 红字原句 + Reload，改动留着", await evaluate(`return ${DLG}.textContent.includes('This file changed after you opened it.') && !!$btn('Reload', ${DLG}) && ${line(1)}.querySelector('[aria-label="# of pax"]').value === '17';`));
  await evaluate(`window.confirm = () => true; $btn('Reload', ${DLG}).click();`);
  await waitFor(line(1), 5000);
  check("#22 Reload ⇒ 拿最新的行，草稿清掉", (await evaluate(`return ${line(1)}.querySelector('[aria-label="# of pax"]').value;`)) === "18");
  await openPap({ papLinesFail: true });
  await evaluate(`[...document.querySelectorAll('[data-supplier-file="1"] button')].find(b => b.textContent.includes('lines ·')).click();`);
  check("行读不到 ⇒ 弹窗里红字 + Retry，不是空的", await waitFor(`${DLG}?.textContent.includes('ZZ Test lines error') && !!$btn('Retry', ${DLG})`, 5000));

  // ── 对比的特别情况 ──
  await openPap({ papItem: true, papUnknown: true });
  check("#4b Check product：This conf. # is on the Papillon statement.，金额 —", (await text(cellOf(27, "Supplier check"))) === "Check productThis conf. # is on the Papillon statement." && (await text(cellOf(27, "Supplier paid"))) === "—" && (await text(`document.querySelector('[data-tour-group="Grand Canyon West"]')`)).includes("1 check product"));
  check("#5 不认识的结果 ⇒ 灰字 Can’t show this result. Reload the page.", (await text(cellOf(26, "Supplier check"))) === "Can’t show this result. Reload the page." && (await near(`${cellOf(26, "Supplier check")}.firstElementChild`)).startsWith("rgb(75, 85, 99)"));
  await openPap({ papNoAddon: true });
  const bar = await text(q("[data-supplier-notice]"));
  check("#12 没有 (Papillon) 的 add-on ⇒ 顶部红条后端原句", bar === `No add-on has "(Papillon)" in its product name, so Papillon statements can't be checked. An admin can fix this in Add-ons.`, bar);
  check("#4c 这时没有对比、没有 Not logged 行", !(await evaluate(`return !!${nl};`)) && (await text(cellOf(21, "Supplier check"))) === "No supplier file yet");
  await openPap({ papCheckFail: true });
  const ce = await text(q("[data-supplier-check-error]"));
  check("#11 supplier-check 500 ⇒ 红字 + Retry，不写 No supplier file yet", ce === "Supplier check didn’t load. ZZ Test check error Retry" && !(await evaluate(`return document.body.textContent.includes('No supplier file yet');`)), ce);
  await ctl({ papCheckFail: false });
  await evaluate(`$btn('Retry', ${q("[data-supplier-check-error]")}).click();`);
  check("#11 Retry 后恢复", await waitFor(`!${q("[data-supplier-check-error]")} && ${row(21)}.textContent.includes('✓ Matched')`, 5000));

  // ── 上传和读表 ──
  await openPap({ papDelay: 1500 });
  before = (await mockLog()).length;
  await uploadFile("Papillon_New.pdf", false);
  await sleep(400);
  check("#13 上传中：Uploading and reading…，上传键不能点", await evaluate(`return ${FILES}.textContent.includes('Uploading and reading Papillon_New.pdf… This can take about a minute. Keep this page open.') && $btn('Uploading…', ${FILES}).disabled;`));
  await waitFor(`${FILES}.textContent.includes('1 file uploaded.')`, 8000);
  await sleep(400);
  check("#13 201 ⇒ 行数人数金额出来，对比重拉一次", (await text(chip("Papillon_New.pdf"))).includes("6 lines · 29 pax") && (await since(before, (e) => e.path === "/api/commission/supplier-check")).length === 1);
  await ctl({ papDelay: 0 });
  before = (await mockLog()).length;
  await uploadFile("Papillon_New.pdf");
  check("#16 同一周重传 ⇒ 409 红字原句，不多出一个文件", !(await text(FILES)).includes("Papillon_New.pdf: Papillon_New.pdf:") && (await text(FILES)).includes("Papillon_New.pdf: this file is already uploaded for this week.") && (await text(FILES)).includes("Supplier files (2)"), await text(FILES));
  for (const [kind, want] of [["error", "The file is saved, but it could not be read."], ["timeout", "The file is saved, but reading took too long. No need to upload it again."]]) {
    await ctl({ papReadFail: kind });
    await uploadFile(`Papillon_${kind}.pdf`);
    const t = await text(chip(`Papillon_${kind}.pdf`));
    check(`#14 201 + error（${kind}）⇒ 红字照 read_error + Read again`, t.includes(want) && t.includes("Read again"), t);
  }
  await ctl({ papReadFail: null });
  before = (await mockLog()).length;
  await evaluate(`$btn('Read again', ${chip("Papillon_timeout.pdf")}).click();`);
  await waitFor(`${chip("Papillon_timeout.pdf")}.textContent.includes('6 lines')`, 5000);
  check("#14 Read again ⇒ POST read，成功后绿字行数", (await since(before, (e) => /\/read$/.test(e.path) && e.method === "POST")).length === 1 && (await text(chip("Papillon_timeout.pdf"))).includes("6 lines"));
  await ctl({ papCut: "saved" });
  before = (await mockLog()).length;
  await uploadFile("Papillon_cut.pdf");
  let t = await text(chip("Papillon_cut.pdf"));
  check("#15 断线、文件存上了 ⇒ Saved. Not read yet. + Read again，没有自动重传", t?.includes("Saved. Not read yet.") && t.includes("Read again") && (await since(before, (e) => e.path === "/api/commission/supplier-files" && e.method === "POST")).length === 1, `${t} / ${await text(FILES)}`);
  await ctl({ papCut: "lost" });
  before = (await mockLog()).length;
  await uploadFile("Papillon_lost.pdf");
  check("#15 断线、没存上 ⇒ not uploaded. Check your connection and try again.，没有自动重传", (await text(FILES)).includes("Papillon_lost.pdf: not uploaded. Check your connection and try again.") && (await since(before, (e) => e.path === "/api/commission/supplier-files" && e.method === "POST")).length === 1, await text(FILES));
  await ctl({ papCut: null, papDelay: 4000 });
  await evaluate(`window.__timeout = AbortSignal.timeout; AbortSignal.timeout = (ms) => { window.__ms = ms; return window.__timeout.call(AbortSignal, 600); };`);
  await uploadFile("Papillon_slow.pdf");
  check("#15 等到 90 秒没回音 ⇒ 重拉列表再写哪一句（这里还没存上）", (await evaluate(`return window.__ms;`)) === 90000 && (await text(FILES)).includes("Papillon_slow.pdf: not uploaded."), await text(FILES));
  await evaluate(`AbortSignal.timeout = window.__timeout;`);
  await sleep(4000);
  await ctl({ papDelay: 0, papReading: true });
  await evaluate(`$btn('Read again', ${chip("Papillon_cut.pdf")}).click();`);
  await sleep(700);
  t = await text(chip("Papillon_cut.pdf"));
  check("#17 正在读时再按 ⇒ 409 红字原句，状态还是 Not read yet", t.includes("This file is being read right now. Try again in a minute.") && t.includes("Saved. Not read yet."), t);
  await ctl({ papReading: false });
  await uploadFile("Scenic_ZZ.xlsx");
  t = await text(chip("Scenic_ZZ.xlsx"));
  check("#17 Excel ⇒ 灰字 Only Papillon PDFs and photos…，没有 Read again", t.includes("Saved. Only Papillon PDFs and photos can be read for now.") && !t.includes("Read again"), t);
  await shot("7-papillon-files");
  // 上传中换周
  await openPap({ papDelay: 1500 });
  await uploadFile("Papillon_week.pdf", false);
  await sleep(300);
  await evaluate(`document.querySelector('[aria-label="Next week"]').click();`);
  await waitFor(`${FILES}?.textContent.includes('uploaded')`, 8000);
  const lastList = (await mockLog()).filter((e) => e.path === "/api/commission/supplier-files" && e.method === "GET").pop();
  check("#16 上传中换周 ⇒ 写明是哪一周的，列表重拉现在这一周", (await text(FILES)).includes("1 file uploaded to the week of 12/21/2026.") && lastList.query.includes("from=2026-12-28"), `${await text(FILES)} ${lastList.query}`);

  // ── Add-ons ──
  const rename = async () => {
    await evaluate(`$setValue(document.querySelector('[data-addon-row="1"] input[aria-label^="Product"]') ?? document.querySelectorAll('[data-addon-row="1"] input')[1], 'GCW - Over The Edge');`);
    await sleep(150);
    await evaluate(`$btn('Save add-ons').click();`);
    await sleep(600);
  };
  await openPap({ papConfirm: true });
  before = (await mockLog()).length;
  await rename();
  check("#24 409 confirm papillon ⇒ 先问，写后端那句", (await text(DLG))?.includes("Save this add-on?") && (await text(DLG)).includes("will not be checked against Papillon statements. Save anyway?"), await text(DLG));
  await evaluate(`$btn('Cancel', ${DLG}).click();`);
  await sleep(500);
  let puts = await since(before, (e) => e.path === "/api/commission/addons");
  check("#24 Cancel ⇒ 不存（只有第一次那个请求），写 Helicopter: not saved.", puts.length === 1 && !puts[0].body.confirm_papillon && (await text(q("[data-commission-addons]"))).includes("Helicopter: not saved."));
  await evaluate(`$btn('Save add-ons').click();`);
  await waitFor(DLG, 4000);
  await evaluate(`$btn('Save anyway', ${DLG}).click();`);
  await sleep(800);
  puts = await since(before, (e) => e.path === "/api/commission/addons");
  check("#24 Save anyway ⇒ 同一份内容 + confirm_papillon: true", puts.length === 3 && puts[2].body.confirm_papillon === true && puts[2].body.product_name === "GCW - Over The Edge" && !(await evaluate(`return !!${DLG};`)), JSON.stringify(puts.map((x) => x.body)));
  await openPap({ papConfirm: "other" });
  await rename();
  check("#24 别的 409 ⇒ 照旧红字原句，不弹框", !(await evaluate(`return !!${DLG};`)) && (await text(q("[data-commission-addons]"))).includes("ZZ Test other conflict."));

  // ── 员工、手机 ──
  await openPap({}, "staff");
  const sh = await evaluate(`return [...document.querySelectorAll('[data-commission-table] thead th')].map(t => t.textContent.trim()).join('|');`);
  check("#25 员工：看得到 Supplier paid 和金额，没有佣金列", sh.includes("Supplier check|Supplier paid|Status") && !sh.includes("Commission") && !sh.includes("Due") && (await text(cellOf(21, "Supplier paid"))).includes("$1,080.00"), sh);
  await openLines();
  await setLine(1, "# of pax", "17");
  await dlgSave();
  check("#25 员工能改读出的行", (await text(DLG)).includes("Saved"));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await openPap();
  await sleep(600);
  const cards = await evaluate(`return [...document.querySelectorAll('[data-commission] .sm\\\\:hidden b')].map(b => b.textContent).filter(x => /^CHD/.test(x)).join(',');`);
  const body = await text(q("[data-commission]"));
  check("#27 手机：同号的卡挨着，金额在第一张，后面写 with the order above", cards.startsWith("CHD4TT10A,CHD4TT11B,CHD4TT12C,CHD4TT13D,CHD4TT14E,CHD4TT15F") && body.includes("Supplier paid: $1,080.00 for 6 orders") && body.split("Supplier paid: with the order above").length === 7, cards);
  check("#27 手机：整页不横晃", await evaluate(`return document.documentElement.scrollWidth <= window.innerWidth + 1;`), await evaluate(`return document.documentElement.scrollWidth;`));
  await shot("8-papillon-phone");
  await openLines();
  check("#27 手机：弹窗不出屏、整页不横晃，表在弹窗里自己左右滑", await evaluate(`const d = ${DLG}.getBoundingClientRect(); return d.left >= 0 && d.right <= window.innerWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth + 1;`));
  await shot("9-papillon-phone-lines");
  await cdp("Emulation.clearDeviceMetricsOverride");

  // ── ⑦ CR-10：加红字行之前先问是不是同一单（preview 最上面一节）──
  const ADDLINE = `$btn('+ Add as missed sale', ${nl})`;
  const maybe = (id) => `document.querySelector('[data-maybe-row="${id}"]')`;
  await openPap({ papMaybe: true });
  await evaluate(`${ADDLINE}.click();`);
  check("⑦ 同一天同产品有 No conf. # / Not on supplier sheet ⇒ 弹框，没有直接加行", (await waitFor(`${DLG}?.textContent.includes('Is this sale already logged?')`, 4000)) && !(await evaluate(`return !!document.querySelector('[data-new-row]');`)));
  const mt = await text(DLG);
  check("⑦ 写单子上的号、日期、人数、金额和说明", mt.includes("Papillon statement: conf. # 9XC5VJ2P · 12/25/2026 (Fri) · 3 pax · $180.00") && mt.includes("These rows have the same date and product, but no conf. # or one that isn’t on the statement. One of them may be this sale."), mt);
  const mr = await evaluate(`return [...document.querySelectorAll('[data-maybe-row]')].map(r => [...r.children].map(c => $txt(c)).join('|')).join(' / ');`);
  check("⑦ 只列这两行（Check pax、Check date 的不列）", mr === "CHD1NN35C|ZZ Test Gus|2|—|No conf. #|This is the sale / CHD1NN36D|ZZ Test Hal|4|5ZN4PLW7|Not on supplier sheet|This is the sale", mr);
  await shot("10-already-logged");
  await evaluate(`$btn('Cancel', ${DLG}).click();`);
  await sleep(200);
  check("⑦ Cancel ⇒ 什么都不改", await evaluate(`return !${DLG} && !!${nl} && !document.querySelector('[data-new-row]') && document.querySelector('[data-commission-save]').disabled;`));
  await evaluate(`${ADDLINE}.click();`);
  await waitFor(maybe(32), 4000);
  await evaluate(`$btn('This is the sale', ${maybe(32)}).click();`);
  await sleep(250);
  check("⑦ This is the sale ⇒ 号填进那一行、淡黄、红字行收起、没加新行", await evaluate(`return !${DLG} && ${row(32)}.className.includes('fef3c7') && ${row(32)}.querySelector('input[aria-label="Supplier Conf."]').value === '9XC5VJ2P' && !${nl} && !document.querySelector('[data-new-row]') && document.body.textContent.includes('1 change not saved');`));
  await evaluate(`$btn('Cancel', ${row(32)}).click();`);
  await sleep(200);
  check("⑦ 那一行 Cancel ⇒ 红字行回来", await evaluate(`return !!${nl};`));
  await evaluate(`${ADDLINE}.click();`);
  await waitFor(maybe(32), 4000);
  await evaluate(`$btn('This is the sale', ${maybe(32)}).click();`);
  await sleep(200);
  before = (await mockLog()).length;
  await evaluate(`${q("[data-commission-save]")}.click();`);
  await sleep(900);
  let sv = (await since(before, (e) => e.path === "/api/commission/entries/save"))[0];
  check("⑦ Save changes 只发那一行的 supplier_conf", JSON.stringify(sv?.body) === JSON.stringify({ rows: [{ id: 32, supplier_conf: "9XC5VJ2P" }] }), JSON.stringify(sv?.body));
  await openPap({ papMaybe: true });
  await evaluate(`${ADDLINE}.click();`);
  await waitFor(DLG, 4000);
  check("⑦ None of these 是灰绿，其余是白键", await evaluate(`const c = (t) => getComputedStyle($btn(t, ${DLG})).backgroundColor; return c('None of these') === 'rgb(107, 142, 116)' && c('This is the sale') === 'rgb(255, 255, 255)' && c('Cancel') === 'rgb(255, 255, 255)';`));
  await evaluate(`$btn('None of these. Add a new row', ${DLG}).click();`);
  await sleep(250);
  check("⑦ None of these ⇒ 照旧加一行（号、日期、人数、产品都带），红字行收起", await evaluate(`const r = document.querySelector('[data-new-row]'); const v = (l) => r.querySelector('[aria-label="' + l + '"]').value; return !${DLG} && v('Supplier Conf.') === '9XC5VJ2P' && v('Service date') === '2026-12-25' && v('# of pax') === '3' && v('Product name') === '1' && !${nl};`));
  // 已付、筛选
  await openPap({ papMaybe: true, papPaid: true }, "staff");
  await evaluate(`${ADDLINE}.click();`);
  await waitFor(maybe(33), 4000);
  check("⑦ 员工：已付的行没有键，写 Paid. Ask an admin to change it.", (await text(maybe(33))).includes("Paid. Ask an admin to change it.") && !(await evaluate(`return !!$btn('This is the sale', ${maybe(33)});`)) && (await evaluate(`return !!$btn('This is the sale', ${maybe(32)});`)));
  await openPap({ papMaybe: true });
  await evaluate(`$setValue(document.querySelector('select[aria-label="Guide or driver"]'), 'hr:201');`);
  await waitFor(`!${row(32)} && !!${row(33)}`, 6000);
  await waitFor(nl, 5000);
  before = (await mockLog()).length;
  await evaluate(`${ADDLINE}.click();`);
  await waitFor(maybe(32), 4000);
  const eq = await since(before, (e) => e.path === "/api/commission/entries");
  check("⑦ 按人筛选时：不带筛选再拉一次，藏起来的行也列，写 Set the filters to All to change it.", eq.length === 1 && !eq[0].query.includes("person") && (await text(maybe(32))).includes("Set the filters to All to change it.") && (await text(maybe(33))).includes("This is the sale"), JSON.stringify(eq));
  await evaluate(`$btn('Cancel', ${DLG}).click();`);
  await ctl({ entriesFail: true });
  await evaluate(`${ADDLINE}.click();`);
  await sleep(600);
  check("⑦ 拉不到 ⇒ 红字，不加行", await evaluate(`return document.body.textContent.includes('Couldn’t check for rows already logged, so nothing was added. ZZ Test entries error') && !document.querySelector('[data-new-row]') && !${DLG};`));
  // 新行的提醒
  await openPap();
  await evaluate(`$btn('+ Add a missed sale').click();`);
  await waitFor(q("[data-new-row]"), 5000);
  await evaluate(`$setValue(${q("[data-new-row]")}.querySelector('input[aria-label="Order #"]'), 'CHD5MM81B');`);
  await evaluate(`${q("[data-commission-save]")}.click();`);
  await waitFor(q("[data-new-row-warning]"), 5000);
  check("⑦ 存了重复的订单号 ⇒ Saved 下面出后端那句提醒，棕字", (await text(q("[data-new-row-warning]")))?.includes("CHD5MM81B already has a") && (await text(q("[data-new-row-warning]"))).includes("Check it is not entered twice.") && (await near(q("[data-new-row-warning]"))).startsWith("rgb(120, 53, 15)") && (await evaluate(`return [...document.querySelectorAll('span')].some(s => s.textContent.trim() === 'Saved');`)));
  await shot("11-duplicate-warning");
  await evaluate(`document.querySelector('[aria-label="Next week"]').click();`);
  await sleep(500);
  check("⑦ 换周 ⇒ 提醒拿掉", !(await evaluate(`return !!${q("[data-new-row-warning]")};`)));
  check("⑦ How to use 写了 This is the sale", await evaluate(`return document.body.textContent.includes('If one of them is the same sale, click This is the sale: its conf. # is filled in, and no second row is added.');`));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await openPap({ papMaybe: true });
  await evaluate(`[...document.querySelectorAll('[data-commission] button')].find(b => b.textContent.trim() === '+ Add as missed sale' && b.offsetParent).click();`);
  await waitFor(DLG, 4000);
  check("⑦ 手机：卡上的键也弹框，弹框不出屏、整页不横晃", await evaluate(`const d = ${DLG}.getBoundingClientRect(); return d.left >= 0 && d.right <= window.innerWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth + 1;`));
  const pk = `[...document.querySelectorAll('[data-maybe-card="32"] button')][0]`;
  check("⑦ 手机：This is the sale 不用滑就看得到，按了填进那张卡", await evaluate(`const b = ${pk}.getBoundingClientRect(); return b.width > 0 && b.left >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight;`));
  await shot("12-already-logged-phone");
  await evaluate(`${pk}.click();`);
  await sleep(250);
  check("⑦ 手机：填好、弹框关掉", await evaluate(`return !${DLG} && [...document.querySelectorAll('input[aria-label="Supplier Conf."]')].some(i => i.offsetParent && i.value === '9XC5VJ2P');`));
  await cdp("Emulation.clearDeviceMetricsOverride");

  // ── 不是 Papillon 单子的文件：红字到 The file is saved. 为止 + View（Annie 2026-12-30）──
  await openPap({ papNotFound: true });
  const NF = "No Papillon statement was found in this file. Check that it is the right file. The file is saved.";
  const nf = (id) => `document.querySelector('[data-supplier-file="${id}"]')`;
  // 红字|后面的链接（不含 ⋯）
  const nfParts = (id) => evaluate(`const f = ${nf(id)}; return [$txt(f.querySelectorAll(':scope > span')[2]), ...[...f.querySelectorAll('button, a')].map(b => b.textContent.trim()).filter(x => x !== '⋯')].join('|');`);
  const linkOf = (id, t) => `[...${nf(id)}.querySelectorAll('button, a')].find(b => b.textContent.trim() === '${t}')`;
  before = (await mockLog()).length;
  let np = await nfParts(51);
  check("⑧ 图片：红字到 The file is saved. 为止，接 View、Read again", np === `${NF}|View|Read again`, np);
  check("⑧ View 跟 Read again 一个样子（字号、颜色、下划线）", await evaluate(`const s = (e) => { const c = getComputedStyle(e); return [c.fontSize, c.color, c.textDecorationLine, c.cursor].join(); }; return s(${linkOf(51, "View")}) === s(${linkOf(51, "Read again")});`));
  await shot("13-not-found-view");
  await evaluate(`${linkOf(51, "View")}.click();`);
  check("⑧ 图片按 View ⇒ 弹框里看得到图", await waitFor(`${DLG}?.querySelector('img')?.naturalWidth > 0`, 5000) && (await evaluate(`return ${DLG}.querySelector('img').getAttribute('src') === '/api/commission/supplier-files/51/file' && ${DLG}.textContent.includes('ZZ_other.jpg');`)));
  await evaluate(`$btn('Close', ${DLG}).click();`);
  await sleep(200);
  np = await nfParts(52);
  check("⑧ PDF：View 开新标签页，不下载", np === `${NF}|View|Read again` && (await evaluate(`const a = ${linkOf(52, "View")}; return a.tagName === 'A' && a.target === '_blank' && !a.hasAttribute('download') && a.getAttribute('href') === '/api/commission/supplier-files/52/file';`)), np);
  np = await nfParts(53);
  check("⑧ HEIC：写 Download，点了下载", np === `${NF}|Download|Read again` && (await evaluate(`const a = ${linkOf(53, "Download")}; return a.getAttribute('download') === 'ZZ_other.heic' && !a.target && a.getAttribute('href') === '/api/commission/supplier-files/53/file';`)), np);
  np = await nfParts(54);
  check("⑧ 后端自己去掉了结尾 ⇒ 原样显示，View 照出", np === `${NF}|View|Read again`, np);
  np = await nfParts(55);
  check("⑧ 后端整句换了 ⇒ 原样显示，照旧只有 Read again", np === "ZZ Test new sentence; you can press Read again.|Read again", np);
  np = `${await nfParts(56)} / ${await nfParts(57)}`;
  check("⑧ 另外两句不变，没有 View", np === "Reading took too long. The file is saved. Press Read again in a minute.|Read again / Reading didn't work this time. The file is saved. Press Read again in a minute.|Read again", np);
  await evaluate(`${nf(51)}.querySelector('[aria-label^="More for"]').click();`);
  await sleep(150);
  check("⑧ ⋯ 菜单照旧：View / Download / Remove", (await evaluate(`return [...${nf(51)}.querySelectorAll('.absolute > *')].map(x => x.textContent.trim()).join('|');`)) === "View|Download|Remove");
  check("⑧ 看文件不写任何东西", (await since(before, (e) => e.method !== "GET")).length === 0);
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await openPap({ papNotFound: true });
  check("⑧ 手机：View 看得到、在屏内，整页不横晃", await evaluate(`const b = ${linkOf(51, "View")}.getBoundingClientRect(); return b.width > 0 && b.left >= 0 && b.right <= window.innerWidth && document.documentElement.scrollWidth <= window.innerWidth + 1;`));
  check("⑧ 手机：PDF / HEIC 的链接跟 Read again 一样大", await evaluate(`const s = (e) => { const c = getComputedStyle(e); return [c.fontSize, c.paddingLeft, c.paddingTop].join(); }; const b = s(${linkOf(52, "Read again")}); return b === s(${linkOf(52, "View")}) && b === s(${linkOf(53, "Download")}) && b === s(${linkOf(51, "View")});`));
  await shot("14-not-found-phone");
  await evaluate(`${linkOf(51, "View")}.click();`);
  check("⑧ 手机：View 弹框不出屏", await waitFor(DLG, 4000) && (await evaluate(`const d = ${DLG}.getBoundingClientRect(); return d.left >= 0 && d.right <= window.innerWidth + 1;`)));
  await cdp("Emulation.clearDeviceMetricsOverride");

  // ── 旧后端（没有 G480 的字段和接口）──
  await ctl({ reset: true, role: "superadmin", supplier: true });
  await openCommission();
  await waitFor(`${row(11)}?.textContent.includes('✓ Matched')`, 6000);
  await uploadFile("Old_backend.pdf");
  const oh = await evaluate(`return [...document.querySelectorAll('[data-commission-table] thead th')].map(t => t.textContent.trim()).join('|');`);
  check("#26 旧后端：表照旧，没有 Supplier paid 一列、没有红条", oh.includes("Supplier check|Status") && !oh.includes("Supplier paid") && !(await evaluate(`return !!${q("[data-supplier-notice]")};`)), oh);
  check("#26 旧后端：行数是普通字（点不开空弹窗），waiting 的没有 Read again，⋯ 里也没有", await evaluate(`const s = ${FILES}; const links = [...s.querySelectorAll('button')].filter(b => / lines?$/.test(b.textContent.trim())); const w = [...s.querySelectorAll('[data-supplier-file]')].filter(f => f.textContent.includes('Reading supplier sheets is not set up yet')); return links.length === 0 && w.length > 0 && w.every(f => !f.textContent.includes('Read again'));`));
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
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: FAKE_NOW });
  try {
    if (process.env.ONLY !== "papillon") await run();
    await papillon();
  } catch (e) {
    check("suite crashed", false, e.stack || String(e));
  } finally {
    ws.close();
    chrome.kill();
    await sleep(300);
    try {
      require("fs").rmSync(TMP, { recursive: true, force: true });
    } catch {}
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main();
