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
    await run();
  } catch (e) {
    check("suite crashed", false, e.stack || String(e));
  } finally {
    ws.close();
    chrome.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main();
