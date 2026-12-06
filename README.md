# 把祝福挂上树 · 2026 平安夜

一棵从 2026-12-05 开始长的圣诞树。朋友点开链接，挑一个挂饰、写一句祝福挂上去；
**12 月 24 日 20:00（Asia/Shanghai）服务器统一点亮**：

- 点亮之前，树是暗的，只有挂饰微微发亮；**任何人都看不到别人写了什么**（包括发起人）。
- 点亮那一刻整棵树亮起来，所有祝福同时打开，大家回来一起看。
- 点亮之后默认不再收新祝福（可以放开，见下文 `ALLOW_AFTER_LIGHT`）。

技术上是**零依赖的 Node.js 服务**（只用 Node 内置模块，Node ≥ 20），`node server.mjs` 就是上线。

---

## 1. 怎么玩（给朋友看的版本）

1. 打开链接 → 点亮前能看到倒计时、已经封存了多少个祝福、树长了多少。
2. 点「挂一个祝福」→ 选一个形状（圆球 / 星星 / 铃铛 / 拐杖糖 / 雪花）和一个颜色
   （金 / 冰蓝 / 珍珠白 / 玫瑰 / 松绿 / 圣诞红）→ 写 1–60 个字的祝福 → 可选留 12 个字以内的署名。
3. 挂上后能看到自己的「第 N 个祝福」和一张 1080×1440 的封存卡，**长按图片保存**发朋友。
4. 每人只能挂 1 个祝福；树最多 999 个挂位。
5. 点亮前进「祝福墙」：自己的卡片能读，别人的卡片显示「??? 的祝福 · 点亮后可见」。
6. 12 月 24 日 20:00 之后（或刷新页面）会播放一次揭幕动画，然后自动打开祝福墙，全量可读；
   点树上的任意挂饰，会跳到墙上对应的卡片并高亮。

---

## 2. 目录

```
server.mjs              入口：HTTP 服务 + 静态文件 + /api + /admin（node server.mjs 即上线）
lib/                    后端（零依赖）
  config.mjs            读取环境变量、默认值（时间、标题、槽位上限……）
  time.mjs              服务器时间 / phase / growth
  api.mjs               API 路由与权限、限流、管理接口
  auth.mjs              cid + HMAC token（无状态、重启不失效）
  store.mjs             存储抽象（写操作串行；文件或 Upstash）
  storage/              file-backend（JSON 原子写 + 每日备份）/ upstash-backend（免费 PaaS 无盘时用）
  http.mjs              JSON/错误响应、静态服务、安全头、CSP
  validate.mjs          输入校验（码点长度、枚举白名单）
  serialize.mjs         点亮前裸挂饰 / 点亮后全文序列化
  render.mjs            管理页 HTML
public/                 前端成品（无构建步骤，部署即产物）
  index.html            DOM 骨架（文案大部分在这里，少量在 app.js）
  style.css             视觉样式与响应式
  app.css               组件样式（挂饰选择器、祝福墙、分享卡弹窗等）
  js/app.js             交互：身份、倒计时、挂祝福、祝福墙、揭幕、分享卡、微信兼容
  js/tree.js            canvas 圣诞树场景（暗树/点亮/挂饰/点击）
  js/sharecard.js       1080×1440 分享卡（纯 Canvas，无外部资源）
docs/CONTRACT.md        前后端协作契约（API / DOM / 环境变量以它为准）
scripts/
  qa.mjs                端到端 QA（起临时服务 + 无头 Edge CDP + 截图 + 断言）
  browser.mjs           常驻无头 Edge（给 shot.mjs / qa.mjs 连接）
  shot.mjs              单页截图
  preview.mjs           纯静态预览（无后端，可用 MOCK_PHASE=lit 看假数据）
  seed.mjs              批量造演示祝福（只走公开 API）
  selftest.mjs          后端自测
deploy/                 部署配置
  Dockerfile            Node 22-alpine 镜像（非 root、/data 卷、健康检查）
  fly.toml              Fly.io（首选，见 部署.md）
  render.yaml           Render Blueprint（备选，需 Upstash + 自备域名）
  PLATFORMS.md          2026-12 免费托管选型调研与结论（部署文档的依据）
.qa/                    QA 截图与报告（git 忽略）
.data/                  本地数据（git 忽略）
```

