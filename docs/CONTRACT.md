# 圣诞树 · 协作契约 v1（历史）

> **2026-12-06 起产品改为「多树」版本：接口、数据模型、页面与文案以 `docs/MULTI-TREE.md` 为准。**
> 本文件保留为 v1（单棵公共树）的历史契约，不要再按它改代码。

> 所有成员动工前先读这一页。API / DOM / 文件归属以本文件为准，改了要先在这里改并通知 Lead。

## 1. 产品一句话

一棵从 2026-12-05 开始长的圣诞树。朋友点开链接，选一个挂饰、写一句祝福挂上去；
**12 月 24 日 20:00（Asia/Shanghai）服务器统一「点亮」**。点亮前树是暗的、只有挂饰可见，
并且**任何人（包括发起人）在点亮前都看不到别人写的内容**；点亮那一刻整棵树亮起来，所有人回来一起看。

站点标题默认「平安夜 · 祝福树」，可由环境变量 `SITE_TITLE`、`HOST_NAME` 覆盖（点亮前的署名会在点亮后展示）。

## 2. 时间规则（服务器唯一裁量）

- `START_AT` 默认 `2026-12-05T00:00:00+08:00`
- `LIGHT_AT` 默认 `2026-12-24T20:00:00+08:00`
- `now < LIGHT_AT` → `phase = "growing"`；`now >= LIGHT_AT` → `phase = "lit"`
- `growth = clamp((now - START_AT) / (LIGHT_AT - START_AT), 0, 1)`，保留 3 位小数
- 点亮后默认**关闭挂祝福**（`ALLOW_AFTER_LIGHT=1` 可放开），此时 POST /api/wish 返回 `409 LOCKED`
- 服务器时间以 `Date.now()` 为准；所有接口都返回 `now`，客户端据此计算倒计时，不信任本机时钟

## 3. 文件归属（写之前对照）

| 归属 | 文件 |
| --- | --- |
| **Lead** | `public/index.html`、`public/style.css`、`public/js/tree.js`、`scripts/shot.mjs`、`scripts/preview.mjs`、`docs/**` |
| **server-dev** | `server.mjs`、`lib/**`、`scripts/seed.mjs`、`deploy/Dockerfile`、`deploy/.dockerignore` |
| **ui-dev** | `public/js/app.js`、`public/js/sharecard.js`、`public/app.css` |
| **qa-deploy** | `scripts/qa.mjs`、`README.md`、`部署.md`、`deploy/render.yaml`（如需） |

公共目录：`public/js/tree.js` 的导出是本契约的一部分，改动要同步给 ui-dev。
不新增 npm 依赖：**前端零依赖、后端只用 Node 内置模块**（Node ≥ 20）。不引 CDN、外部字体、统计脚本。

## 4. 视觉语言

- 底色：`#040a16 → #0a1526`（深冬夜蓝）；主文 `#fffaee`；次文 `#a9bad2`；金 `#f0d39a`；冰蓝 `#b9dcff`
- 点亮前：树近乎剪影（`#0c1826`），只有挂饰自带微光；点亮后：银白针叶 + 金/冰蓝灯带 + 星芒 + 暖光晕
- 中文字体：`"Songti SC", "Noto Serif SC", STSong, SimSun, serif`；英文/数字：`Georgia, "Times New Roman", serif`
- 圆角小（≤ 14px）、描边细（1px，`rgba(185,220,255,.16)`）、毛玻璃面板 `backdrop-filter: blur(18px)`
- 动效：缓动 `cubic-bezier(.22,.8,.24,1)`；尊重 `prefers-reduced-motion`
- 移动端优先（微信内置浏览器），`100svh`、`env(safe-area-inset-*)`、无横向滚动

## 5. 挂饰枚举（前后端必须一致）

```js
SHAPES = ['ball', 'star', 'bell', 'candy', 'snowflake']   // 圆球 / 星星 / 铃铛 / 拐杖糖 / 雪花
COLORS = ['gold', 'ice', 'pearl', 'rose', 'pine', 'crimson'] // 金 / 冰蓝 / 珍珠白 / 玫瑰 / 松绿 / 圣诞红
```

服务端只接受这两个枚举；客户端预览用 `TreeScene.drawPreview(canvas, {shape, color, size})`。

## 6. HTTP API（server-dev 实现，ui-dev 调用）

