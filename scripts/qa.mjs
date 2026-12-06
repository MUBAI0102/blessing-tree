#!/usr/bin/env node
/**
 * 「把祝福挂上树」端到端 QA（零依赖，Node ≥ 20）
 *
 *   CDP_PORT=9223 node scripts/qa.mjs
 *
 * 做的事：
 *   1. 在 8791 端口起一个独立的 server.mjs（DATA_FILE=.qa/qa-data.json），通过公开 API 预热 15 条祝福；
 *   2. 用常驻无头 Edge（CDP）在 390×844 / 1280×800 两种视口打开真实页面，走完整流程：
 *      首屏（倒计时/总数/growth/CTA）→ composer（挂饰/颜色/祝福/字数/署名）→ 挂上动画 →
 *      result 页 → 分享卡（1080×1440，内容含祝福与「第 N 个祝福」）→ 点亮前祝福墙
 *      （本人可读、他人 .is-locked 且 DOM 中不出现他人 wish/name）；
 *   3. 停服 → 用 LIGHT_AT 已过去的时间 + 同一份数据重启 → 打开页面验证缩短版揭幕、
 *      自动开墙、全量可读、树上挂饰点击联动（真实 canvas 点击 → 打开墙 + 卡片高亮）；
 *   4. 期间校验：控制台无 error、无 404、移动端无横向滚动、API 原始 JSON 不泄露他人文字
 *      （点亮前 ornaments 不含 wish/name）、点亮后 wishes 全量、点亮后写祝福 409 LOCKED；
 *   5. 截图统一输出 .qa/qa-*.png，结果汇总到 .qa/qa-report.json，失败时打印清晰断言信息。
 *
 * 前置：需要一个已运行的常驻无头 Edge（由 Lead 用更高权限启动）：
 *   CDP_PORT=9223 node scripts/browser.mjs
 * 本脚本不会自己 spawn 浏览器、不会杀任何 msedge 进程。
 *
 * 可选环境变量：
 *   CDP_PORT  连接哪个 CDP 端口（默认 9223）
 *   QA_PORT   临时服务器端口（默认 8791；被占用会直接报错，避免误连别人的服务）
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
const SECRET = 'qa-secret-2026-12-24-do-not-use-in-production';
const ADMIN_KEY = 'qa-admin-key';

/* 点亮前的「现在」由真实时间决定：默认 LIGHT_AT（2026-12-24 20:00）远在未来 → growing。
 * 点亮阶段重启时把 START_AT / LIGHT_AT 都设到过去，制造「时间已经走过 12/24」的效果。 */
const LIT_START_AT = '2026-12-01T00:00:00+08:00';
const LIT_LIGHT_AT = '2026-12-04T20:00:00+08:00';
const SEED_COUNT = 15;

const OWNER_WISH = '愿这棵树上的每个祝福都被看见。';
const OWNER_NAME = '小粉';

/* 预热的 15 条祝福：走真实 POST /api/wish（每个 cid 只能挂 1 条 → 15 个 cid × 1 条）。
 * 这些文字必须足够独特，才能用来断言「点亮前 DOM / API 原始 JSON 里不出现」。 */
const SEED_WISHES = [
  '愿今年冬天，想见的人都能见到。',
  '希望外婆的身体一天比一天好。',
  '愿所爱之人平安，所念之事顺遂。',
  '明年想带爸妈去看一次海。',
  '愿我在春天之前，把冬天熬过去。',
  '祝你今晚睡个好觉，明天也顺利。',
  '想和喜欢的人一起看一场雪。',
  '愿我们都在各自的路上，越走越亮。',
  '希望明年的我，比今年更勇敢一点。',
  '愿妈妈少操一点心，多笑几次。',
  '想回家了，愿回家的路一直通畅。',
  '愿所有的等待，都有回音。',
  '希望考研上岸，能去想去的地方。',
  '愿我的朋友都能被温柔以待。',
  '今年想学会一件一直没学会的事。',
];
const SEED_NAMES = [
  '阿橘', '豆豆', '小满', '远山', '冬冬',
  '阿糖', '木木', '小鹿', '星河', '老周',
  '阿蓝', '果冻', 'Nina', '一只熊', '雪球',
];

/* ------------------------------------------------------------------ *
 * 断言 / 报告
 * ------------------------------------------------------------------ */

const checks = [];
const screenshots = [];
let currentPhase = 'setup';
let phaseErrorMark = 0;

function phase(name) {
  currentPhase = name;
  phaseErrorMark = pageErrors.length;
  console.log(`\n── ${name} ──`);
}

const expect = (name, condition, detail) => {
  const ok = Boolean(condition);
  let text = detail === undefined ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail);
  checks.push({ phase: currentPhase, name, ok, detail: text });
  console.log(`${ok ? '✔' : '✘'} ${name}${ok || !text ? '' : `\n    → ${text}`}`);
  return ok;
};

/** 流程关键断言：失败立即抛出（给出清晰断言信息，由 main 统一收尾） */
function must(condition, name, detail) {
  if (expect(name, condition, detail)) return;
  const text = detail === undefined ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail);
  throw new Error(`断言失败：${name}${text ? `\n  ${text}` : ''}`);
}

/* ------------------------------------------------------------------ *
 * HTTP（Node 侧，直接断言服务端原始响应）
 * ------------------------------------------------------------------ */

async function http(path, { method = 'GET', body, token, headers = {} } = {}) {
  const init = { method, cache: 'no-store', headers: { Accept: 'application/json', ...headers } };
  if (body !== undefined) init.headers['Content-Type'] = 'application/json';
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) init.body = JSON.stringify(body);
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

