/**
 * 种一棵我的圣诞树 · 前端（零依赖，原生 ES module，v2 多树）
 *
 * 路由：
 *   /            入口：未种树 → 种树表单；已种树 → 「我的树」卡片
 *   /t/<treeId>  某棵树：题图/倒计时/挂祝福/祝福墙/揭幕
 *
 * 数据接口以 docs/MULTI-TREE.md 为准；不改变服务端字段，只做渲染与交互。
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

const MAX_SLOTS = 999;
const WISH_MAX = 60;
const NAME_MAX = 12;
const CLOCK_TICK = 1000;
const EASE_FALLBACK = 700;

const DEFAULT_LIGHT_AT = Date.parse('2026-12-24T20:00:00+08:00');
const DEFAULT_SITE_TITLE = '平安夜 · 祝福树';
const DEFAULT_DOC_TITLE = '种一棵我的圣诞树 · 2026 平安夜';

/* 背景枚举（与 server / tree.js 契约一致；旧数据缺省 galaxy） */
const BACKGROUNDS = [
  { id: 'galaxy', label: '银河' },
  { id: 'fireplace', label: '壁炉' },
  { id: 'forest', label: '森林' },
  { id: 'lake', label: '湖边' },
];
const BACKGROUND_IDS = BACKGROUNDS.map((b) => b.id);
const BACKGROUND_LABELS = BACKGROUNDS.reduce((acc, b) => {
  acc[b.id] = b.label;
  return acc;
}, {});

function normalizeBackground(value) {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return BACKGROUND_IDS.includes(v) ? v : 'galaxy';
}

const byId = (id) => document.getElementById(id);

/* ------------------------------------------------------------------ *
 * DOM
 * ------------------------------------------------------------------ */

const el = {
  body: document.body,
  canvas: byId('tree-canvas'),
  brandHome: byId('brand-home'),
  brandTitle: byId('brand-title'),
  topbarPhase: byId('topbar-phase'),
  btnInfo: byId('btn-info'),

  /* 入口 */
  landing: byId('landing'),
  landingTitle: byId('landing-title'),
  landingSub: byId('landing-sub'),
  landingForm: byId('landing-form'),
  landingName: byId('landing-name'),
  btnCreateTree: byId('btn-create-tree'),
  landingError: byId('landing-error'),
  myTreeCard: byId('my-tree-card'),
  myTreeTitle: byId('my-tree-title'),
  myTreeCount: byId('my-tree-count'),
  btnCopyMyLink: byId('btn-copy-my-link'),
  btnOpenMyTree: byId('btn-open-my-tree'),

  /* 分享完成层 */
  shareDone: byId('share-done'),
  shareDoneHeading: byId('share-done-heading'),
  shareDoneTitle: byId('share-done-title'),
  shareLink: byId('share-link'),
  btnCopyShare: byId('btn-copy-share'),
  btnShareOpenTree: byId('btn-share-open-tree'),
  btnShareClose: byId('btn-share-close'),
  shareDoneHint: byId('share-done-hint'),

  /* 树页 */
  treePage: byId('tree-page'),
  hostBar: byId('host-bar'),
  hostBarTitle: byId('host-bar-title'),
  btnHostCopy: byId('btn-host-copy'),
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

  /* 祝福墙 */
  wall: byId('wall'),
  wallGrid: byId('wall-grid'),
  wallKicker: byId('wall-kicker'),
  wallTitle: byId('wall-title'),
  wallSub: byId('wall-sub'),
  wallFoot: byId('wall-foot'),
  wallCount: byId('wall-count'),
  btnWallBack: byId('btn-wall-back'),

  /* 挂祝福 */
  composer: byId('composer'),
  ornamentPreview: byId('ornament-preview'),
  pickerShapes: byId('picker-shapes'),
  pickerColors: byId('picker-colors'),
  wishInput: byId('wish-input'),
  wishCount: byId('wish-count'),
  nameInput: byId('name-input'),
  btnSubmit: byId('btn-submit'),

  /* 结果 / 分享卡 */
  result: byId('result'),
  resultKicker: document.querySelector('#result .result-kicker'),
  resultNo: byId('result-no'),
  resultOrnament: byId('result-ornament'),
  resultWish: byId('result-wish'),
  resultMeta: byId('result-meta'),
  btnPlant: byId('btn-plant'),
  btnShareCard: byId('btn-share-card'),
  btnResultWall: byId('btn-result-wall'),
  shareModal: byId('share-modal'),
  shareImg: byId('share-img'),

  /* 揭幕 / 信息 / toast */
  reveal: byId('reveal'),
  revealDate: document.querySelector('#reveal .reveal-date'),
  revealTitle: byId('reveal-title'),
  revealSub: byId('reveal-sub'),
  revealWitness: byId('reveal-witness'),
  btnSkipReveal: byId('btn-skip-reveal'),
  info: byId('info'),
  toast: byId('toast'),
  orbitHint: null, // 动态创建：点亮后的「拖动旋转 · 双击回正」提示
};

/* 首屏统计卡的静态标签（点亮后换文案，再切回来） */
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

  route: null, // 'landing' | 'tree'
  routeSeq: 0,
  treeId: '',

  treeState: null,
  tree: null,
  myTree: null,
  phase: null,
  total: 0,
  growth: 0,
  mineCount: 0,
  lightAt: DEFAULT_LIGHT_AT,
  serverOffset: 0,
  witnessOrdinal: 0,
  witnessed: 0,

  scene: null,
  sceneSeed: '',
  sceneMode: 'dark',
  ornSig: '',
  reveal: 'idle',
  lightTriggered: false,

  lockedByServer: false,
  treeFull: false,
  submitting: false,
  lastSubmitAt: 0,

  currentResult: null,
  shareDoneTree: null,
  myTreeLit: false,
  selectedShape: 'ball',
  selectedColor: 'gold',
  selectedBackground: 'galaxy',
  background: 'galaxy',

  overlayStack: [],
  wallToken: 0,
  wallOpen: false,
  pendingScrollId: null,
  pendingFlashId: null,
  pendingFlashTimer: 0,
  iconObserver: null,

  reducedMotion: false,
  clockTimer: 0,
  toastTimer: 0,
  countUpToken: 0,
  pendingLandingError: '',
  booted: false,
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
const isTreePage = () => S.route === 'tree' && Boolean(S.tree);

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
      /* 隐私模式忽略 */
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

