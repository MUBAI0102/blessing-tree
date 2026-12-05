# 免费 / 低价托管选型与部署（2026-12 核实）

> 目标：这棵树从 2026-12-05 长到 12-24（约 20 天），朋友在**微信里点开**、数据**不能丢**、用户**不想花钱也不想折腾**。
> 本文所有价格/额度均在 **2026-12-05** 从官方页面核实；平台政策会变，上线前请再点一遍参考链接。
> 结论先行：**首选 Fly.io Free（需一张 Visa/MasterCard 验证，$0/月）；备选 Render Free + Upstash Redis（不绑卡，但要自备域名）。**

---

## 1. 硬约束（按重要性排序）

| 约束 | 说明 |
| --- | --- |
| 中国大陆微信可达 | 链接是直接发到微信聊天里的，不能要求朋友“翻墙”或装客户端 |
| 数据撑住 20 天 | 免费 PaaS 多数没有持久磁盘，必须外接存储或买卷 |
| 免费 / 极低价 | 用户明确选「最省事的免费托管」，不接受月付订阅 |
| 零改造 | 现在是 `node server.mjs` 的常驻 HTTP 服务，不能为了托管重写成 Serverless 函数 |
| 冷启动可接受 | 微信第一次打开最好别等 30 秒以上（会劝退） |

---

## 2. 五维对比（2026-12 现状）

| 平台 | 大陆微信可达性 | 免费额度真实性 | 休眠/冷启动 | 数据持久化 | 部署步骤 |
| --- | --- | --- | --- | --- | --- |
| **Fly.io Free（首选）** | ⚠️ 可访问但慢：大陆请求常被路由到美/日，社区实测延迟约 200–300ms；未被墙的公开证据较多（社区讨论的是“降低延迟”而非“打不开”）。上线后务必用微信实测 | ✅ 真免费：$0/月、每月 $5 用量额度、无需订阅；**需要一张 Visa/MasterCard 做验证**，不超额不扣费 | ✅ 不强制休眠（Free 也能常驻），无冷启动 | ✅ 含卷存储（$0.15/GB/月），1GB 卷约 $0.15/月，20 天在 $5 额度内 | 中等：装 flyctl → 建 app → 建卷 → 设 env → `fly deploy`（一次约 10 分钟） |
| **Render Free（备选）** | ❌ 默认域名 `*.onrender.com` 在中国大陆 **DNS 解析失败**（2026-12 多地探测全超时，见 §10-4）；必须自备域名（约 ¥30/年）+ Cloudflare 才能发微信 | ✅ 真免费 Web Service，无需绑卡（额度与休眠规则以官方文档为准） | ⚠️ 闲置约 15 分钟休眠，再次打开有 30–60s 冷启动 | ❌ 免费档无持久磁盘；**必须配 Upstash Redis**（免费版 250MB / 50 万命令/月），本项目已支持 | 最少：网页连 GitHub 点几下即可；加自定义域名多 10 分钟 |
| Railway Free | ❌ Railway 官方在工单里明确：`*.up.railway.app` 在中国大陆无法保证可达（GFW），换新域名约 1 天后同样失效；而 Free 档**不允许自定义域名** | ✅ $5/月额度真实、无需绑卡；但 1 项目 3 服务、0.5GB 卷 | ⚠️ 闲置 5–10 分钟休眠，下一次请求唤醒 | ✅ 0.5GB 卷（Free 档含 1 个卷） | 少：网页连 GitHub；但**大陆不可用，排除** |
| Zeabur | ⚠️ 默认域名可达（zeabur.app 探测正常），有香港/亚洲节点 | ❌ **没有免费计算**：Free($0) 只能管理你自己的服务器；托管服务从 Dev $5/月（前 14 天免费）开始 | 取决你自购的服务器 | 取决自购服务器 | 少（但等于要自己买服务器） |
| Koyeb | ⚠️ 有海外节点 | ❌ 已无免费档：最低 Pro $29/月 + 计算 | — | 付费才有卷 | — |
| 腾讯云 CloudBase（免费体验版） | ✅ **大陆最快、微信生态最顺**（上海地域、腾讯 CDN） | ⚠️ 免费体验版 ¥0，3000 资源点/月（≈¥3），单次续期 6 个月，每账号 1 个免费环境；**额度很小**，且需实名认证/兑换码 | 云函数有冷启动；云托管常驻但额度大概率不够 20 天 | 需改用 CloudBase 数据库（要改存储层）或 CloudBase 内 Redis（付费），本项目默认的 JSON/Upstash 都不在环境内 | 多：实名 + 兑换码 + 把后端改成云函数/云托管，不是零改造 |
| 阿里云函数计算 FC | ✅ 大陆可达 | ⚠️ 仅新用户试用：2026 年每月 15 万 CU、**最长 3 个月**，之后按量付费；需实名 | ⚠️ Serverless 冷启动 | ❌ 无常驻磁盘（要 NAS/OSS，均付费） | 多：需按 FC 运行时改写 HTTP 入口 |
| Deno Deploy / Cloudflare Workers / Vercel | ❌/⚠️ 默认域名（deno.dev / workers.dev / vercel.app）在大陆经常不可用；CF/Vercel 需自备域名 | ✅ 有真免费额度 | Serverless 冷启动（Vercel 函数） | ❌ 需换 D1/KV/Postgres 等存储 | 多：**必须重写**常驻 Node 服务为 Serverless 函数 |