---

## 3. 本地怎么跑

```powershell
# 需要 Node.js ≥ 20（本机 Node 24 验证通过）
node server.mjs
# → 打开 http://127.0.0.1:8787/
```

默认端口 8787，数据写到 `.data/wishes.json`（首次写入自动创建目录）。
默认时间：`START_AT=2026-12-05T00:00:00+08:00`、`LIGHT_AT=2026-12-24T20:00:00+08:00`，所以现在打开是「生长中」的暗树。

只想看视觉、不要后端（内置一份内存 mock API）：

```powershell
node scripts/preview.mjs        # http://127.0.0.1:5180/
# 想看「点亮后」的静态预览：
$env:MOCK_PHASE='lit'; node scripts/preview.mjs
```

想造一批演示祝福（会真的写进目标服务的数据文件，请对开发实例用）：

```powershell
node scripts/seed.mjs --base http://127.0.0.1:8787 --count 40
```

### 3.1 本地提前看「点亮后」

把 `LIGHT_AT` 设成一个已经过去的时间即可（`START_AT` 也要早于它，保证 growth=1）：

```powershell
# PowerShell
$env:LIGHT_AT='2026-12-05T20:00:00+08:00'; node server.mjs
# 想固定“现在”做可复现的截图：$env:NOW_OVERRIDE='2026-12-24T20:00:05+08:00'
```

或用 `ALLOW_AFTER_LIGHT=1` 在点亮后仍然允许挂祝福（默认关闭，点亮后 `POST /api/wish` 返回 `409 LOCKED`）。

---

## 4. 怎么改：点亮时间 / 名字 / 文案

### 4.1 点亮时间

用环境变量覆盖（ISO 8601 带时区，或毫秒时间戳）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `START_AT` | `2026-12-05T00:00:00+08:00` | 树开始长的时刻，决定 growth 的起点 |
| `LIGHT_AT` | `2026-12-24T20:00:00+08:00` | 统一点亮的时刻；到点后 `phase=lit` |

时间一律**以服务器时间为准**（`Date.now()`），前端只根据接口返回的 `now`/`lightAt` 算倒计时，不信任手机时钟。
改完不用改代码，重启服务即可。

### 4.2 名字 / 标题

两种方式：

1. **管理页设置（推荐，不用重启）**：打开 `https://你的域名/admin?key=你的ADMIN_KEY`，
   在「这棵树是谁的」里填发起人名字（≤12 字）→ 保存。
   站点标题会变成「**小粉的圣诞树**」，浏览器标签页标题也会跟着变；保存后**立即生效、重启不丢**。
   留空保存 = 清除名字，回到默认标题。
2. 环境变量：`HOST_NAME="小粉"`（站点标题显示为「小粉的圣诞树」）、
   `SITE_TITLE="平安夜 · 祝福树"`（没有名字时的默认标题，也是分享卡上的站点名）。

> 管理页还支持 `POST /api/admin/site?key=...`，JSON 传 `{"hostName":"小粉"}` 或
> `{"siteTitle":"另一个标题"}`；传空串表示清除该覆盖。

### 4.3 文案

文案都写在前端静态文件里，改完刷新页面即生效（无构建步骤）：

- 首屏标题 / 按钮 / 说明：`public/index.html`（`hero-title`、`hero-sub`、`btn-hang` 等）
- 倒计时、点亮后的标题与 CTA、祝福墙文案、错误提示：`public/js/app.js`（集中在 `renderChrome`、`updateWallHead`、`wishErrorMessage` 等函数）
- 分享卡上的固定文字（日期、脚注）：`public/js/sharecard.js`
- 管理页提示：`lib/render.mjs`

改完建议跑一次 `node scripts/qa.mjs`（见 §7），确认没有把流程改坏。

---

## 5. 数据在哪 / 怎么备份

### 5.1 本地 JSON（默认，适合有持久磁盘的部署）

