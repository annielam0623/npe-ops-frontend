# 司机页搬到 ops：旧功能对照表

- 新页已写好（task/field-driver，12-31），只接了模拟数据，等 85 的接口。做法是原样搬（主窗口 12-31 转达），不用 11-23 的改版第 13 版。
- 依据：后端 `origin/main` 1d59a3a1 的 `app/templates/field/driver_home.html`、`_guide_list.html`、`_lunch_editor.html`、`_commission_keys.html`、`_driver_print_key.html`、`app/routers/field.py`。
- 「共用」= 导游页也有同一套，等 cc 的组件，不另写。「司机」= 只有司机页有。
- 「新页」✓ = 照旧页做好、用模拟数据查过（checks/headless/fd-test.js 80 条 + 新旧逐像素对比）。
- 跟旧页不同的：存好后原地更新、不整页刷新；名单读不到时写红字 + Try again；存好但没刷新时顶上写一条；预览里 Pick another driver 改成看得清的颜色加下划线；打印定稿窄屏能滚到整张纸；一段名单、签到时间或预览的 Messages 读不出来时写明没读到（旧页写成还没上传、Not checked in，或空着）；My availability 链接改到 /field/availability。
- 选餐（Crew lunch）没做，等 Annie 答题。

## 1. 页面外框

| #   | 旧功能                                                                                                                  | 归谁                   | 新页                                                   |
| --- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------ |
| 1   | 顶栏：NPE、角色字、Sign out。当天只当 Relay 助理的人写 Relay assistant，其余写 Driver                                   | 共用（角色字司机）     | ✓                                                      |
| 2   | 问候「Good morning, 名字」和日期（洛杉矶时间）                                                                          | 司机（导游页是 Hello） | ✓                                                      |
| 3   | My availability 链接：只有司兼导出，纯司机不出；点了要用自己的账号登录                                                  | 共用                   | ✓ 去 /field/availability；旧 /my-availability 网址不动 |
| 4   | 不是今天时一行「This is your plan for …」；不能标 relay 时加「You can mark guests on the day.」                         | 司机                   | ✓                                                      |
| 5   | Routes / Messages 两个标签；Messages 上红色数字 = 有没读短信的客人数，0 不显示；这一天全是有单独导游的车就不出 Messages | 司机                   | ✓                                                      |
| 6   | 哪一天：不带日期是今天；链接里的日期只认今天、明天、测试日，其他退回今天                                                | 共用                   | ✓ 日期原样交后端判                                     |
| 7   | 司机页开关关着时出一页英文说明，不出名单                                                                                | 共用                   | ✓                                                      |
| 8   | 没排班：Nothing scheduled today + If that looks wrong, call dispatch.                                                   | 司机                   | ✓                                                      |
| 9   | 最下面 How to use（收起）                                                                                               | 司机（文字不同）       | ✓ 逐字从旧模板取，30 条                                |
| 10  | Other vehicles 列表：车号、司机、view、几站                                                                             | 司机                   | ✓                                                      |

## 2. 每一段共有的

| #   | 旧功能                                                                                       | 归谁 | 新页                 |
| --- | -------------------------------------------------------------------------------------------- | ---- | -------------------- |
| 11  | 一天多段时逐段直接展开。多于一段、没选团、或没有摘要卡时，顶上出一行：类型、团名、时间、车号 | 司机 | ✓                    |
| 12  | 没选团写 Tour not set，不猜团名                                                              | 司机 | ✓                    |
| 13  | Relay 助理一行（crew_line），没有助理不出                                                    | 司机 | ✓                    |
| 14  | 排班备注 note 不显示（库里写明不发给任何人），新接口也不要给                                 | 司机 | ✓ 字段提案里写了不给 |
| 15  | 没有名单的段：编号站点清单（酒店 + 上车点），没有就写 No stops assigned to this run yet.     | 司机 | ✓                    |
| 16  | 名单还没传：Guest list not uploaded yet. …                                                   | 共用 | ✓                    |
| 17  | 黄字提示：团还没分车；有几张单没上车，Call dispatch                                          | 共用 | ✓                    |

## 3. Morning Relay 段

| #   | 旧功能                                                                                   | 归谁 | 新页             |
| --- | ---------------------------------------------------------------------------------------- | ---- | ---------------- |
| 18  | 摘要卡：人数、站数、时间段、车号，下面 Picked up x/y · n no show，点键后马上跟着变       | 司机 | ✓                |
| 19  | 按接客站点分块，深绿 / 蓝底交替；块头有时间、酒店、上车点、人数、N bookings              | 司机 | ✓                |
| 20  | 客人行：名字、人数、「订单号 - 团简称 - 车号 - 字母」（后端拼好的 order_line，照样显示） | 司机 | ✓                |
| 21  | 右边 Checked in + 时间，没签到写 Not checked in                                          | 司机 | ✓                |
| 22  | 键：Call、WhatsApp、Text、Picked up、No show；再点一次取消                               | 司机 | ✓                |
| 23  | 底部大巴色条：自己车上的客人去哪几辆大巴，带人数；空一行，再列这一轮其他大巴，不带人数   | 司机 | ✓                |
| 24  | Farm out 单独一栏：说明字、时间、名字、人数、酒店、团、单号；没有电话，没有键            | 司机 | ✓ 接口也不给电话 |
| 25  | 没客人：No guests for this vehicle yet.                                                  | 司机 | ✓                |

