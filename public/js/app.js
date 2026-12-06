/**
 * 把祝福挂上树 · 前端交互（零依赖，原生 ES module）
 *
 * 职责：
 *   - 身份（localStorage cid + token，POST /api/session）
 *   - GET /api/state 首屏渲染、服务端时间倒计时、growth/total
 *   - 挂祝福：挂饰选择器、预览、校验、POST /api/wish、飞入动画、结果页
 *   - 祝福墙：点亮前「本人可读 / 他人锁定」，点亮后全部可读，与树上挂饰互相联动
 *   - 12/24 20:00 自动揭幕；点亮态进入时播放缩短版揭幕并打开墙
 *   - 分享卡（sharecard.js）、toast、弹层焦点管理、微信 / iOS 兼容
 *
 * 只使用契约第 7 节的 TreeScene 接口；所有用户文字一律 textContent。
 */

import {
  TreeScene,
  SHAPES,
  COLORS,
  SHAPE_LABELS,
  COLOR_LABELS,
} from './tree.js';
import { renderShareCard } from './sharecard.js';

/* ------------------------------------------------------------------ *
 * 常量
 * ------------------------------------------------------------------ */

const LS_CID = 'tree.cid';
const LS_TOKEN = 'tree.token';
const MAX_WISHES = 3;
const MAX_SLOTS = 999;
const WISH_MAX = 60;
const NAME_MAX = 12;
const DEFAULT_TITLE = '平安夜 · 祝福树';
const EASE_FALLBACK = 700;
const CLOCK_TICK = 500;

const byId = (id) => document.getElementById(id);

/* ------------------------------------------------------------------ *
 * DOM
 * ------------------------------------------------------------------ */

const el = {
  body: document.body,
  canvas: byId('tree-canvas'),
  brandTitle: byId('brand-title'),
  topbarPhase: byId('topbar-phase'),
  btnInfo: byId('btn-info'),
  hero: byId('hero'),
  heroEyebrow: byId('hero-eyebrow'),
  heroTitle: byId('hero-title'),
  heroSub: byId('hero-sub'),
  heroCountdown: byId('hero-countdown'),
  heroStats: byId('hero-stats'),
  heroNote: byId('hero-note'),
  statTotal: byId('stat-total'),
  statGrowth: byId('stat-growth'),
  btnHang: byId('btn-hang'),
  btnWall: byId('btn-wall'),
  composer: byId('composer'),
  ornamentPreview: byId('ornament-preview'),
  pickerShapes: byId('picker-shapes'),
  pickerColors: byId('picker-colors'),
  wishInput: byId('wish-input'),
  wishCount: byId('wish-count'),
  nameInput: byId('name-input'),
  btnSubmit: byId('btn-submit'),
  result: byId('result'),
  resultKicker: document.querySelector('#result .result-kicker'),
  resultNo: byId('result-no'),
  resultOrnament: byId('result-ornament'),
  resultWish: byId('result-wish'),
  resultMeta: byId('result-meta'),
  btnShareCard: byId('btn-share-card'),
  btnResultWall: byId('btn-result-wall'),
  wall: byId('wall'),
  wallGrid: byId('wall-grid'),
  wallKicker: byId('wall-kicker'),
  wallTitle: byId('wall-title'),
  wallSub: byId('wall-sub'),
  wallFoot: byId('wall-foot'),
  wallCount: byId('wall-count'),
  btnWallBack: byId('btn-wall-back'),
  reveal: byId('reveal'),
  revealDate: document.querySelector('#reveal .reveal-date'),
  revealTitle: byId('reveal-title'),
  revealSub: byId('reveal-sub'),
  revealWitness: byId('reveal-witness'),
  btnSkipReveal: byId('btn-skip-reveal'),
  info: byId('info'),
  shareModal: byId('share-modal'),
  shareImg: byId('share-img'),
  toast: byId('toast'),
};

/* 首屏里由状态驱动的静态文案（默认值与 index.html 一致） */
const STAT_LABELS = {
  total: el.statTotal && el.statTotal.parentNode ? el.statTotal.parentNode.querySelector('.stat-label') : null,
  growth: el.statGrowth && el.statGrowth.parentNode ? el.statGrowth.parentNode.querySelector('.stat-label') : null,
};
const STAT_LABEL_DEFAULT = {
  total: (STAT_LABELS.total && STAT_LABELS.total.textContent.trim()) || '个祝福已封存',
  growth: (STAT_LABELS.growth && STAT_LABELS.growth.textContent.trim()) || '树已长成',
};

/* ------------------------------------------------------------------ *
 * 运行状态
 * ------------------------------------------------------------------ */

const S = {
  cid: '',
  token: '',
  identityPromise: null,

  state: null,
  phase: null, // 'growing' | 'lit' | null
  serverOffset: 0, // serverNow - Date.now()
  total: 0,
  mineCount: 0,
  witnessOrdinal: 0,
  witnessed: 0,

  scene: null,
  sceneMode: 'dark',
  ornSig: '',
  reducedMotion: false,

  reveal: 'idle', // idle | pending | running | done
  lightTriggered: false,

  lockedByServer: false,
  limitReached: false,
  submitting: false,
  lastSubmitAt: 0,

  currentResult: null,
  selectedShape: 'ball',
  selectedColor: 'gold',

  overlayStack: [],
  wallToken: 0,
  wallOpen: false,
  wallNeedsSkeleton: false,
  pendingScrollId: null,
  pendingFlashId: null,
  pendingFlashTimer: 0,
  iconObserver: null,

  fetching: null,
  booted: false,
  clockTimer: 0,
  toastTimer: 0,
  countUpToken: 0,
};

/* ------------------------------------------------------------------ *
 * 小工具
 * ------------------------------------------------------------------ */

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const clamp01 = (v) => Math.max(0, Math.min(1, v));

const pad2 = (n) => String(n).padStart(2, '0');

const codePoints = (str) => Array.from(String(str));

const codeLen = (str) => codePoints(str).length;

const serverNow = () => Date.now() + S.serverOffset;

const isLit = () => S.phase === 'lit';

const prefersReducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const canHover = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover)').matches;

const storage = {
  get(key) {
    try {
      return window.localStorage.getItem(key) || '';
    } catch (err) {
      return '';
    }
  },
  set(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (err) {
      /* 隐私模式 / 存储被禁用时静默降级 */
    }
  },
  del(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (err) {
      /* ignore */
    }
  },
};

