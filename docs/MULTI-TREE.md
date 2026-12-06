# 多树版本契约 v2（2026-12-06）

> 产品变化：从「一棵公共圣诞树」改为「每个人种一棵自己的树，分享给朋友」。朋友在别人的树上写祝福，
> 写完后也能种一棵自己的树，继续分享。点亮仍是 **2026-12-24 20:00（Asia/Shanghai）统一点亮**。
> 旧的单树接口/页面全部由本版本替换；数据层做一次兼容迁移。

## 1. 产品流程

1. 我打开站点 → 输入名字 → **种一棵我的圣诞树** → 得到 `/t/<treeId>` 链接和分享入口。
2. 我把链接发朋友圈 → 朋友打开 `/t/<treeId>`，看到「XX的圣诞树」的暗树、倒计时、已封存数量。
3. 朋友挑挂饰、写 1 条祝福挂上（**每人对每棵树只能写 1 条**）→ 看到自己的封存结果。
4. 结果页/树页给朋友一个 CTA：**我也种一棵树**（已种过则「去看看我的树」）→ 回到 `/` 种树流程，形成裂变。
5. 点亮前：只有作者本人能看到自己的祝福，树主也看不到别人的；点亮后所有人可看该树的全部祝福。
6. 12/24 20:00 统一点亮；之后默认不能再种树/挂祝福（`ALLOW_AFTER_LIGHT=1` 只放开挂祝福）。

## 2. 路由

- `/`：入口。未种过树 → 种树表单；已种过 → 「我的树」卡片（标题/祝福数/复制链接/打开我的树）。
- `/t/<treeId>`：某棵树。`treeId` 为 8 位 base36 小写随机串。
- 继续沿用单页应用：Node 静态服务对非 `/api` 路径回退 `index.html`，前端读取 `location.pathname` 路由。

## 3. 身份与上限

- 仍用 localStorage `cid` + `POST /api/session` 换 HMAC token；不登录、不采集手机号。
- **每个 cid 只能种 1 棵树**；再次创建返回 `409 TREE_EXISTS` 并带回已有树。
- **每个 cid 对每棵树只能写 1 条祝福**；重复写返回 `409 LIMIT_REACHED`「每棵树每人只能写 1 个祝福」。
- 每棵树最多 999 个挂位（slot 从 0 单调递增，不复用），满了返回 `409 TREE_FULL`。
- 种树在点亮后关闭（`409 LOCKED`）；挂祝福点亮后默认关闭（`ALLOW_AFTER_LIGHT=1` 放开，只放开 POST）。
- 写操作限流沿用（每 IP 每小时 20 次）；种树额外每 IP 每小时 5 次。

## 4. 数据模型（服务端）

`state` 单 JSON（文件或 Upstash，同一套快照）：

```json
{
  "version": 2,
  "trees": {
    "ab12cd34": {
      "id": "ab12cd34",
      "hostName": "小粉",
      "title": "小粉的圣诞树",
      "createdAt": 1796500000000,
      "creatorCid": "……",
      "witnessCids": ["……"],
      "wishes": [
        { "id": "o_…", "slot": 0, "shape": "ball", "color": "gold",
          "wish": "祝你…", "name": "阿橘", "cid": "……", "at": 1796500000000 }
      ]
    }
  }
}
```

- 迁移：若读到 v1（没有 `trees`）→ 生成一个 `legacy` 树（hostName 取旧 `site.hostName` 或「老朋友」），旧愿望迁入，`/t/legacy` 可访问；旧 `site` 字段丢弃。
- 老版本没有 `creatorCid` 的树视为无主（不能改名/管理），但可正常浏览。
- Upstash 模式同一快照、同一 CAS 写入。

## 5. API

所有响应 `Cache-Control: no-store`；错误 `{error:{code,message}}`；成功均带 `now`。
`code`: `BAD_INPUT | UNAUTHORIZED | RATE_LIMITED | LIMIT_REACHED | TREE_FULL | TREE_EXISTS | LOCKED | NOT_FOUND | SERVER_ERROR`。

### 5.1 `POST /api/tree`

Auth 必需。Body `{"hostName":"小粉"}`（1–12 码点，trim，非法 400）。
成功 `201`：

```json
{ "ok": true, "tree": { "id":"ab12cd34", "title":"小粉的圣诞树", "hostName":"小粉",
  "createdAt":1796500000000, "isOwner":true, "total":0, "witnessed":0 },
  "sharePath": "/t/ab12cd34", "now": 1796500000000 }
```

已有树 → `409 TREE_EXISTS`，`error.tree` 带已有树与 `sharePath`。

### 5.2 `GET /api/my`

Auth 必需。`{"tree": {...} | null}`（无树时 `null`；`tree` 同 5.1 结构，带 `isOwner:true`）。

### 5.3 `GET /api/tree/:id`

Auth 可选。存在 →：

```json
{
  "now": 1796500000000,
  "phase": "growing",
  "growth": 0.18,
  "lightAt": 1798113600000,
  "tree": { "id":"ab12cd34","title":"小粉的圣诞树","hostName":"小粉",
            "createdAt":1796500000000,"isOwner":false,"total":8,"witnessed":0 },
  "ornaments": [ { "id":"o_…","slot":0,"shape":"ball","color":"gold","at":1796500000000 } ],
  "mine": [ { "id":"o_…","slot":3,"shape":"star","color":"ice","wish":"…","name":"阿橘","at":… } ],
  "wishes": null
}
```