## 4. Bus tour 段，有单独导游（只看数字）

| #   | 旧功能                                                                                                                                           | 归谁 | 新页 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ---- |
| 26  | 卡片：整车人数、车号、团名、Guide 名字                                                                                                           | 司机 | ✓    |
| 27  | 四格：Already on board from your relay（有才出）、Board at Treasure Island、From other relay cars / Brought to TI by relay、No show (from guide) | 司机 | ✓    |
| 28  | 一行说明：名单在导游那里，由导游联系客人                                                                                                         | 司机 | ✓    |
| 29  | Shuttle 接客块：时间、酒店、人数；没有客人名单                                                                                                   | 司机 | ✓    |

## 5. Bus tour 段，普通司机的名单

| #   | 旧功能                                                                                           | 归谁            | 新页           |
| --- | ------------------------------------------------------------------------------------------------ | --------------- | -------------- |
| 30  | 摘要卡：人数、站数、车号、团名、午餐格子（Lunch total + 各口味）；不写时间段                     | 司机            | ✓              |
| 31  | 进度行 Boarded x / y · n no show                                                                 | 司机            | ✓              |
| 32  | 红条：N guests were not picked up at their hotel                                                 | 司机            | ✓              |
| 33  | 分块：Vegas 上车的按 Bus Manifest 的节、块里按 last name；不在 Vegas 上车的和 shuttle 按时间地点 | 司机            | ✓ 分法由后端算 |
| 34  | 客人行：名字、人数、单号、团简称、酒店（按节的块才写）、票种、餐                                 | 司机            | ✓              |
| 35  | 客人行红字 Not picked up at hotel                                                                | 共用            | ✓              |
| 36  | 键：Call、WhatsApp、Text、Boarded、No show；再点一次取消                                         | 司机（多 Text） | ✓              |

## 6. 司兼导段（照导游页那份）

| #   | 旧功能                                                                                                          | 归谁             | 新页                                            |
| --- | --------------------------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------- |
| 37  | 卡片只写 N pax；带 shuttle 或被派了 relay 才写站数和时间段                                                      | 共用             | ✓                                               |
| 38  | 名单分块和客人第一行同导游页，司机页多一项票种明细                                                              | 共用（票种司机） | ✓ 共用组件加了可选的票种（cc 改的，导游页不变） |
| 39  | Content Studio 按团关掉的项：名字、单号、票种、餐。名字关了用单号当标题，两个都关写 Guest；餐关了 Change 键还在 | 共用             | ✓                                               |
| 40  | 餐数和人数对不上：卡上红字一行，客人行标红并写原因                                                              | 共用             | ✓                                               |
| 41  | 餐馆名、地址（点开地图）；什么联系方式都没有时写 ask the office                                                 | 共用             | ✓                                               |
| 42  | All guests boarded：有 No show 时字变成 Rest of guests boarded；先弹确认框写人数；只标还没标的；都标完就灰      | 共用             | ✓                                               |
| 43  | 午餐一排键，顺序 Confirm lunch、Send message、Call、Add receipt；没排餐馆只出第一和最后一个；没人带餐不出       | 共用             | ✓                                               |
| 44  | Confirm 后的状态：Confirmed by …、No show changed after confirm、N receipts                                     | 共用             | ✓                                               |
| 45  | Send message：先看内容和收件人，再按 Send；成功变 Sent，数变了变 Send update；一个渠道失败时红字留着、不刷新    | 共用             | ✓ 共用组件；渠道失败的写法由 fg 套查            |
| 46  | Add receipt：JPG / PNG / WebP，最大 10 MB，一次一张                                                             | 共用             | ✓ 共用组件；上传和 10 MB 由 fg 套查             |
| 47  | ✎ Change 改餐：− / + 计数、Total x / y；对不上先提醒一次，按 Save anyway 才存；Changed + 谁几点改的             | 共用             | ✓                                               |
| 48  | 自费键（Helicopter 等）：人数 1–999 + 确认号，Save / Delete / Cancel；删除前确认；已 Paid 的灰掉                | 共用             | ✓ 共用组件；存和删由 fg 套查                    |

## 7. Messages（只有司机页有）