function makeCid() {
  try {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID().replace(/-/g, '');
    }
  } catch (err) {
    /* fallthrough */
  }
  let out = '';
  try {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    out = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch (err) {
    out = '';
  }
  if (out.length < 32) {
    out = `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
    while (out.length < 32) out += Math.floor(Math.random() * 16).toString(16);
    out = out.slice(0, 32);
  }
  return out;
}

function setText(node, text) {
  if (node) node.textContent = text;
}

function setButtonLabel(btn, text, mark) {
  if (!btn) return;
  const label = document.createTextNode(text);
  if (mark) {
    const span = document.createElement('span');
    span.className = 'btn-mark';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = mark;
    btn.replaceChildren(label, span);
  } else {
    btn.replaceChildren(label);
  }
}

function setBusy(btn, busy, busyLabel) {
  if (!btn) return;
  if (busy) {
    if (!btn.dataset.idleLabel) btn.dataset.idleLabel = btn.textContent.trim();
    btn.classList.add('btn-busy');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    if (busyLabel) btn.textContent = busyLabel;
  } else {
    btn.classList.remove('btn-busy');
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    if (btn.dataset.idleLabel) btn.textContent = btn.dataset.idleLabel;
    delete btn.dataset.idleLabel;
  }
}

function centerOf(node) {
  if (!node || typeof node.getBoundingClientRect !== 'function') return null;
  const rect = node.getBoundingClientRect();
  if (!rect.width && !rect.height) return null;
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function dayLabel(at) {
  const t = Number(at);
  if (!Number.isFinite(t) || t <= 0) return '';
  try {
    const parts = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(new Date(t));
    const m = parts.find((p) => p.type === 'month');
    const d = parts.find((p) => p.type === 'day');
    if (m && d) return `${m.value}.${d.value}`;
  } catch (err) {
    /* ignore */
  }
  const date = new Date(t);
  return `${date.getMonth() + 1}.${date.getDate()}`;
}

function lightLabel(short) {
  const t = S.state && S.state.site ? S.state.site.lightAt : 0;
  const fallback = short ? '2026.12.24 20:00' : '12 月 24 日 20:00';
  if (!Number.isFinite(t) || t <= 0) return fallback;
  try {
    const parts = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(t));
    const pick = (type) => {
      const f = parts.find((p) => p.type === type);
      return f ? f.value : '';
    };
    const y = pick('year');
    const mo = pick('month');
    const d = pick('day');
    const h = pick('hour') === '24' ? '00' : pick('hour');
    const mi = pick('minute');
    if (!mo || !d) return fallback;
    if (short) return `${y}.${pad2(mo)}.${pad2(d)} ${pad2(h)}:${pad2(mi)}`;
    return `${mo} 月 ${d} 日 ${h}:${mi}`;
  } catch (err) {
    return fallback;
  }
}

function lightDateLabel() {
  const full = lightLabel(true);
  const space = full.indexOf(' ');
  return space > 0 ? full.slice(0, space) : full;
}

/* ------------------------------------------------------------------ *
 * HTTP / 身份
 * ------------------------------------------------------------------ */

function apiError(message, code, status) {
  const err = new Error(message);
  err.code = code || 'SERVER_ERROR';
  err.status = status || 0;
  return err;
}

function defaultHttpMessage(status) {
  if (status === 401) return '身份失效了，刷新一下页面再试';
  if (status === 404) return '接口不在，可能服务还没启动';
  if (status === 429) return '操作有点频繁，歇一会儿再试';
  if (status >= 500) return '服务器打了个盹，稍后再试';
  return '请求没成功，再试一次';
}

async function httpJson(path, { method = 'GET', body = null, auth = false, timeout = 15000 } = {}) {
  const headers = { Accept: 'application/json' };
  if (body != null) headers['Content-Type'] = 'application/json';
  if (auth && S.token) headers.Authorization = `Bearer ${S.token}`;

  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeout) : 0;

  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      cache: 'no-store',
      credentials: 'same-origin',
      body: body == null ? undefined : JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined,
    });
  } catch (err) {
    if (timer) clearTimeout(timer);
    const aborted = err && err.name === 'AbortError';
    throw apiError(aborted ? '请求超时了，再试一次' : '网络好像断了，检查一下再试', aborted ? 'TIMEOUT' : 'NETWORK');
  }
  if (timer) clearTimeout(timer);

  let data = null;
  const text = await res.text().catch(() => '');
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (err) {
      data = null;
    }
  }
  return { res, data };
}

async function requestSession(cid) {
  const { res, data } = await httpJson('/api/session', {
    method: 'POST',
    body: { cid },
    auth: false,
  });
  if (!res.ok) {
    const msg = data && data.error && data.error.message;
    throw apiError(msg || '身份创建失败', (data && data.error && data.error.code) || 'UNAUTHORIZED', res.status);
  }
  const nextCid = data && typeof data.cid === 'string' && data.cid ? data.cid : cid;
  const token = data && typeof data.token === 'string' ? data.token : '';
  if (!token) throw apiError('身份创建失败', 'UNAUTHORIZED', res.status);
  S.cid = nextCid;
  S.token = token;
  storage.set(LS_CID, S.cid);
  storage.set(LS_TOKEN, S.token);
}

function ensureIdentity(force) {
  if (!force && S.token) return Promise.resolve();
  if (!force && S.identityPromise) return S.identityPromise;

  S.identityPromise = (async () => {
    if (!S.cid) S.cid = storage.get(LS_CID) || makeCid();
    storage.set(LS_CID, S.cid);
    if (!S.token) S.token = storage.get(LS_TOKEN);
    if (!S.token) await requestSession(S.cid);
  })().finally(() => {
    S.identityPromise = null;
  });

  return S.identityPromise;
}

async function recoverIdentity() {
  try {
    await requestSession(S.cid || makeCid());
  } catch (err) {
    // 旧 cid 换不出 token，就彻底重建身份
    S.cid = makeCid();
    S.token = '';
    storage.set(LS_CID, S.cid);
    storage.del(LS_TOKEN);
    await requestSession(S.cid);
  }
}

async function api(path, { method = 'GET', body = null, auth = true, timeout = 15000 } = {}) {
  if (auth) await ensureIdentity(false);

  let { res, data } = await httpJson(path, { method, body, auth, timeout });

  if (res.status === 401 && auth) {
    // 401：重建身份后重试一次
    await recoverIdentity();
    ({ res, data } = await httpJson(path, { method, body, auth, timeout }));
  }

  if (!res.ok) {
    const info = data && data.error ? data.error : null;
    throw apiError(
      (info && info.message) || defaultHttpMessage(res.status),
      (info && info.code) || 'SERVER_ERROR',
      res.status
    );
  }
  return data;
}

/* ------------------------------------------------------------------ *
 * state 归一化
 * ------------------------------------------------------------------ */

function normalizeState(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const siteRaw = data.site && typeof data.site === 'object' ? data.site : {};

  const now = Number(data.now);
  const lightAt = Number(siteRaw.lightAt) || 0;
  const startAt = Number(siteRaw.startAt) || 0;

  let phase = data.phase === 'lit' ? 'lit' : data.phase === 'growing' ? 'growing' : null;
  if (!phase) phase = lightAt > 0 && now >= lightAt ? 'lit' : 'growing';

  const ornaments = Array.isArray(data.ornaments)
    ? data.ornaments.filter((o) => o && typeof o === 'object')
    : [];
  const mine = Array.isArray(data.mine) ? data.mine.filter((o) => o && typeof o === 'object') : [];
  const wishes = Array.isArray(data.wishes) ? data.wishes.filter((o) => o && typeof o === 'object') : null;

  const totalRaw = Number(data.total);
  const total = Number.isFinite(totalRaw) ? totalRaw : ornaments.length;

  return {
    site: {
      title:
        typeof siteRaw.title === 'string' && siteRaw.title.trim() ? siteRaw.title.trim() : DEFAULT_TITLE,
      hostName: typeof siteRaw.hostName === 'string' ? siteRaw.hostName.trim() : '',
      startAt,
      lightAt,
    },
    now: Number.isFinite(now) ? now : Date.now(),
    phase,
    growth: clamp01(Number(data.growth) || 0),
    total: Math.max(0, total),
    witnessed: Number.isFinite(Number(data.witnessed)) ? Number(data.witnessed) : 0,
    ornaments,
    mine,
    wishes,
  };
}

async function fetchState() {
  return normalizeState(await api('/api/state', { auth: true }));
}

function refreshState({ silent = true } = {}) {
  if (S.fetching) return S.fetching;
  S.fetching = (async () => {
    try {
      const data = await fetchState();
      S.serverOffset = data.now - Date.now();
      applyState(data);
      return data;
    } catch (err) {
      if (!silent) toast(err.message || '没刷新出来，再试一次', 'error');
      return null;
    } finally {
      S.fetching = null;
    }
  })();
  return S.fetching;
}

/* ------------------------------------------------------------------ *
 * 场景
 * ------------------------------------------------------------------ */

function sceneOrnamentList() {
  if (!S.state) return [];
  const source = S.state.ornaments.length
    ? S.state.ornaments
    : Array.isArray(S.state.wishes)
    ? S.state.wishes
    : [];
  return source
    .filter((o) => o && o.shape && o.color)
    .map((o) => ({ id: String(o.id || ''), slot: Number(o.slot) || 0, shape: o.shape, color: o.color }));
}

function ornSignature(list) {
  return list
    .map((o) => `${o.id}:${o.shape}:${o.color}:${o.slot}`)
    .sort()
    .join('|');
}

function ensureScene() {
  if (S.scene || !el.canvas) return;
  try {
    S.scene = new TreeScene(el.canvas, {
      mode: 'dark',
      growth: S.state ? S.state.growth : 0,
      onOrnamentClick: handleTreeOrnamentClick,
      reducedMotion: S.reducedMotion,
    });
    S.sceneMode = 'dark';
  } catch (err) {
    console.error('[tree] 初始化失败', err);
    S.scene = null;
  }
}

function syncScene() {
  ensureScene();
  if (!S.scene || !S.state) return;
  try {
    S.scene.setGrowth(S.state.growth);
  } catch (err) {
    /* ignore */
  }
  const list = sceneOrnamentList();
  const sig = ornSignature(list);
  if (sig !== S.ornSig) {
    try {
      S.scene.setOrnaments(list);
      S.ornSig = sig;
    } catch (err) {
      /* ignore */
    }
  }
  if (isLit() && S.reveal === 'done' && S.sceneMode !== 'lit') {
    try {
      S.scene.setMode('lit');
      S.sceneMode = 'lit';
    } catch (err) {
      /* ignore */
    }
  }
}

function drawOrnament(canvas, shape, color, { zoom = 1, mode } = {}) {
  if (!canvas) return;
  const w = canvas.width || 120;
  const h = canvas.height || 120;
  const paintMode = mode || (isLit() ? 'lit' : 'dark');
  try {
    if (zoom > 1.02) {
      const tmp = document.createElement('canvas');
      tmp.width = w * 2;
      tmp.height = h * 2;
      TreeScene.drawPreview(tmp, { shape, color, size: tmp.width, mode: paintMode });
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d');
      ctx.clearRect(0, 0, w, h);
      const dw = w * zoom;
      const dh = h * zoom;
      ctx.drawImage(tmp, (w - dw) / 2, (h - dh) / 2, dw, dh);
      return;
    }
    TreeScene.drawPreview(canvas, { shape, color, size: w, mode: paintMode });
  } catch (err) {
    /* 画不出来就把画布留空，不影响流程 */
  }
}

/**
 * 站点显示名：
 *   - 发起人填了名字（hostName 非空字符串）→「小粉的圣诞树」
 *   - 没填 → 用服务端给的 site.title（默认「平安夜 · 祝福树」）
 */
function siteDisplayTitle() {
  const site = S.state && S.state.site;
  if (!site) return DEFAULT_TITLE;
  const hostName = typeof site.hostName === 'string' ? site.hostName.trim() : '';
  if (hostName) return `${hostName}的圣诞树`;
  return site.title || DEFAULT_TITLE;
}

/** 浏览器标签页标题：有发起人时带「· 把祝福挂上树」，没有则用站点名本身 */
function siteDocumentTitle() {
  const site = S.state && S.state.site;
  const hostName = site && typeof site.hostName === 'string' ? site.hostName.trim() : '';
  if (hostName) return `${hostName}的圣诞树 · 把祝福挂上树`;
  return (site && site.title) || DEFAULT_TITLE;
}

/* ------------------------------------------------------------------ *
 * 首屏 / chrome
 * ------------------------------------------------------------------ */

function markLoading(on) {
  [el.statTotal, el.statGrowth].forEach((node) => {
    if (node) node.classList.toggle('is-loading', Boolean(on));
  });
}

function animateNumber(node, from, to, duration) {
  if (!node) return;
  const start = Number.isFinite(from) ? from : 0;
  const end = Number.isFinite(to) ? to : 0;
  const token = ++S.countUpToken;

  if (S.reducedMotion || duration <= 0 || start === end) {
    node.textContent = String(end);
    return;
  }
  const started = performance.now();
  const step = (t) => {
    if (token !== S.countUpToken) return;
    const p = clamp01((t - started) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    node.textContent = String(Math.round(start + (end - start) * eased));
    if (p < 1) requestAnimationFrame(step);
    else node.textContent = String(end);
  };
  requestAnimationFrame(step);
}

function applyState(data, { initial = false } = {}) {
  const prev = S.state;
  const prevPhase = prev ? prev.phase : null;
  const prevTotal = prev ? prev.total : 0;

  S.state = data;
  S.phase = data.phase;
  S.total = data.total;
  S.mineCount = data.mine.length;
  if (data.witnessed) S.witnessed = data.witnessed;

  syncScene();
  renderChrome({ animate: !initial && prevTotal !== data.total, prevTotal });

  if (initial && isLit()) {
    scheduleReveal({ initial: true });
  } else if (!initial && isLit() && prevPhase !== 'lit') {
    scheduleReveal({ initial: false });
  }

  if (!initial && S.wallOpen) renderWall();
}

function renderChrome({ animate = false, prevTotal = 0 } = {}) {
  if (!S.state) return;
  const lit = isLit();
  const total = S.total;
  const mine = S.mineCount;
  const full = S.limitReached || total >= MAX_SLOTS;

  setText(el.brandTitle, siteDisplayTitle());
  document.body.classList.toggle('is-lit', lit && S.reveal === 'done');
  document.body.dataset.phase = S.phase;

  // 首屏 eyebrow / 标题 / 副标题 / 统计标签
  setText(el.heroEyebrow, lit ? `${lightDateLabel()} · 已点亮` : '2026 · 平安夜');
  setHeroTitle(lit);
  if (lit) {
    // 点亮后首屏只留一行：N 个祝福，一起亮着。
    setText(el.heroSub, total > 0 ? `${total} 个祝福，一起亮着。` : '树亮了，还没有祝福。');
  } else if (mine > 0) {
    setRich(el.heroSub, '你的祝福已经挂上去了。', '点亮之前，谁也看不到它——除了你。');
  } else {
    setRich(el.heroSub, '这棵树从今天开始长。', '挂上你的祝福，12 月 24 日 20:00，一起点亮。');
  }
  setText(STAT_LABELS.total, lit ? '个祝福已点亮' : STAT_LABEL_DEFAULT.total);
  setText(STAT_LABELS.growth, lit ? '树已点亮' : STAT_LABEL_DEFAULT.growth);

  // 点亮后这两块整块收掉（数字块 / 发起人与见证那句），点亮前保持现状
  if (el.heroStats) el.heroStats.hidden = lit;
  if (el.heroNote) el.heroNote.hidden = lit;

  if (animate) animateNumber(el.statTotal, prevTotal, total, 620);
  else if (el.statTotal) el.statTotal.textContent = String(total);
  if (el.statGrowth) {
    el.statGrowth.textContent = `${Math.round(S.state.growth * 100)}%`;
  }
  markLoading(false);

  // 主按钮：点亮前挂祝福；点亮后只有一个动作——去看看所有人的祝福
  let hangLabel = '挂一个祝福';
  let hangMark = '✦';
  let hangDisabled = false;
  if (lit) {
    hangLabel = '看看所有人的祝福';
    hangMark = '';
  } else if (full) {
    hangLabel = '树已经挂满 999 个祝福';
    hangMark = '';
    hangDisabled = true;
  } else if (S.lockedByServer) {
    hangLabel = '祝福已经封存';
    hangMark = '';
    hangDisabled = true;
  } else if (mine >= MAX_WISHES) {
    hangLabel = '已挂满 3 个祝福';
    hangMark = '';
    hangDisabled = true;
  } else if (mine > 0) {
    hangLabel = '再挂一个祝福';
    hangMark = '✦';
  }
  if (el.btnHang) {
    setButtonLabel(el.btnHang, hangLabel, hangMark);
    el.btnHang.disabled = hangDisabled;
    el.btnHang.classList.toggle('is-disabled', hangDisabled);
  }

  // 点亮后主按钮已经承担「看墙」，不需要第二个同样功能的按钮
  if (el.btnWall) {
    el.btnWall.hidden = lit;
    setButtonLabel(el.btnWall, '看看这棵树');
  }

  // 注脚：点亮后整条隐藏，不再讲发起人和见证序号
  if (!lit) {
    let note;
    if (S.lockedByServer) {
      note = '所有的祝福都已经封存了。12 月 24 日 20:00，回来一起点亮。';
    } else if (mine > 0) {
      note = `你已经挂上 ${mine} 个祝福（每人最多 ${MAX_WISHES} 个）。点亮之前，只有你自己看得到。`;
    } else if (full) {
      note = '这棵树的 999 个挂位已经满了。平安夜 20:00，回来看看它亮。';
    } else {
      note = '点亮之前，只有你自己看得到你的祝福';
    }
    setText(el.heroNote, note);
  }

  if (lit) {
    if (el.heroCountdown) el.heroCountdown.hidden = true;
    setText(el.topbarPhase, `已点亮 · ${total} 个祝福`);
  }
  document.title = siteDocumentTitle();
}

function setHeroTitle(lit) {
  if (!el.heroTitle) return;
  const lines = lit ? ['祝福', '都亮了'] : ['把祝福', '挂上树'];
  const spans = lines.map((text) => {
    const span = document.createElement('span');
    span.textContent = text;
    return span;
  });
  el.heroTitle.replaceChildren(...spans);
}

function setRich(node, line1, line2) {
  if (!node) return;
  node.replaceChildren(document.createTextNode(line1));
  if (line2) {
    node.appendChild(document.createElement('br'));
    node.appendChild(document.createTextNode(line2));
  }
}

/* ------------------------------------------------------------------ *
 * 倒计时（服务端时间）
 * ------------------------------------------------------------------ */

function countdownNodes(remain) {
  const nodes = [];
  const label = document.createElement('span');
  label.className = 'countdown-label';
  label.textContent = '距点亮';
  nodes.push(label);

  const t = Math.max(0, remain);
  const seconds = Math.floor(t / 1000);
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  const push = (num, unit) => {
    const b = document.createElement('b');
    b.textContent = typeof num === 'number' ? pad2(num) : String(num);
    const span = document.createElement('span');
    span.textContent = unit;
    nodes.push(b, span);
  };

  if (days > 0) {
    push(days, '天');
    push(hours, '时');
    push(minutes, '分');
  } else {
    push(hours, '时');
    push(minutes, '分');
    push(secs, '秒');
  }
  return nodes;
}

function shortCountdown(remain) {
  const t = Math.max(0, remain);
  const seconds = Math.floor(t / 1000);
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (days > 0) return `${days} 天 ${pad2(hours)}:${pad2(minutes)}`;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(secs)}`;
}

function updateCountdown(remain) {
  if (!el.heroCountdown) return;
  if (isLit() || S.reveal !== 'idle' || S.lightTriggered) {
    el.heroCountdown.hidden = true;
    return;
  }
  el.heroCountdown.hidden = false;
  el.heroCountdown.replaceChildren(...countdownNodes(remain));
}

function tickClock() {
  if (!S.state) return;
  const now = serverNow();
  const lightAt = S.state.site.lightAt;

  if (!isLit()) {
    if (!lightAt) return; // 服务端没给时间就不要倒计时/自动点亮
    const remain = lightAt - now;
    if (S.reveal !== 'idle') {
      setText(el.topbarPhase, '正在点亮…');
      updateCountdown(0);
    } else {
      setText(el.topbarPhase, `距点亮 ${shortCountdown(remain)}`);
      updateCountdown(remain);
    }
    if (remain <= 0 && !S.lightTriggered) {
      S.lightTriggered = true;
      enterLightMode();
    }
  }
}

/* ------------------------------------------------------------------ *
 * 揭幕
 * ------------------------------------------------------------------ */

function scheduleReveal({ initial }) {
  if (S.reveal !== 'idle') return;
  S.reveal = 'pending';
  runReveal({ initial }).catch((err) => {
    console.error('[reveal]', err);
    S.reveal = 'done';
    document.body.classList.remove('is-revealing');
    el.reveal.hidden = true;
    openWall();
  });
}

async function enterLightMode() {
  // 再和服务端确认一次（客户端时钟可能略快）
  for (let i = 0; i < 6; i++) {
    try {
      const data = await fetchState();
      S.serverOffset = data.now - Date.now();
      applyState(data);
      if (data.phase === 'lit') break;
    } catch (err) {
      /* 网络抖一下，继续等 */
    }
    await wait(900);
  }
  scheduleReveal({ initial: false });
}

async function postWitness() {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const data = await api('/api/witness', { method: 'POST' });
      if (data && Number.isFinite(Number(data.ordinal))) {
        S.witnessOrdinal = Number(data.ordinal);
        if (Number.isFinite(Number(data.witnessed))) S.witnessed = Number(data.witnessed);
        // 墙已经开着时，把「你是第 N 个…」补上
        if (S.wallOpen) updateWallHead();
      }
      return data || null;
    } catch (err) {
      if (err && err.code === 'LOCKED') {
        await wait(800);
        continue;
      }
      return null;
    }
  }
  return null;
}

