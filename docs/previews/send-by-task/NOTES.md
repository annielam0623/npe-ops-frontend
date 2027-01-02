# Send 页「Sent automatically」：写正式代码时要一起改的

样稿 `index.html` + `page.js`，数据是假的。正式代码排在 bc 的 Hoover 提示上线、Annie 说「动手」之后：两边都要改 `components/dispatch/relay-panel.tsx`。

## 要一起改的地方

1. **Dashboard 的 Notice 链接**。后端 `app/services/hoover_notice.py` 的 `link_for` 现在给 `/dispatch?date=…&tab=send`，只到 Send 页最上面。要直接跳到最下面那一行并点开。由前端判断还是后端加参数，未定。改链接时注意：`hoover_auto_send.py` 和 `hoover_notice.py` 用这个链接的开头找旧的 Notice，开头不能变。
2. **两处说明写着 Tour bus pick up**：`components/auto-send/hoover.tsx:126`、`components/pickup-locations/pickup-locations-view.tsx:866`。`relay-panel.tsx` 里的 How to use 和 HooverPointer 也要改。
3. **设置里只开了客人、司机、导游其中一部分**：那一行要带 `(guests only)` 之类。bc 的 `components/dispatch/hoover-auto.ts` 已有这个写法，照用。
4. **车的叫法**照 `hoover-auto.ts` 的 `busName`：有字母写 Bus A，没字母写车号。样稿统一写车号。
5. **日期**：看的是今天只写 `at 8:30 AM`，不是今天写 `on Sat, Jan 2 at 8:30 AM`（`autoWhen`）。
6. 自动发送关着时 Hoover Dam 回到 Step 3，按团手动发。

## 提前发过的，到点会不会再收（读后端 main 8960d148 得出，没有实际发过）

- 客人：短信、邮件有一个发出去过就跳过；两个都没成的 8:30 才再试。`app/routers/relay_pull.py` send_round，`app/services/relay_pull.py` sent_info。
- 司机、导游：当天只有 Hoover 这一个团的车时，普通那份和 Hoover 那份互相算数；还有别的车才分开算。`app/services/hoover_auto_send.py` _people，`app/services/notice_marks.py`。
- 后端 _people 里还有一段：链接 12 小时会在第一站前过期的，再发一条。这条不是 Annie 定的，08 在问她要不要删。页面不写，等她定。

## 顶上的红框

只列要动手修的：发不了的人、没排齐、没存、到点没发出去。还没轮到发的写一行不标红的总数。总数只算要手动发的司机、导游，不算自动发的团。这改了原来「没按到的团一直留在红框」的作用，是我们加的，等 Annie 定。
