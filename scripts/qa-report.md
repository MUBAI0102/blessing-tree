# QA 报告 · 圣诞树多树版（2026-12-06）

> 交付物：`scripts/qa.mjs`（多树版端到端 QA）+ 本报告。
> 机器可读明细：`.qa/qa-report.json`；自动摘要：`.qa/qa-report.md`；截图：`.qa/qa-*.png`。
> 契约：`docs/MULTI-TREE.md`。

## 结论

**全部通过：214 项断言通过 / 0 项失败 / 0 条控制台 error / 0 个 4xx / 20 张截图。**

本轮在 Lead 的视觉升级（3D 环绕 / 每树主题 / 新揭幕）集成后，用最新代码跑；
临时服务为 8791 端口 + `.qa/qa-data.json`，**不碰 8787 测试数据和 `.data/`**。

- 首次打开点亮页：`scene.reveal.short === true`（短版 3 秒）→ 自动开墙，揭幕约 4.6s；
- 完整版揭幕：`scene.playReveal({duration:9000})` 时 `reveal.short === false`，截到大五角星在树腰螺旋上升的画面；
- 3D 环绕：点亮后 `orbit.enabled=true`，拖动 canvas 后 `yaw` 从 0.15 → 0.93，双击后回到 0；
  打开祝福墙 `orbit.paused=true`，关闭后 `false`；提示「拖动旋转 · 双击回正」可见；
- 每树主题：同 treeId 刷新前后 `theme.id` 与 `variant.shape.tiers/radius` 完全一致；
  本轮树 A = `copper`（tiers 28 / radius 181.38）、树 B = `ice`（tiers 28 / radius 181.32），两棵树不同；
- 3D 下点树上挂饰：用真实 `scene.getSlotPoint(slot)` 的投影坐标点击 → 自动开墙 + 对应卡片 `.is-flash`。

## 覆盖清单（多树 + 本轮视觉升级）

| 要求 | 结果 |
| --- | --- |
| 入口种树 | ✅ `/` 种树表单（标题/副标题/CTA/名字提示，装饰挂饰已渲染）→ 填「小粉」种树 → 分享完成层 |
| 入口「已有树」状态文案 | ✅ 已有树时大标题「我的圣诞树」、副标题「把链接发给朋友，他们在你的树上写祝福。」（无树时仍是「种一棵我的圣诞树」） |
| 分享链接 | ✅ `share-link` 以 `/t/<8 位 base36>` 结尾、只读、复制/打开我的树按钮、复制提示 |
| 同 cid 只能种 1 棵树 | ✅ 再次 `POST /api/tree` → `409 TREE_EXISTS`，带 `error.tree.id` + `sharePath` |
| `GET /api/my` | ✅ 返回刚种的树（`isOwner:true`）；没树时返回 `{tree:null}` |
| 朋友的树页 | ✅ host-bar 隐藏（访客）、标题含「小粉的圣诞树」、CTA「挂一个祝福」、总数 0 |
| 朋友写祝福 | ✅ composer 文案「每棵树，每人只能写 1 个祝福」→ 写成功 → result「第 1 个祝福 / 祝福已封存」 |
| 同 cid 同树第二次写 | ✅ `409 LIMIT_REACHED`，文案「每棵树每人只能写 1 个祝福」 |
| 多树版分享卡 | ✅ result 页「保存我的祝福卡」→ `#share-img` 1080×1440、data URL；canvas 文本钩子确认含树名与「第 1 个祝福 · 已封存」 |
| result「我也种一棵树」 | ✅ 新身份点 CTA → 回入口 → 种「阿橘的圣诞树」；入口出「我的树」卡片 |
| 两棵树隔离 | ✅ 树 A 7 条、树 B 2 条；API 原始 JSON 与 DOM 都互不串数据/文本 |
| 点亮前隐私（API + DOM） | ✅ 原始 JSON 不含他人 `wish/name`、`ornaments` 仅裸字段；树主墙 7 张全锁定、朋友墙仅自己 1 张可读，DOM 无文字泄漏 |
| 树主改名 | ✅ `PATCH /api/tree/:id` 200 → 标题「小粉改名的圣诞树」，页面标题联动；非树主 403/404 |
| **每树主题 + 树形** | ✅ 同 treeId 刷新前后 `theme.id` 与 `variant.shape.tiers/radius` 一致；不同 treeId 不同（本轮 `copper` vs `ice`） |
| 管理页（多树） | ✅ 两棵树 id/标题、点亮前可见全部祝福文字、删除单条（7→6） |
| 管理页删除整棵树 | ✅ `DELETE /api/admin/tree/:id?key=` → 200；随后 `/api/tree/<id>` 404、`health.trees` -1、管理页不再出现 |
| v1 迁移 legacy | ✅ 旧 v1 快照 → `/api/health trees=1/wishes=2`、`/t/legacy` 可访问（标题含「老张」）、2 条锁定不泄漏、管理页可见全文 |
| 80 条祝福挂位分布 | ✅ 固定种子洗牌铺满全树，不堆顶/不贴边；测试树造完即删（health.trees 回到 2） |
| **完整版揭幕（9s）** | ✅ `playReveal({duration:9000})` → `reveal.short=false`；截图拍到「大五角星在树腰螺旋上升」 |
| **首次点亮短版揭幕** | ✅ 首次打开点亮页 `reveal.short=true`，约 4.6s 后自动开墙 |
| **点亮后 3D 环绕** | ✅ `orbit.enabled=true`；提示「拖动旋转 · 双击回正」可见；拖动 canvas 后 `yaw` 变化（0.15→0.93）；双击后 `yaw≈0` |
| **墙/弹层暂停环绕** | ✅ 打开祝福墙 `orbit.paused=true`；关闭后 `orbit.paused=false` 并继续转动 |
| **3D 下点挂饰联动** | ✅ 用真实 `scene.getSlotPoint(slot)` 坐标点 canvas → 开墙 + 对应卡片 `.is-flash`（并暂停环绕） |
| 点亮后各树全量 | ✅ 树 A 6 条 / 树 B 2 条分别全量可读，互不串；`ornaments` 与 `wishes` 一致 |
| 点亮后锁定 | ✅ 写祝福 / 种树 / 改名都 `409 LOCKED` |
| witness 去重 | ✅ 同 cid 连续 witness 返回相同 ordinal |
| `ALLOW_AFTER_LIGHT=1` | ✅ 点亮态写祝福 201（树 A 6→7）；种树仍 `409 LOCKED` |
| 通用 | ✅ 全程 0 error/0 4xx；移动端各页面无横向滚动；20 张截图 |