async function runReveal({ initial }) {
  S.reveal = 'running';
  el.body.classList.add('is-revealing');

  if (el.reveal) el.reveal.hidden = false;
  if (el.reveal) el.reveal.classList.remove('is-out');
  setText(el.revealDate, `${lightLabel(true)}`);
  setText(el.revealTitle, '点亮');
  setText(
    el.revealSub,
    initial ? '所有的祝福，一起亮了' : '树亮了。所有封存的祝福，在这一刻打开。'
  );
  if (el.revealWitness) {
    el.revealWitness.hidden = true;
    el.revealWitness.textContent = '';
  }

  const witnessPromise = postWitness();

  const duration = S.reducedMotion ? 1200 : initial ? 3000 : 9000;
  let skipped = false;
  let resolveSkip = null;
  const skipPromise = new Promise((resolve) => {
    resolveSkip = resolve;
  });

  const onSkip = () => {
    skipped = true;
    try {
      if (S.scene) S.scene.setLitInstant();
    } catch (err) {
      /* ignore */
    }
    if (resolveSkip) resolveSkip();
  };
  if (el.btnSkipReveal) el.btnSkipReveal.addEventListener('click', onSkip, { once: true });

  let revealPromise = Promise.resolve();
  try {
    if (S.scene) revealPromise = S.scene.playReveal({ duration });
    else S.sceneMode = 'lit';
  } catch (err) {
    revealPromise = Promise.resolve();
  }

  await Promise.race([revealPromise.catch(() => {}), skipPromise]);

  // 见证序号（等它一下，但不阻塞太久）
  const witness = await Promise.race([witnessPromise, wait(1400)]);
  const ordinal = witness && Number.isFinite(Number(witness.ordinal)) ? Number(witness.ordinal) : 0;
  const witnessed = witness && Number.isFinite(Number(witness.witnessed)) ? Number(witness.witnessed) : S.witnessed;
  if (el.revealWitness) {
    if (ordinal) {
      let line = `你是第 ${ordinal} 个看到它亮起来的人`;
      if (witnessed > ordinal) line += ` · 一共 ${witnessed} 人回来过`;
      el.revealWitness.textContent = line;
      el.revealWitness.hidden = false;
    } else if (witnessed > 0) {
      el.revealWitness.textContent = `已经有 ${witnessed} 个人看到它亮起来了`;
      el.revealWitness.hidden = false;
    }
  }

  if (!skipped) {
    await wait(S.reducedMotion ? 0 : initial ? 900 : 1500);
  } else {
    await wait(120);
  }

  if (el.reveal) {
    el.reveal.classList.add('is-out');
    await wait(S.reducedMotion ? 40 : EASE_FALLBACK);
    el.reveal.hidden = true;
  }

  S.phase = 'lit';
  S.reveal = 'done';
  el.body.classList.remove('is-revealing');
  el.body.classList.add('is-lit');

  try {
    if (S.scene) {
      S.scene.setMode('lit');
      S.sceneMode = 'lit';
    }
  } catch (err) {
    /* ignore */
  }

  try {
    const data = await fetchState();
    S.serverOffset = data.now - Date.now();
    applyState(data);
  } catch (err) {
    /* 用现有数据 */
  }
  renderChrome();

  // 揭幕期间用户可能还开着别的弹层，先收掉再进祝福墙
  ['composer', 'result', 'info', 'share-modal'].forEach((name) => {
    if (isOverlayOpen(name)) closeOverlay(name);
  });
  openWall();
}

