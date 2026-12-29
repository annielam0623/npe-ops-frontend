// 群发 {confirm_link}（Annie 2026-12-23「confirm_link 选A，动手」，preview https://claude.ai/artifact/3EogD6auWQUz6y9VS3GWp8 v3；
// 后端 fd3877f9）：Tour Tracking › 📣 Broadcast。mock = tt-mock（bclink-mock.js 引用它；ctl.bcNoLink）。
// 只连模拟接口，不真发。截图：SHOT_DIR=<目录>。
const T = require("./bclink-cdp");
const { APP, check, sleep, ctl, mockLog, since, evaluate, waitFor, goto, helpers, shot, phone, runChrome, maybeRun, LINK } = T;

const D = "2026-10-10";
const DATE_TEXT = "October 10, 2026";
const dialog = "document.querySelector('[role=dialog]')";
const SMS_BOX = `${dialog}?.querySelector('textarea[aria-label="SMS text"]')`;
const EMAIL_BOX = `${dialog}?.querySelector('textarea[aria-label="Email text"]')`;
const SEND = `$btn('📣 Send broadcast', ${dialog})`;
const set = (el, v) => evaluate(`$setValue(${el}, ${JSON.stringify(v)}); return 1;`);
const EXPIRED = "The confirmation link has expired.";

async function open() {
  await goto(`${APP}/tour-confirmation/tracking?date=${D}`);
  await waitFor("document.querySelector('tr[data-id]')", 60000);
  await helpers();
}
/** AC-U General = T01（ZZ One，first_name ZZOne）、T05（ZZ Five，first_name ZZ）。 */
async function openAcu() {
  await waitFor(`!${dialog}`, 5000);
  await evaluate("$btn('📣 Broadcast').click(); return 1;");
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Step 2')`);
  await evaluate(`[...${dialog}.querySelectorAll('label')].find(l => l.textContent.trim() === 'AC-U').querySelector('input').click(); return 1;`);
  await waitFor(`${dialog}.textContent.includes('2 recipient(s)')`);
  await waitFor(`${SMS_BOX}`);
}
async function closeDialog() {
  await evaluate(`(${dialog}?.querySelector('button[aria-label="Close"]') || $btn('Done', ${dialog}) || $btn('Cancel', ${dialog}))?.click(); return 1;`);
  await waitFor(`!${dialog}`, 5000);
}
/** 同 lib/sms-limit broadcastSmsText（签名 "- NPE" 接在后面）。 */
const smsFor = (body, first, link) => `Hi ${first}, ${`${body}\n- NPE`.replace("{tour_date}", DATE_TEXT).replace("{confirm_link}", link)}`;

