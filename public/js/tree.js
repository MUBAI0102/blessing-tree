/**
 * 圣诞树场景（Three.js）—— 产品接口层
 *
 * 3D 场景代码改编自参考站 xmtree.gift4ui.com（其站点内公开源码，见 tree-scene.js 头部说明），
 * 仅作本项目视觉复用；本文件负责：
 *   - 产品接口：TreeScene 的全部方法/字段、8 套主题、确定性挂位、暗态、3D 环绕、pause/resume
 *   - 挂饰：用我们自己的 5 形状 × 6 颜色祝福挂饰贴图（Canvas 绘制 → 单张图集 → 一次 Points 绘制）
 *   - getSlotPoint / 点击拾取（投影到屏幕后按距离命中）
 *   - 分享卡 / 挂饰图标用的 TreeScene.drawPreview（仍是 Canvas 2D）
 *
 * 不包含参考站的礼物表单、音频、letter/finale、录制/二维码等 UI。
 */

import * as THREE from '../vendor/three/build/three.module.min.js';
import { createTreeWorld } from './tree-scene.js';

/* ------------------------------------------------------------------ *
 * 挂饰枚举与配色（与旧版保持一致，app.js / 分享卡依赖）
 * ------------------------------------------------------------------ */

export const SHAPES = ['ball', 'star', 'bell', 'candy', 'snowflake'];
export const COLORS = ['gold', 'ice', 'pearl', 'rose', 'pine', 'crimson'];

export const SHAPE_LABELS = {
  ball: '圆球',
  star: '星星',
  bell: '铃铛',
  candy: '拐杖糖',
  snowflake: '雪花',
};

export const COLOR_LABELS = {
  gold: '金',
  ice: '冰蓝',
  pearl: '珍珠白',
  rose: '玫瑰',
  pine: '松绿',
  crimson: '圣诞红',
};

const PALETTES = {
  gold: { hi: '#fff7d4', mid: '#f2d18d', lo: '#a97c3f', glow: '#ffd98a' },
  ice: { hi: '#f2fbff', mid: '#b3d8ff', lo: '#4d7cae', glow: '#bfe4ff' },
  pearl: { hi: '#fffdf6', mid: '#eee5d6', lo: '#a49e92', glow: '#fff2d9' },
  rose: { hi: '#ffedf1', mid: '#eba7b6', lo: '#91566a', glow: '#ffc2ce' },
  pine: { hi: '#e6f8ea', mid: '#8fcaa6', lo: '#3d6c54', glow: '#b9e8c8' },
  crimson: { hi: '#ffe1e1', mid: '#d76a6a', lo: '#7c2c2c', glow: '#ff9d9d' },
};

const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (v) => {
  v = clamp(v);
  return v * v * (3 - 2 * v);
};

