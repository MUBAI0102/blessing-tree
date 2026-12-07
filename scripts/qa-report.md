# QA 报告 · 圣诞树多树版 · Three.js 场景 + 背景选择（2026-12-07）

> 交付物：`scripts/qa.mjs`（端到端 QA）+ 本报告。
> 机器可读明细：`.qa/qa-report.json`；自动摘要：`.qa/qa-report.md`；截图：`.qa/qa-*.png`。
> 契约：`docs/MULTI-TREE.md`。
> 树场景改编自 [xmtree.gift4ui.com](https://xmtree.gift4ui.com) 的公开前端源码，仅作本项目视觉复用。

## 结论

**全部通过：307 项断言通过 / 0 项失败 / 0 条控制台 error / 0 个 4xx / 24 张截图。**

本轮覆盖新功能「建树时选背景」（server 背景字段 + 4 套背景 + landing 选择器 + 传参）：
四套背景 API/页面/scene 三层一致、非法 400、旧树缺省 galaxy，以及背景切换后 3D/标签/小卡片/
Merry Christmas/无弹窗揭幕/不自动开墙全部不回归。临时服务 8791 端口 + `.qa/qa-data.json`，
**不碰 8787 测试数据和 `.data/`**；SwiftShader 软件 WebGL 下 24 张截图一次通过、无超时。

## 背景功能覆盖（本轮新增）

| 要求 | 结果 |
| --- | --- |
| landing 选择器存在 | ✅ `#landing-bg` 存在、4 个 `.bg-option[data-bg]`（galaxy/fireplace/forest/lake） |
| 默认 galaxy | ✅ 默认 `.is-active` 为 galaxy、`aria-checked=true` |
| 点击切换 | ✅ 点「壁炉」后 is-active/aria 切到 fireplace，入口树场景预览 `scene.background` 同步 fireplace；切回 galaxy 生效 |
| 建树传参 | ✅ 朋友在入口选 fireplace 建树，`/api/my` 回包 `background=fireplace` |
| 四套背景建树一致性 | ✅ galaxy/fireplace/forest/lake 各建一棵：建树回包、`GET /api/tree/:id`、`GET /api/my` 三处 background 一致 |
| 树页 scene 一致 | ✅ 树 A（galaxy）、树 B（fireplace）、legacy（galaxy）、四棵背景树（各自 background）的 `scene.background` 与 `tree.background` 一致 |
| 旧树缺省 galaxy | ✅ v1 迁移的 `legacy` 树无 background 字段 → API/树页 scene 均为 galaxy |
| 非法背景 | ✅ `POST /api/tree {background:'neon'}` → 400 `BAD_INPUT` |
| 缺省背景 | ✅ 不带 background 建树 → galaxy（测试树用完即删） |
| 四套背景点亮截图 | ✅ 四棵树各写 2 条带名字祝福，点亮态 3D + 名字标签 + Merry Christmas 各一张（qa-21..24） |
| 核心功能不回归 | ✅ 四套背景下 3D 环绕/拖动/双击、点挂饰小卡片、名字标签、Merry Christmas、无弹窗揭幕、不自动开墙全部通过 |

## 其它回归（仍全绿）

| 要求 | 结果 |
| --- | --- |
| 入口种树 / 分享链接 / 同 cid 1 棵 | ✅ 默认 galaxy 建树；`TREE_EXISTS` 带 error.tree |
| 朋友写祝福 / 二次被拦 | ✅ composer 配额、`LIMIT_REACHED` 文案 |
| result「我也种一棵树」/ 我的树卡片 | ✅ 裂变流程与入口卡片（背景随树保存） |
| 两树隔离 + 点亮前隐私（API 原始 JSON + DOM） | ✅ 树 A 6 条、树 B 2 条互不串 |
| 树主改名 / 管理页删单条 / 删整棵树 | ✅ 均通过（`health.trees` -1、404） |
| 每树主题 + 树形 | ✅ 同 treeId 刷新一致、不同 treeId 不同 |
| v1 迁移 `/t/legacy` | ✅ 旧数据不丢、点亮前锁定、背景缺省 galaxy |
| 80 条祝福挂位分布 | ✅ 固定种子洗牌全树均匀 |
| 点亮后 3D 环绕 / 墙暂停 / 双击回正 | ✅ orbit 全部符合 |
| 名字标签 / 挂饰小卡片 / 无弹窗揭幕 / 不自动开墙 | ✅ 按新版交互全部通过（详见上一轮，本轮复跑仍绿） |
| 点亮后锁定 / witness 去重 / ALLOW_AFTER_LIGHT | ✅ 全部通过 |
| 通用 | ✅ 0 console error / 0 4xx；移动端无横向滚动 |

## 截图索引（`.qa/`，24 张）

| 文件 | 内容 |
| --- | --- |
| `qa-01-landing-mobile.png` | 入口：4 套背景选择器（默认银河）+ 种树表单 |
| `qa-02-landing-desktop.png` | 入口桌面 1280×800 |
| `qa-03-share-done-mobile.png` | 种树成功 + 分享链接层 |
| `qa-04-tree-owner-mobile.png` | 自己的树（精确到秒倒计时） |
| `qa-05-tree-visitor-mobile.png` | 朋友打开分享链接（访客视角） |
| `qa-06-composer-mobile.png` | 写祝福 composer |
| `qa-07-result-friend-mobile.png` | 朋友挂上祝福的结果页 |
| `qa-16-share-card-mobile.png` | 「保存我的祝福卡」（1080×1440） |
| `qa-08-my-tree-mobile.png` | 入口「我的树」卡片（含背景名） |
| `qa-09-treeB-owner-mobile.png` | 朋友种下的第二棵树（fireplace 背景） |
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
| `qa-21-bg-galaxy-mobile.png` | **银河背景**点亮态（3D + 名字标签） |
| `qa-22-bg-fireplace-mobile.png` | **壁炉背景**点亮态（3D + 名字标签） |
| `qa-23-bg-forest-mobile.png` | **森林背景**点亮态（3D + 名字标签） |
| `qa-24-bg-lake-mobile.png` | **湖边背景**点亮态（3D + 名字标签） |

## 发现的问题

- 主流程未发现 P0/P1/P2 问题；0 console error / 0 4xx / 无横向滚动 / 无文字泄漏。
- 遗留小问题（非本轮引入）：名字标签是 ~78×26px 网格近似防重叠，实测可能有 ~4×3px（约 2% 面积）的轻微重叠；
  QA 阈值「重叠面积 <15% 才算失败」，属可接受。
- 备注：QA 里的「四套背景树」由 API 直接建树（名字如「背景galaxy的圣诞树」），仅用于截图/断言，不影响产品逻辑。

## 未覆盖 / 需人工验证的项

1. **真机微信 / GPU 性能**：Three.js + bloom + 名字标签 + 四套背景在低端手机上的帧率/发热、触摸拖动 3D 手感；
2. **减少动态效果**（`prefers-reduced-motion`）：真机开启后按设计关闭 3D/揭幕；
3. 复制到系统剪贴板（只验证按钮与链接文本）；
4. 限流压测（QA env 临时调高避免造数被限流）；
5. **Upstash 存储模式** 未跑（沿用后端 selftest）；
6. 真实托管（Fly.io / Render）与国内微信网络可达性、微信 OG 抓取未验证。

## 复现

```powershell
# 终端 A：常驻无头 Edge（CDP 9223，需放宽权限的终端）
$env:CDP_PORT='9223'; node scripts/browser.mjs
# 终端 B：端到端 QA（约 3–4 分钟）
$env:CDP_PORT='9223'; node scripts/qa.mjs
# 8791 被占用时：$env:QA_PORT='8792'
```

结果：`.qa/qa-report.json`、`.qa/qa-report.md`、`.qa/qa-*.png`。
