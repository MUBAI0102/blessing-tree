#!/usr/bin/env node
// 圣诞树 · 入口（零依赖，node server.mjs 即上线）
// 契约 §2 / §6 / §9：时间由服务器裁量、API 同源 JSON、静态服务 public/、JSON 原子存储。
import http from 'node:http';
import { loadConfig } from './lib/config.mjs';
import { createClock } from './lib/time.mjs';
import { Store } from './lib/store.mjs';
import { createApp } from './lib/api.mjs';
import { createStaticHandler, sendText } from './lib/http.mjs';

function log(message) {
  console.log(`[tree] ${message}`);
}

async function main() {
  const config = loadConfig();
  for (const warning of config.warnings) log(`提示：${warning}`);

  const clock = createClock(config);
  const store = await Store.load(config, log);
  const app = createApp({ config, clock, store, log });
  const serveStatic = createStaticHandler({ root: config.staticDir });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (await app.handle(req, res, url)) return;
      await serveStatic(req, res, url);
    } catch (error) {
      log(`[500] ${req.method} ${req.url} ${error && error.stack ? error.stack : error}`);
      if (!res.headersSent) sendText(res, 500, 'Internal Server Error');
      else res.end();
    }
  });

  server.on('clientError', (_error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });

  await new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once('error', onError);
    server.listen(config.port, config.bindHost, () => {
      server.off('error', onError);
      resolve();
    });
  });

  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : config.port;
  const now = clock.now();
  const counts = `${store.treeCount} 棵树 / ${store.wishCount} 条祝福`;
  const storage = store.describe();
  log(config.siteTitle);
  log(`phase=${clock.phaseOf(now)} now=${new Date(now).toISOString()} lightAt=${new Date(config.lightAt).toISOString()}（已有 ${counts}）`);
  log(storage.kind === 'file'
    ? `data file: ${storage.file}（已有 ${counts}）`
    : `storage: Upstash Redis（key=${storage.key}，已有 ${counts}）`);
  log(`static dir: ${config.staticDir}`);
  log(config.adminKey ? 'admin: /admin?key=***（ADMIN_KEY 已配置）' : 'admin: 未启用（未配置 ADMIN_KEY）');
  log(`listening on http://127.0.0.1:${port}（绑定 ${config.bindHost}:${port}）`);
  if (config.port === 0) log(`PORT=0 由系统分配，实际端口 ${port}`);

  let closing = false;
  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    log(`收到 ${signal}，正在关闭…`);
    server.close();
    try {
      await store.close();
    } catch (error) {
      log(`等待写盘失败：${error.message}`);
    }
    setTimeout(() => process.exit(0), 300).unref();
  };
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => void shutdown(signal));
  }
  process.on('unhandledRejection', (reason) => {
    log(`未处理的 Promise 拒绝：${reason && reason.stack ? reason.stack : reason}`);
  });
}

main().catch((error) => {
  console.error(`[tree] 启动失败：${error && error.stack ? error.stack : error}`);
  process.exit(1);
});
