# 圣诞树 · 生产镜像（零依赖，只用 Node 内置模块）
#
# 构建：必须在仓库根目录执行（构建上下文 = 项目根，才能 COPY public/ 与 lib/）：
#   docker build -f deploy/Dockerfile -t wish-tree .
#
# 运行：
#   docker run --rm -p 8787:8787 \
#     -e SECRET="$(openssl rand -hex 32)" \
#     -e ADMIN_KEY="换成你的管理密钥" \
#     -v wish-tree-data:/data \
#     wish-tree
#
# 环境变量（全部可选，见 docs/CONTRACT.md §6.7 / deploy/PLATFORMS.md）：
#   PORT（默认 8787）、SITE_TITLE、HOST_NAME、START_AT、LIGHT_AT、
#   ALLOW_AFTER_LIGHT、SECRET、ADMIN_KEY、DATA_DIR / DATA_FILE
#   无持久磁盘的免费 PaaS（如 Render Free）再加：
#   UPSTASH_REDIS_REST_URL、UPSTASH_REDIS_REST_TOKEN（同时设置才切 Redis，本地 JSON 仍是默认）
#
# .dockerignore：deploy/.dockerignore 与 deploy/Dockerfile.dockerignore 内容一致；
# BuildKit 真正读取的是「与 Dockerfile 同名的 .dockerignore」（Dockerfile.dockerignore）。
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=8787 \
    DATA_DIR=/data \
    PUBLIC_DIR=/app/public

WORKDIR /app

COPY server.mjs ./
COPY lib ./lib
COPY public ./public
COPY scripts/seed.mjs ./scripts/seed.mjs

# 非 root 运行；数据目录归 node 所有（挂载卷时建议同样 chown 1000:1000）
RUN mkdir -p /data && chown -R node:node /app /data

USER node

EXPOSE 8787
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>{process.exitCode=r.ok?0:1}).catch(()=>{process.exitCode=1})"

CMD ["node", "server.mjs"]
