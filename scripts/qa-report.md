# QA 报告 · 圣诞树多树版 · 重新建树（2026-12-09）

> 交付物：`scripts/qa.mjs`（端到端 QA）+ 本报告。
> 机器可读明细：`.qa/qa-report.json`；自动摘要：`.qa/qa-report.md`；截图：`.qa/qa-*.png`。
> 契约：`docs/MULTI-TREE.md`。
> 树场景改编自 [xmtree.gift4ui.com](https://xmtree.gift4ui.com) 的公开前端源码，仅作本项目视觉复用。

## 结论

**全部通过：350 项断言通过 / 0 项失败 / 0 条控制台 error / 0 个 4xx / 27 张截图。**

本轮覆盖「重新建树」：`DELETE /api/tree/:id` + 树页 host-bar/「我的树」卡片入口 + `#rebuild-confirm`
二次确认，确认后回 `/` 重新种。旧 324 项全部仍绿，新增 26 项重建用例；SwiftShader 下
27 张截图一次通过、无超时。临时服务 8791 端口 + `.qa/qa-data.json`，**不碰 8787 测试数据和 `.data/`**。

## 重新建树覆盖（本轮新增）

| 要求 | 结果 |
| --- | --- |
| 树主树页入口 | ✅ 树主、点亮前树页可见 `#btn-rebuild`「重新建树」；截图 `qa-26` |
| 非树主不可见 | ✅ 非树主打开同一棵树，`#btn-rebuild` 隐藏/不可见 |
| 点亮后不可操作 | ✅ 点亮态 `#btn-rebuild` 隐藏/禁用；API `DELETE` 在点亮后返回 409 LOCKED |
| 入口「我的树」卡片 | ✅ 未点亮时卡片有 `#btn-rebuild-landing`「重新建树」入口 |
| 二次确认弹层 | ✅ 点入口出现 `#rebuild-confirm`：标题「删掉这棵树，重新种一棵？」、说明含「2 个祝福 + 旧分享链接失效 + 无法恢复」；截图 `qa-27` |
| 取消 / Esc | ✅ 点「再想想」或 Esc 关闭弹层，树未删除（API 仍 200） |
| 确认删除 | ✅ 确认后 `DELETE` 成功，回入口 `/` 并显示建树表单 |
| 旧链接失效 | ✅ 删除后 `GET /api/tree/<旧id>` → 404 NOT_FOUND |
| `/api/my` 变空 | ✅ 删除后 `GET /api/my` 的 `tree:null` |
| 同 cid 可重建 | ✅ 同一 cid `POST /api/tree` 成功，得到**新 id、total=0** 的空树 |
| 后端权限 | ✅ 非树主 DELETE → 404；无 token → 401；点亮后 → 409 LOCKED |
| 其它树不受影响 | ✅ 删除测试树后其它主树仍在（health.trees 仍 ≥2）；legacy 独立数据不受影响 |
| 不回归 | ✅ 背景四套/3D 环绕/挂饰小卡片/名字标签/Merry Christmas/无弹窗揭幕/不自动开墙/分享卡/隐私全部通过 |

## 其它回归（仍全绿）

| 要求 | 结果 |
| --- | --- |
| 入口种树 / 分享链接 / 同 cid 1 棵 | ✅ 默认 galaxy 建树；`TREE_EXISTS` 带 error.tree |
| 朋友写祝福 / 二次被拦 | ✅ composer 配额、`LIMIT_REACHED` 文案 |
| result「我也种一棵树」/ 我的树卡片（含背景名） | ✅ 裂变流程与入口卡片 |
| 两树隔离 + 点亮前隐私（API 原始 JSON + DOM） | ✅ 树 A 6 条、树 B 2 条互不串 |
| 树主改名 / 管理页删单条 / 删整棵树 | ✅ 均通过 |
| 每树主题 + 树形 / 背景四套 | ✅ 同 treeId 稳定、不同 treeId 不同；四套背景 scene.background 一致 |
| 缩略图 / setBackground / 壁炉无雪花 | ✅ 新缩略图、1s 内切换、壁炉暗态无雪、森林湖畔有雪 |
| v1 迁移 `/t/legacy` | ✅ 旧数据不丢、点亮前锁定、背景缺省 galaxy |
| 80 条祝福挂位分布 | ✅ 固定种子洗牌全树均匀 |
| 点亮后 3D / 墙暂停 / 双击回正 / 名字标签 / 挂饰小卡片 | ✅ 全部通过 |
| 无弹窗揭幕 / 不自动开墙 / 倒计时到秒 / 右上无倒计时 | ✅ 全部通过 |
| 点亮后锁定 / witness 去重 / ALLOW_AFTER_LIGHT | ✅ 全部通过 |
| 通用 | ✅ 0 console error / 0 4xx；移动端无横向滚动 |

## 截图索引（`.qa/`，27 张）

| 文件 | 内容 |
| --- | --- |
| `qa-01-landing-mobile.png` | 入口：4 套背景缩略图（默认银河）+ 种树表单 |
| `qa-02-landing-desktop.png` | 入口桌面 1280×800 |
| `qa-25-bg-compare-mobile.png` | 四套背景四宫格对比 |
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
| `qa-11-legacy-mobile.png` | 旧 v1 数据迁移后的 `/t/legacy` |
| `qa-26-tree-rebuild-entry-mobile.png` | **树页「重新建树」入口（树主、点亮前）** |
| `qa-27-rebuild-confirm-mobile.png` | **「重新建树」二次确认弹层** |
| `qa-12-reveal-mobile.png` | 点亮中：无弹窗、无遮罩 |
| `qa-13-wall-lit-mobile.png` | 点亮后祝福墙（点 CTA 才打开） |
| `qa-14-treeB-lit-mobile.png` | 第二棵树点亮后：名字标签（不自动开墙） |
| `qa-19-treeA-3d-lit-mobile.png` | 树 A 点亮 3D：名字标签 + Merry Christmas |
| `qa-20-themeB-3d-lit-mobile.png` | 第二套主题的 3D 点亮树 |
| `qa-15-lit-desktop.png` | 点亮后 3D + 名字标签（桌面 1280×800） |
| `qa-21-bg-galaxy-mobile.png` | 银河（极光雪山）背景点亮态 |
| `qa-22-bg-fireplace-mobile.png` | 壁炉（炉火可亲）背景点亮态 |
| `qa-23-bg-forest-mobile.png` | 森林（雪林来信）背景点亮态 |
| `qa-24-bg-lake-mobile.png` | 湖畔（月落静湖）背景点亮态 |

## 发现的问题

- 主流程未发现 P0/P1/P2 问题；0 console error / 0 4xx / 无横向滚动 / 无文字泄漏。
- 遗留小项（非本轮引入）：名字标签是 ~78×26px 网格近似防重叠，实测可能有 ~4×3px（约 2% 面积）轻微重叠，
  QA 阈值「重叠面积 <15%」内可接受。
- 备注：本轮「重新建树」测试树由 API 创建（forest 背景，带 2 条祝福），确认删除后又重建再清理，
  不影响主测试树；`qa-26/27` 就是这棵测试树上的真实页面截图。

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