**结论**：
- 想要「$0 + 不改造 + 常驻 + 数据不丢」，Fly.io Free 是唯一同时满足的组合，代价是**要一张外币卡**、大陆延迟偏高。
- 如果用户没有 Visa/MasterCard：Render Free + Upstash 是唯一「不绑卡 + 不改造」的路，代价是**要买一个域名**（约 ¥30/年）才能在大陆微信打开，而且第一次打开可能等冷启动。
- 如果既不能绑卡也不能买域名：只能上腾讯云 CloudBase，但需要改造后端（本仓库暂未提供云函数版本），且 3000 资源点/月的免费额度很紧，属于「能跑但折腾」。

---

## 3. 首选：Fly.io Free（$0/月，常驻不休眠，数据在卷里）

### 3.1 需要用户手动做的
1. 注册 Fly.io 账号并**绑一张 Visa/MasterCard**（验证用，$5/月额度内不扣费）。
2. 把仓库推到 GitHub（Lead 会做）或本地直接 `fly deploy`。
3. 生成两个密钥：`SECRET`（任意 32 字节随机串）、`ADMIN_KEY`（自己记住的管理密码）。
4. 部署后用手机微信打开 `https://<app>.fly.dev` 实测一次，再把链接发朋友。

### 3.2 步骤（在仓库根目录）
```bash
# 1) 安装 flyctl（Windows：iwr https://fly.io/install.ps1 -useb | iex）
fly auth signup          # 或 fly auth login

# 2) 用仓库里的配置创建 app（app 名必须全局唯一，先改 deploy/fly.toml 里的 app）
cp deploy/fly.toml ./fly.toml
fly launch --no-deploy

# 3) 建 1GB 持久卷（放新加坡；东京用 nrt）
fly volumes create tree_data -r sin -s 1

# 4) 配置环境变量（密钥不要写进仓库）
fly secrets set SECRET="换成32字节随机串" ADMIN_KEY="换成你的管理密钥" \
                SITE_TITLE="平安夜 · 愿望树" HOST_NAME="你的名字"

# 5) 部署并验证
fly deploy
fly open /api/health     # {"ok":true,"phase":"growing","now":...,"total":0}

# 6) 设置发起人名字（不用重新部署、不用改环境变量）
#    浏览器打开 https://<app>.fly.dev/admin?key=<ADMIN_KEY>
#    在「这棵树是谁的」里输入名字 → 保存；标题立即变成「<名字>的圣诞树」。
#    数据落在 /data 卷里，重启/重新部署都不丢；留空保存＝清除名字。
```

### 3.3 成本（20 天）
- `shared-cpu-1x / 256MB`：$2.19/月 → 20 天约 $1.44
- 1GB 卷：$0.15/月 → 约 $0.10
- 出网流量（亚太 $0.04/GB）：几十 MB 级别，几乎为 0
- **合计约 $1.5，落在 $5/月免费额度内 → 实付 $0。**

### 3.4 注意
- Free 计划最多 3 台 Machine、1GB? 卷额度以官方为准（1GB 卷在 $5 额度内）。
- `deploy/fly.toml` 已把健康检查指向 `/api/health`、端口 8787、数据目录 `/data`、关闭休眠。
- 如果大陆延迟不可接受：绑自定义域名 + 前置 Cloudflare（免费档）或国内 CDN，再发微信。

---

## 4. 备选：Render Free + Upstash Redis（不绑卡，但需自备域名）

### 4.1 需要用户手动做的
1. 注册 Render 账号（GitHub 登录即可，免费档无需付费）。
2. 注册 Upstash，创建 1 个免费 Redis 数据库（无需信用卡），复制 `UPSTASH_REDIS_REST_URL` 和 `UPSTASH_REDIS_REST_TOKEN`。
3. **买一个域名**（约 ¥30/年，阿里云/腾讯云/Namecheap 都行），在 Render 里绑定为 Custom Domain；
   建议 DNS 放在 Cloudflare（免费）以便以后加 CDN。
