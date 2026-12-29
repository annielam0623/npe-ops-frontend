// 群发 {confirm_link}（Annie 2026-12-23「confirm_link 选A，动手」，preview https://claude.ai/artifact/3EogD6auWQUz6y9VS3GWp8 v3；
// 后端 fd3877f9）：Main manifest › Send message。mock = man-mock（mclink-mock.js 引用它；ctl.bcNoLink / ctl.bcLongest）。
// 只连模拟接口，不真发。截图：SHOT_DIR=<目录>。
const T = require("./bclink-cdp");
const { APP, check, sleep, ctl, mockLog, since, evaluate, waitFor, goto, helpers, shot, phone, runChrome, maybeRun, LINK } = T;

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dateText = (() => { const [y, m, d] = today.split("-"); return `${MONTHS[Number(m) - 1]} ${d}, ${y}`; })();
const SMS = "$dialog()?.querySelector('textarea[aria-label=\"SMS text\"]')";
const EMAIL = "$dialog()?.querySelector('textarea[aria-label=\"Email text\"]')";
const box = (o) => `document.querySelector('input[aria-label="Select ${o}"]')`;
const bar = "document.querySelector('[role=group][aria-label=\"Selected guests\"]')";
const set = (el, v) => evaluate(`$setValue(${el}, ${JSON.stringify(v)}); return 1;`);
const tick = (label, on) => evaluate(`const i = [...$dialog().querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}).querySelector('input'); if (i.checked !== ${on}) i.click(); return 1;`);
const NO_TC = "No tour confirmation was sent for this day.";
const EXPIRED = "The confirmation link has expired.";

async function openPage() {
  await goto(`${APP}/manifests?date=${today}&tab=bus`);
  await waitFor(`${box("CHD1001")}`, 60000);
  await helpers();
}
async function openMessage() {
  await waitFor(`!$dialog()`, 5000);
  await waitFor(`${box("CHD1001")}`);
  await evaluate(`if (!document.querySelector('thead th input').checked) document.querySelector('thead th input').click(); return 1;`);
  await evaluate(`$btn('Send message', ${bar}).click(); return 1;`);
  await waitFor(`${SMS}`);
  await tick("SMS", true);
  await tick("Email", true);
  await sleep(100);
}
async function closeDialog() {
  await evaluate(`($btn('Done', $dialog()) || $btn('Cancel', $dialog()) || $btn('Back', $dialog()))?.click(); return 1;`);
  await sleep(200);
  await evaluate(`$btn('Cancel', $dialog() || document)?.click(); return 1;`).catch(() => {});
  await waitFor(`!$dialog()`, 5000);
}
const text = () => evaluate("return $dialog().textContent.replace(/\\s+/g, ' ');");