/* ------------------------------------------------------------------ *
 * 弹层管理 / 焦点 / 滚动锁
 * ------------------------------------------------------------------ */

const OVERLAY_FOCUS = {
  composer: () => {
    const first = el.pickerShapes ? el.pickerShapes.querySelector('button') : null;
    return canHover() ? el.wishInput : first || el.btnSubmit;
  },
  result: () => el.btnShareCard,
  info: () => {
    const node = el.info ? el.info.querySelector('.modal-close') : null;
    return node;
  },
  'share-modal': () => {
    const node = el.shareModal ? el.shareModal.querySelector('.btn') : null;
    return node;
  },
  wall: () => el.btnWallBack,
};
function overlayEl(name) {
  return byId(name);
}

function isOverlayOpen(name) {
  return S.overlayStack.some((item) => item.name === name);
}

function topOverlay() {
  return S.overlayStack.length ? S.overlayStack[S.overlayStack.length - 1] : null;
}

function openOverlay(name) {
  const node = overlayEl(name);
  if (!node) return;
  if (isOverlayOpen(name)) return;

  const prevFocus = document.activeElement;
  node.hidden = false;
  node.dataset.open = '1';
  S.overlayStack.push({ name, node, prevFocus });
  el.body.classList.add('is-locked');
  if (name === 'wall') {
    el.body.classList.add('is-wall-open');
    S.wallOpen = true;
  }
  if (name === 'share-modal') {
    el.body.classList.add('is-share-open');
  }

  // 焦点管理
  let target = null;
  try {
    const picker = OVERLAY_FOCUS[name];
    target = picker ? picker() : null;
  } catch (err) {
    target = null;
  }
  if (!target) target = node.querySelector('button, [href], input, textarea, [tabindex]');
  // 移动端打开墙时不要给「回到树」画焦点环：焦点给墙容器，键盘 Tab 仍然从返回键开始
  if (name === 'wall' && !canHover() && el.wall) {
    el.wall.setAttribute('tabindex', '-1');
    target = el.wall;
  }
  if (target && typeof target.focus === 'function') {
    try {
      target.focus({ preventScroll: true });
    } catch (err) {
      target.focus();
    }
  }
}

