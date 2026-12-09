#!/usr/bin/env node
/**
 * 「种一棵我的圣诞树」多树版端到端 QA（零依赖，Node ≥ 20）
 *
 *   CDP_PORT=9223 node scripts/qa.mjs
 *
 * 覆盖契约 docs/MULTI-TREE.md 的关键验收：
 *   A. 入口种树（/）→ 分享链接 /t/<treeId> → 分享完成层
 *   B. 第二个身份（朋友）打开树页写祝福 → 第二次 409 LIMIT_REACHED → 结果页「我也种一棵树」
 *   C. 朋友通过 result 页 CTA 种自己的树（2 棵树）；同 cid 再建树 409 TREE_EXISTS；GET /api/my
 *   D. 两棵树数据隔离；点亮前 API 原始 JSON / DOM 都不泄漏他人 wish/name
 *   E. 树主改名（PATCH /api/tree/:id）→ 页面标题联动；管理页多树/删除
 *   F. 旧 v1 单树数据迁移成 /t/legacy（祝福不丢）
 *   G. 点亮后：缩短版揭幕 → 自动开墙 → 各自全量可读、witness 去重、写/种树/改名 409 LOCKED
 * 并校验：控制台无 error、网络无 4xx、移动端无横向滚动。
 * 截图统一输出 .qa/qa-*.png，结果写 .qa/qa-report.json + .qa/qa-report.md。
 *
 * 前置：需要一个已运行的常驻无头 Edge（由 Lead 启动）：
 *   CDP_PORT=9223 node scripts/browser.mjs
 * 本脚本不会自己 spawn 浏览器、不会杀任何 msedge 进程，也不碰 .data/。
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CDP_PORT = Number(process.env.CDP_PORT || 9223);
const PORT = Number(process.env.QA_PORT || 8791);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT_DIR = join(ROOT, '.qa');
const DATA_FILE = join(OUT_DIR, 'qa-data.json');
const LEGACY_DATA_FILE = join(OUT_DIR, 'qa-legacy-data.json');
const SECRET = 'qa-secret-2026-12-24-do-not-use-in-production';
const ADMIN_KEY = 'qa-admin-key';

const LIT_LIGHT_AT = '2026-12-04T20:00:00+08:00';
const TREE_ID_RE = /^[a-z0-9]{8}$/;

const OWNER_NAME = '小粉';
const OWNER_WISH = '愿这棵树上的每个祝福都被看见。';
const FRIEND_NAME = '阿橘';
const FRIEND_WISH = '祝你今年冬天，想见的人都能见到。';
const RENAMED_NAME = '小粉改名';

/* 朋友之外的路人：给树 A / 树 B 各挂一些祝福，用于数量 / 隔离 / 全量断言 */
const CROWD_WISHES = [
  '希望外婆的身体一天比一天好。',
  '愿所爱之人平安，所念之事顺遂。',
  '明年想带爸妈去看一次海。',
  '愿我在春天之前，把冬天熬过去。',
  '祝你今晚睡个好觉，明天也顺利。',
  '想和喜欢的人一起看一场雪。',
];
const CROWD_NAMES = ['豆豆', '小满', '远山', '冬冬', '阿糖', '木木'];
const CROWD_CIDS = CROWD_WISHES.map((_, i) => `qacrowd${String(i).padStart(2, '0')}${'0'.repeat(22)}`);
const TREE_B_WISHES = ['愿我们都在各自的路上，越走越亮。', '愿所有的等待，都有回音。'];
const TREE_B_NAMES = ['小鹿', '星河'];
/* 主题对照树（用于两套主题截图）上的祝福 */
const EXTRA_WISHES = ['愿这棵树上的光，也照到你。', '平安夜记得抬头看星星。'];
const EXTRA_NAMES = ['小满', '远山'];

/* 挂位分布截图：80 条祝福的树（应均匀散布全树） */
const SLOT_TEST_COUNT = 80;
const SHAPES = ['ball', 'star', 'bell', 'candy', 'snowflake'];
const COLORS = ['gold', 'ice', 'pearl', 'rose', 'pine', 'crimson'];

/* 旧版 v1 快照（迁移测试） */
const LEGACY_OLD_WISHES = ['旧版本的第一个祝福，迁移后不能丢。', '旧版本的第二个祝福，也要在 legacy 树上。'];
const LEGACY_HOST = '老张';

const SHOT_DESCRIPTIONS = {
  'qa-01-landing-mobile.png': '入口：种一棵我的圣诞树（390×844，未种树）',
  'qa-02-landing-desktop.png': '入口桌面 1280×800',
  'qa-03-share-done-mobile.png': '种树成功 + 分享链接层',
  'qa-04-tree-owner-mobile.png': '自己树的树页（host-bar / 挂一个祝福 / 倒计时）',
  'qa-05-tree-visitor-mobile.png': '朋友打开分享链接（访客视角）',
  'qa-06-composer-mobile.png': '朋友写祝福的 composer（一屏）',
  'qa-07-result-friend-mobile.png': '朋友挂上祝福的结果页（含「我也种一棵树」）',
  'qa-08-my-tree-mobile.png': '入口「我的树」卡片（已有树：我的圣诞树 / 把链接发给朋友）',
  'qa-09-treeB-owner-mobile.png': '朋友种下的第二棵树（owner 视角）',
  'qa-10-wall-growing-mobile.png': '点亮前祝福墙（本人可读 / 他人锁定）',
  'qa-11-legacy-mobile.png': '旧 v1 数据迁移后的 /t/legacy',
  'qa-12-reveal-mobile.png': '点亮中（无弹窗、无遮罩，树逐渐亮起）',
  'qa-13-wall-lit-mobile.png': '点亮后祝福墙（全量可读）',
  'qa-14-treeB-lit-mobile.png': '第二棵树点亮后：名字标签（不自动开墙）',
  'qa-15-lit-desktop.png': '点亮后 3D 环绕 + 名字标签（桌面 1280×800）',
  'qa-16-share-card-mobile.png': '朋友挂完祝福后的「保存我的祝福卡」（1080×1440）',
  'qa-17-slot-uniform-mobile.png': '80 条祝福均匀散布在全树（固定种子洗牌，不堆顶/不贴边）',
  'qa-18-full-reveal-mobile.png': '完整版揭幕进行中：大五角星螺旋升到树腰/树顶（9s）',
  'qa-19-treeA-3d-lit-mobile.png': '树 A 点亮后 3D 环绕：名字标签 + 拖动旋转提示',
  'qa-20-themeB-3d-lit-mobile.png': '第二套主题的 3D 点亮树（名字标签 + 与树 A 不同配色）',
  'qa-21-bg-galaxy-mobile.png': '银河背景点亮态（3D + 名字标签）',
  'qa-22-bg-fireplace-mobile.png': '壁炉背景点亮态（3D + 名字标签）',
  'qa-23-bg-forest-mobile.png': '森林背景点亮态（3D + 名字标签）',
  'qa-24-bg-lake-mobile.png': '湖边背景点亮态（3D + 名字标签）',
  'qa-25-bg-compare-mobile.png': '四套背景四宫格对比（galaxy/fireplace/forest/lake 原图）',
  'qa-26-tree-rebuild-entry-mobile.png': '树页「重新建树」入口（树主、点亮前）',
  'qa-27-rebuild-confirm-mobile.png': '「重新建树」二次确认弹层',
};

/* ------------------------------------------------------------------ *
 * 断言 / 报告
 * ------------------------------------------------------------------ */

const checks = [];
const screenshots = [];
const pageErrors = [];
let currentPhase = 'setup';
let phaseErrorMark = 0;

function phase(name) {
  currentPhase = name;
  phaseErrorMark = pageErrors.length;
  console.log(`\n── ${name} ──`);
}

const expect = (name, condition, detail) => {
  const ok = Boolean(condition);
  const text = detail === undefined ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail);
  checks.push({ phase: currentPhase, name, ok, detail: text });
  console.log(`${ok ? '✔' : '✘'} ${name}${ok || !text ? '' : `\n    → ${text}`}`);
  return ok;
};

function must(condition, name, detail) {
  if (expect(name, condition, detail)) return;
  const text = detail === undefined ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail);
  throw new Error(`断言失败：${name}${text ? `\n  ${text}` : ''}`);
}

function assertPhaseClean(label) {
  const errors = pageErrors.slice(phaseErrorMark);
  expect(`${label} 控制台无 error / 网络无 4xx`, errors.length === 0, errors.slice(0, 8));
}

/* ------------------------------------------------------------------ *
 * HTTP（Node 侧直接断言服务端原始响应）
 * ------------------------------------------------------------------ */

async function http(path, { method = 'GET', body, token, headers = {} } = {}) {
  const init = { method, cache: 'no-store', headers: { Accept: 'application/json', ...headers } };
  if (body !== undefined) init.headers['Content-Type'] = 'application/json';
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ok: res.ok, text, json };
}

async function waitHealth(timeout = 25000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`, { cache: 'no-store' });
      if (res.ok) return await res.json();
    } catch {
      /* not ready */
    }
    await sleep(120);
  }
  throw new Error(`服务器 25s 内未就绪：${BASE}/api/health`);
}

let serverProc = null;
async function startServer(extraEnv, label) {
  const env = { ...process.env, PORT: String(PORT), DATA_FILE, SECRET, ADMIN_KEY, NODE_ENV: 'test', ...extraEnv };
  serverProc = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env, stdio: 'ignore', windowsHide: true });
  serverProc.on('error', (error) => console.error('[qa] server spawn error:', error.message));
  const health = await waitHealth();
  console.log(`[qa] ${label} server ready: phase=${health.phase} trees=${health.trees} wishes=${health.wishes}（${BASE}）`);
  return health;
}

async function stopServer() {
  if (!serverProc) return;
  const proc = serverProc;
  serverProc = null;
  const exited = new Promise((resolve) => {
    if (proc.exitCode !== null) return resolve();
    proc.once('exit', resolve);
  });
  try {
    proc.kill('SIGTERM');
  } catch {
    /* ignore */
  }
  await Promise.race([exited, sleep(3000)]);
  if (proc.exitCode === null) {
    try {
      proc.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }
  await sleep(250);
}

function cleanQaData() {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const name of readdirSync(OUT_DIR)) {
    if (name.startsWith('qa-data.json') || name.startsWith('qa-legacy-data.json')) {
      try {
        rmSync(join(OUT_DIR, name), { force: true, recursive: true });
      } catch {
        /* ignore */
      }
    }
  }
}

/* ---- API 小工具 ---- */

async function apiSession(cid) {
  const res = await http('/api/session', { method: 'POST', body: cid ? { cid } : {} });
  must(res.status === 200 && res.json?.token, `POST /api/session（${cid || '随机 cid'}）`, res);
  return res.json;
}

/** 静默版 session（不产生断言记录；用于大批量造数据） */
async function apiSessionQuiet(cid) {
  const res = await http('/api/session', { method: 'POST', body: cid ? { cid } : {} });
  if (res.status !== 200 || !res.json?.token) throw new Error(`/api/session 失败：${res.status} ${res.text.slice(0, 200)}`);
  return res.json;
}

async function apiCreateTree(token, hostName, background) {
  const body = background ? { hostName, background } : { hostName };
  return http('/api/tree', { method: 'POST', token, body });
}

async function apiWish(treeId, token, body) {
  return http(`/api/tree/${encodeURIComponent(treeId)}/wish`, { method: 'POST', token, body });
}

async function apiTree(treeId, token) {
  return http(`/api/tree/${encodeURIComponent(treeId)}`, { token });
}

/* ------------------------------------------------------------------ *
 * 最小 CDP 客户端（连接常驻无头 Edge）
 * ------------------------------------------------------------------ */

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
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
      if (!msg.method) return;
      for (const handler of this.handlers.get(msg.method) || []) {
        if (handler.sessionId && handler.sessionId !== msg.sessionId) continue;
        try {
          handler.fn(msg.params || {});
        } catch (error) {
          console.error('[qa] event handler error:', error.message);
        }
      }
    });
  }

  ready() {
    return new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', () => reject(new Error('CDP websocket 连接失败')), { once: true });
    });
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(method, fn, sessionId = null) {
    const list = this.handlers.get(method) || [];
    list.push({ fn, sessionId });
    this.handlers.set(method, list);
  }

  once(method, timeout = 25000, sessionId = null) {
    return new Promise((resolve) => {
      const handler = {
        sessionId,
        fn: (params) => {
          const list = this.handlers.get(method) || [];
          this.handlers.set(method, list.filter((item) => item !== handler));
          clearTimeout(timer);
          resolve(params);
        },
      };
      const list = this.handlers.get(method) || [];
      list.push(handler);
      this.handlers.set(method, list);
      const timer = setTimeout(() => {
        const current = this.handlers.get(method) || [];
        this.handlers.set(method, current.filter((item) => item !== handler));
        resolve(null);
      }, timeout);
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

let cdp = null;
let sessionId = null;
let targetId = null;

async function connectBrowser() {
  const version = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`, { cache: 'no-store' }).then((res) => {
    if (!res.ok) throw new Error(`CDP /json/version 返回 ${res.status}`);
    return res.json();
  });
  console.log(`[qa] 连接常驻浏览器：${version.Browser}（CDP ${CDP_PORT}）`);
  cdp = new CDP(version.webSocketDebuggerUrl);
  await cdp.ready();
  const created = await cdp.send('Target.createTarget', { url: 'about:blank' });
  targetId = created.targetId;
  const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  sessionId = attached.sessionId;
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Network.enable', {}, sessionId);
  try {
    await cdp.send(
      'Emulation.setEmulatedMedia',
      { media: 'screen', features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] },
      sessionId
    );
  } catch (error) {
    console.warn('[qa] 无法设置 prefers-reduced-motion（继续运行）：', error.message);
  }
  cdp.on('Runtime.exceptionThrown', (params) => {
    const d = params.exceptionDetails || {};
    pageErrors.push({ phase: currentPhase, kind: 'exception', text: d.exception?.description || d.text || 'unknown' });
  }, sessionId);
  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type !== 'error') return;
    const text = (params.args || []).map((arg) => (arg.value !== undefined ? String(arg.value) : arg.description || '')).join(' ');
    pageErrors.push({ phase: currentPhase, kind: 'console.error', text });
  }, sessionId);
  cdp.on('Network.responseReceived', (params) => {
    const response = params.response || {};
    if (!response.status || response.status < 400) return;
    pageErrors.push({ phase: currentPhase, kind: `http ${response.status}`, text: response.url, status: response.status });
  }, sessionId);
  cdp.on('Network.loadingFailed', (params) => {
    if (params.canceled || /ERR_ABORTED/i.test(params.errorText || '')) return;
    pageErrors.push({ phase: currentPhase, kind: 'network', text: `${params.errorText} ${params.type || ''}` });
  }, sessionId);
}

async function evaluate(expression, { awaitPromise = true, timeout = 30000 } = {}) {
  const response = await Promise.race([
    cdp.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true, userGesture: true }, sessionId),
    sleep(timeout).then(() => {
      throw new Error(`Runtime.evaluate 超时（${timeout}ms）：${expression.slice(0, 120)}`);
    }),
  ]);
  if (response.exceptionDetails) {
    const detail = response.exceptionDetails;
    throw new Error(`页面内求值失败：${detail.exception?.description || detail.text || 'unknown'}\n表达式：${expression.slice(0, 400)}`);
  }
  const remote = response.result || {};
  if (remote.unserializableValue !== undefined) return remote.unserializableValue;
  return remote.value;
}

async function waitForExpr(expression, { timeout = 20000, interval = 120, label } = {}) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await evaluate(expression);
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(interval);
  }
  throw new Error(`等待超时（${timeout}ms）：${label || expression}${lastError ? `\n  最后错误：${lastError.message}` : ''}`);
}

async function setViewport(width, height, dpr, mobile) {
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: dpr, mobile, screenWidth: width, screenHeight: height },
    sessionId
  );
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: mobile }, sessionId);
  await sleep(350);
}

async function navigate(url) {
  const loaded = cdp.once('Page.loadEventFired', 25000, sessionId);
  await cdp.send('Page.navigate', { url }, sessionId);
  const event = await loaded;
  if (!event) throw new Error(`页面加载超时：${url}`);
}