function setRich(node, line1, line2) {
  if (!node) return;
  node.replaceChildren(document.createTextNode(line1));
  if (line2) {
    node.appendChild(document.createElement('br'));
    node.appendChild(document.createTextNode(line2));
  }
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
  const t = Number(S.lightAt);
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

function treeShareUrl(treeId) {
  const id = treeId || S.treeId;
  if (!id) return `${location.origin}/`;
  return `${location.origin}/t/${id}`;
}

/* ------------------------------------------------------------------ *
 * 复制（clipboard + execCommand 兜底，微信可用）
 * ------------------------------------------------------------------ */

async function copyText(text) {
  const value = String(text || '');
  if (!value) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch (err) {
    /* 微信 / 非安全上下文会拒绝，走兜底 */
  }
  try {
    const input = document.createElement('textarea');
    input.value = value;
    input.setAttribute('readonly', '');
    input.style.position = 'fixed';
    input.style.top = '0';
    input.style.left = '-9999px';
    input.style.opacity = '0';
    document.body.appendChild(input);
    input.select();
    input.setSelectionRange(0, value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(input);
    return Boolean(ok);
  } catch (err) {
    return false;
  }
}

function selectInput(node) {
  if (!node || typeof node.select !== 'function') return;
  try {
    node.focus({ preventScroll: true });
  } catch (err) {
    node.focus();
  }
  try {
    node.select();
    node.setSelectionRange(0, String(node.value || '').length);
  } catch (err) {
    /* ignore */
  }
}

async function copyWithToast(text, inputNode) {
  const ok = await copyText(text);
  if (ok) {
    toast('链接已复制');
  } else {
    if (inputNode) selectInput(inputNode);
    toast('复制没成功，长按输入框手动复制');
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
  el.toast.style.animation = 'none';
  void el.toast.offsetWidth;
  el.toast.style.animation = '';
  clearTimeout(S.toastTimer);
  S.toastTimer = setTimeout(() => {
    el.toast.hidden = true;
  }, type === 'error' ? 3800 : 3000);
}

/* ------------------------------------------------------------------ *
 * HTTP / 身份
 * ------------------------------------------------------------------ */

function apiError(message, code, status, data) {
  const err = new Error(message);
  err.code = code || 'SERVER_ERROR';
  err.status = status || 0;
  err.data = data || null;
  return err;
}

function defaultHttpMessage(status) {
  if (status === 401) return '身份失效了，刷新一下页面再试';
  if (status === 404) return '没找到';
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
  const { res, data } = await httpJson('/api/session', { method: 'POST', body: { cid }, auth: false });
  if (!res.ok) {
    throw apiError(
      (data && data.error && data.error.message) || '身份创建失败',
      (data && data.error && data.error.code) || 'UNAUTHORIZED',
      res.status,
      data
    );
  }
  const nextCid = data && typeof data.cid === 'string' && data.cid ? data.cid : cid;
  const token = data && typeof data.token === 'string' ? data.token : '';
  if (!token) throw apiError('身份创建失败', 'UNAUTHORIZED', res.status, data);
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
    await recoverIdentity();
    ({ res, data } = await httpJson(path, { method, body, auth, timeout }));
  }
  if (!res.ok) {
    const info = data && data.error ? data.error : null;
    throw apiError((info && info.message) || defaultHttpMessage(res.status), (info && info.code) || 'SERVER_ERROR', res.status, data);
  }
  return data;
}

/* ------------------------------------------------------------------ *
 * 数据归一化
 * ------------------------------------------------------------------ */

function normalizeTreeSummary(raw) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const id = typeof t.id === 'string' ? t.id : String(t.id || '');
  const hostName = typeof t.hostName === 'string' ? t.hostName.trim() : '';
  const fallbackTitle = hostName ? `${hostName}的圣诞树` : '一棵圣诞树';
  const title = typeof t.title === 'string' && t.title.trim() ? t.title.trim() : fallbackTitle;
  return {
    id,
    title,
    hostName,
    background: normalizeBackground(t.background),
    createdAt: Number(t.createdAt) || 0,
    isOwner: Boolean(t.isOwner),
    total: Number.isFinite(Number(t.total)) ? Number(t.total) : 0,
    witnessed: Number.isFinite(Number(t.witnessed)) ? Number(t.witnessed) : 0,
  };
}

function normalizeTreeState(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const lightAt = Number(d.lightAt) || DEFAULT_LIGHT_AT;
  const now = Number.isFinite(Number(d.now)) ? Number(d.now) : Date.now();
  const tree = normalizeTreeSummary(d.tree);
  let phase = d.phase === 'lit' ? 'lit' : d.phase === 'growing' ? 'growing' : null;
  if (!phase) phase = now >= lightAt ? 'lit' : 'growing';

  const ornaments = Array.isArray(d.ornaments) ? d.ornaments.filter((o) => o && typeof o === 'object') : [];
  const mine = Array.isArray(d.mine) ? d.mine.filter((o) => o && typeof o === 'object') : [];
  const wishes = Array.isArray(d.wishes) ? d.wishes.filter((o) => o && typeof o === 'object') : null;
  const total = Number.isFinite(Number(d.total)) ? Number(d.total) : tree.total || ornaments.length;
  tree.total = total;

  let growth = Number(d.growth);
  if (!Number.isFinite(growth)) {
    growth = tree.createdAt && lightAt > tree.createdAt ? clamp01((now - tree.createdAt) / (lightAt - tree.createdAt)) : 0;
  }
  return {
    now,
    phase,
    growth: clamp01(growth),
    lightAt,
    tree,
    ornaments,
    mine,
    wishes,
  };
}

async function fetchMyTree() {
  try {
    const data = await api('/api/my', { auth: true });
    const now = data && Number.isFinite(Number(data.now)) ? Number(data.now) : Date.now();
    return {
      tree: data && data.tree ? normalizeTreeSummary(data.tree) : null,
      lit: now >= DEFAULT_LIGHT_AT,
      error: null,
    };
  } catch (err) {
    return { tree: null, lit: false, error: err };
  }
}

async function fetchTreeState(treeId) {
  const data = await api(`/api/tree/${encodeURIComponent(treeId)}`, { auth: true });
  return normalizeTreeState(data);
}

/* ------------------------------------------------------------------ *
 * 路由
 * ------------------------------------------------------------------ */

function parseRoute() {
  const path = location.pathname;
  if (path === '/' || path === '') return { name: 'landing' };
  const match = path.match(/^\/t\/([a-z0-9]{1,32})\/?$/i);
  if (match) return { name: 'tree', id: match[1].toLowerCase() };
  return { name: 'unknown' };
}

function navigate(path, { replace = false } = {}) {
  if (path === `${location.pathname}${location.search}`) {
    renderRoute();
    return;
  }
  try {
    if (replace) history.replaceState({ route: path }, '', path);
    else history.pushState({ route: path }, '', path);
  } catch (err) {
    location.href = path;
    return;
  }
  renderRoute();
}

function setPage(name) {
  if (el.landing) el.landing.hidden = name !== 'landing';
  if (el.treePage) el.treePage.hidden = name !== 'tree';
  el.body.dataset.page = name;
}

function resetRouteUI() {
  closeAllOverlays();
  resetRevealUI();
  S.lightTriggered = false;
  S.lockedByServer = false;
  S.treeFull = false;
  S.witnessOrdinal = 0;
  S.witnessed = 0;
  S.pendingScrollId = null;
  S.pendingFlashId = null;
  clearTimeout(S.pendingFlashTimer);
  S.wallToken++;
  if (el.hostBar) el.hostBar.hidden = true;
  if (el.orbitHint) el.orbitHint.hidden = true;
  hideOrnamentLabels();
  el.body.classList.remove('is-lit');
}

function resetRevealUI() {
  S.reveal = 'idle';
  if (el.reveal) {
    el.reveal.hidden = true;
    el.reveal.classList.remove('is-out');
  }
  el.body.classList.remove('is-revealing');
}

async function renderRoute() {
  const route = parseRoute();
  if (route.name === 'unknown') {
    navigate('/', { replace: true });
    return;
  }
  S.routeSeq++;
  const seq = S.routeSeq;
  resetRouteUI();
  if (route.name === 'landing') await renderLanding(seq);
  else await renderTree(route.id, seq);
}

/* ------------------------------------------------------------------ *
 * 入口页 /
 * ------------------------------------------------------------------ */

function setLandingError(message) {
  if (!el.landingError) return;
  if (message) {
    el.landingError.textContent = message;
    el.landingError.hidden = false;
  } else {
    el.landingError.textContent = '';
    el.landingError.hidden = true;
  }
}

/**
 * 入口页大标题 / 副标题：
 *   没种过树 →「种一棵 / 我的圣诞树」+ 种树引导
 *   已种过树 →「我的 / 圣诞树」+ 分享引导（和下面 my-tree-card 一致）
 */
function setLandingCopy(hasTree) {
  if (el.landingTitle) {
    const lines = hasTree ? ['我的', '圣诞树'] : ['种一棵', '我的圣诞树'];
    el.landingTitle.replaceChildren(
      ...lines.map((text) => {
        const span = document.createElement('span');
        span.textContent = text;
        return span;
      })
    );
  }
  if (el.landingSub) {
    if (hasTree) {
      setText(el.landingSub, '把链接发给朋友，他们在你的树上写祝福。');
    } else {
      setRich(el.landingSub, '写下你的祝福，分享给朋友。', '他们也能种一棵自己的。');
    }
  }
}

function fillMyTreeCard(tree) {
  if (!tree) return;
  setText(el.myTreeTitle, tree.title);
  const bg = normalizeBackground(tree.background);
  setText(el.myTreeCount, `${tree.total} 个祝福已封存 · ${BACKGROUND_LABELS[bg]}背景`);
  if (el.myTreeCard) el.myTreeCard.hidden = false;
  if (el.landingForm) el.landingForm.hidden = true;
  setLandingCopy(true);
  updateRebuildEntries();
}

async function renderLanding(seq) {
  S.route = 'landing';
  S.treeId = '';
  S.treeState = null;
  S.tree = null;
  S.phase = null;
  setPage('landing');
  document.title = DEFAULT_DOC_TITLE;
  setText(el.brandTitle, DEFAULT_SITE_TITLE);
  setText(el.topbarPhase, '2026 · 平安夜');
  if (el.heroCountdown) el.heroCountdown.hidden = true;
  if (el.landingForm) el.landingForm.hidden = true;
  if (el.myTreeCard) el.myTreeCard.hidden = true;
  setLandingError('');
  setLandingCopy(false);
  sceneLanding();

  const result = await fetchMyTree();
  if (seq !== S.routeSeq) return;
  S.myTree = result.tree || null;
  S.myTreeLit = Boolean(S.myTree && result.lit);
  if (S.myTree) {
    fillMyTreeCard(S.myTree);
  } else {
    setLandingCopy(false);
    if (el.landingForm) el.landingForm.hidden = false;
  }
  updateRebuildEntries();
  if (result.error) {
    setLandingError(`没连上服务器：${result.error.message || '稍后再试'}`);
    if (el.landingForm) el.landingForm.hidden = false;
  }
  if (S.pendingLandingError) {
    setLandingError(S.pendingLandingError);
    S.pendingLandingError = '';
  }
}

function sceneLanding() {
  S.background = 'galaxy';
  ensureScene(LANDING_SCENE_SEED);
  if (!S.scene) return;
  try {
    S.scene.setOrnaments(landingSampleOrnaments());
    S.ornSig = '';
    S.scene.setGrowth(0.45);
    S.scene.setMode('dark');
    S.sceneMode = 'dark';
  } catch (err) {
    /* ignore */
  }
  applySceneBackground();
}

/* ------------------------------------------------------------------ *
 * 建树：背景选择器（动态插入 landing 表单，不改 index.html）
 * ------------------------------------------------------------------ */

function selectLandingBackground(id) {
  S.selectedBackground = normalizeBackground(id);
  updateLandingBackgroundPicker();
  // 入口页即时预览（tree.js 支持 setBackground 时才有）
  if (S.route === 'landing' && S.scene && typeof S.scene.setBackground === 'function') {
    try {
      S.scene.setBackground(S.selectedBackground);
    } catch (err) {
      /* ignore */
    }
  }
}

function updateLandingBackgroundPicker() {
  const wrap = byId('landing-bg');
  if (!wrap) return;
  wrap.querySelectorAll('.bg-option').forEach((btn) => {
    const active = btn.dataset.bg === S.selectedBackground;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });
}

function buildLandingBackgroundPicker() {
  if (!el.landingForm || byId('landing-bg')) {
    updateLandingBackgroundPicker();
    return;
  }
  const wrap = document.createElement('div');
  wrap.className = 'landing-bg';
  wrap.id = 'landing-bg';
  wrap.setAttribute('role', 'radiogroup');
  wrap.setAttribute('aria-label', '背景');

  const label = document.createElement('p');
  label.className = 'landing-bg-label';
  label.textContent = '选一个背景';
  wrap.appendChild(label);

  const grid = document.createElement('div');
  grid.className = 'landing-bg-grid';
  BACKGROUNDS.forEach((bg) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bg-option';
    btn.dataset.bg = bg.id;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', 'false');
    btn.setAttribute('aria-label', `${bg.label}背景`);

    const preview = document.createElement('span');
    preview.className = `bg-preview bg-${bg.id}`;
    preview.setAttribute('aria-hidden', 'true');
    btn.appendChild(preview);

    const name = document.createElement('span');
    name.className = 'bg-name';
    name.textContent = bg.label;
    btn.appendChild(name);

    btn.addEventListener('click', () => selectLandingBackground(bg.id));
    grid.appendChild(btn);
  });
  wrap.appendChild(grid);

  if (el.btnCreateTree && el.btnCreateTree.parentNode === el.landingForm) {
    el.landingForm.insertBefore(wrap, el.btnCreateTree);
  } else {
    el.landingForm.appendChild(wrap);
  }
  updateLandingBackgroundPicker();
}