async function run() {
  await ctl({ bcAlready: [], bcRace: [], bcBusy: false, bcCheckFail: 0, bcCh: null, w3: null, partner: false, bcNoLink: null });
  await open();

  await maybeRun("T1 Insert 行：SMS / Email 框下各一行「Insert: + first_name（Email 是 full_name，G489）+ tour_date + confirm_link」，Tour 页奶油色弹窗里是浅色小键（同 Content Studio 纸色底）", async () => {
    await openAcu();
    const m = await evaluate(`const bars = [...${dialog}.querySelectorAll('[data-insert-bar]')]; return { n: bars.length, texts: bars.map(b => b.textContent.replace(/\\s+/g, ' ').trim()), bg: getComputedStyle(bars[0].querySelector('button')).backgroundColor, inSms: !!${dialog}.querySelector('[data-broadcast-sms-box] [data-insert-bar]'), inEmail: !!${dialog}.querySelector('[data-broadcast-email-box] [data-insert-bar]') };`);
    check("T1 Insert 行：SMS / Email 框下各一行「Insert: + first_name（Email 是 full_name，G489）+ tour_date + confirm_link」，Tour 页奶油色弹窗里是浅色小键（同 Content Studio 纸色底）",
      m.n === 2 && m.texts.map((t) => t.replace(/\s+/g, "")).join() === "Insert:+first_name+tour_date+confirm_link,Insert:+full_name+tour_date+confirm_link" && m.bg === "rgb(244, 243, 238)" && m.inSms && m.inEmail, JSON.stringify(m));
  }, closeDialog);

  await maybeRun("T2 点 + confirm_link 插在光标处（SMS、Email 各自）", async () => {
    await set(SMS_BOX, "Pick lunch  please");
    await evaluate(`const t = ${SMS_BOX}; t.focus(); t.setSelectionRange(11, 11); return 1;`);
    await evaluate(`${dialog}.querySelector('[data-broadcast-sms-box] [data-insert="{confirm_link}"]').click(); return 1;`);
    await set(EMAIL_BOX, "");
    await evaluate(`${dialog}.querySelector('[data-broadcast-email-box] [data-insert="{confirm_link}"]').click(); return 1;`);
    await sleep(150);
    const m = await evaluate(`return { sms: ${SMS_BOX}.value, email: ${EMAIL_BOX}.value };`);
    check("T2 点 + confirm_link 插在光标处（SMS、Email 各自）", m.sms === "Pick lunch {confirm_link} please" && m.email === "{confirm_link}", JSON.stringify(m));
  }, closeDialog);

  await maybeRun("T3 提示：两个框的灰字和下面一行，SMS 写 {first_name}、Email 写 {full_name}（G489）", async () => {
    const m = await evaluate(`return { a: ${SMS_BOX}.placeholder, b: ${EMAIL_BOX}.placeholder, line: ${dialog}.textContent.includes('SMS supports {first_name}, {tour_date} and {confirm_link} · Email supports {full_name}, {tour_date} and {confirm_link} · the signature is added automatically') };`);
    check("T3 提示：两个框的灰字和下面一行，SMS 写 {first_name}、Email 写 {full_name}（G489）",
      m.a === "SMS text... (supports {first_name}, {tour_date} and {confirm_link})" && m.b === "Email text... (supports {full_name}, {tour_date} and {confirm_link})" && m.line, JSON.stringify(m));
  }, closeDialog);

  const smsBody = "Choose your lunch: {confirm_link}";
  const emailBody = "Choose your lunch on your confirmation page:\n{confirm_link}";
  await maybeRun("T4 编辑时字数按「前缀 + 单号 + -TC」估；{confirm_link} 不算坏字", async () => {
    await set(SMS_BOX, smsBody);
    await set(EMAIL_BOX, emailBody);
    await sleep(200);
    const want = Math.max(smsFor(smsBody, "ZZOne", LINK("T01")).length, smsFor(smsBody, "ZZ", LINK("T05")).length);
    const m = await evaluate(`return { count: ${dialog}.querySelector('[data-sms-count]')?.textContent.trim(), prob: !!${dialog}.querySelector('[data-sms-problem]'), send: ${SEND}.disabled };`);
    check("T4 编辑时字数按「前缀 + 单号 + -TC」估；{confirm_link} 不算坏字", m.count === `${want} / 306 chars` && !m.prob && !m.send, JSON.stringify({ m, want }));
    await shot("06-desktop-tracking-broadcast-edit.png");
  }, closeDialog);

  await maybeRun("T5 Review：T05 没链接 ⇒ 黄框原文 + 一行（名字、单号、Not sent: SMS, Email、原因）、只发 1 位、1 SMS and 1 email(s)；check 原样带 {confirm_link}；字数换成 confirm_link_max_chars、不算 T05", async () => {
    await ctl({ bcNoLink: { T05: EXPIRED } });
    const before = (await mockLog()).length;
    await evaluate(`${SEND}.click(); return 1;`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-no-link]')`);
    const ck = (await since(before, (e) => e.path === "/booking-notes/broadcast/check"))[0]?.body;
    const m = await evaluate(`const d = ${dialog}; const r = d.querySelector('[data-no-link="T05"]'); return {
      head: d.textContent.includes('Send this message to 1 guest(s) now?'),
      note: d.querySelector('[data-broadcast-no-link] p').textContent.replace(/More$|Less$/, '').replace(/\\s+/g, ' ').trim(),
      row: r && r.textContent.replace(/\\s+/g, ' ').trim(), bg: r && getComputedStyle(r).backgroundColor,
      counts: /1 SMS and 1 email\\(s\\) will go out/.test(d.textContent), yes: !$btn('Yes, send now', d).disabled,
      count: d.querySelector('[data-sms-count]')?.textContent.trim(), insert: d.querySelectorAll('[data-insert-bar]').length };`);
    const want = smsFor(smsBody, "ZZOne", "x".repeat(50)).length;
    check("T5 check 请求原样带 {confirm_link}（签名接在后面）", ck?.message_body === `${smsBody}\n- NPE` && ck?.email_body === `${emailBody}\n- NPE` && ck?.order_numbers.join() === "T01,T05", JSON.stringify(ck));
    check("T5 Review：T05 没链接 ⇒ 黄框原文 + 一行（名字、单号、Not sent: SMS, Email、原因）、只发 1 位、1 SMS and 1 email(s)；字数换成 confirm_link_max_chars、不算 T05；Review 时不出 Insert 行",
      m.head && m.note === "1 order has no confirmation link for this tour date. They will not get the SMS or the email, because both texts use {confirm_link}. Send them a tour confirmation first, or write to them without {confirm_link}." &&
        m.row.replace(/\s+/g, "") === `ZZFiveT05Notsent:SMS,Email${EXPIRED}`.replace(/\s+/g, "") && m.bg === "rgb(255, 248, 225)" && m.counts && m.yes && m.count === `${want} / 306 chars` && m.insert === 0,
      JSON.stringify({ m, want }));
    await shot("07-desktop-tracking-broadcast-review.png");
  }, closeDialog);

  await maybeRun("T6 发送：结果另起一句「No confirmation link 1 (not sent by SMS or email): T05 ZZ Five.」，不混进 Skipped 那句", async () => {
    await ctl({ w3: { T01: "sent", T05: "sent" } });
    await evaluate(`$btn('Yes, send now', ${dialog}).click(); return 1;`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-outcomes]')`);
    const m = await evaluate(`const d = ${dialog}; return { line: d.querySelector('[data-broadcast-no-link-result]')?.textContent.replace(/\\s+/g, ' ').trim(), skipped: !!d.querySelector('[data-broadcast-skipped]'), stats: d.querySelector('[data-broadcast-outcomes]').textContent.replace(/\\s+/g, ' ').trim(), head: d.textContent.includes('Broadcast sent.') };`);
    check("T6 发送：结果另起一句「No confirmation link 1 (not sent by SMS or email): T05 ZZ Five.」，不混进 Skipped 那句",
      m.line === "No confirmation link 1 (not sent by SMS or email): T05 ZZ Five." && !m.skipped && m.head && m.stats.startsWith("Sent 1"), JSON.stringify(m));
    check("T6 (c3 F2) 结果行：两个渠道都因没链接没发的 T05 算 Skipped 1、不算 Not sent（同 Main manifest）",
      m.stats.replace(/\s+/g, "") === "Sent1Failed0Nocontact0Skipped1", JSON.stringify(m));
    await shot("08-desktop-tracking-broadcast-result.png");
    await closeDialog();
    await ctl({ w3: null });
  }, closeDialog);

  await maybeRun("T7 两位都没链接、两份都用：「Send this message to 0 guest(s) now?」、Yes, send now 灰", async () => {
    await ctl({ bcNoLink: { T01: EXPIRED, T05: EXPIRED } });
    await openAcu();
    await set(SMS_BOX, smsBody);
    await set(EMAIL_BOX, emailBody);
    await evaluate(`${SEND}.click(); return 1;`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-no-link]')`);
    const m = await evaluate(`const d = ${dialog}; return { head: d.textContent.includes('Send this message to 0 guest(s) now?'), yes: $btn('Yes, send now', d).disabled, rows: d.querySelectorAll('[data-no-link]').length };`);
    check("T7 两位都没链接、两份都用：「Send this message to 0 guest(s) now?」、Yes, send now 灰", m.head && m.yes && m.rows === 2, JSON.stringify(m));
    await closeDialog();
  }, closeDialog);

  await maybeRun("T8 只有 Email 用 {confirm_link}：第二句「…email text uses {confirm_link}. They still get the SMS.」，Not sent 只写 Email，两位都照发", async () => {
    await ctl({ bcNoLink: { T05: EXPIRED } });
    await openAcu();
    await set(SMS_BOX, "ZZ Test plain sms");
    await set(EMAIL_BOX, emailBody);
    await evaluate(`${SEND}.click(); return 1;`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-no-link]')`);
    const m = await evaluate(`const d = ${dialog}; return { note: d.querySelector('[data-broadcast-no-link] p').textContent.replace(/More$|Less$/, '').replace(/\\s+/g, ' ').trim(), ch: d.querySelector('[data-no-link="T05"] [data-no-link-channels]').textContent.trim(), head: d.textContent.includes('Send this message to 2 guest(s) now?'), counts: /2 SMS and 1 email\\(s\\) will go out/.test(d.textContent) };`);
    check("T8 只有 Email 用 {confirm_link}：第二句「…email text uses {confirm_link}. They still get the SMS.」，Not sent 只写 Email，两位都照发",
      m.note.includes("They will not get the email, because the email text uses {confirm_link}. They still get the SMS.") && m.ch === "Not sent: Email" && m.head && m.counts, JSON.stringify(m));
    await closeDialog();
    await ctl({ bcNoLink: null });
  }, closeDialog);

  await maybeRun("T11 (c3 N1) T05 没手机号：两份都用 {confirm_link} ⇒ 黄框那行只写 Not sent: Email；只有 SMS 用 ⇒ T05 不列、没有黄框", async () => {
    await ctl({ bcNoLink: { T05: EXPIRED }, bcNoPhone: ["T05"] });
    await open();
    await openAcu();
    await set(SMS_BOX, smsBody);
    await set(EMAIL_BOX, emailBody);
    await evaluate(`${SEND}.click(); return 1;`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-no-link]')`);
    const a = await evaluate(`const d = ${dialog}; return { ch: d.querySelector('[data-no-link="T05"] [data-no-link-channels]')?.textContent.trim(), rows: d.querySelectorAll('[data-no-link]').length };`);
    await evaluate(`$btn('Back', ${dialog}).click(); return 1;`);
    await waitFor(`${SMS_BOX} && !${SMS_BOX}.disabled`);
    await set(EMAIL_BOX, "ZZ Test plain email");
    await evaluate(`${SEND}.click(); return 1;`);
    await waitFor(`$btn('Yes, send now', ${dialog})`);
    await sleep(200);
    const b = await evaluate(`const d = ${dialog}; return { box: !!d.querySelector('[data-broadcast-no-link]'), rows: d.querySelectorAll('[data-no-link]').length };`);
    check("T11 (c3 N1) T05 没手机号：两份都用 {confirm_link} ⇒ 黄框那行只写 Not sent: Email；只有 SMS 用 ⇒ T05 不列、没有黄框",
      a.ch === "Not sent: Email" && a.rows === 1 && !b.box && b.rows === 0, JSON.stringify({ a, b }));
    await closeDialog();
    await ctl({ bcNoLink: null, bcNoPhone: null });
    await open();
  }, async () => { await closeDialog(); await ctl({ bcNoLink: null, bcNoPhone: null }); });

  await maybeRun("T12 (G489) 短信写 {full_name}：红字写后端那句、Send 灰、没有 Replace；只发邮件就不拦", async () => {
    await openAcu();
    await set(SMS_BOX, "ZZ Test {full_name}");
    await set(EMAIL_BOX, "Dear {full_name}");
    await sleep(150);
    const m = await evaluate(`const d = ${dialog}; return { why: d.querySelector('[data-sms-problem]')?.textContent, rep: !!d.querySelector('[data-sms-replace]'), off: ${SEND}.disabled };`);
    await evaluate(`$btn('Email only', ${dialog}).click(); return 1;`);
    await sleep(150);
    const e = await evaluate(`const d = ${dialog}; return { off: ${SEND}.disabled, line: d.textContent.includes('Email supports {full_name}') && !d.textContent.includes('SMS supports') };`);
    check("T12 (G489) 短信写 {full_name}：红字写后端那句、Send 灰、没有 Replace；只发邮件就不拦", m.why === "{full_name} only works in the email text. Use {first_name} in the SMS text." && !m.rep && m.off && !e.off && e.line, JSON.stringify({ m, e }));
  }, closeDialog);

  await maybeRun("T9 How to use（Tour Tracking）：preview 第 7 节原文接在 Broadcast 那几句最后", async () => {
    const ok = await evaluate(`return document.body.textContent.includes('Guests who already got the same text by SMS or email are not sent it again unless you tick Send anyway. Put {confirm_link} in either text to send each guest the link from their tour confirmation. Guests who have no link for this tour date are listed before you send, and the text that uses the link is not sent to them. Ticket orders have no link. For the guest\\'s name, use {first_name} in the SMS text and {full_name} (first and last name) in the Email text.');`);
    check("T9 How to use（Tour Tracking）：preview 第 7 节原文接在 Broadcast 那几句最后", ok);
  });

  await maybeRun("T10 手机 390：Insert 行照旧换行排、黄框一行（More 点开）、整页不左右晃", async () => {
    await phone(true);
    await open();
    await openAcu();
    await set(SMS_BOX, smsBody);
    await set(EMAIL_BOX, emailBody);
    await shot("09-phone-tracking-broadcast-edit.png");
    const a = await evaluate(`const b = ${dialog}.querySelector('[data-insert-bar]').getBoundingClientRect(); return { bars: ${dialog}.querySelectorAll('[data-insert-bar]').length, inside: b.right <= innerWidth + 1 };`);
    await ctl({ bcNoLink: { T05: EXPIRED } });
    await evaluate(`${SEND}.click(); return 1;`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-no-link]')`);
    await sleep(200);
    await evaluate(`${dialog}.querySelector('[data-broadcast-no-link]').scrollIntoView({ block: 'center' }); return 1;`);
    const c = await evaluate(`const one = ${dialog}.querySelector('[data-broadcast-no-link] [data-phone-oneline]'); return { state: one.dataset.phoneOneline, h: one.getBoundingClientRect().height, w: document.documentElement.scrollWidth, iw: innerWidth };`);
    await shot("10-phone-tracking-broadcast-review.png");
    check("T10 手机 390：Insert 行照旧换行排、黄框一行（More 点开）、整页不左右晃", a.bars === 2 && a.inside && c.state === "closed" && c.h < 30 && c.w <= c.iw + 1, JSON.stringify({ a, c }));
    await closeDialog();
    await phone(false);
    await ctl({ bcNoLink: null });
  }, async () => { await closeDialog(); await phone(false); });
}

runChrome(run).catch((e) => { console.error(e); process.exit(2); });