async function shot(name) {
  const file = join(OUT_DIR, name);
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      // WebGL（SwiftShader/WARP）下等合成帧稳定再截，避免抓到空白/半帧
      await sleep(150);
      const response = await Promise.race([
        cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }, sessionId),
        sleep(30000).then(() => {
          throw new Error('页面截图超时（30s）');
        }),
      ]);
      const buffer = Buffer.from(response.data, 'base64');
      if (buffer.length < 3000) throw new Error(`截图疑似空白（${buffer.length} 字节）`);
      writeFileSync(file, buffer);
      screenshots.push(name);
      if (attempt > 1) console.log(`[qa] 截图重试成功（第 ${attempt} 次）→ .qa/${name}`);
      else console.log(`[qa] 截图 → .qa/${name}`);
      return;
    } catch (error) {
      lastError = error;
      await sleep(900);
    }
  }
  throw new Error(`截图失败：${name}（${lastError ? lastError.message : 'unknown'}）`);
}

async function expectNoHorizontalScroll(label) {
  const metrics = await evaluate(String.raw`(() => {
    const doc = document.documentElement;
    const body = document.body;
    return {
      innerWidth: window.innerWidth,
      docScrollWidth: doc ? doc.scrollWidth : 0,
      bodyScrollWidth: body ? body.scrollWidth : 0,
      innerHeight: window.innerHeight,
    };
  })()`);
  const ok = metrics.docScrollWidth <= metrics.innerWidth && metrics.bodyScrollWidth <= metrics.innerWidth + 1;
  expect(`${label} 无横向滚动`, ok, metrics);
  return ok;
}

/** 导航前注入时间线探针：揭幕开始/结束（body class）、#reveal 是否始终隐藏、是否自动开墙 */
async function installTimelineProbe() {
  const source = String.raw`(() => {
    const mark = { readyAt: performance.now(), revealAt: null, litAt: null, wallAt: null, revealShown: false, hiddenSeen: false, visibility: [] };
    window.__qaTimeline = mark;
    const noteVisibility = () => {
      const state = document.visibilityState;
      mark.visibility.push({ at: performance.now(), state });
      if (state === 'hidden') mark.hiddenSeen = true;
    };
    document.addEventListener('visibilitychange', noteVisibility);
    const noteRevealElement = () => {
      const reveal = document.getElementById('reveal');
      if (reveal && !reveal.hidden) mark.revealShown = true;
    };
    const recordWall = (wall) => {
      if (wall && !wall.hidden && mark.wallAt === null) mark.wallAt = performance.now();
    };
    const noteBody = () => {
      const body = document.body;
      if (!body) return;
      const cls = body.className;
      if (cls.includes('is-revealing') && mark.revealAt === null) mark.revealAt = performance.now();
      if (cls.includes('is-lit') && mark.litAt === null) mark.litAt = performance.now();
    };
    const tick = () => {
      try {
        noteBody();
        noteRevealElement();
        const wall = document.getElementById('wall');
        if (wall) recordWall(wall);
      } catch (error) { /* ignore */ }
      if (mark.litAt === null) setTimeout(tick, 25);
    };
    tick();
  })();`;
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source, runImmediately: false }, sessionId);
}

/* ------------------------------------------------------------------ *
 * 页面辅助
 * ------------------------------------------------------------------ */

async function clearIdentity() {
  await evaluate(String.raw`(() => { try { localStorage.clear(); } catch (error) {} return true; })()`);
}

async function setIdentity(cid, token) {
  await evaluate(String.raw`(() => {
    try {
      localStorage.setItem('tree.cid', ${JSON.stringify(cid || '')});
      localStorage.setItem('tree.token', ${JSON.stringify(token || '')});
    } catch (error) { /* ignore */ }
    return true;
  })()`);
}

async function readIdentity() {
  return evaluate(String.raw`(() => ({
    cid: localStorage.getItem('tree.cid') || '',
    token: localStorage.getItem('tree.token') || '',
  }))()`);
}

async function waitLanding() {
  await waitForExpr(
    String.raw`document.body.dataset.page === 'landing' && !document.getElementById('landing').hidden`,
    { timeout: 25000, label: '入口页（landing）渲染完成' }
  );
}

async function waitTreePage() {
  await waitForExpr(
    String.raw`document.body.dataset.page === 'tree' && !document.getElementById('tree-page').hidden`,
    { timeout: 25000, label: '树页（tree-page）渲染完成' }
  );
  await waitForExpr(String.raw`(document.getElementById('stat-total').textContent || '').trim() !== '—'`, {
    timeout: 25000,
    label: '树页总数已加载',
  });
}

async function gotoLanding() {
  await navigate(`${BASE}/`);
  await waitLanding();
}

async function gotoTree(treeId) {
  await navigate(`${BASE}/t/${treeId}`);
  await waitTreePage();
}