function hexToRgb(hex) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(r, g, b, a) {
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(input) {
  const str = String(input == null ? 'xmas' : input);
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ------------------------------------------------------------------ *
 * 8 套主题：由 treeId 稳定派生；颜色交给 Three 场景的 uniforms / 粒子
 * ------------------------------------------------------------------ */

const THEMES = [
  {
    id: 'ice',
    star: '#eef5ff',
    halo: '#8ab6ff',
    gold: '#ffcf7e',
    ice: '#8fc4ff',
    beam: '#bcd8ff',
    red: '#ff5566',
    green: '#59e8a4',
    white: '#f4f8ff',
    silver: '#e6efff',
    auroraA: '#0c8f55',
    auroraB: '#0a4f6e',
    auroraC: '#5a1fb0',
    skyTint: '#ffffff',
    glow: '#5aa4ff',
    darkRim: '#7fa4cf',
    darkBody: '#0b1728',
    treeTints: [
      [0.52, 0.7, 1.0, 0.14],
      [1.0, 0.93, 0.83, 0.1],
      [0.84, 0.9, 1.0, 0.76],
    ],
    fireworks: ['#ffc766', '#ff6f91', '#7fd0ff', '#7dffb2', '#c49bff', '#fff2d6'],
  },
  {
    id: 'ember',
    star: '#fff2dc',
    halo: '#ffb877',
    gold: '#ffcf7e',
    ice: '#ffd2a8',
    beam: '#ffd9b4',
    red: '#ff6a4d',
    green: '#ffc46b',
    white: '#fff5e6',
    silver: '#ffe7c8',
    auroraA: '#c96a1f',
    auroraB: '#7a1f54',
    auroraC: '#8a2fb0',
    skyTint: '#fff2e6',
    glow: '#ff9d5c',
    darkRim: '#c8a07f',
    darkBody: '#1a0f0b',
    treeTints: [
      [1.0, 0.78, 0.5, 0.2],
      [1.0, 0.92, 0.78, 0.1],
      [0.94, 0.86, 0.78, 0.7],
    ],
    fireworks: ['#ffb066', '#ff7a4d', '#ffd9a0', '#ffe9c4', '#ff5c7a', '#fff2d6'],
  },
  {
    id: 'rose',
    star: '#fff3f8',
    halo: '#ff9ec4',
    gold: '#ffd2a1',
    ice: '#ffc4dd',
    beam: '#ffd6e6',
    red: '#ff5f86',
    green: '#8fe6c8',
    white: '#fff8fb',
    silver: '#ffe6f1',
    auroraA: '#b03a86',
    auroraB: '#452073',
    auroraC: '#6a4bd6',
    skyTint: '#fff0f8',
    glow: '#ff8fc0',
    darkRim: '#c09bb4',
    darkBody: '#180c18',
    treeTints: [
      [1.0, 0.76, 0.86, 0.18],
      [1.0, 0.9, 0.8, 0.1],
      [0.96, 0.88, 0.95, 0.72],
    ],
    fireworks: ['#ffd36b', '#ff6f91', '#ffb8d8', '#c49bff', '#ffe9f4', '#fff2d6'],
  },
  {
    id: 'mint',
    star: '#eefff7',
    halo: '#79e6bd',
    gold: '#ffd98a',
    ice: '#bfe6d4',
    beam: '#c8f5e2',
    red: '#ff7b74',
    green: '#4fe0a0',
    white: '#f5fffb',
    silver: '#ddfff0',
    auroraA: '#1f9c5c',
    auroraB: '#125c50',
    auroraC: '#3f4fb0',
    skyTint: '#f2fff8',
    glow: '#6fe0b4',
    darkRim: '#8fbfaa',
    darkBody: '#08150f',
    treeTints: [
      [0.62, 1.0, 0.82, 0.16],
      [1.0, 0.92, 0.76, 0.1],
      [0.88, 0.96, 0.94, 0.74],
    ],
    fireworks: ['#ffd36b', '#7dffb2', '#7fd0ff', '#fff2d6', '#b6ffd2', '#ffc1a1'],
  },
  {
    id: 'violet',
    star: '#f6f0ff',
    halo: '#b79cff',
    gold: '#ffd49a',
    ice: '#cdbaff',
    beam: '#dccdff',
    red: '#ff6a8a',
    green: '#8fe6c8',
    white: '#fbf8ff',
    silver: '#efe8ff',
    auroraA: '#6a2cb0',
    auroraB: '#2a3a8a',
    auroraC: '#a06ad0',
    skyTint: '#f7f2ff',
    glow: '#9f7dff',
    darkRim: '#a292c4',
    darkBody: '#0d0a18',
    treeTints: [
      [0.76, 0.66, 1.0, 0.18],
      [1.0, 0.91, 0.78, 0.08],
      [0.9, 0.88, 1.0, 0.74],
    ],
    fireworks: ['#c49bff', '#ff6f91', '#7fd0ff', '#ffe9a0', '#9f7dff', '#fff2d6'],
  },
  {
    id: 'ocean',
    star: '#eafcff',
    halo: '#6fd8ff',
    gold: '#ffd98a',
    ice: '#a8ecff',
    beam: '#c6f4ff',
    red: '#ff7b74',
    green: '#5ce8c0',
    white: '#f4feff',
    silver: '#d8f6ff',
    auroraA: '#0e7a8a',
    auroraB: '#0b3f66',
    auroraC: '#3a2f9e',
    skyTint: '#f0fdff',
    glow: '#56c8ee',
    darkRim: '#7fa8c0',
    darkBody: '#08141c',
    treeTints: [
      [0.56, 0.92, 1.0, 0.16],
      [1.0, 0.92, 0.78, 0.09],
      [0.84, 0.94, 1.0, 0.75],
    ],
    fireworks: ['#8cf0ff', '#7dffb2', '#ffd36b', '#fff2d6', '#7fd0ff', '#c49bff'],
  },
  {
    id: 'copper',
    star: '#fff4e2',
    halo: '#ffb98a',
    gold: '#ffcf7e',
    ice: '#ffd0b0',
    beam: '#ffdcc0',
    red: '#ff6a4d',
    green: '#7dffd2',
    white: '#fff8f0',
    silver: '#ffe9d2',
    auroraA: '#b85c22',
    auroraB: '#0f5a62',
    auroraC: '#7a3fb0',
    skyTint: '#fff4ea',
    glow: '#ff9a62',
    darkRim: '#c4a184',
    darkBody: '#180f0a',
    treeTints: [
      [1.0, 0.8, 0.56, 0.2],
      [1.0, 0.93, 0.8, 0.1],
      [0.96, 0.88, 0.8, 0.7],
    ],
    fireworks: ['#ffb066', '#ffd36b', '#7dffb2', '#ff7a4d', '#ffe9c4', '#fff2d6'],
  },
  {
    id: 'frost',
    star: '#ffffff',
    halo: '#b8d8ff',
    gold: '#ffd9a0',
    ice: '#d6ecff',
    beam: '#e0f0ff',
    red: '#ff7b8a',
    green: '#9fe8d8',
    white: '#fbfdff',
    silver: '#f0f7ff',
    auroraA: '#2a7a86',
    auroraB: '#2a3f6a',
    auroraC: '#8f6ad0',
    skyTint: '#f8fbff',
    glow: '#a8d4ff',
    darkRim: '#9fb8d0',
    darkBody: '#0a131f',
    treeTints: [
      [0.82, 0.9, 1.0, 0.14],
      [1.0, 0.93, 0.82, 0.1],
      [0.93, 0.96, 1.0, 0.76],
    ],
    fireworks: ['#eaf6ff', '#ffd36b', '#9fd0ff', '#fff2d6', '#c9e8ff', '#ffb8c8'],
  },
];

/** 由 seed 稳定派生主题 + 树形（同树一致、不同树不同） */
function makeVariant(seedStr) {
  const h = hashSeed(seedStr);
  const rng = mulberry32((h ^ 0x9e3779b9) >>> 0);
  const theme = THEMES[Math.floor(rng() * THEMES.length) % THEMES.length];
  return {
    seedId: String(seedStr || 'xmas'),
    theme,
    shape: {
      seed: h,
      // 对外契约字段（QA 断言同一棵树刷新一致）
      tiers: 10 + Math.floor(rng() * 4), // 10–13 层枝条
      radius: 0.84 + rng() * 0.16, // 世界半径
      // 视觉参数
      height: 2.08 + rng() * 0.26,
      branches: 8 + Math.floor(rng() * 3),
      spiralTurns: 4.4 + rng() * 1.2,
    },
  };
}

/* ------------------------------------------------------------------ *
 * 挂饰绘制（drawPreview / 挂饰图集共用）
 * ------------------------------------------------------------------ */

function starPath(ctx, r, points = 5) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const rr = i % 2 ? r * 0.44 : r;
    const x = Math.cos(a) * rr;
    const y = Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function paintBall(ctx, p, r) {
  ctx.strokeStyle = 'rgba(214,226,240,.52)';
  ctx.lineWidth = Math.max(0.6, r * 0.075);
  ctx.beginPath();
  ctx.moveTo(0, -r * 1.62);
  ctx.lineTo(0, -r * 0.98);
  ctx.stroke();

  ctx.fillStyle = '#cdb787';
  ctx.fillRect(-r * 0.19, -r * 1.08, r * 0.38, r * 0.22);

  const g = ctx.createRadialGradient(-r * 0.36, -r * 0.42, r * 0.08, r * 0.05, r * 0.08, r * 1.16);
  g.addColorStop(0, p.hi);
  g.addColorStop(0.34, p.mid);
  g.addColorStop(0.78, p.lo);
  g.addColorStop(1, 'rgba(8,14,24,.9)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,.72)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.32, -r * 0.42, r * 0.24, r * 0.12, -0.55, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = rgba(...hexToRgb(p.glow), 0.34);
  ctx.lineWidth = Math.max(0.5, r * 0.07);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.94, 0.35, 1.9);
  ctx.stroke();
}

function paintStar(ctx, p, r) {
  starPath(ctx, r);
  const g = ctx.createLinearGradient(-r, -r, r, r);
  g.addColorStop(0, p.hi);
  g.addColorStop(0.55, p.mid);
  g.addColorStop(1, p.lo);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = rgba(...hexToRgb(p.glow), 0.5);
  ctx.lineWidth = Math.max(0.5, r * 0.07);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.75)';
  ctx.beginPath();
  ctx.arc(-r * 0.12, -r * 0.2, r * 0.13, 0, TAU);
  ctx.fill();
}

function paintBell(ctx, p, r) {
  ctx.strokeStyle = 'rgba(214,226,240,.5)';
  ctx.lineWidth = Math.max(0.6, r * 0.075);
  ctx.beginPath();
  ctx.arc(0, -r * 0.92, r * 0.2, Math.PI * 0.15, Math.PI * 1.1);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-r * 0.78, r * 0.56);
  ctx.quadraticCurveTo(-r * 0.83, -r * 0.16, -r * 0.38, -r * 0.52);
  ctx.quadraticCurveTo(-r * 0.2, -r * 0.8, 0, -r * 0.84);
  ctx.quadraticCurveTo(r * 0.2, -r * 0.8, r * 0.38, -r * 0.52);
  ctx.quadraticCurveTo(r * 0.83, -r * 0.16, r * 0.78, r * 0.56);
  ctx.quadraticCurveTo(0, r * 0.8, -r * 0.78, r * 0.56);
  ctx.closePath();

  const g = ctx.createLinearGradient(-r, -r, r, r);
  g.addColorStop(0, p.hi);
  g.addColorStop(0.45, p.mid);
  g.addColorStop(1, p.lo);
  ctx.fillStyle = g;
  ctx.fill();

  ctx.strokeStyle = rgba(...hexToRgb(p.glow), 0.45);
  ctx.lineWidth = Math.max(0.5, r * 0.075);
  ctx.beginPath();
  ctx.moveTo(-r * 0.7, r * 0.52);
  ctx.quadraticCurveTo(0, r * 0.74, r * 0.7, r * 0.52);
  ctx.stroke();

  ctx.fillStyle = p.lo;
  ctx.beginPath();
  ctx.arc(0, r * 0.72, r * 0.16, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.5)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.28, -r * 0.25, r * 0.16, r * 0.35, -0.5, 0, TAU);
  ctx.fill();
}

