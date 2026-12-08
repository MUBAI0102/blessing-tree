# QA 报告 · 圣诞树多树版 · Three.js 场景 + Codex 背景（2026-12-08）

> 交付物：`scripts/qa.mjs`（端到端 QA）+ 本报告。
> 机器可读明细：`.qa/qa-report.json`；自动摘要：`.qa/qa-report.md`；截图：`.qa/qa-*.png`。
> 契约：`docs/MULTI-TREE.md`。
> 树场景改编自 [xmtree.gift4ui.com](https://xmtree.gift4ui.com) 的公开前端源码，仅作本项目视觉复用。

## 结论

**全部通过：324 项断言通过 / 0 项失败 / 0 条控制台 error / 0 个 4xx / 25 张截图。**

本轮覆盖「Codex 新背景接入」：银河保持原极光雪山，壁炉「炉火可亲」、森林「雪林来信」、湖畔「月落静湖」
三套新背景替换旧版；建树页缩略图换成新版真实背景图。四套背景的 API/树页/场景三层一致、
`setBackground` 1s 内生效、壁炉暗态无雪花、森林/湖畔有雪量，且核心功能全部不回归。
临时服务 8791 端口 + `.qa/qa-data.json`，**不碰 8787 测试数据和 `.data/`**；SwiftShader 下 25 张截图一次通过。

## Codex 背景覆盖（本轮新增/更新）

| 要求 | 结果 |
| --- | --- |
| 建树页缩略图 | ✅ 4 个 `.bg-option` 的 `.bg-preview` computed background-image 分别含 `/img/backgrounds/{galaxy,fireplace,forest,lake}-thumb.jpg`；四个缩略图文件均 200 + `image/*` |
| 默认/切换 | ✅ 默认 galaxy `.is-active`；点「壁炉」后 is-active/aria 切换，入口预览 `scene.background` 同步；切回 galaxy 生效 |
| 四套背景树一致性 | ✅ galaxy/fireplace/forest/lake 四棵树：建树回包、`GET /api/tree/:id`、`GET /api/my` 三处 background 一致；树页 `scene.background` 与 `tree.background` 一致 |
| setBackground 生效 | ✅ 树页依次 `setBackground('galaxy'|'fireplace'|'forest'|'lake')`，均 **1s 内生效**（实测 66–120ms），无 console error / 无 4xx |
| 壁炉暗态无雪花 | ✅ 壁炉暗态大雪花 uDim ≈0、小雪花 uOpacity ≈0（切换后等过渡结束） |
| 森林/湖畔有雪 | ✅ 森林、湖畔暗态大雪花/小雪花均 >0 |
| 四套背景点亮态 | ✅ 四棵树各 2 条带名字祝福，点亮后 3D + 名字标签 + Merry Christmas 正常；不弹窗、不自动开墙 |
| 四套对比图 | ✅ 新增 `qa-25-bg-compare-mobile.png`（QA 临时四宫格，用四张新背景原图拼图，不改产品 DOM） |
| README | ✅ §1.1 背景说明改为新版设计（银河保持极光雪山 / 壁炉炉火可亲 / 森林雪林来信 / 湖畔月落静湖），说明缩略图与壁炉不飘雪、森林湖畔按雪量飘雪 |

## 其它回归（仍全绿）

| 要求 | 结果 |
| --- | --- |
| 入口种树 / 分享链接 / 同 cid 1 棵 | ✅ 默认 galaxy 建树；`TREE_EXISTS` 带 error.tree |
| 朋友写祝福 / 二次被拦 | ✅ composer 配额、`LIMIT_REACHED` 文案 |
| result「我也种一棵树」/ 我的树卡片（含背景名） | ✅ 裂变流程与入口卡片 |
| 两树隔离 + 点亮前隐私（API 原始 JSON + DOM） | ✅ 树 A 6 条、树 B 2 条互不串 |
| 树主改名 / 管理页删单条 / 删整棵树 | ✅ 均通过 |
| 每树主题 + 树形 / 旧树背景缺省 galaxy | ✅ 同 treeId 刷新一致、不同 treeId 不同；legacy 缺省 galaxy |
| v1 迁移 `/t/legacy` | ✅ 旧数据不丢、点亮前锁定、背景缺省 galaxy |
| 80 条祝福挂位分布 | ✅ 固定种子洗牌全树均匀 |
| 点亮后 3D / 墙暂停 / 双击回正 / 名字标签 / 挂饰小卡片 | ✅ 全部通过（四套背景下复跑） |
| 无弹窗揭幕 / 不自动开墙 / 倒计时到秒 / 右上无倒计时 | ✅ 全部通过 |
| 点亮后锁定 / witness 去重 / ALLOW_AFTER_LIGHT | ✅ 全部通过 |
| 通用 | ✅ 0 console error / 0 4xx；移动端无横向滚动 |

## 截图索引（`.qa/`，25 张）

| 文件 | 内容 |
| --- | --- |
| `qa-01-landing-mobile.png` | 入口：4 套新背景缩略图（默认银河）+ 种树表单 |
| `qa-02-landing-desktop.png` | 入口桌面 1280×800 |
| `qa-25-bg-compare-mobile.png` | 四套背景四宫格对比（galaxy/fireplace/forest/lake 原图） |
| `qa-03-share-done-mobile.png` | 种树成功 + 分享链接层 |
| `qa-04-tree-owner-mobile.png` | 自己的树（精确到秒倒计时） |
| `qa-05-tree-visitor-mobile.png` | 朋友打开分享链接（访客视角） |
| `qa-06-composer-mobile.png` | 写祝福 composer |
| `qa-07-result-friend-mobile.png` | 朋友挂上祝福的结果页 |
| `qa-16-share-card-mobile.png` | 「保存我的祝福卡」（1080×1440） |
| `qa-08-my-tree-mobile.png` | 入口「我的树」卡片（含背景名） |
| `qa-09-treeB-owner-mobile.png` | 朋友种下的第二棵树（壁炉背景） |
| `qa-10-wall-growing-mobile.png` | 点亮前祝福墙（本人可读 / 他人锁定） |
| `qa-17-slot-uniform-mobile.png` | 80 条祝福均匀散布全树 |
| `qa-18-full-reveal-mobile.png` | 完整版揭幕进行中（大星飞向树顶，9s） |
| `qa-11-legacy-mobile.png` | 旧 v1 数据迁移后的 `/t/legacy`（背景缺省 galaxy） |
| `qa-12-reveal-mobile.png` | 点亮中：无弹窗、无遮罩 |
| `qa-13-wall-lit-mobile.png` | 点亮后祝福墙（点 CTA 才打开） |
| `qa-14-treeB-lit-mobile.png` | 第二棵树点亮后：名字标签（不自动开墙） |
| `qa-19-treeA-3d-lit-mobile.png` | 树 A 点亮 3D：名字标签 + Merry Christmas + 拖动提示 |
| `qa-20-themeB-3d-lit-mobile.png` | 第二套主题的 3D 点亮树 |
| `qa-15-lit-desktop.png` | 点亮后 3D + 名字标签（桌面 1280×800） |
| `qa-21-bg-galaxy-mobile.png` | **银河（极光雪山）** 背景点亮态 |
| `qa-22-bg-fireplace-mobile.png` | **壁炉（炉火可亲）** 背景点亮态（暗态无雪花） |
| `qa-23-bg-forest-mobile.png` | **森林（雪林来信）** 背景点亮态 |
| `qa-24-bg-lake-mobile.png` | **湖畔（月落静湖）** 背景点亮态 |

## 发现的问题

- 主流程未发现 P0/P1/P2 问题；0 console error / 0 4xx / 无横向滚动 / 无文字泄漏。
- 遗留小项（非本轮引入）：名字标签是 ~78×26px 网格近似防重叠，实测可能有 ~4×3px（约 2% 面积）轻微重叠，
  QA 阈值「重叠面积 <15%」内可接受。
- 备注：`qa-25-bg-compare-mobile.png` 是 QA 在页面里临时拼的四宫格对比图（用背景原图），关掉页面即销毁，不改产品 DOM；
  四棵背景树由 API 直接创建/写入 2 条祝福，仅用于断言与截图。

## 未覆盖 / 需人工验证的项

1. **真机微信 / GPU 性能**：新背景 shader + bloom + 3D 在低端手机上的帧率/发热；
2. **减少动态效果**（`prefers-reduced-motion`）：真机开启后按设计关闭 3D/揭幕；
3. 复制到系统剪贴板（只验证按钮与链接文本）；
4. 限流压测（QA env 临时调高避免造数被限流）；
5. **Upstash 存储模式** 未跑（沿用后端 selftest）；
6. 真实托管（Fly.io / Render）与国内微信网络可达性、微信 OG 抓取未验证。

## 复现

```powershell
# 终端 A：常驻无头 Edge（CDP 9223，需放宽权限的终端）
$env:CDP_PORT='9223'; node scripts/browser.mjs
# 终端 B：端到端 QA（约 4 分钟）
$env:CDP_PORT='9223'; node scripts/qa.mjs
# 8791 被占用时：$env:QA_PORT='8792'
```

结果：`.qa/qa-report.json`、`.qa/qa-report.md`、`.qa/qa-*.png`。