/** 入口页的装饰性挂饰：固定种子、非真实数据，只负责「第一眼好看」 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function landingSampleOrnaments() {
  const rng = mulberry32(20261224);
  const count = 16;
  const list = [];
  for (let i = 0; i < count; i++) {
    list.push({
      id: `demo_${i}`,
      slot: Math.floor(((i + 0.5) / count) * 999),
      shape: SHAPES[Math.floor(rng() * SHAPES.length)],
      color: COLORS[Math.floor(rng() * COLORS.length)],
    });
  }
  return list;
}

async function createTree(event) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  if (!el.landingName || !el.btnCreateTree) return;
  if (el.btnCreateTree.classList.contains('btn-busy')) return;

  const hostName = el.landingName.value.trim();
  const nameLen = codeLen(hostName);
  if (!nameLen) {
    setLandingError('先写下你的名字吧');
    el.landingName.focus();
    return;
  }
  if (nameLen > NAME_MAX) {
    setLandingError(`名字最多 ${NAME_MAX} 个字`);
    return;
  }

  setLandingError('');
  setBusy(el.btnCreateTree, true, '正在种树…');
  try {
    const desiredBackground = normalizeBackground(S.selectedBackground);
    let data;
    try {
      data = await api('/api/tree', { method: 'POST', body: { hostName, background: desiredBackground } });
    } catch (err) {
      // 旧后端可能还不认识 background 字段：退化为不带字段再试一次（默认 galaxy）
      if (err && err.code === 'BAD_INPUT' && desiredBackground !== 'galaxy') {
        data = await api('/api/tree', { method: 'POST', body: { hostName } });
      } else if (err && err.code === 'BAD_INPUT') {
        data = await api('/api/tree', { method: 'POST', body: { hostName } });
      } else {
        throw err;
      }
    }
    const tree = normalizeTreeSummary(data && data.tree);
    const sharePath = data && typeof data.sharePath === 'string' ? data.sharePath : `/t/${tree.id}`;
    if (!tree.id) throw apiError('树没种成，再试一次', 'SERVER_ERROR', 0, data);
    S.myTree = tree;
    fillMyTreeCard(tree);
    openShareDone(tree, sharePath);
  } catch (err) {
    if (err && err.code === 'TREE_EXISTS') {
      const payload = (err.data && (err.data.error || err.data)) || {};
      const existing = normalizeTreeSummary(payload.tree);
      if (existing.id) {
        S.myTree = existing;
        navigate(`/t/${existing.id}`);
      } else {
        navigate('/');
      }
      return;
    }
    if (err && err.code === 'LOCKED') {
      setLandingError('已经点亮了，现在不能再种新的树了。');
    } else if (err && err.code === 'BAD_INPUT') {
      setLandingError(err.message || `名字最多 ${NAME_MAX} 个字`);
    } else {
      setLandingError(err && err.message ? err.message : '树种失败了，再试一次');
    }
  } finally {
    setBusy(el.btnCreateTree, false);
  }
}

/* ------------------------------------------------------------------ *
 * 分享完成层
 * ------------------------------------------------------------------ */

function openShareDone(tree, sharePath) {
  const url = sharePath && /^https?:/i.test(sharePath) ? sharePath : `${location.origin}${sharePath || `/t/${tree.id}`}`;
  S.shareDoneTree = tree;
  // 大标题直接是树名，副标题只留一句话，不再重复「你的圣诞树 / 小粉的圣诞树」
  setText(el.shareDoneHeading, tree.title);
  setText(el.shareDoneTitle, '把链接发给朋友，他们点开就能写祝福。');
  if (el.shareLink) el.shareLink.value = url;
  if (el.shareDoneHint) setText(el.shareDoneHint, '也可以长按输入框手动复制。');
  openOverlay('share-done');
}

function shareDoneUrl() {
  if (el.shareLink && el.shareLink.value) return el.shareLink.value;
  return treeShareUrl(S.shareDoneTree && S.shareDoneTree.id);
}

/* ------------------------------------------------------------------ *
 * 重新建树：删除当前树 → 二次确认 → 回入口重新种
 * ------------------------------------------------------------------ */

function ensureRebuildButtons() {
  const hostBar = el.hostBar;
  if (hostBar && !byId('btn-rebuild')) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-rebuild';
    btn.className = 'btn btn-ghost btn-sm rebuild-btn';
    btn.textContent = '重新建树';
    btn.hidden = true;
    btn.addEventListener('click', openRebuildConfirm);
    hostBar.appendChild(btn);
  }
  const actions = document.querySelector('#my-tree-card .my-tree-actions');
  if (actions && !byId('btn-rebuild-landing')) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-rebuild-landing';
    btn.className = 'btn btn-ghost btn-sm rebuild-btn';
    btn.textContent = '重新建树';
    btn.hidden = true;
    btn.addEventListener('click', openRebuildConfirm);
    actions.appendChild(btn);
  }
}

/** 树页只给树主、且点亮前；入口卡片只在未点亮时显示 */
function updateRebuildEntries() {
  const hostBtn = byId('btn-rebuild');
  if (hostBtn) {
    const show =
      isTreePage() &&
      Boolean(S.tree && S.tree.isOwner) &&
      !isLit() &&
      S.reveal === 'idle';
    hostBtn.hidden = !show;
    hostBtn.disabled = !show;
  }
  const landBtn = byId('btn-rebuild-landing');
  if (landBtn) {
    const show = S.route === 'landing' && Boolean(S.myTree) && !S.myTreeLit;
    landBtn.hidden = !show;
    landBtn.disabled = !show;
  }
}

function currentRebuildTree() {
  if (isTreePage()) return S.tree;
  return S.myTree;
}

