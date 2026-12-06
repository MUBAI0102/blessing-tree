# QA 报告 · 把祝福挂上树（2026-12-06）

> 交付物：`scripts/qa.mjs`（端到端 QA）+ 本报告。
> 机器可读明细：`.qa/qa-report.json`；自动摘要：`.qa/qa-report.md`；截图：`.qa/qa-*.png`。

## 结论

**全部通过：228 项断言通过 / 0 项失败 / 0 条控制台 error / 0 个 4xx / 12 张截图。**

本轮更新（2026-12-06）：
1. 规则改为**每个 cid 只能挂 1 个祝福**（预热 15 条改为 15 个不同 cid × 1 条）；
   挂完 1 条后首屏标题变「祝福 / 挂好了」、主 CTA 变「看看这棵树」（只开墙，不再提供挂祝福入口）、
   重复注脚隐藏；同一 cid 第二次 `POST /api/wish` 返回 `409 LIMIT_REACHED`，文案「每位访客最多挂 1 个祝福」。
2. 全站用户文案统一为「祝福」（标题「把祝福挂上树」、默认站点名「平安夜 · 祝福树」），
   同步更新 `qa.mjs` 的期望文案与 README/部署文档；断言逻辑未改。
3. 以上都在 ui-dev（含最后「祝福/挂好了」tweak）/ server-dev 改完后执行最终一轮。

本轮（2026-12-06 10:52 最终重跑，覆盖 ui-dev / server-dev 的最新改动）：

- **每人只能挂 1 个祝福**：composer 配额「每人只能挂 1 个祝福」；挂上后主 CTA「看看这棵树」、
  第二个「看看这棵树」按钮隐藏、注脚隐藏；点主 CTA 只打开祝福墙，不会打开 composer；
  API 二次创建 `409 LIMIT_REACHED` +「每位访客最多挂 1 个祝福」。
- 「已挂 1 条 → 看树」状态截图：首屏标题「祝福 / 挂好了」、CTA「看看这棵树」（`qa-12`）。
- 390×844 composer **一屏**：面板不内部滚动，提交按钮、署名字段、祝福输入框都在首屏视口内；
  预览画布裁圆、移动端压缩生效。
- 点亮前打开祝福墙时**顶栏收起**（`body.is-wall-open .topbar{opacity:0}`），不再与墙头叠字；墙背景不透明。
- 点亮态 hero：主 CTA 变为「看看所有人的祝福」，**不再出现「再挂一个祝福」**，
  第二个「看看这棵树」按钮隐藏；标题「祝福都亮了」，副标题只留「N 个祝福，一起亮着。」，
  统计块与「由谁发起/第 N 个见证」注脚隐藏（不再重复信息）。
- `/admin` 设置发起人名字 → `/api/state.site.hostName/title` 立即变化，页面标题联动，
  **重启服务后不丢**（16 条祝福与名字都持久化在 QA 数据文件里）。
- 揭幕时长改为「导航前注入时间线探针」测量：**4668ms**（初始缩短版 3s 动画 + 见证 + 停留 + 淡出），
  期间无 `document.visibilityState=hidden`（排除无头环境后台节流干扰）。

## 验证方式

`CDP_PORT=9223 node scripts/qa.mjs`：脚本自己起两个阶段的独立服务（端口 8791、`DATA_FILE=.qa/qa-data.json`），
通过公开 API 预热 15 条祝福（**15 个不同 cid × 1 条**），再用常驻无头 Edge（CDP 9223）真实走查；
结束时关闭服务与 target，不碰 `.data/`。

- 阶段 A（点亮前，`growing`）：首屏 390×844 / 1280×800 → composer → 提交（挂上动画）→ result →
  「已挂 1 条 → 看树」+ 二次创建被拦 → 分享卡（1080×1440）→ 点亮前祝福墙 → API 原始 JSON 断言 →
  `/admin` 设置名字 + 标题联动。
- 阶段 B（点亮后，重启服务 + `LIGHT_AT` 过去）：缩短版揭幕 → 自动开墙 → 全量可读 →
  树上挂饰真实 canvas 点击（打开墙 + 卡片高亮）→ 点亮后写祝福 `409 LOCKED` → 桌面端点亮态。

## 覆盖清单（对应任务要求）

| 要求 | 结果 |
| --- | --- |
| 点亮前首屏 390×844 / 1280×800：倒计时、总数、growth、CTA | ✅ 数值与 `/api/state` 一致，倒计时「距点亮 N 天 HH 时 MM 分」 |
| composer：选挂饰 / 选颜色 / 写祝福 / 字数 / 署名 / 提交 | ✅ 5 形状 × 6 颜色、`.is-active`、字数计数器、12 字上限、一屏；配额文案「每人只能挂 1 个祝福」 |
| **每个 cid 只能挂 1 个祝福** | ✅ 挂上 1 条后标题「祝福 / 挂好了」、主 CTA「看看这棵树」、第二个按钮与注脚隐藏；点 CTA 只开墙不打开 composer |
| 第二次创建被拦 | ✅ 同一 cid 第二次 `POST /api/wish` → `409 LIMIT_REACHED`，文案「每位访客最多挂 1 个祝福」 |
| 挂上动画后的 result 页 | ✅ 序号 = 第 16 个、祝福文字、kicker「祝福已封存」 |
| 分享卡 1080×1440、内容含祝福与「第 N 个祝福」 | ✅ `naturalWidth/Height` = 1080/1440，`fillText` 钩子验证含祝福正文、署名、`第 16 个祝福 · 已封存` |
| 点亮前祝福墙：本人可读、他人 `.is-locked`、DOM 不出现他人 wish/name | ✅ 1 张 `.is-mine` + 15 张 `.is-locked`；DOM 全文断言不含 15 条种子 wish/name |
| API 层：点亮前 `ornaments` 不含 `wish/name`（原始 JSON） | ✅ 匿名与带 token 两种请求都断言：字段仅 `id/slot/shape/color/at`，原始 JSON 字符串不含任何他人文字 |
| 点亮后 `wishes` 全量 | ✅ 16 条全量、每条含 wish；匿名请求也能读全 |
| `LIGHT_AT` 过去 + 预热 ~15 条 + 重启 → 缩短版揭幕 → 自动开墙 | ✅ 揭幕 4668ms（< 8s），见证序号「你是第 1 个」，无人工点击自动开墙 |
| 点击树上挂饰联动 | ✅ 用 `getSlotPoint` 复算屏幕坐标 → 真实 `MouseEvent` 点 canvas → 墙自动打开 + `.is-flash` 高亮被 MutationObserver 捕获 |
| 控制台无 error、无 404 | ✅ 全程 0 error / 0 4xx / 0 未捕获异常 |
| 移动端无横向滚动 | ✅ 首屏、composer、result、分享卡弹窗、点亮前后祝福墙、树联动后均 `scrollWidth <= innerWidth` |
| 点亮后写祝福锁定 | ✅ `409 LOCKED`（`ALLOW_AFTER_LIGHT` 默认关闭） |
| 管理页设置名字 → 标题变化、重启不丢 | ✅ 立即生效 + 重启后 `site.hostName/title` 仍正确 |