同源，无外部依赖。JSON，UTF-8。所有响应用 `Cache-Control: no-store`。
错误统一 `{"error":{"code":"BAD_INPUT","message":"..."}}`。
`code`: `BAD_INPUT | UNAUTHORIZED | RATE_LIMITED | LIMIT_REACHED | LOCKED | NOT_FOUND | SERVER_ERROR`。

### 6.1 身份

客户端在 localStorage 生成随机 `cid`（`crypto.randomUUID()` 去掉横线，32 位）。
`POST /api/session` → `{"cid":"<32位>","token":"<base64url>"}`；`token = HMAC-SHA256(cid, SECRET)`。
之后所有请求带 `Authorization: Bearer <token>`。服务端从 token 反查 cid，**不信任客户端自报 cid**。
不需要注册、不采集手机号。

### 6.2 `GET /api/state`

可选 `Authorization`。响应：

```json
{
  "site": { "title": "平安夜 · 祝福树", "hostName": "", "startAt": 1790000000000, "lightAt": 1790000000000 },
  "now": 1790000000000,
  "phase": "growing",
  "growth": 0.342,
  "total": 38,
  "witnessed": 0,
  "ornaments": [
    { "id": "o_8f3a2b", "slot": 7, "shape": "ball", "color": "gold", "at": 1790000000000 }
  ],
  "mine": [
    { "id": "o_8f3a2b", "slot": 7, "shape": "ball", "color": "gold", "at": 1790000000000,
      "wish": "愿今年冬天，想见的人都能见到。", "name": "小粉" }
  ],
  "wishes": null
}
```

- 点亮前：`ornaments` 只有外形与位置，**绝不含 wish/name**；`mine` 是本人祝福（含文字），无 token 时为空数组；`wishes: null`
- 点亮后：`wishes` 为全部 `{id,slot,shape,color,wish,name,at}` 数组（`name` 可为空字符串），`witnessed` 为点亮见证人数
- 点亮前 `ornaments` 与 `wishes` 数量一致，点亮后两者内容相同

### 6.3 `POST /api/wish`

`Authorization` 必需。请求：`{"wish":"...","name":"可选","shape":"ball","color":"gold"}`。
校验：wish trim 后 1–60 个字符（按码点）；name 0–12；枚举合法；每个 cid 只能挂 1 个祝福；
每 IP 每小时最多 20 次写操作。成功 `201`：

```json
{ "ok": true, "total": 39, "mineCount": 1, "phase": "growing",
  "ornament": { "id": "o_xxx", "slot": 8, "shape": "ball", "color": "gold",
                "wish": "...", "name": "小粉", "at": 1790000000000 } }
```

`slot` 由服务端分配：0 开始、单调递增、不复用（删掉的槽位空着）。总槽位上限 999，满了返回 `LIMIT_REACHED`。

### 6.4 `PATCH /api/wish/:id` / `DELETE /api/wish/:id`

仅本人、仅点亮前。PATCH 可改 wish/name/shape/color 任意子集；返回 `{ok, ornament}`。
DELETE 返回 `{ok, total}`。点亮后 `409 LOCKED`。

### 6.5 `POST /api/witness`

点亮后调用，记录「第几位看到点亮的人」（按 cid 去重）。响应 `{"ordinal": 128, "witnessed": 128}`；
点亮前 `409 LOCKED`。

### 6.6 管理

- `GET /admin?key=<ADMIN_KEY>`：极简 HTML 列表（点亮前也能看到全部文字，供发起人审核）
- `GET /api/admin/wishes?key=`：同上 JSON
- `DELETE /api/admin/wish/:id?key=`：删除（用于处理不当内容）
- `ADMIN_KEY` 未配置时以上全部 404

### 6.7 其他

- `GET /api/health` → `{"ok":true,"phase":"growing","now":...,"total":38}`
- 静态：`GET /` → `public/index.html`；`GET /js/x.js`、`/style.css` 等；未知路径回退 `index.html`（仅非 `/api`）
- 环境变量：`PORT`、`DATA_FILE`、`START_AT`、`LIGHT_AT`、`SITE_TITLE`、`HOST_NAME`、`SECRET`、`ADMIN_KEY`、`ALLOW_AFTER_LIGHT`、`NOW_OVERRIDE`（QA 用，ISO 时间）
- 存储：单个 JSON 文件，原子写（tmp + rename），写操作串行化；进程重启不丢
- 安全：HTML 转义（管理页）、限制 body ≤ 8KB、基础安全响应头、CSP `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'`

## 7. `TreeScene`（Lead 提供，ui-dev 只用这些）

`public/js/tree.js` 导出：

