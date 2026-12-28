// 用 Chrome DevTools 协议驱动 headless Chrome，检查 /bug-reports（G408 Trello）。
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


// ── G408 Bug Reports（Trello）检查 ──
const DIR = __dirname.replace(/\\/g, "/");
const dialog = "document.querySelector('[role=dialog]')";
async function since(before, filter) {
  return (await mockLog()).slice(before).filter(filter);
}
async function setFiles(selector, files) {
  const { root } = await cdp("DOM.getDocument", { depth: -1, pierce: true });
  const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector });
  await cdp("DOM.setFileInputFiles", { nodeId, files: files.map((f) => `${DIR}/${f}`) });
}
const H2 = `
${SELECT_HELPERS}
window.$titles = () => [...document.querySelectorAll('article')].map(a => a.querySelector('[data-card-title]')?.textContent);
window.$card = (name) => [...document.querySelectorAll('article')].find(a => a.querySelector('[data-card-title]')?.textContent === name);
window.$stats = () => [...document.querySelectorAll('section[aria-label=Summary] button')].map(b => b.textContent.trim()).join('|');
`;
async function h() {
  await helpers();
  await evaluate(H2);
}
async function load() {
  await goto(`${APP}/bug-reports`);
  await waitFor("document.querySelectorAll('article').length >= 4");
  await h();
}
const C1 = "ZZ Dispatch skips cars";