function closeOverlay(name) {
  const index = S.overlayStack.map((item) => item.name).lastIndexOf(name);
  if (index < 0) {
    const node = overlayEl(name);
    if (node) node.hidden = true;
    return;
  }
  const [item] = S.overlayStack.splice(index, 1);
  item.node.hidden = true;
  delete item.node.dataset.open;

  if (name === 'wall') {
    el.body.classList.remove('is-wall-open');
    S.wallOpen = false;
    S.pendingFlashId = null;
    clearTimeout(S.pendingFlashTimer);
  }
  if (name === 'share-modal') el.body.classList.remove('is-share-open');
  if (!S.overlayStack.length) el.body.classList.remove('is-locked');

  const top = topOverlay();
  const focusTarget = top ? null : item.prevFocus;
  if (focusTarget && typeof focusTarget.focus === 'function') {
    try {
      focusTarget.focus({ preventScroll: true });
    } catch (err) {
      /* ignore */
    }
  }
}

function trapFocus(event) {
  const top = topOverlay();
  if (!top) return;
  const focusables = Array.from(
    top.node.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((node) => node.offsetParent !== null || node === document.activeElement);

  if (!focusables.length) {
    event.preventDefault();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;

  if (event.shiftKey) {
    if (active === first || !top.node.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (active === last || !top.node.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}

/* ------------------------------------------------------------------ *
 * Toast
 * ------------------------------------------------------------------ */

function toast(message, type) {
  if (!el.toast) return;
  el.toast.textContent = String(message);
  el.toast.hidden = false;
  el.toast.classList.toggle('is-error', type === 'error');
  // 重新触发入场动画
  el.toast.style.animation = 'none';
  void el.toast.offsetWidth;
  el.toast.style.animation = '';
  clearTimeout(S.toastTimer);
  S.toastTimer = setTimeout(() => {
    el.toast.hidden = true;
  }, type === 'error' ? 3800 : 3000);
}

/* ------------------------------------------------------------------ *
 * 首屏错误
 * ------------------------------------------------------------------ */

function clearBootError() {
  const node = byId('boot-error');
  if (node && node.parentNode) node.parentNode.removeChild(node);
}

function showBootError(err) {
  clearBootError();
  const box = document.createElement('div');
  box.className = 'hero-error';
  box.id = 'boot-error';

  const text = document.createElement('p');
  text.textContent = `还没连上这棵树：${(err && err.message) || '网络不太顺'}`;
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'btn btn-ghost btn-sm';
  retry.textContent = '重新连接';
  retry.addEventListener('click', () => {
    retry.disabled = true;
    retry.textContent = '连接中…';
    boot({ retry: true });
  });

  box.appendChild(text);
  box.appendChild(retry);
  el.hero.appendChild(box);
}

/* ------------------------------------------------------------------ *
 * 挂饰选择器
 * ------------------------------------------------------------------ */

function buildPickers() {
  if (el.pickerShapes) {
    el.pickerShapes.replaceChildren();
    SHAPES.forEach((shape) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pick pick-shape';
      btn.dataset.shape = shape;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', 'false');
      btn.setAttribute('aria-label', SHAPE_LABELS[shape] || shape);

      const canvas = document.createElement('canvas');
      canvas.width = 72;
      canvas.height = 72;
      canvas.className = 'pick-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      btn.appendChild(canvas);

      const label = document.createElement('span');
      label.className = 'pick-label';
      label.textContent = SHAPE_LABELS[shape] || shape;
      btn.appendChild(label);

      btn.addEventListener('click', () => selectShape(shape));
      el.pickerShapes.appendChild(btn);
    });
    updatePickerShapes();
    drawShapePreviews();
  }

  if (el.pickerColors) {
    el.pickerColors.replaceChildren();
    COLORS.forEach((color) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pick pick-color';
      btn.dataset.color = color;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', 'false');
      btn.setAttribute('aria-label', COLOR_LABELS[color] || color);
      btn.title = COLOR_LABELS[color] || color;

      const dot = document.createElement('span');
      dot.className = 'pick-dot';
      dot.setAttribute('aria-hidden', 'true');
      btn.appendChild(dot);

      btn.addEventListener('click', () => selectColor(color));
      el.pickerColors.appendChild(btn);
    });
    updatePickerColors();
  }
}

function selectShape(shape) {
  if (!SHAPES.includes(shape)) return;
  S.selectedShape = shape;
  updatePickerShapes();
  updatePreview();
}

function selectColor(color) {
  if (!COLORS.includes(color)) return;
  S.selectedColor = color;
  updatePickerColors();
  drawShapePreviews();
  updatePreview();
}

function drawShapePreviews() {
  if (!el.pickerShapes) return;
  el.pickerShapes.querySelectorAll('.pick-shape').forEach((btn) => {
    const canvas = btn.querySelector('canvas');
    if (!canvas) return;
    drawOrnament(canvas, btn.dataset.shape, S.selectedColor, { zoom: 1.25, mode: 'dark' });
  });
}

function updatePickerShapes() {
  if (!el.pickerShapes) return;
  const buttons = el.pickerShapes.querySelectorAll('.pick-shape');
  buttons.forEach((btn) => {
    const active = btn.dataset.shape === S.selectedShape;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });
}

function updatePickerColors() {
  if (!el.pickerColors) return;
  const buttons = el.pickerColors.querySelectorAll('.pick-color');
  buttons.forEach((btn) => {
    const active = btn.dataset.color === S.selectedColor;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });
}

function updatePreview() {
  if (!el.ornamentPreview) return;
  drawOrnament(el.ornamentPreview, S.selectedShape, S.selectedColor, {
    mode: 'dark',
  });
}

function randomizeSelection() {
  S.selectedShape = SHAPES[Math.floor(Math.random() * SHAPES.length)];
  S.selectedColor = COLORS[Math.floor(Math.random() * COLORS.length)];
  updatePickerShapes();
  updatePickerColors();
  updatePreview();
}

/* ------------------------------------------------------------------ *
 * 挂祝福
 * ------------------------------------------------------------------ */

/**
 * 首屏主按钮：
 *   点亮前 → 挂祝福
 *   点亮后 → 直接看所有人的祝福（服务端已关闭挂祝福，不再提供第二个「再挂一个」）
 */
function handlePrimaryAction() {
  if (isLit()) {
    openWall();
    return;
  }
  openComposer();
}

function openComposer() {
  if (!S.state) {
    toast('还没连上这棵树，稍等一下再试', 'error');
    return;
  }
  if (isOverlayOpen('composer')) return;

  if (S.lockedByServer) {
    toast('祝福已经封存了');
    return;
  }
  if (S.limitReached || S.total >= MAX_SLOTS) {
    toast('这棵树的 999 个挂位已经满了，抱歉');
    return;
  }
  if (S.mineCount >= MAX_WISHES) {
    toast(`每人最多挂 ${MAX_WISHES} 个祝福，你已经挂满了`);
    return;
  }

  if (!S.selectedShape) S.selectedShape = 'ball';
  if (!S.selectedColor) S.selectedColor = 'gold';
  updatePickerShapes();
  updatePickerColors();
  updatePreview();
  updateWishCount();
  renderComposerQuota();
  openOverlay('composer');
}

function renderComposerQuota() {
  const panel = el.composer ? el.composer.querySelector('.sheet-panel') : null;
  if (!panel) return;
  let node = byId('composer-quota');
  if (!node) {
    node = document.createElement('p');
    node.id = 'composer-quota';
    node.className = 'composer-quota';
    const submit = byId('btn-submit');
    if (submit && submit.parentNode === panel) panel.insertBefore(node, submit);
    else panel.appendChild(node);
  }
  const left = Math.max(0, MAX_WISHES - S.mineCount);
  node.textContent = left > 0 ? `你还可以挂 ${left} 个祝福` : `已经挂满 ${MAX_WISHES} 个祝福了`;
}

function updateWishCount() {
  if (!el.wishInput || !el.wishCount) return;
  const len = codeLen(el.wishInput.value);
  if (len > WISH_MAX) {
    el.wishInput.value = codePoints(el.wishInput.value).slice(0, WISH_MAX).join('');
  }
  el.wishCount.textContent = String(Math.min(codeLen(el.wishInput.value), WISH_MAX));
}

function resetComposerForm() {
  if (el.wishInput) el.wishInput.value = '';
  if (el.nameInput) el.nameInput.value = '';
  updateWishCount();
}

function wishErrorMessage(err) {
  const code = err && err.code;
  if (code === 'LIMIT_REACHED') {
    S.limitReached = true;
    return '这棵树的 999 个挂位已经满了。平安夜回来看看它亮吧。';
  }
  if (code === 'LOCKED') {
    S.lockedByServer = true;
    return '祝福已经封存。12 月 24 日 20:00，整棵树会一起亮。';
  }
  if (code === 'RATE_LIMITED') {
    return '挂得有点快，歇一会儿再试';
  }
  if (code === 'BAD_INPUT') {
    return (err && err.message) || '这句话好像不太合适，换个说法试试';
  }
  if (code === 'UNAUTHORIZED') {
    return '身份好像出了问题，刷新一下页面再挂';
  }
  if (code === 'NETWORK' || code === 'TIMEOUT') {
    return (err && err.message) || '网络好像断了，再试一次';
  }
  return (err && err.message) || '没挂上去，再试一次';
}

async function submitWish() {
  if (S.submitting) return;
  if (!S.state) {
    toast('还没连上这棵树，稍等一下再试', 'error');
    return;
  }
  if (Date.now() - S.lastSubmitAt < 900) return; // 同一秒内的重复点击直接吞掉

  const wish = (el.wishInput ? el.wishInput.value : '').trim();
  const name = (el.nameInput ? el.nameInput.value : '').trim();

  if (!wish) {
    toast('先写一句祝福吧');
    if (el.wishInput) el.wishInput.focus();
    return;
  }
  if (codeLen(wish) > WISH_MAX) {
    toast(`祝福最多 ${WISH_MAX} 个字`);
    return;
  }
  if (codeLen(name) > NAME_MAX) {
    toast(`署名最多 ${NAME_MAX} 个字`);
    return;
  }
  if (S.lockedByServer) {
    toast('祝福已经封存了');
    return;
  }
  if (S.mineCount >= MAX_WISHES) {
    toast(`每人最多挂 ${MAX_WISHES} 个祝福`);
    return;
  }

  S.submitting = true;
  S.lastSubmitAt = Date.now();
  const from = centerOf(el.btnSubmit) || centerOf(el.btnHang);
  setBusy(el.btnSubmit, true, '挂上树…');

  try {
    const data = await api('/api/wish', {
      method: 'POST',
      body: {
        wish,
        name,
        shape: S.selectedShape,
        color: S.selectedColor,
      },
    });

    const ornament = data && data.ornament && typeof data.ornament === 'object' ? data.ornament : null;
    const newTotal = Number.isFinite(Number(data && data.total))
      ? Number(data.total)
      : S.total + 1;
    const newMineCount = Number.isFinite(Number(data && data.mineCount))
      ? Number(data.mineCount)
      : S.mineCount + 1;

    // 先在本地把数补上，避免等 refresh 时界面跳一下
    S.total = newTotal;
    S.mineCount = newMineCount;
    if (S.state) {
      S.state.total = newTotal;
      if (ornament) {
        const mineEntry = {
          id: ornament.id,
          slot: ornament.slot,
          shape: ornament.shape,
          color: ornament.color,
          at: ornament.at,
          wish,
          name,
        };
        S.state.mine = [mineEntry].concat(S.state.mine);
        S.state.ornaments = S.state.ornaments.concat([
          {
            id: ornament.id,
            slot: ornament.slot,
            shape: ornament.shape,
            color: ornament.color,
            at: ornament.at,
          },
        ]);
        // 同步签名，refresh 回来时就不会把整棵树重排一遍
        S.ornSig = ornSignature(sceneOrnamentList());
      }
    }

    closeOverlay('composer');
    resetComposerForm();

    if (ornament) {
      if (Number(ornament.slot) > MAX_SLOTS - 1) {
        toast('树上的挂位已经满了，这个祝福可能挂不上');
      }
      if (S.scene) {
        try {
          await S.scene.addOrnament(ornament, from ? { from } : undefined);
        } catch (err) {
          console.error('[tree] addOrnament', err);
        }
      }
      S.ornSig = ornSignature(sceneOrnamentList());
    }

    showResult({
      no: newTotal,
      wish,
      name,
      shape: (ornament && ornament.shape) || S.selectedShape,
      color: (ornament && ornament.color) || S.selectedColor,
      at: ornament && ornament.at,
    });

    renderChrome();
    refreshState({ silent: true });
  } catch (err) {
    S.lastSubmitAt = 0; // 失败后允许马上重试
    // 业务错误（封存/超限/限流/参数）只提示，不当作异常刷控制台
    const expected =
      err && ['BAD_INPUT', 'LOCKED', 'LIMIT_REACHED', 'RATE_LIMITED', 'UNAUTHORIZED'].includes(err.code);
    if (expected) console.warn('[wish]', err.code, err.message);
    else console.error('[wish]', err);
    toast(wishErrorMessage(err), 'error');
    renderChrome(); // 上限 / 封存等状态会改变 CTA
    if (err && err.code === 'LOCKED') closeOverlay('composer');
  } finally {
    S.submitting = false;
    setBusy(el.btnSubmit, false);
  }
}

/* ------------------------------------------------------------------ *
 * 结果页 / 分享卡
 * ------------------------------------------------------------------ */

function showResult({ no, wish, name, shape, color, at }) {
  S.currentResult = { no, wish, name, shape, color, at };
  setText(el.resultNo, String(no));
  setText(el.resultWish, wish);
  if (el.resultKicker) setText(el.resultKicker, isLit() ? '祝福已点亮' : '祝福已封存');
  setText(
    el.resultMeta,
    isLit() ? `已点亮 · ${lightLabel(false)}` : `${lightLabel(false)} · 一起点亮`
  );
  drawOrnament(el.resultOrnament, shape, color, { mode: isLit() ? 'lit' : 'dark' });
  if (el.btnShareCard) setButtonLabel(el.btnShareCard, isLit() ? '生成我的祝福卡' : '生成我的封存卡');
  openOverlay('result');
}

async function openShareCard() {
  if (!S.currentResult) return;
  if (!el.shareImg) return;

  setBusy(el.btnShareCard, true, '正在生成…');
  await wait(40);

  try {
    const site = S.state ? S.state.site : { title: DEFAULT_TITLE, hostName: '', lightAt: 0 };
    const dataURL = renderShareCard({
      wish: S.currentResult.wish,
      name: S.currentResult.name,
      shape: S.currentResult.shape,
      color: S.currentResult.color,
      no: S.currentResult.no,
      phase: isLit() ? 'lit' : 'growing',
      siteTitle: siteDisplayTitle(),
      hostName: '',
      lightAt: site.lightAt,
      total: S.total,
    });

    await loadImage(el.shareImg, dataURL);
    el.shareImg.setAttribute('draggable', 'false');
    openOverlay('share-modal');
  } catch (err) {
    console.error('[share]', err);
    toast('分享卡没生成出来，再点一次试试', 'error');
  } finally {
    setBusy(el.btnShareCard, false);
    if (el.btnShareCard) {
      setButtonLabel(el.btnShareCard, isLit() ? '生成我的祝福卡' : '生成我的封存卡');
    }
  }
}

function loadImage(img, src) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
    };
    img.onload = () => {
      cleanup();
      resolve();
    };
    img.onerror = () => {
      cleanup();
      reject(new Error('图片解码失败'));
    };
    img.src = src;
  });
}