function paintCandy(ctx, p, r) {
  const path = new Path2D();
  path.moveTo(-r * 0.38, r);
  path.lineTo(-r * 0.38, -r * 0.16);
  path.arc(0, -r * 0.16, r * 0.38, Math.PI, 0, false);
  path.lineTo(r * 0.38, r * 0.16);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.strokeStyle = '#fff7ef';
  ctx.lineWidth = r * 0.46;
  ctx.stroke(path);

  ctx.strokeStyle = p.mid;
  ctx.lineWidth = r * 0.42;
  ctx.setLineDash([r * 0.26, r * 0.19]);
  ctx.stroke(path);
  ctx.setLineDash([]);

  ctx.strokeStyle = 'rgba(255,255,255,.55)';
  ctx.lineWidth = r * 0.1;
  ctx.stroke(path);
}

function paintSnowflake(ctx, p, r) {
  ctx.strokeStyle = p.hi;
  ctx.lineWidth = Math.max(0.7, r * 0.13);
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const ex = Math.cos(a) * r * 0.92;
    const ey = Math.sin(a) * r * 0.92;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    const bx = Math.cos(a) * r * 0.52;
    const by = Math.sin(a) * r * 0.52;
    for (const side of [-0.72, 0.72]) {
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(a + side) * r * 0.3, by + Math.sin(a + side) * r * 0.3);
      ctx.stroke();
    }
  }
  ctx.fillStyle = p.hi;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.17, 0, TAU);
  ctx.fill();
}

function paintOrnament(ctx, shape, color, r) {
  const p = PALETTES[color] || PALETTES.gold;
  switch (shape) {
    case 'star':
      paintStar(ctx, p, r);
      break;
    case 'bell':
      paintBell(ctx, p, r);
      break;
    case 'candy':
      paintCandy(ctx, p, r);
      break;
    case 'snowflake':
      paintSnowflake(ctx, p, r);
      break;
    case 'ball':
    default:
      paintBall(ctx, p, r);
      break;
  }
}

/* ------------------------------------------------------------------ *
 * 挂饰图集：6 颜色 × 5 形状 → 一张贴图，挂饰用一次 Points 画完
 * ------------------------------------------------------------------ */

const TILE = 128;
const ATLAS_COLS = SHAPES.length;
const ATLAS_ROWS = COLORS.length;

