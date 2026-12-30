# preview：一起发 + Hoover 自动发

只是样稿，不是正式代码，不合 main。12-29 晚已照 Annie 题表答案（第 3–10 题）改，加了红卡按车挡（G498）；第 11 题她选「先等等」，没动手。结尾 2 道新题。

- 线上样稿：https://claude.ai/artifact/Vn6U3TBq3UeTP32qYjntLQ （版本 1798503144-d7bb；12-29 的颜色版和「对齐线上文字 + 7 题」版都还没发上去）
- `mock.js`：每张图的假数据和 HTML；`build.js`：拼成 `page/index.html`；`page/`：成品
- `small-fix/`：「防漏发小改动」的三张样稿（Annie 已说动手，代码在 `task/not-texted-list`）

重跑（先在仓库根目录 `npm ci`，要装有 Chrome）：

```
cd previews/send-all
node shoot.js     # 重拍 page/*.png
node build.js     # 重拼 page/index.html
node look.js      # 看宽 1100 / 390 有没有超出
SMALL=1 OUT=small-fix node shoot.js
```

node_modules 在别的 worktree 时：`REPO=<那个目录> node shoot.js`