/* ------------------------------------------------------------------ *
 * 祝福墙
 * ------------------------------------------------------------------ */

function openWall() {
  if (!isOverlayOpen('wall')) {
    S.wallNeedsSkeleton = !S.state;
    renderWall({ skeleton: S.wallNeedsSkeleton });
    openOverlay('wall');
  } else {
    renderWall();
  }
  // 打开时静默拉一次最新数据（微信返回 / 别人刚挂都能同步）
  refreshState({ silent: true }).then((data) => {
    if (!data && !S.state) {
      S.wallNeedsSkeleton = false;
      renderWall();
    }
  });
}

function wallItems() {
  if (!S.state) return [];
  const phase = S.phase;
  const mine = S.state.mine;
  const mineIds = new Set(mine.map((o) => String(o.id || '')));

  if (phase === 'growing') {
    const mineList = mine
      .slice()
      .sort((a, b) => (Number(b.slot) || 0) - (Number(a.slot) || 0))
      .map((orn) => ({ kind: 'mine', orn }));
    const others = S.state.ornaments
      .filter((orn) => !mineIds.has(String(orn.id || '')))
      .sort((a, b) => (Number(a.slot) || 0) - (Number(b.slot) || 0))
      .map((orn) => ({ kind: 'locked', orn }));
    return mineList.concat(others);
  }

  const source =
    Array.isArray(S.state.wishes) && S.state.wishes.length
      ? S.state.wishes
      : S.state.ornaments;
  return source
    .slice()
    .sort((a, b) => (Number(a.slot) || 0) - (Number(b.slot) || 0))
    .map((orn) => ({ kind: mineIds.has(String(orn.id || '')) ? 'mine' : 'lit', orn }));
}