async function run() {
  await ctl({ role: "admin", bcAlready: [], bcRace: [], bcBusy: false, bcCheckFail: 0, w3: null, bcHalf: null, bcNoLink: null, bcLongest: null, fail: false, fail401: false });
  await openPage();

  await maybeRun("M1 Insert 行：SMS / Email 框下各一行「Insert: + first_name（Email 是 full_name，G489）+ tour_date + confirm_link」，纸色底浅蓝框（同 Content Studio，不是蓝色实心）", async () => {
    await openMessage();
    const m = await evaluate(`const bars = [...$dialog().querySelectorAll('[data-insert-bar]')]; return { n: bars.length, texts: bars.map(b => b.textContent.replace(/\\s+/g, ' ').trim()), bg: getComputedStyle(bars[0].querySelector('button')).backgroundColor, smsBar: !!$dialog().querySelector('[data-message-sms-box] [data-insert-bar]'), emailBar: !!$dialog().querySelector('[data-message-email-box] [data-insert-bar]') };`);
    check("M1 Insert 行：SMS / Email 框下各一行「Insert: + first_name（Email 是 full_name，G489）+ tour_date + confirm_link」，纸色底浅蓝框（同 Content Studio，不是蓝色实心）",
      m.n === 2 && m.texts.map((t) => t.replace(/\s+/g, "")).join() === "Insert:+first_name+tour_date+confirm_link,Insert:+full_name+tour_date+confirm_link" && m.bg === "rgb(244, 243, 238)" && m.smsBar && m.emailBar, JSON.stringify(m));
  }, closeDialog);

  await maybeRun("M2 点 + confirm_link：插在光标处（SMS、Email 各自的框），光标落在插入的字后面", async () => {
    await set(SMS, "Hello world");
    await evaluate(`const t = ${SMS}; t.focus(); t.setSelectionRange(6, 6); return 1;`);
    await evaluate(`$dialog().querySelector('[data-message-sms-box] [data-insert="{confirm_link}"]').click(); return 1;`);
    await sleep(150);
    await set(EMAIL, "Line one\nLine two");
    await evaluate(`const t = ${EMAIL}; t.focus(); t.setSelectionRange(9, 9); return 1;`);
    await evaluate(`$dialog().querySelector('[data-message-email-box] [data-insert="{full_name}"]').click(); return 1;`);
    await sleep(150);
    const m = await evaluate(`return { sms: ${SMS}.value, email: ${EMAIL}.value, caret: ${EMAIL}.selectionStart };`);
    check("M2 点 + confirm_link：插在光标处（SMS、Email 各自的框），光标落在插入的字后面",
      m.sms === "Hello {confirm_link}world" && m.email === "Line one\n{full_name}Line two" && m.caret === 9 + "{full_name}".length, JSON.stringify(m));
  }, closeDialog);

  await maybeRun("M3 开头那句加半句（preview 原文）", async () => {
    const t = await text();
    check("M3 开头那句加半句（preview 原文）", t.includes("2 orders (one message per order). Use {first_name} in the SMS text, {full_name} in the Email text and {tour_date} in both to fill in each guest’s details, and {confirm_link} for the link to each guest’s own confirmation page. This is logged in Broadcasting Log."), t.slice(0, 400));
  }, closeDialog);

  const smsMsg = "Your tour on {tour_date} has a holiday lunch menu. Please choose your lunch here: {confirm_link}";
  const emailMsg = "Your tour on {tour_date} has a holiday lunch menu. Please choose your lunch on your confirmation page:\n{confirm_link}";
  const expected = `Hi ZZ, ${smsMsg.replace("{tour_date}", dateText).replace("{confirm_link}", LINK("CHD1001"))}`;

  await maybeRun("M4 {confirm_link} 不算坏字（不红、Review 能按）；字数按每单真实链接算（前缀 + 单号 + -TC）", async () => {
    await set(SMS, smsMsg);
    await set(EMAIL, emailMsg);
    await sleep(200);
    const m = await evaluate(`return { problem: !!$dialog().querySelector('[data-sms-problem]'), count: $dialog().querySelector('[data-sms-count]')?.textContent.trim(), review: $btn('Review', $dialog()).disabled };`);
    check("M4 {confirm_link} 不算坏字（不红、Review 能按）；字数按每单真实链接算（前缀 + 单号 + -TC）",
      !m.problem && !m.review && m.count === `${expected.length} / 306 chars`, JSON.stringify({ m, want: expected.length }));
    await shot("01-desktop-send-message-edit.png");
  }, closeDialog);

  await maybeRun("M5 打错的 {confirm link} 照算坏字：红字、Review 灰", async () => {
    await set(SMS, "Choose here: {confirm link}");
    await sleep(200);
    const m = await evaluate(`return { problem: $dialog().querySelector('[data-sms-problem]')?.textContent || '', review: $btn('Review', $dialog()).disabled };`);
    check("M5 打错的 {confirm link} 照算坏字：红字、Review 灰", m.problem.includes("SMS can't send") && m.review, JSON.stringify(m));
    await set(SMS, smsMsg);
  }, closeDialog);

  await maybeRun("M6 Review：两份正文都用 {confirm_link}，CHD1002 没链接 ⇒ 黄框原文（两个都不发）+ 逐单表（Order # / Guest / Not sent / Why）、标题 1 order、没有 Send anyway；SMS 下 Example、Email 下一句", async () => {
    await ctl({ bcNoLink: { CHD1002: NO_TC } });
    const before = (await mockLog()).length;
    await evaluate(`$btn('Review', $dialog()).click(); return 1;`);
    await waitFor(`$dialog()?.querySelector('[data-broadcast-no-link]')`);
    const ck = (await since(before, (e) => e.path === "/api/manifests/broadcast/check"))[0]?.body;
    const m = await evaluate(`const d = $dialog(); const row = d.querySelector('tr[data-no-link="CHD1002"]'); return {
      title: d.querySelector('h2').textContent.trim(),
      note: d.querySelector('[data-broadcast-no-link]').textContent.replace(/More$|Less$/, '').replace(/\\s+/g, ' ').trim(),
      bold: d.querySelector('[data-broadcast-no-link] b')?.textContent,
      heads: [...row.closest('table').querySelectorAll('thead th')].map(th => th.textContent.trim()),
      cells: [...row.children].map(td => td.textContent.trim()),
      yellow: getComputedStyle(row).backgroundColor,
      anyway: !!row.closest('table').querySelector('input[type=checkbox]'),
      example: d.querySelector('[data-confirm-example]')?.textContent.replace(/\\s+/g, ' ').trim(),
      linkBlue: getComputedStyle(d.querySelector('[data-confirm-example] .underline')).color,
      emailHint: d.querySelector('[data-confirm-email-link]')?.textContent.trim(),
      yes: !$btn('Yes, send now', d).disabled };`);
    check("M6 check 请求原样带 {confirm_link}（不在前端换掉）", ck?.message === smsMsg && ck?.email_body === emailMsg, JSON.stringify(ck));
    check("M6 Review：两份正文都用 {confirm_link}，CHD1002 没链接 ⇒ 黄框原文（两个都不发）+ 逐单表（Order # / Guest / Not sent / Why）、标题 1 order、没有 Send anyway；SMS 下 Example、Email 下一句",
      m.title === "Send this to 1 order?" &&
        m.note === "1 order has no confirmation link for this tour date. They will not get the SMS or the email, because both texts use {confirm_link}. Send them a tour confirmation first, or write to them without {confirm_link}." &&
        m.bold === "1 order has no confirmation link for this tour date." &&
        m.heads.join("|") === "Order #|Guest|Not sent|Why" && m.cells.join("|") === `CHD1002|ZZ Test Two|SMS, Email|${NO_TC}` &&
        m.yellow === "rgb(255, 248, 225)" && !m.anyway &&
        m.example === `Example (CHD1001): ${expected}` && m.linkBlue === "rgb(37, 99, 235)" &&
        m.emailHint === "In the email, {confirm_link} is a link guests can click." && m.yes,
      JSON.stringify(m));
    await shot("02-desktop-send-message-review.png");
  }, closeDialog);

  await maybeRun("M7 发送：结果格 Skipped 1（CHD1002 两个渠道都没链接，不算 Not sent）、另起一句 No confirmation link、表格灰字 Skipped: no confirmation link", async () => {
    await ctl({ w3: { CHD1001: "sent", CHD1002: "sent" } });
    // 重新 Review 一次（w3 要在发送前设好）。
    await evaluate(`$btn('Yes, send now', $dialog()).click(); return 1;`);
    await waitFor(`$dialog()?.querySelector('[data-broadcast-outcomes]')`);
    const m = await evaluate(`const d = $dialog(); const row = d.querySelector('tr[data-outcome="CHD1002"]'); return {
      stats: [...d.querySelector('[data-broadcast-outcomes]').children].map(x => x.textContent.replace(/\\s+/g, '')),
      line: d.querySelector('[data-broadcast-no-link-result]')?.textContent.replace(/\\s+/g, ' ').trim(),
      skippedLine: !!d.querySelector('[data-broadcast-skipped]'),
      cells: row ? [...row.children].slice(2).map(td => td.textContent.trim() + '|' + (td.querySelector('[class]')?.className ?? td.className)) : [],
      ok: d.textContent.includes('1 order sent.') };`);
    check("M7 发送：结果格 Skipped 1（CHD1002 两个渠道都没链接，不算 Not sent）、另起一句 No confirmation link、表格灰字 Skipped: no confirmation link",
      JSON.stringify(m.stats) === JSON.stringify(["1Sent", "0Failed", "0Nocontact", "1Skipped", "2Total"]) &&
        m.line === "No confirmation link 1 (not sent by SMS or email): CHD1002 ZZ Test Two." && !m.skippedLine &&
        m.cells.length === 2 && m.cells.every((c) => c.startsWith("Skipped: no confirmation link|") && c.includes("#6B6B6B")) && m.ok,
      JSON.stringify(m));
    await shot("03-desktop-send-message-result.png");
    await closeDialog();
    await ctl({ w3: null });
  }, closeDialog);

  await maybeRun("M8 只有 SMS 用 {confirm_link}：黄框第二句「They will not get the SMS, because the SMS text uses {confirm_link}. They still get the email.」；标题照算 2 orders；Not sent 只写 SMS", async () => {
    await openMessage();
    await set(SMS, smsMsg);
    await set(EMAIL, "Plain email without the link.");
    await evaluate(`$btn('Review', $dialog()).click(); return 1;`);
    await waitFor(`$dialog()?.querySelector('[data-broadcast-no-link]')`);
    const m = await evaluate(`const d = $dialog(); return { title: d.querySelector('h2').textContent.trim(), note: d.querySelector('[data-broadcast-no-link]').textContent.replace(/More$|Less$/, '').replace(/\\s+/g, ' ').trim(), cells: [...d.querySelector('tr[data-no-link="CHD1002"]').children].map(td => td.textContent.trim()), emailHint: !!d.querySelector('[data-confirm-email-link]') };`);
    check("M8 只有 SMS 用 {confirm_link}：黄框第二句「They will not get the SMS, because the SMS text uses {confirm_link}. They still get the email.」；标题照算 2 orders；Not sent 只写 SMS",
      m.title === "Send this to 2 orders?" && m.note.includes("They will not get the SMS, because the SMS text uses {confirm_link}. They still get the email. Send them a tour confirmation first") && m.cells[2] === "SMS" && !m.emailHint,
      JSON.stringify(m));
    await evaluate(`$btn('Back', $dialog()).click(); return 1;`);
    await waitFor(`${SMS}`);
  }, closeDialog);

  await maybeRun("M9 只有 Email 用、只勾 Email：第二句不写「They still get the SMS.」", async () => {
    await tick("SMS", false);
    await set(EMAIL, emailMsg);
    await evaluate(`$btn('Review', $dialog()).click(); return 1;`);
    await waitFor(`$dialog()?.querySelector('[data-broadcast-no-link]')`);
    const note = await evaluate(`return $dialog().querySelector('[data-broadcast-no-link]').textContent.replace(/More$|Less$/, '').replace(/\\s+/g, ' ').trim();`);
    check("M9 只有 Email 用、只勾 Email：第二句不写「They still get the SMS.」",
      note === "1 order has no confirmation link for this tour date. They will not get the email, because the email text uses {confirm_link}. Send them a tour confirmation first, or write to them without {confirm_link}.", note);
    await evaluate(`$btn('Back', $dialog()).click(); return 1;`);
    await waitFor(`${SMS} || ${EMAIL}`);
    await tick("SMS", true);
  }, closeDialog);

  await maybeRun("M10 两单都没链接：「Send this to 0 orders?」、Yes, send now 灰；黄框写 2 orders have", async () => {
    await ctl({ bcNoLink: { CHD1001: EXPIRED, CHD1002: NO_TC } });
    await set(SMS, smsMsg);
    await set(EMAIL, emailMsg);
    await evaluate(`$btn('Review', $dialog()).click(); return 1;`);
    await waitFor(`$dialog()?.querySelector('[data-broadcast-no-link]')`);
    const m = await evaluate(`const d = $dialog(); return { title: d.querySelector('h2').textContent.trim(), yes: $btn('Yes, send now', d).disabled, head: d.querySelector('[data-broadcast-no-link] b').textContent, rows: [...d.querySelectorAll('tr[data-no-link]')].map(r => r.lastElementChild.textContent.trim()), example: !!d.querySelector('[data-confirm-example]') };`);
    check("M10 两单都没链接：「Send this to 0 orders?」、Yes, send now 灰；黄框写 2 orders have",
      m.title === "Send this to 0 orders?" && m.yes && m.head === "2 orders have no confirmation link for this tour date." && m.rows.join("|") === `${EXPIRED}|${NO_TC}` && !m.example, JSON.stringify(m));
    await evaluate(`$btn('Back', $dialog()).click(); return 1;`);
    await waitFor(`${SMS}`);
    await ctl({ bcNoLink: null });
  }, closeDialog);

  await maybeRun("M11 后端 check 回的 sms_longest（按真实链接）超了：Back 回来字数用它显示、红字、Review 灰", async () => {
    await ctl({ bcLongest: 320 });
    await evaluate(`$btn('Review', $dialog()).click(); return 1;`);
    await waitFor(`$btn('Yes, send now', $dialog())`);
    await evaluate(`$btn('Back', $dialog()).click(); return 1;`);
    await waitFor(`${SMS}`);
    await sleep(150);
    const m = await evaluate(`return { count: $dialog().querySelector('[data-sms-count]')?.textContent.trim(), red: /font-semibold/.test($dialog().querySelector('[data-sms-count]').className), review: $btn('Review', $dialog()).disabled };`);
    await set(SMS, smsMsg + " x");
    await sleep(150);
    const n = await evaluate(`return $dialog().querySelector('[data-sms-count]')?.textContent.trim();`);
    check("M11 后端 check 回的 sms_longest（按真实链接）超了：Back 回来字数用它显示、红字、Review 灰；改了字回到前端估算",
      m.count === "320 / 306 chars" && m.red && m.review && n === `${expected.length + 2} / 306 chars`, JSON.stringify({ m, n }));
    await ctl({ bcLongest: null });
    await closeDialog();
  }, closeDialog);

  await maybeRun("M16 (G489) 邮件写 {full_name} 或以前的 {first_name} 都原样发出去；短信写 {full_name} 不能 Review", async () => {
    await openMessage();
    await set(SMS, "ZZ Test {first_name}");
    await set(EMAIL, "Dear {full_name}, old {first_name}");
    const from = (await mockLog()).length;
    await evaluate(`$btn('Review', $dialog()).click(); return 1;`);
    await waitFor(`$btn('Yes, send now', $dialog())`);
    const m = await evaluate(`return { mail: $dialog().querySelector('[data-confirm-email]').textContent, red: !!$dialog().querySelector('[data-sms-problem], [role=alert]') };`);
    const ck = (await since(from, (e) => e.path.endsWith("/broadcast/check"))).at(-1)?.body;
    check("M16a (G489) 邮件写 {full_name} 或以前的 {first_name}：不报错，原样交给后端", m.mail.includes("Dear {full_name}, old {first_name}") && !m.red && JSON.stringify(ck).includes("Dear {full_name}, old {first_name}"), JSON.stringify({ m, ck }));
    await closeDialog();
    await openMessage();
    await set(SMS, "ZZ Test {full_name}");
    await sleep(150);
    const n = await evaluate(`return { off: $btn('Review', $dialog()).disabled, why: $dialog().querySelector('[data-sms-problem]')?.textContent ?? '', rep: !!$dialog().querySelector('[data-sms-replace]') };`);
    check("M16b (G489) 短信写 {full_name}：Review 灰、只写后端那句、没有 Replace", n.off && n.why === "{full_name} only works in the email text. Use {first_name} in the SMS text." && !n.rep, JSON.stringify(n));
  }, closeDialog);

  await maybeRun("M12 没写 {confirm_link}：后端回 no_confirm_link []，不出黄框、不出 Example", async () => {
    await ctl({ bcNoLink: { CHD1002: NO_TC } });
    await openMessage();
    await set(SMS, "ZZ Test plain {first_name}");
    await set(EMAIL, "ZZ Test plain email");
    await evaluate(`$btn('Review', $dialog()).click(); return 1;`);
    await waitFor(`$btn('Yes, send now', $dialog())`);
    const m = await evaluate(`const d = $dialog(); return { box: !!d.querySelector('[data-broadcast-no-link]'), ex: !!d.querySelector('[data-confirm-example]'), title: d.querySelector('h2').textContent.trim() };`);
    check("M12 没写 {confirm_link}：后端回 no_confirm_link []，不出黄框、不出 Example", !m.box && !m.ex && m.title === "Send this to 2 orders?", JSON.stringify(m));
    await closeDialog();
    await ctl({ bcNoLink: null });
  }, closeDialog);

  await maybeRun("M15 (c3 F1) Review 页：后端 sms_longest 超了 ⇒「Yes, send now」灰、SMS text 下面出超字数那段（同编辑页 SmsProblem）", async () => {
    await ctl({ bcLongest: 320, bcNoLink: null });
    await openMessage();
    await set(SMS, smsMsg);
    await set(EMAIL, emailMsg);
    await evaluate(`$btn('Review', $dialog()).click(); return 1;`);
    await waitFor(`$btn('Yes, send now', $dialog())`);
    await sleep(150);
    const m = await evaluate(`const d = $dialog(); const p = d.querySelector('[data-confirm-sms] [data-sms-problem]'); return { yes: $btn('Yes, send now', d).disabled, prob: p && p.textContent.replace(/\\s+/g, ' ').trim(), title: $btn('Yes, send now', d).title };`);
    check("M15 (c3 F1) Review 页：后端 sms_longest 超了 ⇒「Yes, send now」灰、SMS text 下面出超字数那段（同编辑页 SmsProblem）",
      m.yes && !!m.prob && /too long/i.test(m.prob) && m.title.startsWith("Go Back and shorten"), JSON.stringify(m));
    await shot("16-desktop-manifest-review-sms-over.png");
    await ctl({ bcLongest: null });
    await closeDialog();
  }, closeDialog);

  await maybeRun("M16 (c3 N3) check 回 sms_longest 0（没人会收短信）：Review 不出超字数、Yes 能按；Back 回来字数不红、Review 能按", async () => {
    await ctl({ bcLongest: 0, bcNoLink: { CHD1001: NO_TC, CHD1002: NO_TC } });
    await openMessage();
    await set(SMS, smsMsg);
    await set(EMAIL, "ZZ Test plain email");
    await evaluate(`$btn('Review', $dialog()).click(); return 1;`);
    await waitFor(`$btn('Yes, send now', $dialog())`);
    await sleep(150);
    const r = await evaluate(`const d = $dialog(); return { prob: !!d.querySelector('[data-sms-problem]'), yes: $btn('Yes, send now', d).disabled };`);
    await evaluate(`$btn('Back', $dialog()).click(); return 1;`);
    await waitFor(`${SMS}`);
    await sleep(150);
    const b = await evaluate(`const c = $dialog().querySelector('[data-sms-count]'); return { red: /font-semibold/.test(c.className), prob: !!$dialog().querySelector('[data-sms-problem]'), review: $btn('Review', $dialog()).disabled };`);
    check("M16 (c3 N3) check 回 sms_longest 0（没人会收短信）：Review 不出超字数、Yes 能按（邮件照发）；Back 回来字数不红、Review 能按",
      !r.prob && !r.yes && !b.red && !b.prob && !b.review, JSON.stringify({ r, b }));
    await ctl({ bcLongest: null, bcNoLink: null });
    await closeDialog();
  }, closeDialog);

  await maybeRun("M13 How to use（Main manifest › Send message）：preview 第 7 节原文接在 One message per order. 后面", async () => {
    const ok = await evaluate(`const d = [...document.querySelectorAll('details')].find(x => x.textContent.includes('How to use — Manifests')); return !!d && d.textContent.replace(/\\s+/g, ' ').includes('One message per order. Put {confirm_link} in the text to send each guest the link from their tour confirmation. Guests who have no link for this tour date are listed at Review, and the text that uses the link is not sent to them. It shows up in Broadcasting Log. For the guest\\'s name, use {first_name} in the SMS text and {full_name} (first and last name) in the Email text.');`);
    check("M13 How to use（Main manifest › Send message）：preview 第 7 节原文接在 One message per order. 后面", ok);
  });

  await maybeRun("M14 手机 390：开头说明收进「i」（点开才看到）、Insert 行照旧、Review 黄框一行（More 点开）、整页不左右晃", async () => {
    await phone(true);
    await openPage();
    await openMessage();
    const a = await evaluate(`const p = $dialog().querySelector('[data-message-intro]'); return { hidden: getComputedStyle(p).display === 'none', i: !!$dialog().querySelector('h2 [data-phone-info]'), bars: $dialog().querySelectorAll('[data-insert-bar]').length };`);
    await set(SMS, smsMsg);
    await set(EMAIL, emailMsg);
    await shot("04-phone-send-message-edit.png");
    await evaluate(`$dialog().querySelector('h2 [data-phone-info]').click(); return 1;`);
    await sleep(150);
    const b = await evaluate(`return getComputedStyle($dialog().querySelector('[data-message-intro]')).display !== 'none';`);
    await ctl({ bcNoLink: { CHD1002: NO_TC } });
    await evaluate(`$btn('Review', $dialog()).click(); return 1;`);
    await waitFor(`$dialog()?.querySelector('[data-broadcast-no-link]')`);
    await sleep(200);
    const c = await evaluate(`const one = $dialog().querySelector('[data-broadcast-no-link] [data-phone-oneline]'); const r = one.getBoundingClientRect(); return { state: one.dataset.phoneOneline, h: r.height, w: document.documentElement.scrollWidth, iw: innerWidth };`);
    await shot("05-phone-send-message-review.png");
    check("M14 手机 390：开头说明收进「i」（点开才看到）、Insert 行照旧、Review 黄框一行（More 点开）、整页不左右晃",
      a.hidden && a.i && a.bars === 2 && b && c.state === "closed" && c.h < 30 && c.w <= c.iw + 1, JSON.stringify({ a, b, c }));
    await closeDialog();
    await phone(false);
    await ctl({ bcNoLink: null });
  }, async () => { await closeDialog(); await phone(false); });
}

runChrome(run).catch((e) => { console.error(e); process.exit(2); });