## 截图索引（`.qa/`）

| 文件 | 内容 |
| --- | --- |
| `qa-01-hero-mobile.png` | 点亮前首屏 390×844（倒计时 / 16 个祝福 / 5% / CTA） |
| `qa-02-hero-desktop.png` | 点亮前首屏 1280×800 |
| `qa-03-composer-mobile.png` | composer 一屏（配额「每人只能挂 1 个祝福」、已选星星+冰蓝、已填祝福与署名） |
| `qa-04-composer-desktop.png` | composer 1280×800 |
| `qa-05-result-mobile.png` | 第 16 个祝福挂上树（result 页） |
| `qa-06-share-card-mobile.png` | 分享卡弹窗（1080×1440，长按保存提示） |
| `qa-07-wall-growing-mobile.png` | 点亮前祝福墙：本人可读 + 他人锁定，顶栏已收起 |
| `qa-08-reveal-mobile.png` | 缩短版揭幕「点亮 / 所有的祝福，一起亮了」 |
| `qa-09-wall-lit-mobile.png` | 点亮后祝福墙全量可读（16 条） |
| `qa-10-tree-click-mobile.png` | 点击树上挂饰后自动打开祝福墙并滚到最后一条卡片（「我的」） |
| `qa-11-lit-desktop.png` | 点亮后桌面 1280×800 |
| `qa-12-title-mobile.png` | `/admin` 设名字后的标题 + 「已挂 1 条 → 祝福/挂好了 + 看看这棵树」状态 |

## 发现的问题（分级）

- **P3（视觉，非阻塞）**：点亮后从树上点挂饰联动到墙时，`.is-flash` 高亮会被 `openWall()` 内部
  `refreshState()` 触发的第二次 `renderWall()` 清掉——墙会正确打开并滚到对应卡片（断言通过、
  MutationObserver 捕获到高亮类），但肉眼高亮时间很短，`qa-10` 截图里看不到金色高亮。
  建议把「待高亮 id」放进 `S`，在 `renderWall` 完成后补一次 `.is-flash`（约 5 行改动，ui-dev 处理）。
- 其余无 P0/P1/P2 问题；本轮未发现控制台错误、404、横向滚动或文字泄露。

## 文案 / 规则残留检查

- **旧规则文案（每人可挂多条）残留：0 处**（README / 部署文档 / `qa.mjs` / 本报告 / `public/` / `lib/` 均已无）。
- `public/` 与 `lib/` 的**用户可见文案**：**0 处旧术语残留**（全站页面、分享卡、管理页、错误提示都已统一为「祝福」）。
- `README.md`、`部署.md`、`scripts/qa.mjs`、`scripts/preview.mjs`、`scripts/seed.mjs`、`server.mjs`、
  `docs/CONTRACT.md`、`deploy/PLATFORMS.md`、本报告：**0 处旧术语残留**（统计口径为源码/文档中的旧词）。
- 仅剩非用户可见的旧词，记录备查（未改，也不影响任何页面）：
  - `public/app.css` / `public/style.css`：CSS 注释里的旧措辞（不渲染给访客；`public/` 由 ui-dev / Lead 维护）。
  - `scripts/selftest.mjs`：后端自测里的测试数据字符串，以及「管理页不应出现旧表头 / 空态不应出现旧措辞」的**负向断言**（故意保留旧词用于断言）。

## 无法自动验证的项（需人工/真机）

1. **真机微信**内打开体验（微信内置浏览器 WebView 差异、iOS/Android 输入框键盘弹起、返回手势）。
2. **微信长按保存分享卡**：只能验证 `<img src="data:image/png">` 1080×1440 与「长按图片保存」提示存在；
   实际长按菜单/相册权限必须真机验证。
3. 真实托管平台（Fly.io / Render）的部署与大陆可达性：本地无法验证平台网络与域名解析。
4. 微信分享卡片缩略图/标题（`og:*` 由微信抓取，受缓存与域名影响）。

## 复现

```powershell
# 终端 A：常驻无头 Edge（CDP 9223）
$env:CDP_PORT='9223'; node scripts/browser.mjs
# 终端 B：端到端 QA（约 2 分钟）
$env:CDP_PORT='9223'; node scripts/qa.mjs
```

结果：`.qa/qa-report.json`、`.qa/qa-report.md`、`.qa/qa-*.png`。