| #   | 旧功能                                                                                       | 归谁 | 新页                           |
| --- | -------------------------------------------------------------------------------------------- | ---- | ------------------------------ |
| 49  | 没读的客人短信，白底显示在客人行里；Text 键上红点                                            | 司机 | ✓                              |
| 50  | 收件箱：只有自己车上的客人，新的在上；名字、时间、地点、最后一句；底色跟 Routes 上那一块相同 | 司机 | ✓                              |
| 51  | 对话：客人白底，自己蓝底，办公室灰底带名字；via web、not delivered 标记；顶上返回和 Call     | 司机 | ✓                              |
| 52  | 点开就算已读，红点、行内短信、标签数字一起变                                                 | 司机 | ✓                              |
| 53  | 快捷回复：只能点，不能打字，点一下就真发；文字里的换行照样分行；只能当天发，其他日子写明原因 | 司机 | ✓ 连点只发一次                 |
| 54  | 带地图链接的回复，拿不到车的位置时写 Sent without bus map: bus location not available.       | 司机 | ✓                              |
| 55  | Messages 读取出错时当作没有消息，Routes 照常打开                                             | 司机 | ✓ 单独读，晚到或失败都不挡名单 |

## 8. 号码、日子、预览、打印

| #   | 旧功能                                                                                                                                         | 归谁     | 新页                                                                                |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------- |
| 56  | Call：可信美国号能拨；可信国际号灰掉，只亮 WhatsApp；不可信的号灰掉，没有 WhatsApp。判断全在后端                                               | 共用     | ✓                                                                                   |
| 57  | 明天的链接：当天的键照画、灰着，写 Opens on …；Call、WhatsApp、Text 能用                                                                       | 共用     | ✓                                                                                   |
| 58  | relay 标记的日子由后端判（当天，测试日例外）；团车 Boarded 只有当天                                                                            | 司机     | ✓ 后端判                                                                            |
| 59  | 往返的返程行不重复算人（用 seat_pax）                                                                                                          | 共用     | ✓                                                                                   |
| 60  | 带餐客人的 No show 改变餐数时，页面重新取数                                                                                                    | 共用     | ✓ 原地重读，不整页刷新                                                              |
| 61  | Driver preview：有 dispatch.view 的人（含 partner）只读看某位司机。先选人，日期不限，键全灰，Messages 能看不能发、不算已读；看今天时颜色照真的 | 共用框架 | ✓ /field/preview/driver                                                             |
| 62  | Print version 键：office 按过 Send to driver 才出；打开存好的 Bus Manifest 定稿，只能看；预览里灰着；不是自己的车不给看                        | 司机     | ✓ /field/driver/print；窄屏整张纸都滚得到（旧页左边 366px 看不到）                  |
| 63  | 页面不缓存（no-store），返回时不会看到旧短信                                                                                                   | 共用     | ✓ 每次现读；后端每个回应都带 no-store                                               |
| 64  | 一部分数据读不出来时，其余照常显示，不整页报错                                                                                                 | 共用     | ✓ 名单、签到、Messages 各自失败各写各的（load_failed、checkins_failed），别的段照常 |

## 用到的接口

**已有、照用：** `POST /driver/api/boarding`、`/boarding/all`、`/relay-status`、`/lunch`、`/lunch/confirm`、`/lunch/receipt`、`/commission`、`/commission/delete`、`/restaurant/send`、`/messages/read`、`/messages/send`；`GET /driver/api/restaurant/preview`、`/messages/inbox`、`/messages/thread`、`/driver/print`、`/driver/preview/api/messages/thread`。

**需要后端：** `GET /driver/api/day`（G480-85 接着导游页那个做），旧页由模板直接拿的都要给全：

- 页面：角色字、名字、日期、is_today、can_mark_relay、opens_note、show_availability、show_messages、未读总数。
- 每段：标题、没选团、助理行、站点、四种段的数据（relay、有单独导游、普通司机、司兼导）、Farm out、两组大巴色条、有没有打印定稿、餐馆和发送状态、午餐确认状态、自费键、被关掉的项。
- 每位客人：能拨的 Call 号码、WhatsApp 链接、seat_pax、餐数和对错、签到时间、order_line、没读的短信。
- 快捷回复的文字、其他车的列表。
- 不给 note，也不给 Farm out 客人的电话。
- 预览同样的数据，按 hr_id 和日期取，权限 dispatch.view。

## 搬的时候要小心的

1. Text 里的快捷回复、Send message 点了真发。检查只用模拟接口，或 Annie 本人的 ZZ Test。
2. 签到、Picked up、Boarded、No show 会进 Live drivers、Dashboard 和 No show 登记。只调现有接口，不另写一套判断。
3. 自费键的 Save 旧页是绿色，改餐和 Send 是蓝色。原样搬就照旧色。
4. 凌晨在车上用：页面先出 Routes，Messages 晚到或失败都不能挡住名单。
5. ops 的 Dispatch 有一处直接链到 `/driver/preview`（`components/dispatch/dispatch-view.tsx`），切换时要一起改。
6. 旧页没有自动刷新，新的客人短信要重新打开页面或点 Messages 才看得到。原样搬就不加。
