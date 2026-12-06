# QA 报告 · 圣诞树多树版 · 粒子树（2026-12-06）

> 交付物：`scripts/qa.mjs`（端到端 QA）+ 本报告。
> 机器可读明细：`.qa/qa-report.json`；自动摘要：`.qa/qa-report.md`；截图：`.qa/qa-*.png`。
> 契约：`docs/MULTI-TREE.md`。

## 结论

**全部通过：214 项断言通过 / 0 项失败 / 0 条控制台 error / 0 个 4xx / 20 张截图。**

本轮在 tree.js 换粒子实现（`public/js/tree.js` + `public/js/tree-visual.js`，软件光栅约 30fps，接口未变）
之后全量重跑；临时服务 8791 端口 + `.qa/qa-data.json`，**不碰 8787 测试数据和 `.data/`**。

- 粒子视觉：极光夜空 / 雪山 / 冰湖倒影 / 粒子锥树 / 金尘上升 / 雪花飘落，点亮后星芒 + 烟花；
- 主题稳定性：本轮树 A = `violet`（tiers 25 / radius 172），树 B = `ocean`（tiers 24 / radius 174）；
  同 treeId 刷新前后 `theme.id`、`variant.shape.tiers/radius` 一致，不同 treeId 不同；
- 3D 环绕：`orbit.enabled=true`，提示可见，拖动 yaw 0.373 → 1.184，双击回 0；开墙 `paused=true`、关墙恢复；
- 揭幕：完整版 `playReveal({duration:9000})` → `reveal.short=false`（大星沿星轨升顶）；
  首次打开点亮页 `reveal.short=true`（3s 短版，约 4.67s 后自动开墙）；
- 3D 下 `getSlotPoint` 点挂饰 → 开墙 + 卡片 `.is-flash` 正常；
- 多树裂变 / 两树隔离 / 点亮前隐私（API 原始 JSON + DOM）/ 分享卡 1080×1440 / 删树 / legacy 迁移 /
  `ALLOW_AFTER_LIGHT=1` / 80 条祝福均匀分布全部仍绿。
- 30fps 软件光栅下截图/等待**无需特殊放宽**，本轮 20 张截图一次通过、无超时。

## 覆盖清单（多树 + 粒子视觉）

| 要求 | 结果 |
| --- | --- |
| 入口种树 | ✅ 粒子树 + 极光/雪山/冰湖背景，种树表单/CTA/名字提示 → 分享完成层 |
| 入口「已有树」状态文案 | ✅ 已有树时大标题「我的圣诞树」、副标题「把链接发给朋友，他们在你的树上写祝福。」 |
| 分享链接 | ✅ `share-link` 以 `/t/<8 位 base36>` 结尾、只读、复制/打开我的树按钮 |
| 同 cid 只能种 1 棵树 | ✅ 再次 `POST /api/tree` → `409 TREE_EXISTS`（带 `error.tree` + `sharePath`） |
| `GET /api/my` | ✅ 返回刚种的树（isOwner）；没树时 `{tree:null}` |
| 朋友的树页（粒子版） | ✅ host-bar 隐藏、标题含「小粉的圣诞树」、CTA「挂一个祝福」、倒计时/总数正常 |
| 朋友写祝福 | ✅ composer 配额「每棵树，每人只能写 1 个祝福」→ 写成功 → result「第 1 个祝福」 |
| 同 cid 同树第二次写 | ✅ `409 LIMIT_REACHED`「每棵树每人只能写 1 个祝福」 |
| 多树版分享卡 | ✅ 1080×1440、data URL，canvas 文本含树名与「第 1 个祝福 · 已封存」 |
| result「我也种一棵树」 | ✅ 新身份点 CTA → 回入口 → 种「阿橘的圣诞树」→ 入口「我的树」卡片 |
| 两棵树隔离 | ✅ 树 A 6 条（删 1 条后）、树 B 2 条；API 原始 JSON 与 DOM 互不串 |
| 点亮前隐私（API + DOM） | ✅ 原始 JSON 不含他人 `wish/name`、ornaments 仅裸字段；树主墙全锁定、朋友墙仅自己可读 |
| 树主改名 | ✅ `PATCH /api/tree/:id` → 标题「小粉改名的圣诞树」联动；非树主 403/404 |
| **每树主题 + 树形（粒子）** | ✅ 同 treeId 刷新一致；不同 treeId 不同（`violet` vs `ocean`） |
| 管理页（多树） | ✅ 列出两棵树、点亮前全部祝福文字、删除单条（7→6） |
| 管理页删除整棵树 | ✅ `DELETE /api/admin/tree/:id?key=` → 200；`/api/tree/<id>` 404、`health.trees` -1 |
| v1 迁移 legacy | ✅ 旧快照 → `/t/legacy`（标题含「老张」）、2 条点亮前锁定不泄漏、管理页可读 |
| 80 条祝福挂位分布 | ✅ 固定种子洗牌均匀铺满全树，测试树造完即删 |
| **完整版揭幕（9s，粒子版）** | ✅ `reveal.short=false`；截图拍到大星沿星轨升到树腰/树顶、粒子树由暗转亮的过程 |
| **首次点亮短版揭幕** | ✅ 首次打开 `reveal.short=true`（3s），约 4.67s 后自动开墙 |
| **点亮后 3D 环绕** | ✅ `orbit.enabled=true`、提示「拖动旋转 · 双击回正」可见；拖动 yaw 变化、双击回 0 |
| **墙/弹层暂停环绕** | ✅ 开墙 `orbit.paused=true`，关墙 `false` 并继续旋转 |
| **3D 下点挂饰联动** | ✅ `scene.getSlotPoint(slot)` 投影坐标点 canvas → 开墙 + 对应卡片 `.is-flash` |
| 点亮后各树全量 | ✅ 树 A 6 条 / 树 B 2 条分别全量、互不串 |
| 点亮后锁定 / witness 去重 | ✅ 写祝福/种树/改名 `409 LOCKED`；同 cid witness 序号不变 |
| `ALLOW_AFTER_LIGHT=1` | ✅ 点亮态写祝福 201；种树仍 `409 LOCKED` |
| 通用 | ✅ 全程 0 error/0 4xx；移动端无横向滚动；粒子 30fps 下截图无超时 |

