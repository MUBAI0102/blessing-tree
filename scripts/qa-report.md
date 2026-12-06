# QA 报告 · 圣诞树多树版 · Three.js 场景（2026-12-06）

> 交付物：`scripts/qa.mjs`（端到端 QA）+ 本报告。
> 机器可读明细：`.qa/qa-report.json`；自动摘要：`.qa/qa-report.md`；截图：`.qa/qa-*.png`。
> 契约：`docs/MULTI-TREE.md`。
> 树场景改编自 [xmtree.gift4ui.com](https://xmtree.gift4ui.com) 的公开前端源码，仅作本项目视觉复用。

## 结论

**全部通过：218 项断言通过 / 0 项失败 / 0 条控制台 error / 0 个 4xx / 20 张截图。**

本轮在 tree.js 换成**参考站 Three.js 场景复用**（WebGL + bloom，`public/js/tree.js` + `public/js/tree-scene.js`，
Three.js 本地化在 `public/vendor/three/`，无 importmap/外链）之后全量重跑；随后又复跑了
「点亮态挂饰加大加亮」「Great Vibes 手写体 Merry Christmas」两版（214 → 215 → 218 项，
新增 3 条 greeting 断言）。临时服务 8791 端口 + `.qa/qa-data.json`，**不碰 8787 测试数据和 `.data/`**。

- 视觉：极光夜空 / 雪山 / 冰湖倒影 / 约 25k 粒子锥树 / bloom 辉光 / 雪花 / 金尘 / 烟花；
  点亮前是同一棵粒子树的压暗版（挂饰最亮）；**点亮后挂饰加大加亮，6 / 30 / 80 条都能清楚看到**。
- **点亮后手写体**：`.tree-greeting` 覆盖层 canvas（Great Vibes，SIL OFL 本地内嵌 `public/fonts/`）——
  暗态/揭幕中 `opacity=0`，点亮后淡入到 1（本轮断言值 0.62 仍在淡入中，截图已清晰可见），
  打开祝福墙立即隐藏为 0，关墙后恢复 >0.5。
- 主题稳定：本轮树 A = `ember`（tiers 11 / radius 0.882），树 B = `ember`（tiers 13 / radius 0.999，
  同主题不同树形）；同 treeId 刷新前后 `theme.id`、`variant.shape.tiers/radius` 一致，不同 treeId 不同。
- 3D 环绕：`orbit.enabled=true`、提示可见；拖动 yaw 0.354 → 1.166，双击回 0；开墙 `paused=true`、关墙恢复。
- 揭幕：完整版 `playReveal({duration:9000})` → `reveal.short=false`（qa-18 拍到大星沿螺旋飞向树顶）；
  首次打开点亮页 `reveal.short=true`（3s 短版，约 4.70s 后自动开墙）。
- 3D 下 `getSlotPoint` 点挂饰 → 开墙 + 卡片 `.is-flash`；多树裂变/隔离/隐私/分享卡/删树/legacy/
  ALLOW_AFTER_LIGHT/80 条均匀分布全部仍绿。

## 覆盖清单（多树 + Three.js 场景）

| 要求 | 结果 |
| --- | --- |
| 入口种树 | ✅ Three.js 极光/雪山/冰湖 + 粒子树压暗态，种树表单/CTA/名字提示 → 分享完成层 |
| 入口「已有树」状态文案 | ✅ 已有树时大标题「我的圣诞树」、副标题「把链接发给朋友，他们在你的树上写祝福。」 |
| 分享链接 | ✅ `share-link` 以 `/t/<8 位 base36>` 结尾、只读、复制/打开我的树按钮 |
| 同 cid 只能种 1 棵树 | ✅ 再次 `POST /api/tree` → `409 TREE_EXISTS`（带 `error.tree` + `sharePath`） |
| `GET /api/my` | ✅ 返回刚种的树（isOwner）；没树时 `{tree:null}` |
| 朋友的树页 | ✅ host-bar 隐藏、标题含「小粉的圣诞树」、CTA「挂一个祝福」、倒计时/总数正常 |
| 朋友写祝福 | ✅ composer 配额「每棵树，每人只能写 1 个祝福」→ 写成功 → result「第 1 个祝福」 |
| 同 cid 同树第二次写 | ✅ `409 LIMIT_REACHED`「每棵树每人只能写 1 个祝福」 |
| 多树版分享卡 | ✅ 1080×1440、data URL，canvas 文本含树名与「第 1 个祝福 · 已封存」 |
| result「我也种一棵树」 | ✅ 新身份点 CTA → 回入口 → 种「阿橘的圣诞树」→ 入口「我的树」卡片 |
| 两棵树隔离 | ✅ 树 A 6 条（删 1 条后）、树 B 2 条；API 原始 JSON 与 DOM 互不串 |
| 点亮前隐私（API + DOM） | ✅ 原始 JSON 不含他人 `wish/name`、ornaments 仅裸字段；树主墙全锁定、朋友墙仅自己可读 |
| 树主改名 | ✅ `PATCH /api/tree/:id` → 标题「小粉改名的圣诞树」联动；非树主 403/404 |
| **每树主题 + 树形（Three.js）** | ✅ 同 treeId 刷新一致、不同 treeId 不同（`ember` vs `ember`，tiers 11 vs 13、radius 0.882 vs 0.999） |
| **点亮态挂饰可见性** | ✅ 挂饰加大加亮后，6 条祝福的 3D 点亮树（qa-19）上金铃/红球/拐杖糖等清晰可辨；暗态样式未变 |
| **Merry Christmas 手写体** | ✅ 点亮态 `.tree-greeting` canvas 存在且 `scene._greet.opacity>0.5`（0.62 淡入中）；暗态/揭幕中 `opacity=0`；开墙后 `opacity=0`、关墙恢复 `>0.5`；字体 Great Vibes SIL OFL 本地内嵌 |
| 管理页（多树） | ✅ 列出两棵树、点亮前全部祝福文字、删除单条（7→6） |
| 管理页删除整棵树 | ✅ `DELETE /api/admin/tree/:id?key=` → 200；`/api/tree/<id>` 404、`health.trees` -1 |
| v1 迁移 legacy | ✅ 旧快照 → `/t/legacy`（标题含「老张」）、2 条点亮前锁定不泄漏、管理页可读 |
| 80 条祝福挂位分布 | ✅ 固定种子洗牌均匀铺满全树，测试树造完即删 |
| **完整版揭幕（9s，Three.js）** | ✅ `reveal.short=false`；qa-18 拍到大星沿螺旋飞到树顶、树由暗转亮的过程 |
| **首次点亮短版揭幕** | ✅ 首次打开 `reveal.short=true`（3s），约 4.70s 后自动开墙 |
| **点亮后 3D 环绕** | ✅ `orbit.enabled=true`、提示「拖动旋转 · 双击回正」可见；拖动 yaw 变化、双击回 0 |
| **墙/弹层暂停环绕** | ✅ 开墙 `orbit.paused=true`，关墙 `false` 并继续旋转 |
| **3D 下点挂饰联动** | ✅ `scene.getSlotPoint(slot)` 投影坐标点 canvas → 开墙 + 对应卡片 `.is-flash` |
| 点亮后各树全量 | ✅ 树 A 6 条 / 树 B 2 条分别全量、互不串 |
| 点亮后锁定 / witness 去重 | ✅ 写祝福/种树/改名 `409 LOCKED`；同 cid witness 序号不变 |
| `ALLOW_AFTER_LIGHT=1` | ✅ 点亮态写祝福 201；种树仍 `409 LOCKED` |
| 通用 | ✅ 全程 0 error/0 4xx；移动端无横向滚动；SwiftShader 下 20 张截图一次通过 |

## 截图索引（`.qa/`，20 张，全部 Three.js 版重新生成）

| 文件 | 内容 |
| --- | --- |
| `qa-01-landing-mobile.png` | 入口：极光/雪山/冰湖 + 粒子树压暗态 + 种树表单（390×844） |
| `qa-02-landing-desktop.png` | 入口桌面 1280×800 |
| `qa-03-share-done-mobile.png` | 种树成功 + 分享链接层 |
| `qa-04-tree-owner-mobile.png` | 自己树的树页（host-bar / 挂一个祝福 / 倒计时） |
| `qa-05-tree-visitor-mobile.png` | 朋友打开分享链接（访客视角） |
| `qa-06-composer-mobile.png` | 朋友写祝福的 composer（一屏） |
| `qa-07-result-friend-mobile.png` | 朋友挂上祝福的结果页（含「我也种一棵树」） |
| `qa-16-share-card-mobile.png` | 「保存我的祝福卡」弹窗（1080×1440） |
| `qa-08-my-tree-mobile.png` | 入口「我的树」卡片（我的圣诞树 / 把链接发给朋友） |
| `qa-09-treeB-owner-mobile.png` | 朋友种下的第二棵树（owner 视角） |
| `qa-10-wall-growing-mobile.png` | 点亮前祝福墙（本人可读 / 他人锁定） |
| `qa-17-slot-uniform-mobile.png` | 80 条祝福均匀散布在全树 |
| `qa-18-full-reveal-mobile.png` | 完整版揭幕进行中：大星沿螺旋飞向树顶（9s，Three.js） |
| `qa-11-legacy-mobile.png` | 旧 v1 数据迁移后的 `/t/legacy` |
| `qa-12-reveal-mobile.png` | 首次点亮短版揭幕（3s） |
| `qa-13-wall-lit-mobile.png` | 点亮后祝福墙（全量可读） |
| `qa-14-treeB-lit-mobile.png` | 第二棵树点亮后（数据隔离） |
| `qa-19-treeA-3d-lit-mobile.png` | 树 A 点亮 3D 环绕（ember 主题，bloom 粒子树 + Merry Christmas 手写体） |
| `qa-20-themeB-3d-lit-mobile.png` | 第二棵树点亮 3D 环绕（ember 同主题不同树形 + Merry Christmas） |
| `qa-15-lit-desktop.png` | 点亮后 3D 环绕（桌面 1280×800，树脚右侧 Merry Christmas） |

## 发现的问题

- 主流程未发现 P0/P1/P2 问题；0 console error / 0 4xx / 无横向滚动 / 无文字泄漏。
- 测试环境是 SwiftShader/WARP **软件 WebGL**：渲染明显比真机 GPU 慢，但 20 张截图一次通过、无超时
  （截图函数已加 150ms 合成等待 + 3 次重试 + 空白帧字节数兜底）。
- 代码里 `variant.shape.radius` 实际生成为 `0.84 + rng*0.16`（0.84–1.00），不是任务描述里的 0.72–0.86；
  QA 只断言「同树稳定、不同树不同」，不依赖具体区间。`tiers` 为 10–13，符合描述。
- 已知 P3（遗留）：点亮后点树挂饰联动时 `.is-flash` 可能被二次 renderWall 清掉，肉眼高亮很短；
  墙/滚动/联动断言均正常，与本次换场景无关。

## 未覆盖 / 需人工验证的项

1. **真机 GPU/微信**：Three.js + bloom 在低端手机上的帧率/发热/电量，触摸拖动 3D 的手感；
2. **减少动态效果**（`prefers-reduced-motion`）：QA 用 no-preference 跑，真机开启后按设计关闭 3D/揭幕；
3. 复制到系统剪贴板（只验证按钮与链接文本）；
4. 限流压测（QA env 临时调高避免造数被限流）；
5. **Upstash 存储模式** 未跑（沿用后端 selftest）；
6. 真实托管（Fly.io / Render）与国内微信网络可达性、微信 OG 抓取未验证。

## 复现

```powershell
# 终端 A：常驻无头 Edge（CDP 9223）
$env:CDP_PORT='9223'; node scripts/browser.mjs
# 终端 B：Three.js 场景 + 多树端到端 QA
$env:CDP_PORT='9223'; node scripts/qa.mjs
# 8791 被占用时：$env:QA_PORT='8792'
```

结果：`.qa/qa-report.json`、`.qa/qa-report.md`、`.qa/qa-*.png`。