function ensureRebuildConfirm() {
  const existing = byId('rebuild-confirm');
  if (existing) return existing;

  const wrap = document.createElement('div');
  wrap.className = 'modal modal--rebuild';
  wrap.id = 'rebuild-confirm';
  wrap.hidden = true;

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.setAttribute('data-close', 'rebuild-confirm');
  wrap.appendChild(backdrop);

  const panel = document.createElement('div');
  panel.className = 'modal-panel rebuild-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'rebuild-title');

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'modal-close';
  close.setAttribute('data-close', 'rebuild-confirm');
  close.setAttribute('aria-label', '关闭');
  close.textContent = '×';
  panel.appendChild(close);

  const kicker = document.createElement('p');
  kicker.className = 'rebuild-kicker';
  kicker.textContent = '重新建树';
  panel.appendChild(kicker);

  const title = document.createElement('h2');
  title.className = 'rebuild-title';
  title.id = 'rebuild-title';
  title.textContent = '删掉这棵树，重新种一棵？';
  panel.appendChild(title);

  const desc = document.createElement('p');
  desc.className = 'rebuild-desc';
  desc.id = 'rebuild-desc';
  panel.appendChild(desc);

  const actions = document.createElement('div');
  actions.className = 'rebuild-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.id = 'btn-rebuild-cancel';
  cancel.className = 'btn btn-ghost';
  cancel.setAttribute('data-close', 'rebuild-confirm');
  cancel.textContent = '再想想';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.id = 'btn-rebuild-confirm';
  confirm.className = 'btn btn-danger';
  confirm.textContent = '删除并重新建树';
  confirm.addEventListener('click', confirmRebuild);
  actions.appendChild(cancel);
  actions.appendChild(confirm);
  panel.appendChild(actions);

  wrap.appendChild(panel);
  document.body.appendChild(wrap);
  return wrap;
}

function openRebuildConfirm() {
  const tree = currentRebuildTree();
  if (!tree || !tree.id) return;
  if (isTreePage() && (!S.tree || !S.tree.isOwner)) return;
  if (isTreePage() && (isLit() || S.reveal !== 'idle')) return;
  if (!isTreePage() && S.myTreeLit) return;

  ensureRebuildConfirm();
  const total = isTreePage() ? S.total : Number(tree.total) || 0;
  const desc = byId('rebuild-desc');
  if (desc) {
    desc.textContent = total > 0
      ? `会删除这棵树和树上的 ${total} 个祝福，旧分享链接会立刻失效，删除后无法恢复。`
      : '会删除这棵树，旧分享链接会立刻失效，删除后无法恢复。';
  }
  const confirm = byId('btn-rebuild-confirm');
  if (confirm) {
    setBusy(confirm, false);
    confirm.textContent = '删除并重新建树';
  }
  S.rebuildBusy = false;
  openOverlay('rebuild-confirm');
}

async function confirmRebuild() {
  if (S.rebuildBusy) return;
  const tree = currentRebuildTree();
  if (!tree || !tree.id) return;
  const btn = byId('btn-rebuild-confirm');
  S.rebuildBusy = true;
  if (btn) setBusy(btn, true, '正在删除…');
  try {
    await api(`/api/tree/${encodeURIComponent(tree.id)}`, { method: 'DELETE' });
    closeOverlay('rebuild-confirm');
    S.myTree = null;
    S.myTreeLit = false;
    S.tree = null;
    S.treeState = null;
    S.total = 0;
    if (el.myTreeCard) el.myTreeCard.hidden = true;
    toast('已删除，重新种一棵吧');
    navigate('/', { replace: true });
  } catch (err) {
    // 失败（LOCKED / 网络 / 非树主）：保留当前页，回一个 toast
    closeOverlay('rebuild-confirm');
    toast((err && err.message) || '删除失败，再试一次', 'error');
  } finally {
    S.rebuildBusy = false;
    if (btn) {
      setBusy(btn, false);
      btn.textContent = '删除并重新建树';
    }
  }
}

/* ------------------------------------------------------------------ *
 * 树页 /t/<id>
 * ------------------------------------------------------------------ */

function showTreeLoading() {
  setText(el.brandTitle, '圣诞树');
  document.title = '一棵圣诞树 · 把祝福挂上树';
  setText(el.heroEyebrow, '2026 · 平安夜');
  setText(el.heroSub, '正在打开这棵树…');
  setText(el.statTotal, '—');
  setText(el.statGrowth, '—');
  if (el.heroCountdown) el.heroCountdown.hidden = true;
  if (el.heroNote) el.heroNote.hidden = true;
  if (el.heroStats) el.heroStats.hidden = false;
  if (el.btnHang) {
    setButtonLabel(el.btnHang, '正在打开…', '');
    el.btnHang.disabled = true;
  }
  if (el.btnWall) el.btnWall.hidden = true;
  if (el.hostBar) el.hostBar.hidden = true;
}

async function renderTree(treeId, seq) {
  S.route = 'tree';
  S.treeId = treeId;
  S.treeState = null;
  S.tree = null;
  S.phase = null;
  S.total = 0;
  S.mineCount = 0;
  setPage('tree');
  showTreeLoading();
  // 场景等拿到树的 background 后再建：每棵树 seed/背景都不同，换树直接销毁旧场景
  disposeScene();
  S.background = 'galaxy';

  const myPromise = fetchMyTree();
  try {
    const state = await fetchTreeState(treeId);
    const my = await myPromise;
    if (seq !== S.routeSeq) return;
    if (my.tree) S.myTree = my.tree;
    applyTreeState(state);
  } catch (err) {
    if (seq !== S.routeSeq) return;
    if (err && err.code === 'NOT_FOUND') {
      S.pendingLandingError = '这棵树找不到了，回入口重新种一棵吧。';
      navigate('/', { replace: true });
      return;
    }
    setText(el.heroSub, '这棵树暂时打不开，检查网络后再试一次。');
    if (el.btnHang) {
      setButtonLabel(el.btnHang, '刷新页面试试', '');
      el.btnHang.disabled = true;
    }
    toast((err && err.message) || '没连上服务器', 'error');
  }
}

function applyTreeState(state) {
  const firstLoad = !S.treeState;
  const prevPhase = S.phase;
  S.treeState = state;
  S.tree = state.tree;
  S.phase = state.phase;
  S.total = state.tree.total;
  S.mineCount = state.mine.length;
  S.growth = state.growth;
  S.lightAt = state.lightAt;
  S.serverOffset = state.now - Date.now();
  S.witnessed = state.tree.witnessed || S.witnessed;
  S.treeFull = S.total >= MAX_SLOTS;
  S.background = normalizeBackground(state.tree.background);

  syncSceneForTree();
  applySceneBackground();
  renderTreeChrome();

  if (isLit()) {
    if (S.reveal === 'idle') {
      if (firstLoad) {
        // 首次进入就是点亮态：快速版揭幕
        scheduleReveal({ initial: true });
      } else if (prevPhase !== 'lit') {
        // 页面开着到点 / 刷新时才发现已点亮：完整版揭幕（tree.js duration>=6000 走大五角星螺旋）
        scheduleReveal({ initial: false });
      }
    }
  } else {
    tickClock();
  }
  if (S.wallOpen) renderWall();
}

function renderTreeChrome() {
  if (!S.tree) return;
  const tree = S.tree;
  const lit = isLit();
  const total = S.total;
  const mine = S.mineCount;

  setText(el.brandTitle, tree.title);
  document.title = `${tree.title} · 把祝福挂上树`;
  el.body.classList.toggle('is-lit', lit && S.reveal === 'done');
  el.body.dataset.phase = S.phase;

  setText(el.heroEyebrow, lit ? `${lightDateLabel()} · 已点亮` : '2026 · 平安夜');
  setHeroTitle(lit, mine);
  if (lit) {
    if (el.heroSub) el.heroSub.replaceChildren(document.createTextNode(total > 0 ? `${total} 个祝福，一起亮着` : '树亮了，还没有祝福'));
  } else if (mine > 0) {
    // 句尾不带「。」，中间句号保留
    setRich(el.heroSub, '你的祝福已经挂上去了。', '点亮之前，谁也看不到它——除了你');
  } else {
    setText(el.heroSub, `写下你的祝福，${lightLabel(false)} 一起点亮`);
  }

  setText(STAT_LABELS.total, lit ? '个祝福已点亮' : STAT_LABEL_DEFAULT.total);
  setText(STAT_LABELS.growth, lit ? '树已点亮' : STAT_LABEL_DEFAULT.growth);
  if (el.statTotal) el.statTotal.textContent = String(total);
  if (el.statGrowth) el.statGrowth.textContent = `${Math.round(S.growth * 100)}%`;

  if (el.heroStats) el.heroStats.hidden = lit;
  if (el.heroNote) el.heroNote.hidden = lit || mine > 0;

  let hangLabel = '挂一个祝福';
  let hangMark = '✦';
  let hangDisabled = false;
  if (lit) {
    hangLabel = '看看所有人的祝福';
    hangMark = '';
  } else if (mine >= 1) {
    hangLabel = '看看这棵树';
    hangMark = '';
  } else if (S.treeFull) {
    hangLabel = '这棵树已经挂满了';
    hangMark = '';
    hangDisabled = true;
  } else if (S.lockedByServer) {
    hangLabel = '祝福已经封存';
    hangMark = '';
    hangDisabled = true;
  }
  if (el.btnHang) {
    setButtonLabel(el.btnHang, hangLabel, hangMark);
    el.btnHang.disabled = hangDisabled;
    el.btnHang.classList.toggle('is-disabled', hangDisabled);
  }

  if (el.btnWall) {
    el.btnWall.hidden = lit || mine >= 1;
    setButtonLabel(el.btnWall, '看看这棵树');
  }

  if (!lit && mine === 0) {
    let note;
    if (S.lockedByServer) note = '所有的祝福都已经封存了。12 月 24 日 20:00，回来一起点亮';
    else if (S.treeFull) note = '这棵树的 999 个挂位已经满了。12 月 24 日 20:00，回来看看它亮';
    else note = '点亮之前，只有你自己看得到你的祝福';
    setText(el.heroNote, note);
  }

  if (el.hostBar) {
    el.hostBar.hidden = !tree.isOwner;
    if (tree.isOwner) setText(el.hostBarTitle, '这是你的树');
  }

  if (lit) {
    if (el.heroCountdown) el.heroCountdown.hidden = true;
    setText(el.topbarPhase, `已点亮 · ${total} 个祝福`);
  } else {
    // 顶栏保持静态文案，不再显示倒计时
    setText(el.topbarPhase, '2026 · 平安夜');
  }
  updateOrbitHint();
  if (lit) updateOrnamentLabels();
  else hideOrnamentLabels();
  updateRebuildEntries();
}

