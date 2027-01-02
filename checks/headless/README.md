# headless 检查（模拟接口 + headless Chrome）

每个页面一套：`<套名>-mock.js` 是模拟后端（端口 8799），`<套名>-test.js` 用 Chrome DevTools 协议驱动
headless Chrome 打开 `http://localhost:3198` 上的页面逐项检查。**只连本机的模拟接口，不连真实后端。**

## 跑法

```
cd checks/headless
npm install          # 只有 users 套要 puppeteer-core，第一次装一次
node run-all.js              # 全部（约 10 分钟）
node run-all.js tt da        # 只跑几套
node run-all.js --keep-dev   # 跑完不关 next dev
```

- 3198 上没有 `next dev` 时会自己起一个（`API_PROXY_TARGET` 指向模拟接口），跑完关掉。
- 每套的逐项结果写在 `logs/<套名>.log`，最后打印汇总表。
- **没跑到底算 FAIL**：每套结尾要打一行总结（`12/12 passed`，或 `ALL PASS` / `3 FAILED`），没有这一行（例如 Chrome 中途被关）
  `run-all.js` 就补一条 FAIL，并以非 0 退出。新写的套也要打这一行。直接 `node <套名>-test.js` 没有这层，要自己看有没有总结行。
- 需要本机装 Chrome：`C:/Program Files/Google/Chrome/Application/chrome.exe`。
- 端口默认 app 3198 / mock 8799 / Chrome 调试 9333。几个窗口同时跑时用环境变量错开，不要再复制脚本改端口：

  | 变量 | 默认 | 作用 |
  | --- | --- | --- |
  | `APP_PORT` | 3198 | 只给 `run-all.js`：next dev 的端口（没有就在这个端口自己起一个） |
  | `MOCK_PORT` | 8799 | 模拟接口端口（各套 mock 监听、test 连） |
  | `APP_URL` / `MOCK_URL` | `http://localhost:3198` / `http://localhost:8799` | 单独跑某套时 test 用的地址；`run-all.js` 会按上面两个自动设好 |
  | `CDP_PORT` | 9333（fod 9334） | 用固定调试端口的那些套的 Chrome 端口 |
  | `SUITE_TIMEOUT_S` | 480 | 只给 `run-all.js`：每套最长跑多少秒（da 接近 8 分钟，单独跑时可以设 720） |
  | `CHROME_PROFILE_DIR` | 本目录下 `chrome-profile` | Chrome 用户目录（绝对路径）。**同一个 worktree 同时跑两套时必须设，而且要在本目录外面**、每次运行各用一个：`run-all.js` 收尾会关掉用户目录在本目录里的 Chrome |

  例：`MOCK_PORT=8899 APP_PORT=3298 CDP_PORT=9433 node run-all.js tp users teams`（Git Bash 写法）。
  `teams` 套的 Chrome 每次用临时目录、端口由 Chrome 自己挑；`tp` / `users` 用 puppeteer，也不占固定调试端口。
- `run-all.js` 收尾时只关**本目录**（本 worktree）起的 headless Chrome，不会关别的窗口正在跑的检查。
- **`html-cache-check.js` 不进 `run-all.js`**：页面的缓存头（`next.config.ts` 的 `headers()`，返回 / 前进不许用硬盘里的旧页面）
  要对着生产 build 查，dev 的缓存头不一样。跑法写在文件开头（先 `NEXT_DIST_DIR=.next-build` build，再跑脚本；
  脚本自己起 next start、模拟后端、Chrome，跑完都关掉）。改了 `next.config.ts` 的 headers / rewrites 要跑一次。

- **`drop-helper.js`（上传框拖文件进来）**：不是一套，是各套共用的小工具（Annie 2026-12-21「上传拖放按钮照旧整行能拖」）。
  在页面里造 `DataTransfer` + `DragEvent` 模拟从桌面拖文件：`dropChecks()` 一次查拖到上面整行虚线高亮、类型不对的红字、
  单文件框拖两个的「Drop one file at a time.」、放下后进同一流程、框外放下被拦；`dropJs()` 只放下一个文件（代替 `DOM.setFileInputFiles`）。
  用到的套：wl、dor、man、mt、tour、tsend、hr、veh、pl、restaurant、fo-settings、sheet、pt、tb、bugt。

## 各套对应的页面