function clean(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

async function pageSnapshot() {
  return evaluate(String.raw`(() => {
    const g = (id) => document.getElementById(id);
    const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();
    return {
      page: document.body.dataset.page || '',
      bodyClass: document.body.className,
      phase: document.body.dataset.phase || '',
      title: document.title,
      brand: clean(g('brand-title')?.textContent),
      landingHidden: Boolean(g('landing')?.hidden),
      landingTitle: clean(g('landing-title')?.textContent),
      landingSub: clean(g('landing-sub')?.textContent),
      createBtn: clean(g('btn-create-tree')?.textContent),
      treePageHidden: Boolean(g('tree-page')?.hidden),
      heroTitle: clean(g('hero-title')?.textContent),
      heroSub: clean(g('hero-sub')?.textContent),
      heroNote: clean(g('hero-note')?.textContent),
      heroNoteHidden: Boolean(g('hero-note')?.hidden),
      heroCountdown: clean(g('hero-countdown')?.textContent),
      heroCountdownHidden: Boolean(g('hero-countdown')?.hidden),
      total: clean(g('stat-total')?.textContent),
      growth: clean(g('stat-growth')?.textContent),
      hang: clean(g('btn-hang')?.textContent),
      hangHidden: Boolean(g('btn-hang')?.hidden),
      wallBtn: clean(g('btn-wall')?.textContent),
      wallBtnHidden: Boolean(g('btn-wall')?.hidden),
      myTreeHidden: Boolean(g('my-tree-card')?.hidden),
      myTreeTitle: clean(g('my-tree-title')?.textContent),
      myTreeCount: clean(g('my-tree-count')?.textContent),
      hostBarHidden: Boolean(g('host-bar')?.hidden),
      hostBarTitle: clean(g('host-bar-title')?.textContent),
      landingErrorHidden: Boolean(g('landing-error')?.hidden),
      landingErrorMessage: clean(g('landing-error')?.textContent),
      shareDoneHidden: Boolean(g('share-done')?.hidden),
      shareLink: String(g('share-link')?.value || ''),
      shareDoneTitle: clean(g('share-done-title')?.textContent),
      shareDoneHeading: clean(g('share-done-heading')?.textContent),
      resultHidden: Boolean(g('result')?.hidden),
      resultNo: clean(g('result-no')?.textContent),
      resultWish: clean(g('result-wish')?.textContent),
      resultKicker: clean(document.querySelector('#result .result-kicker')?.textContent),
      plantBtn: clean(g('btn-plant')?.textContent),
      composerHidden: Boolean(g('composer')?.hidden),
      composerQuota: clean(g('composer-quota')?.textContent),
      wallHidden: Boolean(g('wall')?.hidden),
      wallTitle: clean(g('wall-title')?.textContent),
      wallCount: clean(g('wall-count')?.textContent),
      wallKicker: clean(g('wall-kicker')?.textContent),
      toastHidden: Boolean(g('toast')?.hidden),
      toast: clean(g('toast')?.textContent),
    };
  })()`);
}

function treeTitleOf(snapshot) {
  return `${snapshot.brand} ${snapshot.heroTitle} ${snapshot.title}`;
}

/** 读取 TreeScene 的公开状态（主题 / 树形 / 3D 环绕 / 揭幕） */
async function readSceneInfo() {
  return evaluate(String.raw`(() => {
    const s = window.__treeScene;
    if (!s) return { exists: false };
    const shape = s.variant && s.variant.shape ? s.variant.shape : {};
    return {
      exists: true,
      mode: s.mode || '',
      themeId: (s.theme && s.theme.id) || '',
      tiers: shape.tiers,
      radius: shape.radius,
      orbitEnabled: Boolean(s.orbit && s.orbit.enabled),
      orbitPaused: Boolean(s.orbit && s.orbit.paused),
      orbitYaw: s.orbit ? Number(s.orbit.yaw) : null,
      revealShort: s.reveal ? Boolean(s.reveal.short) : null,
      revealDuration: s.reveal ? Number(s.reveal.duration) : null,
      hasReveal: Boolean(s.reveal),
      background: s.background || null,
    };
  })()`);
}

async function waitScene() {
  await waitForExpr(String.raw`Boolean(window.__treeScene && window.__treeScene.theme)`, {
    timeout: 20000,
    label: 'TreeScene 已创建（theme 可读）',
  });
}

/** 读取「拖动旋转 · 双击回正」提示状态 */
async function readOrbitHint() {
  return evaluate(String.raw`(() => {
    const node = document.getElementById('orbit-hint');
    if (!node) return { exists: false };
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return {
      exists: true,
      hidden: Boolean(node.hidden),
      text: (node.textContent || '').trim(),
      display: style.display,
      visible: !node.hidden && style.display !== 'none' && style.visibility !== 'hidden' && rect.height > 0,
    };
  })()`);
}

/** 读取点亮后手写体 Merry Christmas 覆盖层状态 */
async function readGreeting() {
  return evaluate(String.raw`(() => {
    const s = window.__treeScene;
    const canvas = document.querySelector('.tree-greeting');
    const opacity = s && s._greet ? Number(s._greet.opacity || 0) : null;
    return {
      scene: Boolean(s),
      canvas: Boolean(canvas),
      tag: canvas ? canvas.tagName.toLowerCase() : null,
      opacity,
      width: canvas ? canvas.width : 0,
      height: canvas ? canvas.height : 0,
    };
  })()`);
}

/** 读取树页头部/倒计时/揭幕层/祝福墙状态 */
async function readChrome() {
  return evaluate(String.raw`(() => {
    const q = (id) => document.getElementById(id);
    const text = (id) => ((q(id) && q(id).textContent) || '').trim();
    return {
      heroSub: text('hero-sub'),
      heroNote: { hidden: q('hero-note') ? Boolean(q('hero-note').hidden) : null, text: text('hero-note') },
      heroCountdown: { hidden: q('hero-countdown') ? Boolean(q('hero-countdown').hidden) : null, text: text('hero-countdown') },
      topbar: text('topbar-phase'),
      revealHidden: q('reveal') ? Boolean(q('reveal').hidden) : null,
      skipHidden: q('btn-skip-reveal') ? Boolean(q('btn-skip-reveal').hidden) : null,
      skipVisible: (() => {
        const node = q('btn-skip-reveal');
        if (!node) return null;
        return Boolean(!node.hidden && node.offsetParent !== null && getComputedStyle(node).display !== 'none');
      })(),
      wallHidden: q('wall') ? Boolean(q('wall').hidden) : null,
      isRevealing: document.body.classList.contains('is-revealing'),
      isLit: document.body.classList.contains('is-lit'),
    };
  })()`);
}

/** 读取点亮态挂饰名字标签 */
async function readLabels() {
  return evaluate(String.raw`(() => {
    const wrap = document.getElementById('ornament-labels');
    const nodes = Array.from(document.querySelectorAll('.ornament-label')).filter((node) => !node.hidden);
    const labels = nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        text: (node.textContent || '').trim(),
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        opacity: Number(getComputedStyle(node).opacity || 1),
      };
    });
    return { exists: Boolean(wrap), hidden: wrap ? Boolean(wrap.hidden) : null, count: labels.length, labels };
  })()`);
}

/** 读取建树页背景选择器 */
async function readBackgroundPicker() {
  return evaluate(String.raw`(() => {
    const wrap = document.getElementById('landing-bg');
    if (!wrap) return { exists: false };
    const options = Array.from(wrap.querySelectorAll('.bg-option')).map((node) => ({
      id: node.dataset.bg || '',
      active: node.classList.contains('is-active'),
      checked: node.getAttribute('aria-checked'),
      label: (node.querySelector('.bg-name')?.textContent || '').trim(),
    }));
    return {
      exists: true,
      count: options.length,
      ids: options.map((option) => option.id),
      activeId: (options.find((option) => option.active) || {}).id || '',
      options,
    };
  })()`);
}

async function clickBackgroundOption(id) {
  const clicked = await evaluate(String.raw`(() => {
    const target = document.querySelector('#landing-bg .bg-option[data-bg="' + ${JSON.stringify(id)} + '"]');
    if (!target) return false;
    target.click();
    return true;
  })()`);
  await sleep(200);
  return clicked;
}

/** 读取 WebGL 场景里的雪花量（大雪花 uDim / 小雪花 uOpacity），用于暗态背景断言 */
async function readSnowState() {
  return evaluate(String.raw`(() => {
    const world = window.__treeScene && window.__treeScene.world;
    const scene = world ? world.scene : null;
    if (!scene) return { ok: false };
    const cfg = (world && world.CONFIG) || {};
    const snow = cfg.snow || {};
    const snowCounts = new Set([snow.count, snow.mobileCount].filter((value) => Number.isFinite(value)));
    const big = [];
    const soft = [];
    scene.traverse((obj) => {
      if (!obj.isPoints || !obj.material || !obj.material.uniforms) return;
      const uniforms = obj.material.uniforms;
      const count = obj.geometry && obj.geometry.attributes && obj.geometry.attributes.position
        ? obj.geometry.attributes.position.count
        : 0;
      if (uniforms.uDim) big.push(Number(uniforms.uDim.value || 0));
      if (uniforms.uOpacity) soft.push({ count, opacity: Number(uniforms.uOpacity.value || 0) });
    });
    const snowOpacity = soft.filter((item) => snowCounts.has(item.count)).map((item) => item.opacity);
    return { ok: true, snowCounts: Array.from(snowCounts), bigFlakeDim: big, smallSnowOpacity: snowOpacity };
  })()`);
}

/** 读取挂饰小卡片状态 */
async function readWishCard() {
  return evaluate(String.raw`(() => {
    const card = document.getElementById('wish-card');
    const visible = Boolean(card && !card.hidden);
    const text = (id) => {
      const node = document.getElementById(id);
      return node ? (node.textContent || '').trim() : '';
    };
    return {
      exists: Boolean(card),
      visible,
      name: visible ? text('wish-pop-name') : '',
      text: visible ? text('wish-pop-text') : '',
      date: visible ? text('wish-pop-date') : '',
      visibleCount: document.querySelectorAll('#wish-card:not([hidden])').length,
      wallHidden: document.getElementById('wall') ? Boolean(document.getElementById('wall').hidden) : null,
    };
  })()`);
}

/* ------------------------------------------------------------------ *
 * A0：点亮前服务启动 + API 基础契约
 * ------------------------------------------------------------------ */

async function phaseApiBasics() {
  phase('A0 · 点亮前服务启动 + API 基础契约');
  const health = await waitHealth();
  expect('/api/health phase = growing', health.phase === 'growing', health.phase);
  expect('/api/health 含 trees=0、wishes=0', health.trees === 0 && health.wishes === 0, health);

  const missing = await http('/api/tree/aaaaaaaa');
  expect('GET /api/tree/<不存在> → 404 NOT_FOUND', missing.status === 404 && missing.json?.error?.code === 'NOT_FOUND', missing.status);

  const noAuth = await http('/api/tree', { method: 'POST', body: { hostName: '小粉' } });
  expect('未带 token POST /api/tree → 401 UNAUTHORIZED', noAuth.status === 401 && noAuth.json?.error?.code === 'UNAUTHORIZED', noAuth.status);

  const myNoAuth = await http('/api/my');
  expect('未带 token GET /api/my → 401', myNoAuth.status === 401, myNoAuth.status);

  const probeSession = await apiSession('qaprobe' + '0'.repeat(24));
  const bad1 = await apiCreateTree(probeSession.token, '');
  expect('种树名字为空 → 400 BAD_INPUT', bad1.status === 400 && bad1.json?.error?.code === 'BAD_INPUT', bad1.status);
  const bad2 = await apiCreateTree(probeSession.token, '一二三四五六七八九十一二三');
  expect('种树名字超 12 字 → 400 BAD_INPUT', bad2.status === 400 && bad2.json?.error?.code === 'BAD_INPUT', bad2.status);
}

/* ------------------------------------------------------------------ *
 * A1：入口种树 → 分享链接 → 自己的树
 * ------------------------------------------------------------------ */

async function phasePlantTree() {
  phase('A1 · 入口种树 → 分享链接 → 自己的树');
  await setViewport(390, 844, 2, true);
  await clearIdentity();
  await gotoLanding();
  // 等 landing 的装饰挂饰（tree.setOrnaments(demo)）画出来再截图
  await sleep(750);

  const landing = await pageSnapshot();
  must(landing.page === 'landing' && !landing.landingHidden, '入口页可见（data-page=landing）', landing.page);
  expect('入口标题为「种一棵我的圣诞树」', /种一棵.*我的圣诞树/.test(landing.landingTitle), landing.landingTitle);
  expect('入口副标题提到「分享给朋友」', /分享给朋友|他们也能种/.test(landing.landingSub), landing.landingSub);
  expect('入口有「种一棵我的树」按钮', /种一棵我的树/.test(landing.createBtn), landing.createBtn);
  const nameHint = await evaluate(String.raw`(() => {
    const label = document.querySelector('label[for="landing-name"]');
    const input = document.getElementById('landing-name');
    return { label: (label?.textContent || '').trim(), placeholder: (input?.placeholder || '').trim() };
  })()`);
  expect('名字输入框提示会出现在标题里', /名字|标题/.test(`${nameHint.label} ${nameHint.placeholder}`), nameHint);
  expect('未种树时「我的树」卡片隐藏', landing.myTreeHidden === true, landing.myTreeHidden);
  await expectNoHorizontalScroll('入口页（390×844）');
  await shot('qa-01-landing-mobile.png');

  await setViewport(1280, 800, 1, false);
  await sleep(700);
  await expectNoHorizontalScroll('入口页（1280×800）');
  await shot('qa-02-landing-desktop.png');
  await setViewport(390, 844, 2, true);
  await sleep(500);

  // 建树页背景选择器：默认 galaxy、点击可切换、入口预览同步
  const picker0 = await readBackgroundPicker();
  must(picker0.exists, '建树页有 #landing-bg 背景选择器', picker0);
  expect(
    '背景选择器有 4 个选项（galaxy/fireplace/forest/lake）',
    picker0.count === 4 && picker0.ids.join(',') === 'galaxy,fireplace,forest,lake',
    picker0
  );
  expect(
    '背景选择器默认选中 galaxy',
    picker0.activeId === 'galaxy' && (picker0.options.find((option) => option.id === 'galaxy') || {}).checked === 'true',
    picker0
  );
  const previews = await evaluate(String.raw`(() => Array.from(document.querySelectorAll('#landing-bg .bg-option')).map((btn) => ({
    id: btn.dataset.bg || '',
    image: getComputedStyle(btn.querySelector('.bg-preview')).backgroundImage || '',
  })))()`);
  for (const id of ['galaxy', 'fireplace', 'forest', 'lake']) {
    const preview = previews.find((item) => item.id === id);
    expect(
      `${id} 缩略图指向新图 /img/backgrounds/${id}-thumb.jpg`,
      Boolean(preview && preview.image.includes(`/img/backgrounds/${id}-thumb.jpg`)),
      preview
    );
    const asset = await fetch(`${BASE}/img/backgrounds/${id}-thumb.jpg`);
    expect(`${id} 缩略图文件可访问（200 + 图片）`, asset.ok && /image\//.test(asset.headers.get('content-type') || ''), {
      status: asset.status,
      type: asset.headers.get('content-type'),
    });
  }
  // 四套背景缩略图对比图（仅 QA 临时 DOM，不改 public）
  await evaluate(String.raw`(() => {
    const old = document.getElementById('qa-bg-compare');
    if (old) old.remove();
    const wrap = document.createElement('div');
    wrap.id = 'qa-bg-compare';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#05070b;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:6px;padding:6px;box-sizing:border-box';
    for (const id of ['galaxy', 'fireplace', 'forest', 'lake']) {
      const cell = document.createElement('div');
      cell.style.cssText = 'position:relative;overflow:hidden;border-radius:10px;background:#000';
      const img = document.createElement('img');
      img.src = '/img/backgrounds/' + id + '.png';
      img.alt = id;
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block';
      cell.appendChild(img);
      const label = document.createElement('span');
      label.textContent = id;
      label.style.cssText = 'position:absolute;left:10px;bottom:8px;color:#fff;font:600 13px/1 sans-serif;letter-spacing:.08em;text-shadow:0 1px 6px #000';
      cell.appendChild(label);
      wrap.appendChild(cell);
    }
    document.body.appendChild(wrap);
    return true;
  })()`);
  await sleep(700);
  await shot('qa-25-bg-compare-mobile.png');
  await evaluate(String.raw`(() => { const node = document.getElementById('qa-bg-compare'); if (node) node.remove(); return true; })()`);
  await clickBackgroundOption('fireplace');
  const pickerFire = await readBackgroundPicker();
  expect(
    '点「壁炉」后 is-active 切换到 fireplace',
    pickerFire.activeId === 'fireplace' && (pickerFire.options.find((option) => option.id === 'fireplace') || {}).active === true,
    pickerFire
  );
  const previewScene = await readSceneInfo();
  expect('入口树场景预览背景同步 fireplace', previewScene.background === 'fireplace', previewScene);
  await clickBackgroundOption('galaxy');
  expect('切回 galaxy 生效', (await readBackgroundPicker()).activeId === 'galaxy');

  await evaluate(String.raw`(() => {
    const input = document.getElementById('landing-name');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(OWNER_NAME)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await evaluate(String.raw`document.getElementById('btn-create-tree').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('share-done').hidden`, { timeout: 20000, label: '种树成功：分享完成层出现' });
  await sleep(700);

  const shared = await pageSnapshot();
  must(shared.shareDoneHidden === false, '种树成功后出现分享完成层', shared.shareDoneHidden);
  expect('分享层大标题是树名「小粉的圣诞树」', /小粉的圣诞树/.test(shared.shareDoneHeading), shared.shareDoneHeading);
  expect('分享层副标题提示「发给朋友 / 写祝福」', /发给朋友|写祝福/.test(shared.shareDoneTitle), shared.shareDoneTitle);
  expect('分享链接为 /t/<8 位 base36>', /\/t\/[a-z0-9]{8}$/.test(shared.shareLink), shared.shareLink);
  const treeAId = (shared.shareLink.match(/\/t\/([a-z0-9]{8})$/) || [])[1];
  must(treeAId && TREE_ID_RE.test(treeAId), '从分享层拿到 treeId', treeAId);
  expect('分享链接是只读输入框', await evaluate(String.raw`Boolean(document.getElementById('share-link').readOnly)`));
  expect('分享层有「复制」与「打开我的树」按钮', await evaluate(String.raw`Boolean(document.getElementById('btn-copy-share')) && Boolean(document.getElementById('btn-share-open-tree'))`));
  expect('分享层有复制提示（复制 / 长按）', /复制|长按/.test(await evaluate(String.raw`(document.getElementById('share-done-hint')?.textContent || '')`)));
  await expectNoHorizontalScroll('分享完成层（390×844）');
  await shot('qa-03-share-done-mobile.png');

  const ownerIdentity = await readIdentity();
  must(ownerIdentity.token && ownerIdentity.cid, '种树后浏览器持有身份（cid+token）', ownerIdentity);

  const duplicate = await apiCreateTree(ownerIdentity.token, '另一个名字');
  must(duplicate.status === 409, '同 cid 再次 POST /api/tree → 409', duplicate.status);
  expect('重复种树 error.code = TREE_EXISTS', duplicate.json?.error?.code === 'TREE_EXISTS', duplicate.json?.error);
  expect('TREE_EXISTS 带回已有树 id', duplicate.json?.error?.tree?.id === treeAId, duplicate.json?.error?.tree);
  expect('TREE_EXISTS 带回 sharePath', duplicate.json?.error?.sharePath === `/t/${treeAId}`, duplicate.json?.error?.sharePath);

  const my = await http('/api/my', { token: ownerIdentity.token });
  expect('GET /api/my 返回刚种的树（isOwner=true）', my.status === 200 && my.json?.tree?.id === treeAId && my.json?.tree?.isOwner === true, my.json);
  const emptyTree = await apiTree(treeAId, ownerIdentity.token);
  expect(
    'GET /api/tree/<id>（树主）total=0、wishes=null',
    emptyTree.status === 200 && emptyTree.json?.tree?.total === 0 && emptyTree.json?.wishes === null,
    emptyTree.json
  );
  expect('树 A 建树回包/详情 background = galaxy（默认）', emptyTree.json?.tree?.background === 'galaxy', emptyTree.json?.tree?.background);

  await evaluate(String.raw`document.getElementById('btn-share-open-tree').click(), true`);
  await waitTreePage();
  const ownerView = await pageSnapshot();
  expect('打开自己的树：host-bar 可见', ownerView.hostBarHidden === false, ownerView.hostBarHidden);
  const ownerScene = await readSceneInfo();
  expect('树页 scene.background 与 tree.background 一致（galaxy）', ownerScene.background === 'galaxy', ownerScene);
  expect('自己树上 host-bar 标题是「这是你的树」', /你的树/.test(ownerView.hostBarTitle), ownerView.hostBarTitle);
  expect('树页标题含「小粉的圣诞树」', /小粉的圣诞树/.test(treeTitleOf(ownerView)), treeTitleOf(ownerView));
  expect('树页 CTA「挂一个祝福」', /挂一个祝福/.test(ownerView.hang), ownerView.hang);
  expect('树页总数 = 0', ownerView.total === '0', ownerView.total);
  const growingChrome = await readChrome();
  expect(
    '左下 hero 倒计时精确到秒（含「秒」）',
    growingChrome.heroCountdown.hidden === false && /秒/.test(growingChrome.heroCountdown.text),
    growingChrome.heroCountdown
  );
  await sleep(1200);
  const growingChrome2 = await readChrome();
  let countdownAfter = growingChrome2.heroCountdown.text;
  const countdownDeadline = Date.now() + 5000;
  while (countdownAfter === growingChrome.heroCountdown.text && Date.now() < countdownDeadline) {
    await sleep(400);
    countdownAfter = (await readChrome()).heroCountdown.text;
  }
  expect(
    '倒计时在走（≤5s 内文本变化）',
    countdownAfter !== growingChrome.heroCountdown.text,
    { before: growingChrome.heroCountdown.text, after: countdownAfter }
  );
  expect(
    '右上角 growing 恒为「2026 · 平安夜」且不含「距点亮」',
    growingChrome2.topbar === '2026 · 平安夜' && !/距点亮/.test(growingChrome2.topbar),
    growingChrome2.topbar
  );
  expect('growing hero 副标题不以句号结尾', !/[。]$/.test(growingChrome2.heroSub), growingChrome2.heroSub);
  if (!growingChrome2.heroNote.hidden) {
    expect('growing 可见 hero-note 不以句号结尾', !/[。]$/.test(growingChrome2.heroNote.text), growingChrome2.heroNote);
  }
  const growingLabels = await readLabels();
  expect('growing 时名字标签隐藏', growingLabels.exists === false || growingLabels.hidden === true, growingLabels);
  await expectNoHorizontalScroll('自己的树页（390×844）');
  await shot('qa-04-tree-owner-mobile.png');

  return { treeAId, ownerIdentity, ownerCid: ownerIdentity.cid };
}

/* ------------------------------------------------------------------ *
 * A2：朋友打开链接写祝福 + 二次被拦 + result CTA 种自己的树
 * ------------------------------------------------------------------ */

async function phaseFriendFlow(treeAId) {
  phase('A2 · 朋友打开树页写祝福 → 第二次被拦 → 我也种一棵树');
  await clearIdentity();
  await gotoTree(treeAId);

  const visitor = await pageSnapshot();
  expect('访客视角 host-bar 隐藏（不是我的树）', visitor.hostBarHidden === true, visitor.hostBarHidden);
  expect('访客看到树标题含「小粉的圣诞树」', /小粉的圣诞树/.test(treeTitleOf(visitor)), treeTitleOf(visitor));
  expect('访客 CTA「挂一个祝福」可见', /挂一个祝福/.test(visitor.hang) && visitor.hangHidden === false, visitor.hang);
  expect('访客树页总数 = 0', visitor.total === '0', visitor.total);
  await expectNoHorizontalScroll('访客树页（390×844）');
  await shot('qa-05-tree-visitor-mobile.png');

  await evaluate(String.raw`document.getElementById('btn-hang').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('composer').hidden`, { timeout: 10000, label: 'composer 打开' });
  await sleep(700);
  const composer = await pageSnapshot();
  expect('composer 已打开', composer.composerHidden === false);
  expect('composer 配额文案「每棵树，每人只能写 1 个祝福」', /每棵树.*每人.*1\s*个祝福/.test(composer.composerQuota), composer.composerQuota);
  await evaluate(String.raw`(() => {
    const wish = ${JSON.stringify(FRIEND_WISH)};
    const name = ${JSON.stringify(FRIEND_NAME)};
    const ta = document.getElementById('wish-input');
    const ni = document.getElementById('name-input');
    const setTA = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    const setIN = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setTA.call(ta, wish);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    setIN.call(ni, name);
    ni.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await expectNoHorizontalScroll('composer（390×844）');
  await shot('qa-06-composer-mobile.png');

  await evaluate(String.raw`document.getElementById('btn-submit').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('result').hidden`, { timeout: 20000, label: '朋友挂上祝福后 result 页出现' });
  await sleep(1200);
  const result = await pageSnapshot();
  must(result.resultWish === FRIEND_WISH, 'result 页显示朋友刚写的祝福', result.resultWish);
  expect('result 页序号「第 1 个祝福」', result.resultNo === '1', result.resultNo);
  expect('result 页 kicker「祝福已封存」', /祝福已封存/.test(result.resultKicker), result.resultKicker);
  expect('result 页出现「我也种一棵树」CTA', /我也种一棵树/.test(result.plantBtn), result.plantBtn);
  expect('提交后无错误 toast', result.toastHidden === true || result.toast === '', result.toast);
  await expectNoHorizontalScroll('result（390×844）');
  await shot('qa-07-result-friend-mobile.png');

  // 多树版分享卡：点「保存我的祝福卡」→ #share-img 1080×1440，内容含该树 title + 「第 1 个祝福 · 已封存」
  await evaluate(String.raw`(() => {
    window.__qaFillTexts = [];
    if (!window.__qaFillHooked) {
      window.__qaFillHooked = true;
      const proto = CanvasRenderingContext2D.prototype;
      const original = proto.fillText;
      proto.fillText = function (text, ...rest) {
        try { window.__qaFillTexts.push(String(text)); } catch (err) { /* ignore */ }
        return original.call(this, text, ...rest);
      };
    }
    return true;
  })()`);
  await evaluate(String.raw`document.getElementById('btn-share-card').click(), true`);
  await waitForExpr(
    String.raw`(() => { const img = document.getElementById('share-img'); return !document.getElementById('share-modal').hidden && img && img.naturalWidth === 1080 && img.naturalHeight === 1440; })()`,
    { timeout: 20000, label: '分享卡弹窗打开且图片为 1080×1440' }
  );
  const shareCard = await evaluate(String.raw`(() => {
    const img = document.getElementById('share-img');
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      srcPrefix: (img.src || '').slice(0, 22),
      texts: (window.__qaFillTexts || []).join(''),
    };
  })()`);
  must(shareCard.width === 1080 && shareCard.height === 1440, '分享卡尺寸 = 1080×1440', `${shareCard.width}×${shareCard.height}`);
  expect('分享卡为 data URL（可长按保存）', shareCard.srcPrefix.startsWith('data:image/'), shareCard.srcPrefix);
  must(shareCard.texts.includes('小粉的圣诞树'), '分享卡内容包含该树 title「小粉的圣诞树」', shareCard.texts.slice(0, 400));
  must(shareCard.texts.includes('第 1 个祝福'), '分享卡内容包含「第 1 个祝福 · 已封存」', shareCard.texts.slice(0, 400));
  expect('分享卡含「已封存」状态', /已封存/.test(shareCard.texts), shareCard.texts.slice(0, 200));
  await expectNoHorizontalScroll('分享卡弹窗（390×844）');
  await shot('qa-16-share-card-mobile.png');
  await evaluate(String.raw`document.querySelector('#share-modal [data-close]').click(), true`);
  await waitForExpr(String.raw`document.getElementById('share-modal').hidden`, { timeout: 5000, label: '关闭分享卡弹窗' });
  await sleep(300);

  const friendIdentity = await readIdentity();
  must(friendIdentity.token, '朋友已有身份 token', friendIdentity.token?.slice(0, 10));

  const friendTree = await apiTree(treeAId, friendIdentity.token);
  expect('朋友 GET 树：mine 含自己刚写的祝福', friendTree.status === 200 && friendTree.json?.mine?.[0]?.wish === FRIEND_WISH, friendTree.json?.mine);
  expect('朋友 GET 树：wishes 仍为 null（点亮前）', friendTree.json?.wishes === null, friendTree.json?.wishes);
  expect('朋友 GET 树：ornaments 不含 wish/name', (friendTree.json?.ornaments || []).every((o) => !('wish' in o) && !('name' in o)));
  const second = await apiWish(treeAId, friendIdentity.token, { wish: '第二个祝福应该被拦', shape: 'ball', color: 'gold' });
  expect('同一 cid 对同一棵树第二次写 → 409', second.status === 409, second.status);
  expect('第二次写 error.code = LIMIT_REACHED', second.json?.error?.code === 'LIMIT_REACHED', second.json?.error);
  expect('第二次写文案「每棵树每人只能写 1 个祝福」', /每棵树.*每人.*1\s*个祝福/.test(second.json?.error?.message || ''), second.json?.error);

  await evaluate(String.raw`document.getElementById('btn-plant').click(), true`);
  await waitLanding();
  await sleep(500);
  const landing2 = await pageSnapshot();
  expect('点「我也种一棵树」回到入口', landing2.page === 'landing' && !landing2.landingHidden, landing2.page);
  expect('朋友还没种过树：入口显示种树表单（我的树卡片隐藏）', landing2.myTreeHidden === true, landing2.myTreeHidden);
  await evaluate(String.raw`(() => {
    const input = document.getElementById('landing-name');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(FRIEND_NAME)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  // 朋友这次选「壁炉」背景建树，验证 UI 选择器传参
  await clickBackgroundOption('fireplace');
  await evaluate(String.raw`document.getElementById('btn-create-tree').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('share-done').hidden`, { timeout: 20000, label: '朋友种树成功：分享层出现' });
  await sleep(600);
  const friendShared = await pageSnapshot();
  expect('朋友种树成功后分享层链接为 /t/<8 位>', /\/t\/[a-z0-9]{8}$/.test(friendShared.shareLink), friendShared.shareLink);
  const treeBId = (friendShared.shareLink.match(/\/t\/([a-z0-9]{8})$/) || [])[1];
  must(treeBId && TREE_ID_RE.test(treeBId) && treeBId !== treeAId, '拿到第二棵树 treeId 且与第一棵不同', treeBId);
  const friendMyTree = await http('/api/my', { token: friendIdentity.token });
  expect('朋友树 B 的 background = fireplace（UI 选择器传参生效）', friendMyTree.json?.tree?.background === 'fireplace', friendMyTree.json?.tree);

  const friendDuplicate = await apiCreateTree(friendIdentity.token, '再种一棵');
  expect('朋友同 cid 再建树 → 409 TREE_EXISTS', friendDuplicate.status === 409 && friendDuplicate.json?.error?.code === 'TREE_EXISTS', friendDuplicate.status);
  expect('TREE_EXISTS 带回的是朋友自己的树', friendDuplicate.json?.error?.tree?.id === treeBId, friendDuplicate.json?.error?.tree);

  await gotoLanding();
  await waitForExpr(String.raw`!document.getElementById('my-tree-card').hidden`, { timeout: 15000, label: '已种树后入口显示「我的树」卡片' });
  const myCard = await pageSnapshot();
  expect('「我的树」卡片标题含「阿橘的圣诞树」', /阿橘的圣诞树/.test(myCard.myTreeTitle), myCard.myTreeTitle);
  expect('「我的树」卡片有祝福数文案', /祝福/.test(myCard.myTreeCount), myCard.myTreeCount);
  // 已有树时入口大标题/副标题切换成「我的圣诞树」版本（无树时才是「种一棵我的圣诞树」）
  expect('已有树时入口大标题为「我的圣诞树」', myCard.landingTitle === '我的圣诞树', myCard.landingTitle);
  expect('已有树时入口副标题为「把链接发给朋友…」', /把链接发给朋友/.test(myCard.landingSub) && /在你的树上写祝福/.test(myCard.landingSub), myCard.landingSub);
  await expectNoHorizontalScroll('入口「我的树」（390×844）');
  await shot('qa-08-my-tree-mobile.png');

  await evaluate(String.raw`document.getElementById('btn-open-my-tree').click(), true`);
  await waitTreePage();
  const treeBView = await pageSnapshot();
  expect('打开自己的第二棵树：host-bar 可见', treeBView.hostBarHidden === false, treeBView.hostBarHidden);
  const treeBScene = await readSceneInfo();
  expect('树 B 树页 scene.background = fireplace', treeBScene.background === 'fireplace', treeBScene);
  expect('第二棵树标题含「阿橘的圣诞树」', /阿橘的圣诞树/.test(treeTitleOf(treeBView)), treeTitleOf(treeBView));
  await expectNoHorizontalScroll('第二棵树（390×844）');
  await shot('qa-09-treeB-owner-mobile.png');

  const friendMy = await http('/api/my', { token: friendIdentity.token });
  expect('朋友 GET /api/my 返回第二棵树', friendMy.status === 200 && friendMy.json?.tree?.id === treeBId, friendMy.json);

  return { treeBId, friendIdentity, friendCid: friendIdentity.cid };
}

/* ------------------------------------------------------------------ *
 * A3：两棵树隔离 + 点亮前可见性（API + DOM）
 * ------------------------------------------------------------------ */

async function phaseIsolation(treeAId, treeBId, owner, friend) {
  phase('A3 · 两棵树数据隔离 + 点亮前可见性（API 原始 JSON + DOM）');

  const crowd = [];
  for (let i = 0; i < CROWD_WISHES.length; i += 1) {
    const session = await apiSession(CROWD_CIDS[i]);
    const created = await apiWish(treeAId, session.token, {
      wish: CROWD_WISHES[i],
      name: CROWD_NAMES[i],
      shape: ['ball', 'star', 'bell', 'candy', 'snowflake'][i % 5],
      color: ['gold', 'ice', 'pearl', 'rose', 'pine', 'crimson'][i % 6],
    });
    must(created.status === 201, `路人 ${CROWD_NAMES[i]} 在树 A 写祝福成功`, `${created.status} ${created.text.slice(0, 200)}`);
    crowd.push({ cid: CROWD_CIDS[i], token: session.token, ornament: created.json.ornament });
  }
  for (let i = 0; i < TREE_B_WISHES.length; i += 1) {
    const person = crowd[i];
    const created = await apiWish(treeBId, person.token, {
      wish: TREE_B_WISHES[i],
      name: TREE_B_NAMES[i],
      shape: ['star', 'bell'][i],
      color: ['ice', 'rose'][i],
    });
    must(created.status === 201, `路人 ${TREE_B_NAMES[i]} 在树 B 写祝福成功`, `${created.status} ${created.text.slice(0, 200)}`);
  }

  const treeA = await apiTree(treeAId, owner.ownerIdentity.token);
  const treeB = await apiTree(treeBId, friend.friendIdentity.token);
  expect('树 A 总祝福数 = 7（朋友 1 + 路人 6）', treeA.json?.tree?.total === 7, treeA.json?.tree?.total);
  expect('树 B 总祝福数 = 2（路人 2）', treeB.json?.tree?.total === 2, treeB.json?.tree?.total);
  expect('树 A（树主视角）mine 为空（树主没写过）', Array.isArray(treeA.json?.mine) && treeA.json.mine.length === 0, treeA.json?.mine);
  expect('树 B（朋友=树主视角）mine 为空', Array.isArray(treeB.json?.mine) && treeB.json.mine.length === 0, treeB.json?.mine);

  const rawA = treeA.text;
  const rawB = treeB.text;
  expect('树 A 原始 JSON 不含树 B 的祝福文本', TREE_B_WISHES.every((wish) => !rawA.includes(wish)));
  expect('树 B 原始 JSON 不含树 A 的祝福文本', CROWD_WISHES.every((wish) => !rawB.includes(wish)) && !rawB.includes(FRIEND_WISH));
  expect(
    '树 A 原始 JSON 不含任何他人 wish/name（点亮前）',
    [...CROWD_WISHES, FRIEND_WISH].every((wish) => !rawA.includes(wish)) && [...CROWD_NAMES, FRIEND_NAME].every((name) => !rawA.includes(name))
  );
  expect('树 A ornaments 不含 wish/name 字段', (treeA.json?.ornaments || []).every((o) => !('wish' in o) && !('name' in o)));
  expect('树 B ornaments 不含 wish/name 字段', (treeB.json?.ornaments || []).every((o) => !('wish' in o) && !('name' in o)));

  const friendViewA = await apiTree(treeAId, friend.friendIdentity.token);
  expect('朋友在树 A 的 mine 只有自己 1 条', friendViewA.json?.mine?.length === 1 && friendViewA.json.mine[0].wish === FRIEND_WISH, friendViewA.json?.mine);

  await setIdentity(friend.friendCid, friend.friendIdentity.token);
  await gotoTree(treeAId);
  await evaluate(String.raw`document.getElementById('btn-hang').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('wall').hidden`, { timeout: 10000, label: '朋友打开树 A 祝福墙' });
  await waitForExpr(String.raw`document.querySelectorAll('#wall-grid .wish-card:not(.is-skeleton)').length >= 7`, { timeout: 15000, label: '树 A 祝福墙 7 张卡片' });
  await sleep(400);
  const friendWall = await evaluate(String.raw`(() => {
    const cards = Array.from(document.querySelectorAll('#wall-grid .wish-card'));
    const mine = cards.filter((card) => card.classList.contains('is-mine'));
    const locked = cards.filter((card) => card.classList.contains('is-locked'));
    return {
      count: cards.length,
      mineCount: mine.length,
      lockedCount: locked.length,
      mineWish: mine[0] ? (mine[0].querySelector('.wish-text')?.textContent || '').trim() : '',
      gridText: document.getElementById('wall-grid').textContent || '',
      bodyText: document.body.innerText || '',
      wallCount: (document.getElementById('wall-count')?.textContent || '').trim(),
    };
  })()`);
  expect('朋友墙：7 张卡片、1 张本人、6 张锁定', friendWall.count === 7 && friendWall.mineCount === 1 && friendWall.lockedCount === 6, friendWall);
  expect('朋友墙：本人卡片可读（自己的祝福）', friendWall.mineWish === FRIEND_WISH, friendWall.mineWish);
  expect('朋友墙：DOM 不出现他人的祝福文本', CROWD_WISHES.every((wish) => !friendWall.gridText.includes(wish)) && !friendWall.gridText.includes(OWNER_WISH), friendWall.gridText.slice(0, 200));
  expect('朋友墙：DOM 不出现他人名字', CROWD_NAMES.every((name) => !friendWall.bodyText.includes(name)), friendWall.bodyText.slice(0, 200));
  await expectNoHorizontalScroll('树 A 祝福墙（朋友视角 390×844）');
  await shot('qa-10-wall-growing-mobile.png');
  await evaluate(String.raw`document.getElementById('btn-wall-back').click(), true`);
  await waitForExpr(String.raw`document.getElementById('wall').hidden`, { timeout: 8000, label: '关闭树 A 祝福墙' });

  await setIdentity(owner.ownerCid, owner.ownerIdentity.token);
  await gotoTree(treeAId);
  await evaluate(String.raw`document.getElementById('btn-wall').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('wall').hidden`, { timeout: 10000, label: '树主打开祝福墙' });
  await waitForExpr(String.raw`document.querySelectorAll('#wall-grid .wish-card:not(.is-skeleton)').length >= 7`, { timeout: 15000, label: '树主祝福墙 7 张卡片' });
  await sleep(400);
  const ownerWall = await evaluate(String.raw`(() => {
    const cards = Array.from(document.querySelectorAll('#wall-grid .wish-card'));
    return {
      count: cards.length,
      lockedCount: cards.filter((card) => card.classList.contains('is-locked')).length,
      bodyText: document.body.innerText || '',
      gridText: document.getElementById('wall-grid').textContent || '',
    };
  })()`);
  expect('树主墙：7 张全部锁定（树主也看不到别人的）', ownerWall.count === 7 && ownerWall.lockedCount === 7, ownerWall);
  expect(
    '树主墙：DOM 不出现他人祝福/名字',
    [...CROWD_WISHES, FRIEND_WISH].every((wish) => !ownerWall.gridText.includes(wish)) && [...CROWD_NAMES, FRIEND_NAME].every((name) => !ownerWall.bodyText.includes(name))
  );
  await evaluate(String.raw`document.getElementById('btn-wall-back').click(), true`);
  await waitForExpr(String.raw`document.getElementById('wall').hidden`, { timeout: 8000, label: '关闭树主祝福墙' });

  // 点亮前点别人的挂饰：不应弹小卡片（保持隐私），墙也不能被带开
  const privacyWish = crowd[0]?.ornament;
  must(privacyWish && privacyWish.slot !== undefined, '拿到一条别人的挂饰 slot 用于隐私点击', privacyWish);
  const privacyClick = await evaluate(String.raw`(() => {
    const scene = window.__treeScene;
    if (!scene || typeof scene.getSlotPoint !== 'function') return { ok: false };
    const point = scene.getSlotPoint(${Number(privacyWish.slot) || 0});
    if (!point) return { ok: false };
    const canvas = document.getElementById('tree-canvas');
    canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, clientX: point.x, clientY: point.y }));
    return { ok: true, point };
  })()`);
  must(privacyClick.ok, '点亮前可用 getSlotPoint 计算别人的挂饰坐标', privacyClick);
  await sleep(400);
  const privacyState = await evaluate(String.raw`(() => {
    const card = document.getElementById('wish-card');
    return {
      cardVisible: Boolean(card && !card.hidden),
      wallHidden: document.getElementById('wall') ? Boolean(document.getElementById('wall').hidden) : null,
    };
  })()`);
  expect('点亮前点别人的挂饰不弹小卡片、不开墙（隐私）', privacyState.cardVisible === false && privacyState.wallHidden === true, privacyState);

  return { crowd };
}

/* ------------------------------------------------------------------ *
 * A3b：挂位分布截图（80 条祝福均匀散布全树，不堆顶/不贴边）
 * ------------------------------------------------------------------ */

async function phaseSlotOrderScreenshot() {
  phase('A3b · 80 条祝福的挂位分布：固定种子洗牌、全树均匀');
  const fatSession = await apiSessionQuiet(undefined);
  const fat = await apiCreateTree(fatSession.token, '挂位测试树');
  must(fat.status === 201 && fat.json?.tree?.id, '创建 80 条祝福的测试树', fat.status);
  const fatId = fat.json.tree.id;

  for (let i = 0; i < SLOT_TEST_COUNT; i += 1) {
    const cid = `qaslot${String(i).padStart(2, '0')}${'0'.repeat(23)}`;
    const session = await apiSessionQuiet(cid);
    const created = await apiWish(fatId, session.token, {
      wish: `第 ${i + 1} 个测试祝福`,
      name: `路人${i + 1}`,
      shape: SHAPES[i % SHAPES.length],
      color: COLORS[i % COLORS.length],
    });
    if (created.status !== 201) {
      expect(`80 条测试祝福第 ${i + 1} 条写入成功`, false, `${created.status} ${created.text.slice(0, 200)}`);
      break;
    }
  }
  const fatTree = await apiTree(fatId);
  must(fatTree.json?.tree?.total === SLOT_TEST_COUNT, `测试树共 ${SLOT_TEST_COUNT} 条祝福`, fatTree.json?.tree?.total);

  await setViewport(390, 844, 2, true);
  await clearIdentity();
  await gotoTree(fatId);
  await expectNoHorizontalScroll('80 条祝福的树（390×844）');
  // 等所有挂饰（分批 stagger 入场）都画出来
  await sleep(2200);
  const slotView = await pageSnapshot();
  expect(`80 条祝福的树页总数 = ${SLOT_TEST_COUNT}`, slotView.total === String(SLOT_TEST_COUNT), slotView.total);
  await shot('qa-17-slot-uniform-mobile.png');

  // 清理测试树，保持后续 health.trees 断言仍是 2
  const removed = await http(`/api/admin/tree/${fatId}?key=${encodeURIComponent(ADMIN_KEY)}`, { method: 'DELETE' });
  expect('清理 80 条测试树 → 200', removed.status === 200, removed.status);
  const health = await http('/api/health');
  expect('清理后 trees 回到 2', health.json?.trees === 2, health.json?.trees);
}

/* ------------------------------------------------------------------ *
 * A3c：完整版揭幕截图（9s：大五角星螺旋升到树顶 → 整树点亮）
 * ------------------------------------------------------------------ */

async function phaseFullRevealScreenshot(treeAId) {
  phase('A3c · 完整版揭幕：大五角星螺旋升到树顶（9s）');
  await setViewport(390, 844, 2, true);
  await clearIdentity();
  await gotoTree(treeAId);
  await waitScene();
  await sleep(400);
  const greetDark = await readGreeting();
  expect(
    '暗态 .tree-greeting 画布存在但 opacity<0.05',
    greetDark.scene && greetDark.canvas && greetDark.tag === 'canvas' && Number(greetDark.opacity) < 0.05,
    greetDark
  );
  const started = await evaluate(String.raw`(() => {
    const s = window.__treeScene;
    if (!s || typeof s.playReveal !== 'function') return false;
    s.playReveal({ duration: 9000 });
    return true;
  })()`);
  must(started, '可调用 scene.playReveal({duration:9000}) 播放完整版揭幕', started);
  await waitForExpr(String.raw`Boolean(window.__treeScene && window.__treeScene.reveal)`, {
    timeout: 5000,
    label: '完整版揭幕已开始（scene.reveal 存在）',
  });
  const startInfo = await readSceneInfo();
  expect('完整版揭幕 reveal.short === false', startInfo.revealShort === false, startInfo);
  expect(
    `完整版揭幕时长为 9s 档（${Math.round(startInfo.revealDuration || 0)}ms）`,
    Number.isFinite(startInfo.revealDuration) && startInfo.revealDuration >= 8000 && startInfo.revealDuration <= 10000,
    startInfo
  );
  expect('完整版揭幕进行中（mode 仍为 dark）', startInfo.mode === 'dark', startInfo.mode);
  // 9s 时间线：~1.4s 入场 → ~2.35s 飞到树脚 → 2.35~6.6s 螺旋上升 → ~7.4s 爆闪
  // 约 5.2s 时大星在树腰偏上，适合截「大星飞向树顶」
  await sleep(5200);
  const midInfo = await readSceneInfo();
  expect('大星上升阶段仍在播放（未结束）', midInfo.hasReveal === true, midInfo);
  const greetMid = await readGreeting();
  expect('揭幕中 Merry Christmas 仍隐藏（opacity<0.05）', Number(greetMid.opacity) < 0.05, greetMid);
  await shot('qa-18-full-reveal-mobile.png');
  await evaluate(String.raw`(() => { const s = window.__treeScene; if (s && typeof s.setLitInstant === 'function') s.setLitInstant(); return true; })()`);
  await sleep(300);
  await gotoLanding();
}

/* ------------------------------------------------------------------ *
 * A4：树主改名 + 管理页（多树 / 删除）
 * ------------------------------------------------------------------ */

async function phaseRenameAndAdmin(treeAId, treeBId, owner, friend, crowd) {
  phase('A4 · 树主改名 + 管理页（多树列表 / 删除）');

  const renamed = await http(`/api/tree/${treeAId}`, {
    method: 'PATCH',
    token: owner.ownerIdentity.token,
    body: { hostName: RENAMED_NAME },
  });
  expect('树主 PATCH /api/tree/:id 改名 → 200', renamed.status === 200, renamed.status);
  expect('改名后 tree.title =「小粉改名的圣诞树」', renamed.json?.tree?.title === `${RENAMED_NAME}的圣诞树`, renamed.json?.tree);
  const afterRename = await apiTree(treeAId, owner.ownerIdentity.token);
  expect('GET 树 A 标题同步为新名字', afterRename.json?.tree?.title === `${RENAMED_NAME}的圣诞树`, afterRename.json?.tree?.title);

  const friendRename = await http(`/api/tree/${treeAId}`, {
    method: 'PATCH',
    token: friend.friendIdentity.token,
    body: { hostName: '不是树主' },
  });
  expect('非树主改名被拒（403/404）', [403, 404].includes(friendRename.status), friendRename.status);

  await setIdentity(owner.ownerCid, owner.ownerIdentity.token);
  await gotoTree(treeAId);
  const renamedView = await pageSnapshot();
  expect('树主页面标题联动为「小粉改名的圣诞树」', /小粉改名的圣诞树/.test(treeTitleOf(renamedView)), treeTitleOf(renamedView));

  // 每棵树按 treeId 派生主题 + 树形：同树刷新一致、不同树不同
  const sceneA1 = await readSceneInfo();
  must(sceneA1.exists && sceneA1.themeId, '树 A 的 TreeScene 已暴露 theme.id', sceneA1);
  must(typeof sceneA1.tiers === 'number' && typeof sceneA1.radius === 'number', '树 A 的 variant.shape.tiers/radius 可读', sceneA1);
  await gotoTree(treeAId);
  await waitScene();
  const sceneA2 = await readSceneInfo();
  expect('同 treeId 刷新后 theme.id 一致', sceneA2.themeId === sceneA1.themeId, { first: sceneA1.themeId, second: sceneA2.themeId });
  expect(
    '同 treeId 刷新后树形 tiers/radius 一致',
    sceneA2.tiers === sceneA1.tiers && sceneA2.radius === sceneA1.radius,
    { first: [sceneA1.tiers, sceneA1.radius], second: [sceneA2.tiers, sceneA2.radius] }
  );
  await gotoTree(treeBId);
  await waitScene();
  const sceneB = await readSceneInfo();
  expect(
    '不同 treeId 至少 theme 或 shape 不同',
    sceneB.themeId !== sceneA1.themeId || sceneB.tiers !== sceneA1.tiers || sceneB.radius !== sceneA1.radius,
    { treeA: [sceneA1.themeId, sceneA1.tiers, sceneA1.radius], treeB: [sceneB.themeId, sceneB.tiers, sceneB.radius] }
  );

  // 截「两棵不同主题」的 3D 图：若树 B 碰巧与树 A 同一套主题，再种一棵对照树（取到不同主题为止）
  let extraTreeId = null;
  if (sceneB.themeId === sceneA1.themeId) {
    const extraSession = await apiSessionQuiet(undefined);
    const extra = await apiCreateTree(extraSession.token, '主题对照树');
    if (extra.status === 201) {
      const extraId = extra.json.tree.id;
      await gotoTree(extraId);
      await waitScene();
      const extraScene = await readSceneInfo();
      if (extraScene.themeId !== sceneA1.themeId) {
        extraTreeId = extraId;
        expect('主题对照树与树 A 的 theme 不同（保证截图是两套主题）', true, {
          treeA: sceneA1.themeId,
          extra: extraScene.themeId,
        });
        // 给对照树写 2 条祝福，让它点亮后的 3D 截图有内容
        for (let i = 0; i < EXTRA_WISHES.length; i += 1) {
          const session = await apiSessionQuiet(CROWD_CIDS[i]);
          await apiWish(extraId, session.token, {
            wish: EXTRA_WISHES[i],
            name: EXTRA_NAMES[i],
            shape: ['star', 'bell'][i],
            color: ['ice', 'gold'][i],
          });
        }
        const seededExtra = await apiTree(extraId);
        expect('主题对照树写入 2 条祝福（用于截图）', seededExtra.json?.tree?.total === EXTRA_WISHES.length, seededExtra.json?.tree?.total);
      } else {
        // 对照树也撞同一主题（概率极低）：删掉它，回退用树 B（树形不同）
        await http(`/api/admin/tree/${extraId}?key=${encodeURIComponent(ADMIN_KEY)}`, { method: 'DELETE' });
        expect('主题对照树撞同主题，已回退用树 B 作第二套视觉', true, { treeA: sceneA1.themeId, extra: extraScene.themeId });
      }
    } else {
      expect('创建主题对照树（用于不同主题截图）', false, { status: extra.status, body: extra.json });
    }
  }

  const admin = await http(`/admin?key=${encodeURIComponent(ADMIN_KEY)}`);
  expect('GET /admin?key= 200', admin.status === 200, admin.status);
  expect('管理页列出两棵树的 id', admin.text.includes(treeAId) && admin.text.includes(treeBId));
  expect('管理页含树 A 的新标题', admin.text.includes(`${RENAMED_NAME}的圣诞树`));
  expect('管理页点亮前也能看到路人祝福全文', CROWD_WISHES.slice(0, 3).every((wish) => admin.text.includes(wish)));
  expect('管理页含树 B 的祝福全文', TREE_B_WISHES.every((wish) => admin.text.includes(wish)));

  const victim = crowd[2].ornament;
  const removed = await http(`/api/admin/tree/${treeAId}/wish/${encodeURIComponent(victim.id)}?key=${encodeURIComponent(ADMIN_KEY)}`, { method: 'DELETE' });
  expect('管理页删除单条祝福 → 200', removed.status === 200, removed.status);
  const afterDelete = await apiTree(treeAId, owner.ownerIdentity.token);
  expect('删除后树 A 总数 = 6', afterDelete.json?.tree?.total === 6, afterDelete.json?.tree?.total);
  const adminAfter = await http(`/admin?key=${encodeURIComponent(ADMIN_KEY)}`);
  expect('删除后管理页不再含该条祝福', !adminAfter.text.includes(CROWD_WISHES[2]));

  // 删除整棵树：建一棵一次性树 → DELETE /api/admin/tree/:id → 404 + health.trees -1 + 管理页消失
  const throwawaySession = await apiSession(undefined);
  const throwaway = await apiCreateTree(throwawaySession.token, '一次性树');
  must(throwaway.status === 201 && throwaway.json?.tree?.id, '创建一次性树用于删除测试', throwaway.status);
  const throwawayId = throwaway.json.tree.id;
  const healthBefore = await http('/api/health');
  const treeDelete = await http(`/api/admin/tree/${throwawayId}?key=${encodeURIComponent(ADMIN_KEY)}`, { method: 'DELETE' });
  expect('DELETE /api/admin/tree/:id → 200', treeDelete.status === 200, treeDelete.status);
  const healthAfter = await http('/api/health');
  expect(
    '删除整棵树后 health.trees -1',
    Number(healthBefore.json?.trees) - 1 === Number(healthAfter.json?.trees),
    { before: healthBefore.json, after: healthAfter.json }
  );
  const treeGone = await http(`/api/tree/${throwawayId}`);
  expect('删除后 /api/tree/<id> → 404 NOT_FOUND', treeGone.status === 404 && treeGone.json?.error?.code === 'NOT_FOUND', treeGone.status);
  const adminAfterTreeDelete = await http(`/admin?key=${encodeURIComponent(ADMIN_KEY)}`);
  expect('删除后管理页不再出现该树 id', !adminAfterTreeDelete.text.includes(throwawayId));

  return {
    treeATotalAfterDelete: 6,
    extraTreeId,
    treeAVisual: { themeId: sceneA1.themeId, tiers: sceneA1.tiers, radius: sceneA1.radius },
  };
}

/* ------------------------------------------------------------------ *
 * A4b：背景字段 API（四套背景建树 / 非法 400 / 缺省 galaxy）
 * ------------------------------------------------------------------ */

async function phaseBackgroundTrees() {
  phase('A4b · 背景字段：四套背景建树 / 非法 400 / 缺省 galaxy');
  const list = [];
  for (const background of ['galaxy', 'fireplace', 'forest', 'lake']) {
    const session = await apiSessionQuiet(undefined);
    const created = await apiCreateTree(session.token, `背景${background}`, background);
    must(created.status === 201 && created.json?.tree?.id, `创建 ${background} 背景树`, created.status);
    const id = created.json.tree.id;
    expect(`${background}：建树回包 tree.background 正确`, created.json.tree.background === background, created.json.tree);
    const byId = await http(`/api/tree/${id}`);
    expect(`${background}：GET /api/tree 的 background 正确`, byId.json?.tree?.background === background, byId.json?.tree);
    const my = await http('/api/my', { token: session.token });
    expect(`${background}：GET /api/my 的 background 正确`, my.json?.tree?.background === background, my.json?.tree);
    for (let i = 0; i < 2; i += 1) {
      const writer = await apiSessionQuiet(undefined);
      const wish = await apiWish(id, writer.token, {
        wish: `${background} 背景第 ${i + 1} 条祝福`,
        name: ['小星', '阿月'][i],
        shape: ['star', 'bell'][i],
        color: ['gold', 'ice'][i],
      });
      must(wish.status === 201, `${background} 背景树第 ${i + 1} 条祝福写入`, wish.status);
    }
    const seeded = await apiTree(id);
    expect(`${background} 背景树共 2 条祝福`, seeded.json?.tree?.total === 2, seeded.json?.tree?.total);
    list.push({ id, background });
  }
  const badSession = await apiSessionQuiet(undefined);
  const bad = await apiCreateTree(badSession.token, '非法背景', 'neon');
  expect('非法背景 POST /api/tree → 400 BAD_INPUT', bad.status === 400 && bad.json?.error?.code === 'BAD_INPUT', { status: bad.status, body: bad.json });
  const defaultSession = await apiSessionQuiet(undefined);
  const fallback = await apiCreateTree(defaultSession.token, '缺省背景树');
  expect('缺省 background → galaxy', fallback.status === 201 && fallback.json?.tree?.background === 'galaxy', fallback.json?.tree);
  await http(`/api/admin/tree/${fallback.json.tree.id}?key=${encodeURIComponent(ADMIN_KEY)}`, { method: 'DELETE' });

  // 树页 setBackground 切换 1s 内生效 + 雪花量（暗态）验证
  const fireTree = list.find((item) => item.background === 'fireplace');
  await setViewport(390, 844, 2, true);
  await clearIdentity();
  await gotoTree(fireTree.id);
  await waitScene();
  await sleep(1200);
  const fireInit = await readSceneInfo();
  expect('壁炉背景树 scene.background = fireplace', fireInit.background === 'fireplace', fireInit);
  for (const id of ['galaxy', 'fireplace', 'forest', 'lake']) {
    const started = Date.now();
    await evaluate(String.raw`(() => { window.__treeScene.setBackground(${JSON.stringify(id)}); return true; })()`);
    await waitForExpr(String.raw`Boolean(window.__treeScene) && window.__treeScene.background === ${JSON.stringify(id)}`, {
      timeout: 1000,
      interval: 50,
      label: `setBackground(${id}) 生效`,
    });
    const elapsed = Date.now() - started;
    expect(`setBackground(${id}) 1s 内生效（${elapsed}ms）`, elapsed <= 1000, { id, elapsed });
    await sleep(1200);
  }
  await evaluate(String.raw`window.__treeScene.setBackground('fireplace'), true`);
  await sleep(2400);
  const snowFire = await readSnowState();
  expect(
    '壁炉暗态不显示大雪花（uDim≈0）',
    snowFire.ok && snowFire.bigFlakeDim.length > 0 && snowFire.bigFlakeDim.every((value) => value <= 0.01),
    snowFire
  );
  expect(
    '壁炉暗态不显示小雪花（uOpacity≈0）',
    snowFire.ok && snowFire.smallSnowOpacity.length > 0 && snowFire.smallSnowOpacity.every((value) => value <= 0.01),
    snowFire
  );
  for (const id of ['forest', 'lake']) {
    await evaluate(String.raw`window.__treeScene.setBackground(${JSON.stringify(id)}), true`);
    await sleep(2000);
    const snow = await readSnowState();
    expect(
      `${id} 暗态仍有雪花（大雪花/小雪花 >0）`,
      snow.ok && snow.bigFlakeDim.some((value) => value > 0.005) && snow.smallSnowOpacity.some((value) => value > 0.005),
      snow
    );
  }
  await evaluate(String.raw`window.__treeScene.setBackground('fireplace'), true`);
  await sleep(400);
  return list;
}

/* ------------------------------------------------------------------ *
 * A4c：重新建树（树主删树 → 回入口重种；权限/确认/旧链接）
 * ------------------------------------------------------------------ */

async function phaseRebuildFlow() {
  phase('A4c · 重新建树：入口/确认/删除/重建 + 权限');
  const owner = await apiSessionQuiet('qarebuild' + '0'.repeat(22));
  const ownerCid = owner.cid;
  const created = await apiCreateTree(owner.token, '重新建树测试树', 'forest');
  must(created.status === 201 && created.json?.tree?.id, '创建「重新建树」测试树（forest 背景）', created.status);
  const treeId = created.json.tree.id;
  for (let i = 0; i < 2; i += 1) {
    const writer = await apiSessionQuiet(undefined);
    const wish = await apiWish(treeId, writer.token, {
      wish: `重新建树测试祝福 ${i + 1}`,
      name: ['小甲', '小乙'][i],
      shape: ['star', 'bell'][i],
      color: ['gold', 'ice'][i],
    });
    must(wish.status === 201, `重新建树测试树第 ${i + 1} 条祝福`, wish.status);
  }

  // 后端权限：非树主 404、无 token 401
  const outsider = await apiSessionQuiet(undefined);
  const outsiderDelete = await http(`/api/tree/${treeId}`, { method: 'DELETE', token: outsider.token });
  expect('非树主 DELETE /api/tree/:id → 404', outsiderDelete.status === 404 && outsiderDelete.json?.error?.code === 'NOT_FOUND', outsiderDelete);
  const anonymousDelete = await http(`/api/tree/${treeId}`, { method: 'DELETE' });
  expect('无 token DELETE /api/tree/:id → 401', anonymousDelete.status === 401, anonymousDelete.status);

  await setViewport(390, 844, 2, true);
  // 非树主访问：树页不显示「重新建树」
  await setIdentity(outsider.cid, outsider.token);
  await gotoTree(treeId);
  await waitTreePage();
  await waitScene();
  const outsiderBtn = await evaluate(String.raw`(() => {
    const node = document.getElementById('btn-rebuild');
    return node ? { hidden: Boolean(node.hidden), visible: Boolean(node.offsetParent), disabled: Boolean(node.disabled) } : null;
  })()`);
  expect('非树主树页看不到「重新建树」', !outsiderBtn || outsiderBtn.hidden || !outsiderBtn.visible, outsiderBtn);

  // 树主访问：可见 + 截图入口
  await setIdentity(ownerCid, owner.token);
  await gotoTree(treeId);
  await waitTreePage();
  await waitScene();
  await sleep(600);
  const ownerBtn = await evaluate(String.raw`(() => {
    const node = document.getElementById('btn-rebuild');
    return node ? { hidden: Boolean(node.hidden), visible: Boolean(node.offsetParent), disabled: Boolean(node.disabled), text: (node.textContent || '').trim() } : null;
  })()`);
  expect(
    '树主树页可见「重新建树」按钮',
    Boolean(ownerBtn && !ownerBtn.hidden && ownerBtn.visible && !ownerBtn.disabled && /重新建树/.test(ownerBtn.text)),
    ownerBtn
  );
  await expectNoHorizontalScroll('重新建树入口（390×844）');
  await shot('qa-26-tree-rebuild-entry-mobile.png');

  // landing 我的树卡片也有「重新建树」
  await gotoLanding();
  await waitForExpr(String.raw`!document.getElementById('my-tree-card').hidden`, { timeout: 15000, label: '我的树卡片出现' });
  const landingBtn = await evaluate(String.raw`(() => {
    const node = document.getElementById('btn-rebuild-landing');
    return node ? { hidden: Boolean(node.hidden), visible: Boolean(node.offsetParent), disabled: Boolean(node.disabled) } : null;
  })()`);
  expect('我的树卡片有「重新建树」入口', Boolean(landingBtn && !landingBtn.hidden && landingBtn.visible && !landingBtn.disabled), landingBtn);

  // 回树页：打开二次确认
  await gotoTree(treeId);
  await waitTreePage();
  await waitScene();
  await sleep(400);
  await evaluate(String.raw`document.getElementById('btn-rebuild').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('rebuild-confirm').hidden`, { timeout: 8000, label: '重新建树确认弹层出现' });
  const modal = await evaluate(String.raw`(() => ({
    title: (document.getElementById('rebuild-title')?.textContent || '').trim(),
    desc: (document.getElementById('rebuild-desc')?.textContent || '').trim(),
    cancel: Boolean(document.getElementById('btn-rebuild-cancel')),
    confirm: Boolean(document.getElementById('btn-rebuild-confirm')),
    confirmText: (document.getElementById('btn-rebuild-confirm')?.textContent || '').trim(),
  }))()`);
  expect('确认弹层标题为「删掉这棵树，重新种一棵？」', /删掉这棵树/.test(modal.title), modal.title);
  expect('确认弹层说明提到 2 个祝福与旧链接失效', /2\s*个祝福/.test(modal.desc) && /旧分享链接|失效/.test(modal.desc), modal.desc);
  expect('确认弹层有取消/确认按钮', modal.cancel && modal.confirm && /删除并重新建树/.test(modal.confirmText), modal);
  await expectNoHorizontalScroll('重新建树确认（390×844）');
  await shot('qa-27-rebuild-confirm-mobile.png');

  // 取消不删除
  await evaluate(String.raw`document.getElementById('btn-rebuild-cancel').click(), true`);
  await waitForExpr(String.raw`document.getElementById('rebuild-confirm').hidden`, { timeout: 8000, label: '取消后确认弹层关闭' });
  const afterCancel = await http(`/api/tree/${treeId}`);
  expect('取消后树仍然存在', afterCancel.status === 200, afterCancel.status);

  // Esc 关闭
  await evaluate(String.raw`document.getElementById('btn-rebuild').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('rebuild-confirm').hidden`, { timeout: 8000, label: '再次打开确认弹层' });
  await evaluate(String.raw`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })), true`);
  await waitForExpr(String.raw`document.getElementById('rebuild-confirm').hidden`, { timeout: 8000, label: 'Esc 关闭确认弹层' });
  expect('Esc 可关闭重新建树确认弹层', true);

  // 确认删除 → 回入口 → 旧链接 404 / /api/my 空 / 同 cid 可重建
  await evaluate(String.raw`document.getElementById('btn-rebuild').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('rebuild-confirm').hidden`, { timeout: 8000, label: '确认前再次打开弹层' });
  await evaluate(String.raw`document.getElementById('btn-rebuild-confirm').click(), true`);
  await waitForExpr(String.raw`document.body.dataset.page === 'landing' && !document.getElementById('landing-form').hidden`, {
    timeout: 15000,
    label: '删除后回到入口并显示建树表单',
  });
  const pathname = await evaluate(String.raw`location.pathname`);
  expect('确认删除后回到入口 /', pathname === '/', pathname);
  expect(
    '入口重新显示建树表单',
    await evaluate(String.raw`Boolean(document.getElementById('landing-name')) && Boolean(document.getElementById('btn-create-tree'))`)
  );
  const oldLink = await http(`/api/tree/${treeId}`);
  expect('删除后旧链接 /api/tree/<id> → 404', oldLink.status === 404 && oldLink.json?.error?.code === 'NOT_FOUND', oldLink.status);
  const myAfter = await http('/api/my', { token: owner.token });
  expect('删除后 /api/my 的 tree 为 null', myAfter.status === 200 && myAfter.json?.tree === null, myAfter.json);
  const rebuilt = await apiCreateTree(owner.token, '重新建树后的新树', 'galaxy');
  expect(
    '同 cid 可以重新建树（新 id、空树）',
    rebuilt.status === 201 && rebuilt.json?.tree?.id && rebuilt.json.tree.id !== treeId && rebuilt.json.tree.total === 0,
    rebuilt.json?.tree
  );
  await http(`/api/admin/tree/${rebuilt.json.tree.id}?key=${encodeURIComponent(ADMIN_KEY)}`, { method: 'DELETE' });
  const healthAfter = await http('/api/health');
  expect('删除测试树不影响其它主树', healthAfter.json?.trees >= 2, healthAfter.json);
}

/* ------------------------------------------------------------------ *
 * A5：旧 v1 单树数据迁移 /t/legacy
 * ------------------------------------------------------------------ */

async function phaseLegacyMigration() {
  phase('A5 · 旧 v1 单树数据迁移 /t/legacy');
  await stopServer();
  const now = Date.now();
  const legacyState = {
    version: 1,
    nextSlot: LEGACY_OLD_WISHES.length,
    ornaments: LEGACY_OLD_WISHES.map((wish, i) => ({
      id: `o_legacy${i + 1}`,
      slot: i,
      shape: i % 2 ? 'star' : 'ball',
      color: i % 2 ? 'ice' : 'gold',
      wish,
      name: '旧朋友',
      at: now - 86400000 + i * 1000,
      cid: `legacycid${i}${'0'.repeat(22)}`,
    })),
    witnesses: [],
    site: { hostName: LEGACY_HOST, siteTitle: null },
  };
  writeFileSync(LEGACY_DATA_FILE, JSON.stringify(legacyState), 'utf8');

  const env = { ...process.env, PORT: String(PORT), DATA_FILE: LEGACY_DATA_FILE, SECRET, ADMIN_KEY, NODE_ENV: 'test' };
  serverProc = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env, stdio: 'ignore', windowsHide: true });
  serverProc.on('error', (error) => console.error('[qa] legacy server spawn error:', error.message));
  const health = await waitHealth();
  expect('迁移后 /api/health trees=1', health.trees === 1, health);
  expect('迁移后 /api/health wishes=2', health.wishes === 2, health);

  const legacy = await http('/api/tree/legacy');
  expect('GET /api/tree/legacy → 200', legacy.status === 200, legacy.status);
  expect('legacy 树 total = 2', legacy.json?.tree?.total === 2, legacy.json?.tree?.total);
  expect('legacy 树标题含旧 hostName「老张」', /老张/.test(legacy.json?.tree?.title || ''), legacy.json?.tree);
  expect('旧 v1 树缺 background 时默认 galaxy', legacy.json?.tree?.background === 'galaxy', legacy.json?.tree?.background);
  expect('点亮前 legacy 树 wishes=null、ornaments=2', legacy.json?.wishes === null && legacy.json?.ornaments?.length === 2, legacy.json);
  expect('点亮前匿名响应不泄漏旧祝福全文', LEGACY_OLD_WISHES.every((wish) => !legacy.text.includes(wish)));

  const legacyAdmin = await http(`/admin?key=${encodeURIComponent(ADMIN_KEY)}`);
  expect('迁移后管理页能看到旧祝福全文（不丢数据）', LEGACY_OLD_WISHES.every((wish) => legacyAdmin.text.includes(wish)), legacyAdmin.status);

  await setViewport(390, 844, 2, true);
  await clearIdentity();
  await gotoTree('legacy');
  const legacyView = await pageSnapshot();
  expect('页面 /t/legacy 可打开且标题含「老张」', /老张/.test(treeTitleOf(legacyView)), treeTitleOf(legacyView));
  expect('legacy 树页总数 = 2', legacyView.total === '2', legacyView.total);
  const legacyScene = await readSceneInfo();
  expect('legacy 树页 scene.background = galaxy（缺省）', legacyScene.background === 'galaxy', legacyScene);
  await evaluate(String.raw`document.getElementById('btn-wall').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('wall').hidden`, { timeout: 10000, label: 'legacy 祝福墙打开' });
  await waitForExpr(String.raw`document.querySelectorAll('#wall-grid .wish-card').length >= 2`, { timeout: 10000, label: 'legacy 墙 2 张卡片' });
  await sleep(400);
  const legacyWall = await evaluate(String.raw`(() => ({
    count: document.querySelectorAll('#wall-grid .wish-card').length,
    locked: document.querySelectorAll('#wall-grid .wish-card.is-locked').length,
    gridText: document.getElementById('wall-grid').textContent || '',
  }))()`);
  expect('legacy 墙：2 张卡片、全部锁定、不泄漏文字', legacyWall.count === 2 && legacyWall.locked === 2 && LEGACY_OLD_WISHES.every((wish) => !legacyWall.gridText.includes(wish)), legacyWall);
  await expectNoHorizontalScroll('legacy 树（390×844）');
  await shot('qa-11-legacy-mobile.png');

  await stopServer();
  try {
    rmSync(LEGACY_DATA_FILE, { force: true });
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ *
 * 阶段 B：点亮后（主数据）
 * ------------------------------------------------------------------ */

async function phaseLit(treeAId, treeBId, extraTreeId, treeAVisual, bgTrees = []) {
  phase('B0 · 用 LIGHT_AT=过去 重启主数据服务');
  const health = await startServer({ LIGHT_AT: LIT_LIGHT_AT }, 'lit');
  must(health.phase === 'lit', '重启后 phase = lit', health.phase);
  const expectedTrees = (extraTreeId ? 3 : 2) + bgTrees.length;
  expect(`点亮后 trees = ${expectedTrees}`, health.trees === expectedTrees, health.trees);
  const expectedWishes = (extraTreeId ? 10 : 8) + bgTrees.length * 2;
  expect(
    `点亮后 wishes = ${expectedWishes}（树 A 6 + 树 B 2${extraTreeId ? ' + 主题对照树 2' : ''} + ${bgTrees.length} 棵背景树各 2 条）`,
    health.wishes === expectedWishes,
    health.wishes
  );

  phase('B1 · 点亮后 API：各树全量、写/种树/改名锁定、witness 去重');
  const anonA = await http(`/api/tree/${treeAId}`);
  expect('树 A 点亮后 wishes 全量（6 条）', Array.isArray(anonA.json?.wishes) && anonA.json.wishes.length === 6, anonA.json?.wishes?.length);
  expect('树 A 点亮后 ornaments 与 wishes 一致', anonA.json?.ornaments?.length === 6, anonA.json?.ornaments?.length);
  expect(
    '树 A 点亮后匿名也能读到全部祝福文本',
    [...CROWD_WISHES.filter((_, i) => i !== 2), FRIEND_WISH].every((wish) => anonA.text.includes(wish)),
    anonA.text.slice(0, 200)
  );
  expect('树 A 点亮后不含树 B 的祝福文本', TREE_B_WISHES.every((wish) => !anonA.text.includes(wish)));

  const anonB = await http(`/api/tree/${treeBId}`);
  expect('树 B 点亮后 wishes 全量（2 条）', Array.isArray(anonB.json?.wishes) && anonB.json.wishes.length === 2, anonB.json?.wishes?.length);
  expect('树 B 点亮后不含树 A 的祝福文本', [...CROWD_WISHES, FRIEND_WISH].every((wish) => !anonB.text.includes(wish)) && !anonB.text.includes(OWNER_WISH));

  const session = await apiSession(undefined);
  const lateWish = await apiWish(treeAId, session.token, { wish: '点亮后不该还能写', shape: 'ball', color: 'gold' });
  expect('点亮后写祝福 → 409 LOCKED', lateWish.status === 409 && lateWish.json?.error?.code === 'LOCKED', lateWish);
  const lateTree = await apiCreateTree(session.token, '点亮后种树');
  expect('点亮后种树 → 409 LOCKED', lateTree.status === 409 && lateTree.json?.error?.code === 'LOCKED', lateTree.status);
  const lateRename = await http(`/api/tree/${treeAId}`, { method: 'PATCH', token: session.token, body: { hostName: '点亮后改名' } });
  expect('点亮后改名 → 409 LOCKED', lateRename.status === 409 && lateRename.json?.error?.code === 'LOCKED', lateRename.status);
  const lateDelete = await http(`/api/tree/${treeAId}`, { method: 'DELETE', token: session.token });
  expect('点亮后 DELETE /api/tree/:id → 409 LOCKED', lateDelete.status === 409 && lateDelete.json?.error?.code === 'LOCKED', lateDelete.status);

  const witnessSession = await apiSession(undefined);
  const w1 = await http(`/api/tree/${treeAId}/witness`, { method: 'POST', token: witnessSession.token });
  const w2 = await http(`/api/tree/${treeAId}/witness`, { method: 'POST', token: witnessSession.token });
  expect('点亮后 witness → 200 且返回 ordinal', w1.status === 200 && Number(w1.json?.ordinal) >= 1, w1.json);
  expect('同一 cid 再次 witness 去重（ordinal 不变）', w2.status === 200 && w2.json?.ordinal === w1.json?.ordinal, { first: w1.json, second: w2.json });

  phase('B2 · 点亮后树 A 页面：无弹窗揭幕 → 不自动开墙 → 名字标签 / 挂饰小卡片');
  await installTimelineProbe();
  await setViewport(390, 844, 2, true);
  await clearIdentity();
  await navigate(`${BASE}/t/${treeAId}`);
  await waitForExpr(String.raw`Boolean(document.body && document.body.classList.contains('is-revealing'))`, {
    timeout: 25000,
    interval: 50,
    label: '树 A 进入揭幕（body.is-revealing）',
  });
  const revealWallStart = Date.now();
  const revealChrome = await readChrome();
  expect('点亮过程 #reveal 始终 hidden（无揭幕弹窗）', revealChrome.revealHidden === true, revealChrome);
  expect('点亮过程 body.is-revealing', revealChrome.isRevealing === true, revealChrome);
  expect('点亮过程祝福墙不弹出', revealChrome.wallHidden === true, revealChrome);
  const revealLabelsHidden = await readLabels();
  expect('揭幕中名字标签隐藏', revealLabelsHidden.exists === false || revealLabelsHidden.hidden === true, revealLabelsHidden);
  await waitForExpr(String.raw`Boolean(window.__treeScene && window.__treeScene.reveal)`, { timeout: 5000, label: '点亮页揭幕已在 scene 中开始' });
  const revealScene = await readSceneInfo();
  expect('首次加载点亮页揭幕为短版（reveal.short=true）', revealScene.revealShort === true, revealScene);
  expect(
    `短版揭幕时长为 3s 档（${Math.round(revealScene.revealDuration || 0)}ms）`,
    Number.isFinite(revealScene.revealDuration) && revealScene.revealDuration >= 2400 && revealScene.revealDuration <= 4200,
    revealScene
  );
  await shot('qa-12-reveal-mobile.png');
  await waitForExpr(String.raw`!document.body.classList.contains('is-revealing') && document.body.classList.contains('is-lit')`, {
    timeout: 25000,
    label: '揭幕结束进入点亮态',
  });
  await sleep(700);
  const revealWallElapsed = Date.now() - revealWallStart;
  const litChrome = await readChrome();
  expect('揭幕结束 #reveal 仍 hidden（不弹窗）', litChrome.revealHidden === true, litChrome);
  expect('点亮后不自动打开祝福墙（#wall 仍 hidden）', litChrome.wallHidden === true, litChrome);
  expect('点亮后 hero 倒计时隐藏', litChrome.heroCountdown.hidden === true, litChrome.heroCountdown);
  expect('点亮后 topbar 为「已点亮 · 6 个祝福」', /已点亮/.test(litChrome.topbar) && /6\s*个祝福/.test(litChrome.topbar), litChrome.topbar);
  expect('点亮后 hero 副标题不以句号结尾', !/[。]$/.test(litChrome.heroSub), litChrome.heroSub);
  expect('点亮后 body.is-lit', litChrome.isLit === true, litChrome);
  const litRebuildBtn = await evaluate(String.raw`(() => {
    const node = document.getElementById('btn-rebuild');
    return node ? { hidden: Boolean(node.hidden), visible: Boolean(node.offsetParent), disabled: Boolean(node.disabled) } : null;
  })()`);
  expect('点亮后树页「重新建树」隐藏/禁用', !litRebuildBtn || litRebuildBtn.hidden || !litRebuildBtn.visible || litRebuildBtn.disabled, litRebuildBtn);
  const timeline = await evaluate(String.raw`(() => {
    const data = window.__qaTimeline || {};
    return {
      revealAt: data.revealAt,
      litAt: data.litAt,
      wallAt: data.wallAt,
      revealShown: Boolean(data.revealShown),
      hiddenSeen: Boolean(data.hiddenSeen),
    };
  })()`);
  expect(
    `短版揭幕实际耗时在合理区间（${Math.round(revealWallElapsed)}ms）`,
    revealWallElapsed >= 1800 && revealWallElapsed <= 8000,
    { elapsed: revealWallElapsed, timeline }
  );
  expect('点亮全过程 #reveal 从未显示', timeline.revealShown === false, timeline);
  expect('揭幕结束没有自动开墙', timeline.wallAt === null, timeline);
  expect('揭幕期间无后台节流', timeline.hiddenSeen === false, timeline);

  // 点亮态：挂饰名字标签
  await waitForExpr(
    String.raw`(() => { const w = document.getElementById('ornament-labels'); return w && !w.hidden && document.querySelectorAll('.ornament-label:not([hidden])').length > 0; })()`,
    { timeout: 8000, interval: 120, label: '点亮后出现挂饰名字标签' }
  );
  const labels = await readLabels();
  expect('名字标签数量在 1..11 之间', labels.count >= 1 && labels.count <= 11, labels.count);
  expect('名字标签没有「匿名」', labels.labels.every((item) => item.text && item.text !== '匿名'), labels.labels.map((item) => item.text));
  const labelNear = await evaluate(String.raw`(() => {
    const wishes = ${JSON.stringify(
      (anonA.json?.wishes || []).filter((w) => w.name && String(w.name).trim()).map((w) => ({ slot: w.slot, name: w.name }))
    )};
    const scene = window.__treeScene;
    const nodes = Array.from(document.querySelectorAll('.ornament-label')).filter((node) => !node.hidden);
    return nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      let best = Infinity;
      for (const wish of wishes) {
        const point = scene && typeof scene.getSlotPoint === 'function' ? scene.getSlotPoint(wish.slot) : null;
        if (!point) continue;
        const distance = Math.hypot(rect.left - point.x, rect.top - point.y);
        if (distance < best) best = distance;
      }
      return { text: (node.textContent || '').trim(), nearest: Number.isFinite(best) ? Math.round(best) : null };
    });
  })()`);
  expect(
    '名字标签位于挂饰附近（最近挂饰 <80px）',
    labelNear.length > 0 && labelNear.every((item) => item.nearest !== null && item.nearest < 80),
    labelNear
  );
  const labelOverlaps = [];
  for (let i = 0; i < labels.labels.length; i += 1) {
    for (let j = i + 1; j < labels.labels.length; j += 1) {
      const a = labels.labels[i];
      const b = labels.labels[j];
      const overlapW = Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left));
      const overlapH = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
      const overlapArea = overlapW * overlapH;
      if (!overlapArea) continue;
      const ratio = overlapArea / Math.max(1, Math.min(a.width * a.height, b.width * b.height));
      if (ratio > 0.15) labelOverlaps.push({ a: a.text, b: b.text, overlapW, overlapH, ratio: Number(ratio.toFixed(2)) });
    }
  }
  expect('名字标签无明显重叠（重叠面积 <15%）', labelOverlaps.length === 0, { overlaps: labelOverlaps, labels: labels.labels });

  await waitForExpr(String.raw`Boolean(window.__treeScene && window.__treeScene._greet) && window.__treeScene._greet.opacity > 0.5`, {
    timeout: 8000,
    interval: 100,
    label: 'Merry Christmas 淡入（点亮态 opacity>0.5）',
  });
  const greetLit = await readGreeting();
  expect('点亮态 .tree-greeting canvas 存在且 opacity>0.5', greetLit.canvas && greetLit.tag === 'canvas' && Number(greetLit.opacity) > 0.5, greetLit);
  await expectNoHorizontalScroll('树 A 点亮后 3D（390×844）');
  await shot('qa-19-treeA-3d-lit-mobile.png');
  const yawBefore = (await readSceneInfo()).orbitYaw;
  await evaluate(String.raw`(() => {
    const canvas = document.getElementById('tree-canvas');
    const base = { bubbles: true, cancelable: true, view: window, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...base, clientX: 170, clientY: 430 }));
    canvas.dispatchEvent(new PointerEvent('pointermove', { ...base, clientX: 300, clientY: 430 }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...base, clientX: 300, clientY: 430 }));
    return true;
  })()`);
  await sleep(200);
  const yawAfterDrag = (await readSceneInfo()).orbitYaw;
  expect('拖动 canvas 后 orbit.yaw 发生变化', Math.abs(yawAfterDrag - yawBefore) > 0.1, { before: yawBefore, after: yawAfterDrag });
  await evaluate(String.raw`(() => {
    const canvas = document.getElementById('tree-canvas');
    canvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
    return true;
  })()`);
  await sleep(150);
  const yawAfterDbl = (await readSceneInfo()).orbitYaw;
  expect('双击 canvas 后 orbit.yaw 回到 0', Math.abs(yawAfterDbl) < 0.08, { yaw: yawAfterDbl });

  // 只有点 CTA 才打开祝福墙
  await evaluate(String.raw`document.getElementById('btn-hang').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('wall').hidden`, { timeout: 12000, label: '点 CTA「看看所有人的祝福」打开墙' });
  const orbitOnWall = await readSceneInfo();
  expect('点 CTA 打开祝福墙后 3D 环绕暂停（orbit.paused=true）', orbitOnWall.orbitPaused === true, orbitOnWall);
  const wallLabels = await readLabels();
  expect('打开祝福墙时名字标签隐藏', wallLabels.exists === false || wallLabels.hidden === true, wallLabels);
  const greetWall = await readGreeting();
  expect('打开祝福墙后 Merry Christmas 隐藏（opacity=0）', greetWall.canvas && Number(greetWall.opacity) < 0.01, greetWall);
  await waitForExpr(String.raw`document.querySelectorAll('#wall-grid .wish-card:not(.is-skeleton)').length >= 6`, { timeout: 15000, label: '点亮后树 A 墙 6 张卡片' });
  await sleep(500);
  const litWall = await evaluate(String.raw`(() => {
    const cards = Array.from(document.querySelectorAll('#wall-grid .wish-card'));
    return {
      count: cards.length,
      lockedCount: cards.filter((card) => card.classList.contains('is-locked')).length,
      emptyTexts: cards.filter((card) => !(card.querySelector('.wish-text')?.textContent || '').trim()).length,
      gridText: document.getElementById('wall-grid').textContent || '',
      title: (document.getElementById('wall-title')?.textContent || '').trim(),
      countText: (document.getElementById('wall-count')?.textContent || '').trim(),
    };
  })()`);
  expect('点亮后树 A 墙：6 张卡片、无锁定、无空文本', litWall.count === 6 && litWall.lockedCount === 0 && litWall.emptyTexts === 0, litWall);
  expect('点亮后墙标题「所有的祝福都亮了」', /所有的祝福都亮了/.test(litWall.title), litWall.title);
  expect('点亮后墙计数「6 个祝福 · 全部打开」', /6\s*个祝福/.test(litWall.countText) && /全部打开/.test(litWall.countText), litWall.countText);
  expect('点亮后墙含全部祝福文本（不含已删除那条）', [...CROWD_WISHES.filter((_, i) => i !== 2), FRIEND_WISH].every((wish) => litWall.gridText.includes(wish)));
  await expectNoHorizontalScroll('树 A 点亮后（390×844）');
  await shot('qa-13-wall-lit-mobile.png');

  // 关墙 → 名字标签/Merry Christmas 恢复
  await evaluate(String.raw`document.getElementById('btn-wall-back').click(), true`);
  await waitForExpr(String.raw`document.getElementById('wall').hidden`, { timeout: 8000, label: '关闭树 A 祝福墙' });
  await sleep(600);
  const orbitResumed = await readSceneInfo();
  expect('关闭祝福墙后 3D 环绕恢复（orbit.paused=false）', orbitResumed.orbitPaused === false, orbitResumed);
  await waitForExpr(
    String.raw`(() => { const w = document.getElementById('ornament-labels'); return w && !w.hidden && document.querySelectorAll('.ornament-label:not([hidden])').length > 0; })()`,
    { timeout: 8000, interval: 120, label: '关墙后名字标签恢复' }
  );
  const hintA = await readOrbitHint();
  expect('3D 环绕提示可见且文案为「拖动旋转 · 双击回正」', hintA.exists && hintA.visible && /拖动旋转/.test(hintA.text) && /双击回正/.test(hintA.text), hintA);

  // 点挂饰 → 小卡片（不开墙）
  const cardTarget = (anonA.json?.wishes || []).find((w) => w.name && String(w.name).trim());
  must(cardTarget && cardTarget.id, '树 A 有一条带署名的祝福用于小卡片', cardTarget);
  const cardClick = await evaluate(String.raw`(() => {
    const scene = window.__treeScene;
    if (!scene || typeof scene.getSlotPoint !== 'function') return { ok: false, reason: 'no scene' };
    const point = scene.getSlotPoint(${Number(cardTarget.slot) || 0});
    if (!point) return { ok: false, reason: 'no point' };
    const canvas = document.getElementById('tree-canvas');
    canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, clientX: point.x, clientY: point.y }));
    return { ok: true, point };
  })()`);
  must(cardClick.ok, '3D 环绕下用 getSlotPoint 点击挂饰', cardClick);
  await waitForExpr(String.raw`Boolean(document.getElementById('wish-card') && !document.getElementById('wish-card').hidden)`, {
    timeout: 10000,
    label: '点挂饰后出现小卡片 #wish-card',
  });
  const card = await readWishCard();
  expect('点挂饰弹小卡片且祝福墙保持 hidden', card.visible === true && card.wallHidden === true, card);
  expect('小卡片名字与祝福一致', card.name === cardTarget.name.trim() && card.text === cardTarget.wish, card);
  expect('小卡片日期有内容', Boolean(card.date), card.date);
  expect('同一时刻只有一个小卡片', card.visibleCount === 1, card.visibleCount);
  const labelsWhileCard = await readLabels();
  expect('小卡片打开时名字标签隐藏', labelsWhileCard.hidden === true, labelsWhileCard);
  await evaluate(String.raw`(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return true;
  })()`);
  await waitForExpr(String.raw`Boolean(document.getElementById('wish-card') && document.getElementById('wish-card').hidden)`, {
    timeout: 8000,
    label: 'Esc 关闭小卡片',
  });
  await waitForExpr(
    String.raw`(() => { const w = document.getElementById('ornament-labels'); return w && !w.hidden && document.querySelectorAll('.ornament-label:not([hidden])').length > 0; })()`,
    { timeout: 8000, interval: 120, label: '关闭小卡片后名字标签恢复' }
  );
  expect('Esc 关闭小卡片后名字标签恢复', (await readLabels()).hidden === false);

  const hookType = await evaluate(String.raw`typeof (window.__appDebug && window.__appDebug.openWishCard)`);
  expect('__appDebug.openWishCard 可用（QA 钩子）', hookType === 'function', hookType);
  await evaluate(String.raw`window.__appDebug.openWishCard(${JSON.stringify(cardTarget.id)}), true`);
  await waitForExpr(String.raw`Boolean(document.getElementById('wish-card') && !document.getElementById('wish-card').hidden)`, {
    timeout: 8000,
    label: 'QA 钩子打开小卡片',
  });
  const cardViaHook = await readWishCard();
  expect('QA 钩子也能打开挂饰小卡片', cardViaHook.visible === true && cardViaHook.text === cardTarget.wish, cardViaHook);
  await evaluate(String.raw`(() => {
    const button = document.querySelector('#wish-card .modal-close');
    if (button) button.click();
    return true;
  })()`);
  await waitForExpr(String.raw`Boolean(document.getElementById('wish-card') && document.getElementById('wish-card').hidden)`, {
    timeout: 8000,
    label: '关闭按钮关闭小卡片',
  });

  phase('B3 · 第二棵树点亮后：各自全量、数据隔离 / 名字标签');
  await clearIdentity();
  await gotoTree(treeBId);
  await waitForExpr(String.raw`Boolean(document.body && document.body.classList.contains('is-revealing'))`, {
    timeout: 25000,
    interval: 50,
    label: '树 B 进入揭幕',
  });
  const bRevealChrome = await readChrome();
  expect('树 B 点亮过程无弹窗、无自动墙', bRevealChrome.revealHidden === true && bRevealChrome.wallHidden === true, bRevealChrome);
  await waitForExpr(String.raw`!document.body.classList.contains('is-revealing') && document.body.classList.contains('is-lit')`, {
    timeout: 25000,
    label: '树 B 揭幕结束',
  });
  await sleep(700);
  const bChrome = await readChrome();
  expect('树 B 点亮后不自动开墙', bChrome.wallHidden === true, bChrome);
  await waitForExpr(
    String.raw`(() => { const w = document.getElementById('ornament-labels'); return w && !w.hidden && document.querySelectorAll('.ornament-label:not([hidden])').length > 0; })()`,
    { timeout: 8000, interval: 120, label: '树 B 点亮后出现名字标签' }
  );
  const bLabels = await readLabels();
  expect(
    '树 B 名字标签 1..11 且非匿名',
    bLabels.count >= 1 && bLabels.count <= 11 && bLabels.labels.every((item) => item.text && item.text !== '匿名'),
    bLabels
  );
  await expectNoHorizontalScroll('树 B 点亮后（390×844）');
  await shot('qa-14-treeB-lit-mobile.png');

  // 树 B 墙：仍然只含自己的 2 条，不串树 A
  await evaluate(String.raw`document.getElementById('btn-hang').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('wall').hidden`, { timeout: 12000, label: '树 B 点 CTA 打开墙' });
  await waitForExpr(String.raw`document.querySelectorAll('#wall-grid .wish-card:not(.is-skeleton)').length >= 2`, { timeout: 15000, label: '树 B 墙 2 张卡片' });
  await sleep(400);
  const litB = await evaluate(String.raw`(() => {
    const cards = Array.from(document.querySelectorAll('#wall-grid .wish-card'));
    return {
      count: cards.length,
      gridText: document.getElementById('wall-grid').textContent || '',
    };
  })()`);
  expect('树 B 点亮后 2 张卡片、全量可读', litB.count === 2 && TREE_B_WISHES.every((wish) => litB.gridText.includes(wish)), litB);
  expect('树 B 不出现树 A 的祝福', [...CROWD_WISHES, FRIEND_WISH].every((wish) => !litB.gridText.includes(wish)));
  await evaluate(String.raw`document.getElementById('btn-wall-back').click(), true`);
  await waitForExpr(String.raw`document.getElementById('wall').hidden`, { timeout: 8000, label: '关闭树 B 祝福墙' });
  await sleep(500);
  const orbitB = await readSceneInfo();
  expect('树 B 关闭祝福墙后 3D 环绕恢复', orbitB.orbitPaused === false && orbitB.orbitEnabled === true, orbitB);
  const hintB = await readOrbitHint();
  expect('树 B 3D 环绕提示可见', hintB.exists && hintB.visible, hintB);

  // 两套主题的 3D 截图：优先用「主题对照树」（treeB 与 treeA 同主题时创建），否则用树 B
  const shotTreeId = extraTreeId || treeBId;
  if (shotTreeId !== treeBId) {
    await gotoTree(shotTreeId);
    await waitForExpr(String.raw`Boolean(document.body && document.body.classList.contains('is-revealing'))`, {
      timeout: 25000,
      interval: 50,
      label: '主题对照树进入揭幕',
    });
    await waitForExpr(String.raw`!document.body.classList.contains('is-revealing') && document.body.classList.contains('is-lit')`, {
      timeout: 25000,
      label: '主题对照树揭幕结束',
    });
    await sleep(700);
    const extraChrome = await readChrome();
    expect('主题对照树点亮后不自动开墙', extraChrome.wallHidden === true, extraChrome);
    await waitForExpr(
      String.raw`(() => { const w = document.getElementById('ornament-labels'); return w && !w.hidden && document.querySelectorAll('.ornament-label:not([hidden])').length > 0; })()`,
      { timeout: 8000, interval: 120, label: '主题对照树名字标签出现' }
    );
  }
  const shotScene = await readSceneInfo();
  expect(
    '第二套主题的 3D 截图树与树 A 视觉不同（theme 或 shape）',
    shotScene.themeId !== treeAVisual.themeId || shotScene.tiers !== treeAVisual.tiers || shotScene.radius !== treeAVisual.radius,
    { treeA: treeAVisual, shotTree: shotScene }
  );
  const hintShot = await readOrbitHint();
  expect('第二套主题的 3D 环绕提示可见', hintShot.exists && hintShot.visible, hintShot);
  await waitForExpr(String.raw`Boolean(window.__treeScene && window.__treeScene._greet) && window.__treeScene._greet.opacity > 0.5`, {
    timeout: 8000,
    interval: 100,
    label: '第二棵树的 Merry Christmas 淡入',
  });
  await expectNoHorizontalScroll('第二套主题点亮后 3D（390×844）');
  await shot('qa-20-themeB-3d-lit-mobile.png');

  // 四套背景点亮态截图（galaxy/fireplace/forest/lake）
  phase('B3b · 四套背景点亮态截图（galaxy/fireplace/forest/lake）');
  const bgShots = {
    galaxy: 'qa-21-bg-galaxy-mobile.png',
    fireplace: 'qa-22-bg-fireplace-mobile.png',
    forest: 'qa-23-bg-forest-mobile.png',
    lake: 'qa-24-bg-lake-mobile.png',
  };
  for (const bgTree of bgTrees) {
    await clearIdentity();
    await gotoTree(bgTree.id);
    await waitForExpr(String.raw`Boolean(document.body && document.body.classList.contains('is-revealing'))`, {
      timeout: 25000,
      interval: 50,
      label: `${bgTree.background} 背景树进入揭幕`,
    });
    await waitForExpr(String.raw`!document.body.classList.contains('is-revealing') && document.body.classList.contains('is-lit')`, {
      timeout: 25000,
      label: `${bgTree.background} 背景树揭幕结束`,
    });
    await sleep(700);
    const bgChrome = await readChrome();
    expect(`${bgTree.background} 背景树点亮后不自动开墙`, bgChrome.wallHidden === true, bgChrome);
    const bgScene = await readSceneInfo();
    expect(`${bgTree.background} 背景树 scene.background 与 tree.background 一致`, bgScene.background === bgTree.background, bgScene);
    await waitForExpr(
      String.raw`(() => { const w = document.getElementById('ornament-labels'); return w && !w.hidden && document.querySelectorAll('.ornament-label:not([hidden])').length > 0; })()`,
      { timeout: 8000, interval: 120, label: `${bgTree.background} 背景树名字标签` }
    );
    const bgLabels = await readLabels();
    expect(`${bgTree.background} 背景树名字标签 1..11`, bgLabels.count >= 1 && bgLabels.count <= 11, bgLabels.count);
    await waitForExpr(String.raw`Boolean(window.__treeScene && window.__treeScene._greet) && window.__treeScene._greet.opacity > 0.5`, {
      timeout: 8000,
      interval: 100,
      label: `${bgTree.background} 背景树 Merry Christmas 淡入`,
    });
    await expectNoHorizontalScroll(`${bgTree.background} 背景（390×844）`);
    await shot(bgShots[bgTree.background]);
  }

  phase('B4 · 点亮后桌面 1280×800（3D 环绕 / 名字标签）');
  await setViewport(1280, 800, 1, false);
  await sleep(900);
  const orbitDesktop = await readSceneInfo();
  expect('桌面端点亮后 3D 环绕仍开启', orbitDesktop.orbitEnabled === true, orbitDesktop);
  const desktopScene = await readSceneInfo();
  expect('桌面端当前背景为最后一棵背景树（lake）', desktopScene.background === 'lake', desktopScene);
  await waitForExpr(
    String.raw`(() => { const w = document.getElementById('ornament-labels'); return w && !w.hidden && document.querySelectorAll('.ornament-label:not([hidden])').length > 0; })()`,
    { timeout: 8000, interval: 120, label: '桌面端点后名字标签出现' }
  );
  await waitForExpr(String.raw`Boolean(window.__treeScene && window.__treeScene._greet) && window.__treeScene._greet.opacity > 0.5`, {
    timeout: 8000,
    interval: 100,
    label: '桌面端 Merry Christmas 淡入',
  });
  await expectNoHorizontalScroll('点亮后（1280×800）');
  await shot('qa-15-lit-desktop.png');
  assertPhaseClean('点亮后（页面）');

  phase('B5 · ALLOW_AFTER_LIGHT=1：点亮后只放开写祝福，种树仍锁定');
  await stopServer();
  const looseHealth = await startServer({ LIGHT_AT: LIT_LIGHT_AT, ALLOW_AFTER_LIGHT: '1' }, 'lit-loose');
  must(looseHealth.phase === 'lit', 'ALLOW_AFTER_LIGHT=1 重启后 phase = lit', looseHealth.phase);
  const looseSession = await apiSession(undefined);
  const looseWish = await apiWish(treeAId, looseSession.token, {
    wish: '点亮后放开的祝福（ALLOW_AFTER_LIGHT）',
    shape: 'ball',
    color: 'gold',
  });
  expect('ALLOW_AFTER_LIGHT=1 时点亮后写祝福 → 201', looseWish.status === 201, looseWish.status);
  const looseCreate = await apiCreateTree(looseSession.token, '点亮后仍不能种树');
  expect('ALLOW_AFTER_LIGHT=1 时点亮后种树仍 409 LOCKED', looseCreate.status === 409 && looseCreate.json?.error?.code === 'LOCKED', looseCreate.status);
  const looseTree = await http(`/api/tree/${treeAId}`);
  expect('ALLOW_AFTER_LIGHT=1 后树 A 总数 +1（6 → 7）', looseTree.json?.tree?.total === 7, looseTree.json?.tree?.total);
  await stopServer();
}

/* ================================================================== *
 * 报告
 * ================================================================== */

function printReport() {
  const passed = checks.filter((check) => check.ok).length;
  const failed = checks.filter((check) => !check.ok);
  console.log('\n════════════════════════════════════════');
  console.log(`QA 结果：通过 ${passed} 项，失败 ${failed.length} 项，截图 ${screenshots.length} 张`);
  if (failed.length) {
    console.log('\n失败项：');
    for (const item of failed) console.log(` ✘ [${item.phase}] ${item.name}${item.detail ? `\n    ${item.detail}` : ''}`);
  } else {
    console.log('✔ 全部通过');
  }
  if (pageErrors.length) {
    console.log('\n页面错误：');
    for (const error of pageErrors.slice(0, 20)) console.log(` - [${error.phase}] ${error.kind}: ${error.text}`);
  }
  console.log('\n截图：');
  for (const name of screenshots) console.log(` - .qa/${name}`);
  console.log('════════════════════════════════════════');

  try {
    writeFileSync(
      join(OUT_DIR, 'qa-report.json'),
      JSON.stringify({ finishedAt: new Date().toISOString(), passed, failed: failed.length, checks, pageErrors, screenshots }, null, 2)
    );
    const phases = [...new Set(checks.map((check) => check.phase))];
    const md = [
      '# 圣诞树（多树版）QA 报告（.qa/qa-report.md）',
      '',
      `- 生成时间：${new Date().toISOString()}`,
      `- 结果：**通过 ${passed} 项 / 失败 ${failed.length} 项**，截图 ${screenshots.length} 张`,
      `- 控制台 error / 网络 4xx：${pageErrors.length === 0 ? '无' : `${pageErrors.length} 条（见下）`}`,
      `- 临时服务器：\`${BASE}\`（DATA_FILE=\`.qa/qa-data.json\`，进程已在脚本结束时关闭）`,
      `- 浏览器：常驻无头 Edge，CDP 端口 ${CDP_PORT}；移动端 390×844 @DPR2，桌面 1280×800 @DPR1`,
      `- 覆盖阶段：${phases.join(' / ')}`,
      '',
      '## 失败项',
      '',
      ...(failed.length ? failed.map((item) => `- [${item.phase}] ${item.name}\n  - ${item.detail || '（无 detail）'}`) : ['- 无']),
      '',
      '## 截图索引（.qa/）',
      '',
      '| 文件 | 内容 |',
      '| --- | --- |',
      ...screenshots.map((name) => `| ${name} | ${SHOT_DESCRIPTIONS[name] || ''} |`),
      '',
      '## 页面错误',
      '',
      ...(pageErrors.length ? pageErrors.slice(0, 30).map((error) => `- [${error.phase}] ${error.kind}: ${error.text}`) : ['- 无']),
      '',
    ].join('\n');
    writeFileSync(join(OUT_DIR, 'qa-report.md'), md);
    console.log('详细结果：.qa/qa-report.json + .qa/qa-report.md');
  } catch (error) {
    console.error('写 QA 报告失败：', error.message);
  }
  return failed.length === 0;
}