function setHeroTitle(lit, mine) {
  if (!el.heroTitle) return;
  let lines;
  if (lit) lines = ['祝福', '都亮了'];
  else if (mine >= 1) lines = ['祝福', '挂好了'];
  else lines = ['把祝福', '挂上树'];
  const spans = lines.map((text) => {
    const span = document.createElement('span');
    span.textContent = text;
    return span;
  });
  el.heroTitle.replaceChildren(...spans);
}

/* ------------------------------------------------------------------ *
 * 场景
 * ------------------------------------------------------------------ */

function sceneOrnamentList() {
  const state = S.treeState;
  if (!state) return [];
  const source = state.ornaments.length ? state.ornaments : Array.isArray(state.wishes) ? state.wishes : [];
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

/** landing 的固定 seed：所有入口页共用一棵「演示树」 */
const LANDING_SCENE_SEED = 'landing-demo';

function wantedSceneSeed() {
  return S.route === 'tree' && S.treeId ? String(S.treeId) : LANDING_SCENE_SEED;
}

/** 销毁旧场景（切换树必须重建：TreeScene 的 seed 在构造时决定） */
function disposeScene() {
  if (S.scene) {
    try {
      S.scene.destroy();
    } catch (err) {
      /* ignore */
    }
  }
  S.scene = null;
  S.sceneSeed = '';
  S.sceneMode = 'dark';
  S.ornSig = '';
  if (typeof window !== 'undefined') window.__treeScene = null;
}

/**
 * 确保当前场景存在，且 seed 与当前树一致。
 * 同一棵树刷新时 seed 不变（主题一致）；换树 / 回入口会销毁重建（主题不同）。
 */
function ensureScene(seed) {
  const wanted = seed || wantedSceneSeed();
  if (!el.canvas) return null;
  if (S.scene && S.sceneSeed === wanted) return S.scene;
  disposeScene();
  try {
    S.scene = new TreeScene(el.canvas, {
      mode: 'dark',
      growth: 0,
      seed: wanted,
      background: normalizeBackground(S.background),
      onOrnamentClick: handleTreeOrnamentClick,
      reducedMotion: S.reducedMotion,
    });
    S.sceneSeed = wanted;
    S.sceneMode = 'dark';
    if (typeof window !== 'undefined') window.__treeScene = S.scene;
  } catch (err) {
    console.error('[tree] 初始化失败', err);
    S.scene = null;
  }
  return S.scene;
}

/**
 * 背景：旧树/旧后端没有 background 字段时兜底 galaxy；
 * tree.js 若支持 setBackground 就动态切，否则依赖构造时的 opts.background。
 */
function applySceneBackground() {
  const bg = normalizeBackground(S.background);
  if (!S.scene) return;
  try {
    if (typeof S.scene.setBackground === 'function') S.scene.setBackground(bg);
  } catch (err) {
    /* ignore */
  }
}

function syncSceneForTree() {
  ensureScene(S.treeId || LANDING_SCENE_SEED);
  if (!S.scene) return;
  try {
    S.scene.setGrowth(S.growth);
  } catch (err) {
    /* ignore */
  }
  applySceneBackground();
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
  updateOrbitHint();
}

/**
 * 点亮后的 3D 环绕提示：动态创建在 hero-actions 上方，只在
 * 「树页 + 已点亮 + 揭幕结束 + 环绕真的开着」时显示。
 */
function ensureOrbitHint() {
  if (el.orbitHint) return el.orbitHint;
  const hint = document.createElement('p');
  hint.className = 'orbit-hint';
  hint.id = 'orbit-hint';
  hint.textContent = '拖动旋转 · 双击回正';
  hint.hidden = true;
  const actions = el.hero ? el.hero.querySelector('.hero-actions') : null;
  if (actions && actions.parentNode) actions.parentNode.insertBefore(hint, actions);
  else if (el.hero) el.hero.appendChild(hint);
  el.orbitHint = hint;
  return hint;
}

function updateOrbitHint() {
  const hint = ensureOrbitHint();
  if (!hint) return;
  let show = false;
  if (isTreePage() && isLit() && S.reveal === 'done' && S.scene) {
    try {
      show = typeof S.scene.isOrbitEnabled === 'function' ? S.scene.isOrbitEnabled() : false;
    } catch (err) {
      show = false;
    }
  }
  hint.hidden = !show;
}

function drawOrnament(canvas, shape, color, { zoom = 1, mode } = {}) {  if (!canvas) return;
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
    /* 画不出来不影响流程 */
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
  // 精确到秒：天/时/分/秒都显示，每秒刷新
  if (days > 0) push(days, '天');
  push(hours, '时');
  push(minutes, '分');
  push(secs, '秒');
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
  if (S.route !== 'tree' || isLit() || S.reveal !== 'idle' || S.lightTriggered) {
    el.heroCountdown.hidden = true;
    return;
  }
  el.heroCountdown.hidden = false;
  el.heroCountdown.replaceChildren(...countdownNodes(remain));
}

function tickClock() {
  if (S.route !== 'tree' || !S.treeState) return;
  if (isLit()) return;
  const lightAt = S.lightAt || DEFAULT_LIGHT_AT;
  const remain = lightAt - serverNow();
  // 右上角顶栏不再显示倒计时（保持静态「2026 · 平安夜」），只更新左下 hero 倒计时
  updateCountdown(S.reveal !== 'idle' ? 0 : remain);
  if (remain <= 0 && !S.lightTriggered) {
    S.lightTriggered = true;
    enterLightMode();
  }
}

/* ------------------------------------------------------------------ *
 * 点亮揭幕
 * ------------------------------------------------------------------ */

function scheduleReveal({ initial }) {
  if (S.reveal !== 'idle') return;
  S.reveal = 'pending';
  const seq = S.routeSeq;
  runReveal({ initial, seq }).catch((err) => {
    console.error('[reveal]', err);
    if (seq !== S.routeSeq) return;
    S.reveal = 'done';
    el.body.classList.remove('is-revealing');
    if (el.reveal) el.reveal.hidden = true;
    // 不再自动打开祝福墙：点亮动画结束后停留在树页
    updateOrbitHint();
  });
}

async function enterLightMode() {
  const seq = S.routeSeq;
  for (let i = 0; i < 6; i++) {
    try {
      const state = await fetchTreeState(S.treeId);
      if (seq !== S.routeSeq) return;
      applyTreeState(state);
      if (state.phase === 'lit') break;
    } catch (err) {
      /* 网络抖一下继续等 */
    }
    await wait(900);
    if (seq !== S.routeSeq) return;
  }
  scheduleReveal({ initial: false });
}

async function postWitness() {
  if (!S.treeId) return null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const seq = S.routeSeq;
    try {
      const data = await api(`/api/tree/${encodeURIComponent(S.treeId)}/witness`, { method: 'POST' });
      if (seq !== S.routeSeq) return null;
      if (data && Number.isFinite(Number(data.ordinal))) {
        S.witnessOrdinal = Number(data.ordinal);
        if (Number.isFinite(Number(data.witnessed))) S.witnessed = Number(data.witnessed);
        if (S.wallOpen) updateWallHead();
      }
      return data || null;
    } catch (err) {
      if (seq !== S.routeSeq) return null;
      if (err && err.code === 'LOCKED') {
        await wait(800);
        continue;
      }
      return null;
    }
  }
  return null;
}

