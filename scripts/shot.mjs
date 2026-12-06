/**
 * 无头 Edge / Chrome 截图（CDP，零依赖）
 *
 *   node scripts/shot.mjs <url> <out.png> [width] [height] [waitMs] [selector]
 *
 * 例：
 *   node scripts/shot.mjs http://127.0.0.1:5180/ .qa/home.png 390 844 2500
 *   node scripts/shot.mjs http://127.0.0.1:5180/ .qa/wall.png 390 844 2500 .wish-card
 */

import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

const [url, out, widthArg, heightArg, waitArg, selector] = process.argv.slice(2);
if (!url || !out) {
  console.error('usage: node scripts/shot.mjs <url> <out.png> [width] [height] [waitMs] [selector]');
  process.exit(1);
}

const width = Number(widthArg || 390);
const height = Number(heightArg || 844);
const waitMs = Number(waitArg || 2600);
const dpr = Number(process.env.SHOT_DPR || 2);
const outFile = resolve(out);
mkdirSync(dirname(outFile), { recursive: true });

// 优先连接常驻浏览器：CDP_PORT=9222 node scripts/shot.mjs ...
// 否则自行拉起一个（受限沙箱里可能无法创建 mojo 管道，建议用 browser.mjs 常驻）
const sharedPort = process.env.CDP_PORT ? Number(process.env.CDP_PORT) : null;
const port = sharedPort || 9500 + Math.floor(Math.random() * 400);
const profile = join(process.env.TEMP || '.', `edge-shot-${Date.now()}-${port}`);

let proc = null;
if (!sharedPort) {
  const exe = EDGE_CANDIDATES.find((p) => existsSync(p));
  if (!exe) throw new Error('找不到 Edge / Chrome');
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--mute-audio',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`,
    'about:blank',
  ];
  proc = spawn(exe, args, { stdio: 'ignore', windowsHide: true });
}

const cleanup = () => {
  try {
    proc?.kill();
  } catch {}
};

/* 最小 CDP 客户端 */

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.waiters = new Map();
    this.handlers = new Map();
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
        return;
      }
      if (msg.method) {
        for (const fn of this.handlers.get(msg.method) || []) fn(msg.params);
        const list = this.waiters.get(msg.method) || [];
        for (const fn of list.splice(0)) fn(msg.params);
      }
    });
    this.errors = [];
  }
  on(method, fn) {
    const list = this.handlers.get(method) || [];
    list.push(fn);
    this.handlers.set(method, list);
  }
  ready() {
    return new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', () => rej(new Error('websocket error')), { once: true });
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  once(method, timeout = 15000) {
    return new Promise((resolve) => {
      const list = this.waiters.get(method) || [];
      list.push(resolve);
      this.waiters.set(method, list);
      setTimeout(() => resolve(null), timeout);
    });
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function main() {
  // 等浏览器调试端口
  let version = null;
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) {
        version = await res.json();
        break;
      }
    } catch {}
    await sleep(120);
  }
  if (!version) throw new Error('浏览器调试端口未就绪');

  const cdp = new CDP(version.webSocketDebuggerUrl);
  await cdp.ready();

  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);

  if (process.env.SHOT_INIT) {
    await cdp.send(
      'Page.addScriptToEvaluateOnNewDocument',
      { source: process.env.SHOT_INIT },
      sessionId
    );
  }
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    {
      width,
      height,
      deviceScaleFactor: dpr,
      mobile: width <= 500,
      screenWidth: width,
      screenHeight: height,
    },
    sessionId
  );
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: width <= 500 }, sessionId);

  cdp.on('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails || {};
    cdp.errors.push('EXCEPTION: ' + (d.exception?.description || d.text || 'unknown'));
  });
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') cdp.errors.push('console.error: ' + p.args.map((a) => a.value ?? a.description).join(' '));
  });

  const loaded = cdp.once('Page.loadEventFired');
  await cdp.send('Page.navigate', { url }, sessionId);
  await loaded;

  if (selector) {
    for (let i = 0; i < 40; i++) {
      const r = await cdp.send(
        'Runtime.evaluate',
        {
          expression: `!!document.querySelector(${JSON.stringify(selector)})`,
          returnByValue: true,
        },
        sessionId
      );
      if (r.result && r.result.value) break;
      await sleep(150);
    }
  }

  await sleep(waitMs);

  if (process.env.SHOT_EVAL) {
    const r = await cdp.send(
      'Runtime.evaluate',
      { expression: process.env.SHOT_EVAL, awaitPromise: true, returnByValue: true },
      sessionId
    );
    if (r?.result?.value !== undefined) console.log('eval =>', JSON.stringify(r.result.value));
    if (r?.exceptionDetails) console.log('eval error:', r.exceptionDetails.text);
    await sleep(Number(process.env.SHOT_EVAL_WAIT || 900));
  }

  const dbg = await cdp.send(
    'Runtime.evaluate',
    {
      expression: `JSON.stringify({tree: !!window.__tree, canvas: (()=>{const c=document.querySelector('canvas');return c?[c.width,c.height]:null})(), text: (document.body.innerText||'').slice(0,300)})`,
      returnByValue: true,
    },
    sessionId
  );
  if (dbg.result?.value) console.log('debug', dbg.result.value);
  if (cdp.errors.length) {
    console.log('--- page errors ---');
    for (const e of cdp.errors.slice(0, 8)) console.log(e);
  }

  console.log('capturing', width, height);
  const shot = await Promise.race([
    cdp.send(
      'Page.captureScreenshot',
      { format: 'png', fromSurface: true, captureBeyondViewport: false },
      sessionId
    ),
    sleep(45000).then(() => {
      throw new Error('captureScreenshot timeout');
    }),
  ]);
  console.log('captured bytes', shot.data.length);
  writeFileSync(outFile, Buffer.from(shot.data, 'base64'));
  console.log('saved', outFile);

  if (sharedPort) {
    try {
      await cdp.send('Target.closeTarget', { targetId });
    } catch {}
    cdp.close();
  } else {
    try {
      await cdp.send('Browser.close');
    } catch {}
    cdp.close();
  }
  await sleep(80);
}

main()
  .then(() => {
    cleanup();
    setTimeout(() => process.exit(0), 150);
  })
  .catch((err) => {
    console.error('shot failed:', err.message);
    cleanup();
    setTimeout(() => process.exit(1), 150);
  });