- 文件：`.data/wishes.json`（可用 `DATA_FILE` 改具体文件，或 `DATA_DIR` 改目录）
- 一整棵树存在一个 JSON 里（挂饰 + 祝福 + 见证记录 + 管理页设置的名字），写操作串行、**原子写**（tmp + rename），进程重启不丢。
- **每日自动备份**：每天第一次写盘前把上一版复制成 `.data/wishes.json.YYYYMMDD.bak`，默认保留 7 天
  （`BACKUP_KEEP_DAYS` 可调，`BACKUP_DAILY=0` 可关）。
- 手动备份：服务运行中直接复制 `wishes.json` 即可（原子写保证不会读到半截文件）。

```powershell
Copy-Item .data\wishes.json .data\backup-wishes-20261205.json
```

### 5.2 Upstash Redis（无持久磁盘的免费 PaaS，如 Render Free）

同时设置 `UPSTASH_REDIS_REST_URL` 和 `UPSTASH_REDIS_REST_TOKEN` 后，数据整棵树写到 redis 一个 key
（`UPSTASH_STATE_KEY`，默认 `tree:state:v1`），重启/重新部署不丢；两个变量必须成对出现，少一个会启动失败。
备份：在 Upstash 控制台导出，或临时把两个变量指向一个测试库做迁移。

### 5.3 恢复 / 迁移

1. 停服务（或直接覆盖：下一次写入会以新文件为准）。
2. 把备份文件覆盖回 `DATA_FILE` 指向的位置。
3. 启动服务，`GET /api/health` 看 `total` 是否对得上。

注意：**`SECRET` 不要换**。token 是用 `SECRET` 对 cid 做的 HMAC，换掉后老访客的身份会失效
（祝福还在，但「我的祝福」会看不到），需要重新挂/或让朋友重开链接。

---

## 6. 管理页

配置了 `ADMIN_KEY` 才会启用（否则 `/admin` 与 `/api/admin/*` 一律 404，这是故意的）：

- `GET /admin?key=<ADMIN_KEY>`：极简网页。点亮前也能看到**全部**祝福文字（供发起人审核），
  可以设置发起人名字，也可以删除不当内容。
- `GET /api/admin/wishes?key=...`：同上 JSON。
- `POST /api/admin/site?key=...`：设置 `hostName` / `siteTitle`。
- `DELETE /api/admin/wish/:id?key=...`（表单里也提供按钮）：删除某条祝福。

安全建议：

- `ADMIN_KEY` 用长随机串，只自己保存，**不要发群里**；
- 管理链接不要截图外发；发现泄漏就改 `ADMIN_KEY` 重启（不影响祝福数据）；
- 点亮之后管理页仍然能看全文，但写操作会被锁定。

---

## 7. QA（端到端自测 + 截图）

`scripts/qa.mjs` 会：

1. 在 **8791** 端口起一个独立服务（数据写 `.qa/qa-data.json`，不碰 `.data/`），通过公开 API 预热 15 条祝福；
2. 通过 CDP 连接一个**常驻无头 Edge**，在 390×844 / 1280×800 下走完整流程并截图；
3. 停服后用「已经点亮」的时间 `LIGHT_AT` 重启（同一份数据），验证缩短版揭幕、自动开墙、全量可读、
   树上挂饰点击联动；
4. 断言：控制台无 error、网络无 4xx、移动端无横向滚动、点亮前 API 原始 JSON 不含他人 `wish/name`、
   点亮后 `wishes` 全量、点亮后写祝福 409 LOCKED、分享卡 1080×1440 且含祝福与「第 N 个祝福」等；
5. 截图输出到 `.qa/qa-*.png`，结果写 `.qa/qa-report.json` + `.qa/qa-report.md`。

前提是有常驻无头浏览器（受限环境里直接 spawn Edge 可能失败，需在更高权限下先启动一次）：

```powershell
# 终端 A：常驻无头 Edge（CDP 端口 9223）
$env:CDP_PORT='9223'; node scripts/browser.mjs

# 终端 B：跑 QA
$env:CDP_PORT='9223'; node scripts/qa.mjs
# 若 8791 被占用：$env:QA_PORT='8792'
```