| 套 | 页面 |
| --- | --- |
| blog | /broadcasting-log |
| bugt | /bug-reports（G408 Trello：列表、第三天标红、新建、详情、评论、手机） |
| bugs、bugs401 | /bug-reports/history（ClickUp 旧单只读）；bugs401 也看 /bug-reports 未登录跳转 |
| catchup | /send-log、/order-log 日期范围、门票列设置 |
| cs | /settings/content-studio |
| sd | G430 Special days（mock 自己起 cs-mock / man-mock 当上游，ctl.upstream 切）：Content Studio › Special days（Days 列表 / Show the last 12 months、Pick days / From – to、62 天红字、内置类别锁 Tour、Lunch offered 至少一样、先选后存、蓝 Save / 绿 Saved / 400 原话红字、冲突黄框、改 Status 走 PUT、重复提醒、离开要问；Categories 内置只改名、停用、+ Add category 暂存）、Main manifest 黄框按标签分 + 冲突行淡红红字、partner 不标、手机 390 |
| wl | Content Studio › White Label（后端正式形状，mock 校验原话照抄后端，自己起 cs-mock 当上游）：只 Super Admin、不挂 SOON、存前前端拦（太长 / < > " / 邮箱，原话同后端）、label 重名 409、合作方切换、Partner label、每格 Use NPE（灰只读 = NPE 值 / 取消勾必填）、Logo 类型 / 1 MB 红字、Use NPE 改回删 logo、agent 已被别家用灰掉、NPE 红框 Global 两个 Reply-To、先选后存、依次 PUT/POST → agents → logo、蓝 Save / 绿 Saved / 400 和 409 逐条红字、切合作方 / 回模块网格要问、Action Log 读自己的接口、404 照样画出 Save 不能点、手机 390 |
| guides | /forecast › Guides（G484；guides-mock = fc-mock 打开导游接口，数据在 guides-data.js，「今天」定在 2026-12-28）：排导游表行颜色 / 停开 / OFF / Not matched、CCL 日和过去日子只读、选 OFF 先问、先选后存、整单拒绝（全成全不成 + 红框）、离开拦截、存完回 Bus Tour 重拉、月汇总、只能看、partner 和旧后端 404 没有标签、500 Retry、手机不横晃。Team 页的 Guide 账号在 tp 套 |
| gl | White Label 合作方 /partner/morning-tracking（后端 c9 形状；Team 接口转给 tp-mock wl=1）：White Label 账号落地 / 只有这页 / 别的页送回、外框只有 Morning Pickup + White Label 标签、在这页不请求员工接口、列同员工页（Tour 在 Name 后，无 Driver mark / 司机电话 / 金额，Email 在 Phone 后）、只读只有 View N、Bus # 走同站 live-map、Notes 只读弹窗 + 404 红字、日期范围 / 空状态 / 400 原话、开关关 / 没绑公司 / 员工 / CCL 原话、手机 390；Super Admin ?operator_id= 黄字预览；Team：三类账号（White Label 只 Super Admin）、Partner company 下拉必选、建号后绑公司失败红字、Edit 绑公司、Change… 改成 White Label |
| dr | dashboard 改版阶段一：侧栏（收起 / 平铺 / 拖拽 / 钉住）、My shortcuts、Messages 每窗两张、Forms、占位页、Settings → Navigation |
| dbsec | Dashboard 排班分两组（G411，mock 用 tasks-mock 的 ctl.sections）：整周两张表自己组在上 + Your team、Today's team 两段、Admin 组班次名、Open schedule 带 section、空组不出 / 只剩一组不出组名、没发布那句、开关不分组、旧后端同以前、手机 |
| dor | Daily Operation Report：Dashboard 块、Log an incident 弹窗（三类必填、Accident 日期 / Unknown）、/daily-report 页、visible_to_me=false / 404 不渲染 |
| dorlunch | Daily Operation Report › Lunch（G477 v1.3）：Lunch 汇总表（按日期 × 团、每车一行、Not confirmed 灰字、Unresolved 用后端 counts、Show more）、展开 Guest meals（+ Staff meals / Should be on receipt、红格照后端 mismatch）、Staff meals 下拉 / Remove / + Add staff meal（灰绿）、Confirm 只发 {name, role, meal}（去掉 hr_id）、400 detail 原样红字、离页拦截、手机版不横晃 |
| da | /dispatch（`DA_ONLY=hooverCrew` 单跑 G491 Hoover Dam 发送块；含 Morning Relay、离开提醒、Step 2 的 Import history 入口） |
| hr | /settings/hr |
| commission | /settings/hr › Guide & Driver Commission + 销售报表 Add-ons；⑥ = G480 Papillon 单子自动对比（#n 对 docs/previews/g480-papillon/checks.md，数据在 commission-papillon-data.js；只跑这部分：ONLY=papillon） |
| wr | /settings/hr › Working Record（Relay 粉 / 开团蓝 / 助理粉边框、合计 relay only、Role 和 Tour 筛选、Clear、没有结果、Export 仍全部人、个人月历不筛、手机 390；wr-mock 在 MOCK_PORT+1 上带起 hr-mock） |
| imp | /dispatch/imports |
| man | /manifests（新方案：两个标签、胶囊、字段弹窗、Cfm #） |
| mclink、bclink | 群发 {confirm_link}（Annie 2026-12-23「confirm_link 选A，动手」；mclink = Main manifest › Send message，mock = man-mock；bclink = Tour Tracking › Broadcast，mock = tt-mock；ctl.bcNoLink / ctl.bcLongest，共用 bclink-cdp.js）：Insert 行插在光标处、{confirm_link} 不算坏字 / 拼错照红、字数按真实链接（编辑估 / check 的 sms_longest、confirm_link_max_chars）、Review 黄框三种第二句 + 逐单表 / 行（Not sent、Why 原文）、标题单数、全没链接 0 / Yes 灰、结果 Skipped 格 + 「No confirmation link N」一句 + Skipped: no confirmation link 灰字、How to use 原文、手机 390；SHOT_DIR=目录 时截图；单元检查 confirm-link-unit.mjs |
| tklink | 群发 {confirm_link} 的 Tickets Tracking 深色 Broadcast（mock = tk-mock；ctl.bcNoLink / ctl.bcNoPhone，共用 bclink-cdp.js）：深色 Insert 行（字对比度 ≥ 4.5）、插在光标处、{confirm_link} 不算坏字、字数估算 / confirm_link_max_chars、Review 黄框 + 逐单行（深色下字看得清）、没手机号 / 邮箱的渠道不列（c3 N1）、结果「No confirmation link」一句 + 结果行 Skipped（c3 F2）、How to use、手机 390；mclink 另有 c3 F1（Review 超字数 Yes 灰 + 超字数那段）/ N3（sms_longest 0 不判超字数），bclink 另有 F2 / N1 |
| mf | /dispatch/manifest、Tour manifests 面板 |
| mt | /morning-pickup/send、/morning-pickup/tracking、dashboard 链接 |
| g422 | G422 公共邮箱 + G425 电话 AI 留言（mock = mt-mock + g422-data.js，ctl.g422）：Multi Orders 公共邮箱卡（对上 / 对不上、一封一张卡、Subject、名字电话）、搜索挑单、Phone AI message + Morning、Not a guest — dismiss、?multi_orders= 高亮、How to use 两句、普通卡 / 旧后端不变、手机；Settings › Public Mailboxes 三块一个 Save |
| flt | G474 Filter rules（Settings › Public Mailboxes 第 4 块；mock = mt-mock + g422-data.js 的 ctl.filter）：表 / Any sender·Any text、Add / Edit Done / × Undo（灰绿、只改页面）、校验红字（样稿 + 后端原文）、Save → Checking… → 预检弹框（N>0 红键 + 每条规则封数 + 5 封例子；N=0 蓝 Save）、Cancel 不存、删信出错弹框不关、400 关弹框红字、预检失败红字、结果绿字 + skipped、delete_note_ids、How to use 原文、Action Log、404 退回 Ignored senders、手机 390、staff 403 |
| ns | /settings/notifications（统一自动通知开关页：总状态条、打开前确认、周三确认时间、Auto Send 仅 Super Admin、未接线 / 未知项） |
| night | 全深色 ?theme=night（mock 把 dr / man / sch / sc / dbsec / g422 的模拟当上游，ctl.upstream 切）：次要键紫边、彩色小框发光且线条粗细不变、红气泡、Messages 灰数、白底弹窗按钮；两种主题的班次卡 / Off / Holiday / Leave 没有底色、停用 / 时间不对 / 申请黄卡底色保留；Dashboard 排班表和 How to use 同宽；手机 390；深色乙类 16 页：紫边次要键平时发光、day / night 一样，拿掉 data-deep 前后每个元素边框粗细逐个一样（电脑 + 手机，真 2 倍缩放；乙类的模拟用到时才起）；Staff Schedule This week / Next week 紫边、‹ › 中性；SHOT_DIR=目录 时截图 |
| nav | 侧栏 |
| bell | 顶栏铃铛（Annie 2027-01-01；mock 自己答提醒 / 交接 / G528 轻接口，其余转 mt / tt / tk）：5 页的位置、数字 = 点开的条数、点开才拉 view=bell、键同 Dashboard、没有「新单还没发」、回复写一半先问、和 Dashboard 的 Notice 一起动、404 不出、partner / White Label / 没权限 / 开关关着没有、手机 390 / 320、键盘开着；SHOT_DIR=目录 时截图 |
| urgent | 急事弹窗（G528，Annie 2027-01-01；mock = bell-mock 的 ctl.urgent）：一件 / 三件的字和键、点外面 / Esc / Enter 不关、0.6 秒内点了不算、只看 popup、接手 / 别人接手 / 过 10 分钟再弹、Remind me 和 Open 后剩下的 10 分钟、打字不抢光标、确认框关了再弹、两个标签页只一个拉一个响、404 不出、partner 不弹、手机 390 / 320 |
| olog | /order-log |
| ops | /ops-summary |
| orders | /orders、/orders/[订单号] |
| pl | /settings/pickup-locations |
| products | /settings/products |
| perm | 全部按照勾选（置顶 10c）：9 个 Settings 页整页按勾（开关开 / 关、没勾 / 勾了、admin 没勾、Super Admin）；另有单元检查 by-tick-unit.mjs |
| rp | /dispatch/relay-preview（Relay preview：两轮各一张、灰抬头、按酒店分组、不写司机 / 车号、色条带人数、Need a look 单列、只读只 GET、打印两页、手机、空 / 403 / 500 / 401） |
| qr | /settings/quick-replies（G98 司机快捷回复：增 / 改 / 开关 / ↑↓ 排序 / 页内确认删除 / 前端先挡 / 400 原话 / 403 / Action Log） |
| qs | /settings/quick-stats（G373 Quick Stats：空 / 查询中 / 有结果 / 超 5,000 行 / 被拒 / 出错 / 400 / 404 / 503、存卡片、卡片 Run / 改名 / 删前确认、History 所有人带 By、Excel 地址和文件名、admin / staff 403 无入口、401、手机） |
| pt | G83 Private Tour 报价：/quotation 列表（Guests / 方案编号、revised as、旧后端没两字段照常）、/quotation/private-tour/{id} 编辑页（6 块、先填后存只发改了的块、方案 / 天 / 照片 4–5 张拆大小图 / 过夜城市筛酒店 / 最多 2 家 / 描述块 / inclusions、价格表空格红框挡 Generate、整数分、Preview 先存再出 + 400 原文、Generate 出号只读、Revise、离开要问）、素材库（6 标签、只发改了的字段、停用 = 取消 Active 再 Save、当场加城市、照片类型 / 大小按 max_bytes、Linked product、Default texts、没 rates_edit 只读）、My Workspace private_tour 任务页入口、手机 390、401 |
| ptt | /settings/products 的 Tour type 列（单个 / 批量 / Action Log） |
| addprod | /settings/products 的「+ Add product」面板（Rezdy 产品提前建档；rezdy-catalog 接口在 products-mock 里） |
| sales | /sales-report |
| sheet、sheetcmp | /dispatch/work-sheet、/dispatch/guide-sheet（sheetcmp 对比旧页面版式） |
| tab | iPad 平板 5 处改进（Annie 2026-12-22；tab-mock 按 `/__tab {upstream}` 转给 mt / tt / mf / rl / dor / da 几套现成模拟，在 MOCK_PORT+21…+26 上起；CDP 小工具 tab-cdp.js）：认平板（触屏 + 宽 ≥ 640 + 高 ≥ 600，810×1080 / 1080×810 是、电脑 1600 / 760、手机 390、横拿手机 844×390 不是）；① Morning / ② Tour 平板默认列顺序、只存本机平板键不写账号、冻结 Order # + 名字、Driver 那句折行、一屏看到 Pickup / WhatsApp；③ Bus Manifest 确认框 4 格不撑表（改前后量数）；④ Relay list 竖屏缩到屏宽、自动压 / 换页线 / 打印页数同电脑；⑤ Take action / undo / Chat 40px、勾选框 22px（含 Dispatch）、↑↓ 44px、看不见的 44px 点击区（Bus # / 筛选 / ‹ › / Today / Refresh / shortcut × 只上下 / Details）；电脑、手机上这些都不出 |
| tb | /task-board |
| teams | /settings/teams、/promotion-stats |
| tk | /tickets-reminder/tracking（及发送页基本流程） |
| tour | /tour-confirmation/send |
| tsend | /tickets-reminder/send（防重发、比对 / Apply） |
| tt | /tour-confirmation/tracking |
| leave | G282 休假：/schedule?tab=leave（员工申请 / 撤回、批复人批准 / 驳回、409 别人先批、手机版）、/settings/team（成员弹窗 Manager、Reporting lines + Team leads）；leave-mock 自己起 sch-mock / tp-mock 当上游 |
| users | /settings/users |
| veh | /settings/vehicles |

改了页面行为（PROGRESS.md 里写成「与旧页面的差异」的那种）以后，对应的检查也要跟着改。