function buildOrnamentAtlas() {
  const cv = document.createElement('canvas');
  cv.width = TILE * ATLAS_COLS;
  cv.height = TILE * ATLAS_ROWS;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, cv.width, cv.height);
  for (let row = 0; row < COLORS.length; row++) {
    for (let col = 0; col < SHAPES.length; col++) {
      const cx = col * TILE + TILE / 2;
      const cy = row * TILE + TILE / 2;
      ctx.save();
      ctx.translate(cx, cy);
      const glow = PALETTES[COLORS[row]].glow;
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, TILE * 0.5);
      g.addColorStop(0, rgba(...hexToRgb(glow), 0.62));
      g.addColorStop(0.3, rgba(...hexToRgb(glow), 0.26));
      g.addColorStop(0.62, rgba(...hexToRgb(glow), 0.09));
      g.addColorStop(1, rgba(...hexToRgb(glow), 0));
      ctx.fillStyle = g;
      ctx.fillRect(-TILE / 2, -TILE / 2, TILE, TILE);
      // 暗色描边：先带暗影画一遍，让挂饰在亮粒子树前有清晰轮廓
      ctx.save();
      ctx.scale(0.88, 0.88);
      ctx.shadowColor = 'rgba(2,5,12,0.95)';
      ctx.shadowBlur = TILE * 0.09;
      paintOrnament(ctx, SHAPES[col], COLORS[row], 40);
      ctx.restore();
      // 正常挂饰（与描边对齐）
      ctx.scale(0.92, 0.92);
      paintOrnament(ctx, SHAPES[col], COLORS[row], 40);
      ctx.restore();
    }
  }
  const texture = new THREE.CanvasTexture(cv);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return { canvas: cv, texture };
}

const ORNAMENT_VERTEX = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute float aTile;
  uniform float uPixelRatio;
  uniform float uViewScale;
  varying float vAlpha;
  varying float vTile;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float d = max(0.15, -mv.z);
    gl_PointSize = max(13.0 * uPixelRatio, aSize * uPixelRatio * uViewScale * (2.25 / d));
    vAlpha = aAlpha;
    vTile = aTile;
  }
`;

const ORNAMENT_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  varying float vAlpha;
  varying float vTile;
  void main(){
    float cols = ${ATLAS_COLS.toFixed(1)};
    float rows = ${ATLAS_ROWS.toFixed(1)};
    float cx = mod(vTile, cols);
    float cy = floor(vTile / cols);
    vec2 pc = gl_PointCoord;
    vec2 uv = vec2((cx + pc.x) / cols, (cy + (1.0 - pc.y)) / rows);
    vec4 t = texture2D(uMap, uv);
    float a = t.a * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(t.rgb, a);
  }
`;

const MAX_ORNAMENTS = 999;

/** 四套场景背景（galaxy 默认；lakeside 作为 lake 的别名兼容） */
export const BACKGROUNDS = ['galaxy', 'fireplace', 'forest', 'lake'];

function normalizeBackground(id) {
  let key = String(id == null ? '' : id).toLowerCase();
  if (key === 'lakeside' || key === 'moon') key = 'lake';
  return BACKGROUNDS.includes(key) ? key : 'galaxy';
}

