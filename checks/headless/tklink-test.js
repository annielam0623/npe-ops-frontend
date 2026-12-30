// 群发 {confirm_link}（Annie 2026-12-23「confirm_link 选A，动手」，preview https://claude.ai/artifact/3EogD6auWQUz6y9VS3GWp8 v3；
// 后端 fd3877f9）：Tickets Tracking › 📣 Broadcast（components/ui/broadcast-dialog.tsx 的深色 tickets 皮）。
// mock = tk-mock（tklink-mock.js 引用它；ctl.bcNoLink / ctl.bcNoPhone）。只连模拟接口，不真发。截图：SHOT_DIR=<目录>。
// 名单（All，4 位）：CHDZZ1 Alpha、CHDZZ2 Bravo、CHDZZ5 Echo 有手机号和邮箱；CHDZZ4 Delta 两样都没有。签名「- NPE Tickets」。
const T = require("./bclink-cdp");
const { APP, check, sleep, ctl, mockLog, since, evaluate, waitFor, goto, helpers, shot, phone, runChrome, maybeRun, LINK } = T;
const { CONTRAST_HELPERS } = require("./contrast-helper");

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const dialog = "document.querySelector('[role=dialog]')";
const SMS_BOX = `${dialog}?.querySelector('textarea[aria-label="SMS text"]')`;
const EMAIL_BOX = `${dialog}?.querySelector('textarea[aria-label="Email text"]')`;
const SEND = `$btn('📣 Send broadcast', ${dialog})`;
const set = (el, v) => evaluate(`$setValue(${el}, ${JSON.stringify(v)}); return 1;`);
const NO_LINK = "No tour confirmation was sent for this day.";
const SIG = "\n- NPE Tickets";
const smsBody = "Choose your lunch: {confirm_link}";
const emailBody = "Choose your lunch on your confirmation page:\n{confirm_link}";
/** 同 lib/sms-limit broadcastSmsText：「Hi 名字, 」+ 正文（签名接在后面）、{confirm_link} 换成链接。 */
const smsFor = (body, first, link) => `Hi ${first}, ${`${body}${SIG}`.replace("{confirm_link}", link)}`;

async function open() {
  await goto(`${APP}/tickets-reminder/tracking?date=${today}`);
  await waitFor("document.querySelector('thead th')", 60000);
  await helpers();
  await evaluate(CONTRAST_HELPERS);
}
async function openAll() {
  await waitFor(`!${dialog}`, 5000);
  await evaluate("$btn('📣 Broadcast').click(); return 1;");
  await waitFor(`${dialog} && ${dialog}.textContent.includes('Step 2')`);
  await evaluate(`const i = [...${dialog}.querySelectorAll('label')].find(l => l.textContent.trim() === 'All')?.querySelector('input'); if (i && !i.checked) i.click(); return 1;`);
  await waitFor(`${SMS_BOX} && ${dialog}.textContent.includes('Will send')`);
}
async function closeDialog() {
  await evaluate(`(${dialog}?.querySelector('button[aria-label="Close"]') || $btn('Done', ${dialog}) || $btn('Cancel', ${dialog}))?.click(); return 1;`);
  await waitFor(`!${dialog}`, 5000);
}
/** 一个元素的字和它实际底色的对比度（contrast-helper 的 $contrastOf，深浅底都算）。 */
const contrast = (sel) => evaluate(`const e = ${sel}; return e ? $contrastOf(e) : null;`);