## 截图索引（`.qa/`，20 张，全部粒子版重新生成）

| 文件 | 内容 |
| --- | --- |
| `qa-01-landing-mobile.png` | 入口：粒子树 + 极光雪山冰湖 + 种树表单（390×844） |
| `qa-02-landing-desktop.png` | 入口桌面 1280×800 |
| `qa-03-share-done-mobile.png` | 种树成功 + 分享链接层 |
| `qa-04-tree-owner-mobile.png` | 自己树的树页（host-bar / 挂一个祝福 / 倒计时） |
| `qa-05-tree-visitor-mobile.png` | 朋友打开分享链接（访客视角，粒子树） |
| `qa-06-composer-mobile.png` | 朋友写祝福的 composer（一屏） |
| `qa-07-result-friend-mobile.png` | 朋友挂上祝福的结果页（含「我也种一棵树」） |
| `qa-16-share-card-mobile.png` | 「保存我的祝福卡」弹窗（1080×1440） |
| `qa-08-my-tree-mobile.png` | 入口「我的树」卡片（我的圣诞树 / 把链接发给朋友） |
| `qa-09-treeB-owner-mobile.png` | 朋友种下的第二棵树（owner 视角） |
| `qa-10-wall-growing-mobile.png` | 点亮前祝福墙（本人可读 / 他人锁定） |
| `qa-17-slot-uniform-mobile.png` | 80 条祝福均匀散布在全树 |
| `qa-18-full-reveal-mobile.png` | 完整版揭幕进行中：大星沿星轨升向树顶（9s，粒子版） |
| `qa-11-legacy-mobile.png` | 旧 v1 数据迁移后的 `/t/legacy` |
| `qa-12-reveal-mobile.png` | 首次点亮短版揭幕（3s） |
| `qa-13-wall-lit-mobile.png` | 点亮后祝福墙（全量可读） |
| `qa-14-treeB-lit-mobile.png` | 第二棵树点亮后（数据隔离） |
| `qa-19-treeA-3d-lit-mobile.png` | 树 A 点亮 3D 环绕（violet 主题粒子树） |
| `qa-20-themeB-3d-lit-mobile.png` | 第二套主题 3D 点亮树（ocean 主题，与树 A 明显不同） |
| `qa-15-lit-desktop.png` | 点亮后 3D 环绕（桌面 1280×800） |

## 发现的问题

- 主流程未发现 P0/P1/P2 问题；0 console error / 0 4xx / 无横向滚动 / 无文字泄漏。
- 粒子版为**软件光栅约 30fps**：无头浏览器截图正常，但低端真机可能更吃力（未测）。
- 已知 P3（遗留）：点亮后点树挂饰联动时 `.is-flash` 可能被二次 renderWall 清掉，肉眼高亮很短；
  墙/滚动/联动断言均正常，与粒子改版无关。

## 未覆盖 / 需人工验证的项

1. **真机微信**：粒子树在低端手机的帧率/发热、触摸拖动 3D 的手感、双击回正；
2. **减少动态效果**（`prefers-reduced-motion`）：QA 用 no-preference 跑，真机开启后按设计关闭 3D/揭幕；
3. 复制到系统剪贴板（只验证按钮与链接文本）；
4. 限流压测（QA env 临时调高避免造数被限流）；
5. **Upstash 存储模式** 未跑（沿用后端 selftest）；
6. 真实托管（Fly.io / Render）与国内微信网络可达性、微信 OG 抓取未验证。

## 复现

```powershell
# 终端 A：常驻无头 Edge（CDP 9223）
$env:CDP_PORT='9223'; node scripts/browser.mjs
# 终端 B：粒子版 + 多树端到端 QA
$env:CDP_PORT='9223'; node scripts/qa.mjs
# 8791 被占用时：$env:QA_PORT='8792'
```

结果：`.qa/qa-report.json`、`.qa/qa-report.md`、`.qa/qa-*.png`。
