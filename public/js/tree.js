/**
 * 圣诞树场景（零依赖，Canvas 2D）—— 粒子版视觉重做
 *
 * 参考「极光雪山上的粒子圣诞树」：
 *   dark —— 极夜里只剩一棵很暗的树轮廓 + 用户自己挂的彩色挂饰（点亮前隐私规则不变）
 *   reveal —— 一颗大五角星从树底螺旋升到树顶，沿途粒子由暗到亮，到顶爆闪 + 烟花
 *   lit —— 密集白/银蓝/暖金粒子锥形树 + 螺旋灯带 + 树顶星芒 + 极光 + 金尘 + 大雪花
 *           点亮后开启 3D 环绕：自动慢转、拖动旋转、双击回正、点挂饰回调
 *
 * 关键能力（接口与旧版保持一致）：
 *   - 确定性槽位：服务端只发 slot 0..998，这里把挂位按全树均匀分配
 *   - addOrnament：从屏幕坐标飞入并挂好
 *   - playReveal：大星螺旋升顶 + 粒子由暗到亮 + 爆闪 + 烟花（约 8~9s，短版 3s）
 *   - 点亮后点击树上挂饰回调 onOrnamentClick
 *
 * 渲染策略：背景（夜空/雪山/冰湖/极光贴图）与暗态树一次性烘焙到离屏画布；
 * 每帧只做合成 + 粒子投影 + 灯带/雪花/金尘/烟花，移动端目标 ≥30fps。
 */

import {
  TAU,
  clamp,
  smooth,
  smoother,
  lerp,
  frac,
  hexToRgb,
  rgba,
  colorA,
  mulberry32,
  makeCanvas,
  buildGlowSprite,
  Backdrop,
  SnowField,
  Fireworks,
} from './tree-visual.js';

/* ------------------------------------------------------------------ *
 * 挂饰枚举与配色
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

/* ------------------------------------------------------------------ *
 * 8 套主题：由 treeId 稳定派生；极光/夜空/雪山/粒子/金尘一起换色
 * ------------------------------------------------------------------ */

const THEMES = [
  {
    id: 'ice',
    sky: ['#01040c', '#040c1a', '#0a1826'],
    wash: [64, 110, 170],
    moon: [255, 236, 196],
    moonPos: [0.235, 0.28],
    aurora: [
      { top: [94, 255, 148], mid: [20, 188, 118] },
      { top: [84, 255, 198], mid: [22, 162, 176] },
      { top: [150, 104, 255], mid: [62, 50, 164] },
    ],
    ridgeFar: '#0a1626',
    ridgeNear: '#050b14',
    ridgeSnow: [198, 222, 248],
    lakeTop: '#08131f',
    lakeLow: '#02070d',
    lakeGlow: [48, 108, 128],
    needle: ['#ffffff', '#f7faff', '#e9eefb', '#ccd6e8', '#f4f7ff'],
    warm: '#ffd39c',
    starGlow: [255, 244, 214],
    starCore: '#fffdf2',
    ray: [255, 240, 190],
    ribbon: [226, 242, 255],
    dustWarm: [255, 206, 128],
    dustPale: [255, 240, 200],
    snowTint: [228, 240, 255],
    ambientWarm: [255, 226, 178],
    vignette: [2, 6, 14],
  },
  {
    id: 'ember',
    sky: ['#070409', '#140a0c', '#241114'],
    wash: [170, 90, 60],
    moon: [255, 220, 170],
    moonPos: [0.2, 0.3],
    aurora: [
      { top: [255, 176, 96], mid: [196, 72, 108] },
      { top: [255, 212, 142], mid: [138, 58, 88] },
      { top: [255, 122, 92], mid: [104, 38, 58] },
    ],
    ridgeFar: '#1a0f10',
    ridgeNear: '#0d0708',
    ridgeSnow: [244, 204, 184],
    lakeTop: '#170b0b',
    lakeLow: '#070304',
    lakeGlow: [200, 112, 62],
    needle: ['#fffaf2', '#ffeacb', '#ffd0a0', '#f0ac74', '#fff4e2'],
    warm: '#ffe0a8',
    starGlow: [255, 222, 172],
    starCore: '#fff6e6',
    ray: [255, 210, 150],
    ribbon: [255, 232, 208],
    dustWarm: [255, 196, 110],
    dustPale: [255, 236, 190],
    snowTint: [255, 232, 210],
    ambientWarm: [255, 210, 168],
    vignette: [10, 4, 6],
  },
  {
    id: 'rose',
    sky: ['#07040b', '#120a16', '#1f1226'],
    wash: [160, 90, 140],
    moon: [255, 225, 235],
    moonPos: [0.26, 0.26],
    aurora: [
      { top: [255, 156, 212], mid: [178, 68, 148] },
      { top: [202, 162, 255], mid: [108, 70, 178] },
      { top: [124, 255, 220], mid: [48, 158, 148] },
    ],
    ridgeFar: '#170e1c',
    ridgeNear: '#0a0510',
    ridgeSnow: [242, 212, 236],
    lakeTop: '#150b18',
    lakeLow: '#06030a',
    lakeGlow: [150, 80, 140],
    needle: ['#fffaff', '#ffeaf3', '#f9d0e0', '#e4aac2', '#fff4f8'],
    warm: '#ffd8c0',
    starGlow: [255, 220, 238],
    starCore: '#fff7fa',
    ray: [255, 205, 230],
    ribbon: [255, 235, 245],
    dustWarm: [255, 196, 170],
    dustPale: [255, 232, 236],
    snowTint: [250, 228, 244],
    ambientWarm: [255, 214, 226],
    vignette: [10, 4, 12],
  },
  {
    id: 'mint',
    sky: ['#020806', '#04120e', '#071a16'],
    wash: [60, 140, 110],
    moon: [235, 255, 240],
    moonPos: [0.22, 0.32],
    aurora: [
      { top: [124, 255, 186], mid: [22, 164, 116] },
      { top: [92, 232, 255], mid: [24, 122, 172] },
      { top: [180, 255, 202], mid: [54, 150, 108] },
    ],
    ridgeFar: '#0a1a16',
    ridgeNear: '#04100c',
    ridgeSnow: [202, 236, 222],
    lakeTop: '#07140f',
    lakeLow: '#020806',
    lakeGlow: [40, 150, 120],
    needle: ['#ffffff', '#f5fff9', '#e0f2e8', '#c2ddcf', '#fbfffd'],
    warm: '#ffe7b0',
    starGlow: [214, 255, 232],
    starCore: '#f7fff9',
    ray: [200, 255, 226],
    ribbon: [224, 255, 244],
    dustWarm: [255, 214, 150],
    dustPale: [250, 244, 200],
    snowTint: [224, 255, 240],
    ambientWarm: [255, 232, 184],
    vignette: [2, 8, 6],
  },
  {
    id: 'violet',
    sky: ['#04030a', '#0a0716', '#120d26'],
    wash: [110, 90, 180],
    moon: [240, 230, 255],
    moonPos: [0.25, 0.27],
    aurora: [
      { top: [182, 142, 255], mid: [88, 58, 180] },
      { top: [120, 255, 200], mid: [38, 152, 122] },
      { top: [222, 162, 255], mid: [108, 68, 172] },
    ],
    ridgeFar: '#140f22',
    ridgeNear: '#08050f',
    ridgeSnow: [222, 212, 252],
    lakeTop: '#0e0a1c',
    lakeLow: '#04030a',
    lakeGlow: [110, 80, 180],
    needle: ['#fdfaff', '#f2eaff', '#ddc9fa', '#c0a6e8', '#f9f4ff'],
    warm: '#ffd9a8',
    starGlow: [230, 212, 255],
    starCore: '#fdf8ff',
    ray: [225, 205, 255],
    ribbon: [236, 228, 255],
    dustWarm: [255, 206, 150],
    dustPale: [255, 238, 210],
    snowTint: [238, 230, 255],
    ambientWarm: [255, 224, 190],
    vignette: [6, 4, 12],
  },
  {
    id: 'ocean',
    sky: ['#01060b', '#03101b', '#062033'],
    wash: [50, 140, 170],
    moon: [230, 250, 255],
    moonPos: [0.23, 0.3],
    aurora: [
      { top: [96, 255, 214], mid: [18, 152, 158] },
      { top: [82, 192, 255], mid: [18, 92, 172] },
      { top: [156, 255, 232], mid: [34, 150, 140] },
    ],
    ridgeFar: '#08161f',
    ridgeNear: '#030c12',
    ridgeSnow: [192, 226, 246],
    lakeTop: '#061420',
    lakeLow: '#01060b',
    lakeGlow: [30, 160, 180],
    needle: ['#ffffff', '#f2fbff', '#d8ecf6', '#b6d2e2', '#f8fdff'],
    warm: '#ffe4b0',
    starGlow: [210, 245, 255],
    starCore: '#f8ffff',
    ray: [200, 240, 255],
    ribbon: [220, 248, 255],
    dustWarm: [255, 210, 140],
    dustPale: [255, 240, 205],
    snowTint: [222, 246, 255],
    ambientWarm: [255, 232, 186],
    vignette: [2, 6, 12],
  },
  {
    id: 'copper',
    sky: ['#0b0607', '#170c0d', '#28151a'],
    wash: [180, 110, 80],
    moon: [255, 224, 180],
    moonPos: [0.21, 0.3],
    aurora: [
      { top: [255, 172, 112], mid: [188, 82, 70] },
      { top: [124, 255, 210], mid: [38, 150, 140] },
      { top: [202, 132, 255], mid: [88, 50, 140] },
    ],
    ridgeFar: '#1c1012',
    ridgeNear: '#0d0607',
    ridgeSnow: [250, 216, 196],
    lakeTop: '#190c0d',
    lakeLow: '#070304',
    lakeGlow: [180, 110, 70],
    needle: ['#fffaf4', '#ffe9d6', '#ffcfad', '#e8a482', '#fff3e8'],
    warm: '#ffdca8',
    starGlow: [255, 222, 190],
    starCore: '#fff7ee',
    ray: [255, 215, 180],
    ribbon: [255, 238, 224],
    dustWarm: [255, 200, 120],
    dustPale: [255, 238, 196],
    snowTint: [255, 235, 220],
    ambientWarm: [255, 222, 180],
    vignette: [10, 4, 5],
  },
  {
    id: 'frost',
    sky: ['#05070b', '#0a0e16', '#121a26'],
    wash: [130, 165, 205],
    moon: [240, 250, 255],
    moonPos: [0.24, 0.25],
    aurora: [
      { top: [214, 255, 255], mid: [82, 150, 210] },
      { top: [132, 255, 194], mid: [40, 160, 132] },
      { top: [192, 172, 255], mid: [90, 70, 170] },
    ],
    ridgeFar: '#0e1824',
    ridgeNear: '#060c14',
    ridgeSnow: [216, 236, 250],
    lakeTop: '#0a141f',
    lakeLow: '#02060b',
    lakeGlow: [74, 130, 160],
    needle: ['#ffffff', '#f7faff', '#e6edf9', '#c8d3e6', '#fbfdff'],
    warm: '#ffdcae',
    starGlow: [228, 244, 255],
    starCore: '#ffffff',
    ray: [220, 240, 255],
    ribbon: [232, 246, 255],
    dustWarm: [255, 212, 150],
    dustPale: [255, 242, 214],
    snowTint: [236, 246, 255],
    ambientWarm: [255, 234, 194],
    vignette: [3, 6, 12],
  },
];