`qa.mjs` **不会**自己启动或杀掉浏览器进程；连不上 9223 时会直接报错提示。

其他脚本：

```powershell
node scripts/selftest.mjs                                  # 后端自测
node scripts/shot.mjs http://127.0.0.1:8787/ .qa/home.png 390 844 2500
$env:SHOT_DPR='1'                                          # 桌面大图用 DPR 1（DPR 2 会更慢）
```

---

## 8. 常见问题（FAQ）

### 8.1 微信里怎么保存分享卡？

分享卡是一张 1080×1440 的 PNG（`data:` 图片，真实 `<img>` 元素），在微信内置浏览器里**长按图片 → 保存图片**。
建议发给「文件传输助手」再存，比直接发给朋友更稳。少数旧版微信/系统可能不给保存权限，可以让朋友用系统浏览器打开再长按。

### 8.2 微信里能正常打开吗？

页面按移动端优先设计（微信内置浏览器为目标），不依赖外部字体/CDN/统计脚本，首屏只有几个静态资源和同源 API。
但**链接能不能打开取决于托管平台在微信网络里是否可达**：国内微信里不能保证所有免费平台都能打开（见 `部署.md`），
上线前一定用**手机流量**在微信里实测一次，而不是只用电脑/公司 Wi-Fi。

### 8.3 链接失效 / 打不开怎么办？

- 免费平台会休眠/限流：第一次打开可能要等 30–60 秒（Render Free）；Fly.io 免费档常驻不休眠。
- 平台默认域名可能在某些网络里不可达（见 `deploy/PLATFORMS.md`）：换自定义域名或换平台。
- 换平台 = 换域名：浏览器 localStorage 按域名隔离，老访客的「我的祝福」在新域名下看不到，
  但数据还在（管理页能看到全文）。重要的话提前几天定好最终域名再发链接。
- 重新部署时确认 `DATA_DIR` 指向的持久卷没有被换掉，`SECRET` 没有变。

### 8.4 点亮之后还能挂祝福吗？

默认不能（返回 `409 LOCKED`），符合「封存到平安夜一起打开」的产品规则。
需要的话设 `ALLOW_AFTER_LIGHT=1` 重启。

### 8.5 为什么朋友看不到「我的祝福」了？

身份存在访客浏览器的 localStorage（`tree.cid` / `tree.token`），按域名隔离。
清了微信缓存/换设备/换域名/换了 `SECRET`，都会变成新身份。祝福本身不会丢，管理页可见。

### 8.6 每人能挂几个？树最多多少个？

每人只能挂 1 个祝福、全树 999 个槽位、每 IP 每小时最多 20 次写操作（防刷）。
祝福最多 60 个字、署名最多 12 个字（都按 Unicode 码点算，emoji 记 1 个）。
挂上后暂不支持自己修改或删除；写错了可以联系发起人，在管理页删除后重新挂（同一个浏览器身份会恢复成可挂状态）。

### 8.7 数据会丢吗？进程重启呢？

本地 JSON 是原子写 + 串行 + 每日备份，进程重启不丢；但**部署在无持久磁盘的免费平台且没配 Upstash 时，重新部署会丢**。
见 §5 和 `部署.md` 的持久化说明。

### 8.8 怎么把「平安夜」改成别的日期/主题？

改 `LIGHT_AT`/`START_AT`（§4.1）+ 改文案（§4.3）。分享卡/倒计时会自动跟随 `LIGHT_AT`。

---

## 9. 上线

推荐 **Fly.io Free**（$0/月、常驻不休眠、数据在持久卷里，需要一张 Visa/MasterCard 做验证）；
没有外币卡就用 **Render Free + Upstash Redis**（不绑卡，但要自备一个域名才能在国内微信里打开）。
逐步操作（含临时预览、Docker/自建服务器方案、数据持久化与备份注意事项）见 **[部署.md](部署.md)**，
选型依据与 2026-12 的价格/可达性核实见 `deploy/PLATFORMS.md`。