export class TreeScene {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{
   *   mode?: 'dark'|'lit',
   *   growth?: number,
   *   seed?: string,
   *   background?: 'galaxy'|'fireplace'|'forest'|'lake',
   *   onOrnamentClick?: (id: string) => void,
   *   reducedMotion?: boolean
   * }} opts
   */
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.mode = opts.mode === 'lit' ? 'lit' : 'dark';
    this.growth = clamp(opts.growth ?? 0.4);
    this.onOrnamentClick = typeof opts.onOrnamentClick === 'function' ? opts.onOrnamentClick : null;
    this.reducedMotion = Boolean(
      opts.reducedMotion ??
        (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    );

    this.variant = makeVariant(opts.seed || '20261224');
    this.theme = this.variant.theme;
    this._background = normalizeBackground(opts.background);
    this.reveal = null;
    this._destroyed = false;
    this._running = false;
    this._lastFrame = 0;
    this._ambT = 0;
    this._litAt = 0;
    this._fps = 60;
    this._slowFrames = 0;
    this._quality = 0;
    this.stats = { fps: 60 };
    this._flashTreeAt = 0;

    // 3D 环绕（字段名与旧版一致，QA 依赖）
    this.orbit = {
      enabled: false,
      paused: false,
      yaw: 0,
      auto: true,
      dragging: false,
      lastX: 0,
      lastY: 0,
      moved: 0,
      lastInteract: 0,
    };

    this.ornaments = [];
    this._layout = null;
    this._flash = new Map();
    this._pickSuppress = 0;
    this._suppressClick = 0;

    const rect = canvas.getBoundingClientRect();
    const W = rect.width || window.innerWidth || 390;
    const H = rect.height || window.innerHeight || 844;
    this.compact = W / H < 0.9;

    const world = createTreeWorld(canvas, {
      seed: this.variant.shape.seed,
      mobile: this.compact,
      openingMove: false,
      theme: this.theme,
      shape: this.variant.shape,
      count: 26000,
      mobileCount: 10500,
      desktopAimX: -1.03,
      distance: this.compact ? 5.6 : 4.42,
      portraitHorizon: 0.54,
      revealDuration: 9,
      background: this._background,
      maxDpr: 1,
    });
    this.world = world;
    this.TREE = world.TREE;
    this._worldTL = world.TL;

    // ---- 挂饰层：一张图集 + 一个 Points ----
    this._atlas = buildOrnamentAtlas();
    this._buildOrnamentLayer();

    this._onResize = this._onResize.bind(this);
    this._onDown = this._onDown.bind(this);
    this._onMove = this._onMove.bind(this);
    this._onUp = this._onUp.bind(this);
    this._onClick = this._onClick.bind(this);
    this._onDblClick = this._onDblClick.bind(this);
    this._onVisibility = this._onVisibility.bind(this);
    this._frame = this._frame.bind(this);

    canvas.addEventListener('pointerdown', this._onDown);
    canvas.addEventListener('pointermove', this._onMove);
    canvas.addEventListener('pointerup', this._onUp);
    canvas.addEventListener('pointercancel', this._onUp);
    canvas.addEventListener('click', this._onClick);
    canvas.addEventListener('dblclick', this._onDblClick);
    window.addEventListener('resize', this._onResize);
    document.addEventListener('visibilitychange', this._onVisibility);
    this._buildGreetingLayer();

    if (this.mode === 'lit' && !this.reducedMotion) this.setOrbitEnabled(true);
    if (this.mode === 'lit') this._litAt = performance.now();
    this._renderOnce(performance.now());
    this._startLoop();
  }

  /* ================================================================
   * 公开 API（app.js / QA 依赖）
   * ================================================================ */

  setMode(mode) {
    if (this.reveal) this._finishReveal();
    this.mode = mode === 'lit' ? 'lit' : 'dark';
    if (this.mode === 'lit') {
      this._litAt = performance.now();
      this._flashTreeAt = performance.now();
      if (!this.reducedMotion) this.setOrbitEnabled(true);
    } else {
      this.setOrbitEnabled(false);
      this._hideGreeting();
    }
    this._renderOnce(performance.now());
  }

  setLitInstant() {
    if (this.reveal) {
      const r = this.reveal;
      this.reveal = null;
      this.mode = 'lit';
      this._litAt = performance.now();
      this._flashTreeAt = 0;
      if (!this.reducedMotion) this.setOrbitEnabled(true);
      if (r.resolve) r.resolve();
      this._renderOnce(performance.now());
      return;
    }
    this.setMode('lit');
  }

  setOrbitEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.orbit.enabled === next) return;
    this.orbit.enabled = next;
    if (next) {
      this.orbit.lastInteract = performance.now();
    } else {
      this.orbit.dragging = false;
      this.orbit.yaw = 0;
      this.world.setOrbitYaw(0);
    }
  }

  isOrbitEnabled() {
    return this.orbit.enabled;
  }

  pause() {
    this.orbit.paused = true;
    this._hideGreeting();
    this._running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
  }

  resume() {
    if (!this.orbit.paused) return;
    this.orbit.paused = false;
    this._lastFrame = 0;
    this._startLoop();
  }

  setGrowth(g) {
    this.growth = clamp(g);
  }

  /** 当前背景（只读）：galaxy / fireplace / forest / lake */
  get background() {
    return this._background;
  }

  /**
   * 切换背景，场景层会在 ~1s 内淡入淡出。
   * @param {'galaxy'|'fireplace'|'forest'|'lake'} id
   * @returns {string} 归一化后的背景 id
   */
  setBackground(id) {
    const next = normalizeBackground(id);
    this._background = next;
    if (this.world) this.world.setBackground(next);
    this._renderOnce(performance.now());
    return next;
  }

  /** 挂饰列表（id/slot/shape/color），slot 决定确定性位置 */
  setOrnaments(list) {
    const arr = Array.isArray(list) ? list.slice(0, MAX_ORNAMENTS) : [];
    this.ornaments = arr.map((o, i) => {
      const slot = Number(o && o.slot) || i;
      return {
        id: String((o && o.id) || `o_${slot}`),
        shape: SHAPES.includes(o && o.shape) ? o.shape : 'ball',
        color: COLORS.includes(o && o.color) ? o.color : 'gold',
        slot,
        x: 0,
        y: 0,
        z: 0,
        flashAt: 0,
      };
    });
    this._rebuildOrnamentGeometry();
  }

  addOrnament(ornament, { from = null } = {}) {
    const slot = Number(ornament && ornament.slot) || 0;
    const entry = {
      id: String((ornament && ornament.id) || `o_${slot}`),
      shape: SHAPES.includes(ornament && ornament.shape) ? ornament.shape : 'ball',
      color: COLORS.includes(ornament && ornament.color) ? ornament.color : 'gold',
      slot,
      x: 0,
      y: 0,
      z: 0,
      flashAt: performance.now(),
    };
    this.ornaments.push(entry);
    if (this.ornaments.length > MAX_ORNAMENTS) this.ornaments.shift();
    this._rebuildOrnamentGeometry();
    return new Promise((resolve) => setTimeout(resolve, this.reducedMotion ? 0 : 380));
  }

  removeOrnament(id) {
    this.ornaments = this.ornaments.filter((o) => o.id !== id);
    this._rebuildOrnamentGeometry();
  }

  playReveal({ duration = 9000 } = {}) {
    if (this.mode === 'lit' && !this.reveal) return Promise.resolve();
    if (this.reveal) return this.reveal.promise;

    let resolveReveal = null;
    const promise = new Promise((resolve) => {
      resolveReveal = resolve;
    });

    if (this.reducedMotion) {
      this.mode = 'lit';
      this._litAt = performance.now();
      resolveReveal();
      return promise;
    }

    this.mode = 'dark';
    this.setOrbitEnabled(false);
    const dur = Math.max(2600, duration);
    this.world.setRevealDuration(dur / 1000);
    this.reveal = {
      start: performance.now(),
      duration: dur,
      short: duration < 6000,
      arrived: false,
      resolve: resolveReveal,
      promise,
    };
    return promise;
  }

  flashOrnament(id) {
    const key = String(id || '');
    const hit = this.ornaments.find((o) => o.id === key);
    if (hit) hit.flashAt = performance.now();
    this._flash.set(key, performance.now() + 1700);
    if (!hit) this._flashTreeAt = performance.now();
  }

  /** 挂饰 slot → 屏幕坐标（CSS 像素，相对视口；canvas 全屏） */
  getSlotPoint(slot) {
    if (!this.world) return null;
    const p = this._slotLocal(Number(slot) || 0);
    const q = this.world.project(p.x, p.y, p.z);
    return { x: q.x, y: q.y };
  }

  /** 挂饰 slot 的投影深度（NDC z，越小越靠前），用于名字标签的前后遮挡判断 */
  getSlotDepth(slot) {
    if (!this.world) return 0;
    const p = this._slotLocal(Number(slot) || 0);
    const q = this.world.project(p.x, p.y, p.z);
    return q.z;
  }

  /* ================================================================
   * 点亮后的手写字 "Merry Christmas"（覆盖层，不参与 WebGL 拾取）
   * ================================================================ */

  _buildGreetingLayer() {
    const host = this.canvas.parentElement || document.body;
    const cv = document.createElement('canvas');
    cv.className = 'tree-greeting';
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5;';
    host.appendChild(cv);
    this._greet = {
      canvas: cv,
      ctx: cv.getContext('2d'),
      opacity: 0,
      painted: -1,
      lastDraw: 0,
      dpr: 1,
      w: 0,
      h: 0,
    };
    this._resizeGreeting();
    if (document.fonts && document.fonts.load) {
      document.fonts
        .load('400 64px "Great Vibes"')
        .then(() => {
          if (!this._greet) return;
          this._greet.painted = -1;
          this._paintGreeting(performance.now());
        })
        .catch(() => {});
    }
  }

  _resizeGreeting() {
    const g = this._greet;
    if (!g) return;
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(2, rect.width || window.innerWidth || 390);
    const h = Math.max(2, rect.height || window.innerHeight || 844);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    g.dpr = dpr;
    g.w = w;
    g.h = h;
    g.canvas.width = Math.round(w * dpr);
    g.canvas.height = Math.round(h * dpr);
    g.canvas.style.width = `${w}px`;
    g.canvas.style.height = `${h}px`;
    g.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.painted = -1;
  }

  _updateGreeting(now, dt) {
    const g = this._greet;
    if (!g) return;
    const lit = this.mode === 'lit' && !this.reveal;
    const since = now - (this._litAt || 0);
    const target = lit && !this.orbit.paused && since > 650 ? 1 : 0;
    const speed = this.reducedMotion ? 10 : 1.7;
    g.opacity += (target - g.opacity) * Math.min(1, Math.max(0, dt) * speed);
    if (g.opacity < 0.002) g.opacity = 0;
    if (g.opacity > 0.998) g.opacity = 1;
    if (Math.abs(g.opacity - g.painted) > 0.006) {
      this._paintGreeting(now);
    }
  }

  _hideGreeting() {
    const g = this._greet;
    if (!g) return;
    g.opacity = 0;
    this._paintGreeting(performance.now());
  }

  _paintGreeting(now) {
    const g = this._greet;
    if (!g || !g.ctx) return;
    const { ctx, w: W, h: H } = g;
    g.lastDraw = now || performance.now();
    g.painted = g.opacity;
    ctx.clearRect(0, 0, W, H);
    const a = g.opacity;
    if (a <= 0.004) return;

    const compact = W / H < 0.9;
    let size = compact ? Math.min(W * 0.108, H * 0.052) : Math.min(H * 0.09, W * 0.065);
    const family =
      '"Great Vibes", "Snell Roundhand", "Kaiti SC", "STKaiti", "KaiTi", "Songti SC", cursive';
    const text = 'Merry Christmas';
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `400 ${size}px ${family}`;
    const measured = ctx.measureText(text).width;
    const maxW = compact ? W * 0.88 : W * 0.44;
    if (measured > maxW) {
      size *= maxW / measured;
      ctx.font = `400 ${size}px ${family}`;
    }
    const cx = compact ? W * 0.5 : W * 0.655;
    const cy = compact ? H * 0.598 : H * 0.80;

    ctx.globalAlpha = a;
    ctx.shadowColor = 'rgba(255, 224, 168, 0.9)';
    ctx.shadowBlur = size * 0.5;
    ctx.fillStyle = 'rgba(255, 248, 232, 0.94)';
    ctx.fillText(text, cx, cy);
    ctx.shadowBlur = size * 0.2;
    ctx.fillStyle = '#fffdf6';
    ctx.fillText(text, cx, cy);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = a * 0.6;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fillText(text, cx, cy);
    ctx.restore();
  }

  resize() {
    if (!this.world) return;
    this.world.resize();
    const rect = this.canvas.getBoundingClientRect();
    this.compact = rect.width / Math.max(1, rect.height) < 0.9;
    this._resizeGreeting();
  }

  destroy() {
    this._destroyed = true;
    this._running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
    this.canvas.removeEventListener('pointerdown', this._onDown);
    this.canvas.removeEventListener('pointermove', this._onMove);
    this.canvas.removeEventListener('pointerup', this._onUp);
    this.canvas.removeEventListener('pointercancel', this._onUp);
    this.canvas.removeEventListener('click', this._onClick);
    this.canvas.removeEventListener('dblclick', this._onDblClick);
    window.removeEventListener('resize', this._onResize);
    document.removeEventListener('visibilitychange', this._onVisibility);
    if (this._greet && this._greet.canvas && this._greet.canvas.parentElement) {
      this._greet.canvas.parentElement.removeChild(this._greet.canvas);
    }
    this._greet = null;
    try {
      if (this._ornPoints && this.world) {
        this.world.ornamentGroup.remove(this._ornPoints);
        this._ornPoints.geometry.dispose();
        this._ornPoints.material.dispose();
      }
      if (this._atlas && this._atlas.texture) this._atlas.texture.dispose();
      if (this.world) this.world.dispose();
    } catch (err) {
      /* ignore */
    }
    this.world = null;
  }

  /* ================================================================
   * 内部：挂饰
   * ================================================================ */

  _treeRadiusLocal(h, angle, tier) {
    const shape = this.variant.shape;
    const TIERS = shape.tiers;
    const branches = shape.branches;
    const local = h * TIERS - tier;
    const flare = 0.64 + 0.36 * Math.pow(1 - local, 0.75);
    const tierScale = 1 + 0.055 * Math.sin(tier * 2.4 + 1.3) + 0.025 * Math.sin(tier * 5.1);
    const ripple = 1 + 0.055 * Math.sin(angle * branches + tier * 3.33) + 0.018 * Math.sin(angle * 3 - 0.6);
    return (1 - h) * flare * tierScale * ripple;
  }

  /** 确定性挂位：同一 slot 永远落在同一位置（全树均匀） */
  _slotLocal(slot) {
    const TREE = this.TREE;
    const shape = this.variant.shape;
    const s = Math.max(0, Math.floor(Number(slot) || 0));
    const h = 0.12 + 0.7 * ((((s * 0.6180339887498949 + 0.17) % 1) + 1) % 1);
    const angle = ((((s * 0.7548776662466927 + 0.31) % 1) + 1) % 1) * TAU;
    const tier = Math.min(shape.tiers - 1, Math.floor(h * shape.tiers));
    const local = clamp(h * shape.tiers - tier, 0, 1);
    const rel = this._treeRadiusLocal(h, angle, tier);
    const rad = rel * TREE.R * 0.965 + 0.012;
    const droop = 0.085 * Math.pow(0.985, 3) * (1 - local * 0.6);
    const relSize = clamp(rad / Math.max(0.001, TREE.R * 0.97), 0.32, 1);
    return {
      h,
      angle,
      tier,
      x: Math.cos(angle) * rad,
      y: h * TREE.H - droop - 0.02,
      z: Math.sin(angle) * rad,
      sizeBase: 0.5 + 0.62 * relSize,
    };
  }

  _buildOrnamentLayer() {
    const count = MAX_ORNAMENTS;
    const geo = new THREE.BufferGeometry();
    this._posArr = new Float32Array(count * 3);
    this._sizeArr = new Float32Array(count);
    this._alphaArr = new Float32Array(count);
    this._tileArr = new Float32Array(count);
    geo.setAttribute('position', new THREE.BufferAttribute(this._posArr, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this._sizeArr, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this._alphaArr, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aTile', new THREE.BufferAttribute(this._tileArr, 1).setUsage(THREE.DynamicDrawUsage));
    this._ornGeo = geo;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this._atlas.texture },
        uPixelRatio: this.world.U.pixelRatio,
        uViewScale: this.world.U.viewScale,
      },
      vertexShader: ORNAMENT_VERTEX,
      fragmentShader: ORNAMENT_FRAGMENT,
      transparent: true,
      blending: THREE.NormalBlending,
      depthTest: false,
      depthWrite: false,
    });
    this._ornMat = mat;
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 20;
    this.world.ornamentGroup.add(points);
    this._ornPoints = points;
    this.ornaments = [];
    this._rebuildOrnamentGeometry();
  }

  _rebuildOrnamentGeometry() {
    const geo = this._ornGeo;
    if (!geo) return;
    const arr = this.ornaments;
    const n = Math.min(arr.length, MAX_ORNAMENTS);
    for (let i = 0; i < n; i++) {
      const o = arr[i];
      const p = this._slotLocal(o.slot);
      o.x = p.x;
      o.y = p.y;
      o.z = p.z;
      o.h = p.h;
      o.angle = p.angle;
      o.sizeBase = p.sizeBase;
      const tile = COLORS.indexOf(o.color) * ATLAS_COLS + SHAPES.indexOf(o.shape);
      this._posArr[i * 3] = p.x;
      this._posArr[i * 3 + 1] = p.y;
      this._posArr[i * 3 + 2] = p.z;
      this._tileArr[i] = Math.max(0, tile);
      this._sizeArr[i] = 70;
      this._alphaArr[i] = 1;
    }
    this._ornCount = n;
    for (const name of ['position', 'aSize', 'aAlpha', 'aTile']) {
      const attr = geo.attributes[name];
      if (attr) attr.needsUpdate = true;
    }
    geo.setDrawRange(0, n);
  }

  /** 每帧更新挂饰：朝向、揭幕淡入、闪烁、数量降级 */
  _updateOrnaments(showT, ambT, dark) {
    const geo = this._ornGeo;
    if (!geo) return;
    const n = this._ornCount || 0;
    const tl = this._worldTL();
    const revealFade = dark ? 1 : 0.4 + 0.6 * smooth((showT - tl.burst) / 0.8);
    const rotY = this.world.treeGroup.rotation.y;
    const factor = n <= 8 ? 1.32 : n <= 30 ? 1.16 : n <= 80 ? 1.0 : n <= 280 ? 0.86 : n <= 600 ? 0.74 : 0.64;
    const now = performance.now();
    for (let i = 0; i < n; i++) {
      const o = this.ornaments[i];
      if (!o) continue;
      const facing = Math.sin(o.angle - rotY);
      const dim = 0.45 + 0.55 * smooth((facing + 0.5) / 1.05);
      let alpha = revealFade * dim;
      const breathe = 1 + 0.045 * Math.sin(ambT * 1.4 + (o.slot || 0) * 1.7);
      let size = 70 * factor * (o.sizeBase || 1) * breathe;
      if (o.flashAt) {
        const age = (now - o.flashAt) / 700;
        if (age < 1) {
          const pulse = Math.sin(age * Math.PI);
          size *= 1 + 0.55 * pulse;
          alpha = Math.min(1, alpha + 0.6 * pulse);
        } else {
          o.flashAt = 0;
        }
      }
      this._sizeArr[i] = size;
      this._alphaArr[i] = alpha;
    }
    if (this._flashTreeAt) {
      const age = (now - this._flashTreeAt) / 1400;
      if (age < 1) {
        for (let i = 0; i < n; i++) {
          this._alphaArr[i] = Math.min(1, this._alphaArr[i] + (1 - age) * 0.5);
          this._sizeArr[i] *= 1 + (1 - age) * 0.25;
        }
      } else {
        this._flashTreeAt = 0;
      }
    }
    geo.attributes.aSize.needsUpdate = true;
    geo.attributes.aAlpha.needsUpdate = true;
  }

  _pickOrnament(clientX, clientY) {
    if (!this._ornCount) return null;
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const scale = rect.height / 844;
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < this._ornCount; i++) {
      const o = this.ornaments[i];
      if (!o) continue;
      const q = this.world.project(o.x, o.y, o.z);
      const sx = q.x - rect.left;
      const sy = q.y - rect.top;
      const d = Math.hypot(sx - x, sy - y);
      const reach = Math.max(22 * scale, 36 * scale * (o.sizeBase || 1));
      if (d < reach && d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  /* ================================================================
   * 内部：交互
   * ================================================================ */

  _orbitActive() {
    return this.orbit.enabled && this.mode === 'lit' && !this.reveal && !this.reducedMotion;
  }

  _onDown(e) {
    if (!this._orbitActive()) return;
    this.orbit.dragging = true;
    this.orbit.moved = 0;
    this.orbit.lastX = e.clientX;
    this.orbit.lastY = e.clientY;
    this.orbit.lastInteract = performance.now();
  }

  _onMove(e) {
    if (this._orbitActive() && this.orbit.dragging) {
      const dx = e.clientX - this.orbit.lastX;
      this.orbit.yaw += dx * 0.006;
      this.orbit.moved += Math.abs(dx) + Math.abs(e.clientY - this.orbit.lastY);
      this.orbit.lastX = e.clientX;
      this.orbit.lastY = e.clientY;
      this.orbit.lastInteract = performance.now();
      this.canvas.style.cursor = 'grabbing';
      return;
    }
    if (this.mode !== 'lit' || this.reveal) {
      this.canvas.style.cursor = '';
      return;
    }
    const hit = this._pickOrnament(e.clientX, e.clientY);
    this.canvas.style.cursor = hit ? 'pointer' : this._orbitActive() ? 'grab' : '';
  }

  _onUp() {
    if (!this.orbit.dragging) return;
    this.orbit.dragging = false;
    this.orbit.lastInteract = performance.now();
    if (this.orbit.moved > 8) this._suppressClick = performance.now() + 120;
  }

  _onDblClick() {
    if (this.mode !== 'lit' || this.reveal) return;
    this.orbit.yaw = 0;
    this.orbit.lastInteract = performance.now();
    this.world.setOrbitYaw(0);
  }

  _onClick(e) {
    if (this.mode !== 'lit' || this.reveal) return;
    if (this._suppressClick && performance.now() < this._suppressClick) return;
    const hit = this._pickOrnament(e.clientX, e.clientY);
    if (hit && this.onOrnamentClick) this.onOrnamentClick(hit.id);
  }

  _onResize() {
    clearTimeout(this._resizeTimer);
    this._resizeTimer = setTimeout(() => this.resize(), 160);
  }

  _onVisibility() {
    if (document.hidden) {
      this._running = false;
      if (this._raf) cancelAnimationFrame(this._raf);
      this._raf = null;
    } else if (!this.orbit.paused) {
      this._lastFrame = 0;
      this._startLoop();
    }
  }

  /* ================================================================
   * 内部：主循环
   * ================================================================ */

  _startLoop() {
    if (this._running || this._destroyed) return;
    this._running = true;
    this._raf = requestAnimationFrame(this._frame);
  }

  _showTime(now) {
    if (this.reveal) return Math.min(this.reveal.duration, (now - this.reveal.start) / 1000);
    if (this.mode === 'lit') return this._worldTL().reveal + (now - this._litAt) / 1000;
    return this._worldTL().reveal;
  }

  _frame(now) {
    if (!this._running) return;
    const t = now || performance.now();
    let dt = 0.016;
    if (this._lastFrame) dt = clamp((t - this._lastFrame) / 1000, 0.001, 0.05);
    this._lastFrame = t;
    this._fps = this._fps * 0.9 + (1 / Math.max(0.001, dt)) * 0.1;
    this.stats.fps = Math.round(this._fps);
    this._adaptQuality(dt);

    // 揭幕结束
    if (this.reveal && t - this.reveal.start >= this.reveal.duration) this._finishReveal();

    // 自动慢转
    if (this.mode === 'lit' && this.orbit.enabled && !this.orbit.dragging && !this.orbit.paused && !this.reducedMotion) {
      this.orbit.yaw += dt * 0.12;
    }

    this._ambT += dt;
    this.world.setOrbitYaw(this.orbit.yaw);
    this.world.stepPointer(dt);
    this._renderNow(t);
    this._updateGreeting(t, dt);
    this._raf = requestAnimationFrame(this._frame);
  }

  _renderOnce(now) {
    if (!this.world) return;
    this.world.stepPointer(0);
    this._renderNow(now || performance.now());
  }

  _renderNow(now) {
    if (!this.world) return;
    const showT = this._showTime(now);
    const dark = this.mode === 'dark' && !this.reveal;
    this.world.render(showT, this._ambT, {
      dark,
      onFrame: (st) => this._updateOrnaments(st, this._ambT, dark),
    });
  }

  _finishReveal() {
    const r = this.reveal;
    this.reveal = null;
    this.mode = 'lit';
    this._litAt = performance.now();
    this._flashTreeAt = 0;
    if (!this.reducedMotion) this.setOrbitEnabled(true);
    if (r && r.resolve) r.resolve();
  }

  _adaptQuality(dt) {
    if (this._quality >= 2) return;
    if (dt > 0.042) this._slowFrames++;
    else this._slowFrames = Math.max(0, this._slowFrames - 1);
    if (this._slowFrames > 90) {
      this._slowFrames = 0;
      this._quality++;
      this.world.setQuality(this._quality);
    }
  }

  /* ================================================================
   * 静态预览（分享卡 / 挂饰选择器，仍是 Canvas 2D）
   * ================================================================ */

  static drawPreview(canvas, { shape = 'ball', color = 'gold', size = 120, mode = 'lit' } = {}) {
    const w = canvas.width || size;
    const h = canvas.height || size;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    const p = PALETTES[color] || PALETTES.gold;
    const r = Math.min(w, h) * 0.225;
    const cx = w / 2;
    const cy = h / 2;

    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.min(w, h) * 0.5);
    g.addColorStop(0, rgba(...hexToRgb(p.glow), mode === 'lit' ? 0.42 : 0.26));
    g.addColorStop(0.42, rgba(...hexToRgb(p.glow), 0.1));
    g.addColorStop(1, rgba(...hexToRgb(p.glow), 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.min(w, h) * 0.5, 0, TAU);
    ctx.fill();

    ctx.save();
    ctx.translate(cx, cy);
    paintOrnament(ctx, shape, color, r);
    ctx.restore();
  }
}