async function runReveal({ initial, seq }) {
  S.reveal = 'running';
  el.body.classList.add('is-revealing');
  if (el.hostBar) el.hostBar.hidden = true;
  hideOrnamentLabels();

  // 见证序号只用于祝福墙副标题，不再有揭幕弹层展示
  postWitness();

  const duration = S.reducedMotion ? 1200 : initial ? 3000 : 9000;
  let revealPromise = Promise.resolve();
  try {
    if (S.scene) revealPromise = S.scene.playReveal({ duration });
  } catch (err) {
    revealPromise = Promise.resolve();
  }

  await revealPromise.catch(() => {});
  if (seq !== S.routeSeq) return;
  // 动画结束后留一点余韵，再显示点亮态 UI
  await wait(S.reducedMotion ? 120 : initial ? 350 : 700);
  if (seq !== S.routeSeq) return;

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
  updateOrbitHint();

  try {
    const state = await fetchTreeState(S.treeId);
    if (seq !== S.routeSeq) return;
    applyTreeState(state);
  } catch (err) {
    /* 用现有数据 */
  }
  if (seq !== S.routeSeq) return;
  renderTreeChrome();
  updateOrbitHint();
  // 注意：这里不 openWall —— 点亮后停在树页，用户点 CTA 才看祝福墙
}

/* ------------------------------------------------------------------ *
 * 弹层 / 焦点 / 滚动锁
 * ------------------------------------------------------------------ */