async function run() {
  await ctl({ bcAlready: [], bcRace: [], bcBusy: false, bcCheckFail: 0, bcNoLink: null, bcNoPhone: null, fail401: false, statusFail: "" });
  await open();

  await maybeRun("K1 深色 Insert 行：SMS / Email 框下各一行「Insert: + first_name（Email 是 full_name，G489）+ tour_date + confirm_link」，深色小键（天蓝字）、字看得清", async () => {
    await openAll();
    const m = await evaluate(`const bars = [...${dialog}.querySelectorAll('[data-insert-bar]')]; const b = bars[0]?.querySelector('[data-insert="{confirm_link}"]'); return {
      n: bars.length, texts: bars.map(x => x.textContent.replace(/\\s+/g, '')), color: b && getComputedStyle(b).color,
      inSms: !!${dialog}.querySelector('[data-broadcast-sms-box] [data-insert-bar]'), inEmail: !!${dialog}.querySelector('[data-broadcast-email-box] [data-insert-bar]') };`);
    const btn = await contrast(`${dialog}.querySelector('[data-insert="{confirm_link}"]')`);
    const label = await contrast(`${dialog}.querySelector('[data-insert-bar] span')`);
    check("K1 深色 Insert 行：SMS / Email 框下各一行「Insert: + first_name（Email 是 full_name，G489）+ tour_date + confirm_link」，深色小键（天蓝字）、键上的字对比度 ≥ 4.5",
      m.n === 2 && m.texts.join() === "Insert:+first_name+tour_date+confirm_link,Insert:+full_name+tour_date+confirm_link" && m.inSms && m.inEmail && btn && !btn.light && btn.ratio >= 4.5,
      JSON.stringify({ m, btn }));
    check("K1b 「Insert:」小字在深色底上对比度 ≥ 4.5", label && label.ratio >= 4.5, JSON.stringify(label));
  }, closeDialog);

  await maybeRun("K2 点 + confirm_link 插在光标处（SMS、Email 各自），光标落在插入的字后面", async () => {
    await set(SMS_BOX, "Pick lunch  please");
    await evaluate(`const t = ${SMS_BOX}; t.focus(); t.setSelectionRange(11, 11); return 1;`);
    await evaluate(`${dialog}.querySelector('[data-broadcast-sms-box] [data-insert="{confirm_link}"]').click(); return 1;`);
    await sleep(150);
    const caret = await evaluate(`return ${SMS_BOX}.selectionStart;`);
    await set(EMAIL_BOX, "Hello ");
    await evaluate(`const t = ${EMAIL_BOX}; t.focus(); t.setSelectionRange(6, 6); return 1;`);
    await evaluate(`${dialog}.querySelector('[data-broadcast-email-box] [data-insert="{confirm_link}"]').click(); return 1;`);
    await sleep(150);
    const m = await evaluate(`return { sms: ${SMS_BOX}.value, email: ${EMAIL_BOX}.value };`);
    check("K2 点 + confirm_link 插在光标处（SMS、Email 各自），光标落在插入的字后面",
      m.sms === "Pick lunch {confirm_link} please" && m.email === "Hello {confirm_link}" && caret === 25, JSON.stringify({ m, caret }));
  }, closeDialog);

  await maybeRun("K3 {confirm_link} 不算坏字（不红、Send 能按）；字数按「前缀 + 单号 + -TC」估、带签名", async () => {
    await set(SMS_BOX, smsBody);
    await set(EMAIL_BOX, emailBody);
    await sleep(200);
    const want = smsFor(smsBody, "ZZ", LINK("CHDZZ1")).length;
    const m = await evaluate(`return { count: ${dialog}.querySelector('[data-sms-count]')?.textContent.trim(), prob: !!${dialog}.querySelector('[data-sms-problem]'), send: ${SEND}.disabled, red: !!${dialog}.querySelector('textarea.outline') };`);
    check("K3 {confirm_link} 不算坏字（不红、Send 能按）；字数按「前缀 + 单号 + -TC」估、带签名", m.count === `${want} / 306 chars` && !m.prob && !m.send && !m.red, JSON.stringify({ m, want }));
    await shot("11-desktop-tickets-broadcast-edit.png");
  }, closeDialog);

  await maybeRun("K4 Review：CHDZZ5 没链接 ⇒ 黄框原文 + 一行（名字、单号、Not sent: SMS, Email、原因）；CHDZZ4 没手机号没邮箱 ⇒ 不列（c3 N1）；字数换成 confirm_link_max_chars；深色下字看得清", async () => {
    await ctl({ bcNoLink: { CHDZZ5: NO_LINK, CHDZZ4: NO_LINK } });
    const before = (await mockLog()).length;
    await evaluate(`${SEND}.click(); return 1;`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-no-link]')`);
    await sleep(150);
    const ck = (await since(before, (e) => e.path === "/booking-notes/broadcast/check"))[0]?.body;
    const m = await evaluate(`const d = ${dialog}; const r = d.querySelector('[data-no-link="CHDZZ5"]'); return {
      note: d.querySelector('[data-broadcast-no-link] p').textContent.replace(/More$|Less$/, '').replace(/\\s+/g, ' ').trim(),
      row: r && r.textContent.replace(/\\s+/g, ' ').trim(), rows: d.querySelectorAll('[data-no-link]').length,
      head: d.textContent.includes('Send this message to 3 guest(s) now?'), yes: !$btn('Yes, send now', d).disabled,
      count: d.querySelector('[data-sms-count]')?.textContent.trim(), insert: d.querySelectorAll('[data-insert-bar]').length };`);
    const want = smsFor(smsBody, "ZZ", "x".repeat(50)).length;
    check("K4 check 请求原样带 {confirm_link}（签名接在后面）、4 个单号", ck?.message_body === `${smsBody}${SIG}` && ck?.email_body === `${emailBody}${SIG}` && (ck?.order_numbers ?? []).slice().sort().join() === "CHDZZ1,CHDZZ2,CHDZZ4,CHDZZ5", JSON.stringify(ck));
    check("K4 Review：黄框原文（两个都不发）+ CHDZZ5 一行（Not sent: SMS, Email、原因）；CHDZZ4 不列；标题 3 guest(s)；字数 = confirm_link_max_chars；Review 时不出 Insert 行",
      m.note === "1 order has no confirmation link for this tour date. They will not get the SMS or the email, because both texts use {confirm_link}. Send them a tour confirmation first, or write to them without {confirm_link}." &&
        m.row?.replace(/\s+/g, "") === `ZZTestEchoCHDZZ5Notsent:SMS,Email${NO_LINK}`.replace(/\s+/g, "") && m.rows === 1 && m.head && m.yes && m.count === `${want} / 306 chars` && m.insert === 0,
      JSON.stringify({ m, want }));
    const k = await evaluate(`const d = ${dialog}; const row = d.querySelector('[data-no-link="CHDZZ5"]'); return {
      note: $contrastOf(d.querySelector('[data-broadcast-no-link] p b')), name: $contrastOf(row.children[0]), order: $contrastOf(row.children[1]),
      ch: $contrastOf(row.querySelector('[data-no-link-channels]')), why: $contrastOf(row.querySelector('[data-no-link-why]')) };`);
    check("K4 深色弹窗里黄框那句、逐单行每格的字对比度都 ≥ 4.5", Object.values(k).every((x) => x.ratio >= 4.5), JSON.stringify(k));
    await shot("12-desktop-tickets-broadcast-review.png");
  }, closeDialog);

  await maybeRun("K5 发送：结果另起一句「No confirmation link 1 (not sent by SMS or email): CHDZZ5 …」；结果行 Skipped 1、不算 Not sent（c3 F2）；字看得清", async () => {
    const before = (await mockLog()).length;
    await evaluate(`$btn('Yes, send now', ${dialog}).click(); return 1;`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-outcomes]')`);
    const sent = (await since(before, (e) => e.path === "/booking-notes/broadcast/send"))[0]?.body;
    const m = await evaluate(`const d = ${dialog}; return { line: d.querySelector('[data-broadcast-no-link-result]')?.textContent.replace(/\\s+/g, ' ').trim(), skipped: !!d.querySelector('[data-broadcast-skipped]'), stats: d.querySelector('[data-broadcast-outcomes]').textContent.replace(/\\s+/g, ' ').trim(), head: d.textContent.includes('Broadcast sent.') };`);
    check("K5 send 请求原样带 {confirm_link}", sent?.message_body === `${smsBody}${SIG}` && sent?.email_body === `${emailBody}${SIG}`, JSON.stringify(sent));
    check("K5 发送：结果另起一句「No confirmation link 1 (not sent by SMS or email): CHDZZ5 ZZ Test Echo.」，不混进 Skipped (already got) 那句",
      /^No confirmation link 1 \(not sent by SMS or email\): CHDZZ5 ZZ Test Echo\.$/.test(m.line ?? "") && !m.skipped && m.head, JSON.stringify(m));
    check("K5 (c3 F2) 结果行：Sent 2 Failed 0 No contact 1 Skipped 1（CHDZZ5 两个渠道都因没链接没发 ⇒ Skipped，不是 Not sent）", m.stats.replace(/\s+/g, "") === "Sent2Failed0Nocontact1Skipped1", JSON.stringify(m));
    const k = await contrast(`${dialog}.querySelector('[data-broadcast-no-link-result]')`);
    check("K5 结果那句在深色底上对比度 ≥ 4.5", k && k.ratio >= 4.5, JSON.stringify(k));
    await shot("13-desktop-tickets-broadcast-result.png");
    await closeDialog();
  }, closeDialog);

  await maybeRun("K6 (c3 N1) CHDZZ5 没手机号、两份都用 {confirm_link} ⇒ 那行只写 Not sent: Email；只有 SMS 用 ⇒ 不列、没有黄框", async () => {
    await ctl({ bcNoLink: { CHDZZ5: NO_LINK }, bcNoPhone: ["CHDZZ5"] });
    await open();
    await openAll();
    await set(SMS_BOX, smsBody);
    await set(EMAIL_BOX, emailBody);
    await evaluate(`${SEND}.click(); return 1;`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-no-link]')`);
    const a = await evaluate(`const d = ${dialog}; return { ch: d.querySelector('[data-no-link="CHDZZ5"] [data-no-link-channels]')?.textContent.trim(), rows: d.querySelectorAll('[data-no-link]').length, note: d.querySelector('[data-broadcast-no-link] p').textContent };`);
    await evaluate(`$btn('Back', ${dialog}).click(); return 1;`);
    await waitFor(`${SMS_BOX} && !${SMS_BOX}.disabled`);
    await set(EMAIL_BOX, "ZZ Test plain email");
    await evaluate(`${SEND}.click(); return 1;`);
    await waitFor(`$btn('Yes, send now', ${dialog})`);
    await sleep(200);
    const b = await evaluate(`const d = ${dialog}; return { box: !!d.querySelector('[data-broadcast-no-link]'), rows: d.querySelectorAll('[data-no-link]').length };`);
    check("K6 (c3 N1) CHDZZ5 没手机号、两份都用 {confirm_link} ⇒ 那行只写 Not sent: Email；只有 SMS 用 ⇒ 不列、没有黄框",
      a.ch === "Not sent: Email" && a.rows === 1 && !b.box && b.rows === 0, JSON.stringify({ a, b }));
    await closeDialog();
    await ctl({ bcNoLink: null, bcNoPhone: null });
  }, async () => { await closeDialog(); await ctl({ bcNoLink: null, bcNoPhone: null }); });

  await maybeRun("K7 How to use（Tickets Tracking）：preview 第 7 节原文（含 Ticket orders have no link.）", async () => {
    const ok = await evaluate(`return document.body.textContent.includes('Put {confirm_link} in either text to send each guest the link from their tour confirmation. Guests who have no link for this tour date are listed before you send, and the text that uses the link is not sent to them. Ticket orders have no link.');`);
    check("K7 How to use（Tickets Tracking）：preview 第 7 节原文（含 Ticket orders have no link.）", ok);
  });

  await maybeRun("K8 手机 390：深色 Insert 行在屏内、黄框一行（More 点开）、整页不左右晃", async () => {
    await phone(true);
    await open();
    await openAll();
    await set(SMS_BOX, smsBody);
    await set(EMAIL_BOX, emailBody);
    await evaluate(`${dialog}.querySelector('[data-broadcast-sms-box]').scrollIntoView({ block: 'center' }); return 1;`);
    await sleep(150);
    await shot("14-phone-tickets-broadcast-edit.png");
    const a = await evaluate(`const bars = [...${dialog}.querySelectorAll('[data-insert-bar]')]; return { bars: bars.length, inside: bars.every(b => b.getBoundingClientRect().right <= innerWidth + 1) };`);
    await ctl({ bcNoLink: { CHDZZ5: NO_LINK } });
    await evaluate(`${SEND}.click(); return 1;`);
    await waitFor(`${dialog}.querySelector('[data-broadcast-no-link]')`);
    await sleep(200);
    await evaluate(`${dialog}.querySelector('[data-broadcast-no-link]').scrollIntoView({ block: 'center' }); return 1;`);
    const c = await evaluate(`const one = ${dialog}.querySelector('[data-broadcast-no-link] [data-phone-oneline]'); return { state: one?.dataset.phoneOneline, h: one?.getBoundingClientRect().height, w: document.documentElement.scrollWidth, iw: innerWidth };`);
    await shot("15-phone-tickets-broadcast-review.png");
    check("K8 手机 390：深色 Insert 行在屏内、黄框一行（More 点开）、整页不左右晃", a.bars === 2 && a.inside && c.state === "closed" && c.h < 30 && c.w <= c.iw + 1, JSON.stringify({ a, c }));
    await closeDialog();
    await phone(false);
    await ctl({ bcNoLink: null });
  }, async () => { await closeDialog(); await phone(false); });
}

runChrome(run).catch((e) => { console.error(e); process.exit(2); });
