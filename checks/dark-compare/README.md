# 深色新样子：改前 / 改后对比脚本

只连本机模拟接口（checks/headless 的 *-mock.js），不碰真实后端。

## 准备
1. 「改后」= 这个目录所在的工作目录。「改前」= 另一个 worktree，放在 main（甲类已上线的版本，279a20b1 或更新）：
   `git worktree add --detach ../dark-old origin/main`，进去 `npm ci`。
2. 两边都 `npm ci`；`checks/headless` 里也要装依赖（puppeteer-core）。
3. `export OLD_DIR=<改前 worktree 的绝对路径，用 C:/… 写法>`；Chrome 不在默认位置时再设 `CHROME`。

跑的时候 next dev 会改 tsconfig.json，跑完 `git checkout -- tsconfig.json`（两边都要）。
同时最多 3 条线（第一个参数 0 / 1 / 2），三条线用不同的编译目录和端口。不同脚本不要同时跑，编译目录是共用的。

## 脚本
| 命令 | 做什么 |
| --- | --- |
| `node cmp.js <0-2> [名字,…]` | 每页改前 / 改后逐像素比 + 截图到 `out/cmp/`；不写名字 = 跑这条线的 1/3。名字见 pages.json |
| `node bw-batch2.js <0-2> <名字,…>` | 乙类：逐元素比边框粗细（真 2 倍缩放） |
| `node dlg-batch2.js <0-2> <名字,…>` | 乙类：每个键点一遍，弹窗改前 / 改后比样式和对比度，截图到 `out/dlg2/` |
| `node bw.js`、`node dlg.js` | 甲类同样的两项 |
| `node guides-dlg.js` | 7 Days › Guides（G484）：排导游表、月汇总、弹框 Close / Back / Undo，改前 / 改后逐元素比 + 截图到 `out/guides/`（电脑 + 手机） |
| `node af.js` | HR › Schedule 的 Auto-fill 三步，截图到 `out/af/` |
| `node pair.js out/cmp forecast-pc,forecast-ph` | 改前 + 改后拼成一张，存到 `out/send/` |
| `bash suites-line.sh <工作目录> <1-3> <.next-checks / .next-sch / .next> 套名…` | 跑检查套的一条线 |

乙类名字（bw-batch2 / dlg-batch2）：forecast daily-report morning-tracking confirm-period forms quotation pt-detail pt-library workspace workspace-id mailbox notif nav dispatch dispatch-manifest content

## 乙类进度（2026-12-28 收工时）

规则：次要键 = 紫边发光（DEEP_PILL）；翻页 ‹ › 这类小键 = 中性（DEEP_PILL_NEUTRAL）；带颜色字的小框发光（tag-glow）；
尺寸、边框粗细、提交键、白底键、选中 / 筛选键都不动。页面靠 app 里的 page.tsx 包一层 `DeepPanel` 生效。

- 代码写完的 13 页：7 Days Forecast、Morning Pickup Tracking、几周确认页、Quotation 列表 / 单张报价 / Library、My Workspace 列表 / 单张、
  Public Mailboxes、Notifications、Navigation、Dispatch、单团 Bus Manifest。加上 Content Studio 首页的小标签 = 14 页。
- 刚打开看不出变化的 2 页：Daily Operation Report（只有 Show more、弹窗里的 Cancel 会变）、Forms（没有次要键）。
- 另外改了：Staff Schedule 的 This week / Next week 紫边、‹ › 中性；HR › Schedule 的 Auto-fill 弹窗。
- 深色的 Add shift 弹窗（components/schedule/add-shift-dialog.tsx）没改：现在的页面上打不开它，HR 总览点空格弹的是另一个窗。

已做的检查：全站 63 页改前 / 改后像素对比（丙类和合作方页没有变化）；16 页边框粗细逐元素比，电脑和手机都是 0 变化；tsc、eslint 0 错。

还没做：
1. `dlg-batch2.js` 弹窗检查（只跑了 Quotation）。
2. 拼图：cmp.js 跑 16 页 + schedule → pair.js；Auto-fill 用 af.js。Navigation 要 Super Admin 才有内容，cmp.js 里那张是没权限的提示，
   用 bw-batch2 / dlg-batch2 的 nav（dr 模拟、superadmin）拍。Staff Schedule 满表用 night 套的 SHOT_DIR。
3. 全部检查套 + build；night-test 加乙类的检查。
4. 图给主窗口 → Annie 看过、同意了才合 main。

要请 Annie 看的：几周确认页的班次小块现在是实心底色，没有跟着改成透明（别的排班格子 12-26 已改透明）。