async function run() {
  require("fs").writeFileSync(`${DIR}/bugt-shot.png`, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  await load();

  // ── 页头、数字卡、排序 ──
  check("页头：Bug Reports · Data from Trello · Daily Task（默认英文）", await evaluate("return document.querySelector('main header').textContent.includes('Data from Trello · Daily Task');"));
  check("History (ClickUp) 链到 /bug-reports/history", await evaluate("return [...document.querySelectorAll('main header a')].some(a => a.textContent === 'History (ClickUp)' && a.getAttribute('href') === '/bug-reports/history');"));
  check("数字卡：All 4 / Open 3 / Urgent 2 / No assignee 1 / Open 3+ days 2", (await evaluate("return $stats();")) === "All Bugs4|Open3|Urgent2|No assignee1|Open 3+ days2", await evaluate("return $stats();"));
  check("默认排序：没完成在前，Urgent 在前，再按新建（新的在前）", (await evaluate("return $titles().join('|');")) === `${C1}|ZZ Order list twice|ZZ Tickets overlap|ZZ Morning SMS only`, await evaluate("return $titles().join('|');"));
  check("状态按钮：All 4 / To do 2 / In progress 1 / Done 1", (await evaluate("return [...document.querySelectorAll('[aria-label=Status] button')].map(b => b.textContent.trim()).join('|');")) === "All4|To do2|In progress1|Done1");

  // ── 卡片：Urgent、Workstream、负责人、提交人、第三天标红 ──
  check("Urgent 红标签只在勾了的卡上", await evaluate(`return !!$card('${C1}').querySelector('[data-urgent]') && !!$card('ZZ Order list twice').querySelector('[data-urgent]') && !$card('ZZ Tickets overlap').querySelector('[data-urgent]');`));
  check("Workstream 标签、状态标签", await evaluate(`return $card('${C1}').textContent.includes('Transport') && $card('${C1}').textContent.includes('In progress');`));
  check("负责人：Trello 卡片成员的名字；没指派写 No assignee", await evaluate(`return $card('${C1}').querySelector('[data-assignee]').textContent.includes('Kevin W') && $card('ZZ Order list twice').querySelector('[data-assignee]').textContent === 'No assignee';`));
  check("javascript: 头像不当图片，用首字母", await evaluate("return $card('ZZ Tickets overlap').querySelectorAll('img').length === 0 && $card('ZZ Tickets overlap').querySelector('[data-assignee]').textContent.includes('MX');"));
  check("Reported by 显示", await evaluate(`return $card('${C1}').textContent.includes('Reported by: Lisa C');`));
  check("第 3 天（建卡 2 天前）：红边 + 红字 Open 3 days", await evaluate(`return $card('${C1}').dataset.overdue === 'true' && $card('${C1}').querySelector('[data-open-days]').textContent === 'Open 3 days' && $card('${C1}').className.includes('border-l-[#ef4444]');`));
  check("第 10 天也红：Open 10 days", await evaluate("return $card('ZZ Order list twice').dataset.overdue === 'true' && $card('ZZ Order list twice').querySelector('[data-open-days]').textContent === 'Open 10 days';"));
  check("第 2 天不红：Open 2 days", await evaluate("return !$card('ZZ Tickets overlap').dataset.overdue && $card('ZZ Tickets overlap').querySelector('[data-open-days]').textContent === 'Open 2 days';"));
  check("完成的不红、不显示天数", await evaluate("return !$card('ZZ Morning SMS only').dataset.overdue && !$card('ZZ Morning SMS only').querySelector('[data-open-days]');"));
  check("附件数 📎 2、View in Trello ↗", await evaluate(`return $card('${C1}').textContent.includes('📎 2') && [...$card('${C1}').querySelectorAll('a')].some(a => a.textContent === 'View in Trello ↗');`));

  // ── 筛选 ──
  await evaluate("[...document.querySelectorAll('section[aria-label=Summary] button')][4].click();");
  await sleep(100);
  check("点 Open 3+ days：只剩标红的两张", (await evaluate("return $titles().join('|');")) === `${C1}|ZZ Order list twice`);
  await evaluate("[...document.querySelectorAll('section[aria-label=Summary] button')][4].click();");
  await evaluate("[...document.querySelectorAll('[aria-label=Status] button')].find(b => b.textContent.startsWith('In progress')).click();");
  await sleep(100);
  check("状态按钮 In progress", (await evaluate("return $titles().join('|');")) === C1);
  await evaluate("[...document.querySelectorAll('[aria-label=Status] button')][0].click();");
  await evaluate("await $sel(document.querySelector('[aria-label=Urgent]'), 'no');");
  await sleep(100);
  check("Urgent 筛选：Not urgent", (await evaluate("return $titles().join('|');")) === "ZZ Tickets overlap|ZZ Morning SMS only");
  await evaluate("await $sel(document.querySelector('[aria-label=Urgent]'), '');");
  await evaluate("await $sel(document.querySelector('[aria-label=Workstream]'), 'Ticket');");
  await sleep(100);
  check("Workstream 筛选（6 个选项）", (await evaluate("return $titles().join('|');")) === "ZZ Tickets overlap" && (await evaluate("return (await $selOptions(document.querySelector('[aria-label=Workstream]'))).map(o => o.textContent).join('|');")) === "All Workstreams|Hotel|Tour|Ticket|Transport|OA|Financial");
  await evaluate("await $sel(document.querySelector('[aria-label=Workstream]'), '');");
  await evaluate("await $sel(document.querySelector('[aria-label=Assignee]'), 'Kevin W');");
  await sleep(100);
  check("负责人筛选（Trello 名字）", (await evaluate("return $titles().join('|');")) === C1);
  await evaluate("await $sel(document.querySelector('[aria-label=Assignee]'), '');");
  await evaluate("await $sel(document.querySelector('[aria-label=Sort]'), 'oldest');");
  await sleep(100);
  check("最早的在前（完成的仍在后）", (await evaluate("return $titles().join('|');")) === `ZZ Order list twice|${C1}|ZZ Tickets overlap|ZZ Morning SMS only`);
  await evaluate("await $sel(document.querySelector('[aria-label=Sort]'), 'urgent');");

  // ── 详情、图片、评论 ──
  let before = (await mockLog()).length;
  await evaluate(`$card('${C1}').querySelector('[role=button]').click();`);
  await waitFor(`$card('${C1}').querySelector('[data-bug-detail] img') && $card('${C1}').querySelector('[data-comment]')`);
  const got = await since(before, (e) => e.method === "GET");
  check("展开才拉单张和评论", got.some((e) => e.path === "/api/bug-reports/cards/6750a1b2c3d4e5f6a7b8c901") && got.some((e) => e.path.endsWith("/comments")), JSON.stringify(got.map((e) => e.path)));
  const detail = await evaluate(`return $card('${C1}').querySelector('[data-bug-detail]').textContent;`);
  check("详情三段：Description / What it should look like / Link", detail.includes("Car 2 never got the SMS.") && detail.includes("What it should look like") && detail.includes("Kevin gets the SMS.") && detail.includes("https://ops.nationalparkexpress.com/dispatch?date=2026-12-01"));
  check("Link 可以点；javascript: 不做成链接", await evaluate(`const as = [...$card('${C1}').querySelectorAll('[data-bug-detail] a')]; return as.some(a => a.href.startsWith('https://ops.nationalparkexpress.com/')) && !as.some(a => a.getAttribute('href')?.startsWith('javascript'));`));
  check("图片走下载代理（同源 /api/…/download）", await evaluate(`return $card('${C1}').querySelector('[data-bug-detail] img').getAttribute('src') === '/api/bug-reports/cards/6750a1b2c3d4e5f6a7b8c901/attachments/a1/download';`));
  check("链接附件用 external_url", await evaluate(`return [...$card('${C1}').querySelectorAll('[data-bug-detail] a')].some(a => a.textContent.includes('Spec') && a.href === 'https://example.test/spec');`));
  check("评论：最新一条在前（服务端已带名字）", await evaluate(`return $card('${C1}').querySelector('[data-comment]').textContent.includes('Kevin W: Fixing the parser.') && $card('${C1}').textContent.includes('Lisa C: Screenshot attached.');`));
  {
    const all = await evaluate(`return [...$card('${C1}').querySelectorAll('[data-comment]')].map(d => d.lastElementChild.textContent);`);
    check("评论作者：Trello 里直接写的补「full_name: 」；ops 发的不重复加；拿不到名字照原样（05 12-03 定）",
      all.includes("ZZ Trello User: Showed up!") && all.includes("Kevin W: Fixing the parser.") && all.includes("No name on this one") && !all.some((t) => t.includes("NPE Ops Bot")), JSON.stringify(all));
  }
  check('评论：最新一条在 Comment History 标题下面（12-03 Annie 截图）', await evaluate(`const c = $card('${C1}'); const h = [...c.querySelectorAll('div')].find(d => d.textContent.trim() === 'Comment History' && !d.children.length); const first = c.querySelector('[data-comment]'); return !!h && !!first && !!(h.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);`));
  await evaluate(`$card('${C1}').querySelector('[data-bug-detail] img').closest('button').click();`);
  await waitFor(dialog);
  check("点图片放大", (await evaluate(`return ${dialog}.querySelector('img').getAttribute('src');`)).endsWith("/attachments/a1/download"));
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));");
  await sleep(150);
  await evaluate(`$btn('Send', $card('${C1}')).click();`);
  await sleep(100);
  check("空评论：Please enter a comment or select a file", (await evaluate(`return $card('${C1}').textContent;`)).includes("Please enter a comment or select a file"));
  check("Send 是蓝色提交键", (await evaluate(`return getComputedStyle($btn('Send', $card('${C1}'))).backgroundColor;`)) === "rgb(59, 130, 246)");
  await evaluate(`$setValue($card('${C1}').querySelector('textarea'), 'ZZ hello');`);
  // 拖放（Annie 2026-12-21「上传拖放按钮照旧整行能拖，动手」）：评论附件虚线框能拖；下面用拖进来的 bugt-shot.png 跑原来的检查（先传文件再发评论）。
  await dropChecks({ evaluate, waitFor, check, sleep }, { tag: "bugt Comment attachments", target: "article input[type=file]", good: { name: "zz-drop.png", type: "image/png" }, outside: true });
  check("bugt Comment attachments 拖放：虚线框写「📎 Click or drag files here」", await evaluate(`return $card('${C1}').textContent.includes('📎 Click or drag files here');`));
  await evaluate(dropJs("article input[type=file]", [{ name: "bugt-shot.png", type: "image/png", text: require("fs").readFileSync(path.join(__dirname, "bugt-shot.png"), "latin1") }]));
  check("bugt Comment attachments 拖放：放下后列出 📄 bugt-shot.png（同点选）", await waitFor(`$card('${C1}').textContent.includes('📄 bugt-shot.png')`, 3000));
  await sleep(100);
  before = (await mockLog()).length;
  await evaluate(`$btn('Send', $card('${C1}')).click();`);
  await waitFor(`$card('${C1}').textContent.includes('✓ Submitted to Trello')`);
  let posts = await since(before, (e) => e.method === "POST");
  check("先传文件到卡上，再发评论；正文只传纯文本（不加名字）", posts.length === 2 && posts[0].path.endsWith("/attachments") && posts[0].filename === "bugt-shot.png" && posts[1].path.endsWith("/comments") && posts[1].body.text === "ZZ hello" && Object.keys(posts[1].body).join() === "text", JSON.stringify(posts));
  await waitFor(`$card('${C1}').querySelectorAll('[data-bug-detail] img').length === 2`);
  check("传了文件以后详情的 Images 重读（多一张）", true);
  check("新评论出现（服务端加了名字）", await waitFor(`$card('${C1}').querySelector('[data-comment]').textContent.includes('ZZ Tester: ZZ hello')`));
  await ctl({ failComment: true });
  await evaluate(`$setValue($card('${C1}').querySelector('textarea'), 'ZZ keep me');`);
  await evaluate(`$btn('Send', $card('${C1}')).click();`);
  await waitFor(`$card('${C1}').querySelector('[role=alert]')`);
  check("评论发失败：红字写原因、保留原文", (await evaluate(`return $card('${C1}').querySelector('[role=alert]').textContent;`)).includes("Submit failed: Trello returned 500") && (await evaluate(`return $card('${C1}').querySelector('textarea').value;`)) === "ZZ keep me");
  await ctl({ failComment: false });
  await evaluate(`$card('${C1}').querySelector('[role=button]').click();`);

  // ── 新建 ──
  await evaluate("$btn('＋ New Bug').click();");
  await waitFor(dialog);
  check("弹窗只有 Description / What it should look like / Link / Images / Workstream / Urgent，没有标题、负责人、截止日", await evaluate(`const t = ${dialog}.textContent; return ['Description *','What it should look like','Link','Images','Workstream','Urgent'].every(x => t.includes(x)) && !t.includes('Title') && !t.includes('Assignee') && !t.includes('Due Date') && ${dialog}.querySelectorAll('input:not([type=file]):not([type=checkbox])').length === 0;`));
  check("Reported by：登录人 ops 名字，只是一行字、不能改", await waitFor(`${dialog}.querySelector('[data-reporter]')?.textContent === 'Reported by ZZ Tester'`));
  check("Save 是蓝色", (await evaluate(`return getComputedStyle($btn('Save', ${dialog})).backgroundColor;`)) === "rgb(59, 130, 246)");
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${dialog}).click();`);
  await sleep(150);
  check("没写 Description：Please describe the bug.，不发请求", (await evaluate(`return ${dialog}.querySelector('[role=alert]').textContent;`)) === "Please describe the bug." && (await since(before, (e) => e.method === "POST")).length === 0);
  const tas = `[...${dialog}.querySelectorAll('textarea')]`;
  await evaluate(`$setValue(${tas}[0], 'ZZ Test new bug line one\\nmore detail');`);
  await evaluate(`$setValue(${tas}[1], 'ZZ should be right');`);
  await evaluate(`$setValue(${tas}[2], 'https://a.test/1\\njavascript:alert(1)\\nwww.x.com');`);
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${dialog}).click();`);
  await sleep(150);
  check("Link 不是 http(s) 开头：存之前就挡，红字照后端原句列出那几行，不发请求", (await evaluate(`return ${dialog}.querySelector('[role=alert]').textContent;`)) === "Each Link line must be a web address starting with http:// or https://. Not valid: javascript:alert(1), www.x.com" && (await since(before, (e) => e.method === "POST")).length === 0);
  await ctl({ rejectLink: "https://a.test/blocked" });
  await evaluate(`$setValue(${tas}[2], 'https://a.test/blocked');`);
  await evaluate(`$btn('Save', ${dialog}).click();`);
  await waitFor(`(${dialog}.querySelector('[role=alert]')?.textContent || '').includes('Not valid')`);
  check("后端回 400：显示原句和 bad 里的行（不写 Please tell Max）", (await evaluate(`return ${dialog}.querySelector('[role=alert]').textContent;`)) === "Each Link line must be a web address starting with http:// or https://. Not valid: https://a.test/blocked");
  await ctl({ rejectLink: "" });
  await evaluate(`$setValue(${tas}[2], 'https://a.test/1\\nhttps://a.test/2');`);
  await evaluate(`await $sel(${dialog}.querySelector('[aria-label=Workstream]'), 'Transport');`);
  await evaluate(`${dialog}.querySelector('input[aria-label=Urgent]').click();`);
  await setFiles("[role=dialog] input[type=file]", ["bugt-shot.png", "manifest.csv"]);
  await sleep(150);
  check("Images 只收图片：csv 不收、红字 Only images can be added here.", (await evaluate(`return ${dialog}.querySelector('[role=alert]').textContent;`)) === "Only images can be added here." && (await evaluate(`return ${dialog}.querySelector('[data-images]').textContent;`)).includes("bugt-shot.png") && !(await evaluate(`return ${dialog}.querySelector('[data-images]').textContent;`)).includes("manifest.csv"));
  await evaluate(`const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array([137,80,78,71])], 'pasted.png', { type: 'image/png' })); ${dialog}.querySelector('textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));`);
  await sleep(150);
  check("Ctrl+V 粘贴截图加进 Images", (await evaluate(`return ${dialog}.querySelector('[data-images]').textContent;`)).includes("pasted.png"));
  await ctl({ failUpload: true });
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${dialog}).click();`);
  await waitFor(`(${dialog}.querySelector('[role=alert]')?.textContent || '').includes('did not upload')`);
  posts = await since(before, (e) => e.method === "POST");
  const created = posts.find((e) => e.path === "/api/bug-reports/cards");
  check("新建请求体：description / expected / links（原文）/ workstream / urgent，不带提交人", created && JSON.stringify(created.body) === JSON.stringify({ description: "ZZ Test new bug line one\nmore detail", expected: "ZZ should be right", links: "https://a.test/1\nhttps://a.test/2", workstream: "Transport", urgent: true }), JSON.stringify(created?.body));
  check("图片没传上：红字写明哪几张、按 Save 再传", (await evaluate(`return ${dialog}.querySelector('[role=alert]').textContent;`)) === "The bug was saved, but 2 images did not upload: bugt-shot.png, pasted.png. Click Save to try those images again.");
  await ctl({ failUpload: false });
  before = (await mockLog()).length;
  await evaluate(`$btn('Save', ${dialog}).click();`);
  await waitFor(`${dialog}.textContent.includes('✓ Bug saved to Trello (To do).')`);
  posts = await since(before, (e) => e.method === "POST");
  check("重试只补传图片，不多建一张卡", posts.length === 2 && posts.every((e) => e.path.endsWith("/attachments")), JSON.stringify(posts.map((e) => e.path)));
  check("成功字是绿色", (await evaluate(`return getComputedStyle(${dialog}.querySelector('[role=status]')).color;`)) === "rgb(22, 163, 74)");
  await evaluate(`$btn('Close', ${dialog}).click();`);
  await waitFor("document.querySelectorAll('article').length === 5");
  check("建好后列表刷新，新卡在待办、Urgent", await evaluate("const a = $card('ZZ Test new bug line one'); return !!a && !!a.querySelector('[data-urgent]') && a.textContent.includes('To do') && a.querySelector('[data-open-days]').textContent === 'Open 1 day';"));

  // 没存先问
  await evaluate("$btn('＋ New Bug').click();");
  await waitFor(dialog);
  await evaluate(`$setValue(${dialog}.querySelector('textarea'), 'ZZ draft');`);
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await sleep(100);
  check("有没存的内容点 Cancel：先问 Discard this bug?", await evaluate(`return ${dialog}.querySelector('[role=alertdialog]').textContent.includes('Discard this bug? What you typed will be lost.');`));
  await evaluate(`$btn('Keep editing', ${dialog}).click();`);
  await sleep(100);
  check("Keep editing：内容还在", (await evaluate(`return ${dialog}.querySelector('textarea').value;`)) === "ZZ draft");
  await evaluate(`$setValue(${dialog}.querySelector('textarea'), 'BAD');`);
  await evaluate(`$btn('Save', ${dialog}).click();`);
  await waitFor(`(${dialog}.querySelector('[role=alert]')?.textContent || '').includes('Save failed')`);
  check("Trello 拒绝：红字写 Trello 给的原因", (await evaluate(`return ${dialog}.querySelector('[role=alert]').textContent;`)) === "Save failed: Trello returned 401: invalid token. Please tell Max.");
  await evaluate(`$btn('Cancel', ${dialog}).click();`);
  await sleep(100);
  await evaluate(`$btn('Discard', ${dialog}).click();`);
  await sleep(150);
  check("Discard：关掉", await evaluate(`return !${dialog};`));

  // ── 中文 ──
  await evaluate("$btn('中文').click();");
  await sleep(150);
  check("切中文：数字卡", (await evaluate("return $stats();")) === "全部 Bug5|未完成4|Urgent3|无负责人2|Open 3+ days2", await evaluate("return $stats();"));
  await evaluate("$btn('EN').click();");

  // ── 出错 ──
  await ctl({ unconfigured: true });
  await evaluate("$btn('Refresh').click();");
  await waitFor("document.body.textContent.includes('Trello is not configured')");
  check("没配 TRELLO_*（503）：红字写缺哪个变量", await evaluate("return document.querySelector('main [role=alert]').textContent.includes('Trello is not configured (missing TRELLO_TOKEN)') && document.body.textContent.includes('This does not mean there are no bugs');"));
  await ctl({ unconfigured: false, failList: true });
  await evaluate("[...document.querySelectorAll('button')].filter(b => b.textContent === 'Refresh').pop().click();");
  await waitFor("document.body.textContent.includes('Trello returned 503')");
  check("Trello 出错（502）：写明不是没有 bug", true);
  await ctl({ failList: false, fail401: true });
  await goto(`${APP}/bug-reports`);
  await waitFor("location.pathname === '/auth/login'");
  check("未登录跳旧后台登录页", (await evaluate("return location.href;")).startsWith(`${APP}/auth/login?next=`));
  await ctl({ fail401: false });

  // ── 手机 390 ──
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await load();
  check("手机：⋯ 收起 中文 / History / Refresh，＋ New Bug 留在外面", await evaluate("const more = document.querySelector('main header [data-phone-more]'); const nb = $btn('＋ New Bug'); return !!more && !!nb && nb.offsetParent !== null && ![...document.querySelectorAll('main header a')].some(a => a.textContent === 'History (ClickUp)' && a.offsetParent !== null);"));
  check("手机：页头说明收进 i", await evaluate("return !!document.querySelector('main header [data-phone-info]') && ![...document.querySelectorAll('main header span')].some(s => s.textContent === 'Data from Trello · Daily Task' && s.offsetParent !== null);"));
  check("手机：整页不左右晃", await evaluate("return document.documentElement.scrollWidth <= window.innerWidth + 1;"), await evaluate("return document.documentElement.scrollWidth + ' > ' + window.innerWidth;"));
  await cdp("Emulation.clearDeviceMetricsOverride");
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