4. 在 Render 里配置环境变量（见 §4.3），部署后用微信打开**自定义域名**实测。

### 4.2 步骤
```bash
# 1) Upstash 控制台 → Redis → Create Database（免费档：250MB / 50 万命令/月 / 10GB 流量）
#    复制 REST URL 与 REST TOKEN

# 2) Render 控制台 → New → Blueprint → 选择仓库
#    仓库根目录需要有 render.yaml：把 deploy/render.yaml 复制到根目录并改名
cp deploy/render.yaml ./render.yaml
#    在 Render Blueprint 里填 SECRET / ADMIN_KEY / UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN
#    （render.yaml 中这几项是 sync:false，会在控制台提示填入）

# 3) 部署完成后：
#    - Settings → Custom Domains 绑定你的域名
#    - 微信里打开 https://你的域名/ 实测
#    - 设置发起人名字：打开 https://你的域名/admin?key=<ADMIN_KEY>，
#      在「这棵树是谁的」里输入名字保存（标题变「<名字>的圣诞树」；Upstash 里持久化，重启不丢）
```

### 4.3 环境变量
| 变量 | 值 |
| --- | --- |
| `SECRET` | 32 字节随机串（重新部署后保持不变，否则旧 token 失效） |
| `ADMIN_KEY` | 管理密码 |
| `SITE_TITLE` / `HOST_NAME` | 站点标题 / 署名 |
| `LIGHT_AT` | `2026-12-24T20:00:00+08:00` |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Upstash 控制台复制 |

> Render 免费档无持久磁盘，**必须**配 Upstash；配了之后重启/重新部署都不丢数据。
> 本项目默认仍是本地 JSON 文件，只有同时设置了 `UPSTASH_REDIS_REST_URL` 和 `UPSTASH_REDIS_REST_TOKEN` 才切到 Redis（两个少一个会启动失败，防止误配置）。

### 4.4 成本
- Render Free Web Service：$0（休眠 + 冷启动）
- Upstash 免费版：$0（250MB / 50 万命令/月，本项目每次写约 3 条命令，20 天足够）
- 域名：约 ¥30/年（一次性）
- **合计约 ¥30（域名），没有月费。**

---

## 5. 为什么 Railway / Zeabur / Koyeb / Deno / Cloudflare / Vercel 不做首选

- **Railway**：免费额度真实（$5/月、0.5GB 卷、无需绑卡），但 Railway 官方明确 `*.up.railway.app` 在中国大陆**无法保证可达**，且 Free 档不提供自定义域名——微信里发出去基本打不开。
- **Zeabur**：$0 的 Free 档只提供控制台，托管要 Dev $5/月（14 天试用），不符合「免费」。
- **Koyeb**：2026 年已无免费档（Pro $29/月起）。
- **Deno Deploy / Cloudflare Workers / Vercel**：都是 Serverless 运行时，要把 `node server.mjs` 改写成函数入口；且默认域名（deno.dev / workers.dev / vercel.app）在大陆经常不可用。技术上可行，但违背「零改造、最省事」。
- **腾讯云 CloudBase**：大陆网络和微信体验最好，但免费体验版只有 3000 资源点/月，且本项目要改云函数/云托管 + 存储层，工作量大于换托管。若以后要长期稳定大陆访问，这是升级路线（可让 qa-deploy 另写文档）。

---

## 6. 数据持久化矩阵（本项目已支持）

| 部署形态 | 推荐存储 | 环境变量 | 行为 |
| --- | --- | --- | --- |
| 有持久磁盘（Fly 卷 / 自建 VPS / Docker volume） | 本地 JSON 文件（**默认**） | `DATA_DIR=/data`（或 `DATA_FILE=...`） | 原子写 tmp+rename、写操作串行、每日 `.bak`、进程重启不丢 |
| 无持久磁盘（Render Free 等） | Upstash Redis REST | `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` | 整棵树存 1 个 key，EVAL CAS 保证多实例并发不丢；启动可容错坏数据；免费额度 250MB / 50 万命令/月 |
| Serverless（FC/Workers 等） | 不推荐直接上 | — | 需要改代码，本项目未适配 |

安全提示：`SECRET`、`ADMIN_KEY`、Upstash token 一律用平台 Secret/环境变量，不写进仓库；`.env` 不要提交。

---

## 7. 微信实测清单（上线前 5 分钟）