/* ================================================================== *
 * 主流程
 * ================================================================== */

async function main() {
  console.log('「种一棵我的圣诞树」多树版端到端 QA');
  console.log(`  项目目录：${ROOT}`);
  console.log(`  临时服务器：${BASE}（DATA_FILE=.qa/qa-data.json）`);
  if (!existsSync(join(ROOT, 'server.mjs'))) throw new Error('找不到 server.mjs，请在仓库根目录运行');
  cleanQaData();

  try {
    const probe = await fetch(`${BASE}/api/health`, { cache: 'no-store' });
    if (probe.ok) throw new Error(`端口 ${PORT} 上已有服务在跑。请先关掉它，或用 QA_PORT=8792 node scripts/qa.mjs 换端口。`);
  } catch (error) {
    if (error instanceof Error && error.message.includes('已有服务在跑')) throw error;
  }

  await connectBrowser();
  try {
    await startServer({ RATE_LIMIT_PER_HOUR: '500', MAX_TREES_PER_IP_HOUR: '50' }, 'growing');
    await phaseApiBasics();

    const planted = await phasePlantTree();
    const friend = await phaseFriendFlow(planted.treeAId);
    const seeded = await phaseIsolation(planted.treeAId, friend.treeBId, planted, friend);
    await phaseSlotOrderScreenshot();
    await phaseFullRevealScreenshot(planted.treeAId);
    const adminInfo = await phaseRenameAndAdmin(planted.treeAId, friend.treeBId, planted, friend, seeded.crowd);
    const bgTrees = await phaseBackgroundTrees();
    await phaseRebuildFlow();
    await phaseLegacyMigration();
    await phaseLit(planted.treeAId, friend.treeBId, adminInfo.extraTreeId, adminInfo.treeAVisual, bgTrees);
  } catch (error) {
    expect(`执行中断：${error.message.split('\n')[0]}`, false, error.message);
    try {
      await shot('qa-fail.png');
    } catch {
      /* ignore */
    }
  } finally {
    try {
      await stopServer();
    } catch {
      /* ignore */
    }
    if (cdp) {
      if (targetId) {
        try {
          await cdp.send('Target.closeTarget', { targetId });
        } catch {
          /* ignore */
        }
      }
      cdp.close();
    }
  }
  const ok = printReport();
  process.exitCode = ok ? 0 : 1;
}

main().catch((error) => {
  console.error('\n[qa] 运行失败：', error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
