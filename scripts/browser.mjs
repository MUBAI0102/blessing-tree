/**
 * 常驻无头 Edge（供截图 / QA 连接，避免每次重启浏览器）
 *
 *   CDP_PORT=9222 node scripts/browser.mjs
 *
 * 启动后保持运行，输出 DevTools 地址；截图脚本用 CDP_PORT=9222 连接。
 * 注意：在受限沙箱里 Edge 无法创建 mojo 命名管道，需要放宽权限的沙箱运行本脚本。
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.CDP_PORT || 9222);
const PROFILE = join(ROOT, '.edge-profile');

const CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const exe = CANDIDATES.find((p) => existsSync(p));
if (!exe) {
  console.error('找不到 Edge / Chrome');
  process.exit(1);
}

mkdirSync(PROFILE, { recursive: true });

const proc = spawn(
  exe,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--mute-audio',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    '--window-size=1440,900',
    'about:blank',
  ],
  { stdio: 'ignore', windowsHide: true }
);

proc.on('error', (err) => console.error('spawn error:', err.message));
proc.on('exit', (code) => console.error('browser exited:', code));

let ws = null;
for (let i = 0; i < 120; i++) {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
    if (res.ok) {
      const info = await res.json();
      ws = info.webSocketDebuggerUrl;
      console.log('browser ready');
      console.log('CDP_PORT=' + PORT);
      console.log('ws=' + ws);
      break;
    }
  } catch {}
  await sleep(150);
}

if (!ws) {
  console.error('浏览器调试端口未就绪');
  process.exit(1);
}

const shutdown = () => {
  try {
    proc.kill();
  } catch {}
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// 保活
setInterval(() => {}, 1 << 30);
