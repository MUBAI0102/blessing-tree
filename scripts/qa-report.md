# QA 报告 · 圣诞树多树版 · Three.js 场景 + 交互改版（2026-12-07）

> 交付物：`scripts/qa.mjs`（端到端 QA）+ 本报告。
> 机器可读明细：`.qa/qa-report.json`；自动摘要：`.qa/qa-report.md`；截图：`.qa/qa-*.png`。
> 契约：`docs/MULTI-TREE.md`。
> 树场景改编自 [xmtree.gift4ui.com](https://xmtree.gift4ui.com) 的公开前端源码，仅作本项目视觉复用。

## 结论

**全部通过：251 项断言通过 / 0 项失败 / 0 条控制台 error / 0 个 4xx / 20 张截图。**

本轮覆盖 ui-dev 的 7 处交互改版（倒计时到秒、右上角去倒计时、句尾去句号、点亮不弹窗、点亮后不自动开墙、
点亮态挂饰名字标签、点挂饰弹小卡片），旧断言（「点挂饰→开墙」「揭幕结束自动开墙」）已全部替换。
临时服务 8791 端口 + `.qa/qa-data.json`，**不碰 8787 测试数据和 `.data/`**；WebGL 走 SwiftShader/WARP，
20 张截图一次通过、无超时。

## 交互改版覆盖（本轮新增/改写）

| 要求 | 结果 |
| --- | --- |
| 倒计时到秒 | ✅ `#hero-countdown` 文本含「秒」，1.2s 后文本变化（逐秒在走） |
| 右上角无倒计时 | ✅ growing 时 `#topbar-phase` 恒为「2026 · 平安夜」且不含「距点亮」；点亮后为「已点亮 · 6 个祝福」 |
| 句尾去句号 | ✅ growing/lit 的 `#hero-sub`、可见 `#hero-note` 都不以「。」结尾 |
| 点亮不弹窗 | ✅ 点亮过程 `#reveal` 始终 hidden、无遮罩文字/跳过按钮；`body.is-revealing` 仅在动画窗口内；结束后 body.is-lit |
| 点亮不自动开墙 | ✅ 揭幕结束 `#wall` 仍 hidden；时间线探针确认 `wallAt===null`；只有点「看看所有人的祝福」CTA 才开墙 |
| 短版揭幕档位/耗时 | ✅ `scene.reveal.duration = 3000`（3s 档）；从 `body.is-revealing` 到 `is-lit` 实际约 4.1–4.2s（含收尾/截图，容差内） |
| 完整版揭幕档位 | ✅ `scene.playReveal({duration:9000})` → `reveal.short=false`、`duration=9000`（9s 档） |
| 名字标签 | ✅ 点亮态 `.ornament-label` 1..11 个、无「匿名」、位于挂饰附近（最近挂饰 <80px）、无明显重叠（阈值 15% 面积）；growing/揭幕中/开墙/开小卡片时 hidden，关闭后恢复 |
| 点挂饰小卡片 | ✅ `scene.getSlotPoint(slot)` 点击 → `#wish-card` 出现、`#wall` 保持 hidden；名字/正文/日期正确；一次只有一个；Esc 与关闭按钮均可关闭；`__appDebug.openWishCard` 可用 |
| 点亮前隐私 | ✅ 点亮前点别人的挂饰不弹小卡片、不开墙（静默） |
| 旧断言更新 | ✅ 移除「点挂饰→开墙 + .is-flash」「揭幕结束自动开墙」；改为小卡片 + 手动 CTA 开墙语义 |

## 其它回归（仍全绿）

| 要求 | 结果 |
| --- | --- |
| 入口种树 / 分享链接 / 同 cid 1 棵 | ✅ 粒子树入口 → 分享完成层；`TREE_EXISTS` 带 error.tree |
| 朋友写祝福 / 二次被拦 | ✅ composer 配额、`LIMIT_REACHED` 文案 |
| result「我也种一棵树」/ 我的树卡片 | ✅ 裂变流程与入口卡片 |
| 两树隔离 + 点亮前隐私（API 原始 JSON + DOM） | ✅ 树 A 6 条、树 B 2 条互不串 |
| 树主改名 / 管理页删单条 / 删整棵树 | ✅ 均通过（`health.trees` -1、404） |
| 每树主题 + 树形（Three.js） | ✅ 同 treeId 刷新一致、不同 treeId 不同；QA 不写死旧区间 |
| v1 迁移 `/t/legacy` | ✅ 旧数据不丢、点亮前锁定 |
| 80 条祝福挂位分布 | ✅ 固定种子洗牌全树均匀 |
| 点亮后 3D 环绕 / 墙暂停 / 双击回正 | ✅ `orbit.enabled/paused/yaw` 全部符合 |
| Merry Christmas 手写体 | ✅ 点亮态 canvas 存在且 opacity>0.5；暗态/揭幕/开墙时 0 |
| 点亮后锁定 / witness 去重 / ALLOW_AFTER_LIGHT | ✅ 全部通过 |
| 通用 | ✅ 0 console error / 0 4xx；移动端无横向滚动 |

## 截图索引（`.qa/`，20 张，本轮全部重新生成）

| 文件 | 内容 |
| --- | --- |
| `qa-01-landing-mobile.png` | 入口：粒子树 + 极光雪山冰湖 + 种树表单 |
| `qa-02-landing-desktop.png` | 入口桌面 1280×800 |
| `qa-03-share-done-mobile.png` | 种树成功 + 分享链接层 |
| `qa-04-tree-owner-mobile.png` | 自己的树（含精确到秒的 hero 倒计时） |
| `qa-05-tree-visitor-mobile.png` | 朋友打开分享链接（访客视角） |
| `qa-06-composer-mobile.png` | 写祝福 composer |
| `qa-07-result-friend-mobile.png` | 朋友挂上祝福的结果页 |
| `qa-16-share-card-mobile.png` | 「保存我的祝福卡」（1080×1440） |
| `qa-08-my-tree-mobile.png` | 入口「我的树」卡片 |
| `qa-09-treeB-owner-mobile.png` | 朋友种下的第二棵树 |
| `qa-10-wall-growing-mobile.png` | 点亮前祝福墙（本人可读 / 他人锁定） |
| `qa-17-slot-uniform-mobile.png` | 80 条祝福均匀散布全树 |
| `qa-18-full-reveal-mobile.png` | 完整版揭幕进行中（大星飞向树顶，9s） |
| `qa-11-legacy-mobile.png` | 旧 v1 数据迁移后的 `/t/legacy` |
| `qa-12-reveal-mobile.png` | 点亮中：无弹窗、无遮罩（树逐渐亮起） |
| `qa-13-wall-lit-mobile.png` | 点亮后祝福墙（点 CTA 才打开） |
| `qa-14-treeB-lit-mobile.png` | 第二棵树点亮后：名字标签（不自动开墙） |
| `qa-19-treeA-3d-lit-mobile.png` | 树 A 点亮 3D：名字标签 + Merry Christmas + 拖动提示 |
| `qa-20-themeB-3d-lit-mobile.png` | 第二套主题 3D 点亮树（名字标签） |
| `qa-15-lit-desktop.png` | 点亮后 3D + 名字标签（桌面 1280×800） |

## 发现的问题

- 主流程未发现 P0/P1/P2 问题；0 console error / 0 4xx / 无横向滚动 / 无文字泄漏。
- **名字标签防重叠是近似实现**：按 ~78×26px 网格选位，本轮实测有一对标签 4×3px（约占标签面积 2%）的轻微重叠；
  QA 阈值设为「重叠面积 <15% 才算失败」，属可接受范围。若要更严格，可把 CELL_W/CELL_H 调大或按真实矩形碰撞检测。
- 已知 P3（遗留）：点亮后点挂饰的小卡片与树渲染之间无其他问题；「小卡片不跳墙」已验证。
- 备注：本轮开始前常驻 CDP 浏览器曾被中断，需在放宽权限的终端重启 `scripts/browser.mjs` 才能跑（已恢复）。

## 未覆盖 / 需人工验证的项

1. **真机微信 / GPU 性能**：Three.js + bloom + 名字标签在低端手机上的帧率/发热、触摸拖动 3D 手感；
2. **减少动态效果**（`prefers-reduced-motion`）：真机开启后按设计关闭 3D/揭幕；
3. 复制到系统剪贴板（只验证按钮与链接文本）；
4. 限流压测（QA env 临时调高避免造数被限流）；
5. **Upstash 存储模式** 未跑（沿用后端 selftest）；
6. 真实托管（Fly.io / Render）与国内微信网络可达性、微信 OG 抓取未验证。

## 复现

```powershell
# 终端 A：常驻无头 Edge（CDP 9223，需放宽权限的终端）
$env:CDP_PORT='9223'; node scripts/browser.mjs
# 终端 B：端到端 QA（约 3 分钟）
$env:CDP_PORT='9223'; node scripts/qa.mjs
# 8791 被占用时：$env:QA_PORT='8792'
```

结果：`.qa/qa-report.json`、`.qa/qa-report.md`、`.qa/qa-*.png`。