function updateWallHead() {
  if (!S.state) return;
  const lit = isLit();
  const total = S.total;
  const mine = S.mineCount;

  setText(el.wallCount, lit ? `${total} 个祝福 · 全部打开` : `${total} 个祝福`);
  setText(el.wallKicker, lit ? `${lightLabel(true)} · 已点亮` : '封存中的祝福');
  setText(el.wallTitle, lit ? '所有的祝福都亮了' : '祝福都在这里');
  if (lit) {
    // 日期在 kicker、总数在右上角，这里只留见证这一句（没有就隐藏）
    let witness = '';
    if (S.witnessOrdinal) witness = `你是第 ${S.witnessOrdinal} 个看到它亮起来的人。`;
    else if (S.witnessed > 0) witness = `已经有 ${S.witnessed} 个人回来看过了。`;
    setText(el.wallSub, witness);
    if (el.wallSub) el.wallSub.hidden = !witness;
    setText(el.wallFoot, '平安夜快乐。愿你想见的人，都能见到。');
  } else {
    if (el.wallSub) el.wallSub.hidden = false;
    setText(
      el.wallSub,
      mine > 0
        ? '你的祝福在最前面，只有你自己能看到它写了什么。12 月 24 日 20:00，全部打开。'
        : '点亮之前，每个人的祝福都封在自己那一格里。12 月 24 日 20:00，全部打开。'
    );
    setText(
      el.wallFoot,
      total > 0 ? '点亮之后，这里会写满名字和祝福。' : '点亮之后，这里会写满名字和祝福。'
    );
  }
}

function renderWall({ skeleton = false } = {}) {
  if (!el.wallGrid) return;
  const token = ++S.wallToken;
  el.wallGrid.replaceChildren();

  if (S.iconObserver) {
    S.iconObserver.disconnect();
    S.iconObserver = null;
  }

  updateWallHead();

  if (!S.state) {
    if (skeleton) {
      renderSkeletonCards(6);
    } else {
      renderWallError();
    }
    return;
  }

  const items = wallItems();
  if (!items.length) {
    renderWallEmpty();
    return;
  }

  let index = 0;
  const CHUNK = 48;
  const step = () => {
    if (token !== S.wallToken) return;
    const frag = document.createDocumentFragment();
    const end = Math.min(items.length, index + CHUNK);
    for (; index < end; index++) {
      frag.appendChild(createWishCard(items[index], index));
    }
    el.wallGrid.appendChild(frag);
    if (index < items.length) {
      requestAnimationFrame(step);
    } else {
      observeCardIcons();
      tryScrollPending();
      applyPendingFlash();
    }
  };
  requestAnimationFrame(step);
}

function createWishCard(item, index) {
  const { kind, orn } = item;
  const lit = isLit();
  const card = document.createElement('article');
  card.className = 'wish-card';
  if (kind === 'mine') card.classList.add('is-mine');
  if (kind === 'locked') card.classList.add('is-locked');
  card.dataset.id = String(orn.id || '');
  card.style.animationDelay = `${Math.min(index, 14) * 42}ms`;

  const head = document.createElement('div');
  head.className = 'wish-head';

  const canvas = document.createElement('canvas');
  canvas.className = 'wish-icon';
  canvas.width = 96;
  canvas.height = 96;
  canvas.dataset.shape = orn.shape || 'ball';
  canvas.dataset.color = orn.color || 'gold';
  canvas.setAttribute('aria-hidden', 'true');
  head.appendChild(canvas);
  card.appendChild(head);

  if (kind === 'locked') {
    const text = document.createElement('p');
    text.className = 'wish-text';
    text.textContent = '??? 的祝福';
    card.appendChild(text);

    const lock = document.createElement('div');
    lock.className = 'wish-lock';
    lock.appendChild(lockSvg());
    const span = document.createElement('span');
    span.textContent = '点亮后可见';
    lock.appendChild(span);
    card.appendChild(lock);
    return card;
  }

  const author = document.createElement('span');
  author.className = 'wish-author';
  const name = typeof orn.name === 'string' ? orn.name.trim() : '';
  author.textContent = name || (kind === 'mine' ? '我' : '匿名');
  head.appendChild(author);

  const time = document.createElement('span');
  time.className = 'wish-time';
  time.textContent = dayLabel(orn.at);
  head.appendChild(time);

  if (kind === 'mine') {
    const badge = document.createElement('span');
    badge.className = 'wish-badge';
    badge.textContent = lit ? '我的' : '我的祝福 · 仅自己可见';
    card.appendChild(badge);
  }

  const text = document.createElement('p');
  text.className = 'wish-text';
  text.textContent = String(orn.wish || '');
  card.appendChild(text);

  if (lit) {
    card.classList.add('is-clickable');
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.setAttribute('aria-label', '在树上看看这个祝福的位置');
    const activate = () => {
      try {
        if (S.scene) S.scene.flashOrnament(String(orn.id || ''));
      } catch (err) {
        /* ignore */
      }
    };
    card.addEventListener('click', activate);
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        activate();
      }
    });
  }
  return card;
}

function lockSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  rect.setAttribute('x', '4.5');
  rect.setAttribute('y', '10.5');
  rect.setAttribute('width', '15');
  rect.setAttribute('height', '9.5');
  rect.setAttribute('rx', '2');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M8 10.5V8a4 4 0 0 1 8 0v2.5');
  svg.appendChild(rect);
  svg.appendChild(path);
  return svg;
}

function observeCardIcons() {
  if (!el.wallGrid) return;
  const canvases = Array.from(el.wallGrid.querySelectorAll('canvas[data-shape]'));
  if (!canvases.length) return;

  const draw = (canvas) => {
    if (!canvas || canvas.dataset.drawn) return;
    canvas.dataset.drawn = '1';
    drawOrnament(canvas, canvas.dataset.shape, canvas.dataset.color, {
      zoom: 1.3,
      mode: isLit() ? 'lit' : 'dark',
    });
  };

  if (typeof IntersectionObserver !== 'function') {
    canvases.forEach(draw);
    return;
  }

  S.iconObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          draw(entry.target);
          S.iconObserver.unobserve(entry.target);
        }
      });
    },
    { root: el.wall, rootMargin: '260px 0px' }
  );
  canvases.forEach((canvas) => S.iconObserver.observe(canvas));
}

function renderSkeletonCards(count) {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i++) {
    const card = document.createElement('div');
    card.className = 'wish-card is-skeleton';
    card.style.animationDelay = `${i * 40}ms`;
    const head = document.createElement('div');
    head.className = 'wish-head';
    const orb = document.createElement('span');
    orb.className = 'sk-ornament';
    const line = document.createElement('span');
    line.className = 'sk-line sk-w40';
    head.appendChild(orb);
    head.appendChild(line);
    card.appendChild(head);
    const l1 = document.createElement('span');
    l1.className = 'sk-line sk-w90';
    const l2 = document.createElement('span');
    l2.className = 'sk-line sk-w70';
    card.appendChild(l1);
    card.appendChild(l2);
    frag.appendChild(card);
  }
  el.wallGrid.appendChild(frag);
}