1. 用**手机流量**（不要只用 Wi-Fi）在微信里打开链接，确认首屏 3 秒内出现。
2. 让一个没连你 Wi-Fi 的朋友打开一次，确认他那边也能开。
3. 挂一个愿望 → 杀掉微信进程重开 → 确认「我的愿望」还在（验证持久化）。
4. 管理端 `/admin?key=...` 打开，确认能看到全部文字（只给自己用，别外发）。
5. 12-24 20:00 后（或 QA 假时间）确认点亮：`wishes` 全量出现、写愿望返回 409。
6. 如果链接打不开：优先检查是否用了被墙的默认域名（Render/Railway/Vercel），换自定义域名或换平台。

---

## 8. 用户需要手动做的事（汇总）

| 事项 | 首选 Fly | 备选 Render+Upstash |
| --- | --- | --- |
| 注册账号 | Fly.io | Render + Upstash |
| 外币卡（Visa/MasterCard） | **需要**（$0 扣费，验证用） | 不需要 |
| 买域名 | 不需要（用 `*.fly.dev`） | **需要**（约 ¥30/年，否则大陆打不开） |
| 生成 SECRET / ADMIN_KEY | 需要 | 需要 |
| 填 Upstash REST URL/TOKEN | 不需要（有卷） | 需要 |
| 微信实测 | 需要 | 需要 |

---

## 9. 本次核实方式与局限

- 官方定价页/文档：Railway、Fly.io、Zeabur、Koyeb、CloudBase、阿里云、Upstash（部分站点从本机网络访问受限，已用官方文档镜像/搜索交叉核对）。
- 大陆可达性：用第三方多地探测（tance.cc）与官方工单回复交叉验证；**无法替用户做最终实测**，上线前必须微信实测。
- 平台免费政策 2026 年仍在变化（Fly 2026-11-23 才推出 Free 计划、Railway 2026-12-04 把免费额度提到 $5），上线当天建议再核对一次官方页面。

---

## 10. 参考链接

1. Railway Free 计划官方文档（$5/月额度、0.5GB 卷、无自定义域名、5–10 分钟休眠）：<https://docs.railway.com/pricing/free-plan>
2. Railway 2026-12-04 免费额度更新公告：<https://railway.com/changelog/2026-12-04-free-plan-5-dollars>
3. Railway 官方回复「up.railway.app 在中国大陆不可达，无法保证」：<https://station.railway.com/questions/domain-test1122-up-railway-app-is-inacce-cd93bbf6>
4. onrender.com 中国大陆多地 DNS 解析失败（2026-12 探测）：<https://www.tance.cc/http/onrender.com>
5. Fly.io 定价页（Free $5/月、机器 $2.19/月起、卷 $0.15/GB/月）：<https://fly.io/pricing/>
6. Fly.io Free 计划文档（Free 计划需要信用卡验证）：<https://docs.fly.io/about/free-plan>
7. Fly.io Free 计划发布公告（2026-11-23，「running all month with no sleeping」）：<https://fly.io/changelog/introducing-the-free-plan>
8. Fly.io 大陆访问延迟社区讨论（请求被路由到美/日，延迟约 300ms）：<https://community.fly.io/t/i-found-a-way-to-reduce-the-network-latency-between-mainland-china-and-fly-hkg-region/24451>
9. Render 免费部署官方文档：<https://render.com/docs/free>
10. Render / Railway / Fly 国内访问排查（Render 几乎不需要 CLI、免费档会休眠冷启动）：<https://hedgevpn.com/blog/render-railway-flyio/>
11. Zeabur 定价页（Free 仅管理自有服务器，Dev $5/月）：<https://zeabur.com/zh-CN/pricing>
12. Koyeb 定价页（Pro $29/月，已无免费档）：<https://www.koyeb.com/pricing>
13. 腾讯云 CloudBase 价格文档（免费体验版 3000 资源点/月、续期 6 个月）：<https://cloud.tencent.com/document/product/876/75213>
14. CloudBase 资源点计费（1000 点≈1 元、云托管支持情况）：<https://cloud.tencent.com/document/product/876/127357>
15. 阿里云函数计算 FC 2026 免费试用（每月 15 万 CU，最长 3 个月）：<https://developer.aliyun.com/article/1707476>
16. Upstash Redis 免费额度（250MB / 50 万命令/月 / 10GB 流量 / 无需信用卡）：<https://upstash.com/docs/redis/overall/billing>
17. 本项目 Dockerfile / deploy 配置：`deploy/Dockerfile`、`deploy/fly.toml`、`deploy/render.yaml`