/* ------------------------------------------------------------------ *
 * 每棵树不一样的「主题 + 形态」
 * ------------------------------------------------------------------ */

/**
 * @param {string} seedStr
 * @returns {{seedId:string, theme:object, shape:object}}
 */
function makeVariant(seedStr) {
  const h = hashSeedSafe(seedStr);
  const rng = mulberry32((h ^ 0x9e3779b9) >>> 0);
  const theme = THEMES[Math.floor(rng() * THEMES.length) % THEMES.length];
  return {
    seedId: String(seedStr || 'xmas'),
    theme,
    shape: {
      seed: h,
      // 对外契约字段：层数 / 半径（QA 断言同一棵树刷新一致）
      tiers: 24 + Math.floor(rng() * 9),
      radius: 168 + Math.floor(rng() * 22),
      // 视觉参数（都从同一 rng 稳定派生）
      height: 0.94 + rng() * 0.14,
      width: 0.92 + rng() * 0.16,
      arms: 7 + Math.floor(rng() * 4),
      twist: 1.9 + rng() * 0.8,
      turns: 5.4 + rng() * 2.4,
      starSize: 0.86 + rng() * 0.3,
      lean: (rng() - 0.5) * 0.06,
    },
  };
}

function hashSeedSafe(input) {
  const str = String(input == null ? 'xmas' : input);
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ------------------------------------------------------------------ *
 * 挂饰绘制（分享卡 / 挂饰图标也复用这里）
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
 * 场景
 * ------------------------------------------------------------------ */

export class TreeScene {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{
   *   mode?: 'dark'|'lit',
   *   growth?: number,
   *   seed?: string,
   *   onOrnamentClick?: (id: string) => void,
   *   reducedMotion?: boolean
   * }} opts
   */
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mode = opts.mode === 'lit' ? 'lit' : 'dark';
    this.growth = clamp(opts.growth ?? 0.4);
    this.onOrnamentClick = typeof opts.onOrnamentClick === 'function' ? opts.onOrnamentClick : null;
    this.reducedMotion = Boolean(
      opts.reducedMotion ??
        (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    );

    this.variant = makeVariant(opts.seed || '20261224');
    this.theme = this.variant.theme;
    this._Rw = 0.255 * this.variant.shape.width;
    this._destroyed = false;
    this.ornaments = [];
    this.flying = [];
    this.flashes = new Map();
    this.pulseAt = 0;
    this.reveal = null;
    this._flashFx = null;
    this._trail = [];

    // 点亮后的 3D 环绕（字段名与旧版保持一致，QA 依赖）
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

    this.fx = new Fireworks();
    this.snow = new SnowField(this.theme, this.variant.shape.seed);
    this.backdrop = new Backdrop(this.theme, this.variant.shape.seed);

    // 粒子调色板
    this._colors = this.theme.needle.map((hex) => hexToRgb(hex));
    this._colors.push(hexToRgb(this.theme.warm));
    this._alphaLevels = [0.24, 0.44, 0.68, 0.92];

    this._glowWhite = buildGlowSprite([255, 255, 255], 96);
    this._glowWarm = buildGlowSprite(this.theme.starGlow, 96);
    this._bokeh = [];

    this.W = 0;
    this.H = 0;
    this.dpr = 1;
    this.Ht = 300;
    this.X = 0;
    this.baseY = 400;
    this.crownY = 100;
    this.starY = 80;
    this.horizon = 300;
    this._yawCos = 1;
    this._yawSin = 0;
    this._layout = null;
    this._suppressClick = 0;
    this._builtCompact = null;
    this._pxScale = 1;
    this._spark = null;
    this._sparkCtx = null;
    this._sparkScale = 0.85;
    this.stats = { fps: 60 };

    this._frame = this._frame.bind(this);
    this._onResize = this._onResize.bind(this);
    this._onVisibility = this._onVisibility.bind(this);
    this._onClick = this._onClick.bind(this);
    this._onMove = this._onMove.bind(this);
    this._onDown = this._onDown.bind(this);
    this._onUp = this._onUp.bind(this);
    this._onDblClick = this._onDblClick.bind(this);
    this._onWheel = this._onWheel.bind(this);

    this._buildSprites();
    this._buildRibbon();
    this._buildBokeh();
    this.resize();

    this._running = false;
    this._lastFrame = 0;
    this._fps = 60;
    if (this.mode === 'lit' && !this.reducedMotion) this.setOrbitEnabled(true);

    window.addEventListener('resize', this._onResize);
    document.addEventListener('visibilitychange', this._onVisibility);
    canvas.addEventListener('click', this._onClick);
    canvas.addEventListener('pointermove', this._onMove);
    canvas.addEventListener('pointerdown', this._onDown);
    canvas.addEventListener('pointerup', this._onUp);
    canvas.addEventListener('pointercancel', this._onUp);
    canvas.addEventListener('dblclick', this._onDblClick);
    canvas.addEventListener('wheel', this._onWheel, { passive: true });

    this._startLoop();
  }

  /* ================================================================
   * 公开 API（app.js / QA 依赖，签名保持不变）
   * ================================================================ */

  setMode(mode) {
    if (this.reveal) this._finishReveal();
    this.mode = mode === 'lit' ? 'lit' : 'dark';
    if (this.mode === 'lit') {
      this._celebrate(260);
      if (!this.reducedMotion) this.setOrbitEnabled(true);
    } else {
      this.setOrbitEnabled(false);
    }
  }

  setLitInstant() {
    this.setMode('lit');
  }

  /** 开启/关闭点亮后的 3D 环绕展示 */
  setOrbitEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.orbit.enabled === next) return;
    this.orbit.enabled = next;
    if (next) {
      this.orbit.lastInteract = performance.now();
      this.orbit.yaw = this.orbit.yaw || 0;
    } else {
      this.orbit.dragging = false;
      this.orbit.yaw = 0;
    }
  }

  isOrbitEnabled() {
    return this.orbit.enabled;
  }

  /** 暂时停掉渲染（例如打开祝福墙时），恢复后继续 */
  pause() {
    this.orbit.paused = true;
    this._running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
  }

  resume() {
    if (!this.orbit.paused) return;
    this.orbit.paused = false;
    this._startLoop();
  }

  setGrowth(g) {
    this.growth = clamp(g);
  }

  setOrnaments(list) {
    const now = performance.now();
    const total = Array.isArray(list) ? list.length : 0;
    this._sizeFactor = this._sizeFactorFor(total);
    this.ornaments = (Array.isArray(list) ? list : []).map((o, i) => {
      const entry = this._makeOrnament(o);
      entry.born = now + Math.min(i, 90) * 16;
      return entry;
    });
  }

  addOrnament(ornament, { from = null } = {}) {
    const entry = this._makeOrnament(ornament);
    entry.born = performance.now();

    return new Promise((resolve) => {
      // 场景被暂停（例如祝福墙还开着）时直接挂上，避免 Promise 一直不 resolve
      if (!from || this.reducedMotion || this.orbit.paused) {
        this.ornaments.push(entry);
        this._flash(entry.id);
        resolve();
        return;
      }
      const job = {
        entry,
        from: { x: from.x, y: from.y },
        start: performance.now(),
        duration: 880,
        resolve,
        done: false,
      };
      this.flying.push(job);
      // 兜底：即使渲染循环被暂停/不可见，也要在合理时间内挂好
      setTimeout(() => {
        if (job.done) return;
        job.done = true;
        const idx = this.flying.indexOf(job);
        if (idx >= 0) this.flying.splice(idx, 1);
        this.ornaments.push(entry);
        this._flash(entry.id);
        try {
          resolve();
        } catch (err) {
          /* ignore */
        }
      }, 1500);
    });
  }

  removeOrnament(id) {
    this.ornaments = this.ornaments.filter((o) => o.id !== id);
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
      this._celebrate(120);
      resolveReveal();
      return promise;
    }

    this.mode = 'dark';
    this.setOrbitEnabled(false);
    this.fx = new Fireworks();
    this._flashFx = null;
    this._trail = [];

    const dur = Math.max(2600, duration);
    const short = duration < 6000;
    const ascEnd = short ? 0.66 : 0.62;

    const schedule = [
      { p: ascEnd + 0.012, power: 1.5, count: short ? 90 : 130, atTop: true },
      { p: ascEnd + (short ? 0.07 : 0.05), x: this.X - this.W * 0.26, y: this.H * (short ? 0.3 : 0.24), power: 1, count: short ? 44 : 66 },
      { p: ascEnd + (short ? 0.13 : 0.1), x: this.X + this.W * 0.24, y: this.H * (short ? 0.22 : 0.17), power: 0.9, count: short ? 40 : 58 },
      { p: Math.min(0.99, ascEnd + (short ? 0.2 : 0.18)), x: this.X - this.W * 0.12, y: this.H * (short ? 0.42 : 0.36), power: 0.75, count: short ? 32 : 44 },
      { p: Math.min(0.995, ascEnd + (short ? 0.28 : 0.27)), x: this.X + this.W * 0.34, y: this.H * (short ? 0.36 : 0.3), power: 0.8, count: short ? 30 : 42 },
    ];

    this.reveal = {
      start: performance.now(),
      duration: dur,
      short,
      ascEnd,
      arrived: false,
      fired: 0,
      resolve: resolveReveal,
      promise,
      schedule: schedule.map((s) => ({ ...s, ms: s.p * dur })),
    };
    return promise;
  }

  flashOrnament(id) {
    this._flash(id);
  }

  getSlotPoint(slot) {
    const s = this._slotFor(slot);
    if (!s) return null;
    const p = this._project(s.x, s.y, s.z);
    return { x: p.sx, y: p.sy };
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const W = rect.width || window.innerWidth;
    const H = rect.height || window.innerHeight;
    if (W < 2 || H < 2) return;
    if (Math.abs(W - this.W) < 2 && Math.abs(H - this.H) < 2 && this.backdrop.bg) return;

    this.W = W;
    this.H = H;
    const compactHint = W / H < 0.85;
    // 手机竖屏像素密度略降：视觉几乎无差，填充率省 20%，保证 ≥30fps
    const dprCap = compactHint ? 1.8 : W >= 1200 ? 1.5 : 2;
    this.dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    this.canvas.width = Math.round(W * this.dpr);
    this.canvas.height = Math.round(H * this.dpr);

    const compact = compactHint;
    this.compact = compact;
    // 手机：树脚收在 hero eyebrow（≈540 CSS）上方，树脚 y≈502
    this.Ht = compact ? Math.min(H * 0.445, W * 1.0) : Math.min(H * 0.75, W * 0.47);
    this.baseY = compact ? H * 0.595 : H * 0.88;
    this.X = compact ? W * 0.5 : W * 0.66;
    this.crownY = this.baseY - this.Ht;
    this.starY = this.crownY - this.Ht * 0.055;
    this.horizon = compact ? H * 0.43 : H * 0.44;
    this._pxScale = compact ? this.Ht / 380 : Math.min(1.05, this.Ht / 380);
    this._yawCos = 1;
    this._yawSin = 0;
    this._ensureSparkLayer(W, H);

    if (this._builtCompact !== compact) {
      this._buildTree(compact);
      this._buildDust(compact);
      this._initBuckets();
      this._builtCompact = compact;
    }

    this.backdrop.build(W, H, this.dpr, { compact, horizon: this.horizon });
    this._buildDarkPlate();
    this._buildGlowPlate();
    this._buildGlitter(compact);
    this.snow.resize(W, H, this.dpr, {
      compact,
      cx: this.X,
      cy: this.baseY - this.Ht * 0.5,
      rx: this.Ht * 0.95,
      ry: this.Ht * 0.5,
      countScale: compact ? 1 : 1.2,
    });
    this._layout = null;
  }

  /** 粒子/金尘统一画到半分辨率「柔光层」，再整体叠回主画布：
   *  小方块的硬边会被平滑成柔和亮点，同时省填充率。 */
  _ensureSparkLayer(W, H) {
    const s = this._sparkScale;
    // 只覆盖树 + 金尘所在的横向条带，合成时少填 40% 像素
    const top = Math.max(0, Math.floor(this.starY - this.Ht * 0.1));
    const bottom = Math.min(H, Math.ceil(this.baseY + this.Ht * 0.16));
    const h = Math.max(4, bottom - top);
    this._sparkRect = { top, left: 0, w: W, h };
    const lw = Math.max(2, Math.ceil(W * s));
    const lh = Math.max(2, Math.ceil(h * s));
    if (!this._spark || this._spark.width !== lw || this._spark.height !== lh) {
      this._spark = makeCanvas(lw, lh);
      this._sparkCtx = this._spark.getContext('2d');
    }
  }

  destroy() {
    this._destroyed = true;
    this._running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    window.removeEventListener('resize', this._onResize);
    document.removeEventListener('visibilitychange', this._onVisibility);
    this.canvas.removeEventListener('click', this._onClick);
    this.canvas.removeEventListener('pointermove', this._onMove);
    this.canvas.removeEventListener('pointerdown', this._onDown);
    this.canvas.removeEventListener('pointerup', this._onUp);
    this.canvas.removeEventListener('pointercancel', this._onUp);
    this.canvas.removeEventListener('dblclick', this._onDblClick);
    this.canvas.removeEventListener('wheel', this._onWheel);
  }

  /* ================================================================
   * 静态预览（分享卡 / 挂饰选择器）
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

  /* ================================================================
   * 内部：几何
   * ================================================================ */

  _radAtT(t) {
    const tt = clamp(t) * 0.997;
    return this._Rw * Math.pow(1 - tt, 0.92);
  }

  /** 粒子锥形树（密集白/银蓝粒子 + 螺旋枝臂 + 树顶末端亮点 + 内部暖核） */
  _buildTree(compact) {
    const shape = this.variant.shape;
    const rng = mulberry32((shape.seed ^ 0x51ed270b) >>> 0);
    this._Rw = 0.255 * shape.width;
    const R = this._Rw;
    const surfaceN = compact ? 4400 : 11800;
    const parts = [];

    const pick = () => {
      const q = rng();
      if (q < 0.29) return 0;
      if (q < 0.53) return 1;
      if (q < 0.71) return 2;
      if (q < 0.78) return 3;
      if (q < 0.84) return 4;
      return 5;
    };

    for (let i = 0; i < surfaceN; i++) {
      const t = Math.pow(rng(), 1.02);
      const hgt = t * shape.height;
      const radMax = R * Math.pow(1 - t * 0.997, 0.92);
      let ang;
      if (rng() < 0.56) {
        const arm = Math.floor(rng() * shape.arms);
        ang = (arm / shape.arms) * TAU + t * shape.twist * TAU + (rng() - 0.5) * 0.6;
      } else {
        ang = rng() * TAU;
      }
      const rr = radMax * (0.66 + rng() * 0.36);
      parts.push({
        x: Math.cos(ang) * rr,
        y: Math.max(0, hgt - rr * 0.05) * 1,
        z: Math.sin(ang) * rr,
        c: pick(),
        b: 0.52 + rng() * 0.48,
        s: 0.65 + Math.pow(rng(), 1.7) * 1.6,
        tw: 0.5 + rng() * 2.4,
        ph: rng() * TAU,
        g: rng() < 0.02 ? 1 : 0,
        sp: rng() < 0.02 ? 1 : 0,
      });
    }

    // 枝条末端亮点（分层）
    const tiers = shape.tiers;
    for (let k = 0; k < tiers; k++) {
      const t = 1 - (k + 0.6) / tiers;
      const hgt = t * shape.height;
      const radMax = R * Math.pow(1 - t * 0.997, 0.92);
      for (let a = 0; a < shape.arms; a++) {
        const ang = (a / shape.arms) * TAU + t * shape.twist * TAU + (k % 2 ? 0.24 : -0.2);
        const rr = radMax * (0.95 + rng() * 0.07);
        parts.push({
          x: Math.cos(ang) * rr,
          y: Math.max(0, hgt - rr * 0.05),
          z: Math.sin(ang) * rr,
          c: rng() < 0.44 ? 5 : rng() < 0.58 ? 4 : 0,
          b: 0.82 + rng() * 0.18,
          s: 1.0 + rng() * 0.8,
          tw: 0.8 + rng() * 1.8,
          ph: rng() * TAU,
          g: rng() < 0.1 ? 1 : 0,
          sp: rng() < 0.12 ? 1 : 0,
        });
      }
    }

    // 内部暖光核
    const coreN = compact ? 420 : 980;
    for (let i = 0; i < coreN; i++) {
      const t = Math.pow(rng(), 1.25);
      const hgt = t * shape.height;
      const radMax = R * Math.pow(1 - t * 0.997, 0.92);
      const rr = radMax * rng() * 0.42;
      const ang = rng() * TAU;
      parts.push({
        x: Math.cos(ang) * rr,
        y: hgt,
        z: Math.sin(ang) * rr,
        c: rng() < 0.62 ? 5 : 4,
        b: 0.18 + rng() * 0.34,
        s: 0.75 + rng() * 1.2,
        tw: 0.35 + rng() * 1.2,
        ph: rng() * TAU,
        g: rng() < 0.015 ? 1 : 0,
        sp: 0,
      });
    }

    this.particles = parts;
    this._glows = [];
    this._sparks = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.g) this._glows.push(i);
      if (p.sp) this._sparks.push(i);
    }
  }

  /** 地面金色星尘：几圈同心环 + 随机散布 */
  _buildDust(compact) {
    const rng = mulberry32((this.variant.shape.seed ^ 0x9f37c1) >>> 0);
    const list = [];
    const ringN = compact ? 6 : 7;
    for (let k = 0; k < ringN; k++) {
      const r = 0.14 + k * 0.072 + rng() * 0.012;
      const n = Math.round((compact ? 68 : 96) * (1 - k * 0.05));
      for (let i = 0; i < n; i++) {
        const a = rng() * TAU;
        const rr = r * (0.97 + rng() * 0.07);
        list.push({
          a,
          r: rr,
          ph: rng() * TAU,
          tw: 0.6 + rng() * 2.8,
          b: 0.28 + rng() * 0.52,
          s: 0.5 + Math.pow(rng(), 1.8) * 1.1,
          warm: rng() < 0.78 ? 1 : 0,
        });
      }
    }
    const extra = compact ? 230 : 330;
    for (let i = 0; i < extra; i++) {
      const r = 0.1 + Math.pow(rng(), 0.7) * 0.5;
      const a = rng() * TAU;
      list.push({
        a,
        r,
        ph: rng() * TAU,
        tw: 0.5 + rng() * 2.6,
        b: 0.18 + rng() * 0.5,
        s: 0.45 + Math.pow(rng(), 1.9) * 0.95,
        warm: rng() < 0.72 ? 1 : 0,
      });
    }
    this.dust = list;
  }

  /** 螺旋灯带：从树顶绕到树底，再在冰面上散成几圈大光环 */
  _buildRibbon() {
    const shape = this.variant.shape;
    const rng = mulberry32((shape.seed ^ 0x33cf5b) >>> 0);
    const pts = [];
    const N = 300;
    const turns = shape.turns;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      let y;
      let r;
      let a;
      if (u < 0.84) {
        const v = u / 0.84;
        const t = 1 - v;
        y = t * shape.height + 0.015;
        a = v * turns * TAU + 0.6;
        r = this._radAtT(t) * 1.05 + 0.004;
      } else {
        const v = (u - 0.84) / 0.16;
        const e = smoother(v);
        y = 0.015 - e * 0.014;
        a = 0.84 * turns * TAU + 0.6 + e * 2.7 * TAU;
        r = this._radAtT(0) * 1.05 + e * 0.065;
      }
      pts.push({
        x: Math.cos(a) * r,
        y: Math.max(0, y),
        z: Math.sin(a) * r,
        u,
      });
    }
    this.ribbonPts = pts;
    this._ribbonAlpha = new Float32Array(pts.length);
    this._ribbonSX = new Float32Array(pts.length);
    this._ribbonSY = new Float32Array(pts.length);
    this._ribbonPersp = new Float32Array(pts.length);
    void rng;
  }

  _buildBokeh() {
    const rng = mulberry32((this.variant.shape.seed ^ 0x7b02) >>> 0);
    this._bokeh = Array.from({ length: 13 }, () => ({
      x: rng(),
      y: rng(),
      r: 22 + rng() * 62,
      ph: rng() * TAU,
      spd: 0.05 + rng() * 0.16,
      a: 0.03 + rng() * 0.055,
      warm: rng() < 0.4,
    }));
  }

  /** 树的整体柔光 / 地面暖光：一次性烘焙到半分辨率，每帧只画树附近一块 */
  _buildGlowPlate() {
    const s = 0.5;
    const W = this.W;
    const H = this.H;
    const { X, baseY, Ht } = this;
    const padX = Ht * 0.85;
    const left = Math.max(0, Math.floor(X - padX));
    const right = Math.min(W, Math.ceil(X + padX));
    const top = Math.max(0, Math.floor(this.starY - Ht * 0.42));
    const bottom = Math.min(H, Math.ceil(baseY + Ht * 0.8));
    const w = Math.max(4, right - left);
    const h = Math.max(4, bottom - top);
    const cv = makeCanvas(Math.ceil(w * s), Math.ceil(h * s));
    const c = cv.getContext('2d');
    c.scale(s, s);
    c.translate(-left, -top);
    c.globalCompositeOperation = 'lighter';

    const th = this.theme;

    const glow = (cx, cy, r, rgb, alpha, stops) => {
      const g = c.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, colorA(rgb, alpha));
      g.addColorStop(0.35, colorA(rgb, alpha * (stops ? stops[0] : 0.5)));
      g.addColorStop(0.7, colorA(rgb, alpha * (stops ? stops[1] : 0.16)));
      g.addColorStop(1, colorA(rgb, 0));
      c.fillStyle = g;
      c.fillRect(cx - r, cy - r, r * 2, r * 2);
    };

    glow(X, baseY - Ht * 0.44, Ht * 0.72, th.starGlow, 0.11);
    glow(X, this.starY, Ht * 0.3, th.starGlow, 0.14, [0.45, 0.12]);
    glow(X, baseY - Ht * 0.24, Ht * 0.32, th.ridgeSnow, 0.07);
    glow(X, baseY + Ht * 0.02, Ht * 0.7, th.dustWarm, 0.12);

    this.glowPlate = cv;
    this.glowRect = { left, top, w, h };
  }

  /** 屏幕空间的金色星尘：铺满树底和下半屏，补足前景的颗粒感 */
  _buildGlitter(compact) {
    const rng = mulberry32((this.variant.shape.seed ^ 0x2a17f3) >>> 0);
    const { X, baseY, Ht, W, H } = this;
    const list = [];

    const nearN = compact ? 280 : 400;
    for (let i = 0; i < nearN; i++) {
      const ang = rng() * TAU;
      const rad = Math.pow(rng(), 0.55) * W * 0.5;
      const x = X + Math.cos(ang) * rad;
      const y = baseY + Math.abs(Math.sin(ang)) * rad * 0.13 - 14 + (rng() - 0.5) * 20;
      list.push({
        x,
        y,
        r: 0.55 + rng() * 1.15,
        a: 0.22 + rng() * 0.48,
        ph: rng() * TAU,
        tw: 0.7 + rng() * 2.4,
        warm: rng() < 0.72 ? 1 : 0,
      });
    }

    const farN = compact ? 210 : 320;
    for (let i = 0; i < farN; i++) {
      const fy = lerp(baseY + 6, H * 0.98, Math.pow(rng(), 1.2));
      // hero 文案区域更淡，避免抢字
      const fade = fy > H * 0.63 ? 0.4 : 1;
      list.push({
        x: rng() * W,
        y: fy,
        r: 0.45 + rng() * 0.9,
        a: (0.09 + rng() * 0.3) * fade,
        ph: rng() * TAU,
        tw: 0.6 + rng() * 2.2,
        warm: rng() < 0.5 ? 1 : 0,
      });
    }

    // 湖面那层青绿色的极光碎光
    const coolN = compact ? 110 : 160;
    for (let i = 0; i < coolN; i++) {
      list.push({
        x: rng() * W,
        y: this.horizon + 8 + rng() * (H - this.horizon) * 0.55,
        r: 0.5 + rng() * 1.1,
        a: 0.12 + rng() * 0.34,
        ph: rng() * TAU,
        tw: 0.5 + rng() * 2.2,
        warm: 0,
        cool: 1,
      });
    }

    // 几颗虚化的大金点
    for (let i = 0; i < 8; i++) {
      list.push({
        x: X + (rng() - 0.5) * W * 0.9,
        y: baseY - 20 + rng() * Ht * 0.3,
        r: 5 + rng() * 14,
        a: 0.04 + rng() * 0.1,
        ph: rng() * TAU,
        tw: 0.5 + rng() * 1.2,
        warm: true,
        big: 1,
      });
    }

    this.glitter = list;
    this._glitterBuckets = [];
    for (let i = 0; i < 3 * 3; i++) {
      this._glitterBuckets.push({ n: 0, data: new Float32Array(list.length * 3) });
    }
  }

  _initBuckets() {
    const n = this.particles.length + 8;
    this._buckets = [];
    for (let i = 0; i < 6 * 4; i++) {
      this._buckets.push({ n: 0, data: new Float32Array(n * 3) });
    }
    const dustN = this.dust.length + 8;
    this._dustBuckets = [];
    for (let i = 0; i < 2 * 3; i++) {
      this._dustBuckets.push({ n: 0, data: new Float32Array(dustN * 3) });
    }
  }

  _buildSprites() {
    this.sprites = {};
    for (const color of COLORS) {
      const p = PALETTES[color];
      for (const shape of SHAPES) {
        const cv = makeCanvas(128, 128);
        const c = cv.getContext('2d');
        c.scale(2, 2);
        c.translate(32, 32);
        const g = c.createRadialGradient(0, 0, 0, 0, 0, 30);
        g.addColorStop(0, rgba(...hexToRgb(p.glow), 0.42));
        g.addColorStop(0.3, rgba(...hexToRgb(p.glow), 0.15));
        g.addColorStop(1, rgba(...hexToRgb(p.glow), 0));
        c.fillStyle = g;
        c.beginPath();
        c.arc(0, 0, 30, 0, TAU);
        c.fill();
        paintOrnament(c, shape, color, 10);
        this.sprites[`${color}:${shape}`] = cv;
      }
    }
  }

  /** 暗态：很暗的树轮廓 + 稀疏冷光，一次性烘焙 */
  _buildDarkPlate() {
    const { W, dpr, Ht, X, baseY } = this;
    const shape = this.variant.shape;
    const R = this._Rw * Ht;
    const padX = R * 1.7 + 48;
    const top = this.starY - Ht * 0.1;
    const bottom = baseY + Ht * 0.06;
    const left = X - padX;
    const right = X + padX;
    const w = Math.max(4, right - left);
    const h = Math.max(4, bottom - top);
    const cv = makeCanvas(w * dpr, h * dpr);
    const c = cv.getContext('2d');
    c.scale(dpr, dpr);
    c.translate(-left, -top);

    const proj = (x, y, z) => {
      const persp = 1 + z * 0.6;
      return {
        sx: X + x * Ht * persp,
        sy: baseY - y * Ht * persp + z * Ht * 0.16,
        persp,
      };
    };

    // 锥形剪影（带分层锯齿轮廓）
    const tiers = shape.tiers;
    const steps = 96;
    const edge = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const rr = this._radAtT(t) * Ht * (1 + 0.05 * Math.sin(t * tiers * Math.PI * 2));
      const yy = baseY - t * shape.height * Ht;
      edge.push({ rr, y: yy });
    }
    c.beginPath();
    c.moveTo(X - edge[0].rr * 1.02, baseY + 3);
    for (const e of edge) c.lineTo(X - e.rr, e.y);
    for (let i = edge.length - 1; i >= 0; i--) {
      const e = edge[i];
      c.lineTo(X + e.rr, e.y);
    }
    c.closePath();
    const g = c.createLinearGradient(0, top, 0, baseY);
    g.addColorStop(0, 'rgba(22,36,56,.42)');
    g.addColorStop(0.4, 'rgba(14,26,44,.62)');
    g.addColorStop(1, 'rgba(9,18,32,.8)');
    c.fillStyle = g;
    c.fill();

    // 边缘微光：先宽后细，两层很淡的冷蓝灰，避免纯黑多边形生硬
    const strokeEdge = (width, style, filter) => {
      c.strokeStyle = style;
      c.lineWidth = width;
      c.beginPath();
      c.moveTo(X - edge[0].rr * 1.02, baseY + 3);
      for (const e of edge) {
        if (filter && !filter(e)) continue;
        c.lineTo(X - e.rr, e.y);
      }
      c.stroke();
    };
    strokeEdge(7, 'rgba(88,124,168,.07)');
    strokeEdge(1.4, 'rgba(116,152,200,.26)');
    c.strokeStyle = 'rgba(86,118,158,.1)';
    c.lineWidth = 1.1;
    c.beginPath();
    for (let i = 0; i < edge.length; i++) {
      const e = edge[i];
      if (i === 0) c.moveTo(X + e.rr, e.y);
      else c.lineTo(X + e.rr, e.y);
    }
    c.stroke();

    // 稀疏冷光粒子（点亮前只能看到很暗的轮廓）
    c.fillStyle = 'rgba(150,175,212,.16)';
    c.beginPath();
    const ps = this.particles;
    for (let i = 0; i < ps.length; i += 2) {
      const p = ps[i];
      const q = proj(p.x, p.y, p.z);
      if (q.sx < left || q.sx > right || q.sy < top || q.sy > bottom) continue;
      const s = 0.9 + p.b * 0.9;
      c.rect(q.sx, q.sy, s, s);
    }
    c.fill();

    // 轮廓上再撒一点更亮的冷光点，让边缘有「霜」的质感
    c.fillStyle = 'rgba(178,202,236,.22)';
    c.beginPath();
    for (let i = 2; i < edge.length; i += 3) {
      const e = edge[i];
      const jitter = Math.sin(i * 1.7) * e.rr * 0.03;
      c.rect(X - e.rr - jitter, e.y, 1.1, 1.1);
      if (i % 2 === 0) c.rect(X + e.rr + jitter, e.y, 1.1, 1.1);
    }
    c.fill();

    // 树下一圈极淡的冷光
    const bg = c.createRadialGradient(X, baseY + 4, 0, X, baseY + 4, R * 2.1);
    bg.addColorStop(0, 'rgba(64,96,132,.16)');
    bg.addColorStop(0.5, 'rgba(48,74,104,.06)');
    bg.addColorStop(1, 'rgba(40,62,90,0)');
    c.fillStyle = bg;
    c.fillRect(X - R * 2.1, baseY - R * 0.5, R * 4.2, R * 1.4);

    this.darkPlate = cv;
    this.darkPlateRect = { left, top, w, h };
  }

  /* ================================================================
   * 内部：槽位 / 挂饰
   * ================================================================ */

  _slotFor(slot) {
    const s = Math.max(0, Math.floor(Number(slot) || 0));
    const t = 0.05 + 0.9 * frac(s * 0.6180339887498949 + 0.17);
    const ang = frac(s * 0.7548776662466927 + t * 0.5) * TAU;
    const rf = s % 7 === 0 ? 0.56 : s % 3 === 0 ? 0.82 : 1.045;
    const rad = this._radAtT(t) * rf;
    const sizeMul = this.compact === false ? 0.68 : 1;
    return {
      x: Math.cos(ang) * rad,
      y: t * this.variant.shape.height,
      z: Math.sin(ang) * rad,
      baseSize: 0.0095 * (0.82 + 0.36 * t) * sizeMul,
    };
  }

  _makeOrnament(o) {
    const s = this._slotFor(o && o.slot);
    return {
      id: String((o && o.id) || `o_${o && o.slot}`),
      shape: SHAPES.includes(o && o.shape) ? o.shape : 'ball',
      color: COLORS.includes(o && o.color) ? o.color : 'gold',
      slot: Number(o && o.slot) || 0,
      x: s.x,
      y: s.y,
      z: s.z,
      baseSize: s.baseSize,
      phase: (Number(o && o.slot) || 0) * 2.399,
      born: performance.now(),
    };
  }

  _sizeFactorFor(total) {
    return total <= 60 ? 1.12 : total <= 150 ? 0.98 : total <= 320 ? 0.84 : 0.7;
  }

  _flash(id) {
    this.flashes.set(id, performance.now() + 1700);
  }

  _finishReveal() {
    const r = this.reveal;
    this.reveal = null;
    this.mode = 'lit';
    this._celebrate(0);
    if (!this.reducedMotion) this.setOrbitEnabled(true);
    if (r) r.resolve();
  }

  /** 点亮时的一小段爆闪 / 烟花 */
  _celebrate(delay = 0) {
    const x = this.X;
    const y = this.starY + this.Ht * 0.02;
    const fire = () => {
      this.fx.burst(x, y, { count: 46, power: 0.9, life: 1.4 });
      this.fx.burst(x - this.W * 0.16, this.H * 0.3, { count: 26, power: 0.7, life: 1.3 });
      this._flashFx = { at: performance.now(), dur: 900, x, y, size: this.Ht * 0.9 };
      this.pulseAt = performance.now();
    };
    if (delay <= 0) fire();
    else
      setTimeout(() => {
        if (!this._destroyed) fire();
      }, delay);
  }

  /* ================================================================
   * 内部：投影 / 交互
   * ================================================================ */

  _project(x, y, z) {
    const cy = this._yawCos;
    const sy = this._yawSin;
    const xr = x * cy + z * sy;
    const zr = -x * sy + z * cy;
    const persp = 1 + zr * 0.6;
    return {
      sx: this.X + xr * this.Ht * persp,
      sy: this.baseY - y * this.Ht * persp + zr * this.Ht * 0.16,
      z: zr,
      persp,
    };
  }

  _orbitActive() {
    return this.orbit.enabled && this.mode === 'lit' && !this.reveal;
  }

  _onDown(e) {
    if (!this._orbitActive()) return;
    this.orbit.dragging = true;
    this.orbit.moved = 0;
    this.orbit.lastX = e.clientX;
    this.orbit.lastY = e.clientY;
    this.orbit.lastInteract = performance.now();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      /* ignore */
    }
  }

  _onUp() {
    if (!this.orbit.dragging) return;
    this.orbit.dragging = false;
    this.orbit.lastInteract = performance.now();
    if (this.orbit.moved > 8) this._suppressClick = performance.now() + 120;
  }

  _onDblClick() {
    if (!this._orbitActive()) return;
    this.orbit.yaw = 0;
    this.orbit.lastInteract = performance.now();
  }

  _onWheel(e) {
    if (!this._orbitActive()) return;
    this.orbit.yaw += e.deltaY * 0.0009;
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
    const hit = this._pick(e);
    this.canvas.style.cursor = hit ? 'pointer' : this._orbitActive() ? 'grab' : '';
  }

  _onClick(e) {
    if (this.mode !== 'lit' || this.reveal) return;
    if (this._suppressClick && performance.now() < this._suppressClick) return;
    const hit = this._pick(e);
    if (hit && this.onOrnamentClick) this.onOrnamentClick(hit.id);
  }

  _pick(e) {
    if (!this._layout) return null;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let best = null;
    let bestD = Infinity;
    for (const o of this._layout) {
      const d = Math.hypot(o.sx - x, o.sy - y);
      const reach = Math.max(13, o.rs * 1.8);
      if (d < reach && d < bestD) {
        best = o;
        bestD = d;
      }
    }
    return best;
  }

  /* ================================================================
   * 内部：主循环
   * ================================================================ */

  _startLoop() {
    if (this._running) return;
    this._running = true;
    this._raf = requestAnimationFrame(this._frame);
  }

  _frame(now) {
    if (!this._running) return;
    const t0 = now || performance.now();
    let dt = 0.016;
    if (this._lastFrame) {
      const d = t0 - this._lastFrame;
      if (d > 0) {
        dt = clamp(d / 1000, 0.001, 0.05);
        this._fps = this._fps * 0.9 + (1000 / d) * 0.1;
        this.stats.fps = Math.round(this._fps);
      }
    }
    this._lastFrame = t0;
    this._frameDt = dt;

    try {
      this._render(t0);
    } catch (err) {
      // 渲染异常不能把整个页面拖死：打一次日志后继续下一帧
      if (!this._renderError) {
        this._renderError = true;
        console.error('[tree] render error', err);
      }
    }
    this._raf = requestAnimationFrame(this._frame);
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
      this._startLoop();
    }
  }

  /* ================================================================
   * 内部：渲染
   * ================================================================ */

  _render(now) {
    const { ctx, W, H, dpr } = this;
    const dt = this._frameDt || 0.016;
    const time = now / 1000;

    if (this.reveal && now - this.reveal.start >= this.reveal.duration) this._finishReveal();

    const litFull = this.mode === 'lit' && !this.reveal;
    const reveal = this.reveal;
    let info = null;
    let p = 0;
    if (reveal) {
      p = clamp((now - reveal.start) / reveal.duration);
      this._tickReveal(now, p);
      info = this._revealInfo(p);
    }

    // 3D 环绕：自动慢转（拖动时暂停）
    if (this.orbit.enabled && !this.orbit.dragging && !this.orbit.paused && litFull) {
      if (!this.reducedMotion) this.orbit.yaw += dt * 0.14;
    }
    this._yawCos = Math.cos(this.orbit.yaw);
    this._yawSin = Math.sin(this.orbit.yaw);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    // 背景是整屏不透明贴图，直接覆盖上一帧，省掉一次全屏清屏填充

    const envAmt = litFull
      ? 1
      : reveal
        ? smooth(clamp((p - 0.16) / 0.6)) * 0.7 + smooth(clamp((p - 0.62) / 0.2)) * 0.3
        : 0.18;
    this.backdrop.draw(ctx, W, H, time, envAmt);

    this._drawTreeGlow(ctx, litFull ? 1 : reveal ? smooth(clamp((p - 0.5) / 0.5)) : 0, time);

    this.snow.update(time, dt, litFull ? 1 : reveal ? smooth(clamp((p - 0.5) / 0.4)) : 0);
    this.snow.draw(ctx, 'back', time);

    const litAmt = litFull ? 1 : info ? 1 : 0;

    // 暗态底图（揭幕时随粒子变亮淡出）
    if (!litFull || reveal) {
      const a = reveal ? clamp(1 - smooth(clamp((p - 0.35) / 0.55))) : 1;
      if (this.darkPlate && a > 0.01) {
        const r = this.darkPlateRect;
        ctx.globalAlpha = a;
        ctx.drawImage(this.darkPlate, r.left, r.top, r.w, r.h);
        ctx.globalAlpha = 1;
      }
    }

    // —— 粒子 / 金尘 / 碎光先画到半分辨率柔光层，再整体叠回主画布 ——
    //    小方块的硬边会被双线性缩放柔化成细软亮点，同时省填充率。
    const sc = this._sparkCtx;
    const spark = this._spark;
    const sr = this._sparkRect;
    if (sc && spark && sr) {
      const ss = this._sparkScale;
      sc.setTransform(1, 0, 0, 1, 0, 0);
      sc.clearRect(0, 0, spark.width, spark.height);
      sc.setTransform(ss, 0, 0, ss, 0, -sr.top * ss);
      sc.globalCompositeOperation = 'lighter';
      sc.globalAlpha = 1;
      if (litFull) this._drawParticles(sc, time, 1, null);
      else if (reveal) this._drawParticles(sc, time, 1, info);
      const dustAmt = litFull ? 1 : reveal ? smooth(clamp((p - 0.25) / 0.55)) : 0.12;
      this._drawDust(sc, time, dustAmt, info);
      sc.setTransform(1, 0, 0, 1, 0, 0);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(spark, 0, 0, spark.width, spark.height, sr.left, sr.top, sr.w, sr.h);
      ctx.restore();
    }

    // 螺旋灯带（保持清晰细线）
    if (litFull) {
      this._drawRibbon(ctx, time, 1, null);
    } else if (reveal) {
      this._drawRibbon(ctx, time, 1, info);
    }

    // 屏幕空间碎光（稀疏小点，直接画在主画布）
    this._drawGlitter(ctx, time, litFull ? 1 : reveal ? smooth(clamp((p - 0.3) / 0.5)) : 0.16);

    // 树顶星
    const starIntensity = litFull ? 1 : reveal ? smooth(clamp((p - reveal.ascEnd) / 0.12)) : 0.22;
    this._drawTreeStar(ctx, time, starIntensity, litFull);

    // 揭幕：大五角星螺旋升顶 + 拖尾
    if (reveal && info) this._drawRevealStar(ctx, now, time, info);

    // 挂饰
    this._drawOrnaments(ctx, now, litFull, info);

    // 前景雪花
    this.snow.draw(ctx, 'front', time);

    // 烟花
    this.fx.update(dt);
    this.fx.draw(ctx);

    if (this._flashFx) this._drawFlash(ctx, now);
    this._drawBokeh(ctx, time, litFull || reveal ? 1 : 0.4);

    // 挂饰飞入时的轻微整树呼吸
    if (this.pulseAt) {
      const age = now - this.pulseAt;
      if (age < 1400) {
        const a = (1 - age / 1400) * 0.08;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const g = ctx.createRadialGradient(this.X, this.baseY - this.Ht * 0.4, 0, this.X, this.baseY - this.Ht * 0.4, this.Ht * 0.9);
        g.addColorStop(0, colorA(this.theme.starGlow, a));
        g.addColorStop(1, colorA(this.theme.starGlow, 0));
        ctx.fillStyle = g;
        ctx.fillRect(this.X - this.Ht, this.baseY - this.Ht * 1.4, this.Ht * 2, this.Ht * 1.9);
        ctx.restore();
      } else {
        this.pulseAt = 0;
      }
    }

    void litAmt;
  }

  _revealInfo(p) {
    const reveal = this.reveal;
    const shape = this.variant.shape;
    const short = reveal.short;
    const ascStart = short ? 0.06 : 0.1;
    const ascEnd = reveal.ascEnd;
    const a = clamp((p - ascStart) / Math.max(0.01, ascEnd - ascStart));
    const ease = smoother(a);
    const intro = smooth(clamp((p - ascStart) / (short ? 0.04 : 0.055)));
    const starY = 0.03 + ease * (shape.height + 0.01);
    const ang = 0.7 + ease * TAU * 2.25;
    const starR = 0.3 * shape.width * Math.pow(1 - ease, 0.85) * (0.86 + 0.14 * Math.sin(ease * Math.PI));
    return {
      p,
      ease,
      intro,
      starY,
      ang,
      starR,
      starX: Math.cos(ang) * starR,
      starZ: Math.sin(ang) * starR,
      arrived: p >= ascEnd,
    };
  }

  _tickReveal(now, p) {
    const reveal = this.reveal;
    if (!reveal) return;
    const elapsed = now - reveal.start;
    while (reveal.fired < reveal.schedule.length && elapsed >= reveal.schedule[reveal.fired].ms) {
      const s = reveal.schedule[reveal.fired];
      reveal.fired++;
      const x = s.atTop ? this.X : s.x;
      const y = s.atTop ? this.starY + this.Ht * 0.02 : s.y;
      this.fx.burst(x, y, {
        count: s.count,
        power: s.power,
        life: 1.5 + Math.random() * 0.6,
        colors: s.atTop
          ? [
              [255, 246, 214],
              [255, 255, 255],
              [255, 214, 150],
              [210, 232, 255],
            ]
          : null,
      });
      if (s.atTop) {
        this._flashFx = { at: now, dur: 1000, x, y, size: this.Ht * 1.15 };
        this.pulseAt = now;
      }
    }
    if (!reveal.arrived && p >= reveal.ascEnd) reveal.arrived = true;
  }

  /** 树体粒子（批量分桶绘制，加色混合） */
  _drawParticles(ctx, time, baseAmt, info) {
    const parts = this.particles;
    if (!parts || !parts.length) return;
    const Ht = this.Ht;
    const X = this.X;
    const baseY = this.baseY;
    const cy = this._yawCos;
    const syw = this._yawSin;
    const buckets = this._buckets;
    for (let i = 0; i < buckets.length; i++) buckets[i].n = 0;
    const levels = this._alphaLevels;
    const shapeHeight = this.variant.shape.height;
    const pxScale = this._pxScale;
    // 挂饰极多时自动降低粒子密度，保证帧率
    const stride = this.ornaments.length > 280 ? 3 : 1;

    for (let i = 0; i < parts.length; i += stride) {
      const pt = parts[i];
      const xr = pt.x * cy + pt.z * syw;
      const zr = -pt.x * syw + pt.z * cy;
      const persp = 1 + zr * 0.6;
      const sx = X + xr * Ht * persp;
      if (sx < -30 || sx > this.W + 30) continue;
      const sy = baseY - pt.y * Ht * persp + zr * Ht * 0.16;
      if (sy < -30 || sy > this.H + 30) continue;

      let light = baseAmt;
      if (info) {
        light = clamp((info.starY - pt.y + 0.02) / 0.115);
        if (light <= 0.02) continue;
      }
      let b = pt.b * light * (0.33 + 0.67 * persp);
      if (b <= 0.02) continue;
      b *= 0.7 + 0.3 * Math.sin(time * pt.tw + pt.ph);
      if (b <= 0.02) continue;
      const lv = b > 0.72 ? 3 : b > 0.44 ? 2 : b > 0.24 ? 1 : 0;
      const idx = pt.c * 4 + lv;
      const bucket = buckets[idx];
      const d = bucket.data;
      const n = bucket.n++;
      const off = n * 3;
      d[off] = sx;
      d[off + 1] = sy;
      d[off + 2] = Math.max(0.7, pt.s * pxScale * (0.85 + 0.35 * persp));
    }
    void shapeHeight;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let ci = 0; ci < 6; ci++) {
      const rgb = this._colors[ci];
      ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      for (let lv = 0; lv < 4; lv++) {
        const bucket = buckets[ci * 4 + lv];
        if (!bucket.n) continue;
        ctx.globalAlpha = levels[lv];
        const d = bucket.data;
        const count = bucket.n * 3;
        ctx.beginPath();
        for (let k = 0; k < count; k += 3) {
          const s = d[k + 2];
          ctx.rect(d[k], d[k + 1], s, s);
        }
        ctx.fill();
      }
    }

    // 少量柔光点（大颗粒 bokeh）
    if (this._glows && this._glows.length) {
      for (let i = 0; i < this._glows.length; i++) {
        const pt = parts[this._glows[i]];
        const xr = pt.x * cy + pt.z * syw;
        const zr = -pt.x * syw + pt.z * cy;
        const persp = 1 + zr * 0.6;
        const sx = X + xr * Ht * persp;
        const sy = baseY - pt.y * Ht * persp + zr * Ht * 0.16;
        let light = baseAmt;
        if (info) light = clamp((info.starY - pt.y + 0.02) / 0.115);
        if (light <= 0.03) continue;
        const b = pt.b * light * (0.6 + 0.4 * persp) * (0.7 + 0.3 * Math.sin(time * pt.tw + pt.ph));
        if (b < 0.12) continue;
        const size = (5 + pt.s * 7) * pxScale;
        ctx.globalAlpha = clamp(b * 0.5);
        ctx.drawImage(this._glowWarm, sx - size / 2, sy - size / 2, size, size);
      }
    }

    // 少量十字闪光
    if (this._sparks && this._sparks.length) {
      ctx.strokeStyle = 'rgb(255,255,255)';
      ctx.lineWidth = 0.9;
      for (let i = 0; i < this._sparks.length; i++) {
        const pt = parts[this._sparks[i]];
        const xr = pt.x * cy + pt.z * syw;
        const zr = -pt.x * syw + pt.z * cy;
        const persp = 1 + zr * 0.6;
        const sx = X + xr * Ht * persp;
        const sy = baseY - pt.y * Ht * persp + zr * Ht * 0.16;
        let light = baseAmt;
        if (info) light = clamp((info.starY - pt.y + 0.02) / 0.115);
        const tw = 0.5 + 0.5 * Math.sin(time * pt.tw * 1.7 + pt.ph);
        const b = pt.b * light * tw;
        if (b < 0.62) continue;
        const r = 2.2 + b * 3.4;
        ctx.globalAlpha = clamp(b * 0.55);
        ctx.beginPath();
        ctx.moveTo(sx - r, sy);
        ctx.lineTo(sx + r, sy);
        ctx.moveTo(sx, sy - r);
        ctx.lineTo(sx, sy + r);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** 螺旋灯带 */
  _drawRibbon(ctx, time, baseAmt, info) {
    const pts = this.ribbonPts;
    if (!pts) return;
    const Ht = this.Ht;
    const X = this.X;
    const baseY = this.baseY;
    const cy = this._yawCos;
    const syw = this._yawSin;
    const n = pts.length;
    const alphaArr = this._ribbonAlpha;
    const sxArr = this._ribbonSX;
    const syArr = this._ribbonSY;

    for (let i = 0; i < n; i++) {
      const pt = pts[i];
      const xr = pt.x * cy + pt.z * syw;
      const zr = -pt.x * syw + pt.z * cy;
      const persp = 1 + zr * 0.6;
      sxArr[i] = X + xr * Ht * persp;
      syArr[i] = baseY - pt.y * Ht * persp + zr * Ht * 0.16;
      let light = baseAmt;
      if (info) light = clamp((info.starY - pt.y + 0.03) / 0.13);
      const travel = 0.52 + 0.48 * Math.sin(pt.u * TAU * 3.2 - time * 1.7);
      const groundDim = pt.u > 0.84 ? 0.16 : 1;
      alphaArr[i] = clamp(light) * travel * groundDim * (0.5 + 0.5 * (persp - 0.84));
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 柔光层
    ctx.strokeStyle = colorA(this.theme.ribbon, 1);
    ctx.globalAlpha = 0.08;
    ctx.lineWidth = 3.4 * (Ht / 400);
    ctx.beginPath();
    for (let i = 1; i < n; i++) {
      ctx.moveTo(sxArr[i - 1], syArr[i - 1]);
      ctx.lineTo(sxArr[i], syArr[i]);
    }
    ctx.stroke();

    // 亮线（按亮度分三档批量描边）
    for (let lv = 0; lv < 3; lv++) {
      if (lv === 2) ctx.globalAlpha = 0.72;
      else ctx.globalAlpha = 0.26 + lv * 0.18;
      ctx.lineWidth = (0.85 + lv * 0.4) * (Ht / 400);
      ctx.beginPath();
      for (let i = 1; i < n; i++) {
        const a = alphaArr[i];
        const l = a > 0.5 ? 2 : a > 0.24 ? 1 : 0;
        if (l !== lv) continue;
        ctx.moveTo(sxArr[i - 1], syArr[i - 1]);
        ctx.lineTo(sxArr[i], syArr[i]);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 地面金色星尘 */
  _drawDust(ctx, time, amt, info) {
    const dust = this.dust;
    if (!dust || !dust.length || amt <= 0.01) return;
    const Ht = this.Ht;
    const X = this.X;
    const baseY = this.baseY;
    const cy = this._yawCos;
    const syw = this._yawSin;
    const buckets = this._dustBuckets;
    for (let i = 0; i < buckets.length; i++) buckets[i].n = 0;
    const pxScale = this._pxScale;
    const rot = time * 0.05;
    const revealScale = info ? smooth(clamp((info.p - 0.2) / 0.5)) : 1;

    const dustStride = this.ornaments.length > 280 ? 2 : 1;
    for (let i = 0; i < dust.length; i += dustStride) {
      const d = dust[i];
      const a = d.a + rot;
      const x = Math.cos(a) * d.r;
      const z = Math.sin(a) * d.r;
      const xr = x * cy + z * syw;
      const zr = -x * syw + z * cy;
      const persp = 1 + zr * 0.6;
      const sx = X + xr * Ht * persp;
      if (sx < -20 || sx > this.W + 20) continue;
      const sy = baseY + zr * Ht * 0.16 + 2;
      if (sy < -20 || sy > this.H + 20) continue;
      const tw = 0.35 + 0.65 * Math.sin(time * d.tw + d.ph);
      let b = d.b * amt * revealScale * (0.58 + 0.42 * tw);
      // 越靠近树底越亮
      b *= 0.55 + 0.45 * (1 - Math.min(1, d.r / 0.6));
      if (b <= 0.02) continue;
      const lv = b > 0.6 ? 2 : b > 0.3 ? 1 : 0;
      const bucket = buckets[d.warm * 3 + lv];
      const off = bucket.n++ * 3;
      bucket.data[off] = sx;
      bucket.data[off + 1] = sy;
      bucket.data[off + 2] = Math.max(0.7, d.s * pxScale * (0.8 + 0.4 * persp));
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let ci = 0; ci < 2; ci++) {
      const rgb = ci ? this.theme.dustWarm : this.theme.dustPale;
      ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      for (let lv = 0; lv < 3; lv++) {
        const bucket = buckets[ci * 3 + lv];
        if (!bucket.n) continue;
        ctx.globalAlpha = [0.24, 0.48, 0.88][lv];
        const data = bucket.data;
        ctx.beginPath();
        for (let k = 0; k < bucket.n * 3; k += 3) {
          const s = data[k + 2];
          ctx.rect(data[k], data[k + 1], s, s);
        }
        ctx.fill();
      }
    }

    // 地面暖光已烘焙进 glowPlate
    ctx.restore();
  }

  /** 屏幕空间金色星尘（铺底，制造前景颗粒感） */
  _drawGlitter(ctx, time, amt) {
    const list = this.glitter;
    if (!list || !list.length || amt <= 0.01) return;
    const buckets = this._glitterBuckets;
    if (!buckets) return;
    for (let i = 0; i < buckets.length; i++) buckets[i].n = 0;
    const pxScale = this._pxScale;
    const stride = amt > 0.5 && this.ornaments.length > 280 ? 2 : 1;
    for (let i = 0; i < list.length; i += stride) {
      const g = list[i];
      if (g.big) continue;
      const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(time * g.tw + g.ph));
      const b = g.a * amt * tw;
      if (b < 0.015) continue;
      const lv = b > 0.55 ? 2 : b > 0.26 ? 1 : 0;
      const ci = g.cool ? 2 : g.warm ? 1 : 0;
      const bucket = buckets[ci * 3 + lv];
      const off = bucket.n++ * 3;
      bucket.data[off] = g.x;
      bucket.data[off + 1] = g.y;
      bucket.data[off + 2] = Math.max(0.6, g.r * pxScale);
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glColor = [this.theme.dustPale, this.theme.dustWarm, this.theme.aurora[0].top];
    for (let ci = 0; ci < 3; ci++) {
      const rgb = glColor[ci];
      ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      for (let lv = 0; lv < 3; lv++) {
        const bucket = buckets[ci * 3 + lv];
        if (!bucket.n) continue;
        ctx.globalAlpha = [0.18, 0.44, 0.82][lv];
        const data = bucket.data;
        ctx.beginPath();
        for (let k = 0; k < bucket.n * 3; k += 3) {
          const s = data[k + 2];
          ctx.rect(data[k], data[k + 1], s, s);
        }
        ctx.fill();
      }
    }
    // 大光点
    for (const g of list) {
      if (!g.big) continue;
      ctx.globalAlpha = g.a * amt * (0.6 + 0.4 * Math.sin(time * g.tw + g.ph));
      ctx.drawImage(this._glowWarm, g.x - g.r, g.y - g.r, g.r * 2, g.r * 2);
    }
    ctx.restore();
  }

  _drawTreeGlow(ctx, amt, time) {
    if (amt <= 0.01) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (this.glowPlate && this.glowRect) {
      const r = this.glowRect;
      ctx.globalAlpha = clamp(amt);
      ctx.drawImage(this.glowPlate, r.left, r.top, r.w, r.h);
    }
    ctx.globalAlpha = clamp(amt) * (0.32 + 0.32 * Math.sin(time * 0.8));
    const gs = this.Ht * 0.5;
    ctx.drawImage(this._glowWarm, this.X - gs / 2, this.starY - gs / 2, gs, gs);
    ctx.restore();
  }

  /** 树顶大星星：光晕 + 星芒 + 五角星 */
  _drawTreeStar(ctx, time, intensity, litFull) {
    const shape = this.variant.shape;
    const p = this._project(0, shape.height + 0.028, 0);
    const pulse = litFull ? 0.94 + 0.06 * Math.sin(time * 2.2) : 0.8 + 0.2 * Math.sin(time * 1.4);
    const r = this.Ht * 0.047 * shape.starSize * pulse;
    if (intensity <= 0.02) return;
    this._paintStar(ctx, p.sx, p.sy, r, intensity, time, litFull ? 1 : 0.55);
  }

  _paintStar(ctx, sx, sy, r, alpha, time, rayScale) {
    const th = this.theme;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 大光晕
    const halo = r * (7 + 0.6 * Math.sin(time * 1.3));
    const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, halo);
    g.addColorStop(0, colorA(th.starGlow, 0.66 * alpha));
    g.addColorStop(0.14, colorA(th.starGlow, 0.34 * alpha));
    g.addColorStop(0.36, colorA(th.starGlow, 0.12 * alpha));
    g.addColorStop(0.66, colorA(th.wash, 0.03 * alpha));
    g.addColorStop(1, colorA(th.wash, 0));
    ctx.fillStyle = g;
    ctx.fillRect(sx - halo, sy - halo, halo * 2, halo * 2);

    // 星芒
    const rot = time * 0.05;
    for (let i = 0; i < 8; i++) {
      const a = rot + (i * TAU) / 8 + (i % 2 ? 0.4 : 0);
      const len = r * (i % 2 ? 1.9 : 3.9) * rayScale;
      const w = r * (i % 2 ? 0.16 : 0.1);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(sx - sa * w, sy + ca * w);
      ctx.lineTo(sx + ca * len, sy + sa * len);
      ctx.lineTo(sx + sa * w, sy - ca * w);
      ctx.closePath();
      ctx.fillStyle = colorA(th.ray, 0.16 * alpha);
      ctx.fill();
    }

    // 五角星核心
    ctx.translate(sx, sy);
    ctx.rotate(rot * 0.5);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 ? r * 0.42 : r;
      const x = Math.cos(a) * rr;
      const y = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.15);
    cg.addColorStop(0, rgba(255, 255, 255, 0.98 * alpha));
    cg.addColorStop(0.45, colorA(th.starGlow, 0.92 * alpha));
    cg.addColorStop(1, colorA(th.starGlow, 0.1 * alpha));
    ctx.fillStyle = cg;
    ctx.fill();
    ctx.restore();
  }

  /** 揭幕中的大星 + 拖尾 */
  _drawRevealStar(ctx, now, time, info) {
    const Ht = this.Ht;
    const pos = this._project(info.starX, info.starY, info.starZ);
    const th = this.theme;
    const reveal = this.reveal;

    // 拖尾：记录最近位置
    if (info.intro > 0.05 && !info.arrived) {
      this._trail.push({ x: pos.sx, y: pos.sy, t: now });
      if (this._trail.length > 90) this._trail.shift();
    }
    if (this._trail.length > 1) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (let pass = 0; pass < 2; pass++) {
        ctx.strokeStyle = pass ? 'rgba(255,252,240,1)' : colorA(th.dustWarm, 1);
        ctx.lineWidth = pass ? 1.7 : 6;
        ctx.globalAlpha = pass ? 0.5 : 0.12;
        ctx.beginPath();
        let started = false;
        for (const pt of this._trail) {
          if (!started) {
            ctx.moveTo(pt.x, pt.y);
            started = true;
          } else ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();
      }
      // 拖尾火花
      for (let i = 0; i < this._trail.length; i += 2) {
        const pt = this._trail[i];
        const age = (now - pt.t) / 700;
        if (age < 0 || age > 1) continue;
        const a = (1 - age) * 0.7;
        ctx.globalAlpha = a;
        ctx.fillStyle = i % 4 === 0 ? 'rgba(255,240,200,1)' : 'rgba(255,255,255,1)';
        const s = 1 + (1 - age) * 2.2;
        ctx.fillRect(pt.x - s / 2, pt.y - s / 2, s, s);
      }
      ctx.restore();
    }

    // 大星本体：越接近树顶越大
    const grow = 1 + (info.arrived ? 0 : info.ease) * 0.9;
    const alpha = info.intro * (info.arrived ? Math.max(0, 1 - (info.p - reveal.ascEnd) / 0.1) : 1);
    if (alpha > 0.02) {
      const r = Ht * 0.052 * this.variant.shape.starSize * grow;
      this._paintStar(ctx, pos.sx, pos.sy, r, alpha, time, 1.25);
    }
  }

  _drawFlash(ctx, now) {
    const f = this._flashFx;
    if (!f) return;
    const age = (now - f.at) / f.dur;
    if (age >= 1) {
      this._flashFx = null;
      return;
    }
    const a = Math.pow(1 - age, 2);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const r = f.size * (0.35 + age * 1.6);
    const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
    g.addColorStop(0, rgba(255, 255, 255, 0.6 * a));
    g.addColorStop(0.3, rgba(255, 246, 222, 0.28 * a));
    g.addColorStop(1, 'rgba(255,240,210,0)');
    ctx.fillStyle = g;
    ctx.fillRect(f.x - r, f.y - r, r * 2, r * 2);
    ctx.strokeStyle = rgba(255, 250, 235, 0.5 * a);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(f.x, f.y, r * 0.72, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  /** 挂饰（按深度排序，支持闪一下 / 揭幕点亮） */
  _drawOrnaments(ctx, now, litFull, info) {
    const items = [];
    const sizeFactor = this._sizeFactor || 1;
    const heavy = this.ornaments.length > 260;
    for (const o of this.ornaments) {
      if (o.born && now < o.born) continue;
      const p = this._project(o.x, o.y, o.z);
      // 挂饰特别多时只画正面的，背面被树体挡住，省一半绘制
      if (heavy && p.persp < 0.9) continue;
      let rs = o.baseSize * this.Ht * p.persp * sizeFactor;
      if (rs < 2.2) rs = 2.2;
      let a = 1;
      if (this.reveal && info) {
        a = 0.5 + 0.5 * clamp((info.starY - o.y + 0.06) / 0.18);
      } else if (litFull) {
        a = 1;
      } else {
        a = 0.82;
      }
      let flashA = 0;
      const flashUntil = this.flashes.get(o.id);
      if (flashUntil) {
        if (now < flashUntil) flashA = clamp((flashUntil - now) / 1700);
        else this.flashes.delete(o.id);
      }
      items.push({ o, p, rs: rs * (1 + flashA * 0.4), a, flashA });
    }
    if (!heavy) items.sort((A, B) => A.p.z - B.p.z);

    const layout = [];
    for (const it of items) {
      const o = it.o;
      const spr = this.sprites[`${o.color}:${o.shape}`];
      if (!spr) continue;
      const drawSize = 128 * (it.rs / 20);
      ctx.globalAlpha = clamp(it.a);
      ctx.drawImage(spr, it.p.sx - drawSize / 2, it.p.sy - drawSize / 2, drawSize, drawSize);
      if (it.flashA > 0.03) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const gr = it.rs * (2.2 + it.flashA * 2.4);
        const g = ctx.createRadialGradient(it.p.sx, it.p.sy, 0, it.p.sx, it.p.sy, gr);
        g.addColorStop(0, rgba(255, 255, 255, 0.55 * it.flashA));
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(it.p.sx - gr, it.p.sy - gr, gr * 2, gr * 2);
        ctx.restore();
      }
      layout.push({ id: o.id, sx: it.p.sx, sy: it.p.sy, rs: it.rs, z: it.p.z });
    }
    ctx.globalAlpha = 1;
    this._layout = layout;

    // 飞入中的挂饰
    this._drawFlying(ctx, now, sizeFactor);
  }

  _drawFlying(ctx, now, sizeFactor) {
    if (!this.flying.length) return;
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const f = this.flying[i];
      const p = clamp((now - f.start) / f.duration);
      if (p >= 1) {
        f.done = true;
        this.ornaments.push(f.entry);
        this._flash(f.entry.id);
        this.flying.splice(i, 1);
        try {
          f.resolve();
        } catch (err) {
          /* ignore */
        }
        continue;
      }
      const target = this._project(f.entry.x, f.entry.y, f.entry.z);
      const e = smoother(p);
      const x = lerp(f.from.x, target.sx, e);
      const y = lerp(f.from.y, target.sy, e) - Math.sin(e * Math.PI) * 70;
      const rs =
        Math.max(2.4, f.entry.baseSize * this.Ht * target.persp * sizeFactor) * (0.7 + 0.3 * e);
      const spr = this.sprites[`${f.entry.color}:${f.entry.shape}`];
      if (spr) {
        const drawSize = 128 * (rs / 20);
        ctx.save();
        ctx.globalAlpha = Math.min(1, p * 4);
        ctx.drawImage(spr, x - drawSize / 2, y - drawSize / 2, drawSize, drawSize);
        ctx.globalCompositeOperation = 'lighter';
        const gl = rs * (1.6 + 1.8 * (1 - e));
        const g = ctx.createRadialGradient(x, y, 0, x, y, gl);
        g.addColorStop(0, rgba(255, 245, 220, 0.4));
        g.addColorStop(1, 'rgba(255,240,210,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - gl, y - gl, gl * 2, gl * 2);
        ctx.restore();
      }
    }
  }

  /** 前景虚化光斑，制造景深 */
  _drawBokeh(ctx, time, amt) {
    if (amt <= 0.05) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const b of this._bokeh) {
      const x = W_POS(b.x, this.W, time, b.spd, b.ph);
      const y = H_POS(b.y, this.H, time, b.spd * 0.6, b.ph + 1.4);
      const size = b.r;
      ctx.globalAlpha = b.a * amt * (0.7 + 0.3 * Math.sin(time * b.spd * 6 + b.ph));
      ctx.drawImage(b.warm ? this._glowWarm : this._glowWhite, x - size / 2, y - size / 2, size, size);
    }
    ctx.restore();
  }
}

/* 前景光斑的缓慢漂移（放在模块级，避免每帧分配闭包） */
function W_POS(x01, W, time, spd, ph) {
  return (x01 + Math.sin(time * spd * 2.2 + ph) * 0.012) * W;
}
function H_POS(y01, H, time, spd, ph) {
  return (y01 + Math.sin(time * spd * 1.6 + ph) * 0.016) * H;
}