- 点亮前：`ornaments` 仅 id/slot/shape/color/at，**绝不返回他人 wish/name/cid**；`mine` 是本人在这棵树上的祝福（含文字）；`wishes: null`。
- 点亮后：`wishes` 为该树全部 `{id,slot,shape,color,wish,name,at}`；`ornaments` 与 `wishes` 数量一致。
- 不存在 → 404 NOT_FOUND。
- `growth = clamp((now - createdAt) / (lightAt - createdAt), 0, 1)`，4 位小数；点亮后为 1。

### 5.4 `POST /api/tree/:id/wish`

Auth 必需。Body `{"wish","name","shape","color"}`（校验同旧版：1–60 码点 / 0–12 / 枚举）。
成功 `201`：

```json
{ "ok": true, "total": 9, "mineCount": 1,
  "ornament": { "id":"o_…","slot":8,"shape":"ball","color":"gold","wish":"…","name":"阿橘","at":… },
  "tree": { "id":"ab12cd34","title":"…","hostName":"…","createdAt":…,"isOwner":false,"total":9,"witnessed":0 } }
```

错误：`LOCKED`（点亮后）、`LIMIT_REACHED`（该 cid 在这棵树上已有 1 条）、`TREE_FULL`（999）、`NOT_FOUND`。

### 5.5 `PATCH /api/tree/:id/wish/:wishId` / `DELETE …`

仅作者本人（按 cid）、仅点亮前；PATCH 可改 wish/name/shape/color。返回 `{ok, ornament}` / `{ok, total}`。

### 5.6 `PATCH /api/tree/:id`

仅树主（`creatorCid` 与 token 的 cid 相同）、仅点亮前。Body `{"hostName":"新名字"}` → 更新 `hostName` 与 `title`，返回 `{ok, tree}`。

### 5.7 `POST /api/tree/:id/witness`

点亮后调用；按 cid 去重记录「第几位看到这棵树点亮的人」。`{ordinal, witnessed}`；点亮前 409 LOCKED。

### 5.8 管理

- `GET /admin?key=<ADMIN_KEY>`：列出所有树（id/标题/祝福数/创建时间/链接）+ 全部祝福（点亮前也能看，供发起人审核）+ 删除操作；纯 HTML，无内联 JS。
- `DELETE /api/admin/tree/:id?key=`：删整棵树；`DELETE /api/admin/tree/:id/wish/:wishId?key=`：删单条。
- 未配置 `ADMIN_KEY` → 404。

### 5.9 其他

- `GET /api/health` → `{"ok":true,"phase":"growing","now":…,"trees":3,"wishes":42}`
- 旧 `GET /api/state` 可以移除；前端 v2 不再调用。
- 环境变量沿用；新增 `MAX_TREES_PER_IP_HOUR`（默认 5，可测试覆盖）。

## 6. 页面/DOM 契约（index.html）

新增/保留 id：

- 入口：`landing`、`landing-name`、`btn-create-tree`、`landing-error`、`my-tree-card`、`my-tree-title`、`my-tree-count`、`btn-copy-my-link`、`btn-open-my-tree`
- 分享完成层：`share-done`、`share-link`（readonly input）、`btn-copy-share`、`btn-share-open-tree`、`btn-share-close`、`share-done-hint`
- 树页：`tree-page`、`hero` 等原 id 保留；新增 `host-bar`、`host-bar-title`、`btn-host-copy`、`btn-host-open`（自己的树时显示）
- 结果页：新增 `btn-plant`（朋友写完后的「我也种一棵树 / 去看看我的树」）与 `btn-result-wall`
- 原有 `composer`、`result`、`wall`、`reveal`、`info`、`share-modal`、`toast` 保留，文案/逻辑按多树调整
- 页面根元素加 `data-page="landing" | "tree"`（app.js 控制），用于 CSS 区分布局

## 7. 文案

- 入口：标题「种一棵我的圣诞树」；副：「写下你的祝福，分享给朋友。他们也能种一棵自己的。」；按钮「种一棵我的树」；名字 placeholder「你的名字，会出现在标题里」。
- 分享完成：「你的树种好了」；链接下方「复制这条链接，发到朋友圈」；按钮「复制链接」「打开我的树」。
- 树页（访客）：「XX的圣诞树」；sub「写下你的祝福，12 月 24 日 20:00 一起点亮。」；CTA「挂一个祝福」。
- 自己树上：`host-bar` 显示「这是你的树」+「复制分享链接」。
- 结果页：祝福已封存 / 第 N 个祝福挂上树了 / **我也种一棵树**（已种过 → 去看看我的树）。
- 点亮态：祝福都亮了 / N 个祝福，一起亮着。 / 看看所有人的祝福。
- 「每人只能写 1 个祝福」：按「每棵树每人 1 条」表述：「每棵树，每人只能写 1 个祝福」。

## 8. 兼容与验收

- 旧数据迁移后 `/t/legacy` 可访问，不丢祝福。
- 关键验收：创建树 → `/t/<id>` 可打开 → 分享链接复制 → 另一个 cid 写祝福成功、第二次 409 → 点亮前彼此的祝福互不可见 → 点亮后全量可见 → 朋友写完出现「我也种一棵树」并可创建自己的树。
- QA 覆盖多树：两棵不同的树互不串数据、同一 cid 每树 1 条、同 cid 只能种 1 棵树、点亮态揭幕/见证、树主改名、旧数据迁移、管理页。