const OVERLAY_FOCUS = {
  composer: () => {
    const first = el.pickerShapes ? el.pickerShapes.querySelector('button') : null;
    return canHover() ? el.wishInput : first || el.btnSubmit;
  },
  result: () => el.btnPlant || el.btnShareCard,
  'share-done': () => el.btnCopyShare,
  info: () => (el.info ? el.info.querySelector('.modal-close') : null),
  'share-modal': () => (el.shareModal ? el.shareModal.querySelector('.btn') : null),
  'wish-card': () => {
    const card = byId('wish-card');
    return card ? card.querySelector('.modal-close') : null;
  },
  'rebuild-confirm': () => byId('btn-rebuild-cancel'),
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
  if (!node || isOverlayOpen(name)) return;

  const prevFocus = document.activeElement;
  node.hidden = false;
  node.dataset.open = '1';
  S.overlayStack.push({ name, node, prevFocus });
  el.body.classList.add('is-locked');
  if (name === 'wall') {
    el.body.classList.add('is-wall-open');
    S.wallOpen = true;
  }
  if (name === 'share-modal') el.body.classList.add('is-share-open');

  // 打开墙/弹层时停掉树渲染（点亮后的 3D 环绕不再在背后空转），名字标签一并隐藏
  hideOrnamentLabels();
  if (S.scene && typeof S.scene.pause === 'function') {
    try {
      S.scene.pause();
    } catch (err) {
      /* ignore */
    }
  }

  let target = null;
  try {
    const picker = OVERLAY_FOCUS[name];
    target = picker ? picker() : null;
  } catch (err) {
    target = null;
  }
  if (!target) target = node.querySelector('button, [href], input, textarea, [tabindex]');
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
  if (!S.overlayStack.length) {
    el.body.classList.remove('is-locked');
    // 所有弹层都关了：恢复树渲染（继续 3D 环绕）
    if (S.scene && typeof S.scene.resume === 'function') {
      try {
        S.scene.resume();
      } catch (err) {
        /* ignore */
      }
    }
  }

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

function closeAllOverlays() {
  while (S.overlayStack.length) {
    const top = topOverlay();
    closeOverlay(top.name);
  }
  S.wallOpen = false;
  el.body.classList.remove('is-wall-open', 'is-locked', 'is-share-open');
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
  el.pickerShapes.querySelectorAll('.pick-shape').forEach((btn) => {
    const active = btn.dataset.shape === S.selectedShape;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });
}

function updatePickerColors() {
  if (!el.pickerColors) return;
  el.pickerColors.querySelectorAll('.pick-color').forEach((btn) => {
    const active = btn.dataset.color === S.selectedColor;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });
}

function updatePreview() {
  if (!el.ornamentPreview) return;
  drawOrnament(el.ornamentPreview, S.selectedShape, S.selectedColor, { mode: 'dark' });
}

/* ------------------------------------------------------------------ *
 * 挂祝福
 * ------------------------------------------------------------------ */

function handlePrimaryAction() {
  if (!isTreePage()) return;
  if (isLit() || S.mineCount >= 1) {
    openWall();
    return;
  }
  openComposer();
}

function openComposer() {
  if (!isTreePage()) return;
  if (isOverlayOpen('composer')) return;
  if (S.mineCount >= 1) {
    toast('每棵树，每人只能写 1 个祝福');
    return;
  }
  if (S.lockedByServer) {
    toast('祝福已经封存了');
    return;
  }
  if (S.treeFull) {
    toast('这棵树的 999 个挂位已经满了');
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
  node.textContent = '每棵树，每人只能写 1 个祝福';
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
  if (code === 'LIMIT_REACHED') return '每棵树，每人只能写 1 个祝福';
  if (code === 'TREE_FULL') {
    S.treeFull = true;
    return '这棵树的 999 个挂位已经满了';
  }
  if (code === 'LOCKED') {
    S.lockedByServer = true;
    return '祝福已经封存。12 月 24 日 20:00，整棵树会一起亮。';
  }
  if (code === 'NOT_FOUND') return '这棵树找不到了，回入口看看别的树吧';
  if (code === 'RATE_LIMITED') return '写得有点快，歇一会儿再试';
  if (code === 'BAD_INPUT') return (err && err.message) || '这句话好像不太合适，换个说法试试';
  if (code === 'UNAUTHORIZED') return '身份好像出了问题，刷新一下页面再试';
  if (code === 'NETWORK' || code === 'TIMEOUT') return (err && err.message) || '网络好像断了，再试一次';
  return (err && err.message) || '没挂上去，再试一次';
}

async function submitWish() {
  if (S.submitting) return;
  if (!isTreePage()) return;
  if (Date.now() - S.lastSubmitAt < 900) return;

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
  if (S.mineCount >= 1) {
    toast('每棵树，每人只能写 1 个祝福');
    return;
  }

  S.submitting = true;
  S.lastSubmitAt = Date.now();
  const seq = S.routeSeq;
  const from = centerOf(el.btnSubmit) || centerOf(el.btnHang);
  setBusy(el.btnSubmit, true, '挂上树…');

  try {
    const data = await api(`/api/tree/${encodeURIComponent(S.treeId)}/wish`, {
      method: 'POST',
      body: { wish, name, shape: S.selectedShape, color: S.selectedColor },
    });
    if (seq !== S.routeSeq) return;
    const ornament = data && data.ornament && typeof data.ornament === 'object' ? data.ornament : null;
    const newTotal = Number.isFinite(Number(data && data.total)) ? Number(data.total) : S.total + 1;

    S.total = newTotal;
    S.mineCount = 1;
    if (S.treeState) {
      S.treeState.tree.total = newTotal;
      const mineEntry = ornament
        ? {
            id: ornament.id,
            slot: ornament.slot,
            shape: ornament.shape,
            color: ornament.color,
            at: ornament.at,
            wish,
            name,
          }
        : { id: 'o_local', slot: newTotal - 1, shape: S.selectedShape, color: S.selectedColor, at: Date.now(), wish, name };
      S.treeState.mine = [mineEntry];
      if (ornament) {
        S.treeState.ornaments = S.treeState.ornaments.concat([
          { id: ornament.id, slot: ornament.slot, shape: ornament.shape, color: ornament.color, at: ornament.at },
        ]);
      }
      S.ornSig = ornSignature(sceneOrnamentList());
    }

    closeOverlay('composer');
    resetComposerForm();

    if (ornament && S.scene) {
      try {
        await S.scene.addOrnament(ornament, from ? { from } : undefined);
      } catch (err) {
        console.error('[tree] addOrnament', err);
      }
    }
    if (seq !== S.routeSeq) return;
    S.ornSig = ornSignature(sceneOrnamentList());

    showResult({
      no: newTotal,
      wish,
      name,
      shape: (ornament && ornament.shape) || S.selectedShape,
      color: (ornament && ornament.color) || S.selectedColor,
    });
    renderTreeChrome();
    refreshTreeSilently();
  } catch (err) {
    if (seq !== S.routeSeq) return;
    const expected =
      err && ['BAD_INPUT', 'LOCKED', 'LIMIT_REACHED', 'TREE_FULL', 'RATE_LIMITED', 'UNAUTHORIZED', 'NOT_FOUND'].includes(err.code);
    if (expected) console.warn('[wish]', err.code, err.message);
    else console.error('[wish]', err);
    toast(wishErrorMessage(err), 'error');
    renderTreeChrome();
    if (err && (err.code === 'LOCKED' || err.code === 'LIMIT_REACHED' || err.code === 'TREE_FULL')) closeOverlay('composer');
    if (err && err.code === 'NOT_FOUND') {
      S.pendingLandingError = '这棵树找不到了，回入口重新种一棵吧。';
      navigate('/', { replace: true });
    }
  } finally {
    S.submitting = false;
    setBusy(el.btnSubmit, false);
  }
}

/* ------------------------------------------------------------------ *
 * 结果页 / 分享卡
 * ------------------------------------------------------------------ */

function showResult({ no, wish, name, shape, color }) {
  S.currentResult = { no, wish, name, shape, color };
  setText(el.resultNo, String(no));
  setText(el.resultWish, wish);
  if (el.resultKicker) setText(el.resultKicker, isLit() ? '祝福已点亮' : '祝福已封存');
  setText(el.resultMeta, isLit() ? `已点亮 · ${lightLabel(false)}` : `${lightLabel(false)} · 一起点亮`);
  drawOrnament(el.resultOrnament, shape, color, { mode: isLit() ? 'lit' : 'dark' });
  if (el.btnShareCard) setButtonLabel(el.btnShareCard, '保存我的祝福卡');

  const owner = Boolean(S.tree && S.tree.isOwner);
  if (el.btnPlant) {
    if (owner) {
      el.btnPlant.hidden = true;
    } else if (S.myTree && S.myTree.id) {
      el.btnPlant.hidden = false;
      setButtonLabel(el.btnPlant, '去看看我的树');
    } else {
      el.btnPlant.hidden = false;
      setButtonLabel(el.btnPlant, '我也种一棵树');
    }
  }
  openOverlay('result');
}

function handlePlantClick() {
  closeOverlay('result');
  if (S.tree && S.tree.isOwner) return;
  if (S.myTree && S.myTree.id) {
    navigate(`/t/${S.myTree.id}`);
  } else {
    navigate('/');
  }
}

async function openShareCard() {
  if (!S.currentResult || !el.shareImg) return;
  setBusy(el.btnShareCard, true, '正在生成…');
  await wait(40);
  try {
    const treeTitle = S.tree ? S.tree.title : '一棵圣诞树';
    const dataURL = renderShareCard({
      wish: S.currentResult.wish,
      name: S.currentResult.name,
      shape: S.currentResult.shape,
      color: S.currentResult.color,
      no: S.currentResult.no,
      phase: isLit() ? 'lit' : 'growing',
      siteTitle: treeTitle,
      hostName: '',
      lightAt: S.lightAt,
      total: S.total,
    });
    await loadImage(el.shareImg, dataURL);
    el.shareImg.setAttribute('draggable', 'false');
    openOverlay('share-modal');
  } catch (err) {
    console.error('[share]', err);
    toast('祝福卡没生成出来，再点一次试试', 'error');
  } finally {
    setBusy(el.btnShareCard, false);
    if (el.btnShareCard) setButtonLabel(el.btnShareCard, '保存我的祝福卡');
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
  if (!isTreePage()) return;
  if (!isOverlayOpen('wall')) {
    renderWall({ skeleton: !S.treeState });
    openOverlay('wall');
  } else {
    renderWall();
  }
  refreshTreeSilently().then(() => {
    if (S.wallOpen) renderWall();
  });
}

function wallItems() {
  const state = S.treeState;
  if (!state) return [];
  const mine = state.mine;
  const mineIds = new Set(mine.map((o) => String(o.id || '')));
  if (!isLit()) {
    const mineList = mine
      .slice()
      .sort((a, b) => (Number(b.slot) || 0) - (Number(a.slot) || 0))
      .map((orn) => ({ kind: 'mine', orn }));
    const others = state.ornaments
      .filter((orn) => !mineIds.has(String(orn.id || '')))
      .sort((a, b) => (Number(a.slot) || 0) - (Number(b.slot) || 0))
      .map((orn) => ({ kind: 'locked', orn }));
    return mineList.concat(others);
  }
  const source = Array.isArray(state.wishes) && state.wishes.length ? state.wishes : state.ornaments;
  return source
    .slice()
    .sort((a, b) => (Number(a.slot) || 0) - (Number(b.slot) || 0))
    .map((orn) => ({ kind: mineIds.has(String(orn.id || '')) ? 'mine' : 'lit', orn }));
}

function updateWallHead() {
  if (!S.treeState) return;
  const lit = isLit();
  const total = S.total;
  const mine = S.mineCount;
  setText(el.wallCount, lit ? `${total} 个祝福 · 全部打开` : `${total} 个祝福`);
  setText(el.wallKicker, lit ? `${lightLabel(true)} · 已点亮` : '封存中的祝福');
  setText(el.wallTitle, lit ? '所有的祝福都亮了' : '祝福都在这里');
  if (lit) {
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
    setText(el.wallFoot, '点亮之后，这里会写满名字和祝福。');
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

  if (!S.treeState) {
    if (skeleton) renderSkeletonCards(6);
    else renderWallError();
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
    for (; index < end; index++) frag.appendChild(createWishCard(items[index], index));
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
  title.textContent = '这棵树上还没有祝福';
  box.appendChild(title);
  box.appendChild(document.createElement('br'));
  box.appendChild(document.createTextNode(isLit() ? '树亮了，但还没有人留下话。' : '写下第一句祝福，让这棵树有一点光。'));
  if (!isLit() && !S.lockedByServer && !S.treeFull && S.mineCount < 1) {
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
    refreshTreeSilently().then(() => {
      if (S.treeState) renderWall();
      else {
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
  for (const card of el.wallGrid.querySelectorAll('.wish-card[data-id]')) {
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
  setTimeout(() => tryScrollPending(), 220);
  setTimeout(() => tryScrollPending(), 600);
}

function handleTreeOrnamentClick(id) {
  if (!isLit() || !id) return;
  // 点树上的挂饰 → 弹小卡片，不再打开祝福墙
  openWishCard(id);
}

/* ------------------------------------------------------------------ *
 * 点亮态：挂饰旁的名字标签 + 挂饰小卡片
 * ------------------------------------------------------------------ */

let ornamentLabelWrap = null;
const ornamentLabelEls = [];

function ensureOrnamentLabels() {
  if (ornamentLabelWrap) return ornamentLabelWrap;
  const wrap = document.createElement('div');
  wrap.className = 'ornament-labels';
  wrap.id = 'ornament-labels';
  wrap.setAttribute('aria-hidden', 'true');
  document.body.appendChild(wrap);
  ornamentLabelWrap = wrap;
  return wrap;
}

function hideOrnamentLabels() {
  if (ornamentLabelWrap) ornamentLabelWrap.hidden = true;
}

/** 点亮态：按 3D 投影给前排挂饰标名字，约 130ms 刷新一次 */
function updateOrnamentLabels() {
  const wrap = ensureOrnamentLabels();
  const canShow =
    S.route === 'tree' &&
    isLit() &&
    S.reveal === 'done' &&
    S.scene &&
    S.treeState &&
    !S.overlayStack.length &&
    !document.hidden &&
    !el.body.classList.contains('is-revealing');
  if (!canShow) {
    wrap.hidden = true;
    return;
  }
  const wishes = Array.isArray(S.treeState.wishes) ? S.treeState.wishes : [];
  if (!wishes.length) {
    wrap.hidden = true;
    return;
  }
  const items = [];
  for (const wish of wishes) {
    if (!wish || wish.slot === undefined) continue;
    // 匿名不挂标签：只标真实署名的祝福
    const name = typeof wish.name === 'string' ? wish.name.trim() : '';
    if (!name) continue;
    let point = null;
    let depth = 0;
    try {
      point = S.scene.getSlotPoint(wish.slot);
      depth = typeof S.scene.getSlotDepth === 'function' ? S.scene.getSlotDepth(wish.slot) : 0;
    } catch (err) {
      continue;
    }
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    if (!Number.isFinite(depth)) depth = 0;
    if (point.x < -24 || point.x > window.innerWidth + 24 || point.y < -24 || point.y > window.innerHeight + 24) continue;
    items.push({ wish, name, point, depth });
  }
  if (!items.length) {
    wrap.hidden = true;
    return;
  }
  // 相对深度：投影 z 的绝对值因设备而异（实测 0.95~0.99），不能拿绝对阈值过滤。
  items.sort((a, b) => a.depth - b.depth);
  // 最多 11 个；按 ~78×26px 的屏幕分格做简单防重叠，同一格只留一个
  const MAX_LABELS = 11;
  const CELL_W = 78;
  const CELL_H = 26;
  const occupied = new Set();
  const chosen = [];
  for (const item of items) {
    if (chosen.length >= MAX_LABELS) break;
    const left = Math.max(8, Math.min(window.innerWidth - 140, item.point.x + 10));
    const topPx = Math.max(8, Math.min(window.innerHeight - 26, item.point.y - 16));
    const cell = `${Math.round(left / CELL_W)}:${Math.round(topPx / CELL_H)}`;
    if (occupied.has(cell)) continue;
    occupied.add(cell);
    chosen.push({ item, left, topPx });
  }
  wrap.hidden = !chosen.length;
  if (!chosen.length) return;

  let minDepth = Infinity;
  let maxDepth = -Infinity;
  for (const entry of chosen) {
    if (entry.item.depth < minDepth) minDepth = entry.item.depth;
    if (entry.item.depth > maxDepth) maxDepth = entry.item.depth;
  }
  const depthSpan = maxDepth - minDepth;

  while (ornamentLabelEls.length < chosen.length) {
    const span = document.createElement('span');
    span.className = 'ornament-label';
    ornamentLabelWrap.appendChild(span);
    ornamentLabelEls.push(span);
  }
  for (let i = 0; i < ornamentLabelEls.length; i++) {
    const node = ornamentLabelEls[i];
    if (i >= chosen.length) {
      node.hidden = true;
      continue;
    }
    const { item, left, topPx } = chosen[i];
    node.hidden = false;
    if (node.textContent !== item.name) node.textContent = item.name;
    node.style.left = `${left.toFixed(1)}px`;
    node.style.top = `${topPx.toFixed(1)}px`;
    // 透明度按本帧深度 min/max 相对映射：越靠前越亮
    const t = depthSpan > 1e-6 ? (item.depth - minDepth) / depthSpan : 0;
    node.style.opacity = Math.max(0.42, 0.92 - t * 0.5).toFixed(2);
  }
}

let wishCardDom = null;

function ensureWishCard() {
  if (wishCardDom) return wishCardDom;
  const wrap = document.createElement('div');
  wrap.className = 'modal modal--wish';
  wrap.id = 'wish-card';
  wrap.hidden = true;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.setAttribute('data-close', 'wish-card');
  wrap.appendChild(backdrop);
  const panel = document.createElement('div');
  panel.className = 'modal-panel wish-card-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'wish-pop-name');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'modal-close';
  close.setAttribute('data-close', 'wish-card');
  close.setAttribute('aria-label', '关闭');
  close.textContent = '×';
  panel.appendChild(close);
  const iconWrap = document.createElement('div');
  iconWrap.className = 'wish-card-icon';
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  canvas.setAttribute('aria-hidden', 'true');
  iconWrap.appendChild(canvas);
  panel.appendChild(iconWrap);
  const name = document.createElement('p');
  name.className = 'wish-card-name';
  name.id = 'wish-pop-name';
  panel.appendChild(name);
  const text = document.createElement('p');
  text.className = 'wish-card-text';
  text.id = 'wish-pop-text';
  panel.appendChild(text);
  const date = document.createElement('p');
  date.className = 'wish-card-date';
  date.id = 'wish-pop-date';
  panel.appendChild(date);
  wrap.appendChild(panel);
  document.body.appendChild(wrap);
  wishCardDom = { wrap, canvas, name, text, date };
  return wishCardDom;
}

/** 点树上挂饰 / QA 钩子：打开一条祝福的小卡片（点亮前只允许本人的） */
function openWishCard(id) {
  if (!isTreePage() || !S.treeState) return;
  const key = String(id || '');
  const state = S.treeState;
  const lit = isLit();
  const pool = lit ? Array.isArray(state.wishes) ? state.wishes : [] : state.mine;
  const wish = (pool || []).find((o) => String(o && o.id) === key);
  if (!wish) {
    if (!lit) return; // 点亮前看不到别人的，静默
    toast('这条祝福暂时看不到');
    return;
  }
  if (!lit && !(state.mine || []).some((o) => String(o && o.id) === key)) return;
  const card = ensureWishCard();
  setText(card.name, wish.name && String(wish.name).trim() ? String(wish.name).trim() : '匿名');
  setText(card.text, String(wish.wish || ''));
  setText(card.date, dayLabel(wish.at));
  drawOrnament(card.canvas, wish.shape, wish.color, { mode: lit ? 'lit' : 'dark' });
  hideOrnamentLabels();
  if (!isOverlayOpen('wish-card')) openOverlay('wish-card');
}

/* ------------------------------------------------------------------ *
 * 静默刷新
 * ------------------------------------------------------------------ */

function refreshTreeSilently() {
  if (S.route !== 'tree' || !S.treeId) return Promise.resolve(null);
  const seq = S.routeSeq;
  const id = S.treeId;
  return fetchTreeState(id)
    .then((state) => {
      if (seq !== S.routeSeq) return null;
      applyTreeState(state);
      return state;
    })
    .catch(() => null);
}

function refreshMyTreeSilently() {
  const seq = S.routeSeq;
  return fetchMyTree().then((result) => {
    if (seq !== S.routeSeq) return null;
    S.myTree = result.tree || null;
    if (S.route === 'landing') {
      if (S.myTree) {
        fillMyTreeCard(S.myTree);
      } else {
        if (el.myTreeCard) el.myTreeCard.hidden = true;
        setLandingCopy(false);
        if (el.landingForm) el.landingForm.hidden = false;
      }
    }
    return S.myTree;
  });
}

function refreshCurrentRoute() {
  if (S.route === 'landing') refreshMyTreeSilently();
  else if (S.route === 'tree') refreshTreeSilently();
}

/* ------------------------------------------------------------------ *
 * 事件
 * ------------------------------------------------------------------ */

function bindEvents() {
  if (el.landingForm) {
    el.landingForm.addEventListener('submit', (event) => createTree(event));
  } else if (el.btnCreateTree) {
    el.btnCreateTree.addEventListener('click', (event) => createTree(event));
  }

  if (el.btnCopyMyLink) {
    el.btnCopyMyLink.addEventListener('click', () => {
      if (S.myTree && S.myTree.id) copyWithToast(treeShareUrl(S.myTree.id));
      else toast('还没有你的树');
    });
  }
  if (el.btnOpenMyTree) {
    el.btnOpenMyTree.addEventListener('click', () => {
      if (S.myTree && S.myTree.id) navigate(`/t/${S.myTree.id}`);
      else toast('还没有你的树');
    });
  }

  if (el.btnCopyShare) {
    el.btnCopyShare.addEventListener('click', () => copyWithToast(shareDoneUrl(), el.shareLink));
  }
  if (el.btnShareOpenTree) {
    el.btnShareOpenTree.addEventListener('click', () => {
      const tree = S.shareDoneTree;
      closeOverlay('share-done');
      if (tree && tree.id) navigate(`/t/${tree.id}`);
    });
  }
  if (el.btnShareClose) {
    el.btnShareClose.addEventListener('click', () => {
      closeOverlay('share-done');
      if (S.route !== 'landing') navigate('/');
    });
  }

  if (el.btnHostCopy) {
    el.btnHostCopy.addEventListener('click', () => {
      if (S.treeId) copyWithToast(treeShareUrl(S.treeId));
    });
  }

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
  if (el.btnPlant) el.btnPlant.addEventListener('click', handlePlantClick);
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

  if (el.brandHome) {
    el.brandHome.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1) return;
      event.preventDefault();
      navigate('/');
    });
  }

  document.addEventListener('click', (event) => {
    const target = event.target && event.target.closest ? event.target.closest('[data-close]') : null;
    if (!target) return;
    event.preventDefault();
    closeOverlay(target.dataset.close);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      const top = topOverlay();
      if (top) {
        event.preventDefault();
        closeOverlay(top.name);
      }
      return;
    }
    if (event.key === 'Tab') trapFocus(event);
  });

  window.addEventListener('popstate', () => renderRoute());
  window.addEventListener('pageshow', (event) => {
    if (event && event.persisted) refreshCurrentRoute();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      refreshCurrentRoute();
      tickClock();
    }
  });
  window.addEventListener('online', () => refreshCurrentRoute());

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

function init() {
  S.reducedMotion = prefersReducedMotion();
  S.cid = storage.get(LS_CID);
  S.token = storage.get(LS_TOKEN);

  if (el.ornamentPreview) {
    el.ornamentPreview.width = 240;
    el.ornamentPreview.height = 240;
  }
  if (el.resultOrnament) {
    el.resultOrnament.width = 260;
    el.resultOrnament.height = 260;
  }

  ensureScene(LANDING_SCENE_SEED);
  ensureOrbitHint();
  window.__treeScene = S.scene || null;
  window.__appDebug = {
    state: S,
    navigate,
    openWall,
    openComposer,
    openWishCard,
    refresh: () => renderRoute(),
    copyText,
  };

  buildPickers();
  buildLandingBackgroundPicker();
  bindEvents();
  ensureRebuildButtons();
  // 3D 环绕下挂饰名字标签跟着投影走
  setInterval(updateOrnamentLabels, 130);

  S.clockTimer = setInterval(tickClock, CLOCK_TICK);
  tickClock();

  boot();
}

async function boot() {
  if (S.booted) return;
  S.booted = true;
  try {
    await ensureIdentity(false);
  } catch (err) {
    console.error('[boot]', err);
    S.pendingLandingError = '身份没建起来，刷新页面再试一次。';
  }
  await renderRoute();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