function renderWallEmpty() {
  const box = document.createElement('div');
  box.className = 'wall-empty';
  const title = document.createElement('b');
  title.textContent = isLit() ? '树上还没有祝福' : '还没有人挂上祝福';
  box.appendChild(title);
  box.appendChild(document.createElement('br'));
  box.appendChild(
    document.createTextNode(
      isLit() ? '这棵树亮了，但还没有人留下话。' : '你可以是第一个，让这棵树先有一点点光。'
    )
  );

  if (!isLit() && !S.lockedByServer && S.mineCount < MAX_WISHES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary btn-sm';
    btn.textContent = '挂一个祝福';
    btn.style.marginTop = '16px';
    btn.addEventListener('click', () => {
      closeOverlay('wall');
      openComposer();
    });
    box.appendChild(document.createElement('br'));
    box.appendChild(btn);
  }
  el.wallGrid.appendChild(box);
}

function renderWallError() {
  const box = document.createElement('div');
  box.className = 'wall-empty is-error';
  const title = document.createElement('b');
  title.textContent = '祝福墙没加载出来';
  box.appendChild(title);
  box.appendChild(document.createElement('br'));
  box.appendChild(document.createTextNode('网络可能抖了一下，点下面重试。'));
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-ghost btn-sm';
  btn.textContent = '重新加载';
  btn.style.marginTop = '16px';
  btn.addEventListener('click', () => {
    btn.disabled = true;
    btn.textContent = '加载中…';
    renderWall({ skeleton: true });
    refreshState({ silent: true }).then((data) => {
      S.wallNeedsSkeleton = false;
      if (!data && !S.state) {
        S.wallToken++;
        el.wallGrid.replaceChildren();
        renderWallError();
      }
    });
  });
  box.appendChild(btn);
  el.wallGrid.appendChild(box);
}

function findCard(id) {
  if (!el.wallGrid) return null;
  const target = String(id);
  const cards = el.wallGrid.querySelectorAll('.wish-card[data-id]');
  for (const card of cards) {
    if (card.dataset.id === target) return card;
  }
  return null;
}

function tryScrollPending() {
  const id = S.pendingScrollId;
  if (!id) return;
  const card = findCard(id);
  if (!card) return;
  S.pendingScrollId = null;
  try {
    card.scrollIntoView({ block: 'center', behavior: S.reducedMotion ? 'auto' : 'smooth' });
  } catch (err) {
    card.scrollIntoView();
  }
}

/**
 * 树上点挂饰 → 墙里高亮对应卡片。
 * openWall() 之后 refreshState() 会再渲染一次墙，卡片会被整体替换，
 * 所以 pendingFlashId 在短时间内保留：每次 renderWall 完成都重新贴 .is-flash。
 */
function applyPendingFlash() {
  const id = S.pendingFlashId;
  if (!id) return;
  const card = findCard(id);
  if (!card) return;
  card.classList.add('is-flash');
  try {
    card.scrollIntoView({ block: 'center', behavior: S.reducedMotion ? 'auto' : 'smooth' });
  } catch (err) {
    card.scrollIntoView();
  }
  clearTimeout(S.pendingFlashTimer);
  S.pendingFlashTimer = setTimeout(() => {
    S.pendingFlashId = null;
    const current = findCard(id);
    if (current) current.classList.remove('is-flash');
  }, 2200);
}

function scrollToWishCard(id) {
  if (!id) return;
  if (!isOverlayOpen('wall')) openWall();
  S.pendingScrollId = id;
  requestAnimationFrame(() => tryScrollPending());
  // 卡片是分块渲染的，稍后再试两次
  setTimeout(() => tryScrollPending(), 220);
  setTimeout(() => tryScrollPending(), 600);
}

function handleTreeOrnamentClick(id) {
  if (!isLit()) return;
  if (!id) return;
  // 墙会因为 openWall 后的 refreshState 再渲染一次，高亮交给 applyPendingFlash 重贴
  S.pendingFlashId = String(id);
  scrollToWishCard(S.pendingFlashId);
}

/* ------------------------------------------------------------------ *
 * 事件绑定
 * ------------------------------------------------------------------ */

function bindEvents() {
  if (el.btnHang) el.btnHang.addEventListener('click', handlePrimaryAction);
  if (el.btnWall) el.btnWall.addEventListener('click', () => openWall());
  if (el.btnInfo) el.btnInfo.addEventListener('click', () => openOverlay('info'));
  if (el.btnWallBack) el.btnWallBack.addEventListener('click', () => closeOverlay('wall'));
  if (el.btnResultWall) {
    el.btnResultWall.addEventListener('click', () => {
      closeOverlay('result');
      openWall();
    });
  }
  if (el.btnSubmit) el.btnSubmit.addEventListener('click', submitWish);
  if (el.btnShareCard) el.btnShareCard.addEventListener('click', openShareCard);

  if (el.wishInput) {
    el.wishInput.addEventListener('input', updateWishCount);
    el.wishInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        submitWish();
      }
    });
  }
  if (el.nameInput) {
    el.nameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submitWish();
      }
    });
  }

  // 遮罩 / 关闭按钮统一用 data-close
  document.addEventListener('click', (event) => {
    const target = event.target && event.target.closest ? event.target.closest('[data-close]') : null;
    if (!target) return;
    event.preventDefault();
    closeOverlay(target.dataset.close);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (S.reveal === 'running' && el.btnSkipReveal) {
        el.btnSkipReveal.click();
        return;
      }
      const top = topOverlay();
      if (top) {
        event.preventDefault();
        closeOverlay(top.name);
      }
      return;
    }
    if (event.key === 'Tab') trapFocus(event);
  });

  // 微信 / iOS：返回、切前后台、bfcache 都重新拉一次
  window.addEventListener('pageshow', (event) => {
    if (event && event.persisted) {
      refreshState({ silent: true });
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      refreshState({ silent: true });
      tickClock();
    }
  });
  window.addEventListener('online', () => refreshState({ silent: true }));

  // 系统切换「减少动态效果」时同步给场景
  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event) => {
      S.reducedMotion = Boolean(event.matches);
      if (S.scene) S.scene.reducedMotion = S.reducedMotion;
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else if (typeof mq.addListener === 'function') mq.addListener(onChange);
  }
}

/* ------------------------------------------------------------------ *
 * 启动
 * ------------------------------------------------------------------ */

function bootScene() {
  ensureScene();
  // QA 钩子：给自动化脚本直接拿 TreeScene 实例
  window.__treeScene = S.scene || null;
  if (!S.scene) return;
  try {
    S.scene.setGrowth(0);
    S.scene.setOrnaments(sceneOrnamentList());
    S.ornSig = ornSignature(sceneOrnamentList());
  } catch (err) {
    console.error('[tree] sync failed', err);
  }
}

async function boot({ retry = false } = {}) {
  if (S.booted && !retry) return;
  S.booted = true;
  clearBootError();
  markLoading(true);

  try {
    await ensureIdentity(false);
    const data = await fetchState();
    S.serverOffset = data.now - Date.now();
    buildPickersIfNeeded();
    bootScene();
    applyState(data, { initial: true });
    if (!isLit()) tickClock();
  } catch (err) {
    console.error('[boot]', err);
    markLoading(false);
    showBootError(err);
    S.booted = false;
  }
}

function buildPickersIfNeeded() {
  const hasShapes = el.pickerShapes && el.pickerShapes.children.length > 0;
  const hasColors = el.pickerColors && el.pickerColors.children.length > 0;
  if (!hasShapes || !hasColors) buildPickers();
  updatePreview();
}

function init() {
  S.reducedMotion = prefersReducedMotion();
  S.cid = storage.get(LS_CID);
  S.token = storage.get(LS_TOKEN);

  // 画布分辨率：CSS 尺寸不变，内部大一点更清楚
  if (el.ornamentPreview) {
    el.ornamentPreview.width = 240;
    el.ornamentPreview.height = 240;
  }
  if (el.resultOrnament) {
    el.resultOrnament.width = 260;
    el.resultOrnament.height = 260;
  }

  // 先把树立起来（暗态），不用等接口；同时暴露 QA 调试钩子
  ensureScene();
  window.__treeScene = S.scene || null;
  window.__appDebug = { state: S, openWall, openComposer };

  buildPickers();
  bindEvents();

  S.clockTimer = setInterval(tickClock, CLOCK_TICK);
  tickClock();

  boot();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