```js
export const SHAPES, COLORS, SHAPE_LABELS, COLOR_LABELS;
export class TreeScene {
  constructor(canvas, {
    mode = 'dark',          // 'dark' | 'lit'
    growth = 0,             // 0..1，影响点亮的"完成度"氛围（视觉轻微）
    onOrnamentClick = null, // (ornamentId) => void，点亮后点击树上挂饰
    reducedMotion = false
  })
  setMode(mode)                    // 立即切换（无动画）
  setGrowth(g)                     // 0..1
  setOrnaments(list)               // [{id, slot, shape, color}]，整体替换（首次加载用）
  addOrnament(o, { from } = {})    // Promise；从屏幕坐标 from={x,y}(CSS px) 飞入并挂好
  removeOrnament(id)
  playReveal({ duration = 9000 } = {}) // Promise；暗树→整树点亮的关键动画，结束后 mode='lit'
  setLitInstant()                  // 直接切到点亮态（无动画）
  flashOrnament(id)                // 轻闪一下（点击墙上卡片时联动）
  getSlotPoint(slot)               // 返回该槽位当前屏幕坐标 {x,y}（CSS px），给"飞入"取目标
  resize()
  destroy()
  static drawPreview(canvas, { shape, color, size = 120, mode = 'dark' })
}
```

- 槽位 0–998，服务端分配；客户端用确定性置换把连续 slot 均匀铺满整棵树，不聚堆
- 点亮前挂饰可见（暗光晕 + 本色），树只留剪影；点亮后全部点亮
- 点亮前点击树上挂饰不触发回调；点亮后触发 `onOrnamentClick(id)`
- 尺寸自适应，DPR 上限 2；`prefers-reduced-motion` 时 `playReveal` 缩短到 1.2s

## 8. DOM 契约（`public/index.html` 已给出骨架，ui-dev 用这些 id）

必需 id：`tree-canvas`、`hero`、`hero-eyebrow`、`hero-title`、`hero-sub`、`stat-total`、`stat-growth`、
`btn-hang`、`btn-wall`、`btn-info`、`brand-title`、`topbar-phase`、`composer`、`ornament-preview`、
`picker-shapes`、`picker-colors`、`wish-input`、`wish-count`、`name-input`、`btn-submit`、`result`、
`result-no`、`result-ornament`、`result-wish`、`btn-share-card`、`btn-result-wall`、`wall`、`wall-grid`、
`wall-kicker`、`wall-title`、`wall-foot`、`reveal`、`reveal-title`、`reveal-sub`、`btn-skip-reveal`、
`info`、`share-modal`、`share-img`、`toast`。

- `[hidden]` 必须生效：`style.css` 已写 `[hidden]{display:none!important}`
- 所有用户文字一律 `textContent` 写入，不拼 HTML（防 XSS）
- 挂饰选择器按钮由 ui-dev 生成，`data-shape` / `data-color` 属性，选中态 `.is-active`
- 墙卡片由 ui-dev 生成：`.wish-card`，点亮前他人卡片 `.is-locked`（显示 `??? 的祝福` + 锁），本人卡片 `.is-mine`

## 9. 开发 / 预览 / QA

- 静态预览（无后端，Lead 维护）：`node scripts/preview.mjs` → `http://127.0.0.1:5180/`（可用 `?demo` 看假数据）
- 正式本地：`node server.mjs` → `http://127.0.0.1:8787/`
- QA 假时间：`LIGHT_AT=2026-12-05T20:00:00+08:00 node server.mjs` 可立刻验证点亮态；
  或用 `NOW_OVERRIDE` 固定“现在”
- 截图：`node scripts/shot.mjs <url> <out.png> [width] [height] [waitMs]`（Edge headless + CDP，Lead 维护）
- 数据目录：`.data/`（git 忽略）；种子数据：`node scripts/seed.mjs --base http://127.0.0.1:8787 --count 40`（server-dev 写）

## 10. 文案基调

中文、克制、有画面感；不喊口号、不"求转发"、不使用"集赞/助力"类诱导分享词。
点亮前强调「封存 / 只有你自己看得到」，点亮后强调「一起亮了 / 回来看看」。

## 11. 禁止

- 不引任何外部网络资源（字体、CDN、图片、统计）
- 不做需要登录/授权/手机号的流程
- 不在点亮前通过任何接口把他人 wish/name 返回给前端（这是本产品的硬规则）
- 不新增构建步骤；`public/` 即成品，`node server.mjs` 即上线