async function waitHealth(timeout = 20000) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`, { cache: 'no-store' });
      if (res.ok) return await res.json();
    } catch (error) {
      lastError = error;
    }
    await sleep(120);
  }
  throw new Error(`服务器 20s 内未就绪：${BASE}/api/health${lastError ? `（${lastError.message}）` : ''}`);
}

/** 启动独立的 server.mjs（stdio 全 ignore：受限沙箱里不要开管道） */
let serverProc = null;
async function startServer(extraEnv, label) {
  const env = {
    ...process.env,
    PORT: String(PORT),
    DATA_FILE,
    SECRET,
    ADMIN_KEY,
    NODE_ENV: 'test',
    ...extraEnv,
  };
  serverProc = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env,
    stdio: 'ignore',
    windowsHide: true,
  });
  serverProc.on('error', (error) => console.error('[qa] server spawn error:', error.message));
  const health = await waitHealth();
  console.log(`[qa] ${label} server ready: phase=${health.phase} total=${health.total}（${BASE}）`);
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

/** 清掉上一次的 QA 数据（只碰 .qa/qa-data.json*，不碰 .data/ 和别人的截图） */
function cleanQaData() {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const name of readdirSync(OUT_DIR)) {
    if (name.startsWith('qa-data.json')) {
      try {
        rmSync(join(OUT_DIR, name), { force: true, recursive: true });
      } catch {
        /* ignore */
      }
    }
  }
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
        if (msg.error) reject(new Error(`${msg.error.message}${msg.error.data ? `: ${msg.error.data}` : ''}`));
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

  once(method, timeout = 20000, sessionId = null) {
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

/* ------------------------------------------------------------------ *
 * 主流程状态
 * ------------------------------------------------------------------ */

const pageErrors = [];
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

  // 固定媒体特性：走「正常动效」路径（否则某些无头环境默认 prefers-reduced-motion: reduce，
  // 揭幕会被缩短到 1.2s，QA 就测不到标准动效与时长）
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
    const text = (params.args || [])
      .map((arg) => (arg.value !== undefined ? String(arg.value) : arg.description || ''))
      .join(' ');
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

/**
 * 在「下一次导航」开始前注入时间线探针：
 * 记录 #reveal / #reveal-witness / #wall 首次可见的 performance.now()，
 * 以及 document.visibilityState 的变化。这样后面 4~5 秒的高清截图不会污染揭幕时长测量。
 */
async function installTimelineProbe() {
  const source = String.raw`(() => {
    const mark = {
      readyAt: performance.now(),
      revealAt: null,
      wallAt: null,
      witnessAt: null,
      witnessText: '',
      bodyAtReveal: '',
      bodyAtWall: '',
      visibility: [],
      hiddenSeen: false,
    };
    window.__qaTimeline = mark;
    const noteVisibility = () => {
      const state = document.visibilityState;
      mark.visibility.push({ at: performance.now(), state });
      if (state === 'hidden') mark.hiddenSeen = true;
    };
    document.addEventListener('visibilitychange', noteVisibility);
    const recordWall = (wall) => {
      if (wall && !wall.hidden && mark.wallAt === null) {
        mark.wallAt = performance.now();
        mark.bodyAtWall = document.body ? document.body.className : '';
      }
    };
    const tick = () => {
      try {
        const reveal = document.getElementById('reveal');
        const witness = document.getElementById('reveal-witness');
        const wall = document.getElementById('wall');
        if (reveal && !reveal.hidden && mark.revealAt === null) {
          mark.revealAt = performance.now();
          mark.bodyAtReveal = document.body ? document.body.className : '';
        }
        if (witness && !witness.hidden && mark.witnessAt === null) {
          mark.witnessAt = performance.now();
          mark.witnessText = (witness.textContent || '').trim();
        }
        if (wall) {
          // 用 MutationObserver 同步记录「开墙」时刻，比 25ms 轮询更不容易被主线程渲染挤掉
          if (!mark.wallObserved) {
            mark.wallObserved = true;
            new MutationObserver(() => recordWall(wall)).observe(wall, {
              attributes: true,
              attributeFilter: ['hidden'],
            });
          }
          recordWall(wall);
        }
      } catch (error) {
        /* ignore */
      }
      if (mark.wallAt === null) setTimeout(tick, 25);
    };
    tick();
  })();`;
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source, runImmediately: false }, sessionId);
}

async function navigate(url) {
  const loaded = cdp.once('Page.loadEventFired', 25000, sessionId);
  await cdp.send('Page.navigate', { url }, sessionId);
  const event = await loaded;
  if (!event) throw new Error(`页面加载超时：${url}`);
}

async function shot(name) {
  const shotName = name.startsWith('qa-') ? name : `qa-${name}`;
  const file = join(OUT_DIR, shotName);
  const response = await Promise.race([
    cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }, sessionId),
    sleep(45000).then(() => {
      throw new Error('页面截图超时（45s）');
    }),
  ]);
  writeFileSync(file, Buffer.from(response.data, 'base64'));
  screenshots.push(shotName);
  console.log(`[qa] 截图 → .qa/${shotName}`);
}

/** 断言当前页面没有横向滚动（移动端布局硬要求） */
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

function assertPhaseClean(label) {
  const errors = pageErrors.slice(phaseErrorMark);
  expect(`${label} 控制台无 error / 网络无 4xx`, errors.length === 0, errors.slice(0, 8));
}

/* ------------------------------------------------------------------ *
 * 数据预热（走真实公开 API）
 * ------------------------------------------------------------------ */

function seedCid(index) {
  // 规则「每个 cid 只能挂 1 个祝福」：预热 15 条需要 15 个不同 cid（6 + 2 + 24 = 32 位）
  return `qaseed${String(index).padStart(2, '0')}${'0'.repeat(24)}`;
}

async function seedWishes() {
  const tokens = new Map();
  const records = [];
  for (let i = 0; i < SEED_COUNT; i += 1) {
    const cid = seedCid(i);
    let token = tokens.get(cid);
    if (!token) {
      const session = await http('/api/session', { method: 'POST', body: { cid } });
      must(session.status === 200 && session.json && session.json.token, `预热：/api/session 成功（cid ${cid}）`, session);
      token = session.json.token;
      tokens.set(cid, token);
    }
    const created = await http('/api/wish', {
      method: 'POST',
      token,
      body: {
        wish: SEED_WISHES[i],
        name: SEED_NAMES[i],
        shape: ['ball', 'star', 'bell', 'candy', 'snowflake'][i % 5],
        color: ['gold', 'ice', 'pearl', 'rose', 'pine', 'crimson'][i % 6],
      },
    });
    must(created.status === 201, `预热第 ${i + 1} 条祝福成功（201）`, `${created.status} ${created.text.slice(0, 200)}`);
    records.push(created.json.ornament);
  }
  return records;
}

/* ================================================================== *
 * 阶段 A：点亮前（growing）
 * ================================================================== */

async function phaseGrowingApi(seedRecords) {
  phase('A0 · 点亮前 API 断言（服务端原始 JSON）');

  const anonymous = await http('/api/state');
  must(anonymous.status === 200 && anonymous.json, 'GET /api/state 匿名可用（200）', anonymous.status);
  const state = anonymous.json;
  expect('phase = growing', state.phase === 'growing', state.phase);
  expect('total = 预热条数', state.total === SEED_COUNT, `${state.total} != ${SEED_COUNT}`);
  expect('点亮前 wishes === null', state.wishes === null, state.wishes);
  expect('匿名 mine = []', Array.isArray(state.mine) && state.mine.length === 0, state.mine);
  expect('ornaments 数量 = total', Array.isArray(state.ornaments) && state.ornaments.length === SEED_COUNT, state.ornaments?.length);

  const bareKeys = ['at', 'color', 'id', 'shape', 'slot'];
  const leaked = (state.ornaments || []).filter((ornament) => 'wish' in ornament || 'name' in ornament);
  const wrongKeys = (state.ornaments || []).filter((ornament) => {
    const keys = Object.keys(ornament).sort();
    return keys.length !== bareKeys.length || keys.join(',') !== bareKeys.join(',');
  });
  expect('ornaments 不含 wish/name 字段', leaked.length === 0, leaked.slice(0, 3));
  expect('ornaments 字段仅为 id/slot/shape/color/at', wrongKeys.length === 0, wrongKeys.slice(0, 3));

  const raw = anonymous.text;
  const leakedWishes = SEED_WISHES.filter((wish) => raw.includes(wish));
  const leakedNames = SEED_NAMES.filter((name) => raw.includes(name));
  expect('原始 JSON 不含任何他人 wish 文本', leakedWishes.length === 0, leakedWishes);
  expect('原始 JSON 不含任何他人 name', leakedNames.length === 0, leakedNames);
  expect('原始 JSON 不含 "wish"/"name" 键', !/"wish"\s*:/.test(raw) && !/"name"\s*:/.test(raw), raw.slice(0, 400));
  expect('growth 在 0..1', typeof state.growth === 'number' && state.growth >= 0 && state.growth <= 1, state.growth);
  expect('growth 保留 3 位小数', Math.abs(state.growth * 1000 - Math.round(state.growth * 1000)) < 1e-9, state.growth);

  // /api/state 带 token：本人 mine 可见，但 ornaments 仍是裸数据
  const ownerSession = await http('/api/session', { method: 'POST', body: {} });
  must(ownerSession.status === 200 && ownerSession.json?.token, '可创建匿名 QA 身份', ownerSession.status);
  return { seedRecords };
}

async function phaseGrowingBrowser(seedRecords) {
  phase('A1 · 点亮前首屏（移动端 390×844 / 桌面 1280×800）');

  await setViewport(390, 844, 2, true);
  await navigate(`${BASE}/`);
  await waitForExpr(
    String.raw`document.body.dataset.phase === 'growing' && (document.getElementById('stat-total').textContent || '').trim() !== '—'`,
    { timeout: 25000, label: '点亮前首屏渲染完成（phase=growing、总数已填）' }
  );

  const hero = await evaluate(String.raw`(() => {
    const g = (id) => document.getElementById(id);
    const countdown = g('hero-countdown');
    const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();
    return {
      phase: document.body.dataset.phase || '',
      total: clean(g('stat-total').textContent),
      growth: clean(g('stat-growth').textContent),
      countdownHidden: Boolean(countdown.hidden),
      countdown: clean(countdown.textContent),
      heroTitle: clean(g('hero-title').textContent),
      hang: clean(g('btn-hang').textContent),
      wall: clean(g('btn-wall').textContent),
      wallHidden: Boolean(g('btn-wall').hidden),
      note: clean(g('hero-note').textContent),
      noteHidden: Boolean(g('hero-note').hidden),
      brand: clean(g('brand-title').textContent),
      title: document.title,
      countdownNodes: countdown.children ? countdown.children.length : 0,
    };
  })()`);

  const state = (await http('/api/state')).json;
  must(hero.phase === 'growing', '首屏 body[data-phase] = growing', hero.phase);
  must(hero.total === String(state.total), '总数与 /api/state 一致', `${hero.total} != ${state.total}`);
  must(hero.growth === `${Math.round(state.growth * 100)}%`, 'growth 与 /api/state 一致', `${hero.growth} != ${Math.round(state.growth * 100)}%`);
  must(!hero.countdownHidden && hero.countdown.length > 0, '倒计时可见且有文案', hero);
  expect('倒计时含「天/时」单位（距 12/24 仍有天数）', /天/.test(hero.countdown) && /时/.test(hero.countdown), hero.countdown);
  expect('倒计时文案结构完整（距点亮 …）', hero.countdown.includes('距点亮'), hero.countdown);
  expect('首屏标题为「把祝福挂上树」（还没挂过）', hero.heroTitle === '把祝福挂上树', hero.heroTitle);
  must(/挂一个祝福/.test(hero.hang), 'CTA「挂一个祝福」可见', hero.hang);
  expect('次 CTA「看看这棵树」可见', /看看这棵树/.test(hero.wall) && hero.wallHidden === false, { wall: hero.wall, hidden: hero.wallHidden });
  expect('点亮前注脚可见（只有你自己看得到）', hero.noteHidden === false && /只有你自己看得到|只有你自己能看到/.test(hero.note), hero);
  expect('站点标题默认「平安夜 · 祝福树」', hero.brand === '平安夜 · 祝福树', hero.brand);
  await expectNoHorizontalScroll('首屏（390×844）');
  await shot('qa-01-hero-mobile.png');

  // 桌面 1280×800（DPR 1，避免大图截图卡住）
  phase('A2 · 点亮前首屏（桌面 1280×800）');
  await setViewport(1280, 800, 1, false);
  await sleep(900);
  const desktop = await evaluate(String.raw`(() => ({
    total: (document.getElementById('stat-total').textContent || '').trim(),
    treeRect: (() => { const c = document.getElementById('tree-canvas'); const r = c.getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
  }))()`);
  expect('桌面端总数仍正确', desktop.total === String(state.total), desktop.total);
  expect('桌面端 canvas 铺满视口（宽 ≥ 1200）', desktop.treeRect.w >= 1200, desktop.treeRect);
  await expectNoHorizontalScroll('首屏（1280×800）');
  await shot('qa-02-hero-desktop.png');

  // 回到移动端，进入 composer
  await setViewport(390, 844, 2, true);
  await sleep(600);

  phase('A3 · composer：选挂饰 / 选颜色 / 写祝福 / 字数 / 署名');
  await evaluate(String.raw`document.getElementById('btn-hang').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('composer').hidden`, { timeout: 8000, label: 'composer 打开' });
  // 等 sheetUp（0.46s）入场动画结束，截图才是最终不透明状态
  await sleep(700);

  const composer = await evaluate(String.raw`(() => {
    const g = (id) => document.getElementById(id);
    return {
      open: !g('composer').hidden,
      shapes: document.querySelectorAll('#picker-shapes [data-shape]').length,
      colors: document.querySelectorAll('#picker-colors [data-color]').length,
      previewShown: (() => { const c = g('ornament-preview'); return c && c.width > 0 && c.height > 0; })(),
      submitText: (g('btn-submit').textContent || '').replace(/\s+/g, ' ').trim(),
      quota: (document.getElementById('composer-quota')?.textContent || '').trim(),
    };
  })()`);
  expect('composer 已打开', composer.open);
  expect('5 种挂饰形状', composer.shapes === 5, composer.shapes);
  expect('6 种挂饰颜色', composer.colors === 6, composer.colors);
  expect('挂饰预览 canvas 已绘制', composer.previewShown);
  expect('提交按钮文案「挂上树」', /挂上树/.test(composer.submitText), composer.submitText);
  expect('配额文案存在', /只能挂|还可以挂|挂满/.test(composer.quota), composer.quota);
  expect('配额文案为「每人只能挂 1 个祝福」', /每人只能挂\s*1\s*个祝福/.test(composer.quota), composer.quota);

  // 选「星星」+「冰蓝」
  await evaluate(String.raw`document.querySelector('#picker-shapes [data-shape="star"]').click(), true`);
  await evaluate(String.raw`document.querySelector('#picker-colors [data-color="ice"]').click(), true`);
  const selected = await evaluate(String.raw`(() => ({
    shape: (document.querySelector('#picker-shapes .is-active') || {}).dataset?.shape || '',
    color: (document.querySelector('#picker-colors .is-active') || {}).dataset?.color || '',
    ariaChecked: (() => { const b = document.querySelector('#picker-shapes [data-shape="star"]'); return b ? b.getAttribute('aria-checked') || b.getAttribute('aria-pressed') || '' : ''; })(),
  }))()`);
  expect('形状选中态 .is-active = star', selected.shape === 'star', selected);
  expect('颜色选中态 .is-active = ice', selected.color === 'ice', selected);

  // 写入祝福 + 署名（触发 input 事件，让字数/状态联动）
  const filled = await evaluate(String.raw`(() => {
    const wish = ${JSON.stringify(OWNER_WISH)};
    const name = ${JSON.stringify(OWNER_NAME)};
    const ta = document.getElementById('wish-input');
    const ni = document.getElementById('name-input');
    const setTA = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    const setIN = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setTA.call(ta, wish);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    setIN.call(ni, name);
    ni.dispatchEvent(new Event('input', { bubbles: true }));
    return {
      wish: ta.value,
      name: ni.value,
      count: (document.getElementById('wish-count').textContent || '').trim(),
      expected: Array.from(wish).length,
      nameMaxLength: ni.getAttribute('maxlength'),
    };
  })()`);
  must(filled.wish === OWNER_WISH, '祝福已写入输入框', filled.wish);
  expect('字数计数器 = 祝福码点数', filled.count === String(filled.expected), `${filled.count} != ${filled.expected}`);
  expect('署名输入限制 12 字', filled.nameMaxLength === '12', filled.nameMaxLength);
  expect('署名已写入', filled.name === OWNER_NAME, filled.name);

  // 移动端 composer 必须「一屏」：不内部滚动、提交按钮与署名字段都在首屏视口内
  const composerFit = await evaluate(String.raw`(() => {
    const panel = document.querySelector('#composer .sheet-panel');
    const submit = document.getElementById('btn-submit');
    const name = document.getElementById('name-input');
    const wishInput = document.getElementById('wish-input');
    const rect = (node) => { const r = node.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; };
    return {
      innerHeight: window.innerHeight,
      submit: rect(submit),
      name: rect(name),
      wish: rect(wishInput),
      panelClientHeight: panel.clientHeight,
      panelScrollHeight: panel.scrollHeight,
      panelScrollable: panel.scrollHeight > panel.clientHeight + 2,
      submitVisible: submit.getBoundingClientRect().bottom <= window.innerHeight + 0.5,
      nameVisible: name.getBoundingClientRect().bottom <= window.innerHeight + 0.5,
      wishVisible: wishInput.getBoundingClientRect().bottom <= window.innerHeight + 0.5,
    };
  })()`);
  expect('composer 在 390×844 一屏显示（提交按钮在视口内）', composerFit.submitVisible, composerFit);
  expect('composer 面板无需内部滚动', !composerFit.panelScrollable, composerFit);
  expect('composer 署名 / 祝福输入框都在首屏视口内', composerFit.nameVisible && composerFit.wishVisible, composerFit);

  await expectNoHorizontalScroll('composer（390×844）');
  await shot('qa-03-composer-mobile.png');

  // 桌面端 composer 布局（1280×800，DPR 1）
  await setViewport(1280, 800, 1, false);
  await sleep(500);
  await expectNoHorizontalScroll('composer（1280×800）');
  await shot('qa-04-composer-desktop.png');
  await setViewport(390, 844, 2, true);
  await sleep(500);

  phase('A4 · 提交 → 挂上动画 → result 页');
  const plusBefore = (await http('/api/state')).json.total;
  await evaluate(String.raw`document.getElementById('btn-submit').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('result').hidden`, { timeout: 20000, label: 'result 页出现（含挂上动画）' });
  await sleep(1200);

  const expectedNo = plusBefore + 1;
  const result = await evaluate(String.raw`(() => {
    const g = (id) => document.getElementById(id);
    const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();
    return {
      no: clean(g('result-no').textContent),
      wish: clean(g('result-wish').textContent),
      title: clean(g('result-title').textContent),
      kicker: clean(document.querySelector('#result .result-kicker')?.textContent),
      shareBtn: clean(g('btn-share-card').textContent),
      meta: clean(g('result-meta').textContent),
      ornamentCanvas: (() => { const c = g('result-ornament'); return c ? [c.width, c.height] : null; })(),
      toast: g('toast').hidden ? '' : clean(g('toast').textContent),
    };
  })()`);
  must(result.wish === OWNER_WISH, 'result 页显示刚写的祝福', result.wish);
  expect(`result 页序号 = 第 ${expectedNo} 个`, result.no === String(expectedNo), `${result.no} != ${expectedNo}`);
  expect('result 页标题含「挂上树了」', /挂上树了/.test(result.title), result.title);
  expect('result 页 kicker 为「祝福已封存」', result.kicker === '祝福已封存', result.kicker);
  expect('result 页有「生成我的封存卡」按钮', /封存卡/.test(result.shareBtn), result.shareBtn);
  expect('result 页挂饰 canvas 已放大绘制', Array.isArray(result.ornamentCanvas) && result.ornamentCanvas[0] > 0, result.ornamentCanvas);
  expect('提交后没有错误 toast', result.toast === '', result.toast);

  // 新规则：每个 cid 只能挂 1 个祝福 —— 挂完 1 条后主 CTA 改成看树，第二次创建必须被 API 拒绝
  const ownerToken = await evaluate(String.raw`localStorage.getItem('tree.token') || ''`);
  must(ownerToken && ownerToken.length > 20, '页面持有本人 token（用于二次创建断言）', ownerToken?.slice(0, 10));
  const hangAfter = await evaluate(String.raw`(() => {
    const btn = document.getElementById('btn-hang');
    const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();
    return {
      label: clean(btn.textContent),
      disabled: Boolean(btn.disabled),
      wallHidden: Boolean(document.getElementById('btn-wall').hidden),
      heroTitle: clean(document.getElementById('hero-title').textContent),
      note: clean(document.getElementById('hero-note')?.textContent),
      noteHidden: Boolean(document.getElementById('hero-note')?.hidden),
    };
  })()`);
  expect('挂上 1 条后主 CTA 变为「看看这棵树」', hangAfter.label === '看看这棵树', hangAfter);
  expect('挂上 1 条后主 CTA 不再提供「挂祝福」', !/挂.*祝福/.test(hangAfter.label), hangAfter.label);
  expect('挂上 1 条后第二个「看看这棵树」按钮隐藏（去重）', hangAfter.wallHidden === true, hangAfter);
  expect('挂上 1 条后首屏标题变为「祝福挂好了」', hangAfter.heroTitle === '祝福挂好了', hangAfter.heroTitle);
  expect('挂上 1 条后重复注脚隐藏', hangAfter.noteHidden === true, hangAfter);
  const second = await http('/api/wish', {
    method: 'POST',
    token: ownerToken,
    body: { wish: '第二个祝福应该被规则拒绝', shape: 'ball', color: 'gold' },
  });
  expect('同一 cid 第二次 POST /api/wish → 409', second.status === 409, second.status);
  expect('第二次创建 error.code = LIMIT_REACHED', second.json?.error?.code === 'LIMIT_REACHED', second.json);
  expect(
    '第二次创建文案「每位访客最多挂 1 个祝福」',
    /每位访客最多挂\s*1\s*个祝福/.test(second.json?.error?.message || ''),
    second.json?.error
  );

  await expectNoHorizontalScroll('result（390×844）');
  await shot('qa-05-result-mobile.png');

  phase('A5 · 分享卡（1080×1440、含祝福与「第 N 个祝福」）');
  // 在页面里 hook fillText，收集分享卡实际绘制的文字（不改产品文件，只在 QA 运行时注入）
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
  const share = await evaluate(String.raw`(() => {
    const img = document.getElementById('share-img');
    const modal = document.getElementById('share-modal');
    return {
      open: !modal.hidden,
      srcPrefix: (img.src || '').slice(0, 22),
      width: img.naturalWidth,
      height: img.naturalHeight,
      hint: (modal.querySelector('.share-hint')?.textContent || '').trim(),
      texts: (window.__qaFillTexts || []).join(''),
      drawCalls: (window.__qaFillTexts || []).length,
    };
  })()`);
  must(share.width === 1080 && share.height === 1440, '分享卡尺寸 = 1080×1440', `${share.width}×${share.height}`);
  expect('分享卡为 data URL（长按可存图）', share.srcPrefix.startsWith('data:image/'), share.srcPrefix);
  must(share.texts.includes(OWNER_WISH), '分享卡内容包含祝福正文', share.texts.slice(0, 400));
  must(share.texts.includes(`第 ${expectedNo} 个祝福`), `分享卡内容包含「第 ${expectedNo} 个祝福」`, share.texts.slice(0, 400));
  expect('分享卡含署名', share.texts.includes(OWNER_NAME), share.texts.slice(0, 200));
  expect('分享卡绘制调用足够多（不是空图）', share.drawCalls > 50, share.drawCalls);
  expect('长按保存提示存在', /长按/.test(share.hint), share.hint);
  await expectNoHorizontalScroll('分享卡弹窗（390×844）');
  await shot('qa-06-share-card-mobile.png');

  // 关掉分享卡 + result
  await evaluate(String.raw`document.querySelector('#share-modal [data-close]').click(), true`);
  await waitForExpr(String.raw`document.getElementById('share-modal').hidden`, { timeout: 5000, label: '分享卡关闭' });
  await evaluate(String.raw`document.querySelector('#result [data-close]').click(), true`);
  await waitForExpr(String.raw`document.getElementById('result').hidden`, { timeout: 5000, label: 'result 关闭' });
  await sleep(300);

  phase('A5b · 每人只能挂 1 条：已挂满后的主 CTA 只能看树，不再打开 composer');
  const ctaAfter = await evaluate(String.raw`(() => ({
    label: (document.getElementById('btn-hang').textContent || '').replace(/\s+/g, ' ').trim(),
    wallHidden: Boolean(document.getElementById('btn-wall').hidden),
  }))()`);
  expect('result 关闭后主 CTA 仍为「看看这棵树」', ctaAfter.label === '看看这棵树', ctaAfter);
  await evaluate(String.raw`document.getElementById('btn-hang').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('wall').hidden`, { timeout: 8000, label: '主 CTA 打开祝福墙（而不是 composer）' });
  expect('点击主 CTA 不会打开 composer（没有第二个入口）', await evaluate(String.raw`document.getElementById('composer').hidden`));
  await evaluate(String.raw`document.getElementById('btn-wall-back').click(), true`);
  await waitForExpr(String.raw`document.getElementById('wall').hidden`, { timeout: 8000, label: '关闭祝福墙，回到树' });
  await sleep(300);

  phase('A6 · 点亮前祝福墙：本人可读、他人锁定且不泄露文字');
  const totalGrowing = (await http('/api/state')).json.total;
  await evaluate(String.raw`document.getElementById('btn-hang').click(), true`);
  await waitForExpr(String.raw`!document.getElementById('wall').hidden`, { timeout: 8000, label: '祝福墙打开' });
  await waitForExpr(
    String.raw`document.querySelectorAll('#wall-grid .wish-card:not(.is-skeleton)').length >= ${totalGrowing}`,
    { timeout: 12000, label: `祝福墙渲染 ${totalGrowing} 张卡片` }
  );
  await sleep(400);

  const wall = await evaluate(String.raw`(() => {
    const cards = Array.from(document.querySelectorAll('#wall-grid .wish-card'));
    const locked = cards.filter((card) => card.classList.contains('is-locked'));
    const mine = cards.filter((card) => card.classList.contains('is-mine'));
    const textOf = (node, sel) => { const n = node.querySelector(sel); return n ? (n.textContent || '').trim() : null; };
    return {
      open: !document.getElementById('wall').hidden,
      count: cards.length,
      lockedCount: locked.length,
      mineCount: mine.length,
      lockedTexts: locked.map((card) => (card.textContent || '').replace(/\s+/g, ' ').trim()),
      lockedWithAuthor: locked.filter((card) => card.querySelector('.wish-author')).length,
      gridText: document.getElementById('wall-grid').textContent || '',
      bodyText: document.body.innerText || '',
      mineWish: mine[0] ? textOf(mine[0], '.wish-text') : null,
      mineAuthor: mine[0] ? textOf(mine[0], '.wish-author') : null,
      wallCount: (document.getElementById('wall-count').textContent || '').trim(),
      wallTitle: (document.getElementById('wall-title').textContent || '').trim(),
      wallKicker: (document.getElementById('wall-kicker').textContent || '').trim(),
      lockLabels: locked.map((card) => (card.querySelector('.wish-lock')?.textContent || '').trim()),
    };
  })()`);

  must(wall.open, '祝福墙已打开');
  must(wall.count === totalGrowing, `卡片数 = total（${totalGrowing}）`, `${wall.count} != ${totalGrowing}`);
  must(wall.mineCount === 1, '本人卡片恰好 1 张（.is-mine）', wall.mineCount);
  must(wall.lockedCount === SEED_COUNT, `他人卡片全部锁定（${SEED_COUNT} 张 .is-locked）`, wall.lockedCount);
  must(wall.mineWish === OWNER_WISH, '本人卡片文字可读且正确', wall.mineWish);
  expect('本人卡片署名正确', wall.mineAuthor === OWNER_NAME, wall.mineAuthor);
  expect('锁定卡片显示「??? 的祝福」', wall.lockedTexts.every((text) => text.includes('???')), wall.lockedTexts.slice(0, 3));
  expect('锁定卡片不显示作者', wall.lockedWithAuthor === 0, wall.lockedWithAuthor);
  expect('锁定卡片标注「点亮后可见」', wall.lockLabels.every((text) => /点亮后可见/.test(text)), wall.lockLabels.slice(0, 3));
  expect('墙标题为「祝福都在这里」', wall.wallTitle === '祝福都在这里', wall.wallTitle);
  expect(`墙计数为「${totalGrowing} 个祝福」`, wall.wallCount.includes(`${totalGrowing} 个祝福`), wall.wallCount);
  expect('封存中的 kicker', /封存中的祝福/.test(wall.wallKicker), wall.wallKicker);

  // 打开墙时顶栏要收起，否则会和墙头大标题叠字
  await sleep(400);
  const wallChrome = await evaluate(String.raw`(() => {
    const topbar = document.querySelector('.topbar');
    const wallNode = document.getElementById('wall');
    const topbarStyle = topbar ? getComputedStyle(topbar) : null;
    const wallStyle = getComputedStyle(wallNode);
    return {
      bodyWallOpen: document.body.classList.contains('is-wall-open'),
      topbarOpacity: topbarStyle ? topbarStyle.opacity : null,
      topbarPointer: topbarStyle ? topbarStyle.pointerEvents : null,
      topbarRect: topbar ? topbar.getBoundingClientRect().height : null,
      wallBackground: wallStyle.backgroundColor,
      wallBgImage: (wallStyle.backgroundImage || '').slice(0, 60),
    };
  })()`);
  expect('点亮前墙打开时 body.is-wall-open', wallChrome.bodyWallOpen, wallChrome);
  expect(
    '点亮前墙打开时顶栏收起（不叠字）',
    wallChrome.topbarOpacity === '0' || wallChrome.topbarPointer === 'none',
    wallChrome
  );

  const leakedWishInDom = SEED_WISHES.filter((wish) => wall.gridText.includes(wish));
  const leakedNameInDom = SEED_NAMES.filter((name) => wall.bodyText.includes(name));
  expect('墙 DOM 文本不出现任何他人 wish', leakedWishInDom.length === 0, leakedWishInDom);
  expect('页面 DOM 文本不出现任何他人 name', leakedNameInDom.length === 0, leakedNameInDom);
  await expectNoHorizontalScroll('点亮前祝福墙（390×844）');
  await shot('qa-07-wall-growing-mobile.png');

  phase('A7 · 点亮前 API（带本人 token）与页面一致');
  const token = await evaluate(String.raw`localStorage.getItem('tree.token') || ''`);
  must(token && token.length > 20, '页面已持有身份 token', token?.slice(0, 12));
  const mineState = await http('/api/state', { token });
  must(mineState.status === 200, 'GET /api/state（带 token）200', mineState.status);
  const mine = mineState.json;
  expect('mine 含本人祝福文字', Array.isArray(mine.mine) && mine.mine.length === 1 && mine.mine[0].wish === OWNER_WISH, mine.mine);
  expect('mine 含本人署名', mine.mine?.[0]?.name === OWNER_NAME, mine.mine?.[0]?.name);
  expect('带 token 时 ornaments 仍不含 wish/name', (mine.ornaments || []).every((o) => !('wish' in o) && !('name' in o)));
  expect('wishes 仍为 null', mine.wishes === null, mine.wishes);
  const mineRaw = mineState.text;
  expect('原始 JSON 只在自己的 mine 里出现祝福一次', (mineRaw.split(OWNER_WISH).length - 1) === 1, mineRaw.split(OWNER_WISH).length - 1);
  const leakedMineRaw = SEED_WISHES.filter((wish) => mineRaw.includes(wish));
  expect('带 token 的原始 JSON 仍不含他人 wish', leakedMineRaw.length === 0, leakedMineRaw);
  expect('带 token 时 total 正确', mine.total === totalGrowing, `${mine.total} != ${totalGrowing}`);

  assertPhaseClean('点亮前 A1–A7（页面）');

  phase('A8 · 管理页设置发起人名字（标题联动，重启不丢）');
  const siteUpdate = await http(`/api/admin/site?key=${encodeURIComponent(ADMIN_KEY)}`, {
    method: 'POST',
    body: { hostName: OWNER_NAME },
  });
  must(siteUpdate.status === 200 && siteUpdate.json?.site?.hostName === OWNER_NAME, 'POST /api/admin/site 设置名字成功', siteUpdate.status);
  expect('设置后 site.title =「小粉的圣诞树」', siteUpdate.json?.site?.title === `${OWNER_NAME}的圣诞树`, siteUpdate.json?.site);
  const afterName = await http('/api/state');
  expect('/api/state.site.hostName = 小粉', afterName.json?.site?.hostName === OWNER_NAME, afterName.json?.site);
  expect('/api/state.site.title =「小粉的圣诞树」', afterName.json?.site?.title === `${OWNER_NAME}的圣诞树`, afterName.json?.site);
  const adminHtml = await http(`/admin?key=${encodeURIComponent(ADMIN_KEY)}`);
  expect(
    '管理页有「这棵树是谁的」表单并回填名字',
    adminHtml.status === 200 && adminHtml.text.includes('admin-host-name') && adminHtml.text.includes(`value="${OWNER_NAME}"`),
    adminHtml.status
  );

  // 重新打开页面，验证标题 / 浏览器标签页标题 / 身份 token 都正确
  await navigate(`${BASE}/`);
  await waitForExpr(
    String.raw`document.body.dataset.phase === 'growing' && (document.getElementById('brand-title').textContent || '').trim() === ${JSON.stringify(`${OWNER_NAME}的圣诞树`)}`,
    { timeout: 25000, label: '重新打开后站点标题变为「小粉的圣诞树」' }
  );
  const titled = await evaluate(String.raw`(() => {
    const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();
    return {
      brand: clean(document.getElementById('brand-title').textContent),
      docTitle: document.title,
      heroTitle: clean(document.getElementById('hero-title').textContent),
      hang: clean(document.getElementById('btn-hang').textContent),
      wallHidden: Boolean(document.getElementById('btn-wall').hidden),
      noteHidden: Boolean(document.getElementById('hero-note')?.hidden),
      token: localStorage.getItem('tree.token') || '',
      phase: document.body.dataset.phase || '',
    };
  })()`);
  expect('点亮前站点标题联动为「小粉的圣诞树」', titled.brand === `${OWNER_NAME}的圣诞树`, titled.brand);
  expect('浏览器标题联动为「小粉的圣诞树 · 把祝福挂上树」', titled.docTitle === `${OWNER_NAME}的圣诞树 · 把祝福挂上树`, titled.docTitle);
  expect('重新加载后阶段仍为 growing', titled.phase === 'growing', titled.phase);
  expect('重新加载后身份 token 保留', titled.token === token, titled.token?.slice(0, 10));
  // 「已挂 1 条 → 看树」状态：首屏标题「祝福挂好了」、主 CTA「看看这棵树」、注脚隐藏（qa-12 截图覆盖）
  expect('已挂 1 条时首屏标题为「祝福挂好了」', titled.heroTitle === '祝福挂好了', titled.heroTitle);
  expect('已挂 1 条时主 CTA 为「看看这棵树」', titled.hang === '看看这棵树', titled.hang);
  expect('已挂 1 条时第二个「看看这棵树」按钮隐藏', titled.wallHidden === true, titled.wallHidden);
  expect('已挂 1 条时重复注脚隐藏', titled.noteHidden === true, titled.noteHidden);
  await expectNoHorizontalScroll('改名后的首屏（390×844）');
  await shot('qa-12-title-mobile.png');

  assertPhaseClean('点亮前 A8（页面）');

  return { token, totalGrowing, expectedNo };
}

/* ================================================================== *
 * 阶段 B：点亮后（lit）
 * ================================================================== */

async function restartToLit() {
  phase('B0 · 用 LIGHT_AT=过去 重启服务（同一份数据）');
  await stopServer();
  const health = await startServer({ START_AT: LIT_START_AT, LIGHT_AT: LIT_LIGHT_AT }, 'lit');
  must(health.phase === 'lit', '重启后 /api/health phase = lit', health.phase);
  must(health.total === SEED_COUNT + 1, '重启后数据不丢（16 条祝福）', health.total);
  return health;
}

async function phaseLitApi(expectedNo, ownerToken) {
  phase('B1 · 点亮后 API 断言（wishes 全量、写祝福 409 LOCKED）');
  const anonymous = await http('/api/state');
  must(anonymous.status === 200 && anonymous.json, 'GET /api/state 匿名可用（200）', anonymous.status);
  const state = anonymous.json;
  expect('phase = lit', state.phase === 'lit', state.phase);
  expect('growth = 1', state.growth === 1, state.growth);
  expect('wishes 为全量数组', Array.isArray(state.wishes) && state.wishes.length === SEED_COUNT + 1, state.wishes?.length);
  expect('ornaments 与 wishes 数量一致', Array.isArray(state.ornaments) && state.ornaments.length === state.wishes?.length, state.ornaments?.length);
  expect('每条 wishes 都含 wish 文本', (state.wishes || []).every((item) => typeof item.wish === 'string' && item.wish.length > 0));
  const missing = SEED_WISHES.filter((wish) => !anonymous.text.includes(wish));
  expect('原始 JSON 含全部预热祝福', missing.length === 0, missing);
  expect('点亮后匿名 mine = []', Array.isArray(state.mine) && state.mine.length === 0, state.mine);
  expect('点亮后 ornaments 也带上全文（与 wishes 一致）', (state.ornaments || []).every((item) => typeof item.wish === 'string'));
  expect('重启后 site.hostName 持久化为「小粉」', state.site?.hostName === OWNER_NAME, state.site);
  expect('重启后 site.title =「小粉的圣诞树」', state.site?.title === `${OWNER_NAME}的圣诞树`, state.site);

  // 点亮后写祝福必须 409 LOCKED（用页面身份）
  const witnessSession = await http('/api/session', { method: 'POST', body: {} });
  must(witnessSession.status === 200, '点亮后可创建身份（用于写/见证断言）', witnessSession.status);
  const token = witnessSession.json.token;
  const forbidden = await http('/api/wish', {
    method: 'POST',
    token,
    body: { wish: '点亮之后不该还能挂祝福', shape: 'ball', color: 'gold' },
  });
  expect('点亮后 POST /api/wish → 409', forbidden.status === 409, forbidden.status);
  expect('409 的 error.code = LOCKED', forbidden.json?.error?.code === 'LOCKED', forbidden.json);

  // 管理页能读到全部文字
  const admin = await http(`/admin?key=${encodeURIComponent(ADMIN_KEY)}`);
  expect('GET /admin?key= 200', admin.status === 200, admin.status);
  expect('管理页含预热祝福全文', admin.text.includes(SEED_WISHES[0]) && admin.text.includes(OWNER_WISH));
  const adminJson = await http(`/api/admin/wishes?key=${encodeURIComponent(ADMIN_KEY)}`);
  expect('GET /api/admin/wishes 200 且 total 正确', adminJson.status === 200 && adminJson.json?.total === SEED_COUNT + 1, adminJson.json?.total);
  const ownerState = await http('/api/state', { token: ownerToken });
  expect('重启后本人 token 仍有效，mine 含本人祝福', ownerState.status === 200 && ownerState.json?.mine?.[0]?.wish === OWNER_WISH, ownerState.json?.mine);
  expect('点亮后 mine 仍只返回自己的祝福', Array.isArray(ownerState.json?.mine) && ownerState.json.mine.length === 1, ownerState.json?.mine?.length);
  return { expectedNo };
}

async function phaseLitBrowser(seedRecords, ownerToken) {
  phase('B2 · 点亮后打开页面：缩短版揭幕 → 自动开墙');
  await installTimelineProbe();
  await navigate(`${BASE}/`);
  const reduceMotion = await evaluate(String.raw`window.matchMedia('(prefers-reduced-motion: reduce)').matches`);
  await waitForExpr(String.raw`!document.getElementById('reveal').hidden`, {
    timeout: 25000,
    interval: 60,
    label: '揭幕层出现（#reveal 可见）',
  });
  const reveal = await evaluate(String.raw`(() => {
    const r = document.getElementById('reveal');
    return {
      open: !r.hidden,
      title: (document.getElementById('reveal-title').textContent || '').trim(),
      sub: (document.getElementById('reveal-sub').textContent || '').trim(),
      date: (document.querySelector('#reveal .reveal-date')?.textContent || '').trim(),
      bodyRevealing: document.body.classList.contains('is-revealing'),
      bodyLit: document.body.classList.contains('is-lit'),
      skipVisible: !document.getElementById('btn-skip-reveal').hidden,
    };
  })()`);
  must(reveal.open, '揭幕层已显示');
  expect('揭幕标题 = 点亮', reveal.title === '点亮', reveal.title);
  expect('首次进入点亮页显示缩短版文案「所有的祝福，一起亮了」', reveal.sub.includes('所有的祝福，一起亮了'), reveal.sub);
  expect('揭幕时 body.is-revealing', reveal.bodyRevealing);
  expect('揭幕时还没切到 is-lit（动画进行中）', !reveal.bodyLit);
  expect('有跳过按钮', reveal.skipVisible);
  expect('揭幕时祝福墙还没打开', await evaluate(String.raw`document.getElementById('wall').hidden`));

  // 揭幕时长由「导航前注入的时间线探针」测量（见 installTimelineProbe）：
  // elapsed = #wall 首次可见 − #reveal 首次可见，与 CDP evaluate / 截图耗时无关。
  await waitForExpr(String.raw`!document.getElementById('wall').hidden`, { timeout: 20000, label: '揭幕后自动打开祝福墙（无人工点击）' });
  // 等探针把「开墙」时刻落进时间线（MutationObserver 在下一微任务记录，这里给 2s 余量防主线程忙）
  await waitForExpr(String.raw`Boolean(window.__qaTimeline) && window.__qaTimeline.wallAt !== null`, {
    timeout: 2500,
    interval: 50,
    label: '时间线探针记录到开墙时刻',
  }).catch(() => {});
  const revealRecord = await evaluate(String.raw`(() => {
    const data = window.__qaTimeline || {};
    const before = (data.visibility || []).filter((item) => data.revealAt !== null && item.at <= (data.wallAt || Infinity));
    return {
      elapsed: data.wallAt === null || data.wallAt === undefined || data.revealAt === null ? null : data.wallAt - data.revealAt,
      revealAt: data.revealAt === null ? null : data.revealAt,
      wallAt: data.wallAt === null ? null : data.wallAt,
      bodyAtReveal: data.bodyAtReveal || '',
      bodyAtWall: data.bodyAtWall || '',
      hiddenSeen: Boolean(data.hiddenSeen),
      hiddenDuring: before.filter((item) => item.state === 'hidden').length,
      visibilityState: document.visibilityState,
      witnessSeen: data.witnessAt !== null && data.witnessAt !== undefined,
      witnessText: data.witnessText || '',
    };
  })()`);
  expect('揭幕时间线可测量（#reveal / #wall 首见时刻）', Number.isFinite(revealRecord.elapsed), revealRecord);
  const minMs = reduceMotion ? 800 : 1800;
  // 非初始揭幕是 9s 动画 + 1.5s 停留 + 0.7s 淡出（≈11s）；首屏点亮走的是缩短版（3s），必须 < 8s
  expect(
    `揭幕为缩短版并自动开墙（${Math.round(revealRecord.elapsed)}ms，reducedMotion=${reduceMotion}）`,
    Number.isFinite(revealRecord.elapsed) && revealRecord.elapsed < 8000 && revealRecord.elapsed >= minMs,
    `${revealRecord.elapsed}ms（范围 ${minMs}..8000ms，reducedMotion=${reduceMotion}）`
  );
  expect('揭幕期间 body.is-revealing、开墙时 body.is-lit', /is-revealing/.test(revealRecord.bodyAtReveal) && /is-lit/.test(revealRecord.bodyAtWall), revealRecord);
  expect('揭幕期间页面未被判为后台（无 hidden 节流）', !revealRecord.hiddenSeen && revealRecord.hiddenDuring === 0 && revealRecord.visibilityState === 'visible', {
    hiddenSeen: revealRecord.hiddenSeen,
    hiddenDuring: revealRecord.hiddenDuring,
    visibilityState: revealRecord.visibilityState,
  });
  expect(
    '揭幕显示见证序号（你是第 1 个看到它亮起来的人）',
    revealRecord.witnessSeen && /你是第\s*1\s*个看到它亮起来的人/.test(revealRecord.witnessText),
    revealRecord
  );
  await waitForExpr(String.raw`document.getElementById('reveal').hidden`, { timeout: 6000, label: '揭幕层收起' });
  expect('揭幕后 body.is-lit', await evaluate(String.raw`document.body.classList.contains('is-lit')`));
  assertPhaseClean('揭幕 B2（页面）');

  // B2b：再打开一次，专门截「揭幕中」的干净画面（截图耗时不影响上面的时长断言）
  phase('B2b · 揭幕截图（重新打开页面）');
  await navigate(`${BASE}/`);
  await waitForExpr(String.raw`!document.getElementById('reveal').hidden`, {
    timeout: 25000,
    interval: 60,
    label: '第二次揭幕层出现',
  });
  // 等 0.6s 的 hero 淡出过渡结束，揭幕层才是干净的画面
  await sleep(700);
  await shot('qa-08-reveal-mobile.png');
  await waitForExpr(String.raw`!document.getElementById('wall').hidden`, { timeout: 25000, label: '第二次揭幕自动开墙' });
  assertPhaseClean('揭幕截图 B2b（页面）');

  phase('B3 · 点亮后祝福墙：全量可读 + 与树联动');
  const totalLit = SEED_COUNT + 1;
  await waitForExpr(
    String.raw`document.querySelectorAll('#wall-grid .wish-card:not(.is-skeleton)').length >= ${totalLit}`,
    { timeout: 15000, label: `点亮后祝福墙渲染 ${totalLit} 张卡片` }
  );
  await sleep(500);

  const wall = await evaluate(String.raw`(() => {
    const cards = Array.from(document.querySelectorAll('#wall-grid .wish-card'));
    const textOf = (node, sel) => { const n = node.querySelector(sel); return n ? (n.textContent || '').trim() : null; };
    const byId = {};
    for (const card of cards) {
      byId[card.dataset.id] = { text: textOf(card, '.wish-text'), author: textOf(card, '.wish-author'), cls: card.className };
    }
    return {
      open: !document.getElementById('wall').hidden,
      count: cards.length,
      lockedCount: cards.filter((card) => card.classList.contains('is-locked')).length,
      mineCount: cards.filter((card) => card.classList.contains('is-mine')).length,
      clickableCount: cards.filter((card) => card.classList.contains('is-clickable')).length,
      emptyTexts: cards.filter((card) => !textOf(card, '.wish-text')).length,
      gridText: document.getElementById('wall-grid').textContent || '',
      bodyText: document.body.innerText || '',
      byId,
      wallCount: (document.getElementById('wall-count').textContent || '').trim(),
      wallTitle: (document.getElementById('wall-title').textContent || '').trim(),
      wallSub: (document.getElementById('wall-sub').textContent || '').trim(),
      wallFoot: (document.getElementById('wall-foot').textContent || '').trim(),
    };
  })()`);

  must(wall.open, '点亮后祝福墙已打开');
  must(wall.count === totalLit, `点亮后卡片数 = ${totalLit}`, `${wall.count} != ${totalLit}`);
  must(wall.lockedCount === 0, '点亮后没有锁定卡片（.is-locked = 0）', wall.lockedCount);
  expect('点亮后全部卡片可点击（联动树）', wall.clickableCount === totalLit, wall.clickableCount);
  expect('点亮后每张卡片都有祝福文字', wall.emptyTexts === 0, wall.emptyTexts);
  expect('墙标题为「所有的祝福都亮了」', wall.wallTitle === '所有的祝福都亮了', wall.wallTitle);
  expect(`墙计数为「${totalLit} 个祝福 · 全部打开」`, wall.wallCount.includes(`${totalLit} 个祝福`) && wall.wallCount.includes('全部打开'), wall.wallCount);
  expect('点亮后底部文案「平安夜快乐」', /平安夜快乐/.test(wall.wallFoot), wall.wallFoot);

  const missingLit = SEED_WISHES.filter((wish) => !wall.gridText.includes(wish));
  expect('点亮后 DOM 含全部预热祝福全文', missingLit.length === 0, missingLit);

  // 每条预热祝福都能按 id 找到卡片，且名字/文字对应
  const seedMismatch = [];
  for (let i = 0; i < seedRecords.length; i += 1) {
    const record = seedRecords[i];
    const card = wall.byId[record.id];
    if (!card) {
      seedMismatch.push(`缺卡片 ${record.id}`);
      continue;
    }
    if (card.text !== SEED_WISHES[i]) seedMismatch.push(`祝福不符 ${record.id}`);
    if (!card.author || !card.author.includes(SEED_NAMES[i])) seedMismatch.push(`署名不符 ${record.id}: ${card.author}`);
  }
  expect('每条预热祝福都出现在正确卡片上（文字 + 署名）', seedMismatch.length === 0, seedMismatch.slice(0, 5));
  const litMine = Object.values(wall.byId).find((card) => card.cls.includes('is-mine'));
  expect('本人卡片点亮后仍可读', litMine && litMine.text === OWNER_WISH, litMine);
  expect('点亮后可见全部署名（页面出现种子署名）', SEED_NAMES.slice(0, 3).every((name) => wall.bodyText.includes(name)), wall.bodyText.slice(0, 200));

  // 点亮态 hero：不再出现「再挂一个祝福」，主按钮改为「看看所有人的祝福」，标题带发起人名字
  const heroLit = await evaluate(String.raw`(() => {
    const g = (id) => document.getElementById(id);
    const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();
    return {
      hang: clean(g('btn-hang').textContent),
      hangDisabled: Boolean(g('btn-hang').disabled),
      wallHidden: Boolean(g('btn-wall').hidden),
      heroTitle: clean(g('hero-title').textContent),
      heroSub: clean(g('hero-sub').textContent),
      eyebrow: clean(g('hero-eyebrow').textContent),
      note: clean(g('hero-note').textContent),
      noteHidden: Boolean(g('hero-note').hidden),
      statsHidden: Boolean(g('hero-stats').hidden),
      brand: clean(g('brand-title').textContent),
      docTitle: document.title,
      totalLabel: clean(g('stat-total').parentElement.querySelector('.stat-label')?.textContent),
      growthLabel: clean(g('stat-growth').parentElement.querySelector('.stat-label')?.textContent),
    };
  })()`);
  expect('点亮态主 CTA 为「看看所有人的祝福」', heroLit.hang === '看看所有人的祝福', heroLit.hang);
  expect('点亮态 hero 不出现「再挂一个祝福」', !/再挂/.test(heroLit.hang) && !/再挂/.test(heroLit.heroTitle), heroLit);
  expect('点亮态隐藏第二个「看看这棵树」按钮', heroLit.wallHidden === true, heroLit.wallHidden);
  expect('点亮态 hero 标题为「祝福都亮了」', heroLit.heroTitle === '祝福都亮了', heroLit.heroTitle);
  expect('点亮态站点标题为「小粉的圣诞树」', heroLit.brand === `${OWNER_NAME}的圣诞树`, heroLit.brand);
  expect('点亮态浏览器标题为「小粉的圣诞树 · 把祝福挂上树」', heroLit.docTitle === `${OWNER_NAME}的圣诞树 · 把祝福挂上树`, heroLit.docTitle);
  expect('点亮态 eyebrow 为「日期 · 已点亮」', /已点亮$/.test(heroLit.eyebrow), heroLit.eyebrow);
  expect('点亮态副标题只留一句「N 个祝福，一起亮着。」', /^\d+ 个祝福，一起亮着。$/.test(heroLit.heroSub), heroLit.heroSub);
  expect('点亮态隐藏统计块（不再重复 40/100%）', heroLit.statsHidden === true, heroLit.statsHidden);
  expect('点亮态隐藏注脚（不显示发起人/见证序号）', heroLit.noteHidden === true, heroLit.noteHidden);

  await expectNoHorizontalScroll('点亮后祝福墙（390×844）');
  await shot('qa-09-wall-lit-mobile.png');

  // 点亮见证 API：页面 cid 已是最早的见证者，POST /api/witness 应返回 ordinal = 1
  const witness = await http('/api/witness', { method: 'POST', token: ownerToken });
  expect('点亮后 POST /api/witness → 200', witness.status === 200, witness.status);
  expect('页面本人的见证序号为 1（按 cid 去重）', Number(witness.json?.ordinal) === 1, witness.json);
  expect('witnessed 计数 ≥ 1', Number(witness.json?.witnessed) >= 1, witness.json);

  /* ---------------- 树上挂饰点击 → 打开墙 + 卡片联动的真实路径 ---------------- */
  assertPhaseClean('点亮后 B3（页面）');
  phase('B4 · 树上挂饰点击联动（真实 canvas 点击）');
  await evaluate(String.raw`document.getElementById('btn-wall-back').click(), true`);
  await waitForExpr(String.raw`document.getElementById('wall').hidden`, { timeout: 8000, label: '祝福墙关闭，回到树' });
  await sleep(300);

  // 在页面里用同尺寸离屏 canvas 复算槽位屏幕坐标（确定性槽位 → 与真实场景一致）
  const target = await evaluate(String.raw`(async () => {
    const canvas = document.getElementById('tree-canvas');
    const rect = canvas.getBoundingClientRect();
    const state = await (await fetch('/api/state', { cache: 'no-store' })).json();
    const list = Array.isArray(state.wishes) && state.wishes.length ? state.wishes : state.ornaments || [];
    if (!list.length) return { ok: false, reason: '没有挂饰' };
    // 选最后一条祝福：点击后墙会滚到靠底部的卡片，截图能和「点亮后墙顶部」区分开
    const item = list[list.length - 1];
    const { TreeScene } = await import('/js/tree.js');
    const probe = document.createElement('canvas');
    probe.style.cssText = 'position:fixed;left:-10000px;top:0;width:' + rect.width + 'px;height:' + rect.height + 'px;pointer-events:none;';
    document.body.appendChild(probe);
    let point = null;
    let error = null;
    try {
      const scene = new TreeScene(probe, { mode: 'lit', reducedMotion: true });
      point = scene.getSlotPoint(Number(item.slot) || 0);
      scene.destroy();
    } catch (err) {
      error = String((err && err.message) || err);
    }
    probe.remove();
    return { ok: Boolean(point), rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, point, id: item.id, slot: item.slot, text: item.wish || '', error };
  })()`);
  must(target.ok && target.point, '可计算树挂饰的屏幕坐标（getSlotPoint）', target);
  expect('挂饰坐标落在视口内', target.point.x >= 0 && target.point.x <= 390 && target.point.y >= 0 && target.point.y <= 844, target.point);

  // 装一个 MutationObserver，记录墙卡片是否被加上 .is-flash（抓「点击树上挂饰 → 高亮对应卡片」）
  await evaluate(String.raw`(() => {
    window.__qaFlash = { seen: false, id: null };
    const grid = document.getElementById('wall-grid');
    if (window.__qaFlashObserver) window.__qaFlashObserver.disconnect();
    window.__qaFlashObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const node = mutation.target;
        if (!node || !node.classList) continue;
        if (node.classList.contains('is-flash')) {
          window.__qaFlash.seen = true;
          window.__qaFlash.id = node.dataset ? node.dataset.id || null : null;
        }
      }
    });
    window.__qaFlashObserver.observe(grid, { subtree: true, attributes: true, attributeFilter: ['class'] });
    return true;
  })()`);

  const clickX = target.point.x + (target.rect.left || 0);
  const clickY = target.point.y + (target.rect.top || 0);
  await evaluate(String.raw`(() => {
    const canvas = document.getElementById('tree-canvas');
    const event = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: ${Number(clickX)},
      clientY: ${Number(clickY)},
    });
    canvas.dispatchEvent(event);
    return true;
  })()`);

  // 点击后：墙自动打开 → 卡片渲染 → .is-flash 高亮（分块渲染 + refreshState 重绘，给足余量）
  must(
    await waitForExpr(String.raw`!document.getElementById('wall').hidden`, { timeout: 10000, label: '点击树上挂饰后祝福墙打开' }).then(() => true).catch(() => false),
    '点击树上挂饰后祝福墙自动打开'
  );
  let linkage = null;
  const linkageDeadline = Date.now() + 8000;
  while (Date.now() < linkageDeadline) {
    linkage = await evaluate(String.raw`(() => ({
      flash: window.__qaFlash || { seen: false, id: null },
      wallOpen: !document.getElementById('wall').hidden,
      cardExists: Boolean(document.querySelector('.wish-card[data-id="${target.id}"]')),
      cardText: (document.querySelector('.wish-card[data-id="${target.id}"] .wish-text') || {}).textContent || null,
      cardCount: document.querySelectorAll('#wall-grid .wish-card').length,
    }))()`);
    if (linkage.cardExists && linkage.flash.seen) break;
    await sleep(250);
  }
  expect('点击树上挂饰后对应卡片高亮（.is-flash）', linkage.flash.seen && linkage.flash.id === target.id, linkage);
  expect(
    '联动卡片存在且文字正确',
    linkage.cardExists && linkage.cardText === target.text,
    { exists: linkage.cardExists, text: linkage.cardText, count: linkage.cardCount, expected: target.text }
  );
  // 等墙的入场过渡结束再截图（.is-flash 会保持 2.2s）
  await sleep(900);
  await expectNoHorizontalScroll('树点击联动后的祝福墙（390×844）');
  await shot('qa-10-tree-click-mobile.png');
  await sleep(1200);

  // 墙卡片点击（反向联动）不应报错
  await evaluate(String.raw`(() => { const card = document.querySelector('.wish-card[data-id="${target.id}"]'); if (card) card.click(); return true; })()`);
  await sleep(300);
  expect('点击墙卡片不产生未捕获异常', pageErrors.slice(phaseErrorMark).every((error) => error.kind !== 'exception'), pageErrors.slice(phaseErrorMark));

  assertPhaseClean('树点击联动 B4（页面）');
  phase('B5 · 点亮后桌面首屏（1280×800）');
  await setViewport(1280, 800, 1, false);
  await sleep(900);
  const litDesktop = await evaluate(String.raw`(() => ({
    total: (document.getElementById('stat-total').textContent || '').trim(),
    growth: (document.getElementById('stat-growth').textContent || '').trim(),
    bodyLit: document.body.classList.contains('is-lit'),
    headerPhase: (document.getElementById('topbar-phase').textContent || '').trim(),
    wallOpen: !document.getElementById('wall').hidden,
  }))()`);
  expect('桌面端点亮态：总数正确', litDesktop.total === String(totalLit), litDesktop.total);
  expect('桌面端点亮态：growth = 100%', litDesktop.growth === '100%', litDesktop.growth);
  expect('桌面端点亮态：body.is-lit', litDesktop.bodyLit);
  expect('桌面端顶栏显示已点亮', /已点亮/.test(litDesktop.headerPhase), litDesktop.headerPhase);
  const desktopChrome = await evaluate(String.raw`(() => {
    const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();
    return {
      hang: clean(document.getElementById('btn-hang').textContent),
      brand: clean(document.getElementById('brand-title').textContent),
      docTitle: document.title,
      wallHidden: Boolean(document.getElementById('btn-wall').hidden),
    };
  })()`);
  expect('桌面端点亮态主 CTA =「看看所有人的祝福」', desktopChrome.hang === '看看所有人的祝福', desktopChrome.hang);
  expect('桌面端点亮态标题为「小粉的圣诞树」', desktopChrome.brand === `${OWNER_NAME}的圣诞树`, desktopChrome.brand);
  expect('桌面端点亮态浏览器标题含发起人名字', desktopChrome.docTitle === `${OWNER_NAME}的圣诞树 · 把祝福挂上树`, desktopChrome.docTitle);
  expect('桌面端点亮态隐藏「看看这棵树」按钮', desktopChrome.wallHidden === true, desktopChrome.wallHidden);
  await expectNoHorizontalScroll('点亮后（1280×800）');
  await shot('qa-11-lit-desktop.png');

  assertPhaseClean('点亮后（页面）');
  return { totalLit };
}

/* ================================================================== *
 * 收尾 / 报告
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
  const errorKinds = new Map();
  for (const error of pageErrors) {
    const key = `${error.phase} / ${error.kind}`;
    errorKinds.set(key, (errorKinds.get(key) || 0) + 1);
  }
  if (errorKinds.size) {
    console.log('\n页面错误汇总：');
    for (const [key, count] of errorKinds) console.log(` - ${key} × ${count}`);
    for (const error of pageErrors.slice(0, 20)) console.log(`   [${error.phase}] ${error.kind}: ${error.text}`);
  }
  console.log('\n截图：');
  for (const name of screenshots) console.log(` - .qa/${name}`);
  console.log('════════════════════════════════════════');

  try {
    writeFileSync(
      join(OUT_DIR, 'qa-report.json'),
      JSON.stringify(
        {
          finishedAt: new Date().toISOString(),
          passed,
          failed: failed.length,
          checks,
          pageErrors,
          screenshots,
        },
        null,
        2
      )
    );
    const phases = [...new Set(checks.map((check) => check.phase))];
    const md = [
      '# 圣诞树 QA 报告（.qa/qa-report.md）',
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
      ...(failed.length
        ? failed.map((item) => `- [${item.phase}] ${item.name}\n  - ${item.detail || '（无 detail）'}`)
        : ['- 无']),
      '',
      '## 截图索引（.qa/）',
      '',
      '| 文件 | 说明 |',
      '| --- | --- |',
      '| qa-01-hero-mobile.png | 点亮前首屏 390×844（倒计时/总数/growth/CTA） |',
      '| qa-02-hero-desktop.png | 点亮前首屏 1280×800 |',
      '| qa-03-composer-mobile.png | composer 390×844（一屏、已选星星+冰蓝、已填祝福与署名） |',
      '| qa-04-composer-desktop.png | composer 1280×800 |',
      '| qa-05-result-mobile.png | 挂上动画后的 result 页（第 N 个祝福） |',
      '| qa-06-share-card-mobile.png | 分享卡弹窗（1080×1440 canvas） |',
      '| qa-07-wall-growing-mobile.png | 点亮前祝福墙（本人可读 / 他人锁定） |',
      '| qa-08-reveal-mobile.png | 点亮揭幕（缩短版，文案「所有的祝福，一起亮了」） |',
      '| qa-09-wall-lit-mobile.png | 点亮后祝福墙（全量可读） |',
      '| qa-10-tree-click-mobile.png | 点击树上挂饰后自动开墙并高亮对应卡片 |',
      '| qa-11-lit-desktop.png | 点亮后桌面 1280×800 |',
      '| qa-12-title-mobile.png | `/admin` 设名字后的标题 + 「已挂 1 条 → 祝福/挂好了 + 看看这棵树」状态 |',
      ...(screenshots.includes('qa-fail.png') ? ['| qa-fail.png | 执行中断时的现场截图 |'] : []),
      '',
      '## 页面错误',
      '',
      ...(pageErrors.length
        ? pageErrors.slice(0, 30).map((error) => `- [${error.phase}] ${error.kind}: ${error.text}`)
        : ['- 无']),
      '',
    ].join('\n');
    writeFileSync(join(OUT_DIR, 'qa-report.md'), md);
    console.log('详细结果：.qa/qa-report.json + .qa/qa-report.md');
  } catch (error) {
    console.error('写 .qa/qa-report.json/.md 失败：', error.message);
  }

  return failed.length === 0;
}

async function main() {
  console.log('「把祝福挂上树」端到端 QA');
  console.log(`  项目目录：${ROOT}`);
  console.log(`  临时服务器：${BASE}（DATA_FILE=.qa/qa-data.json）`);
  console.log(`  截图目录：.qa/`);

  if (!existsSync(join(ROOT, 'server.mjs'))) throw new Error('找不到 server.mjs，请在仓库根目录运行');
  cleanQaData();

  // CDP 端口上如果已经有别的服务，绝不 kill，直接报错让人确认
  try {
    const probe = await fetch(`${BASE}/api/health`, { cache: 'no-store' });
    if (probe.ok) {
      throw new Error(`端口 ${PORT} 上已有服务在跑（可能是别人/上次残留）。请先关掉它，或用 QA_PORT=8792 node scripts/qa.mjs 换端口。`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('已有服务在跑')) throw error;
  }

  await connectBrowser();

  let seedRecords = [];
  try {
    phase('A0 · 启动点亮前服务 + 数据预热');
    await startServer({}, 'growing');
    seedRecords = await seedWishes();
    must(seedRecords.length === SEED_COUNT, `预热 ${SEED_COUNT} 条祝福`, seedRecords.length);
    await phaseGrowingApi(seedRecords);

    const growing = await phaseGrowingBrowser(seedRecords);
    await restartToLit();
    await phaseLitApi(growing.expectedNo, growing.token);
    await phaseLitBrowser(seedRecords, growing.token);
  } catch (error) {
    expect(`执行中断：${error.message.split('\n')[0]}`, false, error.message);
    try {
      await shot('qa-fail.png');
    } catch {
      /* 失败时截图失败就算了 */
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