## 截图索引（`.qa/`，20 张）

| 文件 | 内容 |
| --- | --- |
| `qa-01-landing-mobile.png` | 入口：种一棵我的圣诞树（390×844，含装饰挂饰） |
| `qa-02-landing-desktop.png` | 入口桌面 1280×800 |
| `qa-03-share-done-mobile.png` | 种树成功 + 分享链接层 |
| `qa-04-tree-owner-mobile.png` | 自己树的树页（host-bar / 挂一个祝福 / 倒计时） |
| `qa-05-tree-visitor-mobile.png` | 朋友打开分享链接（访客视角） |
| `qa-06-composer-mobile.png` | 朋友写祝福的 composer（一屏） |
| `qa-07-result-friend-mobile.png` | 朋友挂上祝福的结果页（含「我也种一棵树」） |
| `qa-16-share-card-mobile.png` | 「保存我的祝福卡」弹窗（1080×1440） |
| `qa-08-my-tree-mobile.png` | 入口「我的树」卡片（已有树：我的圣诞树 / 把链接发给朋友） |
| `qa-09-treeB-owner-mobile.png` | 朋友种下的第二棵树（owner 视角） |
| `qa-10-wall-growing-mobile.png` | 点亮前祝福墙（本人可读 / 他人锁定） |
| `qa-17-slot-uniform-mobile.png` | 80 条祝福均匀散布在全树（固定种子洗牌，不堆顶/不贴边） |
| `qa-18-full-reveal-mobile.png` | 完整版揭幕进行中：大五角星螺旋升到树腰/树顶（9s） |
| `qa-11-legacy-mobile.png` | 旧 v1 数据迁移后的 `/t/legacy`（2 条锁定） |
| `qa-12-reveal-mobile.png` | 首次点亮短版揭幕（3s） |
| `qa-13-wall-lit-mobile.png` | 点亮后祝福墙（6 条全量可读） |
| `qa-14-treeB-lit-mobile.png` | 第二棵树点亮后（2 条、与树 A 隔离） |
| `qa-19-treeA-3d-lit-mobile.png` | 树 A 点亮后 3D 环绕（copper 主题，拖动旋转提示） |
| `qa-20-themeB-3d-lit-mobile.png` | 第二套主题的 3D 点亮树（ice 主题，与树 A 不同配色） |
| `qa-15-lit-desktop.png` | 点亮后 3D 环绕（桌面 1280×800） |

## 发现的问题

- 多树 / 3D / 主题 / 新揭幕主流程未发现 P0/P1/P2 问题；控制台无错误、无 404、无横向滚动、无文字泄漏。
- 已知 P3（遗留）：点亮后从树上点挂饰联动到墙时，`.is-flash` 类会被二次 `renderWall()` 清掉，
  墙/滚动/联动本身正常，observer 也能捕获到高亮类；只是肉眼高亮时间很短。与本次视觉升级无关。

## 未覆盖 / 需人工验证的项

1. **真机微信**：3D 环绕在真实手机上的触摸拖动/双击手感、低端机帧率；
2. **减少动态效果**（`prefers-reduced-motion`）：QA 用 no-preference 跑；真机开启「减少动态」时会关闭 3D/揭幕动画，需人工确认；
3. **复制到剪贴板**：只验证按钮与链接文本，未读系统剪贴板；
4. **限流**：每 IP 写 20 次 / 种树 5 次未压测（QA env 临时调高，避免造数被限流）；
5. **Upstash 存储模式** 未跑（沿用后端 selftest 覆盖）；
6. **真实托管**（Fly.io / Render）与国内微信网络可达性无法本地验证；
7. 微信分享缩略图/OG 抓取未验证。

## 复现

```powershell
# 终端 A：常驻无头 Edge（CDP 9223）
$env:CDP_PORT='9223'; node scripts/browser.mjs
# 终端 B：多树 + 3D/主题/揭幕版端到端 QA（约 2–3 分钟）
$env:CDP_PORT='9223'; node scripts/qa.mjs
# 8791 被占用时：$env:QA_PORT='8792'
```

结果：`.qa/qa-report.json`、`.qa/qa-report.md`、`.qa/qa-*.png`。
