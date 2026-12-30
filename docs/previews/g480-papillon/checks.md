# G480 Papillon 检查用例清单（已写进 commission-test.js 的 papillon()，检查名前的 #n 就是这里的编号）

数据：`checks/headless/commission-papillon-data.js`（全是编的）。先跑原有的 commission 套，全过再加下面这些。

**对比表**
1. 6 张订单同号、共 18 人 ⇒ 6 行都 ✓ Matched；Supplier paid 只有一格 `$1,080.00` + `for 6 orders`，rowspan = 6。
2. 同号的行不挨着时排到一起；别的行顺序不变。
3. Pax differs：两行都写 `Guides: 3 pax · Supplier: 5 pax` 和差 2 个；`$300.00 for 2 orders`。
4. Check conf. # 写出单子上的号；Check date 写出单子上的日期；Check pax、No conf. #、Not on supplier sheet 各一行，Supplier paid 照样稿。
4b. check_item（papItem）⇒ `Check product` + `This conf. # is on the Papillon statement.`，Supplier paid 写 —；团标题 `1 check product`。
4c. 单子没有一行认出 Papillon add-on ⇒ 没有对比、没有 Not logged 行，文件旁照后端 notice；选好 add-on 存了以后才对。
5. 不认识的结果（papUnknown）⇒ `Can't show this result. Reload the page.` 灰字，不是 Not on supplier sheet。
6. Not logged by guide 行带金额；+ Add as missed sale 带进 conf #（= Order）、日期、人数、add-on，只收起这一行。
7. 团标题每种结果的数都在，加起来等于行数。
8. 按人筛选后只剩一部分同号的行：金额格不错位，张数仍是全部订单。
9. Differences only：只藏 Matched，金额格跟着变。
10. 改一行、删一行、新加一行时，金额格不错位。
11. supplier-check 500 ⇒ 红字 + Retry，不写 No supplier file yet；Retry 后恢复。
12. 没有带 (Papillon) 的 add-on ⇒ 顶部红条，照后端原句。

**上传和读表**
13. 上传中 ⇒ 写 Uploading and reading…，上传键不能点；201 ⇒ 行数、人数、金额出来，对比重拉。
14. 201 + read_status error（读失败、读太久）⇒ 红字照 read_error；Read again ⇒ POST read，成功后变绿。
15. 断线 / 502–504、524 / 90 秒没回音 ⇒ 重拉列表：有 ⇒ Saved. Not read yet. + Read again；没有 ⇒ not uploaded。只重拉，不自动重传。
16. 同一周重传同一文件 409 ⇒ 红字原句，不多出一个文件。上传中换周 ⇒ 结果不写到别的周上。
17. edited = true ⇒ 没有 Read again。readable = false（Excel / CSV）⇒ 灰字 Saved. Only Papillon PDFs and photos can be read for now.，没有 Read again；waiting + readable ⇒ Saved. Not read yet. + Read again；正在读时再按 ⇒ 409 红字原句，状态不变成读失败。

**读出的行**
18. 点行数打开；看不清的格子标黄；Open the original 新标签打开。
18b. Add-on 下拉只有在用、产品名带 (Papillon) 的；amount 发字符串 "120.00"，格式不对页面先挡。
19. 改号、日期、人数、add-on、金额 ⇒ 淡黄，写没存几处；Save 只发改过或点了 Correct as read 的字段。
20. Correct as read ⇒ 5 个可改字段带原值发出去，黄色去掉。
20b. 「N to check」和 Correct as read 只看后端的 `to_check`，不看 unsure / problems：同一行出现两次、只差 sheet_product ⇒ 有 Correct as read，按了 Save 后清掉；发票合计对不上 ⇒ 也算要核对，Correct as read 带 amount 发回后那句消失。
20c. 5 个字段里有空的（没读出来、没认出 add-on）⇒ Correct as read 不能按，要先填；填好才发，不发 null。
21. Save 成功 ⇒ 绿 Saved，对比重拉（B0R61KTD 改成 BOR6IKTD 后变 Matched）。
22. 400 ⇒ 那一行红字原句，改动留着；409 ⇒ 红字原句 + Reload。
23. 有没存的改动时关弹窗、换周、换页签先问。

**Add-ons**
24. 409 + confirm "papillon" ⇒ 先问；Cancel 不存；确认后带 confirm_papillon: true 重发。别的 409 照旧显示原句。

**权限、手机**
25. 只有 Enter 权限的员工：看得到 Supplier paid，能改行；没有佣金金额列。
26. 旧后端（没有 confs、notice、totals）⇒ 页面不报错。
27. 手机 390：同号的卡挨着，金额在第一张；弹窗不横晃；整页不横晃。
28. 颜色：蓝只有 Save / Upload，灰绿只有 Add。
